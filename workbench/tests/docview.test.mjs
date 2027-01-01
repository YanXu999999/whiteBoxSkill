// 图与文档的界面片段 + 阶段视图规则：纯字符串，没有 DOM 也能测。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  docTabsHtml, tocHtml, figureChips, figureBarHtml, figureKindTabsHtml, emptyFigureHtml, emptyDocHtml,
  fmtBytes, defaultDocFile, docStageFor,
} from '../src/renderer/docview.js';
import {
  STAGES, stageByNo, stageViews, defaultView, stageState, wantedDocs,
} from '../src/renderer/stages.js';
import { sideHtml } from '../src/renderer/panels.js';
import { buildModel } from '../src/shared/model.js';
import { renderMarkdown } from '../src/shared/markdown.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const model = buildModel(doc);

const DOCS = [
  { kind: 'design', name: 'design.md', title: '设计文档', file: 'D:/P/design/design.md', bytes: 2048, mtime: 1, rank: 0 },
  { kind: 'design', name: 'L01_怪物.md', title: '怪物', file: 'D:/P/design/L01_怪物.md', bytes: 512, mtime: 2, rank: 1 },
  { kind: 'report', name: 'L01_差异报告.md', title: '差异报告', file: 'D:/P/BuildWhiteboxTool/L01_差异报告.md', bytes: 128, mtime: 3, rank: 9 },
];

const FIG = {
  view: 'concept', label: '概括鸟瞰图', stage: '6', areaId: '',
  svgPath: 'D:/P/design/L01_概括图.svg', drawioPath: 'D:/P/design/L01_概括图.drawio',
  hasSvg: true, hasDrawio: true, svgMtime: 1, drawioMtime: 1, levelMtime: 2,
  stale: false, pendingImport: false,
};

test('阶段视图：画布两视图、图一视图、阶段 9 图 + 文档、文档一视图、占位没有', () => {
  assert.deepEqual(stageViews(stageByNo('8')), ['2d', '3d']);
  assert.deepEqual(stageViews(stageByNo('5')), ['figure']);
  assert.deepEqual(stageViews(stageByNo('12')), ['figure', 'doc']);
  assert.deepEqual(stageViews(stageByNo('4')), ['doc']);
  assert.deepEqual(stageViews(stageByNo('1')), []);
  assert.equal(STAGES.length, 15, '阶段表条数不变');
});

test('默认视图：切阶段落在该阶段第一个视图，画布保留用户上次的 2D/3D', () => {
  assert.equal(defaultView(stageByNo('8'), '3d'), '3d');
  assert.equal(defaultView(stageByNo('8'), 'figure'), '2d');
  assert.equal(defaultView(stageByNo('5'), '2d'), 'figure');
  assert.equal(defaultView(stageByNo('4'), 'figure'), 'doc');
  assert.equal(defaultView(stageByNo('12'), 'doc'), 'doc', '阶段 12 从文档切回来还是文档');
  assert.equal(defaultView(stageByNo('12'), 'figure'), 'figure');
});

test('阶段就绪度：图有 svg 且不旧算 ready，全旧算 warn，一份没有算 empty', () => {
  const base = { ...model, flowNodes: 3, routes: 1 };
  assert.equal(stageState(stageByNo('6'), { ...base, figures: [{ ...FIG, hasSvg: false }] }), 'warn');
  assert.equal(stageState(stageByNo('6'), { ...base, figures: [FIG] }), 'ready');
  assert.equal(stageState(stageByNo('6'), { ...base, figures: [{ ...FIG, stale: true }] }), 'warn');
  assert.equal(stageState(stageByNo('6'), { ...base, figures: [] }), 'empty');
  assert.equal(stageState(stageByNo('4'), { ...base, docs: DOCS }), 'ready');
  assert.equal(stageState(stageByNo('4'), { ...base, docs: [DOCS[1]] }), 'warn');
  assert.equal(stageState(stageByNo('4'), { ...base, docs: [] }), 'warn');
});

test('阶段要哪些文档：3 只有设计文档，8 要五份，9 要四份明细，12 要差异报告', () => {
  assert.deepEqual(wantedDocs(stageByNo('4')), ['设计文档']);
  assert.deepEqual(wantedDocs(stageByNo('11')), ['设计文档', '怪物', '道具', '场景', '机关']);
  assert.deepEqual(wantedDocs(stageByNo('12')), ['场景', '道具', '机关', '怪物']);
  assert.deepEqual(wantedDocs(stageByNo('15')), ['差异报告']);
  assert.deepEqual(wantedDocs(stageByNo('8')), []);
});

test('默认文档：阶段 3 读设计文档；想要的缺了就返回空（界面给引导，不冒充有内容）', () => {
  assert.equal(defaultDocFile(stageByNo('4'), DOCS), DOCS[0].file);
  assert.equal(defaultDocFile(stageByNo('11'), DOCS), DOCS[0].file);
  assert.equal(defaultDocFile(stageByNo('15'), DOCS), DOCS[2].file);
  assert.equal(defaultDocFile(stageByNo('15'), DOCS.slice(0, 2)), '', '没有差异报告就不该拿设计文档顶上');
  assert.equal(defaultDocFile(stageByNo('12'), [DOCS[0]]), '', '四份明细一份都没有 → 空态');
  assert.equal(defaultDocFile(stageByNo('12'), [DOCS[1]]), DOCS[1].file);
  assert.equal(defaultDocFile(stageByNo('4'), []), '');
  // 阶段 9 优先场景，其次道具 / 机关 / 怪物
  const detail = [
    { ...DOCS[1], title: '怪物', file: 'm' },
    { ...DOCS[1], title: '场景', file: 's' },
  ];
  assert.equal(defaultDocFile(stageByNo('12'), detail), 's');
});

test('文档跳阶段：设计文档→3，四份明细→8，差异报告→12', () => {
  assert.equal(docStageFor('设计文档'), '4');
  assert.equal(docStageFor('场景'), '11');
  assert.equal(docStageFor('机关'), '11');
  assert.equal(docStageFor('差异报告'), '15');
});

test('文档页签：当前文档高亮，报告类加虚线标记', () => {
  const html = docTabsHtml(DOCS, DOCS[1].file);
  assert.match(html, /data-action="pick-doc"/);
  assert.match(html, /class="doc-tab active"/);
  assert.equal((html.match(/doc-tab/g) || []).length, 3);
  assert.match(html, /doc-tab report/);
  assert.equal(docTabsHtml([], ''), '');
});

test('目录：只列二三级标题，带锚点', () => {
  const { headings } = renderMarkdown('## 1. 甲\n\n### 1.1 乙\n\n#### 1.1.1 丙\n');
  const html = tocHtml(headings);
  assert.match(html, /data-anchor="sec-1"/);
  assert.match(html, /data-anchor="sec-1-1"/);
  assert.doesNotMatch(html, /sec-1-1-1/);
  assert.match(tocHtml([]), /没有二级标题/);
});

test('图状态标签：未出图 / 数据比图新 / drawio 未回写 / 已同步', () => {
  assert.match(figureChips({ ...FIG, hasSvg: false }), /还没出图/);
  assert.match(figureChips({ ...FIG, stale: true }), /数据比图新/);
  assert.match(figureChips({ ...FIG, pendingImport: true }), /drawio 未回写/);
  assert.match(figureChips(FIG), /与数据同步/);
  assert.equal(figureChips(null), '');
});

test('图动作条：浏览器预览不给按钮；桌面版只给打开 drawio / 目录（出图按钮已移除）', () => {
  assert.match(figureBarHtml({ figure: FIG, desktop: false }), /浏览器预览/);
  const kinds = [
    { id: 'flow', label: '流程图', state: 'warn' },
    { id: 'concept', label: '概括图', state: 'ok' },
    { id: 'route', label: '路线图', state: 'empty' },
    { id: 'area', label: '区域图', state: 'empty', count: 2 },
  ];
  const html = figureBarHtml({
    figure: FIG, kinds, activeKind: 'concept',
    figures: [FIG], areas: [], areaId: '', generating: false, desktop: true, stageNo: '6',
  });
  assert.doesNotMatch(html, /重出图/, '右上角不再有「重出图」');
  assert.doesNotMatch(html, /data-action="fig-generate"/, '出图按钮整条移除');
  assert.match(html, /data-action="fig-open-drawio"/);
  assert.match(html, /data-action="fig-open-folder"/);
  assert.match(html, /data-action="pick-fig-kind" data-kind="concept"/);
  assert.match(html, /与数据同步/);
});

test('图页签：四个槽位带状态点，区域图带数目', () => {
  const html = figureKindTabsHtml([
    { id: 'flow', label: '流程图', state: 'ok' },
    { id: 'area', label: '区域图', state: 'warn', count: 4 },
  ], 'area');
  assert.match(html, /class="active"/);
  assert.match(html, /data-kind="area"/);
  assert.match(html, /<b>4<\/b>/);
  assert.match(html, /dot ok/);
  assert.match(html, /dot warn/);
  assert.equal(figureKindTabsHtml([], ''), '');
});

test('图动作条：区域图带区域下拉，当前区选中', () => {
  const areaFig = { ...FIG, view: 'area', label: '区域详图', stage: '12', areaId: 'A2', svgPath: 'D:/P/design/L01_区域图_A2.svg' };
  const html = figureBarHtml({
    figure: areaFig,
    figures: [areaFig, { ...areaFig, areaId: 'A1' }],
    areas: [{ id: 'A1', name: '入口庭院' }, { id: 'A2', name: '断墙战场' }],
    areaId: 'A2',
    desktop: true,
    stageNo: '12',
  });
  assert.match(html, /data-action="pick-area"/);
  assert.match(html, /A2 断墙战场/);
  assert.match(html, /selected/);
});

test('图空态：给出该跑的命令；流程图只出 drawio，区域图提醒未回写', () => {
  const flow = emptyFigureHtml({ figure: { ...FIG, view: 'flow', label: '流程图', pendingImport: true }, desktop: true });
  assert.match(flow, /gen_flow\.py/);
  assert.match(flow, /\.drawio/);
  assert.match(flow, /不再生成 SVG/);
  const area = emptyFigureHtml({ figure: { ...FIG, view: 'area', areaId: 'A3', svgPath: 'D:/P/design/L01_区域图_A3.svg' }, desktop: true });
  assert.match(area, /--view area --area A3/);
  assert.match(emptyFigureHtml({ desktop: false }), /浏览器预览/);
});

test('文档空态：列出 design/ 里现有的文档', () => {
  assert.match(emptyDocHtml({ docs: DOCS, wanted: '场景 / 道具' }), /还没有 场景 \/ 道具/);
  assert.match(emptyDocHtml({ docs: DOCS, wanted: '场景' }), /design\.md/);
  assert.match(emptyDocHtml({ docs: [], wanted: '设计文档' }), /还没有 .md/);
});

test('右栏：不再有「文档与图」清单（整块移除）', () => {
  const html = sideHtml({
    model,
    doc,
    selection: null,
    stage: stageByNo('6'),
    validation: { status: 'idle', at: '', message: '' },
    docs: { docs: DOCS, figures: [FIG, { ...FIG, view: 'area', label: '区域详图', stage: '12', areaId: 'A1', hasSvg: false }] },
    activeDoc: DOCS[0].file,
    figView: FIG,
    desktop: true,
    ue: {},
  });
  assert.doesNotMatch(html, /文档与图/, '标题不再出现');
  assert.doesNotMatch(html, /data-action="pick-doc"/, '没有可点的文档行');
  assert.doesNotMatch(html, /data-action="jump-figure"/, '没有可点的图行');
  assert.doesNotMatch(html, /区域详图 A1/, '不再列区域详图');
});

test('fmtBytes：三档单位', () => {
  assert.equal(fmtBytes(512), '512 B');
  assert.equal(fmtBytes(2048), '2.0 KB');
  assert.equal(fmtBytes(3 * 1024 * 1024), '3.0 MB');
  assert.equal(fmtBytes(0), '0 B');
});

// 关卡引导（体验层，2026-12-19）：纯函数 / 模型 / 面板 / 接线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  GUIDE_DEFAULT_CATEGORIES, GUIDE_ROLES, GUIDE_VERDICTS, GUIDE_DEV_STATUSES, GUIDE_ROLE_LABEL,
  guideCategoriesOf, findGuideCategory, addGuideCategory, renameGuideCategory, removeGuideCategory,
  guidesOf, findGuide, nextGuideId, guideDisplayName, guideVerdictOf, guideDevStatusOf,
  createGuide, setGuideField, setGuideVerdict, setGuideVerdictNote, setGuideDevStatus, setGuideDevNote,
  addGuideLink, removeGuideLink, setGuideLinkRole, pruneStaleGuideLinks, guideLinkRefsOf,
  guideLinksOf, guideProblems, guideRed, guidesReferencing, guideAreaId, guideAreaTitle, guideFocusBox,
  guideChildrenOf, addGuideChild, addGuideRefChild, addGuideTextChild, removeGuideChild,
  setGuideChildRole, setGuideChildPos, setGuideChildText, migrateGuideLinks,
  guideRouteBindingOf, setGuideRouteNode,
} from '../src/shared/guides.js';
import { DEV_CHECK_STATUSES } from '../src/shared/devcheck.js';
import { buildModel } from '../src/shared/model.js';
import { migrateRoutesToGraph, findRouteNode } from '../src/shared/route-graph.js';
import { terrainContentHtml, devCheckHtml, sideHtml } from '../src/renderer/panels.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const FIXTURE = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const V2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const V3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

function docWithGuide(extra = {}) {
  const doc = JSON.parse(JSON.stringify(FIXTURE));
  doc.guides = [{
    id: 'G1', name: '入口指路', category: 'wayfind', intent: '让玩家看见左边主路', note: '',
    pos: [10, 10, 0], verdict: 'pending', children: [
      { pos: [2, 0, 0], role: 'attract', ref: { type: 'marker', id: 'M5' } },
      { pos: [15, 0, 0.2], role: 'landmark', ref: { type: 'shape', id: 'S1' } },
    ],
    ...extra,
  }];
  return doc;
}

test('词表：出厂七类 / 四种角色 / 三种结论 / 完成度与开发项检查同一套', () => {
  assert.deepEqual(GUIDE_DEFAULT_CATEGORIES.map((c) => c.name), ['指路', '目标预告', '教学', '奖励提示', '危险预警', '支路·回头提示', '氛围叙事']);
  assert.deepEqual(GUIDE_ROLES.map((r) => r.value), ['attract', 'goal', 'landmark', 'distract']);
  assert.deepEqual(GUIDE_VERDICTS.map((v) => v.value), ['pending', 'valid', 'invalid']);
  assert.deepEqual(GUIDE_DEV_STATUSES.map((s) => s.value), DEV_CHECK_STATUSES.map((s) => s.value));
  assert.deepEqual(GUIDE_DEV_STATUSES.map((s) => s.label), DEV_CHECK_STATUSES.map((s) => s.label));
  assert.equal(GUIDE_ROLE_LABEL.goal, '要去的目标');
});

test('分类：没写过 = 出厂七类；可新增 / 改名；有人用不许删，没人用可删', () => {
  const doc = docWithGuide();
  assert.equal(guideCategoriesOf(doc).length, 7);
  assert.equal(findGuideCategory(doc, 'wayfind').name, '指路');
  assert.equal(addGuideCategory(doc, '').ok, false);
  assert.equal(addGuideCategory(doc, '指路').ok, false, '不许重名');
  const added = addGuideCategory(doc, '解谜提示');
  assert.equal(added.ok, true);
  assert.match(added.id, /^gc\d+$/);
  assert.equal(guideCategoriesOf(doc).length, 8);
  assert.equal(renameGuideCategory(doc, added.id, '谜题提示').ok, true);
  assert.equal(findGuideCategory(doc, added.id).name, '谜题提示');
  assert.equal(renameGuideCategory(doc, added.id, '指路').ok, false);
  assert.equal(renameGuideCategory(doc, added.id, '  ').ok, false);
  // 还有引导在用的分类不许删
  const blocked = removeGuideCategory(doc, 'wayfind');
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /1 条/);
  assert.ok(findGuideCategory(doc, 'wayfind'));
  // 没人用的可以删
  assert.equal(removeGuideCategory(doc, added.id).ok, true);
  assert.equal(findGuideCategory(doc, added.id), null);
  // 没写 guideCategories 的文档：删一个出厂分类会把它整个落成显式列表
  const doc2 = docWithGuide({ category: '' });
  assert.equal(removeGuideCategory(doc2, 'mood').ok, true);
  assert.equal(guideCategoriesOf(doc2).length, 6);
});

test('新建：id 自动递增；默认待检查、无子节点；缺项可检查（空引导是缺项）', () => {
  const doc = JSON.parse(JSON.stringify(FIXTURE));
  assert.deepEqual(guidesOf(doc), []);
  const a = createGuide(doc, { pos: [1, 2, 3], category: 'wayfind' });
  assert.equal(a.ok, true);
  assert.equal(a.id, 'G1');
  assert.equal(a.guide.verdict, 'pending');
  assert.deepEqual(a.guide.children, []);
  assert.equal('links' in a.guide, false, '新结构不再写 links');
  assert.equal(nextGuideId(doc), 'G2');
  assert.equal(createGuide(doc, { pos: [1, 2, 3], category: 'nope' }).ok, false, '未知分类不能建');
  const b = createGuide(doc, { pos: [4, 5, 0], category: 'teach' });
  assert.equal(b.id, 'G2');
  assert.deepEqual(b.guide.pos, [4, 5, 0]);
  assert.equal(guideDisplayName(b.guide), '未命名引导 G1'.replace('G1', 'G2'));
  assert.ok(guideProblems(doc, b.guide).includes('缺名称'));
  assert.ok(guideProblems(doc, b.guide).includes('没有子节点'));
  assert.equal(guideRed(doc, b.guide), true, '待检查就亮红');
});

test('实质修改退回待检查；名称 / 备注 / 完成度不退回', () => {
  const doc = docWithGuide({ verdict: 'valid', verdictNote: '已验' });
  const g = findGuide(doc, 'G1');
  setGuideField(doc, 'G1', 'name', '新名字');
  setGuideField(doc, 'G1', 'note', '随手记');
  setGuideDevStatus(doc, 'G1', 'done');
  setGuideDevNote(doc, 'G1', '做完啦');
  assert.equal(guideVerdictOf(g), 'valid');
  setGuideField(doc, 'G1', 'intent', '换个意图');
  assert.equal(guideVerdictOf(g), 'pending');
  setGuideVerdict(doc, 'G1', 'valid');
  setGuideField(doc, 'G1', 'category', 'teach');
  assert.equal(guideVerdictOf(g), 'pending');
  setGuideVerdict(doc, 'G1', 'valid');
  assert.equal(addGuideLink(doc, 'G1', { type: 'marker', id: 'M3' }, 'goal').ok, true);
  assert.equal(guideVerdictOf(g), 'pending');
  setGuideVerdict(doc, 'G1', 'valid');
  assert.equal(setGuideLinkRole(doc, 'G1', 'marker', 'M3', 'attract').ok, true);
  assert.equal(guideVerdictOf(g), 'pending');
  setGuideVerdict(doc, 'G1', 'valid');
  assert.equal(removeGuideLink(doc, 'G1', 'marker', 'M3').ok, true);
  assert.equal(guideVerdictOf(g), 'pending');
  setGuideField(doc, 'G1', 'name', '又改名');
  assert.equal(guideVerdictOf(g), 'pending', '改名不把待检查改回有效');
});

test('无效必须有理由；没有理由时算缺项；补上理由后不再报', () => {
  const doc = docWithGuide();
  assert.equal(setGuideVerdict(doc, 'G1', 'bogus').ok, false);
  assert.equal(setGuideVerdict(doc, 'G1', 'invalid').ok, true);
  assert.ok(guideProblems(doc, findGuide(doc, 'G1')).includes('判了无效但没写理由'));
  assert.equal(guideRed(doc, findGuide(doc, 'G1')), true);
  assert.equal(setGuideVerdictNote(doc, 'G1', '光源在画面外，玩家看不见').ok, true);
  assert.equal(guideProblems(doc, findGuide(doc, 'G1')).length, 0);
  assert.equal(guideRed(doc, findGuide(doc, 'G1')), true, '无效始终亮红');
  setGuideVerdict(doc, 'G1', 'valid');
  assert.equal(guideProblems(doc, findGuide(doc, 'G1')).length, 0);
  assert.equal(guideRed(doc, findGuide(doc, 'G1')), false, '有效且无缺项 → 不亮红');
  // 完成度
  assert.equal(setGuideDevStatus(doc, 'G1', 'bogus').ok, false);
  assert.equal(setGuideDevStatus(doc, 'G1', 'in_progress').ok, true);
  assert.equal(setGuideDevNote(doc, 'G1', '等程序接灯').value, '等程序接灯');
  assert.equal(setGuideDevStatus(doc, 'G1', 'not_started').ok, true);
  assert.equal('devStatus' in findGuide(doc, 'G1'), false, '未开始 = 不写字段');
  assert.equal(setGuideDevNote(doc, 'G1', '   ').ok, true);
  assert.equal('devNote' in findGuide(doc, 'G1'), false);
  assert.equal(guideDevStatusOf({}), 'not_started');
});

test('关联元素：只收 marker / shape / water；不重复；角色合法；反查能对回来', () => {
  const doc = docWithGuide();
  assert.equal(addGuideLink(doc, 'G1', { type: 'marker', id: 'M5' }, 'goal').ok, false, '同一条里不能重复');
  assert.equal(addGuideLink(doc, 'G1', { type: 'area', id: 'A1' }, 'goal').ok, false);
  assert.equal(addGuideLink(doc, 'G1', { type: 'marker', id: 'M999' }, 'goal').ok, false);
  assert.equal(addGuideLink(doc, 'G1', { type: 'marker', id: 'M3' }, 'bogus').ok, false);
  assert.equal(addGuideLink(doc, 'G1', { type: 'marker', id: 'M3' }, 'goal').ok, true);
  const refs = guidesReferencing(doc, { type: 'marker', id: 'M5' });
  assert.equal(refs.length, 1);
  assert.equal(refs[0].guideId, 'G1');
  assert.equal(refs[0].roleLabel, '吸引注意');
  assert.equal(guidesReferencing(doc, { type: 'shape', id: 'S2' }).length, 0);
  // 组选区展开成它的成员构件
  const shapeWithGroup = doc.birdseye.shapes.find((s) => s.group);
  if (shapeWithGroup) {
    const refs2 = guideLinkRefsOf(doc, [{ type: 'group', id: shapeWithGroup.group }]);
    assert.ok(refs2.length >= 1);
    assert.ok(refs2.every((r) => r.type === 'shape'));
  }
  assert.deepEqual(guideLinkRefsOf(doc, [{ type: 'guide', id: 'G1' }, { type: 'area', id: 'A1' }]), []);
});

test('被关联元素删掉：自动摘掉并退回待检查（pruneStaleGuideLinks）', () => {
  const doc = docWithGuide({ verdict: 'valid' });
  doc.birdseye.shapes = doc.birdseye.shapes.filter((s) => s.id !== 'S1');
  const out = pruneStaleGuideLinks(doc);
  assert.equal(out.changed, true);
  assert.equal(out.removed.length, 1);
  assert.equal(out.removed[0].guideId, 'G1');
  const g = findGuide(doc, 'G1');
  assert.equal(g.children.length, 1, '剩下的引用型子节点还在');
  assert.equal(guideLinksOf(g).length, 1);
  assert.equal(g.verdict, 'pending');
  assert.equal(pruneStaleGuideLinks(doc).changed, false, '第二次没事');
});

test('模型：带出 guideCategories / guides（verdict / devStatus / children / links / problems / red / areaId）', () => {
  const doc = docWithGuide({ verdict: 'pending' });
  const model = buildModel(doc);
  assert.equal(model.guideCategories.length, 7);
  assert.equal(model.guides.length, 1);
  const m = model.guides[0];
  assert.equal(m.id, 'G1');
  assert.equal(m.verdict, 'pending');
  assert.equal(m.devStatus, 'not_started');
  assert.equal(m.links.length, 2, '兼容旧界面的 links 视图（引用型子节点）');
  assert.equal(m.children.length, 2, '新结构子节点');
  assert.equal(m.nodeId, '', '未绑定路线节点 → nodeId 为空串');
  assert.deepEqual(m.problems, []);
  assert.equal(m.red, true, '待检查亮红');
  // 有效 + 无缺项 → 不红
  const doc2 = docWithGuide({ verdict: 'valid' });
  assert.equal(buildModel(doc2).guides[0].red, false);
  assert.equal(guideAreaId(doc, findGuide(doc, 'G1')), 'A1');
  assert.equal(guideAreaTitle(doc, 'A1'), 'A1 入口庭院');
  assert.equal(guideAreaTitle(doc, ''), '未归属区域');
  assert.ok(Array.isArray(guideFocusBox({ pos: [1, 2, 3] })));
  // 老关卡没有 guides → 空数组
  assert.deepEqual(buildModel(JSON.parse(JSON.stringify(FIXTURE))).guides, []);
});

function panelCtx(model, extra = {}) {
  return {
    model,
    doc: extra.doc || FIXTURE,
    stage: { no: '13', name: '逐区白盒', kind: 'canvas', gate: '', artifacts: [] },
    selection: null,
    selected: [],
    sideTab: 'props',
    collapsedSections: [],
    validation: { status: 'idle', at: '', message: '' },
    axisMode: 'ue',
    ue: {},
    ...extra,
  };
}

test('右栏：引导目的属性卡（名称 / 分类 / 意图 / 有效性 / 理由 / 完成度 / 关联元素 / 删缺项）', () => {
  const doc = docWithGuide({ verdict: 'invalid' });
  const model = buildModel(doc);
  const html = sideHtml(panelCtx(model, { doc, selection: { type: 'guide', id: 'G1' }, selected: [{ type: 'guide', id: 'G1' }] }));
  assert.match(html, /引导目的/);
  assert.match(html, /data-action="guide-field" data-field="name" data-id="G1"/);
  assert.match(html, /data-action="guide-field" data-field="category" data-id="G1"/);
  assert.match(html, /data-action="guide-field" data-field="intent" data-id="G1"/);
  assert.match(html, /data-action="guide-verdict" data-id="G1"/);
  assert.match(html, /data-action="guide-verdict-note" data-id="G1"/);
  assert.match(html, /data-action="guide-devstatus" data-id="G1"/);
  assert.match(html, /data-action="guide-child-role"/);
  assert.match(html, /data-action="guide-child-text"/);
  assert.match(html, /data-action="guide-child-remove"/);
  assert.match(html, /data-action="guide-child-jump"/);
  assert.match(html, /data-action="guide-child-add-point"/);
  assert.match(html, /data-action="guide-node-pick-toggle"/);
  assert.match(html, /挂路线节点/);
  assert.match(html, /未绑定路线节点（只提示，不拦）/);
  assert.match(html, /data-action="guide-jump" data-id="G1"/);
  assert.match(html, /placeholder="无效必须写一句理由"/);
  assert.match(html, /判了无效但没写理由/);
  assert.match(html, /敌人投放点 · Grunt M5/);
  assert.match(html, /data-action="delete"/);
});

test('体验页引导区：分类筛选 / 分类旁 ＋ / 清单行 / 管理分类 / 空态', () => {
  const doc = docWithGuide();
  const model = buildModel(doc);
  const html = terrainContentHtml({ model, doc, railTab: 'exp', guideFilter: '', guideCatDraft: null, selection: null });
  assert.match(html, /data-action="guide-filter" data-cat="" aria-pressed="true"/);
  assert.match(html, /data-action="guide-new" data-cat="wayfind"/);
  assert.match(html, /data-action="guide-select" data-id="G1"/);
  assert.match(html, /入口指路/);
  assert.match(html, /data-action="guide-cat-add"/);
  assert.match(html, /data-action="guide-cat-edit" data-id="wayfind"/);
  // 按分类筛：只出这一类
  const onlyWay = terrainContentHtml({ model, doc, railTab: 'exp', guideFilter: 'wayfind', guideCatDraft: null, selection: null });
  assert.match(onlyWay, /data-action="guide-select" data-id="G1"/);
  const noMatch = terrainContentHtml({ model, doc, railTab: 'exp', guideFilter: 'teach', guideCatDraft: null, selection: null });
  assert.doesNotMatch(noMatch, /data-action="guide-select"/);
  // 分类编辑草稿
  const draft = terrainContentHtml({ model, doc, railTab: 'exp', guideFilter: '', guideCatDraft: { id: '', name: '' }, selection: null });
  assert.match(draft, /id="guideCatDraftInput"/);
  assert.match(draft, /data-action="guide-cat-save"/);
  // 武装态提示
  const armed = terrainContentHtml({ model, doc, railTab: 'exp', guideFilter: '', guideCatDraft: null, selection: null, tool: 'guide:wayfind' });
  assert.match(armed, /正在放：<b>引导目的 · 指路<\/b>/);
  // 没引导时的空态
  const emptyModel = buildModel(JSON.parse(JSON.stringify(FIXTURE)));
  const empty = terrainContentHtml({ model: emptyModel, doc: FIXTURE, railTab: 'exp', guideFilter: '', guideCatDraft: null, selection: null });
  assert.match(empty, /还没有引导目的/);
});

test('开发项检查：四个子页，引导清单独立成第 4 个页签；有汇总 / 筛选 / 行内编辑 / 跳转 / 空态', () => {
  const doc = docWithGuide({ devStatus: 'in_progress', devNote: '正在调光' });
  doc.guides.push({ id: 'G2', name: '奖励提示', category: 'reward', intent: '让玩家看到宝箱', pos: [20, 10, 0], verdict: 'valid', children: [{ pos: [10, 0, 0], role: 'goal', ref: { type: 'marker', id: 'M3' } }], devStatus: 'done' });
  const model = buildModel(doc);
  const content = devCheckHtml({ model, doc, devCheckCollapsed: [], devCheckTab: 'content' });
  assert.match(content, /data-action="devcheck-tab" data-tab="content"/);
  assert.match(content, /data-action="devcheck-tab" data-tab="prototypes"/);
  assert.match(content, /data-action="devcheck-tab" data-tab="stages"/);
  assert.match(content, /data-action="devcheck-tab" data-tab="guides">引导清单<\/button>/);
  const tabs = [...content.matchAll(/data-action="devcheck-tab" data-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabs, ['stages', 'prototypes', 'content', 'guides'], '引导清单与内容投放并列，排第 4 个');
  assert.match(content, /data-dc-item="M1"/);
  const html = devCheckHtml({ model, doc, devCheckTab: 'guides', guideFilters: { category: '', area: '', verdict: '', devStatus: '', q: '' } });
  assert.match(html, /data-dc-tab="guides"/);
  assert.match(html, /class="dc-tab on"[^>]*aria-selected="true"\s+data-action="devcheck-tab" data-tab="guides"/);
  assert.match(html, /引导清单/);
  assert.match(html, /按目的分类/);
  assert.match(html, /按区域/);
  assert.match(html, /data-action="gc-filter" data-key="category"/);
  assert.doesNotMatch(html, /data-action="gc-filter" data-key="area"/, '区域筛选已去掉（清单按区域分组）');
  assert.match(html, /data-action="gc-filter" data-key="verdict"/);
  assert.match(html, /gc-route-head/, '清单按「区域 → 路线节点 → 引导」三级分组');
  assert.match(html, /未绑定节点/);
  assert.match(html, /2 个子节点/, '副标题写子节点数');
  assert.doesNotMatch(html, /个关联元素/);
  assert.match(html, /data-action="gc-filter" data-key="devStatus"/);
  assert.match(html, /data-action="gc-filter" data-key="q"/);
  assert.match(html, /data-action="gc-verdict" data-id="G1"/);
  assert.match(html, /data-action="gc-devstatus" data-id="G1"/);
  // 2026-12-24 排版整理：理由默认收起——待检查且没写理由时不出现；判无效要写时出现；已写过的收起成一行灰字。
  assert.doesNotMatch(html, /data-action="gc-verdict-note" data-id="G1"/, '待检查且没写理由：理由输入框默认收起');
  const invalidDoc = docWithGuide({ devStatus: 'in_progress', devNote: '正在调光', verdict: 'invalid' });
  const invalidHtml = devCheckHtml({ model: buildModel(invalidDoc), doc: invalidDoc, devCheckTab: 'guides', guideFilters: { category: '', area: '', verdict: '', devStatus: '', q: '' } });
  assert.match(invalidHtml, /data-action="gc-verdict-note" data-id="G1"/, '判无效要写理由：理由输入框出现');
  const notedDoc = docWithGuide({ devStatus: 'in_progress', devNote: '正在调光', verdict: 'invalid', verdictNote: '玩家看不到' });
  const notedHtml = devCheckHtml({ model: buildModel(notedDoc), doc: notedDoc, devCheckTab: 'guides', guideFilters: { category: '', area: '', verdict: '', devStatus: '', q: '' } });
  assert.match(notedHtml, /data-action="gc-verdict-note-open" data-id="G1"/, '已写过理由：收起成一行灰字，点一下展开');
  assert.match(html, /data-action="gc-devnote" data-id="G1"/);
  assert.match(html, /data-action="gc-jump" data-id="G1"/);
  assert.match(html, /正在调光/);
  assert.match(html, /入口指路/);
  assert.match(html, /奖励提示/);
  const stage = devCheckHtml({ model, doc, devCheckTab: 'stages', guideFilters: { category: '', area: '', verdict: '', devStatus: '', q: '' } });
  assert.doesNotMatch(stage, /gc-summary|sc-guide-box/, '阶段查看里不再嵌引导清单');
  // 筛选：无效 + 关键词
  const filtered = devCheckHtml({ model, doc, devCheckTab: 'guides', guideFilters: { category: 'wayfind', area: '', verdict: 'pending', devStatus: '', q: '入口' } });
  assert.match(filtered, /data-guide-id="G1"/);
  assert.doesNotMatch(filtered, /data-guide-id="G2"/);
  const none = devCheckHtml({ model, doc, devCheckTab: 'guides', guideFilters: { category: '', area: '', verdict: 'invalid', devStatus: '', q: '' } });
  assert.match(none, /没有符合筛选条件的引导目的/);
  // 旧关卡没有 guides → 空态提示
  const bare = buildModel(JSON.parse(JSON.stringify(FIXTURE)));
  assert.match(devCheckHtml({ model: bare, doc: FIXTURE, devCheckTab: 'guides', guideFilters: {} }), /还没有引导目的/);
});

test('接线：2D / 3D 画引导、红警告、连线；主控有创建 / 改字段 / 跳转 / 删分类的入口', () => {
  for (const src of [V2, V3]) {
    assert.match(src, /guideHasProblems\(/, '缺项角标只看 problems；有效性不再用红色角标');
    assert.match(src, /guideStateShape\(/);
    assert.match(src, /guideCategoryMatches\(/);
    assert.doesNotMatch(src, /guide\.red/, '有效性不再用 guide.red');
    assert.doesNotMatch(src, /guide\.links/, '绘制改按 children 下标，不再读旧 links');
  }
  assert.match(V2, /function paintGuides\(/);
  assert.match(V2, /function paintGuideLinks\(/);
  assert.match(V2, /data-ref="guide:/);
  assert.match(V2, /hit\.type === 'guide'/);
  assert.match(V2, /s2-guide-warn/);
  assert.match(V2, /s2-guide-ring/);
  assert.match(V2, /is-invalid/);
  assert.match(V2, /data-ref="guide-child:/);
  assert.match(V3, /function buildGuides\(/);
  assert.match(V3, /type: 'guide'/);
  assert.match(V3, /selection\.type === 'guide'/);
  assert.match(V3, /ref\.type === 'guide'/);
  assert.match(V3, /new THREE\.CanvasTexture\(canvas\)/);
  assert.match(V3, /new THREE\.Sprite\(/);
  for (const name of [
    'function startGuideCreate(', 'function createGuideFromCanvas(', 'function selectGuideFromRail(',
    'function changeGuideVerdict(', 'function changeGuideDevStatus(', 'function changeGuideField(',
    'function jumpToGuide(', 'function saveGuideCatDraft(', 'function deleteGuideCategory(', 'function setDevCheckTab(',
  ]) assert.ok(MAIN_SRC.includes(name), '缺少 ' + name);
  assert.match(MAIN_SRC, /if \(String\(payload\.tool \|\| ''\)\.startsWith\('guide:'\)\) return createGuideFromCanvas\(payload\)/);
  assert.match(MAIN_SRC, /pruneStaleGuideLinks\(state\.doc\)/);
  assert.match(MAIN_SRC, /function renderDevCheck\(\) \{[\s\S]{0,700}devCheckTab: state\.devCheck\.tab/);
  assert.match(MAIN_SRC, /guideFilters: state\.devCheck\.guideFilters/);
  assert.match(MAIN_SRC, /guideFilter: state\.guideFilter/);
  assert.match(MAIN_SRC, /guideCatDraft: state\.guideCatDraft/);
  assert.match(MAIN_SRC, /data-action="devcheck-tab"/);
  assert.match(MAIN_SRC, /data-action="gc-jump"/);
  assert.match(MAIN_SRC, /if \(action === 'guide-new'\) startGuideCreate/);
  assert.match(MAIN_SRC, /if \(action === 'guide-filter'\)/);
  assert.match(MAIN_SRC, /if \(action === 'guide-cat-delete'\) deleteGuideCategory/);
  for (const action of ['guide-child-role', 'guide-child-text', 'guide-child-remove', 'guide-child-add-point',
    'guide-child-jump', 'guide-node-pick-toggle', 'guide-unbind-route', 'route-node-add-guide', 'guide-children-toggle']) {
    assert.match(MAIN_SRC, new RegExp("action === '" + action + "'"), '缺少动作：' + action);
  }
  assert.match(MAIN_SRC, /addGuideRefChild\(doc, guideId/);
  assert.match(MAIN_SRC, /setGuideRouteNode\(doc, guideId/);
  assert.match(MAIN_SRC, /onGuideNodePick: \(p\) => bindGuideNodeFromPick\(p\)/);
  assert.match(MAIN_SRC, /onGuideChildPick: \(p\) => addGuideChildPickPoint\(p\)/);
  assert.match(MAIN_SRC, /attachGuideChildPositions\(state\.model, state\.doc\)/);
  assert.match(CSS, /\.s2-guide-name\s*\{/);
  assert.match(CSS, /\.dc-tabs\s*\{/);
  assert.match(CSS, /\.gc-summary\s*\{/);
});

test('子节点两类：引用现有内容（只引用不管理）vs 独立节点（新放的点 + 手写文字）', () => {
  const doc = docWithGuide({ children: [] });
  const shapeBefore = JSON.stringify(doc.birdseye.shapes);
  const ref = addGuideRefChild(doc, 'G1', { type: 'shape', id: 'S1' }, 'landmark');
  assert.equal(ref.ok, true);
  assert.deepEqual(ref.child.ref, { type: 'shape', id: 'S1' });
  const shape = doc.birdseye.shapes.find((s) => s.id === 'S1');
  const box = shape.aabb;
  assert.deepEqual(ref.child.pos, [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2]);
  assert.equal(JSON.stringify(doc.birdseye.shapes), shapeBefore, '只引用、不管理：不改被引用对象');
  const idx = guideChildrenOf(findGuide(doc, 'G1')).indexOf(ref.child);
  assert.equal(setGuideChildPos(doc, 'G1', idx, [3, 4, 0]).ok, true);
  assert.deepEqual(ref.child.pos, [3, 4, 0]);
  const text = addGuideTextChild(doc, 'G1', { pos: [5, 6, 0], text: '右边的梯子', role: 'goal' });
  assert.equal(text.ok, true);
  assert.equal('ref' in text.child, false);
  assert.equal(text.child.text, '右边的梯子');
  assert.equal(text.child.role, 'goal');
  assert.equal(setGuideChildText(doc, 'G1', 1, '改文字').ok, true);
  assert.equal(text.child.text, '改文字');
  assert.equal(setGuideChildRole(doc, 'G1', 1, 'distract').ok, true);
  assert.equal(text.child.role, 'distract');
  assert.equal(addGuideRefChild(doc, 'G1', { type: 'shape', id: 'S1' }).ok, false, '同一个元素不能重复引用');
  assert.equal(addGuideRefChild(doc, 'G1', { type: 'marker', id: 'M999' }).ok, false);
  assert.equal(addGuideRefChild(doc, 'G1', { type: 'area', id: 'A1' }).ok, false);
  assert.equal(addGuideChild(doc, 'G1', { pos: [1, 2], role: 'goal' }).ok, false);
  assert.equal(setGuideChildPos(doc, 'G1', 1, [1, 2]).ok, false);
  setGuideVerdict(doc, 'G1', 'valid');
  assert.equal(removeGuideChild(doc, 'G1', 0).ok, true);
  assert.equal(guideVerdictOf(findGuide(doc, 'G1')), 'pending');
  assert.equal(guideLinksOf(findGuide(doc, 'G1')).length, 0);
});

test('挂路线节点：nodeId（缺省 = 未绑定，允许）；不存在的节点挂不上；解绑退回待检查', () => {
  const doc = docWithGuide();
  migrateRoutesToGraph(doc); // 夹具已是网状图（幂等）
  assert.equal(guideRouteBindingOf(findGuide(doc, 'G1')), null);
  assert.equal(setGuideRouteNode(doc, 'G1', 'N2').ok, true);
  assert.deepEqual(guideRouteBindingOf(findGuide(doc, 'G1')), { nodeId: 'N2' });
  assert.equal(findRouteNode(doc, 'N2').id, 'N2');
  assert.equal(buildModel(doc).guides[0].nodeId, 'N2', 'model 派生 nodeId');
  assert.equal(setGuideRouteNode(doc, 'G1', 'N999').ok, false);
  assert.deepEqual(guideRouteBindingOf(findGuide(doc, 'G1')), { nodeId: 'N2' }, '挂失败不改原绑定');
  setGuideVerdict(doc, 'G1', 'valid');
  assert.equal(setGuideRouteNode(doc, 'G1', '').ok, true);
  assert.equal(guideRouteBindingOf(findGuide(doc, 'G1')), null);
  assert.equal(guideVerdictOf(findGuide(doc, 'G1')), 'pending');
  assert.equal(setGuideRouteNode(doc, 'G1', '  ').ok, true, '空白 = 解绑');
  assert.equal(guideRouteBindingOf(findGuide(doc, 'G1')), null);
});

test('旧路线载入迁移：routes[] → routeNodes / routeEdges，引导 routeId + at → nodeId', () => {
  const doc = docWithGuide();
  delete doc.routeNodes;
  delete doc.routeEdges;
  doc.routes = [
    { id: 'R-main', kind: 'main', name: '主线', points: [[15, 0], [46, 0]], emotion: [{ at: 1, label: '紧张' }] },
    { id: 'R-caps', kind: 'capillary', name: '', points: [[50, 0]], emotion: [] },
  ];
  doc.guides[0].routeId = 'R-main';
  doc.guides[0].at = 1;
  doc.guides[0].verdict = 'valid';
  doc.guides.push({ id: 'G2', name: '悬空绑定', category: 'wayfind', pos: [10, 10, 0], verdict: 'valid',
    routeId: 'R-main', at: 99, children: [] });
  assert.equal(migrateRoutesToGraph(doc), true);
  assert.equal('routes' in doc, false, '旧 routes 已清掉');
  assert.equal(doc.routeNodes.length, 3);
  assert.equal(doc.routeEdges.length, 1);
  assert.deepEqual(doc.routeNodes.map((n) => n.kind), ['main', 'main', 'capillary']);
  assert.equal(doc.routeNodes[1].name, '主线 2');
  assert.deepEqual(doc.routeNodes[1].emotion, [{ label: '紧张' }]);
  assert.equal(doc.routeNodes[2].name, '节点 3');
  // R-main 的第 2 个点（at:1）→ 迁移后的第 2 个节点
  assert.equal(doc.guides[0].nodeId, doc.routeNodes[1].id);
  assert.equal('routeId' in doc.guides[0], false);
  assert.equal('at' in doc.guides[0], false);
  assert.equal(guideVerdictOf(doc.guides[0]), 'valid', '合法绑定保留结论');
  // 越界绑定迁移成未绑定并退回待检查
  assert.equal(guideRouteBindingOf(doc.guides[1]), null);
  assert.equal(guideVerdictOf(doc.guides[1]), 'pending');
  assert.equal(migrateRoutesToGraph(doc), false, '第二次幂等');
});

test('旧 links[] 平滑迁到 children[]（载入时转换，保存写新结构）', () => {
  const doc = docWithGuide({ links: [
    { type: 'marker', id: 'M5', role: 'attract' },
    { type: 'shape', id: 'S1', role: 'goal' },
  ] });
  delete doc.guides[0].children;
  assert.equal('children' in doc.guides[0], false);
  assert.equal(migrateGuideLinks(doc), true);
  const guide = doc.guides[0];
  assert.equal('links' in guide, false);
  assert.equal(guide.children.length, 2);
  assert.deepEqual(guide.children[0].ref, { type: 'marker', id: 'M5' });
  assert.equal(guide.children[0].role, 'attract');
  const marker = doc.birdseye.markers.find((m) => m.id === 'M5');
  assert.deepEqual(guide.children[0].pos, marker.pos.map(Number));
  assert.equal(guide.children[1].role, 'goal');
  assert.deepEqual(guide.children[1].ref, { type: 'shape', id: 'S1' });
  assert.equal(migrateGuideLinks(doc), false, '幂等');
});

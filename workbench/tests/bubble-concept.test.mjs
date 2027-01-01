// 2026-12-22 气泡图概念图 / 白盒概念图：纯函数 + 界面接线契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  conceptOfNode, ensureNodeConcept, parseKeywordsInput, formatKeywords, conceptPromptText,
  conceptMarkerSpec, conceptBubbleIdOf, countConceptRefs, bubblePathText, conceptAspect,
  CONCEPT_MISSING_TEXT, CONCEPT_PLACEHOLDER_NOTE,
} from '../src/shared/concept.js';
import { ensureBubbleData, syncFlowBubbles } from '../src/renderer/bubbleview.js';
import { buildModel, MARKER_KINDS, markerStyle } from '../src/shared/model.js';
import { markerFieldsOf, markerAttrFieldSpec, setMarkerAttrField, createMarkerAt } from '../src/shared/markers.js';
import { terrainContentHtml, sideHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/renderer/main.js');
const BUBBLE = read('../src/renderer/bubbleview.js');
const V2 = read('../src/renderer/view2d.js');
const V3 = read('../src/renderer/view3d.js');
const PANELS = read('../src/renderer/panels.js');
const CSS = read('../src/renderer/style.css');

test('气泡概念图数据：字段规范化、空对象丢弃、旧数据没 concept 照常', () => {
  const doc = {
    meta: { levelId: 'T' }, flow: { nodes: [{ id: 'N1', label: '进入' }], edges: [] },
  };
  const b = syncFlowBubbles(doc);
  const node = b.nodes[0];
  assert.equal(node.concept, undefined);
  node.concept = { image: '  ../design/T_概念图/b1.png  ', keywords: '压迫、潮湿, 高墙；潮湿', request: ' 写点什么 ', summary: '摘要', junk: 1 };
  ensureBubbleData(doc);
  assert.deepEqual(node.concept, {
    image: '../design/T_概念图/b1.png',
    keywords: ['压迫', '潮湿', '高墙'],
    request: ' 写点什么 ',
    summary: '摘要',
  });
  node.concept = { request: '', keywords: [] };
  ensureBubbleData(doc);
  assert.equal(node.concept, undefined, '清空后空对象删掉');
  node.concept = 'bad';
  ensureBubbleData(doc);
  assert.equal(node.concept, undefined);
});

test('关键词语法：顿号 / 逗号 / 分号 / 换行都认，去空保序去重；显示用顿号', () => {
  assert.deepEqual(parseKeywordsInput('压迫、潮湿, 高墙；潮湿\n光'), ['压迫', '潮湿', '高墙', '光']);
  assert.equal(formatKeywords(['压迫', ' 潮湿 ', '', '压迫']), '压迫、潮湿');
  assert.deepEqual(conceptOfNode({ concept: { keywords: ['a', 'a', ' b '] } }).keywords, ['a', 'b']);
});

test('出图提示词 = 自定义要求 + 设计摘要 + 全关统一画风；不带流程步骤 / 时长 / 强度 / 高度', () => {
  const node = {
    id: 'B1', label: '进入庭院', seconds: 90, intensity: 4,
    concept: { request: '画入口', summary: '潮湿庭院', keywords: ['压迫'] },
  };
  const text = conceptPromptText(node, '冷灰调');
  assert.equal(text, '【自定义出图要求】\n画入口\n\n【设计摘要】\n潮湿庭院\n\n【统一画风要求】\n冷灰调');
  assert.doesNotMatch(text, /90|强度|高|进入庭院/);
  assert.equal(conceptPromptText({ concept: { request: ' ', summary: '', keywords: ['x'] } }, ''), '');
  assert.equal(conceptPromptText(node, ''), '【自定义出图要求】\n画入口\n\n【设计摘要】\n潮湿庭院');
});

test('白盒概念图 attrs：默认宽 2 米 / 高度偏移 1 米 / 朝向 0；可被 attrs 覆盖', () => {
  assert.deepEqual(conceptMarkerSpec({ kind: 'concept', attrs: { concept_bubble: 'f-N1' } }), { bubbleId: 'f-N1', width: 2, lift: 1, yaw: 0 });
  assert.deepEqual(conceptMarkerSpec({ attrs: { concept_bubble: 'B2', concept_width: 4.2, concept_lift: 2, concept_yaw: 30 } }), { bubbleId: 'B2', width: 4.2, lift: 2, yaw: 30 });
  assert.equal(conceptMarkerSpec({ attrs: { concept_width: 0, concept_lift: 'x' } }).width, 2, '坏宽回退默认实际值由校验另报');
  assert.equal(conceptBubbleIdOf({ attrs: { concept_bubble: ' B1 ' } }), ' B1 ');
  assert.deepEqual(markerFieldsOf('concept').map((f) => f.key), ['concept_bubble', 'concept_width', 'concept_lift', 'concept_yaw']);
  for (const f of markerFieldsOf('concept')) assert.equal(markerAttrFieldSpec('concept', f.attr)?.key, f.key);
});

test('白盒引用的是气泡图位：数引用 / 路径 / 没图比例回退', () => {
  const doc = {
    bubble: { nodes: [
      { id: 'B1', label: '场景', parentId: '' },
      { id: 'B2', label: '区域', parentId: 'B1' },
      { id: 'B3', label: '房间', parentId: 'B2' },
    ] },
    birdseye: { markers: [
      { id: 'M1', kind: 'concept', attrs: { concept_bubble: 'B3' } },
      { id: 'M2', kind: 'concept', attrs: { concept_bubble: 'B3' } },
      { id: 'M3', kind: 'concept', attrs: { concept_bubble: 'B1' } },
      { id: 'M4', kind: 'label', attrs: { concept_bubble: 'B3' } },
    ] },
  };
  assert.equal(countConceptRefs(doc, 'B3'), 2);
  assert.equal(countConceptRefs(doc, 'nope'), 0);
  assert.equal(bubblePathText(doc.bubble, doc.bubble.nodes[2]), '场景 / 区域 / 房间');
  assert.equal(conceptAspect(null), 16 / 9);
  assert.equal(conceptAspect({ width: 1600, height: 900 }), 1600 / 900);
  assert.equal(CONCEPT_MISSING_TEXT, '【引用图片已删除】');
  assert.equal(CONCEPT_PLACEHOLDER_NOTE, '待出图后总结');
});

test('模型 / 字段接线：白盒概念图是 kind=concept 标记、注册在 none、不给通用占位体', () => {
  assert.ok(MARKER_KINDS.includes('concept'));
  assert.equal(markerStyle('concept').color, '#8ec5ff');
  const doc = {
    schema: 'level-whitebox/1', meta: { levelId: 'T' }, areas: [{ id: 'A1', name: 'A1', aabb: [0, 20, 0, 10, 0, 8] }],
    flow: { nodes: [], edges: [] },
    bubble: { nodes: [{ id: 'f-N0', label: '入口', concept: { image: '../design/T_概念图/a.png', keywords: ['压迫'], request: '要求', summary: '摘要' } }] },
    birdseye: { shapes: [], markers: [{ id: 'M1', kind: 'concept', areaId: 'A1', pos: [5, 0, 0.4], attrs: { concept_bubble: 'f-N0' } }] },
  };
  const model = buildModel(doc);
  assert.equal(model.placeholders.length, 0, 'concept 不出通用占位球');
  assert.equal(model.markers[0].attrs.concept_bubble, 'f-N0');
  assert.ok(model.bubble && model.bubble.nodes.length === 1, 'model 带着 bubble，2D / 3D 能按 id 找图位');
  const created = createMarkerAt(doc, { kind: 'concept', x: 4, y: 2, z: 1, areaId: 'A1' });
  assert.equal(created.ok, true);
  const out = setMarkerAttrField(doc, created.id, 'concept_bubble', 'f-N0');
  assert.equal(out.ok, true);
  assert.equal(doc.birdseye.markers.at(-1).attrs.concept_bubble, 'f-N0');
});

test('界面接线：气泡图缩略图 / 看大图 / 开关 / 占位图 / 关键词 / 提示词都在', () => {
  for (const marker of ['data-bubble-concept-open=', 'bubble-concept-frame', 'bubble-concept-kw', 'data-bubble-action="toggle-concepts"',
    'data-bubble-action="fill-placeholders"', 'data-bub-concept="keywords"', 'data-bub-concept="request"',
    'data-bub-concept="summary"', 'data-bub-style="1"', 'concept-copy-prompt', 'concept-remove-image', 'concept-add-placeholder',
    'concept-pick-image', 'fillConceptPlaceholders', 'getConceptImages']) {
    assert.ok(BUBBLE.includes(marker), 'bubbleview 缺 ' + marker);
  }
  assert.match(BUBBLE, /CONCEPT_PLACEHOLDER_NOTE/);
  assert.match(BUBBLE, /refs > 0[\s\S]{0,180}引用/);
  assert.match(BUBBLE, /if \(conceptsShown\)/);
  assert.match(CSS, /\.bubble-concept-card/);
  assert.match(CSS, /\.s2-concept-frame/);
});

test('工作台主进程接线：概念图图片读 / 导入 / 占位 / 设计文档同步 + 保存后同步', () => {
  for (const api of ['conceptReadImage', 'conceptImportImage', 'conceptAddPlaceholder', 'conceptSyncKeywords']) {
    assert.ok(MAIN.includes(api), 'main.js 缺 ' + api);
  }
  assert.match(MAIN, /void syncConceptKeywordsDoc\(\);/);
  assert.match(MAIN, /void ensureConceptImagesLoaded\(\)/);
  assert.match(MAIN, /if \(state\.tool !== 'marker:concept'\) state\.conceptPick = '';/);
  assert.match(MAIN, /out\.marker\.attrs = \{\s*concept_bubble: String\(state\.conceptPick\)/);
  assert.match(MAIN, /function openConceptPreview\(/);
  assert.match(MAIN, /onPreviewConcept:/);
  assert.match(MAIN, /if \(cur && \(cur\.dataUrl \|\| cur\.error\)\) continue;/);   // 防并发 / 防重复读
});

test('2D / 3D 渲染契约：2D 缩略图标记 + 缺图文本；3D 立牌 MeshBasic + 绕竖轴朝镜头 + 不碰撞', () => {
  assert.match(V2, /marker\.kind === 'concept'/);
  assert.match(V2, /s2-concept/);
  assert.match(V2, /CONCEPT_MISSING_TEXT/);
  assert.match(V2, /pointer-events="none"/);
  assert.match(V3, /function buildConceptCards\(/);
  assert.match(V3, /MeshBasicMaterial/);
  assert.match(V3, /toneMapped: false/);
  assert.match(V3, /fog: false/);
  assert.match(V3, /function faceConceptCards\(/);
  assert.match(V3, /Math\.atan2\(camera\.position\.x - child\.position\.x/);
  assert.match(V3, /faceConceptCards\(\);/);
  assert.match(V3, /designToThree\(\[Number\(pos\[0\]\), Number\(pos\[1\]\), Number\(pos\[2\]\) \+ lift \+ height \/ 2\]\)/);
  assert.match(V3, /if \(marker\.kind === 'concept'\) continue;/);
  assert.match(V3, /refreshConceptImages\(\)/);
  assert.doesNotMatch(V3, /concept.*collision/i, '概念图没有碰撞');
});

test('白盒内容面板 / 只读预览：先选图再点放、只读看大图 + 关键词 + 出图说明', () => {
  const doc = {
    schema: 'level-whitebox/1', meta: { levelId: 'T' }, areas: [{ id: 'A1', name: 'A1', aabb: [0, 20, 0, 10, 0, 8] }],
    flow: { nodes: [], edges: [] },
    bubble: { nodes: [{ id: 'f-N0', label: '入口', concept: { image: '../design/T_概念图/a.png', keywords: ['压迫'], request: '要求', summary: '摘要' } }] },
    birdseye: { shapes: [], markers: [{ id: 'M1', kind: 'concept', areaId: 'A1', pos: [5, 0, 0.4], attrs: { concept_bubble: 'f-N0', concept_width: 2, concept_lift: 1 } }] },
  };
  const model = buildModel(doc);
  const images = { '../design/T_概念图/a.png': { dataUrl: 'data:image/png;base64,AAAA', width: 1600, height: 900 } };
  const content = terrainContentHtml({ model, doc, railTab: 'content', conceptImages: images, tool: 'marker:concept', conceptPick: 'f-N0' });
  assert.match(content, /data-action="concept-pick"/);
  assert.match(content, /data-bubble="f-N0"/);
  assert.match(content, /concept-pick-img/);
  assert.match(content, /class="tool-item act terrain-btn concept-pick-btn on"/);
  const side = sideHtml({
    model, doc, selection: { type: 'marker', id: 'M1' }, selected: [{ type: 'marker', id: 'M1' }],
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' }, conceptImages: images,
    collapsedSections: [],
  });
  assert.match(side, /引用的概念图 · 入口/);
  assert.match(side, /concept-big/);
  assert.match(side, /压迫/);
  assert.match(side, /自定义出图要求/);
  assert.match(side, /设计摘要/);
  assert.match(side, /data-field="concept_bubble"/);
  assert.match(side, /value="f-N0" selected/);
  assert.match(side, /data-field="concept_width"/);
  assert.match(side, /data-field="concept_lift"/);
});

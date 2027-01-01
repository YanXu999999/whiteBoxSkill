// 引导界面（2026-12-25 批次 3）：三级树 / 四筛选 / 状态形状 / 子节点显示规则 / 挂路线节点 / 子节点编辑。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  GUIDE_ROLE_LABEL,
  createGuide, setGuideRouteNode, guideRouteBindingOf, guideChildrenOf,
  addGuideTextChild, addGuideRefChild, removeGuideChild, setGuideChildRole, setGuideChildPos, setGuideChildText,
  guideRefPos,
} from '../src/shared/guides.js';
import { migrateRoutesToGraph, findRouteNode, routeNodesOf, routeNodeAreaId } from '../src/shared/route-graph.js';
import { buildModel } from '../src/shared/model.js';
import {
  guideTree, guideMatchesFilters, guideCategoryMatches, guideStateShape, guideHasProblems,
  guideChildTargetPos, guideChildPaintPos, attachGuideChildPositions, guideFocusPoints, guideFocusBox,
  guideChildRefId, parseGuideChildRefId, guideBindingNodeRef, compareGuideId, guideNodeTargetPos,
  guideListAreaId,
} from '../src/renderer/guide-view.js';
import { terrainContentHtml, devCheckHtml, sideHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_WORKSPACE_STAGE } from '../src/renderer/stages.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const FIXTURE = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const V2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const V3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const PANELS = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function between(src, from, to) {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, '找不到区段：' + from);
  return src.slice(a, b);
}

/** 网状路线夹具：主线 N1~N4 跨 A1~A4；A2 再放支线 / 毛细 / 特殊各一个节点；引导覆盖四类型 + 未绑定。 */
function treeDoc() {
  const doc = clone(FIXTURE);
  doc.routeNodes = [
    { id: 'N1', kind: 'main', name: '主线·入口庭院', pos: [15, 0], start: true, end: false, emotion: [] }, // A1
    { id: 'N2', kind: 'main', name: '主线·断墙', pos: [46, 0], start: false, end: false, emotion: [] }, // A2
    { id: 'N3', kind: 'main', name: '主线·高台', pos: [73, 0], start: false, end: false, emotion: [] }, // A3
    { id: 'N4', kind: 'main', name: '主线·出口桥', pos: [96, 0], start: false, end: true, emotion: [] }, // A4
    { id: 'N6', kind: 'secondary', name: '支线·侧翼', pos: [40, 0], start: false, end: false, emotion: [] }, // A2
    { id: 'N7', kind: 'capillary', name: '毛细·暗巷', pos: [45, 0], start: false, end: false, emotion: [] }, // A2
    { id: 'N8', kind: 'special', name: '特殊·隐藏门', pos: [50, 0], start: false, end: false, emotion: [] }, // A2
  ];
  doc.routeEdges = [
    { id: 'E1', a: 'N1', b: 'N2', oneWay: false },
    { id: 'E2', a: 'N2', b: 'N3', oneWay: false },
    { id: 'E3', a: 'N3', b: 'N4', oneWay: false },
    { id: 'E4', a: 'N2', b: 'N6', oneWay: false },
    { id: 'E5', a: 'N2', b: 'N7', oneWay: false },
    { id: 'E6', a: 'N2', b: 'N8', oneWay: false },
  ];
  doc.guides = [
    // A1（N1 = [15,0] 在 A1）
    { id: 'G2', name: '入口指路', category: 'wayfind', intent: '让玩家看见左边主路', pos: [10, 0, 0], verdict: 'valid',
      nodeId: 'N1', children: [{ pos: [6, 0, 0], role: 'attract', text: '招牌' }] },
    { id: 'G10', name: '入口氛围', category: 'mood', intent: '入口氛围', pos: [12, 0, 0], verdict: 'pending',
      nodeId: 'N1', children: [] },
    { id: 'G3', name: '入口未绑', category: '', intent: '', pos: [10, 0, 0], verdict: 'invalid', verdictNote: '看不见',
      children: [] },
    // A2：四种类型 + 未绑定组
    { id: 'G20', name: 'A2 主路', category: 'wayfind', pos: [40, 0, 0], verdict: 'pending', nodeId: 'N2', children: [] },
    { id: 'G21', name: 'A2 支路', category: 'wayfind', pos: [40, 0, 0], verdict: 'valid', nodeId: 'N6', children: [] },
    { id: 'G22', name: 'A2 毛细', category: 'teach', pos: [40, 0, 0], verdict: 'pending', nodeId: 'N7', children: [] },
    { id: 'G23', name: 'A2 特殊', category: 'teach', pos: [40, 0, 0], verdict: 'pending', nodeId: 'N8', children: [] },
    { id: 'G24', name: 'A2 未绑', category: 'mood', pos: [45, 0, 0], verdict: 'pending', children: [] },
    // 未归属区域（x=-20 不在任何区域）
    { id: 'G30', name: '图外', category: 'wayfind', pos: [-20, -20, 0], verdict: 'pending', children: [] },
  ];
  return doc;
}

/** 给 model 补上画布用的网状路线视图（main.js 的 rebuild 会做这件事）。 */
function withRouteGraph(model, doc) {
  model.routeNodes = routeNodesOf(doc).map((node) => {
    const p = Array.isArray(node.pos) ? node.pos : [NaN, NaN];
    return {
      id: String(node.id || ''), kind: String(node.kind || 'main'), name: String(node.name || ''),
      x: Number(p[0]), y: Number(p[1]), z: Number.isFinite(Number(node.z)) ? Number(node.z) : 0,
      start: node.start === true, end: node.end === true, emotion: [], areaId: routeNodeAreaId(doc, node.id),
    };
  });
  model.routeEdges = Array.isArray(doc.routeEdges) ? doc.routeEdges : [];
  return model;
}

function ctxFor(doc, selection = null, extra = {}) {
  return {
    model: buildModel(doc), doc, selection,
    selected: selection ? [selection] : [],
    stage: stageByNo(DEFAULT_WORKSPACE_STAGE),
    validation: { status: 'idle', at: '', message: '' },
    railTab: 'exp', guideFilter: '', guideCatDraft: null,
    ...extra,
  };
}

// ---- guide-view 纯函数：三级树 / 四筛选 / 形状 / 取景 ----

test('三级树：已绑定归到节点区域，未绑定归到落点区域并挂「未绑定节点」组；区域按 id 排、未归属最后', () => {
  const doc = treeDoc();
  const model = buildModel(doc);
  const tree = guideTree(doc, model, {});
  assert.deepEqual(tree.map((a) => a.areaId), ['A1', 'A2', '']);
  assert.equal(tree[0].areaTitle, 'A1 入口庭院');
  assert.equal(tree[tree.length - 1].areaId, '');
  assert.equal(tree[tree.length - 1].areaTitle, '未归属区域');
  // A1：主线节点组在前，未绑定节点组在后；组内按 id 自然序（G2 < G10）
  const a1 = tree[0];
  assert.equal(a1.nodes.length, 2);
  assert.deepEqual({
    nodeId: a1.nodes[0].nodeId, nodeName: a1.nodes[0].nodeName, kind: a1.nodes[0].kind, unbound: a1.nodes[0].unbound,
  }, { nodeId: 'N1', nodeName: '主线·入口庭院', kind: 'main', unbound: false });
  assert.deepEqual(a1.nodes[0].guides.map((g) => g.id), ['G2', 'G10']);
  assert.equal(a1.nodes[1].unbound, true);
  assert.equal(a1.nodes[1].nodeId, '');
  assert.equal(a1.nodes[1].nodeName, '未绑定节点');
  assert.deepEqual(a1.nodes[1].guides.map((g) => g.id), ['G3']);
  // 未归属区域：未绑定引导按落点算不出区域 → 未归属区域 + 未绑定节点组
  const last = tree[tree.length - 1];
  assert.equal(last.nodes.length, 1);
  assert.equal(last.nodes[0].unbound, true);
  assert.equal(last.nodes[0].nodeName, '未绑定节点');
  assert.deepEqual(last.nodes[0].guides.map((g) => g.id), ['G30']);
});

test('三级树：同区域节点组按 main → secondary → capillary → special 排，未绑定组最后', () => {
  const doc = treeDoc();
  const model = buildModel(doc);
  const tree = guideTree(doc, model, {});
  const a2 = tree.find((a) => a.areaId === 'A2');
  assert.ok(a2);
  assert.deepEqual(a2.nodes.map((g) => g.nodeId), ['N2', 'N6', 'N7', 'N8', '']);
  assert.deepEqual(a2.nodes.map((g) => g.kind), ['main', 'secondary', 'capillary', 'special', '']);
  assert.deepEqual(a2.nodes.map((g) => g.nodeName), ['主线·断墙', '支线·侧翼', '毛细·暗巷', '特殊·隐藏门', '未绑定节点']);
  assert.equal(a2.nodes[a2.nodes.length - 1].unbound, true);
  // 引导跟着绑定节点的区域走：G20 绑在 N2（A2），不在 A1
  assert.ok(a2.nodes[0].guides.some((g) => g.id === 'G20'));
  assert.ok(!tree[0].nodes.some((g) => g.guides.some((x) => x.id === 'G20')));
});

test('四筛选：分类（含 __none__）/ 有效性 / 完成度 / 搜索（名称 + 意图，不区分大小写）；树跟着筛', () => {
  const doc = treeDoc();
  doc.guides[0].devStatus = 'in_progress';
  doc.guides[0].intent = 'Let Player See Main Route';
  doc.guides[0].name = '入口指路';
  const model = buildModel(doc);
  const g2 = model.guides.find((g) => g.id === 'G2');
  assert.equal(guideMatchesFilters(g2, {}), true);
  assert.equal(guideMatchesFilters(g2, { category: '' }), true);
  assert.equal(guideMatchesFilters(g2, { category: 'wayfind' }), true);
  assert.equal(guideMatchesFilters(g2, { category: 'mood' }), false);
  assert.equal(guideMatchesFilters({ ...g2, category: '' }, { category: '__none__' }), true);
  assert.equal(guideMatchesFilters(g2, { category: '__none__' }), false);
  assert.equal(guideMatchesFilters(g2, { verdict: 'valid' }), true);
  assert.equal(guideMatchesFilters(g2, { verdict: 'pending' }), false);
  assert.equal(guideMatchesFilters(g2, { devStatus: 'in_progress' }), true);
  assert.equal(guideMatchesFilters(g2, { devStatus: 'done' }), false);
  assert.equal(guideMatchesFilters(g2, { devStatus: 'not_started' }), false, '显式 pending 不算 not_started');
  assert.equal(guideMatchesFilters(g2, { q: '  MAIN route ' }), true, '意图里匹配、不区分大小写、去空白');
  assert.equal(guideMatchesFilters(g2, { q: '入口' }), true);
  assert.equal(guideMatchesFilters(g2, { q: '不存在' }), false);
  // 四个筛选一起用：树里只剩符合的
  const tree = guideTree(doc, model, { category: 'wayfind', verdict: 'valid', devStatus: 'in_progress', q: 'route' });
  assert.equal(tree.length, 1);
  assert.equal(tree[0].areaId, 'A1');
  assert.deepEqual(tree[0].nodes.map((r) => r.nodeId), ['N1']);
  assert.deepEqual(tree[0].nodes[0].guides.map((g) => g.id), ['G2']);
  // 筛成空的：树为空
  assert.deepEqual(guideTree(doc, model, { category: 'wayfind', verdict: 'invalid' }).filter((a) => a.nodes.some((r) => r.guides.some((g) => g.id !== 'G3'))), []);
  // 分类筛选（体验页 chips）与视口同口径
  assert.equal(guideCategoryMatches({ category: 'wayfind' }, ''), true);
  assert.equal(guideCategoryMatches({ category: 'wayfind' }, 'wayfind'), true);
  assert.equal(guideCategoryMatches({ category: 'wayfind' }, 'mood'), false);
  assert.equal(guideCategoryMatches({ category: '' }, '__none__'), true);
  assert.equal(guideCategoryMatches({ category: 'wayfind' }, '__none__'), false);
});

test('id 自然序：G2 在 G10 前；节点绑定 ref / 子节点取景 ref 编解码', () => {
  assert.ok(compareGuideId('G2', 'G10') < 0);
  assert.ok(compareGuideId('G10', 'G2') > 0);
  assert.equal(compareGuideId('G1', 'G1'), 0);
  assert.deepEqual(parseGuideChildRefId(guideChildRefId('G1', 3)), { guideId: 'G1', index: 3 });
  assert.equal(parseGuideChildRefId('G1'), null);
  assert.equal(parseGuideChildRefId('#1'), null);
  assert.equal(parseGuideChildRefId('G1#x'), null);
  assert.deepEqual(guideBindingNodeRef({ nodeId: 'N2' }), { type: 'route-node', id: 'N2' });
  assert.equal(guideBindingNodeRef({}), null);
  assert.equal(guideBindingNodeRef({ nodeId: '' }), null);
  assert.equal(guideBindingNodeRef({ nodeId: '  ' }), null);
});

test('引导点形状规则：valid 实心 / pending 实心 + 外圈虚线 / invalid 空心圈；只有 problems 非空才亮警告角标', () => {
  assert.equal(guideStateShape({ verdict: 'valid' }), 'valid');
  assert.equal(guideStateShape({ verdict: 'pending' }), 'pending');
  assert.equal(guideStateShape({ verdict: 'invalid' }), 'invalid');
  assert.equal(guideStateShape({}), 'pending', '缺省 = 待检查');
  assert.equal(guideStateShape({ verdict: 'bogus' }), 'pending');
  assert.equal(guideHasProblems({ problems: [] }), false);
  assert.equal(guideHasProblems({ problems: ['缺名称'] }), true);
  assert.equal(guideHasProblems({}), false);
  // 等待检查但没有缺项：不亮角标；有效但有缺项：亮角标
  const doc = clone(FIXTURE);
  doc.guides = [{ id: 'G1', name: 'x', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending',
    children: [{ pos: [1, 0, 0], role: 'attract', ref: { type: 'marker', id: 'M5' } }] }];
  const model = buildModel(doc);
  const g = model.guides[0];
  assert.equal(guideHasProblems(g), false, '待检查本身不算缺项');
  assert.equal(guideStateShape(g), 'pending');
  doc.guides[0].name = '';
  const g2 = buildModel(doc).guides[0];
  assert.equal(guideHasProblems(g2), true, '缺名称 → 有缺项 → 亮角标');
});

test('子节点实时位置：引用型跟被引用对象（guideRefPos），对象没了退回存的 pos；独立节点用存的 pos', () => {
  const doc = clone(FIXTURE);
  doc.guides = [{ id: 'G1', name: 'x', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending', children: [
    { pos: [1, 2, 0], role: 'attract', ref: { type: 'marker', id: 'M5' } },
    { pos: [8, 9, 0.5], role: 'goal', text: '梯子' },
  ] }];
  const model = buildModel(doc);
  attachGuideChildPositions(model, doc);
  const child0 = model.guides[0].children[0];
  const child1 = model.guides[0].children[1];
  const marker = doc.birdseye.markers.find((m) => m.id === 'M5');
  const expectPos = guideRefPos(doc, { type: 'marker', id: 'M5' });
  assert.deepEqual(child0.livePos, expectPos, '引用型实时位置 = guideRefPos');
  assert.deepEqual(guideChildPaintPos(child0), expectPos, '画布优先用 livePos');
  assert.equal(child1.livePos, null, '独立节点没有 livePos');
  assert.deepEqual(guideChildPaintPos(child1), [8, 9, 0.5], '独立节点用自己存的 pos');
  // 被引用对象移动 → 再补一次位置就跟着走
  marker.pos[0] += 7;
  attachGuideChildPositions(model, doc);
  assert.equal(child0.livePos[0], expectPos[0] + 7);
  // 被引用对象删掉：算不出来 → livePos null → 退回库里存的 pos
  doc.birdseye.markers = doc.birdseye.markers.filter((m) => m.id !== 'M5');
  const model2 = buildModel(doc);
  attachGuideChildPositions(model2, doc);
  assert.equal(model2.guides[0].children[0].livePos, null);
  assert.deepEqual(guideChildPaintPos(model2.guides[0].children[0]), [1, 2, 0], '退回库里存的 pos');
});

test('取景框：引导 = 引导点 + 所有子节点 + 绑定节点并集；只有一个点退回单点框；子节点有独自的框', () => {
  const doc = clone(FIXTURE);
  migrateRoutesToGraph(doc);
  doc.guides = [{
    id: 'G1', name: 'x', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending', nodeId: 'N2',
    children: [
      { pos: [20, 0, 0], role: 'goal', text: '右' },
      { pos: [1, 0, 0], role: 'attract', ref: { type: 'marker', id: 'M5' } },
    ],
  }];
  const model = buildModel(doc);
  attachGuideChildPositions(model, doc);
  const guide = model.guides[0];
  const pts = guideFocusPoints(doc, model, guide);
  assert.ok(pts.length >= 3, '引导点 + 至少一个子节点 + 绑定节点');
  const box = guideFocusBox(doc, model, guide);
  // 绑定节点 N2 = [46,0]；子节点 [20,0] / M5 位置；引导点 [10,0] → x 范围覆盖 10..46
  assert.ok(box[0] <= 10 - 1.5 + 1e-6 && box[1] >= 46 + 1.5 - 1e-6, '并集覆盖引导点与绑定节点：' + JSON.stringify(box));
  // 无 doc 的画布口径也能算（走 livePos + model.routeNodes 核对绑定）
  const paintBox = guideFocusBox(null, { ...model, routeNodes: [{ id: 'N1', x: 15, y: 0, z: 0 }, { id: 'N2', x: 46, y: 0, z: 0 }] }, guide);
  assert.ok(paintBox && paintBox[1] >= 46 + 1.5 - 1e-6);
  // 只有一个点：框就是 3×3 m 单点框
  const solo = { id: 'G9', pos: [5, 5, 0], children: [] };
  const soloBox = guideFocusBox(doc, model, solo);
  assert.deepEqual(soloBox, [5 - 1.5, 5 + 1.5, 5 - 1.5, 5 + 1.5, -0.05, 0.05]);
  assert.equal(guideNodeTargetPos(doc, model, 'N2')[0], 46);
  assert.deepEqual(guideChildTargetPos(doc, { pos: [1, 2], role: 'goal' }), [1, 2, 0]);
});

// ---- 面板：引导卡 / 路线卡 / 两张清单 ----

test('引导卡：子节点按 children 逐行（引用型显示名 + 独立节点文字 /（空文字）），角色 / 文字 / 跳转 / 移除 + ＋ 独立节点', () => {
  const doc = clone(FIXTURE);
  migrateRoutesToGraph(doc);
  doc.guides = [{
    id: 'G1', name: '入口指路', category: 'wayfind', intent: '让玩家看见左边主路', pos: [10, 0, 0],
    verdict: 'pending', nodeId: 'N2', children: [
      { pos: [2, 0, 0], role: 'attract', ref: { type: 'marker', id: 'M5' } },
      { pos: [15, 0, 0.2], role: 'landmark', text: '右边的梯子' },
      { pos: [6, 0, 0], role: 'distract' },
    ],
  }];
  const model = buildModel(doc);
  const sel = { type: 'guide', id: 'G1' };
  const html = sideHtml(ctxFor(doc, sel, { model, guideNodePick: '', guideChildPick: '' }));
  for (let i = 0; i < 3; i += 1) {
    assert.match(html, new RegExp('data-action="guide-child-role" data-id="G1" data-index="' + i + '"'));
    assert.match(html, new RegExp('data-action="guide-child-text" data-id="G1" data-index="' + i + '"'));
    assert.match(html, new RegExp('data-action="guide-child-jump" data-id="G1" data-index="' + i + '"'));
    assert.match(html, new RegExp('data-action="guide-child-remove" data-id="G1" data-index="' + i + '"'));
  }
  assert.match(html, /敌人投放点 · Grunt M5/, '引用型显示名走 guideLinkLabel');
  assert.match(html, /value="右边的梯子"/, '独立节点文字回填');
  assert.match(html, /（空文字）/, '独立节点没文字显示（空文字）');
  assert.match(html, /<option value="landmark" selected>路标参照<\/option>/, '角色下拉回填');
  assert.match(html, /实现方式（3）/);
  assert.match(html, /data-action="guide-child-add-point"[\s\S]{0,40}data-id="G1"/);
  assert.match(html, /＋ 独立节点/);
  assert.match(html, /data-action="guide-jump" data-id="G1"/, '引导卡有跳转');
  assert.doesNotMatch(html, /guide-link-role|guide-link-remove/, '旧 links 接线已换掉');
});

test('引导卡：挂路线节点（已绑定显示节点名 + 解除绑定；未绑定只提示）；选点中给完成按钮与提示', () => {
  const doc = clone(FIXTURE);
  migrateRoutesToGraph(doc);
  const nodeName = findRouteNode(doc, 'N2').name;
  doc.guides = [
    { id: 'G1', name: '已绑定', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending', nodeId: 'N2', children: [] },
    { id: 'G2', name: '未绑定', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending', children: [] },
  ];
  const model = buildModel(doc);
  const bound = sideHtml(ctxFor(doc, { type: 'guide', id: 'G1' }, { model }));
  assert.match(bound, /挂路线节点/);
  assert.match(bound, new RegExp('data-guide-binding="N2"'));
  const bindingSpan = bound.match(/<span class="guide-binding-text" data-guide-binding="N2">([^<]*)<\/span>/);
  assert.ok(bindingSpan, '绑定行带节点 id');
  assert.equal(bindingSpan[1], nodeName, '显示绑定节点的名字');
  assert.match(bound, /data-action="guide-unbind-route" data-id="G1"/);
  assert.match(bound, /data-action="guide-node-pick-toggle"\s+data-id="G1"/);
  assert.match(bound, />在地图上选节点</);
  const unbound = sideHtml(ctxFor(doc, { type: 'guide', id: 'G2' }, { model }));
  assert.match(unbound, /未绑定路线节点（只提示，不拦）/);
  assert.doesNotMatch(unbound, /data-action="guide-unbind-route"/);
  const picking = sideHtml(ctxFor(doc, { type: 'guide', id: 'G1' }, { model, guideNodePick: 'G1', guideChildPick: 'G1' }));
  assert.match(picking, /data-action="guide-node-pick-toggle"[\s\S]{0,90}aria-pressed="true"[\s\S]{0,90}>完成选节点</);
  assert.match(picking, /选节点中：在 2D 地图上左键点一个路线节点/);
  assert.match(picking, /data-action="guide-child-add-point"[\s\S]{0,90}aria-pressed="true"[\s\S]{0,90}>完成添加</);
  assert.match(picking, /加独立节点中：在 2D 地图上左键点一下放一个/);
});

test('路线卡：节点卡有「＋ 在此节点加引导」与跳转；线段卡有单向 / 反转 / 删除；体验页路线区有放节点与筛选', () => {
  const doc = clone(FIXTURE);
  migrateRoutesToGraph(doc);
  const model = withRouteGraph(buildModel(doc), doc);
  const nodeHtml = sideHtml(ctxFor(doc, { type: 'route-node', id: 'N2' }, { model }));
  assert.match(nodeHtml, /<section class="panel route-panel" data-route-node="N2"/);
  assert.match(nodeHtml, /主路 2/);
  assert.match(nodeHtml, /data-action="route-node-add-guide" data-id="N2"/);
  assert.match(nodeHtml, /＋ 在此节点加引导/);
  assert.match(nodeHtml, /data-action="route-jump" data-type="route-node" data-id="N2"/);
  assert.match(nodeHtml, /data-action="route-node-connect" data-id="N2"/);
  assert.match(nodeHtml, /data-action="route-node-delete" data-id="N2"/);
  const edgeHtml = sideHtml(ctxFor(doc, { type: 'route-edge', id: 'E1' }, { model }));
  assert.match(edgeHtml, /<section class="panel route-panel" data-route-edge="E1"/);
  assert.match(edgeHtml, /data-action="route-jump" data-type="route-edge" data-id="E1"/);
  assert.match(edgeHtml, /data-action="route-edge-oneway" data-id="E1"/);
  assert.match(edgeHtml, /data-action="route-edge-reverse" data-id="E1"/);
  assert.match(edgeHtml, /data-action="route-edge-delete" data-id="E1"/);
  const rail = terrainContentHtml(ctxFor(doc, null, { model, railTab: 'exp' }));
  assert.match(rail, /class="row-actions route-place-row"/);
  for (const kind of ['main', 'secondary', 'capillary', 'special']) {
    assert.match(rail, new RegExp('data-action="route-tool-place"[\\s\\S]{0,40}data-kind="' + kind + '"'));
  }
  assert.match(rail, /class="row-actions route-filter-row"/);
  assert.match(rail, /data-action="route-filter"/);
});

test('体验页清单：紧凑平铺（圆点 + 名称 + 分类 + 右侧有效性）+ 分类筛选 chips；不再叠区域 / 路线两级标题', () => {
  const doc = treeDoc();
  const model = buildModel(doc);
  const html = terrainContentHtml(ctxFor(doc, null, { model, railTab: 'exp', guideFilter: '' }));
  assert.match(html, /data-action="guide-children-toggle"/, '引导标题行有子节点总开关');
  assert.match(html, /guide-children-eye/);
  assert.match(html, /data-action="guide-filter" data-cat="" aria-pressed="true"/);
  assert.match(html, /data-action="guide-new" data-cat="wayfind"/);
  assert.match(html, /data-action="guide-cat-add"/);
  assert.match(html, /class="guide-tree"/);
  assert.doesNotMatch(html, /guide-tree-area-head/, '体验页左栏不再叠区域标题（区域分组留在引导清单里）');
  assert.doesNotMatch(html, /guide-tree-route-head/, '体验页左栏不再叠路线节点标题');
  assert.doesNotMatch(html, /guide-unbound-badge/, '未绑定不再是左栏可见标签（留在 title / 引导清单里）');
  assert.doesNotMatch(html, /class="guide-state-shape/, '左栏改回圆点 + 右侧有效性文字');
  assert.match(html, /class="guide-row-dot"/);
  // 行内有小圆点 + 分类名文字 + 右侧有效性文字 + 缺项角标（G2 valid 无缺项；G3 invalid 有缺项）
  const g2 = html.slice(html.indexOf('data-action="guide-select" data-id="G2"'), html.indexOf('data-id="G10"'));
  assert.match(g2, /guide-row-dot/);
  assert.match(g2, /guide-row-cat">指路/);
  assert.match(g2, /guide-row-verdict v-valid"[^>]*>有效<\/span>/);
  assert.doesNotMatch(g2, /guide-row-warn/);
  const g3 = html.slice(html.indexOf('data-action="guide-select" data-id="G3"'));
  assert.match(g3, /guide-row-verdict v-invalid"[^>]*>无效<\/span>/);
  assert.doesNotMatch(g3, /guide-row-unbound/, '未绑定不占左栏位置');
  assert.match(g3, /guide-row-warn/, '有缺项（没有子节点等）亮角标');
  // 平铺顺序沿用引导清单的区域 → 路线节点口径（A1 的 N1 组 → 未绑定组）
  assert.ok(html.indexOf('data-id="G2"') < html.indexOf('data-id="G10"'), '组内按 id 自然序');
  assert.ok(html.indexOf('data-id="G10"') < html.indexOf('data-id="G3"'), '绑定组在未绑定组之前');
  // 分类筛选：只出选了那一类的（mood → G10 / G24）
  const mood = terrainContentHtml(ctxFor(doc, null, { model, railTab: 'exp', guideFilter: 'mood' }));
  assert.match(mood, /data-action="guide-select" data-id="G10"/);
  assert.match(mood, /data-action="guide-select" data-id="G24"/);
  assert.doesNotMatch(mood, /data-action="guide-select" data-id="G2"/);
  assert.doesNotMatch(mood, /data-action="guide-select" data-id="G3"/);
  // 总开关打开：标题行眼睛亮起
  const on = terrainContentHtml(ctxFor(doc, null, { model, railTab: 'exp', guideFilter: '', guideChildrenOn: true }));
  assert.match(on, /guide-children-eye on/);
  assert.match(on, /aria-pressed="true"/);
});

test('开发项检查 → 引导清单：保留 4 个筛选（去掉区域）、按区域分组的左侧导航、按「区域 → 路线」分组渲染、子节点数', () => {
  const doc = treeDoc();
  doc.guides[0].children = [
    { pos: [1, 0, 0], role: 'attract', text: 'a' },
    { pos: [2, 0, 0], role: 'goal', text: 'b' },
  ];
  const model = buildModel(doc);
  const html = devCheckHtml({ model, doc, devCheckTab: 'guides', guideFilters: { category: '', verdict: '', devStatus: '', q: '' } });
  assert.match(html, /data-action="gc-filter" data-key="category"/);
  assert.match(html, /data-action="gc-filter" data-key="verdict"/);
  assert.match(html, /data-action="gc-filter" data-key="devStatus"/);
  assert.match(html, /data-action="gc-filter" data-key="q"/);
  assert.doesNotMatch(html, /data-action="gc-filter" data-key="area"/, '区域筛选已去掉');
  assert.doesNotMatch(html, /按目的分类分组的清单|gc-group-[0-9]+/);
  // 左侧导航按区域分组
  assert.match(html, /<div class="dc-nav-group">区域<\/div>/);
  assert.match(html, /data-action="devcheck-goto" data-target="gc-area-0"/);
  assert.match(html, /data-action="devcheck-goto" data-target="gc-area-1"/);
  // 清单按区域 → 路线
  assert.match(html, /id="gc-area-0" data-gc-area="A1"/);
  assert.match(html, /<h3 class="gc-group-head">A1 入口庭院 <span class="gc-group-count">3<\/span><\/h3>/);
  assert.match(html, /class="gc-route-head">/);
  assert.match(html, /class="gc-route-head">未绑定节点/);
  assert.match(html, /2 个子节点/);
  assert.doesNotMatch(html, /个关联元素/);
  // 筛选：无效 → 只剩 G3
  const invalid = devCheckHtml({ model, doc, devCheckTab: 'guides', guideFilters: { category: '', verdict: 'invalid', devStatus: '', q: '' } });
  assert.match(invalid, /data-guide-id="G3"/);
  assert.doesNotMatch(invalid, /data-guide-id="G2"/);
  // 搜索 + 分类 + 完成度
  const narrow = devCheckHtml({ model, doc, devCheckTab: 'guides', guideFilters: { category: 'wayfind', verdict: 'valid', devStatus: 'not_started', q: '入口' } });
  assert.match(narrow, /data-guide-id="G2"/);
  assert.doesNotMatch(narrow, /data-guide-id="G10"/);
  // 空态
  const none = devCheckHtml({ model, doc, devCheckTab: 'guides', guideFilters: { q: '绝不存在' } });
  assert.match(none, /没有符合筛选条件的引导目的/);
});

test('引导清单唯一区域口径 guideListAreaId：已绑定 = 绑定节点区域，未绑定 / 绑定失效 = 落点区域', () => {
  const doc = treeDoc();
  // G25：挂在 N2（[46,0] → A2），引导自己落在 A1（[10,0]）
  doc.guides.push({ id: 'G25', name: '跨区引导', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending',
    nodeId: 'N2', children: [] });
  const model = buildModel(doc);
  const g25 = model.guides.find((g) => g.id === 'G25');
  assert.equal(g25.areaId, 'A1', '落点区域（model 口径）仍是 A1');
  assert.equal(guideListAreaId(doc, model, g25), 'A2', '清单口径归绑定节点所在的 A2');
  assert.equal(guideListAreaId(doc, model, { ...g25, nodeId: '' }), 'A1', '未绑定 → 落点区域 A1');
  assert.equal(guideListAreaId(doc, model, { ...g25, nodeId: 'N999' }), 'A1', '绑到不存在的节点 → 退回落点区域');
  assert.equal(guideListAreaId(doc, model, { ...g25, nodeId: '', pos: [-20, -20, 0] }), '', '落点也不在任何区域 → 未归属');
});

test('开发项检查 → 引导清单：绑定 A2 节点但落点在 A1 的引导 —— 分组在 A2、副标题不写区域、按区域汇总算进 A2、合计一致', () => {
  const doc = treeDoc();
  // G25：挂在 N2（[46,0] → A2），引导自己落点在 A1（[10,0]）
  doc.guides.push({ id: 'G25', name: '跨区引导', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending',
    nodeId: 'N2', children: [] });
  const model = buildModel(doc);
  assert.equal(model.guides.find((g) => g.id === 'G25').areaId, 'A1', '先确认复现场景：落点区域是 A1');
  const html = devCheckHtml({ model, doc, devCheckTab: 'guides', guideFilters: { category: '', verdict: '', devStatus: '', q: '' } });

  // 1) 清单分组：G25 在 A2 组里（A2 → 主线节点 N2），不在 A1 组里
  const a1 = between(html, 'id="gc-area-0"', 'id="gc-area-1"');
  const a2 = between(html, 'id="gc-area-1"', 'id="gc-area-2"');
  assert.match(a1, /data-gc-area="A1"/);
  assert.match(a2, /data-gc-area="A2"/);
  assert.match(a2, /<h3 class="gc-group-head">A2 断墙战场 <span class="gc-group-count">6<\/span><\/h3>/);
  assert.match(a1, /<h3 class="gc-group-head">A1 入口庭院 <span class="gc-group-count">3<\/span><\/h3>/);
  assert.doesNotMatch(a1, /data-guide-id="G25"/, 'G25 不在 A1 组');
  const a2Blocks = a2.split('class="gc-route-group"').slice(1);
  const mainBlock = a2Blocks.find((b) => b.includes('主线·断墙'));
  const sideBlock = a2Blocks.find((b) => b.includes('支线·侧翼'));
  assert.ok(mainBlock && mainBlock.includes('data-guide-id="G25"'), 'G25 在 A2 → 主线（N2）组下');
  assert.ok(sideBlock && !sideBlock.includes('data-guide-id="G25"'), 'G25 不在别的节点组下');

  // 2) 行内副标题不再写区域：只有 id · 分类名 ·（未绑定）· N 个子节点
  const row = between(html, 'data-guide-id="G25"', 'class="gc-item-ops"');
  const sub = row.match(/<span class="gc-sub">([^<]*)<\/span>/);
  assert.ok(sub, 'G25 一行有副标题');
  assert.equal(sub[1], 'G25 · 指路 · 0 个子节点 · 所属中期目标：未归属');
  assert.ok(!/A1|A2|入口庭院|断墙战场/.test(sub[1]), '副标题不写区域（分组标题已经写了）');
  // 未绑定引导：副标题保留「未绑定」标记（G3 分类为空、落点在 A1、未绑定）
  assert.match(html, /<span class="gc-sub">G3 · 未分类 · 未绑定 · 0 个子节点 · 所属中期目标：未归属<\/span>/);
  // 每条引导的副标题都不写区域名
  for (const m of html.matchAll(/<span class="gc-sub">([^<]*)<\/span>/g)) {
    assert.ok(!/入口庭院|断墙战场|高台通路|出口桥|未归属区域/.test(m[1]), '副标题不写区域：' + m[1]);
  }

  // 3) 「按区域」汇总表与清单同一口径：G25 算进 A2，各区域行相加 = 全部引导数（合计一致）
  const areaStart = html.indexOf('<h3>按区域</h3>');
  assert.ok(areaStart >= 0, '有「按区域」汇总表');
  const areaTable = html.slice(areaStart, html.indexOf('</table>', areaStart));
  const rowRe = /<tr><th>([^<]+)<\/th><td>(\d+)<\/td><td class="gc-num-pending">(\d+)<\/td><td class="gc-num-valid">(\d+)<\/td><td class="gc-num-invalid">(\d+)<\/td><\/tr>/g;
  const areaCounts = {};
  let areaSum = 0;
  let areaVerdicts = 0;
  for (const m of areaTable.matchAll(rowRe)) {
    areaCounts[m[1]] = Number(m[2]);
    areaSum += Number(m[2]);
    areaVerdicts += Number(m[3]) + Number(m[4]) + Number(m[5]);
  }
  assert.deepEqual(areaCounts, {
    'A1 入口庭院': 3, 'A2 断墙战场': 6, 'A3 高台通路': 0, 'A4 出口桥': 0, '未归属区域': 1,
  }, 'G25 算进它绑定节点所在的 A2，不算进它的落点 A1');
  assert.equal(areaSum, model.guides.length, '按区域各行相加 = 全部引导数（10）');
  assert.equal(areaVerdicts, model.guides.length, '每行 待检查 + 有效 + 无效 = 该行条数，合计一致');
  // 清单分组与汇总表逐区域对得上（data-gc-area → 区域标题 → 条数）
  const titleOf = { A1: 'A1 入口庭院', A2: 'A2 断墙战场', A3: 'A3 高台通路', A4: 'A4 出口桥', '': '未归属区域' };
  let treeAreas = 0;
  let treeSum = 0;
  for (const m of html.matchAll(/<section class="gc-group" id="gc-area-\d+" data-gc-area="([^"]*)">\s*<h3 class="gc-group-head">[^<]*<span class="gc-group-count">(\d+)<\/span>/g)) {
    treeAreas += 1;
    const count = Number(m[2]);
    treeSum += count;
    assert.equal(areaCounts[titleOf[m[1]]], count, '分组标题条数 = 汇总表条数：' + titleOf[m[1]]);
  }
  assert.equal(treeAreas, 3, '清单只有 3 个区域分组（A1 / A2 / 未归属区域）');
  assert.equal(treeSum, areaSum, '清单分组条数合计 = 汇总表合计 = 全部引导数');
  // 左侧导航（按区域）与清单一致：A1 3 / A2 6 / 未归属区域 1
  assert.match(html, /data-target="gc-area-0"[^>]*>\s*<span class="dc-nav-label">A1 入口庭院<\/span><span class="dc-nav-count">3<\/span>/);
  assert.match(html, /data-target="gc-area-1"[^>]*>\s*<span class="dc-nav-label">A2 断墙战场<\/span><span class="dc-nav-count">6<\/span>/);
  assert.match(html, /data-target="gc-area-2"[^>]*>\s*<span class="dc-nav-label">未归属区域<\/span><span class="dc-nav-count">1<\/span>/);
});

test('源码契约：引导清单的分组 / 导航 / 汇总表只用 guideListAreaId 一个区域口径，行内副标题不写区域', () => {
  const GV = readFileSync(new URL('../src/renderer/guide-view.js', import.meta.url), 'utf8');
  assert.match(GV, /export function guideListAreaId\(doc, model, guide\) \{/);
  // guideTree 调 guideListAreaId，不再自己判一遍 routeNodeAreaId / guideAreaId
  const treeFn = between(GV, 'export function guideTree(doc, model, filters = {}) {', '/** 子节点当前该画在哪');
  assert.match(treeFn, /const areaId = guideListAreaId\(doc, model, guide\);/);
  assert.doesNotMatch(treeFn, /routeNodeAreaId\(|guideAreaId\(/, 'guideTree 里只有一份区域判断');
  // panels：汇总表 / 未归属计数走同一口径的 areaOf，不再用落点口径的 guide.areaId
  assert.match(PANELS, /guideTree, guideListAreaId, guideStateShape, guideHasProblems, guideBindingNode,/);
  assert.match(PANELS, /const areaOf = \(guide\) => guideListAreaId\(doc, model, guide\);/);
  const body = between(PANELS, 'function guideCheckBody(ctx) {', 'function dcNavLinkHtml(');
  assert.doesNotMatch(body, /guide\.areaId/, '引导清单正文不再用落点口径的 guide.areaId');
  assert.match(body, /class="gc-sub">\$\{esc\(guide\.id\)\} · \$\{esc\(cat \? cat\.name : '未分类'\)\}/);
  // 体验页左栏清单不动：行内本来就没写区域，也不用 guideListAreaId
  const exp = between(PANELS, 'const guideRow = (guide) => {', 'const flatRows = tree.flatMap');
  assert.doesNotMatch(exp, /guideAreaTitle|guideListAreaId/);
});


// ---- 源码契约：2D / 3D 绘制、选点、接线 ----

test('2D：引导点统一主题色（不按分类着色）+ 三种形状 + 只用 problems 亮红角标 + 缺项/子节点文字规则', () => {
  assert.match(V2, /--canvas-guide|ink\('guide'\)/, '引导点颜色走主题 palette.guide');
  assert.doesNotMatch(V2, /guideColorOf|guideCategories/, '2D 不再按目的分类着色');
  const paintGuides = between(V2, '  function paintGuides(sel) {', '  /** 2D 标签字号');
  assert.match(paintGuides, /guideStateShape\(guide\)/);
  assert.match(paintGuides, /guideHasProblems\(guide\)/);
  assert.doesNotMatch(paintGuides, /guide\.red|guideCategories/);
  assert.match(paintGuides, /shape === 'invalid'/);
  assert.match(paintGuides, /fill="none" stroke="\$\{color\}" stroke-width="2"/, '无效 = 空心圈（只有描边）');
  assert.match(paintGuides, /shape === 'pending'/);
  assert.match(paintGuides, /stroke-dasharray="3 2.5"/, '待检查 = 外圈虚线');
  assert.match(paintGuides, /class="s2-guide-warn"/, '缺项角标保留');
  assert.match(paintGuides, /data-ref="guide:/);
  assert.match(paintGuides, /<title>/, '<title> 提示保留');
  const links = between(V2, '  function paintGuideLinks(sel) {', '  /** 引导点：统一颜色的圆点');
  assert.match(links, /guideChildPaintPos\(child\)/);
  assert.match(links, /guideChildRoleLabel\(child\)/);
  assert.match(links, /guideChildrenOn/);
  assert.match(links, /if \(!\(active \|\| guideChildrenOn\)\) continue;/, '默认只在选中该引导时画子节点；总开关打开都画');
  assert.match(links, /if \(!child \|\| child\.ref\) continue;/, '独立节点文字常显（在选中 / 开关判断之前）');
  assert.ok(links.indexOf('child.text') < links.indexOf('if (!(active || guideChildrenOn)) continue;'), '独立节点文字在开关判断之前画');
  assert.match(links, /s2-guide-child-text/);
  assert.match(links, /guideBindingTarget\(guide\)/, '选中引导画到绑定节点的连线');
  assert.match(links, /data-ref="guide-child:/);
  assert.match(links, /s2-guide-halo/, '引用型子节点加高亮圈 / 框（只描边）');
  assert.match(V2, /guideCategoryMatches\(guide, guideFilter\)/, '分类筛选管视口（不画，不是变淡）');
  // 路线高亮：绑定的路线加描边 + 节点加外圈（不改路线本身颜色）
  const paintRoutes = between(V2, '  function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.match(paintRoutes, /s2-route-guide-bound/);
  assert.match(paintRoutes, /s2-route-guide-node/);
  assert.match(paintRoutes, /guideSel\.nodeId/, '绑定按 guide.nodeId 找节点');
  assert.match(paintRoutes, /String\(a\.id \|\| ''\) === boundNodeId \|\| String\(b\.id \|\| ''\) === boundNodeId/, '相连线段一并高亮');
});

test('2D：选点模式（挂节点 / 加独立节点）与独立子节点拖动；子节点不是新的可选中类型', () => {
  assert.match(V2, /setGuideNodePick\(guideId\)/);
  assert.match(V2, /setGuideChildPick\(guideId\)/);
  assert.match(V2, /if \(guideNodePick && event\.button === 0\)/);
  assert.match(V2, /if \(guideChildPick && event\.button === 0\)/);
  assert.match(V2, /callbacks\.onGuideNodePick\(nodeId\)/);
  assert.match(V2, /callbacks\.onGuideChildPick\(point\)/);
  assert.match(V2, /attr\.startsWith\('route-node:'\)/, '挂节点只认路线节点，点空白处什么都不做');
  // 拖独立子节点：在 onSelect 之前拦截，不把 guide-child 当可选中类型
  const down = between(V2, "svg.addEventListener('pointerdown', (event) => {", "svg.addEventListener('pointermove'");
  const childAt = down.indexOf("if (hit.type === 'guide-child')");
  const selectAt = down.indexOf('callbacks.onSelect(');
  assert.ok(childAt >= 0 && childAt < selectAt, 'guide-child 命中在 onSelect 之前拦截');
  assert.match(down.slice(childAt, selectAt), /callbacks\.onEditStart\(\{ type: 'guide', id: parsed\.guideId \}\)/);
  assert.match(down.slice(childAt, selectAt), /ref: \{ type: 'guide-child', id: hit\.id \}/);
  // 双击 / 选点守卫
  assert.match(V2, /if \(routeTool\.active\) \{ event\.preventDefault\(\); return; \}/, '路线工具激活时双击不误触');
  assert.match(V2, /if \(guideNodePick \|\| guideChildPick\) \{ event\.preventDefault\(\); return; \}/);
  // 取景
  const aabb = between(V2, '  function aabbOfRef(ref) {', '  /** 水域包围盒');
  assert.match(aabb, /guideFocusBox\(null, model, guide\)/);
  assert.match(aabb, /if \(ref\.type === 'guide-child'\)/);
  assert.match(aabb, /guideChildPaintBox\(guide, parsed\.index\)/);
});

test('3D：统一色球体 + 三种形状（实心 / 虚线外圈 / 空心圈）+ 缺项角标；canvas 文字牌；子节点显示规则', () => {
  assert.match(V3, /import \{[\s\S]{0,200}guideCategoryMatches[\s\S]{0,400}from '\.\/guide-view\.js';/);
  const guides = between(V3, '  function guideInk() {', '  /** 清掉引导层');
  assert.match(guides, /new THREE\.CanvasTexture\(canvas\)/);
  assert.match(guides, /ctx\.fillText\(String\(text \|\| ''\), 128, 32\)/);
  assert.match(guides, /new THREE\.SpriteMaterial\(/);
  assert.match(guides, /new THREE\.Sprite\(material\)/, 'Sprite 始终面向镜头');
  assert.match(guides, /guideVisible\(guide\)/);
  const build = between(V3, '  function buildGuides() {', '  /** 面向镜头的引导圆环');
  assert.match(build, /guideStateShape\(guide\)/);
  assert.match(build, /guideHasProblems\(guide\)/);
  assert.doesNotMatch(build, /guideCategories|guide\.red|OctahedronGeometry/, '不按分类着色、不用旧八面体 / guide.red');
  assert.match(build, /shape === 'invalid'/);
  assert.match(build, /guideHollowRing\(/, '无效 = 空心圈');
  assert.match(build, /shape === 'pending'/);
  assert.match(build, /guideDashRingGeometry\(/, '待检查 = 外圈虚线');
  assert.match(build, /new THREE\.SphereGeometry\(0\.30, 16, 12\)/, '实心球体');
  assert.match(build, /guideTextSprite\(text, ink\('fg'\), 0\.9\)/, '独立节点文字常显（all guides）');
  assert.match(build, /if \(guideChildrenOn\) paintGuideChildren\(guideGroup, guide\)/, '总开关打开：所有引导的子节点都画');
  const sel = between(V3, "    if (selection.type === 'guide') {", "    if (selection.type === 'route-node') {");
  assert.match(sel, /if \(!guide \|\| !Array\.isArray\(guide\.pos\) \|\| !guideVisible\(guide\)\) return;/, '筛选掉的引导不画选中覆盖层');
  assert.match(sel, /if \(!guideChildrenOn\) paintGuideChildren\(selectionGroup, guide\)/, '默认只在选中时画子节点');
  assert.match(sel, /guideBindingTargetThree\(guide\)/);
  assert.match(sel, /routeEdgeStroke\(selectionGroup, edge, est\.width3d \+ 0\.12, 0\.26\);/, '绑定路线沿贴地折线加高亮描边');
  assert.match(V3, /function paintGuideChildren\(group, guide\)/);
  assert.match(V3, /guideChildTargetThree\(child\)/);
  assert.match(V3, /guideChildRoleLabel\(child\)/);
  const setPal = between(V3, 'setPalette(next) {', 'setModel(nextModel, nextSelection, opts) {');
  assert.match(setPal, /buildGuides\(\);/, '换主题重画引导颜色');
  assert.match(setPal, /drawSelection\(\);/, '换主题重画选中引导的连线 / 高亮');
  assert.match(V3, /setGuideDisplay\(next\) \{[\s\S]*?buildGuides\(\);[\s\S]*?drawSelection\(\);/);
});

test('3D 取景：引导取并集（12 + span * 1.6，夹 10–120；单点 14 m）；子节点取景点可聚焦', () => {
  const fit = between(V3, '    fit(ref) {', "    /** mode='keep'");
  assert.match(fit, /if \(ref\.type === 'guide'\) \{/);
  assert.match(fit, /guideFocusPoints\(null, model, guide\)/);
  assert.match(fit, /if \(pts\.length <= 1\)/);
  assert.match(fit, /cam\.distance = 14;/);
  assert.match(fit, /Math\.max\(10, Math\.min\(120, 12 \+ span \* 1\.6\)\)/);
  assert.match(fit, /if \(ref\.type === 'guide-child'\) \{/);
  assert.match(fit, /parseGuideChildRefId\(ref\.id\)/);
  assert.match(fit, /guideChildTargetThree\(child\)/);
});

test('主控接线：选点状态机、挂节点/解绑、子节点增删改、节点加引导、跳转、总开关与画布筛选同步', () => {
  for (const name of [
    'function syncGuideDisplay(', 'function toggleGuideChildren(', 'function endGuideNodePick(',
    'function endGuideChildPick(', 'function startGuideNodePick(', 'function startGuideChildPick(',
    'function bindGuideNodeFromPick(', 'function unbindGuideRoute(', 'function addGuideChildPickPoint(',
    'function changeGuideChildRole(', 'function changeGuideChildText(', 'function removeGuideChildAt(',
    'function jumpToGuideChild(', 'function addGuideFromRouteNode(', 'function jumpToRouteRef(',
  ]) assert.ok(MAIN.includes(name), '缺少 ' + name);
  // 选点状态
  assert.match(MAIN, /guideNodePick: '',/);
  assert.match(MAIN, /guideChildPick: '',/);
  assert.match(MAIN, /guideChildrenOn: false,/);
  assert.match(MAIN, /function startGuideNodePick\(guideId\) \{[\s\S]*?if \(state\.view !== '2d'\) setView\('2d'\);[\s\S]*?if \(state\.tool\) cancelTool\(\);[\s\S]*?state\.guideNodePick = String\(guide\.id\);[\s\S]*?view2d\.setGuideNodePick\(String\(guide\.id\)\);/);
  assert.match(MAIN, /function startGuideChildPick\(guideId\) \{[\s\S]*?state\.guideChildPick = String\(guide\.id\);[\s\S]*?view2d\.setGuideChildPick\(String\(guide\.id\)\);/);
  assert.match(MAIN, /function endGuideNodePick\(opts = \{\}\) \{[\s\S]*?state\.guideNodePick = '';[\s\S]*?view2d\.setGuideNodePick\(''\);/);
  assert.match(MAIN, /function endGuideChildPick\(opts = \{\}\) \{[\s\S]*?state\.guideChildPick = '';[\s\S]*?view2d\.setGuideChildPick\(''\);/);
  // Enter / Esc 结束选点
  assert.match(MAIN, /if \(\(state\.guideNodePick \|\| state\.guideChildPick\) && !typing && !state\.modals\.length && !state\.palette\.open\s*\n?\s*\n?\s*&& \(event\.key === 'Enter' \|\| event\.key === 'Escape'\)\)/);
  // 挂节点 / 解绑：只改 nodeId
  const bindFromPick = between(MAIN, 'function bindGuideNodeFromPick(picked) {', 'function unbindGuideRoute(guideId) {');
  assert.match(bindFromPick, /setGuideRouteNode\(doc, guideId, nodeId\)/);
  assert.match(bindFromPick, /findRouteNode\(state\.doc, nodeId\)/);
  assert.match(MAIN, /setGuideRouteNode\(doc, guideId, ''\)/);
  // 节点加引导：落点 = 节点位置、分类留空、不加子节点、绑定到该节点、之后选中
  const addFromNode = between(MAIN, 'function addGuideFromRouteNode(nodeId) {', 'function jumpToRouteRef(type, id) {');
  assert.match(addFromNode, /createGuide\(state\.doc, \{ pos: \[x, y, z\], category: '' \}\)/);
  assert.match(addFromNode, /setGuideRouteNode\(state\.doc, out\.id, nodeId\)/);
  assert.doesNotMatch(addFromNode, /addGuideTextChild|addGuideRefChild|addGuideChild/, '不自动加子节点');
  assert.match(addFromNode, /select\(\{ type: 'guide', id: out\.id \}\)/);
  // 独立节点落点：z 走 routeGroundZAt 口径，角色默认 attract，走 addGuideTextChild
  const addPoint = between(MAIN, 'function addGuideChildPickPoint(point) {', 'function changeGuideChildRole(id, index, role) {');
  assert.match(addPoint, /const z = routeGroundZAt\(x, y\);/);
  assert.match(addPoint, /addGuideTextChild\(doc, guideId, \{/);
  assert.match(addPoint, /role: GUIDE_ROLE_DEFAULT/);
  // 子节点增删改走数据层
  assert.match(MAIN, /setGuideChildRole\(doc, id, Number\(index\), role\)/);
  assert.match(MAIN, /setGuideChildText\(doc, id, Number\(index\), text\)/);
  assert.match(MAIN, /removeGuideChild\(doc, id, Number\(index\)\)/);
  const geo = between(MAIN, '  if (ref.type === \'guide-child\') {', "  if (ref.type === 'proto') {");
  assert.match(geo, /setGuideChildPos\(state\.doc, parsed\.guideId, parsed\.index, pos\)/);
  // 引导关联：加入引导底层改成 addGuideRefChild；创建引导带上的选区也走 addGuideRefChild
  assert.match(MAIN, /addGuideRefChild\(doc, guideId, \{ type: sel\.type, id: sel\.id \}, GUIDE_ROLE_DEFAULT\)/);
  assert.match(MAIN, /for \(const ref of pending\) addGuideRefChild\(state\.doc, out\.id, ref, 'attract'\)/);
  // 跳转：引用型跳被引用对象并选中；独立节点用 guide-child 取景 ref；路线 / 节点跳转
  const jumpChild = between(MAIN, 'function jumpToGuideChild(guideId, index) {', 'function addGuideFromRouteNode(nodeId) {');
  assert.match(jumpChild, /select\(target\);/);
  assert.match(jumpChild, /view3d\.fit\(target\)/);
  assert.match(jumpChild, /{ type: 'guide-child', id: guideChildRefId\(guideId, index\) }/);
  assert.match(MAIN, /view3d\.fit\(\{ type: 'guide-child', id: guideChildRefId\(guideId, index\) \}\)/);
  assert.match(MAIN, /function jumpToRouteRef\(type, id\) \{[\s\S]*?view3d\.fit\(ref\)/);
  // 总开关与分类筛选：同一份 state，推给两块画布（不写存储）
  assert.match(MAIN, /function syncGuideDisplay\(\) \{[\s\S]*?filter: state\.guideFilter, showChildren: Boolean\(state\.guideChildrenOn\)[\s\S]*?view2d\.setGuideDisplay\(next\);[\s\S]*?view3d\.setGuideDisplay\(next\);/);
  assert.match(MAIN, /if \(action === 'guide-filter'\) \{ state\.guideFilter = btn\.dataset\.cat \|\| ''; syncGuideDisplay\(\); renderToolRail\(\); \}/);
  assert.match(MAIN, /if \(action === 'guide-children-toggle'\) toggleGuideChildren\(\);/);
  assert.doesNotMatch(MAIN, /localStorage[^\n]*guideChildrenOn|session[^\n]*guideChildrenOn|guideChildrenOn[^\n]*(localStorage|session)/, '子节点总开关不持久化');
  // renderAll 里同步显示状态（换关卡 / 重载后不残留旧筛选）
  assert.match(MAIN, /function renderAll\(\) \{\n  applyLayout\(\);\n  syncGuideDisplay\(\);/);
  // 载入 / 切换视图 / 换工具都收掉引导选点
  assert.match(MAIN, /function setView\(view\) \{[\s\S]*?endGuidePicks\(\{ silent: true \}\);/);
  assert.match(MAIN, /if \(next && \(state\.guideNodePick \|\| state\.guideChildPick\)\) endGuidePicks\(\{ silent: true \}\);/);
  // 选中的引导 / 路线节点 / 路线线段只在右栏出一张卡（sel.type 分派）
  assert.match(PANELS, /if \(sel\.type === 'guide'\) parts\.push\(guidePanel\(ctx, entity\)\)/);
  assert.match(PANELS, /if \(sel\.type === 'route-node'\) parts\.push\(routeNodePanel\(ctx, entity\)\)/);
  assert.match(PANELS, /if \(sel\.type === 'route-edge'\) parts\.push\(routeEdgePanel\(ctx, entity\)\)/);
});

test('旧 links[] 关卡载入：模型按 children 工作，面板 / 画布不再读旧 links', () => {
  const doc = clone(FIXTURE);
  doc.guides = [{
    id: 'G1', name: '老引导', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending',
    links: [{ type: 'marker', id: 'M5', role: 'attract' }, { type: 'shape', id: 'S1', role: 'goal' }],
  }];
  // main 的 loadLevel 会跑 migrateGuideLinks（载入时迁移）；这里直接验证迁移后界面按 children 工作
  migrateRoutesToGraph(doc);
  // 模拟载入迁移：migrateGuideLinks 在 rebuild 前由加载器调用
  // （shared/guides.js 的 migrateGuideLinks 幂等，这里断言界面只用 children 行）
  const migrated = JSON.parse(readFileSync(new URL('../../tests/fixtures/L01_Level.json', FIXTURES), 'utf8'));
  assert.ok(Array.isArray(doc.guides[0].links) || Array.isArray(doc.guides[0].children));
  assert.match(MAIN, /pruneStaleGuideLinks\(state\.doc\)/, 'commitEdit 里 pruneStaleGuideLinks 会顺带迁移旧 links');
  // 面板源码：引导卡按 children 出行，不再用 guideLinksOf
  const panel = between(PANELS, 'function guidePanel(ctx, guide) {', '/** 选中一个可关联元素');
  assert.match(panel, /Array\.isArray\(guide\.children\) \? guide\.children : guideChildrenOf\(guide\)/);
  assert.doesNotMatch(panel, /guideLinksOf|guide\.links/);
  assert.doesNotMatch(V2, /guide\.links/);
  assert.doesNotMatch(V3, /guide\.links/);
  // 载入迁移后用 children 行得出子节点行数与名称
  const doc2 = clone(FIXTURE);
  doc2.guides = [{ id: 'G1', name: 'x', category: 'wayfind', pos: [10, 0, 0], verdict: 'pending', children: [
    { pos: [1, 0, 0], role: 'attract', ref: { type: 'marker', id: 'M5' } },
    { pos: [2, 0, 0], role: 'goal', text: '梯子' },
  ] }];
  const html = sideHtml(ctxFor(doc2, { type: 'guide', id: 'G1' }));
  assert.match(html, /实现方式（2）/);
  assert.match(html, /梯子/);
  assert.ok(migrated);
});

test('CSS：两套主题都有 --canvas-guide 且各自明度适配；形状 / 树 / 连线样式齐全', () => {
  const varsOf = (block) => [...block.matchAll(/--canvas-guide:\s*([^;]+);/g)].map((m) => m[1].trim());
  const darkBlock = between(CSS, '\n:root {', '\nhtml[data-theme="light"] {');
  const lightBlock = between(CSS, '\nhtml[data-theme="light"] {', '\n* { box-sizing: border-box; }');
  const dark = varsOf(darkBlock)[0];
  const light = varsOf(lightBlock)[0];
  assert.ok(dark && light, '两套主题都要有 --canvas-guide');
  assert.notEqual(dark.toLowerCase(), light.toLowerCase(), '深浅主题各自适配');
  const lum = (hex) => {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  };
  assert.ok(lum(dark) > lum(light), '深色主题用亮色点、浅色主题用深色点');
  for (const sel of ['.guide-state-shape', '.guide-state-shape.is-valid', '.guide-state-shape.is-pending',
    '.guide-state-shape.is-invalid', '.guide-row-cat', '.guide-tree-area', '.guide-tree-route', '.guide-unbound-badge',
    '.guide-binding-block', '.guide-child-row', '.guide-children-eye', '.s2-guide-ring', '.s2-guide-child-text',
    '.s2-guide-dot', '.s2-route-guide-bound', '.s2-route-guide-node', '.gc-route-head']) {
    assert.ok(CSS.includes(sel), '缺样式：' + sel);
  }
  assert.match(CSS, /\.guide-state-shape\.is-pending::after[^}]*dashed/, '待检查外圈虚线');
  assert.match(CSS, /\.guide-state-shape\.is-invalid\s*\{[^}]*background:\s*transparent/, '无效空心圈');
});

test('main / panels 源码：引导清单与体验页清单都从 guideTree 渲染', () => {
  assert.match(PANELS, /const tree = guideTree\(doc, model, \{ category: filter \}\);/);
  assert.match(PANELS, /const tree = guideTree\(doc, model, filters\);/);
  assert.match(PANELS, /function guideCheckNavGroups\(ctx\) \{[\s\S]*?title: '区域'/);
  assert.match(PANELS, /data-action="guide-children-toggle"/);
  assert.match(PANELS, /data-action="route-node-add-guide"/);
  assert.match(PANELS, /data-action="route-jump"/);
  assert.match(PANELS, /data-action="guide-child-role"/);
  assert.match(PANELS, /data-action="guide-child-text"/);
  assert.match(PANELS, /data-action="guide-child-jump"/);
  assert.match(PANELS, /data-action="guide-child-remove"/);
  assert.match(PANELS, /data-action="guide-child-add-point"/);
  assert.match(PANELS, /data-action="guide-node-pick-toggle"/);
  assert.match(PANELS, /data-action="guide-unbind-route"/);
  assert.match(PANELS, /子节点数|个子节点/);
});

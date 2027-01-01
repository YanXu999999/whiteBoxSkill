// 拱形桥面（2026-12 用户拍板）：拱高只影响 3D 侧 —— 桥面按圆弧切成多块短桥面，
// tool.path 一个字不动，所以 2D 平面图里桥还是原来那条直带（只描外轮廓，内部接缝不画）。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createBridge, createBrokenBridge, setToolField, findTool, duplicateTool,
  resizeToolToAabb, materializeAll, spanArchPath, archOffsetAt, spanArchMaxSlope,
  spanPlanParts, toolPathLength,
  ARCH_SEGMENT_STEP, MAX_ARCH_SEGMENTS,
} from '../src/shared/leveltools.js';
import { buildModel } from '../src/shared/model.js';
import { archBridgePlan, outerEdges, pointInPolygon } from '../src/shared/bridge-plan.js';

const AREA = { id: 'A1', aabb: [0, 40, 0, 30, 0, 12], name: '测试区' };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '拱桥测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

const ctx = (extra = {}) => ({ area: JSON.parse(JSON.stringify(AREA)), z: 0, width: 2.4, ...extra });
const shapesOf = (doc, toolId) => doc.birdseye.shapes.filter((s) => s.tool === toolId);
const decksOf = (doc, toolId) => shapesOf(doc, toolId).filter((s) => s.kind === 'bridge');
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≈ ${b}（±${tol}）`);

test('圆弧起拱量：两端 0、中点 = 拱高', () => {
  near(archOffsetAt(0, 20, 2), 0, 1e-9, '起点不起拱');
  near(archOffsetAt(10, 20, 2), 2, 1e-9, '中点 = 拱高');
  near(archOffsetAt(20, 20, 2), 0, 1e-9, '终点回到 0');
  near(archOffsetAt(5, 20, 2), archOffsetAt(15, 20, 2), 1e-9, '左右对称');
  assert.ok(archOffsetAt(5, 20, 2) > 0 && archOffsetAt(5, 20, 2) < 2, '中间逐步抬升');
});

test('采样路径：原折线点一个不少，每段按 1.2 m 切成短段', () => {
  const sampled = spanArchPath([[0, 0, 0], [20, 0, 0]], 2);
  assert.equal(sampled.length, Math.ceil(20 / ARCH_SEGMENT_STEP) + 1);
  near(sampled[0][0], 0, 1e-6, '起点在');
  near(sampled[sampled.length - 1][0], 20, 1e-6, '终点在');
  assert.ok(sampled.some((p) => Math.abs(p[2] - 2) < 0.05), '中间某点抬到拱高');
  // 折线桥：原拐点必须留着（平面形状不变）
  const bent = spanArchPath([[0, 0, 0], [10, 0, 0], [10, 10, 0]], 1.5);
  assert.ok(bent.some((p) => Math.abs(p[0] - 10) < 1e-6 && Math.abs(p[1] - 0) < 1e-6), '拐点还在');
  assert.ok(bent.some((p) => Math.abs(p[0] - 10) < 1e-6 && Math.abs(p[1] - 10) < 1e-6), '终点还在');
  // 超长桥封顶
  const long = spanArchPath([[0, 0, 0], [200, 0, 0]], 3);
  assert.ok(long.length - 1 <= MAX_ARCH_SEGMENTS, '分块数有上限');
});

test('拱高 0 = 现在的直桥（一块桥面、路径不变）', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 5], [22, 5]], ctx());
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.tool.archHeight, 0, '默认没有拱');
  assert.equal(decksOf(doc, res.tool.id).length, 1, '直桥仍是一整块桥面');
  assert.deepEqual(findTool(doc, res.tool.id).path, [[2, 5, 0], [22, 5, 0]], '路径没被改');
});

test('拱桥：桥面切成多块、中间拱到「拱高」，平面范围不变（2D 才是直的）', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 5], [22, 5]], ctx());
  const id = res.tool.id;
  const flat = decksOf(doc, id);
  const flatPlan = [flat[0].aabb[0], flat[0].aabb[1], flat[0].aabb[2], flat[0].aabb[3]];

  assert.equal(setToolField(doc, id, 'archHeight', 2).ok, true, '拱高 2 m 能设');
  const pieces = decksOf(doc, id);
  assert.equal(pieces.length, Math.ceil(20 / ARCH_SEGMENT_STEP), '每块约 1.2 m');
  assert.ok(pieces.every((s) => s.kind === 'bridge' && s.obb && s.part), '每块仍是普通桥面（kind / obb 不变）');

  const top = Math.max(...pieces.map((s) => s.aabb[5]));
  near(top, 2, 0.05, '拱顶在桥面高 + 拱高');
  const nearEnd = pieces.filter((s) => s.aabb[0] < 3).map((s) => s.aabb[5]);
  assert.ok(Math.max(...nearEnd) < 1, '靠端头的块还没拱起来（两端仍落在原标高）');

  const x0 = Math.min(...pieces.map((s) => s.aabb[0]));
  const x1 = Math.max(...pieces.map((s) => s.aabb[1]));
  const y0 = Math.min(...pieces.map((s) => s.aabb[2]));
  const y1 = Math.max(...pieces.map((s) => s.aabb[3]));
  near(x0, flatPlan[0], 0.01, '平面起点不变');
  near(x1, flatPlan[1], 0.01, '平面终点不变');
  near(y0, flatPlan[2], 0.01, '桥面宽一侧不变');
  near(y1, flatPlan[3], 0.01, '桥面宽另一侧不变');

  assert.deepEqual(findTool(doc, id).path, [[2, 5, 0], [22, 5, 0]], 'tool.path 没被采样稿改掉（2D 靠这个画直带）');
  near(Number(findTool(doc, id).archHeight), 2, 1e-9, '拱高落进工具参数');
});

test('断桥同样能拱：末端仍不接任何东西、不报错', () => {
  const doc = blankDoc();
  const res = createBrokenBridge(doc, [[2, 20], [18, 20]], ctx());
  assert.equal(res.ok, true, res.reason);
  const id = res.tool.id;
  assert.equal(setToolField(doc, id, 'archHeight', 1.5).ok, true);
  const pieces = decksOf(doc, id);
  assert.equal(pieces.length, Math.ceil(16 / ARCH_SEGMENT_STEP));
  assert.ok(pieces.every((s) => s.kind === 'bridge'), '断桥复用 bridge kind');
  near(Math.max(...pieces.map((s) => s.aabb[5])), 1.5, 0.05, '断桥也拱到拱高');
});

test('拱太高会被拒绝（玩家走不上去）：上限按 44° 算', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 5], [22, 5]], ctx());
  const id = res.tool.id;
  assert.ok(spanArchMaxSlope(findTool(doc, id).path, 2) < 44, '2 m 拱可走');
  assert.ok(spanArchMaxSlope(findTool(doc, id).path, 6) > 44, '6 m 拱太陡');
  const bad = setToolField(doc, id, 'archHeight', 6);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /44/, '提示里给出坡度上限');
  assert.equal(Number(findTool(doc, id).archHeight), 0, '拒绝后拱高不生效');
  assert.equal(decksOf(doc, id).length, 1, '拒绝后桥面照旧');
});

test('栏杆 / 侧矮墙跟着拱走', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 5], [22, 5]], ctx());
  const id = res.tool.id;
  assert.equal(setToolField(doc, id, 'archHeight', 2).ok, true);
  const rails = shapesOf(doc, id).filter((s) => s.kind === 'railing');
  assert.equal(rails.length, decksOf(doc, id).length * 2, '每块桥面左右各一根');
  near(Math.max(...rails.map((s) => s.aabb[5])), 3, 0.05, '栏杆顶 = 拱顶 + 栏杆高');

  // 有侧矮墙时不出栏杆，矮墙同样被切成多段
  assert.equal(setToolField(doc, id, 'wallThickness', 0.3).ok, true);
  assert.equal(shapesOf(doc, id).filter((s) => s.kind === 'railing').length, 0);
  const walls = shapesOf(doc, id).filter((s) => String(s.part).startsWith('wall:'));
  assert.ok(walls.length >= decksOf(doc, id).length, '侧墙也按块切');
  assert.ok(Math.max(...walls.map((s) => s.aabb[5])) > 2, '侧墙跟到拱顶');
});

test('2D：拱桥按「没有拱的同一条桥」的平面分解画 —— 桥面仍是原来那一条直带', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 5], [22, 5]], ctx());
  const id = res.tool.id;

  const flatPlan = spanPlanParts(findTool(doc, id));
  assert.equal(flatPlan.filter((p) => p.kind === 'bridge').length, 1, '直桥：一块桥面多边形');
  assert.equal(flatPlan.filter((p) => p.kind === 'railing').length, 2, '直桥：两侧各一条栏杆');

  assert.equal(setToolField(doc, id, 'archHeight', 2).ok, true);
  let model = buildModel(doc);
  assert.equal(archivedDeckCount(model, id), Math.ceil(20 / ARCH_SEGMENT_STEP), '3D 侧仍是 17 块');

  // 二维只认工具的平面分解：拱不参与 → 桥面还是一整块
  const plan = archBridgePlan(findTool(doc, id));
  const deckPolys = plan.get('bridge') || [];
  assert.equal(deckPolys.length, 1, '二维不是 17 块，是一整块直带');
  assert.deepEqual(deckPolys[0], flatPlan.find((p) => p.kind === 'bridge').poly, '平面上与直桥逐值相同');
  assert.equal((plan.get('railing') || []).length, 2, '栏杆在二维也还是两侧各一条');
  assert.equal(outerEdges(deckPolys).length, 4, '一整块桥面 → 描四条边');

  // 外轮廓算法：块与块重叠时，落在别人内部的那条边不描
  const wide = [[0, 0], [10, 0], [10, 2], [0, 2]];
  const over = [[9, 0], [13, 0], [13, 2], [9, 2]];
  assert.equal(pointInPolygon(wide, 5, 1), true, '点在内部');
  assert.equal(pointInPolygon(wide, 11, 1), false, '点在外部');
  assert.equal(outerEdges([wide, over]).length, 6, '两块重叠 → 内部两条边跳过');
});

function archivedDeckCount(model, toolId) {
  return model.shapes.filter((s) => s.tool === toolId && s.kind === 'bridge').length;
}

test('复制保留拱高、缩放按桥长等比改拱高', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 5], [22, 5]], ctx());
  const id = res.tool.id;
  assert.equal(setToolField(doc, id, 'archHeight', 2).ok, true);

  const copy = duplicateTool(doc, id);
  assert.ok(copy && copy.tool);
  near(Number(copy.tool.archHeight), 2, 1e-9, '副本带着拱高');
  assert.ok(decksOf(doc, copy.tool.id).length > 1, '副本也是拱桥');

  // 桥长约 20 → 约 9.65 m（缩放按整组包围盒算）：拱高按同一比例缩，形状还是同一条弧
  const lenBefore = toolPathLength(findTool(doc, id));
  const archBefore = Number(findTool(doc, id).archHeight);
  assert.equal(resizeToolToAabb(doc, id, [2, 12, 3.8, 6.2, 0, 1]).ok, true);
  const after = findTool(doc, id);
  const lenAfter = toolPathLength(after);
  assert.ok(lenAfter < lenBefore, '桥变短了');
  near(Number(after.archHeight), archBefore * (lenAfter / lenBefore), 1e-6, '拱高随桥长等比缩放');
});

test('拱桥也算可走桥面：构件 id 在同参数下稳定（改回去不炸 id）', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 5], [22, 5]], ctx());
  const id = res.tool.id;
  assert.equal(setToolField(doc, id, 'archHeight', 2).ok, true);
  const ids = shapesOf(doc, id).map((s) => s.id).sort();
  materializeAll(doc);
  assert.deepEqual(shapesOf(doc, id).map((s) => s.id).sort(), ids, '同样参数重算，构件 id 不变');
  assert.equal(setToolField(doc, id, 'archHeight', 0).ok, true);
  assert.equal(decksOf(doc, id).length, 1, '拱高归零回到一整块直桥面');
  assert.ok(decksOf(doc, id)[0].aabb, '直桥面还在');
});

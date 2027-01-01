// 二维「底面拼块」合片（2026-12-11 用户要求）：一整片地面被工具切成很多块时，
// 二维不再每块各描一圈边 —— 按「工具 + kind」合成一条 path 只填一次、只描外轮廓，
// 块与块之间不再露出竖线；每块仍留透明命中区，点选 / 选中高亮照旧。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createPolyRoom, createRoom, createCorridor, createBridge, setToolField, addLocalAdjustment, setLocalAdjustment,
} from '../src/shared/leveltools.js';
import { archedBridgeIds } from '../src/shared/bridge-plan.js';
import {
  DECK_KINDS, deckKeyOf, planPolygonOf, deckGroups, deckPathD, signedPlanArea,
} from '../src/shared/deck-plan.js';
import { outerEdges } from '../src/shared/bridge-plan.js';

const AREA = { id: 'A1', aabb: [-2, 30, -2, 20, 0, 10], name: '测试区' };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '底面合片测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

const ctx = (extra = {}) => ({ area: JSON.parse(JSON.stringify(AREA)), z: 0, ...extra });
const shapesOf = (doc, toolId) => doc.birdseye.shapes.filter((s) => s.tool === toolId);

test('合片的 kind 只有地板 / 桥面；没有工具归属的散件不合并', () => {
  assert.deepEqual([...DECK_KINDS].sort(), ['bridge', 'floor']);
  assert.equal(deckKeyOf({ kind: 'floor', tool: 'T1' }), 'T1|floor');
  assert.equal(deckKeyOf({ kind: 'bridge', tool: 'T1' }), 'T1|bridge');
  assert.equal(deckKeyOf({ kind: 'wall', tool: 'T1' }), '', '墙不参与合片');
  assert.equal(deckKeyOf({ kind: 'floor' }), '', '没工具归属的散件不动');
});

test('局部调整后的自定义房间：多块地面合一片，墙不进来', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, [[0, 0], [14, 0], [14, 4], [18, 8], [18, 14], [4, 14], [0, 10]], {
    ...ctx(), wallHeight: 3, wallThickness: 0.3,
  });
  assert.equal(res.ok, true, res.reason);
  const added = addLocalAdjustment(doc, res.tool.id, [12, 18, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [0, 0, 1] }).ok, true);
  const floors = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'floor');
  assert.ok(floors.length > 1, `局部调整后地面分成多块（实际 ${floors.length}）`);

  const groups = deckGroups(doc.birdseye.shapes);
  assert.equal(groups.size, 1, '一片地面只出一组');
  const plan = groups.get(`${res.tool.id}|floor`);
  assert.ok(plan, '按 工具|floor 归组');
  assert.equal(plan.polys.length, floors.filter((s) => s.plan).length, '带外轮廓的每一片都在组里（不丢块 → 点选不丢）');
  assert.equal(plan.kind, 'floor');
  assert.ok(plan.polys.every((p) => p.length >= 3), '贴合轮廓的碎片是任意多边形');
});

test('整块房间只有一块地板 → 不合并，照老画法', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x: 0, y: 0, w: 8, h: 6 }, ctx());
  assert.equal(res.ok, true, res.reason);
  assert.equal(deckGroups(doc.birdseye.shapes).size, 0, '单块地板不用合成');
});

test('折线通道：每段地面 + 转角补块合成一片（墙不进来）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [14, 5], [14, 16]], ctx({ width: 4, wallHeight: 3 }));
  assert.equal(res.ok, true, res.reason);
  const floors = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'floor');
  assert.ok(floors.length >= 3, `两段地面 + 转角补块（实际 ${floors.length}）`);
  const groups = deckGroups(doc.birdseye.shapes);
  const plan = groups.get(`${res.tool.id}|floor`);
  assert.ok(plan, '通道地面也合成一片');
  assert.equal(plan.polys.length, floors.length);
  assert.ok(plan.polys.every((p) => p.length >= 3), '带 obb 的块按俯视多边形出');
});

test('拱桥不参与合片（它另有平面分解画法）；直桥照常合一整片', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 5], [22, 5]], ctx({ width: 2.4 }));
  const id = res.tool.id;
  assert.equal(deckGroups(doc.birdseye.shapes).size, 0, '直桥只有一块桥面 → 不合并');

  assert.equal(setToolField(doc, id, 'archHeight', 2).ok, true);
  const archIds = archedBridgeIds(doc.birdseye.tools);
  assert.equal(archIds.has(id), true);
  assert.equal(deckGroups(doc.birdseye.shapes, archIds).size, 0, '拱桥的块交给 bridge-plan 画');
  // 不排除的话它们本来会被合片（说明排除是有意义的）
  assert.equal(deckGroups(doc.birdseye.shapes).size, 1, '不排除时是一组桥面块');
});

test('合成一条 path：每块一个子路径、绕向统一（nonzero 才是并集）', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, [[0, 0], [14, 0], [14, 4], [18, 8], [18, 14], [4, 14], [0, 10]], {
    ...ctx(), wallHeight: 3, wallThickness: 0.3,
  });
  const added = addLocalAdjustment(doc, res.tool.id, [12, 18, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [0, 0, 1] }).ok, true);
  const plan = deckGroups(doc.birdseye.shapes).get(`${res.tool.id}|floor`);
  // 故意把一半块反转绕向：合成后必须仍然是同一绕向，否则 nonzero 会把重叠处挖空
  const mixed = plan.polys.map((p, i) => (i % 2 ? p.slice().reverse() : p));
  const d = deckPathD(mixed, ([x, y]) => [x * 10, y * 10]);
  assert.equal(d.split('M ').length - 1, mixed.length, '每块一个子路径');
  assert.ok(d.trim().endsWith('Z'), '子路径闭合');

  // 方块网格：外轮廓只剩四周 8 条边，中间 8 次内部边不描
  const grid = [
    [[0, 0], [1, 0], [1, 1], [0, 1]],
    [[1, 0], [2, 0], [2, 1], [1, 1]],
    [[0, 1], [1, 1], [1, 2], [0, 2]],
    [[1, 1], [2, 1], [2, 2], [1, 2]],
  ];
  assert.equal(outerEdges(grid).length, 8, '2×2 块：只描外面 8 条边');
});

test('平面多边形：有 obb 用投影多边形，没有就用 aabb 四角', () => {
  const rect = planPolygonOf({ aabb: [0, 2, 4, 6, 0, 0.4] });
  assert.deepEqual(rect, [[0, 4], [2, 4], [2, 6], [0, 6]], 'aabb → 平面四角（x / y）');
  assert.equal(planPolygonOf({ aabb: [0, 1] }), null, 'aabb 不完整不加进合片');
  const obb = { center: [0, 0, 0], size: [2, 2, 0.4], yaw: 45, pitch: 0 };
  const poly = planPolygonOf({ aabb: [-1, 1, -1, 1, 0, 0.4], obb });
  assert.equal(poly.length, 4, '带 yaw 的块也出四边形');
  assert.ok(Math.abs(signedPlanArea(poly)) > 0, '有面积');
});

test('view2d：合成片只画一次、垫在构件底下，点选走各自的透明命中区', () => {
  const src = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
  assert.match(src, /deckGroups\(model\.shapes, archIds\)/, '按模型里的构件分组，拱桥排除在外');
  assert.match(src, /deckPathD\(plan\.polys, /, '合成一条 path');
  assert.match(src, /fill-rule="nonzero"/, 'nonzero 填充（统一绕向后是并集）');
  assert.match(src, /stroke="none" pointer-events="none"/, '合成片不吃指针');
  assert.match(src, /planPolygonOf\(shape\)/, '每块仍出命中多边形');
  assert.match(src, /fill-opacity="0" stroke="none" pointer-events="all"/, '命中区透明但点得中');
  assert.match(src, /if \(active && !deckHighlighted\.has\(deck\)\)/, '整片选中只高亮一次');
  assert.match(src, /paintDeckEdges\(deck, color, 2\.2, 0\.95\)/, '高亮画的是外轮廓，不是一块块描边');
  assert.doesNotMatch(src, /esc\(shape\.id\)<\/text>/, '画布上不标 S 编号（2026-12-12 用户拍板）');

  // 合成片在构件循环之前画（垫底），构件循环仍在
  const deckAt = src.indexOf('deckPlans.values()');
  const loopAt = src.indexOf('for (const shape of orderedShapes)');
  assert.ok(deckAt > 0 && loopAt > deckAt, '先合成底面，再画构件');
});

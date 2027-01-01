// T3 · §9.3 五类 13 工具：窄檐挂墙 / 桥 · 断桥 / 门窗族（门 · 门廊 · 窗户）/ 圆锥 · 立方体 /
// req1 房间互切 / req2 端点遇门让位 / 通用编辑。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TOOL_TYPES, TOOL_CATEGORIES, TOOLS, toolById, toolLabel,
  createRoom, createCorridor, createWall, createDoor,
  createLedge, createBridge, createBrokenBridge, createPorch, createWindow, createCone, createCube,
  findTool, toolsOf, toolUnion, toolSummary, materializeAll,
  moveTool, resizeToolToAabb, setToolField, duplicateTool, removeTool, setCorridorPath,
  detachDoor, moveDoorTo, attachLedge, detachLedge, moveLedgeTo, findLedgeHost,
  doorsOn, openingsOn, hostedTools, openingOfOpening, openingOfDoor, isOpener,
  materializeNeighborsAffected, materializeCorridorAffected,
} from '../src/shared/leveltools.js';
import { corridorBands } from '../src/shared/wallcut.js';

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '新工具测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: 3, ...extra };
}

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

function overlaps(a, b) {
  return a[0] < b[1] - 1e-6 && b[0] < a[1] - 1e-6
    && a[2] < b[3] - 1e-6 && b[2] < a[3] - 1e-6
    && a[4] < b[5] - 1e-6 && b[4] < a[5] - 1e-6;
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape && shape.tool === toolId);
}

function signature(shapes) {
  return shapes
    .map((shape) => `${shape.part}|${shape.aabb.map((v) => v.toFixed(6)).join(',')}`)
    .sort();
}

function wallPartsOf(doc, toolId) {
  return shapesOf(doc, toolId).filter((shape) => shape.kind === 'wall');
}

function rectOfPoly(poly) {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

function overlapArea(a, b) {
  const w = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[2], b[2]);
  return w > 0 && h > 0 ? w * h : 0;
}

/** 墙体（XY 足迹）落在给定矩形里的命中面积；默认跳过自定义房间角柱。 */
function wallHitArea(doc, toolId, rect, { skipParts = ['joint:'] } = {}) {
  let area = 0;
  for (const shape of wallPartsOf(doc, toolId)) {
    if (skipParts.some((prefix) => String(shape.part).startsWith(prefix))) continue;
    area += overlapArea([shape.aabb[0], shape.aabb[1], shape.aabb[2], shape.aabb[3]], rect);
  }
  return area;
}

// ---------------------------------------------------------------------------
// 声明表（§9.3.1 / §9.3.3）
// ---------------------------------------------------------------------------

test('声明表：4 类 21 工具、TOOL_TYPES 顺序固定、新工具的 default / min / wallMounted', () => {
  assert.deepEqual(TOOL_TYPES, [
    'room', 'polyroom', 'platform', 'polyplatform', 'corridor', 'ledge', 'bridge', 'brokenbridge',
    'door', 'mechdoor', 'porch', 'window', 'cylinder', 'cone', 'cube', 'stair', 'deck', 'wall', 'railing', 'cut', 'mountain',
  ]);
  assert.equal(TOOLS.length, 21);
  assert.deepEqual(TOOLS.map((tool) => tool.id).sort(), [...TOOL_TYPES].sort());
  // 2026-12-12：房间 / 自定义房间 / 矩形平台 / 自定义平台都归「房间类型」；装饰组不再写那句提示。
  assert.deepEqual(TOOL_CATEGORIES.map((cat) => cat.id), ['roomtype', 'corridor', 'opening', 'decor']);
  assert.deepEqual(TOOL_CATEGORIES.map((cat) => cat.label), ['房间类型', '通道', '门窗', '装饰']);
  assert.equal(TOOL_CATEGORIES.find((cat) => cat.id === 'decor').hint, '');
  // 分类归属（§9.3.1）
  const catOf = (id) => toolById(id).cat;
  for (const id of ['room', 'polyroom', 'platform', 'polyplatform']) assert.equal(catOf(id), 'roomtype', id);
  for (const id of ['corridor', 'ledge', 'bridge', 'brokenbridge']) assert.equal(catOf(id), 'corridor', id);
  for (const id of ['door', 'mechdoor', 'porch', 'window']) assert.equal(catOf(id), 'opening', id);
  for (const id of ['cylinder', 'cone', 'cube', 'stair', 'deck', 'wall', 'railing', 'cut', 'mountain']) assert.equal(catOf(id), 'decor', id);
  // 默认 / 最小尺寸
  assert.deepEqual(toolById('platform').default, [4, 4]);
  assert.deepEqual(toolById('platform').min, [0.6, 0.6]);
  assert.deepEqual(toolById('ledge').default, [3, 0.8]);
  assert.deepEqual(toolById('porch').default, [1.6, 0.4]);
  assert.deepEqual(toolById('window').default, [1.2, 0.3]);
  assert.deepEqual(toolById('cone').default, [2, 2]);
  assert.deepEqual(toolById('cube').default, [2, 2]);
  assert.equal(toolById('corridor').defaultWidth, 2.4);
  for (const tool of TOOLS) {
    assert.ok(Array.isArray(tool.default) || tool.path, `${tool.id} 要有 default 或 path`);
    if (!tool.path) assert.equal(tool.min.length, 2, `${tool.id} 的 min`);
  }
  // 路径类 / 挂墙类
  for (const id of ['bridge', 'brokenbridge', 'polyplatform', 'mountain']) assert.equal(toolById(id).path, true, id);
  for (const id of ['polyplatform', 'mountain']) assert.equal(toolById(id).closed, true, id);
  for (const id of ['ledge', 'porch', 'window', 'door', 'mechdoor', 'wall', 'railing']) assert.equal(toolById(id).wallMounted, true, id);
  // 中文别名
  for (const [id, label] of [
    ['ledge', '窄檐'], ['bridge', '桥梁'], ['brokenbridge', '断桥'],
    ['porch', '门廊'], ['window', '窗户'], ['cone', '圆锥'], ['cube', '立方体'],
    ['platform', '矩形平台'], ['polyplatform', '自定义平台'],
    ['door', '装饰门'], ['mechdoor', '可交互门'],
  ]) {
    assert.equal(toolLabel(id), label, id);
  }
});

// ---------------------------------------------------------------------------
// 窄檐（D1：必须挂墙 + 级联删 + 宿主段消失退化）
// ---------------------------------------------------------------------------

test('窄檐：附近没墙时拒绝（ok:false + 中文原因），有墙时物化 1 件 kind ledge', () => {
  const doc = blankDoc();
  const miss = createLedge(doc, [6, 15], 'x', ctx());
  assert.equal(miss.ok, false);
  assert.equal(miss.reason, '附近没有墙：窄檐必须挂在墙上');
  assert.equal(toolsOf(doc).length, 0, '拒绝时不落半成品');

  const wall = createWall(doc, { x0: 3, x1: 9, y0: 5, y1: 5.4 }, 'x', ctx()).tool;
  const res = createLedge(doc, [6, 5.2], 'x', ctx());
  assert.equal(res.ok, true, res.reason);
  const ledge = res.tool;
  assert.equal(ledge.type, 'ledge');
  assert.deepEqual(ledge.host.tool, wall.id);
  assert.equal(ledge.host.side, 'main');
  near(ledge.host.t, 0.5, 1e-6, '落点 t（§9.3.3 放在 host.t）');
  assert.equal(ledge.out, 1, '挑出方向来自落点所在的墙侧');
  near(ledge.width, 3, 1e-9, '宽');
  near(ledge.depth, 0.8, 1e-9, '挑出');
  near(ledge.thickness, 0.2, 1e-9, '板厚');
  const shapes = shapesOf(doc, ledge.id);
  assert.equal(shapes.length, 1, '一件檐板');
  assert.equal(shapes[0].kind, 'ledge');
  assert.equal(shapes[0].part, 'body');
  assert.equal(shapes[0].group, `tool:${ledge.id}`);
  // 檐板：宽 × 挑出 × 板厚，顶面 = z + height，横向从墙面挑出
  const box = shapes[0].aabb;
  near(box[1] - box[0], 3, 1e-6, 'aabb 宽 = 宽参数');
  near(box[3] - box[2], 0.8, 1e-6, 'aabb 挑出 = depth');
  near(box[5], ledge.z + ledge.height, 1e-6, '顶面 = z + 距地高');
  near(box[4], ledge.z + ledge.height - ledge.thickness, 1e-6, '底面 = 顶面 − 板厚');
  near(box[2], 5.4, 1e-6, '檐板从墙外面（+v 侧）起挑');
  // 不切墙：宿主墙仍是完整一段
  assert.deepEqual(wallPartsOf(doc, wall.id).map((s) => s.part), ['wall:main:seg:0']);
});

test('窄檐：参数可改后重算（宽 / 挑出 / 距地高 / 板厚）', () => {
  const doc = blankDoc();
  createWall(doc, { x0: 3, x1: 9, y0: 5, y1: 5.4 }, 'x', ctx());
  const ledge = createLedge(doc, [6, 5.2], 'x', ctx()).tool;
  for (const [field, value, check] of [
    ['width', 4.4, (box) => near(box[1] - box[0], 4.4, 1e-6, '宽')],
    ['depth', 1.2, (box) => near(box[3] - box[2], 1.2, 1e-6, '挑出')],
    ['height', 1.2, (box) => near(box[5], 1.2, 1e-6, '顶面')],
    ['thickness', 0.3, (box) => near(box[5] - box[4], 0.3, 1e-6, '板厚')],
  ]) {
    assert.equal(setToolField(doc, ledge.id, field, value).ok, true, field);
    check(shapesOf(doc, ledge.id)[0].aabb);
  }
  assert.equal(setToolField(doc, ledge.id, 'nonsense', 1).ok, false);
  // 檐板不越出宿主墙的横向范围之外太多：仍在 3..9 之内
  const box = shapesOf(doc, ledge.id)[0].aabb;
  assert.ok(box[0] >= 3 && box[1] <= 9);
});

test('窄檐：宿主工具删除时窄檐一起删；宿主段消失时退化成自由放置（保留 center / axis）', () => {
  // 级联删
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 3, x1: 9, y0: 5, y1: 5.4 }, 'x', ctx()).tool;
  const ledge = createLedge(doc, [6, 5.2], 'x', ctx()).tool;
  assert.equal(toolsOf(doc).length, 2);
  const removed = removeTool(doc, wall.id);
  assert.equal(removed.ok, true);
  assert.equal(findTool(doc, ledge.id), null, '窄檐跟着宿主一起删');
  assert.equal(doc.birdseye.shapes.length, 0, '构件也清干净');

  // 宿主段消失：L 形通道第 2 段上的窄檐，通道改成直线后退化为自由放置
  const doc2 = blankDoc();
  const cor = createCorridor(doc2, [[2, 5], [8, 5], [8, 12]], ctx({ width: 2.4 }));
  assert.equal(cor.ok, true, cor.reason);
  const host = findLedgeHost(doc2, [9.35, 8], { width: 3 });
  assert.ok(host, '右侧墙应能找到宿主');
  assert.equal(host.seg, 1, '落在第 2 段');
  const ledge2 = createLedge(doc2, [9.35, 8], 'y', ctx()).tool;
  assert.equal(ledge2.host.seg, 1);
  assert.ok(shapesOf(doc2, ledge2.id).length, '有檐板');
  const straightened = setCorridorPath(doc2, cor.tool.id, [[2, 5], [8, 5]], AREA);
  assert.equal(straightened.ok, true, straightened.reason);
  assert.equal(ledge2.host, null, '宿主段没了 → 退化');
  assert.ok(ledge2.center && ledge2.axis, '保留 center / axis 备份');
  const shapes = shapesOf(doc2, ledge2.id);
  assert.equal(shapes.length, 1, '退化后仍是一块檐板');
  near(shapes[0].aabb[5] - shapes[0].aabb[4], ledge2.thickness, 1e-6, '板厚不丢');
});

test('窄檐：拖动沿墙滑动、跨到另一侧翻 out、拖离退化、再挂回去', () => {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 3, x1: 9, y0: 5, y1: 5.4 }, 'x', ctx()).tool;
  const ledge = createLedge(doc, [5, 5.2], 'x', ctx()).tool;
  assert.equal(ledge.out, 1);
  // 沿墙滑到 x = 7
  assert.equal(moveLedgeTo(doc, ledge.id, [7, 5.2]).ok, true);
  near(ledge.host.t, 4 / 6, 1e-6, 't 跟着走');
  assert.equal(ledge.out, 1, '贴着墙面拖不翻方向');
  // 跨到另一侧（y < 5）
  assert.equal(moveLedgeTo(doc, ledge.id, [7, 4.6]).ok, true);
  assert.equal(ledge.out, -1, '跨到墙的 −v 侧就翻挑出方向');
  // 拖离（超过 HOST_DETACH）→ 自由放置
  assert.equal(moveLedgeTo(doc, ledge.id, [7, 10]).ok, true);
  assert.equal(ledge.host, null);
  assert.deepEqual(ledge.center, [7, 10]);
  // 挂回去
  const back = attachLedge(doc, ledge.id, wall.id, 'main', 0, 0.5, 1);
  assert.equal(back.ok, true, back.reason);
  assert.deepEqual(ledge.host, { tool: wall.id, side: 'main', seg: 0, t: 0.5 });
  near(ledge.host.t, 0.5, 1e-6);
  // detachLedge 保留 center
  const center = [...ledge.center];
  assert.equal(detachLedge(doc, ledge.id), true);
  assert.equal(ledge.host, null);
  assert.deepEqual(ledge.center, center);
});

// ---------------------------------------------------------------------------
// 桥 / 断桥（D6）
// ---------------------------------------------------------------------------

test('桥梁：每段一块可走桥面（kind bridge）+ 默认两侧栏杆；L 形有转角补块', () => {
  const doc = blankDoc();
  const res = createBridge(doc, [[2, 12, 0], [8, 12, 0], [8, 17, 0]], ctx({ width: 2.4 }));
  assert.equal(res.ok, true, res.reason);
  const bridge = res.tool;
  assert.equal(bridge.type, 'bridge');
  near(bridge.width, 2.4, 1e-9);
  assert.equal(bridge.railing, true);
  const shapes = shapesOf(doc, bridge.id);
  const decks = shapes.filter((shape) => String(shape.part).startsWith('floor:seg:'));
  assert.equal(decks.length, 2, '两段各一块桥面');
  for (const deck of decks) {
    assert.equal(deck.kind, 'bridge', '桥面 kind = bridge（下游按可走处理）');
    assert.ok(deck.obb, '桥面带 obb');
    near(deck.aabb[5], 0, 1e-3, '桥面顶面 = 路径 z');
    near(deck.obb.size[1], 2.4, 1e-6, '横向 = 净宽（看 obb，别用斜段的 aabb）');
  }
  assert.deepEqual(decks.map((deck) => deck.obb.size[0]).sort((a, b) => a - b), [5, 6], '沿段长 = 段长');
  assert.ok(shapes.some((shape) => String(shape.part).startsWith('floor:corner:')), '0 次转角补块');
  const railings = shapes.filter((shape) => shape.kind === 'railing');
  assert.equal(railings.length, 4, '两段 × 两侧栏杆');
  for (const rail of railings) near(rail.aabb[5] - rail.aabb[4], 1, 1e-6, '栏杆高 1.0');
  assert.ok(shapes.every((shape) => shape.group === `tool:${bridge.id}` && shape.part));
});

test('桥梁：关栏杆 / 开侧矮墙 / 改宽 / 改 z 都会重算', () => {
  const doc = blankDoc();
  const bridge = createBridge(doc, [[2, 12], [8, 12]], ctx({ width: 2.4 })).tool;
  assert.equal(setToolField(doc, bridge.id, 'railing', 0).ok, true);
  assert.equal(shapesOf(doc, bridge.id).filter((s) => s.kind === 'railing').length, 0);
  assert.equal(setToolField(doc, bridge.id, 'wallThickness', 0.3).ok, true);
  const sideWalls = shapesOf(doc, bridge.id).filter((s) => String(s.part).startsWith('wall:'));
  assert.equal(sideWalls.length, 2, '两侧矮墙');
  for (const wall of sideWalls) near(wall.aabb[5] - wall.aabb[4], 1, 1e-6, '矮墙高 1.0');
  assert.equal(setToolField(doc, bridge.id, 'railing', 1).ok, true);
  assert.equal(shapesOf(doc, bridge.id).filter((s) => s.kind === 'railing').length, 0, '有矮墙就不再叠栏杆');
  assert.equal(setToolField(doc, bridge.id, 'width', 3).ok, true);
  near(bridge.width, 3, 1e-9);
  const deck = shapesOf(doc, bridge.id).find((s) => String(s.part).startsWith('floor:seg:'));
  near(deck.aabb[3] - deck.aabb[2], 3 + 2 * 0.3, 1e-6, '带矮墙时桥面横向 = 净宽 + 2 × 侧墙厚');
  assert.equal(setToolField(doc, bridge.id, 'z', 1.5).ok, true);
  const moved = shapesOf(doc, bridge.id).find((s) => String(s.part).startsWith('floor:seg:'));
  near(moved.aabb[5], 1.5, 1e-6, '桥面跟着 z 抬');
});

test('断桥：一端悬空不报错；桥端撞墙自动开洞（断到底）', () => {
  const doc = blankDoc();
  const broken = createBrokenBridge(doc, [[10, 15], [16, 15]], ctx({ width: 2 }));
  assert.equal(broken.ok, true, broken.reason);
  assert.equal(broken.tool.type, 'brokenbridge');
  assert.ok(shapesOf(doc, broken.tool.id).length >= 1, '悬空端照建，不报错');
  const deck = shapesOf(doc, broken.tool.id).find((s) => String(s.part).startsWith('floor:seg:'));
  assert.equal(deck.kind, 'bridge', '断桥复用 bridge kind');

  // 桥插进房间墙：墙断到底、不留过梁
  const room = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx()).tool;
  const before = wallPartsOf(doc, room.id).length;
  const bridge = createBridge(doc, [[5, 0.5], [5, 6]], ctx({ width: 2.4 }));
  assert.equal(bridge.ok, true, bridge.reason);
  const south = wallPartsOf(doc, room.id).filter((s) => String(s.part).startsWith('wall:s:'));
  assert.equal(south.some((s) => String(s.part).includes(':head:')), false, '桥口断到底，不留过梁');
  const segs = south.filter((s) => String(s.part).startsWith('wall:s:seg:'))
    .sort((a, b) => a.aabb[0] - b.aabb[0]);
  assert.equal(segs.length, 2, '南墙被切成两段');
  near(segs[0].aabb[1], 3.8, 1e-6, '断口左界 = 通行带左沿');
  near(segs[1].aabb[0], 6.2, 1e-6, '断口右界 = 通行带右沿');
  assert.ok(wallPartsOf(doc, room.id).length !== before);
  const bandRect = rectOfPoly(corridorBands(bridge.tool)[0].poly);
  assert.ok(wallHitArea(doc, room.id, bandRect) < 1e-6, '通行带里不该有墙');

  // D6 §9.8 风险 4：只按 z 区间重叠判定 —— 桥面高于墙顶时不切
  const doc3 = blankDoc();
  const room3 = createRoom(doc3, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx()).tool;
  const base = signature(wallPartsOf(doc3, room3.id));
  const high = createBridge(doc3, [[5, 0.5, 5], [5, 6, 5]], ctx({ width: 2.4 }));
  assert.equal(high.ok, true, high.reason);
  assert.deepEqual(signature(wallPartsOf(doc3, room3.id)), base, '桥面高于墙顶不该切墙');

  // D8（2026-12-10）：手动放的墙不被桥的通行带切（桥只切房间 / 自定义房间 / 通道的墙）
  const doc4 = blankDoc();
  const wall4 = createWall(doc4, { x0: 2, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx()).tool;
  const wall4Before = signature(shapesOf(doc4, wall4.id));
  const br4 = createBridge(doc4, [[6, 0.5], [6, 8]], ctx({ width: 2.4 }));
  assert.equal(br4.ok, true, br4.reason);
  assert.deepEqual(signature(shapesOf(doc4, wall4.id)), wall4Before, '手动墙不被桥切');
});

// ---------------------------------------------------------------------------
// 门窗族：门 / 门廊 / 窗户（D5）
// ---------------------------------------------------------------------------

test('门廊：3 件全 kind porch（顶板 + 两根柱），挂墙开洞留过梁、拖离合回', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 7 }, ctx()).tool;
  const door = doc.birdseye.tools.find((t) => t.type === 'mechdoor');
  const baseline = signature(wallPartsOf(doc, room.id));

  const res = createPorch(doc, [8, 2.15], 'x', ctx());
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.attached, true, '落在南墙上自动吸附');
  const porch = res.tool;
  assert.deepEqual(porch.host, { tool: room.id, side: 's', seg: 0 });
  const parts = shapesOf(doc, porch.id);
  assert.equal(parts.length, 3, '顶板 + 两根柱');
  assert.deepEqual(parts.map((s) => s.part).sort(), ['canopy', 'post:0', 'post:1']);
  assert.ok(parts.every((s) => s.kind === 'porch'), '全部 kind porch');
  const canopy = parts.find((s) => s.part === 'canopy');
  near(canopy.aabb[4], porch.z + porch.height, 1e-6, '顶板底面 = z + 洞口净高');
  near(canopy.aabb[5] - canopy.aabb[4], porch.canopyThickness, 1e-6, '顶板厚');
  near(canopy.aabb[1] - canopy.aabb[0], porch.width + 2 * porch.postSize, 1e-6, '顶板宽 = 洞口宽 + 2 × 柱');
  const posts = parts.filter((s) => String(s.part).startsWith('post:'));
  for (const post of posts) {
    near(post.aabb[4], porch.z, 1e-6, '柱底 = z');
    near(post.aabb[5], porch.z + porch.height, 1e-6, '柱顶 = 顶板底面');
    near(post.aabb[1] - post.aabb[0], porch.postSize, 1e-6, '柱截面');
  }
  // 顶板 / 柱在墙外（南墙外表面 y = 2），不伸进房间里
  assert.ok(canopy.aabb[3] <= 2 + 1e-6, `顶板挑到墙外，实际 y1 = ${canopy.aabb[3]}`);
  assert.ok(posts.every((post) => post.aabb[3] <= 2 + 1e-6));
  // 墙：门洞 + 过梁（洞口净高 < 墙高）
  const south = wallPartsOf(doc, room.id).filter((s) => String(s.part).startsWith('wall:s:'));
  assert.ok(south.some((s) => String(s.part) === `wall:s:head:${porch.id}`), '门廊上留过梁');

  // 拖离 → 墙合回（与加门廊之前的签名一致）
  assert.equal(detachDoor(doc, porch.id), true);
  assert.equal(porch.host, null);
  assert.deepEqual(signature(wallPartsOf(doc, room.id)), baseline, '取下后墙复原');
  assert.equal(shapesOf(doc, porch.id).length, 3, '自由门廊仍是 3 件');
  // 拖回墙上 → 重新开洞
  assert.equal(moveDoorTo(doc, porch.id, [8, 2.15]).ok, true);
  assert.ok(porch.host, '拖回自动吸附');
  assert.ok(wallPartsOf(doc, room.id).some((s) => String(s.part) === `wall:s:head:${porch.id}`));
  assert.ok(door);
});

test('窗户：切洞后保留窗台段 + 过梁段，窗工具只出窗台板（不出窗扇）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 7 }, ctx()).tool;
  const res = createWindow(doc, [4, 2.15], 'x', ctx({ sill: 1.2, height: 1 }));
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.attached, true);
  const win = res.tool;
  near(win.sill, 1.2, 1e-9);
  near(win.sillDepth, room.wallThickness + 0.1, 1e-9, 'sillDepth 默认 = 宿主墙厚 + 0.1');

  // 窗工具自身只出 1 件：窗台板
  const shapes = shapesOf(doc, win.id);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].kind, 'window');
  assert.equal(shapes[0].part, 'sill');
  const plate = shapes[0].aabb;
  near(plate[5], win.z + win.sill, 1e-6, '窗台板顶面 = z + sill');
  near(plate[5] - plate[4], win.sillThickness, 1e-6, '板厚');
  near(plate[1] - plate[0], win.width, 1e-6, '宽 = 洞口宽');
  near(plate[3] - plate[2], win.sillDepth, 1e-6, '深 = 墙厚 + 0.1（两侧各挑 0.05）');
  near((plate[2] + plate[3]) / 2, 2.15, 1e-6, '压在墙中心线上');

  // 墙：窗台段 [z, z+sill] + 过梁段 [z+sill+height, 墙顶]
  const south = wallPartsOf(doc, room.id).filter((s) => String(s.part).startsWith('wall:s:'));
  const sillSeg = south.find((s) => String(s.part) === `wall:s:sill:${win.id}`);
  assert.ok(sillSeg, '要有窗台墙段');
  near(sillSeg.aabb[4], 0, 1e-6, '窗台段底');
  near(sillSeg.aabb[5], win.sill, 1e-6, '窗台段顶 = 窗台高');
  const head = south.find((s) => String(s.part) === `wall:s:head:${win.id}`);
  assert.ok(head, '要有过梁段');
  near(head.aabb[4], win.sill + win.height, 1e-6, '过梁底 = 窗台 + 窗高');
  near(head.aabb[5], 3, 1e-6, '过梁顶 = 墙顶');
  // 洞口本身没有任何窗扇板：与洞口同高的构件只剩墙段
  const hole = [plate[0], plate[1], plate[2], plate[3], win.sill, win.sill + win.height];
  const fans = doc.birdseye.shapes.filter((shape) => shape.kind !== 'wall'
    && shape.kind !== 'floor' && shape.aabb[4] > win.sill - 0.01 && shape.aabb[4] < win.sill + win.height
    && overlaps(shape.aabb, hole));
  assert.deepEqual(fans.map((shape) => shape.kind), [], '洞口里不该有窗扇板');
});

test('门窗族通用化：openingsOn 含三类、doorsOn 只门、hostedTools 含窄檐；openingOfOpening 带 bottom', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 12, y0: 2, y1: 7 }, ctx()).tool;
  const win = createWindow(doc, [4, 2.15], 'x', ctx()).tool;
  const porch = createPorch(doc, [9.5, 2.15], 'x', ctx()).tool;
  const ledge = createLedge(doc, [6, 2.15], 'x', ctx()).tool;
  // 新房间默认门是可交互门（mechdoor）：再明摆一扇装饰门，看 doorsOn 只返装饰门 / openingsOn 算上两种门。
  const deco = createDoor(doc, [6, 2.15], 'x', ctx()).tool;
  assert.ok(deco);

  assert.deepEqual(doorsOn(doc, room.id, 's', 0).map((t) => t.type), ['door']);
  assert.deepEqual(openingsOn(doc, room.id, 's', 0).map((t) => t.type).sort(), ['door', 'mechdoor', 'porch', 'window']);
  assert.deepEqual(hostedTools(doc, room.id).map((t) => t.type).sort(), ['door', 'ledge', 'mechdoor', 'porch', 'window']);
  assert.equal(isOpener(ledge), false, '窄檐不是 opener');
  assert.equal(isOpener(win), true);

  const side = { ...findHostSideOf(doc, room.id, 's'), box: [2, 12, 2, 2.3, 0, 3] };
  const doorOpen = openingOfOpening(doc.birdseye.tools.find((t) => t.type === 'door'), side);
  assert.equal(doorOpen.bottom, 0, '门没有窗台');
  const winOpen = openingOfOpening(win, side);
  near(winOpen.bottom, win.sill, 1e-9, 'window 的 bottom = sill');
  near(winOpen.top, win.sill + win.height, 1e-9, 'top = sill + 窗高');
  near(winOpen.height, win.height, 1e-9, 'height 夹到「墙高 − bottom」');
  // 旧名别名指向同一个实现
  assert.equal(openingOfDoor, openingOfOpening);
  assert.ok(porch);
});

function findHostSideOf(doc, hostId, sideName) {
  const host = findTool(doc, hostId);
  const shapes = doc.birdseye.shapes;
  assert.ok(shapes.length);
  // 用宿主工具口径直接造 side：避免 import hostSides 之外的东西
  const [x0, x1, y0, y1] = host.footprint;
  const t = host.wallThickness;
  const z = host.z;
  const h = host.wallHeight;
  const box = sideName === 's'
    ? [x0, x1, y0, y0 + t, z, z + h]
    : [x0, x1, y1 - t, y1, z, z + h];
  return { tool: host.id, side: sideName, seg: 0, axis: 'x', box, z, height: h, thickness: t, margin: 0.05 };
}

test('门窗族：一面墙上三件不互相压住（freeGap 用开口族）,窗台 / 门廊参数可改', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 14, y0: 2, y1: 7 }, ctx()).tool;
  const a = createDoor(doc, [4, 2.15], 'x', ctx()).tool;
  const b = createWindow(doc, [4.4, 2.15], 'x', ctx()).tool;
  const c = createPorch(doc, [4.6, 2.15], 'x', ctx()).tool;
  assert.ok(a.host && b.host && c.host, '三件都挂上了');
  const spans = [a, b, c].map((item) => ({ id: item.id, center: item.t, width: item.width }));
  for (let i = 0; i < spans.length; i += 1) {
    for (let j = i + 1; j < spans.length; j += 1) {
      const gap = Math.abs(spans[i].center - spans[j].center) * (14 - 2)
        - (spans[i].width + spans[j].width) / 2;
      assert.ok(gap >= -1e-6, `${spans[i].id} 与 ${spans[j].id} 开口重叠（gap ${gap}）`);
    }
  }
  // 窗：改窗台高 → 窗台段与过梁跟着走
  assert.equal(setToolField(doc, b.id, 'sill', 1.5).ok, true);
  near(b.sill, 1.5, 1e-9);
  assert.ok(wallPartsOf(doc, room.id).some((s) => String(s.part) === `wall:s:sill:${b.id}`));
  const sillSeg = wallPartsOf(doc, room.id).find((s) => String(s.part) === `wall:s:sill:${b.id}`);
  near(sillSeg.aabb[5], 1.5, 1e-6, '窗台墙段顶 = 新窗台高');
  // 门廊：改顶板挑出 / 柱截面 → 3 件跟着变
  assert.equal(setToolField(doc, c.id, 'canopyDepth', 2).ok, true);
  assert.equal(setToolField(doc, c.id, 'postSize', 0.4).ok, true);
  const parts = shapesOf(doc, c.id);
  assert.equal(parts.length, 3);
  const canopy = parts.find((s) => s.part === 'canopy');
  near(canopy.aabb[3] - canopy.aabb[2], 2, 1e-6, '顶板挑出 2 m');
  near(canopy.aabb[1] - canopy.aabb[0], c.width + 0.8, 1e-6, '顶板宽 = 洞口宽 + 2 × 0.4');
});

// ---------------------------------------------------------------------------
// req1 §9.3.4：两个房间交叠 → 交叠区墙面取消
// ---------------------------------------------------------------------------

test('req1：两个房间交叠 → 交叠区墙命中 0，移开后 signature 逐值复原', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx()).tool;
  const baseline = signature(wallPartsOf(doc, a.id));
  const b = createRoom(doc, { x0: 6, x1: 12, y0: 4, y1: 9 }, ctx()).tool;
  // 交叠区 = [6,8] × [4,7]
  const overlapRect = [6, 8, 4, 7];
  assert.ok(wallHitArea(doc, a.id, overlapRect) < 1e-6, 'A 的墙在交叠区命中应为 0');
  assert.ok(wallHitArea(doc, b.id, overlapRect) < 1e-6, 'B 的墙在交叠区命中应为 0');
  // 不相交的部分照旧有墙
  assert.ok(wallHitArea(doc, a.id, [2, 4, 2, 4]) > 0, 'A 的南墙仍在');
  // 移开 B → A 的墙逐值复原
  moveTool(doc, b.id, [20, 0, 0]);
  assert.deepEqual(signature(wallPartsOf(doc, a.id)), baseline, '移开后逐值复原');
  // 移回来 → 又切
  moveTool(doc, b.id, [-20, 0, 0]);
  assert.ok(wallHitArea(doc, a.id, overlapRect) < 1e-6);
  // 删掉 B → 复原
  removeTool(doc, b.id);
  assert.deepEqual(signature(wallPartsOf(doc, a.id)), baseline, '删掉后逐值复原');
});

test('req1：z 区间不重叠不切；装饰墙 wall 完全不受房间互切影响', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx()).tool;
  const wall = createWall(doc, { x0: 3, x1: 9, y0: 4, y1: 4.3 }, 'x', ctx()).tool;
  const wallBaseline = signature(shapesOf(doc, wall.id));
  const aBaseline = signature(wallPartsOf(doc, a.id));
  // 楼上房间：z 不重叠
  const up = createRoom(doc, { x0: 4, x1: 10, y0: 3, y1: 6 }, ctx({ z: 4 }));
  assert.equal(up.ok, true, up.reason);
  assert.deepEqual(signature(wallPartsOf(doc, a.id)), aBaseline, 'z 不重叠不该切');
  // 同层交叠的房间：房间墙被切，但手动放的墙一点不动
  const b = createRoom(doc, { x0: 5, x1: 11, y0: 3, y1: 6 }, ctx());
  assert.equal(b.ok, true, b.reason);
  assert.notDeepEqual(signature(wallPartsOf(doc, a.id)), aBaseline, '同层交叠要切 A 的墙');
  assert.deepEqual(signature(shapesOf(doc, wall.id)), wallBaseline, '装饰墙不受影响');
});

// ---------------------------------------------------------------------------
// req2 §9.3.4：门在通道端点 → 只留门洞 + 门楣
// ---------------------------------------------------------------------------

test('req2：门在通道入口 → 该墙只留门洞 + 门楣；通道中段穿门 → 照旧断到底', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx()).tool;
  const door = doc.birdseye.tools.find((tool) => tool.type === 'mechdoor');
  // 可交互门不物化门板：门洞边界 = 门中心 ± 半个门宽（与墙上洞同口径）。
  const doorBox = [door.center[0] - door.width / 2, door.center[0] + door.width / 2];

  // 通道从门洞穿过（入口就在南墙上）
  const cor = createCorridor(doc, [[5, 1.6], [5, 4]], ctx({ width: 2.4 }));
  assert.equal(cor.ok, true, cor.reason);
  const south = () => wallPartsOf(doc, room.id).filter((s) => String(s.part).startsWith('wall:s:'));
  const head = south().find((s) => String(s.part) === `wall:s:head:${door.id}`);
  assert.ok(head, '门楣还在（通道带让位给门）');
  near(head.aabb[4], 2.02, 1e-6, '门楣底 = 门高');
  const segs = south().filter((s) => String(s.part).startsWith('wall:s:seg:'))
    .sort((a, b) => a.aabb[0] - b.aabb[0]);
  assert.equal(segs.length, 2, '只有门洞两侧两段墙');
  near(segs[0].aabb[1], doorBox[0], 1e-6, '左段止于门洞左界');
  near(segs[1].aabb[0], doorBox[1], 1e-6, '右段始于门洞右界');
  // 通行带压在墙上的那段，除门洞外仍有墙
  const bandRect = rectOfPoly(corridorBands(cor.tool)[0].poly);
  assert.ok(wallHitArea(doc, room.id, bandRect) > 0, '除门洞外仍有墙');

  // 中段穿门：房间墙从门洞中段被通道横穿（两端都在墙外很远处）→ 照旧断到底
  const doc2 = blankDoc();
  const res2 = createRoom(doc2, { x0: 2, x1: 10, y0: 2, y1: 7 }, ctx());
  const door2Box = [res2.door.center[0] - res2.door.width / 2, res2.door.center[0] + res2.door.width / 2];
  const midHead = () => wallPartsOf(doc2, res2.tool.id).find((s) => String(s.part).includes(':head:'));
  assert.ok(midHead(), '无通道时门洞上方有门楣');
  const cross = createCorridor(doc2, [[6, -1], [6, 9]], ctx({ width: 1.2 }));
  assert.equal(cross.ok, true, cross.reason);
  assert.equal(midHead(), undefined, '中段穿门照旧断到底，门楣没了');
  const holes = wallPartsOf(doc2, res2.tool.id)
    .filter((s) => String(s.part).startsWith('wall:s:seg:'))
    .sort((a, b) => a.aabb[0] - b.aabb[0]);
  assert.equal(holes.length, 2, '南墙被切成两段');
  assert.ok(holes[1].aabb[0] - holes[0].aabb[1] > door2Box[1] - door2Box[0], '缺口比门洞宽（断到底）');

  // D8（2026-12-10）：手动放的墙只被挂在它上面的门窗开洞 —— 通道横穿也一点不动
  const doc3 = blankDoc();
  const wall = createWall(doc3, { x0: 2, x1: 14, y0: 4, y1: 4.3 }, 'x', ctx()).tool;
  const wallDoor = createDoor(doc3, [8, 4.15], 'x', ctx());
  assert.equal(wallDoor.attached, true, wallDoor.reason);
  const wallBefore = signature(shapesOf(doc3, wall.id));
  const cross2 = createCorridor(doc3, [[8, 0.5], [8, 8]], ctx({ width: 2.4 }));
  assert.equal(cross2.ok, true, cross2.reason);
  assert.deepEqual(signature(shapesOf(doc3, wall.id)), wallBefore, '手动墙逐值不变');
  assert.ok(shapesOf(doc3, wall.id).some((s) => String(s.part).includes(':head:')), '手动墙的门楣还在');
  const wallBand = rectOfPoly(corridorBands(cross2.tool)[0].poly);
  assert.ok(wallHitArea(doc3, wall.id, wallBand) > 0, '通行带里仍有手动墙');
});

// ---------------------------------------------------------------------------
// 圆锥 / 立方体（装饰）
// ---------------------------------------------------------------------------

test('圆锥 / 立方体：kind 与 aabb；参数可改并重算', () => {
  const doc = blankDoc();
  const cone = createCone(doc, { x0: 20, x1: 22, y0: 10, y1: 12 }, ctx()).tool;
  assert.equal(cone.type, 'cone');
  near(cone.radius, 1, 1e-9);
  near(cone.height, 3, 1e-9, '默认高 3 m');
  const coneShape = shapesOf(doc, cone.id)[0];
  assert.equal(coneShape.kind, 'cone');
  assert.equal(coneShape.part, 'body');
  assert.deepEqual(coneShape.aabb, [20, 22, 10, 12, 0, 3]);
  assert.equal(setToolField(doc, cone.id, 'radius', 1.5).ok, true);
  assert.deepEqual(shapesOf(doc, cone.id)[0].aabb, [19.5, 22.5, 9.5, 12.5, 0, 3]);
  assert.equal(setToolField(doc, cone.id, 'height', 2).ok, true);
  near(shapesOf(doc, cone.id)[0].aabb[5], 2, 1e-9);

  const cube = createCube(doc, { x0: 20, x1: 23, y0: 14, y1: 16 }, ctx()).tool;
  assert.equal(cube.type, 'cube');
  const cubeShape = shapesOf(doc, cube.id)[0];
  assert.equal(cubeShape.kind, 'cube');
  assert.equal(cubeShape.part, 'body');
  assert.deepEqual(cubeShape.aabb, [20, 23, 14, 16, 0, 3]);
  assert.equal(setToolField(doc, cube.id, 'footprintWidth', 4).ok, true);
  assert.equal(setToolField(doc, cube.id, 'height', 1.5).ok, true);
  const after = shapesOf(doc, cube.id)[0].aabb;
  near(after[1] - after[0], 4, 1e-9, '底面宽');
  near(after[5] - after[4], 1.5, 1e-9, '高');
  assert.equal(setToolField(doc, cube.id, 'nonsense', 1).ok, false);
});

// ---------------------------------------------------------------------------
// 通用编辑：移动 / 缩放 / 复制 / 删除 / 汇总覆盖 7 个新 type
// ---------------------------------------------------------------------------

test('通用编辑：7 个新 type 都能移动 / 缩放 / 复制 / 删除 / 汇总', () => {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 3, x1: 12, y0: 5, y1: 5.4 }, 'x', ctx()).tool;
  const ledge = createLedge(doc, [7, 5.6], 'x', ctx()).tool;
  const bridge = createBridge(doc, [[2, 12], [8, 12]], ctx({ width: 2 })).tool;
  const broken = createBrokenBridge(doc, [[10, 17], [15, 17]], ctx({ width: 2 })).tool;
  const porch = createPorch(doc, [4, 5.2], 'x', ctx()).tool;
  const win = createWindow(doc, [10, 5.2], 'x', ctx()).tool;
  const cone = createCone(doc, { x0: 22, x1: 23, y0: 3, y1: 4 }, ctx()).tool;
  const cube = createCube(doc, { x0: 22, x1: 24, y0: 6, y1: 8 }, ctx()).tool;

  assert.equal(findTool(doc, porch.id).host.tool, wall.id);
  assert.equal(findTool(doc, win.id).host.tool, wall.id);

  // 移动：桥 / 断桥整体平移；圆锥 / 立方体平移；窄檐沿墙滑
  const bridgeY = bridge.path[0][1];
  assert.equal(moveTool(doc, bridge.id, [0, 1, 0]), true);
  near(findTool(doc, bridge.id).path[0][1], bridgeY + 1, 1e-6, '桥路径平移');
  assert.equal(moveTool(doc, broken.id, [0, 0, 0.5]), true);
  near(findTool(doc, broken.id).path[0][2], 0.5, 1e-6, '断桥抬高');
  assert.equal(moveTool(doc, cone.id, [1, 1, 0]), true);
  assert.equal(moveTool(doc, cube.id, [1, 1, 0]), true);
  near(findTool(doc, cube.id).footprint[0], 23, 1e-6);
  const ledgeT = ledge.host.t;
  assert.equal(moveTool(doc, ledge.id, [1, 0, 0]), true);
  assert.ok(ledge.host.t > ledgeT, `窄檐沿墙滑动（${ledgeT} → ${ledge.host.t}）`);
  assert.equal(ledge.host.tool, wall.id, '拖动不脱墙');

  // 缩放：桥路径按包围盒缩放；立方体改底面；窄檐改宽 / 挑出
  assert.equal(resizeToolToAabb(doc, bridge.id, [2, 10, 12, 14, 0, 1]).ok, true);
  const resized = findTool(doc, bridge.id);
  near(Math.min(...resized.path.map((p) => p[0])), 2, 1e-6);
  near(Math.max(...resized.path.map((p) => p[0])), 10, 1e-6);
  assert.equal(resizeToolToAabb(doc, cube.id, [24, 27, 10, 12, 0, 2]).ok, true);
  assert.equal(findTool(doc, cube.id).height, 2);
  const ledgeBox = toolUnion(doc, ledge.id);
  assert.equal(resizeToolToAabb(doc, ledge.id, [ledgeBox[0], ledgeBox[1] + 1, ledgeBox[2], ledgeBox[3], ledgeBox[4], ledgeBox[5]]).ok, true);

  // 汇总：每个新 type 都有非空文案
  for (const tool of [ledge, bridge, broken, porch, win, cone, cube]) {
    const summary = toolSummary(findTool(doc, tool.id));
    assert.ok(summary && summary.length > 0, `${tool.type} 的汇总`);
    assert.match(summary, /m/, `${tool.type} 的汇总带单位`);
  }

  // 复制：每个新 type 都能复制出新 id + 构件
  for (const tool of [ledge, bridge, broken, porch, win, cone, cube]) {
    const before = toolsOf(doc).length;
    const copy = duplicateTool(doc, tool.id);
    assert.ok(copy && copy.tool.id, `${tool.type} 可复制`);
    assert.notEqual(copy.tool.id, tool.id);
    assert.equal(toolsOf(doc).length, before + 1);
    assert.ok(shapesOf(doc, copy.tool.id).length >= 1, `${tool.type} 副本有构件`);
    removeTool(doc, copy.tool.id);
  }

  // 删除：删宿主墙会把门廊 / 窗户 / 窄檐一起删
  const removed = removeTool(doc, wall.id);
  assert.equal(removed.ok, true);
  for (const tool of [ledge, porch, win]) {
    assert.equal(findTool(doc, tool.id), null, `${tool.type} 跟着宿主删`);
  }
  // 桥 / 断桥 / 圆锥 / 立方体还在
  for (const tool of [bridge, broken, cone, cube]) assert.ok(findTool(doc, tool.id), `${tool.type} 不该被删`);
});

test('物化：新构件按 part key 复用 id、重复物化不新增、全部带 group / tool / part', () => {
  const doc = blankDoc();
  createWall(doc, { x0: 3, x1: 12, y0: 5, y1: 5.4 }, 'x', ctx());
  const bridge = createBridge(doc, [[2, 12], [8, 12]], ctx({ width: 2 })).tool;
  const porch = createPorch(doc, [6, 5.2], 'x', ctx()).tool;
  const ids = shapesOf(doc, bridge.id).map((shape) => shape.id).sort();
  const porchIds = shapesOf(doc, porch.id).map((shape) => shape.id).sort();
  const before = JSON.stringify(doc.birdseye.shapes);
  materializeAll(doc);
  materializeAll(doc);
  assert.equal(JSON.stringify(doc.birdseye.shapes), before, '物化幂等');
  assert.deepEqual(shapesOf(doc, bridge.id).map((shape) => shape.id).sort(), ids, '桥构件 id 稳定');
  assert.deepEqual(shapesOf(doc, porch.id).map((shape) => shape.id).sort(), porchIds, '门廊构件 id 稳定');
  for (const shape of doc.birdseye.shapes) {
    assert.ok(shape.group && shape.tool && shape.part, '每个构件都带 group / tool / part');
  }
  // 改参数后新构件仍是同一批 id（按 part key 复用）
  assert.equal(setToolField(doc, porch.id, 'canopyDepth', 2).ok, true);
  assert.deepEqual(shapesOf(doc, porch.id).map((shape) => shape.id).sort(), porchIds);
});

// ---------------------------------------------------------------------------
// 兼容：旧名别名与重算入口
// ---------------------------------------------------------------------------

test('旧名别名：materializeCorridorAffected === materializeNeighborsAffected，openingOfDoor 仍在', () => {
  assert.equal(materializeCorridorAffected, materializeNeighborsAffected);
  assert.equal(openingOfDoor, openingOfOpening);
  const doc = blankDoc();
  createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  const before = JSON.stringify(doc.birdseye.shapes);
  materializeCorridorAffected(doc);
  assert.equal(JSON.stringify(doc.birdseye.shapes), before);
  // 工具物化的构件都带 group: tool:<id>
  for (const shape of doc.birdseye.shapes) assert.equal(shape.group, `tool:${shape.tool}`);
});

// 路线节点「可落面」候选 + 线段贴地采样（2026-12-26 网状路线改版，用户确认对齐预览图）。
// route-surface.js：routeSurfaceCandidates 算落点候选，walkSurfacePath / routeEdgeSurfacePath 沿可走面走高度。
// 节点高度由 main.js 的 routeNodeGroundZ 一次挑定；3D 线段的节点之间高度由 routeEdgeSurfacePath 贴地采样。
// 覆盖：可落面候选（平地面 / 平台 / 桥 / 窄檐 / 楼梯踏步外角线 / 斜板顶面 / 排除墙门窗栏杆等 / 排序去重），
// 以及源码接线：main 只 import routeSurfaceCandidates；view2d / view3d 不依赖 route-view / route-surface、不做采样 / 曲线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { routeSurfaceCandidates, routeEdgeSurfacePath } from '../src/renderer/route-surface.js';
import { createRoom, createStair } from '../src/shared/leveltools.js';
import { obbAxes, obbAabb, makeObb } from '../src/shared/obb.js';

const AREA = { id: 'A1', aabb: [0, 40, 0, 30, 0, 12], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function between(src, from, to) {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, '找不到区段：' + from);
  return src.slice(a, b);
}

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '路线高度测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: 3, ...extra };
}

/** 平可走面 shape（levelIndex 显式给定，等价 buildModel 派生后的形态）。 */
function flatShape(id, kind, x0, x1, y0, y1, zTop, levelIndex = 0, thickness = 0.4) {
  return { id, kind, aabb: [x0, x1, y0, y1, zTop - thickness, zTop], levelIndex };
}

/** 真实楼梯 shape 的级数 / 单级高（与 view3d stairMesh 同口径）。 */
function stairInfo(shape) {
  const H = shape.aabb[5] - shape.aabb[4];
  const raw = Number(shape.stairSteps);
  const steps = Number.isFinite(raw) && raw > 0
    ? Math.min(200, Math.max(1, Math.round(raw)))
    : Math.min(200, Math.max(2, Math.round(H / 0.45)));
  return { H, steps, rise: H / steps };
}

/** 楼梯飞行段的局部参数 t（0 = 起点/低，1 = 终点/高）；不在梯内返回 null。 */
function stairT(shape, x, y) {
  const [u, v] = obbAxes(shape.obb);
  const dx = x - shape.obb.center[0];
  const dy = y - shape.obb.center[1];
  const a = dx * u[0] + dy * u[1];
  const b = dx * v[0] + dy * v[1];
  if (Math.abs(a) > shape.obb.size[0] / 2 + 1e-4 || Math.abs(b) > shape.obb.size[1] / 2 + 1e-4) return null;
  return Math.max(0, Math.min(1, a / shape.obb.size[0] + 0.5));
}

/** 该处真实踏面顶（与 view3d stairMesh 一致）：底 + rise*(floor(t*steps)+1)。 */
function stairTreadTop(shape, x, y) {
  const t = stairT(shape, x, y);
  if (t == null) return null;
  const { steps, rise } = stairInfo(shape);
  const i = Math.min(steps - 1, Math.floor(t * steps));
  return shape.aabb[4] + rise * (i + 1);
}

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label || ''} ${actual} ≈ ${expected} (tol ${tol})`);
}

// ---- 候选：真实楼梯（上行方向 / 外角线 + 封顶 / 梯外）+ 真实房间平地面 + 平台 ----

test('routeSurfaceCandidates：真实楼梯沿 +u（起点低 → 终点高）取踏步外角线并封顶在梯顶；梯外不返回', () => {
  const doc = blankDoc();
  const res = createStair(doc, [[3, 3], [5, 3]], ctx());
  assert.equal(res.ok, true, res.reason);
  const stairs = doc.birdseye.shapes.filter((s) => s && s.kind === 'stair').map((s) => ({ ...s, levelIndex: 0 }));
  assert.equal(stairs.length, 1);
  const flight = stairs[0];
  const { H, steps, rise } = stairInfo(flight);
  assert.equal(steps, 7);
  near(rise, 0.18, 1e-9, '单级高');
  near(H, 1.26, 1e-9, '梯高');
  // 先实测 +u 朝向：与路径行进方向（起点 → 终点）同向
  const u = obbAxes(flight.obb)[0];
  assert.ok(u[0] > 0.99 && Math.abs(u[1]) < 1e-6, '直线的 +u 指向路径终点（+X）');

  const low = routeSurfaceCandidates(stairs, 3.1, 3);
  const mid = routeSurfaceCandidates(stairs, 4, 3);
  const high = routeSurfaceCandidates(stairs, 4.9, 3);
  assert.equal(low.length, 1);
  assert.equal(mid.length, 1);
  assert.equal(high.length, 1);
  assert.equal(low[0].sloped, true);
  assert.equal(low[0].kind, 'stair');
  assert.equal(low[0].shapeId, String(flight.id));
  assert.equal(low[0].levelIndex, 0);
  assert.equal(low[0].zMin, 0);
  near(low[0].zMax, 1.26, 1e-9, '梯顶');
  near(low[0].z, rise + 0.05 * H, 1e-9, '起点端贴外角线');
  near(mid[0].z, rise + 0.5 * H, 1e-9, '中点贴外角线（底 + rise + 0.5H）');
  near(high[0].z, H, 1e-9, '超过最后一级踏面就封顶在梯顶');
  assert.ok(low[0].z < mid[0].z && mid[0].z < high[0].z, '起点端低、终点端高（+u = 上行）');
  assert.ok(low[0].z >= stairTreadTop(flight, 3.1, 3) - 1e-9, '起点端：外角线不低于真实踏面顶');
  assert.ok(mid[0].z >= stairTreadTop(flight, 4, 3) - 1e-9, '中点：外角线不低于真实踏面顶');
  assert.deepEqual(routeSurfaceCandidates(stairs, 4, 6), [], '梯外（横向超出）不返回该候选');
  assert.deepEqual(routeSurfaceCandidates(stairs, 6, 3), [], '梯外（纵向超出）不返回该候选');

  // 老数据没有 stairSteps 时：兜底级数 = round(H/0.45)、至少 2 级（与 view3d stairMesh 一致）
  const legacy = { ...flight };
  delete legacy.stairSteps;
  const fbSteps = Math.min(200, Math.max(2, Math.round(H / 0.45)));
  near(routeSurfaceCandidates([legacy], 4, 3)[0].z, H / fbSteps + 0.5 * H, 1e-9, '无 stairSteps 走兜底级数');
});

test('routeSurfaceCandidates：反向楼梯 +u 仍从起点（低）指向终点（高），不是世界 +X', () => {
  const doc = blankDoc();
  const res = createStair(doc, [[5, 3], [3, 3]], ctx());
  assert.equal(res.ok, true, res.reason);
  const stairs = doc.birdseye.shapes.filter((s) => s && s.kind === 'stair').map((s) => ({ ...s, levelIndex: 0 }));
  const u = obbAxes(stairs[0].obb)[0];
  assert.ok(u[0] < -0.99, '反向楼梯 +u 指向 -X');
  const atStart = routeSurfaceCandidates(stairs, 4.9, 3)[0];
  const atEnd = routeSurfaceCandidates(stairs, 3.1, 3)[0];
  assert.ok(atStart.z < atEnd.z, '起点（x=5 一侧）低，终点（x=3 一侧）高');
});

test('routeSurfaceCandidates：真实房间的平地面 / 平台候选 sloped === false；墙 / 门窗 / 栏杆 / 圆柱 / 圆锥 / 山体 / 剔除不当落点面', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 12, y0: 2, y1: 9 }, ctx());
  assert.equal(room.ok, true, room.reason);
  const roomShapes = doc.birdseye.shapes.map((s) => ({ ...s, levelIndex: 0 }));
  const floor = routeSurfaceCandidates(roomShapes, 4, 4);
  assert.equal(floor.length, 1);
  assert.equal(floor[0].kind, 'floor');
  assert.equal(floor[0].sloped, false);
  assert.equal(floor[0].z, 0);
  assert.equal(floor[0].zMin, 0);
  assert.equal(floor[0].zMax, 0);
  assert.ok(floor[0].shapeId);

  const platform = flatShape('P1', 'platform', 0, 4, 0, 4, 3, 1);
  const pc = routeSurfaceCandidates([platform], 1, 1);
  assert.equal(pc.length, 1);
  assert.equal(pc[0].sloped, false);
  assert.equal(pc[0].z, 3);
  assert.equal(pc[0].levelIndex, 1);

  const excluded = ['wall', 'door', 'window', 'porch', 'railing', 'cylinder', 'cone', 'mountain', 'cut'].map((kind, i) => ({
    id: 'X' + i, kind, aabb: [0, 4, 0, 4, 0, 3], levelIndex: 0,
  }));
  assert.deepEqual(routeSurfaceCandidates(excluded, 1, 1), [], '非落点面一律不当候选');
  // 坏数据 / 无 obb 的楼梯直接跳过
  assert.deepEqual(routeSurfaceCandidates([{ id: 'B1', kind: 'floor', aabb: [0, 4, 0, 4, 0, NaN] }], 1, 1), []);
  assert.deepEqual(routeSurfaceCandidates([{ id: 'B2', kind: 'stair', aabb: [0, 4, 0, 4, 0, 2] }], 1, 1), []);
  assert.deepEqual(routeSurfaceCandidates(null, 1, 1), []);
});

test('routeSurfaceCandidates：按 z 升序、z 相差 < 1e-6 去重', () => {
  const shapes = [
    flatShape('F1', 'floor', 0, 10, 0, 4, 2, 1),
    flatShape('F2', 'floor', 0, 10, 0, 4, 0, 0),
    flatShape('F3', 'platform', 0, 10, 0, 4, 0, 0),
    flatShape('F4', 'platform', 0, 10, 0, 4, 2 + 1e-9, 1),
  ];
  const list = routeSurfaceCandidates(shapes, 5, 2);
  assert.deepEqual(list.map((c) => c.z), [0, 2]);
  assert.ok(list[0].z <= list[list.length - 1].z);
});

// ---- 带 pitch 的斜板 ----

test('routeSurfaceCandidates：带 pitch 的斜板顶面高度随位置线性变化；非板类（栏杆）带 pitch 仍不当落点面', () => {
  const pitch = 20;
  const obb = makeObb({ center: [0, 0, 2], size: [10, 2, 0.4], yaw: 0, pitch });
  const shape = { id: 'S1', kind: 'floor', aabb: obbAabb(obb), obb, levelIndex: 0 };
  const c0 = routeSurfaceCandidates([shape], -3, 0);
  const c1 = routeSurfaceCandidates([shape], 0, 0);
  const c2 = routeSurfaceCandidates([shape], 3, 0);
  assert.equal(c0.length, 1);
  assert.equal(c0[0].sloped, true);
  assert.equal(c0[0].kind, 'floor');
  near(c1[0].z - c0[0].z, c2[0].z - c1[0].z, 1e-6, '顶面高度沿 x 线性变化');
  near(c1[0].z - c0[0].z, 3 * Math.tan((pitch * Math.PI) / 180), 1e-6, '斜率 = tan(pitch)');
  assert.deepEqual(routeSurfaceCandidates([shape], 0, 5), [], '斜板平面范围外不返回');
  const railing = { id: 'R1', kind: 'railing', aabb: shape.aabb, obb, levelIndex: 0 };
  assert.deepEqual(routeSurfaceCandidates([railing], 0, 0), [], '栏杆带 pitch 也不当落点面');
});

// ---- 线段贴地：两节点之间的平面直线投影，高度沿可走面（楼梯 / 平台）起伏 ----

test('routeEdgeSurfacePath：节点之间平面投影仍是直线，高度沿楼梯上到高台（双向一致）', () => {
  const doc = blankDoc();
  const res = createStair(doc, [[10, 0], [16, 0]], ctx());
  assert.equal(res.ok, true, res.reason);
  const stair = doc.birdseye.shapes.find((s) => s && s.kind === 'stair');
  assert.ok(stair && stair.obb, '用真实楼梯（带 obb）');
  const H = stair.aabb[5] - stair.aabb[4];
  const shapes = [
    { id: 'F', kind: 'floor', aabb: [0, 30, -5, 5, -0.4, 0], levelIndex: 0 },
    { ...stair, levelIndex: 0 },
    { id: 'P', kind: 'floor', aabb: [16, 26, -5, 5, H - 0.4, H], levelIndex: 1 },
  ];
  const a = { x: 2, y: 0, z: 0 };
  const b = { x: 20, y: 0, z: H };
  const up = routeEdgeSurfacePath(a, b, shapes, 1.0);
  assert.ok(up.length > 2, '中间采样出折点');
  assert.deepEqual(up[0].map((v) => +v.toFixed(4)), [2, 0, 0], '起点用节点高度');
  near(up[up.length - 1][2], H, 1e-4, '终点上到高台');
  assert.ok(up.every((p) => p[0] >= 2 - 1e-6 && p[0] <= 20 + 1e-6 && Math.abs(p[1]) < 1e-6),
    '平面投影仍是两节点之间的直线');
  const climb = up.filter((p) => p[0] > 10.01 && p[0] < 15.99);
  assert.ok(climb.length >= 3, '楼梯段有多个高度');
  assert.ok(climb.some((p) => p[2] > 0.05 && p[2] < H - 0.05), '楼梯段出现中间高度，不是两端直连');
  for (const p of climb) {
    const top = stairTreadTop({ ...stair, levelIndex: 0 }, p[0], p[1]);
    assert.ok(top == null || p[2] >= top - 1e-6, '路线不低于真实踏步顶面');
  }
  const down = routeEdgeSurfacePath(b, a, shapes, 1.0).slice().reverse();
  assert.equal(down.length, up.length, '正向 / 反向采样点数一致');
  for (let i = 0; i < up.length; i += 1) near(down[i][2], up[i][2], 1e-4, '第 ' + i + ' 点双向一致');
});

// ---- 源码接线：route-surface 提供可落面 + 线段贴地；view2d 仍是直线，view3d 用 routeEdgeSurfacePath ----

test('源码接线：route-surface 提供 routeEdgeSurfacePath；view2d 仍是直线；view3d 用它算贴地折线', async () => {
  const mod = await import('../src/renderer/route-surface.js');
  assert.deepEqual(Object.keys(mod).sort(), ['pathHeightAt', 'routeEdgeSurfacePath', 'routeSurfaceCandidates', 'walkSurfacePath'].sort());
  const SRF = readFileSync(new URL('../src/renderer/route-surface.js', import.meta.url), 'utf8');
  assert.match(SRF, /export function routeSurfaceCandidates\(shapes, x, y\) \{/);
  assert.match(SRF, /export function routeEdgeSurfacePath\(a, b, shapes, step = 1\.0\) \{/);

  const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(MAIN, /import \{ routeSurfaceCandidates \} from '\.\/route-surface\.js';/);
  assert.doesNotMatch(MAIN, /routeStartSurfaceAt|pathHeightAt|catmullRomPoints|sampleGroundPath|route-view\.js/);
  assert.match(MAIN, /function routeSurfaceCandidatesAt\(x, y\) \{\s*\n\s*return routeSurfaceCandidates\(\(state\.model && state\.model\.shapes\) \|\| \[\], x, y\);/);
  const nodeGround = between(MAIN, 'function routeNodeGroundZ(x, y) {', 'function routeNodeZOf(node) {');
  assert.match(nodeGround, /const cands = routeSurfaceCandidatesAt\(x, y\);/);
  assert.match(nodeGround, /Math\.max\(\.\.\.pool\.map\(\(c\) => Number\(c\.z\)\)\)/, '当前楼层取最高的可落面');

  const V2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
  const V3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
  assert.doesNotMatch(V2, /route-view\.js|route-surface\.js|walkSurfacePath|pathHeightAt|denseRoutePoints|catmullRomPoints|sampleGroundPath/,
    '2D 不贴地 / 不采样 / 不走曲线');
  assert.doesNotMatch(V3, /route-view\.js/, 'view3d 不再依赖 route-view.js');
  assert.match(V3, /import \{ routeEdgeSurfacePath \} from '\.\/route-surface\.js';/);
  assert.match(V3, /const design = routeEdgeSurfacePath\(a, b, \(model && model\.shapes\) \|\| \[\], 1\.0\);/);
  assert.match(V3, /const c = designToThree\(\[p\[0\], p\[1\], p\[2\] \+ ROUTE_RIBBON_LIFT\]\);/);
  // 2D：线段是两节点之间的 <line> 直线
  const paint = between(V2, 'function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.doesNotMatch(paint, /polyline|<path|catmullRom|pathHeightAt|denseRoutePoints/, '2D 线段是直线，不采样 / 不曲线');
  assert.match(paint, /<line class="s2-route-edge-line"/);
  // 3D：buildRoutes 用贴地折线，不回到旧的平面曲线加密
  const build = between(V3, 'function buildRoutes() {', '/** 停掉连线动效');
  assert.match(build, /const path = routeEdgeThreePath\(edge\);/);
  assert.match(build, /routeRibbonGeometry\(path, glowWidth, \{ dashed: st\.dashed, dashWidth: st\.width3d, profile: profiles\.glow \}\)/);
  assert.match(build, /routeRibbonGeometry\(path, st\.width3d, \{ dashed: st\.dashed, dashWidth: st\.width3d, profile: profiles\.body \}\)/);
  assert.doesNotMatch(build, /denseRoutePoints|catmullRomPoints|pathHeightAt|sampleGroundPath/,
    '3D 不靠平面曲线加密；走的是贴地采样折线');
});

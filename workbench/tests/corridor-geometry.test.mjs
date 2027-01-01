// TASK-017：通道几何（斜接转角 / 允许折返 / 坡道收口 / 段地面 + 转角补块）
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CORNER_LIFT, createCorridor, createDoor, hostSides, findHostSide, normalizeCorridorPath,
  corridorSegments, moveTool, duplicateTool, setToolField, setCorridorPath, findTool, doorsOn,
  materializeTool,
} from '../src/shared/leveltools.js';
import { obbAxes, obbCorners, pointInObbPlan } from '../src/shared/obb.js';

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
const W = 2.4;
const T = 0.3;
const HT = 3;
const TF = 0.4;
const O = W / 2 + T;          // 外半宽 1.5
const C = W / 2 + T / 2;      // 墙中心线横向偏移 1.35

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '通道几何', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: HT, ...extra };
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId);
}

function part(shape) {
  return String(shape.part || '');
}

/** 轴对齐 obb（由 aabb 补出）沿某轴的长度。 */
function extentAlong(obb, axis) {
  return axis === 'x' ? obb.size[0] : obb.size[1];
}

function near(a, b, eps = 1e-3) {
  return Math.abs(a - b) <= eps;
}

// 轴对齐构件补一个 yaw / pitch = 0 的 obb。
function asObb(shape) {
  if (shape.obb) return shape.obb;
  const a = shape.aabb;
  return {
    center: [(a[0] + a[1]) / 2, (a[2] + a[3]) / 2, (a[4] + a[5]) / 2],
    size: [a[1] - a[0], a[3] - a[2], a[5] - a[4]],
    yaw: 0,
    pitch: 0,
  };
}

function local(obb, p) {
  const [u, v, w] = obbAxes(obb);
  const d = [p[0] - obb.center[0], p[1] - obb.center[1], p[2] - obb.center[2]];
  return [
    d[0] * u[0] + d[1] * u[1] + d[2] * u[2],
    d[0] * v[0] + d[1] * v[1] + d[2] * v[2],
    d[0] * w[0] + d[1] * w[1] + d[2] * w[2],
  ];
}

function insideObb(obb, p, inset = 0) {
  const l = local(obb, p);
  return Math.abs(l[0]) < obb.size[0] / 2 - inset
    && Math.abs(l[1]) < obb.size[1] / 2 - inset
    && Math.abs(l[2]) < obb.size[2] / 2 - inset;
}

/** 射线 → OBB 表面的进入距离（无交点返回 Infinity）。 */
function rayEnter(obb, origin, dir) {
  const [u, v, w] = obbAxes(obb);
  const oc = [origin[0] - obb.center[0], origin[1] - obb.center[1], origin[2] - obb.center[2]];
  const oLoc = [
    oc[0] * u[0] + oc[1] * u[1] + oc[2] * u[2],
    oc[0] * v[0] + oc[1] * v[1] + oc[2] * v[2],
    oc[0] * w[0] + oc[1] * w[1] + oc[2] * w[2],
  ];
  const dLoc = [
    dir[0] * u[0] + dir[1] * u[1] + dir[2] * u[2],
    dir[0] * v[0] + dir[1] * v[1] + dir[2] * v[2],
    dir[0] * w[0] + dir[1] * w[1] + dir[2] * w[2],
  ];
  let tmin = -Infinity;
  let tmax = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const half = obb.size[i] / 2;
    if (Math.abs(dLoc[i]) < 1e-12) {
      if (Math.abs(oLoc[i]) > half) return Infinity;
      continue;
    }
    let t1 = (-half - oLoc[i]) / dLoc[i];
    let t2 = (half - oLoc[i]) / dLoc[i];
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  if (tmax < 1e-9) return Infinity;
  return tmin > 1e-9 ? tmin : 0;
}

function frameOf(seg) {
  const e = [Math.cos((seg.yaw * Math.PI) / 180), Math.sin((seg.yaw * Math.PI) / 180)];
  return { e, v: [-e[1], e[0]] };
}

function groundAt(seg, s) {
  return Number(seg.a[2]) + s * Math.tan((seg.pitch * Math.PI) / 180);
}

function pointAt(seg, s, lat, h = 0) {
  const { e, v } = frameOf(seg);
  return [
    Number(seg.a[0]) + e[0] * s + v[0] * lat,
    Number(seg.a[1]) + e[1] * s + v[1] * lat,
    groundAt(seg, s) + h,
  ];
}

function wallsOf(shapes) {
  return shapes.filter((shape) => shape.kind === 'wall').map((shape) => ({ part: part(shape), obb: asObb(shape) }));
}

/** 沿每段中心线每 0.1 m 一站，用射线量净宽并判中心线是否被挡。 */
function clearWidth(tool, walls) {
  let minWidth = Infinity;
  let blocked = 0;
  for (const seg of corridorSegments(tool.path)) {
    const { v } = frameOf(seg);
    for (let s = 0; s <= seg.length + 1e-9; s += 0.1) {
      const ss = Math.min(s, seg.length);
      for (const h of [0.6, 1.5]) {
        const origin = pointAt(seg, ss, 0, h);
        let plus = Infinity;
        let minus = Infinity;
        for (const wall of walls) {
          plus = Math.min(plus, rayEnter(wall.obb, origin, [v[0], v[1], 0]));
          minus = Math.min(minus, rayEnter(wall.obb, origin, [-v[0], -v[1], 0]));
        }
        minWidth = Math.min(minWidth, Math.min(plus, 2) + Math.min(minus, 2));
      }
      if (walls.some((wall) => insideObb(wall.obb, pointAt(seg, ss, 0, 0.6), 1e-3))) blocked += 1;
    }
  }
  return { minWidth, blocked };
}

/** 通行带（中心线 + 0 / ±0.4w / ±0.45w，3 个高度）命中墙的点数。 */
function bandHits(tool, walls) {
  let hits = 0;
  for (const seg of corridorSegments(tool.path)) {
    for (let s = 0; s <= seg.length + 1e-9; s += 0.1) {
      const ss = Math.min(s, seg.length);
      for (const lat of [0, 0.4 * W, -0.4 * W, 0.45 * W, -0.45 * W]) {
        for (const h of [0.6, 1.5, 2.5]) {
          if (walls.some((wall) => insideObb(wall.obb, pointAt(seg, ss, lat, h), 1e-3))) hits += 1;
        }
      }
    }
  }
  return hits;
}

/** 斜墙 8 角点落进任一段内带（|lat| < w/2 − 0.01 且在段范围内）的点数。 */
function innerBandHits(tool, walls) {
  const segs = corridorSegments(tool.path);
  let hits = 0;
  for (const wall of walls) {
    for (const p of obbCorners(wall.obb)) {
      for (const seg of segs) {
        const { e, v } = frameOf(seg);
        const d = [p[0] - Number(seg.a[0]), p[1] - Number(seg.a[1])];
        const s = d[0] * e[0] + d[1] * e[1];
        const lat = d[0] * v[0] + d[1] * v[1];
        if (Math.abs(lat) < W / 2 - 0.01 && s > -0.01 && s < seg.length + 0.01) hits += 1;
      }
    }
  }
  return hits;
}

function floorPlans(shapes) {
  return shapes.filter((shape) => shape.kind === 'floor').map((shape) => asObb(shape));
}

function covered(plans, x, y) {
  return plans.some((obb) => pointInObbPlan(obb, x, y));
}

const SCENES = [
  ['straight', [[2, 5], [12, 5]]],
  ['L90', [[2, 3], [10, 3], [10, 12]]],
  ['diag45', [[3, 3], [13, 13]]],
  ['bend60', [[2, 3], [10, 3], [14.33, 10.5]]],
  ['slope', [[2, 5, 0], [12, 5, 2]]],
  ['cornerThenUphill', [[2, 3, 0], [10, 3, 0], [10, 12, 2]]],
  ['uphillThenCorner', [[2, 3, 0], [10, 3, 2], [10, 12, 2]]],
  ['cornerThenDownhill', [[2, 3, 2], [10, 3, 2], [10, 12, 0]]],
  ['slopeCornerDiag', [[2, 3, 0], [10, 3, 0], [14.33, 10.5, 2]]],
];

for (const deg of [30, 45, 60, 75, 90, 100, 110, 120, 135, 150]) {
  const rad = (deg * Math.PI) / 180;
  SCENES.push(['turn' + deg, [[2, 5], [10, 5], [10 + 7 * Math.cos(rad), 5 + 7 * Math.sin(rad)]]]);
}

test('直通道：1 块段地面 OBB + 两侧墙，无补块无端柱', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const shapes = shapesOf(doc, res.tool.id);
  const floors = shapes.filter((shape) => shape.kind === 'floor');
  assert.equal(floors.length, 1);
  assert.equal(part(floors[0]), 'floor:seg:0');
  assert.deepEqual(floors[0].obb.size, [10, 3, TF]);
  assert.equal(floors[0].obb.yaw, 0);
  assert.equal(floors[0].obb.pitch, 0);
  assert.deepEqual(floors[0].obb.center, [7, 5, -0.2]);
  const walls = shapes.filter((shape) => shape.kind === 'wall');
  assert.equal(walls.length, 2, '两侧墙');
  assert.equal(shapes.some((shape) => part(shape).startsWith('floor:corner:')), false, '直通道没有转角补块');
  assert.equal(shapes.some((shape) => part(shape).startsWith('post:')), false, '水平端点不补端柱');
  assert.equal(shapes.some((shape) => part(shape).startsWith('wall:cap:')), false, '水平段不补收口墙');
  const sides = hostSides(doc, res.tool);
  assert.deepEqual(sides.map((side) => side.side).sort(), ['left', 'right']);
  for (const side of sides) {
    assert.deepEqual(side.obb.size, [10, T, HT]);
    assert.equal(side.obb.yaw, 0);
  }
});

test('直通道：地面只有 floor:seg:0，俯视 10 × 3', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: W }));
  const floors = shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'floor');
  assert.equal(floors.length, 1);
  assert.equal(floors[0].aabb[1] - floors[0].aabb[0], 10);
  assert.equal(floors[0].aabb[3] - floors[0].aabb[2], 3);
});

test('L 形：转角补块 = 进入段外带矩形（Δ × W × tf，顶面 = 点 z + CORNER_LIFT）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const floors = shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'floor');
  assert.equal(floors.length, 3, '两段整块 + 一块转角补块');
  const patch = floors.find((shape) => part(shape) === 'floor:corner:1');
  assert.ok(patch, '转角补块');
  assert.ok(patch.obb, '补块带 obb');
  assert.equal(patch.obb.yaw, 0, 'yaw = 进入段 yaw');
  assert.equal(patch.obb.pitch, 0);
  // 90°：Δ = o·tan45 = 1.5，宽 W = 3
  assert.ok(near(patch.obb.size[0], O, 1e-3), 'size[0] = Δ');
  assert.ok(near(patch.obb.size[1], W + 2 * T, 1e-3), 'size[1] = W');
  assert.ok(near(patch.obb.size[2], TF, 1e-3));
  assert.ok(near(patch.aabb[0], 10, 1e-3) && near(patch.aabb[1], 10 + O, 1e-3), '沿进入段从转角点再延伸 Δ');
  assert.ok(near(patch.aabb[2], 3 - O, 1e-3) && near(patch.aabb[3], 3 + O, 1e-3));
  assert.ok(near(patch.aabb[5], CORNER_LIFT, 1e-3), '顶面 = 点 z + CORNER_LIFT');
  assert.ok(near(patch.aabb[5] - patch.aabb[4], TF, 1e-3));
});

test('L 形：转角外侧有底板（段地面盖不到外角点，补块盖得到）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx({ width: W }));
  const floors = shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'floor');
  const patch = floors.find((shape) => part(shape) === 'floor:corner:1');
  const plans = floorPlans(floors);
  const segPlans = floors.filter((shape) => shape !== patch).map((shape) => asObb(shape));
  assert.equal(covered(plans, 11, 2), true, '外角点被地面覆盖');
  assert.equal(covered(segPlans, 11, 2), false, '只有补块盖得住外角点');
});

test('L 形（90°）：两段墙拼满转角（外轮廓角点 / 内角点），墙顶不共面重叠、转角无缺口', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx({ width: W }));
  const shapes = shapesOf(doc, res.tool.id);
  const segWalls = shapes.filter((shape) => /^wall:(left|right):\d+:/.test(part(shape))).map(asObb);
  assert.equal(segWalls.length, 4, '两段 × 两侧');
  const byKey = new Map(shapes.map((shape) => [part(shape), asObb(shape)]));
  const shapeByKey = new Map(shapes.map((shape) => [part(shape), shape]));
  // 90° 左转（TASK-018 §2.2）：进入段外墙顶到外轮廓角点 L + o、内墙止于 L − o；
  // 离开段外墙从 −w/2（进入段外墙内表面）起、内墙从 +w/2（内角点 Q）起。
  const inOut = byKey.get('wall:right:0:seg:0');
  assert.ok(near(inOut.size[0], 8 + O, 1e-3), '进入段外墙长 = L + o');
  assert.ok(near(inOut.center[0], 2 + (8 + O) / 2, 1e-3));
  assert.ok(near(inOut.center[1], 3 - C, 1e-3), '外墙中心线仍在转角外侧 c');
  const inIn = byKey.get('wall:left:0:seg:0');
  assert.ok(near(inIn.size[0], 8 - O, 1e-3), '进入段内墙长 = L − o');
  assert.ok(near(inIn.center[1], 3 + C, 1e-3));
  // 离开段沿 +y：墙长落在 size[1]。
  const outOut = byKey.get('wall:right:1:seg:0');
  assert.ok(near(extentAlong(outOut, 'y'), 9 + W / 2, 1e-3), '离开段外墙长 = L + w/2');
  assert.ok(near(outOut.center[1], 3 + (-W / 2 + 9) / 2, 1e-3));
  assert.ok(near(outOut.center[0], 10 + C, 1e-3));
  const outIn = byKey.get('wall:left:1:seg:0');
  assert.ok(near(extentAlong(outIn, 'y'), 9 - W / 2, 1e-3), '离开段内墙长 = L − w/2');
  assert.ok(near(outIn.center[0], 10 - C, 1e-3));
  // 贴面不重叠：外墙止于 x = 11.5、离开段外墙起于 y = 1.8（俯视重叠宽度 0 → 墙顶不共面）。
  const inOutShape = shapeByKey.get('wall:right:0:seg:0');
  const outOutShape = shapeByKey.get('wall:right:1:seg:0');
  const inInShape = shapeByKey.get('wall:left:0:seg:0');
  const outInShape = shapeByKey.get('wall:left:1:seg:0');
  assert.ok(near(inOutShape.aabb[1], 10 + O, 1e-6), '进入段外墙止于外轮廓角点 x = 11.5');
  assert.ok(near(outOutShape.aabb[2], 3 - W / 2, 1e-6), '离开段外墙起于进入段外墙内表面 y = 1.8');
  const planOverlapArea = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]))
    * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[2], b[2]));
  const outerOverlap = planOverlapArea(inOutShape.aabb, outOutShape.aabb);
  assert.ok(outerOverlap <= 1e-9, '外墙俯视重叠面积 = 0（实际 ' + outerOverlap.toFixed(6) + '）');
  const innerOverlap = planOverlapArea(inInShape.aabb, outInShape.aabb);
  assert.ok(innerOverlap <= 1e-9, '内墙俯视重叠面积 = 0（实际 ' + innerOverlap.toFixed(6) + '）');
  // 缺口 = 0：转角块（|l| ∈ (w/2, o)）取样必须被某块墙的俯视投影覆盖。
  const walls = wallsOf(shapes);
  let gaps = 0;
  for (let x = 10.05; x <= 11.45 + 1e-9; x += 0.05) {
    for (let y = 1.55; y <= 4.45 + 1e-9; y += 0.05) {
      const l1 = y - 3;
      const l2 = 10 - x;
      if (Math.abs(l1) > O - 0.05 || Math.abs(l2) > O - 0.05) continue;
      const walk = (Math.abs(l1) < W / 2 - 1e-6 && x <= 10)
        || (Math.abs(l2) < W / 2 - 1e-6 && y >= 3)
        || (x > 10 && y < 3 && Math.abs(l1) < W / 2 - 1e-6 && Math.abs(l2) < W / 2 - 1e-6);
      if (walk) continue;
      if (!walls.some((wall) => pointInObbPlan(wall.obb, x, y))) gaps += 1;
    }
  }
  assert.equal(gaps, 0, '转角块未被墙覆盖的取样点 ' + gaps);
});

test('L 形：不再有平台四边墙（hostSides 只有 left / right，没有 wall:corner: 构件）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx({ width: W }));
  const sides = hostSides(doc, res.tool);
  assert.deepEqual(sides.map((side) => side.side).sort(), ['left', 'left', 'right', 'right']);
  assert.equal(sides.some((side) => side.side === 'corner'), false, '通道宿主不再有 corner side');
  const shapes = shapesOf(doc, res.tool.id);
  assert.equal(shapes.some((shape) => part(shape).startsWith('wall:corner:')), false);
});

test('L 形：净宽满 w、中心线不被堵、通行带 0 命中', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx({ width: W }));
  const walls = wallsOf(shapesOf(doc, res.tool.id));
  const width = clearWidth(res.tool, walls);
  assert.ok(width.minWidth >= W - 0.04, '最小净宽 ' + width.minWidth.toFixed(3));
  assert.equal(width.blocked, 0, '中心线被堵');
  assert.equal(bandHits(res.tool, walls), 0, '通行带命中墙');
});

test('45° 斜向段：墙 yaw = 段 yaw，墙长 = 坡长，墙顶法向与地面一致', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[3, 3], [13, 13]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const shapes = shapesOf(doc, res.tool.id);
  const floor = shapes.find((shape) => shape.kind === 'floor');
  const walls = shapes.filter((shape) => shape.kind === 'wall');
  assert.equal(walls.length, 2);
  assert.equal(floor.obb.yaw, 45);
  for (const wall of walls) {
    assert.ok(wall.obb, '斜墙带 obb');
    assert.equal(wall.obb.yaw, 45);
    const fw = obbAxes(floor.obb)[2];
    const ww = obbAxes(wall.obb)[2];
    for (let i = 0; i < 3; i += 1) assert.ok(near(fw[i], ww[i], 1e-6));
    assert.ok(near(wall.obb.size[0], 14.142, 1e-2), '墙长 = 段坡长');
  }
  const segs = corridorSegments(res.tool.path);
  assert.equal(segs.length, 1);
  assert.equal(segs[0].yaw, 45);
  assert.ok(near(segs[0].slope, 14.142, 1e-2));
});

test('折返 150°：能生成，净宽满、中心线不堵、补块盖到外斜接点', () => {
  const rad = (150 * Math.PI) / 180;
  const path = [[2, 5], [10, 5], [10 + 7 * Math.cos(rad), 5 + 7 * Math.sin(rad)]];
  const doc = blankDoc();
  const res = createCorridor(doc, path, ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const shapes = shapesOf(doc, res.tool.id);
  const walls = wallsOf(shapes);
  const width = clearWidth(res.tool, walls);
  assert.ok(width.minWidth >= W - 0.04, '折返净宽 ' + width.minWidth.toFixed(3));
  assert.equal(width.blocked, 0, '折返不能堵中心线');
  assert.equal(bandHits(res.tool, walls), 0);
  assert.equal(innerBandHits(res.tool, walls), 0);
  // 外斜接点（墙中心线交点）必须踩在补块上。
  const m = O * Math.tan((75 * Math.PI) / 180);      // 外表面斜接距离
  const cx = 10 + C * Math.tan((75 * Math.PI) / 180); // 墙中心线斜接距离
  const plans = floorPlans(shapes);
  assert.equal(covered(plans, cx, 5 - C), true, '外斜接点 M_k 有底板');
  // TASK-034 §6.2：非 90° 转角改两块外侧半宽矩形（:in 沿进入段、:out 沿离开段），
  // 拼起来就是外侧菱形 P-A-M-B，不再用整宽矩形甩到走廊外面。
  const patchIn = shapes.find((shape) => part(shape) === 'floor:corner:1:in');
  const patchOut = shapes.find((shape) => part(shape) === 'floor:corner:1:out');
  assert.ok(patchIn && patchOut, '非 90° 转角补块拆成 :in / :out 两块');
  assert.ok(near(patchIn.aabb[1], 10 + m, 1e-3), '进入段那块俯视延伸到外表面斜接点');
  assert.ok(near(patchIn.aabb[2], 5 - O, 1e-3), '进入段那块覆盖到外墙外表面');
  for (const item of [patchIn, patchOut]) {
    assert.ok(near(asObb(item).size[1], O, 1e-3), '补块宽度 = 外侧半宽 O');
  }
  // 离开段那块盖到 B = P + O·(sin150, −cos150) 外沿角点。
  assert.equal(covered(floorPlans([patchOut]), 10 + O * 0.5, 5 + O * 0.866), true, '离开段那块盖到 B 角点');
});

test('转向角扫描 30°~150°：净宽 ≥ w − 0.04、中心线不堵、斜墙不入内带', () => {
  for (const deg of [30, 45, 60, 75, 90, 100, 110, 120, 135, 150]) {
    const rad = (deg * Math.PI) / 180;
    const doc = blankDoc();
    const res = createCorridor(doc, [[2, 5], [10, 5], [10 + 7 * Math.cos(rad), 5 + 7 * Math.sin(rad)]], ctx({ width: W }));
    assert.equal(res.ok, true, deg + '° 生成失败：' + res.reason);
    const walls = wallsOf(shapesOf(doc, res.tool.id));
    const width = clearWidth(res.tool, walls);
    assert.ok(width.minWidth >= W - 0.04, deg + '° 净宽 ' + width.minWidth.toFixed(3));
    assert.equal(width.blocked, 0, deg + '° 中心线被堵');
    assert.equal(bandHits(res.tool, walls), 0, deg + '° 通行带被挡');
    assert.equal(innerBandHits(res.tool, walls), 0, deg + '° 斜墙探入内带');
  }
});

test('§8 必过场景：全部生成成功、净宽满、中心线不堵、通行带 0 命中', () => {
  for (const [name, path] of SCENES) {
    const doc = blankDoc();
    const res = createCorridor(doc, path, ctx({ width: W }));
    assert.equal(res.ok, true, name + ' 生成失败：' + res.reason);
    const walls = wallsOf(shapesOf(doc, res.tool.id));
    const width = clearWidth(res.tool, walls);
    assert.ok(width.minWidth >= W - 0.04, name + ' 净宽 ' + width.minWidth.toFixed(3));
    assert.equal(width.blocked, 0, name + ' 中心线被堵');
    assert.equal(bandHits(res.tool, walls), 0, name + ' 通行带被挡');
    assert.equal(innerBandHits(res.tool, walls), 0, name + ' 斜墙探入内带');
  }
});

test('上坡单段：地面随坡倾斜，两侧墙是竖直墙（墙顶水平、无端柱 / 收口墙）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5, 0], [12, 5, 2]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const shapes = shapesOf(doc, res.tool.id);
  const floor = shapes.find((shape) => shape.kind === 'floor');
  assert.ok(floor.obb.pitch > 0, '地面跟坡');
  const walls = shapes.filter((shape) => shape.kind === 'wall');
  assert.equal(walls.length, 2, '两侧墙');
  for (const wall of walls) {
    const obb = asObb(wall);
    assert.equal(obb.pitch, 0, '墙竖直，不跟坡倾斜');
    assert.ok(near(obb.size[0], 10, 1e-3), '墙长 = 水平长（不再按坡长拉伸）');
    assert.ok(near(obb.size[2], HT + 2, 1e-3), '墙高 = 墙高 + 本段落差');
    assert.ok(near(wall.aabb[4], 0, 1e-3), '墙底 = 低端地面');
    assert.ok(near(wall.aabb[5], 2 + HT, 1e-3), '墙顶 = 高端地面 + 墙高（水平顶）');
  }
  assert.equal(shapes.some((shape) => part(shape).startsWith('post:')), false, '竖直墙不需要端柱');
  assert.equal(shapes.some((shape) => part(shape).startsWith('wall:cap:')), false, '竖直墙不需要收口墙');
});

test('转角后上坡：坡道墙直接斜接，墙顶 = 高端 + 墙高，不补收口墙', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3, 0], [10, 3, 0], [10, 12, 2]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const shapes = shapesOf(doc, res.tool.id);
  const rampWalls = shapes.filter((shape) => /^wall:(left|right):1:seg:0$/.test(part(shape)));
  assert.equal(rampWalls.length, 2, '坡道段两侧墙');
  for (const wall of rampWalls) {
    const obb = asObb(wall);
    assert.equal(obb.pitch, 0, '坡道墙竖直');
    assert.ok(near(wall.aabb[5], 2 + HT, 1e-3), '墙顶 = 坡顶地面 2 m + 墙高');
    assert.ok(near(wall.aabb[4], 0, 1e-3), '墙底 = 坡底地面');
  }
  assert.equal(shapes.some((shape) => part(shape).startsWith('wall:cap:')), false, '没有收口墙');
  assert.equal(shapes.some((shape) => part(shape).startsWith('post:')), false, '没有端柱');
});

test('上坡段从转角出发 / 下坡段到转角：都不补收口墙，墙高按本段落差', () => {
  // 下坡段到达转角。
  const a = blankDoc();
  const ra = createCorridor(a, [[2, 3, 2], [10, 3, 0], [10, 12, 0]], ctx({ width: W }));
  assert.equal(ra.ok, true, ra.reason);
  const downWalls = shapesOf(a, ra.tool.id).filter((shape) => /^wall:(left|right):0:seg:0$/.test(part(shape)));
  for (const wall of downWalls) {
    assert.ok(near(wall.aabb[5], 2 + HT, 1e-3), '下坡段墙顶 = 起点地面 2 m + 墙高');
    assert.ok(near(wall.aabb[4], 0, 1e-3));
  }
  assert.equal(shapesOf(a, ra.tool.id).some((shape) => part(shape).startsWith('wall:cap:')), false);
  // 上坡段到达转角。
  const b = blankDoc();
  const rb = createCorridor(b, [[2, 3, 0], [10, 3, 2], [10, 12, 2]], ctx({ width: W }));
  assert.equal(rb.ok, true, rb.reason);
  assert.equal(shapesOf(b, rb.tool.id).some((shape) => part(shape).startsWith('wall:cap:')), false);
  const upWalls = shapesOf(b, rb.tool.id).filter((shape) => /^wall:(left|right):0:seg:0$/.test(part(shape)));
  for (const wall of upWalls) assert.ok(near(wall.aabb[5], 2 + HT, 1e-3));
});

test('转角处不补端柱 / 收口墙；竖直坡道墙不侵入内带', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3, 0], [10, 3, 0], [10, 12, 2]], ctx({ width: W }));
  const shapes = shapesOf(doc, res.tool.id);
  assert.equal(shapes.some((shape) => part(shape).startsWith('post:')), false, '竖直墙不补端柱');
  assert.equal(shapes.some((shape) => part(shape).startsWith('wall:cap:')), false, '竖直墙不补收口墙');
  const walls = wallsOf(shapes);
  assert.equal(innerBandHits(res.tool, walls), 0, '墙侵入内带');
  assert.equal(bandHits(res.tool, walls), 0);
});

test('段地面顶面中点 = 两端点中点（obbCorners 验证）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5, 0], [12, 5, 2]], ctx({ width: W }));
  const floor = shapesOf(doc, res.tool.id).find((shape) => shape.kind === 'floor');
  const top = obbCorners(floor.obb).slice(4);
  const mid = [0, 1, 2].map((axis) => top.reduce((sum, p) => sum + p[axis], 0) / top.length);
  assert.ok(near(mid[0], 7, 1e-6));
  assert.ok(near(mid[1], 5, 1e-6));
  assert.ok(near(mid[2], 1, 1e-6), '顶面中点高度 = 两端点 z 的中点');
});

test('补块顶面比段地面高 CORNER_LIFT（在转角点处）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx({ width: W }));
  const floors = shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'floor');
  const patch = floors.find((shape) => part(shape) === 'floor:corner:1');
  const seg = floors.find((shape) => part(shape) === 'floor:seg:0');
  assert.equal(seg.aabb[5], 0, '段地面顶面 = 点 z');
  assert.equal(patch.aabb[5], CORNER_LIFT, '补块顶面 = 点 z + CORNER_LIFT');
});

test('门挂在斜墙上：门洞 + 过梁 + 门板仍正确', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[3, 3], [13, 13]], ctx({ width: W }));
  const corridor = res.tool;
  const side = hostSides(doc, corridor).find((item) => item.side === 'left' && item.seg === 0);
  const center = [
    side.frame.origin[0] + (side.frame.u[0] * side.frame.length) / 2,
    side.frame.origin[1] + (side.frame.u[1] * side.frame.length) / 2,
  ];
  const door = createDoor(doc, center, 'x', ctx());
  assert.equal(door.ok, true, door.reason);
  assert.equal(door.attached, true, '落在斜墙上应自动吸附');
  assert.equal(door.tool.host.tool, corridor.id);
  assert.equal(door.tool.host.side, 'left');
  const walls = shapesOf(doc, corridor.id).filter((shape) => shape.kind === 'wall');
  const head = walls.find((shape) => part(shape).includes(':head:'));
  assert.ok(head, '门洞上方补过梁');
  assert.equal(head.obb.yaw, 45);
  const panel = shapesOf(doc, door.tool.id)[0];
  assert.equal(panel.kind, 'door');
  assert.ok(panel.obb, '斜墙门板带 obb');
  assert.equal(panel.obb.yaw, 45);
  assert.ok(near(panel.obb.size[0], door.tool.width, 1e-2));
  assert.ok(head.aabb[4] >= panel.aabb[5] - 1e-6, '过梁在门板之上');
});

test('门挂在坡墙上：门板竖直，底落在坡面（不再随坡倾斜）', () => {
  for (const [path, midFloor] of [[[[2, 5, 0], [12, 5, 2]], 1], [[[2, 5, 2], [12, 5, 0]], 1]]) {
    const doc = blankDoc();
    const res = createCorridor(doc, path, ctx({ width: W }));
    const corridor = res.tool;
    const side = hostSides(doc, corridor).find((item) => item.side === 'left' && item.seg === 0);
    const center = [
      side.frame.origin[0] + (side.frame.u[0] * side.frame.length) / 2,
      side.frame.origin[1] + (side.frame.u[1] * side.frame.length) / 2,
    ];
    const door = createDoor(doc, center, 'x', ctx());
    assert.equal(door.attached, true, door.reason);
    const panel = shapesOf(doc, door.tool.id)[0];
    // 墙竖直后门板也竖直；门在中点，坡道 0↔2 m / 10 m，中点坡面高 1 m（上坡下坡都一样）。
    assert.ok(!panel.obb || panel.obb.pitch === 0, '门板竖直');
    assert.ok(near(panel.aabb[4], midFloor, 1e-2), '门底 = 坡面 ' + midFloor + ' m（不埋进坡里）');
    assert.equal(doorsOn(doc, corridor.id, 'left', 0).length, 1);
    const head = shapesOf(doc, corridor.id).find((shape) => part(shape).includes(':head:'));
    assert.ok(head, '门洞上方补过梁');
    assert.ok(near(head.aabb[4], midFloor + Number(door.tool.height), 1e-2), '过梁底 = 门顶（同坡面抬升）');
  }
});

test('老数据兼容：door.host.side === "corner" 退化为自由门，不抛异常', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: W }));
  const corridor = res.tool;
  const door = createDoor(doc, [7, 6.35], 'x', ctx());
  assert.equal(door.attached, true, door.reason);
  // 模拟 TASK-016 时期的数据：宿主 side 写成 corner。
  door.tool.host = { tool: corridor.id, side: 'corner', seg: 4 };
  assert.equal(findHostSide(doc, corridor.id, 'corner', 4), null, '斜接口径下没有 corner 宿主');
  assert.doesNotThrow(() => materializeTool(doc, door.tool));
  assert.equal(door.tool.host, null, '找不到宿主 → 退化为自由门');
  const panel = shapesOf(doc, door.tool.id);
  assert.equal(panel.length, 1);
  assert.equal(panel[0].kind, 'door');
});

test('normalizeCorridorPath：转向角 / 尖角过长 / 补块压到其它段三类拒绝', () => {
  const outerHalf = O;
  // 1) 接近完全折返（172°）
  const fold = normalizeCorridorPath([[2, 5], [12, 5], [2.1, 6.39]], AREA, outerHalf);
  assert.equal(fold.ok, false);
  assert.match(fold.reason, /转向角过大/);
  // 2) 外侧尖角比相邻段还长：短段 + 150° 折返
  const sharp = normalizeCorridorPath([[2, 5], [9, 5], [5.5, 7.5]], AREA, outerHalf);
  assert.equal(sharp.ok, false);
  assert.match(sharp.reason, /折返太急/);
  // 3) 补块压到本通道其它段
  const overlap = normalizeCorridorPath(
    [[2, 3], [14, 3], [14, 9], [4, 9], [4, 5], [10, 5]],
    { aabb: [-20, 30, -20, 30] },
    outerHalf,
  );
  assert.equal(overlap.ok, false);
  assert.match(overlap.reason, /压到本通道的其它段/);
});

test('normalizeCorridorPath：既有规则不变（方向 / z / 太短 / 共线）', () => {
  const diag = normalizeCorridorPath([[2, 2], [12, 12]], AREA, O);
  assert.equal(diag.ok, true, diag.reason);
  assert.deepEqual(diag.path[1], [12, 12, 0]);
  const withZ = normalizeCorridorPath([[2, 2, 1], [12, 2, 2]], AREA, O, 9);
  assert.deepEqual(withZ.path.map((p) => p[2]), [1, 2], '点上的 z 优先');
  const defaultZ = normalizeCorridorPath([[2, 2], [12, 2]], AREA, O, 5);
  assert.deepEqual(defaultZ.path.map((p) => p[2]), [5, 5]);
  const short = normalizeCorridorPath([[2, 5], [2.3, 5.1]], AREA, O);
  assert.equal(short.ok, false);
  assert.match(short.reason, /0\.4|太短/);
  const collinear = normalizeCorridorPath([[2, 2], [6, 2], [10, 2]], AREA, O);
  assert.equal(collinear.path.length, 2, '水平共线中间点被去掉');
  const slopeBend = normalizeCorridorPath([[2, 2, 0], [6, 2, 0], [10, 2, 2]], AREA, O);
  assert.equal(slopeBend.path.length, 3, '坡度拐点保留');
  // 90° L 不应被误拒。
  assert.equal(normalizeCorridorPath([[2, 3], [10, 3], [10, 12]], AREA, O).ok, true);
});

test('老数据兼容：path 只有 [x, y] 时按 tool.z 处理', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ z: 1.5 }));
  assert.equal(res.ok, true, res.reason);
  assert.deepEqual(res.tool.path.map((p) => p[2]), [1.5, 1.5]);
  const floor = shapesOf(doc, res.tool.id).find((shape) => shape.kind === 'floor');
  assert.deepEqual(floor.aabb.slice(4), [1.1, 1.5]);
  const later = setCorridorPath(doc, res.tool.id, [[3, 6], [13, 6]], AREA);
  assert.equal(later.ok, true, later.reason);
  assert.deepEqual(findTool(doc, res.tool.id).path.map((p) => p[2]), [1.5, 1.5]);
});

test('移动 / 复制 / 改 z 字段都会带上路径点的 z', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5, 0], [12, 5, 2]], ctx());
  const id = res.tool.id;
  moveTool(doc, id, [0, 0, 1]);
  assert.deepEqual(findTool(doc, id).path.map((p) => p[2]), [1, 3]);
  assert.equal(findTool(doc, id).z, 1);
  const dup = duplicateTool(doc, id);
  assert.deepEqual(dup.tool.path.map((p) => p[2]), [1, 3], '复制不改 z');
  assert.deepEqual(dup.tool.path.map((p) => p[0]), [3, 13], '复制只平移 x');
  assert.equal(setToolField(doc, id, 'z', 5).ok, true);
  assert.deepEqual(findTool(doc, id).path.map((p) => p[2]), [5, 7], 'z 整体平移');
});

// ---------------------------------------------------------------------------
// 2026-12-11：坡道墙改成竖直墙（墙顶水平 / 无收口墙 / 无端柱 / 无 1 cm 错位）
// ---------------------------------------------------------------------------

test('坡道段墙：内外表面正好在 w/2 与 o（没有 1 cm 错位），也不侵入通行带', () => {
  const cases = [
    [[2, 5, 0], [12, 5, 2]],
    [[2, 3, 0], [10, 3, 0], [10, 12, 2]],
  ];
  for (const path of cases) {
    const doc = blankDoc();
    const res = createCorridor(doc, path, ctx({ width: W }));
    assert.equal(res.ok, true, res.reason);
    const segs = corridorSegments(res.tool.path);
    const walls = shapesOf(doc, res.tool.id).filter((shape) => /^wall:(left|right):/.test(part(shape)));
    assert.ok(walls.length > 0);
    for (const shape of walls) {
      const [x0, x1, y0, y1] = shape.aabb;
      // 轴对齐段（yaw 0 / ±90）：横向厚度 = 较短的那条边，中心线横向偏移 = w/2 + t/2。
      assert.ok(near(Math.min(x1 - x0, y1 - y0), T, 1e-3), part(shape) + ' 横向宽度 = t');
      const segIndex = Number(/^wall:(?:left|right):(\d+):/.exec(part(shape))[1]);
      const seg = segs.find((s) => s.index === segIndex);
      const { v } = frameOf(seg);
      const lat = Math.abs(((x0 + x1) / 2 - Number(seg.a[0])) * v[0]
        + ((y0 + y1) / 2 - Number(seg.a[1])) * v[1]);
      assert.ok(near(lat, C, 1e-3), part(shape) + ' 墙中心线 = w/2 + t/2');
    }
    assert.equal(innerBandHits(res.tool, wallsOf(shapesOf(doc, res.tool.id))), 0, '墙侵入内带');
  }
});

test('90° 坡道转角：两段竖直墙直接斜接拼满，不再补收口墙', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3, 0], [10, 3, 0], [10, 12, 2]], ctx({ width: W }));
  const shapes = shapesOf(doc, res.tool.id);
  assert.equal(shapes.some((shape) => part(shape).startsWith('wall:cap:')), false, '没有收口墙');
  assert.equal(shapes.some((shape) => part(shape).startsWith('post:')), false, '没有端柱');
  // 90° 转角仍按外轮廓角点 / 内角点拼满（进入段墙长 = L ± o / ± w/2）。
  const byKey = new Map(shapes.map((shape) => [part(shape), asObb(shape)]));
  assert.ok(near(byKey.get('wall:right:0:seg:0').size[0], 8 + O, 1e-3), '进入段外墙 = L + o');
  assert.ok(near(byKey.get('wall:left:0:seg:0').size[0], 8 - O, 1e-3), '进入段内墙 = L − o');
  // 坡道段墙顶 = 坡顶地面 + 墙高，起点仍贴进入段外墙内表面。
  const rampOuter = shapes.find((shape) => part(shape) === 'wall:right:1:seg:0');
  assert.ok(rampOuter, '坡道段外墙');
  assert.ok(near(rampOuter.aabb[5], 2 + HT, 1e-3));
  assert.ok(rampOuter.aabb[2] >= 3 - W / 2 - 1e-3, '起点 y 不探进转角内带');
});

test('非 90° 转角（60°）：墙端仍按斜接点收（c·tan30），不套 90° 口径', () => {
  const rad = (60 * Math.PI) / 180;
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [10, 5], [10 + 7 * Math.cos(rad), 5 + 7 * Math.sin(rad)]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const byKey = new Map(shapesOf(doc, res.tool.id).map((shape) => [part(shape), asObb(shape)]));
  const miter = C * Math.tan(rad / 2);           // 1.35 × tan30 = 0.7794
  assert.ok(near(byKey.get('wall:right:0:seg:0').size[0], 8 + miter, 1e-3), '进入段外墙 = L + c·tan30');
  assert.ok(near(byKey.get('wall:left:0:seg:0').size[0], 8 - miter, 1e-3), '进入段内墙 = L − c·tan30');
  assert.ok(near(byKey.get('wall:right:1:seg:0').size[0], 7 + miter, 1e-3), '离开段外墙 = L + c·tan30');
  assert.ok(near(byKey.get('wall:left:1:seg:0').size[0], 7 - miter, 1e-3), '离开段内墙 = L − c·tan30');
  // 不能退化成 90° 口径（8 ± o / 7 ± w/2）。
  assert.equal(near(byKey.get('wall:right:0:seg:0').size[0], 8 + O, 1e-3), false, '非 90° 不该用 o 收墙');
});

test('L90 两侧墙各挂一扇门（含转角附近）：仍吸附、断墙并生成过梁', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx({ width: W }));
  const corridor = res.tool;
  const sides = hostSides(doc, corridor);
  const midSide = sides.find((item) => item.side === 'left' && item.seg === 0);
  const cornerSide = sides.find((item) => item.side === 'left' && item.seg === 1);
  assert.ok(midSide && cornerSide, '两段的左墙都在');
  const doorA = createDoor(doc, [
    midSide.frame.origin[0] + (midSide.frame.u[0] * midSide.frame.length) / 2,
    midSide.frame.origin[1] + (midSide.frame.u[1] * midSide.frame.length) / 2,
  ], 'x', ctx());
  assert.equal(doorA.ok, true, doorA.reason);
  assert.equal(doorA.attached, true, '进入段左墙上的门应吸附：' + doorA.reason);
  // 离开段内墙现从 +w/2（y = 4.2）起；离起点 0.9 m 处仍应吸附。
  const doorB = createDoor(doc, [
    cornerSide.frame.origin[0] + cornerSide.frame.u[0] * 0.9,
    cornerSide.frame.origin[1] + cornerSide.frame.u[1] * 0.9,
  ], 'y', ctx());
  assert.equal(doorB.ok, true, doorB.reason);
  assert.equal(doorB.attached, true, '转角附近（离墙角 0.9 m）应吸附：' + doorB.reason);
  assert.equal(doorB.tool.host.seg, 1);
  assert.equal(doorsOn(doc, corridor.id, 'left', 0).length, 1);
  assert.equal(doorsOn(doc, corridor.id, 'left', 1).length, 1);
  const walls = shapesOf(doc, corridor.id).filter((shape) => shape.kind === 'wall');
  assert.ok(walls.some((shape) => part(shape).includes(':head:')), '门洞上方补过梁');
  assert.equal(shapesOf(doc, doorA.tool.id).length, 1, 'A 门板');
  assert.equal(shapesOf(doc, doorB.tool.id).length, 1, 'B 门板');
});

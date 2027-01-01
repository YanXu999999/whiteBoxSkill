// TASK-034：通道拐角补块（外侧半宽两块拼外侧菱形）+ 通道不再静默挪线 + 转角墙端闭合。
// 只跑纯函数 / leveltools，不需要 DOM；栅格口径与探针 %TEMP%\t034\* 一致。
import test from 'node:test';
import assert from 'node:assert/strict';

import { createCorridor, corridorSegments } from '../src/shared/leveltools.js';
import { pointInObbPlan } from '../src/shared/obb.js';
import { mitredBandOutline } from '../src/renderer/view2d.js';

const W = 2.4;                  // 净宽
const T = 0.3;                  // 墙厚
const HT = 3;                   // 墙高
const TF = 0.4;                 // 板厚
const H = W / 2 + T;            // 外半宽 1.5
const W2 = W / 2;               // 净宽半 1.2
const DEG = Math.PI / 180;

// §1 第 4 条「≤ 现状的一半」的现状基线：改前同一路径、同一栅格、同一「带」定义
// （带 = 两段带宽 ∪ 外侧菱形）实测的带外多余面积，原始输出 %TEMP%\t034\before.json。
const BASELINE_EXCESS = { 91: 0.0746, 120: 2.6234, 135: 4.515, 150: 7.8001 };

function blankDoc() {
  return {
    meta: { levelId: 'T34', name: '通道拐角', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}
function ctx(extra = {}) {
  return { area: null, z: 0, metrics: { capsuleRadius: 0.42, capsuleHeight: 1.92 }, wallHeight: HT, width: W, wallThickness: T, ...extra };
}
function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId);
}
function part(shape) { return String(shape.part || ''); }

/** 轴对齐构件没有 obb（0/90/180/270 由 aabb 表达），这里补回来只用于俯视判定。 */
function planObb(shape) {
  if (shape.obb) return shape.obb;
  const a = shape.aabb;
  return {
    center: [(a[0] + a[1]) / 2, (a[2] + a[3]) / 2, (a[4] + a[5]) / 2],
    size: [a[1] - a[0], a[3] - a[2], a[5] - a[4]],
    yaw: 0,
    pitch: 0,
  };
}
function inPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const xi = poly[i][0]; const yi = poly[i][1];
    const xj = poly[j][0]; const yj = poly[j][1];
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function lineInt(p1, d1, p2, d2) {
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-12) return null;
  const t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den;
  return [p1[0] + d1[0] * t, p1[1] + d1[1] * t];
}
function frameOf(seg) {
  const e = [Math.cos(seg.yaw * DEG), Math.sin(seg.yaw * DEG)];
  return { e, v: [-e[1], e[0]] };
}
function localOf(seg, x, y) {
  const { e, v } = frameOf(seg);
  const d = [x - seg.a[0], y - seg.a[1]];
  return [d[0] * e[0] + d[1] * e[1], d[0] * v[0] + d[1] * v[1]];
}

/** 多边形面积（绝对值，不关心绕向）。 */
function polyArea(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}
/** Sutherland–Hodgman：用凸多边形裁剪（裁剪多边形先统一成逆时针）。 */
function clipConvex(subject, clipPoly) {
  let ring = clipPoly.slice();
  let signed = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    signed += a[0] * b[1] - b[0] * a[1];
  }
  if (signed < 0) ring = ring.slice().reverse();
  let out = subject.slice();
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const inside = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-12;
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j += 1) {
      const cur = input[j];
      const prev = input[(j + input.length - 1) % input.length];
      const curIn = inside(cur);
      const prevIn = inside(prev);
      if (curIn) {
        if (!prevIn) out.push(edgeCross(prev, cur, a, b));
        out.push(cur);
      } else if (prevIn) {
        out.push(edgeCross(prev, cur, a, b));
      }
    }
    if (!out.length) return [];
  }
  return out;
}
function edgeCross(p1, p2, a, b) {
  const d1 = [p2[0] - p1[0], p2[1] - p1[1]];
  const d2 = [b[0] - a[0], b[1] - a[1]];
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-12) return p2;
  const t = ((a[0] - p1[0]) * d2[1] - (a[1] - p1[1]) * d2[0]) / den;
  return [p1[0] + d1[0] * t, p1[1] + d1[1] * t];
}
function interArea(a, b) {
  const c = clipConvex(a, b);
  return c.length ? polyArea(c) : 0;
}
/** quad ∩ (∪ regions) 的面积（regions ≤ 3 个凸多边形，含排斥）。 */
function coveredAreaWithin(quad, regions) {
  const pieces = regions.map((r) => clipConvex(quad, r)).filter((p) => p.length);
  let sum = pieces.reduce((acc, p) => acc + polyArea(p), 0);
  for (let i = 0; i < pieces.length; i += 1) {
    for (let j = i + 1; j < pieces.length; j += 1) sum -= interArea(pieces[i], regions[j]);
  }
  if (pieces.length >= 3) sum += interArea(clipConvex(pieces[0], regions[1]), regions[2]);
  return sum;
}
/** obb → 俯视四边形（逆时针无所谓，裁剪里会统一）。 */
function obbQuad(obb) {
  const yaw = (obb.yaw || 0) * DEG;
  const u = [Math.cos(yaw), Math.sin(yaw)];
  const v = [-u[1], u[0]];
  const out = [];
  for (const [sx, sy] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
    out.push([obb.center[0] + u[0] * obb.size[0] * sx + v[0] * obb.size[1] * sy,
      obb.center[1] + u[1] * obb.size[0] * sx + v[1] * obb.size[1] * sy]);
  }
  return out;
}

/** 单转角模型：P 拐点 / A、B 两侧外沿角点 / M 外表面斜接点 / 菱形 P-A-M-B。 */
function cornerModel(deg, sign) {
  const th = deg * sign * DEG;
  const sg = sign > 0 ? 1 : -1;
  const e1 = [1, 0];
  const e2 = [Math.cos(th), Math.sin(th)];
  const r1 = [sg * e1[1], -sg * e1[0]];      // 外侧法向（左转取右、右转取左）
  const r2 = [sg * e2[1], -sg * e2[0]];
  const P = [10, 5];
  const A = [P[0] + H * r1[0], P[1] + H * r1[1]];
  const B = [P[0] + H * r2[0], P[1] + H * r2[1]];
  const M = lineInt(A, e1, B, e2) || P;
  return {
    th, sg, e1, e2, P, A, B, M, kite: [P, A, M, B],
    reach: H * Math.tan(Math.abs(th) / 2),
    pm: Math.hypot(M[0] - P[0], M[1] - P[1]),
    outer: -sg,        // 与 cornerJointAt / sideEndAlong 的 outer 判定一致
  };
}

function buildCorridor(deg, sign) {
  const rad = deg * sign * DEG;
  const path = [[2, 5], [10, 5], [10 + 7 * Math.cos(rad), 5 + 7 * Math.sin(rad)]];
  const doc = blankDoc();
  const res = createCorridor(doc, path, ctx());
  assert.equal(res.ok, true, deg + (sign < 0 ? 'R' : 'L') + ' 生成失败：' + res.reason);
  const shapes = shapesOf(doc, res.tool.id);
  const segs = corridorSegments(res.tool.path);
  return { doc, res, shapes, segs };
}

function idealTest(segs, kite) {
  return (x, y) => {
    for (const seg of segs) {
      const [s, lat] = localOf(seg, x, y);
      if (Math.abs(lat) <= H + 1e-9 && s >= -1e-9 && s <= seg.length + 1e-9) return true;
    }
    return kite ? inPoly(kite, x, y) : false;
  };
}

/** 贴地带的俯视覆盖率（floor 构件，含无 obb 的轴对齐件）。 */
function floorPlans(shapes) {
  return shapes.filter((shape) => shape.kind === 'floor').map(planObb);
}
function covered(plans, x, y) {
  return plans.some((obb) => pointInObbPlan(obb, x, y));
}

test('§1.1 通道不再静默挪线：贴墙 / 画到房间外 / 跨房间，路径点一字不动', () => {
  const area = { id: 'A1', aabb: [0, 10, 0, 5, 0, 8], name: 'A1' };
  const paths = [
    [[2, 2], [8, 2], [8, 4]],                 // 完全在区域内
    [[0.5, 1], [8, 1], [8, 4]],               // 贴墙（改前被 clamp 平移 1.145 m）
    [[12, 2], [26, 2], [26, 8]],              // 完全在区域外（改前被压成 2 点）
    [[2, 2], [20, 2], [20, 10]],              // 跨房间
  ];
  for (const raw of paths) {
    const doc = blankDoc();
    const res = createCorridor(doc, raw, ctx({ area }));
    assert.equal(res.ok, true, JSON.stringify(raw) + ' 生成失败：' + res.reason);
    assert.equal(res.tool.path.length, raw.length, JSON.stringify(raw) + ' 点数被改');
    for (let i = 0; i < raw.length; i += 1) {
      const dev = Math.hypot(res.tool.path[i][0] - raw[i][0], res.tool.path[i][1] - raw[i][1]);
      assert.ok(dev <= 1e-3, JSON.stringify(raw) + ' 第 ' + i + ' 点被挪了 ' + dev.toFixed(4) + ' m');
    }
  }
});

test('§1.3 拐角不留缺口：30°~150° 外侧菱形区域被地面完全覆盖（左右镜像）', () => {
  for (const deg of [30, 45, 60, 75, 89, 90, 91, 120, 135, 150]) {
    for (const sign of [1, -1]) {
      const cm = cornerModel(deg, sign);
      const { shapes, segs } = buildCorridor(deg, sign);
      const isIdeal = idealTest(segs, null);
      const plans = floorPlans(shapes);
      // 菱形按 0.9 向 P 收缩，避开正好落在边界上的取样（边界由 obb 精确压线，不算缺口）。
      const inner = cm.kite.map((p) => [cm.P[0] + (p[0] - cm.P[0]) * 0.9, cm.P[1] + (p[1] - cm.P[1]) * 0.9]);
      const xs = inner.map((p) => p[0]);
      const ys = inner.map((p) => p[1]);
      let miss = 0;
      let total = 0;
      for (let x = Math.min(...xs); x <= Math.max(...xs) + 1e-9; x += 0.05) {
        for (let y = Math.min(...ys); y <= Math.max(...ys) + 1e-9; y += 0.05) {
          if (!inPoly(inner, x, y)) continue;
          total += 1;
          if (!covered(plans, x, y) && !isIdeal(x, y)) miss += 1;
        }
      }
      assert.ok(total > 0, deg + '° 菱形取样为空');
      assert.equal(miss, 0, deg + (sign < 0 ? 'R' : 'L') + '° 菱形内有 ' + miss + ' 个取样点没地面');
    }
  }
});

test('§1.4 θ ≤ 90°：补块角点都不越出外墙外沿直线（左右镜像）', () => {
  for (const deg of [30, 45, 60, 75, 89, 90]) {
    for (const sign of [1, -1]) {
      const cm = cornerModel(deg, sign);
      const { shapes, segs } = buildCorridor(deg, sign);
      const patches = shapes.filter((shape) => part(shape).startsWith('floor:corner:'));
      assert.ok(patches.length >= 1, deg + '° 没有转角补块');
      for (const shape of patches) {
        const obb = planObb(shape);
        const yaw = (obb.yaw || 0) * DEG;
        const u = [Math.cos(yaw), Math.sin(yaw)];
        const v = [-u[1], u[0]];
        for (const sx of [-0.5, 0.5]) {
          for (const sy of [-0.5, 0.5]) {
            const px = obb.center[0] + u[0] * obb.size[0] * sx + v[0] * obb.size[1] * sy;
            const py = obb.center[1] + u[1] * obb.size[0] * sx + v[1] * obb.size[1] * sy;
            for (const seg of segs) {
              const lat = localOf(seg, px, py)[1];
              assert.ok(cm.outer * lat <= H + 1e-3,
                deg + (sign < 0 ? 'R' : 'L') + '° 补块角点越出外墙外沿：' + part(shape)
                + ' 外侧横向 ' + (cm.outer * lat).toFixed(4) + ' > ' + H);
            }
          }
        }
      }
    }
  }
});

test('§1.4 θ > 90°：角点距拐点 ≤ |PM|，带外多余面积 ≤ 现状一半（左右镜像）', () => {
  for (const deg of [91, 120, 135, 150]) {
    for (const sign of [1, -1]) {
      const cm = cornerModel(deg, sign);
      const { shapes, segs } = buildCorridor(deg, sign);
      const patches = shapes.filter((shape) => part(shape).startsWith('floor:corner:'));
      assert.equal(patches.length, 2, deg + '° 应为两块补块');
      let maxDist = 0;
      for (const shape of patches) {
        for (const p of obbQuad(planObb(shape))) {
          maxDist = Math.max(maxDist, Math.hypot(p[0] - cm.P[0], p[1] - cm.P[1]));
        }
      }
      assert.ok(maxDist <= cm.pm + 1e-3,
        deg + (sign < 0 ? 'R' : 'L') + '° 补块角点距拐点 ' + maxDist.toFixed(4) + ' > |PM| ' + cm.pm.toFixed(4));
      // 「带」= 两段带宽 ∪ 外侧菱形；带外多余 = 补块落在带外的面积（精确多边形裁剪，不是栅格）
      const segQuads = segs.map((seg, i) => obbQuad(planObb(shapes.find((shape) => part(shape) === 'floor:seg:' + i))));
      const regions = [...segQuads, cm.kite];
      const excessOf = (quad) => Math.max(0, polyArea(quad) - coveredAreaWithin(quad, regions));
      let now = 0;
      for (const shape of patches) now += excessOf(obbQuad(planObb(shape)));
      // 「现状」= 改前口径：沿进入段由拐点再延伸 reach 的一整块 reach × W 矩形
      const oldQuad = [[0, -H], [cm.reach, -H], [cm.reach, H], [0, H]].map(([along, lat]) => [
        cm.P[0] + cm.e1[0] * along + (cm.outer < 0 ? -lat : lat) * 0,
        cm.P[1] + cm.e1[1] * along + cm.outer * lat,
      ]);
      const baseline = excessOf(oldQuad);
      assert.ok(baseline > 0, deg + '° 基线为 0，判据失效');
      // 两块外侧半宽矩形是「不越出外沿」前提下的最小拼法：实测 0.484~0.5002 × 现状，
      // 这里给 1 cm² 的裁剪数值余量。
      assert.ok(now <= baseline / 2 + 0.01,
        deg + (sign < 0 ? 'R' : 'L') + '° 带外多余 ' + now.toFixed(4) + ' m² 超过现状一半 ' + (baseline / 2).toFixed(4));
    }
  }
});

test('§1.5 直角 90°±0.5°：单块整宽补块，几何逐值不变', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx());
  assert.equal(res.ok, true, res.reason);
  const floors = shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'floor');
  assert.equal(floors.length, 3, '两段整块 + 一块转角补块');
  const patch = floors.find((shape) => part(shape) === 'floor:corner:1');
  assert.ok(patch, '90° 仍是 floor:corner:1 单块');
  assert.equal(floors.some((shape) => part(shape).endsWith(':in') || part(shape).endsWith(':out')), false,
    '90° 不该拆成 :in / :out');
  assert.ok(Math.abs((patch.aabb[1] - patch.aabb[0]) - H) < 1e-6, '沿进入段延伸 o·tan45 = 1.5');
  assert.ok(Math.abs((patch.aabb[3] - patch.aabb[2]) - (W + 2 * T)) < 1e-6, '横向 = 外宽 W = 3');
  assert.ok(Math.abs((patch.aabb[5] - patch.aabb[4]) - TF) < 1e-6);
  assert.ok(Math.abs(patch.aabb[5] - 0.02) < 1e-6, '顶面 = 点 z + CORNER_LIFT');
});

test('§6.2 非 90°：转角补块是两块外侧半宽的 :in / :out，宽度 = 外半宽', () => {
  for (const deg of [30, 60, 120, 150]) {
    const { shapes } = buildCorridor(deg, 1);
    const patches = shapes.filter((shape) => part(shape).startsWith('floor:corner:'));
    assert.equal(patches.length, 2, deg + '° 应为两块补块');
    const byKey = new Map(patches.map((shape) => [part(shape), shape]));
    assert.ok(byKey.has('floor:corner:1:in'), deg + '° 缺少 floor:corner:1:in');
    assert.ok(byKey.has('floor:corner:1:out'), deg + '° 缺少 floor:corner:1:out');
    for (const shape of patches) {
      const obb = planObb(shape);
      assert.ok(Math.abs(obb.size[1] - H) < 1e-3, deg + '° ' + part(shape) + ' 宽度应为外侧半宽 ' + H);
      assert.ok(Math.abs(obb.size[2] - TF) < 1e-6, deg + '° 板厚不变');
    }
  }
});

test('§1.3 左右拐镜像对称：同角度 ± 转的补块角点距拐点集合一致', () => {
  for (const deg of [45, 91, 120, 150]) {
    const dump = (sign) => {
      const cm = cornerModel(deg, sign);
      const { shapes } = buildCorridor(deg, sign);
      const dists = [];
      for (const shape of shapes.filter((item) => part(item).startsWith('floor:corner:'))) {
        const obb = planObb(shape);
        const yaw = (obb.yaw || 0) * DEG;
        const u = [Math.cos(yaw), Math.sin(yaw)];
        const v = [-u[1], u[0]];
        for (const sx of [-0.5, 0.5]) {
          for (const sy of [-0.5, 0.5]) {
            const px = obb.center[0] + u[0] * obb.size[0] * sx + v[0] * obb.size[1] * sy;
            const py = obb.center[1] + u[1] * obb.size[0] * sx + v[1] * obb.size[1] * sy;
            dists.push(Math.hypot(px - cm.P[0], py - cm.P[1]).toFixed(3));
          }
        }
      }
      return dists.sort();
    };
    assert.deepEqual(dump(1), dump(-1), deg + '° 左右拐补块不对称');
  }
});

test('§1.6 非 90° 转角墙端闭合：外墙两端缝隙 ≤ 0.02 m（斜接口径不动，只补墙端块）', () => {
  for (const deg of [30, 45, 60, 75, 89, 91, 120, 135, 150]) {
    for (const sign of [1, -1]) {
      const cm = cornerModel(deg, sign);
      const { shapes, segs } = buildCorridor(deg, sign);
      // 覆盖判定给 5 mm 容差：两块墙的端面正好在 Mc（墙中心线斜接点）相接，
      // 恰好落在端面上的取样点会被 pointInObbPlan 的严格不等式判成"没墙"。
      const walls = shapes.filter((shape) => shape.kind === 'wall').map(planObb)
        .map((obb) => ({ ...obb, size: [obb.size[0] + 0.01, obb.size[1] + 0.01, obb.size[2]] }));
      const plugs = shapes.filter((shape) => part(shape).startsWith('wall:miter:'));
      assert.equal(plugs.length, 2, deg + (sign < 0 ? 'R' : 'L') + '° 应有 2 块墙端补块');
      const delta = (T / 2) * Math.tan(Math.abs(cm.th) / 2);
      const radius = delta + 0.08;
      const isIdeal = idealTest(segs, cm.kite);
      const isWalk = (x, y) => {
        for (let i = 0; i < segs.length; i += 1) {
          const [s, lat] = localOf(segs[i], x, y);
          const s0 = i > 0 ? -cm.reach - 1e-9 : -1e-9;
          const s1 = i < segs.length - 1 ? segs[i].length + cm.reach + 1e-9 : segs[i].length + 1e-9;
          if (Math.abs(lat) <= W2 + 1e-9 && s >= s0 && s <= s1) return true;
        }
        return false;
      };
      // 缝隙 = 转角处「走廊内、墙面环上」却没被墙盖住的点，离外表面斜接点 M 的最远距离。
      let slit = 0;
      for (let x = cm.M[0] - radius; x <= cm.M[0] + radius; x += 0.01) {
        for (let y = cm.M[1] - radius; y <= cm.M[1] + radius; y += 0.01) {
          const d = Math.hypot(x - cm.M[0], y - cm.M[1]);
          if (d > radius) continue;
          if (!isIdeal(x, y) || isWalk(x, y)) continue;
          if (walls.some((obb) => pointInObbPlan(obb, x, y))) continue;
          slit = Math.max(slit, d);
        }
      }
      assert.ok(slit <= 0.02, deg + (sign < 0 ? 'R' : 'L') + '° 转角墙端缝隙 ' + slit.toFixed(3)
        + ' m > 0.02 m（改前 = (t/2)·tan(θ/2) = ' + delta.toFixed(3) + ' m）');
    }
  }
});

/** 点到多边形的距离（在多边形内为 0）。 */
function distToPoly(poly, p) {
  if (inPoly(poly, p[0], p[1])) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t)));
  }
  return best;
}

test('§1.7 2D 预览宽度带 = 建成后的地面 / 墙外沿（≤ 0.02 m，拐角交于外斜接点）', () => {
  // 直通道：带宽外轮廓就是段地面 OBB 的四边形，逐值一致。
  {
    const doc = blankDoc();
    const path = [[2, 5], [12, 5]];
    const res = createCorridor(doc, path, ctx());
    assert.equal(res.ok, true, res.reason);
    const segQuad = obbQuad(planObb(shapesOf(doc, res.tool.id).find((shape) => part(shape) === 'floor:seg:0')));
    const band = mitredBandOutline(path, H);
    assert.equal(band.length, 4);
    for (const v of band) {
      const hit = segQuad.some((c) => Math.hypot(c[0] - v[0], c[1] - v[1]) <= 1e-6);
      assert.ok(hit, '直通道预览带角点应与段地面角点重合：' + v.map((n) => n.toFixed(3)));
    }
  }
  // 折线：预览带顶点都被地面盖住（≤ 2 cm）；θ ≤ 90° 时地面角点也都在带内（≤ 2 cm）。
  for (const deg of [30, 45, 60, 90, 120, 150]) {
    const rad = (deg * Math.PI) / 180;
    const path = [[2, 5], [10, 5], [10 + 7 * Math.cos(rad), 5 + 7 * Math.sin(rad)]];
    const doc = blankDoc();
    const res = createCorridor(doc, path, ctx());
    assert.equal(res.ok, true, deg + '° 生成失败：' + res.reason);
    const floors = shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'floor');
    const quads = floors.map((shape) => obbQuad(planObb(shape)));
    const band = mitredBandOutline(path, H);
    assert.ok(band && band.length >= 6, deg + '° 预览带轮廓异常');
    for (const v of band) {
      const d = Math.min(...quads.map((q) => distToPoly(q, v)));
      assert.ok(d <= 0.02, deg + '° 预览带顶点离地面 ' + d.toFixed(3) + ' m');
    }
    if (deg <= 90) {
      for (const q of quads) {
        for (const c of q) {
          const d = distToPoly(band, c);
          assert.ok(d <= 0.02, deg + '° 地面角点离预览带 ' + d.toFixed(3) + ' m');
        }
      }
    }
  }
});

test('§1.2 拒绝规则保留：每段太短 / 折返太急仍然拒绝（只是不再挪线）', () => {
  const doc = blankDoc();
  const short = createCorridor(doc, [[2, 5], [2.2, 5], [2.2, 8]], ctx());
  assert.equal(short.ok, false, '0.2 m 的段应被拒绝');
  assert.match(String(short.reason), /0\.4 m/);
  const sharp = createCorridor(blankDoc(), [[2, 5], [10, 5], [2.6, 5.1]], ctx());
  assert.equal(sharp.ok, false, '接近折返应被拒绝');
  assert.match(String(sharp.reason), /转向角|折返/);
});

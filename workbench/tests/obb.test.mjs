// OBB 纯函数单测：角点公式、包围盒、俯视凸包、归一化与结构校验。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isObb, makeObb, obbCorners, obbAabb, obbPlanPolygon, pointInObbPlan,
} from '../src/shared/obb.js';
import { createCorridor, materializeTool } from '../src/shared/leveltools.js';

function close(actual, expected, eps = 1e-3) {
  assert.ok(Math.abs(actual - expected) <= eps, actual + ' != ' + expected);
}

function closePoint(actual, expected, eps = 1e-3) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i += 1) close(actual[i], expected[i], eps);
}

function signedArea(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

test('yaw=0 / pitch=0：8 角点与 aabb 逐值对照（手工算）', () => {
  const obb = { center: [1, 2, 3], size: [2, 4, 6], yaw: 0, pitch: 0 };
  const corners = obbCorners(obb);
  closePoint(corners[0], [0, 0, 0]);
  closePoint(corners[1], [2, 0, 0]);
  closePoint(corners[2], [2, 4, 0]);
  closePoint(corners[3], [0, 4, 0]);
  closePoint(corners[4], [0, 0, 6]);
  closePoint(corners[5], [2, 0, 6]);
  closePoint(corners[6], [2, 4, 6]);
  closePoint(corners[7], [0, 4, 6]);
  assert.deepEqual(obbAabb(obb), [0, 2, 0, 4, 0, 6]);
});

test('yaw=90：本地 X/Y 互换，aabb 与角点一致', () => {
  const obb = { center: [0, 0, 0], size: [2, 4, 2], yaw: 90, pitch: 0 };
  const corners = obbCorners(obb);
  closePoint(corners[0], [2, -1, -1]);
  closePoint(corners[1], [2, 1, -1]);
  closePoint(corners[2], [-2, 1, -1]);
  closePoint(corners[3], [-2, -1, -1]);
  closePoint(corners[6], [-2, 1, 1]);
  assert.deepEqual(obbAabb(obb), [-2, 2, -1, 1, -1, 1]);
});

test('yaw=45：平面投影是菱形，aabb 取 ±√2', () => {
  const obb = { center: [0, 0, 0], size: [2, 2, 2], yaw: 45, pitch: 0 };
  const corners = obbCorners(obb);
  const s = Math.SQRT2;
  closePoint(corners[0], [0, -s, -1]);
  closePoint(corners[1], [s, 0, -1]);
  closePoint(corners[2], [0, s, -1]);
  closePoint(corners[3], [-s, 0, -1]);
  const aabb = obbAabb(obb);
  close(aabb[0], -s); close(aabb[1], s);
  close(aabb[2], -s); close(aabb[3], s);
  assert.deepEqual([aabb[4], aabb[5]], [-1, 1]);
  const poly = obbPlanPolygon(obb);
  assert.equal(poly.length, 4);
  close(signedArea(poly), 4, 0.01);   // r3 后的顶点会带来 ~1e-3 级面积误差
});

test('pitch=+30（yaw=0）：沿 +X 抬升，角点与 aabb 手工对照', () => {
  const obb = { center: [0, 0, 0], size: [2, 2, 2], yaw: 0, pitch: 30 };
  const corners = obbCorners(obb);
  closePoint(corners[0], [-0.366, -1, -1.366]);
  closePoint(corners[1], [1.366, -1, -0.366]);
  closePoint(corners[3], [-0.366, 1, -1.366]);
  closePoint(corners[4], [-1.366, -1, 0.366]);
  closePoint(corners[5], [0.366, -1, 1.366]);
  closePoint(corners[6], [0.366, 1, 1.366]);
  assert.deepEqual(obbAabb(obb), [-1.366, 1.366, -1, 1, -1.366, 1.366]);
});

test('pitch=-30：坡度反向，x 分量镜像', () => {
  const obb = { center: [0, 0, 0], size: [2, 2, 2], yaw: 0, pitch: -30 };
  const corners = obbCorners(obb);
  closePoint(corners[0], [-1.366, -1, -0.366]);
  closePoint(corners[1], [0.366, -1, -1.366]);
  closePoint(corners[5], [1.366, -1, 0.366]);
  closePoint(corners[6], [1.366, 1, 0.366]);
  assert.deepEqual(obbAabb(obb), [-1.366, 1.366, -1, 1, -1.366, 1.366]);
});

test('8 角点的重心 = center；对角点差 = 三轴张成的长宽高向量', () => {
  const obb = { center: [3.5, -2, 1], size: [4, 2, 6], yaw: 37, pitch: 12 };
  const corners = obbCorners(obb);
  const mean = [0, 0, 0];
  for (const p of corners) for (let i = 0; i < 3; i += 1) mean[i] += p[i] / 8;
  closePoint(mean, obb.center);
  const span = [0, 1, 2].map((i) => corners[6][i] - corners[0][i]);   // 0 与 6 是对角
  const len = Math.hypot(span[0], span[1], span[2]);
  close(len, Math.hypot(4, 2, 6));
});

test('pitch=0 时俯视凸包正好 4 点（任意 yaw）', () => {
  const poly = obbPlanPolygon({ center: [0, 0, 0], size: [4, 2, 3], yaw: 33, pitch: 0 });
  assert.equal(poly.length, 4);
  assert.ok(signedArea(poly) > 0, '凸包应为逆时针');
});

test('倾斜盒体的俯视凸包：≤6 点、逆时针、包住全部角点', () => {
  const obb = { center: [0, 0, 0], size: [4, 2, 2], yaw: 30, pitch: 45 };
  const poly = obbPlanPolygon(obb);
  assert.ok(poly.length >= 3 && poly.length <= 6, '点数 ' + poly.length);
  assert.ok(signedArea(poly) > 0, '凸包应为逆时针');
  for (const p of obbCorners(obb)) {
    assert.ok(pointInObbPlan(obb, p[0], p[1]), '角点应落在凸包内');
  }
});

test('点是否在俯视投影内：菱形 yaw=45 的内外点', () => {
  const obb = { center: [0, 0, 0], size: [2, 2, 2], yaw: 45, pitch: 0 };
  assert.equal(pointInObbPlan(obb, 0, 0), true);
  assert.equal(pointInObbPlan(obb, 0.5, 0), true);
  assert.equal(pointInObbPlan(obb, 1.404, 0), true);
  assert.equal(pointInObbPlan(obb, 2, 0), false);
  assert.equal(pointInObbPlan(obb, 0, 1.5), false);
  assert.equal(pointInObbPlan(obb, 1.3, 1.3), false);
});

test('makeObb 归一化：r3、yaw 归一到 (-180,180]、pitch 夹到 ±89', () => {
  const a = makeObb({ center: [1.23456, 2, 3], size: [1.11111, 2, 3], yaw: 270, pitch: 120 });
  assert.deepEqual(a.center, [1.235, 2, 3]);
  assert.deepEqual(a.size, [1.111, 2, 3]);
  assert.equal(a.yaw, -90);
  assert.equal(a.pitch, 89);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], yaw: 360 }).yaw, 0);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], yaw: 190 }).yaw, -170);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], yaw: -180 }).yaw, 180);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], pitch: -95 }).pitch, -89);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1] }).yaw, 0);
});

test('makeObb 非法输入返回 null', () => {
  assert.equal(makeObb({ center: [0, 0], size: [1, 1, 1] }), null);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 0, 1] }), null);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, -2, 1] }), null);
  assert.equal(makeObb({ center: [0, 0, 'x'], size: [1, 1, 1] }), null);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], yaw: NaN }), null);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], pitch: Infinity }), null);
  assert.equal(makeObb(), null);
});

test('isObb 拒绝非法结构，接受 makeObb 输出', () => {
  const good = makeObb({ center: [1, 2, 3], size: [1, 2, 3], yaw: 45, pitch: 10 });
  assert.equal(isObb(good), true);
  assert.equal(isObb(null), false);
  assert.equal(isObb([]), false);
  assert.equal(isObb({ center: [0, 0, 0], size: [1, 1, 1] }), false);
  assert.equal(isObb({ center: [0, 0, 0], size: [1, 1, 1], yaw: 0, pitch: 0 }), true);
  assert.equal(isObb({ center: [0, 0, 0], size: [1, 0, 1], yaw: 0, pitch: 0 }), false);
  assert.equal(isObb({ center: [0, 0, Infinity], size: [1, 1, 1], yaw: 0, pitch: 0 }), false);
  assert.equal(isObb({ center: [0, 0, 0], size: [1, 1, 1], yaw: '0', pitch: 0 }), false);
  assert.equal(isObb({ center: [0, 0, 0], size: [1, 1, 1], yaw: 0, pitch: null }), false);
});

test('obbAabb 恒等于 8 角点的逐维 min/max', () => {
  const obb = { center: [2, -3, 1.5], size: [3, 5, 7], yaw: -117, pitch: -22 };
  const corners = obbCorners(obb);
  for (let i = 0; i < 3; i += 1) {
    const lo = Math.min(...corners.map((p) => p[i]));
    const hi = Math.max(...corners.map((p) => p[i]));
    close(obbAabb(obb)[i * 2], lo);
    close(obbAabb(obb)[i * 2 + 1], hi);
  }
});

test('物化层：部件不再带 obb 时清掉 shape.obb 残留，aabb 逻辑不变', () => {
  const area = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8] };
  const doc = {
    meta: { levelId: 'T01' },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    areas: [area],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
  const res = createCorridor(doc, [[2, 5], [12, 5]], {
    area, z: 0, metrics: { capsuleRadius: 0.42, capsuleHeight: 1.92 }, width: 2.4,
  });
  assert.equal(res.ok, true, res.reason);
  const tool = res.tool;
  const target = doc.birdseye.shapes.find((s) => s.tool === tool.id && !s.obb);
  assert.ok(target);
  const plainAabb = target.aabb.slice();
  // 模拟上一轮留下 obb：再次物化（部件没有 obb）必须把它删掉。
  target.obb = { center: [0, 0, 0], size: [1, 1, 1], yaw: 0, pitch: 0 };
  materializeTool(doc, tool);
  const after = doc.birdseye.shapes.find((s) => s.id === target.id);
  assert.ok(after);
  assert.equal('obb' in after, false);
  assert.deepEqual(after.aabb, plainAabb);
});

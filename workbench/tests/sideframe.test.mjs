// TASK-015：墙段本地坐标系（frame）纯函数。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  frameFromBox, frameFromObb, framePoint, frameProject, frameIsAxisAligned,
} from '../src/shared/sideframe.js';
import { makeObb, obbAabb } from '../src/shared/obb.js';
import { sideFromBox, sideFromFrame } from '../src/shared/leveltools.js';

const SQRT_HALF = Math.SQRT1_2;

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

function closeArray(actual, expected, tol = 1e-6, label = '') {
  assert.equal(actual.length, expected.length, label + ' 长度');
  for (let i = 0; i < actual.length; i += 1) near(actual[i], expected[i], tol, `${label}[${i}]`);
}

/** 手搭一条 45° 水平斜墙：origin 在 (0,0,0)，长 10、厚 0.3、高 3。 */
function diagonalFrame() {
  return {
    origin: [0, 0, 0],
    u: [SQRT_HALF, SQRT_HALF, 0],
    v: [-SQRT_HALF, SQRT_HALF, 0],
    w: [0, 0, 1],
    length: 10,
    thickness: 0.3,
    height: 3,
  };
}

/** 手搭一条带 15° 上坡的墙：沿 +X 升起。 */
function slopedFrame() {
  const p = (15 * Math.PI) / 180;
  return {
    origin: [0, 5, 0],
    u: [Math.cos(p), 0, Math.sin(p)],
    v: [0, 1, 0],
    w: [-Math.sin(p), 0, Math.cos(p)],
    length: 6,
    thickness: 0.3,
    height: 3,
  };
}

test('frameFromBox：axis x 的 origin / u / v / w / 尺寸', () => {
  const frame = frameFromBox([2, 8, 4, 4.4, 0, 3], 'x');
  assert.deepEqual(frame.origin, [2, 4.2, 0]);
  assert.deepEqual(frame.u, [1, 0, 0]);
  assert.deepEqual(frame.v, [0, 1, 0]);
  assert.deepEqual(frame.w, [0, 0, 1]);
  assert.equal(frame.length, 6);
  assert.equal(frame.thickness, 0.4);
  assert.equal(frame.height, 3);
});

test('frameFromBox：axis y 的 origin / u / v / w / 尺寸', () => {
  const frame = frameFromBox([2, 2.4, 3, 9, 1, 4], 'y');
  assert.deepEqual(frame.origin, [2.2, 3, 1]);
  assert.deepEqual(frame.u, [0, 1, 0]);
  assert.deepEqual(frame.v, [-1, 0, 0]);
  assert.deepEqual(frame.w, [0, 0, 1]);
  assert.equal(frame.length, 6);
  assert.equal(frame.thickness, 0.4);
  assert.equal(frame.height, 3);
});

test('framePoint：起点 / 终点 / 中点', () => {
  const frame = frameFromBox([2, 8, 4, 4.4, 0, 3], 'x');
  assert.deepEqual(framePoint(frame, 0), [2, 4.2, 0]);
  assert.deepEqual(framePoint(frame, frame.length), [8, 4.2, 0]);
  assert.deepEqual(framePoint(frame, 3), [5, 4.2, 0]);
});

test('framePoint：across / up 偏移沿 v / w 走', () => {
  const frame = frameFromBox([2, 8, 4, 4.4, 0, 3], 'x');
  assert.deepEqual(framePoint(frame, 3, 0.2), [5, 4.4, 0]);
  assert.deepEqual(framePoint(frame, 3, 0, 1.5), [5, 4.2, 1.5]);
  // y 向墙：v = -x，所以 across 正值往 -x 走。
  const frameY = frameFromBox([2, 2.4, 3, 9, 1, 4], 'y');
  assert.deepEqual(framePoint(frameY, 3, 0.2), [2, 6, 1]);
});

test('frameProject：轴对齐墙的 along / t / distance / center', () => {
  const frame = frameFromBox([2, 8, 4, 4.4, 0, 3], 'x');
  const projection = frameProject(frame, [5, 5.2]);
  near(projection.along, 3);
  near(projection.t, 0.5);
  near(projection.distance, 1);
  assert.deepEqual(projection.center, [5, 4.2]);
  assert.deepEqual(projection.lineA, [2, 4.2]);
  assert.deepEqual(projection.lineB, [8, 4.2]);
});

test('frameProject：端点外被 clamp 到 [0, length]', () => {
  const frame = frameFromBox([2, 8, 4, 4.4, 0, 3], 'x');
  const before = frameProject(frame, [-3, 4.2]);
  near(before.along, 0);
  near(before.t, 0);
  near(before.distance, 5);
  assert.deepEqual(before.center, [2, 4.2]);
  const after = frameProject(frame, [100, 4.2]);
  near(after.along, 6);
  near(after.t, 1);
  near(after.distance, 92);
  assert.deepEqual(after.center, [8, 4.2]);
});

test('frameProject：45° 斜墙的 along / t / distance / center', () => {
  const frame = diagonalFrame();
  const onLine = frameProject(frame, [5, 5]);
  near(onLine.along, 5 * Math.SQRT2, 1e-3, 'along');
  near(onLine.t, (5 * Math.SQRT2) / 10, 1e-3, 't');
  near(onLine.distance, 0, 1e-3, 'distance');
  closeArray(onLine.center, [5, 5], 1e-3, 'center');
  // 偏一点：点 (0, 3) 投影到 (1.5, 1.5)，垂距 = 3·sin45°。
  const off = frameProject(frame, [0, 3]);
  near(off.along, 3 * Math.SQRT1_2, 1e-3, 'along');
  near(off.distance, 3 * Math.SQRT1_2, 1e-3, 'distance');
  closeArray(off.center, [1.5, 1.5], 1e-3, 'center');
});

test('frameIsAxisAligned：轴对齐 box frame 为真', () => {
  assert.equal(frameIsAxisAligned(frameFromBox([2, 8, 4, 4.4, 0, 3], 'x')), true);
  assert.equal(frameIsAxisAligned(frameFromBox([2, 2.4, 3, 9, 1, 4], 'y')), true);
});

test('frameIsAxisAligned：45° / 带坡度 frame 为假', () => {
  assert.equal(frameIsAxisAligned(diagonalFrame()), false);
  assert.equal(frameIsAxisAligned(slopedFrame()), false);
});

test('frameFromObb 与 frameFromBox 对同一轴对齐墙给出等价 frame', () => {
  const fromBox = frameFromBox([2, 8, 4, 4.4, 0, 3], 'x');
  const obb = makeObb({ center: [5, 4.2, 1.5], size: [6, 0.4, 3], yaw: 0, pitch: 0 });
  const fromObb = frameFromObb(obb);
  assert.equal(fromObb.length, fromBox.length);
  assert.equal(fromObb.thickness, fromBox.thickness);
  assert.equal(fromObb.height, fromBox.height);
  closeArray(framePoint(fromObb, 0), framePoint(fromBox, 0), 1e-6, '起点');
  closeArray(framePoint(fromObb, fromObb.length), framePoint(fromBox, fromBox.length), 1e-6, '终点');
  assert.equal(frameIsAxisAligned(fromObb), true);
});

test('frameFromObb：带坡度的 obb 推出 u 的高差与尺寸', () => {
  const obb = makeObb({ center: [3, 5, 2.225], size: [6, 0.3, 3], yaw: 0, pitch: 15 });
  const frame = frameFromObb(obb);
  near(frame.u[2], Math.sin((15 * Math.PI) / 180), 1e-3, 'u.z（轴向量 r3 舍入）');
  near(frame.length, 6);
  near(frame.thickness, 0.3);
  near(frame.height, 3);
  near(framePoint(frame, 6)[2] - framePoint(frame, 0)[2], 6 * Math.sin((15 * Math.PI) / 180), 5e-3, '升高');
  assert.equal(frameIsAxisAligned(frame), false);
});

test('sideFromFrame 兼容字段与 sideFromBox 一致（axis x）', () => {
  const tool = { id: 'T1' };
  const box = [2, 8, 4, 4.4, 0, 3];
  const a = sideFromBox(tool, box, { side: 's', seg: 0, axis: 'x', z: 0, height: 3, thickness: 0.4 });
  const b = sideFromFrame(tool, frameFromBox(box, 'x'), { side: 's', seg: 0 });
  assert.equal(b.axis, a.axis);
  assert.equal(b.z, a.z);
  assert.equal(b.height, a.height);
  assert.equal(b.thickness, a.thickness);
  assert.equal(b.spanStart, a.spanStart);
  assert.equal(b.spanEnd, a.spanEnd);
  assert.equal(b.spanLength, a.spanLength);
  assert.deepEqual(b.box, a.box);
  assert.deepEqual(b.center, a.center);
  assert.ok(b.frame);
});

test('sideFromFrame 兼容字段与 sideFromBox 一致（axis y）', () => {
  const tool = { id: 'T1' };
  const box = [2, 2.4, 3, 9, 1, 4];
  const a = sideFromBox(tool, box, { side: 'e', seg: 0, axis: 'y', z: 1, height: 3, thickness: 0.4 });
  const b = sideFromFrame(tool, frameFromBox(box, 'y'), { side: 'e', seg: 0 });
  assert.equal(b.axis, a.axis);
  assert.equal(b.z, a.z);
  assert.equal(b.spanStart, a.spanStart);
  assert.equal(b.spanEnd, a.spanEnd);
  assert.equal(b.spanLength, a.spanLength);
  assert.deepEqual(b.box, a.box);
  assert.deepEqual(b.center, a.center);
  assert.deepEqual(obbAabb(makeObb({ center: [5, 4.2, 1.5], size: [6, 0.4, 3], yaw: 0, pitch: 0 })),
    [2, 8, 4, 4.4, 0, 3]);
});

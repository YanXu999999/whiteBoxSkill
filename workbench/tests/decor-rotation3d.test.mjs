// 装饰三轴旋转（2026-12-13）：圆柱 / 圆锥 / 立方体在 3D 里绕自身三个轴转。
// 锁四件事：① obb 的 roll 与 roll=0 的向后兼容；② 按最低点落回承托面；
// ③ 物化 / 右栏 / 2D / 3D 的接线；④ 倾斜后不再当叠放台面。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  makeObb, isObb, obbAxes, obbCorners, obbAabb,
} from '../src/shared/obb.js';
import {
  decorAngles, decorFrame, decorObbOf, decorTilted, decorShapeTilted,
  cylinderPlanPolygon, conePlanPolygon, isDecor3dType,
} from '../src/shared/decor-rotation.js';
import {
  createCube, createCylinder, createCone, setDecorAngle, setToolField, decorRotationAngles,
  captureRotation, applyRotation, decorGround, toolSummary, findTool, moveTool,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [-30, 40, -30, 40, 0, 8], name: '测试区' };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '三轴旋转', version: 1 },
    metrics: {},
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, ...extra };
}

function shapeOf(doc, toolId) {
  return doc.birdseye.shapes.find((shape) => shape.tool === toolId);
}

function near(a, b, eps = 1e-6, message = '') {
  assert.ok(Math.abs(a - b) <= eps, `${message} ${a} vs ${b}`);
}

function lowestZ(obb) {
  return Math.min(...obbCorners(obb).map((p) => p[2]));
}

/** 圆柱真实表面最低点（采样两端圆）：比外接盒的角点更低 / 更贴合，落地看的是这个。 */
function cylinderSurfaceLow(obb) {
  const [u, v, w] = obbAxes(obb);
  const c = obb.center;
  const r = Math.min(obb.size[0], obb.size[1]) / 2;
  const half = obb.size[2] / 2;
  let low = Infinity;
  for (const sign of [-1, 1]) {
    const cx = c[0] + sign * half * w[0];
    const cy = c[1] + sign * half * w[1];
    const cz = c[2] + sign * half * w[2];
    for (let i = 0; i < 48; i += 1) {
      const t = (i / 48) * Math.PI * 2;
      low = Math.min(low, cz + r * (Math.cos(t) * u[2] + Math.sin(t) * v[2]));
    }
  }
  return low;
}

/** 圆锥真实表面最低点：底面圆 + 锥尖。 */
function coneSurfaceLow(obb) {
  const [u, v, w] = obbAxes(obb);
  const c = obb.center;
  const r = Math.min(obb.size[0], obb.size[1]) / 2;
  const half = obb.size[2] / 2;
  let low = c[2] + half * w[2];
  for (let i = 0; i < 48; i += 1) {
    const t = (i / 48) * Math.PI * 2;
    low = Math.min(low, c[2] - half * w[2] + r * (Math.cos(t) * u[2] + Math.sin(t) * v[2]));
  }
  return low;
}

function surfaceLow(item) {
  return item.type === 'cylinder' ? cylinderSurfaceLow(item) : coneSurfaceLow(item);
}

test('obb：roll 缺省 / 0 / 非零三种情况', () => {
  const base = { center: [1, 2, 3], size: [2, 4, 6], yaw: 30, pitch: 10 };
  const plain = obbCorners(base);
  const zero = obbCorners({ ...base, roll: 0 });
  for (let i = 0; i < 8; i += 1) {
    for (let k = 0; k < 3; k += 1) near(plain[i][k], zero[i][k], 1e-9, 'roll=0 必须与旧口径逐值一致');
  }
  // roll 90：本地 +Y 转到 +Z、+Z 转到 −Y（尺寸 2 / 4 / 6 的盒子）。
  const rolled = obbAabb({ center: [0, 0, 0], size: [2, 4, 6], yaw: 0, pitch: 0, roll: 90 });
  near(rolled[0], -1);
  near(rolled[1], 1);
  near(rolled[2], -3);
  near(rolled[3], 3);
  near(rolled[4], -2);
  near(rolled[5], 2);
  // 三根轴正交、右手系。
  const [u, v, w] = obbAxes({ yaw: 20, pitch: 30, roll: 40 });
  for (const a of [u, v, w]) near(Math.hypot(...a), 1, 1e-9, '轴是单位向量');
  near(u[0] * v[0] + u[1] * v[1] + u[2] * v[2], 0, 1e-9, 'u ⊥ v');
  near(u[0] * w[0] + u[1] * w[1] + u[2] * w[2], 0, 1e-9, 'u ⊥ w');
});

test('makeObb：装饰允许 pitch 到 180，坡道等老构件仍夹 ±89', () => {
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], pitch: 120 }).pitch, 89);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], pitch: 120, pitchLimit: 180 }).pitch, 120);
  assert.equal(makeObb({ center: [0, 0, 0], size: [1, 1, 1], pitch: 90, pitchLimit: 180 }).pitch, 90);
  const rolled = makeObb({ center: [0, 0, 0], size: [1, 1, 1], roll: 190 });
  assert.equal(rolled.roll, -170, 'roll 与 yaw 一样归一到 (-180, 180]');
  assert.equal(isObb(rolled), true);
  assert.equal(isObb({ center: [0, 0, 0], size: [1, 1, 1], yaw: 0, pitch: 0, roll: 'x' }), false);
});

test('decorFrame：转轴是底面中心，最低点永远落在承托面 z 上', () => {
  const doc = blankDoc();
  const cube = createCube(doc, { x0: 0, x1: 2, y0: 0, y1: 1 }, ctx({ z: 2.5 }));
  const cyl = createCylinder(doc, { x0: 5, x1: 6, y0: 0, y1: 1 }, ctx({ z: 2.5 }));
  const cone = createCone(doc, { x0: 9, x1: 10, y0: 0, y1: 1 }, ctx({ z: 2.5 }));
  for (const item of [cube.tool, cyl.tool, cone.tool]) {
    for (const [pitch, roll] of [[0, 0], [30, 0], [90, 0], [0, 45], [35, 20], [180, 0]]) {
      const probe = { ...item, pitch, roll };
      const frame = decorFrame(probe);
      assert.ok(frame, '姿态算得出来');
      near(frame.center[0], item.center[0], 1e-9, '平面中心不动');
      near(frame.center[1], item.center[1], 1e-9, '平面中心不动');
      const obb = decorObbOf({ ...probe, pitch, roll });
      if (pitch === 0 && roll === 0 && !item.yaw) {
        assert.equal(obb, null, '没转的情况下不生成 obb（老几何逐值不变）');
      } else {
        assert.ok(obb, '转过角度要有 obb');
        // 立方体看角点；圆柱 / 圆锥看真实表面（外接盒的角会伸到地面以下，但那是盒不是物件）。
        const low = item.type === 'cube' ? lowestZ(obb) : surfaceLow(obb);
        near(low, 2.5, 2e-3, `${item.type} pitch ${pitch} roll ${roll} 最低点落在承托面`);
      }
    }
  }
});

test('躺平的圆柱 / 圆锥：中心高度 = 半径，轴水平', () => {
  const doc = blankDoc();
  const cyl = createCylinder(doc, { x0: 0, x1: 1, y0: 0, y1: 1 }, ctx());
  const out = setDecorAngle(doc, cyl.tool.id, 'pitch', 90);
  assert.equal(out.ok, true);
  const shape = shapeOf(doc, cyl.tool.id);
  near(shape.obb.center[2], 0.5, 1e-6, 'r = 0.5，躺平后中心离地 0.5');
  const [, , w] = obbAxes(shape.obb);
  near(Math.abs(w[2]), 0, 1e-9, '圆柱轴水平');
  assert.deepEqual(shape.aabb.map((v) => Math.round(v * 1000) / 1000), obbAabb(shape.obb));

  const cone = createCone(doc, { x0: 3, x1: 4, y0: 0, y1: 1 }, ctx());
  setDecorAngle(doc, cone.tool.id, 'pitch', 90);
  const coneShape = shapeOf(doc, cone.tool.id);
  near(coneSurfaceLow(coneShape.obb), 0, 1e-6, '圆锥躺平后最低点仍在地面');
});

test('setDecorAngle / 右栏字段：三个角都能改，非法轴不认', () => {
  const doc = blankDoc();
  const cube = createCube(doc, { x0: 0, x1: 2, y0: 0, y1: 1 }, ctx());
  for (const [axis, value, expected] of [['yaw', 15, 15], ['pitch', 40, 40], ['roll', -25, -25]]) {
    const out = setDecorAngle(doc, cube.tool.id, axis, value);
    assert.equal(out.ok, true, out.reason);
    assert.equal(out.angles[axis], expected);
    assert.equal(decorRotationAngles(doc, cube.tool.id)[axis], expected);
    assert.equal(findTool(doc, cube.tool.id)[axis], expected);
  }
  assert.equal(setDecorAngle(doc, cube.tool.id, 'twist', 10).ok, false);
  assert.match(toolSummary(findTool(doc, cube.tool.id)), /倾斜 40/);
  assert.match(toolSummary(findTool(doc, cube.tool.id)), /翻滚 -25/);

  // 右栏数字输入走 setToolField：三个字段都落得下。
  assert.equal(setToolField(doc, cube.tool.id, 'pitch', 12).ok, true);
  assert.equal(findTool(doc, cube.tool.id).pitch, 12);
  assert.equal(setToolField(doc, cube.tool.id, 'roll', 5).ok, true);
  assert.equal(findTool(doc, cube.tool.id).roll, 5);
  assert.equal(setToolField(doc, cube.tool.id, 'yaw', 8).ok, true);
  assert.equal(findTool(doc, cube.tool.id).yaw, 8);
});

test('2D 整组旋转：圆柱 / 圆锥的 yaw 跟着一起转', () => {
  const doc = blankDoc();
  const cyl = createCylinder(doc, { x0: 4, x1: 5, y0: 0, y1: 1 }, ctx());
  setDecorAngle(doc, cyl.tool.id, 'pitch', 25);
  const basis = captureRotation(doc, [cyl.tool.id]);
  assert.equal(basis.ok, true, basis.reason);
  assert.equal(applyRotation(doc, basis, 30).ok, true);
  const tool = findTool(doc, cyl.tool.id);
  near(tool.yaw, 30, 1e-9, '2D 旋转累加到 yaw');
  assert.equal(tool.pitch, 25, '倾斜不变');
});

test('倾斜的装饰不当叠放台面；挪位置后仍按最低点落地', () => {
  const doc = blankDoc();
  const markLevel = () => { for (const shape of doc.birdseye.shapes) shape.levelIndex = 0; };
  const host = createCube(doc, { x0: 0, x1: 4, y0: 0, y1: 4 }, ctx({ height: 1 }));
  assert.equal(host.ok, true, host.reason);
  markLevel();
  const onTop = decorGround({ shapes: doc.birdseye.shapes, levelIndex: 0, x: 2, y: 2 });
  assert.equal(onTop.ok, true);
  near(onTop.z, 1, 1e-9, '平的立方体顶面可以放东西');

  setDecorAngle(doc, host.tool.id, 'pitch', 20);
  markLevel();
  const tilted = decorGround({ shapes: doc.birdseye.shapes, levelIndex: 0, x: 2, y: 2 });
  assert.equal(tilted.ok, false, '倾斜的顶面不再是水平承托面');

  // 挪到旁边：平面位置跟着走，最低点仍贴在承托面（tool.z）上。
  const before = findTool(doc, host.tool.id).center.slice();
  assert.equal(moveTool(doc, host.tool.id, [10, 0, 0]), true);
  const tool = findTool(doc, host.tool.id);
  near(tool.center[0], before[0] + 10, 1e-6, '倾斜的立方体也要能拖');
  near(tool.center[1], before[1], 1e-6, '另一根平面轴不动');
  const shape = shapeOf(doc, host.tool.id);
  near(lowestZ(shape.obb), tool.z, 1e-6, '挪完最低点仍落在承托面');
});

test('三轴转过的构件：2D 用投影轮廓、3D 有旋转环、右栏有角度、UE 带 roll', () => {
  const rot = readFileSync(new URL('../src/shared/decor-rotation.js', import.meta.url), 'utf8');
  assert.match(rot, /export function decorShapePlanPolygon/);
  assert.match(rot, /export function cylinderPlanPolygon/);
  assert.match(rot, /export function conePlanPolygon/);
  assert.match(rot, /planHull/);

  const view3d = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
  assert.match(view3d, /tfAddHandle\('rotate', 'axis'/, '旋转模式有轴圈');
  assert.match(view3d, /function tfRingPaths\(/, '环按朝向镜头的半圈绘制');
  assert.match(view3d, /snapToStep\(drag\.totalDeg, snapCfg\.step\)/, '旋转按可调吸附档取整');
  assert.match(view3d, /callbacks\.onGizmoStart\(payload\)/, '开始拖环先通知主控快照');
  assert.match(view3d, /callbacks\.onGizmoCancel\(\)/);
  assert.match(view3d, /callbacks\.onGizmoEnd\(\)/);
  assert.match(view3d, /tf-rot-ring/, '可见半圈带粗命中线');
  assert.match(view3d, /function tfAngleAt\(/, '按旋转平面里的实际角度算，不用屏幕绕心角硬凑');

  const main = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(main, /onGizmoStart: \(payload\) => beginGizmoDrag\(payload\)/);
  assert.match(main, /if \(payload\.mode === 'rotate'\) return applyGizmoRotate\(payload\)/);
  assert.match(main, /onGizmoEnd: \(\) => endGizmoDrag\(\)/);
  assert.match(main, /onGizmoCancel: \(\) => cancelGizmoDrag\(\)/);
  assert.match(main, /function applyGizmoRotate\(payload\)/);
  assert.match(main, /rotationMatrixAboutAxis\(axis, angle\)/);
  assert.match(main, /function cancelGizmoDrag\(/);
  assert.match(main, /function restoreRotationSnapshot\(/);

  const panels = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
  for (const label of ['倾斜（度）', '翻滚（度）']) {
    assert.ok(panels.includes(label), `右栏有「${label}」`);
  }

  const view2d = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
  assert.match(view2d, /decorShapePlanPolygon\(shape\)/, '2D 按投影轮廓画');
  assert.match(view2d, /decorShapeTilted\(entity\)/, '倾斜装饰不出 8 个缩放手柄');

  const ue = readFileSync(new URL('../../scripts/gen_ue_blockout.py', import.meta.url), 'utf8');
  assert.match(ue, /float\(obb\.get\("roll"\) or 0\.0\)/, 'UE Rotator 带 roll');
});

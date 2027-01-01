// 2D 旋转（绕竖直轴）：几何基准、物化（斜墙 / 斜地面 / 门窗跟墙）、定向缩放、2D 交互契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createRoom, createCorridor, createPolyRoom, createCube, createCylinder, createWall, createWindow, createDoor,
  attachDoor, captureRotation, applyRotation, rotationTargets,
  resizeToolToPlan, hostSides, setToolField, toolSummary,
} from '../src/shared/leveltools.js';
import {
  normDeg, rotatePoint, planBoxOf, planBoxCorners, planBoxAabb, pointInPlanBox,
} from '../src/shared/rotation.js';
import { obbAabb } from '../src/shared/obb.js';

const AREA = { id: 'A1', aabb: [-30, 40, -30, 40, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '旋转测试', version: 1 },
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

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId);
}

function near(a, b, eps = 1e-6, message = '') {
  assert.ok(Math.abs(a - b) <= eps, `${message} ${a} vs ${b}`);
}

function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

test('旋转基准：角度归一 / 点绕中心转 / 自身盒子（含斜框）', () => {
  assert.equal(normDeg(0), 0);
  assert.equal(normDeg(190), -170);
  assert.equal(normDeg(-190), 170);
  assert.equal(normDeg(180), 180);
  assert.equal(normDeg(-180), 180);

  assert.deepEqual(rotatePoint([1, 0], [0, 0], 90), [0, 1]);
  assert.deepEqual(rotatePoint([2, 0], [1, 0], 180), [0, 0]);

  const box = { cx: 0, cy: 0, w: 4, d: 2, yaw: 90 };
  assert.equal(planBoxCorners(box).length, 4);
  const aabb = planBoxAabb(box);
  near(aabb[0], -1);
  near(aabb[1], 1);
  near(aabb[2], -2);
  near(aabb[3], 2);
  assert.equal(pointInPlanBox(box, [0, 1.9]), true);
  assert.equal(pointInPlanBox(box, [1.1, 0]), false, '转 90° 后长边在竖直方向');
});

test('房间旋转 30°：地面整块带朝向、四面墙变 obb、门 / 窗跟着墙走', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -6, x1: 0, y0: -4, y1: 2 }, ctx({ noDoor: true }));
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  // 装饰门（有门板）看旋转后门板跟着墙走；新房间默认的可交互门不物化门板。
  const made = createDoor(doc, [-3, -3.85], 'x', ctx());
  assert.equal(made.ok, true, made.reason);
  const door = made.tool;

  const win = createWindow(doc, [0, 0], 'x', ctx());
  assert.equal(win.ok, true);
  assert.equal(attachDoor(doc, win.tool.id, room.id, 'n', 0, 0.5).ok, true);

  const basis = captureRotation(doc, [room.id]);
  assert.equal(basis.ok, true);
  assert.deepEqual(basis.pivot, [-3, -1]);
  assert.equal(applyRotation(doc, basis, 30).ok, true);

  assert.equal(room.yaw, 30);
  near(room.width, 6);
  near(room.depth, 6);
  const expected = planBoxAabb({ cx: room.center[0], cy: room.center[1], w: 6, d: 6, yaw: 30 });
  for (let i = 0; i < 4; i += 1) near(room.footprint[i], expected[i], 1e-3);

  const roomShapes = shapesOf(doc, room.id);
  const floor = roomShapes.filter((shape) => shape.kind === 'floor');
  assert.equal(floor.length, 1, '旋转过的房间地面是一整块，不切片');
  assert.equal(floor[0].obb.yaw, 30);
  const walls = roomShapes.filter((shape) => shape.kind === 'wall');
  assert.ok(walls.length >= 4);
  for (const wall of walls) {
    assert.ok(wall.obb, `${wall.part} 应该是带朝向的墙`);
    near(wall.aabb[0], obbAabb(wall.obb)[0], 1e-6);
  }
  assert.deepEqual(hostSides(doc, room).map((side) => side.side).sort(), ['e', 'n', 's', 'w']);
  assert.equal(door.host.side, 's');
  assert.equal(win.tool.host.side, 'n');

  const doorShape = shapesOf(doc, door.id)[0];
  assert.ok(doorShape.obb, '门板跟着斜墙走');
  near(doorShape.obb.yaw, 30);
  const winShape = shapesOf(doc, win.tool.id)[0];
  assert.ok(winShape.obb, '窗台板跟着斜墙走');
  near(winShape.obb.yaw, 30);

  // 转回去：footprint 复原、墙体回到轴对齐（不再带 obb）
  applyRotation(doc, basis, 0);
  assert.equal(room.yaw, 0);
  near(room.footprint[0], -6);
  near(room.footprint[1], 0);
  near(room.footprint[2], -4);
  near(room.footprint[3], 2);
  for (const wall of shapesOf(doc, room.id).filter((shape) => shape.kind === 'wall')) {
    assert.equal(wall.obb, undefined, `${wall.part} 转回 0° 后应该回到轴对齐`);
  }
});

test('通道 / 多边形 / 圆柱：按点列整体转，高度与段数不变', () => {
  const doc = blankDoc();
  const cor = createCorridor(doc, [[10, 10], [16, 10], [16, 16]], ctx());
  assert.equal(cor.ok, true, cor.reason);
  const tool = cor.tool;
  const before = tool.path.map((p) => p.slice());
  const basis = captureRotation(doc, [tool.id]);
  applyRotation(doc, basis, 30);
  const rad = (30 * Math.PI) / 180;
  for (let i = 0; i < before.length; i += 1) {
    const dx = before[i][0] - basis.pivot[0];
    const dy = before[i][1] - basis.pivot[1];
    near(tool.path[i][0], basis.pivot[0] + dx * Math.cos(rad) - dy * Math.sin(rad), 1e-3);
    near(tool.path[i][1], basis.pivot[1] + dx * Math.sin(rad) + dy * Math.cos(rad), 1e-3);
    near(tool.path[i][2], before[i][2]);
  }
  assert.equal(shapesOf(doc, tool.id).filter((shape) => shape.kind === 'wall').length,
    (before.length - 1) * 2);

  const poly = createPolyRoom(doc, [[0, 0], [4, 0], [4, 3], [0, 3]], ctx());
  assert.equal(poly.ok, true, poly.reason);
  const areaBefore = Math.abs(polygonArea(poly.tool.polygon));
  applyRotation(doc, captureRotation(doc, [poly.tool.id]), 30);
  near(Math.abs(polygonArea(poly.tool.polygon)), areaBefore, 1e-3, '转轮廓不改变面积');
  assert.ok(shapesOf(doc, poly.tool.id).some((shape) => shape.kind === 'floor'));

  // 圆柱和房间一起转：圆柱中心跟着绕同一个中心走
  const cyl = createCylinder(doc, { x0: 10, x1: 11, y0: -4, y1: -3 }, ctx());
  const room2 = createRoom(doc, { x0: -6, x1: 0, y0: -4, y1: 2 }, ctx());
  const c0 = cyl.tool.center.slice();
  const sharedBasis = captureRotation(doc, [room2.tool.id, cyl.tool.id]);
  applyRotation(doc, sharedBasis, 90);
  const r90 = Math.PI / 2;
  const dx = c0[0] - sharedBasis.pivot[0];
  const dy = c0[1] - sharedBasis.pivot[1];
  near(cyl.tool.center[0], sharedBasis.pivot[0] + dx * Math.cos(r90) - dy * Math.sin(r90), 1e-3);
  near(cyl.tool.center[1], sharedBasis.pivot[1] + dx * Math.sin(r90) + dy * Math.cos(r90), 1e-3);
});

test('挂墙件当旋转目标：转的是它所在的宿主；装饰跟着宿主绕同一中心转', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -6, x1: 0, y0: -4, y1: 2 }, ctx());
  const room = res.tool;
  const door = res.door;
  assert.deepEqual(rotationTargets(doc, [door.id]).map((tool) => tool.id), [room.id], '单独选门 → 转宿主墙');

  const cube = createCube(doc, { x0: -3, x1: -2, y0: -2, y1: -1 }, ctx({ hostToolId: room.id }));
  assert.equal(cube.ok, true, cube.reason);
  assert.equal(cube.tool.host && cube.tool.host.tool, room.id, '立方体挂在房间上');
  const before = cube.tool.center.slice();
  const basis = captureRotation(doc, [room.id]);
  applyRotation(doc, basis, 90);
  const rad = Math.PI / 2;
  const dx = before[0] - basis.pivot[0];
  const dy = before[1] - basis.pivot[1];
  near(cube.tool.center[0], basis.pivot[0] + dx * Math.cos(rad) - dy * Math.sin(rad), 1e-3);
  near(cube.tool.center[1], basis.pivot[1] + dx * Math.sin(rad) + dy * Math.cos(rad), 1e-3);
});

test('定向缩放：转过角度的房间按自身长宽改，朝向不变；面板摘要读自身尺寸', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -6, x1: 0, y0: -4, y1: 2 }, ctx());
  const room = res.tool;
  applyRotation(doc, captureRotation(doc, [room.id]), 30);
  const out = resizeToolToPlan(doc, room.id, { cx: room.center[0], cy: room.center[1], w: 9, d: 7 });
  assert.equal(out.ok, true, out.reason);
  near(room.width, 9);
  near(room.depth, 7);
  assert.equal(room.yaw, 30);
  assert.match(toolSummary(room), /9 × 7 m/);
  assert.match(toolSummary(room), /朝向 30/);
  setToolField(doc, room.id, 'wallHeight', 4);
  assert.equal(room.yaw, 30);
});

test('设置朝向：房间 / 墙 / 立方体都能直接填角度', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -6, x1: 0, y0: -4, y1: 2 }, ctx());
  const room = res.tool;
  assert.equal(setToolField(doc, room.id, 'yaw', 15).ok, true);
  assert.equal(room.yaw, 15);
  near(planBoxOf(room).yaw, 15);

  const wall = createWall(doc, { x0: 10, x1: 14, y0: 0, y1: 0.3 }, 'x', ctx());
  assert.equal(wall.ok, true, wall.reason);
  assert.equal(setToolField(doc, wall.tool.id, 'yaw', 45).ok, true);
  const wallShape = shapesOf(doc, wall.tool.id)[0];
  assert.ok(wallShape.obb, '斜墙出带朝向的墙段');
  near(wallShape.obb.yaw, 45);

  const cube = createCube(doc, { x0: 20, x1: 21, y0: 0, y1: 1 }, ctx());
  assert.equal(setToolField(doc, cube.tool.id, 'yaw', 30).ok, true);
  assert.equal(cube.tool.yaw, 30);
  assert.ok(shapesOf(doc, cube.tool.id)[0].obb);
});

test('2D 交互契约：旋转热区 / 角度浮层 / Shift 15° / 回车提交 / Esc 取消 / 定向手柄', () => {
  const view2d = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
  assert.match(view2d, /class="s2-rotate" data-rotate="1"/);
  assert.match(view2d, /className = 'rot-angle'/);
  assert.match(view2d, /Math\.round\(angle \/ 15\) \* 15/, 'Shift 按 15° 吸附');
  assert.match(view2d, /function beginRotate\(/);
  assert.match(view2d, /function finishRotate\(/);
  assert.match(view2d, /event\.key === 'Enter'/);
  assert.match(view2d, /event\.key === 'Escape'/);
  assert.match(view2d, /callbacks\.onRotateStart/);
  assert.match(view2d, /callbacks\.onRotate\(/);
  assert.match(view2d, /callbacks\.onRotateCancel/);
  assert.match(view2d, /function resizePlanByHandle\(/);
  assert.match(view2d, /callbacks\.onPlanGeometry/);

  const main = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(main, /onRotateStart: \(ref\) => beginRotation\(ref\)/);
  assert.match(main, /onRotate: \(ref, deg\) => rotateSelectionBy\(deg\)/);
  assert.match(main, /onRotateCancel: \(\) => cancelRotationEdit\(\)/);
  assert.match(main, /onPlanGeometry: \(ref, plan\) => applyPlanGeometry\(ref, plan\)/);
  assert.match(main, /rotationEdit = null;\s*\n\s*commitEdit\(\);/);
  assert.match(main, /function cancelRotationEdit\(\)/);
  assert.match(main, /function rotateSelectionBy\(deg\)/);

  const view3d = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
  assert.match(view3d, /EdgesGeometry\(obbGeometry\(shape\.obb\)\)/, '3D 选中描边跟着朝向');
});

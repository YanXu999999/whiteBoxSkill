// 房间 / 平台「任意方向转」（pitch 倾斜 + roll 翻滚）的 shared 数据 + 几何层测试。
// 口径：R = Rz(yaw)·Ry(−pitch)·Rx(roll)（UE Rotator(roll, pitch, yaw)），
// 绕未转时的 3D 包围盒中心做刚体旋转；没有 tilt 时老路径逐值不变；被带挂件继承宿主 tilt。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createPlatform, createPolyRoom, createPolyPlatform, createCylinder, createWindow, createDoor,
  attachDoor, setRoomTilt, setRoomTiltAxis, roomTiltOf, roomTiltPivot, roomTiltRotation,
  rotationFromObbAngles, matrixToObbAngles, multiplyMatrices, rotatePointAboutPivot,
  identityMatrix, isRoomTiltTool, roomTilted, roomTiltTransformsOf,
  materializeTool, materializeToolAndHosted, materializeAll, buildToolParts,
  moveTool, captureRotation, applyRotation, setToolField, resizeToolToPlan, resizeToolToAabb,
  setDecorAngle, findTool, mountedDecor, hostedTools, duplicateTool, removeTool,
} from '../src/shared/leveltools.js';
import { obbAxes, obbAabb, obbCorners, isObb } from '../src/shared/obb.js';

const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
const DEG = Math.PI / 180;

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '房间倾斜测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: null, z: 0, metrics: METRICS, wallHeight: 3, ...extra };
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape && shape.tool === toolId);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function close(actual, expected, eps = 2e-3, message = '') {
  assert.ok(Number.isFinite(actual), `${message} 不是有限数：${actual}`);
  assert.ok(Math.abs(actual - expected) <= eps, `${message} ${actual} != ${expected}（容差 ${eps}）`);
}

function closePoint(actual, expected, eps = 2e-3, message = '') {
  assert.equal(actual.length, 3, message);
  for (let i = 0; i < 3; i += 1) close(actual[i], expected[i], eps, `${message}[${i}]`);
}

function closeMatrix(actual, expected, eps = 2e-3, message = '') {
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) close(actual[r][c], expected[r][c], eps, `${message}(${r},${c})`);
  }
}

/** 从 shape 反推「未倾斜时」的盒子：aabb-only 当轴对齐盒（单位阵），带 obb 的用 obb。 */
function boxOfShape(shape) {
  if (shape.obb) {
    return {
      center: shape.obb.center.slice(0, 3),
      size: shape.obb.size.slice(0, 3),
      matrix: rotationFromObbAngles(shape.obb),
    };
  }
  const a = shape.aabb;
  return {
    center: [(a[0] + a[1]) / 2, (a[2] + a[3]) / 2, (a[4] + a[5]) / 2],
    size: [a[1] - a[0], a[3] - a[2], a[5] - a[4]],
    matrix: identityMatrix(),
  };
}

/** 每个 part 的 obb 都要是「旧盒子按 Q 绕 pivot 刚体转过去」：中心 / 三轴 / 尺寸逐项核对。 */
function assertRigidFollow(preShapes, postShapes, Q, pivot, eps = 3e-3) {
  assert.equal(postShapes.length, preShapes.length, 'part 数量不变');
  const pre = new Map(preShapes.map((shape) => [shape.part, shape]));
  for (const shape of postShapes) {
    const oldShape = pre.get(shape.part);
    assert.ok(oldShape, `旧 part ${shape.part} 还在`);
    // 2026-12-26：贴合轮廓的地面是三角网格，不再有 obb —— 逐顶点核对同一个刚体旋转。
    if (shape.mesh) {
      assert.ok(oldShape.mesh, `part ${shape.part} 旧网格还在`);
      assert.equal(shape.mesh.v.length, oldShape.mesh.v.length, `part ${shape.part} 顶点数不变`);
      for (let i = 0; i < shape.mesh.v.length; i += 1) {
        closePoint(shape.mesh.v[i], rotatePointAboutPivot(Q, oldShape.mesh.v[i], pivot), eps, `part ${shape.part} 顶点 ${i}`);
      }
      assert.deepEqual(shape.mesh.t, oldShape.mesh.t, `part ${shape.part} 三角面不变`);
      continue;
    }
    assert.ok(shape.obb, `part ${shape.part} 应该有 obb`);
    assert.equal(isObb(shape.obb), true, `part ${shape.part} 的 obb 结构合法`);
    assert.deepEqual(shape.aabb, obbAabb(shape.obb), `part ${shape.part} 的 aabb = obbAabb(obb)`);
    const before = boxOfShape(oldShape);
    const after = boxOfShape(shape);
    for (let i = 0; i < 3; i += 1) close(after.size[i], before.size[i], eps, `part ${shape.part} 尺寸[${i}]`);
    closePoint(after.center, rotatePointAboutPivot(Q, before.center, pivot), eps, `part ${shape.part} 中心`);
    closeMatrix(after.matrix, multiplyMatrices(Q, before.matrix), eps, `part ${shape.part} 旋转`);
  }
}

/** 所有 obb 角点的 z 最小 / 最大。 */
function obbZRange(shapes) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const shape of shapes) {
    for (const p of obbCorners(shape.obb)) {
      lo = Math.min(lo, p[2]);
      hi = Math.max(hi, p[2]);
    }
  }
  return [lo, hi];
}

function pointHasNear(points, target, eps = 3e-3) {
  return points.some((p) => p.every((value, i) => Math.abs(value - target[i]) <= eps));
}

// ---------------------------------------------------------------------------

test('旧路径：无 tilt 的 room 仍是 aabb-only（无 obb 残留），显式 0 不改任何字段', () => {
  const doc = blankDoc();
  // 新房间默认门是可交互门（不物化门板）：这里明摆一扇装饰门，看门板在无 tilt 时仍是 aabb-only。
  const res = createRoom(doc, { x0: -2, x1: 2, y0: -2, y1: 2 }, ctx({ noDoor: true }));
  assert.equal(res.ok, true, res.reason);
  const deco = createDoor(doc, [0, -1.85], 'x', ctx());
  assert.equal(deco.ok, true, deco.reason);
  const room = res.tool;
  assert.equal(room.pitch, undefined);
  assert.equal(room.roll, undefined);
  assert.deepEqual(roomTiltOf(room), { pitch: 0, roll: 0 });
  assert.equal(roomTilted(room), false);
  assert.deepEqual(roomTiltTransformsOf(doc, room), []);

  const shapes = shapesOf(doc, room.id);
  const floor = shapes.find((shape) => shape.part === 'floor');
  assert.deepEqual(floor.aabb, [-2, 2, -2, 2, -0.4, 0]);
  for (const shape of shapes) {
    assert.equal('obb' in shape, false, `无 tilt 的 room part ${shape.part} 不该有 obb`);
    assert.equal(shape.rot, 0);
  }
  const doorShapes = shapesOf(doc, deco.tool.id);
  assert.ok(doorShapes.length > 0);
  for (const shape of doorShapes) assert.equal('obb' in shape, false);
  for (const item of buildToolParts(doc, room)) assert.equal('obb' in item, false);
  assert.equal(JSON.stringify(shapes).includes('"pitch"'), false, 'aabb-only 件没有 pitch 字段');

  // 只有 yaw（没有 tilt）仍走老的 planObb 路径：pitch / roll 都是 0，没有被新路径重分解。
  assert.equal(setToolField(doc, room.id, 'yaw', 30).ok, true);
  const yawFloor = shapesOf(doc, room.id).find((shape) => shape.part === 'floor');
  assert.ok(yawFloor.obb);
  assert.equal(yawFloor.obb.yaw, 30);
  assert.equal(yawFloor.obb.pitch, 0);
  assert.equal(yawFloor.obb.roll, 0);
  for (const shape of shapesOf(doc, room.id)) {
    if (shape.obb) { assert.equal(shape.obb.pitch, 0); assert.equal(shape.obb.roll, 0); }
  }
});

test('pitch=30 的 4×4×3 房间：所有 part 带 obb，顶点 z 范围 / 地板顶面法向与解析值一致', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -2, x1: 2, y0: -2, y1: 2 }, ctx());
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  const before = clone(doc.birdseye.shapes);
  const out = setRoomTilt(doc, room.id, { pitch: 30, roll: 0 });
  assert.equal(out.ok, true, out.reason);
  assert.equal(room.pitch, 30);
  assert.equal('roll' in room, false, '0 的 roll 删字段');
  assert.deepEqual(roomTiltOf(room), { pitch: 30, roll: 0 });
  assert.deepEqual(roomTiltPivot(room), [0, 0, 1.5]);

  const shapes = shapesOf(doc, room.id);
  assert.ok(shapes.length > 0);
  assert.equal(shapes.length, before.filter((shape) => shape.tool === room.id).length);
  for (const shape of shapes) {
    assert.ok(shape.obb, `part ${shape.part} 要有 obb`);
    assert.equal(isObb(shape.obb), true);
    assert.equal(shape.rot, 0);
    assert.deepEqual(shape.aabb, obbAabb(shape.obb), `part ${shape.part} aabb = obbAabb`);
    assert.ok(shape.obb.pitch >= -180 && shape.obb.pitch <= 180);
  }

  // 原盒子（含地板板厚）z ∈ [−0.4, 3]；绕 pivot z=1.5 转 pitch=30：
  //   z' = 1.5 + sin(30)·dx + cos(30)·dz，dx ∈ [−2, 2]，dz ∈ [−1.9, 1.5]。
  const s = Math.sin(30 * DEG);
  const c = Math.cos(30 * DEG);
  const expectedMin = 1.5 + s * (-2) + c * (-1.9);
  const expectedMax = 1.5 + s * 2 + c * 1.5;
  const [lo, hi] = obbZRange(shapes);
  close(lo, expectedMin, 3e-3, '最低点');
  close(hi, expectedMax, 3e-3, '最高点');
  close(-0.4 - lo, 0.745448, 3e-3, '最低点下降量');
  close(hi - 3, 0.799038, 3e-3, '最高点抬高量');

  // 原地板（旧 yaw = 0）顶面法向 (0,0,1) → Ry(−30)·(0,0,1) = (−sin30, 0, cos30)，即 pitch = 30。
  const floor = shapes.find((shape) => shape.part === 'floor');
  assert.equal(floor.obb.pitch, 30);
  assert.equal(floor.obb.yaw, 0);
  const [, , w] = obbAxes(floor.obb);
  closePoint(w, [-s, 0, c], 2e-3, '地板顶面法向');
  close(Math.acos(Math.max(-1, Math.min(1, w[2]))) / DEG, 30, 2e-3, '法向倾角');
});

test('矩阵反解：与 obbAxes 同一套 Rz(yaw)Ry(−pitch)Rx(roll)；±90° 万向锁不 NaN、轴一致', () => {
  const cases = [
    { yaw: 0, pitch: 0, roll: 0 },
    { yaw: 30, pitch: 0, roll: 0 },
    { yaw: 0, pitch: 30, roll: 0 },
    { yaw: -40, pitch: 20, roll: 15 },
    { yaw: 170, pitch: -35, roll: 110 },
    { yaw: 0, pitch: 90, roll: 0 },
    { yaw: 37, pitch: 90, roll: -25 },
    { yaw: 37, pitch: -90, roll: 40 },
    { yaw: -123, pitch: 89.999, roll: 12 },
  ];
  for (const angles of cases) {
    const R = rotationFromObbAngles(angles);
    // rotationFromObbAngles 的三列 = obbAxes 的三根轴
    const axes = obbAxes({ ...angles });
    for (let c = 0; c < 3; c += 1) {
      closePoint([R[0][c], R[1][c], R[2][c]], axes[c], 1e-9, `列 ${c} = 轴 ${c}`);
    }
    const back = matrixToObbAngles(R);
    assert.ok(back, '能反解');
    for (const value of [back.yaw, back.pitch, back.roll]) assert.ok(Number.isFinite(value), '有限数');
    // 正解出来的 (yaw,pitch,roll) 与 obbAxes 逐轴一致（反解重建的矩阵 = 原矩阵）
    closeMatrix(rotationFromObbAngles(back), R, 2e-4, `反解重建 ${JSON.stringify(angles)}`);
  }
});

test('roll + pitch + 非 0 yaw：按 R = Rz(yaw)Ry(−pitch)Rx(roll) 与 Q 的关系转，旧几何点全对得上', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -1, x1: 3, y0: 1, y1: 5 }, ctx({ noDoor: true }));
  assert.equal(res.ok, true, res.reason);
  const deco = createDoor(doc, [1, 1.15], 'x', ctx());
  assert.equal(deco.ok, true, deco.reason);
  const room = res.tool;
  assert.equal(setToolField(doc, room.id, 'yaw', 30).ok, true);
  const preShapes = clone(shapesOf(doc, room.id));
  const preFloor = preShapes.find((shape) => shape.part === 'floor');
  assert.ok(preFloor.obb && preFloor.obb.yaw === 30);
  const preDoorShapes = clone(shapesOf(doc, deco.tool.id));
  assert.ok(preDoorShapes.length > 0);

  const out = setRoomTilt(doc, room.id, { pitch: 20, roll: 15 });
  assert.equal(out.ok, true, out.reason);
  assert.equal(room.yaw, 30);
  assert.equal(room.pitch, 20);
  assert.equal(room.roll, 15);
  const pivot = roomTiltPivot(room);
  assert.deepEqual(pivot, [1, 3, 1.5]);

  // 这件工具自己的盒子朝向 = R。
  const R = rotationFromObbAngles({ yaw: 30, pitch: 20, roll: 15 });
  // 旧几何上的世界旋转 Q = R · Rz(−yaw)。
  const Q = roomTiltRotation(room);
  closeMatrix(Q, multiplyMatrices(R, rotationFromObbAngles({ yaw: -30 })), 1e-9, 'Q = R·Rz(−yaw)');
  assert.ok(Math.abs(Q[0][1] - R[0][1]) > 1e-4, 'yaw ≠ 0 时 Q 与 R 不是同一个矩阵');

  const postShapes = shapesOf(doc, room.id);
  assertRigidFollow(preShapes, postShapes, Q, pivot);
  // yaw ≠ 0 的宿主：门先按 yaw 烘好，再继承同一个 Q（不是 R）—— 转完仍贴在斜墙上。
  assertRigidFollow(preDoorShapes, shapesOf(doc, deco.tool.id), Q, pivot);

  // 地板件：旧朝向 Rz(30)，转完 Q·Rz(30) = R，三轴 = R 的三列。
  const floor = postShapes.find((shape) => shape.part === 'floor');
  const axes = obbAxes(floor.obb);
  for (let c = 0; c < 3; c += 1) {
    closePoint(axes[c], [R[0][c], R[1][c], R[2][c]], 3e-3, `地板轴 ${c}`);
  }
  // 已知局部点：房间局部盒子角点（相对 pivot 的本地偏移）乘 R 后应落在新地板 obb 的角点上。
  const hx = 2; const hy = 2; const hzFloor = [-1.9, -1.5];
  const actualCorners = obbCorners(floor.obb);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const dz of hzFloor) {
    const local = [sx * hx, sy * hy, dz];
    const expected = [
      pivot[0] + R[0][0] * local[0] + R[0][1] * local[1] + R[0][2] * local[2],
      pivot[1] + R[1][0] * local[0] + R[1][1] * local[1] + R[1][2] * local[2],
      pivot[2] + R[2][0] * local[0] + R[2][1] * local[1] + R[2][2] * local[2],
    ];
    assert.ok(pointHasNear(actualCorners, expected, 3e-3), `局部点 ${local} 的 R 变换应落在地板角点`);
  }
});

test('polyroom / polyplatform / 矩形平台都绕各自 3D 包围盒中心转（poly 的 yaw = 0）', () => {
  // ---- polyroom：五边形（含斜边墙）
  {
    const doc = blankDoc();
    const PENT = [[2, 2], [9, 2], [9.8, 6], [4, 7], [2, 5]];
    const res = createPolyRoom(doc, PENT, ctx());
    assert.equal(res.ok, true, res.reason);
    const room = res.tool;
    const preShapes = clone(shapesOf(doc, room.id));
    assert.ok(preShapes.length > 0);
    const pivot = roomTiltPivot(room);
    assert.deepEqual(pivot, [5.9, 4.5, 1.5]);
    assert.equal(setRoomTilt(doc, room.id, { pitch: 25, roll: 10 }).ok, true);
    assert.equal(room.pitch, 25);
    assert.equal(room.roll, 10);
    const Q = rotationFromObbAngles({ yaw: 0, pitch: 25, roll: 10 });
    closeMatrix(roomTiltRotation(room), Q, 1e-9, 'poly 宿主 Q = Ry(−pitch)Rx(roll)');
    const post = shapesOf(doc, room.id);
    assertRigidFollow(preShapes, post, Q, pivot);
    // 最低点下降 / 地板法向确实偏了
    for (const shape of post) {
      if (shape.mesh) continue;
      assert.ok(shape.obb);
    }
    const floor = post.find((shape) => shape.part === preShapes.find((p) => p.kind === 'floor').part);
    if (floor.mesh) {
      const topTri = floor.mesh.t.find((tri) => Math.max(...tri.map((i) => floor.mesh.v[i][2])) > 0.1);
      assert.ok(topTri, '地板网格里找得到抬起的顶面');
      const [a, b, c] = topTri.map((i) => floor.mesh.v[i]);
      const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const len = Math.hypot(nx, ny, nz) || 1;
      assert.ok(Math.abs(nz / len) < 1 - 1e-3, 'polyroom 地板顶面法向已转');
    } else {
      const [, , w] = obbAxes(floor.obb);
      assert.ok(Math.abs(w[2] - 1) > 1e-3, 'polyroom 地板顶面法向已转');
    }
  }
  // ---- polyplatform
  {
    const doc = blankDoc();
    const res = createPolyPlatform(doc, [[0, 0], [3, 0], [3, 2], [0, 2]], ctx());
    assert.equal(res.ok, true, res.reason);
    const tool = res.tool;
    const preShapes = clone(shapesOf(doc, tool.id));
    const pivot = roomTiltPivot(tool);
    assert.deepEqual(pivot, [1.5, 1, -0.2]);
    assert.equal(setRoomTilt(doc, tool.id, { pitch: 20, roll: -15 }).ok, true);
    const Q = rotationFromObbAngles({ yaw: 0, pitch: 20, roll: -15 });
    assertRigidFollow(preShapes, shapesOf(doc, tool.id), Q, pivot);
    for (const shape of shapesOf(doc, tool.id)) assert.ok(shape.mesh || shape.obb);
  }
  // ---- 矩形平台（pivot z = z − floorThickness/2）
  {
    const doc = blankDoc();
    const res = createPlatform(doc, { x0: 1, x1: 5, y0: -1, y1: 2 }, ctx());
    assert.equal(res.ok, true, res.reason);
    const tool = res.tool;
    const preShapes = clone(shapesOf(doc, tool.id));
    const pivot = roomTiltPivot(tool);
    assert.deepEqual(pivot, [3, 0.5, -0.2]);
    assert.equal(setRoomTilt(doc, tool.id, { pitch: 15, roll: 0 }).ok, true);
    const Q = rotationFromObbAngles({ yaw: 0, pitch: 15, roll: 0 });
    assertRigidFollow(preShapes, shapesOf(doc, tool.id), Q, pivot);
    assert.equal(shapesOf(doc, tool.id).length, 1);
    assert.ok(shapesOf(doc, tool.id)[0].obb);
  }
});

test('挂件继承：门 / 窗 / 装饰跟着倾斜宿主走同一刚体变换，仍在原来那面墙上', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -2, x1: 2, y0: -2, y1: 2 }, ctx({ noDoor: true }));
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  // 装饰门（有门板）看挂件继承；新房间默认的可交互门不物化门板。
  const made = createDoor(doc, [0, -1.85], 'x', ctx());
  assert.equal(made.ok, true, made.reason);
  const door = made.tool;
  assert.equal(door.host.tool, room.id);

  const win = createWindow(doc, [0, 1], 'x', ctx());
  assert.equal(win.ok, true, win.reason);
  assert.equal(attachDoor(doc, win.tool.id, room.id, 'n', 0, 0.5).ok, true);

  const cyl = createCylinder(doc, { x0: -0.4, x1: 0.4, y0: -0.4, y1: 0.4 }, ctx({ hostToolId: room.id }));
  assert.equal(cyl.ok, true, cyl.reason);
  assert.equal(cyl.tool.host.tool, room.id);
  assert.equal(mountedDecor(doc, room.id).some((item) => item.id === cyl.tool.id), true);
  assert.equal(hostedTools(doc, room.id).some((item) => item.id === win.tool.id), true);

  const children = [door.id, win.tool.id, cyl.tool.id];
  const pre = new Map(children.map((id) => [id, clone(shapesOf(doc, id))]));
  // 门的旧路径是 aabb-only；窗（窗台板）本来就带 yaw=0 的 obb；圆柱是轴对齐 aabb。
  assert.ok(pre.get(door.id).every((shape) => !('obb' in shape)));
  assert.ok(pre.get(cyl.tool.id).every((shape) => !('obb' in shape)));
  assert.ok(pre.get(win.tool.id).every((shape) => shape.obb && shape.obb.pitch === 0 && shape.obb.roll === 0));
  const out = setRoomTilt(doc, room.id, { pitch: 30, roll: 10 });
  assert.equal(out.ok, true, out.reason);
  const pivot = [0, 0, 1.5];
  const Q = rotationFromObbAngles({ yaw: 0, pitch: 30, roll: 10 });
  for (const id of children) {
    const post = shapesOf(doc, id);
    assert.ok(post.length > 0);
    assertRigidFollow(pre.get(id), post, Q, pivot);
  }

  // 门中心 / 门板整体就是旧门几何按 Q 转过去：仍贴在「已倾斜的南墙」上（墙 part 与门 part 同变换）。
  const oldDoor = pre.get(door.id).find((shape) => shape.kind === 'door');
  const newDoor = shapesOf(doc, door.id).find((shape) => shape.kind === 'door');
  const oldCenter = boxOfShape(oldDoor).center;
  closePoint(newDoor.obb.center, rotatePointAboutPivot(Q, oldCenter, pivot), 3e-3, '门中心');
  // 房间南墙的墙段与门同属被转的几何：门的中心到倾斜后的南墙平面距离仍为 0。
  const wallParts = shapesOf(doc, room.id).filter((shape) => shape.part && shape.part.startsWith('wall:s'));
  assert.ok(wallParts.length > 0);
  // 门的高度方向 = 倾斜后墙的「上」方向（原 +Z 经 Q）；门宽方向 = 原墙 u 经 Q。
  const up = [Q[0][2], Q[1][2], Q[2][2]];
  const wDoor = obbAxes(newDoor.obb)[2];
  closePoint(wDoor, up, 3e-3, '门板厚度轴 = 原 +Z 经 Q');

  // 窗和门一样挂在 hostedTools 里，宿主重建时自动带上 tilt（不是靠 setRoomTilt 单独补的）。
  assert.equal(hostedTools(doc, room.id).length >= 2, true);
});

test('继承自动生效：直接改宿主 pitch 后 materializeToolAndHosted / materializeAll 都会重建带 tilt 的子件', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -2, x1: 2, y0: -2, y1: 2 }, ctx({ noDoor: true }));
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  const made = createDoor(doc, [0, -1.85], 'x', ctx());
  assert.equal(made.ok, true, made.reason);
  const door = made.tool;
  assert.equal(shapesOf(doc, door.id).every((shape) => !('obb' in shape)), true);

  // 不经 setRoomTilt：直接写字段，再走老的宿主重建入口。
  room.pitch = 20;
  materializeToolAndHosted(doc, room.id);
  for (const shape of shapesOf(doc, door.id)) assert.ok(shape.obb, 'materializeToolAndHosted 后门带 obb');
  assert.ok(shapesOf(doc, room.id).every((shape) => shape.obb));

  // 只重建门自己（materializeTool）也自动继承。
  room.pitch = 35;
  materializeTool(doc, door);
  const doorShape = shapesOf(doc, door.id)[0];
  const Q = rotationFromObbAngles({ yaw: 0, pitch: 35, roll: 0 });
  assert.ok(doorShape.obb);
  closeMatrix(rotationFromObbAngles(doorShape.obb), Q, 3e-3, '门继承新 pitch');

  // materializeAll 同理（先改回 0 再确认清洁）。
  room.pitch = 0;
  materializeAll(doc);
  for (const shape of shapesOf(doc, door.id)) assert.equal('obb' in shape, false, 'pitch 归零后门不再带 obb');
  for (const shape of shapesOf(doc, room.id)) assert.equal('obb' in shape, false);
});

test('设回 0：与倾斜前逐字段 deepStrictEqual，无 obb 残留；只改一个轴保留另一个轴', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -2, x1: 2, y0: -2, y1: 2 }, ctx());
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  const snapshot = clone(doc.birdseye.shapes);
  const preBodies = clone(buildToolParts(doc, room));

  assert.equal(setRoomTilt(doc, room.id, { pitch: 25, roll: 12 }).ok, true);
  assert.equal(JSON.stringify(doc.birdseye.shapes) === JSON.stringify(snapshot), false, '倾斜后确实变了');
  // 只给 pitch=0：roll 保留（这里是 12）
  assert.equal(setRoomTilt(doc, room.id, { pitch: 0 }).ok, true);
  assert.equal('pitch' in room, false);
  assert.equal(room.roll, 12);
  // 用 setRoomTiltAxis 把 roll 也归零
  assert.equal(setRoomTiltAxis(doc, room.id, 'roll', 0).ok, true);
  assert.equal('pitch' in room, false);
  assert.equal('roll' in room, false);
  assert.deepEqual(roomTiltOf(room), { pitch: 0, roll: 0 });

  assert.deepEqual(doc.birdseye.shapes, snapshot, '设回 0 后 shapes 与倾斜前逐字段相等');
  for (const shape of shapesOf(doc, room.id)) assert.equal('obb' in shape, false);
  assert.deepEqual(buildToolParts(doc, room), preBodies, 'parts 逐值恢复到旧路径');
});

test('setRoomTilt 只接受四类工具；非法角度 ok:false 且不改数据', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -2, x1: 2, y0: -2, y1: 2 }, ctx());
  assert.equal(res.ok, true, res.reason);
  const door = res.door;
  const snapshot = clone(doc.birdseye);
  const bad = setRoomTilt(doc, door.id, { pitch: 10, roll: 0 });
  assert.equal(bad.ok, false);
  assert.equal(typeof bad.reason, 'string');
  assert.ok(bad.reason.length > 0);
  assert.deepEqual(doc.birdseye, snapshot, '非四类失败时不改文档');

  assert.equal(setRoomTilt(doc, 'nope', { pitch: 10 }).ok, false);
  assert.equal(setRoomTilt(doc, res.tool.id, null).ok, false);
  assert.equal(setRoomTilt(doc, res.tool.id, { pitch: 'abc' }).ok, false);
  assert.equal(setRoomTilt(doc, res.tool.id, { pitch: Number.NaN }).ok, false);
  assert.equal(setRoomTilt(doc, res.tool.id, { roll: Infinity }).ok, false);
  assert.equal(setRoomTilt(doc, res.tool.id, { roll: null }).ok, false);
  assert.equal(setRoomTiltAxis(doc, res.tool.id, 'yaw', 30).ok, false);
  assert.deepEqual(doc.birdseye, snapshot, '非法参数都不改文档');
  assert.equal(isRoomTiltTool(res.tool), true);
  assert.equal(isRoomTiltTool(door), false);
});

test('带 tilt 的移动 / 朝向 / 缩放口径：平移与 yaw 旋转照常，2D 世界 AABB 缩放明确拒绝', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -2, x1: 2, y0: -2, y1: 2 }, ctx());
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  const door = res.door;
  assert.equal(setRoomTilt(doc, room.id, { pitch: 20, roll: 10 }).ok, true);
  const pre = clone(shapesOf(doc, room.id));
  const preDoor = clone(shapesOf(doc, door.id));
  const pivot = [0, 0, 1.5];

  // moveTool：只平移，pitch / roll 不丢；每个 part 的中心整体 +delta（尺寸 / 姿态不变）。
  assert.equal(moveTool(doc, room.id, [2, -3, 1]), true);
  assert.equal(room.pitch, 20);
  assert.equal(room.roll, 10);
  close(room.center[0], 2, 1e-9, '房间中心 x 平移');
  close(room.center[1], -3, 1e-9, '房间中心 y 平移');
  assert.equal(room.z, 1);
  for (const shape of shapesOf(doc, room.id)) {
    const old = pre.find((p) => p.part === shape.part);
    closePoint(shape.obb.center, [old.obb.center[0] + 2, old.obb.center[1] - 3, old.obb.center[2] + 1], 2e-3, `part ${shape.part} 平移`);
    closeMatrix(rotationFromObbAngles(shape.obb), rotationFromObbAngles(old.obb), 2e-3);
  }
  for (const shape of shapesOf(doc, door.id)) {
    const old = preDoor.find((p) => p.part === shape.part);
    closePoint(shape.obb.center, [old.obb.center[0] + 2, old.obb.center[1] - 3, old.obb.center[2] + 1], 3e-3, `门 part ${shape.part} 随宿主平移`);
  }

  // 移回原处，再做 2D 绕竖直轴旋转：yaw 从 0 变 20，pitch / roll 保留，几何按新 yaw 重建。
  assert.equal(moveTool(doc, room.id, [-2, 3, -1]), true);
  const basis = captureRotation(doc, [room.id]);
  assert.equal(basis.ok, true, basis.reason);
  assert.equal(applyRotation(doc, basis, 20).ok, true);
  assert.equal(room.yaw, 20);
  assert.equal(room.pitch, 20);
  assert.equal(room.roll, 10);
  const floor = shapesOf(doc, room.id).find((shape) => shape.part === 'floor');
  closeMatrix(rotationFromObbAngles(floor.obb), rotationFromObbAngles({ yaw: 20, pitch: 20, roll: 10 }), 3e-3, 'yaw 旋转后地板朝向');
  const [u, v, w] = obbAxes(floor.obb);
  assert.ok(Array.isArray(u) && Array.isArray(v) && Array.isArray(w));

  // resizeToolToAabb / resizeToolToPlan：倾斜后明确拒绝，字段 / 几何不变。
  const beforeReject = clone(doc.birdseye.shapes);
  const aabbResult = resizeToolToAabb(doc, room.id, [0, 4, 0, 4, 0, 3]);
  assert.equal(aabbResult.ok, false);
  assert.equal(aabbResult.reason, '倾斜后请用数字改尺寸');
  const planResult = resizeToolToPlan(doc, room.id, { cx: 0, cy: 0, w: 6, d: 6 });
  assert.equal(planResult.ok, false);
  assert.equal(planResult.reason, '倾斜后请用数字改尺寸');
  assert.deepEqual(doc.birdseye.shapes, beforeReject);
  assert.equal(room.pitch, 20);
  assert.equal(room.roll, 10);

  // 数字改尺寸（setToolField footprintWidth / footprintDepth）仍可用，且 tilt 字段不丢。
  assert.equal(setToolField(doc, room.id, 'footprintWidth', 6).ok, true);
  assert.equal(room.width, 6);
  assert.equal(room.pitch, 20);
  assert.equal(room.roll, 10);
  assert.ok(shapesOf(doc, room.id).every((shape) => shape.obb));
  assert.equal(shapesOf(doc, room.id).find((shape) => shape.part === 'floor').obb.size[0], 6);
  assert.equal(setToolField(doc, room.id, 'footprintDepth', 5).ok, true);
  assert.equal(room.depth, 5);
  assert.equal(room.pitch, 20);

  // 朝向编辑（setToolField yaw）保留 tilt。
  assert.equal(setToolField(doc, room.id, 'yaw', -15).ok, true);
  assert.equal(room.yaw, -15);
  assert.equal(room.pitch, 20);
  assert.equal(room.roll, 10);

  // setDecorAngle 只认三类装饰：对房间返回 ok:false，字段原样。
  const decorAngle = setDecorAngle(doc, room.id, 'pitch', 40);
  assert.equal(decorAngle.ok, false);
  assert.equal(room.pitch, 20);
  assert.equal(room.roll, 10);
});

test('duplicateTool 复制倾斜房间也会错位 1 m，pitch / roll 被保留', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: -2, x1: 2, y0: -2, y1: 2 }, ctx());
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  // 先去掉默认门（否则复制出来的房间与原件重叠，原件的门会按「门洞穿透」在副本墙上打洞，墙段不同）。
  assert.equal(removeTool(doc, res.door.id).ok, true);
  assert.equal(setRoomTilt(doc, room.id, { pitch: 15, roll: 5 }).ok, true);
  const dup = duplicateTool(doc, room.id);
  assert.ok(dup && dup.tool);
  assert.equal(dup.tool.pitch, 15);
  assert.equal(dup.tool.roll, 5);
  closePoint([dup.tool.center[0], dup.tool.center[1], 0], [1, 0, 0], 1e-9, '副本错位 +1 m');
  const copyShapes = shapesOf(doc, dup.tool.id);
  assert.ok(copyShapes.length > 0);
  assert.ok(copyShapes.every((shape) => shape.obb));
  // 两张房间重叠时墙段会按「房间互切」重分（老机制）；地板件不受影响，可对拍 +1 m 平移与同一姿态。
  const origFloor = shapesOf(doc, room.id).find((shape) => shape.part === 'floor');
  const copyFloor = copyShapes.find((shape) => shape.part === 'floor');
  assert.ok(origFloor && copyFloor && copyFloor.obb);
  closePoint(copyFloor.obb.center, [origFloor.obb.center[0] + 1, origFloor.obb.center[1], origFloor.obb.center[2]], 3e-3, '副本地板平移');
  closeMatrix(rotationFromObbAngles(copyFloor.obb), rotationFromObbAngles(origFloor.obb), 3e-3, '副本地板姿态');
});

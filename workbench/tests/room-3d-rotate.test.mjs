// 房间 / 自定义房间 / 矩形平台 / 自定义平台接入 3D 旋转手柄（2026-12-26 用户确认）：
// 绕手柄支点做任意世界轴刚体旋转；挂件、标记、挂载装饰一起走；每次从拖动基准总旋转，不累积误差。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createPlatform, createPolyRoom, createPolyPlatform, createCylinder, createWindow,
  attachDoor, roomTiltPivot, roomTiltRotation, rotationFromObbAngles, rotatePointAboutPivot,
  multiplyMatrices, identityMatrix, rotateRoomTiltByMatrix, toolLocalAxes, toolUnion, findTool,
  roomTilted, setRoomTilt, moveTool,
} from '../src/shared/leveltools.js';
import { rotationMatrixAboutAxis } from '../src/shared/transform-gizmo.js';
import { createMarkerAt } from '../src/shared/markers.js';
import { obbCorners } from '../src/shared/obb.js';

const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
const ctx = (extra = {}) => ({ area: null, z: 0, metrics: METRICS, wallHeight: 3, ...extra });
const P = [1.2, 0.7, 0.4];

function blankDoc() {
  return {
    meta: { levelId: 'R3D01' },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function make(kind) {
  const doc = blankDoc();
  const args = {
    room: () => createRoom(doc, { x0: -2, x1: 4, y0: -1, y1: 5 }, ctx()),
    platform: () => createPlatform(doc, { x0: -2, x1: 4, y0: -1, y1: 5 }, ctx()),
    polyroom: () => createPolyRoom(doc, [[-2, -1], [4, -1], [4.5, 2], [1, 5], [-2, 4]], ctx()),
    polyplatform: () => createPolyPlatform(doc, [[-2, -1], [4, -1], [4.5, 2], [1, 5], [-2, 4]], ctx()),
  }[kind];
  const res = args();
  assert.equal(res.ok, true, res.reason);
  return { doc, tool: res.tool, res };
}

function close(actual, expected, eps = 2e-3, message = '') {
  assert.ok(Number.isFinite(actual), `${message} 不是有限数：${actual}`);
  assert.ok(Math.abs(actual - expected) <= eps, `${message} ${actual} ≠ ${expected}（容差 ${eps}）`);
}
function closePoint(actual, expected, eps = 2e-3, message = '') {
  for (let i = 0; i < 3; i += 1) close(actual[i], expected[i], eps, `${message}[${i}]`);
}
function vecMul(matrix, vector) {
  return [0, 1, 2].map((r) => matrix[r][0] * vector[0] + matrix[r][1] * vector[1] + matrix[r][2] * vector[2]);
}

/** 旋转刚体的参照点；多边形用顶点平均点（bbox 中心转完不一定还落在刚体旋转后的点）。 */
function anchorOf(tool) {
  const tiltType = tool.type === 'room' || tool.type === 'platform';
  if (tiltType) return roomTiltPivot(tool);
  const pts = tool.polygon || [];
  let sx = 0;
  let sy = 0;
  for (const pt of pts) { sx += Number(pt[0]); sy += Number(pt[1]); }
  const center = roomTiltPivot(tool);
  return rotatePointAboutPivot(
    roomTiltRotation(tool),
    [sx / pts.length, sy / pts.length, Number(tool.z) || 0],
    center,
  );
}

function aabbCorners(box) {
  const out = [];
  for (const x of [box[0], box[1]]) for (const y of [box[2], box[3]]) for (const z of [box[4], box[5]]) out.push([x, y, z]);
  return out;
}

function allShapeCorners(doc, toolId) {
  const out = [];
  for (const shape of doc.birdseye.shapes.filter((item) => item.tool === toolId)) {
    if (shape.obb) out.push(...obbCorners(shape.obb));
    else out.push(...aabbCorners(shape.aabb));
  }
  return out;
}

function assertRotated(doc, toolId, oldTool, oldCorners, R, pivot = P) {
  const tool = findTool(doc, toolId);
  assert.ok(tool, '旋转后工具还在');
  const oldAxes = toolLocalAxes(doc, oldTool);
  const newAxes = toolLocalAxes(doc, tool);
  assert.ok(oldAxes && newAxes, '自身三轴可得');
  for (let i = 0; i < 3; i += 1) {
    closePoint(newAxes[i], vecMul(R, oldAxes[i]), 4e-3, `本地轴 ${i}`);
  }
  closePoint(anchorOf(tool), rotatePointAboutPivot(R, anchorOf(oldTool), pivot), 8e-3, '刚体参照点');
  if (oldCorners) {
    // 自定义轮廓的楼板按网格重新切分后件数会变：它的刚体旋转由「自身三轴 + 参照点」核对；
    // 矩形房间 / 平台不会有这层重切，顺带核对世界包围盒。
    const got = toolUnion(doc, toolId);
    const corners = oldCorners.map((pt) => rotatePointAboutPivot(R, pt, pivot));
    const lo = [0, 1, 2].map((i) => Math.min(...corners.map((pt) => pt[i])));
    const hi = [0, 1, 2].map((i) => Math.max(...corners.map((pt) => pt[i])));
    for (let i = 0; i < 6; i += 1) close(got[i], i % 2 ? hi[(i - 1) / 2] : lo[i / 2], 2e-2, `世界包围盒[${i}]`);
  }
}

test('四类房间 / 平台：绕手柄支点按世界轴三轴旋转，位置与自身三轴都是同一个刚体旋转', () => {
  const rotations = [
    ['Z 33°', [0, 0, 1], 33],
    ['X 25°', [1, 0, 0], 25],
    ['Y −22°', [0, 1, 0], -22],
    ['斜轴 41°', [1, 2, 3], 41],
  ];
  for (const kind of ['room', 'platform', 'polyroom', 'polyplatform']) {
    for (const [name, axis, deg] of rotations) {
      const { doc, tool } = make(kind);
      const oldTool = JSON.parse(JSON.stringify(tool));
      const oldCorners = kind === 'polyroom' || kind === 'polyplatform' ? null : allShapeCorners(doc, tool.id);
      const R = rotationMatrixAboutAxis(axis, deg);
      const out = rotateRoomTiltByMatrix(doc, tool.id, R, P);
      assert.equal(out.ok, true, `${kind} ${name}: ${out.reason || ''}`);
      try {
        assertRotated(doc, tool.id, oldTool, oldCorners, R);
      } catch (error) {
        throw new Error(`${kind} ${name}: ${error.message}`);
      }
    }
  }
});

test('已经倾斜 / 翻滚的四类也能接着转：连续两次旋转合计为 R2·R1，不累积误差', () => {
  const sequences = [
    [['X', [1, 0, 0], 27], ['Z', [0, 0, 1], 41]],
    [['Z', [0, 0, 1], 41], ['X', [1, 0, 0], 27]],
    [['X', [1, 0, 0], 90], ['Y', [0, 1, 0], 15]],
    [['Y', [0, 1, 0], -31], ['斜轴', [1, 2, 3], 22]],
  ];
  for (const kind of ['room', 'platform', 'polyroom', 'polyplatform']) {
    for (const seq of sequences) {
      const { doc, tool } = make(kind);
      const oldTool = JSON.parse(JSON.stringify(tool));
      const oldCorners = kind === 'polyroom' || kind === 'polyplatform' ? null : allShapeCorners(doc, tool.id);
      let total = identityMatrix();
      for (const [, axis, deg] of seq) {
        const R = rotationMatrixAboutAxis(axis, deg);
        const out = rotateRoomTiltByMatrix(doc, tool.id, R, P);
        assert.equal(out.ok, true, `${kind} ${seq.map((item) => item[0]).join('→')}: ${out.reason || ''}`);
        total = multiplyMatrices(R, total);
      }
      try {
        assertRotated(doc, tool.id, oldTool, oldCorners, total);
      } catch (error) {
        throw new Error(`${kind} ${seq.map((item) => item[0]).join('→')}: ${error.message}`);
      }
    }
  }
});

test('房间 / 平台自身坐标系在三轴转过之后跟着自己的倾斜方向（不再只跟竖轴朝向）', () => {
  const { doc, tool } = make('room');
  assert.equal(setRoomTilt(doc, tool.id, { pitch: 35, roll: 20 }).ok, true);
  const axes = toolLocalAxes(doc, tool);
  const expected = rotationFromObbAngles({ yaw: 0, pitch: 35, roll: 20 });
  for (let i = 0; i < 3; i += 1) {
    closePoint(axes[i], [expected[0][i], expected[1][i], expected[2][i]], 1e-6, `矩形房间自身轴 ${i}`);
  }
  const poly = make('polyroom');
  assert.equal(setRoomTilt(poly.doc, poly.tool.id, { pitch: 35, roll: 20 }).ok, true);
  const polyAxes = toolLocalAxes(poly.doc, poly.tool);
  const q = roomTiltRotation(poly.tool);
  const flat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let i = 0; i < 3; i += 1) closePoint(polyAxes[i], vecMul(q, flat[i]), 1e-6, `自定义房间倾斜自身轴 ${i}`);
});

test('跟着房间一起转：门 / 窗 / 挂载圆柱 / 内容标记的几何位置都对同一个刚体旋转', () => {
  const { doc, tool: room, res } = make('room');
  const door = res.door;
  assert.ok(door && door.host && door.host.tool === room.id);
  const win = createWindow(doc, [0, 1], 'x', ctx());
  assert.equal(win.ok, true, win.reason);
  assert.equal(attachDoor(doc, win.tool.id, room.id, 'n', 0, 0.5).ok, true);
  const cyl = createCylinder(doc, { x0: 0.6, x1: 1.4, y0: 0.6, y1: 1.4 }, ctx({ hostToolId: room.id }));
  assert.equal(cyl.ok, true, cyl.reason);
  assert.equal(cyl.tool.host.tool, room.id);
  const mk = createMarkerAt(doc, { kind: 'collect', x: 1, y: 1, z: 0 });
  assert.equal(mk.ok, true);
  const marker = doc.birdseye.markers.find((item) => item.id === mk.id);
  marker.facing = 20;

  const childIds = [door.id, win.tool.id, cyl.tool.id];
  const oldChildShapes = new Map(childIds.map((id) => [id, doc.birdseye.shapes.filter((shape) => shape.tool === id).map((shape) => JSON.parse(JSON.stringify(shape)))]));
  const oldMarker = JSON.parse(JSON.stringify(marker));
  const oldCorners = allShapeCorners(doc, room.id);
  const oldTool = JSON.parse(JSON.stringify(room));
  const R = rotationMatrixAboutAxis([1, 2, 3], 38);
  const out = rotateRoomTiltByMatrix(doc, room.id, R, P);
  assert.equal(out.ok, true, out.reason || '');
  assertRotated(doc, room.id, oldTool, oldCorners, R);

  // 挂墙门窗 / 挂载圆柱：几何中心都按 R 绕 P 转过去（门窗的局部朝向可能被重排，按中心核对）。
  for (const id of childIds) {
    const after = doc.birdseye.shapes.filter((shape) => shape.tool === id);
    assert.equal(after.length, oldChildShapes.get(id).length, `${id} 的件数不变`);
    for (const [index, shape] of after.entries()) {
      const old = oldChildShapes.get(id)[index];
      const centerOf = (item) => (item.obb && item.obb.center
        ? item.obb.center.slice(0, 3) : [(item.aabb[0] + item.aabb[1]) / 2, (item.aabb[2] + item.aabb[3]) / 2, (item.aabb[4] + item.aabb[5]) / 2]);
      const got = centerOf(shape);
      const want = rotatePointAboutPivot(R, centerOf(old), P);
      // 同 tool 的 part 顺序可能重排（墙段被重切）：找最近的中心。
      if (!after.length) continue;
      close(Math.min(...after.map((other) => {
        const c = centerOf(other);
        return Math.hypot(c[0] - want[0], c[1] - want[1], c[2] - want[2]);
      })), 0, 2e-2, `${id} 的墙段 / 门板中心`);
    }
  }
  const wantMarker = rotatePointAboutPivot(R, oldMarker.pos, P);
  closePoint(marker.pos, wantMarker, 1e-2, '内容标记位置');
  const wantTurn = ((Number(room.yaw) || 0) - (Number(oldTool.yaw) || 0) + 540) % 360 - 180;
  const gotTurn = ((Number(marker.facing) - oldMarker.facing + 540) % 360) - 180;
  close(gotTurn, wantTurn, 0.5, '内容标记朝向跟着房间的朝向分量转');
});

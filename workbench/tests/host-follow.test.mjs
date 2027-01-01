// 内容标记（birdseye.markers[]）跟随四类宿主（room / polyroom / platform / polyplatform）的测试。
// 用真实构造：从 L01 夹具读一份、清空 birdseye 后 createRoom + createMarkerAt。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createRoom, createPlatform, createPolyRoom, createPolyPlatform, createCylinder,
  moveTool, resizeToolToAabb, resizeToolToPlan, setToolField, setRoomTilt, removeTool, duplicateTool,
  captureRotation, applyRotation, toolUnion, findTool, roomTiltPivot, roomTiltRotation,
  hostedTools, mountedDecor,
} from '../src/shared/leveltools.js';
import {
  markerInTool, markersInTool, attachedCounts, pointInToolPolygon,
} from '../src/shared/host-follow.js';
import { createMarkerAt } from '../src/shared/markers.js';
import { rotatePoint, planBoxOf } from '../src/shared/rotation.js';
import {
  multiplyMatrices, transposeMatrix, rotatePointAboutPivot,
} from '../src/shared/room-tilt.js';

const FIXTURE = new URL('../../tests/fixtures/L01_Level.json', import.meta.url);
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
const CTX = { area: null, z: 0, metrics: METRICS, wallHeight: 3, noDoor: true };
const FITTED = { x0: 2, x1: 8, y0: 2, y1: 7 };

function blankDoc() {
  const doc = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  doc.birdseye = { shapes: [], markers: [], tools: [] };
  doc.areas = [];
  return doc;
}

function close(actual, expected, eps = 2e-3, label = '') {
  assert.ok(Number.isFinite(actual), `${label} 不是有限数：${actual}`);
  assert.ok(Math.abs(actual - expected) <= eps, `${label} ${actual} != ${expected}（容差 ${eps}）`);
}

function closePoint(actual, expected, eps = 2e-3, label = '') {
  assert.equal(actual.length, 3, label);
  for (let i = 0; i < 3; i += 1) close(actual[i], expected[i], eps, `${label}[${i}]`);
}

function addMarker(doc, x, y, z, extra = {}) {
  const res = createMarkerAt(doc, { kind: 'collect', x, y, z });
  assert.equal(res.ok, true, res.reason);
  const marker = doc.birdseye.markers.find((m) => m.id === res.id);
  Object.assign(marker, extra);
  return marker;
}

/** 6×5 房间：[2,8]×[2,7]，z=0，墙高 3，地板厚 0.4 → union [2,8,2,7,-0.4,3]。 */
function roomSetup() {
  const doc = blankDoc();
  const res = createRoom(doc, FITTED, CTX);
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  const a = addMarker(doc, 3, 3, 0, { note: 'in-a' });
  const b = addMarker(doc, 6.5, 6, 0, { kind: 'spawn', facing: 30, note: 'in-b' });
  const out = addMarker(doc, 20, 3, 0, { note: 'out' });
  return { doc, room, a, b, out };
}

test('markerInTool / markersInTool：平面、高度、边界、原对象引用；attachedCounts 与挂件口径一致', () => {
  const { doc, room, a, b, out } = roomSetup();
  const inside = markersInTool(doc, room.id);
  assert.equal(inside.length, 2);
  assert.equal(inside[0], a, '返回 doc 里的原对象引用');
  assert.equal(inside[1], b);
  assert.deepEqual(markersInTool(doc, room), inside, 'toolOrId 也可以传 tool 对象');
  assert.equal(inside.includes(out), false);

  // 平面：边界算内，刚出界算外。
  assert.equal(markerInTool(room, [2, 2, 0]), true);
  assert.equal(markerInTool(room, [1.999, 2, 0]), false);
  assert.equal(markerInTool(room, [5, 4.5, 3]), true);
  assert.equal(markerInTool(room, [5, 4.5, 3.06]), false, '墙顶上方超出 0.05');
  assert.equal(markerInTool(room, [5, 4.5, 3.04]), true);
  assert.equal(markerInTool(room, [5, 4.5, -0.04]), true, 'z − 0.05 以内');
  assert.equal(markerInTool(room, [5, 4.5, -0.06]), false);
  assert.equal(markerInTool({ type: 'corridor' }, [5, 4.5, 0]), false, '通道不是宿主');

  // 多边形：边界（含顶点 / 边）算内。
  const square = [[0, 0], [4, 0], [4, 4], [0, 4]];
  assert.equal(pointInToolPolygon(2, 2, square), true);
  assert.equal(pointInToolPolygon(0, 0, square), true);
  assert.equal(pointInToolPolygon(4, 2, square), true);
  assert.equal(pointInToolPolygon(4.01, 2, square), false);
  const closed = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]; // 首尾重复点（闭合写法）
  assert.equal(pointInToolPolygon(2, 2, closed), true);
  assert.equal(pointInToolPolygon(10, 10, closed), false, '零长闭合边不能把外面算成边界');

  // attachedCounts：和 hostedTools / mountedDecor 同一筛选口径。
  const doc2 = blankDoc();
  const made = createRoom(doc2, FITTED, { area: null, z: 0, metrics: METRICS, wallHeight: 3 });
  assert.equal(made.ok, true, made.reason);
  assert.ok(made.door, '默认门存在');
  addMarker(doc2, 3, 3, 0);
  const cyl = createCylinder(doc2, { x0: 4, x1: 5, y0: 4, y1: 5 }, {
    area: null, z: 0, metrics: METRICS, hostToolId: made.tool.id,
  });
  assert.equal(cyl.ok, true, cyl.reason);
  const counts = attachedCounts(doc2, made.tool.id);
  assert.equal(counts.markers, 1);
  assert.equal(counts.hosted, hostedTools(doc2, made.tool.id).length);
  assert.equal(counts.hosted, 1);
  assert.equal(counts.decor, mountedDecor(doc2, made.tool.id).length);
  assert.equal(counts.decor, 1);
  assert.deepEqual(attachedCounts(doc2, made.tool), counts);
});

test('moveTool：带内两个 marker 跟着平移 x / y / z，外面不动', () => {
  const { doc, room, a, b, out } = roomSetup();
  assert.equal(moveTool(doc, room.id, [1.5, -2, 3]), true);
  closePoint(a.pos, [4.5, 1, 3], 2e-3, 'a');
  closePoint(b.pos, [8, 4, 3], 2e-3, 'b');
  closePoint(out.pos, [20, 3, 0], 2e-3, 'out');
  assert.equal(markersInTool(doc, room.id).length, 2, '平移后仍在带内');
});

test('resizeToolToAabb：拉大后带内按 before / after union 比例映射（含底边 z 差），外面不动', () => {
  const { doc, room, a, b, out } = roomSetup();
  const startA = [...a.pos];
  const startB = [...b.pos];
  const before = toolUnion(doc, room.id);
  assert.deepEqual(before, [2, 8, 2, 7, -0.4, 3]);
  const res = resizeToolToAabb(doc, room.id, [0, 12, 0, 10, 0, 6]);
  assert.equal(res.ok, true, res.reason);
  const after = toolUnion(doc, room.id);
  assert.deepEqual(after, [0, 12, 0, 10, 0, 6]);
  const sx = (after[1] - after[0]) / (before[1] - before[0]);
  const sy = (after[3] - after[2]) / (before[3] - before[2]);
  const map = (p) => [
    after[0] + (p[0] - before[0]) * sx,
    after[2] + (p[1] - before[2]) * sy,
    p[2] + (after[4] - before[4]),
  ];
  closePoint(a.pos, map(startA), 2e-3, 'a');
  closePoint(b.pos, map(startB), 2e-3, 'b');
  assert.deepEqual(a.pos, [2, 2, 0.4]);
  assert.deepEqual(b.pos, [9, 8, 0.4]);
  closePoint(out.pos, [20, 3, 0], 2e-3, 'out');
});

test('resizeToolToPlan：按自身盒子缩放成功时，带内同样按 union 前后比例映射', () => {
  const { doc, room, a, b, out } = roomSetup();
  const startA = [...a.pos];
  const startB = [...b.pos];
  const before = toolUnion(doc, room.id);
  const res = resizeToolToPlan(doc, room.id, { cx: 5, cy: 4.5, w: 12, d: 10 });
  assert.equal(res.ok, true, res.reason);
  const after = toolUnion(doc, room.id);
  assert.deepEqual(after, [-1, 11, -0.5, 9.5, -0.4, 3]);
  const sx = (after[1] - after[0]) / (before[1] - before[0]);
  const sy = (after[3] - after[2]) / (before[3] - before[2]);
  const map = (p) => [
    after[0] + (p[0] - before[0]) * sx,
    after[2] + (p[1] - before[2]) * sy,
    p[2] + (after[4] - before[4]),
  ];
  closePoint(a.pos, map(startA), 2e-3, 'a');
  closePoint(b.pos, map(startB), 2e-3, 'b');
  assert.deepEqual(a.pos, [1, 1.5, 0]);
  assert.deepEqual(b.pos, [8, 7.5, 0]);
  assert.deepEqual(out.pos, [20, 3, 0]);
});

test('setToolField footprintWidth / z：按 union 前后映射（z 变化 → 带内 marker 跟着 dz），外面不动', () => {
  const { doc, room, a, b, out } = roomSetup();
  const before = toolUnion(doc, room.id);
  const res = setToolField(doc, room.id, 'footprintWidth', 10);
  assert.equal(res.ok, true, res.reason);
  const after = toolUnion(doc, room.id);
  assert.deepEqual(after, [0, 10, 2, 7, -0.4, 3]);
  const sx = (after[1] - after[0]) / (before[1] - before[0]);
  closePoint(a.pos, [after[0] + (3 - before[0]) * sx, 3, 0], 2e-3, 'a');
  closePoint(b.pos, [after[0] + (6.5 - before[0]) * sx, 6, 0], 2e-3, 'b');
  assert.deepEqual(a.pos, [1.667, 3, 0]);
  assert.deepEqual(b.pos, [7.5, 6, 0]);
  assert.deepEqual(out.pos, [20, 3, 0]);

  // 整体抬高 2 m：带内都 +2（仍带内），外面不动。
  const resZ = setToolField(doc, room.id, 'z', 2);
  assert.equal(resZ.ok, true, resZ.reason);
  assert.deepEqual(a.pos, [1.667, 3, 2]);
  assert.deepEqual(b.pos, [7.5, 6, 2]);
  assert.deepEqual(out.pos, [20, 3, 0]);

  // 失败（未知字段）不动 marker。
  const beforeFail = [a.pos.slice(), b.pos.slice()];
  const bad = setToolField(doc, room.id, 'noSuchField', 1);
  assert.equal(bad.ok, false);
  assert.deepEqual(a.pos, beforeFail[0]);
  assert.deepEqual(b.pos, beforeFail[1]);
});

test('setToolField yaw：带内绕平面自转中心转同一角度，facing + delta；外面不动', () => {
  const { doc, room, a, b, out } = roomSetup();
  const beforeA = [...a.pos];
  const beforeB = [...b.pos];
  const center = [planBoxOf(room).cx, planBoxOf(room).cy];
  assert.deepEqual(center, [5, 4.5]);
  const res = setToolField(doc, room.id, 'yaw', 90);
  assert.equal(res.ok, true, res.reason);
  const ra = rotatePoint([beforeA[0], beforeA[1]], center, 90);
  const rb = rotatePoint([beforeB[0], beforeB[1]], center, 90);
  closePoint(a.pos, [ra[0], ra[1], beforeA[2]], 2e-3, 'a');
  closePoint(b.pos, [rb[0], rb[1], beforeB[2]], 2e-3, 'b');
  assert.deepEqual(a.pos, [6.5, 2.5, 0]);
  assert.deepEqual(b.pos, [3.5, 6, 0]);
  assert.equal(b.facing, 120, 'spawn 的 facing 30 + 90');
  assert.equal(out.facing, undefined, '外面的 marker 不动');
  assert.deepEqual(out.pos, [20, 3, 0]);

  // 再转回 0：回到原处，facing 也回到 30（不累积误差）。
  assert.equal(setToolField(doc, room.id, 'yaw', 0).ok, true);
  closePoint(a.pos, beforeA, 2e-3, 'a back');
  closePoint(b.pos, beforeB, 2e-3, 'b back');
  assert.equal(b.facing, 30);
});

test('setRoomTilt pitch 30：带内按新 Q 绕旧 pivot 刚体旋转（z 会变），facing 不变，外面不动；tilt 后 resize 失败且不动', () => {
  const { doc, room, a, b, out } = roomSetup();
  const beforeA = [...a.pos];
  const beforeB = [...b.pos];
  const pivot = roomTiltPivot(room);
  assert.deepEqual(pivot, [5, 4.5, 1.5]);
  const res = setRoomTilt(doc, room.id, { pitch: 30 });
  assert.equal(res.ok, true, res.reason);
  const Q = roomTiltRotation(room);
  closePoint(a.pos, rotatePointAboutPivot(Q, beforeA, pivot), 3e-3, 'a');
  closePoint(b.pos, rotatePointAboutPivot(Q, beforeB, pivot), 3e-3, 'b');
  assert.deepEqual(a.pos, [4.018, 3, -0.799]);
  assert.deepEqual(b.pos, [7.049, 6, 0.951]);
  assert.ok(a.pos[2] !== beforeA[2], 'z 变了');
  assert.equal(b.facing, 30, 'facing 不因倾斜改变');
  assert.deepEqual(out.pos, [20, 3, 0]);
  assert.equal(markersInTool(doc, room.id).length, 2, '倾斜后仍判定在带内');

  // 倾斜后的成员判定：先把未倾斜坐标里的点用 Q 转过去，再判。
  const insideTilted = rotatePointAboutPivot(Q, [4, 3, 2], pivot);
  assert.equal(markerInTool(room, insideTilted), true);
  const aboveTilted = rotatePointAboutPivot(Q, [4, 3, 3.5], pivot);
  assert.equal(markerInTool(room, aboveTilted), false);

  // 已知限制：倾斜后 resizeToolToAabb 直接失败，marker 原地不动。
  const frozen = doc.birdseye.markers.map((m) => m.pos.slice());
  const refused = resizeToolToAabb(doc, room.id, [0, 12, 0, 10, 0, 6]);
  assert.equal(refused.ok, false);
  assert.deepEqual(doc.birdseye.markers.map((m) => m.pos), frozen);
});

test('setRoomTilt 连续改角度（pitch 30 → 60）：按 Q新·Q旧ᵀ 做相对刚体旋转，仍全部在带内', () => {
  const { doc, room, a, b } = roomSetup();
  const pivot = roomTiltPivot(room);
  assert.equal(setRoomTilt(doc, room.id, { pitch: 30 }).ok, true);
  const midA = [...a.pos];
  const midB = [...b.pos];
  const qOld = roomTiltRotation(room);
  assert.equal(setRoomTilt(doc, room.id, { pitch: 60 }).ok, true);
  const qNew = roomTiltRotation(room);
  const delta = multiplyMatrices(qNew, transposeMatrix(qOld));
  closePoint(a.pos, rotatePointAboutPivot(delta, midA, pivot), 3e-3, 'a');
  closePoint(b.pos, rotatePointAboutPivot(delta, midB, pivot), 3e-3, 'b');
  assert.equal(b.facing, 30);
  assert.equal(markersInTool(doc, room.id).length, 2);
});

test('applyRotation：四类宿主（单个 / 多个共用 pivot）的 marker 绕同一 pivot 转，facing + deg；角度从基准重算', () => {
  const { doc, room, a, b, out } = roomSetup();
  const beforeA = [...a.pos];
  const beforeB = [...b.pos];
  const basis = captureRotation(doc, [room.id]);
  assert.equal(basis.ok, true, basis.reason);
  assert.equal(basis.markers.length, 2);
  assert.deepEqual(basis.pivot, [5, 4.5]);
  assert.equal(applyRotation(doc, basis, 90).ok, true);
  const ra = rotatePoint([beforeA[0], beforeA[1]], basis.pivot, 90);
  const rb = rotatePoint([beforeB[0], beforeB[1]], basis.pivot, 90);
  closePoint(a.pos, [ra[0], ra[1], beforeA[2]], 2e-3, 'a');
  closePoint(b.pos, [rb[0], rb[1], beforeB[2]], 2e-3, 'b');
  assert.equal(b.facing, 120);
  assert.deepEqual(a.pos, [6.5, 2.5, 0]);
  assert.deepEqual(out.pos, [20, 3, 0]);
  // 同一基准再转 0：回到基准位置（绝对角度，不累积）。
  assert.equal(applyRotation(doc, basis, 0).ok, true);
  closePoint(a.pos, beforeA, 2e-3, 'a back');
  closePoint(b.pos, beforeB, 2e-3, 'b back');
  assert.equal(b.facing, 30);

  // 多个宿主一次转：共用一个 pivot（整组包围盒中心），各自带内 marker 绕它转。
  const doc2 = blankDoc();
  const r1 = createRoom(doc2, { x0: 0, x1: 4, y0: 0, y1: 4 }, CTX).tool;
  const r2 = createRoom(doc2, { x0: 10, x1: 14, y0: 0, y1: 4 }, CTX).tool;
  const m1 = addMarker(doc2, 1, 1, 0);
  const m2 = addMarker(doc2, 13, 3, 0);
  const outside = addMarker(doc2, 30, 0, 0);
  const shared = captureRotation(doc2, [r1.id, r2.id]);
  assert.equal(shared.ok, true, shared.reason);
  assert.deepEqual(shared.pivot, [7, 2]);
  const base1 = [...m1.pos];
  const base2 = [...m2.pos];
  assert.equal(applyRotation(doc2, shared, 90).ok, true);
  const e1 = rotatePoint([base1[0], base1[1]], shared.pivot, 90);
  const e2 = rotatePoint([base2[0], base2[1]], shared.pivot, 90);
  closePoint(m1.pos, [e1[0], e1[1], 0], 2e-3, 'm1');
  closePoint(m2.pos, [e2[0], e2[1], 0], 2e-3, 'm2');
  assert.deepEqual(outside.pos, [30, 0, 0]);
});

test('removeTool：删四类宿主时带内 marker 一起删，外面还在，removedMarkers 计数正确', () => {
  const { doc, room, a, b, out } = roomSetup();
  const beforeCount = doc.birdseye.markers.length;
  const res = removeTool(doc, room.id);
  assert.equal(res.ok, true);
  assert.equal(res.removedMarkers, 2);
  assert.equal(doc.birdseye.markers.length, beforeCount - 2);
  assert.equal(doc.birdseye.markers.includes(a), false);
  assert.equal(doc.birdseye.markers.includes(b), false);
  assert.deepEqual(doc.birdseye.markers, [out]);
  assert.deepEqual(out.pos, [20, 3, 0]);
  assert.equal(findTool(doc, room.id), null);

  // 删非四类宿主（门 / 装饰）不删 marker。
  const doc2 = blankDoc();
  const made = createRoom(doc2, FITTED, { area: null, z: 0, metrics: METRICS, wallHeight: 3 });
  addMarker(doc2, 3, 3, 0);
  const removedDoor = removeTool(doc2, made.door.id);
  assert.equal(removedDoor.ok, true);
  assert.equal(doc2.birdseye.markers.length, 1, '删门不动 marker');
  assert.equal(removedDoor.removedMarkers, 0);
});

test('duplicateTool：四类宿主复制时带内 marker 一起复制（+x 1 m、新 id、朝向保留），原件与外面不动', () => {
  const { doc, room, a, b, out } = roomSetup();
  const copy = duplicateTool(doc, room.id);
  assert.ok(copy && copy.tool);
  assert.equal(doc.birdseye.markers.length, 5);
  const originalIds = new Set([a.id, b.id, out.id]);
  const copies = doc.birdseye.markers.filter((m) => !originalIds.has(m.id));
  assert.equal(copies.length, 2);
  assert.equal(new Set(doc.birdseye.markers.map((m) => m.id)).size, 5, 'id 不重复');
  assert.deepEqual(copies.map((m) => m.pos), [[4, 3, 0], [7.5, 6, 0]]);
  assert.equal(copies.some((m) => m.facing === 30), true, '朝向随副本保留');
  assert.deepEqual(a.pos, [3, 3, 0]);
  assert.deepEqual(b.pos, [6.5, 6, 0]);
  assert.deepEqual(out.pos, [20, 3, 0]);
  assert.notEqual(copies[0], a, '副本是新对象');
});

test('平台 / 自定义房间 / 自定义平台：成员判定（高度口径、多边形边界）与联动同样生效', () => {
  // 平台：z=2、板厚 0.4 → 高度 [1.55, 2.3]。
  const docP = blankDoc();
  const plat = createPlatform(docP, { x0: 0, x1: 6, y0: 0, y1: 4 }, { area: null, z: 2, metrics: METRICS }).tool;
  const pIn = addMarker(docP, 1, 1, 2);
  addMarker(docP, 1, 1, 1.54);
  addMarker(docP, 1, 1, 2.31);
  addMarker(docP, 7, 1, 2);
  assert.deepEqual(markersInTool(docP, plat.id).map((m) => m.id), [pIn.id]);
  assert.equal(markerInTool(plat, [3, 2, 2.3]), true);
  assert.equal(markerInTool(plat, [3, 2, 2.31]), false);
  assert.equal(markerInTool(plat, [3, 2, 1.55]), true);
  assert.equal(markerInTool(plat, [3, 2, 1.54]), false);
  assert.equal(moveTool(docP, plat.id, [1, 0, 0]), true);
  assert.deepEqual(pIn.pos, [2, 1, 2]);
  assert.equal(setToolField(docP, plat.id, 'footprintWidth', 12).ok, true);
  assert.deepEqual(pIn.pos, [0, 1, 2], '平台改宽按比例映射（中心不动，左右对称展开）');

  // 自定义房间：多边形边界算内；平移 / 缩放 / 旋转 / 删除都带动。
  const docR = blankDoc();
  const poly = createPolyRoom(docR, [[0, 0], [6, 0], [6, 4], [0, 4]], { area: null, z: 0, metrics: METRICS, wallHeight: 3 }).tool;
  const rIn = addMarker(docR, 1, 1, 0);
  const rEdge = addMarker(docR, 6, 4, 0);
  const rOut = addMarker(docR, 7, 0, 0);
  assert.deepEqual(markersInTool(docR, poly.id), [rIn, rEdge]);
  assert.equal(moveTool(docR, poly.id, [2, 0, 1]), true);
  assert.deepEqual(rIn.pos, [3, 1, 1]);
  assert.deepEqual(rEdge.pos, [8, 4, 1]);
  assert.deepEqual(rOut.pos, [7, 0, 0]);
  const before = toolUnion(docR, poly.id);
  assert.equal(resizeToolToAabb(docR, poly.id, [1, 13, 0, 9, 1, 7]).ok, true);
  const after = toolUnion(docR, poly.id);
  assert.deepEqual(after, [1, 13, 0, 9, 1, 7]);
  const sx = (after[1] - after[0]) / (before[1] - before[0]);
  const sy = (after[3] - after[2]) / (before[3] - before[2]);
  closePoint(rIn.pos, [1 + (3 - before[0]) * sx, 0 + (1 - before[2]) * sy, 1 + (after[4] - before[4])], 2e-3, 'poly in');
  assert.equal(removeTool(docR, poly.id).removedMarkers, 2);
  assert.equal(docR.birdseye.markers.includes(rOut), true);

  // 自定义平台：z=1、板厚 0.4 → 高度 [0.55, 1.3]；倾斜后仍按逆变换判定。
  const docQ = blankDoc();
  const q = createPolyPlatform(docQ, [[0, 0], [6, 0], [6, 4], [0, 4]], { area: null, z: 1, metrics: METRICS }).tool;
  const qIn = addMarker(docQ, 1, 1, 1);
  addMarker(docQ, 1, 1, 0.5);
  addMarker(docQ, 1, 1, 1.31);
  addMarker(docQ, 9, 9, 1);
  assert.deepEqual(markersInTool(docQ, q.id).map((m) => m.id), [qIn.id]);
  assert.equal(setRoomTilt(docQ, q.id, { pitch: 20 }).ok, true);
  const qPivot = [3, 2, 1 - 0.4 / 2];
  const qQ = roomTiltRotation(q);
  closePoint(qIn.pos, rotatePointAboutPivot(qQ, [1, 1, 1], qPivot), 3e-3, 'polyplatform in');
  assert.equal(markersInTool(docQ, q.id).includes(qIn), true);
});

// 2026-12-12 用户拍板：
//   ① 新增「房间类型」：矩形平台 / 自定义平台 = 没有墙的房间（只有地面 + 板厚，不带墙、不带门）；
//   ② 圆柱 / 圆锥 / 立方体 / 墙 落在房间类型 / 通道 / 桥 / 断桥 / 窄檐上就挂上去，
//      跟着宿主平移 / 缩放 / 镜像 / 删除，**装饰自己的尺寸不随宿主缩放改变**；
//      落点下面什么面都没有也能放，这时没有挂载关系。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TOOLS, toolById, isDecorType, isMountHostType, MOUNT_HOST_TYPES,
  createPlatform, createPolyPlatform, createRoom, createCylinder, createCone, createCube, createWall,
  createLedge, createCorridor, mountedDecor, setDecorHost, findTool, toolsOf,
  moveTool, resizeToolToAabb, setToolField, duplicateTool, removeTool, mirrorToolsInPlace,
  setPolyPlatformPath, toolSummary,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [0, 40, 0, 30, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '平台 / 挂载测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: 3, ...extra };
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape && shape.tool === toolId);
}

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

// ---------------------------------------------------------------------------
// 平台 = 没有墙的房间
// ---------------------------------------------------------------------------

test('矩形平台：只有地面 + 板厚，不带墙、不带门', () => {
  const doc = blankDoc();
  const res = createPlatform(doc, { x0: 2, x1: 6, y0: 1, y1: 5 }, ctx());
  assert.equal(res.ok, true, res.reason);
  const tool = res.tool;
  assert.equal(tool.type, 'platform');
  assert.deepEqual(tool.footprint, [2, 6, 1, 5]);
  assert.equal(tool.z, 0);
  assert.equal(tool.floorThickness, 0.4);
  // 只物化一块地面（kind floor，顶面 = z、底 = z − 板厚）
  const shapes = shapesOf(doc, tool.id);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].kind, 'floor');
  assert.deepEqual(shapes[0].aabb, [2, 6, 1, 5, -0.4, 0]);
  // 没有墙、没有门：整份文档里只有这一个工具
  assert.equal(toolsOf(doc).length, 1);
  assert.equal(toolsOf(doc).some((item) => item.type === 'door'), false);
});

test('矩形平台：改长宽 / 地面厚 / 高度都重算，缩放含 z 口径', () => {
  const doc = blankDoc();
  const tool = createPlatform(doc, { x0: 0, x1: 4, y0: 0, y1: 4 }, ctx()).tool;
  assert.equal(setToolField(doc, tool.id, 'footprintWidth', 8).ok, true);
  assert.equal(setToolField(doc, tool.id, 'footprintDepth', 6).ok, true);
  assert.equal(setToolField(doc, tool.id, 'floorThickness', 0.6).ok, true);
  assert.equal(setToolField(doc, tool.id, 'z', 3).ok, true);
  assert.deepEqual(tool.footprint, [-2, 6, -1, 5]);
  assert.equal(tool.z, 3);
  const box = shapesOf(doc, tool.id)[0].aabb;
  near(box[5], 3, 1e-9, '顶面 = 地面高度');
  near(box[4], 2.4, 1e-9, '底面 = 顶面 − 板厚');
  // 缩放：包围盒顶面就是 z + 板厚
  const res = resizeToolToAabb(doc, tool.id, [0, 10, 0, 8, -0.6, 3.4]);
  assert.equal(res.ok, true, res.reason);
  assert.deepEqual(tool.footprint, [0, 10, 0, 8]);
  near(tool.z, 0, 1e-9, 'z = 盒底 + 板厚');
});

test('自定义平台：任意角度轮廓只出地面，没有墙；轮廓可改', () => {
  const doc = blankDoc();
  const res = createPolyPlatform(doc, [[2, 2], [8, 2], [8, 7], [2, 7]], ctx());
  assert.equal(res.ok, true, res.reason);
  const tool = res.tool;
  assert.equal(tool.type, 'polyplatform');
  const shapes = shapesOf(doc, tool.id);
  assert.ok(shapes.length >= 1);
  for (const shape of shapes) assert.equal(shape.kind, 'floor');
  assert.equal(toolSummary(tool), '4 条边 · 面积 30.0 m²');
  // 改轮廓：变成三角形，地面块跟着重算
  assert.equal(setPolyPlatformPath(doc, tool.id, [[0, 0], [6, 0], [0, 6]], AREA).ok, true);
  assert.equal(tool.polygon.length, 3);
  const after = shapesOf(doc, tool.id);
  assert.ok(after.length >= 1);
  for (const shape of after) assert.equal(shape.kind, 'floor');
  // 自交轮廓拒绝
  const bad = setPolyPlatformPath(doc, tool.id, [[0, 0], [6, 6], [6, 0], [0, 6]], AREA);
  assert.equal(bad.ok, false);
});

test('平台：移动 / 复制 / 镜像都按工具参数走', () => {
  const doc = blankDoc();
  const tool = createPlatform(doc, { x0: 0, x1: 4, y0: 0, y1: 4 }, ctx()).tool;
  assert.equal(moveTool(doc, tool.id, [2, 3, 0]), true);
  assert.deepEqual(tool.footprint, [2, 6, 3, 7]);
  const copied = duplicateTool(doc, tool.id).tool;
  assert.deepEqual(copied.footprint, [3, 7, 3, 7], '复制往 +x 让 1 m');
  const beforeMirror = tool.footprint.slice();
  assert.equal(mirrorToolsInPlace(doc, [tool.id], 'x').ok, true);
  // 4 × 4 的方平台绕自己的中心镜像：外形不变（和房间一样）
  assert.deepEqual(findTool(doc, tool.id).footprint, beforeMirror);
});

// ---------------------------------------------------------------------------
// 装饰挂载
// ---------------------------------------------------------------------------

test('宿主集合：房间类型 / 通道 / 桥 / 断桥 / 窄檐；立方体 / 圆柱顶面只当承托面', () => {
  assert.deepEqual(MOUNT_HOST_TYPES, [
    'room', 'polyroom', 'platform', 'polyplatform',
    'corridor', 'bridge', 'brokenbridge', 'ledge',
  ]);
  for (const type of MOUNT_HOST_TYPES) assert.equal(isMountHostType(type), true, type);
  for (const type of ['cube', 'cylinder', 'wall', 'cone', 'door', 'porch', 'window']) {
    assert.equal(isMountHostType(type), false, type);
  }
  // 圆柱 / 圆锥 / 立方体 / 墙 仍是装饰
  for (const id of ['cylinder', 'cone', 'cube', 'wall']) {
    assert.equal(isDecorType(toolById(id).id), true, id);
    assert.ok(TOOLS.some((tool) => tool.id === id));
  }
});

test('创建时挂载：落在房间地面上就挂给房间；没有承托面也能建（不挂载）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 5 }, ctx()).tool;
  const cylinder = createCylinder(doc, { x0: 2.25, x1: 3.75, y0: 2, y1: 3.5 }, ctx({ hostToolId: room.id })).tool;
  assert.deepEqual(cylinder.host, { tool: room.id });
  assert.deepEqual(mountedDecor(doc, room.id).map((item) => item.id), [cylinder.id]);

  // 没有承托面：照建，host 为空
  const free = createCube(doc, { x0: 20, x1: 22, y0: 20, y1: 22 }, ctx({ z: 4 })).tool;
  assert.equal(free.host, null);
  assert.equal(free.z, 4);
});

test('宿主平移：挂在房间上的装饰跟着走，自身尺寸不变', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 5 }, ctx()).tool;
  const cylinder = createCylinder(doc, { x0: 2.25, x1: 3.75, y0: 2, y1: 3.5 }, ctx({ hostToolId: room.id })).tool;
  near(cylinder.radius, 0.75, 1e-9, '半径');
  moveTool(doc, room.id, [2, 1, 0]);
  near(cylinder.center[0], 3 + 2, 1e-9, '中心跟着房间 +x');
  near(cylinder.center[1], 2.75 + 1, 1e-9, '中心跟着房间 +y');
  near(cylinder.radius, 0.75, 1e-9, '半径不变');
  assert.deepEqual(cylinder.host, { tool: room.id }, '挂载关系不变');
});

test('宿主缩放：装饰按比例挪位置，尺寸不跟着放', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 5 }, ctx()).tool;
  const cylinder = createCylinder(doc, { x0: 2.25, x1: 3.75, y0: 2, y1: 3.5 }, ctx({ hostToolId: room.id })).tool;
  near(cylinder.center[0], 3, 1e-9, '缩放前中心');
  // 房间长 6 → 12（足迹翻倍），宽 5 → 5
  const res = resizeToolToAabb(doc, room.id, [0, 12, 0, 5, -0.4, 3]);
  assert.equal(res.ok, true, res.reason);
  near(cylinder.radius, 0.75, 1e-9, '装饰半径不随房间缩放');
  assert.ok(cylinder.center[0] > 5.9, `装饰按比例挪到房间中间偏右（实际 ${cylinder.center[0]}）`);
  assert.deepEqual(cylinder.host, { tool: room.id }, '缩放后仍挂在房间上');
});

test('宿主升降：装饰跟着一起升降（仍站在宿主面上）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 5 }, ctx()).tool;
  const cylinder = createCylinder(doc, { x0: 2.25, x1: 3.75, y0: 2, y1: 3.5 }, ctx({ hostToolId: room.id })).tool;
  near(cylinder.z, 0, 1e-9, '初始 z');
  assert.equal(setToolField(doc, room.id, 'z', 3).ok, true);
  near(cylinder.z, 3, 1e-9, '装饰跟着房间升 3 m');
});

test('删宿主 / 复制宿主 / 镜像宿主都要带上装饰', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 5 }, ctx()).tool;
  const cylinder = createCylinder(doc, { x0: 2.25, x1: 3.75, y0: 2, y1: 3.5 }, ctx({ hostToolId: room.id })).tool;

  // 复制：副本房间带走一份装饰，挂给副本
  const dup = duplicateTool(doc, room.id);
  const copies = mountedDecor(doc, dup.tool.id);
  assert.equal(copies.length, 1, '复制宿主时装饰一起复制');
  assert.equal(copies[0].type, 'cylinder');

  // 镜像：装饰位置跟着翻（尺寸不变）
  const before = cylinder.center[0];
  const roomBox = [room.footprint[0] - 0.3, room.footprint[1] + 0.3, room.footprint[2] - 0.3, room.footprint[3] + 0.3];
  const center = (roomBox[0] + roomBox[1]) / 2;
  assert.equal(mirrorToolsInPlace(doc, [room.id], 'x').ok, true);
  near(cylinder.center[0], 2 * center - before, 0.02, '装饰跟着宿主镜像');
  near(cylinder.radius, 0.75, 1e-9, '镜像不改尺寸');

  // 删宿主：装饰一起删
  const removed = removeTool(doc, room.id);
  assert.ok(removed.decor >= 1, '删除结果里记了带走的装饰数');
  assert.equal(findTool(doc, cylinder.id), null);
});

test('取下挂载：装饰留在原地变成自由摆放；挂到不能挂的构件上会被拒绝', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 5 }, ctx()).tool;
  const cylinder = createCylinder(doc, { x0: 2.25, x1: 3.75, y0: 2, y1: 3.5 }, ctx({ hostToolId: room.id })).tool;
  const before = [...cylinder.center];
  assert.equal(setDecorHost(doc, cylinder.id, '').ok, true);
  assert.equal(cylinder.host, null);
  assert.deepEqual(cylinder.center, before, '取下不改位置');
  // 立方体不是可挂载宿主
  const cube = createCube(doc, { x0: 1, x1: 3, y0: 1, y1: 3 }, ctx()).tool;
  assert.equal(setDecorHost(doc, cylinder.id, cube.id).ok, false);
  // 挂到通道上也行
  const corridor = createCorridor(doc, [[0, 0, 0], [10, 0, 0]], ctx()).tool;
  assert.equal(setDecorHost(doc, cylinder.id, corridor.id).ok, true);
  assert.deepEqual(cylinder.host, { tool: corridor.id });
});

test('平台也能当宿主：装饰跟着平台缩放，自己尺寸不变', () => {
  const doc = blankDoc();
  const platform = createPlatform(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx()).tool;
  const cube = createCube(doc, { x0: 2, x1: 4, y0: 2, y1: 4 }, ctx({ hostToolId: platform.id })).tool;
  assert.deepEqual(cube.host, { tool: platform.id });
  near(cube.footprint[1] - cube.footprint[0], 2, 1e-9, '立方体底面长');
  // 平台放大到 12 × 6：立方体位置按比例挪，底面尺寸不变
  const res = resizeToolToAabb(doc, platform.id, [0, 12, 0, 6, -0.4, 0]);
  assert.equal(res.ok, true, res.reason);
  near(cube.footprint[1] - cube.footprint[0], 2, 1e-9, '缩放不改装饰尺寸');
  near(cube.footprint[0] + cube.footprint[1], 12, 1e-6, '立方体挪到平台中间');
});

test('窄檐也能当宿主（窄檐本身挂在墙上）', () => {
  const doc = blankDoc();
  createWall(doc, { x0: 2, x1: 8, y0: 4, y1: 4.4 }, 'x', ctx());
  const ledge = createLedge(doc, [5, 4.2], 'x', ctx()).tool;
  assert.ok(ledge && ledge.id, '窄檐挂上了墙');
  const cone = createCone(doc, { x0: 4.4, x1: 5.6, y0: 4, y1: 5.2 }, ctx({ hostToolId: ledge.id })).tool;
  assert.deepEqual(cone.host, { tool: ledge.id });
  assert.equal(mountedDecor(doc, ledge.id).length, 1);
  // 平移窄檐（它自己挂在墙上，走 moveLedgeTo）：装饰跟着走
  moveTool(doc, ledge.id, [1, 0, 0]);
  assert.ok(Math.abs(cone.center[0] - 5) > 0.9, `装饰跟着窄檐走（x=${cone.center[0]}）`);
  assert.deepEqual(cone.host, { tool: ledge.id }, '仍挂在窄檐上');
});

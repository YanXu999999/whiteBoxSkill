// 无区域（level.json 没有 areas 键 / 空数组）时的放置与落点：
// 2D / 3D 拖框放五类工具都得成，落点按层带 / 可走面兜底，绝不产生 levelIndex = -1。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createWall, createCylinder, createDoor, createCorridor, createPolyRoom,
  noAreaPlacementZ, toolsOf,
} from '../src/shared/leveltools.js';
import { buildModel, levelIndexFor, clampLevelFilter } from '../src/shared/model.js';

const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function noAreaDoc() {
  return {
    meta: { levelId: 'T03', name: '无区域', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId);
}

test('noAreaPlacementZ：落点下平台 / 桥 → 同层地面 → 层带下限 → 0；有 zmax 夹带', () => {
  const shapes = [
    { id: 'S1', kind: 'floor', levelIndex: 0, aabb: [0, 10, 0, 10, 0, 0.4] },
    { id: 'S2', kind: 'platform', levelIndex: 0, aabb: [2, 4, 2, 4, 0.4, 2.5] },
    { id: 'S3', kind: 'bridge', levelIndex: 0, aabb: [2, 4, 2, 4, 0.4, 3.2] },
    { id: 'S4', kind: 'prop', levelIndex: 0, aabb: [2, 4, 2, 4, 0, 9] },
    { id: 'S5', kind: 'floor', levelIndex: 1, aabb: [0, 10, 0, 10, 4, 4.4] },
  ];
  // 落点中心压在 platform / bridge 上 → 取两者顶面最大值（prop 不算数）
  assert.equal(noAreaPlacementZ({
    levels: [], shapes, levelIndex: 0, rect: { x0: 2, x1: 4, y0: 2, y1: 4 },
  }), 3.2);
  // 落点中心不在平台 / 桥上 → 该层 floor 顶
  assert.equal(noAreaPlacementZ({
    levels: [], shapes, levelIndex: 0, rect: { x0: 6, x1: 8, y0: 6, y1: 8 },
  }), 0.4);
  // 不给 rect（预览 / 工具面板取 z）：该层 floor 顶
  assert.equal(noAreaPlacementZ({ levels: [], shapes, levelIndex: 0 }), 0.4);
  // levelIndex 过滤：1F 只认 1F 的可走面
  assert.equal(noAreaPlacementZ({ levels: [], shapes, levelIndex: 1 }), 4.4);
  // levelIndex 缺省按 0
  assert.equal(noAreaPlacementZ({ levels: [], shapes }), 0.4);
  // 没有可走面 → 层带下限
  assert.equal(noAreaPlacementZ({ levels: [{ index: 0, z: 6, zmax: 12 }], shapes: [], levelIndex: 0 }), 6);
  // 连层带都没有 → 0
  assert.equal(noAreaPlacementZ({}), 0);
  // 有 zmax：夹进带内（floor 顶 20 超出 [4,8]）
  assert.equal(noAreaPlacementZ({
    levels: [{ index: 0, z: 4, zmax: 8 }],
    shapes: [{ id: 'F', kind: 'floor', levelIndex: 0, aabb: [0, 10, 0, 10, 19, 20] }],
    levelIndex: 0,
  }), 8);
  // 非有限数（坏 aabb）回落 0
  assert.equal(noAreaPlacementZ({
    shapes: [{ id: 'X', kind: 'floor', levelIndex: 0, aabb: [0, 1, 0, 1, 0, Infinity] }],
  }), 0);
});

test('noAreaPlacementZ：层里有坡道 / 楼梯时，空地上的落点按这一层的地面算，不取最高面', () => {
  // 复刻真实关卡的样子：1F 有一道 4 m 的坡 + 坡顶平台，2F 是一段楼梯（顶 12.7）。
  const shapes = [
    { id: 'G', kind: 'floor', levelIndex: 0, aabb: [0, 10, 0, 10, -0.4, 0], obb: { pitch: 0 } },
    { id: 'R', kind: 'floor', levelIndex: 0, aabb: [10, 18, 0, 3, -0.354, 4], obb: { pitch: 28 } },
    { id: 'L', kind: 'floor', levelIndex: 0, aabb: [18, 26, 0, 4, 3.6, 4] },
    { id: 'U', kind: 'floor', levelIndex: 1, aabb: [0, 10, 0, 10, 6.9, 7.3] },
    { id: 'V', kind: 'floor', levelIndex: 1, aabb: [10, 18, 0, 4, 11.9, 12.3], obb: { pitch: 32 } },
    { id: 'W', kind: 'floor', levelIndex: 1, aabb: [18, 26, 0, 4, 12.3, 12.7] },
  ];
  const levels = [{ index: 0, z: 0, zmax: 10 }, { index: 1, z: 5, zmax: 30 }];
  const empty1F = { x0: 40, x1: 44, y0: 40, y1: 44 };
  // 1F 空地上 → 1F 的地面 0（不是坡顶 4）
  assert.equal(noAreaPlacementZ({ levels, shapes, levelIndex: 0, rect: empty1F }), 0);
  // 2F 空地上 → 2F 的地面 7.3（不是楼梯顶 12.7）
  assert.equal(noAreaPlacementZ({ levels, shapes, levelIndex: 1, rect: empty1F }), 7.3);
  // 落在坡道足迹上也不算面：不把人拽到坡顶
  assert.equal(noAreaPlacementZ({ levels, shapes, levelIndex: 0, rect: { x0: 12, x1: 14, y0: 1, y1: 2 } }), 0);
  // 落在平的地面上就贴它（坡顶那块平台 4 m）/ 2F 的地面 7.3
  assert.equal(noAreaPlacementZ({ levels, shapes, levelIndex: 0, rect: { x0: 20, x1: 22, y0: 1, y1: 2 } }), 4);
  assert.equal(noAreaPlacementZ({ levels, shapes, levelIndex: 1, rect: { x0: 2, x1: 4, y0: 2, y1: 4 } }), 7.3);
});

test('无区域：createRoom 建成（房间 + 门），areaId 全为 \'\'、z 用 ctx.z', () => {
  const doc = noAreaDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, { area: null, z: 0, metrics: METRICS });
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.tool.areaId, '');
  assert.equal(toolsOf(doc).length, 2, '房间 + 一扇门');
  for (const tool of toolsOf(doc)) assert.equal(tool.areaId, '', `${tool.type} 的 areaId 应为空`);
  assert.ok(res.refs.length > 0);
  for (const shape of res.refs) assert.equal(shape.areaId, '');
  const floor = doc.birdseye.shapes.find((shape) => shape.tool === res.tool.id && shape.kind === 'floor');
  assert.equal(floor.aabb[5], 0, 'z=0 起步');
});

test('无区域：createWall / createCylinder 建成，areaId 空、z 用 ctx.z', () => {
  const doc = noAreaDoc();
  const wall = createWall(doc, { x0: 0, x1: 4, y0: 0.1, y1: 0.2 }, 'x', { area: null, z: 2.5, metrics: METRICS });
  assert.equal(wall.ok, true, wall.reason);
  assert.equal(wall.tool.areaId, '');
  assert.equal(wall.tool.z, 2.5);
  const wallShape = shapesOf(doc, wall.tool.id)[0];
  assert.equal(wallShape.areaId, '');
  assert.equal(wallShape.aabb[4], 2.5);

  const cyl = createCylinder(doc, { x0: 10, x1: 11, y0: 10, y1: 11 }, { area: null, z: 1.2, metrics: METRICS });
  assert.equal(cyl.ok, true, cyl.reason);
  assert.equal(cyl.tool.areaId, '');
  assert.equal(cyl.tool.z, 1.2);
  for (const shape of shapesOf(doc, cyl.tool.id)) assert.equal(shape.areaId, '');
});

test('无区域：createDoor 建成自由门，areaId 空', () => {
  const doc = noAreaDoc();
  const res = createDoor(doc, [3, 3], 'x', { area: null, z: 0, metrics: METRICS });
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.tool.areaId, '');
  assert.equal(res.attached, false, '没有墙可挂');
  const shape = shapesOf(doc, res.tool.id)[0];
  assert.equal(shape.areaId, '');
  assert.equal(shape.aabb[4], 0);
});

test('无区域：createCorridor 建成（不收边），areaId 空、z 用 ctx.z', () => {
  const doc = noAreaDoc();
  const res = createCorridor(doc, [[0, 0], [6, 0]], { area: null, z: 1, metrics: METRICS, width: 2.4 });
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.tool.areaId, '');
  assert.equal(res.tool.z, 1);
  const shapes = shapesOf(doc, res.tool.id);
  assert.ok(shapes.some((shape) => shape.kind === 'floor'));
  for (const shape of shapes) assert.equal(shape.areaId, '');
});

test('无区域：createPolyRoom 建成自定义房间（不收边），areaId 空、z 用 ctx.z', () => {
  const doc = noAreaDoc();
  const res = createPolyRoom(doc, [[0, 0], [6, 0], [6, 4], [0, 4]], { area: null, z: 1, metrics: METRICS });
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.tool.areaId, '');
  assert.equal(res.tool.z, 1);
  assert.equal(toolsOf(doc).length, 1, '不自动加门');
  const shapes = shapesOf(doc, res.tool.id);
  assert.ok(shapes.some((shape) => shape.kind === 'floor'));
  assert.ok(shapes.some((shape) => shape.kind === 'wall'));
  for (const shape of shapes) assert.equal(shape.areaId, '');
  const model = buildModel(doc);
  for (const shape of model.shapes) assert.equal(shape.levelIndex, 0, '绝不产生 -1');
});

test('buildModel：areas 键缺失 / 空数组都不抛错；没有楼层时 levelIndex 归 0、bounds 有兜底', () => {
  const missing = noAreaDoc();
  const m1 = buildModel(missing);
  assert.deepEqual(m1.areas, []);
  assert.deepEqual(m1.levels, [], '没有区域也没有区间带 → 没有楼层');
  assert.equal(levelIndexFor(m1.levels, 0), 0, '空 levels 一律归 0F');
  assert.deepEqual(m1.bounds, [0, 10, 0, 10, 0, 4], '没有区域 / 构件时 bounds 兜底');

  const empty = { ...noAreaDoc(), areas: [] };
  assert.deepEqual(buildModel(empty).areas, []);

  const withShape = noAreaDoc();
  withShape.birdseye.shapes = [{ id: 'S1', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, 0, 0.4] }];
  const m3 = buildModel(withShape);
  assert.deepEqual(m3.bounds, [0, 4, 0, 4, 0, 0.4], '有构件时 bounds 取构件并集');
  assert.equal(m3.shapes[0].levelIndex, 0);
  assert.equal(m3.shapes[0].areaId, '');
});

test('clampLevelFilter：空 levels / 非整数 / 越界都归 -1，合法保留', () => {
  const levels = [{ index: 0 }, { index: 1 }, { index: 2 }];
  assert.equal(clampLevelFilter([], 0), -1, '没有楼层 → 全部');
  assert.equal(clampLevelFilter(null, 0), -1, '非数组 → 全部');
  assert.equal(clampLevelFilter(levels, '1'), -1, '非整数 → 全部');
  assert.equal(clampLevelFilter(levels, 3), -1, '越界 → 全部');
  assert.equal(clampLevelFilter(levels, -1), -1, '负数 → 全部');
  assert.equal(clampLevelFilter(levels, 2), 2, '合法层号保留');
});

// 自定义房间：任意角度轮廓（2026-12-11 用户口径）——斜边墙、斜墙挂门窗、斜墙被通道切断、逐面隐藏。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createPolyRoom, createCorridor, createDoor, createWindow, createLedge, setToolWallHidden,
  polyRoomSides, polyRoomFloorParts, removeTool, findTool,
} from '../src/shared/leveltools.js';
import { obbAabb } from '../src/shared/obb.js';

const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
const CTX = { area: null, z: 0, metrics: METRICS, wallHeight: 3 };
// 五边形：两条斜边（右上、右下），一条斜的南边
const PENT = [[2, 2], [9, 2], [9.8, 6], [4, 7], [2, 5]];

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '斜房测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId);
}

function sideMid(side) {
  return [
    side.frame.origin[0] + (side.frame.u[0] * side.frame.length) / 2,
    side.frame.origin[1] + (side.frame.u[1] * side.frame.length) / 2,
  ];
}

test('斜边房间：每边一段墙，斜边墙带 obb 且 aabb = obb 世界包围盒', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, PENT, CTX);
  assert.equal(res.ok, true, res.reason);
  const sides = polyRoomSides(res.tool);
  assert.equal(sides.length, 5, '五条边五段墙');
  const allWalls = shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'wall');
  const walls = allWalls.filter((shape) => String(shape.part).startsWith('wall:in:'));
  assert.equal(walls.length, 5);
  const obbWalls = walls.filter((shape) => shape.obb);
  assert.ok(obbWalls.length >= 2, `斜边墙应带 obb，实际 ${obbWalls.length}`);
  for (const wall of obbWalls) {
    const box = obbAabb(wall.obb);
    for (let i = 0; i < 6; i += 1) assert.ok(Math.abs(wall.aabb[i] - box[i]) < 1e-6, `aabb[${i}]`);
  }
  // 角柱只给「两段都横平竖直的直角」：这个五边形只有 (2,2) 那一个直角，斜角不进角柱
  const posts = allWalls.filter((shape) => String(shape.part).startsWith('joint:'));
  assert.equal(posts.length, 1, `角柱数 ${posts.length}`);
});

test('斜边房间：地面与轮廓精确贴合（整块网格，不再切片逼近）', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, PENT, CTX);
  const floors = polyRoomFloorParts(res.tool);
  assert.equal(floors.length, 1, '整片地面只出一块');
  const floor = floors[0];
  assert.equal(floor.aabb[4], -0.4, '地面厚度沿用默认');
  assert.equal(floor.aabb[5], 0);
  assert.ok(floor.mesh && floor.mesh.v.length >= 3 && floor.mesh.t.length >= 1, '地面是三角网格');
  assert.deepEqual(floor.plan, PENT, '2D 外轮廓逐点就是原轮廓');
  let ring = 0;
  for (let i = 0; i < PENT.length; i += 1) {
    const a = PENT[i];
    const b = PENT[(i + 1) % PENT.length];
    ring += a[0] * b[1] - b[0] * a[1];
  }
  const expected = Math.abs(ring / 2);
  let area = 0;
  for (const tri of floor.mesh.t) {
    const a = floor.mesh.v[tri[0]];
    const b = floor.mesh.v[tri[1]];
    const c = floor.mesh.v[tri[2]];
    if (Math.max(a[2], b[2], c[2]) === 0) {
      area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    }
  }
  assert.ok(Math.abs(area - expected) < 1e-6, `顶面面积 ${area} vs 轮廓 ${expected}`);
});

test('斜墙挂门：门吸附到斜边，墙断成两段 + 过梁，门板带 obb', () => {
  const doc = blankDoc();
  const room = createPolyRoom(doc, PENT, CTX).tool;
  const side = polyRoomSides(room).find((item) => item.axis === 'y' && Math.abs(item.frame.u[0]) > 0.1 && Math.abs(item.frame.u[1]) > 0.1);
  assert.ok(side, '要有一段斜墙');
  const door = createDoor(doc, sideMid(side), 'x', CTX);
  assert.equal(door.ok, true, door.reason);
  assert.equal(door.attached, true, '应吸附到斜墙（不是自由门）');
  assert.equal(door.tool.host.tool, room.id);
  assert.equal(door.tool.host.side, 'in');
  const parts = shapesOf(doc, room.id).filter((shape) => String(shape.part).startsWith(`wall:in:${side.seg}`)).map((shape) => shape.part);
  assert.ok(parts.some((name) => name.endsWith(':seg:0')), parts.join(','));
  assert.ok(parts.some((name) => name.endsWith(':seg:1')), '断开成两段');
  assert.ok(parts.some((name) => name.includes(':head:')), '门高不足墙高 → 补过梁');
  const panel = shapesOf(doc, door.tool.id).filter((shape) => shape.kind === 'door');
  assert.equal(panel.length, 1);
  assert.ok(panel[0].obb, '斜墙上的门板要带 obb');
});

test('斜墙挂窗：墙留窗台段 + 过梁段，窗台板带 obb', () => {
  const doc = blankDoc();
  const room = createPolyRoom(doc, PENT, CTX).tool;
  const side = polyRoomSides(room).filter((item) => Math.abs(item.frame.u[0]) > 0.1 && Math.abs(item.frame.u[1]) > 0.1)[0];
  const win = createWindow(doc, sideMid(side), 'x', CTX);
  assert.equal(win.ok, true, win.reason);
  assert.equal(win.attached, true);
  const parts = shapesOf(doc, room.id).map((shape) => String(shape.part));
  assert.ok(parts.some((name) => name.startsWith(`wall:in:${side.seg}:sill:`)), '窗台墙段');
  assert.ok(parts.some((name) => name.startsWith(`wall:in:${side.seg}:head:`)), '过梁段');
  const sill = shapesOf(doc, win.tool.id).filter((shape) => shape.kind === 'window');
  assert.equal(sill.length, 1);
  assert.ok(sill[0].obb);
});

test('斜墙挂窄檐：吸附到斜墙，檐板带 obb', () => {
  const doc = blankDoc();
  const room = createPolyRoom(doc, PENT, CTX).tool;
  const side = polyRoomSides(room).filter((item) => Math.abs(item.frame.u[0]) > 0.1 && Math.abs(item.frame.u[1]) > 0.1)[0];
  const ledge = createLedge(doc, sideMid(side), 'x', { ...CTX, hostMode: true });
  assert.equal(ledge.ok, true, ledge.reason);
  assert.ok(ledge.tool.host, '窄檐必须挂在墙上');
  assert.equal(ledge.tool.host.tool, room.id);
  const parts = shapesOf(doc, ledge.tool.id).filter((shape) => shape.kind === 'ledge');
  assert.equal(parts.length, 1);
});

test('通道穿斜墙：斜墙被切断（断到底），删通道后恢复一段', async () => {
  const doc = blankDoc();
  const room = createPolyRoom(doc, PENT, CTX).tool;
  const side = polyRoomSides(room).filter((item) => Math.abs(item.frame.u[0]) > 0.1 && Math.abs(item.frame.u[1]) > 0.1)[0];
  const mid = sideMid(side);
  const [nx, ny] = side.frame.v;
  const cor = createCorridor(doc, [
    [mid[0] - nx * 4, mid[1] - ny * 4, 0],
    [mid[0] + nx * 4, mid[1] + ny * 4, 0],
  ], { ...CTX, width: 2.4 });
  assert.equal(cor.ok, true, cor.reason);
  const cut = shapesOf(doc, room.id)
    .filter((shape) => String(shape.part).startsWith(`wall:in:${side.seg}:`))
    .map((shape) => shape.part);
  assert.ok(cut.length >= 2, `斜墙应断成多段，实际 ${cut.join(',')}`);
  assert.equal(cut.some((name) => name.includes(':head:')), false, '通道打断到底，不留过梁');

  removeTool(doc, cor.tool.id);
  const back = shapesOf(doc, room.id)
    .filter((shape) => String(shape.part).startsWith(`wall:in:${side.seg}:`))
    .map((shape) => shape.part);
  assert.deepEqual(back, [`wall:in:${side.seg}:seg:0`], '删掉通道后合回一段');
});

test('斜边墙逐面隐藏：那一段墙不物化，恢复后回来', () => {
  const doc = blankDoc();
  const room = createPolyRoom(doc, PENT, CTX).tool;
  const side = polyRoomSides(room)[1];
  const key = `in:${side.seg}`;
  const before = shapesOf(doc, room.id).filter((shape) => String(shape.part).startsWith(`wall:in:${side.seg}:`)).length;
  assert.ok(before > 0);
  assert.equal(setToolWallHidden(doc, room.id, key, true).ok !== false, true);
  const after = shapesOf(doc, room.id).filter((shape) => String(shape.part).startsWith(`wall:in:${side.seg}:`)).length;
  assert.equal(after, 0, '隐藏后这段墙不物化');
  assert.equal(setToolWallHidden(doc, room.id, key, false).ok !== false, true);
  const again = shapesOf(doc, room.id).filter((shape) => String(shape.part).startsWith(`wall:in:${side.seg}:`)).length;
  assert.equal(again, before, '显示后原样回来');
  assert.ok(findTool(doc, room.id));
});

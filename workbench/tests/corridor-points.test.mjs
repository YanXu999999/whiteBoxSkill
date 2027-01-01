// 通道中途加减拐点（PLAN §10.3.3）：插点不改整体几何（只把这一条拆成两段）、删点合并两段、门窗跟着重挂。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCorridor, createDoor, insertCorridorPoint, removeCorridorPoint, findTool, doorsOn, hostSides,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [0, 40, 0, 40, 0, 10], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
const W = 2.4;
const T = 0.3;

function blankDoc() {
  return {
    meta: { levelId: 'T02', name: '通道拐点', version: 1 },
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

/** 整条通道的并集包围盒 + 地面面积：插点前后这两样必须一致（点只是把构件拆细）。 */
function unionOf(doc, toolId) {
  const shapes = shapesOf(doc, toolId);
  const box = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  let floorArea = 0;
  for (const shape of shapes) {
    for (let i = 0; i < 3; i += 1) {
      box[i * 2] = Math.min(box[i * 2], shape.aabb[i * 2]);
      box[i * 2 + 1] = Math.max(box[i * 2 + 1], shape.aabb[i * 2 + 1]);
    }
    if (shape.kind === 'floor' && !shape.obb) {
      floorArea += (shape.aabb[1] - shape.aabb[0]) * (shape.aabb[3] - shape.aabb[2]);
    }
  }
  return { box: box.map((v) => Math.round(v * 1000) / 1000), floorArea: Math.round(floorArea * 1000) / 1000 };
}

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;

test('直通道中点插点：点 +1，拆成两段但整体包围盒与地面面积不变', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const before = unionOf(doc, res.tool.id);
  const floorsBefore = shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'floor').length;

  const out = insertCorridorPoint(doc, res.tool.id, 0, 0.5);
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.index, 1);
  const tool = findTool(doc, res.tool.id);
  assert.equal(tool.path.length, 3);
  assert.deepEqual(tool.path[1].map((v) => Math.round(v * 1000) / 1000), [7, 5, 0], '中点插在 (7,5)，高度线性插值');
  assert.deepEqual(unionOf(doc, res.tool.id), before, '插点只拆细、整体几何不动');
  assert.equal(shapesOf(doc, res.tool.id).filter((shape) => shape.kind === 'floor').length, floorsBefore + 1, '一条通道地板拆成两块');
});

test('插出来的点是「可再编辑」的：接着插第二段，段数继续加', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: W }));
  assert.equal(insertCorridorPoint(doc, res.tool.id, 0, 0.5).ok, true);
  const out = insertCorridorPoint(doc, res.tool.id, 1, 0.5);
  assert.equal(out.ok, true, out.reason);
  assert.equal(findTool(doc, res.tool.id).path.length, 4);
});

test('插点：段太短 / 位置在端点上都拒绝，数据不动', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [4, 5]], ctx({ width: W }));
  const before = JSON.stringify(findTool(doc, res.tool.id).path);
  const short = insertCorridorPoint(doc, res.tool.id, 0, 0.5);
  assert.equal(short.ok, false);
  assert.match(short.reason, /太短/);
  const edge = insertCorridorPoint(doc, res.tool.id, 0, 0);
  assert.equal(edge.ok, false);
  assert.match(edge.reason, /段中间/);
  assert.equal(JSON.stringify(findTool(doc, res.tool.id).path), before, '失败不改路径');
});

test('删中间拐点：点 -1、两段合并成一段（按合并后的两点重算）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [7, 5], [7, 12]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  assert.equal(findTool(doc, res.tool.id).path.length, 3);
  const out = removeCorridorPoint(doc, res.tool.id, 1);
  assert.equal(out.ok, true, out.reason);
  const tool = findTool(doc, res.tool.id);
  assert.equal(tool.path.length, 2);
  assert.deepEqual(
    tool.path.map((p) => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]),
    [[2, 5], [7, 12]],
  );
});

test('删点：端点不能删；拐点能删到只剩一条直线', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [7, 5], [7, 12]], ctx({ width: W }));
  assert.match(removeCorridorPoint(doc, res.tool.id, 0).reason, /起点/);
  assert.match(removeCorridorPoint(doc, res.tool.id, 2).reason, /终点/);
  // 3 点 → 删中间 → 剩一条直线（2 点），这是合法的
  const out = removeCorridorPoint(doc, res.tool.id, 1);
  assert.equal(out.ok, true, out.reason);
  assert.equal(findTool(doc, res.tool.id).path.length, 2);
  // 已经是直线了：没有中间点可删
  assert.match(removeCorridorPoint(doc, res.tool.id, 0).reason, /起点/);
});

test('删点：合并后坡度超 44° 直接拒绝（拐着弯的两段合并会变陡）', () => {
  const doc = blankDoc();
  // 两段各约 39.8°，各自合法；删掉中间点后弦长 sqrt(3²+3²)=4.24 爬 5 m ≈ 49.7°
  const res = createCorridor(doc, [[2, 2, 0], [5, 2, 2.5], [5, 5, 5], [5, 8, 5]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  const out = removeCorridorPoint(doc, res.tool.id, 1);
  assert.equal(out.ok, false);
  assert.match(out.reason, /44/);
  assert.equal(findTool(doc, res.tool.id).path.length, 4, '拒绝时路径不动');
});

test('门窗跟着重挂：插点后门还在原来那道墙的同一个位置（左半段）', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: W }));
  const leftWallY = 5 - (W / 2 + T / 2);
  const door = createDoor(doc, [4, leftWallY], 'x', ctx());
  assert.equal(door.ok, true, door.reason);
  assert.equal(door.attached, true, '门吸到通道墙上');
  assert.equal(door.tool.host.seg, 0);
  const side = door.tool.host.side;
  const before = door.tool.center.slice();

  const out = insertCorridorPoint(doc, res.tool.id, 0, 0.5);
  assert.equal(out.ok, true, out.reason);
  const after = findTool(doc, door.tool.id);
  assert.ok(near(after.center[0], before[0]), `门 x 不变：${after.center[0]} vs ${before[0]}`);
  assert.ok(near(after.center[1], before[1]), `门 y 不变：${after.center[1]} vs ${before[1]}`);
  assert.equal(after.host.seg, 0, '门在左半段，段号仍是 0');
  assert.equal(doorsOn(doc, res.tool.id, side, 0).length, 1);
});

test('门窗跟着重挂：门在右半段 → 段号 +1，位置不变', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: W }));
  const leftWallY = 5 - (W / 2 + T / 2);
  const door = createDoor(doc, [10, leftWallY], 'x', ctx());
  assert.equal(door.ok, true, door.reason);
  assert.equal(door.attached, true, door.reason);
  const side = door.tool.host.side;
  const before = door.tool.center.slice();
  const out = insertCorridorPoint(doc, res.tool.id, 0, 0.5);
  assert.equal(out.ok, true, out.reason);
  const after = findTool(doc, door.tool.id);
  assert.equal(after.host.seg, 1, '门在右半段 → 段号变 1');
  assert.ok(near(after.center[0], before[0]));
  assert.equal(doorsOn(doc, res.tool.id, side, 1).length, 1);
});

test('门窗跟着重挂：删点合并两段后仍只有一扇门、位置不变', () => {
  const doc = blankDoc();
  // Z 形：删掉最后一个拐点不动第一段，门在第一段上
  const res = createCorridor(doc, [[2, 5], [7, 5], [7, 8], [12, 8]], ctx({ width: W }));
  assert.equal(res.ok, true, res.reason);
  assert.ok(hostSides(doc, findTool(doc, res.tool.id)).length >= 4, '三段各两侧墙');
  const leftWallY = 5 - (W / 2 + T / 2);
  const door = createDoor(doc, [4, leftWallY], 'x', ctx());
  assert.equal(door.attached, true, door.reason);
  const side = door.tool.host.side;
  const before = door.tool.center.slice();
  const out = removeCorridorPoint(doc, res.tool.id, 2);
  assert.equal(out.ok, true, out.reason);
  const all = doorsOn(doc, res.tool.id, side, 0);
  assert.equal(all.length, 1, '合并后门落在段 0');
  assert.ok(near(all[0].center[0], before[0]), `门 x 不变：${all[0].center[0]} vs ${before[0]}`);
});

// 窄檐自动贴墙（2026-12-11）：拖进房间 / 通道里不限距离吸最近的墙；外面落在墙边 3 m 内也吸。
// 口径仍然「必须挂墙」：附近没有可挂的墙时拒绝，不落成自由檐。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createCorridor, createLedge, setToolWallHidden, findTool, toolsOf,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '窄檐吸附测试', version: 1 },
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

function roomDoc() {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 8, y0: 0, y1: 6 }, ctx()).tool;
  return { doc, room };
}

test('房间中央放窄檐：自动吸到最近的墙（不再要求落在墙 0.65 m 内）', () => {
  const { doc, room } = roomDoc();
  const out = createLedge(doc, [4, 3], 'x', ctx());
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.tool.host.tool, room.id, '挂在房间上');
  assert.ok(['s', 'n'].includes(out.tool.host.side), `最近的墙是南 / 北墙（实际 ${out.tool.host.side}）`);
  assert.equal(out.host.tool, room.id);
});

test('房间外 2.5 m 也吸附（3 m 吸附半径）；4 m 外就拒绝', () => {
  const { doc, room } = roomDoc();
  const near = createLedge(doc, [4, 8.5], 'x', ctx());
  assert.equal(near.ok, true, near.reason);
  assert.equal(near.tool.host.tool, room.id);
  assert.equal(near.tool.host.side, 'n', '落在北墙外侧 → 挂北墙');
  assert.equal(near.tool.out, 1, '挑出方向朝外');

  const far = createLedge(doc, [4, 10], 'x', ctx());
  assert.equal(far.ok, false);
  assert.equal(far.reason, '附近没有墙：窄檐必须挂在墙上');
});

test('通道里放窄檐：按通道净宽判定「在通道里」，吸附到最近的一侧墙', () => {
  const doc = blankDoc();
  const corridor = createCorridor(doc, [[0, 0, 0], [6, 0, 0]], { ...ctx(), width: 2.4 }).tool;
  const out = createLedge(doc, [3, 0.3], 'x', ctx());
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.tool.host.tool, corridor.id);
  assert.equal(out.tool.host.side, 'left', '点在中心线 +y 侧 → 吸左侧墙');
});

test('隐藏的墙不吸窄檐：房间中央仍会挂到还看得见的另一面墙', () => {
  const { doc, room } = roomDoc();
  assert.equal(setToolWallHidden(doc, room.id, 'n:0', true).ok, true);
  const out = createLedge(doc, [4, 5.9], 'x', ctx());
  assert.equal(out.ok, true, out.reason);
  assert.notEqual(out.tool.host.side, 'n', '北墙已隐藏，不能挂上去');
  assert.equal(findTool(doc, room.id) !== null, true);
  assert.ok(toolsOf(doc).some((tool) => tool.type === 'ledge'));
});

test('落点在 A 房间里：只挂 A 的墙，隔壁房间更近的墙角不抢', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 8, y0: 0, y1: 6 }, ctx()).tool;
  createRoom(doc, { x0: 5.5, x1: 11, y0: 5, y1: 10 }, ctx());
  // 点 (5,4.5) 在 A 里；A 最近是北墙（1.5 m），B 的西南角只有 0.71 m —— 仍应挂 A。
  const out = createLedge(doc, [5, 4.5], 'x', ctx());
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.tool.host.tool, a.id, '挂落点所在的房间，不跨到隔壁');
  assert.equal(out.tool.host.side, 'n');
});

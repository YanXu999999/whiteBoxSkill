// T2 · req1 §9.3.4：房间互切带纯函数级测试。
// 不 import leveltools.js（wallcut 不能反向依赖它）：tool / side 全部手写，side 用 frameFromBox 造。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  roomBands, roomCutBands, roomOpenings,
} from '../src/shared/wallcut.js';
import { frameFromBox } from '../src/shared/sideframe.js';

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

function sideOf(box, axis) {
  const thickness = axis === 'x' ? box[3] - box[2] : box[1] - box[0];
  return {
    axis,
    box,
    z: box[4],
    height: box[5] - box[4],
    thickness,
    frame: frameFromBox(box, axis),
  };
}

/** 与 roomSides / polyRoomSides 同口径的四面墙盒（测试只用手写的最小实现）。 */
function roomSideBoxes(tool) {
  const [x0, x1, y0, y1] = tool.footprint;
  const t = tool.wallThickness;
  const z = tool.z;
  const h = tool.wallHeight;
  return {
    s: sideOf([x0, x1, y0, y0 + t, z, z + h], 'x'),
    n: sideOf([x0, x1, y1 - t, y1, z, z + h], 'x'),
    w: sideOf([x0, x0 + t, y0 + t, y1 - t, z, z + h], 'y'),
    e: sideOf([x1 - t, x1, y0 + t, y1 - t, z, z + h], 'y'),
  };
}

const ROOM_A = {
  id: 'RA', type: 'room', footprint: [0, 6, 0, 6], z: 0, wallHeight: 3, wallThickness: 0.3,
};
const ROOM_B = {
  id: 'RB', type: 'room', footprint: [4, 10, 2, 8], z: 0, wallHeight: 3, wallThickness: 0.3,
};

test('房间带相交：A 东墙被 B 的足迹切出 1.7..5.4，世界坐标口径同步给出', () => {
  const bands = roomCutBands([ROOM_A, ROOM_B], 'RA');
  assert.deepEqual(bands.map((band) => band.toolId), ['RB']);
  const east = roomSideBoxes(ROOM_A).e;
  const openings = roomOpenings(east, bands);
  assert.equal(openings.length, 1);
  const item = openings[0];
  assert.equal(item.doorId, 'room:RB');
  near(item.a, 1.7, 1e-9, 'a');
  near(item.b, 5.4, 1e-9, 'b');
  near(item.width, 3.7, 1e-9, 'width');
  near(item.aWorld, 2, 1e-9, 'aWorld');
  near(item.bWorld, 5.7, 1e-9, 'bWorld');
});

test('polyroom 也能当互切带：polygon 与房间墙相交即切', () => {
  const polyroom = {
    id: 'PB', type: 'polyroom', polygon: [[5, 3], [9, 3], [9, 7], [5, 7]], z: 0, wallHeight: 3,
  };
  const bands = roomCutBands([ROOM_A, polyroom], 'RA');
  assert.deepEqual(bands.map((band) => band.toolId), ['PB']);
  const openings = roomOpenings(roomSideBoxes(ROOM_A).e, bands);
  assert.equal(openings.length, 1);
  near(openings[0].a, 2.7, 1e-9, 'a');   // 东墙沿 y 从 0.3 起，B 的 y 下沿 3
  near(openings[0].b, 5.4, 1e-9, 'b');
});

test('z 区间不重叠：另一个房间在头顶/脚下 → 墙保持完整（不切）', () => {
  const above = { ...ROOM_B, id: 'RB2', z: 5, wallHeight: 3 };
  const bands = roomCutBands([ROOM_A, above], 'RA');
  assert.deepEqual(roomOpenings(roomSideBoxes(ROOM_A).e, bands), []);
  const below = { ...ROOM_B, id: 'RB3', z: -3, wallHeight: 3 };
  assert.deepEqual(roomOpenings(roomSideBoxes(ROOM_A).e, roomCutBands([ROOM_A, below], 'RA')), []);
});

test('全包含：小房间完全落在大房间足迹里 → 该墙整段被吃光（a = 0、b = 墙长）', () => {
  const big = {
    id: 'RBIG', type: 'room', footprint: [-2, 8, -2, 8], z: 0, wallHeight: 3, wallThickness: 0.3,
  };
  const south = roomSideBoxes(ROOM_A).s;
  const [item] = roomOpenings(south, roomCutBands([ROOM_A, big], 'RA'));
  near(item.a, 0, 1e-9, 'a');
  near(item.b, south.frame.length, 1e-9, 'b');
  near(item.width, south.frame.length, 1e-9, 'width');
  near(item.aWorld, south.box[0], 1e-9, 'aWorld');
  near(item.bWorld, south.box[1], 1e-9, 'bWorld');
  // whole = true：由 wallParts 整段吃掉，不留 2 cm 残段。
  assert.equal(item.whole, true);
});

test('装饰墙 / 通道 / 门不进 roomCutBands：只切 room 与 polyroom', () => {
  const tools = [
    { id: 'W1', type: 'wall', line: [0, 0, 5, 0], axis: 'x', thickness: 0.3, height: 3, z: 0 },
    { id: 'C1', type: 'corridor', path: [[0, 0], [5, 0]], width: 2, wallHeight: 3, z: 0 },
    { id: 'D1', type: 'door', width: 1, height: 2, center: [1, 1], axis: 'x' },
    ROOM_B,
  ];
  assert.deepEqual(roomCutBands(tools, 'RA').map((band) => band.toolId), ['RB']);
  // 自己永远被排除（否则房间会被自己的足迹切空）。
  assert.deepEqual(roomCutBands([ROOM_A], 'RA'), []);
  assert.deepEqual(roomBands({ id: 'W1', type: 'wall', line: [0, 0, 5, 0] }), []);
});

test('roomOpenings 的 whole 语义：断到底、top = 墙高、bottom = 0，且不与门争 top', () => {
  const east = roomSideBoxes(ROOM_A).e;
  const [item] = roomOpenings(east, roomCutBands([ROOM_A, ROOM_B], 'RA'));
  assert.equal(item.whole, true);
  assert.equal(item.bottom, 0);
  near(item.top, east.height, 1e-9, 'top = 本墙墙高');
  near(item.height, east.height, 1e-9, 'height = 本墙墙高');
  assert.ok(!(item.top < east.height - 0.02), '不补过梁');
});

test('非轴对齐 side 的 roomOpenings 不带 aWorld / bWorld（交给 wallPartsObb）', () => {
  const s = Math.SQRT1_2;
  const frame = {
    origin: [0, 0, 0], u: [s, s, 0], v: [-s, s, 0], w: [0, 0, 1],
    length: 10, thickness: 0.3, height: 3,
  };
  const side = { axis: 'x', box: [0, 7.2, 0, 7.2, 0, 3], z: 0, height: 3, thickness: 0.3, frame };
  const band = { index: 0, toolId: 'RX', z0: 0, z1: 3, poly: [[4, -2], [6, -2], [6, 8], [4, 8]] };
  const [item] = roomOpenings(side, [band]);
  assert.ok(item);
  assert.equal(item.aWorld, 0);
  assert.equal(item.bWorld, 0);
  assert.equal(item.whole, true);
  assert.ok(item.b > item.a);
});

// 2026-12-12 用户拍板：门优先——互切压着挂在本墙上的门时，互切让位（这段墙保留、只按门洞开洞）。
test('门优先：互切压着本墙上的门 → 这条互切让位，不再是整段取消', () => {
  const east = roomSideBoxes(ROOM_A).e;
  const bands = roomCutBands([ROOM_A, ROOM_B], 'RA');
  const door = { a: 2.4, b: 3.8, bottom: 0, top: 2.02 };
  assert.deepEqual(roomOpenings(east, bands, { doors: [door] }), [], '压着门 → 不切');
  assert.equal(roomOpenings(east, bands).length, 1, '没传门 → 照旧整段取消');
});

test('门优先只让「压着门的那一段」：互切在墙的另一头时照旧切', () => {
  const east = roomSideBoxes(ROOM_A).e;
  const bands = roomCutBands([ROOM_A, ROOM_B], 'RA');
  // 东墙被切的区间是 1.7..5.4，门放在 5.6..6.0 之外的那一头（不重叠）
  const farDoor = { a: 0.2, b: 1.5, bottom: 0, top: 2.02 };
  const openings = roomOpenings(east, bands, { doors: [farDoor] });
  assert.equal(openings.length, 1, '门不在这段互切里 → 照旧切');
  near(openings[0].a, 1.7, 1e-9, 'a');
});

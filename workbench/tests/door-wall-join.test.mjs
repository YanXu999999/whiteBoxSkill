// 门洞衔接两间房（2026-12-12 用户拍板）：
//   ① 两间房正好贴着放：门洞**穿透另一间房的墙**（两侧留墙垛、上面留门楣），走过去不再是死墙；
//   ② 两间房压在一起（房间互切）：**有门的那面墙保留**，只按门洞开洞；重叠区里没门的部分照旧整段取消；
//   ③ 门移走 / 删掉 / 改宽、宿主墙被隐藏：打出来的洞跟着合回去或改尺寸；
//   ④ 手动放的墙（D8）与窗不参与门洞穿透。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createPolyRoom, createWall, createCorridor, createDoor, createWindow,
  materializeAll, findTool, hostSides,
  attachDoor, detachDoor, setToolField, setToolWallHidden, removeTool,
  wallKeyOf,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [-20, 40, -20, 40, 0, 12], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '门洞衔接', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, ...extra };
}

function partsOf(doc, toolId) {
  return doc.birdseye.shapes
    .filter((shape) => shape.tool === toolId)
    .map((shape) => String(shape.part || ''));
}

function partsWith(doc, toolId, prefix) {
  return partsOf(doc, toolId).filter((key) => key.startsWith(prefix));
}

/** 一个工具在某个前缀下的墙段沿「长边」的总长度（用来算门洞宽 / 墙还剩多长）。 */
function spanLength(doc, toolId, prefix, axis) {
  return doc.birdseye.shapes
    .filter((shape) => shape.tool === toolId && String(shape.part || '').startsWith(prefix))
    .reduce((sum, shape) => sum + (axis === 'x' ? shape.aabb[1] - shape.aabb[0] : shape.aabb[3] - shape.aabb[2]), 0);
}

/** A 房（南墙有门）+ B 房（贴在 A 南侧 / 或压进来一点）。 */
function twoRooms(bDepthEnd = 0) {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const b = createRoom(doc, { x0: 0, x1: 6, y0: -6, y1: bDepthEnd }, ctx());
  materializeAll(doc);
  return { doc, a, b };
}

test('贴着放：门洞穿透另一间房的北墙，两道墙都在、门洞两侧留墙垛、上面留门楣', () => {
  const { doc, a, b } = twoRooms(0);
  const door = a.door;
  const aSouth = partsWith(doc, a.tool.id, 'wall:s:');
  const bNorth = partsWith(doc, b.tool.id, 'wall:n:');
  assert.equal(aSouth.length, 3, `A 南墙应有 3 段（墙垛 / 门楣 / 墙垛），实际 ${aSouth.join(' , ')}`);
  assert.equal(bNorth.length, 3, `B 北墙应被门洞切出 3 段，实际 ${bNorth.join(' , ')}`);
  assert.ok(bNorth.includes(`wall:n:head:punch:${door.id}`), 'B 北墙上要有门洞上方的门楣');
  // 两道墙都在，不是把墙整面拿掉
  assert.ok(spanLength(doc, a.tool.id, 'wall:s:', 'x') > 4.5);
  assert.ok(spanLength(doc, b.tool.id, 'wall:n:', 'x') > 4.5);
  // 门洞宽 = 门宽：两道墙剩下的实墙长度应一致
  const aSolid = spanLength(doc, a.tool.id, 'wall:s:seg:', 'x');
  const bSolid = spanLength(doc, b.tool.id, 'wall:n:seg:', 'x');
  assert.ok(Math.abs(aSolid - bSolid) < 0.05, `门洞对齐：A 实墙 ${aSolid} / B 实墙 ${bSolid}`);
  assert.equal(partsOf(doc, door.id).length, 0, '可交互门不物化门板（洞里是空的）');
});

test('压进去：有门的墙保留（只在门处开洞），没门的那面照旧整段消失', () => {
  const { doc, a, b } = twoRooms(1);
  const aSouth = partsWith(doc, a.tool.id, 'wall:s:');
  assert.equal(aSouth.length, 3, `A 南墙（有门）应保留墙垛 + 门楣，实际 ${aSouth.join(' , ')}`);
  assert.deepEqual(partsWith(doc, b.tool.id, 'wall:n:'), [], 'B 北墙（没门）照旧整段取消');
  assert.equal(partsOf(doc, a.door.id).length, 0, '可交互门不物化门板：洞开在留下的墙里');
});

test('重叠区里那面墙没有门：照旧整段取消（互切口径不被门洞穿透带偏）', () => {
  const { doc, a, b } = twoRooms(1);
  // 门挪到 A 的东墙：南墙就没有门了
  const moved = attachDoor(doc, a.door.id, a.tool.id, 'e', 0, 0.5);
  assert.equal(moved.ok, true, moved.reason);
  materializeAll(doc);
  assert.deepEqual(partsWith(doc, a.tool.id, 'wall:s:'), [], 'A 南墙没门 → 整段取消');
  assert.deepEqual(partsWith(doc, b.tool.id, 'wall:n:'), [], 'B 北墙没门 → 整段取消');
});

test('门从墙上取下：另一间房墙上的洞合回去', () => {
  const { doc, a, b } = twoRooms(0);
  assert.equal(partsWith(doc, b.tool.id, 'wall:n:').length, 3, '一开始有洞');
  assert.equal(detachDoor(doc, a.door.id), true);
  assert.equal(partsWith(doc, b.tool.id, 'wall:n:').length, 1, '取下后 B 北墙合成一整面');
});

test('门移到别的墙：原来的洞合回去', () => {
  const { doc, a, b } = twoRooms(0);
  const moved = attachDoor(doc, a.door.id, a.tool.id, 'e', 0, 0.5);
  assert.equal(moved.ok, true, moved.reason);
  materializeAll(doc);
  assert.equal(partsWith(doc, b.tool.id, 'wall:n:').length, 1, 'B 北墙的洞合回去');
});

test('删掉门：洞合回去；宿主房间一起删也合回去', () => {
  const { doc, a, b } = twoRooms(0);
  removeTool(doc, a.door.id);
  assert.equal(partsWith(doc, b.tool.id, 'wall:n:').length, 1);

  const second = twoRooms(0);
  removeTool(second.doc, second.a.tool.id);
  assert.equal(partsWith(second.doc, second.b.tool.id, 'wall:n:').length, 1, '删房间连带删门，洞也要合回去');
});

test('宿主墙被隐藏：门跟着不物化，另一间房墙上的洞也合回去', () => {
  const { doc, a, b } = twoRooms(0);
  setToolWallHidden(doc, a.tool.id, wallKeyOf('s', 0), true);
  assert.equal(partsWith(doc, a.tool.id, 'wall:s:').length, 0, '南墙隐藏');
  assert.equal(partsOf(doc, a.door.id).length, 0, '门跟着隐藏');
  assert.equal(partsWith(doc, b.tool.id, 'wall:n:').length, 1, '洞合回去');
});

test('门改宽：洞跟着改宽', () => {
  const { doc, a, b } = twoRooms(0);
  const before = spanLength(doc, b.tool.id, 'wall:n:seg:', 'x');
  const res = setToolField(doc, a.door.id, 'width', 1.8);
  assert.equal(res.ok, true, res.reason);
  const after = spanLength(doc, b.tool.id, 'wall:n:seg:', 'x');
  assert.ok(after < before - 0.7, `门加宽后实墙应变短：${before} → ${after}`);
});

test('窗不穿透：窗只开自己那面墙，不切另一间房', () => {
  const { doc, a, b } = twoRooms(0);
  const before = partsWith(doc, b.tool.id, 'wall:n:');
  const win = createWindow(doc, [3, 6.15], 'x', ctx({ height: 1.2, width: 1.2 }));
  materializeAll(doc);
  assert.ok(win && win.ok !== false, '窗建出来了');
  assert.deepEqual(partsWith(doc, b.tool.id, 'wall:n:'), before, 'B 北墙不因窗多开洞');
});

test('手动放的墙不参与门洞穿透（D8 口径不变）', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const wall = createWall(doc, { x0: 0, x1: 6, y0: -0.3, y1: 0 }, 'x', ctx());
  assert.equal(wall.ok, true, wall.reason);
  materializeAll(doc);
  const before = partsWith(doc, wall.tool.id, 'wall:main:');
  assert.equal(before.length, 1, '手动墙一开始是一整面');
  attachDoor(doc, a.door.id, a.tool.id, 's', 0, 0.5);
  assert.deepEqual(partsWith(doc, wall.tool.id, 'wall:main:'), before, '门洞不对手动墙开洞');
});

test('自定义房间的墙也能被门洞穿透', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const poly = createPolyRoom(doc, [[0, -6], [6, -6], [6, 0], [0, 0]], ctx());
  assert.equal(poly.ok, true, poly.reason);
  materializeAll(doc);
  const walls = partsWith(doc, poly.tool.id, 'wall:in:');
  assert.ok(walls.some((key) => key.includes('punch:')), `自定义房间墙上应有门洞，实际 ${walls.join(' , ')}`);
  assert.equal(partsOf(doc, a.door.id).length, 0, '可交互门只开洞、没有门板');
});

// 2026-12-12 追加（用户）：通道侧墙也要吃门洞穿透。
test('通道侧墙：房间门正对着它 → 侧墙按同一个门洞切开（两侧留墙垛、上面留门楣）', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  // 通道中心线 y = −1、净宽 2 m：北侧墙正好贴在房间南墙外面
  const cor = createCorridor(doc, [[-4, -1, 0], [10, -1, 0]], ctx({ width: 2 }));
  assert.equal(cor.ok, true, cor.reason);
  materializeAll(doc);
  const near = partsWith(doc, cor.tool.id, 'wall:left:0:')
    .concat(partsWith(doc, cor.tool.id, 'wall:right:0:'));
  assert.ok(near.some((key) => key.includes(`punch:${a.door.id}`)), `通道侧墙应有同一个门洞，实际 ${near.join(' , ')}`);
  // 通道侧墙还在（不是被整段吃掉）
  assert.ok(near.length >= 3, `通道侧墙应切成墙垛 + 门楣，实际 ${near.join(' , ')}`);
});

test('通道上的门也穿透房间的墙（反方向同样成立）', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const cor = createCorridor(doc, [[-4, -1, 0], [10, -1, 0]], ctx({ width: 2 }));
  assert.equal(cor.ok, true, cor.reason);
  materializeAll(doc);
  const corTool = findTool(doc, cor.tool.id);
  const side = hostSides(doc, corTool).find((item) => item.side === 'left' && item.seg === 0);
  assert.ok(side, '通道要有左侧墙段');
  const doorId = nextFreeUnattachedDoor(doc);
  // t = 0.65 落在房间南墙靠东那一侧（避开房间自带的门），看清楚是「通道门」打出的洞
  const attached = attachDoor(doc, doorId, cor.tool.id, 'left', 0, 0.65);
  assert.equal(attached.ok, true, attached.reason);
  materializeAll(doc);
  const roomWalls = partsWith(doc, a.tool.id, 'wall:s:');
  assert.ok(roomWalls.some((key) => key.includes(`punch:${doorId}`)), `房间南墙应被通道门穿透，实际 ${roomWalls.join(' , ')}`);
  assert.ok(roomWalls.length >= 4, `房间南墙应被切成多段（自带门 + 通道门），实际 ${roomWalls.join(' , ')}`);
});

/** 造一扇还挂在通道侧墙上的门（不在房间上）。 */
function nextFreeUnattachedDoor(doc) {
  const door = createDoor(doc, [-2, -1], 'x', ctx({ width: 1 }));
  assert.equal(door.ok !== false, true, '自由门要能建出来');
  return door.tool.id;
}

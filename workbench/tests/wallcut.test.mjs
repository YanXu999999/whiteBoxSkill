// TASK-020：通道净宽通行带切墙（wallcut 纯函数 + 四类墙入口接入）。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CUT_EPS, END_ZONE, corridorBand, corridorBands, bandCutInterval, corridorOpenings,
  roomBands, roomCutBands, roomOpenings,
} from '../src/shared/wallcut.js';
import { frameFromBox } from '../src/shared/sideframe.js';
import {
  createRoom, createCorridor, createPolyRoom, createWall, createCylinder, createDoor,
  removeTool, moveTool, materializeAll, findTool, toolsOf,
  setCorridorPath, resizeToolToAabb, duplicateTool,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '断墙测试', version: 1 },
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

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape && shape.tool === toolId);
}

function wallPartsOf(doc, toolId) {
  return shapesOf(doc, toolId).filter((shape) => shape.kind === 'wall');
}

function signature(shapes) {
  return shapes
    .map((shape) => `${shape.part}|${shape.aabb.map((v) => v.toFixed(6)).join(',')}`)
    .sort();
}

/** 轴对齐带的俯视矩形 [x0, x1, y0, y1]。 */
function rectOfPoly(poly) {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

/** 两个轴对齐矩形（XY）的重叠面积。 */
function overlapArea(a, b) {
  const w = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[2], b[2]);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * 墙体（XY 足迹）与带的命中面积之和。
 * 任务书 §3 明确不切「自定义房间角柱 joint:*」与通道收口墙 / 端柱，默认跳过。
 */
function wallHitArea(doc, toolId, bandRect, { skipParts = ['joint:'] } = {}) {
  let area = 0;
  for (const shape of wallPartsOf(doc, toolId)) {
    if (skipParts.some((prefix) => String(shape.part).startsWith(prefix))) continue;
    area += overlapArea([shape.aabb[0], shape.aabb[1], shape.aabb[2], shape.aabb[3]], bandRect);
  }
  return area;
}

// ---------------------------------------------------------------------------
// corridorBand / corridorBands
// ---------------------------------------------------------------------------

test('corridorBand：净宽一半、横向垂直、z 区间 = 路径 z 到 z + 墙高', () => {
  const tool = {
    id: 'T2', type: 'corridor', width: 2.4, wallHeight: 3, z: 0.5,
    path: [[2, 5, 0.5], [12, 5, 0.5]],
  };
  const band = corridorBand(tool, { index: 0, a: tool.path[0], b: tool.path[1], yaw: 0 });
  assert.equal(band.index, 0);
  assert.equal(band.toolId, 'T2');
  // 沿 +x：v = (0, 1)，half = 1.2
  assert.deepEqual(band.poly.map((p) => p.map((v) => Number(v.toFixed(6)))), [
    [2, 6.2], [12, 6.2], [12, 3.8], [2, 3.8],
  ]);
  near(band.z0, 0.5, 1e-9, 'z0');
  near(band.z1, 3.5, 1e-9, 'z1');
});

test('corridorBand：坡道段 z 区间取两端 min / max + 墙高', () => {
  const tool = { id: 'T2', type: 'corridor', width: 2, wallHeight: 3, z: 0, path: [] };
  const band = corridorBand(tool, { index: 1, a: [0, 0, 1], b: [5, 0, 2.5], yaw: 0 });
  near(band.z0, 1, 1e-9, 'z0');
  near(band.z1, 5.5, 1e-9, 'z1');
});

test('corridorBand：路径点缺 z 时按 tool.z 回落', () => {
  const tool = { id: 'T2', type: 'corridor', width: 2, wallHeight: 2.5, z: 4, path: [] };
  const band = corridorBand(tool, { index: 0, a: [0, 0], b: [5, 0], yaw: 0 });
  near(band.z0, 4, 1e-9, 'z0');
  near(band.z1, 6.5, 1e-9, 'z1');
});

test('corridorBands：每段一条带、index 连续、0 长段跳过', () => {
  const tool = {
    id: 'T2', type: 'corridor', width: 2.4, wallHeight: 3, z: 0,
    path: [[2, 3], [8, 3], [8, 3], [8, 9]],
  };
  const bands = corridorBands(tool);
  assert.equal(bands.length, 2);
  assert.deepEqual(bands.map((b) => b.index), [0, 2]);
  for (const band of bands) assert.equal(band.toolId, 'T2');
});

// ---------------------------------------------------------------------------
// bandCutInterval
// ---------------------------------------------------------------------------

test('bandCutInterval：垂直墙按带的两侧切出沿 u 区间', () => {
  // 横向带：x 覆盖整条墙厚，y 只盖 3.8–6.2 → 沿 u（+y）切出 [3.8, 6.2]。
  const band = {
    index: 0, toolId: 'T2', z0: 0, z1: 3,
    poly: [[-5, 3.8], [15, 3.8], [15, 6.2], [-5, 6.2]],
  };
  const frame = {
    origin: [5, 0, 0], u: [0, 1, 0], v: [-1, 0, 0], w: [0, 0, 1],
    length: 10, thickness: 0.3, height: 3,
  };
  const cut = bandCutInterval(frame, band);
  assert.ok(cut);
  near(cut.a, 3.8, 1e-9, 'a');
  near(cut.b, 6.2, 1e-9, 'b');
});

test('bandCutInterval：z 不重叠（含 z 边界正好相接）→ null', () => {
  const frame = {
    origin: [7, 0, 0], u: [0, 1, 0], v: [-1, 0, 0], w: [0, 0, 1],
    length: 10, thickness: 0.3, height: 3,
  };
  const above = { index: 0, toolId: 'T2', z0: 3, z1: 6, poly: [[0, -5], [22, -5], [22, 10], [0, 10]] };
  assert.equal(bandCutInterval(frame, above), null, '带在墙顶之上');
  const below = { ...above, z0: -6, z1: 0 };
  assert.equal(bandCutInterval(frame, below), null, '带在墙底之下（边界相接不算重叠）');
  const hit = { ...above, z0: 2.9, z1: 6 };
  assert.ok(bandCutInterval(frame, hit), 'z 真重叠要切');
});

test('bandCutInterval：带完全在墙外 → null；带把整条墙吞掉 → [0, length]', () => {
  const frame = {
    origin: [0, 5, 0], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1],
    length: 10, thickness: 0.3, height: 3,
  };
  const far = { index: 0, toolId: 'T2', z0: 0, z1: 3, poly: [[12, 0], [14, 0], [14, 10], [12, 10]] };
  assert.equal(bandCutInterval(frame, far), null);
  const full = { index: 0, toolId: 'T2', z0: 0, z1: 3, poly: [[-2, 0], [12, 0], [12, 10], [-2, 10]] };
  const cut = bandCutInterval(frame, full);
  near(cut.a, 0, 1e-9, 'a');
  near(cut.b, 10, 1e-9, 'b');
});

test('bandCutInterval：斜墙按真实弧长返回 a / b（不被 |u_xy| 压缩）', () => {
  const pitch = (30 * Math.PI) / 180;
  const frame = {
    origin: [0, 0, 0],
    u: [Math.cos(pitch), 0, Math.sin(pitch)],
    v: [0, 1, 0],
    w: [-Math.sin(pitch), 0, Math.cos(pitch)],
    length: 10, thickness: 0.3, height: 3,
  };
  const band = { index: 0, toolId: 'T2', z0: 0, z1: 3, poly: [[4, -5], [6, -5], [6, 5], [4, 5]] };
  const cut = bandCutInterval(frame, band);
  assert.ok(cut);
  near(cut.a, 4 / Math.cos(pitch), 1e-6, 'a');
  near(cut.b, 6 / Math.cos(pitch), 1e-6, 'b');
  assert.ok(cut.a < cut.b);
});

test('bandCutInterval：退化参数（缺 frame / 缺带 / 空 poly）→ null', () => {
  assert.equal(bandCutInterval(null, null), null);
  const frame = {
    origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1],
    length: 10, thickness: 0.3, height: 3,
  };
  assert.equal(bandCutInterval(frame, null), null);
  assert.equal(bandCutInterval(frame, { z0: 0, z1: 3, poly: [[0, 0]] }), null);
});

// ---------------------------------------------------------------------------
// corridorOpenings
// ---------------------------------------------------------------------------

test('corridorOpenings：轴对齐 side 给出沿 u 的 opening + aWorld / bWorld，top = 墙高（不留过梁）', () => {
  const side = {
    axis: 'x', box: [0, 10, 2, 2.3, 0, 3], z: 0, height: 3, thickness: 0.3,
    frame: frameFromBox([0, 10, 2, 2.3, 0, 3], 'x'),
  };
  const band = { index: 0, toolId: 'T9', z0: 0, z1: 3, poly: [[3.8, 1], [6.2, 1], [6.2, 3], [3.8, 3]] };
  const openings = corridorOpenings(side, [band]);
  assert.equal(openings.length, 1);
  const item = openings[0];
  assert.equal(item.doorId, 'corridor:T9:0');
  near(item.a, 3.8, 1e-9, 'a');
  near(item.b, 6.2, 1e-9, 'b');
  near(item.width, 2.4, 1e-9, 'width');
  near(item.top, 3, 1e-9, 'top');
  near(item.height, 3, 1e-9, 'height');
  near(item.aWorld, 3.8, 1e-9, 'aWorld');
  near(item.bWorld, 6.2, 1e-9, 'bWorld');
  // 断到底：top 恰好等于墙高，wallParts 不会补 head。
  assert.ok(!(item.top < side.height - 0.02));
});

test('corridorOpenings：反向 side（u = −x）aWorld / bWorld 不镜像', () => {
  const frame = {
    origin: [12, 5, 0], u: [-1, 0, 0], v: [0, -1, 0], w: [0, 0, 1],
    length: 10, thickness: 0.3, height: 3,
  };
  const side = { axis: 'x', box: [2, 12, 4.85, 5.15, 0, 3], z: 0, height: 3, thickness: 0.3, frame };
  const band = { index: 0, toolId: 'T9', z0: 0, z1: 3, poly: [[3.8, 0], [6.2, 0], [6.2, 10], [3.8, 10]] };
  const [item] = corridorOpenings(side, [band]);
  near(item.a, 5.8, 1e-9, 'a');   // 沿 u（−x）从 x = 12 量
  near(item.b, 8.2, 1e-9, 'b');
  near(item.aWorld, 3.8, 1e-6, 'aWorld');
  near(item.bWorld, 6.2, 1e-6, 'bWorld');
});

test('corridorOpenings：非轴对齐 side 不带 aWorld / bWorld（交给 wallPartsObb）', () => {
  const s = Math.SQRT1_2;
  const frame = {
    origin: [0, 0, 0], u: [s, s, 0], v: [-s, s, 0], w: [0, 0, 1],
    length: 10, thickness: 0.3, height: 3,
  };
  const side = { axis: 'x', box: [0, 7.2, 0, 7.2, 0, 3], z: 0, height: 3, thickness: 0.3, frame };
  const band = { index: 0, toolId: 'T9', z0: 0, z1: 3, poly: [[4, -2], [6, -2], [6, 8], [4, 8]] };
  const [item] = corridorOpenings(side, [band]);
  assert.equal(item.aWorld, 0);
  assert.equal(item.bWorld, 0);
  assert.ok(item.b > item.a);
  assert.equal(item.top, 3);
});

test('corridorOpenings：空带列表 / 不相交 → 空数组', () => {
  const side = {
    axis: 'x', box: [0, 10, 2, 2.3, 0, 3], z: 0, height: 3, thickness: 0.3,
    frame: frameFromBox([0, 10, 2, 2.3, 0, 3], 'x'),
  };
  assert.deepEqual(corridorOpenings(side, []), []);
  const far = { index: 0, toolId: 'T9', z0: 0, z1: 3, poly: [[0, 8], [3, 8], [3, 9], [0, 9]] };
  assert.deepEqual(corridorOpenings(side, [far]), []);
  assert.ok(CUT_EPS > 0);
});

// ---------------------------------------------------------------------------
// 接入四类墙：自定义房间 / 通道段侧墙 / z 区间 / 自身排除 / 幂等
// ---------------------------------------------------------------------------

function polyRoomDoc() {
  const doc = blankDoc();
  const res = createPolyRoom(doc, [[2, 2], [8, 2], [8, 7], [2, 7]], ctx());
  assert.equal(res.ok, true, res.reason);
  return { doc, room: res.tool, baseline: signature(wallPartsOf(doc, res.tool.id)) };
}

test('自定义房间：通道穿墙 → 房间墙被切断、断到底不留过梁、通行带内 0 墙命中；删通道后恢复', () => {
  const { doc, room, baseline } = polyRoomDoc();
  const res = createCorridor(doc, [[5, 1.6], [5, 4]], ctx({ width: 2.4 }));
  assert.equal(res.ok, true, res.reason);
  const bandRect = rectOfPoly(corridorBands(res.tool)[0].poly);
  assert.ok(wallHitArea(doc, room.id, bandRect) < 1e-6, '通行带内不该有墙');
  assert.equal(wallPartsOf(doc, room.id).some((s) => String(s.part).includes(':head:')), false, '断口不该有过梁');
  // 南墙（内缩后 x 2.15..7.85）断成两段：2.15–3.8 与 6.2–7.85。
  const south = wallPartsOf(doc, room.id)
    .filter((s) => String(s.part).startsWith('wall:in:0:seg:'))
    .sort((a, b) => a.aabb[0] - b.aabb[0]);
  assert.equal(south.length, 2, '南墙应断成两段');
  near(south[0].aabb[1], 3.8, 1e-6, '断口左界');
  near(south[1].aabb[0], 6.2, 1e-6, '断口右界');
  // 删通道：墙恢复原样。
  removeTool(doc, res.tool.id);
  assert.deepEqual(signature(wallPartsOf(doc, room.id)), baseline);
});

test('墙被带切走一段时不留过梁：断口上下贯通（段 z 区间 = 墙 z 区间）', () => {
  const { doc, room } = polyRoomDoc();
  const res = createCorridor(doc, [[5, 1.6], [5, 4]], ctx({ width: 2.4 }));
  const south = wallPartsOf(doc, room.id).filter((s) => String(s.part).startsWith('wall:in:0:seg:'));
  for (const shape of south) {
    near(shape.aabb[4], 0, 1e-9, '墙段底');
    near(shape.aabb[5], 3, 1e-9, '墙段顶');
  }
  assert.ok(res.ok);
});

test('通道自己的墙不被自己的通行带切断；别的通道的带会切断它', () => {
  const doc = blankDoc();
  const b = createCorridor(doc, [[2, 3], [12, 3]], ctx({ width: 2.4 }));
  assert.equal(b.ok, true, b.reason);
  const own = wallPartsOf(doc, b.tool.id);
  assert.equal(own.length, 2, '每段左右各一段墙');
  assert.deepEqual(own.map((s) => s.part).sort(), ['wall:left:0:seg:0', 'wall:right:0:seg:0']);
  assert.equal(own.some((s) => String(s.part).includes(':head:')), false);
  // 通道 A 垂直穿出：B 的两段侧墙各被切开。
  const a = createCorridor(doc, [[7, 1.6], [7, 12]], ctx({ width: 2.4 }));
  assert.equal(a.ok, true, a.reason);
  const bandRect = rectOfPoly(corridorBands(a.tool)[0].poly);
  const bWalls = wallPartsOf(doc, b.tool.id);
  assert.ok(bWalls.length >= 4, `B 的段侧墙应被切断，实际 ${bWalls.length} 段`);
  assert.ok(wallHitArea(doc, b.tool.id, bandRect) < 1e-6, 'B 的墙不该留在 A 的通行带里');
  assert.equal(bWalls.some((s) => String(s.part).includes(':head:')), false, '断口不留过梁');
});

test('z 区间不重叠：通道从墙上方穿过，墙保持完整', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx()).tool;
  const baseline = signature(wallPartsOf(doc, room.id));
  const res = createCorridor(doc, [[5, 1.6], [5, 4]], ctx({ width: 2.4, z: 5 }));
  assert.equal(res.ok, true, res.reason);
  assert.deepEqual(signature(wallPartsOf(doc, room.id)), baseline, 'z 不重叠不该断墙');
});

test('回归：通道从门洞穿过时，门口保持门洞宽度 + 门楣，通道带不让位；中段穿门照旧断到底', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  const room = res.tool;
  const door = res.door;
  // 房间默认门是可交互门（不物化门板）：门洞边界 = 门中心 ± 半个门宽。
  const doorBox = [door.center[0] - door.width / 2, door.center[0] + door.width / 2];
  const southOf = () => wallPartsOf(doc, room.id).filter((s) => String(s.part).startsWith('wall:s:'));

  // 无通道：南墙 = 门洞两侧两段 + 门楣
  assert.equal(southOf().length, 3);
  assert.ok(southOf().some((s) => String(s.part) === `wall:s:head:${door.id}`), '门洞上方应有门楣');

  // req2 §9.3.4：通道入口就在南墙上（门挂在入口所在的墙上）→ 通道带让位给门
  const cor = createCorridor(doc, [[5, 1.6], [5, 4]], ctx({ width: 2.4 }));
  assert.equal(cor.ok, true, cor.reason);
  const south = southOf();
  const head = south.find((s) => String(s.part) === `wall:s:head:${door.id}`);
  assert.ok(head, '门楣仍在（通道带不让位）');
  assert.ok(head.aabb[4] > 0 && head.aabb[5] <= 3 + 1e-9);
  const segs = south.filter((s) => String(s.part).startsWith('wall:s:seg:'))
    .sort((a, b) => a.aabb[0] - b.aabb[0]);
  assert.equal(segs.length, 2, '门洞两侧两段墙');
  near(segs[0].aabb[1], doorBox[0], 1e-6, '左段止于门洞左界');
  near(segs[1].aabb[0], doorBox[1], 1e-6, '右段始于门洞右界');
  near(head.aabb[1] - head.aabb[0], doorBox[1] - doorBox[0], 1e-6, '门楣宽 = 门洞宽');
  // 通行带压在南墙上的那段，除门洞之外仍有墙（不被通道带切到底）
  const bandRect = rectOfPoly(corridorBands(cor.tool)[0].poly);
  assert.ok(wallHitArea(doc, room.id, bandRect) > 0, '通行带覆盖区除门洞外仍有墙');

  // 中段穿门：通道从房间墙中段横穿（两端都不在墙的端点区）→ 照旧断到底、门楣消失
  const doc2 = blankDoc();
  const res2 = createRoom(doc2, { x0: 2, x1: 10, y0: 2, y1: 7 }, ctx());
  const door2Box = [res2.door.center[0] - res2.door.width / 2, res2.door.center[0] + res2.door.width / 2];
  const headOf = (docRef, toolId) => wallPartsOf(docRef, toolId).find((s) => String(s.part).includes(':head:'));
  assert.ok(headOf(doc2, res2.tool.id), '中段门洞本来有过梁');
  const cross = createCorridor(doc2, [[6, -1], [6, 9]], ctx({ width: 1.2 }));
  assert.equal(cross.ok, true, cross.reason);
  assert.equal(headOf(doc2, res2.tool.id), undefined, '中段穿门照旧断到底（过梁消失）');
  const rest = wallPartsOf(doc2, res2.tool.id)
    .filter((s) => String(s.part).startsWith('wall:s:seg:'))
    .sort((a, b) => a.aabb[0] - b.aabb[0]);
  assert.equal(rest.length, 2, '南墙被切成两段');
  assert.ok(rest[1].aabb[0] - rest[0].aabb[1] > door2Box[1] - door2Box[0], '缺口比门洞宽（断到底不留过梁）');

  // D8（2026-12-10）：手动放的墙不参与通道 / 桥 / 房间的切断 —— 通道横穿也一点不动
  const doc3 = blankDoc();
  const wall = createWall(doc3, { x0: 2, x1: 14, y0: 4, y1: 4.3 }, 'x', ctx()).tool;
  const wallDoor = createDoor(doc3, [8, 4.15], 'x', ctx());
  assert.equal(wallDoor.attached, true, wallDoor.reason);
  const before = signature(shapesOf(doc3, wall.id));
  const cross2 = createCorridor(doc3, [[8, 0.5], [8, 8]], ctx({ width: 2.4 }));
  assert.equal(cross2.ok, true, cross2.reason);
  assert.deepEqual(signature(shapesOf(doc3, wall.id)), before, '手动墙逐值不变');
  assert.ok(shapesOf(doc3, wall.id).some((s) => String(s.part).includes(':head:')), '手动墙的门楣还在');
  const bandRect2 = rectOfPoly(corridorBands(cross2.tool)[0].poly);
  assert.ok(wallHitArea(doc3, wall.id, bandRect2) > 0, '通行带里仍有手动墙');
});

test('materializeAll 幂等：无通道交叉场景 shapes 逐值一致', () => {
  const doc = blankDoc();
  createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  createPolyRoom(doc, [[12, 2], [20, 2], [20, 10], [12, 10]], ctx());
  createWall(doc, { x0: 2, x1: 10, y0: 12, y1: 12.4 }, 'x', ctx());
  createCylinder(doc, { x0: 22, x1: 23, y0: 12, y1: 13 }, ctx());
  const cor = createCorridor(doc, [[2, 17], [12, 17]], ctx({ width: 2.4 }));
  assert.equal(cor.ok, true, cor.reason);
  const before = JSON.stringify(doc.birdseye.shapes);
  materializeAll(doc);
  assert.equal(JSON.stringify(doc.birdseye.shapes), before);
});

test('通道移动 / 改路径后断墙立即重算（墙随带移动）', () => {
  const { doc, room } = polyRoomDoc();
  const cor = createCorridor(doc, [[5, 1.6], [5, 4]], ctx({ width: 2.4 }));
  assert.equal(cor.ok, true, cor.reason);
  const bandRectBefore = rectOfPoly(corridorBands(cor.tool)[0].poly);
  assert.ok(wallHitArea(doc, room.id, bandRectBefore) < 1e-6);
  // 把通道整体左移 0.5 m：断口跟着走。
  moveTool(doc, cor.tool.id, [-0.5, 0, 0]);
  const bandRectAfter = rectOfPoly(corridorBands(findTool(doc, cor.tool.id))[0].poly);
  near(bandRectAfter[0], bandRectBefore[0] - 0.5, 1e-6, '带随通道平移');
  assert.ok(wallHitArea(doc, room.id, bandRectAfter) < 1e-6, '新位置同样 0 命中');
  const south = wallPartsOf(doc, room.id)
    .filter((s) => String(s.part).startsWith('wall:in:0:seg:'))
    .sort((a, b) => a.aabb[0] - b.aabb[0]);
  assert.equal(south.length, 2);
  near(south[0].aabb[1], 3.3, 1e-6, '新断口左界');
  near(south[1].aabb[0], 5.7, 1e-6, '新断口右界');
  assert.equal(toolsOf(doc).some((t) => t.type === 'corridor'), true);
});

test('改路径 / 缩放 / 复制 / 删除通道后，其它墙都立即按新通行带重算', () => {
  const { doc, room } = polyRoomDoc();
  const cor = createCorridor(doc, [[5, 1.6], [5, 4]], ctx({ width: 2.4 }));
  assert.equal(cor.ok, true, cor.reason);
  const southOf = () => wallPartsOf(doc, room.id)
    .filter((s) => String(s.part).startsWith('wall:in:0:seg:'))
    .sort((a, b) => a.aabb[0] - b.aabb[0]);

  // 改路径：通道挪到 x = 6，断口跟着走。
  assert.equal(setCorridorPath(doc, cor.tool.id, [[6, 1.6], [6, 4]], AREA).ok, true);
  const band = rectOfPoly(corridorBands(findTool(doc, cor.tool.id))[0].poly);
  near(band[0], 4.8, 1e-6, 'band x0');
  assert.ok(wallHitArea(doc, room.id, band) < 1e-6, '改路径后通行带内 0 墙');
  assert.equal(southOf().length, 2);
  near(southOf()[0].aabb[1], 4.8, 1e-6, '改路径后断口左界');
  near(southOf()[1].aabb[0], 7.2, 1e-6, '改路径后断口右界');

  // 缩放：宽度变大后仍 0 命中、且没有过梁。
  assert.equal(resizeToolToAabb(doc, cor.tool.id, [3, 9, 1.6, 4, 0, 3]).ok, true);
  const bandAfterResize = rectOfPoly(corridorBands(findTool(doc, cor.tool.id))[0].poly);
  assert.ok(wallHitArea(doc, room.id, bandAfterResize) < 1e-6, '缩放后通行带内 0 墙');
  assert.equal(wallPartsOf(doc, room.id).some((s) => String(s.part).includes(':head:')), false);

  // 复制：副本自己带一条新带，删掉原通道后墙只按副本的带断。
  const dup = duplicateTool(doc, cor.tool.id);
  assert.ok(dup && dup.tool.id);
  removeTool(doc, cor.tool.id);
  const copyBand = rectOfPoly(corridorBands(findTool(doc, dup.tool.id))[0].poly);
  assert.ok(wallHitArea(doc, room.id, copyBand) < 1e-6, '只剩副本时通行带内 0 墙');
  assert.equal(southOf().length, 1, '副本的带把南墙切到只剩左段');
});

// ---------------------------------------------------------------------------
// req1 §9.3.4：房间互切带 / 开口（纯函数级，roomcut.test.mjs 另有集成口径）
// ---------------------------------------------------------------------------

test('roomBands：room 取足迹四角、z0 / z1 = z / z + wallHeight', () => {
  const tool = {
    id: 'R1', type: 'room', footprint: [1, 5, 2, 8], z: 0.5, wallHeight: 3, wallThickness: 0.3,
  };
  const bands = roomBands(tool);
  assert.equal(bands.length, 1);
  assert.equal(bands[0].index, 0);
  assert.equal(bands[0].toolId, 'R1');
  assert.deepEqual(bands[0].poly, [[1, 2], [5, 2], [5, 8], [1, 8]]);
  near(bands[0].z0, 0.5, 1e-9, 'z0');
  near(bands[0].z1, 3.5, 1e-9, 'z1');
});

test('roomBands：polyroom 原样深拷贝 polygon；点数不足 / 未知 type → []', () => {
  const polygon = [[0, 0], [4, 0], [4, 3], [2, 5], [0, 3]];
  const tool = { id: 'P1', type: 'polyroom', polygon, z: 1, wallHeight: 2.5 };
  const [band] = roomBands(tool);
  assert.deepEqual(band.poly, polygon);
  assert.notEqual(band.poly, polygon, 'poly 不能是原数组引用');
  assert.notEqual(band.poly[0], polygon[0], '顶点也要深拷贝');
  near(band.z0, 1, 1e-9, 'z0');
  near(band.z1, 3.5, 1e-9, 'z1');
  assert.deepEqual(roomBands({ id: 'P2', type: 'polyroom', polygon: [[0, 0], [1, 1]], z: 0, wallHeight: 3 }), []);
  assert.deepEqual(roomBands({ id: 'W1', type: 'wall', line: [0, 0, 5, 0] }), []);
  assert.deepEqual(roomBands(null), []);
});

test('roomCutBands：排除自己、只收 room / polyroom（通道 / 墙 / 门被忽略）', () => {
  const tools = [
    { id: 'R1', type: 'room', footprint: [0, 4, 0, 4], z: 0, wallHeight: 3 },
    { id: 'R2', type: 'room', footprint: [2, 6, 2, 6], z: 0, wallHeight: 3 },
    { id: 'P1', type: 'polyroom', polygon: [[10, 0], [14, 0], [14, 4], [10, 4]], z: 0, wallHeight: 3 },
    { id: 'C1', type: 'corridor', path: [[0, 0], [5, 0]], width: 2, wallHeight: 3, z: 0 },
    { id: 'W1', type: 'wall', line: [0, 0, 5, 0], axis: 'x', thickness: 0.3, height: 3, z: 0 },
    { id: 'D1', type: 'door', width: 1, height: 2, center: [1, 1], axis: 'x' },
  ];
  assert.deepEqual(roomCutBands(tools, 'R1').map((band) => band.toolId), ['R2', 'P1']);
  assert.deepEqual(roomCutBands(tools, 'P1').map((band) => band.toolId), ['R1', 'R2']);
  assert.deepEqual(roomCutBands([], 'R1'), []);
  assert.deepEqual(roomCutBands(null, 'R1'), []);
});

test('roomOpenings：轴对齐 side 给 aWorld / bWorld、top = 墙高、whole = true', () => {
  const side = {
    axis: 'x', box: [0, 10, 2, 2.3, 0, 3], z: 0, height: 3, thickness: 0.3,
    frame: frameFromBox([0, 10, 2, 2.3, 0, 3], 'x'),
  };
  const band = { index: 0, toolId: 'R9', z0: 0, z1: 3, poly: [[3.8, 1], [6.2, 1], [6.2, 3], [3.8, 3]] };
  const openings = roomOpenings(side, [band]);
  assert.equal(openings.length, 1);
  const item = openings[0];
  assert.equal(item.doorId, 'room:R9');
  assert.equal(item.bottom, 0);
  near(item.a, 3.8, 1e-9, 'a');
  near(item.b, 6.2, 1e-9, 'b');
  near(item.width, 2.4, 1e-9, 'width');
  near(item.top, 3, 1e-9, 'top');
  near(item.height, 3, 1e-9, 'height');
  near(item.aWorld, 3.8, 1e-9, 'aWorld');
  near(item.bWorld, 6.2, 1e-9, 'bWorld');
  // req1：断到底、整段吃掉（wallParts 见 whole 直接返回空，不留 2 cm 残段）。
  assert.equal(item.whole, true);
  assert.ok(!(item.top < side.height - 0.02));
});

test('roomOpenings：z 不重叠 → 空；俯视不相交 → 空', () => {
  const side = {
    axis: 'x', box: [0, 10, 2, 2.3, 0, 3], z: 0, height: 3, thickness: 0.3,
    frame: frameFromBox([0, 10, 2, 2.3, 0, 3], 'x'),
  };
  const above = { index: 0, toolId: 'R9', z0: 3, z1: 6, poly: [[0, -5], [22, -5], [22, 10], [0, 10]] };
  assert.deepEqual(roomOpenings(side, [above]), []);
  const far = { index: 0, toolId: 'R9', z0: 0, z1: 3, poly: [[12, 8], [14, 8], [14, 12], [12, 12]] };
  assert.deepEqual(roomOpenings(side, [far]), []);
  assert.deepEqual(roomOpenings(side, []), []);
});

// ---------------------------------------------------------------------------
// req2 §9.3.4：通道端点区 + 端点遇门让位
// ---------------------------------------------------------------------------

/** 与 x 轴垂直的墙 side（沿 y 走、厚 0.3、z 0..3），心在 x。 */
function corridorSideAt(x) {
  const thickness = 0.3;
  const box = [x - thickness / 2, x + thickness / 2, -5, 5, 0, 3];
  return { axis: 'y', box, z: 0, height: 3, thickness, frame: frameFromBox(box, 'y') };
}

const REQ2_CORRIDOR = {
  id: 'T2', type: 'corridor', width: 2.4, wallHeight: 3, z: 0,
  path: [[0, 0], [10, 0]],
};

test('corridorBands：3 点 L 形只有首段 start / 末段 end；矩形 = 端点 ±END_ZONE、横向净宽', () => {
  assert.equal(END_ZONE, 0.6);
  const tool = {
    id: 'T2', type: 'corridor', width: 2.4, wallHeight: 3, z: 0,
    path: [[0, 0], [10, 0], [10, 10]],
  };
  const bands = corridorBands(tool);
  assert.equal(bands.length, 2);
  assert.ok(bands[0].endZones.start, '首段有入口区');
  assert.equal(bands[0].endZones.end, null, '首段没有出口区');
  assert.equal(bands[1].endZones.start, null, '末段没有入口区');
  assert.ok(bands[1].endZones.end, '末段有出口区');
  const startRect = rectOfPoly(bands[0].endZones.start);
  near(startRect[0], 0, 1e-9, '入口区 x0');
  near(startRect[1], END_ZONE, 1e-9, '入口区 x1');
  near(startRect[2], -1.2, 1e-9, '入口区 y0');
  near(startRect[3], 1.2, 1e-9, '入口区 y1');
  const endRect = rectOfPoly(bands[1].endZones.end);
  near(endRect[0], 10 - 1.2, 1e-9, '出口区 x0');
  near(endRect[1], 10 + 1.2, 1e-9, '出口区 x1');
  near(endRect[2], 10 - END_ZONE, 1e-9, '出口区 y0');
  near(endRect[3], 10, 1e-9, '出口区 y1');
  // corridorBand 直接调用不带 endZones（签名与返回字段保持原样）。
  const direct = corridorBand(tool, { index: 0, a: tool.path[0], b: tool.path[1], yaw: 0 });
  assert.equal(direct.endZones, undefined);
});

test('req2：端点段 + 门重叠 → 该墙不被通道切（让位给门）', () => {
  const bands = corridorBands(REQ2_CORRIDOR);
  const side = corridorSideAt(0);
  // 门挂在通道入口所在的墙上：沿 u（y）的 3.8..6.2 与 cut 完全重叠。
  const openings = corridorOpenings(side, bands, { doors: [{ a: 4.55, b: 5.45 }] });
  assert.deepEqual(openings, []);
});

test('req2：端点段 + 无门重叠 → 照旧切（门在别处也不影响）', () => {
  const bands = corridorBands(REQ2_CORRIDOR);
  const side = corridorSideAt(0);
  const noDoor = corridorOpenings(side, bands);
  assert.equal(noDoor.length, 1);
  assert.equal(noDoor[0].doorId, 'corridor:T2:0');
  near(noDoor[0].a, 3.8, 1e-9, 'a');
  near(noDoor[0].b, 6.2, 1e-9, 'b');
  near(noDoor[0].top, 3, 1e-9, 'top');
  // 门不在本 cut 的沿墙区间里 → 不让位。
  const elsewhere = corridorOpenings(side, bands, { doors: [{ a: 0.5, b: 1.5 }] });
  assert.equal(elsewhere.length, 1);
});

test('req2：中段（cut 落在端点区外）+ 门重叠 → 照旧切，中段不保护', () => {
  const bands = corridorBands(REQ2_CORRIDOR);
  const side = corridorSideAt(5);
  assert.equal(bands[0].endZones.start !== null, true);
  const openings = corridorOpenings(side, bands, { doors: [{ a: 4.55, b: 5.45 }] });
  assert.equal(openings.length, 1);
  near(openings[0].a, 3.8, 1e-9, 'a');
  near(openings[0].b, 6.2, 1e-9, 'b');
});

// ---------------------------------------------------------------------------
// bandCutInterval：inter 字段（只增字段，a / b 逐值不变）
// ---------------------------------------------------------------------------

test('bandCutInterval：inter 给出裁剪后的多边形顶点，a / b 与改动前逐值一致', () => {
  const band = {
    index: 0, toolId: 'T2', z0: 0, z1: 3,
    poly: [[-5, 3.8], [15, 3.8], [15, 6.2], [-5, 6.2]],
  };
  const frame = {
    origin: [5, 0, 0], u: [0, 1, 0], v: [-1, 0, 0], w: [0, 0, 1],
    length: 10, thickness: 0.3, height: 3,
  };
  const cut = bandCutInterval(frame, band);
  near(cut.a, 3.8, 1e-9, 'a');
  near(cut.b, 6.2, 1e-9, 'b');
  assert.ok(Array.isArray(cut.inter));
  assert.ok(cut.inter.length >= 3, `inter 至少 3 点，实际 ${cut.inter.length}`);
  const xs = cut.inter.map((p) => p[0]);
  const ys = cut.inter.map((p) => p[1]);
  near(Math.min(...xs), 4.85, 1e-9, 'inter x0');
  near(Math.max(...xs), 5.15, 1e-9, 'inter x1');
  near(Math.min(...ys), 3.8, 1e-9, 'inter y0');
  near(Math.max(...ys), 6.2, 1e-9, 'inter y1');
});

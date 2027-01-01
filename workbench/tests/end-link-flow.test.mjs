// 端点联通的「接线」回归：房间 / 平台改参数时，通道 / 桥的端点真的跟着走。
// 这里不跑 Electron，只把 leveltools 的编辑函数与 end-link 的 follow 串起来（与 main.js 的 commitEdit 同一顺序）。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createPlatform, createCorridor, createBridge, findTool,
  moveTool, resizeToolToAabb, setToolField, removeTool, toolUnion,
} from '../src/shared/leveltools.js';
import { followSpanEnds } from '../src/shared/end-link.js';

const AREA = { id: 'A1', aabb: [0, 40, 0, 20, 0, 30], name: '联通测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'EL2', name: '端点联通接线', version: 1 },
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

/** 房间 [2,8]×[2,8] + 通道从东墙外 0.2 m 走到 x=20。 */
function roomCorridorDoc(roomZ = 0) {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 8 }, ctx({ z: roomZ }));
  assert.equal(room.ok, true);
  const corridor = createCorridor(doc, [[8.2, 5, roomZ], [20, 5, roomZ]], ctx({ z: roomZ }));
  assert.equal(corridor.ok, true);
  return { doc, roomId: room.tool.id, corridorId: corridor.tool.id };
}

function pathOf(doc, id) {
  return findTool(doc, id).path;
}

test('改房间地面高度：通道起点跟着到新高度（与 commitEdit 同顺序）', () => {
  const { doc, roomId, corridorId } = roomCorridorDoc(0);
  followSpanEnds(doc, { bands: [] });
  const corridor = findTool(doc, corridorId);
  assert.equal(corridor.endAnchor[0].tool, roomId, '贴着房间那一端联上了');
  assert.equal(corridor.endAnchor[1], null, '另一端在空地上不联');

  assert.equal(setToolField(doc, roomId, 'z', 3).ok, true);
  followSpanEnds(doc, { bands: [] });
  assert.equal(pathOf(doc, corridorId)[0][2], 3);
  // 平面不动
  assert.deepEqual(pathOf(doc, corridorId)[0].slice(0, 2), [8.2, 5]);
  // 幂等
  const once = JSON.stringify(doc);
  followSpanEnds(doc, { bands: [] });
  assert.equal(JSON.stringify(doc), once);
});

test('平移房间：通道起点跟着挪（x / y 一起）', () => {
  const { doc, roomId, corridorId } = roomCorridorDoc(0);
  followSpanEnds(doc, { bands: [] });
  assert.equal(moveTool(doc, roomId, [2, 1, 0]), true);
  followSpanEnds(doc, { bands: [] });
  assert.deepEqual(pathOf(doc, corridorId)[0].slice(0, 2), [10.2, 6]);
});

test('放大房间：通道起点按它在房间里的相对位置外移', () => {
  const { doc, roomId, corridorId } = roomCorridorDoc(0);
  followSpanEnds(doc, { bands: [] });
  const box = toolUnion(doc, roomId);
  assert.ok(box);
  // 往西长 2 m（x0 2 → 0）：房间中心 5 → 4、宽度 6 → 8；u 不变 → 端点按比例外移 0.067 m
  assert.equal(resizeToolToAabb(doc, roomId, [0, box[1], box[2], box[3], box[4], box[5]]).ok, true);
  followSpanEnds(doc, { bands: [] });
  assert.equal(findTool(doc, roomId).width, 8);
  const start = pathOf(doc, corridorId)[0];
  // u = (8.2 - 5) / 6 + 0.5 = 1.03333 → 新 x = 4 + (1.03333 - 0.5) × 8 = 8.2667
  assert.ok(Math.abs(start[0] - 8.2667) < 1e-3, `端点按比例跟：实际 ${start[0]}`);
});

test('删掉房间：锚自动清掉，通道端点留在原处', () => {
  const { doc, roomId, corridorId } = roomCorridorDoc(0);
  followSpanEnds(doc, { bands: [] });
  assert.equal(removeTool(doc, roomId).ok, true);
  followSpanEnds(doc, { bands: [] });
  assert.equal('endAnchor' in findTool(doc, corridorId), false);
  assert.deepEqual(pathOf(doc, corridorId)[0].slice(0, 2), [8.2, 5]);
});

test('桥：两端压在两块平台上，各自升降都跟着', () => {
  const doc = blankDoc();
  const p1 = createPlatform(doc, { x0: 2, x1: 8, y0: 2, y1: 8 }, ctx({ z: 0 }));
  const p2 = createPlatform(doc, { x0: 14, x1: 20, y0: 2, y1: 8 }, ctx({ z: 0 }));
  assert.equal(p1.ok, true);
  assert.equal(p2.ok, true);
  const bridge = createBridge(doc, [[8, 5, 0], [14, 5, 0]], ctx({ z: 0 }));
  assert.equal(bridge.ok, true);
  followSpanEnds(doc, { bands: [] });
  const tool = findTool(doc, bridge.tool.id);
  assert.equal(tool.endAnchor[0].tool, p1.tool.id);
  assert.equal(tool.endAnchor[1].tool, p2.tool.id);

  assert.equal(setToolField(doc, p2.tool.id, 'z', 2).ok, true);
  followSpanEnds(doc, { bands: [] });
  assert.equal(tool.path[1][2], 2);
  assert.equal(tool.path[0][2], 0);

  // 两端都联、高差 2 m、跨 6 m → 18.4°，在 44° 以内，不会被夹
  assert.ok(Math.abs(tool.path[1][2] - tool.path[0][2] - 2) < 1e-6);
});

test('抬高整条通道：端点解开，不被房间拉回去', () => {
  const { doc, roomId, corridorId } = roomCorridorDoc(0);
  followSpanEnds(doc, { bands: [] });
  const corridor = findTool(doc, corridorId);
  assert.ok(corridor.endAnchor[0]);
  // 抬高 1 m：moveTool 里先清锚，随后 follow 看到「端点高度不在地面上」不再补
  assert.equal(setToolField(doc, corridorId, 'z', 1).ok, true);
  followSpanEnds(doc, { bands: [] });
  assert.equal('endAnchor' in corridor, false);
  assert.ok(Math.abs(corridor.path[0][2] - 1) < 1e-6, `端点应停在 1 m，实际 ${corridor.path[0][2]}`);

  // 房间再升高也不动
  assert.equal(setToolField(doc, roomId, 'z', 5).ok, true);
  followSpanEnds(doc, { bands: [] });
  assert.ok(Math.abs(corridor.path[0][2] - 1) < 1e-6);
});

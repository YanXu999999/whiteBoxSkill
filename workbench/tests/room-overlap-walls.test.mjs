// 房间重叠：重合的墙只留一面（2026-12-12 用户口径）。
// 现场问题：两间房西侧重叠时，南北两侧的墙在接缝处各被切掉一段——两间房各自的墙都进了
// 「重叠区」于是双双被取消，接缝上出现一个缺口。现在的口径：**同一条线上重合的两面墙只留一面**
// （先建的那间房留、后建的那间让位），横穿接缝的墙因此是连续的；朝向彼此、并不重合的两面墙
// 照旧整段取消（这样两间房才连通）。
import test from 'node:test';
import assert from 'node:assert/strict';

import { createRoom, materializeAll, findTool, attachDoor } from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [-30, 40, -20, 30, 0, 12], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '重叠之墙', version: 1 },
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

function wallShapes(doc, toolId, prefix) {
  return doc.birdseye.shapes
    .filter((shape) => shape.tool === toolId && String(shape.part || '').startsWith(prefix));
}

function partsOf(doc, toolId, prefix) {
  return wallShapes(doc, toolId, prefix).map((shape) => String(shape.part));
}

/** 一段墙沿世界轴的实墙区间（x 或 y），用来判「接缝上有没有缺口」。 */
function spans(doc, toolId, prefix, axisIndex) {
  return wallShapes(doc, toolId, prefix)
    .map((shape) => [shape.aabb[axisIndex], shape.aabb[axisIndex + 1]])
    .sort((a, b) => a[0] - b[0]);
}

test('西侧重叠：南北两侧的墙在接缝处连续（重合的两面只留一面，不留缺口）', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const b = createRoom(doc, { x0: -6, x1: 1, y0: 0, y1: 6 }, ctx());
  materializeAll(doc);

  // 北墙：先建的 A 留整段（0..6），后建的 B 让出重叠那 1 m（-6..0）→ 合起来 -6..6 没有缺口
  const aNorth = spans(doc, a.tool.id, 'wall:n:', 0);
  const bNorth = spans(doc, b.tool.id, 'wall:n:', 0);
  assert.equal(aNorth.length, 1, `A 北墙应是一整段，实际 ${JSON.stringify(aNorth)}`);
  assert.equal(aNorth[0][0], 0);
  assert.ok(Math.abs(aNorth[0][1] - 6) < 0.01, `A 北墙应到 6，实际 ${aNorth[0][1]}`);
  assert.equal(bNorth.length, 1, `B 北墙应是一整段（让出重叠段），实际 ${JSON.stringify(bNorth)}`);
  assert.ok(Math.abs(bNorth[0][0] + 6) < 0.01, `B 北墙应从 −6 起，实际 ${bNorth[0][0]}`);
  assert.ok(Math.abs(bNorth[0][1] - 0) < 0.01, `B 北墙应止于 0（接缝），实际 ${bNorth[0][1]}`);

  // 南墙同理（南墙被自带的门切成几段，只看「覆盖到哪」）
  const cover = (list) => [Math.min(...list.map((s) => s[0])), Math.max(...list.map((s) => s[1]))];
  const aSouth = cover(spans(doc, a.tool.id, 'wall:s:', 0));
  const bSouth = cover(spans(doc, b.tool.id, 'wall:s:', 0));
  assert.ok(aSouth[0] <= 0.01 && aSouth[1] >= 5.99, `A 南墙应到接缝，实际 ${JSON.stringify(aSouth)}`);
  assert.ok(bSouth[0] <= -5.99 && bSouth[1] >= -0.01, `B 南墙应到接缝，实际 ${JSON.stringify(bSouth)}`);
});

test('西侧重叠：朝向彼此的两面墙（东墙 / 西墙）照旧整段取消，两间房是通的', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const b = createRoom(doc, { x0: -6, x1: 1, y0: 0, y1: 6 }, ctx());
  materializeAll(doc);
  assert.deepEqual(partsOf(doc, a.tool.id, 'wall:w:'), [], 'A 的西墙（伸进 B 里）整段取消');
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:e:'), [], 'B 的东墙（伸进 A 里）整段取消');
});

test('两面墙完全重合：只剩一套墙，不会两面一起消失', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const b = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  materializeAll(doc);
  const wallCount = (id) => doc.birdseye.shapes
    .filter((shape) => shape.tool === id && shape.kind === 'wall')
    .length;
  assert.ok(wallCount(a.tool.id) >= 4, `先建的房间保留四面墙，实际 ${wallCount(a.tool.id)}`);
  // 后建的房间让位：只剩「自带门那一面」（门优先，门洞不能悬空），东西北三面墙全让出去
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:n:'), [], '北墙让位');
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:e:'), [], '东墙让位');
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:w:'), [], '西墙让位');
  assert.ok(partsOf(doc, b.tool.id, 'wall:s:').length > 0, '南墙有门 → 门优先保留');
});

test('重合的墙上挂了门：门优先，两面墙都留（各开一个门洞）', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const b = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  materializeAll(doc);
  // 给后建那间房的南墙也挂一扇门（重合在同一条线上，两扇门叠在一起）
  const res = attachDoor(doc, b.door.id, b.tool.id, 's', 0, 0.5);
  assert.equal(res.ok, true, res.reason);
  materializeAll(doc);
  assert.ok(partsOf(doc, a.tool.id, 'wall:s:').length > 0, 'A 南墙还在');
  assert.ok(partsOf(doc, b.tool.id, 'wall:s:').length > 0, 'B 南墙也还在（有门 → 不让位）');
  assert.ok(findTool(doc, a.door.id) && findTool(doc, b.door.id), '两扇可交互门都还在（不物化门板）');
});

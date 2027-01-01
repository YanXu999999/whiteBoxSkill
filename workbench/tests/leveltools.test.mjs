// 逐区白盒新工具：房间 / 折线通道 / 门 / 圆柱 / 墙，断墙与合墙。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createCorridor, createPolyRoom, createWall, createDoor, createCylinder,
  normalizePolyRoomPath, polyRoomSides, polyRoomFloorParts, setPolyRoomPath, toolSummary,
  attachDoor, detachDoor, moveDoorTo, removeTool, duplicateTool,
  materializeTool, resizeToolToAabb, setToolField, setCorridorPath, moveTool,
  findTool, toolsOf, doorsOn, hostedTools, hostSides, toolUnion, sameSizeAabb, MECH_DOOR_TYPE,
  corridorSegments, corridorFloorBands, normalizeCorridorPath, metricsDoor,
  toolGroup, toolIdFromGroup,
  sideFromBox, sideFromFrame, openingOfDoor, wallParts, doorPanelPart,
} from '../src/shared/leveltools.js';
import { buildModel } from '../src/shared/model.js';
import { obbAabb } from '../src/shared/obb.js';
import { framePoint } from '../src/shared/sideframe.js';

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '工具测试', version: 1 },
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

function overlaps(a, b) {
  return a[0] < b[1] - 1e-6 && b[0] < a[1] - 1e-6
    && a[2] < b[3] - 1e-6 && b[2] < a[3] - 1e-6
    && a[4] < b[5] - 1e-6 && b[4] < a[5] - 1e-6;
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId);
}

test('房间：地面 + 四面墙 + 一扇可交互门；墙上开洞（不物化门板）+ 洞的位置一处机关落点', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  assert.equal(room.type, 'room');
  assert.equal(toolsOf(doc).length, 2, '房间 + 一扇可交互门');
  const roomShapes = shapesOf(doc, room.id);
  assert.equal(roomShapes.filter((shape) => shape.kind === 'floor').length, 1);
  const walls = roomShapes.filter((shape) => shape.kind === 'wall');
  assert.equal(walls.length, 6, '南墙断成两段 + 门楣，另外三面整墙');
  const door = res.door;
  assert.equal(door.type, MECH_DOOR_TYPE, '新房间默认门是可交互门，不是装饰门');
  assert.equal(shapesOf(doc, door.id).length, 0, '可交互门不物化门板（洞里是空的）');
  // 南墙两段的缺口 = 门洞：宽度 = door.width，顶部 = z + door.height（过梁留白）。
  const south = walls.filter((shape) => String(shape.part).startsWith('wall:s:seg:')).sort((a, b) => a.aabb[0] - b.aabb[0]);
  assert.equal(south.length, 2);
  assert.ok(Math.abs((south[1].aabb[0] - south[0].aabb[1]) - door.width) < 1e-6, '墙上的洞 = 门宽');
  const head = walls.find((shape) => String(shape.part).startsWith('wall:s:head:'));
  assert.ok(head);
  assert.equal(head.part, `wall:s:head:${door.id}`, '过梁挂在门的洞口上');
  assert.ok(Math.abs(head.aabb[4] - (door.z + door.height)) < 1e-6, '过梁底 = 洞口顶 = z + 门高');
  // 洞的位置有一处机关落点，绑到「机关_门01」的机关设计卡（没有就自动补登记）。
  const placements = (doc.prototypes && doc.prototypes.placements) || [];
  assert.equal(placements.length, 1);
  const placement = placements[0];
  assert.equal(placement.initialState, 'closed', '落点初始状态 = 门01 默认 closed');
  assert.equal(placement.params.doorWidth, Math.round(door.width * 100), 'params 用厘米');
  assert.equal(placement.params.doorHeight, Math.round(door.height * 100));
  assert.equal(placement.doorToolId, door.id, '落点 ↔ 门 双向关联');
  assert.equal(door.placementId, placement.id);
  const need = doc.prototypes.needs.find((n) => n.id === placement.needId);
  assert.ok(need && need.name === '机关_门01', '落点绑的是机关_门01 那张设计卡');
  // 所有构件都在区域内。
  for (const shape of doc.birdseye.shapes) {
    assert.ok(shape.aabb[0] >= AREA.aabb[0] - 1e-6 && shape.aabb[1] <= AREA.aabb[1] + 1e-6);
    assert.ok(shape.aabb[2] >= AREA.aabb[2] - 1e-6 && shape.aabb[3] <= AREA.aabb[3] + 1e-6);
  }
});

test('房间：门可以沿墙滑、拖离后墙恢复整段、再拖回重新断开', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  const room = res.tool;
  const door = res.door;
  const countWalls = () => shapesOf(doc, room.id).filter((shape) => shape.kind === 'wall').length;
  assert.equal(countWalls(), 6);
  // 沿南墙往右滑 1 m：仍然 6 段（南墙两段 + 门楣 + 三面墙）
  moveDoorTo(doc, door.id, [6.5, 2.15]);
  assert.equal(door.host.tool, room.id);
  assert.equal(countWalls(), 6);
  // 洞跟着门走：门中心往右挪了（可交互门没有门板构件，改看门洞位置）。
  assert.ok(door.center[0] > 4.5, '门（和墙上的洞）往右滑了');
  // 拖离南墙 3 m：门脱落，南墙恢复一段（总墙数 4）
  moveDoorTo(doc, door.id, [6.5, 5.5]);
  assert.equal(door.host, null);
  assert.equal(countWalls(), 4);
  // 再拖回南墙：重新断开
  moveDoorTo(doc, door.id, [5.0, 2.15]);
  assert.ok(door.host);
  assert.equal(countWalls(), 6);
});

test('装饰墙：门放上去断成两段 + 门楣；挪走恢复一段', () => {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 3, x1: 9, y0: 4, y1: 4.4 }, 'x', ctx());
  assert.equal(wall.ok, true, wall.reason);
  assert.equal(shapesOf(doc, wall.tool.id).length, 1);
  const door = createDoor(doc, [6, 4.2], 'x', ctx());
  assert.equal(door.ok, true, door.reason);
  assert.equal(door.attached, true, '落在墙上应自动吸附');
  assert.equal(door.tool.host.tool, wall.tool.id);
  const wallShapes = shapesOf(doc, wall.tool.id);
  assert.equal(wallShapes.filter((shape) => shape.kind === 'wall').length, 3, '两段墙 + 门楣');
  const doorShape = shapesOf(doc, door.tool.id)[0];
  for (const shape of wallShapes) assert.equal(overlaps(shape.aabb, doorShape.aabb), false);
  // 拖离墙 → 墙恢复一段，门保持
  moveDoorTo(doc, door.tool.id, [6, 7]);
  assert.equal(door.tool.host, null);
  assert.equal(shapesOf(doc, wall.tool.id).length, 1);
  assert.equal(shapesOf(doc, door.tool.id).length, 1);
});

test('通道（直线）：地面 + 两侧墙；墙高参数；地面不重叠', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: 2.4, wallHeight: 2.6 }));
  assert.equal(res.ok, true, res.reason);
  const corridor = res.tool;
  assert.equal(corridor.wallHeight, 2.6);
  const shapes = shapesOf(doc, corridor.id);
  assert.equal(shapes.filter((shape) => shape.kind === 'floor').length, 1);
  const walls = shapes.filter((shape) => shape.kind === 'wall');
  assert.equal(walls.length, 2, '两侧墙');
  for (const wall of walls) {
    assert.ok(Math.abs((wall.aabb[5] - wall.aabb[4]) - 2.6) < 1e-6, '墙高按参数');
  }
  // 地面在两侧墙下面，不越出区域。
  const floor = shapes.find((shape) => shape.kind === 'floor');
  assert.ok(floor.aabb[2] < walls[0].aabb[2]);
  assert.ok(floor.aabb[3] >= walls[0].aabb[3] - 1e-6);
});

test('通道（L 形）：每段一整块地面 + 转角外带补块；段墙按斜接点收口', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 3], [10, 3], [10, 12]], ctx({ width: 2.4 }));
  assert.equal(res.ok, true, res.reason);
  const corridor = res.tool;
  assert.equal(corridor.path.length, 3);
  const shapes = shapesOf(doc, corridor.id);
  const floors = shapes.filter((shape) => shape.kind === 'floor');
  // 两段整块 + 一块进入段外带补块（不再按网格拆成多块相邻矩形，也没有方形平台）
  assert.equal(floors.length, 3, `L 形地面应为 2 段 + 1 补块，实际 ${floors.length}`);
  assert.equal(floors.filter((shape) => String(shape.part).startsWith('floor:seg:')).length, 2);
  for (const shape of floors.filter((item) => String(item.part).startsWith('floor:seg:'))) {
    assert.ok(shape.obb, '段地面带 obb');
  }
  const patch = floors.find((shape) => String(shape.part) === 'floor:corner:1');
  assert.ok(patch, '转角要有地面补块');
  assert.ok(patch.obb, '补块带 obb');
  // 90°：补块 = 段 0 外带再延伸 o·tan45 = 1.5，宽 W = 3。
  assert.ok(Math.abs((patch.aabb[1] - patch.aabb[0]) - 1.5) < 1e-6, '补块沿进入段延伸 Δ');
  assert.ok(Math.abs((patch.aabb[3] - patch.aabb[2]) - 3.0) < 1e-6, '补块横向 = 外宽 W');
  assert.ok(Math.abs(patch.aabb[5] - 0.02) < 1e-6, '补块顶面 = 点 z + CORNER_LIFT');
  // 转角不再有平台四边墙：宿主 side 只有 left / right。
  const sides = hostSides(doc, corridor).map((side) => side.side);
  assert.deepEqual(sides.sort(), ['left', 'left', 'right', 'right'], '只有两段 × 两侧的段墙');
  const walls = shapes.filter((shape) => shape.kind === 'wall');
  assert.equal(walls.length, 4, '两段 × 两侧，无平台边墙');
  assert.equal(shapes.some((shape) => String(shape.part).startsWith('wall:corner:')), false);
});

test('通道：改墙高 / 净宽 / 路径后重算；太短的折线段会被拒绝', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: 2.4 }));
  const id = res.tool.id;
  assert.equal(setToolField(doc, id, 'wallHeight', 2.2).ok, true);
  assert.equal(findTool(doc, id).wallHeight, 2.2);
  for (const wall of shapesOf(doc, id).filter((shape) => shape.kind === 'wall')) {
    assert.ok(Math.abs((wall.aabb[5] - wall.aabb[4]) - 2.2) < 1e-6);
  }
  assert.equal(setToolField(doc, id, 'width', 3.2).ok, true);
  assert.equal(findTool(doc, id).width, 3.2);
  // 路径改成斜线：规范化时按主方向转成水平，仍可接受；太短的段拒绝。
  const bad = setCorridorPath(doc, id, [[2, 5], [2.3, 5.1]], AREA);
  assert.equal(bad.ok, false);
});

test('移动房间：挂在房间墙上的门跟着房间走', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  const room = res.tool;
  const door = res.door;
  const before = door.center.slice();
  const placement = doc.prototypes.placements[0];
  const beforePos = placement.pos.slice();
  moveTool(doc, room.id, [2, 1, 0]);
  assert.ok(Math.abs((door.center[0] - before[0]) - 2) < 1e-6);
  assert.ok(Math.abs((door.center[1] - before[1]) - 1) < 1e-6);
  assert.equal(door.host.tool, room.id);
  // 可交互门的机关落点跟着房间（= 墙上的洞）走。
  assert.ok(Math.abs((placement.pos[0] - beforePos[0]) - 2) < 1e-6);
  assert.ok(Math.abs((placement.pos[1] - beforePos[1]) - 1) < 1e-6);
});

test('门挂在通道侧墙上：断墙 / 拖离恢复', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], ctx({ width: 2.4 }));
  const corridor = res.tool;
  // 4.35 是上侧墙中心线；门中心放墙中间
  const door = createDoor(doc, [7, 6.35], 'x', ctx());
  assert.equal(door.attached, true, door.reason);
  assert.equal(door.tool.host.tool, corridor.id);
  const side = hostSides(doc, corridor).find((item) => item.side === door.tool.host.side && item.seg === 0);
  assert.ok(side);
  const walls = shapesOf(doc, corridor.id).filter((shape) => shape.kind === 'wall');
  assert.equal(walls.length, 4, '一侧墙断成两段 + 门楣，另一侧仍一整段');
  moveDoorTo(doc, door.tool.id, [7, 9]);
  assert.equal(door.tool.host, null);
  assert.equal(shapesOf(doc, corridor.id).filter((shape) => shape.kind === 'wall').length, 2);
});

test('同一面墙两扇门：开口不重叠', () => {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 2, x1: 12, y0: 4, y1: 4.4 }, 'x', ctx()).tool;
  const a = createDoor(doc, [4, 4.2], 'x', ctx());
  const b = createDoor(doc, [4.3, 4.2], 'x', ctx());
  assert.equal(a.attached, true);
  assert.equal(b.attached, true, b.reason);
  assert.notEqual(a.tool.t, b.tool.t);
  const doors = doorsOn(doc, wall.id, 'main', 0);
  assert.equal(doors.length, 2);
  const panels = doc.birdseye.shapes.filter((shape) => shape.kind === 'door').map((shape) => shape.aabb);
  assert.equal(overlaps(panels[0], panels[1]), false);
});

test('自由门拖到墙附近：moveTool 自动吸附并断墙', () => {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 3, x1: 9, y0: 4, y1: 4.4 }, 'x', ctx()).tool;
  const door = createDoor(doc, [6, 8], 'x', ctx()).tool;
  assert.equal(door.host, null);
  // 往墙的方向拖 3.8 m
  moveTool(doc, door.id, [0, -3.9, 0]);
  assert.ok(door.host);
  assert.equal(door.host.tool, wall.id);
  assert.equal(shapesOf(doc, wall.id).filter((shape) => shape.kind === 'wall').length, 3);
});

test('圆柱：方盒包围盒 + 半径 / 高参数；2D/3D 用 cylinder kind', () => {
  const doc = blankDoc();
  const res = createCylinder(doc, { x0: 3, x1: 5, y0: 4, y1: 6 }, ctx({ height: 2.5 }));
  assert.equal(res.ok, true, res.reason);
  const tool = res.tool;
  assert.equal(tool.radius, 1);
  assert.equal(tool.height, 2.5);
  const shape = shapesOf(doc, tool.id)[0];
  assert.equal(shape.kind, 'cylinder');
  assert.deepEqual(shape.aabb, [3, 5, 4, 6, 0, 2.5]);
});

test('物化稳定：墙断 / 合时第一段墙的 shape id 不变；重复物化不新增', () => {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 3, x1: 9, y0: 4, y1: 4.4 }, 'x', ctx()).tool;
  const first = shapesOf(doc, wall.id)[0];
  const firstId = first.id;
  createDoor(doc, [6, 4.2], 'x', ctx());
  materializeTool(doc, wall);
  const afterSplit = shapesOf(doc, wall.id).find((shape) => shape.part === 'wall:main:seg:0');
  assert.equal(afterSplit.id, firstId, '第一段墙沿用原 id');
  const count = shapesOf(doc, wall.id).length;
  materializeTool(doc, wall);
  materializeTool(doc, wall);
  assert.equal(shapesOf(doc, wall.id).length, count);
});

test('复制 / 删除：房间复制会把门一起带走；删墙会删掉挂在墙上的门', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  const copy = duplicateTool(doc, res.tool.id);
  assert.ok(copy);
  const copiedDoors = hostedTools(doc, copy.tool.id).filter((item) => item.type === MECH_DOOR_TYPE && item.host.side === 's');
  assert.equal(copiedDoors.length, 1);
  assert.equal(doc.prototypes.placements.length, 2, '副本门另记一处落点，不共用原件的');
  // 删墙 → 墙上的门一起删除
  const wall = createWall(doc, { x0: 3, x1: 9, y0: 12, y1: 12.4 }, 'x', ctx()).tool;
  const door = createDoor(doc, [6, 12.2], 'x', ctx());
  assert.equal(door.attached, true);
  const removed = removeTool(doc, wall.id);
  assert.equal(removed.ok, true);
  assert.equal(findTool(doc, door.tool.id), null);
  assert.equal(findTool(doc, wall.id), null);
});

test('模型：工具编组进入 model.groups；tool / part 字段透传', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx()).tool;
  const model = buildModel(doc);
  assert.ok(model.groups.some((group) => group.id === toolGroup(room.id)));
  assert.equal(toolIdFromGroup(toolGroup(room.id)), room.id);
  assert.ok(model.shapes.every((shape) => !shape.tool || shape.part));
  assert.ok(model.tools.some((tool) => tool.id === room.id));
});

test('AABB 缩放：房间改大后四面墙和地面跟着重算；门留在墙上', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  const room = res.tool;
  const before = toolUnion(doc, room.id);
  const target = [before[0], before[1] + 2, before[2], before[3] + 1, before[4], before[5]];
  assert.equal(sameSizeAabb(before, target), false);
  const out = resizeToolToAabb(doc, room.id, target);
  assert.equal(out.ok, true, out.reason);
  const after = toolUnion(doc, room.id);
  for (let i = 0; i < 6; i += 1) assert.ok(Math.abs(after[i] - target[i]) < 1e-6, `axis ${i}: ${after[i]} != ${target[i]}`);
  assert.ok(res.door.host, '门仍在房间墙上');
  assert.equal(shapesOf(doc, room.id).filter((shape) => shape.kind === 'wall').length, 6);
});

test('指标门尺寸：2r+20cm / 2h+10cm', () => {
  assert.deepEqual(metricsDoor(METRICS), { width: 1.04, height: 2.02 });
});


// ---------------------------------------------------------------------------
// 自定义房间（polyroom）：闭合正交多边形 → 地面 + 沿轮廓内侧的墙 + 角柱
// ---------------------------------------------------------------------------

const L_POLY = [[2, 2], [8, 2], [8, 6], [5, 6], [5, 9], [2, 9]];

test('自定义房间（L 形）：地面互不重叠、墙贴轮廓内侧 + 拐角角柱，全部带 tool / part / group', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, L_POLY, ctx());
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  assert.equal(room.type, 'polyroom');
  assert.deepEqual(room.polygon, L_POLY);
  assert.equal(toolsOf(doc).length, 1, 'polyroom 不自动加门');
  assert.equal(room.wallThickness, 0.3);
  const shapes = shapesOf(doc, room.id);
  for (const shape of shapes) {
    assert.equal(shape.tool, room.id);
    assert.ok(shape.part, '每个构件带 part');
    assert.equal(shape.group, toolGroup(room.id));
    assert.ok(['floor', 'wall'].includes(shape.kind));
  }
  // 地面：互不重叠、总面积 = 多边形面积（L 形 6×4 + 3×3 = 33 m²）
  const floors = shapes.filter((shape) => shape.kind === 'floor');
  assert.equal(floors.length, 1, 'L 形整片地面也只用一块网格');
  assert.ok(floors[0].mesh && floors[0].plan, '地面带网格与 2D 轮廓');
  assert.equal(floors[0].aabb[4], -0.4);
  assert.equal(floors[0].aabb[5], 0);
  const ring = floors[0].plan.reduce((sum, p, i) => {
    const q = floors[0].plan[(i + 1) % floors[0].plan.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0);
  assert.ok(Math.abs(Math.abs(ring / 2) - 33) < 1e-6, `地面面积 ${Math.abs(ring / 2)}`);
  // 全部构件两两不重叠（含墙段 / 角柱 / 地面）
  for (let i = 0; i < shapes.length; i += 1) {
    for (let j = i + 1; j < shapes.length; j += 1) {
      assert.equal(overlaps(shapes[i].aabb, shapes[j].aabb), false,
        `${shapes[i].part} 与 ${shapes[j].part} 重叠`);
    }
  }
  // 墙是轴对齐盒，厚度 = wallThickness；每段墙 + 角柱都沿轮廓内侧
  const walls = shapes.filter((shape) => shape.kind === 'wall');
  for (const wall of walls) {
    const dx = wall.aabb[1] - wall.aabb[0];
    const dy = wall.aabb[3] - wall.aabb[2];
    assert.ok(Math.abs(dx - 0.3) < 1e-6 || Math.abs(dy - 0.3) < 1e-6, '墙厚应为 0.3');
    assert.equal(wall.aabb[4], 0);
    assert.equal(wall.aabb[5], 3);
  }
  assert.equal(walls.filter((shape) => shape.part.startsWith('joint:in:')).length, 6, '6 个顶点各一个角柱');
  assert.equal(walls.filter((shape) => shape.part.startsWith('wall:in:')).length, 6, '6 段墙');
  // 所有构件都在区域内
  for (const shape of shapes) {
    assert.ok(shape.aabb[0] >= AREA.aabb[0] - 1e-6 && shape.aabb[1] <= AREA.aabb[1] + 1e-6);
    assert.ok(shape.aabb[2] >= AREA.aabb[2] - 1e-6 && shape.aabb[3] <= AREA.aabb[3] + 1e-6);
  }
});

test('自定义房间：门拖到任意一段墙自动断墙，拖离合回一段；每段墙都是门宿主', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, L_POLY, ctx());
  const room = res.tool;
  const sides = polyRoomSides(room);
  assert.equal(sides.length, 6);
  for (const side of sides) {
    assert.equal(side.side, 'in');
    assert.ok(side.margin > 0.05);
    assert.ok(side.spanLength > 0);
  }
  const door = createDoor(doc, [4, 2.15], 'x', ctx());
  assert.equal(door.ok, true, door.reason);
  assert.equal(door.attached, true, '底墙附近应吸附');
  assert.deepEqual(door.tool.host, { tool: room.id, side: 'in', seg: 0 });
  const edge0 = () => shapesOf(doc, room.id).filter((shape) => String(shape.part).startsWith('wall:in:0:'));
  assert.equal(edge0().filter((shape) => shape.part.includes(':head:')).length, 1, '门高 < 墙高补过梁');
  assert.ok(edge0().some((shape) => shape.part.endsWith(':seg:1')), '墙断成两段');
  // 拖到另一段墙（右墙 x≈7.85）
  const moved = moveDoorTo(doc, door.tool.id, [7.85, 4]);
  assert.equal(moved.ok, true, moved.reason);
  assert.equal(door.tool.host.seg, 1);
  const seg1 = shapesOf(doc, room.id).filter((shape) => String(shape.part).startsWith('wall:in:1:'));
  assert.equal(seg1.filter((shape) => shape.part.includes(':head:')).length, 1);
  // 拖离墙 → 合回一段
  assert.equal(detachDoor(doc, door.tool.id), true);
  const wallsEdge0 = shapesOf(doc, room.id).filter((shape) => String(shape.part).startsWith('wall:in:0:'));
  assert.equal(wallsEdge0.length, 1, '合回一段');
  assert.equal(wallsEdge0[0].part, 'wall:in:0:seg:0');
});

test('自定义房间：非法输入被拒并给中文原因（自交 / 点太少 / 边太短），面积 0 也拒', () => {
  const selfCross = normalizePolyRoomPath(
    [[0, 0], [6, 0], [6, 6], [2, 6], [2, 2], [8, 2], [8, 4], [0, 4]], null, 0.3,
  );
  assert.equal(selfCross.ok, false);
  assert.match(selfCross.reason, /自交/);

  // 一串共线点：去掉中间点后剩不到 3 个 / 面积 0
  const fewer = normalizePolyRoomPath([[2, 2], [5, 2], [8, 2], [11, 2]], null, 0.3);
  assert.equal(fewer.ok, false);
  assert.match(fewer.reason, /3 (条边|个点)|面积 0/);

  const tooShort = normalizePolyRoomPath([[2, 2], [8, 2], [8, 2.5], [2, 2.5]], null, 0.3);
  assert.equal(tooShort.ok, false);
  assert.match(tooShort.reason, /太短/);

  const empty = normalizePolyRoomPath([[2, 2], [8, 2], [2, 2]], null, 0.3);
  assert.equal(empty.ok, false);

  const doc = blankDoc();
  const res = createPolyRoom(doc, [[0, 0], [6, 0], [6, 6], [2, 6], [2, 2], [8, 2], [8, 4], [0, 4]], ctx());
  assert.equal(res.ok, false);
  assert.equal(doc.birdseye.shapes.length, 0, '失败不留半成品');
});

test('自定义房间：任意角度（斜边）都能建，回车闭合 = 最后一点直接连回起点', () => {
  // 斜边四边形（不是矩形、也不是正交 L）：面积 = 梯形
  const slanted = [[2, 2], [9, 2], [7, 7], [3, 7]];
  const doc = blankDoc();
  const res = createPolyRoom(doc, slanted, ctx());
  assert.equal(res.ok, true, res.reason);
  assert.deepEqual(res.tool.polygon, slanted, '点几个角就是几个角，不拉正、不加点');
  const shapes = shapesOf(doc, res.tool.id);
  const walls = shapes.filter((shape) => shape.kind === 'wall');
  assert.equal(walls.length, 4, '四条边各一段墙');
  const obbWalls = walls.filter((shape) => shape.obb);
  assert.ok(obbWalls.length >= 2, '斜边上的墙带朝向（obb）');
  for (const wall of walls) {
    if (wall.obb) {
      // 带朝向的墙：绕 yaw 后 aabb 与 obb 世界包围盒一致（构建包 / UE / 校验都按这条）
      for (let i = 0; i < 6; i += 1) assert.ok(Math.abs(wall.aabb[i] - obbAabb(wall.obb)[i]) < 1e-6);
    }
  }
  // 地面：整块网格，轮廓面积精确一致（不再切片逼近）
  const floors = shapes.filter((shape) => shape.kind === 'floor');
  assert.equal(floors.length, 1, `地面块数 ${floors.length}`);
  let area = 0;
  for (const floor of floors) {
    assert.ok(floor.mesh && floor.plan);
    const plan = floor.plan;
    area = Math.abs(plan.reduce((sum, p, i) => {
      const q = plan[(i + 1) % plan.length];
      return sum + p[0] * q[1] - q[0] * p[1];
    }, 0) / 2);
  }
  const ring = slanted.reduce((acc, p, i) => {
    const q = slanted[(i + 1) % slanted.length];
    return acc + (p[0] * q[1] - q[0] * p[1]);
  }, 0) / 2;
  assert.ok(Math.abs(area - Math.abs(ring)) / Math.abs(ring) < 0.06, `地面面积 ${area} vs 轮廓 ${Math.abs(ring)}`);
  // 斜边的墙不做角柱（只有直角才进方块柱）
  assert.equal(shapes.filter((shape) => String(shape.part).startsWith('joint:')).length, 0, '斜角不进角柱');

  // 闭合边不用对齐：最后一个点偏一点照样连回起点
  const doc2 = blankDoc();
  const res2 = createPolyRoom(doc2, [[2, 2], [8, 2], [6, 6]], ctx());
  assert.equal(res2.ok, true, res2.reason);
  assert.equal(res2.tool.polygon.length, 3, '三点就是一个三角形');

  // 点太少 / 塌成一条线仍然拒
  const doc3 = blankDoc();
  const res3 = createPolyRoom(doc3, [[2, 2], [8, 2]], ctx());
  assert.equal(res3.ok, false);
  assert.equal(doc3.birdseye.shapes.length, 0);
});

test('自定义房间：移动 / 缩放 / 改墙高墙厚 z / 复制 / 汇总', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, L_POLY, ctx());
  const room = res.tool;
  assert.equal(moveTool(doc, room.id, [0.5, 1, 0]), true);
  assert.deepEqual(room.polygon[0], [2.5, 3]);

  const scaled = resizeToolToAabb(doc, room.id, [2, 10, 2, 10, 0, 5]);
  assert.equal(scaled.ok, true, scaled.reason);
  const xs = room.polygon.map((p) => p[0]);
  const ys = room.polygon.map((p) => p[1]);
  assert.ok(Math.min(...xs) >= 2 && Math.max(...xs) <= 10);
  assert.ok(Math.min(...ys) >= 2 && Math.max(...ys) <= 10);
  assert.ok(Math.abs(room.wallHeight - 4.6) < 1e-6, '墙高 = 包围盒净高');

  assert.equal(setToolField(doc, room.id, 'wallHeight', 2.4).ok, true);
  assert.equal(room.wallHeight, 2.4);
  assert.equal(setToolField(doc, room.id, 'wallThickness', 0.4).ok, true);
  assert.equal(room.wallThickness, 0.4);
  assert.equal(setToolField(doc, room.id, 'z', 0.6).ok, true);
  assert.equal(room.z, 0.6);
  const floors = shapesOf(doc, room.id).filter((shape) => shape.kind === 'floor');
  for (const floor of floors) assert.equal(floor.aabb[5], 0.6, '地面顶面跟 z 走');
  assert.equal(setToolField(doc, room.id, 'nonsense', 1).ok, false);

  const summary = toolSummary(room);
  assert.match(summary, new RegExp(`${room.polygon.length} 条边`));
  assert.match(summary, /面积 .* m²/);

  const before = toolsOf(doc).length;
  const copy = duplicateTool(doc, room.id);
  assert.ok(copy && copy.tool);
  assert.equal(toolsOf(doc).length, before + 1);
  assert.deepEqual(copy.tool.polygon[0], [room.polygon[0][0] + 1, room.polygon[0][1]]);
});

test('自定义房间：setPolyRoomPath 重新归一化并重算地面 / 墙', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, L_POLY, ctx());
  const room = res.tool;
  const out = setPolyRoomPath(doc, room.id, [[2, 2], [9, 2], [9, 5], [2, 5]], AREA);
  assert.equal(out.ok, true, out.reason);
  assert.deepEqual(room.polygon, [[2, 2], [9, 2], [9, 5], [2, 5]]);
  const walls = shapesOf(doc, room.id).filter((shape) => shape.kind === 'wall');
  assert.equal(walls.filter((shape) => shape.part.startsWith('wall:in:')).length, 4);
  assert.equal(walls.filter((shape) => shape.part.startsWith('joint:in:')).length, 4);
  // 非法路径不改原参数（自交的蝴蝶结）
  const bad = setPolyRoomPath(doc, room.id, [[2, 2], [9, 9], [9, 2], [2, 9]], AREA);
  assert.equal(bad.ok, false);
  assert.deepEqual(room.polygon, [[2, 2], [9, 2], [9, 5], [2, 5]]);
});

// ---------------------------------------------------------------------------
// TASK-015：门宿主链本地坐标系（frame）——非轴对齐墙也能算门洞 / 墙段 / 门板
// ---------------------------------------------------------------------------

const SQRT_HALF = Math.SQRT1_2;

/** side 上的局部坐标 → 世界坐标（测试用薄包装）。 */
function framePointAt(side, along, across = 0, up = 0) {
  return framePoint(side.frame, along, across, up);
}

/** 手搭一条 45° 水平斜墙：origin (0,0,0)，长 10、厚 0.3、高 3。 */
function diagonalFrame() {
  return {
    origin: [0, 0, 0],
    u: [SQRT_HALF, SQRT_HALF, 0],
    v: [-SQRT_HALF, SQRT_HALF, 0],
    w: [0, 0, 1],
    length: 10,
    thickness: 0.3,
    height: 3,
  };
}

/** 手搭一条 15° 上坡墙：origin (0,5,0)，长 6、厚 0.3、高 3。 */
function slopedFrame() {
  const p = (15 * Math.PI) / 180;
  return {
    origin: [0, 5, 0],
    u: [Math.cos(p), 0, Math.sin(p)],
    v: [0, 1, 0],
    w: [-Math.sin(p), 0, Math.cos(p)],
    length: 6,
    thickness: 0.3,
    height: 3,
  };
}

function near3(actual, expected) {
  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(actual[i] - expected[i]) < 1e-3, `[${i}] ${actual[i]} ≈ ${expected[i]}`);
  }
}

test('TASK-015：45° 斜墙的门洞按 along 弧长算，top 是沿 w 的高度', () => {
  const frame = diagonalFrame();
  const side = sideFromFrame({ id: 'T9' }, frame, { side: 'in', seg: 0, margin: 0.1 });
  const opening = openingOfDoor({ id: 'D9', width: 1, height: 2, t: 0.5 }, side);
  assert.equal(opening.doorId, 'D9');
  assert.ok(Math.abs(opening.a - 4.5) < 1e-6);
  assert.ok(Math.abs(opening.b - 5.5) < 1e-6);
  assert.ok(Math.abs(opening.width - 1) < 1e-6);
  assert.ok(Math.abs(opening.top - 2) < 1e-6, 'top 不含 side.z');
  // 门洞中心落在墙中点的世界坐标（45° 方向：5/√2 ≈ 3.536）
  near3(framePointAt(side, 5), [3.536, 3.536, 0]);
  // 门中心推到墙尾外：b 被夹到 length
  const edge = openingOfDoor({ id: 'D9', width: 1, height: 2, t: 1.5 }, side);
  assert.ok(Math.abs(edge.b - 10) < 1e-6, 'b 夹到 length');
  assert.ok(Math.abs(edge.a - 9.5) < 1e-6, 'a 跟着夹，门宽不变');
});

test('TASK-015：45° 斜墙断成两段 + 过梁，全部带 obb 且尺寸正确', () => {
  const frame = diagonalFrame();
  const side = sideFromFrame({ id: 'T9' }, frame, { side: 'in', seg: 0, margin: 0.1 });
  const opening = openingOfDoor({ id: 'D9', width: 1, height: 2, t: 0.5 }, side);
  const parts = wallParts(side, [opening], 'wall:in:0');
  assert.deepEqual(parts.map((item) => item.key), ['wall:in:0:seg:0', 'wall:in:0:head:D9', 'wall:in:0:seg:1']);
  for (const item of parts) {
    assert.ok(item.obb, '非轴对齐墙必须带 obb');
    assert.ok(Math.abs(Math.abs(item.obb.yaw) - 45) < 1e-6, `yaw ${item.obb.yaw}`);
    assert.deepEqual(item.aabb, obbAabb(item.obb));
  }
  const [left, head, right] = parts;
  assert.ok(Math.abs(left.obb.size[0] - 4.5) < 1e-6, '左段长 4.5');
  assert.ok(Math.abs(head.obb.size[0] - 1) < 1e-6, '过梁宽 = 门宽');
  assert.ok(Math.abs(head.obb.size[2] - 1) < 1e-6, '过梁高 = 3 - 2');
  assert.ok(Math.abs(right.obb.size[0] - 4.5) < 1e-6, '右段长 4.5');
  assert.ok(Math.abs(head.obb.center[2] - 2.5) < 1e-3, '过梁中心在 w 上 2.5');
  near3(left.obb.center, framePointAt(side, 2.25, 0, 1.5));
});

test('TASK-015：45° 斜墙的门板带 obb，贴在门洞中间', () => {
  const frame = diagonalFrame();
  const side = sideFromFrame({ id: 'T9' }, frame, { side: 'in', seg: 0, margin: 0.1 });
  const panel = doorPanelPart({ id: 'D9', width: 1, height: 2, t: 0.5 }, side);
  assert.ok(panel);
  assert.equal(panel.key, 'panel');
  assert.ok(panel.obb, '非轴对齐门板必须带 obb');
  assert.ok(Math.abs(panel.obb.size[0] - 1) < 1e-6);
  assert.ok(Math.abs(panel.obb.size[1] - 0.3) < 1e-6);
  assert.ok(Math.abs(panel.obb.size[2] - 2) < 1e-6);
  near3(panel.obb.center, framePointAt(side, 5, 0, 1));
  assert.deepEqual(panel.aabb, obbAabb(panel.obb));
});

test('TASK-015：带坡度墙的墙段 obb 带 pitch，中心随 u 抬高', () => {
  const frame = slopedFrame();
  const side = sideFromFrame({ id: 'T8' }, frame, { side: 'main', seg: 0, margin: 0.1 });
  const parts = wallParts(side, [], 'wall:main');
  assert.equal(parts.length, 1);
  const item = parts[0];
  assert.ok(item.obb);
  assert.ok(Math.abs(item.obb.pitch - 15) < 1e-6, `pitch ${item.obb.pitch}`);
  assert.ok(Math.abs(item.obb.size[0] - 6) < 1e-6);
  near3(item.obb.center, framePointAt(side, 3, 0, 1.5));
  assert.ok(Math.abs(item.aabb[4]) < 1e-3, '底面从 origin 起');
  assert.ok(Math.abs(item.aabb[5] - framePointAt(side, 6, 0, 3)[2]) < 1e-3, '顶面到墙尾 + 全高');
});


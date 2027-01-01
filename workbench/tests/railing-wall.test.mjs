// 栏杆（2026-12-15）：装饰组新增独立栏杆；所有带墙的工具都能把单面墙换成栏杆。
// 口径：railingWalls 记被替换的墙段键；被换的那一面墙不物化墙段，改出一条沿墙中线的 railing 件；
// 挂在上面的门窗 / 窄檐暂时不物化，恢复为墙时一起回来。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  TOOL_TYPES, TOOLS, toolById, toolLabel, DECOR_TYPES, isDecorType,
  createRoom, createWall, createRailing, createCorridor, createPolyRoom, createDoor,
  findTool, materializeAll, setToolWallHidden, setToolWallRailing,
  hiddenWallsOf, railingWallsOf, wallRailed, railKeysOf, wallKeysOf,
  findDoorHost, attachDoor, setToolField, duplicateTool, moveTool,
} from '../src/shared/leveltools.js';
import { obbAxes } from '../src/shared/obb.js';

const AREA = { id: 'A1', aabb: [0, 40, 0, 30, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '栏杆', version: 1 },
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

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId);
}

function finger(doc, toolId) {
  return shapesOf(doc, toolId)
    .map((shape) => `${shape.part}|${shape.kind}|${shape.aabb.map((v) => v.toFixed(6)).join(',')}`)
    .sort();
}

function makeRoom() {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  assert.equal(res.ok, true, res.reason);
  return { doc, room: res.tool, door: res.door };
}

test('声明表：新增 railing 工具；属于装饰五类，默认 4 m × 0.1 m、高 1 m', () => {
  assert.ok(TOOL_TYPES.includes('railing'));
  assert.equal(TOOLS.length, 21);
  assert.equal(toolById('railing').cat, 'decor');
  assert.equal(toolLabel('railing'), '栏杆');
  assert.deepEqual(toolById('railing').default, [4, 0.1]);
  assert.deepEqual(DECOR_TYPES, ['cylinder', 'cone', 'cube', 'stair', 'deck', 'wall', 'railing']);
  for (const id of DECOR_TYPES) assert.equal(isDecorType(id), true, id);
  assert.ok(!isDecorType('room'));
});

test('独立栏杆：与墙同一条线骨架，出一件 railing；尺寸可改、能挂宿主', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  const res = createRailing(doc, { x0: 3, x1: 7, y0: 3, y1: 3.1 }, 'x', ctx({ hostToolId: room.id }));
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.tool.type, 'railing');
  assert.deepEqual(res.tool.host, { tool: room.id });
  const shapes = shapesOf(doc, res.tool.id);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].kind, 'railing');
  assert.equal(shapes[0].part, 'railing:main:rail');
  assert.ok(shapes[0].obb, '栏杆带朝向盒');
  assert.ok(Math.abs(shapes[0].obb.size[0] - 4) < 1e-3, '长 4 m');
  assert.ok(Math.abs(shapes[0].obb.size[1] - 0.1) < 1e-3, '厚 0.1 m');
  assert.ok(Math.abs(shapes[0].obb.size[2] - 1) < 1e-3, '高 1 m');
  assert.ok(Math.abs(shapes[0].aabb[4] - 0) < 1e-3 && Math.abs(shapes[0].aabb[5] - 1) < 1e-3, '落地 0–1 m');
  assert.equal(setToolField(doc, res.tool.id, 'height', 1.4).ok, true);
  assert.ok(Math.abs(shapesOf(doc, res.tool.id)[0].obb.size[2] - 1.4) < 1e-3, '高度可改');
  const copy = duplicateTool(doc, res.tool.id);
  assert.ok(copy && copy.tool.type === 'railing');
  assert.equal(findTool(doc, res.tool.id).host.tool, room.id);
});

test('房间单面墙：G 换成栏杆、再 G 恢复为墙；挂着的门窗一起隐藏 / 回来', () => {
  const { doc, room, door } = makeRoom();
  assert.deepEqual(door.host, { tool: room.id, side: 's', seg: 0 }, '默认可交互门挂南墙');
  assert.ok(partsOf(doc, room.id).some((key) => key.startsWith('wall:s:seg:')), '南墙为它开了洞');
  const before = finger(doc, room.id);
  assert.deepEqual(railKeysOf(doc, room).sort(), ['e:0', 'n:0', 's:0', 'w:0']);

  const on = setToolWallRailing(doc, room.id, 's:0', true);
  assert.equal(on.ok, true, on.reason);
  assert.equal(on.railing, true);
  assert.deepEqual(room.railingWalls, ['s:0']);
  assert.ok(wallRailed(room, 's:0'));
  assert.ok(!shapesOf(doc, room.id).some((shape) => String(shape.part).startsWith('wall:s:') && shape.kind === 'wall'), '南墙墙段不再物化');
  const rails = shapesOf(doc, room.id).filter((shape) => shape.kind === 'railing');
  assert.equal(rails.length, 1, '南墙整面换成一条栏杆');
  assert.equal(rails[0].part, 'wall:s:rail');
  assert.ok(Math.abs(rails[0].aabb[5] - rails[0].aabb[4] - 1) < 1e-3, '替换后的栏杆高 1 m');
  assert.ok(shapesOf(doc, room.id).some((shape) => String(shape.part).startsWith('wall:n:')), '别的墙还是墙');
  assert.deepEqual(shapesOf(doc, door.id), [], '挂在这面墙上的门跟着不物化');
  assert.deepEqual(door.host, { tool: room.id, side: 's', seg: 0 }, '宿主关系保留');

  const off = setToolWallRailing(doc, room.id, 's:0', false);
  assert.equal(off.ok, true, off.reason);
  assert.equal(off.railing, false);
  assert.equal('railingWalls' in room, false, '全恢复后不留空字段');
  assert.deepEqual(finger(doc, room.id), before, '恢复为墙后几何逐值回到原样');
  assert.ok(partsOf(doc, room.id).some((key) => key.startsWith('wall:s:seg:')), '墙回来，门洞跟着回来');
});

test('隐藏与换栏杆：互相切换都能看见；换/恢复都会取消这一段隐藏', () => {
  const { doc, room, door } = makeRoom();
  setToolWallHidden(doc, room.id, 's:0', true);
  assert.ok(!partsOf(doc, room.id).some((key) => key.startsWith('wall:s:')));
  assert.equal(setToolWallRailing(doc, room.id, 's:0', true).ok, true);
  assert.deepEqual(hiddenWallsOf(room), [], '换成栏杆会自动显示');
  assert.ok(shapesOf(doc, room.id).some((shape) => shape.part === 'wall:s:rail' && shape.kind === 'railing'));
  assert.deepEqual(shapesOf(doc, door.id), [], '栏杆不挂门窗，门仍不物化');

  setToolWallHidden(doc, room.id, 's:0', true);
  assert.deepEqual(railingWallsOf(room), ['s:0'], '隐藏时替换记录仍在');
  assert.ok(!shapesOf(doc, room.id).some((shape) => shape.kind === 'railing'), '隐藏的栏杆不画');
  setToolWallHidden(doc, room.id, 's:0', false);
  assert.ok(shapesOf(doc, room.id).some((shape) => shape.part === 'wall:s:rail' && shape.kind === 'railing'), '显示后还是栏杆');

  setToolWallHidden(doc, room.id, 's:0', true);
  assert.equal(setToolWallRailing(doc, room.id, 's:0', false).ok, true);
  assert.deepEqual(hiddenWallsOf(room), [], '恢复为墙会自动显示');
  assert.ok(shapesOf(doc, room.id).some((shape) => shape.kind === 'wall' && String(shape.part).startsWith('wall:s:')));
  assert.ok(partsOf(doc, room.id).filter((key) => key.startsWith('wall:s:')).length > 1, '墙段 + 门洞过梁都在');
  assert.deepEqual(partsOf(doc, room.id).filter((key) => key === 'floor').length, 1);
});

function partsOf(doc, toolId) {
  return shapesOf(doc, toolId).map((shape) => String(shape.part || ''));
}

test('栏杆墙不吸附、不接受门窗；恢复为墙后重新可用', () => {
  const { doc, room, door } = makeRoom();
  setToolWallRailing(doc, room.id, 's:0', true);
  const found = findDoorHost(doc, [5, 2.15], { width: 1, excludeDoorId: door.id });
  assert.equal(found, null, '栏杆墙不在门宿主候选里');
  const free = createDoor(doc, [5, 2.15], 'x', ctx());
  assert.equal(free.ok, true, free.reason);
  assert.equal(free.tool.host, null, '落成自由门');
  const bad = attachDoor(doc, free.tool.id, room.id, 's', 0, 0.5);
  assert.equal(bad.ok, false);
  assert.match(String(bad.reason), /栏杆/);
  setToolWallRailing(doc, room.id, 's:0', false);
  const ok = attachDoor(doc, free.tool.id, room.id, 's', 0, 0.5);
  assert.equal(ok.ok, true, ok.reason);
});

test('通道：一侧墙换栏杆，另一侧照旧是墙；坡道段栏杆跟着坡倾斜', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5, 0], [12, 5, 2]], ctx({ width: 2.4 }));
  assert.equal(res.ok, true, res.reason);
  const corridor = res.tool;
  const before = finger(doc, corridor.id);
  const out = setToolWallRailing(doc, corridor.id, 'left:0', true);
  assert.equal(out.ok, true, out.reason);
  assert.deepEqual(corridor.railingWalls, ['left:0']);
  const rail = shapesOf(doc, corridor.id).find((shape) => shape.kind === 'railing');
  assert.ok(rail, '左侧墙换成栏杆');
  assert.equal(rail.part, 'wall:left:0:rail');
  assert.ok(rail.obb && Math.abs(rail.obb.pitch) > 1, '坡道栏杆的 pitch 跟地面坡度');
  assert.ok(!shapesOf(doc, corridor.id).some((shape) => shape.kind === 'wall' && String(shape.part).startsWith('wall:left:0:')));
  assert.ok(shapesOf(doc, corridor.id).some((shape) => shape.kind === 'wall' && String(shape.part).startsWith('wall:right:0:')));
  setToolWallRailing(doc, corridor.id, 'left:0', false);
  assert.deepEqual(finger(doc, corridor.id), before, '恢复后逐值回原样');
});

test('自定义房间：按边号换栏杆、角落实体补块不残留；装饰墙只有 main:0 可换', () => {
  const doc = blankDoc();
  const poly = createPolyRoom(doc, [[2, 2], [8, 2], [8, 6], [2, 6]], ctx());
  assert.equal(poly.ok, true, poly.reason);
  assert.ok(railKeysOf(doc, poly.tool).includes('in:1'));
  const out = setToolWallRailing(doc, poly.tool.id, 'in:1', true);
  assert.equal(out.ok, true, out.reason);
  assert.ok(shapesOf(doc, poly.tool.id).some((shape) => shape.kind === 'railing' && shape.part === 'wall:in:1:rail'));
  assert.ok(!shapesOf(doc, poly.tool.id).some((shape) => shape.kind === 'wall' && String(shape.part).startsWith('wall:in:1:')));
  assert.equal(setToolWallRailing(doc, poly.tool.id, 'in:1', false).ok, true);

  const wallDoc = blankDoc();
  const wallRes = createWall(wallDoc, { x0: 2, x1: 6, y0: 5, y1: 5.3 }, 'x', ctx());
  assert.equal(wallRes.ok, true, wallRes.reason);
  const wall = wallRes.tool;
  assert.deepEqual(wallKeysOf(wallDoc, wall), [], '装饰墙仍不参与隐藏');
  assert.deepEqual(railKeysOf(wallDoc, wall), ['main:0'], '但可以换成栏杆');
  assert.equal(setToolWallRailing(wallDoc, wall.id, 'main:0', true).ok, true);
  assert.ok(shapesOf(wallDoc, wall.id).some((shape) => shape.kind === 'railing' && shape.part === 'wall:main:rail'));
  assert.equal(setToolWallRailing(wallDoc, wall.id, 'main:0', false).ok, true);
  assert.equal(shapesOf(wallDoc, wall.id)[0].kind, 'wall');
});

test('换栏杆不影响其它编辑：可移动 / 旋转（line 骨架），非法墙段键会被拒绝', () => {
  const { doc, room } = makeRoom();
  setToolWallRailing(doc, room.id, 's:0', true);
  assert.equal(moveTool(doc, room.id, [1, 0, 0]), true);
  assert.ok(shapesOf(doc, room.id).some((shape) => shape.kind === 'railing'));
  assert.equal(setToolWallRailing(doc, room.id, 'n:0', true).ok, true);
  assert.equal(setToolWallRailing(doc, room.id, 'bogus:0', true).ok, false);
  assert.equal(setToolWallRailing(doc, room.id, 's:0', true).ok, true, '重复换成栏杆是幂等的');
});

test('源码契约：快捷条有 H / G 两键，墙段按钮为「替换为栏杆（G）」「恢复为墙（G）」', () => {
  const main = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(main, /data-wall-quick="rail"/);
  assert.match(main, /data-wall-quick="hide"/);
  assert.match(main, /替换为栏杆/);
  assert.match(main, /恢复为墙/);
  assert.match(main, /（H）/, '隐藏 / 显示按钮带 H');
  assert.match(main, /（G）/, '换栏杆 / 恢复为墙按钮带 G');
  assert.match(main, /function toggleWallRailingQuick\(\)/);
  assert.match(main, /setToolWallRailing\(state\.doc, q\.toolId, q\.key, nextRailed\)/);
  assert.match(main, /key === 'h'/, 'H 快捷键');
  assert.match(main, /key === 'g'/, 'G 快捷键');
  assert.match(main, /payload\.tool === 'railing'/, '画布能创建独立栏杆');
  assert.match(main, /createRailing\(state\.doc/);

  const html = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  assert.match(html, /<div id="wallQuick" class="wall-quick hidden"/);

  const panels = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
  assert.match(panels, /tool\.type === 'wall' \|\| tool\.type === 'railing'/);
  assert.match(panels, /已换栏杆/);
  assert.match(panels, /栏杆长（米）/);
});

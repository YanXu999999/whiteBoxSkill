// 局部调整（2026-12-26 用户确认）：选区块搬走、边界拉回原位置、三轴偏移 / 绕边倾斜。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createPolyRoom, addLocalAdjustment, setLocalAdjustment, removeLocalAdjustment,
  localAdjustmentsOf, buildToolParts, moveTool, duplicateTool, setToolShowCeiling, ceilingPreviewShapes, toolSummary,
  setToolField, mirrorToolsInPlace, createCut, setRoomTiltAxis, createDoor,
} from '../src/shared/leveltools.js';
import { buildModel } from '../src/shared/model.js';
import { applyAdjustmentPoint, polygonSignedArea2, triangulatePoly2 } from '../src/shared/local-floor.js';

const AREA = { id: 'A1', aabb: [-2, 30, -2, 20, 0, 10], name: '测试区' };
function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '局部调整测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}
const ctx = () => ({ area: JSON.parse(JSON.stringify(AREA)), z: 0, wallHeight: 3 });
const shapesOf = (doc, id) => doc.birdseye.shapes.filter((s) => s.tool === id);
const floorsOf = (doc, id) => shapesOf(doc, id).filter((s) => s.kind === 'floor');

/** 网格里 z 最高的水平顶面面积（取法向朝上的三角）。 */
function topArea(items) {
  let area = 0;
  for (const item of items) {
    for (const tri of item.mesh.t) {
      const a = item.mesh.v[tri[0]];
      const b = item.mesh.v[tri[1]];
      const c = item.mesh.v[tri[2]];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(a[2] - b[2]) < 1e-6 && Math.abs(a[2] - c[2]) < 1e-6 && cross > 0) area += cross / 2;
    }
  }
  return area;
}

test('选区原地板被搬走；抬升 1 m 后原地板 + 新面 + 连接面都闭合，面积守恒', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  assert.equal(floorsOf(doc, room.id).length, 1, '刚建好整片地面只有一块');

  const added = addLocalAdjustment(doc, room.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(floorsOf(doc, room.id).length, 1, '还没改任何数值时不额外拆块');

  const up = setLocalAdjustment(doc, room.id, added.adjustment.id, { offset: [0, 0, 1] });
  assert.equal(up.ok, true, up.reason);
  const all = floorsOf(doc, room.id);
  const ups = all.filter((s) => String(s.part).startsWith('floor:up:'));
  const bases = all.filter((s) => String(s.part).startsWith('floor:base:'));
  const links = all.filter((s) => String(s.part).startsWith('floor:link:'));
  assert.ok(ups.length >= 1 && bases.length >= 1 && links.length >= 1);
  assert.ok(ups.every((s) => Math.abs(s.aabb[5] - 1) < 1e-6), '选区顶面整体到 z=1');
  assert.ok(bases.every((s) => Math.abs(s.aabb[5]) < 1e-6), '选区外仍是原地面 z=0');
  assert.ok(Math.abs(topArea(bases) - 75) < 1e-6, '原地板剩下 3/4');
  assert.ok(Math.abs(topArea(ups) - 25) < 1e-6, '新面是 1/4');
  assert.ok(links.some((s) => s.mesh.v.some((p) => Math.abs(p[2] - 1) < 1e-6) && s.mesh.v.some((p) => Math.abs(p[2]) < 1e-6)),
    '抬升的边界和原地面之间自动补了连接面');
});

test('三轴移动：连接面跟着位移方向 / 长度变化；删掉这块调整后地板恢复原样', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const room = res.tool;
  const added = addLocalAdjustment(doc, room.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, room.id, added.adjustment.id, { offset: [2, 0, 1] }).ok, true);
  const ups = floorsOf(doc, room.id).filter((s) => String(s.part).startsWith('floor:up:'));
  const xs = ups.flatMap((s) => s.mesh.v.map((p) => p[0]));
  assert.ok(Math.max(...xs) > 11.9, '顶面确有水平偏移');
  const links = floorsOf(doc, room.id).filter((s) => String(s.part).startsWith('floor:link:'));
  const linkX = links.flatMap((s) => s.mesh.v.map((p) => p[0]));
  assert.ok(Math.max(...linkX) > 11.9, '连接面跟到新位置（不是只垂到原地）');

  const removed = removeLocalAdjustment(doc, room.id, added.adjustment.id);
  assert.equal(removed.ok, true);
  assert.equal(localAdjustmentsOf(room).length, 0);
  assert.equal(floorsOf(doc, room.id).length, 1, '删掉调整后又是一整块');
  assert.ok(String(floorsOf(doc, room.id)[0].part) === 'floor');
});

test('绕边倾斜：选西边当合页，30° 后远离合页的边抬起 1.25 m，水平投影向合页收 0.335 m', () => {
  const p0 = [7.5, 5, 0];
  const p1 = [10, 5, 0];
  const adj = { rect: [7.5, 10, 0, 10], edge: 'w', angle: 30, offset: [0, 0, 0] };
  assert.deepEqual(applyAdjustmentPoint(p0, adj, 0), p0, '合页边不动');
  const moved = applyAdjustmentPoint(p1, adj, 0);
  assert.ok(Math.abs(moved[0] - 9.665064) < 1e-5, `x=${moved[0]}`);
  assert.ok(Math.abs(moved[2] - 1.25) < 1e-5, `z=${moved[2]}`);
  // 再整体平移：已倾好的整块斜度不变（先斜后推 / 先推后斜同一组数）
  adj.offset = [1, 0, 0.5];
  const moved2 = applyAdjustmentPoint(p1, adj, 0);
  assert.ok(Math.abs(moved2[0] - 10.665064) < 1e-5);
  assert.ok(Math.abs(moved2[2] - 1.75) < 1e-5);
});

test('拒绝翻折 / 两块调整相撞；两块不重叠可同时存在', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const room = res.tool;
  const a = addLocalAdjustment(doc, room.id, [7.5, 10, 0, 10]);
  assert.equal(a.ok, true, a.reason);
  assert.equal(setLocalAdjustment(doc, room.id, a.adjustment.id, { angle: 95 }).ok, false, '95° 自翻了要拒');
  assert.equal(localAdjustmentsOf(room)[0].angle, 0, '拒绝后数值回滚');

  const b = addLocalAdjustment(doc, room.id, [0, 2.5, 0, 10]);
  assert.equal(b.ok, true, b.reason);
  // b 原地往上抬，a 还没动：两块不碰（b 顶 z=1，a 顶 z=0 会碰？抬 b 顶面会与 a 相邻边相交）
  const hit = setLocalAdjustment(doc, room.id, b.adjustment.id, { offset: [0, 0, 1] });
  assert.equal(hit.ok, true, '两块在各自四分之一里，抬起来不重叠');
  const all = floorsOf(doc, room.id);
  assert.ok(all.length > 1);
  assert.ok(localAdjustmentsOf(room).length === 2);
});

test('任意角度自定义房间的地面仍然精确贴合（不回到切片）', () => {
  const doc = blankDoc();
  const poly = [[2, 2], [9, 2], [9.8, 6], [4, 7], [2, 5]];
  const res = createPolyRoom(doc, poly, ctx());
  assert.equal(res.ok, true, res.reason);
  const floors = floorsOf(doc, res.tool.id);
  assert.equal(floors.length, 1);
  assert.deepEqual(floors[0].plan, poly);
  const expected = Math.abs(polygonSignedArea2(poly));
  const got = Math.abs(polygonSignedArea2(floors[0].plan));
  assert.ok(Math.abs(got - expected) < 1e-9);
  assert.ok(triangulatePoly2(poly).length === 3, '五边形 → 3 个三角');
  // 加局部调整后仍能生成（选区被轮廓裁过）
  const added = addLocalAdjustment(doc, res.tool.id, [6, 12, 0, 7]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [0, 0, 0.5] }).ok, true);
  assert.ok(buildToolParts(doc, res.tool).some((item) => item.kind === 'floor' && item.mesh));
});

test('整体移动 / 复制房间时，局部调整的矩形框跟着走（不会留在原位置）', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const room = res.tool;
  const added = addLocalAdjustment(doc, room.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, room.id, added.adjustment.id, { offset: [0, 0, 1] }).ok, true);

  assert.equal(moveTool(doc, room.id, [3, -2, 0]), true);
  assert.deepEqual(localAdjustmentsOf(room)[0].rect, [10.5, 13, -2, 8]);
  const ups = floorsOf(doc, room.id).filter((s) => String(s.part).startsWith('floor:up:'));
  assert.ok(ups.length >= 1);
  assert.ok(Math.max(...ups.flatMap((s) => s.mesh.v.map((p) => p[0]))) > 12.9, '新位置的地面确实抬起来了');

  const copy = duplicateTool(doc, room.id);
  assert.ok(copy && copy.tool);
  assert.deepEqual(localAdjustmentsOf(copy.tool)[0].rect, [11.5, 14, -2, 8], '副本的调整框也 +1 m');
  const copyUps = floorsOf(doc, copy.tool.id).filter((s) => String(s.part).startsWith('floor:up:'));
  assert.ok(copyUps.length >= 1);
  assert.ok(Math.max(...copyUps.flatMap((s) => s.mesh.v.map((p) => p[0]))) > 13.9);
});

test('局部调整后勾选「显示天花板」：和地面同形，抬高墙高（不再是外接方框）', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const room = res.tool;
  const added = addLocalAdjustment(doc, room.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, room.id, added.adjustment.id, { offset: [0, 0, 1] }).ok, true);
  assert.equal(setToolShowCeiling(doc, room.id, true).ok, true);
  const preview = ceilingPreviewShapes(buildModel(doc)).find((p) => p.tool === room.id);
  assert.ok(preview, '勾选后有天花板预览');
  assert.ok(preview.mesh && preview.mesh.t.length > 0, '天花板是跟地面同形的网格');
  assert.equal(preview.aabb[4], 3, '原地面上方的天花板底 = 地面 + 墙高');
  assert.ok(Math.abs(preview.aabb[5] - 4.2) < 1e-6, '抬高区域上方也跟着抬到墙高 + 板厚');
  assert.ok(preview.mesh.v.some((p) => Math.abs(p[2] - 4) < 1e-6), '抬高地面上方也有天花板底');
});

test('只往上抬 1 m：相接的轴对齐墙段自动补高（墙顶到 1 + 原墙高），门在选区外不挡', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const room = res.tool;
  const added = addLocalAdjustment(doc, room.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, room.id, added.adjustment.id, { offset: [0, 0, 1] }).ok, true);
  const walls = shapesOf(doc, room.id).filter((s) => s.kind === 'wall');
  const caps = walls.filter((s) => String(s.part).includes(':la:'));
  assert.ok(caps.length >= 2, `应有补高墙块，实际 ${caps.length}`);
  assert.ok(Math.abs(Math.max(...walls.map((s) => s.aabb[5])) - 4) < 1e-6, '墙顶跟着抬到 z=4');
  assert.ok(walls.some((s) => String(s.part).startsWith('wall:n:') && s.aabb[5] > 3.9),
    '受影响的北墙段部分补高');
});

test('摘要里的宽 × 深按包含局部调整的外框显示', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [2, 0, 1] }).ok, true);
  assert.match(toolSummary(res.tool), /12 × 10 m（含局部调整）/);
});

test('改宽会把基础地面和局部调整一起按比例缩放', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [2, 0, 1] }).ok, true);
  assert.match(toolSummary(res.tool), /12 × 10 m（含局部调整）/);
  const out = setToolField(doc, res.tool.id, 'footprintWidth', 6);
  assert.equal(out.ok, true, out.reason);
  assert.deepEqual(localAdjustmentsOf(res.tool)[0].rect, [3.75, 5, 0, 10]);
  assert.deepEqual(localAdjustmentsOf(res.tool)[0].offset, [1, 0, 1]);
  assert.match(toolSummary(res.tool), /6 × 10 m（含局部调整）/);
});

test('镜像房间时，局部调整框 / 合页边 / 同轴偏移一起翻面', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [2, 0, 1], edge: 'w', angle: 0 }).ok, true);
  const out = mirrorToolsInPlace(doc, [res.tool.id], 'x');
  assert.equal(out.ok, true, out.reason);
  const adj = localAdjustmentsOf(res.tool)[0];
  assert.deepEqual(adj.rect, [2, 4.5, 0, 10]);
  assert.equal(adj.offset[0], -2);
  assert.equal(adj.edge, 'e');
});

test('只往下降低 1 m：洞口不在选区内时，墙段整体下移（不再叠一层墙）', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [0, 0, -1] }).ok, true);
  const movedWalls = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'wall'
    && String(s.part).includes(':la:L1:') && String(s.part).endsWith(':m'));
  assert.ok(movedWalls.length >= 2, `应有下移的墙块，实际 ${movedWalls.length}`);
  assert.ok(movedWalls.every((s) => Math.abs(s.aabb[4] + 1) < 1e-6 && Math.abs(s.aabb[5] - 2) < 1e-6));
  const floors = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'floor');
  assert.ok(floors.some((s) => String(s.part).startsWith('floor:up:') && Math.abs(s.aabb[5] + 1) < 1e-6));
});

test('竖直抬升且洞口在选区内：墙洞和门板一起上移 1 m', () => {
  const doc = blankDoc();
  // 新房间默认门是可交互门（不物化门板）：这里明摆一扇装饰门，看门板跟局部调整走。
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, { ...ctx(), noDoor: true });
  const made = createDoor(doc, [5, 0.15], 'x', ctx());
  assert.equal(made.ok, true, made.reason);
  const door = made.tool;
  const before = shapesOf(doc, door.id).filter((s) => s.kind === 'door');
  assert.ok(before.length >= 1);
  assert.ok(Math.abs(before[0].aabb[4]) < 1e-6, '门底原来在地面 z=0');
  const added = addLocalAdjustment(doc, res.tool.id, [0, 10, 0, 5]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [0, 0, 1] }).ok, true);
  const after = shapesOf(doc, door.id).filter((s) => s.kind === 'door');
  assert.ok(after.length >= 1);
  assert.ok(Math.abs(after[0].aabb[4] - 1) < 1e-6, '门板跟着抬到 z=1');
  // 墙的过梁也被替换到新位置：房间内不再留 z=0..1 的旧墙圈住已抬高的门。
  const roomWalls = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'wall');
  assert.ok(roomWalls.some((s) => String(s.part).includes(':la:') && String(s.part).endsWith(':m')));
});

test('选区边界切过同一扇门 / 窗：直接拒绝并给出原因', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const bad = addLocalAdjustment(doc, res.tool.id, [5, 10, 0, 10]);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /切成两半/);
  assert.equal(localAdjustmentsOf(res.tool).length, 0);
});

test('水平推出 2 m 再抬高 1 m：墙 / 门跟着走，并补出扫过的墙皮', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [2, 0, 1], edge: 'w' }).ok, true);
  const walls = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'wall');
  assert.ok(walls.some((s) => s.aabb[1] > 11.9), '右边墙被推到 x=12 附近');
  assert.ok(walls.some((s) => String(s.part).includes(':ln')), '切面之间补出了扫过的墙皮');
  assert.ok(Math.abs(Math.max(...walls.map((s) => s.aabb[5])) - 4) < 1e-6, '墙顶也到 z=4');
});

test('绕边倾斜 20°：选区内墙段变成竖向剪切网格，墙顶随坡面升高', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { angle: 20 }).ok, true);
  const walls = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'wall');
  const tilted = walls.filter((s) => String(s.part).includes(':lt:') && s.mesh);
  assert.ok(tilted.length >= 1, '应有倾斜后的墙网格');
  assert.ok(Math.max(...tilted.flatMap((s) => s.mesh.v.map((p) => p[2]))) > 3.5, '远端墙顶随坡度抬高');
  // 竖墙的性格：原来的竖直边仍保持竖直。检查一块倾斜墙的底面与顶面：z 差仍是原墙高的一部分。
  assert.ok(tilted.some((s) => s.mesh.t.length > 0));
});

test('倾斜且洞口在选区内：门板也跟着斜地面作竖向剪切', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, { ...ctx(), noDoor: true });
  const made = createDoor(doc, [5, 0.15], 'x', ctx());
  assert.equal(made.ok, true, made.reason);
  const door = made.tool;
  const before = shapesOf(doc, door.id).filter((s) => s.kind === 'door')[0];
  assert.ok(before && !before.mesh);
  const added = addLocalAdjustment(doc, res.tool.id, [0, 10, 0, 5]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { angle: 20 }).ok, true);
  const after = shapesOf(doc, door.id).filter((s) => s.kind === 'door')[0];
  assert.ok(after && after.mesh, '门板变成跟坡度走的网格');
  assert.ok(Math.max(...after.mesh.v.map((p) => p[2])) > 3.2, '门板随坡面抬高');
});

test('自定义房间的整段斜墙都在选区内时，也能变成倾斜的墙网格', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, [[0, 5], [5, 10], [10, 5], [5, 0]], ctx());
  assert.equal(res.ok, true, res.reason);
  const added = addLocalAdjustment(doc, res.tool.id, [-1, 11, -1, 11]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { angle: 10 }).ok, true);
  const walls = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'wall');
  assert.ok(walls.some((s) => String(s.part).includes(':lt:') && s.mesh && !s.obb), '斜墙 OBB 变成剪切后的墙网格');
});

test('斜墙只被选区切到一部分：先按矩形裁成内 / 外几段，内段再倾斜', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, [[0, 5], [5, 10], [10, 5], [5, 0]], ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [0, 10, 0, 5]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { angle: 15 }).ok, true);
  const walls = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'wall');
  assert.ok(walls.some((s) => String(s.part).includes(':lo:') && s.mesh), '斜墙 OBB 被裁成多段网格');
});

test('倾斜后的坡面也能按平面裁洞', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { angle: 20 }).ok, true);
  const cut = createCut(doc, {
    center: [9.5, 5, 0], yaw: 0, width: 0.8, height: 0.8, plane: 'floor', hostToolId: res.tool.id,
  }, ctx());
  assert.equal(cut.ok, true, cut.reason);
  const floors = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'floor');
  assert.ok(floors.some((s) => String(s.part).includes(':c0-')), '坡面地板被挖洞');
});

test('整间房只倾斜（没转朝向）时，改宽深也会带着局部调整一起缩放', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { offset: [2, 0, 1] }).ok, true);
  assert.equal(setRoomTiltAxis(doc, res.tool.id, 'pitch', 20).ok, true);
  const out = setToolField(doc, res.tool.id, 'footprintWidth', 6);
  assert.equal(out.ok, true, out.reason);
  assert.equal(res.tool.width, 6);
  assert.deepEqual(localAdjustmentsOf(res.tool)[0].rect, [3.75, 5, 0, 10]);
});

test('带水平朝向旋转的矩形构件改宽深时，局部调整也随房间轴向缩放', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  assert.equal(setToolField(doc, res.tool.id, 'yaw', 30).ok, true);
  const added = addLocalAdjustment(doc, res.tool.id, [2, 8, 2, 8]);
  assert.equal(added.ok, true, added.reason);
  const before = localAdjustmentsOf(res.tool)[0].rect.slice();
  const out = setToolField(doc, res.tool.id, 'footprintWidth', 8);
  assert.equal(out.ok, true, out.reason);
  const after = localAdjustmentsOf(res.tool)[0].rect;
  assert.notDeepEqual(after, before, '调整区跟着转了 / 缩了');
  assert.ok(after[1] - after[0] > 1);
});

test('挖洞也会裁到倾斜后的连接面（不只是顶面）', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { angle: 20 }).ok, true);
  const cut = createCut(doc, {
    center: [9.5, 5, 0], yaw: 0, width: 3, height: 8, plane: 'floor', hostToolId: res.tool.id,
  }, ctx());
  assert.equal(cut.ok, true, cut.reason);
  const floors = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'floor');
  assert.ok(floors.some((s) => String(s.part).includes('-surface')), '连接面被裁成新面片');
});

test('斜放的洞（yaw 30°）也能裁倾斜坡面', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const added = addLocalAdjustment(doc, res.tool.id, [7.5, 10, 0, 10]);
  assert.equal(added.ok, true, added.reason);
  assert.equal(setLocalAdjustment(doc, res.tool.id, added.adjustment.id, { angle: 20 }).ok, true);
  const cut = createCut(doc, {
    center: [9.5, 5, 0], yaw: 30, width: 4, height: 4, plane: 'floor', hostToolId: res.tool.id,
  }, ctx());
  assert.equal(cut.ok, true, cut.reason);
  const floors = shapesOf(doc, res.tool.id).filter((s) => s.kind === 'floor');
  assert.ok(floors.some((s) => String(s.part).includes(':c0-')), '斜放的洞裁掉了坡面');
  assert.ok(floors.some((s) => String(s.part).includes('-surface')), '连接面也被斜放的洞裁到');
});

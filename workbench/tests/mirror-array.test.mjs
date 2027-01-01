// 镜像 / 阵列（PLAN §10.3.6）：镜像只翻参数（门窗跟着宿主）；阵列复制编号接续、每份可单独再编辑。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createRoom, createCorridor, createDoor, mirrorToolsInPlace, mirrorToolCopies, arrayTools,
  findTool, hostedTools, toolUnion, setToolField, attachDoor, hostSides, doorsOn,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [0, 60, 0, 60, 0, 12], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T03', name: '镜像阵列', version: 1 },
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

const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;
const round = (v) => Math.round(v * 100) / 100;

test('就地镜像房间：外形不变，门换到另一侧、仍在墙上、不开洞', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 10, x1: 18, y0: 10, y1: 16 }, ctx());
  assert.equal(room.ok, true, room.reason);
  const before = toolUnion(doc, room.tool.id).map(round);
  const shapeCount = doc.birdseye.shapes.length;
  // 把门挪到南墙 20% 处（远离中心），镜像后应该到 80%
  const door = hostedTools(doc, room.tool.id)[0];
  assert.equal(door.type, 'mechdoor', '新房间默认门是可交互门');
  const moved = attachDoor(doc, door.id, room.tool.id, door.host.side, 0, 0.2);
  assert.equal(moved.ok, true, moved.reason);
  assert.ok(near(door.t, 0.2, 0.01), `门在 t=${door.t}`);

  const out = mirrorToolsInPlace(doc, [room.tool.id], 'x');
  assert.equal(out.ok, true, out.reason);
  assert.ok(near(door.t, 0.8, 0.02), `镜像后门 t=${door.t}（应在 0.8 附近）`);
  assert.equal(door.host.tool, room.tool.id, '门还挂在同一间房上');
  assert.deepEqual(toolUnion(doc, room.tool.id).map(round), before, '房间外形逐值不变');
  assert.equal(doc.birdseye.shapes.length, shapeCount, '就地镜像不新增构件');
  const onSide = hostedTools(doc, room.tool.id).filter((item) => item.host.side === door.host.side && Number(item.host.seg || 0) === 0);
  assert.equal(onSide.length, 1, '墙上仍只有这一扇门');
});

test('就地镜像：多件绕整组中心翻（左右对调），件数不变', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 4, x1: 10, y0: 4, y1: 10 }, ctx());
  const b = createRoom(doc, { x0: 14, x1: 20, y0: 4, y1: 10 }, ctx());
  const ua0 = toolUnion(doc, a.tool.id).map(round);
  const ub0 = toolUnion(doc, b.tool.id).map(round);
  const count = doc.birdseye.tools.length;
  const out = mirrorToolsInPlace(doc, [a.tool.id, b.tool.id], 'x');
  assert.equal(out.ok, true, out.reason);
  const ua1 = toolUnion(doc, a.tool.id).map(round);
  const ub1 = toolUnion(doc, b.tool.id).map(round);
  // 整组中心 x = 12：A（4–10）应落到 14–20 的位置
  assert.deepEqual(ua1, ub0);
  assert.deepEqual(ub1, ua0);
  assert.equal(doc.birdseye.tools.length, count, '件数不变');
});

test('就地镜像通道：折线翻面、坡度（z）保留', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[4, 30, 0], [10, 30, 2], [16, 30, 2]], ctx({ width: 2.4 }));
  assert.equal(res.ok, true, res.reason);
  const tool = findTool(doc, res.tool.id);
  const before = tool.path.map((p) => p.slice());
  const box = toolUnion(doc, res.tool.id);
  const cy = (box[2] + box[3]) / 2;
  const out = mirrorToolsInPlace(doc, [res.tool.id], 'y');
  assert.equal(out.ok, true, out.reason);
  assert.equal(tool.path.length, before.length);
  tool.path.forEach((p, i) => {
    assert.ok(near(p[1], 2 * cy - before[i][1], 1e-2), `第 ${i} 点 y 镜像`);
    assert.ok(near(p[0], before[i][0], 1e-6), 'x 不变');
    assert.ok(near(p[2], before[i][2], 1e-6), 'z（坡度）保留');
  });
});

test('镜像：只选门窗不收（要连宿主一起选）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 10, x1: 18, y0: 10, y1: 16 }, ctx());
  const door = createDoor(doc, [14, 9.85], 'x', ctx());
  assert.equal(door.ok, true, door.reason);
  const mirror = mirrorToolsInPlace(doc, [door.tool.id], 'x');
  assert.equal(mirror.ok, false);
  assert.match(mirror.reason, /宿主/);
  const copies = mirrorToolCopies(doc, [door.tool.id], 'x');
  assert.equal(copies.ok, false);
  assert.match(copies.reason, /宿主/);
  const array = arrayTools(doc, [door.tool.id], { count: 2, dx: 4 });
  assert.equal(array.ok, false);
  assert.match(array.reason, /宿主/);
  assert.equal(room.ok, true);
});

test('镜像复制：两间房绕中线复制到另一侧（对称半区），原件不动', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 4, x1: 10, y0: 4, y1: 10 }, ctx());
  const b = createRoom(doc, { x0: 14, x1: 20, y0: 4, y1: 10 }, ctx());
  const ua0 = toolUnion(doc, a.tool.id).map(round);
  const count = doc.birdseye.tools.length;
  const out = mirrorToolCopies(doc, [a.tool.id, b.tool.id], 'x');
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.ids.length, 2, '复制出两件');
  assert.equal(doc.birdseye.tools.length, count + 4, '多出 2 间房 + 2 扇随宿主的门');
  assert.deepEqual(toolUnion(doc, a.tool.id).map(round), ua0, '原件不动');
  // 副本应该落在另一侧（A 副本在 x 14–20 一带）
  const ca = toolUnion(doc, out.ids[0]).map(round);
  assert.ok(ca[0] > 20 - 0.5, `A 的副本翻到选区外沿之外：${ca}`);
});

test('镜像复制：单件也是贴边翻到外侧（不压在自己身上）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 10, x1: 18, y0: 10, y1: 16 }, ctx());
  const count = doc.birdseye.tools.length;
  const out = mirrorToolCopies(doc, [room.tool.id], 'x');
  assert.equal(out.ok, true, out.reason);
  assert.equal(doc.birdseye.tools.length, count + 2, '房间 + 门各多一件');
  const union = toolUnion(doc, out.ids[0]);
  assert.ok(union[0] >= 18 - 0.5, `副本在原件右侧之外：${union}`);
  assert.ok(union[0] <= union[1]);
});

test('阵列：3 份副本、编号不冲突、每份带自己的门、改一份不影响别人', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 4, x1: 10, y0: 4, y1: 10 }, ctx());
  const out = arrayTools(doc, [room.tool.id], { count: 4, dx: 12, dy: 0 });
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.ids.length, 3, '3 份副本');
  const ids = [room.tool.id, ...out.ids];
  assert.equal(new Set(ids).size, 4, '工具 id 不重复');
  const shapeIds = doc.birdseye.shapes.map((s) => s.id);
  assert.equal(new Set(shapeIds).size, shapeIds.length, '构件 id 不重复');
  ids.forEach((id, index) => {
    const union = toolUnion(doc, id).map(round);
    assert.ok(near(union[0], 4 + index * 12, 0.05), `第 ${index} 份 x=${union[0]}`);
    assert.equal(hostedTools(doc, id).length, 1, `第 ${index} 份带一扇门`);
  });
  const target = ids[1];
  setToolField(doc, target, 'wallHeight', 5);
  assert.ok(near(findTool(doc, target).wallHeight, 5, 1e-6));
  assert.ok(near(findTool(doc, ids[2]).wallHeight, 3, 1e-6), '别的那份不受影响');
});

test('阵列：数量 / 间距非法时拒绝，数据不动', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 4, x1: 10, y0: 4, y1: 10 }, ctx());
  const count = doc.birdseye.tools.length;
  assert.match(arrayTools(doc, [room.tool.id], { count: 1, dx: 4 }).reason, /至少 2/);
  assert.match(arrayTools(doc, [room.tool.id], { count: 3, dx: 0, dy: 0 }).reason, /间距/);
  assert.equal(doc.birdseye.tools.length, count, '拒绝时不多建');
});

test('镜像复制出来的副本能再单独编辑（不是冻死的几何）', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 4, x1: 10, y0: 4, y1: 10 }, ctx());
  const b = createRoom(doc, { x0: 14, x1: 20, y0: 4, y1: 10 }, ctx());
  const out = mirrorToolCopies(doc, [a.tool.id, b.tool.id], 'x');
  assert.equal(out.ok, true, out.reason);
  const copyId = out.ids[0];
  const before = toolUnion(doc, copyId)[1] - toolUnion(doc, copyId)[0];
  setToolField(doc, copyId, 'footprintWidth', before + 2);
  const after = toolUnion(doc, copyId)[1] - toolUnion(doc, copyId)[0];
  assert.ok(near(after, before + 2, 0.05), `改宽度生效：${before} → ${after}`);
});

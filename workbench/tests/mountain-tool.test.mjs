// 山体工具重做 · 3b-1 共享层：新数据模型 / 物化（调生成器）/ 参数编辑 / 定稿与换一批 / 剔除挂接 / 老条目迁移。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TOOL_TYPES, TOOLS, toolById, createMountain, materializeTool, materializeAll, findTool,
  moveTool, resizeToolToAabb, setToolField, setMountainPath, rerollMountain,
  createPlatform, createCut, removeTool, duplicateTool, mirrorToolsInPlace, toolSummary,
  mountainBaseZ, DEFAULT_MOUNTAIN_HEIGHT, MOUNTAIN_FINALIZED_REASON,
} from '../src/shared/leveltools.js';
import { buildModel } from '../src/shared/model.js';
import { isMountainCutTool, mountainCutOf } from '../src/shared/cut.js';

function blankDoc(areas = [{ id: 'A1', aabb: [0, 60, 0, 60, 0, 30] }]) {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'M3B1', name: 'mountain-tool', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: JSON.parse(JSON.stringify(areas)),
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

const RECT = [[2, 2], [22, 2], [22, 18], [2, 18]];
const shapesOf = (doc, id) => doc.birdseye.shapes.filter((s) => s.tool === id);
const shapeOf = (doc, id) => shapesOf(doc, id)[0];

function makeMountain(ctx = {}, doc = blankDoc()) {
  const area = doc.areas[0];
  const res = createMountain(doc, RECT, { area, ...ctx });
  assert.equal(res.ok, true, res.reason);
  return { doc, area, tool: res.tool, shape: res.refs[0] };
}

function assertRound3(shape) {
  const lists = [shape.mesh.v, shape.collision.v, shape.plan, shape.polygon];
  for (const list of lists) {
    for (const pt of list) {
      for (const value of pt) {
        assert.equal(Math.round(value * 1000) / 1000, value, '坐标必须 3 位小数：' + value);
      }
    }
  }
}

// ---------------------------------------------------------------- 新建 / 默认参数

test('新建：默认参数（peak / height 8 / canyonGap null / peak 岩石 / seed 0 / seeds [0] / finalized false），物化出一条 mountain shape', () => {
  const { doc, tool, shape } = makeMountain();
  assert.equal(tool.type, 'mountain');
  assert.equal(tool.areaId, 'A1');
  assert.deepEqual(tool.polygon, RECT);
  assert.equal(tool.z, 0);
  assert.equal(DEFAULT_MOUNTAIN_HEIGHT, 8);
  assert.equal(tool.height, 8);
  assert.equal(tool.landform, 'peak');
  assert.equal(tool.canyonGap, null);
  assert.deepEqual(tool.rocks, { count: 2, size: 1 });
  assert.equal(tool.seed, 0);
  assert.deepEqual(tool.seeds, [0]);
  assert.equal(tool.finalized, false);
  assert.equal('slope' in tool, false, '旧 slope 不再写进工具条目');
  assert.equal('source' in tool, false);
  assert.equal('cuts' in tool, false, '不存 cuts（来自 doc 里的 cut）');

  const shapes = shapesOf(doc, tool.id);
  assert.equal(shapes.length, 1);
  assert.equal(shape.kind, 'mountain');
  assert.equal(shape.part, 'body');
  assert.equal(shape.rot, 0);
  assert.equal('slope' in shape, false, '旧 slope 不再写进 shape');
  assert.deepEqual(shape.polygon, RECT);
  assert.equal(shape.mountain.landform, 'peak');
  assert.equal(shape.mountain.height, 8);
  assert.equal(shape.mountain.seed, 0);
  assert.equal(shape.mountain.finalized, false);
  assert.deepEqual(shape.mountain.rocks, { count: 2, size: 1 });
  assert.equal(shape.mountain.canyonGap, null);
  assert.deepEqual(shape.mountain.cuts, []);
  assert.equal(shape.mountain.baseZ, 0);
  assert.equal(shape.mountain.top, shape.aabb[5]);
  assert.equal(shape.aabb[4], 0);
  assert.match(shape.mountain.paramsHash, /^[0-9a-f]{8}$/);
  assert.ok(shape.mesh.v.length > 0 && shape.mesh.t.length > 0);
  assert.ok(shape.collision.v.length > 0 && shape.collision.t.length > 0);
  assert.ok(shape.plan.length >= 3);
  assert.ok(shape.mountain.stats.blocks > 0);
  assert.ok(Array.isArray(shape.mountain.problems));
  assert.deepEqual(buildModel(doc).shapes.find((s) => s.id === shape.id).mountain, shape.mountain);
  assertRound3(shape);
});

test('各地貌默认岩石：ridge 2/1、mesa 1/1、cliff 2/1、canyon 1/1（canyon 缺省谷宽 0.35）', () => {
  const expect = {
    peak: [2, 1], ridge: [2, 1], mesa: [1, 1], cliff: [2, 1], canyon: [1, 1],
  };
  for (const [landform, rocks] of Object.entries(expect)) {
    const { tool } = makeMountain({ landform });
    assert.equal(tool.landform, landform);
    assert.deepEqual(tool.rocks, { count: rocks[0], size: rocks[1] }, landform);
    assert.equal(tool.canyonGap, landform === 'canyon' ? 0.35 : null, landform);
  }
});

test('工具表契约不变：山体仍在 TOOL_TYPES / TOOLS，id / label / glyph 不变', () => {
  assert.ok(TOOL_TYPES.includes('mountain'));
  const def = TOOLS.find((item) => item.id === 'mountain');
  assert.ok(def && toolById('mountain') === def);
  assert.equal(def.label, '山体');
  assert.equal(def.glyph, '⛰');
  assert.equal(def.cat, 'decor');
});

// ---------------------------------------------------------------- mountainBaseZ

test('mountainBaseZ：没有地面 → 0；有地面取采样点（顶点 + 边中点 + 形心）里的最低点', () => {
  const empty = blankDoc();
  assert.equal(mountainBaseZ(empty, RECT), 0);
  assert.equal(mountainBaseZ(null, RECT), 0);
  assert.equal(mountainBaseZ(empty, [[0, 0], [1, 0]]), 0, '点数不足 → 0');

  // 空地无区域工程：兜底 0
  const noArea = blankDoc([]);
  assert.equal(mountainBaseZ(noArea, RECT), 0);

  // 整块平台在 z=3：所有采样点都落在它上面 → 3
  const doc = blankDoc();
  const area = doc.areas[0];
  assert.equal(createPlatform(doc, { x0: 0, x1: 30, y0: 0, y1: 30 }, { area, z: 3 }).ok, true);
  assert.equal(mountainBaseZ(doc, RECT), 3);

  // 再叠一块小平台（顶点 (2,2) 处 z=5）：取最小值仍为 3
  assert.equal(createPlatform(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, { area, z: 5 }).ok, true);
  assert.equal(mountainBaseZ(doc, RECT), 3);

  // createMountain 用 mountainBaseZ 算 z
  const res = createMountain(doc, RECT, { area });
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.tool.z, 3);
  assert.equal(res.refs[0].aabb[4], 3);
});

// ---------------------------------------------------------------- 编辑重算

test('改 height / z / landform / canyonGap / rocks / 边界：每次都重算 mesh 与 mountain，paramsHash 跟着变', () => {
  const { doc, area, tool } = makeMountain({ height: 12 });
  const id = tool.id;
  const snap = () => shapeOf(doc, id);

  // height：mesh 重算、aabb 顶面跟 mountain.top 一致、z 不动
  const mesh0 = JSON.stringify(snap().mesh);
  const hash0 = snap().mountain.paramsHash;
  assert.equal(setToolField(doc, id, 'height', 20).ok, true);
  assert.equal(findTool(doc, id).height, 20);
  assert.equal(snap().mountain.height, 20);
  assert.notEqual(JSON.stringify(snap().mesh), mesh0);
  assert.notEqual(snap().mountain.paramsHash, hash0);
  assert.equal(snap().aabb[4], 0);
  assert.equal(snap().aabb[5], snap().mountain.top);

  // landform：peak → ridge
  const hashRidge = snap().mountain.paramsHash;
  assert.equal(setToolField(doc, id, 'landform', 'ridge').ok, true);
  assert.equal(snap().mountain.landform, 'ridge');
  assert.equal(snap().mountain.canyonGap, null);
  assert.notEqual(snap().mountain.paramsHash, hashRidge);

  // landform：切 canyon → canyonGap 缺省 0.35；canyonGap 只接受 0.20 / 0.35 / 0.50
  assert.equal(setToolField(doc, id, 'landform', 'canyon').ok, true);
  assert.equal(findTool(doc, id).canyonGap, 0.35);
  assert.equal(snap().mountain.canyonGap, 0.35);
  const hashCanyon = snap().mountain.paramsHash;
  assert.equal(setToolField(doc, id, 'canyonGap', 0.2).ok, true);
  assert.equal(snap().mountain.canyonGap, 0.2);
  assert.notEqual(snap().mountain.paramsHash, hashCanyon);
  assert.equal(setToolField(doc, id, 'canyonGap', 0.4).ok, false, '0.4 不接受');
  assert.equal(findTool(doc, id).canyonGap, 0.2);
  assert.equal(setToolField(doc, id, 'landform', 'mesa').ok, true, '切走置 null');
  assert.equal(findTool(doc, id).canyonGap, null);
  assert.equal(setToolField(doc, id, 'canyonGap', 0.5).ok, false, '非峡谷不接受谷宽');

  // rocks：count 0..3 整数 / size 0..2 整数，重算岩石
  const rocksBefore = snap().mountain.stats.rocks;
  assert.equal(setToolField(doc, id, 'rocks.count', 3).ok, true);
  assert.equal(setToolField(doc, id, 'rocks.size', 2).ok, true);
  assert.deepEqual(findTool(doc, id).rocks, { count: 3, size: 2 });
  assert.deepEqual(snap().mountain.rocks, { count: 3, size: 2 });
  assert.ok(snap().mountain.stats.rocks >= rocksBefore);
  assert.equal(setToolField(doc, id, 'rocks.count', 99).ok, true);
  assert.equal(findTool(doc, id).rocks.count, 3, '夹到 3');
  assert.equal(setToolField(doc, id, 'rocks.size', -5).ok, true);
  assert.equal(findTool(doc, id).rocks.size, 0, '夹到 0');
  assert.deepEqual(snap().mountain.rocks, { count: 3, size: 0 });

  // z：整块抬高，mesh 顶点 z 全部 +dz
  const beforeZ = snap().mesh.v.map((q) => q[2]);
  assert.equal(setToolField(doc, id, 'z', 4).ok, true);
  assert.equal(snap().mountain.baseZ, 4);
  assert.equal(snap().aabb[4], 4);
  assert.equal(snap().aabb[5], snap().mountain.top);
  assert.equal(snap().mesh.v.length, beforeZ.length);
  for (let i = 0; i < beforeZ.length; i += 1) {
    assert.ok(Math.abs(snap().mesh.v[i][2] - beforeZ[i] - 4) < 0.002, 'z 整体 +4');
  }

  // 改边界：polygon 换掉、mesh / plan 重算
  const meshBeforePath = JSON.stringify(snap().mesh);
  const hashBeforePath = snap().mountain.paramsHash;
  assert.equal(setMountainPath(doc, id, [[4, 4], [34, 4], [34, 24], [4, 24]], area).ok, true);
  assert.deepEqual(findTool(doc, id).polygon, [[4, 4], [34, 4], [34, 24], [4, 24]]);
  assert.deepEqual(snap().polygon, [[4, 4], [34, 4], [34, 24], [4, 24]]);
  assert.notEqual(JSON.stringify(snap().mesh), meshBeforePath);
  assert.notEqual(snap().mountain.paramsHash, hashBeforePath);
  assert.equal(findTool(doc, id).height, 20, '改边界不动 height');
  assert.equal(findTool(doc, id).z, 4, '改边界不动 z');
  assertRound3(snap());
});

// ---------------------------------------------------------------- 换一批

test('换一批 rerollMountain：seed 确定性 +1（不用随机数）、seeds 只留最近 5 个且当前 seed 最后、定稿时拒绝', () => {
  const { doc, tool } = makeMountain();
  const id = tool.id;
  assert.deepEqual(findTool(doc, id).seeds, [0]);
  const hashes = [shapeOf(doc, id).mountain.paramsHash];
  for (let i = 1; i <= 7; i += 1) {
    const out = rerollMountain(doc, id);
    assert.equal(out.ok, true, out.reason);
    const t = findTool(doc, id);
    assert.equal(t.seed, i, '第 ' + i + ' 次换一批 seed = ' + i);
    assert.equal(t.seeds[t.seeds.length - 1], t.seed, '当前 seed 必须是最后一个');
    assert.ok(t.seeds.length <= 5, 'seeds 只留最近 5 个');
    assert.deepEqual(t.seeds, Array.from({ length: Math.min(i + 1, 5) }, (_, k) => i - Math.min(i + 1, 5) + 1 + k));
    assert.equal(shapeOf(doc, id).mountain.seed, i);
    hashes.push(shapeOf(doc, id).mountain.paramsHash);
  }
  assert.deepEqual(findTool(doc, id).seeds, [3, 4, 5, 6, 7]);
  assert.equal(new Set(hashes).size, hashes.length, '每次换一批参数指纹都变');

  // 确定性：两份相同文档各换 3 次 → 结果逐字节一致（含 seed / seeds / shape）
  const a = makeMountain();
  const b = makeMountain();
  for (let i = 0; i < 3; i += 1) {
    rerollMountain(a.doc, a.tool.id);
    rerollMountain(b.doc, b.tool.id);
  }
  assert.deepEqual(findTool(a.doc, a.tool.id).seeds, [0, 1, 2, 3]);
  assert.equal(JSON.stringify(shapesOf(a.doc, a.tool.id)), JSON.stringify(shapesOf(b.doc, b.tool.id)));

  // 定稿时拒绝，doc 逐字节不变
  assert.equal(setToolField(a.doc, a.tool.id, 'finalized', true).ok, true);
  const frozen = JSON.stringify(a.doc);
  const rejected = rerollMountain(a.doc, a.tool.id);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, '已定稿，先取消定稿');
  assert.equal(JSON.stringify(a.doc), frozen);
});

// ---------------------------------------------------------------- 定稿

test('定稿：改 height / z / landform / canyonGap / rocks / seed / 边界 / 缩放 / 换一批全部被拒，返回中文原因，doc 逐字节不变', () => {
  const { doc, area, tool } = makeMountain({ landform: 'canyon', height: 12 });
  const id = tool.id;
  assert.equal(setToolField(doc, id, 'finalized', true).ok, true);
  assert.equal(findTool(doc, id).finalized, true);
  assert.equal(shapeOf(doc, id).mountain.finalized, true);
  const frozen = JSON.stringify(doc);
  const attempts = [
    ['height', () => setToolField(doc, id, 'height', 15)],
    ['z', () => setToolField(doc, id, 'z', 2)],
    ['landform', () => setToolField(doc, id, 'landform', 'peak')],
    ['canyonGap', () => setToolField(doc, id, 'canyonGap', 0.5)],
    ['rocks.count', () => setToolField(doc, id, 'rocks.count', 3)],
    ['rocks.size', () => setToolField(doc, id, 'rocks.size', 2)],
    ['seed', () => setToolField(doc, id, 'seed', 9)],
    ['setMountainPath', () => setMountainPath(doc, id, [[4, 4], [28, 4], [28, 20], [4, 20]], area)],
    ['resize', () => resizeToolToAabb(doc, id, [2, 32, 2, 24, 0, 12])],
    ['reroll', () => rerollMountain(doc, id)],
  ];
  for (const [label, run] of attempts) {
    const res = run();
    assert.equal(res.ok, false, label + ' 应被拒绝');
    assert.equal(res.reason, '已定稿，先取消定稿', label + ' 的中文原因');
    assert.equal(JSON.stringify(doc), frozen, label + ' 被拒后 doc 逐字节不变');
  }
  assert.equal(MOUNTAIN_FINALIZED_REASON, '已定稿，先取消定稿');
});

test('定稿后整体平移仍然生效：只平移 mesh / collision / plan（不重新生成），aabb 与 paramsHash 更新', () => {
  const { doc, tool } = makeMountain({ height: 10 });
  const id = tool.id;
  assert.equal(setToolField(doc, id, 'finalized', true).ok, true);
  const before = JSON.parse(JSON.stringify(shapeOf(doc, id)));
  assert.equal(moveTool(doc, id, [3, -2, 0]), true);
  const t = findTool(doc, id);
  assert.deepEqual(t.polygon, [[5, 0], [25, 0], [25, 16], [5, 16]]);
  assert.equal(t.z, 0);
  assert.equal(t.finalized, true, '平移不改定稿状态');

  const shape = shapeOf(doc, id);
  assert.equal(shape.mountain.finalized, true);
  // mesh / collision / plan 逐顶点只差 (3, -2, 0)
  for (const key of ['mesh', 'collision']) {
    assert.equal(shape[key].v.length, before[key].v.length, key + ' 顶点数不变（没重算）');
    assert.equal(JSON.stringify(shape[key].t), JSON.stringify(before[key].t), key + ' 拓扑不变');
    for (let i = 0; i < before[key].v.length; i += 1) {
      const a = before[key].v[i];
      const b = shape[key].v[i];
      assert.ok(Math.abs(b[0] - a[0] - 3) <= 0.0010000001, key + ' x +3');
      assert.ok(Math.abs(b[1] - a[1] + 2) <= 0.0010000001, key + ' y -2');
      assert.ok(Math.abs(b[2] - a[2]) <= 0.0010000001, key + ' z 不变');
    }
  }
  assert.equal(shape.plan.length, before.plan.length);
  for (let i = 0; i < before.plan.length; i += 1) {
    assert.ok(Math.abs(shape.plan[i][0] - before.plan[i][0] - 3) <= 0.0010000001);
    assert.ok(Math.abs(shape.plan[i][1] - before.plan[i][1] + 2) <= 0.0010000001);
  }
  // aabb 跟着平移
  assert.ok(Math.abs(shape.aabb[0] - before.aabb[0] - 3) <= 0.0010000001);
  assert.ok(Math.abs(shape.aabb[1] - before.aabb[1] - 3) <= 0.0010000001);
  assert.ok(Math.abs(shape.aabb[2] - before.aabb[2] + 2) <= 0.0010000001);
  assert.ok(Math.abs(shape.aabb[3] - before.aabb[3] + 2) <= 0.0010000001);
  assert.equal(shape.aabb[4], before.aabb[4]);
  assert.equal(shape.aabb[5], before.aabb[5]);
  assert.deepEqual(shape.mountain.stats, before.mountain.stats, '统计不变 = 未重新生成');
  assert.deepEqual(shape.mountain.problems, before.mountain.problems);
  assert.notEqual(shape.mountain.paramsHash, before.mountain.paramsHash, 'paramsHash 随新 polygon 更新');
  assert.deepEqual(shape.polygon, t.polygon);
  // 平移后的生成结果 = 原结果平移：再平移第二次继续一致
  assert.equal(moveTool(doc, id, [1, 1, 0]), true);
  for (let i = 0; i < before.mesh.v.length; i += 1) {
    assert.ok(Math.abs(shape.mesh.v[i][0] - before.mesh.v[i][0] - 4) <= 0.0010000001);
    assert.ok(Math.abs(shape.mesh.v[i][1] - before.mesh.v[i][1] + 1) <= 0.0010000001);
  }
});

test('定稿后剔除变化仍然生效（对冻结生成结果做盒减法）；删掉剔除逐字节恢复', () => {
  const { doc, area, tool } = makeMountain({ height: 10 });
  const id = tool.id;
  assert.equal(setToolField(doc, id, 'finalized', true).ok, true);
  const before = JSON.parse(JSON.stringify(shapeOf(doc, id)));
  const cutRes = createCut(doc, { center: [12, 10, 0], width: 4, height: 2, yaw: 0 }, { area, hostToolId: id });
  assert.equal(cutRes.ok, true, cutRes.reason);
  const afterCut = shapeOf(doc, id);
  assert.equal(afterCut.mountain.finalized, true);
  assert.equal(afterCut.mountain.stats.cuts, 1);
  assert.equal(afterCut.mountain.stats.blocks, before.mountain.stats.blocks);
  assert.equal(afterCut.mountain.stats.rocks, before.mountain.stats.rocks);
  assert.notEqual(JSON.stringify(afterCut.mesh), JSON.stringify(before.mesh));
  assert.notEqual(JSON.stringify(afterCut.collision), JSON.stringify(before.collision));
  assert.notEqual(afterCut.mountain.paramsHash, before.mountain.paramsHash);
  assert.equal(afterCut.mountain.cuts.length, 1);
  assert.deepEqual(afterCut.mountain.cuts[0], { cx: 12, cy: 10, yaw: 0, w: 4, h: 2, depth: null });

  // 删掉剔除：定稿状态下仍重算回冻结时的结果（逐字节一致）
  removeTool(doc, cutRes.tool.id);
  const restored = shapeOf(doc, id);
  assert.equal(JSON.stringify(restored), JSON.stringify(before), '删掉剔除恢复无 cut 的冻结结果');
});

test('取消定稿立即按当前参数重算：解除后可改参数并重算', () => {
  const { doc, tool } = makeMountain({ height: 10 });
  const id = tool.id;
  assert.equal(setToolField(doc, id, 'finalized', true).ok, true);
  assert.equal(setToolField(doc, id, 'finalized', false).ok, true);
  assert.equal(findTool(doc, id).finalized, false);
  assert.equal(shapeOf(doc, id).mountain.finalized, false);
  const hashBefore = shapeOf(doc, id).mountain.paramsHash;
  const meshBefore = JSON.stringify(shapeOf(doc, id).mesh);
  assert.equal(setToolField(doc, id, 'height', 24).ok, true);
  assert.equal(shapeOf(doc, id).mountain.height, 24);
  assert.notEqual(shapeOf(doc, id).mountain.paramsHash, hashBefore);
  assert.notEqual(JSON.stringify(shapeOf(doc, id).mesh), meshBefore);
});

// ---------------------------------------------------------------- 剔除挂接

test('剔除挂接：createCut 允许宿主是山体；加 cut → mesh / collision 变、blocks / rocks 不变；删掉逐字节恢复', () => {
  const { doc, area, tool } = makeMountain({ height: 10 });
  const id = tool.id;
  const beforeJson = JSON.stringify(shapesOf(doc, id));
  const before = JSON.parse(JSON.stringify(shapeOf(doc, id)));
  const blocksBefore = before.mountain.stats.blocks;
  const rocksBefore = before.mountain.stats.rocks;
  const cutRes = createCut(doc, { center: [12, 10, 0], width: 5, height: 3, yaw: 0 }, { area, hostToolId: id });
  assert.equal(cutRes.ok, true, cutRes.reason);
  const cut = cutRes.tool;
  assert.deepEqual(cut.host, { tool: id });
  assert.equal(isMountainCutTool(cut, findTool(doc, id)), true);
  assert.equal(isMountainCutTool(cut, { id: 'OTHER', type: 'mountain' }), false);
  assert.deepEqual(mountainCutOf(cut), { cx: 12, cy: 10, yaw: 0, w: 5, h: 3, depth: Infinity });
  assert.equal('depth' in cut, false, '缺省 = 挖穿（不写 depth）');

  const afterCut = shapeOf(doc, id);
  assert.notEqual(JSON.stringify(afterCut.mesh), JSON.stringify(before.mesh), 'mesh 变');
  assert.notEqual(JSON.stringify(afterCut.collision), JSON.stringify(before.collision), 'collision 变');
  assert.equal(afterCut.mountain.stats.blocks, blocksBefore, 'blocks 不变');
  assert.equal(afterCut.mountain.stats.rocks, rocksBefore, 'rocks 不变');
  assert.equal(afterCut.mountain.stats.cuts, 1);
  assert.deepEqual(afterCut.mountain.cuts, [{ cx: 12, cy: 10, yaw: 0, w: 5, h: 3, depth: null }]);
  assert.notEqual(afterCut.mountain.paramsHash, before.mountain.paramsHash);
  assertRound3(afterCut);

  // 删掉剔除：走现有 materializeNeighborsAffected 链路恢复 → 与无 cut 结果逐字节相同
  const removed = removeTool(doc, cut.id);
  assert.equal(removed.ok, true);
  assert.equal(JSON.stringify(shapesOf(doc, id)), beforeJson, '删掉 cut 后与无 cut 结果逐字节相同');
});

test('山体剔除 depth：从山体底面往上挖的米数；非法深度拒绝且不留记录', () => {
  const { doc, area, tool } = makeMountain({ height: 12 });
  const id = tool.id;
  const before = JSON.parse(JSON.stringify(shapeOf(doc, id)));
  const bad = createCut(doc, { center: [12, 10, 0], width: 4, height: 2, depth: -1 }, { area, hostToolId: id });
  assert.equal(bad.ok, false);
  assert.equal(doc.birdseye.tools.filter((item) => item.type === 'cut').length, 0);
  assert.equal(JSON.stringify(shapeOf(doc, id)), JSON.stringify(before), '非法 depth 不改山体');

  const shallow = createCut(doc, { center: [12, 10, 0], width: 4, height: 2, depth: 1.5 }, { area, hostToolId: id });
  assert.equal(shallow.ok, true, shallow.reason);
  assert.equal(shallow.tool.depth, 1.5);
  assert.equal(mountainCutOf(shallow.tool).depth, 1.5);
  const afterShallow = JSON.parse(JSON.stringify(shapeOf(doc, id)));
  assert.equal(afterShallow.mountain.stats.cuts, 1);
  assert.equal(afterShallow.mountain.cuts[0].depth, 1.5);
  assert.notEqual(JSON.stringify(afterShallow.mesh), JSON.stringify(before.mesh));
  assertRound3(afterShallow);

  // 同位置再加一条挖穿剔除：与浅挖结果不同；删掉两条恢复
  const beforeJson = JSON.stringify(shapesOf(doc, id));
  const deep = createCut(doc, { center: [12, 10, 0], width: 4, height: 2 }, { area, hostToolId: id });
  assert.equal(deep.ok, true);
  const afterDeep = JSON.parse(JSON.stringify(shapeOf(doc, id)));
  assert.equal(afterDeep.mountain.stats.cuts, 2);
  assert.notEqual(JSON.stringify(afterDeep.mesh), JSON.stringify(afterShallow.mesh));
  removeTool(doc, shallow.tool.id);
  removeTool(doc, deep.tool.id);
  assert.equal(JSON.stringify(shapeOf(doc, id)), JSON.stringify(before));
});

// ---------------------------------------------------------------- 老条目迁移

test('老工程迁移：旧山体条目按新模型解释（peak / 旧 height 夹 3–30 / 旧 z / peak 岩石 / seed 0），迁移幂等', () => {
  const doc = blankDoc();
  doc.birdseye.tools.push(
    { id: 'MT1', type: 'mountain', areaId: 'A1', polygon: RECT, z: 0, height: 12, slope: 8, source: 'manual' },
    { id: 'MT2', type: 'mountain', areaId: 'A1', polygon: [[30, 30], [50, 30], [50, 46], [30, 46]], z: 2, height: 50, slope: 4, source: 'auto' },
    { id: 'MT3', type: 'mountain', areaId: 'A1', polygon: [[4, 34], [24, 34], [24, 50], [4, 50]], z: 0, height: 1, slope: 1 },
  );
  materializeAll(doc);
  const mt1 = findTool(doc, 'MT1');
  assert.deepEqual(mt1, {
    id: 'MT1', type: 'mountain', areaId: 'A1', polygon: RECT, z: 0, height: 12,
    landform: 'peak', canyonGap: null, rocks: { count: 2, size: 1 }, seed: 0, seeds: [0], finalized: false,
  });
  assert.equal('slope' in mt1, false);
  assert.equal('source' in mt1, false);
  const mt2 = findTool(doc, 'MT2');
  assert.equal(mt2.landform, 'peak');
  assert.equal(mt2.height, 30, '旧 height 夹到 30');
  assert.equal(mt2.z, 2, 'z 取旧 z');
  assert.equal(mt2.seed, 0);
  assert.deepEqual(mt2.seeds, [0]);
  assert.equal(mt2.finalized, false);
  assert.equal(findTool(doc, 'MT3').height, 3, '旧 height 夹到 3');
  for (const id of ['MT1', 'MT2', 'MT3']) {
    const shape = shapeOf(doc, id);
    assert.ok(shape, id + ' 重算出 shape');
    assert.equal(shape.kind, 'mountain');
    assert.equal(shape.mountain.landform, 'peak');
    assert.equal('slope' in shape, false);
    assert.ok(Array.isArray(shape.mesh.v) && shape.collision && shape.mountain.paramsHash);
    assertRound3(shape);
  }
  // 幂等：同一份 doc 再物化一次逐字节相同
  const once = JSON.stringify(doc);
  materializeAll(doc);
  assert.equal(JSON.stringify(doc), once, '迁移 + 重算幂等（逐字节相同）');
});

// ---------------------------------------------------------------- 确定性与坐标

test('确定性：同输入两次物化 shape 逐字节相同；paramsHash 稳定且随任一输入变化', () => {
  const a = makeMountain({ height: 12, landform: 'ridge' });
  const b = makeMountain({ height: 12, landform: 'ridge' });
  assert.equal(JSON.stringify(shapesOf(a.doc, a.tool.id)), JSON.stringify(shapesOf(b.doc, b.tool.id)));
  assert.equal(shapeOf(a.doc, a.tool.id).mountain.paramsHash, shapeOf(b.doc, b.tool.id).mountain.paramsHash);
  // 同文档再物化一次：shape 逐字节不变
  const before = JSON.stringify(a.doc.birdseye.shapes);
  materializeTool(a.doc, a.tool);
  assert.equal(JSON.stringify(a.doc.birdseye.shapes), before);

  // 任一生成输入变化 → 指纹变化
  const base = shapeOf(a.doc, a.tool.id).mountain.paramsHash;
  const variants = [
    ['height', 13], ['z', 1], ['landform', 'mesa'], ['rocks.count', 0], ['rocks.size', 2], ['seed', 1],
  ];
  for (const [field, value] of variants) {
    const { doc, tool } = makeMountain({ height: 12, landform: 'ridge' });
    assert.equal(setToolField(doc, tool.id, field, value).ok, true, field);
    assert.notEqual(shapeOf(doc, tool.id).mountain.paramsHash, base, field + ' 改了指纹');
  }
  // polygon 变化 → 指纹变化
  const { doc, area, tool } = makeMountain({ height: 12, landform: 'ridge' });
  assert.equal(shapeOf(doc, tool.id).mountain.paramsHash, base);
  assert.equal(setMountainPath(doc, tool.id, [[2, 2], [24, 2], [24, 18], [2, 18]], area).ok, true);
  assert.notEqual(shapeOf(doc, tool.id).mountain.paramsHash, base, 'polygon 改了指纹');
  // cuts 变化 → 指纹变化
  const withCut = makeMountain({ height: 12, landform: 'ridge' });
  assert.equal(shapeOf(withCut.doc, withCut.tool.id).mountain.paramsHash, base);
  assert.equal(createCut(withCut.doc, { center: [12, 10, 0], width: 3, height: 2 }, { area: withCut.area, hostToolId: withCut.tool.id }).ok, true);
  assert.notEqual(shapeOf(withCut.doc, withCut.tool.id).mountain.paramsHash, base, 'cuts 改了指纹');
});

test('坐标 3 位小数：canyon / 岩石 / 带朝向剔除下 mesh.v、collision.v、plan、polygon 都是 3 位小数', () => {
  const { doc, area, tool } = makeMountain({ landform: 'canyon', canyonGap: 0.5, height: 15 });
  assert.equal(setToolField(doc, tool.id, 'rocks.count', 3).ok, true);
  assert.equal(setToolField(doc, tool.id, 'rocks.size', 2).ok, true);
  assert.equal(createCut(doc, { center: [12.34567, 9.87654, 0], width: 2.7123, height: 1.9876, yaw: 33.3333 }, { area, hostToolId: tool.id }).ok, true);
  const shape = shapeOf(doc, tool.id);
  assert.equal(shape.mountain.stats.cuts, 1);
  assertRound3(shape);
  assert.deepEqual(buildModel(doc).shapes.find((s) => s.id === shape.id).mesh, shape.mesh);
});

// ---------------------------------------------------------------- 复制 / 镜像

test('duplicateTool 复制全部字段（含 seeds / finalized）；就地镜像定稿山体被拒，非定稿照常镜像', () => {
  const { doc, tool } = makeMountain({ height: 10 });
  assert.equal(tool.seed, 0);
  assert.equal(rerollMountain(doc, tool.id).ok, true);
  assert.equal(setToolField(doc, tool.id, 'rocks.size', 2).ok, true);
  assert.equal(setToolField(doc, tool.id, 'finalized', true).ok, true);
  const frozen = JSON.stringify(doc);
  const mirrorBlocked = mirrorToolsInPlace(doc, [tool.id], 'x');
  assert.equal(mirrorBlocked.ok, false);
  assert.equal(mirrorBlocked.reason, MOUNTAIN_FINALIZED_REASON);
  assert.equal(JSON.stringify(doc), frozen, '被拒后 doc 不变');

  const dup = duplicateTool(doc, tool.id);
  assert.ok(dup && dup.tool && dup.tool.id !== tool.id);
  assert.equal(dup.tool.seed, 1);
  assert.deepEqual(dup.tool.seeds, [0, 1]);
  assert.deepEqual(dup.tool.rocks, { count: 2, size: 2 });
  assert.equal(dup.tool.finalized, true);
  assert.equal(dup.tool.height, 10);
  assert.equal(dup.refs.length, 1);
  assert.equal(dup.refs[0].kind, 'mountain');
  assert.equal(dup.refs[0].mountain.finalized, true);
  assert.deepEqual(dup.refs[0].mountain.seeds, undefined, 'seeds 存工具条目，不在 shape.mountain 里');

  // 非定稿镜像照常可用，字段保留
  const live = makeMountain({ height: 10 });
  assert.equal(rerollMountain(live.doc, live.tool.id).ok, true);
  assert.equal(mirrorToolsInPlace(live.doc, [live.tool.id], 'x').ok, true);
  assert.equal(findTool(live.doc, live.tool.id).seed, 1);
  assert.deepEqual(findTool(live.doc, live.tool.id).seeds, [0, 1]);
  assert.equal(shapeOf(live.doc, live.tool.id).mountain.seed, 1);
});

// ---------------------------------------------------------------- 摘要

test('工具摘要输出新字段（地貌 / 谷宽 / 岩石 / 种子 / 定稿），不再输出 slope', () => {
  const { doc, tool } = makeMountain({ height: 12, landform: 'canyon', canyonGap: 0.35 });
  assert.equal(setToolField(doc, tool.id, 'finalized', true).ok, true);
  const summary = toolSummary(findTool(doc, tool.id));
  assert.match(summary, /4 条边/);
  assert.match(summary, /高 12 m/);
  assert.match(summary, /峡谷（谷宽 0.35）/);
  assert.match(summary, /岩石 1\/1/);
  assert.match(summary, /种子 0/);
  assert.match(summary, /已定稿/);
  assert.doesNotMatch(summary, /斜坡/);
});

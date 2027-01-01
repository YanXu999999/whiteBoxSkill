// TASK-058（地形批 1a）：山体工具与界面。
// 直接调 shared 模块验证工具表 / 建件 / 物化 / 改字段 / 缩放 / 复制 / 镜像 / 阵列 / 删除，
// 并用源码契约锁住 2D 按 polygon（描边）+ plan（实心）画、3D 走通用 shape.mesh 分支（不再走旧 mountainMesh 棱台）、
// 3D Shift 拖改 height 不改 z。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  TOOL_TYPES, TOOLS, toolById, DECOR_TYPES, isDecorType,
  createMountain, materializeTool, findTool, moveTool, resizeToolToAabb, setToolField,
  setMountainPath, duplicateTool, mirrorToolsInPlace, arrayTools, removeTool, toolSummary,
  mountainApex,
} from '../src/shared/leveltools.js';
import { buildModel, SHAPE_KINDS, DEFAULT_LEGEND, shapeColor } from '../src/shared/model.js';
import { TOOL_GROUPS, normalizeCreationDefaults, toolCreateCtx } from '../src/shared/creation-defaults.js';
import { sideHtml, KIND_LABEL } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const VIEW2D = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const VIEW3D = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const PANELS = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');

/** 截一段源码：从 from 起、到 to 前为止（任一端找不到就红）。 */
function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

function blankDoc(area = { id: 'A1', aabb: [0, 60, 0, 60, 0, 30] }) {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'M58', name: 'mountain', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(area))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}
const shapesOf = (doc, id) => doc.birdseye.shapes.filter((s) => s.tool === id);

function makeMountain(extra = {}) {
  const doc = blankDoc();
  const area = doc.areas[0];
  const res = createMountain(doc, [[2, 2], [22, 2], [22, 18], [2, 18]], { area, z: 0, height: 12, slope: 8, ...extra });
  assert.equal(res.ok, true, res.reason);
  return { doc, area, tool: res.tool, shape: res.refs[0] };
}

test('工具表：山体归装饰类（不进 DECOR_TYPES）、kind / 图例 / 左栏中文名 / 默认参数齐全', () => {
  assert.ok(TOOL_TYPES.includes('mountain'));
  const def = toolById('mountain');
  assert.ok(def && TOOLS.some((item) => item.id === 'mountain'));
  assert.equal(def.cat, 'decor');
  assert.equal(def.label, '山体');
  assert.equal(def.path, true);
  assert.equal(def.closed, true);
  // 山不进 DECOR_TYPES（不获得贴地 / 挂载行为）
  assert.equal(DECOR_TYPES.includes('mountain'), false);
  assert.equal(isDecorType('mountain'), false);
  assert.deepEqual(DECOR_TYPES, ['cylinder', 'cone', 'cube', 'stair', 'deck', 'wall', 'railing']);
  // 契约表
  assert.ok(SHAPE_KINDS.includes('mountain'));
  assert.equal(DEFAULT_LEGEND.mountain, '#4b5158');
  assert.equal(KIND_LABEL.mountain, '山体');
  assert.match(KIND_LABEL.mountain, /山/);
  // 默认参数组：山高 12 / 斜坡收边 8
  const group = TOOL_GROUPS.find((g) => g.id === 'mountain');
  assert.ok(group, '缺 mountain 默认参数组');
  assert.equal(group.fields.find((f) => f.key === 'height').def, 12);
  assert.equal(group.fields.find((f) => f.key === 'slope').def, 8);
  const defaults = normalizeCreationDefaults({ values: { 'mountain.height': 20, 'mountain.slope': 4 } });
  assert.deepEqual(toolCreateCtx('mountain', defaults), { height: 20, slope: 4 });
});

test('建山 → 物化恰好一条 mountain shape：mesh / collision / plan / mountain 落到 shape，buildModel 读得出（用例 1）', () => {
  const { doc, tool, shape } = makeMountain();
  assert.equal(tool.type, 'mountain');
  assert.deepEqual(tool.polygon, [[2, 2], [22, 2], [22, 18], [2, 18]]);
  assert.equal(tool.z, 0, '空工程没有地面：mountainBaseZ 兜底 0');
  assert.equal(tool.height, 12);
  // 新数据模型：地貌 / 峡谷谷宽 / 岩石档位 / 种子 / 定稿；旧 slope / source 不再写进工具条目
  assert.equal(tool.landform, 'peak');
  assert.equal(tool.canyonGap, null);
  assert.deepEqual(tool.rocks, { count: 2, size: 1 });
  assert.equal(tool.seed, 0);
  assert.deepEqual(tool.seeds, [0]);
  assert.equal(tool.finalized, false);
  assert.equal('slope' in tool, false);
  assert.equal('source' in tool, false);

  const shapes = shapesOf(doc, tool.id);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].kind, 'mountain');
  assert.equal(shapes[0].part, 'body');
  assert.equal(shapes[0].tool, tool.id);
  assert.equal(shapes[0].group, 'tool:' + tool.id);
  assert.deepEqual(shapes[0].polygon, [[2, 2], [22, 2], [22, 18], [2, 18]]);
  assert.equal('slope' in shapes[0], false);

  // 生成器产物落到 shape：mesh / collision / plan / mountain 摘要
  const s = shapes[0];
  assert.ok(Array.isArray(s.mesh.v) && s.mesh.v.length > 0);
  assert.ok(Array.isArray(s.mesh.t) && s.mesh.t.length > 0);
  assert.ok(Array.isArray(s.collision.v) && s.collision.v.length > 0);
  assert.ok(Array.isArray(s.collision.t) && s.collision.t.length > 0);
  assert.ok(Array.isArray(s.plan) && s.plan.length >= 3);
  for (const tri of s.mesh.t) assert.ok(tri.every((i) => i >= 0 && i < s.mesh.v.length));
  for (const tri of s.collision.t) assert.ok(tri.every((i) => i >= 0 && i < s.collision.v.length));
  // aabb 取生成器的 aabb：底面 = z，顶面 = mountain.top
  assert.equal(s.aabb[4], 0);
  assert.equal(s.aabb[5], s.mountain.top);
  assert.ok(s.mountain.top > 0);
  assert.equal(s.mountain.landform, 'peak');
  assert.equal(s.mountain.height, 12);
  assert.equal(s.mountain.seed, 0);
  assert.equal(s.mountain.finalized, false);
  assert.deepEqual(s.mountain.rocks, { count: 2, size: 1 });
  assert.equal(s.mountain.canyonGap, null);
  assert.deepEqual(s.mountain.cuts, []);
  assert.equal(s.mountain.baseZ, 0);
  assert.match(s.mountain.paramsHash, /^[0-9a-f]{8}$/);
  assert.equal(s.mountain.stats.verts, s.mesh.v.length);
  assert.equal(s.mountain.stats.tris, s.mesh.t.length);
  assert.equal(s.mountain.stats.collisionVerts, s.collision.v.length);
  assert.equal(s.mountain.stats.collisionTris, s.collision.t.length);
  assert.ok(s.mountain.stats.blocks > 0);
  assert.ok(Array.isArray(s.mountain.problems));
  // 坐标全部 3 位小数
  for (const list of [s.mesh.v, s.collision.v, s.plan, s.polygon]) {
    for (const pt of list) {
      for (const value of pt) assert.equal(Math.round(value * 1000) / 1000, value, '坐标必须 3 位小数：' + value);
    }
  }

  // 再物化一次不重复出件，id 不变，shape 逐字节相同（确定性）
  const before = JSON.stringify(shapesOf(doc, tool.id));
  materializeTool(doc, tool);
  assert.equal(shapesOf(doc, tool.id).length, 1);
  assert.equal(shapesOf(doc, tool.id)[0].id, shape.id);
  assert.equal(JSON.stringify(shapesOf(doc, tool.id)), before);

  // buildModel 透传 polygon / mesh / plan / collision / mountain；slope 退役（null）；颜色取图例（中性暗灰）
  const model = buildModel(doc);
  const ms = model.shapes.find((item) => item.id === shape.id);
  assert.deepEqual(ms.polygon, s.polygon);
  assert.deepEqual(ms.mesh, s.mesh);
  assert.deepEqual(ms.plan, s.plan);
  assert.deepEqual(ms.collision, s.collision);
  assert.deepEqual(ms.mountain, s.mountain);
  assert.equal(ms.slope, null);
  assert.equal(shapeColor(model, 'mountain'), '#4b5158');
  // 中性暗灰：三通道接近、整体偏暗
  const rgb = [1, 3, 5].map((i) => parseInt(DEFAULT_LEGEND.mountain.slice(i, i + 2), 16) / 255);
  assert.ok(Math.max(...rgb) - Math.min(...rgb) < 0.08);
  assert.ok(Math.max(...rgb) < 0.5);
});

test('建山口径：沿用自定义平台的最少 3 点 / 最小 0.25 m²，失败不留记录', () => {
  const doc = blankDoc();
  const area = doc.areas[0];
  const few = createMountain(doc, [[0, 0], [5, 0]], { area, z: 0 });
  assert.equal(few.ok, false);
  assert.match(few.reason, /山体至少要 3 个点/);
  const tiny = createMountain(doc, [[0, 0], [0.4, 0], [0.4, 0.4], [0, 0.4]], { area, z: 0 });
  assert.equal(tiny.ok, false);
  assert.match(tiny.reason, /0\.25 m²/);
  assert.equal(doc.birdseye.tools.length, 0);
  assert.equal(doc.birdseye.shapes.length, 0);
});

test('改字段：height 夹 3–30 改 aabb 顶面不改 z；地貌 / 谷宽 / 岩石 / z 改完重算；未知字段拒绝（用例 3 口径）', () => {
  const { doc, tool } = makeMountain();
  const top0 = shapesOf(doc, tool.id)[0].mountain.top;
  const hash0 = shapesOf(doc, tool.id)[0].mountain.paramsHash;

  assert.equal(setToolField(doc, tool.id, 'height', 20).ok, true);
  assert.equal(findTool(doc, tool.id).height, 20);
  assert.equal(findTool(doc, tool.id).z, 0, '改 height 不改 z');
  assert.equal(shapesOf(doc, tool.id)[0].aabb[4], 0);
  assert.equal(shapesOf(doc, tool.id)[0].aabb[5], shapesOf(doc, tool.id)[0].mountain.top);
  assert.ok(shapesOf(doc, tool.id)[0].aabb[5] > top0, '加高后顶面更高');
  assert.notEqual(shapesOf(doc, tool.id)[0].mountain.paramsHash, hash0);

  // height 夹到 3–30
  assert.equal(setToolField(doc, tool.id, 'height', 99).ok, true);
  assert.equal(findTool(doc, tool.id).height, 30);
  assert.equal(setToolField(doc, tool.id, 'height', 0).ok, true);
  assert.equal(findTool(doc, tool.id).height, 3);

  // 切峡谷：canyonGap 缺省 0.35；切走置 null
  assert.equal(setToolField(doc, tool.id, 'landform', 'canyon').ok, true);
  assert.equal(findTool(doc, tool.id).landform, 'canyon');
  assert.equal(findTool(doc, tool.id).canyonGap, 0.35);
  assert.equal(shapesOf(doc, tool.id)[0].mountain.landform, 'canyon');
  assert.equal(shapesOf(doc, tool.id)[0].mountain.canyonGap, 0.35);
  assert.equal(setToolField(doc, tool.id, 'canyonGap', 0.5).ok, true);
  assert.equal(findTool(doc, tool.id).canyonGap, 0.5);
  assert.equal(shapesOf(doc, tool.id)[0].mountain.canyonGap, 0.5);
  assert.equal(setToolField(doc, tool.id, 'canyonGap', 0.4).ok, false, '只接受 0.20 / 0.35 / 0.50');
  assert.equal(findTool(doc, tool.id).canyonGap, 0.5);
  assert.equal(setToolField(doc, tool.id, 'landform', 'ridge').ok, true);
  assert.equal(findTool(doc, tool.id).canyonGap, null);
  assert.equal(setToolField(doc, tool.id, 'landform', 'nope').ok, false);

  // 岩石档位：count 0..3 / size 0..2 整数
  assert.equal(setToolField(doc, tool.id, 'rocks.count', 3).ok, true);
  assert.equal(setToolField(doc, tool.id, 'rocks.size', 2).ok, true);
  assert.deepEqual(findTool(doc, tool.id).rocks, { count: 3, size: 2 });
  assert.deepEqual(shapesOf(doc, tool.id)[0].mountain.rocks, { count: 3, size: 2 });
  assert.equal(setToolField(doc, tool.id, 'rocks.count', 9).ok, true);
  assert.equal(findTool(doc, tool.id).rocks.count, 3);
  assert.equal(setToolField(doc, tool.id, 'rocks.size', -1).ok, true);
  assert.equal(findTool(doc, tool.id).rocks.size, 0);

  // z 改完整块跟着抬高
  assert.equal(setToolField(doc, tool.id, 'z', 2).ok, true);
  assert.equal(shapesOf(doc, tool.id)[0].aabb[4], 2);
  assert.equal(shapesOf(doc, tool.id)[0].mountain.baseZ, 2);
  assert.equal(shapesOf(doc, tool.id)[0].aabb[5], shapesOf(doc, tool.id)[0].mountain.top);

  assert.equal(setToolField(doc, tool.id, 'radius', 1).ok, false);
  assert.equal(setToolField(doc, tool.id, 'slope', 2).ok, false, '旧 slope 字段退役');
  assert.equal(findTool(doc, tool.id).height, 3);
});

test('缩放：只缩放底面多边形，height / z 不变；缩太小回滚（用例 4）', () => {
  const { doc, tool } = makeMountain();
  assert.equal(setToolField(doc, tool.id, 'height', 15).ok, true);
  assert.equal(setToolField(doc, tool.id, 'rocks.count', 1).ok, true);

  const out = resizeToolToAabb(doc, tool.id, [2, 42, 2, 34, 0, 15]);
  assert.equal(out.ok, true, out.reason);
  const t = findTool(doc, tool.id);
  assert.equal(t.height, 15);
  assert.equal(t.rocks.count, 1);
  assert.equal(t.z, 0);
  assert.deepEqual(t.polygon, [[2, 2], [42, 2], [42, 34], [2, 34]]);
  const s = shapesOf(doc, tool.id)[0];
  assert.deepEqual(s.polygon, [[2, 2], [42, 2], [42, 34], [2, 34]]);
  assert.equal(s.mountain.height, 15);
  assert.equal(s.aabb[4], 0);
  assert.equal(s.aabb[5], s.mountain.top);
  assert.equal(s.polygon.length, 4);

  const before = t.polygon.map((p) => p.slice());
  const hashBefore = shapesOf(doc, tool.id)[0].mountain.paramsHash;
  const bad = resizeToolToAabb(doc, tool.id, [2, 2.2, 2, 2.2, 0, 15]);
  assert.equal(bad.ok, false);
  assert.deepEqual(findTool(doc, tool.id).polygon, before);
  assert.equal(findTool(doc, tool.id).height, 15);
  assert.equal(findTool(doc, tool.id).z, 0);
  assert.equal(shapesOf(doc, tool.id)[0].mountain.paramsHash, hashBefore);
});

test('移动 / 改轮廓 / 镜像 / 复制 / 阵列 / 摘要 / 删除：山体分派链逐条可用', () => {
  const { doc, area, tool } = makeMountain();
  assert.equal(moveTool(doc, tool.id, [1, 2, 3]), true);
  assert.deepEqual(findTool(doc, tool.id).polygon, [[3, 4], [23, 4], [23, 20], [3, 20]]);
  assert.equal(findTool(doc, tool.id).z, 3);
  const moved = shapesOf(doc, tool.id)[0];
  assert.equal(moved.aabb[4], 3);
  assert.equal(moved.mountain.baseZ, 3);
  assert.equal(moved.aabb[5], moved.mountain.top);
  assert.ok(moved.mountain.top > 3);
  const movedHash = moved.mountain.paramsHash;

  // 改底面轮廓：只改 polygon，height / z / 地貌不动；重算出新的参数指纹
  const setOut = setMountainPath(doc, tool.id, [[3, 4], [23, 4], [23, 30], [3, 30]], area);
  assert.equal(setOut.ok, true, setOut.reason);
  assert.equal(findTool(doc, tool.id).height, 12);
  assert.equal(findTool(doc, tool.id).z, 3);
  assert.equal(findTool(doc, tool.id).landform, 'peak');
  assert.equal('slope' in findTool(doc, tool.id), false);
  assert.deepEqual(shapesOf(doc, tool.id)[0].polygon, [[3, 4], [23, 4], [23, 30], [3, 30]]);
  assert.notEqual(shapesOf(doc, tool.id)[0].mountain.paramsHash, movedHash);

  // 镜像（就地）
  const beforeMirror = findTool(doc, tool.id).polygon.map((p) => p.slice());
  assert.equal(mirrorToolsInPlace(doc, [tool.id], 'x').ok, true);
  const mirrored = findTool(doc, tool.id).polygon;
  assert.equal(mirrored.length, 4);
  assert.notDeepEqual(mirrored, beforeMirror);
  assert.equal(findTool(doc, tool.id).height, 12);
  assert.equal(findTool(doc, tool.id).z, 3);
  assert.deepEqual(shapesOf(doc, tool.id)[0].polygon, mirrored);

  // 复制：全部字段跟着走（含 rocks / seed / seeds / finalized）
  assert.equal(setToolField(doc, tool.id, 'rocks.count', 2).ok, true);
  const dup = duplicateTool(doc, tool.id);
  assert.ok(dup && dup.tool && dup.tool.id !== tool.id);
  assert.equal(dup.tool.type, 'mountain');
  assert.equal(dup.tool.height, 12);
  assert.equal(dup.tool.landform, 'peak');
  assert.deepEqual(dup.tool.rocks, { count: 2, size: 1 });
  assert.equal(dup.tool.seed, 0);
  assert.deepEqual(dup.tool.seeds, [0]);
  assert.equal(dup.tool.finalized, false);
  assert.equal('slope' in dup.tool, false);
  assert.equal(dup.refs.length, 1);
  assert.equal(dup.refs[0].kind, 'mountain');

  // 阵列
  const arr = arrayTools(doc, [tool.id], { count: 3, dx: 30 });
  assert.equal(arr.ok, true, arr.reason);
  assert.equal(doc.birdseye.tools.filter((item) => item.type === 'mountain').length, 4);

  // 摘要：输出新字段（地貌 / 岩石 / 种子），不再输出 slope
  const summary = toolSummary(findTool(doc, tool.id));
  assert.match(summary, /4 条边/);
  assert.match(summary, /高 12 m/);
  assert.match(summary, /山峰/);
  assert.match(summary, /岩石 2\/1/);
  assert.match(summary, /种子 0/);
  assert.doesNotMatch(summary, /斜坡/);

  // 删除
  const removed = removeTool(doc, tool.id);
  assert.equal(removed.removedTools, 1);
  assert.equal(shapesOf(doc, tool.id).length, 0);
});

test('尖心几何（3b-3b）：mountainApex 仍按面积质心；mountainInsetPolygon / DEFAULT_MOUNTAIN_SLOPE 已从 shared 删除', async () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.deepEqual(mountainApex(square), [5, 5]);
  assert.deepEqual(mountainApex([[0, 0], [4, 0], [0, 4]]), [4 / 3, 4 / 3]);
  // 3b-3b 收口：旧棱台内收几何（mountainInsetPolygon）与旧默认坡比（DEFAULT_MOUNTAIN_SLOPE）已删
  const lt = await import('../src/shared/leveltools.js');
  assert.equal(typeof lt.mountainInsetPolygon, 'undefined', 'mountainInsetPolygon 已删');
  assert.equal(typeof lt.DEFAULT_MOUNTAIN_SLOPE, 'undefined', 'DEFAULT_MOUNTAIN_SLOPE 已删');
  assert.equal(typeof lt.mountainApex, 'function', 'mountainApex 保留');
  assert.equal(typeof lt.DEFAULT_MOUNTAIN_HEIGHT, 'number', 'DEFAULT_MOUNTAIN_HEIGHT 保留');
});

test('2D / 3D 源码：2D 按 polygon（描边）+ plan（实心）画、3D 山体走通用 shape.mesh 分支（不再走 mountainMesh 旧棱台）（用例 2）', () => {
  const v2 = slice(VIEW2D, "if (shape.kind === 'mountain') {", '} else if (deck) {');
  assert.match(v2, /shape\.polygon/);
  assert.match(v2, /shape\.plan/);
  assert.match(v2, /<polygon class="s2-mountain-plan" points="\$\{pointStr\(fillPoly\)\}"/, 'plan 实心填充（图例色）');
  assert.match(v2, /<polygon class="s2-mountain-area" points="\$\{pointStr\(outer\)\}" fill="none"/, 'polygon 可编辑边界（只描边）');
  assert.match(v2, /ink\('accent'\)/, '区域边界描边用画布强调色');
  assert.doesNotMatch(v2, /mountainInsetPolygon/);
  assert.doesNotMatch(v2, /mountainApex/);
  // 渲染层 2D 不再引用旧棱台几何
  assert.doesNotMatch(VIEW2D, /mountainInsetPolygon/);
  assert.doesNotMatch(VIEW2D, /mountainApex/);
  assert.match(VIEW2D, /mountain: 0,/);

  // 3D：通用 shape.mesh 分支接住山体（meshShapeMesh），cut / 栏杆 / 楼梯 / obb / box 都排在它后面
  const v3 = slice(VIEW3D, 'function build(opts) {', 'buildCeilingPreviews();');
  assert.match(v3, /shape\.mesh && Array\.isArray\(shape\.mesh\.v\) && Array\.isArray\(shape\.mesh\.t\)/);
  assert.match(v3, /meshShapeMesh\(shape, color/);
  assert.doesNotMatch(v3, /mountainMesh\(/, 'build() 里不再调旧 mountainMesh');
  assert.doesNotMatch(v3, /shape\.kind === 'mountain'\) \{\s*\n\s*\/\/ 山体（TASK-058）/, '旧山体专用分支已删');
  const meshIdx = v3.indexOf('shape.mesh && Array.isArray(shape.mesh.v)');
  const cutIdx = v3.indexOf("shape.kind === 'cut') {");
  const boxIdx = v3.indexOf('boxMesh(shape.aabb, color,');
  assert.ok(meshIdx > 0 && cutIdx > meshIdx && boxIdx > meshIdx, '通用 mesh 分支必须排在 cut / box 之前');
  // 3b-3b 收口：旧 mountainMesh 已从 view3d.js 删除（源码 0 命中）
  assert.ok(!VIEW3D.includes('mountainMesh'), '旧 mountainMesh 已删');
  // 选中山体：虚线画区域边界 + DOM 顶点手柄（拖点 / 加点 / 删点）
  assert.match(VIEW3D, /shape\.kind === 'mountain' && Array\.isArray\(shape\.polygon\)/);
  assert.match(VIEW3D, /function repositionMountainHandles\(/);
  assert.match(VIEW3D, /function beginMountainHandleDrag\(/);
  assert.match(VIEW3D, /function moveMountainHandleDrag\(/);
  assert.match(VIEW3D, /MOUNTAIN_FINALIZED_REASON/);
});

test('3D Shift 拖改 height 不改 z（用例 3 源码契约）', () => {
  const mv = slice(MAIN, 'function applyMove(ref, delta) {', 'function undo() {');
  assert.match(mv, /moveToolRec\.type === 'mountain'/);
  assert.match(mv, /mountainHeightDrag/);
  const branch = slice(mv, '} else if (mountainHeightDrag) {', "} else if (ref.type === 'group' && toolIdFromGroup(ref.id)) {");
  assert.match(branch, /setToolField\(state\.doc, mountainId, 'height', curH \+ dz\)/);
  assert.doesNotMatch(branch, /'z'/);
  assert.doesNotMatch(branch, /moveTool\(/);
  // 3D 现有 Shift 手势仍把竖向位移交给 onMove（复用 lift 手势）
  assert.match(VIEW3D, /callbacks\.onMove\(lifted\.ref, \[0, 0, lifted\.dz\]\)/);
  // 高度区间按山体自身高度算
  assert.match(MAIN, /if \(tool\.type === 'mountain'\) \{\s*\n\s*const h = toolOwnHeight\(tool\) > 0/);
});

test('主控接线：建件 / 改轮廓 / 路径手柄 / 右栏字段都接山体', () => {
  const create = slice(MAIN, 'function createToolFromCanvas', '// ---------- 打开 / 保存 / 校验 ----------');
  assert.match(create, /payload\.tool === 'mountain'/);
  assert.match(create, /createMountain\(state\.doc, payload\.path, ctx\)/);
  assert.match(MAIN, /setMountainPath\(state\.doc, toolId, points, area\)/);
  const pathEdit = slice(MAIN, 'function applyPathEdit', 'function reselectToolShape');
  assert.match(pathEdit, /tool\.type !== 'mountain'/);
  const v2Path = slice(VIEW2D, 'function toolPathPoints(', 'function paintPathHandles(');
  assert.match(v2Path, /toolRec\.type === 'mountain'/);

  const panelBlock = slice(PANELS, "} else if (tool.type === 'mountain') {", "} else if (tool.type === 'wall' || tool.type === 'railing') {");
  assert.match(panelBlock, /toolField\('高度（米）', 'height'/);
  assert.match(panelBlock, /toolField\('底面标高 z（米）', 'z'/);
  assert.match(panelBlock, /data-field="landform"/);
  assert.match(panelBlock, /data-field="canyonGap"/);
  assert.match(panelBlock, /data-field="rocks\.count"/);
  assert.match(panelBlock, /data-field="rocks\.size"/);
  assert.match(panelBlock, /data-action="reroll-mountain"/);
  assert.match(panelBlock, /data-field="finalized"/);
  assert.match(panelBlock, /mountain\.problems|ms\.problems/, '生成提示逐条列出');
  assert.doesNotMatch(panelBlock, /DEFAULT_MOUNTAIN_SLOPE/);
  assert.doesNotMatch(panelBlock, /'slope'/);
  assert.doesNotMatch(PANELS, /DEFAULT_MOUNTAIN_SLOPE/);

  const { doc, shape } = makeMountain();
  const model = buildModel(doc);
  const html = sideHtml({
    model, doc, selection: { type: 'shape', id: shape.id },
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' }, sideTab: 'props',
  });
  assert.match(html, /工具 · 山体/);
  assert.match(html, /data-action="set-tool-field" data-field="height"/);
  assert.match(html, /data-action="set-tool-field" data-field="landform"/);
  assert.match(html, /data-action="reroll-mountain"/);
  assert.match(html, /data-action="set-tool-field" data-field="finalized"/);
  assert.doesNotMatch(html, /data-field="slope"/, '旧 slope 字段退役');
});

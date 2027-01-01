// TASK-062（地形批 1b）：水域标记 + 生成三步（清单 → 预览 → 写入）。
// 纯函数层、模型 / 编辑分派链、面板 / 2D / 3D / 主控 / IPC 契约逐条锁住。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

import * as leveltools from '../src/shared/leveltools.js';
import {
  TOOL_TYPES, TOOLS, WATER_COLOR, WATERFALL_COLOR, WATER_KINDS, WATER_KIND_LABEL, DEFAULT_WATER_WIDTH,
  WATERFALL_DROP_THRESHOLD, waterBodiesOf, findWaterBody, nextWaterBodyId, createWaterBody,
  setWaterBodyField, setWaterBodyPath, waterBodyAabb, waterBandOutline, waterFallPoint, waterFallPointOf, waterFallRecordsFromPaths,
  materializeTool, findTool,
} from '../src/shared/leveltools.js';
import { buildModel, SHAPE_KINDS, DEFAULT_LEGEND } from '../src/shared/model.js';
import {
  getRef, refAabb, setRefAabb, removeRef, duplicateRef, semanticProjection, geometryProjection,
} from '../src/shared/edit.js';
import {
  terrainContentHtml, sideHtml,
} from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const PANELS = read('../src/renderer/panels.js');
const MODEL = read('../src/shared/model.js');
const LEVELTOOLS = read('../src/shared/leveltools.js');
const ELECTRON_MAIN = read('../src/main/main.js');
const PRELOAD = read('../src/main/preload.js');
const BUILD_PACKAGE = readFileSync(new URL('../../scripts/build_package.py', import.meta.url), 'utf8');
const GEN_UE = readFileSync(new URL('../../scripts/gen_ue_blockout.py', import.meta.url), 'utf8');
const CONTENT_CLASSES = JSON.parse(readFileSync(new URL('../../scripts/content-classes.json', import.meta.url), 'utf8'));

function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

function blankDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'W62', name: 'water', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [{ id: 'A1', aabb: [0, 60, 0, 60, 0, 30] }],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

const rect = (x0, x1, y0, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const areaOf = (points) => {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
};

test('常量：水域 #3d6f9e / 瀑布 #2f5d8a；水域不进 TOOL_TYPES / TOOLS / SHAPE_KINDS / DEFAULT_LEGEND / 各类契约表', () => {
  assert.equal(WATER_COLOR, '#3d6f9e');
  assert.equal(WATERFALL_COLOR, '#2f5d8a');
  assert.deepEqual(WATER_KINDS, ['river', 'canal', 'pool', 'sea']);
  assert.deepEqual(Object.keys(WATER_KIND_LABEL).sort(), ['canal', 'pool', 'river', 'sea']);
  assert.equal(WATERFALL_DROP_THRESHOLD, 0.5);
  for (const kind of WATER_KINDS) {
    assert.equal(TOOL_TYPES.includes(kind), false, 'TOOL_TYPES 不得有 ' + kind);
    assert.equal(TOOLS.some((tool) => tool.id === kind || tool.id === 'water:' + kind), false);
    assert.equal(SHAPE_KINDS.includes(kind), false, 'SHAPE_KINDS 不得有 ' + kind);
    assert.equal(kind in DEFAULT_LEGEND, false, 'DEFAULT_LEGEND 不得有 ' + kind);
  }
  assert.equal(TOOL_TYPES.length, 21);
  assert.equal(LEVELTOOLS.includes("'mountain'"), true, '山体仍在工具表（批 1a 不变）');
  // TASK-064 §6-8：build_package 允许在其它位置出现水域字样（地形集合 / 规则调用），
  // 但可走面表 / 形状种类表 / 默认图例三张表里不得登记水域（精确到这三张表）。
  const bpShapeKinds = slice(BUILD_PACKAGE, 'SHAPE_KINDS = (', '\n)');
  const bpWalkable = slice(BUILD_PACKAGE, 'WALKABLE = {', '}');
  const bpLegend = slice(BUILD_PACKAGE, 'DEFAULT_LEGEND = {', '\n}');
  assert.ok(bpShapeKinds.includes('"mountain"') && bpShapeKinds.includes('"floor"'), 'SHAPE_KINDS 表应非空');
  assert.ok(bpWalkable.includes('"floor"') && bpWalkable.includes('"ramp"'), 'WALKABLE 表应非空');
  assert.ok(bpLegend.includes('"mountain"') && bpLegend.includes('"floor"'), 'DEFAULT_LEGEND 表应非空');
  assert.doesNotMatch(bpShapeKinds, /"river"|"canal"|"pool"|"sea"/, 'build_package SHAPE_KINDS 不加水域');
  assert.doesNotMatch(bpWalkable, /"river"|"canal"|"pool"|"sea"/, 'build_package WALKABLE 不加水域');
  assert.doesNotMatch(bpLegend, /"river"|"canal"|"pool"|"sea"/, 'build_package DEFAULT_LEGEND 不加水域');
  assert.doesNotMatch(GEN_UE, /"river"|"canal"|"pool"|"sea"/, 'KIND_MAP 不加水域');
  const json = JSON.stringify(CONTENT_CLASSES);
  assert.doesNotMatch(json, /waterBodies|"river"|"canal"|"pool"|"sea"/);
});

test('新建水域：河 / 渠折线 ≥ 2 点带 width，池 / 海多边形 ≥ 3 点带 level；无 source 字段；W1/W2 续号', () => {
  const doc = blankDoc();
  assert.deepEqual(waterBodiesOf(doc), []);
  assert.equal('waterBodies' in doc, false, '不改老文档');
  assert.equal(nextWaterBodyId(doc), 'W1');
  const river = createWaterBody(doc, 'river', [[0, 0, 2], [10, 0, 1.2]]);
  assert.equal(river.ok, true, river.reason);
  assert.equal(river.id, 'W1');
  assert.equal(river.body.width, DEFAULT_WATER_WIDTH);
  assert.equal('source' in river.body, false, '水域没有 source');
  assert.deepEqual(Object.keys(river.body).sort(), ['id', 'kind', 'note', 'path', 'width']);
  assert.equal(nextWaterBodyId(doc), 'W2');
  const pool = createWaterBody(doc, 'pool', rect(2, 8, 2, 8), { level: 1.5 });
  assert.equal(pool.ok, true, pool.reason);
  assert.equal(pool.body.level, 1.5);
  assert.deepEqual(Object.keys(pool.body).sort(), ['id', 'kind', 'level', 'note', 'polygon']);
  assert.equal(createWaterBody(doc, 'lake', [[0, 0, 0], [1, 0, 0]]).ok, false, '未知类型拒绝');
  assert.equal(createWaterBody(doc, 'river', [[0, 0, 0]]).ok, false, '河至少 2 点');
  assert.equal(createWaterBody(doc, 'canal', [[0, 0, 0], [1, 0, 0]]).ok, true);
  assert.equal(createWaterBody(doc, 'sea', [[0, 0], [1, 0]]).ok, false, '海至少 3 点');
  assert.equal(createWaterBody(doc, 'pool', rect(0, 2, 0, 2), { level: 0 }).ok, true);
});

test('改水域字段：width（河 / 渠）/ level（池 / 海）/ note；kind 不可改；坏值不改数据', () => {
  const doc = blankDoc();
  createWaterBody(doc, 'river', [[0, 0, 2], [10, 0, 2]], { width: 4 });
  createWaterBody(doc, 'pool', rect(2, 8, 2, 8), { level: 0 });
  assert.equal(setWaterBodyField(doc, 'W1', 'width', '6.5').ok, true);
  assert.equal(findWaterBody(doc, 'W1').width, 6.5);
  assert.equal(setWaterBodyField(doc, 'W1', 'width', '0').ok, false);
  assert.equal(setWaterBodyField(doc, 'W1', 'width', '-1').ok, false);
  assert.equal(setWaterBodyField(doc, 'W1', 'level', '1').ok, false, '河没有 level 字段');
  assert.equal(setWaterBodyField(doc, 'W2', 'level', '-2').ok, true);
  assert.equal(findWaterBody(doc, 'W2').level, -2);
  assert.equal(setWaterBodyField(doc, 'W2', 'width', '4').ok, false, '池没有 width 字段');
  assert.equal(setWaterBodyField(doc, 'W2', 'kind', 'sea').ok, false, 'kind 建成后不可改');
  assert.equal(setWaterBodyField(doc, 'W2', 'note', '后花园水池').ok, true);
  assert.equal(findWaterBody(doc, 'W2').note, '后花园水池');
  assert.equal(setWaterBodyField(doc, 'W2', 'note', '').ok, true);
  assert.equal('note' in findWaterBody(doc, 'W2'), false);
});

test('路径点编辑：setWaterBodyPath 河改 path 保留 z，池改 polygon；点数不足拒绝', () => {
  const doc = blankDoc();
  createWaterBody(doc, 'river', [[0, 0, 2], [10, 0, 2]], { width: 4 });
  createWaterBody(doc, 'pool', rect(2, 8, 2, 8), { level: 0 });
  const moved = setWaterBodyPath(doc, 'W1', [[1, 1, 2], [1, 10, 2], [9, 10, 2]]);
  assert.equal(moved.ok, true);
  assert.deepEqual(findWaterBody(doc, 'W1').path, [[1, 1, 2], [1, 10, 2], [9, 10, 2]]);
  assert.equal(setWaterBodyPath(doc, 'W1', [[0, 0, 0]]).ok, false);
  const poly = setWaterBodyPath(doc, 'W2', [[0, 0], [6, 0], [6, 6], [0, 6]]);
  assert.equal(poly.ok, true);
  assert.equal(findWaterBody(doc, 'W2').polygon.length, 4);
  assert.equal(setWaterBodyPath(doc, 'W2', [[0, 0], [1, 0]]).ok, false);
});

test('2D 带状：waterBandOutline 按 width 画带状多边形（不是细线）；aabb 按 path / polygon', () => {
  const body = { id: 'W1', kind: 'river', path: [[0, 0, 2], [10, 0, 2]], width: 4 };
  const ring = waterBandOutline(body.path, body.width);
  assert.ok(Array.isArray(ring) && ring.length === 4);
  assert.ok(Math.abs(areaOf(ring) - 40) < 1e-6, '10 m × 4 m 带状面积');
  assert.deepEqual(waterBodyAabb(body), [0, 10, 0, 0, 2, 2]);
  assert.equal(waterBandOutline(body.path, 0), null);
  const pool = { id: 'W2', kind: 'pool', polygon: rect(0, 10, 0, 5), level: 3 };
  assert.deepEqual([0, 10, 0, 5, 3, 3], waterBodyAabb(pool));
});

test('瀑布显示口径：相邻两点水位差 > 0.5 m 才出现（0.5 不算）', () => {
  const exact = waterFallRecordsFromPaths('W1', [[[0, 0, 2], [5, 0, 1.5]]], 4);
  assert.equal(exact.length, 0, '刚好 0.5 m 不算瀑布');
  const falls = waterFallRecordsFromPaths('W1', [[[0, 0, 2], [5, 0, 1.4], [10, 0, 1.0]]], 2);
  assert.equal(falls.length, 1);
  assert.equal(falls[0].atPoint, 0);
  assert.ok(Math.abs(falls[0].drop - 0.6) < 1e-9);
  assert.equal(falls[0].width, 2);
  assert.deepEqual(falls[0].point, [2.5, 0], '落点 = 落差段中点（TASK-063）');
});

test('瀑布落点（TASK-063）：point = 落差段中点（3 位小数 half away from zero），缺 point 回退中点，记录只增 point 字段', () => {
  const rec = waterFallRecordsFromPaths('W1', [[[0, 0, 2], [5, 0, 1.4]]], 4);
  assert.equal(rec.length, 1);
  assert.deepEqual(rec[0], { waterBodyId: 'W1', atPoint: 0, pathIndex: 0, drop: 0.6, width: 4, point: [2.5, 0] }, '既有四字段不变，只增 point');
  assert.deepEqual(waterFallPoint([0, 0], [0.125, 0.125]), [0.063, 0.063], '正数 half away from zero（0.0625 → 0.063，不是银行家舍入 0.062）');
  assert.deepEqual(waterFallPoint([0, 0], [-0.125, -0.125]), [-0.063, -0.063], '负数 half away from zero（-0.0625 → -0.063）');
  assert.deepEqual(waterFallPoint([-0.125, 0], [0, 0]), [-0.063, 0], '负零规范成 0');
  const many = waterFallRecordsFromPaths('W1', [[[0, 0, 2], [0.125, 0.125, 1.4], [-0.25, 0.125, 0.8], [0, 0.125, 0.2]]], 2);
  assert.deepEqual(many.map((f) => f.atPoint), [0, 1, 2]);
  assert.deepEqual(many.map((f) => f.point), [[0.063, 0.063], [-0.063, 0.125], [-0.125, 0.125]]);
  // 缺 point / 坏值：回退中点、不报错；有 point 时优先读它
  assert.deepEqual(waterFallPointOf({}, [0, 0, 2], [0.125, 0, 1.4]), [0.063, 0], '旧数据缺 point 回退中点');
  assert.deepEqual(waterFallPointOf({ point: null }, [0, 0, 2], [0.125, 0, 1.4]), [0.063, 0], 'point 为空回退中点');
  assert.deepEqual(waterFallPointOf({ point: ['x', 1] }, [0, 0, 2], [0.125, 0, 1.4]), [0.063, 0], 'point 坏值回退中点');
  assert.deepEqual(waterFallPointOf({ point: [3.25, -1.5] }, [0, 0, 2], [0.125, 0, 1.4]), [3.25, -1.5], '优先读记录里的 point');

  // 视图契约：2D 竖条 / 3D 竖面都读 point、3D 落差段拆两段半水面、阈值引用常量、L3 未使用导入已删
  const paint2d = slice(VIEW2D, 'function paintWaterBodies', 'function paintWaterHandles');
  assert.match(paint2d, /waterFallPointOf\(\{ point \}, a, b\)/, '2D 竖条按 point 定位');
  assert.match(paint2d, /waterfallSvg\(path, i, hit\.width, true, hit\.point\)/, '2D 预览读 preview.waterfalls[].point');
  assert.match(paint2d, /waterfallSvg\(path, fall\.atPoint, fall\.width, false, fall\.point\)/, '2D 非预览读 waterFallRecordsFromPaths().point');
  assert.match(paint2d, /WATERFALL_DROP_THRESHOLD \+ 1e-9/);
  assert.doesNotMatch(paint2d, /0\.5 \+ 1e-9/, 'L2：2D 预览分支不再写死 0.5');
  const build3d = slice(VIEW3D, 'function buildWater()', '/** 批 5（TASK-053 §6.1–6.5）');
  assert.match(build3d, /waterFallPointOf\(hit, path\[i\], path\[i \+ 1\]\)/, '3D 预览读 preview.waterfalls[].point');
  assert.match(build3d, /waterFallPointOf\(fall, path\[i\], path\[i \+ 1\]\)/, '3D 非预览读记录 point');
  assert.match(build3d, /addRibbon\(path\[i\], at, width, Number\(path\[i\]\[2\]\)/, '上游半段按起点水位');
  assert.match(build3d, /addRibbon\(at, path\[i \+ 1\], width, Number\(path\[i \+ 1\]\[2\]\)/, '下游半段按终点水位');
  assert.match(build3d, /addFall\(path\[i\], path\[i \+ 1\], at, hit\.width, path\[i\]\[2\], path\[i \+ 1\]\[2\]/, '3D 竖面挂在落点');
  assert.match(build3d, /waterFallPointOf\(\{ point \}, a, b\)/, '3D 竖面法向宽度按河宽挂在落点');
  assert.match(build3d, /WATERFALL_DROP_THRESHOLD \+ 1e-9/);
  assert.doesNotMatch(build3d, /0\.5 \+ 1e-9/, 'L2：3D 预览分支不再写死 0.5');
  assert.doesNotMatch(VIEW3D, /waterBandOutline/, 'L3：未使用的 waterBandOutline 导入已删');
});

test('跨语言同源：同一输入，JS waterFallRecordsFromPaths 与 Python compute_waterfalls 的 point 逐位一致（差 ≤ 1e-9）', () => {
  const repoRoot = new URL('../..', import.meta.url);
  const cases = [
    { id: 'W1', kind: 'river', width: 2, path: [[0, 0, 2], [5, 0, 1.4], [10, 0, 1.0]] },
    { id: 'W2', kind: 'canal', width: 3.5, path: [[0, 0, 2], [0.125, 0.125, 1.4], [-0.25, 0.125, 0.8], [0, 0.125, 0.2]] },
    { id: 'W3', kind: 'river', width: 4, path: [[1.25, -3.5, 1.2], [1.75, -2.5, 0.6], [2.5, -2.5, 0.6], [3.5, -1.5, 1.4]] },
  ];
  const payload = {
    bodies: cases.map((item) => ({ id: item.id, kind: item.kind, width: item.width })),
    geometry: Object.fromEntries(cases.map((item) => [item.id, { kind: item.kind, paths: [item.path] }])),
  };
  const code = [
    'import json, sys',
    'sys.path.insert(0, "scripts")',
    'import terrain_rules as tr',
    'data = json.load(sys.stdin)',
    'print(json.dumps(tr.compute_waterfalls(data["bodies"], data["geometry"])))',
  ].join('\n');
  const out = execFileSync('python', ['-c', code], {
    cwd: repoRoot, encoding: 'utf8',
    input: JSON.stringify(payload),
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  const pyFalls = JSON.parse(out);
  const jsFalls = cases.flatMap((item) => waterFallRecordsFromPaths(item.id, [item.path], item.width));
  assert.ok(jsFalls.length > 0, '测试输入必须有瀑布');
  assert.equal(jsFalls.length, pyFalls.length, '两侧瀑布条数一致');
  jsFalls.forEach((fall, index) => {
    const py = pyFalls[index];
    assert.equal(fall.waterBodyId, py.waterBodyId);
    assert.equal(fall.atPoint, py.atPoint);
    assert.equal(fall.point.length, 2);
    for (let k = 0; k < 2; k += 1) {
      assert.ok(Math.abs(fall.point[k] - py.point[k]) <= 1e-9, `落点第 ${k} 位差 ≤ 1e-9（JS=${fall.point[k]} / PY=${py.point[k]}）`);
      assert.equal(fall.point[k], py.point[k], '落点逐位相等');
    }
    assert.ok(Math.abs(fall.drop - py.drop) <= 1e-9, 'drop 一致');
  });
});

test('model：转发 waterBodies / terrain / 预览层（preview 只给渲染，不改 doc）', () => {
  const doc = blankDoc();
  createWaterBody(doc, 'river', [[0, 0, 2], [10, 0, 1.2]], { width: 4 });
  doc.terrain = { excluded: [{ polygon: rect(1, 2, 1, 2) }] };
  const before = JSON.stringify(doc);
  const model = buildModel(doc);
  assert.equal(model.waterBodies.length, 1);
  assert.equal(model.waterBodies[0].id, 'W1');
  assert.equal(model.waterBodies[0].width, 4);
  assert.deepEqual(model.terrain.excluded[0].polygon, rect(1, 2, 1, 2));
  assert.equal(model.preview, null);
  const preview = { tools: [], waterGeometry: { W1: { kind: 'river', paths: [[[0, 0, 2], [4, 0, 2]]] } }, waterfalls: [] };
  const pm = buildModel(doc, [], preview);
  assert.deepEqual(pm.preview.waterGeometry, preview.waterGeometry);
  assert.deepEqual(pm.preview.waterfalls, []);
  assert.equal(JSON.stringify(doc), before, 'buildModel / preview 不改 doc');
  const old = buildModel(blankDoc());
  assert.deepEqual(old.waterBodies, []);
  assert.equal(old.terrain, null);
});

test('edit.js 分派链：getRef / refAabb / setRefAabb / removeRef / duplicateRef 对水域逐条可用', () => {
  const doc = blankDoc();
  createWaterBody(doc, 'river', [[0, 0, 2], [10, 0, 2]], { width: 4 });
  const ref = { type: 'water', id: 'W1' };
  assert.equal(getRef(doc, ref), findWaterBody(doc, 'W1'));
  assert.deepEqual(refAabb(doc, ref), [0, 10, 0, 0, 2, 2]);
  const beforeSem = semanticProjection(doc);
  const beforeGeo = geometryProjection(doc);
  assert.equal(setRefAabb(doc, ref, [5, 15, 3, 3, 2, 2]), true);
  assert.deepEqual(findWaterBody(doc, 'W1').path, [[5, 3, 2], [15, 3, 2]], '移动只改 x/y，z 水位保留');
  assert.deepEqual(semanticProjection(doc), beforeSem, '水域属可编辑，不进不许变投影');
  assert.notDeepEqual(geometryProjection(doc), beforeGeo);
  const copy = duplicateRef(doc, ref);
  assert.deepEqual({ type: 'water', id: copy.id }, copy);
  assert.equal(copy.id, 'W2');
  assert.deepEqual(findWaterBody(doc, 'W2').path, [[6, 3, 2], [16, 3, 2]], '复制沿 +X 偏 1 m');
  assert.equal(removeRef(doc, ref), true);
  assert.equal(findWaterBody(doc, 'W1'), null);
});

test('山体重做（3b-3b）：自动补山退役收口——recordMountainExcluded / applyTerrainResultToDoc 已从 shared 删除', () => {
  // 3b-1 把它们改成空转桩；3b-3b 连同渲染层入口一起删掉（自动补山退役的收口）。
  assert.equal(typeof leveltools.applyTerrainResultToDoc, 'undefined', 'applyTerrainResultToDoc 已删除');
  assert.equal(typeof leveltools.recordMountainExcluded, 'undefined', 'recordMountainExcluded 已删除');
  assert.doesNotMatch(LEVELTOOLS, /export function applyTerrainResultToDoc/);
  assert.doesNotMatch(LEVELTOOLS, /export function recordMountainExcluded/);
  // 山体工具只剩自己的字段口径：老条目里的 slope / source 仍由物化时迁移清掉（见 mountain-tool.test.mjs）
});

test('左栏 / 右栏 HTML：水域入口与编辑面板已隐藏（数据与预览保留）、场景页无「生成地形」', () => {
  const doc = blankDoc();
  createWaterBody(doc, 'river', [[0, 0, 2], [10, 0, 2]], { width: 4 });
  createWaterBody(doc, 'pool', rect(2, 8, 2, 8), { level: 0 });
  const model = buildModel(doc);
  const content = terrainContentHtml({ model, tool: '', railTab: 'content', overlay: { state: 'off', on: false, floor: 1, layerRows: [] } });
  assert.doesNotMatch(content, /data-tool="water:/, '内容切页不出现水域入口');
  const scene = terrainContentHtml({ model, tool: '', railTab: 'scene', overlay: { state: 'off', on: false, floor: 1, layerRows: [] } });
  for (const kind of ['river', 'canal', 'pool', 'sea']) {
    assert.doesNotMatch(scene, new RegExp('data-tool="water:' + kind + '"'), '场景切页不再有水域入口 ' + kind);
  }
  assert.doesNotMatch(scene, /water-cat/, '水域组已隐藏');
  assert.doesNotMatch(scene, /data-action="generate-terrain"/, '生成地形入口已退役');
  assert.doesNotMatch(scene, /生成地形/);
  assert.doesNotMatch(scene, /data-tool-stub="terrain"/, '旧占位不再保留');

  const sideCtx = {
    model, doc, selection: { type: 'water', id: 'W1' }, selected: [],
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' }, sideTab: 'props',
  };
  const htmlRiver = sideHtml(sideCtx);
  assert.doesNotMatch(htmlRiver, /水域 W1 · 河/, '水域编辑面板已隐藏');
  assert.doesNotMatch(htmlRiver, /data-action="set-water-field"/, '不再提供水域字段编辑');
  assert.doesNotMatch(htmlRiver, /water-panel/, '不再出水域面板');
  const htmlPool = sideHtml({ ...sideCtx, selection: { type: 'water', id: 'W2' } });
  assert.doesNotMatch(htmlPool, /data-action="set-water-field"/, '水域字段编辑已隐藏');

  // 3b-3b：生成三步的弹窗 HTML 生成函数一并退役（自动补山入口收口）
  assert.doesNotMatch(PANELS, /terrainChecklistHtml|terrainPreviewHtml|terrainYieldHtml|TERRAIN_KEY_LABEL|terrain-gen/);
});

test('源码契约 · 2D / 3D：同一颜色常量、水域不透明填充、河 / 渠带状、预览虚线、只读不可编辑', () => {
  assert.match(LEVELTOOLS, /export const WATER_COLOR = '#3d6f9e'/);
  assert.match(LEVELTOOLS, /export const WATERFALL_COLOR = '#2f5d8a'/);
  assert.match(VIEW2D, /WATER_COLOR, WATERFALL_COLOR/);
  assert.match(VIEW2D, /from '\.\.\/shared\/leveltools\.js'/);
  assert.match(VIEW3D, /WATER_COLOR, WATERFALL_COLOR/);
  assert.match(VIEW3D, /from '\.\.\/shared\/leveltools\.js'/);
  assert.doesNotMatch(VIEW2D, /#3d6f9e|#2f5d8a/, '2D 不写死颜色值');
  assert.doesNotMatch(VIEW3D, /#3d6f9e|#2f5d8a/, '3D 不写死颜色值');

  const paint2d = slice(VIEW2D, 'function paintWaterBodies', 'function paintWaterHandles');
  assert.match(paint2d, /waterBandOutline\(path, width\)/, '河 / 渠按 width 画带状多边形');
  assert.match(paint2d, /fill="\$\{WATER_COLOR\}" fill-opacity="1"/, '水域不透明填充');
  assert.match(paint2d, /waterFallRecordsFromPaths/, '自动瀑布在 2D 出现');
  assert.match(paint2d, /stroke-dasharray="6 4"/, '预览虚线区分');
  assert.doesNotMatch(paint2d, /data-ref="water:/, '水域不可点选');
  assert.match(paint2d, /pointer-events="none"/, '水域只读预览，不接鼠标事件');
  const handles2d = slice(VIEW2D, 'function paintWaterHandles', '/** 触发区（TASK-051 §7.2-B3）');
  assert.doesNotMatch(handles2d, /data-path-kind="point"/, '水域路径手柄已隐藏');
  assert.match(handles2d, /return '';/, '水域手柄函数直接返回空');
  assert.match(VIEW2D, /function paintWaterHandles\(\)/);
  assert.match(VIEW2D, /paintWaterHandles\(\)/);

  const build3d = slice(VIEW3D, 'function buildWater\(\)', '/** 批 5（TASK-053 §6.1–6.5）');
  assert.match(build3d, /disposeGroup\(waterGroup\)/);
  assert.match(build3d, /WATER_COLOR/);
  assert.match(build3d, /WATERFALL_COLOR/);
  assert.match(build3d, /addRibbon\(/, '河 / 渠在 3D 铺成水平带');
  assert.match(build3d, /addFall\(/, '瀑布在 3D 画竖直水面');
  assert.match(build3d, /dashed: true/, '预览虚线');
  assert.match(build3d, /mesh\.userData = \{ ref: null, water: true \}/, '3D 水域只读预览，不可拾取');
  assert.doesNotMatch(build3d, /meshes\.push\(mesh\)/, '3D 水域不进拾取列表');
  assert.match(VIEW3D, /buildWater\(\);/, '建模 / 换配色都重建水域层');
  assert.match(VIEW3D, /new THREE\.Group\(\);\n  \/\*\* 水域（TASK-062）/, '独立 waterGroup');
});

test('源码契约 · 主控 / IPC：生成地形入口已退役（terrain:run / terrainRun / 三步弹窗 全 0 命中），水域链路保留', () => {
  // 水域链路照旧（不受退役影响）
  assert.match(MAIN, /if \(String\(payload\.tool \|\| ''\)\.startsWith\('water:'\)\) return createWaterFromCanvas\(payload\);/);
  assert.match(MAIN, /function createWaterFromCanvas\(payload\)/);
  assert.match(MAIN, /createWaterBody\(state\.doc, kind, points/);
  assert.match(MAIN, /onWaterPathEdit: \(waterId, points\) => applyWaterPathEdit\(waterId, points\)/);
  assert.match(MAIN, /function applyWaterPathEdit\(waterId, points\)/);
  assert.match(MAIN, /setWaterBodyPath\(state\.doc, waterId, points\)/);
  assert.match(MAIN, /if \(action === 'set-water-field'\)/);
  assert.match(MAIN, /setWaterBodyField\(state\.doc, state\.selection\.id, field, raw\)/);

  // 3b-3b 退役收口：旧「生成地形」入口、三步弹窗、自动补山写入 / 让位记录，在渲染层 / 面板 / shared / 主进程 / preload 全部清零
  const retired = [
    'generate-terrain', 'openTerrainGenerate', 'terrainRun', 'terrainRunDoc',
    'terrain:run', 'applyTerrainPreview', 'dropTerrainPreview', 'closeTerrainGenerate',
    'showTerrainModal', 'onTerrainChoice', 'terrainChecklistHtml', 'terrainPreviewHtml',
    'terrainYieldHtml', 'TERRAIN_KEY_LABEL', 'applyTerrainResultToDoc', 'recordMountainExcluded',
    'terrain-gen',
  ];
  const sources = { MAIN, PANELS, LEVELTOOLS, VIEW2D, VIEW3D, ELECTRON_MAIN, PRELOAD };
  for (const [name, text] of Object.entries(sources)) {
    for (const token of retired) {
      assert.ok(!text.includes(token), name + ' 仍残留旧地形生成标识符 ' + token);
    }
  }

  // 删除分支：不再写 terrain.excluded（山体删除走 removeTool 级联，见 mountain-cut.test.mjs）
  const singleDel = slice(MAIN, 'function deleteSelection(', 'function duplicateSelection()');
  assert.ok(!singleDel.includes('recordMountainExcluded') && !singleDel.includes('terrain.excluded'), '单删不再记让位');
  const batchDel = slice(MAIN, 'function deleteSelectionBatch()', 'function duplicateSelectionBatch()');
  assert.ok(!batchDel.includes('recordMountainExcluded') && !batchDel.includes('terrain.excluded'), '批删不再记让位');

  // 主进程 / preload：不再挂 terrain:run，也不再碰 terrain_rules.py（脚本只由打包脚本用）
  assert.ok(!ELECTRON_MAIN.includes('terrain_rules.py'), '主进程不再拼 terrain_rules.py');
  assert.ok(!MAIN.includes('terrain_rules.py'), '渲染层不自己拼脚本路径');
  assert.ok(BUILD_PACKAGE.includes('terrain_rules'), 'terrain_rules.py 仍由 build_package 使用');
});

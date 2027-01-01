// 山体联动（3b-3b）：A 山体平移 / 删除带动与级联剔除；D 死符号清零；E 地貌中文名单一来源；F 真中点与共线口径回归。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createMountain, createCut, findTool, moveTool, removeTool, materializeAll, setToolField, resizeToolToAabb,
  setMountainPath, setPolyPlatformPath, setPolyRoomPath, createPolyPlatform, createPolyRoom,
  MOUNTAIN_LANDFORMS, MOUNTAIN_LANDFORM_LABEL, DEFAULT_MOUNTAIN_HEIGHT, mountainApex,
} from '../src/shared/leveltools.js';
import { isMountainCutTool } from '../src/shared/cut.js';
import { buildModel } from '../src/shared/model.js';
import { sideHtml, terrainContentHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const LEVELTOOLS = read('../src/shared/leveltools.js');
const VIEW3D = read('../src/renderer/view3d.js');
const VIEW2D = read('../src/renderer/view2d.js');
const PANELS = read('../src/renderer/panels.js');
const MAIN = read('../src/renderer/main.js');
const ELECTRON_MAIN = read('../src/main/main.js');
const PRELOAD = read('../src/main/preload.js');
const INDEX_HTML = read('../src/renderer/index.html');

const POLY = [[5, 4], [20, 3], [27, 10], [21, 19], [9, 20], [4, 12]];
const POLY2 = [[32, 4], [47, 3], [54, 10], [48, 19], [36, 20], [31, 12]];

function blankDoc(area = { id: 'A1', aabb: [0, 60, 0, 60, 0, 30] }) {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'ML3B', name: 'mountain-link', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(area))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}
const shapeOfTool = (doc, toolId) => doc.birdseye.shapes.find((s) => s && s.tool === toolId) || null;

function makeMountain(extra = {}) {
  const doc = blankDoc();
  const res = createMountain(doc, POLY, { area: doc.areas[0], height: 12, ...extra });
  assert.equal(res.ok, true, res.reason);
  return { doc, area: doc.areas[0], tool: res.tool };
}

function makeCutMountain() {
  const { doc, area, tool } = makeMountain();
  const cut = createCut(doc, { center: [14, 10, 0], yaw: 0, width: 5, height: 3, hostToolId: tool.id }, { area });
  assert.equal(cut.ok, true, cut.reason);
  return { doc, area, tool, cut };
}

const sideOfShape = (doc, shapeId) => sideHtml({
  model: buildModel(doc),
  doc,
  selection: { type: 'shape', id: shapeId },
  stage: stageByNo(DEFAULT_STAGE),
  validation: { status: 'idle', at: '', message: '' },
  sideTab: 'props',
});

// ---------------------------------------------------------------------------
// A1 山体平移带动剔除
// ---------------------------------------------------------------------------

test('A1 山体平移带动剔除：cut.center / 薄片 / 山体 cuts 同步平移，移回逐字节恢复', () => {
  const { doc, tool, cut } = makeCutMountain();
  const beforeShape = JSON.parse(JSON.stringify(shapeOfTool(doc, tool.id)));
  assert.deepEqual(findTool(doc, cut.tool.id).center, [14, 10, 0]);
  assert.deepEqual(beforeShape.mountain.cuts, [{ cx: 14, cy: 10, yaw: 0, w: 5, h: 3, depth: null }]);
  assert.equal(moveTool(doc, tool.id, [10, 0, 0]), true);
  assert.deepEqual(findTool(doc, cut.tool.id).center, [24, 10, 0], 'cut.center 跟着 +10 X');
  assert.deepEqual(findTool(doc, tool.id).polygon[0], [15, 4], '山体轮廓也平移');
  const movedShape = shapeOfTool(doc, tool.id);
  assert.deepEqual(movedShape.mountain.cuts, [{ cx: 24, cy: 10, yaw: 0, w: 5, h: 3, depth: null }], '重算用的缺口中心也平移');
  const cutShape = shapeOfTool(doc, cut.tool.id);
  assert.ok(cutShape && cutShape.obb, '剔除薄片还在');
  assert.deepEqual([cutShape.obb.center[0], cutShape.obb.center[1]], [24, 10], '薄片中心同步');
  assert.ok(Math.abs(cutShape.obb.center[2] - 0.02) < 1e-9, '薄片仍贴山体表面');
  // 带缺口移走与无缺口移走的山体网格不同（缺口真的跟着走）
  const d2 = blankDoc();
  const m2 = createMountain(d2, POLY, { area: d2.areas[0], height: 12 });
  moveTool(d2, m2.tool.id, [10, 0, 0]);
  const plainShape = shapeOfTool(d2, m2.tool.id);
  assert.notEqual(JSON.stringify(movedShape.mesh), JSON.stringify(plainShape.mesh), '带缺口的网格 ≠ 无缺口网格');
  // 移回：cut.center 回到原点，山体网格 / 缺口 / 轮廓恢复成移动之前
  assert.equal(moveTool(doc, tool.id, [-10, 0, 0]), true);
  assert.deepEqual(findTool(doc, cut.tool.id).center, [14, 10, 0]);
  const backShape = shapeOfTool(doc, tool.id);
  assert.equal(JSON.stringify(backShape.mesh), JSON.stringify(beforeShape.mesh), '移回后网格逐字节恢复');
  assert.deepEqual(backShape.mountain.cuts, beforeShape.mountain.cuts);
  assert.deepEqual(backShape.polygon, beforeShape.polygon);
});

test('A1 z 分量：山体抬 z 后再平移 [2,3,1]，cut.center 的 x / y / z 一起加', () => {
  const { doc, tool, cut } = makeCutMountain();
  assert.equal(setToolField(doc, tool.id, 'z', 2).ok, true);
  assert.equal(moveTool(doc, tool.id, [2, 3, 1]), true);
  assert.deepEqual(findTool(doc, cut.tool.id).center, [16, 13, 1]);
});

// ---------------------------------------------------------------------------
// A2 山体删除级联
// ---------------------------------------------------------------------------

test('A2 山体删除级联：removeTool 把挂着的剔除工具与薄片一并删除，不留孤儿', () => {
  const { doc, tool, cut } = makeCutMountain();
  const cutShapeId = shapeOfTool(doc, cut.tool.id).id;
  const res = removeTool(doc, tool.id);
  assert.equal(res.ok, true);
  assert.equal(res.removedTools, 2, '山体 + 剔除工具都删');
  assert.equal(res.removedShapes, 1, '山体 shape 计入；剔除薄片一并删');
  assert.equal(findTool(doc, tool.id), null, '山体已删');
  assert.equal(findTool(doc, cut.tool.id), null, '剔除工具已级联删除');
  assert.equal(doc.birdseye.shapes.some((s) => s.id === cutShapeId), false, '剔除薄片已删');
  assert.equal(doc.birdseye.tools.length, 0);
  assert.equal(doc.birdseye.shapes.length, 0);
  assert.doesNotThrow(() => materializeAll(doc));
});

// ---------------------------------------------------------------------------
// A3 只收宿主存在的剔除
// ---------------------------------------------------------------------------

test('A3 只收宿主存在的剔除：孤儿剔除（老存档里宿主已删）不算缺口、也不跟着别的山体移动', () => {
  const doc = blankDoc();
  const area = doc.areas[0];
  const m1 = createMountain(doc, POLY, { area, height: 12 });
  const c1 = createCut(doc, { center: [14, 10, 0], width: 5, height: 3, hostToolId: m1.tool.id }, { area });
  const m2 = createMountain(doc, POLY2, { area, height: 12 });
  const c2 = createCut(doc, { center: [45, 10, 0], width: 5, height: 3, hostToolId: m2.tool.id }, { area });
  assert.equal(c1.ok, true, c1.reason);
  assert.equal(c2.ok, true, c2.reason);
  // 模拟老存档里的孤儿：宿主山体直接没了（早期 removeTool 无级联）
  doc.birdseye.tools = doc.birdseye.tools.filter((t) => t.id !== m2.tool.id);
  doc.birdseye.shapes = doc.birdseye.shapes.filter((s) => s.tool !== m2.tool.id);
  assert.equal(isMountainCutTool(findTool(doc, c2.tool.id), null), false, '无宿主的剔除不算山体缺口');
  assert.equal(moveTool(doc, m1.tool.id, [4, 0, 0]), true);
  assert.deepEqual(findTool(doc, c1.tool.id).center, [18, 10, 0], '有宿主的剔除跟着山体走');
  assert.deepEqual(findTool(doc, c2.tool.id).center, [45, 10, 0], '孤儿剔除不动（不跟着别的山体）');
  assert.equal(shapeOfTool(doc, m1.tool.id).mountain.cuts.length, 1, '山体 cuts 只收自己的缺口');
});

// ---------------------------------------------------------------------------
// C 入口退役
// ---------------------------------------------------------------------------

test('C 入口退役：左栏场景页无「生成地形」、index.html 无旧入口；主进程 / preload 无 terrain:run / terrainRun', () => {
  const doc = blankDoc();
  const scene = terrainContentHtml({
    model: buildModel(doc), tool: '', railTab: 'scene', overlay: { state: 'off', on: false, floor: 1, layerRows: [] },
  });
  assert.ok(!scene.includes('生成地形'), '场景页不再有生成地形');
  assert.ok(!scene.includes('generate-terrain'), '场景页不再有 generate-terrain 动作');
  assert.ok(!scene.includes('terrain-gen'), '旧 terrain-gen 分组已删');
  assert.ok(!scene.includes('water-cat'), '水域入口已隐藏');
  assert.ok(!INDEX_HTML.includes('生成地形'), 'index.html 无生成地形');
  assert.ok(!INDEX_HTML.includes('generate-terrain'));
  assert.ok(!ELECTRON_MAIN.includes('terrain:run'));
  assert.ok(!ELECTRON_MAIN.includes('terrain_rules.py'));
  assert.ok(!PRELOAD.includes('terrainRun'));
  assert.ok(!MAIN.includes('openTerrainGenerate'));
});

// ---------------------------------------------------------------------------
// D 死符号清零
// ---------------------------------------------------------------------------

test('D 死符号清零：mountainMesh / mountainInsetPolygon / DEFAULT_MOUNTAIN_SLOPE 在 workbench/src 0 命中；mountainApex / DEFAULT_MOUNTAIN_HEIGHT 仍在用', () => {
  const sources = { LEVELTOOLS, VIEW3D, VIEW2D, PANELS, MAIN, ELECTRON_MAIN, PRELOAD, INDEX_HTML };
  for (const [name, text] of Object.entries(sources)) {
    for (const dead of ['mountainMesh', 'mountainInsetPolygon', 'DEFAULT_MOUNTAIN_SLOPE']) {
      assert.ok(!text.includes(dead), name + ' 仍残留死符号 ' + dead);
    }
  }
  assert.equal(typeof mountainApex, 'function', 'mountainApex 保留');
  assert.deepEqual(mountainApex([[0, 0], [10, 0], [10, 10], [0, 10]]), [5, 5]);
  assert.equal(DEFAULT_MOUNTAIN_HEIGHT, 8, 'DEFAULT_MOUNTAIN_HEIGHT 保留');
  assert.ok(PANELS.includes('DEFAULT_MOUNTAIN_HEIGHT'), '面板仍用默认高度');
  assert.ok(MAIN.includes('DEFAULT_MOUNTAIN_HEIGHT'), '主控仍用默认高度');
});

// ---------------------------------------------------------------------------
// E 地貌中文名
// ---------------------------------------------------------------------------

test('E 地貌中文名统一：山峰 / 长岭 / 台地 / 悬崖 / 峡谷；面板下拉由 shared 常量生成', () => {
  assert.deepEqual(MOUNTAIN_LANDFORMS, ['peak', 'ridge', 'mesa', 'cliff', 'canyon']);
  assert.deepEqual(MOUNTAIN_LANDFORM_LABEL, { peak: '山峰', ridge: '长岭', mesa: '台地', cliff: '悬崖', canyon: '峡谷' });
  assert.ok(PANELS.includes('const MOUNTAIN_LANDFORM_OPTIONS = MOUNTAIN_LANDFORMS.map((value) => [value, MOUNTAIN_LANDFORM_LABEL[value] || value]);'));
  for (const label of Object.values(MOUNTAIN_LANDFORM_LABEL)) {
    assert.ok(!PANELS.includes("'" + label + "'"), '面板不再写死地貌中文名：' + label);
  }
  const { doc, tool } = makeMountain();
  const shapeId = shapeOfTool(doc, tool.id).id;
  const html = sideOfShape(doc, shapeId);
  for (const [value, label] of Object.entries(MOUNTAIN_LANDFORM_LABEL)) {
    assert.ok(html.includes('<option value="' + value + '"'), '下拉有 value=' + value);
    assert.ok(html.includes('>' + label + '</option>'), '下拉中文名：' + label);
  }
});

// ---------------------------------------------------------------------------
// F 真中点
// ---------------------------------------------------------------------------

test('F 真中点与共线口径：山体边 0 插真中点 6→7 点且新点 = 两端点平均；自定义平台 / 房间仍丢共线点；面积 / 点数 / 自交校验照旧', () => {
  const { doc, tool } = makeMountain();
  const poly = findTool(doc, tool.id).polygon.map((p) => [p[0], p[1]]);
  assert.equal(poly.length, 6);
  const mid = [(poly[0][0] + poly[1][0]) / 2, (poly[0][1] + poly[1][1]) / 2];
  const next = poly.slice();
  next.splice(1, 0, mid);
  assert.equal(setMountainPath(doc, tool.id, next, doc.areas[0]).ok, true);
  let pts = findTool(doc, tool.id).polygon;
  assert.equal(pts.length, 7, '6 点山体插真中点 → 7 点');
  assert.deepEqual([pts[1][0], pts[1][1]], [12.5, 3.5], '新点就是 [5,4]–[20,3] 的真中点');
  // 再在边 0 上插一次（现在边是 [5,4]–[12.5,3.5]）：仍保留 → 8 点
  const mid2 = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
  const next2 = pts.map((p) => [p[0], p[1]]);
  next2.splice(1, 0, mid2);
  assert.equal(setMountainPath(doc, tool.id, next2, doc.areas[0]).ok, true);
  pts = findTool(doc, tool.id).polygon;
  assert.equal(pts.length, 8, '共线的真中点连插两次都保留');
  assert.deepEqual([pts[1][0], pts[1][1]], [8.75, 3.75]);

  // 共线口径回归：自定义平台 / 自定义房间仍丢共线中点（keepCollinear 只给 setMountainPath）
  const d3 = blankDoc();
  const pp = createPolyPlatform(d3, [[2, 2], [10, 2], [10, 10], [2, 10]], { area: d3.areas[0], z: 0 });
  const p1 = findTool(d3, pp.tool.id).polygon.map((p) => [p[0], p[1]]);
  const pn = p1.slice();
  pn.splice(1, 0, [(p1[0][0] + p1[1][0]) / 2, (p1[0][1] + p1[1][1]) / 2]);
  assert.equal(setPolyPlatformPath(d3, pp.tool.id, pn, d3.areas[0]).ok, true);
  assert.equal(findTool(d3, pp.tool.id).polygon.length, 4, '自定义平台仍丢共线中点');
  const pr = createPolyRoom(d3, [[22, 2], [30, 2], [30, 10], [22, 10]], { area: d3.areas[0], z: 0 });
  const r1 = findTool(d3, pr.tool.id).polygon.map((p) => [p[0], p[1]]);
  const rn = r1.slice();
  rn.splice(1, 0, [(r1[0][0] + r1[1][0]) / 2, (r1[0][1] + r1[1][1]) / 2]);
  assert.equal(setPolyRoomPath(d3, pr.tool.id, rn, d3.areas[0]).ok, true);
  assert.equal(findTool(d3, pr.tool.id).polygon.length, 4, '自定义房间仍丢共线中点');

  // 校验照旧：3 点可、2 点拒、面积过小拒、自交拒
  const d4 = blankDoc();
  const m4 = createMountain(d4, [[2, 2], [18, 2], [18, 18], [2, 18]], { area: d4.areas[0], height: 10 });
  assert.equal(setMountainPath(d4, m4.tool.id, [[2, 2], [18, 2], [18, 18]], d4.areas[0]).ok, true, '3 点可用');
  assert.equal(findTool(d4, m4.tool.id).polygon.length, 3);
  const two = setMountainPath(d4, m4.tool.id, [[2, 2], [18, 2]], d4.areas[0]);
  assert.equal(two.ok, false, '2 点被拒');
  assert.ok(String(two.reason || '').includes('3 个点'));
  const tiny = setMountainPath(d4, m4.tool.id, [[1, 1], [1.2, 1], [1.2, 1.2], [1, 1.2]], d4.areas[0]);
  assert.equal(tiny.ok, false, '面积过小被拒');
  assert.ok(String(tiny.reason || '').includes('面积太小'));
  const bowtie = setMountainPath(d4, m4.tool.id, [[2, 2], [18, 18], [18, 2], [2, 18]], d4.areas[0]);
  assert.equal(bowtie.ok, false, '自交被拒');
  assert.ok(String(bowtie.reason || '').includes('自交'));
});

// ---------------------------------------------------------------------------
// C 缩放山体保留共线点（3b-3c）
// ---------------------------------------------------------------------------

test('C 缩放山体不丢共线点（3b-3c）：7 点山体缩放后仍 7 点且共线点在；自定义平台缩放仍丢共线点', () => {
  // 7 点山体（边 0 有真中点 [12.5, 3.5]）
  const { doc, tool } = makeMountain();
  const poly = findTool(doc, tool.id).polygon.map((p) => [p[0], p[1]]);
  const next = poly.slice();
  next.splice(1, 0, [12.5, 3.5]);
  assert.equal(setMountainPath(doc, tool.id, next, doc.areas[0]).ok, true);
  assert.equal(findTool(doc, tool.id).polygon.length, 7);
  const res = resizeToolToAabb(doc, tool.id, [2, 54, 2, 40, 0, 12]);
  assert.equal(res.ok, true, res.reason);
  const after = findTool(doc, tool.id).polygon;
  assert.equal(after.length, 7, '缩放后仍是 7 点（共线点不丢）');
  assert.equal(findTool(doc, tool.id).height, 12, '缩放不改 height');
  assert.deepEqual([after[1][0], after[1][1]], [21.217, 3.118], '共线点按同一比例缩放');
  // 共线点仍落在缩放后的边 0–1 上（叉积 ≈ 0，且仍是两端点中点）
  const p0 = after[0];
  const p1 = after[1];
  const p2 = after[2];
  const cross = (p2[0] - p0[0]) * (p1[1] - p0[1]) - (p2[1] - p0[1]) * (p1[0] - p0[0]);
  assert.ok(Math.abs(cross) < 0.05, '共线点仍共线（叉积 ' + cross + '）');
  assert.ok(Math.abs(p1[0] - (p0[0] + p2[0]) / 2) <= 0.002 && Math.abs(p1[1] - (p0[1] + p2[1]) / 2) <= 0.002, '共线点仍是两端点中点');
  // 对照：6 点山体缩放后仍 6 点
  const { doc: d6, tool: m6 } = makeMountain();
  assert.equal(resizeToolToAabb(d6, m6.id, [2, 54, 2, 40, 0, 12]).ok, true);
  assert.equal(findTool(d6, m6.id).polygon.length, 6);

  // 回归：自定义平台缩放仍丢共线点（keepCollinear 只给山体）
  const d3 = blankDoc();
  const pp = createPolyPlatform(d3, [[2, 2], [10, 2], [10, 10], [2, 10]], { area: d3.areas[0], z: 0 });
  const pt = findTool(d3, pp.tool.id);
  const pRaw = pt.polygon.map((p) => [p[0], p[1]]);
  pt.polygon = [pRaw[0], [(pRaw[0][0] + pRaw[1][0]) / 2, (pRaw[0][1] + pRaw[1][1]) / 2], ...pRaw.slice(1)];
  assert.equal(findTool(d3, pp.tool.id).polygon.length, 5, '注入共线点后 5 点');
  const rp = resizeToolToAabb(d3, pp.tool.id, [1, 20, 1, 20, 0, 1]);
  assert.equal(rp.ok, true, rp.reason);
  assert.equal(findTool(d3, pp.tool.id).polygon.length, 4, '自定义平台缩放仍丢共线点（4 点）');
  assert.deepEqual(findTool(d3, pp.tool.id).polygon.map((p) => [p[0], p[1]]), [[1, 1], [20, 1], [20, 20], [1, 20]]);
});
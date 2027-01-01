// 山体剔除（3b-3a）：画布入口 + 面板 + 薄片 + 挖深 + JSON 往返 + 提醒条接线。
// 逐条对照任务书 §2 判据 1~8；回归断言锁住墙 / 栏杆 / 地板三类剔除逐字节不变。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

import {
  createMountain, createRoom, createCut, createWall, createPlatform, createPolyPlatform,
  setToolField, setCutGeometry, findTool, moveTool, removeTool, materializeAll, materializeTool,
  toolUnion, resizeToolToAabb, setMountainPath, DEFAULT_MOUNTAIN_HEIGHT,
} from '../src/shared/leveltools.js';
import {
  cutPanelObb, cutFrameOf, cutFrameWithHost, isMountainCutTool, mountainCutOf, mountainCutPanelObb,
  cutTargetFromShape, CUT_PANEL_THICKNESS,
} from '../src/shared/cut.js';
import { buildModel } from '../src/shared/model.js';
import { mountainWarnings } from '../src/shared/mountain-warnings.js';
import { sideHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const VIEW2D = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const VIEW3D = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const PANELS = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const INDEX_HTML = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');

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
    meta: { levelId: 'MC3A', name: 'mountain-cut', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(area))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}
const shapeOf = (doc, toolId) => doc.birdseye.shapes.find((s) => s && s.tool === toolId) || null;
const shapeById = (doc, shapeId) => doc.birdseye.shapes.find((s) => s && s.id === shapeId) || null;

function makeMountainDoc(extra = {}) {
  const doc = blankDoc();
  const res = createMountain(doc, [[5, 4], [20, 3], [27, 10], [21, 19], [9, 20], [4, 12]], { area: doc.areas[0], height: 12, ...extra });
  assert.equal(res.ok, true, res.reason);
  return { doc, area: doc.areas[0], tool: res.tool, shape: shapeOf(doc, res.tool.id) };
}

const sideOf = (doc, shapeId) => {
  const model = buildModel(doc);
  return sideHtml({
    model, doc, selection: { type: 'shape', id: shapeId },
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' }, sideTab: 'props',
  });
};
const sha16 = (text) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

// ---------------------------------------------------------------------------
// A1 目标分支
// ---------------------------------------------------------------------------

test('A1 目标：cutTargetFromShape 新增山体分支（plane:mountain 临时目标，不写进工具条目）；墙 / 栏杆 / 地板三类返回值不变', () => {
  const { doc, tool, shape } = makeMountainDoc();
  const target = cutTargetFromShape(shape, doc.birdseye.tools);
  assert.ok(target);
  assert.equal(target.plane, 'mountain');
  assert.deepEqual(target.center.map((v) => Math.round(v * 1000) / 1000), [
    Math.round(((shape.aabb[0] + shape.aabb[1]) / 2) * 1000) / 1000,
    Math.round(((shape.aabb[2] + shape.aabb[3]) / 2) * 1000) / 1000,
    shape.aabb[4],
  ]);
  assert.equal(target.yaw, 0);
  assert.equal(target.length, shape.aabb[1] - shape.aabb[0]);
  assert.equal(target.depth, shape.aabb[3] - shape.aabb[2]);
  assert.equal(target.height, shape.aabb[5] - shape.aabb[4]);
  assert.equal(target.z0, shape.aabb[4]);
  assert.equal(target.z1, shape.aabb[5]);
  assert.equal(target.hostId, tool.id);
  assert.equal(target.ownerId, tool.id);
  assert.equal(target.ownerType, 'mountain');
  assert.equal(target.kind, 'mountain');
  assert.deepEqual(Object.keys(target).sort(), [
    'center', 'depth', 'height', 'hostId', 'kind', 'length', 'ownerId', 'ownerType', 'plane', 'yaw', 'z0', 'z1',
  ]);
  // 不合法尺寸返回 null
  assert.equal(cutTargetFromShape({ ...shape, aabb: [5, 5, 4, 4, 0, 12] }, doc.birdseye.tools), null, '平面尺寸 0 → null');
  assert.equal(cutTargetFromShape({ ...shape, aabb: [0, 10, 0, 10, 12, 12] }, doc.birdseye.tools), null, '山高 0 → null');
  assert.equal(cutTargetFromShape({ ...shape, aabb: [0, 10, 0, 'x', 0, 12] }, doc.birdseye.tools), null, '非有限数 → null');
  assert.equal(cutTargetFromShape(shape, []), null, 'tools 里找不到山体工具 → null');
  assert.equal(cutTargetFromShape(shape, [{ id: tool.id, type: 'room' }]), null, '宿主不是 mountain 类型 → null');

  // 墙 / 栏杆 / 地板三类目标与改动前同口径（逐字段核对）
  const d2 = blankDoc();
  const area = d2.areas[0];
  const wall = createWall(d2, { x0: 0, x1: 6, y0: 10, y1: 10.3 }, 'x', { area, z: 0 });
  materializeAll(d2);
  const wallShape = shapeOf(d2, wall.tool.id);
  const wallTarget = cutTargetFromShape(wallShape, d2.birdseye.tools);
  assert.equal(wallTarget.plane, 'wall');
  assert.equal(wallTarget.length, 6);
  assert.equal(wallTarget.height, wall.tool.height);
  assert.equal(wallTarget.z0, 0);
  assert.equal(wallTarget.kind, 'wall');

  const d3 = blankDoc();
  const room = createRoom(d3, { x0: 2, x1: 14, y0: 2, y1: 12 }, { area: d3.areas[0], z: 0 });
  materializeAll(d3);
  const floorShape = d3.birdseye.shapes.find((s) => s.tool === room.tool.id && s.kind === 'floor');
  const floorTarget = cutTargetFromShape(floorShape, d3.birdseye.tools);
  assert.equal(floorTarget.plane, 'floor');
  assert.equal(floorTarget.top, floorShape.aabb[5]);
  assert.equal(floorTarget.hostId, room.tool.id);
  assert.equal(floorTarget.kind, 'floor');
});

// ---------------------------------------------------------------------------
// A2 / A3 画布口径（payload → createCut）
// ---------------------------------------------------------------------------

test('A2/A3 画布口径：山体缺口 payload 不带 plane / depth；工具条目宿主 = 山体、无 plane；shape.mountain.cuts 出现条目、网格出现缺口', () => {
  const { doc, area, tool } = makeMountainDoc();
  const before = JSON.parse(JSON.stringify(shapeOf(doc, tool.id)));
  const target = cutTargetFromShape(shapeOf(doc, tool.id), doc.birdseye.tools);
  // 与 2D finishCreate / 3D finishCutCreate 的产出同形
  const payload = {
    center: [14, 10, target.center[2]], yaw: 0, width: 4, height: 3, hostToolId: target.hostId,
  };
  const host = findTool(doc, payload.hostToolId);
  const cutArea = (doc.areas || []).find((a) => a && a.id === host.areaId) || null;
  const out = createCut(doc, payload, { area: cutArea });
  assert.equal(out.ok, true, out.reason);
  const cut = out.tool;
  assert.equal(cut.type, 'cut');
  assert.deepEqual(cut.host, { tool: tool.id });
  assert.equal('plane' in cut, false, '山体缺口工具条目不带 plane');
  assert.equal('depth' in cut, false, '缺省 = 挖穿（不写 depth）');
  assert.equal(cut.width, 4);
  assert.equal(cut.height, 3);
  assert.equal(cut.yaw, 0);
  assert.deepEqual(cut.center, [14, 10, 0]);
  assert.equal(cut.areaId, host.areaId, 'area 优先用山体的 areaId');
  assert.equal(isMountainCutTool(cut, findTool(doc, tool.id)), true);
  assert.deepEqual(mountainCutOf(cut), { cx: 14, cy: 10, yaw: 0, w: 4, h: 3, depth: Infinity });

  const after = shapeOf(doc, tool.id);
  assert.deepEqual(after.mountain.cuts, [{ cx: 14, cy: 10, yaw: 0, w: 4, h: 3, depth: null }]);
  assert.equal(after.mountain.stats.cuts, 1);
  assert.notEqual(JSON.stringify(after.mesh), JSON.stringify(before.mesh), '山体网格出现缺口');
  assert.equal(after.mountain.stats.blocks, before.mountain.stats.blocks, '块数不变（只挖不重排）');
  assert.equal(after.mountain.stats.rocks, before.mountain.stats.rocks, '岩石数不变');

  // 删掉缺口：山体逐字节恢复
  removeTool(doc, cut.id);
  assert.equal(JSON.stringify(shapeOf(doc, tool.id)), JSON.stringify(before), '删掉缺口后山体逐字节恢复');
});

// ---------------------------------------------------------------------------
// A5 可见薄片
// ---------------------------------------------------------------------------

test('A5 可见薄片：山体缺口 = 水平薄片（宽 × 深 × 0.04、center z = 底面 + 0.02、yaw = tool.yaw）；cutPanelObb 自身不变', () => {
  const { doc, area, tool } = makeMountainDoc();
  const out = createCut(doc, { center: [14, 10, 0], yaw: 30, width: 4, height: 2.5, hostToolId: tool.id }, { area });
  assert.equal(out.ok, true, out.reason);
  const cutShape = shapeById(doc, out.refs[0].id);
  assert.equal(cutShape.kind, 'cut');
  assert.ok(cutShape.obb, '有 obb');
  assert.deepEqual(cutShape.obb.size, [4, 2.5, CUT_PANEL_THICKNESS], '水平薄片：宽 × 深 × 0.04');
  assert.equal(cutShape.obb.center[2], 0 + CUT_PANEL_THICKNESS / 2);
  assert.equal(cutShape.obb.yaw, 30);
  assert.equal(cutShape.aabb[5] - cutShape.aabb[4], CUT_PANEL_THICKNESS, '薄片厚度在 z 方向（水平）');

  // 山体在 z=2：薄片贴在底面标高上
  const d2 = blankDoc();
  const m2 = createMountain(d2, [[5, 4], [20, 3], [27, 10], [21, 19], [9, 20], [4, 12]], { area: d2.areas[0], height: 10 });
  setToolField(d2, m2.tool.id, 'z', 2);
  const c2 = createCut(d2, { center: [14, 10, 2], yaw: 0, width: 3, height: 2, hostToolId: m2.tool.id }, { area: d2.areas[0] });
  assert.equal(c2.ok, true, c2.reason);
  assert.equal(shapeById(d2, c2.refs[0].id).obb.center[2], 2 + CUT_PANEL_THICKNESS / 2);

  // cutPanelObb 本身没改签名 / 行为：单看工具条目（没宿主信息）仍给竖直薄片
  const legacy = cutPanelObb({ type: 'cut', center: [14, 10, 0], yaw: 30, width: 4, height: 2.5 });
  assert.deepEqual(legacy.size, [4, CUT_PANEL_THICKNESS, 2.5], 'cutPanelObb 仍是旧口径（调用方按宿主选山体口径）');
  const mountainObb = mountainCutPanelObb({ type: 'cut', center: [14, 10, 0], yaw: 30, width: 4, height: 2.5 });
  assert.deepEqual(mountainObb.size, [4, 2.5, CUT_PANEL_THICKNESS]);
  assert.equal(mountainObb.center[2], CUT_PANEL_THICKNESS / 2);

  // 墙 / 地板剔除的薄片与改动前逐值相同
  const d3 = blankDoc();
  const room = createRoom(d3, { x0: 2, x1: 14, y0: 2, y1: 12 }, { area: d3.areas[0], z: 0 });
  const floorCut = createCut(d3, { center: [8, 7, 0], yaw: 0, width: 2, height: 1.5, plane: 'floor', hostToolId: room.tool.id }, { area: d3.areas[0] });
  assert.equal(floorCut.ok, true);
  const floorShape = shapeById(d3, floorCut.refs[0].id);
  assert.deepEqual(floorShape.obb.size, [2, 1.5, CUT_PANEL_THICKNESS]);
  assert.equal(floorShape.obb.center[2], CUT_PANEL_THICKNESS / 2);
  const freeWallCut = createCut(d3, { center: [30, 10, 1.5], yaw: 0, width: 1.5, height: 1.2 }, { area: d3.areas[0] });
  const wallShape = shapeById(d3, freeWallCut.refs[0].id);
  assert.deepEqual(wallShape.obb.size, [1.5, CUT_PANEL_THICKNESS, 1.2], '墙剔除仍是竖直薄片');
  assert.deepEqual(wallShape.obb.center, [30, 10, 1.5]);
});

// ---------------------------------------------------------------------------
// A6 面板
// ---------------------------------------------------------------------------

test('A6 面板：山体缺口四字段「缺口宽 / 缺口深 / 朝向 / 挖深（留空 = 挖穿）」；挖深留空与有值两种显示', () => {
  const { doc, area, tool } = makeMountainDoc();
  const out = createCut(doc, { center: [14, 10, 0], yaw: 0, width: 4, height: 2.8, hostToolId: tool.id }, { area });
  const shapeId = out.refs[0].id;
  let html = sideOf(doc, shapeId);
  assert.match(html, /工具 · 剔除/);
  assert.match(html, /<label>缺口宽（米）<\/label>\s*<input type="number" step="0\.05" data-action="set-tool-field" data-field="width" value="4" \/>/);
  assert.match(html, /<label>缺口深（米）<\/label>\s*<input type="number" step="0\.05" data-action="set-tool-field" data-field="height" value="2\.8" \/>/);
  assert.match(html, /<label>朝向（度）<\/label>\s*<input type="number" step="1" data-action="set-tool-field" data-field="yaw" value="0" \/>/);
  assert.match(html, /<label>挖深（米）<\/label>\s*<input type="number" min="0" step="0\.1" data-action="set-tool-field" data-field="depth" value="" placeholder="留空 = 挖穿" \/>/);
  assert.match(html, /从山体底面往上挖多少米；留空 = 一直挖穿/);
  assert.match(html, /绑定在 山体 /);
  assert.match(html, /挖深留空 = 挖穿/);
  // 不应出现旧口径标签
  assert.doesNotMatch(html, /剔除宽（米）/);
  assert.doesNotMatch(html, /剔除高（米）/);
  assert.doesNotMatch(html, /中心高度（米）/);

  // 挖深有值：value 显示数值
  assert.equal(setToolField(doc, out.tool.id, 'depth', 3).ok, true);
  html = sideOf(doc, shapeId);
  assert.match(html, /data-field="depth" value="3" placeholder="留空 = 挖穿" \/>/);
});

test('A6/回归：墙 / 地板剔除面板 HTML 与改动前逐字节相同（sha256 指纹 + 旧标签都在）', () => {
  // 墙剔除（未绑定宿主）
  const doc = blankDoc();
  const cut = createCut(doc, { center: [10, 10, 1.5], yaw: 0, width: 1.5, height: 1.2 }, { area: doc.areas[0] });
  materializeAll(doc);
  const wallHtml = sideOf(doc, cut.refs[0].id);
  assert.equal(wallHtml.length, 2055);
  assert.equal(sha16(wallHtml), '8135cac709461a90', '墙剔除面板 HTML 指纹（改动前采集）');
  assert.match(wallHtml, /剔除宽（米）/);
  assert.match(wallHtml, /剔除高（米）/);
  assert.match(wallHtml, /中心高度（米）/);
  assert.match(wallHtml, /绑定的是被剔墙 \/ 栏杆所属的宿主；矩形范围内的墙 \/ 栏杆会被挖掉，矩形拖离或删除后自动恢复。/);
  assert.doesNotMatch(wallHtml, /缺口宽|缺口深|挖深|挖穿/);

  // 地板剔除（绑定房间）
  const doc2 = blankDoc();
  const room = createRoom(doc2, { x0: 2, x1: 14, y0: 2, y1: 12 }, { area: doc2.areas[0], z: 0 });
  const fcut = createCut(doc2, { center: [8, 7, 0], yaw: 0, width: 2, height: 1.5, plane: 'floor', hostToolId: room.tool.id }, { area: doc2.areas[0] });
  materializeAll(doc2);
  const floorHtml = sideOf(doc2, fcut.refs[0].id);
  assert.equal(floorHtml.length, 2083);
  assert.equal(sha16(floorHtml), '351f76988ed02fbd', '地板剔除面板 HTML 指纹（改动前采集）');
  assert.match(floorHtml, /剔除长（米）/);
  assert.match(floorHtml, /顶面高度（米）/);
  assert.match(floorHtml, /绑定的是被剔地板所属的宿主；矩形范围内的地板会被挖掉，矩形拖离或删除后自动恢复。/);
  assert.doesNotMatch(floorHtml, /缺口宽|缺口深|挖深|挖穿/);
});

// ---------------------------------------------------------------------------
// A7 挖深字段
// ---------------------------------------------------------------------------

test('A7 setToolField 挖深：3 → depth=3 且重算成保留岩顶的拱形缺口；清空 → depth 字段消失 = 挖穿；非法值 / 非山体宿主拒绝并给中文原因', () => {
  const { doc, area, tool } = makeMountainDoc();
  const out = createCut(doc, { center: [14, 10, 0], yaw: 0, width: 4, height: 3, hostToolId: tool.id }, { area });
  const cutId = out.tool.id;
  const fullCut = JSON.parse(JSON.stringify(shapeOf(doc, tool.id).mesh));
  const topZ = shapeOf(doc, tool.id).mountain.top;

  // 挖深 3：保留岩顶（顶面顶点还在）+ 网格变
  const r1 = setToolField(doc, cutId, 'depth', 3);
  assert.equal(r1.ok, true, r1.reason);
  assert.equal(findTool(doc, cutId).depth, 3);
  const s1 = shapeOf(doc, tool.id);
  assert.equal(s1.mountain.cuts[0].depth, 3);
  assert.notEqual(JSON.stringify(s1.mesh), JSON.stringify(fullCut), '挖深 3 与挖穿网格不同');
  assert.equal(Math.round(s1.aabb[5] * 1000) / 1000, Math.round(topZ * 1000) / 1000, '顶面标高不变（保留岩顶）');
  assert.ok(s1.mesh.v.some((q) => Math.abs(q[2] - topZ) < 1e-6), '顶面顶点仍在（拱形缺口保留岩顶）');
  // 拱形缺口：缺口正上方的岩顶三角还在（顶面顶点数 > 0）——挖穿的缺口上方不再有顶点
  const topVertsFull = fullCut.v.filter((q) => Math.abs(q[2] - topZ) < 1e-6).length;
  const topVertsArch = s1.mesh.v.filter((q) => Math.abs(q[2] - topZ) < 1e-6).length;
  assert.ok(topVertsArch >= topVertsFull, '拱形缺口顶面顶点数不少于挖穿（保留岩顶）');

  // 清空：depth 字段消失 = 挖穿（回到建出来的那版网格）
  const r2 = setToolField(doc, cutId, 'depth', '');
  assert.equal(r2.ok, true, r2.reason);
  assert.equal('depth' in findTool(doc, cutId), false, '留空 → depth 字段删掉');
  const s2 = shapeOf(doc, tool.id);
  assert.equal(s2.mountain.cuts[0].depth, null);
  assert.equal(JSON.stringify(s2.mesh), JSON.stringify(fullCut), '清空挖深 = 挖穿，与建出来时逐字节相同');
  // null 同样 = 挖穿
  assert.equal(setToolField(doc, cutId, 'depth', 2).ok, true);
  assert.equal(findTool(doc, cutId).depth, 2);
  assert.equal(setToolField(doc, cutId, 'depth', null).ok, true);
  assert.equal('depth' in findTool(doc, cutId), false);

  // 非法值：拒绝 + 中文原因，数据不动
  for (const bad of ['-1', 0, -2, 'abc', NaN, Infinity]) {
    const before = JSON.stringify(findTool(doc, cutId));
    const out2 = setToolField(doc, cutId, 'depth', bad);
    assert.equal(out2.ok, false, '非法挖深应被拒：' + String(bad));
    assert.match(out2.reason, /挖深/, '中文原因：' + out2.reason);
    assert.equal(JSON.stringify(findTool(doc, cutId)), before, '被拒后数据不动');
  }

  // 非山体宿主的剔除：拒绝改挖深 + 中文原因，且不写 depth
  const d2 = blankDoc();
  const freeCut = createCut(d2, { center: [10, 10, 1.5], yaw: 0, width: 1.5, height: 1.2 }, { area: d2.areas[0] });
  const beforeFree = JSON.stringify(findTool(d2, freeCut.tool.id));
  const r3 = setToolField(d2, freeCut.tool.id, 'depth', 3);
  assert.equal(r3.ok, false);
  assert.match(r3.reason, /只有山体缺口/);
  assert.equal(JSON.stringify(findTool(d2, freeCut.tool.id)), beforeFree);
  const room = createRoom(d2, { x0: 2, x1: 14, y0: 2, y1: 12 }, { area: d2.areas[0], z: 0 });
  const floorCut = createCut(d2, { center: [8, 7, 0], yaw: 0, width: 2, height: 1.5, plane: 'floor', hostToolId: room.tool.id }, { area: d2.areas[0] });
  const r4 = setToolField(d2, floorCut.tool.id, 'depth', 2);
  assert.equal(r4.ok, false);
  assert.match(r4.reason, /只有山体缺口/);
  assert.equal('depth' in findTool(d2, floorCut.tool.id), false);

  // 改宽 / 深 / 朝向仍然可用（山体口径），重算
  assert.equal(setToolField(doc, cutId, 'width', 5).ok, true);
  assert.equal(setToolField(doc, cutId, 'height', 2.4).ok, true);
  assert.equal(setToolField(doc, cutId, 'yaw', 15).ok, true);
  const s3 = shapeOf(doc, tool.id);
  assert.deepEqual(s3.mountain.cuts, [{ cx: 14, cy: 10, yaw: 15, w: 5, h: 2.4, depth: null }]);
});

// ---------------------------------------------------------------------------
// A8 JSON 往返
// ---------------------------------------------------------------------------

test('A8 JSON 往返：shape.mountain.cuts 的 depth 用 null 表示挖穿（无 Infinity）；往返后山体重算逐字节相同', () => {
  const { doc, area, tool } = makeMountainDoc();
  const deep = createCut(doc, { center: [14, 10, 0], width: 4, height: 3, hostToolId: tool.id }, { area });
  const shallow = createCut(doc, { center: [10, 8, 0], width: 3, height: 2, depth: 2.5, hostToolId: tool.id }, { area });
  assert.equal(deep.ok, true);
  assert.equal(shallow.ok, true);
  const shape = shapeOf(doc, tool.id);
  assert.equal(shape.mountain.cuts.length, 2);
  const byDepth = shape.mountain.cuts.map((c) => c.depth).sort((a, b) => (a === b ? 0 : a === null ? -1 : 1));
  assert.deepEqual(byDepth, [null, 2.5], '挖穿写 null、浅挖写数值');
  for (const cut of shape.mountain.cuts) assert.equal(typeof cut.depth === 'number' || cut.depth === null, true);
  assert.equal(JSON.stringify(shape).includes('Infinity'), false, 'shape 里不能出现 Infinity');
  // 生成器入口把 null / Infinity / 缺省都当挖穿（三者输出一致）
  const text = JSON.stringify(doc);
  assert.equal(text.includes('Infinity'), false, '整份 doc 无 Infinity');

  // JSON 往返 → 再物化：与往返前逐字节相同
  const round = JSON.parse(JSON.stringify(doc));
  materializeAll(round);
  assert.equal(
    JSON.stringify(shapeOf(round, tool.id)),
    JSON.stringify(shapeOf(doc, tool.id)),
    'JSON 往返后山体重算逐字节相同',
  );
  assert.equal(JSON.stringify(round.birdseye.shapes), JSON.stringify(doc.birdseye.shapes), '所有 shape 逐字节相同');

  // 往返两次也稳定
  const round2 = JSON.parse(JSON.stringify(round));
  materializeTool(round2, findTool(round2, tool.id));
  assert.equal(JSON.stringify(shapeOf(round2, tool.id)), JSON.stringify(shapeOf(doc, tool.id)));
});

// ---------------------------------------------------------------------------
// A9 回归
// ---------------------------------------------------------------------------

test('A9 回归：定稿山体仍可加 / 改剔除并重算；删掉剔除逐字节恢复；删山体时剔除工具与薄片一并级联删除（3b-3b A2：无孤儿）', () => {
  const { doc, area, tool } = makeMountainDoc();
  assert.equal(setToolField(doc, tool.id, 'finalized', true).ok, true);
  const before = JSON.parse(JSON.stringify(shapeOf(doc, tool.id)));
  const out = createCut(doc, { center: [14, 10, 0], yaw: 0, width: 4, height: 3, hostToolId: tool.id }, { area });
  assert.equal(out.ok, true, out.reason);
  const afterAdd = shapeOf(doc, tool.id);
  assert.notEqual(JSON.stringify(afterAdd.mesh), JSON.stringify(before.mesh), '定稿山体加剔除仍重算');
  assert.equal(afterAdd.mountain.finalized, true);
  assert.equal(findTool(doc, tool.id).finalized, true, '定稿标记不被剔除弄掉');
  assert.deepEqual(afterAdd.mountain.cuts, [{ cx: 14, cy: 10, yaw: 0, w: 4, h: 3, depth: null }]);
  // 改挖深
  assert.equal(setToolField(doc, out.tool.id, 'depth', 4).ok, true);
  assert.equal(shapeOf(doc, tool.id).mountain.cuts[0].depth, 4);
  assert.equal(findTool(doc, tool.id).finalized, true);
  // 删掉剔除：恢复成加之前（定稿山体照旧定稿）
  removeTool(doc, out.tool.id);
  const restored = shapeOf(doc, tool.id);
  assert.deepEqual(restored.mountain.cuts, []);
  assert.equal(JSON.stringify(restored.mesh), JSON.stringify(before.mesh), '删掉剔除后网格回到加之前');
  assert.equal(restored.mountain.finalized, true);

  // 山体删除（3b-3b A2）：挂在山体上的剔除工具 + 剔除薄片一并级联删除，doc 里不留孤儿
  const d2 = blankDoc();
  const m2 = createMountain(d2, [[5, 4], [20, 3], [27, 10], [21, 19], [9, 20], [4, 12]], { area: d2.areas[0], height: 12 });
  const c2 = createCut(d2, { center: [14, 10, 0], width: 4, height: 3, hostToolId: m2.tool.id }, { area: d2.areas[0] });
  assert.equal(c2.ok, true);
  const cutShapeId = c2.refs[0].id;
  const removed = removeTool(d2, m2.tool.id);
  assert.equal(removed.ok, true);
  assert.equal(findTool(d2, m2.tool.id), null, '山体已删');
  assert.equal(findTool(d2, c2.tool.id), null, '宿主删了，剔除工具级联删除（无孤儿）');
  assert.equal(shapeById(d2, cutShapeId), null, '剔除薄片 shape 也一并删除');
  assert.equal(removed.removedTools, 2, '山体 + 剔除工具都删');
  assert.equal(d2.birdseye.tools.length, 0);
  assert.equal(d2.birdseye.shapes.length, 0);
  assert.doesNotThrow(() => materializeAll(d2), '删干净后再物化不抛');

  // 老存档里的孤儿剔除（宿主山体早期被删掉，没有级联）：仍不崩、不算山体缺口
  const d3 = blankDoc();
  const m3 = createMountain(d3, [[5, 4], [20, 3], [27, 10], [21, 19], [9, 20], [4, 12]], { area: d3.areas[0], height: 12 });
  const c3 = createCut(d3, { center: [14, 10, 0], width: 4, height: 3, hostToolId: m3.tool.id }, { area: d3.areas[0] });
  assert.equal(c3.ok, true);
  d3.birdseye.tools = d3.birdseye.tools.filter((t) => t.id !== m3.tool.id);
  d3.birdseye.shapes = d3.birdseye.shapes.filter((s) => s.tool !== m3.tool.id);
  assert.equal(isMountainCutTool(findTool(d3, c3.tool.id), null), false, '孤儿剔除不算山体缺口');
  assert.doesNotThrow(() => materializeAll(d3));
});

// ---------------------------------------------------------------------------
// 渲染层接线
// ---------------------------------------------------------------------------

test('渲染层接线：2D / 3D 山体拖框独立分支（松手产出与 A2 同形）、显示/手柄平面基、山体缺口 toast 与 miss 文案', () => {
  // 2D
  assert.match(VIEW2D, /cutFrameWithHost, cutTargetFromShape/);
  assert.match(VIEW2D, /function cutFrameOfTool\(/);
  assert.match(VIEW2D, /return cutFrameWithHost\(cutTool, hostTool\);/);
  const v2CutAt = VIEW2D.indexOf("if (tool.id === 'cut') {");
  const v2FloorAt = VIEW2D.indexOf("if (target.plane === 'floor') {", v2CutAt);
  assert.ok(v2CutAt > 0 && v2FloorAt > v2CutAt, '2D 剔除分支顺序正常');
  const v2Head = VIEW2D.slice(v2CutAt, v2FloorAt);
  assert.match(v2Head, /target\.plane === 'mountain'/);
  assert.match(v2Head, /const startX = /, '2D 山体拖框记起点 X / Y');
  assert.match(v2Head, /const startY = /);
  // 山体分支独立在 floor 之前、不落进 floor / wall 分支
  assert.ok(v2Head.includes("createDrag = {\n            cut: { target, startX, startY }"), '2D 山体拖框独立记录起点的 createDrag');
  const v2Finish = slice(VIEW2D, 'function finishCreate(event, cancelled) {', 'function endDrag(event, cancelled = false) {');
  const v2FinishMountain = slice(v2Finish, "if (target.plane === 'mountain') {\n        // 山体缺口（3b-3a）", "if (target.plane === 'floor') {");
  assert.match(v2FinishMountain, /center: \[cx, cy, target\.center\[2\]\], yaw: 0,/);
  assert.match(v2FinishMountain, /width, height: depth, hostToolId: target\.hostId/);
  assert.doesNotMatch(v2FinishMountain, /plane:/, '山体缺口 payload 不带 plane');
  assert.doesNotMatch(v2FinishMountain, /depth:/, '山体缺口 payload 不带 depth（挖穿）');
  assert.match(v2FinishMountain, /width < CUT_MIN_SIZE \|\| depth < CUT_MIN_SIZE/);
  assert.match(v2FinishMountain, /callbacks\.onCutMiss/, '矩形太小按 CUT_MIN_SIZE 判 miss');
  // 2D 预览
  const v2Preview = slice(VIEW2D, 'function paintCreatePreview() {', 'function toolPathPoints(');
  assert.match(v2Preview, /target\.plane === 'mountain'/);
  // 2D 手柄：山体缺口用水平面基（8 个平面手柄，与地板同口径）
  assert.match(VIEW2D, /const cf = cutFrameOfTool\(cutToolHere, model\.tools \|\| \[\]\);/);
  assert.match(VIEW2D, /const cf = cutFrameOfTool\(cutToolRec, model\.tools \|\| \[\]\);/);

  // 3D
  assert.match(VIEW3D, /cutFrameWithHost, cutTargetFromShape/);
  assert.match(VIEW3D, /function cutFrameOfRec\(rec\)/);
  const v3Down = slice(VIEW3D, "if (tool.id === 'cut') {", 'if (floorCut) {');
  assert.match(v3Down, /const mountainCut = target\.plane === 'mountain';/);
  assert.match(v3Down, /plane: planeOfFloorCut\(target\.z0\)/, '3D 山体拖拽平面 = 山体底面 z0');
  const v3Finish = slice(VIEW3D, 'function finishCutCreate(event, cancelled) {', 'function finish(event, cancelled = false) {');
  const v3FinishMountain = slice(v3Finish, "if (t.plane === 'mountain') {", "if (t.plane === 'floor') {");
  assert.match(v3FinishMountain, /cut: \{ center, yaw: 0, width, height: depth, hostToolId: t\.hostId \}/);
  assert.doesNotMatch(v3FinishMountain, /plane:/, '3D 山体缺口 payload 不带 plane');
  assert.doesNotMatch(v3FinishMountain, /depth:/, '3D 山体缺口 payload 不带 depth');
  const v3Move = slice(VIEW3D, 'if (cutCreate) {\n      const p = rayDesignOnPlane(event, cutCreate.plane);', 'if (drag && drag.type === \'cutmove\') {');
  assert.match(v3Move, /t\.plane === 'mountain'/);
  const v3Preview = slice(VIEW3D, 'if (cutCreate) {\n      const t = cutCreate.target;', 'const corners = [at(-1, -1)');
  assert.match(v3Preview, /t\.plane === 'mountain'/);
  assert.match(v3Preview, /Number\(t\.z0\) \+ 0\.02/);
  // 3D 手柄：山体缺口按水平面（cutFrameOfRec → cutFrameWithHost）
  assert.match(VIEW3D, /const frame = show \? cutFrameOfRec\(rec\) : null;/);
  assert.match(VIEW3D, /const frame = rec \? cutFrameOfRec\(rec\) : null;/);
  assert.match(VIEW3D, /const dragFrame = cutFrameOfRec\(cutRec\);/);
  // pickAtAccepting 放行山体（过滤只看 cutTargetFromShape 是否为 null）
  assert.match(VIEW3D, /return Boolean\(sh && cutTargetFromShape\(sh, model\.tools \|\| \[\]\)\);/);
  // 3D 山体拖框不落进 floor / wall 既有分支：mountain 分支在两个既有分支之前
  const iMountain = VIEW3D.indexOf('if (mountainCut) {');
  const iFloor = VIEW3D.indexOf('if (floorCut) {', iMountain);
  assert.ok(iMountain > 0 && iFloor > iMountain, '3D 山体拖框分支独立且在 floor 之前');

  // 面板（A6）
  assert.match(PANELS, /import \{ cutPlaneOf, isMountainCutTool \} from '\.\.\/shared\/cut\.js';/);
  assert.match(PANELS, /const mountain = isMountainCutTool\(tool, host\);/);
  assert.match(PANELS, /if \(isMountainCutTool\(tool, cutHost\)\) \{/);
  assert.match(PANELS, /toolField\('缺口宽（米）', 'width'/);
  assert.match(PANELS, /toolField\('缺口深（米）', 'height'/);
  assert.match(PANELS, /data-action="set-tool-field" data-field="depth"/);
  assert.match(PANELS, /placeholder="留空 = 挖穿"/);
  assert.match(PANELS, /从山体底面往上挖多少米；留空 = 一直挖穿/);

  // 主控（A4）
  assert.match(MAIN, /const mountainHost = Boolean\(host && host\.type === 'mountain'\);/);
  assert.match(MAIN, /mountainHost \? '已建山体缺口' : '已建剔除'/);
  assert.equal((MAIN.match(/剔除要拖在墙、栏杆、房间 \/ 平台的地板、装饰·平台的台板或山体上/g) || []).length, 3,
    'onCutMiss（2D / 3D 两处回调）+ 创建失败提示都提到山体');
});

// ---------------------------------------------------------------------------
// B 提醒条
// ---------------------------------------------------------------------------

test('B 提醒条：rebuild 算 mountainWarnings、renderMountainWarn 用 w.text / data-mt-warn、只在白盒 2D/3D 显示、点击选中该山体、只提醒不拦保存', () => {
  // 计算：rebuild 里与 skeletonWarnings 同处（骨架过滤前）
  assert.match(MAIN, /import \{ mountainWarnings \} from '\.\.\/shared\/mountain-warnings\.js';/);
  assert.match(MAIN, /mountainWarnings: \[\],/);
  const rebuild = slice(MAIN, 'function rebuild() {', '// ---------- 气泡图概念图');
  assert.match(rebuild, /state\.mountainWarnings = mountainWarnings\(state\.doc, state\.model\);/);
  assert.ok(rebuild.indexOf('state.mountainWarnings = mountainWarnings') < rebuild.indexOf('if (state.skeleton) state.model = skeletonModel(state.model)'),
    '要在骨架过滤（换 model）之前算');
  assert.match(rebuild, /state\.skeletonWarnings = \[\];\s*\n\s*state\.mountainWarnings = \[\];/, '空文档时清空');
  assert.doesNotMatch(rebuild, /state\.mountainWarnings[^\n]*dirty/, '提醒不算脏');

  // 渲染：容器 / 标题 / w.text / data-mt-warn / 显示条件 / 空就隐藏
  assert.match(INDEX_HTML, /<div id="mountainWarn" class="skeleton-warn hidden" role="status" aria-live="polite"/);
  const render = slice(MAIN, 'function renderMountainWarn() {', '/** 山体提醒条目');
  assert.match(render, /const el = \$\('mountainWarn'\);/);
  assert.match(render, /currentMode\(\) === 'whitebox' && \(state\.view === '2d' \|\| state\.view === '3d'\)/);
  assert.match(render, /el\.classList\.toggle\('hidden', !list\.length\);/);
  assert.match(render, /if \(!list\.length\) \{ el\.innerHTML = ''; return; \}/);
  assert.match(render, /山体提醒 \$\{list\.length\} 处 · 只提醒，不拦保存/);
  assert.match(render, /data-mt-warn="\$\{i\}"/);
  assert.match(render, /escapeHtml\(w\.text \|\| ''\)/, '显示 w.text（字段名是 text 不是 message）');
  assert.doesNotMatch(render, /w\.message/, '不得读 message');
  assert.doesNotMatch(render, /snapshot\(|commitEdit\(|state\.dirty|validate|save/i, '渲染只改 DOM：不拦保存、不标脏');
  // 与 renderSkeletonWarn 同点调用
  const renderAll = slice(MAIN, 'function renderAll() {', 'function renderTopbar() {');
  assert.match(renderAll, /renderSkeletonWarn\(\);\s*\n\s*renderMountainWarn\(\);/);
  assert.match(MAIN, /renderSkeletonWarn\(\);\s*\n\s*\/\/ 山体提醒（3b-3a）：山体 \/ 目标一动就重算（rebuild 里算的）。\s*\n\s*renderMountainWarn\(\);/);
  // 点击 → 选中该山体（kind=mountain 的构件）
  const click = slice(MAIN, "\$('mountainWarn').addEventListener('click'", 'const target = event.target.closest');
  assert.match(click, /const btn = event\.target\.closest\('\[data-mt-warn\]'\);/);
  assert.match(click, /state\.mountainWarnings \|\| \[\]\)\[Number\(btn\.dataset\.mtWarn\)\]/);
  const focusFn = slice(MAIN, 'function focusMountainWarning(mountainId) {', '// 山体提醒条');
  assert.match(focusFn, /kind === 'mountain' && item\.tool === mountainId/);
  assert.match(focusFn, /focusRef\(\{ type: 'shape', id: shape\.id \}\)/);
  assert.match(MAIN, /if \(item\) focusMountainWarning\(item\.mountainId\);/);
  // 渲染层不加自己的水域判断
  assert.doesNotMatch(render, /water/i, '水域不提醒由 mountainWarnings 保证，渲染层不自己判断');

  // 行为：山体盖住 4 类目标各出一条，条目带 text；水域不报；纯函数不改 doc
  const doc = blankDoc();
  doc.birdseye.shapes = [
    { id: 'S1', kind: 'mountain', tool: 'MT1', aabb: [0, 12, 0, 12, 0, 12], plan: [[0, 0], [12, 0], [12, 12], [0, 12]], polygon: [[0, 0], [12, 0], [12, 12], [0, 12]], rot: 0, levelIndex: 0, areaId: 'A1' },
    { id: 'SD', kind: 'door', tool: 'TD', aabb: [4, 6, 4, 4.3, 0, 2.2] },
    { id: 'SS', kind: 'stair', tool: 'TS', aabb: [2, 4, 2, 4, 0, 3] },
  ];
  doc.birdseye.markers = [{ id: 'SP1', kind: 'spawn', pos: [6, 6, 0] }];
  doc.birdseye.tools = [
    { id: 'MT1', type: 'mountain', areaId: 'A1', polygon: [[0, 0], [12, 0], [12, 12], [0, 12]], z: 0, height: 12 },
    { id: 'TD', type: 'door', center: [5, 4], axis: 'x', width: 2, height: 2.2, thickness: 0.2, z: 0 },
    { id: 'TC', type: 'corridor', path: [[4, 3, 0], [8, 3, 0]], width: 2, z: 0 },
    { id: 'TS', type: 'stair', path: [[2, 2], [4, 2]], width: 1.2, z: 0 },
  ];
  doc.waterBodies = [{ id: 'W1', kind: 'pool', polygon: [[1, 1], [3, 1], [3, 3], [1, 3]], level: 0 }];
  const beforeDoc = JSON.stringify(doc);
  const model = buildModel(doc);
  const warnings = mountainWarnings(doc, model);
  assert.deepEqual(warnings.map((w) => w.code).sort(), [
    'MOUNTAIN_COVERS_DOOR', 'MOUNTAIN_COVERS_PATH', 'MOUNTAIN_COVERS_SPAWN', 'MOUNTAIN_COVERS_STAIR',
  ]);
  for (const w of warnings) {
    assert.equal(w.mountainId, 'MT1');
    assert.equal(w.level, 'warn');
    assert.equal(typeof w.text, 'string');
    assert.match(w.text, /^山体 MT1 盖住了/);
    assert.equal('message' in w, false, '字段名是 text 不是 message');
  }
  assert.equal(warnings.some((w) => /水域|W1/.test(w.text)), false, '水域不提醒');
  assert.equal(JSON.stringify(doc), beforeDoc, '只读：不改 doc');
  // 提醒条 HTML 与 renderMountainWarn 的拼法同形（标题 + 每条 w.text，data-mt-warn 序号）
  const list = warnings;
  const html = '<div class="sk-warn-head">山体提醒 ' + list.length + ' 处 · 只提醒，不拦保存</div>'
    + list.map((w, i) => '<button type="button" class="sk-warn-item" data-mt-warn="' + i + '" title="点一下选中并跳到它">' + w.text + '</button>').join('');
  assert.match(html, /山体提醒 4 处 · 只提醒，不拦保存/);
  assert.match(html, /data-mt-warn="0"/);
  assert.match(html, /盖住了出生点/);
});

// 剔除（2026-12-16）：墙面上的竖向矩形，压到的墙 / 栏杆部分被挖掉；移走 / 删除自动恢复。
// 口径：矩形在墙面（宽沿墙、高竖直）；所有墙和栏杆都算；绑定被剔构件的宿主；持续生效。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  TOOL_TYPES, TOOLS, toolById, toolLabel, isDecorType, DECOR_TYPES,
  createRoom, createCut, createRailing, createWall, createPolyRoom, createCorridor, createBridge,
  createPlatform, createPolyPlatform, createDeck, createStair, findTool, moveTool, setCutGeometry, setToolField, removeTool, duplicateTool,
  resizeToolToAabb, captureRotation, applyRotation, mirrorToolsInPlace, mirrorToolCopies, arrayTools,
  setToolWallRailing, materializeAll, mountedDecor, toolUnion,
} from '../src/shared/leveltools.js';
import {
  CUT_DEPTH, CUT_MIN_SIZE, cutFrameOf, cutPanelObb, cutTargetFromShape, subtractCutFromParts,
  applyCutTools, isCutTool, cutPlaneOf,
} from '../src/shared/cut.js';
import { buildModel, shapeColor } from '../src/shared/model.js';

const AREA = { id: 'A1', aabb: [0, 40, 0, 30, 0, 8], name: '测试区' };
const VIEW3D = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const VIEW2D = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const PANELS = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const STYLE = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

function blankDoc() {
  return {
    meta: { levelId: 'C01', name: '剔除', version: 1 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}
const ctx = (extra = {}) => ({ area: AREA, z: 0, ...extra });
const shapesOf = (doc, id) => doc.birdseye.shapes.filter((s) => s.tool === id);
const geo = (doc, id) => shapesOf(doc, id)
  .map((s) => `${s.kind}|${s.part}|${s.aabb.map((v) => v.toFixed(4)).join(',')}`)
  .sort();
const r = (v) => Math.round(v * 1000) / 1000;

function rectWall() {
  return { key: 'wall:s:seg:0', kind: 'wall', aabb: [0, 4, 0, 0.3, 0, 3] };
}

test('工具表：剔除保留工具定义但不再列进装饰栏；不是「贴地承托」类装饰', () => {
  assert.ok(TOOL_TYPES.includes('cut'));
  assert.deepEqual(TOOL_TYPES.slice(-3), ['railing', 'cut', 'mountain']);
  const def = toolById('cut');
  assert.equal(def.cat, 'decor');
  assert.equal(def.label, '剔除');
  assert.equal(toolLabel('cut'), '剔除');
  assert.ok(Array.isArray(def.default) && def.default[0] > 0 && def.default[1] > 0);
  assert.ok(def.hint.includes('墙') && def.hint.includes('栏杆'));
  assert.equal(isDecorType('cut'), false, '剔除不参与贴地 / 自动挂载那套（不能把中心高度当地面）');
  assert.ok(!DECOR_TYPES.includes('cut'));
  assert.ok(TOOLS.some((t) => t.id === 'cut'));
  assert.equal(def.hiddenInRail, true, '剔除不占「装饰」工具列表的入口');
  assert.match(readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8'), /!item\.hiddenInRail/, '装饰栏按 hiddenInRail 过滤');
});

test('几何基：剔除自身平面 / 薄片标记 / 最小尺寸', () => {
  const tool = {
    type: 'cut', center: [5, 2, 1.5], yaw: 30, width: 2, height: 1.2, host: null,
  };
  const f = cutFrameOf(tool);
  assert.equal(r(f.center[0]), 5);
  assert.ok(Math.abs(f.u[0] - Math.cos(Math.PI / 6)) < 1e-9);
  assert.ok(Math.abs(f.u[1] - 0.5) < 1e-9);
  assert.equal(f.depth, CUT_DEPTH);
  const obb = cutPanelObb(tool);
  assert.deepEqual(obb.size, [2, 0.04, 1.2]);
  assert.equal(obb.center[2], 1.5);
  assert.equal(obb.yaw, 30);
  assert.equal(isCutTool(tool), true);
  assert.equal(isCutTool({ ...tool, width: 0 }), false);
  assert.equal(isCutTool({ ...tool, center: [0, 0] }), false);
});

test('纯几何：一个墙件被竖向矩形切成左 / 右 / 下 / 上四块，矩形内部不剩墙', () => {
  const part = rectWall();
  const cut = { type: 'cut', center: [2, 0.15, 1.5], yaw: 0, width: 1, height: 1, host: null };
  const out = subtractCutFromParts([part], cut, 'c0');
  assert.equal(out.length, 4);
  const covered = out.reduce((sum, p) => sum + (p.aabb[1] - p.aabb[0]) * (p.aabb[5] - p.aabb[4]), 0);
  assert.ok(Math.abs(covered - (4 * 3 - 1 * 1)) < 1e-6, '剩余墙面积 = 整面 12 − 剔除 1');
  for (const p of out) {
    const a = p.aabb;
    const ix = Math.max(0, Math.min(a[1], 2.5) - Math.max(a[0], 1.5));
    const iz = Math.max(0, Math.min(a[5], 2.0) - Math.max(a[4], 1.0));
    assert.ok(ix * iz < 1e-9, '剔除矩形里不许再留墙块：' + p.key);
  }
  // 没被压到的件 / 别的 kind 原样返回（key 与几何都不动）
  const untouched = { key: 'floor:0', kind: 'floor', aabb: [0, 4, 0, 4, 0, 0.4] };
  const far = { key: 'wall:s:seg:1', kind: 'wall', aabb: [10, 14, 0, 0.3, 0, 3] };
  assert.deepEqual(applyCutTools([cut], [untouched, far]), [untouched, far]);
  // 整个件都被矩形包住 → 整件消失
  assert.deepEqual(applyCutTools([cut], [{ key: 'w', kind: 'wall', aabb: [1.6, 2.4, 0, 0.3, 1.1, 1.9] }]), []);
});

test('斜墙件（obb）：剔除后剩余仍是带朝向的块，朝向不变', () => {
  const obb = { center: [2, 2, 1.5], size: [4, 0.3, 3], yaw: 35, pitch: 0, roll: 0 };
  const part = { key: 'wall:in:1:seg:0', kind: 'wall', obb, aabb: [0, 4, 0, 4, 0, 3] };
  const rad = 35 * Math.PI / 180;
  const cut = {
    type: 'cut', center: [2 + Math.cos(rad) * 0.5, 2 + Math.sin(rad) * 0.5, 1.5],
    yaw: 35, width: 1, height: 1, host: null,
  };
  const out = subtractCutFromParts([part], cut, 'c0');
  assert.ok(out.length >= 4);
  for (const p of out) {
    assert.ok(p.obb, '斜墙残块必须仍是 obb');
    assert.ok(Math.abs(p.obb.yaw - 35) < 1e-6, '朝向不变');
    assert.ok(p.key.startsWith('wall:in:1:seg:0:c0-'));
  }
});

test('房间墙：新建剔除 → 墙上出现洞；删除剔除 → 墙逐项恢复', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  const before = geo(doc, room.id);
  const res = createCut(doc, { center: [6, 7.85, 1.5], yaw: 0, width: 1.2, height: 1.2, hostToolId: room.id }, ctx());
  assert.equal(res.ok, true, res.reason);
  assert.deepEqual(res.tool.host, { tool: room.id });
  assert.equal(res.tool.type, 'cut');
  // 剔除自己是一块可选构件（kind = cut 的可见薄片），独立于被切的墙
  const mark = doc.birdseye.shapes.find((s) => s.kind === 'cut' && s.tool === res.tool.id);
  assert.ok(mark, '剔除本身必须物化出一个可点选的标记件');
  assert.equal(mark.group, `tool:${res.tool.id}`);
  assert.equal(mark.part, 'panel');
  assert.deepEqual(mark.obb.size.map(r), [1.2, 0.04, 1.2]);
  // 北墙出现缺口：所有剩余墙块都不与剔除矩形内部重叠
  const north = shapesOf(doc, room.id).filter((s) => s.kind === 'wall' && s.part.startsWith('wall:n:'));
  const wallN = shapesOf(doc, room.id).filter((s) => s.kind === 'wall');
  assert.ok(wallN.some((s) => s.part.includes(':c0-')), '被切到的墙块应换成分块 key');
  for (const s of north.concat(wallN)) {
    const a = s.aabb;
    const ix = Math.max(0, Math.min(a[1], 6.6) - Math.max(a[0], 5.4));
    const iy = Math.max(0, Math.min(a[3], 8.0) - Math.max(a[2], 7.7));
    const iz = Math.max(0, Math.min(a[5], 2.1) - Math.max(a[4], 0.9));
    // 剔除体积穿过墙厚：只有 genuinely 在矩形里的块才算违规（用 3D aabb 近似即可）
    if (ix > 1e-6 && iy > 1e-6 && iz > 1e-6) {
      // 南北墙都是 y 7.7..8 范围内；如果有块横跨矩形但又不在矩形里（左右/上下），其与矩形重叠为零。
      assert.fail('剔除矩形内部还有墙块：' + s.part);
    }
  }
  // 移除 → 墙块 / part / 几何恢复成建剔除前的样子（id 可重排）
  assert.equal(removeTool(doc, res.tool.id).ok, true);
  assert.deepEqual(geo(doc, room.id), before);
  assert.equal(doc.birdseye.shapes.some((s) => s.kind === 'cut'), false);
});

test('独立栏杆：矩形只剔除重合的一块，上下 / 左右都保留；撤掉恢复一根栏杆', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  const rail = createRailing(doc, { x0: 3, x1: 7, y0: 3, y1: 3.1 }, 'x', ctx({ hostToolId: room.id })).tool;
  assert.equal(shapesOf(doc, rail.id).length, 1);
  const cut = createCut(doc, { center: [5, 3.05, 0.5], yaw: 0, width: 1, height: 0.4, hostToolId: rail.host.tool }, ctx()).tool;
  const parts = shapesOf(doc, rail.id);
  assert.equal(parts.length, 4, '左 / 右 / 下 / 上四块');
  const sizes = parts.map((s) => s.obb.size.map(r).join('x')).sort();
  assert.deepEqual(sizes, ['1x0.1x0.3', '1x0.1x0.3', '1.5x0.1x1', '1.5x0.1x1'].sort());
  for (const s of parts) {
    assert.equal(s.kind, 'railing');
    assert.equal(s.tool, rail.id);
  }
  // 剔除中点不再被栏杆覆盖
  const mid = cut.center;
  for (const s of parts) {
    const a = s.aabb;
    assert.ok(!(mid[0] > a[0] + 0.01 && mid[0] < a[1] - 0.01
      && mid[1] > a[2] + 0.01 && mid[1] < a[3] - 0.01
      && mid[2] > a[4] + 0.01 && mid[2] < a[5] - 0.01), '矩形中心应被挖空');
  }
  removeTool(doc, cut.id);
  const restored = shapesOf(doc, rail.id);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].part, 'railing:main:rail');
});

test('被替换成栏杆的墙也吃剔除（三种载体都算）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  setToolWallRailing(doc, room.id, 's:0', true);
  const before = shapesOf(doc, room.id).filter((s) => s.kind === 'railing').length;
  assert.equal(before, 1);
  const cut = createCut(doc, { center: [6, 2.15, 0.5], yaw: 0, width: 1, height: 0.3, hostToolId: room.id }, ctx()).tool;
  const railed = shapesOf(doc, room.id).filter((s) => s.kind === 'railing');
  assert.ok(railed.length >= 4, '栏杆墙被挖掉一块后剩至少四块');
  assert.ok(railed.some((s) => String(s.part).startsWith('wall:s:rail:c0-')));
  removeTool(doc, cut.id);
  assert.equal(shapesOf(doc, room.id).filter((s) => s.kind === 'railing').length, before);
});

test('所有墙 / 栏杆：独立墙、通道侧墙、斜墙（自定义房间）、桥栏杆都能被剔除', () => {
  // 独立墙
  {
    const doc = blankDoc();
    const wall = createWall(doc, { x0: 3, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx()).tool;
    const cut = createCut(doc, { center: [6, 4.15, 1.5], yaw: 0, width: 1, height: 1, hostToolId: wall.id }, ctx());
    // 独立墙自己不是「能挂载的宿主」→ 不绑宿主，但几何照切
    assert.equal(cut.tool.host, null);
    assert.ok(shapesOf(doc, wall.id).length > 1);
  }
  // 通道侧墙
  {
    const doc = blankDoc();
    const cor = createCorridor(doc, [[3, 10, 0], [12, 10, 0]], ctx({ width: 2.4, wallHeight: 3, wallThickness: 0.3 })).tool;
    const cut = createCut(doc, { center: [7, 8.65, 1.5], yaw: 0, width: 1, height: 1, hostToolId: cor.id }, ctx()).tool;
    const walls = shapesOf(doc, cor.id).filter((s) => s.kind === 'wall');
    assert.ok(walls.some((s) => s.part.includes(':c0-')));
    assert.equal(findTool(doc, cut.id).host.tool, cor.id);
    removeTool(doc, cut.id);
    assert.ok(!shapesOf(doc, cor.id).some((s) => s.part.includes(':c0-')));
  }
  // 自定义房间的斜墙（obb）
  {
    const doc = blankDoc();
    const room = createPolyRoom(doc, [[2, 2], [10, 2], [8, 8], [2, 8]], ctx()).tool;
    const shape = shapesOf(doc, room.id).find((s) => s.kind === 'wall' && s.obb && Math.abs(s.obb.yaw) > 5);
    assert.ok(shape, '应有斜墙');
    const cut = createCut(doc, {
      center: [shape.obb.center[0], shape.obb.center[1], 1.5],
      yaw: shape.obb.yaw, width: 1, height: 1, hostToolId: room.id,
    }, ctx()).tool;
    assert.ok(shapesOf(doc, room.id).some((s) => s.part.includes(':c0-') && s.obb));
    assert.equal(findTool(doc, cut.id).host.tool, room.id);
  }
  // 桥栏杆
  {
    const doc = blankDoc();
    const br = createBridge(doc, [[3, 10, 0], [12, 10, 0]], ctx({ width: 2, wallThickness: 0 })).tool;
    const rail = shapesOf(doc, br.id).find((s) => s.kind === 'railing');
    assert.ok(rail);
    createCut(doc, {
      center: rail.obb.center.slice(), yaw: rail.obb.yaw, width: 1, height: 0.4, hostToolId: br.id,
    }, ctx());
    const sides = shapesOf(doc, br.id).filter((s) => s.kind === 'railing');
    assert.ok(sides.length > 2);
    assert.ok(sides.some((s) => s.part.includes(':c0-')));
  }
});

test('宿主绑定：移动 / 缩放 / 旋转 / 修改尺寸时，剔除和缺口一起动；删宿主连剔除一起删', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  const cut = createCut(doc, { center: [6, 7.85, 1.5], yaw: 0, width: 1.2, height: 1.2, hostToolId: room.id }, ctx()).tool;
  // 拖宿主：剔除跟着走
  assert.equal(moveTool(doc, room.id, [1, 2, 0]), true);
  assert.deepEqual(cut.center, [7, 9.85, 1.5]);
  assert.ok(shapesOf(doc, room.id).some((s) => s.part.includes(':c0-')), '移到新位置的墙仍被同一矩形切着');
  // 宿主升降：剔除的中心高度一起升降
  setToolField(doc, room.id, 'z', 1);
  assert.equal(cut.center[2], 2.5);
  // 缩放宿主：位置按比例挪，尺寸不跟着放大
  const beforeSize = [cut.width, cut.height];
  const u = toolUnion(doc, room.id);
  const ok = resizeToolToAabb(doc, room.id, [u[0] - 1, u[1] + 1, u[2] - 1, u[3] + 1, u[4], u[5]]);
  assert.equal(ok.ok, true, ok.reason);
  assert.deepEqual([cut.width, cut.height], beforeSize);
  assert.ok(cut.center[1] > 9.85, '北墙变远 → 剔除也跟着往北挪');
  // 宿主旋转 90°：剔除的位置 / 朝向一起转
  const yawBefore = cut.yaw;
  const basis = captureRotation(doc, [room.id]);
  assert.equal(basis.ok, true);
  assert.equal(applyRotation(doc, basis, 90).ok, true);
  assert.equal(r(cut.yaw), r(yawBefore + 90));
  // 复制宿主 → 连剔除副本一起复制，并各自挂到副本宿主上
  const dup = duplicateTool(doc, room.id);
  const copies = doc.birdseye.tools.filter((t) => t.type === 'cut');
  assert.equal(copies.length, 2);
  const copy = copies.find((t) => t.id !== cut.id);
  assert.equal(copy.host.tool, dup.tool.id);
  assert.deepEqual(copy.center, [cut.center[0] + 1, cut.center[1], cut.center[2]]);
  // 删除宿主 → 剔除跟着删；留下的另一个宿主的墙仍正常
  const cutId = cut.id;
  removeTool(doc, room.id);
  assert.equal(findTool(doc, cutId), null);
  assert.equal(mountedDecor(doc, room.id).length, 0);
  assert.equal(findTool(doc, copy.id).host.tool, dup.tool.id);
});

test('镜像 / 镜像复制也会把剔除按中线翻过去（位置 + 朝向）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  const cut = createCut(doc, { center: [6, 7.85, 1.5], yaw: 0, width: 1.2, height: 1.2, hostToolId: room.id }, ctx()).tool;
  // 沿 X 轴翻（左右镜像 → y 不变）：yaw 0 变 180（仍沿墙方向），x 镜像
  const beforeYaw = cut.yaw;
  const res = mirrorToolsInPlace(doc, [room.id], 'x');
  assert.equal(res.ok, true, res.reason);
  assert.equal(cut.host.tool, room.id);
  assert.ok(Math.abs(cut.yaw - (180 - beforeYaw)) < 1e-6);
  assert.ok(Math.abs(cut.center[0] - 6) < 1e-6, '绕选区中心翻，中心还在原地');
  // 镜像复制：副本跟着房间副本走，挂在副本宿主上
  const made = mirrorToolCopies(doc, [room.id], 'x');
  assert.equal(made.ok, true, made.reason);
  const cutCopies = doc.birdseye.tools.filter((t) => t.type === 'cut' && t.id !== cut.id);
  assert.ok(cutCopies.length >= 1);
  assert.ok(cutCopies.every((t) => t.host && t.host.tool && t.host.tool !== room.id));
});

test('阵列：宿主复制时剔除副本一起走，几何照样切开', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  createCut(doc, { center: [6, 7.85, 1.5], yaw: 0, width: 1.2, height: 1.2, hostToolId: room.id }, ctx());
  const before = doc.birdseye.tools.filter((t) => t.type === 'cut').length;
  const out = arrayTools(doc, [room.id], { count: 3, dx: 12, dy: 0 });
  assert.equal(out.ok, true, out.reason);
  assert.equal(doc.birdseye.tools.filter((t) => t.type === 'cut').length, before * 3);
  for (const id of out.ids) {
    assert.ok(shapesOf(doc, id).some((s) => s.kind === 'wall' && s.part.includes(':c')), '每间复制的房都得有被切过的墙');
  }
});

test('改剔除矩形：宽度 / 高度 / 中心高度 / 拖动都会实时改缺口；2D 中心点保留 z', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  const cut = createCut(doc, { center: [6, 7.85, 1.5], yaw: 0, width: 1.2, height: 1.2, hostToolId: room.id }, ctx()).tool;
  assert.equal(setCutGeometry(doc, cut.id, { width: 2, height: 0.8 }).ok, true);
  assert.equal(cut.width, 2);
  assert.equal(cut.height, 0.8);
  assert.equal(setCutGeometry(doc, cut.id, { width: 0.01 }).ok, true);
  assert.equal(cut.width, CUT_MIN_SIZE, '过小的宽被夹到最小 0.2 m');
  assert.equal(setToolField(doc, cut.id, 'height', 0.5).ok, true);
  assert.equal(cut.height, 0.5);
  assert.equal(setToolField(doc, cut.id, 'centerZ', 2).ok, true);
  assert.equal(cut.center[2], 2);
  assert.equal(setToolField(doc, cut.id, 'centerX', 5).ok, true);
  assert.equal(cut.center[0], 5);
  assert.equal(setToolField(doc, cut.id, 'width', 0).ok, true);
  assert.equal(cut.width, CUT_MIN_SIZE);
  // 拖动：中心在平面 / 高度上改，z 不被吞
  assert.equal(moveTool(doc, cut.id, [-1, 0, -0.25]), true);
  assert.deepEqual(cut.center, [4, 7.85, 1.75]);
  // 移离墙 → 缺口合上（墙回到完整状态：north 没有分块 key）
  moveTool(doc, cut.id, [0, -3, 0]);
  assert.ok(!shapesOf(doc, room.id).some((s) => s.kind === 'wall' && String(s.part).startsWith('wall:n:') && s.part.includes(':c')));
  // 拖回 → 又出现洞
  moveTool(doc, cut.id, [0, 3, 0]);
  assert.ok(shapesOf(doc, room.id).some((s) => s.kind === 'wall' && s.part.includes(':c')));
});

test('宿主绑定来自「被点中的墙 / 栏杆所属的宿主」', () => {
  const doc = blankDoc();
  const platform = createPlatform(doc, { x0: 2, x1: 12, y0: 2, y1: 10 }, ctx()).tool;
  const rail = createRailing(doc, { x0: 4, x1: 9, y0: 5, y1: 5.1 }, 'x', ctx({ hostToolId: platform.id })).tool;
  const railShape = shapesOf(doc, rail.id)[0];
  const target = cutTargetFromShape(railShape, doc.birdseye.tools);
  assert.ok(target);
  assert.equal(target.hostId, platform.id, '栏杆挂在平台上 → 剔除绑平台');
  assert.equal(target.yaw, 0);
  assert.equal(r(target.length), 5);
  const cut = createCut(doc, { center: [6, 5.05, 0.5], yaw: 0, width: 1, height: 0.4, hostToolId: target.hostId }, ctx()).tool;
  assert.deepEqual(cut.host, { tool: platform.id });
  moveTool(doc, platform.id, [2, 0, 0]);
  assert.equal(cut.center[0], 8, '平台挪，剔除跟着挪');
  // 不带宿主的栏杆 / 墙：剔除也不绑（几何照样切）
  const freeDoc = blankDoc();
  const freeRail = createRailing(freeDoc, { x0: 4, x1: 9, y0: 5, y1: 5.1 }, 'x', ctx()).tool;
  assert.equal(freeRail.host, null);
  assert.equal(cutTargetFromShape(shapesOf(freeDoc, freeRail.id)[0], freeDoc.birdseye.tools).hostId, '');
});

test('模型：剔除标记是可选构件（kind = cut）并有图例颜色', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  const cut = createCut(doc, { center: [6, 7.85, 1.5], yaw: 0, width: 1.2, height: 1.2, hostToolId: room.id }, ctx()).tool;
  const model = buildModel(doc);
  const mark = model.shapes.find((s) => s.kind === 'cut');
  assert.ok(mark);
  assert.equal(mark.tool, cut.id);
  assert.equal(mark.group, `tool:${cut.id}`);
  assert.equal(mark.levelIndex, 0);
  assert.ok(model.tools.some((t) => t.id === cut.id && t.type === 'cut'));
  assert.ok(/^#[0-9a-f]{6}$/i.test(shapeColor(model, 'cut')));
  assert.ok(mark.aabb[5] - mark.aabb[4] > 1.1, '标记的 aabb 有高度（能点中）');
});

test('工作台接线：2D / 3D 创建与选中、3D 八个拉伸手柄、右栏参数都在', () => {
  // 3D：剔除标记网格 + 点选（切墙时跳过剔除薄片）、拖出矩形、八个手柄
  assert.match(VIEW3D, /shape\.kind === 'cut'/);
  assert.match(VIEW3D, /function cutMesh\(/);
  assert.match(VIEW3D, /function cutTargetFromShape|cutTargetFromShape\(/);
  assert.match(VIEW3D, /CUT_HANDLE_SIGNS/);
  assert.match(VIEW3D, /v3-cut-handle/);
  assert.match(VIEW3D, /beginCutHandleDrag/);
  assert.match(VIEW3D, /onCutGeometry/);
  assert.match(VIEW3D, /type: 'cutmove'/);
  assert.match(VIEW3D, /pickAtAccepting/);
  // 2D：沿墙拖宽度 + 两端手柄 + 选中框 / 命中
  assert.match(VIEW2D, /tool\.id === 'cut'/);
  assert.match(VIEW2D, /data-handle="cw:\$\{along\}"/);
  assert.match(VIEW2D, /callbacks\.onCutGeometry/);
  assert.match(VIEW2D, /shape\.kind === 'cut'/);
  // 主控：创建 / 改几何 / 编辑器提示
  assert.match(MAIN, /createCut\(/);
  assert.match(MAIN, /function applyCutGeometry/);
  assert.match(MAIN, /onCutGeometry/);
  assert.match(MAIN, /onCutEditEnd/);
  // 右栏：宽 / 高 / 中心高度 / 朝向 + 绑定宿主
  assert.match(PANELS, /tool\.type === 'cut'/);
  assert.match(PANELS, /剔除宽（米）/);
  assert.match(PANELS, /剔除高（米）/);
  assert.match(PANELS, /中心高度（米）/);
  assert.match(PANELS, /cutHostRows/);
  // 样式：手柄层
  assert.match(STYLE, /\.canvas3d \.v3-cut-handles/);
  assert.match(STYLE, /\.canvas3d \.v3-cut-handle\b/);
});

test('构建包 / UE / 计划图脚本：剔除标记不生成引擎构件或计划图件', () => {
  // 这几条是源码出口守卫（跨语言的实际断言在 Python 侧 tests/test_cut.py）
  for (const [name, text] of [
    ['build_package.py', readFileSync(new URL('../../scripts/build_package.py', import.meta.url), 'utf8')],
    ['gen_ue_blockout.py', readFileSync(new URL('../../scripts/gen_ue_blockout.py', import.meta.url), 'utf8')],
    ['gen_plan.py', readFileSync(new URL('../../scripts/gen_plan.py', import.meta.url), 'utf8')],
    ['drift_ue.py', readFileSync(new URL('../../scripts/drift_ue.py', import.meta.url), 'utf8')],
  ]) {
    assert.match(text, /kind == "cut"/, name + ' 要跳过 cut');
  }
});

// ---------------------------------------------------------------------------
// 地板剔除（2026-12-17）：房间 / 平台的地板 + 装饰·平台的台板
// ---------------------------------------------------------------------------

test('地板剔除几何基：plane = floor、水平薄片（宽 × 深 × 0.04）、合法值', () => {
  const tool = { type: 'cut', plane: 'floor', center: [5, 4, 3], yaw: 30, width: 2, height: 1.5, host: null };
  const f = cutFrameOf(tool);
  assert.equal(f.plane, 'floor');
  assert.equal(cutPlaneOf(tool), 'floor');
  assert.equal(cutPlaneOf({ type: 'cut' }), 'wall', '老记录没有 plane = 墙面');
  assert.ok(Math.abs(f.u[2]) < 1e-9 && Math.abs(f.v[2]) < 1e-9);
  assert.deepEqual(f.w, [0, 0, 1]);
  const obb = cutPanelObb(tool);
  assert.deepEqual(obb.size.map(r), [2, 1.5, 0.04]);
  assert.equal(obb.yaw, 30);
  assert.equal(r(obb.center[2]), 3.02, '薄片贴在地板顶面之上');
  assert.equal(isCutTool(tool), true);
  assert.equal(isCutTool({ ...tool, plane: 'ceiling' }), false);
});

test('纯几何：水平矩形把地板件整厚挖成四块；墙 / 栏杆不受地板剔除影响', () => {
  const floorPart = { key: 'floor', kind: 'floor', aabb: [0, 4, 0, 4, -0.4, 0] };
  const wallPart = { key: 'wall', kind: 'wall', aabb: [0, 4, 0, 0.3, -0.4, 3] };
  const cut = { type: 'cut', plane: 'floor', center: [2, 2, 0], yaw: 0, width: 1, height: 1, host: null };
  const out = subtractCutFromParts([floorPart, wallPart], cut, 'c0');
  const floors = out.filter((p) => p.kind === 'floor');
  assert.equal(floors.length, 4);
  assert.ok(out.includes(wallPart), '墙件原样返回');
  const area = floors.reduce((sum, p) => sum + (p.aabb[1] - p.aabb[0]) * (p.aabb[3] - p.aabb[2]), 0);
  assert.ok(Math.abs(area - 15) < 1e-6, '剩余地板面积 = 16 − 1');
  for (const p of floors) {
    assert.equal(p.aabb[4], -0.4, '板底不变');
    assert.equal(p.aabb[5], 0, '板顶不变（整块板厚穿透）');
    assert.ok(p.key.startsWith('floor:c0-'));
    const a = p.aabb;
    const ix = Math.max(0, Math.min(a[1], 2.5) - Math.max(a[0], 1.5));
    const iy = Math.max(0, Math.min(a[3], 2.5) - Math.max(a[2], 1.5));
    assert.ok(ix * iy < 1e-9, '剔除矩形里不许再留地板块');
  }
  // 整个地板都在矩形里 → 整件消失
  assert.deepEqual(subtractCutFromParts([floorPart], { ...cut, width: 5, height: 5 }), []);
  // 墙剔除不会因为旁边有 floor 件误切地面
  const wallCut = { type: 'cut', center: [2, 0.15, 1.5], yaw: 0, width: 1, height: 1, host: null };
  const out2 = subtractCutFromParts([floorPart, wallPart], wallCut, 'c0');
  assert.ok(out2.includes(floorPart), '地板件不被墙面剔除动到');
  assert.equal(out2.filter((p) => p.kind === 'wall').length, 4);
});

test('旋转地板件（obb）：挖完的残块仍是同朝向 obb，宽 / 深按它的本地轴切', () => {
  const obb = { center: [2, 2, -0.2], size: [4, 4, 0.4], yaw: 30, pitch: 0, roll: 0 };
  const part = { key: 'floor', kind: 'floor', obb, aabb: [-0.732, 4.732, -0.732, 4.732, -0.4, 0] };
  const cut = { type: 'cut', plane: 'floor', center: [2, 2, 0], yaw: 30, width: 1, height: 1, host: null };
  const out = subtractCutFromParts([part], cut, 'c0');
  assert.ok(out.length >= 4);
  for (const p of out) {
    assert.ok(p.obb, '残块仍是带朝向的');
    assert.ok(Math.abs(p.obb.yaw - 30) < 1e-6, '朝向不变');
    assert.equal(p.kind, 'floor');
    assert.ok(p.key.startsWith('floor:c0-'));
  }
  const area = out.reduce((sum, p) => sum + p.obb.size[0] * p.obb.size[1], 0);
  assert.ok(Math.abs(area - 15) < 1e-3, '旋转件也只剩 16 − 1 面积');
});

test('房间地板：新建地板剔除 → 地板开洞；墙不动；删剔除 → 原样恢复', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
  const wallBefore = shapesOf(doc, room.id).filter((s) => s.kind === 'wall').map((s) => JSON.stringify([s.part, s.aabb]));
  const res = createCut(doc, {
    center: [6, 5, 0], yaw: 0, width: 2, height: 1.5, plane: 'floor', hostToolId: room.id,
  }, ctx());
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.tool.plane, 'floor');
  assert.deepEqual(res.tool.host, { tool: room.id });
  const floors = shapesOf(doc, room.id).filter((s) => s.kind === 'floor');
  assert.equal(floors.length, 4);
  assert.ok(floors.every((s) => s.part.includes(':c0-')));
  const area = floors.reduce((sum, s) => sum + (s.aabb[1] - s.aabb[0]) * (s.aabb[3] - s.aabb[2]), 0);
  assert.ok(Math.abs(area - (48 - 3)) < 1e-6, '房间地面 8×6 减去 2×1.5');
  for (const s of floors) {
    assert.equal(s.aabb[4], -0.4);
    assert.equal(s.aabb[5], 0);
  }
  const wallAfter = shapesOf(doc, room.id).filter((s) => s.kind === 'wall').map((s) => JSON.stringify([s.part, s.aabb]));
  assert.deepEqual(wallAfter, wallBefore, '墙一块不多少一块');
  // 剔除标记是水平薄片，且仍只有一块
  const mark = doc.birdseye.shapes.find((s) => s.kind === 'cut');
  assert.deepEqual(mark.obb.size.map(r), [2, 1.5, 0.04]);
  removeTool(doc, res.tool.id);
  const restored = shapesOf(doc, room.id).filter((s) => s.kind === 'floor');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].part, 'floor');
  assert.deepEqual(restored[0].aabb.map(r), [2, 10, 2, 8, -0.4, 0]);
});

test('矩形平台 / 自定义平台的地板都吃剔除；自定义房间也吃', () => {
  // 矩形平台
  {
    const doc = blankDoc();
    const platform = createPlatform(doc, { x0: 2, x1: 12, y0: 2, y1: 10 }, ctx()).tool;
    const cut = createCut(doc, {
      center: [6, 5, 0], yaw: 0, width: 1.5, height: 1.5, plane: 'floor', hostToolId: platform.id,
    }, ctx()).tool;
    assert.equal(cut.host.tool, platform.id);
    const parts = shapesOf(doc, platform.id);
    assert.equal(parts.length, 4);
    assert.ok(parts.every((s) => s.kind === 'floor' && s.part.includes(':c0-')));
    removeTool(doc, cut.id);
    assert.equal(shapesOf(doc, platform.id).length, 1);
  }
  // 自定义平台（正交轮廓 → 切片地板）
  {
    const doc = blankDoc();
    const pp = createPolyPlatform(doc, [[2, 2], [12, 2], [12, 6], [7, 6], [7, 10], [2, 10]], ctx()).tool;
    const before = shapesOf(doc, pp.id).length;
    const cut = createCut(doc, {
      center: [9, 4, 0], yaw: 0, width: 1, height: 1, plane: 'floor', hostToolId: pp.id,
    }, ctx()).tool;
    const parts = shapesOf(doc, pp.id).filter((s) => s.kind === 'floor');
    assert.ok(parts.some((s) => s.part.includes(':c0-')), '自定义平台地板被切');
    assert.ok(parts.length >= before, '切片数不减');
    removeTool(doc, cut.id);
    assert.equal(shapesOf(doc, pp.id).length, before);
  }
  // 自定义房间（多块地板切片一起参与）
  {
    const doc = blankDoc();
    const room = createPolyRoom(doc, [[2, 2], [10, 2], [8, 8], [2, 8]], ctx()).tool;
    const cut = createCut(doc, {
      center: [5, 4, 0], yaw: 0, width: 1.5, height: 1.5, plane: 'floor', hostToolId: room.id,
    }, ctx()).tool;
    assert.ok(shapesOf(doc, room.id).some((s) => s.kind === 'floor' && s.part.includes(':c0-')));
    assert.equal(cut.host.tool, room.id);
  }
});

test('装饰·平台（deck）：台板开洞、支承件不动；移动 / 旋转 / 改高 / 复制 / 删除都跟着走', () => {
  const doc = blankDoc();
  const deck = createDeck(doc, { x0: 2, x1: 8, y0: 2, y1: 8 }, ctx()).tool;
  const before = shapesOf(doc, deck.id);
  const plateShape = before.find((s) => s.kind === 'platform');
  const target = cutTargetFromShape(plateShape, doc.birdseye.tools);
  assert.ok(target);
  assert.equal(target.plane, 'floor');
  assert.equal(target.hostId, deck.id);
  assert.equal(target.depth, 6);
  assert.equal(target.top, 3);
  const cylBefore = before.filter((s) => s.kind === 'cylinder').length;
  assert.equal(cylBefore, 4);
  const cut = createCut(doc, {
    center: [5, 5, target.top], yaw: 0, width: 2, height: 2, plane: 'floor', hostToolId: target.hostId,
  }, ctx()).tool;
  assert.deepEqual(cut.host, { tool: deck.id });
  assert.equal(shapesOf(doc, deck.id).filter((s) => s.kind === 'cylinder').length, cylBefore, '支承不动');
  const plates = shapesOf(doc, deck.id).filter((s) => s.kind === 'platform');
  assert.equal(plates.length, 4);
  assert.ok(plates.every((s) => s.part.includes(':c0-')));
  const area = plates.reduce((sum, s) => sum + (s.obb
    ? s.obb.size[0] * s.obb.size[1]
    : (s.aabb[1] - s.aabb[0]) * (s.aabb[3] - s.aabb[2])), 0);
  assert.ok(Math.abs(area - (36 - 4)) < 1e-3, '台板 6×6 减去 2×2');
  // 拖动 deck：剔除中心跟着走，缺口还在
  assert.equal(moveTool(doc, deck.id, [1, 2, 3]), true);
  assert.deepEqual(cut.center, [6, 7, 6]);
  assert.equal(shapesOf(doc, deck.id).filter((s) => s.kind === 'platform').length, 4);
  // 改距地高：剔除的顶面标高跟着台板顶面
  assert.equal(setToolField(doc, deck.id, 'height', 4).ok, true);
  assert.equal(r(cut.center[2]), 7);
  assert.equal(shapesOf(doc, deck.id).filter((s) => s.kind === 'platform').length, 4);
  // 缩放（AABB 手柄）：高度变了顶面跟着走，地板仍被切
  const unionBefore = toolUnion(doc, deck.id);
  const resized = resizeToolToAabb(doc, deck.id, [1, 9, 1, 9, unionBefore[4], 9]);
  assert.equal(resized.ok, true, resized.reason);
  assert.equal(r(cut.center[2]), 9, '缩放后顶面上移，剔除顶面标高一起上移');
  assert.equal(shapesOf(doc, deck.id).filter((s) => s.kind === 'platform').length, 4);
  // 旋转 deck：剔除跟着绕同一中心转，朝向一起转
  const basis = captureRotation(doc, [deck.id]);
  assert.equal(basis.ok, true);
  assert.equal(applyRotation(doc, basis, 30).ok, true);
  assert.equal(r(cut.yaw), 30);
  assert.equal(shapesOf(doc, deck.id).filter((s) => s.kind === 'platform').length, 4);
  // 复制 deck：剔除副本挂在 deck 副本上
  const dup = duplicateTool(doc, deck.id);
  const cuts = doc.birdseye.tools.filter((t) => t.type === 'cut');
  assert.equal(cuts.length, 2);
  const copy = cuts.find((t) => t.id !== cut.id);
  assert.equal(copy.host.tool, dup.tool.id);
  assert.ok(shapesOf(doc, dup.tool.id).some((s) => s.kind === 'platform' && s.part.includes(':c0-')));
  // 删除原 deck：原剔除一起删，副本不受影响
  removeTool(doc, deck.id);
  assert.equal(findTool(doc, cut.id), null);
  assert.ok(findTool(doc, copy.id));
});

test('地板剔除只管自己的宿主 / 类别：不误伤通道地板、楼梯平台、另一个标高的地板', () => {
  // 走廊地板件 kind=floor，但通道不是可剔除地板类别
  {
    const doc = blankDoc();
    const cor = createCorridor(doc, [[3, 10, 0], [12, 10, 0]], ctx({ width: 2.4, wallHeight: 3, wallThickness: 0.3 })).tool;
    const floorsBefore = shapesOf(doc, cor.id).filter((s) => s.kind === 'floor').map((s) => JSON.stringify(s.aabb));
    // 无宿主的地板剔除 + 绑定通道的剔除都不切通道地面
    createCut(doc, { center: [7, 10, 0], yaw: 0, width: 2, height: 2, plane: 'floor', hostToolId: cor.id }, ctx());
    assert.equal(findTool(doc, doc.birdseye.tools.at(-1).id).host, null, '通道不是地板剔除宿主');
    assert.deepEqual(shapesOf(doc, cor.id).filter((s) => s.kind === 'floor').map((s) => JSON.stringify(s.aabb)), floorsBefore);
  }
  // 两个标高的地板：绑定下层房间的剔除不切上面 deck 的台板
  {
    const doc = blankDoc();
    const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, ctx()).tool;
    const deck = createDeck(doc, { x0: 2, x1: 8, y0: 2, y1: 8 }, ctx({ hostToolId: room.id })).tool;
    createCut(doc, { center: [5, 5, 0], yaw: 0, width: 2, height: 2, plane: 'floor', hostToolId: room.id }, ctx());
    const deckPlates = shapesOf(doc, deck.id).filter((s) => s.kind === 'platform');
    assert.equal(deckPlates.length, 1, 'deck 的台板没被下层房间的剔除切到');
    assert.equal(deckPlates[0].part, 'body');
  }
  // 楼梯的转角平台 kind=platform，但楼梯不在可剔除地板类别
  {
    const doc = blankDoc();
    const st = createStair(doc, [[2, 2], [2, 6], [6, 6]], ctx()).tool;
    const landingBefore = shapesOf(doc, st.id).filter((s) => s.kind === 'platform').length;
    assert.ok(landingBefore >= 1, '这个楼梯应有转角平台');
    createCut(doc, { center: [2, 6, 0.5], yaw: 0, width: 0.5, height: 0.5, plane: 'floor' }, ctx());
    assert.equal(shapesOf(doc, st.id).filter((s) => s.kind === 'platform').length, landingBefore, '楼梯平台不被地板剔除切');
  }
});

test('地板剔除也检查界面接线：3D / 2D 都能点地板起草、地板手柄 / 右栏标签就位', () => {
  assert.match(VIEW3D, /target\.plane === 'floor'/);
  assert.match(VIEW3D, /planeOfFloorCut/);
  assert.match(VIEW3D, /frame\.plane === 'floor'/);
  assert.match(VIEW3D, /plane: 'floor'/);
  assert.match(VIEW2D, /target\.plane === 'floor'/);
  assert.match(VIEW2D, /FLOOR_CUT_HANDLE_SIGNS/);
  assert.match(VIEW2D, /data-handle="cf:\$\{su\}:\$\{sv\}"/);
  assert.ok(VIEW2D.includes('cf:(-?1|0):(-?1|0)'), 'cf 手柄解析要认带 0 的边中点手柄（不只是四个角）');
  assert.match(VIEW2D, /type: 'cutfloor'/);
  assert.match(VIEW2D, /plane: 'floor'/);
  assert.match(PANELS, /cutPlaneOf\(tool\) === 'floor'/);
  assert.match(PANELS, /剔除长（米）/);
  assert.match(PANELS, /顶面高度（米）/);
  assert.match(MAIN, /onCutMiss: \(\) => toast\('剔除要拖在墙、栏杆、房间 \/ 平台的地板/);
});

test('房间里的装饰·平台：复制房间连 deck 上的剔除副本一起；删房间连 deck 与剔除一起删', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 14, y0: 2, y1: 12 }, ctx()).tool;
  const deck = createDeck(doc, { x0: 4, x1: 10, y0: 4, y1: 10 }, ctx({ hostToolId: room.id })).tool;
  assert.deepEqual(deck.host, { tool: room.id }, 'deck 挂在房间里');
  const cut = createCut(doc, {
    center: [7, 7, deck.z + deck.height], yaw: 0, width: 2, height: 2, plane: 'floor', hostToolId: deck.id,
  }, ctx()).tool;
  assert.deepEqual(cut.host, { tool: deck.id });
  const dup = duplicateTool(doc, room.id);
  const cuts = doc.birdseye.tools.filter((t) => t.type === 'cut');
  assert.equal(cuts.length, 2);
  const copy = cuts.find((t) => t.id !== cut.id);
  const deckCopy = doc.birdseye.tools.find((t) => t.type === 'deck' && t.host && t.host.tool === dup.tool.id);
  assert.ok(deckCopy, '副本 deck 挂在副本房间上');
  assert.equal(copy.host.tool, deckCopy.id, '副本剔除挂在副本 deck 上');
  assert.ok(shapesOf(doc, deckCopy.id).some((s) => s.kind === 'platform' && s.part.includes(':c0-')), '副本台板也被挖洞');
  // 旋转房间：deck 与 deck 上的剔除一起转
  const basis = captureRotation(doc, [room.id]);
  assert.equal(applyRotation(doc, basis, 30).ok, true);
  assert.ok(Math.abs(cut.yaw - 30) < 1e-6, '房间旋转后，deck 上的剔除朝向也转了');
  // 删除原房间：deck 与它的剔除都跟着删掉，副本还在
  removeTool(doc, room.id);
  assert.equal(findTool(doc, deck.id), null);
  assert.equal(findTool(doc, cut.id), null);
  assert.ok(findTool(doc, copy.id));
});

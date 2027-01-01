// 可交互门的外观（2026-12-31 批次②b，照效果图与用户确认）：2D 琥珀 / 灰褐、3D 文字标签、左栏门窗 SVG 图标、
// 右栏面板单行灰字、老关卡装饰门提示一次、山体提醒补可交互门。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createRoom, createDoor, createWall, createMechDoor, setMechDoorSize, MECH_DOOR_TYPE, TOOLS,
  createPolyRoom, polyRoomSides, createCorridor,
} from '../src/shared/leveltools.js';
import {
  mechDoorWallThickness, wallShapeThickness, mechDoorOpenSign, hostInteriorContains,
} from '../src/shared/mech-door-look.js';
import { pointInPolygon } from '../src/shared/bridge-plan.js';
import { pointSegmentDistance } from '../src/shared/geometry.js';
import { buildModel, DEFAULT_LEGEND } from '../src/shared/model.js';
import { decorativeDoorCount, decorativeDoorTip } from '../src/shared/decorative-door-tip.js';
import { mountainWarnings } from '../src/shared/mountain-warnings.js';
import { stageByNo } from '../src/renderer/stages.js';
import { sideHtml, terrainContentHtml } from '../src/renderer/panels.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const PANELS = read('../src/renderer/panels.js');
const CSS = read('../src/renderer/style.css');

function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = to ? text.indexOf(to, i + from.length) : text.length;
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}
function branch(text, marker, len = 1600) {
  const i = text.indexOf(marker);
  assert.ok(i >= 0, '找不到分支：' + marker);
  return text.slice(i, i + len);
}

const AREA = { id: 'A1', aabb: [-5, 30, -5, 30, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
const COPIES = [{ id: 'BI01', name: '机关_门01', kind: 'basic', source: { id: 'mech.door01', version: 1 } }];
function blankDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'T02', name: '可交互门外观测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}
function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: 3, copies: COPIES, ...extra };
}
function panelHtml(doc, placementId) {
  const selection = { type: 'proto', id: placementId };
  return sideHtml({
    doc, model: buildModel(doc), selected: [selection], selection,
    stage: stageByNo('13'), sideTab: 'props', docs: null,
    validation: { status: 'idle' }, axisMode: 'ue', conceptPlan: true,
  });
}

// ---------------------------------------------------------------- 2D

test('2D：装饰门是灰褐实心细条、不再画开门方向虚线；可交互门不物化门板', () => {
  assert.equal(DEFAULT_LEGEND.door, '#8A7B6E', '装饰门图例色 = 效果图灰褐');
  const door = branch(VIEW2D, "shape.kind === 'door'");
  assert.doesNotMatch(door, /stroke-dasharray/, '装饰门 2D 不再画开门方向虚线');
  assert.doesNotMatch(door, /hingeX|hingeY/, '旧的开启弧 / 虚线代码已去掉');
  assert.match(door, /obbPlanPolygon\(shape\.obb\)/, '转过角度的装饰门仍按自身朝向画');
  assert.match(door, /fill-opacity="\$\{dim \? 0\.1 : Math\.min\(1, op \* 1\.6\)\}"/, '仍是实心细条（实心填充不减弱）');

  const doc = blankDoc();
  createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  assert.equal(doc.birdseye.shapes.some((s) => s.kind === 'door'), false, '可交互门仍不物化门板');
});

test('2D：可交互门画亮琥珀实心细条（长 = 洞口宽、厚 = 墙厚）+ 一条开门方向虚线，点选挂配对落点', () => {
  const body = slice(VIEW2D, 'function paintMechDoors(', 'function paintPrototypePlacements(');
  assert.match(body, /type === 'mechdoor'/, '只画可交互门');
  assert.match(body, /const w = Math\.max\(0\.2, Number\(door\.width\)/, '长 = 洞口宽');
  assert.match(body, /const th = Math\.max\(0\.05, mechDoorWallThickness\(door, model\)\)/, '厚 = 宿主墙厚（不再用门板厚 door.thickness）');
  assert.doesNotMatch(body, /Number\(door\.thickness\)/, '门板厚（params.doorThickness，8 cm）不拿来画洞口');
  assert.match(body, /ink\('mechdoor'\)/, '颜色走主题的亮琥珀（--canvas-mechdoor）');
  assert.match(body, /class="s2-mech-door-bar"[^>]*fill="\$\{barColor\}" fill-opacity="1"/, '实心亮琥珀细条');
  assert.match(body, /class="s2-mech-door-open"[^>]*stroke="\$\{openColor\}"[^>]*stroke-dasharray="4 3"/, '一条白色竖虚线表示开门方向');
  assert.match(body, /data-ref="proto:\$\{esc\(pid\)\}"/, '点这条门仍选中配对的机关落点');

  // 主题色：深色亮琥珀 #F0A81E、浅色压深保证看得清；白色虚线两套都在。
  const root = slice(CSS, ':root {', '\n}');
  assert.match(root, /--canvas-mechdoor: #F0A81E;/, '深色主题亮琥珀 #F0A81E');
  assert.match(root, /--canvas-mechdoor-open: #F5F5F5;/);
  const light = slice(CSS, 'html[data-theme="light"] {', '\n}');
  assert.match(light, /--canvas-mechdoor: #/, '浅色主题也有一套可读的琥珀');
  assert.match(light, /--canvas-mechdoor-open: #F5F5F5;/);
  assert.match(MAIN, /mechdoor: read\('--canvas-mechdoor'\)/, '画布调色板把琥珀色交给 2D');

  // 画法调用在落点框之前（落点框 / 选中高亮压在门条上）。
  assert.ok(VIEW2D.indexOf('const mechDoorPaint = paintMechDoors(sel);')
    < VIEW2D.indexOf('const protoPlacementPaint = paintPrototypePlacements(sel);'), '先画门条再画落点框');
});

test('2D：可交互门的落点框按门洞宽高画，不再是 202×20 的副本外框', () => {
  const body = slice(VIEW2D, 'function paintPrototypePlacements(', '/** 遭遇');
  assert.match(body, /mechDoorToolOfPlacement\(p\)/, '配对可交互门的落点取门洞尺寸');
  assert.match(body, /doorTool \? Math\.max\(0\.2, Number\(doorTool\.width\)/, '宽 = 洞口宽');
  assert.match(body, /doorTool \? Math\.max\(0\.05, mechDoorWallThickness\(doorTool, model\)\)/, '深 = 宿主墙厚（不是门板厚 door.thickness）');
  assert.match(body, /top\.size/, '普通机关落点仍按副本俯视尺寸画（不改旧口径）');

  const helper = slice(VIEW2D, 'function mechDoorToolOfPlacement(', 'function paintMechDoors(');
  assert.match(helper, /placement\.doorToolId/, '按落点的 doorToolId 找门');
  assert.match(helper, /tool\.type === 'mechdoor'/, '只认可交互门');
});

// ---------------------------------------------------------------- 3D

test('3D：可交互门 / 装饰门各有文字标签，可交互门仍用落点副本 glb（不重做模型）', () => {
  const protoLoop = slice(VIEW3D, 'for (const placement of protoPlacements) {', '// 机关线 · 控制关系');
  assert.match(protoLoop, /const clone = rec\.root\.clone\(true\);\s*\n\s*const p = designToThree\(placement\.pos\);/, '仍是落点处的副本 glb');
  assert.match(protoLoop, /guideTextSprite\('可交互门', ink\('fg'\), 1\)/, '正上方「可交互门」文字牌（沿用引导文字牌那套）');
  assert.match(protoLoop, /item\.type === 'mechdoor'/, '只给配对的 mechdoor 落点加标签');

  const build = slice(VIEW3D, 'function build(opts) {', 'buildCeilingPreviews();');
  assert.match(build, /shape\.kind === 'door'[\s\S]{0,140}guideTextSprite\('装饰门', ink\('fg'\), 1\)/, '装饰门正上方「装饰门」文字牌');
  assert.match(VIEW3D, /function guideTextSprite\(/, '文字牌仍是现成的 guideTextSprite（没另起一套）');
  assert.equal(DEFAULT_LEGEND.door, '#8A7B6E', '装饰门门板 3D 用同一灰褐色');
});

// ---------------------------------------------------------------- 左栏图标

test('左栏「门窗」4 个按钮是琥珀线框内联 SVG；其余按钮 glyph 一个字没变', () => {
  const html = terrainContentHtml({ model: buildModel(blankDoc()), railTab: 'scene' });
  for (const id of ['mechdoor', 'door', 'porch', 'window']) {
    assert.ok(html.includes(`data-tool="${id}"`), '缺按钮 ' + id);
    const at = html.indexOf(`data-tool="${id}"`);
    const seg = html.slice(at, at + 700);
    assert.match(seg, /<span class="shape-glyph shape-glyph-icon"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor"/, id + ' 用内联 SVG 图形图标');
  }
  // 4 个图标形状各不相同：可交互门 = 竖长空心门框；装饰门 = 横板 + 底下一条线；门廊 = 两柱 + 顶板；窗户 = 两竖框 + 中间横档。
  const icons = slice(PANELS, 'const OPENING_ICON_SVG = {', '};');
  assert.match(icons, /mechdoor: '[^']*<rect x="4\.5" y="1\.5" width="7" height="13"/, '可交互门 = 竖长空心门框');
  assert.match(icons, /door: '[^']*<rect x="1\.5" y="3\.5" width="13" height="5\.5"[^']*<line x1="1\.5" y1="12\.5"/, '装饰门 = 一块横板 + 底下一条线');
  assert.match(icons, /porch: '[^']*<rect x="1\.5" y="2" width="13" height="2\.5"[^']*<line x1="4\.5"[^']*<line x1="11\.5"/, '门廊 = 两根竖柱 + 顶上一块横板');
  assert.match(icons, /window: '[^']*<rect x="3" y="1\.5" width="10" height="13"[^']*<line x1="3" y1="8" x2="13" y2="8"/, '窗户 = 两根竖框 + 中间一条横档');
  // 其余按钮仍是原来的文字 glyph（不在 icon 表里 = 走旧分支）。
  // 2026-12-31 批次③a：图标表再扩 8 个（通道组 4 个原有 + 4 个内置机关）= 门窗 4 + 通道 8 共 12 个图形图标。
  const svgs = (html.match(/class="shape-glyph shape-glyph-icon"/g) || []).length;
  assert.equal(svgs, 12, '门窗组 4 个 + 通道组 8 个按钮用图形图标');
  // 通道组这 8 个（4 个原有工具 + 4 个内置机关按钮）现在是图形图标，不再走文字 glyph 分支。
  const ICON_TOOL_IDS = ['mechdoor', 'door', 'porch', 'window', 'corridor', 'ledge', 'bridge', 'brokenbridge'];
  for (const tool of TOOLS) {
    if (ICON_TOOL_IDS.includes(tool.id)) continue;
    if (tool.hiddenInRail || tool.cat === 'water') continue;
    assert.ok(html.includes(`<span class="shape-glyph">${tool.glyph}</span>`), tool.id + ' 仍是原文字 glyph');
  }
  assert.match(CSS, /\.shape-glyph\.shape-glyph-icon \{[^}]*color: var\(--canvas-mechdoor\);/, '图标是琥珀色线框');
});

// ---------------------------------------------------------------- 右栏面板

test('右栏面板：只有门宽 / 门高两行 + 一行灰字；单独调整后同一行换文案', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const placement = doc.prototypes.placements[0];
  const html = panelHtml(doc, placement.id);
  assert.ok(html.includes('<h3>可交互门</h3>'));
  assert.equal((html.match(/field-hint/g) || []).length, 1, '只有一行灰字');
  assert.match(html, /<p class="muted small field-hint">这是一扇能开的门，引擎里会生成 机关_门01<\/p>/);
  assert.equal((html.match(/class="field"/g) || []).length, 2, '只有门宽 / 门高两行可改');
  assert.equal(setMechDoorSize(doc, res.door.id, { width: 1.5 }).ok, true);
  const html2 = panelHtml(doc, placement.id);
  assert.equal((html2.match(/field-hint/g) || []).length, 1, '仍是同一行');
  assert.match(html2, /<p class="muted small field-hint">已单独调整：这扇门不再跟随关卡 3C 的通用门尺寸<\/p>/);
  assert.ok(!html2.includes('这是一扇能开的门'), '单独调整后同一行换成「已单独调整…」');
});

// ---------------------------------------------------------------- 老关卡提示一次

test('老关卡装饰门提示：有装饰门提示一次、文案含实际扇数；同文件第二次不再提示；没有就不提示', () => {
  const doc = blankDoc();
  createWall(doc, { x0: 0, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx());
  createDoor(doc, [4, 4.15], 'x', ctx());
  createDoor(doc, [8, 4.15], 'x', ctx());
  assert.equal(decorativeDoorCount(buildModel(doc)), 2, '只数 type \'door\' 的装饰门');

  const seen = new Set();
  const tip = decorativeDoorTip(buildModel(doc), 'F:/proj/BuildWhiteboxTool/T02_Level.json', seen);
  assert.equal(tip, '这个关卡里有 2 扇门是装饰门（不能开），需要的话可以换成可交互门');
  assert.equal(decorativeDoorTip(buildModel(doc), 'F:/proj/BuildWhiteboxTool/T02_Level.json', seen), '', '同一关卡文件只提示一次');
  assert.ok(decorativeDoorTip(buildModel(doc), 'F:/proj/BuildWhiteboxTool/T03_Level.json', seen) !== '', '换一份关卡各自算一次');

  const clean = blankDoc();
  createRoom(clean, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  assert.equal(decorativeDoorCount(buildModel(clean)), 0, '新关卡只有可交互门，不算装饰门');
  assert.equal(decorativeDoorTip(buildModel(clean), 'clean', new Set()), '', '没有装饰门不提示');

  // 载入关卡时调用、走现有 toast；只提示不拦载入、不改数据。
  const loadBody = slice(MAIN, 'function loadLevel(payload, projectInfo, options = {}) {', 'async function openProject()');
  assert.match(loadBody, /decorativeDoorTip\(state\.model, state\.file \|\|/, 'loadLevel 里按关卡文件提示');
  assert.match(loadBody, /if \(decoTip\) toast\(decoTip\);/, '用现有 toast，只提示');
  assert.doesNotMatch(loadBody, /decorativeDoorTip[^\n]*dirty/, '提示不算脏');
});

test('2D 厚度数值：可交互门细条 / 配对落点框 = 宿主墙厚 0.3（不是门板厚 0.08）；斜墙取 obb 厚度维；装饰门不变', () => {
  // ① 默认房间南墙
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx()).tool;
  const model = buildModel(doc);
  const door = model.tools.find((t) => t.type === MECH_DOOR_TYPE);
  const placement = model.prototypes.placements[0];
  const wallSeg = model.shapes.find((s) => s.tool === room.id && String(s.part).startsWith('wall:s:'));
  const wallThick = Math.min(wallSeg.aabb[1] - wallSeg.aabb[0], wallSeg.aabb[3] - wallSeg.aabb[2]);
  assert.ok(Math.abs(wallThick - 0.3) < 1e-9, '默认房间南墙实测墙厚 0.3');
  assert.ok(Math.abs(door.thickness - 0.08) < 1e-9, '门自己的 thickness 是门板厚 8 cm（不是洞口厚）');
  assert.ok(Math.abs(mechDoorWallThickness(door, model) - 0.3) < 1e-9, '2D 细条厚度 = 0.3（墙厚），不是 0.08');
  const placedTool = model.tools.find((t) => t.id === placement.doorToolId);
  assert.ok(Math.abs(mechDoorWallThickness(placedTool, model) - 0.3) < 1e-9, '配对落点框厚度 = 0.3（墙厚）');

  // ② 斜墙（墙段带 obb）：厚度取 obb.size 的厚度那一维
  const doc2 = blankDoc();
  const PENT = [[2, 2], [9, 2], [9.8, 6], [4, 7], [2, 5]];
  const poly = createPolyRoom(doc2, PENT, ctx());
  assert.equal(poly.ok, true, poly.reason);
  const side = polyRoomSides(poly.tool)
    .find((item) => Math.abs(item.frame.u[0]) > 0.1 && Math.abs(item.frame.u[1]) > 0.1);
  assert.ok(side, '五边形里要有一段斜墙');
  const mid = [
    side.frame.origin[0] + (side.frame.u[0] * side.frame.length) / 2,
    side.frame.origin[1] + (side.frame.u[1] * side.frame.length) / 2,
  ];
  const slant = createMechDoor(doc2, mid, 'x', ctx());
  assert.equal(slant.ok, true, slant.reason);
  const model2 = buildModel(doc2);
  const door2 = model2.tools.find((t) => t.type === MECH_DOOR_TYPE);
  const seg = model2.shapes
    .find((s) => s.tool === door2.host.tool && String(s.part).startsWith(`wall:${door2.host.side}:`) && s.obb);
  assert.ok(seg && Array.isArray(seg.obb.size), '斜墙段带 obb');
  assert.ok(Math.abs(seg.obb.size[1] - 0.3) < 1e-6, '斜墙 obb 的厚度维 = 0.3');
  assert.ok(Math.abs(mechDoorWallThickness(door2, model2) - seg.obb.size[1]) < 1e-9, '斜门细条厚度 = 斜墙 obb 厚度维');
  assert.ok(Math.abs(mechDoorWallThickness(door2, model2) - 0.3) < 1e-6, '斜门厚度 = 0.3，不是 0.08');
  assert.ok(Math.abs(door2.thickness - 0.08) < 1e-9, '斜门的门板厚仍是 8 cm（没被错用）');

  // ③ 装饰门：2D 细条厚度仍 = 墙厚（它自己的门板 shape 就是墙厚）
  const doc3 = blankDoc();
  const room3 = createRoom(doc3, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx()).tool;
  assert.equal(createDoor(doc3, [5, 0.15], 'x', ctx()).ok, true);
  const model3 = buildModel(doc3);
  const deco = model3.shapes.find((s) => s.kind === 'door');
  assert.ok(Math.abs(wallShapeThickness(deco) - 0.3) < 1e-9, '装饰门 2D 细条厚度仍是墙厚 0.3');
  assert.ok(Math.abs(wallShapeThickness(deco) - Number(room3.wallThickness)) < 1e-9);
});

// ---------------------------------------------------------------- 山体提醒

test('山体提醒：山体盖住可交互门也报 MOUNTAIN_COVERS_DOOR', () => {
  const doc = blankDoc();
  doc.birdseye.shapes = [{
    id: 'S1', kind: 'mountain', tool: 'MT1',
    plan: [[-5, -5], [15, -5], [15, 15], [-5, 15]],
    aabb: [-5, 15, -5, 15, 0, 12],
  }];
  doc.birdseye.tools = [{
    id: 'D1', type: MECH_DOOR_TYPE, areaId: 'A1',
    center: [5, 5], axis: 'x', width: 1.04, height: 2.02, thickness: 0.3,
    z: 0, host: null, t: 0.5, placementId: 'PP01',
  }];
  const warnings = mountainWarnings(doc, buildModel(doc));
  const hit = warnings.find((w) => w.code === 'MOUNTAIN_COVERS_DOOR');
  assert.ok(hit, '山体盖住可交互门要提醒');
  assert.equal(hit.mountainId, 'MT1');
  assert.ok(hit.targetIds.includes('D1'), '目标是那扇可交互门');
  assert.match(hit.text, /盖住了门洞/);
});

// ---------------------------------------------------------------- 开门虚线方向（批次③a）

test('开门虚线方向（批次③a）：南 / 北 / 东 / 西墙都指向宿主内部；独立墙保持固定一侧', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  assert.equal(res.ok, true, res.reason);
  assert.equal(createMechDoor(doc, [5, 9.9], 'x', ctx()).ok, true, '北墙放一扇');
  assert.equal(createMechDoor(doc, [0.1, 5], 'y', ctx()).ok, true, '西墙放一扇');
  assert.equal(createMechDoor(doc, [9.9, 5], 'y', ctx()).ok, true, '东墙放一扇');
  const model = buildModel(doc);
  const doors = model.tools.filter((t) => t.type === MECH_DOOR_TYPE);
  const bySide = new Map(doors.map((d) => [d.host.side, d]));
  assert.deepEqual([...bySide.keys()].sort(), ['e', 'n', 's', 'w'], '房间四面各一扇可交互门');
  const center = [5, 5];
  const expected = { s: 1, n: -1, w: 1, e: -1 };
  for (const [side, door] of bySide) {
    const sign = mechDoorOpenSign(door, model);
    assert.equal(sign, expected[side], side + ' 面墙的开门方向');
    const alongX = String(door.axis) !== 'y';
    const perp = alongX ? [0, 1] : [1, 0];
    // 虚线终点 = 洞口一端 + 垂直墙方向 × 洞口宽 × 符号；必须比门中心更靠近宿主中心。
    const w = Math.max(0.2, Number(door.width) || 0);
    const before = Math.hypot(center[0] - door.center[0], center[1] - door.center[1]);
    const end = [door.center[0] + perp[0] * w * sign, door.center[1] + perp[1] * w * sign];
    const after = Math.hypot(center[0] - end[0], center[1] - end[1]);
    assert.ok(after < before, side + ' 面墙：开门虚线朝房间里面伸');
  }
  // view2d 画虚线时用了这个纯函数（不再固定取一侧）。
  const body = slice(VIEW2D, 'function paintMechDoors(', 'function paintPrototypePlacements(');
  assert.match(body, /const openSign = mechDoorOpenSign\(door, model\);/, '方向走 mechDoorOpenSign');
  assert.match(body, /const dx = alongX \? 0 : w \* openSign;/, 'axis y 向按符号翻');
  assert.match(body, /const dy = alongX \? w \* openSign : 0;/, 'axis x 向按符号翻');

  // 独立墙（host.side === 'main'）没有内部：保持现状的固定一侧。
  const wallDoc = blankDoc();
  createWall(wallDoc, { x0: 0, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx());
  assert.equal(createMechDoor(wallDoc, [5, 4.15], 'x', ctx()).ok, true);
  const wallModel = buildModel(wallDoc);
  const wallDoor = wallModel.tools.find((t) => t.type === MECH_DOOR_TYPE);
  assert.equal(wallDoor.host.side, 'main');
  assert.equal(mechDoorOpenSign(wallDoor, wallModel), 1, '独立墙保持固定一侧');
  assert.equal(mechDoorOpenSign({ axis: 'x', center: [5, 4], host: { tool: 'R1', side: 'main' } },
    { tools: [{ id: 'R1', type: 'room', footprint: [0, 10, 0, 10] }] }), 1, 'side main 即使宿主像房间也不翻');
});

// ---------------------------------------------------------------- 开门虚线方向 · 非凸宿主（2027-01-01 返修）

const L_POLYGON = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
const L_PATH = [[0, 0], [10, 0], [10, 8]];
const CORRIDOR_WIDTH = 2.4;

/** 虚线终点（与 view2d 的画法同式：锚点 + 垂直墙方向 × 洞口宽 × openSign）。 */
function openDashEnd(door, sign) {
  const alongX = String(door.axis || 'x') !== 'y';
  const w = Math.max(0.2, Number(door.width) || 0);
  return alongX
    ? [door.center[0], door.center[1] + w * sign]
    : [door.center[0] + w * sign, door.center[1]];
}

/** 点到折线的最短距离。 */
function distanceToPath(point, path) {
  let best = Infinity;
  for (let i = 1; i < path.length; i += 1) {
    best = Math.min(best, pointSegmentDistance(point, path[i - 1], path[i]));
  }
  return best;
}

/** 在每段墙的正中挂一扇可交互门：自定义房间走 side frame 中点，通道走墙段 aabb 中心。 */
function hangDoorOnSideFrame(doc, frame) {
  const mid = [frame.origin[0] + (frame.u[0] * frame.length) / 2,
    frame.origin[1] + (frame.u[1] * frame.length) / 2];
  return createMechDoor(doc, mid, Math.abs(frame.u[0]) > 0.5 ? 'x' : 'y', ctx());
}
function hangDoorOnWallShape(doc, shape) {
  const [x0, x1, y0, y1] = shape.aabb;
  const center = [(x0 + x1) / 2, (y0 + y1) / 2];
  return createMechDoor(doc, center, (x1 - x0) > (y1 - y0) ? 'x' : 'y', ctx());
}

test('开门虚线方向（返修）：L 形自定义房间 6 段墙的虚线终点都落在多边形内', () => {
  const doc = blankDoc();
  const poly = createPolyRoom(doc, L_POLYGON, ctx());
  assert.equal(poly.ok, true, poly.reason);
  for (const side of polyRoomSides(poly.tool)) {
    const placed = hangDoorOnSideFrame(doc, side.frame);
    assert.equal(placed.ok, true, `第 ${side.seg} 段墙放门：` + placed.reason);
  }
  const model = buildModel(doc);
  const doors = model.tools.filter((t) => t.type === MECH_DOOR_TYPE);
  assert.equal(doors.length, 6, '6 段墙各一扇可交互门');
  // 缺陷来源：包围盒中心 [5,5] 落在 L 形缺口里，不在房间里。
  assert.equal(pointInPolygon(L_POLYGON, 5, 5), false, 'L 形的包围盒中心在房间外');
  const bySeg = new Map(doors.map((d) => [d.host.seg, d]));
  for (const door of doors) {
    const sign = mechDoorOpenSign(door, model);
    const end = openDashEnd(door, sign);
    assert.ok(pointInPolygon(L_POLYGON, end[0], end[1]),
      `wall:in:${door.host.seg} 的虚线终点 [${end[0].toFixed(2)}, ${end[1].toFixed(2)}] 要落在 L 形多边形内`);
  }
  // 原来就对的 4 段不许改坏
  assert.equal(mechDoorOpenSign(bySeg.get(0), model), 1, 'wall:in:0 仍朝 +y');
  assert.equal(mechDoorOpenSign(bySeg.get(1), model), -1, 'wall:in:1 仍朝 -x');
  assert.equal(mechDoorOpenSign(bySeg.get(4), model), -1, 'wall:in:4 仍朝 -y');
  assert.equal(mechDoorOpenSign(bySeg.get(5), model), 1, 'wall:in:5 仍朝 +x');
  // 凹角那两段（原来包围盒中心法指向外面）改对了
  assert.equal(mechDoorOpenSign(bySeg.get(2), model), -1, 'wall:in:2 凹角段改朝 -y');
  assert.equal(mechDoorOpenSign(bySeg.get(3), model), -1, 'wall:in:3 凹角段改朝 -x');
});

test('开门虚线方向（返修）：L 形通道 4 段墙的虚线终点到 path 的距离都小于半宽', () => {
  const doc = blankDoc();
  const cor = createCorridor(doc, L_PATH, ctx({ width: CORRIDOR_WIDTH, wallThickness: 0.3 }));
  assert.equal(cor.ok, true, cor.reason);
  const path = cor.tool.path;
  const wallShapes = buildModel(doc).shapes
    .filter((s) => s.tool === cor.tool.id && String(s.part || '').startsWith('wall:'));
  assert.equal(wallShapes.length, 4, 'L 形通道 4 段墙');
  for (const shape of wallShapes) {
    const placed = hangDoorOnWallShape(doc, shape);
    assert.equal(placed.ok, true, `${shape.part} 放门：` + placed.reason);
  }
  const model = buildModel(doc);
  const doors = model.tools.filter((t) => t.type === MECH_DOOR_TYPE);
  assert.equal(doors.length, 4, '4 段墙各一扇可交互门');
  // 缺陷来源：path 的包围盒中心 [5,4] 离折线 4m，远大于半宽 1.2，不在通道里。
  assert.ok(distanceToPath([5, 4], path) > CORRIDOR_WIDTH / 2, 'L 形通道的包围盒中心在通道外');
  const byWall = new Map(doors.map((d) => [`${d.host.side}:${d.host.seg}`, d]));
  assert.deepEqual([...byWall.keys()].sort(), ['left:0', 'left:1', 'right:0', 'right:1'], '四段墙都挂上了门');
  for (const door of doors) {
    const sign = mechDoorOpenSign(door, model);
    const end = openDashEnd(door, sign);
    const dist = distanceToPath(end, path);
    assert.ok(dist < CORRIDOR_WIDTH / 2,
      `wall:${door.host.side}:${door.host.seg} 的虚线终点 [${end[0].toFixed(2)}, ${end[1].toFixed(2)}] 到 path 距离 ${dist.toFixed(3)} 要 < ${CORRIDOR_WIDTH / 2}`);
  }
  // 原来就对的两段（右侧墙）方向不变；凹角错的两段（左侧墙）改对
  assert.equal(mechDoorOpenSign(byWall.get('left:0'), model), -1, 'wall:left:0 改朝 -y');
  assert.equal(mechDoorOpenSign(byWall.get('left:1'), model), 1, 'wall:left:1 改朝 +x');
  assert.equal(mechDoorOpenSign(byWall.get('right:0'), model), 1, 'wall:right:0 仍朝 +y');
  assert.equal(mechDoorOpenSign(byWall.get('right:1'), model), -1, 'wall:right:1 仍朝 -x');
});

test('开门虚线方向（返修）：对照组——矩形房间四面墙、凸五边形、直线通道、独立墙方向与原来一致', () => {
  // ① 矩形房间：南 1 / 北 -1 / 西 1 / 东 -1，虚线终点都在 footprint 里
  const rect = blankDoc();
  const room = createRoom(rect, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx()).tool;
  assert.equal(createMechDoor(rect, [5, 9.9], 'x', ctx()).ok, true, '北墙放一扇');
  assert.equal(createMechDoor(rect, [0.1, 5], 'y', ctx()).ok, true, '西墙放一扇');
  assert.equal(createMechDoor(rect, [9.9, 5], 'y', ctx()).ok, true, '东墙放一扇');
  const rectModel = buildModel(rect);
  const rectDoors = rectModel.tools.filter((t) => t.type === MECH_DOOR_TYPE);
  const rectBySide = new Map(rectDoors.map((d) => [d.host.side, d]));
  assert.deepEqual([...rectBySide.keys()].sort(), ['e', 'n', 's', 'w'], '房间四面各一扇可交互门');
  const rectExpected = { s: 1, n: -1, w: 1, e: -1 };
  for (const [side, door] of rectBySide) {
    const sign = mechDoorOpenSign(door, rectModel);
    assert.equal(sign, rectExpected[side], side + ' 面墙的方向没变');
    const end = openDashEnd(door, sign);
    assert.ok(hostInteriorContains(room, end), side + ' 面墙的虚线终点仍在房间 footprint 内');
  }

  // ② 凸五边形：5 段墙的虚线终点都在多边形内
  const pent = blankDoc();
  const PENT = [[2, 2], [9, 2], [9.8, 6], [4, 7], [2, 5]];
  const pentPoly = createPolyRoom(pent, PENT, ctx());
  assert.equal(pentPoly.ok, true, pentPoly.reason);
  for (const side of polyRoomSides(pentPoly.tool)) {
    const placed = hangDoorOnSideFrame(pent, side.frame);
    assert.equal(placed.ok, true, `五边形第 ${side.seg} 段墙放门：` + placed.reason);
  }
  const pentModel = buildModel(pent);
  const pentDoors = pentModel.tools.filter((t) => t.type === MECH_DOOR_TYPE);
  assert.equal(pentDoors.length, 5, '凸五边形 5 段墙各一扇');
  for (const door of pentDoors) {
    const sign = mechDoorOpenSign(door, pentModel);
    const end = openDashEnd(door, sign);
    assert.ok(pointInPolygon(PENT, end[0], end[1]),
      `五边形 wall:in:${door.host.seg} 的虚线终点 [${end[0].toFixed(2)}, ${end[1].toFixed(2)}] 要在多边形内`);
  }

  // ③ 直线通道：两侧墙都指向通道内（到 path 距离 < 半宽）
  const cor = blankDoc();
  const straight = createCorridor(cor, [[0, 0], [10, 0]], ctx({ width: CORRIDOR_WIDTH, wallThickness: 0.3 }));
  assert.equal(straight.ok, true, straight.reason);
  const straightWalls = buildModel(cor).shapes
    .filter((s) => s.tool === straight.tool.id && String(s.part || '').startsWith('wall:'));
  assert.equal(straightWalls.length, 2, '直线通道两侧墙');
  for (const shape of straightWalls) {
    const placed = hangDoorOnWallShape(cor, shape);
    assert.equal(placed.ok, true, `${shape.part} 放门：` + placed.reason);
  }
  const straightModel = buildModel(cor);
  const straightDoors = straightModel.tools.filter((t) => t.type === MECH_DOOR_TYPE);
  assert.equal(straightDoors.length, 2, '两侧墙各一扇');
  for (const door of straightDoors) {
    const sign = mechDoorOpenSign(door, straightModel);
    const end = openDashEnd(door, sign);
    const dist = distanceToPath(end, straight.tool.path);
    assert.ok(dist < CORRIDOR_WIDTH / 2,
      `直通道 wall:${door.host.side} 的虚线终点到 path 距离 ${dist.toFixed(3)} 要 < ${CORRIDOR_WIDTH / 2}`);
  }

  // ④ 独立墙：host.side === 'main' → 固定 1
  const wallDoc = blankDoc();
  createWall(wallDoc, { x0: 0, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx());
  assert.equal(createMechDoor(wallDoc, [5, 4.15], 'x', ctx()).ok, true);
  const wallModel = buildModel(wallDoc);
  const wallDoor = wallModel.tools.find((t) => t.type === MECH_DOOR_TYPE);
  assert.equal(wallDoor.host.side, 'main');
  assert.equal(mechDoorOpenSign(wallDoor, wallModel), 1, '独立墙保持固定一侧');
});

test('开门虚线方向（返修）：bad value / 无内部宿主都返回 1，纯函数不改入参、不抛异常', () => {
  const room = { id: 'R1', type: 'room', footprint: [0, 10, 0, 10] };
  const door = { axis: 'x', center: [5, 0.15], thickness: 0.3, host: { tool: 'R1', side: 's' } };
  const model = { tools: [room] };
  const snapshot = JSON.stringify({ door, model });
  assert.equal(mechDoorOpenSign(door, model), 1, '房间南墙朝 +y');
  assert.equal(JSON.stringify({ door, model }), snapshot, '纯函数：不改入参');

  // 入参冻结后调用（若改入参会直接 TypeError）
  const frozenDoor = Object.freeze({
    axis: 'x', center: Object.freeze([5, 0.15]), thickness: 0.3,
    host: Object.freeze({ tool: 'R1', side: 's' }),
  });
  const frozenModel = Object.freeze({
    tools: Object.freeze([Object.freeze({
      id: 'R1', type: 'room', footprint: Object.freeze([0, 10, 0, 10]),
    })]),
  });
  assert.equal(mechDoorOpenSign(frozenDoor, frozenModel), 1, '冻结入参也能算');

  assert.equal(mechDoorOpenSign(null, null), 1, 'door 为空');
  assert.equal(mechDoorOpenSign({}, {}), 1, '什么都没有');
  assert.equal(mechDoorOpenSign({ axis: 'x', center: [0, 0], host: { tool: 'X', side: 's' } },
    { tools: [] }), 1, '找不到宿主工具');
  assert.equal(mechDoorOpenSign({ axis: 'x', center: [5, 5], host: { tool: 'P1', side: 's' } },
    { tools: [{ id: 'P1', type: 'platform', footprint: [0, 10, 0, 10] }] }), 1, '平台没有内部');
  assert.equal(mechDoorOpenSign({ axis: 'x', center: ['a', null], host: { tool: 'R1', side: 's' } }, model),
    1, '门的中心是坏值');
  assert.equal(mechDoorOpenSign({ axis: 'x', center: [5, 5], host: { tool: 'R1', side: 's' } },
    { tools: 'nope' }), 1, '模型的 tools 是坏值');
  assert.equal(mechDoorOpenSign({ axis: 'x', center: [5, 5], host: { tool: 'R1', side: 'main' } }, model),
    1, 'side main 即使宿主像房间也固定 1');

  // hostInteriorContains：非凸宿主按「点在形状里」判，不是包围盒中心
  assert.equal(hostInteriorContains({ type: 'polyroom', polygon: L_POLYGON }, [5, 5]), false, 'L 形缺口的点算外');
  assert.equal(hostInteriorContains({ type: 'polyroom', polygon: L_POLYGON }, [5, 2]), true, 'L 形横臂里的点算内');
  assert.equal(hostInteriorContains({ type: 'corridor', path: L_PATH, width: CORRIDOR_WIDTH }, [5, 4]), false, '通道折线外的点算外');
  assert.equal(hostInteriorContains({ type: 'corridor', path: L_PATH, width: CORRIDOR_WIDTH }, [5, 0.5]), true, '通道里的点算内');
  assert.equal(hostInteriorContains({ type: 'room', footprint: [0, 10, 0, 10] }, [5, 5]), true, '房间 footprint 内');
  assert.equal(hostInteriorContains({ type: 'room', footprint: [0, 10, 0, 10] }, [5, 11]), false, '房间 footprint 外');
  assert.equal(hostInteriorContains({ type: 'wall' }, [5, 5]), false, '独立墙没有内部');
  assert.equal(hostInteriorContains(null, [5, 5]), false, '坏宿主');
  assert.equal(hostInteriorContains({ type: 'room', footprint: [0, 10, 0, 10] }, ['x', 5]), false, '坏点');
});

test('开门虚线方向（返修）：view2d 的 paintMechDoors 画法一字未改（只换 mechDoorOpenSign 的返回值）', () => {
  const body = slice(VIEW2D, 'function paintMechDoors(', 'function paintPrototypePlacements(');
  assert.match(body, /const openSign = mechDoorOpenSign\(door, model\);/, '方向仍走 mechDoorOpenSign');
  assert.match(body, /const hx = alongX \? cx \+ w \/ 2 : cx;/, '锚点 x 未改');
  assert.match(body, /const hy = alongX \? cy : cy \+ w \/ 2;/, '锚点 y 未改');
  assert.match(body, /const dx = alongX \? 0 : w \* openSign;/, 'axis y 向按符号翻');
  assert.match(body, /const dy = alongX \? w \* openSign : 0;/, 'axis x 向按符号翻');
  assert.match(body, /const w = Math\.max\(0\.2, Number\(door\.width\) \|\| 0\);/, '虚线长度 = 洞口宽，未改');
  assert.match(body, /stroke="\$\{openColor\}" stroke-opacity="0\.95" stroke-width="1\.2" stroke-dasharray="4 3"/, '虚线颜色 / 粗细 / 虚线样式未改');
  assert.match(body, /fill="\$\{barColor\}" fill-opacity="1"/, '门条仍是实心亮琥珀，未改');
});

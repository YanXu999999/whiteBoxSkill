// TASK-040：房间重叠墙体显示开关（showOverlapWalls）。
// 默认关 = 现状（两间房交叠时两间房自己的墙都整段取消）；开了 = 这间房在重叠区的墙保留。
// 重合墙仍只留一面：两边开关不一致时开着的那间保留；一致时先建的保留、后建的让位。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createRoom, createPolyRoom, createCorridor, materializeAll, findTool,
  setToolShowOverlapWalls, showOverlapWallsOf, hiddenWallsOf, setToolWallHidden, attachDoor,
} from '../src/shared/leveltools.js';
import { serialize } from '../src/shared/edit.js';

const AREA = { id: 'A1', aabb: [-30, 40, -20, 30, 0, 12], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T40', name: '重叠墙体开关', version: 1 },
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

function wallShapes(doc, toolId, prefix) {
  return doc.birdseye.shapes
    .filter((shape) => shape.tool === toolId && String(shape.part || '').startsWith(prefix));
}

function partsOf(doc, toolId, prefix) {
  return wallShapes(doc, toolId, prefix).map((shape) => String(shape.part));
}

function spans(doc, toolId, prefix, axisIndex) {
  return wallShapes(doc, toolId, prefix)
    .map((shape) => [shape.aabb[axisIndex], shape.aabb[axisIndex + 1]])
    .sort((a, b) => a[0] - b[0]);
}

/** 覆盖区间（最小起 → 最大止）；没有墙段给 null。 */
function cover(doc, toolId, prefix, axisIndex = 0) {
  const list = spans(doc, toolId, prefix, axisIndex);
  if (!list.length) return null;
  return [Math.min(...list.map((s) => s[0])), Math.max(...list.map((s) => s[1]))];
}

/** 西侧重叠的两间房：A = [0,6]，B = [-6,1]，交叠带 x 0..1。 */
function westOverlapDoc() {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const b = createRoom(doc, { x0: -6, x1: 1, y0: 0, y1: 6 }, ctx());
  return { doc, a, b };
}

/** 完全重合的两间房。 */
function sameDoc() {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const b = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  return { doc, a, b };
}

// ---- 判据 1 / 2：默认关闭时与改动前逐值一致 ----

test('默认关闭：两间房重叠时自己的墙照旧整段取消，重合的墙只留后建的那间让位', () => {
  const { doc, a, b } = westOverlapDoc();
  materializeAll(doc);
  assert.equal(showOverlapWallsOf(a.tool), false);
  assert.equal(Object.prototype.hasOwnProperty.call(a.tool, 'showOverlapWalls'), false, '关闭态不写字段');
  // 朝向彼此的两面墙照旧整段取消（两间房连通）
  assert.deepEqual(partsOf(doc, a.tool.id, 'wall:w:'), [], 'A 西墙伸进 B → 整段取消');
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:e:'), [], 'B 东墙伸进 A → 整段取消');
  // 南北两侧同线重合 → 先建的 A 保留、后建的 B 让出重叠段（接缝 0 处连续、不双墙）
  const aNorth = cover(doc, a.tool.id, 'wall:n:', 0);
  const bNorth = cover(doc, b.tool.id, 'wall:n:', 0);
  assert.ok(aNorth && Math.abs(aNorth[0]) < 0.01 && Math.abs(aNorth[1] - 6) < 0.01, `A 北墙 0..6，实际 ${JSON.stringify(aNorth)}`);
  assert.ok(bNorth && Math.abs(bNorth[0] + 6) < 0.01 && Math.abs(bNorth[1]) < 0.01, `B 北墙 -6..0，实际 ${JSON.stringify(bNorth)}`);
});

test('默认关闭：完全重合的两间房只剩一套墙（先建保留，后建三面让位、南墙留门）', () => {
  const { doc, a, b } = sameDoc();
  materializeAll(doc);
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:n:'), []);
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:e:'), []);
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:w:'), []);
  assert.ok(partsOf(doc, b.tool.id, 'wall:s:').length > 0, '南墙有门 → 门优先保留');
  assert.ok(partsOf(doc, a.tool.id, 'wall:s:').length > 0);
});

// ---- 判据 3：只有开的那间保留自己在重叠区的墙 ----

test('A 开启 / B 关闭：A 在重叠区的墙全部保留，B 的墙照旧取消', () => {
  const { doc, a, b } = westOverlapDoc();
  assert.equal(setToolShowOverlapWalls(doc, a.tool.id, true).ok, true);
  materializeAll(doc);
  const west = cover(doc, a.tool.id, 'wall:w:', 2);
  assert.ok(west, 'A 西墙（整面在 B 的足迹里）应保留');
  assert.ok(Math.abs(west[0] - 0.3) < 0.01 && Math.abs(west[1] - 5.7) < 0.01, `A 西墙 0.3..5.7，实际 ${JSON.stringify(west)}`);
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:e:'), [], 'B 东墙不受 A 的开关影响，照旧取消');
  // 同线重合处仍只留一面：A 北墙 0..6、B 北墙到 0 止
  const aNorth = cover(doc, a.tool.id, 'wall:n:', 0);
  const bNorth = cover(doc, b.tool.id, 'wall:n:', 0);
  assert.ok(aNorth && Math.abs(aNorth[1] - 6) < 0.01);
  assert.ok(bNorth && Math.abs(bNorth[1]) < 0.01, `B 北墙让出重叠段，实际 ${JSON.stringify(bNorth)}`);
});

test('B 开启 / A 关闭：只有 B 的墙保留', () => {
  const { doc, a, b } = westOverlapDoc();
  assert.equal(setToolShowOverlapWalls(doc, b.tool.id, true).ok, true);
  materializeAll(doc);
  const east = cover(doc, b.tool.id, 'wall:e:', 2);
  assert.ok(east, 'B 东墙（整面在 A 的足迹里）应保留');
  assert.deepEqual(partsOf(doc, a.tool.id, 'wall:w:'), [], 'A 西墙照旧取消');
});

test('自定义房间（polyroom）同口径：A 开启后重叠区的墙保留，B 照旧取消', () => {
  const doc = blankDoc();
  const a = createPolyRoom(doc, [[0, 0], [6, 0], [6, 6], [0, 6]], ctx());
  const b = createPolyRoom(doc, [[-6, 0], [1, 0], [1, 6], [-6, 6]], ctx());
  materializeAll(doc);
  assert.deepEqual(partsOf(doc, a.tool.id, 'wall:in:3:'), [], '默认：A 西边（in:3）整段在 B 里 → 取消');
  assert.equal(setToolShowOverlapWalls(doc, a.tool.id, true).ok, true);
  materializeAll(doc);
  assert.ok(partsOf(doc, a.tool.id, 'wall:in:3:').length > 0, 'A 开启 → 西边墙保留');
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:in:1:'), [], 'B 没开 → 东边（in:1）照旧取消');
});
// ---- 判据 3 补充（第 2 轮）：开着开关时，落在重叠区里的直角角柱也要物化 ----

test('polyroom 开启：角柱点落在别的房间足迹里也照样物化（墙角不留洞）', () => {
  const doc = blankDoc();
  const a = createPolyRoom(doc, [[0, 0], [6, 0], [6, 6], [0, 6]], ctx());
  const b = createPolyRoom(doc, [[-6, 0], [1, 0], [1, 6], [-6, 6]], ctx());
  materializeAll(doc);
  // 默认（关）：西侧两根角柱（joint:in:0 / joint:in:3）落在 B 的足迹里 → 跳过，逐值等于改动前
  assert.deepEqual(partsOf(doc, a.tool.id, 'joint:in:'), ['joint:in:1', 'joint:in:2']);
  setToolShowOverlapWalls(doc, a.tool.id, true);
  materializeAll(doc);
  assert.deepEqual(partsOf(doc, a.tool.id, 'joint:in:').sort(),
    ['joint:in:0', 'joint:in:1', 'joint:in:2', 'joint:in:3'], '开了开关 → 四根角柱全在');
  assert.equal(partsOf(doc, b.tool.id, 'joint:in:').length, 2, 'B 没开 → 它自己的角柱照旧按默认规则跳过');
});

test('polyroom 两间都开且角柱同位置：只留先建的那根，不叠两根', () => {
  const doc = blankDoc();
  const a = createPolyRoom(doc, [[0, 0], [6, 0], [6, 6], [0, 6]], ctx());
  const b = createPolyRoom(doc, [[0, 0], [6, 0], [6, 6], [0, 6]], ctx());
  setToolShowOverlapWalls(doc, a.tool.id, true);
  setToolShowOverlapWalls(doc, b.tool.id, true);
  materializeAll(doc);
  assert.equal(partsOf(doc, a.tool.id, 'joint:in:').length, 4, '先建的 A 保留四根角柱');
  assert.deepEqual(partsOf(doc, b.tool.id, 'joint:in:'), [], '后建的 B 让位，不出现第二套角柱');
});
// ---- 判据 4：重合墙 ----

test('完全重合：一边开一边关 → 开着的那间保留四面墙，另一间让位', () => {
  const { doc, a, b } = sameDoc();
  assert.equal(setToolShowOverlapWalls(doc, b.tool.id, true).ok, true, 'B（后建）开启');
  materializeAll(doc);
  assert.ok(partsOf(doc, b.tool.id, 'wall:n:').length > 0, 'B 开了 → B 北墙保留');
  assert.ok(partsOf(doc, b.tool.id, 'wall:e:').length > 0, 'B 开了 → B 东墙保留');
  assert.ok(partsOf(doc, b.tool.id, 'wall:w:').length > 0, 'B 开了 → B 西墙保留');
  // 重合处不能双墙：A（先建、关着）让位 → 北 / 东 / 西三面取消
  assert.deepEqual(partsOf(doc, a.tool.id, 'wall:n:'), [], 'A 北墙让位（重合只留一面）');
  assert.deepEqual(partsOf(doc, a.tool.id, 'wall:e:'), [], 'A 东墙让位');
  assert.deepEqual(partsOf(doc, a.tool.id, 'wall:w:'), [], 'A 西墙让位');
});

test('完全重合：两边都开 → 沿用先建保留、后建让位（不会双墙也不会双消失）', () => {
  const { doc, a, b } = sameDoc();
  setToolShowOverlapWalls(doc, a.tool.id, true);
  setToolShowOverlapWalls(doc, b.tool.id, true);
  materializeAll(doc);
  assert.ok(partsOf(doc, a.tool.id, 'wall:n:').length > 0, '先建的 A 保留');
  assert.deepEqual(partsOf(doc, b.tool.id, 'wall:n:'), [], '后建的 B 让位');
  assert.ok(partsOf(doc, b.tool.id, 'wall:s:').length > 0, 'B 南墙有门 → 门优先保留');
});

// ---- 判据 5：手动隐藏优先 ----

test('手动隐藏优先：开着开关，被 hiddenWalls 隐藏的墙仍不物化', () => {
  const { doc, a } = westOverlapDoc();
  setToolShowOverlapWalls(doc, a.tool.id, true);
  const hide = setToolWallHidden(doc, a.tool.id, 'w:0', true);
  assert.equal(hide.ok, true, hide.reason);
  materializeAll(doc);
  assert.deepEqual(hiddenWallsOf(a.tool), ['w:0']);
  assert.deepEqual(partsOf(doc, a.tool.id, 'wall:w:'), [], '隐藏优先：开关救不回来');
  // 同房间其它墙仍因开关保留（北墙本来就在）
  assert.ok(partsOf(doc, a.tool.id, 'wall:n:').length > 0);
});

// ---- 判据 6：通道通行带照旧切墙 ----

test('开关不影响通道通行带切墙：开着时通道穿过的墙仍被切断', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  setToolShowOverlapWalls(doc, a.tool.id, true);
  const corridor = createCorridor(doc, [[-5, 3], [5, 3]], ctx());
  assert.equal(corridor.ok, true, corridor.reason);
  materializeAll(doc);
  const west = spans(doc, a.tool.id, 'wall:w:', 2);
  assert.ok(west.length > 0, '西墙保留（开关开着）');
  for (const [y0, y1] of west) {
    assert.ok(y1 <= 3.01 || y0 >= 2.99, `通道带 y≈3 处应断开，实际墙段 ${y0}..${y1}`);
  }
});

// ---- 判据 7：数据层 / 存盘往返 ----

test('setToolShowOverlapWalls：写字段 / 删字段 / 拒绝非房间类型', () => {
  const doc = blankDoc();
  const a = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const corridor = createCorridor(doc, [[-5, 3], [5, 3]], ctx());
  const on = setToolShowOverlapWalls(doc, a.tool.id, true);
  assert.equal(on.ok, true);
  assert.equal(on.show, true);
  assert.equal(a.tool.showOverlapWalls, true, '开 = 写字段');
  const off = setToolShowOverlapWalls(doc, a.tool.id, false);
  assert.equal(off.ok, true);
  assert.equal(off.show, false);
  assert.equal(Object.prototype.hasOwnProperty.call(a.tool, 'showOverlapWalls'), false, '关 = 删字段');
  assert.equal(setToolShowOverlapWalls(doc, 'nope', true).ok, false, '工具不存在 → fail');
  const bad = setToolShowOverlapWalls(doc, corridor.tool.id, true);
  assert.equal(bad.ok, false, '非 room / polyroom → fail');
  assert.ok(bad.reason);
  assert.equal(showOverlapWallsOf({ type: 'corridor', showOverlapWalls: true }), false, '别的类型上写了也按关处理');
  assert.equal(showOverlapWallsOf({ type: 'room', showOverlapWalls: 'yes' }), false, '非 true 一律按关');
});

test('存盘往返：开着保存后重新载入仍在；关闭态不写字段', () => {
  const docA = blankDoc();
  const a = createRoom(docA, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  const docB = blankDoc();
  const b = createRoom(docB, { x0: 0, x1: 6, y0: 0, y1: 6 }, ctx());
  setToolShowOverlapWalls(docA, a.tool.id, true);
  materializeAll(docA);
  const reloadedA = JSON.parse(serialize(docA));
  assert.equal(findTool(reloadedA, a.tool.id).showOverlapWalls, true);
  assert.equal(showOverlapWallsOf(findTool(reloadedA, a.tool.id)), true);
  const textB = serialize(docB);
  assert.equal(textB.includes('showOverlapWalls'), false, '关闭态一个字节都不写');
});

// ---- 判据 8：撤销 / 重做（工作台的 history = 整份 doc 的 JSON 快照） ----

test('撤销 / 重做往返：JSON 快照恢复正常，物化跟着回来', () => {
  const { doc, a } = westOverlapDoc();
  materializeAll(doc);
  const before = JSON.stringify(doc);
  setToolShowOverlapWalls(doc, a.tool.id, true);
  const after = JSON.stringify(doc);
  assert.ok(partsOf(doc, a.tool.id, 'wall:w:').length > 0, '开启并重算后重叠区的墙已保留');
  // 撤销：回到 before；重算后墙照旧取消
  const undone = JSON.parse(before);
  materializeAll(undone);
  assert.deepEqual(partsOf(undone, a.tool.id, 'wall:w:'), [], '撤销后恢复自动隐藏');
  // 重做：回到 after
  const redone = JSON.parse(after);
  materializeAll(redone);
  assert.ok(partsOf(redone, a.tool.id, 'wall:w:').length > 0, '重做后重叠区墙又保留');
  assert.equal(showOverlapWallsOf(findTool(redone, a.tool.id)), true);
});

// ---- 判据 9：界面（源码契约，沿用 wall-hidden / ui 测试的做法） ----

const RENDERER = new URL('../src/renderer/', import.meta.url);
const INDEX_SRC = readFileSync(new URL('index.html', RENDERER), 'utf8');
const MAIN_SRC = readFileSync(new URL('main.js', RENDERER), 'utf8');
const CSS_SRC = readFileSync(new URL('style.css', RENDERER), 'utf8');

test('顶部中央浮动条：两个按钮都在、只在选中时出现、2D / 3D 共用一条', () => {
  assert.match(INDEX_SRC, /id="roomWallsQuick"/, 'index.html 保留容器');
  assert.match(MAIN_SRC, /data-action="room-walls-hide"/);
  assert.match(MAIN_SRC, /data-action="room-walls-show"/);
  assert.match(MAIN_SRC, /data-action="room-overlap-walls-toggle"/);
  assert.match(MAIN_SRC, /显示重叠墙体/, '关闭时文案');
  assert.match(MAIN_SRC, /重叠墙体已显示/, '开启时文案');
  assert.match(MAIN_SRC, /存进关卡，UE 也照它建/, 'title 说明它进关卡并影响 UE');
  assert.match(MAIN_SRC, /const show = info && !state\.tool && !state\.measure\.on/, '武装工具 / 量尺时不显示');
  assert.match(MAIN_SRC, /state\.view === '2d' \|\| state\.view === '3d'/, '2D 与 3D 都显示');
  assert.match(MAIN_SRC, /OVERLAP_WALL_TYPES\.includes\(info\.tool\.type\)/, '开关按钮只在 room / polyroom 上渲染');
});

test('房间中央不再有浮动按钮：不再跟着房间中心定位', () => {
  assert.doesNotMatch(MAIN_SRC, /placeRoomWallsQuick|projectRoomWallsQuick|roomWallsQuickCenter|scheduleRoomWallsQuick/, '定位函数已删');
  assert.doesNotMatch(MAIN_SRC, /requestAnimationFrame\(tick\)/, '不再每帧重算位置');
});

test('样式：顶部居中、容器不吃指针、按钮吃指针', () => {
  const block = CSS_SRC.slice(CSS_SRC.indexOf('.room-walls-quick {'), CSS_SRC.indexOf('.room-walls-quick.hidden'));
  assert.match(block, /position: absolute/, '绝对定位在视口里');
  assert.match(block, /left: 50%/, '水平居中');
  assert.match(block, /top: 12px/, '距顶 12px');
  assert.match(block, /transform: translateX\(-50%\)/, '按自身宽度居中');
  assert.match(block, /pointer-events: none/, '容器不吃指针');
  assert.match(CSS_SRC, /\.room-walls-quick \.rw-btn \{[\s\S]{0,80}pointer-events: auto/, '按钮吃指针');
});

test('切换走 snapshot + commitEdit，失败回滚并 toast', () => {
  const fn = MAIN_SRC.slice(MAIN_SRC.indexOf('function applyToolOverlapWalls'), MAIN_SRC.indexOf('function toolPreviewWidth'));
  assert.ok(fn.length > 0, '找得到切换函数');
  assert.match(fn, /snapshot\(\);/, '先快照（可撤销）');
  assert.match(fn, /setToolShowOverlapWalls\(state\.doc, tool\.id, show\)/, '走导出的写入口');
  assert.match(fn, /state\.history\.pop\(\)/, '失败回滚快照');
  assert.match(fn, /commitEdit\(\);[\s\S]{0,80}renderAll\(\);/, '成功后提交并重画');
});

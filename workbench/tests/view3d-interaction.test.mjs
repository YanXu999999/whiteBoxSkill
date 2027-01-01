// TASK-030 3D 视口交互：速度倍率纯函数 + view3d / main 源码契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  SPEED_MIN, SPEED_MAX, SPEED_STEP, SPEED_DEFAULT,
  clampSpeedScale, stepSpeedScale,
} from '../src/renderer/view3d-speed.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');

// ---------- view3d-speed.js 纯函数 ----------

test('速度常量：默认 1、范围 [0.25, 8]、每档 ×1.25', () => {
  assert.equal(SPEED_MIN, 0.25);
  assert.equal(SPEED_MAX, 8);
  assert.equal(SPEED_STEP, 1.25);
  assert.equal(SPEED_DEFAULT, 1);
});

test('clampSpeedScale：中间值不动，越界夹取，非有限 / 非数字 → 1', () => {
  assert.equal(clampSpeedScale(1), 1);
  assert.equal(clampSpeedScale(2.5), 2.5);
  assert.equal(clampSpeedScale(0.1), 0.25);
  assert.equal(clampSpeedScale(-3), 0.25);
  assert.equal(clampSpeedScale(9), 8);
  assert.equal(clampSpeedScale(1e9), 8);
  assert.equal(clampSpeedScale(NaN), 1);
  assert.equal(clampSpeedScale(Infinity), 1);
  assert.equal(clampSpeedScale(-Infinity), 1);
  assert.equal(clampSpeedScale(null), 1);
  assert.equal(clampSpeedScale(undefined), 1);
  assert.equal(clampSpeedScale('2'), 1);
});

test('stepSpeedScale：+1 乘 1.25、-1 除 1.25', () => {
  assert.equal(stepSpeedScale(1, 1), 1.25);
  assert.equal(stepSpeedScale(1, -1), 0.8);
  assert.equal(stepSpeedScale(2, 1), 2.5);
  assert.equal(stepSpeedScale(2, -1), 1.6);
});

test('stepSpeedScale：连加到顶 / 连减到底都不越界', () => {
  let up = SPEED_DEFAULT;
  for (let i = 0; i < 50; i += 1) {
    up = stepSpeedScale(up, 1);
    assert.ok(up <= SPEED_MAX && up >= SPEED_MIN, '连加越界：' + up);
  }
  assert.equal(up, SPEED_MAX);
  let down = SPEED_DEFAULT;
  for (let i = 0; i < 50; i += 1) {
    down = stepSpeedScale(down, -1);
    assert.ok(down <= SPEED_MAX && down >= SPEED_MIN, '连减越界：' + down);
  }
  assert.equal(down, SPEED_MIN);
});

test('stepSpeedScale：direction 为 0 / NaN / undefined 时不变；current 非有限从 1 起算', () => {
  assert.equal(stepSpeedScale(2, 0), 2);
  assert.equal(stepSpeedScale(2, NaN), 2);
  assert.equal(stepSpeedScale(2, undefined), 2);
  assert.equal(stepSpeedScale(NaN, 1), 1.25);
  assert.equal(stepSpeedScale(null, -1), 0.8);
  assert.equal(stepSpeedScale('x', 1), 1.25);
  assert.equal(stepSpeedScale(999, 0), 8);
});

// ---------- view3d.js 源码契约 ----------

const sliceBetween = (text, from, to) => {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
};

test('view3d：引入速度模块，且 camera-math 的 import 行原样仍在', () => {
  assert.match(VIEW3D, /import \{ SPEED_DEFAULT, clampSpeedScale, stepSpeedScale \} from '\.\/view3d-speed\.js';/);
  assert.match(VIEW3D, /import \{ cameraBasis, fitDistanceForBox \} from '\.\/camera-math\.js';/);
});

test('view3d：pointerdown —— 右键摇动，Shift+左键平移绝迹，点空只记 emptyPress', () => {
  assert.doesNotMatch(VIEW3D, /\(event\.shiftKey && event\.button === 0\)/, 'Shift+左键不再平移');
  const pd = sliceBetween(VIEW3D, "renderer.domElement.addEventListener('pointerdown'", "renderer.domElement.addEventListener('pointermove'");
  assert.match(pd, /if \(event\.button === 2\) \{[\s\S]{0,320}?rightHeld = true;\n\s*drag = \{ type: 'orbit'/, '右键 → orbit（先处理路线节点拖动中断 / 路线工具取消）');
  assert.match(pd, /emptyPress = \{ x: event\.clientX, y: event\.clientY, target: target\.clone\(\) \};/, '点空记 emptyPress');
  assert.doesNotMatch(pd, /callbacks\.onSelect\(null\)/, 'pointerdown 里不再立刻取消选中');
});

test('view3d：pointermove —— 右键状态跟随 buttons，空白位移 > 4px 才转平移', () => {
  const pm = sliceBetween(VIEW3D, "renderer.domElement.addEventListener('pointermove'", 'function finishCreate(');
  assert.match(pm, /rightHeld = \(event\.buttons & 2\) !== 0;/, '右键状态跟随 buttons');
  assert.match(pm, /if \(emptyPress && !drag\) \{/, '有 emptyPress 才判断');
  assert.match(pm, /Math\.hypot\(event\.clientX - emptyPress\.x, event\.clientY - emptyPress\.y\) > 4/, '4px 阈值');
  assert.match(pm, /drag = \{ type: 'pan', x: emptyPress\.x, y: emptyPress\.y, target: emptyPress\.target \};/, '转成平移');
  const panStart = VIEW3D.indexOf("if (drag.type === 'pan') {");
  const moveStart = VIEW3D.indexOf("if (drag.type === 'move') {");
  assert.ok(panStart > 0 && moveStart > panStart, 'pan 仍在 move 之前（分支顺序不变）');
});

test('view3d：finish —— 空白松手才取消选中，pointercancel 不取消', () => {
  const fin = sliceBetween(VIEW3D, 'function finish(event, cancelled = false) {', "addEventListener('pointerup'");
  assert.match(fin, /rightHeld = false;/, '松手清右键状态');
  assert.match(fin, /if \(emptyPress\) \{\n\s*emptyPress = null;\n\s*if \(!cancelled\) callbacks\.onSelect\(null\);\n\s*\}/, '只有没拖动才取消选中');
  assert.ok(fin.indexOf('rightHeld = false;') < fin.indexOf('if (!drag) return;'), '早退之前先清状态');
});

test('view3d：wheel —— 按住右键只调速度不缩放，没按右键照旧缩放', () => {
  const wh = sliceBetween(VIEW3D, "addEventListener('wheel'", 'const keys = new Set();');
  assert.match(wh, /if \(rightHeld\) \{/, '按住右键时走调速');
  assert.match(wh, /stepSpeedScale\(speedScale, event\.deltaY < 0 \? 1 : -1\)/, '滚动方向 → 档位');
  assert.match(wh, /if \(callbacks\.onSpeed\) callbacks\.onSpeed\(speedScale\)/, '值变了才回调');
  assert.match(wh, /cam\.distance = Math\.max\(2, Math\.min\(3000, cam\.distance \* \(event\.deltaY > 0 \? 1\.1 : 1 \/ 1\.1\)\)\);/, '没按右键仍照旧缩放');
  assert.ok(wh.indexOf('if (rightHeld) {') < wh.indexOf('cam.distance = Math.max'), '调速分支在前并 return');
});

test('view3d：tick —— 键盘速度乘 speedScale，Q / E 语句不变', () => {
  const tick = sliceBetween(VIEW3D, 'function tick() {', 'tick();');
  assert.match(tick, /const speed = cam\.distance \* 0\.02 \* speedScale;/, '速度乘倍率');
  assert.match(tick, /if \(keys\.has\('q'\)\) target\.y -= speed;/, 'Q 垂直下');
  assert.match(tick, /if \(keys\.has\('e'\)\) target\.y \+= speed;/, 'E 垂直上');
});

test('view3d：fit 支持整组 / 标记、返回对象暴露 speedScale()、失焦清状态', () => {
  const fit = sliceBetween(VIEW3D, '    fit(ref) {', '    resize(mode) {');
  assert.match(fit, /if \(ref\.type === 'group'\) \{/, '整组分支');
  assert.match(fit, /groupAabbOf\(ref\.id\)/, '按组名取包围盒');
  assert.match(fit, /if \(ref\.type === 'marker'\) \{/, '标记分支');
  assert.match(fit, /markerThreeFocus\(marker\)/, '标记取景共用 shared/marker-focus.js');
  assert.match(VIEW3D, /speedScale\(\) \{ return speedScale; \},/, '返回对象暴露 speedScale()');
  const blur = sliceBetween(VIEW3D, "window.addEventListener('blur'", '});');
  assert.match(blur, /rightHeld = false;/, '失焦清右键');
  assert.match(blur, /keys\.clear\(\);/, '失焦清按键');
  assert.match(blur, /emptyPress = null;/, '失焦清待定手势');
});

// ---------- main.js 源码契约 ----------

test('main.js：F 聚焦函数与 keydown 分支（2D / 3D 共用）', () => {
  const fn = sliceBetween(MAIN, 'function focusSelection()', 'function toggleSnap()');
  assert.match(fn, /if \(state\.view === '2d' && view2d\) view2d\.frame\(ref\);/, '2D 动镜头（摆中心 + 按件取景）');
  assert.match(fn, /if \(state\.view === '3d' && view3d\) view3d\.fit\(ref\);/, '3D 只动相机');
  assert.match(fn, /const solid = ref\.type === 'shape' \|\| ref\.type === 'group' \|\| ref\.type === 'marker' \|\| ref\.type === 'guide';/, '3D / 2D 都认构件、整组、标记与引导目的');
  assert.doesNotMatch(fn, /setView\(|setLevelFilter\(|select\(/, '不切视图 / 楼层 / 选中');
  assert.match(MAIN, /if \(key === 'f' && !ctrl && !event\.altKey && \(state\.view === '2d' \|\| state\.view === '3d'\)/, '全局 keydown 在 2D / 3D 都接 F');
});

test('main.js：3D 回调补了 onSpeed', () => {
  assert.match(MAIN, /onSpeed: \(scale\) => toast\(/, 'onSpeed 回调');
  assert.match(MAIN, /Math\.round\(scale \* 100\)/, '按百分比显示');
  assert.match(MAIN, /移动速度/, '提示文案含「移动速度」');
});

test('main.js：3D 操作文案已同步（帮助面板 + 状态栏）', () => {
  const help = MAIN.slice(MAIN.indexOf('<li><b>3D</b>：'), MAIN.indexOf('<li><b>流程图 / 概括鸟瞰图</b>'));
  for (const part of ['W / E / R 切 移动 / 旋转 / 缩放', '移动拖箭头或平面块', '旋转拖圈', '缩放拖两侧方块', '中心方块', '按住右键时 WASD 平移镜头、Q / E 升降', '「3D 吸附」三类分别开关、调档']) {
    assert.ok(help.includes(part), '3D 帮助缺：' + part);
  }
  assert.ok(MAIN.includes('<li><b>2D</b>：拖方块移动 · 拖角/边缩放 · 滚轮缩放 · Shift 拖动平移 · Shift 点构件加选 / 减选 · 选中后拖构件中心的坐标轴 = 只沿那根轴移动 · F 聚焦选中 · 视图条里可开关吸附</li>'), '2D 帮助也写了 Shift 加选 / 坐标轴 / F 聚焦（吸附开关在视图条）');
  assert.ok(MAIN.includes("'左键点选 / 拖动改位置 · W/E/R 切 移动/旋转/缩放 · 拖空白平移 · 右键摇动视角（按住时 WASD/QE 移动镜头） · 滚轮缩放 · F 聚焦 · 按住右键滚轮调速'"), '状态栏');
});

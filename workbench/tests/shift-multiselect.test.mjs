// Shift 点选加减（2026-12-11，PLAN §10.3.4 / §10.11）：2D / 3D 都只认「按住没拖动」的 Shift 点击，
// 松手才把加选交给宿主；拖过 4 px 就作废这只手势，Shift 拖动仍是老手感（2D 平移 / 3D 只改高度）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const V2 = read('../src/renderer/view2d.js');
const V3 = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const PANELS = read('../src/renderer/panels.js');
const README = read('../README.md');

const sliceBetween = (text, from, to) => {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
};

test('2D：Shift + 左键按住没拖动 = 加减选，拖起来照旧平移', () => {
  const pd = sliceBetween(V2, "svg.addEventListener('pointerdown'", "svg.addEventListener('pointermove'");
  const shiftBranch = sliceBetween(pd, 'if (event.shiftKey && event.button === 0) {', 'if (event.button !== 0) return;');
  assert.match(shiftBranch, /shiftTap = tapHit && !tapHit\.handle/, '命中构件才记待定点选（手柄不算）');
  assert.match(shiftBranch, /drag = \{ type: 'pan'/, '仍然起 pan（不拖 = 不动的平移）');
  assert.doesNotMatch(shiftBranch, /callbacks\.onSelect/, '按下时不加选，推迟到松手');
  assert.match(V2, /if \(shiftTap && Math\.hypot\(event\.clientX - shiftTap\.x, event\.clientY - shiftTap\.y\) > 4\) shiftTap = null;/, '拖动超过 4px 作废手势');
  const end = sliceBetween(V2, 'function endDrag(', 'if (marquee) {');
  assert.match(end, /const shiftTapAtUp = shiftTap;/, '松手取待定点选');
  assert.match(end, /callbacks\.onSelect\(shiftTapAtUp\.ref, \{ x: shiftTapAtUp\.x, y: shiftTapAtUp\.y, add: true \}\)/, '松手按加选传出去（带坐标给墙快捷开关）');
  assert.match(end, /!cancelled/, 'pointercancel 不加选');
});

test('3D：Shift 按下只记待定，拖过 4px 才转成「只改高度」', () => {
  const pd = sliceBetween(V3, "renderer.domElement.addEventListener('pointerdown'", "renderer.domElement.addEventListener('pointermove'");
  const shiftBranch = sliceBetween(pd, 'if (event.shiftKey) {', 'callbacks.onSelect(hit.ref');
  assert.match(shiftBranch, /shiftTap = \{/, '记待定点选');
  assert.match(shiftBranch, /plane: liftPlaneAt\(hit\.point \|\| origin\)/, '抬起平面先算好，拖动时直接用');
  assert.match(shiftBranch, /return;/, '按下不选、不建 drag');
  const pm = sliceBetween(V3, "renderer.domElement.addEventListener('pointermove'", 'function finishCreate(');
  const conv = sliceBetween(pm, 'if (shiftTap && !drag) {', 'if (emptyPress && !drag) {');
  assert.match(conv, /<= 4\) return;/, '4px 以内不算拖动');
  assert.match(conv, /drag = \{\n\s*type: 'lift'/, '超过阈值才转 lift');
  assert.match(conv, /onEditStart\(tap\.dragRef\)/, '转拖动时才开编辑快照');
  const fin = sliceBetween(V3, 'function finish(event, cancelled = false) {', "addEventListener('pointerup'");
  assert.match(fin, /callbacks\.onSelect\(tap\.ref, \{ x: tap\.x, y: tap\.y, add: true \}\)/, '松手按加选传出');
  assert.ok(fin.indexOf('if (shiftTap) {') < fin.indexOf('if (!drag) return;'), 'Shift 点选在早退之前处理');
});

test('3D：失焦清掉待定点选（不留半截手势）', () => {
  const blur = sliceBetween(V3, "window.addEventListener('blur'", '});');
  assert.match(blur, /shiftTap = null;/, '失焦清 shiftTap');
});

test('文案：帮助 / 多选卡片 / README 都写了 Shift 加减选', () => {
  assert.match(MAIN, /Shift 点构件加选 \/ 减选/, '帮助面板');
  assert.match(PANELS, /<kbd>Ctrl<\/kbd> \/ <kbd>Shift<\/kbd> 点击加减/, '多选卡片提示');
  assert.match(README, /<kbd>Ctrl<\/kbd> 或 <kbd>Shift<\/kbd> 点加减/, 'README 多选一节');
  assert.match(README, /拖过 4 px 就不算点击/, 'README 写明点击 / 拖动的分界');
});

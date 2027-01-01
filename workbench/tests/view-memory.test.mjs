// 画布取景记忆：三张画布各有边界、各记各的「上次看到哪里」；切页签 / 重开工作台还原，换关卡不串。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  VIEW_MEMORY_KEY, VIEW_MEMORY_MAX_FILES, normalizeCanvasView, normalizeViewMemory,
  readViewMemory, writeViewMemory, rememberCanvasView,
} from '../src/renderer/view-memory.js';
import { viewForTab } from '../src/renderer/stages.js';
import { normalizeSession, sessionFromState } from '../src/renderer/session.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/renderer/main.js');
const CSS = read('../src/renderer/style.css');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const DRAWIOVIEW = read('../src/renderer/drawioview.js');
const BRIDGE = read('../src/main/drawio-bridge.js');

function fakeStorage() {
  const data = new Map();
  return {
    data,
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
  };
}

test('取景白名单：2D = 缩放 + 世界中心；3D = 相机；drawio = 缩放 + 中心模型点', () => {
  assert.deepEqual(
    normalizeCanvasView('2d', { zoom: 3.15, cx: 24, cy: -6.5, evil: true }),
    { zoom: 3.15, cx: 24, cy: -6.5 },
    '只留白名单字段',
  );
  assert.equal(normalizeCanvasView('2d', { zoom: '3', cx: 1, cy: 2 }), null, '字符串不算数');
  assert.equal(normalizeCanvasView('2d', { zoom: 1, cx: 1 }), null, '缺中心不算数');
  assert.deepEqual(normalizeCanvasView('2d', { zoom: 99, cx: 0, cy: 0 }).zoom, 40, '缩放夹上限');
  assert.deepEqual(normalizeCanvasView('2d', { zoom: 0, cx: 0, cy: 0 }).zoom, 0.05, '缩放夹下限');

  const cam = { yaw: 2.3, pitch: 0.6, distance: 70, tx: 1, ty: 2, tz: 3 };
  assert.deepEqual(normalizeCanvasView('3d', cam), cam, '3D 六个量原样留下');
  assert.equal(normalizeCanvasView('3d', { ...cam, distance: 0 }).distance, 2, '距离 0 夹到下限');
  assert.equal(normalizeCanvasView('3d', { ...cam, tz: null }), null, '缺目标点不算数');
  assert.equal(normalizeCanvasView('3d', { ...cam, distance: 99999 }).distance, 3000, '距离夹上限');
  assert.equal(normalizeCanvasView('3d', { ...cam, pitch: -1 }).pitch, 0.05, '俯仰夹下限');

  assert.deepEqual(
    normalizeCanvasView('flow', { mc: { x: 120.5, y: 88 }, scale: 0.75, junk: 1 }),
    { mc: { x: 120.5, y: 88 }, scale: 0.75 },
  );
  assert.equal(normalizeCanvasView('concept', { mc: { x: 1 }, scale: 1 }), null, '缺 y 不算数');
  assert.equal(normalizeCanvasView('concept', { mc: { x: 1, y: 2 }, scale: 0 }), null, 'scale 0 不算数');
  assert.equal(normalizeCanvasView('other', { zoom: 1 }), null, '不认识的画布不记');
  assert.equal(normalizeCanvasView('2d', null), null);
});

test('本机存储：读写往返、坏 JSON 归空、只留认识的四张画布', () => {
  const storage = fakeStorage();
  assert.deepEqual(readViewMemory(storage), {}, '没记过 -> 空');
  storage.setItem(VIEW_MEMORY_KEY, '{坏掉');
  assert.deepEqual(readViewMemory(storage), {}, '坏 JSON 不炸');
  const mem = {
    'F:\\levels\\A_Level.json': { '2d': { zoom: 2, cx: 3, cy: 4 }, junk: { zoom: 1 }, evil: 1 },
    'F:\\levels\\B_Level.json': { flow: { mc: { x: 1, y: 2 }, scale: 1 } },
  };
  assert.ok(writeViewMemory(storage, mem));
  const back = readViewMemory(storage);
  assert.deepEqual(back['F:\\levels\\A_Level.json'], { '2d': { zoom: 2, cx: 3, cy: 4 } }, '不认识的不写回去');
  assert.deepEqual(back['F:\\levels\\B_Level.json'], { flow: { mc: { x: 1, y: 2 }, scale: 1 } });
  assert.equal(writeViewMemory({ setItem() { throw new Error('quota'); } }, mem), false, '写不进去不炸');
});

test('每份关卡 / 四张脸各记各的：同一关里 2D 不覆盖 3D；最近用的关卡排最后', () => {
  const memory = {};
  assert.equal(rememberCanvasView(memory, 'A', '2d', { zoom: 2, cx: 10, cy: 20 }), true);
  assert.equal(rememberCanvasView(memory, 'A', '3d', { yaw: 1, pitch: 0.5, distance: 30, tx: 0, ty: 0, tz: 0 }), true);
  assert.equal(rememberCanvasView(memory, 'A', 'flow', { mc: { x: 5, y: 6 }, scale: 0.8 }), true);
  assert.equal(rememberCanvasView(memory, 'A', 'concept', { mc: { x: 7, y: 8 }, scale: 0.6 }), true);
  assert.equal(rememberCanvasView(memory, 'B', '2d', { zoom: 5, cx: 0, cy: 0 }), true);
  assert.equal(memory.A['2d'].zoom, 2, 'A 的 2D 不被 3D / flow / concept 覆盖');
  assert.equal(memory.A.concept.scale, 0.6);
  assert.equal(memory.B['2d'].zoom, 5, 'B 的 2D 不串到 A');

  // 再更新一下 A：排到最后（最近用过）
  rememberCanvasView(memory, 'A', '2d', { zoom: 3, cx: 11, cy: 21 });
  assert.deepEqual(Object.keys(memory), ['B', 'A'], '刚用过的关卡排最后');
  assert.equal(memory.A['2d'].zoom, 3, '同一画布后来的一次覆盖前一次');
  assert.equal(memory.A['2d'].cx, 11);
  assert.equal(memory.A.flow.mc.x, 5, '同一关卡别的画布不动');

  assert.equal(rememberCanvasView(memory, 'A', '2d', { zoom: NaN, cx: 1, cy: 2 }), false, '坏值不入账');
  assert.equal(memory.A['2d'].zoom, 3, '坏值不覆盖旧记忆');
  assert.equal(rememberCanvasView(null, 'A', '2d', { zoom: 1, cx: 0, cy: 0 }), false);
});

test('太多了只留最近用过的那些份关卡', () => {
  const raw = {};
  for (let i = 0; i < VIEW_MEMORY_MAX_FILES + 5; i += 1) {
    raw[`F${i}`] = { '2d': { zoom: 1, cx: i, cy: 0 } };
  }
  const clean = normalizeViewMemory(raw);
  assert.equal(Object.keys(clean).length, VIEW_MEMORY_MAX_FILES);
  assert.equal(Object.keys(clean)[0], 'F5', '最老的先丢');
  assert.equal(Object.keys(clean).at(-1), `F${VIEW_MEMORY_MAX_FILES + 4}`);
});

test('画框：三张画布有边界（退进一圈 + 描边 + 圆角），快捷键说明退进框里', () => {
  for (const mode of ['flow', 'concept', 'whitebox']) {
    assert.match(CSS, new RegExp(`#app\\[data-mode="${mode}"\\] \\.stage-host`), `${mode} 有画框`);
  }
  const rule = CSS.slice(CSS.indexOf('#app[data-mode="flow"] .stage-host'), CSS.indexOf('#app[data-mode="flow"] .stage-host') + 500);
  assert.match(rule, /margin:\s*8px 10px 10px 10px/, '画布四周留一圈');
  assert.match(rule, /border:\s*1px solid var\(--line-2\)/, '有描边');
  assert.match(rule, /border-radius:\s*12px/, '有圆角');
  assert.match(CSS, /\.shortcut-hints \{\n  position: absolute; right: 24px; z-index: 38;\n  bottom: calc\(var\(--foot-now, var\(--foot\)\) \+ 24px \+ var\(--hints-lift, 0px\)\);/,
    '快捷键说明贴在原来的右下角，用底栏实际高度和左下工具条高度避开折行 / 叠压');
});

test('2D / 3D：取景可取出、可还原（还原必带有效性检查）', () => {
  assert.match(VIEW2D, /viewState\(\) \{\n      if \(!model \|\| !\(width > 1\.5\) \|\| !\(height > 1\.5\) \|\| !\(layout\.k > 0\)\) return null;/);
  assert.match(VIEW2D, /const \[cx, cy\] = screenToWorld\(width \/ 2, height \/ 2\);/);
  assert.match(VIEW2D, /return \{ zoom: view\.zoom, cx, cy \};/);
  assert.match(VIEW2D, /setViewState\(saved\) \{/);
  assert.match(VIEW2D, /render\('reflow'\);\n      const \[sx, sy\] = worldToScreen\(cx, cy\);\n      view\.panX \+= width \/ 2 - sx;\n      view\.panY \+= height \/ 2 - sy;\n      render\(\);/);

  assert.match(VIEW3D, /viewState\(\) \{\n      if \(!model\) return null;/);
  assert.match(VIEW3D, /const d = threeToDesign\(\[target\.x, target\.y, target\.z\]\);/);
  assert.match(VIEW3D, /return \{ yaw: cam\.yaw, pitch: cam\.pitch, distance: cam\.distance, tx: d\[0\], ty: d\[1\], tz: d\[2\] \};/);
  assert.match(VIEW3D, /setViewState\(saved\) \{/);
  assert.match(VIEW3D, /cam\.pitch = Math\.max\(0\.05, Math\.min\(1\.45, pitch\)\);/);
  assert.match(VIEW3D, /const t = designToThree\(\[tx, ty, tz\]\);\n      target\.set\(t\[0\], t\[1\], t\[2\]\);\n      updateCamera\(\);/);
});

test('接线：离开页签 / 视图前先记，换关卡挂起取景，第一次可见时还原（只还原一次）', () => {
  assert.match(MAIN, /import \{ readViewMemory, writeViewMemory, rememberCanvasView \} from '\.\/view-memory\.js';/);
  assert.match(MAIN, /viewMemory = readViewMemory\(window\.localStorage\);/);

  const setStage = MAIN.slice(MAIN.indexOf('function setStage(no) {'), MAIN.indexOf('function setView(view) {'));
  assert.match(setStage, /captureVisibleViewMemory\(\);/, '换页签前记下当前画布');
  assert.ok(setStage.indexOf('captureVisibleViewMemory();') < setStage.indexOf('state.stage = tab.no;'), '要在换走之前记');
  const setViewBody = MAIN.slice(MAIN.indexOf('function setView(view) {'), MAIN.indexOf('function setSkeletonMode('));
  assert.match(setViewBody, /captureVisibleViewMemory\(\);/, '2D ⇄ 3D 前记下这一边');
  assert.ok(setViewBody.indexOf('captureVisibleViewMemory();') < setViewBody.indexOf("if (view === 'doc')"), '要在分叉之前记');

  const persist = MAIN.slice(MAIN.indexOf('function persistSession() {'), MAIN.indexOf('function applySessionPrefs('));
  assert.match(persist, /captureVisibleViewMemory\(\);/);

  assert.match(MAIN, /if \(!sameFile\) pendingViewMemory = \{ \.\.\.\(viewMemory\[state\.file \|\| ''\] \|\| \{\}\) \};/);
  const stageHost = MAIN.slice(MAIN.indexOf('function renderStageHost() {'), MAIN.indexOf('// ---------- 图 ----------'));
  assert.match(stageHost, /if \(showCanvas\) applyPendingViewMemory\(\);/);
  assert.match(stageHost, /if \(showCanvas\) syncOverlayViews\(\);\n  if \(showCanvas\) applyPendingViewMemory\(\);/);

  const apply = MAIN.slice(MAIN.indexOf('function applyPendingViewMemory() {'), MAIN.indexOf('/** 上次关闭前的界面状态'));
  assert.match(apply, /view2d\.setViewState\(pendingViewMemory\['2d'\]\)\) delete pendingViewMemory\['2d'\];/);
  assert.match(apply, /view3d\.setViewState\(pendingViewMemory\['3d'\]\)\) delete pendingViewMemory\['3d'\];/);

  assert.match(MAIN, /onView: \(viewState\) => \{/, 'drawio 报上来的取景要入账');
  assert.match(MAIN, /rememberView\(mode === 'min' \? 'flow' : 'concept', viewState\);/);
  assert.match(MAIN, /const savedView = pendingViewMemory\[viewKey\] \|\| null;\n  if \(savedView\) delete pendingViewMemory\[viewKey\];\n  view\.load\(res\.text, `\$\{\(state\.model && state\.model\.levelId\) \|\| ''\} \$\{fig\.label\}`\.trim\(\), savedView\);/,
    '换关卡第一次载图时把上次取景交给编辑器');
});

test('从流程图 / 概念图 / 文档回白盒：还是上次的 2D 或 3D（不是每次都弹回 2D）', () => {
  for (const from of ['figure', 'doc', '2d', '3d', '']) {
    assert.equal(viewForTab({ id: 'whitebox' }, from, '3d'), '3d', `${from || '空'} → 白盒 = 上次的 3D`);
    assert.equal(viewForTab({ id: 'whitebox' }, from, '2d'), '2d');
  }
  // 别的页签口径不变
  assert.equal(viewForTab({ id: 'flow' }, '3d', '3d'), 'figure');
  assert.equal(viewForTab({ id: 'concept' }, '3d', '3d'), 'figure');
  assert.equal(viewForTab({ id: 'doc' }, '3d', '3d'), 'doc');
  assert.equal(viewForTab({ id: 'check' }, '3d', '2d'), '3d', '开发项检查保留当前的 3D');
  // 没记过就照旧：current 是 3D 就是 3D，否则 2D
  assert.equal(viewForTab({ id: 'whitebox' }, '3d', ''), '3d');
  assert.equal(viewForTab({ id: 'whitebox' }, 'figure', ''), '2d');

  // 会话里记着这个选择：在流程图页签关掉工作台，重开回白盒仍是 3D
  const saved = sessionFromState({ stage: '5', view: 'figure', whiteboxView: '3d' });
  assert.equal(saved.whiteboxView, '3d');
  assert.equal(saved.view, 'figure');
  assert.equal(normalizeSession(saved).whiteboxView, '3d');
  assert.equal(normalizeSession({ whiteboxView: '嗯' }).whiteboxView, undefined, '坏值丢掉');

  const setStage = MAIN.slice(MAIN.indexOf('function setStage(no) {'), MAIN.indexOf('function setView(view) {'));
  assert.match(setStage, /if \(state\.view === '2d' \|\| state\.view === '3d'\) state\.whiteboxView = state\.view;/);
  assert.match(setStage, /state\.view = viewForTab\(tab, state\.view, state\.whiteboxView\);/);
  const setViewBody = MAIN.slice(MAIN.indexOf('function setView(view) {'), MAIN.indexOf('function setSkeletonMode('));
  assert.match(setViewBody, /state\.whiteboxView = view;\n  renderAll\(\);/);
  assert.match(MAIN, /if \(session\.whiteboxView === '2d' \|\| session\.whiteboxView === '3d'\) state\.whiteboxView = session\.whiteboxView;/);
});

test('drawio：载入后「还取景」而不是 fit 全图；编辑器把取景变化报上来', () => {
  assert.match(DRAWIOVIEW, /const onView = typeof options\.onView === 'function' \? options\.onView : \(\) => \{\};/);
  assert.match(DRAWIOVIEW, /if \(data\.lw === 'view'\) \{\n      lastView = data\.view \|\| null;\n      onView\(data\.view \|\| null\);\n      return;\n    \}/);
  assert.match(DRAWIOVIEW, /let pendingView = null;/);
  assert.match(DRAWIOVIEW, /pendingView = viewState \|\| null;/);
  const sched = DRAWIOVIEW.slice(DRAWIOVIEW.indexOf('function scheduleFit() {'), DRAWIOVIEW.indexOf('function onMessage('));
  assert.ok(sched.indexOf('if (pendingView) {') < sched.indexOf("post({ action: 'fit', maxScale: 1, border: 20 });"), '有取景就不 fit');
  assert.match(sched, /post\(\{ lw: 'view:set', view \}\);/);
  assert.match(sched, /pendingView = null;/);
  assert.match(sched, /if \(!\(frame\.clientWidth > 0 && frame\.clientHeight > 0\)\) return;|if \(!\(frame\.clientWidth > 0 && frame\.clientHeight > 0\)\) return/);

  assert.match(BRIDGE, /post\(\{ lw: 'view', view: \{ mc: \{ x: snap\.mc\.x, y: snap\.mc\.y \}, scale: snap\.scale \} \}\);/);
  assert.match(BRIDGE, /if \(data\.lw === 'view:set'\) \{ applyViewFromHost\(data\.view\); return; \}/);
  const hostRestore = BRIDGE.slice(BRIDGE.indexOf('function applyViewFromHost(view) {'), BRIDGE.indexOf('function showLayersWindow('));
  assert.match(BRIDGE, /function applyViewFromHost\(view\) \{/);
  assert.match(hostRestore, /keepView\.snap = snap;\n    keepView\.pending = false;\n    keepView\.anchoring = true;\n    keepView\.busyUntil = Date\.now\(\) \+ 900;/);
  assert.match(hostRestore, /restoreScale\(g, snap\);\n        try \{ if \(typeof g\.view\.validate === 'function'\) g\.view\.validate\(\); \} catch \(e\) \{ \/\* 忽略 \*\/ \}\n        applyTarget\(g, snap\);/,
    '换关卡 / 重开的一次性还原：设完缩放先 validate 再滚到中心（切页签的锚定路径仍只动滚动条）');
  assert.match(BRIDGE, /apply\(\);\n    setTimeout\(apply, 60\);\n    setTimeout\(apply, 250\);\n    setTimeout\(apply, 600\);/);
  assert.match(BRIDGE, /scheduleViewReport\(\);/);
});

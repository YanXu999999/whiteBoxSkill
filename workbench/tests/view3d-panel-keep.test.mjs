// 3D 右栏开合不移动画面：画布变窄时按「满幅」出画面（像素级不动），只在选中件被挡住时补最小横移。
// 纯函数 + 真实 three 投影验证 + 源码契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import {
  REVEAL_PAD, viewOffsetForCanvas, minimalRevealShift, pixelsPerUnit, revealPanDistance,
} from '../src/renderer/view3d-keep.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');

function slice(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `找不到 ${startMarker}`);
  const b = endMarker ? src.indexOf(endMarker, a) : -1;
  return b > a ? src.slice(a, b) : src.slice(a);
}

// ---------- viewOffsetForCanvas ----------

test('viewOffsetForCanvas：画布变窄 → 补偿 (窄宽 − 满幅宽)/2；回到满幅 / 更宽 → 0', () => {
  assert.equal(viewOffsetForCanvas(1400, 1080), -160);
  assert.equal(viewOffsetForCanvas(1400, 1400), 0);
  assert.equal(viewOffsetForCanvas(1400, 1500), 0, '画布比满幅还宽不补偿');
  assert.equal(viewOffsetForCanvas(1000, 999.6), 0, '亚像素抖动不算变窄');
  assert.equal(viewOffsetForCanvas(1000, 999), -0.5);
});

test('viewOffsetForCanvas：非法 / 缺省输入一律 0（不抛错）', () => {
  for (const [f, w] of [[0, 100], [-5, 100], [100, 0], [100, -1], [NaN, 100], [100, NaN], [null, 100], [100, undefined]]) {
    assert.equal(viewOffsetForCanvas(f, w), 0, `${f} / ${w}`);
  }
});

// ---------- minimalRevealShift ----------

test('minimalRevealShift：在可见区内不动；右边超出 → 负（往左）；左边超出 → 正（往右）', () => {
  assert.equal(REVEAL_PAD, 14);
  assert.equal(minimalRevealShift(500, 1080), 0);
  assert.equal(minimalRevealShift(14, 1080), 0, '正好压在左边留白上算可见');
  assert.equal(minimalRevealShift(1066, 1080), 0, '正好压在右边留白上算可见');
  assert.equal(minimalRevealShift(1200, 1080), 1066 - 1200, '往左挪到右边留白处');
  assert.equal(minimalRevealShift(0, 1080), 14, '往右挪到左边留白处');
  assert.equal(minimalRevealShift(-80, 1080), 94);
});

test('minimalRevealShift：画布比两边留白还窄 → 直接居中；非法输入不动', () => {
  assert.equal(minimalRevealShift(10, 20), 10 - 10, '宽 20、留白 14 → 居中（x=10 本来就在中心）');
  assert.equal(minimalRevealShift(0, 20), 10);
  for (const [x, w] of [[NaN, 100], [10, 0], [10, -5], [undefined, 100]]) {
    assert.equal(minimalRevealShift(x, w), 0, `${x} / ${w}`);
  }
  assert.equal(minimalRevealShift(500, 1000, 20), 0, '自定义留白');
});

// ---------- 像素 ↔ 相机横移 ----------

test('pixelsPerUnit / revealPanDistance：把「画面横移多少像素」换成相机横移距离', () => {
  const k = pixelsPerUnit(820, 55);
  assert.ok(Math.abs(k - 820 / (2 * Math.tan((55 * Math.PI) / 180 / 2))) < 1e-9);
  // pixel = 中心 + K·(x/z) − 偏移；相机往右移 a → 深度 depth 处像素减 K·a/depth。
  assert.equal(Math.abs(revealPanDistance(0, 10, 820, 55)), 0);
  assert.equal(revealPanDistance(-100, 10, 820, 55), (100 * 10) / k, '画面要往左 100 px → 相机往右');
  assert.equal(revealPanDistance(100, 10, 820, 55), (-100 * 10) / k);
  for (const bad of [[Infinity, 10], [10, 0], [10, -3], [10, NaN]]) {
    assert.equal(revealPanDistance(bad[0], bad[1], 820, 55), 0, `${bad[0]} / ${bad[1]}`);
  }
  assert.equal(revealPanDistance(10, 5, 0, 55), 0, '画布高非法不换算');
});

// ---------- 真实 three 投影：画布变窄前后像素位置不变 ----------

const W0 = 1400;
const W1 = 1080;
const H = 820;

function makeCamera(width) {
  const target = new THREE.Vector3(3, 1.5, -2);
  const yaw = (Math.PI * 3) / 4;
  const pitch = (37 * Math.PI) / 180;
  const d = 42;
  const cam = new THREE.PerspectiveCamera(55, width / H, 0.05, 4000);
  cam.position.set(
    target.x + d * Math.cos(pitch) * Math.sin(yaw),
    target.y + d * Math.sin(pitch),
    target.z + d * Math.cos(pitch) * Math.cos(yaw),
  );
  cam.up.set(0, 1, 0);
  cam.lookAt(target);
  cam.updateMatrixWorld(true);
  return { cam, target };
}

const px = (ndcX, width) => (ndcX * 0.5 + 0.5) * width;
const py = (ndcY, height) => (-ndcY * 0.5 + 0.5) * height;

test('满幅 → 窄画布：同一世界点落在原来的像素位置（横纵都不动）', () => {
  const point = new THREE.Vector3(0.4, 2.6, 1.2);
  const wide = makeCamera(W0);
  const wideP = point.clone().project(wide.cam);
  const x0 = px(wideP.x, W0);
  const y0 = py(wideP.y, H);

  const narrow = makeCamera(W1);
  const ox = viewOffsetForCanvas(W0, W1);
  assert.equal(ox, -160);
  // 与 view3d 的 applyProjection 同款调用。
  narrow.cam.setViewOffset(W1, H, ox, 0, W1, H);
  const narrowP = point.clone().project(narrow.cam);
  const x1 = px(narrowP.x, W1);
  const y1 = py(narrowP.y, H);

  assert.ok(Math.abs(x1 - x0) < 0.001, `横向像素不变：${x0} → ${x1}`);
  assert.ok(Math.abs(y1 - y0) < 0.001, `纵向像素不变：${y0} → ${y1}`);
  assert.ok(x1 < W1, '画面留在窄画布里（没被钉在画布外）');
});

test('补偿只跟画布宽度有关：画布回到满幅后像素位置也回到原处', () => {
  const point = new THREE.Vector3(-2.5, 1.1, 0.7);
  const wide = makeCamera(W0);
  const x0 = px(point.clone().project(wide.cam).x, W0);

  const narrow = makeCamera(W1);
  narrow.cam.setViewOffset(W1, H, viewOffsetForCanvas(W0, W1), 0, W1, H);
  // 关右栏：画布回满幅，补偿清零（view3d.applyProjection 的 else 分支）。
  narrow.cam.clearViewOffset();
  narrow.cam.aspect = W0 / H;
  narrow.cam.updateProjectionMatrix();
  const x1 = px(point.clone().project(narrow.cam).x, W0);
  assert.ok(Math.abs(x1 - x0) < 0.001, `回到满幅后像素仍不变：${x0} → ${x1}`);
});

test('把被挡住的点带回来：按 revealPanDistance 横移相机后，点正好落在留白边里', () => {
  const spot = makeCamera(W1);
  spot.cam.setViewOffset(W1, H, viewOffsetForCanvas(W0, W1), 0, W1, H);
  // 目标右侧 34 m、深度约等于相机距离的世界点：窄画布上落在右边界外（被右栏挡住）。
  const right0 = new THREE.Vector3().setFromMatrixColumn(spot.cam.matrixWorld, 0);
  const point = spot.target.clone().addScaledVector(right0, 34);
  const before = px(point.clone().project(spot.cam).x, W1);
  assert.ok(before > W1 - REVEAL_PAD, `这个点应该被挡住（实测 ${before}）`);

  const dx = minimalRevealShift(before, W1);
  const forward = new THREE.Vector3().subVectors(spot.target, spot.cam.position).normalize();
  const depth = new THREE.Vector3().subVectors(point, spot.cam.position).dot(forward);
  const shift = revealPanDistance(dx, depth, H, spot.cam.fov);
  const right = new THREE.Vector3().setFromMatrixColumn(spot.cam.matrixWorld, 0);
  spot.cam.position.addScaledVector(right, shift);
  spot.target.addScaledVector(right, shift);
  spot.cam.lookAt(spot.target);
  spot.cam.updateMatrixWorld(true);

  const after = px(point.clone().project(spot.cam).x, W1);
  assert.ok(Math.abs(after - (W1 - REVEAL_PAD)) < 0.01, `${before} → ${after}（应落在 ${W1 - REVEAL_PAD}）`);
});

// ---------- 源码契约 ----------

test('view3d：投影走 applyProjection —— 窄画布用 setViewOffset，满幅清掉', () => {
  assert.match(VIEW3D, /import \{ viewOffsetForCanvas, minimalRevealShift, revealPanDistance, pixelsPerUnit \} from '\.\/view3d-keep\.js';/);
  const upd = slice(VIEW3D, 'function updateCamera() {', 'function reframe() {');
  assert.ok(upd.includes('applyProjection(w, h);'), 'updateCamera 用 applyProjection');
  assert.ok(upd.includes('lastW = w;'), '记下当前宽度（窗口缩放判断用）');
  assert.ok(upd.includes('if (!(frameW > 0)) frameW = w;'));
  const proj = slice(VIEW3D, 'function applyProjection(w, h) {', 'function reframe() {');
  assert.ok(proj.includes('const offsetX = viewOffsetForCanvas(frameW, w);'));
  assert.ok(proj.includes('camera.setViewOffset(w, h, offsetX, 0, w, h);'));
  assert.ok(proj.includes('camera.clearViewOffset();'));
  assert.ok(proj.includes('camera.aspect = w / h;'));
});

test('view3d：resize(mode) —— keep 不动取景、默认只在尺寸真变时清补偿', () => {
  const resize = slice(VIEW3D, '    resize(mode) {', '    rebuild() {');
  assert.ok(resize.includes("if (mode === 'keep') {"));
  assert.ok(resize.includes('if (visible && frameW > 0 && w >= frameW - 0.5) frameW = w;'), '画布回满幅才清补偿');
  assert.ok(resize.includes('revealSelection(w, h);'), '被挡住时补最小横移');
  assert.ok(resize.includes('const sizeChanged = visible && lastW > 1.5 && lastH > 1.5'), '默认模式判断尺寸变化');
  assert.ok(resize.includes('if (sizeChanged) frameW = w;'));
});

test('view3d：点选先记命中点，再回调 onSelect（右栏展开时用它判挡住）', () => {
  const pd = slice(VIEW3D, "renderer.domElement.addEventListener('pointerdown'", "addEventListener('pointermove'");
  const pick = pd.indexOf('lastPick = { ref: hit.ref, point: hit.point ? hit.point.clone() : null };');
  const select = pd.indexOf('callbacks.onSelect(hit.ref,');
  assert.ok(pick > 0 && select > pick, '先记点再选');
  const reveal = slice(VIEW3D, 'function revealSelection(w, h) {', 'function pickAt(event) {');
  assert.ok(reveal.includes('const dx = minimalRevealShift(x, w);'));
  assert.ok(reveal.includes('target.addScaledVector(camBasis().right, shift);'), '补的是相机横移（不是改准星）');
});

test('重新取景的三条路都清补偿：fitView / resetDefaultView / fit', () => {
  const fitView = slice(VIEW3D, 'function fitView() {', 'function contentBoundsForLevel() {');
  assert.ok(fitView.includes('frameW = visible ? fw : 0;'));
  const def = slice(VIEW3D, 'function resetDefaultView() {', '  // ---- 交互 ----');
  assert.ok(def.includes('frameW = visible ? w : 0;'));
  const fit = slice(VIEW3D, "    fit(ref) {", '    resize(mode) {');
  assert.ok(fit.indexOf('reframe();') > 0, 'fit 先重新取景');
  assert.ok(VIEW3D.includes('const [w] = sizeOf();\n    frameW = w > 1.5 ? w : 0;'), 'reframe 的口径');
});

test('main.js：右栏开合走 resize("keep")，窗口缩放仍走默认 resize()', () => {
  const views = slice(MAIN, 'function resizeViews() {', 'function renderAll() {');
  assert.equal((views.match(/view3d\.resize\('keep'\)/g) || []).length, 2, '同步一次 + 下一帧一次');
  assert.ok(!/view3d\.resize\(\)/.test(views), '右栏开合不许走默认（那会重新取景）');
  const win = slice(MAIN, "window.addEventListener('resize'", '});');
  assert.ok(win.includes('if (view3d) view3d.resize();'), '窗口缩放仍是默认口径');
});

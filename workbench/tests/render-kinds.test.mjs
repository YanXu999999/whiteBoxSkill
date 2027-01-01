// T4：2D / 3D 渲染层的新 kind 落点（源码契约，不跑真渲染）。
// 口径：PLAN.md §9.3.3 物化（窗台板 / 窄檐条 / 门廊顶板 + 柱 / 圆锥）与 §9.5 的 T4 行。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');

/** 截一段源码：从 from 起、到 to 前为止（任一端找不到就红）。 */
function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

/** 截一个画法分支体：从 marker 起取一小段，不锁分支之间的先后顺序。 */
function branch(text, marker, len = 1600) {
  const i = text.indexOf(marker);
  assert.ok(i >= 0, '找不到分支：' + marker);
  return text.slice(i, i + len);
}

const RANK_SRC = slice(VIEW2D, 'const SHAPE_DRAW_RANK = {', '};');

function rankOf(kind) {
  const hit = RANK_SRC.match(new RegExp(`\\b${kind}:\\s*(-?\\d+)`));
  assert.ok(hit, `SHAPE_DRAW_RANK 缺 ${kind}`);
  return Number(hit[1]);
}

test('view2d：SHAPE_DRAW_RANK 收录 ledge / porch / window / cone / cube，窗台板压在墙上', () => {
  assert.equal(rankOf('ledge'), 2, '窄檐压在墙上');
  assert.equal(rankOf('porch'), 2, '门廊顶板 / 柱压在墙上');
  assert.equal(rankOf('window'), 2, '窗台板压在墙上');
  assert.equal(rankOf('cone'), 2, '圆锥与圆柱同层');
  assert.equal(rankOf('cube'), 1, '立方体走默认矩形，与墙同层');
  assert.ok(rankOf('window') > rankOf('wall'), 'window 必须比 wall 后画，否则窗台板被墙盖住、点不中');
  assert.ok(rankOf('ledge') > rankOf('wall'), 'ledge 必须比 wall 后画');
  assert.ok(rankOf('porch') > rankOf('wall'), 'porch 必须比 wall 后画');
});

test('view2d：cone 画圆、window 出窗台板 + 中轴虚线、ledge 出细条 + 中线', () => {
  assert.match(VIEW2D, /shape\.kind === 'cone'/, 'cone 与 cylinder 同款椭圆 + 十字');
  assert.match(VIEW2D, /shape\.kind === 'window'/, 'window 有窗台板落点');
  assert.match(VIEW2D, /shape\.kind === 'ledge'/, 'ledge 有中线落点');

  const cone = branch(VIEW2D, "shape.kind === 'cone'");
  assert.match(cone, /<ellipse /, '俯视就是一个圆 → 椭圆');
  assert.match(cone, /<path d="M /, '椭圆 + 十字');

  const win = branch(VIEW2D, "shape.kind === 'window'");
  assert.match(win, /<rect /, '窗台板是矩形');
  assert.match(win, /stroke-dasharray="4 3"/, '窗台用中轴虚线标出来');

  // 2026-12-11 改口径：檐板本体按 obb 投影多边形画（斜墙上跟着墙斜，不再是轴对齐方块），
  // 中线按檐板自己的方向（沿墙）画 —— 见 tests/ledge-frame.test.mjs。
  const obbSet = slice(VIEW2D, 'const OBB_AS_POLYGON = new Set([', ');');
  assert.match(obbSet, /'ledge'/, '窄檐按 obb 多边形画');
  const ledge = branch(VIEW2D, "shape.kind === 'ledge'");
  assert.match(ledge, /ledgePlanFrame\(shape\.obb/, '中线取檐板自己的平面基');
  assert.match(ledge, /frame\.u\[0\] \* frame\.width \/ 2/, '中线沿墙方向');
});

test('view2d：OBB 口径与逐构件遍历循环不变', () => {
  const obbSet = slice(VIEW2D, 'const OBB_AS_POLYGON = new Set([', ');');
  assert.match(obbSet, /'window'/, 'OBB_AS_POLYGON 仍收 window（口径不变）');
  // 2026-12-13 旋转：转过角度的立方体 / 门廊也是带朝向盒体，必须按多边形画；
  // 门板有自己的一段（带开启虚线），单独判 obb。
  assert.match(obbSet, /'cube'/, '转过角度的立方体按多边形画');
  assert.match(obbSet, /'porch'/, '转过角度的门廊按多边形画');
  const door = branch(VIEW2D, "shape.kind === 'door'");
  assert.match(door, /shape\.obb/, '门板带 obb 时走多边形');
  assert.match(door, /obbPlanPolygon\(shape\.obb\)/, '门板按自身朝向画，不套世界包围盒');
  assert.match(VIEW2D, /for \(const shape of orderedShapes\)/, '仍走 orderedShapes 循环');
});

test('view3d：cone 用 ConeGeometry(radius, height, 24)，分支挂在 shape.kind === \'cone\'', () => {
  const coneMesh = slice(VIEW3D, 'function coneMesh(', 'function buildPlaceholders(');
  assert.match(coneMesh, /new THREE\.ConeGeometry\(radius, Math\.max\(height, 0\.02\), 24\)/, '24 段圆锥');
  assert.match(coneMesh, /Math\.min\(spanX, spanZ\) \/ 2/, '半径 = XY 短边的一半');
  assert.match(coneMesh, /const height = c\[3\] - c\[2\];/, '高度 = Z 跨度');
  assert.match(coneMesh, /mesh\.position\.set\(\(c\[0\] \+ c\[1\]\) \/ 2, \(c\[2\] \+ c\[3\]\) \/ 2, \(c\[4\] \+ c\[5\]\) \/ 2\)/, '位置 = AABB 中心');
  assert.match(coneMesh, /transparent: dim,\s*\n\s*opacity: dim \? 0\.07 : 1,/, '楼层 dim 同款');
  assert.match(coneMesh, /userData = \{ ref, baseOpacity: dim \? 0\.07 : 1, dim, color \}/, 'userData 同款');

  const coneBranch = branch(VIEW3D, "shape.kind === 'cone'");
  assert.match(coneBranch, /shape\.kind === 'cone'\)\s*\{\s*(?:\/\/[^\n]*\n\s*)*mesh = coneMesh\(shape\.aabb, color, \{/, 'cone 分支体调 coneMesh');
});

test('view3d：cube / ledge / porch / window 不新增几何，仍走 boxMesh / obbMesh', () => {
  for (const kind of ['cube', 'ledge', 'porch', 'window']) {
    assert.doesNotMatch(VIEW3D, new RegExp(`shape\\.kind === '${kind}'`), `${kind} 都是盒，不该有专门分支`);
  }
  const build = slice(VIEW3D, 'function build(opts) {', 'function drawSelection() {');
  assert.match(build, /obbMesh\(shape\.obb, color/, '有 obb 走 obb 分支');
  assert.match(build, /boxMesh\(shape\.aabb, color/, '其余走盒分支');
});

test('view3d：model.shapes 仍是逐构件遍历（build + contentBoundsForLevel 两处）', () => {
  const loops = VIEW3D.match(/for \(const shape of model\.shapes\)/g) || [];
  assert.equal(loops.length, 2, `3D 只有两处按 model.shapes 遍历，实际 ${loops.length} 处（新增遍历要先改这条契约）`);
  const build = slice(VIEW3D, 'function build(opts) {', 'function drawSelection() {');
  assert.match(build, /for \(const shape of model\.shapes\)/, 'build 仍逐构件建面');
});

// 2D 里按 F 聚焦选中的组件（2026-12-13 用户要求）：摆到画面中心、按件大小取景，
// 跟 3D 的 F 一样只动镜头 —— 不切视图 / 楼层，不改选中。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { focusZoomFor } from '../src/renderer/view2d.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const MAIN = read('../src/renderer/main.js');

const slice = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `找不到切片：${from} → ${to}`);
  return src.slice(a, b);
};

test('focusZoomFor：选中件占视口 60%，大件缩小、小件拉近', () => {
  // 8 × 8 m 的房间，视口 1200 × 800，全图适配 5 px/m：
  // 目标每米像素 = min(1200/8, 800/8) × 0.6 = 60 → 倍数 60 / 5 = 12
  assert.equal(focusZoomFor(8, 8, 1200, 800, 5), 12);

  // 取景后实测：选中件在较窄的一边正好占 60%，不是铺满（宽限 / 高限两种都认）
  const wide = focusZoomFor(20, 10, 1200, 800, 4);
  const wideK = 4 * wide;
  assert.equal(wide, 9);
  assert.ok(Math.abs(20 * wideK - 1200 * 0.6) < 1e-9, '宽向（限制边）占 60%');
  assert.ok(10 * wideK < 800 * 0.6, '高向更松，不铺满');
  const tall = focusZoomFor(10, 20, 1200, 800, 4);
  const tallK = 4 * tall;
  assert.equal(tall, 6);
  assert.ok(Math.abs(20 * tallK - 800 * 0.6) < 1e-9, '高向（限制边）占 60%');

  // 越小的东西放得越大
  assert.ok(focusZoomFor(1, 1, 1200, 800, 5) > focusZoomFor(8, 8, 1200, 800, 5), '小件拉得更近');
});

test('focusZoomFor：倍数夹在 [0.15, 40]（与滚轮同一上下限）', () => {
  assert.equal(focusZoomFor(0.5, 0.5, 1200, 800, 5), 40, '极小的件不放到超出滚轮上限');
  assert.equal(focusZoomFor(1000, 1000, 1200, 800, 5), 0.15, '极大的件不缩到滚轮下限以外');
  // 不合法输入不动镜头
  for (const bad of [[0, 1, 100, 100, 1], [1, 0, 100, 100, 1], [1, 1, 0, 100, 1], [1, 1, 100, 0, 1], [1, 1, 100, 100, 0]]) {
    assert.equal(focusZoomFor(...bad), null, `非法参数返回 null：${bad.join(',')}`);
  }
});

test('view2d.frame：按件取景 + 摆到画面中心，只动镜头', () => {
  const frame = slice(VIEW2D, '    frame(ref) {', '    reveal(ref) {');
  assert.match(frame, /focusZoomFor\(/, '缩放按选中件的大小算');
  assert.match(frame, /view\.panX -= sx - width \/ 2;/, '水平居中');
  assert.match(frame, /view\.panY -= sy - height \/ 2;/, '垂直居中');
  assert.match(frame, /ref\.type === 'ugroup' \? selectionUnionAabb\(\)/, '用户整组按成员并集取景');
  assert.doesNotMatch(frame, /setLevelFilter|setSelection|select\(|setModel/, '不切楼层 / 不改选中');
});

test('view2d：整组 / 构件里的任意一块都按整组包围盒定位', () => {
  const helper = slice(VIEW2D, '  function aabbOfRef(ref) {', '  function ledgeFrameOf(entity) {');
  assert.match(helper, /if \(ref\.type === 'group'\) return groupAabbOf\(ref\.id\);/, '整组');
  assert.match(helper, /shape\.group \? groupAabbOf\(shape\.group\) : shape\.aabb/, '构件里的块按整组');
  assert.match(helper, /ref\.type === 'marker'/, '标记');
});

test('main.js：2D / 3D 都接 F，状态栏与帮助写明 2D 也能聚焦', () => {
  assert.match(MAIN, /if \(key === 'f' && !ctrl && !event\.altKey && \(state\.view === '2d' \|\| state\.view === '3d'\)/);
  assert.match(MAIN, /if \(state\.view === '2d' && view2d\) view2d\.frame\(ref\);/, '2D 走 frame');
  assert.match(MAIN, /if \(state\.view === '3d' && view3d\) view3d\.fit\(ref\);/, '3D 走 fit');
  assert.ok(MAIN.includes("'拖方块移动 · 拖角缩放 · 滚轮缩放 · Shift 平移 · F 聚焦'"), '2D 状态栏写了 F 聚焦');
  assert.match(MAIN, /F 聚焦选中 · 视图条里可开关吸附/, '2D 帮助面板写了 F 聚焦（吸附开关在视图条）');
});

// 2026-12-18：2D 平面几何整体显示放大 3 倍（房间 / 通道 / 门窗 / 装饰一起放大，位置关系不变），
// 图标仍是 24px 不吃这个倍数；只改怎么看，不改任何数据 / 构建输出。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { PLAN_DISPLAY_SCALE } from '../src/renderer/view2d.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const MAIN = read('../src/renderer/main.js');
const MODEL = read('../src/shared/model.js');
const LEVELTOOLS = read('../src/shared/leveltools.js');
const README = read('../README.md');

test('2D 平面显示放大 3 倍：fit 乘 PLAN_DISPLAY_SCALE = 3，所有平面几何一起按这个比例看', () => {
  assert.equal(PLAN_DISPLAY_SCALE, 3);
  assert.match(VIEW2D, /export const PLAN_DISPLAY_SCALE = 3;/);
  assert.match(VIEW2D, /const fit = Math\.min\(width \/ planW, height \/ planH\) \* 0\.94 \* PLAN_DISPLAY_SCALE;/,
    '全图适配基线调成 3 倍像素 / 米（view.zoom = 1 时房间是 2 倍版本再乘 1.5，也是最初版本的 3 倍大）');
  // 交互 / 保持视角的公式都从 layout.k / fit 走，不再单独乘一个除数：改一个地方全链路一致。
  assert.match(VIEW2D, /const k = fit \* view\.zoom;/);
  assert.match(VIEW2D, /zoom: Math\.min\(40, Math\.max\(0\.05, prev\.k \/ fit\)\)/);
});

test('图标保持 24px：只吃 view.zoom，不吃 PLAN_DISPLAY_SCALE；数据 / 构建输出不碰这个显示常数', () => {
  const paint = VIEW2D.slice(VIEW2D.indexOf('  function paintMarkers(sel, setKeys) {'), VIEW2D.indexOf('  /**\n   * 内容标记的旋转圈'));
  assert.match(paint, /scale: view\.zoom,/);
  assert.doesNotMatch(paint, /PLAN_DISPLAY_SCALE/, '图标渲染不引用平面放大常数');
  assert.match(VIEW2D, /export function markerIconArt\(|markerIconArt\(markerIconModel\(marker\), marker, s\[0\], s\[1\], \{/);
  // 数据层 / 主控 / 工具几何里没有这个显示常数（房间数据、输出尺寸一字不变）
  for (const [name, src] of [['main.js', MAIN], ['model.js', MODEL], ['leveltools.js', LEVELTOOLS]]) {
    assert.doesNotMatch(src, /PLAN_DISPLAY_SCALE/, name + ' 不参与显示放大');
  }
  assert.match(README, /2D 平面整体放大 3 倍/);
  assert.match(README, /最终输出.*房间.*尺寸不变|数据与.*输出.*不变/);
});

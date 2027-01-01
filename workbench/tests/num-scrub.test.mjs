// 数字输入框拖拽改值（num-scrub.js）：每格像素 / 每格增量 / 夹取与收尾的纯函数，
// 外加「接线一次就覆盖所有输入框」的源码契约（全局代理装在 boot 里，不必每处单独接）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  SCRUB_PX_DEFAULT, SCRUB_PX_FINE, SCRUB_THRESHOLD,
  SCRUB_INC_DEFAULT, SCRUB_INC_COARSE, SCRUB_INC_FINE,
  scrubPxPerStep, scrubIncrement, stepIncrementFor, scrubDecimals,
  stepDecimals, parseNumAttr, scrubValue, formatScrubValue,
} from '../src/renderer/num-scrub.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('每格像素：默认 4 px，按住 Shift 16 px（拖得更慢）', () => {
  assert.equal(SCRUB_PX_DEFAULT, 4);
  assert.equal(SCRUB_PX_FINE, 16);
  assert.equal(scrubPxPerStep({}), SCRUB_PX_DEFAULT);
  assert.equal(scrubPxPerStep({ shiftKey: true }), SCRUB_PX_FINE);
  assert.equal(scrubPxPerStep({ ctrlKey: true }), SCRUB_PX_DEFAULT, 'Ctrl 只改增量，不改像素');
});

test('每格增量：默认 0.5，Ctrl 1，Alt 0.1；Alt 优先', () => {
  assert.equal(SCRUB_INC_DEFAULT, 0.5);
  assert.equal(SCRUB_INC_COARSE, 1);
  assert.equal(SCRUB_INC_FINE, 0.1);
  assert.equal(scrubIncrement({}), 0.5);
  assert.equal(scrubIncrement({ ctrlKey: true }), 1);
  assert.equal(scrubIncrement({ altKey: true }), 0.1);
  assert.equal(scrubIncrement({ altKey: true, ctrlKey: true }), 0.1);
});

test('整数框（数量 / 秒数 / 栏杆 / 新建墙高）仍走自己的整数刻度，按修饰键也不变', () => {
  assert.equal(stepIncrementFor({ step: 1 }, {}), 1);
  assert.equal(stepIncrementFor({ step: 1 }, { ctrlKey: true }), 1);
  assert.equal(stepIncrementFor({ step: 1 }, { altKey: true }), 1);
  assert.equal(stepIncrementFor({ step: 2 }, { altKey: true }), 2);
});

test('小数框才用 0.5 / Ctrl 1 / Alt 0.1', () => {
  assert.equal(stepIncrementFor({ step: 0.05 }, {}), 0.5);
  assert.equal(stepIncrementFor({ step: 0.05 }, { ctrlKey: true }), 1);
  assert.equal(stepIncrementFor({ step: 0.05 }, { altKey: true }), 0.1);
  assert.equal(stepIncrementFor({ step: 0.5 }, { altKey: true }), 0.1);
});

test('写回的小数位：取「增量」与「输入框自己 step」里更细的那个', () => {
  assert.equal(scrubDecimals({ decimals: 2 }, 0.5), 2);
  assert.equal(scrubDecimals({ decimals: 1 }, 0.5), 1);
  assert.equal(scrubDecimals({ decimals: 0 }, 1), 0);
  assert.equal(scrubDecimals({ decimals: 0 }, 0.1), 1);
});

test('点击阈值 3 px：小于它不进拖拽，原地点击仍然能进框打字', () => {
  assert.equal(SCRUB_THRESHOLD, 3);
});

test('stepDecimals：step 的小数位决定写回几位（没有 step 按整数）', () => {
  assert.equal(stepDecimals('0.05'), 2);
  assert.equal(stepDecimals('0.1'), 1);
  assert.equal(stepDecimals('1'), 0);
  assert.equal(stepDecimals('0.250'), 3);
  assert.equal(stepDecimals(''), 0);
  assert.equal(stepDecimals(null), 0);
  assert.equal(stepDecimals(0.5), 1, '数字也认（增量传进来就是数字）');
});

test('parseNumAttr：空串 / 非数字按「没写」处理，负数照收', () => {
  assert.equal(parseNumAttr(''), null);
  assert.equal(parseNumAttr('  '), null);
  assert.equal(parseNumAttr(null), null);
  assert.equal(parseNumAttr('any'), null);
  assert.equal(parseNumAttr('0'), 0);
  assert.equal(parseNumAttr('-2.5'), -2.5);
});

test('scrubValue：整格才走，半格不动（默认一格 0.5）', () => {
  const opts = { step: 0.5, min: null, max: null, decimals: 1 };
  assert.equal(scrubValue(3, 40, 4, opts), 8, '往右 10 格 = +5');
  assert.equal(scrubValue(3, -40, 4, opts), -2);
  assert.equal(scrubValue(3, 3, 4, opts), 3, '没拖满一格不动');
  assert.equal(scrubValue(3, -7, 4, opts), 2.5, '往左 1.75 格 = 减 1 格');
});

test('scrubValue：min / max 夹住，不越界', () => {
  const opts = { step: 0.5, min: 2, max: 64, decimals: 1 };
  assert.equal(scrubValue(3, -400, 4, opts), 2);
  assert.equal(scrubValue(3, 4000, 4, opts), 64);
  // 布尔开关（栏杆 0 / 1）拖到头就停在 1
  assert.equal(scrubValue(1, 40, 4, { step: 1, min: 0, max: 1, decimals: 0 }), 1);
});

test('scrubValue：整数框按 1 走，拖不出小数', () => {
  const opts = { step: 1, min: 2, max: 64, decimals: 0 };
  assert.equal(scrubValue(3, 40, 4, opts), 13);
  assert.equal(scrubValue(13, -9, 4, opts), 11, '往左 2.25 格 = 减 2');
  assert.equal(scrubValue(3, -9, 4, opts), 2, '要减到 min 以下就停在 min 2');
});

test('scrubValue：按小数位收掉浮点毛刺', () => {
  const opts = { step: 0.1, min: 0, max: 12, decimals: 2 };
  assert.equal(scrubValue(1.2, 8, 4, opts), 1.4);
  assert.equal(scrubValue(1.2, 200, 4, opts), 6.2);
  // 0.05 步长的框 + 默认 0.5 增量：起点 1.25 也写得回去
  const fine = { step: 0.5, min: 0, max: 12, decimals: 2 };
  assert.equal(scrubValue(1.25, 4, 4, fine), 1.75);
});

test('formatScrubValue：整数不带小数点，末尾 0 去掉', () => {
  assert.equal(formatScrubValue(3, 0), '3');
  assert.equal(formatScrubValue(1.3000000000000003, 2), '1.3');
  assert.equal(formatScrubValue(1.5, 1), '1.5');
  assert.equal(formatScrubValue(-0, 0), '0');
});

test('接线：全局代理装一次（boot 里 installNumberScrub），不逐处改输入框', () => {
  const MAIN = read('../src/renderer/main.js');
  assert.match(MAIN, /import \{ installNumberScrub \} from '\.\/num-scrub\.js';/);
  const boot = MAIN.slice(MAIN.indexOf('async function boot() {'));
  assert.match(boot.slice(0, 400), /installNumberScrub\(\)/, 'boot 第一段就装，晚于任何一次渲染都不行');
  assert.equal((MAIN.match(/installNumberScrub\(/g) || []).length, 1, '装一次就够，别在多处重复装');
});

test('样式：悬浮数字框给左右拖的光标，拖拽中整页禁选中', () => {
  const CSS = read('../src/renderer/style.css');
  assert.match(CSS, /input\[type="number"\]:hover[^{]*\{[^}]*cursor:\s*ew-resize/);
  assert.match(CSS, /body\.num-scrub[^{]*\{[^}]*user-select:\s*none/);
});

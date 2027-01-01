// TASK-039-R3：群组选中虚线框对比度 + 浅色 3D 地面网格 —— 纯源码 + 纯函数契约，不启 Electron。
// 只读既有源文件做断言；不改 theme.test / theme-039.test。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const V2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const V3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');

function blockOf(selector) {
  const at = CSS.indexOf('\n' + selector);
  assert.ok(at >= 0, '找不到 ' + selector);
  const start = at + 1;
  return CSS.slice(start, CSS.indexOf('}', start));
}
function varsOf(text) {
  const out = {};
  for (const m of text.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
const DARK = varsOf(blockOf(':root {'));
const LIGHT = varsOf(blockOf('html[data-theme="light"] {'));

function parseHex(hex) {
  const h = hex.replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
function lum(hex) {
  const rgb = parseHex(hex).map((c) => c / 255);
  const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function ratio(a, b) {
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** 半透明叠在不透明底上的实际颜色：虚线框按 55% 时代就是这么算的，改后仍按合成算。 */
function over(color, alpha, base) {
  const f = parseHex(color);
  const b = parseHex(base);
  const mix = [0, 1, 2].map((i) => Math.round(f[i] * alpha + b[i] * (1 - alpha)));
  return '#' + mix.map((v) => v.toString(16).padStart(2, '0')).join('');
}

test('TASK-039-R3 色板：两套主题各给四个新变量，取值按写死口径', () => {
  const expect = {
    dark: {
      'canvas-group-box': '#F7D8B5',
      'canvas-group-box-opacity': '.6',
      'canvas-grid-1': '#2A3441',
      'canvas-grid-2': '#1B232C',
    },
    light: {
      'canvas-group-box': '#45465E',
      'canvas-group-box-opacity': '.8',
      'canvas-grid-1': '#9E998F',
      'canvas-grid-2': '#B2ADA3',
    },
  };
  for (const [name, table] of Object.entries(expect)) {
    const vars = name === 'dark' ? DARK : LIGHT;
    for (const [key, value] of Object.entries(table)) {
      assert.equal(vars[key], value, name + ' --' + key);
    }
  }
  // 既有变量一个都不许被本轮顺带改掉。
  assert.equal(DARK['canvas-bg'], '#262935');
  assert.equal(LIGHT['canvas-bg'], '#E3DAD5');
  assert.equal(DARK['canvas-accent'], '#F7D8B5');
  assert.equal(LIGHT['canvas-accent'], '#45465E');
});

test('TASK-039-R3 群组虚线框：浅色 ≥ 3.0、深色 ≥ 4.5（按合成后颜色实算）', () => {
  const lightBox = over(LIGHT['canvas-group-box'], Number(LIGHT['canvas-group-box-opacity']), LIGHT['canvas-bg']);
  const darkBox = over(DARK['canvas-group-box'], Number(DARK['canvas-group-box-opacity']), DARK['canvas-bg']);
  const lightRatio = ratio(lightBox, LIGHT['canvas-bg']);
  const darkRatio = ratio(darkBox, DARK['canvas-bg']);
  assert.ok(lightRatio >= 3.0, '浅色群组框只有 ' + lightRatio.toFixed(2) + '，需 ≥ 3.0');
  assert.ok(darkRatio >= 4.5, '深色群组框只有 ' + darkRatio.toFixed(2) + '，需 ≥ 4.5');
  // 浅色框仍比单选手柄弱一档：不许越过「选中一件」的强调度。
  assert.ok(lightRatio < ratio(LIGHT['canvas-accent'], LIGHT['canvas-bg']), '浅色群组框不该比实心强调色更重');
});

test('TASK-039-R3 群组虚线框：仍走主题变量、仍是虚线、线宽与虚线段不动', () => {
  // 颜色与透明度都来自 palette：绘制处只出现 ink('groupBox') 与 boxOpacity()。
  const hits = [...V2.matchAll(/ink\('groupBox'\)/g)].length;
  assert.equal(hits, 3, '群组框矩形 / 转过角度的斜框 / 挂墙窄檐三处都应读 groupBox');
  assert.match(V2, /stroke-opacity="\$\{boxOpacity\(\)\}"/);
  assert.match(V2, /const boxOpacity = \(\) =>/);
  // 虚线语义、线宽、虚线段：一个字不动。
  assert.match(V2, /class="s2-group-box"[\s\S]{0,400}?stroke-width="1"[\s\S]{0,80}?stroke-dasharray="4 3"/);
  assert.match(V2, /stroke-dasharray="none"/, '挂墙窄檐的非虚线分支还在（未把虚线改成实线）');
  // 群组框不该再读 accent 的 0.55 写死透明度。
  assert.doesNotMatch(V2, /s2-group-box[\s\S]{0,400}?stroke-opacity="0\.55"/);
});

test('TASK-039-R3 3D 网格：浅色对比度落在 1.3–2.2，深色不为变淡而丢线', () => {
  const lbg = LIGHT['canvas-bg'];
  const dbg = DARK['canvas-bg'];
  const lightCenter = ratio(LIGHT['canvas-grid-1'], lbg);
  const lightMinor = ratio(LIGHT['canvas-grid-2'], lbg);
  for (const [label, r] of [['中心线', lightCenter], ['网格线', lightMinor]]) {
    assert.ok(r >= 1.3, '浅色网格' + label + ' 只有 ' + r.toFixed(2) + '，要 ≥ 1.3（看不出网格）');
    assert.ok(r <= 2.2, '浅色网格' + label + ' 达到 ' + r.toFixed(2) + '，要 ≤ 2.2（会压住画面）');
  }
  // 深色沿用原值：不因本轮变淡（与改前 1.15 / 1.10 一致）。
  assert.ok(Math.abs(ratio(DARK['canvas-grid-1'], dbg) - 1.15) < 0.02, '深色中心线变了');
  assert.ok(Math.abs(ratio(DARK['canvas-grid-2'], dbg) - 1.10) < 0.02, '深色网格线变了');
  assert.ok(ratio(DARK['canvas-grid-1'], dbg) >= 1.05, '深色网格不能淡到看不见');
});

test('TASK-039-R3 3D 网格：颜色只从 canvasPalette 取，且密度口径不变', () => {
  assert.doesNotMatch(V3, /0x2a3441|0x1b232c/i, 'view3d 仍写死网格色');
  assert.match(V3, /const center = ink\('grid1'\);/);
  assert.match(V3, /const minor = ink\('grid2'\);/);
  // 密度（尺寸 ×1.2、格数 = 尺寸 / 2）沿用第 2 轮，本轮只换颜色。
  assert.match(V3, /GridHelper\(span \* 1\.2, Math\.round\(span \/ 2\), center, minor\)/);
  // 绘制处不得按主题分支挑色。
  assert.doesNotMatch(V3, /data-theme/);
  assert.doesNotMatch(V3, /getComputedStyle/);
});

test('TASK-039-R3 换主题立即生效：setPalette 重建背景 + 参考面 + 地面网格', () => {
  assert.match(V3, /setPalette\(next\) \{[\s\S]*?scene\.background = ink\('bg'\)[\s\S]*?buildOverlay\(\);[\s\S]*?buildGrid\(\);[\s\S]*?\},/);
  assert.match(V3, /function buildGrid\(\) \{[\s\S]*?disposeGroup\(gridGroup\);/);
  assert.match(V3, /function build\(opts\) \{[\s\S]*?buildGrid\(\);/);
});

test('TASK-039-R3 取色入口：canvasPalette 暴露新四项，仍只此一处读样式', () => {
  const hits = [...MAIN.matchAll(/getComputedStyle/g)].length;
  assert.equal(hits, 1, 'main.js 里应当只有 canvasPalette() 一处 getComputedStyle');
  for (const key of ['canvas-group-box', 'canvas-group-box-opacity', 'canvas-grid-1', 'canvas-grid-2']) {
    assert.match(MAIN, new RegExp("'--" + key + "'"));
  }
  assert.match(MAIN, /groupBoxOpacity: Number\(/);
});

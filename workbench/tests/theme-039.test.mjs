// TASK-039：苹果风「暖杏 / 青灰」双主题 —— 色板取值、对比度实算、画布随主题、统一取色入口。
// 纯源码 + 纯函数契约，不启 Electron。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { normalizeTheme } from '../src/renderer/settingspage.js';

const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const MAIN_PROC = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
const V2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const V3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');

function blockOf(selector) {
  const at = CSS.indexOf('\n' + selector);
  assert.ok(at >= 0, '找不到 ' + selector);
  const start = at + 1;
  const end = CSS.indexOf('}', start);
  return CSS.slice(start, end);
}

function varsOf(text) {
  const out = {};
  for (const m of text.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const DARK = varsOf(blockOf(':root {'));
const LIGHT = varsOf(blockOf('html[data-theme="light"] {'));

function lum(hex) {
  const h = hex.replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function ratio(fg, bg) {
  const a = lum(fg);
  const b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** rgba 叠在不透明底上的实际颜色：弹层 / 面板底都带一点透明度，测对比度得先合成。 */
function over(color, base) {
  const c = color.trim();
  if (c.startsWith('#')) return c;
  const m = c.match(/rgba?\(([^)]+)\)/);
  assert.ok(m, '看不懂的颜色：' + c);
  const parts = m[1].split(',').map((x) => Number(x.trim()));
  const a = parts.length > 3 ? parts[3] : 1;
  const b = base.replace('#', '');
  const mix = [0, 2, 4].map((i) => {
    const o = parseInt(b.slice(i, i + 2), 16);
    return Math.round(parts[i / 2] * a + o * (1 - a));
  });
  return '#' + mix.map((v) => v.toString(16).padStart(2, '0')).join('');
}

// 两套主题写死的取值表：改色板必须同时改这里（颜色不许悄悄漂）。
const PALETTE = {
  dark: {
    bg: '#2C2F3B', 'bg-2': '#323541', 'bg-3': '#45465E', 'bg-4': '#53566E',
    text: '#DDE3E9', 'text-2': '#A9B5C0', 'text-3': '#93A0AC',
    accent: '#F7D8B5', 'accent-deep': '#E9C79C',
    ok: '#8ED0AA', warn: '#EBCB8C', bad: '#EE9A93', p0: '#EE9A93', p1: '#EBCB8C', p2: '#9AA7B1',
    'card-bg': '#303342',
    'canvas-bg': '#262935', 'term-bg': '#20232D', 'editor-bg': '#2A2D39',
    'canvas-fg': '#DDE3E9', 'canvas-fg-2': '#9AA7B1', 'canvas-accent': '#F7D8B5',
  },
  light: {
    bg: '#DDD5C4', 'bg-2': '#E2D3CD', 'bg-3': '#E3DAD5', 'bg-4': '#E6CDB5',
    text: '#332B26', 'text-2': '#463A32', 'text-3': '#55473E',
    accent: '#45465E', 'accent-deep': '#33344A',
    ok: '#24513A', warn: '#5F430E', bad: '#7E2F29', p0: '#7E2F29', p1: '#5F430E', p2: '#55473E',
    'card-bg': '#E9E1DC',
    'canvas-bg': '#E3DAD5', 'term-bg': '#E2D3CD', 'editor-bg': '#E3DAD5',
    'canvas-fg': '#332B26', 'canvas-fg-2': '#5C5047', 'canvas-accent': '#45465E',
  },
};

test('色板：两套主题逐项等于色卡取值', () => {
  for (const [name, table] of Object.entries(PALETTE)) {
    const vars = name === 'dark' ? DARK : LIGHT;
    for (const [key, value] of Object.entries(table)) {
      assert.equal(vars[key], value, name + ' --' + key);
    }
  }
  // 别名只在 :root 里定义一次（浅色块不重复声明），旧名继续指向新的分级。
  assert.equal(DARK.muted, 'var(--text-2)');
  assert.equal(DARK.dim, 'var(--text-3)');
});

test('色板：两套互借强调色（浅色借青黛，深色借浅杏）', () => {
  assert.equal(LIGHT.accent, '#45465E');
  assert.equal(DARK.accent, '#F7D8B5');
  for (const key of ['bg', 'bg-2', 'bg-3', 'text', 'text-2', 'accent']) {
    assert.notEqual(DARK[key], LIGHT[key], '--' + key + ' 两套主题必须不同');
  }
});

test('对比度：正文 ≥ 7，二级 / 三级文字 ≥ 4.5（实算，逐个出面）', () => {
  for (const [name, table] of Object.entries(PALETTE)) {
    const vars = name === 'dark' ? DARK : LIGHT;
    const surfaces = {
      '--bg': table.bg,
      '--bg-2': table['bg-2'],
      '--card-bg': table['card-bg'],
      '--pop-bg': over(vars['pop-bg'], table.bg),
      '--topbar-1': vars['topbar-1'],
      '--topbar-2': vars['topbar-2'],
    };
    for (const [surface, bg] of Object.entries(surfaces)) {
      const rt = ratio(table.text, bg);
      const r2 = ratio(table['text-2'], bg);
      const r3 = ratio(table['text-3'], bg);
      assert.ok(rt >= 7, name + ' --text on ' + surface + ' = ' + rt.toFixed(2));
      assert.ok(r2 >= 4.5, name + ' --text-2 on ' + surface + ' = ' + r2.toFixed(2));
      assert.ok(r3 >= 4.5, name + ' --text-3 on ' + surface + ' = ' + r3.toFixed(2));
    }
    // --bg-3 是「选中 / 强调面」：只放正文（--text），二三级文字不落在这层。
    assert.ok(ratio(table.text, table['bg-3']) >= 7, name + ' --text on --bg-3');
  }
});

test('对比度：语义色在面板 / 卡片上也 ≥ 4.5', () => {
  for (const [name, table] of Object.entries(PALETTE)) {
    for (const key of ['ok', 'warn', 'bad']) {
      for (const bg of [table.bg, table['bg-2'], table['card-bg']]) {
        const r = ratio(table[key], bg);
        assert.ok(r >= 4.5, name + ' --' + key + ' on ' + bg + ' = ' + r.toFixed(2));
      }
    }
  }
});

test('画布 / 终端 / 编辑器：两套各给一份取值，且浅色不再固定深底', () => {
  for (const key of ['canvas-bg', 'canvas-ink', 'canvas-fg', 'canvas-fg-2', 'canvas-accent',
    'canvas-dot', 'canvas-chip', 'canvas-line', 'canvas-hatch', 'canvas-shadow',
    'canvas-cat-area', 'canvas-cat-scene', 'canvas-cat-component', 'canvas-cat-other',
    'canvas-cat-marker', 'term-bg', 'term-fg', 'editor-bg', 'editor-fg']) {
    assert.ok(DARK[key], '深色缺 --' + key);
    assert.ok(LIGHT[key], '浅色缺 --' + key + '（画布必须随主题）');
  }
  for (const key of ['canvas-bg', 'canvas-fg', 'canvas-accent', 'term-bg', 'editor-bg']) {
    assert.notEqual(DARK[key], LIGHT[key], '--' + key + ' 两套主题必须不同');
  }
  assert.ok(ratio(LIGHT['canvas-fg'], LIGHT['canvas-bg']) >= 4.5, '浅色画布上的文字要看得清');
  assert.ok(ratio(DARK['canvas-fg'], DARK['canvas-bg']) >= 4.5, '深色画布上的文字要看得清');
});

test('纸面：--paper 仍是 #ffffff，浅色主题不覆盖它（纸面不跟主题变）', () => {
  assert.equal(DARK.paper, '#ffffff');
  assert.equal(LIGHT.paper, undefined, '浅色主题不该覆盖 --paper');
});

test('禁止：界面底 / 文字色不出现纯白纯黑（--paper 除外）', () => {
  const lines = CSS.split('\n');
  lines.forEach((line, i) => {
    const decl = line.trim();
    if (decl.startsWith('--paper')) return;
    assert.doesNotMatch(decl, /#ffffff|#000000|#fff\b|#000\b/i, '第 ' + (i + 1) + ' 行出现纯白 / 纯黑：' + decl);
  });
});

test('画布绘制：2D / 3D 里没有写死颜色，也没有按主题分支挑色', () => {
  for (const [name, src] of [['view2d.js', V2], ['view3d.js', V3]]) {
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, name + ' 还有写死的十六进制颜色');
    assert.doesNotMatch(src, /getComputedStyle/, name + ' 自己读了样式，应该由 canvasPalette() 统一给');
    assert.doesNotMatch(src, /data-theme/, name + ' 不该按主题分支挑色');
  }
});

test('画布取色：只在 main.js 的 canvasPalette() 一处读变量', () => {
  const hits = [...MAIN.matchAll(/getComputedStyle/g)].length;
  assert.equal(hits, 1, 'main.js 里应当只有 canvasPalette() 一处 getComputedStyle');
  assert.match(MAIN, /function canvasPalette\(\)/);
  for (const key of ['canvas-bg', 'canvas-fg', 'canvas-accent', 'canvas-cat-area']) {
    assert.match(MAIN, new RegExp("'--" + key + "'"));
  }
  // 两个 createView* 的回调块都只把 canvasPalette() 当第二个参数传进去（路线回调加长后 2D 块超过 4000 字符）。
  assert.match(MAIN, /view2d = createView2d\([\s\S]{0,8000}?\}, canvasPalette\(\)\);/);
  assert.match(MAIN, /view3d = createView3d\([\s\S]{0,8000}?\}, canvasPalette\(\)\);/);
});

test('换主题立即重绘：applyTheme → syncCanvasTheme → 两块画布 setPalette', () => {
  assert.match(MAIN, /function applyTheme\(theme\) \{[\s\S]*?syncCanvasTheme\(\);[\s\S]*?\n\}/);
  assert.match(MAIN, /function syncCanvasTheme\(\) \{[\s\S]*?view2d\.setPalette\(palette\);[\s\S]*?view3d\.setPalette\(palette\);/);
  assert.match(V2, /setPalette\(next\) \{[\s\S]*?render\('keep'\);/);
  assert.match(V3, /setPalette\(next\) \{[\s\S]*?buildOverlay\(\);/);
});

test('设置菜单：显示名换成深色模式 / 浅色模式，存储值仍是 dark / light', () => {
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
  assert.equal(normalizeTheme('暖杏'), 'dark');
  assert.equal(normalizeTheme(undefined), 'dark');
  assert.match(MAIN_PROC, /label: '深色模式'/);
  assert.match(MAIN_PROC, /label: '浅色模式'/);
  assert.doesNotMatch(MAIN_PROC, /青灰（深色）|暖杏（浅色）/);
  assert.match(MAIN, /localStorage\.getItem\('lw\.theme'\)/);
  assert.match(MAIN, /localStorage\.setItem\('lw\.theme', next\)/);
});
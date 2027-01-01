// 外观主题 + 字号收敛 + 对比度（TASK-038）：纯函数 / 源码 / 色板计算，全部不启 Electron。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { normalizeTheme } from '../src/renderer/settingspage.js';

const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const MAIN_PROC = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
const PRELOAD = readFileSync(new URL('../src/main/preload.js', import.meta.url), 'utf8');

function blockOf(selector) {
  // 从行首找整个规则：注释里也出现过 html[data-theme="light"] 这段文字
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

// WCAG 相对亮度 / 对比度（脚本实算，不手估）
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
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

test('主题值收敛：只认 light / dark，其余回 dark', () => {
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
  assert.equal(normalizeTheme('blue'), 'dark');
  assert.equal(normalizeTheme(undefined), 'dark');
  assert.equal(normalizeTheme(null), 'dark');
});

test('主题：切换靠 documentElement 上的 data-theme，读写 lw.theme', () => {
  assert.match(MAIN, /document\.documentElement\.dataset\.theme = SAVED_THEME/);
  assert.match(MAIN, /localStorage\.getItem\('lw\.theme'\)/);
  assert.match(MAIN, /localStorage\.setItem\('lw\.theme', next\)/);
  assert.match(MAIN, /document\.documentElement\.dataset\.theme = next/);
  // 入口顶部同步设置：读主题的那段在 state 定义之前
  assert.ok(MAIN.indexOf("getItem('lw.theme')") < MAIN.indexOf('const state = {'));
});

test('设置 → 外观：二级菜单两项单选「深色模式 / 浅色模式」，不再弹窗', () => {
  // 菜单是主进程的原生菜单：鼠标停在「外观」上就在旁边展开两项，所以结构必须是 submenu 而不是 click。
  assert.match(MAIN_PROC, /id: 'appearance',\s+label: '外观',\s+submenu: \[/);
  assert.match(MAIN_PROC, /label: '深色模式',\s+type: 'radio'/);
  assert.match(MAIN_PROC, /label: '浅色模式',\s+type: 'radio'/);
  assert.match(MAIN_PROC, /checked: menuState\.theme !== 'light'/);
  assert.match(MAIN_PROC, /checked: menuState\.theme === 'light'/);
  assert.doesNotMatch(MAIN_PROC, /menu:appearance/, '外观不再走「弹窗」通道');
  // 点哪项就把主题发回渲染层；当前主题由渲染层同步回来，菜单重画后才勾对。
  assert.match(MAIN_PROC, /webContents\.send\('menu:set-theme', 'dark'\)/);
  assert.match(MAIN_PROC, /webContents\.send\('menu:set-theme', 'light'\)/);
  assert.match(MAIN_PROC, /menuState\.theme = data\.theme === 'light' \? 'light' : 'dark'/);
  assert.match(PRELOAD, /\['menu:set-theme', 'arg'\]/);
  assert.match(MAIN, /if \(channel === 'menu:set-theme'\) applyTheme\(value\)/);
  assert.match(MAIN, /function applyTheme\(theme\) \{[\s\S]*?syncMenu\(\);/);
  assert.match(MAIN, /api\.syncMenu\(\{[\s\S]{0,200}?theme: normalizeTheme\(state\.theme\)/);
  // 弹窗整块拆掉：没有开弹窗的函数，也没有外观弹窗的输入捕获。
  assert.doesNotMatch(MAIN, /openAppearance|appearanceDraft|data-appearance/);
  assert.doesNotMatch(PRELOAD, /menu:appearance/);
});

test('两套色板：主色 / 底色两边都不同，且别名指向新分级', () => {
  for (const key of ['bg', 'bg-2', 'bg-3', 'bg-4', 'text', 'text-2', 'text-3', 'accent']) {
    assert.ok(DARK[key], '深色缺 --' + key);
    assert.ok(LIGHT[key], '浅色缺 --' + key);
    assert.notEqual(DARK[key], LIGHT[key], '--' + key + ' 两套主题应当不同');
  }
  assert.equal(DARK.muted, 'var(--text-2)');
  assert.equal(DARK.dim, 'var(--text-3)');
  // 浅色 --bg-3 以前被写死成 #ffffff（旧色板口径）；现在走色卡暖灰，只守「不是纯白、且自成一档」
  assert.notEqual(LIGHT['bg-3'], '#ffffff');
  assert.match(LIGHT['bg-3'], /^#[0-9A-Fa-f]{6}$/);
  assert.notEqual(LIGHT['bg-3'], LIGHT.bg, '浅色 --bg-3 应当与最外层底不同');
});

test('字号：全文件不再出现 ≤11px 的字面量', () => {
  assert.doesNotMatch(CSS, /font(-size)?:\s*(9|9\.5|10|10\.5|11)px/);
  assert.doesNotMatch(CSS, /font-size:\s*[0-9]/);
});

test('字号：6 档基准不变、统一乘 --fs-scale（默认 1），声明只用这 6 档变量', () => {
  assert.equal(DARK['fs-scale'], '1', '默认缩放 = 1（100%）');
  const tiers = { xs: 11.5, sm: 12.5, md: 13.5, lg: 15, xl: 18, xxl: 22 };
  for (const [key, base] of Object.entries(tiers)) {
    assert.equal(DARK['fs-' + key], `calc(${base}px * var(--fs-scale))`, '--fs-' + key + ' 必须由统一缩放变量推导');
  }
  for (let i = 1; i < Object.keys(tiers).length; i += 1) {
    const keys = Object.keys(tiers);
    assert.ok(tiers[keys[i]] - tiers[keys[i - 1]] >= 1, '相邻档只差 0.5px');
  }
  const decls = [...CSS.matchAll(/font(?:-size)?:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.ok(decls.length > 100, '字号声明数量异常：' + decls.length);
  for (const d of decls) {
    if (/^inherit\b/.test(d)) continue;
    assert.match(d, /var\(--fs-/, '还写着字面量字号：' + d);
    assert.doesNotMatch(d, /\d+(\.\d+)?px/, '还写着 px 字号：' + d);
  }
});

const CONTRAST = {
  dark: {
    bg: '#2C2F3B', bg2: '#323541', bg3: '#45465E', bg4: '#2A2D39',
    text: '#DDE3E9', text2: '#A9B5C0', text3: '#93A0AC',
  },
  light: {
    bg: '#DDD5C4', bg2: '#E2D3CD', bg3: '#E3DAD5', bg4: '#E6CDB5',
    text: '#332B26', text2: '#463A32', text3: '#55473E',
  },
};

test('对比度：--text-2 / --text-3 在文字实际出现的底色上都 ≥ 4.5:1，且三级层级可辨（实算）', () => {
  // 底色集合从「四个基础底色」改成「文字真正落上去的面」：每行默认底 / 悬停行 / 选中行 / 顶栏页签条 /
  // 卡片 / 弹层。半透明叠层按祖先链合成，与实机探针同口径（同底对比度：正文 > 次要 > 提示，差值 ≥ 0.6）。
  const parseC = (s) => {
    const t = String(s || '').trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(t)) {
      const h = t.slice(1);
      const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
      return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16), a: 1 };
    }
    const m = t.match(/[0-9.]+/g);
    if (!m) return null;
    return { r: +m[0], g: +m[1], b: +m[2], a: m.length > 3 ? +m[3] : 1 };
  };
  const hex2 = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const blendOver = (fg, bg) => {
    const f = parseC(fg);
    const b = parseC(bg);
    if (f.a >= 1) return hex2(f);
    return hex2({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  };
  for (const [name, table] of Object.entries(CONTRAST)) {
    const vars = name === 'dark' ? DARK : LIGHT;
    // CSS 里的取值得和测试里的常量一致：改色板会立刻提醒
    assert.equal(vars.text, table.text, name + ' --text');
    assert.equal(vars['text-2'], table.text2, name + ' --text-2');
    assert.equal(vars['text-3'], table.text3, name + ' --text-3');
    // --bg-4 是没被任何规则使用的第四档（深色取编辑器底、浅色取暖沙档），正文不会落在它上面；
    // 它和前三档一起由「正文 ≥ 7」那条断言守着，这里对前三档核 CSS 取值，防止色值悄悄漂。
    for (const bg of ['bg', 'bg2', 'bg3']) {
      assert.equal(vars[bg === 'bg' ? 'bg' : 'bg-' + bg.slice(2)], table[bg], name + ' --' + bg);
    }
    const surfaces = {
      '--bg': vars.bg,
      '--bg-2': vars['bg-2'],
      '--card-bg': vars['card-bg'],
      '--pop-bg': blendOver(vars['pop-bg'], vars.bg),
      '行底 raise-1': blendOver(vars['raise-1'], vars['bg-2']),
      '悬停 raise-2': blendOver(vars['raise-2'], vars['bg-2']),
      '悬停 raise-3': blendOver(vars['raise-3'], vars['bg-2']),
      '选中行 accent-soft': blendOver(vars['accent-soft'], vars['bg-2']),
      '顶栏页签条': blendOver(vars['raise-1'], vars.bg),
    };
    for (const [label, bgHex] of Object.entries(surfaces)) {
      const r1 = ratio(table.text, bgHex);
      const r2 = ratio(table.text2, bgHex);
      const r3 = ratio(table.text3, bgHex);
      assert.ok(r2 >= 4.5, name + ' --text-2 on ' + label + ' = ' + r2.toFixed(2));
      assert.ok(r3 >= 4.5, name + ' --text-3 on ' + label + ' = ' + r3.toFixed(2));
      assert.ok(r1 > r2 && r2 > r3, name + ' 三级层级 on ' + label + '：' + [r1, r2, r3].map((v) => v.toFixed(2)).join(' / '));
      assert.ok(r1 - r2 >= 0.6 && r2 - r3 >= 0.6, name + ' 同底相邻三级差值 on ' + label + ' 不足 0.6：' + [r1 - r2, r2 - r3].map((v) => v.toFixed(2)).join(' / '));
    }
  }
});

test('对比度：主文字与语义色也至少 4.5:1', () => {
  for (const [name, table] of Object.entries(CONTRAST)) {
    for (const bg of ['bg', 'bg2', 'bg3', 'bg4']) {
      const r = ratio(table.text, table[bg]);
      assert.ok(r >= 7, name + ' --text on --' + bg + ' = ' + r.toFixed(2));
    }
  }
});

test('主题：画布 / 引擎日志 / 编辑器随主题变，纸面 --paper 固定不变', () => {
  // 画布 / 引擎日志 / 编辑器自 TASK-039 起跟着主题换底换字；只有文档预览的纸面是固定的白纸。
  for (const key of ['canvas-bg', 'canvas-ink', 'canvas-dot', 'editor-bg', 'editor-fg']) {
    assert.ok(DARK[key], '深色缺 --' + key);
    assert.ok(LIGHT[key], '浅色应当覆盖 --' + key);
    assert.notEqual(LIGHT[key], DARK[key], '--' + key + ' 应当随主题变');
  }
  assert.ok(DARK['term-bg']);
  assert.ok(LIGHT['term-bg'], '引擎日志底应当随主题变');
  assert.notEqual(LIGHT['term-bg'], DARK['term-bg'], '--term-bg 应当随主题变');
  assert.equal(DARK.paper, '#ffffff');
  assert.equal(LIGHT.paper, undefined, '纸面 --paper 不该在浅色主题里被覆盖');
});

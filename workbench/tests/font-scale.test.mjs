// 界面字号：设置 → 界面字号…；六档字号同乘 --fs-scale，只改本机显示、不写关卡数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  normalizeFontScale, fontScaleSettingsHtml,
  FONT_SCALE_MIN, FONT_SCALE_MAX, FONT_SCALE_STEP, FONT_SCALE_DEFAULT,
} from '../src/renderer/settingspage.js';

const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
const RENDERER = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const SETTINGSPAGE = readFileSync(new URL('../src/renderer/settingspage.js', import.meta.url), 'utf8');
const PALETTE = readFileSync(new URL('../src/renderer/palette.js', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
const PRELOAD = readFileSync(new URL('../src/main/preload.js', import.meta.url), 'utf8');

test('字号百分比收敛：缺省 / 坏值回 100，越界夹回 80–150，按 5 的步进取整', () => {
  assert.equal(FONT_SCALE_MIN, 80);
  assert.equal(FONT_SCALE_MAX, 150);
  assert.equal(FONT_SCALE_STEP, 5);
  assert.equal(FONT_SCALE_DEFAULT, 100);
  for (const bad of [null, undefined, '', 'abc', NaN, Infinity]) assert.equal(normalizeFontScale(bad), 100, `坏值 ${String(bad)}`);
  assert.equal(normalizeFontScale('100'), 100);
  assert.equal(normalizeFontScale(125), 125);
  assert.equal(normalizeFontScale(103), 105, '按 5% 步进');
  assert.equal(normalizeFontScale(1), 80, '低于下限夹回 80');
  assert.equal(normalizeFontScale(999), 150, '高于上限夹回 150');
});

test('设置页 HTML：滑杆 + 缩小 / 放大按钮 + 实时百分比 + 三档预览；上下限按钮禁用', () => {
  const html = fontScaleSettingsHtml(125);
  assert.match(html, /data-settings-page="font"/);
  assert.match(html, /id="fontScaleRange"[^>]*type="range"[^>]*min="80"[^>]*max="150"[^>]*step="5"[^>]*value="125"[^>]*data-setting="font"/);
  assert.match(html, /data-action="font-scale-step" data-step="-5"[^>]*aria-label="缩小字号"/);
  assert.match(html, /data-action="font-scale-step" data-step="5"[^>]*aria-label="放大字号"/);
  assert.match(html, /id="fontScaleValue"[^>]*for="fontScaleRange"[^>]*>125%<\/output>/);
  assert.match(html, /class="font-scale-preview"/);
  assert.match(html, /六档字号一起按同一比例变化，彼此的大小关系保持不变/);
  assert.match(html, /只改本机显示，不写关卡数据/);
  const atMin = fontScaleSettingsHtml(80);
  assert.match(atMin, /data-step="-5"[^>]*aria-label="缩小字号"[^>]*disabled/);
  assert.doesNotMatch(atMin, /data-step="5"[^>]*disabled/);
  const atMax = fontScaleSettingsHtml(150);
  assert.match(atMax, /data-step="5"[^>]*aria-label="放大字号"[^>]*disabled/);
  assert.doesNotMatch(atMax, /data-step="-5"[^>]*disabled/);
  assert.match(SETTINGSPAGE, /fontScaleSettingsHtml/);
});

test('字号缩放：--fs-scale 是唯一倍率（默认 1），六档统一由它推导；界面字号 CSS 存在', () => {
  assert.match(CSS, /--fs-scale: 1;/);
  for (const [key, base] of Object.entries({ xs: 11.5, sm: 12.5, md: 13.5, lg: 15, xl: 18, xxl: 22 })) {
    assert.match(CSS, new RegExp(`--fs-${key}: calc\\(${base}px \\* var\\(--fs-scale\\)\\);`));
  }
  for (const cls of ['font-scale-control', 'font-scale-slider', 'font-scale-range', 'font-scale-value', 'font-scale-preview']) {
    assert.match(CSS, new RegExp(`\\.${cls} \\{`), `缺少 .${cls}`);
  }
});

test('字号放大后的自适应：顶栏 / 视口条挤了才折行，左栏 / 右栏稍放宽，底栏折行高度写回 --foot-now', () => {
  assert.match(CSS, /\.topbar\.topbar-wrap \{[\s\S]*?grid-template-areas: "left right" "tabs tabs";/);
  assert.match(CSS, /\.topbar\.topbar-wrap \.mode-tabs \{ grid-area: tabs; justify-self: center; \}/);
  assert.match(CSS, /\.viewbar\.viewbar-wrap \{ flex-wrap: wrap;/);
  assert.match(CSS, /--rail: calc\(260px \+ \(var\(--fs-scale\) - 1\) \* 124px\);/);
  assert.match(CSS, /--side: calc\(320px \+ \(var\(--fs-scale\) - 1\) \* 140px\);/);
  assert.match(CSS, /\.issuebar \{\s*min-height: var\(--foot\); flex: 0 0 auto;[\s\S]{0,160}flex-wrap: wrap;/);
  assert.match(CSS, /bottom: var\(--foot-now, var\(--foot\)\)/);
  assert.match(CSS, /bottom: calc\(var\(--foot-now, var\(--foot\)\) \+ 24px \+ var\(--hints-lift, 0px\)\)/,
    '右下角快捷键说明跟着底栏实际高度和左下工具条高度上移');
  assert.match(RENDERER, /function syncTopbarFit\(\)/);
  assert.match(RENDERER, /bar\.classList\.add\('topbar-wrap'\)/);
  assert.match(RENDERER, /function syncViewbarFit\(\)/);
  assert.match(RENDERER, /bar\.classList\.add\('viewbar-wrap'\)/);
  assert.match(RENDERER, /new ResizeObserver\(syncFootNow\)\.observe\(issuebarEl\)/);
  assert.match(RENDERER, /style\.setProperty\('--foot-now', `\$\{Math\.round\(issuebarEl\.getBoundingClientRect\(\)\.height\)\}px`\)/);
  assert.match(RENDERER, /function setFontScaleCss\(percent\) \{[\s\S]*?syncTopbarFit\(\);[\s\S]*?syncViewbarFit\(\);[\s\S]*?view2d\.resize\('center'\);/);
  assert.match(RENDERER, /window\.addEventListener\('resize'[\s\S]{0,400}syncTopbarFit\(\);\s*syncViewbarFit\(\);/);
});

test('入口接线：设置菜单有「界面字号…」，preload 转给渲染层打开设置弹窗；命令面板也有', () => {
  assert.match(MAIN, /id: 'font-settings',\s+label: '界面字号…'/);
  assert.match(MAIN, /webContents\.send\('menu:font-scale'\)/);
  assert.match(PRELOAD, /\['menu:font-scale', null\]/);
  assert.match(RENDERER, /if \(channel === 'menu:font-scale'\) openFontSettings\(\);/);
  assert.match(PALETTE, /id: 'cmd-font-settings', run: 'font-settings', label: '界面字号…'/);
  assert.match(RENDERER, /case 'font-settings': openFontSettings\(\); break;/);
});

test('本机记忆：顶部先套上次的 --fs-scale（首帧就对），读写 lw.fontScale；记在 state 里', () => {
  assert.match(RENDERER, /localStorage\.getItem\('lw\.fontScale'\)/);
  assert.match(RENDERER, /const SAVED_FONT_SCALE = /);
  assert.match(RENDERER, /document\.documentElement\.style\.setProperty\('--fs-scale', String\(SAVED_FONT_SCALE \/ 100\)\)/);
  assert.ok(RENDERER.indexOf("getItem('lw.fontScale')") < RENDERER.indexOf('const state = {'), '字号读取应在 state 定义之前（首帧生效）');
  assert.match(RENDERER, /fontScale: SAVED_FONT_SCALE,/);
  assert.match(RENDERER, /localStorage\.setItem\('lw\.fontScale', String\(next\)\)/);
  assert.match(RENDERER, /function applyFontScale\(percent\) \{[\s\S]*?state\.fontScale = next;[\s\S]*?\}/);
  assert.doesNotMatch(RENDERER.slice(RENDERER.indexOf('function applyFontScale('), RENDERER.indexOf('function paintFontScaleDraft(')), /state\.dirty|snapshot\(|commitEdit\(/, '字号只改界面，不进撤销栈、不写关卡数据');
});

test('弹窗交互：拖动实时预览；取消 / Esc 回到已保存字号；应用才落盘；恢复默认只改草案', () => {
  assert.match(RENDERER, /function openFontSettings\(\) \{\s+const draft = \{ mode: 'font', value: state\.fontScale \};/);
  assert.match(RENDERER, /id: 'font-settings',\s+title: '界面字号'/);
  assert.match(RENDERER, /\{ choice: 'reset', label: '恢复默认 100%' \}/);
  assert.match(RENDERER, /\{ choice: 'cancel', label: '取消' \}/);
  assert.match(RENDERER, /\{ choice: 'apply', label: '应用', kind: 'primary' \}/);
  assert.match(RENDERER, /if \(choice === 'apply'\) applyFontScaleDraft\(\);/);
  assert.match(RENDERER, /else if \(choice === 'reset'\) \{\s+draft\.value = 100;\s+setFontScaleCss\(100\);/);
  assert.match(RENDERER, /onClose: \(\) => \{\s+if \(state\.settingsDraft !== draft\) return;\s+setFontScaleCss\(state\.fontScale\);/);
  assert.match(RENDERER, /if \(draft\.mode === 'font'\) \{\s+draft\.value = normalizeFontScale\(raw\);\s+setFontScaleCss\(draft\.value\);\s+paintFontScaleDraft\(draft\.value\);/);
  assert.match(RENDERER, /data-action="font-scale-step"[\s\S]{0,400}setSettingsValue\(draft, 'font', draft\.value \+ \(Number\(fontStep\.dataset\.step\) \|\| 0\)\)/);
  assert.match(RENDERER, /function applyFontScaleDraft\(\) \{[\s\S]*?const next = applyFontScale\(draft\.value\);[\s\S]*?state\.settingsDraft = null;/);
  assert.match(RENDERER, /function paintFontScaleDraft\(percent\) \{[\s\S]*?btn\.disabled = step < 0 \? value <= FONT_SCALE_MIN : value >= FONT_SCALE_MAX;/);
});

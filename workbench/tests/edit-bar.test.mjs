// 左下角「编辑操作条」（2026-12-17 用户要求）：把剔除 / 复制 / 镜像 X / 镜像 Y / 镜像复制 X / 阵列 / 删除
// 整合到一处，替换原来的「新建 / 复制 / 删除 / 吸附」；吸附开关搬到视图条，新建走左栏工具。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const INDEX = read('../src/renderer/index.html');
const MAIN = read('../src/renderer/main.js');
const CSS = read('../src/renderer/style.css');

function between(src, from, to) {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `找不到切片：${from} → ${to}`);
  return src.slice(a, b);
}

const VIEWBAR = between(INDEX, '<div class="viewbar"', '<div class="stage-host">');
const BAR = between(INDEX, '<div id="floatTools"', '<!-- 量尺读数卡');

test('index.html：左下角换成编辑操作条 —— 剔除 / 复制 / 镜像 X / 镜像 Y / 镜像复制 X / 阵列… / 删除', () => {
  for (const action of ['cut', 'duplicate', 'mirror-x', 'mirror-y', 'mirror-copy-x', 'array-tools', 'delete']) {
    assert.match(BAR, new RegExp(`data-action="${action}"`), `缺少按钮：${action}`);
  }
  assert.match(BAR, />剔除</);
  assert.match(BAR, />复制</);
  assert.match(BAR, />镜像 X</);
  assert.match(BAR, />镜像 Y</);
  assert.match(BAR, />镜像复制 X</);
  assert.match(BAR, />阵列…</);
  assert.match(BAR, />删除</);
});

test('index.html：原来的「新建 / 吸附」不再占左下角；吸附开关在视图条', () => {
  assert.doesNotMatch(BAR, /data-action="(add-shape|toggle-snap)"/);
  assert.doesNotMatch(BAR, /＋ 新建/);
  assert.doesNotMatch(BAR, /id="btnSnap"/);
  assert.doesNotMatch(BAR, />吸附/);
  assert.equal((VIEWBAR.match(/id="btnSnap"/g) || []).length, 1, '视图条上有唯一的吸附开关');
  assert.match(VIEWBAR, /id="btnSnap"[^>]*>吸附</);
});

test('main.js：操作条每个按钮都接上既有动作（剔除 = 武装 cut 工具，和左栏同一个入口）', () => {
  const handler = between(MAIN, '  // 编辑操作条（左下角', '\n  // 右栏\n');
  assert.match(handler, /if \(action === 'cut'\) \{ setTool\('cut'\); return; \}/);
  assert.match(handler, /if \(action === 'duplicate'\) duplicateSelection\(\)/);
  assert.match(handler, /if \(action === 'mirror-x'\) mirrorSelection\('x'\)/);
  assert.match(handler, /if \(action === 'mirror-y'\) mirrorSelection\('y'\)/);
  assert.match(handler, /if \(action === 'mirror-copy-x'\) mirrorSelectionCopy\('x'\)/);
  assert.match(handler, /if \(action === 'array-tools'\) openArrayDialog\(\)/);
  assert.match(handler, /if \(action === 'delete'\) deleteSelection\(\)/);
  assert.doesNotMatch(handler, /addNewShape|toggleSnap|toggle-snap/, '旧的新建 / 吸附按钮不再从这里走');
  assert.equal((handler.match(/addEventListener\('click'/g) || []).length, 1, '只注册一次，不重复绑定');
});

test('main.js：吸附开关搬到视图条后仍能点、能记住，并跟着画布 / 模型显示', () => {
  assert.match(MAIN, /\$\('btnSnap'\)\.addEventListener\('click', toggleSnap\)/);
  assert.match(MAIN, /snapBtn\.classList\.toggle\('hidden', !is2d \|\| !hasModel\)/, '2D 吸附只在 2D 出，3D 用自己三类吸附');
  assert.match(MAIN, /snapBtn\.textContent = state\.snap \? `吸附 \$\{snapCm\}cm` : '吸附关'/);
  assert.match(MAIN, /snapBtn\.classList\.toggle\('on', state\.snap\)/);
  assert.match(CSS, /#btnMeasure\.active,\s*#btnSnap\.on\s*\{/, '吸附开着要有和量尺一样的选中态');
  for (const id of ['btnSnap3d', 'tfSnapMoveOn', 'tfSnapRotateOn', 'tfSnapScaleOn']) {
    assert.match(INDEX, new RegExp(`id="${id}"`), `3D 吸附入口缺 ${id}`);
  }
  assert.match(MAIN, /\$\('tfSnapPop'\)\.addEventListener\('change', readSnap3dControls\)/);
  assert.match(MAIN, /syncGizmoSnapToView\(\);/);
});

test('main.js：没选中时复制 / 删除 / 镜像 / 阵列置灰；镜像只对构件工具有效（与右栏同一口径）', () => {
  assert.match(MAIN, /for \(const action of \['duplicate', 'delete'\]\) \{[\s\S]{0,160}btn\.disabled = !sel;/);
  assert.match(MAIN, /const mirrorable = Boolean\(sel\) && selectedToolIds\(\)\.length > 0;/);
  assert.match(MAIN, /for \(const action of \['mirror-x', 'mirror-y', 'mirror-copy-x', 'array-tools'\]\) \{[\s\S]{0,160}btn\.disabled = !mirrorable;/);
  assert.match(CSS, /\.float-tools \.ft:disabled \{ opacity: \.35; cursor: default; \}/);
});

test('main.js：剔除按钮亮起 = cut 工具已武装；量尺开着时操作条让位给读数卡', () => {
  assert.match(MAIN, /const armed = state\.tool === 'cut';/);
  assert.match(MAIN, /cutBtn\.classList\.toggle\('on', armed\)/);
  assert.match(MAIN, /cutBtn\.setAttribute\('aria-pressed', armed \? 'true' : 'false'\)/);
  assert.match(MAIN, /\$\('floatTools'\)\.classList\.toggle\('hidden', !isCanvas \|\| !state\.model \|\| state\.measure\.on\)/);
});

test('提示条抬到操作条上方：点完镜像 / 复制弹出的提示不盖住按钮', () => {
  const toast = between(CSS, '.toast {', '}');
  const bottom = Number((toast.match(/bottom:\s*(\d+)px/) || [])[1]);
  assert.ok(bottom >= 14 + 40 + 8, `toast bottom ${bottom}px 要高于左下操作条（14 + 40）`);
});

test('文案：帮助面板不再说「浮动工具里可开关吸附」', () => {
  assert.doesNotMatch(MAIN, /浮动工具里可开关吸附/);
  assert.match(MAIN, /视图条里可开关吸附/);
});

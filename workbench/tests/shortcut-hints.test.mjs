// 白盒画布右下角的只读操作说明：常态 / 选中 / 当前模式三种上下文，以及新增快捷键的覆盖检查。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  normalOperationGroups, shortcutHintModel, shortcutHintsHtml, HINTED_SELECTION_KEYS,
} from '../src/renderer/shortcut-hints.js';

const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

function allItems(model) {
  return (model.groups || []).flatMap((group) => group.items || []);
}

function allKeys(model) {
  return allItems(model).map((item) => item.keys);
}

function findItem(model, keys) {
  return allItems(model).find((item) => item.keys === keys);
}

test('常态 2D：列全当前真实的框选 / 编辑 / 视图操作', () => {
  const model = shortcutHintModel({ view: '2d' });
  assert.equal(model.kind, 'normal');
  assert.match(model.title, /2D 常用操作/);
  const keys = allKeys(model);
  for (const key of ['左键点选', '左键空白拖', 'Shift+左键点', '左键拖构件', '拖角 / 边',
    '拖旋转区', '拖坐标轴', '双击用户编组', '右键 / 中键拖', 'Shift+左键拖', '滚轮']) {
    assert.ok(keys.includes(key), `2D 常态缺「${key}」`);
  }
  assert.equal(findItem(model, '左键空白拖').text, '框选');
  assert.equal(findItem(model, '右键 / 中键拖').text, '平移');
  assert.match(findItem(model, '拖旋转区').text, /Shift.*15°/);
  assert.ok(!keys.includes('WASD'), '2D 不应列 3D 的 WASD');
  assert.deepEqual(normalOperationGroups('2d'), model.groups);
});

test('常态 3D：右键拖是转视角，不写成 2D 的框选', () => {
  const model = shortcutHintModel({ view: '3d' });
  assert.match(model.title, /3D 常用操作/);
  const keys = allKeys(model);
  for (const key of ['左键点选', 'Shift+左键点', '左键拖构件', 'Shift+左键拖构件',
    'W / E / R', '拖箭头 / 平面', '拖旋转圈', '拖两侧方块', '拖中心方块', '按住 X 拖动',
    '左键拖空白', '右键拖', '滚轮', '按住右键 + WASD', '按住右键 + Q / E', '按住右键滚轮']) {
    assert.ok(keys.includes(key), `3D 常态缺「${key}」`);
  }
  assert.equal(findItem(model, '拖两侧方块').text, '单侧缩放，对面固定（缩放模式）');
  assert.equal(findItem(model, '按住右键 + WASD').text, '水平移动镜头');
  assert.equal(findItem(model, '右键拖').text, '转视角');
  assert.equal(findItem(model, '左键拖空白').text, '平移');
  assert.ok(!allItems(model).some((item) => /框选/.test(item.text)), '3D 没有左键框选，不误导');
  assert.ok(!keys.includes('左键空白拖'));
});

test('选中对象：只列当前真可用的快捷键，H / G 随墙状态换词', () => {
  const wall = shortcutHintModel({
    view: '2d', selectionType: 'shape', canFocus: true, canDuplicate: true, canDelete: true,
    wallQuick: { hideable: true, railable: true, hidden: true, railed: true },
  });
  const keys = allKeys(wall);
  for (const key of ['F', 'Ctrl+D', 'Delete / Backspace', 'Esc', 'H', 'G']) {
    assert.ok(keys.includes(key), `墙段选中缺「${key}」`);
  }
  assert.equal(findItem(wall, 'H').text, '显示这一段墙');
  assert.equal(findItem(wall, 'G').text, '恢复为墙');
  assert.ok(!keys.includes('R'), '墙段不该出现路线键 R');

  const hidden = shortcutHintModel({
    view: '3d', selectionType: 'shape', wallQuick: { hideable: true, railable: false, hidden: false, railed: false },
  });
  assert.equal(findItem(hidden, 'H').text, '隐藏这一段墙');
  assert.ok(!allKeys(hidden).includes('G'), '不可换栏杆时不显示 G');

  const spawn = shortcutHintModel({
    view: '3d', selectionType: 'marker', canFocus: true, canDuplicate: false, canDelete: true,
  });
  assert.ok(!allKeys(spawn).includes('Ctrl+D'), '出生点不能复制，不显示 Ctrl+D');
  assert.ok(allKeys(spawn).includes('F'));
  assert.ok(allKeys(spawn).includes('Delete / Backspace'));
});

test('路线与编组：R / T / Shift+T / Tab 按对象出现', () => {
  const node = shortcutHintModel({
    view: '3d', selectionType: 'route-node', canFocus: true, canDelete: true,
  });
  assert.ok(allKeys(node).includes('R'));
  assert.ok(!allKeys(node).includes('T'));

  const edge = shortcutHintModel({
    view: '2d', selectionType: 'route-edge', canFocus: true, canDelete: true,
  });
  assert.ok(allKeys(edge).includes('T'));
  assert.ok(allKeys(edge).includes('Shift+T'));
  assert.ok(!allKeys(edge).includes('R'));

  const group = shortcutHintModel({
    view: '2d', selectionType: 'ugroup', canFocus: true, canDuplicate: true, canDelete: true,
    canEnterGroup: true,
  });
  assert.ok(allKeys(group).includes('Tab'));
  assert.ok(allKeys(group).includes('F'));
  assert.equal(group.groups.length, 1, '一个用户编组不是多选，不分两栏');
});

test('多选：分开写「对选中的全部」和「只对最后点选的一件」', () => {
  const model = shortcutHintModel({
    view: '3d', selectionType: 'shape', multi: true, selectedCount: 3,
    canFocus: true, canDuplicate: true, canDelete: true,
    wallQuick: { hideable: true, railable: false, hidden: false, railed: false },
  });
  assert.match(model.title, /已选 3 件/);
  const all = model.groups.find((group) => group.title === '对选中的全部');
  const last = model.groups.find((group) => group.title === '只对最后点选的一件');
  assert.ok(all, '有「对选中的全部」');
  assert.ok(last, '有「只对最后点选的一件」');
  const allKeys = all.items.map((item) => item.keys);
  const lastKeys = last.items.map((item) => item.keys);
  for (const key of ['Ctrl+D', 'Delete / Backspace', 'Esc']) assert.ok(allKeys.includes(key), `全选组缺 ${key}`);
  for (const key of ['F', 'H']) assert.ok(lastKeys.includes(key), `最后一件组缺 ${key}`);
  assert.ok(!allKeys.includes('F'), 'F 只作用于最后点选的一件，不能放在全选组');
  assert.ok(!lastKeys.includes('Ctrl+D'));
  assert.equal(findItem(model, 'F').text, '聚焦最后点选的一件');
});

test('关卡骨架：Ctrl+C / Ctrl+X 对选中的骨架件，Ctrl+V 有可粘贴内容才出现', () => {
  const selected = shortcutHintModel({
    view: '2d', skeleton: true, selectionType: 'shape',
    canDelete: true, canCopy: true, canPaste: true,
  });
  assert.ok(allKeys(selected).includes('Ctrl+C'));
  assert.ok(allKeys(selected).includes('Ctrl+X'));
  assert.ok(allKeys(selected).includes('Ctrl+V'));
  assert.equal(selected.groups.at(-1).title, '关卡骨架剪贴板');

  const empty = shortcutHintModel({ view: '2d', skeleton: true, selectionType: 'shape', canDelete: true });
  assert.ok(!allKeys(empty).includes('Ctrl+V'), '剪贴板空时不显示 Ctrl+V');
  const normal = shortcutHintModel({ view: '2d', skeleton: true, canPaste: true });
  assert.ok(normalOperationGroups('2d').every((group) => group.items.every((item) => item.keys !== 'Ctrl+V')));
  assert.ok(allKeys(normal).includes('Ctrl+V'));
});

test('当前模式优先：量尺 / 放置提示出现时，不抢成选中快捷键或常态', () => {
  const mode = shortcutHintModel({
    view: '2d', modeText: '量尺：点两点读距离 · Shift 临时关吸附 · Esc 清空',
    selectionType: 'route-edge', canFocus: true, canDelete: true,
  });
  assert.equal(mode.kind, 'mode');
  assert.equal(mode.title, '当前操作');
  assert.match(mode.text, /量尺/);
  assert.equal(mode.groups, undefined);
  const html = shortcutHintsHtml(mode);
  assert.match(html, /class="sh-mode"/);
  assert.doesNotMatch(html, /class="sh-item"/);
});

test('只读纯文字：不生成按钮 / 链接，不挡画布点击', () => {
  const html = shortcutHintsHtml(shortcutHintModel({ view: '3d' }));
  assert.match(html, /class="sh-head"/);
  assert.doesNotMatch(html, /<(?:button|a|input|select|textarea)\b/i);
  assert.doesNotMatch(html, /onclick=|onpointer|tabindex=/i);
  assert.match(CSS, /\.shortcut-hints \{[\s\S]{0,380}?pointer-events: none;/);
  assert.match(CSS, /width: min\(410px, calc\(100% - 48px\)\)/, '窄时收窄并换行');
  assert.match(CSS, /\.shortcut-hints \.sh-items \{ display: flex; flex-wrap: wrap;/);
});

test('接线：右下角换成 shortcutHints，旧图例入口彻底移除', () => {
  assert.match(HTML, /id="shortcutHints" class="shortcut-hints hidden"/);
  assert.doesNotMatch(HTML, /legendDock|legendPop|btnLegend|class="legend-dock/);
  assert.doesNotMatch(MAIN, /legendDock|legendPop|btnLegend|toggleLegend|legend-fab/);
  assert.doesNotMatch(CSS, /\.legend-dock|\.legend-fab|\.legend-pop/);
  assert.match(MAIN, /renderShortcutHints\(\);\n  syncViewbarFit\(\);/, 'renderViewbar 每次刷新右下角说明');
  assert.match(MAIN, /btn\.style\.top = .*?;\n  renderShortcutHints\(\);/, '点墙快捷条更新后也同步 H / G 说明');
  assert.match(MAIN, /if \(!q \|\| !tool \|\| \(!canHide && !canRail\)\) \{[\s\S]{0,240}?renderShortcutHints\(\);/,
    '清掉墙段快捷状态时同步移除 H / G');
  assert.match(MAIN, /shortcutHintInput\(\)[\s\S]{0,1800}?wallQuick: shortcutWallQuick\(\)/);
  const wallHint = MAIN.slice(MAIN.indexOf('function shortcutWallQuick()'), MAIN.indexOf('/** 交给纯文字模型的当前上下文'));
  assert.match(wallHint, /const hideable = wallKeysOf\(state\.doc, tool\)\.includes\(q\.key\);/,
    'H 的可隐藏判断要把工具对象交给 wallKeysOf，不能传 q.toolId 字符串');
  assert.match(wallHint, /const railable = railKeysOf\(state\.doc, tool\)\.includes\(q\.key\);/,
    'G 的可换栏杆判断同理');
  assert.doesNotMatch(wallHint, /wallKeysOf\(state\.doc, q\.toolId\)|railKeysOf\(state\.doc, q\.toolId\)/);
  assert.match(MAIN, /const lift = tools && !tools\.classList\.contains\('hidden'\) \? Math\.max\(0, tools\.offsetHeight\) \+ 8 : 0;/,
    '说明随左下工具条高度上移，避免叠压');
  assert.match(CSS, /bottom: calc\(var\(--foot-now, var\(--foot\)\) \+ 24px \+ var\(--hints-lift, 0px\)\);/);
  assert.match(MAIN, /state\.selection \.type === 'ugroup'|selection\.type === 'ugroup'/);
  assert.match(MAIN, /属性与快捷键提示/);
  assert.doesNotMatch(MAIN, /图例在右下角小按钮里/);
});

test('以后新增快捷键：键盘处理里的上下文键必须都进说明，说明里的键也必须真能执行', () => {
  const start = MAIN.indexOf("window.addEventListener('keydown', (event) => {");
  const end = MAIN.indexOf("window.addEventListener('resize'", start);
  assert.ok(start >= 0 && end > start, '找得到白盒主键盘处理');
  const block = MAIN.slice(start, end);
  const handled = new Set();
  for (const match of block.matchAll(/(?:event\.)?key\s*===\s*'([^']+)'/g)) handled.add(match[1]);
  for (const match of block.matchAll(/event\.code\s*===\s*'([^']+)'/g)) handled.add(match[1]);

  // 只有明确是应用级 / 视图入口 / 模式收尾的键才不归右下角选中快捷键清单管。
  const globalOnly = new Set([
    'k', 'e', 'F1', 'F2', 'F3', 'F4', 'F5', 'Enter', 'z', 'm', 'a', 's', 'y',
    '1', '2', '3', '~', '`', '·', '｀', 'Backquote',
  ]);
  const downKeysOf = (key) => ({
    F: ['f'], 'Ctrl+D': ['d'], 'Delete / Backspace': ['Delete', 'Backspace'], Esc: ['Escape'],
    H: ['h'], G: ['g'], Tab: ['Tab'], R: ['r'], T: ['t'], 'Shift+T': ['t'],
    'Ctrl+C': ['c'], 'Ctrl+X': ['x'], 'Ctrl+V': ['v'],
    'W / E / R': ['w', 'e', 'r'], '按住 X 拖动': ['x'],
  })[key] || [];

  const hintedDownKeys = new Set(HINTED_SELECTION_KEYS.flatMap(downKeysOf));
  assert.ok(HINTED_SELECTION_KEYS.every((key) => downKeysOf(key).length), '覆盖表里每个键都能对到主键盘处理里的键名');
  for (const downKey of hintedDownKeys) {
    assert.ok(handled.has(downKey), `说明里承诺了 ${downKey}，键盘处理里却没有`);
  }
  const missing = [...handled].filter((key) => !globalOnly.has(key) && !hintedDownKeys.has(key));
  assert.deepEqual(missing, [],
    '主键盘处理里新增了上下文快捷键，却没有补进 shortcut-hints.js 和沿用同一口径的说明；'
    + '如果它是应用级全局键，应在测试里明确归类到 globalOnly，而不是漏掉提示');

  // 选中态模型必须真的能产出覆盖表里的每一种键（不能只登记名字不显示）。
  const visible = new Set([
    ...allKeys(shortcutHintModel({ view: '2d', selectionType: 'shape', canFocus: true, canDuplicate: true,
      canDelete: true, canEnterGroup: true, canCopy: true, canPaste: true, skeleton: true,
      wallQuick: { hideable: true, railable: true, hidden: false, railed: false } })),
    ...allKeys(shortcutHintModel({ view: '2d', selectionType: 'route-node', canFocus: true, canDelete: true })),
    ...allKeys(shortcutHintModel({ view: '2d', selectionType: 'route-edge', canFocus: true, canDelete: true })),
    ...allKeys(shortcutHintModel({ view: '2d', selectionType: 'shape', multi: true, selectedCount: 2,
      canFocus: true, canCopy: true, canPaste: true, skeleton: true, canDelete: true })),
    ...allKeys(shortcutHintModel({ view: '3d', selectionType: 'shape', canFocus: true })),
  ]);
  for (const key of HINTED_SELECTION_KEYS) {
    assert.ok(visible.has(key), `覆盖表登记了 ${key}，但选中态模型从没产出它`);
  }
});

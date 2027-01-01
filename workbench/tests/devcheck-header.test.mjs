// 开发项检查（2026-12-23 三改）：去掉页头文字，只留吸顶页签
//（阶段查看 → 原型需求 → 内容投放 → 引导清单）；左侧快捷跳转导航由现有数据直接生成。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import { devCheckHtml } from '../src/renderer/panels.js';
import { addProtoNeed } from '../src/shared/prototypes.js';
import { STAGE_CHECKLIST } from '../src/shared/stagecheck.js';

const MAIN_SRC = fs.readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const PANELS_SRC = fs.readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const CSS_SRC = fs.readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

const TAB_ORDER = ['stages', 'prototypes', 'content', 'guides'];

function sampleDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'H1', name: '页签导航测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96, walkSpeed: 600, jumpZ: 420, gravity: -1960, maxStep: 45, maxSlopeDeg: 44 },
    areas: [
      { id: 'A1', name: '前院', kind: 'explore', aabb: [0, 10, 0, 10, 0, 4] },
      { id: 'A2', name: '后院', kind: 'explore', aabb: [20, 30, 0, 10, 0, 4] },
    ],
    scenes: [{ id: 'S1', name: '院落' }],
    flow: { nodes: [{ id: 'N1' }], edges: [{ from: 'N1', to: 'N1' }] },
    routes: [{ id: 'R-main', kind: 'main', areas: ['A1'], emotion: [] }],
    guides: [],
    birdseye: {
      shapes: [],
      tools: [],
      markers: [
        { id: 'M1', kind: 'spawn', areaId: 'A1', pos: [2, 2, 0] },
        { id: 'M2', kind: 'collect', areaId: 'A2', pos: [22, 2, 0], ref: '金叶子' },
      ],
    },
  };
}

const ctxOf = (doc, tab) => ({
  model: buildModel(doc),
  doc,
  devCheckCollapsed: [],
  devCheckTab: tab,
  guideFilters: { category: '', area: '', verdict: '', devStatus: '', q: '' },
  protoState: { copies: [] },
  stageCheck: { evidence: null, projectState: { items: {} } },
});

/** 左侧导航里每个 [data-action="devcheck-goto"] 的目标 id（含「回到顶部」）。 */
const gotoTargets = (html) => [...html.matchAll(/data-action="devcheck-goto" data-target="([^"]+)"/g)].map((m) => m[1]);
/** 页面里真实存在的 id（只查 id="..." 属性）。 */
const idsIn = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

test('四个子页不再有页头文字：没有大标题 / 统计 / 提示；只留四个页签', () => {
  const doc = sampleDoc();
  addProtoNeed(doc, { kind: 'basic', name: '一扇门' });
  for (const tab of TAB_ORDER) {
    const html = devCheckHtml(ctxOf(doc, tab));
    assert.match(html, new RegExp(`<div class="devcheck" data-dc-tab="${tab}">`), `${tab} 页壳`);
    assert.doesNotMatch(html, /<header class="dc-head"|class="dc-title"|class="dc-summary"/, `${tab}：页头文字已移除`);
    assert.doesNotMatch(html, /开发项检查 · /, `${tab}：不再显示「开发项检查 · …」`);
    const order = [...html.matchAll(/data-action="devcheck-tab" data-tab="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(order, TAB_ORDER, `${tab}: 页签顺序 阶段查看 → 原型需求 → 内容投放 → 引导清单`);
    assert.equal((html.match(/data-action="devcheck-tab"/g) || []).length, 4);
    assert.match(html, new RegExp(`class="dc-tab on"[^>]*aria-selected="true"\\s+data-action="devcheck-tab" data-tab="${tab}"`), `${tab} 高亮当前页签`);
  }
});

test('页签在正文之前，右侧操作按钮跟着所属子页：原型需求＝打开原型库；阶段查看＝重新读证据；内容投放＝没有', () => {
  const doc = sampleDoc();
  for (const tab of TAB_ORDER) {
    const html = devCheckHtml(ctxOf(doc, tab));
    const mainAt = html.indexOf('<div class="dc-main" id="dc-top">');
    const barAt = html.indexOf('<div class="dc-tabbar">');
    const tabsAt = html.indexOf('<div class="dc-tabs"');
    assert.ok(mainAt >= 0 && barAt > mainAt && tabsAt > barAt, `${tab}: 页签是正文区的第一块`);
  }
  const proto = devCheckHtml(ctxOf(doc, 'prototypes'));
  assert.match(proto, /<div class="dc-tabbar-actions"><button class="btn tiny" type="button" data-action="proto-open">打开原型库<\/button><\/div>/);
  assert.doesNotMatch(proto, /pc-summary/);
  const stages = devCheckHtml(ctxOf(doc, 'stages'));
  assert.match(stages, /<div class="dc-tabbar-actions"><button type="button" class="sc-goto" data-action="stage-refresh">重新读证据<\/button><\/div>/);
  const content = devCheckHtml(ctxOf(doc, 'content'));
  assert.doesNotMatch(content, /class="dc-tabbar-actions"/);
});

test('页签吸顶：顶部留白移到 .devcheck 上（滚动容器不带 top padding）；.dc-tabbar 是 sticky、有底色；跳转按吸顶条底边留位，窄窗收成 180px', () => {
  // 滚动容器的上内边距会成为 sticky 的贴顶边界：24px 留在 .check-host 上，吸顶页签永远离顶边 24px，
  // 正文会从那条缝里露出来。留白改放 .devcheck，首屏仍离顶 24px，滚动后页签贴住顶边。
  assert.match(CSS_SRC, /\.check-host \{\s*position: absolute; inset: 0; overflow: auto; padding: 0 32px 40px;/);
  assert.match(CSS_SRC, /\.devcheck \{\s*max-width: 1284px; margin: 0 auto;\s*padding-top: 24px;/);
  assert.match(CSS_SRC, /\.dc-tabbar \{\s*position: sticky; top: 0; z-index: 4;/);
  assert.match(CSS_SRC, /\.dc-tabbar \{[\s\S]{0,280}background: var\(--canvas-bg\);/);
  assert.match(MAIN_SRC, /host\.querySelector\('\.dc-tabbar'\)/, '跳转按吸顶条的实际底边留位');
  assert.match(MAIN_SRC, /Math\.max\(12, barBottom \+ 12\)/);
  assert.match(CSS_SRC, /@media \(max-width: 1200px\) \{\s*\.devcheck \{ grid-template-columns: 180px minmax\(0, 1fr\); column-gap: 16px; \}/);
});

test('默认子页是排序第一的阶段查看；载入关卡与兜底也都回到它', () => {
  assert.match(MAIN_SRC, /devCheck: \{[\s\S]{0,200}tab: 'stages'/);
  assert.match(MAIN_SRC, /state\.devCheck\.tab = 'stages';/);
  assert.match(MAIN_SRC, /\['content', 'prototypes', 'stages', 'guides'\]\.includes\(wanted\) \? wanted : 'stages'/);
  assert.match(PANELS_SRC, /ctx\.devCheckTab \|\| 'stages'/);
  const doc = sampleDoc();
  const html = devCheckHtml({ model: buildModel(doc), doc, devCheckCollapsed: [] });
  assert.match(html, /data-dc-tab="stages"/, '不传子页时落在阶段查看');
});

test('左侧快捷跳转：四个子页都有导航，位置在正文左边（dc-nav 在 dc-main 前）', () => {
  const doc = sampleDoc();
  for (const tab of TAB_ORDER) {
    const html = devCheckHtml(ctxOf(doc, tab));
    assert.match(html, /<aside class="dc-nav" aria-label="开发项检查快捷跳转">/, `${tab} 有左侧导航`);
    const navAt = html.indexOf('<aside class="dc-nav"');
    const mainAt = html.indexOf('<div class="dc-main" id="dc-top">');
    assert.ok(navAt >= 0 && mainAt > navAt, `${tab}: 导航在正文前`);
    assert.equal((html.match(/class="dc-nav"/g) || []).length, 1, `${tab} 只有一套导航`);
    const targets = gotoTargets(html);
    assert.ok(targets.includes('dc-top'), `${tab} 有回到顶部`);
    const ids = idsIn(html);
    for (const target of targets) assert.ok(ids.has(target), `${tab}: 导航目标 ${target} 在页面里存在`);
  }
});

test('内容投放导航：每个有内容的区域一个锚点 + 数量；添加怪物投放 / 机关投放也各有锚点', () => {
  const doc = sampleDoc();
  addProtoNeed(doc, { kind: 'basic', name: '一扇门' });
  const html = devCheckHtml(ctxOf(doc, 'content'));
  const targets = gotoTargets(html);
  for (const target of ['dc-top', 'dc-addbox', 'dc-area-0', 'dc-area-1', 'dc-mech-drop']) {
    assert.ok(targets.includes(target), `导航有 ${target}`);
  }
  assert.match(html, /data-action="devcheck-goto" data-target="dc-area-0"[\s\S]{0,220}data-target="dc-area-1"/);
  assert.match(html, /<section class="dc-area" id="dc-area-0"/);
  assert.match(html, /<section class="dc-area" id="dc-area-1"/);
  const labelOf = (target) => {
    const at = html.indexOf(`data-target="${target}"`);
    const seg = html.slice(at, at + 500);
    return (seg.match(/class="dc-nav-label">([^<]+)</) || [])[1];
  };
  assert.equal(labelOf('dc-area-0'), 'A1 前院');
  assert.equal(labelOf('dc-area-1'), 'A2 后院');
  assert.equal(labelOf('dc-mech-drop'), '机关投放（逐区）');
  const bare = devCheckHtml(ctxOf(sampleDoc(), 'content'));
  assert.ok(!gotoTargets(bare).includes('dc-mech-drop'));
  const emptyDoc = sampleDoc();
  emptyDoc.birdseye.markers = [];
  const empty = devCheckHtml(ctxOf(emptyDoc, 'content'));
  const emptyIds = idsIn(empty);
  for (const target of gotoTargets(empty)) assert.ok(emptyIds.has(target), `空内容页目标 ${target} 存在`);
  assert.ok(gotoTargets(empty).includes('dc-addbox'));
});

test('原型需求导航：基础机关 / 玩法机关 / 角色能力 三个分组锚点都在；数字与分组行数一致', () => {
  const doc = sampleDoc();
  addProtoNeed(doc, { kind: 'basic', name: '一扇门' });
  addProtoNeed(doc, { kind: 'gameplay', name: '联动玩法' });
  addProtoNeed(doc, { kind: 'ability', name: '冲刺' });
  const html = devCheckHtml(ctxOf(doc, 'prototypes'));
  const targets = gotoTargets(html);
  for (const target of ['dc-group-basic', 'dc-group-gameplay', 'dc-group-ability']) {
    assert.ok(targets.includes(target), `导航有 ${target}`);
    assert.ok(idsIn(html).has(target), `${target} 是真实分组 id`);
  }
  assert.match(html, /data-target="dc-group-basic"[\s\S]{0,260}<span class="dc-nav-count">1<\/span>/);
  assert.match(html, /<section class="pc-group" id="dc-group-basic" data-proto-group="basic">/);
  assert.match(html, /<section class="pc-group" id="dc-group-gameplay" data-proto-group="gameplay">/);
  assert.match(html, /<section class="pc-group" id="dc-group-ability" data-proto-group="ability">/);
});

test('阶段查看导航：18 组阶段全部可跳；目标 id 都在；不再附「引导清单」', () => {
  const doc = sampleDoc();
  const html = devCheckHtml(ctxOf(doc, 'stages'));
  const targets = gotoTargets(html);
  const ids = idsIn(html);
  assert.equal(STAGE_CHECKLIST.stages.length, 18);
  for (const stage of STAGE_CHECKLIST.stages) {
    const target = `sc-stage-${stage.id}`;
    assert.ok(targets.includes(target), `导航有 ${stage.name}`);
    assert.ok(ids.has(target), `${target} 在页面里`);
  }
  assert.match(html, /<section class="sc-stage" id="sc-stage-s12"/);
  assert.doesNotMatch(html, /sc-guide-box/, '引导清单已单独成页签，不再藏在阶段查看里');
  assert.match(html, /data-target="sc-stage-gate"[\s\S]{0,180}>开工五问</);
  assert.match(html, /data-target="sc-stage-s0"[\s\S]{0,180}>0 · 设计骨架</);
});

test('左侧导航是数据直出的（不用 AI）：同一份数据两次渲染完全一样，锚点来自阶段清单 / 区域 / 原型需求', () => {
  const doc = sampleDoc();
  addProtoNeed(doc, { kind: 'basic', name: '一扇门' });
  for (const tab of TAB_ORDER) {
    assert.equal(devCheckHtml(ctxOf(doc, tab)), devCheckHtml(ctxOf(doc, tab)), `${tab}: 同一份数据两次渲染一致`);
  }
  assert.match(PANELS_SRC, /STAGE_CHECKLIST\.stages\.map\(\(stage\) => \(\{[\s\S]{0,220}target: `sc-stage-\$\{stage\.id\}`/);
  assert.match(PANELS_SRC, /tree\.areas\.map\(\(area, index\) => \(\{ label: area\.name, target: `dc-area-\$\{index\}`/);
  assert.match(PANELS_SRC, /buildProtoCheckRows\(doc, 'basic'\)\.length/);
});

test('左侧导航显示当前位置：滚动时点亮 .is-current（aria-current），阅读线在吸顶页签下方', () => {
  assert.match(CSS_SRC, /\.dc-nav-link\.is-current \{ background: var\(--accent-soft\); font-weight: 600; box-shadow: inset 2px 0 0 var\(--accent\); \}/);
  assert.match(MAIN_SRC, /function syncDevCheckNavCurrent\(\) \{/);
  const sync = MAIN_SRC.slice(MAIN_SRC.indexOf('function syncDevCheckNavCurrent('), MAIN_SRC.indexOf('/** 点某个内容的「跳转」'));
  assert.match(sync, /\.dc-nav-link\[data-target\]/);
  assert.match(sync, /link\.classList\.toggle\('is-current', on\)/);
  assert.match(sync, /link\.setAttribute\('aria-current', 'location'\)/);
  assert.match(sync, /getBoundingClientRect\(\)\.top - hostRect\.top <= threshold/);
  assert.match(sync, /for \(const item of items\) \{\s*if \(item\.target\.getBoundingClientRect\(\)\.top - hostRect\.top <= threshold\) current = item\.link\.dataset\.target;/);
  // 渲染完就同步；滚动时跟着同步；点导航 / 回到顶部也同步。
  assert.match(MAIN_SRC, /host\.scrollTop = keep;\s*syncDevCheckNavCurrent\(\);\s*\}/);
  assert.match(MAIN_SRC, /state\.devCheck\.scroll = \$\('checkHost'\)\.scrollTop;\s+if \(Date\.now\(\) >= devCheckNavQuietUntil\) syncDevCheckNavCurrent\(\);/);
  // 点左侧导航后先点亮被点的那一项（程序滚动触发的 scroll 在 150ms 内不改它），用户再滚时照常跟随。
  assert.match(MAIN_SRC, /let devCheckNavQuietUntil = 0;/);
  assert.match(MAIN_SRC, /function paintDevCheckNavCurrent\(targetId\) \{/);
  assert.match(MAIN_SRC, /devCheckNavQuietUntil = Date\.now\(\) \+ 150;\s*paintDevCheckNavCurrent\(targetId\);/);
  assert.match(MAIN_SRC, /if \(targetId === 'dc-top'\) \{\s*host\.scrollTop = 0;\s*devCheckNavQuietUntil = Date\.now\(\) \+ 150;\s*syncDevCheckNavCurrent\(\);\s*return;\s*\}/);
});

test('接线与布局：点击委托到 jumpDevCheckSection（只滚 checkHost）；左侧导航 sticky + 窄窗收缩', () => {
  assert.match(MAIN_SRC, /function jumpDevCheckSection\(targetId\) \{/);
  assert.match(MAIN_SRC, /data-action="devcheck-goto"/);
  assert.match(MAIN_SRC, /jumpDevCheckSection\(navBtn\.dataset\.target \|\| ''\)/);
  const jump = MAIN_SRC.slice(MAIN_SRC.indexOf('function jumpDevCheckSection('), MAIN_SRC.indexOf('function syncDevCheckNavCurrent('));
  assert.match(jump, /const target = host\.querySelector\(`#\$\{safe\}`\)/);
  assert.match(jump, /host\.scrollTop = Math\.max\(0, top\);/);
  assert.match(jump, /const bar = host\.querySelector\('\.dc-tabbar'\);/);
  assert.match(jump, /const top = target\.getBoundingClientRect\(\)\.top - hostRect\.top \+ host\.scrollTop - Math\.max\(12, barBottom \+ 12\);/);
  assert.match(CSS_SRC, /\.devcheck \{\s*max-width: 1284px; margin: 0 auto;\s*padding-top: 24px;\s*display: grid; grid-template-columns: 220px minmax\(0, 1fr\); column-gap: 24px;/);
  assert.match(CSS_SRC, /\.dc-nav \{\s*position: sticky; top: 0; align-self: start;/);
  assert.match(CSS_SRC, /\.dc-nav-link \{/);
  assert.match(CSS_SRC, /\.devcheck-solo \{ display: block; max-width: 1040px; \}/);
  assert.match(CSS_SRC, /\.check-host \{[\s\S]{0,160}scrollbar-gutter: stable;/, '页签切换不因滚动条出现 / 消失而横向跳 5px');
});

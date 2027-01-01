// 2026-12-18：白盒左栏 = 上方「图层 / 楼层」（保持不变）+ 下方三个切页「场景 / 内容 / 体验」。
// 旧的上下两截（地形工具 / 遭遇 / 触发区 / 内容）改成切页：场景 = 地形工具 + 地形类型占位；
// 内容 = 内容标记 + 遭遇 + 触发区；体验 = 引导（目的分类 / 创建 / 筛选查看）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel, MARKER_KINDS } from '../src/shared/model.js';
import {
  terrainToolHtml, terrainContentHtml, railTabsHtml, RAIL_TABS, MARKER_KIND_LABEL,
} from '../src/renderer/panels.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const model = buildModel(doc);
const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const INDEX_SRC = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
const CSS_SRC = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

const ctx = (extra = {}) => ({
  model,
  tool: '',
  scope: 'A1 入口庭院 · 1F（z=0.0 m）',
  overlay: { state: 'off', on: false, floor: 1, layerRows: [] },
  toolWallHeight: 3,
  ...extra,
});

test('上方只剩图层 / 楼层（保持不变），不再挂工具 / 内容 / 旧说明句', () => {
  const upper = terrainToolHtml(ctx({ tool: 'corridor' }));
  assert.match(upper, /图层 \/ 楼层/);
  assert.match(upper, /data-action="ref-layer" data-layer="overview"/);
  assert.match(upper, /class="layer-row overview/);
  assert.doesNotMatch(upper, /层数由流程图区间说了算|点某一层，白盒楼层条和参考层一起切过去/, '旧说明句已移除');
  assert.doesNotMatch(upper, /data-action="tool-height"|正在放|terrain-scope/, '地形工具搬进场景切页');
  assert.doesNotMatch(upper, /data-tool="encounter"|data-tool="trigger-zone"|data-tool="marker:/);
  assert.doesNotMatch(upper, /种标记 · 点一下放/);
});

test('三个切页标签：场景 / 内容 / 体验，各带（1）/（2）/（3）快捷键提示', () => {
  assert.deepEqual(RAIL_TABS.map((tab) => tab.id), ['scene', 'content', 'exp']);
  assert.deepEqual(RAIL_TABS.map((tab) => tab.label), ['场景', '内容', '体验']);
  const bar = railTabsHtml(ctx());
  for (const tab of RAIL_TABS) {
    assert.match(bar, new RegExp(`data-railtab="${tab.id}"[^>]*>${tab.label}<span class="tab-key">（${tab.key}）</span>`), tab.label);
  }
  assert.match(railTabsHtml(ctx({ railTab: 'content' })), /class="rail-tab on"[^>]*data-railtab="content"/);
  assert.match(railTabsHtml(ctx({ railTab: 'exp' })), /class="rail-tab on"[^>]*data-railtab="exp"/);
  assert.equal(railTabsHtml({ model: null }), '', '没模型时不出切页标签');
});

test('场景切页：现有地形工具都在 + 新增「地形」类型（只占位、不接线）', () => {
  const html = terrainContentHtml(ctx({ tool: 'corridor', railTab: 'scene' }));
  for (const label of ['房间类型', '通道', '门窗', '装饰']) {
    assert.match(html, new RegExp(`>${label}`), label);
  }
  assert.match(html, /data-action="tool-height"/, '墙高输入留在场景切页');
  assert.match(html, /正在放：<b>通道<\/b>/);
  assert.match(html, /data-action="tool-cancel"/);
  // 3b-3b：「地形 → 生成地形」入口退役（自动补山已停）—— 场景切页不再有它，也没有「地形」组标题
  assert.doesNotMatch(html, /data-action="generate-terrain"/, '生成地形入口已退役');
  assert.doesNotMatch(html, />⛰ 生成地形</, '不再有生成地形按钮文字');
  assert.doesNotMatch(html, /terrain-gen-cat|>地形</, '「地形」分组标题一并删掉');
  assert.doesNotMatch(html, /water-cat/, '水域组已隐藏（只保留预览）');
  assert.doesNotMatch(html, /data-tool-stub="terrain"/, '旧置灰占位不再保留');
  assert.doesNotMatch(html, /data-tool="terrain"/, '不给真正的工具 id，避免点出未实现逻辑');
  assert.doesNotMatch(html, /data-tool="marker:/, '内容标记不在场景');
});

test('内容切页：13 种可放标记 + 触发事件 + 概念图；遭遇战入口已移除；体验切页：引导', () => {
  const content = terrainContentHtml(ctx({ railTab: 'content' }));
  assert.equal(MARKER_KINDS.length, 15);
  assert.equal((content.match(/data-tool="marker:/g) || []).length, MARKER_KINDS.length - 2, '概念图另选气泡，旧玩法机关入口已移除');
  assert.doesNotMatch(content, /data-tool="marker:challenge"/, '主列表里的玩法机关入口已移除');
  assert.match(content, /概念图/);
  assert.match(content, /还没有可引用的概念图/);
  assert.doesNotMatch(content, /data-tool="marker:concept"/);
  assert.match(content, /data-tool="marker:interact"[^>]*>[\s\S]*?<span>交互物<\/span>/);
  assert.match(content, /data-tool="marker:light"[^>]*>[\s\S]*?<span>光源<\/span>/);
  assert.doesNotMatch(content, /data-tool="encounter"/, '遭遇战入口已移除');
  assert.match(content, /data-tool="trigger-zone"[^>]*>[\s\S]*?<span>触发事件<\/span>/);
  assert.doesNotMatch(content, /data-tool="corridor"/, '地形工具在场景切页');

  const exp = terrainContentHtml(ctx({ railTab: 'exp' }));
  assert.doesNotMatch(exp, /流程节点|data-tool="wbnode"|data-action="wbnode-toggle"/, '流程节点已删除，体验切页只剩路线与引导');
  assert.match(exp, /引导/);
  assert.match(exp, /data-action="guide-new"/, '目的分类旁有 ＋ 可新建引导');
  assert.match(exp, /data-action="guide-filter"/, '可按目的分类筛选查看');
  assert.match(exp, /data-action="guide-cat-add"/, '可新增目的分类');
  assert.match(exp, /指路/, '出厂七类里至少有「指路」');
  assert.doesNotMatch(exp, /data-tool="marker:/);
  assert.doesNotMatch(exp, /data-tool="corridor"/);
  assert.equal(terrainContentHtml({ model: null }), '', '没模型时不出空壳');
});

test('改名：触发区 → 触发事件；敌人投放点不变；遭遇战入口已移除', () => {
  assert.equal(MARKER_KIND_LABEL.encounter, '敌人投放点');
  assert.equal('trigger' in MARKER_KIND_LABEL, false, '触发点标记已移除');
  const lower = terrainContentHtml(ctx({ railTab: 'content' }));
  assert.match(lower, /data-tool="marker:encounter"[^>]*title="放一个敌人投放点标记（在画布上点一下）"[^>]*>[\s\S]*?<span>敌人投放点<\/span>/);
  assert.doesNotMatch(lower, /data-tool="marker:trigger"/);
  assert.doesNotMatch(lower, /data-tool="encounter"/);
  assert.match(lower, /data-tool="trigger-zone"[^>]*title="点一下放一个触发事件：/);
  assert.match(lower, /<span>触发事件<\/span><\/button>/);
  // 武装态：标记名跟着变，独立入口不变
  assert.match(terrainContentHtml(ctx({ railTab: 'content', tool: 'marker:encounter' })), /正在放：<b>标记 · 敌人投放点<\/b>/);
  assert.match(terrainContentHtml(ctx({ railTab: 'content', tool: 'trigger-zone' })), /正在放：<b>触发事件<\/b>/);
});

test('内容顺序：敌人投放点在收集前；触发事件紧跟标注；水域归场景', () => {
  const content = terrainContentHtml(ctx({ railTab: 'content' }));
  const at = (needle) => content.indexOf(needle);
  assert.ok(at('data-tool="marker:encounter"') < at('data-tool="marker:collect"'));
  assert.ok(at('data-tool="marker:label"') < at('data-tool="trigger-zone"'));
  assert.ok(at('data-tool="trigger-zone"') < at('data-tool="marker:npc"'));
  assert.ok(at('data-tool="trigger-zone"') < at('data-tool="marker:cutscene"'));
  assert.ok(at('data-tool="marker:light"') < at('concept-cat'));
  assert.doesNotMatch(content, /data-tool="water:/, '水域不在内容切页');
  const scene = terrainContentHtml(ctx({ railTab: 'scene' }));
  assert.doesNotMatch(scene, /data-tool="water:/, '水域入口已隐藏（场景切页也没有）');
});

test('布局与接线：切页标签在白盒页签显示；主控把 railTab 传给面板；点击委托覆盖三块', () => {
  assert.match(INDEX_SRC, /id="railSplitter"[\s\S]*?id="railTabs"[\s\S]*?class="rail-scroll"/, '分隔条 → 三切页标签 → 滚动区');
  const scroll = INDEX_SRC.slice(INDEX_SRC.indexOf('class="rail-scroll"'), INDEX_SRC.indexOf('id="railFoot"'));
  assert.match(scroll, /id="figRail"[\s\S]*id="contentRail"[\s\S]*id="docTocRail"/);
  assert.match(CSS_SRC, /\.rail-tabs \{/);
  assert.match(CSS_SRC, /\.rail-tab\.on \{/);
  assert.match(MAIN_SRC, /terrainContentHtml, railTabsHtml, devCheckHtml/, 'main.js 导入切页标签与检查页渲染函数');
  assert.match(MAIN_SRC, /railTab: state\.railTab/, 'ctx 带上当前切页');
  assert.match(MAIN_SRC, /tabs\.innerHTML = railTabsHtml\(ctx\)/, 'renderToolRail 同时灌切页标签');
  assert.match(MAIN_SRC, /\$\('railTabs'\)\.classList\.toggle\('hidden', !canvasMode\)/, '切页标签只在白盒页签显示');
  assert.match(MAIN_SRC, /\$\('toolRail'\)\.addEventListener\('click', onRailClick\);\s*\n\s*\$\('railTabs'\)\.addEventListener\('click', onRailClick\);/, '上方 / 标签共用点击委托');
  assert.match(MAIN_SRC, /if \(action === 'rail-tab'\) setRailTab\(btn\.dataset\.railtab \|\| 'scene'\)/);
  assert.match(MAIN_SRC, /function setRailTab\(/);
  assert.match(MAIN_SRC, /\$\('contentRail'\)\.addEventListener\('change'/, '墙高 change 挂在切页内容区');
});

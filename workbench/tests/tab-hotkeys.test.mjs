// 顶栏四个页签各配一个功能键：内容设计 F1 / 流程图 F2 / 概括鸟瞰图 F3 / 白盒 F4，
// 页签名后面直接写「（F1）」这种提示。焦点在嵌入的 drawio 里时由桥把键转发回宿主。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  WORKSPACE_TABS, workspaceTabForKey, visibleWorkspaceTabs, workspaceTabVisible,
} from '../src/renderer/stages.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const noConcept = { ...doc, meta: { ...doc.meta, conceptPlanEnabled: false } };

const INDEX_SRC = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
const RENDERER = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const DRAWIOVIEW = readFileSync(new URL('../src/renderer/drawioview.js', import.meta.url), 'utf8');
const BRIDGE = readFileSync(new URL('../src/main/drawio-bridge.js', import.meta.url), 'utf8');
const STYLE = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

test('页签表：从左到右 F1~F5（末尾是开发项检查），跟页签顺序一致', () => {
  assert.deepEqual(WORKSPACE_TABS.map((tab) => tab.id), ['doc', 'flow', 'concept', 'whitebox', 'check']);
  assert.deepEqual(WORKSPACE_TABS.map((tab) => tab.key), ['F1', 'F2', 'F3', 'F4', 'F5']);
  assert.equal(WORKSPACE_TABS[4].label, '开发项检查');
});

test('功能键查表：大小写都认，别的键 / 空值返回 null', () => {
  assert.equal(workspaceTabForKey('F1').id, 'doc');
  assert.equal(workspaceTabForKey('f2').id, 'flow');
  assert.equal(workspaceTabForKey('F3').id, 'concept');
  assert.equal(workspaceTabForKey('F4').id, 'whitebox');
  assert.equal(workspaceTabForKey('F5').id, 'check');
  assert.equal(workspaceTabForKey('F6'), null);
  assert.equal(workspaceTabForKey('1'), null);
  assert.equal(workspaceTabForKey(''), null);
  assert.equal(workspaceTabForKey(null), null);
});

test('页签名后面写着功能键提示，五个按钮一一对应', () => {
  for (const tab of WORKSPACE_TABS) {
    const re = new RegExp(`data-mode="${tab.id}"[^>]*>${tab.label}<span class="tab-key">（${tab.key}）</span></button>`);
    assert.match(INDEX_SRC, re, `${tab.label} 后面写（${tab.key}）`);
  }
  assert.match(INDEX_SRC, /title="白盒（F4）/, '鼠标停上去的提示也带功能键');
  assert.match(INDEX_SRC, /title="开发项检查（F5）/, '开发项检查的提示也带功能键');
  assert.match(STYLE, /\.mode-tabs \.tab-key \{/, '提示是单独一档样式（小一号、淡一档）');
});

test('渲染层：F1~F5 切页签，跟顶栏显隐同一份判断', () => {
  const handler = RENDERER.slice(RENDERER.indexOf("window.addEventListener('keydown'"));
  assert.match(handler, /event\.key === 'F1'/, '认出 F1');
  assert.match(handler, /event\.key === 'F4'/, '认出 F4');
  assert.match(handler, /event\.key === 'F5'/, '认出 F5');
  assert.match(handler, /switchByFunctionKey\(event\.key\)/, '交给同一个入口');
  assert.match(handler, /event\.preventDefault\(\)/, '吃掉浏览器 / drawio 的 F1 默认行为');

  const fn = RENDERER.slice(RENDERER.indexOf('function switchByFunctionKey(key)'));
  assert.match(fn, /workspaceTabForKey\(key\)/, '按键查页签表');
  assert.match(fn, /workspaceTabVisible\(tab\.id, state\.doc\)/, '页签没显示就不响应（阶段 6 关掉时不认 F3）');
  assert.match(fn, /state\.modals\.length \|\| state\.palette\.open/, '弹窗 / 命令面板开着时不切');
  assert.match(fn, /setMode\(tab\.id\)/, '走既有页签切换');
});

test('帮助里写明功能键', () => {
  assert.match(RENDERER, /F1 \/ F2 \/ F3 \/ F4 \/ F5 切顶部 内容设计 \/ 流程图 \/ 概括鸟瞰图 \/ 白盒 \/ 开发项检查/);
});

test('桥：焦点在 drawio 里时把 F1~F5 转发给宿主；坐标流程图里的 1/2/3 也转发', () => {
  assert.match(BRIDGE, /function forwardTabKeys\(\)/, '桥里有一段转发');
  assert.match(BRIDGE, /key === 'F1' \|\| key === 'F2' \|\| key === 'F3' \|\| key === 'F4' \|\| key === 'F5'/, '认这五个功能键');
  assert.match(BRIDGE, /plain !== '1' && plain !== '2' && plain !== '3'/, '流程图里再认 1 / 2 / 3');
  assert.match(BRIDGE, /tag === 'INPUT' \|\| tag === 'TEXTAREA' \|\| tag === 'SELECT' \|\| target\.isContentEditable/, '输入框里不抢数字键');
  assert.match(BRIDGE, /post\(\{ lw: 'host:key', key: key \}\)/, '发给宿主');
  assert.match(BRIDGE, /installPageBackground\(\);\s*\n\s*forwardTabKeys\(\);/, '启动时装上，流程图 / 概括图都走这段');
  assert.match(DRAWIOVIEW, /data\.lw === 'host:key'/, '宿主侧收这条消息');
  assert.match(DRAWIOVIEW, /onHostKey\(String\(data\.key \|\| ''\)\)/);
  assert.match(RENDERER, /onHostKey: \(key\) => \{ switchByFunctionKey\(key\); \}/, '两个图页签都接同一条');
});

test('流程图页签：1 = 流程图 / 2 = 气泡图 / 3 = 分屏，上有切换按钮', () => {
  assert.match(RENDERER, /flowView: 'flow'/);
  assert.match(RENDERER, /function flowViewSwitchHtml\(\)/);
  assert.match(RENDERER, /item\('flow', '流程图', '1'\)\}\$\{item\('bubble', '气泡图', '2'\)\}\$\{item\('split', '分屏', '3'\)\}/);
  const fn = RENDERER.slice(RENDERER.indexOf('function switchByFunctionKey(key)'), RENDERER.indexOf('function setStage(no)'));
  assert.match(fn, /key === '1' \|\| key === '2' \|\| key === '3'/);
  assert.match(fn, /currentMode\(\) === 'flow'/);
  assert.match(fn, /setFlowView\(key === '1' \? 'flow' : key === '2' \? 'bubble' : 'split'\)/);
  const handler = RENDERER.slice(RENDERER.indexOf("window.addEventListener('keydown'"));
  assert.match(handler, /currentMode\(\) === 'flow'[\s\S]{0,200}switchByFunctionKey\(event\.key\)/, '全局 keydown 也把 1/2/3 交进来');
  assert.match(RENDERER, /data-action="flow-view" data-flow-view=/);
  assert.match(INDEX_SRC, /id="bubbleHost"/);
  assert.match(INDEX_SRC, /id="flowSplitHandle"/);
});

test('阶段 6 关掉：F3 不响应，白盒仍是 F4', () => {
  assert.deepEqual(visibleWorkspaceTabs(noConcept).map((tab) => tab.id), ['doc', 'flow', 'whitebox', 'check']);
  assert.equal(workspaceTabVisible(workspaceTabForKey('F3').id, noConcept), false);
  assert.equal(workspaceTabVisible(workspaceTabForKey('F4').id, noConcept), true, '功能键固定，不重新编号');
  assert.equal(workspaceTabVisible(workspaceTabForKey('F5').id, noConcept), true, '开发项检查不随概念图开关隐藏');
});

test('旧的 1~4 视图快捷键已移除；1 / 2 / 3 改切白盒左栏 场景 / 内容 / 体验', () => {
  const handler = RENDERER.slice(RENDERER.indexOf("window.addEventListener('keydown'"));
  assert.doesNotMatch(handler, /event\.key === '1'\)\s*setView\(/, '不再有 1 切 2D');
  assert.doesNotMatch(handler, /event\.key === '4'\)\s*setView\(/, '不再有 4 切内容设计');
  assert.match(handler, /RAIL_TAB_BY_KEY\[event\.key\]/);
  assert.match(handler, /setRailTab\(RAIL_TAB_BY_KEY\[event\.key\]\)/);
  const constLine = RENDERER.slice(RENDERER.indexOf('const RAIL_TAB_BY_KEY'), RENDERER.indexOf('function setRailTab'));
  assert.match(constLine, /'1': 'scene'/);
  assert.match(constLine, /'2': 'content'/);
  assert.match(constLine, /'3': 'exp'/);
  assert.match(RENDERER, /1 \/ 2 \/ 3 切白盒左栏 场景 \/ 内容 \/ 体验/);
});

// 流程图 2026-12-22 改版：气泡图数据、顺序号、嵌套、流程/通道二选一、深浅外观、备份入口。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ensureBubbleData, syncFlowBubbles, bubbleDepth, bubbleDescendants,
  flowOrdinals, bubbleMetaText, bubbleHeightText, bubbleBlobRadius, bubbleBlobPath,
} from '../src/renderer/bubbleview.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/renderer/main.js');
const DRAWIOVIEW = read('../src/renderer/drawioview.js');
const BRIDGE = read('../src/main/drawio-bridge.js');
const CSS = read('../src/renderer/style.css');
const PRELOAD = read('../src/main/preload.js');
const MAINPROC = read('../src/main/main.js');

function sampleDoc() {
  return {
    meta: { levelId: 'T', version: 1 },
    areas: [{ id: 'A1', name: '庭院', aabb: [0, 20, 0, 20, 0, 8] }],
    flow: {
      layout: 'order',
      nodes: [
        { id: 'N0', label: '开始', role: 'start' },
        { id: 'N1', label: '进入庭院', seconds: 30, intensity: 2, accessKind: 'x' },
        { id: 'N2', label: '跳台教学', seconds: 45, intensity: 1, areaId: 'A1' },
        { id: 'N3', label: '离开', role: 'end' },
      ],
      edges: [{ from: 'N0', to: 'N1', route: 'main', direction: 'one-way' }],
    },
  };
}

test('气泡数据：每个流程节点（含开始、结束）都有同名外层气泡；改名跟着走', () => {
  const doc = sampleDoc();
  const b = syncFlowBubbles(doc);
  assert.equal(b.nodes.length, 4);
  assert.deepEqual(b.nodes.map((n) => n.label), ['开始', '进入庭院', '跳台教学', '离开']);
  assert.deepEqual(b.nodes.map((n) => n.flowId), ['N0', 'N1', 'N2', 'N3']);
  assert.ok(b.nodes.every((n) => n.parentId === ''));
  doc.flow.nodes[1].label = '踏入庭院';
  syncFlowBubbles(doc);
  assert.equal(b.nodes.find((n) => n.flowId === 'N1').label, '踏入庭院');
  assert.equal(b.nodes.length, 4);
});

test('气泡数据：旧文件没有 bubble 也能补出来，重复同步不长新泡', () => {
  const doc = sampleDoc();
  assert.equal(doc.bubble, undefined);
  syncFlowBubbles(doc);
  syncFlowBubbles(doc);
  assert.equal(doc.bubble.nodes.length, 4);
  assert.ok(Array.isArray(doc.bubble.edges));
  const n = doc.bubble.nodes[0];
  assert.ok(n.x > 0 && n.y > 0 && n.r > 20);
  assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
});

test('嵌套：场景 → 区域 → 房间 三层；深度和子孙列表算得对', () => {
  const doc = sampleDoc();
  const b = syncFlowBubbles(doc);
  const root = b.nodes[0];
  b.nodes.push({ id: 'a1', label: '区域', parentId: root.id, x: 100, y: 100, r: 40 });
  b.nodes.push({ id: 'r1', label: '房间', parentId: 'a1', x: 110, y: 110, r: 25 });
  assert.equal(bubbleDepth(b, root.id), 0);
  assert.equal(bubbleDepth(b, 'a1'), 1);
  assert.equal(bubbleDepth(b, 'r1'), 2);
  assert.deepEqual(bubbleDescendants(b, root.id).sort(), ['a1', 'r1']);
  assert.equal(bubbleMetaText(doc, doc.flow.nodes[0]), '', '开始没有值就不写');
});

test('流程模式序号：开始；内容步按顺序 1、2…；结束', () => {
  const doc = sampleDoc();
  const ord = flowOrdinals(doc);
  assert.equal(ord.get('N0'), '开始');
  assert.equal(ord.get('N1'), '1');
  assert.equal(ord.get('N2'), '2');
  assert.equal(ord.get('N3'), '结束');
  // 交界（junction）只是流程图的段落边界圆：气泡图上不挂「交界」角标，也不占内容序号。
  doc.flow.nodes.splice(2, 0, { id: 'NJ', label: '三岔口', role: 'junction' });
  const ord2 = flowOrdinals(doc);
  assert.equal(ord2.has('NJ'), false, '交界节点不显示角标文字');
  assert.equal(ord2.get('N1'), '1');
  assert.equal(ord2.get('N2'), '2');
  assert.equal(ord2.get('N3'), '结束');
  const BUBBLE = read('../src/renderer/bubbleview.js');
  assert.doesNotMatch(BUBBLE, /map\.set\(String\(node\.id\), '交界'\)/, '气泡角标不显示「交界」');
});

test('气泡里的小字：时长 · 强度 · 高度，有旧值就带过来，没值不编', () => {
  const doc = sampleDoc();
  const n1 = doc.flow.nodes[1];
  assert.match(bubbleMetaText(doc, n1), /^30s · 强度2/);
  assert.doesNotMatch(bubbleMetaText(doc, n1), /高|z /);
  assert.equal(bubbleHeightText(doc, n1), '', '无高度也无区域 → 空');
  const n2 = doc.flow.nodes[2];
  assert.equal(bubbleHeightText(doc, n2), 'z 0~8m', '区域 aabb 的 z 范围当兜底');
  n1.heightMin = -2; n1.heightMax = 6;
  assert.match(bubbleMetaText(doc, n1), /高-2~6m/);
  n1.seconds = undefined; n1.intensity = undefined;
  assert.equal(bubbleMetaText(doc, n1), '高-2~6m');
  n1.seconds = 0; n1.intensity = 9;
  assert.equal(bubbleMetaText(doc, n1), '高-2~6m', '0 秒 / 越界强度不显示');
});

test('气泡图页面：两种模式、两种显示差异、数值输入与嵌套按钮都在', () => {
  assert.match(MAIN, /createBubbleView\(\$\('bubbleHost'\)/);
  assert.match(MAIN, /function flowSubView\(\)/);
  assert.match(MAIN, /function setFlowView\(next\)/);
  const src = read('../src/renderer/bubbleview.js');
  assert.match(src, /data-bubble-mode="channel"/);
  assert.match(src, /data-bubble-mode="flow"/);
  assert.match(src, /当前：\$\{modeLabel\}/);
  assert.match(src, /bubble-badge/);
  assert.match(src, /data-bubble-action="add-child"/);
  assert.match(src, /data-bubble-action="connect"/);
  assert.match(src, /data-bubble-action="delete-edge"/);
  assert.match(src, /data-bub-field="seconds"/);
  assert.match(src, /data-bub-field="intensity"/);
  assert.match(src, /data-bub-field="height"/);
  assert.match(CSS, /--bub-root-fill:/);
  assert.match(src, /Arrow|arrow-start|marker-start/);
  assert.match(src, /class="bubble-view mode-\$\{mode\}"/);
  assert.match(CSS, /\.bubble-view\.mode-flow /);
  assert.match(CSS, /\.bubble-view\.mode-channel /);
  assert.match(CSS, /--bub-main:/);
  assert.match(CSS, /html\[data-theme="light"\][\s\S]*?--bub-main:/);
  assert.match(CSS, /\.bubble-node\.selected \.bubble-shape/);
  assert.match(CSS, /\.bubble-badge/);
});

test('手绘气泡：不是正圆，是不规则闭合轮廓；同一气泡形状稳定、不同气泡不一样', () => {
  const a = { id: 'bub-a', flowId: 'N1', x: 100, y: 100, r: 66 };
  const b = { id: 'bub-b', flowId: 'N2', x: 300, y: 100, r: 66 };
  const path = bubbleBlobPath(a);
  assert.match(path, /^M.+(L.+)+Z$/);
  assert.doesNotMatch(path, /NaN|undefined/);
  const nums = path.match(/-?\d+(?:\.\d+)?/g).map(Number);
  const radii = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    radii.push(Math.hypot(nums[i] - a.x, nums[i + 1] - a.y));
  }
  assert.ok(Math.max(...radii) - Math.min(...radii) > a.r * 0.06, '轮廓要有可见的起伏，不是正圆');
  assert.ok(Math.min(...radii) > a.r * 0.7 && Math.max(...radii) < a.r * 1.35, '仍应是「圆」而不散开');
  assert.equal(bubbleBlobPath(a), path, '同一气泡每次渲染同一个形状');
  assert.notEqual(bubbleBlobPath(b), path, '不同气泡各有自己的手绘形状');
  assert.equal(bubbleBlobRadius(a, 0.4), bubbleBlobRadius(a, 0.4));
  assert.notEqual(bubbleBlobRadius(a, 0.4), bubbleBlobRadius(b, 0.4));
  const src = read('../src/renderer/bubbleview.js');
  assert.doesNotMatch(src, /<circle class="bubble-shape"/, '气泡轮廓不再用正圆');
  assert.match(src, /<path class="bubble-shape" d="\$\{blobD\}" \/>/);
  assert.match(src, /<path class="bubble-sketch"/);
  assert.match(src, /bubbleBlobRadius\(a, angle\)/);
  assert.match(CSS, /\.bubble-node \.bubble-sketch \{/);
});

test('深浅外观：drawio iframe 的 dark 参数跟工作台主题走；切换时保留 XML 重载', () => {
  assert.match(DRAWIOVIEW, /dark=\$\{theme === 'light' \? 0 : 1\}/);
  assert.match(DRAWIOVIEW, /viewApi\.setTheme = async function setTheme\(theme\)/);
  assert.match(DRAWIOVIEW, /viewApi\.requestXml\(1400\)/);
  assert.match(DRAWIOVIEW, /pendingModified/);
  assert.match(MAIN, /for \(const view of Object\.values\(drawioViews\)\) \{[\s\S]{0,120}view\.setTheme\(next\)/);
  assert.match(BRIDGE, /set-modified/);
  assert.match(BRIDGE, /dark=0/);
  assert.match(BRIDGE, /#F6F1E8/);
});

test('分屏：左流程图右气泡图、分隔条可拖、两侧联动与快捷键', () => {
  assert.match(MAIN, /flowSplitHandle/);
  assert.match(MAIN, /flowSplitDragging/);
  assert.match(MAIN, /flowSplitRatio = Math\.max\(0\.25, Math\.min\(0\.75/);
  assert.match(MAIN, /onSelectFlow: \(flowId\) =>/);
  assert.match(MAIN, /onFlowSelect: \(flowId\) =>/);
  assert.match(MAIN, /setSelectedFlow\(flowId\)/);
  assert.match(BRIDGE, /function reportFlowSelect\(\)/);
  assert.match(BRIDGE, /data\.lw === 'flow:select'/);
  assert.match(BRIDGE, /data\.lw === 'flow:set-label'/);
  assert.match(BRIDGE, /function selectFlowNodeFromHost\(flowId\)/);
  assert.match(DRAWIOVIEW, /selectFlow\(flowId\)/);
  assert.match(DRAWIOVIEW, /setFlowLabel\(flowId, label\)/);
});

test('保存不自动重出流程图；改气泡 / 改流程图后自动留备份（每关 5 份）', () => {
  const slice = MAIN.slice(MAIN.indexOf('function diagramChangeSet'), MAIN.indexOf('async function autoRegenerateViews'));
  assert.doesNotMatch(slice, /out\.push\(\{ view: 'flow' \}\)/);
  assert.match(MAIN, /backupFlowState\('气泡图修改前'\)/);
  assert.match(MAIN, /openFlowBackupList/);
  assert.match(MAIN, /previewFlowBackup/);
  assert.match(MAIN, /restoreFlowBackup/);
  assert.match(PRELOAD, /flowBackupList:/);
  assert.match(PRELOAD, /flowBackupRestore:/);
  assert.match(MAINPROC, /flow:backup-restore/);
  const backup = read('../../scripts/flow_backup.py');
  assert.match(backup, /KEEP = 5/);
  assert.match(backup, /def prune\(/);
  assert.match(backup, /恢复前/);
  assert.match(backup, /level\["bubble"\]/);
  assert.match(backup, /data-lw-version/);
});

test('点流程图一步亮气泡；删步骤会问子泡和通道去留', () => {
  assert.match(MAIN, /function cleanupRemovedFlowBubbles\(removedIds\)/);
  assert.match(MAIN, /保留为手加气泡/);
  assert.match(MAIN, /连子泡和通道一起删/);
  assert.match(MAIN, /cleanupRemovedFlowBubbles\(rep\.removedNodeIds \|\| \[\]\)/);
  assert.match(BRIDGE, /if \(noLayers\) reportFlowSelect\(\)/);
});

test('气泡图工具栏是真正可点的：空白平移不收走按钮 / 输入框的指针事件', () => {
  const src = read('../src/renderer/bubbleview.js');
  const start = src.indexOf('function pointerDown(ev)');
  const end = src.indexOf('let gesture = null;', start);
  const fn = src.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(fn, /!ev\.target\.closest\('\.bubble-svg'\)\) return;/, '只有 SVG 画布才进入画布手势');
  // 如果这条守卫丢了：pointerdown 在工具栏上 preventDefault，会吃掉 click —— 模式切不过去、连通道按钮没反应。
  assert.ok(fn.indexOf("closest('.bubble-svg')") < fn.indexOf("ev.preventDefault()"), '守卫必须在第一次 preventDefault 之前');
});

test('画布平移统一用右键：右键拖动画布，左键空白只取消选中，滚轮缩放不变', () => {
  const src = read('../src/renderer/bubbleview.js');
  const fn = src.slice(src.indexOf('function pointerDown(ev)'), src.indexOf('let gesture = null;'));
  assert.match(fn, /if \(ev\.button !== 0 && ev\.button !== 2\) return;/);
  assert.match(fn, /if \(ev\.button === 2\) \{/, '右键拖动进入平移');
  assert.match(fn, /svg\.classList\.add\('panning'\)/);
  assert.match(fn, /右键在画布任意处拖动都是平移画布，不碰气泡/);
  assert.match(fn, /左键点空白：不再拖动画布/);
  assert.match(src, /右键拖动画布 · 滚轮缩放/);
  assert.match(CSS, /\.bubble-svg\.panning \{ cursor: grabbing; \}/);
  assert.match(src, /host\.addEventListener\('contextmenu'/);
  assert.match(src, /function wheelHandler\(ev\)/);
});

test('气泡图里按 ~ 键在「通道 / 流程」之间切换（焦点留在输入框里也照切）', () => {
  assert.match(MAIN, /function toggleBubbleMode\(\)/);
  const toggle = MAIN.slice(MAIN.indexOf('function toggleBubbleMode()'), MAIN.indexOf('/** 气泡图视图：跟流程图共用'));
  assert.match(toggle, /currentMode\(\) !== 'flow' \|\| flowSubView\(\) === 'flow'/);
  assert.match(toggle, /view\.getMode\(\) === 'flow' \? 'channel' : 'flow'/);
  assert.match(toggle, /view\.setMode\(next\)/);
  const sw = MAIN.slice(MAIN.indexOf('function switchByFunctionKey(key)'), MAIN.indexOf('function setStage(no)'));
  assert.match(sw, /key === '~' \|\| key === '`'/);
  assert.match(sw, /return toggleBubbleMode\(\)/);
  const handler = MAIN.slice(MAIN.indexOf("window.addEventListener('keydown'"));
  assert.match(handler, /event\.key === '~' \|\| event\.key === '`' \|\| event\.code === 'Backquote'/, '全局 keydown 认 ~ / ` / Backquote');
  assert.match(handler, /switchByFunctionKey\('~'\)/);
  assert.match(BRIDGE, /rawKey === '~' \|\| rawKey === '`' \|\| event\.code === 'Backquote'/, '焦点在 drawio 里也转发 ~');
  assert.match(BRIDGE, /post\(\{ lw: 'host:key', key: '~' \}\)/);
  assert.match(MAIN, /气泡图里按（~）切 通道 \/ 流程/);
  assert.match(read('../src/renderer/bubbleview.js'), /（<kbd>~<\/kbd>）切换/);
  const tildeAt = handler.indexOf('// 气泡图里按 ~：');
  const typingAt = handler.lastIndexOf('if (typing) return;');
  assert.ok(tildeAt > 0 && typingAt > tildeAt, '~ 要排在 typing 拦截之前：改完关键词焦点还在输入框里也能切');
  assert.ok(MAIN.includes('<span class="ky">（${key}）</span>'), '流程图 / 气泡图 / 分屏的按钮快捷键带括号');
});

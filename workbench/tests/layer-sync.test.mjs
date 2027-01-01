// 图层选中态三处同步：逐区白盒（左栏「图层 / 楼层」+ 顶部楼层条）/ 概括鸟瞰图左栏 / drawio 自带「图层」窗口。
// 哪一处切层，另外两处都要跟着亮；这里锁接线（纯源码契约，不跑 DOM）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const VIEW_SRC = readFileSync(new URL('../src/renderer/drawioview.js', import.meta.url), 'utf8');

function slice(from, to) {
  const start = MAIN_SRC.indexOf(from);
  assert.ok(start >= 0, `找不到起点：${from}`);
  const end = MAIN_SRC.indexOf(to, start + from.length);
  assert.ok(end > start, `找不到终点：${to}`);
  return MAIN_SRC.slice(start, end);
}

test('白盒左栏点图层：概括图左栏 + drawio 图层窗口同步选中同一层', () => {
  const fn = slice('function setRefLayer(', 'function conceptEditorOnCurrentFigure(');
  assert.match(fn, /state\.model\.levels/, '层列表来自白盒楼层（流程图区间），不是概括图的层');
  assert.match(fn, /syncConceptToLayer\(''\)/, '点「总览」也同步');
  assert.match(fn, /syncConceptToLayer\(name\)/, '点某一层用同一份层名；概括图没有这层就只切白盒');
});

test('白盒顶部楼层条切层：概括图也跟着选中（全部 = 总览）', () => {
  const block = slice("$('levelFilter').addEventListener", "$('axisMode')");
  assert.match(block, /const index = Number\(btn\.dataset\.level\);/);
  assert.match(block, /setLevelFilter\(index\)/);
  assert.match(block, /syncConceptToLayer\(index < 0 \? '' : layerNameForFloor\(index\)\)/, '楼层 index 换成概念图的层名');
});

test('楼层 index → 概念图层名：先按楼层号找图里真实的层名，没有再退回 NF', () => {
  const fn = slice('function layerNameForFloor(', 'function syncConceptToLayer(');
  assert.match(fn, /floorOfLayerName\(layer\.name\) === no/, '按楼层号匹配（层名可能是 02F 之类）');
  assert.match(fn, /return hit \? hit\.name : `\$\{no\}F`;/, '图里没有就退回 NF');
  assert.match(fn, /drawioLayers\.layers/, '优先用编辑器实时图层');
  assert.match(fn, /state\.concept\.layers/, '编辑器没建就用已保存的概括图解析结果');
});

test('概括图左栏点层 / 加层：白盒楼层条 + 参考层一起切过去', () => {
  const block = slice("if (action === 'fig-layer')", "if (action === 'fig-layer-add')");
  assert.match(block, /figLayerLevel = state\.file \|\| '';/, '记下这次选层属于哪份关卡');
  assert.match(block, /syncWhiteboxToLayer\(''\)/, '点总览 → 白盒「全部」');
  assert.match(block, /syncWhiteboxToLayer\(want\)/, '点某层 → 白盒对应楼层');
  const add = slice("if (action === 'fig-layer-add')", "$('figureBar').addEventListener('click'");
  assert.match(add, /syncWhiteboxToLayer\(name\)/, '加层后如果白盒有这一层也切过去');
});

test('drawio 图层窗口：点总览 / 点某层 / 删层默认选上一层 / 层名重排都同步白盒', () => {
  const block = slice('onLayers: (data) => {', 'onError:');
  assert.match(block, /const overviewPicked = Boolean\(data && data\.overview\);/);
  assert.match(block, /const currentPicked = Boolean\(data && data\.currentChanged && data\.current\);/);
  assert.match(block, /focusPicked = true;/, '删掉选中的层后默认选中上一层');
  assert.match(block, /renamedNow = true;/, '删层 / 拖层级后层名按位置重排');
  assert.match(
    block,
    /syncWhiteboxToLayer\(overviewPicked \? '' : figLayerSel\)/,
    '窗口里的动作也要让白盒切层（总览 = 全部）',
  );
  assert.match(
    block,
    /conceptView\.setLayers\(\[figLayerSel\], figLayerSel\)/,
    '在图层窗口里点某一层 = 左栏点层：画布也只看这一层',
  );
});

test('概念图画布选中组件：白盒也跟着切到它所在层', () => {
  const block = slice('onComponentSelect: (data) => {', 'onLayers: (data) => {');
  assert.match(block, /figLayerSel = layer;/);
  assert.match(block, /figLayerPicked = true;/);
  assert.match(block, /syncWhiteboxToLayer\(layer\)/);
});

test('白盒先选的层：概括图编辑器没建 / 正在载入时先记 pending，等图层回报再应用', () => {
  const sync = slice('function syncConceptToLayer(', 'function applyPendingConceptLayer(');
  assert.match(sync, /figLayerPending = \{ name: want, level: figLayerLevel \}/, '编辑器没就绪就排队');
  assert.match(sync, /view\.setLayers\(want \? \[want\] : null, keep\)/, '编辑器在就直接只显示这一层');
  assert.match(sync, /conceptEditorOnCurrentFigure\(\)/, '只对当前关卡的概括图编辑器下手');
  assert.match(sync, /conceptLayerExists\(want\)/, '图里没有这一层就不硬套');

  const apply = slice('function applyPendingConceptLayer(', 'function syncWhiteboxToLayer(');
  assert.match(apply, /pending\.level !== \(state\.file \|\| ''\)/, '换了关卡就作废');
  assert.match(apply, /!list\.some\(\(layer\) => layer && layer\.name === want\)/, '层名已经不在图里');
  assert.match(apply, /figLayerPicked = false;/, '退回按可见性推');

  const load = slice('async function renderDrawio(', 'function stampDrawioVersion(');
  assert.match(load, /figLayerPending = \{ name:/, '重载同一份图时把选中层再应用一次');
  assert.match(load, /figLayerLevel === \(state\.file \|\| ''\)/, '同一关卡沿用，换关卡才清');
});

test('图还没载完时的图层回报不算数：否则载入过程中的当前层 / 空模型会盖掉选中的层', () => {
  assert.match(
    MAIN_SRC,
    /if \(!drawioViews\.kennedy \|\| !drawioViews\.kennedy\.isLoaded\(\)\) return;/,
    'load 之前的图层消息直接忽略',
  );
  assert.match(VIEW_SRC, /let loaded = false;/, '编辑器记「图灌进去了没有」');
  assert.match(VIEW_SRC, /isLoaded\(\) \{ return loaded; \}/, '宿主要能问');
  const load = VIEW_SRC.slice(VIEW_SRC.indexOf('load(xml, title, viewState = null)'), VIEW_SRC.indexOf('relayout()'));
  assert.match(load, /loaded = false;/, '重新灌图先作废');
  assert.match(VIEW_SRC, /if \(data\.event === 'load'\) \{[\s\S]{0,160}?loaded = true;/, 'load 事件之后才可信');
});

test('流程图编辑器（noLayers）的图层回报不参与概括图选中态', () => {
  const block = slice('onLayers: (data) => {', 'onError:');
  assert.match(
    block,
    /if \(mode !== 'kennedy'\) return;/,
    '流程图桥在 capture / hello 时会报一个空图层，不能拿它去 remap（会把选中层清成 null）',
  );
});

test('选中组件只切当前层，不把其它层藏掉（不冒充在图层窗口里点了层）', () => {
  const bridge = readFileSync(new URL('../src/main/drawio-bridge.js', import.meta.url), 'utf8');
  const fn = bridge.slice(
    bridge.indexOf('function reportComponentSelect()'),
    bridge.indexOf('function hookContent('),
  );
  assert.match(fn, /startLayersBusy\(\)/, '切默认父层包在 busy 里');
  assert.match(fn, /endLayersBusy\(\)/, '结束 busy');
  assert.match(fn, /g\.setDefaultParent\(layerCell\)/, '当前编辑层仍切过去');
  assert.doesNotMatch(fn, /lw: 'layers'/, '不额外发 layers 消息');
});

test('概括图切层 → 白盒：楼层条跟着切，白盒没这一层就不动', () => {
  const fn = slice('function syncWhiteboxToLayer(', '\n}\n');
  assert.doesNotMatch(fn, /overlaySource/, '参考层只跟楼层条，不再有来源切换');
  assert.match(fn, /setLevelFilter\(-1\)/, '总览 = 白盒「全部」');
  assert.match(fn, /state\.model\.levels\[floor - 1\]/, '白盒没有这一层就不切');
  assert.match(fn, /setLevelFilter\(floor - 1\)/);
  assert.match(fn, /floorOfLayerName\(want\)/, '层名反解楼层号');
});

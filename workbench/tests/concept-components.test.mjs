// 概念图「添加区域」+ 高度区间 / 图层 + 选中长宽标注 + 图层窗口总览：左栏 HTML、渲染层接线、桥的行为契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const panels = require('../src/renderer/panels.js');
const flowMeta = require('../src/shared/flow-meta.js');

const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const MAIN_IPC_SRC = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
const BRIDGE_SRC = readFileSync(new URL('../src/main/drawio-bridge.js', import.meta.url), 'utf8');
const VIEW_SRC = readFileSync(new URL('../src/renderer/drawioview.js', import.meta.url), 'utf8');
const BANDS_SRC = readFileSync(new URL('../src/shared/flow-bands.js', import.meta.url), 'utf8');

const CONCEPT = {
  view: 'concept', label: '概括鸟瞰图', drawioPath: 'D:/p/design/L01_概括图.drawio',
  hasDrawio: true, hasSvg: true, drawioMtime: 1, svgMtime: 1,
};

const FLOW_NODES = [
  { id: 'N0', label: '关卡开始', role: 'start', interval: [0, 8], layer: '1F' },
  { id: 'N4', label: '东侧城墙', role: '', interval: [0, 8], layer: '1F', heightMin: 0, heightMax: 8 },
  { id: 'N5', label: '侧翼清剿', role: '', interval: [8, 16], layer: '2F' },
  { id: 'N90', label: '关卡结束', role: 'end', interval: [8, 16], layer: '2F' },
];

test('概念图左栏：添加区域列出所有流程图节点（含始末），不显示 N 编号，显示区间 / 默认高度 / 图层', () => {
  const html = panels.figureToolHtml({
    figView: CONCEPT,
    layers: { layers: [{ id: '1', name: '1F', visible: true }], current: '1F' },
    layerSel: '',
    flowNodes: FLOW_NODES,
    flowAreaId: 'N4',
  });
  assert.match(html, /添加区域/);
  assert.match(html, /data-action="fig-add-area"/);
  assert.match(html, /data-concept-flow/);
  assert.match(html, /<option value="N4" selected>东侧城墙<\/option>/);
  assert.doesNotMatch(html, /东侧城墙　N4/, '下拉文字不显示 N 编号');
  assert.match(html, /<option value="N0"/, '进入关卡节点也在列表里');
  assert.match(html, /关卡开始<\/option>/);
  assert.match(html, /<option value="N90"/, '离开关卡节点也在列表里');
  assert.match(html, /东侧城墙 A1 \/ A2…/, '名称预览');
  assert.match(html, /区间 0~8 m · 1F/, '区间 / 图层');
  assert.match(html, /data-area-height[^>]*value="0"/, '默认取区间下限');
  assert.match(html, /＋ 创建矩形（进 1F）/);
  assert.match(html, /添加区域（概括鸟瞰图组件）/, '说清楚建的是概括鸟瞰图组件，不是 level.json 的 areas[]');
});

test('概念图左栏：流程图一个节点都没有时给提示，不画一个空下拉', () => {
  const html = panels.figureToolHtml({
    figView: CONCEPT,
    layers: { layers: [], current: '' },
    flowNodes: [],
  });
  assert.match(html, /流程图里还没有节点/);
  assert.doesNotMatch(html, /data-action="fig-add-area"/);
});

test('概念图左栏：节点没有高度区间时禁用创建，并提示先填区间 / 区域 Z', () => {
  const html = panels.figureToolHtml({
    figView: CONCEPT,
    layers: { layers: [], current: '' },
    flowNodes: [{ id: 'N4', label: '东侧城墙', role: '', interval: null, layer: '' }],
    flowAreaId: 'N4',
  });
  assert.match(html, /没有高度区间/);
  assert.match(html, /data-action="fig-add-area"[^>]*disabled/);
  assert.doesNotMatch(html, /data-area-height/);
});

test('流程图两张快捷卡片都有高度区间（下限 / 上限，米）', () => {
  const html = panels.figureToolHtml({
    figView: {
      view: 'flow', label: '流程图', drawioPath: 'D:/p/design/L01_流程图.drawio',
      hasDrawio: true, drawioMtime: 1,
    },
    flowScenes: {
      loaded: true, error: '', draft: { startend: '', process: '' },
      heights: { startend: { min: '0', max: '8' }, process: { min: '', max: '' } },
      pick: { startend: '', process: '' }, newType: 'core',
      scenes: { sections: {}, entries: [] },
    },
  });
  assert.equal((html.match(/data-quick-hmin="startend"/g) || []).length, 1);
  assert.equal((html.match(/data-quick-hmax="startend"/g) || []).length, 1);
  assert.equal((html.match(/data-quick-hmin="process"/g) || []).length, 1);
  assert.equal((html.match(/data-quick-hmax="process"/g) || []).length, 1);
  assert.match(html, /data-quick-hmin="startend" value="0"/, '填过的下限重画后还在');
  assert.match(html, /data-quick-hmax="startend" value="8"/, '填过的上限重画后还在');
  assert.match(html, /高度 m<\/span>/);
  assert.match(html, />~<\/span>/);
});

test('渲染层接线：添加区域按节点区间 / 图层建组件；快捷卡片写区间', () => {
  assert.match(MAIN_SRC, /if \(action === 'fig-add-area'\)/);
  assert.match(MAIN_SRC, /selectedFlowAreaNode\(\)/);
  assert.match(MAIN_SRC, /if \(!Array\.isArray\(node\.interval\)\)/);
  assert.match(MAIN_SRC, /data-area-height/);
  assert.match(MAIN_SRC, /drawioView\.addComponent\(\{ flowId: node\.id, name: node\.label, height, layer: node\.layer \|\| '' \}\)/);
  assert.match(MAIN_SRC, /const nodeSet = concept \? flowNodeSet\(\) : null/);
  assert.match(MAIN_SRC, /flowNodes: nodeSet \? nodeSet\.nodes : \[\]/);
  assert.match(MAIN_SRC, /layerBands: nodeSet \? nodeSet\.bands : \[\]/);
  assert.match(MAIN_SRC, /flowAreaId: concept \? state\.flowAreaId : ''/);
  assert.match(MAIN_SRC, /heights: \{ startend: \{ min: '', max: '' \}, process: \{ min: '', max: '' \} \}/);
  assert.match(MAIN_SRC, /data-quick-hmin/);
  assert.match(MAIN_SRC, /data-quick-hmax/);
  assert.match(MAIN_SRC, /nodeMetaLine\(null, height\)/);
  assert.match(MAIN_SRC, /nodeMetaLine\(known, height\)/);
  assert.match(VIEW_SRC, /addComponent\(payload\)/);
  assert.match(VIEW_SRC, /lw: 'component:add'/);
  assert.match(VIEW_SRC, /data\.lw === 'component:added'/);
  assert.match(VIEW_SRC, /data\.lw === 'component:rename'/);
});

test('渲染层：区间解析 / 排序 → 1F/2F；实时节点合并；旧单值高度兜底', () => {
  assert.match(MAIN_SRC, /function resolveNodeInterval\(node, areaById\)/);
  assert.match(MAIN_SRC, /heightMin/);
  assert.match(MAIN_SRC, /heightMax/);
  assert.match(MAIN_SRC, /function decorateFlowNodes\(rawNodes\)/);
  // 排名 / 归层收口到 shared/flow-bands.js（楼层 = 流程图手填区间，别再在渲染层写第二份）
  assert.match(BANDS_SRC, /sort\(\(a, b\) => a\.min - b\.min \|\| a\.max - b\.max\)/, '先比最小值，再比最大值');
  assert.match(BANDS_SRC, /band\.layer = `\$\{index \+ 1\}F`/, '最低区间 → 1F');
  assert.match(MAIN_SRC, /bandsFromNodes\(nodes\)/, '回归渲染层用共享的带');
  assert.match(MAIN_SRC, /bandLayerForZ\(bands, node\.interval\[0\]\)/, '节点层 = 高度下限落在哪条带');
  assert.match(MAIN_SRC, /function mergeLiveFlowNodes\(\)/);
  assert.match(MAIN_SRC, /`cell:\$\{item\.cellId\}`/, '未保存节点用临时 id');
  assert.match(MAIN_SRC, /onFlowNodes/, '流程图实时节点回调');
  assert.match(MAIN_SRC, /state\.liveFlowNodes/);
  assert.match(MAIN_SRC, /applyFlowRemap/);
  assert.match(MAIN_SRC, /component:remap|remapComponents/);
  assert.match(VIEW_SRC, /data\.lw === 'flow:nodes'/);
  assert.match(VIEW_SRC, /remapComponents\(map\)/);
  assert.match(VIEW_SRC, /renameFlowCell\(cellId, name\)/);
});

test('桥：组件用 lwFlow / lwSeq / lwHeight 记住来源，编号接同节点的最大值', () => {
  assert.match(BRIDGE_SRC, /lwFlow=/);
  assert.match(BRIDGE_SRC, /lwSeq=/);
  assert.match(BRIDGE_SRC, /lwHeight=/);
  assert.match(BRIDGE_SRC, /function nextComponentSeq\(flowId\)/);
  assert.match(BRIDGE_SRC, /return max \+ 1/);
  assert.match(BRIDGE_SRC, /'lw-area:' \+ flowId \+ ':' \+ seq/);
  assert.match(BRIDGE_SRC, /componentValue\(name, seq, height, false, palette\)/);
  assert.match(BRIDGE_SRC, /function addComponent\(payload\)/);
  assert.match(BRIDGE_SRC, /lw: 'component:added'/);
  assert.match(BRIDGE_SRC, /lw: 'component:rename'/);
});

test('桥：高度区间归层；超出区间红字 + 按高度换层 + 报宿主', () => {
  assert.match(BRIDGE_SRC, /function componentHeightOf\(cell, node\)/);
  assert.match(BRIDGE_SRC, /function bandLayerForHeight\(height\)/);
  assert.match(BRIDGE_SRC, /function ensureLayerCell\(name\)/);
  assert.match(BRIDGE_SRC, /function moveCellToLayer\(cell, name\)/);
  assert.match(BRIDGE_SRC, /function detectComponentHeightChanges\(\)/);
  assert.match(BRIDGE_SRC, /高\s*(-?\d+(?:\.\d+)?)\s*(?:米|m)/, '双击第二行改高度');
  assert.match(BRIDGE_SRC, /<font color="#ff5d5d">/);
  assert.match(BRIDGE_SRC, /function reportWarnings\(\)/);
  assert.match(BRIDGE_SRC, /lw: 'component:warn'/);
  assert.match(BRIDGE_SRC, /data\.lw === 'component:remap'/, '概念图组件换绑');
  assert.match(MAIN_SRC, /function renderFigWarn\(\)/);
  assert.match(MAIN_SRC, /figWarn/);
  assert.match(MAIN_SRC, /左上方|左上角|区间/);
});

test('桥：组件名 / 高度跟着 flow 节点走，改名双向同步', () => {
  assert.match(BRIDGE_SRC, /function applySync\(sync\)/);
  assert.match(BRIDGE_SRC, /function syncComponentLabels\(\)/);
  assert.match(BRIDGE_SRC, /function syncFlowNodeLabels\(\)/);
  assert.match(BRIDGE_SRC, /node\.label \|\| flowId/, '组件名 = flow 节点名');
  assert.match(BRIDGE_SRC, /高' \+ shortNum\(h\) \+ '米/, '组件第二行带高度');
  assert.match(MAIN_SRC, /async function renameFlowNodeFromConcept\(info\)/);
  assert.match(MAIN_SRC, /onRename: \(data\) => \{ renameFlowNodeFromConcept\(data\); \}/);
  assert.match(MAIN_SRC, /syncEditorData\(\)/);
  assert.match(VIEW_SRC, /refreshSync\(payload\)/);
  assert.match(BRIDGE_SRC, /data\.lw === 'sync'/);
});

test('桥：图层窗口里补「总览」行，点它 = 全部层可见；选中层同步左栏', () => {
  assert.match(BRIDGE_SRC, /function addLayersOverviewRow\(win\)/);
  assert.match(BRIDGE_SRC, /function installLayersOverview\(win\)/);
  assert.match(BRIDGE_SRC, /if \(noLayers\) return win;/, '流程图编辑器不装总览行');
  assert.match(BRIDGE_SRC, /lw-overview-row/);
  assert.match(BRIDGE_SRC, /name\.textContent = '总览'/);
  assert.match(BRIDGE_SRC, /tag\.textContent = '全部层'/);
  assert.match(BRIDGE_SRC, /applyVisibility\(null, currentLayer\(\), true\)/);
  assert.match(BRIDGE_SRC, /message\.overview = true/);
  assert.match(MAIN_SRC, /if \(data && data\.overview\) \{ figLayerSel = ''; figLayerPicked = true; \}/, '左栏同步点亮总览');
  assert.match(BRIDGE_SRC, /MutationObserver/, '列表重建后总览行丢了要补回来');
  assert.match(BRIDGE_SRC, /__lwOverviewObserver/);
  assert.match(BRIDGE_SRC, /ensureLayersOverviewInstalled\(\)/, '窗口晚开出来也要补行');
  assert.match(BRIDGE_SRC, /restoreScrollSoon\(g, scrollLeft, scrollTop\)/, '切层显隐别把画布滚丢');
  assert.match(BRIDGE_SRC, /function hookCurrentLayer\(g\)/);
  assert.match(BRIDGE_SRC, /defaultParentChanged/);
  assert.match(BRIDGE_SRC, /report\('', null, null, false, true\)/);
  assert.match(BRIDGE_SRC, /message\.currentChanged = true/);
  assert.match(MAIN_SRC, /data\.currentChanged/, '左栏选中态跟图层窗口当前层');
});

test('桥：选中组件时长宽标注 + 区域 / 编号 / 高度标签，取消选中就消失；流程图不标', () => {
  assert.match(BRIDGE_SRC, /function measureSelection\(\)/);
  assert.match(BRIDGE_SRC, /if \(noLayers\) \{ removeOverlay\(\); stopMeasureTimer\(\); return; \}/, '流程图不显示长宽');
  assert.match(BRIDGE_SRC, /function drawMeasure\(/);
  assert.match(BRIDGE_SRC, /class', 'lw-measure/);
  assert.match(BRIDGE_SRC, /lw-measure-host/, '套一层 div，躲开 drawio 的 .geEditor>svg 离屏规则');
  assert.match(BRIDGE_SRC, /widthM\.toFixed\(1\) \+ ' m'/);
  assert.match(BRIDGE_SRC, /heightM\.toFixed\(1\) \+ ' m'/);
  assert.match(BRIDGE_SRC, /区间' \+ shortNum\(interval\[0\]\)/, '标签带区间');
  assert.match(BRIDGE_SRC, /g\.getSelectionCells\(\)/);
  assert.match(BRIDGE_SRC, /cells\.length !== 1/, '只标单个选中的组件');
  assert.match(BRIDGE_SRC, /removeOverlay\(\)/, '不选中 / 多选时撤掉');
  assert.match(BRIDGE_SRC, /isMarkerCell\(cell\)/, '标记与图例不标尺寸');
  assert.match(BRIDGE_SRC, /ownerSVGElement/, '用最外层 svg 的屏幕坐标（不是被缩放的 <g>）');
  assert.match(BRIDGE_SRC, /view\.addListener\(window\.mxEvent\.SCALE_AND_TRANSLATE, scheduleMeasure\)/, '缩放 / 平移后重标');
});

test('改名后编号不丢：没改名字只把组件的 A 编号归一；结构没变也同步一次', () => {
  assert.match(BRIDGE_SRC, /normalize = true;/, '只丢编号 / 空标签：本地归一');
  assert.match(BRIDGE_SRC, /if \(normalize\) syncComponentLabels\(\)/);
  assert.match(MAIN_SRC, /if \(name === node\.label\) \{/);
  assert.match(MAIN_SRC, /syncEditorData\(\);\s*return true;/, '名字没变也把两边归一');
  assert.match(MAIN_SRC, /结构没变也要同步一次/, 'flow 保存结构没变也刷概念图组件');
});

test('左栏图层标注高度区间；没有区间的层不硬编', () => {
  const html = panels.figureToolHtml({
    figView: CONCEPT,
    layers: {
      layers: [
        { id: '1', name: '1F', visible: true },
        { id: '2', name: '2F', visible: true },
        { id: '5', name: '5F', visible: true },
      ],
      current: '1F',
    },
    layerBands: [
      { min: 0, max: 8, layer: '1F' },
      { min: 0, max: 10, layer: '2F' },
    ],
    flowNodes: FLOW_NODES,
  });
  assert.match(html, /1F<\/span>\s*<span class="layer-tag band"[^>]*>0~8 m<\/span>/);
  assert.match(html, /2F<\/span>\s*<span class="layer-tag band"[^>]*>0~10 m<\/span>/);
  assert.doesNotMatch(html, /5F<\/span>\s*<span class="layer-tag band"/);
  assert.doesNotMatch(html, /楼层按 level.json 推导出/, '不拿 level.json 的楼层数冒充图层数');
});

test('图层窗口禁止拖拽改顺序：行 draggable=false，dragstart / drop 在捕获阶段拦掉', () => {
  assert.match(BRIDGE_SRC, /function lockLayerDrag\(win, list\)/);
  assert.match(BRIDGE_SRC, /row\.setAttribute\('draggable', 'false'\)/);
  assert.match(BRIDGE_SRC, /row\.draggable = false/);
  assert.match(BRIDGE_SRC, /list\.addEventListener\('dragstart', block, true\)/);
  assert.match(BRIDGE_SRC, /list\.addEventListener\('dragover', block, true\)/);
  assert.match(BRIDGE_SRC, /list\.addEventListener\('drop', block, true\)/);
  assert.match(BRIDGE_SRC, /lockLayerDrag\(win, list\)/);
});

test('组件按图层上色：填充 80%、深浅字对比、2px 文字阴影', () => {
  assert.match(BRIDGE_SRC, /var LAYER_PALETTE = \[/);
  assert.match(BRIDGE_SRC, /fill: '#1f4f7a'/);
  assert.match(BRIDGE_SRC, /fill: '#9bd8ae'/);
  assert.match(BRIDGE_SRC, /font: '#102014'/);
  assert.match(BRIDGE_SRC, /function layerPalette\(name\)/);
  assert.match(BRIDGE_SRC, /function applyComponentPalette\(cell, palette\)/);
  assert.match(BRIDGE_SRC, /\['fillOpacity', '80'\]/);
  assert.match(BRIDGE_SRC, /text-shadow:0 0 2px/);
  assert.match(BRIDGE_SRC, /textShadow=1/);
  assert.match(BRIDGE_SRC, /fillOpacity=80/);
});

test('保存后清掉 drawio modified，关窗不再误报未保存', () => {
  // drawio 的 save action 只有 URL 里没有 modified=0 / keepmodified=1 时才清 modified
  assert.doesNotMatch(VIEW_SRC, /modified=0/);
  assert.doesNotMatch(VIEW_SRC, /keepmodified=1/);
  assert.match(VIEW_SRC, /markSaved\(\)/);
  assert.match(VIEW_SRC, /lw: 'saved'/);
  assert.match(BRIDGE_SRC, /data\.lw === 'saved'/);
  assert.match(BRIDGE_SRC, /savedUi\.editor\.modified = false/);
  assert.match(MAIN_SRC, /drawioView\.markSaved\(\)/);
  assert.match(MAIN_SRC, /await reloadLevel\(\);\s*syncEditorData\(\);/);
});

test('老图自动 id 的流程节点稳定成 node-N，下拉不出现两份；实时重复按标签兜底', () => {
  assert.match(BRIDGE_SRC, /function stabilizeFlowNodeIds\(\)/);
  assert.match(BRIDGE_SRC, /cell\.setId\('node-' \+ target\)/);
  assert.match(BRIDGE_SRC, /syncFlowNodeLabels\(\);\s*stabilizeFlowNodeIds\(\)/);
  assert.match(MAIN_SRC, /const savedLabels = new Set/);
  assert.match(MAIN_SRC, /!savedLabels\.has\(String\(node\.label \|\| ''\)\.trim\(\)\)/);
  assert.match(MAIN_SRC, /const seen = new Set\(\)/);
  assert.match(MAIN_SRC, /node\.interval\.join\('~'\)/);
});

test('流程图第二行解析：区间 / 单值 / 空格容错；区域 Z 范围不算节点手填高度', () => {
  const { parseNodeMeta, firstLineOf } = flowMeta;
  assert.deepEqual(parseNodeMeta('城墙<br><font>高40~100m</font>'), { heightMin: 40, heightMax: 100 });
  assert.deepEqual(parseNodeMeta('关卡开始<br><font>高 0~8m</font>'), { heightMin: 0, heightMax: 8 }, '手写带空格也算');
  assert.deepEqual(parseNodeMeta('节点<br><font>高40 ~ 100 m</font>'), { heightMin: 40, heightMax: 100 });
  assert.deepEqual(parseNodeMeta('节点<br><font>125s · 强度2 · A2 · 高18m</font>'), { seconds: 125, intensity: 2, height: 18 });
  assert.deepEqual(parseNodeMeta('节点<br><font>z 4~16m</font>'), {}, 'z 0~8m 是区域 Z 范围，不是手填高度');
  assert.deepEqual(parseNodeMeta('节点<br><font>60s · 强度9</font>'), { seconds: 60 }, '坏 token 跳过');
  assert.deepEqual(parseNodeMeta('单行没有第二行'), {});
  assert.equal(firstLineOf('城墙<br><font>高40~100m</font>'), '城墙');
});

test('概念图区间兜底：从流程图 .drawio 读节点区间，跳过图例 / 注释 / 连线', () => {
  const xml = [
    '<mxfile><diagram><mxGraphModel><root>',
    '<mxCell id="0" /><mxCell id="1" parent="0" />',
    '<mxCell id="node-N0" vertex="1" parent="1" style="ellipse;whiteSpace=wrap;html=1;"',
    ' value="关卡开始&lt;br&gt;&lt;font&gt;高 0~8m&lt;/font&gt;" />',
    '<mxCell id="TCJgGlB2DLDo-1" vertex="1" parent="1" style="rounded=1;whiteSpace=wrap;html=1;"',
    ' value="城墙&lt;br&gt;&lt;font&gt;高40~100m&lt;/font&gt;" />',
    '<mxCell id="legend-note-0" vertex="1" parent="1" style="text;html=1;" value="图例：高度 = 区域 Z 范围" />',
    '<mxCell id="note-1" vertex="1" parent="1" value="备注&lt;br&gt;&lt;font&gt;高1~2m&lt;/font&gt;" />',
    '<mxCell id="edge-0" edge="1" parent="1" source="node-N0" target="TCJgGlB2DLDo-1" value="" />',
    '</root></mxGraphModel></diagram></mxfile>',
  ].join('');
  const nodes = flowMeta.flowNodesFromDrawio(xml);
  assert.deepEqual(
    nodes.map((node) => [node.savedId, node.label, node.heightMin, node.heightMax]),
    [
      ['N0', '关卡开始', 0, 8],
      ['', '城墙', 40, 100],
    ],
    '老图的自动 cell id 没有 savedId，靠 label 配；图例 / 备注 / 连线都不算节点',
  );
});

test('区间兜底与实时同步接线：level.json 没区间就读 .drawio；实时节点只推概括图', () => {
  assert.match(MAIN_SRC, /import \{ flowNodesFromDrawio \} from '\.\.\/shared\/flow-meta\.js'/);
  assert.match(MAIN_SRC, /flowFileNodes: null/);
  assert.match(MAIN_SRC, /function applyFlowFileMeta\(nodes\)/);
  assert.match(MAIN_SRC, /if \(hasRange\(node\)\) return node/, '已有区间一律不动：数据优先于派生图');
  assert.match(MAIN_SRC, /labelCount\.get\(label\) === 1 && candidates\.length === 1/, '老图自动 id 按唯一同名配');
  assert.match(MAIN_SRC, /function ensureFlowFileNodes\(\)/);
  assert.match(MAIN_SRC, /if \(concept\) ensureFlowFileNodes\(\)/, '概念图左栏一画就去补区间');
  assert.match(MAIN_SRC, /function syncConceptEditor\(\)/);
  assert.match(MAIN_SRC, /onFlowNodes: \(nodes\) => \{[\s\S]*?syncConceptEditor\(\);/);
  assert.match(BRIDGE_SRC, /\^高\\s\*\(\\d\+\(\?:\\\.\\d\+\)\?\)\\s\*~/, '桥也容忍 `高 0~8m`');
});

test('选中组件时左栏图层条跟着选中它所在的楼层', () => {
  assert.match(BRIDGE_SRC, /function reportComponentSelect\(\)/);
  assert.match(BRIDGE_SRC, /if \(noLayers \|\| state\.syncing \|\| state\.busy\) return;/, '流程图 / 同步中不报');
  assert.match(BRIDGE_SRC, /cells\.length === 1/, '只认单个选中');
  assert.match(BRIDGE_SRC, /if \(floorNo\(name\)\)/, '只认楼层图层（标记 / 图例不算）');
  assert.match(BRIDGE_SRC, /g\.setDefaultParent\(layerCell\)/, 'drawio 当前编辑层也切过去');
  assert.match(BRIDGE_SRC, /不去重：宿主可能刚被点了「总览」/, '点了总览之后同一层也要再报一次');
  assert.match(BRIDGE_SRC, /lw: 'component:select'/);
  assert.match(BRIDGE_SRC, /sel\.addListener\(changeEvent, function \(\) \{[\s\S]*?reportComponentSelect\(\);/, '选中监听里调它');
  assert.match(VIEW_SRC, /data\.lw === 'component:select'/);
  assert.match(VIEW_SRC, /onComponentSelect\(\{ layer:/);
  assert.match(MAIN_SRC, /onComponentSelect: \(data\) => \{/);
  assert.match(MAIN_SRC, /figLayerSel = layer;/, '左栏选中层跟着组件走');
});

test('图状态文案：内嵌编辑的图只报「level.json 比图新」，不再报未回写', () => {
  const html = panels.figureToolHtml({
    figView: { ...CONCEPT, hasDrawio: true, stale: true, pendingImport: true, editable: true },
    layers: { layers: [{ id: '1', name: '1F', visible: true }], current: '1F' },
    flowAreaId: 'N4',
    flowNodes: FLOW_NODES,
  });
  assert.match(html, /level\.json 比图新/);
  assert.doesNotMatch(html, /drawio 有改动没回写/, '保存即回写，不再提示未回写');
  const clean = panels.figureToolHtml({
    figView: { ...CONCEPT, hasDrawio: true, stale: false, pendingImport: false, editable: true },
    layers: { layers: [{ id: '1', name: '1F', visible: true }], current: '1F' },
    flowAreaId: 'N4',
    flowNodes: FLOW_NODES,
  });
  assert.match(clean, /与数据同步/);
});

test('图上没有区域框 / 标记时，保存说的是「只存 drawio」，不是「几何没变」', () => {
  const html = panels.figureToolHtml({
    figView: { ...CONCEPT, hasDrawio: true, editable: true },
    layers: { layers: [{ id: '1', name: '1F', visible: true }], current: '1F' },
    flowAreaId: 'N4',
    flowNodes: FLOW_NODES,
  });
  // import_plan 报 NO_IMPORTABLE，主进程把它当正常情况并给准确的话
  assert.match(MAIN_IPC_SRC, /NO_IMPORTABLE/);
  assert.match(MAIN_IPC_SRC, /skipped: nothing \|\| noObjects/);
  assert.match(MAIN_IPC_SRC, /这张图里没有区域框 \/ 标记，只存 drawio/);
});

test('概念图左栏不再显示这两段提示，流程图也不再挂长提示', () => {
  const conceptHtml = panels.figureToolHtml({
    figView: { ...CONCEPT, hasDrawio: true, editable: true },
    layers: { layers: [{ id: '1', name: '1F', visible: true }], current: '1F' },
    flowAreaId: 'N4',
    flowNodes: FLOW_NODES,
  });
  assert.doesNotMatch(conceptHtml, /这里建的是概念图组件/);
  assert.doesNotMatch(conceptHtml, /楼层用上面的图层条切/);
  assert.doesNotMatch(conceptHtml, /组件的位置 \/ 高度只存在这张图里/);
  const flowHtml = panels.figureToolHtml({
    figView: {
      view: 'flow', label: '流程图', drawioPath: 'D:/p/design/L01_流程图.drawio',
      hasDrawio: true, drawioMtime: 1, editable: true,
    },
    flowScenes: {
      loaded: true, error: '', draft: { startend: '', process: '' },
      heights: { startend: { min: '0', max: '8' }, process: { min: '', max: '' } },
      pick: { startend: '', process: '' }, newType: 'core',
      scenes: { sections: {}, entries: [] },
    },
  });
  assert.doesNotMatch(flowHtml, /保存走编辑器右上角/);
  assert.doesNotMatch(flowHtml, /快捷节点带「模板」表第二行/);
});

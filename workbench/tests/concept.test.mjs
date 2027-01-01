// 概念图：可编辑（内嵌完整 drawio）+ 楼层条（注入桥驱动 drawio 图层）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const panels = require('../src/renderer/panels.js');

const MAIN_SRC = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
const BRIDGE_SRC = readFileSync(new URL('../src/main/drawio-bridge.js', import.meta.url), 'utf8');
const VIEW_SRC = readFileSync(new URL('../src/renderer/drawioview.js', import.meta.url), 'utf8');

test('主进程：把桥注到 drawio 的 bootstrap.js 之前（要抢在 app.min.js 前挂住 EditorUi）', () => {
  assert.match(MAIN_SRC, /lw-bridge\.js/, '要伺服桥脚本');
  assert.match(MAIN_SRC, /<script src="lw-bridge\.js"><\/script>/, '要插进 index.html');
  assert.match(
    MAIN_SRC,
    /lw-bridge\.js"><\/script>\\n\\t<script src="js\/bootstrap\.js">/,
    '注入点要在 bootstrap.js 那一行之前（app.min.js 是它异步拉的）',
  );
});

test('桥：挂住 EditorUi / init 的赋值（drawio 在加载回调里立刻 App.main，定时器抢不到）', () => {
  assert.match(BRIDGE_SRC, /Object\.defineProperty\(window, 'EditorUi'/, '挂构造器赋值');
  assert.match(BRIDGE_SRC, /Object\.defineProperty\(proto, 'init'/, '挂 init 赋值');
  assert.match(BRIDGE_SRC, /captureSoon\(ui\)/, 'init 跑完抓实例');
  assert.match(BRIDGE_SRC, /bridge-late/, '抓不到要报给宿主');
});

test('桥：图层就是楼层（1F / 2F / 3F…），图上不再有一层叫「总览」', () => {
  assert.match(BRIDGE_SRC, /model\.setVisible\(cell, visible\)/);
  assert.match(BRIDGE_SRC, /setDefaultParent/);
  assert.match(BRIDGE_SRC, /new mxCell\(/, '新楼层用 mxCell 建');
  assert.match(BRIDGE_SRC, /var LEGACY_OVERVIEW = '总览'/, '旧的「总览」层只用来识别迁移');
  assert.match(BRIDGE_SRC, /model\.remove\(overview\)/, '旧「总览」层要删掉，不能留成一层');
  assert.match(BRIDGE_SRC, /addLayerCell\('1F', 0\)/, '没有 1F 就先建一个，内容并进去');
  assert.doesNotMatch(BRIDGE_SRC, /setValue\([^)]*'总览'\)/, '不再把哪一层改名成总览');
  assert.match(BRIDGE_SRC, /function normalizeLayers\(floors\)/);
  assert.match(BRIDGE_SRC, /layers:set/);
  // 名字：只有没名字的层补楼层名，用户起过的名字不动
  assert.match(BRIDGE_SRC, /if \(nameOf\(cell\)\) return;[\s\S]*?model\.setValue\(cell, maxNo \+ 'F'\)/);
  assert.doesNotMatch(BRIDGE_SRC, /name !== no \+ 'F'/, '不把用户起的层名改成 NF');
  // 顺序固定：1F 在最上（drawio 图层窗口从上到下 = 1F / 2F / 3F）
  assert.match(BRIDGE_SRC, /return floorNo\(nameOf\(b\)\) - floorNo\(nameOf\(a\)\)/);
  assert.match(BRIDGE_SRC, /addLayerCell\(name, 0\)/, '新楼层加在最底（窗口里排最后）');
  // 打开不能是空白
  assert.match(BRIDGE_SRC, /shownCells === 0 && totalCells > 0/);
});

test('内嵌编辑器：概念图用完整界面（有「查看→图层」），流程图保持紧凑界面', () => {
  assert.match(VIEW_SRC, /ui=\$\{encodeURIComponent\(ui\)\}/, 'ui 要可传');
  assert.match(VIEW_SRC, /lang=zh/);
  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(renderer, /view === 'concept' \? 'kennedy' : 'min'/);
  assert.match(renderer, /fig\.view === 'flow' \|\| fig\.view === 'concept'/, '概念图也走内嵌 drawio');
});

test('流程图不带图层：iframe 带 noLayers=1，桥把 drawio 的「图层」动作关掉', () => {
  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  // iframe：只有带图层的编辑器（概念图）才不加 noLayers
  assert.match(VIEW_SRC, /options\.layers !== false/);
  assert.match(VIEW_SRC, /allowLayers \? '' : '&noLayers=1'/);
  // 渲染层：图层只在概括鸟瞰图里开
  assert.match(renderer, /function figureHasLayers\(view\)/);
  assert.match(renderer, /layers: allowLayers/);
  assert.match(renderer, /ensureDrawioView\(ui, figureHasLayers\(fig\.view\)\)/);
  // 桥：流程图里点不出图层窗口、快捷键也失效
  assert.match(BRIDGE_SRC, /noLayers/);
  assert.match(BRIDGE_SRC, /actions\.get\('layers'\)/);
  assert.match(BRIDGE_SRC, /action\.funct = function \(\) \{\}/);
  assert.match(BRIDGE_SRC, /action\.enabled = false/);
  assert.match(BRIDGE_SRC, /if \(noLayers\) disableLayers\(ui\)/);
  assert.match(BRIDGE_SRC, /if \(noLayers\) return 'disabled'/);
  assert.match(BRIDGE_SRC, /hideLayersWindow/);
  // 菜单里的「图层」也去掉（最小界面在「绘图」菜单里），快捷键在捕获阶段挡掉
  assert.match(BRIDGE_SRC, /function installNoLayers\(\)/);
  assert.match(BRIDGE_SRC, /if \(noLayers\) installNoLayers\(\)/);
  assert.match(BRIDGE_SRC, /addMenuItems\.call\(this, menu, list, parent\)/);
  assert.match(BRIDGE_SRC, /list\.indexOf\('layers'\) >= 0/);
  assert.match(BRIDGE_SRC, /if \(item === 'layers'\) return null/);
  assert.match(BRIDGE_SRC, /event\.stopPropagation\(\)[\s\S]*\}, true\)/);
});

test('概念图左栏：「总览」是视图不是层；楼层从 1F 往下固定排；新层接在最后', () => {
  const html = panels.figureToolHtml({
    figView: {
      view: 'concept', label: '概括鸟瞰图', drawioPath: 'D:/p/design/L01_概括图.drawio',
      hasDrawio: true, hasSvg: true, drawioMtime: 1, svgMtime: 1,
    },
    // 故意乱序 + 带旧版总览层：左栏仍要按楼层号排，且不把「总览」列成一层
    layers: {
      layers: [
        { id: '1', name: '总览', visible: true },
        { id: 'lw-3', name: '3F', visible: true },
        { id: 'lw-1', name: '1F', visible: true },
        { id: 'lw-2', name: '2F', visible: true },
      ],
      current: '2F',
    },
    layerSel: '',
    floors: [{ name: '1F' }, { name: '2F' }],
  });
  assert.match(html, /图层 \/ 楼层/);
  assert.doesNotMatch(html, /全部叠加/, '不再单列「全部叠加」按钮');
  assert.equal((html.match(/data-layer=""/g) || []).length, 1, '「总览」只有一行');
  assert.equal((html.match(/data-layer="总览"/g) || []).length, 0, '「总览」不列成一层');
  assert.match(html, /data-action="fig-layer" data-layer=""/);
  assert.match(html, /class="layer-row overview on"/, '选中总览时「总览」亮');
  assert.doesNotMatch(html, /class="layer-row on"[^>]*data-layer="2F"/, '选中总览时楼层不亮（哪怕编辑器里当前层是 2F）');
  assert.match(html, /全部层/, '「总览」标成「全部层」，不冒充图层');
  const order = [...html.matchAll(/data-action="fig-layer" data-layer="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['', '1F', '2F', '3F'], '总览在最上，楼层 1F → 2F → 3F');
  assert.match(html, /data-action="fig-layer-add"[^>]*>＋ 新图层（4F）</, '按钮直接写下一层');
  for (const action of ['fig-save', 'fig-reload', 'fig-fit', 'fig-generate']) {
    assert.doesNotMatch(html, new RegExp(`data-action="${action}"`), `左栏不再放 ${action} 按钮`);
  }
  assert.doesNotMatch(html, /顺序固定 1F/);
});

test('概念图左栏：选中某一层时只有它亮，「总览」不亮（哪怕别的层也还可见）', () => {
  const html = panels.figureToolHtml({
    figView: {
      view: 'concept', label: '概括鸟瞰图', drawioPath: 'D:/p/design/L01_概括图.drawio',
      hasDrawio: true, drawioMtime: 1,
    },
    layers: {
      layers: [
        { id: 'lw-1', name: '1F', visible: true },
        { id: 'lw-2', name: '2F', visible: true },
        { id: 'lw-3', name: '3F', visible: true },
      ],
      current: '3F',
    },
    layerSel: '3F',
  });
  assert.match(html, /class="layer-row on"[^>]*data-layer="3F"/);
  assert.doesNotMatch(html, /class="layer-row overview on"/, '选中了某一层，「总览」就没有选中态');
  assert.doesNotMatch(html, /class="layer-row on"[^>]*data-layer="1F"/);
});

test('概念图左栏：只显示某一层时那一层亮；没选过时按可见性推', () => {
  const html = panels.figureToolHtml({
    figView: {
      view: 'concept', label: '概括鸟瞰图', drawioPath: 'D:/p/design/L01_概括图.drawio',
      hasDrawio: true, drawioMtime: 1,
    },
    layers: {
      layers: [{ id: 'lw-1', name: '1F', visible: true }, { id: 'lw-2', name: '2F', visible: false }],
      current: '1F',
    },
  });
  assert.match(html, /class="layer-row on"[^>]*data-layer="1F"/, '没传 layerSel 时退回当前层');
  assert.doesNotMatch(html, /class="layer-row overview on"/);
});

test('概念图左栏：选中总览但层被藏了眼睛还是 ○，选中态由 layerSel 决定', () => {
  const html = panels.figureToolHtml({
    figView: {
      view: 'concept', label: '概括鸟瞰图', drawioPath: 'D:/p/design/L01_概括图.drawio',
      hasDrawio: true, drawioMtime: 1,
    },
    layers: {
      layers: [{ id: 'lw-1', name: '1F', visible: false }, { id: 'lw-2', name: '2F', visible: true }],
      current: '2F',
    },
    layerSel: '',
  });
  assert.match(html, /class="layer-row overview on"/);
  assert.doesNotMatch(html, /class="layer-row on"[^>]*data-layer="2F"/);
});

test('新图层：名字不给用户起，接着 1F / 2F / 3F 往上加', () => {
  assert.equal(panels.nextLayerName([]), '1F', '一层都没有就从 1F 开始');
  assert.equal(panels.nextLayerName([{ name: '1F' }]), '2F');
  assert.equal(panels.nextLayerName([{ name: '2F' }, { name: '1F' }]), '3F', '跟顺序无关，按最大楼层');
  assert.equal(panels.nextLayerName([{ name: '1F' }, { name: '3F' }]), '4F', '不补空号');
  assert.equal(panels.nextLayerName([{ name: '总览' }]), '1F');
  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(renderer, /window\.prompt\(/, 'Electron 不支持 prompt');
  assert.doesNotMatch(renderer, /askText\(/, '加层不再弹输入框');
  const start = renderer.indexOf("if (action === 'fig-layer-add')");
  const end = renderer.indexOf("$('figureBar').addEventListener('click'");
  const branch = renderer.slice(start, end);
  assert.match(branch, /const name = nextLayerName\(list\);/);
  assert.match(branch, /figLayerSel = name;/);
  assert.match(branch, /drawioView\.addLayer\(name\)/);
  assert.match(branch, /toast\(`已加 \$\{name\}`\)/);
});

test('桥：在 drawio 的「图层」窗口里删层 / 拖层级后按位置重排层名，并回报宿主', () => {
  assert.match(BRIDGE_SRC, /function watchLayerModel\(\)/, '盯 drawio 的 model 变更（图层窗口的删 / 拖 / 加都走它）');
  assert.match(BRIDGE_SRC, /window\.mxEvent\.CHANGE/, '监听 mxEvent.CHANGE');
  assert.match(BRIDGE_SRC, /function onLayerChange\(\)/);
  assert.match(BRIDGE_SRC, /var structural = layerIds\(\) !== state\.layerIds/, '先判断是层数 / 顺序变了，还是只改了显隐');
  assert.match(BRIDGE_SRC, /structural \? renumberLayers\(\) : \[\]/, '只有结构变了才重排名字');
  assert.match(BRIDGE_SRC, /\(count - index\) \+ 'F'/, '名字 = 位置：窗口最上面 1F，往下 2F / 3F…');
  assert.match(BRIDGE_SRC, /model\.valueForCellChanged\(cell, want\)/, '改名字不建 undo（撤销删层 / 拖层会再触发一次重排）');
  assert.match(BRIDGE_SRC, /report\('', renames, removed\)/, '重排结果 + 被删层回报宿主');
  assert.match(BRIDGE_SRC, /message\.renamed = renames/, '名字映射带给左栏换选中层');
  assert.match(BRIDGE_SRC, /message\.removed = removed/, '被删层（上一层 / 下一层）带给左栏选默认层');
  assert.match(BRIDGE_SRC, /function hookLayerAdd\(g\)/, 'drawio 的「＋」加层改插到最底（新层排最后）');
  assert.match(BRIDGE_SRC, /index == null[\s\S]{0,120}index = 0/, '不带位置的新层落最底');
  assert.match(BRIDGE_SRC, /win\.refreshLayers\(\)/, 'drawio 自带的图层面板也要刷成新名字');
  assert.match(BRIDGE_SRC, /watchLayerModel\(\);/, '拿到实例 / 每条消息都补一次绑定');
  assert.match(VIEW_SRC, /renamed: Array\.isArray\(data\.renamed\) \? data\.renamed : \[\]/, '桥的改名映射要带到渲染层（别在 drawioview 里丢掉）');
  assert.match(VIEW_SRC, /removed: Array\.isArray\(data\.removed\) \? data\.removed : \[\]/, '被删层信息也要带到渲染层');
});

test('左栏：图层被删 / 重排后选中层跟着新名字走；删到空时默认选上一层', () => {
  assert.equal(panels.remapLayerSel('', [{ name: '1F' }], [{ from: '1F', to: '2F' }]), '', '总览不是层，不参与改名');
  assert.equal(panels.remapLayerSel('3F', [{ name: '1F' }, { name: '2F' }], [{ from: '3F', to: '2F' }]), '2F', '3F 改成 2F 后仍选中同一层');
  assert.equal(panels.remapLayerSel('1F', [{ name: '1F' }, { name: '2F' }], []), '1F', '没被改名就保持原名字');
  assert.equal(panels.remapLayerSel('2F', [{ name: '1F' }], []), null, '选中的层被删掉');
  assert.equal(panels.remapLayerSel('2F', undefined, undefined), null);

  const layers = [{ name: '1F', visible: false }, { name: '2F', visible: false }];
  // 选中的 2F 被删 → 选列表更靠上的 1F；删的是最上面那层 → 退到下一层
  assert.equal(panels.focusAfterLayerDelete('2F', true, layers, [{ name: '2F', visible: true, above: '1F', below: '' }]), '1F');
  assert.equal(panels.focusAfterLayerDelete('2F', true, layers, [{ name: '2F', visible: true, above: '', below: '1F' }]), '1F');
  // 没亲手选过、删完一层都不显示 → 也选上一层，别让画布空着
  assert.equal(panels.focusAfterLayerDelete(null, false, layers, [{ name: '3F', visible: true, above: '2F', below: '' }]), '2F');
  // 还有别的层显示着 / 选的层没被删 → 不动
  assert.equal(panels.focusAfterLayerDelete(null, false, [{ name: '1F', visible: true }], [{ name: '2F', visible: true, above: '1F' }]), '');
  assert.equal(panels.focusAfterLayerDelete('1F', true, layers, [{ name: '2F', visible: true, above: '1F' }]), '');

  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(renderer, /remapLayerSel\(figLayerSel/, '收到 layers 消息时按改名映射换左栏选中层');
  assert.match(renderer, /data && data\.renamed/, '映射来自桥的 renamed');
  assert.match(renderer, /focusAfterLayerDelete\(figLayerSel/, '删层后默认选中上一层');
  assert.match(renderer, /drawioView\.setLayers\(\[focus\], focus\)/, '选上一层并只显示它');
  assert.match(renderer, /next == null/, '选中层没了就清掉用户选择，退回按可见性推');
});

test('点「总览」：选中态给总览，编辑层留在原来的楼层（总览不是一层）', () => {
  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  const branch = renderer.slice(
    renderer.indexOf("if (action === 'fig-layer')"),
    renderer.indexOf("if (action === 'fig-layer-add')"),
  );
  assert.match(branch, /setLayers\(null/, '总览 = 全部楼层可见');
  assert.match(branch, /figLayerSel = ''[;]/, '选中总览');
  assert.match(branch, /figLayerSel = want;/, '点某一层就选中那一层');
  assert.match(branch, /figLayerPicked = true;/, '记下是用户亲手选的');
  assert.doesNotMatch(branch, /setLayers\(names/, '不再按名字逐个显示');
  assert.doesNotMatch(branch, /names\.indexOf\('总览'\)/, '不再切到叫「总览」的层');
  assert.match(branch, /drawioView\.showLayersWindow\(\)/);
  assert.match(VIEW_SRC, /layers:window/, '编辑器接口发图层窗口动作');
  assert.match(VIEW_SRC, /showLayersWindow\(\)/);
  assert.match(BRIDGE_SRC, /layers:window/, '桥接图层窗口动作');
  assert.match(BRIDGE_SRC, /layersWindow/);
  assert.match(BRIDGE_SRC, /isVisible\(\)/, '开着就不再打开');
});

test('切页签回来保持之前的状态：编辑器里还载着这张图就不重灌', () => {
  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(renderer, /const drawioLoaded = \{\};/, '按编辑器记「现在载的是哪份图」');
  assert.match(renderer, /const loaded = drawioLoaded\[ui\];/);
  assert.match(renderer, /if \(loaded && loaded\.path === fig\.drawioPath\)/, '同一份图就切回，不重载');
  assert.match(renderer, /activateDrawio\(fig, ui, loaded\)/);
  const activate = renderer.slice(
    renderer.indexOf('function activateDrawio('),
    renderer.indexOf('async function renderDrawio('),
  );
  assert.doesNotMatch(activate, /drawioRead/, '切回来不读盘（读盘 = 丢掉没保存的改动与选中的楼层）');
  assert.doesNotMatch(activate, /view\.load\(/, '也不重新灌图');
  assert.match(activate, /drawioLayers = view\.layers\(\);/, '楼层状态取自编辑器自己，左栏能画回原样');
  assert.match(activate, /renderFigRail\(\);/, '切回来左栏按它自己的楼层重画');
  // 载流程图时不能顺手清掉概括图的楼层选中态（原来在这里清，切一次就回到磁盘上的 3F）；
  // 同一份关卡里选过的层也不因重载丢，换了一份关卡才清（层名是跟着那份图算的）
  const load = renderer.slice(
    renderer.indexOf('async function renderDrawio('),
    renderer.indexOf('function stampDrawioVersion('),
  );
  assert.match(load, /figLayerLevel === \(state\.file \|\| ''\)/, '同一关卡里选过的层沿用');
  assert.match(load, /figLayerPending = \{ name:/, '载入后按选中的层再应用一次');
  assert.match(load, /else \{\s*figLayerSel = null;\s*figLayerPicked = false;/, '换了关卡才清掉旧层名');
  // 真的换了图（重出初稿 / 换工程）才作废记录，下次乖乖读盘
  assert.match(renderer, /delete drawioLoaded\[drawioUiFor\(fig\.view\)\]/);
  assert.match(renderer, /drawioLoaded\[ui\] = \{ path: fig\.drawioPath, mtime: drawioMtime \}/);
});

test('流程图左栏：只放插入工具（矩形 / 圆形 / 菱形 / 线条 / 文本 / 多边形），没有保存与楼层条', () => {
  const html = panels.figureToolHtml({
    figView: {
      view: 'flow', label: '流程图', drawioPath: 'D:/p/design/L01_流程图.drawio',
      hasDrawio: true, drawioMtime: 1,
    },
  });
  for (const shape of ['rect', 'ellipse', 'rhombus', 'line', 'text', 'polygon']) {
    assert.match(html, new RegExp(`data-shape="${shape}"`), `${shape} 工具在`);
  }
  assert.equal((html.match(/data-action="fig-shape"/g) || []).length, 6, '正好六个形状工具');
  for (const label of ['矩形', '圆形', '菱形', '线条', '文本', '多边形']) {
    assert.match(html, new RegExp(label), `${label} 有中文标签`);
  }
  assert.doesNotMatch(html, /图层 \/ 楼层/, '流程图不带楼层条');
  assert.doesNotMatch(html, /data-action="fig-save"/, '文件信息与保存按钮移出流程图左栏');
  assert.doesNotMatch(html, /data-action="fig-reload"/);
  assert.doesNotMatch(html, /data-action="fig-generate"/);
});

test('流程图插入工具接线：渲染层点 fig-shape → drawioview.insertShape → 桥 insertShape', () => {
  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(renderer, /action === 'fig-shape'/);
  assert.match(renderer, /drawioView\.insertShape\(shape\)/);
  assert.match(renderer, /isBridgeReady\(\)/, '桥没接上时给提示，不静默失败');
  assert.match(VIEW_SRC, /isBridgeReady\(\)/);
  assert.match(VIEW_SRC, /insertShape\(kind, value\)/);
  assert.match(VIEW_SRC, /lw: 'shape'/);
  assert.match(BRIDGE_SRC, /function insertShape\(kind, value\)/);
  assert.match(BRIDGE_SRC, /if \(data\.lw === 'shape'\)/);
  assert.match(BRIDGE_SRC, /getCenterInsertPoint/, '插到当前画布中心');
  assert.match(BRIDGE_SRC, /ellipse;whiteSpace=wrap/, '圆形');
  assert.match(BRIDGE_SRC, /rhombus;whiteSpace=wrap/, '菱形');
  assert.match(BRIDGE_SRC, /actions\.get\('insertPolygon'\)/, '多边形走 drawio 自己的对话框（自定义边）');
  assert.match(BRIDGE_SRC, /bindPolygonTheme/, '插完把多边形补上流程图配色');
  assert.match(BRIDGE_SRC, /shape=mxgraph\.basic\.polygon/);
  assert.doesNotMatch(BRIDGE_SRC, /shape=hexagon/, '不再是固定六边形');
  assert.match(BRIDGE_SRC, /setTerminalPoint/, '线条用 edge 的两端');
});

test('流程图快捷工具（左栏）：输入框 + 下拉箭头合成一个控件，过程节点只列模板表', () => {
  const html = panels.figureToolHtml({
    figView: {
      view: 'flow', label: '流程图', drawioPath: 'D:/p/design/L01_流程图.drawio',
      hasDrawio: true, drawioMtime: 1,
    },
    flowScenes: {
      loaded: true,
      error: '',
      draft: { startend: '', process: 'A2 断墙战场' },
      pick: { startend: '关卡结束', process: 'A2 断墙战场' },
      newType: 'link',
      scenes: {
        sections: {},
        entries: [
          { id: 'core', num: '5.1', label: '核心场景', name: 'A1 入口庭院', seconds: 125, intensityText: '1–2', areaId: 'A1' },
          { id: 'core', num: '5.1', label: '核心场景', name: 'A2 断墙战场', seconds: 180, intensityText: '5', areaId: 'A2' },
          { id: 'link', num: '5.2', label: '链接场景', name: 'A1 → A2', seconds: 20, intensityText: '', areaId: '' },
        ],
      },
    },
  });
  assert.equal((html.match(/class="quick-combo"/g) || []).length, 2, '两张卡片各一个合并控件');
  assert.equal((html.match(/data-action="fig-quick-pick"/g) || []).length, 2, '箭头按钮');
  assert.equal((html.match(/class="quick-native"/g) || []).length, 2, '透明的原生 select');
  assert.doesNotMatch(html, /class="quick-select"/, '不再有单独的 select');
  assert.match(html, /value="A2 断墙战场"[^>]*placeholder/, '选中的值落在输入框里');
  assert.match(html, /data-action="fig-quick" data-quick="startend"/, '始末卡片有确定');
  assert.match(html, /data-action="fig-quick" data-quick="process"/, '过程卡片有确定');
  assert.match(html, /<option value="关卡开始">/, '关卡开始');
  assert.match(html, /<option value="关卡结束" selected>/, '关卡结束，且记住上次选的');
  assert.match(html, /<optgroup label="5\.1 核心场景">/);
  assert.match(html, /<optgroup label="5\.2 链接场景">/);
  assert.match(html, /<option value="A2 断墙战场" selected>/, '下拉记住选中的场景');
  assert.match(html, /data-action="fig-quick-type" data-type="core"/);
  assert.match(html, /class="qtype on" type="button"\s+data-action="fig-quick-type" data-type="link"/, '新名字写到：选中的类型有选中态');
  assert.match(html, /核心 2 · 链接 1 · 拓展 空/, '空的模板表显示「空」而不是 0');
  assert.equal((html.match(/data-action="fig-shape"/g) || []).length, 6, '六种基础形状还在');
});

test('流程图快捷工具（左栏）：模板全空时下拉只显示一个不可选的「空」', () => {
  const html = panels.figureToolHtml({
    figView: {
      view: 'flow', label: '流程图', drawioPath: 'D:/p/design/L01_流程图.drawio',
      hasDrawio: true, drawioMtime: 1,
    },
    flowScenes: {
      loaded: true,
      error: '',
      draft: { startend: '', process: '' },
      pick: { startend: '', process: '' },
      newType: 'core',
      scenes: { sections: {}, entries: [] },
    },
  });
  assert.match(html, /<option value="" disabled selected>空<\/option>/, '显示「空」且不可选');
  assert.doesNotMatch(html, /<optgroup/, '没有可选的组');
  assert.match(html, /核心 空 · 链接 空 · 拓展 空/);
});

test('流程图快捷工具接线：确定 → insertShape(startend / process, 标签) → 桥按 value 插形状', () => {
  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(renderer, /async function insertQuickFromRail\(kind\)/);
  assert.match(renderer, /const text = String\(\(flow\.draft && flow\.draft\[kind\]\) \|\| ''\)\.trim\(\);/, '只看输入框（下拉会写回输入框）');
  assert.doesNotMatch(renderer, /draft \|\| picked/, '不再从 pick 兜底');
  assert.match(renderer, /select\.showPicker\(\)/, '箭头借原生 select 的弹层');
  assert.match(renderer, /input\.value = select\.value/, '下拉选中写回输入框');
  assert.match(renderer, /select\.value = String\(text\)/, '点开下拉前先把选中项同步成输入框里的字（原生 select 选中同一项不发 change）');
  assert.match(renderer, /pick: \{ startend: '', process: '' \}/, '初始不预先选中「关卡开始」：输入框空着，下拉也空着');
  assert.match(renderer, /drawioView\.insertShape\('startend', nodeCaptionHtml\(text, orderFlow \? '' : heightLine\)\)/);
  assert.match(renderer, /drawioView\.insertShape\('process', nodeCaptionHtml\(known\.name, orderFlow \? '' : nodeMetaLine\(known, height\)\)\)/);
  assert.match(renderer, /const orderFlow = Boolean\(state\.doc && state\.doc\.flow && state\.doc\.flow\.layout === 'order'\)/, 'order 新图只插名字，不插第二行数值');
  assert.match(renderer, /findScene\(flow\.scenes, text\)/, '输入框里的名字先在模板表里找');
  assert.match(renderer, /appendSceneToDoc\(text, target\)/, '新名字先写文档再插图');
  assert.match(renderer, /appendSceneRow\(/, '反写走纯函数');
  assert.match(renderer, /api\.docsWrite\(\{ file: doc\.file/, '写 design.md 走文档通道（mtime 乐观锁）');
  assert.match(VIEW_SRC, /insertShape\(kind, value\)/);
  assert.match(VIEW_SRC, /message\.value = value/);
  assert.match(BRIDGE_SRC, /function insertShape\(kind, value\)/);
  assert.match(BRIDGE_SRC, /startend: \{/, '始末节点形状');
  assert.match(BRIDGE_SRC, /process: \{/, '过程节点形状');
  assert.match(BRIDGE_SRC, /var label = value == null/, 'value 可覆盖标签文字');
  assert.match(BRIDGE_SRC, /data\.value == null \? '' : String\(data\.value\)/, '消息里带 value');
});

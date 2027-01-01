// 逐区白盒：左上角参考层控制、地形工具面板、整体控件右栏、会话与不可选中契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import {
  createRoom, createLedge, createBridge, createBrokenBridge, createPorch, createWindow,
  createCone, createCube,
} from '../src/shared/leveltools.js';
import { keepViewOnResize } from '../src/renderer/view2d.js';
import { stageByNo, WORKSPACE_TABS } from '../src/renderer/stages.js';
import {
  terrainToolHtml, terrainContentHtml, overlayStatusText, sideHtml,
} from '../src/renderer/panels.js';
import {
  normalizeSession, sessionFromState,
} from '../src/renderer/session.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const DOC = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const MODEL = buildModel(DOC);

const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const VIEW2D_SRC = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const VIEW3D_SRC = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const INDEX_SRC = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');

function readyOverlay(extra = {}) {
  return {
    state: 'ready', on: true, floor: 1,
    matched: 3, total: 5, layerCount: 2, levelCount: 2,
    hasFloor: true, unlayered: false, fallback: false, truncated: false,
    layerRows: [
      { name: '1F', floorNo: 1, levelZ: 0.4, band: { min: 0, max: 8 }, disabled: false },
      { name: '2F', floorNo: 2, levelZ: 4.4, band: { min: 8, max: 16 }, disabled: false },
      { name: '3F', floorNo: 3, levelZ: 16, band: { min: 16, max: 24 }, disabled: false },
    ],
    ...extra,
  };
}

test('工具面板：4 类 15 个工具在「场景」切页；图层 / 楼层条留在上方、底部不再挂长说明', () => {
  const ctx = {
    model: MODEL,
    tool: '',
    overlay: readyOverlay(),
    toolWallHeight: 2.7,
  };
  const layers = terrainToolHtml(ctx);
  const html = terrainContentHtml({ ...ctx, railTab: 'scene' });
  assert.doesNotMatch(layers, /data-ref-source/, '参考层只跟楼层条，不再有「楼层 / 选中控件」两段');
  // 2026-12-11：参考层的开关 / 状态 / 只读说明收进视图条上的按钮，左栏只剩图层 / 楼层与工具
  assert.doesNotMatch(layers, /data-action="ref-toggle"/, '开关搬到视图条，左栏不再有参考层开关');
  assert.doesNotMatch(layers, /class="ref-status"|class="ref-hint"|class="ref-layer"/, '状态行 / 说明 / 抬头不再占左栏');
  assert.doesNotMatch(layers, /层数由流程图区间说了算/, '2026-12-18：楼层说明句已移除');
  assert.doesNotMatch(layers, /data-action="tool-height"/, '地形工具已搬到场景切页');
  // 2026-12-12：4 类（房间类型 / 通道 / 门窗 / 装饰）；房间与自定义房间都归「房间类型」
  for (const label of ['房间类型', '通道', '门窗', '装饰']) {
    assert.match(html, new RegExp(`>${label}`), label);
  }
  assert.doesNotMatch(html, /圆柱 \/ 圆锥 \/ 立方体 \/ 墙（放置自动贴地）/, '装饰组那句提示已删');
  // §9.3.1：15 个工具（新增矩形平台 / 自定义平台）
  for (const id of [
    'room', 'polyroom', 'platform', 'polyplatform', 'corridor', 'ledge', 'bridge', 'brokenbridge',
    'door', 'porch', 'window', 'cylinder', 'cone', 'cube', 'wall',
  ]) {
    assert.match(html, new RegExp(`data-action="tool" data-tool="${id}"`), id);
  }
  for (const id of ['floor']) {
    assert.doesNotMatch(html, new RegExp(`data-action="tool" data-tool="${id}"`), id);
  }
  // 2026-12-11：左栏只留控件，五类工具说明 / 切墙三条 / 门尺寸提示全部下架
  assert.doesNotMatch(html, /五类工具：房间/);
  assert.doesNotMatch(html, /切墙三条/);
  assert.doesNotMatch(html, /门净宽/);
  assert.match(html, /data-action="tool-height"/);
  assert.match(html, /value="2\.7"/);
  assert.doesNotMatch(html, /terrain-scope|A1 入口庭院 · 1F/, '左栏落点范围提示块已整体移除');
  assert.match(layers, /图层 \/ 楼层/);
  assert.match(layers, /data-action="ref-layer" data-layer="overview"/);
  assert.match(layers, /class="layer-row on"[^>]*data-layer="1F"/);
  assert.doesNotMatch(layers, /class="layer-row on"[^>]*data-layer="2F"/);
  assert.match(layers, /data-action="ref-layer" data-layer="2F"/);
  assert.match(layers, /0~8 m/);
  assert.match(layers, /data-action="ref-layer" data-layer="3F"[^>]*title="白盒楼层条和参考层一起切到 3F"/);
  assert.doesNotMatch(layers, /白盒无此层/);
  assert.doesNotMatch(html, /工具面板|占位/);
  // 生成地形入口退役；水域新增 / 编辑入口也已隐藏（左栏只剩 房间类型 / 通道 / 门窗 / 装饰）
  assert.doesNotMatch(html, /data-action="generate-terrain"/, '生成地形入口已退役');
  assert.doesNotMatch(html, />⛰ 生成地形</, '不再有生成地形按钮文字');
  assert.doesNotMatch(html, /water-cat/, '水域组已隐藏');
});

// §9.3.3：7 个新类型的右栏参数行 —— data-field 必须与 setToolField 认识的字段名一致，
// 否则面板改了数字也落不了盘（字段名归 T3，接线归 T6）。
test('右栏新工具卡：窄檐 / 桥 / 断桥 / 门廊 / 窗户 / 圆锥 / 立方体的参数都在', () => {
  const area = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
  const opts = {
    area, z: 0, metrics: { capsuleRadius: 0.42, capsuleHeight: 1.92 }, wallHeight: 3,
  };
  const doc = {
    meta: { levelId: 'P09', name: 'panels', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [area],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
  const room = createRoom(doc, { x0: 0, y0: 0, x1: 6, y1: 4 }, opts);
  assert.equal(room.ok, true, room.reason);
  // 房间自带一扇南墙居中的门：门廊往西错开，窗户 / 窄檐放到北墙。
  const ledge = createLedge(doc, [4.5, 4], 'x', { ...opts, width: 1.5 });
  assert.equal(ledge.ok, true, ledge.reason);
  const bridge = createBridge(doc, [[8, 0, 0], [14, 0, 0], [14, 4, 0]], opts);
  assert.equal(bridge.ok, true, bridge.reason);
  const broken = createBrokenBridge(doc, [[8, 6, 0], [12, 6, 0]], opts);
  assert.equal(broken.ok, true, broken.reason);
  const porch = createPorch(doc, [1.2, 0], 'x', opts);
  const win = createWindow(doc, [2.5, 4], 'x', opts);
  const cone = createCone(doc, { x0: 8, y0: 10, x1: 10, y1: 12 }, opts);
  const cube = createCube(doc, { x0: 12, y0: 10, x1: 14, y1: 12 }, opts);

  const cardOf = (result, label) => {
    const model = buildModel(doc);
    const shape = (model.shapes || []).find((item) => item.tool === result.tool.id);
    assert.ok(shape, `${label} 没有物化出构件`);
    return sideHtml({
      doc, model, selection: { type: 'shape', id: shape.id },
      stage: stageByNo('13'), sideTab: 'props', docs: null,
      validation: { status: 'idle' }, axisMode: 'ue', conceptPlan: true,
    });
  };
  const hasFields = (html, names, label) => {
    for (const name of names) {
      assert.match(html, new RegExp(`data-action="set-tool-field" data-field="${name}"`), `${label} · ${name}`);
    }
  };

  const ledgeHtml = cardOf(ledge, '窄檐');
  assert.match(ledgeHtml, /工具 · 窄檐/);
  hasFields(ledgeHtml, ['width', 'depth', 'height', 'thickness', 'z'], '窄檐');
  assert.match(ledgeHtml, /挂在 房间/, '窄檐要显示挂在哪面墙');
  assert.match(ledgeHtml, /data-action="detach-door"/, '挂墙的窄檐给「从墙上取下」');

  const bridgeHtml = cardOf(bridge, '桥梁');
  assert.match(bridgeHtml, /工具 · 桥梁/);
  hasFields(bridgeHtml, ['width', 'floorThickness', 'wallThickness', 'railing', 'archHeight', 'z'], '桥梁');
  assert.match(bridgeHtml, /2 段 · /, '桥卡里给路径段数与总长（复用 toolSummary）');
  assert.match(bridgeHtml, /1 = 两侧栏杆，0 = 不设/);
  assert.match(bridgeHtml, /3D 里桥面中间拱起/, '桥卡要说明拱高只影响 3D、二维仍是直的一条');

  const brokenHtml = cardOf(broken, '断桥');
  assert.match(brokenHtml, /工具 · 断桥/);
  hasFields(brokenHtml, ['width', 'floorThickness', 'wallThickness', 'railing', 'archHeight', 'z'], '断桥');

  const porchHtml = cardOf(porch, '门廊');
  assert.match(porchHtml, /工具 · 门廊/);
  hasFields(porchHtml, ['width', 'height', 'canopyDepth', 'canopyThickness', 'postSize', 'z'], '门廊');
  assert.match(porchHtml, /挂在 房间/);
  assert.match(porchHtml, /data-action="detach-door"/);

  const winHtml = cardOf(win, '窗户');
  assert.match(winHtml, /工具 · 窗户/);
  hasFields(winHtml, ['width', 'height', 'sill', 'sillDepth', 'sillThickness', 'z'], '窗户');
  assert.match(winHtml, /挂在 房间/);
  assert.match(winHtml, /data-action="detach-door"/);

  const coneHtml = cardOf(cone, '圆锥');
  assert.match(coneHtml, /工具 · 圆锥/);
  hasFields(coneHtml, ['radius', 'height', 'z'], '圆锥');

  const cubeHtml = cardOf(cube, '立方体');
  assert.match(cubeHtml, /工具 · 立方体/);
  hasFields(cubeHtml, ['footprintWidth', 'footprintDepth', 'height', 'z'], '立方体');
});

// 画布口径（2026-12-04，2026-12-13 TASK-042 / TASK-044 修订）：逐区白盒画布 = 概括图参考层
// + 工作台放置的组件 + 标记点 + 占位体积 + 遭遇要素（§6.6，主脑裁决反转「三类占位不画」的旧口径）。
// 区域框 / 问题圈仍不画。
test('画布只画参考层 + 组件 + 标记 + 占位 + 遭遇：区域框 / 问题圈仍不进 2D / 3D', () => {
  assert.doesNotMatch(VIEW2D_SRC, /s2-area|s2-issue/, '2D 不画区域框 / 问题圈');
  assert.match(VIEW2D_SRC, /function paintMarkers/, '2D 画标记点（TASK-042）');
  assert.match(VIEW2D_SRC, /function paintPlaceholders/, '2D 画占位体积（TASK-044）');
  assert.match(VIEW2D_SRC, /function paintEncounters/, '2D 画遭遇要素（TASK-044）');
  assert.doesNotMatch(VIEW2D_SRC, /issuePoint/);
  assert.doesNotMatch(VIEW3D_SRC, /areasGroup/, '3D 不立区域框');
  assert.match(VIEW3D_SRC, /function buildMarkers/, '3D 立标记点（TASK-042）');
  assert.match(VIEW3D_SRC, /function buildPlaceholders/, '3D 立占位体积（TASK-044）');
  assert.match(VIEW3D_SRC, /function buildEncounters/, '3D 立遭遇要素（TASK-044）');
  assert.match(VIEW2D_SRC, /for \(const shape of orderedShapes\)/, '2D 仍画组件');
  assert.match(VIEW3D_SRC, /for \(const shape of model\.shapes\)/, '3D 仍立组件');
  assert.match(VIEW2D_SRC, /class="s2-underlay" pointer-events="none"/, '参考层仍是只读铺底');
  assert.match(MAIN_SRC, /overlayFloorFor\(state\.levelFilter\)/, '参考层只跟楼层条');
  assert.doesNotMatch(MAIN_SRC, /overlaySource/, '「楼层 / 选中控件」来源切换已删除');
  assert.match(MAIN_SRC, /function layerRows\(\)/, '左栏层列表是新函数');
  assert.match(MAIN_SRC, /layerRows: layerRows\(\)/);
  assert.doesNotMatch(MAIN_SRC, /conceptLayerRows/, '不再照搬概括图的层');
  assert.match(MAIN_SRC, /state\.model\.levels/, '层来自白盒楼层模型');
  assert.match(MAIN_SRC, /function revealFloorFor\(/, '大纲 / 问题定位到别的层会先切楼层');
  assert.match(MAIN_SRC, /function placementAreas\(/, '落点归属只找当前层的区域（区域框不画，靠参考框对位）');
});

// 阶段 6 关掉 / 还没出概括图时，白盒的图层列表照样在（层来自流程图，不依赖概念图）。
test('参考层不可用时，左栏图层列表仍然按白盒楼层列', () => {
  const off = terrainToolHtml({
    model: MODEL,
    tool: '',
    scope: 'A1 入口庭院 · 1F（z=0.0 m）',
    overlay: {
      state: 'off', on: false, floor: 1,
      layerRows: [
        { name: '1F', floorNo: 1, levelZ: 0.4, band: { min: 0, max: 8 }, disabled: false },
        { name: '2F', floorNo: 2, levelZ: 4.4, band: { min: 8, max: 16 }, disabled: false },
      ],
    },
  });
  assert.doesNotMatch(off, /阶段 6 未启用概括鸟瞰图/, '状态在视图条按钮的 title 里，不再占左栏');
  assert.match(off, /图层 \/ 楼层/);
  assert.match(off, /data-action="ref-layer" data-layer="2F"/);
  assert.match(off, /class="layer-row on"[^>]*data-layer="1F"/);
});

// 2026-12-11：参考层从「左栏四行」收成视图条上的一颗按钮，位置在 3D / 2D 切换那一行后面。
test('参考层按钮：视图条 3D / 2D 后面一颗按钮，状态与只读说明进 title', () => {
  assert.match(INDEX_SRC, /data-view="2d"[^>]*>2D（·）<\/button>[\s\S]{0,80}?<\/div>\s*<button id="btnRefLayer"/,
    '按钮紧跟 3D / 2D 那一组');
  const seg = INDEX_SRC.slice(INDEX_SRC.indexOf('id="btnRefLayer"'), INDEX_SRC.indexOf('id="btnRefLayer"') + 400);
  assert.match(seg, /class="ref-pill/);
  assert.match(seg, />参考层</);
  assert.match(seg, /class="ref-pill-state"/);
  assert.match(MAIN_SRC, /\$\('btnRefLayer'\)\.addEventListener\('click', \(\) => toggleOverlay\(\)\)/, '点按钮 = 显示 / 隐藏');
  assert.match(MAIN_SRC, /function updateRefButton\(/, '按钮的状态跟着参考层走');
  assert.match(MAIN_SRC, /btn\.title = ready/, '有效层 / 块数 / 异常进 title');
  assert.match(MAIN_SRC, /只读、不能选中；选中哪一层就只显示概括图那一层（总览 = 全部层）/, '只读口径也在 title 里');
  assert.match(MAIN_SRC, /updateRefButton\(\);\s*\n\s*const hiddenWalls/, '每次刷视图条都同步这颗按钮');
  assert.match(MAIN_SRC, /updateRefButton\(overlay\);/, '换层 / 开关时原地刷新，不重绘左栏');
});

test('工具面板：武装工具高亮 + 折线提示；没模型时给空态', () => {
  const active = terrainContentHtml({
    model: MODEL, tool: 'corridor', scope: 'A1', overlay: readyOverlay(), railTab: 'scene',
  });
  assert.match(active, /terrain-btn on[^>]*data-tool="corridor"|data-tool="corridor"[^>]*terrain-btn on/);
  assert.match(active, /正在放：<b>通道<\/b>/);
  assert.match(active, /点起点 → 点拐点 → 双击 \/ Enter 结束/);
  assert.match(active, /data-action="tool-cancel"/);
  const empty = terrainToolHtml({ model: null, overlay: { state: 'idle' } });
  assert.match(empty, /打开关卡后这里会显示图层 \/ 楼层/);
  assert.equal(terrainContentHtml({ model: null }), '', '没模型时三个切页都不出空壳');
});

test('参考层状态：楼层 / 命中块数 / 层数 / 缺层 / 未分层 / fallback / truncated 都有话', () => {
  assert.match(overlayStatusText(readyOverlay()), /1F · 3 块 · 白盒 2 层/);
  assert.doesNotMatch(overlayStatusText(readyOverlay()), /跟随选中控件|跟随楼层条/);
  assert.match(overlayStatusText(readyOverlay({ floor: 2 })), /2F · 3 块/);
  assert.match(overlayStatusText(readyOverlay({ floor: 3, hasFloor: false })), /概括鸟瞰图没有这一层/);
  assert.match(overlayStatusText(readyOverlay({ unlayered: true })), /未分层/);
  assert.match(overlayStatusText(readyOverlay({ fallback: true })), /缺 origin/);
  assert.match(overlayStatusText(readyOverlay({ truncated: true })), /只画前 2000/);
  assert.match(overlayStatusText(readyOverlay({ on: false })), /已隐藏/);
  assert.match(overlayStatusText({ state: 'off' }), /阶段 6 未启用/);
  assert.match(overlayStatusText({ state: 'missing' }), /还没有概括图/);
  assert.match(overlayStatusText({ state: 'error', error: '坏文件' }), /坏文件/);
});

test('参考层不可选：2D 垫底组 + 文字组都是 pointer-events none，不写 data-ref', () => {
  assert.match(VIEW2D_SRC, /class="s2-underlay" pointer-events="none"/);
  assert.match(VIEW2D_SRC, /class="s2-overlay-labels" pointer-events="none"/);
  assert.match(VIEW2D_SRC, /setOverlay\(items, visible, opts\)/);
  assert.match(VIEW3D_SRC, /setOverlay\(items, visible\)/);
  assert.match(VIEW3D_SRC, /overlayGroup/);
  assert.match(VIEW3D_SRC, /mesh\.raycast = \(\) => \{\}/);
});

// 2026-12-05：右栏是「选中才出现」的，它一出现画布就窄 320 px。视图不许跟着重新适配 / 居中
// （否则点一个房间，画面就整体横移一下，宽度吃紧时还会缩小）。只认右栏这一条路径，窗口缩放照旧重排。
test('右栏开合不重排画面：尺寸变了也保持每米像素与内容左上角偏移', () => {
  const prev = { k: 31.25, ox: 402.5, oy: 18.4, b: [0, 1, 0, 1] };
  const kept = keepViewOnResize(prev, { fit: 26.5, width: 884, height: 715, planW: 120, planH: 26 });
  assert.ok(kept, '尺寸变了要给补偿');
  const k = 26.5 * kept.zoom;
  assert.ok(Math.abs(k - prev.k) < 1e-9, '每米像素不变');
  assert.ok(Math.abs((884 - 120 * k) / 2 + kept.panX - prev.ox) < 1e-9, '内容左上角 x 不动');
  assert.ok(Math.abs((715 - 26 * k) / 2 + kept.panY - prev.oy) < 1e-9, '内容左上角 y 不动');
  assert.equal(keepViewOnResize(null, { fit: 1, width: 10, height: 10, planW: 1, planH: 1 }), null, '没有上一帧不补偿');
  assert.match(VIEW2D_SRC, /const sizeChanged = /, '尺寸变化自己判，不靠调用方传标志');
  assert.match(VIEW2D_SRC, /keepViewOnResize\(prev, \{ fit, width, height, planW, planH \}\)/);
  assert.match(VIEW2D_SRC, /if \(keptView\) keepSelectionInView\(\);/, '选中的构件被裁出画布时补最小平移');
  assert.match(VIEW2D_SRC, /resize\(mode = 'center'\)/, "2D 的 resize 吃 mode（默认 'center'）");
  assert.match(MAIN_SRC, /window\.addEventListener\('resize'[\s\S]{0,200}view2d\.resize\('center'\)/, '窗口缩放走中心锚定（不再重新适配）');
});

test('2D / 3D 拖框：onCreate 回主线程、组手柄用 group ref、首个冒号解析', () => {
  assert.match(VIEW2D_SRC, /callbacks\.onCreate/);
  assert.match(VIEW3D_SRC, /callbacks\.onCreate/);
  assert.match(VIEW2D_SRC, /data-handle="\$\{h\.id\}" data-ref="\$\{esc\(ref\)\}"/);
  assert.match(VIEW2D_SRC, /refAttr\.indexOf\(':'\)/);
  assert.match(VIEW2D_SRC, /previewFootprint/);
  assert.match(VIEW2D_SRC, /pathDraft/);
  assert.match(VIEW2D_SRC, /finishPath/);
  assert.match(VIEW3D_SRC, /pathDraft/);
  assert.match(VIEW3D_SRC, /finishPath/);
  assert.match(MAIN_SRC, /createToolFromCanvas/);
  assert.match(MAIN_SRC, /toolIdFromGroup\(ref\.id\)/);
  assert.match(MAIN_SRC, /moveTool\(state\.doc, toolId/);
  assert.match(MAIN_SRC, /resizeToolToAabb\(state\.doc, toolId/);
  assert.match(MAIN_SRC, /scaleGroupFrom\(state\.doc/);
  assert.match(MAIN_SRC, /ensureConceptOverlay/);
  assert.match(MAIN_SRC, /overlayForFloor\(state\.concept\.items, info\.floor\)/);
  assert.match(MAIN_SRC, /walkableTopFor/);
  assert.match(MAIN_SRC, /setRefLayer/);
  assert.match(MAIN_SRC, /action === 'ref-layer'/);
  assert.match(MAIN_SRC, /pathActive/);
});

test('左上角控制：index.html 的 toolRail 是动态容器，不再是占位按钮', () => {
  assert.match(INDEX_SRC, /id="toolRail"/);
  assert.match(INDEX_SRC, /id="contentRail" class="content-rail hidden"/, 'TASK-056：下截容器在白盒页签由 contentRail 承载');
  const scroll = INDEX_SRC.slice(INDEX_SRC.indexOf('class="rail-scroll"'), INDEX_SRC.indexOf('id="railFoot"'));
  assert.match(scroll, /id="figRail"[\s\S]*id="contentRail"[\s\S]*id="docTocRail"/, '下截在 .rail-scroll 内、#figRail 之后');
  assert.doesNotMatch(INDEX_SRC, /工具面板<\/span><span class="tool-tag">占位/);
  assert.doesNotMatch(INDEX_SRC, /＋ 新建构件/);
});

test('右栏整体控件：组卡片 + 整组包围盒；单件类型 / 朝向禁用、单件包围盒隐藏', () => {
  const doc = JSON.parse(JSON.stringify(DOC));
  const shapes = doc.birdseye.shapes;
  shapes[0].group = 'door:1';
  shapes[1].group = 'door:1';
  const model = buildModel(doc);
  const html = sideHtml({
    doc,
    model,
    selection: { type: 'shape', id: shapes[0].id },
    stage: stageByNo('13'),
    sideTab: 'props',
    docs: null,
    validation: { status: 'idle' },
    axisMode: 'ue',
    conceptPlan: true,
  });
  assert.match(html, /整体控件 · 装饰门/);
  assert.match(html, /door:1/);
  assert.match(html, /拆散编组/);
  assert.match(html, /data-type="group"/);
  assert.match(html, /类型<\/label>\s*<select data-action="set-kind" disabled>/);
  assert.doesNotMatch(html, /data-type="shape" data-axis/);
});

// TASK-003：没有 areas 的关卡也要能放——硬拦「先选一个区域」已拿下，落点走 noAreaPlacementZ。
test('无区域放置：不再拦「先选一个区域」，落点改用 noAreaPlacementZ 兜底', () => {
  assert.doesNotMatch(MAIN_SRC, /先选一个区域/);
  assert.match(MAIN_SRC, /noAreaPlacementZ/, '无区域落点用共享纯函数');
  assert.match(MAIN_SRC, /walkableTopFor\(null, levelIndex, rect\)/, '拖框无区域时按层带 / 可走面取 z');
  assert.match(MAIN_SRC, /normRect\(rect\)/, '无区域房间用 normRect 规范化拖框');
  assert.match(MAIN_SRC, /area \? area\.id : '无区域'/, '成功提示不再解引用 null area');
});

test('会话：overlayOn 进白名单，坏值丢掉；旧的 overlaySource 不再写', () => {
  const session = normalizeSession({ overlayOn: false, overlaySource: 'floor' });
  assert.equal(session.overlayOn, false);
  assert.equal(session.overlaySource, undefined);
  assert.equal(normalizeSession({ overlaySource: 'nope' }).overlaySource, undefined);
  assert.equal(normalizeSession({ overlayOn: 'off' }).overlayOn, undefined);
  const fromState = sessionFromState({ overlayOn: true, overlaySource: 'selection' });
  assert.equal(fromState.overlayOn, true);
  assert.equal(fromState.overlaySource, undefined);
});

// 顶栏页签叫「白盒」（2026-12）：页签、阶段名、命令面板同一份；阶段 13 的流程口径在 SKILL 里，
// 界面文案只改显示名。
test('顶栏页签：白盒（阶段 13）不再写「逐区白盒」', () => {
  assert.match(INDEX_SRC, /data-mode="whitebox"[^>]*>白盒<span class="tab-key">（F4）<\/span><\/button>/, '顶栏页签文字是「白盒」+ 功能键提示');
  assert.doesNotMatch(INDEX_SRC, />逐区白盒</);
  assert.equal(stageByNo('13').name, '白盒');
  assert.equal(WORKSPACE_TABS.find((tab) => tab.id === 'whitebox').label, '白盒');
});

// 白盒页签里按「·」在 2D / 3D 之间来回切（2026-12）。中文输入法打出「·」，英文键盘是 `。
test('白盒页签：· 键在 2D / 3D 之间来回切', () => {
  const handler = MAIN_SRC.slice(MAIN_SRC.indexOf("window.addEventListener('keydown'"));
  assert.match(handler, /event\.key === '·'/, '认出中文输入法的间隔号');
  assert.match(handler, /event\.code === 'Backquote'/, '英文键盘同一个物理键也认');
  assert.match(handler, /currentMode\(\) === 'whitebox'/, '只在白盒页签生效');
  assert.match(handler, /setView\(state\.view === '3d' \? '2d' : '3d'\)/, '按一下来回切，不是只往 3D 跳');
  assert.match(MAIN_SRC, /白盒里按（·）来回切 2D \/ 3D/, '帮助里写明这个快捷键');
});

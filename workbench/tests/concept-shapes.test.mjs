// TASK-031：概念图形状（圆形 / 不规则形状）——参考层数据口径 + 源码契约。
// 数据侧是纯函数（内存 cells 与磁盘 XML 两条路径都测）；交互侧只做源码契约（桥跑在内嵌页面里）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  parseConceptOverlay, overlayFromCells, overlayContentEquals,
} from '../src/shared/concept-overlay.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const BRIDGE = read('../src/main/drawio-bridge.js');
const MAIN = read('../src/renderer/main.js');
const PANELS = read('../src/renderer/panels.js');
const VIEW = read('../src/renderer/drawioview.js');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');

const ORIGIN = [-2, 14];
const SCALE = 10;

function xml(body) {
  return '<mxfile data-lw-version="3" data-lw-origin="-2,14" data-lw-scale="10">'
    + '<diagram id="plan" name="概念图"><mxGraphModel><root>'
    + '<mxCell id="0" /><mxCell id="1" parent="0" value="1F" />'
    + body
    + '</root></mxGraphModel></diagram></mxfile>';
}

function cellXml(id, x, y, w, h, style) {
  return `<mxCell id="${id}" parent="1" value="东侧城墙 A1" vertex="1" style="${style}">`
    + `<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry" /></mxCell>`;
}

// 与桥 collectConceptItems 同形的内存 cell
function cell(id, x, y, w, h, style) {
  return {
    id, parent: '1', value: '东侧城墙 A1', style, vertex: true, edge: false, visible: true,
    geometry: { x, y, width: w, height: h },
  };
}

const RECT_STYLE = 'rounded=0;lwFlow=N4;lwSeq=1;lwHeight=10;';
const ELLIPSE_STYLE = 'ellipse;rounded=0;lwFlow=N4;lwSeq=2;lwHeight=10;';
const POLY_COORDS = [[0, 0], [1, 0], [1, 1], [0, 0.5]];
const POLY_STYLE = 'shape=mxgraph.basic.polygon;polyCoords=' + JSON.stringify(POLY_COORDS)
  + ';rounded=0;lwFlow=N4;lwSeq=3;lwHeight=10;';

// ---------- 数据口径 ----------

test('矩形 item：shape rect、points null，四个坐标与改前一致', () => {
  const out = overlayFromCells([cell('lw-area:N4:1', 120, 20, 80, 60, RECT_STYLE)], { origin: ORIGIN, scale: SCALE });
  assert.equal(out.ok, true);
  const item = out.items[0];
  assert.equal(item.shape, 'rect');
  assert.equal(item.points, null);
  assert.deepEqual([item.x0, item.x1, item.y0, item.y1], [10, 18, 6, 12]);
});

test('ellipse 样式 → shape ellipse，points 为 null（宽高仍按包围盒）', () => {
  const out = overlayFromCells([cell('lw-area:N4:2', 0, 0, 200, 200, ELLIPSE_STYLE)], { origin: ORIGIN, scale: SCALE });
  const item = out.items[0];
  assert.equal(item.shape, 'ellipse');
  assert.equal(item.points, null);
  assert.deepEqual([item.x0, item.x1, item.y0, item.y1], [-2, 18, -6, 14]);
});

test('多边形：shape polygon，points 按 origin / scale 换成米（与 x0/x1 同一套换算）', () => {
  const out = overlayFromCells([cell('lw-area:N4:3', 100, 50, 200, 100, POLY_STYLE)], { origin: ORIGIN, scale: SCALE });
  const item = out.items[0];
  assert.equal(item.shape, 'polygon');
  assert.deepEqual(item.points, [[8, 9], [28, 9], [28, -1], [8, 4]]);
  assert.deepEqual([item.x0, item.x1, item.y0, item.y1], [8, 28, -1, 9]);
});

test('磁盘 XML 路径：ellipse 与 polygon 都认得出来（旧矩形照旧）', () => {
  const out = parseConceptOverlay(xml(
    cellXml('lw-area:N4:1', 120, 20, 80, 60, RECT_STYLE)
    + cellXml('lw-area:N4:2', 0, 0, 200, 200, ELLIPSE_STYLE)
    + cellXml('lw-area:N4:3', 100, 50, 200, 100, POLY_STYLE),
  ));
  assert.equal(out.ok, true);
  const byId = new Map(out.items.map((item) => [item.id, item]));
  assert.equal(byId.get('lw-area:N4:1').shape, 'rect');
  assert.equal(byId.get('lw-area:N4:2').shape, 'ellipse');
  const poly = byId.get('lw-area:N4:3');
  assert.equal(poly.shape, 'polygon');
  assert.deepEqual(poly.points, [[8, 9], [28, 9], [28, -1], [8, 4]]);
  // 矩形数值一个都不变
  assert.deepEqual([byId.get('lw-area:N4:1').x0, byId.get('lw-area:N4:1').x1], [10, 18]);
});

test('polyCoords 点不够 / 坏值 → 退回 rect（旧图不会被画错）', () => {
  const few = overlayFromCells([cell('lw-area:N4:4', 0, 0, 100, 100,
    'shape=mxgraph.basic.polygon;polyCoords=[[0,0],[1,1]];')], { origin: ORIGIN, scale: SCALE });
  assert.equal(few.items[0].shape, 'rect');
  assert.equal(few.items[0].points, null);
  const broken = overlayFromCells([cell('lw-area:N4:5', 0, 0, 100, 100,
    'shape=mxgraph.basic.polygon;polyCoords=not-json;')], { origin: ORIGIN, scale: SCALE });
  assert.equal(broken.items[0].shape, 'rect');
});

test('overlayContentEquals 对 shape / points 敏感（已保存 / 未保存判得出来）', () => {
  const build = (style) => overlayFromCells([cell('lw-area:N4:3', 100, 50, 200, 100, style)], { origin: ORIGIN, scale: SCALE });
  const base = build(POLY_STYLE);
  assert.equal(overlayContentEquals(base, build(POLY_STYLE)), true, '同一份多边形 → 相等');
  const moved = build('shape=mxgraph.basic.polygon;polyCoords=' + JSON.stringify([[0, 0], [1, 0], [1, 1], [0, 0.6]])
    + ';rounded=0;lwFlow=N4;lwSeq=3;lwHeight=10;');
  assert.equal(overlayContentEquals(base, moved), false, '改一个顶点 → 不相等');
  const ellipse = build(ELLIPSE_STYLE);
  assert.equal(overlayContentEquals(base, ellipse), false, '形状类型变了 → 不相等');
  const rect = build(RECT_STYLE);
  assert.equal(overlayContentEquals(rect, build(RECT_STYLE)), true, '矩形照旧相等');
});

// ---------- 源码契约：左栏入口 / 转发 / 桥样式 ----------

test('左栏：新增创建圆形 / 不规则形状两个入口，矩形按钮与文案一字不动', () => {
  assert.ok(PANELS.includes('data-action="fig-add-area"'));
  assert.ok(PANELS.includes('＋ 创建矩形'));
  assert.ok(PANELS.includes('data-action="fig-add-ellipse"'));
  assert.ok(PANELS.includes('data-action="fig-add-polygon"'));
  assert.ok(PANELS.includes('＋ 创建圆形'));
  assert.ok(PANELS.includes('＋ 创建不规则形状'));
});

test('动作处理：main.js 有对应分支，圆形带 shape，不规则走画轮廓', () => {
  assert.ok(MAIN.includes("action === 'fig-add-ellipse'"));
  assert.ok(MAIN.includes("action === 'fig-add-polygon'"));
  assert.ok(MAIN.includes("shape: 'ellipse'"));
  assert.ok(MAIN.includes('drawioView.startPolygon({'));
  assert.ok(VIEW.includes("lw: 'component:draw-polygon'"));
  assert.ok(VIEW.includes("shape: String(data.shape || 'rect')"));
});

test('桥样式：圆形以 ellipse; 开头、保留工作台属性；不规则带 polyCoords 且不写 polyline', () => {
  assert.ok(BRIDGE.includes("var style = (shape === 'ellipse' ? 'ellipse;' : '')"));
  assert.ok(BRIDGE.includes('componentBaseStyle(palette) + componentLwStyle(flowId, seq, height)'));
  assert.ok(BRIDGE.includes('function componentLwStyle(flowId, seq, height)'));
  assert.ok(BRIDGE.includes("'lwFlow=' + flowId + ';lwSeq=' + seq + ';lwHeight=' + shortNum(height) + ';'"));
  const polyStyleLine = BRIDGE.split('\n').find((line) => line.includes("'shape=mxgraph.basic.polygon;polyCoords='"));
  assert.ok(polyStyleLine, '拼多边形样式的那一行要在');
  assert.ok(!/polyline/.test(polyStyleLine), '闭合多边形不写 polyline');
  assert.ok(!BRIDGE.includes('polyline=1'), '整份桥里不该出现 polyline=1');
  // 圆形宽 = 高 = 200
  assert.ok(BRIDGE.includes("var tall = shape === 'ellipse' ? 200 : 120;"));
});

// ---------- 源码契约：画轮廓模式 ----------

function slice(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `找不到 ${startMarker}`);
  const b = endMarker ? src.indexOf(endMarker, a) : -1;
  return b > a ? src.slice(a, b) : src.slice(a);
}

test('画轮廓：少于 3 点不生成、Esc / 右键取消、结束时清干净', () => {
  const draw = slice(BRIDGE, 'function startPolygonDraw(payload) {', 'function finishPolygonDraw() {');
  // 捕获阶段全拦：mxGraph 收不到 → 不会框选 / 拖动 / 选中
  assert.ok(draw.includes("container.addEventListener('mousedown', draft.onMouseDown, true);"));
  assert.ok((draw.match(/evt\.stopPropagation\(\)/g) || []).length >= 3);
  // 收盘路径
  assert.ok(draw.includes("if (evt.key === 'Enter' || evt.keyCode === 13)"));
  assert.ok(draw.includes("if (evt.key === 'Escape' || evt.keyCode === 27)"));
  assert.ok(draw.includes("container.addEventListener('dblclick', draft.onDbl, true);"));
  assert.ok(draw.includes('<= 9'), '点回首点收盘');
  // 少于 3 点：丢弃 + 提示，不建组件
  const finish = slice(BRIDGE, 'function finishPolygonDraw() {', 'function renderPolyHandles() {');
  assert.ok(finish.includes('if (points.length < 3) {'));
  assert.ok(finish.includes("post({ lw: 'component:draw-cancel', reason: 'too-few' });"));
  // 结束 / 取消都摘监听、清覆盖层（不留残影）
  const exit = slice(BRIDGE, 'function exitPolygonDraw() {', 'function insertPolygonComponent(');
  for (const evt of ['mousedown', 'contextmenu', 'dblclick', 'mousemove']) {
    assert.ok(exit.includes(`removeEventListener('${evt}'`), `要摘 ${evt}`);
  }
  assert.ok(exit.includes("window.removeEventListener('keydown', draft.onKey, true);"));
  assert.ok(exit.includes('clearShapeLayer();'));
});

test('画轮廓：建出来的组件 id 仍是 lw-area:<flowId>:<seq>，几何用点集包围盒', () => {
  const insert = slice(BRIDGE, 'function insertPolygonComponent(payload, points) {', 'function startPolygonDraw(payload) {');
  assert.ok(insert.includes("'lw-area:' + flowId + ':' + seq"));
  assert.ok(insert.includes('var seq = nextComponentSeq(flowId);'));
  assert.ok(insert.includes('minX, minY, w, h, style'));
});

// ---------- 源码契约：顶点手柄 ----------

test('顶点手柄：只对不规则形状出现，拖角后写回 polyCoords 并上报参考层', () => {
  const handles = slice(BRIDGE, 'function renderPolyHandles() {', 'function startPolyHandleDrag(');
  assert.ok(handles.includes('if (!cell || !styleHasPolygon(cell)) return;'), '非多边形直接不出手柄');
  assert.ok(handles.includes('if (cells.length !== 1) return;'), '只对单选出示手柄');
  const drag = slice(BRIDGE, 'function startPolyHandleDrag(evt, cell, index) {', 'function renderPolyHandleDraft(drag) {');
  assert.ok(drag.includes('document.addEventListener(\'mouseup\', onUp, true);'), '松手才写回（一次撤销）');
  const apply = slice(BRIDGE, 'function applyPolyHandleDrag(drag) {', '  /** 双击组件第二行改高度');
  assert.ok(apply.includes("g.setCellStyles('polyCoords', JSON.stringify(coords), [drag.cell]);"));
  assert.ok(apply.includes('model.beginUpdate();') && apply.includes('model.endUpdate();'), '一次撤销');
  assert.ok(apply.includes('reportConceptItems();'), '松手立刻报参考层');
  assert.ok(BRIDGE.includes("dot.className = 'lw-poly-handle';") || BRIDGE.includes('lw-poly-handle'));
});

test('参考层绘制：2D 画椭圆 / 多边形，3D 铺椭圆 / 多边形薄片', () => {
  assert.ok(VIEW2D.includes("if (item.shape === 'ellipse') {"));
  assert.ok(VIEW2D.includes('<ellipse cx='));
  assert.ok(VIEW2D.includes('<polygon points='));
  assert.ok(VIEW3D.includes('function overlayEllipsePoints('));
  assert.ok(VIEW3D.includes('function addOverlayPanel('));
  assert.ok(VIEW3D.includes("if (item.shape === 'ellipse') {"));
  // 矩形分支仍在（参考层不可选口径不变）
  assert.ok(VIEW2D.includes('const rects = [];'));
});
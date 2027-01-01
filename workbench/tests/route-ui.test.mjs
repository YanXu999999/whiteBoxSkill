// 网状路线界面层（2026-12-26 改版）：面板渲染（体验页放置按钮 / 类型过滤 / 节点与线段属性卡）+
// 2D / 3D 视图与主控的源码契约 + 路线标签避让纯函数 + 路线主题色与样式。
// 数据层纯函数（增删改 / 校验 / 迁移）由 route-graph.test.mjs 与 routes.test.mjs 覆盖；
// 2D / 3D 交互细契约由 route2d-graph.test.mjs / route3d-graph.test.mjs 覆盖；这里锁面板与主控接线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ROUTE_NODE_KINDS, ROUTE_EMOTION_WORDS,
  findRouteNode, edgeKindOf, routeNodeAreaId,
} from '../src/shared/route-graph.js';
import { ROUTE_FILTERS, visibleRouteGraph } from '../src/renderer/route-graph-view.js';
import { GUIDE_DEFAULT_CATEGORIES } from '../src/shared/guides.js';
import { buildModel } from '../src/shared/model.js';
import { sideHtml, terrainContentHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_WORKSPACE_STAGE } from '../src/renderer/stages.js';
import { placeRouteNameLabel, routeLabelRect, routeLabelTextWidth } from '../src/renderer/view2d.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const FIXTURE = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const V2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const V3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const PANELS = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function between(src, from, to) {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, '找不到区段：' + from);
  return src.slice(a, b);
}

function routeDoc() { return clone(FIXTURE); } // L01 夹具已是新结构（routeNodes + routeEdges）

/** 与 renderer/main.js 的 buildRouteGraph 同形：给 2D / 3D / 面板用的带坐标高度 / 区域 / 线段类型的模型。 */
function withRouteGraph(doc, filter = 'all', model = buildModel(doc)) {
  const { nodes, edges } = visibleRouteGraph(doc, filter);
  model.routeNodes = nodes.map((node) => {
    const p = Array.isArray(node.pos) ? node.pos : [NaN, NaN];
    return {
      id: String(node.id || ''),
      kind: String(node.kind || 'main'),
      name: String(node.name || ''),
      x: Number(p[0]),
      y: Number(p[1]),
      z: Number.isFinite(Number(node.z)) ? Number(node.z) : 0,
      start: node.start === true,
      end: node.end === true,
      emotion: (Array.isArray(node.emotion) ? node.emotion : [])
        .map((row) => ({ label: String((row && row.label) || '').trim() }))
        .filter((row) => row.label),
      areaId: routeNodeAreaId(doc, node.id),
    };
  });
  model.routeEdges = edges.map((edge) => {
    const a = findRouteNode(doc, edge.a);
    const b = findRouteNode(doc, edge.b);
    return {
      id: String(edge.id || ''),
      a: String(edge.a || ''),
      b: String(edge.b || ''),
      oneWay: edge.oneWay === true,
      kind: edgeKindOf(a && a.kind, b && b.kind),
    };
  });
  model.routes = model.routeNodes.length;
  return model;
}

function ctxFor(doc, selection, extra = {}) {
  return {
    model: withRouteGraph(doc), doc, selection,
    selected: selection ? [selection] : [],
    stage: stageByNo(DEFAULT_WORKSPACE_STAGE),
    validation: { status: 'idle', at: '', message: '' },
    ...extra,
  };
}

// ---- 面板：左栏体验页放置区 + 右栏节点 / 线段属性卡 ----

test('左栏体验页「路线节点」区：四种放置按钮（类型色点走主题变量）+ 三档过滤；工具 / 过滤状态回显', () => {
  const doc = routeDoc();
  const html = terrainContentHtml(ctxFor(doc, null, { railTab: 'exp' }));
  assert.match(html, /class="terrain-cat exp-route"/);
  assert.match(html, /路线节点/);
  // 四种放置按钮：data-action="route-tool-place" data-kind=四种类型；左栏紧凑短名（主线 / 支路 / 毛细 / 特殊）
  const shortLabel = { main: '主线', secondary: '支路', capillary: '毛细', special: '特殊' };
  assert.equal((html.match(/data-action="route-tool-place"/g) || []).length, 4);
  assert.equal((html.match(/<span class="route-row-dot"/g) || []).length, 4);
  for (const kind of ROUTE_NODE_KINDS) {
    assert.match(html, new RegExp('data-action="route-tool-place"\\s+data-kind="' + kind.value + '" aria-pressed="false"'), kind.value);
    assert.match(html, new RegExp('>\\s*' + shortLabel[kind.value] + '<\\/button>'), kind.value);
    assert.match(html, new RegExp('var\\(--canvas-route-' + kind.value + '\\)'), '类型色点走主题变量：' + kind.value);
  }
  // 五档过滤（ROUTE_FILTERS：全部 / 主线 / 支路 / 毛细 / 特殊），默认 all 选中
  assert.equal((html.match(/data-action="route-filter"/g) || []).length, 5);
  for (const row of ROUTE_FILTERS) {
    assert.match(html, new RegExp('data-action="route-filter"\\s+data-value="' + row.value + '" aria-pressed="' + (row.value === 'all' ? 'true' : 'false') + '">' + row.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '<\\/button>'), row.value);
  }
  assert.doesNotMatch(html, /route-picking-tip/, '没在连线时不显示连线提示');
  // 旧路线清单 / 旧动作已退役
  for (const old of ['route-new', 'route-select', 'route-field', 'route-node-up', 'route-node-down',
    'route-node-remove', 'route-pick-toggle', 'route-undo-node', 'route-clear']) {
    assert.equal(html.includes('data-action="' + old + '"'), false, '旧动作已删：' + old);
  }

  // 放节点工具激活：对应类型按钮 on + aria-pressed="true"
  const placing = terrainContentHtml(ctxFor(doc, null, {
    railTab: 'exp', routeTool: { mode: 'place', kind: 'secondary', fromNodeId: '' },
  }));
  assert.match(placing, /class="btn tiny route-place-btn on" type="button" data-action="route-tool-place"\s+data-kind="secondary" aria-pressed="true"/);
  assert.match(placing, /class="btn tiny route-place-btn" type="button" data-action="route-tool-place"\s+data-kind="main" aria-pressed="false"/);
  assert.equal((placing.match(/route-place-btn on/g) || []).length, 1);

  // 过滤档激活：对应按钮 on + aria-pressed="true"
  const filtered = terrainContentHtml(ctxFor(doc, null, { railTab: 'exp', routeFilter: 'main' }));
  assert.match(filtered, /class="btn tiny ghost route-filter-btn on" type="button" data-action="route-filter"\s+data-value="main" aria-pressed="true"/);
  assert.match(filtered, /class="btn tiny ghost route-filter-btn" type="button" data-action="route-filter"\s+data-value="all" aria-pressed="false"/);

  // 连线中：显示连线提示
  const connecting = terrainContentHtml(ctxFor(doc, null, {
    railTab: 'exp', routeTool: { mode: 'connect', kind: 'main', fromNodeId: 'N2' },
  }));
  assert.match(connecting, /class="route-picking-tip"/);
  assert.match(connecting, /连线中/);
});

test('右栏选中路线节点：名称 / 四种类型 / 起终点 / 位置与区域 / 情绪词五档 + 自定义 / 拉线加引导删除跳转', () => {
  const doc = routeDoc();
  const html = sideHtml(ctxFor(doc, { type: 'route-node', id: 'N2' }));
  assert.match(html, /<section class="panel route-panel" data-route-node="N2" data-route-kind="main"/);
  assert.match(html, /主路 2[\s\S]*?route-kind-tag">主线节点<\/span>[\s\S]*?<code>N2<\/code>/);
  assert.match(html, /data-action="route-jump" data-type="route-node" data-id="N2"/);
  assert.match(html, /节点名称/);
  assert.match(html, /data-action="route-node-field" data-field="name" data-id="N2"[\s\S]{0,90}value="主路 2"/);
  assert.match(html, /data-action="route-node-field" data-field="kind" data-id="N2" aria-label="节点类型"/);
  for (const kind of ROUTE_NODE_KINDS) {
    assert.match(html, new RegExp('<option value="' + kind.value + '"' + (kind.value === 'main' ? ' selected' : '') + '>' + kind.label + '<\\/option>'), kind.value);
  }
  assert.match(html, /data-action="route-node-field" data-field="start" data-id="N2"\/>\s*起点/);
  assert.match(html, /data-action="route-node-field" data-field="end" data-id="N2"\/>\s*终点/);
  // 区域按位置算：N2 (46,0) 在 A2；N5 (46,-14) 不在任何区域
  assert.match(html, /位置 x=46, y=0, z=[\d.-]+ · 区域 A2/);
  const node5 = sideHtml(ctxFor(doc, { type: 'route-node', id: 'N5' }));
  assert.match(node5, /data-route-node="N5" data-route-kind="secondary"/);
  assert.match(node5, /位置 x=46, y=-14, z=[\d.-]+ · 未归属区域/);
  // 起点 / 终点勾选态回显
  const node1 = sideHtml(ctxFor(doc, { type: 'route-node', id: 'N1' }));
  assert.match(node1, /data-action="route-node-field" data-field="start" data-id="N1" checked\/>\s*起点/);
  const node4 = sideHtml(ctxFor(doc, { type: 'route-node', id: 'N4' }));
  assert.match(node4, /data-action="route-node-field" data-field="end" data-id="N4" checked\/>\s*终点/);
  // 情绪词：五档下拉 + 当前词选中 + 自定义输入框 + 删除 + 添加
  assert.match(html, /class="route-emotion-row" data-route-emotion="0"/);
  assert.match(html, /data-action="route-node-emotion-label" data-id="N2" data-index="0" aria-label="情绪词"/);
  for (const word of ROUTE_EMOTION_WORDS) assert.match(html, new RegExp('<option value="' + word + '"(?: selected)?>' + word + '<\\/option>'));
  assert.match(html, /<option value="紧张" selected>紧张<\/option>/);
  assert.match(html, /data-action="route-node-emotion-custom" data-id="N2" data-index="0"[\s\S]{0,80}value=""/);
  assert.match(html, /data-action="route-node-emotion-remove" data-id="N2" data-index="0"/);
  assert.match(html, /data-action="route-node-emotion-add" data-id="N2"/);
  assert.match(html, /＋ 情绪词/);
  assert.doesNotMatch(html, /data-field="value"|route-emotion-value|emo\.value/, '情绪只记词，不写强度字段');
  assert.doesNotMatch(html, /<option value="[1-5]"[^>]*>[1-5]<\/option>/, '情绪下拉只有词，没有强度数字');
  // 拉线 / 加引导 / 删除
  assert.match(html, /data-action="route-node-connect" data-id="N2"/);
  assert.match(html, /data-action="route-node-add-guide" data-id="N2"/);
  assert.match(html, /data-action="route-node-delete" data-id="N2"/);
  assert.match(html, /删除节点/);

  // 自定义词：回填在自定义选项与输入框里
  const custom = routeDoc();
  custom.routeNodes[1].emotion = [{ label: '紧张' }, { label: '自定义词' }];
  const customHtml = sideHtml(ctxFor(custom, { type: 'route-node', id: 'N2' }));
  assert.match(customHtml, /<option value="自定义词" selected>自定义词（自定义）<\/option>/);
  assert.match(customHtml, /data-action="route-node-emotion-custom" data-id="N2" data-index="1"[\s\S]{0,90}value="自定义词"/);
});

test('右栏选中路线线段：类型 / 方向 / 切换单向 / 反转（双向时置灰）/ 删除 / 跳转', () => {
  const doc = routeDoc();
  // E4: N2(main) — N5(secondary) → 画法取更细的 secondary
  const html = sideHtml(ctxFor(doc, { type: 'route-edge', id: 'E4' }));
  assert.match(html, /<section class="panel route-panel" data-route-edge="E4" data-route-kind="secondary"/);
  assert.match(html, /线段[\s\S]*?route-kind-tag">支线节点<\/span>[\s\S]*?<code>E4<\/code>/);
  assert.match(html, /data-action="route-jump" data-type="route-edge" data-id="E4"/);
  assert.match(html, /支线节点 · 双向 · N2 → N5/);
  assert.match(html, /data-action="route-edge-oneway" data-id="E4"/);
  assert.match(html, /改成单向（T）/);
  assert.match(html, /data-action="route-edge-reverse" data-id="E4" disabled/);
  assert.match(html, /data-action="route-edge-delete" data-id="E4"/);
  assert.match(html, /删除线段/);

  const oneWayDoc = routeDoc();
  oneWayDoc.routeEdges[3].oneWay = true;
  const oneWayHtml = sideHtml(ctxFor(oneWayDoc, { type: 'route-edge', id: 'E4' }));
  assert.match(oneWayHtml, /支线节点 · 单向 · N2 → N5/);
  assert.match(oneWayHtml, /改成双向（T）/);
  assert.match(oneWayHtml, /data-action="route-edge-reverse" data-id="E4"\s+title=/);
  assert.doesNotMatch(oneWayHtml, /data-action="route-edge-reverse" data-id="E4" disabled/);
});

// ---- 2D / 3D 源码契约 ----

test('view2d：网状路线（节点 + 线段）：直线发光光带 + 中点圆点 / 箭头 + 起终点环 + 节点两行文字；可点选', () => {
  assert.match(V2, /import \{ routeNodeKindStyle, routeNodeTitle, routeNodeDetail \} from '\.\/route-graph-view\.js';/);
  assert.match(V2, /import \{ edgeKindOf \} from '\.\.\/shared\/route-graph\.js';/);
  assert.match(V2, /function paintRoutes\(sel\)/);
  const paint = between(V2, 'function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.doesNotMatch(paint, /routeList/, '不再读 model.routeList');
  assert.match(paint, /data-ref="route-edge:/);
  assert.match(paint, /data-ref="route-node:/);
  assert.match(paint, /class="s2-route-edge-hit"/);
  assert.match(paint, /Math\.max\(12, st\.width2d \+ 8\)/, '线段命中带宽 max(12, width2d+8)');
  assert.match(paint, /class="s2-route-edge-glow"/);
  assert.match(paint, /class="s2-route-edge-line"/);
  assert.match(paint, /stroke="\$\{color\}" stroke-opacity="\$\{st\.opacity2d\}"/);
  assert.match(paint, /class="s2-route-edge-mid"/, '双向线段中点画圆点');
  assert.match(paint, /class="s2-route-edge-arrow"/, '单向线段中点画箭头');
  assert.match(paint, /class="s2-route-start-ring"/, '起点绿环');
  assert.match(paint, /class="s2-route-end-ring"/, '终点红环');
  assert.match(paint, /class="s2-route-node-dot"/);
  assert.match(paint, /Math\.max\(10, st\.nodeRadius2d \+ 6\)/, '节点命中圆半径 max(10, nodeRadius2d+6)');
  assert.match(paint, /class="s2-route-node-title"/);
  assert.match(paint, /class="s2-route-node-detail"/);
  assert.match(paint, /const showDetail = active \|\| hovered;/, '节点第二行只在选中 / 悬停时画');
  assert.doesNotMatch(paint, /polyline|<path/, '线段是两节点之间的直线');
  assert.doesNotMatch(paint, /emo\.value/, '没有强度数字字段');
  assert.match(paint, /ink\('select'\) \|\| color/, '选中节点圈走主题色');
  assert.doesNotMatch(paint, /snapshot\(|commitEdit\(/, '画布不碰编辑 / 快照');
});

// ---- 2D 路线标签避让纯函数（标签描边 / 避让估算，仍由 view2d 导出）----

function rectHit(a, b) {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

const LABEL_EDGE = 4;
function assertInCanvas(r, w, h) {
  assert.ok(r.x0 >= LABEL_EDGE && r.y0 >= LABEL_EDGE && r.x1 <= w - LABEL_EDGE && r.y1 <= h - LABEL_EDGE,
    '标签出画布：' + JSON.stringify(r));
}

test('2D 路线名避让：首节点挂情绪词时，路线名不压情绪词、紧挨首节点且不出画布', () => {
  const fs = 12.5;
  const r = 5.2;
  const emotion = routeLabelRect('middle', 400, 300 - r - 5, '放松', fs);
  const place = placeRouteNameLabel({
    first: [400, 300], radius: r, text: '主路：入口→出口', fontSize: fs,
    viewW: 900, viewH: 600, obstacles: [emotion],
  });
  assert.ok(place && place.anchor === 'start');
  assert.equal(rectHit(place.rect, emotion), false, '路线名压到了情绪词：' + JSON.stringify({ place: place.rect, emotion }));
  assertInCanvas(place.rect, 900, 600);
  assert.ok(Math.abs(place.x - 400) < 40 && Math.abs(place.y - 300) < 40, '应紧挨首节点：' + JSON.stringify({ x: place.x, y: place.y }));
});

test('2D 路线名避让：首节点在画布外时，路线名夹回可见画布内且不压情绪词', () => {
  const fs = 12.5;
  const r = 5.2;
  const obstacles = [
    routeLabelRect('middle', 100, 200 - r - 5, '放松', fs),
    routeLabelRect('middle', 140, 260 - r - 5, '紧张', fs),
  ];
  const place = placeRouteNameLabel({
    first: [-500, 200], radius: r, text: '屏外起点路线', fontSize: fs,
    viewW: 640, viewH: 480, obstacles,
  });
  assert.ok(place);
  assertInCanvas(place.rect, 640, 480);
  for (const o of obstacles) assert.equal(rectHit(place.rect, o), false, '压到了障碍：' + JSON.stringify(o));
});

test('2D 路线名避让：相邻路线首节点的情绪词上下贴得近时，路线名绕开两者', () => {
  const fs = 12.5;
  const r = 5.2;
  const obstacles = [
    routeLabelRect('middle', 400, 300 - r - 5, '放松', fs),
    routeLabelRect('middle', 400, 322 - r - 5, '紧张', fs),
    { x0: 400 - r, x1: 400 + r, y0: 300 - r, y1: 300 + r },
    { x0: 400 - r, x1: 400 + r, y0: 322 - r, y1: 322 + r },
  ];
  const place = placeRouteNameLabel({
    first: [400, 300], radius: r, text: '主路：入口→出口', fontSize: fs,
    viewW: 900, viewH: 600, obstacles,
  });
  assert.ok(place);
  assertInCanvas(place.rect, 900, 600);
  for (const o of obstacles) assert.equal(rectHit(place.rect, o), false, '压到了障碍：' + JSON.stringify(o));
});

test('路线标签估算宽度不小于实测（12.5px / 600）：避让不会漏判重叠', () => {
  const fs = 12.5;
  // 实测 getBoundingClientRect 宽度（Windows · 应用字体栈 · Chrome/Electron）
  assert.ok(routeLabelTextWidth('放松', fs) >= 27.5);
  assert.ok(routeLabelTextWidth('主路：入口→出口', fs) >= 98.78);
  assert.ok(routeLabelTextWidth('Main Route 01', fs) >= 80.78);
  assert.ok(routeLabelTextWidth('好奇·紧张·放松·压迫·安全', fs) >= 139.56);
});

test('style.css：2D 节点文字描边 1.5px + paint-order: stroke；字号由 view2d 给（CSS 不设 font-size）；画布不再内联 3px 描边', () => {
  const block = between(CSS, '.s2-route-node-title, .s2-route-node-detail {', '}');
  const m = /stroke-width:\s*([\d.]+)px/.exec(block);
  assert.ok(m && Number(m[1]) === 1.5, '节点文字描边 1.5px：' + (m && m[0]));
  assert.match(block, /paint-order:\s*stroke/);
  assert.match(block, /stroke:\s*var\(--canvas-bg\)/);
  assert.doesNotMatch(block, /font-size\s*:/, '字号由 view2d 按缩放给，CSS 不设 font-size');
  const paint = between(V2, 'function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.doesNotMatch(paint, /stroke-width="3"/, '画布标签不再内联 3px 描边');
  assert.match(paint, /const showDetail = active \|\| hovered;/, '节点第二行文字只在选中 / 悬停时画');
  assert.match(paint, /font-size="\$\{f\(labelFontSize\)\}"/, '节点第一行字号由 view2d 按 --fs-scale 给');
});

test('view2d：路线工具（落点 / 连线 / 节点拖动）+ 连线动效 API；旧路线选点退役', () => {
  const pick = between(V2, 'function routePickPoint(sx, sy, noSnap) {', '/** 量尺图层');
  assert.match(pick, /pickSnap\(visibleSnapPoints\(\), \(c\) => worldToScreen\(c\.x, c\.y\), sx, sy, 12\)/);
  assert.match(pick, /snap\(wx, step\)/);
  assert.match(pick, /snapOn \? \(model\.snap \|\| 0\.1\) : 0/);
  const down = between(V2, "svg.addEventListener('pointerdown', (event) => {", "svg.addEventListener('pointermove'");
  const patrolAt = down.indexOf('if (patrolPicking && event.button === 0)');
  const routeAt = down.indexOf('if (event.button === 0 && routeTool.active');
  const gizmoAt = down.indexOf('const gizmoHit = event.button === 0');
  assert.ok(patrolAt >= 0 && routeAt > patrolAt && routeAt < gizmoAt, '路线工具排在 gizmo / 工具 / 选中之前');
  assert.match(down.slice(routeAt, gizmoAt), /callbacks\.onRoutePointer\(\{/);
  assert.match(down.slice(routeAt, gizmoAt), /pos,/);
  assert.match(down.slice(routeAt, gizmoAt), /hitRef,/);
  assert.match(down.slice(routeAt, gizmoAt), /mods: \{ shift: Boolean\(event\.shiftKey\), ctrl: Boolean\(event\.ctrlKey\), alt: Boolean\(event\.altKey\) \}/);
  assert.match(V2, /setRouteTool\(next\)/);
  assert.match(V2, /setRouteAnim\(next\)/);
  assert.match(V2, /routeAnimProgress/);
  assert.doesNotMatch(V2, /routePicking/, '旧路线选点已退役');
  assert.doesNotMatch(V2, /routeList/, '不再读 model.routeList');
  assert.match(V2, /if \(routeTool\.active\) \{ event\.preventDefault\(\); return; \}/, '双击不误触双击选中');
});

test('view3d：网状路线（节点 + 线段）贴地发光飘带 / 虚线 / 中点圆点箭头 / 起终点环 / 命中体 / 可点选', () => {
  assert.match(V3, /import \{ routeNodeKindStyle, routeNodeTitle, routeNodeDetail \} from '\.\/route-graph-view\.js';/);
  assert.match(V3, /import \{ routeEdgeSurfacePath \} from '\.\/route-surface\.js';/);
  assert.doesNotMatch(V3, /route-view\.js|model\.routeList/, '旧路线曲线 / routeList 已退役');
  const build = between(V3, 'function buildRoutes() {', '/** 停掉连线动效');
  assert.match(build, /Array\.isArray\(model\.routeNodes\)/, '读 model.routeNodes');
  assert.match(build, /Array\.isArray\(model\.routeEdges\)/, '读 model.routeEdges');
  assert.match(build, /routeNodeKindStyle\(edge\.kind\)/, '线段类型取 main 算好的 edge.kind');
  assert.match(build, /ink\(st\.paletteKey\) \|\| ink\('fg'\)/, '颜色只取调色板 route-* 键');
  assert.match(build, /const path = routeEdgeThreePath\(edge\);/, '每条线段先算贴地折线');
  assert.match(build, /routeRibbonGeometry\(path, st\.width3d, \{ dashed: st\.dashed, dashWidth: st\.width3d, profile: profiles\.body \}\)/, '光带内芯（特殊类型走虚线）');
  assert.match(build, /routeRibbonGeometry\(path, glowWidth, \{ dashed: st\.dashed, dashWidth: st\.width3d, profile: profiles\.glow \}\)/, '加色宽光晕');
  assert.match(build, /THREE\.AdditiveBlending/, '光晕加色混合');
  assert.match(build, /edge\.oneWay === true/, '单向多中点箭头');
  assert.match(build, /const mid = routePathMidFrame\(path\);/, '中点在贴地折线弧长一半处');
  assert.match(build, /geo\.setIndex\(\[0, 1, 2\]\);/, '单向中点三角箭头');
  assert.match(build, /new THREE\.CircleGeometry\(r, 28\)/, '双向中点扁圆点');
  assert.match(build, /node\.start === true/, '起点环');
  assert.match(build, /node\.end === true/, '终点环');
  assert.match(build, /ink\('ok'\)/, '起点绿环走主题色');
  assert.match(build, /ink\('bad'\)/, '终点红环走主题色');
  assert.match(build, /type: 'route-node', id: String\(node\.id\)/, '节点 ref = route-node:节点 id');
  assert.match(build, /type: 'route-edge', id: String\(edge\.id\)/, '线段 ref = route-edge:线段 id');
  assert.match(build, /Math\.max\(0\.75, r \+ 0\.45\)/, '节点不可见命中球半径 ≥ 0.75 m');
  assert.match(build, /routePathTubeGeometry\(path, 0\.35\), hitMat\)/, '线段不可见命中管半径 0.35 m，沿贴地折线');
  assert.match(build, /routeHit: true/, '命中体打标');
  assert.match(build, /dot\.raycast = \(\) => \{\};/, '可见路线网格不参与常规拾取（命中体负责点选）');
  assert.match(V3, /buildLights\(\);\n    buildRoutes\(\);/);
  const setPal = between(V3, 'setPalette(next) {', 'setModel(nextModel');
  assert.match(setPal, /buildRoutes\(\);/, '换主题重画路线颜色');
  assert.match(V3, /if \(selection\.type === 'route-node'\)/, '3D 选中节点外圈');
  assert.match(V3, /if \(selection\.type === 'route-edge'\)/, '3D 选中线段加粗高亮');
});

test('main：路线图模型（节点贴地 / 类型过滤 / edge.kind）、工具状态机、编辑事务与事件接线', () => {
  // 1) 模型：buildRouteGraph 读可见图，节点高度 routeNodeZOf（入库 z 优先，否则按落点最高可落面），线段类型 edgeKindOf
  assert.match(MAIN, /routeTool: \{ active: false, mode: '', kind: 'main', fromNodeId: '' \}/);
  const build = between(MAIN, 'function buildRouteGraph(doc) {', 'function placementZFor(area) {');
  assert.match(build, /const \{ nodes, edges \} = visibleRouteGraph\(doc, state\.routeFilter\);/);
  assert.match(build, /z: routeNodeZOf\(node\)/);
  assert.match(build, /areaId: routeNodeAreaId\(doc, node\.id\)/);
  assert.match(build, /kind: edgeKindOf\(a && a\.kind, b && b\.kind\)/);
  assert.match(build, /oneWay: edge\.oneWay === true/);
  assert.match(MAIN, /state\.model\.routeNodes = routeGraph\.nodes;/);
  assert.match(MAIN, /state\.model\.routeEdges = routeGraph\.edges;/);
  assert.match(MAIN, /state\.model\.routes = routeGraph\.nodes\.length;/);

  const ground = between(MAIN, 'function routeGroundZAt(x, y) {', 'function routeSurfaceCandidatesAt(x, y) {');
  assert.match(ground, /walkableTopFor\(area, li, rect\)/);
  assert.match(ground, /walkableTopFor\(null, li, rect\)/);
  assert.match(ground, /areaIdAtPos\(state\.doc, \[x, y\]\)/);
  const cands = between(MAIN, 'function routeSurfaceCandidatesAt(x, y) {', 'function routeNodeGroundZ(x, y) {');
  assert.match(cands, /routeSurfaceCandidates\(\(state\.model && state\.model\.shapes\) \|\| \[\], x, y\)/);
  const nodeGround = between(MAIN, 'function routeNodeGroundZ(x, y) {', 'function routeNodeZOf(node) {');
  assert.match(nodeGround, /if \(state\.levelFilter >= 0\) \{/);
  assert.match(nodeGround, /const pool = cands\.filter\(\(c\) => c\.levelIndex === state\.levelFilter\);/);
  assert.match(nodeGround, /Math\.max\(\.\.\.pool\.map\(\(c\) => Number\(c\.z\)\)\)/);
  assert.match(nodeGround, /return routeGroundZAt\(x, y\);/);
  assert.match(nodeGround, /Math\.abs\(best\.z - base\) <= 2\.5/, '没选楼层时取够得着（≤ 2.5 m）的候选');
  const nodeZ = between(MAIN, 'function routeNodeZOf(node) {', 'function buildRouteGraph(doc) {');
  assert.match(nodeZ, /const z = Number\(node && node\.z\);/);
  assert.match(nodeZ, /if \(Number\.isFinite\(z\)\) return z;/);
  assert.match(nodeZ, /return Number\.isFinite\(x\) && Number\.isFinite\(y\) \? routeNodeGroundZ\(x, y\) : 0;/);

  // 2) 工具状态机：放节点 / 连线 / 过滤 / 结束
  assert.match(MAIN, /const ROUTE_TOL = 1;/);
  const active = between(MAIN, 'function routeToolActive() {', '/** 把工具状态推给两个视图');
  assert.match(active, /currentMode\(\) === 'whitebox' && state\.railTab === 'exp'/);
  const push = between(MAIN, 'function pushRouteTool() {', '/** 工具还站得住吗');
  assert.match(push, /const tool = \{ \.\.\.state\.routeTool, active: routeToolActive\(\) \};/);
  assert.match(push, /view2d\.setRouteTool\(tool\)/);
  assert.match(push, /view3d\.setRouteTool\(tool\)/);
  const still = between(MAIN, 'function routeToolStillValid() {', 'function setRouteTool(next) {');
  assert.match(still, /findRouteNode\(state\.doc, state\.routeTool\.fromNodeId\)/);
  const setTool = between(MAIN, 'function setRouteTool(next) {', 'function endRouteTool(opts = {}) {');
  assert.match(setTool, /if \(state\.routeTool\.mode !== 'connect'\) state\.routeTool\.fromNodeId = '';/);
  assert.match(setTool, /if \(!state\.routeTool\.mode\) state\.routeLastNodeId = '';/);
  assert.match(setTool, /pushRouteTool\(\);/);
  assert.match(setTool, /renderToolRail\(\);/);
  assert.match(setTool, /renderViewbar\(\);/);
  const endTool = between(MAIN, 'function endRouteTool(opts = {}) {', '/** 进路线工具前把别的画布模式让开。');
  assert.match(endTool, /state\.routeTool = \{ \.\.\.state\.routeTool, mode: '', fromNodeId: '' \};/);
  assert.match(endTool, /state\.routeLastNodeId = '';/);
  assert.match(endTool, /pushRouteTool\(\);/);
  const clearModes = between(MAIN, 'function clearCanvasModesForRoute() {', '/** 进入「放节点」工具');
  assert.match(clearModes, /if \(state\.tool\) cancelTool\(\);/);
  assert.match(clearModes, /setMeasureMode\(false, \{ silent: true \}\)/);
  assert.match(clearModes, /endPatrolPick\(\{ silent: true \}\)/);
  assert.match(clearModes, /endGuidePicks\(\{ silent: true \}\)/);
  const place = between(MAIN, 'function startRoutePlace(kind) {', '/** 选中节点按 R');
  assert.match(place, /ROUTE_NODE_KIND_VALUES\.includes\(String\(kind\)\) \? String\(kind\) : 'main'/);
  assert.match(place, /if \(state\.routeTool\.mode === 'place' && state\.routeTool\.kind === k\) \{ endRouteTool\(\); return; \}/, '再点同一按钮 = 退出');
  assert.match(place, /setRouteTool\(\{ mode: 'place', kind: k, fromNodeId: '' \}\);/);
  const connect = between(MAIN, 'function startRouteConnect(nodeId) {', '/** 类型过滤：');
  assert.match(connect, /const node = findRouteNode\(state\.doc, nodeId\);/);
  assert.match(connect, /setRouteTool\(\{ mode: 'connect', fromNodeId: String\(nodeId\) \}\);/);
  assert.match(connect, /select\(\{ type: 'route-node', id: String\(nodeId\) \}\);/);
  const filter = between(MAIN, 'function setRouteFilter(value) {', '/** 每次编辑后立刻校验');
  assert.match(filter, /ROUTE_FILTER_VALUES\.includes\(String\(value\)\) \? String\(value\) : 'all'/);
  assert.match(filter, /state\.routeFilter = next;/);
  assert.match(filter, /rebuild\(\);/);
  assert.match(filter, /renderAll\(\);/);

  // 2.1) Ctrl / Alt 快捷放置只认体验页：切左栏切页 / 切模式 / 整体重绘都要把激活态同步给视图。
  const railTab = between(MAIN, 'function setRailTab(next) {', '/** 正在输入的「进行中备注」');
  assert.match(railTab, /if \(tab !== 'exp' && state\.routeTool\.mode\) endRouteTool\(\{ silent: true \}\);/, '离开体验页收掉路线工具');
  assert.match(railTab, /pushRouteTool\(\);/, '切页签后立刻同步视图激活态');
  const renderAllSeg = between(MAIN, 'function renderAll() {', 'function renderTopbar() {');
  assert.match(renderAllSeg, /pushRouteTool\(\);/, '整体重绘补推激活态');
  const skeleton = between(MAIN, 'function setSkeletonMode(on) {', 'function renderSkeletonWarn() {');
  assert.match(skeleton, /if \(state\.routeTool\.mode\) endRouteTool\(\{ silent: true \}\);/, '进骨架模式收掉路线工具');

  // 3) 编辑事务 / 校验 / 连线动效
  const check = between(MAIN, 'function routeCheckAfterEdit() {', '/** 一次编辑');
  assert.match(check, /routeProblems\(state\.doc\)\.concat\(routeGateProblems\(state\.doc\)\)/);
  assert.match(check, /routeEmotionGate\(state\.doc\)/);
  assert.match(check, /情绪词还缺「紧张」或「压迫」/);
  assert.match(check, /情绪词还缺「放松」/);
  const edit = between(MAIN, 'function applyRouteEdit(fn, opts = {}) {', '/** 新线段从起点长到终点');
  assert.match(edit, /snapshot\(\);/);
  assert.match(edit, /state\.doc = JSON.parse\(before\);/);
  assert.match(edit, /state\.history\.pop\(\);/);
  assert.match(edit, /state\.dirty = true;/);
  assert.match(edit, /commitEdit\(\);/);
  assert.match(edit, /renderAll\(\);/);
  assert.match(edit, /routeCheckAfterEdit\(\);/);
  assert.match(edit, /return \{ ok: true, unchanged: true \};/);
  const anim = between(MAIN, 'function playRouteAnim(edgeIds) {', '/** 画布给的落点');
  assert.match(anim, /view2d\.setRouteAnim\(anim\)/);
  assert.match(anim, /view3d\.setRouteAnim\(anim\)/);
  assert.match(anim, /setTimeout\(/);
  assert.match(anim, /}, 320\);/);
  assert.match(anim, /view2d\.setRouteAnim\(null\)/);

  // 4) 画布指针 / 放节点 / 连线 / 拖节点 / 删除
  const ptrPos = between(MAIN, 'function routePointerPos3(pos) {', '/** 画布左键');
  assert.match(ptrPos, /routeNodeGroundZ\(x, y\)/, '2D 落点高度按当前楼层地面算');
  const pointer = between(MAIN, 'function onRoutePointer(payload) {', '/** 放一个节点');
  assert.match(pointer, /if \(!routeToolActive\(\)\) return;/, '不在体验页一律不放节点 / 引导（双保险）');
  assert.match(pointer, /if \(mods\.alt\) \{ placeGuideAtPointer\(pos\); return; \}/);
  assert.match(pointer, /if \(tool\.mode === 'connect' && !mods\.ctrl\) \{ routeConnectAt\(pos, tool\.fromNodeId\); return; \}/);
  assert.match(pointer, /const kind = mods\.ctrl \? 'main' : \(tool\.mode === 'place' \? tool\.kind : ''\);/);
  assert.match(pointer, /if \(kind\) \{ routePlaceAt\(pos, kind\); return; \}/);
  assert.match(pointer, /select\(payload\.hitRef \|\| null\);/);
  const placeAt = between(MAIN, 'function routePlaceAt(pos, kind) {', '/** 连线：');
  assert.match(placeAt, /resolvePlaceTarget\(doc, \[x, y, z\], ROUTE_TOL, routeNodeZOf\)/);
  assert.match(placeAt, /createRouteNode\(d, \{ kind, pos: \[x, y\], z \}\)/);
  assert.match(placeAt, /insertNodeIntoEdge\(d, made\.id, hit\.edgeId\)/);
  assert.match(placeAt, /connectNodes\(d, prev, made\.id, \{ tol: ROUTE_TOL, zOf: routeNodeZOf \}\)/);
  assert.match(placeAt, /playRouteAnim\(out\.createdEdgeIds\)/);
  const connectAt = between(MAIN, 'function routeConnectAt(pos, fromId) {', '/** 拖动节点');
  assert.match(connectAt, /const kind = String\(\(from && from\.kind\) \|\| 'main'\);/);
  assert.match(connectAt, /resolvePlaceTarget\(state\.doc, \[x, y, z\], ROUTE_TOL, routeNodeZOf, \{ exceptNodeIds: \[fromId\] \}\)/);
  assert.match(connectAt, /connectNodes\(d, fromId, targetId, \{ tol: ROUTE_TOL, zOf: routeNodeZOf \}\)/);
  assert.match(connectAt, /if \(hit\.mode === 'node'\) \{/);
  assert.match(connectAt, /endRouteTool\(\); \/\/ 连到已有节点：一次一连/);
  const drag = between(MAIN, 'function onRouteNodeDrag(nodeId, phase, pos) {', '/** 删掉选中的节点');
  assert.match(drag, /if \(phase === 'start'\) \{/);
  assert.match(drag, /state\.routeDrag = \{ nodeId: id \};/);
  assert.match(drag, /if \(phase === 'cancel'\) \{/);
  assert.match(drag, /if \(phase === 'move'\) \{/);
  assert.match(drag, /setRouteNodePos\(state\.doc, id, \[x, y\]\);/);
  assert.match(drag, /setRouteNodeZ\(state\.doc, id, z\);/);
  assert.match(drag, /view3d\.setModel\(state\.model, state\.selection, \{ keepCamera: true \}\);/);
  assert.match(drag, /if \(phase !== 'end'\) return;/);
  assert.match(drag, /resolvePlaceTarget\(state\.doc, at, ROUTE_TOL, routeNodeZOf, \{ exceptNodeIds: \[id\] \}\)/);
  assert.match(drag, /if \(hit\.mode === 'edge'\) insertNodeIntoEdge\(state\.doc, id, hit\.edgeId\);/);
  assert.match(drag, /routeCheckAfterEdit\(\);/);
  const del = between(MAIN, 'function deleteRouteSelection() {', '// ---- 面板动作 ----');
  assert.match(del, /if \(sel\.type === 'route-node'\) \{/);
  assert.match(del, /removeRouteNode\(d, id\)/);
  assert.match(del, /if \(sel\.type === 'route-edge'\) \{/);
  assert.match(del, /removeRouteEdge\(d, id\)/);
  const oneWay = between(MAIN, 'function toggleRouteEdgeOneWay(id) {', '/** Shift+T');
  assert.match(oneWay, /setRouteEdgeOneWay\(d, id, edge\.oneWay !== true\)/);
  const reverse = between(MAIN, 'function reverseRouteEdgeDir(id) {', '/** Alt + 左键');
  assert.match(reverse, /reverseRouteEdge\(d, id\)/);
  const jump = between(MAIN, 'function jumpToRouteRef(type, id) {', '/** 概括图编辑器现在载的是不是当前关卡的概括图');
  assert.match(jump, /const ref = \{ type: type === 'route-edge' \? 'route-edge' : 'route-node', id: String\(id\) \};/);
  assert.match(jump, /setView\('3d'\);/);
  assert.match(jump, /select\(ref\);/);
  assert.match(jump, /view3d\.fit\(ref\);/);
  const addGuide = between(MAIN, 'function addGuideFromRouteNode(nodeId) {', '/** 节点 / 线段面板的「跳转」');
  assert.match(addGuide, /createGuide\(state\.doc, \{ pos: \[x, y, z\], category: '' \}\)/);
  assert.match(addGuide, /setGuideRouteNode\(state\.doc, out\.id, nodeId\)/);
  assert.match(addGuide, /select\(\{ type: 'guide', id: out\.id \}\);/);

  // 5) 界面动作与键盘 / 画布回调接线
  for (const action of ['route-tool-place', 'route-tool-connect', 'route-tool-end', 'route-filter',
    'route-node-add-guide', 'route-jump', 'route-node-connect', 'route-node-delete', 'route-edge-delete',
    'route-edge-oneway', 'route-edge-reverse', 'route-node-emotion-add', 'route-node-emotion-remove',
    'route-node-field', 'route-node-emotion-label', 'route-node-emotion-custom']) {
    assert.match(MAIN, new RegExp("action === '" + action + "'"), action);
  }
  assert.match(MAIN, /if \(action === 'route-tool-place'\) \{ startRoutePlace\(btn\.dataset\.kind \|\| 'main'\); return; \}/);
  assert.match(MAIN, /if \(action === 'route-tool-connect'\) \{ startRouteConnect\(btn\.dataset\.id \|\| ''\); return; \}/);
  assert.match(MAIN, /if \(action === 'route-tool-end'\) \{ endRouteTool\(\); return; \}/);
  assert.match(MAIN, /if \(action === 'route-filter'\) \{ setRouteFilter\(btn\.dataset\.value \|\| 'all'\); return; \}/);
  const sideClick = between(MAIN, "$('sidePanel').addEventListener('click', (event) => {", "// 巡逻路径专用编排区");
  assert.match(sideClick, /if \(action === 'route-node-connect'\) \{ startRouteConnect\(target\.dataset\.id \|\| ''\); return; \}/);
  assert.match(sideClick, /if \(action === 'route-node-delete'\) \{ select\(\{ type: 'route-node', id: target\.dataset\.id \|\| '' \}\); deleteRouteSelection\(\); return; \}/);
  assert.match(sideClick, /if \(action === 'route-edge-delete'\) \{ select\(\{ type: 'route-edge', id: target\.dataset\.id \|\| '' \}\); deleteRouteSelection\(\); return; \}/);
  assert.match(sideClick, /if \(action === 'route-edge-oneway'\) \{ toggleRouteEdgeOneWay\(target\.dataset\.id \|\| ''\); return; \}/);
  assert.match(sideClick, /if \(action === 'route-edge-reverse'\) \{ reverseRouteEdgeDir\(target\.dataset\.id \|\| ''\); return; \}/);
  assert.match(sideClick, /if \(action === 'route-node-add-guide'\) \{ addGuideFromRouteNode\(target\.dataset\.id \|\| ''\); return; \}/);
  assert.match(sideClick, /if \(action === 'route-jump'\) \{ jumpToRouteRef\(target\.dataset\.type \|\| 'route-node', target\.dataset\.id \|\| ''\); return; \}/);
  const sideChange = between(MAIN, "const onPanelChange = (event) => {", "if (action === 'guide-verdict') {");
  assert.match(sideChange, /if \(action === 'route-node-field'\) \{/);
  assert.match(sideChange, /const value = field === 'start' \|\| field === 'end' \? Boolean\(el\.checked\) : raw;/);
  assert.match(sideChange, /changeRouteNodeField\(el\.dataset\.id \|\| '', field, value\);/);
  assert.match(sideChange, /if \(action === 'route-node-emotion-label'\) \{/);
  assert.match(sideChange, /setRouteNodeEmotionLabel\(el\.dataset\.id \|\| '', Number\(el\.dataset\.index\), el\.value\);/);
  assert.match(sideChange, /if \(action === 'route-node-emotion-custom'\) \{/);
  assert.match(sideChange, /setRouteNodeEmotionLabel\(el\.dataset\.id \|\| '', Number\(el\.dataset\.index\), word\);/);
  const keyRoute = between(MAIN, '// 路线工具：Enter / Esc 结束', "if (event.key === 'Enter' && !state.modals.length && !state.palette.open)");
  assert.match(keyRoute, /if \(state\.routeTool\.mode && !typing && !state\.modals\.length && !state\.palette\.open\s*\n?\s*&& \(event\.key === 'Enter' \|\| event\.key === 'Escape'\)\)/);
  assert.match(keyRoute, /endRouteTool\(\);/);
  const keyRT = between(MAIN, '// 网状路线：R 从选中节点拉线', '// Z：3D 视口');
  assert.match(keyRT, /if \(key === 'r' && !ctrl && !event\.altKey && sel\.type === 'route-node'\) \{/);
  assert.match(keyRT, /startRouteConnect\(sel\.id\);/);
  assert.match(keyRT, /if \(key === 't' && !ctrl && !event\.altKey && sel\.type === 'route-edge'\) \{/);
  assert.match(keyRT, /if \(event\.shiftKey\) reverseRouteEdgeDir\(sel\.id\);/);
  assert.match(keyRT, /else toggleRouteEdgeOneWay\(sel\.id\);/);
  assert.match(MAIN, /if \(state\.selection\.type === 'route-node' \|\| state\.selection\.type === 'route-edge'\) \{\s*\n\s*deleteRouteSelection\(\);/);
  assert.equal((MAIN.match(/onRoutePointer: \(payload\) => onRoutePointer\(payload\)/g) || []).length, 2, '2D / 3D 都接 onRoutePointer');
  assert.equal((MAIN.match(/onRouteNodeDrag: \(nodeId, phase, pos\) => onRouteNodeDrag\(nodeId, phase, pos\)/g) || []).length, 2, '2D / 3D 都接 onRouteNodeDrag');
  assert.equal((MAIN.match(/onRouteCancel: \(\) => endRouteTool\(\)/g) || []).length, 2, '2D / 3D 右键 / Esc 取消都退出工具');
  for (const kind of ['main', 'secondary', 'capillary', 'special']) {
    assert.match(MAIN, new RegExp("'route-" + kind + "': read\\('--canvas-route-" + kind + "'\\)"), 'canvasPalette 带出 route-' + kind);
  }
});

test('panels：网状路线左栏放置区 + 节点 / 线段属性卡的源码契约', () => {
  assert.match(PANELS, /function routeRailHtml\(ctx = \{\}\)/);
  assert.match(PANELS, /function routeNodePanel\(ctx, node\)/);
  assert.match(PANELS, /function routeEdgePanel\(ctx, edge\)/);
  assert.match(PANELS, /function routeColorVar\(kind\)/);
  assert.match(PANELS, /routeNodeKindStyle\(kind\)\.paletteKey/, '类型色只走主题变量');
  assert.match(PANELS, /ROUTE_NODE_KINDS\.map\(\(row\) => \{/, '四种放置按钮来自节点类型表');
  assert.match(PANELS, /data-action="route-tool-place"/);
  assert.match(PANELS, /data-action="route-filter"/);
  assert.match(PANELS, /ROUTE_FILTERS/);
  assert.match(PANELS, /data-route-node="\$\{esc\(id\)\}"/);
  assert.match(PANELS, /data-route-edge="\$\{esc\(id\)\}"/);
  for (const field of ['name', 'kind', 'start', 'end']) {
    assert.match(PANELS, new RegExp('data-action="route-node-field" data-field="' + field + '"'), field);
  }
  for (const action of ['route-node-emotion-add', 'route-node-emotion-remove', 'route-node-emotion-label',
    'route-node-emotion-custom', 'route-node-connect', 'route-node-add-guide', 'route-node-delete',
    'route-edge-oneway', 'route-edge-reverse', 'route-edge-delete', 'route-jump']) {
    assert.match(PANELS, new RegExp('data-action="' + action + '"'), action);
  }
  assert.match(PANELS, /ROUTE_EMOTION_WORDS\.map/, '五档下拉来自词表');
  assert.match(PANELS, /（自定义）/, '自定义词回填在下拉里');
  assert.match(PANELS, /if \(sel\.type === 'route-node'\) parts\.push\(routeNodePanel\(ctx, entity\)\);/);
  assert.match(PANELS, /if \(sel\.type === 'route-edge'\) parts\.push\(routeEdgePanel\(ctx, entity\)\);/);
  assert.match(PANELS, /const routeBlock = .<div class="terrain-cat exp-route">/);
  // 旧路线清单 / 旧路线属性卡 / 旧选点契约已退役
  for (const old of ['routePanel(', 'data-route-editor=', 'data-action="route-new"', 'data-action="route-select"',
    'data-action="route-field"', 'data-action="route-node-up"', 'data-action="route-node-down"',
    'data-action="route-node-remove"', 'data-action="route-emotion-add"', 'data-action="route-emotion-remove"',
    'data-action="route-pick-toggle"', 'data-action="route-undo-node"', 'data-action="route-clear"']) {
    assert.equal(PANELS.includes(old), false, '旧面板契约已删：' + old);
  }
});

test('CSS：两套主题都有路线四种颜色变量；四色互不相同 + 深色更亮 / 浅色压深 + 特殊色不撞引导七类色', () => {
  const varsOf = (block) => Object.fromEntries([...block.matchAll(/--canvas-route-([a-z]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const darkBlock = between(CSS, '\n:root {', '\nhtml[data-theme="light"] {');
  const lightBlock = between(CSS, '\nhtml[data-theme="light"] {', '\n* { box-sizing: border-box; }');
  const dark = varsOf(darkBlock);
  const light = varsOf(lightBlock);
  for (const key of ['main', 'secondary', 'capillary', 'special']) {
    assert.ok(dark[key], '深色缺 --canvas-route-' + key);
    assert.ok(light[key], '浅色缺 --canvas-route-' + key);
    assert.notEqual(dark[key].toLowerCase(), light[key].toLowerCase(), '两套主题都要按各自明度适配：' + key);
  }
  for (const theme of [dark, light]) {
    assert.equal(new Set([theme.main, theme.secondary, theme.capillary, theme.special].map((v) => v.toLowerCase())).size, 4, '四个类型颜色互不相同');
  }
  const guideColors = new Set(GUIDE_DEFAULT_CATEGORIES.map((cat) => String(cat.color).toLowerCase()));
  assert.equal(guideColors.size, 7);
  for (const theme of [dark, light]) {
    for (const key of ['main', 'secondary', 'capillary', 'special']) {
      assert.equal(guideColors.has(theme[key].toLowerCase()), false, '路线色不撞引导分类色：' + key);
    }
  }
  const lum = (hex) => {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  };
  for (const key of ['main', 'secondary', 'capillary', 'special']) {
    assert.ok(lum(dark[key]) > lum(light[key]), '深色主题比浅色主题亮（浅色压深）：' + key);
  }
});

test('CSS：网状路线新选择器在（2D 画布 / 放置区 / 属性卡）；旧清单与旧路线标签样式已删', () => {
  for (const sel of ['.s2-route-edge-hit', '.s2-route-edge-glow', '.s2-route-edge-line', '.s2-route-edge-mid',
    '.s2-route-edge-arrow', '.s2-route-node-hit', '.s2-route-node-dot', '.s2-route-node-ring',
    '.s2-route-start-ring', '.s2-route-end-ring', '.s2-route-node-title', '.s2-route-node-detail',
    '.s2-route-guide-bound', '.s2-route-guide-node', '.route-panel', '.route-emotion-row', '.route-picking-tip',
    '.route-place-row', '.route-place-btn', '.route-filter-row', '.route-filter-btn', '.route-row-dot',
    '.route-panel .check']) {
    assert.ok(CSS.includes(sel), '缺样式：' + sel);
  }
  // 旧路线清单 / 旧路线标签样式已删（.route-row 单列判断，别被 .route-row-dot 误判）
  assert.match(CSS, /\.route-row-dot\b/, '只保留主题色点 .route-row-dot');
  assert.doesNotMatch(CSS, /\.route-row(?!-dot)/, '旧清单行 .route-row* 已删（除 .route-row-dot）');
  for (const old of ['.s2-route-hit', '.s2-route-line', '.s2-route-arrow', '.s2-route-emotion', '.s2-route-name',
    '.route-list', '.route-nodes', '.route-node-row', '.route-node-head', '.route-node-text',
    '.route-node-btns', '.route-node-add-guide', '.exp-route .route-new-row']) {
    assert.equal(CSS.includes(old), false, '旧样式已删：' + old);
  }
});

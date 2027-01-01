// 2D 网状路线（routeNodes + routeEdges）源码契约 + 动效进度纯函数（2026-12-26 改版）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROUTE_ANIM_MS, routeAnimProgress } from '../src/renderer/view2d.js';

const V2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');

function between(src, from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, '找不到起点：' + from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(b > a, '找不到终点：' + to);
  return src.slice(a, b);
}

test('2D：旧路线（routeList / routePicking / routeId#index / data-ref="route:"）全部退役', () => {
  assert.doesNotMatch(V2, /routeList/, '不再读 model.routeList');
  assert.doesNotMatch(V2, /\broutePicking\b/, '旧 routePicking 状态已删');
  assert.doesNotMatch(V2, /setRoutePicking|routePickingId/, '旧选点 API 已删');
  assert.doesNotMatch(V2, /parseRouteNodeRefId|routeNodeRefId/, 'routeId#index 编解码已退役');
  assert.doesNotMatch(V2, /from '\.\/route-view\.js'/, '不再依赖 route-view.js');
  assert.doesNotMatch(V2, /data-ref="route:\$\{/, '不再输出旧 data-ref="route:<id>"');
  assert.doesNotMatch(V2, /denseRoutePoints|catmullRomPoints|pathHeightAt/, '2D 不再采样 / 贴地 / 曲线');
});

test('2D：从 route-graph-view / shared route-graph 取画法与文字口径，颜色只走 palette', () => {
  assert.match(V2, /import \{ routeNodeKindStyle, routeNodeTitle, routeNodeDetail \} from '\.\/route-graph-view\.js';/);
  assert.match(V2, /import \{ edgeKindOf \} from '\.\.\/shared\/route-graph\.js';/);
  const paint = between(V2, 'function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.match(paint, /routeNodeKindStyle\(/, '线宽 / 不透明度 / 节点半径取 routeNodeKindStyle');
  assert.match(paint, /routeNodeTitle\(node\)/, '第一行文字 = routeNodeTitle');
  assert.match(paint, /routeNodeDetail\(node\)/, '第二行文字 = routeNodeDetail');
  assert.match(paint, /String\(edge\.kind \|\| ''\) \|\| edgeKindOf\(a\.kind, b\.kind\)/, '线段类型优先取 main 算好的 edge.kind');
  assert.match(paint, /ink\(st\.paletteKey\)/, '颜色取 palette[style.paletteKey]');
  assert.match(paint, /ink\('ok'\)/, '起点环取 palette.ok（绿）');
  assert.match(paint, /ink\('bad'\)/, '终点环取 palette.bad（红）');
  assert.doesNotMatch(paint, /#[0-9a-fA-F]{3,6}\b/, '不写死色值');
  assert.doesNotMatch(paint, /var\(--/, '不手写 CSS 变量，颜色走调色板');
});

test('2D：动效进度纯函数 = clamp((now - t0) / 250, 0, 1)；null 按完整画', () => {
  assert.equal(ROUTE_ANIM_MS, 250);
  const anim = { edgeId: 'E7', t0: 1000 };
  assert.equal(routeAnimProgress(anim, 900), 0, '还没到 t0 → 0');
  assert.equal(routeAnimProgress(anim, 1000), 0);
  assert.equal(routeAnimProgress(anim, 1125), 0.5, '走到一半');
  assert.equal(routeAnimProgress(anim, 1250), 1);
  assert.equal(routeAnimProgress(anim, 9999), 1, '超过 250ms 夹到 1');
  assert.equal(routeAnimProgress(null, 1000), 1, 'null 立刻按完整画');
  assert.equal(routeAnimProgress({ edgeId: 'E7', t0: 'x' }, 1000), 1, '坏 t0 按完整画');
});

test('2D：setRouteTool 幂等（只改视图状态 + 光标）；setRouteAnim 自己排 rAF / 定时器并播完自停', () => {
  assert.match(V2, /let routeTool = \{ active: false, mode: '', kind: 'main', fromNodeId: '' \};/);
  assert.match(V2, /let routeAnim = null;/);
  const tool = between(V2, '    setRouteTool(next) {', '    /** 路线连线动效');
  assert.match(tool, /active: Boolean\(src\.active\)/);
  assert.match(tool, /const mode = src\.mode === 'place' \|\| src\.mode === 'connect' \? src\.mode : '';/);
  assert.match(tool, /kind,/);
  assert.match(tool, /fromNodeId: src\.fromNodeId \? String\(src\.fromNodeId\) : ''/);
  assert.match(tool, /if \(routeTool\.active === toolNext\.active && routeTool\.mode === toolNext\.mode\s*\n?\s*&& routeTool\.kind === toolNext\.kind && routeTool\.fromNodeId === toolNext\.fromNodeId\) return;/, '同一状态直接返回（幂等）');
  assert.match(tool, /updateCursor\(\);/);
  assert.doesNotMatch(tool, /callbacks\.|doc\.|routeNodes\.push|model\./, '工具只改视图状态，不写数据');

  const animApi = between(V2, '    setRouteAnim(next) {', '    /** 引导显示');
  assert.match(animApi, /stopRouteAnimFrame\(\);/);
  assert.match(animApi, /routeAnimProgress\(anim, Date\.now\(\)\) >= 1/);
  assert.match(animApi, /routeAnim = null;\s*\n\s*render\(\);\s*\n\s*return;/);
  assert.match(animApi, /scheduleRouteAnimFrame\(\);/);
  assert.match(animApi, /edgeId: String\(next\.edgeId\)/);
  const frames = between(V2, '  function stopRouteAnimFrame() {', '  /** 光标口径');
  assert.match(frames, /requestAnimationFrame\(/);
  assert.match(frames, /clearTimeout\(routeAnimFrame\)|cancelAnimationFrame\(routeAnimFrame\)/, '停帧同时认 rAF 与定时器');
  assert.match(frames, /setTimeout\(\(\) => routeAnimTick\(\), 16\)/, '没有 rAF 退回定时器');
  assert.match(frames, /if \(!routeAnim \|\| routeAnimFrame\) return;/, '已有下一帧不重复排');
  const tick = between(V2, '  function routeAnimTick() {', '  /** 路线连线动效自己排帧');
  assert.match(tick, /if \(routeAnimProgress\(routeAnim, Date\.now\(\)\) >= 1\) \{\s*\n\s*routeAnim = null;\s*\n\s*render\(\);\s*\n\s*return;/, '播完收掉动效、按完整画一帧后停');
});

test('2D：线段画法（直线 / 光晕 + 亮线 / 虚线 / 中点圆点或箭头 / 选中加粗）', () => {
  const paint = between(V2, 'function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.doesNotMatch(paint, /<polyline|<path/, '线段 = 两节点之间的直线（<line>）');
  assert.match(paint, /class="s2-route-edge-hit" x1="\$\{f\(ax\)\}" y1="\$\{f\(ay\)\}" x2="\$\{f\(bx\)\}" y2="\$\{f\(by\)\}"/);
  assert.match(paint, /Math\.max\(12, st\.width2d \+ 8\)/);
  assert.match(paint, /class="s2-route-edge-glow"[^>]*stroke="\$\{color\}" stroke-opacity="\$\{glowOpacity\.toFixed\(2\)\}" stroke-width="\$\{f\(glowWidth\)\}"/, '外层宽光晕');
  assert.match(paint, /class="s2-route-edge-line"[^>]*stroke="\$\{color\}" stroke-opacity="\$\{st\.opacity2d\}" stroke-width="\$\{f\(width\)\}"/, '内芯亮线');
  assert.match(paint, /const glowWidth = width \* 2\.8;/);
  assert.match(paint, /const glowOpacity = st\.opacity2d \* 0\.22;/);
  assert.match(paint, /const dashAttr = st\.dashed \? ' stroke-dasharray="6 5"' : '';/, '特殊类型（style.dashed）画虚线');
  assert.match(paint, /const width = st\.width2d \+ \(active \? 1\.6 : 0\);/, '选中线段加粗高亮');
  assert.match(paint, /if \(edge\.oneWay === true\) \{/, '单向画箭头');
  assert.match(paint, /class="s2-route-edge-arrow"/);
  assert.match(paint, /class="s2-route-edge-mid"/, '双向画圆点');
  assert.match(paint, /if \(!growing && len >= 12 && len > 0\)/, '生长中不画中点标');
  assert.match(paint, /data-ref="route-edge:\$\{esc\(id\)\}"/);
});

test('2D：连线动效从 a 长到 b（0.25s），不改 model / doc', () => {
  const paint = between(V2, 'function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.match(paint, /const animProgress = anim \? routeAnimProgress\(anim, Date\.now\(\)\) : 1;/);
  assert.match(paint, /if \(anim && anim\.edgeId === id && animProgress < 1\) \{/);
  assert.match(paint, /bx = ax \+ \(bx - ax\) \* animProgress;/);
  assert.match(paint, /by = ay \+ \(by - ay\) \* animProgress;/);
  assert.match(paint, /let growing = false;/);
  assert.doesNotMatch(paint, /model\.routeNodes\.push|model\.routeEdges\.push|doc\./, '动效期间不改 model / doc');
});

test('2D：节点画法（圆点 / 命中圆 / 起点绿环 / 终点红环 / 选中与引导外圈 / 两行文字只在选中或悬停亮第二行）', () => {
  const paint = between(V2, 'function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.match(paint, /data-ref="route-node:\$\{esc\(id\)\}"/);
  assert.match(paint, /class="s2-route-node-hit"[^>]*r="\$\{f\(Math\.max\(10, st\.nodeRadius2d \+ 6\)\)\}"/, '节点命中圆半径 max(10, nodeRadius2d + 6)');
  assert.match(paint, /class="s2-route-node-dot"/);
  assert.match(paint, /if \(node\.start === true\) \{\s*\n\s*parts\.push\(`<circle class="s2-route-start-ring"[^>]*stroke="\$\{ink\('ok'\) \|\| color\}"/, '起点绿环');
  assert.match(paint, /if \(node\.end === true\) \{\s*\n\s*parts\.push\(`<circle class="s2-route-end-ring"[^>]*stroke="\$\{ink\('bad'\) \|\| color\}"/, '终点红环');
  assert.match(paint, /class="s2-route-node-ring"[^>]*stroke="\$\{ink\('select'\) \|\| color\}"/, '选中高亮外圈');
  assert.match(paint, /class="s2-route-node-title"/);
  assert.match(paint, /class="s2-route-node-detail"/);
  assert.match(paint, /const showDetail = active \|\| hovered;/);
  assert.match(paint, /if \(showDetail\) \{\s*\n\s*const detail = routeNodeDetail\(node\);/, '第二行只在选中 / 悬停时画');
  assert.match(paint, /const hoverNodeId = hoverContentKey\.startsWith\('route-node:'\) \? hoverContentKey\.slice\('route-node:'\.length\) : '';/, '悬停取 pointermove 记下的 route-node');
  assert.match(V2, /'marker', 'guide', 'encounter', 'trigger-zone', 'proto', 'water', 'route-node'\]/, 'pointermove 悬停键认 route-node');
});

test('2D：选中的引导按 nodeId 高亮节点与相连线段（只加描边 / 外圈，不改类型色）', () => {
  const target = between(V2, '  function guideBindingTarget(guide) {', '  /** 选中一条引导时');
  assert.match(target, /guide\.nodeId/);
  assert.match(target, /model\.routeNodes/);
  assert.doesNotMatch(target, /routeList|routeId|guide\.at/);
  const paint = between(V2, 'function paintRoutes(sel) {', '/** 标记点：盖在构件之上');
  assert.match(paint, /String\(guideSel\.nodeId \|\| ''\)/);
  assert.match(paint, /const boundHere = Boolean\(boundNodeId && \(String\(a\.id \|\| ''\) === boundNodeId \|\| String\(b\.id \|\| ''\) === boundNodeId\)\);/, '相连线段一并高亮');
  assert.match(paint, /class="s2-route-guide-bound"/);
  assert.match(paint, /class="s2-route-guide-node"/);
  assert.match(paint, /if \(boundHere\) \{\s*\n\s*parts\.push\(`<circle class="s2-route-guide-node"[^>]*stroke="\$\{ink\('select'\) \|\| ink\('accent'\)\}"/);
});

test('2D：左键按下（路线工具放置 / 连线 / Ctrl / Alt）只调 onRoutePointer 并直接 return', () => {
  const down = between(V2, "svg.addEventListener('pointerdown', (event) => {", "svg.addEventListener('pointermove'");
  const branchStart = down.indexOf('if (event.button === 0 && routeTool.active');
  assert.ok(branchStart >= 0, '有路线工具左键分支');
  const branchEnd = down.indexOf('    // 引导挂路线节点', branchStart);
  assert.ok(branchEnd > branchStart, '路线工具分支紧接 patrol 守卫之后');
  const branch = down.slice(branchStart, branchEnd);
  assert.match(branch, /&& \(routeTool\.mode !== '' \|\| event\.ctrlKey \|\| event\.altKey\)\)/, 'mode 非空或 Ctrl / Alt');
  assert.match(branch, /const pointerHit = pick\(event\);/);
  assert.match(branch, /pointerHit\.type === 'route-node' \|\| pointerHit\.type === 'route-edge'/);
  assert.match(branch, /const pos = routePickPoint\(sx, sy, Boolean\(event\.shiftKey\)\);/, '2D 落点沿用 routePickPoint 吸附口径（Shift 关吸附）');
  assert.match(branch, /callbacks\.onRoutePointer\(\{/);
  assert.match(branch, /pos,/);
  assert.match(branch, /hitRef,/);
  assert.match(branch, /mods: \{ shift: Boolean\(event\.shiftKey\), ctrl: Boolean\(event\.ctrlKey\), alt: Boolean\(event\.altKey\) \}/);
  assert.match(branch, /return;/);
  assert.doesNotMatch(branch, /onSelect|marquee|createDrag|setPointerCapture/, '不选、不拖、不框选、不建形');
  const patrolAt = down.indexOf('if (patrolPicking && event.button === 0)');
  const gizmoAt = down.indexOf('const gizmoHit = event.button === 0');
  assert.ok(branchStart > patrolAt && branchStart < gizmoAt, '路线工具分支在 patrol 之后、gizmo / 工具 / 选中之前');
});

test('2D：点节点选中（add:false，加选统一走 Shift 轻点）+ 节点可拖动（3px 阈值；start / move / end / cancel；拖动不吸附）', () => {
  assert.match(V2, /callbacks\.onSelect\(\{ type: hit\.type, id: hit\.id \}, \{ x: event\.clientX, y: event\.clientY, add: false \}\)/);
  assert.doesNotMatch(V2, /event\.ctrlKey \|\| event\.metaKey/, 'Ctrl 不再加选');
  assert.match(V2, /callbacks\.onSelect\(shiftTapAtUp\.ref, \{ x: shiftTapAtUp\.x, y: shiftTapAtUp\.y, add: true \}\)/, 'Shift 轻点加选保留');
  const down = between(V2, "svg.addEventListener('pointerdown', (event) => {", "svg.addEventListener('pointermove'");
  const nodeBranch = between(down, "if (hit.type === 'route-node' && !hit.handle) {", "if (hit.type === 'water' && !hit.handle) {");
  assert.match(nodeBranch, /type: 'route-node'/);
  assert.match(nodeBranch, /nodeId: String\(node\.id\)/);
  assert.match(nodeBranch, /started: false/);
  assert.match(nodeBranch, /svg\.setPointerCapture\(event\.pointerId\)/);
  const moveBranch = between(V2, "if (drag && drag.type === 'route-node') {", "if (!drag) {");
  assert.match(moveBranch, /> 3\)/, '拖过 3px 才算拖动');
  assert.match(moveBranch, /callbacks\.onRouteNodeDrag\(drag\.nodeId, 'start', null\)/);
  assert.match(moveBranch, /callbacks\.onRouteNodeDrag\(drag\.nodeId, 'move', drag\.lastPos\)/);
  assert.match(moveBranch, /drag\.lastPos = \[round3\(wx\), round3\(wy\)\];/);
  assert.doesNotMatch(moveBranch, /snap\(/, '拖动中不吸附');
  const endBranch = between(V2, '  function endDrag(event, cancelled = false) {', '    // 旋转松手');
  assert.match(endBranch, /callbacks\.onRouteNodeDrag\(nodeDrag\.nodeId, 'cancel', null\)/);
  assert.match(endBranch, /callbacks\.onRouteNodeDrag\(nodeDrag\.nodeId, 'end', \[round3\(wx\), round3\(wy\)\]\)/);
  assert.match(endBranch, /if \(nodeDrag\.started && callbacks\.onRouteNodeDrag\)/);
});

test('2D：工具激活（mode 非空）时右键 / Esc 调 onRouteCancel；拖节点中右键 / Esc 给 cancel', () => {
  const down = between(V2, "svg.addEventListener('pointerdown', (event) => {", "svg.addEventListener('pointermove'");
  const cancelStart = down.indexOf("if (routeTool.active && routeTool.mode !== '' && event.button === 2) {");
  assert.ok(cancelStart >= 0, '有工具激活右键取消分支');
  const cancelEnd = down.indexOf('    if (drag && drag.type', cancelStart);
  const cancelBranch = down.slice(cancelStart, cancelEnd);
  assert.match(cancelBranch, /event\.preventDefault\(\);/);
  assert.match(cancelBranch, /callbacks\.onRouteCancel\(\)/);
  assert.match(cancelBranch, /return;/);
  assert.doesNotMatch(cancelBranch, /type: 'pan'/, '不触发别的右键行为');
  const key = between(V2, "  function onRouteKey(event) {", '  if (typeof window');
  assert.match(key, /event\.key !== 'Escape'/);
  assert.match(key, /if \(drag && drag\.type === 'route-node'\)/);
  assert.match(key, /callbacks\.onRouteNodeDrag\(nodeDrag\.nodeId, 'cancel', null\)/);
  assert.match(key, /if \(routeTool\.active && routeTool\.mode !== ''\)/);
  assert.match(key, /callbacks\.onRouteCancel\(\)/);
  assert.match(V2, /window\.addEventListener\('keydown', onRouteKey, true\)/);
});

test('2D：取景 aabbOfRef 认 route-node / route-edge（不再有旧 route 分支）', () => {
  const aabb = between(V2, '  function aabbOfRef(ref) {', '  /** 水域包围盒');
  assert.doesNotMatch(aabb, /routeList/);
  assert.match(aabb, /if \(ref\.type === 'route-node'\)/);
  assert.match(aabb, /model\.routeNodes/);
  assert.match(aabb, /if \(ref\.type === 'route-edge'\)/);
  assert.match(aabb, /model\.routeEdges/);
  assert.doesNotMatch(aabb, /ref\.type === 'route'\)/, '旧 route ref 分支已删');
});

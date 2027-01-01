// 3D 网状路线（2026-12-26 改版，用户选定对齐预览图）：节点 + 线段（贴地发光飘带 / 虚线 / 中点标记 / 起终点环 /
// 不可见命中体 / 节点拖动 / 连线动效）。view3d.js 依赖浏览器渲染，按本仓库既有口径做「纯函数 + 源码契约」测试：
// 几何辅助函数从源码切出来用真实 three 跑；交互 / 画法 / 接口用源码断言。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');

function between(src, from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, '找不到起点：' + from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(b > a, '找不到终点：' + to);
  return src.slice(a, b);
}

function geometryHelpers() {
  const src = between(V3, '/** 网状路线线段：虚线分段', 'export function createView3d');
  // eslint-disable-next-line no-new-func
  const build = new Function('THREE', 'mergeGeometries', src
    + '\nreturn { routeDashSpans, routeRibbonGeometry, routePathTubeGeometry, routePathMidFrame };');
  return build(THREE, mergeGeometries);
}
const G = geometryHelpers();

// ---- 1. 旧路线代码退役 ----

test('旧路线实现全部退役：不再读 model.routeList / route-view / 曲线光带采样 / routeId#index（贴地改走 route-surface）', () => {
  assert.match(V3, /import \{ routeNodeKindStyle, routeNodeTitle, routeNodeDetail \} from '\.\/route-graph-view\.js';/);
  assert.match(V3, /import \{ routeEdgeSurfacePath \} from '\.\/route-surface\.js';/);
  for (const [label, re] of [
    ['model.routeList', /routeList/],
    ['route-view.js', /route-view\.js/],
    ['denseRoutePoints', /denseRoutePoints/],
    ['catmullRomPoints', /catmullRomPoints/],
    ['routeKindStyle', /routeKindStyle/],
    ['parseRouteNodeRefId', /parseRouteNodeRefId/],
    ['routeNodeRefId', /routeNodeRefId/],
    ['旧 ref route-node:<routeId>#<index>', /routeId\s*\+\s*'#'|\$\{binding\.routeId\}#/],
    ['旧选中 ref route', /type === 'route'(?![-\w])/],
    ['旧选点 setRoutePicking', /setRoutePicking|routePickingId/],
  ]) {
    assert.doesNotMatch(V3, re, label + ' 应已退役');
  }
  assert.doesNotMatch(V3, /if \(event\.ctrlKey \|\| event\.metaKey\)/, 'Ctrl 不再加选');
});

// ---- 2. 几何：虚线分段 / 光带面 / 细圆管 ----

test('routeDashSpans：特殊类型虚线分段沿长度铺开，每段不超过一段长', () => {
  const spans = G.routeDashSpans(10, 1);
  assert.ok(spans.length >= 4, '10 m 长的线段切成多段虚线');
  assert.deepEqual(spans[0], [0, 1.2], '首段从 0 起，段长 = max(0.4, width × 1.2)');
  for (let i = 0; i < spans.length; i += 1) {
    const [s, e] = spans[i];
    assert.ok(e > s && e <= 10);
    if (i > 0) assert.ok(s >= spans[i - 1][1] + 0.25 - 1e-9, '段与段之间留空');
  }
  assert.deepEqual(G.routeDashSpans(0.3, 1), [[0, 0.3]], '比一段还短的线段只画一段');
});

test('routeRibbonGeometry：沿折线铺带、按横向色带写顶点色与透明度；虚线按弧长切段；索引逐排（供从 a 长到 b）', () => {
  const red = new THREE.Color(1, 0, 0);
  const profile = [{ t: 0, color: red, alpha: 1 }, { t: 0.5, color: red, alpha: 0.5 }, { t: 1, color: red, alpha: 1 }];
  const solid = G.routeRibbonGeometry([[0, 0, 0], [10, 0, 0]], 2, { profile });
  assert.equal(solid.getAttribute('position').count, 6, '2 个折点 × 3 列');
  assert.equal(solid.getAttribute('color').itemSize, 4, '顶点色带透明通道');
  assert.equal(solid.getAttribute('color').getW(0), 1);
  assert.equal(solid.getAttribute('color').getW(1), 0.5);
  solid.computeBoundingBox();
  assert.ok(Math.abs(solid.boundingBox.max.z - 1) < 1e-6 && Math.abs(solid.boundingBox.min.z + 1) < 1e-6, '带宽 2 m，横向铺在折线两侧');
  assert.equal(solid.index.count, 12, '一段路 × 2 个横向小条 × 2 个三角形');
  const order = Array.from(solid.index.array);
  assert.deepEqual(order.slice(0, 6), [0, 3, 1, 1, 3, 4], '索引先排第一排三角形（从 a 端开始）');
  const dashed = G.routeRibbonGeometry([[0, 0, 0], [10, 0, 0]], 2, { profile, dashed: true, dashWidth: 1 });
  assert.ok(dashed.getAttribute('position').count > solid.getAttribute('position').count, '虚线分成多段带面');
  assert.ok(dashed.index.count % 6 === 0);
});

test('routePathMidFrame：按折线弧长取中点与方向（不是 a/b 直线中点）', () => {
  const mid = G.routePathMidFrame([[0, 0, 0], [10, 0, 0], [10, 5, 1]]);
  assert.ok(mid);
  assert.ok(Math.abs(mid.point[0] - 7.5495) < 0.01, '中点在弧长一半处（还没走到折点）');
  assert.ok(Math.abs(mid.point[1]) < 1e-9);
  assert.ok(mid.dir[0] > 0.999, '方向沿第一段 a→b');
});

// ---- 3. 画法 ----

test('画法：线段用贴地折线铺带；带亮边的半透明带面 + 加色宽光晕；虚线走 style.dashed', () => {
  const build = between(V3, 'function buildRoutes() {', '/** 停掉连线动效');
  assert.match(build, /const path = routeEdgeThreePath\(edge\);/, '每条线段先算贴地折线');
  assert.match(build, /const st = routeNodeKindStyle\(edge\.kind\);/, '线段类型取 main 算好的 edge.kind');
  assert.match(build, /const profiles = profilesFor\(edge\.kind\);/);
  assert.match(build, /const color = ink\(st\.paletteKey\) \|\| ink\('fg'\);/);
  assert.match(build, /const glowWidth = st\.tier === 'capillary'/);
  assert.match(build, /routeRibbonGeometry\(path, glowWidth, \{ dashed: st\.dashed, dashWidth: st\.width3d, profile: profiles\.glow \}\)/, '宽光晕沿同一条贴地折线');
  assert.match(build, /routeRibbonGeometry\(path, st\.width3d, \{ dashed: st\.dashed, dashWidth: st\.width3d, profile: profiles\.body \}\)/, '带面宽度取 width3d，特殊类型虚线');
  assert.match(build, /vertexColors: true/, '带面颜色 / 透明渐变在顶点色里');
  assert.match(build, /blending: THREE\.AdditiveBlending/, '外层宽光晕用加色混合');
  assert.match(build, /toneMapped: false/);
  assert.match(build, /const rim = mixWhite\(base, 0\.7\);/, '亮边 = 类型色向白混');
  assert.match(build, /st\.rim3d/);
  assert.match(V3, /function routeRibbonGeometry\(points, width, opts = \{\}\) \{/);
  assert.match(V3, /function routeEdgeThreePath\(edge\) \{/);
  assert.match(V3, /routeEdgeSurfacePath\(a, b, \(model && model\.shapes\) \|\| \[\], 1\.0\)/, '高度沿可走面（楼梯 / 坡道）采样');
  assert.doesNotMatch(build, /#[0-9a-fA-F]{3,6}/, '画路线颜色不写死色值');
});

test('画法：节点是扁平发光圆片（亮边 + 软光晕）；起终点仍绿 / 红大环；不可见命中球；特殊类型虚线', () => {
  const build = between(V3, 'function buildRoutes() {', '/** 停掉连线动效');
  assert.match(build, /new THREE\.CircleGeometry\(r, 40\)/, '节点圆片 = CircleGeometry');
  assert.match(build, /g\.rotateX\(-Math\.PI \/ 2\)/, '圆片放平');
  assert.match(build, /new THREE\.RingGeometry\(r \* 0\.8, r, 40\)/, '节点亮边圈');
  assert.match(build, /if \(node\.start === true\) addRing\('start', r \+ 0\.22, ink\('ok'\) \|\| ink\('fg'\)\)/, '起点绿环');
  assert.match(build, /if \(node\.end === true\) addRing\('end', r \+ 0\.38, ink\('bad'\) \|\| ink\('fg'\)\)/, '终点红环');
  assert.match(build, /new THREE\.TorusGeometry\(radius, tubeR, 12, 40\)/, '环 = 更粗更圆的 torus');
  assert.match(build, /addGlowPlane\(/, '节点 / 环带软光晕');
  assert.match(V3, /function routeGlowTexture\(\) \{/);
  assert.match(build, /Math\.max\(0\.75, r \+ 0\.45\)/, '节点不可见命中球半径 ≥ 0.75 m');
  assert.match(build, /new THREE\.MeshBasicMaterial\(\{ transparent: true, opacity: 0, depthWrite: false \}\)/, '命中体不可见');
  assert.match(build, /st\.dashed/, '特殊类型虚线（style.dashed）');
  assert.doesNotMatch(build, /new THREE\.SphereGeometry\(st\.nodeRadius3d/, '旧圆球已换扁平圆片');
});

test('中点标记：按折线弧长取中点；单向平放三角箭头（a→b），双向扁圆点', () => {
  const build = between(V3, 'function buildRoutes() {', '/** 停掉连线动效');
  assert.match(build, /const mid = routePathMidFrame\(path\);/, '弧长中点（不是 a/b 直线中点）');
  assert.match(build, /if \(edge\.oneWay === true\) \{/, '单向 / 双向分支');
  assert.match(build, /const tdir = new THREE\.Vector3\(mid\.dir\[0\], mid\.dir\[1\], mid\.dir\[2\]\);/, '箭头沿折线三维方向 a→b（上坡也贴合）');
  assert.match(build, /geo\.setIndex\(\[0, 1, 2\]\);/, '单向：贴地三角箭头');
  assert.match(build, /new THREE\.CircleGeometry\(r, 28\)/, '双向：扁圆点');
  assert.match(build, /dot\.quaternion\.setFromRotationMatrix\(new THREE\.Matrix4\(\)\.makeBasis\(sideVec, tdir, normalVec\)\)/, '双向圆点也贴合坡面');
  assert.match(V3, /function routePathMidFrame\(points\) \{/);
  assert.doesNotMatch(build, /ConeGeometry/, '不再立圆锥');
});

test('命中体：不可见命中球 / 命中管（0.35 m）进拾取列表，可见路线网格不参与拾取，节点优先于线段', () => {
  const build = between(V3, 'function buildRoutes() {', '/** 停掉连线动效');
  assert.match(build, /pick\.userData = \{ ref, routeHit: true \};/);
  assert.match(build, /hit\.userData = \{ ref, routeHit: true \};/);
  assert.match(build, /routePathTubeGeometry\(path, 0\.35\), hitMat\)/, '线段命中管半径 0.35 m，沿同一条贴地折线');
  assert.match(build, /meshes\.push\(pick\);\n\s*routeMeshes\.push\(pick\);\n\s*routeHitMeshes\.push\(pick\);/, '节点命中体进拾取列表');
  assert.match(build, /meshes\.push\(hit\);\n\s*routeMeshes\.push\(hit\);\n\s*routeHitMeshes\.push\(hit\);/, '线段命中体进拾取列表');
  assert.match(build, /\.raycast = \(\) => \{\};/, '可见网格不 raycast');
  const pick = between(V3, 'function pickAtAccepting(event, accept = null) {', 'const groundPlane');
  assert.match(pick, /const hasRouteNode = hits\.some\(/, '先看有没有节点命中');
  assert.match(pick, /if \(hasRouteNode && ref && ref\.type === 'route-edge'\) continue;/, '节点优先于线段');
  const hit = between(V3, 'function routeHitAt(event) {', 'function routePointerPos(event) {');
  assert.match(hit, /if \(ref\.type === 'route-node'\) return \{ type: 'route-node', id: String\(ref\.id\) \};/, '节点优先于线段');
  assert.match(hit, /edgeRef = \{ type: 'route-edge', id: String\(ref\.id\) \}/);
});

// ---- 4. 交互：工具 / 指针 / 拖动 / 取消 ----

test('setRouteTool / setRouteAnim 接口导出：幂等改状态与光标；动效 0.25 秒从 a 长到 b，rAF 没有就定时器', () => {
  const api = between(V3, '    setRouteTool(next) {', '    /** 只读：当前键盘移动速度倍率。 */');
  assert.match(api, /const mode = active && \(raw\.mode === 'place' \|\| raw\.mode === 'connect'\) \? raw\.mode : '';/);
  assert.match(api, /const fromNodeId = mode === 'connect' \? String\(raw\.fromNodeId \|\| ''\) : '';/);
  assert.match(api, /if \(routeTool\.active === active && routeTool\.mode === mode/, '值没变直接 return（幂等）');
  assert.match(api, /applyCursor\(\);/, '只改交互状态 + 光标');
  assert.match(api, /setRouteAnim\(anim\) \{\n\s*runRouteAnim\(anim\);/, '导出 setRouteAnim');
  const anim = between(V3, '/** 按进度把一条线段', '/** 被关联元素在 three 里的落点');
  assert.match(anim, /const raw = \(now - t0\) \/ 250;/, 'progress = (now - t0) / 250');
  assert.match(anim, /return Math\.max\(0, Math\.min\(1, raw\)\);/, 'clamp 到 [0, 1]');
  assert.match(anim, /const k = Math\.max\(0, Math\.min\(1, progress\)\);/, 'setRouteReveal 的进度 clamp');
  assert.match(anim, /geo\.setDrawRange\(0, Math\.floor\(\(total \* k\) \/ 3\) \* 3\);/, '按索引逐排从 a 端长到 b 端');
  assert.match(anim, /if \(rec\.group\) rec\.group\.visible = k > 0;/);
  assert.match(anim, /if \(rec\.decor\) rec\.decor\.visible = k >= 1;/, '播完才显示中点标记');
  assert.match(anim, /requestAnimationFrame\(stepRouteAnim\)/, '自己排 rAF');
  assert.match(anim, /setTimeout\(stepRouteAnim, 16\)/, '没有 rAF 退回定时器');
  assert.match(anim, /routeAnim = null;\n      updateCamera\(\);/, '播完自己停');
  assert.match(anim, /if \(!edgeId \|\| !Number\.isFinite\(t0\)\) \{\n\s*stopRouteAnim\(\);\n\s*updateCamera\(\);/, 'null 立刻按完整画');
  assert.doesNotMatch(anim, /\.routeNodes\s*=|routeEdges\s*=|model\.route/, '动效期间不改 model');
  assert.doesNotMatch(anim, /group\.scale\.x/, '折线光带不能用旧直线缩放');
  assert.match(V3, /function stopRouteAnim\(\) \{[\s\S]{0,800}if \(rec\) setRouteReveal\(rec, 1\);/, '停掉时恢复完整');
  assert.match(V3, /function buildRoutes\(\) \{\n\s*stopRouteAnim\(\);/, '重建路线先停动效');
});

test('交互：路线工具激活时左键只报 onRoutePointer（pos 三维 / hitRef / mods），不选不拖不建形', () => {
  const pd = between(V3, "renderer.domElement.addEventListener('pointerdown'", "renderer.domElement.addEventListener('pointermove'");
  const rule = between(pd, '// 网状路线工具（放置 / 连线，或按住 Ctrl / Alt 临时落点）', '// 工具武装：左键');
  assert.match(rule, /if \(event\.button === 0 && routeTool\.active\n\s*&& \(routeTool\.mode !== '' \|\| event\.ctrlKey \|\| event\.altKey\)\) \{/);
  assert.match(rule, /callbacks\.onRoutePointer\(\{\n\s*pos: routePointerPos\(event\),\n\s*hitRef: routeHitAt\(event\),\n\s*mods: routeModsOf\(event\),/);
  assert.match(rule, /return;\n    \}/, '按下直接 return');
  const mods = between(V3, 'function routeModsOf(event) {', 'function cancelRouteNodeDrag() {');
  assert.match(mods, /\{ shift: Boolean\(event\.shiftKey\), ctrl: Boolean\(event\.ctrlKey\), alt: Boolean\(event\.altKey\) \}/);
  assert.ok(pd.indexOf('event.button === 0 && routeTool.active') < pd.indexOf('if (tool && event.button === 0)'), '路线指针排在工具起草之前');
});

test('交互：3D 落点「点哪面贴哪面」——射线命中的那个面的高度；路线命中体不算面', () => {
  const pos = between(V3, 'function routePointerPos(event) {', 'function routeModsOf(event) {');
  assert.match(pos, /if \(ud\.routeHit\) continue;/, '命中体不算落点面');
  assert.match(pos, /const d = threeToDesign\(\[hit\.point\.x, hit\.point\.y, hit\.point\.z\]\);/, '取射线命中点的三维设计坐标');
  assert.match(pos, /return \[d\[0\], d\[1\], d\[2\]\];/, '给三维 pos');
  assert.match(pos, /const flat = designPointFromGround\(event, 0\);\n\s*return flat \? \[flat\[0\], flat\[1\], 0\] : null;/, '没命中面退回 0 平面');
});

test('交互：点中节点即选中并可拖动（拖过 3px 才 start → 每次移动 move → 松手 end；Esc / 右键 cancel）；线段只选不拖', () => {
  const pd = between(V3, "renderer.domElement.addEventListener('pointerdown'", "renderer.domElement.addEventListener('pointermove'");
  const hitBlock = between(pd, 'callbacks.onSelect(hit.ref, { x: event.clientX, y: event.clientY, add: false });', 'const hitShape = hit.ref && hit.ref.type');
  assert.match(hitBlock, /if \(hit\.ref && hit\.ref\.type === 'route-node'\) \{\n\s*routeNodeDrag = \{ nodeId: String\(hit\.ref\.id\), sx: event\.clientX, sy: event\.clientY, started: false \};/, '点节点先选中，再起拖动待定手势');
  assert.match(hitBlock, /if \(hit\.ref && hit\.ref\.type === 'route-edge'\) return;/, '线段只点选不拖动');
  const pm = between(V3, "renderer.domElement.addEventListener('pointermove'", 'function finishCreate(');
  const drag = between(pm, '// 路线节点拖动', 'if (cutCreate) {');
  assert.match(drag, /if \(Math\.hypot\(event\.clientX - routeNodeDrag\.sx, event\.clientY - routeNodeDrag\.sy\) <= 3\) return;/, '拖过 3px 才算拖动');
  assert.match(drag, /callbacks\.onRouteNodeDrag\(routeNodeDrag\.nodeId, 'start', null\)/);
  assert.match(drag, /callbacks\.onRouteNodeDrag\(routeNodeDrag\.nodeId, 'move', routePointerPos\(event\)\)/, '每次移动报三维 pos（不吸附）');
  assert.doesNotMatch(drag, /snap|routePickPoint/, '3D 拖动不吸附');
  const fin = between(V3, 'function finish(event, cancelled = false) {', 'if (cutCreate) {');
  assert.match(fin, /callbacks\.onRouteNodeDrag\(gesture\.nodeId, cancelled \? 'cancel' : 'end', cancelled \? null : routePointerPos\(event\)\)/, '松手 end / pointercancel 给 cancel');
  const esc = between(V3, "window.addEventListener('keydown'", "window.addEventListener('keyup'");
  assert.match(esc, /if \(event\.key === 'Escape'\) \{/, 'Esc 处理');
  assert.match(esc, /if \(cancelRouteNodeDrag\(\)\) \{ event\.preventDefault\(\); return; \}/, 'Esc 先中断节点拖动（cancel）');
  const blur = between(V3, "window.addEventListener('blur'", '});');
  assert.match(blur, /cancelRouteNodeDrag\(\);/, '失焦取消拖动');
});

test('交互：工具激活且 mode 非空时右键 / Esc 调 onRouteCancel（不摇镜、不触发别的右键行为）', () => {
  const pd = between(V3, "renderer.domElement.addEventListener('pointerdown'", "renderer.domElement.addEventListener('pointermove'");
  const right = between(pd, 'if (event.button === 2) {', 'if (event.button !== 0) return;');
  assert.match(right, /if \(cancelRouteNodeDrag\(\)\) return;/, '右键先中断节点拖动');
  assert.match(right, /if \(routeTool\.active && routeTool\.mode !== ''\) \{\n\s*if \(callbacks\.onRouteCancel\) callbacks\.onRouteCancel\(\);\n\s*return;\n\s*\}/, '工具放置 / 连线模式右键取消');
  assert.ok(right.indexOf('onRouteCancel') < right.indexOf("type: 'orbit'"), '取消不摇镜');
  const esc = between(V3, "window.addEventListener('keydown'", "window.addEventListener('keyup'");
  assert.match(esc, /if \(routeTool\.active && routeTool\.mode !== ''\) \{\n\s*event\.preventDefault\(\);\n\s*if \(callbacks\.onRouteCancel\) callbacks\.onRouteCancel\(\);\n\s*return;/, 'Esc 取消路线工具');
});

test('交互：Ctrl 不再加选（add: false）；Shift 轻点加选保留，且对路线节点 / 线段不转 lift', () => {
  const pd = between(V3, "renderer.domElement.addEventListener('pointerdown'", "renderer.domElement.addEventListener('pointermove'");
  assert.match(pd, /callbacks\.onSelect\(hit\.ref, \{ x: event\.clientX, y: event\.clientY, add: false \}\)/, '普通点选 add 恒为 false');
  assert.doesNotMatch(pd, /add: Boolean\(event\.ctrlKey/, 'Ctrl 不再加选');
  assert.match(pd, /const routeOnly = Boolean\(hit\.ref && \(hit\.ref\.type === 'route-node' \|\| hit\.ref\.type === 'route-edge'\)\);/, '路线命中只做 Shift 轻点');
  assert.match(pd, /plane: liftPlaneAt\(hit\.point \|\| origin\), startY: origin\.y, routeOnly,/, 'shiftTap 机制保留');
  const pm = between(V3, "renderer.domElement.addEventListener('pointermove'", 'function finishCreate(');
  const conv = between(pm, 'if (shiftTap && !drag) {', 'if (emptyPress && !drag) {');
  assert.match(conv, /if \(tap\.routeOnly\) return;/, '路线命中 Shift 拖动不转 lift');
  const fin = between(V3, 'function finish(event, cancelled = false) {', "addEventListener('pointerup'");
  assert.match(fin, /callbacks\.onSelect\(tap\.ref, \{ x: tap\.x, y: tap\.y, add: true \}\)/, 'Shift 轻点加选');
});

// ---- 5. 文字：平时不出（对齐预览图），只在选中 / 悬停时出 ----

test('文字：路线节点平时不显示名字牌；选中 / 悬停才出 routeNodeTitle + routeNodeDetail（沿用 content-label 口径）', () => {
  const label = between(V3, '  function routeNodeLabelCandidates() {', '  /** 内容缩放文字（3D DOM 覆盖层）');
  assert.match(label, /key: 'route-node:' \+ String\(node\.id\),/, 'key 与选中 / 悬停键 route-node:<id> 对齐');
  assert.match(label, /const title = routeNodeTitle\(node\);/, '第一行 = routeNodeTitle(node)');
  assert.match(label, /const detail = routeNodeDetail\(node\);/, '第二行 = routeNodeDetail(node)');
  assert.match(label, /extras: detail \? \[detail\] : \[\],/);
  const rc = between(V3, '  function repositionContentLabels() {', '  // ---- 量尺');
  assert.match(rc, /for \(const item of \[\.\.\.buildContentLabels\(model\), \.\.\.routeNodeLabelCandidates\(\)\]\)/, '走同一套 buildContentLabels / 档位 / 避让');
  const nodeBranch = between(rc, "if (item.refType === 'route-node') {", '} else {');
  assert.match(nodeBranch, /if \(!forced\) continue;/, '平时不画名字牌');
  assert.match(nodeBranch, /lines = \[item\.name, \.\.\.\(Array\.isArray\(item\.extras\) \? item\.extras : \[\]\)\];/, '选中 / 悬停时名称 + 明细都出');
  assert.match(rc, /content-label-' \+ \(i === 0 \? 'name' : 'detail'\)/, '沿用 content-label 字号体系');
  const hover = between(V3, 'function emitHover(event) {', 'function liftPlaneAt(point) {');
  assert.match(hover, /'route-node'\]\.includes\(hoverRef\.type\)/, '悬停路线节点也会点亮第二行');
  assert.match(hover, /if \(hoverKey !== hoverContentKey\)/, '悬停变化重排文字');
});

// ---- 6. 选中与引导绑定 ----

test('选中：节点加高亮外圈、线段加粗高亮；选中的引导带 nodeId 时高亮该节点和它的线段（只描边，不改类型颜色）', () => {
  const sel = between(V3, '  function drawSelection() {', '  function fitView() {');
  assert.match(sel, /if \(selection\.type === 'route-node'\) \{\n\s*const node = routeNodeOf\(selection\.id\);/, '选中节点');
  assert.match(sel, /selectionGroup\.add\(routeNodeHighlightRing\(st, routeNodeThree\(node\)\)\);/, '节点高亮外圈');
  assert.match(sel, /if \(selection\.type === 'route-edge'\) \{\n\s*const edge = routeEdgeOf\(selection\.id\);/, '选中线段');
  assert.match(sel, /routeEdgeStroke\(selectionGroup, edge, Math\.max\(0\.08, st\.width3d \* 1\.1 \+ 0\.08\), 0\.45\);/, '线段加粗高亮');
  assert.match(sel, /if \(ref\.type === 'route-node'\) \{\n\s*const node = routeNodeOf\(ref\.id\);/, '多选也能高亮路线节点');
  assert.match(sel, /if \(ref\.type === 'route-edge'\) \{/, '多选也能高亮路线线段');
  const helper = between(V3, '  function routeNodeHighlightRing(st, p) {', '  /** 网状路线（体验层）');
  assert.match(helper, /new THREE\.TorusGeometry\(st\.nodeRadius3d \+ 0\.45/, '外圈半径在节点外');
  assert.match(helper, /new THREE\.Color\(selectInk\(\)\), transparent: true, opacity: 0\.95, depthTest: false/, '高亮外圈只描边');
  const guide = between(V3, "    if (selection.type === 'guide') {", "    if (selection.type === 'route-node') {");
  assert.match(guide, /guideBindingTargetThree\(guide\)/);
  assert.match(guide, /const boundRec = routeNodeOf\(guide\.nodeId\);/, '引导绑定读 guide.nodeId');
  assert.match(guide, /String\(edge\.a\) !== String\(guide\.nodeId\) && String\(edge\.b\) !== String\(guide\.nodeId\)/, '只挑绑在这个节点上的线段');
  assert.match(guide, /const est = routeNodeKindStyle\(edge\.kind\);/);
  assert.match(guide, /routeEdgeStroke\(selectionGroup, edge, est\.width3d \+ 0\.12, 0\.26\);/, '线段加贴地描边');
  const stroke = between(V3, '  function routeEdgeStroke(group, edge, radius, opacity) {', '  /** 路线节点高亮外圈');
  assert.match(stroke, /const pts = routeEdgeThreePath\(edge\);/);
  assert.match(stroke, /routePathTubeGeometry\(pts, radius\)/, '选中 / 引导描边也沿贴地折线');
  const binding = between(V3, '  function guideBindingTargetThree(guide) {', '  /** 画一条引导的子节点');
  assert.match(binding, /typeof guide\.nodeId !== 'string'/, '绑定字段 = guide.nodeId');
  assert.match(binding, /const node = routeNodeOf\(guide\.nodeId\);/, '从 model.routeNodes 找节点');
  assert.doesNotMatch(binding, /routeId|\.at\b/, '旧的 routeId + at 绑定已退役');
});

test('fit：支持 route-node / route-edge 取景（节点本身 / 线段两端），旧的 route 已不在', () => {
  const fit = between(V3, '    fit(ref) {', "    /** mode='keep'");
  assert.match(fit, /if \(ref\.type === 'route-node' \|\| ref\.type === 'route-edge'\) \{/);
  assert.match(fit, /const node = routeNodeOf\(ref\.id\);/);
  assert.match(fit, /const edge = routeEdgeOf\(ref\.id\);/);
  assert.match(fit, /const a = routeNodeOf\(edge\.a\);/);
  assert.match(fit, /const b = routeNodeOf\(edge\.b\);/);
  assert.doesNotMatch(fit, /ref\.type === 'route'(?![-\w])/);
});

test('路线节点 ref / 线段 ref 都带 userData.ref，且命中体与可见网格使用同一 ref', () => {
  const build = between(V3, 'function buildRoutes() {', '/** 停掉连线动效');
  assert.match(build, /const ref = \{ type: 'route-node', id: String\(node\.id\) \};/);
  assert.match(build, /const ref = \{ type: 'route-edge', id: String\(edge\.id\) \};/);
  assert.match(build, /dot\.userData = \{ ref, kind: 'route-node', color \};/);
  assert.match(build, /mesh\.userData = \{ ref, kind: 'route-edge', color: ink\(st\.paletteKey\) \|\| ink\('fg'\) \};/);
  assert.match(build, /pick\.userData = \{ ref, routeHit: true \};/);
  assert.match(build, /hit\.userData = \{ ref, routeHit: true \};/);
});

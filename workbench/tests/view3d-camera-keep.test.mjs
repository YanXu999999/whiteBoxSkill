// TASK-031：3D 拖动移动后镜头保持 —— 只有拖动链路传 keepCamera，其它重建路径照旧重新适配。
// 相机模型（updateCamera / fitView / resetDefaultView / camBasis）不改，所以这里是源码契约 + 一处纯逻辑断言。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');

function slice(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `找不到 ${startMarker}`);
  const b = endMarker ? src.indexOf(endMarker, a) : -1;
  return b > a ? src.slice(a, b) : src.slice(a);
}

test('build(opts)：keepCamera 为真时不重新适配，其余一律照旧 fitView', () => {
  assert.match(VIEW3D, /function build\(opts\) \{/);
  assert.ok(VIEW3D.includes('if (!(opts && opts.keepCamera)) fitView();'));
  const build = slice(VIEW3D, 'function build(opts) {', 'function drawSelection() {');
  // 只有这一处条件适配：其它地方仍是直接 fitView()
  assert.equal((build.match(/fitView\(\);/g) || []).length, 1);
});

test('相机模型没动：fitView 仍算距离、reset() 仍是 fitView、resetDefaultView 仍设 yaw/pitch/distance', () => {
  assert.ok(VIEW3D.includes('cam.distance = (diagonal / (2 * Math.tan(fov / 2))) * 0.92 + 4;'));
  assert.ok(VIEW3D.includes('reset() { fitView(true); }'));
  const reset = slice(VIEW3D, 'function resetDefaultView() {', '  // ---- 交互 ----');
  assert.ok(reset.includes('cam.yaw = DEFAULT_YAW;'));
  assert.ok(reset.includes('cam.pitch = DEFAULT_PITCH;'));
  assert.ok(reset.includes('cam.distance = fitDistanceForBox('));
});

test('setModel 把 opts 透传给 build（keepCamera 决定要不要重新适配）', () => {
  assert.ok(VIEW3D.includes('setModel(nextModel, nextSelection, opts) {'));
  const setModel = slice(VIEW3D, 'setModel(nextModel, nextSelection, opts) {', 'setSelection(next) {');
  assert.ok(setModel.includes('build(opts);'));
});

test('main.js：编辑链路默认保镜头 —— commitEdit / undo / redo 都走 refresh3dAfterRebuild', () => {
  const helper = slice(MAIN, 'function refresh3dAfterRebuild(opts) {', '/** 一次编辑落定。');
  assert.ok(helper.includes('view3d.setModel(state.model, state.selection, { keepCamera: true, ...opts });'),
    '改参数 / 删除 / 复制 / 拆散都不该把镜头弹回全景');
  assert.ok(helper.includes('view3dModelRef = state.model;'), '同一次重建别让 renderAll 再适配一次');
  assert.ok(helper.includes("if (!view3d || state.view !== '3d') return;"), '只在 3D 页签里重建');
  const commit = slice(MAIN, 'function commitEdit(opts) {', 'function applyGeometry(ref, aabb) {');
  assert.ok(commit.includes('refresh3dAfterRebuild(opts);'));
  // 拖动移动与 3D 改坡度照旧带 keepCamera（显式传，行为不变）。
  const move = slice(MAIN, 'function applyMove(ref, delta) {', 'function undo() {');
  assert.ok(move.includes('commitEdit({ keepCamera: true });'));
  assert.ok(MAIN.includes('applySegmentSlope(toolId, index, input, { keepCamera: true })'));
  // 撤销 / 重做要在 renderAll 之前重建 3D：否则 renderStageHost 会按「换模型」重新适配一次。
  for (const [name, end] of [['function undo() {', 'function redo() {'], ['function redo() {', 'function deleteSelection() {']]) {
    const block = slice(MAIN, name, end);
    assert.ok(block.includes('refresh3dAfterRebuild();'), `${name} 要保镜头`);
    assert.ok(block.indexOf('refresh3dAfterRebuild();') < block.indexOf('renderAll();'), `${name} 先刷新 3D 再重绘`);
  }
});

test('新建 / 改参数都不重新适配：MAIN 里没有 keepCamera: false，建完只补最小平移', () => {
  assert.equal((MAIN.match(/keepCamera: false/g) || []).length, 0,
    '任何新建 / 编辑链路都不许要求重新适配（建完通道画面跳一下就是这条）');
  const add = slice(MAIN, 'function addNewShape(kind', 'function placementAreas() {');
  assert.match(add, /commitEdit\(\);/, '加墙按默认保画面');
  assert.match(add, /view2d\.reveal\(ref\)/, '2D 只补最小平移');
  assert.doesNotMatch(add, /view3d\.setModel/, '3D 不许再 setModel 弹回全景');
  const create = slice(MAIN, 'function createToolFromCanvas(payload) {', 'async function openProject()');
  assert.match(create, /commitEdit\(\);/, '建工具按默认保画面');
  assert.match(create, /view2d\.reveal\(state\.selection\)/, '2D 只补最小平移');
  assert.doesNotMatch(create, /view3d\.setModel/, '建完不许第二遍 setModel（那是一次 fitView）');
});

test('3D 切楼层（总览 / 1F / 2F）不重新适配：只换哪一层亮、哪一层暗', () => {
  const switchLevel = slice(VIEW3D, 'setLevelFilter(index) {', 'setIsometric(value) {');
  assert.match(switchLevel, /levelFilter = index;/);
  assert.match(switchLevel, /build\(\{ keepCamera: true \}\)/, '切层重建要保镜头');
  assert.doesNotMatch(switchLevel, /build\(\);/, '不许走会 fitView 的无参 build');
});

test('3D 新建后的 reveal：只补最小平移，不重新取景 / 不改距离与朝向', () => {
  const reveal = slice(VIEW3D, 'function reveal() {', 'function pickAt(event) {');
  assert.ok(reveal.length > 0, '找得到 reveal');
  assert.match(reveal, /minimalRevealShift/, '按像素补最小平移');
  assert.match(reveal, /addScaledVector\(basis\.right/);
  assert.match(reveal, /addScaledVector\(basis\.up/);
  assert.doesNotMatch(reveal, /fitView|reframe\(|cam\.distance\s*=|cam\.yaw\s*=|cam\.pitch\s*=/,
    '平移不许顺带重新取景或改镜头姿态');
  assert.match(VIEW3D, /\/\*\* 新建东西之后的收尾[\s\S]{0,80}?reveal,/, '挂到返回对象上');
});

test('2D 里提交编辑也保镜头：任何 setModel 都必须显式给 keepCamera', () => {
  // 2026-12-13 用户实测：3D 里 F 聚焦 → 切 2D 选另一件、F 聚焦 → 切回 3D，画面变了。
  // 根因是 2D 画布的 onCommit（2D 里点一下 / 拖完就提交）直接 setModel 不带 keepCamera：
  // 3D 画布此时是隐藏的，但 build() 末尾照样 fitView —— 按整关重算 distance / target，
  // 切回 3D 看到的自然是一个重新框过的全景。
  const commit2d = slice(MAIN, 'onCommit: () => {', 'onMeasurePoint:');
  assert.ok(commit2d.includes('view3d.setModel(state.model, state.selection, { keepCamera: true });'),
    '2D 提交也要保镜头');
  assert.doesNotMatch(MAIN, /view3d\.setModel\(state\.model, state\.selection\);/,
    '无参 setModel = fitView = 相机被按整关重算，任何调用点都不许再出现');
});

test('2D 改 / 选之后切回 3D 保镜头；换关卡才重新适配（2026-12-13 用户拍板）', () => {
  // 切页签仍走 renderStageHost 的模型引用守卫；但「同一关里 2D 改过」不许重新适配：
  // 只有这一关的 3D 镜头还没定型过（第一次进 3D）、或换了关卡，才走普通 setModel（fitView）。
  const host = slice(MAIN, 'function renderStageHost() {', '// ---------- 图 ----------');
  assert.ok(host.includes('if (view3dModelRef !== state.model) {'), '仍按模型引用守卫');
  assert.ok(host.includes('view3d.setModel(state.model, state.selection, view3dLevelFramed ? { keepCamera: true } : undefined);'),
    '同一关里切回 3D 要 keepCamera；镜头没定型过才重新适配');
  assert.ok(host.includes('view3dLevelFramed = true;'), '进过 3D 之后这一关的镜头就算定型');
  const load = slice(MAIN, 'function loadLevel(payload, projectInfo, options = {}) {', 'async function openProject() {');
  assert.ok(load.includes('if (!sameFile) view3dLevelFramed = false;'),
    '换关卡才清标记（下一次进 3D 按新数据重新适配）；同一份文件重载照旧保镜头');
  // 改参数 / 删 / 复制 / 拆散 / 拆墙件：commitEdit 已经在 3D 里保镜头重建过，
  // 末尾再 setModel 一次（新模型引用）会 build + fitView —— 那就是「改参数画面跳」。
  assert.doesNotMatch(
    MAIN,
    /renderAll\(\);\s*\n\s*if \((?:view3d && state\.view === '3d'|state\.view === '3d' && view3d)\) view3d\.setModel/,
    'renderAll 之后不许补 setModel',
  );
  const calls = MAIN.match(/view3d\.setModel\([^;]*?\)/g) || [];
  // 七处：刷新 3D（保镜头）/ 3D 改坡度两处（失败与成功）/ 载入换图 / 校验刷新 / 2D 拖完补一次 /
  // 拖动路线节点时跟着重画（同样保镜头）。（模型库回来后重画模型实例那处已随 B8 旧模型库清理删除。）
  assert.equal(calls.length, 7, `调用点应只剩 7 处：${calls.join(' | ')}`);
  for (const call of calls) {
    assert.ok(call.includes('state.model'), `仍是 state.model: ${call}`);
  }
});

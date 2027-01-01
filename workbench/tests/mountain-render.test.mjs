// 山体 3b-2 渲染层：2D（plan 实心 + polygon 可编辑边界 + 路径点手柄）/ 3D（通用 shape.mesh + 选中虚线 + 顶点手柄）
// / 面板字段（地貌 / 高度 / z / 谷宽仅峡谷 / 岩石数量 / 岩石大小 / 种子 + 换一批 / 定稿 / problems）/ main.js 接线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createMountain, setToolField, setMountainPath, findTool, createPolyPlatform, createPolyRoom, setPolyPlatformPath, setPolyRoomPath } from '../src/shared/leveltools.js';
import { buildModel } from '../src/shared/model.js';
import { sideHtml } from '../src/renderer/panels.js';
import { nearPanelHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const VIEW2D = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const VIEW3D = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const PANELS = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');

/** 截一段源码：从 from 起、到 to 前为止（任一端找不到就红）。 */
function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

function blankDoc(area = { id: 'A1', aabb: [0, 60, 0, 60, 0, 30] }) {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'MR1', name: 'mountain-render', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(area))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function makeMountainDoc(extra = {}) {
  const doc = blankDoc();
  const res = createMountain(doc, [[3, 2], [19, 2], [21, 12], [13, 19], [4, 16]], { area: doc.areas[0], height: 12, ...extra });
  assert.equal(res.ok, true, res.reason);
  return { doc, tool: res.tool, shape: res.shapes ? res.shapes[0] : doc.birdseye.shapes[0] };
}

const sideOfDoc = (doc, shapeId) => {
  const model = buildModel(doc);
  return sideHtml({
    model, doc, selection: { type: 'shape', id: shapeId },
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' }, sideTab: 'props',
  });
};

// ---------------------------------------------------------------------------
// 2D
// ---------------------------------------------------------------------------

test('2D 山体分支：plan 实心填充 + polygon 描边（可编辑边界），不再调旧棱台几何，重叠全部保留', () => {
  const v2 = slice(VIEW2D, "if (shape.kind === 'mountain') {", '} else if (deck) {');
  assert.match(v2, /Array\.isArray\(shape\.polygon\) && shape\.polygon\.length >= 3 \? shape\.polygon : null/);
  assert.match(v2, /Array\.isArray\(shape\.plan\) && shape\.plan\.length >= 3 \? shape\.plan : null/);
  assert.match(v2, /<polygon class="s2-mountain-plan" points="\$\{pointStr\(fillPoly\)\}" fill="\$\{color\}"/, 'plan 用图例色实心填充');
  assert.match(v2, /<polygon class="s2-mountain-area" points="\$\{pointStr\(outer\)\}" fill="none" stroke="\$\{ink\('accent'\)\}"/, 'polygon 只描边（可编辑边界）');
  assert.doesNotMatch(v2, /mountainInsetPolygon|mountainApex/, '不再用旧棱台几何画山体');
  assert.doesNotMatch(VIEW2D, /mountainInsetPolygon|mountainApex/, '2D 渲染层完全不引用旧棱台符号');
  // 不再有逐块去重 / 避让：山体分支里没有 Set / 跳过逻辑；plan 各画各的
  assert.doesNotMatch(v2, /new Set\(|continue;|return;/);
  // 计数桶口径保持（山体仍排在最低绘制层）
  assert.match(VIEW2D, /floor: 0, platform: 0, bridge: 0, ramp: 0, stair: 0, prop: 0, mountain: 0,/);
  // collision 不进 2D：山体分支不读 shape.collision
  assert.doesNotMatch(v2, /shape\.collision/);
  assert.doesNotMatch(VIEW2D, /shape\.collision/);
});

test('2D 路径手柄：山体（闭合路径）有顶点 / 边中点菱形加点 / 顶点旁删点，点击经 onPathInsert / onPathRemove 分派', () => {
  const handles = slice(VIEW2D, 'function paintPathHandles(', 'function paintDraftSlopeInput(');
  // 闭合路径：山体纳入顶点手柄（closed 含 mountain）与加点 / 删点
  assert.match(VIEW2D, /toolRec\.type === 'polyroom' \|\| toolRec\.type === 'polyplatform' \|\| toolRec\.type === 'mountain'\) \? toolRec\.polygon/);
  assert.match(handles, /const closed = Boolean\(toolRec && \(toolRec\.type === 'polyroom' \|\| toolRec\.type === 'polyplatform' \|\| toolRec\.type === 'mountain'\)\)/);
  const mountainBlock = slice(handles, "if (closed && toolRec.type === 'mountain') {", "if (!closed && toolRec.type === 'corridor') {");
  assert.match(mountainBlock, /data-path-kind="insert" data-path-index="\$\{i\}"/, '每条边中点一个加点菱形');
  assert.match(mountainBlock, /const j = \(i \+ 1\) % n;/, '末边回到起点（闭合）');
  assert.match(mountainBlock, /data-path-kind="remove" data-path-index="\$\{i\}"/, '每个顶点旁一个删点');
  assert.match(mountainBlock, /rotate\(45 /, '加点是菱形');

  const down = slice(VIEW2D, 'if (pathHit && (pathHit.kind === \'insert\' || pathHit.kind === \'remove\')', 'if (pathHit && selection && selection.type === \'water\'');
  assert.match(down, /hitTool\.type === 'corridor' \|\| hitTool\.type === 'mountain'/);
  assert.match(down, /callbacks\.onPathInsert\(hitTool\.id, pathHit\.index\)/);
  assert.match(down, /callbacks\.onPathRemove\(hitTool\.id, pathHit\.index\)/);

  // 山体顶点自由拖（不把相邻边拉成横平竖直，才能拖出不规则轮廓）
  assert.match(VIEW2D, /free: toolRec\.type === 'stair' \|\| toolRec\.type === 'mountain'/);
  assert.match(VIEW2D, /pathEdit\.kind === 'point' && pathEdit\.free/);
});

// ---------------------------------------------------------------------------
// 3D
// ---------------------------------------------------------------------------

test('3D 山体：走通用 shape.mesh（meshShapeMesh）分支，不再走旧 mountainMesh；带 mesh 的分支排在 cut / box 之前', () => {
  const buildBody = slice(VIEW3D, 'function build(opts) {', 'buildCeilingPreviews();');
  assert.match(buildBody, /shape\.mesh && Array\.isArray\(shape\.mesh\.v\) && Array\.isArray\(shape\.mesh\.t\)/);
  assert.match(buildBody, /meshShapeMesh\(shape, color/);
  assert.doesNotMatch(buildBody, /mountainMesh\(/, 'build() 不再调旧 mountainMesh');
  assert.doesNotMatch(buildBody, /shape\.kind === 'mountain'\) \{\s*\n\s*\/\/ 山体（TASK-058）/, '旧山体专用分支已删');
  const meshIdx = buildBody.indexOf('shape.mesh && Array.isArray(shape.mesh.v)');
  for (const later of ["shape.kind === 'cut') {", "shape.kind === 'railing') {", "shape.kind === 'stair') {", 'shape.obb) {', 'boxMesh(shape.aabb, color,']) {
    const idx = buildBody.indexOf(later);
    assert.ok(idx > meshIdx, '通用 mesh 分支必须排在 ' + later + ' 之前（带 mesh 的山体先被它接住）');
  }
  // 通用 mesh 材质沿用现有约定：Lambert + DoubleSide + 白盒灰（color 从外面传 shapeColor）
  const meshFn = slice(VIEW3D, 'function meshShapeMesh(', 'function obbBasis(');
  assert.match(meshFn, /new THREE\.MeshLambertMaterial\(/);
  assert.match(meshFn, /side: THREE\.DoubleSide/);
  assert.match(meshFn, /mesh\.userData = \{ ref, baseOpacity/);
  // 点选 / 拖动 / Shift 拖高 / 缩放：mesh 进 meshes 数组（raycast 命中）→ 现有链路
  assert.match(buildBody, /shapesGroup\.add\(mesh\);\s*\n\s*meshes\.push\(mesh\);/);
  // 3b-3b 收口：旧 mountainMesh 已从 view3d.js 删除（源码 0 命中）
  assert.ok(!VIEW3D.includes('mountainMesh'), '旧 mountainMesh 已删');
  // 预览虚线仍认山体的新字段（polygon + aabb[4]），天花板预览认 shape.mesh
  assert.match(buildBody, /if \(shape\.kind === 'mountain' && model\.preview && Array\.isArray\(shape\.polygon\) && shape\.polygon\.length >= 3\)/);
  const ceiling = slice(VIEW3D, 'function buildCeilingPreviews() {', 'function build(opts) {');
  assert.match(ceiling, /shape\.mesh && Array\.isArray\(shape\.mesh\.v\) && Array\.isArray\(shape\.mesh\.t\)\s*\n\s*\? meshShapeMesh\(shape, color/);
});

test('3D 选中山体：虚线画区域边界（polygon @ 底面 z），并给 DOM 顶点手柄（拖点 / 加点 / 删点，撤销只在松手时落定）', () => {
  // 选中虚线边界
  const sel = slice(VIEW3D, "if (selection.type !== 'shape') return;\n    const shape = model.shapes.find", '// 转过角度的构件：选中描边按它自己的朝向画');
  assert.match(sel, /shape\.kind === 'mountain' && Array\.isArray\(shape\.polygon\) && shape\.polygon\.length >= 3/);
  assert.match(sel, /new THREE\.LineLoop\(/);
  assert.match(sel, /new THREE\.LineDashedMaterial\(/);
  assert.match(sel, /boundary\.computeLineDistances\(\)/);
  assert.match(sel, /boundary\.raycast = \(\) => \{\}/);
  assert.match(sel, /shape\.aabb\[4\]/);

  // 手柄：DOM 覆盖层 + 选中单件才显示 + 顶底让位（工具武装 / 剔除起草 / 多选）
  const block = slice(VIEW3D, 'const mountainHandleLayer = document.createElement(\'div\');', 'const scene = new THREE.Scene();');
  assert.match(block, /className = 'v3-mountain-handles'/);
  assert.match(block, /pointerEvents: 'none'/);
  assert.match(block, /function selectedMountainTool\(/);
  assert.match(block, /if \(tool \|\| cutCreate\) return null;/);
  assert.match(block, /if \(selectionSet\.length > 1\) return null;/);
  assert.match(block, /function repositionMountainHandles\(/);
  assert.match(block, /function beginMountainHandleDrag\(/);
  assert.match(block, /function moveMountainHandleDrag\(/);
  assert.match(block, /function finishMountainHandleDrag\(/);
  assert.match(block, /addNode\('point', i\)/);
  assert.match(block, /addNode\('insert', i\)/);
  assert.match(block, /addNode\('remove', i\)/);
  // 拖动中不拍快照：只有 onEditStart 一次（按下时），move 只发 onMountainPathLive
  assert.doesNotMatch(block, /snapshot\(/, 'view3d 不碰撤销快照');
  const move = slice(block, 'function moveMountainHandleDrag(event) {', 'function finishMountainHandleDrag(cancelled) {');
  assert.match(move, /callbacks\.onMountainPathLive\(drag\.toolId, next\)/);
  assert.match(move, /rayDesignOnPlane\(event, planeOfFloorCut\(drag\.planeZ\)\)/, '落点走现有地面取点能力');
  const finish = slice(block, 'function finishMountainHandleDrag(cancelled) {', 'function endMountainHandleDrag()');
  assert.match(finish, /if \(callbacks\.onPathDragEnd\) callbacks\.onPathDragEnd\(\)/, '松手只提交一次');
  // 定稿时拖点被拒并给中文原因
  assert.match(block, /if \(info\.rec\.finalized === true\) \{\s*\n\s*if \(callbacks\.onPathReject\) callbacks\.onPathReject\(MOUNTAIN_FINALIZED_REASON\);/);
  // 加点 / 删点一次性交给主控（主控拍快照 + 中文提示）
  assert.match(block, /if \(kind === 'insert'\) \{ if \(callbacks\.onPathInsert\) callbacks\.onPathInsert\(info\.rec\.id, index\); return; \}/);
  assert.match(block, /if \(kind === 'remove'\) \{ if \(callbacks\.onPathRemove\) callbacks\.onPathRemove\(info\.rec\.id, index\); return; \}/);
  // 投影每帧跟着相机走（updateCamera 里重排）
  assert.match(VIEW3D, /repositionCutHandles\(\);\s*\n\s*repositionMountainHandles\(\);/);
});

// ---------------------------------------------------------------------------
// 面板
// ---------------------------------------------------------------------------

test('面板 · 山体字段齐全：地貌 / 高度 3–30 / 底面标高 z / 谷宽仅峡谷 / 岩石数量 / 岩石大小 / 种子只读 + 换一批 / 定稿', () => {
  const { doc, shape } = makeMountainDoc({ height: 12, landform: 'peak', rocks: { count: 2, size: 1 } });
  const html = sideOfDoc(doc, shape.id);
  assert.match(html, /工具 · 山体/);
  // 地貌下拉：五档中文 + 内部值
  const landformSel = slice(html, '<label>地貌</label><select', '</select>');
  for (const [value, label] of [['peak', '山峰'], ['ridge', '长岭'], ['mesa', '台地'], ['cliff', '悬崖'], ['canyon', '峡谷']]) {
    assert.match(landformSel, new RegExp('<option value="' + value + '"[^>]*>' + label + '</option>'), '地貌选项 ' + value);
  }
  assert.match(html, /<label>高度（米）<\/label>\s*<input type="number" step="0\.1" data-action="set-tool-field" data-field="height" value="12"/);
  assert.match(html, /3–30 米/, '高度口径写在提示里');
  assert.match(html, /<label>底面标高 z（米）<\/label>\s*<input type="number" step="0\.1" data-action="set-tool-field" data-field="z" value="0"/);
  // 山峰：没有谷宽
  assert.doesNotMatch(html, /data-field="canyonGap"/, '谷宽只在峡谷时出现');
  // 岩石数量 / 大小
  const countSel = slice(html, '<label>岩石数量</label><select', '</select>');
  for (const [value, label] of [['0', '无'], ['1', '少'], ['2', '中'], ['3', '多']]) {
    assert.match(countSel, new RegExp('<option value="' + value + '"[^>]*>' + label + '</option>'));
  }
  const sizeSel = slice(html, '<label>岩石大小</label><select', '</select>');
  for (const [value, label] of [['0', '小'], ['1', '中'], ['2', '大']]) {
    assert.match(sizeSel, new RegExp('<option value="' + value + '"[^>]*>' + label + '</option>'));
  }
  // 种子只读 + 换一批
  assert.match(html, /<label>种子<\/label>/);
  assert.match(html, /<span class="align-state" data-mountain-seed="0">0<\/span>/);
  assert.match(html, /<button type="button" class="btn tiny" data-action="reroll-mountain">换一批<\/button>/);
  // 定稿开关
  assert.match(html, /<input type="checkbox" data-action="set-tool-field" data-field="finalized" \/>/);
  // 未定稿：没有禁用、没有顶部提示
  assert.doesNotMatch(html, /mountain-finalized-hint/);
  assert.doesNotMatch(html, /data-field="landform" disabled/);
  // 旧字段退役
  assert.doesNotMatch(html, /data-field="slope"/);
  assert.doesNotMatch(PANELS, /DEFAULT_MOUNTAIN_SLOPE/);
});

test('面板 · 峡谷：谷宽只给 0.20 / 0.35 / 0.50；problems 逐条列出；定稿时其余字段禁用 + 顶部提示', () => {
  const { doc, tool, shape } = makeMountainDoc({ height: 10, landform: 'canyon' });
  assert.equal(setToolField(doc, tool.id, 'canyonGap', 0.35).ok, true);
  // 生成提示逐条列出（直接写进 shape.mountain.problems 后重建模型）
  doc.birdseye.shapes[0].mountain.problems = ['槽位 3（cliff_02）超出区域且无法拉回，已丢弃', '岩石只放下 2/2 块'];
  let html = sideOfDoc(doc, shape.id);
  const gapSel = slice(html, '<label>谷宽</label><select', '</select>');
  for (const gap of ['0.2', '0.35', '0.5']) {
    assert.match(gapSel, new RegExp('<option value="' + gap + '"'), '谷宽档 ' + gap);
  }
  assert.match(gapSel, /<option value="0\.35" selected>0\.35<\/option>/);
  assert.match(gapSel, />0\.20<\/option>/);
  assert.match(gapSel, />0\.50<\/option>/);
  assert.match(html, /<ul class="mountain-problems"[^>]*><li class="muted small">槽位 3（cliff_02）超出区域且无法拉回，已丢弃<\/li><li class="muted small">岩石只放下 2\/2 块<\/li><\/ul>/);

  // 定稿：除「定稿」外全部禁用 + 顶部提示
  assert.equal(setToolField(doc, tool.id, 'finalized', true).ok, true);
  html = sideOfDoc(doc, shape.id);
  assert.match(html, /<p class="panel-hint mountain-finalized-hint"[^>]*>已定稿，先取消定稿才能改<\/p>/);
  assert.match(html, /data-field="landform" disabled>/);
  assert.match(html, /data-field="height" value="10" disabled \/>/);
  assert.match(html, /data-field="z" value="0" disabled \/>/);
  assert.match(html, /data-field="canyonGap" disabled>/);
  assert.match(html, /data-field="rocks\.count" disabled>/);
  assert.match(html, /data-field="rocks\.size" disabled>/);
  assert.match(html, /data-action="reroll-mountain" disabled>换一批<\/button>/);
  // 定稿开关自身仍可点，且是勾上状态
  assert.match(html, /<input type="checkbox" data-action="set-tool-field" data-field="finalized" checked \/>/);
  assert.match(html, />已定稿<\/span>/);
});

test('近旁面板 · 山体同字段：地貌 / 高度 / z / 谷宽（仅峡谷）/ 岩石 / 种子 + 换一批 / 定稿 / problems，定稿禁用 + 顶部提示', () => {
  const { doc, tool, shape } = makeMountainDoc({ height: 9, landform: 'canyon' });
  doc.birdseye.shapes[0].mountain.problems = ['测试提示'];
  const rawShape = doc.birdseye.shapes[0];
  let html = nearPanelHtml({ doc, model: buildModel(doc) }, { type: 'tool', tool, shape: rawShape });
  for (const field of ['landform', 'height', 'z', 'canyonGap', 'rocks.count', 'rocks.size', 'finalized']) {
    assert.match(html, new RegExp('data-action="set-tool-field" data-field="' + field.replace('.', '\\.') + '"'), '近旁面板 ' + field);
  }
  assert.match(html, /data-action="reroll-mountain"/);
  assert.match(html, /换一批/);
  assert.match(html, /测试提示/);
  assert.doesNotMatch(html, /data-field="slope"/);
  // 非峡谷：没有谷宽
  const peak = makeMountainDoc({ height: 9, landform: 'peak' });
  const peakHtml = nearPanelHtml({ doc: peak.doc, model: buildModel(peak.doc) }, { type: 'tool', tool: peak.tool, shape: peak.doc.birdseye.shapes[0] });
  assert.doesNotMatch(peakHtml, /data-field="canyonGap"/);
  // 定稿：顶部提示 + 其余字段禁用
  assert.equal(setToolField(doc, tool.id, 'finalized', true).ok, true);
  html = nearPanelHtml({ doc, model: buildModel(doc) }, { type: 'tool', tool: findToolish(doc, tool.id), shape: doc.birdseye.shapes[0] });
  assert.match(html, /已定稿，先取消定稿才能改/);
  assert.match(html, /data-field="landform" disabled/);
  assert.match(html, /data-action="reroll-mountain" disabled/);
  assert.match(html, /data-field="finalized"/);
  assert.ok(shape.id);
});

function findToolish(doc, id) {
  return (doc.birdseye.tools || []).find((item) => item.id === id);
}

// ---------------------------------------------------------------------------
// main.js 接线
// ---------------------------------------------------------------------------

test('main.js：set-tool-field 支持地貌 / 谷宽 / 岩石 / 种子 / 定稿（复选框读 checked），z 走山体自己的高度区间', () => {
  const block = slice(MAIN, "if (action === 'set-tool-field') {", "$('sidePanel').addEventListener('change', onPanelChange);");
  assert.match(block, /const value = field === 'finalized' \? Boolean\(el\.checked\) : el\.value;/);
  assert.match(block, /setToolField\(state\.doc, tool\.id, field, value\)/);
  assert.match(block, /if \(!out\.ok\) \{\s*\n\s*state\.history\.pop\(\);\s*\n\s*toast\(out\.reason \|\| '这个参数改不了', 'bad'\);/);
  // z 先过 heightFitsBands，山体的区间口径在 heightIntervalOfTool 里
  assert.match(block, /if \(field === 'z'\) \{/);
  assert.match(block, /heightIntervalOfTool\(tool, target\)/);
  assert.match(MAIN, /if \(tool\.type === 'mountain'\) \{\s*\n\s*const h = toolOwnHeight\(tool\) > 0 \? toolOwnHeight\(tool\) : DEFAULT_MOUNTAIN_HEIGHT;\s*\n\s*return \[z, z \+ h\];/);
  // 字段名与 shared setToolField 的口径一致
  const shared = readFileSync(new URL('../src/shared/leveltools.js', import.meta.url), 'utf8');
  for (const field of ["field === 'landform'", "field === 'canyonGap'", "field === 'rocks.count'", "field === 'rocks.size'", "field === 'finalized'", "field === 'seed'"]) {
    assert.ok(shared.includes(field), 'shared setToolField 认识 ' + field);
  }
});

test('main.js：reroll-mountain 接线（侧栏 click + 近旁面板委托），定稿 / 被拒 toast 中文原因', () => {
  // 侧栏：按钮走 click 链（不是 change 链），放在 click 分发开头
  const clickChain = slice(MAIN, "$('sidePanel').addEventListener('click', (event) => {", 'const onPanelChange = (event) => {');
  assert.match(clickChain, /if \(action === 'reroll-mountain'\) \{ rerollSelectedMountain\(\); return; \}/, '换一批在侧栏 click 链里');
  // 近旁面板没有整套 click 分发，单兜一个
  assert.match(MAIN, /const target = event\.target && event\.target\.closest \? event\.target\.closest\('\[data-action="reroll-mountain"\]'\) : null;\s*\n\s*if \(target\) rerollSelectedMountain\(\);/);
  const fn = slice(MAIN, 'function rerollSelectedMountain() {', '/** 画布坡度输入（2D / 3D 共用）');
  assert.match(fn, /if \(tool\.finalized === true\) \{ toast\(MOUNTAIN_FINALIZED_REASON, 'bad'\); return; \}/);
  assert.match(fn, /snapshot\(\);/);
  assert.match(fn, /rerollMountain\(state\.doc, tool\.id\)/);
  assert.match(fn, /toast\(\`已换一批山体（种子 \$\{seed \? seed\.seed : '—'\}）\`, 'ok'\)/);
});

test('main.js：山体加点 / 删点动作（2D / 3D 共用 onPathInsert / onPathRemove 分派），删到少于 3 点被拒并给中文提示', () => {
  // 分派：通道走原来的 corridor 函数，山体走 insert/removeMountainPointAt
  const ins = slice(MAIN, 'function insertPathPointAt(toolId, segmentIndex) {', 'function removePathPointAt(toolId, pointIndex) {');
  assert.match(ins, /if \(tool\.type === 'mountain'\) \{ insertMountainPointAt\(toolId, segmentIndex\); return; \}/);
  assert.match(ins, /insertCorridorPointAt\(toolId, segmentIndex\)/);
  const rem = slice(MAIN, 'function removePathPointAt(toolId, pointIndex) {', 'function insertMountainPointAt(toolId, segmentIndex) {');
  assert.match(rem, /if \(tool\.type === 'mountain'\) \{ removeMountainPointAt\(toolId, pointIndex\); return; \}/);
  assert.match(rem, /removeCorridorPointAt\(toolId, pointIndex\)/);

  // 加点：边中点插入（末边回到点 0）+ 一次一步撤销 + 定稿拒绝中文提示
  const add = slice(MAIN, 'function insertMountainPointAt(toolId, segmentIndex) {', 'function removeMountainPointAt(toolId, pointIndex) {');
  assert.match(add, /if \(tool\.finalized === true\) \{ toast\(MOUNTAIN_FINALIZED_REASON, 'bad'\); return; \}/);
  assert.match(add, /const j = \(i \+ 1\) % n;/);
  assert.match(add, /next\.splice\(i \+ 1, 0, mid\)/);
  assert.match(add, /snapshot\(\);/);
  assert.match(add, /const out = applyMountainPath\(toolId, next\);/);
  assert.match(add, /state\.history\.pop\(\);/);
  assert.match(add, /renderAll\(\);/);

  // 删点：少于 3 点拒绝 + 中文提示；成功同样走 applyMountainPath（→ setMountainPath 重算）
  const del = slice(MAIN, 'function removeMountainPointAt(toolId, pointIndex) {', 'function rerollSelectedMountain() {');
  assert.match(del, /if \(tool\.finalized === true\) \{ toast\(MOUNTAIN_FINALIZED_REASON, 'bad'\); return; \}/);
  assert.match(del, /if \(poly\.length <= 3\) \{ toast\('山体至少要 3 个点（三角形最少），不能再删', 'bad'\); return; \}/);
  assert.match(del, /snapshot\(\);/);
  assert.match(del, /applyMountainPath\(toolId, next\)/);

  // 改区域唯一出口：applyMountainPath → setMountainPath(doc, id, points, area) → 重建 + 重画 + 标脏
  const apply = slice(MAIN, 'function applyMountainPath(toolId, points, opts = {}) {', 'function liveMountainPath(toolId, points) {');
  assert.match(apply, /setMountainPath\(state\.doc, toolId, points, area\)/);
  assert.match(apply, /if \(!opts\.live\) toast\(out\.reason/);
  assert.match(apply, /state\.dirty = true;/);
  assert.match(apply, /rebuild\(\);/);
  assert.match(apply, /renderSide\(\);/);
  assert.doesNotMatch(apply, /snapshot\(/, '拖动中实时重算不写撤销快照');

  // 拖动中实时重算（不拍快照），松手才落定一次；文档没变就撤掉空快照
  const live = slice(MAIN, 'function liveMountainPath(toolId, points) {', 'function endPathDrag() {');
  assert.match(live, /applyMountainPath\(toolId, points, \{ live: true \}\)/);
  assert.doesNotMatch(live, /snapshot\(/);
  const end = slice(MAIN, 'function endPathDrag() {', 'function insertPathPointAt(toolId, segmentIndex) {');
  assert.doesNotMatch(end, /snapshot\(/, '松手不重复拍快照');
  assert.match(end, /if \(snap != null && snap === JSON\.stringify\(state\.doc\)\) \{\s*\n\s*state\.history\.pop\(\);/);
  assert.match(end, /commitEdit\(\);/);
  assert.match(end, /renderAll\(\);/);

  // 回调接线：2D / 3D 都分派到 insertPathPointAt / removePathPointAt；3D 另有 live / end / reject
  assert.equal((MAIN.match(/onPathInsert: \(toolId, segmentIndex\) => insertPathPointAt\(toolId, segmentIndex\),/g) || []).length, 2, '2D 与 3D 两侧都接 onPathInsert');
  assert.equal((MAIN.match(/onPathRemove: \(toolId, pointIndex\) => removePathPointAt\(toolId, pointIndex\),/g) || []).length, 2, '2D 与 3D 两侧都接 onPathRemove');
  assert.match(MAIN, /onMountainPathLive: \(toolId, points\) => liveMountainPath\(toolId, points\),/);
  assert.match(MAIN, /onPathDragEnd: \(\) => endPathDrag\(\),/);
  assert.match(MAIN, /onPathReject: \(reason\) => toast\(reason \|\| MOUNTAIN_FINALIZED_REASON, 'bad'\),/);
  // 定稿时 Shift 拖高被拒并提示（保留 mountainHeightDrag 链路）
  const mv = slice(MAIN, 'function applyMove(ref, delta) {', 'function undo() {');
  assert.match(mv, /if \(moveToolRec\.finalized === true\) \{\s*\n\s*state\.history\.pop\(\);\s*\n\s*toast\(MOUNTAIN_FINALIZED_REASON, 'bad'\);\s*\n\s*return false;/);
});

test('山体加点（3b-3b）：插真中点（setMountainPath 传 keepCollinear:true 保留共线中点，MOUNTAIN_INSERT_NUDGE 已删）；自定义平台 / 房间仍丢共线点', () => {
  const src = slice(MAIN, 'function insertMountainPointAt(toolId, segmentIndex) {', 'function removeMountainPointAt(toolId, pointIndex) {');
  assert.ok(!MAIN.includes('MOUNTAIN_INSERT_NUDGE'), '外推常量已删');
  assert.ok(!src.includes('outward'), '不再外推');
  assert.ok(src.includes('const mid = ['), '直接取两端点真中点');
  assert.ok(src.includes('r3((Number(poly[i][0]) + Number(poly[j][0])) / 2)'));
  assert.ok(src.includes('r3((Number(poly[i][1]) + Number(poly[j][1])) / 2)'));
  assert.ok(src.includes('next.splice(i + 1, 0, mid);'));

  const { doc, tool, shape } = makeMountainDoc();
  const poly = shape.polygon.map((pt) => [pt[0], pt[1]]);
  const n = poly.length;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const midExact = [r3((poly[0][0] + poly[1][0]) / 2), r3((poly[0][1] + poly[1][1]) / 2)];
  const next = poly.slice();
  next.splice(1, 0, midExact);
  assert.equal(setMountainPath(doc, tool.id, next, doc.areas[0]).ok, true);
  assert.equal(shape.polygon.length, n + 1, '真中点留在轮廓里（共线点不再被丢）');
  assert.deepEqual([shape.polygon[1][0], shape.polygon[1][1]], midExact, '落盘顶点就是两端点平均');
  const cross = (poly[1][0] - poly[0][0]) * (shape.polygon[1][1] - poly[0][1])
    - (poly[1][1] - poly[0][1]) * (shape.polygon[1][0] - poly[0][0]);
  assert.ok(Math.abs(cross) < 1e-9, '新顶点与边 0–1 共线（真中点，不外推）');
  // 删点：删到 3 个点仍允许，2 个点被拒
  const { doc: doc2, tool: tool2, shape: shape2 } = makeMountainDoc();
  const tri = shape2.polygon.slice(0, 3).map((pt) => [pt[0], pt[1]]);
  assert.equal(setMountainPath(doc2, tool2.id, tri, doc2.areas[0]).ok, true);
  assert.equal(shape2.polygon.length, 3);
  assert.equal(setMountainPath(doc2, tool2.id, [[3, 2], [19, 2]], doc2.areas[0]).ok, false, '2 个点被拒');

  // 共线口径回归：自定义平台 / 自定义房间仍丢共线点（keepCollinear 只给 setMountainPath）
  const d3 = blankDoc();
  const pp = createPolyPlatform(d3, [[2, 2], [10, 2], [10, 10], [2, 10]], { area: d3.areas[0], z: 0 });
  const p1 = findTool(d3, pp.tool.id).polygon.map((p) => [p[0], p[1]]);
  const pm = [(p1[0][0] + p1[1][0]) / 2, (p1[0][1] + p1[1][1]) / 2];
  const pn = p1.slice();
  pn.splice(1, 0, pm);
  assert.equal(setPolyPlatformPath(d3, pp.tool.id, pn, d3.areas[0]).ok, true);
  assert.equal(findTool(d3, pp.tool.id).polygon.length, 4, '自定义平台仍丢共线中点');
  const pr = createPolyRoom(d3, [[22, 2], [30, 2], [30, 10], [22, 10]], { area: d3.areas[0], z: 0 });
  const r1 = findTool(d3, pr.tool.id).polygon.map((p) => [p[0], p[1]]);
  const rm = [(r1[0][0] + r1[1][0]) / 2, (r1[0][1] + r1[1][1]) / 2];
  const rn = r1.slice();
  rn.splice(1, 0, rm);
  assert.equal(setPolyRoomPath(d3, pr.tool.id, rn, d3.areas[0]).ok, true);
  assert.equal(findTool(d3, pr.tool.id).polygon.length, 4, '自定义房间仍丢共线中点');
});

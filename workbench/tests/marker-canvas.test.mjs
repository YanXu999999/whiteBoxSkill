// 画布上的标记（TASK-042 S3b）：命中判定、框选集合、多选合并 + 2D / 3D 画法契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { markerStyle, MARKER_STYLE, MARKER_KINDS } from '../src/shared/model.js';
import { markerInRect } from '../src/shared/markers.js';
import { refsOfShapes, refsOfMarkers, mergeToUnits } from '../src/shared/selection.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');

test('markerInRect：点在框内 / 边界算选中，框外与坏坐标不算', () => {
  const rect = { x0: 0, x1: 10, y0: -5, y1: 5 };
  assert.equal(markerInRect([5, 0, 2], rect), true);
  assert.equal(markerInRect([0, -5, 0], rect), true, '左下角');
  assert.equal(markerInRect([10, 5, 0], rect), true, '右上角');
  assert.equal(markerInRect([10.01, 0, 0], rect), false);
  assert.equal(markerInRect([5, -5.01, 0], rect), false);
  assert.equal(markerInRect([5, 0], rect), false, 'pos 必须 3 个分量');
  assert.equal(markerInRect(null, rect), false);
  assert.equal(markerInRect([5, 0, 0], null), false);
});

test('框选集合：构件与标记各走各的 ref 类型，可混选', () => {
  const shapes = refsOfShapes(['S1', 'S2', 'S1']);
  const markers = refsOfMarkers(['M1', 'M2', 'M1']);
  assert.deepEqual(markers, [{ type: 'marker', id: 'M1' }, { type: 'marker', id: 'M2' }]);
  const mixed = shapes.concat(markers);
  assert.equal(mixed.length, 4);
  assert.deepEqual(mixed.map((ref) => ref.type), ['shape', 'shape', 'marker', 'marker']);
  // 合并成「可一起动的单位」时标记原样保留（不会被吞成 shape）
  const units = mergeToUnits([{ id: 'S1' }, { id: 'S2', group: 'tool:T1' }], mixed);
  assert.deepEqual(units, [
    { type: 'shape', id: 'S1' },
    { type: 'group', id: 'tool:T1' },
    { type: 'marker', id: 'M1' },
    { type: 'marker', id: 'M2' },
  ]);
});

test('markerStyle：12 种都有颜色与形状，未注册 kind 用兜底色', () => {
  for (const kind of MARKER_KINDS) {
    assert.equal(typeof MARKER_STYLE[kind].color, 'string', kind);
    assert.equal(typeof MARKER_STYLE[kind].shape, 'string', kind);
  }
  assert.equal(markerStyle('weird_42').color, '#c9d6e8');
});

test('2D：画标记点 + 点选 + 框选，且不改构件绘制与命中', () => {
  assert.match(VIEW2D, /function paintMarkers\(sel, setKeys\)/, '有标记绘制函数');
  assert.match(VIEW2D, /const markerPaint = paintMarkers\(sel, setKeys\);/, 'render 里调用');
  assert.match(VIEW2D, /data-ref="marker:' \+ esc\(marker\.id\)/, '每个点带 marker ref，pick() 能认');
  assert.match(VIEW2D, /hit\.type === 'marker' && !hit\.handle/, '点在标记上优先选中并进入拖动');
  assert.match(VIEW2D, /const markerIds = \[\];/, '框选收集标记 id');
  assert.match(VIEW2D, /markerIds: markerIds|\{ add: box\.add, markerIds \}/, '框选把标记 id 报给主控');
  // 标记画在占位体积之后 = 盖在占位体积之上（点标记优先）
  const phAt = VIEW2D.indexOf('const placeholderPaint = paintPlaceholders(sel, setKeys);');
  const mkAt = VIEW2D.indexOf('const markerPaint = paintMarkers(sel, setKeys);');
  assert.ok(phAt >= 0 && mkAt > phAt, '标记绘制排在占位体积之后');
  // 标记只读显示：不改 MARKER_STYLE、不画未注册 kind 以外的兜底之外的东西
  assert.match(VIEW2D, /markerStyle\(marker\.kind\)/);
  assert.doesNotMatch(VIEW2D, /MARKER_STYLE\s*=/);
});

test('3D：标记立成小球 + 透明命中球，选中可见', () => {
  assert.match(VIEW3D, /function buildMarkers\(\)/);
  assert.match(VIEW3D, /    buildCeilingPreviews\(\);\n    buildMarkers\(\);/, 'build() 里调用');
  assert.match(VIEW3D, /mesh\.userData = \{ ref, group: '', kind: 'marker'/, '可被 raycast 选中');
  assert.match(VIEW3D, /const pick = new THREE\.Mesh\(pickGeom, pickMat\);/, '透明命中球');
  assert.match(VIEW3D, /selection\.type === 'marker'/, '单选描边');
  assert.match(VIEW3D, /ref\.type === 'marker'/, '多选描边');
  assert.doesNotMatch(VIEW3D, /MARKER_STYLE\s*=/);
});

test('主控：框选回包同时收构件与标记；点标记走通用 onGeometry 写 pos', () => {
  assert.match(MAIN, /refsOfShapes\(ids\)\.concat\(refsOfMarkers\(\(opts && opts\.markerIds\) \|\| \[\]\)\)/);
});

test('2D / 3D：占位体积与遭遇要素的绘制契约（TASK-044 §6.6）', () => {
  // 2D：体积按尺寸画，点轮廓可选（不抢构件矩形里的点击）
  assert.match(VIEW2D, /function paintPlaceholders\(sel, setKeys\)/);
  assert.match(VIEW2D, /data-ref="marker:' \+ esc\(ph\.id\) \+ '" pointer-events="all"/, '整个体积都能点选');
  assert.match(VIEW2D, /ph\.shape === 'cylinder'/, '圆柱画圆');
  assert.match(VIEW2D, /ph\.shape === 'cone'/, '圆锥画三角');
  assert.match(VIEW2D, /const arrowStart = r \+ 6 \* view\.zoom;/,
    '五类标记的朝向箭头起点随新图标半径走（从底牌 / 描边外侧 6px 起笔，并随画布缩放同倍走）');
  assert.match(VIEW2D, /facingArrowMarkup\(s\[0\], s\[1\], facing, style\.color, arrowStart, active, view\.zoom\)/,
    '四类标记的朝向箭头按 facing 旋转（0 = +X、逆时针为正）');
  // 2D：遭遇战已取消（旧绘制函数即使留着也不得再调用）；怪物组外轮廓在标记之下。
  assert.doesNotMatch(VIEW2D, /const encounterPaint = paintEncounters\(sel\);/);
  assert.match(VIEW2D, /function paintMonsterGroupOutlines\(sel\)/);
  const groupAt = VIEW2D.indexOf('const monsterGroupPaint = paintMonsterGroupOutlines(sel);');
  const mkAt = VIEW2D.indexOf('const markerPaint = paintMarkers(sel, setKeys);');
  assert.ok(groupAt >= 0 && mkAt > groupAt, '怪物组外轮廓画在标记之前（标记在上层）');
  assert.match(VIEW2D, /s2-monster-group-outline/);

  // 3D：占位与朝向盒仍在；六档怪物是白盒模型、触发召唤点是六芒星模型。
  assert.match(VIEW3D, /function buildPlaceholders\(\)/);
  assert.match(VIEW3D, /createMonsterModel\(marker\.tier\)/);
  assert.match(VIEW3D, /createTriggerSummonModel\(\)/);
  assert.match(VIEW3D, /yaw: facing, pitch: 0/, '朝向盒按 facing 转');
  // 圈 / 巡逻线自 TASK-046 起改画带状网格：WebGL 的线宽恒 1 像素，细线在全图视角下读不出来
  assert.match(VIEW3D, /function addBand\(points, width, color, opts\)/, '带宽用三角带画');
  assert.match(VIEW3D, /function samplePath\(points, step\)/, '折线按步长加密，虚线才有细段可切');
  assert.match(VIEW3D, /ring\(encounter\.leashRadius, 'leash'\)/);
  assert.match(VIEW3D, /ring\(encounter\.alertRadius, 'alert'\)/);
  assert.match(VIEW3D, /closed: true,/, '圈是闭合带');
  assert.match(VIEW3D, /dash: alert \? 0 : width \* 2\.4/, '警戒实线、脱战虚线（与 2D 同口径）');
  assert.match(VIEW3D, /opacity: alert \? 0\.9 : 0\.62/, '警戒更亮、脱战更淡');
  assert.match(VIEW3D, /addBand\(pts, width, color, \{\n\s+dash: width \* 3,/, '巡逻折线也是带');
  assert.match(VIEW3D, /const ref = \{ type: 'marker', id: ph\.id \};/, '占位体积点选落到标记');
});

test('3D：圈与巡逻线仍不可拾取（raycast 置空、不进 meshes）', () => {
  const from = VIEW3D.indexOf('function addBand(');
  const to = VIEW3D.indexOf('function samplePath(');
  assert.ok(from > 0 && to > from, '能取到 addBand 实现');
  const band = VIEW3D.slice(from, to);
  assert.match(band, /mesh\.raycast = \(\) => \{\};/, '带子不参与射线');
  assert.doesNotMatch(band, /meshes\.push/, '带子不进拾取列表');
  assert.doesNotMatch(band, /overlayGroup\.add/, '带子不进参考面分组（重建参考面时会清空它）');
  assert.match(band, /encounterGroup\.add\(mesh\)/, '带子进遭遇自己的分组');
  assert.match(VIEW3D, /disposeGroup\(encounterGroup\)/, '重画遭遇只清自己这层');
  // 遭遇段里只有触发盒线框进 meshes：圈 / 巡逻线照旧点不到
  const encFrom = VIEW3D.indexOf('function buildEncounters()');
  const encTo = VIEW3D.indexOf('function buildMarkers()');
  assert.ok(encFrom > 0 && encTo > encFrom, '能取到 buildEncounters 实现');
  const pushes = VIEW3D.slice(encFrom, encTo).match(/meshes\.push\([^)]*\)/g) || [];
  assert.deepEqual(pushes, ['meshes.push(built.edges)'], '遭遇只让触发盒线框可拾取');
});

test('2D：占位体积的抬头注释与实现一致（整块可点）', () => {
  const at = VIEW2D.indexOf('function paintPlaceholders(');
  assert.ok(at > 0, '有 paintPlaceholders');
  const doc = VIEW2D.slice(VIEW2D.lastIndexOf('/**', at), at);
  assert.match(doc, /pointer-events="all"/, '注释写明整块可点');
  assert.doesNotMatch(doc, /只接管轮廓的命中/, '旧的 stroke-only 说法已改掉');
});

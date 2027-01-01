// 2D 选中房间 / 地板显示长宽（2026-12-19）：纯函数口径 + 画布接线契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  selectionDimensionFrame, dimensionFrameOfTool, dimensionFrameOfShape,
  dimensionLabelText, dimensionMeters, dimensionFrameCorners, layoutDimensionLabels,
  DIMENSION_TOOL_TYPES, DIMENSION_SHAPE_KINDS,
} from '../src/shared/dimension-labels.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const CSS = read('../src/renderer/style.css');
const README = read('../README.md');

const model = {
  tools: [
    { id: 'T1', type: 'room', footprint: [0, 6, 0, 4], z: 0 },
    { id: 'T2', type: 'platform', center: [10, 10], width: 9, depth: 3, yaw: 30, footprint: [5, 15, 0, 20], z: 0 },
    { id: 'T3', type: 'deck', footprint: [0, 5, 0, 2], z: 3 },
    { id: 'T4', type: 'polyroom', polygon: [[0, 0], [6, 0], [6, 2], [3, 5], [0, 2]], z: 0 },
    { id: 'T5', type: 'polyplatform', polygon: [[2, 2], [5, 2], [5, 8], [2, 8]], z: 0 },
    { id: 'T6', type: 'corridor', path: [[0, 0, 0], [6, 0, 0]], width: 2.4, z: 0 },
    { id: 'T7', type: 'cylinder', footprint: [0, 0, 1, 1], radius: 1, z: 0 },
  ],
  groups: [
    { id: 'tool:T1', toolId: 'T1', tool: null },
  ],
  shapes: [
    { id: 'S1', kind: 'floor', tool: 'T1', group: 'tool:T1', aabb: [0, 6, 0, 4, 0, 0.2] },
    { id: 'S2', kind: 'wall', tool: 'T1', group: 'tool:T1', aabb: [0, 6, 4, 4.2, 0, 3] },
    { id: 'S3', kind: 'floor', aabb: [0, 12, 0, 7, 0, 0.4], note: '旧数据地板' },
    { id: 'S4', kind: 'platform', aabb: [0, 2, 0, 3, 0, 0.2], note: '旧数据平台' },
    { id: 'S5', kind: 'wall', aabb: [0, 4, 0, 0.2, 0, 3], note: '旧数据墙' },
    { id: 'S6', kind: 'floor', aabb: [12, 20, 9, 11, 0, 0.2], obb: { center: [20, 20, 0], size: [8, 2, 0.2], yaw: 30, pitch: 0, roll: 0 } },
    { id: 'S7', kind: 'floor', tool: 'T6', group: 'tool:T6', aabb: [0, 6, -1.2, 1.2, 0, 0.2] },
    { id: 'S8', kind: 'wall', tool: 'T7', aabb: [0, 1, 0, 1, 0, 1] },
  ],
};

const frameOf = (selection) => selectionDimensionFrame(model, selection);

test('房间 / 平台 / 装饰·平台的自身长宽：普通按 footprint，转过角度的用 center / width / depth / yaw', () => {
  assert.deepEqual(DIMENSION_TOOL_TYPES, ['room', 'polyroom', 'platform', 'polyplatform', 'deck']);
  assert.deepEqual(DIMENSION_SHAPE_KINDS, ['floor', 'platform']);

  const room = frameOf({ type: 'shape', id: 'S1' });
  assert.equal(room.source, 'tool');
  assert.equal(room.type, 'room');
  assert.equal(room.w, 6);
  assert.equal(room.d, 4);
  assert.deepEqual([room.cx, room.cy, room.yaw], [3, 2, 0]);

  const rotated = frameOf({ type: 'group', id: 'tool:T2' });
  assert.equal(rotated.w, 9, '长 = 自身 width，不是世界 AABB 的宽');
  assert.equal(rotated.d, 3);
  assert.equal(rotated.yaw, 30);
  assert.deepEqual([rotated.cx, rotated.cy], [10, 10]);

  const deck = frameOf({ type: 'group', id: 'tool:T3' });
  assert.equal(deck.type, 'deck');
  assert.equal(deck.w, 5);
  assert.equal(deck.d, 2);
});

test('选中房间的任一块（地板或墙）都按整间房标；自定义房间 / 平台按轮廓外接矩形的总长总宽', () => {
  const viaWall = frameOf({ type: 'shape', id: 'S2' });
  assert.equal(viaWall.type, 'room');
  assert.equal(viaWall.w, 6);
  assert.equal(viaWall.d, 4);

  const polyroom = frameOf({ type: 'group', id: 'tool:T4' });
  assert.equal(polyroom.type, 'polyroom');
  assert.equal(polyroom.w, 6);
  assert.equal(polyroom.d, 5);

  const polyplatform = frameOf({ type: 'group', id: 'tool:T5' });
  assert.equal(polyplatform.type, 'polyplatform');
  assert.equal(polyplatform.w, 3);
  assert.equal(polyplatform.d, 6);
  assert.equal(polyplatform.yaw, 0);
});

test('旧数据没有工具记录：floor / platform 按自身 AABB 标；有 obb 用 obb 自身长宽；墙和通道地板不标', () => {
  const oldFloor = frameOf({ type: 'shape', id: 'S3' });
  assert.equal(oldFloor.source, 'shape');
  assert.equal(oldFloor.w, 12);
  assert.equal(oldFloor.d, 7);
  assert.deepEqual([oldFloor.cx, oldFloor.cy], [6, 3.5]);

  const oldPlatform = frameOf({ type: 'shape', id: 'S4' });
  assert.equal(oldPlatform.w, 2);
  assert.equal(oldPlatform.d, 3);

  const obbFloor = frameOf({ type: 'shape', id: 'S6' });
  assert.equal(obbFloor.w, 8);
  assert.equal(obbFloor.d, 2);
  assert.equal(obbFloor.yaw, 30);

  assert.equal(frameOf({ type: 'shape', id: 'S5' }), null, '旧数据的墙不是地板');
  assert.equal(frameOf({ type: 'shape', id: 'S7' }), null, '通道的地面片段不是房间 / 地板');
  assert.equal(frameOf({ type: 'shape', id: 'S8' }), null, '圆柱的构件不标长宽');
  assert.equal(dimensionFrameOfTool({ type: 'corridor', path: [[0, 0], [4, 0]] }), null);
  assert.equal(dimensionFrameOfTool({ type: 'wall', line: [0, 0, 4, 0] }), null);
  assert.equal(dimensionFrameOfShape({ kind: 'wall', aabb: [0, 2, 0, 2, 0, 3] }), null);
  assert.equal(frameOf(null), null);
  assert.equal(selectionDimensionFrame(null, { type: 'shape', id: 'S1' }), null);
  assert.equal(frameOf({ type: 'shape', id: 'NOPE' }), null);
  assert.equal(frameOf({ type: 'marker', id: 'M1' }), null);
});

test('长宽文字：最多两位小数、去掉多余的 0；长和宽分别来自 w / d', () => {
  assert.equal(dimensionMeters(6), '6');
  assert.equal(dimensionMeters(6.25), '6.25');
  assert.equal(dimensionMeters(6.256), '6.26');
  assert.equal(dimensionMeters(0), '0');
  assert.deepEqual(dimensionLabelText({ w: 6, d: 4.5 }), { length: '长 6 m', width: '宽 4.5 m' });
  assert.equal(dimensionLabelText(null), null);
});

const toScreen = (x, y) => [150 + x * 10, 150 - y * 10];

test('外框四角与 view2d 的手柄同口径：u 沿「长」、v 沿「宽」，yaw 绕中心转', () => {
  const corners = dimensionFrameCorners({ cx: 0, cy: 0, w: 4, d: 2, yaw: 0 }, (x, y) => [100 + x * 10, 100 - y * 10]);
  assert.deepEqual(corners, [[80, 110], [120, 110], [120, 90], [80, 90]]);
  const rot = dimensionFrameCorners({ cx: 0, cy: 0, w: 4, d: 2, yaw: 90 }, (x, y) => [100 + x * 10, 100 - y * 10]);
  assert.deepEqual(rot, [[110, 120], [110, 80], [90, 80], [90, 120]], '90° 后「长」的两条边变成竖边');
  assert.deepEqual(dimensionFrameCorners({ cx: 0, cy: 0, w: 0, d: 2, yaw: 0 }, toScreen), []);
});

test('布局：未旋转在上边标长、右边标宽，尺寸线在选中边外侧（不在构件上压字）', () => {
  const labels = layoutDimensionLabels({ cx: 0, cy: 0, w: 4, d: 2, yaw: 0 }, toScreen, 300, 300);
  assert.equal(labels.length, 2);
  const length = labels.find((item) => item.key === 'length');
  const width = labels.find((item) => item.key === 'width');
  assert.equal(length.text, '长 4 m');
  assert.equal(width.text, '宽 2 m');
  assert.equal(length.edgeA[1], 140, '长标在上边');
  assert.equal(length.a[1], 116);
  assert.deepEqual(length.labelAt, [150, 104]);
  assert.equal(width.edgeA[0], 170, '宽标在右边');
  assert.equal(width.a[0], 194);
  assert.deepEqual(width.labelAt, [206, 150]);
  assert.equal(length.inside, false);
  assert.equal(width.inside, false);
  assert.deepEqual(length.tick, [0, -4.2], '端头短刻线垂直于尺寸线');
});

test('布局：转过角度的房间沿它自己的两条边标（长 / 宽 不跟世界横竖混淆）', () => {
  const labels = layoutDimensionLabels({ cx: 0, cy: 0, w: 4, d: 2, yaw: 90 }, toScreen, 300, 300);
  const length = labels.find((item) => item.key === 'length');
  const width = labels.find((item) => item.key === 'width');
  assert.ok(length.labelAt[0] > 150, '90° 时长标在竖边（右侧）');
  assert.ok(Math.abs(length.labelAt[1] - 150) < 1e-6);
  assert.ok(width.labelAt[1] < 150, '宽标在横边（上侧）');
  assert.equal(length.value, 4);
  assert.equal(width.value, 2);
});

test('布局：贴上边放不下长标就翻到对边；右边 / 左边也一样；文字始终留在画布里', () => {
  const nearTop = layoutDimensionLabels({ cx: 0, cy: 0.2, w: 4, d: 2, yaw: 0 }, (x, y) => [100 + x * 10, 40 - y * 10], 300, 300);
  const length = nearTop.find((item) => item.key === 'length');
  assert.equal(length.inside, false);
  assert.ok(length.labelAt[1] > 40, '上边放不下 → 底边外侧');
  for (const item of nearTop) {
    assert.ok(item.labelAt[0] > 10 && item.labelAt[0] < 290);
    assert.ok(item.labelAt[1] > 8 && item.labelAt[1] < 292);
  }
});

test('布局：放大到撑满画布、两侧都放不下 → 收进框内，文字夹在画布可见范围内', () => {
  const labels = layoutDimensionLabels({ cx: 0, cy: 0, w: 30, d: 28, yaw: 0 }, toScreen, 300, 300);
  assert.equal(labels.length, 2);
  for (const item of labels) {
    assert.equal(item.inside, true);
    assert.ok(item.labelAt[0] > 10 && item.labelAt[0] < 290);
    assert.ok(item.labelAt[1] > 8 && item.labelAt[1] < 292);
  }
  // 两条文字不能互相压住
  const [a, b] = labels.map((item) => item.labelAt);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 30);
  assert.deepEqual(layoutDimensionLabels(null, toScreen, 300, 300), []);
  assert.deepEqual(layoutDimensionLabels({ cx: 0, cy: 0, w: 4, d: 2, yaw: 0 }, toScreen, 0, 300), []);
});

test('布局：文字撞上旋转热区时把尺寸线往外让一档，不压住热区', () => {
  const plain = layoutDimensionLabels({ cx: 0, cy: 0, w: 4, d: 2, yaw: 0 }, toScreen, 300, 300);
  const base = plain.find((item) => item.key === 'length');
  const avoid = [[base.labelAt[0] - 35, base.labelAt[1] - 10, base.labelAt[0] + 35, base.labelAt[1] + 10]];
  const labels = layoutDimensionLabels({ cx: 0, cy: 0, w: 4, d: 2, yaw: 0 }, toScreen, 300, 300, avoid);
  const length = labels.find((item) => item.key === 'length');
  assert.ok(length.labelAt[1] < base.labelAt[1], '长标往外挪了');
  assert.ok(length.a[1] < base.a[1], '整条尺寸线也跟着往外挪');
  assert.ok(length.labelAt[1] + 8 < avoid[0][1], '文字框不再压住热区');
  assert.equal(labels.find((item) => item.key === 'width').labelAt[1], 150, '没撞上的宽标不动');
});

test('2D 接线：选中尺寸标注只在单选房间 / 地板且没在放件 / 量尺 / 编辑路径时画；整组不吃指针', () => {
  const i = VIEW2D.indexOf('function paintSelectionDimensions(');
  assert.ok(i > 0, '有 paintSelectionDimensions 函数');
  const fn = VIEW2D.slice(i, VIEW2D.indexOf('\n  function render(', i));
  assert.match(fn, /selectionSet\.length > 1/, '多选不画');
  assert.match(fn, /selectionDimensionFrame\(model, selection\)/, '用纯函数取选中房间 / 地板的外框');
  assert.match(fn, /layoutDimensionLabels\(frame, worldToScreen, width, height, avoid\)/, '按画布像素布局，并传旋转热区避让框');
  assert.match(fn, /const rotateFrame = planFrameOfSelection\(\)/, '旋转热区与 paintRotateZones 同一份框');
  assert.match(fn, /if \(tool \|\| \(measure && measure\.on\) \|\| pathDraft \|\| pathEdit\) return ''/, '武装工具 / 量尺 / 路径编辑时不画');
  assert.match(fn, /class="s2-dims" pointer-events="none"/, '整组不吃指针');
  assert.match(fn, /data-dim="\$\{item\.key\}"[^>]*>\$\{esc\(item\.text\)\}/, '文字来自布局（长 / 宽）');
  assert.match(VIEW2D, /const dimPaint = paintSelectionDimensions\(\);\s*\n\s*if \(dimPaint\) parts\.push\(dimPaint\);/, 'render 里调用');
  assert.match(CSS, /\.s2-dims \{ pointer-events: none; \}/);
  assert.match(CSS, /\.s2-dim-label \{[^}]*fill: var\(--canvas-accent\);/s);
  assert.match(README, /选中房间 \/ 地板.*长.*宽/, 'README 记了这条');
});

// TASK-035：3D 高度标注内容（纯函数，设计坐标 / 米）。
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildHeightLabels, selectionExtent, standingElevation } from '../src/shared/height-labels.js';
import { buildModel } from '../src/shared/model.js';

function fixture() {
  return {
    bounds: [0, 10, 0, 10, 0, 16],
    levels: [
      { index: 0, z: 0, zmax: 8, name: '1F' },
      { index: 1, z: 8, zmax: 16, name: '2F' },
    ],
    tools: [
      { id: 'T1', type: 'room', footprint: [0, 4, 0, 4], z: 0, wallHeight: 3, wallThickness: 0.25, floorThickness: 0.2 },
      { id: 'T2', type: 'polyroom', polygon: [[6, 0], [9, 0], [9, 3]], z: 9, wallHeight: 3, wallThickness: 0.25, floorThickness: 0.2 },
      { id: 'C1', type: 'corridor', z: 8, path: [[0, 5, 8], [4, 5, 8.5], [4, 9, 9]], wallHeight: 3, floorThickness: 0.2 },
    ],
    shapes: [
      { id: 'S1', kind: 'wall', aabb: [1, 2, 1, 2, 0, 3], group: '' },
      { id: 'S2', kind: 'door', aabb: [5, 6, 5, 6, 1, 3], group: 'g1' },
      { id: 'S3', kind: 'frame', aabb: [5, 6, 5, 6, 3, 5], group: 'g1' },
    ],
    groups: [],
  };
}

const find = (labels, id) => labels.find((label) => label.id === id) || null;
const texts = (labels) => labels.map((label) => label.text);

test('楼层标高：全部输出、文本带层名与一位小数、平面取包围盒 x 最大 / y 最小', () => {
  const labels = buildHeightLabels(fixture(), null);
  assert.equal('1F · 0.0 m', find(labels, 'level:0').text);
  assert.equal('2F · 8.0 m', find(labels, 'level:1').text);
  assert.deepEqual(find(labels, 'level:0').pos, [10, 0, 0]);
  assert.deepEqual(find(labels, 'level:1').pos, [10, 0, 8]);
  assert.equal(find(labels, 'level:0').kind, 'level');
});

test('普通房间与自定义房间：地面高度两位小数，位置在平面中心与地面顶面', () => {
  const labels = buildHeightLabels(fixture(), null);
  const room = find(labels, 'room:T1');
  assert.equal('地面 0.00 m', room.text);
  assert.deepEqual(room.pos, [2, 2, 0]);
  const poly = find(labels, 'room:T2');
  assert.equal('地面 9.00 m', poly.text);
  assert.deepEqual(poly.pos, [7.5, 1.5, 9]);
});

test('通道：起点 / 终点各一条高度，每段一条坡度 + 爬升', () => {
  const labels = buildHeightLabels(fixture(), null);
  assert.equal('8.00 m', find(labels, 'corridor-end:C1:0').text);
  assert.deepEqual(find(labels, 'corridor-end:C1:0').pos, [0, 5, 8]);
  assert.equal('9.00 m', find(labels, 'corridor-end:C1:2').text);
  assert.deepEqual(find(labels, 'corridor-end:C1:2').pos, [4, 9, 9]);
  assert.equal('7.1° · 0.50 m', find(labels, 'corridor-seg:C1:0').text);
  assert.deepEqual(find(labels, 'corridor-seg:C1:0').pos, [2, 5, 8.25]);
  assert.equal('7.1° · 0.50 m', find(labels, 'corridor-seg:C1:1').text);
  assert.deepEqual(find(labels, 'corridor-seg:C1:1').pos, [4, 7, 8.75]);
});

test('楼层筛选：只留该层的构件，楼层标高始终全部输出', () => {
  const first = buildHeightLabels(fixture(), null, { levelFilter: 0 });
  assert.ok(find(first, 'room:T1'));
  assert.equal(find(first, 'room:T2'), null);
  assert.equal(find(first, 'corridor-end:C1:0'), null);
  assert.ok(find(first, 'level:0'));
  assert.ok(find(first, 'level:1'));

  const second = buildHeightLabels(fixture(), null, { levelFilter: 1 });
  assert.equal(find(second, 'room:T1'), null);
  assert.ok(find(second, 'room:T2'));
  assert.ok(find(second, 'corridor-end:C1:2'));
  assert.ok(find(second, 'level:0'));
});

test('选中口径：shape 无组用自身包围盒，有组用整组包围盒', () => {
  const single = buildHeightLabels(fixture(), { type: 'shape', id: 'S1' });
  assert.equal('底 0.00 m', find(single, 'selection:bottom').text);
  assert.equal('顶 3.00 m', find(single, 'selection:top').text);
  assert.deepEqual(find(single, 'selection:top').pos, [1.5, 1.5, 3]);

  const grouped = buildHeightLabels(fixture(), { type: 'shape', id: 'S2' });
  assert.equal('底 1.00 m', find(grouped, 'selection:bottom').text);
  assert.equal('顶 5.00 m', find(grouped, 'selection:top').text);
});

test('选中口径：group 用组包围盒，其它类型不出标签', () => {
  const group = buildHeightLabels(fixture(), { type: 'group', id: 'g1' });
  assert.equal('顶 5.00 m', find(group, 'selection:top').text);

  const none = buildHeightLabels(fixture(), { type: 'marker', id: 'M1' });
  assert.equal(find(none, 'selection:top'), null);
  const noSel = buildHeightLabels(fixture(), null);
  assert.equal(find(noSel, 'selection:top'), null);
});

// 2026-12-13：2D 顶部「高度：x.xx米」= 选中件的底面标高，和 3D 底 / 顶标注同源。
test('selectionExtent：底 / 顶 / 自身高度；整组按整组算，取不到包围盒给 null', () => {
  const single = selectionExtent(fixture(), { type: 'shape', id: 'S1' });
  assert.equal(single.bottom, 0);
  assert.equal(single.top, 3);
  assert.equal(single.height, 3);

  const grouped = selectionExtent(fixture(), { type: 'shape', id: 'S2' });
  assert.equal(grouped.bottom, 1, '同组取最低的底');
  assert.equal(grouped.top, 5, '同组取最高的顶');

  assert.equal(selectionExtent(fixture(), null), null);
  assert.equal(selectionExtent(fixture(), { type: 'shape', id: 'NOPE' }), null);
  assert.equal(selectionExtent(null, { type: 'shape', id: 'S1' }), null);
});

test('2D 高度读数（源码契约）：顶部容器 + 「高度：x.xx米」+ 跟随选中 / 视图刷新', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="selHeight"/, 'index.html 有读数容器');
  const css = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.sel-height \{[\s\S]{0,200}position: absolute/, '读数浮在视口顶部');
  assert.match(css, /\.sel-height\.pushed/, '顶部快捷条显示时往下让一行');

  const main = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(main, /function renderSelectionHeight\(\)/, '有渲染函数');
  assert.match(main, /高度：\$\{elevation\.toFixed\(2\)\}米/, '文案：高度：x.xx米');
  assert.match(main, /currentMode\(\) === 'whitebox' && state\.view === '2d'/, '只在 2D 白盒画布显示');
  assert.match(main, /standingElevation\(state\.model, state\.selection\)/, '取「站在上面的那个面」的标高');
  const renderAllFn = main.slice(main.indexOf('function renderAll()'), main.indexOf('function renderTopbar()'));
  assert.match(renderAllFn, /renderSelectionHeight\(\);/, 'renderAll 里刷新');
  const selectRefresh = main.slice(main.indexOf('function syncSelectionViews()'), main.indexOf('function setFocusedSelection('));
  assert.match(selectRefresh, /renderSelectionHeight\(\);/, '选中变化时刷新');
  const commitFn = main.slice(main.indexOf('function commitEdit('), main.indexOf('function applyLedgePlan('));
  assert.match(commitFn, /renderSelectionHeight\(\);/, '改完数据（改高度 / 拖手柄）立刻刷新');
});

// 2026-12-13 用户拍板：读「站在上面的那个面」，不是几何最底点（房间地面 0 米不能读成 -0.40）。
test('standingElevation：房间 / 平台取地面高度，窄檐取板顶，没有工具的构件退回包围盒底面', () => {
  const model = {
    tools: [
      { id: 'T1', type: 'room', z: 0 },
      { id: 'T2', type: 'room', z: 6 },
      { id: 'L1', type: 'ledge', z: 0, height: 0.5 },
      { id: 'C1', type: 'corridor', z: 2.5 },
    ],
    shapes: [
      { id: 'F1', tool: 'T1', aabb: [0, 4, 0, 4, -0.4, 0] },
      { id: 'W1', tool: 'T2', aabb: [0, 4, 0, 4, 6, 9] },
      { id: 'B1', tool: 'L1', aabb: [0, 2, 0, 0.4, 0.3, 0.5] },
      { id: 'P1', aabb: [0, 1, 0, 1, 3, 4] },
    ],
  };
  assert.equal(standingElevation(model, { type: 'shape', id: 'F1' }), 0, '地面 0 米的房间读 0.00');
  assert.equal(standingElevation(model, { type: 'shape', id: 'W1' }), 6);
  assert.equal(standingElevation(model, { type: 'shape', id: 'B1' }), 0.5, '窄檐读檐板顶面');
  assert.equal(standingElevation(model, { type: 'shape', id: 'P1' }), 3, '没有工具记录：退回包围盒底面');
  assert.equal(standingElevation(model, { type: 'group', id: 'tool:C1' }), 2.5, '整组走工具的地面标高');
  assert.equal(standingElevation(model, { type: 'group', id: 'user-g1' }), null);
  assert.equal(standingElevation(null, { type: 'shape', id: 'F1' }), null);
});

test('返回值稳定：同一模型 + 同一选中两次调用逐字相同', () => {
  const a = buildHeightLabels(fixture(), { type: 'shape', id: 'S1' }, { levelFilter: -1 });
  const b = buildHeightLabels(fixture(), { type: 'shape', id: 'S1' }, { levelFilter: -1 });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(texts(a), texts(b));
});

test('空 / 坏模型不抛错：没有模型或没有楼层时返回数组', () => {
  assert.deepEqual(buildHeightLabels(null, null), []);
  assert.deepEqual(buildHeightLabels({}, null), []);
});

test('真实模型（buildModel）里的房间出地面高度标签', () => {
  const doc = {
    meta: { levelId: 'T01', name: '高度标注', version: 1 },
    areas: [{ id: 'A1', aabb: [0, 12, 0, 12, 0, 8], name: '区' }],
    birdseye: {
      shapes: [{ id: 'S1', kind: 'prop', aabb: [1, 2, 1, 2, 0, 1], areaId: 'A1' }],
      markers: [],
      tools: [{
        id: 'T1', type: 'room', areaId: 'A1', footprint: [0, 8, 0, 8],
        z: 0, wallHeight: 3, wallThickness: 0.25, floorThickness: 0.2,
      }],
    },
    flow: { nodes: [] },
  };
  const model = buildModel(doc);
  const labels = buildHeightLabels(model, null);
  const room = labels.find((label) => label.kind === 'room');
  assert.ok(room, '真实模型里应有房间高度标签');
  assert.equal('地面 0.00 m', room.text);
  assert.ok(labels.some((label) => label.kind === 'level'));
});

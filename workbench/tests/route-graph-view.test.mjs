// 网状路线界面层（2026-12-26）：外观分级 / 类型过滤 / 落点判定 / 文字。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ROUTE_NODE_STYLES, routeNodeKindStyle, routeEdgeStyle, routeEdgeKind,
  ROUTE_FILTERS, ROUTE_FILTER_VALUES, kindVisible, nodeVisible, edgeVisible, visibleRouteGraph,
  resolvePlaceTarget, routeNodeTitle, routeNodeDetail, nextEmotionWord, routeEdgeDetail,
} from '../src/renderer/route-graph-view.js';

function doc() {
  return {
    routeNodes: [
      { id: 'N1', kind: 'main', name: '入口', pos: [0, 0], start: true, end: false, emotion: [{ label: '紧张' }] },
      { id: 'N2', kind: 'main', name: '', pos: [10, 0], start: false, end: true, emotion: [] },
      { id: 'N3', kind: 'secondary', name: '岔路', pos: [5, 6], start: false, end: false, emotion: [] },
      { id: 'N4', kind: 'capillary', name: '毛细', pos: [5, 3], start: false, end: false, emotion: [] },
      { id: 'N5', kind: 'special', name: '暗门', pos: [8, 8], start: false, end: false, emotion: [] },
    ],
    routeEdges: [
      { id: 'E1', a: 'N1', b: 'N2', oneWay: false },
      { id: 'E2', a: 'N1', b: 'N3', oneWay: true },
      { id: 'E3', a: 'N3', b: 'N4', oneWay: false },
      { id: 'E4', a: 'N2', b: 'N5', oneWay: false },
    ],
  };
}

test('四种类型的外观：主线最粗、毛细最细、特殊虚线', () => {
  assert.equal(routeNodeKindStyle('main').width2d > routeNodeKindStyle('secondary').width2d, true);
  assert.equal(routeNodeKindStyle('secondary').width2d > routeNodeKindStyle('capillary').width2d, true);
  assert.equal(routeNodeKindStyle('main').width3d > routeNodeKindStyle('capillary').width3d, true);
  assert.equal(routeNodeKindStyle('special').dashed, true);
  assert.equal(routeNodeKindStyle('main').dashed, false);
  assert.equal(routeNodeKindStyle('不认识').tier, 'secondary', '坏类型按支线兜底');
  assert.equal(ROUTE_NODE_STYLES.main.paletteKey, 'route-main');
});

test('线段画法取两端更细的类型，特殊优先', () => {
  const d = doc();
  assert.equal(routeEdgeKind(d, 'E1'), 'main');
  assert.equal(routeEdgeKind(d, 'E2'), 'secondary');
  assert.equal(routeEdgeKind(d, 'E3'), 'capillary');
  assert.equal(routeEdgeKind(d, 'E4'), 'special');
  assert.equal(routeEdgeStyle(d, 'E3').tier, 'capillary');
  assert.equal(routeEdgeKind(d, 'E9'), '');
  assert.equal(routeEdgeDetail(d, d.routeEdges[1]), '支线节点 · 单向');
  assert.equal(routeEdgeDetail(d, d.routeEdges[0]), '主线节点 · 双向');
});

test('类型过滤：全部 / 主线 / 支路 / 毛细 / 特殊（兼容旧档 main-secondary）', () => {
  assert.deepEqual(ROUTE_FILTER_VALUES, ['all', 'main', 'secondary', 'capillary', 'special']);
  assert.deepEqual(ROUTE_FILTERS.map((row) => row.label), ['全部', '主线', '支路', '毛细', '特殊']);
  assert.equal(kindVisible('main', 'main'), true);
  assert.equal(kindVisible('secondary', 'main'), false);
  assert.equal(kindVisible('secondary', 'secondary'), true);
  assert.equal(kindVisible('capillary', 'secondary'), false);
  assert.equal(kindVisible('capillary', 'capillary'), true);
  assert.equal(kindVisible('special', 'special'), true);
  assert.equal(kindVisible('main', 'capillary'), false);
  assert.equal(kindVisible('secondary', 'main-secondary'), true);
  assert.equal(kindVisible('capillary', 'main-secondary'), false);
  assert.equal(kindVisible('special', 'all'), true);
  assert.equal(nodeVisible({ kind: '坏类型' }, 'main'), true, '坏类型不藏');

  const d = doc();
  assert.deepEqual(visibleRouteGraph(d, 'main').nodes.map((row) => row.id), ['N1', 'N2']);
  assert.deepEqual(visibleRouteGraph(d, 'main').edges.map((row) => row.id), ['E1']);
  assert.deepEqual(visibleRouteGraph(d, 'secondary').nodes.map((row) => row.id), ['N3']);
  assert.deepEqual(visibleRouteGraph(d, 'secondary').edges.map((row) => row.id), ['E2']);
  assert.deepEqual(visibleRouteGraph(d, 'capillary').nodes.map((row) => row.id), ['N4']);
  assert.deepEqual(visibleRouteGraph(d, 'capillary').edges.map((row) => row.id), ['E3']);
  assert.deepEqual(visibleRouteGraph(d, 'special').nodes.map((row) => row.id), ['N5']);
  assert.deepEqual(visibleRouteGraph(d, 'special').edges.map((row) => row.id), ['E4']);
  assert.deepEqual(visibleRouteGraph(d, 'main-secondary').nodes.map((row) => row.id), ['N1', 'N2', 'N3']);
  assert.deepEqual(visibleRouteGraph(d, 'main-secondary').edges.map((row) => row.id), ['E1', 'E2']);
  assert.equal(visibleRouteGraph(d, 'all').nodes.length, 5);
  assert.equal(visibleRouteGraph(d, 'all').edges.length, 4);
});

test('落点判定：节点优先于线段，容差外算空地', () => {
  const d = doc();
  assert.deepEqual(resolvePlaceTarget(d, [0.4, 0, 0], 1, null), { mode: 'node', nodeId: 'N1', dist: 0.4 });
  const onEdge = resolvePlaceTarget(d, [5, 0.2, 0], 1, null);
  assert.equal(onEdge.mode, 'edge');
  assert.equal(onEdge.edgeId, 'E1');
  assert.equal(resolvePlaceTarget(d, [50, 50, 0], 1, null).mode, 'empty');
  // 排除 N1 时它自己的线段（E1、E2）也一并排除，不会把自己插进自己的线段里。
  assert.equal(resolvePlaceTarget(d, [0.4, 0, 0], 1, null, { exceptNodeIds: ['N1'] }).mode, 'empty');
  assert.equal(resolvePlaceTarget(d, [0.4, 0, 0], 1, null, { exceptNodeIds: ['N1'], exceptEdgeIds: ['E1'] }).mode, 'empty');
  // 只排除线段 E2 时，落在它中点上的点就算空地。
  assert.equal(resolvePlaceTarget(d, [2.5, 3, 0], 1, null).edgeId, 'E2');
  assert.equal(resolvePlaceTarget(d, [2.5, 3, 0], 1, null, { exceptEdgeIds: ['E2'] }).mode, 'empty');
});

test('落点判定用三维距离：上下层不误判', () => {
  const d = doc();
  d.routeNodes[0].z = 0;
  d.routeNodes[1].z = 0;
  // 同一个 x/y 但在 5 m 高处：不算落在节点 / 线段上
  assert.equal(resolvePlaceTarget(d, [5, 0, 5], 1, null).mode, 'empty');
  assert.equal(resolvePlaceTarget(d, [5, 0, 0.5], 1, null).mode, 'edge');
});

test('节点文字：名称 / 类型 · 起终点 · 情绪词', () => {
  const d = doc();
  assert.equal(routeNodeTitle(d.routeNodes[0]), '入口');
  assert.equal(routeNodeTitle(d.routeNodes[1]), 'N2');
  assert.equal(routeNodeDetail(d.routeNodes[0]), '主线节点 · 起点 · 紧张');
  assert.equal(routeNodeDetail(d.routeNodes[1]), '主线节点 · 终点');
  assert.equal(routeNodeDetail(d.routeNodes[2]), '支线节点');
  assert.equal(routeNodeDetail({ kind: 'special', emotion: [{ label: '好奇' }, { label: '警觉' }] }), '特殊节点 · 好奇·警觉');
  assert.equal(routeNodeDetail(null), '');
});

test('情绪词默认值：先用没在节点上出现过的五档词', () => {
  assert.equal(nextEmotionWord({ emotion: [] }), '放松');
  assert.equal(nextEmotionWord({ emotion: [{ label: '放松' }] }), '好奇');
  const all = ['放松', '好奇', '警觉', '紧张', '压迫'].map((label) => ({ label }));
  assert.equal(nextEmotionWord({ emotion: all }), '压迫');
});

// 网状路线数据层（2026-12-26）：节点 + 线段 / 线段类型取两端更细 / 自动插入 / 连通性校验 / 旧数据迁移。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ROUTE_NODE_KINDS, ROUTE_NODE_KIND_VALUES, ROUTE_NODE_KIND_LABEL, ROUTE_EMOTION_WORDS,
  routeNodesOf, routeEdgesOf, findRouteNode, findRouteEdge, nextRouteNodeId, nextRouteEdgeId,
  nodeKindRank, edgeKindOf, edgeKindInDoc,
  pos2Of, pos3Of, pointSegmentDistance3, findNearestNode, findNearestEdge, nodesAlongSegment,
  createRouteNode, setRouteNodeField, setRouteNodePos, moveRouteNode, setRouteNodeZ,
  addRouteNodeEmotion, removeRouteNodeEmotion,
  findEdgeBetween, createRouteEdge, setRouteEdgeOneWay, reverseRouteEdge, removeRouteEdge,
  removeRouteNode, insertNodeIntoEdge, connectNodes,
  adjacencyOf, reachableFrom, routeProblems, routeGateProblems,
  routeEmotionLabels, routeEmotionGate, routeGraphStats, areaIdAtPos, routeNodeAreaId,
  migrateRoutesToGraph,
} from '../src/shared/route-graph.js';

function doc() {
  return { routeNodes: [], routeEdges: [], guides: [] };
}

function node(id, kind, x, y, extra = {}) {
  return { id, kind, name: `节点 ${id.slice(1)}`, pos: [x, y], start: false, end: false, emotion: [], ...extra };
}

function edge(id, a, b, oneWay = false) {
  return { id, a, b, oneWay };
}

test('四种节点类型：主线 / 支线 / 毛细 / 特殊', () => {
  assert.deepEqual(ROUTE_NODE_KIND_VALUES, ['main', 'secondary', 'capillary', 'special']);
  assert.deepEqual(ROUTE_NODE_KIND_LABEL, {
    main: '主线节点', secondary: '支线节点', capillary: '毛细节点', special: '特殊节点',
  });
  assert.deepEqual(ROUTE_NODE_KINDS.map((row) => row.label), ['主线节点', '支线节点', '毛细节点', '特殊节点']);
  assert.deepEqual([...ROUTE_EMOTION_WORDS], ['放松', '好奇', '警觉', '紧张', '压迫']);
});

test('线段类型：取两端里更细的那个，特殊优先', () => {
  assert.equal(edgeKindOf('main', 'main'), 'main');
  assert.equal(edgeKindOf('main', 'secondary'), 'secondary');
  assert.equal(edgeKindOf('secondary', 'main'), 'secondary');
  assert.equal(edgeKindOf('secondary', 'capillary'), 'capillary');
  assert.equal(edgeKindOf('capillary', 'main'), 'capillary');
  assert.equal(edgeKindOf('main', 'special'), 'special');
  assert.equal(edgeKindOf('special', 'capillary'), 'special');
  assert.equal(edgeKindOf('main', '不认识'), 'main');
  assert.equal(nodeKindRank('main') < nodeKindRank('secondary'), true);
  assert.equal(nodeKindRank('secondary') < nodeKindRank('capillary'), true);
});

test('id：N / E + 最小空号', () => {
  const d = doc();
  d.routeNodes = [node('N1', 'main', 0, 0), node('N3', 'main', 1, 0)];
  d.routeEdges = [edge('E2', 'N1', 'N3')];
  assert.equal(nextRouteNodeId(d), 'N2');
  assert.equal(nextRouteEdgeId(d), 'E1');
});

test('新建节点：类型 / 坐标校验、默认名、z 只有显式给才写', () => {
  const d = doc();
  const bad1 = createRouteNode(d, { kind: 'nope', pos: [0, 0] });
  assert.equal(bad1.ok, false);
  const bad2 = createRouteNode(d, { kind: 'main', pos: [0] });
  assert.equal(bad2.ok, false);
  assert.equal(d.routeNodes.length, 0, '失败不改 doc');

  const made = createRouteNode(d, { kind: 'secondary', pos: [1.5, -2] });
  assert.equal(made.ok, true);
  assert.equal(made.id, 'N1');
  assert.equal(made.node.name, '节点 1');
  assert.equal(made.node.start, false);
  assert.equal(made.node.end, false);
  assert.deepEqual(made.node.emotion, []);
  assert.equal('z' in made.node, false);

  const withZ = createRouteNode(d, { kind: 'main', pos: [0, 0], z: 3.14159, name: '门口', start: true });
  assert.equal(withZ.node.z, 3.142);
  assert.equal(withZ.node.name, '门口');
  assert.equal(withZ.node.start, true);
});

test('改节点字段：只认 kind / name / start / end', () => {
  const d = doc();
  d.routeNodes = [node('N1', 'main', 0, 0)];
  assert.equal(setRouteNodeField(d, 'N1', 'kind', 'capillary').ok, true);
  assert.equal(findRouteNode(d, 'N1').kind, 'capillary');
  assert.equal(setRouteNodeField(d, 'N1', 'kind', 'x').ok, false);
  assert.equal(setRouteNodeField(d, 'N1', 'start', 'yes').ok, false);
  assert.equal(setRouteNodeField(d, 'N1', 'start', true).ok, true);
  assert.equal(setRouteNodeField(d, 'N1', 'end', true).ok, true);
  assert.equal(setRouteNodeField(d, 'N1', 'name', '  ').ok, false);
  assert.equal(setRouteNodeField(d, 'N1', 'name', ' 岔路口 ').ok, true);
  assert.equal(findRouteNode(d, 'N1').name, '岔路口');
  assert.equal(setRouteNodeField(d, 'N1', 'pos', [1, 1]).ok, false, '坐标不走字段接口');
  assert.equal(setRouteNodeField(d, 'N9', 'kind', 'main').ok, false);
});

test('移动节点：改坐标 / 整体平移 / z 可写可删', () => {
  const d = doc();
  d.routeNodes = [node('N1', 'main', 1, 2)];
  assert.equal(setRouteNodePos(d, 'N1', [3, 4]).ok, true);
  assert.deepEqual(pos2Of(findRouteNode(d, 'N1')), [3, 4]);
  assert.equal(setRouteNodePos(d, 'N1', [3]).ok, false);
  assert.deepEqual(pos2Of(findRouteNode(d, 'N1')), [3, 4], '失败不改 doc');
  assert.equal(moveRouteNode(d, 'N1', [1, -1]).ok, true);
  assert.deepEqual(pos2Of(findRouteNode(d, 'N1')), [4, 3]);
  assert.equal(setRouteNodeZ(d, 'N1', 2.5).ok, true);
  assert.deepEqual(pos3Of(findRouteNode(d, 'N1')), [4, 3, 2.5]);
  assert.equal(setRouteNodeZ(d, 'N1', null).ok, true);
  assert.equal('z' in findRouteNode(d, 'N1'), false);
  assert.deepEqual(pos3Of(findRouteNode(d, 'N1'), () => 7), [4, 3, 7]);
});

test('情绪词：挂节点、去重、可删', () => {
  const d = doc();
  d.routeNodes = [node('N1', 'main', 0, 0)];
  assert.equal(addRouteNodeEmotion(d, 'N1', ' 紧张 ').ok, true);
  assert.equal(addRouteNodeEmotion(d, 'N1', '紧张').ok, false, '同词不重复加');
  assert.equal(addRouteNodeEmotion(d, 'N1', ' ').ok, false);
  assert.equal(addRouteNodeEmotion(d, 'N1', '放松').ok, true);
  assert.deepEqual(findRouteNode(d, 'N1').emotion, [{ label: '紧张' }, { label: '放松' }]);
  assert.equal(removeRouteNodeEmotion(d, 'N1', 0).ok, true);
  assert.deepEqual(findRouteNode(d, 'N1').emotion, [{ label: '放松' }]);
  assert.equal(removeRouteNodeEmotion(d, 'N1', 5).ok, false);
  assert.deepEqual([...routeEmotionLabels(d)], ['放松']);
  assert.deepEqual(routeEmotionGate(d), { hasTense: false, hasRelax: true, ok: false });
  addRouteNodeEmotion(d, 'N1', '压迫');
  assert.deepEqual(routeEmotionGate(d), { hasTense: true, hasRelax: true, ok: true });
});

test('线段：端点必须存在、不自环、不重复', () => {
  const d = doc();
  d.routeNodes = [node('N1', 'main', 0, 0), node('N2', 'secondary', 4, 0)];
  assert.equal(createRouteEdge(d, 'N1', 'N9').ok, false);
  assert.equal(createRouteEdge(d, 'N1', 'N1').ok, false);
  const made = createRouteEdge(d, 'N1', 'N2');
  assert.equal(made.ok, true);
  assert.equal(made.id, 'E1');
  assert.equal(made.edge.oneWay, false);
  const dup = createRouteEdge(d, 'N2', 'N1');
  assert.equal(dup.ok, false);
  assert.equal(dup.edgeId, 'E1');
  assert.equal(routeEdgesOf(d).length, 1);
  assert.equal(findEdgeBetween(d, 'N2', 'N1').id, 'E1');
  assert.equal(edgeKindInDoc(d, 'E1'), 'secondary');
  assert.equal(setRouteEdgeOneWay(d, 'E1', true).ok, true);
  assert.equal(setRouteEdgeOneWay(d, 'E1', 'x').ok, false);
  assert.equal(reverseRouteEdge(d, 'E1').ok, true);
  assert.equal(findRouteEdge(d, 'E1').a, 'N2');
  assert.equal(removeRouteEdge(d, 'E1').ok, true);
  assert.equal(removeRouteEdge(d, 'E1').ok, false);
});

test('几何：点到线段距离、容差内最近节点 / 线段、沿线段的节点排序', () => {
  assert.deepEqual(pointSegmentDistance3([0, 0, 0], [0, 0, 0], [4, 0, 0]), { dist: 0, t: 0 });
  const mid = pointSegmentDistance3([2, 1, 0], [0, 0, 0], [4, 0, 0]);
  assert.equal(mid.dist, 1);
  assert.equal(mid.t, 0.5);
  const beyond = pointSegmentDistance3([6, 0, 0], [0, 0, 0], [4, 0, 0]);
  assert.equal(beyond.dist, 2);
  assert.equal(beyond.t, 1);

  const d = doc();
  d.routeNodes = [node('N1', 'main', 0, 0), node('N2', 'main', 10, 0), node('N3', 'secondary', 5, 0.5)];
  d.routeEdges = [edge('E1', 'N1', 'N2')];
  assert.equal(findNearestNode(d, [0.4, 0, 0], 1, null).id, 'N1');
  assert.equal(findNearestNode(d, [5, 3, 0], 1, null), null);
  const near = findNearestEdge(d, [5, 0.2, 0], 1, null);
  assert.equal(near.id, 'E1');
  assert.equal(findNearestEdge(d, [5, 3, 0], 1, null), null);
  const along = nodesAlongSegment(d, 'N1', 'N2', 1, null);
  assert.deepEqual(along.map((row) => row.id), ['N3']);
  assert.equal(along[0].t > 0.4 && along[0].t < 0.6, true);
});

test('自动插入：把节点插进线段，一分为二且不复用被删的 id', () => {
  const d = doc();
  d.routeNodes = [node('N1', 'main', 0, 0), node('N2', 'main', 10, 0), node('N3', 'secondary', 5, 0)];
  d.routeEdges = [edge('E1', 'N1', 'N2', true)];
  const made = insertNodeIntoEdge(d, 'N3', 'E1');
  assert.equal(made.ok, true);
  assert.equal(made.removedEdgeId, 'E1');
  assert.equal(findRouteEdge(d, 'E1'), null);
  assert.deepEqual(routeEdgesOf(d).map((row) => [row.id, row.a, row.b, row.oneWay]), [
    ['E2', 'N1', 'N3', true],
    ['E3', 'N3', 'N2', true],
  ]);
  assert.equal(insertNodeIntoEdge(d, 'N3', 'E2').ok, false, '节点已经在这条线段上');
  assert.equal(insertNodeIntoEdge(d, 'N3', 'E9').ok, false);
});

test('连线：沿线段命中的节点按顺序插进来，已有线段复用', () => {
  const d = doc();
  d.routeNodes = [
    node('N1', 'main', 0, 0), node('N2', 'main', 10, 0),
    node('N3', 'secondary', 3, 0.2), node('N4', 'capillary', 6, -0.3),
  ];
  const made = connectNodes(d, 'N1', 'N2', { tol: 1 });
  assert.equal(made.ok, true);
  assert.equal(made.already, false);
  assert.deepEqual(made.nodeIds, ['N1', 'N3', 'N4', 'N2']);
  assert.deepEqual(routeEdgesOf(d).map((row) => [row.a, row.b]), [['N1', 'N3'], ['N3', 'N4'], ['N4', 'N2']]);

  const again = connectNodes(d, 'N1', 'N2', { tol: 1 });
  assert.equal(again.ok, true);
  assert.deepEqual(again.createdEdgeIds, [], '链上每一段都已存在时不新建');
  assert.equal(routeEdgesOf(d).length, 3, '不重复建');

  const direct = connectNodes(d, 'N1', 'N3', { tol: 0 });
  assert.equal(direct.already, true, '两端已直连时直接返回那条线段');
  assert.deepEqual(direct.edgeIds, ['E1']);

  const fresh = connectNodes(d, 'N1', 'N4', { tol: 0 });
  assert.equal(fresh.ok, true);
  assert.deepEqual(fresh.createdEdgeIds, ['E4']);
  assert.deepEqual(fresh.reusedEdgeIds, []);
  assert.equal(findEdgeBetween(d, 'N1', 'N4').id, 'E4');
});

test('删节点：连带删相连线段，绑在上面的引导解绑并退回 pending', () => {
  const d = doc();
  d.routeNodes = [node('N1', 'main', 0, 0), node('N2', 'main', 4, 0), node('N3', 'secondary', 4, 4)];
  d.routeEdges = [edge('E1', 'N1', 'N2'), edge('E2', 'N2', 'N3')];
  d.guides = [
    { id: 'G1', verdict: 'valid', nodeId: 'N2' },
    { id: 'G2', verdict: 'valid', nodeId: 'N1' },
    { id: 'G3', verdict: 'valid' },
  ];
  const out = removeRouteNode(d, 'N2');
  assert.equal(out.ok, true);
  assert.deepEqual(out.removedEdgeIds.sort(), ['E1', 'E2']);
  assert.deepEqual(out.unboundGuides, ['G1']);
  assert.equal(routeNodesOf(d).length, 2);
  assert.equal(routeEdgesOf(d).length, 0);
  assert.equal('nodeId' in d.guides[0], false);
  assert.equal(d.guides[0].verdict, 'pending');
  assert.equal(d.guides[1].nodeId, 'N1');
  assert.equal(removeRouteNode(d, 'N9').ok, false);
});

test('连通性：双向线段两个方向都走，单向只走 a→b', () => {
  const d = doc();
  d.routeNodes = [node('N1', 'main', 0, 0), node('N2', 'main', 4, 0), node('N3', 'main', 8, 0)];
  d.routeEdges = [edge('E1', 'N1', 'N2'), edge('E2', 'N2', 'N3', true)];
  const adj = adjacencyOf(d);
  assert.deepEqual([...reachableFrom(adj, 'N1')].sort(), ['N1', 'N2', 'N3']);
  assert.deepEqual([...reachableFrom(adj, 'N3')], ['N3'], '单向线段不能回头走');
});

test('准出四条：起点 / 终点 / 起点能到终点 / 终点可达 / 节点不孤立', () => {
  const d = doc();
  assert.equal(routeGateProblems(d)[0].code, 'ROUTE_EMPTY');

  d.routeNodes = [node('N1', 'main', 0, 0), node('N2', 'main', 4, 0), node('N3', 'secondary', 8, 0)];
  d.routeEdges = [edge('E1', 'N1', 'N2')];
  let codes = routeGateProblems(d).map((row) => row.code);
  assert.deepEqual(codes.sort(), ['ROUTE_NODE_ISOLATED', 'ROUTE_NO_END', 'ROUTE_NO_START'].sort());

  d.routeNodes[0].start = true;
  d.routeNodes[1].end = true;
  d.routeEdges.push(edge('E2', 'N2', 'N3'));
  assert.deepEqual(routeGateProblems(d), [], '起点能到终点、每个节点都连线段');

  d.routeNodes.push(node('N4', 'capillary', 20, 20));
  codes = routeGateProblems(d).map((row) => row.code);
  assert.deepEqual(codes, ['ROUTE_NODE_ISOLATED']);
  assert.deepEqual(routeGateProblems(d)[0].nodeIds, ['N4']);

  d.routeNodes[2].end = true;
  assert.deepEqual(routeGateProblems(d).map((row) => row.code), ['ROUTE_NODE_ISOLATED']);
  assert.deepEqual(routeGraphStats(d), { nodeCount: 4, edgeCount: 2, startCount: 1, endCount: 2 });
});

test('准出：单向边挡住时起点走不到终点', () => {
  const d = doc();
  d.routeNodes = [
    node('N1', 'main', 0, 0, { start: true }),
    node('N2', 'main', 4, 0),
    node('N3', 'main', 8, 0, { end: true }),
  ];
  d.routeEdges = [edge('E1', 'N1', 'N2'), edge('E2', 'N3', 'N2', true)];
  const codes = routeGateProblems(d).map((row) => row.code);
  assert.deepEqual(codes.sort(), ['ROUTE_END_ORPHAN', 'ROUTE_START_BLOCKED']);
});

test('数据形状校验：id / 类型 / 坐标 / 端点 / 自环 / 重复线段 / 情绪点', () => {
  const d = doc();
  d.routeNodes = [
    node('N1', 'main', 0, 0),
    { id: 'N1', kind: 'nope', pos: [0], start: 'yes', emotion: [{ label: '' }, { label: '紧张', value: 2 }] },
    { id: 'N3', kind: 'main', pos: [1, 1], z: 'x' },
  ];
  d.routeEdges = [
    edge('E1', 'N1', 'N3'),
    edge('E1', 'N3', 'N9'),
    edge('E2', 'N3', 'N3'),
    edge('E3', 'N1', 'N3'),
  ];
  const codes = routeProblems(d).map((row) => row.code);
  for (const want of [
    'ROUTE_NODE_DUP_ID', 'ROUTE_NODE_KIND_UNKNOWN', 'ROUTE_NODE_BAD_POS', 'ROUTE_NODE_BAD_FLAG',
    'ROUTE_NODE_EMOTION_BAD', 'ROUTE_NODE_EMOTION_VALUE', 'ROUTE_NODE_BAD_Z',
    'ROUTE_EDGE_DUP_ID', 'ROUTE_EDGE_ENDPOINT_UNKNOWN', 'ROUTE_EDGE_SELF', 'ROUTE_EDGE_DUP',
  ]) {
    assert.equal(codes.includes(want), true, `缺 ${want}`);
  }
  assert.equal(routeProblems({ routeNodes: 'x' })[0].code, 'ROUTE_NODES_BAD');
  assert.equal(routeProblems({ routeEdges: 'x' })[0].code, 'ROUTE_EDGES_BAD');
});

test('区域归属：平面落在 aabb 内，有 z 时容差 0.5 m', () => {
  const d = doc();
  d.areas = [{ id: 'A1', aabb: [0, 10, 0, 10, 0, 4] }];
  d.routeNodes = [node('N1', 'main', 5, 5), node('N2', 'main', 50, 5), node('N3', 'main', 5, 5, { z: 4.4 })];
  assert.equal(routeNodeAreaId(d, 'N1'), 'A1');
  assert.equal(routeNodeAreaId(d, 'N2'), '');
  assert.equal(routeNodeAreaId(d, 'N3'), 'A1');
  assert.equal(areaIdAtPos(d, [5, 5, 9]), '');
});

test('旧数据迁移：points 折线 → 节点 + 线段，情绪点与引导跟到节点上', () => {
  const d = {
    routes: [
      { id: 'R1', kind: 'main', name: '主路', points: [[0, 0], [4, 0], [8, 0]], emotion: [{ at: 1, label: '紧张' }, { at: 9, label: '越界' }] },
      { id: 'R2', kind: 'special', name: '', points: [[0, 4], [4, 4]] },
    ],
    guides: [
      { id: 'G1', verdict: 'valid', routeId: 'R1', at: 1 },
      { id: 'G2', verdict: 'valid', routeId: 'R2', at: 0 },
      { id: 'G3', verdict: 'valid', routeId: 'R9', at: 0 },
    ],
  };
  assert.equal(migrateRoutesToGraph(d), true);
  assert.equal('routes' in d, false);
  assert.deepEqual(d.routeNodes.map((row) => [row.id, row.kind, row.name, row.pos]), [
    ['N1', 'main', '主路 1', [0, 0]],
    ['N2', 'main', '主路 2', [4, 0]],
    ['N3', 'main', '主路 3', [8, 0]],
    ['N4', 'special', '节点 4', [0, 4]],
    ['N5', 'special', '节点 5', [4, 4]],
  ]);
  assert.deepEqual(d.routeEdges.map((row) => [row.id, row.a, row.b, row.oneWay]), [
    ['E1', 'N1', 'N2', false],
    ['E2', 'N2', 'N3', false],
    ['E3', 'N4', 'N5', false],
  ]);
  assert.deepEqual(d.routeNodes[1].emotion, [{ label: '紧张' }]);
  assert.deepEqual(d.routeNodes[0].emotion, []);
  assert.equal(d.routeNodes[0].start, false);
  assert.equal(d.routeNodes[0].end, false);
  assert.deepEqual(d.guides.map((row) => [row.id, row.nodeId || '', 'routeId' in row, 'at' in row, row.verdict]), [
    ['G1', 'N2', false, false, 'valid'],
    ['G2', 'N4', false, false, 'valid'],
    ['G3', '', false, false, 'pending'],
  ]);
});

test('旧数据迁移：只有 areas 的路线按区域包围盒中心生成节点', () => {
  const d = {
    areas: [
      { id: 'A1', aabb: [0, 10, 0, 10, 0, 4] },
      { id: 'A2', aabb: [20, 30, 0, 10, 0, 4] },
    ],
    routes: [{ id: 'R1', kind: 'secondary', areas: ['A1', 'A2'], emotion: [{ at: 'A2', label: '放松', value: 3 }] }],
  };
  assert.equal(migrateRoutesToGraph(d), true);
  assert.deepEqual(d.routeNodes.map((row) => row.pos), [[5, 5], [25, 5]]);
  assert.deepEqual(d.routeNodes[1].emotion, [{ label: '放松' }]);
  assert.equal(d.routeEdges.length, 1);
});

test('迁移：已是新结构时只清遗留 routes，并把 routeId + at 的引导解绑', () => {
  const d = {
    routeNodes: [node('N1', 'main', 0, 0)],
    routeEdges: [],
    routes: [{ id: 'R1', kind: 'main', points: [[0, 0]] }],
    guides: [{ id: 'G1', verdict: 'valid', routeId: 'R1', at: 0 }],
  };
  assert.equal(migrateRoutesToGraph(d), true);
  assert.equal('routes' in d, false);
  assert.equal(routeNodesOf(d).length, 1);
  assert.equal('routeId' in d.guides[0], false);
  assert.equal('at' in d.guides[0], false);
  assert.equal(d.guides[0].verdict, 'pending');
  assert.equal(migrateRoutesToGraph({ routeNodes: [], routeEdges: [] }), false, '没有遗留数据时不算改动');
  assert.equal(migrateRoutesToGraph({}), false);
});

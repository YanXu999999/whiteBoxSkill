// 楼层删除：概括图删层 / 流程图删节点导致层消失时，白盒里同一层的区域、构件、标记
// 以及 level.json 里指向它们的引用要一起清掉（计划与执行是纯函数）。
import test from 'node:test';
import assert from 'node:assert/strict';

import { planFloorRemoval, applyFloorRemoval } from '../src/shared/edit.js';

function sampleDoc() {
  return {
    meta: { levelId: 'T01', version: 3 },
    areas: [
      { id: 'A1', name: '入口', kind: 'transition', aabb: [0, 10, 0, 10, 0, 6] },
      { id: 'A7', name: '地下火井', kind: 'secret', aabb: [0, 10, 0, 10, -12, 0] },
      { id: 'A17', name: '城楼巡道', kind: 'secret', aabb: [0, 10, 0, 10, 8, 16] },
      { id: 'A15', name: '塔身环廊', kind: 'combat', aabb: [0, 10, 0, 10, 12, 36] },
      { id: 'A16', name: '塔顶', kind: 'climax', aabb: [0, 10, 0, 10, 36, 48] },
    ],
    birdseye: {
      shapes: [
        { id: 'S1', areaId: 'A17', kind: 'floor', aabb: [0, 4, 0, 4, 8, 8.4] },
        { id: 'S2', areaId: 'A1', kind: 'floor', aabb: [0, 4, 0, 4, 0, 0.4] },
        { id: 'S3', areaId: 'A17', kind: 'wall', aabb: [0, 0.4, 0, 4, 10, 13] },
      ],
      markers: [
        { id: 'M1', areaId: 'A17', kind: 'checkpoint', pos: [1, 1, 8] },
        { id: 'M2', areaId: 'A1', kind: 'spawn', pos: [1, 1, 0] },
      ],
    },
    topology: {
      nodeLevel: 'area',
      links: [
        { id: 'L1', from: 'A1', to: 'A17', direction: 'two-way' },
        { id: 'L2', from: 'A1', to: 'A15', direction: 'two-way' },
        { id: 'L3', from: 'A17', to: 'A16', direction: 'one-way' },
      ],
      exits: [
        { id: 'X1', node: 'A17', gate: 'one-way', via: 'M2' },
        { id: 'X2', node: 'A1', gate: 'one-way', via: 'M1' },
        { id: 'X3', node: 'A1', gate: 'one-way', via: 'M2' },
      ],
      start: 'A17',
    },
    routes: [
      {
        id: 'R-main', kind: 'main', name: '主线', points: [[5, 5], [5, 5], [5, 5]],
        emotion: [{ at: 0, label: '好奇' }, { at: 1, label: '压迫' }],
      },
      { id: 'R-side', kind: 'secondary', name: '支线', points: [[5, 5]], emotion: [] },
    ],
    scenes: [
      { id: 'S1', name: '入口区', areas: ['A1', 'A17'] },
      { id: 'S2', name: '巡道', areas: ['A17'] },
    ],
    sections: [
      { id: 'C1', areaId: 'A17', axis: 'x', at: 2 },
      { id: 'C2', areaId: 'A1', axis: 'x', at: 2 },
    ],
    flow: {
      nodes: [
        { id: 'N1', label: '巡道', areaId: 'A17' },
        { id: 'N2', label: '入口', areaId: 'A1' },
      ],
      edges: [],
    },
  };
}

const LEVELS = [{ z: -12 }, { z: 0 }, { z: 8 }, { z: 12 }, { z: 36 }];

test('楼层删除计划：只收该层区域 / 构件 / 标记，以及引用它们的连线、出口、路线、场景、剖面、流程图区域', () => {
  const plan = planFloorRemoval(sampleDoc(), LEVELS, [2]);
  assert.deepEqual(plan.floors, [2]);
  assert.deepEqual(plan.floorZ, [8]);
  assert.deepEqual(plan.areas.map((item) => item.id), ['A17']);
  assert.deepEqual(plan.shapes.map((item) => item.id).sort(), ['S1', 'S3']);
  assert.deepEqual(plan.markers.map((item) => item.id), ['M1']);
  assert.equal(plan.counts.areas, 1);
  assert.equal(plan.counts.shapes, 2);
  assert.equal(plan.counts.markers, 1);
  assert.equal(plan.counts.links, 2, 'A1→A17 / A17→A16 两条都要算');
  assert.equal(plan.counts.exits, 2, 'node=A17 与 via=M1 的出口');
  assert.equal(plan.counts.routes, 0, '路线是节点序列，删区域 / 楼层不再改路线');
  assert.equal(plan.counts.scenes, 2);
  assert.equal(plan.counts.sections, 1);
  assert.equal(plan.counts.flowNodes, 1);
  assert.equal(plan.empty, false);
});

test('楼层删除执行：区域 / 构件 / 标记删掉，引用清理，未命中的层保持原样', () => {
  const doc = sampleDoc();
  const plan = planFloorRemoval(doc, LEVELS, [2]);
  const done = applyFloorRemoval(doc, plan);
  assert.equal(done.areas, 1);
  assert.deepEqual(doc.areas.map((area) => area.id), ['A1', 'A7', 'A15', 'A16']);
  assert.deepEqual(doc.birdseye.shapes.map((shape) => shape.id), ['S2']);
  assert.deepEqual(doc.birdseye.markers.map((marker) => marker.id), ['M2']);
  assert.deepEqual(doc.topology.links.map((link) => link.id), ['L2']);
  assert.deepEqual(doc.topology.exits.map((exit) => exit.id), ['X3']);
  assert.equal(doc.topology.start, 'A1');
  assert.deepEqual(doc.routes.map((route) => route.id), ['R-main', 'R-side'], '路线不随区域删除而删');
  assert.deepEqual(doc.routes[0].points, [[5, 5], [5, 5], [5, 5]], '节点不随区域删除而改');
  assert.deepEqual(doc.routes[0].emotion.map((point) => point.at), [0, 1]);
  assert.deepEqual(doc.scenes.map((scene) => scene.id), ['S1']);
  assert.deepEqual(doc.scenes[0].areas, ['A1']);
  assert.deepEqual(doc.sections.map((section) => section.id), ['C2']);
  assert.equal(doc.flow.nodes.find((node) => node.id === 'N1').areaId, undefined);
  assert.equal(doc.flow.nodes.find((node) => node.id === 'N2').areaId, 'A1');
});

test('楼层删除：不存在 / 越界 / 空层都返回空计划，不动数据', () => {
  const doc = sampleDoc();
  const before = JSON.stringify(doc);
  for (const floors of [[], [9], [-1], [1.5]]) {
    const plan = planFloorRemoval(doc, LEVELS, floors);
    assert.equal(plan.empty, true);
    assert.equal(applyFloorRemoval(doc, plan) && JSON.stringify(doc), before);
  }
  assert.equal(JSON.stringify(doc), before);
});

test('楼层删除：删最底层会把区域删光时 topology.start 归空，场景整条删掉；路线保持原样', () => {
  const doc = sampleDoc();
  doc.topology.start = 'A7';
  doc.routes = [{ id: 'R-main', kind: 'main', name: '主线', points: [[5, 5]], emotion: [] }];
  doc.scenes = [{ id: 'S1', name: '地下', areas: ['A7'] }];
  doc.sections = [{ id: 'C1', areaId: 'A7', axis: 'x', at: 2 }];
  doc.flow.nodes = [{ id: 'N1', label: '火井', areaId: 'A7' }];
  const plan = planFloorRemoval(doc, LEVELS, [0]);
  applyFloorRemoval(doc, plan);
  assert.deepEqual(doc.areas.map((area) => area.id), ['A1', 'A17', 'A15', 'A16']);
  assert.equal(doc.topology.start, 'A1');
  assert.deepEqual(doc.routes, [{ id: 'R-main', kind: 'main', name: '主线', points: [[5, 5]], emotion: [] }]);
  assert.deepEqual(doc.scenes, []);
  assert.deepEqual(doc.sections, []);
  assert.equal(doc.flow.nodes[0].areaId, undefined);
});

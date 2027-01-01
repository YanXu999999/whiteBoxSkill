// 整体控件编组：addShapes / 并集 / 移动 / 缩放 / 复制 / 删除 / 拆散；只改几何白名单。
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildModel } from '../src/shared/model.js';
import {
  addShapes, nextWidgetGroup, groupMembers, groupAabb, translateGroup, scaleGroupTo,
  scaleGroupFrom, removeGroup, duplicateGroup, ungroup, refAabb, setRefAabb, moveRef, removeRef,
  duplicateRef, geometryProjection, semanticProjection,
} from '../src/shared/edit.js';

function blankDoc() {
  return {
    meta: { levelId: 'L01', name: '测试', version: 1 },
    coordinates: { snapCm: 10 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96, jumpZ: 420 },
    areas: [{ id: 'A1', name: '庭院', kind: 'teaching', aabb: [0, 20, 0, 20, 0, 8] }],
    birdseye: { shapes: [], markers: [] },
    flow: { nodes: [], edges: [] },
    routes: [],
    legend: {},
  };
}

function threeParts() {
  return [
    { kind: 'wall', aabb: [2, 5, 1, 1.3, 0, 3] },
    { kind: 'wall', aabb: [7, 10, 1, 1.3, 0, 3] },
    { kind: 'wall', aabb: [5, 7, 1, 1.3, 2.02, 3] },
  ];
}

test('addShapes：顺序接 id、同组挂 group；nextWidgetGroup 按类型接号', () => {
  const doc = blankDoc();
  assert.equal(nextWidgetGroup(doc, 'door'), 'door:1');
  const refs = addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  assert.deepEqual(refs.map((ref) => ref.id), ['S1', 'S2', 'S3']);
  assert.equal(doc.birdseye.shapes.length, 3);
  assert.ok(doc.birdseye.shapes.every((shape) => shape.group === 'door:1'));
  assert.equal(nextWidgetGroup(doc, 'door'), 'door:2');
  assert.equal(nextWidgetGroup(doc, 'window'), 'window:1');
});

test('groupMembers / groupAabb：取同组构件与并集', () => {
  const doc = blankDoc();
  addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  assert.equal(groupMembers(doc, 'door:1').length, 3);
  assert.deepEqual(groupAabb(doc, 'door:1'), [2, 10, 1, 1.3, 0, 3]);
  assert.equal(groupAabb(doc, 'door:9'), null);
});

test('translateGroup：整组平移，组内相对关系不变', () => {
  const doc = blankDoc();
  addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  assert.equal(translateGroup(doc, 'door:1', [2, -1, 0]), 3);
  assert.deepEqual(groupAabb(doc, 'door:1'), [4, 12, 0, 0.3, 0, 3]);
  assert.deepEqual(doc.birdseye.shapes[0].aabb, [4, 7, 0, 0.3, 0, 3]);
});

test('scaleGroupTo：按旧并集 → 新并集线性缩放；组并集正好落到新盒', () => {
  const doc = blankDoc();
  addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  assert.equal(scaleGroupTo(doc, 'door:1', [0, 16, 0, 2.6, 0, 6]), true);
  assert.deepEqual(groupAabb(doc, 'door:1'), [0, 16, 0, 2.6, 0, 6]);
  // 门洞跟着整体等比例放大：原 2 m → 4 m（不是把门宽固定住）
  const boxes = doc.birdseye.shapes.map((shape) => shape.aabb);
  assert.ok(Math.abs(boxes[1][0] - boxes[0][1] - 4) < 1e-6);
});

test('scaleGroupFrom：连续拖手柄用原始几何，不二次缩放', () => {
  const doc = blankDoc();
  addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  const base = {
    id: 'door:1',
    union: groupAabb(doc, 'door:1'),
    members: groupMembers(doc, 'door:1').map((shape) => ({ id: shape.id, aabb: shape.aabb.slice() })),
  };
  assert.equal(scaleGroupFrom(doc, 'door:1', base, [0, 16, 0, 2.6, 0, 6]), true);
  assert.deepEqual(groupAabb(doc, 'door:1'), [0, 16, 0, 2.6, 0, 6]);
  assert.equal(scaleGroupFrom(doc, 'door:1', base, [0, 20, 0, 3, 0, 6]), true);
  assert.deepEqual(groupAabb(doc, 'door:1'), [0, 20, 0, 3, 0, 6]);
  const boxes = doc.birdseye.shapes.map((shape) => shape.aabb);
  // 原门洞 2 m，宽 8 → 20 倍率 2.5：门洞 5 m（不是把第一帧 16 再缩一次）
  assert.ok(Math.abs(boxes[1][0] - boxes[0][1] - 5) < 1e-6);
});

test('removeGroup / duplicateGroup / ungroup', () => {
  const doc = blankDoc();
  addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  const copy = duplicateGroup(doc, 'door:1');
  assert.equal(copy.group, 'door:2');
  assert.equal(groupMembers(doc, 'door:2').length, 3);
  // 复制件沿 +X 偏 1 m
  assert.deepEqual(groupAabb(doc, 'door:2'), [3, 11, 1, 1.3, 0, 3]);
  assert.equal(ungroup(doc, 'door:2'), 3);
  assert.equal(groupMembers(doc, 'door:2').length, 0);
  assert.equal(removeGroup(doc, 'door:1'), 3);
  assert.equal(doc.birdseye.shapes.length, 3, '只剩刚拆散的 3 件');
});

test('refAabb / setRefAabb / moveRef / removeRef / duplicateRef 都支持 group', () => {
  const doc = blankDoc();
  addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  const ref = { type: 'group', id: 'door:1' };
  assert.deepEqual(refAabb(doc, ref), [2, 10, 1, 1.3, 0, 3]);
  assert.equal(setRefAabb(doc, ref, [0, 8, 0, 0.3, 0, 3]), true);
  assert.deepEqual(groupAabb(doc, 'door:1'), [0, 8, 0, 0.3, 0, 3]);
  assert.equal(moveRef(doc, ref, [1, 0, 0]), true);
  assert.deepEqual(groupAabb(doc, 'door:1'), [1, 9, 0, 0.3, 0, 3]);
  const dup = duplicateRef(doc, ref);
  assert.equal(dup.group, 'door:2');
  assert.equal(removeRef(doc, ref), true);
  assert.equal(groupMembers(doc, 'door:1').length, 0);
});

test('group 是编辑字段：几何改动不动 group；语义投影保留 group', () => {
  const doc = blankDoc();
  addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  const before = semanticProjection(doc);
  const geoBefore = geometryProjection(doc);
  translateGroup(doc, 'door:1', [1, 0, 0]);
  assert.deepEqual(semanticProjection(doc), before, '平移不该改语义字段（含 group）');
  assert.notDeepEqual(geometryProjection(doc), geoBefore);
  assert.equal(doc.birdseye.shapes[0].group, 'door:1');
});

test('model.groups：按 group 聚合件数 / 类型 / 并集 / 区域', () => {
  const doc = blankDoc();
  addShapes(doc, 'A1', threeParts().map((part) => ({ ...part, group: 'door:1' })));
  addShapes(doc, 'A1', [{ kind: 'floor', aabb: [1, 3, 1, 3, -0.4, 0] }]);
  const model = buildModel(doc);
  assert.equal(model.groups.length, 1);
  assert.equal(model.groups[0].id, 'door:1');
  assert.equal(model.groups[0].type, 'door');
  assert.equal(model.groups[0].count, 3);
  assert.equal(model.groups[0].areaId, 'A1');
  assert.deepEqual(model.groups[0].aabb, [2, 10, 1, 1.3, 0, 3]);
  assert.deepEqual(model.groups[0].kinds, ['wall', 'wall', 'wall']);
});

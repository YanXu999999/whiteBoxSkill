// 多选（PLAN §10.3.4）的纯逻辑：比较 / 加选 / 合并单位 / 摘要。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sameRef, toggleRef, refsOfShapes, mergeToUnits, selectionSummary,
} from '../src/shared/selection.js';

const shapes = [
  { id: 'S1', group: 'room:1', tool: 'T1' },
  { id: 'S2', group: 'room:1', tool: 'T1' },
  { id: 'S3', group: 'door:2', tool: 'T2' },
  { id: 'S4' },
  { id: 'S5', group: 'room:1', tool: 'T1' },
];

test('sameRef：类型 + id 都对才相等', () => {
  assert.equal(sameRef({ type: 'shape', id: 'S1' }, { type: 'shape', id: 'S1' }), true);
  assert.equal(sameRef({ type: 'shape', id: 'S1' }, { type: 'group', id: 'S1' }), false);
  assert.equal(sameRef({ type: 'shape', id: 'S1' }, null), false);
  assert.equal(sameRef(null, null), false);
});

test('toggleRef：不在就加、在就减，且不改入参', () => {
  const base = [{ type: 'shape', id: 'S1' }];
  const added = toggleRef(base, { type: 'shape', id: 'S2' });
  assert.deepEqual(base, [{ type: 'shape', id: 'S1' }], '入参不被改');
  assert.deepEqual(added, [{ type: 'shape', id: 'S1' }, { type: 'shape', id: 'S2' }]);
  const removed = toggleRef(added, { type: 'shape', id: 'S1' });
  assert.deepEqual(removed, [{ type: 'shape', id: 'S2' }]);
  assert.deepEqual(toggleRef([], null), []);
  assert.deepEqual(toggleRef(null, null), []);
});

test('refsOfShapes：去重、空的丢掉', () => {
  assert.deepEqual(refsOfShapes(['S1', 'S1', '', null, 'S2']), [
    { type: 'shape', id: 'S1' },
    { type: 'shape', id: 'S2' },
  ]);
  assert.deepEqual(refsOfShapes(null), []);
});

test('mergeToUnits：同一工具的构件合成一个 group 单位，裸构件各算一件', () => {
  const units = mergeToUnits(shapes, [
    { type: 'shape', id: 'S1' },
    { type: 'shape', id: 'S2' },
    { type: 'shape', id: 'S3' },
    { type: 'shape', id: 'S4' },
    { type: 'shape', id: 'S5' },
    { type: 'marker', id: 'M9' },
  ]);
  assert.deepEqual(units, [
    { type: 'group', id: 'room:1' },
    { type: 'group', id: 'door:2' },
    { type: 'shape', id: 'S4' },
    { type: 'marker', id: 'M9' },
  ]);
  assert.equal(units.length, 4, '同一组的 3 个构件只算一件');
});

test('mergeToUnits：找不到的 shape / 空集合不炸', () => {
  assert.deepEqual(mergeToUnits(shapes, [{ type: 'shape', id: 'nope' }]), [{ type: 'shape', id: 'nope' }]);
  assert.deepEqual(mergeToUnits(null, null), []);
  assert.deepEqual(mergeToUnits(shapes, [null, { type: 'group', id: 'room:1' }]), [{ type: 'group', id: 'room:1' }]);
});

test('selectionSummary：带分类名字，没选中说没选中', () => {
  assert.equal(selectionSummary(0, []), '没有选中');
  assert.equal(selectionSummary(3, []), '已选 3 件');
  assert.equal(selectionSummary(3, ['房间 2', '门 1']), '已选 3 件（房间 2 · 门 1）');
});

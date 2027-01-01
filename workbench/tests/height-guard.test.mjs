// TASK-035：楼层带保护纯函数（与 edit.js 带外清理同口径）。
import test from 'node:test';
import assert from 'node:assert/strict';

import { bandsOf, intervalInBands } from '../src/shared/height-guard.js';
import { planOutOfBandRemoval } from '../src/shared/edit.js';

const LEVELS = [
  { index: 0, z: 0, zmax: 8, name: '1F' },
  { index: 1, z: 8, zmax: 16, name: '2F' },
];

test('bandsOf：只保留 z / zmax 都是有限数的层', () => {
  assert.deepEqual(bandsOf(LEVELS), [{ z: 0, zmax: 8 }, { z: 8, zmax: 16 }]);
  assert.deepEqual(bandsOf([{ z: 0 }, { z: 1, zmax: null }, { z: 2, zmax: 'x' }]), []);
  assert.deepEqual(bandsOf([{ z: 0, zmax: 4 }]), [{ z: 0, zmax: 4 }]);
  assert.deepEqual(bandsOf([null, 'x', 3]), []);
  assert.deepEqual(bandsOf(null), []);
  assert.deepEqual(bandsOf(undefined), []);
});

test('intervalInBands：没有任何带时一律放行', () => {
  assert.equal(intervalInBands([], -100, 100), true);
  assert.equal(intervalInBands(null, -100, 100), true);
  assert.equal(intervalInBands([{ z: 0 }, { z: 8 }], -100, 100), true);
});

test('intervalInBands：带内放行 / 带外拒绝', () => {
  assert.equal(intervalInBands(LEVELS, 1, 4), true);
  assert.equal(intervalInBands(LEVELS, -10, -1), false);
  assert.equal(intervalInBands(LEVELS, 20, 24), false);
});

test('intervalInBands：闭区间端点相接算相交（与带外清理一致）', () => {
  assert.equal(intervalInBands(LEVELS, -0.2, 0), true);   // 顶面贴带底
  assert.equal(intervalInBands(LEVELS, 8, 11), true);     // 底面贴带上限
  assert.equal(intervalInBands(LEVELS, -0.3, -0.01), false);
});

test('intervalInBands：跨过两条带之间的空隙不算带外（与任一带相交即可）', () => {
  assert.equal(intervalInBands(LEVELS, 7, 9), true);
});

test('intervalInBands：非有限数一端用另一端代替，两端都无效时放行', () => {
  assert.equal(intervalInBands(LEVELS, NaN, 4), true);
  assert.equal(intervalInBands(LEVELS, NaN, -2), false);
  assert.equal(intervalInBands(LEVELS, NaN, NaN), true);
  assert.equal(intervalInBands(LEVELS, Infinity, Infinity), true);
});

test('与 planOutOfBandRemoval 同口径：构件带外 ↔ intervalInBands 为假', () => {
  const makeDoc = (z0, z1) => ({
    meta: { levelId: 'T', version: 1 },
    areas: [],
    birdseye: { shapes: [{ id: 'S1', kind: 'wall', aabb: [0, 1, 0, 1, z0, z1] }], markers: [], tools: [] },
  });
  for (const [z0, z1] of [[1, 4], [-2, -0.5], [20, 24], [7, 9], [-0.2, 0]]) {
    const plan = planOutOfBandRemoval(makeDoc(z0, z1), LEVELS);
    const pruned = (plan.counts && plan.counts.shapes) === 1;
    assert.equal(pruned, !intervalInBands(LEVELS, z0, z1), 'z 区间 ' + z0 + '~' + z1);
  }
});

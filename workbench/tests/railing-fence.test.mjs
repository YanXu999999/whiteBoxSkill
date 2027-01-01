// 栏杆的栅栏造型（2026-12-15）：数据仍是一根 railing 件；3D 用「立柱 + 横杆」画出栅栏，不是实心板。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { fenceBars, fenceBarLayout } from '../src/shared/fence.js';

test('4 m × 1 m 栏杆：3 根方立柱 + 3 道横杆，全在原栏杆范围内', () => {
  const { posts, rails } = fenceBarLayout(4, 0.1, 1);
  assert.equal(posts.length, 3);
  assert.equal(rails.length, 3);
  const xs = posts.map((bar) => bar.center[0]);
  assert.deepEqual(xs.map((x) => Number(x.toFixed(3))), [-1.95, 0, 1.95]);
  for (const post of posts) {
    assert.ok(Math.abs(post.size[0] - post.size[1]) < 1e-9, '立柱是方柱');
    assert.ok(post.size[0] <= 0.1 + 1e-9, '立柱不粗过栏杆厚');
    assert.ok(Math.abs(post.size[2] - 1) < 1e-9, '立柱到栏杆顶');
    assert.ok(Math.abs(post.center[2]) < 1e-9, '立柱从底到顶');
    assert.ok(Math.abs(post.center[0]) + post.size[0] / 2 <= 2 + 1e-9, '不超出栏杆长');
  }
  const zs = rails.map((bar) => Number((bar.center[2] + 0.5).toFixed(3)));
  assert.deepEqual(zs, [0.22, 0.52, 0.82], '横杆在 22% / 52% / 82% 高度');
  for (const rail of rails) {
    assert.ok(Math.abs(rail.size[0] - 3.8) < 1e-9, '横杆夹在两端立柱内侧');
    assert.ok(rail.size[1] < 0.1, '横杆比栏杆厚度薄');
    assert.ok(rail.size[2] > 0.03 && rail.size[2] < 0.1, '横杆有厚度、不是一条线');
  }
  // 横杆之间、横杆与上下边之间都有透空：不是实心板（各道高度区间互不重叠）。
  const spans = rails.map((bar) => [bar.center[2] - bar.size[2] / 2, bar.center[2] + bar.size[2] / 2]);
  assert.ok(spans[0][1] < spans[1][0] && spans[1][1] < spans[2][0], '三道横杆之间有空隙');
  for (const bar of fenceBars(4, 0.1, 1)) {
    assert.ok(Math.abs(bar.center[0]) + bar.size[0] / 2 <= 2 + 1e-9);
    assert.ok(Math.abs(bar.center[1]) + bar.size[1] / 2 <= 0.05 + 1e-9);
    assert.ok(Math.abs(bar.center[2]) + bar.size[2] / 2 <= 0.5 + 1e-9);
  }
});

test('长栏杆加中间立柱（约每 2 m 一根）；矮栏杆只放两道横杆；超长有封顶', () => {
  assert.equal(fenceBarLayout(2, 0.1, 1).posts.length, 2);
  assert.equal(fenceBarLayout(4.1, 0.1, 1).posts.length, 4);
  assert.equal(fenceBarLayout(6, 0.1, 1).posts.length, 4);
  assert.equal(fenceBarLayout(10, 0.1, 1).posts.length, 6);
  assert.equal(fenceBarLayout(4, 0.1, 0.4).rails.length, 2, '矮栏杆两道横杆');
  assert.equal(fenceBarLayout(4, 0.1, 0.8).rails.length, 3);
  assert.equal(fenceBarLayout(1000, 0.1, 1).posts.length, 80, '超长显示封顶');
  const thin = fenceBarLayout(4, 0.05, 1);
  assert.ok(thin.posts[0].size[0] <= 0.05 * 1.25, '细栏杆立柱不夸张');
});

test('3D 视图：railing 件走栅栏合并网格，仍是一个可点选构件', () => {
  const src = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ fenceBars \} from '\.\.\/shared\/fence\.js'/);
  assert.match(src, /function railingMesh\(shape, color/);
  assert.match(src, /mergeGeometries\(pieces, false\)/, '各杆件合并成一个几何');
  assert.match(src, /shape\.kind === 'railing'[\s\S]{0,400}railingMesh\(shape, color/);
  assert.match(src, /const edges = new THREE\.LineSegments\([\s\S]{0,300}new THREE\.EdgesGeometry\(geometry\)/);
  // 旧数据没有 obb 也能按 AABB 画：长边当长、短边当厚。
  assert.match(src, /function railingFrame\(shape\)/);
  assert.match(src, /if \(shape\.obb\) return \{ center: shape\.obb\.center/);
});

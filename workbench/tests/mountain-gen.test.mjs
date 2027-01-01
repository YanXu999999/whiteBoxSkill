// 山体生成器（mountain-gen.js）纯函数测试：确定性 / 五类地貌 / 对齐 v8 / 溢出圈 / 岩石 / 峡谷 / 拒绝 / 网格合法性 / 高度。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  generateMountain, standableGroups, crownSurface, collisionSurfaces, normalizeCuts, cutSurface,
} from '../src/shared/mountain-gen.js';

// ---------- 只读部件库（model-library/mountain） ----------
const LIB = new URL('../../model-library/mountain/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('catalog.json', LIB), 'utf8'));
const PARTS = {};
for (const e of catalog.entries) {
  const m = JSON.parse(readFileSync(new URL(e.files.mesh, LIB), 'utf8'));
  PARTS[e.id] = { family: e.family, height: e.height, base: e.base, v: m.v, t: m.t };
}
const H_OF = (id) => PARTS[id].height[1] - PARTS[id].height[0];

const REF = [[-13, -6], [-8, -9], [2, -8.5], [11, -7], [13.5, 1], [9, 7.5], [-2, 9], [-11, 6]];
const SMALL = [[-7, -4], [-2, -5], [6, -4], [7, 2], [3, 5], [-5, 4]];
const SLIVER = [[-20, -3], [20, -4], [21, 3], [-19, 4]];
const CASE = (over = {}) => ({
  polygon: REF, baseZ: 0, height: 12, landform: 'peak', canyonGap: null,
  rocks: { count: 2, size: 1 }, seed: 0, ...over,
});

// ---------- 测试侧独立实现：平面几何 ----------
const D2R = Math.PI / 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const L2 = vx * vx + vy * vy;
  const t = clamp(L2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / L2 : 0, 0, 1);
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}
function outsideDist(x, y, poly) {
  if (inPoly(x, y, poly)) return 0;
  let m = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    m = Math.min(m, segDist(x, y, poly[j][0], poly[j][1], poly[i][0], poly[i][1]));
  }
  return m;
}
function hull(points) {
  const pts = points.map((q) => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const uniq = [];
  for (const q of pts) {
    const l = uniq[uniq.length - 1];
    if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 1e-12) uniq.push(q);
  }
  if (uniq.length <= 2) return uniq;
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  for (const q of uniq) {
    while (lo.length >= 2 && turn(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const up = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    while (up.length >= 2 && turn(up[up.length - 2], up[up.length - 1], uniq[i]) <= 0) up.pop();
    up.push(uniq[i]);
  }
  lo.pop();
  up.pop();
  return lo.concat(up);
}

// 底面凸包：mesh.json 里 z ≤ 0.02 × 部件高度 的顶点 XY 凸包（局部坐标）
const HULL_CACHE = {};
function baseHull(id) {
  if (!HULL_CACHE[id]) {
    const p = PARTS[id];
    const H = p.height[1] - p.height[0];
    const band = p.height[0] + 0.02 * H;
    HULL_CACHE[id] = hull(p.v.filter((q) => q[2] <= band + 1e-9).map((q) => [q[0], q[1]]));
  }
  return HULL_CACHE[id];
}
function localToWorld(item, lx, ly) {
  const r = item.rotZ * D2R, co = Math.cos(r), si = Math.sin(r);
  const X = lx * item.sx, Y = ly * item.sy;
  return [item.x + X * co - Y * si, item.y + X * si + Y * co];
}
function hullWorld(item) {
  return baseHull(item.id).map((q) => localToWorld(item, q[0], q[1]));
}
// 两个凸多边形是否相交（分离轴；相切也算相交）
function hullsOverlap(A, B) {
  for (let pass = 0; pass < 2; pass++) {
    const poly = pass === 0 ? A : B;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const nx = a[1] - b[1], ny = b[0] - a[0];
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const p of A) { const s = p[0] * nx + p[1] * ny; if (s < minA) minA = s; if (s > maxA) maxA = s; }
      for (const p of B) { const s = p[0] * nx + p[1] * ny; if (s < minB) minB = s; if (s > maxB) maxB = s; }
      if (maxA < minB - 1e-12 || maxB < minA - 1e-12) return false;
    }
  }
  return true;
}
// 两个凸多边形的净距：相交返回 0，否则取最近的顶点-边距离
function hullClearance(A, B) {
  if (hullsOverlap(A, B)) return 0;
  let m = Infinity;
  for (const p of A) {
    for (let j = 0; j < B.length; j++) {
      m = Math.min(m, segDist(p[0], p[1], B[j][0], B[j][1], B[(j + 1) % B.length][0], B[(j + 1) % B.length][1]));
    }
  }
  for (const p of B) {
    for (let j = 0; j < A.length; j++) {
      m = Math.min(m, segDist(p[0], p[1], A[j][0], A[j][1], A[(j + 1) % A.length][0], A[(j + 1) % A.length][1]));
    }
  }
  return m;
}
// 一次生成里各类部件底面凸包的最小净距（世界坐标）
function clearanceReport(res) {
  const blocks = res.blocks.map((b) => hullWorld(b));
  const rocks = res.rocks.filter((q) => q.id.startsWith('mountain.rock.')).map((q) => hullWorld(q));
  const scree = res.rocks.filter((q) => q.id.startsWith('mountain.scree.')).map((q) => hullWorld(q));
  const min = { rockBlock: Infinity, rockRock: Infinity, screeBlock: Infinity, screeRock: Infinity, screeScree: Infinity };
  for (const r of rocks) {
    for (const b of blocks) min.rockBlock = Math.min(min.rockBlock, hullClearance(r, b));
    for (const o of rocks) if (o !== r) min.rockRock = Math.min(min.rockRock, hullClearance(r, o));
  }
  for (const q of scree) {
    for (const b of blocks) min.screeBlock = Math.min(min.screeBlock, hullClearance(q, b));
    for (const r of rocks) min.screeRock = Math.min(min.screeRock, hullClearance(q, r));
    for (const o of scree) if (o !== q) min.screeScree = Math.min(min.screeScree, hullClearance(q, o));
  }
  return { min, blocks, rocks, scree };
}
// 区域框架（与规格同口径：最小外接矩形，收益 < 4% 退回轴对齐包围盒）
function frameOf(poly) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const q of poly) {
    minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]);
    minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]);
  }
  const w = maxX - minX, h = maxY - minY;
  const bb = { c: [(minX + maxX) / 2, (minY + maxY) / 2], u: [1, 0], v: [0, 1], a: w / 2, b: h / 2, area: w * h };
  let best = null;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length];
    let dx = B[0] - A[0], dy = B[1] - A[1];
    const L = Math.hypot(dx, dy);
    if (L < 1e-12) continue;
    dx /= L; dy /= L;
    const u = [dx, dy], v = [-dy, dx];
    let mnU = Infinity, mxU = -Infinity, mnV = Infinity, mxV = -Infinity;
    for (const q of poly) {
      const pu = q[0] * u[0] + q[1] * u[1], pv = q[0] * v[0] + q[1] * v[1];
      mnU = Math.min(mnU, pu); mxU = Math.max(mxU, pu); mnV = Math.min(mnV, pv); mxV = Math.max(mxV, pv);
    }
    const area = (mxU - mnU) * (mxV - mnV);
    if (!best || area < best.area - 1e-9) best = { area, u, v, mnU, mxU, mnV, mxV };
  }
  let u = best.v && (best.mxV - best.mnV) > (best.mxU - best.mnU) ? best.v : best.u;
  if (u[0] < 0 || (Math.abs(u[0]) < 1e-12 && u[1] < 0)) u = [-u[0], -u[1]];
  const v = [-u[1], u[0]];
  let mnU = Infinity, mxU = -Infinity, mnV = Infinity, mxV = -Infinity;
  for (const q of poly) {
    const pu = q[0] * u[0] + q[1] * u[1], pv = q[0] * v[0] + q[1] * v[1];
    mnU = Math.min(mnU, pu); mxU = Math.max(mxU, pu); mnV = Math.min(mnV, pv); mxV = Math.max(mxV, pv);
  }
  const cu = (mnU + mxU) / 2, cv = (mnV + mxV) / 2;
  const mr = {
    c: [cu * u[0] + cv * v[0], cu * u[1] + cv * v[1]], u, v,
    a: (mxU - mnU) / 2, b: (mxV - mnV) / 2, area: (mxU - mnU) * (mxV - mnV),
  };
  return mr.area < bb.area * 0.96 ? mr : bb;
}
const overflowMOf = (poly) => clamp(0.12 * 2 * frameOf(poly).b, 1.0, 2.5);

// 每个部件在 mesh 里的顶点 / 三角区间（mesh 是各部件按序拼接）
function slicesOf(res) {
  const out = [];
  let vs = 0, ts = 0;
  for (const it of res.blocks.concat(res.rocks)) {
    const p = PARTS[it.id];
    out.push({ item: it, v0: vs, v1: vs + p.v.length, t0: ts, t1: ts + p.t.length, isBlock: res.blocks.includes(it) });
    vs += p.v.length;
    ts += p.t.length;
  }
  return out;
}

// ---------- 确定性 ----------

test('确定性：同 input + parts 两次调用，mesh 逐字节相同', () => {
  const a = generateMountain(CASE(), PARTS);
  const b = generateMountain(CASE(), PARTS);
  assert.equal(JSON.stringify(a.mesh), JSON.stringify(b.mesh));
  assert.deepEqual(a.blocks, b.blocks);
  assert.deepEqual(a.rocks, b.rocks);
  assert.deepEqual(a.aabb, b.aabb);
  assert.deepEqual(a.problems, b.problems);
  assert.equal(a.stats.verts, a.mesh.v.length);
  assert.equal(a.stats.tris, a.mesh.t.length);
});

test('换一批（seed+1）：mesh 不同，但块数与各槽位目标高度不变', () => {
  const a = generateMountain(CASE(), PARTS);
  const b = generateMountain(CASE({ seed: 1 }), PARTS);
  assert.notEqual(JSON.stringify(a.mesh), JSON.stringify(b.mesh));
  assert.equal(a.blocks.length, 6);
  assert.equal(b.blocks.length, 6);
  for (let i = 0; i < a.blocks.length; i++) {
    const ha = H_OF(a.blocks[i].id) * a.blocks[i].sz;
    const hb = H_OF(b.blocks[i].id) * b.blocks[i].sz;
    assert.ok(Math.abs(ha - hb) < 1e-9, '槽位 ' + (i + 1) + ' 目标高度变了：' + ha + ' vs ' + hb);
  }
  // 区域覆盖（山体块顶点的凸包面积）只随 ±12°/±0.03 抖动小幅变化，换种子不改变覆盖量级
  const area = (poly) => {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const q = poly[i], w = poly[(i + 1) % poly.length];
      s += q[0] * w[1] - w[0] * q[1];
    }
    return Math.abs(s) / 2;
  };
  const blockArea = (res) => {
    let n = 0;
    for (const blk of res.blocks) n += PARTS[blk.id].v.length;
    return area(hull(res.mesh.v.slice(0, n).map((q) => [q[0], q[1]])));
  };
  const ca = blockArea(a), cb = blockArea(b);
  assert.ok(ca > 0 && Math.abs(ca - cb) / ca < 0.05, '山体块覆盖面积变了：' + ca.toFixed(2) + ' vs ' + cb.toFixed(2));
});

// ---------- 五类地貌块数 ----------

test('五类地貌块数：peak 6 / ridge 5 / mesa 4 / cliff 3 / canyon 4', () => {
  for (const [landform, n] of [['peak', 6], ['ridge', 5], ['mesa', 4], ['cliff', 3], ['canyon', 4]]) {
    const r = generateMountain(CASE({ landform }), PARTS);
    assert.equal(r.blocks.length, n, landform);
    assert.equal(r.stats.blocks, n, landform);
  }
});

// ---------- 对齐 v8 ----------

test('对齐 v8：REF + peak + height 12 + seed 0 + rocks 2/1 → 六个 id 依次与 v8 参考位置偏差 ≤ 0.6 m', () => {
  const r = generateMountain(CASE(), PARTS);
  assert.deepEqual(
    r.blocks.map((q) => q.id),
    ['mountain.peak.a', 'mountain.peak.b', 'mountain.peak.c', 'mountain.peak.d', 'mountain.skew.b', 'mountain.wedge.b'],
  );
  const ref = [[0.5, 0.3], [-7.0, -2.0], [7.2, -3.0], [-3.4, 5.0], [4.2, 4.8], [-1.0, -4.6]];
  const devs = [];
  for (let i = 0; i < ref.length; i++) {
    const d = Math.hypot(r.blocks[i].x - ref[i][0], r.blocks[i].y - ref[i][1]);
    devs.push(d);
    assert.ok(d <= 0.6, '第 ' + (i + 1) + ' 块 ' + r.blocks[i].id + ' 偏差 ' + d.toFixed(3) + ' m > 0.6');
  }
  assert.deepEqual(r.problems, []);
});

// ---------- 溢出圈 ----------

test('溢出圈：所有山体块底面凸包逐点都在区域内或距边界 ≤ M（M = clamp(0.12 × 短边, 1.0, 2.5)）', () => {
  const inputs = [
    CASE(),
    CASE({ polygon: SMALL, height: 8 }),
    CASE({ landform: 'ridge' }),
    CASE({ landform: 'mesa' }),
    CASE({ landform: 'cliff' }),
    CASE({ landform: 'canyon', canyonGap: 0.2 }),
    CASE({ landform: 'canyon', canyonGap: 0.35 }),
    CASE({ landform: 'canyon', canyonGap: 0.5 }),
    CASE({ polygon: SLIVER, height: 9, landform: 'ridge' }),
    CASE({ seed: 3 }),
  ];
  for (const inp of inputs) {
    const r = generateMountain(inp, PARTS);
    const M = overflowMOf(inp.polygon);
    for (const blk of r.blocks) {
      for (const q of hullWorld(blk)) {
        const d = outsideDist(q[0], q[1], inp.polygon);
        assert.ok(d <= M + 1e-6, inp.landform + ' ' + blk.id + ' 越界 ' + d.toFixed(3) + ' > ' + M.toFixed(2));
      }
    }
  }
});

// ---------- 岩石与碎石 ----------

test('岩石数量档 0/1/2/3 → 0/3/6/10 块，碎石数 = round(岩石数 × 1.33)', () => {
  for (const [count, nr, ns] of [[0, 0, 0], [1, 3, 4], [2, 6, 8], [3, 10, 13]]) {
    const r = generateMountain(CASE({ rocks: { count, size: 1 } }), PARTS);
    const rockList = r.rocks.filter((q) => q.id.startsWith('mountain.rock.'));
    const screeList = r.rocks.filter((q) => q.id.startsWith('mountain.scree.'));
    assert.equal(rockList.length, nr, 'count=' + count);
    assert.equal(screeList.length, ns, 'count=' + count);
    assert.equal(r.stats.rocks, nr);
    assert.equal(r.stats.scree, ns);
  }
});

test('岩石大小档：0 = 全 rock.s；1 = 第一块 rock.l + 其余 rock.m；2 = 全 rock.l；碎石 a/b 交替', () => {
  // REF + 山峰 + 数量档 2（计划 6 块）：三个大小档都能放满，id 只由大小档决定
  const rocksOf = (size) => generateMountain(CASE({ rocks: { count: 2, size } }), PARTS)
    .rocks.filter((q) => q.id.startsWith('mountain.rock.')).map((q) => q.id);
  const s0 = rocksOf(0);
  assert.ok(s0.length === 6 && s0.every((id) => id === 'mountain.rock.s'));
  const s1 = rocksOf(1);
  assert.equal(s1.length, 6);
  assert.equal(s1[0], 'mountain.rock.l');
  assert.ok(s1.slice(1).every((id) => id === 'mountain.rock.m'));
  const s2 = rocksOf(2);
  assert.ok(s2.length === 6 && s2.every((id) => id === 'mountain.rock.l'));

  const screeOf = (count) => generateMountain(CASE({ rocks: { count, size: 1 } }), PARTS)
    .rocks.filter((q) => q.id.startsWith('mountain.scree.')).map((q) => q.id);
  assert.deepEqual(screeOf(1), ['mountain.scree.a', 'mountain.scree.b', 'mountain.scree.a', 'mountain.scree.b']);
  for (const list of [screeOf(2), screeOf(3)]) {
    for (let i = 0; i < list.length; i++) {
      assert.equal(list[i], i % 2 === 0 ? 'mountain.scree.a' : 'mountain.scree.b');
    }
  }
});

test('净距硬约束：岩石↔山体块 / 岩石↔岩石 ≥ 0.30 m，碎石↔山体块 / 岩石 / 碎石 ≥ 0.12 m；整块在区域内', () => {
  const inputs = [
    CASE({ rocks: { count: 2, size: 1 } }),
    CASE({ rocks: { count: 1, size: 0 } }),
    CASE({ rocks: { count: 2, size: 2 } }),
    CASE({ rocks: { count: 3, size: 1 } }),
    CASE({ landform: 'ridge', rocks: { count: 2, size: 1 } }),
    CASE({ landform: 'mesa', rocks: { count: 1, size: 1 } }),
    CASE({ landform: 'cliff', rocks: { count: 2, size: 1 } }),
    CASE({ landform: 'canyon', canyonGap: 0.2, rocks: { count: 1, size: 1 } }),
    CASE({ landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 1 } }),
    CASE({ landform: 'canyon', canyonGap: 0.5, rocks: { count: 1, size: 1 } }),
    CASE({ landform: 'ridge', seed: 1, rocks: { count: 2, size: 1 } }),
    CASE({ polygon: SMALL, height: 8, rocks: { count: 2, size: 1 } }),
  ];
  for (const inp of inputs) {
    const r = generateMountain(inp, PARTS);
    assert.ok(r.rocks.length > 0, '这些用例都该放下岩石 / 碎石');
    const rep = clearanceReport(r);
    const tag = inp.landform + ' gap=' + inp.canyonGap + ' seed=' + inp.seed;
    assert.ok(rep.min.rockBlock >= 0.30 - 1e-9, tag + ' 岩石↔山体块净距 ' + rep.min.rockBlock.toFixed(4));
    assert.ok(rep.min.rockRock >= 0.30 - 1e-9, tag + ' 岩石↔岩石净距 ' + rep.min.rockRock.toFixed(4));
    assert.ok(rep.min.screeBlock >= 0.12 - 1e-9, tag + ' 碎石↔山体块净距 ' + rep.min.screeBlock.toFixed(4));
    assert.ok(rep.min.screeRock >= 0.12 - 1e-9, tag + ' 碎石↔岩石净距 ' + rep.min.screeRock.toFixed(4));
    assert.ok(rep.min.screeScree >= 0.12 - 1e-9, tag + ' 碎石↔碎石净距 ' + rep.min.screeScree.toFixed(4));
    for (const q of r.rocks) {
      for (const q2 of hullWorld(q)) assert.ok(inPoly(q2[0], q2[1], inp.polygon), tag + ' ' + q.id + ' 底面凸包出界');
      assert.equal(q.sx, 1);
      assert.equal(q.sy, 1);
      assert.equal(q.sz, 1);
    }
  }
});

test('密度扫描：5 地貌 × 数量档 1/2/3 × 大小档 0/1/2（seed 0）全部满足净距且岩石 / 碎石不出界', () => {
  let checked = 0;
  let placedRocks = 0;
  let placedScree = 0;
  for (const landform of ['peak', 'ridge', 'mesa', 'cliff', 'canyon']) {
    for (const count of [1, 2, 3]) {
      for (const size of [0, 1, 2]) {
        const r = generateMountain(CASE({ landform, rocks: { count, size } }), PARTS);
        const rep = clearanceReport(r);
        const tag = landform + ' 数量' + count + ' 大小' + size;
        assert.ok(rep.min.rockBlock >= 0.30 - 1e-9, tag + ' 岩石↔山体块 ' + rep.min.rockBlock.toFixed(4));
        assert.ok(rep.min.rockRock >= 0.30 - 1e-9, tag + ' 岩石↔岩石 ' + rep.min.rockRock.toFixed(4));
        assert.ok(rep.min.screeBlock >= 0.12 - 1e-9, tag + ' 碎石↔山体块 ' + rep.min.screeBlock.toFixed(4));
        assert.ok(rep.min.screeRock >= 0.12 - 1e-9, tag + ' 碎石↔岩石 ' + rep.min.screeRock.toFixed(4));
        assert.ok(rep.min.screeScree >= 0.12 - 1e-9, tag + ' 碎石↔碎石 ' + rep.min.screeScree.toFixed(4));
        for (const q of r.rocks) {
          for (const q2 of hullWorld(q)) assert.ok(inPoly(q2[0], q2[1], REF), tag + ' ' + q.id + ' 底面凸包出界');
        }
        placedRocks += r.stats.rocks;
        placedScree += r.stats.scree;
        checked++;
      }
    }
  }
  assert.equal(checked, 45);
  // 45 例计划数：岩石 5 地貌 × 3 大小 × (3+6+10) = 285；碎石 5 地貌 × 3 大小 × (4+8+13) = 375
  const plannedRocks = 5 * 3 * (3 + 6 + 10);
  const plannedScree = 5 * 3 * (4 + 8 + 13);
  assert.ok(placedRocks / plannedRocks >= 0.85, '岩石放满率 ' + placedRocks + '/' + plannedRocks);
  assert.ok(placedScree / plannedScree >= 0.85, '碎石放满率 ' + placedScree + '/' + plannedScree);
});

test('放满率：5 个默认用例 100% 放满（REF 区域）', () => {
  const defaults = [
    ['山峰 2/1', CASE({ rocks: { count: 2, size: 1 } }), 6, 8],
    ['长岭 2/1', CASE({ landform: 'ridge', rocks: { count: 2, size: 1 } }), 6, 8],
    ['悬崖 2/1', CASE({ landform: 'cliff', rocks: { count: 2, size: 1 } }), 6, 8],
    ['台地 1/1', CASE({ landform: 'mesa', rocks: { count: 1, size: 1 } }), 3, 4],
    ['峡谷 0.35 1/1', CASE({ landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 1 } }), 3, 4],
  ];
  for (const [name, inp, nr, ns] of defaults) {
    const r = generateMountain(inp, PARTS);
    assert.equal(r.stats.rocks, nr, name + ' 岩石数');
    assert.equal(r.stats.scree, ns, name + ' 碎石数');
    assert.deepEqual(r.problems, [], name + ' 不该有 problems');
  }
});

// ---------- 峡谷 ----------

test('峡谷：两侧各 2 块、sy = 壁厚 / (2 × 底面凸包局部 Y 半宽)、谷底带内没有任何山体块顶点', () => {
  for (const gapF of [0.2, 0.35, 0.5]) {
    const inp = CASE({ landform: 'canyon', canyonGap: gapF, rocks: { count: 1, size: 1 } });
    const r = generateMountain(inp, PARTS);
    assert.deepEqual(r.problems, [], 'gap ' + gapF);
    assert.equal(r.blocks.length, 4);
    // REF 的框架是轴对齐包围盒：c = (0.25, 0)、u = +X、v = +Y、b = 9
    const shortSide = 18;
    const gap = gapF * shortSide;
    const wall = (shortSide - gap) / 2;
    const up = r.blocks.filter((q) => q.y > 0);
    const down = r.blocks.filter((q) => q.y < 0);
    assert.equal(up.length, 2, 'gap ' + gapF + ' 上侧块数');
    assert.equal(down.length, 2, 'gap ' + gapF + ' 下侧块数');
    for (const blk of r.blocks) {
      const hw = baseHull(blk.id);
      const ys = hw.map((q) => q[1]);
      const yHalf = (Math.max(...ys) - Math.min(...ys)) / 2;
      assert.ok(Math.abs(blk.sy - wall / (2 * yHalf)) < 1e-9, blk.id + ' sy=' + blk.sy + ' 应为 ' + wall / (2 * yHalf));
      // 谷底带里不能有山体块顶点（v 轴 = +Y，中心 y = 0）
      const sl = slicesOf(r).find((s) => s.item === blk);
      for (let i = sl.v0; i < sl.v1; i++) {
        assert.ok(Math.abs(r.mesh.v[i][1]) >= gap / 2 - 1e-6, 'gap ' + gapF + ' 谷底带被 ' + blk.id + ' 占用：|y|=' + Math.abs(r.mesh.v[i][1]).toFixed(3));
      }
    }
    // 谷底带内没有山体块底面凸包点
    for (const blk of r.blocks) {
      for (const q of hullWorld(blk)) {
        assert.ok(Math.abs(q[1]) >= gap / 2 - 1e-6, 'gap ' + gapF + ' 谷壁凸包进了谷底带');
      }
    }
  }
});

test('峡谷：岩石与碎石底面凸包都在可通行带外（|v| ≥ PASS_STRIP/2）、与谷壁净距 ≥ 0.10 m、整块在区域内', () => {
  for (const gapF of [0.2, 0.35, 0.5]) {
    const inp = CASE({ landform: 'canyon', canyonGap: gapF, rocks: { count: 1, size: 1 } });
    const r = generateMountain(inp, PARTS);
    const gap = gapF * 18; // REF 框架短边 18 m
    const passHalf = Math.max(1.2, Math.min(2.4, 0.45 * gap)) / 2; // PASS_STRIP = clamp(0.45 × 谷宽, 1.2, 2.4)
    assert.ok(r.rocks.length > 0, 'gap ' + gapF + ' 该放下岩石 / 碎石');
    const rep = clearanceReport(r);
    for (const q of r.rocks) {
      // REF 的框架是轴对齐包围盒：c = (0.25, 0)、v 轴 = +Y、中心 y = 0 → |v| = |y|
      for (const q2 of hullWorld(q)) {
        assert.ok(Math.abs(q2[1]) >= passHalf - 1e-9, 'gap ' + gapF + ' ' + q.id + ' 伸进可通行带：|v|=' + Math.abs(q2[1]).toFixed(3) + ' < ' + passHalf.toFixed(3));
        assert.ok(inPoly(q2[0], q2[1], inp.polygon), 'gap ' + gapF + ' ' + q.id + ' 底面凸包出界');
      }
    }
    assert.ok(rep.min.rockBlock >= 0.10 - 1e-9, 'gap ' + gapF + ' 岩石↔谷壁净距 ' + rep.min.rockBlock.toFixed(4));
    assert.ok(rep.min.screeBlock >= 0.10 - 1e-9, 'gap ' + gapF + ' 碎石↔谷壁净距 ' + rep.min.screeBlock.toFixed(4));
    // 谷底可通行带内也没有任何山体块（下半段已单独断言）
  }
});

test('峡谷降档：岩石只降不升（l → m → s），侧带放不下就丢弃并写中文 problems', () => {
  const order = ['mountain.rock.l', 'mountain.rock.m', 'mountain.rock.s'];
  // 小区域（短边 10 m）峡谷 0.5：侧带 1.5 m 宽，岩石按 l → m → s 降档后仍能放下
  const small = generateMountain(CASE({ polygon: SMALL, height: 8, landform: 'canyon', canyonGap: 0.5, rocks: { count: 2, size: 1 } }), PARTS);
  const rocks = small.rocks.filter((q) => q.id.startsWith('mountain.rock.'));
  assert.ok(rocks.length > 0);
  rocks.forEach((q, k) => {
    const want = k === 0 ? 'mountain.rock.l' : 'mountain.rock.m';
    assert.ok(order.indexOf(q.id) >= order.indexOf(want), '第 ' + (k + 1) + ' 块岩石不该比 ' + want + ' 更大：' + q.id);
  });
  // 极小区域（20 m²、短边 4 m）＋峡谷：可通行带比谷还宽，岩石 / 碎石放不下 → 丢弃 + 中文说明
  const tiny = generateMountain(CASE({ polygon: [[0, 0], [5, 0], [5, 4], [0, 4]], landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 1 } }), PARTS);
  assert.equal(tiny.stats.rocks, 0);
  assert.ok(tiny.problems.some((s) => /峡谷过窄，岩石只放下 0\/3 块/.test(s)), '缺中文说明：' + tiny.problems.join(' ; '));
  assert.ok(tiny.problems.every((s) => /[\u4e00-\u9fa5]/.test(s)), 'problems 必须是中文');
  // 非峡谷放不下时也写中文短句
  const dense = generateMountain(CASE({ rocks: { count: 3, size: 2 } }), PARTS);
  assert.ok(dense.problems.some((s) => /岩石只放下 \d+\/10 块/.test(s)), '缺中文说明：' + dense.problems.join(' ; '));
});

// ---------- 拒绝 ----------

test('拒绝：点数 < 3 / 自交 / 面积 < 16 m² / 短边 < 4 m → mesh 为空且 problems 非空', () => {
  const bad = [
    ['点数不足', CASE({ polygon: [[0, 0], [10, 0]] })],
    ['8 字形自交', CASE({ polygon: [[0, 0], [10, 10], [10, 0], [0, 10]] })],
    ['面积 9 m²', CASE({ polygon: [[0, 0], [3, 0], [3, 3], [0, 3]] })],
    ['短边 2 m', CASE({ polygon: [[0, 0], [30, 0], [30, 2], [0, 2]] })],
  ];
  for (const [name, inp] of bad) {
    const r = generateMountain(inp, PARTS);
    assert.equal(r.mesh.v.length, 0, name + '：mesh.v 应为空');
    assert.equal(r.mesh.t.length, 0, name + '：mesh.t 应为空');
    assert.equal(r.blocks.length, 0, name + '：blocks 应为空');
    assert.equal(r.rocks.length, 0, name + '：rocks 应为空');
    assert.ok(r.problems.length > 0, name + '：problems 应非空');
    assert.deepEqual(r.plan, []);
    assert.deepEqual(r.stats, { blocks: 0, rocks: 0, scree: 0, verts: 0, tris: 0, collisionVerts: 0, collisionTris: 0, cuts: 0 });
    assert.deepEqual(r.collision, { v: [], t: [] });
  }
});

test('高度夹到 3–30 m 并记一条 problems', () => {
  const hi = generateMountain(CASE({ height: 50 }), PARTS);
  assert.equal(hi.problems.filter((s) => /高度超过/.test(s)).length, 1);
  assert.ok(Math.abs(hi.top - 30) < 1e-6, 'top=' + hi.top);
  // 下限：高度夹到 3 m 后记 problems；个别槽位 sz 触到 2.2 上限，所以只查夹取记录与拉伸上限
  const lo = generateMountain(CASE({ height: 1 }), PARTS);
  assert.equal(lo.problems.filter((s) => /高度低于/.test(s)).length, 1);
  assert.ok(lo.blocks.every((q) => q.sz <= 2.2 + 1e-9 && q.sz >= 0.6 - 1e-9));
  assert.equal(lo.blocks.length, 6);
});

// ---------- 山体块落位回归 / 模块纯净 ----------

test('山体块落位回归：REF + 山峰 + 高 12 + seed 0 的 6 块与峡谷 0.35 的 4 块逐位不变', () => {
  const peak = generateMountain(CASE(), PARTS).blocks;
  assert.deepEqual(peak, [
    { id: 'mountain.peak.a', x: 0.10318714783196337, y: 0.15026689482182268, rotZ: 14.394301008433104, sx: 1, sy: 1, sz: 1 },
    { id: 'mountain.peak.b', x: -7.026374380769767, y: -1.975473495330848, rotZ: 91.50885155051947, sx: 1, sy: 1, sz: 0.9995999999999998 },
    { id: 'mountain.peak.c', x: 7.318068376973736, y: -3.0234561051780355, rotZ: -157.23396677337587, sx: 1, sy: 1, sz: 1.0005000000000002 },
    { id: 'mountain.peak.d', x: -3.602100263602566, y: 4.783239915188961, rotZ: -58.05074477568269, sx: 1, sy: 1, sz: 1.0006153846153847 },
    { id: 'mountain.skew.b', x: 4.1268469595276285, y: 4.91865959389396, rotZ: 69.68234290368855, sx: 1, sy: 1, sz: 1.0003593244699964 },
    { id: 'mountain.wedge.b', x: -0.756317484670924, y: -4.531756615087017, rotZ: -86.1622386239469, sx: 1, sy: 1, sz: 1.0008 },
  ]);
  const canyon = generateMountain(CASE({ landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 1 } }), PARTS).blocks;
  assert.deepEqual(canyon, [
    { id: 'mountain.cliff.d', x: -4.685813779095653, y: 6.203934138130998, rotZ: 0, sx: 1, sy: 1.171007066076826, sz: 1 },
    { id: 'mountain.cliff.a', x: 6.280026261821017, y: 6.069480087367775, rotZ: 0, sx: 1, sy: 1.2391704971509667, sz: 1.0003636363636366 },
    { id: 'mountain.cliff.d', x: 4.474625619230233, y: -6.351008359126417, rotZ: 180, sx: 1, sy: 1.171007066076826, sz: 1 },
    { id: 'mountain.cliff.a', x: -6.407925149368076, y: -6.2052315599815495, rotZ: 180, sx: 1, sy: 1.2391704971509667, sz: 1.0003636363636366 },
  ]);
});

test('模块纯净：没有 Math.random / Date / performance / import / require，PRNG 是自带的 mulberry32', () => {
  // 碰撞代理 + 剔除几何已合并进 mountain-gen.js（同一文件、零 import）；旧的两个占位模块已退役、不再纳入本判据
  for (const rel of ['../src/shared/mountain-gen.js']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /Math\.random\s*\(/, rel);
    assert.doesNotMatch(src, /\bnew\s+Date\b|Date\.now\s*\(/, rel);
    assert.doesNotMatch(src, /performance\.now\s*\(/, rel);
    assert.doesNotMatch(src, /^\s*import\s/m, rel);
    assert.doesNotMatch(src, /\brequire\s*\(/, rel);
  }
  const src = readFileSync(new URL('../src/shared/mountain-gen.js', import.meta.url), 'utf8');
  assert.match(src, /function mulberry32\(seed\)/);
  // 第二阶段新增：碰撞代理与剔除几何的具名导出都在 mountain-gen.js 里
  for (const name of ['export function standableGroups', 'export function crownSurface', 'export function collisionSurfaces', 'export function normalizeCuts', 'export function cutSurface', 'export function cutSurfaces']) {
    assert.ok(src.includes(name), '缺导出：' + name);
  }
});

// ---------- 网格合法性 ----------

test('网格合法性：t 不越界、整体水密（每条边恰被 2 个三角共享）、顶点/三角数 = 各部件之和、aabb 等于实际极值', () => {
  const inputs = [
    CASE(),
    CASE({ landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 1 } }),
    CASE({ polygon: SLIVER, height: 9, landform: 'ridge' }),
    CASE({ polygon: SMALL, height: 8 }),
  ];
  for (const inp of inputs) {
    const r = generateMountain(inp, PARTS);
    const items = r.blocks.concat(r.rocks);
    let vSum = 0, tSum = 0;
    for (const it of items) {
      vSum += PARTS[it.id].v.length;
      tSum += PARTS[it.id].t.length;
    }
    assert.equal(r.mesh.v.length, vSum);
    assert.equal(r.mesh.t.length, tSum);
    assert.equal(r.stats.verts, vSum);
    assert.equal(r.stats.tris, tSum);

    // t 索引不越界，且索引齐整
    for (const tri of r.mesh.t) {
      assert.equal(tri.length, 3);
      for (const k of tri) assert.ok(Number.isInteger(k) && k >= 0 && k < r.mesh.v.length);
    }

    // 水密：拼接网格不合并顶点，所以整体水密 ⇔ 每个部件水密
    const edges = new Map();
    for (const [a, b, c] of r.mesh.t) {
      for (const [u, w] of [[a, b], [b, c], [c, a]]) {
        const key = u < w ? u + ':' + w : w + ':' + u;
        edges.set(key, (edges.get(key) || 0) + 1);
      }
    }
    for (const [key, n] of edges) assert.equal(n, 2, '边 ' + key + ' 被 ' + n + ' 个三角共享');

    // aabb 顺序 [minX,maxX,minY,maxY,minZ,maxZ] 且等于实际极值
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const q of r.mesh.v) {
      minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]);
      minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]);
      minZ = Math.min(minZ, q[2]); maxZ = Math.max(maxZ, q[2]);
    }
    assert.deepEqual(r.aabb, [minX, maxX, minY, maxY, minZ, maxZ]);
    assert.ok(Math.abs(r.top - maxZ) < 1e-12);

    // 变换：先缩放、再绕 Z 转、再平移 (x, y, baseZ)
    const blk = r.blocks[0];
    const src = PARTS[blk.id];
    const sl = slicesOf(r)[0];
    const c = Math.cos(blk.rotZ * D2R), s = Math.sin(blk.rotZ * D2R);
    for (let i = 0; i < src.v.length; i += Math.max(1, Math.floor(src.v.length / 5))) {
      const q = src.v[i];
      const X = q[0] * blk.sx, Y = q[1] * blk.sy;
      const want = [blk.x + X * c - Y * s, blk.y + X * s + Y * c, inp.baseZ + q[2] * blk.sz];
      const got = r.mesh.v[sl.v0 + i];
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k] - want[k]) < 1e-9, '顶点变换不符');
    }
  }
});

test('plan：全部顶点 XY 凸包、逆时针、起点为字典序最小点', () => {
  const r = generateMountain(CASE(), PARTS);
  const pts = r.mesh.v.map((q) => [q[0], q[1]]);
  assert.ok(r.plan.length >= 3);
  // 起点字典序最小
  let minP = pts[0];
  for (const q of pts) {
    if (q[0] < minP[0] - 1e-12 || (Math.abs(q[0] - minP[0]) <= 1e-12 && q[1] < minP[1])) minP = q;
  }
  assert.ok(Math.abs(r.plan[0][0] - minP[0]) < 1e-9 && Math.abs(r.plan[0][1] - minP[1]) < 1e-9);
  // 逆时针（有向面积 > 0）且凸（每个转角都左转）
  let s = 0;
  for (let i = 0; i < r.plan.length; i++) {
    const a = r.plan[i], b = r.plan[(i + 1) % r.plan.length], c = r.plan[(i + 2) % r.plan.length];
    s += a[0] * b[1] - b[0] * a[1];
    const turn = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    assert.ok(turn >= -1e-9, 'plan 非凸（第 ' + i + ' 点右转）');
  }
  assert.ok(s > 0, 'plan 不是逆时针');
  // 凸包包住所有顶点
  for (const q of pts) assert.ok(inPoly(q[0], q[1], r.plan) || outsideDist(q[0], q[1], r.plan) < 1e-9);
});

// ---------- 高度 ----------

test('高度：无 problems 时 top == baseZ + height（容差 1e-6）', () => {
  const inputs = [
    CASE(),
    CASE({ landform: 'ridge' }),
    CASE({ landform: 'mesa' }),
    CASE({ landform: 'cliff' }),
    CASE({ landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 1 } }),
    CASE({ landform: 'canyon', canyonGap: 0.2, rocks: { count: 1, size: 1 } }),
    CASE({ baseZ: 3.5, rocks: { count: 1, size: 1 } }),
  ];
  for (const inp of inputs) {
    const r = generateMountain(inp, PARTS);
    assert.deepEqual(r.problems, [], inp.landform + ' 不该有 problems');
    assert.ok(Math.abs(r.top - (inp.baseZ + inp.height)) <= 1e-6, inp.landform + ' top=' + r.top.toFixed(6));
    // baseZ 平移：网格最低点 = baseZ
    assert.ok(Math.abs(r.aabb[4] - inp.baseZ) < 1e-9);
  }
});


// ---------- 碰撞代理（第二阶段） ----------

const COS45 = Math.cos(45 * Math.PI / 180);
const COS55 = Math.cos(55 * Math.PI / 180);

function partWorldMesh(item) {
  const part = PARTS[item.id];
  const r = item.rotZ * D2R, co = Math.cos(r), si = Math.sin(r);
  return {
    v: part.v.map((q) => {
      const X = q[0] * item.sx, Y = q[1] * item.sy;
      return [item.x + X * co - Y * si, item.y + X * si + Y * co, q[2] * item.sz];
    }),
    t: part.t.map((q) => [q[0], q[1], q[2]]),
  };
}
function triNormalOf(v, tri) {
  const A = v[tri[0]], B = v[tri[1]], C = v[tri[2]];
  const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
  const wx = C[0] - A[0], wy = C[1] - A[1], wz = C[2] - A[2];
  const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
  const L = Math.hypot(nx, ny, nz);
  return L < 1e-12 ? null : [nx / L, ny / L, nz / L];
}
function triAreaOf(v, tri) {
  const A = v[tri[0]], B = v[tri[1]], C = v[tri[2]];
  const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
  const wx = C[0] - A[0], wy = C[1] - A[1], wz = C[2] - A[2];
  return Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
}
// 测试侧独立实现：可站面（nz ≥ cos55°）按共享边并查集连通组数
function countStandableGroups(v, t) {
  const n = t.length;
  const st = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const nn = triNormalOf(v, t[i]);
    st[i] = !!nn && nn[2] >= COS55 - 1e-9;
  }
  const par = Array.from({ length: n }, (_, i) => i);
  const find = (x) => (par[x] === x ? x : (par[x] = find(par[x])));
  const em = new Map();
  for (let i = 0; i < n; i++) {
    const tri = t[i];
    for (const [a, b] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
      const k = a < b ? a + ':' + b : b + ':' + a;
      const list = em.get(k);
      if (list) list.push(i);
      else em.set(k, [i]);
    }
  }
  for (const list of em.values()) {
    const f = list[0];
    if (!st[f]) continue;
    for (const j of list.slice(1)) if (st[j]) par[find(j)] = find(f);
  }
  const roots = new Set();
  for (let i = 0; i < n; i++) if (st[i]) roots.add(find(i));
  return roots.size;
}
// 单个闭合曲面按 1e-6 焊接后：每条边是否恰被 2 个三角共享 + 退化面数
function surfaceWatertight(v, t) {
  const weld = new Map();
  const id = [];
  for (const q of v) {
    const k = Math.round(q[0] * 1e6) + ',' + Math.round(q[1] * 1e6) + ',' + Math.round(q[2] * 1e6);
    if (!weld.has(k)) weld.set(k, weld.size);
    id.push(weld.get(k));
  }
  const ec = new Map();
  let degenerate = 0;
  for (const tri of t) {
    if (triAreaOf(v, tri) <= 1e-8) degenerate++;
    const a = id[tri[0]], b = id[tri[1]], c = id[tri[2]];
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = x < y ? x + '_' + y : y + '_' + x;
      ec.set(k, (ec.get(k) || 0) + 1);
    }
  }
  let bad = 0;
  for (const [, cnt] of ec) if (cnt !== 2) bad++;
  return { bad, degenerate, edges: ec.size };
}
function inTriXY(P, A, B, C) {
  const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const s1 = d(A, B, P), s2 = d(B, C, P), s3 = d(C, A, P);
  const neg = s1 < -1e-9 || s2 < -1e-9 || s3 < -1e-9;
  const pos = s1 > 1e-9 || s2 > 1e-9 || s3 > 1e-9;
  return !(neg && pos);
}
// 代理上「可站面（部件面里法线 ≤45° 的三角面）」的采样点是否都被顶盖底面盖住
function coverageOf(res) {
  const cv = res.collision.v, ct = res.collision.t;
  const downs = [];
  for (const tri of ct) {
    const nn = triNormalOf(cv, tri);
    if (nn && nn[2] <= -0.999) downs.push(tri);
  }
  let sampled = 0, uncovered = 0;
  for (const tri of res.mesh.t) {
    const nn = triNormalOf(res.mesh.v, tri);
    if (!nn || nn[2] < COS45 - 1e-12) continue;
    const A = res.mesh.v[tri[0]], B = res.mesh.v[tri[1]], C = res.mesh.v[tri[2]];
    const pts = [
      [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3],
      [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2],
      [(B[0] + C[0]) / 2, (B[1] + C[1]) / 2, (B[2] + C[2]) / 2],
      [(C[0] + A[0]) / 2, (C[1] + A[1]) / 2, (C[2] + A[2]) / 2],
      [0.85 * A[0] + 0.075 * (B[0] + C[0]), 0.85 * A[1] + 0.075 * (B[1] + C[1]), 0.85 * A[2] + 0.075 * (B[2] + C[2])],
      [0.85 * B[0] + 0.075 * (A[0] + C[0]), 0.85 * B[1] + 0.075 * (A[1] + C[1]), 0.85 * B[2] + 0.075 * (A[2] + C[2])],
      [0.85 * C[0] + 0.075 * (A[0] + B[0]), 0.85 * C[1] + 0.075 * (A[1] + B[1]), 0.85 * C[2] + 0.075 * (A[2] + B[2])],
    ];
    for (const P of pts) {
      sampled++;
      let ok = false;
      for (const dt of downs) {
        const X = cv[dt[0]];
        if (X[2] < P[2] - 1e-6) continue;
        if (inTriXY(P, X, cv[dt[1]], cv[dt[2]])) { ok = true; break; }
      }
      if (!ok) uncovered++;
    }
  }
  return { sampled, uncovered };
}
// 射线奇偶判点在闭合网格内（1 个方向）
function rayInside(v, t, P) {
  const D = [0.5773, 0.5774, 0.5775];
  let hits = 0;
  for (const tri of t) {
    const A = v[tri[0]], B = v[tri[1]], C = v[tri[2]];
    const e1x = B[0] - A[0], e1y = B[1] - A[1], e1z = B[2] - A[2];
    const e2x = C[0] - A[0], e2y = C[1] - A[1], e2z = C[2] - A[2];
    const hx = D[1] * e2z - D[2] * e2y, hy = D[2] * e2x - D[0] * e2z, hz = D[0] * e2y - D[1] * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-14) continue;
    const sx = P[0] - A[0], sy = P[1] - A[1], sz = P[2] - A[2];
    const u = (sx * hx + sy * hy + sz * hz) / det;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const vv = (D[0] * qx + D[1] * qy + D[2] * qz) / det;
    if (vv < -1e-9 || u + vv > 1 + 1e-9) continue;
    const tt = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (tt > 1e-9) hits++;
  }
  return hits % 2 === 1;
}
function meshVolumeOf(v, t) {
  let s = 0;
  for (const [a, b, c] of t) {
    const A = v[a], B = v[b], C = v[c];
    s += (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
  }
  return s;
}

test('碰撞代理：collision 非空；每个部件 = 部件网格 + 顶盖；顶盖数 = 可站面连通组数', () => {
  const r = generateMountain(CASE({ rocks: { count: 2, size: 0 } }), PARTS);
  assert.ok(r.collision.v.length > 0 && r.collision.t.length > 0);
  assert.equal(r.stats.collisionTris, r.collision.t.length);
  assert.equal(r.stats.collisionVerts, r.collision.v.length);
  assert.equal(r.stats.cuts, 0);
  let crownCount = 0, partTris = 0, crownTris = 0;
  for (const item of r.blocks.concat(r.rocks)) {
    const wm = partWorldMesh(item);
    // 测试侧独立数一遍可站面连通组数，与模块导出的一致
    const groupsTest = countStandableGroups(wm.v, wm.t);
    const groups = standableGroups(wm.v, wm.t);
    assert.equal(groupsTest, groups.length, item.id + ' 顶盖数应 = 可站面连通组数');
    for (const g of groups) {
      assert.ok(!g.degenerate, item.id + ' 不该有退化组');
      crownCount++;
      crownTris += crownSurface(g).t.length;
    }
    partTris += wm.t.length;
  }
  assert.ok(crownCount > 0, '至少该有一个顶盖');
  assert.equal(r.collision.t.length, partTris + crownTris);
});

test('碰撞代理：每个闭合曲面单独水密（每边恰 2 个三角，1e-6 焊接）、无退化面（面积 > 1e-8）', () => {
  // rock.m 的库网格自带重合顶点（只读部件库的既有瑕疵），这里用 size 0（rock.s + 碎石）规避
  const inputs = [CASE({ rocks: { count: 2, size: 0 } }), CASE({ landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 0 } })];
  for (const inp of inputs) {
    const r = generateMountain(inp, PARTS);
    for (const item of r.blocks.concat(r.rocks)) {
      const wm = partWorldMesh(item);
      const { surfaces } = collisionSurfaces(wm.v, wm.t);
      assert.ok(surfaces.length >= 2, item.id + ' 至少应有部件网格 + 1 个顶盖');
      for (let i = 0; i < surfaces.length; i++) {
        const w = surfaceWatertight(surfaces[i].v, surfaces[i].t);
        assert.equal(w.bad, 0, item.id + ' 第 ' + i + ' 个闭合曲面有 ' + w.bad + ' 条未配对边');
        assert.equal(w.degenerate, 0, item.id + ' 第 ' + i + ' 个闭合曲面有退化面');
      }
    }
  }
});

test('顶盖是 55° 帐篷：每个三角 nz/L ∈ { cos55° ± 1e-9 } ∪ { −1 ± 1e-9 }，单独水密、无退化面、顶面正好盖满凸包', () => {
  for (const e of catalog.entries) {
    for (const g of standableGroups(PARTS[e.id].v, PARTS[e.id].t)) {
      assert.ok(!g.degenerate, e.id + ' 不该有退化组');
      const c = crownSurface(g);
      assert.ok(c.t.length > 0, e.id + ' 帐篷不该为空');
      const w = surfaceWatertight(c.v, c.t);
      assert.equal(w.bad, 0, e.id + ' 帐篷未配对边 ' + w.bad);
      assert.equal(w.degenerate, 0, e.id + ' 帐篷退化面 ' + w.degenerate);
      let roofArea = 0;
      for (const tri of c.t) {
        const nn = triNormalOf(c.v, tri);
        assert.ok(nn, e.id + ' 帐篷退化三角');
        const up = Math.abs(nn[2] - COS55) <= 1e-9;
        const down = Math.abs(nn[2] + 1) <= 1e-9;
        assert.ok(up || down, e.id + ' 帐篷三角 nz=' + nn[2] + ' 不在 {cos55°, −1}');
        if (up) {
          const A = c.v[tri[0]], B = c.v[tri[1]], C = c.v[tri[2]];
          roofArea += Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])) / 2;
        }
      }
      const hullArea = Math.abs(g.hull.reduce((s, q, i) => {
        const w2 = g.hull[(i + 1) % g.hull.length];
        return s + q[0] * w2[1] - w2[0] * q[1];
      }, 0)) / 2;
      assert.ok(Math.abs(roofArea - hullArea) <= 1e-6 * Math.max(1, hullArea), e.id + ' 顶面没盖满凸包（' + roofArea.toFixed(5) + ' vs ' + hullArea.toFixed(5) + '）');
      // 底面整体高出组内最高点 0.01 m
      let zMin = Infinity;
      for (const q of c.v) zMin = Math.min(zMin, q[2]);
      assert.ok(Math.abs(zMin - (g.bottomZ + 0.01)) < 1e-9, e.id + ' 帐篷底面 z 应为 bottomZ + 0.01');
    }
  }
});

test('不可站：部件面上法线 ≤45° 的三角面采样点全部被顶盖底面盖住（z ≤ 顶盖底面 z），覆盖误差 0', () => {
  const inputs = [
    CASE({ rocks: { count: 2, size: 0 } }),
    CASE({ landform: 'mesa', rocks: { count: 1, size: 0 } }),
    CASE({ landform: 'ridge', rocks: { count: 2, size: 0 } }),
    CASE({ landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 0 } }),
    CASE({ landform: 'cliff', rocks: { count: 0, size: 0 } }),
    CASE({ rocks: { count: 0, size: 0 } }),
    CASE({ cuts: [{ cx: 4, cy: -3, yaw: 10, w: 6, h: 5, depth: 7 }] }),
    CASE({ cuts: [{ cx: 2, cy: 1, yaw: 0, w: 7, h: 7, depth: null }] }),
  ];
  for (const inp of inputs) {
    const r = generateMountain(inp, PARTS);
    const c = coverageOf(r);
    assert.ok(c.sampled > 100, '采样太少');
    assert.equal(c.uncovered, 0, inp.landform + ' 有 ' + c.uncovered + '/' + c.sampled + ' 个采样点没被顶盖盖住');
  }
});

test('顶盖抬高量（新口径：帐篷最高 z − 部件顶）：按族数量级正确，且帐篷最高点 ≤ 底面 + tan55° × 短半轴', () => {
  // 返工后：顶盖 = 55° 帐篷，最高点 = z0 + tan55° × 凸包内切圆半径（≤ 短半轴），不再有「+6 m 顶心上限」
  const want = {
    peak: [0.19, 0.48], ridge: [0.30, 0.66], skew: [0.92, 2.3], cliff: [1.25, 2.5],
    wedge: [2.2, 3.7], mesa: [3.2, 5.0], dome: [2.4, 4.6], rock: [0.06, 0.62], scree: [0.10, 0.40],
  };
  const TAN55 = Math.tan(55 * Math.PI / 180);
  const got = {};
  for (const e of catalog.entries) {
    const gs = standableGroups(PARTS[e.id].v, PARTS[e.id].t);
    assert.ok(gs.length >= 1, e.id + ' 应有可站面组');
    let top = -Infinity;
    for (const q of PARTS[e.id].v) top = Math.max(top, q[2]);
    let lift = -Infinity;
    for (const g of gs) {
      assert.ok(!g.degenerate, e.id + ' 不该有退化组');
      const z0 = g.bottomZ + 0.01;
      assert.ok(g.apex[2] >= z0 - 1e-9, e.id + ' 帐篷最高点低于底面');
      assert.ok(g.apex[2] <= z0 + TAN55 * g.shortHalf + 1e-9, e.id + ' 帐篷最高点超过 z0 + tan55°×短半轴');
      assert.ok(Math.abs(g.lift - (g.apex[2] - top)) < 1e-9, e.id + ' lift 口径应为 帐篷最高 z − 部件顶');
      assert.ok(Math.abs(g.tentZ0 - z0) < 1e-9);
      lift = Math.max(lift, g.lift);
    }
    got[e.family] = Math.max(got[e.family] ?? -Infinity, lift);
  }
  for (const [fam, [lo, hi]] of Object.entries(want)) {
    assert.ok(got[fam] >= lo && got[fam] <= hi, fam + ' 最大抬高量 ' + got[fam].toFixed(3) + ' 不在 ' + lo + '–' + hi);
  }
});

// ---------- 剔除后不留孤岛 / 生存分析（第二阶段返工） ----------

// 按共享顶点（1e-6 焊接）分连通分量：返回 [{ tris: [三角下标...] }]
function weldedComponents(mesh) {
  const weld = new Map();
  const id = [];
  for (const q of mesh.v) {
    const k = Math.round(q[0] * 1e6) + ',' + Math.round(q[1] * 1e6) + ',' + Math.round(q[2] * 1e6);
    if (!weld.has(k)) weld.set(k, weld.size);
    id.push(weld.get(k));
  }
  const par = Array.from({ length: weld.size }, (_, i) => i);
  const find = (x) => (par[x] === x ? x : (par[x] = find(par[x])));
  for (const tri of mesh.t) {
    const a = find(id[tri[0]]), b = find(id[tri[1]]), c = find(id[tri[2]]);
    if (a !== b) par[a] = b;
    if (find(c) !== find(a)) par[find(c)] = find(a);
  }
  const by = new Map();
  for (let i = 0; i < mesh.t.length; i++) {
    const rr = find(id[mesh.t[i][0]]);
    const list = by.get(rr);
    if (list) list.push(i);
    else by.set(rr, [i]);
  }
  return [...by.values()];
}

// 从 (x, y, z) 沿 +Z 的射线是否打到 mesh 的 triList 里的任意三角
function upRayHit(mesh, triList, x, y, z) {
  for (const ti of triList) {
    const tri = mesh.t[ti];
    const A = mesh.v[tri[0]], B = mesh.v[tri[1]], C = mesh.v[tri[2]];
    const d = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    if (Math.abs(d) < 1e-14) continue;
    const w1 = ((x - A[0]) * (C[1] - A[1]) - (y - A[1]) * (C[0] - A[0])) / d;
    const w2 = ((B[0] - A[0]) * (y - A[1]) - (B[1] - A[1]) * (x - A[0])) / d;
    const w0 = 1 - w1 - w2;
    if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
    const zh = w0 * A[2] + w1 * B[2] + w2 * C[2];
    if (zh > z) return true;
  }
  return false;
}

// 存活可站面（视觉网格里 nz ≥ cos55° 的面）的向上射线起点：形心 + 三个「顶点向形心收 10%」的点，各抬 1e-6
function standableRayStarts(mesh) {
  const rays = [];
  for (const tri of mesh.t) {
    const nn = triNormalOf(mesh.v, tri);
    if (!nn || nn[2] < COS55 - 1e-12) continue;
    const A = mesh.v[tri[0]], B = mesh.v[tri[1]], C = mesh.v[tri[2]];
    const cx = (A[0] + B[0] + C[0]) / 3, cy = (A[1] + B[1] + C[1]) / 3, cz = (A[2] + B[2] + C[2]) / 3;
    rays.push([cx, cy, cz + 1e-6]);
    for (const P of [A, B, C]) rays.push([0.9 * P[0] + 0.1 * cx, 0.9 * P[1] + 0.1 * cy, 0.9 * P[2] + 0.1 * cz + 1e-6]);
  }
  return rays;
}

const ISLAND_CASES = [
  CASE({ rocks: { count: 2, size: 0 }, cuts: [{ cx: 3.2, cy: 1.2, yaw: 12, w: 6, h: 5, depth: 7 }] }),
  CASE({ rocks: { count: 2, size: 0 }, cuts: [{ cx: 3.2, cy: 1.2, yaw: 12, w: 6, h: 5, depth: null }] }),
  CASE({ rocks: { count: 2, size: 0 }, cuts: [{ cx: 3.2, cy: 1.2, yaw: 12, w: 6, h: 5, depth: 7 }, { cx: 0.5, cy: -0.5, yaw: -18, w: 5, h: 6, depth: 5 }] }),
  CASE({ landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 0 }, cuts: [{ cx: 1, cy: 2, yaw: 0, w: 5, h: 4, depth: null }] }),
  CASE({ landform: 'mesa', rocks: { count: 1, size: 0 }, cuts: [{ cx: -2, cy: 1, yaw: 20, w: 5, h: 5, depth: null }] }),
  CASE({ landform: 'ridge', rocks: { count: 0, size: 0 }, cuts: [{ cx: 0, cy: 0, yaw: 0, w: 5, h: 9, depth: null }] }),
];

test('剔除后不留悬空孤岛：视觉与代理的每个连通分量要么落地（z ≤ baseZ+1e-6），要么是被存活可站面射线命中的帐篷', () => {
  for (const inp of ISLAND_CASES) {
    const r = generateMountain(inp, PARTS);
    assert.deepEqual(r.problems, [], '不该有 problems');
    const rays = standableRayStarts(r.mesh);
    assert.ok(rays.length > 0);
    // 视觉网格：每个分量都必须落地
    const visComps = weldedComponents(r.mesh);
    for (const triList of visComps) {
      let grounded = false;
      for (const ti of triList) for (const k of r.mesh.t[ti]) if (r.mesh.v[k][2] <= 1e-6) grounded = true;
      assert.ok(grounded, '视觉网格里出现了悬空分量（' + triList.length + ' 三角）');
    }
    // 代理：每个分量要么落地（部件曲面），要么被存活可站面的向上射线命中（帐篷）
    const colComps = weldedComponents(r.collision);
    let tentComps = 0;
    for (const triList of colComps) {
      let grounded = false;
      for (const ti of triList) for (const k of r.collision.t[ti]) if (r.collision.v[k][2] <= 1e-6) grounded = true;
      if (grounded) continue;
      tentComps++;
      let hit = false;
      for (const ray of rays) {
        if (upRayHit(r.collision, triList, ray[0], ray[1], ray[2])) { hit = true; break; }
      }
      assert.ok(hit, '代理里有无主的悬空帐篷分量（' + triList.length + ' 三角）');
    }
    assert.ok(tentComps > 0, '剔除后该还有帐篷');
  }
});

test('不可站（向上射线）：代理上 nz ≥ cos45° 的三角面，形心向上必打到 ≥1 个代理面；存活可站面的 4 条向上射线也都打到代理面', () => {
  for (const inp of [CASE({ rocks: { count: 2, size: 0 } }), ...ISLAND_CASES]) {
    const r = generateMountain(inp, PARTS);
    const col = r.collision;
    const all = col.t.map((_, i) => i);
    let checked = 0;
    for (let i = 0; i < col.t.length; i++) {
      const nn = triNormalOf(col.v, col.t[i]);
      if (!nn || nn[2] < COS45 - 1e-12) continue;
      checked++;
      const A = col.v[col.t[i][0]], B = col.v[col.t[i][1]], C = col.v[col.t[i][2]];
      const cx = (A[0] + B[0] + C[0]) / 3, cy = (A[1] + B[1] + C[1]) / 3, cz = (A[2] + B[2] + C[2]) / 3;
      assert.ok(upRayHit(col, all, cx, cy, cz + 1e-6), '暴露的可站面：形心 (' + cx.toFixed(2) + ',' + cy.toFixed(2) + ',' + cz.toFixed(2) + ') nz=' + nn[2].toFixed(3));
    }
    assert.ok(checked > 50, '检查面太少');
    // 存活可站面的 4 条向上射线（形心 + 3 个收 10% 点）都不能落空（= 不会穿过被切掉的帐篷）
    for (const ray of standableRayStarts(r.mesh)) {
      assert.ok(upRayHit(col, all, ray[0], ray[1], ray[2]), '存活可站面向上射线落空：(' + ray[0].toFixed(2) + ',' + ray[1].toFixed(2) + ',' + ray[2].toFixed(2) + ')');
    }
  }
});

test('退化组不静默：所有用例的 problems 里都没有「无法加顶盖」', () => {
  const list = [CASE(), CASE({ landform: 'ridge' }), CASE({ landform: 'mesa' }), CASE({ landform: 'cliff' }), CASE({ landform: 'canyon', rocks: { count: 1, size: 1 } }), ...ISLAND_CASES];
  for (const inp of list) {
    const r = generateMountain(inp, PARTS);
    assert.equal(r.problems.filter((s) => /无法加顶盖/.test(s)).length, 0, inp.landform + ' 出现了无法加顶盖的可站面组');
  }
});

// ---------- 剔除（第二阶段） ----------

test('剔除：无 cuts 与不传 cuts 逐位相同；cuts 不改变 blocks / rocks 的落位与 id 顺序；确定性', () => {
  const base = generateMountain(CASE(), PARTS);
  const empty = generateMountain(CASE({ cuts: [] }), PARTS);
  assert.equal(JSON.stringify(empty.mesh), JSON.stringify(base.mesh));
  assert.equal(JSON.stringify(empty.collision), JSON.stringify(base.collision));
  assert.equal(JSON.stringify(empty.stats), JSON.stringify(base.stats));
  const cuts = [{ cx: 4, cy: -3, yaw: 10, w: 6, h: 5, depth: 7 }];
  const cut = generateMountain(CASE({ cuts }), PARTS);
  assert.deepEqual(cut.blocks, base.blocks);
  assert.deepEqual(cut.rocks, base.rocks);
  assert.deepEqual(cut.blocks.map((q) => q.id), base.blocks.map((q) => q.id));
  assert.equal(cut.stats.cuts, 1);
  assert.notEqual(JSON.stringify(cut.mesh), JSON.stringify(base.mesh));
  assert.deepEqual(cut.problems, []);
  const again = generateMountain(CASE({ cuts }), PARTS);
  assert.equal(JSON.stringify(again.mesh), JSON.stringify(cut.mesh));
  assert.equal(JSON.stringify(again.collision), JSON.stringify(cut.collision));
});

test('剔除：体积不变量 ≤1%、洞口内无面、封口覆盖 ⟺ 切前在部件内（不一致率 ≤0.5%）', () => {
  const baseInp = CASE({ landform: 'cliff', rocks: { count: 0, size: 0 } });
  const cutDef = { cx: 0, cy: 1.6, yaw: 0, w: 5, h: 5, depth: 7 };
  const base = generateMountain(baseInp, PARTS);
  const cut = generateMountain({ ...baseInp, cuts: [cutDef] }, PARTS);
  const boxes = normalizeCuts([cutDef], 0).boxes;
  // 逐部件：切前 / 切后各一份（多个山体块会互相穿插，射线奇偶只能逐部件做，不能把多件混在一起数）
  const pieces = base.blocks.map((blk) => {
    const wm = partWorldMesh(blk);
    const cm = cutSurface(wm, boxes, 0);
    return { wm, cm };
  });
  // generateMountain 的切后视觉网格应当就是这些切后部件之和（体积对得上）
  const volCutSum = pieces.reduce((s, q) => s + meshVolumeOf(q.cm.v, q.cm.t), 0);
  assert.ok(Math.abs(volCutSum - meshVolumeOf(cut.mesh.v, cut.mesh.t)) < 1e-6, '切后网格与逐部件重构不一致');
  const pre = pieces.map((q) => q.wm);
  const post = pieces.map((q) => q.cm);
  const insideAny = (list, P) => list.some((m) => rayInside(m.v, m.t, P));

  const a = cutDef.yaw * D2R, co = Math.cos(a), si = Math.sin(a);
  const toWorld = (u, vv, z) => [cutDef.cx + co * u - si * vv, cutDef.cy + si * u + co * vv, z];
  const step = 0.2;

  // 1) 逐部件体积：volume(切后) = volume(切前) − volume(盒 ∩ 该部件)（0.25 m 网格采样 + 射线奇偶，逐部件算）；
  //    顺便查洞口：盒内且切前在部件内的点，切后必须在所有切后部件之外
  let leaks = 0;
  for (let pi = 0; pi < pieces.length; pi++) {
    let cnt = 0, total = 0;
    for (let u = -cutDef.w / 2 + step / 2; u < cutDef.w / 2; u += step) {
      for (let vv = -cutDef.h / 2 + step / 2; vv < cutDef.h / 2; vv += step) {
        for (let z = step / 2; z < cutDef.depth; z += step) {
          const P = toWorld(u, vv, z);
          total++;
          if (!rayInside(pre[pi].v, pre[pi].t, P)) continue;
          cnt++;
          if (insideAny(post, P)) leaks++;
        }
      }
    }
    const removed = meshVolumeOf(pre[pi].v, pre[pi].t) - meshVolumeOf(post[pi].v, post[pi].t);
    const est = (cnt / total) * cutDef.w * cutDef.h * cutDef.depth;
    // 采样误差 ≈ 交界面面积 × 步长；对只削掉一小片（< 3 m³）的部件给 0.2 m³ 的绝对余量
    const tol = Math.max(0.01 * est, 0.2);
    assert.ok(Math.abs(removed - est) <= tol, base.blocks[pi].id + ' 体积不变量：切掉 ' + removed.toFixed(3) + ' m³ vs 采样估计 ' + est.toFixed(3) + ' m³（差 ' + (removed - est).toFixed(3) + ' m³，容差 ' + tol.toFixed(3) + '）');
    if (est > 5) {
      const rel = Math.abs(removed - est) / est;
      assert.ok(rel <= 0.01, base.blocks[pi].id + ' 相对误差 ' + (rel * 100).toFixed(2) + '% > 1%');
    }
  }
  assert.equal(leaks, 0, '洞口里还有面：' + leaks + ' 个采样点仍在切后网格内');

  // 2) 封口：盒 4 侧面 + 顶面网格采样，「被切后网格里落在该盒面上的三角面覆盖」⟺「切前在部件内」
  const faces = [
    { O: toWorld(cutDef.w / 2, 0, 0), e1: [0, 0, 1], e2: [-si, co, 0], aMin: 0, aMax: cutDef.depth, bMin: -cutDef.h / 2, bMax: cutDef.h / 2 },
    { O: toWorld(-cutDef.w / 2, 0, 0), e1: [-si, co, 0], e2: [0, 0, 1], aMin: -cutDef.h / 2, aMax: cutDef.h / 2, bMin: 0, bMax: cutDef.depth },
    { O: toWorld(0, cutDef.h / 2, 0), e1: [co, si, 0], e2: [0, 0, 1], aMin: -cutDef.w / 2, aMax: cutDef.w / 2, bMin: 0, bMax: cutDef.depth },
    { O: toWorld(0, -cutDef.h / 2, 0), e1: [0, 0, 1], e2: [co, si, 0], aMin: 0, aMax: cutDef.depth, bMin: -cutDef.w / 2, bMax: cutDef.w / 2 },
    { O: toWorld(0, 0, cutDef.depth), e1: [-si, co, 0], e2: [co, si, 0], aMin: -cutDef.h / 2, aMax: cutDef.h / 2, bMin: -cutDef.w / 2, bMax: cutDef.w / 2 },
  ];
  let tot = 0, mis = 0;
  for (const face of faces) {
    const n = [
      face.e1[1] * face.e2[2] - face.e1[2] * face.e2[1],
      face.e1[2] * face.e2[0] - face.e1[0] * face.e2[2],
      face.e1[0] * face.e2[1] - face.e1[1] * face.e2[0],
    ];
    const d = n[0] * face.O[0] + n[1] * face.O[1] + n[2] * face.O[2];
    const proj = (q) => {
      const rx = q[0] - face.O[0], ry = q[1] - face.O[1], rz = q[2] - face.O[2];
      return [rx * face.e1[0] + ry * face.e1[1] + rz * face.e1[2], rx * face.e2[0] + ry * face.e2[1] + rz * face.e2[2]];
    };
    const caps = [];
    for (const tri of cut.mesh.t) {
      const P = tri.map((i) => cut.mesh.v[i]);
      if (!P.every((q) => Math.abs(q[0] * n[0] + q[1] * n[1] + q[2] * n[2] - d) < 1e-6)) continue;
      const c2 = proj([(P[0][0] + P[1][0] + P[2][0]) / 3, (P[0][1] + P[1][1] + P[2][1]) / 3, (P[0][2] + P[1][2] + P[2][2]) / 3]);
      if (c2[0] < face.aMin - 1e-6 || c2[0] > face.aMax + 1e-6 || c2[1] < face.bMin - 1e-6 || c2[1] > face.bMax + 1e-6) continue;
      caps.push(P.map(proj));
    }
    for (let aa = face.aMin + step / 2; aa < face.aMax; aa += step) {
      for (let bb = face.bMin + step / 2; bb < face.bMax; bb += step) {
        const P = [
          face.O[0] + face.e1[0] * aa + face.e2[0] * bb,
          face.O[1] + face.e1[1] * aa + face.e2[1] * bb,
          face.O[2] + face.e1[2] * aa + face.e2[2] * bb,
        ];
        const covered = caps.some((tri) => inTriXY([aa, bb], tri[0], tri[1], tri[2]));
        const preIn = insideAny(pre, P);
        tot++;
        if (covered !== preIn) mis++;
      }
    }
  }
  assert.ok(tot > 500, '封口采样太少：' + tot);
  assert.ok(mis / tot <= 0.005, '封口不一致率 ' + ((mis / tot) * 100).toFixed(2) + '%（' + mis + '/' + tot + '）');
});

test('剔除：每个部件切后仍单独水密（顺序应用 2 个 cuts：一个有限深度、一个挖穿）——视觉与代理的每个连通分量都成对', () => {
  const cuts = [{ cx: 3, cy: -2, yaw: 15, w: 6, h: 5, depth: 7 }, { cx: -5, cy: 3, yaw: -25, w: 4, h: 6, depth: null }];
  const inp = CASE({ rocks: { count: 2, size: 0 }, cuts });
  const r = generateMountain(inp, PARTS);
  const { boxes, problems } = normalizeCuts(inp.cuts, 0);
  assert.deepEqual(problems, []);
  assert.equal(boxes.length, 2);
  // 视觉网格与代理（部件曲面 + 帐篷）的每个连通分量（1e-6 焊接）每条边恰 2 面、无退化面
  for (const [tag, mesh] of [['视觉', r.mesh], ['代理', r.collision]]) {
    for (const triList of weldedComponents(mesh)) {
      const ec = new Map();
      let deg = 0;
      for (const ti of triList) {
        const tri = mesh.t[ti];
        if (triAreaOf(mesh.v, tri) <= 1e-8) deg++;
        for (const [x, y] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
          const k = x < y ? x + '_' + y : y + '_' + x;
          ec.set(k, (ec.get(k) || 0) + 1);
        }
      }
      let bad = 0;
      for (const n of ec.values()) if (n !== 2) bad++;
      assert.equal(bad, 0, tag + ' 分量（' + triList.length + ' 三角）有 ' + bad + ' 条未配对边');
      assert.equal(deg, 0, tag + ' 分量有退化面 ' + deg);
    }
  }
  // 切后仍有存活的部件网格（不是全被挖空）
  assert.ok(r.stats.tris > 100 && r.stats.blocks === 6);
});

test('剔除：非法 cut 忽略并写中文 problems，合法 cut 照常生效', () => {
  const cuts = [
    { cx: 0, cy: 0, yaw: 0, w: -1, h: 5, depth: 3 },
    { cx: 0, cy: 0, yaw: 0, w: 2, h: 2, depth: -2 },
    { cx: NaN, cy: 0, yaw: 0, w: 2, h: 2, depth: 3 },
    { cx: 1, cy: 1, w: 2, h: 2, depth: 3 },
    null,
    { cx: 3, cy: 0, yaw: 0, w: 3, h: 3, depth: 4 },
  ];
  const r = generateMountain(CASE({ rocks: { count: 0, size: 0 }, cuts }), PARTS);
  assert.equal(r.stats.cuts, 1);
  assert.equal(r.problems.length, 5);
  assert.ok(r.problems.every((s) => /[\u4e00-\u9fa5]/.test(s)), 'problems 必须是中文');
  assert.ok(r.problems.some((s) => /剔除 1/.test(s)) && r.problems.some((s) => /剔除 5/.test(s)));
  const only = generateMountain(CASE({ rocks: { count: 0, size: 0 }, cuts: [cuts[5]] }), PARTS);
  assert.equal(JSON.stringify(r.mesh), JSON.stringify(only.mesh));
  const notArray = generateMountain(CASE({ rocks: { count: 0, size: 0 }, cuts: 'x' }), PARTS);
  assert.equal(notArray.stats.cuts, 0);
  assert.ok(notArray.problems.some((s) => /剔除参数不是数组/.test(s)));
  // 挖穿档：depth 缺省 / null / Infinity 等价
  const a1 = generateMountain(CASE({ rocks: { count: 0, size: 0 }, cuts: [{ cx: 1, cy: 1, yaw: 0, w: 4, h: 4 }] }), PARTS);
  const a2 = generateMountain(CASE({ rocks: { count: 0, size: 0 }, cuts: [{ cx: 1, cy: 1, yaw: 0, w: 4, h: 4, depth: null }] }), PARTS);
  const a3 = generateMountain(CASE({ rocks: { count: 0, size: 0 }, cuts: [{ cx: 1, cy: 1, yaw: 0, w: 4, h: 4, depth: Infinity }] }), PARTS);
  assert.equal(JSON.stringify(a1.mesh), JSON.stringify(a2.mesh));
  assert.equal(JSON.stringify(a1.mesh), JSON.stringify(a3.mesh));
});

test('性能：单区域无 cuts ≤ 5 ms；带 2 个 cuts ≤ 150 ms（5 次中位数）', () => {
  const cuts = [{ cx: 3, cy: -2, yaw: 15, w: 6, h: 5, depth: 7 }, { cx: -5, cy: 3, yaw: -25, w: 4, h: 6, depth: null }];
  generateMountain(CASE(), PARTS); // 预热
  generateMountain(CASE({ cuts }), PARTS);
  const medianMs = (inp) => {
    const ts = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      generateMountain(inp, PARTS);
      ts.push(performance.now() - t0);
    }
    ts.sort((x, y) => x - y);
    return ts[2];
  };
  const tPlain = medianMs(CASE());
  const tCut = medianMs(CASE({ cuts }));
  assert.ok(tPlain <= 5, '无 cuts 中位用时 ' + tPlain.toFixed(2) + ' ms（限 5 ms）');
  assert.ok(tCut <= 150, '2 cuts 中位用时 ' + tCut.toFixed(2) + ' ms（限 150 ms）');
});

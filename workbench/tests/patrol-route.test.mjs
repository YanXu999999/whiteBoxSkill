// 巡逻路径（encounter.path / patrolMode）：纯函数采样 + 编排 helper + 2D 轨迹预览 / 选点的源码契约。
// 口径见 workbench/src/shared/patrol-route.js 顶部注释：
//   loop = 末点回到起点（闭合）；pingpong = 去程 + 原路回程（0.5 在终点回头，1 回到起点）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  PATROL_MODES, PATROL_MODE_LABELS, normalizePatrolMode, normalizePatrolPoint, normalizePatrolPath,
  patrolLegs, patrolLegLengths, patrolRouteLength, isAnimatablePatrol, patrolRouteInfo,
  samplePatrolRoute, samplePatrolAtTime, patrolPeriodSeconds,
  addPatrolPoint, removePatrolPoint, movePatrolPoint, clearPatrolPoints,
  patrolPointsWithOrigin, syncPatrolOrigin,
} from '../src/shared/patrol-route.js';
import { setMarkerField, setMarkerPatrolPath, markerFieldsOf, parseMarkerPath } from '../src/shared/markers.js';
import { buildModel } from '../src/shared/model.js';
import { serialize } from '../src/shared/edit.js';
import { sideHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const INDEX = read('../src/renderer/index.html');
const MAIN = read('../src/renderer/main.js');
const VIEW2D = read('../src/renderer/view2d.js');
const PANELS = read('../src/renderer/panels.js');
const CSS = read('../src/renderer/style.css');
const FIXTURE = new URL('../../tests/fixtures/L01_Level.json', import.meta.url);
const fixture = () => JSON.parse(readFileSync(FIXTURE, 'utf8'));

function between(src, from, to) {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `找不到切片：${from} → ${to}`);
  return src.slice(a, b);
}

const SQUARE = [[0, 0], [4, 0], [4, 4], [0, 4]]; // loop 周长 16；pingpong 去程 12

function near(actual, expected, eps = 1e-6, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} ${actual} ≠ ${expected}`);
}

// ---------------------------------------------------------------------------
// 纯函数：模式 / 航点规整
// ---------------------------------------------------------------------------

test('PATROL_MODES / normalizePatrolMode：loop、pingpong 二选一；空 / 坏值按 loop', () => {
  assert.deepEqual([...PATROL_MODES], ['loop', 'pingpong']);
  assert.deepEqual({ ...PATROL_MODE_LABELS }, { loop: '循环', pingpong: '往返' });
  assert.equal(normalizePatrolMode('loop'), 'loop');
  assert.equal(normalizePatrolMode('pingpong'), 'pingpong');
  assert.equal(normalizePatrolMode(' PINGPONG '), 'pingpong');
  for (const bad of ['', null, undefined, 'zigzag', '往返', 0, {}]) {
    assert.equal(normalizePatrolMode(bad), 'loop', String(bad));
  }
});

test('航点规整：只留有限数值点、round 0.01；单点保留（可编辑），不补点', () => {
  assert.deepEqual(normalizePatrolPoint([1.234, -2.345]), [1.23, -2.35]);
  assert.deepEqual(normalizePatrolPoint(['3.006', '4']), [3.01, 4]);
  assert.deepEqual(normalizePatrolPoint([1, 2, 3]), [1, 2], '第三分量不看，只取 x,y');
  for (const bad of [null, '1,2', [1], [NaN, 2], [1, Infinity], [1, null], ['', 1], [], [true, 1]]) {
    assert.equal(normalizePatrolPoint(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(normalizePatrolPath([[0, 0], [1, 'x'], [2, 3, 9], 'bad', null, [4.444, 5.555]]),
    [[0, 0], [2, 3], [4.44, 5.56]]);
  assert.deepEqual(normalizePatrolPath([[7, 8]]), [[7, 8]], '单点仍可编辑');
  assert.deepEqual(normalizePatrolPath(null), []);
  assert.deepEqual(normalizePatrolPath('x'), []);
  const input = [[1, 2], [3, 4]];
  const copy = JSON.stringify(input);
  normalizePatrolPath(input);
  assert.equal(JSON.stringify(input), copy, '不改入参');
});

// ---------------------------------------------------------------------------
// 路线：折线 / 长度
// ---------------------------------------------------------------------------

test('路线长度：loop 含 closing 段；pingpong 只算去程、不重复闭合段', () => {
  const loop = patrolLegs(SQUARE, 'loop');
  const pp = patrolLegs(SQUARE, 'pingpong');
  assert.equal(loop.length, 4);
  assert.equal(pp.length, 3);
  assert.deepEqual(loop[3], { a: [0, 4], b: [0, 0], from: 3, to: 0, closing: true });
  assert.ok(loop.slice(0, 3).every((leg) => leg.closing === false));
  assert.ok(pp.every((leg) => leg.closing === false), 'pingpong 不画 closing 段');
  assert.deepEqual(patrolLegLengths(SQUARE, 'loop'), [4, 4, 4, 4]);
  assert.deepEqual(patrolLegLengths(SQUARE, 'pingpong'), [4, 4, 4]);
  assert.equal(patrolRouteLength(SQUARE, 'loop'), 16);
  assert.equal(patrolRouteLength(SQUARE, 'pingpong'), 12);
  const info = patrolRouteInfo(SQUARE, 'loop');
  assert.equal(info.animatable, true);
  assert.equal(info.total, 16);
  assert.equal(info.cycle, 16);
  assert.equal(patrolRouteInfo(SQUARE, 'pingpong').cycle, 24, 'pingpong 一个周期 = 去 + 回');
  // 空 / 单点没有段；坏值被过滤后不够 2 点也没有段
  assert.deepEqual(patrolLegs([[0, 0]], 'loop'), []);
  assert.deepEqual(patrolLegs([[0, 0], [1, 'x']], 'loop'), []);
  assert.equal(patrolRouteLength([], 'loop'), 0);
});

test('零长度段不产生 NaN：isAnimatable 要求 ≥2 有效点且总长 > 0', () => {
  assert.equal(isAnimatablePatrol([[0, 0]], 'loop'), false);
  assert.equal(isAnimatablePatrol([[0, 0], [0, 0]], 'loop'), false, '重合点总长 0');
  assert.equal(isAnimatablePatrol([[0, 0], [0, 0], [3, 0]], 'loop'), true);
  assert.equal(isAnimatablePatrol(null, 'loop'), false);
  assert.equal(isAnimatablePatrol([[0, 0], [1, 1]], 'pingpong'), true);
  assert.equal(samplePatrolRoute([[0, 0], [0, 0]], 'loop', 0.3), null);
  // 中间夹零长度段：采样跳过它，不能 NaN / 不能除零
  const dup = samplePatrolRoute([[0, 0], [0, 0], [10, 0]], 'loop', 0.25);
  // loop 总长 = 0 + 10 + 10 = 20；0.25 → 5 m → [5,0]（去程，第一段非零）
  assert.ok(dup);
  near(dup.x, 5);
  near(dup.y, 0);
  near(dup.angle, 0);
  assert.equal(dup.segment, 1, '零长度段被跳过，segment 指向真正的非零段');
  assert.ok(Number.isFinite(dup.x) && Number.isFinite(dup.y) && Number.isFinite(dup.angle));
});

// ---------------------------------------------------------------------------
// 采样：loop
// ---------------------------------------------------------------------------

test('loop：0.5 在半圈；1 等价 0；closing 段在 0.75 之后回到起点', () => {
  const at = (p) => samplePatrolRoute(SQUARE, 'loop', p);
  assert.deepEqual([at(0).x, at(0).y], [0, 0]);
  assert.deepEqual([at(0.25).x, at(0.25).y], [4, 0]);
  assert.deepEqual([at(0.5).x, at(0.5).y], [4, 4], '0.5 是半圈所在的位置');
  assert.deepEqual([at(0.75).x, at(0.75).y], [0, 4]);
  const closing = at(0.9375);
  near(closing.x, 0);
  near(closing.y, 1);
  assert.equal(closing.closing, true);
  assert.equal(closing.segment, 3);
  assert.equal(closing.from, 3);
  assert.equal(closing.to, 0);
  near(closing.angle, 270);
  const one = at(1);
  assert.deepEqual([one.x, one.y], [0, 0], '1 等价 0，回到起点');
  near(one.angle, 0);
  assert.equal(one.closing, false);
  // 方向角（0=+X，逆时针为正）：四段分别向右 / 向上 / 向左 / 向下
  near(at(0.125).angle, 0);
  near(at(0.375).angle, 90);
  near(at(0.625).angle, 180);
  near(at(0.875).angle, 270);
  assert.equal(at(0.5).mode, 'loop');
  assert.equal(at(0.5).direction, 1);
});

test('loop：progress wrap —— 负数 / >1 按周期折算；0 ≡ 1；非法 progress 返回 null', () => {
  const a = samplePatrolRoute(SQUARE, 'loop', 0.75);
  const b = samplePatrolRoute(SQUARE, 'loop', -0.25);
  const c = samplePatrolRoute(SQUARE, 'loop', 1.75);
  for (const other of [b, c]) {
    near(other.x, a.x);
    near(other.y, a.y);
    near(other.angle, a.angle);
  }
  assert.deepEqual(samplePatrolRoute(SQUARE, 'loop', 1), samplePatrolRoute(SQUARE, 'loop', 0));
  for (const bad of [NaN, Infinity, -Infinity, 'x', null, undefined]) {
    assert.equal(samplePatrolRoute(SQUARE, 'loop', bad), null, String(bad));
  }
  assert.equal(samplePatrolRoute(null, 'loop', 0.5), null);
  assert.equal(samplePatrolRoute([[1, 1]], 'loop', 0.5), null);
});

// ---------------------------------------------------------------------------
// 采样：pingpong
// ---------------------------------------------------------------------------

test('pingpong：0.25 去程半路、0.5 到终点回头、0.75 回程半路、1 回到起点', () => {
  const L = [[0, 0], [8, 0], [8, 6]]; // 去程 14（8 + 6），一个周期 28
  const at = (p) => samplePatrolRoute(L, 'pingpong', p);
  // 去程：0,0 → 8,0 → 8,6。
  assert.deepEqual([at(0).x, at(0).y], [0, 0]);
  assert.equal(at(0).direction, 1);
  const quarter = at(0.25); // 7 m：去程正中间，第一段上
  near(quarter.x, 7); near(quarter.y, 0);
  near(quarter.angle, 0);
  assert.equal(quarter.direction, 1);
  const mid = at(0.5);
  near(mid.x, 8); near(mid.y, 6);
  assert.equal(mid.direction, -1, '0.5 到终点并回头');
  near(mid.angle, 270, 0.001, '回头的方向是去程末段的反向');
  const threeQuarter = at(0.75); // 回程 7 m（距起点 7 m 的同一位置）
  near(threeQuarter.x, 7, 1e-9);
  near(threeQuarter.y, 0, 1e-9);
  assert.equal(threeQuarter.direction, -1);
  assert.equal(threeQuarter.from, 1, '回程：从点 1 回到点 0');
  assert.equal(threeQuarter.to, 0);
  near(threeQuarter.angle, 180);
  const late = at(0.875); // 回程到第一段中段
  near(late.x, 3.5); near(late.y, 0);
  near(late.angle, 180);
  assert.equal(late.direction, -1);
  assert.equal(late.segment, 0);
  const back = at(1);
  assert.deepEqual([back.x, back.y], [0, 0], '1 回到起点');
  assert.equal(back.direction, 1);
  // 回程沿同一段反向：同一个 segment 索引、from/to 对调
  const fwdMid = at(0.3125); // 去程 8.75 m：第二段（8,0）后 0.75 → 8,0.75
  const backMid = at(0.6875); // 回程 8.75 / 14 → 同一位置
  near(fwdMid.x, 8); near(fwdMid.y, 0.75);
  near(backMid.x, 8); near(backMid.y, 0.75);
  assert.equal(fwdMid.segment, 1);
  assert.equal(fwdMid.segment, backMid.segment);
  assert.equal(fwdMid.from, backMid.to);
  assert.equal(fwdMid.to, backMid.from);
  near(Math.abs(fwdMid.angle - backMid.angle), 180, 0.001, '同一段反向时 angle 差 180°');
});

test('pingpong：在 0.5 前后连续（到终点折返，不瞬移）', () => {
  const L = [[0, 0], [8, 0], [8, 6]];
  const before = samplePatrolRoute(L, 'pingpong', 0.5 - 1e-5);
  const after = samplePatrolRoute(L, 'pingpong', 0.5 + 1e-5);
  assert.ok(Math.hypot(before.x - after.x, before.y - after.y) < 1e-3, '跨过 0.5 位置连续');
  near(before.x, 8, 0.01); near(before.y, 6, 0.01);
  near(after.x, 8, 0.01); near(after.y, 6, 0.01);
  assert.equal(before.direction, 1);
  assert.equal(after.direction, -1);
  // 起点 / 终点前后也连续（不是周期跳变）
  const nearEnd = samplePatrolRoute(L, 'pingpong', 0.999);
  const nearStart = samplePatrolRoute(L, 'pingpong', 0.001);
  assert.ok(Math.hypot(nearEnd.x - nearStart.x, nearEnd.y - nearStart.y) < 0.05);
});

// ---------------------------------------------------------------------------
// 按时间采样 / 周期
// ---------------------------------------------------------------------------

test('samplePatrolAtTime：按每秒 speed 米推进；周期 = 路线长 ÷ speed；speed 非法返回 null', () => {
  const pts = [[0, 0], [10, 0]]; // loop 去 10 + closing 10 = 20；pingpong 去 10 + 回 10
  // loop speed=5 → 周期 4 s；2 s 是半圈 = [10,0] 开始回头？loop 没有回头，半圈就是 [10,0]
  let at = samplePatrolAtTime(pts, 'loop', 2, 5);
  near(at.x, 10); near(at.y, 0); near(at.period, 4);
  // pingpong speed=5 → 周期 4 s（去 2 s + 回 2 s）；1 s 去程半路
  at = samplePatrolAtTime(pts, 'pingpong', 1, 5);
  near(at.x, 5); near(at.y, 0); near(at.direction, 1); near(at.period, 4);
  at = samplePatrolAtTime(pts, 'pingpong', 2, 5);
  near(at.x, 10); near(at.direction, -1, 0);
  at = samplePatrolAtTime(pts, 'pingpong', 3, 5);
  near(at.x, 5); near(at.direction, -1);
  const zero = samplePatrolAtTime(pts, 'pingpong', 0, 5);
  const full = samplePatrolAtTime(pts, 'pingpong', 4, 5);
  near(zero.x, 0); near(full.x, 0);
  assert.deepEqual(samplePatrolAtTime(pts, 'pingpong', 4, 5).x, samplePatrolAtTime(pts, 'pingpong', 0, 5).x);
  // 负数时间 wrap；非法 speed 返回 null
  near(samplePatrolAtTime(pts, 'loop', -2, 5).x, 10);
  for (const bad of [0, -1, NaN, 'x', null]) {
    assert.equal(samplePatrolAtTime(pts, 'loop', 1, bad), null, String(bad));
  }
  assert.equal(samplePatrolAtTime([[0, 0]], 'loop', 1, 5), null);
});

test('巡逻预览周期：按总长 / 2.5 m/s 算，夹在 4–8 秒；不可动画返回 0', () => {
  // 4 m 方环：loop 总长 16 → 16/2.5 = 6.4 s（在 4–8 内，不夹）
  assert.equal(patrolPeriodSeconds(SQUARE, 'loop'), 6.4);
  // 很小路线：总长 4 → 1.6 s → 夹到 4 s
  assert.equal(patrolPeriodSeconds([[0, 0], [4, 0]], 'loop'), 4);
  // 中间范围：矩形 5×2，loop = 5+2+5+2 = 14 → 14/2.5 = 5.6 s；
  // pingpong 去回 = 2 × 12 = 24 → 9.6 s → 夹 8
  const mid = [[0, 0], [5, 0], [5, 2], [0, 2]];
  near(patrolPeriodSeconds(mid, 'loop'), 5.6);
  assert.equal(patrolPeriodSeconds(mid, 'pingpong'), 8);
  near(patrolPeriodSeconds(mid, 'loop', { speed: 5, min: 1, max: 20 }), 2.8);
  assert.equal(patrolPeriodSeconds([[0, 0]], 'loop'), 0);
  assert.equal(patrolPeriodSeconds([[0, 0], [0, 0]], 'loop'), 0);
  // 所有可动画路线的周期都落在闭区间 [4, 8]
  for (const pts of [SQUARE, mid, [[0, 0], [1, 0]], [[0, 0], [80, 0]]]) {
    for (const mode of ['loop', 'pingpong']) {
      const p = patrolPeriodSeconds(pts, mode);
      assert.ok(p >= 4 && p <= 8, `${mode} ${p}`);
    }
  }
});

test('巡逻起点 = 怪物投放点自身：有效路线首点固定为 marker.pos，老数据自动补在队首', () => {
  const origin = [10.004, 20.006];
  // 老数据：path 不含投放点 → 显示 / 采样时把投放点补在第 1 格
  assert.deepEqual(patrolPointsWithOrigin([[30, 40], [50, 60]], origin), [[10, 20.01], [30, 40], [50, 60]]);
  // 新数据：已经是 [投放点, …] → 不重复补
  assert.deepEqual(patrolPointsWithOrigin([[10, 20.01], [30, 40]], origin), [[10, 20.01], [30, 40]]);
  // 空路径 / 清空后：有效路线只有投放点自己（不是可动画的路线）
  assert.deepEqual(patrolPointsWithOrigin([], origin), [[10, 20.01]]);
  assert.equal(isAnimatablePatrol(patrolPointsWithOrigin([], origin), 'loop'), false);
  // 没给投放点 / 坏坐标：退回普通规整
  assert.deepEqual(patrolPointsWithOrigin([[1, 2]], null), [[1, 2]]);
  // 加航点：老数据先把投放点补到第 1 格再加；重复点不重复追加
  assert.deepEqual(addPatrolPoint([[30, 40]], [50, 60], origin).path, [[10, 20.01], [30, 40], [50, 60]]);
  assert.deepEqual(addPatrolPoint([], [50, 60], origin).path, [[10, 20.01], [50, 60]], '空路径落下的第一个航点在投放点之后');
  assert.equal(addPatrolPoint([], origin, origin).ok, false, '不能在投放点原位再落一个重合点');
  assert.deepEqual(addPatrolPoint([], [50, 60], origin).path, [[10, 20.01], [50, 60]]);
  // 起点不能删 / 不能上移 / 不能和后面的交换：原数组不变
  const route = [[10, 20.01], [30, 40], [50, 60]];
  assert.equal(removePatrolPoint(route, 0, origin).ok, false);
  assert.equal(movePatrolPoint(route, 0, 1, origin).ok, false);
  assert.equal(movePatrolPoint(route, 1, -1, origin).ok, false);
  assert.deepEqual(removePatrolPoint(route, 1, origin).path, [[10, 20.01], [50, 60]]);
  assert.deepEqual(movePatrolPoint(route, 2, -1, origin).path, [[10, 20.01], [50, 60], [30, 40]]);
  // 投放点移动：新口径 path[0] 跟着走；老口径（首点不是旧投放点）把新投放点补到最前，不丢老航点
  const marker = { kind: 'encounter', pos: [12, 22, 0], path: [[10, 20], [30, 40]] };
  assert.equal(syncPatrolOrigin(marker, [10, 20, 0]), true);
  assert.deepEqual(marker.path, [[12, 22], [30, 40]]);
  const legacy = { kind: 'encounter', pos: [12, 22, 0], path: [[30, 40], [50, 60]] };
  assert.equal(syncPatrolOrigin(legacy, [10, 20, 0]), true);
  assert.deepEqual(legacy.path, [[12, 22], [30, 40], [50, 60]]);
  // 不是 encounter / 没 path 不动
  const other = { kind: 'collect', pos: [1, 2, 0], path: [[3, 4]] };
  assert.equal(syncPatrolOrigin(other, [0, 0, 0]), false);
  assert.deepEqual(other.path, [[3, 4]]);
});

// ---------------------------------------------------------------------------
// 编排 helper
// ---------------------------------------------------------------------------

test('编排 helper：add / remove / move / clear 都是纯函数并 round 0.01', () => {
  const base = [[0, 0], [4, 0]];
  const copied = JSON.stringify(base);
  const added = addPatrolPoint(base, [8.126, -3.456]);
  assert.deepEqual(added, { ok: true, path: [[0, 0], [4, 0], [8.13, -3.46]], index: 2 });
  assert.equal(JSON.stringify(base), copied, 'add 不改入参');
  assert.equal(addPatrolPoint(base, [NaN, 1]).ok, false);
  assert.equal(addPatrolPoint(base, [1]).ok, false);
  assert.equal(addPatrolPoint(null, [1.006, 2]).path.length, 1, '空路径也能加第一点');
  const one = addPatrolPoint([], [1.006, 2]);
  assert.deepEqual(one.path, [[1.01, 2]]);
  assert.equal(one.index, 0);

  const removed = removePatrolPoint([[0, 0], [4, 0], [8, 0]], 1);
  assert.deepEqual(removed, { ok: true, path: [[0, 0], [8, 0]] });
  assert.equal(removePatrolPoint(base, 2).ok, false);
  assert.equal(removePatrolPoint(base, -1).ok, false);
  assert.equal(removePatrolPoint([], 0).ok, false);
  // 只剩 1 个点 / 空路径都仍允许，交回给校验器 / UI 提示
  assert.deepEqual(removePatrolPoint([[0, 0], [4, 0]], 0).path, [[4, 0]]);
  assert.deepEqual(removePatrolPoint([[0, 0]], 0).path, []);

  const moved = movePatrolPoint([[0, 0], [1, 0], [2, 0]], 2, -1);
  assert.deepEqual(moved, { ok: true, path: [[0, 0], [2, 0], [1, 0]], index: 1 });
  assert.equal(movePatrolPoint(base, 0, -1).ok, false, '第一个不能再上移');
  assert.equal(movePatrolPoint(base, 1, 1).ok, false, '最后一个不能再下移');
  assert.equal(movePatrolPoint(base, 0, 2).ok, false);
  assert.deepEqual(movePatrolPoint(base, 0, 1).path, [[4, 0], [0, 0]]);
  assert.equal(JSON.stringify(base), copied, 'move 不改入参');

  assert.deepEqual(clearPatrolPoints(), { ok: true, path: [] });
  // 全部 helper 坏索引 / 非整数都拒绝，不抛异常
  for (const bad of [NaN, 1.5, 'x', null, undefined]) {
    assert.equal(removePatrolPoint(base, bad).ok, false, String(bad));
    assert.equal(movePatrolPoint(base, bad, 1).ok, false, String(bad));
  }
});

// ---------------------------------------------------------------------------
// 写回 doc：单点可写 / 空数组删键 / 旧 setMarkerField 仍只收 ≥2 点
// ---------------------------------------------------------------------------

test('setMarkerPatrolPath：单点可写、round 0.01、空数组删 path；只给 encounter', () => {
  const doc = fixture();
  const m5 = doc.birdseye.markers.find((m) => m.id === 'M5');
  assert.equal(setMarkerPatrolPath(doc, 'M5', [[1.234, 2.345]]).ok, true);
  assert.deepEqual(m5.path, [[1.23, 2.35]], '1 个点也写（编排中，校验会提示至少 2 个）');
  assert.equal(setMarkerPatrolPath(doc, 'M5', [[0, 0], [5.555, 6.666], [9, 9]]).ok, true);
  assert.deepEqual(m5.path, [[0, 0], [5.56, 6.67], [9, 9]]);
  assert.equal(setMarkerPatrolPath(doc, 'M5', []).ok, true);
  assert.equal('path' in m5, false, '空数组 = 删掉 path 键（不写 []，校验器把 [] 当坏值）');
  assert.equal(setMarkerPatrolPath(doc, 'M5', [['x', 1]]).ok, false);
  assert.equal('path' in m5, false, '全坏值不改数据');
  assert.equal(setMarkerPatrolPath(doc, 'M5', '1,2;3,4').ok, false, '不是数组拒绝');
  assert.equal(setMarkerPatrolPath(doc, 'NOPE', [[0, 0], [1, 1]]).ok, false);
  const spawn = doc.birdseye.markers.find((m) => m.kind === 'spawn');
  if (spawn) assert.equal(setMarkerPatrolPath(doc, spawn.id, [[0, 0], [1, 1]]).ok, false, '非 encounter 没有 path 字段');
});

test('旧 setMarkerField(path) 行为不变（只收 ≥2 点）；patrolMode 走现有 select 写回并随保存序列化', () => {
  const doc = fixture();
  const m5 = doc.birdseye.markers.find((m) => m.id === 'M5');
  assert.deepEqual(markerFieldsOf('encounter').map((f) => f.key).filter((k) => k === 'path' || k === 'patrolMode'),
    ['path', 'patrolMode'], '字段表里的 path / patrolMode 仍在（buildModel / 校验器同一口径）');
  assert.equal(setMarkerField(doc, 'M5', 'path', '1,2; 3.5,4').ok, true);
  assert.deepEqual(m5.path, [[1, 2], [3.5, 4]]);
  assert.equal(setMarkerField(doc, 'M5', 'path', '1,2').ok, false, '旧文本入口仍要求 ≥2 个点');
  assert.deepEqual(m5.path, [[1, 2], [3.5, 4]], '失败不改数据');
  assert.equal(setMarkerField(doc, 'M5', 'path', [[0, 0], [8, 0]]).ok, true, '旧的数组入口也保留');
  assert.deepEqual(m5.path, [[0, 0], [8, 0]]);
  assert.equal(setMarkerField(doc, 'M5', 'patrolMode', 'pingpong').ok, true);
  assert.equal(m5.patrolMode, 'pingpong');
  // 保存序列化出来的 JSON：path / patrolMode 原样在
  const saved = JSON.parse(serialize(doc));
  const saved5 = saved.birdseye.markers.find((m) => m.id === 'M5');
  assert.deepEqual(saved5.path, [[0, 0], [8, 0]]);
  assert.equal(saved5.patrolMode, 'pingpong');
  // buildModel 也把两者带给 2D（动画 / 路径高亮读 model.markers）
  const model = buildModel(saved);
  const model5 = model.markers.find((m) => m.id === 'M5');
  assert.deepEqual(model5.path, [[0, 0], [8, 0]]);
  assert.equal(model5.patrolMode, 'pingpong');
  // setMarkerPatrolPath 之后同样可直接落盘（字段名不变）
  assert.equal(setMarkerPatrolPath(doc, 'M5', [[2, 2], [6, 2], [6, 6]]).ok, true);
  assert.equal(setMarkerField(doc, 'M5', 'patrolMode', 'loop').ok, true);
  const again = JSON.parse(serialize(doc)).birdseye.markers.find((m) => m.id === 'M5');
  assert.deepEqual(again.path, [[2, 2], [6, 2], [6, 6]]);
  assert.equal(again.patrolMode, 'loop');
  // 旧 parseMarkerPath 保持原样（同一条兼容路径）
  assert.deepEqual(parseMarkerPath('0,0; 10,0'), [[0, 0], [10, 0]]);
});

// ---------------------------------------------------------------------------
// 源码契约：index.html 左下按钮
// ---------------------------------------------------------------------------

const FLOAT_BAR = between(INDEX, '<div id="floatTools"', '<!-- 量尺读数卡');

test('index.html：#floatTools 里有精确文案的「查看巡逻轨迹」按钮，id / data-action / aria 默认 false / .ft', () => {
  assert.match(FLOAT_BAR, /id="btnPatrolPreview"/);
  assert.match(FLOAT_BAR, /data-action="patrol-preview"/);
  assert.match(FLOAT_BAR, /aria-pressed="false"/);
  assert.match(FLOAT_BAR, /class="ft"/);
  assert.match(FLOAT_BAR, />查看巡逻轨迹</, '按钮文案必须精确为「查看巡逻轨迹」');
  assert.ok(FLOAT_BAR.indexOf('id="btnPatrolPreview"') < FLOAT_BAR.indexOf('data-action="cut"'),
    '巡逻预览按钮放在操作条最左');
  // 旧按钮一个都不能少（原有顺序段仍保留）
  for (const action of ['cut', 'duplicate', 'mirror-x', 'mirror-y', 'mirror-copy-x', 'array-tools', 'delete']) {
    assert.match(FLOAT_BAR, new RegExp(`data-action="${action}"`), '旧按钮还在：' + action);
  }
  assert.match(CSS, /\.float-tools \.ft\.on \{/, '高亮复用现有 .ft.on');
});

// ---------------------------------------------------------------------------
// 源码契约：view2d 的 2D 绘制、采样预览、选点拦截（不改 model.pos）
// ---------------------------------------------------------------------------

test('view2d：预览采样只替换绘制坐标，不改 marker.pos；图标 / 朝向 / 标签 / 命中垫同组跟中心走', () => {
  assert.match(VIEW2D, /from '\.\.\/shared\/patrol-route\.js'/);
  assert.match(VIEW2D, /samplePatrolRoute\(/);
  assert.match(VIEW2D, /const walking = patrolSamples\.get\(marker\.id\) \|\| null;/);
  assert.match(VIEW2D, /const s = walking \? worldToScreen\(walking\.x, walking\.y\) : worldToScreen\(pos\[0\], pos\[1\]\);/);
  // s 同时喂给图标 / 命中垫 / 朝向箭头 / 选中圈（现在的 paintMarkers 全用 s[0], s[1]）
  const paint = between(VIEW2D, 'function paintMarkers(sel, setKeys) {', 'function facingArrowMarkup(');
  assert.match(paint, /markerIconArt\(markerIconModel\(marker\), marker, s\[0\], s\[1\]/);
  assert.match(paint, /class="s2-marker-hit" cx="' \+ s\[0\]\.toFixed\(1\) \+ '" cy="' \+ s\[1\]\.toFixed\(1\)/);
  assert.match(paint, /facingArrowMarkup\(s\[0\], s\[1\], facing, style\.color, arrowStart, active, view\.zoom\)/);
  assert.match(paint, /s2-marker-active" cx="' \+ s\[0\]\.toFixed\(1\)/);
  assert.match(paint, /const facing = markerFacingOf\(marker\);/);
  assert.match(paint, /const facing = walking\.angle;/, '预览时朝向箭头跟着运动方向（回程反向）');
  assert.doesNotMatch(VIEW2D, /marker\.pos\s*=/, '预览绝不改 model.pos');
  assert.doesNotMatch(VIEW2D, /model\.pos\s*=|doc\.birdseye\.markers\.find[^\n]*\.pos\s*=/, '不改 doc');
  // 旧波次常驻字已并入内容文字；内容文字同样跟预览采样点走（不留在原地成重影）
  const enc = between(VIEW2D, 'function paintEncounters(sel) {', '/** 批 5');
  assert.doesNotMatch(enc, /'波 ' \+ marker\.wave/);
  const labels = between(VIEW2D, 'function paintContentLabels(sel, setKeys) {', 'function render(mode');
  assert.match(labels, /patrolSamples\.get\(item\.ref\.id\)/);
  assert.match(labels, /walking \? worldToScreen\(walking\.x, walking\.y\) : worldToScreen\(item\.pos\[0\], item\.pos\[1\]\)/);
});

test('view2d：setPatrolPreview 起 rAF（不可用退回 setTimeout）/ 停表清 handle / 幂等；只重绘 2D 不调快照', () => {
  assert.match(VIEW2D, /setPatrolPreview\(enabled\)/);
  assert.match(VIEW2D, /requestAnimationFrame\(/);
  assert.match(VIEW2D, /cancelAnimationFrame\(patrolFrame\)/);
  assert.match(VIEW2D, /setTimeout\(\(\) => \{/);
  assert.match(VIEW2D, /clearTimeout\(patrolFrame\)/);
  assert.match(VIEW2D, /patrolFrame = 0;/);
  const setter = between(VIEW2D, 'setPatrolPreview(enabled) {', 'patrolPreviewActive()');
  assert.match(setter, /if \(next === patrolPreviewOn\) return patrolPreviewOn;/, '重复同状态不重起表');
  assert.match(setter, /stopPatrolFrames\(\);/);
  assert.match(setter, /patrolSamples = new Map\(\);/);
  assert.match(setter, /render\(\);/);
  assert.match(setter, /schedulePatrolFrame\(\);/);
  const view = between(VIEW2D, 'export function createView2d(', 'return {\n    /** 换主题');
  assert.doesNotMatch(view, /\bsnapshot\s*\(|\bcommitEdit\s*\(/, 'view2d 不碰主控编辑 / 快照');
  // 采样每帧由 render 重算（同一帧数据）
  assert.match(VIEW2D, /computeLayout\(mode\);\n    refreshPatrolSamples\(\);\n    const parts = \[\];/);
  // 路径画法：loop 闭合折线、pingpong 开放 + 虚线 + 末端回头标；航点编号
  assert.match(VIEW2D, /const drawn = mode === 'loop' \? pts\.concat\(\[pts\[0\]\]\) : pts;/);
  assert.match(VIEW2D, /class="s2-patrol-line ' \+ mode/);
  assert.match(VIEW2D, /patrolArrowMarkup\(a, b, active, routeColor\)/);
  assert.match(VIEW2D, /patrolTurnMarkup\(pts, active, routeColor\)/);
  assert.match(VIEW2D, /class="s2-patrol-point'/);
  assert.match(VIEW2D, /data-patrol-index="' \+ i \+ '"/);
  assert.match(VIEW2D, /class="s2-patrol-mode-label"/);
  assert.match(CSS, /\.s2-patrol-line\.loop \{ stroke-dasharray: none; \}/);
  assert.match(CSS, /\.s2-patrol-line\.pingpong \{ stroke-dasharray: 6 4; \}/);
  assert.match(CSS, /\.s2-patrol-line\.active \{/);
});

test('view2d 选点：pointerdown 先处理选点（在 gizmo / 量尺 / 工具 / 选中拖动之前），dblclick 不误触双击选中', () => {
  assert.match(VIEW2D, /if \(patrolPicking && event\.button === 0\) \{/);
  assert.match(VIEW2D, /if \(callbacks\.onPatrolPick\) callbacks\.onPatrolPick\(\[wx, wy\]\);/);
  const down = between(VIEW2D, "svg.addEventListener('pointerdown', (event) => {", "svg.addEventListener('pointermove'");
  const pickAt = down.indexOf('if (patrolPicking && event.button === 0)');
  const gizmoAt = down.indexOf('const gizmoHit = event.button === 0');
  const toolAt = down.indexOf('if (tool && event.button === 0)');
  const selectAt = down.indexOf('callbacks.onSelect(');
  assert.ok(pickAt >= 0 && pickAt < gizmoAt && pickAt < toolAt && pickAt < selectAt, '选点分支排在其它命中之前');
  const pickBranch = down.slice(pickAt, down.indexOf('// 坐标轴 gizmo', pickAt));
  assert.match(pickBranch, /return;/, '选点 branch 直接 return，不进拖动 / 框选');
  assert.match(VIEW2D, /if \(patrolPicking\) \{ event\.preventDefault\(\); return; \}/, '双击不触发 onDblClick');
  assert.match(VIEW2D, /setPatrolPicking\(markerId\)/);
  assert.match(VIEW2D, /patrolPicking = id;/);
  // 路线工具（放节点 / 拉线）激活时同样是十字光标。
  assert.match(VIEW2D, /svg\.style\.cursor = \(patrolPicking \|\| routeTool\.active \|\| \(measure && measure\.on\) \|\| tool\) \? 'crosshair' : '';/);
});

// ---------------------------------------------------------------------------
// 源码契约：main 的停表接线 / 选点状态机 / 右栏 action 处理
// ---------------------------------------------------------------------------

test('main：commitEdit / undo / redo 都调 stopPatrolPreview；只点击选中拍的 snapshot 不停预览', () => {
  const body = (name) => between(MAIN, `function ${name}(`, '\n}\n');
  for (const name of ['commitEdit', 'undo', 'redo']) {
    assert.match(body(name), /stopPatrolPreview\(\);/, `${name} 开头要停预览`);
  }
  assert.doesNotMatch(body('snapshot'), /stopPatrolPreview\(\);/,
    'pointerdown 选中就会 snapshot，此时还没发生场景编辑，不能误关预览');
  const stop = between(MAIN, 'function stopPatrolPreview() {', '\n}\n');
  assert.match(stop, /state\.patrolPreview = false;/);
  assert.match(stop, /view2d\.setPatrolPreview\(false\)/);
  assert.match(stop, /syncPatrolPreviewButton\(\)/);
  // 直接编辑分支也停（绕过 snapshot / commitEdit 的那些刷新链）
  for (const name of ['applyPlanGeometry', 'applyLedgePlan', 'applyOpeningPlan', 'applyCutGeometry',
    'applyGeometry', 'applyPathEdit', 'applyAxisDrag', 'applyDecorRotation', 'rotateSelectionBy']) {
    assert.match(body(name), /stopPatrolPreview\(\);/, name);
  }
  // 换关卡无条件重置预览 + 选点
  const load = between(MAIN, 'function loadLevel(', '\n  state.doc = payload.doc;');
  assert.match(load, /stopPatrolPreview\(\);/);
  assert.match(load, /endPatrolPick\(\{ silent: true \}\);/);
  assert.match(MAIN, /const was = Boolean\(state\.patrolPreview\);/, 'stopPatrolPreview 幂等（状态量判断）');
  const commit2d = between(MAIN, 'onCommit: () => {', 'onMeasurePoint:');
  assert.match(commit2d, /snap === JSON\.stringify\(state\.doc\)/, '2D 仅点击选中：文档没变时撤空快照');
  assert.match(commit2d, /if \(unchanged\) \{[\s\S]*?state\.history\.pop\(\);[\s\S]*?return;/, '不标未保存、不误关预览');
});

test('main：按钮状态只读 state.patrolPreview；开启前查有效路线，3D 先切 2D；无路线不点亮', () => {
  assert.match(MAIN, /const patrolBtn = \$\('btnPatrolPreview'\);/);
  assert.match(MAIN, /patrolBtn\.classList\.toggle\('on', Boolean\(state\.patrolPreview\)\);/);
  assert.match(MAIN, /patrolBtn\.setAttribute\('aria-pressed', state\.patrolPreview \? 'true' : 'false'\);/);
  const toggle = between(MAIN, 'function togglePatrolPreview() {', '\n}\n');
  assert.match(toggle, /if \(state\.patrolPreview\) \{[\s\S]*?stopPatrolPreview\(\);[\s\S]*?return;/);
  assert.match(toggle, /const count = patrolRouteCount\(\);/);
  assert.match(toggle, /if \(!count\) \{[\s\S]*?stopPatrolPreview\(\);[\s\S]*?return;/, '没有路线不进入开启态');
  assert.match(toggle, /if \(state\.view !== '2d'\) setView\('2d'\);/);
  assert.match(toggle, /state\.patrolPreview = true;/);
  assert.match(toggle, /view2d\.setPatrolPreview\(true\);/);
  assert.match(MAIN, /function patrolRouteCount\(\) \{[\s\S]*?isAnimatablePatrol\(patrolPointsWithOrigin\(marker\.path, marker\.pos\), marker\.patrolMode\)/);
  // 左下操作条的 action 接到 toggle
  const bar = between(MAIN, '  // 编辑操作条（左下角', '\n  // 右栏\n');
  assert.match(bar, /if \(action === 'patrol-preview'\) \{ togglePatrolPreview\(\); return; \}/);
});

test('main：选点状态机 —— 进 / 退、Enter / Esc、换选中 / 换视图 / 换页签 / 换关卡都退出；点击走追加并 commitEdit', () => {
  assert.match(MAIN, /onPatrolPick: \(point\) => addPatrolPickPoint\(point\)/);
  const add = between(MAIN, 'function addPatrolPickPoint(point) {', '\n}\n');
  assert.match(add, /if \(!marker \|\| state\.patrolPicking !== marker\.id\) return;/);
  assert.match(add, /applyPatrolPathChange\(\(item\) => addPatrolPoint\(item\.path, point, item\.pos\)\)/);
  const change = between(MAIN, 'function applyPatrolPathChange(compute, okMessage) {', '\n}\n');
  assert.match(change, /snapshot\(\);/);
  assert.match(change, /const nextPath = out\.path\.length \? patrolPointsWithOrigin\(out\.path, marker\.pos\) : \[\];/);
  assert.match(change, /setMarkerPatrolPath\(state\.doc, marker\.id, nextPath\)/);
  assert.match(change, /commitEdit\(\);\n  renderAll\(\);/);
  // 选点期间换选中 / 换视图 / 换页签都退出（只在 state.selection 不再是该 marker 时）
  const syncSel = between(MAIN, 'function syncSelectionViews() {', '\nfunction setFocusedSelection(');
  assert.match(syncSel, /if \(state\.patrolPicking && !patrolPickStillValid\(\)\) \{\s*\n?\s*endPatrolPick\(\{ silent: true \}\);/);
  assert.match(MAIN, /function patrolPickStillValid\(\) \{[\s\S]*?state\.selection\.id === state\.patrolPicking[\s\S]*?isMonsterMarker\(marker\)/);
  const focus = between(MAIN, 'function setFocusedSelection(ref) {', '\n}\n');
  assert.match(focus, /if \(state\.patrolPicking && !patrolPickStillValid\(\)\) endPatrolPick\(\{ silent: true \}\);/,
    '焦点被直接换走 / 删除（未走 syncSelectionViews 的分支）也退出选点');
  assert.match(MAIN, /function setStage\(no\) \{\n  if \(state\.patrolPicking\) endPatrolPick\(\{ silent: true \}\);/);
  assert.match(MAIN, /function setView\(view\) \{[\s\S]{0,160}if \(state\.patrolPicking\) endPatrolPick\(\{ silent: true \}\);/);
  assert.match(MAIN, /state\.patrolPicking && !typing && !state\.modals\.length && !state\.palette\.open\s*\n?\s*&& \(event\.key === 'Enter' \|\| event\.key === 'Escape'\)/);
  assert.match(MAIN, /endPatrolPick\(\);\n      toast\('已完成巡逻选点'/);
  // 选点开始会取消量尺 / 工具并切 2D
  const start = between(MAIN, 'function startPatrolPick() {', '\n}\n');
  assert.match(start, /if \(state\.view !== '2d'\) setView\('2d'\);/);
  assert.match(start, /if \(state\.tool\) cancelTool\(\);/);
  assert.match(start, /if \(state\.measure\.on\) setMeasureMode\(false, \{ silent: true \}\);/);
  assert.match(start, /state\.patrolPicking = marker\.id;/);
  assert.match(start, /view2d\.setPatrolPicking\(marker\.id\)/);
  // 右栏各 action（稳定名 + data-index）
  for (const action of ['patrol-pick-toggle', 'patrol-undo-point', 'patrol-clear',
    'patrol-remove-point', 'patrol-move-up', 'patrol-move-down']) {
    assert.match(MAIN, new RegExp(`action === '${action}'`), action);
  }
  assert.match(MAIN, /removePatrolWaypoint\(target\.dataset\.index\)/);
  assert.match(MAIN, /movePatrolWaypoint\(target\.dataset\.index, -1\)/);
  assert.match(MAIN, /movePatrolWaypoint\(target\.dataset\.index, 1\)/);
  // 量尺 / 武装工具与选点互斥
  assert.match(MAIN, /if \(next && state\.patrolPicking\) endPatrolPick\(\{ silent: true \}\);\n  state\.measure\.on = next;/);
  assert.match(MAIN, /if \(next && state\.patrolPicking\) endPatrolPick\(\{ silent: true \}\);\n  state\.tool = next/);
});

// ---------------------------------------------------------------------------
// 源码契约 + 真实渲染：panels 巡逻区（选点按钮 / 点表 / 重排按钮 / 旧文本折叠）
// ---------------------------------------------------------------------------

test('panels：encounter 右栏有「巡逻路径」区：方式下拉、选点 / 完成选点、点表 data-index、上移下移删除、撤销上一点、清空、旧文本折叠', () => {
  assert.match(PANELS, /function patrolEditorHtml\(ctx, marker, modeSpec\)/);
  assert.match(PANELS, /<h3>巡逻路径/);
  assert.match(PANELS, /data-patrol-editor="' \+ esc\(markerId\) \+ '"/);
  assert.match(PANELS, /data-action="patrol-pick-toggle"/);
  assert.match(PANELS, /data-action="patrol-undo-point"/);
  assert.match(PANELS, /data-action="patrol-clear"/);
  assert.match(PANELS, /data-action="patrol-move-up" data-index="' \+ index/);
  assert.match(PANELS, /data-action="patrol-move-down" data-index="' \+ index/);
  assert.match(PANELS, /data-action="patrol-remove-point" data-index="' \+ index/);
  assert.match(PANELS, /<ol class="patrol-waypoints" data-patrol-waypoints="/);
  assert.match(PANELS, /<details class="patrol-patrol-manual"|<details class="patrol-manual">/);
  assert.match(PANELS, /<summary>手动输入路线文本（旧口径）<\/summary>/);
  // 实际渲染：fixture M5 投放点自身（44,0）固定在首行 + 老数据的 3 个航点 → 共 4 个点
  const doc = fixture();
  const model = buildModel(doc);
  const ctx = (id, extra = {}) => ({
    model, doc, selection: { type: 'marker', id },
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' }, ...extra,
  });
  let html = sideHtml(ctx('M5'));
  assert.match(html, /<h3>巡逻路径/);
  assert.match(html, /data-action="set-marker-field" data-field="patrolMode"/, '巡逻方式复用现有下拉（同字段）');
  assert.match(html, /value="loop" selected|value="pingpong" selected|<select data-action="set-marker-field" data-field="patrolMode"/);
  assert.match(html, /data-action="patrol-pick-toggle"[^>]*>继续在地图上选点</);
  assert.match(html, /起点 = 投放点自身 · 共 4 个点/);
  assert.match(html, /路线长 30\.87 m/);
  for (const i of [0, 1, 2, 3]) {
    assert.match(html, new RegExp(`data-patrol-waypoint="${i}"`));
  }
  for (const i of [1, 2, 3]) {
    assert.match(html, new RegExp(`data-action="patrol-remove-point" data-index="${i}"`));
  }
  assert.doesNotMatch(html, /data-action="patrol-remove-point" data-index="0"/, '投放点自身固定为起点，不能删');
  assert.match(html, /data-patrol-origin="1"[^>]*data-x="44" data-y="0"/);
  assert.match(html, /1 · 起点（投放点） x=44, y=0/);
  assert.match(html, /2 · x=40, y=-4/);
  assert.match(html, /3 · x=46, y=4/);
  assert.match(html, /4 · x=52, y=0/);
  assert.match(html, /data-action="patrol-move-up" data-index="1"[^>]*disabled/, '紧跟起点的第 1 个航点不能上移盖过起点');
  assert.match(html, /data-action="patrol-move-down" data-index="3"[^>]*disabled/, '最后一个不能下移');
  assert.match(html, /data-action="patrol-move-up" data-index="2"(?![^>]*disabled)/, '后面的航点可以上移');
  assert.match(html, /data-action="set-marker-field" data-field="path"/, '旧文本输入仍在（收在折叠里）');
  assert.match(html, /value="40,-4；46,4；52,0"/, '旧文本回填同一份 path');
  assert.match(html, /<details class="patrol-manual"><summary>/);
  // 旧文本输入排在巡逻方式之后（专用区在上、旧入口收在后面）
  assert.ok(html.indexOf('data-field="patrolMode"') < html.indexOf('data-field="path"'));

  // 选点态：按钮变「完成选点」+ aria-pressed=true + 提示
  html = sideHtml(ctx('M5', { patrolPick: 'M5' }));
  assert.match(html, /data-action="patrol-pick-toggle" aria-pressed="true"[^>]*>完成选点</);
  assert.match(html, /class="patrol-picking-tip"/);
  // 有路径但还没在选点：按钮文字「继续在地图上选点」
  assert.match(sideHtml(ctx('M5', { patrolPick: '' })), /data-action="patrol-pick-toggle"[^>]*>继续在地图上选点</);

  // 只有投放点自己（path 首点与投放点重合 / 只有它）：只一行固定起点，不显示路线长
  const one = fixture();
  const m5 = one.birdseye.markers.find((m) => m.id === 'M5');
  m5.path = [[44, 0]];
  m5.patrolMode = 'pingpong';
  const oneHtml = sideHtml({ ...ctx('M5'), model: buildModel(one), doc: one });
  assert.match(oneHtml, /1 · 起点（投放点） x=44, y=0/);
  assert.match(oneHtml, /起点 = 投放点自身。点「在地图上选点」/);
  assert.doesNotMatch(oneHtml, /路线长 /);
  assert.match(oneHtml, /value="pingpong" selected/);
  assert.match(oneHtml, /data-patrol-mode="pingpong"/);
  assert.doesNotMatch(oneHtml, /data-action="patrol-remove-point" data-index="0"/);
  assert.match(oneHtml, /data-action="patrol-pick-toggle"[^>]*>在地图上选点</);

  // 空路径：空表文案 + 撤销上一点 / 清空按钮置灰
  const none = fixture();
  delete none.birdseye.markers.find((m) => m.id === 'M5').path;
  const noneHtml = sideHtml({ ...ctx('M5'), model: buildModel(none), doc: none });
  assert.match(noneHtml, /1 · 起点（投放点） x=44, y=0/);
  assert.match(noneHtml, /data-action="patrol-undo-point"[^>]*disabled/);
  assert.match(noneHtml, /data-action="patrol-clear"[^>]*disabled/);
  assert.match(noneHtml, /data-action="patrol-pick-toggle"[^>]*>在地图上选点</);

  // 非 encounter 的标记（例如收集 / 出生点）不会冒出巡逻路径区
  const col = one.birdseye.markers.find((m) => m.kind === 'collect');
  const colHtml = sideHtml({ ...ctx(col.id), model: buildModel(one), doc: one });
  assert.doesNotMatch(colHtml, /data-patrol-editor=/);
  // 预览中徽标
  assert.match(sideHtml(ctx('M5', { patrolPreview: true })), /patrol-preview-badge">预览中</);
});

test('CSS：巡逻路径 / 航点 / 右栏巡逻区都有主题变量样式（不写死色值、不写 px 字号）', () => {
  for (const sel of ['.s2-patrol-route', '.s2-patrol-line', '.s2-patrol-point-dot', '.s2-patrol-point-no',
    '.patrol-panel', '.patrol-waypoints', '.patrol-waypoint', '.patrol-manual']) {
    assert.ok(CSS.includes(sel), '缺样式：' + sel);
  }
  const patrolCss = CSS.slice(CSS.indexOf('/* 巡逻路径（2D）'), CSS.indexOf('.s2-underlay, .s2-overlay-labels'));
  assert.doesNotMatch(patrolCss, /#[0-9a-fA-F]{3,8}\b/, '巡逻画布样式不写死颜色（颜色走 palette / 主题变量）');
  assert.doesNotMatch(patrolCss, /font(?:-size)?:\s*[^;]*\d+px/, '字号用 --fs-* 变量');
  assert.match(CSS, /\.patrol-waypoint-text \{ font-family: var\(--mono\); white-space: nowrap; \}/);
});

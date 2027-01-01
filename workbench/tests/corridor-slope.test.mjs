// TASK-019：通道起草自由方向 + 每段坡度（角度 / 爬升高度）换算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  MAX_SLOPE_DEG, draftPoint, segmentSlope, slopeFromAngle, angleFromRise, applySegmentSlope,
} from '../src/shared/corridor-slope.js';
import {
  createCorridor, findTool, normalizeCorridorPath, corridorSegments, setCorridorSegmentSlope,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '通道坡度', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: 3, ...extra };
}

function rises(path) {
  const out = [];
  for (let i = 1; i < path.length; i += 1) {
    out.push(Number(path[i][2]) - Number(path[i - 1][2]));
  }
  return out;
}

// ---------------- 起草：自由方向 / Shift 锁正交 ----------------

test('draftPoint：自由方向不做任何轴约束，只按步长吸附', () => {
  const out = draftPoint([3.37, 1.02], [0, 0], 0.1, false);
  assert.deepEqual(out, [3.4, 1.0]);
  const noStep = draftPoint([3.3712, 1.0249], [0, 0], 0, false);
  assert.deepEqual(noStep, [3.371, 1.025]);
});

test('draftPoint：lockOrtho 且有 prev 时锁回正交（|dx| >= |dy| 取 x 轴）', () => {
  assert.deepEqual(draftPoint([3.37, 1.02], [0, 0], 0, true), [3.37, 0]);
  assert.deepEqual(draftPoint([1.02, 3.37], [0, 0], 0, true), [0, 3.37]);
  assert.deepEqual(draftPoint([3.37, 1.02], [0, 0], 0.5, true), [3.5, 0]);
});

test('draftPoint：没有 prev 时不锁正交；返回新数组，不改入参', () => {
  const raw = [1.234, 5.678];
  const prev = [0, 0];
  const out = draftPoint(raw, null, 0, true);
  assert.deepEqual(out, [1.234, 5.678]);
  assert.notEqual(out, raw);
  draftPoint(raw, prev, 0, true);
  assert.deepEqual(raw, [1.234, 5.678]);
  assert.deepEqual(prev, [0, 0]);
});

test('draftPoint：step 为 null / undefined 时不吸附', () => {
  assert.deepEqual(draftPoint([2.2222, 3.3333], null, null, false), [2.222, 3.333]);
  assert.deepEqual(draftPoint([2.2222, 3.3333], null, undefined, false), [2.222, 3.333]);
});

// ---------------- 坡度换算 ----------------

test('segmentSlope：run / rise / angleDeg', () => {
  const s = segmentSlope([0, 0, 1], [3, 4, 2]);
  assert.equal(s.run, 5);
  assert.equal(s.rise, 1);
  assert.ok(Math.abs(s.angleDeg - angleFromRise(5, 1)) < 1e-12);
  const flat = segmentSlope([0, 0], [2, 0]);
  assert.equal(flat.run, 2);
  assert.equal(flat.rise, 0);
  assert.equal(flat.angleDeg, 0);
});

test('slopeFromAngle / angleFromRise 互逆，且 0° 为 0', () => {
  assert.equal(slopeFromAngle(10, 0), 0);
  const rise = slopeFromAngle(10, 20);
  assert.ok(Math.abs(angleFromRise(10, rise) - 20) < 1e-9);
  assert.ok(Math.abs(slopeFromAngle(10, 44) - 10 * Math.tan((44 * Math.PI) / 180)) < 1e-12);
  assert.equal(MAX_SLOPE_DEG, 44);
});

// ---------------- applySegmentSlope：输入校验 ----------------

test('applySegmentSlope：路径太短 / 段号越界 / 非整数段号', () => {
  assert.equal(applySegmentSlope([[0, 0]], 0, { kind: 'angle', value: 5 }).ok, false);
  assert.equal(applySegmentSlope(null, 0, { kind: 'angle', value: 5 }).reason, '通道路径至少两个点');
  const p = [[0, 0, 0], [5, 0, 0]];
  assert.equal(applySegmentSlope(p, -1, { kind: 'angle', value: 5 }).reason, '没有这一段');
  assert.equal(applySegmentSlope(p, 1, { kind: 'angle', value: 5 }).reason, '没有这一段');
  assert.equal(applySegmentSlope(p, 0.5, { kind: 'angle', value: 5 }).reason, '没有这一段');
});

test('applySegmentSlope：值不是有限数 / 水平长度为 0', () => {
  const p = [[0, 0, 0], [5, 0, 0]];
  assert.equal(applySegmentSlope(p, 0, { kind: 'angle', value: Number.NaN }).reason, '不是有效数字');
  assert.equal(applySegmentSlope(p, 0, { kind: 'angle', value: Infinity }).reason, '不是有效数字');
  assert.equal(applySegmentSlope(p, 0, { kind: 'angle', value: '5' }).reason, '不是有效数字');
  assert.equal(applySegmentSlope(p, 0, null).reason, '不是有效数字');
  const zero = [[1, 1, 0], [1, 1, 0]];
  assert.equal(applySegmentSlope(zero, 0, { kind: 'angle', value: 5 }).reason, '这一段没有水平长度');
});

// ---------------- applySegmentSlope：角度 / 爬升 ----------------

test('applySegmentSlope：0° 是平面，起点与之前各点不动', () => {
  const p = [[0, 0, 1], [10, 0, 1], [20, 0, 1]];
  const out = applySegmentSlope(p, 1, { kind: 'angle', value: 0 });
  assert.equal(out.ok, true);
  assert.deepEqual(out.path[0], [0, 0, 1]);
  assert.deepEqual(out.path[1], [10, 0, 1]);
  assert.equal(out.path[2][2], 1);
});

test('applySegmentSlope：+44° 接受、44.1° 拒绝；-44° 接受、-44.1° 拒绝', () => {
  const p = [[0, 0, 0], [10, 0, 0]];
  const up = applySegmentSlope(p, 0, { kind: 'angle', value: 44 });
  assert.equal(up.ok, true);
  assert.ok(Math.abs(up.path[1][2] - 10 * Math.tan((44 * Math.PI) / 180)) < 1e-9);
  const down = applySegmentSlope(p, 0, { kind: 'angle', value: -44 });
  assert.equal(down.ok, true);
  assert.ok(down.path[1][2] < 0);
  const over = applySegmentSlope(p, 0, { kind: 'angle', value: 44.1 });
  assert.equal(over.ok, false);
  assert.match(over.reason, /44/);
  const under = applySegmentSlope(p, 0, { kind: 'angle', value: -44.1 });
  assert.equal(under.ok, false);
  assert.match(under.reason, /44/);
});

test('applySegmentSlope：爬升高度超 44° 拒绝，未超接受', () => {
  const p = [[0, 0, 0], [10, 0, 0]];
  const maxRise = 10 * Math.tan((44 * Math.PI) / 180);
  assert.equal(applySegmentSlope(p, 0, { kind: 'rise', value: maxRise }).ok, true);
  assert.equal(applySegmentSlope(p, 0, { kind: 'rise', value: -maxRise }).ok, true);
  assert.equal(applySegmentSlope(p, 0, { kind: 'rise', value: maxRise + 0.01 }).ok, false);
  assert.equal(applySegmentSlope(p, 0, { kind: 'rise', value: -maxRise - 0.01 }).ok, false);
});

test('applySegmentSlope：改某段只挪后面各点，后续段坡度不变', () => {
  const p = [[0, 0, 0], [10, 0, 1], [20, 0, 3], [30, 0, 6]];
  const before = rises(p);
  const out = applySegmentSlope(p, 0, { kind: 'rise', value: 2 });
  assert.equal(out.ok, true);
  assert.deepEqual(out.path.map((pt) => pt[2]), [0, 2, 4, 7]);
  const after = rises(out.path);
  assert.equal(after[0], 2);
  assert.deepEqual(after.slice(1), before.slice(1));
});

test('applySegmentSlope：改中间段，前面各点与前面段坡度不变', () => {
  const p = [[0, 0, 1], [10, 0, 2], [20, 0, 5], [30, 0, 5]];
  const out = applySegmentSlope(p, 1, { kind: 'angle', value: 10 });
  assert.equal(out.ok, true);
  assert.deepEqual(out.path[0], [0, 0, 1]);
  assert.deepEqual(out.path[1], [10, 0, 2]);
  assert.ok(Math.abs(rises(out.path)[0] - 1) < 1e-9);
  assert.ok(Math.abs(rises(out.path)[2] - 0) < 1e-9);
});

test('applySegmentSlope：不改入参，返回新数组；缺 z 按 0 处理不产 NaN', () => {
  const p = [[0, 0], [10, 0], [20, 0]];
  const copy = JSON.parse(JSON.stringify(p));
  const out = applySegmentSlope(p, 0, { kind: 'angle', value: 20 });
  assert.equal(out.ok, true);
  assert.deepEqual(p, copy);
  assert.notEqual(out.path, p);
  assert.ok(Number.isFinite(out.path[1][2]));
  assert.ok(Number.isFinite(out.path[2][2]));
  assert.ok(Number.isFinite(out.path[1][0]) && Number.isFinite(out.path[1][1]));
});

// ---------------- setCorridorSegmentSlope：数据层 ----------------

function corridorDoc(path = [[2, 5], [12, 5], [12, 12]]) {
  const doc = blankDoc();
  const res = createCorridor(doc, path, ctx({ width: 2.4 }));
  assert.equal(res.ok, true);
  return { doc, tool: res.tool };
}

test('setCorridorSegmentSlope：改坡度不动 tool.z，路径与后续段保持一致', () => {
  const { doc, tool } = corridorDoc();
  const zBefore = tool.z;
  const out = setCorridorSegmentSlope(doc, tool.id, 0, { kind: 'angle', value: 20 });
  assert.equal(out.ok, true);
  assert.equal(tool.z, zBefore);
  const segs = corridorSegments(tool.path);
  // normalizeCorridorPath 把 z 收到 3 位小数，pitch 允许 0.01° 级误差。
  assert.ok(Math.abs(segs[0].pitch - 20) < 0.01);
  assert.ok(Math.abs(segs[1].pitch) < 1e-6);
  // 改完必须还能过 normalizeCorridorPath
  const again = normalizeCorridorPath(tool.path, AREA, 2.4 / 2 + 0.3, tool.z);
  assert.equal(again.ok, true);
});

test('setCorridorSegmentSlope：非通道 / 越界时不动 tool.path', () => {
  const { doc, tool } = corridorDoc();
  const before = JSON.parse(JSON.stringify(tool.path));
  const bad = setCorridorSegmentSlope(doc, tool.id, 99, { kind: 'angle', value: 10 });
  assert.equal(bad.ok, false);
  assert.deepEqual(tool.path, before);
  const over = setCorridorSegmentSlope(doc, tool.id, 0, { kind: 'angle', value: 60 });
  assert.equal(over.ok, false);
  assert.deepEqual(tool.path, before);
  assert.equal(setCorridorSegmentSlope(doc, 'nope', 0, { kind: 'angle', value: 5 }).reason, '不是通道');
});

// ---------------- view2d / view3d 源码约束（主脑实机探针按这些选择器找） ----------------

test('view2d：坡度输入框的标记与事件隔离', () => {
  const src = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
  assert.ok(src.includes('class="s2-slope" data-tool-id='));
  assert.ok(src.includes('data-slope-index='));
  assert.ok(src.includes('class="s2-slope-input"'));
  assert.ok(src.includes('data-slope-kind="angle"'));
  assert.ok(src.includes('data-slope-kind="rise"'));
  assert.ok(src.includes('step="0.5"'));
  assert.ok(src.includes('step="0.05"'));
  assert.ok(src.includes('.s2-slope-input[data-slope-kind='));
  for (const type of ['pointerdown', 'pointerup', 'click', 'dblclick', 'keyup']) {
    assert.ok(src.includes("'" + type + "'"), '缺少事件隔离：' + type);
  }
  assert.ok(src.includes('callbacks.onSegmentSlope('));
  assert.ok(src.includes('input.addEventListener(\'change\''));
  assert.ok(!/function orthoPoint/.test(src), 'view2d 不该再有本地 orthoPoint');
  assert.ok(src.includes('isAxisAlignedRing('), '闭合多边形拖顶点：正交时保持正交，带斜边时自由拖');
  assert.ok(src.includes('双击 / Enter 闭合'), '闭合提示还在');
  assert.ok(src.includes('paintSlopeInputs()') && src.includes('wireSlopeInputs()'));
});

test('view3d：起草改用 draftPoint，无本地 orthoPoint', () => {
  const src = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
  assert.ok(src.includes("from '../shared/corridor-slope.js'"));
  assert.ok(!/function orthoPoint/.test(src), 'view3d 不该再有本地 orthoPoint');
  // 起草点一律走共享 draftPoint（第四参只管「要不要锁正交」：只有 Shift 会锁）
  // 2026-12-13：起点可以来自「第一点点中的构件」的命中点（raw），没点中才是层平面上的 start。
  assert.ok(src.includes('draftPoint(raw, null, 0.1, '), '起点走 draftPoint（命中点 / 层平面点）');
  assert.ok(src.includes('draftPoint(start, prev, 0.1, '));
  assert.ok(src.includes('draftPoint(now, prev, 0.1, '));
  assert.ok(!src.includes('tool.closed'), '自定义房间不再强制正交（任意角度多边形）');
});

test('setCorridorSegmentSlope：爬升高度输入同样生效，z 从 0 起算', () => {
  const { doc, tool } = corridorDoc([[2, 5], [12, 5]]);
  const out = setCorridorSegmentSlope(doc, tool.id, 0, { kind: 'rise', value: 1.5 });
  assert.equal(out.ok, true);
  assert.ok(Math.abs(Number(tool.path[1][2]) - 1.5) < 1e-9);
  assert.equal(Number(tool.path[0][2]), 0);
  assert.equal(tool.z, 0);
  assert.equal(findTool(doc, tool.id).type, 'corridor');
});

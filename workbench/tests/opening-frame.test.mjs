// 窗户横向缩放（2026-12-12 用户口径：房间墙上的窗要能直接横向拖宽）：
// ① 2D 只给窗户两个沿墙手柄（门仍只有拖动，窗户不再走 8 个包围盒手柄）；
// ② 拖哪端，那端跟手、另一端原地不动；宽度下限 0.4 m；
// ③ 写回走 resizeOpeningPlan（宽 + 沿墙位置），不经过轴对齐包围盒 ——
//    斜墙上的窗按「沿墙」算，不会被包围盒撑大，窗台板深度与窗高也不跟着变。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createRoom, createPolyRoom, createWindow, findTool, polyRoomSides, resizeOpeningPlan,
} from '../src/shared/leveltools.js';

import {
  OPENING_MIN_WIDTH, OPENING_HANDLE_SIGNS, openingPlanFrame, openingHandleId,
  parseOpeningHandle, resizeOpeningByHandle,
} from '../src/shared/opening-frame.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const MAIN = read('../src/renderer/main.js');

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
// 五边形：右上 / 右下两条斜边（与 polyroom-slant 同一套夹具形状）
const PENT = [[2, 2], [9, 2], [9.8, 6], [4, 7], [2, 5]];

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '窗缩放测试', version: 1 },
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

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

function sillOf(doc, toolId) {
  return doc.birdseye.shapes.find((shape) => shape.tool === toolId && shape.kind === 'window') || null;
}

function sideMid(side) {
  return [
    side.frame.origin[0] + (side.frame.u[0] * side.frame.length) / 2,
    side.frame.origin[1] + (side.frame.u[1] * side.frame.length) / 2,
  ];
}

// ---------- 纯函数 ----------

test('手柄编号：oh:-1 / oh:1，别的手柄（含窄檐 lh:…）不认', () => {
  assert.deepEqual(OPENING_HANDLE_SIGNS, [-1, 1], '只有左右两个横向手柄');
  assert.equal(openingHandleId(-1), 'oh:-1');
  assert.equal(openingHandleId(1), 'oh:1');
  assert.deepEqual(parseOpeningHandle('oh:-1'), { along: -1 });
  assert.deepEqual(parseOpeningHandle('oh:1'), { along: 1 });
  assert.equal(parseOpeningHandle('oh:0'), null);
  assert.equal(parseOpeningHandle('lh:1:0'), null, '窄檐手柄不是窗手柄');
  assert.equal(parseOpeningHandle('e'), null);
  assert.equal(parseOpeningHandle(null), null);
});

test('拖 +1 手柄：宽度跟手、-1 那一端原地不动（中心挪一半）', () => {
  const frame = { center: [4, 2.15], u: [1, 0], v: [0, 1], width: 1.2, depth: 0.4 };
  // 抓右端（原在 4.6）拖到 6.6：宽 1.2 → 3.2，中心 4 → 5
  const plan = resizeOpeningByHandle(frame, 'oh:1', [6.6, 2.15], 0);
  near(plan.width, 3.2, 1e-6, '宽 +2');
  near(plan.center[0], 5, 1e-6, '中心挪一半');
  near(plan.center[0] - plan.width / 2, 3.4, 1e-6, '没抓的那一端（3.4）不动');
});

test('拖 -1 手柄：另一端同样不动，往回拖不会变负', () => {
  const frame = { center: [4, 2.15], u: [1, 0], v: [0, 1], width: 1.2, depth: 0.4 };
  const plan = resizeOpeningByHandle(frame, 'oh:-1', [1.4, 2.15], 0);
  near(plan.width, 3.2, 1e-6, '宽 +2');
  near(plan.center[0] - plan.width / 2, 1.4, 1e-6, '拖的那端跟手');
  near(plan.center[0] + plan.width / 2, 4.6, 1e-6, '另一端不动');
  // 越过原点继续往里拖：夹到下限 0.4
  const tiny = resizeOpeningByHandle(frame, 'oh:-1', [9, 2.15], 0);
  near(tiny.width, OPENING_MIN_WIDTH, 1e-6, '宽度下限 0.4');
});

test('斜墙上的窗：手柄方向跟着墙走（u 不是世界 x 轴）', () => {
  const frame = { center: [5, 4], u: [0.6, 0.8], v: [-0.8, 0.6], width: 1.2, depth: 0.4 };
  // 沿墙往外 2 m：终点 = center + u * (0.6 + 2)
  const end = [frame.center[0] + frame.u[0] * 2.6, frame.center[1] + frame.u[1] * 2.6];
  const plan = resizeOpeningByHandle(frame, 'oh:1', end, 0);
  near(plan.width, 3.2, 1e-6, '沿墙宽 +2');
  near(plan.center[0], 5 + 0.6, 1e-6, '中心 x 沿墙挪');
  near(plan.center[1], 4 + 0.8, 1e-6, '中心 y 沿墙挪');
});

// ---------- 与工具数据联动 ----------

test('房间北墙上的窗：拖 +1 手柄，窗宽与洞口都跟着变，没拖的那一端不动', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 7 }, ctx()).tool;
  const win = createWindow(doc, [4, 6.85], 'x', ctx()).tool;
  assert.equal(win.host.tool, room.id);
  const before = sillOf(doc, win.id);
  const frame = openingPlanFrame(before.obb);
  assert.ok(frame, '窗台板带 obb → 有沿墙平面基');
  near(frame.width, win.width, 1e-6, '基里的宽 = 工具宽');
  const widthBefore = win.width;
  const leftEnd = frame.center[0] - frame.width / 2;

  const plan = resizeOpeningByHandle(frame, 'oh:1', [frame.center[0] + frame.width / 2 + 1, frame.center[1]], 0);
  const res = resizeOpeningPlan(doc, win.id, plan);
  assert.equal(res.ok, true, res.reason);
  near(findTool(doc, win.id).width, widthBefore + 1, 1e-6, '宽 +1');
  const after = sillOf(doc, win.id);
  const frameAfter = openingPlanFrame(after.obb);
  near(frameAfter.center[0] - frameAfter.width / 2, leftEnd, 1e-6, '没拖的那一端不动');
  near(after.aabb[5], before.aabb[5], 1e-6, '窗台高度不变');
});

test('宽度夹在墙段内：拖到超过墙长也不出墙，仍然挂在同一面墙上', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 7 }, ctx()).tool;
  const win = createWindow(doc, [4, 6.85], 'x', ctx()).tool;
  const res = resizeOpeningPlan(doc, win.id, { width: 500, center: [4, 6.85] });
  assert.equal(res.ok, true, res.reason);
  const width = findTool(doc, win.id).width;
  assert.ok(width <= 8 - 0.05 * 2 + 1e-6, `宽 ${width} 不超过墙长减边距`);
  assert.equal(findTool(doc, win.id).host.tool, room.id, '缩放不脱墙');
});

test('斜墙上的窗拖宽：按沿墙量算，不用包围盒（后者会把窗撑大）', () => {
  const doc = blankDoc();
  const room = createPolyRoom(doc, PENT, ctx()).tool;
  const side = polyRoomSides(room).filter((item) => Math.abs(item.frame.u[0]) > 0.1 && Math.abs(item.frame.u[1]) > 0.1)[0];
  assert.ok(side, '要有一段斜墙');
  const win = createWindow(doc, sideMid(side), 'x', ctx());
  assert.equal(win.ok, true, win.reason);
  assert.equal(win.attached, true);
  const before = sillOf(doc, win.tool.id);
  const frame = openingPlanFrame(before.obb);
  const aabbSpan = before.aabb[1] - before.aabb[0];
  assert.ok(Math.abs(aabbSpan - frame.width) > 0.1,
    `斜窗包围盒 x 跨度 ${aabbSpan.toFixed(2)} 与窗宽 ${frame.width.toFixed(2)} 不一致（所以不能按包围盒缩）`);

  const plan = resizeOpeningByHandle(frame, 'oh:1',
    [frame.center[0] + frame.u[0] * (frame.width / 2 + 1), frame.center[1] + frame.u[1] * (frame.width / 2 + 1)], 0);
  const res = resizeOpeningPlan(doc, win.tool.id, plan);
  assert.equal(res.ok, true, res.reason);
  near(findTool(doc, win.tool.id).width, frame.width + 1, 1e-6, '沿墙宽 +1（按包围盒会多出 0.4 以上）');
  const after = sillOf(doc, win.tool.id);
  const tool = findTool(doc, win.tool.id);
  near(tool.sillDepth, tool.thickness + 0.1, 1e-6, '窗台板深度不动');
  assert.ok(after.obb, '斜墙窗仍是 obb');
});

// ---------- 界面契约 ----------

test('2D：窗户画两个沿墙手柄、拖动走 onOpeningGeometry；门仍只有拖动', () => {
  assert.match(VIEW2D, /const THIN_PART_TOOLS = new Set\(\['door'\]\)/, '8 手柄排除名单只剩门板');
  assert.match(VIEW2D, /for \(const along of OPENING_HANDLE_SIGNS\)/, '窗出两个沿墙手柄');
  assert.match(VIEW2D, /openingHandleId\(along\)/, '窗手柄用 oh: 编号');
  assert.match(VIEW2D, /parseOpeningHandle\(hit\.handle\)/, '按下窗手柄单独处理');
  assert.match(VIEW2D, /resizeOpeningByHandle\(drag\.frame/, '拖动按窗自己的沿墙轴算');
  assert.match(VIEW2D, /callbacks\.onOpeningGeometry/, '交给主控写回');
  assert.match(VIEW2D, /drag\.type === 'opening'/, '松手算一次编辑');
  assert.match(VIEW2D, /openingFrameOfGroup/, '斜墙按窗自己的方向摆手柄');
});

test('主控：applyOpeningPlan 调 resizeOpeningPlan，放不下那一帧不动', () => {
  assert.match(MAIN, /resizeOpeningPlan/, '导入缩放函数');
  assert.match(MAIN, /function applyOpeningPlan\(/, '有写回函数');
  assert.match(MAIN, /onOpeningGeometry: \(ref, plan\) => applyOpeningPlan\(ref, plan\)/, '接上视图回调');
  assert.match(MAIN, /if \(out\.unchanged\) return;/, '放不下时不动数据 / 不标脏');
});

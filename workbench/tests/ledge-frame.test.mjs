// 窄檐挂在斜墙上：檐板按宿主墙的方向走（2026-12-11 用户口径）。
// ① 檐板的朝向 / 尺寸在数据里本来就是围着墙的（obb 的 yaw = 墙的方向），
//    二维按世界轴包围盒画会把 3 × 0.8 的檐板画成 2.69 × 2.69 的方块 —— 这条锁住「按檐板自己画」；
// ② 拖手柄按「沿墙长 / 挑出」两轴算，不再拿包围盒的边长写回宽 / 挑出；
// ③ 檐板必须贴墙：挑出只从墙面往外长，靠墙那一面永远不动。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createWall, createLedge, createPolyRoom, polyRoomSides, findTool, toolUnion,
  resizeLedgePlan, resizeToolToAabb,
} from '../src/shared/leveltools.js';
import { obbAabb } from '../src/shared/obb.js';
import {
  ledgePlanFrame, ledgePlanCorners, resizeLedgeByHandle, parseLedgeHandle,
  LEDGE_MIN_WIDTH, LEDGE_MIN_DEPTH,
} from '../src/shared/ledge-frame.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');

const AREA = { id: 'A1', aabb: [0, 40, 0, 30, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
// 一个带 45° 斜边的四边形（逆时针）：斜边是 (6,6) → (2,2)
const TRAPEZOID = [[2, 2], [10, 2], [10, 6], [6, 6]];

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '窄檐方向测试', version: 1 },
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

function near(actual, expected, tol = 1e-3, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

function ledgeShape(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId && shape.kind === 'ledge')[0];
}

function planSize(shape) {
  const box = obbAabb(shape.obb);
  return [box[1] - box[0], box[3] - box[2]];
}

/** 一面沿 x 的墙（中线 y = 5.2）+ 挑出 +y 的窄檐。 */
function docOnStraightWall() {
  const doc = blankDoc();
  createWall(doc, { x0: 3, x1: 12, y0: 5, y1: 5.4 }, 'x', ctx());
  const ledge = createLedge(doc, [7, 5.6], 'x', ctx()).tool;
  return { doc, ledge };
}

/** 45° 斜边上挂一个窄檐（宿主是自定义房间的斜边）。 */
function docOnSlantWall() {
  const doc = blankDoc();
  const room = createPolyRoom(doc, TRAPEZOID, ctx()).tool;
  const side = polyRoomSides(room).filter(
    (item) => Math.abs(item.frame.u[0]) > 0.1 && Math.abs(item.frame.u[1]) > 0.1,
  )[0];
  assert.ok(side, '要有一段 45° 斜墙');
  const mid = [
    side.frame.origin[0] + (side.frame.u[0] * side.frame.length) / 2,
    side.frame.origin[1] + (side.frame.u[1] * side.frame.length) / 2,
  ];
  const ledge = createLedge(doc, mid, 'x', ctx()).tool;
  assert.equal(ledge.host.tool, room.id, '窄檐挂到斜墙上');
  return { doc, room, side, ledge };
}

test('斜墙上的檐板：数据围着墙（3 × 0.8），世界包围盒却是 2.69 × 2.69 的方块', () => {
  const { doc, ledge } = docOnSlantWall();
  const shape = ledgeShape(doc, ledge.id);
  assert.ok(shape.obb, '檐板带 obb');
  near(shape.obb.size[0], 3, 1e-6, '沿墙长');
  near(shape.obb.size[1], 0.8, 1e-6, '挑出');
  near(Math.abs(shape.obb.yaw) % 90, 45, 0.6, '檐板方向 = 墙的方向');
  const [w, h] = planSize(shape);
  assert.ok(w > 2.5 && h > 2.5, `斜墙上檐板的包围盒确实是个方块（${w.toFixed(2)} × ${h.toFixed(2)}）`);
});

test('二维按檐板自己的投影多边形画（不再按包围盒画方块），选中框也是斜的', () => {
  const start = VIEW2D.indexOf('const OBB_AS_POLYGON');
  const list = VIEW2D.slice(start, VIEW2D.indexOf(');', start) + 2);
  assert.match(list, /'ledge'/, '窄檐要进「按 obb 多边形画」的名单');
  assert.match(VIEW2D, /ledgePlanCorners\(/, '选中框按檐板四角画');
  assert.match(VIEW2D, /ledgeHandleId\(along, across\)/, '8 个手柄按檐板方向摆');
});

test('斜边上的檐板：平面基取檐板自己的方向，宽 / 挑出不等于包围盒', () => {
  const { doc, ledge } = docOnSlantWall();
  const frame = ledgePlanFrame(ledgeShape(doc, ledge.id).obb, ledge.out);
  assert.ok(frame, '有平面基');
  near(frame.width, 3, 1e-6, '宽沿墙');
  near(frame.depth, 0.8, 1e-6, '挑出');
  near(Math.abs(frame.u[0]), Math.SQRT1_2, 0.02, '沿墙方向是 45°');
  const corners = ledgePlanCorners(frame);
  assert.equal(corners.length, 4, '四个角');
  // 四个角组成的檐板是细长条：长边 3、短边 0.8，不是方块
  const len = Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]);
  const depth = Math.hypot(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1]);
  near(len, 3, 1e-3, '长边');
  near(depth, 0.8, 1e-3, '短边');
});

test('斜墙檐板拖挑出边：挑出跟着指针长，贴墙那一面不动', () => {
  const { doc, ledge, side } = docOnSlantWall();
  const frame = ledgePlanFrame(ledgeShape(doc, ledge.id).obb, ledge.out);
  const yaw0 = ledgeShape(doc, ledge.id).obb.yaw;
  // 抓外侧手柄（across = +out），往挑出方向再拖 0.5 m
  const at = frame.out * (frame.depth / 2 + 0.5);
  const outer = [
    frame.center[0] + frame.v[0] * at,
    frame.center[1] + frame.v[1] * at,
  ];
  const plan = resizeLedgeByHandle(frame, `lh:0:${frame.out}`, outer, 0);
  assert.ok(plan, '算得出新尺寸');
  near(plan.depth, 1.3, 1e-3, '挑出 +0.5');
  near(plan.width, 3, 1e-3, '沿墙长不变');
  assert.equal(resizeLedgePlan(doc, ledge.id, plan).ok, true);
  const after = ledgeShape(doc, ledge.id);
  near(after.obb.size[1], 1.3, 1e-3, '物化后挑出 1.3');
  // 檐板内侧仍贴在墙外表面：离墙中心线的横向距离 = 墙厚 / 2
  const lateral = (after.obb.center[0] - side.frame.origin[0]) * side.frame.v[0]
    + (after.obb.center[1] - side.frame.origin[1]) * side.frame.v[1];
  near(Math.abs(lateral), side.frame.thickness / 2 + 1.3 / 2, 2e-2, '贴墙那一面没动');
  near(after.obb.yaw, yaw0, 1e-6, '角度还是墙的角度');
});

test('斜墙檐板拖沿墙的端头：宽跟着指针长，另一端原地不动', () => {
  const { doc, ledge } = docOnSlantWall();
  const frame = ledgePlanFrame(ledgeShape(doc, ledge.id).obb, ledge.out);
  const end = [
    frame.center[0] + frame.u[0] * (frame.width / 2 + 1),
    frame.center[1] + frame.u[1] * (frame.width / 2 + 1),
  ];
  const plan = resizeLedgeByHandle(frame, 'lh:1:0', end, 0);
  near(plan.width, 4, 1e-3, '宽 +1');
  near(plan.depth, 0.8, 1e-3, '挑出没被带着改');
  // 没拖的那一端（-u 侧）还在原地
  const fixedBefore = [
    frame.center[0] - frame.u[0] * (frame.width / 2),
    frame.center[1] - frame.u[1] * (frame.width / 2),
  ];
  const fixedAfter = [
    plan.center[0] - frame.u[0] * (plan.width / 2),
    plan.center[1] - frame.u[1] * (plan.width / 2),
  ];
  near(fixedAfter[0], fixedBefore[0], 1e-3, '固定端 x');
  near(fixedAfter[1], fixedBefore[1], 1e-3, '固定端 y');
});

test('抓贴墙那一侧的手柄：按增量改挑出，檐板不离开墙', () => {
  const { doc, ledge } = docOnSlantWall();
  const frame = ledgePlanFrame(ledgeShape(doc, ledge.id).obb, ledge.out);
  // 贴墙侧手柄（across = -out）沿「往墙里」的方向拖 0.3 m
  const grab = [
    frame.center[0] - frame.v[0] * frame.out * (frame.depth / 2),
    frame.center[1] - frame.v[1] * frame.out * (frame.depth / 2),
  ];
  const inward = [
    grab[0] - frame.v[0] * frame.out * 0.3,
    grab[1] - frame.v[1] * frame.out * 0.3,
  ];
  const plan = resizeLedgeByHandle(frame, `lh:0:${-frame.out}`, inward, 0);
  near(plan.depth, 0.5, 1e-3, '挑出 -0.3');
  const shift = [
    plan.center[0] - frame.center[0],
    plan.center[1] - frame.center[1],
  ];
  // 挑出变薄 → 檐板中心朝墙里缩半个增量（方向 = 挑出方向 out）
  near(shift[0] * frame.v[0] + shift[1] * frame.v[1], -0.15 * frame.out, 1e-3, '中心朝挑出方向缩 0.15');
});

test('宽 / 挑出有下限，拖到 0 也夹得住', () => {
  const { doc, ledge } = docOnSlantWall();
  const frame = ledgePlanFrame(ledgeShape(doc, ledge.id).obb, ledge.out);
  const plan = resizeLedgeByHandle(frame, 'lh:-1:1', [frame.center[0] - 20, frame.center[1] - 20], 0);
  assert.ok(plan.width >= LEDGE_MIN_WIDTH - 1e-9, `宽下限 ${LEDGE_MIN_WIDTH}`);
  assert.ok(plan.depth >= LEDGE_MIN_DEPTH - 1e-9, `挑出下限 ${LEDGE_MIN_DEPTH}`);
});

test('句柄解析：只认 lh:<沿墙>:<挑出>，老手柄 id 返回 null', () => {
  assert.deepEqual(parseLedgeHandle('lh:-1:0'), { along: -1, across: 0 });
  assert.deepEqual(parseLedgeHandle('lh:0:1'), { along: 0, across: 1 });
  assert.equal(parseLedgeHandle('lh:0:0'), null);
  assert.equal(parseLedgeHandle('nw'), null);
  assert.equal(parseLedgeHandle(null), null);
});

test('檐板不比宿主墙长，也不挂出墙外（拖到头就停在墙角）', () => {
  const { doc, ledge, side } = docOnSlantWall();
  const shape = ledgeShape(doc, ledge.id);
  const frame = ledgePlanFrame(shape.obb, ledge.out);
  // 往 +u 方向猛拖 20 m：宽夹到墙长，整块檐板仍在 [0, 墙长] 里
  const far = [
    frame.center[0] + frame.u[0] * 20,
    frame.center[1] + frame.u[1] * 20,
  ];
  const plan = resizeLedgeByHandle(frame, 'lh:1:0', far, 0);
  assert.equal(resizeLedgePlan(doc, ledge.id, plan).ok, true);
  const tool = findTool(doc, ledge.id);
  assert.ok(tool.width <= side.frame.length + 1e-6, `宽 ${tool.width} ≤ 墙长 ${side.frame.length}`);
  const half = tool.width / 2 / side.frame.length;
  assert.ok(tool.host.t >= half - 1e-6 && tool.host.t <= 1 - half + 1e-6, `沿墙位置 ${tool.host.t} 夹在 [${half}, ${1 - half}]`);
});

test('轴对齐墙上的老手感不变：resizeToolToAabb 仍是「拖哪条边都跟手」', () => {
  const { doc, ledge } = docOnStraightWall();
  const before = toolUnion(doc, ledge.id);
  assert.equal(resizeToolToAabb(doc, ledge.id, [before[0], before[1] + 1, before[2], before[3], before[4], before[5]]).ok, true);
  const after = findTool(doc, ledge.id);
  near(after.width, 4, 1e-3, '宽 +1');
  near(after.depth, 0.8, 1e-3, '挑出不跟着改');
});

test('斜墙檐板也能按「檐板自己的框」改：resizeLedgePlan 只动这一件', () => {
  const { doc, ledge, room } = docOnSlantWall();
  const shape = ledgeShape(doc, ledge.id);
  const frame = ledgePlanFrame(shape.obb, ledge.out);
  const target = [
    frame.center[0] + frame.u[0] * 0.4,
    frame.center[1] + frame.u[1] * 0.4,
  ];
  const out = resizeLedgePlan(doc, ledge.id, { width: 2.2, depth: 1.1, center: target });
  assert.equal(out.ok, true);
  const tool = findTool(doc, ledge.id);
  near(tool.width, 2.2, 1e-6, '宽');
  near(tool.depth, 1.1, 1e-6, '挑出');
  assert.equal(tool.host.tool, room.id, '还挂在原来那面墙上');
  const after = ledgeShape(doc, ledge.id);
  near(after.obb.size[0], 2.2, 1e-6, '物化宽');
  near(after.obb.size[1], 1.1, 1e-6, '物化挑出');
  near(after.obb.yaw, shape.obb.yaw, 1e-6, '角度不变');
});

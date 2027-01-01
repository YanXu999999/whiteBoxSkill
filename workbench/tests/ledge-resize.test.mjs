// 窄檐（ledge）能直接拖长 / 拖宽：
// ① 2D 照常出 8 个缩放手柄（薄件排除名单里只剩门板；窗户另有自己的两个沿墙手柄）；
// ② resizeToolToAabb 把目标框换回 width（沿墙长）/ depth（挑出），
//    并把沿墙位置（host.t）按目标框中心反算 —— 拖哪条边都跟手，墙那一面不动。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createWall, createLedge, findTool, toolUnion, resizeToolToAabb, detachLedge,
} from '../src/shared/leveltools.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '窄檐缩放测试', version: 1 },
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

/** 一面沿 x 的墙（中线 y = 5.2）+ 挂在上面的窄檐（挑出 +y）。 */
function docWithLedge() {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 3, x1: 12, y0: 5, y1: 5.4 }, 'x', ctx()).tool;
  const ledge = createLedge(doc, [7, 5.6], 'x', ctx()).tool;
  return { doc, wall, ledge };
}

test('窄檐拖长边：宽度跟着目标框长，另一端原地不动（沿墙位置按框中心反算）', () => {
  const { doc, ledge } = docWithLedge();
  const before = toolUnion(doc, ledge.id);
  near(before[1] - before[0], 3, 1e-6, '默认沿墙长');
  near(before[3] - before[2], 0.8, 1e-6, '默认挑出');

  // 拖 +x 那条边往外 1 m：目标框 = 左边不动、右边 +1
  const out = resizeToolToAabb(doc, ledge.id, [before[0], before[1] + 1, before[2], before[3], before[4], before[5]]);
  assert.equal(out.ok, true);
  const after = findTool(doc, ledge.id);
  near(after.width, 4, 1e-6, '宽度 +1');
  near(after.depth, 0.8, 1e-6, '挑出没被带着改');
  const box = toolUnion(doc, ledge.id);
  near(box[0], before[0], 1e-6, '没拖的那一端原地不动');
  near(box[1], before[1] + 1, 1e-6, '拖的那一端跟手');
});

test('窄檐拖挑出边：挑出跟着目标框长，墙面那一侧不动', () => {
  const { doc, ledge } = docWithLedge();
  const before = toolUnion(doc, ledge.id);
  // 拖 +y（外侧）那条边往外 0.5 m
  const out = resizeToolToAabb(doc, ledge.id, [before[0], before[1], before[2], before[3] + 0.5, before[4], before[5]]);
  assert.equal(out.ok, true);
  const after = findTool(doc, ledge.id);
  near(after.depth, 1.3, 1e-6, '挑出 +0.5');
  near(after.width, 3, 1e-6, '沿墙长不变');
  const box = toolUnion(doc, ledge.id);
  near(box[2], before[2], 1e-6, '贴墙那一面原地不动');
  near(box[3], before[3] + 0.5, 1e-6, '外侧跟手');
});

test('窄檐缩短 / 放宽都有下限，且仍然挂在原来那面墙上', () => {
  const { doc, wall, ledge } = docWithLedge();
  const before = toolUnion(doc, ledge.id);
  // 把宽度拖到 0.1 m：夹到 0.6 m
  assert.equal(resizeToolToAabb(doc, ledge.id, [
    before[0], before[0] + 0.1, before[2], before[3], before[4], before[5],
  ]).ok, true);
  near(findTool(doc, ledge.id).width, 0.6, 1e-6, '宽度下限 0.6');
  // 把挑出拖成 0.05 m：夹到 0.2 m
  const now = toolUnion(doc, ledge.id);
  assert.equal(resizeToolToAabb(doc, ledge.id, [
    now[0], now[1], now[2], now[2] + 0.05, now[4], now[5],
  ]).ok, true);
  near(findTool(doc, ledge.id).depth, 0.2, 1e-6, '挑出下限 0.2');
  assert.equal(findTool(doc, ledge.id).host.tool, wall.id, '缩放不脱墙');
});

test('从墙上取下的窄檐也能缩放：中心落在目标框中心', () => {
  const { doc, ledge } = docWithLedge();
  detachLedge(doc, ledge.id);
  assert.equal(findTool(doc, ledge.id).host, null, '已取下');
  const before = toolUnion(doc, ledge.id);
  const target = [before[0] + 2, before[1] + 2, before[2] + 1, before[3] + 1, before[4], before[5]];
  assert.equal(resizeToolToAabb(doc, ledge.id, target).ok, true);
  const after = findTool(doc, ledge.id);
  near(after.center[0], (target[0] + target[1]) / 2, 1e-6, '中心 x');
  near(after.center[1], (target[2] + target[3]) / 2, 1e-6, '中心 y');
  near(after.width, 3, 1e-6, '宽度不变');
});

test('2D 薄件排除名单：只排除门板；窄檐照常出 8 个手柄、窗户出两个沿墙手柄', () => {
  const start = VIEW2D.indexOf('const THIN_PART_TOOLS');
  assert.ok(start > 0, '找得到 THIN_PART_TOOLS');
  const block = VIEW2D.slice(start, VIEW2D.indexOf(');', start) + 2);
  assert.match(block, /'door'/, '门板仍只拖动');
  // 2026-12-12：窗户不再只拖动，改成两个沿墙手柄（见 opening-frame.test.mjs）
  assert.doesNotMatch(block, /'window'/, '窗户已不在 8 手柄排除名单里');
  assert.doesNotMatch(block, /'ledge'/, '窄檐不在排除名单里（要能拖长拖宽）');
  // 2026-12-13：三轴转过角度的装饰也不出 8 个包围盒手柄（尺寸走右栏），判断里多一条 decorShapeTilted。
  // 2026-12-17：楼梯（路径工具）也不出 8 个包围盒手柄，改用起点 / 终点路径手柄。
  assert.match(VIEW2D, /!THIN_PART_TOOLS\.has\(tool\.type\) && tool\.type !== 'stair'/, '手柄分支按名单 + 楼梯路径工具判');
  assert.match(VIEW2D, /!decorShapeTilted\(entity\)\)/, '倾斜装饰仍不出一组包围盒手柄');
});

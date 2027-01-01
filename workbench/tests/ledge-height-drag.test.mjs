// 2026-12-26：窄檐的 3D 高度轴 / Shift 上下拖。
// 挂墙时 z 跟宿主地面走，上下拖改的是「距地高」（height），不是把檐板拔离宿主地面；
// 从墙上取下后 z 才自己生效（改 z，距地高不动）。挂在檐板上的装饰跟着一起升降。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createWall, createLedge, createCone, moveTool, detachLedge,
} from '../src/shared/leveltools.js';

const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '窄檐高度轴测试', version: 1 },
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

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape && shape.tool === toolId);
}

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

/** 一面沿 x 的墙（中线 y = 5.2）+ 挂在上面、挑出 +y 的窄檐。 */
function scene() {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 3, x1: 9, y0: 5, y1: 5.4 }, 'x', ctx()).tool;
  const ledge = createLedge(doc, [6, 5.2], 'x', ctx()).tool;
  return { doc, wall, ledge };
}

test('挂墙窄檐：上下拖改「距地高」，宿主地面与挂墙关系不动', () => {
  const { doc, wall, ledge } = scene();
  const before = shapesOf(doc, ledge.id)[0].aabb.slice();
  near(ledge.height, 0.5, 1e-9, '默认距地高');
  near(ledge.z, 0, 1e-9, '宿主地面');

  assert.equal(moveTool(doc, ledge.id, [0, 0, 0.5]), true, '向上拖');
  assert.equal(ledge.host.tool, wall.id, '仍挂在同一面墙上');
  near(ledge.z, 0, 1e-9, 'z 仍跟宿主地面，不改 z');
  near(ledge.height, 1.0, 1e-9, '改的是距地高');
  const up = shapesOf(doc, ledge.id)[0].aabb;
  near(up[4], before[4] + 0.5, 1e-6, '檐板底面抬起');
  near(up[5], before[5] + 0.5, 1e-6, '檐板顶面抬起');

  assert.equal(moveTool(doc, ledge.id, [0, 0, -0.35]), true, '向下拖');
  near(ledge.height, 0.65, 1e-9, '向下拖也是改距地高');
  near(ledge.z, 0, 1e-9, 'z 仍不动');
  assert.equal(ledge.host.tool, wall.id, '向下拖不掉下来');
});

test('挂墙窄檐：往下拖不低于板厚（底面落在宿主地面上）', () => {
  const { doc, ledge } = scene();
  assert.equal(moveTool(doc, ledge.id, [0, 0, -3]), true);
  near(ledge.height, ledge.thickness, 1e-9, '距地高下限 = 板厚');
  const box = shapesOf(doc, ledge.id)[0].aabb;
  near(box[4], ledge.z, 1e-6, '底面不高过宿主地面');
  near(box[5], ledge.z + ledge.thickness, 1e-6, '顶面 = 地面 + 板厚');
});

test('取下后的窄檐：上下拖改自己的地面标高 z，距地高不变', () => {
  const { doc, ledge } = scene();
  assert.equal(detachLedge(doc, ledge.id), true);
  assert.equal(ledge.host, null);
  const before = shapesOf(doc, ledge.id)[0].aabb.slice();
  const height = ledge.height;

  assert.equal(moveTool(doc, ledge.id, [0, 0, 1.2]), true);
  near(ledge.z, 1.2, 1e-9, '自由窄檐改 z');
  near(ledge.height, height, 1e-9, '距地高不变');
  const box = shapesOf(doc, ledge.id)[0].aabb;
  near(box[4], before[4] + 1.2, 1e-6, '底面抬起');
  near(box[5], before[5] + 1.2, 1e-6, '顶面抬起');
});

test('挂在窄檐上的装饰跟着上下拖走', () => {
  const { doc, ledge } = scene();
  const cone = createCone(doc, { x0: 5.4, x1: 6.6, y0: 5.6, y1: 6.8 }, ctx({ hostToolId: ledge.id, z: 0.5 })).tool;
  assert.equal(cone.host.tool, ledge.id, '圆锥挂在窄檐上');
  const before = cone.z;

  assert.equal(moveTool(doc, ledge.id, [0, 0, 0.5]), true);
  near(cone.z, before + 0.5, 1e-9, '装饰跟着升 0.5 m');
  assert.equal(cone.host.tool, ledge.id, '挂载关系不变');

  // 拖到下限（实际只降 0.5 → 顶面 = 地面 + 板厚）：装饰按实际改到的那一截走，不悬空。
  assert.equal(moveTool(doc, ledge.id, [0, 0, -2]), true);
  near(cone.z, ledge.z + ledge.thickness, 1e-9, '装饰跟着檐板落到下限');
});

test('高度带保护：窄檐按真实檐板区间（顶面 − 板厚 到 顶面）算', () => {
  // 旧口径 [z, z + 距地高] 把底面当成了宿主地面：距地高 3 m 的檐板会被多算一大截。
  const at = MAIN_SRC.indexOf("tool.type === 'ledge'");
  const block = MAIN_SRC.slice(at, MAIN_SRC.indexOf("tool.type === 'bridge'", at));
  assert.match(block, /const top = z \+ toolOwnHeight\(tool\)/, '顶面 = z + 距地高');
  assert.match(block, /const thickness = Number\.isFinite\(Number\(tool\.thickness\)\)/, '用檐板自己的板厚');
  assert.match(block, /return \[top - thickness, top\]/, '底面 = 顶面 − 板厚');
});

// 楼梯与平台衔接（2026-12-18）：最后一级台阶与平台顶面齐平；平台被地板剔除挖了洞，
// 楼梯点在洞口上也要认那块平台的顶面（不能掉到洞里更低的构件 / 地面，也不能凭空高出一截）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createDeck, createCut, createStair, findTool, materializeAll, stairMetrics,
} from '../src/shared/leveltools.js';
import {
  floorCutContainsPlanPoint, floorCutTopAt, isFloorCutTool,
} from '../src/shared/cut.js';
import { shapeGroundTopAt } from '../src/shared/start-height.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW3D = read('../src/renderer/view3d.js');
const VIEW2D = read('../src/renderer/view2d.js');
const MAIN = read('../src/renderer/main.js');

const AREA = { id: 'A1', aabb: [0, 30, 0, 30, 0, 12], name: '测试区' };
const ctx = (extra = {}) => ({ area: AREA, z: 0, ...extra });
const blankDoc = () => ({
  meta: { levelId: 'SF01', name: '楼梯齐平', version: 1 },
  coordinates: { snapCm: 10 },
  areas: [JSON.parse(JSON.stringify(AREA))],
  birdseye: { shapes: [], markers: [], tools: [] },
  legend: {},
});

test('地板剔除矩形：自身宽 / 深方向包含判断（含旋转与边界）；floorCutTopAt 取最高洞口台面', () => {
  const cut = {
    type: 'cut', plane: 'floor', center: [5, 4, 3], yaw: 90, width: 4, height: 2, host: null,
  };
  assert.equal(isFloorCutTool(cut), true);
  // yaw=90：宽度沿 +Y（±2），高度沿 -X（±1）
  assert.equal(floorCutContainsPlanPoint(cut, 5, 6), true);
  assert.equal(floorCutContainsPlanPoint(cut, 5, 6.01), false);
  assert.equal(floorCutContainsPlanPoint(cut, 4, 4), true);
  assert.equal(floorCutContainsPlanPoint(cut, 3.99, 4), false);
  assert.equal(floorCutContainsPlanPoint({ ...cut, plane: 'wall' }, 5, 4), false, '墙面剔除不是地板洞口');
  const lower = { type: 'cut', plane: 'floor', center: [5, 4, 1.5], yaw: 0, width: 4, height: 4 };
  assert.equal(floorCutTopAt([cut, lower], 5, 4), 3, '多层洞口取最高台面');
  assert.equal(floorCutTopAt([cut], 5, 7), null);
  assert.equal(floorCutTopAt([], 5, 4), null);
});

test('shapeGroundTopAt：落点必须在该能站面的平面范围内（含旋转 OBB），别处的顶面不借给它', () => {
  const slab = { id: 'S1', kind: 'platform', aabb: [0, 4, 0, 4, 2.8, 3] };
  assert.equal(shapeGroundTopAt(slab, [2, 2]).z, 3);
  assert.equal(shapeGroundTopAt(slab, [2, 4.01]), null);
  assert.equal(shapeGroundTopAt({ ...slab, kind: 'wall' }, [2, 2]), null, '墙顶不算地面');
  const rotated = {
    id: 'S2', kind: 'platform', aabb: [-1, 3, -1, 3, 0, 3],
    obb: { center: [1, 1, 1.5], size: [4, 1, 3], yaw: 90, pitch: 0, roll: 0 },
  };
  assert.equal(shapeGroundTopAt(rotated, [1, 2.5]).z, 3, '旋转后长边沿 Y，点在后半段仍属于这块台面');
  assert.equal(shapeGroundTopAt(rotated, [-0.5, 1]), null, 'OBB 外的 AABB 角落不算');
});

test('deck 开洞 + 楼梯终点对高：总升高 = 平台顶面，最后一级与平台顶齐平', () => {
  const doc = blankDoc();
  const deck = createDeck(doc, { x0: 2, x1: 8, y0: 2, y1: 8 }, ctx()).tool;
  assert.equal(deck.height, 3);
  const cut = createCut(doc, {
    center: [5, 5, 3], yaw: 0, width: 2, height: 2, plane: 'floor', hostToolId: deck.id,
  }, ctx()).tool;
  assert.equal(cut.plane, 'floor');
  // 洞口里没有残留台板，但 floorCutTopAt 仍给出平台顶面 3 m；洞外一点不受影响。
  assert.equal(floorCutTopAt(doc.birdseye.tools, 5, 5), 3);
  assert.equal(floorCutTopAt(doc.birdseye.tools, 1, 1), null);
  const inside = doc.birdseye.shapes.filter((s) => s.tool === deck.id && s.kind === 'platform'
    && 5 >= s.aabb[0] && 5 <= s.aabb[1] && 5 >= s.aabb[2] && 5 <= s.aabb[3]);
  assert.equal(inside.length, 0, '洞里的台板确实被挖掉了');

  const stair = createStair(doc, [[5, 12], [5, 5]], {
    ...ctx(), z: 0, riseTarget: floorCutTopAt(doc.birdseye.tools, 5, 5), width: 1.2,
  }).tool;
  const m = stairMetrics(findTool(doc, stair.id));
  assert.equal(m.riseTarget, 3);
  assert.equal(m.rise, 3);
  const last = m.flights[m.flights.length - 1];
  assert.ok(Math.abs(last.z1 - 3) < 1e-9, '最后一级台阶的顶面 = 平台顶面 3 m');
  assert.ok(Math.abs((stair.z + m.rise) - 3) < 1e-9);
  materializeAll(doc);
  const stairParts = doc.birdseye.shapes.filter((s) => s.tool === stair.id && s.kind === 'stair');
  assert.ok(stairParts.length >= 1);
  const top = Math.max(...stairParts.map((s) => s.aabb[5]));
  assert.ok(Math.abs(top - 3) < 1e-3, '物化后的楼梯最高点与平台齐平，不高出也不矮一截');
  const above = stairParts.filter((s) => s.aabb[5] > 3 + 1e-3);
  assert.equal(above.length, 0, '没有任何一段楼梯高出平台');
});

test('3D 终点命中：洞口射线落在平台顶面（不是洞里更低的构件）；2D 终点也取最高能站台面', () => {
  const v3 = VIEW3D.slice(VIEW3D.indexOf('function stairCutFaceHit('), VIEW3D.indexOf('function stairFaceHit('));
  assert.match(v3, /isFloorCutTool\(cut\)/);
  assert.match(v3, /floorCutContainsPlanPoint\(cut, d\[0\], d\[1\]\)/);
  assert.match(v3, /if \(minZ != null && z <= minZ \+ 0\.02\) continue;/s, '只认比已经点中的面更高的洞口台面');
  assert.match(v3, /new THREE\.Plane\(new THREE\.Vector3\(0, 1, 0\), -z\)/, '在平台顶标高的水平面上做射线求交');
  const face = VIEW3D.slice(VIEW3D.indexOf('function stairFaceHit('), VIEW3D.indexOf('  /** 真正点中的那件属于哪件宿主'));
  assert.match(face, /const cutHit = stairCutFaceHit\(event, surfaceHit \? surfaceHit\.z : null\);/);
  assert.match(face, /if \(cutHit && \(!surfaceHit \|\| cutHit\.z > surfaceHit\.z \+ 0\.02\)\) return cutHit;/);
  // 2D：finishPath 取覆盖终点的最高能站面 + 地板剔除洞口台面，交给主控当 riseTarget。
  const finish = VIEW2D.slice(VIEW2D.indexOf('  function finishPath() {'), VIEW2D.indexOf('  function cancelPath() {'));
  assert.match(finish, /shapeGroundTopAt\(shape, end\)/);
  assert.match(finish, /const cutTop = floorCutTopAt\(model && model\.tools, end\[0\], end\[1\]\);/);
  assert.match(finish, /endZ = top;/);
  assert.match(finish, /endHost, endZ \}\);/);
  // 主控：3D 点中的终点面 / 2D 传来的 endZ 都换算成 riseTarget。
  assert.match(MAIN, /const riseTarget = endZ != null && endZ - startZ > 0\.05 \? endZ - startZ : undefined;/);
});

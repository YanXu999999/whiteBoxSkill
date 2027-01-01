// 坐标换算的三套断言：设计口径 → UE / Unity / three，写错轴序会在这里红。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DESIGN_AXES,
  AXIS_MODES, axisMode, planProject, planUnproject, aabbToPlanBox,
  designToEngine, engineToDesign, planAxes, planEdgeIndex,
  designToUE, ueToDesign,
  designToUnity, unityToDesign,
  designToThree, threeToDesign,
  designToCanvas2D, canvas2DToDesign,
  aabbToThree, aabbToUnity,
} from '../src/shared/axis.js';

const FORWARD = [1, 0, 0];
const RIGHT = [0, 1, 0];
const UP = [0, 0, 1];

test('设计口径固定：米、X 前 / Y 右 / Z 上、左手', () => {
  assert.deepEqual(DESIGN_AXES, { forward: 'X', right: 'Y', up: 'Z', handedness: 'left' });
});

test('UE：只换单位，不换轴', () => {
  assert.deepEqual(designToUE([1, 2, 3]), [100, 200, 300]);
  assert.deepEqual(ueToDesign([100, 200, 300]), [1, 2, 3]);
  assert.deepEqual(designToUE(FORWARD), [100, 0, 0]);
  assert.deepEqual(designToUE(RIGHT), [0, 100, 0]);
  assert.deepEqual(designToUE(UP), [0, 0, 100]);
});

test('Unity：X 右 / Y 上 / Z 前 —— 前进落到 +Z，右落到 +X，上落到 +Y', () => {
  assert.deepEqual(designToUnity(FORWARD), [0, 0, 1]);
  assert.deepEqual(designToUnity(RIGHT), [1, 0, 0]);
  assert.deepEqual(designToUnity(UP), [0, 1, 0]);
  assert.deepEqual(unityToDesign(designToUnity([3, -4, 2])), [3, -4, 2]);
});

test('three：X = 设计 X、Y = 设计 Z（上）、Z = -设计 Y —— 与 2D 平面图同手性', () => {
  assert.deepEqual(designToThree(FORWARD), [1, 0, 0]);
  assert.deepEqual(designToThree(RIGHT), [0, 0, -1]);
  assert.deepEqual(designToThree(UP), [0, 1, 0]);
  assert.deepEqual(threeToDesign(designToThree([3, -4, 2])), [3, -4, 2]);
});

test('手性：左手→右手不再翻号（three 现在与 2D 平面图同手性，行列式 +1）', () => {
  // 三轴像按列排成矩阵后取行列式
  const det = (cols) => {
    const m = [[cols[0][0], cols[1][0], cols[2][0]],
      [cols[0][1], cols[1][1], cols[2][1]],
      [cols[0][2], cols[1][2], cols[2][2]]];
    return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
      - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
      + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  };
  const unity = [designToUnity(FORWARD), designToUnity(RIGHT), designToUnity(UP)];
  const three = [designToThree(FORWARD), designToThree(RIGHT), designToThree(UP)];
  assert.equal(det(unity), 1);
  assert.equal(det(three), 1);
});

test('AABB 换算保持 min/max 语义', () => {
  const box = [0, 30, -10, 10, 0, 8];
  const t = aabbToThree(box);
  assert.deepEqual(t, [0, 30, 0, 8, -10, 10]);
  for (let i = 0; i < 3; i += 1) assert.ok(t[i * 2] <= t[i * 2 + 1]);
  const u = aabbToUnity(box);
  assert.deepEqual(u, [-10, 10, 0, 8, 0, 30]);
});

test('2D 平面图沿用 drawio 口径：世界 y 向上，画布 y 向下', () => {
  assert.deepEqual(designToCanvas2D([3, 4]), [3, -4]);
  assert.deepEqual(canvas2DToDesign([3, -4]), [3, 4]);
});

// ---- 界面轴模式：默认 UE，可切 Unity；只改怎么看，不改数据 ----

test('轴模式：默认 UE，两种模式都带引擎轴名与平面映射', () => {
  assert.equal(axisMode(undefined).id, 'ue');
  assert.equal(axisMode('nope').id, 'ue');
  assert.equal(AXIS_MODES.unity.label, 'Unity 轴');
  assert.deepEqual(AXIS_MODES.ue.engineNames, ['X', 'Y', 'Z']);
  assert.deepEqual(AXIS_MODES.unity.engineNames, ['Z', 'X', 'Y']);
});

test('UE 平面图：右 = 设计 X，上 = 设计 Y', () => {
  assert.deepEqual(planProject('ue', [3, 4]), [3, 4]);
  assert.deepEqual(planUnproject('ue', [3, 4]), [3, 4]);
  const box = aabbToPlanBox('ue', [0, 30, -10, 10, 0, 8]);
  assert.deepEqual(box, { u0: 0, u1: 30, v0: -10, v1: 10 });
});

test('Unity 平面图：右 = 设计 Y，上 = 设计 X（俯视 X 右、Z 上）', () => {
  assert.deepEqual(planProject('unity', [3, 4]), [4, 3]);
  assert.deepEqual(planUnproject('unity', [4, 3]), [3, 4]);
  const box = aabbToPlanBox('unity', [0, 30, -10, 10, 0, 8]);
  assert.deepEqual(box, { u0: -10, u1: 10, v0: 0, v1: 30 });
});

test('引擎坐标换算：UE 原样，Unity 是 (y,z,x)', () => {
  assert.deepEqual(designToEngine('ue', [1, 2, 3]), [1, 2, 3]);
  assert.deepEqual(engineToDesign('ue', [1, 2, 3]), [1, 2, 3]);
  assert.deepEqual(designToEngine('unity', [1, 2, 3]), [2, 3, 1]);
  assert.deepEqual(engineToDesign('unity', [2, 3, 1]), [1, 2, 3]);
  assert.deepEqual(designToEngine('unity', [1, 2, 3]), designToUnity([1, 2, 3]));
});

test('平面图轴提示：UE 右 X 上 Y；Unity 右 X 上 Z', () => {
  assert.deepEqual(planAxes('ue'), { u: { design: 0, engine: 'X' }, v: { design: 1, engine: 'Y' } });
  assert.deepEqual(planAxes('unity'), { u: { design: 1, engine: 'X' }, v: { design: 0, engine: 'Z' } });
});

test('轴尖标签与引擎轴名一致', () => {
  for (const mode of Object.values(AXIS_MODES)) {
    for (const tip of mode.tripod) {
      const designIndex = tip.design.findIndex((v) => v === 1);
      assert.equal(mode.engineNames[designIndex], tip.engine, `${mode.id} 的 ${tip.name} 轴名对不上`);
    }
  }
});

test('平面图手柄边下标：UE 轴 u 左=0 右=1，v 上=3 下=2', () => {
  assert.equal(planEdgeIndex('ue', 'u', 0), 0);
  assert.equal(planEdgeIndex('ue', 'u', 1), 1);
  assert.equal(planEdgeIndex('ue', 'v', 0), 3);
  assert.equal(planEdgeIndex('ue', 'v', 1), 2);
});

test('平面图手柄边下标：Unity 轴 u 左=2 右=3，v 上=1 下=0', () => {
  assert.equal(planEdgeIndex('unity', 'u', 0), 2);
  assert.equal(planEdgeIndex('unity', 'u', 1), 3);
  assert.equal(planEdgeIndex('unity', 'v', 0), 1);
  assert.equal(planEdgeIndex('unity', 'v', 1), 0);
});

test('手柄语义锁定：屏幕上沿就是平面图 v1（UE = aabb[3]，Unity = 设计 X 最大边）', () => {
  const aabb = [0, 10, 0, 20, 0, 3];
  const ue = aabbToPlanBox('ue', aabb);
  assert.equal(ue.v1, aabb[3]);
  assert.equal(planEdgeIndex('ue', 'v', 0), 3);
  const unity = aabbToPlanBox('unity', aabb);
  assert.equal(unity.v1, aabb[1]);
  assert.equal(planEdgeIndex('unity', 'v', 0), 1);
});

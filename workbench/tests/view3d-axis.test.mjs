// TASK-023：3D 与 2D 平面图同手性（轴换算）+ 剖切移除的源码契约。
// 只 import 纯函数模块与 fs，不碰 three / DOM。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { designToThree, threeToDesign, aabbToThree, planProject } from '../src/shared/axis.js';
import { cameraBasis } from '../src/renderer/camera-math.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const HTML = read('../src/renderer/index.html');
const SESSION = read('../src/renderer/session.js');

const DEG = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// ---------- 新口径 ----------

test('designToThree：three X = 设计 X、Y = 设计 Z（上）、Z = -设计 Y', () => {
  assert.deepEqual(designToThree([1, 0, 0]), [1, 0, 0]);
  assert.deepEqual(designToThree([0, 1, 0]), [0, 0, -1]);
  assert.deepEqual(designToThree([0, 0, 1]), [0, 1, 0]);
  assert.deepEqual(threeToDesign([1, 0, 0]), [1, 0, 0]);
  assert.deepEqual(threeToDesign([0, 0, -1]), [0, 1, 0]);
  assert.deepEqual(threeToDesign([0, 1, 0]), [0, 0, 1]);
});

test('designToThree / threeToDesign：往返一致，且都不产出 -0', () => {
  for (const p of [[3, -4, 2], [-1.5, 0, 7], [0, 0, 0]]) {
    assert.deepEqual(threeToDesign(designToThree(p)), p, `design → three → design：${JSON.stringify(p)}`);
    assert.deepEqual(designToThree(threeToDesign(p)), p, `three → design → three：${JSON.stringify(p)}`);
  }
  for (const fn of [designToThree, threeToDesign]) {
    for (const p of [[0, 0, 0], [0, -0, -0], [-0, 0, -0]]) {
      const out = fn(p);
      assert.ok(out.every((v) => !Object.is(v, -0)), `${fn.name}(${JSON.stringify(p)}) 产出了 -0`);
    }
  }
  // 非零负号照常保留
  assert.deepEqual(threeToDesign([1, -2, -3]), [1, 3, -2]);
});

test('aabbToThree：保持 min/max 语义（新口径）', () => {
  const box = [0, 30, -10, 10, 0, 8];
  const t = aabbToThree(box);
  assert.deepEqual(t, [0, 30, 0, 8, -10, 10]);
  for (let i = 0; i < 3; i += 1) assert.ok(t[i * 2] <= t[i * 2 + 1], `第 ${i} 轴 min ≤ max`);
  const neg = aabbToThree([-5, -1, 3, 9, -2, 4]);
  assert.deepEqual(neg, [-5, -1, -2, 4, -9, -3]);
  for (let i = 0; i < 3; i += 1) assert.ok(neg[i * 2] <= neg[i * 2 + 1], `负坐标第 ${i} 轴 min ≤ max`);
});

// ---------- 3D 与 2D 同手性 ----------

/** 与 view3d.js 的 updateCamera 同款：目标 → 相机 v = (cos p·sin y, sin p, cos p·cos y)。
 *  返回设计方向在屏幕上的 (x 向右, y 向上)。 */
function screenOf(yawDeg, pitchDeg, designDir) {
  const yaw = yawDeg * DEG;
  const pitch = pitchDeg * DEG;
  const v = [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)];
  const { right, up } = cameraBasis(v);
  const p = designToThree(designDir);
  return [dot(p, right), dot(p, up)];
}

/** 设计 +X / +Y 两列的 2×2 行列式：> 0 = 与 2D 平面图同手性（不是镜像）。 */
function screenDet(yawDeg, pitchDeg) {
  const x = screenOf(yawDeg, pitchDeg, [1, 0, 0]);
  const y = screenOf(yawDeg, pitchDeg, [0, 1, 0]);
  return x[0] * y[1] - y[0] * x[1];
}

test('2D 平面图基准：UE 轴的 +X 右 / +Y 上，行列式 = +1', () => {
  const u = planProject('ue', [1, 0]);
  const v = planProject('ue', [0, 1]);
  assert.deepEqual(u, [1, 0]);
  assert.deepEqual(v, [0, 1]);
  assert.equal(u[0] * v[1] - v[0] * u[1], 1);
});

test('3D 与 2D 同手性：各 (yaw, pitch) 下 +X / +Y 的屏幕方向行列式都 > 0', () => {
  for (const yaw of [0, 90, 135, 180, 270]) {
    for (const pitch of [37, 45]) {
      const det = screenDet(yaw, pitch);
      assert.ok(det > 1e-9, `yaw=${yaw}° / pitch=${pitch}° 的行列式 ${det} 必须 > 0（否则与 2D 成镜像）`);
    }
  }
  // 默认视角（yaw 135° / pitch 37°）的数值：换算翻转后由 -0.602 变成 +0.602。
  assert.ok(Math.abs(screenDet(135, 37) - 0.602) < 5e-3, `默认视角行列式应约 +0.602，实测 ${screenDet(135, 37)}`);
  // 俯览吸附（yaw 180° / pitch 45°）：2D 画面旋转 180°，仍同手性。
  assert.ok(Math.abs(screenDet(180, 45) - 0.7071) < 5e-3, `俯览行列式应约 +0.707，实测 ${screenDet(180, 45)}`);
});

// ---------- 源码契约：剖切移除、裸换算收口 ----------

test('view3d.js：旧「剖切」功能标识全部绝迹（2026-12-16 的「剔除」是新的墙面矩形工具，不是旧剖切）', () => {
  for (const pat of [/clippingPlanes/, /clipPlane/, /CUT_HEIGHT/, /setCutaway/, /localClippingEnabled/, /let cut\b/, /剖切/]) {
    assert.doesNotMatch(VIEW3D, pat, `view3d.js 仍残留 ${pat}`);
  }
});

test('view3d.js：裸轴换算全部走 designToThree / threeToDesign', () => {
  assert.doesNotMatch(VIEW3D, /new THREE\.Vector3\(p\[0\], z, -p\[1\]\)/, '通道草稿预览的旧写法');
  assert.doesNotMatch(VIEW3D, /new THREE\.Vector3\(y[01], z, -x/, '拖框预览的旧写法');
  assert.doesNotMatch(VIEW3D, /mesh\.position\.set\(cy, z, -cx\)/, '参考面旧定位');
  assert.doesNotMatch(VIEW3D, /\[-hit\[1\], hit\[0\]\]/, '地面点旧反算');
  assert.doesNotMatch(VIEW3D, /drag\.total\[0\] \+= -dz/, 'move 拖动旧累加');
  // 新写法在位：通道草稿 / 拖框 / 参考面 / 地面反算 / move
  assert.match(VIEW3D, /const q = designToThree\(\[p\[0\], p\[1\], z\]\)/, '通道草稿走 designToThree');
  assert.match(VIEW3D, /new THREE\.BoxGeometry\(dx, 0\.02, dy\)/, '参考面尺寸按新口诀');
  assert.match(VIEW3D, /const pos = designToThree\(\[cx, cy, z\]\)/, '参考面位置走 designToThree');
  assert.match(VIEW3D, /threeToDesign\(\[hit\[0\], height, hit\[1\]\]\)/, '地面点反算走 threeToDesign');
  assert.match(VIEW3D, /drag\.total\[0\] \+= dx;/, 'move 拖动 design x = three X');
  assert.match(VIEW3D, /drag\.total\[1\] \+= -dz;/, 'move 拖动 design y = -three Z');
});

test('main.js / index.html / session.js：旧剖切接线全部拆掉；俯览按钮 / 接线 / 会话字段都移除', () => {
  assert.doesNotMatch(MAIN, /state\.cut/, 'main.js 不许再有 state.cut');
  assert.doesNotMatch(MAIN, /setCutaway/, 'main.js 不许再调 setCutaway');
  assert.doesNotMatch(HTML, /data-3d="cut"/, 'index.html 不许再有剖切按钮');
  assert.doesNotMatch(SESSION, /\bcut\b/, 'session.js 白名单不再收 cut（旧会话字段自动丢弃）');
  assert.doesNotMatch(HTML, /data-3d="iso"[^>]*>俯览<\/button>/, '俯览按钮已移除');
  assert.doesNotMatch(MAIN, /state\.iso|setIsometric|onViewSnap/, '俯览接线已移除');
  assert.doesNotMatch(SESSION, /\biso\b/, '旧会话的 iso 字段自动丢弃');
  assert.match(HTML, /data-view="3d"[^>]*>3D（·）<\/button>/, '3D 按钮的快捷键写（·）');
  assert.match(HTML, /data-view="2d"[^>]*>2D（·）<\/button>/, '2D 按钮的快捷键写（·）');
});

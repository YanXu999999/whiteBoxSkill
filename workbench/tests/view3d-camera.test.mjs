// 逐区白盒「恢复默认视角」：相机右 / 上方向、装下 AABB 的距离、以及源码契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import { cameraBasis, fitDistanceForBox, boxCorners } from '../src/renderer/camera-math.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const HTML = read('../src/renderer/index.html');

const near = (a, b, eps = 1e-9) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

// ---------- cameraBasis ----------

test('cameraBasis：正视（视线 +Z）→ right = [1,0,0]、up = [0,1,0]', () => {
  const b = cameraBasis([0, 0, 1]);
  assert.ok(near(b.right, [1, 0, 0]), 'right');
  assert.ok(near(b.up, [0, 1, 0]), 'up');
  assert.ok(Math.abs(len(b.right) - 1) < 1e-9 && Math.abs(len(b.up) - 1) < 1e-9, '两者都是单位向量');
});

test('cameraBasis：多组 (yaw, pitch) 与解析式一致，且 right / up 正交、up 朝上', () => {
  const yaws = [-2.4, -0.7, 0, 0.4, Math.PI * 0.75, 2.9];
  const pitches = [0.12, 0.3, (37 * Math.PI) / 180, 0.9, 1.2];
  for (const y of yaws) {
    for (const p of pitches) {
      const cp = Math.cos(p);
      const sp = Math.sin(p);
      const v = [cp * Math.sin(y), sp, cp * Math.cos(y)];          // 目标 → 相机
      const b = cameraBasis(v);
      // 解析式给的是 worldUp × v 的方向；它长度 = cos p，这里比的是同向单位向量。
      const rightRaw = [cp * Math.cos(y), 0, -cp * Math.sin(y)];
      const rl = Math.hypot(rightRaw[0], rightRaw[1], rightRaw[2]);
      assert.ok(near(b.right, rightRaw.map((x) => x / rl)), `right 方向 (yaw=${y}, pitch=${p})`);
      assert.ok(near(b.up, [-sp * Math.sin(y), cp, -sp * Math.cos(y)]), `up 解析式 (yaw=${y}, pitch=${p})`);
      assert.ok(Math.abs(dot(b.right, v.map((x) => x / Math.hypot(v[0], v[1], v[2])))) < 1e-9, 'right ⊥ 视线');
      assert.ok(Math.abs(dot(b.up, v.map((x) => x / Math.hypot(v[0], v[1], v[2])))) < 1e-9, 'up ⊥ 视线');
      assert.ok(dot(b.up, [0, 1, 0]) > 0, 'up 朝上（不是倒过来的画面）');
      assert.ok(Math.abs(len(b.right) - 1) < 1e-9 && Math.abs(len(b.up) - 1) < 1e-9, '单位向量');
    }
  }
});

test('cameraBasis：退化输入不抛错，返回确定的轴', () => {
  for (const bad of [[0, 1, 0], [0, 0, 0], [NaN, 0, 0], [0, 0, 0.0000000001], null]) {
    const b = cameraBasis(bad);
    assert.ok(Array.isArray(b.right) && b.right.length === 3, 'right 是三元数组');
    assert.ok(Array.isArray(b.up) && b.up.length === 3, 'up 是三元数组');
    assert.ok(b.right.every(Number.isFinite) && b.up.every(Number.isFinite), '不含 NaN / Infinity');
  }
  assert.deepEqual(cameraBasis([0, 1, 0]), { right: [1, 0, 0], up: [0, 0, 1] }, '平行视线走兜底');
  assert.deepEqual(cameraBasis([0, 0, 0]), { right: [1, 0, 0], up: [0, 0, 1] }, '零向量走兜底');
});

test('cameraBasis 的 right 真的是屏幕右：target + right 投影到 NDC x > 0', () => {
  const yaw = Math.PI * 0.75;
  const pitch = (37 * Math.PI) / 180;
  const d = 40;
  const target = [3, 1.5, -2];
  const cam = new THREE.PerspectiveCamera(55, 1.6, 0.05, 4000);
  cam.position.set(
    target[0] + d * Math.cos(pitch) * Math.sin(yaw),
    target[1] + d * Math.sin(pitch),
    target[2] + d * Math.cos(pitch) * Math.cos(yaw),
  );
  cam.up.set(0, 1, 0);
  cam.lookAt(new THREE.Vector3(target[0], target[1], target[2]));
  cam.updateMatrixWorld(true);
  const viewDir = [cam.position.x - target[0], cam.position.y - target[1], cam.position.z - target[2]];
  const { right } = cameraBasis(viewDir);
  const probe = new THREE.Vector3(target[0] + right[0], target[1] + right[1], target[2] + right[2]).project(cam);
  assert.ok(probe.x > 0, '沿 right 走 → 屏幕往右（沿用旧式 left 会得到负值）');
});

// ---------- fitDistanceForBox ----------

/** 按 updateCamera 同款公式摆相机（position = target + d·(cos p·sin y, sin p, cos p·cos y)）。 */
function placeCamera(target, yaw, pitch, d, fovDeg, aspect) {
  const cam = new THREE.PerspectiveCamera(fovDeg, aspect, 0.05, 4000);
  cam.position.set(
    target[0] + d * Math.cos(pitch) * Math.sin(yaw),
    target[1] + d * Math.sin(pitch),
    target[2] + d * Math.cos(pitch) * Math.cos(yaw),
  );
  cam.up.set(0, 1, 0);
  cam.lookAt(new THREE.Vector3(target[0], target[1], target[2]));
  cam.updateMatrixWorld(true);
  return cam;
}

function ndcOf(box, yaw, pitch, d, fovDeg, aspect) {
  const target = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2];
  const cam = placeCamera(target, yaw, pitch, d, fovDeg, aspect);
  return boxCorners(box).map((p) => new THREE.Vector3(p[0], p[1], p[2]).project(cam));
}

const CASES = [
  { name: '长条盒（设计走廊）：yaw 135° / pitch 37° / aspect 1.4',
    box: [-1, 1, 0.5, 2.5, -12, 12], yaw: Math.PI * 0.75, pitch: (37 * Math.PI) / 180, aspect: 1.4 },
  { name: '扁盒（整层地面）：yaw -63° / pitch 17° / aspect 0.6',
    box: [-20, 20, 0, 0.2, -20, 20], yaw: -1.1, pitch: 0.3, aspect: 0.6 },
  { name: '方盒：yaw 23° / pitch 52° / aspect 1',
    box: [-6, 4, 0, 4, -3, 9], yaw: 0.4, pitch: 0.9, aspect: 1 },
];

test('fitDistanceForBox：算出的距离把 8 个角点全部装进视锥（真实 three 投影验证）', () => {
  for (const c of CASES) {
    const d = fitDistanceForBox(c.box, { yaw: c.yaw, pitch: c.pitch, fovDeg: 55, aspect: c.aspect });
    assert.ok(d > 0, `${c.name}：距离为正`);
    const ndc = ndcOf(c.box, c.yaw, c.pitch, d, 55, c.aspect);
    for (const p of ndc) {
      assert.ok(Math.abs(p.x) <= 1 + 1e-9, `${c.name}：|x| ≤ 1（实测 ${p.x}）`);
      assert.ok(Math.abs(p.y) <= 1 + 1e-9, `${c.name}：|y| ≤ 1（实测 ${p.y}）`);
      assert.ok(p.z > -1 && p.z < 1, `${c.name}：z 落在 (−1, 1)（实测 ${p.z}）`);
    }
  }
});

test('fitDistanceForBox：距离「刚好装下」—— 乘 0.94 至少有一个角点出画面', () => {
  for (const c of CASES) {
    const d = fitDistanceForBox(c.box, { yaw: c.yaw, pitch: c.pitch, fovDeg: 55, aspect: c.aspect });
    const tight = ndcOf(c.box, c.yaw, c.pitch, d * 0.94, 55, c.aspect);
    assert.ok(tight.some((p) => Math.abs(p.x) > 1 || Math.abs(p.y) > 1), `${c.name}：收紧 6% 就该溢出`);
  }
});

test('fitDistanceForBox：box 各向放大 → 距离变大（单调）', () => {
  const base = [-4, 4, 0, 3, -5, 5];
  const target = [-0, 1.5, 0];
  const grow = (box, k) => box.map((v, i) => target[i % 3] + (v - target[i % 3]) * k);
  const opts = { yaw: Math.PI * 0.75, pitch: (37 * Math.PI) / 180, fovDeg: 55, aspect: 1.2 };
  let prev = 0;
  for (const k of [0.5, 1, 1.7, 3]) {
    const d = fitDistanceForBox(grow(base, k), opts);
    assert.ok(k === 0.5 || d > prev, `放大 ${k} 倍后距离应变大（${prev} → ${d}）`);
    prev = d;
  }
});

test('fitDistanceForBox：margin / min / max 的夹取', () => {
  const opts = { yaw: 0.9, pitch: 0.6, fovDeg: 55, aspect: 1.3 };
  const tiny = [-0.05, 0.05, 0, 0.05, -0.05, 0.05];
  assert.equal(fitDistanceForBox(tiny, opts), 2, '极小盒夹到 min = 2');
  assert.equal(fitDistanceForBox([-5000, 5000, -5000, 5000, -5000, 5000], opts), 3000, '超大盒夹到 max = 3000');
  const box = [-3, 3, 0, 2, -3, 3];
  const loose = fitDistanceForBox(box, { ...opts, margin: 2 });
  const normal = fitDistanceForBox(box, opts);
  assert.ok(loose > normal, 'margin 变大 → 距离变大');
  assert.ok(Math.abs(loose / normal - 2 / 1.06) < 1e-6, 'margin 线性生效');
  assert.equal(boxCorners(box).length, 8, 'boxCorners 给出 8 个角点');
});

// ---------- 源码契约 ----------

test('view3d：方向修复 —— 平移与按键都走 camBasis，全文不再用 cross(camera.up)', () => {
  assert.match(VIEW3D, /import \{ cameraBasis, fitDistanceForBox \} from '\.\/camera-math\.js';/, '引入纯函数模块');
  assert.match(VIEW3D, /function camBasis\(\)/, '有 camBasis()');
  assert.doesNotMatch(VIEW3D, /cross\(camera\.up\)/, '旧的「视线 × camera.up」写法必须绝迹');

  const panStart = VIEW3D.indexOf("if (drag.type === 'pan') {");
  const panEnd = VIEW3D.indexOf("if (drag.type === 'move') {", panStart);
  assert.ok(panStart > 0 && panEnd > panStart, '找得到平移分支');
  const pan = VIEW3D.slice(panStart, panEnd);
  assert.match(pan, /camBasis\(\)/, '平移用 camBasis()');
  assert.match(pan, /addScaledVector\(right, -\(event\.clientX - drag\.x\) \* scale\)/, '横向平移公式不变');
  assert.match(pan, /addScaledVector\(up, \(event\.clientY - drag\.y\) \* scale\)/, '纵向平移公式不变');

  const tickStart = VIEW3D.indexOf('function tick() {');
  const tickEnd = VIEW3D.indexOf('tick();', tickStart);
  assert.ok(tickStart > 0 && tickEnd > tickStart, '找得到 tick()');
  const tick = VIEW3D.slice(tickStart, tickEnd);
  assert.match(tick, /camBasis\(\)/, 'tick 用 camBasis()');
  assert.match(tick, /if \(keys\.has\('a'\)\) target\.addScaledVector\(right, -speed\);/, 'A 仍沿 right 负向');
  assert.match(tick, /if \(keys\.has\('d'\)\) target\.addScaledVector\(right, speed\);/, 'D 仍沿 right 正向');
  assert.match(tick, /subVectors\(target, camera\.position\); forward\.y = 0;/, 'W / S 的 forward 口径不变');
});

test('view3d：默认视角常量、内容包围盒、resetDefaultView 都在，且老契约没被破', () => {
  assert.match(VIEW3D, /const DEFAULT_YAW = Math\.PI \* 0\.75;/, '默认方位 135°');
  assert.match(VIEW3D, /const DEFAULT_PITCH = THREE\.MathUtils\.degToRad\(37\);/, '默认仰角 37°');
  assert.match(VIEW3D, /const cam = \{ yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH, distance: 90 \};/, '相机初值用同一份常量');
  assert.match(VIEW3D, /function contentBoundsForLevel\(\)/, '内容包围盒');
  assert.match(VIEW3D, /return boxes\.length \? unionAabb\(boxes\) : null;/, '空列表返回 null');
  assert.match(VIEW3D, /if \(overlayVisible\) \{/, '参考面只在显示时计入');
  assert.match(VIEW3D, /function resetDefaultView\(\)/, '恢复默认视角');
  assert.match(VIEW3D, /resetDefaultView,\n\s*reset\(\) \{ fitView\(/, '挂到返回对象上，仍保留 reset → fitView');
  assert.match(VIEW3D, /camera\.fov = BASE_FOV;\n\s*cam\.yaw = DEFAULT_YAW;/, '先复位视场角再定角度');

  // 老口径不许被动：updateCamera 仍不碰距离，fitView 仍是唯一 reset 通道。
  const upd = VIEW3D.slice(VIEW3D.indexOf('function updateCamera()'), VIEW3D.indexOf('function disposeGroup('));
  assert.doesNotMatch(upd, /cam\.distance =/, 'updateCamera 不动相机距离');
  assert.match(VIEW3D, /reset\(\) \{ fitView\(/);
});

test('index.html / main.js：按钮与接线', () => {
  assert.match(HTML, /<button id="btnDefaultView" class="btn tiny" title="恢复默认视角：斜 37° 俯视当前选中层的全部内容">默认视角<\/button>/, '按钮在「全图」旁');
  assert.match(MAIN, /\$\('btnDefaultView'\)\.classList\.toggle\('hidden', !\(is3d && hasModel\)\);/, '只在 3D 显示');
  assert.match(MAIN, /\$\('btnDefaultView'\)\.addEventListener\('click'/, '绑了点击');
  assert.doesNotMatch(MAIN, /state\.iso/, '俯览按钮已移除，默认视角不再需要关俯览');
  assert.match(MAIN, /view3d\.resetDefaultView\(\)/, '调用 resetDefaultView');
  assert.match(MAIN, /if \(!ok\) toast\('这一层还没有内容可展示', ''\);/, '没内容要提示');
});

// 右上角坐标轴（2026-12-11）：固定角标随视角转、点一根轴切到该轴的正视图；世界里的轴尖已移除。
// 纯函数（axis-view）+ 源码契约（view3d / main / style.css），不碰 three 的 DOM / WebGL。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { axisViewAngles, TOP_VIEW_PITCH } from '../src/renderer/axis-view.js';
import { designToThree } from '../src/shared/axis.js';
import { cameraBasis } from '../src/renderer/camera-math.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const CSS = read('../src/renderer/style.css');

function cut(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `找不到 ${startMarker}`);
  const b = endMarker ? src.indexOf(endMarker, a) : -1;
  return b > a ? src.slice(a, b) : src.slice(a);
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** 与 updateCamera 同款摆相机：返回「目标 → 相机」的单位方向。 */
function place(designAxis) {
  const { yaw, pitch } = axisViewAngles(designAxis);
  return {
    yaw,
    pitch,
    dir: unit([Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)]),
  };
}

test('axisViewAngles：点哪根轴，相机就站在那根轴的正方向一侧', () => {
  for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    const target = unit(designToThree(axis));
    const { dir } = place(axis);
    assert.ok(dot(dir, target) > 0.99, `${axis} 的相机应在该轴正方向（实测 ${dot(dir, target)}）`);
  }
});

test('点 +X 前：屏幕右 = +Y 右、屏幕上 = +Z 上（正面视图）', () => {
  const { dir } = place([1, 0, 0]);
  const { right, up } = cameraBasis(dir);
  assert.ok(dot(unit(right), unit(designToThree([0, 1, 0]))) > 0.9999, 'screen right = 右');
  assert.ok(dot(unit(up), unit(designToThree([0, 0, 1]))) > 0.9999, 'screen up = 上');
});

test('点 +Y 右：屏幕右 = 左（-X）、屏幕上 = +Z 上（侧视图）', () => {
  const { dir } = place([0, 1, 0]);
  const { right, up } = cameraBasis(dir);
  assert.ok(dot(unit(right), unit(designToThree([-1, 0, 0]))) > 0.9999, 'screen right = 左');
  assert.ok(dot(unit(up), unit(designToThree([0, 0, 1]))) > 0.9999, 'screen up = 上');
});

test('点 +Z 上：俯视且不与 camera.up 平行；屏幕右 = +X 前、屏幕上 = +Y 右（与 2D 平面图同向）', () => {
  const { yaw, pitch, dir } = place([0, 0, 1]);
  assert.equal(yaw, 0, '正上方时方位角固定 0，画面朝向才稳定');
  assert.ok(pitch < Math.PI / 2, '必须小于 90°，否则视线与 camera.up 平行');
  assert.ok(pitch > (89 * Math.PI) / 180, '只压 0.1°，肉眼仍是正俯视');
  assert.equal(pitch, TOP_VIEW_PITCH);
  const { right, up } = cameraBasis(dir);
  assert.ok(dot(unit(right), unit(designToThree([1, 0, 0]))) > 0.999, 'screen right = 前');
  assert.ok(dot(unit(up), unit(designToThree([0, 1, 0]))) > 0.999, 'screen up = 右');
});

test('axisViewAngles：坏输入不抛错，给一组确定的角度', () => {
  for (const bad of [null, undefined, [], ['a', 'b', 'c'], [NaN, 0, 0]]) {
    const out = axisViewAngles(bad);
    assert.ok(Number.isFinite(out.yaw) && Number.isFinite(out.pitch), `${JSON.stringify(bad)} 应给出有限角度`);
  }
});

// ---------- 源码契约 ----------

test('view3d：轴改成右上角 DOM 角标；世界里的轴尖 / 圆锥 / 标签贴图全部移除', () => {
  assert.match(VIEW3D, /axisGizmo\.className = 'axis-gizmo';/, '建角标容器');
  assert.match(VIEW3D, /host\.appendChild\(axisGizmo\);/, '挂在 3D 画布上（跟着画布走）');
  assert.doesNotMatch(VIEW3D, /axisGroup/, '世界坐标轴分组必须绝迹');
  assert.doesNotMatch(VIEW3D, /buildAxisGizmo\(\)/, '旧的关卡角落轴尖必须绝迹');
  assert.doesNotMatch(VIEW3D, /makeLabel\(/, '旧的 CanvasTexture 轴标签必须绝迹');
  assert.match(VIEW3D, /function buildAxisGizmoDom\(\) \{/, '有新的角标构建函数');
  assert.match(VIEW3D, /const mode = axisMode\(axisModeId\);/, '轴模式（UE / Unity）切换时重建');
  assert.match(VIEW3D, /axisGizmo\.style\.display = 'none';/, '没有模型时角标不显示');
});

test('view3d：角标朝向每次 updateCamera 按真实相机重算（随视角转，轴远的先画）', () => {
  const upd = cut(VIEW3D, 'function updateCamera() {', 'function applyProjection(');
  assert.match(upd, /updateAxisGizmo\(\);/, '相机定好就摆角标');
  const draw = VIEW3D.indexOf('updateAxisGizmo();');
  assert.ok(draw > 0 && draw < VIEW3D.indexOf('renderer.render(scene, camera);'), '先摆角标再渲染');
  const update = cut(VIEW3D, 'function updateAxisGizmo() {', 'function snapViewToAxis(axis) {');
  assert.match(update, /camera\.quaternion\.clone\(\)\.invert\(\)/, '按相机四元数投影');
  assert.match(update, /items\.sort\(\(a, b\) => a\.z - b\.z\);/, '远的先画、近的压在上面');
  assert.match(update, /axisSvg\.appendChild\(it\.node\.g\);/, '顺序变了才重排 DOM');
});

test('view3d：点轴 → 设角度、关掉俯览、通知主控；准星与距离不动', () => {
  assert.match(VIEW3D, /import \{ axisViewAngles \} from '\.\/axis-view\.js';/);
  const snap = cut(VIEW3D, 'function snapViewToAxis(axis) {', '  /** keepCamera');
  assert.match(snap, /const angles = axisViewAngles\(axis\.design\);/, '角度走纯函数');
  assert.match(snap, /iso = false;/, '俯览会强行改角度，点轴时让位');
  assert.match(snap, /cam\.yaw = angles\.yaw;/, '只改方位角');
  assert.match(snap, /cam\.pitch = angles\.pitch;/, '只改仰角');
  assert.doesNotMatch(snap, /cam\.distance\s*=/, '距离（缩放）不动');
  assert.match(snap, /callbacks\.onViewSnap\(axis\.engine\);/, '告诉主控切了视角');
  assert.match(VIEW3D, /g\.addEventListener\('click'/, '轴节点可点');
  assert.match(VIEW3D, /snapViewToAxis\(axis\);/, '点它就切视角');
});

test('style.css：角标固定在 3D 画面右上角，只吃自己这块的指针', () => {
  const block = cut(CSS, '.canvas3d .axis-gizmo {', '}');
  assert.match(block, /position: absolute;/, '覆盖层');
  assert.match(block, /top: 12px;/, '贴顶');
  assert.match(block, /right: 12px;/, '贴右');
  assert.match(block, /pointer-events: auto;/, '角标可点');
  assert.match(CSS, /\.canvas3d \.axis-gizmo-hit \{ stroke: transparent; stroke-width: 18;/, '细线也有足够的点击范围');
});

test('main.js：俯览按钮移除后，点轴切视角不再复位俯览状态或写会话', () => {
  assert.doesNotMatch(MAIN, /state\.iso|onViewSnap/, '主控不再接俯览状态');
  assert.match(VIEW3D, /iso = false;/, 'view3d 内部仍会在点轴时让位，点轴角度不被吸附改写');
});

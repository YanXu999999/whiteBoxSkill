// 相机数学：右 / 上方向与「装下 AABB」的距离。纯函数 —— 不碰 DOM / WebGL / three，
// node --test 可直接 import。相机模型与 view3d.js 的 updateCamera() 完全一致：
//   position = target + d·(cos p·sin y, sin p, cos p·cos y)，up = (0, 1, 0)，lookAt(target)，
//   fovDeg 是竖直视场角（three 的 camera.fov 口径）。

const DEFAULT_MARGIN = 1.06;
const DEFAULT_MIN = 2;
const DEFAULT_MAX = 3000;
const EPS = 1e-12;

/** 退化输入（平行 / 零向量 / 非有限数）的兜底：不抛错，给一组确定的轴。 */
function fallbackBasis() {
  return { right: [1, 0, 0], up: [0, 0, 1] };
}

function isVec3(v) {
  return Boolean(v) && typeof v.length === 'number' && v.length >= 3
    && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function length3(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * 相机的右 / 上方向（世界坐标、单位向量）。
 * @param {number[]} viewDir  目标 → 相机 的向量（可不归一化）
 * @param {number[]} [worldUp=[0,1,0]]
 * @returns {{right:number[], up:number[]}}
 */
export function cameraBasis(viewDir, worldUp = [0, 1, 0]) {
  if (!isVec3(viewDir) || !isVec3(worldUp)) return fallbackBasis();
  const vLen = length3(viewDir);
  if (!(vLen > EPS)) return fallbackBasis();
  const v = [viewDir[0] / vLen, viewDir[1] / vLen, viewDir[2] / vLen];
  const rawRight = cross3(worldUp, v);
  const rLen = length3(rawRight);
  // 视线与 worldUp 平行：右向量无从定义（three 的 lookAt 在这里也没法定死画面朝向）。
  if (!(rLen > 1e-9)) return fallbackBasis();
  const right = [rawRight[0] / rLen, rawRight[1] / rLen, rawRight[2] / rLen];
  const rawUp = cross3(v, right);
  const uLen = length3(rawUp);
  const up = uLen > EPS
    ? [rawUp[0] / uLen, rawUp[1] / uLen, rawUp[2] / uLen]
    : [0, 1, 0];
  return { right, up };
}

/** box 的 8 个角点 [[x,y,z], ...]（测试与 fitDistanceForBox 共用）。 */
export function boxCorners(box) {
  const out = [];
  for (const x of [box[0], box[1]]) {
    for (const y of [box[2], box[3]]) {
      for (const z of [box[4], box[5]]) out.push([x, y, z]);
    }
  }
  return out;
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

/**
 * 让 box 的 8 个角点在给定相机姿态下全部落进视锥所需的距离。
 * @param {number[]} box  three 轴 AABB：[x0,x1,y0,y1,z0,z1]（与 axis.js 的 aabbToThree 同口径）
 * @param {{yaw:number, pitch:number, fovDeg:number, aspect:number, margin?:number, min?:number, max?:number}} opts
 * @returns {number}
 */
export function fitDistanceForBox(box, opts) {
  const o = opts || {};
  const margin = Number.isFinite(o.margin) ? o.margin : DEFAULT_MARGIN;
  const min = Number.isFinite(o.min) ? o.min : DEFAULT_MIN;
  const max = Number.isFinite(o.max) ? o.max : DEFAULT_MAX;
  if (!Array.isArray(box) || box.length !== 6 || !box.every((v) => Number.isFinite(v))) return min;
  const yaw = Number.isFinite(o.yaw) ? o.yaw : 0;
  const pitch = Number.isFinite(o.pitch) ? o.pitch : 0;
  const fovDeg = Number.isFinite(o.fovDeg) ? o.fovDeg : 55;
  const aspect = Number.isFinite(o.aspect) && o.aspect > 0 ? o.aspect : 1;
  const tanV = Math.tan((fovDeg * Math.PI) / 180 / 2);
  const tanH = tanV * aspect;
  if (!(tanV > 0) || !(tanH > 0)) return min;

  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const v = [cp * Math.sin(yaw), sp, cp * Math.cos(yaw)];   // 目标 → 相机（与 updateCamera 同款）
  const { right, up } = cameraBasis(v);
  const f = [-v[0], -v[1], -v[2]];                          // 相机 → 目标：进深方向
  const target = [
    (box[0] + box[1]) / 2,
    (box[2] + box[3]) / 2,
    (box[4] + box[5]) / 2,
  ];

  let required = 0;
  for (const corner of boxCorners(box)) {
    const p = [corner[0] - target[0], corner[1] - target[1], corner[2] - target[2]];
    const depthAt = dot3(p, f);         // 角点在相机前方的位移（depth = d + depthAt）
    const x = Math.abs(dot3(p, right));
    const y = Math.abs(dot3(p, up));
    required = Math.max(required, x / tanH - depthAt, y / tanV - depthAt, -depthAt + 1e-6);
  }
  return clamp(required * margin, min, max);
}

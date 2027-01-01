// 墙段本地坐标系（frame）：把「轴对齐盒」升级成「任意朝向 / 坡度」的墙基。
//
// 设计坐标系：x / y 为平面、z 向上，单位米。frame 的参量：
//   along  ∈ [0, length]          沿 u（墙长）
//   across ∈ [-thickness/2, +]    沿 v（墙厚；v ⟂ u 且水平）
//   up     ∈ [0, height]          沿 w（墙高；w ⟂ u 且 w ⟂ v）
// origin 是「墙底面中线」在 along = 0 处的点，所以 across = 0 就是墙厚中心线。
//
// 纯函数，不依赖 DOM / Electron，可直接被 node --test 调用。
import { pointSegmentDistance, roundTo } from './geometry.js';
import { obbAxes } from './obb.js';

const EPS = 1e-6;
const AXIS_TOL = 1e-9;

function r3(value) {
  return roundTo(Number(value));
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function vec3(x, y, z) {
  return [r3(x), r3(y), r3(z)];
}

/** 轴对齐盒 [x0,x1,y0,y1,z0,z1] + 墙长方向 → frame。 */
export function frameFromBox(box, axis) {
  // origin / 长度保留原始算式，保证与改造前的 spanStart / spanLength 逐位一致。
  if (axis === 'y') {
    return {
      origin: [(box[0] + box[1]) / 2, box[2], box[4]],
      u: [0, 1, 0],
      v: [-1, 0, 0],
      w: [0, 0, 1],
      length: box[3] - box[2],
      thickness: r3(box[1] - box[0]),
      height: r3(box[5] - box[4]),
    };
  }
  return {
    origin: [box[0], (box[2] + box[3]) / 2, box[4]],
    u: [1, 0, 0],
    v: [0, 1, 0],
    w: [0, 0, 1],
    length: box[1] - box[0],
    thickness: r3(box[3] - box[2]),
    height: r3(box[5] - box[4]),
  };
}

/** obb（size = [长, 厚, 高]）→ frame：origin 落到「底面中线起点」。 */
export function frameFromObb(obb) {
  const [u, v, w] = obbAxes(obb);
  const c = obb.center;
  const hx = obb.size[0] / 2;
  const hz = obb.size[2] / 2;
  return {
    origin: vec3(
      c[0] - hx * u[0] - hz * w[0],
      c[1] - hx * u[1] - hz * w[1],
      c[2] - hx * u[2] - hz * w[2],
    ),
    u: [u[0], u[1], u[2]],
    v: [v[0], v[1], v[2]],
    w: [w[0], w[1], w[2]],
    length: r3(obb.size[0]),
    thickness: r3(obb.size[1]),
    height: r3(obb.size[2]),
  };
}

/** frame 上的局部坐标 → 世界坐标。 */
export function framePoint(frame, along, across = 0, up = 0) {
  const a = Number(along) || 0;
  const c = Number(across) || 0;
  const h = Number(up) || 0;
  const [ox, oy, oz] = frame.origin;
  const [ux, uy, uz] = frame.u;
  const [vx, vy, vz] = frame.v;
  const [wx, wy, wz] = frame.w;
  return vec3(
    ox + a * ux + c * vx + h * wx,
    oy + a * uy + c * vy + h * wy,
    oz + a * uz + c * vz + h * wz,
  );
}

/**
 * 点 → frame 的中线投影（只用 XY 平面，与 sideProjection 口径一致，忽略 z）。
 * along 是沿 u 的弧长（clamp 到 [0, length]），t = along / length。
 */
export function frameProject(frame, point) {
  const length = Number(frame.length) || 0;
  const u = frame.u;
  const lineA = [frame.origin[0], frame.origin[1]];
  // 方向向量直接取 u * length：轴对齐时与改造前 spanLength 的算式逐位一致。
  const dx = u[0] * length;
  const dy = u[1] * length;
  const lineB = [lineA[0] + dx, lineA[1] + dy];
  const p = [Number(point[0]) || 0, Number(point[1]) || 0];
  const distance = pointSegmentDistance(p, lineA, lineB);
  const len2 = dx * dx + dy * dy;
  if (len2 <= EPS) {
    return { t: 0, along: 0, distance, center: [lineA[0], lineA[1]], lineA, lineB };
  }
  const t = clamp(((p[0] - lineA[0]) * dx + (p[1] - lineA[1]) * dy) / len2, 0, 1);
  const center = [lineA[0] + t * dx, lineA[1] + t * dy];
  return { t, along: t * length, distance, center, lineA, lineB };
}

function isAxisVector(v) {
  let nonZero = 0;
  for (const c of v) {
    if (Math.abs(c) <= AXIS_TOL) continue;
    if (Math.abs(Math.abs(c) - 1) > AXIS_TOL) return false;
    nonZero += 1;
  }
  return nonZero === 1;
}

/** u / v / w 是否都是「每个分量 ∈ {0, ±1} 且每根轴只有一个非零分量」。 */
export function frameIsAxisAligned(frame) {
  if (!frame) return false;
  return ['u', 'v', 'w'].every((key) => Array.isArray(frame[key])
    && frame[key].length === 3
    && isAxisVector(frame[key]));
}

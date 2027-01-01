// 带朝向的盒体（OBB）：设计坐标系，x / y 为平面、z 向上，单位米。
// yaw 从 +X 转向 +Y 为正（与 UE yaw 同号）；pitch 为正表示沿 yaw 方向升高（上坡），
// 为负表示下坡；roll 绕盒体自己的 u 轴（局部 X）翻滚，缺省 0（2026-12-13 装饰三轴旋转加）。
// 三个角度的组合顺序 = UE 的 Rotator(roll, pitch, yaw)：R = Rz(yaw) · Ry(−pitch) · Rx(roll)，
// 所以同一份数据在 UE 里用同一个 Rotator 就能摆出同样的姿态。
// 纯函数，不依赖 DOM / Electron，可直接被 node --test 调用。
//
// 角点顺序写死为 (su, sv, sw) 枚举：
//   0:(-,-,-) 1:(+,-,-) 2:(+,+,-) 3:(-,+,-) 4:(-,-,+) 5:(+,-,+) 6:(+,+,+) 7:(-,+,+)
import { roundTo } from './geometry.js';

const DEG = Math.PI / 180;

const CORNER_SIGNS = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function finiteTriple(list, positive) {
  if (!Array.isArray(list) || list.length !== 3) return false;
  return list.every((v) => finiteNumber(v) && (!positive || v > 0));
}

/** 结构校验：center 三项有限数；size 三项且均 > 0；yaw / pitch 有限数；roll 可选、有限数。 */
export function isObb(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!finiteTriple(value.center, false)) return false;
  if (!finiteTriple(value.size, true)) return false;
  if (!finiteNumber(value.yaw) || !finiteNumber(value.pitch)) return false;
  return value.roll == null || finiteNumber(value.roll);
}

/** yaw 归一到 (-180, 180]（度）。 */
function normalizeYaw(yaw) {
  let v = ((yaw % 360) + 360) % 360;   // [0, 360)
  if (v > 180) v -= 360;               // (-180, 180]
  v = roundTo(v, 3);
  if (v <= -180) v += 360;             // -179.9999 舍入后别落到开区间外
  return v;
}

/** 归一化：center / size 逐项 r3；yaw / roll → (-180, 180]；pitch → [−pitchLimit, pitchLimit]。
 *  pitchLimit 缺省 89（坡道 / 墙段等既有构件的老口径不变）；装饰三轴旋转传 180，
 *  这样圆柱 / 立方体能正好躺平（pitch 90）或翻过来（pitch 180）。非法输入返回 null。 */
export function makeObb({
  center, size, yaw = 0, pitch = 0, roll = 0, pitchLimit = 89,
} = {}) {
  if (!finiteTriple(center, false)) return null;
  if (!finiteTriple(size, true)) return null;
  if (!finiteNumber(yaw) || !finiteNumber(pitch) || !finiteNumber(roll)) return null;
  const limit = finiteNumber(pitchLimit) ? Math.abs(pitchLimit) : 89;
  return {
    center: center.map((v) => roundTo(v, 3)),
    size: size.map((v) => roundTo(v, 3)),
    yaw: normalizeYaw(yaw),
    pitch: roundTo(Math.max(-limit, Math.min(limit, pitch)), 3),
    roll: normalizeYaw(roll),
  };
}

/** 三根本地轴 u / v / w（w 为盒体法向）。roll 绕 u 转，缺省 0 时与旧口径逐值一致。 */
export function obbAxes(obb) {
  const yaw = obb.yaw * DEG;
  const pitch = obb.pitch * DEG;
  const roll = (Number(obb.roll) || 0) * DEG;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const u = [cy * cp, sy * cp, sp];
  const v0 = [-sy, cy, 0];
  const w0 = [-cy * sp, -sy * sp, cp];
  if (Math.abs(roll) < 1e-12) return [u, v0, w0];
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  return [
    u,
    [v0[0] * cr + w0[0] * sr, v0[1] * cr + w0[1] * sr, v0[2] * cr + w0[2] * sr],
    [w0[0] * cr - v0[0] * sr, w0[1] * cr - v0[1] * sr, w0[2] * cr - v0[2] * sr],
  ];
}

/** 8 个角点 [x, y, z]，顺序见文件头。 */
export function obbCorners(obb) {
  const [u, v, w] = obbAxes(obb);
  const c = obb.center;
  const hx = obb.size[0] / 2;
  const hy = obb.size[1] / 2;
  const hz = obb.size[2] / 2;
  return CORNER_SIGNS.map(([su, sv, sw]) => [
    roundTo(c[0] + su * hx * u[0] + sv * hy * v[0] + sw * hz * w[0], 3),
    roundTo(c[1] + su * hx * u[1] + sv * hy * v[1] + sw * hz * w[1], 3),
    roundTo(c[2] + su * hx * u[2] + sv * hy * v[2] + sw * hz * w[2], 3),
  ]);
}

/** 世界轴对齐包围盒 [x0,x1,y0,y1,z0,z1]，r3。 */
export function obbAabb(obb) {
  const out = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (const p of obbCorners(obb)) {
    for (let i = 0; i < 3; i += 1) {
      out[i * 2] = Math.min(out[i * 2], p[i]);
      out[i * 2 + 1] = Math.max(out[i * 2 + 1], p[i]);
    }
  }
  return out.map((v) => roundTo(v, 3));
}

/**
 * 平面点集的凸包（逆时针，最多 6 点…实际按输入点集给），已 r3。
 * 俯视投影的共用底座：盒体角点、圆柱 / 圆锥的投影采样点都走这里。
 */
export function planHull(points) {
  const pts = [];
  for (const p of points) {
    if (!Array.isArray(p) || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) continue;
    const q = [Number(p[0]), Number(p[1])];
    if (!pts.some((r) => Math.abs(r[0] - q[0]) < 1e-9 && Math.abs(r[1] - q[1]) < 1e-9)) pts.push(q);
  }
  if (pts.length < 3) return pts;
  pts.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-12) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-12) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper).map((p) => [roundTo(p[0], 3), roundTo(p[1], 3)]);
}

/**
 * 俯视投影多边形：8 角点 XY 的凸包，逆时针（标准数学坐标系），最多 6 点。
 * 返回 [[x, y], ...]，已 r3。
 */
export function obbPlanPolygon(obb) {
  return planHull(obbCorners(obb).map((p) => [p[0], p[1]]));
}

/** 点是否落在俯视投影（凸包）内；边界算内。 */
export function pointInObbPlan(obb, x, y) {
  const poly = obbPlanPolygon(obb);
  if (poly.length < 3) return false;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cr = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (cr < -1e-9) return false;   // 凸包是逆时针：叉积非负才在内
  }
  return true;
}

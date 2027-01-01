// 窄檐（ledge）挂在墙上的「檐板自身方向」（2026-12-11 用户口径：檐板角度要跟着墙体走）。
//
// 问题：檐板 3 × 0.8 m 挂在 45° 斜墙上时，世界轴对齐包围盒是 2.69 × 2.69 的**方块**。
// 二维以前按包围盒画方块、按包围盒的边长写回宽 / 挑出，所以斜墙上的窄檐会变成一个
// 又胖又改不动的方块。这里给出一套按檐板自己方向（u 沿墙、v 挑出）的平面基与句柄缩放：
// 二维按它画选中框 / 8 个手柄，拖手柄时按「沿墙长 / 挑出」两轴改参数，不再碰包围盒。
//
// 纯函数（不依赖 DOM / Electron），可直接被 node --test 调用。
import { roundTo, snap } from './geometry.js';

const DEG = Math.PI / 180;

/** 檐板宽 / 挑出的下限，与 leveltools 里 set-tool-field 的下限一致。 */
export const LEDGE_MIN_WIDTH = 0.6;
export const LEDGE_MIN_DEPTH = 0.2;

/** 8 个句柄的（沿墙符号, 挑出符号）：-1 起点侧 / 0 中 / +1 终点侧。 */
export const LEDGE_HANDLE_SIGNS = [
  [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
];

export function ledgeHandleId(along, across) {
  return `lh:${along}:${across}`;
}

/** `lh:<沿墙>:<挑出>` → { along, across }；不是檐板句柄返回 null。 */
export function parseLedgeHandle(handle) {
  const match = /^lh:(-?\d+):(-?\d+)$/.exec(String(handle == null ? '' : handle));
  if (!match) return null;
  const along = Number(match[1]);
  const across = Number(match[2]);
  if (![-1, 0, 1].includes(along) || ![-1, 0, 1].includes(across)) return null;
  if (!along && !across) return null;
  return { along, across };
}

/**
 * 檐板 obb → 平面基 { center, u（沿墙）, v（挑出）, width, depth, out }。
 * 朝向取 obb 的 yaw（宿主的 frame.u，斜墙就是斜的）；out 跟工具记录一致（±1，墙的哪一侧挑出去）。
 */
export function ledgePlanFrame(obb, out = 1) {
  if (!obb || !Array.isArray(obb.center) || !Array.isArray(obb.size)) return null;
  const rad = (Number(obb.yaw) || 0) * DEG;
  const u = [Math.cos(rad), Math.sin(rad)];
  const v = [-u[1], u[0]];
  const width = Number(obb.size[0]);
  const depth = Number(obb.size[1]);
  if (!Number.isFinite(width) || !Number.isFinite(depth)) return null;
  return {
    center: [Number(obb.center[0]) || 0, Number(obb.center[1]) || 0],
    u,
    v,
    width: Math.max(LEDGE_MIN_WIDTH, width),
    depth: Math.max(LEDGE_MIN_DEPTH, depth),
    out: Number(out) === -1 ? -1 : 1,
  };
}

/** 檐板平面四角（世界坐标，逆时针 / 顺时针按 u → v）：画选中框用。 */
export function ledgePlanCorners(frame) {
  if (!frame) return [];
  const hw = frame.width / 2;
  const hd = frame.depth / 2;
  const at = (sa, sc) => [
    roundTo(frame.center[0] + frame.u[0] * sa * hw + frame.v[0] * sc * hd, 3),
    roundTo(frame.center[1] + frame.u[1] * sa * hw + frame.v[1] * sc * hd, 3),
  ];
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
}

/**
 * 抓手柄拖到 point：按檐板自己的两轴算出新的宽 / 挑出 / 檐板中心（世界坐标）。
 *
 * - 沿墙：拖的那一端跟手、另一端原地不动（和轴对齐墙上的老手感一致），撞下限后停在 0.6 m。
 * - 挑出：檐板必须贴墙（D1），**靠墙那一侧永远不动**；抓外侧手柄时外侧就落在指针上，
 *   抓靠墙那侧手柄时按拖动增量算（往里拖变薄、往外拖变厚），方向感一致。
 * 返回值直接喂 leveltools.resizeLedgePlan：{ width, depth, center }。
 */
export function resizeLedgeByHandle(frame, handle, point, step = 0) {
  const hit = parseLedgeHandle(handle);
  if (!hit || !frame) return null;
  const width = Math.max(LEDGE_MIN_WIDTH, Number(frame.width) || LEDGE_MIN_WIDTH);
  const depth = Math.max(LEDGE_MIN_DEPTH, Number(frame.depth) || LEDGE_MIN_DEPTH);
  const out = Number(frame.out) === -1 ? -1 : 1;
  const u = frame.u;
  const v = frame.v;
  const dx = (Number(point[0]) || 0) - frame.center[0];
  const dy = (Number(point[1]) || 0) - frame.center[1];
  const rawAlong = dx * u[0] + dy * u[1];
  const rawAcross = dx * v[0] + dy * v[1];
  const along = step ? snap(rawAlong, step) : rawAlong;
  const across = step ? snap(rawAcross, step) : rawAcross;

  let a0 = -width / 2;
  let a1 = width / 2;
  if (hit.along < 0) a0 = Math.min(along, a1 - LEDGE_MIN_WIDTH);
  else if (hit.along > 0) a1 = Math.max(along, a0 + LEDGE_MIN_WIDTH);
  const nextWidth = Math.max(LEDGE_MIN_WIDTH, a1 - a0);

  let nextDepth = depth;
  if (hit.across !== 0) {
    const grab = (hit.across * depth) / 2;
    nextDepth = Math.max(LEDGE_MIN_DEPTH, depth + out * (across - grab));
  }

  // 沿墙：檐板中心跟着「拖的那端」平移一半；挑出：只有外侧动了，中心跟着挪半个增量，
  // 这样靠墙那一面（离墙中心线 out · 墙厚/2）一直在原地。
  const shiftAlong = (a0 + a1) / 2;
  const shiftAcross = (out * (nextDepth - depth)) / 2;
  return {
    width: roundTo(nextWidth, 3),
    depth: roundTo(nextDepth, 3),
    center: [
      roundTo(frame.center[0] + u[0] * shiftAlong + v[0] * shiftAcross, 3),
      roundTo(frame.center[1] + u[1] * shiftAlong + v[1] * shiftAcross, 3),
    ],
  };
}

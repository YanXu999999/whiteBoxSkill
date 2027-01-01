// 窗户（墙上开口）的「沿墙方向」平面基与横向缩放手柄（2026-12-12 用户口径：
// 房间墙上的窗要能直接横向拖宽，不再只能去右栏数字框里改）。
//
// 问题与窄檐（ledge-frame.js）同源：窗只物化一块窗台板（宽 × 墙厚 + 0.1 × 板厚），
// 挂在 45° 斜墙上时世界轴对齐包围盒比洞口大一圈；按包围盒缩放会把窗撑成方块、
// 而且宽 / 深两个方向都会动。这里只取「沿墙」一根轴：
//   - 2D 只画两个横向手柄（左右两端，跟着墙的方向摆，斜墙也是斜的）；
//   - 拖哪个手柄，那一端跟手、另一端原地不动（和轴对齐墙上的老手感一致）；
//   - 窗高 / 窗台高不在手柄里改，仍走右栏参数（用户这次只要横向）。
//
// 纯函数（不依赖 DOM / Electron），可直接被 node --test 调用。
import { roundTo, snap } from './geometry.js';

const DEG = Math.PI / 180;

/** 窗宽下限，与 leveltools 的 setOpeningWidth / 工具默认值一致（0.4 m）。 */
export const OPENING_MIN_WIDTH = 0.4;

/** 两个手柄的沿墙符号：-1 起点侧（左 / 下）、+1 终点侧（右 / 上）。 */
export const OPENING_HANDLE_SIGNS = [-1, 1];

export function openingHandleId(along) {
  return `oh:${along}`;
}

/** `oh:<沿墙>` → { along }；不是窗户手柄返回 null。 */
export function parseOpeningHandle(handle) {
  const match = /^oh:(-?\d+)$/.exec(String(handle == null ? '' : handle));
  if (!match) return null;
  const along = Number(match[1]);
  if (along !== -1 && along !== 1) return null;
  return { along };
}

/**
 * 窗台板 obb → 平面基 { center, u（沿墙）, v（墙厚方向）, width, depth }。
 * 朝向取 obb 的 yaw（宿主的 frame.u：斜墙就是斜的；坡道墙上只有水平分量）。
 */
export function openingPlanFrame(obb) {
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
    width: Math.max(OPENING_MIN_WIDTH, width),
    depth,
  };
}

/**
 * 抓手柄拖到 point：按窗自己的沿墙轴算新的宽与中心（世界坐标）。
 * 拖的那一端跟手、另一端原地不动；撞到下限 0.4 m 就停住。
 * 返回值 { width, center } 交给 leveltools.resizeOpeningPlan 写回工具参数。
 */
export function resizeOpeningByHandle(frame, handle, point, step = 0) {
  const hit = parseOpeningHandle(handle);
  if (!hit || !frame) return null;
  const width = Math.max(OPENING_MIN_WIDTH, Number(frame.width) || OPENING_MIN_WIDTH);
  const u = frame.u;
  const dx = (Number(point[0]) || 0) - frame.center[0];
  const dy = (Number(point[1]) || 0) - frame.center[1];
  const raw = dx * u[0] + dy * u[1];
  const along = step ? snap(raw, step) : roundTo(raw, 3);

  let a0 = -width / 2;
  let a1 = width / 2;
  if (hit.along < 0) a0 = Math.min(along, a1 - OPENING_MIN_WIDTH);
  else a1 = Math.max(along, a0 + OPENING_MIN_WIDTH);
  const nextWidth = Math.max(OPENING_MIN_WIDTH, a1 - a0);
  // 中心跟着「动过的那一端」挪一半：没抓的那一端一直在原来的位置。
  const shift = (a0 + a1) / 2;
  return {
    width: roundTo(nextWidth, 3),
    center: [
      roundTo(frame.center[0] + u[0] * shift, 3),
      roundTo(frame.center[1] + u[1] * shift, 3),
    ],
  };
}

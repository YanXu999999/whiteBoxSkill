// 通道路径的起草与坡度换算：纯函数，不依赖 DOM / Electron / leveltools。
// 起草按「上一个点 → 鼠标位置」自由取方向（按住 Shift 临时锁回正交）；
// 每段坡度用角度（°）或爬升高度（m）表达，上限取 design/design.md 的 maxSlopeDeg = 44°。
import { snap, roundTo } from './geometry.js';

/** design/design.md:66 maxSlopeDeg。正 = 上坡，负 = 下坡，0 = 平面。 */
export const MAX_SLOPE_DEG = 44;

/** 起草点：自由方向；lockOrtho 为真且有 prev 时退回正交。返回新数组，不改入参。 */
export function draftPoint(raw, prev, step, lockOrtho) {
  let x = step ? snap(raw[0], step) : roundTo(raw[0]);
  let y = step ? snap(raw[1], step) : roundTo(raw[1]);
  if (prev && lockOrtho) {
    const dx = x - prev[0];
    const dy = y - prev[1];
    if (Math.abs(dx) >= Math.abs(dy)) y = prev[1];
    else x = prev[0];
  }
  return [roundTo(x), roundTo(y)];
}

/** 角度（°）→ 爬升高度：run × tan(deg)。 */
export function slopeFromAngle(run, deg) {
  return run * Math.tan((deg * Math.PI) / 180);
}

/** 爬升高度 → 角度（°）：atan2(rise, run)。 */
export function angleFromRise(run, rise) {
  return (Math.atan2(rise, run) * 180) / Math.PI;
}

/** 一段的坡度：run = 水平长度，rise = 终点 z − 起点 z，angleDeg = atan2(rise, run) 转度。 */
export function segmentSlope(a, b) {
  const run = Math.hypot(Number(b[0]) - Number(a[0]), Number(b[1]) - Number(a[1]));
  const za = Number.isFinite(Number(a[2])) ? Number(a[2]) : 0;
  const zb = Number.isFinite(Number(b[2])) ? Number(b[2]) : 0;
  const rise = zb - za;
  return { run, rise, angleDeg: angleFromRise(run, rise) };
}

/**
 * 改第 index 段的坡度。input = { kind: 'angle' | 'rise', value: number }。
 * 成功返回 { ok: true, path }（新数组，不改入参）；失败返回 { ok: false, reason }。
 * 只动 index 之后的 z：本段终点 = 起点 z + rise，后续点整体平移 delta，后续各段的坡度不变。
 */
export function applySegmentSlope(path, index, input, maxDeg = MAX_SLOPE_DEG) {
  if (!Array.isArray(path) || path.length < 2) return { ok: false, reason: '通道路径至少两个点' };
  if (!Number.isInteger(index) || index < 0 || index > path.length - 2) return { ok: false, reason: '没有这一段' };
  if (!input || typeof input.value !== 'number' || !Number.isFinite(input.value)) {
    return { ok: false, reason: '不是有效数字' };
  }
  const a = path[index];
  const b = path[index + 1];
  const run = Math.hypot(Number(b[0]) - Number(a[0]), Number(b[1]) - Number(a[1]));
  if (!(run >= 1e-6)) return { ok: false, reason: '这一段没有水平长度' };
  const za = Number.isFinite(Number(a[2])) ? Number(a[2]) : 0;
  const zb = Number.isFinite(Number(b[2])) ? Number(b[2]) : 0;
  const oldRise = zb - za;
  const value = input.value;
  let rise;
  if (input.kind === 'angle') {
    if (Math.abs(value) > maxDeg) return { ok: false, reason: '坡度超出上限 ' + maxDeg + '°（design.md maxSlopeDeg）' };
    rise = slopeFromAngle(run, value);
  } else if (input.kind === 'rise') {
    rise = value;
    const angle = angleFromRise(run, rise);
    if (Math.abs(angle) > maxDeg) return { ok: false, reason: '坡度超出上限 ' + maxDeg + '°（design.md maxSlopeDeg）' };
  } else {
    return { ok: false, reason: '坡度输入类型不对' };
  }
  const delta = rise - oldRise;
  const next = path.map((p) => [
    Number(p[0]),
    Number(p[1]),
    Number.isFinite(Number(p[2])) ? Number(p[2]) : 0,
  ]);
  next[index + 1][2] = next[index][2] + rise;
  for (let j = index + 2; j < next.length; j += 1) next[j][2] += delta;
  return { ok: true, path: next };
}

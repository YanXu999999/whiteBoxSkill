// 3D 视图的键盘移动速度倍率：纯函数，不碰 DOM / three，便于 node --test 直接 import。

export const SPEED_MIN = 0.25;
export const SPEED_MAX = 8;
export const SPEED_STEP = 1.25;
export const SPEED_DEFAULT = 1;

/** 夹到 [SPEED_MIN, SPEED_MAX]；非有限数返回 SPEED_DEFAULT。 */
export function clampSpeedScale(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SPEED_DEFAULT;
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, value));
}

/** direction：+1 提高 / -1 降低；其它值视为 0（不变）。返回夹取后的倍率。 */
export function stepSpeedScale(current, direction) {
  const base = clampSpeedScale(current);
  const dir = typeof direction === 'number' && Number.isFinite(direction) ? direction : 0;
  if (dir === 0) return base;
  return clampSpeedScale(dir > 0 ? base * SPEED_STEP : base / SPEED_STEP);
}

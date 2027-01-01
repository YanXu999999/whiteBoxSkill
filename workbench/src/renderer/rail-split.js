// 白盒左栏上下分隔条：上方工具区（图层 / 地形工具）与下方内容区（流程节点 / 内容）之间可拖动改高度。
// 这里只做纯计算（无 DOM），拖拽接线在 main.js；上下两截各自的滚动区域由 style.css 负责。

export const RAIL_SPLIT_MIN_TOP = 120;
export const RAIL_SPLIT_MIN_BOTTOM = 140;
export const RAIL_SPLIT_STEP = 16;

/** 扣掉分隔条与底脚后，上方工具区允许的高度范围。空间很小时两边各留约 45%，不把任何一边挤没。 */
export function railSplitRange(total, { minTop = RAIL_SPLIT_MIN_TOP, minBottom = RAIL_SPLIT_MIN_BOTTOM } = {}) {
  const t = Number(total);
  if (!Number.isFinite(t) || t <= 0) return { min: 0, max: 0 };
  const reserveTop = Math.min(minTop, t * 0.45);
  const reserveBottom = Math.min(minBottom, t * 0.45);
  const lo = Math.round(reserveTop);
  const hi = Math.round(t - reserveBottom);
  if (hi < lo) {
    const mid = Math.round(t / 2);
    return { min: mid, max: mid };
  }
  return { min: lo, max: hi };
}

/** 把想要的高度夹进范围并取整（输入不是有限数就给下限）。 */
export function clampRailTop(value, range) {
  const lo = range && Number.isFinite(range.min) ? range.min : 0;
  const hi = range && Number.isFinite(range.max) ? Math.max(lo, range.max) : lo;
  const v = Number(value);
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

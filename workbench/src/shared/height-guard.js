// 楼层带保护：把「构件高度区间是否还在所有楼层带里」收成纯函数（TASK-035）。
// 判定口径与 edit.js 的 planOutOfBandRemoval 完全一致：带外 = !bands.some(z <= zmax && top >= z)；
// 一条带都没有（老工程 / 还没填高度区间）时一律放行 —— 与「没有带就不清理」同口径。
// 纯函数：不 import DOM / three / leveltools。

/** 楼层带：只保留 z 与 zmax 都是有限数的层（没有 zmax 的层不构成带）。 */
export function bandsOf(levels) {
  const list = Array.isArray(levels) ? levels : [];
  const bands = [];
  for (const level of list) {
    if (!level || typeof level !== 'object') continue;
    const z = Number(level.z);
    const zmax = level.zmax == null ? NaN : Number(level.zmax);
    if (!Number.isFinite(z) || !Number.isFinite(zmax)) continue;
    bands.push({ z, zmax });
  }
  return bands;
}

/**
 * 区间 [zLow, zHigh] 是否与任一楼层带相交（闭区间）。
 * 非有限数的一端用另一端代替（点语义），两端都不是有限数时放行（不产生 NaN 比较）。
 */
export function intervalInBands(levels, zLow, zHigh) {
  const bands = bandsOf(levels);
  if (!bands.length) return true;
  const lowRaw = Number(zLow);
  const highRaw = Number(zHigh);
  const low = Number.isFinite(lowRaw) ? lowRaw : (Number.isFinite(highRaw) ? highRaw : NaN);
  const high = Number.isFinite(highRaw) ? highRaw : low;
  if (!Number.isFinite(low) || !Number.isFinite(high)) return true;
  return bands.some((level) => low <= level.zmax && high >= level.z);
}

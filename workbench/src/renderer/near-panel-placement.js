// 近旁快捷面板的落点算法（纯函数，画布像素）：
// zone = 面板必须避开的对象安全范围（坐标轴手柄 / 旋转圈 / 2D 选中手柄），gap = 额外留出的距离。

export function nearPanelOverlapArea(rect, zone) {
  const w = Math.min(rect.left + rect.w, zone.r) - Math.max(rect.left, zone.l);
  const h = Math.min(rect.top + rect.h, zone.b) - Math.max(rect.top, zone.t);
  return w > 0 && h > 0 ? w * h : 0;
}

/** 面板落点：先右、再左、上、下；始终避开安全范围并留在视口内。放不下就逐步收小额外间距。 */
export function nearPanelPlacement(hostW, hostH, w, h, anchor, zone) {
  const margin = 12;
  const maxLeft = hostW - w - margin;
  const maxTop = hostH - h - margin;
  if (maxLeft < margin || maxTop < margin) return { left: Math.max(0, margin), top: Math.max(0, margin) };
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const zoneRect = { l: zone.l, t: zone.t, r: zone.r, b: zone.b };
  const yBias = () => clamp(anchor.y - h * 0.72, margin, maxTop);
  const xMid = () => clamp(anchor.x - w / 2, margin, maxLeft);
  const fit = (gap) => {
    const list = [
      { left: zone.r + gap, top: yBias() },
      { left: zone.l - gap - w, top: yBias() },
      { left: xMid(), top: zone.t - gap - h },
      { left: xMid(), top: zone.b + gap },
    ];
    for (const item of list) {
      if (item.left < margin || item.top < margin
        || item.left + w > hostW - margin || item.top + h > hostH - margin) continue;
      if (nearPanelOverlapArea({ left: item.left, top: item.top, w, h }, zoneRect) > 0) continue;
      return item;
    }
    return null;
  };
  for (const gap of [zone.gap, zone.gap * 0.6, 18, 8]) {
    const hit = fit(gap);
    if (hit) return hit;
  }
  // 极端窄窗口：保证面板完整可见，选挡住手柄最少的一侧。
  const rest = [
    { left: clamp(zone.r + 8, margin, maxLeft), top: yBias() },
    { left: clamp(zone.l - 8 - w, margin, maxLeft), top: yBias() },
    { left: xMid(), top: clamp(zone.t - 8 - h, margin, maxTop) },
    { left: xMid(), top: clamp(zone.b + 8, margin, maxTop) },
  ];
  let best = rest[0];
  let bestArea = Infinity;
  for (const item of rest) {
    const area = nearPanelOverlapArea({ left: item.left, top: item.top, w, h }, zoneRect);
    if (area < bestArea) { bestArea = area; best = item; }
  }
  return best;
}

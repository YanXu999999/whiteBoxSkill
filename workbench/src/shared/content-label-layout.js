// 内容文字的屏幕避让（2D / 3D 共用）：输入屏幕锚点 + 已分好档的文字行，输出放得下的框。
// 选中 / 悬停（priority 最高）一定保留；其余互相压住时先保留信息更全的（priority 高），
// 放不下的暂时隐藏，不画引线（2026-12-23 用户定）。
import { estimateLabelWidth } from './content-labels.js';

export const CONTENT_LABEL_FONT = 14;
export const CONTENT_LABEL_SUB_FONT = 13;
export const CONTENT_LABEL_LINE_HEIGHT = 17;
export const CONTENT_LABEL_PAD_X = 5;
export const CONTENT_LABEL_PAD_Y = 3;
export const CONTENT_LABEL_MARGIN = 4;

/** 一条标签的屏幕盒子大小（像素）。第一行 14px，后面的行 13px。 */
export function contentLabelSize(lines) {
  const list = Array.isArray(lines) ? lines : [];
  let maxW = 0;
  for (let i = 0; i < list.length; i += 1) {
    maxW = Math.max(maxW, estimateLabelWidth(list[i], i === 0 ? CONTENT_LABEL_FONT : CONTENT_LABEL_SUB_FONT));
  }
  return {
    w: maxW + CONTENT_LABEL_PAD_X * 2,
    h: Math.max(1, list.length) * CONTENT_LABEL_LINE_HEIGHT + CONTENT_LABEL_PAD_Y * 2,
  };
}

function overlap(a, b, gap = 2) {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x
    && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

/**
 * @param {Array<{key:string, lines:string[], anchorX:number, anchorY:number, gap:number, priority:number}>} items
 * @param {{width:number,height:number}} viewport
 * @returns same items + { x, y, w, h } (只含放得下的；priority > 0 的一律保留)
 */
export function layoutContentLabels(items, viewport) {
  const width = Math.max(1, Number(viewport && viewport.width) || 1);
  const height = Math.max(1, Number(viewport && viewport.height) || 1);
  const ordered = (Array.isArray(items) ? items.slice() : []).sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));
  const placed = [];
  for (const item of ordered) {
    if (!item || !Array.isArray(item.lines) || !item.lines.length) continue;
    const priority = Number(item.priority) || 0;
    const { w, h } = contentLabelSize(item.lines);
    let x = Number(item.anchorX) - w / 2;
    let y = Number(item.anchorY) + (Number(item.gap) || 0);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    x = Math.max(CONTENT_LABEL_MARGIN, Math.min(width - w - CONTENT_LABEL_MARGIN, x));
    // 下面放不下就翻到上面；上面也放不下就仍夹进画面内。
    if (y + h > height - CONTENT_LABEL_MARGIN) {
      const above = Number(item.anchorY) - (Number(item.gap) || 0) - h;
      y = above >= CONTENT_LABEL_MARGIN ? above : Math.max(CONTENT_LABEL_MARGIN, height - h - CONTENT_LABEL_MARGIN);
    }
    const box = { x, y, w, h };
    // 选中 / 悬停（forced）一律保留；其余（包括近档）互相压住时只留先放的。
    if (!item.forced && placed.some((other) => overlap(box, other.box))) continue;
    placed.push({ ...item, x, y, w, h, box });
  }
  return placed;
}

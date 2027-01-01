// 拱桥在二维里的画法（拱只在 3D 侧起作用）：
// 拱只改 z、不改平面形状，所以二维按「没有拱的同一条桥」的平面分解画 —— 桥仍是原来那条直带，
// 块与块之间的接缝、重叠（斜板俯视会外扩一点）都不会露出来。
//   · 平面分解来自 leveltools 的 spanPlanParts（拱高按 0 算）；
//   · 每块多边形先合成、再整体给一次透明度（<g opacity>），重叠的部分才不会叠深；
//   · 外轮廓只描「不属于其它块内部」的边（outerEdges）。
//
// 纯函数：不依赖 DOM / Electron，node --test 直接调。
import { spanPlanParts } from './leveltools.js';

/** 有拱高的桥 / 断桥工具 id 集合（没有拱桥时是空集，调用方整段跳过）。 */
export function archedBridgeIds(tools) {
  const ids = new Set();
  for (const tool of Array.isArray(tools) ? tools : []) {
    if (!tool || (tool.type !== 'bridge' && tool.type !== 'brokenbridge')) continue;
    if (Number(tool.archHeight) > 1e-6) ids.add(tool.id);
  }
  return ids;
}

/** 点是否在多边形内（射线法；边界算内）。poly = [[x,y], …] */
export function pointInPolygon(poly, x, y) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const xi = Number(poly[i][0]);
    const yi = Number(poly[i][1]);
    const xj = Number(poly[j][0]);
    const yj = Number(poly[j][1]);
    const cross = (x - xi) * (yj - yi) - (y - yi) * (xj - xi);
    const onEdge = Math.abs(cross) <= 1e-9
      && x >= Math.min(xi, xj) - 1e-9 && x <= Math.max(xi, xj) + 1e-9
      && y >= Math.min(yi, yj) - 1e-9 && y <= Math.max(yi, yj) + 1e-9;
    if (onEdge) return true;
    if ((yi > y) !== (yj > y)) {
      const at = xi + ((y - yi) * (xj - xi)) / (yj - yi);
      if (x < at) inside = !inside;
    }
  }
  return inside;
}

/** 一组平面多边形要描的边：跳过「中点落在另一块多边形里」的边（那是块与块之间的接缝）。 */
export function outerEdges(polys) {
  const edges = [];
  const list = (Array.isArray(polys) ? polys : []).filter((p) => Array.isArray(p) && p.length >= 3);
  for (let i = 0; i < list.length; i += 1) {
    const poly = list[i];
    for (let k = 0; k < poly.length; k += 1) {
      const a = poly[k];
      const b = poly[(k + 1) % poly.length];
      const mx = (Number(a[0]) + Number(b[0])) / 2;
      const my = (Number(a[1]) + Number(b[1])) / 2;
      let covered = false;
      for (let j = 0; j < list.length && !covered; j += 1) {
        if (j === i) continue;
        covered = pointInPolygon(list[j], mx, my);
      }
      if (!covered) edges.push([a, b]);
    }
  }
  return edges;
}

/** 某座拱桥的平面分解（按 kind 分组：bridge = 桥面，railing / wall = 两侧）。 */
export function archBridgePlan(tool) {
  const groups = new Map();
  for (const item of spanPlanParts(tool)) {
    if (!groups.has(item.kind)) groups.set(item.kind, []);
    groups.get(item.kind).push(item.poly);
  }
  return groups;
}

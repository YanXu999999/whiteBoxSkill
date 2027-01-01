// 二维「底面拼块」的合并口径：房间 / 自定义房间 / 通道 / 桥会把一整片地面物化成很多块
// （自定义房间的斜边按 x 切片、通道和桥每段一块、桥有拱时每段再切短块），每块各描一圈边，
// 条与条之间就露出一道道线，看着不像一整片。这里把「同一个工具 + 同一种 kind」的块合成一片：
//   · 填一次、只给一次透明度（块间重叠不叠深）；
//   · 只描不属于别的块内部的边（复用 bridge-plan 的 outerEdges）。
// 纯函数：不依赖 DOM，node --test 直接调。
import { obbPlanPolygon } from './obb.js';

/** 会被合片画的 kind：可走的地面 / 桥面。墙、门窗、栏杆各是一块实体，不参与。 */
export const DECK_KINDS = new Set(['floor', 'bridge']);

/** 合片的键：同一个工具的同一种底面算一片；没有工具归属的散件不合并。 */
export function deckKeyOf(shape) {
  if (!shape || !shape.tool || !DECK_KINDS.has(shape.kind)) return '';
  return `${shape.tool}|${shape.kind}`;
}

/** 一块构件的平面多边形：有 obb 走俯视投影，否则用 aabb 的四个角。 */
export function planPolygonOf(shape) {
  if (!shape) return null;
  // 2026-12-26：贴合轮廓的地面 / 局部调整面片自带 2D 外轮廓（可能不是矩形）。
  if (Array.isArray(shape.plan) && shape.plan.length >= 3) {
    return shape.plan.map((p) => [Number(p[0]), Number(p[1])]);
  }
  // 三角网格地面（2026-12-26）：没有可见平面轮廓的连接面（纯竖直面）不进合片，也不拿 aabb 顶替。
  if (shape.mesh) return null;
  if (shape.obb) {
    const poly = obbPlanPolygon(shape.obb);
    return Array.isArray(poly) && poly.length >= 3 ? poly : null;
  }
  const box = Array.isArray(shape.aabb) ? shape.aabb.map(Number) : null;
  if (!box || box.length < 4 || !box.slice(0, 4).every(Number.isFinite)) return null;
  return [[box[0], box[2]], [box[1], box[2]], [box[1], box[3]], [box[0], box[3]]];
}

/**
 * 按「工具 + kind」分组，只留下真正需要合片的（≥ 2 块）。
 * excludeTools：不参与合片的工具（拱桥另有平面分解画法，见 bridge-plan）。
 * 返回 Map<key, { kind, levelIndex, polys }>。
 */
export function deckGroups(shapes, excludeTools = null) {
  const out = new Map();
  const skip = excludeTools instanceof Set ? excludeTools : new Set();
  for (const shape of Array.isArray(shapes) ? shapes : []) {
    const key = deckKeyOf(shape);
    if (!key || skip.has(shape.tool)) continue;
    const poly = planPolygonOf(shape);
    if (!poly) continue;
    if (!out.has(key)) out.set(key, { kind: shape.kind, levelIndex: shape.levelIndex, polys: [] });
    out.get(key).polys.push(poly);
  }
  for (const [key, plan] of out) {
    if (plan.polys.length < 2) out.delete(key);
  }
  return out;
}

/** 平面多边形的有向面积：把一块块统一成同一绕向（nonzero 填充下重叠块才是并集，不是挖洞）。 */
export function signedPlanArea(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += Number(a[0]) * Number(b[1]) - Number(b[0]) * Number(a[1]);
  }
  return sum / 2;
}

/**
 * 把一组平面多边形拼成一条 SVG path 的 d：一条 path 只填一次，
 * 块与块的交界处不会留下抗锯齿细线（半透明填充时那圈线很明显）。
 * project([wx, wy]) → [sx, sy]，默认恒等（测试用）。
 */
export function deckPathD(polys, project = (p) => p) {
  return (Array.isArray(polys) ? polys : [])
    .filter((poly) => Array.isArray(poly) && poly.length >= 3)
    .map((poly) => {
      const pts = poly.map(([wx, wy]) => project([Number(wx), Number(wy)]));
      const seq = signedPlanArea(poly) < 0 ? pts.slice().reverse() : pts;
      return `M ${seq.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L ')} Z`;
    })
    .join(' ');
}

// 网状路线的界面层纯函数：节点 / 线段的外观分级、类型过滤、落点判定、文字。
// 数据层在 shared/route-graph.js；这里只放工作台界面用的辅助，不重定义数据口径。
import {
  ROUTE_NODE_KIND_LABEL, ROUTE_NODE_KIND_VALUES, ROUTE_EMOTION_WORDS,
  routeNodesOf, routeEdgesOf, findRouteNode, findRouteEdge,
  edgeKindOf, findNearestNode, findNearestEdge,
} from '../shared/route-graph.js';

export { ROUTE_NODE_KIND_LABEL, ROUTE_NODE_KIND_VALUES, ROUTE_EMOTION_WORDS };

// 四种类型的外观：粗细 + 亮度由主线 → 支线 → 毛细递减；特殊用虚线。
// 颜色只写调色板 key（route-main / route-secondary / route-capillary / route-special），
// 具体色值由 style.css 的两套主题变量给、main.js 的 canvasPalette() 读进画布。
const NODE_STYLE = Object.freeze({
  main: Object.freeze({
    tier: 'main', paletteKey: 'route-main',
    width2d: 4.2, opacity2d: 1, nodeRadius2d: 5.4,
    width3d: 1.0, opacity3d: 0.95, nodeRadius3d: 0.55, nodeLift3d: 0.08,
    dashed: false, rim3d: true,
  }),
  secondary: Object.freeze({
    tier: 'secondary', paletteKey: 'route-secondary',
    width2d: 3, opacity2d: 0.9, nodeRadius2d: 4.8,
    width3d: 0.6, opacity3d: 0.9, nodeRadius3d: 0.46, nodeLift3d: 0.08,
    dashed: false, rim3d: true,
  }),
  capillary: Object.freeze({
    tier: 'capillary', paletteKey: 'route-capillary',
    width2d: 1.8, opacity2d: 0.75, nodeRadius2d: 4,
    width3d: 0.12, opacity3d: 0.85, nodeRadius3d: 0.17, nodeLift3d: 0.06,
    dashed: false, rim3d: false,
  }),
  special: Object.freeze({
    tier: 'special', paletteKey: 'route-special',
    width2d: 3, opacity2d: 0.95, nodeRadius2d: 4.8,
    width3d: 0.18, opacity3d: 0.92, nodeRadius3d: 0.5, nodeLift3d: 0.08,
    dashed: true, rim3d: true,
  }),
});
export const ROUTE_NODE_STYLES = NODE_STYLE;

/** 某个类型的画法（未知 / 坏值按支线兜底）。 */
export function routeNodeKindStyle(kind) {
  return NODE_STYLE[kind] || NODE_STYLE.secondary;
}

/** 线段的画法：类型取两端里更细的那个（special 优先）。 */
export function routeEdgeStyle(doc, edgeId) {
  const edge = findRouteEdge(doc, edgeId);
  if (!edge) return NODE_STYLE.secondary;
  const a = findRouteNode(doc, edge.a);
  const b = findRouteNode(doc, edge.b);
  return routeNodeKindStyle(edgeKindOf(a && a.kind, b && b.kind));
}

/** 线段类型（两端里更细的，special 优先）。 */
export function routeEdgeKind(doc, edgeId) {
  const edge = findRouteEdge(doc, edgeId);
  if (!edge) return '';
  const a = findRouteNode(doc, edge.a);
  const b = findRouteNode(doc, edge.b);
  return edgeKindOf(a && a.kind, b && b.kind);
}

// ---------------------------------------------------------------------------
// 类型过滤（2026-12-30 左栏按效果图改为按类型逐项看）：全部 / 主线 / 支路 / 毛细 / 特殊
// ---------------------------------------------------------------------------

export const ROUTE_FILTERS = Object.freeze([
  Object.freeze({ value: 'all', label: '全部' }),
  Object.freeze({ value: 'main', label: '主线' }),
  Object.freeze({ value: 'secondary', label: '支路' }),
  Object.freeze({ value: 'capillary', label: '毛细' }),
  Object.freeze({ value: 'special', label: '特殊' }),
]);
export const ROUTE_FILTER_VALUES = Object.freeze(ROUTE_FILTERS.map((row) => row.value));

/** 节点类型在某个过滤档下是否显示。 */
export function kindVisible(kind, filter) {
  const key = String(kind || '');
  if (filter === 'main') return key === 'main';
  // 兼容旧档（只影响界面显示）：主线 + 支线
  if (filter === 'main-secondary') return key === 'main' || key === 'secondary';
  if (filter === 'secondary' || filter === 'capillary' || filter === 'special') return key === filter;
  return true;
}

/** 节点是否显示（坏类型按显示处理，避免把老数据藏掉）。 */
export function nodeVisible(node, filter) {
  if (!node || typeof node !== 'object') return false;
  if (!ROUTE_NODE_KIND_VALUES.includes(String(node.kind || ''))) return true;
  return kindVisible(node.kind, filter);
}

/** 线段是否显示：按它自己的类型（两端更细）判。 */
export function edgeVisible(doc, edge, filter) {
  if (!edge || typeof edge !== 'object') return false;
  const a = findRouteNode(doc, edge.a);
  const b = findRouteNode(doc, edge.b);
  const kind = edgeKindOf(a && a.kind, b && b.kind);
  if (!ROUTE_NODE_KIND_VALUES.includes(kind)) return true;
  return kindVisible(kind, filter);
}

/** 过滤后的节点 / 线段（视图直接用）。 */
export function visibleRouteGraph(doc, filter) {
  return {
    nodes: routeNodesOf(doc).filter((node) => nodeVisible(node, filter)),
    edges: routeEdgesOf(doc).filter((edge) => edgeVisible(doc, edge, filter)),
  };
}

// ---------------------------------------------------------------------------
// 落点判定：点在节点上 / 落在线段上 / 空地
// ---------------------------------------------------------------------------

/**
 * 放置、连线、拖动松手时判「这一点落在什么上」。
 * 返回 { mode: 'node' | 'edge' | 'empty', nodeId?, edgeId?, dist?, t? }。
 * 节点优先于线段（两个都在容差内时选节点）。
 */
export function resolvePlaceTarget(doc, pos3, tol, zOf, opts = {}) {
  const skipNodes = (Array.isArray(opts.exceptNodeIds) ? opts.exceptNodeIds : []).map((row) => String(row));
  const skipEdges = new Set((Array.isArray(opts.exceptEdgeIds) ? opts.exceptEdgeIds : []).map((row) => String(row)));
  // 排除某个节点时，它自己的线段也一并排除：否则拖动 / 连线时会把自己插进自己的线段里。
  if (skipNodes.length) {
    const skipNodeSet = new Set(skipNodes);
    for (const edge of routeEdgesOf(doc)) {
      if (skipNodeSet.has(String(edge.a || '')) || skipNodeSet.has(String(edge.b || ''))) {
        skipEdges.add(String(edge.id || ''));
      }
    }
  }
  const node = findNearestNode(doc, pos3, tol, zOf, skipNodes);
  if (node) return { mode: 'node', nodeId: node.id, dist: node.dist };
  const edge = findNearestEdge(doc, pos3, tol, zOf, [...skipEdges]);
  if (edge) return { mode: 'edge', edgeId: edge.id, dist: edge.dist, t: edge.t };
  return { mode: 'empty' };
}

// ---------------------------------------------------------------------------
// 文字（2D / 3D 共用）
// ---------------------------------------------------------------------------

/** 节点第一行文字：名称（没名称就用 id）。 */
export function routeNodeTitle(node) {
  if (!node || typeof node !== 'object') return '';
  return String(node.name || '').trim() || String(node.id || '');
}

/** 节点第二行文字：类型 · 起终点 · 情绪词。 */
export function routeNodeDetail(node) {
  if (!node || typeof node !== 'object') return '';
  const parts = [ROUTE_NODE_KIND_LABEL[node.kind] || String(node.kind || '')];
  if (node.start === true) parts.push('起点');
  if (node.end === true) parts.push('终点');
  const words = (Array.isArray(node.emotion) ? node.emotion : [])
    .map((row) => (row && typeof row === 'object' ? String(row.label || '').trim() : ''))
    .filter(Boolean);
  if (words.length) parts.push(words.join('·'));
  return parts.filter(Boolean).join(' · ');
}

/** 该节点上还没用过的五档情绪词（都用了就回「压迫」）。 */
export function nextEmotionWord(node) {
  const used = new Set((Array.isArray(node && node.emotion) ? node.emotion : [])
    .map((row) => (row && typeof row === 'object' ? String(row.label || '').trim() : ''))
    .filter(Boolean));
  return ROUTE_EMOTION_WORDS.find((word) => !used.has(word))
    || ROUTE_EMOTION_WORDS[ROUTE_EMOTION_WORDS.length - 1];
}

/** 线段说明文字：类型 · 双向 / 单向。 */
export function routeEdgeDetail(doc, edge) {
  if (!edge || typeof edge !== 'object') return '';
  const kind = routeEdgeKind(doc, edge.id);
  const label = ROUTE_NODE_KIND_LABEL[kind] || kind;
  const dir = edge.oneWay === true ? '单向' : '双向';
  return label ? `${label} · ${dir}` : dir;
}

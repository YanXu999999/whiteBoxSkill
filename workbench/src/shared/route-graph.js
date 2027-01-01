// 网状路线（routeNodes + routeEdges）的纯函数层：不碰 DOM，可直接被 node --test 调用。
//
// 口径（2026-12-26 网状路线改版）：
// - 节点 routeNodes[] = { id:'N<n>', kind, name, pos:[x, y], start, end, emotion:[{ label }] }。
//   kind 四种：main 主线节点 / secondary 支线节点 / capillary 毛细节点 / special 特殊节点。
//   pos 只存平面坐标；高度不入库，由界面按地面算（node.z 只在调用方显式写入时才存在）。
// - 线段 routeEdges[] = { id:'E<n>', a, b, oneWay }。线段不存类型：画法取两端节点里「更细」
//   的那个（main 最粗，capillary 最细，special 优先）。oneWay=false 是双向（画圆点），
//   true 是单向 a→b（画箭头）。
// - 「一条路线」这个容器取消：主线就是主线节点连成的链。
// - 引导绑定从 routeId + at（节点序号）改成 nodeId；情绪点从 emotion[].at 挂节点改成节点上的数组。
// - 旧数据（doc.routes[]）在载入时迁移成图：每个 points 元素一个节点，相邻两点一条线段，
//   引导的 routeId + at 换成 nodeId；不改老文件，直到用户保存。

export const ROUTE_NODE_KINDS = Object.freeze([
  Object.freeze({ value: 'main', label: '主线节点' }),
  Object.freeze({ value: 'secondary', label: '支线节点' }),
  Object.freeze({ value: 'capillary', label: '毛细节点' }),
  Object.freeze({ value: 'special', label: '特殊节点' }),
]);
export const ROUTE_NODE_KIND_VALUES = Object.freeze(ROUTE_NODE_KINDS.map((row) => row.value));
export const ROUTE_NODE_KIND_LABEL = Object.freeze(Object.fromEntries(ROUTE_NODE_KINDS.map((row) => [row.value, row.label])));

/** 粗细次序：数值越大越细。special 单列，判类型时优先。 */
const KIND_RANK = Object.freeze({ main: 0, secondary: 1, capillary: 2, special: 3 });

/** 情绪词五档（常用建议词；允许自定义词，不限制、不排序）。 */
export const ROUTE_EMOTION_WORDS = Object.freeze(['放松', '好奇', '警觉', '紧张', '压迫']);
/** 阶段 13 准出按词判用的两组词（不排序）。 */
export const ROUTE_TENSE_WORDS = Object.freeze(['紧张', '压迫']);
export const ROUTE_RELAX_WORDS = Object.freeze(['放松']);

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function nodesRaw(doc) {
  return doc && Array.isArray(doc.routeNodes) ? doc.routeNodes : [];
}

function edgesRaw(doc) {
  return doc && Array.isArray(doc.routeEdges) ? doc.routeEdges : [];
}

/** 文档里的节点（只读视图：过滤掉非对象行）。 */
export function routeNodesOf(doc) {
  return nodesRaw(doc).filter((row) => row && typeof row === 'object' && !Array.isArray(row));
}

/** 文档里的线段（只读视图）。 */
export function routeEdgesOf(doc) {
  return edgesRaw(doc).filter((row) => row && typeof row === 'object' && !Array.isArray(row));
}

export function findRouteNode(doc, id) {
  if (id == null || id === '') return null;
  const key = String(id);
  return routeNodesOf(doc).find((row) => String(row.id || '') === key) || null;
}

export function findRouteEdge(doc, id) {
  if (id == null || id === '') return null;
  const key = String(id);
  return routeEdgesOf(doc).find((row) => String(row.id || '') === key) || null;
}

function nextId(list, prefix, reserved) {
  const re = new RegExp('^' + prefix + '(\\d+)$');
  const used = new Set();
  for (const row of (reserved || [])) {
    const hit = re.exec(String(row));
    if (hit) used.add(Number(hit[1]));
  }
  for (const row of list) {
    const hit = re.exec(String((row && row.id) || ''));
    if (hit) used.add(Number(hit[1]));
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return prefix + n;
}

/** 'N' + 最小空号（从 1 起，扫已有 N<数字>）。 */
export function nextRouteNodeId(doc) {
  return nextId(nodesRaw(doc), 'N');
}

/** 'E' + 最小空号（从 1 起，扫已有 E<数字>）。 */
export function nextRouteEdgeId(doc) {
  return nextId(edgesRaw(doc), 'E');
}

export function nodeKindRank(kind) {
  const key = String(kind || '');
  return Object.prototype.hasOwnProperty.call(KIND_RANK, key) ? KIND_RANK[key] : -1;
}

/** 线段类型：special 优先；否则取两端里更细（rank 大）的那个。 */
export function edgeKindOf(kindA, kindB) {
  const a = String(kindA || '');
  const b = String(kindB || '');
  if (a === 'special' || b === 'special') return 'special';
  const ra = nodeKindRank(a);
  const rb = nodeKindRank(b);
  if (ra < 0 && rb < 0) return 'main';
  if (ra < 0) return b;
  if (rb < 0) return a;
  return ra >= rb ? a : b;
}

export function edgeKindInDoc(doc, edgeId) {
  const edge = findRouteEdge(doc, edgeId);
  if (!edge) return '';
  const a = findRouteNode(doc, edge.a);
  const b = findRouteNode(doc, edge.b);
  return edgeKindOf(a && a.kind, b && b.kind);
}

// ---------------------------------------------------------------------------
// 坐标与几何
// ---------------------------------------------------------------------------

/** 节点的平面坐标 [x, y]；无效返回 null。 */
export function pos2Of(node) {
  if (!node || !Array.isArray(node.pos) || node.pos.length < 2) return null;
  const x = num(node.pos[0]);
  const y = num(node.pos[1]);
  return x == null || y == null ? null : [x, y];
}

/** 节点的三维坐标 [x, y, z]：优先用 node.z，其次用 zOf(node)，都没有按 0。 */
export function pos3Of(node, zOf) {
  const p = pos2Of(node);
  if (!p) return null;
  let z = num(node && node.z);
  if (z == null && typeof zOf === 'function') z = num(zOf(node));
  return [p[0], p[1], z == null ? 0 : z];
}

/** 点 p 到线段 ab 的三维距离与投影参数 t（0..1）。 */
export function pointSegmentDistance3(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  let t = len2 > 0 ? (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2 : 0;
  if (t < 0) t = 0;
  if (t > 1) t = 1;
  const cx = a[0] + ab[0] * t;
  const cy = a[1] + ab[1] * t;
  const cz = a[2] + ab[2] * t;
  const dx = p[0] - cx;
  const dy = p[1] - cy;
  const dz = p[2] - cz;
  return { dist: Math.sqrt(dx * dx + dy * dy + dz * dz), t };
}

/** 容差内最近的节点（不含 exceptIds）。 */
export function findNearestNode(doc, pos3, tol, zOf, exceptIds = []) {
  const skip = new Set(exceptIds.map((row) => String(row)));
  let best = null;
  for (const node of routeNodesOf(doc)) {
    const id = String(node.id || '');
    if (skip.has(id)) continue;
    const p = pos3Of(node, zOf);
    if (!p) continue;
    const dx = p[0] - pos3[0];
    const dy = p[1] - pos3[1];
    const dz = p[2] - pos3[2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > tol) continue;
    if (!best || dist < best.dist || (dist === best.dist && id < best.id)) best = { id, dist };
  }
  return best;
}

/** 容差内最近的线段（不含 exceptEdgeIds）；返回 { id, dist, t }。 */
export function findNearestEdge(doc, pos3, tol, zOf, exceptEdgeIds = []) {
  const skip = new Set(exceptEdgeIds.map((row) => String(row)));
  let best = null;
  for (const edge of routeEdgesOf(doc)) {
    const id = String(edge.id || '');
    if (skip.has(id)) continue;
    const a = findRouteNode(doc, edge.a);
    const b = findRouteNode(doc, edge.b);
    const pa = pos3Of(a, zOf);
    const pb = pos3Of(b, zOf);
    if (!pa || !pb) continue;
    const hit = pointSegmentDistance3(pos3, pa, pb);
    if (hit.dist > tol) continue;
    if (!best || hit.dist < best.dist || (hit.dist === best.dist && id < best.id)) {
      best = { id, dist: hit.dist, t: hit.t };
    }
  }
  return best;
}

/** 线段 a→b 上容差内的其它节点，按 t 升序（同 t 取更近，再按 id 稳定排序）。 */
export function nodesAlongSegment(doc, aId, bId, tol, zOf) {
  const a = findRouteNode(doc, aId);
  const b = findRouteNode(doc, bId);
  const pa = pos3Of(a, zOf);
  const pb = pos3Of(b, zOf);
  if (!pa || !pb) return [];
  const out = [];
  for (const node of routeNodesOf(doc)) {
    const id = String(node.id || '');
    if (id === String(aId) || id === String(bId)) continue;
    const p = pos3Of(node, zOf);
    if (!p) continue;
    const hit = pointSegmentDistance3(p, pa, pb);
    if (hit.dist > tol) continue;
    out.push({ id, t: hit.t, dist: hit.dist });
  }
  out.sort((x, y) => (x.t - y.t) || (x.dist - y.dist) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return out;
}

// ---------------------------------------------------------------------------
// 增删改
// ---------------------------------------------------------------------------

/**
 * 新建节点。opts = { kind, pos:[x,y], name?, start?, end?, z? }。
 * z 只有显式给有限数时才写入。失败不改 doc。
 */
export function createRouteNode(doc, opts = {}) {
  if (!doc || typeof doc !== 'object') return { ok: false, reason: '没有关卡数据' };
  if (doc.routeNodes != null && !Array.isArray(doc.routeNodes)) {
    return { ok: false, reason: 'routeNodes 不是数组，先修数据' };
  }
  const kind = String(opts.kind || 'main');
  if (!ROUTE_NODE_KIND_VALUES.includes(kind)) return { ok: false, reason: `不认识的节点类型：${kind}` };
  const pos = Array.isArray(opts.pos) ? [num(opts.pos[0]), num(opts.pos[1])] : null;
  if (!pos || pos[0] == null || pos[1] == null) return { ok: false, reason: '节点坐标无效：要两个有限数' };
  const id = nextRouteNodeId(doc);
  if (!Array.isArray(doc.routeNodes)) doc.routeNodes = [];
  const node = {
    id,
    kind,
    name: String(opts.name == null ? '' : opts.name).trim() || `节点 ${id.slice(1)}`,
    pos,
    start: opts.start === true,
    end: opts.end === true,
    emotion: [],
  };
  const z = num(opts.z);
  if (z != null) node.z = round3(z);
  doc.routeNodes.push(node);
  return { ok: true, id, node };
}

const NODE_FIELDS = new Set(['kind', 'name', 'start', 'end']);

/** 改节点字段：kind / name / start / end；其余一律拒绝。 */
export function setRouteNodeField(doc, id, field, value) {
  const node = findRouteNode(doc, id);
  if (!node) return { ok: false, reason: '找不到这个节点' };
  if (!NODE_FIELDS.has(field)) return { ok: false, reason: `不认识的字段：${String(field)}` };
  if (field === 'kind') {
    const kind = String(value || '');
    if (!ROUTE_NODE_KIND_VALUES.includes(kind)) return { ok: false, reason: `不认识的节点类型：${kind}` };
    node.kind = kind;
    return { ok: true };
  }
  if (field === 'start' || field === 'end') {
    if (typeof value !== 'boolean') return { ok: false, reason: '这个开关只能是 true / false' };
    node[field] = value;
    return { ok: true };
  }
  const text = String(value == null ? '' : value).trim();
  if (!text) return { ok: false, reason: '名称不能为空' };
  node.name = text;
  return { ok: true };
}

/** 改节点平面坐标；失败不改 doc。 */
export function setRouteNodePos(doc, id, pos) {
  const node = findRouteNode(doc, id);
  if (!node) return { ok: false, reason: '找不到这个节点' };
  const next = Array.isArray(pos) ? [num(pos[0]), num(pos[1])] : null;
  if (!next || next[0] == null || next[1] == null) return { ok: false, reason: '节点坐标无效：要两个有限数' };
  node.pos = next;
  return { ok: true };
}

/** 整体平移节点：delta = [dx, dy]。 */
export function moveRouteNode(doc, id, delta) {
  const node = findRouteNode(doc, id);
  if (!node) return { ok: false, reason: '找不到这个节点' };
  const p = pos2Of(node);
  if (!p) return { ok: false, reason: '节点坐标无效' };
  const dx = num(Array.isArray(delta) ? delta[0] : 0);
  const dy = num(Array.isArray(delta) ? delta[1] : 0);
  if (dx == null || dy == null) return { ok: false, reason: '位移无效' };
  node.pos = [p[0] + dx, p[1] + dy];
  return { ok: true, node };
}

/** 写 / 删节点高度（z 传 null 删除字段）。 */
export function setRouteNodeZ(doc, id, z) {
  const node = findRouteNode(doc, id);
  if (!node) return { ok: false, reason: '找不到这个节点' };
  if (z == null) { delete node.z; return { ok: true }; }
  const value = num(z);
  if (value == null) return { ok: false, reason: '高度无效' };
  node.z = round3(value);
  return { ok: true };
}

/** 加一个情绪词（去重：同词不重复加）。 */
export function addRouteNodeEmotion(doc, id, label) {
  const node = findRouteNode(doc, id);
  if (!node) return { ok: false, reason: '找不到这个节点' };
  const text = String(label == null ? '' : label).trim();
  if (!text) return { ok: false, reason: '情绪词不能为空' };
  if (!Array.isArray(node.emotion)) node.emotion = [];
  if (node.emotion.some((row) => row && String(row.label || '').trim() === text)) {
    return { ok: false, reason: '这个节点已经有这个词了' };
  }
  node.emotion.push({ label: text });
  return { ok: true, label: text };
}

/** 删第 index 个情绪词。 */
export function removeRouteNodeEmotion(doc, id, index) {
  const node = findRouteNode(doc, id);
  if (!node) return { ok: false, reason: '找不到这个节点' };
  if (!Array.isArray(node.emotion) || !Number.isInteger(index) || index < 0 || index >= node.emotion.length) {
    return { ok: false, reason: '情绪词序号越界' };
  }
  const [removed] = node.emotion.splice(index, 1);
  return { ok: true, removed };
}

export function findEdgeBetween(doc, aId, bId) {
  const a = String(aId);
  const b = String(bId);
  return routeEdgesOf(doc).find((edge) => (String(edge.a) === a && String(edge.b) === b)
    || (String(edge.a) === b && String(edge.b) === a)) || null;
}

/** 新建线段：两端必须存在、不自环、不与已有线段重复。方向 a→b。 */
export function createRouteEdge(doc, aId, bId, opts = {}) {
  if (!doc || typeof doc !== 'object') return { ok: false, reason: '没有关卡数据' };
  if (doc.routeEdges != null && !Array.isArray(doc.routeEdges)) {
    return { ok: false, reason: 'routeEdges 不是数组，先修数据' };
  }
  const a = findRouteNode(doc, aId);
  const b = findRouteNode(doc, bId);
  if (!a || !b) return { ok: false, reason: '找不到要连接的节点' };
  if (String(aId) === String(bId)) return { ok: false, reason: '不能连到自己' };
  const existing = findEdgeBetween(doc, aId, bId);
  if (existing) return { ok: false, reason: '这两个节点之间已经有线段了', edgeId: String(existing.id || '') };
  const id = nextRouteEdgeId(doc);
  if (!Array.isArray(doc.routeEdges)) doc.routeEdges = [];
  const edge = { id, a: String(aId), b: String(bId), oneWay: opts.oneWay === true };
  doc.routeEdges.push(edge);
  return { ok: true, id, edge };
}

/** 切换单向 / 双向。 */
export function setRouteEdgeOneWay(doc, id, oneWay) {
  const edge = findRouteEdge(doc, id);
  if (!edge) return { ok: false, reason: '找不到这条线段' };
  if (typeof oneWay !== 'boolean') return { ok: false, reason: '这个开关只能是 true / false' };
  edge.oneWay = oneWay;
  return { ok: true };
}

/** 反转单向线段的方向（a ↔ b）。 */
export function reverseRouteEdge(doc, id) {
  const edge = findRouteEdge(doc, id);
  if (!edge) return { ok: false, reason: '找不到这条线段' };
  const a = edge.a;
  edge.a = edge.b;
  edge.b = a;
  return { ok: true };
}

/** 删线段。 */
export function removeRouteEdge(doc, id) {
  const list = edgesRaw(doc);
  const index = list.findIndex((row) => row && String(row.id || '') === String(id));
  if (index < 0) return { ok: false, reason: '找不到这条线段' };
  const [edge] = list.splice(index, 1);
  return { ok: true, edge };
}

/**
 * 删节点：连带删掉与它相连的所有线段；绑在它上面的引导解绑（去掉 nodeId，结论退回 pending）。
 * 返回 { ok, node, removedEdgeIds, unboundGuides }。
 */
export function removeRouteNode(doc, id) {
  const list = nodesRaw(doc);
  const index = list.findIndex((row) => row && String(row.id || '') === String(id));
  if (index < 0) return { ok: false, reason: '找不到这个节点', removedEdgeIds: [], unboundGuides: [] };
  const [node] = list.splice(index, 1);
  const edges = edgesRaw(doc);
  const removedEdgeIds = [];
  for (let i = edges.length - 1; i >= 0; i -= 1) {
    const edge = edges[i];
    if (!edge) continue;
    if (String(edge.a) === String(id) || String(edge.b) === String(id)) {
      removedEdgeIds.push(String(edge.id || ''));
      edges.splice(i, 1);
    }
  }
  const unboundGuides = [];
  for (const guide of (doc && Array.isArray(doc.guides) ? doc.guides : [])) {
    if (!guide || typeof guide !== 'object' || Array.isArray(guide)) continue;
    if (String(guide.nodeId || '') !== String(id)) continue;
    delete guide.nodeId;
    if (guide.verdict && guide.verdict !== 'pending') guide.verdict = 'pending';
    unboundGuides.push(String(guide.id || ''));
  }
  return { ok: true, node, removedEdgeIds, unboundGuides };
}

/**
 * 把节点插进一条线段：原线段一分为二（保持原方向与单向标记）。
 * 返回 { ok, removedEdgeId, edgeIds }；新线段 id 不会复用被删掉的那条。
 */
export function insertNodeIntoEdge(doc, nodeId, edgeId) {
  const edge = findRouteEdge(doc, edgeId);
  if (!edge) return { ok: false, reason: '找不到这条线段' };
  const node = findRouteNode(doc, nodeId);
  if (!node) return { ok: false, reason: '找不到这个节点' };
  const a = String(edge.a || '');
  const b = String(edge.b || '');
  const mid = String(nodeId);
  if (a === mid || b === mid) return { ok: false, reason: '节点已经在这条线段上' };
  const list = edgesRaw(doc);
  const index = list.findIndex((row) => row && String(row.id || '') === String(edgeId));
  if (index < 0) return { ok: false, reason: '找不到这条线段' };
  const oneWay = edge.oneWay === true;
  const removedId = String(edgeId);
  const firstId = nextId(list, 'E', [removedId]);
  const secondId = nextId(list, 'E', [removedId, firstId]);
  list.splice(index, 1);
  list.push({ id: firstId, a, b: mid, oneWay });
  list.push({ id: secondId, a: mid, b, oneWay });
  return { ok: true, removedEdgeId: String(edgeId), edgeIds: [firstId, secondId] };
}

/**
 * 从 aId 连到 bId：沿线段容差内的其它节点按顺序插进来，已有的线段直接复用、不重复建。
 * opts = { tol, zOf, oneWay }。两端已经直连时直接返回那条线段（already=true）。
 */
export function connectNodes(doc, aId, bId, opts = {}) {
  const a = findRouteNode(doc, aId);
  const b = findRouteNode(doc, bId);
  if (!a || !b) return { ok: false, reason: '找不到要连接的节点' };
  if (String(aId) === String(bId)) return { ok: false, reason: '不能连到自己' };
  const direct = findEdgeBetween(doc, aId, bId);
  if (direct) {
    const id = String(direct.id || '');
    return { ok: true, already: true, edgeIds: [id], createdEdgeIds: [], reusedEdgeIds: [id], nodeIds: [String(aId), String(bId)] };
  }
  const tol = num(opts.tol);
  const hits = tol != null && tol > 0 ? nodesAlongSegment(doc, aId, bId, tol, opts.zOf) : [];
  const chain = [String(aId), ...hits.map((row) => row.id), String(bId)];
  const edgeIds = [];
  const createdEdgeIds = [];
  const reusedEdgeIds = [];
  for (let i = 0; i + 1 < chain.length; i += 1) {
    const from = chain[i];
    const to = chain[i + 1];
    const existing = findEdgeBetween(doc, from, to);
    if (existing) {
      const id = String(existing.id || '');
      edgeIds.push(id);
      reusedEdgeIds.push(id);
      continue;
    }
    const made = createRouteEdge(doc, from, to, { oneWay: opts.oneWay === true });
    if (!made.ok) return { ok: false, reason: made.reason };
    edgeIds.push(made.id);
    createdEdgeIds.push(made.id);
  }
  return { ok: true, already: false, edgeIds, createdEdgeIds, reusedEdgeIds, nodeIds: chain };
}

// ---------------------------------------------------------------------------
// 图算法与校验
// ---------------------------------------------------------------------------

/** 邻接表：nodeId -> [{ to, edgeId }]；双向线段两个方向都记，单向只记 a→b。 */
export function adjacencyOf(doc) {
  const adj = new Map();
  for (const node of routeNodesOf(doc)) adj.set(String(node.id || ''), []);
  for (const edge of routeEdgesOf(doc)) {
    const a = String(edge.a || '');
    const b = String(edge.b || '');
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push({ to: b, edgeId: String(edge.id || '') });
    if (edge.oneWay !== true) adj.get(b).push({ to: a, edgeId: String(edge.id || '') });
  }
  return adj;
}

/** 从 startId 出发能走到的节点集合（含自己）。 */
export function reachableFrom(adj, startId) {
  const start = String(startId);
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift();
    for (const row of (adj.get(cur) || [])) {
      if (seen.has(row.to)) continue;
      seen.add(row.to);
      queue.push(row.to);
    }
  }
  return seen;
}

/** 数据形状问题（P0 / P1）；准出的四条另见 routeGateProblems。 */
export function routeProblems(doc) {
  const out = [];
  if (doc && doc.routeNodes != null && !Array.isArray(doc.routeNodes)) {
    out.push({ code: 'ROUTE_NODES_BAD', level: 'P0', message: 'routeNodes 不是数组', nodeIds: [], edgeIds: [] });
  }
  if (doc && doc.routeEdges != null && !Array.isArray(doc.routeEdges)) {
    out.push({ code: 'ROUTE_EDGES_BAD', level: 'P0', message: 'routeEdges 不是数组', nodeIds: [], edgeIds: [] });
  }
  const nodes = routeNodesOf(doc);
  const edges = routeEdgesOf(doc);
  const nodeIds = new Set();
  for (const node of nodes) {
    const id = String(node.id || '');
    if (!id) out.push({ code: 'ROUTE_NODE_NO_ID', level: 'P0', message: '有节点没有 id', nodeIds: [], edgeIds: [] });
    else if (nodeIds.has(id)) out.push({ code: 'ROUTE_NODE_DUP_ID', level: 'P0', message: `节点 id 重复：${id}`, nodeIds: [id], edgeIds: [] });
    else nodeIds.add(id);
    if (!ROUTE_NODE_KIND_VALUES.includes(String(node.kind || ''))) {
      out.push({ code: 'ROUTE_NODE_KIND_UNKNOWN', level: 'P1', message: `节点 ${id} 的类型不认识：${String(node.kind)}`, nodeIds: [id], edgeIds: [] });
    }
    if (!pos2Of(node)) out.push({ code: 'ROUTE_NODE_BAD_POS', level: 'P0', message: `节点 ${id} 的坐标无效`, nodeIds: [id], edgeIds: [] });
    if (node.z != null && num(node.z) == null) {
      out.push({ code: 'ROUTE_NODE_BAD_Z', level: 'P1', message: `节点 ${id} 的高度无效`, nodeIds: [id], edgeIds: [] });
    }
    if (node.start != null && typeof node.start !== 'boolean') {
      out.push({ code: 'ROUTE_NODE_BAD_FLAG', level: 'P1', message: `节点 ${id} 的起点标记不是布尔`, nodeIds: [id], edgeIds: [] });
    }
    if (node.end != null && typeof node.end !== 'boolean') {
      out.push({ code: 'ROUTE_NODE_BAD_FLAG', level: 'P1', message: `节点 ${id} 的终点标记不是布尔`, nodeIds: [id], edgeIds: [] });
    }
    if (node.emotion != null && !Array.isArray(node.emotion)) {
      out.push({ code: 'ROUTE_NODE_EMOTION_BAD', level: 'P1', message: `节点 ${id} 的情绪点不是数组`, nodeIds: [id], edgeIds: [] });
    } else if (Array.isArray(node.emotion)) {
      node.emotion.forEach((emo, index) => {
        const row = emo && typeof emo === 'object' && !Array.isArray(emo) ? emo : null;
        const label = row ? String(row.label == null ? '' : row.label).trim() : '';
        if (!label) {
          out.push({ code: 'ROUTE_NODE_EMOTION_BAD', level: 'P1', message: `节点 ${id} 的第 ${index + 1} 个情绪点没有词`, nodeIds: [id], edgeIds: [] });
        }
        if (row && 'value' in row) {
          out.push({ code: 'ROUTE_NODE_EMOTION_VALUE', level: 'P1', message: `节点 ${id} 的情绪点还带强度字段 value`, nodeIds: [id], edgeIds: [] });
        }
      });
    }
  }
  const edgeIds = new Set();
  const pairSeen = new Map();
  for (const edge of edges) {
    const id = String(edge.id || '');
    if (!id) out.push({ code: 'ROUTE_EDGE_NO_ID', level: 'P0', message: '有线段没有 id', nodeIds: [], edgeIds: [] });
    else if (edgeIds.has(id)) out.push({ code: 'ROUTE_EDGE_DUP_ID', level: 'P0', message: `线段 id 重复：${id}`, nodeIds: [], edgeIds: [id] });
    else edgeIds.add(id);
    const a = String(edge.a || '');
    const b = String(edge.b || '');
    if (!nodeIds.has(a) || !nodeIds.has(b)) {
      out.push({ code: 'ROUTE_EDGE_ENDPOINT_UNKNOWN', level: 'P0', message: `线段 ${id} 的端点不存在`, nodeIds: [], edgeIds: [id] });
    }
    if (a && a === b) {
      out.push({ code: 'ROUTE_EDGE_SELF', level: 'P0', message: `线段 ${id} 两端是同一个节点`, nodeIds: [a], edgeIds: [id] });
    }
    if (edge.oneWay != null && typeof edge.oneWay !== 'boolean') {
      out.push({ code: 'ROUTE_EDGE_BAD_FLAG', level: 'P1', message: `线段 ${id} 的单向标记不是布尔`, nodeIds: [], edgeIds: [id] });
    }
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (pairSeen.has(key)) {
      out.push({ code: 'ROUTE_EDGE_DUP', level: 'P1', message: `节点 ${a} 与 ${b} 之间有重复线段`, nodeIds: [a, b], edgeIds: [id, pairSeen.get(key)] });
    } else pairSeen.set(key, id);
  }
  return out;
}

/**
 * 阶段 13 准出的四条：必须有起点、必须有终点、每个起点能走到至少一个终点、
 * 每个终点能被至少一个起点走到、每个节点至少连一条线段。
 */
export function routeGateProblems(doc) {
  const nodes = routeNodesOf(doc);
  const edges = routeEdgesOf(doc);
  if (!nodes.length) return [{ code: 'ROUTE_EMPTY', level: 'P1', message: '还没有路线节点', nodeIds: [], edgeIds: [] }];
  const out = [];
  const starts = nodes.filter((node) => node.start === true).map((node) => String(node.id || ''));
  const ends = nodes.filter((node) => node.end === true).map((node) => String(node.id || ''));
  if (!starts.length) out.push({ code: 'ROUTE_NO_START', level: 'P1', message: '没有标记起点', nodeIds: [], edgeIds: [] });
  if (!ends.length) out.push({ code: 'ROUTE_NO_END', level: 'P1', message: '没有标记终点', nodeIds: [], edgeIds: [] });
  const adj = adjacencyOf(doc);
  const reach = new Map();
  for (const start of starts) reach.set(start, reachableFrom(adj, start));
  for (const start of starts) {
    if (ends.some((end) => reach.get(start).has(end))) continue;
    out.push({ code: 'ROUTE_START_BLOCKED', level: 'P1', message: `起点 ${start} 走不到任何终点`, nodeIds: [start], edgeIds: [] });
  }
  for (const end of ends) {
    if (starts.some((start) => reach.get(start).has(end))) continue;
    out.push({ code: 'ROUTE_END_ORPHAN', level: 'P1', message: `终点 ${end} 没有起点能走到`, nodeIds: [end], edgeIds: [] });
  }
  const connected = new Set();
  for (const edge of edges) { connected.add(String(edge.a || '')); connected.add(String(edge.b || '')); }
  for (const node of nodes) {
    const id = String(node.id || '');
    if (connected.has(id)) continue;
    out.push({ code: 'ROUTE_NODE_ISOLATED', level: 'P1', message: `节点 ${id} 没有连任何线段`, nodeIds: [id], edgeIds: [] });
  }
  return out;
}

/** 整关所有节点上的情绪词集合（阶段 13 准出按词判，不排序）。 */
export function routeEmotionLabels(doc) {
  const out = new Set();
  for (const node of routeNodesOf(doc)) {
    for (const emo of (Array.isArray(node.emotion) ? node.emotion : [])) {
      const label = emo && typeof emo === 'object' ? String(emo.label == null ? '' : emo.label).trim() : '';
      if (label) out.add(label);
    }
  }
  return out;
}

/** 情绪词门槛：同时有「紧张 / 压迫」和「放松」。 */
export function routeEmotionGate(doc) {
  const labels = routeEmotionLabels(doc);
  const hasTense = ROUTE_TENSE_WORDS.some((word) => labels.has(word));
  const hasRelax = ROUTE_RELAX_WORDS.some((word) => labels.has(word));
  return { hasTense, hasRelax, ok: hasTense && hasRelax };
}

export function routeGraphStats(doc) {
  const nodes = routeNodesOf(doc);
  const edges = routeEdgesOf(doc);
  return {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    startCount: nodes.filter((node) => node.start === true).length,
    endCount: nodes.filter((node) => node.end === true).length,
  };
}

/** 位置（[x, y] 或 [x, y, z]）落在哪个区域里；算不出返回 ''（未归属区域）。 */
export function areaIdAtPos(doc, pos) {
  if (!Array.isArray(pos) || pos.length < 2) return '';
  const x = num(pos[0]);
  const y = num(pos[1]);
  if (x == null || y == null) return '';
  const z = pos.length >= 3 && pos[2] != null ? num(pos[2]) : null;
  for (const area of (doc && Array.isArray(doc.areas) ? doc.areas : [])) {
    const box = area && area.aabb;
    if (!Array.isArray(box) || box.length !== 6) continue;
    if (x >= Number(box[0]) && x <= Number(box[1]) && y >= Number(box[2]) && y <= Number(box[3])
      && (z == null || (z >= Number(box[4]) - 0.5 && z <= Number(box[5]) + 0.5))) {
      return String(area.id || '');
    }
  }
  return '';
}

/** 节点归属的区域 id；算不出返回 ''。 */
export function routeNodeAreaId(doc, id) {
  const node = findRouteNode(doc, id);
  const p = node ? pos3Of(node) : null;
  return p ? areaIdAtPos(doc, p) : '';
}

// ---------------------------------------------------------------------------
// 旧数据迁移：doc.routes[] → routeNodes / routeEdges
// ---------------------------------------------------------------------------

function legacyPointsOf(doc, route) {
  if (Array.isArray(route.points)) {
    return {
      points: route.points
        .filter((point) => Array.isArray(point) && point.length >= 2 && num(point[0]) != null && num(point[1]) != null)
        .map((point) => [num(point[0]), num(point[1])]),
      areaIds: [],
    };
  }
  if (!Array.isArray(route.areas)) return { points: [], areaIds: [] };
  const centerById = new Map();
  for (const area of (doc && Array.isArray(doc.areas) ? doc.areas : [])) {
    if (!area || !area.id) continue;
    const box = area.aabb;
    if (!Array.isArray(box) || box.length !== 6) continue;
    centerById.set(String(area.id), [
      round3((Number(box[0]) + Number(box[1])) / 2),
      round3((Number(box[2]) + Number(box[3])) / 2),
    ]);
  }
  const points = [];
  const areaIds = [];
  for (const rawId of route.areas) {
    const id = rawId == null ? '' : String(rawId).trim();
    if (!id) continue;
    const center = centerById.get(id);
    if (!center) continue;
    points.push([center[0], center[1]]);
    areaIds.push(id);
  }
  return { points, areaIds };
}

/**
 * 载入时调用一次：旧 routes[]（points 折线 / areas 区域序列）转成节点 + 线段，
 * 引导的 routeId + at 换成 nodeId，emotion[].at 挂到对应节点上。
 * 已经是新结构（routeNodes 是数组）时只清掉遗留 routes，并把还绑 routeId + at 的引导解绑。
 * 原地改 doc，返回是否改动；不改老文件，除非用户保存。
 */
export function migrateRoutesToGraph(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  let changed = false;
  if (Array.isArray(doc.routeNodes)) {
    if (Array.isArray(doc.routes)) { delete doc.routes; changed = true; }
    for (const guide of (Array.isArray(doc.guides) ? doc.guides : [])) {
      if (!guide || typeof guide !== 'object' || Array.isArray(guide)) continue;
      if (!('routeId' in guide) && !('at' in guide)) continue;
      delete guide.routeId;
      delete guide.at;
      if (guide.verdict && guide.verdict !== 'pending') guide.verdict = 'pending';
      changed = true;
    }
    return changed;
  }
  if (!Array.isArray(doc.routes)) return false;

  const legacy = doc.routes.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
  const nodes = [];
  const edges = [];
  const nodeIdByRoutePoint = new Map();
  for (const route of legacy) {
    const routeId = String(route.id || '');
    const baseName = String(route.name == null ? '' : route.name).trim();
    const kind = ROUTE_NODE_KIND_VALUES.includes(String(route.kind || '')) ? String(route.kind) : 'main';
    const { points, areaIds } = legacyPointsOf(doc, route);
    // 旧情绪点：at 可以是节点序号，也可以是区域 id（只有 areas 的老路线）。
    const indexByKey = new Map();
    points.forEach((point, index) => {
      if (!indexByKey.has(String(index))) indexByKey.set(String(index), index);
      const areaId = areaIds[index];
      if (areaId && !indexByKey.has(areaId)) indexByKey.set(areaId, index);
    });
    const emotionByIndex = new Map();
    for (const emo of (Array.isArray(route.emotion) ? route.emotion : [])) {
      if (!emo || typeof emo !== 'object' || Array.isArray(emo)) continue;
      const key = emo.at == null ? '' : String(emo.at).trim();
      const index = indexByKey.get(key);
      if (index == null) continue;
      const label = String(emo.label == null ? '' : emo.label).trim();
      if (!label) continue;
      if (!emotionByIndex.has(index)) emotionByIndex.set(index, []);
      emotionByIndex.get(index).push({ label });
    }
    let prevId = '';
    points.forEach((point, index) => {
      const id = nextId(nodes, 'N');
      const emotion = emotionByIndex.get(index) || [];
      nodes.push({
        id,
        kind,
        name: baseName ? `${baseName} ${index + 1}` : `节点 ${id.slice(1)}`,
        pos: [point[0], point[1]],
        start: false,
        end: false,
        emotion,
      });
      nodeIdByRoutePoint.set(`${routeId}#${index}`, id);
      if (prevId) edges.push({ id: nextId(edges, 'E'), a: prevId, b: id, oneWay: false });
      prevId = id;
    });
  }
  doc.routeNodes = nodes;
  doc.routeEdges = edges;
  delete doc.routes;
  changed = true;

  for (const guide of (Array.isArray(doc.guides) ? doc.guides : [])) {
    if (!guide || typeof guide !== 'object' || Array.isArray(guide)) continue;
    const routeId = String(guide.routeId || '');
    const at = guide.at;
    const nodeId = Number.isInteger(at) ? nodeIdByRoutePoint.get(`${routeId}#${at}`) : '';
    if (nodeId) guide.nodeId = nodeId;
    else if (guide.verdict && guide.verdict !== 'pending') guide.verdict = 'pending';
    delete guide.routeId;
    delete guide.at;
  }
  return changed;
}

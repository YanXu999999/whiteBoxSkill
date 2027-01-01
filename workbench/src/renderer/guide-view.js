// 引导界面层（workbench 渲染层）纯函数：三级树（区域 → 路线节点 → 引导）/ 四筛选 / 状态形状 /
// 子节点实时落点 / 取景框 / 取景 ref 编解码。
// 数据层（shared/guides.js、shared/route-graph.js）已定稿：这里只放工作台界面编辑与绘制用的辅助，
// 不重定义数据口径，不写 doc。
import {
  guideChildrenOf, guideDevStatusOf, guideVerdictOf, guideRefPos, guideRouteBindingOf,
  guideAreaId, guideAreaTitle, GUIDE_ROLE_LABEL,
} from '../shared/guides.js';
import { findRouteNode, routeNodeAreaId } from '../shared/route-graph.js';

const KIND_RANK = Object.freeze({ main: 0, secondary: 1, capillary: 2, special: 3 });
const UNBOUND_NODE_LABEL = '未绑定节点';

/** 自然序号比较：G2 排在 G10 前面（id 里的数字段按数值比，其余按字符比）。 */
export function compareGuideId(a, b) {
  const sa = String(a == null ? '' : a);
  const sb = String(b == null ? '' : b);
  if (sa === sb) return 0;
  const pa = sa.match(/\d+|\D+/g) || [];
  const pb = sb.match(/\d+|\D+/g) || [];
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i += 1) {
    const x = pa[i] || '';
    const y = pb[i] || '';
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      const dx = Number(x) - Number(y);
      if (dx !== 0) return dx < 0 ? -1 : 1;
      return x.length - y.length;
    }
    return x < y ? -1 : 1;
  }
  return 0;
}

function normalizePos3(pos) {
  if (!Array.isArray(pos) || pos.length < 2) return null;
  const x = Number(pos[0]);
  const y = Number(pos[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const z = pos.length >= 3 && pos[2] != null && Number.isFinite(Number(pos[2])) ? Number(pos[2]) : 0;
  return [x, y, z];
}

/** 引导点的形状档（有效性）：valid 实心点 / pending 实心点 + 外圈虚线 / invalid 空心圈。 */
export function guideStateShape(guide) {
  const verdict = guideVerdictOf(guide);
  return verdict === 'valid' || verdict === 'invalid' ? verdict : 'pending';
}

/** 有缺项（guide.problems 非空）才亮警告角标；有效性不再用红色角标表示。 */
export function guideHasProblems(guide) {
  return Boolean(guide && Array.isArray(guide.problems) && guide.problems.length > 0);
}

/** 分类筛选（体验页 chips）与视口共用同一口径：'' = 全部，'__none__' = 未分类，其余 = 分类 id。 */
export function guideCategoryMatches(guide, filter) {
  const f = String(filter == null ? '' : filter);
  if (!f) return true;
  const cat = String((guide && guide.category) || '');
  if (f === '__none__') return !cat;
  return cat === f;
}

/** 引导清单的四个筛选：分类（含 __none__）/ 有效性 / 完成度 / 搜索（名称 + 意图，不区分大小写）。 */
export function guideMatchesFilters(guide, filters = {}) {
  if (!guide) return false;
  const f = filters && typeof filters === 'object' ? filters : {};
  if (!guideCategoryMatches(guide, f.category)) return false;
  const verdict = String(f.verdict || '');
  if (verdict && guideVerdictOf(guide) !== verdict) return false;
  const dev = String(f.devStatus || '');
  if (dev && guideDevStatusOf(guide) !== dev) return false;
  const q = String(f.q == null ? '' : f.q).trim().toLowerCase();
  if (q) {
    const hay = `${guide.name || ''} ${guide.intent || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

/** 引导挂的有效路线节点（节点还在）；未绑定 / 绑到不存在的节点返回 null。 */
export function guideBindingNode(doc, guide) {
  const binding = guideRouteBindingOf(guide);
  if (!binding) return null;
  const node = findRouteNode(doc, binding.nodeId);
  if (!node) return null;
  return { node, nodeId: binding.nodeId };
}

/**
 * 引导清单的唯一区域口径（分组标题 / 左侧导航 / 「按区域」汇总表共用）：
 * - 已绑定（节点还在）：绑定节点所在区域（routeNodeAreaId）；
 * - 未绑定 / 绑定失效：引导落点所在区域（guideAreaId，算不出为 ''）。
 */
export function guideListAreaId(doc, model, guide) {
  const bound = guideBindingNode(doc, guide);
  if (bound) return String(routeNodeAreaId(doc, bound.nodeId) || '');
  return String(guideAreaId(doc, guide) || '');
}

/** 引导点 → 绑定路线节点的取景 ref（未绑定返回 null）。 */
export function guideBindingNodeRef(guide) {
  const binding = guideRouteBindingOf(guide);
  if (!binding) return null;
  return { type: 'route-node', id: binding.nodeId };
}

/**
 * 三级树：区域 → 路线节点（含「未绑定节点」组）→ 引导。
 * 区域一律走 guideListAreaId（全页唯一口径）：
 * - 已绑定：归到绑定节点的区域，分组 = 绑定的那个节点；
 * - 未绑定：归到引导自己落点的区域，挂在「未绑定节点」组（unbound: true）；
 * - 同区域先按类型（main → secondary → capillary → special），未绑定组最后；组内按 id 自然序；
 * - 区域按 id 自然序，「未归属区域」放最后。筛选后没有引导的区域 / 节点组不出现。
 */
export function guideTree(doc, model, filters = {}) {
  const guides = Array.isArray(model && model.guides) ? model.guides : [];
  const areas = new Map();
  const nodesOfArea = (areaId) => {
    const key = String(areaId || '');
    if (!areas.has(key)) areas.set(key, new Map());
    return areas.get(key);
  };
  for (const guide of guides) {
    if (!guide || !guideMatchesFilters(guide, filters)) continue;
    const bound = guideBindingNode(doc, guide);
    const areaId = guideListAreaId(doc, model, guide);
    let group = null;
    if (bound) {
      group = {
        nodeId: bound.nodeId,
        nodeName: String(bound.node.name || '') || bound.nodeId,
        kind: String(bound.node.kind || 'main'),
        unbound: false,
        guides: [],
      };
    } else {
      group = { nodeId: '', nodeName: UNBOUND_NODE_LABEL, kind: '', unbound: true, guides: [] };
    }
    const nodes = nodesOfArea(areaId);
    const groupKey = group.unbound ? '__unbound__' : ('node:' + group.nodeId);
    if (!nodes.has(groupKey)) nodes.set(groupKey, group);
    nodes.get(groupKey).guides.push(guide);
  }
  const areaIds = [...areas.keys()].sort((a, b) => {
    if (a === b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    return compareGuideId(a, b);
  });
  return areaIds.map((areaId) => {
    const groups = [...areas.get(areaId).values()];
    for (const group of groups) {
      group.guides.sort((a, b) => compareGuideId(a && a.id, b && b.id));
    }
    groups.sort((a, b) => {
      if (a.unbound !== b.unbound) return a.unbound ? 1 : -1;
      const ra = KIND_RANK[a.kind] == null ? 9 : KIND_RANK[a.kind];
      const rb = KIND_RANK[b.kind] == null ? 9 : KIND_RANK[b.kind];
      if (ra !== rb) return ra - rb;
      return compareGuideId(a.nodeId, b.nodeId);
    });
    return { areaId, areaTitle: guideAreaTitle(doc, areaId), nodes: groups };
  });
}

/** 子节点当前该画在哪（设计坐标）：引用型实时跟被引用对象（guideRefPos），算不出才退回库里存的 pos。 */
export function guideChildTargetPos(doc, child) {
  if (!child || typeof child !== 'object') return null;
  if (child.ref && typeof child.ref === 'object' && child.ref.id && doc) {
    const live = guideRefPos(doc, child.ref);
    if (live) return live;
  }
  return normalizePos3(child.pos);
}

/**
 * 画布用：main.js 在 rebuild 时给 model 的每个子节点补 livePos（引用型实时位置，算不出为 null）。
 * 优先 livePos；没有（没补过 / 独立节点 / 算不出）退回库里存的 pos。
 */
export function guideChildPaintPos(child) {
  if (!child || typeof child !== 'object') return null;
  return normalizePos3(child.livePos) || normalizePos3(child.pos);
}

/** 给画布用的 model 补子节点实时位置（就地写 child.livePos；不改关卡文件，返回 model）。 */
export function attachGuideChildPositions(model, doc) {
  if (!model || !Array.isArray(model.guides)) return model;
  for (const guide of model.guides) {
    for (const child of (Array.isArray(guide && guide.children) ? guide.children : [])) {
      if (!child || typeof child !== 'object') continue;
      child.livePos = child.ref && typeof child.ref === 'object' && child.ref.id && doc
        ? guideRefPos(doc, child.ref)
        : null;
    }
  }
  return model;
}

/** 子节点的角色中文名（四值取 GUIDE_ROLE_LABEL）。 */
export function guideChildRoleLabel(child) {
  const role = child && child.role;
  return GUIDE_ROLE_LABEL[role] || String(role || '');
}

/** 某个路线节点的位置（设计坐标 [x,y,z]）：优先 model.routeNodes（带高度），其次 doc 里的节点。 */
export function guideNodeTargetPos(doc, model, nodeId) {
  const id = String(nodeId == null ? '' : nodeId);
  if (!id) return null;
  const list = Array.isArray(model && model.routeNodes) ? model.routeNodes : [];
  const node = list.find((row) => row && String(row.id || '') === id);
  if (node && Number.isFinite(Number(node.x)) && Number.isFinite(Number(node.y))) {
    return [Number(node.x), Number(node.y), Number.isFinite(Number(node.z)) ? Number(node.z) : 0];
  }
  const raw = doc ? findRouteNode(doc, id) : null;
  const pos = raw && Array.isArray(raw.pos) ? raw.pos : null;
  if (pos && Number.isFinite(Number(pos[0])) && Number.isFinite(Number(pos[1]))) {
    return [Number(pos[0]), Number(pos[1]), Number.isFinite(Number(raw.z)) ? Number(raw.z) : 0];
  }
  return null;
}

function pointBox(p) {
  const z = Number(p[2]) || 0;
  return [p[0] - 1.5, p[0] + 1.5, p[1] - 1.5, p[1] + 1.5, z - 0.05, z + 0.05];
}

function unionBoxes(boxes) {
  if (!boxes.length) return null;
  const out = boxes[0].slice();
  for (const box of boxes.slice(1)) {
    out[0] = Math.min(out[0], box[0]); out[1] = Math.max(out[1], box[1]);
    out[2] = Math.min(out[2], box[2]); out[3] = Math.max(out[3], box[3]);
    out[4] = Math.min(out[4], box[4]); out[5] = Math.max(out[5], box[5]);
  }
  return out;
}

/** 一条引导的取景点（设计坐标）：引导点 + 所有子节点 + 绑定的路线节点（去重前原样列出）。 */
export function guideFocusPoints(doc, model, guide) {
  const points = [];
  if (!guide) return points;
  const gp = normalizePos3(guide.pos);
  if (gp) points.push(gp);
  const children = Array.isArray(guide.children) ? guide.children : guideChildrenOf(guide);
  for (const child of children) {
    const p = doc ? guideChildTargetPos(doc, child) : guideChildPaintPos(child);
    if (p) points.push(p);
  }
  let boundNodeId = '';
  const bound = doc ? guideBindingNode(doc, guide) : null;
  if (bound) boundNodeId = bound.nodeId;
  else if (guide) {
    // 画布没有 doc：按 model.routeNodes 核对绑定（节点还在）。
    const binding = guideRouteBindingOf(guide);
    if (binding) {
      const list = Array.isArray(model && model.routeNodes) ? model.routeNodes : [];
      if (list.some((row) => row && String(row.id || '') === binding.nodeId)) boundNodeId = binding.nodeId;
    }
  }
  if (boundNodeId) {
    const np = guideNodeTargetPos(doc, model, boundNodeId);
    if (np) points.push(np);
  }
  return points;
}

/** 引导的取景框（设计坐标 [x0,x1,y0,y1,z0,z1]）：引导点 + 所有子节点 + 绑定节点的并集。 */
export function guideFocusBox(doc, model, guide) {
  const points = guideFocusPoints(doc, model, guide);
  if (!points.length) return null;
  return unionBoxes(points.map(pointBox));
}

/** 子节点取景 ref 编解码：guideId#index（只给取景用，不是新的可选中类型）。 */
export function guideChildRefId(guideId, index) {
  return String(guideId == null ? '' : guideId) + '#' + Number(index);
}

export function parseGuideChildRefId(id) {
  const text = String(id == null ? '' : id);
  const at = text.lastIndexOf('#');
  if (at <= 0) return null;
  const index = Number(text.slice(at + 1));
  if (!Number.isInteger(index) || index < 0) return null;
  return { guideId: text.slice(0, at), index };
}

/** 单个子节点的取景框（模型口径：用 livePos / pos；引用型对象没了退回存的 pos）。 */
export function guideChildPaintBox(guide, index) {
  const children = Array.isArray(guide && guide.children) ? guide.children : guideChildrenOf(guide);
  const p = guideChildPaintPos(children[index]);
  return p ? pointBox(p) : null;
}

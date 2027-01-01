// 关卡引导（体验层）的纯函数层：一条「引导目的」= 挂的路线节点 + 地图落点 + 目的分类 + 一句意图
// + 至少一个子节点（引用现有内容 / 独立节点）+ 有效性结论 + 完成度。
// 2026-12-25 数据层改版：子节点 children[] = {pos:[x,y,z], role, text?, ref?}；
// 引导可挂路线节点（nodeId = 网状路线里的节点 id，允许缺省 = 未绑定）；旧 links[] 在载入时迁到 children[]。
//
// 口径（2026-12-19 用户拍板 / grill-me 结论）：
// - 目的分类默认七类（scripts/guide-types.json，与校验器同一份）；用户可新增 / 改名 / 删除，
//   还有引导在用的分类不许删。分类、引导都存 level.json：`guideCategories[]` / `guides[]`。
// - 一条引导可关联多个元素；每个元素只出现一次、必带一个角色；同一元素可以出现在多条引导里。
//   可关联的对象：内容标记（marker）、场景构件（shape）、水域（water）；不关联流程节点 / 区域 / 引导自身。
// - 有效性结论：pending（待检查，缺省）/ valid（有效）/ invalid（无效）。无效必须写一句理由。
// - 完成度沿用「开发项检查」四档：not_started / waiting / in_progress / done（缺省 = 未开始）。
// - 改了实质内容（分类 / 意图 / 加减关联元素 / 改角色）→ 有效性自动退回 pending；
//   只改名称、备注、完成度不退回。
// - 红色警告（2D / 3D 引导图标上）= 有效性不是「有效」，或这条引导有缺项（guideProblems 非空）。
// - 被关联的元素删掉后：自动从引导里拿掉，那条引导退回 pending（main.js 的 commitEdit 里
//   pruneStaleGuideLinks 统一做）。
import guideTypes from '../../../scripts/guide-types.json' with { type: 'json' };
import { WORK_STATUS_LABELS } from './status-labels.js';
import { areaIdAtPos, findRouteNode } from './route-graph.js';

/** 出厂七个目的分类（深拷贝/冻结的源头；guideCategoriesOf 在关卡没写时返回它）。 */
export const GUIDE_DEFAULT_CATEGORIES = Object.freeze(
  (Array.isArray(guideTypes.defaultCategories) ? guideTypes.defaultCategories : [])
    .filter((row) => row && row.id)
    .map((row) => Object.freeze({
      id: String(row.id),
      name: String(row.name || row.id),
      color: String(row.color || '#8fa8c8'),
    })),
);

/** 自定义分类的颜色轮盘（顺着分类数取，不写回默认七类）。 */
export const GUIDE_CATEGORY_PALETTE = Object.freeze([
  '#4da3ff', '#b98cff', '#35c9a3', '#ffc84a', '#ff6b6b', '#f2995a', '#8fa8c8', '#e07ae0', '#5fc8e8',
]);

export const GUIDE_ROLES = Object.freeze(
  (Array.isArray(guideTypes.roles) ? guideTypes.roles : [])
    .filter((row) => row && row.value)
    .map((row) => Object.freeze({ value: String(row.value), label: String(row.label || row.value) })),
);
export const GUIDE_ROLE_VALUES = Object.freeze(GUIDE_ROLES.map((row) => row.value));
export const GUIDE_ROLE_LABEL = Object.freeze(Object.fromEntries(GUIDE_ROLES.map((row) => [row.value, row.label])));
export const GUIDE_ROLE_DEFAULT = 'attract';

export const GUIDE_VERDICTS = Object.freeze(
  (Array.isArray(guideTypes.verdicts) ? guideTypes.verdicts : [])
    .filter((row) => row && row.value)
    .map((row) => Object.freeze({ value: String(row.value), label: String(row.label || row.value) })),
);
export const GUIDE_VERDICT_VALUES = Object.freeze(GUIDE_VERDICTS.map((row) => row.value));
export const GUIDE_VERDICT_LABEL = Object.freeze(Object.fromEntries(GUIDE_VERDICTS.map((row) => [row.value, row.label])));
export const GUIDE_VERDICT_DEFAULT = 'pending';

/** 完成度四档（与 shared/devcheck.js 的 DEV_CHECK_STATUSES 同值；2026-12-20 O3 起中文名统一从共享状态词典取）。 */
export const GUIDE_DEV_STATUSES = Object.freeze(
  ['not_started', 'waiting', 'in_progress', 'done'].map((value) =>
    Object.freeze({ value, label: WORK_STATUS_LABELS[value] })),
);
export const GUIDE_DEV_STATUS_VALUES = Object.freeze(GUIDE_DEV_STATUSES.map((row) => row.value));
export const GUIDE_DEV_STATUS_DEFAULT = 'not_started';
export const GUIDE_DEV_STATUS_DOING = 'in_progress';

/** 可被引导关联的元素引用类型。 */
export const GUIDE_LINK_TYPES = Object.freeze(['marker', 'shape', 'water']);

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

function cloneCategory(row) {
  return { id: String(row.id), name: String(row.name || row.id), color: String(row.color || '#8fa8c8') };
}

/** 关卡里的分类列表（没写过 = 出厂七类；写过就是写过的，哪怕删空了）。 */
export function guideCategoriesOf(doc) {
  if (doc && Array.isArray(doc.guideCategories)) {
    return doc.guideCategories
      .filter((row) => row && typeof row === 'object' && !Array.isArray(row) && String(row.id || ''))
      .map(cloneCategory);
  }
  return GUIDE_DEFAULT_CATEGORIES.map(cloneCategory);
}

/** 找分类；找不到返回 null。 */
export function findGuideCategory(doc, id) {
  if (!id) return null;
  return guideCategoriesOf(doc).find((row) => row.id === id) || null;
}

function persistCategories(doc) {
  if (!Array.isArray(doc.guideCategories)) {
    doc.guideCategories = GUIDE_DEFAULT_CATEGORIES.map((row) => ({ ...row }));
  }
  return doc.guideCategories;
}

/** 新增一个目的分类：名字不空、不重名；颜色从轮盘取。 */
export function addGuideCategory(doc, rawName) {
  if (!doc || typeof doc !== 'object') return { ok: false, reason: '没有关卡数据' };
  const name = String(rawName == null ? '' : rawName).trim();
  if (!name) return { ok: false, reason: '分类名不能为空' };
  if (name.length > 24) return { ok: false, reason: '分类名最多 24 个字' };
  const cats = guideCategoriesOf(doc);
  if (cats.some((row) => row.name === name)) return { ok: false, reason: '已有同名分类' };
  const used = new Set(cats.map((row) => row.id));
  let n = 1;
  while (used.has(`gc${n}`)) n += 1;
  const id = `gc${n}`;
  const color = GUIDE_CATEGORY_PALETTE[cats.length % GUIDE_CATEGORY_PALETTE.length];
  persistCategories(doc).push({ id, name, color });
  return { ok: true, id, name, color };
}

/** 分类改名（引导按 id 认分类，不用改引导）。 */
export function renameGuideCategory(doc, id, rawName) {
  if (!doc || !id) return { ok: false, reason: '没有这个分类' };
  const name = String(rawName == null ? '' : rawName).trim();
  if (!name) return { ok: false, reason: '分类名不能为空' };
  if (name.length > 24) return { ok: false, reason: '分类名最多 24 个字' };
  const cats = guideCategoriesOf(doc);
  const cur = cats.find((row) => row.id === id);
  if (!cur) return { ok: false, reason: '这个分类已经不在了' };
  if (cats.some((row) => row.id !== id && row.name === name)) return { ok: false, reason: '已有同名分类' };
  if (cur.name === name) return { ok: true, unchanged: true };
  const list = persistCategories(doc);
  const raw = list.find((row) => row && row.id === id);
  if (!raw) return { ok: false, reason: '这个分类已经不在了' };
  raw.name = name;
  return { ok: true };
}

/** 删分类：还有引导在用就不让删。 */
export function removeGuideCategory(doc, id) {
  if (!doc || !id) return { ok: false, reason: '没有这个分类' };
  const cur = findGuideCategory(doc, id);
  if (!cur) return { ok: false, reason: '这个分类已经不在了' };
  const used = guidesOf(doc).filter((guide) => guide && guide.category === id).length;
  if (used) {
    return { ok: false, used, reason: `还有 ${used} 条引导在用这个分类，先把它们改到别的分类` };
  }
  doc.guideCategories = persistCategories(doc).filter((row) => !(row && row.id === id));
  return { ok: true };
}

// ---------- 引导目的 ----------

/** 文档里的 guides[]（不是数组当空；不改 doc）。 */
export function guidesOf(doc) {
  return doc && Array.isArray(doc.guides) ? doc.guides.filter((g) => g && typeof g === 'object' && !Array.isArray(g)) : [];
}

export function findGuide(doc, id) {
  if (!id) return null;
  return guidesOf(doc).find((guide) => guide.id === id) || null;
}

export function nextGuideId(doc) {
  const used = new Set(guidesOf(doc).map((guide) => String(guide.id || '')));
  let n = 1;
  while (used.has(`G${n}`)) n += 1;
  return `G${n}`;
}

export function guideDisplayName(guide) {
  const name = guide && textOf(guide.name).trim();
  return name || `未命名引导 ${guide && guide.id ? guide.id : ''}`.trim();
}

export function guideVerdictOf(guide) {
  const raw = guide && typeof guide.verdict === 'string' ? guide.verdict : '';
  return GUIDE_VERDICT_VALUES.includes(raw) ? raw : GUIDE_VERDICT_DEFAULT;
}

export function guideVerdictLabel(value) {
  return GUIDE_VERDICT_LABEL[value] || GUIDE_VERDICT_LABEL[GUIDE_VERDICT_DEFAULT];
}

export function guideDevStatusOf(guide) {
  const raw = guide && typeof guide.devStatus === 'string' ? guide.devStatus : '';
  return GUIDE_DEV_STATUS_VALUES.includes(raw) ? raw : GUIDE_DEV_STATUS_DEFAULT;
}

export function guideDevStatusLabel(value) {
  const hit = GUIDE_DEV_STATUSES.find((row) => row.value === value);
  return (hit || GUIDE_DEV_STATUSES[0]).label;
}

function resetVerdict(guide) {
  if (!guide) return false;
  if (guideVerdictOf(guide) === 'pending') return false;
  guide.verdict = 'pending';
  return true;
}

/** 新建一条引导目的：只写落点与分类，其余留空（缺项由 guideProblems / 校验器提示）。 */
export function createGuide(doc, { pos, category = '' } = {}) {
  if (!doc || typeof doc !== 'object') return { ok: false, reason: '没有关卡数据' };
  const p = Array.isArray(pos) ? pos.slice(0, 3).map(Number) : null;
  if (!p || p.length !== 3 || !p.every(Number.isFinite)) return { ok: false, reason: '落点无效' };
  if (category && !findGuideCategory(doc, category)) return { ok: false, reason: '这个目的分类已经不存在了' };
  const catId = category ? String(category) : '';
  const id = nextGuideId(doc);
  if (!Array.isArray(doc.guides)) doc.guides = [];
  const guide = {
    id,
    name: '',
    category: catId,
    intent: '',
    note: '',
    pos: p.map((v) => Math.round(v * 1000) / 1000),
    verdict: GUIDE_VERDICT_DEFAULT,
    children: [],
  };
  doc.guides.push(guide);
  return { ok: true, id, guide };
}

/** 改普通文本字段：name / category / intent / note；分类与意图算实质修改 → 退回待检查。 */
export function setGuideField(doc, id, field, raw) {
  const guide = findGuide(doc, id);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  if (!['name', 'category', 'intent', 'note'].includes(field)) return { ok: false, reason: `不认识的字段：${String(field)}` };
  let value = raw == null ? '' : String(raw);
  if (field === 'name') value = value.trim();
  if (field === 'category' && value !== '' && !findGuideCategory(doc, value)) {
    return { ok: false, reason: '这个目的分类已经不存在了' };
  }
  const before = textOf(guide[field]);
  if (before === value) return { ok: true, unchanged: true };
  if (value === '') delete guide[field];
  else guide[field] = field === 'category' ? value : (field === 'name' ? value : value);
  let reset = false;
  if (field === 'category' || field === 'intent') reset = resetVerdict(guide);
  return { ok: true, reset };
}

/** 有效性结论（+ 可选理由）。 */
export function setGuideVerdict(doc, id, verdict, note) {
  const guide = findGuide(doc, id);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const value = String(verdict == null ? '' : verdict);
  if (!GUIDE_VERDICT_VALUES.includes(value)) return { ok: false, reason: '有效性只能是：待检查 / 有效 / 无效' };
  const beforeV = guideVerdictOf(guide);
  const beforeNote = textOf(guide.verdictNote);
  guide.verdict = value;
  if (note !== undefined) {
    const text = String(note == null ? '' : note);
    if (!text.trim()) delete guide.verdictNote;
    else guide.verdictNote = text;
  }
  const afterNote = textOf(guide.verdictNote);
  return { ok: true, unchanged: beforeV === value && beforeNote === afterNote };
}

/** 改「判无效的理由」。只改理由不算实质修改。 */
export function setGuideVerdictNote(doc, id, raw) {
  const guide = findGuide(doc, id);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const text = String(raw == null ? '' : raw);
  if (!text.trim()) delete guide.verdictNote;
  else guide.verdictNote = text;
  return { ok: true, value: text.trim() ? text : '' };
}

/** 完成度（四档，和开发项检查同一套；缺省 = 未开始，不写字段）。 */
export function setGuideDevStatus(doc, id, raw) {
  const guide = findGuide(doc, id);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const value = String(raw == null ? '' : raw);
  if (!GUIDE_DEV_STATUS_VALUES.includes(value)) {
    return { ok: false, reason: '完成度只能选：未开始 / 等资源 / 进行中 / 已完成' };
  }
  if (value === GUIDE_DEV_STATUS_DEFAULT) delete guide.devStatus;
  else guide.devStatus = value;
  return { ok: true, value };
}

/** 进行中备注（空 / 只有空白 = 删字段）。 */
export function setGuideDevNote(doc, id, raw) {
  const guide = findGuide(doc, id);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const text = String(raw == null ? '' : raw);
  if (!text.trim()) {
    delete guide.devNote;
    return { ok: true, value: '' };
  }
  guide.devNote = text;
  return { ok: true, value: text };
}

// ---------- 子节点（children，实现方式） ----------
// 统一结构 {pos:[x,y,z], role, text?, ref?}：
// - 引用现有内容：ref = {type, id}（marker / shape / water）；只引用、不管理，不改被引用对象；
//   pos 默认取被引用对象的位置（没有 pos 的取几何中心），可单独调整。
// - 独立节点：不带 ref；pos 是场景里新放的一个点（新建时 z 自动取所在地面），text 是用户手写的文字。
// 两类都能标 role（四值不变）。guideLinksOf / addGuideLink / removeGuideLink / setGuideLinkRole /
// pruneStaleGuideLinks 保留为引用型子节点的兼容视图（旧界面还按 links 读）。

export function guideChildrenOf(guide) {
  return guide && Array.isArray(guide.children)
    ? guide.children.filter((c) => c && typeof c === 'object' && !Array.isArray(c))
    : [];
}

/** 这个元素在文档里还在不在。 */
export function guideLinkExists(doc, link) {
  if (!link) return false;
  const type = String(link.type || '');
  const id = String(link.id || '');
  if (!id) return false;
  if (type === 'marker') return (((doc || {}).birdseye || {}).markers || []).some((item) => item && item.id === id);
  if (type === 'shape') return (((doc || {}).birdseye || {}).shapes || []).some((item) => item && item.id === id);
  if (type === 'water') return ((doc || {}).waterBodies || []).some((item) => item && item.id === id);
  return false;
}

function refExists(doc, ref) {
  if (!ref || typeof ref !== 'object') return false;
  return guideLinkExists(doc, { type: ref.type, id: ref.id });
}

function round3Num(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function posVec(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  if (!Number.isFinite(Number(value[0])) || !Number.isFinite(Number(value[1]))) return null;
  return [Number(value[0]), Number(value[1])];
}

function objectCenterOf(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const pos = posVec(obj.pos);
  if (pos) {
    const raw = obj.pos;
    const z = Array.isArray(raw) && raw.length >= 3 && raw[2] != null && Number.isFinite(Number(raw[2])) ? Number(raw[2]) : 0;
    return [round3Num(pos[0]), round3Num(pos[1]), round3Num(z)];
  }
  const box = obj.aabb;
  if (Array.isArray(box) && box.length === 6 && box.every((v) => Number.isFinite(Number(v)))) {
    return [round3Num((Number(box[0]) + Number(box[1])) / 2), round3Num((Number(box[2]) + Number(box[3])) / 2),
      round3Num((Number(box[4]) + Number(box[5])) / 2)];
  }
  if (obj.obb && typeof obj.obb === 'object') {
    const c = posVec(obj.obb.center);
    if (c) {
      const raw = obj.obb.center;
      const z = Array.isArray(raw) && raw.length >= 3 && raw[2] != null && Number.isFinite(Number(raw[2])) ? Number(raw[2]) : 0;
      return [round3Num(c[0]), round3Num(c[1]), round3Num(z)];
    }
  }
  return null;
}

function waterPosOf(obj) {
  const direct = objectCenterOf(obj);
  if (direct) return direct;
  if (Array.isArray(obj.path) && obj.path.length) {
    const pts = obj.path.filter((p) => posVec(p));
    if (pts.length) {
      const avg = (values) => values.reduce((a, b) => a + b, 0) / values.length;
      return [round3Num(avg(pts.map((p) => Number(p[0])))), round3Num(avg(pts.map((p) => Number(p[1])))),
        round3Num(avg(pts.map((p) => (p.length >= 3 && p[2] != null && Number.isFinite(Number(p[2])) ? Number(p[2]) : 0))))];
    }
  }
  if (Array.isArray(obj.polygon) && obj.polygon.length) {
    const pts = obj.polygon.filter((p) => posVec(p));
    if (pts.length) {
      const avg = (values) => values.reduce((a, b) => a + b, 0) / values.length;
      const level = Number.isFinite(Number(obj.level)) ? Number(obj.level) : 0;
      return [round3Num(avg(pts.map((p) => Number(p[0])))), round3Num(avg(pts.map((p) => Number(p[1])))), round3Num(level)];
    }
  }
  return null;
}

/** 引用对象的默认子节点落点（有 pos 取 pos；构件 / 没有 pos 的取几何中心）；找不到返回 null。 */
export function guideRefPos(doc, ref) {
  if (!ref || typeof ref !== 'object') return null;
  const type = String(ref.type || '');
  const id = String(ref.id || '');
  if (!id) return null;
  const bird = (doc || {}).birdseye || {};
  if (type === 'marker') {
    const hit = (bird.markers || []).find((item) => item && String(item.id || '') === id);
    return hit ? objectCenterOf(hit) : null;
  }
  if (type === 'shape') {
    const hit = (bird.shapes || []).find((item) => item && String(item.id || '') === id);
    return hit ? objectCenterOf(hit) : null;
  }
  if (type === 'water') {
    const hit = (doc && Array.isArray(doc.waterBodies) ? doc.waterBodies : []).find((item) => item && String(item.id || '') === id);
    return hit ? waterPosOf(hit) : null;
  }
  return null;
}

/** 兼容视图：把引用型子节点折成旧 links[] 形状（不含独立节点）。 */
export function guideLinksOf(guide) {
  const children = guideChildrenOf(guide);
  if (children.length || (guide && Array.isArray(guide.children))) {
    return children
      .filter((c) => c.ref && typeof c.ref === 'object' && !Array.isArray(c.ref))
      .map((c) => ({ type: String(c.ref.type || ''), id: String(c.ref.id || ''), role: String(c.role || '') }));
  }
  return guide && Array.isArray(guide.links)
    ? guide.links.filter((l) => l && typeof l === 'object' && !Array.isArray(l))
      .map((l) => ({ type: String(l.type || ''), id: String(l.id || ''), role: String(l.role || '') }))
    : [];
}

/** 把一次选区（refs）折成可引用的对象（marker / shape / water）；组展开成它的成员构件。 */
export function guideLinkRefsOf(doc, refs) {
  const out = [];
  const seen = new Set();
  const push = (type, id) => {
    const key = `${type}:${id}`;
    if (!id || seen.has(key)) return;
    if (!guideLinkExists(doc, { type, id })) return;
    seen.add(key);
    out.push({ type, id });
  };
  const shapes = (((doc || {}).birdseye || {}).shapes || []);
  for (const ref of refs || []) {
    if (!ref || !ref.id) continue;
    if (ref.type === 'marker' || ref.type === 'shape' || ref.type === 'water') push(ref.type, String(ref.id));
    else if (ref.type === 'group') {
      for (const shape of shapes) if (shape && shape.group === ref.id) push('shape', String(shape.id));
    }
  }
  return out;
}

function normalizePos(pos) {
  if (!Array.isArray(pos) || pos.length < 3) return null;
  const x = Number(pos[0]);
  const y = Number(pos[1]);
  const z = Number(pos[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [round3Num(x), round3Num(y), round3Num(z)];
}

function normalizeRef(ref) {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return null;
  const type = String(ref.type || '');
  const id = String(ref.id || '');
  if (!GUIDE_LINK_TYPES.includes(type) || !id) return null;
  return { type, id };
}

/** 加一个子节点（引用型带 ref；独立节点不带 ref）。引用型 pos 缺省取被引用对象位置。 */
export function addGuideChild(doc, guideId, child, role = GUIDE_ROLE_DEFAULT) {
  const guide = findGuide(doc, guideId);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  if (!child || typeof child !== 'object' || Array.isArray(child)) return { ok: false, reason: '子节点无效' };
  const nextRole = child.role === undefined ? role : child.role;
  if (!GUIDE_ROLE_VALUES.includes(nextRole)) return { ok: false, reason: '角色只能是：吸引注意 / 要去的目标 / 路标参照 / 干扰' };
  let ref = null;
  if (child.ref !== undefined && child.ref !== null) {
    ref = normalizeRef(child.ref);
    if (!ref) return { ok: false, reason: '这个对象不能作为引导的引用内容' };
    if (!refExists(doc, ref)) return { ok: false, reason: '这个元素已经不在场景里了' };
  }
  const existing = guideChildrenOf(guide);
  if (ref && existing.some((c) => c.ref && c.ref.type === ref.type && c.ref.id === ref.id)) {
    return { ok: false, reason: '这个元素已经在这条引导里了' };
  }
  let pos = normalizePos(child.pos);
  if (!pos && ref) pos = guideRefPos(doc, ref);
  if (!pos) return { ok: false, reason: '子节点落点无效' };
  if (child.text !== undefined && child.text !== null && typeof child.text !== 'string') {
    return { ok: false, reason: '子节点文字无效' };
  }
  const text = typeof child.text === 'string' ? child.text : '';
  if (!Array.isArray(guide.children)) guide.children = [];
  const node = { pos, role: nextRole };
  if (text) node.text = text;
  if (ref) node.ref = ref;
  guide.children.push(node);
  resetVerdict(guide);
  return { ok: true, child: node };
}

/** 加一个引用型子节点（只引用、不管理被引用对象）。 */
export function addGuideRefChild(doc, guideId, ref, role = GUIDE_ROLE_DEFAULT, pos) {
  const node = { role };
  if (ref) node.ref = ref;
  if (pos !== undefined) node.pos = pos;
  return addGuideChild(doc, guideId, node, role);
}

/** 加一个独立节点（不带 ref，pos 是新放的点，text 是手写文字）。 */
export function addGuideTextChild(doc, guideId, { pos, text = '', role = GUIDE_ROLE_DEFAULT } = {}) {
  return addGuideChild(doc, guideId, { pos, text, role }, role);
}

/** 兼容旧 API：加一个引用型子节点。 */
export function addGuideLink(doc, guideId, ref, role = GUIDE_ROLE_DEFAULT) {
  return addGuideRefChild(doc, guideId, ref, role);
}

export function removeGuideChild(doc, guideId, index) {
  const guide = findGuide(doc, guideId);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  if (!Array.isArray(guide.children) || !Number.isInteger(index) || index < 0 || index >= guide.children.length) {
    return { ok: false, reason: '这条引导里没有这个子节点' };
  }
  guide.children.splice(index, 1);
  resetVerdict(guide);
  return { ok: true };
}

export function setGuideChildRole(doc, guideId, index, role) {
  const guide = findGuide(doc, guideId);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const child = guideChildrenOf(guide)[index];
  if (!child) return { ok: false, reason: '这条引导里没有这个子节点' };
  if (!GUIDE_ROLE_VALUES.includes(role)) return { ok: false, reason: '角色只能是：吸引注意 / 要去的目标 / 路标参照 / 干扰' };
  if (child.role === role) return { ok: true, unchanged: true };
  child.role = role;
  resetVerdict(guide);
  return { ok: true, reset: true };
}

export function setGuideChildPos(doc, guideId, index, pos) {
  const guide = findGuide(doc, guideId);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const child = guideChildrenOf(guide)[index];
  if (!child) return { ok: false, reason: '这条引导里没有这个子节点' };
  const nextPos = normalizePos(pos);
  if (!nextPos) return { ok: false, reason: '落点无效' };
  child.pos = nextPos;
  resetVerdict(guide);
  return { ok: true };
}

export function setGuideChildText(doc, guideId, index, raw) {
  const guide = findGuide(doc, guideId);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const child = guideChildrenOf(guide)[index];
  if (!child) return { ok: false, reason: '这条引导里没有这个子节点' };
  const text = String(raw == null ? '' : raw);
  if (!text.trim()) delete child.text;
  else child.text = text;
  resetVerdict(guide);
  return { ok: true, text: text.trim() ? text : '' };
}

export function removeGuideLink(doc, guideId, type, id) {
  const guide = findGuide(doc, guideId);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const list = Array.isArray(guide.children) ? guide.children : [];
  const at = list.findIndex((c) => c && c.ref && c.ref.type === type && c.ref.id === id);
  if (at < 0) return { ok: false, reason: '这条引导里没有这个元素' };
  list.splice(at, 1);
  resetVerdict(guide);
  return { ok: true };
}

export function setGuideLinkRole(doc, guideId, type, id, role) {
  const guide = findGuide(doc, guideId);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const child = guideChildrenOf(guide).find((c) => c.ref && c.ref.type === type && c.ref.id === id);
  if (!child) return { ok: false, reason: '这条引导里没有这个元素' };
  if (!GUIDE_ROLE_VALUES.includes(role)) return { ok: false, reason: '角色只能是：吸引注意 / 要去的目标 / 路标参照 / 干扰' };
  if (child.role === role) return { ok: true, unchanged: true };
  child.role = role;
  resetVerdict(guide);
  return { ok: true, reset: true };
}

/** 载入时转换：旧 links[] → children[]（引用型子节点，pos 默认取被引用对象位置）；保存写新结构。 */
export function migrateGuideLinks(doc) {
  let changed = false;
  for (const guide of guidesOf(doc)) {
    if (!Array.isArray(guide.links)) continue;
    const children = Array.isArray(guide.children) ? guide.children.slice() : [];
    const seen = new Set();
    for (const child of children) {
      if (child && typeof child === 'object' && child.ref && typeof child.ref === 'object') {
        seen.add(`${child.ref.type || ''}:${child.ref.id || ''}`);
      }
    }
    for (const link of guide.links) {
      if (!link || typeof link !== 'object') continue;
      const type = String(link.type || '');
      const id = String(link.id || '');
      if (!id || !GUIDE_LINK_TYPES.includes(type)) continue;
      const key = `${type}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ref = { type, id };
      const pos = guideRefPos(doc, ref) || [0, 0, 0];
      const role = GUIDE_ROLE_VALUES.includes(link.role) ? link.role : GUIDE_ROLE_DEFAULT;
      children.push({ pos: [round3Num(pos[0]), round3Num(pos[1]), round3Num(pos[2])], role, ref });
    }
    guide.children = children;
    delete guide.links;
    changed = true;
  }
  return changed;
}

/**
 * 删掉被引用的元素后：把引用型子节点自动拿掉，那条引导退回「待检查」。
 * （独立节点不受影响；被引用的对象本身不动。）
 * 返回 { changed, removed: [{guideId,type,id}] }。
 */
export function pruneStaleGuideLinks(doc) {
  migrateGuideLinks(doc);
  const removed = [];
  for (const guide of guidesOf(doc)) {
    const list = Array.isArray(guide.children) ? guide.children : [];
    const alive = list.filter((child) => !(child && child.ref && !refExists(doc, child.ref)));
    if (alive.length !== list.length) {
      for (const child of list) {
        if (child && child.ref && !refExists(doc, child.ref)) removed.push({ guideId: guide.id, type: child.ref.type, id: child.ref.id });
      }
      guide.children = alive;
      guide.verdict = 'pending';
    }
  }
  return { changed: removed.length > 0, removed };
}

/**
 * 一条引导的缺项（红警告用）：没有名称 / 没有分类 / 分类不存在 / 没有子节点 /
 * 引用的元素已不存在 / 子节点没标角色 / 判了无效却没写理由。
 * 未绑定路线节点不算缺项（只在校验器里出 P2 提示，不报错）。
 */
export function guideProblems(doc, guide) {
  const problems = [];
  if (!guide) return ['找不到这条引导'];
  if (!textOf(guide.name).trim()) problems.push('缺名称');
  if (!textOf(guide.category)) problems.push('没有目的分类');
  else if (!findGuideCategory(doc, guide.category)) problems.push('目的分类已不存在');
  const children = guideChildrenOf(guide);
  if (!children.length) problems.push('没有子节点');
  let missing = 0;
  let badRole = 0;
  for (const child of children) {
    if (!GUIDE_ROLE_VALUES.includes(child.role)) badRole += 1;
    if (child.ref && !refExists(doc, child.ref)) missing += 1;
  }
  if (missing) problems.push(`有 ${missing} 个子节点引用的元素已不存在`);
  if (badRole) problems.push(`有 ${badRole} 个子节点没标角色`);
  if (guideVerdictOf(guide) === 'invalid' && !textOf(guide.verdictNote).trim()) problems.push('判了无效但没写理由');
  return problems;
}

/** 红色警告：有效性不是「有效」，或存在任何缺项（用户拍板 2026-12-19：选 A）。 */
export function guideRed(doc, guide) {
  return guideVerdictOf(guide) !== 'valid' || guideProblems(doc, guide).length > 0;
}

/** 反查：这个元素被哪些引导引用、担任什么角色。 */
export function guidesReferencing(doc, ref) {
  const out = [];
  if (!ref || !ref.id) return out;
  for (const guide of guidesOf(doc)) {
    for (const child of guideChildrenOf(guide)) {
      if (child.ref && child.ref.type === ref.type && child.ref.id === ref.id) {
        out.push({
          guideId: guide.id,
          name: guideDisplayName(guide),
          role: child.role,
          roleLabel: GUIDE_ROLE_LABEL[child.role] || child.role || '未标角色',
        });
      }
    }
  }
  return out;
}

// ---------- 挂路线节点 ----------

/** 引导挂的路线节点（nodeId = 网状路线的节点 id）；未绑定返回 null。 */
export function guideRouteBindingOf(guide) {
  const nodeId = guide && typeof guide.nodeId === 'string' ? guide.nodeId.trim() : '';
  if (!nodeId) return null;
  return { nodeId };
}

/** 把引导挂到某个路线节点上；nodeId 传空 = 解除绑定。 */
export function setGuideRouteNode(doc, guideId, nodeId) {
  const guide = findGuide(doc, guideId);
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const id = nodeId === undefined || nodeId === null ? '' : String(nodeId).trim();
  if (!id) {
    delete guide.nodeId;
    resetVerdict(guide);
    return { ok: true, unbound: true };
  }
  if (!findRouteNode(doc, id)) return { ok: false, reason: '找不到这个路线节点' };
  guide.nodeId = id;
  resetVerdict(guide);
  return { ok: true };
}

/** 引导落点所在区域 id（按区域 aabb 平面 + 高度，与路线节点同一口径）；不在任何区域返回 ''。 */
export function guideAreaId(doc, guide) {
  const pos = guide && Array.isArray(guide.pos) ? guide.pos : null;
  return pos ? areaIdAtPos(doc, pos) : '';
}

/** 区域的中文标题（`A1 朱雀门水门`；没有名字只写 id；不归属 = 未归属区域）。 */
export function guideAreaTitle(doc, areaId) {
  const area = (doc && Array.isArray(doc.areas) ? doc.areas : []).find((row) => row && row.id === areaId) || null;
  if (!areaId) return '未归属区域';
  if (!area) return String(areaId);
  const name = String(area.name || '').trim();
  return name && name !== areaId ? `${areaId} ${name}` : String(areaId);
}

/** 某条引导供 2D / 3D 取景用的 3×3 m 框（设计坐标）。 */
export function guideFocusBox(guide) {
  const pos = guide && Array.isArray(guide.pos) ? guide.pos : null;
  if (!pos || pos.length < 2 || !Number.isFinite(Number(pos[0])) || !Number.isFinite(Number(pos[1]))) return null;
  const z = Number.isFinite(Number(pos[2])) ? Number(pos[2]) : 0;
  return [Number(pos[0]) - 1.5, Number(pos[0]) + 1.5, Number(pos[1]) - 1.5, Number(pos[1]) + 1.5, z - 0.05, z + 0.05];
}

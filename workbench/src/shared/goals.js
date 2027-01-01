// 目标设计（体验层 · 2026-12-30 用户定稿）纯函数层：不碰 DOM，可直接被 node --test 调用。
//
// 口径（用户 2026-12-30 三轮确认）：
// - 顶层 goalDesign = { longTerm: string, midHeight: number, midGoals: [{ id:'MG1', text, pos:[x,y,z] }] }。
//   缺省 goalDesign = 空草稿（长期空、没有中期、3D 显示高度默认 20 米）；老关卡不需要迁移。
// - 长期目标：整关 1 句；中期目标：多条，每条一段可换行文字 + 地图外的一个手工点；
//   短期目标 = 既有引导项（guides[].midGoalId 指向 midGoals[].id），不另建短期文字。
// - 一个引导项同时只能属于一条中期目标；挂上 / 解绑 / 改挂都把引导项的有效性退回 pending。
// - 中期点必须在整关可玩区域合起来的最外矩形之外；放点高度贴本关地面（z = 0）。
// - 只给工作台看（不进构建包 / UE / 计划图）；草稿可留空，缺项只在工作台与阶段查看里提示。

export const GOAL_DEFAULT_HEIGHT = 20;
export const GOAL_MID_PREFIX = 'MG';
export const GOAL_FIELD = 'goalDesign';

function isObj(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function finite(value) {
  if (value == null || value === '' || typeof value === 'boolean') return false;
  return Number.isFinite(Number(value));
}

/** 任意位置写法 → [x,y,z]（z 缺省 0）；无效返回 null。 */
export function normalizeGoalPos(pos) {
  if (!Array.isArray(pos) || pos.length < 2 || pos.length > 3) return null;
  if (!finite(pos[0]) || !finite(pos[1])) return null;
  if (pos.length === 3 && !finite(pos[2])) return null;
  return [round3(pos[0]), round3(pos[1]), pos.length === 3 ? round3(pos[2]) : 0];
}

function validAabb(box) {
  return Array.isArray(box) && box.length === 6 && box.every((v) => typeof v === 'number' && Number.isFinite(v));
}

/** 顶层的 goalDesign 对象（坏值当没有；不改 doc）。 */
export function goalDesignOf(doc) {
  return isObj(doc && doc[GOAL_FIELD]) ? doc[GOAL_FIELD] : null;
}

/** 长期目标那一句（缺省 / 坏值 = 空串）。 */
export function longTermOf(doc) {
  const design = goalDesignOf(doc);
  return textOf(design && design.longTerm).trim();
}

/** 3D 显示高度门槛（米）：缺省 / 坏值按默认 20；写了合法数就按写的（含 0）。 */
export function midHeightOf(doc) {
  const design = goalDesignOf(doc);
  const raw = design && design.midHeight;
  if (raw == null || typeof raw === 'boolean' || raw === '') return GOAL_DEFAULT_HEIGHT;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : GOAL_DEFAULT_HEIGHT;
}

/** 文档里的中期目标（只读视图：过滤掉非对象行；不改 doc）。 */
export function midGoalsOf(doc) {
  const design = goalDesignOf(doc);
  const list = design && Array.isArray(design.midGoals) ? design.midGoals : [];
  return list.filter((row) => isObj(row));
}

export function findMidGoal(doc, id) {
  if (id == null || id === '') return null;
  const key = String(id);
  return midGoalsOf(doc).find((row) => String(row.id || '') === key) || null;
}

export function midGoalText(mid) {
  return textOf(mid && mid.text);
}

/** 中期目标的位置（[x,y,z]）；缺失 / 无效返回 null。 */
export function midGoalPos(mid) {
  return normalizeGoalPos(mid && mid.pos);
}

export function nextMidGoalId(doc) {
  const used = new Set();
  const re = new RegExp('^' + GOAL_MID_PREFIX + '(\\d+)$');
  const raw = goalDesignOf(doc);
  const list = raw && Array.isArray(raw.midGoals) ? raw.midGoals : [];
  for (const row of list) {
    const hit = re.exec(String((row && row.id) || ''));
    if (hit) used.add(Number(hit[1]));
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return GOAL_MID_PREFIX + n;
}

/** 显示用的两位序号（按队列顺序从 01 起）；找不到返回空串。 */
export function midGoalDisplayNo(doc, id) {
  const list = midGoalsOf(doc);
  const at = list.findIndex((row) => String(row.id || '') === String(id == null ? '' : id));
  return at < 0 ? '' : String(at + 1).padStart(2, '0');
}

/** 给用户看的名字：「中期目标 01」；找不到返回空串。 */
export function midGoalLabel(doc, id) {
  const no = midGoalDisplayNo(doc, id);
  return no ? `中期目标 ${no}` : '';
}

/** 整关可玩区域合起来的最外矩形（只取 areas；没有区域再看概括图构件的 aabb）。无任何可玩范围返回 null。 */
export function goalOuterRect(doc) {
  const boxes = [];
  const areas = doc && Array.isArray(doc.areas) ? doc.areas : [];
  for (const area of areas) if (area && validAabb(area.aabb)) boxes.push(area.aabb);
  if (!boxes.length) {
    const shapes = (((doc && doc.birdseye) || {}).shapes) || [];
    for (const shape of shapes) if (shape && validAabb(shape.aabb)) boxes.push(shape.aabb);
  }
  if (!boxes.length) return null;
  let xmin = Infinity;
  let xmax = -Infinity;
  let ymin = Infinity;
  let ymax = -Infinity;
  for (const box of boxes) {
    xmin = Math.min(xmin, box[0]);
    xmax = Math.max(xmax, box[1]);
    ymin = Math.min(ymin, box[2]);
    ymax = Math.max(ymax, box[3]);
  }
  return { xmin, xmax, ymin, ymax };
}

/** 这个平面点是否在整张地图之外（最外矩形之外）；没有可玩范围时放行。 */
export function goalPosOutside(doc, pos) {
  const p = normalizeGoalPos(pos);
  if (!p) return false;
  const rect = goalOuterRect(doc);
  if (!rect) return true;
  return p[0] < rect.xmin || p[0] > rect.xmax || p[1] < rect.ymin || p[1] > rect.ymax;
}

/** 位置检查：形状 + 必须在地图外。 */
export function goalPositionCheck(doc, pos) {
  const p = normalizeGoalPos(pos);
  if (!p) return { ok: false, reason: '中期目标的位置无效' };
  if (!goalPosOutside(doc, p)) return { ok: false, reason: '中期目标必须放在整张地图的外面（可玩范围最外矩形之外）' };
  return { ok: true };
}

// ---------- 引导项归属（短期目标 = 引导项） ----------

export function guideMidGoalIdOf(guide) {
  return textOf(guide && guide.midGoalId).trim();
}

/** 挂在某条中期目标名下的引导项（保持 guides[] 原顺序；跳过坏行）。 */
export function guidesForMidGoal(doc, midId) {
  const key = String(midId == null ? '' : midId);
  const guides = doc && Array.isArray(doc.guides) ? doc.guides : [];
  return guides.filter((guide) => isObj(guide) && guideMidGoalIdOf(guide) === key);
}

function resetVerdict(guide) {
  if (!guide) return false;
  const current = typeof guide.verdict === 'string' ? guide.verdict : '';
  if (current === 'pending') return false;
  guide.verdict = 'pending';
  return true;
}

/**
 * 把引导项挂到某条中期目标上；midId 传空 = 解除关联。
 * 一个引导项同时只属于一条：挂到别处 = 直接改挂（返回 from 让界面提示「已从 XX 移到 YY」）。
 */
export function setGuideMidGoal(doc, guideId, midId) {
  const guides = doc && Array.isArray(doc.guides) ? doc.guides : [];
  const guide = guides.find((row) => isObj(row) && String(row.id || '') === String(guideId == null ? '' : guideId));
  if (!guide) return { ok: false, reason: '找不到这条引导' };
  const to = midId == null ? '' : String(midId).trim();
  if (to && !findMidGoal(doc, to)) return { ok: false, reason: '找不到这条中期目标' };
  const from = guideMidGoalIdOf(guide);
  if (from === to) return { ok: true, unchanged: true, from, to };
  if (!to) delete guide.midGoalId;
  else guide.midGoalId = to;
  const reset = resetVerdict(guide);
  return { ok: true, changed: true, from, to, moved: Boolean(from && to && from !== to), reset };
}

// ---------- 缺项 / 待补（草稿允许留空，不拦保存） ----------

/** 一条中期目标的缺项（给左栏小圆点 / 阶段查看列出）：缺文字 / 缺位置 / 没挂引导项。 */
export function midGoalDraftProblems(doc, mid) {
  const out = [];
  if (!mid) return ['找不到这条中期目标'];
  if (!midGoalText(mid).trim()) out.push('缺文字');
  const p = midGoalPos(mid);
  if (!p) out.push('缺位置');
  else if (!goalPosOutside(doc, p)) out.push('位置不在地图外');
  if (!guidesForMidGoal(doc, mid.id).length) out.push('没挂引导项');
  return out;
}

/** 整套目标设计的待补清单（长期空 / 还没有中期 / 各条中期缺项）；空数组 = 已齐。 */
export function goalDesignDraftIssues(doc) {
  const out = [];
  if (!longTermOf(doc)) out.push('长期目标为空');
  const mids = midGoalsOf(doc);
  if (!mids.length) out.push('还没有中期目标');
  for (const mid of mids) {
    const no = midGoalDisplayNo(doc, mid.id) || String(mid.id || '');
    for (const problem of midGoalDraftProblems(doc, mid)) out.push(`中期目标 ${no} ${problem}`);
  }
  return out;
}

/** 阶段 13 的「目标设计已定稿」自动证据：待补清单为空才算齐。 */
export function goalDesignComplete(doc) {
  return goalDesignDraftIssues(doc).length === 0;
}

// ---------- 写操作（都直接改 doc；失败返回 reason，由调用方决定快照 / 撤销） ----------

function designForWrite(doc) {
  if (!doc || typeof doc !== 'object') return null;
  if (!isObj(doc[GOAL_FIELD])) doc[GOAL_FIELD] = {};
  return doc[GOAL_FIELD];
}

function midsForWrite(doc) {
  const design = designForWrite(doc);
  if (!design) return null;
  if (!Array.isArray(design.midGoals)) design.midGoals = [];
  return design.midGoals;
}

/** 改长期目标（一句话，单行）；空 = 留空草稿（不写字段）。 */
export function setLongTerm(doc, raw) {
  const design = designForWrite(doc);
  if (!design) return { ok: false, reason: '没有关卡数据' };
  const value = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').replace(/\s*\n+\s*/g, ' ').trim();
  const before = textOf(design.longTerm).trim();
  if (before === value) return { ok: true, unchanged: true, value };
  if (!value) delete design.longTerm;
  else design.longTerm = value;
  return { ok: true, changed: true, value };
}

/** 改 3D 显示高度门槛（米；不小于 0 的有限数，留空 / 坏值拒绝）。 */
export function setMidHeight(doc, raw) {
  const design = designForWrite(doc);
  if (!design) return { ok: false, reason: '没有关卡数据' };
  if (raw == null || raw === '' || typeof raw === 'boolean') {
    return { ok: false, reason: '3D 显示高度要写一个不小于 0 的数字（米）' };
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { ok: false, reason: '3D 显示高度要写一个不小于 0 的数字（米）' };
  const value = round3(n);
  if (midHeightOf(doc) === value && design.midHeight != null) return { ok: true, unchanged: true, value };
  design.midHeight = value;
  return { ok: true, changed: true, value };
}

/** 新增一条中期目标（放点成功时调用）：位置必须有效；文字留空，由界面接着进入编辑。 */
export function addMidGoal(doc, pos, text = '') {
  const list = midsForWrite(doc);
  if (!list) return { ok: false, reason: '没有关卡数据' };
  const p = normalizeGoalPos(pos);
  if (!p) return { ok: false, reason: '中期目标的位置无效' };
  const id = nextMidGoalId(doc);
  const mid = { id, text: String(text == null ? '' : text), pos: p };
  if (!mid.text.trim()) delete mid.text;
  list.push(mid);
  return { ok: true, id, goal: mid };
}

/** 改中期目标的文字（可换行、可留空）。 */
export function setMidGoalText(doc, id, raw) {
  const mid = findMidGoal(doc, id);
  if (!mid) return { ok: false, reason: '找不到这条中期目标' };
  const value = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').replace(/^\s+|\s+$/g, '');
  const before = textOf(mid.text).replace(/\r\n?/g, '\n').replace(/^\s+|\s+$/g, '');
  if (before === value) return { ok: true, unchanged: true };
  if (!value) delete mid.text;
  else mid.text = value;
  return { ok: true, changed: true };
}

/** 改中期目标的位置（只校验形状；「必须在地图外」由交互与校验器负责）。 */
export function setMidGoalPos(doc, id, pos) {
  const mid = findMidGoal(doc, id);
  if (!mid) return { ok: false, reason: '找不到这条中期目标' };
  const p = normalizeGoalPos(pos);
  if (!p) return { ok: false, reason: '中期目标的位置无效' };
  const before = normalizeGoalPos(mid.pos);
  if (before && before[0] === p[0] && before[1] === p[1] && before[2] === p[2]) return { ok: true, unchanged: true };
  mid.pos = p;
  return { ok: true, changed: true };
}

/**
 * 删除一条中期目标；名下引导项保留、只解除关联（midGoalId 清掉）并退回「待检查」。
 * 返回 { ok, id, index, guides:[id...], resetGuides:[id...] }。
 */
export function removeMidGoal(doc, id) {
  const list = midsForWrite(doc);
  if (!list) return { ok: false, reason: '没有关卡数据' };
  const key = String(id == null ? '' : id);
  const index = list.findIndex((row) => isObj(row) && String(row.id || '') === key);
  if (index < 0) return { ok: false, reason: '找不到这条中期目标' };
  const [removed] = list.splice(index, 1);
  const guides = [];
  const resetGuides = [];
  const allGuides = doc && Array.isArray(doc.guides) ? doc.guides : [];
  for (const guide of allGuides) {
    if (!isObj(guide) || guideMidGoalIdOf(guide) !== key) continue;
    delete guide.midGoalId;
    guides.push(String(guide.id || ''));
    if (resetVerdict(guide)) resetGuides.push(String(guide.id || ''));
  }
  return { ok: true, id: key, index, removed, guides, resetGuides };
}

/** 调整中期目标在队列里的顺序（toIndex = 调整完成后它的下标）。 */
export function moveMidGoalToIndex(doc, id, toIndex) {
  const list = midsForWrite(doc);
  if (!list) return { ok: false, reason: '没有关卡数据' };
  const key = String(id == null ? '' : id);
  const from = list.findIndex((row) => isObj(row) && String(row.id || '') === key);
  if (from < 0) return { ok: false, reason: '找不到这条中期目标' };
  const rows = list.filter((row) => isObj(row));
  if (rows.length !== list.length) return { ok: false, reason: '中期目标清单里有坏数据，先修数据' };
  const target = Math.max(0, Math.min(list.length - 1, Number.isFinite(Number(toIndex)) ? Math.floor(Number(toIndex)) : from));
  if (target === from) return { ok: true, unchanged: true };
  const [row] = list.splice(from, 1);
  list.splice(target, 0, row);
  return { ok: true, changed: true, from, to: target };
}

/** 把中期目标拖到另一条的位置（与 moveMidGoalToIndex 等价的便利写法）。 */
export function moveMidGoalToTarget(doc, id, targetId) {
  const list = midsForWrite(doc);
  if (!list) return { ok: false, reason: '没有关卡数据' };
  const want = String(targetId == null ? '' : targetId);
  const target = list.findIndex((row) => isObj(row) && String(row.id || '') === want);
  if (target < 0) return { ok: false, reason: '找不到拖到的这条中期目标' };
  return moveMidGoalToIndex(doc, id, target);
}

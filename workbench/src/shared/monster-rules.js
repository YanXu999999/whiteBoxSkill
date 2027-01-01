// 怪物（kind=encounter）的统一规则：六档强度、九档体型、主动/被动、怪物设计默认值，
// 以及“触发召唤点”这一第七个创建选项（仍是 kind=encounter + tier=trigger_summon，不是第七个强度档）。
// 纯函数，不碰 DOM，供工作台、渲染层与测试共用。
import { pruneEmptyMonsterGroups } from './monster-groups.js';

export const MONSTER_TIERS = Object.freeze(['core_boss', 'boss', 'elite', 'strong', 'normal', 'weak']);
export const MONSTER_TIER_LABELS = Object.freeze({
  weak: '弱敌',
  normal: '普通',
  strong: '强敌',
  elite: '精英',
  boss: 'Boss',
  core_boss: '核心 Boss',
});
export const TRIGGER_SUMMON_TIER = 'trigger_summon';
export const TRIGGER_SUMMON_LABEL = '触发召唤';

/** 敌人投放点的“档位/类型”下拉选项：六档强度 + 第 7 个触发召唤点。 */
export const ENCOUNTER_TIER_OPTIONS = Object.freeze([
  ...MONSTER_TIERS.map((id) => [id, MONSTER_TIER_LABELS[id]]),
  [TRIGGER_SUMMON_TIER, TRIGGER_SUMMON_LABEL],
]);

export const ACTIVE_PASSIVE_OPTIONS = Object.freeze([
  Object.freeze(['active', '主动']),
  Object.freeze(['passive', '被动']),
]);
export const ACTIVE_PASSIVE_LABELS = Object.freeze(Object.fromEntries(ACTIVE_PASSIVE_OPTIONS));

/** 怪物设计记录的值域（与 Python 侧 level_schema 一致）。 */
export const ATTACK_TYPE_OPTIONS = Object.freeze([
  Object.freeze(['ranged', '远程']),
  Object.freeze(['melee', '近战']),
  Object.freeze(['summon', '召唤']),
]);
export const ATTACK_TYPE_LABELS = Object.freeze(Object.fromEntries(ATTACK_TYPE_OPTIONS));
export const ATTACK_TYPE_VALUES = Object.freeze(ATTACK_TYPE_OPTIONS.map((pair) => pair[0]));

/** 投放点 / 设计的「功能类型」多选值域（替代旧单值功能类型字段）。 */
export const DUTY_OPTIONS = Object.freeze([
  Object.freeze(['guide', '引导']),
  Object.freeze(['show', '演出']),
  Object.freeze(['escort', '护援']),
  Object.freeze(['drive', '驱赶']),
  Object.freeze(['ability_lock', '能力锁']),
  Object.freeze(['teach', '教学']),
]);
export const DUTY_LABELS = Object.freeze(Object.fromEntries(DUTY_OPTIONS));
export const DUTY_VALUES = Object.freeze(DUTY_OPTIONS.map((pair) => pair[0]));
export const ABILITY_LOCK_DUTY = 'ability_lock';

export const MOVE_MODE_OPTIONS = Object.freeze([
  Object.freeze(['ground', '地面']),
  Object.freeze(['fly', '飞行']),
  Object.freeze(['climb', '攀爬']),
  Object.freeze(['swim', '游泳']),
]);
export const MOVE_MODE_LABELS = Object.freeze(Object.fromEntries(MOVE_MODE_OPTIONS));
export const MOVE_MODE_VALUES = Object.freeze(MOVE_MODE_OPTIONS.map((pair) => pair[0]));
export const DEFAULT_MOVE_MODE = 'ground';

/**
 * 体型九档（用户定稿）：界面只显示名字，不显示 T0/T1 这类编号。
 * 六种标准模型都先做成 1.8 米高，再用这里的固定全高等比缩放。
 */
export const BASE_MODEL_HEIGHT_M = 1.8;
export const BODY_SIZES = Object.freeze([
  Object.freeze({ id: 't0', name: '微型体', heightM: 0.8 }),
  Object.freeze({ id: 't1', name: '小型体', heightM: 1.6 }),
  Object.freeze({ id: 't2', name: '中型体', heightM: 3 }),
  Object.freeze({ id: 't3', name: '大型体', heightM: 5 }),
  Object.freeze({ id: 't4', name: '巨型体', heightM: 7 }),
  Object.freeze({ id: 't5', name: '超巨型体', heightM: 11 }),
  Object.freeze({ id: 't6', name: '巨构体', heightM: 22 }),
  Object.freeze({ id: 't7', name: '地形体', heightM: 50 }),
  Object.freeze({ id: 't8', name: '场景体', heightM: 100 }),
]);
export const BODY_SIZE_OPTIONS = Object.freeze(BODY_SIZES.map((row) => [row.id, row.name]));
export const BODY_SIZE_BY_ID = Object.freeze(Object.fromEntries(BODY_SIZES.map((row) => [row.id, row])));
export const DEFAULT_BODY_SIZE = 't1';

/** 体型只改视觉大小/占位：每种怪物模型保持自身轮廓比例；这里只给占位框用近似宽深比。 */
export const MONSTER_FOOTPRINT_ASPECT = Object.freeze({
  weak: 0.8,
  normal: 0.65,
  strong: 0.9,
  elite: 0.55,
  boss: 0.9,
  core_boss: 1.55,
});

export const SUMMON_METHOD_PRESETS = Object.freeze([
  '到达此处触发召唤',
  '与宝箱交互触发召唤',
  '启动机关触发召唤',
  '清除上一批后触发召唤',
]);

/** 本关的出现方式候选：缺字段 = 还没建立清单，按四条初始项显示；
 *  显式空数组 = 用户已经删空，不能再自动补回。 */
function cleanSummonMethodOption(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

/** 只读：显示 / 选择候选时用，不改关卡数据。 */
export function summonMethodOptionsOf(doc) {
  const raw = doc && Object.prototype.hasOwnProperty.call(doc, 'summonMethodOptions')
    ? doc.summonMethodOptions : null;
  if (!Array.isArray(raw)) return [...SUMMON_METHOD_PRESETS];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const text = cleanSummonMethodOption(item);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

/** 第一次建立候选清单时写入四条初始项；已有清单（包括 []）原样沿用。 */
export function ensureSummonMethodOptions(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return [...SUMMON_METHOD_PRESETS];
  if (Array.isArray(doc.summonMethodOptions)) return summonMethodOptionsOf(doc);
  doc.summonMethodOptions = [...SUMMON_METHOD_PRESETS];
  return [...doc.summonMethodOptions];
}

/** 结束一次输入时把完整非空句子加入本关候选；已存在的句子不重复加。 */
export function addSummonMethodOption(doc, raw) {
  const text = cleanSummonMethodOption(raw);
  if (!text) return { ok: false, added: false, reason: '出现方式为空' };
  const options = ensureSummonMethodOptions(doc);
  if (options.includes(text)) return { ok: true, added: false, options };
  options.push(text);
  doc.summonMethodOptions = options;
  return { ok: true, added: true, options };
}

/** 只从本关候选清单移除；当前点 / 其它点已经填写的文字不动。 */
export function removeSummonMethodOption(doc, raw) {
  const text = cleanSummonMethodOption(raw);
  if (!text) return { ok: false, removed: false, reason: '候选为空' };
  const options = ensureSummonMethodOptions(doc);
  const next = options.filter((item) => item !== text);
  if (next.length === options.length) return { ok: true, removed: false, options };
  doc.summonMethodOptions = next;
  return { ok: true, removed: true, options: next };
}

export function isMonsterTier(tier) {
  return typeof tier === 'string' && MONSTER_TIERS.includes(tier);
}

/** 触发召唤点：放在“敌人投放点”这一入口里，用 tier=trigger_summon 区分。 */
export function isTriggerSummon(marker) {
  return Boolean(marker && marker.kind === 'encounter' && marker.tier === TRIGGER_SUMMON_TIER);
}

/** 真正的怪物投放点（六档之一；陷阱怪也必须有 tier、同样算怪物）；触发召唤点不算。 */
export function isMonsterMarker(marker) {
  // 只有 tier=trigger_summon 是触发召唤点；其余 encounter（含陷阱怪）都是六档投放点。
  return Boolean(marker && marker.kind === 'encounter' && marker.tier !== TRIGGER_SUMMON_TIER);
}

export function bodySizeOf(marker) {
  const raw = marker && typeof marker.bodySize === 'string' ? marker.bodySize : '';
  return BODY_SIZE_BY_ID[raw] || BODY_SIZE_BY_ID[DEFAULT_BODY_SIZE];
}

export function bodySizeNameOf(id) {
  return (BODY_SIZE_BY_ID[id] || BODY_SIZE_BY_ID[DEFAULT_BODY_SIZE]).name;
}

/** 体型缩放倍数：相对六种统一 1.8 米的标准模型。 */
export function bodyScaleOf(marker) {
  return bodySizeOf(marker).heightM / BASE_MODEL_HEIGHT_M;
}

/** 占位框（宽、深、高；米），按档位外形近似宽深比 × 体型全高。 */
export function monsterFootprintOf(marker) {
  const heightM = bodySizeOf(marker).heightM;
  const aspect = MONSTER_FOOTPRINT_ASPECT[marker && marker.tier] || 0.75;
  const round3 = (value) => Math.round(value * 1000) / 1000;
  const wide = round3(Math.max(0.2, heightM * aspect));
  return [wide, wide, heightM];
}

export function activePassiveLabel(value) {
  return ACTIVE_PASSIVE_LABELS[value] || '';
}

// ---------------------------------------------------------------------------
// 怪物设计清单（level.json.monsterDesigns[]）：完整设计记录（名字唯一），六档投放点按 ref 关联。
// 设计记录含 tier / attackType / activePassive / bodySize / moveMode / duties / abilityLockNote 等；
// 投放点的只读字段由 upsertMonsterDesign 同步，duties / abilityLockNote 允许投放点逐点覆盖。
// ---------------------------------------------------------------------------

export function monsterDesignsOf(doc) {
  return Array.isArray(doc && doc.monsterDesigns) ? doc.monsterDesigns.filter((row) => row && typeof row === 'object') : [];
}

export function findMonsterDesign(doc, ref) {
  const name = String(ref == null ? '' : ref).trim();
  if (!name) return null;
  return monsterDesignsOf(doc).find((row) => String(row.name || '').trim() === name) || null;
}

/** 设计清单里的默认主动/被动；找不到 / 坏值返回空串（不猜一个方向）。 */
export function defaultActivePassiveOf(doc, ref) {
  const row = findMonsterDesign(doc, ref);
  const value = row && typeof row.activePassive === 'string' ? row.activePassive : '';
  return ACTIVE_PASSIVE_LABELS[value] ? value : '';
}

/** 投放点实际显示的主动/被动：先看本处手动值，再退到同名怪物设计默认值。 */
export function activePassiveOf(marker, doc) {
  const own = marker && typeof marker.activePassive === 'string' ? marker.activePassive : '';
  if (ACTIVE_PASSIVE_LABELS[own]) return own;
  return defaultActivePassiveOf(doc, marker && marker.ref);
}

// ---------------------------------------------------------------------------
// 设计记录 CRUD / 关联 / 迁移
// ---------------------------------------------------------------------------

const DESIGN_TEXT_FIELDS = ['trait', 'note', 'image', 'modelRef', 'animRef'];

function cleanNameOf(value) {
  return String(value == null ? '' : value).trim();
}

function monsterMarkersOf(doc) {
  const list = doc && doc.birdseye && doc.birdseye.markers;
  return Array.isArray(list)
    ? list.filter((marker) => marker && typeof marker === 'object' && isMonsterMarker(marker))
    : [];
}

function validDutiesOf(value) {
  if (!Array.isArray(value)) return null;
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' || !DUTY_VALUES.includes(item) || out.includes(item)) return null;
    out.push(item);
  }
  return out;
}

/** 把设计记录的只读字段写到一个投放点上（duties / abilityLockNote 保持投放点自己的值）。 */
function syncMarkerToDesign(marker, design) {
  marker.tier = design.tier;
  marker.attackType = design.attackType;
  if (design.activePassive && ACTIVE_PASSIVE_LABELS[design.activePassive]) {
    marker.activePassive = design.activePassive;
  } else {
    delete marker.activePassive;
  }
  marker.bodySize = design.bodySize && BODY_SIZE_BY_ID[design.bodySize] ? design.bodySize : DEFAULT_BODY_SIZE;
}

/** 把设计的只读字段同步到所有引用该名字的六档投放点（duties / abilityLockNote 保持投放点自己的值）。 */
function syncDesignToMarkers(doc, design) {
  const name = cleanNameOf(design.name);
  for (const marker of monsterMarkersOf(doc)) {
    if (cleanNameOf(marker.ref) !== name) continue;
    syncMarkerToDesign(marker, design);
  }
}

/** 设计行校验（upsert / create 共用）：通过返回 { values }，失败返回 { error }。 */
function validateDesignInput(row, existing) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { error: 'BAD_ROW' };
  const name = cleanNameOf(row.name);
  if (!name) return { error: 'NAME_REQUIRED' };
  const has = (key) => Object.prototype.hasOwnProperty.call(row, key);
  if (!isMonsterTier(row.tier)) return { error: 'BAD_TIER' };
  if (!ATTACK_TYPE_VALUES.includes(row.attackType)) return { error: 'BAD_ATTACK_TYPE' };
  const activePassive = row.activePassive == null ? '' : String(row.activePassive);
  if (activePassive && !ACTIVE_PASSIVE_LABELS[activePassive]) return { error: 'BAD_ACTIVE_PASSIVE' };
  const bodySize = row.bodySize == null ? '' : String(row.bodySize);
  if (bodySize && !BODY_SIZE_BY_ID[bodySize]) return { error: 'BAD_BODY_SIZE' };
  const moveMode = row.moveMode == null ? '' : String(row.moveMode);
  if (moveMode && !MOVE_MODE_VALUES.includes(moveMode)) return { error: 'BAD_MOVE_MODE' };
  if (has('duties') && row.duties != null && !Array.isArray(row.duties)) return { error: 'BAD_DUTIES' };
  const nextDuties = has('duties')
    ? (Array.isArray(row.duties) ? validDutiesOf(row.duties) : [])
    : null;
  if (has('duties') && Array.isArray(row.duties) && !nextDuties) return { error: 'BAD_DUTIES' };
  const dutiesForCheck = has('duties') ? nextDuties
    : (Array.isArray(existing && existing.duties) ? existing.duties : []);
  const noteText = has('abilityLockNote')
    ? cleanNameOf(row.abilityLockNote)
    : cleanNameOf(existing && existing.abilityLockNote);
  if (dutiesForCheck.includes(ABILITY_LOCK_DUTY) && !noteText) {
    return { error: 'ABILITY_LOCK_NOTE_REQUIRED' };
  }
  return { name, activePassive, bodySize, moveMode, nextDuties };
}

/** 把通过校验的 row 写进设计对象（不删未传的可选字段；空值删键）。 */
function applyDesignInput(design, row, values) {
  const has = (key) => Object.prototype.hasOwnProperty.call(row, key);
  design.tier = row.tier;
  design.attackType = row.attackType;
  const setText = (key, value) => {
    const text = value == null ? '' : String(value).trim();
    if (text) design[key] = text; else delete design[key];
  };
  if (has('activePassive')) setText('activePassive', values.activePassive);
  if (has('bodySize')) setText('bodySize', values.bodySize);
  if (has('moveMode')) setText('moveMode', values.moveMode);
  if (has('duties')) {
    if (values.nextDuties && values.nextDuties.length) design.duties = values.nextDuties;
    else delete design.duties;
  }
  if (has('abilityLockNote')) setText('abilityLockNote', row.abilityLockNote);
  for (const key of DESIGN_TEXT_FIELDS) {
    if (has(key)) setText(key, row[key]);
  }
}

/**
 * 新增或更新一条怪物设计。row = { name, tier, attackType, activePassive?, bodySize?,
 *   trait?, note?, moveMode?, duties?, abilityLockNote?, image?, modelRef?, animRef? }。
 * 校验失败返回 { ok:false, error }（error === 'DUP' 表示已有重名设计）；
 * 写入后同步所有 ref 等于该 name 的六档投放点的只读字段（tier / attackType / activePassive / bodySize）；
 * 投放点的 duties / abilityLockNote 不被覆盖。整次调用同步完成，落在同一步撤销里。
 */
export function upsertMonsterDesign(doc, row = {}) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, error: 'NO_DOC' };
  if (doc.monsterDesigns != null && !Array.isArray(doc.monsterDesigns)) {
    return { ok: false, error: 'BAD_DESIGNS' };
  }
  const name = cleanNameOf(row && row.name);
  const matches = name && Array.isArray(doc.monsterDesigns)
    ? doc.monsterDesigns.filter((item) => item && cleanNameOf(item.name) === name) : [];
  if (matches.length > 1) return { ok: false, error: 'DUP' };
  const existing = matches[0] || null;
  const values = validateDesignInput(row, existing);
  if (values.error) return { ok: false, error: values.error };
  if (!Array.isArray(doc.monsterDesigns)) doc.monsterDesigns = [];
  let design = existing;
  if (!design) {
    design = { name: values.name };
    doc.monsterDesigns.push(design);
  } else {
    design.name = values.name;
  }
  applyDesignInput(design, row, values);
  syncDesignToMarkers(doc, design);
  return { ok: true, design };
}

/**
 * 新建一条怪物设计（重名拦保存）：校验规则与 upsertMonsterDesign 共用同一套。
 * 名字（trim 后）已存在 → { ok:false, error:'DUP' }，不覆盖、不改任何数据。
 * 成功时写入并同步所有 ref 等于该名字的六档投放点（新名字通常没有投放点）。
 */
export function createMonsterDesign(doc, row = {}) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, error: 'NO_DOC' };
  if (doc.monsterDesigns != null && !Array.isArray(doc.monsterDesigns)) {
    return { ok: false, error: 'BAD_DESIGNS' };
  }
  const values = validateDesignInput(row, null);
  if (values.error) return { ok: false, error: values.error };
  if (findMonsterDesign(doc, values.name)) return { ok: false, error: 'DUP' };
  if (!Array.isArray(doc.monsterDesigns)) doc.monsterDesigns = [];
  const design = { name: values.name };
  applyDesignInput(design, row, values);
  doc.monsterDesigns.push(design);
  syncDesignToMarkers(doc, design);
  return { ok: true, design };
}

/** 删除一条设计记录：只删设计，不改投放点（由界面决定怎么提示）。 */
export function deleteMonsterDesign(doc, name) {
  const target = cleanNameOf(name);
  const design = findMonsterDesign(doc, target);
  if (!design) return { ok: false, affected: [] };
  const affected = monsterMarkersOf(doc)
    .filter((marker) => cleanNameOf(marker.ref) === target)
    .map((marker) => marker.id);
  const list = doc && Array.isArray(doc.monsterDesigns) ? doc.monsterDesigns : [];
  const index = list.indexOf(design);
  if (index >= 0) list.splice(index, 1);
  return { ok: true, affected };
}

/** 改名：新名字为空或与别的设计重名时拒绝；连带把所有引用它的六档投放点的 ref 改成新名字。 */
export function renameMonsterDesign(doc, oldName, newName) {
  const from = cleanNameOf(oldName);
  const to = cleanNameOf(newName);
  if (!from) return { ok: false, synced: [], error: 'NAME_REQUIRED' };
  const design = findMonsterDesign(doc, from);
  if (!design) return { ok: false, synced: [], error: 'NOT_FOUND' };
  if (!to) return { ok: false, synced: [], error: 'NAME_REQUIRED' };
  const clash = findMonsterDesign(doc, to);
  if (clash && clash !== design) return { ok: false, synced: [], error: 'DUP' };
  design.name = to;
  const synced = [];
  for (const marker of monsterMarkersOf(doc)) {
    if (cleanNameOf(marker.ref) !== from) continue;
    marker.ref = to;
    synced.push(marker.id);
  }
  return { ok: true, synced };
}

/** 复制一行设计记录：新名字「<name> 副本」「<name> 副本 2」……保证唯一。 */
export function duplicateMonsterDesign(doc, name) {
  const source = findMonsterDesign(doc, cleanNameOf(name));
  if (!source) return { ok: false, error: 'NOT_FOUND' };
  if (doc.monsterDesigns != null && !Array.isArray(doc.monsterDesigns)) {
    return { ok: false, error: 'BAD_DESIGNS' };
  }
  if (!Array.isArray(doc.monsterDesigns)) doc.monsterDesigns = [];
  const base = `${cleanNameOf(source.name)} 副本`;
  let next = base;
  let n = 2;
  while (findMonsterDesign(doc, next)) {
    next = `${base} ${n}`;
    n += 1;
  }
  const copy = JSON.parse(JSON.stringify(source));
  copy.name = next;
  const index = doc.monsterDesigns.indexOf(source);
  if (index >= 0) doc.monsterDesigns.splice(index + 1, 0, copy);
  else doc.monsterDesigns.push(copy);
  return { ok: true, design: copy };
}

/**
 * 投放点实际生效的字段：只读字段取设计值（再否则缺省），duties / abilityLockNote 允许投放点逐点覆盖。
 * 缺省：bodySize → t1，moveMode → ground，其余空。
 */
export function designFieldsOf(doc, marker) {
  const design = findMonsterDesign(doc, marker && marker.ref);
  const ownDuties = validDutiesOf(marker && marker.duties) || [];
  const designDuties = validDutiesOf(design && design.duties) || [];
  const ownNote = cleanNameOf(marker && marker.abilityLockNote);
  const designNote = cleanNameOf(design && design.abilityLockNote);
  return {
    tier: design && isMonsterTier(design.tier) ? design.tier : '',
    attackType: design && ATTACK_TYPE_VALUES.includes(design.attackType) ? design.attackType : '',
    activePassive: design && ACTIVE_PASSIVE_LABELS[design.activePassive] ? design.activePassive : '',
    bodySize: design && BODY_SIZE_BY_ID[design.bodySize] ? design.bodySize : DEFAULT_BODY_SIZE,
    moveMode: design && MOVE_MODE_VALUES.includes(design.moveMode) ? design.moveMode : DEFAULT_MOVE_MODE,
    duties: ownDuties.length ? ownDuties : designDuties.slice(),
    abilityLockNote: ownNote || designNote,
  };
}

/**
 * 把六档投放点关联到一条怪物设计：ref 写成设计名（trim 后），并同步只读字段
 * tier / attackType / activePassive（设计为空则删键）/ bodySize（设计为空写 t1）；
 * duties / abilityLockNote 保持投放点自己的值。整次调用同步完成（同一步撤销）。
 * 失败：找不到标记 NOT_FOUND；不是六档投放点（含触发召唤点）NOT_MONSTER；设计不存在 NO_DESIGN。
 */
export function linkMarkerToDesign(doc, markerId, name) {
  const list = doc && doc.birdseye && Array.isArray(doc.birdseye.markers) ? doc.birdseye.markers : [];
  const marker = list.find((item) => item && item.id === markerId) || null;
  if (!marker) return { ok: false, error: 'NOT_FOUND' };
  if (!isMonsterMarker(marker)) return { ok: false, error: 'NOT_MONSTER' };
  const design = findMonsterDesign(doc, name);
  if (!design) return { ok: false, error: 'NO_DESIGN' };
  marker.ref = cleanNameOf(design.name);
  syncMarkerToDesign(marker, design);
  return { ok: true, marker };
}

/** 投放点是否已关联设计：六档投放点（非触发召唤点）且 ref 命中设计清单。 */
export function isLinkedMarker(doc, marker) {
  if (!marker || typeof marker !== 'object' || marker.kind !== 'encounter') return false;
  if (isTriggerSummon(marker)) return false;
  return Boolean(findMonsterDesign(doc, marker.ref));
}

/** 未关联的六档投放点：kind=encounter、非触发召唤点、ref 不在设计清单里。 */
export function unlinkedMarkers(doc) {
  const list = doc && doc.birdseye && doc.birdseye.markers;
  if (!Array.isArray(list)) return [];
  return list.filter((marker) => marker && typeof marker === 'object'
    && marker.kind === 'encounter' && !isTriggerSummon(marker)
    && !findMonsterDesign(doc, marker.ref));
}

/**
 * 整点删除所有未关联的六档投放点（位置、朝向、编组、路线一起删），并清掉变空的怪物组。
 * 返回 { removed: [{ id, ref, areaId, pos }] }。
 */
export function clearUnlinkedMarkers(doc) {
  const targets = unlinkedMarkers(doc);
  if (!targets.length) return { removed: [] };
  const removed = targets.map((marker) => ({
    id: marker.id,
    ref: typeof marker.ref === 'string' ? marker.ref : '',
    areaId: typeof marker.areaId === 'string' ? marker.areaId : '',
    pos: Array.isArray(marker.pos) ? marker.pos.slice() : [],
  }));
  const drop = new Set(targets);
  const list = doc.birdseye.markers;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (drop.has(list[i])) list.splice(i, 1);
  }
  pruneEmptyMonsterGroups(doc);
  return { removed };
}

/**
 * 载入迁移（不做任何标记）：
 * - 投放点旧单值 dutyType → duties:[值] 并删掉 dutyType；
 * - 设计记录缺 attackType → 补 'melee'。
 * 返回是否改动。
 */
export function migrateMonsterDesignFields(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  let changed = false;
  const markers = doc.birdseye && Array.isArray(doc.birdseye.markers) ? doc.birdseye.markers : [];
  for (const marker of markers) {
    if (!marker || typeof marker !== 'object' || !Object.prototype.hasOwnProperty.call(marker, 'dutyType')) continue;
    const legacy = typeof marker.dutyType === 'string' ? marker.dutyType.trim() : '';
    if (legacy && DUTY_VALUES.includes(legacy) && !Array.isArray(marker.duties)) marker.duties = [legacy];
    delete marker.dutyType;
    changed = true;
  }
  const designs = Array.isArray(doc.monsterDesigns) ? doc.monsterDesigns : [];
  for (const design of designs) {
    if (!design || typeof design !== 'object' || Array.isArray(design)) continue;
    if (typeof design.attackType !== 'string' || !design.attackType.trim()) {
      design.attackType = 'melee';
      changed = true;
    }
  }
  return changed;
}

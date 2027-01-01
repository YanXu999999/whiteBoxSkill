// 原型工坊 · 关卡侧数据：本关需要哪些角色能力 / 基础机关 / 玩法机关，
// 以及工作台里的整组 / 单部件摆放。它挂在 level.json 的可选 prototypes 顶层，
// 不改 birdseye.markers、不新增/恢复已停用的 marker.kind。
export const PROTO_KINDS = Object.freeze([
  { value: 'ability', label: '角色能力', group: null },
  { value: 'basic', label: '基础机关', group: 'mechanisms' },
  { value: 'gameplay', label: '玩法机关', group: 'mechanisms' },
]);
export const PROTO_STATUS_LABELS = Object.freeze({
  draft: '方案中', in_progress: '进行中', candidate: '待你验收',
  approved: '已入册·可复用', rework: '退回修改', preserved: '本工程改版留档',
});

/** 机关线（2026-12-20 定稿）：基础机关 / 玩法机关；角色能力不在这条线里。 */
export const MECHANISM_KINDS = Object.freeze(['basic', 'gameplay']);
export const MECHANISM_DESIGN_TEXT_FIELDS = Object.freeze([
  'areaId', 'purpose', 'discover', 'trigger', 'feedback', 'failure', 'acceptance',
]);

export function isMechanismKind(kind) {
  return MECHANISM_KINDS.includes(String(kind || ''));
}
export function emptyMechanismDesign() {
  return { areaId: '', purpose: '', discover: '', trigger: '', feedback: '', failure: '', depends: [], acceptance: '' };
}
/** 机关设计卡 7 项必填里缺了哪些（字段名数组）。角色能力需求不吃这一套。 */
export function mechanismDesignProblems(need) {
  if (!need || !isMechanismKind(need.kind)) return [];
  const d = need.design && typeof need.design === 'object' && !Array.isArray(need.design) ? need.design : {};
  const missing = [];
  for (const key of MECHANISM_DESIGN_TEXT_FIELDS) if (!String(d[key] || '').trim()) missing.push(key);
  if (!Array.isArray(d.depends)) missing.push('depends');
  return missing;
}
/** 原型副本（`copy.local` 或母版条目本身）的可调参数表。 */
export function mechanismParamSpecs(copy) {
  const local = copy && (copy.local || copy);
  const list = local && Array.isArray(local.paramSpecs) ? local.paramSpecs : [];
  return list.filter((x) => x && typeof x === 'object' && x.key);
}
/** 原型副本的可选初始状态（[{value,label}]）。 */
export function mechanismStates(copy) {
  const local = copy && (copy.local || copy);
  const list = local && Array.isArray(local.states) ? local.states : [];
  return list.map((x) => (typeof x === 'string' ? { value: x, label: x } : x))
    .filter((x) => x && String(x.value || '').trim());
}
export function defaultMechanismParams(copy) {
  const out = {};
  for (const spec of mechanismParamSpecs(copy)) {
    if (spec.default !== undefined && spec.default !== '' && spec.default !== null) out[spec.key] = spec.default;
  }
  return out;
}
export function defaultInitialState(copy) {
  const local = copy && (copy.local || copy);
  const states = mechanismStates(copy);
  const def = local && local.defaultState !== undefined ? String(local.defaultState) : '';
  if (def && states.some((s) => String(s.value) === def)) return def;
  return states.length ? String(states[0].value) : '';
}
/** 一处落点的初始状态 / 参数是否合该原型的约定；返回问题文字数组。 */
export function mechanismPlacementProblems(placement, copy) {
  const out = [];
  if (!placement || !copy) return out;
  const states = mechanismStates(copy);
  const initial = String(placement.initialState || '');
  if (states.length && !states.some((s) => String(s.value) === initial)) {
    out.push(initial ? `初始状态不在原型列出的状态里：${initial}` : '这一处还没选初始状态');
  }
  const specs = mechanismParamSpecs(copy);
  const params = placement.params && typeof placement.params === 'object' && !Array.isArray(placement.params) ? placement.params : {};
  for (const key of Object.keys(params)) {
    if (!specs.some((s) => s.key === key)) out.push(`原型没有可调参数：${key}`);
  }
  for (const spec of specs) {
    if (!Object.prototype.hasOwnProperty.call(params, spec.key)) continue;
    const v = Number(params[spec.key]);
    if (!Number.isFinite(v)) { out.push(`参数 ${spec.key} 要是数字`); continue; }
    if (spec.min !== undefined && spec.min !== '' && spec.min !== null && v < Number(spec.min)) out.push(`参数 ${spec.key} 小于下限 ${spec.min}`);
    if (spec.max !== undefined && spec.max !== '' && spec.max !== null && v > Number(spec.max)) out.push(`参数 ${spec.key} 大于上限 ${spec.max}`);
  }
  return out;
}
/** 落点状态：已落位 → 已进关卡 → 你实测通过（report 来自 <编号>_机关核对报告.json）。 */
export function mechanismStatusOf(placement, report) {
  if (placement && placement.tested) return { key: 'tested', label: '你实测通过' };
  const rows = report && Array.isArray(report.placements) ? report.placements : [];
  const row = rows.find((r) => r && String(r.id) === String(placement && placement.id));
  if (row && row.ok === true) return { key: 'inLevel', label: '已进关卡' };
  return { key: 'placed', label: '已落位' };
}
export function mechanismSummary(doc, report) {
  const ps = protoBlock(doc).placements.filter((p) => p && isMechanismKind((protoBlock(doc).needs.find((n) => n.id === p.needId) || {}).kind));
  const out = { total: ps.length, tested: 0, inLevel: 0, placed: 0 };
  for (const p of ps) {
    const st = mechanismStatusOf(p, report).key;
    if (st === 'tested') out.tested += 1;
    else if (st === 'inLevel') out.inLevel += 1;
    else out.placed += 1;
  }
  return out;
}

export function protoKindLabel(kind) {
  return (PROTO_KINDS.find((k) => k.value === kind) || {}).label || String(kind || '未分类');
}
export function protoBlock(doc) {
  const b = doc && doc.prototypes;
  return {
    needs: Array.isArray(b && b.needs) ? b.needs.filter((x) => x && typeof x === 'object') : [],
    placements: Array.isArray(b && b.placements) ? b.placements.filter((x) => x && typeof x === 'object') : [],
  };
}
function blockForWrite(doc) {
  if (!doc.prototypes || typeof doc.prototypes !== 'object' || Array.isArray(doc.prototypes)) doc.prototypes = {};
  if (!Array.isArray(doc.prototypes.needs)) doc.prototypes.needs = [];
  if (!Array.isArray(doc.prototypes.placements)) doc.prototypes.placements = [];
  return doc.prototypes;
}
function nextId(list, prefix, width = 2) {
  let n = 1; const used = new Set((list || []).map((x) => String(x && x.id || '')));
  while (used.has(prefix + String(n).padStart(width, '0'))) n += 1;
  return prefix + String(n).padStart(width, '0');
}
export function addProtoNeed(doc, input) {
  const kind = String(input && input.kind || '');
  if (!PROTO_KINDS.some((k) => k.value === kind)) return { ok: false, reason: '只能登记角色能力 / 基础机关 / 玩法机关' };
  const b = blockForWrite(doc);
  const name = String(input && input.name || '').trim();
  if (!name) return { ok: false, reason: '先写这项原型的名称' };
  const need = {
    id: nextId(b.needs, 'PN'), kind, name,
    copyId: String(input && input.copyId || ''),
    note: String(input && input.note || '').trim(),
  };
  if (isMechanismKind(kind)) need.design = emptyMechanismDesign();
  b.needs.push(need);
  return { ok: true, need };
}
export function updateProtoNeed(doc, id, patch) {
  const b = blockForWrite(doc);
  const need = b.needs.find((n) => n && n.id === id);
  if (!need) return { ok: false, reason: '找不到这条原型需求' };
  if (patch.kind !== undefined) {
    if (!PROTO_KINDS.some((k) => k.value === patch.kind)) return { ok: false, reason: '类别不对' };
    need.kind = patch.kind;
  }
  if (patch.name !== undefined) {
    const name = String(patch.name || '').trim();
    if (!name) return { ok: false, reason: '名称不能为空' };
    need.name = name;
  }
  if (patch.copyId !== undefined) need.copyId = String(patch.copyId || '');
  if (patch.note !== undefined) need.note = String(patch.note || '').trim();
  if (isMechanismKind(need.kind) && patch.design !== undefined) {
    const prev = need.design && typeof need.design === 'object' && !Array.isArray(need.design) ? need.design : {};
    const next = patch.design && typeof patch.design === 'object' && !Array.isArray(patch.design) ? patch.design : {};
    need.design = { ...emptyMechanismDesign(), ...prev, ...next };
  }
  if (isMechanismKind(need.kind) && patch.designApprovedAt !== undefined) {
    need.designApprovedAt = String(patch.designApprovedAt || '');
  }
  return { ok: true, need };
}
export function removeProtoNeed(doc, id) {
  const b = blockForWrite(doc);
  const i = b.needs.findIndex((n) => n && n.id === id);
  if (i < 0) return { ok: false, reason: '找不到这条原型需求' };
  b.needs.splice(i, 1);
  for (const p of b.placements) if (p && p.needId === id) p.needId = '';
  return { ok: true };
}
/**
 * 2026-12-29 用户定：「加入本关…」时自动登记原型需求，不用先手动建卡。
 * 只决定要沿用/绑定/新建哪张机关设计卡，不改数据；真正写入用 addProtoNeed / updateProtoNeed。
 * ① 本关已有绑着同一原型（按副本来源 id）的原型需求 → 沿用；
 * ② 有手动登记、还没绑副本的同类需求 → 绑到它上面（多于一张时返回 choose 让用户选）；
 * ③ 都没有 → 新建一张（名称默认取原型名、类别跟原型一致、副本绑好）。
 * 新建的只是登记占位：7 项设计内容保持空白「待补」，不代替用户拍板。
 */
export function joinProtoNeedPlan(doc, input) {
  const kind = String(input && input.kind || '');
  if (!isMechanismKind(kind)) return { ok: false, reason: '只有基础机关 / 玩法机关能加入本关机关清单' };
  const name = String(input && input.name || '').trim();
  const copyId = String(input && input.copyId || '');
  const sourceId = String(input && input.sourceId || '');
  if (!copyId) return { ok: false, reason: '先领到本工程副本' };
  if (!sourceId) return { ok: false, reason: '找不到这个原型的来源，没法登记原型需求' };
  const copies = Array.isArray(input && input.copies) ? input.copies : [];
  const cards = protoBlock(doc).needs.filter((n) => n && n.kind === kind);
  const sourceOf = (id) => {
    const c = copies.find((x) => x && x.id === id);
    return String(c && c.source && c.source.id || '');
  };
  const already = cards.find((n) => n.copyId && sourceOf(n.copyId) === sourceId);
  if (already) return { ok: true, action: 'reuse', needId: already.id, kind, name };
  const unbound = cards.filter((n) => !n.copyId);
  if (unbound.length > 1) {
    return { ok: true, action: 'choose', needId: '', kind, name,
      choices: unbound.map((n) => ({ id: n.id, name: n.name || '' })) };
  }
  if (unbound.length === 1) return { ok: true, action: 'bind', needId: unbound[0].id, kind, name };
  return { ok: true, action: 'create', needId: '', kind, name: name || '未命名原型' };
}
export function addProtoPlacement(doc, input) {
  const copyId = String(input && input.copyId || '');
  if (!copyId) return { ok: false, reason: '先选一个本工程原型副本' };
  const b = blockForWrite(doc);
  const pos = Array.isArray(input.pos) ? input.pos.map(Number) : [0, 0, 0];
  if (pos.length !== 3 || pos.some((v) => !Number.isFinite(v))) return { ok: false, reason: '摆放位置要三个数' };
  const yaw = Number(input.yaw || 0);
  if (!Number.isFinite(yaw)) return { ok: false, reason: '朝向要是数字' };
  const need = b.needs.find((n) => n && n.id === String(input.needId || ''));
  const copy = input.copy || null;
  const initialState = String(input.initialState || '');
  const params = input.params && typeof input.params === 'object' && !Array.isArray(input.params)
    ? { ...(copy && isMechanismKind(need && need.kind) ? defaultMechanismParams(copy) : {}), ...input.params }
    : (copy && isMechanismKind(need && need.kind) ? defaultMechanismParams(copy) : {});
  if (copy && isMechanismKind(need && need.kind)) {
    const states = mechanismStates(copy);
    if (states.length && !initialState) return { ok: false, reason: '先给这一处选初始状态' };
    if (initialState && states.length && !states.some((s) => String(s.value) === initialState)) {
      return { ok: false, reason: '初始状态不在原型列出的状态里' };
    }
  }
  const placement = {
    id: nextId(b.placements, 'PP', 2), copyId, needId: String(input.needId || ''),
    partId: String(input.partId || ''), pos, yaw, note: String(input.note || '').trim(),
  };
  if (need && isMechanismKind(need.kind)) {
    placement.initialState = initialState;
    placement.params = params;
    placement.controls = Array.isArray(input.controls) ? [...new Set(input.controls.map(String).filter(Boolean))] : [];
    placement.tested = false;
  }
  b.placements.push(placement);
  return { ok: true, placement };
}
export function updateProtoPlacement(doc, id, patch) {
  const p = blockForWrite(doc).placements.find((x) => x && x.id === id);
  if (!p) return { ok: false, reason: '找不到这条原型摆放' };
  if (patch.pos !== undefined) {
    const pos = Array.isArray(patch.pos) ? patch.pos.map(Number) : [];
    if (pos.length !== 3 || pos.some((v) => !Number.isFinite(v))) return { ok: false, reason: '摆放位置要三个数' };
    p.pos = pos;
  }
  if (patch.yaw !== undefined) {
    const yaw = Number(patch.yaw);
    if (!Number.isFinite(yaw)) return { ok: false, reason: '朝向要是数字' };
    p.yaw = yaw;
  }
  for (const key of ['copyId', 'needId', 'partId', 'note']) if (patch[key] !== undefined) p[key] = String(patch[key] || '').trim();
  if (patch.initialState !== undefined) p.initialState = String(patch.initialState || '');
  if (patch.params !== undefined) {
    if (!patch.params || typeof patch.params !== 'object' || Array.isArray(patch.params)) return { ok: false, reason: '这一处的参数应是参数名到数值的表' };
    p.params = { ...patch.params };
  }
  if (patch.controls !== undefined) {
    if (!Array.isArray(patch.controls)) return { ok: false, reason: '控制关系应是落点编号的列表' };
    p.controls = [...new Set(patch.controls.map(String).filter((id) => id && id !== p.id))];
  }
  if (patch.tested !== undefined) {
    p.tested = Boolean(patch.tested);
    p.testedAt = p.tested ? String(patch.testedAt || new Date().toISOString()) : '';
  }
  if (patch.testNote !== undefined) p.testNote = String(patch.testNote || '').trim();
  return { ok: true, placement: p };
}
export function removeProtoPlacement(doc, id) {
  const b = blockForWrite(doc);
  const i = b.placements.findIndex((p) => p && p.id === id);
  if (i < 0) return { ok: false, reason: '找不到这条原型摆放' };
  b.placements.splice(i, 1);
  return { ok: true };
}

/** 一条需求对应当前工程副本后的可用状态（工作台列里的中文）。 */
export function needStatusOf(need, copies) {
  if (!need.copyId) return { label: '未选原型', tone: 'wait', copy: null, available: false };
  const copy = (copies || []).find((c) => c && c.id === need.copyId) || null;
  if (!copy) return { label: '副本已不在本工程', tone: 'bad', copy: null, available: false };
  if (copy.modified) return { label: '本工程已改·待试跑', tone: 'warn', copy, available: true };
  if (copy.preserved) return { label: '本工程改版留档', tone: 'wait', copy, available: true };
  return { label: '已入册·可复用', tone: 'ok', copy, available: true };
}

/** 开发项检查两个子页要列的行：按类别取需求，并带上副本和摆放数。 */
export function buildProtoCheckRows(doc, kind) {
  const b = protoBlock(doc);
  return b.needs.filter((n) => n.kind === kind).map((n) => ({
    ...n,
    placements: b.placements.filter((p) => p.needId === n.id),
  }));
}

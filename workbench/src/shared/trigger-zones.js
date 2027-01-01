// 触发事件（顶层 triggerZones[]）：一个体积 + 条件表 + 目标表。
// 纯函数、不碰 DOM，可直接被 node --test 调用。口径（逐字对齐任务书 §6 / §12）：
// - 缺省 = 空数组（老关卡照常打开）；不往别人的数据里写默认值；
// - box 用米：center [x,y,z] + size [w,d,h]（尺寸每项 > 0）；新建默认 6 × 6 × 3（§12-A6）；
// - conditions[].kind 只认 key；targets[].type 四值 zone / show / audio / summon
//   （show / audio 预留：校验允许、引擎侧跳过；summon 指向触发召唤点）；
// - targets[].order 是同一触发区内的执行顺序：整数、从 0 起、唯一、递增 ——
//   本层的任何增删改都保持这条不变式（改顺序 = 移到该位置再整体重编号）；
// - 字段名不用 trigger（marker.trigger 是陷阱距离，同名不同义）。
import { isTriggerSummon } from './monster-rules.js';

export const DEFAULT_ZONE_SIZE = [6, 6, 3];
export const TRIGGER_CONDITION_KINDS = ['key'];
export const TRIGGER_TARGET_TYPES = ['zone', 'show', 'audio', 'summon'];

// 2026-12-23：触发事件（原触发区）名称选填；留空时画面上只显示「触发事件」。
const ZONE_FIELDS = new Set(['name', 'areaId', 'note']);

/** 三元组输入：数组或文本「x,y,z」/「x×y×z」都收；不是 3 个有限数就返回 null。 */
function finiteTriple(value) {
  const parts = Array.isArray(value)
    ? value.map(Number)
    : String(value == null ? '' : value).replace(/[×xX]/g, ',')
      .split(/[,，\s]+/).filter((part) => part !== '').map(Number);
  if (parts.length !== 3 || !parts.every((n) => Number.isFinite(n))) return null;
  return parts;
}

function positiveTriple(value) {
  const nums = finiteTriple(value);
  return nums && nums.every((n) => n > 0) ? nums : null;
}

/** 顶层集合：不存在或不是数组时一律当空（不改 doc）。 */
export function triggerZonesOf(doc) {
  return doc && Array.isArray(doc.triggerZones) ? doc.triggerZones : [];
}

/** 按 id 找触发区；找不到返回 null。 */
export function findTriggerZone(doc, id) {
  if (!id) return null;
  return triggerZonesOf(doc).find((item) => item && item.id === id) || null;
}

/** 'T' + 最小空号（从 101 起，跳过已用的 T<数字>），与示例 T101 同口径。 */
export function nextTriggerZoneId(doc) {
  const used = new Set();
  for (const item of triggerZonesOf(doc)) {
    const hit = /^T(\d+)$/.exec(String((item && item.id) || ''));
    if (hit) used.add(Number(hit[1]));
  }
  let n = 101;
  while (used.has(n)) n += 1;
  return `T${n}`;
}

/** 触发区的盒（米）：坏值按 0 尺寸返回，画图时自己跳过。 */
export function zoneBoxOf(zone) {
  const box = zone && zone.box && typeof zone.box === 'object' ? zone.box : {};
  return {
    center: finiteTriple(box.center) || [0, 0, 0],
    size: positiveTriple(box.size) || [0, 0, 0],
  };
}

/** 归一成 order 0..n-1 的唯一序列（删 / 排序之后调用）。 */
function renumberTargets(zone) {
  if (!Array.isArray(zone.targets)) zone.targets = [];
  zone.targets.forEach((target, index) => {
    if (target && typeof target === 'object') target.order = index;
  });
}

/**
 * 新建触发区：点一下在落点放一个默认体积（6 × 6 × 3 米，中心在落点）。
 * 目标表默认是空的 —— 断链是真实状态，交给校验器报 LOGIC_ZONE_NO_TARGET，
 * 不偷偷挑一个目标（挑错了比空着更难发现）。opts = { x, y, z, areaId, id }。
 */
export function createTriggerZoneAt(doc, opts = {}) {
  if (!doc || typeof doc !== 'object') return { ok: false, reason: '没有关卡数据' };
  if (doc.triggerZones != null && !Array.isArray(doc.triggerZones)) {
    return { ok: false, reason: 'triggerZones 不是数组，先修数据' };
  }
  const x = Number(opts.x);
  const y = Number(opts.y);
  const z = Number(opts.z);
  if (![x, y, z].every((v) => Number.isFinite(v))) return { ok: false, reason: '落点坐标无效' };
  const id = typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : nextTriggerZoneId(doc);
  if (findTriggerZone(doc, id)) return { ok: false, reason: '触发区 ' + id + ' 已存在' };
  const zone = {
    id,
    areaId: typeof opts.areaId === 'string' ? opts.areaId : '',
    box: { center: [x, y, z], size: [...DEFAULT_ZONE_SIZE] },
    conditions: [],
    targets: [],
    note: '',
  };
  if (!Array.isArray(doc.triggerZones)) doc.triggerZones = [];
  doc.triggerZones.push(zone);
  return { ok: true, id, zone };
}

/** 整体平移：只动盒中心（size 不变）。delta = [dx, dy, dz]。 */
export function moveTriggerZone(doc, id, delta) {
  const zone = findTriggerZone(doc, id);
  if (!zone) return { ok: false, reason: '找不到这个触发区' };
  const d = Array.isArray(delta) ? delta : [];
  const dx = Number(d[0] == null ? 0 : d[0]);
  const dy = Number(d[1] == null ? 0 : d[1]);
  const dz = Number(d[2] == null ? 0 : d[2]);
  if (![dx, dy, dz].every((v) => Number.isFinite(v))) return { ok: false, reason: '位移无效' };
  const box = zoneBoxOf(zone);
  zone.box = {
    center: [box.center[0] + dx, box.center[1] + dy, box.center[2] + dz],
    size: box.size[0] > 0 && box.size[1] > 0 && box.size[2] > 0 ? box.size : [...DEFAULT_ZONE_SIZE],
  };
  return { ok: true, zone };
}

/** 改字段：key ∈ areaId / note / center / size。空值 = 删掉可选键（center / size 不可删）。 */
export function setTriggerZoneField(doc, id, key, raw) {
  const zone = findTriggerZone(doc, id);
  if (!zone) return { ok: false, reason: '找不到这个触发区' };
  if (key === 'center' || key === 'size') {
    const nums = key === 'size' ? positiveTriple(raw) : finiteTriple(raw);
    if (!nums) {
      return { ok: false, reason: key === 'size' ? '尺寸要三个 > 0 的数（w,d,h 米）' : '中心要三个数（x,y,z 米）' };
    }
    const box = zone.box && typeof zone.box === 'object' ? { ...zone.box } : {};
    box[key] = nums;
    zone.box = box;
    return { ok: true, value: nums };
  }
  if (!ZONE_FIELDS.has(key)) return { ok: false, reason: `不认识的字段：${String(key)}` };
  const blank = raw == null || raw === '';
  if (blank) {
    delete zone[key];
    return { ok: true, value: undefined, removed: true };
  }
  zone[key] = String(raw);
  return { ok: true, value: zone[key] };
}

/** 加一个目标：order 自动接在末尾（0..n-1）。opts = { ref, type }。 */
export function addTarget(doc, id, opts = {}) {
  const zone = findTriggerZone(doc, id);
  if (!zone) return { ok: false, reason: '找不到这个触发区' };
  const ref = typeof opts.ref === 'string' ? opts.ref.trim() : '';
  if (!ref) return { ok: false, reason: '目标要填 ref（标记 / 触发区 id）' };
  const type = String(opts.type == null ? 'zone' : opts.type).trim();
  if (!TRIGGER_TARGET_TYPES.includes(type)) {
    return { ok: false, reason: '目标类型只能是 ' + TRIGGER_TARGET_TYPES.join(' / ') };
  }
  if (!Array.isArray(zone.targets)) zone.targets = [];
  zone.targets.push({ ref, type, order: zone.targets.length });
  renumberTargets(zone);
  return { ok: true, index: zone.targets.length - 1, target: zone.targets[zone.targets.length - 1] };
}

/** 改一个目标字段：key ∈ ref / type / order（改 order = 移到该位置，其余整体重编号）。 */
export function setTargetField(doc, id, index, key, raw) {
  const zone = findTriggerZone(doc, id);
  if (!zone || !Array.isArray(zone.targets)) return { ok: false, reason: '找不到这个触发区' };
  const target = zone.targets[index];
  if (!target || typeof target !== 'object') return { ok: false, reason: '找不到这条目标' };
  if (key === 'type') {
    const type = String(raw == null ? '' : raw).trim();
    if (!TRIGGER_TARGET_TYPES.includes(type)) {
      return { ok: false, reason: '目标类型只能是 ' + TRIGGER_TARGET_TYPES.join(' / ') };
    }
    target.type = type;
    return { ok: true, value: type };
  }
  if (key === 'ref') {
    const ref = String(raw == null ? '' : raw).trim();
    if (!ref) return { ok: false, reason: '目标要填 ref（标记 / 触发区 id）' };
    target.ref = ref;
    return { ok: true, value: ref };
  }
  if (key === 'order') {
    const order = Number(raw);
    if (!Number.isInteger(order) || order < 0 || order >= zone.targets.length) {
      return { ok: false, reason: '顺序要在 0 – ' + (zone.targets.length - 1) + ' 之间（整数）' };
    }
    const [moved] = zone.targets.splice(index, 1);
    zone.targets.splice(order, 0, moved);
    renumberTargets(zone);
    return { ok: true, value: order };
  }
  return { ok: false, reason: `不认识的目标字段：${String(key)}` };
}

/** 把第 index 条目标移到 order 位（setTargetField 的显式别名；口径同 §6.1）。 */
export function setTargetOrder(doc, id, index, order) {
  return setTargetField(doc, id, index, 'order', order);
}

/** 删一条目标，剩下的整体重编号（保持从 0 起连续）。 */
export function removeTarget(doc, id, index) {
  const zone = findTriggerZone(doc, id);
  if (!zone || !Array.isArray(zone.targets)) return { ok: false, reason: '找不到这个触发区' };
  if (index < 0 || index >= zone.targets.length) return { ok: false, reason: '找不到这条目标' };
  const [target] = zone.targets.splice(index, 1);
  renumberTargets(zone);
  return { ok: true, target };
}

/** 加一个条件：opts = { kind, ref }。 */
export function addCondition(doc, id, opts = {}) {
  const zone = findTriggerZone(doc, id);
  if (!zone) return { ok: false, reason: '找不到这个触发区' };
  const kind = String(opts.kind == null ? '' : opts.kind).trim();
  if (!TRIGGER_CONDITION_KINDS.includes(kind)) {
    return { ok: false, reason: '条件类型只能是 ' + TRIGGER_CONDITION_KINDS.join(' / ') };
  }
  const ref = String(opts.ref == null ? '' : opts.ref).trim();
  if (!ref) return { ok: false, reason: '条件要填 ref' };
  const condition = { kind, ref };
  if (!Array.isArray(zone.conditions)) zone.conditions = [];
  zone.conditions.push(condition);
  return { ok: true, index: zone.conditions.length - 1, condition };
}

/** 改一个条件字段：key ∈ kind / ref。 */
export function setConditionField(doc, id, index, key, raw) {
  const zone = findTriggerZone(doc, id);
  if (!zone || !Array.isArray(zone.conditions)) return { ok: false, reason: '找不到这个触发区' };
  const condition = zone.conditions[index];
  if (!condition || typeof condition !== 'object') return { ok: false, reason: '找不到这条条件' };
  if (key === 'kind') {
    const kind = String(raw == null ? '' : raw).trim();
    if (!TRIGGER_CONDITION_KINDS.includes(kind)) {
      return { ok: false, reason: '条件类型只能是 ' + TRIGGER_CONDITION_KINDS.join(' / ') };
    }
    condition.kind = kind;
    return { ok: true, value: kind };
  }
  if (key === 'ref') {
    const ref = String(raw == null ? '' : raw).trim();
    if (!ref) return { ok: false, reason: '条件要填 ref' };
    condition.ref = ref;
    return { ok: true, value: ref };
  }
  return { ok: false, reason: `不认识的条件字段：${String(key)}` };
}

/** 删一条条件。 */
export function removeCondition(doc, id, index) {
  const zone = findTriggerZone(doc, id);
  if (!zone || !Array.isArray(zone.conditions)) return { ok: false, reason: '找不到这个触发区' };
  if (index < 0 || index >= zone.conditions.length) return { ok: false, reason: '找不到这条条件' };
  const [condition] = zone.conditions.splice(index, 1);
  return { ok: true, condition };
}

/** 删触发区（不动别的数据：其它触发区指向它的目标由校验器报 LOGIC_TARGET_UNKNOWN）。 */
export function removeTriggerZone(doc, id) {
  const list = triggerZonesOf(doc);
  const index = list.findIndex((item) => item && item.id === id);
  if (index < 0) return { ok: false, reason: '找不到这个触发区' };
  const [zone] = list.splice(index, 1);
  return { ok: true, zone };
}

/**
 * 目标在 2D / 3D 里的落点（米，[x,y,z]）：zone 取另一个触发区的盒中心，
 * summon 取触发召唤点标记的位置；show / audio 预留不画线 → null。
 * 找不到也返回 null（画图跳过，校验器负责报错）。
 */
export function targetPoint(doc, target) {
  if (!target || typeof target !== 'object') return null;
  const ref = typeof target.ref === 'string' ? target.ref : '';
  if (!ref) return null;
  if (target.type === 'zone') {
    const peer = findTriggerZone(doc, ref);
    if (!peer) return null;
    const box = zoneBoxOf(peer);
    return box.size.every((v) => v > 0) ? box.center.slice() : null;
  }
  if (target.type === 'summon') {
    const markers = (((doc && doc.birdseye) || {}).markers) || [];
    const marker = markers.find((item) => item && item.id === ref) || null;
    if (!isTriggerSummon(marker) || !Array.isArray(marker.pos) || marker.pos.length !== 3) return null;
    return marker.pos.slice(0, 3).map(Number);
  }
  return null;
}

/** 触发区的目标连线（给 2D / 3D 画）：[{ index, ref, type, from:[x,y,z], to:[x,y,z] }]。 */
export function zoneLinks(doc, zone) {
  const box = zoneBoxOf(zone);
  if (!box.size.every((v) => v > 0)) return [];
  const out = [];
  (Array.isArray(zone && zone.targets) ? zone.targets : []).forEach((target, index) => {
    const to = targetPoint(doc, target);
    if (!to) return;
    out.push({ index, ref: String(target.ref || ''), type: String(target.type || ''), from: box.center.slice(), to });
  });
  return out;
}

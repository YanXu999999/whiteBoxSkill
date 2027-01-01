// 遭遇对象（顶层 encounters[]）：一场遭遇的触发盒 / 警戒 / 脱战 / 清场条件 / 奖励门 / 波次数。
// 纯函数、不碰 DOM，可直接被 node --test 调用。口径见 TASK-044 §6.1：
// - 缺省 = 空数组（老关卡照常打开）；不写任何默认值到别人的数据里；
// - 落点（birdseye.markers 的 encounter kind）只引用 encounterId；波次不重复存 ——
//   同一 encounterId 下 wave 相同的落点 = 同一波，遭遇对象只声明 waveCount；
// - 触发盒是矩形体积（center 三元组 + size [w,d,h] 米），不做拖角改尺寸。

export const ENCOUNTER_CLEAR_CONDITIONS = ['none', 'all_dead', 'waves_done'];

/** 新建遭遇时的默认触发盒尺寸（米，§6.6：6 × 6 × 3，中心在落点）。 */
export const DEFAULT_TRIGGER_SIZE = [6, 6, 3];

const FIELDS = new Set(['name', 'note', 'areaId', 'clearCondition', 'rewardGate']);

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
export function encountersOf(doc) {
  return doc && Array.isArray(doc.encounters) ? doc.encounters : [];
}

/** 按 id 找遭遇；找不到返回 null。 */
export function findEncounter(doc, id) {
  if (!id) return null;
  return encountersOf(doc).find((item) => item && item.id === id) || null;
}

/** 'E' + 最小空号（从 1 起，扫已有 E<数字>）——口径同 nextMarkerId（edit.js）。 */
export function nextEncounterId(doc) {
  const used = new Set();
  for (const item of encountersOf(doc)) {
    const hit = /^E(\d+)$/.exec(String((item && item.id) || ''));
    if (hit) used.add(Number(hit[1]));
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return `E${n}`;
}

/**
 * 新建遭遇：点一下在落点放一个默认触发盒（6 × 6 × 3，中心在落点）。
 * opts = { x, y, z, areaId, name }；失败不改 doc。
 */
export function createEncounterAt(doc, opts = {}) {
  if (!doc || typeof doc !== 'object') return { ok: false, reason: '没有关卡数据' };
  if (doc.encounters != null && !Array.isArray(doc.encounters)) {
    return { ok: false, reason: 'encounters 不是数组，先修数据' };
  }
  const x = Number(opts.x);
  const y = Number(opts.y);
  const z = Number(opts.z);
  if (![x, y, z].every((v) => Number.isFinite(v))) return { ok: false, reason: '落点坐标无效' };
  const id = nextEncounterId(doc);
  const name = String(opts.name == null ? '' : opts.name).trim();
  const encounter = {
    id,
    name,
    areaId: typeof opts.areaId === 'string' ? opts.areaId : '',
    triggerBox: { center: [x, y, z], size: [...DEFAULT_TRIGGER_SIZE] },
    waveCount: 1,
    note: '',
  };
  if (!Array.isArray(doc.encounters)) doc.encounters = [];
  doc.encounters.push(encounter);
  return { ok: true, id, encounter };
}

/**
 * 改一个字段：key ∈ name / note / areaId / clearCondition / rewardGate /
 * waveCount / alertRadius / leashRadius / triggerCenter / triggerSize。
 * 空值 = 删掉可选键（triggerBox 的 center / size 与 waveCount 不可删，删就拒绝）。
 */
export function setEncounterField(doc, id, key, raw) {
  const encounter = findEncounter(doc, id);
  if (!encounter) return { ok: false, reason: '找不到这个遭遇' };
  const blank = raw == null || raw === '';
  if (key === 'triggerCenter' || key === 'triggerSize') {
    const nums = key === 'triggerSize' ? positiveTriple(raw) : finiteTriple(raw);
    if (!nums) {
      return { ok: false, reason: key === 'triggerSize' ? '尺寸要三个 > 0 的数（w,d,h 米）' : '中心要三个数（x,y,z 米）' };
    }
    const box = encounter.triggerBox && typeof encounter.triggerBox === 'object' ? { ...encounter.triggerBox } : {};
    box[key === 'triggerSize' ? 'size' : 'center'] = nums;
    encounter.triggerBox = box;
    return { ok: true, value: nums };
  }
  if (key === 'waveCount' || key === 'alertRadius' || key === 'leashRadius') {
    if (blank) {
      if (key === 'waveCount') return { ok: false, reason: '波次数不能为空（单波填 1）' };
      delete encounter[key];
      return { ok: true, value: undefined, removed: true };
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) return { ok: false, reason: '要填数字' };
    if (key === 'waveCount' && (!Number.isInteger(value) || value < 1)) {
      return { ok: false, reason: '波次数要是 ≥1 的整数' };
    }
    if (key !== 'waveCount' && value <= 0) return { ok: false, reason: '半径要 > 0（米）' };
    encounter[key] = value;
    return { ok: true, value };
  }
  if (key === 'clearCondition') {
    if (blank) {
      delete encounter.clearCondition;
      return { ok: true, value: undefined, removed: true };
    }
    const value = String(raw);
    if (!ENCOUNTER_CLEAR_CONDITIONS.includes(value)) return { ok: false, reason: '不在可选值里' };
    encounter.clearCondition = value;
    return { ok: true, value };
  }
  if (!FIELDS.has(key)) return { ok: false, reason: `不认识的字段：${String(key)}` };
  if (blank) {
    delete encounter[key];
    return { ok: true, value: undefined, removed: true };
  }
  encounter[key] = String(raw);
  return { ok: true, value: encounter[key] };
}

/** 删除遭遇（不动落点：它们会变成 encounterId 指不到，由校验器报 P1）。 */
export function removeEncounter(doc, id) {
  const list = encountersOf(doc);
  const index = list.findIndex((item) => item && item.id === id);
  if (index < 0) return { ok: false, reason: '找不到这个遭遇' };
  const [encounter] = list.splice(index, 1);
  return { ok: true, encounter };
}

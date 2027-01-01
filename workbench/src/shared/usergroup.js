// 用户编组（PLAN §10.3.5 / Q3-A）：只影响编辑，不进构建包、不进引擎。
// 数据落在 `birdseye.groups`（与工具自动生成的 `shapes[].group` 是两个东西，互不干扰）：
//   groups: [{ id: 'G1', name: '组 1', members: [{ type: 'group' | 'shape' | 'marker', id }] }]
// member 存的是「单位」：工具物化出来的构件按 group 记一件，裸构件 / 标记各记自己。
// 旧数据里未注册的成员类型原样保留，不抛错、不丢数据。

const MEMBER_TYPES = new Set(['group', 'shape', 'marker']);

function listOf(doc) {
  const birdseye = (doc && doc.birdseye) || null;
  if (!birdseye) return [];
  return Array.isArray(birdseye.groups) ? birdseye.groups : [];
}

function cloneUnit(ref) {
  return { type: ref.type, id: String(ref.id) };
}

function sameUnit(a, b) {
  return Boolean(a) && Boolean(b) && a.type === b.type && String(a.id) === String(b.id);
}

/** 全部组（不会返回 null，调用方不用判空）。 */
export function groupsOf(doc) {
  return listOf(doc);
}

export function groupById(doc, id) {
  return listOf(doc).find((item) => item && item.id === id) || null;
}

/** 下一个可用组号：G1 / G2…（空出来的号也复用）。 */
export function nextGroupId(doc) {
  const used = new Set(listOf(doc).map((item) => String(item && item.id)));
  let n = 1;
  while (used.has(`G${n}`)) n += 1;
  return `G${n}`;
}

export function nextGroupName(doc) {
  const names = new Set(listOf(doc).map((item) => String((item && item.name) || '')));
  let n = 1;
  while (names.has(`组 ${n}`)) n += 1;
  return `组 ${n}`;
}

/** 这个单位属于哪个组（没有返回 null）。 */
export function groupOfUnit(doc, unit) {
  if (!unit) return null;
  return listOf(doc).find((group) => (group.members || []).some((member) => sameUnit(member, unit))) || null;
}

/** 这个单位展开成整组成员（没编组就只返回它自己）。 */
export function expandUnit(doc, unit) {
  if (!unit) return [];
  const group = groupOfUnit(doc, unit);
  if (!group) return [cloneUnit(unit)];
  return (group.members || []).filter(Boolean).map(cloneUnit);
}

/** 一组单位里有没有已经被别的组占了的（一个单位只许在一个组里）。 */
export function unitsInOtherGroup(doc, units) {
  return (units || []).filter((unit) => Boolean(groupOfUnit(doc, unit)));
}

/**
 * 新建一个组。units 是「单位」列表（调用方先用 selection.mergeToUnits 折好）。
 * 失败：没有单位 / 有重复 / 已经有单位属于别的组。
 */
export function addGroup(doc, units, { name } = {}) {
  const birdseye = doc && doc.birdseye;
  if (!birdseye) return { ok: false, reason: '这份关卡没有 birdseye 段' };
  const list = (Array.isArray(units) ? units : [])
    .filter((unit) => unit && MEMBER_TYPES.has(unit.type) && unit.id)
    .map(cloneUnit);
  if (!list.length) return { ok: false, reason: '没有可成组的东西' };
  const seen = new Set();
  for (const unit of list) {
    const key = `${unit.type}:${unit.id}`;
    if (seen.has(key)) return { ok: false, reason: '同一件出现了两次' };
    seen.add(key);
  }
  if (unitsInOtherGroup(doc, list).length) {
    return { ok: false, reason: '选中的东西里有已经编过组的：先解散那组' };
  }
  const group = {
    id: nextGroupId(doc),
    name: String(name || '').trim() || nextGroupName(doc),
    members: list,
  };
  birdseye.groups = listOf(doc).concat([group]);
  return { ok: true, group };
}

export function removeGroup(doc, groupId) {
  const birdseye = doc && doc.birdseye;
  if (!birdseye || !Array.isArray(birdseye.groups)) return { ok: false, reason: '没有编组' };
  const index = birdseye.groups.findIndex((item) => item && item.id === groupId);
  if (index < 0) return { ok: false, reason: '没有这个组' };
  const [group] = birdseye.groups.splice(index, 1);
  if (!birdseye.groups.length) delete birdseye.groups;
  return { ok: true, group };
}

export function renameGroup(doc, groupId, name) {
  const group = groupById(doc, groupId);
  const next = String(name || '').trim();
  if (!group) return { ok: false, reason: '没有这个组' };
  if (!next) return { ok: false, reason: '组名不能为空' };
  group.name = next;
  return { ok: true, group };
}

/**
 * 清理：成员已经不存在（删构件 / 删工具 / 撤到更早的版本）就把它从组里拿掉；
 * 组里一件都不剩就把组删掉。返回 { changed, groups }。
 */
export function pruneGroups(doc, shapes) {
  const list = listOf(doc);
  if (!list.length) return { changed: false, groups: [] };
  const shapeList = Array.isArray(shapes) ? shapes : [];
  const shapeIds = new Set(shapeList.map((shape) => shape && shape.id));
  const unitExists = (unit) => {
    if (unit.type === 'group') {
      // 工具物化出来的 units：还至少有一件构件挂在这个 group 上才算在
      return shapeList.some((shape) => shape && shape.group === unit.id);
    }
    if (unit.type === 'shape') return shapeIds.has(unit.id);
    // 标记与未注册类型由调用方保证（这里拿不到它们的集合就当作还在）
    return true;
  };
  let changed = false;
  const next = [];
  for (const group of list) {
    const members = (group.members || []).filter(unitExists);
    if (members.length !== (group.members || []).length) changed = true;
    if (!members.length) { changed = true; continue; }
    next.push({ ...group, members });
  }
  if (changed) {
    if (next.length) doc.birdseye.groups = next;
    else delete doc.birdseye.groups;
  }
  return { changed, groups: next };
}

/** 组的一行摘要：「组 1 · 3 件（房间 2 · 桥 1）」，labels 由调用方按工具类型给。 */
export function groupSummary(group, labels) {
  if (!group) return '';
  const count = (group.members || []).length;
  const list = Array.isArray(labels) ? labels.filter(Boolean) : [];
  return `${group.name} · ${count} 件${list.length ? `（${list.join(' · ')}）` : ''}`;
}

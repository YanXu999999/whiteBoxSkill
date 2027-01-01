// 怪物仇恨组（顶层 doc.monsterGroups[]）与触发召唤点归属的纯函数层。
// - 怪物只有一个 group（'G1' 这样的编号）；一只怪最多一组。
// - 同一触发召唤点下的怪自动进该点的组；其它直接怪可通过“加入编号组”进来，不显示“召”。
// - 单只取消归属：离开触发点组，成为独立普通怪；删触发点：整组（含后来加进来的直接怪）解除。

import {
  isMonsterMarker, isTriggerSummon, MONSTER_TIERS,
} from './monster-rules.js';

function markersOf(doc) {
  return ((doc && doc.birdseye && Array.isArray(doc.birdseye.markers)) ? doc.birdseye.markers : [])
    .filter((marker) => marker && typeof marker === 'object');
}

export function monsterGroupsOf(doc) {
  return Array.isArray(doc && doc.monsterGroups)
    ? doc.monsterGroups.filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    : [];
}

export function findMonsterGroup(doc, id) {
  if (!id) return null;
  return monsterGroupsOf(doc).find((row) => row.id === id) || null;
}

export function nextMonsterGroupId(doc) {
  const used = new Set();
  for (const row of monsterGroupsOf(doc)) {
    const hit = /^G(\d+)$/.exec(String(row.id || ''));
    if (hit) used.add(Number(hit[1]));
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return `G${n}`;
}

export function groupMembers(doc, groupId) {
  return markersOf(doc).filter((marker) => isMonsterMarker(marker) && marker.group === groupId);
}

export function triggerGroupOf(doc, triggerId) {
  return monsterGroupsOf(doc).find((row) => row.triggerId === triggerId) || null;
}

export function groupLabel(group) {
  if (!group) return '';
  return group.name ? `${group.id} · ${group.name}` : group.id;
}

/** 取/建某个触发点对应的自动组（命名只在内部用，界面主标签是组编号）。 */
export function ensureTriggerGroup(doc, trigger) {
  if (!isTriggerSummon(trigger)) return { ok: false, reason: '只有触发召唤点会自动成组' };
  let group = triggerGroupOf(doc, trigger.id);
  if (group) return { ok: true, group, created: false };
  if (doc.monsterGroups != null && !Array.isArray(doc.monsterGroups)) {
    return { ok: false, reason: 'monsterGroups 不是数组，先修数据' };
  }
  if (!Array.isArray(doc.monsterGroups)) doc.monsterGroups = [];
  group = { id: nextMonsterGroupId(doc), name: '', triggerId: trigger.id };
  doc.monsterGroups.push(group);
  return { ok: true, group, created: true };
}

function asIds(ids) {
  return Array.isArray(ids) ? ids.map(String) : (ids ? [String(ids)] : []);
}

function markerIn(doc, id) {
  return markersOf(doc).find((marker) => marker.id === id) || null;
}

/** 把若干只怪归到触发召唤点下；自动进入（或新建）该点的仇恨组。 */
export function assignMonstersToTrigger(doc, ids, triggerId) {
  const trigger = markerIn(doc, triggerId);
  if (!isTriggerSummon(trigger)) return { ok: false, reason: '请选择一个触发召唤点' };
  const members = asIds(ids).map((id) => markerIn(doc, id)).filter(Boolean);
  if (!members.length) return { ok: false, reason: '先选中要归属的怪物' };
  const rejected = members.filter((marker) => !isMonsterMarker(marker));
  if (rejected.length) return { ok: false, reason: '只能把六档怪物归到触发召唤点' };
  const ensured = ensureTriggerGroup(doc, trigger);
  if (!ensured.ok) return ensured;
  for (const marker of members) {
    marker.summonTriggerId = trigger.id;
    marker.group = ensured.group.id;
  }
  pruneEmptyMonsterGroups(doc);
  return { ok: true, group: ensured.group, count: members.length };
}

/** 单只怪物解除触发点归属：退出自动组，成为独立普通怪。 */
export function unassignMonsterFromTrigger(doc, markerId) {
  const marker = markerIn(doc, markerId);
  if (!marker || !isMonsterMarker(marker)) return { ok: false, reason: '找不到这只怪物' };
  const triggerId = typeof marker.summonTriggerId === 'string' ? marker.summonTriggerId : '';
  if (!triggerId) return { ok: false, reason: '这只怪没有归属触发召唤点' };
  delete marker.summonTriggerId;
  const group = findMonsterGroup(doc, marker.group);
  if (group && group.triggerId === triggerId) delete marker.group;
  pruneEmptyMonsterGroups(doc);
  return { ok: true };
}

/** 创建一个手动怪物组并放入若干直接怪；被触发点管理的怪不能进手动组（先解除归属）。 */
export function createMonsterGroup(doc, ids = [], opts = {}) {
  const members = asIds(ids).map((id) => markerIn(doc, id)).filter(Boolean);
  if (members.some((marker) => !isMonsterMarker(marker))) {
    return { ok: false, reason: '只有六档怪物可以编成仇恨组' };
  }
  if (members.some((marker) => marker.summonTriggerId)) {
    return { ok: false, reason: '归在触发召唤点下的怪已自动成组；先解除归属再编别的组' };
  }
  if (doc.monsterGroups != null && !Array.isArray(doc.monsterGroups)) {
    return { ok: false, reason: 'monsterGroups 不是数组，先修数据' };
  }
  if (!Array.isArray(doc.monsterGroups)) doc.monsterGroups = [];
  const group = { id: nextMonsterGroupId(doc), name: typeof opts.name === 'string' ? opts.name.trim() : '' };
  doc.monsterGroups.push(group);
  for (const marker of members) marker.group = group.id;
  pruneEmptyMonsterGroups(doc);
  return { ok: true, group, count: members.length };
}

/** 把若干直接怪加入指定编号组（包括触发点的自动组）；归到另一个触发点的怪要先解除归属。 */
export function joinMonsterGroup(doc, ids, groupId) {
  const group = findMonsterGroup(doc, groupId);
  if (!group) return { ok: false, reason: '找不到这个怪物组' };
  const members = asIds(ids).map((id) => markerIn(doc, id)).filter(Boolean);
  if (!members.length) return { ok: false, reason: '先选中要加入的怪物' };
  if (members.some((marker) => !isMonsterMarker(marker))) {
    return { ok: false, reason: '只有六档怪物可以加入仇恨组' };
  }
  const blocked = members.find((marker) => marker.summonTriggerId
    && !(group.triggerId && group.triggerId === marker.summonTriggerId));
  if (blocked) return { ok: false, reason: '这只怪已属于另一个触发点；要先解除原归属' };
  for (const marker of members) marker.group = group.id;
  pruneEmptyMonsterGroups(doc);
  return { ok: true, group, count: members.length };
}

/** 直接把一个投放点组设到某组（面板下拉用）；规则同 joinMonsterGroup。 */
export function setMonsterGroup(doc, markerId, groupId) {
  const marker = markerIn(doc, markerId);
  if (!isMonsterMarker(marker)) return { ok: false, reason: '这不是六档怪物' };
  const gid = String(groupId == null ? '' : groupId);
  if (!gid) {
    if (marker.summonTriggerId) return { ok: false, reason: '要先解除触发召唤点归属，才能退出它的自动组' };
    delete marker.group;
    pruneEmptyMonsterGroups(doc);
    return { ok: true };
  }
  return joinMonsterGroup(doc, [markerId], gid);
}

/** 删除自动组 / 手动组，但不删任何怪物；自动组只在删触发点或重建时用。 */
export function dissolveMonsterGroup(doc, groupId) {
  const group = findMonsterGroup(doc, groupId);
  if (!group) return { ok: false, reason: '找不到这个怪物组' };
  for (const marker of markersOf(doc)) {
    if (!isMonsterMarker(marker) || marker.group !== groupId) continue;
    delete marker.group;
    if (marker.summonTriggerId && group.triggerId === marker.summonTriggerId) delete marker.summonTriggerId;
  }
  const list = Array.isArray(doc.monsterGroups) ? doc.monsterGroups : [];
  doc.monsterGroups = list.filter((row) => row !== group);
  return { ok: true, group };
}

/** 丢掉空组（删掉最后一只成员后）；触发点还在时，下次归属或直接加入会再建同号空组。 */
export function pruneEmptyMonsterGroups(doc) {
  if (!Array.isArray(doc.monsterGroups)) return 0;
  const ids = new Set();
  for (const marker of markersOf(doc)) {
    if (isMonsterMarker(marker) && marker.group) ids.add(marker.group);
  }
  const before = doc.monsterGroups.length;
  doc.monsterGroups = doc.monsterGroups.filter((row) => ids.has(row.id));
  return before - doc.monsterGroups.length;
}

/** 删触发召唤点前：整组（含后来加入的直接怪）全部解除、去掉“召”，再删点。
 *  event targets 的清理由 trigger-summons.js / 调用方处理，保持纯组逻辑不依赖触发区。 */
export function prepareDeleteTriggerSummon(doc, triggerId) {
  const group = triggerGroupOf(doc, triggerId);
  let count = 0;
  for (const marker of markersOf(doc)) {
    if (!isMonsterMarker(marker)) continue;
    if (marker.summonTriggerId === triggerId) {
      delete marker.summonTriggerId;
      count += 1;
    }
    if (group && marker.group === group.id) delete marker.group;
  }
  if (group && Array.isArray(doc.monsterGroups)) {
    doc.monsterGroups = doc.monsterGroups.filter((row) => row !== group);
  }
  return { ok: true, count, group };
}

/** 普通删除一只怪物 / 触发点后的组内清理（不删其它怪物）。 */
export function cleanupMarkerGroupsOnRemove(doc, marker) {
  if (!marker) return;
  if (isTriggerSummon(marker)) {
    prepareDeleteTriggerSummon(doc, marker.id);
    return;
  }
  if (!isMonsterMarker(marker)) return;
  pruneEmptyMonsterGroups(doc);
}

// ---------------------------------------------------------------------------
// 2D 外轮廓：取屏幕上的成员图标中心，围绕每个成员半径采样后做凸包，得到包围全组的外轮廓。
// 返回按顺时针排好的屏幕点；view2d 用平滑闭合路径绘制。跨墙 / 跨房也保持一个整体。
// ---------------------------------------------------------------------------

function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

export function convexHull2(points) {
  const pts = (Array.isArray(points) ? points : [])
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [Number(p[0]), Number(p[1])])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  // 去掉重复点
  const uniq = [];
  for (const p of pts) {
    const last = uniq[uniq.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) uniq.push(p);
  }
  if (uniq.length <= 2) return uniq;
  const lower = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = uniq.length - 1; i >= 0; i -= 1) {
    const p = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * 屏幕坐标的团体外轮廓点：每个中心用 16 边圆近似，再取凸包。
 * points = [[x,y],...]；gap 为图标外沿再留出的固定像素距离（默认 10）。
 */
export function groupOutlineScreenPoints(points, radiusPx = 14, gapPx = 10) {
  const base = Array.isArray(points) ? points : [];
  const raw = [];
  const radius = Math.max(1, Number(radiusPx) || 1) + Math.max(0, Number(gapPx) || 0);
  for (const p of base) {
    if (!Array.isArray(p) || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) continue;
    const cx = Number(p[0]);
    const cy = Number(p[1]);
    for (let i = 0; i < 16; i += 1) {
      const a = (Math.PI * 2 * i) / 16;
      raw.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
    }
  }
  return convexHull2(raw);
}

/** 把闭合点列转成 SVG 平滑路径（每条边用中点作二次曲线端点）。 */
export function smoothClosedPath(points) {
  const pts = Array.isArray(points) ? points : [];
  if (!pts.length) return '';
  if (pts.length === 1) return `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const n = pts.length;
  const start = mid(pts[n - 1], pts[0]);
  let d = `M ${start[0].toFixed(1)} ${start[1].toFixed(1)}`;
  for (let i = 0; i < n; i += 1) {
    const p = pts[i];
    const m = mid(p, pts[(i + 1) % n]);
    d += ` Q ${p[0].toFixed(1)} ${p[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`;
  }
  return `${d} Z`;
}

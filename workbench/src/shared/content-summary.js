// 内容摘要（TASK-044 §6.5）：只读派生，不写盘。
// 口径（2026-12-28 用户定稿）：
// - 一个投放点就是一只怪，不再读 count；触发召唤点是独立点，不进怪物总数；
// - 分组：按档位（陷阱怪也必须有 tier、同样进档位表）、按定位（trap 仍单列）、按区域；另单列触发召唤点数量；
// - 敌人总数 = 六档怪物点数（含 role:"trap" 陷阱怪）；
// - 设计关联：designCount（设计条数）/ markerCount（六档投放点数）/ unlinkedCount（未关联设计数）；
// - 密度 = 敌人数 ÷ 区域 aabb 俯视面积 × 100（每 100 m²）；区域为空 / 无区域 / 面积为 0 → null（面板显示「—」）。

import { cutsceneInfo, audioRing } from './batch5-geo.js';
import { triggerZonesOf, targetPoint, TRIGGER_CONDITION_KINDS, TRIGGER_TARGET_TYPES } from './trigger-zones.js';
import { isMonsterMarker, isTriggerSummon, monsterDesignsOf, unlinkedMarkers } from './monster-rules.js';

const TIERS = ['core_boss', 'boss', 'elite', 'strong', 'normal', 'weak'];
const ROLES = ['patrol', 'guard', 'ambush', 'reinforcement', 'lure', 'trap'];

function footprint(aabb) {
  if (!Array.isArray(aabb) || aabb.length !== 6) return 0;
  const w = Number(aabb[1]) - Number(aabb[0]);
  const d = Number(aabb[3]) - Number(aabb[2]);
  if (!Number.isFinite(w) || !Number.isFinite(d) || w <= 0 || d <= 0) return 0;
  return w * d;
}

/**
 * 内容摘要。doc 只读；返回纯数据，面板只负责排版。
 * 返回：{ total, tierRows, roleRows, bodySizeRows, areaRows, missingTier, missingRole,
 *        summonPoints, summonRows, groupRows, missingActivePassive,
 *        designCount, markerCount, unlinkedCount }
 */
/**
 * 逻辑链摘要（TASK-051 §7.2-B5）：只读派生，给右栏「逻辑链」一段。
 * 返回 { zones, chains, conditions, warnings, orphanRefs }：
 * - zones = 触发区个数；chains = targets[] 总条数（一条目标一条链）；
 * - conditions = conditions[] 总条数；
 * - warnings = 引用不到的条数（目标 / 条件的 ref 指不到，或 target.type 不在四值内）；
 * - orphanRefs = 具体描述（面板单列，不吞）。
 */
export function logicSummary(doc) {
  const markers = (((doc && doc.birdseye) || {}).markers || []).filter((m) => m && typeof m === 'object');
  const markerIds = new Set(markers.map((marker) => String(marker.id || '')));
  const zones = triggerZonesOf(doc).filter((item) => item && typeof item === 'object');
  const orphanRefs = [];
  let chains = 0;
  let conditions = 0;
  let warnings = 0;
  for (const zone of zones) {
    const zoneId = String(zone.id || '?');
    for (const target of (Array.isArray(zone.targets) ? zone.targets : [])) {
      chains += 1;
      const type = String((target && target.type) || '');
      const ref = String((target && target.ref) || '');
      if (!TRIGGER_TARGET_TYPES.includes(type)) {
        warnings += 1;
        orphanRefs.push(`${zoneId} → ${ref || '?'}：目标类型 ${type || '（空）'} 不在允许值内`);
        continue;
      }
      // show / audio 是预留类型：本轮没有可解析的目标，不算告警。
      if (type === 'show' || type === 'audio') continue;
      if (!targetPoint(doc, target)) {
        warnings += 1;
        orphanRefs.push(`${zoneId} → ${ref || '?'}：找不到这个${type === 'zone' ? '触发事件' : '标记'}`);
      }
    }
    for (const cond of (Array.isArray(zone.conditions) ? zone.conditions : [])) {
      conditions += 1;
      const kind = String((cond && cond.kind) || '');
      const ref = String((cond && cond.ref) || '');
      if (!TRIGGER_CONDITION_KINDS.includes(kind)) {
        warnings += 1;
        orphanRefs.push(`${zoneId} 条件 ${ref || '?'}：类型 ${kind || '（空）'} 不在允许值内`);
        continue;
      }
      const known = kind === 'key' && markerIds.has(ref);
      if (!ref || !known) {
        warnings += 1;
        orphanRefs.push(`${zoneId} 条件 ${ref || '?'}：找不到这个标记`);
      }
    }
  }
  return { zones: zones.length, chains, conditions, warnings, orphanRefs };
}

// ---------------------------------------------------------------------------
// 批 5 摘要（TASK-053 §3-4）：演出 / 镜头 / 音频，只读派生。
// 演出单列「演多久 / 能不能跳」。
// ---------------------------------------------------------------------------
const BATCH5_ROWS = [
  ['cutscene', '演出'], ['camera', '镜头'], ['audio', '音频'],
];

/** 批 5 摘要：{ total, rows:[{kind,label,count}], cutscenes:[{id,duration,skippable}],
 *  warnings:[文本] }。 */
export function batch5Summary(doc) {
  const markers = (((doc && doc.birdseye) || {}).markers || []).filter((m) => m && typeof m === 'object');
  const counts = new Map();
  for (const marker of markers) counts.set(marker.kind, (counts.get(marker.kind) || 0) + 1);
  const rows = BATCH5_ROWS
    .map(([kind, label]) => ({ kind, label, count: counts.get(kind) || 0 }))
    .filter((row) => row.count > 0);
  const cutscenes = [];
  const warnings = [];
  for (const marker of markers) {
    if (marker.kind === 'cutscene') {
      const info = cutsceneInfo(marker);
      cutscenes.push({
        id: String(marker.id || '?'),
        duration: info ? info.duration : 0,
        skippable: Boolean(info && info.skippable),
      });
    }
    if (marker.kind === 'audio') {
      const ring = audioRing(marker);
      if (ring && ring.global) warnings.push(String(marker.id || '?') + '：音频半径为 0（全局）');
    }
  }
  return { total: markers.filter((m) => BATCH5_ROWS.some(([kind]) => kind === m.kind)).length, rows, cutscenes, warnings };
}

// ---------------------------------------------------------------------------
// NPC 与任务摘要（TASK-052 §3-4 / §3-7）：只读派生，不写盘。
// - NPC：按 nrole 六类计数；reveal 两值分开数；**不进敌人六档**（六档表只算 kind=encounter）。
// - 任务：按 attrs.qid 去重成「一条任务」，逐条列出三点（giver / target / turnin）是否齐；
//   缺 qid 的点单列出来（不吞）；同一 qid 同角色重复也单列（校验器报 QUEST_ROLE_DUP）。
// ---------------------------------------------------------------------------
const NPC_ROLES = ['guide', 'narrative', 'trade', 'quest', 'escort', 'ambient'];
const NPC_REVEALS = ['must_see', 'on_look'];
const QUEST_ROLES = ['giver', 'target', 'turnin'];

const NPC_ROLE_LABEL = {
  guide: '引导', narrative: '叙事', trade: '交易', quest: '任务', escort: '护送', ambient: '氛围',
};
const QUEST_ROLE_LABEL = { giver: '发布', target: '目标', turnin: '交付' };

function attrsOf(marker) {
  const attrs = marker && marker.attrs;
  return attrs && typeof attrs === 'object' && !Array.isArray(attrs) ? attrs : {};
}

/** NPC 摘要：{ total, rows:[{role,label,count}], missingRole:[id], revealRows:[{reveal,count}], missingReveal:[id] } */
export function npcSummary(doc) {
  const markers = (((doc && doc.birdseye) || {}).markers || [])
    .filter((marker) => marker && marker.kind === 'npc');
  const counts = new Map();
  const reveals = new Map();
  const missingRole = [];
  const missingReveal = [];
  for (const marker of markers) {
    const role = attrsOf(marker).nrole;
    if (typeof role === 'string' && role) counts.set(role, (counts.get(role) || 0) + 1);
    else missingRole.push(String(marker.id || '?'));
    const reveal = attrsOf(marker).reveal;
    if (typeof reveal === 'string' && reveal) reveals.set(reveal, (reveals.get(reveal) || 0) + 1);
    else missingReveal.push(String(marker.id || '?'));
  }
  const rows = [];
  for (const role of NPC_ROLES) {
    if (counts.has(role)) rows.push({ role, label: NPC_ROLE_LABEL[role] || role, count: counts.get(role) });
  }
  for (const [role, count] of counts) {
    if (!NPC_ROLES.includes(role)) rows.push({ role, label: role, count });   // 未知类别不吞
  }
  const revealRows = [];
  for (const reveal of NPC_REVEALS) {
    if (reveals.has(reveal)) revealRows.push({ reveal, count: reveals.get(reveal) });
  }
  for (const [reveal, count] of reveals) {
    if (!NPC_REVEALS.includes(reveal)) revealRows.push({ reveal, count });
  }
  return { total: markers.length, rows, missingRole, revealRows, missingReveal };
}

/** 任务摘要：按 qid 去重。{ total, points, rows:[{qid,points,missingRoles,dupRoles,complete}], missingQid, incomplete } */
export function questSummary(doc) {
  const markers = (((doc && doc.birdseye) || {}).markers || [])
    .filter((marker) => marker && marker.kind === 'quest');
  const byQid = new Map();
  const missingQid = [];
  for (const marker of markers) {
    const qid = attrsOf(marker).qid;
    const id = String(marker.id || '?');
    if (typeof qid !== 'string' || !qid.trim()) {
      missingQid.push(id);
      continue;
    }
    const key = qid.trim();
    const row = byQid.get(key) || { qid: key, points: {}, dupRoles: [] };
    const role = attrsOf(marker).qrole;
    if (typeof role === 'string' && role) {
      if (row.points[role]) row.dupRoles.push(role);
      else row.points[role] = id;
    }
    byQid.set(key, row);
  }
  const rows = [...byQid.values()]
    .map((row) => {
      const missingRoles = QUEST_ROLES.filter((role) => !row.points[role]);
      return { ...row, missingRoles, complete: missingRoles.length === 0 };
    })
    .sort((a, b) => a.qid.localeCompare(b.qid));
  const incomplete = rows.filter((row) => !row.complete).map((row) => row.qid);
  return {
    total: rows.length,
    points: markers.length,
    rows,
    missingQid,
    incomplete,
    roleLabel: QUEST_ROLE_LABEL,
  };
}

export function contentSummary(doc) {
  const allEncounterMarkers = (((doc && doc.birdseye) || {}).markers || [])
    .filter((marker) => marker && marker.kind === 'encounter');
  const markers = allEncounterMarkers.filter((marker) => isMonsterMarker(marker));
  const summonMarkers = allEncounterMarkers.filter((marker) => isTriggerSummon(marker));
  const areas = ((doc && doc.areas) || []).filter((area) => area && typeof area === 'object');
  const areaById = new Map(areas.map((area) => [String(area.id || ''), area]));

  const tierMap = new Map();
  const roleMap = new Map();
  const areaMap = new Map();
  const bodyMap = new Map();
  let total = 0;
  const missingTier = [];
  const missingRole = [];
  const missingActivePassive = [];

  for (const marker of markers) {
    const count = 1;
    total += count;
    const role = typeof marker.role === 'string' ? marker.role : '';
    const tier = typeof marker.tier === 'string' ? marker.tier : '';
    if (tier) {
      const row = tierMap.get(tier) || { tier, markers: 0, count: 0 };
      row.markers += 1;
      row.count += count;
      tierMap.set(tier, row);
    } else {
      missingTier.push(marker.id);
    }
    if (role) {
      const row = roleMap.get(role) || { role, markers: 0, count: 0 };
      row.markers += 1;
      row.count += count;
      roleMap.set(role, row);
    } else {
      missingRole.push(marker.id);
    }
    const areaId = typeof marker.areaId === 'string' ? marker.areaId : '';
    const areaRow = areaMap.get(areaId) || { areaId, markers: 0, count: 0 };
    areaRow.markers += 1;
    areaRow.count += count;
    areaMap.set(areaId, areaRow);
    if (!marker.activePassive && !marker.activePassiveEffective) missingActivePassive.push(marker.id);
    const bkey = String(marker.bodySize || 't1');
    const brow = bodyMap.get(bkey) || { bodySize: bkey, markers: 0 };
    brow.markers += 1;
    bodyMap.set(bkey, brow);
  }

  const tierRows = [];
  for (const tier of TIERS) {
    const row = tierMap.get(tier);
    if (row) tierRows.push(row);
  }
  for (const [tier, row] of tierMap) {
    if (!TIERS.includes(tier)) tierRows.push(row);   // 未知档位不吞，原样列出来
  }

  const roleRows = [];
  for (const role of ROLES) {
    const row = roleMap.get(role);
    if (row) roleRows.push(row);
  }
  for (const [role, row] of roleMap) {
    if (!ROLES.includes(role)) roleRows.push(row);
  }

  const summonRows = summonMarkers.map((marker) => {
    const members = markers.filter((item) => item.summonTriggerId === marker.id);
    return {
      id: marker.id,
      name: marker.ref || marker.id,
      count: members.length,
      method: marker.summonMethod || '',
      members: members.map((item) => item.id),
    };
  });
  const groupMap = new Map();
  for (const marker of markers) {
    const gid = typeof marker.group === 'string' ? marker.group : '';
    if (!gid) continue;
    const row = groupMap.get(gid) || { id: gid, count: 0 };
    row.count += 1;
    groupMap.set(gid, row);
  }

  const areaRows = [...areaMap.values()]
    .map((row) => {
      const area = areaById.get(row.areaId) || null;
      const size = area ? footprint(area.aabb) : 0;
      const density = size > 0 ? Math.round((row.count / size) * 100 * 100) / 100 : null;
      return { ...row, area: size, density };
    })
    .sort((a, b) => a.areaId.localeCompare(b.areaId));

  return {
    total,
    tierRows,
    roleRows,
    bodySizeRows: [...bodyMap.values()],
    areaRows,
    missingTier,
    missingRole,
    missingActivePassive,
    summonPoints: summonMarkers.length,
    summonRows,
    groupRows: [...groupMap.values()],
    designCount: monsterDesignsOf(doc).length,
    markerCount: markers.length,
    unlinkedCount: unlinkedMarkers(doc).length,
  };
}

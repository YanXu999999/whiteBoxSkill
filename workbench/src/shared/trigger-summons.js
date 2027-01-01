// 触发事件 ↔ 触发召唤点的关联（触发事件 targets[] 里 type:"summon" 的条目）。
// 一个触发事件可关联多个触发召唤点；一个触发点最多属于一个事件（也可独立）。
// 怪物不挂事件；它们只归属触发召唤点，因此关联线只连接“触发事件—点”。

import { isTriggerSummon } from './monster-rules.js';
import { triggerZonesOf, findTriggerZone } from './trigger-zones.js';

function markersOf(doc) {
  return ((doc && doc.birdseye && Array.isArray(doc.birdseye.markers)) ? doc.birdseye.markers : []);
}

function renumberTargets(zone) {
  if (!zone || !Array.isArray(zone.targets)) return;
  zone.targets.forEach((target, index) => {
    if (target && typeof target === 'object') target.order = index;
  });
}

/** 某个触发召唤点当前关联的触发事件 id；没有返回 ''。 */
export function summonEventIdOf(doc, markerId) {
  const id = String(markerId == null ? '' : markerId);
  for (const zone of triggerZonesOf(doc)) {
    if (!zone || !Array.isArray(zone.targets)) continue;
    if (zone.targets.some((target) => target && target.type === 'summon' && String(target.ref || '') === id)) {
      return String(zone.id || '');
    }
  }
  return '';
}

/** 从所有触发事件里去掉指向某触发召唤点的目标，并保持 order 从 0 连续。 */
export function removeSummonFromEvents(doc, markerId) {
  const id = String(markerId == null ? '' : markerId);
  let removed = 0;
  for (const zone of triggerZonesOf(doc)) {
    if (!zone || !Array.isArray(zone.targets)) continue;
    const before = zone.targets.length;
    zone.targets = zone.targets.filter((target) => !(target && target.type === 'summon' && String(target.ref || '') === id));
    if (zone.targets.length !== before) {
      removed += before - zone.targets.length;
      renumberTargets(zone);
    }
  }
  return removed;
}

/**
 * 设置一个触发召唤点所属的触发事件。空 zoneId = 解除关联、独立存在。
 * 该点原来若已挂在别的事件下，先摘掉旧目标；再接到新事件末尾。
 */
export function setSummonEvent(doc, markerId, zoneId) {
  const marker = markersOf(doc).find((row) => row && row.id === markerId) || null;
  if (!isTriggerSummon(marker)) return { ok: false, reason: '只有触发召唤点可以关联触发事件' };
  const wanted = String(zoneId == null ? '' : zoneId).trim();
  const zone = wanted ? findTriggerZone(doc, wanted) : null;
  if (wanted && !zone) return { ok: false, reason: '找不到这个触发事件' };
  removeSummonFromEvents(doc, marker.id);
  if (!zone) return { ok: true, eventId: '' };
  if (!Array.isArray(zone.targets)) zone.targets = [];
  zone.targets.push({ ref: marker.id, type: 'summon', order: zone.targets.length });
  renumberTargets(zone);
  return { ok: true, eventId: zone.id };
}

/** 触发事件下的触发召唤点 id 列表（按目标 order 排）。 */
export function summonPointsOfEvent(doc, zoneId) {
  const zone = findTriggerZone(doc, zoneId);
  if (!zone || !Array.isArray(zone.targets)) return [];
  const markers = markersOf(doc);
  return zone.targets
    .filter((target) => target && target.type === 'summon')
    .sort((a, b) => Number(a.order || 0) - Number(b.order || 0))
    .map((target) => markers.find((marker) => marker && marker.id === target.ref && isTriggerSummon(marker)) || null)
    .filter(Boolean);
}

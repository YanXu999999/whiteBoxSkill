// 标记朝向（度）的唯一口径：出生点 / 存档点 / 敌人投放点读顶层 facing，
// NPC 读 attrs.npc_facing（历史字段名，继续兼容）。
// 0 = +X、逆时针为正（设计坐标 XY）；没写 / 坏值按 0° 画箭头，报错仍归校验器。
import { isTriggerSummon } from './monster-rules.js';

export const FACING_MARKER_KINDS = Object.freeze(['spawn', 'checkpoint', 'respawn', 'encounter', 'npc']);

/** 能旋转角度的内容标记：带朝向箭头的五类 + 镜头（读 attrs.cam_facing，图上画朝向射线）。 */
export const ROTATABLE_MARKER_KINDS = Object.freeze([...FACING_MARKER_KINDS, 'camera']);

/**
 * 可旋转内容标记的朝向字段：npc / camera 历史字段在 attrs 里（npc_facing / cam_facing），
 * 其余四类写顶层 facing。
 */
export function markerRotationField(kind) {
  if (!ROTATABLE_MARKER_KINDS.includes(kind)) return null;
  if (kind === 'npc' || kind === 'camera') return { key: kind === 'npc' ? 'npc_facing' : 'cam_facing', attr: true };
  return { key: 'facing', attr: false };
}

function rotationAttrs(marker) {
  const attrs = marker && marker.attrs;
  return attrs && typeof attrs === 'object' && !Array.isArray(attrs) ? attrs : {};
}

/** 可旋转标记的当前角度（0–360）；不可旋转 / 空 → null。没填按 0°。 */
export function markerRotationOf(marker) {
  if (!marker || typeof marker !== 'object') return null;
  if (isTriggerSummon(marker)) return null;
  const field = markerRotationField(marker.kind);
  if (!field) return null;
  const raw = field.attr ? rotationAttrs(marker)[field.key] : marker[field.key];
  const deg = normalizeFacingDeg(raw);
  return deg == null ? 0 : deg;
}

/** 把角度写回该 kind 的朝向字段（自动归一到 0–360、保留两位小数）；返回写入值，不可旋转 → null。 */
export function setMarkerRotation(marker, deg) {
  if (!marker || typeof marker !== 'object') return null;
  if (isTriggerSummon(marker)) return null;
  const field = markerRotationField(marker.kind);
  if (!field) return null;
  const normalized = normalizeFacingDeg(deg);
  if (normalized == null) return null;
  const value = Math.round(normalized * 100) / 100;
  if (field.attr) {
    if (!marker.attrs || typeof marker.attrs !== 'object' || Array.isArray(marker.attrs)) marker.attrs = {};
    marker.attrs[field.key] = value;
  } else {
    marker.facing = value;
  }
  return value;
}

/** 这个 kind 是否显示旋转圈。 */
export function hasMarkerRotateRing(kind) {
  return ROTATABLE_MARKER_KINDS.includes(kind);
}

/** 这个 kind 是否要画朝向箭头。 */
export function hasFacingArrow(kind) {
  return FACING_MARKER_KINDS.includes(kind);
}

/** 任意有限角度 → [0, 360)；非数字 / 空值返回 null。 */
export function normalizeFacingDeg(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return ((n % 360) + 360) % 360;
}

/** 标记的显示朝向：这四类永远有值（缺省 0° = +X），其余 kind 返回 null。 */
export function markerFacingOf(marker) {
  if (!marker || !hasFacingArrow(marker.kind)) return null;
  if (isTriggerSummon(marker)) return null;
  const raw = marker.kind === 'npc'
    ? (marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs)
      ? marker.attrs.npc_facing : undefined)
    : marker.facing;
  const deg = normalizeFacingDeg(raw);
  return deg == null ? 0 : deg;
}

/** 平面方向单位向量（设计 XY）：0° = [+1, 0]（+X），逆时针 90° = [0, +1]。 */
export function facingVector(deg) {
  const normalized = normalizeFacingDeg(deg == null ? 0 : deg) || 0;
  const rad = normalized * Math.PI / 180;
  return [Math.cos(rad), Math.sin(rad)];
}

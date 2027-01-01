// 内容缩放文字（2026-12-23 用户逐条确认）：2D / 3D 共用的纯文字与候选列表。
//
// - 三档：远 = 只有图标；中 = 第一行名称；近 = 再显示属性 / 补充行（最多三行）。
// - 中 / 近按「图标在画面上看起来的大小」判断：2D 传图标像素直径，3D 传投影后的等效直径。
//   门槛全类型共用，不按 kind 单独设。
// - 候选列表只描述「有哪一段文字、放在哪个设计坐标」；渲染、避让、遮挡、选中 / 悬停
//   仍归 view2d / view3d。本模块不碰 DOM。
import { markerStyle, levelIndexFor } from './model.js';
import {
  MARKER_FIELD_SPECS, markerDescriptionOf, refreshConditionOf, refreshConditionLabel,
} from './markers.js';
import { AUDIO_TYPE_LABEL, cutsceneInfo } from './batch5-geo.js';
import { conceptMarkerSpec, conceptOfNode } from './concept.js';
import { guideDisplayName, guideVerdictLabel, guideDevStatusLabel } from './guides.js';
import { resolveLight } from './light-types.js';
import { WATER_KIND_LABEL } from './leveltools.js';
import { mechanismStates } from './prototypes.js';
import {
  ATTACK_TYPE_LABELS, DUTY_LABELS, activePassiveLabel, bodySizeNameOf, isTriggerSummon,
} from './monster-rules.js';

/** 图标在屏幕上看起来的直径（像素）门槛：同一把尺，2D / 3D 共用。 */
export const CONTENT_LABEL_MID_PX = 30;
export const CONTENT_LABEL_NEAR_PX = 48;
/** 非选中 / 非悬停时，一行文字最多占这么宽（像素）；再长用省略号，鼠标指向看全。 */
export const CONTENT_LABEL_MAX_LINE_PX = 240;

/** 远 / 中 / 近：forced（选中或悬停）直接近档。 */
export function contentLabelTier(apparentPx, forced = false) {
  if (forced) return 'near';
  const px = Number(apparentPx);
  if (!Number.isFinite(px)) return 'none';
  if (px >= CONTENT_LABEL_NEAR_PX) return 'near';
  if (px >= CONTENT_LABEL_MID_PX) return 'mid';
  return 'none';
}

/** 文字估算宽度（像素）：CJK / 全角按 1 个字号，ASCII 按 0.6 个字号。避让与纯测试共用。 */
export function estimateLabelWidth(text, fontSize = 13) {
  let total = 0;
  for (const ch of String(text == null ? '' : text)) {
    const code = ch.codePointAt(0) || 0;
    total += code >= 0x2e80 ? 1 : 0.6;
  }
  return Math.ceil(total * Math.max(1, Number(fontSize) || 13));
}

function text(value) {
  return value == null ? '' : String(value).trim();
}

function numText(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n * 10) / 10).replace(/\.0$/, '');
}

function optionLabel(kind, key, value) {
  if (value == null || value === '') return '';
  const spec = (MARKER_FIELD_SPECS[kind] || []).find((row) => row.key === key || row.attr === key);
  if (!spec || !Array.isArray(spec.options)) return '';
  const hit = spec.options.find((pair) => Array.isArray(pair) && String(pair[0]) === String(value));
  return hit ? String(hit[1]) : '';
}

function joinParts(parts) {
  return parts.map(text).filter((part) => part !== '').join(' · ');
}

function finiteTriple(value) {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const nums = value.map(Number);
  return nums.every(Number.isFinite) ? nums : null;
}

function levelOf(model, z) {
  if (!model || !Array.isArray(model.levels) || !model.levels.length) return null;
  const n = Number(z);
  return Number.isFinite(n) ? levelIndexFor(model.levels, n) : null;
}

/** 遭遇战的清场条件 → 画布文字（用户确认的中文说法）。 */
export const ENCOUNTER_CLEAR_LABEL = Object.freeze({
  none: '不设', all_dead: '全部击败', waves_done: '波次清完',
});

/** 收集物/敌人/交互物的刷新条件一行：「刷新条件：……」；不刷新也显示。 */
export function refreshLineOf(marker) {
  const mode = refreshConditionOf(marker);
  let line = '刷新条件：' + refreshConditionLabel(mode);
  if (mode === 'probability') {
    const chance = Number(marker && marker.refreshChance);
    if (Number.isFinite(chance)) line += ' ' + numText(chance) + '%';
  } else if (mode === 'after_complete') {
    const need = text(marker && marker.refreshNeed);
    if (need) line += ' · ' + need;
  }
  return line;
}

function npcDisplayName(model, id) {
  const marker = (model.markers || []).find((item) => item && item.id === id) || null;
  const name = marker ? text(marker.ref) : '';
  return name ? name + '（' + id + '）' : id;
}

function markerCandidate(model, marker) {
  const kind = marker.kind;
  const attrs = marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs) ? marker.attrs : {};
  const id = text(marker.id);
  const base = {
    key: 'marker:' + id,
    ref: { type: 'marker', id },
    refType: 'marker',
    itemKind: kind,
    levelIndex: Number.isInteger(marker.levelIndex) ? marker.levelIndex : null,
    pos: Array.isArray(marker.pos) ? marker.pos.slice(0, 3).map(Number) : null,
    color: markerStyle(kind).color || null,
    name: '',
    extras: [],
  };
  if (!base.pos || !base.pos.every(Number.isFinite)) return null;
  if (kind === 'spawn' || kind === 'checkpoint' || kind === 'respawn') {
    base.name = kind === 'spawn' ? '出生点' : kind === 'checkpoint' ? '存档点' : '复活点';
    if (text(marker.ref)) base.extras = ['引用：' + text(marker.ref)];
    return base;
  }
  if (kind === 'encounter') {
    if (isTriggerSummon(marker)) {
      base.name = '触发召唤 · ' + (text(marker.ref) || id || '编号');
      const method = text(marker.summonMethod);
      base.extras.push(method ? '出现方式：' + method : '出现方式：未填');
      return base;
    }
    base.name = '敌人 · ' + (text(marker.ref) || id || '编号');
    const dutyText = Array.isArray(marker.duties)
      ? marker.duties.map((value) => DUTY_LABELS[value] || '').filter(Boolean).join('、')
      : '';
    const attrsLine = joinParts([
      optionLabel('encounter', 'tier', marker.tier),
      optionLabel('encounter', 'role', marker.role),
      ATTACK_TYPE_LABELS[marker.attackType] || '',
      dutyText,
      activePassiveLabel(marker.activePassiveEffective || marker.activePassive),
      bodySizeNameOf(marker.bodySize),
      marker.unlinked === true ? '未关联' : '',
    ]);
    if (attrsLine) base.extras.push(attrsLine);
    base.extras.push(refreshLineOf(marker));
    return base;
  }
  if (kind === 'collect') {
    const typeLabel = optionLabel('collect', 'collectType', marker.collectType);
    base.name = '收集 · ' + (typeLabel || text(marker.ref) || id || '编号');
    const attrsLine = joinParts([
      optionLabel('collect', 'collectMethod', marker.collectMethod),
      optionLabel('collect', 'tier', marker.tier),
      Number(marker.count) > 0 ? '×' + Number(marker.count) : '',
    ]);
    if (attrsLine) base.extras.push(attrsLine);
    base.extras.push(refreshLineOf(marker));
    return base;
  }
  if (kind === 'label') {
    base.name = '标注 · ' + (text(marker.ref) || id || '编号');
    return base;
  }
  if (kind === 'challenge') {
    base.name = '玩法机关 · ' + (optionLabel('challenge', 'ctype', marker.ctype) || text(marker.ref) || id || '编号');
    const first = optionLabel('challenge', 'stage', marker.stage);
    const pre = text(marker.precursor);
    const line = joinParts([first, pre ? '前兆：' + pre : '']);
    if (line) base.extras.push(line);
    return base;
  }
  if (kind === 'npc') {
    base.name = 'NPC · ' + (text(marker.ref) || id || '编号');
    const reveal = attrs.reveal === 'on_look' ? '拐进去才见' : '';
    const hint = text(attrs.hint);
    const line = joinParts([optionLabel('npc', 'nrole', attrs.nrole), reveal, hint]);
    if (line) base.extras.push(line);
    return base;
  }
  if (kind === 'quest') {
    const qid = text(attrs.qid);
    base.name = '任务点 · ' + (qid || id || '编号');
    const npcId = text(attrs.npc);
    const line = joinParts([
      optionLabel('quest', 'qrole', attrs.qrole),
      npcId ? '关联 NPC：' + npcDisplayName(model, npcId) : '',
    ]);
    if (line) base.extras.push(line);
    return base;
  }
  if (kind === 'cutscene') {
    const info = cutsceneInfo(marker);
    const duration = info && Number.isFinite(Number(info.duration)) ? numText(info.duration) : '';
    base.name = '演出' + (duration ? ' · ' + duration + '秒' : '');
    const line = joinParts([
      info && info.skippable === true ? '可跳过' : (attrs.skippable === false ? '不可跳过' : ''),
    ]);
    if (line) base.extras.push(line);
    const desc = markerDescriptionOf(marker);
    if (desc) base.extras.push('内容描述：' + desc);
    return base;
  }
  if (kind === 'camera') {
    base.name = '镜头 · ' + (text(attrs.cam_need) || id || '编号');
    const control = attrs.cam_control === 'free' ? '玩家可控制'
      : attrs.cam_control === 'locked' ? '玩家不可控制' : '';
    if (control) base.extras.push(control);
    const desc = markerDescriptionOf(marker);
    if (desc) base.extras.push('内容描述：' + desc);
    return base;
  }
  if (kind === 'audio') {
    base.name = '音频' + (AUDIO_TYPE_LABEL[attrs.atype] ? ' · ' + AUDIO_TYPE_LABEL[attrs.atype] : '');
    if (attrs.radius != null && attrs.radius !== '' && Number.isFinite(Number(attrs.radius))) {
      const cm = Number(attrs.radius);
      base.extras.push(cm > 0 ? '半径 ' + numText(cm / 100) + '米' : '全局');
    }
    return base;
  }
  if (kind === 'interact') {
    base.name = '交互物 · ' + (text(marker.ref) || id || '编号');
    base.extras.push(refreshLineOf(marker));
    return base;
  }
  if (kind === 'light') {
    const resolved = resolveLight(marker);
    const typeLabel = resolved ? text(resolved.typeLabel) : '';
    base.name = '光源 · ' + (text(marker.ref) || typeLabel || id || '编号');
    const line = joinParts([
      typeLabel,
      attrs.lstyle ? (resolved && text(resolved.styleLabel)) : '',
      attrs.lrange != null && attrs.lrange !== '' && Number.isFinite(Number(attrs.lrange))
        ? '照射范围 ' + numText(Number(attrs.lrange)) + '米' : '',
    ]);
    if (line) base.extras.push(line);
    return base;
  }
  if (kind === 'concept') {
    const spec = conceptMarkerSpec(marker);
    const bubble = model.bubble || { nodes: [] };
    const node = (Array.isArray(bubble.nodes) ? bubble.nodes : [])
      .find((item) => item && String(item.id) === String(spec.bubbleId)) || null;
    const title = node ? text(node.label) || text(node.id) : '（气泡已删除）';
    base.name = '概念图 · ' + title;
    const keywords = node ? conceptOfNode(node).keywords : [];
    if (Array.isArray(keywords) && keywords.length) base.extras.push(keywords.join('、'));
    base.concept = true;
    return base;
  }
  // 未注册 / 没有文字方案的 kind 不上内容文字（图标本身仍照旧显示）。
  return null;
}

function guideCandidate(model, guide) {
  const pos = finiteTriple(guide.pos);
  if (!pos) return null;
  const id = text(guide.id);
  const category = (model.guideCategories || []).find((row) => row && row.id === guide.category) || null;
  const extras = joinParts([category ? category.name : '', guideVerdictLabel(guide.verdict), guideDevStatusLabel(guide.devStatus)]);
  return {
    key: 'guide:' + id,
    ref: { type: 'guide', id },
    refType: 'guide',
    itemKind: 'guide',
    levelIndex: levelOf(model, pos[2]),
    pos,
    color: category ? category.color : null,
    name: '引导 · ' + guideDisplayName(guide),
    extras: extras ? [extras] : [],
  };
}

function encounterCandidate(model, encounter) {
  const box = encounter.triggerBox || {};
  const center = finiteTriple(box.center);
  const size = finiteTriple(box.size);
  if (!center) return null;
  const id = text(encounter.id);
  const name = text(encounter.name);
  const z = center[2] + (size ? Math.max(0, Number(size[2]) || 0) / 2 : 0);
  const line = joinParts([
    Number(encounter.waveCount) > 0 ? Number(encounter.waveCount) + ' 波' : '',
    ENCOUNTER_CLEAR_LABEL[encounter.clearCondition] || ENCOUNTER_CLEAR_LABEL.none,
  ]);
  return {
    key: 'encounter:' + id,
    ref: { type: 'encounter', id },
    refType: 'encounter',
    itemKind: 'encounter',
    levelIndex: levelOf(model, z),
    pos: [center[0], center[1], z],
    color: '#ff8a5d',
    name: '遭遇战' + (name ? ' · ' + name : ''),
    extras: line ? [line] : [],
    volume: true,
  };
}

function triggerCandidate(model, zone) {
  const box = zone.box || {};
  const center = finiteTriple(box.center);
  const size = finiteTriple(box.size);
  if (!center) return null;
  const id = text(zone.id);
  const name = text(zone.name);
  const z = center[2] + (size ? Math.max(0, Number(size[2]) || 0) / 2 : 0);
  const targets = Array.isArray(zone.targets) ? zone.targets.length : 0;
  const conditions = Array.isArray(zone.conditions) ? zone.conditions.length : 0;
  return {
    key: 'trigger-zone:' + id,
    ref: { type: 'trigger-zone', id },
    refType: 'trigger-zone',
    itemKind: 'trigger-zone',
    levelIndex: levelOf(model, z),
    pos: [center[0], center[1], z],
    color: '#8f7fff',
    name: '触发事件' + (name ? ' · ' + name : ''),
    extras: ['目标 ' + targets + ' 条 · 条件 ' + conditions + ' 条'],
    volume: true,
  };
}

function protoCandidate(model, placement) {
  const pos = finiteTriple(placement.pos);
  if (!pos) return null;
  const id = text(placement.id);
  const needs = (model.prototypes && Array.isArray(model.prototypes.needs)) ? model.prototypes.needs : [];
  const need = needs.find((row) => row && row.id === placement.needId) || null;
  if (!need || (need.kind !== 'basic' && need.kind !== 'gameplay')) return null;
  const copy = model.protoById && model.protoById[placement.copyId] ? model.protoById[placement.copyId] : null;
  const label = need.kind === 'basic' ? '基础机关' : '玩法机关';
  const name = text(need.name) || text(copy && copy.name) || id || '编号';
  const stateSpec = copy ? mechanismStates(copy).find((row) => row.value === String(placement.initialState || '')) : null;
  const initialState = stateSpec ? text(stateSpec.label) || text(stateSpec.value) : text(placement.initialState);
  const controls = Array.isArray(placement.controls) ? placement.controls.length : 0;
  return {
    key: 'proto:' + id,
    ref: { type: 'proto', id },
    refType: 'proto',
    itemKind: 'proto',
    levelIndex: levelOf(model, pos[2]),
    pos,
    color: '#e05656',
    name: label + ' · ' + name,
    extras: [joinParts([initialState, '控制 ' + controls + ' 处'])],
  };
}

function waterAnchor(body) {
  if (Array.isArray(body.path) && body.path.length) {
    const pts = body.path.map((p) => Array.isArray(p) ? p.slice(0, 3).map(Number) : []).filter((p) => p.length >= 2 && p.every(Number.isFinite));
    if (!pts.length) return null;
    const sx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const sy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const sz = pts.reduce((s, p) => s + (Number.isFinite(p[2]) ? p[2] : 0), 0) / pts.length;
    return [sx, sy, Number.isFinite(Number(body.level)) ? Number(body.level) : sz];
  }
  if (Array.isArray(body.polygon) && body.polygon.length) {
    const pts = body.polygon.map((p) => Array.isArray(p) ? p.slice(0, 2).map(Number) : []).filter((p) => p.length === 2 && p.every(Number.isFinite));
    if (!pts.length) return null;
    return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length,
      Number.isFinite(Number(body.level)) ? Number(body.level) : 0];
  }
  return null;
}

function waterCandidate(model, body) {
  const pos = waterAnchor(body);
  if (!pos || !pos.every(Number.isFinite)) return null;
  const id = text(body.id);
  const kindLabel = WATER_KIND_LABEL[body.kind] || '水域';
  return {
    key: 'water:' + id,
    ref: { type: 'water', id },
    refType: 'water',
    itemKind: 'water',
    levelIndex: levelOf(model, pos[2]),
    pos,
    color: '#4e8fc7',
    name: kindLabel,
    extras: [],
    volume: true,
  };
}

/**
 * 所有带内容文字的对象（按固定顺序：标记 → 引导 → 遭遇战 → 触发事件 → 机关摆放 → 水域）。
 * 选中 / 悬停 / 楼层筛选 / 缩放档位由调用方判断；这里不读视图状态。
 */
export function buildContentLabels(model) {
  if (!model || typeof model !== 'object') return [];
  const out = [];
  for (const marker of model.markers || []) {
    const item = markerCandidate(model, marker);
    if (item) out.push(item);
  }
  for (const guide of model.guides || []) {
    const item = guideCandidate(model, guide);
    if (item) out.push(item);
  }
  for (const encounter of model.encounters || []) {
    const item = encounterCandidate(model, encounter);
    if (item) out.push(item);
  }
  for (const zone of model.triggerZones || []) {
    const item = triggerCandidate(model, zone);
    if (item) out.push(item);
  }
  const placements = (model.prototypes && Array.isArray(model.prototypes.placements)) ? model.prototypes.placements : [];
  for (const placement of placements) {
    const item = protoCandidate(model, placement);
    if (item) out.push(item);
  }
  for (const body of model.waterBodies || []) {
    const item = waterCandidate(model, body);
    if (item) out.push(item);
  }
  return out;
}

/** 截断一行：按估算宽度留出省略号的位置；full=true（选中 / 悬停）不截断。 */
export function truncateLabelLine(line, maxPx = CONTENT_LABEL_MAX_LINE_PX, fontSize = 13) {
  const str = String(line == null ? '' : line);
  if (estimateLabelWidth(str, fontSize) <= maxPx) return str;
  const ellipsis = '…';
  let out = '';
  for (const ch of str) {
    if (estimateLabelWidth(out + ch + ellipsis, fontSize) > maxPx) break;
    out += ch;
  }
  return out + ellipsis;
}

/** 一条候选在给定档位下的实际文字行；'none' 返回 []。opts.full=true 不截断（选中 / 悬停）。 */
export function contentLabelLines(item, tier, opts = {}) {
  if (!item || tier === 'none') return [];
  const lines = [item.name];
  if (tier === 'near') lines.push(...(Array.isArray(item.extras) ? item.extras : []));
  const full = opts && opts.full === true;
  return lines.filter((line) => line != null && String(line) !== '')
    .map((line, i) => {
      const str = String(line);
      return full ? str : truncateLabelLine(str, CONTENT_LABEL_MAX_LINE_PX, i === 0 ? 14 : 13);
    });
}

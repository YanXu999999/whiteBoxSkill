// 标记（birdseye.markers[]）的纯函数层：按 kind 的可编辑字段表 + 新建 / 改字段 / attrs 增删改。
// 口径（TASK-042 §6）：新建只写 id / kind / pos / areaId（可空）+ 可选 note，
// 其余必填字段留空、由校验器报 P1 —— 这里不编造任何默认值。
// 字段名与 scripts/validate_layout.py 的 MARKER_FIELD_NAMES 对齐（count 只给 encounter / collect，
// tier / role / group / path / trigger 只给用到它们的 kind；TASK-044 起 encounter 还有
// encounterId / wave / facing / size；facing 也给 spawn / checkpoint，用来画朝向箭头）；
// 2026-12-17 起 encounter 另有可选的 attackType / duties（多选数组，旧单值功能类型已废弃）/ patrolMode，collect 另有可选的
// collectMethod / collectType（都是平铺、可空，旧 tier 保留；`plain: true` 让面板只显示中文标签）；attrs 键名小写、
// 值只能是标量或标量数组（对象套对象 / 数组套对象一律拒绝）。
import { roundTo } from './geometry.js';
import { MARKER_KINDS } from './model.js';
import { nextMarkerId } from './edit.js';
import { normalizePatrolPath } from './patrol-route.js';
import {
  lightTypeOf, lightStyleOf, lightMountOf, lightTypeOptions, lightStyleOptions,
  defaultLightStyle, parseLightHost,
} from './light-types.js';
import { findWallMount } from './leveltools.js';
import {
  ACTIVE_PASSIVE_OPTIONS, ATTACK_TYPE_OPTIONS, BODY_SIZE_OPTIONS, DEFAULT_BODY_SIZE, DUTY_OPTIONS,
  ENCOUNTER_TIER_OPTIONS, MONSTER_TIERS, SUMMON_METHOD_PRESETS, TRIGGER_SUMMON_TIER,
  isMonsterMarker, isTriggerSummon,
} from './monster-rules.js';
import { prepareDeleteTriggerSummon, pruneEmptyMonsterGroups } from './monster-groups.js';
import { removeSummonFromEvents } from './trigger-summons.js';

/** 刷新条件（2026-12-23 用户定）：敌人投放点 / 收集 / 交互物共用；默认「可重复刷新」。 */
export const REFRESH_CONDITION_OPTIONS = Object.freeze([
  Object.freeze(['never', '不刷新']),
  Object.freeze(['repeatable', '可重复刷新']),
  Object.freeze(['after_complete', '完成条件后刷新']),
  Object.freeze(['probability', '概率刷新']),
]);
export const REFRESH_CONDITION_VALUES = Object.freeze(REFRESH_CONDITION_OPTIONS.map((pair) => pair[0]));
export const REFRESH_CONDITION_DEFAULT = 'repeatable';
export const REFRESH_CONDITION_LABELS = Object.freeze(Object.fromEntries(REFRESH_CONDITION_OPTIONS));

/** 没写刷新条件（老数据 / 新建后未动）按默认「可重复刷新」算。 */
export function refreshConditionOf(marker) {
  const raw = marker && typeof marker.refreshCondition === 'string' ? marker.refreshCondition : '';
  return REFRESH_CONDITION_VALUES.includes(raw) ? raw : REFRESH_CONDITION_DEFAULT;
}

export function refreshConditionLabel(value) {
  return REFRESH_CONDITION_LABELS[value] || REFRESH_CONDITION_LABELS[REFRESH_CONDITION_DEFAULT];
}

/** 三个共用字段：下拉 + 各自条件出现时必填的那一格。 */
function refreshFieldSpecs() {
  return [
    {
      key: 'refreshCondition', label: '刷新条件', kind: 'select', plain: true,
      options: REFRESH_CONDITION_OPTIONS.map(([value, label]) => [value, label]),
      default: REFRESH_CONDITION_DEFAULT,
      hint: '默认「可重复刷新」；选了后两项之一，再填对应的条件 / 概率',
    },
    {
      key: 'refreshNeed', label: '完成条件', kind: 'text',
      when: { key: 'refreshCondition', value: 'after_complete' },
      hint: '选「完成条件后刷新」必填：写完成什么条件后刷新',
    },
    {
      key: 'refreshChance', label: '刷新概率（%）', kind: 'number', min: 0, max: 100, step: 1,
      when: { key: 'refreshCondition', value: 'probability' },
      hint: '选「概率刷新」必填：0–100 的百分比',
    },
  ];
}

/** 各 kind 的可编辑字段（顺序即右栏显示顺序）；note 由面板统一追加，不在这里重复。 */
export const MARKER_FIELD_SPECS = {
  spawn: [
    { key: 'ref', label: '引用', kind: 'text' },
    {
      key: 'facing', label: '朝向（度）', kind: 'number', step: 1,
      hint: '0 = +X 轴，逆时针为正；2D / 3D 的朝向箭头按它转（没填按 0°）',
    },
  ],
  checkpoint: [
    { key: 'ref', label: '引用', kind: 'text' },
    {
      key: 'facing', label: '朝向（度）', kind: 'number', step: 1,
      hint: '0 = +X 轴，逆时针为正；2D / 3D 的朝向箭头按它转（没填按 0°）',
    },
  ],
  respawn: [
    { key: 'ref', label: '引用', kind: 'text' },
    {
      key: 'facing', label: '朝向（度）', kind: 'number', step: 1,
      hint: '0 = +X 轴，逆时针为正；选中后拖画布上的箭头圈也能转（没填按 0°）',
    },
  ],
  encounter: [
    {
      key: 'tier', label: '档位 / 类型', kind: 'select', plain: true,
      options: ENCOUNTER_TIER_OPTIONS.map(([value, label]) => [value, label]),
      hint: '六档强度 + 触发召唤点；两者放在同一个选项里。',
    },
    {
      key: 'role', label: '定位', kind: 'select',
      options: [
        ['patrol', '巡逻'], ['guard', '驻守'], ['ambush', '伏兵'],
        ['reinforcement', '援兵'], ['lure', '引导'], ['trap', '陷阱'],
      ],
    },
    {
      key: 'attackType', label: '攻击类型', kind: 'select', plain: true,
      hint: '可空；最多选一种攻击类型（和定位并存，互不替代）',
      options: ATTACK_TYPE_OPTIONS.map(([value, label]) => [value, label]),
    },
    {
      key: 'duties', label: '功能类型', kind: 'multi', plain: true,
      hint: '可空，可多选；和定位并存（巡逻怪也能标引导 / 教学 / 能力锁等）',
      options: DUTY_OPTIONS.map(([value, label]) => [value, label]),
    },
    {
      key: 'abilityLockNote', label: '能力锁说明', kind: 'text', trim: true,
      hint: '可空；逐点覆盖设计里的能力锁说明（留空 = 删键 = 继承设计）',
    },
    { key: 'ref', label: '怪物名 / 编号', kind: 'text' },
    {
      key: 'activePassive', label: '主动 / 被动', kind: 'select', plain: true,
      options: ACTIVE_PASSIVE_OPTIONS.map(([value, label]) => [value, label]),
      hint: '新建投放点时按怪物设计清单带入默认值；这里可单独改。',
    },
    {
      key: 'bodySize', label: '体型', kind: 'select', plain: true,
      options: BODY_SIZE_OPTIONS.map(([value, label]) => [value, label]),
      default: DEFAULT_BODY_SIZE,
      hint: '默认小型体（1.6 米全高）；只决定大小，不改变档位与外形。',
    },
    { key: 'path', label: '巡逻路线', kind: 'path', hint: 'x,y；x,y（至少 2 个航点）' },
    {
      key: 'patrolMode', label: '巡逻方式', kind: 'select', plain: true,
      hint: '可空（界面按循环 loop 处理）；只决定 path 的走法，没有 path 也不报错',
      options: [['loop', '循环'], ['pingpong', '往返']],
    },
    { key: 'trigger', label: '触发距离（米）', kind: 'number', min: 0, step: 0.5 },
    {
      key: 'facing', label: '朝向（度）', kind: 'number', step: 1,
      hint: '0 = +X 轴，逆时针为正；2D / 3D 的朝向箭头按它转（没填按 0°）',
    },
    ...refreshFieldSpecs(),
    {
      key: 'summonMethod', label: '出现方式', kind: 'text',
      hint: '触发召唤点必填：写清玩家到哪、做什么交互会触发刷怪；不会在白盒里执行。',
    },
  ],
  collect: [
    {
      key: 'tier', label: '档位', kind: 'select',
      options: [['misc', '杂项'], ['important', '重要'], ['core', '核心'], ['key', '钥匙']],
    },
    {
      key: 'collectMethod', label: '收集方式', kind: 'select', plain: true,
      hint: '可空；图标外框表达收集方式（直接拾取 / 宝箱）',
      options: [['pickup', '直接拾取'], ['chest', '宝箱']],
    },
    {
      key: 'collectType', label: '收集类型', kind: 'select', plain: true,
      hint: '可空；图标内芯表达类型（不影响旧档位 tier）',
      options: [
        ['common_material', '普通材料'], ['rare_material', '稀有材料'], ['core_material', '核心材料'],
        ['weapon', '武器'], ['armor', '防具'], ['accessory', '饰品'],
      ],
    },
    { key: 'count', label: '数量', kind: 'number', min: 1, step: 1 },
    { key: 'ref', label: '引用', kind: 'text' },
    ...refreshFieldSpecs(),
  ],
  label: [
    { key: 'ref', label: '标注文本', kind: 'text' },
  ],
  challenge: [
    {
      key: 'ctype', label: '玩法机关类型', kind: 'select',
      options: [
        ['platforming', '平台跳跃'], ['puzzle', '解谜'], ['chase', '追逐'],
        ['timing', '时机'], ['combo', '连招'],
      ],
    },
    {
      key: 'stage', label: '教学段位', kind: 'select',
      options: [['intro', '引入'], ['practice', '练习'], ['variant', '变式'], ['verify', '验收']],
    },
    { key: 'precursor', label: '前兆', kind: 'text' },
  ],
  // TASK-052 §6.2：NPC 五个字段。全部落 attrs（spec.attr），专用控件直写 —— 不让用户手填键值。
  // 朝向键名 npc_facing（裁决 A1）：顶层平铺字段已有 facing，attrs.facing 会报 MARKER_ATTRS_SHADOW。
  npc: [
    {
      key: 'nrole', label: 'NPC 类别', kind: 'select', attr: 'nrole',
      options: [
        ['guide', '引导'], ['narrative', '叙事'], ['trade', '交易'],
        ['quest', '任务'], ['escort', '护送'], ['ambient', '氛围'],
      ],
    },
    {
      key: 'npc_facing', label: '朝向（度）', kind: 'number', attr: 'npc_facing',
      min: 0, max: 360, step: 15, hint: '0 = +X 轴，逆时针为正；2D / 3D 的朝向箭头按它画',
    },
    {
      key: 'radius', label: '交互半径（cm）', kind: 'number', attr: 'radius',
      min: 50, max: 1000, step: 10, hint: '图上画半径圈；50–1000',
    },
    {
      key: 'reveal', label: '可见方式', kind: 'select', attr: 'reveal',
      options: [['must_see', '必经可见'], ['on_look', '拐进去才见']],
    },
    { key: 'hint', label: '一句话提示', kind: 'text', attr: 'hint', hint: '地面文字与提示条内容' },
  ],
  // TASK-052 §6.3：任务三点。qrole / qid / npc 三个字段同样落 attrs。
  quest: [
    {
      key: 'qrole', label: '任务角色', kind: 'select', attr: 'qrole',
      options: [['giver', '发布'], ['target', '目标'], ['turnin', '交付']],
    },
    { key: 'qname', label: '任务名称', kind: 'text', attr: 'qname', hint: '选填；同一任务编号的三个点共用一个名称' },
    { key: 'qid', label: '任务编号', kind: 'text', attr: 'qid', hint: '同一条任务的三点共用一个' },
    {
      key: 'npc', label: '关联 NPC', kind: 'npc-ref', attr: 'npc',
      hint: '发布 / 交付点必填：只能指到 kind=npc 的标记',
    },
  ],
  // ---------------------------------------------------------------------------
  // TASK-053（批 5 §6）：演出 / 镜头 / 音频，字段全部落 attrs，键名由 spec.attr 固定。
  // 2026-12-23：镜头删臂长 / 俯仰 / 净空，新增可控制与镜头需求；演出与镜头的内容描述统一在
  // marker.note（旧的 attrs.memo 仍由 markerDescriptionOf 合并读出）。
  // ---------------------------------------------------------------------------
  cutscene: [
    {
      key: 'duration', label: '时长（秒）', kind: 'number', attr: 'duration',
      min: 0, max: 600, step: 1, hint: '0–600',
    },
    { key: 'skippable', label: '可跳过', kind: 'boolean', attr: 'skippable' },
  ],
  camera: [
    {
      key: 'cam_facing', label: '朝向（度）', kind: 'number', attr: 'cam_facing',
      min: 0, max: 360, step: 15, hint: '0 = +X 轴，逆时针为正',
    },
    {
      key: 'cam_control', label: '过程中玩家是否可控制', kind: 'select', attr: 'cam_control',
      plain: true, options: [['free', '可控制'], ['locked', '不可控制']],
      hint: '必填：播放这段镜头时玩家能不能自己操作',
    },
    {
      key: 'cam_need', label: '镜头需求', kind: 'text', attr: 'cam_need',
      hint: '必填：写这段临时镜头要让玩家看到什么',
    },
  ],
  audio: [
    {
      key: 'atype', label: '音频类型', kind: 'select', attr: 'atype',
      options: [['ambient', '环境'], ['event', '事件'], ['music', '音乐']],
    },
    {
      key: 'radius', label: '半径（cm）', kind: 'number', attr: 'radius',
      min: 0, max: 10000, step: 100, hint: '0 = 全局；图上画半径圆，颜色按类型分',
    },
    { key: 'memo', label: '备注', kind: 'text', attr: 'memo' },
  ],
  // 2026-12-18：内容新增「交互物」「光源」两类。只注册类型与名称，具体逻辑先不处理。
  interact: [
    { key: 'ref', label: '名称', kind: 'text' },
    ...refreshFieldSpecs(),
  ],
  light: [
    { key: 'ref', label: '名称', kind: 'text' },
  ],
  // 2026-12-22：白盒概念图——引用气泡图的图位；尺寸 / 高度偏移 / 朝向落 attrs（默认值见 shared/concept.js）。
  concept: [
    {
      key: 'concept_bubble', label: '引用的概念图', kind: 'concept-ref', attr: 'concept_bubble',
      hint: '从气泡图里已经挂图的真实气泡中选一个（换图 / 删图跟着走）',
    },
    {
      key: 'concept_width', label: '宽度（米）', kind: 'number', attr: 'concept_width',
      min: 0.1, step: 0.1, hint: '默认 2 米；高度按原图比例自动跟',
    },
    {
      key: 'concept_lift', label: '高度偏移（米）', kind: 'number', attr: 'concept_lift',
      step: 0.1, hint: '底边中点 = 放置点向上这么多；默认 1 米',
    },
    {
      key: 'concept_yaw', label: '朝向（度）', kind: 'number', attr: 'concept_yaw',
      step: 15, hint: '编辑器里的静态摆放朝向；试玩 / 运行时永远面向玩家',
    },
  ],
};

/** note 是所有已注册 kind 通用的可编辑字段（面板单独渲染一行；不放字段表，免得出两个输入框）。 */
const NOTE_FIELD = { key: 'note', label: '备注', kind: 'text' };

/** 镜头 / 演出：两处旧「备注」（attrs.memo 与 marker.note）合并成一个「内容描述」。 */
export const DESCRIPTION_KINDS = Object.freeze(['cutscene', 'camera']);

export function markerDescriptionOf(marker) {
  if (!marker || !DESCRIPTION_KINDS.includes(marker.kind)) return '';
  const attrs = marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs) ? marker.attrs : {};
  const parts = [];
  const memo = attrs.memo == null ? '' : String(attrs.memo).trim();
  const note = marker.note == null ? '' : String(marker.note).trim();
  if (memo) parts.push(memo);
  if (note) parts.push(note);
  return parts.join(' / ');
}

/** 写回合并后的「内容描述」：以后统一存 marker.note；旧 attrs.memo 被这次编辑吸收后移除。 */
export function setMarkerDescription(doc, id, raw) {
  const marker = findMarkerIn(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个标记' };
  if (!DESCRIPTION_KINDS.includes(marker.kind)) return { ok: false, reason: '这个标记类型没有内容描述' };
  const value = raw == null ? '' : String(raw);
  if (value.trim() === '') delete marker.note;
  else marker.note = value;
  if (marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs)) {
    delete marker.attrs.memo;
    if (!Object.keys(marker.attrs).length) delete marker.attrs;
  }
  return { ok: true, value: value.trim() ? value : undefined };
}

/** 某种 kind 的可编辑字段表；未注册 kind 返回空（只出位置与 attrs）。 */
export function markerFieldsOf(kind) {
  return MARKER_FIELD_SPECS[kind] || [];
}

/** 单个字段的规格；不属于该 kind 的字段返回 null（写入口据此拒绝）。 */
export function markerFieldSpec(kind, key) {
  const fields = markerFieldsOf(kind);
  // note 对所有已注册 kind 可写（device 没有平铺字段也要能写备注；未注册 kind 仍只许位置与 attrs）。
  if (key === 'note' && MARKER_KINDS.includes(kind)) return NOTE_FIELD;
  return fields.find((field) => field.key === key) || null;
}

function isScalarValue(value) {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

/** attrs 的值只收标量或标量数组（对象套对象 / 数组套对象都算坏值）。 */
export function isMarkerAttrValue(value) {
  if (isScalarValue(value)) return true;
  if (!Array.isArray(value)) return false;
  return value.every((item) => isScalarValue(item));
}

function markersOf(doc) {
  if (!doc) return null;
  if (!doc.birdseye || typeof doc.birdseye !== 'object') doc.birdseye = { shapes: [], markers: [] };
  if (!Array.isArray(doc.birdseye.markers)) doc.birdseye.markers = [];
  return doc.birdseye.markers;
}

function findMarkerIn(doc, id) {
  const list = markersOf(doc);
  return (list || []).find((marker) => marker && marker.id === id) || null;
}

/** 解析巡逻路线文本「x,y；x,y」→ [[x,y],...]；少于 2 个点返回 null。 */
export function parseMarkerPath(text) {
  if (Array.isArray(text)) {
    const points = text
      .filter((point) => Array.isArray(point) && point.length >= 2)
      .map((point) => [roundTo(Number(point[0])), roundTo(Number(point[1]))])
      .filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]));
    return points.length >= 2 ? points : null;
  }
  const raw = String(text == null ? '' : text);
  const points = [];
  for (const chunk of raw.split(/[;；\n]/)) {
    const part = chunk.trim();
    if (!part) continue;
    const pair = part.split(/[,，\s]+/).map((value) => Number(value));
    if (pair.length < 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) return null;
    points.push([roundTo(pair[0]), roundTo(pair[1])]);
  }
  return points.length >= 2 ? points : null;
}

/** 解析占位尺寸文本「w,d,h」（也收数组）→ [w,d,h] 米；三项都 > 0 才算合法。 */
export function parseMarkerSize(text) {
  const raw = Array.isArray(text)
    ? text.map(Number)
    : String(text == null ? '' : text).replace(/[×xX]/g, ',').split(/[,，\s]+/).filter((part) => part !== '').map(Number);
  if (raw.length !== 3 || !raw.every((n) => Number.isFinite(n) && n > 0)) return null;
  return raw.map((n) => roundTo(n));
}

/** 解析三元组文本「x,y,z」→ [x,y,z]（任意有限数，允许 0 / 负；雾区中心用）；坏值返回 null。 */
export function parseMarkerTriple(text) {
  const raw = Array.isArray(text)
    ? text.map(Number)
    : String(text == null ? '' : text).replace(/[×xX]/g, ',').split(/[,，\s]+/).filter((part) => part !== '').map(Number);
  if (raw.length !== 3 || !raw.every((n) => Number.isFinite(n))) return null;
  return raw.map((n) => roundTo(n));
}

/** 三元组 → 面板输入框文本「x,y,z」。 */
export function formatMarkerTriple(value) {
  if (!Array.isArray(value) || value.length !== 3) return '';
  return value.map((n) => roundTo(Number(n))).join(',');
}

/** 尺寸数组 → 面板输入框文本「w,d,h」。 */
export function formatMarkerSize(size) {
  if (!Array.isArray(size) || size.length !== 3) return '';
  return size.map((n) => roundTo(Number(n))).join(',');
}

/** 路线数组 → 面板输入框文本。 */
export function formatMarkerPath(path) {
  if (!Array.isArray(path)) return '';
  return path
    .filter((point) => Array.isArray(point) && point.length >= 2)
    .map((point) => `${roundTo(Number(point[0]))},${roundTo(Number(point[1]))}`)
    .join('；');
}

const TRIGGER_ONLY_FIELDS = new Set(['summonMethod']);
/** 六档投放点的只读字段：由怪物设计决定，只能通过 linkMarkerToDesign / upsertMonsterDesign 同步。 */
const DESIGN_READONLY_FIELDS = new Set(['tier', 'attackType', 'activePassive', 'bodySize']);
const MONSTER_ONLY_FIELDS = new Set([
  'role', 'attackType', 'duties', 'abilityLockNote', 'group', 'count', 'path', 'patrolMode', 'trigger',
  'encounterId', 'wave', 'size', 'activePassive', 'bodySize', 'refreshCondition',
  'refreshNeed', 'refreshChance', 'facing',
]);

/** 转成触发召唤点的类型切换：清掉只属于怪物的字段，接手（或退出）仇恨组。 */
function switchEncounterTier(doc, marker, value) {
  if (value === TRIGGER_SUMMON_TIER) {
    if (!isTriggerSummon(marker)) {
      if (marker.group) {
        delete marker.group;
        pruneEmptyMonsterGroups(doc);
      }
      if (marker.summonTriggerId) delete marker.summonTriggerId;
      for (const key of MONSTER_ONLY_FIELDS) delete marker[key];
      delete marker.encounterId;
      delete marker.wave;
      delete marker.size;
    }
    marker.tier = TRIGGER_SUMMON_TIER;
    return { ok: true, value: TRIGGER_SUMMON_TIER };
  }
  if (!MONSTER_TIERS.includes(value)) return { ok: false, reason: '档位不在可选值里' };
  if (isTriggerSummon(marker)) {
    // 点改成怪：原来挂在这个点下的整组按“删点”同口径解除；关联线也断掉。
    prepareDeleteTriggerSummon(doc, marker.id);
    removeSummonFromEvents(doc, marker.id);
    delete marker.summonMethod;
  }
  marker.tier = value;
  if (!/^t[0-8]$/.test(String(marker.bodySize || ''))) marker.bodySize = DEFAULT_BODY_SIZE;
  return { ok: true, value };
}

/** 新建标记：只写 id / kind / pos / areaId（+ 可选 note），其余必填字段留空。 */
export function createMarkerAt(doc, opts = {}) {
  const kind = String(opts.kind || '');
  if (!MARKER_KINDS.includes(kind)) return { ok: false, reason: '未注册的标记类型' };
  const list = markersOf(doc);
  if (!list) return { ok: false, reason: '没有关卡数据' };
  const x = Number(opts.x);
  const y = Number(opts.y);
  const z = Number(opts.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return { ok: false, reason: '落点坐标无效' };
  }
  const id = nextMarkerId(doc);
  const marker = {
    id,
    kind,
    pos: [roundTo(x), roundTo(y), roundTo(z)],
    areaId: typeof opts.areaId === 'string' ? opts.areaId : '',
  };
  if (opts.note != null && String(opts.note) !== '') marker.note = String(opts.note);
  list.push(marker);
  if (kind === 'encounter') {
    // 缺省体型是小型体；选“触发召唤”时 switchEncounterTier 会把体型清掉。
    if (opts.tier == null || opts.tier === '') marker.bodySize = DEFAULT_BODY_SIZE;
    else {
      const tierOut = setMarkerField(doc, id, 'tier', opts.tier);
      if (!tierOut.ok) {
        list.pop();
        return tierOut;
      }
    }
    for (const key of ['role', 'ref', 'attackType', 'duties', 'activePassive', 'bodySize',
      'summonMethod', 'path', 'patrolMode', 'trigger', 'facing', 'refreshCondition',
      'refreshNeed', 'refreshChance']) {
      if (opts[key] == null || opts[key] === '') continue;
      const out = setMarkerField(doc, id, key, opts[key]);
      if (!out.ok) {
        list.pop();
        return out;
      }
    }
  }
  return { ok: true, id, marker };
}

export function createTriggerSummonAt(doc, opts = {}) {
  return createMarkerAt(doc, { ...opts, kind: 'encounter', tier: TRIGGER_SUMMON_TIER });
}

/**
 * 改一个平铺字段（只收该 kind 的字段表里的键）。
 * 空值 = 删掉这个键（校验器随后按「缺字段」报 P1），不写空串占位。
 */
export function setMarkerField(doc, id, key, raw) {
  const marker = findMarkerIn(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个标记' };
  const spec = markerFieldSpec(marker.kind, key);
  if (!spec) return { ok: false, reason: '这个字段不属于该标记类型' };
  if (marker.kind === 'encounter') {
    if (isTriggerSummon(marker) && MONSTER_ONLY_FIELDS.has(key)) {
      return { ok: false, reason: '触发召唤点没有怪物属性；把档位改回六档怪物后再改' };
    }
    if (!isTriggerSummon(marker) && TRIGGER_ONLY_FIELDS.has(key)) {
      return { ok: false, reason: '先在档位 / 类型里选“触发召唤”' };
    }
    // 六档投放点的只读字段由设计决定；例外：档位可以切到「触发召唤」（第七个创建选项，不是设计字段）。
    if (isMonsterMarker(marker) && DESIGN_READONLY_FIELDS.has(key)
      && !(key === 'tier' && String(raw) === TRIGGER_SUMMON_TIER)) {
      return { ok: false, reason: 'DESIGN_READONLY' };
    }
  }
  const blank = raw == null || raw === '';
  if (blank) {
    delete marker[key];
    return { ok: true, value: undefined, removed: true };
  }
  if (spec.kind === 'number') {
    const value = Number(raw);
    if (!Number.isFinite(value)) return { ok: false, reason: '要填数字' };
    if (spec.min != null && value < spec.min) return { ok: false, reason: `不能小于 ${spec.min}` };
    marker[key] = value;
    return { ok: true, value };
  }
  if (spec.kind === 'boolean') {
    const value = raw === true || raw === 'true' || raw === 1 || raw === '1';
    marker[key] = value;
    return { ok: true, value };
  }
  if (spec.kind === 'multi') {
    const allowed = spec.options.map(([option]) => option);
    const source = Array.isArray(raw)
      ? raw
      : (typeof raw === 'string' && raw.trim() ? raw.split(/[,，、\s]+/) : []);
    const values = [];
    for (const item of source) {
      const value = String(item).trim();
      if (!value) continue;
      if (!allowed.includes(value)) return { ok: false, reason: '不在可选值里' };
      if (!values.includes(value)) values.push(value);
    }
    if (!values.length) {
      delete marker[key];
      return { ok: true, value: undefined, removed: true };
    }
    marker[key] = values;
    return { ok: true, value: values };
  }
  if (spec.kind === 'select') {
    const value = String(raw);
    const allowed = spec.options.map(([option]) => option);
    if (!allowed.includes(value)) return { ok: false, reason: '不在可选值里' };
    if (key === 'tier' && marker.kind === 'encounter') return switchEncounterTier(doc, marker, value);
    marker[key] = value;
    return { ok: true, value };
  }
  if (spec.kind === 'path') {
    const points = parseMarkerPath(raw);
    if (!points) return { ok: false, reason: '路线至少 2 个航点（x,y；x,y）' };
    marker[key] = points;
    return { ok: true, value: points };
  }
  if (spec.kind === 'size') {
    const size = parseMarkerSize(raw);
    if (!size) return { ok: false, reason: '尺寸要三个 > 0 的数（w,d,h 米）' };
    marker[key] = size;
    return { ok: true, value: size };
  }
  let value = String(raw);
  if (spec.trim) {
    value = value.trim();
    if (!value) {
      delete marker[key];
      return { ok: true, value: undefined, removed: true };
    }
  }
  if (marker.kind === 'encounter' && isTriggerSummon(marker) && key === 'summonMethod') {
    marker[key] = value.trim() ? value : '';
    return { ok: true, value: marker[key] };
  }
  marker[key] = value;
  return { ok: true, value };
}

/**
 * 写巡逻路径（专用编排区 / 画布选点共用）：允许 1 个点（还在编排中，校验会提示至少 2 个），
 * 只保留有效数值点并 round 到 0.01；空数组 = 删掉 path 键（校验器把 [] 当坏值）。
 * 与 setMarkerField('path', ...) 旧入口分工：那条仍按老口径只收 ≥2 个点、保留旧行为。
 */
export function setMarkerPatrolPath(doc, id, points) {
  const marker = findMarkerIn(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个标记' };
  if (!markerFieldSpec(marker.kind, 'path')) return { ok: false, reason: '这个标记类型没有巡逻路径' };
  if (!Array.isArray(points)) return { ok: false, reason: '巡逻路径要一组 [x,y] 航点' };
  const path = normalizePatrolPath(points);
  if (points.length && !path.length) return { ok: false, reason: '没有有效的航点（要数值 x,y）' };
  if (!path.length) {
    delete marker.path;
    return { ok: true, value: undefined, removed: true };
  }
  marker.path = path;
  return { ok: true, value: path };
}

// ---------------------------------------------------------------------------
// TASK-052：NPC / 任务字段走 attrs，但读写由专用控件驱动（键名由 spec 固定，用户不手填）。
// 与通用的 setMarkerAttrs 分工：那条是「自由键值」，这条只认字段表里声明过的 attr 键，
// 并按 spec.kind 校验（number 范围 / select 枚举 / 文本）。空值 = 删键（校验器随后报缺字段）。
// ---------------------------------------------------------------------------

function markerAttrsObject(marker) {
  if (!marker) return {};
  const attrs = marker.attrs;
  return attrs && typeof attrs === 'object' && !Array.isArray(attrs) ? attrs : {};
}

/** 读一个 attrs 专用字段（没有就是 undefined）。 */
export function markerAttrFieldValue(marker, key) {
  return markerAttrsObject(marker)[key];
}

/** 这个 kind 的字段表里，attr 键为 key 的字段规格；没有返回 null。 */
export function markerAttrFieldSpec(kind, key) {
  return markerFieldsOf(kind).find((field) => field.attr === key) || null;
}

/** 写一个 attrs 专用字段：只收该 kind 字段表里声明过的 attr 键，按 spec 校验；空值 = 删键。 */
export function setMarkerAttrField(doc, id, key, raw) {
  const marker = findMarkerIn(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个标记' };
  const spec = markerAttrFieldSpec(marker.kind, String(key == null ? '' : key));
  if (!spec) return { ok: false, reason: '这个字段不属于该标记类型' };
  if (!marker.attrs || typeof marker.attrs !== 'object' || Array.isArray(marker.attrs)) marker.attrs = {};
  const name = spec.attr;
  const blank = raw == null || raw === '';
  if (blank) {
    delete marker.attrs[name];
    if (name === 'qname') syncQuestName(doc, marker, '');
    return { ok: true, value: undefined, removed: true };
  }
  if (spec.kind === 'number') {
    const value = Number(raw);
    if (!Number.isFinite(value)) return { ok: false, reason: '要填数字' };
    if (spec.min != null && value < spec.min) return { ok: false, reason: '不能小于 ' + spec.min };
    if (spec.max != null && value > spec.max) return { ok: false, reason: '不能大于 ' + spec.max };
    marker.attrs[name] = value;
    return { ok: true, value };
  }
  if (spec.kind === 'select') {
    const value = String(raw);
    const allowed = spec.options.map(([option]) => option);
    if (!allowed.includes(value)) return { ok: false, reason: '不在可选值里' };
    marker.attrs[name] = value;
    return { ok: true, value };
  }
  // 批 5（TASK-053 §12-A4）：布尔 / 尺寸 / 三元组几种值型也走专用控件，别让用户拼 JSON。
  if (spec.kind === 'boolean') {
    const value = raw === true || raw === 'true' || raw === 1 || raw === '1';
    marker.attrs[name] = value;
    return { ok: true, value };
  }
  if (spec.kind === 'size') {
    const size = parseMarkerSize(raw);
    if (!size) return { ok: false, reason: '尺寸要三个 > 0 的数（w,d,h 米）' };
    marker.attrs[name] = size;
    return { ok: true, value: size };
  }
  if (spec.kind === 'vec3') {
    const triple = parseMarkerTriple(raw);
    if (!triple) return { ok: false, reason: '要三个数（x,y,z 米）' };
    marker.attrs[name] = triple;
    return { ok: true, value: triple };
  }
  const text = String(raw).trim();
  if (!text) {
    delete marker.attrs[name];
    if (name === 'qname') syncQuestName(doc, marker, '');
    return { ok: true, value: undefined, removed: true };
  }
  marker.attrs[name] = text;
  if (name === 'qname') syncQuestName(doc, marker, text);
  return { ok: true, value: text };
}

/** 任务名称（qname，选填）：同一任务编号（qid）的几个任务点共用一个名称。 */
function syncQuestName(doc, marker, name) {
  if (!marker || marker.kind !== 'quest') return;
  const qid = String(markerAttrsObject(marker).qid || '').trim();
  if (!qid) return;
  for (const other of markersOf(doc) || []) {
    if (!other || other === marker || other.kind !== 'quest') continue;
    const attrs = markerAttrsObject(other);
    if (String(attrs.qid || '').trim() !== qid) continue;
    if (name) {
      if (!other.attrs || typeof other.attrs !== 'object' || Array.isArray(other.attrs)) other.attrs = {};
      other.attrs.qname = name;
    } else if (other.attrs && typeof other.attrs === 'object' && !Array.isArray(other.attrs)) {
      delete other.attrs.qname;
    }
  }
}

/** 写一个扩展字段：键名必须小写、非空；值只收标量或标量数组。 */
export function setMarkerAttrs(doc, id, key, raw) {
  const marker = findMarkerIn(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个标记' };
  const name = String(key == null ? '' : key).trim();
  if (!name) return { ok: false, reason: '键名不能为空' };
  if (name !== name.toLowerCase()) return { ok: false, reason: '键名必须小写' };
  let value = raw;
  if (typeof value === 'string') {
    const text = value.trim();
    if (text === '') return { ok: false, reason: '值不能为空' };
    const lowered = text.toLowerCase();
    if (lowered === 'true' || lowered === 'false') value = lowered === 'true';
    else if (Number.isFinite(Number(text)) && text !== '') value = Number(text);
    else {
      try {
        const parsed = JSON.parse(text);
        value = parsed;
      } catch {
        value = text;
      }
    }
  }
  if (!isMarkerAttrValue(value)) {
    return { ok: false, reason: '值只能是标量或标量数组' };
  }
  if (!marker.attrs || typeof marker.attrs !== 'object' || Array.isArray(marker.attrs)) marker.attrs = {};
  marker.attrs[name] = value;
  return { ok: true, value };
}

/** 删一个扩展字段；删空后保留空的 attrs 对象（校验器认空对象）。 */
export function removeMarkerAttr(doc, id, key) {
  const marker = findMarkerIn(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个标记' };
  const name = String(key == null ? '' : key);
  if (!marker.attrs || typeof marker.attrs !== 'object' || Array.isArray(marker.attrs)) {
    return { ok: false, reason: '没有扩展字段' };
  }
  if (!Object.prototype.hasOwnProperty.call(marker.attrs, name)) {
    return { ok: false, reason: '没有这个扩展字段' };
  }
  delete marker.attrs[name];
  return { ok: true };
}

/** 点是否落在框里（框选标记用；rect = { x0, x1, y0, y1 } 世界米）。 */
export function markerInRect(pos, rect) {
  if (!Array.isArray(pos) || pos.length !== 3 || !rect) return false;
  return pos[0] >= rect.x0 && pos[0] <= rect.x1 && pos[1] >= rect.y0 && pos[1] <= rect.y1;
}

/** attrs 列表（键排序，右栏一行一条）。 */
export function markerAttrRows(marker) {
  const attrs = marker && marker.attrs;
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return [];
  return Object.keys(attrs).sort().map((key) => ({ key, value: attrs[key] }));
}

// ---------------------------------------------------------------------------
// TASK-059（光源批 1）：照明设施（kind=light）专用字段与壁灯贴墙吸附。
// 口径：字段全部落 attrs（ltype / lstyle / rot / host / lintensity / lcolor / lrange）；
// 类型与样式清单只读 light-types.json（light-types.js）；不往 MARKER_FIELD_SPECS 里塞
// 带 attr 的平铺字段表（那会绕开既有字段表合同测试）。
// ---------------------------------------------------------------------------

function lightAttrs(marker) {
  const attrs = marker && marker.attrs;
  return attrs && typeof attrs === 'object' && !Array.isArray(attrs) ? attrs : {};
}

function ensureLightAttrs(marker) {
  if (!marker.attrs || typeof marker.attrs !== 'object' || Array.isArray(marker.attrs)) marker.attrs = {};
  return marker.attrs;
}

function roundLight(value, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(Number(value) * factor) / factor;
}

function parseLightColor(raw) {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number);
    if (nums.length !== 3 || !nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 255)) return null;
    return nums.map((n) => Math.round(n));
  }
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  const nums = text.split(/[,，\s]+/).filter((part) => part !== '').map(Number);
  if (nums.length !== 3 || !nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 255)) return null;
  return nums.map((n) => Math.round(n));
}

function lightDefaultStyleOf(marker) {
  const attrs = lightAttrs(marker);
  const typeId = typeof attrs.ltype === 'string' ? attrs.ltype : '';
  const styleId = typeof attrs.lstyle === 'string' ? attrs.lstyle : '';
  if (styleId && lightStyleOf(typeId, styleId)) return lightStyleOf(typeId, styleId);
  return lightMountOf(typeId) === 'wall' ? null : defaultLightStyle(typeId);
}

/** 右栏「照明设施」字段规格（下拉选项 / 默认占位值都从类型表现算，界面不硬编码清单）。 */
export function lightFieldSpecs(marker) {
  if (!marker || marker.kind !== 'light') return [];
  const attrs = lightAttrs(marker);
  const typeId = typeof attrs.ltype === 'string' ? attrs.ltype : '';
  const typeRow = lightTypeOf(typeId);
  const styleRow = lightDefaultStyleOf(marker);
  const light = (styleRow && styleRow.light) || null;
  const specs = [
    {
      key: 'ltype', attr: 'ltype', label: '类型', kind: 'select',
      options: lightTypeOptions(),
      hint: '必填；类型清单来自照明类型表',
    },
    {
      key: 'lstyle', attr: 'lstyle', label: '样式', kind: 'select',
      options: lightStyleOptions(typeId),
      hint: typeRow && typeRow.mount === 'wall' ? '壁灯必填样式' : '可空（缺省 default）',
    },
    {
      key: 'rot', attr: 'rot', label: '朝向（度）', kind: 'number',
      min: 0, max: 360, step: 15,
      hint: '0 = +X 轴，逆时针为正；壁灯吸附时按墙面朝向自动写入',
    },
  ];
  if (typeRow && typeRow.mount === 'wall') {
    specs.push({
      key: 'host', attr: 'host', label: '贴墙宿主', kind: 'readonly',
      hint: '吸附结果：宿主 / 面 / 分段 / 位置；未吸附会报 LIGHT_HOST_MISSING',
    });
  }
  specs.push(
    {
      key: 'lintensity', attr: 'lintensity', label: '亮度（cd）', kind: 'number',
      min: 0, step: 1,
      placeholder: light ? '默认 ' + light.intensityCd : '留空 = 类型表默认',
      hint: '留空 = 用类型表默认',
    },
    {
      key: 'lcolor', attr: 'lcolor', label: '颜色（r,g,b）', kind: 'text',
      placeholder: light ? '默认 ' + light.color.join(',') : '留空 = 类型表默认',
      hint: '0–255 三个数，逗号分隔；留空 = 用类型表默认',
    },
    {
      key: 'lrange', attr: 'lrange', label: '照射范围（米）', kind: 'number',
      min: 0, step: 0.5,
      placeholder: light ? '默认 ' + light.rangeM : '留空 = 类型表默认',
      hint: '留空 = 用类型表默认',
    },
  );
  return specs;
}

/** 读光源字段当前值（attrs；host 返回可读文案）。 */
export function lightFieldValue(marker, key) {
  const attrs = lightAttrs(marker);
  if (key === 'host') {
    const host = parseLightHost(attrs.host);
    if (!host) return '';
    return host.tool + ' · ' + host.side + (host.seg ? ':' + host.seg : '') + ' · t=' + roundLight(host.t, 4);
  }
  const value = attrs[key];
  if (key === 'lcolor') return Array.isArray(value) ? value.join(',') : (value == null ? '' : String(value));
  return value == null ? '' : value;
}

/** 壁灯贴墙吸附（复用 findDoorHost 口径）：吸上写 attrs.host / attrs.rot 并贴齐墙面；吸不上清空 host。 */
export function snapLightHost(doc, marker) {
  if (!doc || !marker || marker.kind !== 'light') return { ok: true, host: null };
  const attrs = ensureLightAttrs(marker);
  if (lightMountOf(attrs.ltype) !== 'wall') {
    delete attrs.host;
    return { ok: true, host: null };
  }
  const pos = Array.isArray(marker.pos) ? marker.pos.map(Number) : [];
  if (pos.length !== 3 || !pos.every((n) => Number.isFinite(n))) return { ok: true, host: null };
  const hit = findWallMount(doc, [pos[0], pos[1]], { width: 0.2 });
  if (!hit) {
    delete attrs.host;
    return { ok: true, host: null };
  }
  attrs.host = [String(hit.tool), String(hit.side), Number(hit.seg) || 0, roundLight(hit.t, 4)];
  attrs.rot = hit.rot;
  marker.pos = [roundLight(hit.point[0]), roundLight(hit.point[1]), pos[2]];
  return { ok: true, host: attrs.host };
}

/** 写一个光源专用字段（值落 attrs）；空值 = 删键（校验器随后报缺字段）。 */
export function setMarkerLightField(doc, id, key, raw) {
  const marker = findMarkerIn(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个标记' };
  if (marker.kind !== 'light') return { ok: false, reason: '只有光源标记有这个字段' };
  const attrs = ensureLightAttrs(marker);
  const blank = raw == null || raw === '';
  if (key === 'ltype') {
    if (blank) {
      delete attrs.ltype;
      delete attrs.lstyle;
      delete attrs.host;
      return { ok: true, value: undefined, removed: true };
    }
    const value = String(raw);
    const row = lightTypeOf(value);
    if (!row) return { ok: false, reason: '类型不在照明类型表里' };
    attrs.ltype = row.type;
    const style = typeof attrs.lstyle === 'string' ? attrs.lstyle : '';
    if (style && !lightStyleOf(row.type, style)) delete attrs.lstyle;
    if (row.mount === 'wall') snapLightHost(doc, marker);
    else delete attrs.host;
    return { ok: true, value: row.type };
  }
  if (key === 'lstyle') {
    const typeId = typeof attrs.ltype === 'string' ? attrs.ltype : '';
    if (!lightTypeOf(typeId)) return { ok: false, reason: '先选类型，再选样式' };
    if (blank) {
      delete attrs.lstyle;
      return { ok: true, value: undefined, removed: true };
    }
    const value = String(raw);
    if (!lightStyleOf(typeId, value)) return { ok: false, reason: '样式不在该类型的样式清单里' };
    attrs.lstyle = value;
    if (lightMountOf(typeId) === 'wall') snapLightHost(doc, marker);
    return { ok: true, value };
  }
  if (key === 'rot') {
    if (blank) {
      delete attrs.rot;
      return { ok: true, value: undefined, removed: true };
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return { ok: false, reason: '要填数字（度）' };
    const value = roundLight(((n % 360) + 360) % 360, 2);
    attrs.rot = value;
    return { ok: true, value };
  }
  if (key === 'lintensity' || key === 'lrange') {
    if (blank) {
      delete attrs[key];
      return { ok: true, value: undefined, removed: true };
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return { ok: false, reason: '不能小于 0' };
    const value = roundLight(n, 3);
    attrs[key] = value;
    return { ok: true, value };
  }
  if (key === 'lcolor') {
    if (blank) {
      delete attrs.lcolor;
      return { ok: true, value: undefined, removed: true };
    }
    const color = parseLightColor(raw);
    if (!color) return { ok: false, reason: '颜色要三个 0–255 的数（r,g,b）' };
    attrs.lcolor = color;
    return { ok: true, value: color };
  }
  if (key === 'host') return { ok: false, reason: '贴墙宿主由吸附自动写入' };
  return { ok: false, reason: '这个字段不属于光源' };
}

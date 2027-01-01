// level.json → 场景模型。这是唯一的转换入口：2D、3D、面板都只读这个模型。
// 纯函数，不依赖 DOM / Electron，可直接被 node --test 调用。

import { aabbCenter, aabbSize, footprintArea, unionAabb, pointInAabb } from './geometry.js';
import { bandsOfDoc, bandIndexForZ } from './flow-bands.js';
import {
  NONE_CLASS, OTHER_CLASS, PLACEHOLDER_CLASS_NAMES, kindClassMap,
  classOfKind, styleOf, colorOf, labelOf, unregisteredMarkers, tierSizeOf, tierSizesOf,
} from './registry.js';
import {
  guideCategoriesOf, guidesOf, guideProblems, guideVerdictOf, guideDevStatusOf, guideAreaId, guideRed,
  guideChildrenOf, guideLinksOf, guideRouteBindingOf,
} from './guides.js';
import { protoBlock } from './prototypes.js';
import { resolveSunlight } from './sunlight.js';
import {
  DUTY_VALUES, activePassiveLabel, activePassiveOf, bodySizeOf, isLinkedMarker, isMonsterMarker,
  isTriggerSummon, monsterDesignsOf, monsterFootprintOf,
} from './monster-rules.js';

export const SHAPE_KINDS = [
  'floor', 'wall', 'ramp', 'stair', 'platform',
  'bridge', 'doorway', 'window', 'railing', 'prop',
  'door', 'cylinder', 'cone', 'cube', 'porch', 'ledge', 'cut',
  // 2026-12-18（TASK-058 批 1）：山体工具物化出来的 shape（整块挡人、不可走）
  'mountain',
  // 2026-12-16：天花板不在工作台手搭，输出到引擎时按每个房间生成（见 build_package）
  'ceiling',
];

export const MARKER_KINDS = [
  'spawn', 'checkpoint', 'respawn', 'encounter', 'collect', 'label', 'challenge',
  // TASK-052：NPC（六类，不挡路、不进六档）与任务三点（发布 / 目标 / 交付）
  'npc', 'quest',
  // TASK-053（批 5）：演出 / 镜头 / 音频（潜行 / 遮挡 / 雾区已移除）
  'cutscene', 'camera', 'audio',
  // 2026-12-18：内容里新增两类（只注册类型，不接交互 / 光照逻辑）
  'interact', 'light',
  // 2026-12-22：白盒「概念图」——引用气泡图里挂的气氛参考图，按内容标记存放
  'concept',
];

/** 关卡数据的 schema；标尺规格 / 构建包 / 状态文件都是别的 schema，不能当关卡打开。 */
export const LEVEL_SCHEMA = 'level-whitebox/1';

export function isLevelDoc(doc) {
  return Boolean(doc) && typeof doc === 'object' && !Array.isArray(doc) && doc.schema === LEVEL_SCHEMA;
}

/** 与 scripts/gen_plan.py / UE 图例同口径的兜底色（level.json 没写 legend 时用）。
 *
 *  口径（2026-12-12 换成常用白盒方案）：**结构走中性灰，明度编码通行性**——
 *  能走的越亮（可走面近白暖灰 → 窄檐 → 桥），挡人的越暗（墙 → 栏杆 → 占位物）；
 *  颜色只留给三类功能件：门洞 / 窗（青，通行与视觉开口）、装饰门（灰褐，不可交互；能开合的门走机关线）/ 门廊。
 *  坡道 / 楼梯单独一档暖沙色（表示"往上走"）。不再给每类一个饱和色。 */
export const DEFAULT_LEGEND = {
  floor: '#dedbd3',
  wall: '#737d88',
  doorway: '#3f8f9c',
  window: '#79a8b8',
  ramp: '#d2c2a5',
  stair: '#b3a384',
  platform: '#eae7e1',
  bridge: '#c6cfd8',
  railing: '#5a636d',
  prop: '#49515a',
  door: '#8A7B6E',
  cylinder: '#6b757f',
  cone: '#555e68',
  cube: '#616b75',
  porch: '#8a7a64',
  ledge: '#cdc8bf',
  cut: '#e07a5f',
  // 山 = 中性暗灰（挡人的暗，与「能走的亮、挡人的暗」同口径；TASK-058 §6-4）
  mountain: '#4b5158',
  ceiling: '#aab1ba',
};

/** 视图显示默认值：只影响工作台 2D / 3D 画法，不参与引擎构建。
 *  这些值可以被 level.json 的 `view` 覆盖（见 viewAppearance）。 */
export const DEFAULT_VIEW = {
  overlay: {
    area: { color: '#6fa8ff', opacity2d: 0.03, opacity3d: 0.08 },
    scene: { color: '#d1a24a', opacity2d: 0.02, opacity3d: 0.07 },
    component: { color: '#59c2d9', opacity2d: 0.04, opacity3d: 0.1 },
    other: { color: '#8b98a8', opacity2d: 0.02, opacity3d: 0.06 },
  },
};

/** 构件的默认填充不透明度：2D 走填充色，3D 走实体材质。 */
export const DEFAULT_SHAPE_OPACITY = { '2d': 0.44, '3d': 1 };

/** 2D「平面」画法沿用原来的淡填充：默认 0.44 × 0.6 ≈ 0.26。 */
export const PLAN_STYLE_OPACITY_RATIO = 0.6;

export const MARKER_STYLE = {
  spawn: { color: '#3ddc84', shape: 'tri' },
  checkpoint: { color: '#4aa3ff', shape: 'circle' },
  // 2026-12-17 晚：复活点与出生点 / 存档点分开，橙红星形一眼认得出来
  respawn: { color: '#ff9f43', shape: 'star' },
  encounter: { color: '#ff5d5d', shape: 'diamond' },
  collect: { color: '#ffd166', shape: 'square' },
  label: { color: '#c9d6e8', shape: 'circle' },
  challenge: { color: '#59c2d9', shape: 'hex' },
  // TASK-052：NPC 用青绿空心圆（与「场景」锥形、敌人菱形都不同）；任务点用琥珀六边形
  npc: { color: '#4fd1a5', shape: 'circle' },
  quest: { color: '#f0a63c', shape: 'hex' },
  // TASK-053（批 5）：演出紫 / 镜头薄荷绿 / 音频亮黄。
  // 字形沿用既有几种（颜色区分）；扇形、圆环、体积由各自的绘制层画，不靠字形。
  cutscene: { color: '#a77bff', shape: 'star' },
  camera: { color: '#59e0a0', shape: 'gate' },
  audio: { color: '#e8e05a', shape: 'circle' },
  // 2026-12-18：交互物 / 光源（只注册类型，具体逻辑先不处理）
  interact: { color: '#ff8fb3', shape: 'square' },
  light: { color: '#ffd76a', shape: 'star' },
  concept: { color: '#8ec5ff', shape: 'image' },
};

/** 批 5 保留的三类（TASK-053）：占位体积按内容形态给，不走类级固定尺寸。 */
export const BATCH5_CLASSES = Object.freeze(['cutscene', 'camera', 'audio']);

// ---------------------------------------------------------------------------
// 三类占位（机关 / 敌人 / 场景）：类表唯一源 = scripts/content-classes.json（Python / JS 同一份，
// registry.js 在构建期内联）。这里只把注册表派生成老名字；分档颜色表（敌人六档 / 收集四档 /
// 场景三类）原样保留在下方，继续由跨语言测试锁。
// ---------------------------------------------------------------------------
export const PLACEHOLDER_CLASS = kindClassMap();

export const PLACEHOLDER_STYLE = Object.fromEntries(
  PLACEHOLDER_CLASS_NAMES.map((name) => {
    const style = styleOf(name);
    return [name, { shape: style.shape, size: style.size, label: labelOf(name) }];
  }),
);

export const PLACEHOLDER_COLOR = Object.fromEntries(
  PLACEHOLDER_CLASS_NAMES.map((name) => [name, colorOf(name)]),
);

export const ENEMY_TIER_COLOR = {
  core_boss: '#d32f2f',
  boss: '#e2562b',
  elite: '#ef7a1a',
  strong: '#f2c026',
  normal: '#9aa7b8',
  weak: '#5b6b85',
};

export const COLLECT_TIER_COLOR = {
  misc: '#8fa6bd',
  important: '#3f8fe0',
  core: '#e8c14c',
  key: '#3ddc84',
};

/** 任务三点的配色（TASK-052）：发布 / 目标 / 交付一眼分得开；2D 与 3D 都读这一份。 */
export const QUEST_ROLE_COLOR = {
  giver: '#f0a63c',
  target: '#e2562b',
  turnin: '#3fa7f0',
};

/** 注册表里的类名；none 与未注册都返回 ''（未注册的兜底由 placeholdersFromMarkers 负责）。 */
export function placeholderClass(kind) {
  const className = classOfKind(kind);
  return className === NONE_CLASS ? '' : className;
}

/** 未注册类型 → 'other' 兜底；none 与空 kind 不兜底。 */
function placeholderFallback(kind) {
  return typeof kind === 'string' && kind && !classOfKind(kind) ? OTHER_CLASS : '';
}

export function placeholderColor(marker, klass) {
  const kind = (marker && marker.kind) || '';
  const tier = (marker && marker.tier) || '';
  if (klass === 'enemy') return ENEMY_TIER_COLOR[tier] || PLACEHOLDER_COLOR.enemy;
  if (kind === 'collect') return COLLECT_TIER_COLOR[tier] || PLACEHOLDER_COLOR.scene;
  return PLACEHOLDER_COLOR[klass] || colorOf(klass) || '';
}

/** 与 python `build_package.placeholder_spec()` 对齐的整表（跨语言测试用）。 */
export function placeholderSpec() {
  return {
    classes: { ...PLACEHOLDER_CLASS },
    style: Object.fromEntries(Object.entries(PLACEHOLDER_STYLE).map(([k, v]) => [k, { shape: v.shape, size: [...v.size] }])),
    color: { ...PLACEHOLDER_COLOR },
    enemyTier: { ...ENEMY_TIER_COLOR },
    enemyTierSizes: tierSizesOf('enemy'),
    collectTier: { ...COLLECT_TIER_COLOR },
  };
}

/** 合法的 [w, d, h]（三项都是正有限数）原样返回；否则 null。 */
function positiveTriple(value) {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const nums = value.map(Number);
  if (!nums.every((n) => Number.isFinite(n) && n > 0)) return null;
  return nums;
}

/** 占位尺寸回退链（§6.3）：marker.size → 注册表按档位 tierSizes → 类级 size。 */
export function placeholderSize(marker, klass, style) {
  if (klass === 'enemy' && (!marker || marker.tier !== 'trigger_summon')) {
    return monsterFootprintOf({ tier: marker && marker.tier, bodySize: marker && marker.bodySize });
  }
  const own = positiveTriple(marker && marker.size);
  if (own) return own;
  const tier = tierSizeOf(klass, marker && marker.tier);
  if (tier) return [...tier];
  const base = (style || styleOf(klass)).size || [0, 0, 0];
  return base.map(Number);
}

/** 批 5 保留三类的占位尺寸（米）：尺寸跟数据走，别用类级固定值。
 *  camera → 臂长 × 臂长 × 净空；audio / cutscene → 类级尺寸（点状内容）。
 *  与 scripts/build_package.py 的 placeholder_size 同一套回退：读不到就退回类级 size。 */
export function batch5PlaceholderSize(marker, klass, baseSize) {
  const base = Array.isArray(baseSize) && baseSize.length === 3 ? baseSize.map(Number) : [1, 1, 1];
  const attrs = marker && marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs)
    ? marker.attrs : {};
  const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
  if (klass === 'camera') {
    const arm = num(attrs.arm);
    const clearance = num(attrs.clearance);
    if (arm != null && arm > 0) {
      const side = Math.max(arm / 100, 0.5);
      return [side, side, clearance != null && clearance > 0 ? clearance / 100 : base[2]];
    }
    return base;
  }
  return base;
}

/** markers → 三类占位。纯派生：不改 level.json，只给 3D 与图例用。 */
export function placeholdersFromMarkers(markers) {
  const out = [];
  for (const marker of markers || []) {
    if (isTriggerSummon(marker)) continue;
    const klass = placeholderClass(marker.kind) || placeholderFallback(marker.kind);
    if (!klass) continue;
    const pos = marker.pos || [];
    if (pos.length !== 3) continue;
    const style = PLACEHOLDER_STYLE[klass] || styleOf(klass);
    // 未注册类型：类名走 other，label 保留 marker 的 kind 原文（与 build_package 同口径）
    const labelClass = klass === OTHER_CLASS ? (marker.kind || '') : klass;
    out.push({
      id: marker.id,
      klass,
      kind: marker.kind,
      areaId: marker.areaId || '',
      pos: [pos[0], pos[1], pos[2]],
      // 批 5 六类的体积跟数据走（视野锥包围盒 / 遮挡体积 / 雾体积 / 相机臂），其余类走档位回退链
      size: BATCH5_CLASSES.includes(klass)
        ? batch5PlaceholderSize(marker, klass, placeholderSize(marker, klass, style))
        : placeholderSize(marker, klass, style),
      shape: style.shape,
      color: placeholderColor(marker, klass),
      label: `${marker.areaId || ''}_PH_${labelClass}_${marker.id}`.replace(/^_/, ''),
      tier: marker.tier || '',
      role: marker.role || '',
      ctype: marker.ctype || '',
    });
  }
  out.sort((a, b) => `${a.areaId}|${a.klass}|${a.id}`.localeCompare(`${b.areaId}|${b.klass}|${b.id}`));
  return out;
}

function toHex(channel) {
  const v = Math.max(0, Math.min(1, Number(channel)));
  return Math.round(v * 255).toString(16).padStart(2, '0');
}

export function colorToHex(value) {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
  if (Array.isArray(value) && value.length === 3) return `#${toHex(value[0])}${toHex(value[1])}${toHex(value[2])}`;
  return null;
}

/** #rrggbb → 0–1 三分量（写回 level.json 的规范格式）。 */
export function hexToRgbParts(hex) {
  const value = colorToHex(hex);
  if (!value) return null;
  return [1, 3, 5].map((start) => Math.round((Number.parseInt(value.slice(start, start + 2), 16) / 255) * 10000) / 10000);
}

function clampOpacity(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
}

/** 关卡里的视图外观：缺字段 / 坏值都退回 DEFAULT_VIEW，颜色统一成 #rrggbb。 */
export function viewAppearance(doc) {
  const raw = (doc && doc.view) || {};
  const rawOverlay = (raw.overlay && typeof raw.overlay === 'object') ? raw.overlay : {};
  const overlay = {};
  for (const kind of ['area', 'scene', 'component', 'other']) {
    const fallback = DEFAULT_VIEW.overlay[kind];
    const entry = (rawOverlay[kind] && typeof rawOverlay[kind] === 'object') ? rawOverlay[kind] : {};
    overlay[kind] = {
      color: colorToHex(entry.color) || fallback.color,
      opacity2d: clampOpacity(entry.opacity2d, fallback.opacity2d),
      opacity3d: clampOpacity(entry.opacity3d, fallback.opacity3d),
    };
  }
  return { overlay };
}

/** 构件颜色 + 透明度：颜色来自 legend（缺省 DEFAULT_LEGEND），透明度缺省 0.44 / 1。 */
export function legendStyles(doc) {
  const colors = legendColors(doc);
  const legend = (doc && doc.legend) || {};
  const out = {};
  for (const kind of SHAPE_KINDS) {
    const entry = (legend[kind] && typeof legend[kind] === 'object') ? legend[kind] : {};
    out[kind] = {
      color: colors[kind],
      opacity2d: clampOpacity(entry.opacity2d, DEFAULT_SHAPE_OPACITY['2d']),
      opacity3d: clampOpacity(entry.opacity3d, DEFAULT_SHAPE_OPACITY['3d']),
    };
  }
  return out;
}

/** 2D / 3D 构件填充不透明度：`view` 参数是 '2d' 或 '3d'。 */
export function shapeOpacity(model, kind, view) {
  const key = view === '3d' ? 'opacity3d' : 'opacity2d';
  const entry = model && model.legendStyle && model.legendStyle[kind];
  return clampOpacity(entry && entry[key], DEFAULT_SHAPE_OPACITY[view === '3d' ? '3d' : '2d']);
}

/** 把颜色写回 legend：颜色存 0–1 三分量，透明度写在同一条目上（引擎只读 color）。 */
export function applyLegendAppearance(doc, styles) {
  if (!doc || typeof doc !== 'object') return false;
  if (!doc.legend || typeof doc.legend !== 'object') doc.legend = {};
  for (const kind of SHAPE_KINDS) {
    const entry = styles && styles[kind];
    if (!entry) continue;
    const prev = (doc.legend[kind] && typeof doc.legend[kind] === 'object') ? doc.legend[kind] : {};
    const color = hexToRgbParts(entry.color);
    const next = { ...prev };
    if (color) next.color = color;
    next.opacity2d = clampOpacity(entry.opacity2d, DEFAULT_SHAPE_OPACITY['2d']);
    next.opacity3d = clampOpacity(entry.opacity3d, DEFAULT_SHAPE_OPACITY['3d']);
    doc.legend[kind] = next;
  }
  return true;
}

/** 把参考层外观写回 level.json 的 `view`。颜色同样存 0–1 三分量。 */
export function applyViewAppearance(doc, appearance) {
  if (!doc || typeof doc !== 'object') return false;
  const normalized = viewAppearance({ view: appearance });
  const encode = (entry) => ({
    color: hexToRgbParts(entry.color) || [1, 1, 1],
    opacity2d: entry.opacity2d,
    opacity3d: entry.opacity3d,
  });
  doc.view = {
    overlay: Object.fromEntries(Object.entries(normalized.overlay).map(([kind, entry]) => [kind, encode(entry)])),
  };
  return true;
}

/** legend 一份两用：2D/3D 与引擎适配器取同一张表。 */
export function legendColors(doc) {
  const out = { ...DEFAULT_LEGEND };
  const legend = (doc && doc.legend) || {};
  for (const [kind, entry] of Object.entries(legend)) {
    const hex = colorToHex(entry && entry.color);
    if (hex) out[kind] = hex;
  }
  return out;
}

export function legendLabels(doc) {
  const out = {};
  const legend = (doc && doc.legend) || {};
  for (const [kind, entry] of Object.entries(legend)) {
    if (entry && typeof entry.label === 'string' && entry.label) out[kind] = entry.label;
  }
  return out;
}

/** metrics 是厘米，模型里一律换成米（渲染与构建包都用米）。 */
export function metricsMeters(doc) {
  const m = (doc && doc.metrics) || {};
  const r = Number(m.capsuleRadius ?? 42) / 100;
  const hh = Number(m.capsuleHalfHeight ?? 96) / 100;
  return {
    capsuleRadius: r,
    capsuleHalfHeight: hh,
    capsuleHeight: hh * 2,
    capsuleDiameter: r * 2,
    walkSpeed: Number(m.walkSpeed ?? 600) / 100,
    runSpeed: Number(m.runSpeed ?? 900) / 100,
    jumpZ: Number(m.jumpZ ?? 420) / 100,
    gravity: Number(m.gravity ?? -1960) / 100,
    maxStep: Number(m.maxStep ?? 45) / 100,
    maxSlopeDeg: Number(m.maxSlopeDeg ?? 44),
    cameraArm: Number(m.cameraArm ?? 300) / 100,
  };
}

function validZ(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 楼层：流程图节点的**手填高度区间**说了算（第 k 条带 = kF，区间即该层的 z 范围）。
 *  一条手填区间都没有（老工程 / 还没在流程图填高度）时退回 areas 的 z 聚类：
 *  `areas[].floors[].z` 优先，缺省用区域 aabb 的 zmin。 */
export function deriveLevels(doc, bands) {
  const list = Array.isArray(bands) ? bands : bandsOfDoc(doc);
  if (list.length) {
    return list.map((band, index) => ({
      index,
      z: Number(band.min),
      zmax: Number(band.max),
      name: band.layer || `${index + 1}F`,
    }));
  }
  const areas = (doc && doc.areas) || [];
  const byZ = new Map();
  const add = (z, name) => {
    if (!validZ(z)) return;
    const key = Math.round(z * 100);
    const prev = byZ.get(key);
    if (!prev || (!prev.name && name)) byZ.set(key, { z, name: name || (prev && prev.name) || '' });
  };
  for (const area of areas) {
    const floors = Array.isArray(area.floors) ? area.floors : null;
    if (floors && floors.length) {
      for (const f of floors) add(f && f.z, f && f.name);
    } else if (Array.isArray(area.aabb)) {
      add(area.aabb[4]);
    }
  }
  const levels = [...byZ.values()].sort((a, b) => a.z - b.z);
  return levels.map((level, index) => ({
    index,
    z: level.z,
    name: level.name || `z=${Number(level.z.toFixed(2))} m`,
  }));
}

/** z 归哪一层。带口径（层有 `zmax`）：落在 `[z, zmax]` 内，重叠取 min 最大；带外 -1。
 *  旧口径（没有 `zmax`）：z ≥ 层底就算这一层，低于最底层归第 1 层。编辑侧（edit.js）共用同一份。 */
export function levelIndexFor(levels, z) {
  const list = Array.isArray(levels) ? levels : [];
  const banded = list.some((level) => level && level.zmax != null && Number.isFinite(Number(level.zmax)));
  if (banded) {
    return bandIndexForZ(list.map((level) => ({
      min: Number(level && level.z),
      max: level && level.zmax != null ? Number(level.zmax) : NaN,
    })), z);
  }
  let idx = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (z >= list[i].z - 0.01) idx = i;
  }
  return idx;
}

/** 楼层过滤对账：那一层不存在（没有楼层 / 非整数 / 越界）就退回「全部」(-1)，
 *  别把新构件按一个不存在的 layerIndex 淡化到看不见，也别停在已经不存在的层号上。 */
/** 构件归层：先按**底面 z**（现行口径）；底面沉在最低那条带下方时（地面 / 通道板厚向下、
 *  坡道口与墙端收口这类贴着带下限的边角），按 z 区间与带相交、取 **min 最小**（最低）的那条。
 *  口径与「带外」判据一致（`height-guard.intervalInBands`：地面贴带下限算在带内），
 *  这些构件才不会「删不掉、又哪一层都不算」（在单层视图里被压暗、也选不进那一层）。
 *  底面本身就落在带里的构件一律走上面的老口径，不会被挪到别的层。 */
export function shapeLevelIndexFor(levels, aabb) {
  const list = Array.isArray(levels) ? levels : [];
  const bottom = Number(aabb && aabb[4]);
  const direct = levelIndexFor(list, bottom);
  if (direct >= 0) return direct;
  const topRaw = aabb && aabb[5];
  const top = Number.isFinite(Number(topRaw)) ? Number(topRaw) : bottom;
  if (!Number.isFinite(bottom) || !Number.isFinite(top)) return -1;
  const low = Math.min(bottom, top);
  const high = Math.max(bottom, top);
  let hit = -1;
  let bestMin = Infinity;
  for (let i = 0; i < list.length; i += 1) {
    const level = list[i];
    const zmax = level && level.zmax != null ? Number(level.zmax) : NaN;
    const min = Number(level && level.z);
    if (!Number.isFinite(min) || !Number.isFinite(zmax)) continue;
    if (!(low <= zmax && high >= min)) continue;
    if (min < bestMin) { bestMin = min; hit = i; }
  }
  return hit;
}

export function clampLevelFilter(levels, index) {
  const list = Array.isArray(levels) ? levels : [];
  if (!list.length) return -1;
  if (!Number.isInteger(index) || index < 0) return -1;
  if (index >= list.length) return -1;
  return index;
}

function areaContains(area, p) {
  return pointInAabb(p, area.aabb);
}

/** 构建模型。issues 由外部（Python 校验器）传入，不在模型里算。 */
export function buildModel(doc, issues = [], preview = null) {
  const levelId = (doc && doc.meta && doc.meta.levelId) || '';
  const areas = ((doc && doc.areas) || [])
    .filter((a) => a && Array.isArray(a.aabb) && a.aabb.length === 6)
    .map((a) => ({
      id: a.id,
      name: a.name || a.id,
      kind: a.kind || '',
      aabb: a.aabb,
      center: aabbCenter(a.aabb),
      size: aabbSize(a.aabb),
      area: footprintArea(a.aabb),
      note: a.note || '',
      story: a.story || '',
      floors: Array.isArray(a.floors) ? a.floors : [],
    }));

  const shapes = (((doc && doc.birdseye) || {}).shapes || [])
    .filter((s) => s && Array.isArray(s.aabb) && s.aabb.length === 6)
    .map((s) => ({
      id: s.id,
      kind: s.kind || 'prop',
      areaId: s.areaId || '',
      aabb: s.aabb,
      center: aabbCenter(s.aabb),
      size: aabbSize(s.aabb),
      rot: Number(s.rot || 0),
      // 带朝向的盒体（可选）：{ center, size, yaw, pitch }；有它时 aabb = obbAabb(obb)。
      obb: s.obb || null,
      note: s.note || '',
      // 工作台工具编组键（tool:T1 / 旧的 door:1）；引擎不认它，只影响工作台编辑。
      group: typeof s.group === 'string' ? s.group : '',
      // 新工具参数化记录：shapes 是由 birdseye.tools[] 物化出来的实体。
      tool: typeof s.tool === 'string' ? s.tool : '',
      part: typeof s.part === 'string' ? s.part : '',
      // 2026-12-17：楼梯每段实际几级（3D 预览画踏步 / UE NumberOfSteps 同源）。
      // 之前这里没带出去，view3d 只能退回「高差 ÷ 45 cm」→ 20 cm 的楼梯被画成 6 个大台阶。
      stairSteps: Number.isFinite(Number(s.stairSteps)) && Number(s.stairSteps) > 0
        ? Math.round(Number(s.stairSteps)) : null,
      // 山体（TASK-058）：底面多边形 + 斜坡收边宽度随模型带出去（2D 按 polygon 画、3D 建内收棱台）。
      polygon: Array.isArray(s.polygon) && s.polygon.length >= 3
        ? s.polygon
          .filter((p) => Array.isArray(p) && p.length >= 2)
          .map((p) => [Number(p[0]), Number(p[1])])
        : null,
      slope: s.slope != null && Number.isFinite(Number(s.slope)) ? Number(s.slope) : null,
      // 2026-12-26：与轮廓贴合的地面 / 局部调整后的连接面（三角网格 + 2D 外轮廓）。
      mesh: s.mesh && Array.isArray(s.mesh.v) && Array.isArray(s.mesh.t) ? s.mesh : null,
      plan: Array.isArray(s.plan) && s.plan.length >= 3 ? s.plan : null,
      collision: s.collision && Array.isArray(s.collision.v) && Array.isArray(s.collision.t) ? s.collision : null,
      mountain: s.mountain && typeof s.mountain === 'object' ? s.mountain : null,
    }));

  const markers = (((doc && doc.birdseye) || {}).markers || [])
    .filter((m) => m && Array.isArray(m.pos) && m.pos.length === 3)
    .map((m) => ({
      id: m.id,
      kind: m.kind || 'label',
      areaId: m.areaId || '',
      pos: m.pos,
      ref: m.ref || '',
      note: m.note || '',
      tier: m.tier || '',
      role: m.role || '',
      // 2026-12-17：标记展示 / 巡逻编排的附加平铺字段（都可空，旧字段保留）
      attackType: m.attackType || '',
      duties: Array.isArray(m.duties)
        ? m.duties.filter((value) => typeof value === 'string' && DUTY_VALUES.includes(value))
        : [],
      collectMethod: m.collectMethod || '',
      collectType: m.collectType || '',
      count: m.kind === 'encounter' ? 1 : Number(m.count || 1),
      path: Array.isArray(m.path) ? m.path.filter((p) => Array.isArray(p) && p.length >= 2) : [],
      patrolMode: m.patrolMode || '',
      mtype: m.mtype || '',
      ctype: m.ctype || '',
      stage: m.stage || '',
      facing: typeof m.facing === 'number' ? m.facing : null,
      // 怪物大小只由体型档决定（旧 size 字段作废，只保留派生占位尺寸给 3D 选取用）。
      size: isMonsterMarker(m) ? monsterFootprintOf(m) : (Array.isArray(m.size) && m.size.length === 3
        && m.size.every((v) => Number.isFinite(Number(v))) ? m.size.map(Number) : null),
      bodySize: isMonsterMarker(m) ? bodySizeOf(m).id : (typeof m.bodySize === 'string' ? m.bodySize : ''),
      activePassive: typeof m.activePassive === 'string' ? m.activePassive : '',
      activePassiveEffective: isMonsterMarker(m) ? activePassiveOf(m, doc) : '',
      activePassiveLabel: isMonsterMarker(m) ? activePassiveLabel(activePassiveOf(m, doc)) : '',
      summonTriggerId: typeof m.summonTriggerId === 'string' ? m.summonTriggerId : '',
      summoned: Boolean(isMonsterMarker(m) && typeof m.summonTriggerId === 'string' && m.summonTriggerId),
      // 投放点是否没关联怪物设计（六档投放点；触发召唤点豁免 → false）
      unlinked: isMonsterMarker(m) ? !isLinkedMarker(doc, m) : false,
      summonMethod: isTriggerSummon(m) && typeof m.summonMethod === 'string' ? m.summonMethod : '',
      reachable: m.reachable !== false,
      // 扩展字段（新增内容类的专有字段）；老数据没有这个字段就是 null，不参与渲染
      attrs: (m.attrs && typeof m.attrs === 'object' && !Array.isArray(m.attrs)) ? m.attrs : null,
      // TASK-042：标记的语义字段进模型，右栏才能编辑它们（名字与校验器 MARKER_FIELD_NAMES 一致）。
      group: m.group || '',
      requires: m.requires || '',
      fallback: m.fallback || '',
      state: m.state || '',
      precursor: m.precursor || '',
      trigger: typeof m.trigger === 'number' ? m.trigger : null,
      // 2026-12-23：刷新条件（敌人投放点 / 收集 / 交互物共用；缺省 = 可重复刷新）
      refreshCondition: typeof m.refreshCondition === 'string' ? m.refreshCondition : '',
      refreshNeed: typeof m.refreshNeed === 'string' ? m.refreshNeed : '',
      refreshChance: (typeof m.refreshChance === 'number' && Number.isFinite(m.refreshChance)) ? m.refreshChance : null,
      // 2026-12-18：开发项检查（F5）的完成度 / 进行中备注（工作台写；缺省 = 未开始）
      devStatus: typeof m.devStatus === 'string' ? m.devStatus : '',
      devNote: typeof m.devNote === 'string' ? m.devNote : '',
    }));

  const tools = (((doc && doc.birdseye) || {}).tools || [])
    .filter((tool) => tool && typeof tool.id === 'string' && tool.id)
    .map((tool) => ({ ...tool }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id), 'en'));

  // 楼层 = 流程图手填高度区间（没填区间时退回区域 z 聚类）；区域 / 构件 / 标记按世界 z 归层。
  // 带外（levelIndex = -1）：区间没盖住它，渲染层会把它挑出来删掉（带备份）。
  const bands = bandsOfDoc(doc);
  const levels = deriveLevels(doc, bands);
  for (const a of areas) a.levelIndex = levelIndexFor(levels, a.aabb[4]);
  // 构件归层先跟**工具放在哪层**：房间 / 通道 / 门窗是工具物化出来的，整组跟工具的高度走
  // （坡道走廊不会被从中劈成两层，门窗也跟着它挂的那面墙；5 米高的房间连地台一起算 2F）。
  // 没有工具 / 工具高度落在带外的构件，再按自己的 z 归层（见 shapeLevelIndexFor）。
  const toolLevel = new Map();
  for (const tool of tools) {
    const z = Number(tool && tool.z);
    if (!Number.isFinite(z)) continue;
    const index = levelIndexFor(levels, z);
    if (index >= 0) toolLevel.set(tool.id, index);
  }
  for (const s of shapes) {
    const toolId = s.tool
      || (typeof s.group === 'string' && s.group.startsWith('tool:') ? s.group.slice(5) : '');
    const byTool = toolId ? toolLevel.get(toolId) : undefined;
    s.levelIndex = Number.isInteger(byTool) ? byTool : shapeLevelIndexFor(levels, s.aabb);
  }
  for (const m of markers) m.levelIndex = levelIndexFor(levels, m.pos[2]);

  // 整体控件：同一 group 的构件并集。group key 形如 `door:1`，前缀 = 控件类型。
  const groupMap = new Map();
  for (const shape of shapes) {
    if (!shape.group) continue;
    if (!groupMap.has(shape.group)) groupMap.set(shape.group, []);
    groupMap.get(shape.group).push(shape);
  }
  const groups = [...groupMap.entries()]
    .map(([id, members]) => {
      const toolId = String(id).startsWith('tool:') ? String(id).slice(5) : '';
      const tool = toolId ? tools.find((item) => item.id === toolId) || null : null;
      return {
        id,
        type: String(id).split(':')[0],
        toolId,
        tool,
        toolType: tool ? tool.type : '',
        count: members.length,
        aabb: unionAabb(members.map((member) => member.aabb)),
        areaId: members[0] ? members[0].areaId || '' : '',
        kinds: members.map((member) => member.kind),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));

  // 遭遇战已取消（2026-12-28 用户定）；旧 doc.encounters 不再派生进模型。
  const encounters = [];

  // 触发区（TASK-051 §6.1）：顶层集合；box 归一成 center/size（米）供 2D / 3D 画框，
  // targets / conditions 原样透传（面板与连线的唯一来源）。缺省 = 空数组。
  const triggerZones = ((doc && doc.triggerZones) || [])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((item) => {
      const box = (item.box && typeof item.box === 'object') ? item.box : {};
      const center = Array.isArray(box.center) && box.center.length === 3
        ? box.center.map(Number) : [0, 0, 0];
      const size = Array.isArray(box.size) && box.size.length === 3
        ? box.size.map(Number) : [0, 0, 0];
      return {
        id: String(item.id || ''),
        name: typeof item.name === 'string' ? item.name : '',
        areaId: item.areaId || '',
        note: item.note || '',
        box: { center, size },
        conditions: Array.isArray(item.conditions) ? item.conditions : [],
        targets: Array.isArray(item.targets) ? item.targets : [],
      };
    });

  // 水域（TASK-062 地形批 1b）：顶层集合；可缺省（老关卡照常打开），不自动生成、没有 source。
  // 预览参数（可选）：只给渲染层覆盖绘制用，绝不回写 doc。
  const waterBodies = ((doc && doc.waterBodies) || [])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((item) => ({
      id: String(item.id || ''),
      kind: String(item.kind || ''),
      path: Array.isArray(item.path) ? item.path.map((p) => p.slice(0, 3).map(Number)) : null,
      polygon: Array.isArray(item.polygon) ? item.polygon.map((p) => p.slice(0, 2).map(Number)) : null,
      level: item.level != null && Number.isFinite(Number(item.level)) ? Number(item.level) : null,
      width: item.width != null && Number.isFinite(Number(item.width)) ? Number(item.width) : null,
      note: item.note || '',
    }));
  const terrain = (doc && doc.terrain && typeof doc.terrain === 'object' && !Array.isArray(doc.terrain))
    ? doc.terrain : null;
  const previewLayer = preview && typeof preview === 'object'
    ? {
      tools: Array.isArray(preview.tools) ? preview.tools : [],
      waterGeometry: preview.waterGeometry && typeof preview.waterGeometry === 'object' ? preview.waterGeometry : {},
      waterfalls: Array.isArray(preview.waterfalls) ? preview.waterfalls : [],
    }
    : null;

  const placeholders = placeholdersFromMarkers(markers);
  // TASK-052：NPC / 任务点也出占位（类表里各一行），计数单独两列，不进敌人六档
  const phCounts = { enemy: 0, mechanism: 0, scene: 0, npc: 0, quest: 0 };
  for (const ph of placeholders) phCounts[ph.klass] = (phCounts[ph.klass] || 0) + 1;
  // 未注册类清单（老数据为空）：右栏概览 / 图例单列一行
  const unregistered = unregisteredMarkers(markers);

  const areaUnion = unionAabb(areas.map((a) => a.aabb));
  const bounds = areaUnion || unionAabb(shapes.map((s) => s.aabb)) || [0, 10, 0, 10, 0, 4];

  // 关卡引导（体验层）：一条「引导目的」= 地图上的落点 + 目的分类 + 意图 + 关联的实现方式（带角色）
  // + 有效性结论 + 完成度。缺项 / 红色警告 / 所在区域在这里派生一次，2D / 3D / 面板共用。
  const guideCategories = guideCategoriesOf(doc);
  const guides = guidesOf(doc).map((g) => {
    const rawPos = g.pos;
    const validPos = Array.isArray(rawPos) && rawPos.length === 3 && rawPos.every((v) => Number.isFinite(Number(v)));
    const problems = guideProblems(doc, g);
    const binding = guideRouteBindingOf(g);
    return {
      id: String(g.id || ''),
      name: g.name || '',
      category: g.category || '',
      intent: g.intent || '',
      note: g.note || '',
      pos: validPos ? rawPos.map(Number) : null,
      verdict: guideVerdictOf(g),
      verdictNote: g.verdictNote || '',
      devStatus: guideDevStatusOf(g),
      devNote: g.devNote || '',
      // 路线节点绑定（缺省 = 未绑定；只提示不报错）
      nodeId: binding ? binding.nodeId : '',
      // 子节点：引用型 / 独立节点两类（新结构）
      children: guideChildrenOf(g).map((c) => ({
        pos: Array.isArray(c.pos) ? c.pos.slice(0, 3).map(Number) : null,
        role: String(c.role || ''),
        text: typeof c.text === 'string' ? c.text : '',
        ref: c.ref && typeof c.ref === 'object' ? { type: String(c.ref.type || ''), id: String(c.ref.id || '') } : null,
      })),
      // 兼容旧界面：引用型子节点的 links 视图（独立节点不进 links）
      links: guideLinksOf(g),
      problems,
      red: guideRed(doc, g),
      areaId: guideAreaId(doc, g),
    };
  });

  return {
    levelId,
    name: (doc && doc.meta && doc.meta.name) || levelId,
    version: Number((doc && doc.meta && doc.meta.version) || 0),
    updatedAt: (doc && doc.meta && doc.meta.updatedAt) || '',
    schema: (doc && doc.schema) || '',
    metrics: metricsMeters(doc),
    legend: legendColors(doc),
    legendStyle: legendStyles(doc),
    view: viewAppearance(doc),
    legendLabels: legendLabels(doc),
    snap: Number((((doc && doc.coordinates) || {}).snapCm) || 10) / 100,
    areas,
    shapes,
    markers,
    encounters,
    monsterGroups: Array.isArray(doc && doc.monsterGroups)
      ? doc.monsterGroups.filter((row) => row && typeof row === 'object' && !Array.isArray(row)) : [],
    monsterDesigns: monsterDesignsOf(doc),
    triggerZones,
    waterBodies,
    terrain,
    preview: previewLayer,
    tools,
    groups,
    guideCategories,
    guides,
    // 整关自然光（2026-12-27）：只作 3D 预览用；缺省 / uniform 时 view3d 一个字都不改。
    sunlight: resolveSunlight(doc && doc.sunlight),
    // 气泡图的概念图引用：白盒的「概念图」标记按 concept_bubble 到这里找图位
    bubble: (doc && doc.bubble && typeof doc.bubble === 'object' && !Array.isArray(doc.bubble)) ? doc.bubble : null,
    prototypes: protoBlock(doc),
    placeholders,
    phCounts,
    unregisteredMarkers: unregistered,
    levels,
    bands,
    bounds,
    issues: Array.isArray(issues) ? issues : [],
    counts: countBy(issues),
  };
}

export function countBy(issues) {
  const out = { P0: 0, P1: 0, P2: 0 };
  for (const issue of issues || []) {
    const level = issue && issue.level;
    if (level in out) out[level] += 1;
  }
  return out;
}

export function shapeColor(model, kind) {
  return (model.legend && model.legend[kind]) || DEFAULT_LEGEND[kind] || '#888888';
}

export function markerStyle(kind) {
  return MARKER_STYLE[kind] || { color: '#c9d6e8', shape: 'circle' };
}

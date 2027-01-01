// 标记展示规则（图标 / 常驻短标 / 附加文字）的唯一数据源。
// 纯 ES module：只描述「长什么样、给什么文字」，不读写 level.json、不碰 DOM / Node IO。
//
// 与既有字段的关系（2026-12-17 数据层口径）：
// - 旧 `tier`（敌人六档 / 收集四档）保持不变，本模块只按 encounter.tier 给敌人图标；
// - encounter 的 `attackType` / `duties` 是**额外**平铺字段，与 `role` 并存
//   （role:lure 不等于 duties:['guide']，一个巡逻怪也能同时被标为「引导」）；
// - collect 是复合图标：`collectMethod` 决定外框，`collectType` 决定内芯符号和颜色；
// - `patrolMode` 只描述 path 的走法（loop / pingpong），与图标无关。
// 坏值 / 旧数据缺字段时一律兜底，不抛错（合法性仍归 scripts/validate_layout.py）。
//
// 路径坐标约定：所有 `path` / `framePath` 都在 24×24 的视图框里（viewBox `0 0 24 24`），
// 原点左上、y 向下、几何居中在 (12,12)。渲染层把 24×24 映射到以标记为中心的
// `2 × radius` 像素正方形即可；`radius` 是图标外接框的半边长（px）。
// 内芯（collect 的 type）复用同一个 24×24 坐标系：以 (12,12) 为缩放中心乘以
// method.innerScale，再平移 method.innerOffset（24 单位坐标系，[dx,dy]）后绘制。
import { ENEMY_TIER_COLOR, MARKER_STYLE } from './model.js';
import { DUTY_LABELS, activePassiveOf, isLinkedMarker, isTriggerSummon } from './monster-rules.js';

/** 图标路径统一使用的视图框边长（24×24，居中 (12,12)）。 */
export const ICON_VIEWBOX = 24;

/** 2D 内容图标不再放大：1 = 原始像素口径（2026-12-17 晚撤回上一版「放大 3 倍」）。 */
export const MARKER_ICON_SCALE = 1;
/** 所有 2D 内容图标的统一外接半边长（px）：24×24 视图框 1:1 绘制，大小一致、只靠轮廓区分。 */
export const MARKER_ICON_RADIUS = 12;
export const MARKER_ICON_SIZE = MARKER_ICON_RADIUS * 2;

/** 敌人图标从小到大：weak → normal → strong → elite → boss → core_boss。 */
export const ENEMY_ICON_ORDER = Object.freeze(['weak', 'normal', 'strong', 'elite', 'boss', 'core_boss']);

/** 敌人六档的排序权重（越大越强、图标越大）；未知档位不在表里。 */
export const ENEMY_ICON_RANK = Object.freeze({
  weak: 0,
  normal: 1,
  strong: 2,
  elite: 3,
  boss: 4,
  core_boss: 5,
});

/** 设计口径：给图标实现 / 验收看的说明（真正的数值在 ENCOUNTER_ICON_SPECS 里）。 */
export const ENCOUNTER_ICON_DESIGN = Object.freeze({
  order: ENEMY_ICON_ORDER,
  sizeMeaning: '所有内容图标统一为 24×24 px（radius = 12 px），不再按档位放大或缩小。',
  silhouetteRule: '六档六个不同轮廓：小点 → 菱形 → 尖刺 → 四芒星 → 骷髅 → 王冠骷髅；不再靠大小区分。',
  skullRule: 'boss / core_boss 两档都是骷髅头；core_boss 多一圈王冠，靠轮廓区分而不是尺寸。',
});

// ---------------------------------------------------------------------------
// 敌人六档轮廓（24×24，居中；fill-rule = evenodd，眼眶 / 鼻孔 / 牙缝是镂空子路径）
// ---------------------------------------------------------------------------

export const ENCOUNTER_ICON_PATHS = Object.freeze({
  // 弱敌：一个小圆点
  dot: 'M3 12 A9 9 0 1 0 21 12 A9 9 0 1 0 3 12 Z',
  // 普通：菱形
  diamond: 'M12 2 L22 12 L12 22 L2 12 Z',
  // 强敌：朝上的尖刺（底部内凹，像箭头 / 獠牙）
  spike: 'M12 1.5 L21.5 21 L12 16.6 L2.5 21 Z',
  // 精英：四芒星
  star: 'M12 1 L14.9 9.1 L23 12 L14.9 14.9 L12 23 L9.1 14.9 L1 12 L9.1 9.1 Z',
  // 普通 Boss：骷髅头（圆颅 + 下颌；眼窝 / 鼻孔 / 两颗牙缝镂空）
  skull: [
    'M12 2.2 C6.7 2.2 2.8 6.1 2.8 11.2 C2.8 14.4 4.5 16.9 7.2 18.1 L7.2 20.6 C7.2 21.5 7.9 22.2 8.8 22.2 L15.2 22.2 C16.1 22.2 16.8 21.5 16.8 20.6 L16.8 18.1 C19.5 16.9 21.2 14.4 21.2 11.2 C21.2 6.1 17.3 2.2 12 2.2 Z',
    'M8.6 8.2 A2.2 2.7 0 1 0 8.6 13.6 A2.2 2.7 0 1 0 8.6 8.2 Z',
    'M15.4 8.2 A2.2 2.7 0 1 0 15.4 13.6 A2.2 2.7 0 1 0 15.4 8.2 Z',
    'M12 13.4 L10.6 16.1 L13.4 16.1 Z',
    'M10.6 18.4 H11.4 V20.9 H10.6 Z',
    'M12.6 18.4 H13.4 V20.9 H12.6 Z',
  ].join(' '),
  // 核心 Boss：王冠 + 骷髅头（比普通 Boss 更大、轮廓多出王冠；颅骨下移，两者不重叠）
  crown_skull: [
    'M3.6 6.4 L2.2 1 L7 3.6 L12 0.6 L17 3.6 L21.8 1 L20.4 6.4 Z',
    'M12 6.6 C7 6.6 3.4 10 3.4 14.5 C3.4 17.5 5.1 19.7 7.6 20.8 L7.6 21.8 C7.6 22.6 8.2 23.2 9 23.2 L15 23.2 C15.8 23.2 16.4 22.6 16.4 21.8 L16.4 20.8 C18.9 19.7 20.6 17.5 20.6 14.5 C20.6 10 17 6.6 12 6.6 Z',
    'M8.7 10.7 A2.2 2.6 0 1 0 8.7 15.9 A2.2 2.6 0 1 0 8.7 10.7 Z',
    'M15.3 10.7 A2.2 2.6 0 1 0 15.3 15.9 A2.2 2.6 0 1 0 15.3 10.7 Z',
    'M12 16.6 L10.7 19.2 L13.3 19.2 Z',
    'M10.6 20.4 H11.4 V22.5 H10.6 Z',
    'M12.6 20.4 H13.4 V22.5 H12.6 Z',
  ].join(' '),
  // 兜底：空心菱形（未知 / 未填 tier 时用；不是六档之一）
  unknown: 'M12 1.5 L22 12 L12 22.5 L2 12 Z M12 6.4 L17.4 12 L12 17.6 L6.6 12 Z',
});

function encounterSpec(id, label, glyph, radius, description) {
  return Object.freeze({
    id,
    label,
    rank: ENEMY_ICON_RANK[id],
    glyph,
    radius,
    color: ENEMY_TIER_COLOR[id],
    description,
    path: ENCOUNTER_ICON_PATHS[glyph],
    fillRule: 'evenodd',
    viewBox: ICON_VIEWBOX,
  });
}

/**
 * 敌人六档图标规格（按 tier 取）：每个 spec 形如
 * `{ id, label, rank, glyph, radius, color, description, path, fillRule, viewBox }`。
 * 六档 glyph / path 各不相同，radius 统一 12 px，rank 与 ENEMY_ICON_RANK 一致；color 沿用 ENEMY_TIER_COLOR。
 */
export const ENCOUNTER_ICON_SPECS = Object.freeze({
  weak: encounterSpec('weak', '弱敌', 'dot', MARKER_ICON_RADIUS, '实心小点：一个圆点轮廓。'),
  normal: encounterSpec('normal', '普通', 'diamond', MARKER_ICON_RADIUS, '菱形：四个尖角。'),
  strong: encounterSpec('strong', '强敌', 'spike', MARKER_ICON_RADIUS, '尖刺：朝上的尖角，底部内凹。'),
  elite: encounterSpec('elite', '精英', 'star', MARKER_ICON_RADIUS, '四芒星：向外伸出四个长尖角。'),
  boss: encounterSpec('boss', 'Boss', 'skull', MARKER_ICON_RADIUS, '普通骷髅头：圆颅 + 下颌，眼窝 / 鼻孔 / 牙缝镂空。'),
  core_boss: encounterSpec('core_boss', '核心 Boss', 'crown_skull', MARKER_ICON_RADIUS, '王冠骷髅：在骷髅头上加一圈王冠，靠轮廓区分。'),
});

/** 触发召唤点图标：六芒星。它不是第七个怪物强度档，和六档怪物并列在同一个下拉里。 */
export const TRIGGER_SUMMON_ICON_SPEC = Object.freeze({
  id: 'trigger_summon',
  label: '触发召唤',
  rank: -1,
  glyph: 'hexagram',
  radius: MARKER_ICON_RADIUS,
  color: '#f4b942',
  description: '六芒星：两枚交叠的正三角形金线 + 中心菱形光点；归属它的怪在图标右下显示“召”。',
  // path 保留两枚三角形的合并轮廓，供只需一个几何字符串的地方兜底；
  // 2D 实际绘制走 paths（描边金线）+ spark（中心光点），不是实心星形。
  path: 'M12 4.32 L18.65 15.84 L5.35 15.84 Z M12 19.68 L5.35 8.16 L18.65 8.16 Z',
  paths: Object.freeze([
    'M12 4.32 L18.65 15.84 L5.35 15.84 Z',
    'M12 19.68 L5.35 8.16 L18.65 8.16 Z',
  ]),
  spark: 'M12 10.44 L13.56 12 L12 13.56 L10.44 12 Z',
  sparkColor: '#FFE6A6',
  lineWidth: 1.56,
  fillRule: 'evenodd',
  viewBox: ICON_VIEWBOX,
});

/** 未知 / 未填 tier 的兜底图标：空心菱形，统一 12px，不算六档之一。 */
export const ENCOUNTER_ICON_FALLBACK = Object.freeze({
  id: 'unknown',
  label: '未定档位',
  rank: -1,
  glyph: 'unknown',
  radius: MARKER_ICON_RADIUS,
  color: '#9aa7b8',
  description: '兜底：空心菱形；tier 缺失或不在六档里时使用。',
  path: ENCOUNTER_ICON_PATHS.unknown,
  fillRule: 'evenodd',
  viewBox: ICON_VIEWBOX,
});

/** tier → 敌人图标规格；未知 / 非字符串 / 缺失 → 兜底 spec（永不抛错）。 */
export function encounterIconSpec(tier) {
  if (typeof tier !== 'string') return ENCOUNTER_ICON_FALLBACK;
  if (tier === 'trigger_summon') return TRIGGER_SUMMON_ICON_SPEC;
  return Object.prototype.hasOwnProperty.call(ENCOUNTER_ICON_SPECS, tier)
    ? ENCOUNTER_ICON_SPECS[tier]
    : ENCOUNTER_ICON_FALLBACK;
}

// ---------------------------------------------------------------------------
// 附加短文字：attackType / duties
// ---------------------------------------------------------------------------

/** 攻击方式短名（给标记旁的小字用）：ranged 远 / melee 近 / summon 召。 */
export const ENCOUNTER_ATTACK_LABELS = Object.freeze({ ranged: '远', melee: '近', summon: '召' });

/** 功能类型短名：六种多选值与 monster-rules.DUTY_LABELS 同源；和 role 独立并存。 */
export const ENCOUNTER_DUTY_LABELS = DUTY_LABELS;

function labelIn(table, value) {
  if (typeof value !== 'string') return '';
  return Object.prototype.hasOwnProperty.call(table, value) ? table[value] : '';
}

/**
 * 敌人标记的附加短文字：攻击方式在左、功能类型在中、未关联设计在右，用 ` | ` 连接。
 * 例：{ attackType:'ranged', duties:['guide'] } → '远 | 引导'；只填一个 → '远' / '引导'；
 * 缺字段 / 坏值 / 非对象 → ''（不打错误，不抛错；合法性归校验器）。
 */
export function encounterMarkText(marker) {
  if (!marker || typeof marker !== 'object') return '';
  const attack = labelIn(ENCOUNTER_ATTACK_LABELS, marker.attackType);
  const duties = Array.isArray(marker.duties)
    ? marker.duties.map((value) => labelIn(ENCOUNTER_DUTY_LABELS, value)).filter(Boolean).join('·')
    : '';
  const unlinked = marker.unlinked === true ? '未关联' : '';
  return [attack, duties, unlinked].filter(Boolean).join(' | ');
}

/**
 * 只给 spawn / checkpoint / respawn 的常驻短标：spawn → '出生点'，checkpoint → '存档'，respawn → '复活点'；
 * 其它 kind / 空 / 非对象 → ''（渲染层只在非空时画常驻标签）。
 */
export function markerLabelOf(marker) {
  if (!marker || typeof marker !== 'object') return '';
  if (marker.kind === 'spawn') return '出生点';
  if (marker.kind === 'checkpoint') return '存档';
  if (marker.kind === 'respawn') return '复活点';
  return '';
}

// ---------------------------------------------------------------------------
// 收集物：外框（收集方式） + 内芯（收集类型）
// ---------------------------------------------------------------------------

/**
 * 收集方式（外框）规格：`{ id, label, glyph, color, description, path, frameStrokeWidth,
 * innerScale, innerOffset, radius, viewBox }`。
 * - `path` 是 24×24 的**描边路径**（不是填充）：pickup = 圆环 / ring，chest = 箱子外轮廓；
 * - 内芯按 innerScale 缩放、innerOffset 平移后画在外框里；
 * - `color` 只给外框描边用，内芯颜色看 type spec。
 */
export const COLLECT_METHOD_ORDER = Object.freeze(['pickup', 'chest']);

export const COLLECT_METHOD_SPECS = Object.freeze({
  pickup: Object.freeze({
    id: 'pickup',
    label: '直接拾取',
    glyph: 'ring_frame',
    color: '#e2e8f0',
    description: '圆环外框：细圆环包住类型内芯。',
    path: 'M12 2.2 A9.8 9.8 0 1 0 12 21.8 A9.8 9.8 0 1 0 12 2.2 Z',
    frameStrokeWidth: 1.5,
    innerScale: 0.55,
    innerOffset: Object.freeze([0, 0]),
    radius: MARKER_ICON_RADIUS,
    viewBox: ICON_VIEWBOX,
  }),
  chest: Object.freeze({
    id: 'chest',
    label: '宝箱',
    glyph: 'chest_frame',
    color: '#d4a24c',
    description: '箱子外轮廓：拱盖 + 箱身 + 锁扣，类型内芯放在箱身里。',
    path: 'M3.4 9.4 C3.4 5.7 7 3.2 12 3.2 C17 3.2 20.6 5.7 20.6 9.4 Z M3.4 9.4 H20.6 V20.6 H3.4 Z M10.3 9.4 H13.7 V13.6 H10.3 Z',
    frameStrokeWidth: 1.5,
    innerScale: 0.42,
    innerOffset: Object.freeze([0, 3]),
    radius: MARKER_ICON_RADIUS,
    viewBox: ICON_VIEWBOX,
  }),
});

/** 收集类型（内芯）的六个符号（24×24，填充，fill-rule = evenodd）。 */
export const COLLECT_TYPE_GLYPH_PATHS = Object.freeze({
  // 普通材料：叶子（主叶脉 / 侧叶脉镂空）
  leaf: [
    'M12 1.8 C7.2 5.2 4.6 9.1 4.6 13.2 C4.6 18.3 8 22.2 12 22.2 C16 22.2 19.4 18.3 19.4 13.2 C19.4 9.1 16.8 5.2 12 1.8 Z',
    'M11.3 6.4 H12.7 V20.6 H11.3 Z',
    'M11.3 12.6 L6.9 10.3 L6.3 11.5 L11.3 13.9 Z',
    'M12.7 12.6 L17.1 10.3 L17.7 11.5 L12.7 13.9 Z',
  ].join(' '),
  // 稀有材料：六边形切面宝石
  gem: 'M7.4 2.8 H16.6 L22 9.2 L12 22 L2 9.2 Z',
  // 核心材料：火焰（内焰镂空）
  flame: [
    'M12.2 1.4 C12.8 5.3 8.4 7.6 6.9 11.4 C5.2 15.8 7.4 20.9 12 22.4 C16.6 20.9 18.8 15.8 17.1 11.4 C15.6 7.6 11.6 5.3 12.2 1.4 Z',
    'M12 12.4 C10.2 14.4 10.4 17.2 12 19.8 C13.6 17.2 13.8 14.4 12 12.4 Z',
  ].join(' '),
  // 武器：竖直剑（剑身 / 护手 / 握把 / 剑首）
  sword: [
    'M12 1 L15.4 6.3 V14.2 H8.6 V6.3 Z',
    'M5.4 14.2 H18.6 V16.6 H5.4 Z',
    'M10.8 16.6 H13.2 V20.55 H10.8 Z',
    'M12 20.6 A1.45 1.45 0 1 0 12 23.5 A1.45 1.45 0 1 0 12 20.6 Z',
  ].join(' '),
  // 防具：盾牌
  shield: 'M12 1.8 L21.4 5.2 V11.3 C21.4 16.4 17.2 20.6 12 22.3 C6.8 20.6 2.6 16.4 2.6 11.3 V5.2 Z',
  // 饰品：戒指（戒圈 + 顶部宝石）
  ring: [
    'M12 7.6 A7.1 7.1 0 1 0 12 21.8 A7.1 7.1 0 1 0 12 7.6 Z',
    'M12 10.7 A4 4 0 1 0 12 18.7 A4 4 0 1 0 12 10.7 Z',
    'M12 0.6 L15.2 3.9 L12 7.2 L8.8 3.9 Z',
  ].join(' '),
});

/**
 * 收集类型（内芯）规格：按 collectType 取，`{ id, label, glyph, color, description, path,
 * fillRule, viewBox }`。六类的 glyph / path / color 各不相同，颜色按类型固定：
 * 普通材料绿 / 稀有材料蓝 / 核心材料橙红 / 武器红 / 防具钢青 / 饰品紫。
 */
export const COLLECT_TYPE_ORDER = Object.freeze([
  'common_material', 'rare_material', 'core_material', 'weapon', 'armor', 'accessory',
]);

function makeCollectTypeSpec(id, label, glyph, color, description) {
  return Object.freeze({
    id,
    label,
    glyph,
    color,
    description,
    path: COLLECT_TYPE_GLYPH_PATHS[glyph],
    fillRule: 'evenodd',
    viewBox: ICON_VIEWBOX,
  });
}

export const COLLECT_TYPE_SPECS = Object.freeze({
  common_material: makeCollectTypeSpec('common_material', '普通材料', 'leaf', '#4caf50', '叶子：普通材料，绿色。'),
  rare_material: makeCollectTypeSpec('rare_material', '稀有材料', 'gem', '#3b9cff', '切面宝石：稀有材料，蓝色。'),
  core_material: makeCollectTypeSpec('core_material', '核心材料', 'flame', '#ff6b35', '火焰：核心材料，橙红色。'),
  weapon: makeCollectTypeSpec('weapon', '武器', 'sword', '#e5484d', '竖直的剑：武器，红色。'),
  armor: makeCollectTypeSpec('armor', '防具', 'shield', '#4fa9b8', '盾牌：防具，钢青色。'),
  accessory: makeCollectTypeSpec('accessory', '饰品', 'ring', '#b07bff', '带宝石的戒指：饰品，紫色。'),
});

/** 小写别名：部分调用方按这个拼读写（与 COLLECT_TYPE_SPECS 同一份冻结对象）。 */
export const collectTypeSpecs = COLLECT_TYPE_SPECS;

/** collectMethod → 方式 spec；未知 / 非字符串 / 缺失 → null（不抛错）。 */
export function collectMethodSpec(method) {
  if (typeof method !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(COLLECT_METHOD_SPECS, method)
    ? COLLECT_METHOD_SPECS[method]
    : null;
}

/** collectType → 类型 spec；未知 / 非字符串 / 缺失 → null（不抛错）。 */
export function collectTypeSpec(type) {
  if (typeof type !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(COLLECT_TYPE_SPECS, type)
    ? COLLECT_TYPE_SPECS[type]
    : null;
}

/**
 * 收集物复合图标模型（只读，不抛错）。
 * 返回 `{ kind:'collect', method, type, complete, fallback, label, color, glyph, radius }`：
 * - method / type 分别是对应的 spec 或 null（缺字段 / 坏值不猜一个合法值）；
 * - 只有 method 和 type 都合法时才 `complete:true, fallback:false`，`glyph` 形如 `ring_frame+sword`；
 * - 只填单边 / 两边都缺 / 值坏 → `complete:false, fallback:true`，`glyph:null`（可保留已认出的那半边
 *   spec 供渲染层画残缺态），`label` 只拼已认出的部分；`color` 取内芯（type）的颜色或 null。
 * - marker 不是对象、或显式 kind 不是 collect → null。
 */
export function collectIconModel(marker) {
  if (!marker || typeof marker !== 'object') return null;
  if (marker.kind && marker.kind !== 'collect') return null;
  const method = collectMethodSpec(marker.collectMethod);
  const type = collectTypeSpec(marker.collectType);
  const complete = Boolean(method && type);
  const labels = [];
  if (method) labels.push(method.label);
  if (type) labels.push(type.label);
  return {
    kind: 'collect',
    method,
    type,
    complete,
    fallback: !complete,
    label: labels.join(' · '),
    color: type ? type.color : null,
    glyph: complete ? `${method.glyph}+${type.glyph}` : null,
    radius: MARKER_ICON_RADIUS,
  };
}

/**
 * 标记图标总入口（后续 2D / 3D / 面板统一读它，不再各自硬编码枚举）：
 * - spawn → `{ kind, label:'出生点', glyph:'spawn', shape:'tri', color, radius }`
 * - checkpoint → `{ kind, label:'存档', glyph:'checkpoint', shape:'circle', color, radius }`
 * - encounter → `{ kind:'encounter', tier, spec, label, glyph, shape, radius, color, rank, fallback, unlinked, markText }`
 *   （tier 缺失 / 坏值用 ENCOUNTER_ICON_FALLBACK，`fallback:true`；markText 见 encounterMarkText；
 *   传了 doc 时 unlinked 按 doc.monsterDesigns 判定，否则读 marker.unlinked）
 * - collect → collectIconModel(marker) 的返回值（复合图标；不完整时 `fallback:true`）
 * - 其它 kind / 空 / 非对象 → null。
 */
export function markerIconModel(marker, doc) {
  if (!marker || typeof marker !== 'object') return null;
  if (marker.kind === 'spawn' || marker.kind === 'checkpoint' || marker.kind === 'respawn') {
    const style = MARKER_STYLE[marker.kind];
    return {
      kind: marker.kind,
      label: markerLabelOf(marker),
      glyph: marker.kind,
      shape: style.shape,
      color: style.color,
      radius: MARKER_ICON_RADIUS,
    };
  }
  if (marker.kind === 'encounter') {
    if (isTriggerSummon(marker)) {
      return {
        kind: 'trigger_summon',
        tier: 'trigger_summon',
        spec: TRIGGER_SUMMON_ICON_SPEC,
        label: TRIGGER_SUMMON_ICON_SPEC.label,
        glyph: TRIGGER_SUMMON_ICON_SPEC.glyph,
        shape: TRIGGER_SUMMON_ICON_SPEC.glyph,
        radius: MARKER_ICON_RADIUS,
        color: TRIGGER_SUMMON_ICON_SPEC.color,
        rank: -1,
        fallback: false,
        markText: encounterMarkText(marker),
      };
    }
    const known = typeof marker.tier === 'string'
      && Object.prototype.hasOwnProperty.call(ENCOUNTER_ICON_SPECS, marker.tier);
    const spec = known ? ENCOUNTER_ICON_SPECS[marker.tier] : ENCOUNTER_ICON_FALLBACK;
    const unlinked = doc
      ? !isLinkedMarker(doc, marker)
      : marker.unlinked === true;
    const shown = unlinked ? { ...marker, unlinked: true } : marker;
    return {
      kind: 'encounter',
      tier: known ? marker.tier : '',
      spec,
      label: spec.label,
      glyph: spec.glyph,
      shape: spec.glyph,
      radius: MARKER_ICON_RADIUS,
      color: spec.color,
      rank: spec.rank,
      fallback: !known,
      unlinked,
      markText: encounterMarkText(shown),
      activePassive: marker.activePassiveEffective || activePassiveOf(marker, doc),
      summoned: Boolean(typeof marker.summonTriggerId === 'string' && marker.summonTriggerId),
    };
  }
  if (marker.kind === 'collect') {
    const icon = collectIconModel(marker);
    return icon ? { ...icon, radius: MARKER_ICON_RADIUS } : null;
  }
  return null;
}

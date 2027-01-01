// 内容类注册表（scripts/content-classes.json）的工作台读取口。
// 单一源：Python 侧 content_registry.py 读的是同一个文件；esbuild 构建期把 JSON 内联进 bundle.js，
// 所以打包后的工作台不依赖运行期读盘。测试用 registrySpec() 与 Python 对账。

import registryData from '../../../scripts/content-classes.json' with { type: 'json' };

export const NONE_CLASS = 'none';
export const OTHER_CLASS = 'other';

const ROWS = Object.freeze(
  (Array.isArray(registryData && registryData.classes) ? registryData.classes : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => Object.freeze({
      class: String(row.class || ''),
      kinds: Object.freeze(Array.isArray(row.kinds) ? row.kinds.map(String) : []),
      shape: String(row.shape || 'box'),
      size: Object.freeze(Array.isArray(row.size) ? row.size.map(Number) : [0, 0, 0]),
      // 按档位的默认尺寸（目前只有 enemy 有）：tier → [w, d, h] 米
      tierSizes: Object.freeze(
        row.tierSizes && typeof row.tierSizes === 'object' && !Array.isArray(row.tierSizes)
          ? Object.fromEntries(Object.entries(row.tierSizes)
            .filter(([, size]) => Array.isArray(size) && size.length === 3)
            .map(([tier, size]) => [String(tier), Object.freeze(size.map(Number))]))
          : {},
      ),
      color: typeof row.color === 'string' ? row.color : null,
      label: String(row.label || ''),
      collide: row.collide !== false,
    })),
);

// ---------------------------------------------------------------------------
// NPC / 任务（TASK-052 §6.2 / §6.3）：字段键 / 枚举 / 范围。
// 与 scripts/content_registry.py 的 NPC_ATTR_SPECS / QUEST_ATTR_SPECS 逐项一致，
// 跨语言测试（workbench/tests/npc-quest.test.mjs）用 Python 现算比对。
// 裁决 A1：朝向键名 npc_facing（顶层平铺字段已有 facing，attrs.facing 会触发 MARKER_ATTRS_SHADOW）。
// ---------------------------------------------------------------------------
export const NPC_KIND = 'npc';
export const QUEST_KIND = 'quest';

export const NPC_ATTR_SPECS = Object.freeze({
  nrole: Object.freeze({ type: 'enum', values: Object.freeze(['guide', 'narrative', 'trade', 'quest', 'escort', 'ambient']), label: 'NPC 类别' }),
  npc_facing: Object.freeze({ type: 'number', min: 0, max: 360, label: '朝向（度）' }),
  radius: Object.freeze({ type: 'number', min: 50, max: 1000, label: '交互半径（cm）' }),
  reveal: Object.freeze({ type: 'enum', values: Object.freeze(['must_see', 'on_look']), label: '可见方式' }),
  hint: Object.freeze({ type: 'string', label: '一句话提示' }),
});

export const QUEST_ATTR_SPECS = Object.freeze({
  qrole: Object.freeze({ type: 'enum', values: Object.freeze(['giver', 'target', 'turnin']), label: '任务角色' }),
  qname: Object.freeze({ type: 'string', label: '任务名称' }),
  qid: Object.freeze({ type: 'string', label: '任务编号' }),
  npc: Object.freeze({ type: 'npc-ref', label: '关联 NPC' }),
});

// ---------------------------------------------------------------------------
// 批 5（TASK-053 §6 / §12-A1..A4）：演出 / 镜头 / 音频 的字段规格。
// 与 scripts/content_registry.py 的 CUTSCENE_ATTR_SPECS … AUDIO_ATTR_SPECS 逐项一致，
// 跨语言测试（workbench/tests/batch5.test.mjs）用 Python 现算比对。
// 值只能是标量或标量数组；朝向 cam_facing；备注 memo。
// ---------------------------------------------------------------------------
export const CUTSCENE_KIND = 'cutscene';
export const CAMERA_KIND = 'camera';
export const AUDIO_KIND = 'audio';

export const CUTSCENE_ATTR_SPECS = Object.freeze({
  duration: Object.freeze({ type: 'number', min: 0, max: 600, label: '时长（秒）' }),
  skippable: Object.freeze({ type: 'bool', label: '可跳过' }),
  entry_ref: Object.freeze({ type: 'string', label: '节拍条目 id' }),
  // 旧字段：内容描述的旧存放处；与新 marker.note 合并显示，仍然允许读入。
  memo: Object.freeze({ type: 'string', label: '内容描述（旧备注）' }),
});

export const CAMERA_ATTR_SPECS = Object.freeze({
  cam_facing: Object.freeze({ type: 'number', min: 0, max: 360, label: '朝向（度）' }),
  cam_control: Object.freeze({ type: 'enum', values: Object.freeze(['free', 'locked']), label: '过程中玩家是否可控制' }),
  cam_need: Object.freeze({ type: 'string', label: '镜头需求' }),
  memo: Object.freeze({ type: 'string', label: '内容描述（旧备注）' }),
});

/** 镜头旧版本的三项（俯仰 / 臂长 / 净空要求）；老数据允许留着，只不再读取 / 显示。 */
export const CAMERA_LEGACY_ATTRS = Object.freeze(['pitch', 'arm', 'clearance']);

export const AUDIO_ATTR_SPECS = Object.freeze({
  atype: Object.freeze({ type: 'enum', values: Object.freeze(['ambient', 'event', 'music']), label: '音频类型' }),
  radius: Object.freeze({ type: 'number', min: 0, max: 10000, label: '半径（cm，0 = 全局）' }),
  memo: Object.freeze({ type: 'string', label: '备注' }),
});

export const BATCH5_KINDS = Object.freeze(['cutscene', 'camera', 'audio']);

// 2026-12-22：白盒「概念图」引用气泡图的图位；尺寸 / 高度偏移 / 朝向落 attrs。
export const CONCEPT_KIND = 'concept';
export const CONCEPT_ATTR_SPECS = Object.freeze({
  concept_bubble: Object.freeze({ type: 'string', label: '引用的概念图（气泡 id）' }),
  concept_width: Object.freeze({ type: 'number', min: 0.1, label: '宽度（米）' }),
  concept_lift: Object.freeze({ type: 'number', label: '高度偏移（米）' }),
  concept_yaw: Object.freeze({ type: 'number', label: '朝向（度）' }),
});

/** kind → attrs 规格（npc / quest / 批 5 三类 / 概念图）；其它 kind 返回空对象。 */
export function attrSpecsOf(kind) {
  if (kind === NPC_KIND) return NPC_ATTR_SPECS;
  if (kind === QUEST_KIND) return QUEST_ATTR_SPECS;
  if (kind === CUTSCENE_KIND) return CUTSCENE_ATTR_SPECS;
  if (kind === CAMERA_KIND) return CAMERA_ATTR_SPECS;
  if (kind === AUDIO_KIND) return AUDIO_ATTR_SPECS;
  if (kind === CONCEPT_KIND) return CONCEPT_ATTR_SPECS;
  return {};
}

/** 批 5 三类的整份字段规格（JSON 友好），给跨语言对账用。 */
export function batch5Spec() {
  return JSON.parse(JSON.stringify({
    cutscene: { kind: CUTSCENE_KIND, attrs: CUTSCENE_ATTR_SPECS },
    camera: { kind: CAMERA_KIND, attrs: CAMERA_ATTR_SPECS },
    audio: { kind: AUDIO_KIND, attrs: AUDIO_ATTR_SPECS },
  }));
}

/** 整份 NPC / 任务字段规格（JSON 友好），给跨语言对账用。 */
export function npcQuestSpec() {
  return JSON.parse(JSON.stringify({
    npc: { kind: NPC_KIND, attrs: NPC_ATTR_SPECS },
    quest: { kind: QUEST_KIND, attrs: QUEST_ATTR_SPECS },
  }));
}

export const CLASS_NAMES = Object.freeze(ROWS.map((row) => row.class));

/** 出占位的类（enemy / mechanism / scene）：不含 none 与 other。 */
export const PLACEHOLDER_CLASS_NAMES = Object.freeze(
  CLASS_NAMES.filter((name) => name && name !== NONE_CLASS && name !== OTHER_CLASS),
);

function rowFor(className) {
  return ROWS.find((row) => row.class === className) || ROWS.find((row) => row.class === OTHER_CLASS) || null;
}

/** kind → 注册表类名（含 "none"）；未注册返回 ''。 */
export function classOfKind(kind) {
  if (typeof kind !== 'string' || !kind) return '';
  const row = ROWS.find((item) => item.kinds.includes(kind));
  return row ? row.class : '';
}

export function isRegisteredKind(kind) {
  return Boolean(classOfKind(kind));
}

/** 占位用类名：none → ''（不出占位）；未注册 → 'other'；已注册 → 类名。 */
export function placeholderClassOf(kind) {
  const className = classOfKind(kind);
  if (className) return className === NONE_CLASS ? '' : className;
  return typeof kind === 'string' && kind ? OTHER_CLASS : '';
}

/** kind → 占位类名（老名字，注册表里的 none 记空串、其余同 placeholderClassOf）。 */
export function kindClassMap() {
  const out = {};
  for (const row of ROWS) {
    if (!row.class || row.class === NONE_CLASS) continue;
    for (const kind of row.kinds) out[kind] = row.class;
  }
  return out;
}

export function styleOf(className) {
  const row = rowFor(className);
  return { shape: row ? row.shape : 'box', size: row ? [...row.size] : [0, 0, 0] };
}

export function colorOf(className) {
  const row = rowFor(className);
  return row && row.color ? row.color : null;
}

export function labelOf(className) {
  const row = rowFor(className);
  return row && row.label ? row.label : className;
}

/** 某类按档位的默认占位尺寸（米）；类没有这张表时返回空对象。 */
export function tierSizesOf(className) {
  const row = rowFor(className);
  const out = {};
  if (!row || !row.tierSizes) return out;
  for (const [tier, size] of Object.entries(row.tierSizes)) out[tier] = [...size];
  return out;
}

/** 某类某档的默认尺寸；档位为空 / 未登记返回 null（调用方回退到 styleOf 的类级尺寸）。 */
export function tierSizeOf(className, tier) {
  if (typeof tier !== 'string' || !tier) return null;
  return tierSizesOf(className)[tier] || null;
}

export function collideOf(className) {
  const row = rowFor(className);
  return row ? row.collide : true;
}

/** 文档里 kind 未注册的标记清单（保序）：[{id, kind}]。空 kind / 非字符串不算。 */
export function unregisteredMarkers(markers) {
  return (markers || [])
    .filter((marker) => marker && typeof marker.kind === 'string' && marker.kind && !isRegisteredKind(marker.kind))
    .map((marker) => ({ id: String(marker.id || ''), kind: marker.kind }));
}

/** 整份注册表（JSON 友好），给跨语言对账用。 */
export function registrySpec() {
  return JSON.parse(JSON.stringify(registryData));
}

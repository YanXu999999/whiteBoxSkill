// 新建构件 / 放置工具的默认参数：全工作台共用一份（存在本机），只影响「下一次创建」。
// 纯数据 + 纯函数，不依赖 DOM / Electron；默认值以这里为准，编辑与放置工具都从这里取。
import { SHAPE_KINDS } from './model.js';

const ALLOWED_ROT = [0, 90, 180, 270];

/** 16 种基础构件的默认尺寸（米，长 × 宽 × 高）与朝向。 */
const BASIC_DEFAULT_SIZE = {
  floor: [4, 4, 0.4],
  wall: [0.3, 4, 3],
  ramp: [4, 3, 2],
  stair: [3, 3, 2],
  platform: [2, 2, 0.4],
  bridge: [6, 2.4, 0.4],
  doorway: [0.3, 1.24, 2.22],
  window: [0.3, 2, 1.2],
  railing: [4, 0.2, 1],
  prop: [1, 1, 1],
  door: [1, 1, 1],
  cylinder: [1, 1, 1],
  cone: [1, 1, 1],
  cube: [1, 1, 1],
  porch: [1, 1, 1],
  ledge: [1, 1, 1],
  ceiling: [4, 4, 0.2],
};

/** 基础构件的可编辑字段：长 / 宽 / 高 / 角度。 */
export const BASIC_FIELDS = [
  { key: 'l', label: '长', min: 0.05, max: 200, step: 0.1 },
  { key: 'w', label: '宽', min: 0.05, max: 200, step: 0.1 },
  { key: 'h', label: '高', min: 0.05, max: 200, step: 0.1 },
  { key: 'rot', label: '角度', min: 0, max: 270, step: 90, options: ALLOWED_ROT },
];

/** 13 种放置工具的新建默认值：按左栏分组，字段名与创建函数的 ctx 参数对齐。 */
export const TOOL_GROUPS = [
  {
    id: 'room', label: '房间', hint: '拖框决定长宽；单击按这里的默认尺寸。',
    fields: [
      { key: 'width', label: '房间长', def: 6, min: 2.4, max: 60, step: 0.1 },
      { key: 'depth', label: '房间宽', def: 5, min: 2.4, max: 60, step: 0.1 },
      { key: 'wallHeight', label: '墙高', def: 3, min: 0.6, max: 20, step: 0.1 },
      { key: 'wallThickness', label: '墙厚', def: 0.3, min: 0.15, max: 0.6, step: 0.05 },
      { key: 'floorThickness', label: '地面厚', def: 0.4, min: 0.1, max: 1, step: 0.05 },
    ],
  },
  {
    id: 'corridor', label: '通道', hint: '沿折线创建；净宽与墙高在建的时候生效。',
    fields: [
      { key: 'width', label: '净宽', def: 2.4, min: 1, max: 12, step: 0.1 },
      { key: 'wallHeight', label: '墙高', def: 3, min: 0.6, max: 20, step: 0.1 },
      { key: 'wallThickness', label: '墙厚', def: 0.3, min: 0.15, max: 0.6, step: 0.05 },
      { key: 'floorThickness', label: '地面厚', def: 0.4, min: 0.1, max: 1, step: 0.05 },
    ],
  },
  {
    id: 'polyroom', label: '自定义房间', hint: '轮廓自己画；墙高 / 墙厚用这里的默认值。',
    fields: [
      { key: 'wallHeight', label: '墙高', def: 3, min: 0.6, max: 20, step: 0.1 },
      { key: 'wallThickness', label: '墙厚', def: 0.3, min: 0.15, max: 0.6, step: 0.05 },
    ],
  },
  {
    id: 'platform', label: '矩形平台', hint: '没有墙的房间：只有地面 + 板厚；拖框决定长宽。',
    fields: [
      { key: 'width', label: '平台长', def: 4, min: 0.6, max: 60, step: 0.1 },
      { key: 'depth', label: '平台宽', def: 4, min: 0.6, max: 60, step: 0.1 },
      { key: 'floorThickness', label: '地面厚', def: 0.4, min: 0.05, max: 2, step: 0.05 },
    ],
  },
  {
    id: 'polyplatform', label: '自定义平台', hint: '轮廓自己画；只生成地面（没有墙、没有门）。',
    fields: [
      { key: 'floorThickness', label: '地面厚', def: 0.4, min: 0.05, max: 2, step: 0.05 },
    ],
  },
  {
    id: 'wall', label: '墙', hint: '拖一条墙；单击按默认墙长，墙厚即拖框的短边。',
    fields: [
      { key: 'length', label: '墙长', def: 4, min: 0.6, max: 60, step: 0.1 },
      { key: 'thickness', label: '墙厚', def: 0.3, min: 0.2, max: 0.5, step: 0.05 },
      { key: 'wallHeight', label: '墙高', def: 3, min: 0.6, max: 20, step: 0.1 },
    ],
  },
  {
    id: 'railing', label: '栏杆', hint: '拖一条栏杆；单击按默认长度，厚度即拖框的短边，高度按这里的默认值。',
    fields: [
      { key: 'length', label: '栏杆长', def: 4, min: 0.3, max: 60, step: 0.1 },
      { key: 'thickness', label: '栏杆厚', def: 0.1, min: 0.05, max: 0.3, step: 0.01 },
      { key: 'railingHeight', label: '栏杆高', def: 1, min: 0.2, max: 20, step: 0.1 },
    ],
  },
  {
    id: 'door', label: '门', hint: '门宽 / 门高不会低于角色胶囊要求（按当前关卡的 3C 数值兜底）。',
    fields: [
      { key: 'width', label: '门宽', def: 1.04, min: 0.6, max: 2.4, step: 0.02 },
      { key: 'height', label: '门高', def: 1.92, min: 1.2, max: 4, step: 0.02 },
      { key: 'thickness', label: '门厚', def: 0.15, min: 0.1, max: 0.5, step: 0.05 },
    ],
  },
  {
    id: 'window', label: '窗', hint: '窗台高从房间地面算起；窗高会自动夹在墙高以内。',
    fields: [
      { key: 'width', label: '窗宽', def: 1.2, min: 0.4, max: 6, step: 0.05 },
      { key: 'height', label: '窗高', def: 1.2, min: 0.3, max: 6, step: 0.05 },
      { key: 'sill', label: '窗台高', def: 1, min: 0, max: 5, step: 0.05 },
      { key: 'thickness', label: '墙厚', def: 0.3, min: 0.15, max: 0.6, step: 0.05 },
    ],
  },
  {
    id: 'porch', label: '门廊', hint: '洞口 + 顶板 + 两根柱；改默认值只影响下一次。',
    fields: [
      { key: 'width', label: '洞口宽', def: 1.6, min: 0.8, max: 6, step: 0.05 },
      { key: 'height', label: '净高', def: 2.2, min: 0.6, max: 6, step: 0.05 },
      { key: 'thickness', label: '墙厚', def: 0.3, min: 0.15, max: 0.6, step: 0.05 },
      { key: 'canopyDepth', label: '顶板挑出', def: 1.2, min: 0.2, max: 4, step: 0.05 },
      { key: 'canopyThickness', label: '顶板厚', def: 0.25, min: 0.05, max: 1, step: 0.05 },
      { key: 'postSize', label: '柱截面', def: 0.3, min: 0.1, max: 0.8, step: 0.05 },
    ],
  },
  {
    id: 'ledge', label: '窄檐', hint: '必须挂墙；宽 / 挑出 / 距地高 / 板厚只影响新建。',
    fields: [
      { key: 'width', label: '沿墙长', def: 3, min: 0.6, max: 12, step: 0.1 },
      { key: 'depth', label: '挑出', def: 0.8, min: 0.2, max: 4, step: 0.1 },
      { key: 'height', label: '距地高', def: 0.5, min: 0.05, max: 20, step: 0.05 },
      { key: 'thickness', label: '板厚', def: 0.2, min: 0.05, max: 0.6, step: 0.05 },
    ],
  },
  {
    id: 'bridge', label: '桥 / 断桥', hint: '只影响新建，断桥共用同一套；栏杆填 1 = 两侧栏杆、0 = 不设。',
    fields: [
      { key: 'width', label: '桥面宽', def: 2.4, min: 1, max: 12, step: 0.1 },
      { key: 'floorThickness', label: '桥面厚', def: 0.4, min: 0.1, max: 1, step: 0.05 },
      { key: 'archHeight', label: '拱高', def: 0, min: 0, max: 8, step: 0.1 },
      { key: 'railing', label: '栏杆', def: 1, min: 0, max: 1, step: 1 },
      { key: 'wallThickness', label: '侧墙厚', def: 0, min: 0, max: 0.6, step: 0.05 },
    ],
  },
  {
    id: 'cylinder', label: '圆柱', hint: '拖出直径；单击按默认直径与高。',
    fields: [
      { key: 'diameter', label: '直径', def: 1.5, min: 0.3, max: 10, step: 0.1 },
      { key: 'height', label: '高', def: 3, min: 0.3, max: 20, step: 0.1 },
    ],
  },
  {
    id: 'cone', label: '圆锥', hint: '拖出直径；单击按默认直径与高。',
    fields: [
      { key: 'diameter', label: '直径', def: 2, min: 0.3, max: 10, step: 0.1 },
      { key: 'height', label: '高', def: 3, min: 0.3, max: 20, step: 0.1 },
    ],
  },
  {
    id: 'cube', label: '立方体', hint: '拖出底面；单击按默认底面与高。',
    fields: [
      { key: 'length', label: '底面长', def: 2, min: 0.3, max: 20, step: 0.1 },
      { key: 'depth', label: '底面宽', def: 2, min: 0.3, max: 20, step: 0.1 },
      { key: 'height', label: '高', def: 3, min: 0.3, max: 20, step: 0.1 },
    ],
  },
  {
    id: 'stair', label: '楼梯', hint: '像通道一样连续点起点 / 拐点，双击或 Enter 完成；转角只支持 90° / 180°，转角处自动生成平台；级数 = 该段飞行水平长度 ÷ 单级步长，总升高 = 总级数 × 单级高；默认 18 × 28 cm（约 32.7°）；直线 / 圆弧在右栏选。',
    fields: [
      { key: 'width', label: '梯段宽', def: 1.2, min: 0.3, max: 12, step: 0.1 },
      { key: 'stepHeight', label: '单级高', def: 0.18, min: 0.05, max: 1, step: 0.01 },
      { key: 'stepRun', label: '单级步长', def: 0.28, min: 0.05, max: 2, step: 0.01 },
      { key: 'curveAngle', label: '弯曲角度', def: 90, min: 5, max: 180, step: 1 },
    ],
  },
  {
    id: 'deck', label: '平台', hint: '拖出平面；「距地高」默认 3 m，「板厚」向下；支承形式在右栏选立柱 / 填充；可走，落在承托面上自动挂载。',
    fields: [
      { key: 'length', label: '平台长', def: 4, min: 0.6, max: 60, step: 0.1 },
      { key: 'depth', label: '平台宽', def: 4, min: 0.6, max: 60, step: 0.1 },
      { key: 'height', label: '距地高', def: 3, min: 0.05, max: 20, step: 0.05 },
      { key: 'thickness', label: '板厚', def: 0.2, min: 0.05, max: 2, step: 0.05 },
    ],
  },
  {
    id: 'mountain', label: '山体', hint: '多边形底面 + 山高 + 斜坡收边；2D / 3D 按顶面内收的斜坡山体画，整块挡人不可走。',
    fields: [
      { key: 'height', label: '山高', def: 12, min: 0.1, max: 200, step: 0.1 },
      { key: 'slope', label: '斜坡收边', def: 8, min: 0, max: 200, step: 0.1 },
    ],
  },
];

export const BASIC_KINDS = SHAPE_KINDS.slice();

const FIELD_MAP = new Map();
for (const field of BASIC_FIELDS) {
  for (const kind of BASIC_KINDS) FIELD_MAP.set(`basic.${kind}.${field.key}`, field);
}
for (const group of TOOL_GROUPS) {
  for (const field of group.fields) FIELD_MAP.set(`${group.id}.${field.key}`, field);
}

/** 全部默认值（扁平键）：`basic.floor.l` / `room.width` / `bridge.railing` … */
export function defaultValues() {
  const values = {};
  for (const kind of BASIC_KINDS) {
    const size = BASIC_DEFAULT_SIZE[kind] || [1, 1, 1];
    values[`basic.${kind}.l`] = size[0];
    values[`basic.${kind}.w`] = size[1];
    values[`basic.${kind}.h`] = size[2];
    values[`basic.${kind}.rot`] = 0;
  }
  for (const group of TOOL_GROUPS) {
    for (const field of group.fields) values[`${group.id}.${field.key}`] = field.def;
  }
  return values;
}

export const DEFAULT_VALUES = defaultValues();

export const CREATION_DEFAULTS_KEY = 'lw.creationDefaults';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/** 外部读到的默认值 → 只保留已知键，坏值退回默认；数字按字段上下限夹住。 */
export function normalizeCreationDefaults(raw) {
  const values = defaultValues();
  const source = raw && typeof raw === 'object' && raw.values && typeof raw.values === 'object'
    ? raw.values
    : (raw && typeof raw === 'object' ? raw : {});
  for (const [key, fallback] of Object.entries(values)) {
    if (!(key in source)) continue;
    const meta = FIELD_MAP.get(key);
    const n = Number(source[key]);
    if (!Number.isFinite(n)) continue;
    if (meta && Array.isArray(meta.options)) {
      values[key] = meta.options.includes(Math.round(n)) ? Math.round(n) : fallback;
    } else if (meta) {
      values[key] = Math.round(clamp(n, meta.min, meta.max) * 1000) / 1000;
    }
  }
  return { values };
}

export function readCreationDefaults(storage) {
  try {
    const raw = storage && storage.getItem ? storage.getItem(CREATION_DEFAULTS_KEY) : null;
    if (!raw) return normalizeCreationDefaults(null);
    return normalizeCreationDefaults(JSON.parse(raw));
  } catch {
    return normalizeCreationDefaults(null);
  }
}

export function writeCreationDefaults(storage, defaults) {
  try {
    if (!storage || !storage.setItem) return false;
    storage.setItem(CREATION_DEFAULTS_KEY, JSON.stringify(normalizeCreationDefaults(defaults)));
    return true;
  } catch {
    return false;
  }
}

/** 基础构件的默认尺寸；门洞的宽 / 高按角色胶囊兜底（不会比胶囊要求更小）。 */
export function shapeSizeFor(kind, metrics, defaults) {
  const values = (defaults && defaults.values) || DEFAULT_VALUES;
  const size = [
    Number(values[`basic.${kind}.l`]) || 1,
    Number(values[`basic.${kind}.w`]) || 1,
    Number(values[`basic.${kind}.h`]) || 1,
  ];
  if (kind === 'doorway') {
    const r = Number(metrics && metrics.capsuleRadius) || 0.42;
    const h = Number(metrics && metrics.capsuleHeight) || 1.92;
    size[1] = Math.max(size[1], r * 2 + 0.4);
    size[2] = Math.max(size[2], h + 0.3);
  }
  return size.map((value) => Math.round(value * 1000) / 1000);
}

export function shapeRotFor(kind, defaults) {
  const values = (defaults && defaults.values) || DEFAULT_VALUES;
  const rot = Math.round(Number(values[`basic.${kind}.rot`]) || 0);
  return ALLOWED_ROT.includes(rot) ? rot : 0;
}

/** 单击创建时的默认足迹（宽 × 深，米）；没有足迹的工具（折线类）返回 null。 */
export function toolFootprint(toolId, defaults) {
  const values = (defaults && defaults.values) || DEFAULT_VALUES;
  const at = (key) => Number(values[key]);
  switch (toolId) {
    case 'room': return [at('room.width'), at('room.depth')];
    case 'platform': return [at('platform.width'), at('platform.depth')];
    case 'wall': return [at('wall.length'), at('wall.thickness')];
    case 'railing': return [at('railing.length'), at('railing.thickness')];
    case 'door': return [at('door.width'), at('door.thickness')];
    case 'window': return [at('window.width'), at('window.thickness')];
    case 'porch': return [at('porch.width'), at('porch.thickness')];
    case 'ledge': return [at('ledge.width'), at('ledge.depth')];
    case 'cylinder': return [at('cylinder.diameter'), at('cylinder.diameter')];
    case 'cone': return [at('cone.diameter'), at('cone.diameter')];
    case 'cube': return [at('cube.length'), at('cube.depth')];
    case 'deck': return [at('deck.length'), at('deck.depth')];
    default: return null;
  }
}

/** 折线工具的新建净宽：预览带与实际创建同源。 */
export function toolPathWidth(toolId, defaults) {
  const values = (defaults && defaults.values) || DEFAULT_VALUES;
  if (toolId === 'corridor') return Number(values['corridor.width']);
  if (toolId === 'bridge' || toolId === 'brokenbridge') return Number(values['bridge.width']);
  return 0;
}

/** 创建函数需要的 ctx 覆盖：字段名与 leveltools 里的 `ctx.xxx ?? DEFAULT_*` 对齐。 */
export function toolCreateCtx(toolId, defaults) {
  const values = (defaults && defaults.values) || DEFAULT_VALUES;
  const at = (key) => Number(values[key]);
  switch (toolId) {
    case 'room':
      return {
        wallHeight: at('room.wallHeight'),
        wallThickness: at('room.wallThickness'),
        floorThickness: at('room.floorThickness'),
      };
    case 'corridor':
      return {
        width: at('corridor.width'),
        wallHeight: at('corridor.wallHeight'),
        wallThickness: at('corridor.wallThickness'),
        floorThickness: at('corridor.floorThickness'),
      };
    case 'polyroom':
      return { wallHeight: at('polyroom.wallHeight'), wallThickness: at('polyroom.wallThickness') };
    case 'platform':
      return { floorThickness: at('platform.floorThickness') };
    case 'polyplatform':
      return { floorThickness: at('polyplatform.floorThickness') };
    case 'wall':
      return { wallHeight: at('wall.wallHeight') };
    case 'railing':
      return { railingHeight: at('railing.railingHeight') };
    case 'door':
      return { width: at('door.width'), height: at('door.height'), thickness: at('door.thickness') };
    case 'window':
      return {
        width: at('window.width'),
        height: at('window.height'),
        sill: at('window.sill'),
        thickness: at('window.thickness'),
      };
    case 'porch':
      return {
        width: at('porch.width'),
        height: at('porch.height'),
        thickness: at('porch.thickness'),
        canopyDepth: at('porch.canopyDepth'),
        canopyThickness: at('porch.canopyThickness'),
        postSize: at('porch.postSize'),
      };
    case 'ledge':
      return {
        width: at('ledge.width'),
        depth: at('ledge.depth'),
        height: at('ledge.height'),
        thickness: at('ledge.thickness'),
      };
    case 'bridge':
    case 'brokenbridge':
      return {
        width: at('bridge.width'),
        floorThickness: at('bridge.floorThickness'),
        wallThickness: at('bridge.wallThickness'),
        archHeight: at('bridge.archHeight'),
        railing: at('bridge.railing') >= 1,
      };
    case 'cylinder':
    case 'cone':
    case 'cube':
      return { height: at(`${toolId}.height`) };
    case 'stair':
      return {
        width: at('stair.width'),
        stepHeight: at('stair.stepHeight'),
        stepRun: at('stair.stepRun'),
        curveAngle: at('stair.curveAngle'),
      };
    case 'deck':
      return { height: at('deck.height'), thickness: at('deck.thickness') };
    case 'mountain':
      return { height: at('mountain.height'), slope: at('mountain.slope') };
    default:
      return {};
  }
}

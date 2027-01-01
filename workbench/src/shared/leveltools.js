// 逐区白盒的便捷工具：房间类型（房间 / 自定义房间 / 矩形平台 / 自定义平台）/ 折线通道 / 门窗 / 窄檐 / 桥 / 装饰体块。
//
// 口径（2026-12，用户拍板）：
//   房间：地面 + 四面墙 + 一扇门（默认南墙居中）；墙在门洞处断开，门板填缺口，
//         门高小于墙高时补过梁；墙和门不重叠。
//   平台：没有墙的房间 —— 只有地面 + 板厚，不带墙、不带门（矩形 / 自定义两种）。
//   通道：折线中心线（可带坡度 / 任意方向）+ 每段一块地面 + 两侧竖直墙 + 转角平台；拖 / 改点时地面和墙一起重算。
//   门窗族（门 / 门廊 / 窗户）：都挂墙断墙、拖离合回；窗额外保留窗台段并出窗台板（§9.3.4 / D5）。
//   窄檐：必须挂墙（D1），宿主墙删了窄檐一起删；桥 / 断桥每段一块可走桥面。
//   装饰：圆柱 / 圆锥 / 立方体 / 墙 / 栏杆。落点下面有承托面就贴上去，并**挂载**在托住它的那个构件上
//         （房间类型 / 通道 / 桥 / 断桥 / 窄檐）：宿主平移 / 缩放 / 镜像 / 删除时装饰跟着走，
//         但**装饰自己的尺寸不跟宿主缩放**（房间变大，椅子还是原来那么大，只是位置按比例挪）。
//         落点下面什么面都没有也能放 —— 这时没有挂载关系，停在落点高度。
//
// 数据：`birdseye.tools[]` 存参数（唯一可编辑源），`birdseye.shapes[]` 是由参数
// 物化出来的实体几何。工作台每次编辑后重算 shapes；构建包 / UE 仍只读普通 shapes，
// 所以下游协议不变（只是 kind 多了 door / cylinder / cone / cube / porch / ledge）。
//
// 纯函数：不依赖 DOM / Electron，可直接被 node --test 调用。

import {
  polylineLength, roundTo, translateAabb, unionAabb, pointSegmentDistance,
} from './geometry.js';
import { nextShapeId, nextMarkerId } from './edit.js';
import { makeObb, obbAabb, obbAxes, obbPlanPolygon, pointInObbPlan } from './obb.js';
import { frameFromBox, frameFromObb, frameIsAxisAligned, framePoint, frameProject } from './sideframe.js';
import { applySegmentSlope, MAX_SLOPE_DEG } from './corridor-slope.js';
import { SPAN_TYPES, clearEndLinkAnchors } from './end-link.js';
import {
  normDeg, planBoxAabb, planBoxOf, pointInPlanBox, rotatePlanBox, rotatePoint,
} from './rotation.js';
import {
  DECOR_ROTATE_AXES, decorAngles, decorFrame, decorObbOf, decorShapeTilted, decorTilted, isDecor3dTool,
} from './decor-rotation.js';
import {
  applyMatrixToPoint, applyTiltTransformsToParts, isRoomTiltTool, matrixToObbAngles, multiplyMatrices,
  roomTiltOf, roomTiltPivot, roomTiltRotation, roomTiltTransformsOf, roomTilted, rotationFromObbAngles,
  rotatePointAboutPivot,
} from './room-tilt.js';
import {
  applySnapshotsRotation, markersInTool, remapMarkers, rotateMarkers, rotateMarkersByTilt,
  snapshotMarkersForRotation, translateMarkers,
} from './host-follow.js';
export { markersInTool, attachedCounts, markerInTool } from './host-follow.js';
export {
  TILT_TOOL_TYPES, ROOM_TILT_PITCH_LIMIT, isRoomTiltType, isRoomTiltTool, roomTiltOf, roomTilted,
  roomTiltPivot, roomTiltRotation, roomTiltTransformsOf, rotationFromObbAngles, matrixToObbAngles,
  multiplyMatrices, applyMatrixToPoint, rotatePointAboutPivot, identityMatrix,
} from './room-tilt.js';
import {
  bandCutInterval, corridorBands, corridorOpenings, roomCutBands, roomOpenings,
} from './wallcut.js';
import {
  CUT_KIND, CUT_MIN_SIZE, CUT_DEFAULT_WIDTH, CUT_DEFAULT_HEIGHT,
  CUT_FLOOR_OWNER_TYPES, CUT_MOUNTAIN_HOST_TYPES, applyCutTools, cutPanelObb, isCutTool, isFloorCutTool,
  isMountainCutTool, mountainCutOf, mountainCutPanelObb,
} from './cut.js';
import {
  addProtoNeed, addProtoPlacement, updateProtoPlacement, protoBlock, isMechanismKind,
} from './prototypes.js';
import { generateMountain } from './mountain-gen.js';
import { MOUNTAIN_PARTS } from './mountain-parts.js';
import { buildModel } from './model.js';
import {
  applyAdjustmentPoint, applyAdjustmentShearPoint, clipPolyToRect, collectBoundaryEdges, connectorTriangles, convexHull,
  floorBasePolygon, isRoomAdjustTool, meshAabb, meshFromTrianglePoints, normalizeRect, polygonSignedArea2,
  prismMesh, r6, rectsOverlap, triangulatePoly2,
} from './local-floor.js';

export const DEFAULT_WALL_HEIGHT = 3;
export const DEFAULT_WALL_THICKNESS = 0.3;
export const DEFAULT_FLOOR_THICKNESS = 0.4;
export const DEFAULT_CORRIDOR_WIDTH = 2.4;
export const DEFAULT_CYLINDER_HEIGHT = 3;
export const DEFAULT_DOOR_THICKNESS = 0.15;
// ---------------------------------------------------------------------------
// 可交互门（2026-12-31 批次②a）：工具类型 mechdoor = 「能开的门」。
// 装饰门（type 'door'）一个字节都不变；可交互门挂墙开洞但不物化门板，洞的位置放一处
// 「机关_门01」的机关落点（prototypes.placements[]），洞的宽高由落点 params 派生。
// ---------------------------------------------------------------------------
/** 可交互门的工具类型（英文标识，不复用装饰门的 'door'）。 */
export const MECH_DOOR_TYPE = 'mechdoor';
/** 可交互门绑定的机关原型（与 builtin-prototypes/原型清单.json 的名字一致）。 */
export const MECH_DOOR_PROTO_NAME = '机关_门01';
export const MECH_DOOR_PROTO_SOURCE = 'mech.door01';
/** 门高 ≤ 墙高 − 0.20 m：顶上给过梁留白（不裁剪，超了拒绝）。 */
export const MECH_DOOR_LINTEL = 0.2;
/** 门宽 ≤ 该段墙长 − 0.40 m：两端给留白（不裁剪，超了拒绝）。 */
export const MECH_DOOR_JAMB = 0.4;
/** 门01 的 paramSpecs 上下限（cm）；坑位 = 落点 params，单位是厘米。 */
export const MECH_DOOR_PARAM_LIMITS = Object.freeze({
  doorWidth: Object.freeze({ min: 60, max: 600 }),
  doorHeight: Object.freeze({ min: 150, max: 600 }),
  doorThickness: Object.freeze({ min: 2, max: 60 }),
});
/** 门01 的非尺寸参数默认值（行为参数只在「逐区投放」的落点条目里填，白盒面板不露）。 */
export const MECH_DOOR_BEHAVIOR_DEFAULTS = Object.freeze({
  doorThickness: 8, openAngle: 100, openTime: 0.6, interactRadius: 250,
});
export const HOST_SNAP = 0.65;
export const HOST_DETACH = 0.9;
/** 窄檐新建时的吸附半径：拖在房间 / 通道里不限距离，落在外面时墙在 3 m 内也自动贴上去。 */
export const LEDGE_HOST_SNAP = 3;
export const MIN_ROOM = 2.4;
/** 平台最小边（没有墙，不受房间 2.4 m 的墙厚约束）。 */
export const MIN_PLATFORM = 0.6;
export const MIN_CORRIDOR_WIDTH = 1;
export const MIN_WALL_HEIGHT = 0.6;
// §9.3.3 新工具默认值：窄檐宽 3 × 挑出 0.8 × 板厚 0.2；门廊顶板挑出 1.2 / 厚 0.25 / 柱截面 0.3。
export const DEFAULT_LEDGE_WIDTH = 3;
export const DEFAULT_LEDGE_DEPTH = 0.8;
export const DEFAULT_LEDGE_THICKNESS = 0.2;
/** 窄檐距地高度默认值（口径未定，取 0.5 m：能踩上去的一级台阶，面板里可改）。 */
export const DEFAULT_LEDGE_HEIGHT = 0.5;
export const DEFAULT_BRIDGE_WIDTH = 2.4;
/** 拱桥：一块桥面的目标长度（米）。切得越短越像圆弧，块数也越多。 */
export const ARCH_SEGMENT_STEP = 1.2;
/** 拱桥单桥分块上限（防超长桥切出上千块）。 */
export const MAX_ARCH_SEGMENTS = 60;
/** 桥两侧矮墙高（wallThickness > 0 时才有，与栏杆同高）。 */
export const BRIDGE_SIDE_WALL_HEIGHT = 1;
export const RAILING_HEIGHT = 1;
export const RAILING_THICKNESS = 0.1;
export const DEFAULT_PORCH_WIDTH = 1.6;
export const DEFAULT_PORCH_HEIGHT = 2.2;
export const DEFAULT_CANOPY_DEPTH = 1.2;
export const DEFAULT_CANOPY_THICKNESS = 0.25;
export const DEFAULT_POST_SIZE = 0.3;
export const DEFAULT_WINDOW_WIDTH = 1.2;
export const DEFAULT_WINDOW_SILL = 1;
export const DEFAULT_WINDOW_HEIGHT = 1.2;
export const DEFAULT_SILL_EXTRA = 0.1;
export const DEFAULT_SILL_THICKNESS = 0.12;
export const DEFAULT_CONE_HEIGHT = 3;
export const DEFAULT_CUBE_HEIGHT = 3;
/** 2026-12-16：装饰里新增可走的楼梯 / 平台（挂载口径与立方体、圆锥一致）。
 *  2026-12-17：楼梯改成「起点 → 终点」折线式绘制（直线 / 圆弧），级数 = 水平长度 ÷ 单步步长。 */
export const DEFAULT_STAIR_WIDTH = 1.2;
/** 2026-12-17 用户拍板：默认 18 cm 高 × 28 cm 步长（约 32.7°，接近常见楼梯；旧的 20×20=45° 太陡）。 */
export const DEFAULT_STAIR_STEP_HEIGHT = 0.18;
export const DEFAULT_STAIR_STEP_RUN = 0.28;
export const DEFAULT_STAIR_CURVE_ANGLE = 90;
/** 平台默认距地高 3 m（2026-12-17 用户拍板）。 */
export const DEFAULT_DECK_HEIGHT = 3;
export const DEFAULT_DECK_THICKNESS = 0.2;
/** 平台落地支承：立柱式四角圆柱半径 / 填充式比平台内收的距离。 */
export const DECK_POST_RADIUS = 0.15;
export const DECK_FILL_INSET = 0.4;
/** 山体（3b 重做）：高度 3–30 m、默认 8 m；地貌 / 峡谷谷宽 / 岩石档位 / 种子 / 定稿。 */
export const DEFAULT_MOUNTAIN_HEIGHT = 8;
export const MOUNTAIN_HEIGHT_MIN = 3;
export const MOUNTAIN_HEIGHT_MAX = 30;
export const MOUNTAIN_LANDFORMS = ['peak', 'ridge', 'mesa', 'cliff', 'canyon'];
export const MOUNTAIN_LANDFORM_LABEL = {
  peak: '山峰', ridge: '长岭', mesa: '台地', cliff: '悬崖', canyon: '峡谷',
};
export const MOUNTAIN_CANYON_GAPS = [0.2, 0.35, 0.5];
export const MOUNTAIN_CANYON_GAP_DEFAULT = 0.35;
export const MOUNTAIN_ROCK_COUNT_MAX = 3;
export const MOUNTAIN_ROCK_SIZE_MAX = 2;
/** 岩石档位默认：peak / ridge / cliff 2 组中号，mesa / canyon 1 组中号。 */
export const MOUNTAIN_DEFAULT_ROCKS = {
  peak: { count: 2, size: 1 },
  ridge: { count: 2, size: 1 },
  mesa: { count: 1, size: 1 },
  cliff: { count: 2, size: 1 },
  canyon: { count: 1, size: 1 },
};
/** 换一批保留的最近种子批数（当前 seed 必须是最后一个）。 */
export const MOUNTAIN_SEED_HISTORY = 5;
/** 定稿后所有参数编辑的统一拒绝提示。 */
export const MOUNTAIN_FINALIZED_REASON = '已定稿，先取消定稿';
/** 水域（TASK-062 地形批 1b）：颜色单一真值（2D / 3D 共用），不透明；水域 #3d6f9e、瀑布 #2f5d8a。 */
export const WATER_COLOR = '#3d6f9e';
export const WATERFALL_COLOR = '#2f5d8a';
export const WATER_KINDS = ['river', 'canal', 'pool', 'sea'];
export const WATER_KIND_LABEL = { river: '河', canal: '渠', pool: '池', sea: '海' };
export const DEFAULT_WATER_WIDTH = 4;
export const WATERFALL_DROP_THRESHOLD = 0.5;
/** 可改朝向的块状工具（房间 / 平台 / 立方体 / 楼梯 / 平台装饰）：几何走「自身盒子」。 */
export const PLAN_BOX_TYPES = ['room', 'platform', 'cube', 'deck'];
const EPS = 1e-6;

// §9.3.1 / §9.3.3：4 类 15 工具（顺序固定）。
export const TOOL_TYPES = [
  'room', 'polyroom', 'platform', 'polyplatform', 'corridor', 'ledge', 'bridge', 'brokenbridge',
  'door', 'mechdoor', 'porch', 'window', 'cylinder', 'cone', 'cube', 'stair', 'deck', 'wall', 'railing', 'cut', 'mountain',
];

/** 门窗族：都走「挂墙 → 断墙 / 拖离合回」这一条链（§9.3.4 / D5）。 */
export const OPENER_TYPES = ['door', 'mechdoor', 'porch', 'window'];

/** 变更后要连带重算邻居的工具（req1：房间互切；通道 / 桥：通行带切墙）——§9.3.4。 */
export const NEIGHBOR_TYPES = ['room', 'polyroom', 'corridor', 'bridge', 'brokenbridge', 'ledge'];

/**
 * 能被装饰挂载的宿主（2026-12-12 用户拍板）：
 * 房间类型（房间 / 自定义房间 / 矩形平台 / 自定义平台）+ 通道 + 桥 / 断桥 + 窄檐。
 * 立方体 / 圆柱顶面仍可叠放，但只当承托面、不当宿主（不然会串成一串）。
 */
export const MOUNT_HOST_TYPES = [
  'room', 'polyroom', 'platform', 'polyplatform',
  'corridor', 'bridge', 'brokenbridge', 'ledge',
];

export const TOOL_CATEGORIES = [
  { id: 'roomtype', label: '房间类型', hint: '' },
  { id: 'corridor', label: '通道', hint: '' },
  { id: 'opening', label: '门窗', hint: '' },
  { id: 'decor', label: '装饰', hint: '' },
];

export const TOOLS = [
  {
    id: 'room', cat: 'roomtype', label: '房间', glyph: '▣',
    hint: '拖出房间：地面 + 四面墙 + 一扇门（默认南墙居中）；门可以拖走',
    default: [6, 5], min: [MIN_ROOM, MIN_ROOM],
  },
  {
    id: 'polyroom', cat: 'roomtype', label: '自定义房间', glyph: '⬠',
    hint: '点起点 → 点拐点 → 双击 / Enter 闭合；任意角度（斜边也行），自动生成地面 + 沿轮廓内侧的墙（门用「门」工具拖到墙上）',
    path: true, closed: true,
  },
  {
    id: 'platform', cat: 'roomtype', label: '矩形平台', glyph: '▤',
    hint: '拖出矩形：只有地面 + 板厚，没有墙、没有门（房间去掉墙就是它）',
    default: [4, 4], min: [0.6, 0.6],
  },
  {
    id: 'polyplatform', cat: 'roomtype', label: '自定义平台', glyph: '⬡',
    hint: '点起点 → 点拐点 → 双击 / Enter 闭合；任意角度轮廓，只生成地面（和自定义房间一样没有墙）',
    path: true, closed: true,
  },
  {
    id: 'corridor', cat: 'corridor', label: '通道', glyph: '⌁',
    hint: '点起点 → 点拐点 → 双击 / Enter 结束；正交折线，两侧墙，墙高可调',
    path: true, defaultWidth: DEFAULT_CORRIDOR_WIDTH,
  },
  {
    id: 'ledge', cat: 'corridor', label: '窄檐', glyph: '▬',
    hint: '必须挂在墙上：拖进房间 / 通道里、或落在墙边 3 m 内都会自动吸到最近的墙；宽 / 挑出 / 距地高可调；宿主墙删了窄檐一起删',
    default: [3, 0.8], min: [0.6, 0.2], wallMounted: true,
  },
  {
    id: 'bridge', cat: 'corridor', label: '桥梁', glyph: '⌒',
    hint: '点起点 → 点拐点 → 双击 / Enter 结束；每段一块可走桥面，可选栏杆 / 侧矮墙；桥端撞墙自动开洞',
    path: true, defaultWidth: 2.4,
  },
  {
    id: 'brokenbridge', cat: 'corridor', label: '断桥', glyph: '⌐',
    hint: '同桥梁：折线桥面；一端悬空不报错（断口不额外留缺口）',
    path: true, defaultWidth: 2.4,
  },
  {
    id: 'door', cat: 'opening', label: '装饰门', glyph: '◫',
    hint: '装饰用的门（打不开）：拖到墙上自动断墙；拖离墙恢复；也可以单独放在地上',
    default: [1.04, 0.3], min: [0.6, 0.2], wallMounted: true,
  },
  {
    id: 'mechdoor', cat: 'opening', label: '可交互门', glyph: '◫',
    hint: '能开的门：挂到墙上按门宽 / 门高开洞（不画门板），洞的位置自动放一处「机关_门01」落点；宽高默认跟关卡 3C 通用值，可单独调整',
    default: [1.04, 0.3], min: [0.6, 0.2], wallMounted: true,
  },
  {
    id: 'porch', cat: 'opening', label: '门廊', glyph: '⌂',
    hint: '拖到墙上：切洞口 + 顶板 + 两根柱；拖离墙恢复',
    default: [1.6, 0.4], min: [0.8, 0.2], wallMounted: true,
  },
  {
    id: 'window', cat: 'opening', label: '窗户', glyph: '▭',
    hint: '拖到墙上：切洞口并保留窗台段 / 过梁段，另出窗台板；窗台高可调',
    default: [1.2, 0.3], min: [0.4, 0.2], wallMounted: true,
  },
  {
    id: 'cylinder', cat: 'decor', label: '圆柱', glyph: '◯',
    hint: '拖出直径，默认高 3 m；2D 画圆、3D 画圆柱；落在房间 / 平台 / 通道 / 桥 / 窄檐上会挂上去，跟着宿主走',
    default: [1.5, 1.5], min: [0.3, 0.3],
  },
  {
    id: 'cone', cat: 'decor', label: '圆锥', glyph: '△',
    hint: '拖出直径，默认高 3 m；2D 画圆、3D 画锥；落在房间 / 平台 / 通道 / 桥 / 窄檐上会挂上去，跟着宿主走',
    default: [2, 2], min: [0.3, 0.3],
  },
  {
    id: 'cube', cat: 'decor', label: '立方体', glyph: '▢',
    hint: '拖出底面，默认高 3 m；2D 画方、3D 画盒；落在房间 / 平台 / 通道 / 桥 / 窄檐上会挂上去，也能叠在立方体 / 圆柱上',
    default: [2, 2], min: [0.3, 0.3],
  },
  {
    id: 'stair', cat: 'decor', label: '楼梯', glyph: '◲',
    hint: '可走楼梯：像通道一样连续点起点 / 拐点，双击或 Enter 完成；最后点击的终点 = 最后一级台阶的外沿；每级实际踏面 = 该段水平长度 ÷ 该段级数；没有终点对高时每段级数 = 该段水平长度 ÷ 单级步长（四舍五入），总升高 = 总级数 × 单级高；3D 里最后点中比起点高的能站面 → 总升高 = 终点面 − 起点面，最上一级对齐终点高度；默认 18 × 28 cm（约 32.7°）；转角只支持 90° / 180°，自动生成休息平台；单段可选直线 / 圆弧；落在承托面上自动挂载',
    path: true, twoPoint: true,
  },
  {
    id: 'deck', cat: 'decor', label: '平台', glyph: '▥',
    hint: '可走的台板：拖出平面，「距地高」默认 3 m、「板厚」向下；支承可选立柱（四角圆柱落地）或填充（下方缩进的方柱落地）；落在承托面上自动挂给房间 / 平台 / 通道等宿主',
    default: [4, 4], min: [0.6, 0.6],
  },
  {
    id: 'wall', cat: 'decor', label: '墙', glyph: '▮',
    hint: '拖一条墙；门挂上去自动断开，拖走恢复；通道 / 桥 / 房间不切它；落在房间 / 平台上会挂上去，跟着宿主走',
    default: [4, 0.3], min: [0.6, 0.2], wallMounted: true,
  },
  {
    id: 'railing', cat: 'decor', label: '栏杆', glyph: '≡',
    hint: '拖一条栏杆（默认高 1 m、厚 0.1 m；3D 按栅栏画：立柱 + 三道横杆）；与墙一样可拖 / 转 / 改尺寸，落在房间 / 平台上会挂上去跟着宿主走；所有墙段都能用 G 替换为栏杆',
    default: [4, 0.1], min: [0.3, 0.05], wallMounted: true,
  },
  {
    id: 'cut', cat: 'decor', label: '剔除', glyph: '▨',
    hiddenInRail: true,
    hint: '在 3D 里对着墙 / 栏杆拖出竖向矩形，或对着房间 / 平台的地板 / 装饰·平台的台板拖出水平矩形（2D 同理）：压到的部分被剔除；拖矩形 / 拖手柄改位置和大小，移走或删除后自动恢复。绑定在被剔构件的宿主上，跟着宿主走',
    default: [CUT_DEFAULT_WIDTH, CUT_DEFAULT_HEIGHT], min: [CUT_MIN_SIZE, CUT_MIN_SIZE],
  },
  {
    id: 'mountain', cat: 'decor', label: '山体', glyph: '⛰',
    hint: '点起点 → 点拐点 → 双击 / Enter 闭合；多边形底面 + 山高（默认 12 m）+ 斜坡收边（默认 8 m）；2D 按底面多边形画、3D 画成顶面内收的斜坡山体，整块挡人不可走；右栏改山高，3D 里 Shift 上下拖改山高',
    path: true, closed: true,
  },
];

export function toolById(id) {
  return TOOLS.find((tool) => tool.id === id) || null;
}

export function toolLabel(type) {
  const tool = toolById(type);
  if (tool) return tool.label;
  const aliases = {
    room: '房间', corridor: '通道', door: '装饰门', mechdoor: '可交互门', cylinder: '圆柱', wall: '墙',
    polyroom: '自定义房间', bridge: '桥', brokenbridge: '断桥', window: '窗',
    ledge: '窄檐', porch: '门廊', cone: '圆锥', cube: '立方体', stair: '楼梯', deck: '平台', railing: '栏杆',
    platform: '矩形平台', polyplatform: '自定义平台', cut: '剔除',
  };
  return aliases[type] || String(type || '工具');
}

export function defaultFootprint(id) {
  const tool = toolById(id);
  return tool && Array.isArray(tool.default) ? [...tool.default] : [4, 4];
}

export function previewFootprint(id, rect, direction, opts = {}) {
  const tool = toolById(id);
  const n = normRect(rect);
  if (!tool || tool.path) return n;
  if (tool.id === 'wall' || tool.id === 'railing') {
    const dir = direction === 'y' ? 'y' : 'x';
    const shortSpan = dir === 'x' ? n.y1 - n.y0 : n.x1 - n.x0;
    const lo = tool.id === 'railing' ? 0.05 : 0.2;
    const hi = tool.id === 'railing' ? 0.3 : 0.5;
    return stripRect(n, dir, clamp(shortSpan, lo, hi));
  }
  if (tool.id === 'door' || tool.id === 'porch' || tool.id === 'window') {
    const dir = direction === 'y' ? 'y' : 'x';
    const fallback = tool.id === 'porch' ? DEFAULT_PORCH_WIDTH : (tool.id === 'window' ? DEFAULT_WINDOW_WIDTH : 1.04);
    const width = clamp(Number(opts.doorWidth) || Number(opts.openingWidth) || fallback, tool.min[0], 2.4);
    const thick = clamp(Number(tool.default[1]) || 0.3, 0.2, 0.6);
    const cx = (n.x0 + n.x1) / 2;
    const cy = (n.y0 + n.y1) / 2;
    return dir === 'x'
      ? { x0: cx - width / 2, x1: cx + width / 2, y0: cy - thick / 2, y1: cy + thick / 2 }
      : { x0: cx - thick / 2, x1: cx + thick / 2, y0: cy - width / 2, y1: cy + width / 2 };
  }
  if (tool.id === 'ledge') {
    // 窄檐：宽（沿墙）× 挑出的条；最终朝向由宿主墙决定，预览只示意尺寸。
    const dir = direction === 'y' ? 'y' : 'x';
    const width = clamp(Number(opts.ledgeWidth) || DEFAULT_LEDGE_WIDTH, tool.min[0], 12);
    const depth = clamp(Number(opts.ledgeDepth) || DEFAULT_LEDGE_DEPTH, tool.min[1], 4);
    const cx = (n.x0 + n.x1) / 2;
    const cy = (n.y0 + n.y1) / 2;
    return dir === 'x'
      ? { x0: cx - width / 2, x1: cx + width / 2, y0: cy - depth / 2, y1: cy + depth / 2 }
      : { x0: cx - depth / 2, x1: cx + depth / 2, y0: cy - width / 2, y1: cy + width / 2 };
  }
  if (tool.id === 'cylinder' || tool.id === 'cone') {
    const cx = (n.x0 + n.x1) / 2;
    const cy = (n.y0 + n.y1) / 2;
    const r = Math.max(0.15, Math.min(n.x1 - n.x0, n.y1 - n.y0) / 2);
    return { x0: cx - r, x1: cx + r, y0: cy - r, y1: cy + r };
  }
  return n;
}

export function fitRectToArea(rect, area) {
  if (!area || !Array.isArray(area.aabb) || area.aabb.length < 4) {
    return { ok: false, reason: '没有目标区域' };
  }
  const n = normRect(rect);
  const [ax0, ax1, ay0, ay1] = area.aabb;
  const x0 = clamp(n.x0, ax0, ax1);
  const x1 = clamp(n.x1, ax0, ax1);
  const y0 = clamp(n.y0, ay0, ay1);
  const y1 = clamp(n.y1, ay0, ay1);
  if (x1 - x0 < 0.2 || y1 - y0 < 0.2) {
    return { ok: false, reason: `区域 ${area.id || ''} 里放不下` };
  }
  const clamped = Math.abs(x0 - n.x0) > EPS || Math.abs(x1 - n.x1) > EPS
    || Math.abs(y0 - n.y0) > EPS || Math.abs(y1 - n.y1) > EPS;
  return { ok: true, rect: { x0, x1, y0, y1 }, clamped };
}

/** 落点能不能当「脚下这块面」：平的地面 / 平台 / 桥 / 窄檐算；坡道、楼梯那类斜面不算
 *  （斜面 aabb 顶面 = 坡顶，拿它当落点会把空地新建的房间拽到坡顶去）。 */
export function isStandSurface(shape) {
  if (!shape || !Array.isArray(shape.aabb) || shape.aabb.length !== 6) return false;
  const kind = String(shape.kind || '');
  if (kind !== 'floor' && kind !== 'platform' && kind !== 'bridge' && kind !== 'ledge') return false;
  const pitch = shape.obb && Number(shape.obb.pitch);
  return !(Number.isFinite(pitch) && Math.abs(pitch) > 0.01);
}

/**
 * 无区域放置（area = null）时的落点标高：
 * 落点中心下方的平地面 / 平台 / 桥 / 窄檐顶面 → **这一层的地面（同层地面里最低的那块顶面）**
 * → 层带下限 → 0；最后夹进层带。与有区域的 walkableTopFor 同一套优先级，只是不按 areaId 过滤。
 *
 * 2026-12-12 用户拍板：落点下面没有面时，基础高度按**选中层**算，不拿「这一层最高的面」冒充层底 ——
 * 层里有坡道 / 楼梯时（1F 坡顶 4 m、2F 楼梯顶 12.5 m），旧口径会让空地上新建的房间一直落到那个高度，
 * 看起来像「怎么建都在 2F」。斜面（坡道 / 楼梯）不当落点面：它们的 aabb 顶面是坡顶，不是脚下这块地。
 * @param {{levels?: Array<{z:number, zmax?:number|null}>, shapes?: Array<object>,
 *          levelIndex?: number, rect?: {x0:number,x1:number,y0:number,y1:number}|null}} input
 * @returns {number} 落点 z（米），必定是有限数
 */
export function noAreaPlacementZ(input = {}) {
  const levels = Array.isArray(input.levels) ? input.levels : [];
  const shapes = Array.isArray(input.shapes) ? input.shapes : [];
  const levelIndex = Number.isInteger(input.levelIndex) ? input.levelIndex : 0;
  const rect = input.rect && typeof input.rect === 'object' ? input.rect : null;
  const level = levels[levelIndex] || null;
  const surfaces = shapes.filter((shape) => isStandSurface(shape)
    && shape.levelIndex === levelIndex);
  let z = null;
  if (rect) {
    const cx = (Number(rect.x0) + Number(rect.x1)) / 2;
    const cy = (Number(rect.y0) + Number(rect.y1)) / 2;
    const under = surfaces.filter((shape) => cx >= shape.aabb[0] && cx <= shape.aabb[1]
      && cy >= shape.aabb[2] && cy <= shape.aabb[3]);
    if (under.length) z = Math.max(...under.map((shape) => shape.aabb[5]));
  }
  if (z == null) {
    // 这一层的地面 = 同层平地面里最低的那块顶面（不取最高：坡道 / 楼梯的顶面不是层底）
    const floors = surfaces.filter((shape) => shape.kind === 'floor');
    if (floors.length) z = Math.min(...floors.map((shape) => shape.aabb[5]));
  }
  if (z == null && level && Number.isFinite(Number(level.z))) z = Number(level.z);
  if (z == null) z = 0;
  if (level && level.zmax != null && Number.isFinite(Number(level.zmax))) {
    z = clamp(z, Number(level.z), Number(level.zmax));
  }
  return Number.isFinite(z) ? z : 0;
}

// ---------------------------------------------------------------------------
// 装饰贴地 + 挂载（2026-12-11 贴地，2026-12-12 加挂载）
//
// 装饰四类（圆柱 / 圆锥 / 立方体 / 墙）放置与拖动都优先落在「地面」上：
//   承托面 = 能站的面：地面 / 平台 / 桥 / 窄檐顶面
//          + 已放好的装饰平顶：立方体 / 圆柱（可以叠放）
//   圆锥顶是一个尖、墙顶只有 0.3 m 宽的一条边，不当叠放面。
//
// 落点下面什么面都没有也**允许放**（2026-12-12 用户拍板）：这时装饰停在落点高度、
// 没有挂载关系；之后再拖到房间 / 平台上，或宿主挪过来，都能重新挂上。
//
// 挂载：承托面是某个构件（房间类型 / 通道 / 桥 / 断桥 / 窄檐）的地面 → 记 `tool.host`，
// 宿主平移 / 缩放 / 镜像 / 删除时装饰跟着走；**装饰自己的尺寸不随宿主缩放改变**。
// 判定点 = 落点（拖框中心 / 件的平面中心），取盖住这个点的最高承托面。
// ---------------------------------------------------------------------------

export const DECOR_TYPES = ['cylinder', 'cone', 'cube', 'stair', 'deck', 'wall', 'railing'];
/** 能站的承托面（与 walkableTopFor / noAreaPlacementZ 同一口径）。 */
export const GROUND_SURFACE_KINDS = ['floor', 'platform', 'bridge', 'ledge'];
/** 可以叠放的装饰平顶。 */
export const GROUND_STACK_KINDS = ['cube', 'cylinder'];
export const NO_DECOR_GROUND_REASON = '这里没有地面：装饰会停在落点高度、不挂任何构件（下面有地面 / 平台 / 桥 / 窄檐或立方体 / 圆柱顶面时会自动贴上去）';

export function isDecorType(type) {
  return DECOR_TYPES.includes(String(type || ''));
}

export function isDecorTool(tool) {
  return Boolean(tool) && isDecorType(tool.type);
}

/** 装饰能不能挂在它上面（房间类型 / 通道 / 桥 / 断桥 / 窄檐）。 */
export function isMountHostType(type) {
  return MOUNT_HOST_TYPES.includes(String(type || ''));
}

/** 剔除跟着走 / 跟着删 / 跟着复制的宿主：可挂装饰的宿主 + 装饰·平台（装饰·平台只会挂地板剔除）。 */
function cutHostTracks(toolType) {
  return MOUNT_HOST_TYPES.includes(toolType) || toolType === 'deck';
}

/** 挂在这个宿主构件上的装饰（圆柱 / 圆锥 / 立方体 / 墙 / 栏杆 / 剔除）。 */
export function mountedDecor(doc, hostToolId) {
  if (!hostToolId) return [];
  return toolsOf(doc).filter((tool) => (isDecorType(tool.type) || tool.type === 'cut')
    && tool.host && tool.host.tool === hostToolId);
}

/**
 * 挂在宿主上的装饰 + 再往下挂的（装饰·平台上挂的地板剔除）。
 * 旧数据只有一层（装饰不能再当宿主）；这里按层展开，删除 / 升降 / 缩放时一起带走。
 */
function mountedDecorTree(doc, hostToolId) {
  const out = [];
  const seen = new Set();
  const queue = [hostToolId];
  while (queue.length) {
    const srcId = queue.shift();
    for (const item of mountedDecor(doc, srcId)) {
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      queue.push(item.id);
    }
  }
  return out;
}

/**
 * 承托面属于哪个构件：`decorGround` 给的 shapeId → shape.tool → 构件；不是可挂载宿主就返回空串。
 * 宿主可能是房间 / 平台 / 通道 / 桥 / 断桥 / 窄檐 —— 装饰挂上去之后跟着宿主平移 / 缩放 / 镜像 / 删。
 */
export function decorHostForShape(doc, shapeId) {
  if (!shapeId) return '';
  const shape = (((doc || {}).birdseye || {}).shapes || []).find((item) => item && item.id === shapeId);
  if (!shape || !shape.tool) return '';
  const host = findTool(doc, shape.tool);
  return host && isMountHostType(host.type) ? host.id : '';
}

/** 挂载 / 取下（空 hostToolId = 取下，装饰留在原地变成自由摆放）。 */
export function setDecorHost(doc, id, hostToolId) {
  const tool = findTool(doc, id);
  if (!tool || !isDecorType(tool.type)) return fail('不是装饰件');
  const host = hostToolId ? findTool(doc, hostToolId) : null;
  if (hostToolId && (!host || !isMountHostType(host.type))) return fail('这个构件不能挂装饰');
  tool.host = host ? { tool: host.id } : null;
  materializeTool(doc, tool);
  return { ok: true, host: tool.host };
}

/** 装饰件的平面落点 → 改写（保留自己的尺寸，只挪位置）。 */
export function setDecorPlanPoint(tool, x, y) {
  if (!tool) return false;
  const px = Number(x);
  const py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
  // 楼梯（2026-12-17 起是路径）：整条路径一起平移，落点用第一段中点（多段折线时它也一定在梯段上）。
  if (tool.type === 'stair' && Array.isArray(tool.path) && tool.path.length >= 2) {
    const a = tool.path[0];
    const b = tool.path[1];
    const cx = (Number(a[0]) + Number(b[0])) / 2;
    const cy = (Number(a[1]) + Number(b[1])) / 2;
    const dx = px - cx;
    const dy = py - cy;
    tool.path = tool.path.map((p) => [r3(Number(p[0]) + dx), r3(Number(p[1]) + dy)]);
    return true;
  }
  // 转过角度的矩形构件（立方体）：自身盒子以 center 为准，footprint 只是派生的世界 AABB。
  // 三轴转过的装饰同理（pitch / roll ≠ 0 时 footprint 与自身矩形已经对不上）。
  const box = planBoxOf(tool);
  if (box && (Math.abs(box.yaw) > 1e-9 || (isDecor3dTool(tool) && decorTilted(tool)))) {
    tool.center = [r3(px), r3(py)];
    syncPlanFields(tool);
    return true;
  }
  if (Array.isArray(tool.footprint) && tool.footprint.length >= 4) {
    const cx = (Number(tool.footprint[0]) + Number(tool.footprint[1])) / 2;
    const cy = (Number(tool.footprint[2]) + Number(tool.footprint[3])) / 2;
    const dx = px - cx;
    const dy = py - cy;
    tool.footprint = [
      r3(tool.footprint[0] + dx), r3(tool.footprint[1] + dx),
      r3(tool.footprint[2] + dy), r3(tool.footprint[3] + dy),
    ];
    // 立方体 / 房间 / 平台同时存了 center：一起同步，别让两套字段对不上。
    syncPlanFields(tool);
    return true;
  }
  if (Array.isArray(tool.center)) {
    // 剔除的 center 是 [x,y,z]：只挪平面位置，矩形中心的高度保留（不能被截成两项）。
    tool.center = tool.type === 'cut'
      ? [r3(px), r3(py), r3(Number(tool.center[2]) || 0)]
      : [r3(px), r3(py)];
    return true;
  }
  if (Array.isArray(tool.line) && tool.line.length >= 4) {
    const cx = (Number(tool.line[0]) + Number(tool.line[2])) / 2;
    const cy = (Number(tool.line[1]) + Number(tool.line[3])) / 2;
    const dx = px - cx;
    const dy = py - cy;
    tool.line = [
      r3(tool.line[0] + dx), r3(tool.line[1] + dy),
      r3(tool.line[2] + dx), r3(tool.line[3] + dy),
    ];
    return true;
  }
  return false;
}

/** 矩形落点：拖框中心（单击放也走这里，footprint 以中心为单位）。 */
export function rectGroundPoint(rect) {
  if (!rect) return null;
  const x = (Number(rect.x0) + Number(rect.x1)) / 2;
  const y = (Number(rect.y0) + Number(rect.y1)) / 2;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** 装饰件平移 delta 之后的落点（平面中心）：圆柱 / 圆锥看 center，立方体看 footprint，墙看 line 中点。 */
export function decorProbePoint(tool, delta = [0, 0, 0]) {
  if (!tool) return null;
  const dx = Number(delta[0]) || 0;
  const dy = Number(delta[1]) || 0;
  if (tool.type === 'stair' && Array.isArray(tool.path) && tool.path.length >= 2) {
    const a = tool.path[0];
    const b = tool.path[1];
    return {
      x: (Number(a[0]) + Number(b[0])) / 2 + dx,
      y: (Number(a[1]) + Number(b[1])) / 2 + dy,
    };
  }
  if (Array.isArray(tool.center) && tool.center.length >= 2) {
    return { x: Number(tool.center[0]) + dx, y: Number(tool.center[1]) + dy };
  }
  if (Array.isArray(tool.footprint) && tool.footprint.length >= 4) {
    return {
      x: (Number(tool.footprint[0]) + Number(tool.footprint[1])) / 2 + dx,
      y: (Number(tool.footprint[2]) + Number(tool.footprint[3])) / 2 + dy,
    };
  }
  if (Array.isArray(tool.line) && tool.line.length >= 4) {
    return {
      x: (Number(tool.line[0]) + Number(tool.line[2])) / 2 + dx,
      y: (Number(tool.line[1]) + Number(tool.line[3])) / 2 + dy,
    };
  }
  return null;
}

/** 承托面在平面上是否盖住落点：有 obb 用 obb 俯视投影，否则用 aabb（边界算内）。 */
function groundCovers(shape, x, y) {
  if (shape.obb) return pointInObbPlan(shape.obb, x, y);
  const a = shape.aabb;
  return x >= a[0] - EPS && x <= a[1] + EPS && y >= a[2] - EPS && y <= a[3] + EPS;
}

/**
 * 落点下面最高的承托面。
 * @param {{shapes?:Array<object>, levelIndex?:number, x?:number, y?:number,
 *          excludeToolId?:string}} input
 *        excludeToolId：拖动时把自己排除掉（否则自己会托住自己、永远“有地面”）。
 * @returns {{ok:true, z:number, kind:string, shapeId:string}|{ok:false, reason:string}}
 */
export function decorGround(input = {}) {
  const shapes = Array.isArray(input.shapes) ? input.shapes : [];
  const x = Number(input.x);
  const y = Number(input.y);
  const levelIndex = Number.isInteger(input.levelIndex) ? input.levelIndex : 0;
  const excludeToolId = String(input.excludeToolId || '');
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: NO_DECOR_GROUND_REASON };
  const kinds = new Set([...GROUND_SURFACE_KINDS, ...GROUND_STACK_KINDS]);
  let best = null;
  for (const shape of shapes) {
    if (!shape || !Array.isArray(shape.aabb) || shape.aabb.length !== 6) continue;
    if (!kinds.has(shape.kind)) continue;
    // 转过角（倾斜 / 翻滚）的立方体 / 圆柱顶面不再是水平面，不能当叠放台面（2026-12-13）。
    if (GROUND_STACK_KINDS.includes(shape.kind) && decorShapeTilted(shape)) continue;
    if (shape.levelIndex !== levelIndex) continue;
    if (excludeToolId && String(shape.tool || '') === excludeToolId) continue;
    if (!groundCovers(shape, x, y)) continue;
    const top = Number(shape.aabb[5]);
    if (!Number.isFinite(top)) continue;
    // 顶面一样高时优先「构件自己的地面」：区域里常见一整块裸地面（无 tool）压在同一标高，
    // 这时落点其实在房间 / 平台上，要挂给构件而不是那片裸地面（2026-12-12）。
    const owned = Boolean(shape.tool || shape.group);
    if (!best || top > best.z + EPS || (Math.abs(top - best.z) <= EPS && owned && !best.owned)) {
      best = { z: top, kind: shape.kind, shapeId: shape.id || '', owned };
    }
  }
  if (!best) return { ok: false, reason: NO_DECOR_GROUND_REASON };
  return { ok: true, z: r3(best.z), kind: best.kind, shapeId: best.shapeId };
}

// ---------------------------------------------------------------------------
// 基础几何
// ---------------------------------------------------------------------------

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function r3(value) {
  return roundTo(Number(value));
}

export function normRect(rect) {
  return {
    x0: Math.min(Number(rect.x0), Number(rect.x1)),
    x1: Math.max(Number(rect.x0), Number(rect.x1)),
    y0: Math.min(Number(rect.y0), Number(rect.y1)),
    y1: Math.max(Number(rect.y0), Number(rect.y1)),
  };
}

function stripRect(rect, dir, thickness) {
  const t = Math.max(0.02, thickness);
  if (dir === 'y') {
    const cx = (rect.x0 + rect.x1) / 2;
    return { x0: cx - t / 2, x1: cx + t / 2, y0: rect.y0, y1: rect.y1 };
  }
  const cy = (rect.y0 + rect.y1) / 2;
  return { x0: rect.x0, x1: rect.x1, y0: cy - t / 2, y1: cy + t / 2 };
}

function boxUnion(boxes) {
  return unionAabb(boxes);
}

export function sameSizeAabb(a, b) {
  return Boolean(a && b) && Math.abs((a[1] - a[0]) - (b[1] - b[0])) < 1e-4
    && Math.abs((a[3] - a[2]) - (b[3] - b[2])) < 1e-4
    && Math.abs((a[5] - a[4]) - (b[5] - b[4])) < 1e-4;
}

function part(key, kind, aabb, obb = null, extra = null) {
  const item = { key, kind, aabb: aabb.map((value) => r3(value)) };
  if (obb) item.obb = obb;
  if (extra) Object.assign(item, extra);
  return item;
}

function fail(reason) {
  return { ok: false, reason };
}

export function toolGroup(id) {
  return `tool:${String(id || '')}`;
}

export function toolIdFromGroup(group) {
  const text = String(group || '');
  return text.startsWith('tool:') ? text.slice(5) : '';
}

export function toolsOf(doc) {
  const list = ((doc || {}).birdseye || {}).tools;
  return Array.isArray(list) ? list.filter((tool) => tool && TOOL_TYPES.includes(tool.type)) : [];
}

export function findTool(doc, id) {
  return toolsOf(doc).find((tool) => tool.id === id) || null;
}

export function toolForShape(doc, shape) {
  if (!shape) return null;
  if (shape.tool) return findTool(doc, shape.tool);
  if (shape.group) {
    const id = toolIdFromGroup(shape.group);
    if (id) return findTool(doc, id);
  }
  return null;
}

/** 水平首段方向（路径 / 多边形 / 线）→ 本地 X/Y/Z 三根单位轴。 */
function planDirectionAxes(points) {
  for (let i = 1; i < (Array.isArray(points) ? points.length : 0); i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (!Array.isArray(a) || !Array.isArray(b)) continue;
    const dx = Number(b[0]) - Number(a[0]);
    const dy = Number(b[1]) - Number(a[1]);
    const len = Math.hypot(dx, dy);
    if (len > 1e-9) return [[dx / len, dy / len, 0], [-dy / len, dx / len, 0], [0, 0, 1]];
  }
  return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
}

/** yaw（绕竖直轴，+X 转向 +Y 为正）→ 本地 X/Y/Z。 */
function yawLocalAxes(deg) {
  const rad = (Number(deg) || 0) * Math.PI / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [[c, s, 0], [-s, c, 0], [0, 0, 1]];
}

/**
 * 3D「世界坐标 / 自身坐标」的自身坐标系（设计坐标系里的单位向量，顺序 = 本地 X / Y / Z）。
 * - 房间 / 矩形平台 / 装饰·平台：yaw；
 * - 自定义房间 / 自定义平台 / 通道 / 桥 / 断桥 / 楼梯：首段方向 = 本地 X；
 * - 墙 / 栏杆：线的方向 = 本地 X；
 * - 门窗 / 门廊 / 窄檐：宿主墙 frame 的 u（沿墙）/ v（墙厚）/ w（向上）；自由摆放按 axis；
 * - 圆柱 / 圆锥 / 立方体：yaw / pitch / roll 全姿态（decorFrame 的 u / v / w）。
 * 未知 / 不存在的工具 → null（调用方按世界轴兜底）。
 */
export function toolLocalAxes(doc, toolOrId) {
  const tool = typeof toolOrId === 'string' ? findTool(doc, toolOrId) : toolOrId;
  if (!tool || !tool.type) return null;
  const type = String(tool.type);
  if (type === 'room' || type === 'platform') {
    const box = planBoxOf(tool);
    const axes = box ? yawLocalAxes(box.yaw) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    if (!roomTilted(tool)) return axes;
    const q = roomTiltRotation(tool);
    return axes.map((axis) => applyMatrixToPoint(q, axis));
  }
  if (type === 'deck') {
    const box = planBoxOf(tool);
    return box ? yawLocalAxes(box.yaw) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  }
  if (type === 'polyroom' || type === 'polyplatform') {
    const axes = planDirectionAxes(tool.polygon);
    if (!roomTilted(tool)) return axes;
    const q = roomTiltRotation(tool);
    return axes.map((axis) => applyMatrixToPoint(q, axis));
  }
  if (type === 'corridor' || type === 'bridge' || type === 'brokenbridge' || type === 'stair') {
    return planDirectionAxes(tool.path);
  }
  if (type === 'wall' || type === 'railing') {
    const line = tool.line;
    if (Array.isArray(line) && line.length >= 4) {
      return planDirectionAxes([[line[0], line[1]], [line[2], line[3]]]);
    }
    return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  }
  if (type === 'door' || type === 'mechdoor' || type === 'porch' || type === 'window' || type === 'ledge') {
    const info = openingFrameOf(doc, tool);
    const frame = info && info.frame;
    if (frame && Array.isArray(frame.u) && Array.isArray(frame.v) && Array.isArray(frame.w)) {
      return [frame.u.slice(0, 3), frame.v.slice(0, 3), frame.w.slice(0, 3)];
    }
    return null;
  }
  if (isDecor3dTool(tool)) {
    const frame = decorFrame(tool);
    if (frame && Array.isArray(frame.axes) && frame.axes.length === 3) {
      return frame.axes.map((axis) => axis.slice(0, 3));
    }
    return null;
  }
  if (type === 'cut') return yawLocalAxes(tool.yaw);
  return null;
}

export function toolUnion(doc, id) {
  const shapes = (((doc || {}).birdseye || {}).shapes || [])
    .filter((shape) => shape && shape.tool === id && Array.isArray(shape.aabb));
  if (shapes.length) return boxUnion(shapes.map((shape) => shape.aabb));
  const tool = findTool(doc, id);
  return tool ? boxUnion(buildToolParts(doc, tool).map((item) => item.aabb)) : null;
}

export function isOpener(tool) {
  return Boolean(tool) && OPENER_TYPES.includes(tool.type);
}

/** 挂在这个宿主工具上的门 / 门廊 / 窗户 / 窄檐（D1 §9.3.4：四类一起级联删）。 */
export function hostedTools(doc, hostToolId) {
  return toolsOf(doc).filter((tool) => (OPENER_TYPES.includes(tool.type) || tool.type === 'ledge')
    && tool.host && tool.host.tool === hostToolId);
}

/** 旧名保留：只返门（现有调用点与测试不用改）。 */
export function hostingDoors(doc, hostToolId) {
  return hostedTools(doc, hostToolId).filter((tool) => tool.type === 'door');
}

function onHostSide(tool, side, seg) {
  const host = tool.host || {};
  return host.side === side && Number(host.seg || 0) === Number(seg || 0);
}

/** 旧名保留：只返门。 */
export function doorsOn(doc, hostToolId, side, seg = 0) {
  return hostingDoors(doc, hostToolId).filter((door) => onHostSide(door, side, seg));
}

/** 门窗族（door / porch / window，不含窄檐）：同一面墙上的全部开口工具。 */
export function openingsOn(doc, hostToolId, side, seg = 0) {
  return hostedTools(doc, hostToolId)
    .filter((tool) => isOpener(tool) && onHostSide(tool, side, seg));
}

export function nextToolId(doc) {
  const used = new Set(toolsOf(doc).map((tool) => tool.id));
  let n = 1;
  while (used.has(`T${n}`)) n += 1;
  return `T${n}`;
}



// ---------------------------------------------------------------------------
// 房间 / 墙 / 圆柱 / 门的参数
// ---------------------------------------------------------------------------

export function metricsDoor(metrics = {}) {
  const r = Number(metrics.capsuleRadius) || 0.42;
  const h = Number(metrics.capsuleHeight) || 1.92;
  return {
    width: r3(2 * r + 0.2),
    height: r3(h + 0.1),
  };
}

// ---------------------------------------------------------------------------
// 可交互门（mechdoor）：工具记录 ↔ 「机关_门01」机关落点，双向各记对方的 id。
// 唯一真相源 = 落点 params.doorWidth / doorHeight / doorThickness（厘米）；
// 门记录上的 width / height / thickness（米）是派生缓存，每次物化前由 params 重算；
// 落点的 pos / yaw 由门（也就是那面墙上的洞）反推，不让两边各存一份对不上的数。
// ---------------------------------------------------------------------------

/** 本关通用门尺寸（关卡 metrics → 门宽 / 门高，厘米）+ 门01 的其余参数默认值。 */
export function mechDoorDefaultParams(metrics = {}) {
  const door = metricsDoor(metrics);
  return {
    doorWidth: Math.round(door.width * 100),
    doorHeight: Math.round(door.height * 100),
    ...MECH_DOOR_BEHAVIOR_DEFAULTS,
  };
}

/** 落点 params（厘米）→ 门洞尺寸（米）；缺参数按关卡通用值兜底，不出 NaN。 */
export function mechDoorSizeFromParams(params, metrics = {}) {
  const base = mechDoorDefaultParams(metrics);
  const cm = (key, fallback) => {
    const value = Number((params || {})[key]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    width: r3(cm('doorWidth', base.doorWidth) / 100),
    height: r3(cm('doorHeight', base.doorHeight) / 100),
    thickness: r3(cm('doorThickness', base.doorThickness) / 100),
  };
}

/** 这扇可交互门配对的机关落点（工具记 placementId，落点记 doorToolId）。 */
export function mechDoorPlacementOf(doc, tool) {
  if (!tool || tool.type !== MECH_DOOR_TYPE) return null;
  const list = protoBlock(doc).placements;
  const byTool = list.find((item) => item && item.doorToolId === tool.id) || null;
  if (byTool) return byTool;
  const id = String(tool.placementId || '');
  if (!id) return null;
  const byId = list.find((item) => item && item.id === id) || null;
  return byId && !byId.doorToolId ? byId : null;
}

/** 这处落点配对的可交互门工具（没有配对 = 普通机关落点）。 */
export function mechDoorToolOf(doc, placement) {
  if (!placement) return null;
  const list = toolsOf(doc).filter((tool) => tool && tool.type === MECH_DOOR_TYPE);
  const id = String(placement.doorToolId || '');
  return list.find((tool) => tool.id === id)
    || list.find((tool) => tool.placementId === placement.id) || null;
}

/** 门当前挂在哪一段墙上（没挂墙返回 null）。 */
function mechDoorWallOf(doc, tool) {
  if (!tool || !tool.host) return null;
  return findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0) || null;
}

/**
 * 尺寸校验（拦住、不裁剪）：返回中文原因，空串 = 通过。
 * ① 门高 ≤ 墙高 − MECH_DOOR_LINTEL（过梁留白）
 * ② 门宽 ≤ 该段墙长 − MECH_DOOR_JAMB（两端留白）
 * ③ 落点 params 还要在门01 的 paramSpecs 上下限里
 */
export function mechDoorSizeProblem(doc, tool, params) {
  const values = params || {};
  const labels = { doorWidth: '门宽', doorHeight: '门高', doorThickness: '门厚' };
  for (const key of Object.keys(MECH_DOOR_PARAM_LIMITS)) {
    const raw = Number(values[key]);
    const label = labels[key] || key;
    if (!Number.isFinite(raw)) return label + '要是数字';
    const { min, max } = MECH_DOOR_PARAM_LIMITS[key];
    if (raw < min) return label + ' ' + r3(raw) + ' cm 低于「' + MECH_DOOR_PROTO_NAME + '」的下限 ' + min + ' cm（差 ' + r3(min - raw) + ' cm）';
    if (raw > max) return label + ' ' + r3(raw) + ' cm 超过「' + MECH_DOOR_PROTO_NAME + '」的上限 ' + max + ' cm（差 ' + r3(raw - max) + ' cm）';
  }
  const side = mechDoorWallOf(doc, tool);
  if (!side) return '';
  const frame = sideFrame(side);
  const wallHeight = Number(side.height) || Number(frame.height) || 0;
  const length = Number(frame.length) || 0;
  const height = Number(values.doorHeight) / 100;
  const width = Number(values.doorWidth) / 100;
  const maxHeight = r3(wallHeight - MECH_DOOR_LINTEL);
  if (height > maxHeight + 1e-9) {
    return '这扇门比墙高 ' + r3(height - maxHeight) + ' 米，装不下（门高 ' + r3(height)
      + ' m，墙高 ' + r3(wallHeight) + ' m，顶上还要留 ' + MECH_DOOR_LINTEL + ' m 过梁）';
  }
  const maxWidth = r3(length - MECH_DOOR_JAMB);
  if (width > maxWidth + 1e-9) {
    return '这扇门比这段墙宽 ' + r3(width - maxWidth) + ' 米，装不下（门宽 ' + r3(width)
      + ' m，墙段长 ' + r3(length) + ' m，两端一共要留 ' + MECH_DOOR_JAMB + ' m）';
  }
  return '';
}

/**
 * 门记录 ← 落点 params（宽 / 高 / 厚）与宿主墙（位置 / 标高 / 朝向）；落点 ← 门（pos / yaw）。
 * 在 materializeTool 里每次都跑，所以拖墙 / 改房间 / 改 params 之后两边自动对上。
 */
export function syncMechDoor(doc, tool) {
  if (!tool || tool.type !== MECH_DOOR_TYPE) return null;
  const placement = mechDoorPlacementOf(doc, tool);
  if (placement) {
    const size = mechDoorSizeFromParams(placement.params);
    tool.width = size.width;
    tool.height = size.height;
    tool.thickness = size.thickness;
  }
  const side = mechDoorWallOf(doc, tool);
  if (side) {
    const frame = sideFrame(side);
    const along = clamp(Number(tool.t ?? 0.5), 0, 1) * frame.length;
    const at = framePoint(frame, along);
    tool.center = [r3(at[0]), r3(at[1])];
    tool.z = r3(side.z);
    const yaw = normDeg(Math.atan2(frame.u[1], frame.u[0]) * 180 / Math.PI);
    tool.axis = Math.abs(frame.u[0]) >= Math.abs(frame.u[1]) ? 'x' : 'y';
    if (placement) placement.yaw = r3(yaw);
  } else if (placement && Array.isArray(tool.center)) {
    placement.yaw = tool.axis === 'y' ? 90 : 0;
  }
  if (placement) {
    if (Array.isArray(tool.center)) placement.pos = [r3(tool.center[0]), r3(tool.center[1]), r3(Number(tool.z) || 0)];
    placement.doorToolId = tool.id;
    tool.placementId = placement.id;
  }
  return placement;
}

/**
 * 本关「机关_门01」的机关设计卡：已有就直接用；没有就按现有 addProtoNeed 自动补登记一张
 * （7 项设计内容仍留空待补，不替用户拍板），并从本工程副本里把门01 的副本绑上。
 */
export function ensureMechDoorNeed(doc, copies = []) {
  const list = protoBlock(doc).needs;
  const copyList = Array.isArray(copies) ? copies : [];
  const copyOf = (need) => copyList.find((copy) => copy && copy.id === need.copyId) || null;
  const named = (need) => need && isMechanismKind(need.kind) && String(need.name || '').trim() === MECH_DOOR_PROTO_NAME;
  const boundToDoor01 = (need) => {
    const copy = copyOf(need);
    if (!copy) return false;
    const sourceId = String((copy.source && copy.source.id) || '');
    return sourceId === MECH_DOOR_PROTO_SOURCE || String(copy.name || '') === MECH_DOOR_PROTO_NAME;
  };
  let need = list.find((item) => named(item) && item.copyId)
    || list.find((item) => item && isMechanismKind(item.kind) && boundToDoor01(item))
    || list.find((item) => named(item))
    || null;
  if (!need) {
    const out = addProtoNeed(doc, { kind: 'basic', name: MECH_DOOR_PROTO_NAME });
    if (!out.ok) return null;
    need = out.need;
  }
  if (!String(need.copyId || '')) {
    const copy = copyList.find((item) => item && String((item.source && item.source.id) || '') === MECH_DOOR_PROTO_SOURCE)
      || copyList.find((item) => item && String(item.name || '') === MECH_DOOR_PROTO_NAME) || null;
    if (copy) need.copyId = String(copy.id || '');
  }
  return need;
}

/** 在洞的位置记一处机关落点（initialState = 门01 的默认状态 closed；params 单位厘米）。 */
function addMechDoorPlacement(doc, opts = {}) {
  const need = opts.need || null;
  const copyId = need ? String(need.copyId || '') : '';
  const state = { initialState: 'closed', params: { ...(opts.params || {}) } };
  if (copyId) {
    const out = addProtoPlacement(doc, {
      needId: need ? need.id : '', copyId, pos: opts.pos, yaw: opts.yaw || 0, ...state,
    });
    return out.ok ? out.placement : null;
  }
  // 工程副本还没读到（没有 copies 上下文）：落点照样记下，字段形状与 addProtoPlacement 一致。
  if (!doc.prototypes || typeof doc.prototypes !== 'object') doc.prototypes = {};
  if (!Array.isArray(doc.prototypes.needs)) doc.prototypes.needs = [];
  if (!Array.isArray(doc.prototypes.placements)) doc.prototypes.placements = [];
  const used = new Set(doc.prototypes.placements.map((item) => String((item && item.id) || '')));
  let n = 1;
  while (used.has('PP' + String(n).padStart(2, '0'))) n += 1;
  const placement = {
    id: 'PP' + String(n).padStart(2, '0'),
    copyId: '', needId: need ? String(need.id || '') : '', partId: '',
    pos: opts.pos, yaw: opts.yaw || 0, note: '',
    initialState: state.initialState, params: state.params, controls: [], tested: false,
  };
  doc.prototypes.placements.push(placement);
  return placement;
}

/** 从 doc 里摘掉一个工具记录（不连带落点；创建失败回滚用）。 */
function dropToolRecord(doc, id) {
  removeShapesOfTool(doc, id);
  const tools = (doc.birdseye && doc.birdseye.tools) || [];
  const index = tools.findIndex((item) => item && item.id === id);
  if (index >= 0) tools.splice(index, 1);
}

/** 复制可交互门时给副本另记一处落点（参数照抄；控制关系 / 实测标记不抄）。 */
function cloneMechDoorPlacement(doc, source, copy) {
  if (!copy || copy.type !== MECH_DOOR_TYPE) return null;
  const src = mechDoorPlacementOf(doc, source) || null;
  if (!src) { copy.placementId = ''; return null; }
  if (!doc.prototypes || typeof doc.prototypes !== 'object') doc.prototypes = {};
  if (!Array.isArray(doc.prototypes.placements)) doc.prototypes.placements = [];
  const used = new Set(doc.prototypes.placements.map((item) => String((item && item.id) || '')));
  let n = 1;
  while (used.has('PP' + String(n).padStart(2, '0'))) n += 1;
  const center = Array.isArray(copy.center) ? copy.center : [0, 0];
  const placement = {
    id: 'PP' + String(n).padStart(2, '0'),
    copyId: String(src.copyId || ''), needId: String(src.needId || ''), partId: String(src.partId || ''),
    pos: [r3(center[0]), r3(center[1]), r3(Number(copy.z) || 0)],
    yaw: r3(Number(src.yaw) || 0), note: '',
    initialState: String(src.initialState || 'closed'),
    params: { ...(src.params || {}) }, controls: [], tested: false,
    doorToolId: copy.id,
  };
  doc.prototypes.placements.push(placement);
  copy.placementId = placement.id;
  return placement;
}

/** 删可交互门时连带删掉它配对的机关落点。 */
function dropPairedPlacement(doc, tool) {
  if (!tool || tool.type !== MECH_DOOR_TYPE) return 0;
  const placement = mechDoorPlacementOf(doc, tool);
  const list = (doc.prototypes && Array.isArray(doc.prototypes.placements)) ? doc.prototypes.placements : [];
  if (!placement) return 0;
  const index = list.findIndex((item) => item && item.id === placement.id);
  if (index < 0) return 0;
  list.splice(index, 1);
  for (const item of list) {
    if (item && Array.isArray(item.controls)) item.controls = item.controls.filter((id) => id !== placement.id);
  }
  return 1;
}

/** 删机关落点时连带删掉配对的来可交互门（外加普通落点照旧只删落点）。 */
export function removeProtoPlacementWithDoor(doc, placementId) {
  const id = String(placementId || '');
  const list = (doc.prototypes && Array.isArray(doc.prototypes.placements)) ? doc.prototypes.placements : [];
  const placement = list.find((item) => item && item.id === id) || null;
  if (!placement) return { ok: false, reason: '找不到这条原型摆放' };
  const tool = mechDoorToolOf(doc, placement);
  if (tool) removeTool(doc, tool.id);
  const index = list.findIndex((item) => item && item.id === id);
  if (index >= 0) list.splice(index, 1);
  for (const item of list) {
    if (item && Array.isArray(item.controls)) item.controls = item.controls.filter((x) => x !== id);
  }
  return { ok: true, removedTool: tool ? tool.id : '' };
}

/**
 * 面板 / 右栏改门宽门高（米）：写进落点 params（厘米），标「已单独调整」，再回写门记录。
 * 任何一条校验不过就拒绝写入（doc 一个字节都不动），不裁剪。
 */
export function setMechDoorSize(doc, toolOrId, patch = {}) {
  const tool = typeof toolOrId === 'string' ? findTool(doc, toolOrId) : toolOrId;
  if (!tool || tool.type !== MECH_DOOR_TYPE) return fail('不是可交互门');
  const placement = mechDoorPlacementOf(doc, tool);
  if (!placement) return fail('这扇可交互门没有配对的机关落点，改不了尺寸');
  const next = { ...mechDoorDefaultParams({}), ...(placement.params || {}) };
  if (patch.width !== undefined) {
    const value = Number(patch.width);
    if (!Number.isFinite(value)) return fail('门宽要是数字');
    next.doorWidth = Math.round(value * 100);
  }
  if (patch.height !== undefined) {
    const value = Number(patch.height);
    if (!Number.isFinite(value)) return fail('门高要是数字');
    next.doorHeight = Math.round(value * 100);
  }
  const problem = mechDoorSizeProblem(doc, tool, next);
  if (problem) return fail(problem);
  const side = mechDoorWallOf(doc, tool);
  let spot = null;
  if (side) {
    const length = sideFrame(side).length;
    spot = freeGap(side, Number(next.doorWidth) / 100, (Number(tool.t) || 0.5) * length, doc, tool.id);
    if (spot == null) return fail('这段墙放不下这个门宽（和已有的门窗挤在一起了）');
  }
  const punchBefore = punchToolsOf(doc, tool);
  const out = updateProtoPlacement(doc, placement.id, { params: next });
  if (!out.ok) return fail(out.reason || '落点参数写不进去');
  if (side && spot != null) {
    const length = sideFrame(side).length;
    tool.t = clamp(length > EPS ? spot / length : 0, 0, 1);
  }
  tool.sizeOverride = true;
  syncMechDoor(doc, tool);
  materializeTool(doc, tool);
  if (side) {
    const host = findTool(doc, side.tool);
    if (host) materializeTool(doc, host);
  }
  // 门宽改了：它穿透到别的房间 / 通道墙上的洞跟着改。
  refreshDoorPunches(doc, tool, punchBefore);
  return { ok: true, params: next, width: tool.width, height: tool.height };
}

/**
 * 「逐区投放」的落点条目里直接改配对可交互门的参数：先校验（拦住不裁剪），再写 params、
 * 标「已单独调整」、回写门洞。没有配对门的普通落点由调用方走原来的 updateProtoPlacement。
 */
export function applyMechDoorPlacementParams(doc, placementId, params) {
  const list = (doc.prototypes && Array.isArray(doc.prototypes.placements)) ? doc.prototypes.placements : [];
  const placement = list.find((item) => item && item.id === String(placementId || '')) || null;
  if (!placement) return { ok: false, reason: '找不到这条原型摆放' };
  const tool = mechDoorToolOf(doc, placement);
  if (!tool) return { ok: false, reason: '这处落点没有配对的可交互门' };
  const next = { ...mechDoorDefaultParams({}), ...(params || {}) };
  const problem = mechDoorSizeProblem(doc, tool, next);
  if (problem) return { ok: false, reason: problem };
  const punchBefore = punchToolsOf(doc, tool);
  const out = updateProtoPlacement(doc, placement.id, { params: next });
  if (!out.ok) return { ok: false, reason: out.reason || '落点参数写不进去' };
  tool.sizeOverride = true;
  syncMechDoor(doc, tool);
  materializeTool(doc, tool);
  const side = mechDoorWallOf(doc, tool);
  if (side) {
    const host = findTool(doc, side.tool);
    if (host) materializeTool(doc, host);
  }
  refreshDoorPunches(doc, tool, punchBefore);
  return { ok: true, params: next, width: tool.width, height: tool.height };
}

/**
 * 关卡 metrics 变了：所有「没有单独覆盖」的可交互门一起按新的关卡通用值重算。
 * 只改 params（真相源），门洞尺寸随之派生；装不下的门保持原样并报出来（不裁剪）。
 */
export function syncMechDoorsToMetrics(doc, metrics = {}) {
  const base = mechDoorDefaultParams(metrics);
  const changed = [];
  const skipped = [];
  for (const tool of toolsOf(doc)) {
    if (!tool || tool.type !== MECH_DOOR_TYPE || tool.sizeOverride) continue;
    const placement = mechDoorPlacementOf(doc, tool);
    if (!placement) continue;
    const params = { ...(placement.params || {}) };
    if (Number(params.doorWidth) === base.doorWidth && Number(params.doorHeight) === base.doorHeight) continue;
    const next = { ...params, doorWidth: base.doorWidth, doorHeight: base.doorHeight };
    const problem = mechDoorSizeProblem(doc, tool, next);
    if (problem) { skipped.push({ id: tool.id, reason: problem }); continue; }
    const side = mechDoorWallOf(doc, tool);
    if (side) {
      const length = sideFrame(side).length;
      if (freeGap(side, Number(next.doorWidth) / 100, (Number(tool.t) || 0.5) * length, doc, tool.id) == null) {
        skipped.push({ id: tool.id, reason: '这段墙放不下新的门宽（和已有的门窗挤在一起了）' });
        continue;
      }
    }
    const punchBefore = punchToolsOf(doc, tool);
    const out = updateProtoPlacement(doc, placement.id, { params: next });
    if (!out.ok) { skipped.push({ id: tool.id, reason: out.reason || '落点参数写不进去' }); continue; }
    syncMechDoor(doc, tool);
    materializeTool(doc, tool);
    if (side) {
      const host = findTool(doc, side.tool);
      if (host) materializeTool(doc, host);
    }
    refreshDoorPunches(doc, tool, punchBefore);
    changed.push(tool.id);
  }
  return { changed, skipped };
}

/**
 * 新建可交互门（挂到最近的墙上）：在墙上按门宽 / 门高开洞、不物化门板，
 * 洞口自动记一处绑定本关「机关_门01」的机关落点。尺寸校验不过直接拒绝（不裁剪）。
 */
export function createMechDoor(doc, center, direction, ctx = {}) {
  const metrics = ctx.metrics || {};
  const params = mechDoorDefaultParams(metrics);
  const size = mechDoorSizeFromParams(params, metrics);
  const point = [Number(center[0]) || 0, Number(center[1]) || 0];
  const hit = findDoorHost(doc, point, { width: size.width, excludeDoorId: '' });
  if (!hit) return fail('附近没有墙：可交互门要挂在墙上（按门的尺寸在墙上开洞）');
  const probe = {
    type: MECH_DOOR_TYPE, host: { tool: hit.tool, side: hit.side, seg: hit.seg },
    width: size.width, height: size.height,
  };
  const problem = mechDoorSizeProblem(doc, probe, params);
  if (problem) return fail(problem);
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const tool = {
    id: '',
    type: MECH_DOOR_TYPE,
    areaId: (area && area.id) || '',
    center: [r3(point[0]), r3(point[1])],
    axis: direction === 'y' ? 'y' : 'x',
    width: size.width,
    height: size.height,
    thickness: size.thickness,
    z,
    host: null,
    t: 0.5,
    placementId: '',
    sizeOverride: false,
  };
  insertTool(doc, tool);
  const attached = attachDoor(doc, tool.id, hit.tool, hit.side, hit.seg, hit.t);
  if (!attached.ok) {
    dropToolRecord(doc, tool.id);
    return fail(attached.reason || '这扇可交互门挂不上墙');
  }
  const need = ensureMechDoorNeed(doc, ctx.copies || []);
  const placement = addMechDoorPlacement(doc, {
    need, params, pos: [r3(tool.center[0]), r3(tool.center[1]), r3(tool.z)], yaw: 0,
  });
  if (!placement) {
    dropToolRecord(doc, tool.id);
    const host = findTool(doc, hit.tool);
    if (host) materializeTool(doc, host);
    return fail('机关落点没有登记上：先给本关登记「' + MECH_DOOR_PROTO_NAME + '」的机关设计卡');
  }
  tool.placementId = placement.id;
  placement.doorToolId = tool.id;
  syncMechDoor(doc, tool);
  const host = findTool(doc, hit.tool);
  if (host) materializeTool(doc, host);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, placement, need, refs, attached: true };
}

function availableHeight(area, z) {
  if (area && Array.isArray(area.aabb)) return Math.max(0, area.aabb[5] - z);
  return DEFAULT_WALL_HEIGHT;
}

export function roomRecord(fitted, ctx = {}) {
  const [x0, x1, y0, y1] = [fitted.x0, fitted.x1, fitted.y0, fitted.y1];
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = availableHeight(area, z);
  const wallHeight = r3(clamp(Number(ctx.wallHeight ?? DEFAULT_WALL_HEIGHT), MIN_WALL_HEIGHT, Math.max(MIN_WALL_HEIGHT, available)));
  const wallThickness = r3(clamp(Number(ctx.wallThickness ?? DEFAULT_WALL_THICKNESS), 0.15, 0.6));
  const floorThickness = r3(Number(ctx.floorThickness ?? DEFAULT_FLOOR_THICKNESS));
  return {
    id: '',
    type: 'room',
    areaId: (area && area.id) || '',
    footprint: [r3(x0), r3(x1), r3(y0), r3(y1)],
    // 自身盒子（2026-12-13 旋转）：yaw = 0 时以 footprint 为准，yaw ≠ 0 时以 center / width / depth / yaw 为准。
    center: [r3((x0 + x1) / 2), r3((y0 + y1) / 2)],
    width: r3(x1 - x0),
    depth: r3(y1 - y0),
    yaw: 0,
    z,
    wallHeight,
    wallThickness,
    floorThickness,
  };
}

/**
 * 矩形平台（2026-12-12 用户拍板）：没有墙的房间 —— 只有地面 + 板厚，不带墙、不带门。
 * 参数口径与房间同一套，只是没有 wallHeight / wallThickness。
 */
export function platformRecord(fitted, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const floorThickness = r3(clamp(Number(ctx.floorThickness ?? DEFAULT_FLOOR_THICKNESS), 0.05, 2));
  return {
    id: '',
    type: 'platform',
    areaId: (area && area.id) || '',
    footprint: [r3(fitted.x0), r3(fitted.x1), r3(fitted.y0), r3(fitted.y1)],
    center: [r3((fitted.x0 + fitted.x1) / 2), r3((fitted.y0 + fitted.y1) / 2)],
    width: r3(fitted.x1 - fitted.x0),
    depth: r3(fitted.y1 - fitted.y0),
    yaw: 0,
    z,
    floorThickness,
  };
}

/** 自定义平台：任意角度轮廓的地面（与自定义房间同口径，但不生成墙 / 门）。 */
export function polyPlatformRecord(points, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const floorThickness = r3(clamp(Number(ctx.floorThickness ?? DEFAULT_FLOOR_THICKNESS), 0.05, 2));
  return {
    id: '',
    type: 'polyplatform',
    areaId: (area && area.id) || '',
    polygon: (Array.isArray(points) ? points : []).map((p) => [r3(p[0]), r3(p[1])]),
    z,
    floorThickness,
  };
}

function mountainIntInRange(value, lo, hi, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.trunc(n), lo, hi);
}

/** 峡谷谷宽只认 0.20 / 0.35 / 0.50；坏值退回 0.35。 */
function mountainCanyonGapOf(value) {
  const n = Number(value);
  return MOUNTAIN_CANYON_GAPS.includes(n) ? n : MOUNTAIN_CANYON_GAP_DEFAULT;
}

/** 岩石档位：count 0..3、size 0..2 整数；缺省按地貌默认。 */
function mountainRocksOf(raw, landform) {
  const def = MOUNTAIN_DEFAULT_ROCKS[landform] || MOUNTAIN_DEFAULT_ROCKS.peak;
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    count: mountainIntInRange(src.count, 0, MOUNTAIN_ROCK_COUNT_MAX, def.count),
    size: mountainIntInRange(src.size, 0, MOUNTAIN_ROCK_SIZE_MAX, def.size),
  };
}

/** 种子：非负整数，坏值退回 0。 */
function mountainSeedOf(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/** 山体（3b 重做）：不规则封闭区域 + 高度 + 地貌 + 岩石档位 + 种子；剔除不存这里（来自 doc 里的 cut）。 */
export function mountainRecord(points, ctx = {}) {
  const area = ctx.area || null;
  const polygon = (Array.isArray(points) ? points : [])
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [r3(Number(p[0])), r3(Number(p[1]))]);
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : 0);
  const height = r3(clamp(
    Number.isFinite(Number(ctx.height)) ? Number(ctx.height) : DEFAULT_MOUNTAIN_HEIGHT,
    MOUNTAIN_HEIGHT_MIN, MOUNTAIN_HEIGHT_MAX,
  ));
  const landform = MOUNTAIN_LANDFORMS.includes(ctx.landform) ? ctx.landform : 'peak';
  const canyonGap = landform === 'canyon' ? mountainCanyonGapOf(ctx.canyonGap) : null;
  const rocks = mountainRocksOf(ctx.rocks, landform);
  const seed = mountainSeedOf(ctx.seed);
  return {
    id: '',
    type: 'mountain',
    areaId: (area && area.id) || '',
    polygon,
    z,
    height,
    landform,
    canyonGap,
    rocks,
    seed,
    seeds: [seed],
    finalized: false,
  };
}

function wallRecordFromRect(rect, direction, ctx = {}) {
  const widget = toolById('wall');
  const dir = direction === 'y' ? 'y' : 'x';
  const longSpan = (dir === 'x' ? rect.x1 - rect.x0 : rect.y1 - rect.y0) / 2;
  const shortSpan = dir === 'x' ? rect.y1 - rect.y0 : rect.x1 - rect.x0;
  const thickness = r3(clamp(shortSpan, 0.2, 0.5));
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = availableHeight(area, z);
  const height = r3(clamp(Number(ctx.wallHeight ?? DEFAULT_WALL_HEIGHT), MIN_WALL_HEIGHT, Math.max(MIN_WALL_HEIGHT, available)));
  let line;
  if (dir === 'x') {
    const cy = (rect.y0 + rect.y1) / 2;
    line = [r3(rect.x0), r3(cy), r3(rect.x1), r3(cy)];
  } else {
    const cx = (rect.x0 + rect.x1) / 2;
    line = [r3(cx), r3(rect.y0), r3(cx), r3(rect.y1)];
  }
  if (longSpan < widget.min[0] / 2) return fail(`墙至少 ${widget.min[0]} m 长`);
  return {
    id: '',
    type: 'wall',
    areaId: (area && area.id) || '',
    line,
    axis: dir,
    thickness,
    height,
    z,
  };
}

/** 独立栏杆装饰（不是墙）：与墙同一条线参数，默认高 1 m、厚 0.1 m，材料化为 railing 件。 */
function railingRecordFromRect(rect, direction, ctx = {}) {
  const widget = toolById('railing');
  const dir = direction === 'y' ? 'y' : 'x';
  const longSpan = (dir === 'x' ? rect.x1 - rect.x0 : rect.y1 - rect.y0) / 2;
  const shortSpan = dir === 'x' ? rect.y1 - rect.y0 : rect.x1 - rect.x0;
  const thickness = r3(clamp(shortSpan, 0.05, 0.3));
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = area ? availableHeight(area, z) : 20;
  const height = r3(clamp(Number(ctx.railingHeight ?? RAILING_HEIGHT), 0.2, Math.max(0.2, available)));
  let line;
  if (dir === 'x') {
    const cy = (rect.y0 + rect.y1) / 2;
    line = [r3(rect.x0), r3(cy), r3(rect.x1), r3(cy)];
  } else {
    const cx = (rect.x0 + rect.x1) / 2;
    line = [r3(cx), r3(rect.y0), r3(cx), r3(rect.y1)];
  }
  if (longSpan < widget.min[0] / 2) return fail(`栏杆至少 ${widget.min[0]} m 长`);
  return {
    id: '',
    type: 'railing',
    areaId: (area && area.id) || '',
    line,
    axis: dir,
    thickness,
    height,
    z,
  };
}

function cylinderRecordFromRect(rect, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = availableHeight(area, z);
  const radius = r3(Math.max(0.15, Math.min(rect.x1 - rect.x0, rect.y1 - rect.y0) / 2));
  const height = r3(clamp(Number(ctx.height ?? DEFAULT_CYLINDER_HEIGHT), 0.3, Math.max(0.3, available)));
  const cx = r3((rect.x0 + rect.x1) / 2);
  const cy = r3((rect.y0 + rect.y1) / 2);
  return {
    id: '',
    type: 'cylinder',
    areaId: (area && area.id) || '',
    center: [cx, cy],
    radius,
    height,
    // 2D 里圆周对称看不出朝向；3D 三轴旋转用（pitch / roll 缺省 0，见 decor-rotation.js）。
    yaw: 0,
    pitch: 0,
    roll: 0,
    z,
  };
}

function freeDoorRecord(center, direction, ctx = {}) {
  const metrics = metricsDoor(ctx.metrics || {});
  // 「构件默认参数」可以给更大的门；但不会小于角色胶囊要求（门宽 / 门高的硬口径）。
  const wantW = Number(ctx.width);
  const wantH = Number(ctx.height);
  const wantT = Number(ctx.thickness);
  const doorW = r3(Math.max(0.6, metrics.width, Number.isFinite(wantW) ? wantW : 0));
  const doorH = r3(Math.max(1.2, metrics.height, Number.isFinite(wantH) ? wantH : 0));
  const axis = direction === 'y' ? 'y' : 'x';
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  return {
    id: '',
    type: 'door',
    areaId: (area && area.id) || '',
    center: [r3(center[0]), r3(center[1])],
    axis,
    width: doorW,
    height: r3(Math.min(doorH, Math.max(0.6, availableHeight(area, z)))),
    thickness: r3(clamp(Number.isFinite(wantT) ? wantT : DEFAULT_DOOR_THICKNESS, 0.1, 0.5)),
    z,
    host: null,
    t: 0.5,
  };
}

// ---------------------------------------------------------------------------
// 新工具的记录（§9.3.3 参数骨架）：窄檐 / 桥 · 断桥 / 门廊 / 窗户 / 圆锥 / 立方体
// ---------------------------------------------------------------------------

/**
 * 窄檐记录（§9.3.3 / D1）：host 必填；z = 宿主地面标高，檐顶面 = z + height。
 * center / axis 只做「宿主墙段消失 → 自由放置」的备份。
 */
export function ledgeRecord(host, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const t = clamp(Number.isFinite(Number(host && host.t)) ? Number(host.t) : 0.5, 0, 1);
  return {
    id: '',
    type: 'ledge',
    areaId: (area && area.id) || '',
    host: {
      tool: host.tool,
      side: host.side,
      seg: Number(host.seg || 0),
      t: r3(t),
    },
    out: Number(host.out) >= 0 ? 1 : -1,
    width: r3(Math.max(0.6, Number(ctx.width ?? DEFAULT_LEDGE_WIDTH))),
    depth: r3(Math.max(0.2, Number(ctx.depth ?? DEFAULT_LEDGE_DEPTH))),
    height: r3(clamp(Number(ctx.height ?? DEFAULT_LEDGE_HEIGHT), 0.05, 20)),
    z,
    thickness: r3(clamp(Number(ctx.thickness ?? DEFAULT_LEDGE_THICKNESS), 0.05, 0.6)),
    center: Array.isArray(host.center) ? [r3(host.center[0]), r3(host.center[1])] : [0, 0],
    axis: ctx.axis === 'y' ? 'y' : 'x',
  };
}

/** 桥 / 断桥记录（§9.3.3 / D6）：折线桥面 + 可选侧矮墙 / 栏杆；断桥只在末端不接东西。
 *  archHeight = 拱高（米，0 = 直桥）：> 0 时桥面沿圆弧起拱，只影响物化出来的桥面块（见 spanDeckPath）。 */
export function spanRecord(type, path, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  return {
    id: '',
    type: type === 'brokenbridge' ? 'brokenbridge' : 'bridge',
    areaId: (area && area.id) || '',
    path: (Array.isArray(path) ? path : []).map((p) => [
      r3(p[0]),
      r3(p[1]),
      Number.isFinite(Number(p[2])) ? r3(Number(p[2])) : z,
    ]),
    width: r3(clamp(Number(ctx.width ?? DEFAULT_BRIDGE_WIDTH), MIN_CORRIDOR_WIDTH, 12)),
    z,
    floorThickness: r3(Math.max(0.1, Number(ctx.floorThickness ?? DEFAULT_FLOOR_THICKNESS))),
    wallThickness: r3(clamp(Number(ctx.wallThickness ?? 0), 0, 0.6)),
    railing: ctx.railing === false ? false : true,
    archHeight: r3(Math.max(0, Number(ctx.archHeight) || 0)),
  };
}

/** 门廊记录（§9.3.3 / D2 = B）：开口 + 顶板 + 两根柱；out = 顶板往墙的哪一侧挑。 */
export function porchRecord(center, direction, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = Math.max(0.6, availableHeight(area, z));
  return {
    id: '',
    type: 'porch',
    areaId: (area && area.id) || '',
    center: [r3(center[0]), r3(center[1])],
    axis: direction === 'y' ? 'y' : 'x',
    width: r3(Math.max(0.8, Number(ctx.width ?? DEFAULT_PORCH_WIDTH))),
    height: r3(clamp(Number(ctx.height ?? DEFAULT_PORCH_HEIGHT), 0.6, available)),
    z,
    thickness: r3(clamp(Number(ctx.thickness ?? DEFAULT_WALL_THICKNESS), 0.15, 0.6)),
    host: null,
    t: 0.5,
    out: 1,
    canopyDepth: r3(clamp(Number(ctx.canopyDepth ?? DEFAULT_CANOPY_DEPTH), 0.2, 4)),
    canopyThickness: r3(clamp(Number(ctx.canopyThickness ?? DEFAULT_CANOPY_THICKNESS), 0.05, 1)),
    postSize: r3(clamp(Number(ctx.postSize ?? DEFAULT_POST_SIZE), 0.1, 0.8)),
  };
}

/** 窗户记录（§9.3.3 / D5）：切 [z+sill, z+sill+height]，sillDepth 默认 = 宿主墙厚 + 0.1。 */
export function windowRecord(center, direction, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = Math.max(0.6, availableHeight(area, z));
  const thickness = r3(clamp(Number(ctx.thickness ?? DEFAULT_WALL_THICKNESS), 0.15, 0.6));
  const sill = r3(clamp(Number(ctx.sill ?? DEFAULT_WINDOW_SILL), 0, Math.max(0, available - 0.3)));
  return {
    id: '',
    type: 'window',
    areaId: (area && area.id) || '',
    center: [r3(center[0]), r3(center[1])],
    axis: direction === 'y' ? 'y' : 'x',
    width: r3(Math.max(0.4, Number(ctx.width ?? DEFAULT_WINDOW_WIDTH))),
    sill,
    height: r3(clamp(Number(ctx.height ?? DEFAULT_WINDOW_HEIGHT), 0.3, Math.max(0.3, available - sill))),
    z,
    thickness,
    host: null,
    t: 0.5,
    sillDepth: r3(clamp(Number(ctx.sillDepth ?? thickness + DEFAULT_SILL_EXTRA), 0.05, 2)),
    sillThickness: r3(clamp(Number(ctx.sillThickness ?? DEFAULT_SILL_THICKNESS), 0.02, 0.4)),
  };
}

function coneRecordFromRect(rect, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = availableHeight(area, z);
  return {
    id: '',
    type: 'cone',
    areaId: (area && area.id) || '',
    center: [r3((rect.x0 + rect.x1) / 2), r3((rect.y0 + rect.y1) / 2)],
    radius: r3(Math.max(0.15, Math.min(rect.x1 - rect.x0, rect.y1 - rect.y0) / 2)),
    height: r3(clamp(Number(ctx.height ?? DEFAULT_CONE_HEIGHT), 0.3, Math.max(0.3, available))),
    yaw: 0,
    pitch: 0,
    roll: 0,
    z,
  };
}

function cubeRecordFromRect(rect, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = availableHeight(area, z);
  return {
    id: '',
    type: 'cube',
    areaId: (area && area.id) || '',
    footprint: [r3(rect.x0), r3(rect.x1), r3(rect.y0), r3(rect.y1)],
    center: [r3((rect.x0 + rect.x1) / 2), r3((rect.y0 + rect.y1) / 2)],
    width: r3(rect.x1 - rect.x0),
    depth: r3(rect.y1 - rect.y0),
    yaw: 0,
    pitch: 0,
    roll: 0,
    height: r3(clamp(Number(ctx.height ?? DEFAULT_CUBE_HEIGHT), 0.3, Math.max(0.3, available))),
    z,
  };
}


/** 两段相邻线段的转向（度）。0 = 同向直行；90 = 直角；180 = 折返。 */
function stairTurnKind(a, b, c) {
  if (!a || !b || !c) return 'straight';
  const ax = Number(b[0]) - Number(a[0]);
  const ay = Number(b[1]) - Number(a[1]);
  const bx = Number(c[0]) - Number(b[0]);
  const by = Number(c[1]) - Number(b[1]);
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (!(la > 1e-9) || !(lb > 1e-9)) return '';
  const deg = (Math.acos(clamp((ax * bx + ay * by) / (la * lb), -1, 1)) * 180) / Math.PI;
  if (deg < 0.75) return 'straight';
  if (Math.abs(deg - 90) < 0.75) return (ax * by - ay * bx) > 0 ? 'left' : 'right';
  if (Math.abs(deg - 180) < 0.75) return 'uturn';
  return '';
}

/**
 * 楼梯路径（2026-12-17 晚，连续多段）：path 是起点 → 拐点 → … 的折线（至少 2 个点）。
 * 去掉挨太近的点、把同向直行的中间点并掉；只接受 90° / 180° 的转向，其它角度拒绝。
 */
function stairPathNormalize(rawPath) {
  if (!Array.isArray(rawPath) || rawPath.length < 2) return { ok: false, reason: '楼梯需要至少起点和终点两个点' };
  const pts = [];
  for (const p of rawPath) {
    if (!Array.isArray(p)) return { ok: false, reason: '楼梯的路径点格式不对' };
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: '楼梯的路径点必须是有限数' };
    const q = [r3(x), r3(y)];
    if (pts.length && Math.hypot(q[0] - pts[pts.length - 1][0], q[1] - pts[pts.length - 1][1]) < 0.05) continue;
    pts.push(q);
  }
  if (pts.length < 2) return { ok: false, reason: '楼梯的相邻点不能重合' };
  const clean = [];
  for (const p of pts) {
    clean.push(p);
    while (clean.length >= 3) {
      const a = clean[clean.length - 3];
      const b = clean[clean.length - 2];
      const c = clean[clean.length - 1];
      if (stairTurnKind(a, b, c) === 'straight') clean.splice(clean.length - 2, 1);
      else break;
    }
  }
  for (let i = 1; i < clean.length - 1; i += 1) {
    const kind = stairTurnKind(clean[i - 1], clean[i], clean[i + 1]);
    if (kind !== 'left' && kind !== 'right' && kind !== 'uturn') {
      return { ok: false, reason: '楼梯只支持 90° 或 180° 的转向' };
    }
  }
  return { ok: true, path: clean };
}

/**
 * 画楼梯时吸附下一个拐点（2D / 3D 共用）：
 * 已有至少两点时，下一段只允许相对上一段「直行 / 左转 90° / 右转 90° / 掉头 180°」，
 * 把鼠标点投影到最近的一根允许方向上。直行会合并到上一段（不新增拐点）。只有 1 个点时自由放。
 */
export function snapStairNextPoint(points, cursor) {
  const cx = Number(cursor && cursor[0]);
  const cy = Number(cursor && cursor[1]);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  if (!Array.isArray(points) || points.length < 2) return { point: [cx, cy], merge: false, turn: 'first' };
  const a = points[points.length - 2];
  const b = points[points.length - 1];
  const ax = Number(b[0]) - Number(a[0]);
  const ay = Number(b[1]) - Number(a[1]);
  const al = Math.hypot(ax, ay);
  if (!(al > 1e-9)) return { point: [cx, cy], merge: false, turn: 'first' };
  const ux = ax / al;
  const uy = ay / al;
  const dirs = [
    [ux, uy, 'straight', false],
    [-uy, ux, 'left', false],
    [uy, -ux, 'right', false],
    [-ux, -uy, 'uturn', false],
  ];
  let best = null;
  for (const [ex, ey, turn] of dirs) {
    const vx = cx - Number(b[0]);
    const vy = cy - Number(b[1]);
    const s = vx * ex + vy * ey;
    if (s < 0.05) continue;
    const perp = Math.abs(vx * ey - vy * ex);
    if (!best || perp < best.perp) {
      best = {
        perp, turn, merge: turn === 'straight',
        point: [r3(Number(b[0]) + ex * s), r3(Number(b[1]) + ey * s)],
      };
    }
  }
  return best ? { point: best.point, merge: best.merge, turn: best.turn } : null;
}

/** 把总级数按各段飞行长度分摊到每一段（每段至少 1 级）；「终点对高」口径用。 */
function allocateStairSteps(lengths, totalSteps) {
  const n = lengths.length;
  if (!n) return [];
  const total = lengths.reduce((sum, v) => sum + v, 0) || n;
  const want = Math.max(n, Math.round(Number(totalSteps) || n));
  const exact = lengths.map((v) => (v / total) * want);
  const steps = exact.map((v) => Math.max(1, Math.floor(v)));
  let used = steps.reduce((sum, v) => sum + v, 0);
  while (used < want) {
    let pick = -1;
    let best = -Infinity;
    for (let i = 0; i < n; i += 1) {
      const gap = exact[i] - steps[i];
      if (gap > best + 1e-9) { best = gap; pick = i; }
    }
    if (pick < 0) break;
    steps[pick] += 1;
    used += 1;
  }
  while (used > want) {
    let pick = -1;
    let best = Infinity;
    for (let i = 0; i < n; i += 1) {
      if (steps[i] <= 1) continue;
      const gap = steps[i] - exact[i];
      if (gap < best - 1e-9) { best = gap; pick = i; }
    }
    if (pick < 0) break;
    steps[pick] -= 1;
    used -= 1;
  }
  return steps;
}

/**
 * 楼梯推导（2026-12-17 用户拍板；当晚加连续多段；再改「终点即最后一级台阶」）：
 * - 路径就是形状：起点 → 拐点 → … → 最后点击的终点；每段飞行的外沿正好收到该段终点，
 *   最后一级台阶的外沿 = 最后点击的终点（XY 不缩不扩）；每级实际踏面 = 该段飞行水平长度 ÷ 该段级数。
 * - 没给 `riseTarget`（2D 画 / 3D 终点没点中更高的能站面）：每段级数 = 该段水平长度 ÷ 单级步长（取整，至少 1 级）；
 *   总升高 = 总级数 × 单级高。
 * - 给了 `riseTarget`（3D 最后点中的面比起点高）：总升高 = 终点面 − 起点面（最上一级对齐终点高度）；
 *   总级数 = 总升高 ÷ 单级高（取整，至少 1 级，且每段至少 1 级），按各段飞行长度分摊；
 *   单级实高 = 总升高 ÷ 总级数，单级实际踏面仍 = 该段水平长度 ÷ 该段级数。
 * - 多段（直线段折线）：转角处自动生成一块水平休息平台（不走台阶）；
 *   飞行在平台边缘收住（各减半个梯宽），平台顶高 = 到此为止的累计升高；
 *   90° 转角平台 = 梯宽 × 梯宽 的方块；180° 折返 = 转过去那条飞行自动往 curveSide 一侧错开一个梯宽，
 *   平台 = 梯宽 × 2 梯宽的长方块（并排的两条梯都在它边上）。
 * - 圆弧：仍只用于单段（两点），水平长度 = 弧长；起点 / 终点是弧的两端，默认 90°、可选左 / 右弯。
 * 返回纯数字 + flights / landings 给物化、校验与右栏摘要共用。
 */
export function stairMetrics(tool) {
  if (!tool || tool.type !== 'stair') return null;
  const norm = stairPathNormalize(tool.path);
  if (!norm.ok) return null;
  const pts = norm.path;
  const n = pts.length;
  const [sx, sy] = pts[0];
  const [ex, ey] = pts[n - 1];
  const dx = ex - sx;
  const dy = ey - sy;
  const chord = Math.hypot(dx, dy);
  const width = Math.max(0.1, Number(tool.width) || DEFAULT_STAIR_WIDTH);
  const stepHeight = Math.max(0.01, Number(tool.stepHeight) || DEFAULT_STAIR_STEP_HEIGHT);
  const stepRun = Math.max(0.01, Number(tool.stepRun) || DEFAULT_STAIR_STEP_RUN);
  const mode = tool.mode === 'arc' && n === 2 ? 'arc' : 'straight';
  const curveAngle = clamp(Number(tool.curveAngle) || DEFAULT_STAIR_CURVE_ANGLE, 5, 180);
  const curveSide = tool.curveSide === 'right' ? 'right' : 'left';
  // 终点对高目标（米）：3D 里最后点中一个比起点高的能站面时自动写入；没有就走原来的按步长算级数口径。
  const riseRaw = Number(tool.riseTarget);
  const riseTarget = Number.isFinite(riseRaw) && riseRaw > 0.05 ? riseRaw : null;
  if (mode === 'arc') {
    if (!(chord > 1e-6)) return null;
    const theta = (curveAngle * Math.PI) / 180;
    const radius = chord / (2 * Math.sin(theta / 2));
    const pathLength = radius * theta;
    const nx = -dy / chord;
    const ny = dx / chord;
    const h = radius * Math.cos(theta / 2);
    const sign = curveSide === 'left' ? 1 : -1;
    const center = [(sx + ex) / 2 - sign * nx * h, (sy + ey) / 2 - sign * ny * h];
    const startAngle = Math.atan2(sy - center[1], sx - center[0]);
    const sweep = curveSide === 'left' ? -theta : theta;
    const steps = riseTarget != null
      ? Math.max(1, Math.round(riseTarget / stepHeight))
      : Math.max(1, Math.round(pathLength / stepRun));
    const stepRise = riseTarget != null ? riseTarget / steps : stepHeight;
    return {
      mode, curveAngle, curveSide, width, stepHeight, stepRise, stepRun, steps,
      rise: steps * stepRise, riseTarget, run: pathLength / steps,
      pathLength, chord, radius, center, startAngle, sweep,
      start: pts[0], end: pts[1], path: pts, flights: null, landings: null,
    };
  }
  const turns = [];
  for (let i = 1; i < n - 1; i += 1) turns[i] = stairTurnKind(pts[i - 1], pts[i], pts[i + 1]);
  // 180° 折返要把后面整条路径横挪一个梯宽（否则两条飞行会叠在同一块地方）。
  const offsets = [[0, 0]];
  for (let i = 1; i < n; i += 1) {
    let ox = offsets[i - 1][0];
    let oy = offsets[i - 1][1];
    if (i - 1 >= 1 && turns[i - 1] === 'uturn') {
      const inx = pts[i - 1][0] - pts[i - 2][0];
      const iny = pts[i - 1][1] - pts[i - 2][1];
      const il = Math.hypot(inx, iny) || 1;
      const sign = curveSide === 'left' ? 1 : -1;
      ox += (-iny / il) * sign * width;
      oy += (inx / il) * sign * width;
    }
    offsets.push([ox, oy]);
  }
  const flights = [];
  const landings = [];
  let cumSteps = 0;
  let pathLength = 0;
  const draftFlights = [];
  for (let i = 0; i < n - 1; i += 1) {
    const ox = offsets[i + 1][0];
    const oy = offsets[i + 1][1];
    const bx = pts[i][0] + ox;
    const by = pts[i][1] + oy;
    const px = pts[i + 1][0] + ox;
    const py = pts[i + 1][1] + oy;
    const vx = px - bx;
    const vy = py - by;
    const rawLen = Math.hypot(vx, vy);
    if (!(rawLen > 1e-4)) return null;
    const ux = vx / rawLen;
    const uy = vy / rawLen;
    const trimStart = i >= 1 && turns[i] ? width / 2 : 0;
    const trimEnd = i + 1 < n - 1 && turns[i + 1] ? width / 2 : 0;
    const flen = rawLen - trimStart - trimEnd;
    if (!(flen > 0.05)) return null;
    const x0 = bx + ux * trimStart;
    const y0 = by + uy * trimStart;
    const x1 = px - ux * trimEnd;
    const y1 = py - uy * trimEnd;
    draftFlights.push({
      start: [x0, y0], end: [x1, y1], length: flen,
      yaw: (Math.atan2(uy, ux) * 180) / Math.PI,
    });
    pathLength += flen;
  }
  if (draftFlights.length !== n - 1) return null;
  let stepCounts;
  let stepRise;
  if (riseTarget != null) {
    const totalSteps = Math.max(draftFlights.length, Math.max(1, Math.round(riseTarget / stepHeight)));
    stepCounts = allocateStairSteps(draftFlights.map((f) => f.length), totalSteps);
    stepRise = riseTarget / stepCounts.reduce((sum, v) => sum + v, 0);
  } else {
    stepCounts = draftFlights.map((f) => Math.max(1, Math.round(f.length / stepRun)));
    stepRise = stepHeight;
  }
  for (let i = 0; i < draftFlights.length; i += 1) {
    const f = draftFlights[i];
    const steps = stepCounts[i];
    const z0 = cumSteps * stepRise;
    cumSteps += steps;
    const z1 = cumSteps * stepRise;
    flights.push({
      ...f, steps, z0, z1, run: f.length / steps, stepRise,
    });
  }
  for (let i = 1; i < n - 1; i += 1) {
    const tt = turns[i];
    const inx = pts[i][0] - pts[i - 1][0];
    const iny = pts[i][1] - pts[i - 1][1];
    const il = Math.hypot(inx, iny) || 1;
    const ux = inx / il;
    const uy = iny / il;
    let cx = pts[i][0] + offsets[i][0];
    let cy = pts[i][1] + offsets[i][1];
    let lw = width;
    let ld = width;
    if (tt === 'uturn') {
      const sign = curveSide === 'left' ? 1 : -1;
      cx += (-uy * sign * width) / 2;
      cy += (ux * sign * width) / 2;
      ld = 2 * width;
    }
    landings.push({
      center: [cx, cy], w: lw, d: ld, yaw: (Math.atan2(uy, ux) * 180) / Math.PI,
      z: flights[i - 1].z1, turn: tt,
    });
  }
  const steps = cumSteps;
  return {
    mode, curveAngle, curveSide, width, stepHeight, stepRise, stepRun, steps,
    rise: steps * stepRise, riseTarget, pathLength, chord, radius: null, center: null,
    startAngle: 0, sweep: 0, start: pts[0], end: pts[n - 1], path: pts,
    flights, landings,
  };
}

/**
 * 装饰·楼梯（2026-12-17）：连续多段折线路径（至少两点）；直线 / 圆弧（圆弧只用于单段），可挂载宿主。
 * 可选 `riseTarget`（米）= 终点对高目标：3D 里最后点中比起点高的能站面时写入，最上一级对齐那个面。
 */
function stairRecordFromPath(path, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const record = {
    id: '',
    type: 'stair',
    areaId: (area && area.id) || '',
    path: path.map((p) => [p[0], p[1]]),
    width: r3(clamp(Number(ctx.width ?? DEFAULT_STAIR_WIDTH), 0.3, 12)),
    stepHeight: r3(clamp(Number(ctx.stepHeight ?? DEFAULT_STAIR_STEP_HEIGHT), 0.05, 1)),
    stepRun: r3(clamp(Number(ctx.stepRun ?? DEFAULT_STAIR_STEP_RUN), 0.05, 2)),
    mode: ctx.mode === 'arc' ? 'arc' : 'straight',
    curveAngle: r3(clamp(Number(ctx.curveAngle ?? DEFAULT_STAIR_CURVE_ANGLE), 5, 180)),
    curveSide: ctx.curveSide === 'right' ? 'right' : 'left',
    z,
  };
  const riseRaw = Number(ctx.riseTarget);
  if (Number.isFinite(riseRaw) && riseRaw > 0.05) record.riseTarget = r3(riseRaw);
  return record;
}

/** 装饰·平台（2026-12-16）：挂载的可走台板；顶面 = z + height，板厚向下。 */
function deckRecordFromRect(rect, ctx = {}) {
  const area = ctx.area || null;
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const top = Math.max(0.05, availableHeight(area, z));
  const height = r3(clamp(Number(ctx.height ?? DEFAULT_DECK_HEIGHT), 0.05, Math.min(20, top)));
  const thickness = r3(clamp(Number(ctx.thickness ?? DEFAULT_DECK_THICKNESS), 0.05, Math.min(height, 2)));
  return {
    id: '',
    type: 'deck',
    areaId: (area && area.id) || '',
    footprint: [r3(rect.x0), r3(rect.x1), r3(rect.y0), r3(rect.y1)],
    center: [r3((rect.x0 + rect.x1) / 2), r3((rect.y0 + rect.y1) / 2)],
    width: r3(rect.x1 - rect.x0),
    depth: r3(rect.y1 - rect.y0),
    yaw: 0,
    height,
    thickness,
    // 支承形式：posts = 四角圆柱落地；fill = 平台下方缩进的方柱落地（2026-12-17）。
    base: ctx.base === 'fill' ? 'fill' : 'posts',
    z,
  };
}


// ---------------------------------------------------------------------------
// 宿主墙：房间四边 / 通道每段两侧 / 装饰墙
// ---------------------------------------------------------------------------

export function sideFromBox(tool, box, { side, seg = 0, axis, z, height, thickness, margin = 0.05 }) {
  const spanStart = axis === 'x' ? box[0] : box[2];
  const spanEnd = axis === 'x' ? box[1] : box[3];
  return {
    tool: tool.id,
    side,
    seg,
    axis,
    box,
    z,
    height,
    thickness,
    margin,
    spanStart,
    spanEnd,
    spanLength: Math.max(0, spanEnd - spanStart),
    center: [
      axis === 'x' ? (box[0] + box[1]) / 2 : (box[0] + box[1]) / 2,
      axis === 'x' ? (box[2] + box[3]) / 2 : (box[2] + box[3]) / 2,
    ],
    frame: frameFromBox(box, axis),
  };
}

/** frame 8 个角点的世界 AABB。 */
function frameAabb(frame) {
  const out = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  const half = frame.thickness / 2;
  for (const along of [0, frame.length]) {
    for (const across of [-half, half]) {
      for (const up of [0, frame.height]) {
        const p = framePoint(frame, along, across, up);
        for (let i = 0; i < 3; i += 1) {
          out[i * 2] = Math.min(out[i * 2], p[i]);
          out[i * 2 + 1] = Math.max(out[i * 2 + 1], p[i]);
        }
      }
    }
  }
  return out.map((value) => r3(value));
}

/**
 * frame → side（给带朝向 / 坡度的墙用）。本轮没有工具调用它，
 * 但门链已全部按 side.frame 走，这里先把兼容字段的口径钉死。
 */
export function sideFromFrame(tool, frame, { side, seg = 0, margin = 0.05 } = {}) {
  const box = frameAabb(frame);
  const axis = Math.abs(frame.u[0]) >= Math.abs(frame.u[1]) ? 'x' : 'y';
  const spanStart = axis === 'x' ? box[0] : box[2];
  const spanEnd = axis === 'x' ? box[1] : box[3];
  return {
    tool: tool.id,
    side,
    seg,
    axis,
    box,
    z: frame.origin[2],
    height: frame.height,
    thickness: frame.thickness,
    margin,
    spanStart,
    spanEnd,
    spanLength: Math.max(0, spanEnd - spanStart),
    center: [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2],
    frame,
  };
}

/** frame + 局部盒 → obb 部件：yaw 取 u 的平面朝向，pitch 取 u 的高差。 */
function obbOfFrame(frame, center, size) {
  const yaw = Math.atan2(frame.u[1], frame.u[0]) * (180 / Math.PI);
  const pitch = Math.asin(clamp(frame.u[2], -1, 1)) * (180 / Math.PI);
  return makeObb({ center, size, yaw, pitch });
}

/** 自身盒子 → 带朝向盒体（obb）；z0..z1 为上下沿。非法参数返回 null。 */
function planObb(box, z0, z1) {
  if (!box) return null;
  const height = Number(z1) - Number(z0);
  if (!(height > 0)) return null;
  return makeObb({
    center: [box.cx, box.cy, (Number(z0) + Number(z1)) / 2],
    size: [box.w, box.d, height],
    yaw: box.yaw,
    pitch: 0,
  });
}

/**
 * 把自身盒子同步成工具字段：center / width / depth / yaw 为准，footprint 记派生出来的世界 AABB。
 * 传了 box 就以 box 为准（yaw 归零时不会被旧的 footprint 反读回去）；不传就按当前字段推一遍。
 */
export function syncPlanFields(tool, box = null) {
  if (!tool) return null;
  const next = box || planBoxOf(tool);
  if (!next) return null;
  tool.center = [r3(next.cx), r3(next.cy)];
  tool.width = r3(next.w);
  tool.depth = r3(next.d);
  tool.yaw = normDeg(next.yaw);
  const aabb = planBoxAabb(next);
  if (aabb) tool.footprint = aabb.map((value) => r3(value));
  return next;
}

function axisRoomSides(tool) {
  const [x0, x1, y0, y1] = tool.footprint;
  const t = tool.wallThickness;
  const z = tool.z;
  const h = tool.wallHeight;
  const sides = [];
  // 南 / 北墙吃满 x；东 / 西墙夹在南北墙之间，避免墙角重叠。
  sides.push(sideFromBox(tool, [x0, x1, y0, y0 + t, z, z + h], {
    side: 's', seg: 0, axis: 'x', z, height: h, thickness: t,
  }));
  sides.push(sideFromBox(tool, [x0, x1, y1 - t, y1, z, z + h], {
    side: 'n', seg: 0, axis: 'x', z, height: h, thickness: t,
  }));
  sides.push(sideFromBox(tool, [x0, x0 + t, y0 + t, y1 - t, z, z + h], {
    side: 'w', seg: 0, axis: 'y', z, height: h, thickness: t,
  }));
  sides.push(sideFromBox(tool, [x1 - t, x1, y0 + t, y1 - t, z, z + h], {
    side: 'e', seg: 0, axis: 'y', z, height: h, thickness: t,
  }));
  return sides.filter((side) => side.spanLength > 0.02);
}

/** 转过角度的矩形房间：四面墙换成带朝向的 frame（门窗按 side + t 继续挂在同一面墙上）。 */
function rotatedRoomSides(tool, box) {
  const t = Number(tool.wallThickness) || DEFAULT_WALL_THICKNESS;
  const z = Number(tool.z) || 0;
  const h = Number(tool.wallHeight) || DEFAULT_WALL_HEIGHT;
  const rad = (Number(box.yaw) || 0) * (Math.PI / 180);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // u = 房间自身的长边方向，v = 短边方向（都是水平单位向量）。
  const u = [cos, sin];
  const v = [-sin, cos];
  const at = (along, across) => [
    r3(box.cx + along * u[0] + across * v[0]),
    r3(box.cy + along * u[1] + across * v[1]),
    r3(z),
  ];
  const makeSide = (side, origin, dir, length) => sideFromFrame(tool, {
    origin,
    u: [dir[0], dir[1], 0],
    v: [-dir[1], dir[0], 0],
    w: [0, 0, 1],
    length: r3(length),
    thickness: r3(t),
    height: r3(h),
  }, { side, seg: 0, margin: 0.05 });
  const sides = [];
  if (box.w > 0.02) {
    sides.push(makeSide('s', at(-box.w / 2, -box.d / 2 + t / 2), u, box.w));
    sides.push(makeSide('n', at(-box.w / 2, box.d / 2 - t / 2), u, box.w));
  }
  if (box.d - 2 * t > 0.02) {
    sides.push(makeSide('w', at(-box.w / 2 + t / 2, -box.d / 2 + t), v, box.d - 2 * t));
    sides.push(makeSide('e', at(box.w / 2 - t / 2, -box.d / 2 + t), v, box.d - 2 * t));
  }
  return sides;
}

function roomSides(tool) {
  const box = planBoxOf(tool);
  if (!box || Math.abs(box.yaw) < 1e-9) return axisRoomSides(tool);
  return rotatedRoomSides(tool, box);
}

function wallSides(tool) {
  const [ax, ay, bx, by] = tool.line.map(Number);
  const dx = bx - ax;
  const dy = by - ay;
  const t = Number(tool.thickness) || DEFAULT_WALL_THICKNESS;
  const z = Number(tool.z) || 0;
  const h = Number(tool.height) || DEFAULT_WALL_HEIGHT;
  // 斜墙（2026-12-13 旋转）：线不再横平竖直，墙基按线的方向造 frame。
  if (Math.abs(dx) > 1e-9 && Math.abs(dy) > 1e-9) {
    const length = Math.hypot(dx, dy);
    let ux = dx / length;
    let uy = dy / length;
    let startX = ax;
    let startY = ay;
    // 方向统一：x 分量为正，x 为 0 时 y 为正（门的 t 与旧轴对齐口径同向）。
    if (ux < -1e-9 || (Math.abs(ux) <= 1e-9 && uy < 0)) {
      ux = -ux;
      uy = -uy;
      startX = bx;
      startY = by;
    }
    const frame = {
      origin: [r3(startX), r3(startY), r3(z)],
      u: [ux, uy, 0],
      v: [-uy, ux, 0],
      w: [0, 0, 1],
      length: r3(length),
      thickness: r3(t),
      height: r3(h),
    };
    return [sideFromFrame(tool, frame, {
      side: 'main', seg: 0, margin: 0.05,
    })];
  }
  const axis = tool.axis === 'y' || Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
  let box;
  if (axis === 'x') {
    box = [Math.min(ax, bx), Math.max(ax, bx), ay - t / 2, ay + t / 2, z, z + h];
  } else {
    box = [ax - t / 2, ax + t / 2, Math.min(ay, by), Math.max(ay, by), z, z + h];
  }
  return [sideFromBox(tool, box, {
    side: 'main', seg: 0, axis, z, height: h, thickness: t, margin: 0.05,
  })];
}

export function hostSides(doc, tool) {
  if (!tool) return [];
  if (tool.type === 'room') return roomSides(tool);
  if (tool.type === 'wall') return wallSides(tool);
  if (tool.type === 'corridor') return corridorWallSides(tool);
  if (tool.type === 'polyroom') return polyRoomSides(tool);
  return [];
}

export function findHostSide(doc, hostToolId, side, seg = 0) {
  const tool = findTool(doc, hostToolId);
  if (!tool) return null;
  return hostSides(doc, tool).find((item) => item.side === side && Number(item.seg) === Number(seg || 0)) || null;
}

// ---------------------------------------------------------------------------
// 墙体显示 / 隐藏（2026-12，用户拍板）：隐藏的墙不物化成 shape，构建包与 UE 也就不会建它；
// 挂在隐藏墙上的门窗 / 窄檐一起不物化（宿主关系保留，显示墙体时一起回来）。
// 键 = `<side>:<seg>`：房间 `n:0 / e:0 / s:0 / w:0`，自定义房间 `in:2`（第 3 条边），
// 通道 `left:0 / right:1`（第 2 段右侧）。
// ---------------------------------------------------------------------------
// 2026-12-13 用户拍板：装饰·墙（单独创建的墙）退出这套隐藏口径 —— 它不再有「隐藏全部墙体 / 隐藏墙」，
// 老数据里残留的 hiddenWalls 一律当没隐藏（loadLevel 里 stripLegacyWallHides 清掉字段）。
export const WALL_HIDE_TYPES = ['room', 'polyroom', 'corridor'];

// ---------------------------------------------------------------------------
// 单面墙替换为栏杆（2026-12-15）：所有带墙的工具（房间 / 自定义房间 / 通道 /
// 单独创建的装饰墙）都可以把某一段墙换成栏杆。`railingWalls` 存墙段键（与
// hiddenWalls 同格式），被换的那面墙不物化墙段，改出一件沿墙的 railing 件。
// 隐藏和替换是两件事：隐藏的墙 / 栏杆不画；把已隐藏的墙换栏杆时会自动显示。
// ---------------------------------------------------------------------------
export const WALL_RAIL_TYPES = ['room', 'polyroom', 'corridor', 'wall'];

/** 这个工具能换成栏杆的墙段键（房间四面 / 自定义房间各边 / 通道每段两侧 / 装饰墙 main:0）。 */
export function railKeysOf(doc, tool) {
  if (!tool || !WALL_RAIL_TYPES.includes(tool.type)) return [];
  return hostSides(doc, tool).map((side) => wallKeyOf(side.side, side.seg));
}

/** 当前被替换为栏杆的墙段键（去重、丢掉非字符串）。 */
export function railingWallsOf(tool) {
  const list = Array.isArray(tool && tool.railingWalls) ? tool.railingWalls : [];
  const out = [];
  for (const key of list) {
    if (typeof key !== 'string' || !key) continue;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/** 这一段墙是不是已替换为栏杆。 */
export function wallRailed(tool, key) {
  return railingWallsOf(tool).includes(key);
}

/** 挂在某墙段的门窗 / 窄檐：宿主墙被换成栏杆时跟着不物化（宿主关系保留，恢复墙时回来）。 */
export function hostSideRailed(doc, tool) {
  if (!tool || !tool.host || !tool.host.tool) return false;
  const host = findTool(doc, tool.host.tool);
  if (!host) return false;
  const key = wallKeyOf(tool.host.side, tool.host.seg || 0);
  if (!railKeysOf(doc, host).includes(key)) return false;
  return wallRailed(host, key);
}

/** 宿主墙段是不是「当前不能用」：被隐藏，或被换成了栏杆（不承载门窗 / 窄檐）。 */
export function hostSideUnavailable(doc, tool) {
  return hostSideHidden(doc, tool) || hostSideRailed(doc, tool);
}

// ---------------------------------------------------------------------------
// 重叠区墙体显示开关（2026-12-12 用户拍板）：缺省 = 现状（两间房俯视 / z 交叠时，交叠区里
// 两间房自己的墙都被自动取消）；开了 = 这间房在重叠区的墙保留。只对 room / polyroom 有意义。
// 状态存在工具记录的 `showOverlapWalls`：true 才写，关 = 删字段（与 hiddenWalls 空表不写同风格）。
// ---------------------------------------------------------------------------
export const OVERLAP_WALL_TYPES = ['room', 'polyroom'];

/** 这个工具是不是开着「显示重叠墙体」（类型不对 / 字段不存在 = 关）。 */
export function showOverlapWallsOf(tool) {
  if (!tool || !OVERLAP_WALL_TYPES.includes(tool.type)) return false;
  return tool.showOverlapWalls === true;
}

/** 墙段键：`<side>:<seg>`。 */
export function wallKeyOf(side, seg = 0) {
  return `${String(side || '')}:${Number(seg) || 0}`;
}

/** 这个工具能隐藏的墙段键（按宿主墙段顺序；不支持隐藏的工具给空数组）。 */
export function wallKeysOf(doc, tool) {
  if (!tool || !WALL_HIDE_TYPES.includes(tool.type)) return [];
  return hostSides(doc, tool).map((side) => wallKeyOf(side.side, side.seg));
}

/** 当前隐藏的墙段键（老数据缺字段 = 一面都没隐藏；去重、丢掉非字符串）。 */
export function hiddenWallsOf(tool) {
  const list = Array.isArray(tool && tool.hiddenWalls) ? tool.hiddenWalls : [];
  const out = [];
  for (const key of list) {
    if (typeof key !== 'string' || !key) continue;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/** 这一段墙是不是被隐藏了。 */
export function wallHidden(tool, key) {
  return hiddenWallsOf(tool).includes(key);
}

/** shape.part → 墙段键（右栏高亮「当前选中的是哪面墙」用）。不是墙段给空串。 */
export function wallKeyFromPart(part) {
  const text = typeof part === 'string' ? part : '';
  const room = /^wall:(n|e|s|w):/.exec(text);
  if (room) return wallKeyOf(room[1], 0);
  const poly = /^wall:in:(\d+):/.exec(text);
  if (poly) return wallKeyOf('in', poly[1]);
  const corridor = /^wall:(left|right):(\d+):/.exec(text);
  if (corridor) return wallKeyOf(corridor[1], corridor[2]);
  if (/^wall:main:/.test(text)) return wallKeyOf('main', 0);
  return '';
}

/** 门窗 / 窄檐的宿主墙段是否被隐藏（宿主还在，只是不出构件）。
 *  宿主已经不支持隐藏（例如 2026-12-13 起的装饰·墙）时一律当没隐藏：老数据里残留的键不再生效。 */
export function hostSideHidden(doc, tool) {
  if (!tool || !tool.host || !tool.host.tool) return false;
  const host = findTool(doc, tool.host.tool);
  if (!host) return false;
  const key = wallKeyOf(tool.host.side, tool.host.seg || 0);
  if (!wallKeysOf(doc, host).includes(key)) return false;
  return wallHidden(host, key);
}

/** 关卡里一共隐藏了多少面墙（画布顶栏提示用）。只算当前还支持隐藏的墙段：
 *  装饰墙这类老数据里残留的 hiddenWalls 不计数，也不会让顶栏弹出一个恢复不了的按钮。 */
export function wallHiddenCount(doc) {
  let count = 0;
  for (const tool of toolsOf(doc)) {
    const keys = wallKeysOf(doc, tool);
    if (!keys.length) continue;
    count += hiddenWallsOf(tool).filter((key) => keys.includes(key)).length;
  }
  return count;
}

/** 清掉不支持隐藏的工具上残留的 hiddenWalls（2026-12-13 起装饰·墙不再支持隐藏）。
 *  载入关卡时调一次：老工程里被隐藏的装饰墙就此恢复显示，落盘时字段也不再写回。返回清掉的工具数。 */
export function stripLegacyWallHides(doc) {
  let count = 0;
  for (const tool of toolsOf(doc)) {
    if (!tool || !Array.isArray(tool.hiddenWalls)) continue;
    if (WALL_HIDE_TYPES.includes(tool.type)) continue;
    delete tool.hiddenWalls;
    count += 1;
  }
  return count;
}

/** 写回隐藏表 + 重算该工具与它的门窗 / 窄檐；房间 / 自定义房间还要重算邻居互切。 */
function applyHiddenWalls(doc, tool, next) {
  const valid = wallKeysOf(doc, tool);
  const list = valid.filter((key) => next.has(key));
  if (list.length) tool.hiddenWalls = list;
  else delete tool.hiddenWalls;
  materializeToolAndHosted(doc, tool.id);
  if (NEIGHBOR_TYPES.includes(tool.type)) materializeNeighborsAffected(doc);
}

/** 写回栏杆替换表 + 重算该工具与它的门窗 / 窄檐；房间 / 自定义房间还要重算邻居互切。 */
function applyRailingWalls(doc, tool, next) {
  const valid = railKeysOf(doc, tool);
  const list = valid.filter((key) => next.has(key));
  if (list.length) tool.railingWalls = list;
  else delete tool.railingWalls;
  materializeToolAndHosted(doc, tool.id);
  if (NEIGHBOR_TYPES.includes(tool.type)) materializeNeighborsAffected(doc);
}

/** 把一段墙换成栏杆 / 换回墙（可逆）。无论换哪边都自动取消这一段的隐藏，立刻能看见结果。 */
export function setToolWallRailing(doc, id, key, railing = true) {
  const tool = findTool(doc, id);
  if (!tool) return fail('没有这个工具');
  const keys = railKeysOf(doc, tool);
  if (!keys.length) return fail(`${toolLabel(tool.type)}不支持替换为栏杆`);
  if (!keys.includes(key)) return fail('没有这面墙（可能已经拆掉了）');
  const next = new Set(railingWallsOf(tool));
  if (railing) next.add(key);
  else next.delete(key);
  if (hiddenWallsOf(tool).includes(key)) {
    const hiddenNext = new Set(hiddenWallsOf(tool));
    hiddenNext.delete(key);
    if (hiddenNext.size) tool.hiddenWalls = keys.filter((item) => hiddenNext.has(item));
    else delete tool.hiddenWalls;
  }
  applyRailingWalls(doc, tool, next);
  return { ok: true, railing: wallRailed(tool, key), railingWalls: railingWallsOf(tool) };
}

/** 隐藏 / 显示一段墙。 */
export function setToolWallHidden(doc, id, key, hidden = true) {
  const tool = findTool(doc, id);
  if (!tool) return fail('没有这个工具');
  const keys = wallKeysOf(doc, tool);
  if (!keys.length) return fail(`${toolLabel(tool.type)}不支持隐藏墙体`);
  if (!keys.includes(key)) return fail('没有这面墙（可能已经拆掉了）');
  const next = new Set(hiddenWallsOf(tool));
  if (hidden) next.add(key);
  else next.delete(key);
  applyHiddenWalls(doc, tool, next);
  return { ok: true, hidden: wallHidden(tool, key), hiddenWalls: hiddenWallsOf(tool) };
}

/** 一次隐藏 / 显示这个工具的全部墙。 */
export function setToolAllWallsHidden(doc, id, hidden = true) {
  const tool = findTool(doc, id);
  if (!tool) return fail('没有这个工具');
  const keys = wallKeysOf(doc, tool);
  if (!keys.length) return fail(`${toolLabel(tool.type)}不支持隐藏墙体`);
  applyHiddenWalls(doc, tool, new Set(hidden ? keys : []));
  return { ok: true, hiddenWalls: hiddenWallsOf(tool) };
}

/** 全关「显示全部隐藏的墙」（画布顶栏的兜底入口，装饰墙全隐藏后只剩这一条恢复路径）。 */
export function unhideAllWalls(doc) {
  let count = 0;
  for (const tool of toolsOf(doc)) {
    const list = hiddenWallsOf(tool);
    if (!list.length) continue;
    count += list.length;
    delete tool.hiddenWalls;
    materializeToolAndHosted(doc, tool.id);
  }
  if (count) materializeNeighborsAffected(doc);
  return { ok: true, changed: count > 0, count };
}

/**
 * 开 / 关「显示重叠墙体」：开写 `showOverlapWalls = true`，关就删字段（落盘形态最小）。
 * 写完重算自己 + 挂在它上面的门窗 / 窄檐 + 受影响的邻居房间（与 applyHiddenWalls 同款）。
 */
export function setToolShowOverlapWalls(doc, id, show = true) {
  const tool = findTool(doc, id);
  if (!tool) return fail('没有这个工具');
  if (!OVERLAP_WALL_TYPES.includes(tool.type)) return fail(`${toolLabel(tool.type)}不支持「显示重叠墙体」`);
  if (show === true) tool.showOverlapWalls = true;
  else delete tool.showOverlapWalls;
  materializeToolAndHosted(doc, tool.id);
  materializeNeighborsAffected(doc);
  return { ok: true, show: showOverlapWallsOf(tool) };
}

/**
 * 房间属性面板的「显示天花板」开关（2026-12-23）：只影响工作台 3D 预览，
 * 不改 birdseye.shapes / 构建包 / UE；导出仍按每个房间自动生成天花板。
 * 开 = 写 tool.showCeiling = true；关 = 删字段（与 showOverlapWalls 同风格）。
 */
export function showCeilingOf(tool) {
  return Boolean(tool && (tool.type === 'room' || tool.type === 'polyroom') && tool.showCeiling === true);
}

export function setToolShowCeiling(doc, id, show = true) {
  const tool = findTool(doc, id);
  if (!tool) return fail('没有这个工具');
  if (tool.type !== 'room' && tool.type !== 'polyroom') return fail(`${toolLabel(tool.type)}不支持「显示天花板」`);
  if (show === true) tool.showCeiling = true;
  else delete tool.showCeiling;
  return { ok: true, show: showCeilingOf(tool) };
}

// ---------------------------------------------------------------------------
// 断墙 / 过梁
// ---------------------------------------------------------------------------

/** 兼容：老 side 没带 frame 时，按轴对齐盒补一个。 */
function sideFrame(side) {
  return side.frame || frameFromBox(side.box, side.axis);
}

/**
 * 竖直坡道墙的「坡面抬升」：墙底永远在本段**低端地面**（frame.origin 的 z），所以沿墙 along 处的
 * 地面比墙底高 `floorOffset + rampRise · along`——取整段时 along = 0 在墙起点、可能已越过段起点
 * （转角斜接），所以还要带一个起点偏移。平段 / 房间 / 手动墙两个字段都没有 → 0，一切照旧。
 */
function rampLift(side, along) {
  const rise = Number(side && side.rampRise) || 0;
  const offset = Number(side && side.rampFloor) || 0;
  if (!rise && !offset) return 0;
  return offset + rise * along;
}

/** 挂墙落点：先按 frame 求点，再按坡面抬升（竖直墙的底不跟坡）。 */
function wallPoint(side, frame, along, across, up) {
  const point = framePoint(frame, along, across, up);
  const lift = rampLift(side, along);
  if (lift) point[2] = r3(point[2] + lift);
  return point;
}

/**
 * 门窗族开口（§9.3.4）：door / porch / window 通用，window 的 bottom = sill。
 * a / b 是沿 u 的弧长（0 .. frame.length）；bottom / top 是沿 w 的高度（不含 side.z）。
 */
export function openingOfOpening(opener, side) {
  const frame = sideFrame(side);
  const length = frame.length;
  const width = Math.min(Number(opener.width) || 0, length);
  const center = clamp(Number(opener.t ?? 0.5), 0, 1) * length;
  let a = center - width / 2;
  let b = center + width / 2;
  a = clamp(a, 0, length);
  b = clamp(b, 0, length);
  // D5 / §9.3.4：窗台高（洞口下沿）；门 / 门廊恒为 0。坡道墙上再加沿墙的坡面抬升。
  const lift = rampLift(side, center);
  const sillBase = opener.type === 'window' ? clamp(Number(opener.sill) || 0, 0, frame.height) : 0;
  const bottom = clamp(sillBase + lift, 0, frame.height);
  const doorH = Math.min(Number(opener.height) || 0, Math.max(0, frame.height - bottom));
  // 轴对齐墙额外给出「世界坐标」口径（与改造前同一算式），AABB 构件复用它，
  // 这样门洞 / 墙段 / 门板的 r3 结果与改造前逐值一致；斜墙只认 along。
  let aWorld = 0;
  let bWorld = 0;
  const axisAligned = frameIsAxisAligned(frame);
  if (axisAligned) {
    const start = side.axis === 'x' ? side.box[0] : side.box[2];
    const end = side.axis === 'x' ? side.box[1] : side.box[3];
    const centerWorld = start + center;
    aWorld = clamp(centerWorld - width / 2, start, end);
    bWorld = clamp(centerWorld + width / 2, start, end);
  }
  return {
    doorId: opener.id,
    a,
    b,
    bottom,
    top: bottom + doorH,
    width: axisAligned ? bWorld - aWorld : b - a,
    height: doorH,
    aWorld,
    bWorld,
  };
}

/** 旧名别名（T3 改名，调用点与测试不用改）。 */
export const openingOfDoor = openingOfOpening;

function mergedOpenings(openings) {
  const list = openings
    .filter((item) => item && item.b - item.a > 0.02)
    .slice()
    .sort((a, b) => a.a - b.a);
  const out = [];
  for (const item of list) {
    const prev = out[out.length - 1];
    if (prev && item.a <= prev.b + 1e-4) {
      if (item.b > prev.b) {
        prev.b = item.b;
        prev.bWorld = item.bWorld;
      }
      prev.top = Math.max(prev.top, item.top);
      // §9.3.4：合并时 bottom 取两者的 min（窗台段口径）；whole 任一为真即整段吃光。
      prev.bottom = Math.min(Number(prev.bottom) || 0, Number(item.bottom) || 0);
      prev.whole = Boolean(prev.whole) || Boolean(item.whole);
      prev.doorIds.push(item.doorId);
    } else {
      out.push({
        ...item,
        bottom: Number(item.bottom) || 0,
        whole: Boolean(item.whole),
        doorIds: [item.doorId],
      });
    }
  }
  return out;
}

/**
 * 断墙 / 过梁。轴对齐墙走原来的 AABB 口径（逐值不变），
 * 非轴对齐墙沿 u 切段、产出带 obb 的构件。
 */
export function wallParts(side, openings, keyPrefix) {
  const frame = sideFrame(side);
  if (frameIsAxisAligned(frame)) return wallPartsAabb(side, openings, keyPrefix);
  return wallPartsObb(openings, keyPrefix, frame);
}

function wallPartsAabb(side, openings, keyPrefix) {
  const axis = side.axis;
  const start = side.spanStart;
  const end = side.spanEnd;
  const cross0 = axis === 'x' ? side.box[2] : side.box[0];
  const cross1 = axis === 'x' ? side.box[3] : side.box[1];
  const z = side.z;
  const wallHeight = side.height;
  const top = z + wallHeight;
  const list = mergedOpenings(openings)
    .map((item) => ({
      ...item,
      a: clamp(Number.isFinite(item.aWorld) ? item.aWorld : start + item.a, start, end),
      b: clamp(Number.isFinite(item.bWorld) ? item.bWorld : start + item.b, start, end),
      bottom: clamp(Number(item.bottom) || 0, 0, wallHeight),
      top: clamp(z + item.top, z, top),
    }))
    .filter((item) => item.b - item.a > 0.02);
  const parts = [];
  let cursor = start;
  let segIndex = 0;
  const pushBox = (lo, hi, z0, z1, key) => {
    if (hi - lo < 0.02 || z1 - z0 < 0.02) return;
    const aabb = axis === 'x'
      ? [lo, hi, cross0, cross1, z0, z1]
      : [cross0, cross1, lo, hi, z0, z1];
    const item = part(key, 'wall', aabb);
    // 剔除按「沿墙 × 高」切件：给 AABB 件留一个不可枚举的沿墙轴提示（短残段也不认错方向）。
    Object.defineProperty(item, 'wallAxis', { value: axis, enumerable: false });
    parts.push(item);
  };
  for (const opening of list) {
    pushBox(cursor, opening.a, z, top, `${keyPrefix}:seg:${segIndex}`);
    segIndex += 1;
    // §9.3.4 / D5：窗台段（bottom > 0 时补 [z, z+bottom]，窗台不切掉）。
    if (opening.bottom > 0.02) {
      pushBox(opening.a, opening.b, z, z + opening.bottom, `${keyPrefix}:sill:${opening.doorId}`);
    }
    if (opening.top < top - 0.02) {
      pushBox(opening.a, opening.b, opening.top, top, `${keyPrefix}:head:${opening.doorId}`);
    }
    cursor = opening.b;
  }
  pushBox(cursor, end, z, top, `${keyPrefix}:seg:${segIndex}`);
  if (!parts.length) {
    // req1 §9.3.4：整段被 whole 开口吃光 → 返回空（不留 2 cm 残段）；
    // 只有非 whole 开口（门窗 / 通道带）才维持老行为：留一个最薄的墙段，避免墙凭空消失。
    if (list.length && list.every((item) => item.whole)) return [];
    const mid = (start + end) / 2;
    pushBox(start, Math.min(start + 0.02, mid), z, top, `${keyPrefix}:seg:0`);
  }
  return parts;
}

function wallPartsObb(openings, keyPrefix, frame) {
  const length = frame.length;
  const thickness = frame.thickness;
  const wallHeight = frame.height;
  const list = mergedOpenings(openings)
    .map((item) => ({
      ...item,
      a: clamp(item.a, 0, length),
      b: clamp(item.b, 0, length),
      bottom: clamp(Number(item.bottom) || 0, 0, wallHeight),
      top: clamp(item.top, 0, wallHeight),
    }))
    .filter((item) => item.b - item.a > 0.02);
  const parts = [];
  let cursor = 0;
  let segIndex = 0;
  const pushObb = (lo, hi, w0, w1, key) => {
    if (hi - lo < 0.02 || w1 - w0 < 0.02) return;
    const center = framePoint(frame, (lo + hi) / 2, 0, (w0 + w1) / 2);
    const obb = obbOfFrame(frame, center, [hi - lo, thickness, w1 - w0]);
    if (!obb) return;
    parts.push(part(key, 'wall', obbAabb(obb), obb));
  };
  for (const opening of list) {
    pushObb(cursor, opening.a, 0, wallHeight, `${keyPrefix}:seg:${segIndex}`);
    segIndex += 1;
    // §9.3.4 / D5：窗台段（bottom > 0 时补 [0, bottom] 的墙，窗台不切掉）。
    if (opening.bottom > 0.02) {
      pushObb(opening.a, opening.b, 0, opening.bottom, `${keyPrefix}:sill:${opening.doorId}`);
    }
    if (opening.top < wallHeight - 0.02) {
      pushObb(opening.a, opening.b, opening.top, wallHeight, `${keyPrefix}:head:${opening.doorId}`);
    }
    cursor = opening.b;
  }
  pushObb(cursor, length, 0, wallHeight, `${keyPrefix}:seg:${segIndex}`);
  if (!parts.length) {
    // req1 §9.3.4：整段被 whole 开口吃光 → 返回空；否则维持老的「至少留 2 cm」。
    if (list.length && list.every((item) => item.whole)) return [];
    pushObb(0, Math.min(0.02, length / 2), 0, wallHeight, `${keyPrefix}:seg:0`);
  }
  return parts;
}

/**
 * 沿一个墙段做栏杆件（kind = railing）：压在墙的中线上，默认高 1 m、厚 0.1 m。
 * 平墙是竖直盒子；通道坡道段按地面坡度倾斜（`side.rampRise`，与桥栏杆同一口径）。
 * 独立栏杆装饰传自己的 height / thickness；被替换的墙固定用默认栏杆尺寸。
 */
function railingPartsForSide(side, keyPrefix, opts = {}) {
  const frame = sideFrame(side);
  const length = Number(frame.length) || 0;
  if (!(length > 0.02)) return [];
  const height = Number(opts.height) > 0 ? Number(opts.height) : RAILING_HEIGHT;
  const thickness = Number(opts.thickness) > 0 ? Number(opts.thickness) : RAILING_THICKNESS;
  const rise = Number(side.rampRise) || 0;
  const pitch = Math.atan(rise);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const yaw = Math.atan2(frame.u[1], frame.u[0]);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  // 沿墙中线走到段中点，再按地面坡度贴到坡面上（平墙 rise = 0，就是 z + 高/2）。
  const groundX = Number(frame.origin[0]) + Number(frame.u[0]) * length / 2;
  const groundY = Number(frame.origin[1]) + Number(frame.u[1]) * length / 2;
  const groundZ = Number(frame.origin[2]) + (Number(side.rampFloor) || 0) + rise * length / 2;
  // 坡面法向（竖直墙的 up 轴）：与 bridge 栏杆 / 通道地面同一套 segmentAxes 口径。
  const wx = -cy * sp;
  const wy = -sy * sp;
  const wz = cp;
  const center = [
    groundX + wx * height / 2,
    groundY + wy * height / 2,
    groundZ + wz * height / 2,
  ];
  const obb = makeObb({
    center,
    size: [length / cp, thickness, height],
    yaw: yaw * (180 / Math.PI),
    pitch: pitch * (180 / Math.PI),
  });
  if (!obb) return [];
  return [part(`${keyPrefix}:rail`, 'railing', obbAabb(obb), obb)];
}

/**
 * 桥 / 断桥的通行带（D6 §9.8 风险 4）：与通道同口径，但 z 区间改成「桥面 z ± 板厚」，
 * 这样桥面高于墙顶时不切、与桥下方的墙按 z 重叠判定。
 * （corridorBands 的 z1 = 路径 z + wallHeight，桥没有 wallHeight，直接传会退化成零厚度带。）
 */
function spanCutBands(tool) {
  const t = Math.max(0.05, Number(tool.floorThickness) || DEFAULT_FLOOR_THICKNESS);
  return corridorBands(tool).map((band) => ({
    ...band,
    z0: band.z0 - t,
    z1: band.z1 + t,
  }));
}

/** 其它通道 / 桥的净宽通行带（排除自己）：自己的墙不被自己的带切。 */
function corridorCutBands(doc, selfToolId) {
  const bands = [];
  for (const tool of toolsOf(doc)) {
    if (!tool || tool.id === selfToolId) continue;
    if (tool.type === 'corridor') bands.push(...corridorBands(tool));
    // D6：桥 / 断桥也是全局切墙源（口径同通道：净宽、断到底、z 重叠才切）。
    else if (tool.type === 'bridge' || tool.type === 'brokenbridge') bands.push(...spanCutBands(tool));
  }
  return bands;
}

/**
 * 门洞穿透（2026-12-12 用户拍板）：一扇门正对着**另一间房的墙**时，把那面墙按同一个门洞切开
 * （门洞 + 两侧墙垛 + 门楣都在），这样两间房正好贴着放也能走通。
 * 口径：
 *   - 只切别的 `room` / `polyroom` 的墙；手动放的墙（D8）与通道侧墙不切、门自己的宿主墙也不切（走 hosted 开口）；
 *   - 只认 `door` / `porch`（窗不穿透）；
 *   - 洞高 = 门的洞口高度，比墙矮就补门楣，不比墙高就不留门楣（断到底）；
 *   - 横向放宽「目标墙厚 + 2 cm」：两墙背靠背贴着（只共一条面）时也算被门洞穿过。
 */
// 可交互门（mechdoor）与装饰门 / 门廊一样吃门洞穿透：开了门还要能穿过隔壁房间的墙。
export const PUNCH_TYPES = ['door', 'mechdoor', 'porch'];

/** 门洞在平面上的矩形带（沿宿主墙 a..b、横向 ±(宿主墙厚/2 + 放宽)）+ 门洞的 z 区间。 */
function punchBand(opener, hostSide, margin) {
  const frame = sideFrame(hostSide);
  if (!frame) return null;
  const opening = openingOfOpening(opener, hostSide);
  if (!(opening.b - opening.a > 0.02)) return null;
  const half = Math.max(0, Number(hostSide.thickness) || 0) / 2 + Math.max(0, Number(margin) || 0);
  const corner = (along, across) => framePoint(frame, along, across, 0);
  const a0 = corner(opening.a, -half);
  const a1 = corner(opening.b, -half);
  const a2 = corner(opening.b, half);
  const a3 = corner(opening.a, half);
  const z0 = (Number(hostSide.z) || 0) + opening.bottom;
  const z1 = (Number(hostSide.z) || 0) + opening.top;
  if (!(z1 - z0 > 0.02)) return null;
  return {
    poly: [[a0[0], a0[1]], [a1[0], a1[1]], [a2[0], a2[1]], [a3[0], a3[1]]],
    z0,
    z1,
  };
}

/** 门洞穿透时横向放宽多少：目标墙厚 + 2 cm（背靠背贴着也切）。 */
function punchMargin(side) {
  return Math.max(0.02, Number(side && side.thickness) || 0) + 0.02;
}

/** 门洞穿透的两个方向都认哪些宿主 / 目标：房间类型 + 通道侧墙（装饰墙不参与）。 */
const PUNCH_HOST_TYPES = ['room', 'polyroom', 'corridor'];

/** 这扇门能穿透哪些墙：门 / 门廊挂在房间类型 / 通道侧墙上，且宿主墙没被隐藏。 */
function canPunch(doc, opener) {
  if (!opener || !PUNCH_TYPES.includes(opener.type) || !opener.host) return false;
  const host = findTool(doc, opener.host.tool);
  if (!host || !PUNCH_HOST_TYPES.includes(host.type)) return false;
  // 宿主墙隐藏时门本身不物化，也不该在别人墙上留洞。
  return !hostSideHidden(doc, opener) && !hostSideRailed(doc, opener);
}

/** 一扇门在某个侧墙上的穿透开口（不穿透给空数组）。 */
function punchOpeningsOf(doc, opener, side) {
  const hostSide = findHostSide(doc, opener.host.tool, opener.host.side, opener.host.seg || 0);
  if (!hostSide) return [];
  const band = punchBand(opener, hostSide, punchMargin(side));
  if (!band) return [];
  const frame = sideFrame(side);
  const cut = bandCutInterval(frame, band);
  if (!cut) return [];
  const z = Number(side.z) || 0;
  const height = Number(side.height) || 0;
  const bottom = clamp(band.z0 - z, 0, height);
  const top = clamp(band.z1 - z, 0, height);
  if (!(top - bottom > 0.02)) return [];
  // 轴对齐墙给「世界坐标」口径（与门窗开口同一算式，wallPartsAabb 复用）。
  let aWorld = 0;
  let bWorld = 0;
  if (frameIsAxisAligned(frame) && Array.isArray(side.box) && side.box.length === 6) {
    const axisIndex = side.axis === 'x' ? 0 : 1;
    const w0 = framePoint(frame, cut.a, 0, 0)[axisIndex];
    const w1 = framePoint(frame, cut.b, 0, 0)[axisIndex];
    const spanStart = Number.isFinite(Number(side.spanStart)) ? Number(side.spanStart) : side.box[axisIndex === 0 ? 0 : 2];
    const spanEnd = Number.isFinite(Number(side.spanEnd)) ? Number(side.spanEnd) : side.box[axisIndex === 0 ? 1 : 3];
    aWorld = clamp(Math.min(w0, w1), spanStart, spanEnd);
    bWorld = clamp(Math.max(w0, w1), spanStart, spanEnd);
  }
  return [{
    doorId: 'punch:' + opener.id,
    a: cut.a,
    b: cut.b,
    bottom,
    top,
    width: cut.b - cut.a,
    height: top - bottom,
    aWorld,
    bWorld,
  }];
}

/** 这条墙被别的房间 / 通道的门穿透出的开口（只对 room / polyroom / corridor 的墙算）。 */
function doorPunchOpenings(doc, side) {
  const target = findTool(doc, side.tool);
  if (!target || !PUNCH_HOST_TYPES.includes(target.type)) return [];
  const out = [];
  for (const opener of toolsOf(doc)) {
    if (!canPunch(doc, opener)) continue;
    if (opener.host.tool === side.tool) continue;
    out.push(...punchOpeningsOf(doc, opener, side));
  }
  return out;
}

/** 这扇门现在会穿透哪些房间 / 通道（变更前后各算一次，取并集重算）。 */
function punchToolsOf(doc, opener) {
  const ids = new Set();
  if (!canPunch(doc, opener)) return ids;
  for (const tool of toolsOf(doc)) {
    if (!PUNCH_HOST_TYPES.includes(tool.type)) continue;
    if (tool.id === opener.host.tool) continue;
    for (const side of hostSides(doc, tool)) {
      if (punchOpeningsOf(doc, opener, side).length) { ids.add(tool.id); break; }
    }
  }
  return ids;
}

/** 门动过之后，把「之前 / 现在」被它穿透的房间墙都重算一遍（洞合回去 / 洞跟着走）。 */
function refreshDoorPunches(doc, opener, before) {
  const after = punchToolsOf(doc, opener);
  for (const id of new Set([...(before || []), ...after])) {
    const tool = findTool(doc, id);
    if (tool) materializeTool(doc, tool);
  }
}

/**
 * 一条墙的平面墙带（俯视矩形 + z 区间），用来判「两间房的墙是否重合」。
 * 与 wallcut 的 band 同形，可直接喂给 bandCutInterval。
 */
function wallBandOf(side) {
  const frame = sideFrame(side);
  if (!frame) return null;
  const half = Math.max(0.005, (Number(side.thickness) || 0) / 2);
  const at = (along, across) => framePoint(frame, along, across, 0);
  const c0 = at(0, -half);
  const c1 = at(frame.length, -half);
  const c2 = at(frame.length, half);
  const c3 = at(0, half);
  const z = Number(side.z) || 0;
  return {
    poly: [[c0[0], c0[1]], [c1[0], c1[1]], [c2[0], c2[1]], [c3[0], c3[1]]],
    z0: z,
    z1: z + (Number(side.height) || 0),
  };
}

/** 工具编号的数字部分（T3 → 3），给「谁让位」一个稳定顺序。 */
function idOrdinal(id) {
  const match = /(\d+)/.exec(String(id || ''));
  return match ? Number(match[1]) : 0;
}

/**
 * 「两面墙重合」的判据（2026-12-12 用户：重叠时南北两侧的墙有一部分不该被隐藏）：
 * **对面那间房在本墙同一条线上也有一面墙**，且它的墙带盖住了这段互切的整段长度。
 * 判据本身沿用原 coincidentCutSkipped 的几何部分，没有换；命中时返回对面那间房，否则 null。
 */
function coincidentWallOf(doc, side, band, cut) {
  const other = findTool(doc, band && band.toolId);
  if (!other) return null;
  for (const otherSide of hostSides(doc, other)) {
    const wallBand = wallBandOf(otherSide);
    if (!wallBand) continue;
    const hit = bandCutInterval(sideFrame(side), wallBand);
    if (!hit) continue;
    if (hit.b - hit.a >= (cut.b - cut.a) - 0.02) return other;
  }
  return null;
}

/**
 * 这段互切要不要「整段让位」（本墙保留、不取消）。§6.3 口径：
 * - 不重合：开了 showOverlapWalls → 让位（保留），没开 → 现状（整段取消）；
 * - 重合：两边开关不一致 → 开着的那间保留、另一间让位；一致 → 沿用现状「先建的保留、后建的让位」。
 * 开关全关时（默认）逐值等于原 coincidentCutSkipped，行为一字不变。
 */
function overlapCutSkipped(doc, self, side, band, cut) {
  const showSelf = showOverlapWallsOf(self);
  const other = coincidentWallOf(doc, side, band, cut);
  if (!other) return showSelf;
  const showOther = showOverlapWallsOf(other);
  if (showSelf !== showOther) return showSelf;
  return idOrdinal(self.id) < idOrdinal(other.id);
}

/**
 * 一条墙的开口集合（§9.3.4 三源）：门窗工具 + 通道（含桥）通行带 + 房间互切带。
 * roomBandsList 只在房间自己的墙上传（D7：装饰墙 / 通道侧墙不进互切源）。
 */
function sideOpenings(doc, side, bands, roomBandsList = []) {
  const hosted = openingsOn(doc, side.tool, side.side, side.seg).map((item) => openingOfOpening(item, side));
  // req2 §9.3.4：端点段遇门窗 → 通道带让位（传门窗开口进去，不是门工具）
  const cuts = corridorOpenings(side, bands, { doors: hosted });
  // 2026-12-12：互切压着本墙上的门时让位给门（只按门洞开洞），其余部分照旧整段取消。
  const self = findTool(doc, side.tool);
  const skipBand = self && OVERLAP_WALL_TYPES.includes(self.type)
    ? (band, cut) => overlapCutSkipped(doc, self, side, band, cut)
    : null;
  const roomCuts = roomBandsList.length ? roomOpenings(side, roomBandsList, { doors: hosted, skipBand }) : [];
  return [...hosted, ...cuts, ...roomCuts];
}

function roomWallParts(doc, tool) {
  const parts = [];
  const bands = corridorCutBands(doc, tool.id);
  // req1 §9.3.4：别的房间 / 自定义房间交叠到本房间墙上 → 断到底（whole）
  const roomBandsList = roomCutBands(toolsOf(doc), tool.id);
  const hidden = hiddenWallsOf(tool);
  const railed = railingWallsOf(tool);
  for (const side of roomSides(tool)) {
    const key = wallKeyOf(side.side, side.seg);
    // 隐藏的墙不物化：二维 / 三维 / 构建包 / UE 都看不到这一面。
    if (hidden.includes(key)) continue;
    // 换成栏杆的墙：墙段整段换成沿中线的一条栏杆（挂在它上面的门窗暂时不物化）。
    if (railed.includes(key)) {
      parts.push(...railingPartsForSide(side, `wall:${side.side}`));
      continue;
    }
    const openings = [...sideOpenings(doc, side, bands, roomBandsList), ...doorPunchOpenings(doc, side)];
    parts.push(...wallParts(side, openings, `wall:${side.side}`));
  }
  return parts;
}

function standaloneWallParts(doc, tool) {
  // 2026-12-13：装饰·墙不再支持隐藏，老数据里残留的 hiddenWalls 也不再让它不物化。
  const side = wallSides(tool)[0];
  if (!side) return [];
  // 2026-12-15：单独创建的墙也能把这一面换成栏杆（railingWalls: ['main:0']）。
  if (wallRailed(tool, wallKeyOf(side.side, side.seg))) {
    return railingPartsForSide(side, 'wall:main');
  }
  // D8（2026-12-10）：手动放的墙只被挂在它上面的门窗开洞；
  // 通道 / 桥的通行带、房间互切一概不动它（D7 只免了房间互切，这轮把通行带也免了）。
  return wallParts(side, sideOpenings(doc, side, []), 'wall:main');
}

export function doorPanelPart(door, side) {
  const opening = openingOfDoor(door, side);
  const a = opening.a;
  const b = opening.b;
  const doorH = opening.height;
  if (b - a < 0.1 || doorH < 0.2) return null;
  const frame = sideFrame(side);
  if (frameIsAxisAligned(frame)) {
    const z = side.z + rampLift(side, (a + b) / 2);
    const aabb = side.axis === 'x'
      ? [opening.aWorld, opening.bWorld, side.box[2], side.box[3], z, z + doorH]
      : [side.box[0], side.box[1], opening.aWorld, opening.bWorld, z, z + doorH];
    return part('panel', 'door', aabb);
  }
  const center = wallPoint(side, frame, (a + b) / 2, 0, doorH / 2);
  const obb = obbOfFrame(frame, center, [b - a, frame.thickness, doorH]);
  if (!obb) return null;
  return part('panel', 'door', obbAabb(obb), obb);
}

function freeDoorPart(door) {
  const w = Math.max(0.2, Number(door.width) || 0.8);
  const h = Math.max(0.2, Number(door.height) || 2);
  const th = Math.max(0.05, Number(door.thickness) || DEFAULT_DOOR_THICKNESS);
  const [cx, cy] = door.center;
  const z = Number(door.z) || 0;
  const aabb = door.axis === 'y'
    ? [cx - th / 2, cx + th / 2, cy - w / 2, cy + w / 2, z, z + h]
    : [cx - w / 2, cx + w / 2, cy - th / 2, cy + th / 2, z, z + h];
  return part('panel', 'door', aabb);
}

function doorPart(doc, door) {
  if (door.host) {
    const side = findHostSide(doc, door.host.tool, door.host.side, door.host.seg || 0);
    if (side) {
      const panel = doorPanelPart(door, side);
      if (panel) return panel;
    }
  }
  return freeDoorPart(door);
}

function cylinderPart(tool) {
  const [cx, cy] = tool.center;
  const radius = Math.max(0.05, Number(tool.radius) || 0.5);
  const z = Number(tool.z) || 0;
  const height = Math.max(0.1, Number(tool.height) || 1);
  // 3D 三轴旋转（2026-12-13）：转过的圆柱出带朝向盒体，中心已按「最低点落在 z」抬好。
  const obb = decorObbOf(tool);
  if (obb) return part('body', 'cylinder', obbAabb(obb), obb);
  return part('body', 'cylinder', [cx - radius, cx + radius, cy - radius, cy + radius, z, z + height]);
}

function conePart(tool) {
  const [cx, cy] = tool.center;
  const radius = Math.max(0.05, Number(tool.radius) || 0.5);
  const z = Number(tool.z) || 0;
  const height = Math.max(0.1, Number(tool.height) || 1);
  const obb = decorObbOf(tool);
  if (obb) return part('body', 'cone', obbAabb(obb), obb);
  return part('body', 'cone', [cx - radius, cx + radius, cy - radius, cy + radius, z, z + height]);
}

/** 房间 / 平台的地面：转过角度时出一块带朝向的整板（斜边精确贴合，不切片）。 */
function planFloorPart(tool) {
  const ft = Number(tool.floorThickness) || DEFAULT_FLOOR_THICKNESS;
  const z = Number(tool.z) || 0;
  const box = planBoxOf(tool);
  if (box && Math.abs(box.yaw) > 1e-9) {
    const obb = planObb(box, z - ft, z);
    if (obb) return part('floor', 'floor', obbAabb(obb), obb);
  }
  const f = tool.footprint;
  return part('floor', 'floor', [f[0], f[1], f[2], f[3], z - ft, z]);
}

function cubePart(tool) {
  const z = Number(tool.z) || 0;
  const height = Math.max(0.1, Number(tool.height) || 1);
  // 3D 三轴旋转：转过角度（含 pitch / roll）走带朝向盒体；三个角全 0 仍走原来的足迹矩形。
  const obb = decorObbOf(tool);
  if (obb) return part('body', 'cube', obbAabb(obb), obb);
  const box = planBoxOf(tool);
  if (box && Math.abs(box.yaw) > 1e-9) {
    const planObb = planObb(box, z, z + height);
    if (planObb) return part('body', 'cube', obbAabb(planObb), planObb);
  }
  const [x0, x1, y0, y1] = tool.footprint;
  return part('body', 'cube', [x0, x1, y0, y1, z, z + height]);
}

/**
 * 装饰·楼梯（2026-12-17 晚支持连续多段 / 转角平台）：
 * - 直线每段飞行一块 kind=stair 可走体（带自己的 obb 与 stairSteps）；
 * - 转角平台是 kind=platform 的水平厚板（可走），落在到此为止的累计升高上，顶面接前一段飞行顶、底面接后一段起点；
 * - 圆弧（仅单段）照旧按踏步边界拆多段短直梯。
 * 一律带 obb（yaw=0 也带）——3D 预览按本地 +X 才能可靠地画出真正的踏步造型。
 */
function stairParts(tool) {
  const m = stairMetrics(tool);
  if (!m) return [];
  const z = Number(tool.z) || 0;
  const parts = [];
  if (m.mode === 'straight') {
    for (let i = 0; i < (m.flights || []).length; i += 1) {
      const f = m.flights[i];
      const box = {
        cx: (f.start[0] + f.end[0]) / 2, cy: (f.start[1] + f.end[1]) / 2,
        w: Math.max(0.05, f.length), d: m.width, yaw: f.yaw,
      };
      const obb = planObb(box, z + f.z0, z + f.z1);
      if (obb) parts.push(part(i === 0 ? 'body' : `flight:${i}`, 'stair', obbAabb(obb), obb, { stairSteps: f.steps }));
    }
    for (let i = 0; i < (m.landings || []).length; i += 1) {
      const land = m.landings[i];
      // 平台至少 0.05 m 厚，最多 0.2 m；第一块平台别把底面拉到起步面以下。
      const thick = Math.min(0.2, Math.max(0.05, land.z));
      const top = z + land.z;
      const obb = planObb({
        cx: land.center[0], cy: land.center[1], w: land.w, d: land.d, yaw: land.yaw,
      }, top - thick, top);
      if (obb) parts.push(part(`land:${i + 1}`, 'platform', obbAabb(obb), obb));
    }
    return parts;
  }
  // 圆弧楼梯：把整段弧按踏步边界拆成至多 64 段短直梯（每段都是普通 kind=stair，可走、
  // 构建包 / UE 都用直线楼梯蓝图）；每段写明自己负责几级踏步。每段 ≥2 级（总级数 <4 时 1 段）。
  const total = m.steps;
  const count = Math.max(1, Math.min(64, Math.round(total / 4)));
  const base = Math.floor(total / count);
  const extra = total % count;
  let n0 = 0;
  for (let i = 0; i < count; i += 1) {
    const k = base + (i < extra ? 1 : 0);
    const t0 = n0 / total;
    const t1 = (n0 + k) / total;
    const a0 = m.startAngle + m.sweep * t0;
    const a1 = m.startAngle + m.sweep * t1;
    const x0 = m.center[0] + m.radius * Math.cos(a0);
    const y0 = m.center[1] + m.radius * Math.sin(a0);
    const x1 = m.center[0] + m.radius * Math.cos(a1);
    const y1 = m.center[1] + m.radius * Math.sin(a1);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len > 1e-4) {
      const z0 = z + n0 * m.stepRise;
      const z1 = z + (n0 + k) * m.stepRise;
      const box = {
        cx: (x0 + x1) / 2, cy: (y0 + y1) / 2,
        w: len, d: m.width, yaw: (Math.atan2(dy, dx) * 180) / Math.PI,
      };
      const obb = planObb(box, z0, z1);
      if (obb) parts.push(part(`seg:${i}`, 'stair', obbAabb(obb), obb, { stairSteps: k }));
    }
    n0 += k;
  }
  return parts;
}

/**
 * 装饰·平台（2026-12-16；2026-12-17 加支承形式）：可走台板 + 自动落地支承。
 * - 台板 kind=platform：顶面 = z + height，底 = 顶 − thickness；
 * - 立柱形式（base=posts，默认）：四角各一根 kind=cylinder 的圆柱，从 z（地面）顶到台板底面；
 * - 填充形式（base=fill）：一块 kind=cube 的方柱，从 z 顶到台板底面，平面比台板四边各缩进 DECK_FILL_INSET。
 * 支承和台板同属本工具（同一 group），一起跟随宿主、一起构建 / 生成。
 */
function deckParts(tool) {
  const z = Number(tool.z) || 0;
  const height = Math.max(0.05, Number(tool.height) || DEFAULT_DECK_HEIGHT);
  const thickness = Math.min(height, Math.max(0.05, Number(tool.thickness) || DEFAULT_DECK_THICKNESS));
  const top = z + height;
  const bottom = top - thickness;
  const box = planBoxOf(tool);
  const parts = [];
  if (box && Math.abs(box.yaw) > 1e-9) {
    const obb = planObb(box, bottom, top);
    if (obb) parts.push(part('body', 'platform', obbAabb(obb), obb));
  }
  if (!parts.length) {
    const [x0, x1, y0, y1] = tool.footprint;
    parts.push(part('body', 'platform', [x0, x1, y0, y1, bottom, top]));
  }
  if (!box || bottom - z <= 0.02) return parts;
  const form = tool.base === 'fill' ? 'fill' : 'posts';
  if (form === 'fill') {
    const inset = Math.min(DECK_FILL_INSET, box.w / 4, box.d / 4);
    const iw = Math.max(0.05, box.w - 2 * inset);
    const id = Math.max(0.05, box.d - 2 * inset);
    if (Math.abs(box.yaw) > 1e-9) {
      const obb = planObb({ cx: box.cx, cy: box.cy, w: iw, d: id, yaw: box.yaw }, z, bottom);
      if (obb) parts.push(part('fill', 'cube', obbAabb(obb), obb));
    } else {
      parts.push(part('fill', 'cube', [
        box.cx - iw / 2, box.cx + iw / 2, box.cy - id / 2, box.cy + id / 2, z, bottom,
      ]));
    }
    return parts;
  }
  const radius = Math.max(0.02, Math.min(DECK_POST_RADIUS, box.w / 2 - 0.02, box.d / 2 - 0.02));
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  signs.forEach(([sx, sy], index) => {
    const lx = sx * (box.w / 2 - radius);
    const ly = sy * (box.d / 2 - radius);
    const pt = rotatePoint([box.cx + lx, box.cy + ly], [box.cx, box.cy], box.yaw);
    parts.push(part(`post:${index}`, 'cylinder', [
      r3(pt[0] - radius), r3(pt[0] + radius), r3(pt[1] - radius), r3(pt[1] + radius), r3(z), r3(bottom),
    ]));
  });
  return parts;
}

// ---------------------------------------------------------------------------
// 挂墙工具的本地基（门窗 / 窄檐）：有宿主用宿主 side 的 frame，自由摆放时按 center / axis 造等效 frame
// ---------------------------------------------------------------------------

/** 自由摆放态的等效 frame（与 frameFromBox 同口径：origin 在中心线起点、v 横向、w 向上）。 */
function freeFrameOf(tool) {
  const axis = tool.axis === 'y' ? 'y' : 'x';
  const thickness = Math.max(0.05, Number(tool.thickness) || DEFAULT_DOOR_THICKNESS);
  const length = Math.max(0.1, Number(tool.width) || 1);
  const cx = Number(tool.center && tool.center[0]) || 0;
  const cy = Number(tool.center && tool.center[1]) || 0;
  const z = Number(tool.z) || 0;
  const height = Math.max(0.2, Number(tool.height) || 2);
  if (axis === 'x') {
    return {
      origin: [cx - length / 2, cy, z], u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1], length, thickness, height,
    };
  }
  return {
    origin: [cx, cy - length / 2, z], u: [0, 1, 0], v: [-1, 0, 0], w: [0, 0, 1], length, thickness, height,
  };
}

/** 挂墙工具的基：{ side（自由态为 null）, frame, out }；out = 沿 v 的挑出方向（±1）。 */
function openingFrameOf(doc, tool) {
  const out = Number(tool.out) === -1 ? -1 : 1;
  if (tool.host) {
    const side = findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0);
    if (side) return { side, frame: sideFrame(side), out };
    return { side: null, frame: freeFrameOf(tool), out };
  }
  return { side: null, frame: freeFrameOf(tool), out };
}

/**
 * 窄檐的沿墙参数（§9.3.3 把 t 放在 host 里：host.t）；自由放置时檐板居中。
 */
function ledgeAlongT(tool) {
  const raw = tool.host ? Number(tool.host.t) : NaN;
  return Number.isFinite(raw) ? clamp(raw, 0, 1) : 0.5;
}

/**
 * 窄檐檐板（§9.3.3 / D1）：宽 × 挑出 × 板厚，顶面 = z + height；
 * 横向从墙面起沿 out 挑出 depth，不切墙。
 */
function ledgePart(doc, tool) {
  const info = openingFrameOf(doc, tool);
  const frame = info.frame;
  const width = Math.max(0.1, Number(tool.width) || DEFAULT_LEDGE_WIDTH);
  const depth = Math.max(0.05, Number(tool.depth) || DEFAULT_LEDGE_DEPTH);
  const thickness = Math.max(0.02, Number(tool.thickness) || DEFAULT_LEDGE_THICKNESS);
  const height = Math.max(thickness, Number(tool.height) || DEFAULT_LEDGE_HEIGHT);
  const along = ledgeAlongT(tool) * frame.length;
  const across = info.out * (frame.thickness / 2 + depth / 2);
  const up = height - thickness / 2;
  const center = wallPoint(info.side, frame, along, across, up);
  const obb = obbOfFrame(frame, center, [width, depth, thickness]);
  if (!obb) return null;
  return part('body', 'ledge', obbAabb(obb), obb);
}

/**
 * 门廊（D2 = B / §9.3.3）：3 件全 kind porch —— 顶板 canopy + post:0 / post:1 两根柱。
 * 顶板底面 = z + height、从墙外表面向外 canopyDepth；柱底 = z、柱顶 = 顶板底面、贴墙外表面。
 */
function porchParts(doc, tool) {
  const info = openingFrameOf(doc, tool);
  const frame = info.frame;
  const width = Math.max(0.3, Number(tool.width) || DEFAULT_PORCH_WIDTH);
  const height = Math.max(0.3, Number(tool.height) || DEFAULT_PORCH_HEIGHT);
  const canopyDepth = Math.max(0.2, Number(tool.canopyDepth) || DEFAULT_CANOPY_DEPTH);
  const canopyThickness = Math.max(0.05, Number(tool.canopyThickness) || DEFAULT_CANOPY_THICKNESS);
  const postSize = Math.max(0.1, Number(tool.postSize) || DEFAULT_POST_SIZE);
  const along = clamp(Number(tool.t ?? 0.5), 0, 1) * frame.length;
  const halfWall = frame.thickness / 2;
  const parts = [];
  const canopyAcross = info.out * (halfWall + canopyDepth / 2);
  const canopyCenter = wallPoint(info.side, frame, along, canopyAcross, height + canopyThickness / 2);
  const canopy = obbOfFrame(frame, canopyCenter, [width + 2 * postSize, canopyDepth, canopyThickness]);
  if (canopy) parts.push(part('canopy', 'porch', obbAabb(canopy), canopy));
  const postAcross = info.out * (halfWall + postSize / 2);
  [[0, -1], [1, 1]].forEach(([index, sign]) => {
    const postAlong = along + sign * (width / 2 + postSize / 2);
    const postCenter = wallPoint(info.side, frame, postAlong, postAcross, height / 2);
    const obb = obbOfFrame(frame, postCenter, [postSize, postSize, height]);
    if (!obb) return;
    parts.push(part(`post:${index}`, 'porch', obbAabb(obb), obb));
  });
  return parts;
}

/**
 * 窗台板（D5 / §9.3.3）：1 件 kind window —— 顶面 = z + sill、厚 sillThickness、
 * 宽 = 洞口宽、深 = 墙厚 + 0.1、中心压在墙中心线上；不填窗扇板（3D 要能看见洞口）。
 */
function windowPart(doc, tool) {
  const info = openingFrameOf(doc, tool);
  const frame = info.frame;
  const width = Math.max(0.2, Number(tool.width) || DEFAULT_WINDOW_WIDTH);
  const sill = Math.max(0, Number(tool.sill) || 0);
  const sillDepth = Math.max(0.05, Number(tool.sillDepth) || frame.thickness + DEFAULT_SILL_EXTRA);
  const sillThickness = Math.max(0.02, Number(tool.sillThickness) || DEFAULT_SILL_THICKNESS);
  const along = clamp(Number(tool.t ?? 0.5), 0, 1) * frame.length;
  // 顶面 = z + sill；sill 比板厚还薄时把板压在地面以上，别掉到墙底以下。
  const up = Math.max(sill - sillThickness / 2, 0);
  const center = wallPoint(info.side, frame, along, 0, up);
  const obb = obbOfFrame(frame, center, [width, sillDepth, sillThickness]);
  if (!obb) return null;
  return part('sill', 'window', obbAabb(obb), obb);
}

// ---------------------------------------------------------------------------
// 折线通道：每段一块带朝向的地面 + 两侧竖直墙 + 转角斜接
//
// 口径（2026-12，用户拍板；2026-12-11 改坡道墙）：路径点可带 z、可任意方向；地面每段一整块 OBB，
// 转角改偏移折线斜接——外墙中心线在「外斜接点 M」相交、内墙中心线在「内交点 I」
// 相交，转角另用进入段外带的一块矩形补到斜接点（顶面抬高 CORNER_LIFT 避免与
// 段地面共面）。坡道段的墙是**竖直墙**（pitch = 0、墙顶水平、从低端地面立到高端地面 + 墙高），
// 所以没有收口墙 / 端柱，也不跟坡倾斜；允许折返。
// ---------------------------------------------------------------------------

/** 转角补块顶面比路径点抬高一点：避免与段地面共面闪烁。 */
export const CORNER_LIFT = 0.02;

function corridorOuterHalf(tool) {
  return Number(tool.width) / 2 + Number(tool.wallThickness);
}

/** 路径点 z：缺省回落到 tool.z。 */
function pathPointZ(tool, point) {
  const z = Number(point && point[2]);
  return Number.isFinite(z) ? z : (Number(tool && tool.z) || 0);
}

/** 每段补 dz / 坡长 / yaw / pitch；length 仍是水平长，axis 取水平主分量。 */
export function corridorSegments(path) {
  const list = [];
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1];
    const b = path[i];
    const dx = Number(b[0]) - Number(a[0]);
    const dy = Number(b[1]) - Number(a[1]);
    const za = Number.isFinite(Number(a[2])) ? Number(a[2]) : 0;
    const zb = Number.isFinite(Number(b[2])) ? Number(b[2]) : za;
    const dz = zb - za;
    const axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    const length = Math.hypot(dx, dy);
    const slope = Math.hypot(length, dz);
    const yaw = length > 1e-9 ? Math.atan2(dy, dx) * (180 / Math.PI) : 0;
    const pitch = length > 1e-9 ? Math.atan2(dz, length) * (180 / Math.PI) : 0;
    list.push({ index: i - 1, a, b, axis, dx, dy, dz, length, slope, yaw, pitch });
  }
  return list;
}

function pathBounds(path) {
  const xs = path.map((p) => p[0]);
  const ys = path.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

/** 段本地正交基：e = 水平单位方向，u = 沿坡方向，v = 水平横向，w = 坡面法向。 */
function segmentAxes(seg) {
  const yaw = seg.yaw * (Math.PI / 180);
  const pitch = seg.pitch * (Math.PI / 180);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  return {
    e: [cy, sy, 0],
    u: [cy * cp, sy * cp, sp],
    v: [-sy, cy, 0],
    w: [-cy * sp, -sy * sp, cp],
  };
}

/** 两条直线（p + s·d，d 为单位向量）求交；平行（|cross| < 1e-9）返回 null。 */
function lineIntersection(p1, d1, p2, d2) {
  const denom = d1[0] * d2[1] - d1[1] * d2[0];
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-9) return null;
  const t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / denom;
  return [p1[0] + d1[0] * t, p1[1] + d1[1] * t];
}

/** 段的水平单位方向 e = (cos yaw, sin yaw)。 */
function segmentDir(seg) {
  const yaw = seg.yaw * (Math.PI / 180);
  return [Math.cos(yaw), Math.sin(yaw)];
}

/** 转向角（度，逆时针为正）。 */
function turnAngle(prev, next) {
  const e1 = segmentDir(prev);
  const e2 = segmentDir(next);
  const cross = e1[0] * e2[1] - e1[1] * e2[0];
  const dot = e1[0] * e2[0] + e1[1] * e2[1];
  return Math.atan2(cross, dot) * (180 / Math.PI);
}

/**
 * 转角 k（段 k−1 与段 k 之间）的斜接资料，c = 墙中心线横向偏移。
 * 返回 null 表示水平方向共线（坡道拐点）：不做斜接，按普通对接处理。
 */
function cornerJointAt(segs, k, c) {
  const prev = segs[k - 1];
  const next = segs[k];
  if (!prev || !next || prev.length < 1e-9 || next.length < 1e-9) return null;
  const theta = turnAngle(prev, next);
  if (Math.abs(theta) < 1e-6) return null;
  const sg = theta > 0 ? 1 : -1;
  const e1 = segmentDir(prev);
  const e2 = segmentDir(next);
  const p = [Number(prev.b[0]), Number(prev.b[1])];
  const v1 = [-e1[1], e1[0]];
  const v2 = [-e2[1], e2[0]];
  const outer1 = [p[0] - sg * c * v1[0], p[1] - sg * c * v1[1]];
  const outer2 = [p[0] - sg * c * v2[0], p[1] - sg * c * v2[1]];
  const inner1 = [p[0] + sg * c * v1[0], p[1] + sg * c * v1[1]];
  const inner2 = [p[0] + sg * c * v2[0], p[1] + sg * c * v2[1]];
  const outer = lineIntersection(outer1, e1, outer2, e2);
  const inner = lineIntersection(inner1, e1, inner2, e2);
  if (!outer || !inner) return null;
  return {
    theta,
    sg,
    mIn: (outer[0] - p[0]) * e1[0] + (outer[1] - p[1]) * e1[1],
    mOut: (outer[0] - p[0]) * e2[0] + (outer[1] - p[1]) * e2[1],
    iIn: (inner[0] - p[0]) * e1[0] + (inner[1] - p[1]) * e1[1],
    iOut: (inner[0] - p[0]) * e2[0] + (inner[1] - p[1]) * e2[1],
  };
}

/** 通道全部转角的斜接资料（key = 路径点序号 k）。 */
function corridorCornerJoints(tool) {
  const segs = corridorSegments(tool.path || []);
  const t = Number(tool.wallThickness);
  const half = Number(tool.width) / 2;
  const c = half + t / 2;
  const joints = new Map();
  for (let k = 1; k < segs.length; k += 1) {
    const joint = cornerJointAt(segs, k, c);
    // 90° 直角转角要按外轮廓角点 / 内角点收墙，这里把 half / o 一起带出去（供 sideEndAlong 用）。
    if (joint) {
      joint.half = half;
      joint.o = half + t;
    }
    joints.set(k, joint);
  }
  return joints;
}

/**
 * 段某一端（sign = −1 起点 / +1 终点）、某一侧（sign>0 为 +v）的沿参数。
 *
 * 90° 直角转角单独处理：两块矩形墙正好拼满转角（进入段外墙顶到外轮廓角点、内墙止于
 * 离开段内墙外表面；离开段外墙从进入段外墙内表面起、内墙从内角点起），转角缺口与墙顶
 * 共面都为 0。非 90° 时转角处要补的是一块**菱形**，两块矩形墙拼不满（缺口会反而变大，
 * 见 TASK-018 §2.2），所以仍按斜接点 M / I 收墙。
 */
function sideEndAlong(seg, joint, side, sign) {
  if (!joint) return sign < 0 ? 0 : seg.length;
  const outer = side === -joint.sg;
  const square = Math.abs(Math.abs(joint.theta) - 90) <= 0.5
    && Number.isFinite(joint.half) && Number.isFinite(joint.o);
  if (square) {
    if (sign > 0) return seg.length + (outer ? joint.o : -joint.o);   // 进入段终点端
    return outer ? -joint.half : joint.half;                          // 离开段起点端
  }
  if (sign < 0) return outer ? joint.mOut : joint.iOut;
  return seg.length + (outer ? joint.mIn : joint.iIn);
}

/** 段的地面外带矩形（水平口径）：center / 两轴 / 半长，供重叠判定用。 */
function floorBandRect(seg, width) {
  const e = segmentDir(seg);
  const half = seg.length / 2;
  return {
    center: [Number(seg.a[0]) + e[0] * half, Number(seg.a[1]) + e[1] * half],
    axes: [e, [-e[1], e[0]]],
    half: [half, width / 2],
  };
}

/** 转角地面补块矩形（水平口径）：进入段外带从 s = Lh 再延伸 reach。 */
function cornerPatchRect(prev, reach, width) {
  const e = segmentDir(prev);
  const along = prev.length + reach / 2;
  return {
    center: [Number(prev.a[0]) + e[0] * along, Number(prev.a[1]) + e[1] * along],
    axes: [e, [-e[1], e[0]]],
    half: [reach / 2, width / 2],
  };
}

/** 两个俯视矩形是否相交（分离轴；eps = 必须超过的最小穿透量）。 */
function rectOverlap2D(a, b, eps = 1e-4) {
  const axes = [...a.axes, ...b.axes];
  const d = [b.center[0] - a.center[0], b.center[1] - a.center[1]];
  for (const axis of axes) {
    const ra = a.half[0] * Math.abs(axis[0] * a.axes[0][0] + axis[1] * a.axes[0][1])
      + a.half[1] * Math.abs(axis[0] * a.axes[1][0] + axis[1] * a.axes[1][1]);
    const rb = b.half[0] * Math.abs(axis[0] * b.axes[0][0] + axis[1] * b.axes[0][1])
      + b.half[1] * Math.abs(axis[0] * b.axes[1][0] + axis[1] * b.axes[1][1]);
    const dist = Math.abs(d[0] * axis[0] + d[1] * axis[1]);
    if (dist >= ra + rb - eps) return false;
  }
  return true;
}

/**
 * 折线规范化：任意方向、可带 z；去掉重复点与共线中间点，逐个校验（转向角 / 尖角 / 补块压段）。
 * TASK-034：**不再把点夹进 area** —— 画的线就是建的线，伸出房间也照建；area 只用于归属与净高。
 * @returns {{ok:true,path:number[][]}|{ok:false,reason:string}}
 */
export function normalizeCorridorPath(rawPath, area, outerHalf, baseZ = 0) {
  const fallbackZ = Number.isFinite(Number(baseZ)) ? Number(baseZ) : 0;
  const list = (Array.isArray(rawPath) ? rawPath : [])
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [
      Number(p[0]),
      Number(p[1]),
      Number.isFinite(Number(p[2])) ? Number(p[2]) : fallbackZ,
    ]);
  if (list.length < 2) return fail('通道路径至少两个点');
  // TASK-034：不再按区域收边（原 inset = outerHalf + 0.02 的逐点 clamp 已删除）。
  const points = [];
  for (const raw of list) {
    const p = [raw[0], raw[1], raw[2]];
    if (points.length) {
      const prev = points[points.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 1e-4) continue;
    }
    points.push([r3(p[0]), r3(p[1]), r3(p[2])]);
  }
  if (points.length < 2) return fail('通道路径太短');
  // 去掉共线中间点：水平共线且 z 也共线才删（坡道拐点必须保留）
  let changed = true;
  while (changed && points.length > 2) {
    changed = false;
    for (let i = 1; i < points.length - 1; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const c = points[i + 1];
      const d1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const d2 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
      const cross = [
        d1[1] * d2[2] - d1[2] * d2[1],
        d1[2] * d2[0] - d1[0] * d2[2],
        d1[0] * d2[1] - d1[1] * d2[0],
      ];
      const scale = Math.max(1, Math.hypot(d1[0], d1[1], d1[2]) * Math.hypot(d2[0], d2[1], d2[2]));
      if (Math.hypot(cross[0], cross[1], cross[2]) <= 1e-5 * scale) {
        points.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  for (const seg of corridorSegments(points)) {
    if (seg.length < 0.4 - 1e-6) return fail('通道每段至少 0.4 m 长');
  }
  if (points.length > 2) {
    const minSeg = Number(outerHalf) + 0.2;
    for (const seg of corridorSegments(points)) {
      if (seg.length < minSeg - 1e-4) {
        return fail('折线段太短（' + r3(seg.length) + ' m）：加长到 ' + r3(minSeg) + ' m 以上，或减小通道宽度');
      }
    }
  }
  // 斜接校验（§6.6）：转向角过大 / 外侧尖角比相邻段还长 / 补块压到本通道其它段。
  const jointSegs = corridorSegments(points);
  const halfOuter = Math.max(0, Number(outerHalf) || 0);
  const bandWidth = halfOuter * 2;
  for (let k = 1; k < points.length - 1; k += 1) {
    const prev = jointSegs[k - 1];
    const next = jointSegs[k];
    if (!prev || !next) continue;
    const theta = Math.abs(turnAngle(prev, next));
    if (theta >= 170) return fail('转向角过大（接近完全折返），通道会自己压住自己');
    const reach = halfOuter * Math.tan(((theta * Math.PI) / 180) / 2);
    const shortest = Math.min(prev.length, next.length);
    if (reach > shortest) {
      return fail('折返太急：转角外侧尖角需要 ' + r3(reach) + ' m，比相邻段（' + r3(shortest) + ' m）还长');
    }
    if (reach <= 0.02) continue;
    const patch = cornerPatchRect(prev, reach, bandWidth);
    for (let j = 0; j < jointSegs.length; j += 1) {
      if (j === k - 1 || j === k) continue;
      if (rectOverlap2D(patch, floorBandRect(jointSegs[j], bandWidth), 1e-4)) {
        return fail('折返太急：转角外侧尖角会压到本通道的其它段');
      }
    }
  }
  return { ok: true, path: points };
}

function corridorRecordFromPath(path, ctx = {}) {
  const area = ctx.area || null;
  const width = r3(clamp(Number(ctx.width ?? DEFAULT_CORRIDOR_WIDTH), MIN_CORRIDOR_WIDTH, 12));
  const wallThickness = r3(clamp(Number(ctx.wallThickness ?? DEFAULT_WALL_THICKNESS), 0.15, 0.6));
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  const available = availableHeight(area, z);
  const wallHeight = r3(clamp(Number(ctx.wallHeight ?? DEFAULT_WALL_HEIGHT), MIN_WALL_HEIGHT, Math.max(MIN_WALL_HEIGHT, available)));
  const floorThickness = r3(Number(ctx.floorThickness ?? DEFAULT_FLOOR_THICKNESS));
  return {
    id: '',
    type: 'corridor',
    areaId: (area && area.id) || '',
    path: (Array.isArray(path) ? path : []).map((p) => [
      r3(p[0]),
      r3(p[1]),
      Number.isFinite(Number(p[2])) ? r3(Number(p[2])) : z,
    ]),
    width,
    wallHeight,
    wallThickness,
    floorThickness,
    z,
  };
}
/**
 * 每段两侧墙（kind wall，带 obb）：沿参数范围由斜接点 / 内交点决定；坡道段是**竖直墙**。
 *
 * 口径（2026-12-11，用户拍板改掉「随坡倾斜」）：墙永远是竖直盒子，`pitch = 0`、墙顶水平——
 * 从本段**低端地面**一直立到**高端地面 + wallHeight**。所以坡道两侧看起来是一堵落地高墙，
 * 坡顶那端与平段墙顶正好齐平，接口没有台阶、斜切口、收口墙、端柱。
 * 代价：坡道高端那一段墙会伸到坡面以下（外面看是落到地面的高墙），这是竖直墙的必然结果。
 * `rampRise`（每米沿墙抬升）= 挂墙的门窗 / 窗台 / 窄檐把落点抬到坡面用的。
 */
function corridorSegmentSides(tool) {
  const segs = corridorSegments(tool.path || []);
  if (!segs.length) return [];
  const n = segs.length;
  const t = Number(tool.wallThickness);
  const H = Number(tool.wallHeight);
  const c = Number(tool.width) / 2 + t / 2;
  const joints = corridorCornerJoints(tool);
  const sides = [];
  for (const seg of segs) {
    if (seg.length < 1e-6) continue;
    const { e, v } = segmentAxes(seg);
    const jointStart = seg.index > 0 ? joints.get(seg.index) : null;
    const jointEnd = seg.index < n - 1 ? joints.get(seg.index + 1) : null;
    const zA = pathPointZ(tool, seg.a);
    const zB = zA + seg.dz;
    const base = Math.min(zA, zB);
    const top = Math.max(zA, zB) + H;
    const rise = seg.dz / seg.length;
    for (const sign of [1, -1]) {
      const s0 = sideEndAlong(seg, jointStart, sign, -1);
      const s1 = sideEndAlong(seg, jointEnd, sign, 1);
      const wallLength = s1 - s0;
      if (wallLength < 0.05) continue;
      const sMid = (s0 + s1) / 2;
      const center = [
        Number(seg.a[0]) + e[0] * sMid + v[0] * c * sign,
        Number(seg.a[1]) + e[1] * sMid + v[1] * c * sign,
        (base + top) / 2,
      ];
      const obb = makeObb({ center, size: [wallLength, t, top - base], yaw: seg.yaw, pitch: 0 });
      if (!obb) {
        console.warn('[corridor] 段墙 obb 非法（seg ' + seg.index + '），已跳过');
        continue;
      }
      sides.push({
        ...sideFromFrame(tool, frameFromObb(obb), {
          side: sign > 0 ? 'left' : 'right', seg: seg.index, margin: t / 2 + 0.05,
        }),
        obb,
        rampRise: rise,
        // 墙起点（along = 0）处地面高出墙底多少：上坡 0 附近为 0，下坡 / 转角斜接时会更高。
        rampFloor: zA + rise * s0 - base,
      });
    }
  }
  return sides;
}

/** 通道每段两侧墙（门宿主）。转角不再有平台边墙：side 只有 left / right + 段号。 */
export function corridorWallSides(tool) {
  return corridorSegmentSides(tool);
}

/**
 * 非 90° 转角的墙端补块：两块矩形墙各自止于**墙中心线**斜接点 M_c，外表面就短了
 * (t/2)·tan(θ/2)（实测 0.06~0.32 m 的转角缝隙）。这里不改斜接口径（cornerJointAt /
 * sideEndAlong 一个字节没动），只在每块墙的端面外沿自身段方向再探 Δ = (t/2)·tan(θ/2)，
 * 把外表面补到外表面斜接点：横向仍是墙的 [w/2, h] 带，所以不侵入通行带。
 * 90°±0.5° 由两段墙自己拼满（Δ→0 且口径不同），这两种都不补。
 */
function corridorMiterPlugs(tool, hidden = []) {
  const segs = corridorSegments(tool.path || []);
  if (segs.length < 2) return [];
  const t = Number(tool.wallThickness);
  const H = Number(tool.wallHeight);
  const c = Number(tool.width) / 2 + t / 2;
  const joints = corridorCornerJoints(tool);
  const parts = [];
  for (let k = 1; k < segs.length; k += 1) {
    const joint = joints.get(k);
    const prev = segs[k - 1];
    const next = segs[k];
    if (!joint || !prev || !next) continue;
    if (Math.abs(Math.abs(joint.theta) - 90) <= 0.5) continue;
    if (Math.abs(prev.pitch) > 0.01 || Math.abs(next.pitch) > 0.01) continue;
    // 沿各自段方向要再探多远：墙端面到外表面斜接点的距离 (t/2)·tan(θ/2)，但墙端外角点
    // 还会沿邻段方向甩出 (t/2)·sin|θ|，取两者较大者才能把整条缝隙盖住（90° 两者相等）。
    const rad = (Math.abs(joint.theta) * Math.PI) / 180;
    const delta = (t / 2) * Math.max(Math.tan(rad / 2), Math.sin(rad)) + 0.003;
    if (delta < 0.005) continue;
    const outer = -joint.sg;
    const sideName = outer > 0 ? 'left' : 'right';
    for (const spec of [{ seg: prev, key: 'in' }, { seg: next, key: 'out' }]) {
      const seg = spec.seg;
      // 补块属于哪一段的外侧墙端：那段墙隐藏了，补块也不留。
      if (hidden.includes(wallKeyOf(sideName, seg.index))) continue;
      const sEnd = spec.key === 'in'
        ? sideEndAlong(seg, joint, outer, 1)
        : sideEndAlong(seg, joint, outer, -1);
      const sMid = spec.key === 'in' ? sEnd + delta / 2 : sEnd - delta / 2;
      const { e, v } = segmentAxes(seg);
      const baseZ = pathPointZ(tool, seg.a);
      const center = [
        Number(seg.a[0]) + e[0] * sMid + v[0] * c * outer,
        Number(seg.a[1]) + e[1] * sMid + v[1] * c * outer,
        baseZ + H / 2,
      ];
      const obb = makeObb({ center, size: [delta, t, H], yaw: seg.yaw, pitch: 0 });
      if (!obb) {
        console.warn('[corridor] 转角墙端补块 obb 非法（点 ' + k + ' / ' + spec.key + '），已跳过');
        continue;
      }
      parts.push(part('wall:miter:' + k + ':' + spec.key + ':' + sideName, 'wall', obbAabb(obb), obb));
    }
  }
  return parts;
}

export function corridorFloorBands(tool) {
  const half = corridorOuterHalf(tool);
  return corridorSegments(tool.path || []).map((seg) => {
    if (seg.axis === 'x') {
      return [
        Math.min(seg.a[0], seg.b[0]), Math.max(seg.a[0], seg.b[0]),
        Math.min(seg.a[1], seg.b[1]) - half, Math.max(seg.a[1], seg.b[1]) + half,
      ];
    }
    return [
      Math.min(seg.a[0], seg.b[0]) - half, Math.max(seg.a[0], seg.b[0]) + half,
      Math.min(seg.a[1], seg.b[1]), Math.max(seg.a[1], seg.b[1]),
    ];
  });
}

/** 地面：每段一整块 OBB（顶面过两端点连线）+ 每个转角一块进入段外带补块。 */
function corridorFloorParts(tool) {
  const parts = [];
  const path = tool.path || [];
  const W = Number(tool.width) + 2 * Number(tool.wallThickness);
  const tf = Number(tool.floorThickness);
  const segs = corridorSegments(path);
  for (const seg of segs) {
    if (seg.length < 1e-9) continue;
    const { w } = segmentAxes(seg);
    const za = pathPointZ(tool, seg.a);
    const zb = pathPointZ(tool, seg.b);
    const mid = [(Number(seg.a[0]) + Number(seg.b[0])) / 2, (Number(seg.a[1]) + Number(seg.b[1])) / 2, (za + zb) / 2];
    const center = [mid[0] - (tf / 2) * w[0], mid[1] - (tf / 2) * w[1], mid[2] - (tf / 2) * w[2]];
    const obb = makeObb({ center, size: [seg.slope, W, tf], yaw: seg.yaw, pitch: seg.pitch });
    if (!obb) {
      console.warn('[corridor] 段地面 obb 非法（seg ' + seg.index + '），已跳过');
      continue;
    }
    parts.push(part('floor:seg:' + seg.index, 'floor', obbAabb(obb), obb));
  }
  const joints = corridorCornerJoints(tool);
  for (let k = 1; k < path.length - 1; k += 1) {
    const joint = joints.get(k);
    const prev = segs[k - 1];
    const next = segs[k];
    if (!joint || !prev || !next || prev.length < 1e-9) continue;
    const reach = (W / 2) * Math.tan((Math.abs(joint.theta) * (Math.PI / 180)) / 2);
    if (reach < 0.02) continue;
    const square = Math.abs(Math.abs(joint.theta) - 90) <= 0.5;
    if (square) {
      // 90°±0.5°：进入段整宽一块（TASK-034 §1.5：id 与几何逐值不变，两段墙正好拼满转角）。
      const { u, w } = segmentAxes(prev);
      const cosP = Math.max(1e-6, Math.cos(prev.pitch * (Math.PI / 180)));
      // 扣掉板厚在坡向上的投影，保证补块的**俯视**范围不超过 reach（斜板俯视会外扩 tf·|sin 坡角|）。
      const span = Math.max(0.02, (reach - tf * Math.abs(Math.sin(prev.pitch * (Math.PI / 180)))) / cosP);
      const startS = prev.length / cosP;
      const top = [
        Number(prev.a[0]) + u[0] * (startS + span / 2),
        Number(prev.a[1]) + u[1] * (startS + span / 2),
        pathPointZ(tool, prev.a) + u[2] * (startS + span / 2) + CORNER_LIFT,
      ];
      const center = [top[0] - (tf / 2) * w[0], top[1] - (tf / 2) * w[1], top[2] - (tf / 2) * w[2]];
      const obb = makeObb({ center, size: [span, W, tf], yaw: prev.yaw, pitch: prev.pitch });
      if (!obb) {
        console.warn('[corridor] 转角补块 obb 非法（点 ' + k + '），已跳过');
        continue;
      }
      parts.push(part('floor:corner:' + k, 'floor', obbAabb(obb), obb));
      continue;
    }
    // TASK-034 §6.2：非 90° 转角把外侧「菱形」拆成两块**外侧半宽**（0 → W/2，外沿到中心线）的矩形：
    //   :in  — 沿进入段方向、从拐点再往前 reach（补 P-A-M 这半块）；
    //   :out — 沿离开段方向、从拐点往回 reach（补 P-M-B 这半块）。
    // 两块的外侧方向与 cornerJointAt 的 sg 判定一致（外侧 = −sg），左右拐由此天然镜像对称；
    // 两块的角点都落在「中心线 / 外边沿线 / 外斜接点 M」上，不再有整宽矩形甩到走廊外面。
    const outer = -joint.sg;
    const half = W / 2;
    const specs = [
      { seg: prev, key: 'in', back: false },
      { seg: next, key: 'out', back: true },
    ];
    for (const spec of specs) {
      const seg = spec.seg;
      if (seg.length < 1e-9) continue;
      const { u, v, w } = segmentAxes(seg);
      const pitch = seg.pitch * (Math.PI / 180);
      const cosP = Math.max(1e-6, Math.cos(pitch));
      // 同 90° 口径：扣掉板厚在坡向的投影，保证补块的**俯视**沿段范围正好 = reach。
      const span = Math.max(0.02, (reach - tf * Math.abs(Math.sin(pitch))) / cosP);
      // 沿坡中心：:in 从拐点（s = L/cosP）再往前 span；:out 从拐点（s = 0）往回 span。
      const sMid = spec.back ? -span / 2 : seg.length / cosP + span / 2;
      const lat = outer * (half / 2);
      const top = [
        Number(seg.a[0]) + u[0] * sMid + v[0] * lat,
        Number(seg.a[1]) + u[1] * sMid + v[1] * lat,
        pathPointZ(tool, seg.a) + u[2] * sMid + CORNER_LIFT,
      ];
      const center = [top[0] - (tf / 2) * w[0], top[1] - (tf / 2) * w[1], top[2] - (tf / 2) * w[2]];
      const obb = makeObb({ center, size: [span, half, tf], yaw: seg.yaw, pitch: seg.pitch });
      if (!obb) {
        console.warn('[corridor] 转角补块 obb 非法（点 ' + k + ' / ' + spec.key + '），已跳过');
        continue;
      }
      parts.push(part('floor:corner:' + k + ':' + spec.key, 'floor', obbAabb(obb), obb));
    }
  }
  return parts;
}

// ---------------------------------------------------------------------------
// 桥 / 断桥（§9.3.3 / D6）：每段一块 OBB 桥面（复用通道地面口径，W = width + 2 × wallThickness）
// + 可选两侧矮墙 / railing 薄条；断桥几何与桥完全相同，只在末端不接东西、不报错。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 拱形桥面（2026-12 用户拍板）：拱只在 3D 侧起作用。
// 桥面沿水平方向按圆弧起拱，每段切成若干块短桥面（块仍是 OBB，kind / 构建包 / UE 全不变）；
// tool.path 一个字不动，所以 2D 平面图里桥还是原来那条直带 —— 二维只描外轮廓，
// 块与块之间的接缝由 shared/deck-seam.js 算出来不画。
// ---------------------------------------------------------------------------

/** 圆弧起拱量：弦长 span、拱高 rise 的圆，距起点 x 处的抬升（x = 0 / span 为 0，中点 = rise）。 */
export function archOffsetAt(x, span, rise) {
  const L = Math.max(0, Number(span) || 0);
  const h = Math.max(0, Number(rise) || 0);
  const at = clamp(Number(x) || 0, 0, L);
  if (!(L > 1e-6) || !(h > 1e-6)) return 0;
  const radius = (L * L) / (8 * h) + h / 2;
  return Math.sqrt(Math.max(0, radius * radius - (at - L / 2) ** 2)) - (radius - h);
}

/**
 * 拱形桥面的采样路径：原折线点一个不少（平面形状不变），每段按 ARCH_SEGMENT_STEP 均分，
 * z = 该点原坡度上的高度 + 圆弧起拱量。拱高 0 / 点不够 / 长度 0 时原样返回。
 */
export function spanArchPath(path, rise) {
  const list = (Array.isArray(path) ? path : [])
    .filter((p) => Array.isArray(p) && p.length >= 2)
    .map((p) => [Number(p[0]), Number(p[1]), Number.isFinite(Number(p[2])) ? Number(p[2]) : 0]);
  const h = Math.max(0, Number(rise) || 0);
  if (list.length < 2 || !(h > 1e-6)) return path;
  const total = polylineLength(list);
  if (!(total > 1e-6)) return path;
  const counts = [];
  for (let i = 1; i < list.length; i += 1) {
    const len = Math.hypot(list[i][0] - list[i - 1][0], list[i][1] - list[i - 1][1]);
    counts.push(Math.max(1, Math.ceil(len / ARCH_SEGMENT_STEP - 1e-9)));
  }
  // 总块数封顶：每次从最长的一段减一块，减到不超上限（各段至少留 1 块）。
  let sum = counts.reduce((acc, n) => acc + n, 0);
  while (sum > MAX_ARCH_SEGMENTS) {
    let pick = -1;
    for (let i = 0; i < counts.length; i += 1) {
      if (counts[i] > 1 && (pick < 0 || counts[i] > counts[pick])) pick = i;
    }
    if (pick < 0) break;
    counts[pick] -= 1;
    sum -= 1;
  }
  const out = [[r3(list[0][0]), r3(list[0][1]), r3(list[0][2])]];
  let run = 0;
  for (let i = 1; i < list.length; i += 1) {
    const a = list[i - 1];
    const b = list[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = counts[i - 1];
    for (let j = 1; j <= n; j += 1) {
      const t = j / n;
      const x = run + len * t;
      out.push([
        r3(a[0] + (b[0] - a[0]) * t),
        r3(a[1] + (b[1] - a[1]) * t),
        r3(a[2] + (b[2] - a[2]) * t + archOffsetAt(x, total, h)),
      ]);
    }
    run += len;
  }
  return out;
}

/** 桥面几何用的路径：有拱就换成采样路径，否则用原路径。 */
function spanDeckPath(tool) {
  const arch = Math.max(0, Number(tool && tool.archHeight) || 0);
  if (!(arch > 1e-6)) return (tool && tool.path) || [];
  return spanArchPath((tool && tool.path) || [], arch);
}

/** 拱高为 rise 时桥面最陡一段的坡度（度，取绝对值最大）；挡「拱太高玩家走不上去」。 */
export function spanArchMaxSlope(path, rise) {
  let max = 0;
  for (const seg of corridorSegments(spanArchPath(path, rise) || [])) {
    max = Math.max(max, Math.abs(seg.pitch));
  }
  return max;
}

/** 桥面：每段一块 OBB + 转角补块；kind 统一成 bridge（断桥复用同一 kind）。 */
function spanFloorParts(tool) {
  const deck = {
    ...tool,
    path: spanDeckPath(tool),
    width: Number(tool.width) || DEFAULT_BRIDGE_WIDTH,
    wallThickness: Math.max(0, Number(tool.wallThickness) || 0),
    floorThickness: Math.max(0.05, Number(tool.floorThickness) || DEFAULT_FLOOR_THICKNESS),
  };
  return corridorFloorParts(deck).map((item) => ({ ...item, kind: 'bridge' }));
}

/** 桥两侧矮墙（wallThickness > 0 才有）：复用通道段墙的斜接口径，高度固定 BRIDGE_SIDE_WALL_HEIGHT。
 *  kind 保持 wall（矮墙不是可走面，别进可走连通图）。 */
function spanSideWallParts(tool) {
  if (!(Number(tool.wallThickness) > 0)) return [];
  const parts = [];
  for (const side of corridorWallSides({ ...tool, path: spanDeckPath(tool), wallHeight: BRIDGE_SIDE_WALL_HEIGHT })) {
    parts.push(...wallParts(side, [], `wall:${side.side}:${side.seg}`));
  }
  return parts;
}

/** 桥两侧栏杆（railing 默认 true）：贴桥面外沿、高 1.0 m 的薄条；有侧矮墙时不再叠栏杆。 */
function spanRailingParts(tool) {
  if (tool.railing === false) return [];
  if (Number(tool.wallThickness) > 1e-6) return [];
  const width = Number(tool.width) || DEFAULT_BRIDGE_WIDTH;
  const parts = [];
  for (const seg of corridorSegments(spanDeckPath(tool))) {
    if (seg.length < 1e-9) continue;
    const { v, w } = segmentAxes(seg);
    const za = pathPointZ(tool, seg.a);
    const zb = pathPointZ(tool, seg.b);
    const mid = [
      (Number(seg.a[0]) + Number(seg.b[0])) / 2,
      (Number(seg.a[1]) + Number(seg.b[1])) / 2,
      (za + zb) / 2,
    ];
    for (const sign of [1, -1]) {
      const lat = sign * (width / 2 + RAILING_THICKNESS / 2);
      const up = RAILING_HEIGHT / 2;
      const center = [
        mid[0] + v[0] * lat + w[0] * up,
        mid[1] + v[1] * lat + w[1] * up,
        mid[2] + v[2] * lat + w[2] * up,
      ];
      const obb = makeObb({
        center, size: [seg.slope, RAILING_THICKNESS, RAILING_HEIGHT], yaw: seg.yaw, pitch: seg.pitch,
      });
      if (!obb) continue;
      parts.push(part(`railing:${seg.index}:${sign > 0 ? 'left' : 'right'}`, 'railing', obbAabb(obb), obb));
    }
  }
  return parts;
}

/** 桥 / 断桥的全部构件（顺序：桥面 → 侧矮墙 → 栏杆）。 */
function spanParts(tool) {
  return [...spanFloorParts(tool), ...spanSideWallParts(tool), ...spanRailingParts(tool)];
}

/**
 * 二维用：桥 / 断桥在平面里的画法。拱只改 z、不改平面形状 → 一律按「没有拱的同一条桥」分解，
 * 所以有拱的桥在二维里和直桥画出来一模一样（不会多出一排横向接缝）。
 * @returns {Array<{kind: string, poly: Array<Array<number>>}>}
 */
export function spanPlanParts(tool) {
  if (!tool) return [];
  const flat = { ...tool, archHeight: 0 };
  return spanParts(flat)
    .map((item) => (item && item.obb
      ? { kind: item.kind, poly: obbPlanPolygon(item.obb) }
      : null))
    .filter((entry) => entry && Array.isArray(entry.poly) && entry.poly.length >= 3);
}

function corridorWallParts(doc, tool) {
  const parts = [];
  const bands = corridorCutBands(doc, tool.id);
  const hidden = hiddenWallsOf(tool);
  const railed = railingWallsOf(tool);
  for (const side of corridorWallSides(tool)) {
    const key = wallKeyOf(side.side, side.seg);
    // 隐藏的侧墙不物化（挂在它上面的门窗 / 窄檐由各自的构建函数一起跳过）。
    if (hidden.includes(key)) continue;
    // 换成栏杆的侧墙：沿墙中线出一条栏杆（坡道段跟着地面坡度）。
    if (railed.includes(key)) {
      parts.push(...railingPartsForSide(side, 'wall:' + side.side + ':' + side.seg));
      continue;
    }
    // req2 §9.3.4：本 side 上的门窗开口（不是门工具）传给 corridorOpenings 让位
    // 2026-12-12：通道侧墙也吃「别处门洞穿透」，别的房间 / 通道的门正对着它时照样开洞。
    const openings = [...sideOpenings(doc, side, bands), ...doorPunchOpenings(doc, side)];
    parts.push(...wallParts(side, openings, 'wall:' + side.side + ':' + side.seg));
  }
  // 被替换成栏杆的墙段也不留实体转角补块（补块是墙，不是栏杆）。
  parts.push(...corridorMiterPlugs(tool, [...hidden, ...railed]));
  return parts;
}

// ---------------------------------------------------------------------------
// 自定义房间：任意角度闭合多边形 → 地面（正交用网格 / 斜边用切片，互不重叠）+ 沿轮廓内侧的墙 + 直角角柱
//
// 口径：墙在轮廓内侧，中心线 = 每条边向内偏移 wallThickness / 2；相邻偏移线求交得
// 拐角 joint，墙段止于 t × t 角柱边界（不重叠）；地面按全部顶点的 x / y 划网格，
// 格心在多边形内的格子纵向合并成长条。每段墙都是门宿主（side: 'in' + seg = 边序号）。
// ---------------------------------------------------------------------------

function polygonSignedArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function pointInPolygon(point, polygon) {
  const [px, py] = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a[1] > py) !== (b[1] > py)) {
      const x = a[0] + ((py - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      if (px < x) inside = !inside;
    }
  }
  return inside;
}

/**
 * 两条线段是否相交（端点接触也算，相邻边的共享端点由调用方排除）。
 * 任意角度多边形照样判（之前的包围盒相交只对正交边成立）。
 */
function segmentHitsSegment(p, q, r, s) {
  const cross = (ax, ay, bx, by) => ax * by - ay * bx;
  const d1 = cross(q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1]);
  const d2 = cross(q[0] - p[0], q[1] - p[1], s[0] - p[0], s[1] - p[1]);
  const d3 = cross(s[0] - r[0], s[1] - r[1], p[0] - r[0], p[1] - r[1]);
  const d4 = cross(s[0] - r[0], s[1] - r[1], q[0] - r[0], q[1] - r[1]);
  const eps = 1e-9;
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps))
    && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
  const onSeg = (a, b, c) => Math.abs(cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1])) <= 1e-9
    && c[0] >= Math.min(a[0], b[0]) - 1e-9 && c[0] <= Math.max(a[0], b[0]) + 1e-9
    && c[1] >= Math.min(a[1], b[1]) - 1e-9 && c[1] <= Math.max(a[1], b[1]) + 1e-9;
  return onSeg(p, q, r) || onSeg(p, q, s) || onSeg(r, s, p) || onSeg(r, s, q);
}

function polygonSelfIntersects(points) {
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + 1; j < n; j += 1) {
      if ((i + 1) % n === j || (j + 1) % n === i) continue;
      const c = points[j];
      const d = points[(j + 1) % n];
      if (segmentHitsSegment(a, b, c, d)) return true;
    }
  }
  return false;
}

function dropRepeatPoints(points) {
  const out = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev[0] - p[0]) < 1e-4 && Math.abs(prev[1] - p[1]) < 1e-4) continue;
    out.push([p[0], p[1]]);
  }
  while (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4) out.pop();
    else break;
  }
  return out;
}

/** 去掉共线中间点（任意方向；闭合多边形首尾相接处也算）。 */
function dropCollinearPoints(points) {
  let list = points.map((p) => [p[0], p[1]]);
  let changed = true;
  while (changed && list.length > 3) {
    changed = false;
    const n = list.length;
    for (let i = 0; i < n; i += 1) {
      const a = list[(i - 1 + n) % n];
      const b = list[i];
      const c = list[(i + 1) % n];
      const ax = b[0] - a[0];
      const ay = b[1] - a[1];
      const bx = c[0] - b[0];
      const by = c[1] - b[1];
      const l1 = Math.hypot(ax, ay);
      const l2 = Math.hypot(bx, by);
      const cross = ax * by - ay * bx;
      const dot = ax * bx + ay * by;
      // 共线且同向（b 落在 a→c 中间）才去掉：斜边上的中间点也算共线，斜角的拐点不能动。
      const scale = l1 * l2;
      if (scale > 1e-12 && Math.abs(cross) / scale < 1e-6 && dot > 0) {
        list.splice(i, 1);
        changed = true;
        break;
      }
    }
    list = dropRepeatPoints(list);
  }
  return list;
}

/** 一条边的平面向量与长度。 */
function polyEdge(points, i) {
  const a = points[i];
  const b = points[(i + 1) % points.length];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return { a, b, dx, dy, len: Math.hypot(dx, dy) };
}

/** 这条边是不是横平竖直（轴对齐）。 */
function isAxisEdge(points, i) {
  const { dx, dy } = polyEdge(points, i);
  return Math.abs(dx) < 1e-6 || Math.abs(dy) < 1e-6;
}

/**
 * 顶点 i 的角是不是「两段都横平竖直、而且互相垂直」的直角。
 * 只有这种角沿用老做法（墙缩 t/2 + 方块角柱）；斜角改成墙顶到交点，不进角柱。
 */
function isRightAxisCorner(points, i) {
  const n = points.length;
  const prev = (i - 1 + n) % n;
  if (!isAxisEdge(points, prev) || !isAxisEdge(points, i)) return false;
  const e1 = polyEdge(points, prev);
  const e2 = polyEdge(points, i);
  return Math.abs(e1.dx * e2.dx + e1.dy * e2.dy) < 1e-6;
}

/**
 * 每条边向内偏移 wallThickness / 2 后的墙中心线（p + s·d，d 为单位向量）。
 * 内侧 = 左法线：调用前把轮廓统一成逆时针（normalizePolyRoomPath 负责）。
 */
function polyRoomOffsetLines(points, thickness) {
  const half = thickness / 2;
  return points.map((a, i) => {
    const { dx, dy, len } = polyEdge(points, i);
    const ux = len > 1e-9 ? dx / len : 1;
    const uy = len > 1e-9 ? dy / len : 0;
    return { p: [a[0] - uy * half, a[1] + ux * half], d: [ux, uy] };
  });
}

/** 顶点 joint = 相邻两条偏移线的交点；平行时退回「顶点沿本边法线的偏移点」。 */
function polyRoomJoints(points, thickness) {
  const lines = polyRoomOffsetLines(points, thickness);
  const n = points.length;
  const joints = [];
  for (let i = 0; i < n; i += 1) {
    const prev = lines[(i - 1 + n) % n];
    const cur = lines[i];
    const hit = lineIntersection(prev.p, prev.d, cur.p, cur.d);
    joints.push(hit || [cur.p[0], cur.p[1]]);
  }
  return joints;
}

/** 从 a 沿 a→b 方向挪 d 米。 */
function slideToward(a, b, d) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(len > 1e-9)) return [a[0], a[1]];
  return [a[0] + ((b[0] - a[0]) / len) * d, a[1] + ((b[1] - a[1]) / len) * d];
}

/**
 * 自定义平台轮廓规范化：去重复 / 共线点、收进区域、拒绝自交 / 面积 0；
 * 没有墙，所以不需要内缩、最短边按墙厚算这些房间口径。
 * opts.keepCollinear（3b-3b）：只给山体 setMountainPath 传 —— 山体「边中点加点」插的就是正好共线的中点，
 * 保留它；墙 / 自定义房间 / 自定义平台不传，仍按默认口径丢共线中间点。
 * @returns {{ok:true, polygon:number[][]}|{ok:false, reason:string}}
 */
export function normalizePolygonPath(rawPoints, area, label = '自定义平台', opts = {}) {
  const list = (Array.isArray(rawPoints) ? rawPoints : [])
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [roundTo(Number(p[0])), roundTo(Number(p[1]))]);
  if (list.length < 3) return fail(`${label}至少要 3 个点（三角形最少）`);
  const [ax0, ax1, ay0, ay1] = area && Array.isArray(area.aabb) ? area.aabb : [-Infinity, Infinity, -Infinity, Infinity];
  let points = list.map((p) => [
    r3(clamp(p[0], ax0 + 0.02, ax1 - 0.02)),
    r3(clamp(p[1], ay0 + 0.02, ay1 - 0.02)),
  ]);
  points = dropRepeatPoints(points);
  // 默认丢共线中间点；只有山体（keepCollinear）保留共线中点（边中点加点不丢点）。
  if (!(opts && opts.keepCollinear === true)) points = dropCollinearPoints(points);
  points = dropRepeatPoints(points);
  if (points.length < 3) return fail(`${label}至少要 3 条边（点太少或都连成一条线了）`);
  if (polygonSelfIntersects(points)) return fail(`${label}的轮廓不能自交`);
  if (Math.abs(polygonSignedArea(points)) < 0.25) return fail(`${label}的面积太小（至少 0.25 m²）`);
  if (polygonSignedArea(points) < 0) points = points.slice().reverse();
  return { ok: true, polygon: points };
}

/** 自定义房间轮廓规范化：任意角度（斜边也行），去重复 / 共线点、自交、最短边、内缩不塌陷、收进区域。
 * 闭合边由「最后一点连回起点」自动补上，不做任何拉正 —— 点几个角就是几个角。
 * 统一成逆时针，后面算内侧墙中心线才能一律用左法线。
 * @returns {{ok:true, polygon:number[][]}|{ok:false, reason:string}}
 */
/**
 * 山体底面标高（3b 重做）：区域所罩地面最低点。
 * 在多边形顶点 + 每条边中点 + 形心逐点查工作台现有地面标高能力
 * （decorGround：落点下面最高的能站承托面；查不到退回 noAreaPlacementZ：同层最低地面 / 层底 / 0），
 * 取最小值；全部查不到 → 0。
 */
export function mountainBaseZ(doc, polygon) {
  const pts = (Array.isArray(polygon) ? polygon : [])
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [Number(p[0]), Number(p[1])]);
  if (pts.length < 3) return 0;
  const samples = [];
  const n = pts.length;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    samples.push([a[0], a[1]]);
    samples.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  const center = mountainApex(pts);
  const cx = Number(center[0]);
  const cy = Number(center[1]);
  samples.push([cx, cy]);
  const model = buildModel(doc || {});
  const shapes = Array.isArray(model.shapes) ? model.shapes : [];
  const levels = Array.isArray(model.levels) ? model.levels : [];
  const areas = Array.isArray(model.areas) ? model.areas : [];
  const area = areas.find((item) => item && Array.isArray(item.aabb)
    && cx >= item.aabb[0] && cx <= item.aabb[1]
    && cy >= item.aabb[2] && cy <= item.aabb[3]) || null;
  const levelIndex = area && Number.isInteger(area.levelIndex) && area.levelIndex >= 0 ? area.levelIndex : 0;
  let low = null;
  for (const point of samples) {
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
    const ground = decorGround({ shapes, levelIndex, x: point[0], y: point[1] });
    let z = ground && ground.ok ? Number(ground.z) : NaN;
    if (!Number.isFinite(z)) {
      z = Number(noAreaPlacementZ({
        levels, shapes, levelIndex,
        rect: { x0: point[0], x1: point[0], y0: point[1], y1: point[1] },
      }));
    }
    if (!Number.isFinite(z)) continue;
    if (low == null || z < low) low = z;
  }
  return low == null ? 0 : r3(low);
}

function pointInPolygonPlan(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    if ((yi > y) !== (yj > y)) {
      const xc = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (x < xc) inside = !inside;
    }
  }
  return inside;
}

/** 山体尖顶 / 面积中心：多边形面积质心（退化时取顶点平均）。 */
export function mountainApex(polygon) {
  const pts = (Array.isArray(polygon) ? polygon : [])
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [Number(p[0]), Number(p[1])]);
  if (!pts.length) return [0, 0];
  let twice = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const f = a[0] * b[1] - b[0] * a[1];
    twice += f;
    cx += (a[0] + b[0]) * f;
    cy += (a[1] + b[1]) * f;
  }
  if (Math.abs(twice) > 1e-9) return [cx / (3 * twice), cy / (3 * twice)];
  const sx = pts.reduce((sum, p) => sum + p[0], 0);
  const sy = pts.reduce((sum, p) => sum + p[1], 0);
  return [sx / pts.length, sy / pts.length];
}

export function normalizePolyRoomPath(rawPoints, area, wallThickness) {
  const t = clamp(Number(wallThickness) || DEFAULT_WALL_THICKNESS, 0.15, 0.6);
  const list = (Array.isArray(rawPoints) ? rawPoints : [])
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [roundTo(Number(p[0])), roundTo(Number(p[1]))]);
  if (list.length < 3) return fail('自定义房间至少要 3 个点（三角形最少）');
  const [ax0, ax1, ay0, ay1] = area && Array.isArray(area.aabb) ? area.aabb : [-Infinity, Infinity, -Infinity, Infinity];
  const inset = t + 0.02;
  let points = list.map((p) => [
    r3(clamp(p[0], ax0 + inset, ax1 - inset)),
    r3(clamp(p[1], ay0 + inset, ay1 - inset)),
  ]);
  points = dropRepeatPoints(points);
  points = dropCollinearPoints(points);
  points = dropRepeatPoints(points);
  if (points.length < 3) return fail('自定义房间至少要 3 条边（点太少或都连成一条线了）');
  if (polygonSelfIntersects(points)) return fail('自定义房间的轮廓不能自交');
  const minEdge = t * 2 + 0.2;
  for (let i = 0; i < points.length; i += 1) {
    const { len } = polyEdge(points, i);
    if (len < minEdge - 1e-4) {
      return fail(`某条边太短（${r3(len)} m）：至少要 ${r3(minEdge)} m`);
    }
  }
  if (Math.abs(polygonSignedArea(points)) < 1e-6) return fail('自定义房间的轮廓是空的（面积 0）');
  // 统一逆时针：内侧 = 左法线，墙中心线 / 角柱 / 切墙都按这个方向推。
  if (polygonSignedArea(points) < 0) points = points.slice().reverse();
  const joints = polyRoomJoints(points, t);
  let narrowest = Infinity;
  for (let i = 0; i < joints.length; i += 1) {
    const a = joints[i];
    const b = joints[(i + 1) % joints.length];
    const len = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (len < narrowest) narrowest = len;
  }
  if (!Number.isFinite(narrowest) || narrowest < 0.02 || Math.abs(polygonSignedArea(joints)) < 1e-6) {
    return fail(`房间太窄：墙厚 ${r3(t)} m 放不下（最窄处只有 ${r3(Math.max(0, narrowest))} m）`);
  }
  return { ok: true, polygon: points };
}

/**
 * 每段墙一条宿主边：side 固定 'in'，seg = 边序号。
 * 直角（两段都横平竖直）：墙缩 t/2 让位给方块角柱，与改造前逐值一致；
 * 斜角：墙一直顶到相邻偏移线的交点，靠两段墙自然相交填角（不进角柱，也就不重叠）。
 */
export function polyRoomSides(tool) {
  const polygon = tool && Array.isArray(tool.polygon) ? tool.polygon : [];
  if (polygon.length < 3) return [];
  const t = Number(tool.wallThickness) || DEFAULT_WALL_THICKNESS;
  const z = Number(tool.z) || 0;
  const h = Number(tool.wallHeight) || DEFAULT_WALL_HEIGHT;
  const joints = polyRoomJoints(polygon, t);
  const n = polygon.length;
  const sides = [];
  for (let i = 0; i < n; i += 1) {
    const startJoint = joints[i];
    const endJoint = joints[(i + 1) % n];
    if (!startJoint || !endJoint) continue;
    let start = startJoint;
    let end = endJoint;
    if (isRightAxisCorner(polygon, i)) start = slideToward(start, end, t / 2);
    if (isRightAxisCorner(polygon, (i + 1) % n)) end = slideToward(end, start, t / 2);
    const len = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (len < 0.02) continue;
    let ux = (end[0] - start[0]) / len;
    let uy = (end[1] - start[1]) / len;
    // 轴对齐的墙把浮点噪声抹平（frameIsAxisAligned 才认得），并统一朝 +x / +y，
    // 门的 t 与改造前同向、老数据一字不动。
    if (Math.abs(ux) < 1e-9) ux = 0;
    if (Math.abs(uy) < 1e-9) uy = 0;
    if ((ux === 0 && uy < 0) || (uy === 0 && ux < 0)) {
      const swap = start;
      start = end;
      end = swap;
      ux = -ux;
      uy = -uy;
    }
    const frame = {
      origin: [r3(start[0]), r3(start[1]), r3(z)],
      u: [ux, uy, 0],
      v: [-uy, ux, 0],
      w: [0, 0, 1],
      length: r3(len),
      thickness: r3(t),
      height: r3(h),
    };
    sides.push(sideFromFrame(tool, frame, {
      side: 'in',
      seg: i,
      margin: t / 2 + 0.05,
    }));
  }
  return sides;
}

/** 地面：顶点 x / y 划网格，格心在轮廓内的格子纵向合并；矩形互不重叠、不漏格。 */
function polygonGridRects(polygon) {
  const xs = [...new Set(polygon.map((p) => p[0]))].sort((a, b) => a - b);
  const ys = [...new Set(polygon.map((p) => p[1]))].sort((a, b) => a - b);
  if (xs.length < 2 || ys.length < 2) return [];
  const rows = ys.length - 1;
  const cols = xs.length - 1;
  const out = [];
  let open = new Map();
  for (let j = 0; j < rows; j += 1) {
    const runs = [];
    let start = -1;
    for (let i = 0; i < cols; i += 1) {
      const on = pointInPolygon([(xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2], polygon);
      if (on && start < 0) start = i;
      if ((!on || i === cols - 1) && start >= 0) {
        runs.push([start, on ? i + 1 : i]);
        start = -1;
      }
    }
    const nextOpen = new Map();
    for (const [a, b] of runs) {
      const key = `${a}|${b}`;
      const prev = open.get(key);
      if (prev) {
        prev[3] = ys[j + 1];
        nextOpen.set(key, prev);
      } else {
        const rect = [xs[a], xs[b], ys[j], ys[j + 1]];
        out.push(rect);
        nextOpen.set(key, rect);
      }
    }
    open = nextOpen;
  }
  return out;
}

/** 轮廓是不是全都横平竖直（是 → 地面用精确网格分解，跟改造前逐值一致）。 */
function polygonIsOrthogonal(points) {
  for (let i = 0; i < points.length; i += 1) {
    if (!isAxisEdge(points, i)) return false;
  }
  return true;
}

/**
 * 任意角度轮廓的地面：按 x 切片，每片取中线处的 y 区间，出一块轴对齐地面盒。
 * 切片边界先取顶点 x（不会横跨斜边拐点），跨度太长的再等分，宽度落在 0.25–0.75 m，
 * 斜边的误差就是这点台阶 —— 白盒够用；正交轮廓不走这里。
 */
function polygonSliceRects(polygon) {
  const xs = [...new Set(polygon.map((p) => p[0]))].sort((a, b) => a - b);
  if (xs.length < 2) return [];
  const width = xs[xs.length - 1] - xs[0];
  if (!(width > 1e-6)) return [];
  const target = clamp(width / 24, 0.25, 0.75);
  const cuts = [xs[0]];
  for (let i = 1; i < xs.length; i += 1) {
    const span = xs[i] - xs[i - 1];
    const k = Math.max(1, Math.ceil(span / target - 1e-9));
    for (let j = 1; j <= k; j += 1) cuts.push(r3(xs[i - 1] + (span * j) / k));
  }
  const rects = [];
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    const x0 = cuts[i];
    const x1 = cuts[i + 1];
    if (x1 - x0 < 1e-4) continue;
    const mid = (x0 + x1) / 2;
    const ys = [];
    for (let e = 0; e < polygon.length; e += 1) {
      const a = polygon[e];
      const b = polygon[(e + 1) % polygon.length];
      if ((a[0] <= mid) === (b[0] <= mid)) continue;
      const k = (mid - a[0]) / (b[0] - a[0]);
      ys.push(a[1] + (b[1] - a[1]) * k);
    }
    ys.sort((p, q) => p - q);
    for (let j = 0; j + 1 < ys.length; j += 2) {
      const y0 = ys[j];
      const y1 = ys[j + 1];
      if (y1 - y0 < 1e-4) continue;
      rects.push([x0, x1, y0, y1]);
    }
  }
  return rects;
}

/** 这个工具上有效的局部调整（用户确认字段：rect / edge / angle / offset）。 */
export function localAdjustmentsOf(tool) {
  const list = Array.isArray(tool && tool.localAdjustments) ? tool.localAdjustments : [];
  return list.filter((a) => a && normalizeRect(a.rect) && ['w', 'e', 's', 'n'].includes(a.edge));
}

function meshPartFromFloor(key, mesh, plan) {
  if (!mesh || !Array.isArray(mesh.t) || !mesh.t.length) return null;
  const box = meshAabb(mesh);
  // 连接面可能是竖直的零厚面，aabb 仍要能被校验器当成合法盒（> 0 宽高）。
  for (const i of [0, 2, 4]) {
    if (box[i + 1] - box[i] < 1e-4) { box[i] = r3(box[i] - 0.0005); box[i + 1] = r3(box[i + 1] + 0.0005); }
  }
  const extra = { mesh };
  if (Array.isArray(plan) && plan.length >= 3) extra.plan = plan.map((p) => [r6(p[0]), r6(p[1])]);
  return part(key, 'floor', box, null, extra);
}

function floorMeshOfPolygon(points, z, thickness) {
  return prismMesh(points.map((p) => [Number(p[0]), Number(p[1]), z]), thickness);
}

/**
 * 2026-12-26 用户拍板：自定义房间 / 平台的地面 = 与轮廓完全贴合的一整块；
 * 有局部调整时，矩形选区（被轮廓裁过）原地板被整块搬走，边界逐点拉回原位置。
 * 所有返回面片都是 kind=floor + mesh（顶点 / 三角面），2D 另带 plan 外轮廓。
 */
export function localAdjustedFloorParts(tool) {
  const poly = floorBasePolygon(tool);
  if (!poly || poly.length < 3) return [];
  const z = Number(tool.z) || 0;
  const ft = Number(tool.floorThickness) || DEFAULT_FLOOR_THICKNESS;
  const adjustments = localAdjustmentsOf(tool);
  const untouched = adjustments.every((a) => Math.abs(Number(a.angle) || 0) < 1e-9
    && Array.isArray(a.offset) && a.offset.every((v) => Math.abs(Number(v) || 0) < 1e-9));
  if (!adjustments.length || untouched) {
    const mesh = floorMeshOfPolygon(poly, z, ft);
    const one = meshPartFromFloor('floor', mesh, poly);
    return one ? [one] : [];
  }

  let pool = triangulatePoly2(poly).map((tri) => tri.map((p) => [r6(p[0]), r6(p[1])]));
  const insideBy = adjustments.map(() => []);
  for (let ai = 0; ai < adjustments.length; ai += 1) {
    const next = [];
    for (const piece of pool) {
      const split = clipPolyToRect(piece, adjustments[ai].rect);
      if (split.inside.length) insideBy[ai].push(split.inside);
      next.push(...split.outside);
    }
    pool = next;
  }

  const parts = [];
  let baseIndex = 0;
  for (const piece of pool) {
    const mesh = floorMeshOfPolygon(piece, z, ft);
    const item = meshPartFromFloor(`floor:base:${baseIndex}`, mesh, piece);
    baseIndex += 1;
    if (item) parts.push(item);
  }

  for (let ai = 0; ai < adjustments.length; ai += 1) {
    const adj = adjustments[ai];
    const inside = insideBy[ai];
    if (!inside.length) continue;
    for (let pi = 0; pi < inside.length; pi += 1) {
      const moved = inside[pi].map((p) => applyAdjustmentPoint([p[0], p[1], z], adj, z));
      const mesh = prismMesh(moved, ft);
      const plan = convexHull(moved.map((p) => [p[0], p[1]]));
      const item = meshPartFromFloor(`floor:up:${String(adj.id || ai)}:${pi}`, mesh, plan);
      if (item) parts.push(item);
    }
    const edges = collectBoundaryEdges(inside);
    for (let ei = 0; ei < edges.length; ei += 1) {
      const edge = edges[ei];
      const a = [edge.a[0], edge.a[1], z];
      const b = [edge.b[0], edge.b[1], z];
      const a2 = applyAdjustmentPoint(a, adj, z);
      const b2 = applyAdjustmentPoint(b, adj, z);
      const tris = connectorTriangles(a, b, a2, b2);
      if (!tris.length) continue;
      const mesh = meshFromTrianglePoints(tris);
      if (!mesh.t.length) continue;
      const plan = convexHull([a, b, a2, b2].map((p) => [p[0], p[1]]));
      const item = meshPartFromFloor(`floor:link:${String(adj.id || ai)}:${ei}`, mesh, plan.length >= 3 ? plan : null);
      if (item) parts.push(item);
    }
  }
  return parts;
}

/** 兼容旧调用：自定义房间 / 自定义平台的地面就是 localAdjustedFloorParts。 */
export function polyRoomFloorParts(tool) {
  return localAdjustedFloorParts(tool);
}

function polygonAreaAbs2(poly) {
  return Math.abs(polygonSignedArea2(poly));
}

function localAdjustRectArea(tool, rect) {
  let area = 0;
  for (const tri of triangulatePoly2(floorBasePolygon(tool))) {
    const cut = clipPolyToRect(tri, rect).inside;
    if (cut.length >= 3) area += polygonAreaAbs2(cut);
  }
  return area;
}

function localAdjustmentNextId(tool) {
  const used = new Set(localAdjustmentsOf(tool).map((a) => String(a.id || '')));
  let n = 1;
  while (used.has(`L${n}`)) n += 1;
  return `L${n}`;
}

function localAdjustmentBounds(tool, adjustId) {
  const parts = localAdjustedFloorParts(tool)
    .filter((item) => String(item.key || '').includes(`:${adjustId}:`) && String(item.key || '').startsWith('floor:'));
  let box = null;
  for (const item of parts) box = box ? unionAabb([box, item.aabb]) : item.aabb.slice();
  return box;
}

function localAdjustmentSelfFolded(tool, adj) {
  if (Math.abs(Number(adj.angle) || 0) >= 89.999) return true;
  // 同一块的连接面互相穿：用有向面积翻向来兜底（超过 90° 已经先拦住了）。
  const parts = localAdjustedFloorParts(tool).filter((item) => String(item.key || '')
    .startsWith(`floor:up:${String(adj.id)}:`));
  for (const item of parts) {
    if (!item.plan || polygonSignedArea2(item.plan) <= 1e-9) return true;
  }
  return false;
}

function localAdjustmentOverlapsAnother(tool, adjustId) {
  const mine = localAdjustmentBounds(tool, adjustId);
  if (!mine) return false;
  for (const other of localAdjustmentsOf(tool)) {
    if (String(other.id) === String(adjustId)) continue;
    const box = localAdjustmentBounds(tool, other.id);
    if (!box) continue;
    if (mine[0] < box[1] - 1e-6 && box[0] < mine[1] - 1e-6
      && mine[2] < box[3] - 1e-6 && box[2] < mine[3] - 1e-6
      && mine[4] < box[5] - 1e-6 && box[4] < mine[5] - 1e-6) return true;
  }
  return false;
}

/** 新建一块局部调整：矩形选区会被自动裁到当前地面内；默认不倾斜不偏移。 */
export function addLocalAdjustment(doc, toolId, rawRect) {
  const tool = findTool(doc, toolId);
  if (!isRoomAdjustTool(tool)) return fail('只有房间类型构件可以局部调整');
  const rect = normalizeRect(rawRect);
  if (!rect) return fail('选区无效：请拖一个矩形框');
  if (!(localAdjustRectArea(tool, rect) > 1e-4)) return fail('选区要落在地面上');
  if (localRectStraddlesOpening(doc, tool, rect)) return fail('选区边界会把一扇门 / 窗切成两半，请把框挪开');
  for (const other of localAdjustmentsOf(tool)) {
    if (rectsOverlap(rect, other.rect)) return fail('和另一块局部调整重叠了');
  }
  if (!Array.isArray(tool.localAdjustments)) tool.localAdjustments = [];
  const adj = {
    id: localAdjustmentNextId(tool), rect,
    edge: 'w', angle: 0, offset: [0, 0, 0],
  };
  tool.localAdjustments.push(adj);
  const folded = localAdjustmentSelfFolded(tool, adj);
  if (folded) {
    tool.localAdjustments.pop();
    return fail('这块选区不适合作为局部调整');
  }
  materializeAll(doc);
  return { ok: true, tool, adjustment: adj };
}

/** 改一块局部调整的任意字段：rect / edge / angle / offset。改坏就回滚，不留下半成品。 */
export function setLocalAdjustment(doc, toolId, adjustId, patch = {}) {
  const tool = findTool(doc, toolId);
  if (!isRoomAdjustTool(tool)) return fail('只有房间类型构件可以局部调整');
  const adj = localAdjustmentsOf(tool).find((a) => String(a.id) === String(adjustId));
  if (!adj) return fail('找不到这块局部调整');
  const before = JSON.parse(JSON.stringify(adj));
  if ('rect' in patch) {
    const rect = normalizeRect(patch.rect);
    if (!rect) return fail('选区无效：请拖一个矩形框');
    if (!(localAdjustRectArea(tool, rect) > 1e-4)) return fail('选区要落在地面上');
    if (localRectStraddlesOpening(doc, tool, rect)) {
      Object.assign(adj, before);
      return fail('选区边界会把一扇门 / 窗切成两半，请把框挪开');
    }
    for (const other of localAdjustmentsOf(tool)) {
      if (String(other.id) !== String(adjustId) && rectsOverlap(rect, other.rect)) {
        return fail('和另一块局部调整重叠了');
      }
    }
    adj.rect = rect;
  }
  if ('edge' in patch) {
    if (!['w', 'e', 's', 'n'].includes(patch.edge)) {
      Object.assign(adj, before);
      return fail('合页边只能是左 / 右 / 下 / 上四条边之一');
    }
    adj.edge = patch.edge;
  }
  if ('angle' in patch) {
    const value = Number(patch.angle);
    if (!Number.isFinite(value)) { Object.assign(adj, before); return fail('倾角不是有效数字'); }
    adj.angle = r3(value);
  }
  if ('offset' in patch) {
    const off = patch.offset;
    if (!Array.isArray(off) || off.length !== 3 || !off.every((v) => Number.isFinite(Number(v)))) {
      Object.assign(adj, before);
      return fail('三轴偏移要是三个有效数字');
    }
    adj.offset = off.map((v) => r3(Number(v)));
  }
  if (localAdjustmentSelfFolded(tool, adj)) {
    Object.assign(adj, before);
    return fail('这块调整会翻折穿到自己，改不回去');
  }
  if (localAdjustmentOverlapsAnother(tool, adj.id)) {
    Object.assign(adj, before);
    return fail('这样会和另一块局部调整重叠 / 相交');
  }
  materializeAll(doc);
  return { ok: true, tool, adjustment: adj };
}

export function removeLocalAdjustment(doc, toolId, adjustId) {
  const tool = findTool(doc, toolId);
  if (!isRoomAdjustTool(tool)) return fail('只有房间类型构件可以局部调整');
  const list = Array.isArray(tool.localAdjustments) ? tool.localAdjustments : [];
  const index = list.findIndex((a) => a && String(a.id) === String(adjustId));
  if (index < 0) return fail('找不到这块局部调整');
  list.splice(index, 1);
  if (!list.length) delete tool.localAdjustments;
  materializeAll(doc);
  return { ok: true, tool };
}

/** 房间整体平移 / 复制时，局部调整的矩形框跟着同一位移走（offset 是相对房间的，不变）。 */
function shiftLocalAdjustmentRects(tool, dx, dy) {
  if (!tool || !Array.isArray(tool.localAdjustments)) return;
  for (const adj of tool.localAdjustments) {
    if (!adj || !Array.isArray(adj.rect) || adj.rect.length !== 4) continue;
    adj.rect = [r3(Number(adj.rect[0]) + dx), r3(Number(adj.rect[1]) + dx),
      r3(Number(adj.rect[2]) + dy), r3(Number(adj.rect[3]) + dy)];
  }
}

/**
 * 水平朝向不为 0 的矩形房间 / 平台改宽 / 深：把每条局部调整的矩形框按房间自身轴向一起缩放。
 * 旋转后精确的选区应该是倾斜的四边形；当前数据仍存世界轴对齐矩形，这里取缩放后四角的
 * 外接矩形作为实际选区。它保证调整区跟随并盖住原来的位置，和整房几何始终同向。
 */
function scaleLocalRectRectsByRoomYaw(tool, box, axis, k) {
  if (!tool || !Array.isArray(tool.localAdjustments)) return;
  if (!(Number.isFinite(k) && k > 0)) return;
  const rad = Number(box.yaw) * Math.PI / 180;
  const cos = Math.cos(rad); const sin = Math.sin(rad);
  for (const adj of tool.localAdjustments) {
    if (!adj || !Array.isArray(adj.rect) || adj.rect.length !== 4) continue;
    const [x0, x1, y0, y1] = adj.rect;
    const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([px, py]) => {
      const dx = px - box.cx; const dy = py - box.cy;
      let lx = dx * cos + dy * sin; let ly = -dx * sin + dy * cos;
      if (axis === 'x') lx *= k; else ly *= k;
      return [box.cx + lx * cos - ly * sin, box.cy + lx * sin + ly * cos];
    });
    adj.rect = [r3(Math.min(...pts.map((p) => p[0]))), r3(Math.max(...pts.map((p) => p[0]))),
      r3(Math.min(...pts.map((p) => p[1]))), r3(Math.max(...pts.map((p) => p[1])))];
  }
}

function localOpeningBlocksRaise(doc, tool, rect) {
  for (const opener of hostedTools(doc, tool.id)) {
    if (!opener || !['door', 'mechdoor', 'window', 'porch'].includes(opener.type) || !opener.host) continue;
    if (String(opener.host.tool) !== String(tool.id)) continue;
    const side = findHostSide(doc, tool.id, opener.host.side, opener.host.seg || 0);
    const frame = side ? side.frame : null;
    if (!frame) continue;
    const t = Number.isFinite(Number(opener.t)) ? Number(opener.t) : 0.5;
    const point = framePoint(frame, t * frame.length);
    if (point[0] >= rect[0] - 0.25 && point[0] <= rect[1] + 0.25
      && point[1] >= rect[2] - 0.25 && point[1] <= rect[3] + 0.25) return true;
  }
  return false;
}

/** 选区边界把同一扇门 / 窗切成两半（一部分在里、一部分在外）→ 这次调整要拒绝。 */
function localRectStraddlesOpening(doc, tool, rect) {
  for (const opener of hostedTools(doc, tool.id)) {
    if (!opener || !['door', 'mechdoor', 'window', 'porch'].includes(opener.type) || !opener.host) continue;
    if (String(opener.host.tool) !== String(tool.id)) continue;
    const side = findHostSide(doc, tool.id, opener.host.side, opener.host.seg || 0);
    const frame = side ? side.frame : null;
    if (!frame || !(frame.length > 1e-6)) continue;
    const width = Math.max(0.01, Number(opener.width) || 0.8);
    const tc = Number.isFinite(Number(opener.t)) ? Number(opener.t) : 0.5;
    const t0 = Math.max(0, tc - width / 2 / frame.length);
    const t1 = Math.min(1, tc + width / 2 / frame.length);
    let inside = 0;
    for (let k = 0; k <= 4; k += 1) {
      const p = framePoint(frame, (t0 + (t1 - t0) * k / 4) * frame.length);
      if (p[0] >= rect[0] - 1e-6 && p[0] <= rect[1] + 1e-6
        && p[1] >= rect[2] - 1e-6 && p[1] <= rect[3] + 1e-6) inside += 1;
    }
    if (inside > 0 && inside < 5) return true;
  }
  return false;
}

function localTranslationForHosted(doc, tool) {
  if (!tool || tool.type === 'cut' || !tool.host || !tool.host.tool) return null;
  const host = findTool(doc, tool.host.tool);
  if (!isRoomTiltTool(host)) return null;
  const adjs = localAdjustmentsOf(host).filter((a) => Math.abs(Number(a.angle) || 0) < 1e-9
    && (Math.abs(Number(a.offset?.[0]) || 0) > 1e-6 || Math.abs(Number(a.offset?.[1]) || 0) > 1e-6
      || Math.abs(Number(a.offset?.[2]) || 0) > 1e-6));
  if (!adjs.length) return null;
  let point = null;
  if (tool.host.side) {
    const side = findHostSide(doc, host.id, tool.host.side, tool.host.seg || 0);
    if (side && side.frame) {
      const t = Number.isFinite(Number(tool.t)) ? Number(tool.t) : 0.5;
      point = framePoint(side.frame, t * side.frame.length);
    }
  }
  if (!point) {
    if (Array.isArray(tool.center)) point = tool.center;
    else if (Array.isArray(tool.pos)) point = tool.pos;
    else if (Array.isArray(tool.line)) point = [tool.line[0], tool.line[1]];
  }
  if (!point) return null;
  const shift = [0, 0, 0];
  for (const adj of adjs) {
    if (point[0] >= adj.rect[0] - 1e-6 && point[0] <= adj.rect[1] + 1e-6
      && point[1] >= adj.rect[2] - 1e-6 && point[1] <= adj.rect[3] + 1e-6) {
      shift[0] += Number(adj.offset[0]) || 0;
      shift[1] += Number(adj.offset[1]) || 0;
      shift[2] += Number(adj.offset[2]) || 0;
    }
  }
  return (Math.abs(shift[0]) + Math.abs(shift[1]) + Math.abs(shift[2]) > 1e-9) ? shift : null;
}

function shiftPartByVec(item, shift) {
  if (!item || !shift || (Math.abs(shift[0]) + Math.abs(shift[1]) + Math.abs(shift[2])) < 1e-9) return item;
  const next = { ...item };
  if (item.obb) {
    const obb = { ...item.obb, center: item.obb.center.slice(0, 3).map(Number) };
    obb.center[0] = r3(obb.center[0] + shift[0]);
    obb.center[1] = r3(obb.center[1] + shift[1]);
    obb.center[2] = r3(obb.center[2] + shift[2]);
    next.obb = obb;
    next.aabb = obbAabb(obb);
  } else if (Array.isArray(item.aabb)) {
    next.aabb = item.aabb.slice();
    next.aabb[0] = r3(next.aabb[0] + shift[0]);
    next.aabb[1] = r3(next.aabb[1] + shift[0]);
    next.aabb[2] = r3(next.aabb[2] + shift[1]);
    next.aabb[3] = r3(next.aabb[3] + shift[1]);
    next.aabb[4] = r3(next.aabb[4] + shift[2]);
    next.aabb[5] = r3(next.aabb[5] + shift[2]);
  }
  if (item.mesh && Array.isArray(item.mesh.v)) {
    next.mesh = { v: item.mesh.v.map((p) => [r3(p[0] + shift[0]), r3(p[1] + shift[1]), r3(p[2] + shift[2])]), t: item.mesh.t };
  }
  return next;
}

function localTiltForHosted(doc, tool) {
  if (!tool || tool.type === 'cut' || !tool.host || !tool.host.tool) return null;
  const host = findTool(doc, tool.host.tool);
  if (!isRoomTiltTool(host)) return null;
  const adjs = localAdjustmentsOf(host).filter((a) => Math.abs(Number(a.angle) || 0) > 1e-9);
  if (!adjs.length) return null;
  let point = null;
  if (tool.host.side) {
    const side = findHostSide(doc, host.id, tool.host.side, tool.host.seg || 0);
    if (side && side.frame) {
      const t = Number.isFinite(Number(tool.t)) ? Number(tool.t) : 0.5;
      point = framePoint(side.frame, t * side.frame.length);
    }
  }
  if (!point) {
    if (Array.isArray(tool.center)) point = tool.center;
    else if (Array.isArray(tool.pos)) point = tool.pos;
    else if (Array.isArray(tool.line)) point = [tool.line[0], tool.line[1]];
  }
  if (!point) return null;
  return adjs.find((adj) => point[0] >= adj.rect[0] - 1e-6 && point[0] <= adj.rect[1] + 1e-6
    && point[1] >= adj.rect[2] - 1e-6 && point[1] <= adj.rect[3] + 1e-6) || null;
}

function shearPartBy(item, adj, baseZ) {
  if (!item) return item;
  if (item.mesh && Array.isArray(item.mesh.v)) {
    const v = item.mesh.v.map((p) => applyAdjustmentShearPoint(p, adj, baseZ));
    return { ...item, mesh: { v, t: item.mesh.t }, aabb: meshAabb({ v, t: item.mesh.t }),
      plan: convexHull(v.map((p) => [p[0], p[1]])) };
  }
  if (item.obb) {
    const mesh0 = obbBoxMesh(item.obb);
    if (!mesh0) return item;
    const mesh = { v: mesh0.v.map((p) => applyAdjustmentShearPoint(p, adj, baseZ)), t: mesh0.t };
    const next = { ...item, mesh, aabb: meshAabb(mesh), plan: convexHull(mesh.v.map((p) => [p[0], p[1]])) };
    delete next.obb;
    return next;
  }
  if (!Array.isArray(item.aabb)) return item;
  const a = item.aabb;
  const pts = [[a[0], a[2], a[5]], [a[1], a[2], a[5]], [a[1], a[3], a[5]], [a[0], a[3], a[5]]];
  let mesh = prismMesh(pts, Math.max(0.01, a[5] - a[4]));
  if (!mesh) return item;
  mesh = { v: mesh.v.map((p) => applyAdjustmentShearPoint(p, adj, baseZ)), t: mesh.t };
  const next = { ...item, mesh, aabb: meshAabb(mesh), plan: convexHull(mesh.v.map((p) => [p[0], p[1]])) };
  delete next.obb;
  return next;
}

/** OBB 的 8 个角按固定顺序转成一份盒子网格（斜墙 / 斜墙上的门窗倾斜跟随用）。 */
function obbBoxMesh(obb) {
  const [u, v, w] = obbAxes(obb);
  const c = obb.center.map(Number);
  const [sx, sy, sz] = obb.size.map((n) => Number(n) / 2);
  const signs = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
  const pts = signs.map(([a, b, d]) => [
    c[0] + u[0] * a * sx + v[0] * b * sy + w[0] * d * sz,
    c[1] + u[1] * a * sx + v[1] * b * sy + w[1] * d * sz,
    c[2] + u[2] * a * sx + v[2] * b * sy + w[2] * d * sz,
  ]);
  const quads = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]];
  const triPoints = [];
  for (const [a, b, c2, d] of quads) {
    triPoints.push([pts[a], pts[b], pts[c2]], [pts[a], pts[c2], pts[d]]);
  }
  return meshFromTrianglePoints(triPoints);
}

/**
 * 第一版墙跟随：只处理「不倾斜、纯竖直移动」的局部调整——把选区里的轴对齐墙段
 * 换成整体上移 / 下移 dz 的墙块（选区外的墙不动），让墙顶跟着地面走、可用墙高不变。
 * 倾斜 / 水平平移和门窗跟随仍未接；洞口在选区内的房间先跳过，避免墙动了门没动。
 */
function addLocalRaiseWallCaps(doc, tool, parts) {
  const adjs = localAdjustmentsOf(tool).filter((a) => Math.abs(Number(a.angle) || 0) < 1e-9
    && (Math.abs(Number(a.offset?.[0]) || 0) > 1e-6 || Math.abs(Number(a.offset?.[1]) || 0) > 1e-6
      || Math.abs(Number(a.offset?.[2]) || 0) > 1e-6));
  if (!adjs.length || !Array.isArray(parts)) return parts;
  let work = parts.slice();
  for (const adj of adjs) {
    const dx = Number(adj.offset[0]) || 0;
    const dy = Number(adj.offset[1]) || 0;
    const dz = Number(adj.offset[2]) || 0;
    let n = 0;
    const next = [];
    for (const item of work) {
      if (!item || item.kind !== 'wall' || item.obb || !Array.isArray(item.aabb)) {
        next.push(item);
        continue;
      }
      const a = item.aabb;
      const x0 = Math.max(a[0], adj.rect[0]);
      const x1 = Math.min(a[1], adj.rect[1]);
      const y0 = Math.max(a[2], adj.rect[2]);
      const y1 = Math.min(a[3], adj.rect[3]);
      if (!(x1 - x0 > 1e-4) || !(y1 - y0 > 1e-4)) {
        next.push(item);
        continue;
      }
      const base = String(item.key);
      const suffix = `la:${String(adj.id)}:${n}`;
      n += 1;
      // 选区内那一块换位置（不是叠一层）；选区外切成四块原位保留。
      if (x0 - a[0] > 1e-4) {
        next.push(part(`${base}:${suffix}:o0`, 'wall', [a[0], x0, a[2], a[3], a[4], a[5]]));
      }
      if (a[1] - x1 > 1e-4) {
        next.push(part(`${base}:${suffix}:o1`, 'wall', [x1, a[1], a[2], a[3], a[4], a[5]]));
      }
      if (y0 - a[2] > 1e-4) {
        next.push(part(`${base}:${suffix}:o2`, 'wall', [x0, x1, a[2], y0, a[4], a[5]]));
      }
      if (a[3] - y1 > 1e-4) {
        next.push(part(`${base}:${suffix}:o3`, 'wall', [x0, x1, y1, a[3], a[4], a[5]]));
      }
      next.push(part(`${base}:${suffix}:m`, 'wall', [
        r3(x0 + dx), r3(x1 + dx), r3(y0 + dy), r3(y1 + dy), r3(a[4] + dz), r3(a[5] + dz),
      ]));
      // 水平平移时，切面被拉开——在原来的切面和移走后的切面之间补一圈「扫过的墙皮」。
      // （纯竖直移动不需要：原位 / 移位的切面本来就叠在一起封住了。）
      if (Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9) {
        const faces = [];
        if (x0 - a[0] > 1e-4) faces.push([[x0, y0, a[4]], [x0, y1, a[4]], [x0, y1, a[5]], [x0, y0, a[5]]]);
        if (a[1] - x1 > 1e-4) faces.push([[x1, y0, a[4]], [x1, y1, a[4]], [x1, y1, a[5]], [x1, y0, a[5]]]);
        if (y0 - a[2] > 1e-4) faces.push([[x0, y0, a[4]], [x1, y0, a[4]], [x1, y0, a[5]], [x0, y0, a[5]]]);
        if (a[3] - y1 > 1e-4) faces.push([[x0, y1, a[4]], [x1, y1, a[4]], [x1, y1, a[5]], [x0, y1, a[5]]]);
        faces.forEach((face, fi) => {
          const triPoints = [];
          for (let ei = 0; ei < 4; ei += 1) {
            const p = face[ei];
            const q = face[(ei + 1) % 4];
            triPoints.push(...connectorTriangles(p, q, [p[0] + dx, p[1] + dy, p[2] + dz],
              [q[0] + dx, q[1] + dy, q[2] + dz]));
          }
          if (!triPoints.length) return;
          const mesh = meshFromTrianglePoints(triPoints);
          const box = meshAabb(mesh);
          for (const i of [0, 2, 4]) {
            if (box[i + 1] - box[i] < 1e-4) { box[i] = r3(box[i] - 0.0005); box[i + 1] = r3(box[i + 1] + 0.0005); }
          }
          const plan = convexHull(triPoints.flatMap((tri) => tri.map((p) => [p[0], p[1]])));
          const extra = { mesh };
          if (plan.length >= 3) extra.plan = plan;
          next.push(part(`${base}:${suffix}:ln${fi}`, 'wall', box, null, extra));
        });
      }
    }
    work = next;
  }
  return work;
}

/**
 * 墙的倾斜跟随（轴对齐墙段）：切开后把选区内的墙块按「竖向剪切」变换——
 * 平面沿合页方向收放、墙顶按地面坡度升降，但墙自身仍是竖直的（可用墙高不变）。
 * 切面处同样的连接面补出扫过的墙面。非轴对齐 / 带窗洞等仍走原样，后续再补。
 */
function addLocalTiltWallParts(doc, tool, parts) {
  const adjs = localAdjustmentsOf(tool).filter((a) => Math.abs(Number(a.angle) || 0) > 1e-9);
  if (!adjs.length || !Array.isArray(parts)) return parts;
  const baseZ = Number(tool.z) || 0;
  let work = parts.slice();
  for (const adj of adjs) {
    let n = 0;
    const next = [];
    for (const item of work) {
      // 斜墙（带朝向的 OBB）：整段都在选区里时直接按剪切网格转；只切到一部分的 OBB 还不会裁，先原样保留。
      if (item && item.kind === 'wall' && item.obb) {
        const raw = obbBoxMesh(item.obb);
        const allIn = raw && raw.v.every((p) => p[0] >= adj.rect[0] - 1e-6 && p[0] <= adj.rect[1] + 1e-6
          && p[1] >= adj.rect[2] - 1e-6 && p[1] <= adj.rect[3] + 1e-6);
        if (allIn) {
          const mesh = { v: raw.v.map((p) => applyAdjustmentShearPoint(p, adj, baseZ)), t: raw.t };
          const box = meshAabb(mesh);
          for (const i of [0, 2, 4]) {
            if (box[i + 1] - box[i] < 1e-4) { box[i] = r3(box[i] - 0.0005); box[i + 1] = r3(box[i + 1] + 0.0005); }
          }
          const extra = { mesh, plan: convexHull(mesh.v.map((p) => [p[0], p[1]])) };
          next.push(part(`${String(item.key)}:lt:${String(adj.id)}:${n}:m`, 'wall', box, null, extra));
          n += 1;
        } else {
          next.push(item);
        }
        continue;
      }
      if (!item || item.kind !== 'wall' || item.obb || !Array.isArray(item.aabb)) {
        next.push(item);
        continue;
      }
      const a = item.aabb;
      const x0 = Math.max(a[0], adj.rect[0]);
      const x1 = Math.min(a[1], adj.rect[1]);
      const y0 = Math.max(a[2], adj.rect[2]);
      const y1 = Math.min(a[3], adj.rect[3]);
      if (!(x1 - x0 > 1e-4) || !(y1 - y0 > 1e-4)) {
        next.push(item);
        continue;
      }
      const base = String(item.key);
      const suffix = `lt:${String(adj.id)}:${n}`;
      n += 1;
      if (x0 - a[0] > 1e-4) next.push(part(`${base}:${suffix}:o0`, 'wall', [a[0], x0, a[2], a[3], a[4], a[5]]));
      if (a[1] - x1 > 1e-4) next.push(part(`${base}:${suffix}:o1`, 'wall', [x1, a[1], a[2], a[3], a[4], a[5]]));
      if (y0 - a[2] > 1e-4) next.push(part(`${base}:${suffix}:o2`, 'wall', [x0, x1, a[2], y0, a[4], a[5]]));
      if (a[3] - y1 > 1e-4) next.push(part(`${base}:${suffix}:o3`, 'wall', [x0, x1, y1, a[3], a[4], a[5]]));
      // 选区内这一块：真实的 3D 盒 → 剪切网格（竖向不转）。
      const topPts = [[x0, y0, a[5]], [x1, y0, a[5]], [x1, y1, a[5]], [x0, y1, a[5]]];
      const boxMesh = prismMesh(topPts, Math.max(0.01, a[5] - a[4]));
      if (boxMesh) {
        boxMesh.v = boxMesh.v.map((p) => applyAdjustmentShearPoint(p, adj, baseZ));
        const box = meshAabb(boxMesh);
        for (const i of [0, 2, 4]) {
          if (box[i + 1] - box[i] < 1e-4) { box[i] = r3(box[i] - 0.0005); box[i + 1] = r3(box[i + 1] + 0.0005); }
        }
        const extra = { mesh: boxMesh };
        const plan = convexHull(boxMesh.v.map((p) => [p[0], p[1]]));
        if (plan.length >= 3) extra.plan = plan;
        next.push(part(`${base}:${suffix}:m`, 'wall', box, null, extra));
      }
      // 被选区切开的切面：从原切面扫到剪切后的新切面。
      const faces = [];
      if (x0 - a[0] > 1e-4) faces.push([[x0, y0, a[4]], [x0, y1, a[4]], [x0, y1, a[5]], [x0, y0, a[5]]]);
      if (a[1] - x1 > 1e-4) faces.push([[x1, y0, a[4]], [x1, y1, a[4]], [x1, y1, a[5]], [x1, y0, a[5]]]);
      if (y0 - a[2] > 1e-4) faces.push([[x0, y0, a[4]], [x1, y0, a[4]], [x1, y0, a[5]], [x0, y0, a[5]]]);
      if (a[3] - y1 > 1e-4) faces.push([[x0, y1, a[4]], [x1, y1, a[4]], [x1, y1, a[5]], [x0, y1, a[5]]]);
      faces.forEach((face, fi) => {
        const triPoints = [];
        for (let ei = 0; ei < 4; ei += 1) {
          const p = face[ei];
          const q = face[(ei + 1) % 4];
          triPoints.push(...connectorTriangles(p, q,
            applyAdjustmentShearPoint(p, adj, baseZ), applyAdjustmentShearPoint(q, adj, baseZ)));
        }
        if (!triPoints.length) return;
        const mesh = meshFromTrianglePoints(triPoints);
        const box = meshAabb(mesh);
        for (const i of [0, 2, 4]) {
          if (box[i + 1] - box[i] < 1e-4) { box[i] = r3(box[i] - 0.0005); box[i + 1] = r3(box[i + 1] + 0.0005); }
        }
        const extra = { mesh };
        const plan = convexHull(triPoints.flatMap((tri) => tri.map((p) => [p[0], p[1]])));
        if (plan.length >= 3) extra.plan = plan;
        next.push(part(`${base}:${suffix}:ln${fi}`, 'wall', box, null, extra));
      });
    }
    work = next;
  }
  return work;
}

/**
 * 斜墙 OBB 的一般裁切：把每段斜墙的平面四边形按选区矩形裁开，选区内的整块按
 * 剪切式变换（平移 + 绕边倾斜），选区内缘的切面补上扫过的墙皮。支持只切到一段的斜墙。
 */
function addLocalObbWallParts(doc, tool, parts) {
  const adjs = localAdjustmentsOf(tool).filter((a) => Math.abs(Number(a.angle) || 0) > 1e-9
    || Math.abs(Number(a.offset?.[0]) || 0) > 1e-6 || Math.abs(Number(a.offset?.[1]) || 0) > 1e-6
    || Math.abs(Number(a.offset?.[2]) || 0) > 1e-6);
  if (!adjs.length || !Array.isArray(parts)) return parts;
  const baseZ = Number(tool.z) || 0;
  let work = parts.slice();
  for (const adj of adjs) {
    let n = 0;
    const next = [];
    for (const item of work) {
      if (!item || item.kind !== 'wall' || !item.obb) {
        next.push(item);
        continue;
      }
      const plan = obbPlanPolygon(item.obb);
      if (!Array.isArray(plan) || plan.length < 3) { next.push(item); continue; }
      const split = clipPolyToRect(plan, adj.rect);
      if (!(Math.abs(polygonSignedArea2(split.inside)) > 1e-7)) { next.push(item); continue; }
      const a = item.aabb;
      const z0 = a[4]; const z1 = a[5];
      const thickness = Math.max(0.01, z1 - z0);
      const base = String(item.key);
      split.outside.forEach((poly) => {
        if (Math.abs(polygonSignedArea2(poly)) < 1e-7) return;
        const m = prismMesh(poly.map((p) => [p[0], p[1], z1]), thickness);
        if (!m || !m.t.length) return;
        const box = meshAabb(m);
        for (const i of [0, 2, 4]) {
          if (box[i + 1] - box[i] < 1e-4) { box[i] = r3(box[i] - 0.0005); box[i + 1] = r3(box[i + 1] + 0.0005); }
        }
        next.push(part(`${base}:lo:${String(adj.id)}:${n}:o`, 'wall', box, null,
          { mesh: m, plan: convexHull(m.v.map((p) => [p[0], p[1]])) }));
        n += 1;
      });
      const m = prismMesh(split.inside.map((p) => [p[0], p[1], z1]), thickness);
      if (m) {
        const moved = { v: m.v.map((p) => applyAdjustmentShearPoint(p, adj, baseZ)), t: m.t };
        const box = meshAabb(moved);
        for (const i of [0, 2, 4]) {
          if (box[i + 1] - box[i] < 1e-4) { box[i] = r3(box[i] - 0.0005); box[i + 1] = r3(box[i + 1] + 0.0005); }
        }
        next.push(part(`${base}:lo:${String(adj.id)}:${n}:m`, 'wall', box, null,
          { mesh: moved, plan: convexHull(moved.v.map((p) => [p[0], p[1]])) }));
        n += 1;
      }
      // 内缘落在选区四条边上的线段 = 真正被切开的墙端，从原切面扫到变换后的切面。
      const inside = split.inside;
      const near = (v, bound) => Math.abs(v - bound) < 1e-5;
      for (let i = 0; i < inside.length; i += 1) {
        const p = inside[i]; const q = inside[(i + 1) % inside.length];
        const onEdge = (near(p[0], adj.rect[0]) && near(q[0], adj.rect[0]))
          || (near(p[0], adj.rect[1]) && near(q[0], adj.rect[1]))
          || (near(p[1], adj.rect[2]) && near(q[1], adj.rect[2]))
          || (near(p[1], adj.rect[3]) && near(q[1], adj.rect[3]));
        if (!onEdge) continue;
        const face = [[p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]];
        const triPoints = [];
        for (let ei = 0; ei < 4; ei += 1) {
          const u = face[ei]; const v = face[(ei + 1) % 4];
          triPoints.push(...connectorTriangles(u, v,
            applyAdjustmentShearPoint(u, adj, baseZ), applyAdjustmentShearPoint(v, adj, baseZ)));
        }
        if (!triPoints.length) continue;
        const cm = meshFromTrianglePoints(triPoints);
        const box = meshAabb(cm);
        for (const k of [0, 2, 4]) {
          if (box[k + 1] - box[k] < 1e-4) { box[k] = r3(box[k] - 0.0005); box[k + 1] = r3(box[k + 1] + 0.0005); }
        }
        const extra = { mesh: cm };
        const cplan = convexHull(triPoints.flatMap((tri) => tri.map((pp) => [pp[0], pp[1]])));
        if (cplan.length >= 3) extra.plan = cplan;
        next.push(part(`${base}:lo:${String(adj.id)}:${n}:n`, 'wall', box, null, extra));
        n += 1;
      }
    }
    work = next;
  }
  return work;
}

/** 局部调整后的地面最外框 [x0,x1,y0,y1]；没有调整时返回 null。 */
export function localAdjustedOuterBounds(tool) {
  if (!localAdjustmentsOf(tool).length) return null;
  const parts = localAdjustedFloorParts(tool);
  if (!parts.length) return null;
  const bb = unionAabb(parts.map((item) => item.aabb));
  return bb ? [bb[0], bb[1], bb[2], bb[3]] : null;
}

/** 改房间宽 / 深时，把局部调整的框和同轴偏移按同一倍率一起缩放。 */
export function scaleLocalAdjustments(tool, axis, origin, factor) {
  if (!tool || !Array.isArray(tool.localAdjustments) || !(factor > 0)) return;
  const ix = axis === 'x' ? 0 : 2;
  const off = axis === 'x' ? 0 : 1;
  for (const adj of tool.localAdjustments) {
    if (!adj || !Array.isArray(adj.rect) || adj.rect.length !== 4) continue;
    adj.rect[ix] = r3(origin + (Number(adj.rect[ix]) - origin) * factor);
    adj.rect[ix + 1] = r3(origin + (Number(adj.rect[ix + 1]) - origin) * factor);
    if (Array.isArray(adj.offset)) adj.offset[off] = r3(Number(adj.offset[off]) * factor);
  }
}

/** 两根角柱点算「同一位置」的容差（TASK-040 让位规则）。 */
const JOINT_TWIN_EPS = 1e-6;

/**
 * 别的自定义房间（开着「显示重叠墙体」的）的直角角柱点：柱心 = polyRoomJoints 的顶点。
 * 只收 polyroom —— 矩形 room 没有角柱；doc 缺省给空表，老调用点不受影响。
 */
function coincidentJointPostsOf(doc, self) {
  const out = [];
  if (!doc) return out;
  for (const other of toolsOf(doc)) {
    if (!other || other.id === self.id || other.type !== 'polyroom') continue;
    if (!showOverlapWallsOf(other)) continue;
    const poly = Array.isArray(other.polygon) ? other.polygon : [];
    if (poly.length < 3) continue;
    const otherThickness = Number(other.wallThickness) || DEFAULT_WALL_THICKNESS;
    polyRoomJoints(poly, otherThickness).forEach((point, index) => {
      if (isRightAxisCorner(poly, index)) out.push({ tool: other, point });
    });
  }
  return out;
}

/**
 * 自定义房间角柱（req1 §9.3.4）：只在「两段都横平竖直的直角」放方块柱（斜角由两段墙自己相交填上）。
 * 柱心落在别的房间足迹内 → 跳过（已知限制：只按柱心判，不做多边形裁剪）。
 * 隐藏的边：柱子在顶点 i（边 i-1 与边 i 之间），两边都隐藏才一起去掉，免得留下孤零零的墙头。
 *
 * 2026-12-12（TASK-040）：本房间开了「显示重叠墙体」后，角柱不再因为「压在别的房间带里」被跳过；
 * 唯一例外是另一间房在同一位置也有直角角柱、且那间房也开着 —— 那种情况让先建的那间保留、后建让位
 * （否则两根角柱叠在一起会闪）。开关关着时行为一字不变。
 */
function polyRoomJointPosts(tool, otherBands = [], hidden = [], doc = null) {
  const polygon = tool && Array.isArray(tool.polygon) ? tool.polygon : [];
  if (polygon.length < 3) return [];
  const t = Number(tool.wallThickness) || DEFAULT_WALL_THICKNESS;
  const z = Number(tool.z) || 0;
  const h = Number(tool.wallHeight) || DEFAULT_WALL_HEIGHT;
  const n = polygon.length;
  const parts = [];
  const showSelf = showOverlapWallsOf(tool);
  // 开了开关才需要知道「别的房间在同一位置有没有角柱」；关着时这一段不算，逐值等于旧行为。
  const twinPosts = showSelf ? coincidentJointPostsOf(doc, tool) : [];
  polyRoomJoints(polygon, t).forEach((p, index) => {
    if (!isRightAxisCorner(polygon, index)) return;
    const prevKey = wallKeyOf('in', (index - 1 + n) % n);
    const nextKey = wallKeyOf('in', index);
    if (hidden.includes(prevKey) && hidden.includes(nextKey)) return;
    const inOtherBand = otherBands.some((band) => Array.isArray(band.poly)
      && band.poly.length >= 3 && pointInPolygon(p, band.poly));
    if (inOtherBand) {
      if (!showSelf) return;
      // 另一间房同位置也有角柱且也开着 → 先建保留、后建让位（不叠两根）。
      const beaten = twinPosts.some((entry) => Math.abs(entry.point[0] - p[0]) <= JOINT_TWIN_EPS
        && Math.abs(entry.point[1] - p[1]) <= JOINT_TWIN_EPS && idOrdinal(entry.tool.id) < idOrdinal(tool.id));
      if (beaten) return;
    }
    parts.push(part(`joint:in:${index}`, 'wall', [
      p[0] - t / 2, p[0] + t / 2, p[1] - t / 2, p[1] + t / 2, z, z + h,
    ]));
  });
  return parts;
}

function polyRoomWallParts(doc, tool) {
  const parts = [];
  const bands = corridorCutBands(doc, tool.id);
  // req1 §9.3.4：别的房间 / 自定义房间交叠 → 本房间墙断到底（whole）
  const roomBandsList = roomCutBands(toolsOf(doc), tool.id);
  const hidden = hiddenWallsOf(tool);
  const railed = railingWallsOf(tool);
  for (const side of polyRoomSides(tool)) {
    const key = wallKeyOf('in', side.seg);
    if (hidden.includes(key)) continue;
    if (railed.includes(key)) {
      parts.push(...railingPartsForSide(side, `wall:in:${side.seg}`));
      continue;
    }
    const openings = [...sideOpenings(doc, side, bands, roomBandsList), ...doorPunchOpenings(doc, side)];
    parts.push(...wallParts(side, openings, `wall:in:${side.seg}`));
  }
  // 两边都是栏杆时不留实体角柱（柱子是墙的一部分）；一边还是墙就照旧留柱。
  parts.push(...polyRoomJointPosts(tool, roomBandsList, [...hidden, ...railed], doc));
  return parts;
}

// ---------------------------------------------------------------------------
// 物化：参数 → shapes[]
// ---------------------------------------------------------------------------

// ---- 山体（3b 重做）：调生成器出整块网格 / 碰撞代理 / 2D 外轮廓（旧棱台 + slope 收边退役） ----

/** 稳定序列化：对象键排序、数组保序，数字按 JSON 规则（非有限数 = null）。 */
function canonicalStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonicalStringify(value[key])).join(',') + '}';
}

/** FNV-1a 32 位十六进制串（8 位小写），不引库。 */
function fnv1a32Hex(text) {
  let hash = 0x811c9dc5;
  const str = String(text);
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** 生成输入（polygon + z + height + landform + canyonGap + rocks + seed + cuts）的稳定指纹。 */
function mountainParamsHashOf(input) {
  return fnv1a32Hex(canonicalStringify({
    polygon: input.polygon,
    z: input.baseZ,
    height: input.height,
    landform: input.landform,
    canyonGap: input.canyonGap,
    rocks: { count: input.rocks.count, size: input.rocks.size },
    seed: input.seed,
    cuts: input.cuts,
  }));
}

/** 挂在这个山体上的剔除工具（3b-3b）：宿主存在且是 mountain 的 type:cut 工具；moveTool / removeTool 的级联用
 *  （mountainCutsFor 只收「宿主确实存在」的剔除 —— 这里拿的就是那个宿主本身，所以不会收进孤儿）。 */
function mountainCutsForHost(doc, hostTool) {
  if (!hostTool || hostTool.type !== 'mountain') return [];
  return toolsOf(doc).filter((item) => item && item.type === 'cut' && isMountainCutTool(item, hostTool));
}

/** 本工具名下的剔除（doc 里 type:cut 且 host.tool === 本工具 id）→ 生成器 cuts 条目，按稳定串排序去歧义。 */
function mountainCutsFor(doc, tool) {
  const cuts = toolsOf(doc)
    .filter((item) => item && item.type === 'cut' && isMountainCutTool(item, tool))
    .map((item) => mountainCutOf(item))
    .filter(Boolean)
    .map((cut) => ({
      cx: r3(cut.cx),
      cy: r3(cut.cy),
      yaw: r3(Number(cut.yaw) || 0),
      w: r3(cut.w),
      h: r3(cut.h),
      depth: Number.isFinite(cut.depth) ? r3(cut.depth) : null,
    }));
  return cuts.sort((a, b) => {
    const ka = canonicalStringify(a);
    const kb = canonicalStringify(b);
    return ka < kb ? -1 : (ka > kb ? 1 : 0);
  });
}

/**
 * 老工程兼容（幂等）：旧山体条目（没有 landform / rocks / seeds / finalized，带 slope）
 * 按新模型解释成 peak + 旧 height（夹 3–30）+ 旧 z + peak 默认岩石 + seed 0；
 * 旧 slope / source 字段退役清掉。之后由物化按新参数重算。
 */
function normalizeMountainTool(tool) {
  if (!tool || tool.type !== 'mountain') return tool;
  const landform = MOUNTAIN_LANDFORMS.includes(tool.landform) ? tool.landform : 'peak';
  if (tool.landform !== landform) tool.landform = landform;
  const height = r3(clamp(
    Number.isFinite(Number(tool.height)) && Number(tool.height) > 0 ? Number(tool.height) : DEFAULT_MOUNTAIN_HEIGHT,
    MOUNTAIN_HEIGHT_MIN, MOUNTAIN_HEIGHT_MAX,
  ));
  if (tool.height !== height) tool.height = height;
  const z = r3(Number.isFinite(Number(tool.z)) ? Number(tool.z) : 0);
  if (tool.z !== z) tool.z = z;
  const canyonGap = landform === 'canyon'
    ? (MOUNTAIN_CANYON_GAPS.includes(Number(tool.canyonGap)) ? Number(tool.canyonGap) : MOUNTAIN_CANYON_GAP_DEFAULT)
    : null;
  if (tool.canyonGap !== canyonGap) tool.canyonGap = canyonGap;
  const rocks = mountainRocksOf(tool.rocks, landform);
  if (!tool.rocks || tool.rocks.count !== rocks.count || tool.rocks.size !== rocks.size) tool.rocks = rocks;
  const seed = mountainSeedOf(tool.seed);
  if (tool.seed !== seed) tool.seed = seed;
  const seedsRaw = Array.isArray(tool.seeds) ? tool.seeds.map((value) => mountainSeedOf(value)) : [];
  const seeds = seedsRaw.length ? seedsRaw.slice(-MOUNTAIN_SEED_HISTORY) : [seed];
  if (seeds[seeds.length - 1] !== seed) {
    seeds.push(seed);
    while (seeds.length > MOUNTAIN_SEED_HISTORY) seeds.shift();
  }
  if (!Array.isArray(tool.seeds) || tool.seeds.length !== seeds.length
    || tool.seeds.some((value, index) => value !== seeds[index])) {
    tool.seeds = seeds;
  }
  const finalized = tool.finalized === true;
  if (tool.finalized !== finalized) tool.finalized = finalized;
  if ('slope' in tool) delete tool.slope;
  if ('source' in tool) delete tool.source;
  return tool;
}

/** 工具条目 → 生成器输入（多边形 / 基准面 / 高度 / 地貌 / 谷宽 / 岩石 / 种子 / 剔除）。 */
function mountainGenInputOf(tool, cuts) {
  const polygon = (Array.isArray(tool.polygon) ? tool.polygon : [])
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [r3(Number(p[0])), r3(Number(p[1]))]);
  const landform = MOUNTAIN_LANDFORMS.includes(tool.landform) ? tool.landform : 'peak';
  return {
    polygon,
    baseZ: r3(Number.isFinite(Number(tool.z)) ? Number(tool.z) : 0),
    height: r3(clamp(
      Number.isFinite(Number(tool.height)) ? Number(tool.height) : DEFAULT_MOUNTAIN_HEIGHT,
      MOUNTAIN_HEIGHT_MIN, MOUNTAIN_HEIGHT_MAX,
    )),
    landform,
    canyonGap: landform === 'canyon' ? mountainCanyonGapOf(tool.canyonGap) : null,
    rocks: mountainRocksOf(tool.rocks, landform),
    seed: mountainSeedOf(tool.seed),
    cuts,
  };
}

/** 新旧多边形是否只差整体平移（顶点数相同、每个顶点位移一致，容差 1e-6）；是则返回 [dx, dy]，否则 null。 */
function mountainTranslationShift(oldPolygon, newPolygon) {
  if (!Array.isArray(oldPolygon) || !Array.isArray(newPolygon)) return null;
  if (oldPolygon.length !== newPolygon.length || oldPolygon.length < 3) return null;
  const dx = Number(newPolygon[0][0]) - Number(oldPolygon[0][0]);
  const dy = Number(newPolygon[0][1]) - Number(oldPolygon[0][1]);
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  for (let i = 0; i < oldPolygon.length; i += 1) {
    const ox = Number(oldPolygon[i][0]);
    const oy = Number(oldPolygon[i][1]);
    const nx = Number(newPolygon[i][0]);
    const ny = Number(newPolygon[i][1]);
    if (![ox, oy, nx, ny].every(Number.isFinite)) return null;
    if (Math.abs(nx - ox - dx) > 1e-6 || Math.abs(ny - oy - dy) > 1e-6) return null;
  }
  return [r3(dx), r3(dy)];
}

function mountainStatsOf(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    blocks: Number(src.blocks) || 0,
    rocks: Number(src.rocks) || 0,
    scree: Number(src.scree) || 0,
    verts: Number(src.verts) || 0,
    tris: Number(src.tris) || 0,
    collisionVerts: Number(src.collisionVerts) || 0,
    collisionTris: Number(src.collisionTris) || 0,
    cuts: Number(src.cuts) || 0,
  };
}

/** 复用现有 shape 的生成结果（输入指纹相同 / 只翻定稿标记）：不重新生成，保证同输入逐字节一致。 */
function mountainPartCopy(existing, input, finalized) {
  const srcMountain = existing.mountain && typeof existing.mountain === 'object' ? existing.mountain : {};
  const aabb = Array.isArray(existing.aabb) ? existing.aabb.slice(0, 6) : [0, 0, 0, 0, 0, input.baseZ];
  return part('body', 'mountain', aabb, null, {
    polygon: input.polygon.map((p) => [p[0], p[1]]),
    mesh: {
      v: existing.mesh.v.map((q) => [Number(q[0]), Number(q[1]), Number(q[2])]),
      t: existing.mesh.t.map((tri) => tri.slice()),
    },
    collision: {
      v: existing.collision.v.map((q) => [Number(q[0]), Number(q[1]), Number(q[2])]),
      t: existing.collision.t.map((tri) => tri.slice()),
    },
    plan: existing.plan.map((q) => [Number(q[0]), Number(q[1])]),
    mountain: {
      landform: input.landform,
      height: input.height,
      seed: input.seed,
      finalized,
      rocks: { count: input.rocks.count, size: input.rocks.size },
      canyonGap: input.canyonGap,
      cuts: input.cuts,
      baseZ: r3(input.baseZ),
      top: r3(Number.isFinite(Number(srcMountain.top)) ? Number(srcMountain.top) : input.baseZ),
      paramsHash: mountainParamsHashOf(input),
      stats: mountainStatsOf(srcMountain.stats),
      problems: Array.isArray(srcMountain.problems) ? srcMountain.problems.map((msg) => String(msg)) : [],
    },
  });
}

/** 定稿后整体平移：把现有 shape 的 mesh / collision / plan 平移同样的 (dx, dy, dz)，不重新生成。 */
function mountainPartShifted(existing, input, dx, dy, dz) {
  const srcMountain = existing.mountain && typeof existing.mountain === 'object' ? existing.mountain : {};
  const shift = [dx, dy, dz];
  const moveV = (list) => (Array.isArray(list) ? list : []).map((q) => [
    r3(Number(q[0]) + shift[0]), r3(Number(q[1]) + shift[1]), r3(Number(q[2]) + shift[2]),
  ]);
  const movePlan = (list) => (Array.isArray(list) ? list : []).map((q) => [
    r3(Number(q[0]) + shift[0]), r3(Number(q[1]) + shift[1]),
  ]);
  const aabbSrc = Array.isArray(existing.aabb) ? existing.aabb : [0, 0, 0, 0, 0, input.baseZ];
  const aabb = [
    r3(Number(aabbSrc[0]) + shift[0]), r3(Number(aabbSrc[1]) + shift[0]),
    r3(Number(aabbSrc[2]) + shift[1]), r3(Number(aabbSrc[3]) + shift[1]),
    r3(Number(aabbSrc[4]) + shift[2]), r3(Number(aabbSrc[5]) + shift[2]),
  ];
  return part('body', 'mountain', aabb, null, {
    polygon: input.polygon.map((p) => [p[0], p[1]]),
    mesh: { v: moveV(existing.mesh.v), t: existing.mesh.t.map((tri) => tri.slice()) },
    collision: { v: moveV(existing.collision.v), t: existing.collision.t.map((tri) => tri.slice()) },
    plan: movePlan(existing.plan),
    mountain: {
      landform: input.landform,
      height: input.height,
      seed: input.seed,
      finalized: true,
      rocks: { count: input.rocks.count, size: input.rocks.size },
      canyonGap: input.canyonGap,
      cuts: input.cuts,
      baseZ: r3(input.baseZ),
      top: r3((Number.isFinite(Number(srcMountain.top)) ? Number(srcMountain.top) : input.baseZ) + shift[2]),
      paramsHash: mountainParamsHashOf(input),
      stats: mountainStatsOf(srcMountain.stats),
      problems: Array.isArray(srcMountain.problems) ? srcMountain.problems.map((msg) => String(msg)) : [],
    },
  });
}

/** 调生成器（纯函数、确定性）：坐标统一四舍五入到 3 位小数，拓扑按索引共享。 */
function mountainPartGenerated(input, tool) {
  const result = generateMountain({
    polygon: input.polygon,
    baseZ: input.baseZ,
    height: input.height,
    landform: input.landform,
    canyonGap: input.canyonGap,
    rocks: input.rocks,
    seed: input.seed,
    cuts: input.cuts,
  }, MOUNTAIN_PARTS);
  const roundV = (list) => (Array.isArray(list) ? list : [])
    .map((q) => [r3(Number(q[0])), r3(Number(q[1])), r3(Number(q[2]))]);
  const roundT = (list) => (Array.isArray(list) ? list : [])
    .map((tri) => (Array.isArray(tri) ? tri.map((index) => Number(index)) : []));
  const planSrc = Array.isArray(result.plan) ? result.plan : [];
  const plan = planSrc.map((q) => [r3(Number(q[0])), r3(Number(q[1]))]);
  const aabbSrc = Array.isArray(result.aabb) && result.aabb.length >= 6
    ? result.aabb.slice(0, 6)
    : [0, 0, 0, 0, 0, input.baseZ];
  const aabb = aabbSrc.map((value) => r3(Number.isFinite(Number(value)) ? Number(value) : 0));
  const topRaw = Number(result.top);
  return part('body', 'mountain', aabb, null, {
    polygon: input.polygon.map((p) => [p[0], p[1]]),
    mesh: { v: roundV(result.mesh && result.mesh.v), t: roundT(result.mesh && result.mesh.t) },
    collision: { v: roundV(result.collision && result.collision.v), t: roundT(result.collision && result.collision.t) },
    plan,
    mountain: {
      landform: input.landform,
      height: input.height,
      seed: input.seed,
      finalized: tool.finalized === true,
      rocks: { count: input.rocks.count, size: input.rocks.size },
      canyonGap: input.canyonGap,
      cuts: input.cuts,
      baseZ: r3(input.baseZ),
      top: r3(Number.isFinite(topRaw) ? topRaw : input.baseZ),
      paramsHash: mountainParamsHashOf(input),
      stats: mountainStatsOf(result.stats),
      problems: (Array.isArray(result.problems) ? result.problems : []).map((msg) => String(msg)),
    },
  });
}

/** 山体：恰好一条 kind=mountain 的 shape 部件（生成器产物 + 碰撞代理 + 2D 外轮廓 + 参数摘要）。 */
function mountainPart(doc, tool) {
  normalizeMountainTool(tool);
  const cuts = mountainCutsFor(doc, tool);
  const input = mountainGenInputOf(tool, cuts);
  if (input.polygon.length < 3) return null;
  const finalized = tool.finalized === true;
  const existing = (((doc || {}).birdseye || {}).shapes || []).find((shape) => shape
    && shape.tool === tool.id && shape.kind === 'mountain'
    && shape.mesh && Array.isArray(shape.mesh.v) && Array.isArray(shape.mesh.t)
    && shape.collision && Array.isArray(shape.collision.v) && Array.isArray(shape.collision.t)
    && Array.isArray(shape.plan) && Array.isArray(shape.aabb) && shape.aabb.length >= 6
    && shape.mountain && typeof shape.mountain === 'object');
  if (existing) {
    // 输入完全没变且不是「取消定稿」：直接复用（同输入逐字节一致）；取消定稿会按当前参数重算一遍。
    const unfreezing = existing.mountain.finalized === true && !finalized;
    if (!unfreezing && existing.mountain.paramsHash === mountainParamsHashOf(input)) {
      return mountainPartCopy(existing, input, finalized);
    }
    // 定稿后整体平移仍然生效：只平移现有生成结果（其余参数与剔除集合不变才走这条路，否则重算）。
    if (finalized && existing.mountain.finalized === true) {
      const shift = mountainTranslationShift(existing.polygon, input.polygon);
      const sameOthers = existing.mountain.seed === input.seed
        && existing.mountain.landform === input.landform
        && existing.mountain.height === input.height
        && existing.mountain.canyonGap === input.canyonGap
        && existing.mountain.rocks
        && existing.mountain.rocks.count === input.rocks.count
        && existing.mountain.rocks.size === input.rocks.size
        && canonicalStringify(Array.isArray(existing.mountain.cuts) ? existing.mountain.cuts : [])
          === canonicalStringify(input.cuts);
      if (shift && sameOthers) {
        const dz = r3(input.baseZ - (Number(existing.mountain.baseZ) || 0));
        return mountainPartShifted(existing, input, shift[0], shift[1], dz);
      }
    }
  }
  return mountainPartGenerated(input, tool);
}

function buildToolPartsRaw(doc, tool) {
  if (!tool) return [];
  // 宿主墙被隐藏：挂在它上面的门窗 / 窄檐一起不物化（宿主关系保留，显示墙时一起回来）。
  if ((isOpener(tool) || tool.type === 'ledge') && hostSideUnavailable(doc, tool)) return [];
  if (tool.type === 'room') {
    const parts = localAdjustmentsOf(tool).length ? localAdjustedFloorParts(tool) : [planFloorPart(tool)];
    parts.push(...roomWallParts(doc, tool));
    return addLocalObbWallParts(doc, tool, addLocalTiltWallParts(doc, tool, addLocalRaiseWallCaps(doc, tool, parts)));
  }
  if (tool.type === 'corridor') {
    return [...corridorFloorParts(tool), ...corridorWallParts(doc, tool)];
  }
  if (tool.type === 'polyroom') {
    return addLocalObbWallParts(doc, tool, addLocalTiltWallParts(doc, tool, addLocalRaiseWallCaps(doc, tool,
      [...polyRoomFloorParts(tool), ...polyRoomWallParts(doc, tool)])));
  }
  if (tool.type === 'platform') {
    // 没有墙的房间：只有一块地面，顶面 = z，底 = z − 板厚；转过角度时出带朝向整板。
    return localAdjustmentsOf(tool).length ? localAdjustedFloorParts(tool) : [planFloorPart(tool)];
  }
  if (tool.type === 'polyplatform') {
    // 任意角度轮廓的地面：与自定义房间同一套网格 / 切片分解，但不生成墙。
    return polyRoomFloorParts(tool);
  }
  if (tool.type === 'mountain') {
    const item = mountainPart(doc, tool);
    return item ? [item] : [];
  }
  if (tool.type === 'wall') {
    return standaloneWallParts(doc, tool);
  }
  if (tool.type === 'railing') {
    const side = wallSides(tool)[0];
    return side ? railingPartsForSide(side, 'railing:main', {
      height: tool.height, thickness: tool.thickness,
    }) : [];
  }
  if (tool.type === 'door') {
    return [doorPart(doc, tool)];
  }
  // 可交互门只断墙开洞、不物化门板（洞里是空的；洞口由落点 params 派生）。
  if (tool.type === MECH_DOOR_TYPE) return [];
  if (tool.type === 'cylinder') {
    return [cylinderPart(tool)];
  }
  if (tool.type === 'ledge') {
    const item = ledgePart(doc, tool);
    return item ? [item] : [];
  }
  if (tool.type === 'bridge' || tool.type === 'brokenbridge') {
    return spanParts(tool);
  }
  if (tool.type === 'porch') {
    return porchParts(doc, tool);
  }
  if (tool.type === 'window') {
    const item = windowPart(doc, tool);
    return item ? [item] : [];
  }
  if (tool.type === 'cone') {
    return [conePart(tool)];
  }
  if (tool.type === 'cube') {
    return [cubePart(tool)];
  }
  if (tool.type === 'stair') {
    return stairParts(tool);
  }
  if (tool.type === 'deck') {
    return deckParts(tool);
  }
  if (tool.type === 'cut') {
    // 山体缺口（3b-3a）：width / height 是平面尺寸 → 水平薄片（宽 × 深 × 0.04）；
    // 其它剔除（墙 / 栏杆 / 地板）照旧 cutPanelObb，返回逐值不变。
    const hostTool = tool.host && tool.host.tool ? findTool(doc, tool.host.tool) : null;
    const obb = isMountainCutTool(tool, hostTool) ? mountainCutPanelObb(tool) : cutPanelObb(tool);
    if (!obb) return [];
    return [part('panel', 'cut', obbAabb(obb), obb)];
  }
  return [];
}

/**
 * 参数 → 原始件之后，再过一遍「剔除」：墙 / 栏杆件被墙面剔除按自己平面切分，
 * 房间类型四件与装饰·平台的地板件被地板剔除按平面切分。
 * 没有剔除工具时直接返回原始件（老工程的件 / key / 几何逐值不变）。
 */
export function buildToolParts(doc, tool) {
  const parts = buildToolPartsRaw(doc, tool);
  if (!tool || !Array.isArray(parts) || !parts.length) return parts;
  let out = parts;
  // 山体剔除已经在生成器里做完了（buildToolPartsRaw 传 cuts 进去），不再过一遍通用 applyCutTools。
  if (tool.type !== 'cut' && tool.type !== 'mountain') {
    const cuts = toolsOf(doc).filter((item) => item && item.type === CUT_KIND && isCutTool(item));
    // 地板剔除（plane: 'floor'）只切房间类型四件 + 装饰·平台的地板件；绑定宿主的剔除只切它自己的地板。
    const applicable = cuts.filter((cut) => {
      if (!isFloorCutTool(cut)) return true;
      if (!CUT_FLOOR_OWNER_TYPES.includes(tool.type)) return false;
      const hostId = cut.host && cut.host.tool;
      return !hostId || hostId === tool.id;
    });
    out = applicable.length ? applyCutTools(applicable, parts, { ownerId: tool.id }) : parts;
  }
  // 房间 / 平台任意方向转（2026-12-19）：在剔除之后的 parts 出口做刚体变换。
  // 四类工具：pitch / roll 非 0 时绕自身 3D 包围盒中心转；被带挂件（门窗 / 窄檐 / 装饰 / 剔除…）：
  // 沿 host 链找到带倾斜的祖先宿主，套同一个 Q 绕祖先 pivot 转。没有 tilt 时原样返回（旧路径逐值不变）。
  const transforms = roomTiltTransformsOf(doc, tool);
  const localShift = localTranslationForHosted(doc, tool);
  if (localShift) out = out.map((item) => shiftPartByVec(item, localShift));
  const localTilt = localTiltForHosted(doc, tool);
  if (localTilt) out = out.map((item) => shearPartBy(item, localTilt, Number(tool.z) || 0));
  if (transforms.length) out = applyTiltTransformsToParts(out, transforms);
  return out;
}

/** 从 shapes[] 反推门的位置 / 朝向；带 obb 的门优先用 obb。 */
function adoptDoorShape(door, shape) {
  if (shape.obb) {
    const [u] = obbAxes(shape.obb);
    door.center = [r3(shape.obb.center[0]), r3(shape.obb.center[1])];
    door.z = r3(shape.aabb[4]);
    door.axis = Math.abs(u[0]) >= Math.abs(u[1]) ? 'x' : 'y';
    door.thickness = r3(shape.obb.size[1]);
    return;
  }
  door.center = [r3((shape.aabb[0] + shape.aabb[1]) / 2), r3((shape.aabb[2] + shape.aabb[3]) / 2)];
  door.z = r3(shape.aabb[4]);
  door.axis = (shape.aabb[1] - shape.aabb[0]) >= (shape.aabb[3] - shape.aabb[2]) ? 'x' : 'y';
  door.thickness = r3(Math.min(shape.aabb[1] - shape.aabb[0], shape.aabb[3] - shape.aabb[2]));
}

/** 宿主某一段消失（D1 §9.3.4）：门窗退化为自由摆放、窄檐退化为自由放置；保留 center / axis，不静默丢数据。 */
function downgradeToFree(doc, tool) {
  if (tool.type === 'door') {
    // 自由门按现有门板回填位置 / 朝向（老口径不变）
    const shape = (((doc || {}).birdseye || {}).shapes || []).find((item) => item && item.tool === tool.id);
    if (shape) adoptDoorShape(tool, shape);
  }
  tool.host = null;
}

/**
 * 门窗 / 窄檐的宿主同步（原 ensureDoorHost 泛化）：宿主段没了 → 退化为自由摆放。
 * 注意：窄檐的 thickness 是**板厚**，不跟宿主墙厚走。
 */
function ensureOpeningHost(doc, tool) {
  if (!tool.host) return;
  const side = findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0);
  if (!side) {
    downgradeToFree(doc, tool);
    return;
  }
  tool.z = side.z;
  if (tool.type === 'ledge') return;
  // 可交互门的门厚 / 门高是落点 params 派生的，不跟墙厚走、也不在这里裁剪。
  if (tool.type === MECH_DOOR_TYPE) return;
  tool.thickness = side.thickness;
  if (tool.type === 'window') {
    // D5：窗高夹到「墙高 − 窗台高」
    const bottom = Math.max(0, Number(tool.sill) || 0);
    tool.sill = r3(clamp(bottom, 0, Math.max(0, side.height - 0.3)));
    tool.height = r3(clamp(Number(tool.height) || DEFAULT_WINDOW_HEIGHT, 0.3, Math.max(0.3, side.height - tool.sill)));
    return;
  }
  if (Number(tool.height) > side.height) tool.height = r3(side.height);
}

/**
 * 把一条工具参数同步到 shapes[]。按 part key 复用 shape id，
 * 这样墙从一段变两段时，第一段 / 门板等已有 id 不会跳。
 */
export function materializeTool(doc, tool) {
  if (!doc || !tool) return [];
  if (!doc.birdseye) doc.birdseye = { shapes: [], markers: [] };
  if (!Array.isArray(doc.birdseye.shapes)) doc.birdseye.shapes = [];
  if (!Array.isArray(doc.birdseye.tools)) doc.birdseye.tools = [];
  if (isOpener(tool) || tool.type === 'ledge') ensureOpeningHost(doc, tool);
  // 可交互门：宽高厚度从落点 params 派生，落点 pos / yaw 从门（墙上的洞）派生。
  if (tool.type === MECH_DOOR_TYPE) syncMechDoor(doc, tool);
  const parts = buildToolParts(doc, tool).filter(Boolean);
  const shapes = doc.birdseye.shapes;
  const existing = shapes.filter((shape) => shape && shape.tool === tool.id);
  const byKey = new Map();
  for (const shape of existing) {
    if (shape.part && !byKey.has(shape.part)) byKey.set(shape.part, shape);
  }
  const keep = new Set();
  const refs = [];
  for (const item of parts) {
    keep.add(item.key);
    // obb 构件：aabb 由 obb 的世界包围盒推出；rot 保持 0（0/90/180/270 语义不变）。
    const aabb = item.obb ? obbAabb(item.obb) : item.aabb;
    let shape = byKey.get(item.key);
    if (!shape) {
      shape = {
        id: nextShapeId(doc),
        areaId: tool.areaId || '',
        kind: item.kind,
        aabb,
        rot: 0,
        note: '',
        group: toolGroup(tool.id),
        tool: tool.id,
        part: item.key,
      };
      shapes.push(shape);
    } else {
      shape.kind = item.kind;
      shape.aabb = aabb;
      shape.group = toolGroup(tool.id);
      shape.tool = tool.id;
      shape.areaId = tool.areaId || shape.areaId || '';
    }
    if (item.obb) {
      shape.obb = item.obb;
      shape.rot = 0;
    } else if (shape.obb) {
      // 部件不再带 obb：清掉旧残留，别让 2D / 3D 继续按旋转盒画。
      delete shape.obb;
    }
    // 楼梯每段的实际踏步级数（2026-12-17）：UE NumberOfSteps 与工作台 3D 预览共用。
    if (Number.isFinite(Number(item.stairSteps)) && Number(item.stairSteps) > 0) {
      shape.stairSteps = Math.round(Number(item.stairSteps));
    } else if ('stairSteps' in shape) {
      delete shape.stairSteps;
    }
    // 山体（3b 重做）：底面多边形随 shape 走；旧「斜坡收边」slope 字段退役，不再写入（残留一并清掉）。
    if (Array.isArray(item.polygon) && item.polygon.length >= 3) {
      shape.polygon = item.polygon.map((p) => [Number(p[0]), Number(p[1])]);
    } else if ('polygon' in shape) {
      delete shape.polygon;
    }
    if ('slope' in shape) delete shape.slope;
    // 山体碰撞代理 / 生成摘要（含 problems）落到 shape，buildModel 原样透传。
    if (item.collision && Array.isArray(item.collision.v) && Array.isArray(item.collision.t)) {
      shape.collision = {
        v: item.collision.v.map((p) => [Number(p[0]), Number(p[1]), Number(p[2])]),
        t: item.collision.t.map((tri) => tri.map(Number)),
      };
    } else if ('collision' in shape) {
      delete shape.collision;
    }
    if (item.mountain && typeof item.mountain === 'object') {
      shape.mountain = JSON.parse(JSON.stringify(item.mountain));
    } else if ('mountain' in shape) {
      delete shape.mountain;
    }
    // 2026-12-26：贴合轮廓的地面 / 局部调整后的连接面用三角网格（工作台 2D / 3D 与构建包共用）。
    if (item.mesh && Array.isArray(item.mesh.v) && Array.isArray(item.mesh.t)) {
      shape.mesh = {
        v: item.mesh.v.map((p) => [Number(p[0]), Number(p[1]), Number(p[2])]),
        t: item.mesh.t.map((tri) => tri.map(Number)),
      };
    } else if ('mesh' in shape) {
      delete shape.mesh;
    }
    if (Array.isArray(item.plan) && item.plan.length >= 3) {
      shape.plan = item.plan.map((p) => [Number(p[0]), Number(p[1])]);
    } else if ('plan' in shape) {
      delete shape.plan;
    }
    refs.push(shape);
  }
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    const shape = shapes[i];
    if (shape && shape.tool === tool.id && !keep.has(shape.part)) shapes.splice(i, 1);
  }
  return refs;
}

export function materializeToolAndHosted(doc, toolId) {
  const tool = findTool(doc, toolId);
  if (!tool) return [];
  const refs = materializeTool(doc, tool);
  // D1：四类宿主下级一起重算（门 / 门廊 / 窗户 / 窄檐）
  for (const item of hostedTools(doc, toolId)) materializeTool(doc, item);
  return refs;
}

export function materializeAll(doc) {
  for (const tool of toolsOf(doc)) materializeTool(doc, tool);
}

/**
 * 工作台 3D 预览用的天花板（只在房间属性勾了「显示天花板」时出现）。
 * 口径对齐 scripts/build_package.py 的 ceiling_primitives：每间 room / polyroom 一块，
 * 底 = z + wallHeight、厚 0.2 m（向上）；矩形房间带自身 yaw / tilt，自定义房间取外接矩形。
 * 只供渲染，不写进 birdseye.shapes，也不进构建包 / UE。
 */
export function ceilingPreviewShapes(model) {
  const tools = Array.isArray(model && model.tools) ? model.tools : [];
  const shapes = Array.isArray(model && model.shapes) ? model.shapes : [];
  const out = [];
  const ceilingThickness = 0.2;
  for (const tool of tools) {
    if (!showCeilingOf(tool)) continue;
    const z = Number(tool.z) || 0;
    const wallHeight = Number(tool.wallHeight);
    if (!(Number.isFinite(wallHeight) && wallHeight > 0)) continue;
    // 2026-12-26：局部调整过的房间——天花板 = 地面（含连接面）同形、整体抬高 wallHeight，
    // 不再用原来的外接方框。预览只读地面网格，不写 shapes / 构建包。
    if (localAdjustmentsOf(tool).length) {
      const floorParts = localAdjustedFloorParts(tool);
      const inPlan = (x, y, poly) => {
        let hit = false;
        for (let i = 0; i < poly.length; i += 1) {
          const xi = poly[i][0]; const yi = poly[i][1];
          const xj = poly[(i + 1) % poly.length][0]; const yj = poly[(i + 1) % poly.length][1];
          if (((yi > y) !== (yj > y)) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
        }
        return hit;
      };
      const topParts = floorParts.filter((fp) => fp.mesh && !String(fp.key || '').startsWith('floor:link:')
        && Array.isArray(fp.plan) && fp.plan.length >= 3)
        .map((fp) => ({ plan: fp.plan, zmax: Math.max(...fp.mesh.v.map((p) => p[2])) }));
      const cv = [];
      const ct = [];
      for (const fp of floorParts) {
        if (!fp.mesh) continue;
        const isLink = String(fp.key || '').startsWith('floor:link:');
        for (const tri of fp.mesh.t) {
          const a = fp.mesh.v[tri[0]];
          const b = fp.mesh.v[tri[1]];
          const c = fp.mesh.v[tri[2]];
          const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
          // 原地面 / 抬高面只取朝上的顶面三角；连接面（竖直或斜坡）整面复制。
          if (!isLink && nz <= 1e-9) continue;
          if (isLink && nz > 1e-9) {
            const cx = (a[0] + b[0] + c[0]) / 3; const cy = (a[1] + b[1] + c[1]) / 3;
            const cz = (a[2] + b[2] + c[2]) / 3;
            if (topParts.some((tp) => tp.zmax > cz + 1e-6 && inPlan(cx, cy, tp.plan))) continue;
          }
          const base = cv.length;
          cv.push([a[0], a[1], r3(a[2] + wallHeight)], [b[0], b[1], r3(b[2] + wallHeight)],
            [c[0], c[1], r3(c[2] + wallHeight)]);
          ct.push([base, base + 1, base + 2]);
          const top = cv.length;
          cv.push([a[0], a[1], r3(a[2] + wallHeight + 0.2)], [b[0], b[1], r3(b[2] + wallHeight + 0.2)],
            [c[0], c[1], r3(c[2] + wallHeight + 0.2)]);
          ct.push([top, top + 2, top + 1]);
        }
      }
      if (ct.length) {
        let item = { mesh: { v: cv, t: ct }, aabb: meshAabb({ v: cv, t: ct }) };
        if (roomTilted(tool)) {
          const transforms = roomTiltTransformsOf({ birdseye: { tools: [tool] } }, tool);
          item = applyTiltTransformsToParts([item], transforms)[0] || item;
        }
        const roomShape = shapes.find((shape) => shape && shape.tool === tool.id);
        out.push({
          id: `CEIL_${tool.id}`,
          kind: 'ceiling',
          tool: tool.id,
          areaId: tool.areaId || (roomShape && roomShape.areaId) || '',
          levelIndex: roomShape && Number.isInteger(roomShape.levelIndex) ? roomShape.levelIndex : 0,
          aabb: item.aabb,
          mesh: item.mesh,
        });
        continue;
      }
    }
    const bottom = r3(z + wallHeight);
    const top = r3(bottom + ceilingThickness);
    if (!(top > bottom)) continue;
    let box = null;
    let obb = null;
    if (tool.type === 'room') {
      const fp = Array.isArray(tool.footprint) && tool.footprint.length === 4
        && tool.footprint.every((value) => Number.isFinite(Number(value)))
        && Number(tool.footprint[0]) < Number(tool.footprint[1])
        && Number(tool.footprint[2]) < Number(tool.footprint[3]);
      const hasCenterBox = Array.isArray(tool.center) && tool.center.length >= 2
        && Number.isFinite(Number(tool.center[0])) && Number.isFinite(Number(tool.center[1]))
        && Number.isFinite(Number(tool.width)) && Number.isFinite(Number(tool.depth))
        && Number(tool.width) > 0 && Number(tool.depth) > 0;
      const rawYaw = Number(tool.yaw);
      const yaw = Number.isFinite(rawYaw) ? normDeg(rawYaw) : 0;
      const cx = hasCenterBox ? Number(tool.center[0]) : (fp ? (Number(tool.footprint[0]) + Number(tool.footprint[1])) / 2 : 0);
      const cy = hasCenterBox ? Number(tool.center[1]) : (fp ? (Number(tool.footprint[2]) + Number(tool.footprint[3])) / 2 : 0);
      const width = hasCenterBox ? Number(tool.width) : (fp ? Number(tool.footprint[1]) - Number(tool.footprint[0]) : 0);
      const depth = hasCenterBox ? Number(tool.depth) : (fp ? Number(tool.footprint[3]) - Number(tool.footprint[2]) : 0);
      const useCenterBox = hasCenterBox && (roomTilted(tool) || Math.abs(yaw) > 1e-9);
      if (useCenterBox) {
        if (roomTilted(tool)) {
          box = [r3(cx - width / 2), r3(cx + width / 2), r3(cy - depth / 2), r3(cy + depth / 2), bottom, top];
        } else {
          const rad = yaw * Math.PI / 180;
          const hx = Math.abs(Math.cos(rad)) * width / 2 + Math.abs(Math.sin(rad)) * depth / 2;
          const hy = Math.abs(Math.sin(rad)) * width / 2 + Math.abs(Math.cos(rad)) * depth / 2;
          box = [r3(cx - hx), r3(cx + hx), r3(cy - hy), r3(cy + hy), bottom, top];
        }
        obb = makeObb({
          center: [cx, cy, (bottom + top) / 2],
          size: [width, depth, ceilingThickness],
          yaw, pitch: 0, roll: 0, pitchLimit: 180,
        });
      } else if (fp) {
        box = [r3(tool.footprint[0]), r3(tool.footprint[1]), r3(tool.footprint[2]), r3(tool.footprint[3]), bottom, top];
      } else if (hasCenterBox) {
        box = [r3(cx - width / 2), r3(cx + width / 2), r3(cy - depth / 2), r3(cy + depth / 2), bottom, top];
      }
    } else {
      const pts = (Array.isArray(tool.polygon) ? tool.polygon : [])
        .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
        .map((p) => [Number(p[0]), Number(p[1])]);
      if (pts.length >= 3) {
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const x0 = Math.min(...xs); const x1 = Math.max(...xs);
        const y0 = Math.min(...ys); const y1 = Math.max(...ys);
        if (x1 > x0 && y1 > y0) box = [r3(x0), r3(x1), r3(y0), r3(y1), bottom, top];
      }
    }
    if (!box || !box.every((value) => Number.isFinite(value))) continue;
    let item = { aabb: box };
    if (obb) item.obb = obb;
    if (roomTilted(tool)) {
      const transforms = roomTiltTransformsOf({ birdseye: { tools: [tool] } }, tool);
      item = applyTiltTransformsToParts([item], transforms)[0] || item;
    }
    const roomShape = shapes.find((shape) => shape && shape.tool === tool.id);
    const itemObb = item.obb ? { ...item.obb } : null;
    if (itemObb && Math.abs(Number(itemObb.roll) || 0) < 1e-9) delete itemObb.roll;
    out.push({
      id: `CEIL_${tool.id}`,
      kind: 'ceiling',
      tool: tool.id,
      areaId: tool.areaId || (roomShape && roomShape.areaId) || '',
      levelIndex: roomShape && Number.isInteger(roomShape.levelIndex) ? roomShape.levelIndex : 0,
      aabb: item.aabb,
      ...(itemObb ? { obb: itemObb } : {}),
    });
  }
  return out;
}

/**
 * 工具变更后重算「受影响的邻居」（req1 §9.3.4）：房间互切 / 通道 / 桥的通行带都可能动到别的墙，
 * 这里统一走 materializeAll（与老 materializeCorridorAffected 同实现）。
 */
export function materializeNeighborsAffected(doc) {
  materializeAll(doc);
}

/** 旧名别名（T3 改名，调用点与测试不用改）。 */
export const materializeCorridorAffected = materializeNeighborsAffected;

/**
 * 设置房间 / 平台的倾斜（pitch）与翻滚（roll），单位度（2026-12-19「方向可任意转」）。
 * - 只接受四类工具：room / polyroom / platform / polyplatform（其它类型 → { ok:false, reason }，不动数据）；
 * - 数值归一到 (-180, 180]；为 0 的轴删字段（老数据保持干净）；
 * - 只给 pitch 或只给 roll 时，另一个轴保留当前值；
 * - 成功后整份文档重新物化（materializeAll）：宿主自己的所有 part + 挂在它上面的
 *   门窗 / 窄檐 / 装饰 / 剔除等被带挂件一起重建、继承倾斜。
 */
export function setRoomTilt(doc, id, angles = {}) {
  const tool = findTool(doc, id);
  if (!tool) return fail('没有这个工具');
  if (!isRoomTiltTool(tool)) return fail('只有房间 / 平台可以倾斜（room / polyroom / platform / polyplatform）');
  if (!angles || typeof angles !== 'object' || Array.isArray(angles)) return fail('角度无效');
  const cur = roomTiltOf(tool);
  const next = { pitch: cur.pitch, roll: cur.roll };
  for (const axis of ['pitch', 'roll']) {
    if (!(axis in angles) || angles[axis] === undefined) continue;
    const raw = angles[axis];
    if (raw === null || raw === '' || typeof raw === 'boolean') return fail('不是有效角度');
    const value = Number(raw);
    if (!Number.isFinite(value)) return fail('不是有效角度');
    next[axis] = normDeg(value);
  }
  // 内容标记跟随倾斜：用旧几何（含旧 tilt）判断带内 markers，写新角度后按 Q新·Q旧ᵀ 绕旧 pivot 做相对刚体旋转。
  // （tool 会被原地改，所以先留一份旧副本；facing 不因倾斜改变。）
  const oldTool = JSON.parse(JSON.stringify(tool));
  const followedMarkers = markersInTool(doc, tool);
  for (const axis of ['pitch', 'roll']) {
    if (next[axis] === 0) delete tool[axis];
    else tool[axis] = next[axis];
  }
  if (followedMarkers.length) rotateMarkersByTilt(followedMarkers, oldTool, tool);
  materializeAll(doc);
  const current = roomTiltOf(tool);
  const shapes = (((doc || {}).birdseye || {}).shapes || []).filter((shape) => shape && shape.tool === id);
  return { ok: true, tool, pitch: current.pitch, roll: current.roll, refs: shapes };
}

/** 只改一个轴：axis = 'pitch' | 'roll'。其余同 setRoomTilt。 */
export function setRoomTiltAxis(doc, id, axis, value) {
  if (axis !== 'pitch' && axis !== 'roll') return fail('未知旋转轴');
  return setRoomTilt(doc, id, { [axis]: value });
}

function removeShapesOfTool(doc, id) {
  const shapes = ((doc || {}).birdseye || {}).shapes || [];
  let removed = 0;
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    if (shapes[i] && shapes[i].tool === id) {
      shapes.splice(i, 1);
      removed += 1;
    }
  }
  return removed;
}

export function removeTool(doc, id) {
  const tool = findTool(doc, id);
  if (!tool) return { ok: false, removedTools: 0, removedShapes: 0 };
  // 四类宿主被删：先按此刻的几何取出落在它里面的内容标记，最后一起删掉。
  const followedMarkers = isRoomTiltTool(tool) ? markersInTool(doc, tool) : [];
  let removedTools = 0;
  // 删掉剔除（或被删宿主上的剔除）要把被它挖掉的墙 / 栏杆按原参数补回来。
  let hadCut = tool.type === 'cut';
  // D1：删宿主工具 → 门 / 门廊 / 窗户 / 窄檐一起删（原「只门」扩到四类）
  const hosted = hostedTools(doc, id);
  // 门洞穿透：这扇门（或跟着宿主一起删的门 / 门廊）在别的房间墙上打出的洞，删完要合回去。
  const punchBefore = new Set();
  if (PUNCH_TYPES.includes(tool.type)) {
    for (const targetId of punchToolsOf(doc, tool)) punchBefore.add(targetId);
  }
  for (const item of hosted) {
    if (!PUNCH_TYPES.includes(item.type)) continue;
    for (const targetId of punchToolsOf(doc, item)) punchBefore.add(targetId);
  }
  for (const item of hosted) {
    // 可交互门被连带删掉时，它的机关落点一起删（删墙 → 门 + 落点一起走）。
    dropPairedPlacement(doc, item);
    removeShapesOfTool(doc, item.id);
    const tools = (doc.birdseye.tools || []);
    const index = tools.findIndex((entry) => entry.id === item.id);
    if (index >= 0) { tools.splice(index, 1); removedTools += 1; }
  }
  // 2026-12-12：挂在房间类型 / 通道 / 桥 / 窄檐上的装饰也一起删（宿主没了，装饰没地方站）。
  const mounted = cutHostTracks(tool.type) ? mountedDecorTree(doc, id) : [];
  if (mounted.some((item) => item && item.type === 'cut')) hadCut = true;
  for (const item of mounted) {
    removeShapesOfTool(doc, item.id);
    const tools = (doc.birdseye.tools || []);
    const index = tools.findIndex((entry) => entry.id === item.id);
    if (index >= 0) { tools.splice(index, 1); removedTools += 1; }
  }
  // 山体（3b-3b）：挂在山体上的剔除一并删除（工具 + shapes），doc 里不留孤儿；
  // 墙 / 栏杆 / 地板剔除的既有删除口径不变（走上面的 hosted / mounted）。
  const mountainCuts = mountainCutsForHost(doc, tool);
  if (mountainCuts.length) hadCut = true;
  for (const item of mountainCuts) {
    removeShapesOfTool(doc, item.id);
    const tools = (doc.birdseye.tools || []);
    const index = tools.findIndex((entry) => entry.id === item.id);
    if (index >= 0) { tools.splice(index, 1); removedTools += 1; }
  }
  let hostId = '';
  if (tool.host) hostId = tool.host.tool;
  // 删的是可交互门：配对的机关落点一起删。
  const removedPlacements = dropPairedPlacement(doc, tool);
  const removedShapes = removeShapesOfTool(doc, id);
  const tools = (doc.birdseye.tools || []);
  const index = tools.findIndex((item) => item.id === id);
  if (index >= 0) { tools.splice(index, 1); removedTools += 1; }
  // 删的是房间 / 通道 / 桥 / 窄檐：先摘掉再重算，否则被删工具的影响还在（互切 / 通行带）。
  if (NEIGHBOR_TYPES.includes(tool.type) || hadCut) materializeNeighborsAffected(doc);
  if (hostId && findTool(doc, hostId)) materializeTool(doc, findTool(doc, hostId));
  // 门洞穿透：删掉这扇门之后，之前被它打洞的房间墙要合回去。
  for (const targetId of punchBefore) {
    const target = findTool(doc, targetId);
    if (target) materializeTool(doc, target);
  }
  // 四类宿主删掉 → 落在它里面的内容标记一起删（原地 splice，别换数组引用）。
  let removedMarkers = 0;
  if (followedMarkers.length) {
    const list = (((doc || {}).birdseye || {}).markers);
    if (Array.isArray(list)) {
      const drop = new Set(followedMarkers);
      for (let i = list.length - 1; i >= 0; i -= 1) {
        if (drop.has(list[i])) { list.splice(i, 1); removedMarkers += 1; }
      }
    }
  }
  return {
    ok: true, removedTools, removedShapes, doors: hosted.length, decor: mounted.length, hostId,
    removedMarkers, removedPlacements,
  };
}

function insertTool(doc, tool) {
  if (!doc.birdseye) doc.birdseye = { shapes: [], markers: [] };
  if (!Array.isArray(doc.birdseye.tools)) doc.birdseye.tools = [];
  tool.id = nextToolId(doc);
  doc.birdseye.tools.push(tool);
  return tool;
}

// ---------------------------------------------------------------------------
// 吸附 / 断墙 / 合墙
// ---------------------------------------------------------------------------

function sideProjection(side, point) {
  const projection = frameProject(sideFrame(side), point);
  return {
    t: projection.t,
    along: projection.along,
    distance: projection.distance,
    center: projection.center,
    lineA: projection.lineA,
    lineB: projection.lineB,
  };
}

function existingOpenings(doc, side, excludeDoorId) {
  const list = [];
  // §9.3.4：门窗族一起算，避免门 / 门廊 / 窗互相压住（窄檐不占墙面，不参与）
  for (const item of openingsOn(doc, side.tool, side.side, side.seg)) {
    if (item.id === excludeDoorId) continue;
    list.push(openingOfOpening(item, side));
  }
  return list;
}

// 区间与返回值全部是「沿 u 的弧长」。
function freeGap(side, width, desiredCenter, doc, excludeDoorId) {
  const length = sideFrame(side).length;
  const margin = side.margin || 0.05;
  const lo = margin;
  const hi = length - margin;
  if (hi - lo < width + 0.02) return null;
  const blocked = existingOpenings(doc, side, excludeDoorId)
    .map((item) => [Math.max(lo, item.a - 0.05), Math.min(hi, item.b + 0.05)])
    .filter((item) => item[1] > item[0])
    .sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let cursor = lo;
  for (const [a, b] of blocked) {
    if (a > cursor + 0.02) gaps.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < hi - 0.02) gaps.push([cursor, hi]);
  const fits = gaps.filter(([a, b]) => b - a >= width + 0.02);
  if (!fits.length) return null;
  let best = null;
  for (const gap of fits) {
    const center = clamp(desiredCenter, gap[0] + width / 2, gap[1] - width / 2);
    const score = Math.abs(center - desiredCenter);
    if (!best || score < best.score) best = { center, score };
  }
  return best ? best.center : null;
}

export function findDoorHost(doc, center, options = {}) {
  const width = Number(options.width) || 1;
  const snap = Number(options.snap ?? HOST_SNAP);
  const excludeDoorId = options.excludeDoorId || '';
  let best = null;
  for (const tool of toolsOf(doc)) {
    if (!['room', 'corridor', 'wall', 'polyroom'].includes(tool.type)) continue;
    for (const side of hostSides(doc, tool)) {
      // 隐藏的墙不是落点：拖门过去要么挂到别的墙上，要么落成自由门。
      const key = wallKeyOf(side.side, side.seg);
      if (wallHidden(tool, key) || wallRailed(tool, key)) continue;
      const frame = sideFrame(side);
      const length = frame.length;
      if (length < width + side.margin * 2 + 0.02) continue;
      const projection = sideProjection(side, center);
      if (projection.distance > snap) continue;
      const desired = projection.along;
      const spot = freeGap(side, width, desired, doc, excludeDoorId);
      if (spot == null) continue;
      const t = clamp(length > EPS ? spot / length : 0, 0, 1);
      const score = projection.distance + Math.abs(spot - desired) * 0.25;
      if (!best || score < best.score) {
        const point = framePoint(frame, spot);
        best = {
          tool: tool.id,
          side: side.side,
          seg: side.seg,
          t,
          center: [point[0], point[1]],
          distance: projection.distance,
          score,
        };
      }
    }
  }
  return best;
}

/**
 * 贴墙吸附（TASK-059 §6.5）：复用 findDoorHost 的墙段投影（不新造口径），
 * 返回墙面落点 + 朝向（0 = +X、逆时针为正，即模型 +X 朝墙外/室内一侧）。
 * options = { width, snap }；吸不上返回 null（调用方不拦放置，校验器报 LIGHT_HOST_MISSING）。
 */
export function findWallMount(doc, center, options = {}) {
  const width = Number(options.width) || 0.2;
  const hit = findDoorHost(doc, center, { width, snap: options.snap });
  if (!hit) return null;
  const host = findTool(doc, hit.tool);
  const side = host
    ? hostSides(doc, host).find((item) => item.side === hit.side && Number(item.seg) === Number(hit.seg))
    : null;
  if (!side) return null;
  const frame = sideFrame(side);
  const thickness = Number(side.thickness) || 0;
  const lat = lateralOf(side, center);
  let dir = 1;
  if (Math.abs(lat) > 1e-6) {
    dir = lat > 0 ? 1 : -1;
  } else {
    const probe = [hit.center[0] + frame.v[0] * 0.3, hit.center[1] + frame.v[1] * 0.3];
    dir = hostContainsPoint(host, probe) ? 1 : -1;
  }
  const nx = frame.v[0] * dir;
  const ny = frame.v[1] * dir;
  const point = [
    Math.round((hit.center[0] + nx * (thickness / 2)) * 1000) / 1000,
    Math.round((hit.center[1] + ny * (thickness / 2)) * 1000) / 1000,
  ];
  const rot = Math.round((((Math.atan2(ny, nx) * 180) / Math.PI) % 360 + 360) % 360 * 100) / 100;
  return { ...hit, point, rot };
}

/** 点相对基线（frame 的 v 轴）的横向坐标：正 = 沿 +v 那一侧。 */
function lateralOf(side, point) {
  const frame = sideFrame(side);
  return (Number(point[0]) - Number(frame.origin[0])) * frame.v[0]
    + (Number(point[1]) - Number(frame.origin[1])) * frame.v[1];
}

/**
 * 落点是否在宿主工具的平面范围里：房间看足迹，自定义房间看多边形，通道看净宽带。
 * 装饰墙没有「内部」，恒 false（窄檐吸附时按远近判断）。
 */
function hostContainsPoint(host, point) {
  if (!host || !point) return false;
  const p = [Number(point[0]) || 0, Number(point[1]) || 0];
  if (host.type === 'room') {
    const box = planBoxOf(host);
    return box ? pointInPlanBox(box, p) : false;
  }
  if (host.type === 'polyroom' && Array.isArray(host.polygon) && host.polygon.length >= 3) {
    return pointInPolygon(p, host.polygon);
  }
  if (host.type === 'corridor' && Array.isArray(host.path) && host.path.length >= 2) {
    const half = Number(host.width) / 2;
    return corridorSegments(host.path).some((seg) => pointSegmentDistance(
      p, [Number(seg.a[0]), Number(seg.a[1])], [Number(seg.b[0]), Number(seg.b[1])],
    ) < half);
  }
  return false;
}

/**
 * 门廊顶板 / 窄檐的默认挑出方向（骨架里没有 out，落点正好压在墙中心线上时用它兜底）：
 * 往「远离宿主内部」的那一侧挑 —— 房间 / 自定义房间看足迹，通道看中心线，装饰墙不分正负。
 */
function outwardOfHost(doc, host, side, point) {
  if (!host) return 1;
  const frame = sideFrame(side);
  const probe = [Number(point[0]) + frame.v[0] * 0.3, Number(point[1]) + frame.v[1] * 0.3];
  return hostContainsPoint(host, probe) ? -1 : 1;
}

/**
 * 挑出方向：落点明确落在墙的某一侧就用那一侧，压在中线上就退回「远离宿主内部」。
 * 门廊 / 窄檐共用（D1 / D2）。
 */
function attachOutOf(doc, host, side, point) {
  const lat = lateralOf(side, point);
  if (Math.abs(lat) > Number(side.thickness) / 2 + 0.01) return lat > 0 ? 1 : -1;
  return outwardOfHost(doc, host, side, point);
}

export function attachDoor(doc, doorId, hostToolId, sideName, seg, t) {
  const door = findTool(doc, doorId);
  if (!isOpener(door)) return fail('不是门 / 门廊 / 窗户');
  const punchBefore = punchToolsOf(doc, door);
  const host = findTool(doc, hostToolId);
  if (!host) return fail('宿主不存在');
  const side = hostSides(doc, host).find((item) => item.side === sideName && Number(item.seg) === Number(seg || 0));
  if (!side) return fail('宿主没有这面墙');
  if (wallHidden(host, wallKeyOf(side.side, side.seg))) return fail('这面墙已隐藏：先显示墙体再挂门窗');
  if (wallRailed(host, wallKeyOf(side.side, side.seg))) return fail('这面墙已换成栏杆：先恢复为墙再挂门窗');
  const frame = sideFrame(side);
  const length = frame.length;
  const width = Number(door.width) || 0;
  if (length < width + side.margin * 2 + 0.02) {
    return fail(`墙太短：至少要 ${r3(width + side.margin * 2 + 0.02)} m`);
  }
  const desired = clamp(Number(t ?? 0.5), 0, 1) * length;
  const spot = freeGap(side, width, desired, doc, door.id);
  if (spot == null) return fail('这段墙放不下（和已有的门窗重叠 / 墙太短）');
  const oldHost = door.host ? door.host.tool : '';
  const dropPoint = Array.isArray(door.center)
    ? [Number(door.center[0]) || 0, Number(door.center[1]) || 0]
    : [0, 0];
  door.host = { tool: hostToolId, side: sideName, seg: Number(seg || 0) };
  door.t = clamp(length > EPS ? spot / length : 0, 0, 1);
  door.z = r3(frame.origin[2]);
  if (door.type !== MECH_DOOR_TYPE) {
    door.thickness = side.thickness;
    const bottom = door.type === 'window' ? Math.max(0, Number(door.sill) || 0) : 0;
    door.height = r3(Math.min(Number(door.height) || side.height, Math.max(0.3, side.height - bottom)));
  }
  door.areaId = host.areaId || door.areaId;
  // 落墙后把 center 同步到墙面落点（宿主段消失时退化用）
  const point = framePoint(frame, spot);
  door.center = [r3(point[0]), r3(point[1])];
  // 门廊顶板往墙的哪一侧挑：落点明确在一侧就听落点，压在中线上就远离宿主内部（骨架没有 out 字段）
  if (door.type === 'porch') door.out = attachOutOf(doc, host, side, dropPoint);
  if (oldHost && oldHost !== hostToolId) {
    const old = findTool(doc, oldHost);
    if (old) materializeTool(doc, old);
  }
  materializeTool(doc, host);
  materializeTool(doc, door);
  // 门换了宿主 / 落点：原来被打洞的墙要合回去，新落点正对的墙要开洞。
  refreshDoorPunches(doc, door, punchBefore);
  return { ok: true, side: door.host, t: door.t, center: spot };
}

export function detachDoor(doc, doorId) {
  const door = findTool(doc, doorId);
  if (!isOpener(door) || !door.host) return false;
  const punchBefore = punchToolsOf(doc, door);
  const hostId = door.host.tool;
  door.host = null;
  if (door.type === 'door') {
    const shape = (((doc || {}).birdseye || {}).shapes || []).find((item) => item && item.tool === door.id);
    if (shape) adoptDoorShape(door, shape);
  }
  const host = findTool(doc, hostId);
  if (host) materializeTool(doc, host);
  materializeTool(doc, door);
  // 从墙上取下：之前在别的房间墙上打出的洞要合回去。
  refreshDoorPunches(doc, door, punchBefore);
  return true;
}

/**
 * 门窗族移到目标中心（2D 连续拖 / 3D 松手时调用；原 moveDoorTo 泛化，函数名不变）。
 * 在宿主墙上：沿墙滑动；离墙超过阈值：脱落并尝试吸附到别的墙；自由态：靠近墙就吸附。
 */
export function moveDoorTo(doc, doorId, center) {
  const door = findTool(doc, doorId);
  if (!isOpener(door)) return fail('不是门 / 门廊 / 窗户');
  // 门洞穿透：拖动 / 换宿主前后各算一次受影响的房间墙，取并集重算（洞跟着走、老洞合回去）。
  const punchBefore = punchToolsOf(doc, door);
  const result = moveDoorToCore(doc, door, center);
  refreshDoorPunches(doc, door, punchBefore);
  return result;
}

function moveDoorToCore(doc, door, center) {
  const point = [Number(center[0]) || 0, Number(center[1]) || 0];
  const oldHost = door.host ? door.host.tool : '';
  let hostChanged = false;
  if (door.host) {
    const side = findHostSide(doc, door.host.tool, door.host.side, door.host.seg || 0);
    if (!side) {
      door.host = null;
    } else {
      const frame = sideFrame(side);
      const length = frame.length;
      const projection = sideProjection(side, point);
      if (projection.distance <= HOST_DETACH) {
        const desired = projection.along;
        const spot = freeGap(side, Number(door.width) || 1, desired, doc, door.id);
        if (spot != null) {
          door.t = clamp(length > EPS ? spot / length : 0, 0, 1);
          door.z = r3(frame.origin[2]);
          door.thickness = side.thickness;
          const at = framePoint(frame, spot);
          door.center = [r3(at[0]), r3(at[1])];
          if (door.type === 'porch') {
            const lat = lateralOf(side, point);
            if (Math.abs(lat) > side.thickness / 2 + 0.01) door.out = lat > 0 ? 1 : -1;
          }
          materializeTool(doc, sideOwner(doc, side));
          materializeTool(doc, door);
          return { ok: true, host: door.host, t: door.t };
        }
      }
      door.host = null;
      hostChanged = true;
    }
  }
  // 自由状态：先看落点附近有没有墙可吸
  const hit = findDoorHost(doc, point, { width: door.width, excludeDoorId: door.id });
  if (hit) {
    const result = attachDoor(doc, door.id, hit.tool, hit.side, hit.seg, hit.t);
    if (result.ok) return result;
  }
  const oldAxis = door.axis;
  door.center = [r3(point[0]), r3(point[1])];
  door.axis = oldAxis;
  if (!door.thickness) door.thickness = DEFAULT_DOOR_THICKNESS;
  if (oldHost && findTool(doc, oldHost)) materializeTool(doc, findTool(doc, oldHost));
  if (hostChanged && oldHost && oldHost === (door.host ? door.host.tool : '')) {
    // 同一个宿主也重算一次（上面已处理，这里只是兜底）
  }
  materializeTool(doc, door);
  return { ok: true, host: null };
}

// ---------------------------------------------------------------------------
// 窄檐宿主链（D1 §9.3.4）：必须挂墙；宿主段消失 → 退化成自由放置；删宿主工具 → 窄檐一起删
// ---------------------------------------------------------------------------

/**
 * 窄檐宿主查找（§9.3.4 / D1）：复用门宿主的 side 遍历思路，但**不看空位**（窄檐不切墙、不占墙面）。
 * out 由落点在墙的哪一侧决定（frameProject 的横向符号）。
 * `looseInside`：落点在某个房间 / 通道里时不再卡吸附半径，并且**只在这个宿主自己的墙里挑**
 * —— 房间中央放窄檐贴的是这间房的墙，不会被隔壁房间更近的墙角抢走。
 */
export function findLedgeHost(doc, center, options = {}) {
  const width = Math.max(0.2, Number(options.width) || DEFAULT_LEDGE_WIDTH);
  const snap = Number(options.snap ?? HOST_SNAP);
  const looseInside = Boolean(options.looseInside);
  const walls = toolsOf(doc).filter((tool) => ['room', 'corridor', 'wall', 'polyroom'].includes(tool.type));
  const holders = looseInside ? walls.filter((tool) => hostContainsPoint(tool, center)) : [];
  const pool = holders.length ? holders : walls;
  const anyDistance = holders.length > 0;
  let best = null;
  for (const tool of pool) {
    for (const side of hostSides(doc, tool)) {
      // 隐藏的墙不吸附窄檐：附近没别的墙就拒绝（不会落到看不见的墙上）。
      const key = wallKeyOf(side.side, side.seg);
      if (wallHidden(tool, key) || wallRailed(tool, key)) continue;
      const frame = sideFrame(side);
      if (frame.length < 0.2) continue;
      const projection = sideProjection(side, center);
      if (!anyDistance && projection.distance > snap) continue;
      const score = projection.distance;
      if (best && score >= best.score) continue;
      const point = framePoint(frame, projection.along);
      best = {
        tool: tool.id,
        side: side.side,
        seg: side.seg,
        t: clamp(frame.length > EPS ? projection.along / frame.length : 0, 0, 1),
        // 挑出方向：落点明确在墙的一侧就听落点，压在中线上就远离宿主内部
        out: attachOutOf(doc, tool, side, center),
        z: r3(frame.origin[2]),
        axis: side.axis === 'y' ? 'y' : 'x',
        center: [r3(point[0]), r3(point[1])],
        distance: projection.distance,
        score,
      };
    }
  }
  return best;
}

/** 新建窄檐（§9.3.4 / D1）：附近没有墙就拒绝，不静默落成自由檐。
 *  2026-12-11：拖进房间 / 通道里就自动贴最近的墙（不再要求落在墙 0.65 m 内），外面落在墙边 3 m 内也吸附。 */
export function createLedge(doc, center, direction, ctx = {}) {
  const point = [Number(center && center[0]) || 0, Number(center && center[1]) || 0];
  const width = Math.max(0.6, Number(ctx.width ?? DEFAULT_LEDGE_WIDTH));
  const host = findLedgeHost(doc, point, { width, snap: LEDGE_HOST_SNAP, looseInside: true });
  if (!host) return fail('附近没有墙：窄檐必须挂在墙上');
  const tool = ledgeRecord(host, {
    ...ctx, width, z: host.z, axis: direction === 'y' ? 'y' : 'x',
  });
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  materializeNeighborsAffected(doc);
  return {
    ok: true,
    tool,
    refs,
    host: { tool: host.tool, side: host.side, seg: host.seg, t: host.t, out: host.out },
  };
}

/** 窄檐挂到指定墙段（§9.3.3）：宿主 side / seg 不存在时由调用方决定退化。 */
export function attachLedge(doc, ledgeId, hostToolId, sideName, seg, t, out) {
  const ledge = findTool(doc, ledgeId);
  if (!ledge || ledge.type !== 'ledge') return fail('不是窄檐');
  const host = findTool(doc, hostToolId);
  if (!host) return fail('宿主不存在');
  const side = hostSides(doc, host).find((item) => item.side === sideName && Number(item.seg) === Number(seg || 0));
  if (!side) return fail('宿主没有这面墙');
  if (wallHidden(host, wallKeyOf(side.side, side.seg))) return fail('这面墙已隐藏：先显示墙体再挂窄檐');
  if (wallRailed(host, wallKeyOf(side.side, side.seg))) return fail('这面墙已换成栏杆：先恢复为墙再挂窄檐');
  const frame = sideFrame(side);
  const oldHost = ledge.host ? ledge.host.tool : '';
  const outSign = Number(out);
  const nextT = clamp(Number.isFinite(Number(t)) ? Number(t) : ledgeAlongT(ledge), 0, 1);
  // §9.3.3：窄檐的沿墙参数放在 host 里（host.t），不像门那样平铺在工具上
  ledge.host = { tool: hostToolId, side: sideName, seg: Number(seg || 0), t: nextT };
  ledge.out = Number.isFinite(outSign) ? (outSign >= 0 ? 1 : -1) : (ledge.out === -1 ? -1 : 1);
  ledge.z = r3(frame.origin[2]);
  const point = framePoint(frame, nextT * frame.length);
  ledge.center = [r3(point[0]), r3(point[1])];
  ledge.axis = side.axis === 'y' ? 'y' : 'x';
  ledge.areaId = host.areaId || ledge.areaId;
  if (oldHost && oldHost !== hostToolId) {
    const old = findTool(doc, oldHost);
    if (old) materializeTool(doc, old);
  }
  materializeTool(doc, host);
  materializeTool(doc, ledge);
  return {
    ok: true,
    side: { tool: ledge.host.tool, side: ledge.host.side, seg: ledge.host.seg },
    t: nextT,
    out: ledge.out,
    center: [r3(point[0]), r3(point[1])],
  };
}

/** 从墙上取下窄檐（§9.3.4）：保留 center / axis，退化成自由放置。 */
export function detachLedge(doc, ledgeId) {
  const ledge = findTool(doc, ledgeId);
  if (!ledge || ledge.type !== 'ledge' || !ledge.host) return false;
  const hostId = ledge.host.tool;
  ledge.host = null;
  const host = findTool(doc, hostId);
  if (host) materializeTool(doc, host);
  materializeTool(doc, ledge);
  return true;
}

/** 窄檐拖拽（§9.3.4 / D1）：沿墙滑动（跨到另一侧就翻 out）；离墙超阈值 → 先找新宿主，找不到就自由放置。 */
export function moveLedgeTo(doc, ledgeId, center) {
  const ledge = findTool(doc, ledgeId);
  if (!ledge || ledge.type !== 'ledge') return fail('不是窄檐');
  const point = [Number(center[0]) || 0, Number(center[1]) || 0];
  const oldHostId = ledge.host ? ledge.host.tool : '';
  if (ledge.host) {
    const side = findHostSide(doc, ledge.host.tool, ledge.host.side, ledge.host.seg || 0);
    if (side) {
      const frame = sideFrame(side);
      const projection = sideProjection(side, point);
      if (projection.distance <= HOST_DETACH) {
        const nextT = clamp(frame.length > EPS ? projection.along / frame.length : 0, 0, 1);
        const lat = lateralOf(side, point);
        // 明确跨到另一侧才翻挑出方向（贴着墙面拖不会来回翻）
        if (Math.abs(lat) > side.thickness / 2 + 0.02) ledge.out = lat > 0 ? 1 : -1;
        ledge.host.t = nextT;
        ledge.z = r3(frame.origin[2]);
        const at = framePoint(frame, nextT * frame.length);
        ledge.center = [r3(at[0]), r3(at[1])];
        ledge.axis = side.axis === 'y' ? 'y' : 'x';
        const owner = sideOwner(doc, side);
        if (owner) materializeTool(doc, owner);
        materializeTool(doc, ledge);
        return { ok: true, host: ledge.host, t: nextT, out: ledge.out };
      }
    }
    ledge.host = null;
  }
  const hit = findLedgeHost(doc, point, { width: ledge.width });
  if (hit) {
    const result = attachLedge(doc, ledge.id, hit.tool, hit.side, hit.seg, hit.t, hit.out);
    if (result.ok) {
      if (oldHostId && oldHostId !== hit.tool) {
        const old = findTool(doc, oldHostId);
        if (old) materializeTool(doc, old);
      }
      return result;
    }
  }
  ledge.center = [r3(point[0]), r3(point[1])];
  materializeTool(doc, ledge);
  if (oldHostId) {
    const old = findTool(doc, oldHostId);
    if (old) materializeTool(doc, old);
  }
  return { ok: true, host: null };
}

/**
 * 窄檐按檐板自身的方向缩放（2026-12-11）：width 沿墙、depth 从墙面挑出、
 * center 是檐板平面中心（世界坐标）→ 反算沿墙位置 host.t。
 *
 * 为二维斜墙上的檐板句柄而加：轴对齐包围盒在斜墙上比檐板大一圈
 * （3 × 0.8 的檐板挂在 45° 墙上，包围盒是 2.69 × 2.69 的方块），
 * 按包围盒的边长写回宽 / 挑出会把檐板撑成方块，所以这条不走 resizeToolToAabb。
 */
export function resizeLedgePlan(doc, ledgeId, plan = {}) {
  const ledge = findTool(doc, ledgeId);
  if (!ledge || ledge.type !== 'ledge') return fail('不是窄檐');
  const width = Number(plan.width);
  const depth = Number(plan.depth);
  if (Number.isFinite(width)) ledge.width = r3(Math.max(0.6, width));
  if (Number.isFinite(depth)) ledge.depth = r3(Math.max(0.2, depth));
  const center = Array.isArray(plan.center) ? plan.center : null;
  const side = ledge.host ? findHostSide(doc, ledge.host.tool, ledge.host.side, ledge.host.seg || 0) : null;
  if (side && center) {
    const frame = sideFrame(side);
    // 檐板不能比宿主墙还长：拖到头就停在墙角（不然会挂出一截在半空）。
    ledge.width = r3(Math.min(ledge.width, Math.max(0.6, frame.length)));
    const projection = sideProjection(side, [Number(center[0]) || 0, Number(center[1]) || 0]);
    // 沿墙位置夹到「整块檐板都在这一段墙里」：中心离两端至少半个檐板宽。
    const half = frame.length > EPS ? Math.min(0.5, ledge.width / 2 / frame.length) : 0.5;
    ledge.host.t = clamp(frame.length > EPS ? projection.along / frame.length : 0.5, half, 1 - half);
    const at = framePoint(frame, ledge.host.t * frame.length);
    ledge.center = [r3(at[0]), r3(at[1])];
    ledge.z = r3(frame.origin[2]);
    ledge.axis = side.axis === 'y' ? 'y' : 'x';
    materializeTool(doc, sideOwner(doc, side));
  } else if (center) {
    ledge.center = [r3(Number(center[0]) || 0), r3(Number(center[1]) || 0)];
  }
  materializeTool(doc, ledge);
  return {
    ok: true,
    width: ledge.width,
    depth: ledge.depth,
    t: ledge.host ? ledge.host.t : null,
  };
}

/**
 * 墙上开口（门 / 门廊 / 窗户）按「沿墙宽 + 洞口中心」缩放（2026-12-12）。
 *
 * 给 2D 窗户的两个横向手柄用：直接改 width、并按目标中心反算沿墙位置 tool.t，
 * 不经过轴对齐包围盒 —— 斜墙上包围盒比洞口大一圈，按包围盒缩放会把窗撑成方块、
 * 还会顺手改掉窗台板深度（窗台板深 = 墙厚 + 0.1，不该被拖）。
 *
 * - 宽夹在 [0.4, 墙段长 − 两端边距]；
 * - 中心落在同墙其它门窗上时按 freeGap 就近让开；让不开就这一帧不动（不弹错、不脏数据）；
 * - 自由摆放（从墙上取下过）的窗只改宽与中心。
 */
export function resizeOpeningPlan(doc, toolId, plan = {}) {
  const tool = findTool(doc, toolId);
  if (!tool || !isOpener(tool)) return fail('不是门 / 门廊 / 窗户');
  const width = Number(plan.width);
  const center = Array.isArray(plan.center) ? plan.center : null;
  const side = tool.host ? findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0) : null;
  if (!side) {
    if (Number.isFinite(width)) tool.width = r3(Math.max(0.2, width));
    if (center) tool.center = [r3(Number(center[0]) || 0), r3(Number(center[1]) || 0)];
    materializeTool(doc, tool);
    return { ok: true, width: tool.width, t: null };
  }
  const frame = sideFrame(side);
  const length = frame.length;
  const maxWidth = Math.max(0.4, length - side.margin * 2);
  const nextWidth = r3(clamp(
    Number.isFinite(width) ? width : (Number(tool.width) || 0.4),
    0.4,
    maxWidth,
  ));
  const desired = center
    ? sideProjection(side, center).along
    : (Number(tool.t) || 0.5) * length;
  const spot = freeGap(side, nextWidth, desired, doc, tool.id);
  if (spot == null) {
    // 这段墙上放不下这个宽度：这一帧保持原样（拖到头就停住，不弹错）。
    return { ok: true, unchanged: true, width: tool.width, t: tool.t };
  }
  tool.width = nextWidth;
  tool.t = clamp(length > EPS ? spot / length : 0, 0, 1);
  tool.z = r3(frame.origin[2]);
  tool.thickness = side.thickness;
  materializeTool(doc, sideOwner(doc, side));
  materializeTool(doc, tool);
  return { ok: true, width: tool.width, t: tool.t };
}

function sideOwner(doc, side) {
  return findTool(doc, side.tool);
}

// ---------------------------------------------------------------------------
// 创建
// ---------------------------------------------------------------------------

/**
 * 新房间的默认门（2026-12-31 批次②a）：改成**可交互门** —— 南墙居中开洞（不物化门板）
 * + 洞的位置一处绑「机关_门01」的机关落点。尺寸按本关 metrics 派生的关卡通用值；
 * 尺寸校验不过（例如 3C 给的门比墙高）就不放门，把原因带回给调用方（不裁剪）。
 */
function addRoomWithDoor(doc, room, ctx) {
  insertTool(doc, room);
  materializeTool(doc, room);
  const center = [r3((room.footprint[0] + room.footprint[1]) / 2), r3(room.footprint[2] + room.wallThickness / 2)];
  const out = createMechDoor(doc, center, 'x', { ...ctx, area: null, z: room.z });
  if (!out.ok) return { door: null, reason: out.reason || '' };
  materializeTool(doc, room);
  materializeTool(doc, out.tool);
  return { door: out.tool, placement: out.placement };
}

export function createRoom(doc, fitted, ctx = {}) {
  const width = fitted.x1 - fitted.x0;
  const depth = fitted.y1 - fitted.y0;
  if (width < MIN_ROOM - 1e-6 || depth < MIN_ROOM - 1e-6) {
    return fail(`房间至少 ${MIN_ROOM} × ${MIN_ROOM} m`);
  }
  const z = Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (ctx.area ? ctx.area.aabb[4] : 0);
  if (availableHeight(ctx.area, z) < MIN_WALL_HEIGHT) {
    return fail(`区域净高不够放房间（至少 ${MIN_WALL_HEIGHT} m）`);
  }
  const room = roomRecord(fitted, ctx);
  // 关卡骨架（2026-12-19）：骨架里新建的房间只出空盒子（地板 + 四面墙），不带默认门。
  if (ctx.noDoor) {
    insertTool(doc, room);
    const refs = materializeTool(doc, room);
    // 新房间会和别的房间互切，所有墙都得重算。
    materializeNeighborsAffected(doc);
    return { ok: true, tool: room, door: null, refs };
  }
  const made = addRoomWithDoor(doc, room, ctx);
  // req1 §9.3.4：新房间会和别的房间互切，所有墙都得重算。
  materializeNeighborsAffected(doc);
  return {
    ok: true,
    tool: room,
    door: made.door,
    doorReason: made.reason || '',
    refs: [...materializeTool(doc, room), ...(made.door ? materializeTool(doc, made.door) : [])],
  };
}

/**
 * 矩形平台：拖框即成形，只有地面 + 板厚（没有墙、没有门）。
 * 最小 0.6 × 0.6 m —— 平台是「房间去掉墙」，不再套用房间 2.4 m 的墙厚约束。
 */
export function createPlatform(doc, fitted, ctx = {}) {
  const width = fitted.x1 - fitted.x0;
  const depth = fitted.y1 - fitted.y0;
  if (width < MIN_PLATFORM - 1e-6 || depth < MIN_PLATFORM - 1e-6) {
    return fail(`平台至少 ${MIN_PLATFORM} × ${MIN_PLATFORM} m`);
  }
  const tool = platformRecord(fitted, ctx);
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs };
}

/** 自定义平台：任意角度轮廓的地面；不生成墙、不带门。 */
export function createPolyPlatform(doc, rawPoints, ctx = {}) {
  const area = ctx.area || null;
  const normalized = normalizePolygonPath(rawPoints, area);
  if (!normalized.ok) return normalized;
  const tool = polyPlatformRecord(normalized.polygon, ctx);
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs };
}

/** 山体（3b 重做）：多边形底面沿用自定义平台的画法与最小 3 点 / 0.25 m² 口径；z = 区域所罩地面最低点。 */
export function createMountain(doc, rawPoints, ctx = {}) {
  const area = ctx.area || null;
  const normalized = normalizePolygonPath(rawPoints, area, '山体');
  if (!normalized.ok) return normalized;
  const baseZ = mountainBaseZ(doc, normalized.polygon);
  const tool = mountainRecord(normalized.polygon, { ...ctx, z: baseZ });
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs };
}

export function createWall(doc, fitted, direction, ctx = {}) {
  const record = wallRecordFromRect(fitted, direction, ctx);
  if (record.ok === false) return record;
  applyDecorHost(doc, record, ctx);
  insertTool(doc, record);
  const refs = materializeTool(doc, record);
  return { ok: true, tool: record, refs };
}

/** 新建独立栏杆装饰（与墙同一条线参数链，kind 出 railing 件）。 */
export function createRailing(doc, fitted, direction, ctx = {}) {
  const record = railingRecordFromRect(fitted, direction, ctx);
  if (record.ok === false) return record;
  applyDecorHost(doc, record, ctx);
  insertTool(doc, record);
  const refs = materializeTool(doc, record);
  return { ok: true, tool: record, refs };
}

/**
 * 装饰落点下面托着它的构件（房间类型 / 通道 / 桥 / 断桥 / 窄檐）→ 记成挂载宿主。
 * 没有承托面、或承托面是别的装饰（立方体 / 圆柱顶面）就不挂，停在落点高度。
 */
function mountHostOf(ctx) {
  const hostId = String((ctx && ctx.hostToolId) || '');
  return hostId || '';
}

function applyDecorHost(doc, tool, ctx) {
  const hostId = mountHostOf(ctx);
  const host = hostId ? findTool(doc, hostId) : null;
  tool.host = host && isMountHostType(host.type) ? { tool: host.id } : null;
  return tool;
}

export function createCylinder(doc, fitted, ctx = {}) {
  const tool = applyDecorHost(doc, cylinderRecordFromRect(fitted, ctx), ctx);
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs };
}

export function createCone(doc, fitted, ctx = {}) {
  const tool = applyDecorHost(doc, coneRecordFromRect(fitted, ctx), ctx);
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs };
}

export function createCube(doc, fitted, ctx = {}) {
  const tool = applyDecorHost(doc, cubeRecordFromRect(fitted, ctx), ctx);
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs };
}

/**
 * 新建楼梯（2026-12-17；当晚支持连续多段）：像通道一样传起点 → 拐点 → … 的折线（可带第三分量，忽略）。
 * 转角只接受 90° / 180°，转角处自动生成平台；几何从路径与步高 / 步长推导，不再有「总升高」输入。
 * ctx.riseTarget（可选）= 终点对高：3D 里最后点中比起点高的能站面时由主控传入，最上一级对齐终点高度。
 */
export function createStair(doc, rawPath, ctx = {}) {
  const norm = stairPathNormalize(rawPath);
  if (!norm.ok) return fail(norm.reason);
  const path = norm.path;
  if (ctx.mode === 'arc' && path.length > 2) return fail('多段楼梯只支持直线段（圆弧只用于单段）');
  const tool = applyDecorHost(doc, stairRecordFromPath(path, ctx), ctx);
  if (!stairMetrics(tool)) return fail('楼梯的每段太短，放不下转角平台或踏步');
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs };
}

/**
 * 老数据迁移（2026-12-17）：上一版 stair 工具是 footprint / center / width(沿 X 的总长) / depth(梯段宽) /
 * yaw / height(总升高)。载入时转成新的两点路径：路径沿旧 yaw 方向的「中线」从头到尾；
 * 总升高与路径长度保持不变（单级高取当前默认 0.18 m → 级数 = round(旧高/0.18)，步长 = 旧长/级数）。
 * 返回是否有迁移；迁移后已重算 shapes。
 */
export function migrateLegacyStairs(doc) {
  let changed = false;
  for (const tool of toolsOf(doc)) {
    if (!tool || tool.type !== 'stair' || Array.isArray(tool.path)) continue;
    const fp = tool.footprint;
    if (!Array.isArray(fp) || fp.length < 4) continue;
    const center = Array.isArray(tool.center) ? tool.center : [(fp[0] + fp[1]) / 2, (fp[2] + fp[3]) / 2];
    const oldRun = Number(tool.width) || (fp[1] - fp[0]);
    const oldDepth = Number(tool.depth) || (fp[3] - fp[2]);
    const oldHeight = Number(tool.height) || 2;
    if (!(oldRun > 0) || !(oldDepth > 0) || !(oldHeight > 0)) continue;
    const yaw = Number(tool.yaw) || 0;
    const rad = (yaw * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const cx = Number(center[0]);
    const cy = Number(center[1]);
    const steps = Math.max(1, Math.round(oldHeight / DEFAULT_STAIR_STEP_HEIGHT));
    tool.path = [
      [r3(cx - (ux * oldRun) / 2), r3(cy - (uy * oldRun) / 2)],
      [r3(cx + (ux * oldRun) / 2), r3(cy + (uy * oldRun) / 2)],
    ];
    tool.width = r3(oldDepth);          // 新口径 width = 梯段宽（跨向）
    tool.stepHeight = r3(oldHeight / steps);
    tool.stepRun = r3(oldRun / steps);
    tool.mode = 'straight';
    tool.curveAngle = DEFAULT_STAIR_CURVE_ANGLE;
    tool.curveSide = 'left';
    delete tool.footprint;
    delete tool.center;
    delete tool.depth;
    delete tool.yaw;
    delete tool.height;
    materializeTool(doc, tool);
    changed = true;
  }
  return changed;
}

/** 拖楼梯起点 / 终点手柄：只改 x / y（第三分量忽略）；与建楼梯共用同一条记录口径。 */
export function setStairPath(doc, id, rawPoints) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'stair') return fail('不是楼梯');
  const norm = stairPathNormalize(rawPoints);
  if (!norm.ok) return fail(norm.reason);
  const path = norm.path;
  if (tool.mode === 'arc' && path.length > 2) return fail('多段楼梯只支持直线段（圆弧只用于单段）');
  if (!stairMetrics({ ...tool, path })) return fail('楼梯的每段太短，放不下转角平台或踏步');
  tool.path = path;
  materializeTool(doc, tool);
  return { ok: true, path: tool.path };
}

export function createDeck(doc, fitted, ctx = {}) {
  if (fitted.x1 - fitted.x0 < 0.6 - 1e-6 || fitted.y1 - fitted.y0 < 0.6 - 1e-6) {
    return fail('平台底面至少 0.6 × 0.6 m');
  }
  const tool = applyDecorHost(doc, deckRecordFromRect(fitted, ctx), ctx);
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs };
}

/**
 * 新建剔除（2026-12-16；2026-12-17 加地板剔除）。
 * spec = { center:[x,y,z], yaw, width, height, plane?: 'wall'|'floor', hostToolId? }；
 * 墙面（默认）：竖向矩形，center[2] = 矩形中心高度；地板：水平矩形，center[2] = 地板顶面标高。
 * 宿主 = 被剔构件所属的宿主（房间类型 / 通道 / 桥 / 断桥 / 窄檐 / 装饰·平台），跟着宿主走。
 */
export function createCut(doc, spec = {}, ctx = {}) {
  const c = Array.isArray(spec.center) ? spec.center.map(Number) : null;
  if (!c || c.length < 3 || !c.slice(0, 3).every(Number.isFinite)) return fail('剔除矩形的位置无效');
  const plane = spec.plane === 'floor' ? 'floor' : 'wall';
  const width = r3(Math.max(CUT_MIN_SIZE, Number(spec.width) || CUT_DEFAULT_WIDTH));
  const height = r3(Math.max(CUT_MIN_SIZE, Number(spec.height) || CUT_DEFAULT_HEIGHT));
  const hostId = String(ctx.hostToolId || spec.hostToolId || '');
  const host = hostId ? findTool(doc, hostId) : null;
  const hostAllowed = host && (plane === 'floor'
    ? CUT_FLOOR_OWNER_TYPES.includes(host.type)
    : (isMountHostType(host.type) || CUT_MOUNTAIN_HOST_TYPES.includes(host.type)));
  // 山体剔除：depth = 从山体底面往上挖的米数（缺省 = 挖穿）；非山体宿主不接受 depth。
  const mountainHost = Boolean(hostAllowed && host && CUT_MOUNTAIN_HOST_TYPES.includes(host.type));
  let cutDepth = null;
  if (mountainHost && spec.depth != null) {
    const depth = Number(spec.depth);
    if (!Number.isFinite(depth) || !(depth > 0)) return fail('剔除深度无效');
    cutDepth = r3(depth);
  }
  const tool = {
    id: '',
    type: 'cut',
    areaId: (ctx.area && ctx.area.id) || String(spec.areaId || '') || (host ? String(host.areaId || '') : ''),
    center: [r3(c[0]), r3(c[1]), r3(c[2])],
    yaw: normDeg(Number(spec.yaw) || 0),
    width,
    height,
    host: hostAllowed ? { tool: host.id } : null,
  };
  if (cutDepth != null) tool.depth = cutDepth;
  if (plane === 'floor') tool.plane = 'floor';
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  materializeNeighborsAffected(doc);
  return { ok: true, tool, refs };
}

/** 改剔除矩形的位置 / 宽高（3D 拉伸手柄、2D 沿墙手柄都走这里）：宽高夹到最小 0.2 m。 */
export function setCutGeometry(doc, id, plan = {}) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'cut') return fail('不是剔除');
  if (Array.isArray(plan.center)) {
    const c = plan.center.map(Number);
    if (c.length < 3 || !c.slice(0, 3).every(Number.isFinite)) return fail('剔除矩形的位置无效');
    tool.center = [r3(c[0]), r3(c[1]), r3(c[2])];
  }
  if (plan.width != null) {
    const width = Number(plan.width);
    if (!Number.isFinite(width)) return fail('剔除宽度无效');
    tool.width = r3(Math.max(CUT_MIN_SIZE, width));
  }
  if (plan.height != null) {
    const height = Number(plan.height);
    if (!Number.isFinite(height)) return fail('剔除高度无效');
    tool.height = r3(Math.max(CUT_MIN_SIZE, height));
  }
  materializeNeighborsAffected(doc);
  return { ok: true, tool };
}

/**
 * 门窗族通用创建（§9.3.4）：记录 → 入表 → 找宿主（有墙就吸附断墙，没有就自由摆放）。
 * 门 / 门廊 / 窗户共用这一条链，差别只在 record 与 part。
 */
function createOpeningTool(doc, tool) {
  insertTool(doc, tool);
  const hit = findDoorHost(doc, [tool.center[0], tool.center[1]], {
    width: tool.width, excludeDoorId: tool.id,
  });
  if (hit) {
    const result = attachDoor(doc, tool.id, hit.tool, hit.side, hit.seg, hit.t);
    if (!result.ok) {
      materializeTool(doc, tool);
      return { ok: true, tool, refs: materializeTool(doc, tool), attached: false, reason: result.reason };
    }
    return { ok: true, tool, refs: materializeTool(doc, tool), attached: true };
  }
  const refs = materializeTool(doc, tool);
  return { ok: true, tool, refs, attached: false };
}

export function createDoor(doc, center, direction, ctx = {}) {
  return createOpeningTool(doc, freeDoorRecord(center, direction, ctx));
}

export function createPorch(doc, center, direction, ctx = {}) {
  return createOpeningTool(doc, porchRecord(center, direction, ctx));
}

export function createWindow(doc, center, direction, ctx = {}) {
  return createOpeningTool(doc, windowRecord(center, direction, ctx));
}

export function createCorridor(doc, rawPath, ctx = {}) {
  const width = clamp(Number(ctx.width ?? DEFAULT_CORRIDOR_WIDTH), MIN_CORRIDOR_WIDTH, 12);
  const thickness = clamp(Number(ctx.wallThickness ?? DEFAULT_WALL_THICKNESS), 0.15, 0.6);
  const z = Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (ctx.area ? ctx.area.aabb[4] : 0);
  if (availableHeight(ctx.area, z) < MIN_WALL_HEIGHT) {
    return fail(`区域净高不够放通道（至少 ${MIN_WALL_HEIGHT} m）`);
  }
  const outerHalf = width / 2 + thickness;
  const normalized = normalizeCorridorPath(rawPath, ctx.area, outerHalf, z);
  if (!normalized.ok) return normalized;
  const tool = corridorRecordFromPath(normalized.path, { ...ctx, width, wallThickness: thickness });
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  materializeNeighborsAffected(doc);
  return { ok: true, tool, refs, pathLength: polylineLength(tool.path) };
}

/** 桥 / 断桥创建（§9.3.3 / D6）：折线桥面，路径规范化与通道同口径。 */
export function createSpan(doc, rawPath, ctx = {}) {
  const type = ctx.type === 'brokenbridge' ? 'brokenbridge' : 'bridge';
  const width = clamp(Number(ctx.width ?? DEFAULT_BRIDGE_WIDTH), MIN_CORRIDOR_WIDTH, 12);
  const wallThickness = clamp(Number(ctx.wallThickness ?? 0), 0, 0.6);
  const z = Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (ctx.area ? ctx.area.aabb[4] : 0);
  const outerHalf = width / 2 + wallThickness;
  const normalized = normalizeCorridorPath(rawPath, ctx.area, outerHalf, z);
  if (!normalized.ok) return normalized;
  const tool = spanRecord(type, normalized.path, { ...ctx, width, wallThickness });
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  materializeNeighborsAffected(doc);
  return { ok: true, tool, refs, pathLength: polylineLength(tool.path) };
}

export function createBridge(doc, rawPath, ctx = {}) {
  return createSpan(doc, rawPath, { ...ctx, type: 'bridge' });
}

export function createBrokenBridge(doc, rawPath, ctx = {}) {
  return createSpan(doc, rawPath, { ...ctx, type: 'brokenbridge' });
}

export function createPolyRoom(doc, rawPoints, ctx = {}) {
  const area = ctx.area || null;
  const wallThickness = r3(clamp(Number(ctx.wallThickness ?? DEFAULT_WALL_THICKNESS), 0.15, 0.6));
  const z = r3(Number.isFinite(Number(ctx.z)) ? Number(ctx.z) : (area ? area.aabb[4] : 0));
  if (availableHeight(area, z) < MIN_WALL_HEIGHT) {
    return fail(`区域净高不够放房间（至少 ${MIN_WALL_HEIGHT} m）`);
  }
  // 任意角度轮廓：最后一点连回起点就是闭合边（不拉正、不加点）。
  const normalized = normalizePolyRoomPath(rawPoints, area, wallThickness);
  if (!normalized.ok) return normalized;
  const available = availableHeight(area, z);
  const wallHeight = r3(clamp(Number(ctx.wallHeight ?? DEFAULT_WALL_HEIGHT), MIN_WALL_HEIGHT, Math.max(MIN_WALL_HEIGHT, available)));
  const tool = {
    id: '',
    type: 'polyroom',
    areaId: (area && area.id) || '',
    polygon: normalized.polygon.map((p) => [p[0], p[1]]),
    z,
    wallHeight,
    wallThickness,
    floorThickness: r3(Number(ctx.floorThickness ?? DEFAULT_FLOOR_THICKNESS)),
  };
  insertTool(doc, tool);
  const refs = materializeTool(doc, tool);
  // req1 §9.3.4：新自定义房间也会和别的房间互切
  materializeNeighborsAffected(doc);
  return { ok: true, tool, refs };
}

// ---------------------------------------------------------------------------
// 移动 / 缩放 / 字段编辑
// ---------------------------------------------------------------------------

/** 折线构件（通道 / 桥 / 断桥）被整体搬动 / 旋转 / 改高度 / 缩放以后，端点联通先解开：
 *  主控下一帧按新落点重新补（落点还压在房间 / 平台上、高度也对得上才补），
 *  所以「把通道拖走 / 抬高」不会被旧的联通关系又拉回原处（2026-12-13 口径）。 */
function dropSpanAnchors(tool) {
  if (tool && SPAN_TYPES.includes(tool.type)) clearEndLinkAnchors(tool);
}

export function moveTool(doc, id, delta) {
  const tool = findTool(doc, id);
  if (!tool) return false;
  const d = [Number(delta[0]) || 0, Number(delta[1]) || 0, Number(delta[2]) || 0];  // 装饰挂载：宿主挪，挂在它上面的四类装饰跟着挪（装饰自己尺寸不动）。
  const mounted = cutHostTracks(tool.type) ? mountedDecor(doc, id) : [];
  // 山体（3b-3b）：挂在山体上的剔除跟着一起平移（x / y / z 都加）—— 缺口相对山体的位置不变。
  // 墙 / 栏杆 / 地板剔除仍走 cutHostTracks 的既有联动，这里不碰。
  const mountainCuts = tool.type === 'mountain' ? mountainCutsForHost(doc, tool) : [];
  // 内容标记：四类宿主平移前先按旧几何取出带内 markers，tool 挪完一起 pos += delta。
  const followedMarkers = isRoomTiltTool(tool) ? markersInTool(doc, tool) : [];
  const moveMounted = (offset = d) => {
    for (const item of mounted) moveTool(doc, item.id, offset);
  };
  if (isOpener(tool)) {
    // 门窗族也要走 moveDoorTo：拖到墙附近要自动吸附断墙，不能只平移。
    const center = doorCurrentCenter(doc, tool);
    const result = moveDoorTo(doc, id, [center[0] + d[0], center[1] + d[1]]);
    if (result.ok && !tool.host) tool.z = r3((Number(tool.z) || 0) + d[2]);
    return Boolean(result.ok);
  }
  if (tool.type === 'ledge') {
    // 上下拖：挂墙时 z 跟着宿主地面走，改的是「距地高」（height，与平台同口径），
    // 不是把檐板拔离宿主地面；从墙上取下后 z 才自己生效。返回实际改到的 dz（被板厚下限夹住时更小）。
    const liftLedge = (dz) => {
      if (tool.host) {
        const before = Number(tool.height) || 0;
        const changed = setToolField(doc, id, 'height', before + dz);
        if (!changed.ok) return null;
        return r3((Number(tool.height) || 0) - before);
      }
      tool.z = r3((Number(tool.z) || 0) + dz);
      materializeTool(doc, tool);
      return dz;
    };
    if (Math.abs(d[2]) > 1e-9 && Math.abs(d[0]) < 1e-9 && Math.abs(d[1]) < 1e-9) {
      // 纯高度轴 / Shift 上下拖：平面位置不变，也不重新吸附（取下的檐板不会一拖又吸回墙上）。
      const applied = liftLedge(d[2]);
      if (applied == null) return false;
      moveMounted([0, 0, applied]);
      return true;
    }
    // 窄檐：檐板中心挑在墙外，拖拽起点用墙面落点，免得每次拖都往外漂。
    const center = ledgeDragCenter(doc, tool);
    const result = moveLedgeTo(doc, id, [center[0] + d[0], center[1] + d[1]]);
    if (result.ok) {
      let mountedBy = d;
      if (Math.abs(d[2]) > 1e-9) {
        const applied = liftLedge(d[2]);
        if (applied == null) return false;
        if (Math.abs(applied - d[2]) > 1e-9) mountedBy = [d[0], d[1], applied];
      }
      moveMounted(mountedBy);
    }
    return Boolean(result.ok);
  }
  if (PLAN_BOX_TYPES.includes(tool.type)) {
    const box = planBoxOf(tool);
    // 三轴转过的装饰 / 倾斜过的房间平台（pitch / roll ≠ 0）：自身盒子以 center 为准，不能拿 footprint 反推。
    const tilted = (isDecor3dTool(tool) && decorTilted(tool))
      || (isRoomTiltTool(tool) && roomTilted(tool));
    if (box && (Math.abs(box.yaw) > 1e-9 || tilted)) {
      syncPlanFields(tool, {
        cx: box.cx + d[0], cy: box.cy + d[1], w: box.w, d: box.d, yaw: box.yaw,
      });
    } else {
      tool.footprint = tool.footprint.map((value, index) => r3(value + d[index < 2 ? 0 : 1]));
      syncPlanFields(tool);
    }
    tool.z = r3(tool.z + d[2]);
  } else if (tool.type === 'polyplatform' || tool.type === 'mountain') {
    tool.polygon = tool.polygon.map((p) => [r3(p[0] + d[0]), r3(p[1] + d[1])]);
    tool.z = r3(tool.z + d[2]);
  } else if (tool.type === 'stair') {
    tool.path = tool.path.map((p) => [r3(p[0] + d[0]), r3(p[1] + d[1])]);
    tool.z = r3((Number(tool.z) || 0) + d[2]);
  } else if (tool.type === 'corridor' || tool.type === 'bridge' || tool.type === 'brokenbridge') {
    tool.path = tool.path.map((p) => [
      r3(p[0] + d[0]), r3(p[1] + d[1]), r3(pathPointZ(tool, p) + d[2]),
    ]);
    tool.z = r3(tool.z + d[2]);
    dropSpanAnchors(tool);
  } else if (tool.type === 'polyroom') {
    tool.polygon = tool.polygon.map((p) => [r3(p[0] + d[0]), r3(p[1] + d[1])]);
    tool.z = r3(tool.z + d[2]);
  } else if (tool.type === 'wall' || tool.type === 'railing') {
    tool.line = [r3(tool.line[0] + d[0]), r3(tool.line[1] + d[1]), r3(tool.line[2] + d[0]), r3(tool.line[3] + d[1])];
    tool.z = r3(tool.z + d[2]);
  } else if (tool.type === 'cylinder' || tool.type === 'cone') {
    tool.center = [r3(tool.center[0] + d[0]), r3(tool.center[1] + d[1])];
    tool.z = r3(tool.z + d[2]);
  } else if (tool.type === 'cut') {
    const c = Array.isArray(tool.center) && tool.center.length >= 3
      ? tool.center : [0, 0, 0];
    tool.center = [r3(c[0] + d[0]), r3(c[1] + d[1]), r3(c[2] + d[2])];
  }
  // 山体（3b-3b）：挂在山体上的剔除跟着一起平移（x / y / z 都加）—— 缺口相对山体的位置不变。
  for (const cut of mountainCuts) {
    const c = Array.isArray(cut.center) && cut.center.length >= 3 ? cut.center.map(Number) : [0, 0, 0];
    cut.center = [r3(c[0] + d[0]), r3(c[1] + d[1]), r3(c[2] + d[2])];
  }
  if (isRoomTiltTool(tool)) shiftLocalAdjustmentRects(tool, d[0], d[1]);
  // 装饰挂载：宿主挪，挂在它上面的四类装饰跟着挪（装饰自己尺寸不动）。
  moveMounted();
  // 内容标记跟着宿主一起平移（x / y / z 都加）。
  if (followedMarkers.length) translateMarkers(followedMarkers, d);
  // req1 §9.3.4：房间 / 通道 / 桥 / 窄檐的移动会动到邻居的墙，统一走 neighbors 重算。
  // 剔除被挪动 / 宿主被挪动都会改变被切的墙 / 栏杆：统一全量重算（件 id 按 key 尽量复用）。
  if (NEIGHBOR_TYPES.includes(tool.type) || tool.type === 'cut') materializeNeighborsAffected(doc);
  else {
    materializeToolAndHosted(doc, id);
    // 山体（3b-3b）：山体先按新 cut 中心重算，再把每条跟着挪的剔除自己的薄片也重算。
    for (const cut of mountainCuts) materializeTool(doc, cut);
  }
  return true;
}

/** 窄檐拖拽起点：优先取参数里的墙面落点（宿主 frame 上的 host.t），没有宿主就用备份 center。 */
function ledgeDragCenter(doc, ledge) {
  if (ledge.host) {
    const side = findHostSide(doc, ledge.host.tool, ledge.host.side, ledge.host.seg || 0);
    if (side) {
      const frame = sideFrame(side);
      const point = framePoint(frame, ledgeAlongT(ledge) * frame.length);
      return [r3(point[0]), r3(point[1])];
    }
  }
  return Array.isArray(ledge.center) ? [r3(ledge.center[0]), r3(ledge.center[1])] : [0, 0];
}

export function doorCurrentCenter(doc, door) {
  const shape = (((doc || {}).birdseye || {}).shapes || []).find((item) => item && item.tool === door.id);
  if (shape && shape.obb) return [r3(shape.obb.center[0]), r3(shape.obb.center[1])];
  if (shape) return [r3((shape.aabb[0] + shape.aabb[1]) / 2), r3((shape.aabb[2] + shape.aabb[3]) / 2)];
  if (door.host) {
    const side = findHostSide(doc, door.host.tool, door.host.side, door.host.seg || 0);
    if (side) {
      const frame = sideFrame(side);
      const point = framePoint(frame, clamp(Number(door.t) || 0, 0, 1) * frame.length);
      return [r3(point[0]), r3(point[1])];
    }
  }
  return door.center ? [...door.center] : [0, 0];
}

function scalePathToBounds(path, old, target) {
  const sx = old[1] - old[0] > EPS ? (target[1] - target[0]) / (old[1] - old[0]) : 1;
  const sy = old[3] - old[2] > EPS ? (target[3] - target[2]) / (old[3] - old[2]) : 1;
  return path.map((p) => {
    const out = [r3(target[0] + (p[0] - old[0]) * sx), r3(target[2] + (p[1] - old[2]) * sy)];
    if (p.length > 2 && Number.isFinite(Number(p[2]))) out.push(r3(Number(p[2])));
    return out;
  });
}

/** 宿主升降：挂在它上面的装饰跟着一起升降（装饰仍站在宿主面上）。 */
function liftMountedDecor(doc, hostId, dz) {
  if (!dz || !Number.isFinite(dz)) return;
  const list = mountedDecorTree(doc, hostId);
  for (const item of list) {
    if (item.type === 'cut' && Array.isArray(item.center) && item.center.length >= 3) {
      // 剔除的 height / 位置存在 center[2] 里（工具本身没有 z 字段）——一起升降。
      item.center = [r3(item.center[0]), r3(item.center[1]), r3((Number(item.center[2]) || 0) + dz)];
    } else item.z = r3((Number(item.z) || 0) + dz);
    materializeTool(doc, item);
  }
  if (list.some((item) => item.type === 'cut')) materializeNeighborsAffected(doc);
}

/**
 * 宿主缩放：装饰按宿主包围盒的比例挪位置，**自己的尺寸不跟着放**
 * （房间变大，椅子还是原来那么大，只是站在房间里的相对位置按比例挪）。
 */
function remapMountedDecor(doc, before, after, list) {
  if (!before || !after || !Array.isArray(list) || !list.length) return;
  const sx0 = before[1] - before[0];
  const sy0 = before[3] - before[2];
  const sx = sx0 > EPS ? (after[1] - after[0]) / sx0 : 1;
  const sy = sy0 > EPS ? (after[3] - after[2]) / sy0 : 1;
  const dz = (Number(after[4]) || 0) - (Number(before[4]) || 0);
  const all = [];
  const queue = [...list];
  const seen = new Set();
  while (queue.length) {
    const item = queue.shift();
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    all.push(item);
    // 装饰·平台上还挂着它的地板剔除：也按同一比例挪位置。
    for (const child of mountedDecor(doc, item.id)) queue.push(child);
    const point = decorProbePoint(item);
    if (!point) continue;
    setDecorPlanPoint(
      item,
      after[0] + (point.x - before[0]) * sx,
      after[2] + (point.y - before[2]) * sy,
    );
    if (item.type === 'cut' && Array.isArray(item.center) && item.center.length >= 3) {
      item.center = [r3(item.center[0]), r3(item.center[1]), r3((Number(item.center[2]) || 0) + dz)];
    } else if (Number.isFinite(dz) && Math.abs(dz) > EPS) item.z = r3((Number(item.z) || 0) + dz);
    materializeTool(doc, item);
  }
  if (all.some((item) => item.type === 'cut')) materializeNeighborsAffected(doc);
}

// ---------------------------------------------------------------------------
// 旋转（2D 视口绕竖直轴，2026-12-13 用户拍板）
// 口径：转的是真实几何；房间 / 平台 / 立方体按自身盒子转（center + width/depth + yaw），
// 墙转线的两端点，通道 / 桥转路径点（高度不变），自定义房间 / 平台转轮廓点，
// 圆柱 / 圆锥只转位置；挂墙的门窗 / 窄檐跟着宿主墙走，不单独转。
// ---------------------------------------------------------------------------

/** 能绕竖直轴旋转的构件类型。 */
const ROTATE_TYPES = new Set([
  'room', 'platform', 'cube', 'stair', 'deck', 'wall', 'corridor', 'bridge', 'brokenbridge',
  'polyroom', 'polyplatform', 'cylinder', 'cone', 'railing',
]);
/** 挂墙族：方向由宿主墙决定，转的是宿主。 */
const HOSTED_TOOL_TYPES = new Set(['door', 'mechdoor', 'porch', 'window', 'ledge']);

/**
 * 把一串工具 id 展开成「真正要转的宿主」：
 * 挂墙的门窗 / 窄檐 → 换成本身所在的墙；其余按 ROTATE_TYPES 过滤、去重。
 */
export function rotationTargets(doc, ids) {
  const tools = [];
  const seen = new Set();
  const visited = new Set();
  const queue = (Array.isArray(ids) ? ids : []).filter(Boolean);
  while (queue.length) {
    const id = queue.shift();
    if (!id || visited.has(id)) continue;
    visited.add(id);
    const tool = findTool(doc, id);
    if (!tool) continue;
    if (HOSTED_TOOL_TYPES.has(tool.type)) {
      if (tool.host && tool.host.tool) queue.push(tool.host.tool);
      continue;
    }
    if (!ROTATE_TYPES.has(tool.type) || seen.has(tool.id)) continue;
    seen.add(tool.id);
    tools.push(tool);
  }
  return tools;
}

/** 旋转中心：这批构件世界包围盒并集的中心（平面）。 */
export function rotationPivot(doc, tools) {
  const boxes = [];
  for (const tool of tools || []) {
    const union = toolUnion(doc, tool.id);
    if (union) boxes.push(union);
  }
  if (!boxes.length) return null;
  const union = unionAabb(boxes);
  return [(union[0] + union[1]) / 2, (union[2] + union[3]) / 2];
}

/** 拖动开始时的旋转基准：中心 + 每个构件的原始参数（每帧都从基准重算，不累积误差）。 */
export function captureRotation(doc, ids) {
  const tools = rotationTargets(doc, ids);
  if (!tools.length) return fail('选中的构件不支持旋转');
  const pivot = rotationPivot(doc, tools);
  if (!pivot) return fail('拿不到旋转中心');
  const items = [];
  for (const tool of tools) {
    if (PLAN_BOX_TYPES.includes(tool.type)) {
      const box = planBoxOf(tool);
      if (box) items.push({ id: tool.id, kind: 'planbox', box });
    } else if (tool.type === 'wall' || tool.type === 'railing') {
      items.push({ id: tool.id, kind: 'line', line: tool.line.map(Number) });
    } else if (tool.type === 'stair') {
      items.push({ id: tool.id, kind: 'stairpath', path: tool.path.map((p) => [Number(p[0]), Number(p[1])]) });
    } else if (tool.type === 'corridor' || tool.type === 'bridge' || tool.type === 'brokenbridge') {
      items.push({
        id: tool.id,
        kind: 'path',
        path: tool.path.map((p) => [
          Number(p[0]), Number(p[1]), Number.isFinite(Number(p[2])) ? Number(p[2]) : Number(tool.z) || 0,
        ]),
      });
    } else if (tool.type === 'polyroom' || tool.type === 'polyplatform') {
      items.push({ id: tool.id, kind: 'polygon', polygon: tool.polygon.map((p) => [Number(p[0]), Number(p[1])]) });
    } else {
      items.push({
        id: tool.id,
        kind: 'point',
        center: [Number(tool.center[0]), Number(tool.center[1])],
        // 圆柱 / 圆锥只存位置，但转过角度（含 3D 三轴）后 yaw 也要跟着整组转。
        yaw: Number(tool.yaw) || 0,
      });
    }
  }
  // 内容标记：记下此刻四类宿主带内 markers 的基准位置 / 朝向；applyRotation 每帧按绝对角度从基准重算。
  const markers = snapshotMarkersForRotation(doc, tools);
  return { ok: true, pivot, items, toolIds: tools.map((tool) => tool.id), markers };
}

/** 按基准转到 deg 度（绝对角度，可反复调用；挂载的装饰跟着宿主绕同一中心转）。 */
export function applyRotation(doc, basis, deg) {
  if (!basis || !basis.pivot) return fail('没有可旋转的构件');
  const angle = normDeg(deg);
  const pivot = basis.pivot;
  const rotated = new Set();
  for (const item of basis.items) {
    const tool = findTool(doc, item.id);
    if (!tool) continue;
    if (item.kind === 'planbox') {
      const box = rotatePlanBox(item.box, pivot, angle);
      if (!box) continue;
      syncPlanFields(tool, box);
    } else if (item.kind === 'line') {
      const a = rotatePoint([item.line[0], item.line[1]], pivot, angle);
      const b = rotatePoint([item.line[2], item.line[3]], pivot, angle);
      tool.line = [a[0], a[1], b[0], b[1]];
    } else if (item.kind === 'stairpath') {
      tool.path = item.path.map((p) => rotatePoint([p[0], p[1]], pivot, angle));
    } else if (item.kind === 'path') {
      tool.path = item.path.map((p) => {
        const q = rotatePoint([p[0], p[1]], pivot, angle);
        return [q[0], q[1], r3(p[2])];
      });
      dropSpanAnchors(tool);
    } else if (item.kind === 'polygon') {
      tool.polygon = item.polygon.map((p) => rotatePoint(p, pivot, angle));
    } else {
      tool.center = rotatePoint(item.center, pivot, angle);
      if (Number.isFinite(item.yaw)) tool.yaw = normDeg(item.yaw + angle);
    }
    rotated.add(tool.id);
  }
  // 内容标记：四类宿主里的 markers 绕同一个 pivot 转同样的角度（z 不变），facing 也 + angle。
  // 从 captureRotation 的基准重算（绝对角度），反复拖动 / 归零都不累积误差。
  if (Array.isArray(basis.markers) && basis.markers.length) {
    applySnapshotsRotation(basis.markers, pivot, angle);
  }
  const rotateHosts = [...basis.toolIds];
  const visitedHosts = new Set();
  while (rotateHosts.length) {
    const hostId = rotateHosts.shift();
    if (visitedHosts.has(hostId)) continue;
    visitedHosts.add(hostId);
    for (const decor of mountedDecor(doc, hostId)) {
      rotateHosts.push(decor.id);
      if (rotated.has(decor.id)) continue;
      const point = decorProbePoint(decor);
      if (!point) continue;
      const next = rotatePoint([point.x, point.y], pivot, angle);
      if (decor.type === 'stair' && Array.isArray(decor.path)) {
        // 楼梯是两点路径：整段绕宿主旋转轴转（两个端点都转），不是只挪中点。
        decor.path = decor.path.map((p) => rotatePoint([Number(p[0]), Number(p[1])], pivot, angle));
      } else {
        setDecorPlanPoint(decor, next[0], next[1]);
        // 装饰自己也有 yaw（立方体 / 三轴转过的装饰）：跟着宿主绕同一根竖直轴转。
        decor.yaw = normDeg((Number(decor.yaw) || 0) + angle);
      }
      materializeTool(doc, decor);
      rotated.add(decor.id);
    }
  }
  for (const id of rotated) {
    const tool = findTool(doc, id);
    if (!tool) continue;
    materializeTool(doc, tool);
    for (const hosted of hostedTools(doc, id)) materializeTool(doc, hosted);
  }
  // 房间互切 / 通道通行带 / 门洞穿透都可能因为这次旋转变化：统一按邻居重算。
  materializeNeighborsAffected(doc);
  return { ok: true, angle };
}

/**
 * 房间 / 自定义房间 / 矩形平台 / 自定义平台接 3D 旋转手柄（2026-12-26 用户确认）：
 * 绕世界 pivot 按世界旋转矩阵 R（3×3 行主序）刚体转整件。
 * - 走已有的 2D 旋转（朝 / 轮廓 + 挂件 + 内容标记）和房间倾斜（pitch / roll + 挂件继承）两条链路；
 *   矩形类先转到新的 yaw 再倾斜；自定义轮廓类把 R·旧倾斜拆成「先转轮廓、再倾斜」，
 *   所以已倾斜的自定义房间再转也仍然是同一个世界旋转（不累积误差）。
 * - 最后把刚体参照点移到 pivot + R·(旧参照点 − pivot)，外部支点（多选 / 自身坐标）和翻转姿态都对得上。
 * 调用方每次从拖动基准重算，传进来的是「本次总旋转」而不是增量。
 */
export function rotateRoomTiltByMatrix(doc, id, matrix, pivot) {
  const tool = findTool(doc, id);
  if (!tool || !isRoomTiltTool(tool)) return fail('不是房间 / 平台');
  const R = Array.isArray(matrix) && matrix.length === 3
    ? matrix.map((row) => (Array.isArray(row) && row.length === 3 ? row.map(Number) : null))
    : null;
  if (!R || R.some((row) => !row || !row.every(Number.isFinite))) return fail('旋转矩阵无效');
  if (!Array.isArray(pivot) || pivot.length < 3 || !pivot.slice(0, 3).every((value) => Number.isFinite(Number(value)))) {
    return fail('旋转中心无效');
  }
  const P = [Number(pivot[0]), Number(pivot[1]), Number(pivot[2])];
  const old = JSON.parse(JSON.stringify(tool));
  const c0 = roomTiltPivot(old);
  if (!c0) return fail('拿不到这个房间 / 平台的旋转中心');
  const oldTilt = roomTiltOf(old);
  const rect = old.type === 'room' || old.type === 'platform';
  const polyAnchor = (src) => {
    const pts = Array.isArray(src.polygon) ? src.polygon : [];
    if (!pts.length) return null;
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += Number(p[0]) || 0;
      sy += Number(p[1]) || 0;
    }
    const center = roomTiltPivot(src);
    if (!center) return null;
    return rotatePointAboutPivot(
      roomTiltRotation(src),
      [sx / pts.length, sy / pts.length, Number(src.z) || 0],
      center,
    );
  };
  // 多边形没有「转完仍是中心」的包围盒中心：用顶点平均点这个随刚体转动的点来核对位移。
  const oldAnchor = rect ? c0 : polyAnchor(old);
  if (!oldAnchor) return fail('拿不到这个房间 / 平台的旋转中心');
  const box0 = rect ? planBoxOf(old) : null;
  const yaw0 = rect ? (box0 ? Number(box0.yaw) || 0 : Number(old.yaw) || 0) : 0;
  const M0 = rotationFromObbAngles({ yaw: yaw0, pitch: oldTilt.pitch, roll: oldTilt.roll });
  const M1 = multiplyMatrices(R, M0);
  let planDeg = 0;
  let pitch1 = 0;
  let roll1 = 0;
  if (rect) {
    // 矩形类的完整姿态 = Rz(yaw)·Ry(−pitch)·Rx(roll)：直接反解三个角。
    const angles = matrixToObbAngles(M1);
    if (!angles) return fail('这一下旋转算不出稳定姿态');
    pitch1 = angles.pitch;
    roll1 = angles.roll;
    planDeg = normDeg(angles.yaw - yaw0);
  } else {
    // 自定义轮廓类的完整姿态 = Ry(−pitch)·Rx(roll)·Rz(轮廓角)。
    // 先把 R·旧姿态 按这个顺序拆开：选右下 2×2 让拆完的 RyRx 第二行第一列为 0。
    const a10 = M1[1][0];
    const a11 = M1[1][1];
    const phi = Math.abs(a10) < 1e-12 && Math.abs(a11) < 1e-12 ? 0 : Math.atan2(a10, a11);
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const T = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let r = 0; r < 3; r += 1) {
      T[r][0] = M1[r][0] * c - M1[r][1] * s;
      T[r][1] = M1[r][0] * s + M1[r][1] * c;
      T[r][2] = M1[r][2];
    }
    pitch1 = (Math.atan2(T[2][0], T[0][0]) * 180) / Math.PI;
    roll1 = (Math.atan2(-T[1][2], T[1][1]) * 180) / Math.PI;
    planDeg = normDeg((phi * 180) / Math.PI);
  }
  const cleanDeg = (value) => {
    const n = roundTo(normDeg(value), 3);
    return n === 0 ? 0 : n;
  };
  pitch1 = cleanDeg(pitch1);
  roll1 = cleanDeg(roll1);
  // 先绕世界的竖轴（pivot 的 x / y）转平面：同 2D 旋转的入口，多边形 / yaw / 挂件 / 内容标记一起走。
  if (Math.abs(planDeg) > 1e-9) {
    const basis = captureRotation(doc, [id]);
    if (!basis.ok) return basis;
    basis.pivot = [P[0], P[1]];
    const rotated = applyRotation(doc, basis, planDeg);
    if (!rotated.ok) return rotated;
  }
  // 再改倾斜 / 翻滚：setRoomTilt 自带挂件继承与带内 marker 跟随。
  const tilted = setRoomTilt(doc, id, { pitch: pitch1, roll: roll1 });
  if (!tilted.ok) return tilted;
  // 上面两步都绕当前中心做姿态；最后把中心移到「整件绕 pivot 做 R」应在的位置。
  const nowTool = findTool(doc, id);
  const cNow = nowTool ? roomTiltPivot(nowTool) : null;
  if (!cNow) return fail('旋转后找不到这个房间 / 平台的中心');
  const nowAnchor = rect ? cNow : (nowTool ? polyAnchor(nowTool) : null);
  if (!nowAnchor) return fail('旋转后找不到这个房间 / 平台的参照点');
  const target = rotatePointAboutPivot(R, oldAnchor, P);
  const delta = [target[0] - nowAnchor[0], target[1] - nowAnchor[1], target[2] - nowAnchor[2]];
  if (Math.hypot(delta[0], delta[1], delta[2]) > 1e-7) {
    if (!moveTool(doc, id, delta)) return fail('旋转后的位置调整失败');
  }
  return { ok: true };
}

/** 旋转过的房间 / 平台 / 立方体按「自身盒子」缩放（8 个手柄拖出来的尺寸）。 */
export function resizeToolToPlan(doc, id, plan) {
  const tool = findTool(doc, id);
  if (!tool) return fail('没有这个工具');
  // 倾斜 / 翻滚过的房间 / 平台：拖 2D 手柄按「自身盒子」加减会改变倾斜支点、牵连挂件重排，
  // 语义不成立 —— 改为数字改尺寸（setToolField footprintWidth / footprintDepth / wallHeight）。
  if (isRoomTiltTool(tool) && roomTilted(tool)) return fail('倾斜后请用数字改尺寸');
  const box = planBoxOf(tool);
  if (!box) return fail('这个工具没有矩形自身盒子');
  const mounted = cutHostTracks(tool.type) ? mountedDecor(doc, id) : [];
  // 内容标记：四类宿主缩放前按旧几何取出带内 markers，改完按 before / after union 同一口径映射。
  const followedMarkers = isRoomTiltTool(tool) ? markersInTool(doc, tool) : [];
  const before = (mounted.length || followedMarkers.length) ? toolUnion(doc, id) : null;
  const w = Number(plan && plan.w);
  const d = Number(plan && plan.d);
  if (!(w > 0) || !(d > 0)) return fail('尺寸无效');
  const minSide = tool.type === 'platform' ? MIN_PLATFORM : (['cube', 'stair', 'deck'].includes(tool.type) ? 0.2 : MIN_ROOM);
  if (w < minSide || d < minSide) {
    return fail(tool.type === 'room' ? `房间至少 ${MIN_ROOM} × ${MIN_ROOM} m` : '尺寸太小');
  }
  tool.center = [r3(Number(plan.cx) || box.cx), r3(Number(plan.cy) || box.cy)];
  tool.width = r3(w);
  tool.depth = r3(d);
  syncPlanFields(tool, {
    cx: tool.center[0], cy: tool.center[1], w, d, yaw: box.yaw,
  });
  if (tool.type === 'room') materializeNeighborsAffected(doc);
  else materializeTool(doc, tool);
  if (before) remapMountedDecor(doc, before, toolUnion(doc, id), mounted);
  if (before && followedMarkers.length) remapMarkers(followedMarkers, before, toolUnion(doc, id));
  return { ok: true };
}

/** 缩放入口（带挂载装饰）：先记旧包围盒，缩放完再按比例挪装饰。 */
export function resizeToolToAabb(doc, id, target) {
  const tool = findTool(doc, id);
  const mounted = tool && cutHostTracks(tool.type) ? mountedDecor(doc, id) : [];
  // 内容标记：四类宿主缩放前按旧几何取出带内 markers，改完按 before / after union 同一口径映射。
  const followedMarkers = tool && isRoomTiltTool(tool) ? markersInTool(doc, tool) : [];
  const before = (mounted.length || followedMarkers.length) ? toolUnion(doc, id) : null;
  const result = resizeToolToAabbInner(doc, id, target);
  if (result && result.ok && before) {
    const after = toolUnion(doc, id);
    remapMountedDecor(doc, before, after, mounted);
    if (followedMarkers.length) remapMarkers(followedMarkers, before, after);
    if (tool.type === 'deck' && after) {
      // remapMountedDecor 按「底边差」挪 z；装饰·平台上的剔除贴的是台板顶面，补上顶边与底边之差的剩余部分。
      const extra = r3(((Number(after[5]) || 0) - (Number(before[5]) || 0))
        - ((Number(after[4]) || 0) - (Number(before[4]) || 0)));
      if (Math.abs(extra) > 1e-9) {
        for (const item of mounted) {
          if (item.type !== 'cut') continue;
          item.center = [item.center[0], item.center[1], r3((Number(item.center[2]) || 0) + extra)];
          materializeTool(doc, item);
        }
        materializeNeighborsAffected(doc);
      }
    }
  }
  return result;
}

function resizeToolToAabbInner(doc, id, target) {
  const tool = findTool(doc, id);
  if (!tool || !Array.isArray(target) || target.length !== 6) return fail('没有这个工具');
  // 定稿冻结生成结果：参数编辑一律拒绝，数据一字不动（整体平移走 moveTool 仍生效）。
  if (tool.type === 'mountain' && tool.finalized === true) return fail(MOUNTAIN_FINALIZED_REASON);
  // 倾斜 / 翻滚过的房间 / 平台：世界 AABB 不再是自身盒子，按 AABB 缩放会把倾斜角度拉歪。
  if (isRoomTiltTool(tool) && roomTilted(tool)) return fail('倾斜后请用数字改尺寸');
  // 转过角度的矩形构件：世界 AABB 不再等于自身长宽，按 AABB 缩放会把它拉正 / 拉歪。
  const planBox = planBoxOf(tool);
  if (planBox && Math.abs(planBox.yaw) > 1e-9) {
    return fail('旋转过的构件按自身方向缩放（拖 2D 框上的手柄）');
  }
  // 三轴转过角度的装饰：按世界 AABB 缩放会把躺下的东西拉回站立，尺寸走右栏参数。
  if (isDecor3dTool(tool) && decorTilted(tool)) {
    return fail('转过角度的装饰按自身参数改尺寸（右栏改半径 / 高 / 底面长宽）');
  }
  // 斜墙同理：拖世界 AABB 会把它掰回横平竖直。
  if ((tool.type === 'wall' || tool.type === 'railing') && Math.abs(tool.line[0] - tool.line[2]) > 1e-9
    && Math.abs(tool.line[1] - tool.line[3]) > 1e-9) {
    return fail('斜墙 / 斜栏杆按自身方向改（右栏改长度，或转回去再拖）');
  }
  const box = target.map((value) => r3(value));
  if (box[1] - box[0] < 0.05) box[1] = box[0] + 0.05;
  if (box[3] - box[2] < 0.05) box[3] = box[2] + 0.05;
  if (box[5] - box[4] < 0.05) box[5] = box[4] + 0.05;
  if (tool.type === 'room') {
    const width = box[1] - box[0];
    const depth = box[3] - box[2];
    if (width < MIN_ROOM || depth < MIN_ROOM) return fail(`房间至少 ${MIN_ROOM} × ${MIN_ROOM} m`);
    tool.footprint = [box[0], box[1], box[2], box[3]];
    tool.z = r3(box[4] + tool.floorThickness);
    tool.wallHeight = r3(Math.max(MIN_WALL_HEIGHT, box[5] - tool.z));
    syncPlanFields(tool);
    // req1 §9.3.4：房间足迹变了 → 邻居墙的互切开口跟着变
    materializeNeighborsAffected(doc);
    return { ok: true };
  }
  if (tool.type === 'platform') {
    const width = box[1] - box[0];
    const depth = box[3] - box[2];
    if (width < MIN_PLATFORM || depth < MIN_PLATFORM) {
      return fail(`平台至少 ${MIN_PLATFORM} × ${MIN_PLATFORM} m`);
    }
    tool.footprint = [box[0], box[1], box[2], box[3]];
    tool.z = r3(box[4] + tool.floorThickness);
    syncPlanFields(tool);
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'corridor') {
    const area = ((doc.areas || []).find((item) => item && item.id === tool.areaId)) || null;
    const old = toolUnion(doc, id) || [0, 1, 0, 1, 0, 1];
    const oldPath = tool.path.map((p) => [...p]);
    const oldZ = tool.z;
    const oldHeight = tool.wallHeight;
    // 缩放只动 x / y；路径点的 z 保持原样（高度用「底」字段单独改）。
    tool.path = scalePathToBounds(tool.path, old, box);
    tool.wallHeight = r3(Math.max(MIN_WALL_HEIGHT, box[5] - tool.z));
    const outerHalf = corridorOuterHalf(tool);
    const normalized = normalizeCorridorPath(tool.path, area, outerHalf);
    if (!normalized.ok) {
      tool.path = oldPath;
      tool.z = oldZ;
      tool.wallHeight = oldHeight;
      return normalized;
    }
    dropHiddenWallsOnSegmentChange(tool, normalized.path.length);
    tool.path = normalized.path;
    dropSpanAnchors(tool);
    materializeCorridorAffected(doc);
    return { ok: true };
  }
  if (tool.type === 'polyroom') {
    const area = ((doc.areas || []).find((item) => item && item.id === tool.areaId)) || null;
    const old = toolUnion(doc, id) || [0, 1, 0, 1, 0, 1];
    const oldPolygon = tool.polygon.map((p) => [...p]);
    const oldZ = tool.z;
    const oldHeight = tool.wallHeight;
    tool.polygon = scalePathToBounds(tool.polygon, old, box);
    tool.z = r3(box[4] + tool.floorThickness);
    tool.wallHeight = r3(Math.max(MIN_WALL_HEIGHT, box[5] - tool.z));
    const normalized = normalizePolyRoomPath(tool.polygon, area, tool.wallThickness);
    if (!normalized.ok) {
      tool.polygon = oldPolygon;
      tool.z = oldZ;
      tool.wallHeight = oldHeight;
      return normalized;
    }
    dropHiddenWallsOnEdgeChange(tool, normalized.polygon.length);
    tool.polygon = normalized.polygon;
    // req1 §9.3.4：轮廓变了 → 邻居墙的互切开口跟着变
    materializeNeighborsAffected(doc);
    return { ok: true };
  }
  if (tool.type === 'polyplatform') {
    const area = ((doc.areas || []).find((item) => item && item.id === tool.areaId)) || null;
    const old = toolUnion(doc, id) || [0, 1, 0, 1, 0, 1];
    const oldPolygon = tool.polygon.map((p) => [...p]);
    const oldZ = tool.z;
    const normalized = normalizePolygonPath(scalePathToBounds(tool.polygon, old, box), area);
    if (!normalized.ok) {
      tool.polygon = oldPolygon;
      tool.z = oldZ;
      return normalized;
    }
    tool.polygon = normalized.polygon;
    tool.z = r3(box[4] + tool.floorThickness);
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'mountain') {
    // 山体（3b）：缩放只改底面多边形；height / z 不随缩放变（高度走右栏 / 3D 拖）。
    // 3b-3c：缩放传 keepCollinear:true —— 加点留下的共线顶点缩放后不丢（自定义平台 / 房间仍丢）。
    // 缩放基准取 polygon 自己的外框（生成器 aabb 含部件溢出，不能拿来反推底面缩放）。
    const area = ((doc.areas || []).find((item) => item && item.id === tool.areaId)) || null;
    const pts = (Array.isArray(tool.polygon) ? tool.polygon : [])
      .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
    const xs = pts.map((p) => Number(p[0]));
    const ys = pts.map((p) => Number(p[1]));
    const old = pts.length
      ? [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), 0, 1]
      : [0, 1, 0, 1, 0, 1];
    const oldPolygon = tool.polygon.map((p) => [...p]);
    const normalized = normalizePolygonPath(scalePathToBounds(tool.polygon, old, box), area, '山体', { keepCollinear: true });
    if (!normalized.ok) {
      tool.polygon = oldPolygon;
      return normalized;
    }
    tool.polygon = normalized.polygon;
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'wall' || tool.type === 'railing') {
    const railing = tool.type === 'railing';
    const axis = tool.axis === 'y' ? 'y' : 'x';
    const length = axis === 'x' ? box[1] - box[0] : box[3] - box[2];
    if (length < (railing ? 0.3 : 0.5)) return fail(`${railing ? '栏杆' : '墙'}至少 ${railing ? 0.3 : 0.5} m 长`);
    const thickness = r3(clamp(
      axis === 'x' ? box[3] - box[2] : box[1] - box[0],
      railing ? 0.05 : 0.2,
      railing ? 0.3 : 0.5,
    ));
    const cross = axis === 'x' ? (box[2] + box[3]) / 2 : (box[0] + box[1]) / 2;
    tool.line = axis === 'x'
      ? [r3(box[0]), r3(cross), r3(box[1]), r3(cross)]
      : [r3(cross), r3(box[2]), r3(cross), r3(box[3])];
    tool.thickness = thickness;
    tool.z = r3(box[4]);
    tool.height = r3(Math.max(railing ? 0.2 : MIN_WALL_HEIGHT, box[5] - box[4]));
    materializeToolAndHosted(doc, id);
    return { ok: true };
  }
  if (tool.type === 'door') {
    const span = Math.max(0.6, box[1] - box[0] >= box[3] - box[2] ? box[1] - box[0] : box[3] - box[2]);
    const height = Math.max(0.6, box[5] - box[4]);
    if (tool.host) {
      const side = findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0);
      if (!side) { tool.host = null; return resizeToolToAabb(doc, id, box); }
      const frame = sideFrame(side);
      const length = frame.length;
      const center = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2];
      const projection = sideProjection(side, center);
      const desired = projection.along;
      const spot = freeGap(side, Math.min(span, length - side.margin * 2), desired, doc, tool.id);
      if (spot == null) return fail('这段墙放不下门');
      tool.width = r3(Math.min(span, length - side.margin * 2));
      tool.height = r3(Math.min(height, side.height));
      tool.t = clamp(length > EPS ? spot / length : 0, 0, 1);
      materializeTool(doc, sideOwner(doc, side));
      materializeTool(doc, tool);
      return { ok: true };
    }
    tool.center = [r3((box[0] + box[1]) / 2), r3((box[2] + box[3]) / 2)];
    tool.axis = (box[1] - box[0]) >= (box[3] - box[2]) ? 'x' : 'y';
    tool.width = r3(Math.max(0.2, tool.axis === 'x' ? box[1] - box[0] : box[3] - box[2]));
    tool.thickness = r3(Math.max(0.05, tool.axis === 'x' ? box[3] - box[2] : box[1] - box[0]));
    tool.height = r3(height);
    tool.z = r3(box[4]);
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'cylinder' || tool.type === 'cone') {
    const radius = Math.max(0.1, Math.min(box[1] - box[0], box[3] - box[2]) / 2);
    tool.center = [r3((box[0] + box[1]) / 2), r3((box[2] + box[3]) / 2)];
    tool.radius = r3(radius);
    tool.z = r3(box[4]);
    tool.height = r3(Math.max(0.1, box[5] - box[4]));
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'cube') {
    tool.footprint = [box[0], box[1], box[2], box[3]];
    tool.z = r3(box[4]);
    tool.height = r3(Math.max(0.1, box[5] - box[4]));
    syncPlanFields(tool);
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'stair') {
    // 楼梯（2026-12-17）：总高由步高 / 步长从路径推导，不走包围盒缩放；改起点 / 终点或步参数。
    return fail('楼梯按起点 / 终点与步高 / 步长改，不用包围盒缩放');
  }
  if (tool.type === 'deck') {
    // 平台的底 ≠ 承托面：z 始终是承托面标高，顶面 = z + height；拖手柄只改顶面 / 平面尺寸。
    if (Array.isArray(tool.footprint)) {
      tool.footprint = [box[0], box[1], box[2], box[3]];
    }
    tool.height = r3(Math.max(0.05, box[5] - (Number(tool.z) || 0)));
    if (Number(tool.thickness) > tool.height) tool.thickness = r3(tool.height);
    syncPlanFields(tool);
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'ledge') {
    const along = tool.axis === 'y' ? box[3] - box[2] : box[1] - box[0];
    const across = tool.axis === 'y' ? box[1] - box[0] : box[3] - box[2];
    tool.width = r3(Math.max(0.6, along));
    tool.depth = r3(Math.max(0.2, across));
    tool.thickness = r3(clamp(box[5] - box[4], 0.05, 0.6));
    tool.height = r3(Math.max(tool.thickness, box[5] - (Number(tool.z) || 0)));
    // 檐板挂墙时按目标框中心反算沿墙位置（§9.3.3 的 host.t）：拖哪条边都跟手 ——
    // 只改 width / depth 会让檐板固定绕自己的中心长，拖右边缘会变成两边一起长。
    const cx = (box[0] + box[1]) / 2;
    const cy = (box[2] + box[3]) / 2;
    const side = tool.host ? findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0) : null;
    if (side) {
      const frame = sideFrame(side);
      const projection = sideProjection(side, [cx, cy]);
      tool.host.t = clamp(frame.length > EPS ? projection.along / frame.length : 0, 0, 1);
      const at = framePoint(frame, tool.host.t * frame.length);
      tool.center = [r3(at[0]), r3(at[1])];
      tool.axis = side.axis === 'y' ? 'y' : 'x';
    } else {
      // 自由放置（从墙上取下过）：中心就落在目标框中心。
      tool.center = [r3(cx), r3(cy)];
    }
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'bridge' || tool.type === 'brokenbridge') {
    const area = ((doc.areas || []).find((item) => item && item.id === tool.areaId)) || null;
    const old = toolUnion(doc, id) || [0, 1, 0, 1, 0, 1];
    const oldPath = tool.path.map((p) => [...p]);
    // 缩放只动 x / y；桥面 z 用「底」字段单独改。
    tool.path = scalePathToBounds(tool.path, old, box);
    const outerHalf = Number(tool.width) / 2 + (Number(tool.wallThickness) || 0);
    const normalized = normalizeCorridorPath(tool.path, area, outerHalf);
    if (!normalized.ok) {
      tool.path = oldPath;
      return normalized;
    }
    tool.path = normalized.path;
    dropSpanAnchors(tool);
    // 拱高跟着桥长等比缩放：拉长 / 缩短时拱形不变陡，形状还是同一条弧。
    const oldLen = polylineLength(oldPath);
    const newLen = polylineLength(tool.path);
    if (Number(tool.archHeight) > 0 && oldLen > 1e-6) {
      tool.archHeight = r3(Number(tool.archHeight) * (newLen / oldLen));
    }
    materializeNeighborsAffected(doc);
    return { ok: true };
  }
  if (tool.type === 'porch' || tool.type === 'window') {
    // 沿墙长取两个水平跨度的较大者；竖向按各自口径解释（见下）。
    const span = Math.max(0.4, box[1] - box[0] >= box[3] - box[2] ? box[1] - box[0] : box[3] - box[2]);
    const z = Number(tool.z) || 0;
    const side = tool.host
      ? findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0)
      : null;
    if (tool.host && !side) {
      downgradeToFree(doc, tool);
      return resizeToolToAabb(doc, id, box);
    }
    const wallH = side ? side.height : 20;
    // 门廊的包围盒顶 = 顶板顶面（z + 洞口高 + 顶板厚）；窗只有窗台板，盒顶 = 窗台面。
    if (tool.type === 'porch') {
      const canopyThickness = Number(tool.canopyThickness) || DEFAULT_CANOPY_THICKNESS;
      tool.height = r3(clamp(box[5] - z - canopyThickness, 0.6, Math.max(0.6, wallH)));
    } else {
      tool.sill = r3(clamp(box[5] - z, 0, Math.max(0, wallH - 0.3)));
      tool.height = r3(clamp(Number(tool.height) || DEFAULT_WINDOW_HEIGHT, 0.3, Math.max(0.3, wallH - tool.sill)));
    }
    if (side) {
      const frame = sideFrame(side);
      const length = frame.length;
      const width = Math.min(Math.max(0.4, span), Math.max(0.4, length - side.margin * 2));
      const projection = sideProjection(side, [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2]);
      const spot = freeGap(side, width, projection.along, doc, tool.id);
      if (spot == null) return fail('这段墙放不下（和已有的门窗重叠 / 墙太短）');
      tool.width = r3(width);
      tool.t = clamp(length > EPS ? spot / length : 0, 0, 1);
      materializeTool(doc, sideOwner(doc, side));
      materializeTool(doc, tool);
      return { ok: true };
    }
    tool.width = r3(Math.max(0.4, span));
    tool.center = [r3((box[0] + box[1]) / 2), r3((box[2] + box[3]) / 2)];
    if (tool.type === 'porch') tool.z = z;
    materializeTool(doc, tool);
    return { ok: true };
  }
  return fail('未知工具');
}

/**
 * 右栏数字改参数的总入口（四类宿主带动内容标记的 wrapper）：
 * - yaw：markers 绕平面自转中心（改前 planBoxOf 的 cx / cy）转「新 yaw − 旧 yaw」，facing 也 + delta；
 * - 其它字段：改前取带内 markers、改成功后按 before / after toolUnion 做与装饰同一口径的比例 / 平移映射。
 * 失败（ok:false）不动 markers；其它类型工具走原逻辑，逐值不变。
 */
export function setToolField(doc, id, field, value) {
  const tool = findTool(doc, id);
  // 山体定稿：除「取消/设置定稿」以外的参数编辑一律拒绝，doc 逐字节不变。
  if (tool && tool.type === 'mountain' && tool.finalized === true && field !== 'finalized') {
    return fail(MOUNTAIN_FINALIZED_REASON);
  }
  const isHost = Boolean(tool) && isRoomTiltTool(tool);
  const oldBox = isHost ? planBoxOf(tool) : null;
  const followedMarkers = isHost ? markersInTool(doc, tool) : [];
  const before = isHost && field !== 'yaw' && followedMarkers.length ? toolUnion(doc, id) : null;
  const result = setToolFieldInner(doc, id, field, value);
  if (!result || !result.ok || !isHost || !followedMarkers.length) return result;
  if (field === 'yaw') {
    const newBox = planBoxOf(tool);
    if (oldBox && newBox) {
      const delta = normDeg(newBox.yaw - oldBox.yaw);
      if (Math.abs(delta) > 1e-9) rotateMarkers(followedMarkers, [oldBox.cx, oldBox.cy], delta);
    }
    return result;
  }
  if (before) {
    const after = toolUnion(doc, id);
    if (after) remapMarkers(followedMarkers, before, after);
  }
  return result;
}

function setToolFieldInner(doc, id, field, value) {
  const tool = findTool(doc, id);
  if (!tool) return fail('没有这个工具');
  const number = Number(value);
  if (!Number.isFinite(number) && !['base', 'mode', 'curveSide', 'landform', 'finalized', 'depth'].includes(field)) {
    return fail('不是有效数字');
  }
  const area = (((doc || {}).areas || []).find((item) => item && item.id === tool.areaId)) || null;
  if (tool.type === 'room') {
    let dz = 0;
    const box = planBoxOf(tool);
    // 倾斜 / 翻滚过的房间和「转过角度」一样以自身盒子（center / width / depth / yaw）为准。
    const rotated = Boolean(box && (Math.abs(box.yaw) > 1e-9 || roomTilted(tool)));
    if (localAdjustmentsOf(tool).length && field === 'yaw' && Math.abs(normDeg(number)) > 1e-9) {
      return fail('带局部调整的房间暂不能改朝向；先把局部调整删掉，或先转好朝向再框选');
    }
    if (field === 'wallHeight') {
      const maxH = area ? Math.max(MIN_WALL_HEIGHT, area.aabb[5] - tool.z) : 20;
      tool.wallHeight = r3(clamp(number, MIN_WALL_HEIGHT, maxH));
    } else if (field === 'wallThickness') {
      const span = rotated ? box.w : (tool.footprint[1] - tool.footprint[0]);
      tool.wallThickness = r3(clamp(number, 0.15, Math.min(0.6, span / 4)));
    } else if (field === 'yaw') {
      syncPlanFields(tool, { ...box, yaw: normDeg(number) });
    } else if (field === 'footprintWidth') {
      const width = Math.max(MIN_ROOM, number);
      if (rotated && (Math.abs(box.yaw) > 1e-9 || !localAdjustmentsOf(tool).length)) {
        if (Math.abs(box.yaw) > 1e-9 && localAdjustmentsOf(tool).length) {
          scaleLocalRectRectsByRoomYaw(tool, box, 'x', width / (Number(box.w) || width));
        }
        tool.width = r3(width);
        syncPlanFields(tool);
      } else if (localAdjustmentsOf(tool).length) {
        const b = localAdjustedOuterBounds(tool);
        const s = b && b[1] - b[0] > 1e-6 ? width / (b[1] - b[0]) : NaN;
        if (Number.isFinite(s) && s > 0) {
          tool.footprint[0] = r3(b[0] + (tool.footprint[0] - b[0]) * s);
          tool.footprint[1] = r3(b[0] + (tool.footprint[1] - b[0]) * s);
          scaleLocalAdjustments(tool, 'x', b[0], s);
          if (roomTilted(tool)) {
            tool.width = r3(width);
            tool.center = [r3(b[0] + (Number(tool.center[0]) - b[0]) * s), tool.center[1]];
          }
          syncPlanFields(tool);
        }
      } else {
        const cx = (tool.footprint[0] + tool.footprint[1]) / 2;
        tool.footprint[0] = r3(cx - width / 2);
        tool.footprint[1] = r3(cx + width / 2);
        syncPlanFields(tool);
      }
    } else if (field === 'footprintDepth') {
      const depth = Math.max(MIN_ROOM, number);
      if (rotated && (Math.abs(box.yaw) > 1e-9 || !localAdjustmentsOf(tool).length)) {
        if (Math.abs(box.yaw) > 1e-9 && localAdjustmentsOf(tool).length) {
          scaleLocalRectRectsByRoomYaw(tool, box, 'y', depth / (Number(box.d) || depth));
        }
        tool.depth = r3(depth);
        syncPlanFields(tool);
      } else if (localAdjustmentsOf(tool).length) {
        const b = localAdjustedOuterBounds(tool);
        const s = b && b[3] - b[2] > 1e-6 ? depth / (b[3] - b[2]) : NaN;
        if (Number.isFinite(s) && s > 0) {
          tool.footprint[2] = r3(b[2] + (tool.footprint[2] - b[2]) * s);
          tool.footprint[3] = r3(b[2] + (tool.footprint[3] - b[2]) * s);
          scaleLocalAdjustments(tool, 'y', b[2], s);
          if (roomTilted(tool)) {
            tool.depth = r3(depth);
            tool.center = [tool.center[0], r3(b[2] + (Number(tool.center[1]) - b[2]) * s)];
          }
          syncPlanFields(tool);
        }
      } else {
        const cy = (tool.footprint[2] + tool.footprint[3]) / 2;
        tool.footprint[2] = r3(cy - depth / 2);
        tool.footprint[3] = r3(cy + depth / 2);
        syncPlanFields(tool);
      }
    } else if (field === 'centerX' || field === 'centerY') {
      if (rotated) {
        tool.center = field === 'centerX' ? [r3(number), r3(box.cy)] : [r3(box.cx), r3(number)];
        syncPlanFields(tool);
      } else {
        const axis = field === 'centerX' ? 0 : 1;
        const current = (tool.footprint[axis * 2] + tool.footprint[axis * 2 + 1]) / 2;
        const delta = number - current;
        tool.footprint[axis * 2] = r3(tool.footprint[axis * 2] + delta);
        tool.footprint[axis * 2 + 1] = r3(tool.footprint[axis * 2 + 1] + delta);
        syncPlanFields(tool);
      }
    } else if (field === 'z') {
      dz = r3(number) - (Number(tool.z) || 0);
      tool.z = r3(number);
    } else return fail('未知字段');
    // req1 §9.3.4：房间足迹 / 墙高变化会改互切开口
    materializeNeighborsAffected(doc);
    liftMountedDecor(doc, id, dz);
    return { ok: true };
  }
  if (tool.type === 'platform') {
    let dz = 0;
    const box = planBoxOf(tool);
    const rotated = Boolean(box && (Math.abs(box.yaw) > 1e-9 || roomTilted(tool)));
    if (localAdjustmentsOf(tool).length && field === 'yaw' && Math.abs(normDeg(number)) > 1e-9) {
      return fail('带局部调整的平台暂不能改朝向；先把局部调整删掉，或先转好朝向再框选');
    }
    if (field === 'floorThickness') {
      tool.floorThickness = r3(clamp(number, 0.05, 2));
    } else if (field === 'yaw') {
      syncPlanFields(tool, { ...box, yaw: normDeg(number) });
    } else if (field === 'footprintWidth') {
      const width = Math.max(MIN_PLATFORM, number);
      if (rotated && (Math.abs(box.yaw) > 1e-9 || !localAdjustmentsOf(tool).length)) {
        if (Math.abs(box.yaw) > 1e-9 && localAdjustmentsOf(tool).length) {
          scaleLocalRectRectsByRoomYaw(tool, box, 'x', width / (Number(box.w) || width));
        }
        tool.width = r3(width);
      } else if (localAdjustmentsOf(tool).length) {
        const b = localAdjustedOuterBounds(tool);
        const s = b && b[1] - b[0] > 1e-6 ? width / (b[1] - b[0]) : NaN;
        if (Number.isFinite(s) && s > 0) {
          tool.footprint[0] = r3(b[0] + (tool.footprint[0] - b[0]) * s);
          tool.footprint[1] = r3(b[0] + (tool.footprint[1] - b[0]) * s);
          scaleLocalAdjustments(tool, 'x', b[0], s);
          if (roomTilted(tool)) {
            tool.width = r3(width);
            tool.center = [r3(b[0] + (Number(tool.center[0]) - b[0]) * s), tool.center[1]];
          }
          syncPlanFields(tool);
        }
      } else {
        const cx = (tool.footprint[0] + tool.footprint[1]) / 2;
        tool.footprint[0] = r3(cx - width / 2);
        tool.footprint[1] = r3(cx + width / 2);
      }
      syncPlanFields(tool);
    } else if (field === 'footprintDepth') {
      const depth = Math.max(MIN_PLATFORM, number);
      if (rotated && (Math.abs(box.yaw) > 1e-9 || !localAdjustmentsOf(tool).length)) {
        if (Math.abs(box.yaw) > 1e-9 && localAdjustmentsOf(tool).length) {
          scaleLocalRectRectsByRoomYaw(tool, box, 'y', depth / (Number(box.d) || depth));
        }
        tool.depth = r3(depth);
      } else if (localAdjustmentsOf(tool).length) {
        const b = localAdjustedOuterBounds(tool);
        const s = b && b[3] - b[2] > 1e-6 ? depth / (b[3] - b[2]) : NaN;
        if (Number.isFinite(s) && s > 0) {
          tool.footprint[2] = r3(b[2] + (tool.footprint[2] - b[2]) * s);
          tool.footprint[3] = r3(b[2] + (tool.footprint[3] - b[2]) * s);
          scaleLocalAdjustments(tool, 'y', b[2], s);
          if (roomTilted(tool)) {
            tool.depth = r3(depth);
            tool.center = [tool.center[0], r3(b[2] + (Number(tool.center[1]) - b[2]) * s)];
          }
          syncPlanFields(tool);
        }
      } else {
        const cy = (tool.footprint[2] + tool.footprint[3]) / 2;
        tool.footprint[2] = r3(cy - depth / 2);
        tool.footprint[3] = r3(cy + depth / 2);
      }
      syncPlanFields(tool);
    } else if (field === 'centerX' || field === 'centerY') {
      if (rotated) {
        tool.center = field === 'centerX' ? [r3(number), r3(box.cy)] : [r3(box.cx), r3(number)];
      } else {
        const axis = field === 'centerX' ? 0 : 1;
        const current = (tool.footprint[axis * 2] + tool.footprint[axis * 2 + 1]) / 2;
        const delta = number - current;
        tool.footprint[axis * 2] = r3(tool.footprint[axis * 2] + delta);
        tool.footprint[axis * 2 + 1] = r3(tool.footprint[axis * 2 + 1] + delta);
      }
      syncPlanFields(tool);
    } else if (field === 'z') {
      dz = r3(number) - (Number(tool.z) || 0);
      tool.z = r3(number);
    } else return fail('未知字段');
    materializeTool(doc, tool);
    liftMountedDecor(doc, id, dz);
    return { ok: true };
  }
  if (tool.type === 'polyplatform') {
    let dz = 0;
    if (field === 'floorThickness') {
      tool.floorThickness = r3(clamp(number, 0.05, 2));
    } else if (field === 'z') {
      dz = r3(number) - (Number(tool.z) || 0);
      tool.z = r3(number);
    } else return fail('未知字段');
    materializeTool(doc, tool);
    liftMountedDecor(doc, id, dz);
    return { ok: true };
  }
  if (tool.type === 'mountain') {
    if (field === 'height') {
      tool.height = r3(clamp(number, MOUNTAIN_HEIGHT_MIN, MOUNTAIN_HEIGHT_MAX));
    } else if (field === 'z') {
      tool.z = r3(number);
    } else if (field === 'landform') {
      const next = String(value);
      if (!MOUNTAIN_LANDFORMS.includes(next)) return fail('未知地貌类型');
      tool.landform = next;
      if (next === 'canyon') {
        if (!MOUNTAIN_CANYON_GAPS.includes(Number(tool.canyonGap))) tool.canyonGap = MOUNTAIN_CANYON_GAP_DEFAULT;
      } else {
        tool.canyonGap = null;
      }
    } else if (field === 'canyonGap') {
      if (tool.landform !== 'canyon') return fail('只有峡谷地貌有谷宽');
      const gap = Number(value);
      if (!MOUNTAIN_CANYON_GAPS.includes(gap)) return fail('谷宽只能是 0.20 / 0.35 / 0.50');
      tool.canyonGap = gap;
    } else if (field === 'rocks.count' || field === 'rocks.size') {
      const current = tool.rocks && typeof tool.rocks === 'object' ? tool.rocks : {};
      const limits = field === 'rocks.count'
        ? [0, MOUNTAIN_ROCK_COUNT_MAX]
        : [0, MOUNTAIN_ROCK_SIZE_MAX];
      const clamped = clamp(Math.trunc(number), limits[0], limits[1]);
      tool.rocks = field === 'rocks.count'
        ? { count: clamped, size: Number.isFinite(Number(current.size)) ? Math.trunc(Number(current.size)) : 1 }
        : { count: Number.isFinite(Number(current.count)) ? Math.trunc(Number(current.count)) : 2, size: clamped };
    } else if (field === 'finalized') {
      const flag = value === true || value === 'true' ? true : (value === false || value === 'false' ? false : null);
      if (flag == null) return fail('不是有效布尔值');
      tool.finalized = flag;
    } else if (field === 'seed') {
      const nextSeed = Math.trunc(number);
      if (!(nextSeed >= 0)) return fail('种子必须是非负整数');
      tool.seed = nextSeed;
      const seeds = Array.isArray(tool.seeds) ? tool.seeds.map((item) => mountainSeedOf(item)) : [];
      if (seeds[seeds.length - 1] !== nextSeed) seeds.push(nextSeed);
      while (seeds.length > MOUNTAIN_SEED_HISTORY) seeds.shift();
      tool.seeds = seeds;
    } else return fail('未知字段');
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'corridor') {
    let dz = 0;
    if (field === 'wallHeight') {
      const maxH = area ? Math.max(MIN_WALL_HEIGHT, area.aabb[5] - tool.z) : 20;
      tool.wallHeight = r3(clamp(number, MIN_WALL_HEIGHT, maxH));
    } else if (field === 'wallThickness') {
      tool.wallThickness = r3(clamp(number, 0.15, 0.6));
    } else if (field === 'width') {
      const nextWidth = r3(clamp(number, MIN_CORRIDOR_WIDTH, 12));
      const outerHalf = nextWidth / 2 + tool.wallThickness;
      const normalized = normalizeCorridorPath(tool.path, area, outerHalf);
      if (!normalized.ok) return normalized;
      tool.width = nextWidth;
      dropHiddenWallsOnSegmentChange(tool, normalized.path.length);
      tool.path = normalized.path;
    } else if (field === 'z') {
      const next = r3(number);
      const delta = next - Number(tool.z);
      dz = delta;
      tool.path = tool.path.map((p) => [
        p[0], p[1],
        r3((Number.isFinite(Number(p[2])) ? Number(p[2]) : Number(tool.z)) + delta),
      ]);
      tool.z = next;
      dropSpanAnchors(tool);
    } else return fail('未知字段');
    materializeCorridorAffected(doc);
    liftMountedDecor(doc, id, dz);
    return { ok: true };
  }
  if (tool.type === 'polyroom') {
    let dz = 0;
    if (field === 'wallHeight') {
      const maxH = area ? Math.max(MIN_WALL_HEIGHT, area.aabb[5] - tool.z) : 20;
      tool.wallHeight = r3(clamp(number, MIN_WALL_HEIGHT, maxH));
    } else if (field === 'wallThickness') {
      const nextThickness = r3(clamp(number, 0.15, 0.6));
      const normalized = normalizePolyRoomPath(tool.polygon, area, nextThickness);
      if (!normalized.ok) return normalized;
      dropHiddenWallsOnEdgeChange(tool, normalized.polygon.length);
      tool.wallThickness = nextThickness;
      tool.polygon = normalized.polygon;
    } else if (field === 'z') {
      dz = r3(number) - (Number(tool.z) || 0);
      tool.z = r3(number);
    } else return fail('未知字段');
    // req1 §9.3.4：轮廓 / 墙高 / 墙厚变化会改互切开口
    materializeNeighborsAffected(doc);
    liftMountedDecor(doc, id, dz);
    return { ok: true };
  }
  if (tool.type === 'wall' || tool.type === 'railing') {
    const railing = tool.type === 'railing';
    if (field === 'height') tool.height = r3(Math.max(railing ? 0.2 : MIN_WALL_HEIGHT, number));
    else if (field === 'thickness') tool.thickness = r3(clamp(number, railing ? 0.05 : 0.2, railing ? 0.3 : 0.5));
    else if (field === 'length') {
      // 沿墙自己的方向改长度（斜墙不会被掰回横平竖直）。
      const length = Math.max(railing ? 0.3 : 0.5, number);
      const [ax, ay, bx, by] = tool.line.map(Number);
      const dx = bx - ax;
      const dy = by - ay;
      const current = Math.hypot(dx, dy) || 1;
      const ux = dx / current;
      const uy = dy / current;
      const cx = (ax + bx) / 2;
      const cy = (ay + by) / 2;
      tool.line = [
        r3(cx - (ux * length) / 2), r3(cy - (uy * length) / 2),
        r3(cx + (ux * length) / 2), r3(cy + (uy * length) / 2),
      ];
      if (Math.abs(dy) < 1e-9) tool.axis = 'x';
      else if (Math.abs(dx) < 1e-9) tool.axis = 'y';
    } else if (field === 'yaw') {
      // 朝向：绕墙中心转到指定角度（0 = 沿 +X）。
      const [ax, ay, bx, by] = tool.line.map(Number);
      const length = Math.hypot(bx - ax, by - ay) || 1;
      const rad = normDeg(number) * (Math.PI / 180);
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const cx = (ax + bx) / 2;
      const cy = (ay + by) / 2;
      tool.line = [
        r3(cx - (ux * length) / 2), r3(cy - (uy * length) / 2),
        r3(cx + (ux * length) / 2), r3(cy + (uy * length) / 2),
      ];
    } else if (field === 'z') tool.z = r3(number);
    else return fail('未知字段');
    materializeToolAndHosted(doc, id);
    return { ok: true };
  }
  if (tool.type === MECH_DOOR_TYPE) {
    // 可交互门只认门宽 / 门高（米）：写进落点 params（厘米）并标「已单独调整」；其余参数在白盒外填。
    if (field === 'width') return setMechDoorSize(doc, tool, { width: number });
    if (field === 'height') return setMechDoorSize(doc, tool, { height: number });
    return fail('可交互门只改门宽 / 门高；开门角度、开关耗时、交互半径等到「逐区投放」的落点条目里填');
  }
  if (tool.type === 'door') {
    const punchBefore = punchToolsOf(doc, tool);
    if (field === 'width') {
      if (tool.host) {
        const side = findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0);
        if (!side) return fail('宿主不存在');
        const length = sideFrame(side).length;
        const width = r3(clamp(number, 0.6, length - side.margin * 2));
        const desired = (Number(tool.t) || 0.5) * length;
        const spot = freeGap(side, width, desired, doc, tool.id);
        if (spot == null) return fail('这段墙放不下这个门宽（和别的门重叠 / 墙太短）');
        tool.width = width;
        tool.t = clamp(length > EPS ? spot / length : 0, 0, 1);
        materializeTool(doc, sideOwner(doc, side));
      } else {
        tool.width = r3(Math.max(0.2, number));
      }
    } else if (field === 'height') {
      const maxH = tool.host
        ? (findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0) || {}).height || 20
        : 20;
      tool.height = r3(clamp(number, 0.6, maxH));
      if (tool.host) {
        const side = findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0);
        if (side) materializeTool(doc, sideOwner(doc, side));
      }
    } else if (field === 'thickness') {
      if (!tool.host) tool.thickness = r3(clamp(number, 0.05, 0.6));
    } else if (field === 'z') {
      if (!tool.host) tool.z = r3(number);
    } else return fail('未知字段');
    materializeTool(doc, tool);
    // 门宽 / 门高改了：穿透到别的房间墙上的洞跟着改。
    refreshDoorPunches(doc, tool, punchBefore);
    return { ok: true };
  }
  if (tool.type === 'cut') {
    if (field === 'width') tool.width = r3(Math.max(CUT_MIN_SIZE, number));
    else if (field === 'height') tool.height = r3(Math.max(CUT_MIN_SIZE, number));
    else if (field === 'centerZ') {
      tool.center = [r3(tool.center[0]), r3(tool.center[1]), r3(number)];
    } else if (field === 'yaw') tool.yaw = normDeg(number);
    else if (field === 'centerX' || field === 'centerY') {
      const axis = field === 'centerX' ? 0 : 1;
      tool.center = tool.center.slice();
      tool.center[axis] = r3(number);
    } else if (field === 'depth') {
      // 山体缺口（3b-3a）的「挖深」：从山体底面往上挖的米数；留空 / null = 挖穿（删字段）。
      // 只有宿主是山体的剔除才有挖深；墙 / 栏杆 / 地板剔除不认这个字段。
      const hostTool = tool.host && tool.host.tool ? findTool(doc, tool.host.tool) : null;
      if (!isMountainCutTool(tool, hostTool)) return fail('只有山体缺口能改挖深');
      if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
        delete tool.depth;
      } else {
        const depth = Number(value);
        if (!Number.isFinite(depth) || !(depth > 0)) return fail('挖深必须是大于 0 的米数（留空 = 挖穿）');
        tool.depth = r3(depth);
      }
    } else return fail('未知字段');
    // 剔除矩形一变，被切的墙 / 栏杆 / 山体都要跟着重算（缺口跟着变，移走后恢复）。
    materializeNeighborsAffected(doc);
    return { ok: true };
  }
  if (tool.type === 'cylinder' || tool.type === 'cone') {
    if (field === 'radius') tool.radius = r3(Math.max(0.1, number));
    else if (field === 'height') tool.height = r3(Math.max(0.1, number));
    else if (field === 'z') tool.z = r3(number);
    // 三轴旋转（2026-12-13）：朝向 / 倾斜 / 翻滚三个角，与 3D 环、右栏输入同一套。
    else if (DECOR_ROTATE_AXES.includes(field)) tool[field] = normDeg(number);
    else return fail('未知字段');
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'cube') {
    const box = planBoxOf(tool);
    const rotated = Boolean(box && Math.abs(box.yaw) > 1e-9);
    if (field === 'height') tool.height = r3(Math.max(0.1, number));
    else if (field === 'yaw') {
      syncPlanFields(tool, { ...box, yaw: normDeg(number) });
    } else if (field === 'pitch' || field === 'roll') {
      tool[field] = normDeg(number);
    } else if (field === 'footprintWidth') {
      const width = Math.max(0.2, number);
      if (rotated) tool.width = r3(width);
      else {
        const cx = (tool.footprint[0] + tool.footprint[1]) / 2;
        tool.footprint[0] = r3(cx - width / 2);
        tool.footprint[1] = r3(cx + width / 2);
      }
      syncPlanFields(tool);
    } else if (field === 'footprintDepth') {
      const depth = Math.max(0.2, number);
      if (rotated) tool.depth = r3(depth);
      else {
        const cy = (tool.footprint[2] + tool.footprint[3]) / 2;
        tool.footprint[2] = r3(cy - depth / 2);
        tool.footprint[3] = r3(cy + depth / 2);
      }
      syncPlanFields(tool);
    } else if (field === 'z') tool.z = r3(number);
    else return fail('未知字段');
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'stair') {
    // 楼梯（2026-12-17）：路径两点 + 单级高 / 单级步长 + 直线 / 圆弧；总升高与级数自动推导。
    if (field === 'width') tool.width = r3(clamp(number, 0.3, 12));
    else if (field === 'stepHeight') tool.stepHeight = r3(clamp(number, 0.05, 1));
    else if (field === 'stepRun') tool.stepRun = r3(clamp(number, 0.05, 2));
    else if (field === 'mode') {
      const raw = String(value);
      const next = (raw === 'arc' || raw === 'curve') ? 'arc'
        : ((raw === 'straight' || raw === 'line') ? 'straight' : '');
      if (!next) return fail('楼梯线型只有直线（straight）/ 圆弧（arc）');
      if (next === 'arc' && Array.isArray(tool.path) && tool.path.length > 2) {
        return fail('多段楼梯只支持直线段（圆弧只用于单段）');
      }
      tool.mode = next;
    } else if (field === 'curveAngle') tool.curveAngle = r3(clamp(number, 5, 180));
    else if (field === 'riseTarget') {
      // 终点对高：空 / auto = 清掉（回到按步长算级数）；正数 = 对齐到这个总升高。
      if (value == null || value === '' || value === 'auto') delete tool.riseTarget;
      else if (!Number.isFinite(number) || number <= 0.05) return fail('终点对齐的升高应为大于 0.05 的正数');
      else tool.riseTarget = r3(number);
    } else if (field === 'curveSide') {
      const raw = String(value);
      if (raw !== 'left' && raw !== 'right') return fail('弯曲方向只有 left / right');
      tool.curveSide = raw;
    } else if (field === 'z') tool.z = r3(number);
    else return fail('未知字段');
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'deck') {
    const box = planBoxOf(tool);
    const rotated = Boolean(box && Math.abs(box.yaw) > 1e-9);
    const oldTop = (Number(tool.z) || 0) + (Number(tool.height) || DEFAULT_DECK_HEIGHT);
    if (field === 'base') {
      const raw = String(value);
      const next = (raw === 'fill' || raw === '0') ? 'fill' : ((raw === 'posts' || raw === '1') ? 'posts' : '');
      if (!next) return fail('支承形式只有立柱（posts）/ 填充（fill）');
      tool.base = next;
    } else if (field === 'height') {
      tool.height = r3(Math.max(0.05, number));
      if (Number(tool.thickness) > tool.height) tool.thickness = r3(tool.height);
    } else if (field === 'yaw') {
      syncPlanFields(tool, { ...box, yaw: normDeg(number) });
    } else if (field === 'thickness') {
      tool.thickness = r3(clamp(number, 0.05, Math.max(0.05, Math.min(Number(tool.height) || 0.05, 2))));
    } else if (field === 'footprintWidth' || field === 'footprintDepth') {
      const next = Math.max(0.2, number);
      const key = field === 'footprintWidth' ? 'width' : 'depth';
      if (rotated) tool[key] = r3(next);
      else {
        const axis = field === 'footprintWidth' ? 0 : 1;
        const cx = (tool.footprint[axis * 2] + tool.footprint[axis * 2 + 1]) / 2;
        tool.footprint[axis * 2] = r3(cx - next / 2);
        tool.footprint[axis * 2 + 1] = r3(cx + next / 2);
      }
      syncPlanFields(tool);
    } else if (field === 'z') {
      tool.z = r3(number);
    } else return fail('未知字段');
    materializeTool(doc, tool);
    const topDelta = r3((Number(tool.z) || 0) + (Number(tool.height) || 0) - oldTop);
    if (Math.abs(topDelta) > 1e-9) liftMountedDecor(doc, id, topDelta);
    return { ok: true };
  }
  if (tool.type === 'ledge') {
    // 窄檐（§9.3.3）：宽沿墙 / 挑出 / 距地高 / 板厚；改完立刻重算檐板。
    if (field === 'width') tool.width = r3(Math.max(0.6, number));
    else if (field === 'depth') tool.depth = r3(Math.max(0.2, number));
    else if (field === 'height') tool.height = r3(clamp(number, tool.thickness || DEFAULT_LEDGE_THICKNESS, 20));
    else if (field === 'thickness') tool.thickness = r3(clamp(number, 0.05, 0.6));
    else if (field === 'z') { if (!tool.host) tool.z = r3(number); }
    else return fail('未知字段');
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'bridge' || tool.type === 'brokenbridge') {
    if (field === 'width') tool.width = r3(clamp(number, MIN_CORRIDOR_WIDTH, 12));
    else if (field === 'wallThickness') tool.wallThickness = r3(clamp(number, 0, 0.6));
    else if (field === 'floorThickness') tool.floorThickness = r3(clamp(number, 0.05, 2));
    else if (field === 'railing') tool.railing = number !== 0;
    else if (field === 'archHeight') {
      // 拱高 archHeight：0 = 直桥；再高也不能超过玩家能走的坡度（design.md maxSlopeDeg）。
      const arch = Math.max(0, number);
      const steep = spanArchMaxSlope(tool.path || [], arch);
      if (steep > MAX_SLOPE_DEG + 1e-6) {
        return fail(`拱太高：桥面最陡一段 ${r3(steep)}°，上限 ${MAX_SLOPE_DEG}°（玩家走不上去）`);
      }
      tool.archHeight = r3(arch);
    } else if (field === 'z') {
      const delta = r3(number) - (Number(tool.z) || 0);
      tool.path = tool.path.map((p) => [
        p[0], p[1], r3((Number.isFinite(Number(p[2])) ? Number(p[2]) : Number(tool.z)) + delta),
      ]);
      tool.z = r3(number);
      dropSpanAnchors(tool);
      materializeNeighborsAffected(doc);
      liftMountedDecor(doc, id, delta);
      return { ok: true };
    } else return fail('未知字段');
    materializeNeighborsAffected(doc);
    return { ok: true };
  }
  if (tool.type === 'porch') {
    if (field === 'width') {
      const result = setOpeningWidth(doc, tool, number);
      if (!result.ok) return result;
    } else if (field === 'height') {
      const side = tool.host ? findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0) : null;
      tool.height = r3(clamp(number, 0.6, side ? Math.max(0.6, side.height) : 20));
      if (side) materializeTool(doc, sideOwner(doc, side));
    } else if (field === 'canopyDepth') tool.canopyDepth = r3(clamp(number, 0.2, 4));
    else if (field === 'canopyThickness') tool.canopyThickness = r3(clamp(number, 0.05, 1));
    else if (field === 'postSize') tool.postSize = r3(clamp(number, 0.1, 0.8));
    else if (field === 'z') { if (!tool.host) tool.z = r3(number); }
    else return fail('未知字段');
    materializeTool(doc, tool);
    return { ok: true };
  }
  if (tool.type === 'window') {
    if (field === 'width') {
      const result = setOpeningWidth(doc, tool, number);
      if (!result.ok) return result;
    } else if (field === 'height' || field === 'sill') {
      const side = tool.host ? findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0) : null;
      if (field === 'sill') {
        tool.sill = r3(clamp(number, 0, side ? Math.max(0, side.height - 0.3) : 20));
        if (side) {
          tool.height = r3(Math.min(Number(tool.height) || DEFAULT_WINDOW_HEIGHT,
            Math.max(0.3, side.height - tool.sill)));
        }
      } else {
        // D5：窗高上限 = 墙高 − 窗台高
        const maxH = side ? Math.max(0.3, side.height - (Number(tool.sill) || 0)) : 20;
        tool.height = r3(clamp(number, 0.3, maxH));
      }
      if (side) materializeTool(doc, sideOwner(doc, side));
    } else if (field === 'sillDepth') tool.sillDepth = r3(clamp(number, 0.05, 2));
    else if (field === 'sillThickness') tool.sillThickness = r3(clamp(number, 0.02, 0.4));
    else if (field === 'z') { if (!tool.host) tool.z = r3(number); }
    else return fail('未知字段');
    materializeTool(doc, tool);
    return { ok: true };
  }
  return fail('未知工具');
}

// ---------------------------------------------------------------------------
// 装饰三轴旋转（2026-12-13 用户拍板）：3D 环拖动 / 右栏角度框都落在这里
// ---------------------------------------------------------------------------

/** 这件装饰当前的三轴角度（不是圆柱 / 圆锥 / 立方体就返回 null）。 */
export function decorRotationAngles(doc, id) {
  const tool = findTool(doc, id);
  return isDecor3dTool(tool) ? decorAngles(tool) : null;
}

/**
 * 改一个轴的角度（绝对值，不是增量）。转的是真实几何：物化时按「最低点落在承托面」重算，
 * 所以不会插地 / 悬空；挂载关系、平面位置都不动。
 */
export function setDecorAngle(doc, id, axis, value) {
  const tool = findTool(doc, id);
  if (!isDecor3dTool(tool)) return fail('这件装饰不能三轴旋转（只有圆柱 / 圆锥 / 立方体可以）');
  if (!DECOR_ROTATE_AXES.includes(String(axis))) return fail('未知旋转轴');
  const number = Number(value);
  if (!Number.isFinite(number)) return fail('不是有效角度');
  tool[axis] = normDeg(number);
  materializeTool(doc, tool);
  return { ok: true, angles: decorAngles(tool), obb: decorObbOf(tool) };
}

/** 门窗族改宽（§9.3.4）：宿主墙上重新找空位，夹到墙长 − 边距；自由态直接改。 */
function setOpeningWidth(doc, tool, number) {
  if (!tool.host) {
    tool.width = r3(Math.max(0.2, number));
    return { ok: true };
  }
  const side = findHostSide(doc, tool.host.tool, tool.host.side, tool.host.seg || 0);
  if (!side) return fail('宿主不存在');
  const length = sideFrame(side).length;
  const width = r3(clamp(number, 0.4, Math.max(0.4, length - side.margin * 2)));
  const desired = (Number(tool.t) || 0.5) * length;
  const spot = freeGap(side, width, desired, doc, tool.id);
  if (spot == null) return fail('这段墙放不下这个宽度（和别的门窗重叠 / 墙太短）');
  tool.width = width;
  tool.t = clamp(length > EPS ? spot / length : 0, 0, 1);
  materializeTool(doc, sideOwner(doc, side));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 路径编辑 / 复制
// ---------------------------------------------------------------------------

export function setCorridorPath(doc, id, rawPath, area) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'corridor') return fail('不是通道');
  const normalized = normalizeCorridorPath(rawPath, area, corridorOuterHalf(tool), tool.z);
  if (!normalized.ok) return normalized;
  dropHiddenWallsOnSegmentChange(tool, normalized.path.length);
  tool.path = normalized.path;
  dropSpanAnchors(tool);
  materializeNeighborsAffected(doc);
  return { ok: true };
}

// ---- 通道中途加减拐点（PLAN §10.3.3）----

/** 通道上挂着的门窗 / 窄檐快照：插删点失败时整体还原（含中心、高度、层厚、out）。 */
function openingSnapshot(doc, hostToolId) {
  return hostedTools(doc, hostToolId).map((tool) => ({
    tool,
    host: tool.host ? { ...tool.host } : null,
    t: tool.type === 'ledge' ? Number((tool.host || {}).t ?? 0.5) : Number(tool.t ?? 0.5),
    out: tool.out,
    center: Array.isArray(tool.center) ? [tool.center[0], tool.center[1]] : null,
    z: tool.z,
    thickness: tool.thickness,
    height: tool.height,
    areaId: tool.areaId,
  }));
}

function restoreOpenings(doc, snaps) {
  for (const snap of snaps) {
    const tool = snap.tool;
    tool.host = snap.host ? { ...snap.host } : null;
    if (tool.type === 'ledge') {
      if (tool.host) tool.host.t = snap.t;
    } else {
      tool.t = snap.t;
    }
    tool.out = snap.out;
    if (snap.center) tool.center = [snap.center[0], snap.center[1]];
    tool.z = snap.z;
    tool.thickness = snap.thickness;
    tool.height = snap.height;
    tool.areaId = snap.areaId;
    materializeTool(doc, tool);
  }
}

/** 把开口按新的段号重新挂一遍（几何可能变了，attach* 会重算 center / z / 净宽）。 */
function reattachOpenings(doc, hostToolId, moved) {
  for (const item of moved) {
    const tool = item.snap.tool;
    const sideName = tool.host && tool.host.side;
    const out = tool.type === 'ledge'
      ? attachLedge(doc, tool.id, hostToolId, sideName, item.seg, item.t, item.snap.out)
      : attachDoor(doc, tool.id, hostToolId, sideName, item.seg, item.t);
    if (!out.ok) return fail(out.reason || '挂在这条通道上的门窗挂不回去了');
  }
  return { ok: true };
}

function areaOfTool(doc, tool) {
  return ((doc && doc.areas) || []).find((item) => item && item.id === tool.areaId) || null;
}

/**
 * 在通道第 segmentIndex 段的中点（或 t 处）插一个拐点。
 * 插进去是**共线**的（不改变几何），所以不走 normalizeCorridorPath —— 它会把共线中间点删掉，
 * 等于刚加就消失。长度 / 折线规则自己按同口径校验；门窗按新段号重挂。
 */
export function insertCorridorPoint(doc, id, segmentIndex, t = 0.5) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'corridor') return fail('只有通道能加拐点');
  const path = Array.isArray(tool.path) ? tool.path : [];
  const i = Number(segmentIndex);
  if (!Number.isInteger(i) || i < 0 || i >= path.length - 1) return fail('没有这一段');
  const k = clamp(Number(t), 0, 1);
  if (!(k > 0.02 && k < 0.98)) return fail('加点的位置要落在段中间');
  const a = path[i];
  const b = path[i + 1];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const minSeg = Math.max(0.4, corridorOuterHalf(tool) + 0.2);
  if (len * Math.min(k, 1 - k) < minSeg - 1e-6) {
    return fail(`这段太短：加点后每段要 ≥ ${r3(minSeg)} m（现在整段 ${r3(len)} m）`);
  }
  const point = [
    r3(a[0] + (b[0] - a[0]) * k),
    r3(a[1] + (b[1] - a[1]) * k),
    r3(a[2] + (b[2] - a[2]) * k),
  ];
  const before = path.map((p) => p.slice());
  const snaps = openingSnapshot(doc, id);
  const moved = [];
  for (const snap of snaps) {
    if (!snap.host) continue;
    const seg = Number(snap.host.seg || 0);
    if (seg > i) moved.push({ snap, seg: seg + 1, t: snap.t });
    else if (seg === i) {
      if (snap.t <= k) moved.push({ snap, seg: i, t: clamp(snap.t / k, 0, 1) });
      else moved.push({ snap, seg: i + 1, t: clamp((snap.t - k) / (1 - k), 0, 1) });
    }
  }
  path.splice(i + 1, 0, point);
  dropHiddenWallsOnSegmentChange(tool, path.length);
  const redo = reattachOpenings(doc, id, moved);
  if (!redo.ok) {
    tool.path = before;
    restoreOpenings(doc, snaps);
    materializeNeighborsAffected(doc);
    return fail(redo.reason);
  }
  materializeNeighborsAffected(doc);
  return { ok: true, index: i + 1, point };
}

/** 删掉通道的某个中间拐点：前后两段合成一段。端点不能删；删到只剩一段就让用户删整条。 */
export function removeCorridorPoint(doc, id, pointIndex) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'corridor') return fail('只有通道能删拐点');
  const path = Array.isArray(tool.path) ? tool.path : [];
  const i = Number(pointIndex);
  if (!Number.isInteger(i) || i < 0 || i >= path.length) return fail('没有这个点');
  if (i === 0 || i === path.length - 1) return fail('起点 / 终点不能删（要删整条就删通道）');
  if (path.length <= 2) return fail('通道至少两个点：删到只剩一条直线就删整条通道');
  const a = path[i - 1];
  const b = path[i + 1];
  const planar = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const deg = Math.abs(Math.atan2(b[2] - a[2], planar)) * 180 / Math.PI;
  if (deg > MAX_SLOPE_DEG + 1e-6) {
    return fail(`删掉这个点后那段坡度 ${deg.toFixed(1)}°，超过 ${MAX_SLOPE_DEG}° 上限`);
  }
  const len1 = Math.hypot(a[0] - path[i][0], a[1] - path[i][1], a[2] - path[i][2]);
  const len2 = Math.hypot(b[0] - path[i][0], b[1] - path[i][1], b[2] - path[i][2]);
  const total = len1 + len2 || 1;
  const before = path.map((p) => p.slice());
  const snaps = openingSnapshot(doc, id);
  const moved = [];
  for (const snap of snaps) {
    if (!snap.host) continue;
    const seg = Number(snap.host.seg || 0);
    if (seg > i) moved.push({ snap, seg: seg - 1, t: snap.t });
    else if (seg === i - 1) moved.push({ snap, seg: i - 1, t: clamp(snap.t * len1 / total, 0, 1) });
    else if (seg === i) moved.push({ snap, seg: i - 1, t: clamp((len1 + snap.t * len2) / total, 0, 1) });
  }
  const next = path.slice(0, i).concat(path.slice(i + 1));
  const out = setCorridorPath(doc, id, next, areaOfTool(doc, tool));
  if (!out.ok) return out;
  const redo = reattachOpenings(doc, id, moved);
  if (!redo.ok) {
    tool.path = before;
    restoreOpenings(doc, snaps);
    materializeNeighborsAffected(doc);
    return fail(redo.reason);
  }
  return { ok: true };
}

/**
 * 改通道路径第 index 段的坡度：input = { kind: 'angle' | 'rise', value }。
 * 起点 z（tool.z）与前面各段不动；本段起点固定，终点与后续各点整体平移，后续段坡度不变。
 * 失败时不写 tool.path（先算完再落盘）。
 */
export function setCorridorSegmentSlope(doc, id, index, input) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'corridor') return fail('不是通道');
  const out = applySegmentSlope(tool.path, index, input, MAX_SLOPE_DEG);
  if (!out.ok) return out;
  const area = (((doc || {}).areas || []).find((item) => item && item.id === tool.areaId)) || null;
  const normalized = normalizeCorridorPath(out.path, area, corridorOuterHalf(tool), tool.z);
  if (!normalized.ok) return normalized;
  tool.path = normalized.path;
  materializeCorridorAffected(doc);
  return { ok: true };
}

/** 自定义房间边数变了：隐藏 / 栏杆替换键都按边号存，直接清掉，免得到时候「藏 / 换的是另一条边」。 */
function dropHiddenWallsOnEdgeChange(tool, nextCount) {
  if (!tool) return;
  const before = Array.isArray(tool.polygon) ? tool.polygon.length : 0;
  if (before !== Number(nextCount)) {
    delete tool.hiddenWalls;
    delete tool.railingWalls;
  }
}

/** 通道段数变了：隐藏 / 栏杆替换键里的段号会指到另一段，同样直接清掉。 */
function dropHiddenWallsOnSegmentChange(tool, nextPoints) {
  if (!tool) return;
  const before = Array.isArray(tool.path) ? Math.max(0, tool.path.length - 1) : 0;
  if (before !== Math.max(0, Number(nextPoints) - 1)) {
    delete tool.hiddenWalls;
    delete tool.railingWalls;
  }
}

export function setPolyRoomPath(doc, id, rawPoints, area) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'polyroom') return fail('不是自定义房间');
  const normalized = normalizePolyRoomPath(rawPoints, area, tool.wallThickness);
  if (!normalized.ok) return normalized;
  dropHiddenWallsOnEdgeChange(tool, normalized.polygon.length);
  tool.polygon = normalized.polygon.map((p) => [p[0], p[1]]);
  // req1 §9.3.4：改轮廓会动到别的房间的墙（互切）
  materializeNeighborsAffected(doc);
  return { ok: true };
}

/** 自定义平台改轮廓（没有墙，不碰互切 / 隐藏墙）。 */
export function setPolyPlatformPath(doc, id, rawPoints, area) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'polyplatform') return fail('不是自定义平台');
  const normalized = normalizePolygonPath(rawPoints, area);
  if (!normalized.ok) return normalized;
  tool.polygon = normalized.polygon.map((p) => [p[0], p[1]]);
  materializeTool(doc, tool);
  return { ok: true };
}

/** 山体改底面轮廓（只改 polygon；height / z / 地貌不动；定稿后拒绝）。 */
export function setMountainPath(doc, id, rawPoints, area) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'mountain') return fail('不是山体');
  if (tool.finalized === true) return fail(MOUNTAIN_FINALIZED_REASON);
  // 山体保留共线中间点（3b-3b）：边中点加点插的是真中点，不再外推 2 cm。
  const normalized = normalizePolygonPath(rawPoints, area, '山体', { keepCollinear: true });
  if (!normalized.ok) return normalized;
  tool.polygon = normalized.polygon.map((p) => [p[0], p[1]]);
  materializeTool(doc, tool);
  return { ok: true };
}

/** 换一批（3b 重做）：新 seed = seeds 最后一个 + 1（确定性，不用随机数），seeds 只留最近 5 个；定稿时拒绝。 */
export function rerollMountain(doc, id) {
  const tool = findTool(doc, id);
  if (!tool || tool.type !== 'mountain') return fail('不是山体');
  if (tool.finalized === true) return fail(MOUNTAIN_FINALIZED_REASON);
  const seedsRaw = Array.isArray(tool.seeds)
    ? tool.seeds.map((value) => mountainSeedOf(value))
    : [mountainSeedOf(tool.seed)];
  const base = seedsRaw.length ? seedsRaw[seedsRaw.length - 1] : mountainSeedOf(tool.seed);
  const nextSeed = base + 1;
  const seeds = [...seedsRaw, nextSeed];
  while (seeds.length > MOUNTAIN_SEED_HISTORY) seeds.shift();
  tool.seed = nextSeed;
  tool.seeds = seeds;
  materializeTool(doc, tool);
  return { ok: true, tool };
}

export function duplicateTool(doc, id) {
  const tool = findTool(doc, id);
  if (!tool) return null;
  // 四类宿主复制时，里面的内容标记一起复制（副本整体也往 +x 让 1 m，与原宿主同偏移）。
  const followedMarkers = isRoomTiltTool(tool) ? markersInTool(doc, tool) : [];
  const copy = JSON.parse(JSON.stringify(tool));
  copy.id = '';
  // 门窗 / 窄檐：副本先落成自由摆放（host 不跟着复制），往 +x 让 1 m。
  if (isOpener(copy) || copy.type === 'ledge') {
    copy.host = null;
    if (Array.isArray(copy.center)) copy.center = [r3(copy.center[0] + 1), copy.center[1]];
    insertTool(doc, copy);
    // 可交互门：副本另记一处落点（不共用原件的落点）。
    if (copy.type === MECH_DOOR_TYPE) cloneMechDoorPlacement(doc, tool, copy);
    const refs = materializeTool(doc, copy);
    return { tool: copy, refs };
  }
  if (PLAN_BOX_TYPES.includes(copy.type)) {
    const box = planBoxOf(copy);
    if (box && (Math.abs(box.yaw) > 1e-9 || (isRoomTiltTool(copy) && roomTilted(copy)))) {
      copy.center = [r3(box.cx + 1), r3(box.cy)];
      syncPlanFields(copy);
    } else {
      copy.footprint = [r3(copy.footprint[0] + 1), r3(copy.footprint[1] + 1), copy.footprint[2], copy.footprint[3]];
      syncPlanFields(copy);
    }
  } else if (copy.type === 'stair') {
    copy.path = copy.path.map((p) => [r3(p[0] + 1), p[1]]);
  } else if (copy.type === 'corridor' || copy.type === 'bridge' || copy.type === 'brokenbridge') {
    copy.path = copy.path.map((p) => [r3(p[0] + 1), p[1], p[2]]);
    // 副本不继承原件的联通关系：位置已经变了，主控下一帧按副本自己的落点重新判断。
    clearEndLinkAnchors(copy);
  } else if (copy.type === 'polyroom' || copy.type === 'polyplatform' || copy.type === 'mountain') {
    copy.polygon = copy.polygon.map((p) => [r3(p[0] + 1), p[1]]);
  } else if (copy.type === 'wall' || copy.type === 'railing') {
    copy.line = [r3(copy.line[0] + 1), copy.line[1], r3(copy.line[2] + 1), copy.line[3]];
  } else if (copy.type === 'cylinder' || copy.type === 'cone') {
    copy.center = [r3(copy.center[0] + 1), copy.center[1]];
  } else if (copy.type === 'cut') {
    copy.center = [r3(copy.center[0] + 1), r3(copy.center[1]), r3(copy.center[2])];
  }
  if (isRoomTiltTool(copy)) shiftLocalAdjustmentRects(copy, 1, 0);
  insertTool(doc, copy);
  let copiedCut = copy.type === 'cut';
  // D1：宿主复制时把挂在它上面的四类一起带走（门 / 门廊 / 窗户 / 窄檐）
  const hosted = hostedTools(doc, id).map((item) => ({
    item, t: item.t, side: item.host.side, seg: item.host.seg,
  }));
  materializeTool(doc, copy);
  for (const entry of hosted) {
    const hostedCopy = JSON.parse(JSON.stringify(entry.item));
    hostedCopy.id = '';
    hostedCopy.host = { tool: copy.id, side: entry.side, seg: entry.seg };
    hostedCopy.t = entry.t;
    insertTool(doc, hostedCopy);
    // 可交互门：宿主的副本带着它的门一起复制，门再另记一处落点。
    if (hostedCopy.type === MECH_DOOR_TYPE) cloneMechDoorPlacement(doc, entry.item, hostedCopy);
    materializeTool(doc, copy);
    materializeTool(doc, hostedCopy);
  }
  // 2026-12-12：挂在宿主上的装饰也一起复制（同样往 +x 让 1 m，跟宿主同偏移）。
  if (cutHostTracks(copy.type)) {
    const copiedHosts = new Map([[id, copy.id]]);
    const queue = [id];
    while (queue.length) {
      const srcHostId = queue.shift();
      for (const item of mountedDecor(doc, srcHostId)) {
        if (copiedHosts.has(item.id)) continue;
        const decorCopy = JSON.parse(JSON.stringify(item));
        decorCopy.id = '';
        decorCopy.host = { tool: copiedHosts.get(srcHostId) };
        if (decorCopy.type === 'cut') copiedCut = true;
        const point = decorProbePoint(decorCopy);
        if (point) setDecorPlanPoint(decorCopy, point.x + 1, point.y);
        insertTool(doc, decorCopy);
        copiedHosts.set(item.id, decorCopy.id);
        queue.push(item.id);
        materializeTool(doc, decorCopy);
      }
    }
  }
  if (NEIGHBOR_TYPES.includes(copy.type) || copiedCut) materializeNeighborsAffected(doc);
  if (followedMarkers.length) {
    if (!doc.birdseye) doc.birdseye = { shapes: [], markers: [] };
    if (!Array.isArray(doc.birdseye.markers)) doc.birdseye.markers = [];
    for (const marker of followedMarkers) {
      const markerCopy = JSON.parse(JSON.stringify(marker));
      markerCopy.id = nextMarkerId(doc);
      if (Array.isArray(markerCopy.pos) && markerCopy.pos.length >= 3) {
        markerCopy.pos = [r3(Number(markerCopy.pos[0]) + 1), r3(Number(markerCopy.pos[1])), r3(Number(markerCopy.pos[2]))];
      }
      doc.birdseye.markers.push(markerCopy);
    }
  }
  const refs = materializeTool(doc, copy);
  return { tool: copy, refs };
}

// ---- 镜像 / 阵列（PLAN §10.3.6）：只对工具做参数镜像，裸构件不在这里处理（Q4-A）----

/** 这个工具能不能当镜像 / 阵列的「源」：门窗 / 窄檐跟着宿主走，不单独镜像。 */
export function isMirrorSource(tool) {
  return Boolean(tool) && !isOpener(tool) && tool.type !== 'ledge';
}

/** 一组工具的并集包围盒（拿不到就 null）。 */
function toolsUnion(doc, tools) {
  const boxes = [];
  for (const tool of tools || []) {
    const union = toolUnion(doc, tool.id);
    if (union) boxes.push(union);
  }
  return boxes.length ? unionAabb(boxes) : null;
}

/** 按轴把点翻到中线的另一侧。 */
function flipPoint(point, axis, center) {
  return axis === 'y'
    ? [r3(point[0]), r3(2 * center[1] - point[1])]
    : [r3(2 * center[0] - point[0]), r3(point[1])];
}

/** 把源工具的几何参数**原样**拷到副本上（duplicateTool 会带 +1 m 的错位，镜像 / 阵列要的是精确位置）。 */
function copyToolGeometry(src, dst) {
  if (PLAN_BOX_TYPES.includes(src.type)) {
    dst.footprint = src.footprint.slice();
    if (Array.isArray(src.center)) dst.center = src.center.slice();
    dst.width = src.width;
    dst.depth = src.depth;
    dst.yaw = src.yaw;
  } else if (src.type === 'wall' || src.type === 'railing') dst.line = src.line.slice();
  else if (src.type === 'stair') dst.path = src.path.map((p) => p.slice());
  else if (src.type === 'corridor' || src.type === 'bridge' || src.type === 'brokenbridge') {
    dst.path = src.path.map((p) => p.slice());
  } else if (src.type === 'polyroom' || src.type === 'polyplatform' || src.type === 'mountain') dst.polygon = src.polygon.map((p) => p.slice());
  else if (src.type === 'cylinder' || src.type === 'cone') dst.center = src.center.slice();
  else if (src.type === 'cut') {
    dst.center = src.center.slice();
    dst.width = src.width;
    dst.height = src.height;
    dst.yaw = src.yaw;
  }
  if (src.type !== 'cut') dst.z = src.z;
}

/** 把工具自己的几何参数镜像到中线另一侧（房间 / 墙 / 折线 / 多边形 / 圆柱圆锥立方）。 */
function mirrorToolGeometry(tool, axis, center) {
  // 2026-12-26 局部调整：镜像房间时调整框 / 合页边 / 同轴偏移一起镜像，不然重新物化会偏到另一边。
  if (isRoomTiltTool(tool) && Array.isArray(tool.localAdjustments)) {
    for (const adj of tool.localAdjustments) {
      if (!adj || !Array.isArray(adj.rect) || adj.rect.length !== 4) continue;
      if (axis === 'y') {
        const a = 2 * center[1] - adj.rect[3];
        const b = 2 * center[1] - adj.rect[2];
        adj.rect[2] = r3(Math.min(a, b));
        adj.rect[3] = r3(Math.max(a, b));
        if (Array.isArray(adj.offset)) adj.offset[1] = r3(-Number(adj.offset[1] || 0));
        if (adj.edge === 's') adj.edge = 'n';
        else if (adj.edge === 'n') adj.edge = 's';
      } else {
        const a = 2 * center[0] - adj.rect[1];
        const b = 2 * center[0] - adj.rect[0];
        adj.rect[0] = r3(Math.min(a, b));
        adj.rect[1] = r3(Math.max(a, b));
        if (Array.isArray(adj.offset)) adj.offset[0] = r3(-Number(adj.offset[0] || 0));
        if (adj.edge === 'w') adj.edge = 'e';
        else if (adj.edge === 'e') adj.edge = 'w';
      }
    }
  }
  if (tool.type === 'stair' && Array.isArray(tool.path)) {
    tool.path = tool.path.map((p) => flipPoint([Number(p[0]), Number(p[1])], axis, center));
    // 镜像翻转手性：圆弧的「左弯 / 右弯」、多段 180° 折返的并排侧跟着反过来，才是真正镜像的形状。
    tool.curveSide = tool.curveSide === 'right' ? 'left' : 'right';
    return true;
  }
  if (PLAN_BOX_TYPES.includes(tool.type)) {
    const box = planBoxOf(tool);
    if (box && Math.abs(box.yaw) > 1e-9) {
      // 转过角度的矩形：中心镜像、朝向取反（左右翻 → -yaw，上下翻 → 180 − yaw）。
      const cx = axis === 'y' ? box.cx : 2 * center[0] - box.cx;
      const cy = axis === 'y' ? 2 * center[1] - box.cy : box.cy;
      const yaw = axis === 'y' ? normDeg(-box.yaw) : normDeg(180 - box.yaw);
      syncPlanFields(tool, { cx, cy, w: box.w, d: box.d, yaw });
      return true;
    }
    const [x0, x1, y0, y1] = tool.footprint;
    if (axis === 'y') {
      const a = 2 * center[1] - y1;
      const b = 2 * center[1] - y0;
      tool.footprint = [x0, x1, r3(Math.min(a, b)), r3(Math.max(a, b))];
    } else {
      const a = 2 * center[0] - x1;
      const b = 2 * center[0] - x0;
      tool.footprint = [r3(Math.min(a, b)), r3(Math.max(a, b)), y0, y1];
    }
    syncPlanFields(tool);
    return true;
  }
  if (tool.type === 'wall' || tool.type === 'railing') {
    const [x0, y0, x1, y1] = tool.line;
    const a = flipPoint([x0, y0], axis, center);
    const b = flipPoint([x1, y1], axis, center);
    tool.line = [a[0], a[1], b[0], b[1]];
    return true;
  }
  if (tool.type === 'corridor' || tool.type === 'bridge' || tool.type === 'brokenbridge') {
    const baseZ = Number(tool.z) || 0;
    tool.path = tool.path.map((p) => {
      const flipped = flipPoint(p, axis, center);
      const z = Number.isFinite(Number(p[2])) ? Number(p[2]) : baseZ;
      return [flipped[0], flipped[1], r3(z)];
    });
    dropSpanAnchors(tool);
    return true;
  }
  if (tool.type === 'polyroom' || tool.type === 'polyplatform' || tool.type === 'mountain') {
    tool.polygon = tool.polygon.map((p) => flipPoint(p, axis, center));
    return true;
  }
  if (tool.type === 'cylinder' || tool.type === 'cone') {
    tool.center = flipPoint(tool.center, axis, center);
    return true;
  }
  if (tool.type === 'cut') {
    const point = flipPoint([tool.center[0], tool.center[1]], axis, center);
    tool.center = [point[0], point[1], r3(tool.center[2])];
    tool.yaw = axis === 'y' ? normDeg(-(Number(tool.yaw) || 0)) : normDeg(180 - (Number(tool.yaw) || 0));
    return true;
  }
  return false;
}

/** 把副本上的门窗 / 窄檐按「原件的落点镜像后」重新挂一遍（宿主已经镜像好了）。 */
function replaceHostedAtMirrored(doc, original, copy, axis, center) {
  const originals = hostedTools(doc, original.id).map((item) => ({
    point: Array.isArray(item.center) ? [item.center[0], item.center[1]] : null,
  }));
  const copies = hostedTools(doc, copy.id);
  copies.forEach((item, index) => {
    const src = originals[index];
    if (!src || !src.point) return;
    const point = flipPoint(src.point, axis, center);
    if (item.type === 'ledge') moveLedgeTo(doc, item.id, point);
    else moveDoorTo(doc, item.id, point);
  });
}

/**
 * 镜像：把选中的工具复制一份到中线另一侧（绕选中集合包围盒中心）。
 * 镜像的是**工具参数**：房间的门换到对侧、折线翻面、坡度 / 墙高不变；
 * 门窗 / 窄檐跟着宿主一起镜像并重新挂回墙上（挂不回就留在自由位置）。
 */
/**
 * 镜像（就地翻面，PLAN §10.3.6）：把选中的工具（和挂在它们上面的门窗 / 窄檐）
 * 绕选中集合包围盒中心翻到另一侧，**不复制、不新增构件**。
 * 房间的包围盒通常自己对称，翻完外形不变；变化体现在门窗 / 窄檐的落点（「门换到另一侧」）。
 */
export function mirrorToolsInPlace(doc, ids, axis = 'x') {
  const list = (ids || []).map((id) => findTool(doc, id)).filter(Boolean);
  if (!list.length) return fail('先选要镜像的工具');
  const sources = list.filter(isMirrorSource);
  const openings = list.filter((tool) => !isMirrorSource(tool));
  if (!sources.length) return fail('门窗 / 窄檐跟着宿主一起镜像：请选宿主工具（房间 / 通道 / 墙…）');
  if (openings.length) return fail('门窗 / 窄檐跟着宿主一起镜像：请选宿主工具');
  const box = toolsUnion(doc, sources);
  if (!box) return fail('量不到选中工具的包围盒');
  // 定稿冻结生成结果：就地镜像会改底面轮廓，等同改参数 → 拒绝；复制式镜像（mirrorToolCopies）不受限。
  if (sources.some((tool) => tool.type === 'mountain' && tool.finalized === true)) {
    return fail(MOUNTAIN_FINALIZED_REASON);
  }
  const center = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2];
  let touched = 0;
  let touchedCut = false;
  for (const tool of sources) {
    if (!mirrorToolGeometry(tool, axis, center)) continue;
    touched += 1;
    if (tool.type === 'cut') touchedCut = true;
    materializeTool(doc, tool);
    // 挂在上面的门窗 / 窄檐：落点镜像后重新挂回（挂不回就留在自由位置）
    for (const item of hostedTools(doc, tool.id)) {
      const point = Array.isArray(item.center) ? flipPoint(item.center, axis, center) : null;
      if (!point) continue;
      if (item.type === 'ledge') moveLedgeTo(doc, item.id, point);
      else moveDoorTo(doc, item.id, point);
    }
    // 挂在上面的装饰：跟着宿主一起翻（尺寸不变，只翻位置）
    if (cutHostTracks(tool.type)) {
      const mirrorMounted = (hostId) => {
        for (const item of mountedDecor(doc, hostId)) {
          if (item.type === 'stair' && Array.isArray(item.path)) {
            item.path = item.path.map((p) => flipPoint([Number(p[0]), Number(p[1])], axis, center));
            item.curveSide = item.curveSide === 'right' ? 'left' : 'right';
            materializeTool(doc, item);
            mirrorMounted(item.id);
            continue;
          }
          const point = decorProbePoint(item);
          if (!point) continue;
          const flipped = flipPoint([point.x, point.y], axis, center);
          setDecorPlanPoint(item, flipped[0], flipped[1]);
          if (item.type === 'cut') {
            item.yaw = axis === 'y' ? normDeg(-(Number(item.yaw) || 0)) : normDeg(180 - (Number(item.yaw) || 0));
            touchedCut = true;
          }
          materializeTool(doc, item);
          mirrorMounted(item.id);
        }
      };
      mirrorMounted(tool.id);
    }
    materializeTool(doc, tool);
    if (NEIGHBOR_TYPES.includes(tool.type)) materializeNeighborsAffected(doc);
  }
  if (!touched) return fail('这些工具暂时镜像不了');
  if (touchedCut) materializeNeighborsAffected(doc);
  return { ok: true, count: touched };
}

/**
 * 镜像复制（用来做「对称半区」）：把选中的东西复制一份到**选区外沿**的另一侧（贴边翻过去）。
 * 不绕中心翻：绕中心翻副本会正好压在自己身上（单件更是完全重叠），所以这里用包围盒外沿当镜面。
 */
export function mirrorToolCopies(doc, ids, axis = 'x') {
  const list = (ids || []).map((id) => findTool(doc, id)).filter(Boolean);
  if (!list.length) return fail('先选要镜像的工具');
  const sources = list.filter(isMirrorSource);
  if (!sources.length) return fail('门窗 / 窄檐跟着宿主一起镜像：请选宿主工具（房间 / 通道 / 墙…）');
  if (sources.length !== list.length) return fail('门窗 / 窄檐跟着宿主一起镜像：请选宿主工具');
  const box = toolsUnion(doc, sources);
  if (!box) return fail('量不到选中工具的包围盒');
  // 镜面 = 选区外沿（x 用 xmax、y 用 ymax）：副本贴边翻到外侧，不会和原件叠在一起。
  const line = axis === 'y' ? box[3] : box[1];
  if (!Number.isFinite(line)) return fail('量不到镜面位置');
  const center = axis === 'y' ? [0, line] : [line, 0];
  const made = [];
  const touchedCut = sources.some((tool) => tool.type === 'cut'
    || mountedDecorTree(doc, tool.id).some((item) => item.type === 'cut'));
  for (const tool of sources) {
    const dup = duplicateTool(doc, tool.id);
    if (!dup) continue;
    const copy = dup.tool;
    copyToolGeometry(tool, copy);
    if (!mirrorToolGeometry(copy, axis, center)) {
      removeTool(doc, copy.id);
      continue;
    }
    materializeTool(doc, copy);
    replaceHostedAtMirrored(doc, tool, copy, axis, center);
    // 装饰副本：位置按原件的落点镜像（duplicateTool 多给的 1 m 要在这里拉回来）
    if (cutHostTracks(copy.type)) {
      const mirrorCopies = (sourceHostId, copyHostId) => {
        const srcList = mountedDecor(doc, sourceHostId);
        const copyList = mountedDecor(doc, copyHostId);
        copyList.forEach((item, index) => {
          const source = srcList[index];
          if (!source) return;
          if (item.type === 'stair' && Array.isArray(source.path)) {
            item.path = source.path.map((p) => flipPoint([Number(p[0]), Number(p[1])], axis, center));
            item.curveSide = source.curveSide === 'right' ? 'left' : 'right';
            materializeTool(doc, item);
            mirrorCopies(source.id, item.id);
            return;
          }
          const point = decorProbePoint(source);
          if (!point) return;
          const flipped = flipPoint([point.x, point.y], axis, center);
          setDecorPlanPoint(item, flipped[0], flipped[1]);
          if (item.type === 'cut') {
            item.yaw = axis === 'y' ? normDeg(-(Number(item.yaw) || 0)) : normDeg(180 - (Number(item.yaw) || 0));
          }
          materializeTool(doc, item);
          mirrorCopies(source.id, item.id);
        });
      };
      mirrorCopies(tool.id, copy.id);
    }
    materializeTool(doc, copy);
    if (NEIGHBOR_TYPES.includes(copy.type)) materializeNeighborsAffected(doc);
    made.push(copy.id);
  }
  if (!made.length) return fail('这些工具暂时镜像不了');
  if (touchedCut) materializeNeighborsAffected(doc);
  return { ok: true, ids: made };
}

function resetMountedCopyPoints(doc, sourceId, copyId) {
  const srcList = mountedDecor(doc, sourceId);
  const copyList = mountedDecor(doc, copyId);
  copyList.forEach((item, index) => {
    const source = srcList[index];
    if (!source) return;
    const point = decorProbePoint(source);
    if (point) setDecorPlanPoint(item, point.x, point.y);
    resetMountedCopyPoints(doc, source.id, item.id);
  });
}

/**
 * 阵列：把选中的工具按线性方向复制 count − 1 份（间距 dx / dy 米）。
 * 副本编号自动接（工具 id / 构件 id / 门窗归属都重新挂），每份都能再单独改参数。
 */
export function arrayTools(doc, ids, { count = 2, dx = 0, dy = 0 } = {}) {
  const list = (ids || []).map((id) => findTool(doc, id)).filter(Boolean);
  if (!list.length) return fail('先选要阵列的工具');
  const sources = list.filter(isMirrorSource);
  if (!sources.length) return fail('门窗 / 窄檐跟着宿主一起阵列：请选宿主工具（房间 / 通道 / 墙…）');
  if (sources.length !== list.length) return fail('门窗 / 窄檐跟着宿主一起阵列：请选宿主工具');
  const n = Math.max(1, Math.min(64, Math.floor(Number(count) || 1)));
  if (n < 2) return fail('数量至少 2');
  const stepX = Number(dx) || 0;
  const stepY = Number(dy) || 0;
  if (!stepX && !stepY) return fail('间距不能全为 0');
  const originals = new Map();
  for (const tool of sources) {
    originals.set(tool.id, hostedTools(doc, tool.id).map((item) => (
      Array.isArray(item.center) ? [item.center[0], item.center[1]] : null
    )));
  }
  const made = [];
  for (let i = 1; i < n; i += 1) {
    for (const tool of sources) {
      const dup = duplicateTool(doc, tool.id);
      if (!dup) continue;
      copyToolGeometry(tool, dup.tool);
      // 阵列副本上的装饰先拉回原件位置，再跟宿主一起平移（duplicateTool 的 +1 m 不算数）
      if (cutHostTracks(dup.tool.type)) {
        resetMountedCopyPoints(doc, tool.id, dup.tool.id);
      }
      const delta = [r3(stepX * i), r3(stepY * i), 0];
      moveTool(doc, dup.tool.id, delta);
      const points = originals.get(tool.id) || [];
      const copies = hostedTools(doc, dup.tool.id);
      copies.forEach((item, index) => {
        const src = points[index];
        if (!src) return;
        const point = [r3(src[0] + delta[0]), r3(src[1] + delta[1])];
        if (item.type === 'ledge') moveLedgeTo(doc, item.id, point);
        else moveDoorTo(doc, item.id, point);
      });
      materializeTool(doc, dup.tool);
      made.push(dup.tool.id);
    }
  }
  if (!made.length) return fail('没有生成任何副本');
  return { ok: true, ids: made };
}

export function toolPathLength(tool) {  if (!tool) return 0;
  if (tool.type === 'corridor' || tool.type === 'bridge' || tool.type === 'brokenbridge') {
    return polylineLength(tool.path || []);
  }
  return 0;
}

export function toolSummary(tool) {
  if (!tool) return '';
  const box = planBoxOf(tool);
  if ((tool.type === 'room' || tool.type === 'platform') && box) {
    if (localAdjustmentsOf(tool).length && Math.abs(box.yaw) < 1e-9 && !roomTilted(tool)) {
      const parts = localAdjustedFloorParts(tool);
      const bb = parts.length ? unionAabb(parts.map((item) => item.aabb)) : null;
      if (bb) return `${Math.round((bb[1] - bb[0]) * 100) / 100} × ${Math.round((bb[3] - bb[2]) * 100) / 100} m（含局部调整）`;
    }
    return `${r3(box.w)} × ${r3(box.d)} m${Math.abs(box.yaw) > 1e-9 ? ` · 朝向 ${r3(box.yaw)}°` : ''}`;
  }
  if (tool.type === 'corridor') return `${r3(tool.width)} m 宽 · ${r3(toolPathLength(tool))} m 长`;
  if (tool.type === 'polyroom' || tool.type === 'polyplatform') {
    const area = Math.abs(polygonSignedArea(tool.polygon || []));
    if (localAdjustmentsOf(tool).length) {
      const parts = localAdjustedFloorParts(tool);
      const bb = parts.length ? unionAabb(parts.map((item) => item.aabb)) : null;
      if (bb) return `${(tool.polygon || []).length} 条边 · 面积 ${area.toFixed(1)} m² · 外框 ${Math.round((bb[1] - bb[0]) * 100) / 100} × ${Math.round((bb[3] - bb[2]) * 100) / 100} m`;
    }
    return `${(tool.polygon || []).length} 条边 · 面积 ${area.toFixed(1)} m²`;
  }
  if (tool.type === 'mountain') {
    const area = Math.abs(polygonSignedArea(tool.polygon || []));
    const h = Number.isFinite(Number(tool.height)) && Number(tool.height) > 0
      ? Number(tool.height) : DEFAULT_MOUNTAIN_HEIGHT;
    const landform = MOUNTAIN_LANDFORMS.includes(tool.landform) ? tool.landform : 'peak';
    const label = MOUNTAIN_LANDFORM_LABEL[landform] || landform;
    const gap = landform === 'canyon' ? mountainCanyonGapOf(tool.canyonGap) : null;
    const rocks = mountainRocksOf(tool.rocks, landform);
    const seed = mountainSeedOf(tool.seed);
    return `${(tool.polygon || []).length} 条边 · 面积 ${area.toFixed(1)} m² · 高 ${r3(h)} m`
      + ` · ${label}${gap != null ? `（谷宽 ${gap}）` : ''} · 岩石 ${rocks.count}/${rocks.size}`
      + ` · 种子 ${seed}${tool.finalized === true ? ' · 已定稿' : ''}`;
  }
  if (tool.type === 'wall' || tool.type === 'railing') {
    const len = Math.hypot(tool.line[2] - tool.line[0], tool.line[3] - tool.line[1]);
    const yaw = (Math.atan2(tool.line[3] - tool.line[1], tool.line[2] - tool.line[0]) * 180) / Math.PI;
    return `${r3(len)} m 长${Math.abs(yaw) > 1e-9 ? ` · 朝向 ${r3(yaw)}°` : ''}`;
  }
  if (tool.type === 'door') return `${r3(tool.width)} × ${r3(tool.height)} m`;
  if (tool.type === MECH_DOOR_TYPE) {
    return `${r3(tool.width)} × ${r3(tool.height)} m${tool.sizeOverride ? ' · 已单独调整' : ' · 跟关卡 3C'}`;
  }
  if (tool.type === 'cylinder') return `r ${r3(tool.radius)} m · 高 ${r3(tool.height)} m${decorTiltSummary(tool)}`;
  if (tool.type === 'ledge') return `${r3(tool.width)} × ${r3(tool.depth)} m · 距地 ${r3(tool.height)} m`;
  if (tool.type === 'bridge' || tool.type === 'brokenbridge') {
    const arch = Math.max(0, Number(tool.archHeight) || 0);
    return `${r3(tool.width)} m 宽 · ${r3(toolPathLength(tool))} m 长`
      + `${arch > 1e-6 ? ` · 拱高 ${r3(arch)} m` : ''}${tool.type === 'brokenbridge' ? '（断桥）' : ''}`;
  }
  if (tool.type === 'porch') return `${r3(tool.width)} × ${r3(tool.height)} m · 顶板挑出 ${r3(tool.canopyDepth)} m`;
  if (tool.type === 'window') return `${r3(tool.width)} × ${r3(tool.height)} m · 窗台 ${r3(tool.sill)} m`;
  if (tool.type === 'cone') return `r ${r3(tool.radius)} m · 高 ${r3(tool.height)} m${decorTiltSummary(tool)}`;
  if (tool.type === 'cube' && box) {
    return `${r3(box.w)} × ${r3(box.d)} m · 高 ${r3(tool.height)} m${Math.abs(box.yaw) > 1e-9 ? ` · 朝向 ${r3(box.yaw)}°` : ''}${decorTiltSummary(tool)}`;
  }
  if (tool.type === 'stair') {
    const m = stairMetrics(tool);
    if (!m) return '路径无效';
    const modeText = m.mode === 'arc'
      ? `圆弧 ${r3(m.curveAngle)}°·${m.curveSide === 'right' ? '右弯' : '左弯'}`
      : ((m.landings || []).length ? `多段直线 ${m.flights.length} 段 · ${m.landings.length} 个平台` : '直线');
    return `${m.steps} 级 · 总升高 ${r3(m.rise)} m · 梯宽 ${r3(m.width)} m · ${modeText}`;
  }
  if (tool.type === 'deck' && box) {
    return `${r3(box.w)} × ${r3(box.d)} m · 顶高 ${r3(tool.height)} m · 板厚 ${r3(tool.thickness)} m`
      + ` · ${tool.base === 'fill' ? '填充支承' : '立柱支承'}${Math.abs(box.yaw) > 1e-9 ? ` · 朝向 ${r3(box.yaw)}°` : ''}`;
  }
  if (tool.type === 'cut') {
    return `${r3(tool.width)} × ${r3(tool.height)} m${Math.abs(Number(tool.yaw) || 0) > 1e-9 ? ` · 朝向 ${r3(tool.yaw)}°` : ''}`;
  }
  return '';
}

/** 装饰的倾斜 / 翻滚摘要（没转就不写，保持老摘要素数不变）。 */
function decorTiltSummary(tool) {
  if (!isDecor3dTool(tool)) return '';
  const angles = decorAngles(tool);
  const parts = [];
  if (Math.abs(angles.pitch) > 1e-9) parts.push(`倾斜 ${r3(angles.pitch)}°`);
  if (Math.abs(angles.roll) > 1e-9) parts.push(`翻滚 ${r3(angles.roll)}°`);
  return parts.length ? ` · ${parts.join(' · ')}` : '';
}

// ---------------------------------------------------------------------------
// 水域（TASK-062 地形批 1b）：顶层 waterBodies[] 的纯函数 + 绘制几何。
// 口径：字段 id / kind / path / polygon / level / width / note 与批 0 一字不改；
// 没有 source 字段、永不自动生成；水域不登记进 TOOL_TYPES / TOOLS / SHAPE_KINDS。
// ---------------------------------------------------------------------------

function waterFinite(value) {
  return value !== null && value !== '' && Number.isFinite(Number(value));
}

function normalWaterPath(raw, fallbackZ = 0) {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const out = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const x = Number(p[0]);
    const y = Number(p[1]);
    const z = p.length >= 3 && waterFinite(p[2]) ? Number(p[2]) : Number(fallbackZ);
    if (![x, y, z].every(Number.isFinite)) return null;
    out.push([r3(x), r3(y), r3(z)]);
  }
  return out;
}

function normalWaterPolygon(raw) {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const out = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (![x, y].every(Number.isFinite)) return null;
    out.push([r3(x), r3(y)]);
  }
  return out;
}

/** 顶层集合：不存在或不是数组时一律当空（不改 doc）。 */
export function waterBodiesOf(doc) {
  return doc && Array.isArray(doc.waterBodies) ? doc.waterBodies : [];
}

export function findWaterBody(doc, id) {
  if (!id) return null;
  return waterBodiesOf(doc).find((item) => item && item.id === id) || null;
}

/** 'W' + 最小空号（从 1 起，跳过已用的 W<数字>）。 */
export function nextWaterBodyId(doc) {
  const used = new Set();
  for (const item of waterBodiesOf(doc)) {
    const hit = /^W(\d+)$/.exec(String((item && item.id) || ''));
    if (hit) used.add(Number(hit[1]));
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return `W${n}`;
}

export function createWaterBody(doc, kind, points, opts = {}) {
  if (!doc || typeof doc !== 'object') return fail('没有关卡数据');
  if (doc.waterBodies != null && !Array.isArray(doc.waterBodies)) return fail('waterBodies 不是数组，先修数据');
  if (!WATER_KINDS.includes(kind)) return fail('水域类型只能是 河 / 渠 / 池 / 海');
  const id = typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : nextWaterBodyId(doc);
  if (findWaterBody(doc, id)) return fail('水域 ' + id + ' 已存在');
  const z0 = waterFinite(opts.level) ? Number(opts.level) : (waterFinite(opts.z) ? Number(opts.z) : 0);
  if (kind === 'river' || kind === 'canal') {
    const path = normalWaterPath(points, z0);
    if (!path) return fail('河 / 渠至少 2 个点（每点 x,y,z，带水位 z）');
    const width = waterFinite(opts.width) && Number(opts.width) > 0 ? Number(opts.width) : DEFAULT_WATER_WIDTH;
    const body = { id, kind, path, width: r3(width), note: '' };
    if (!Array.isArray(doc.waterBodies)) doc.waterBodies = [];
    doc.waterBodies.push(body);
    return { ok: true, id, body };
  }
  const polygon = normalWaterPolygon(points);
  if (!polygon) return fail('池 / 海至少 3 个点');
  const body = { id, kind, polygon, level: r3(z0), note: '' };
  if (!Array.isArray(doc.waterBodies)) doc.waterBodies = [];
  doc.waterBodies.push(body);
  return { ok: true, id, body };
}

/** 改字段：width（河 / 渠）、level（池 / 海）、note；kind 建成后不可改。 */
export function setWaterBodyField(doc, id, key, raw) {
  const body = findWaterBody(doc, id);
  if (!body) return fail('找不到这个水域');
  if (key === 'kind') return fail('水域类型建成后不可改（要改就删了重画）');
  if (key === 'width') {
    if (body.kind !== 'river' && body.kind !== 'canal') return fail('只有河 / 渠有宽度');
    if (!waterFinite(raw) || Number(raw) <= 0) return fail('宽度要大于 0 米');
    body.width = r3(raw);
    return { ok: true, value: body.width };
  }
  if (key === 'level') {
    if (body.kind !== 'pool' && body.kind !== 'sea') return fail('只有池 / 海有水位 level');
    if (!waterFinite(raw)) return fail('水位要是一个数（米）');
    body.level = r3(raw);
    return { ok: true, value: body.level };
  }
  if (key === 'note') {
    const blank = raw == null || raw === '';
    if (blank) { delete body.note; return { ok: true, value: undefined, removed: true }; }
    body.note = String(raw);
    return { ok: true, value: body.note };
  }
  return fail(`不认识的字段：${String(key)}`);
}

/** 路径点编辑（2D 手柄）：河 / 渠改 path，池 / 海改 polygon；只改几何点，不动其他字段。 */
export function setWaterBodyPath(doc, id, points) {
  const body = findWaterBody(doc, id);
  if (!body) return fail('找不到这个水域');
  if (body.kind === 'river' || body.kind === 'canal') {
    const old = Array.isArray(body.path) ? body.path : [];
    const merged = Array.isArray(points)
      ? points.map((p, index) => [
        Array.isArray(p) ? p[0] : NaN,
        Array.isArray(p) ? p[1] : NaN,
        Array.isArray(p) && p.length >= 3 && waterFinite(p[2])
          ? p[2]
          : (old[index] && waterFinite(old[index][2]) ? old[index][2] : 0),
      ])
      : points;
    const path = normalWaterPath(merged, 0);
    if (!path) return fail('河 / 渠至少 2 个点');
    body.path = path;
    return { ok: true, path };
  }
  const polygon = normalWaterPolygon(points);
  if (!polygon) return fail('池 / 海至少 3 个点');
  body.polygon = polygon;
  return { ok: true, polygon };
}

/** 水域包围盒（设计坐标）：河 / 渠按 path，池 / 海按 polygon；坏数据返回 null。 */
export function waterBodyAabb(body) {
  if (!body || typeof body !== 'object') return null;
  if (body.kind === 'river' || body.kind === 'canal') {
    const path = normalWaterPath(body.path, 0);
    if (!path) return null;
    const xs = path.map((p) => p[0]);
    const ys = path.map((p) => p[1]);
    const zs = path.map((p) => p[2]);
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)];
  }
  const polygon = normalWaterPolygon(body.polygon);
  if (!polygon) return null;
  const level = waterFinite(body.level) ? Number(body.level) : 0;
  const xs = polygon.map((p) => p[0]);
  const ys = polygon.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), level, level];
}

/** 河 / 渠的带状多边形（2D 画带状水面用，不是细线）：按 width 向两侧外扩并做斜接。 */
export function waterBandOutline(path, width) {
  const pts = normalWaterPath(path, 0);
  const half = Number(width) / 2;
  if (!pts || !waterFinite(width) || !(half > 0)) return null;
  const dedup = [];
  for (const p of pts) {
    const q = dedup[dedup.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9) dedup.push(p);
  }
  if (dedup.length < 2) return null;
  const n = dedup.length;
  const normals = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = dedup[i + 1][0] - dedup[i][0];
    const dy = dedup[i + 1][1] - dedup[i][1];
    const len = Math.hypot(dx, dy) || 1;
    normals.push([-dy / len, dx / len]);
  }
  const left = [];
  const right = [];
  for (let i = 0; i < n; i += 1) {
    const nPrev = i === 0 ? normals[0] : normals[i - 1];
    const nNext = i === n - 1 ? normals[n - 2] : normals[i];
    let mx = nPrev[0] + nNext[0];
    let my = nPrev[1] + nNext[1];
    const len = Math.hypot(mx, my);
    if (len < 1e-9) { mx = nNext[0]; my = nNext[1]; } else { mx /= len; my /= len; }
    const dot = Math.max(0.35, mx * nNext[0] + my * nNext[1]);
    const k = half / dot;
    left.push([r3(dedup[i][0] + mx * k), r3(dedup[i][1] + my * k)]);
    right.push([r3(dedup[i][0] - mx * k), r3(dedup[i][1] - my * k)]);
  }
  return left.concat(right.reverse());
}

/** 瀑布落点（TASK-063）：落差段两端点的中点，世界坐标 [x, y]，保留 3 位小数。
 *  舍入口径 = 四舍五入 / half away from zero（与 scripts/terrain_rules.py 逐位一致，不用 Math.round）。 */
export function waterFallPoint(a, b) {
  const roundHalfAway = (value) => {
    const scaled = Number(value) * 1000;
    const rounded = scaled < 0 ? Math.ceil(scaled - 0.5) : Math.floor(scaled + 0.5);
    const out = rounded / 1000;
    return out === 0 ? 0 : out;
  };
  return [
    roundHalfAway((Number(a[0]) + Number(b[0])) / 2),
    roundHalfAway((Number(a[1]) + Number(b[1])) / 2),
  ];
}

/** 瀑布记录里的落点：优先读 point（预览读 preview.waterfalls[].point）；缺字段 / 坏值回退落差段中点，不报错。 */
export function waterFallPointOf(fall, a, b) {
  const point = fall && Array.isArray(fall.point) ? fall.point : null;
  if (point && point.length >= 2
    && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))) {
    return [Number(point[0]), Number(point[1])];
  }
  return waterFallPoint(a, b);
}

/** 河 / 渠按 path 相邻两点水位差 > 0.5 m 出瀑布记录（显示用；生成结果以 terrain_rules.py 为准）；每条带落点 point（TASK-063）。 */
export function waterFallRecordsFromPaths(waterBodyId, paths, width) {
  const out = [];
  const w = waterFinite(width) && Number(width) > 0 ? Number(width) : 0;
  (Array.isArray(paths) ? paths : []).forEach((path, pathIndex) => {
    const pts = normalWaterPath(path, 0);
    if (!pts) return;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const diff = Math.abs(pts[i][2] - pts[i + 1][2]);
      if (diff > WATERFALL_DROP_THRESHOLD + 1e-9) {
        out.push({ waterBodyId, atPoint: i, pathIndex, drop: r3(diff), width: r3(w), point: waterFallPoint(pts[i], pts[i + 1]) });
      }
    }
  });
  return out;
}


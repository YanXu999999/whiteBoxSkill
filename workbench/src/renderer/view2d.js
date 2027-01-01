// 2D 视图：SVG，示意 / 平面两种画法，支持选中、拖动、拖边缩放。
// 平面图按「轴模式」投影：UE 轴 右=X 上=Y；Unity 轴 右=Y 上=X。
// 逐区白盒画布只画两样：概括图参考层（只读铺底，pointer-events: none）+ 工作台放置的组件。
// 区域框 / 问题圈不画（数据仍在 level.json，别处照用）；三类占位体积自 TASK-044 起按尺寸画（§6.6，主脑裁决反转旧口径）；
// 标记点按 MARKER_STYLE 画出来并可点选 / 框选（TASK-042，用户 2026-12-13 拍板）。
import { shapeColor, shapeOpacity, PLAN_STYLE_OPACITY_RATIO, markerStyle, QUEST_ROLE_COLOR } from '../shared/model.js';
import { withEdge, snap, roundTo, aabbCenter, unionAabb } from '../shared/geometry.js';
import { aabbToPlanBox, planProject, planUnproject, planAxes, planEdgeIndex, planAxisInfo } from '../shared/axis.js';
import { previewFootprint, snapStairNextPoint, WATER_COLOR, WATERFALL_COLOR, DEFAULT_WATER_WIDTH, WATERFALL_DROP_THRESHOLD, waterBandOutline, waterFallPointOf, waterFallRecordsFromPaths } from '../shared/leveltools.js';
import { obbPlanPolygon } from '../shared/obb.js';
import { mechDoorWallThickness, mechDoorOpenSign } from '../shared/mech-door-look.js';
import { decorShapePlanPolygon, decorShapeTilted } from '../shared/decor-rotation.js';
import {
  LEDGE_HANDLE_SIGNS, ledgePlanFrame, ledgePlanCorners, ledgeHandleId, parseLedgeHandle,
  resizeLedgeByHandle,
} from '../shared/ledge-frame.js';
import {
  OPENING_HANDLE_SIGNS, openingPlanFrame, openingHandleId, parseOpeningHandle,
  resizeOpeningByHandle,
} from '../shared/opening-frame.js';
import { archedBridgeIds, archBridgePlan, outerEdges } from '../shared/bridge-plan.js';
import { deckGroups, deckPathD, deckKeyOf, planPolygonOf } from '../shared/deck-plan.js';
import { draftPoint, segmentSlope, applySegmentSlope } from '../shared/corridor-slope.js';
import { shapeStartHeight, shapeGroundTopAt, startHeightMode as normalizeStartHeightMode } from '../shared/start-height.js';
import { isSpanTool, isLinkHost } from '../shared/end-link.js';
import { collectSnapPoints, pickSnap, measureReadout, SNAP_LABEL } from '../shared/measure.js';
import { zoneLinks } from '../shared/trigger-zones.js';
import {
  cameraRay, audioRing, cutsceneInfo, cutsceneText, BATCH5_KINDS,
  AUDIO_TYPE_LABEL as B5_AUDIO_LABEL,
} from '../shared/batch5-geo.js';
import { planBoxOf, normDeg } from '../shared/rotation.js';
import { markerInRect } from '../shared/markers.js';
import { groupOutlineScreenPoints, smoothClosedPath } from '../shared/monster-groups.js';
import { isMonsterMarker, isTriggerSummon } from '../shared/monster-rules.js';
import {
  markerFacingOf, facingVector, hasMarkerRotateRing, markerRotationOf,
} from '../shared/marker-facing.js';
import { markerFocusBox } from '../shared/marker-focus.js';
import { markerIconModel, MARKER_ICON_SIZE } from '../shared/marker-presentation.js';
import { buildContentLabels, contentLabelLines, contentLabelTier } from '../shared/content-labels.js';
import {
  layoutContentLabels, CONTENT_LABEL_FONT, CONTENT_LABEL_SUB_FONT,
  CONTENT_LABEL_LINE_HEIGHT, CONTENT_LABEL_PAD_X, CONTENT_LABEL_PAD_Y,
} from '../shared/content-label-layout.js';
import { resolveLight, lightColorHex } from '../shared/light-types.js';
import { markerIconArt } from './marker-art.js';
import {
  conceptMarkerSpec, conceptOfNode, conceptAspect, CONCEPT_MISSING_TEXT,
} from '../shared/concept.js';
import { modelRefOf } from '../shared/model-library.js';
import {
  normalizePatrolMode, patrolPointsWithOrigin, patrolLegs, patrolRouteInfo,
  patrolPeriodSeconds, samplePatrolRoute,
} from '../shared/patrol-route.js';
import {
  CUT_MIN_SIZE, CUT_DEFAULT_WIDTH, CUT_DEFAULT_HEIGHT,
  cutFrameWithHost, cutTargetFromShape, floorCutTopAt,
} from '../shared/cut.js';
import { routeNodeKindStyle, routeNodeTitle, routeNodeDetail } from './route-graph-view.js';
import { edgeKindOf } from '../shared/route-graph.js';
import {
  guideCategoryMatches, guideStateShape, guideHasProblems, guideChildPaintPos, guideChildPaintBox,
  guideChildRoleLabel, guideChildRefId, parseGuideChildRefId, guideFocusBox,
} from './guide-view.js';
import {
  selectionDimensionFrame, layoutDimensionLabels,
} from '../shared/dimension-labels.js';

const NS = 'http://www.w3.org/2000/svg';

/** 参考层内置样式：只留粗细 / 虚线口径，颜色由主题变量给的分类色（cat）决定。 */
const OVERLAY_STYLE = {
  area: { cat: 'area', fillOpacity: 0.03, dash: '6 4' },
  scene: { cat: 'scene', fillOpacity: 0.02, dash: '8 4' },
  component: { cat: 'component', fillOpacity: 0.04, dash: '' },
  other: { cat: 'other', fillOpacity: 0.02, dash: '3 3' },
  marker: { cat: 'marker' },
};

const OVERLAY_RANK = { area: 0, scene: 1, component: 2, other: 3, marker: 4 };

// 手柄定义在「平面图坐标」里：u=0 左、1 右；v=0 上、1 下。
const HANDLES = [
  { id: 'w', u: 0, v: 0.5 },
  { id: 'e', u: 1, v: 0.5 },
  { id: 'n', u: 0.5, v: 0 },
  { id: 's', u: 0.5, v: 1 },
  { id: 'nw', u: 0, v: 0 },
  { id: 'ne', u: 1, v: 0 },
  { id: 'sw', u: 0, v: 1 },
  { id: 'se', u: 1, v: 1 },
];

/**
 * 折线 → 斜接带宽外轮廓（世界坐标）：两侧各偏移 half，内部拐点取两侧偏移线的交线点
 * （外侧就是外斜接点），两端方头。用于 2D 起草时画「通道实际宽度」的淡色带，
 * 与 createCorridor 建出来的地面 / 墙外沿同一口径（half = 净宽/2 + 墙厚）。
 */
export function mitredBandOutline(points, half) {
  const pts = [];
  for (const p of points || []) {
    if (!Array.isArray(p) || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) continue;
    const cur = [Number(p[0]), Number(p[1])];
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) < 1e-6) continue;
    pts.push(cur);
  }
  if (pts.length < 2 || !(half > 0)) return null;
  const dirs = [];
  for (let i = 1; i < pts.length; i += 1) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dy = pts[i][1] - pts[i - 1][1];
    const len = Math.hypot(dx, dy) || 1;
    dirs.push([dx / len, dy / len]);
  }
  const strip = (sign) => {
    const out = [];
    for (let i = 0; i < pts.length; i += 1) {
      if (i === 0 || i === pts.length - 1) {
        const d = dirs[i === 0 ? 0 : dirs.length - 1];
        out.push([pts[i][0] - d[1] * sign * half, pts[i][1] + d[0] * sign * half]);
        continue;
      }
      const d1 = dirs[i - 1];
      const d2 = dirs[i];
      const p1 = [pts[i][0] - d1[1] * sign * half, pts[i][1] + d1[0] * sign * half];
      const p2 = [pts[i][0] - d2[1] * sign * half, pts[i][1] + d2[0] * sign * half];
      const cross = d1[0] * d2[1] - d1[1] * d2[0];
      if (Math.abs(cross) < 1e-9) { out.push(p1); continue; }
      const t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / cross;
      out.push([p1[0] + d1[0] * t, p1[1] + d1[1] * t]);
    }
    return out;
  };
  return strip(1).concat(strip(-1).reverse());
}

// 带 obb 的构件按俯视投影多边形画；圆柱 / 门 / doorway / 楼梯保持各自既有画法。
// 窄檐（ledge）必须在里面：檐板方向由宿主墙决定，斜墙上的檐板投影是斜的 ——
// 按轴对齐包围盒画会把 3 × 0.8 的檐板在 45° 墙上画成 2.69 × 2.69 的方块（2026-12-11 修）。
// 门（door）/ 立方体（cube）/ 门廊（porch）同理：转过角度后它们也是带朝向的盒体，
// 套世界包围盒会在斜墙上画成一个歪不出来的方块（2026-12-13 修）。
const OBB_AS_POLYGON = new Set([
  'floor', 'platform', 'bridge', 'ramp', 'prop', 'railing', 'wall', 'window', 'ledge',
  'cube', 'stair', 'ceiling', 'porch', 'cut',
]);

// 地板剔除在 2D 里的八个缩放手柄（角 + 边中点）：沿地板自己的宽 / 深两个方向。
const FLOOR_CUT_HANDLE_SIGNS = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

// 薄件工具：门板只有零点几米厚，8 个缩放手柄会把本体整个盖住、拖角还容易误触发；
// 门只拖动，宽 / 高在右栏参数里改（门廊顶板有 2 根柱撑开组框，不在此列）。
// 窗（window）虽然也薄，但用户要求能直接横向拖宽（2026-12-12）：它走自己的两个沿墙手柄
// （opening-frame.js），不出这 8 个包围盒手柄；窄檐（ledge）同理走檐板自己的 8 个（§9.3.3）。
const THIN_PART_TOOLS = new Set(['door']);


function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 闭合轮廓是不是「每条边都横平竖直」：是的话拖顶点仍然保持正交（老手感），否则顶点自由拖。 */
function isAxisAlignedRing(points) {
  const list = Array.isArray(points) ? points : [];
  if (list.length < 3) return false;
  for (let i = 0; i < list.length; i += 1) {
    const a = list[i];
    const b = list[(i + 1) % list.length];
    if (Math.abs(Number(a[0]) - Number(b[0])) > 1e-4 && Math.abs(Number(a[1]) - Number(b[1])) > 1e-4) return false;
  }
  return true;
}

/**
 * 画布尺寸被右栏开合改变时，画面不该跟着重排：保持每米像素（k）与内容左上角偏移（ox / oy）不变，
 * 把 zoom / pan 反算成新尺寸下的等价量（zoom 是相对「全图适配」的倍数，画布窄了倍数就会变）。
 * 不补偿的话选一个控件，画面整体平移一下（宽度吃紧时还会缩小）。
 */
export function keepViewOnResize(prev, next) {
  if (!prev || !(prev.k > 0) || !next || !(next.fit > 0)) return null;
  const { fit, width, height, planW, planH } = next;
  return {
    zoom: Math.min(40, Math.max(0.05, prev.k / fit)),
    panX: prev.ox - (width - planW * prev.k) / 2,
    panY: prev.oy - (height - planH * prev.k) / 2,
  };
}

/**
 * 中心锚定：画布尺寸从 prev 变到 next 时，保持每米像素 k 不变，
 * 并把「旧视口中心对应的世界点」放在新视口中心（画面中心点不动）。
 * @param prev {{ k:number, ox:number, oy:number, width:number, height:number }}
 * @param next {{ fit:number, width:number, height:number, planW:number, planH:number }}
 * @returns {{ zoom:number, panX:number, panY:number } | null}
 */
export function keepViewOnResizeCentered(prev, next) {
  if (!prev || !(prev.k > 0) || !next || !(next.fit > 0)) return null;
  const { fit, width, height, planW, planH } = next;
  const k = prev.k;
  // 视口中心挪了多少，内容左上角就跟着挪多少：中心点（而不是左上角）留在原处。
  const ox = prev.ox + (width - prev.width) / 2;
  const oy = prev.oy + (height - prev.height) / 2;
  return {
    zoom: Math.min(40, Math.max(0.05, k / fit)),
    panX: ox - (width - planW * k) / 2,
    panY: oy - (height - planH * k) / 2,
  };
}

/**
 * 模型 bounds 变了、画布尺寸没变（改构件参数 / 撤销 / 拖动 / 删除）：画面不重新适配。
 * 保持每米像素 k 不变，并把「旧视口中心对应的世界点」留在新视口中心 ——
 * 不补偿的话 bounds 一变 fit 就变，k = fit × zoom 跟着变，整幅平面图会缩放 / 平移一下。
 * 注意这里锚的是世界坐标（不是相对 bounds 的坐标）：房间往西长两米时，别的构件不该跟着挪。
 * @param prev {{ k:number, ox:number, oy:number, box:number[], width:number, height:number }}
 * @param next {{ fit:number, width:number, height:number, planW:number, planH:number, box:number[] }}
 * @returns {{ zoom:number, panX:number, panY:number } | null}
 */
export function keepViewOnBoundsChange(prev, next) {
  if (!prev || !(prev.k > 0) || !next || !(next.fit > 0)) return null;
  if (!Array.isArray(prev.box) || prev.box.length < 4) return null;
  if (!Array.isArray(next.box) || next.box.length < 4) return null;
  if (!(prev.width > 0) || !(prev.height > 0)) return null;
  const { fit, width, height, planW, planH, box } = next;
  const zoom = Math.min(40, Math.max(0.05, prev.k / fit));
  const k = zoom * fit;
  // 旧视口中心对应的世界（平面）坐标：screen = (u - box[0]) * k + ox；screen = (box[3] - v) * k + oy。
  const u = (prev.width / 2 - prev.ox) / prev.k + prev.box[0];
  const v = prev.box[3] - (prev.height / 2 - prev.oy) / prev.k;
  const ox = width / 2 - (u - box[0]) * k;
  const oy = height / 2 - (box[3] - v) * k;
  return {
    zoom,
    panX: ox - (width - planW * k) / 2,
    panY: oy - (height - planH * k) / 2,
  };
}

/**
 * 2D 平面整体显示放大倍数（2026-12-18 用户再次调整：2 倍 → 3 倍）：房间 / 通道 / 门窗 / 装饰等
 * 平面几何在画布上按 3 倍像素画；图标仍是固定 24px（`scale: view.zoom`，不吃这个常数）；
 * 只改怎么看，不改任何数据与构建输出。
 */
export const PLAN_DISPLAY_SCALE = 3;

/** F 聚焦：选中件占视口较窄一边的比例（不铺满，四周留白看着不闷）。 */
const FOCUS_FILL = 0.6;

/**
 * F 聚焦的缩放倍数（跟 view.zoom 同一口径：1 = 全图适配）：
 * 按选中件的平面尺寸算出让它在视口里占 FOCUS_FILL 的每米像素，再夹到 [0.15, 40]
 * （与滚轮缩放同一上下限）—— 大件缩到看得全、小件拉近，两头都不会离谱。参数不合法返回 null。
 * @param {number} bw 选中件平面图坐标里的宽（米）
 * @param {number} bh 选中件平面图坐标里的高（米）
 * @param {number} width 画布宽（像素）
 * @param {number} height 画布高（像素）
 * @param {number} fit 全图适配时的每米像素（= 当前 layout.k / view.zoom）
 */
export function focusZoomFor(bw, bh, width, height, fit) {
  if (!(bw > 0) || !(bh > 0) || !(width > 0) || !(height > 0) || !(fit > 0)) return null;
  const targetK = Math.min(width / bw, height / bh) * FOCUS_FILL;
  return Math.min(40, Math.max(0.15, targetK / fit));
}

/** 路线连线动效时长（毫秒）：线段从 a 端长到 b 端。 */
export const ROUTE_ANIM_MS = 250;

/**
 * 连线动效进度（0..1）：progress = clamp((now - t0) / 250, 0, 1)。
 * 没有动效（null）或 t0 / now 不是有限数时按完整画（1）。
 */
export function routeAnimProgress(anim, now) {
  if (!anim || typeof anim !== 'object') return 1;
  const t0 = Number(anim.t0);
  const t = Number(now);
  if (!Number.isFinite(t0) || !Number.isFinite(t)) return 1;
  return Math.max(0, Math.min(1, (t - t0) / ROUTE_ANIM_MS));
}

/**
 * 路线标签（2D 画布）宽度保守估计（像素）：按全角 1.14 字号、大写 1.02、小写 / 数字 0.82、
 * 其它 ASCII 0.65 逐字累加，再多留 3px。实测 12.5px / 600 字重下「放松」宽 27.5px、
 * 「主路：入口→出口」宽 98.8px，估计值都比真实 DOM 框大 —— 避让宁可多让几像素，也不会漏判重叠。
 */
export function routeLabelTextWidth(text, fontSize) {
  const fs = Number(fontSize) > 0 ? Number(fontSize) : 12.5;
  let em = 0;
  for (const ch of String(text == null ? '' : text)) {
    const code = ch.codePointAt(0);
    if (code > 0x7f) em += 1.14;
    else if (ch >= 'A' && ch <= 'Z') em += 1.02;
    else if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) em += 0.82;
    else em += 0.65;
  }
  return em * fs + 3;
}

/**
 * 标签的保守估算框（屏幕像素）：横向按 text-anchor 定范围；纵向按实测「基线往上 13px、往下 3px
 * @12.5px」再各放宽一点（1.08 / 0.32 字号 + 1px），保证估算框包住真实 getBoundingClientRect。
 */
export function routeLabelRect(anchor, x, y, text, fontSize) {
  const fs = Number(fontSize) > 0 ? Number(fontSize) : 12.5;
  const w = routeLabelTextWidth(text, fs);
  const asc = fs * 1.08 + 1;
  const desc = fs * 0.32 + 1;
  const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
  return { x0, y0: y - asc, x1: x0 + w, y1: y + desc };
}

/**
 * 路线名标签的落点（2D 屏幕像素）。
 * 情绪词固定画在所属节点正上方；路线名只在选中这条路线 / 它的节点时画。落点规则：
 *   1) 先试首节点四周（下方 → 左右 → 上方，避开正上方的情绪词位）；
 *   2) 被情绪词占住或会出画布时，把标签夹进画布可见范围，再从离首节点最近的格位向外找空位；
 *   3) 整幅画布都没空位（极端情况）才退回夹进画布内的落点。
 * 返回 { x, y, anchor, rect }：x / y 直接给 <text> 用，rect 是保守估算框；首节点坐标不是数字返回 null。
 */
export function placeRouteNameLabel(opts) {
  const o = opts || {};
  const first = Array.isArray(o.first) && o.first.length >= 2 ? [Number(o.first[0]), Number(o.first[1])] : [0, 0];
  if (!Number.isFinite(first[0]) || !Number.isFinite(first[1])) return null;
  const radius = Number(o.radius) > 0 ? Number(o.radius) : 5;
  const text = String(o.text == null ? '' : o.text);
  const fontSize = Number(o.fontSize) > 0 ? Number(o.fontSize) : 12.5;
  const viewW = Number(o.viewW) > 0 ? Number(o.viewW) : 1;
  const viewH = Number(o.viewH) > 0 ? Number(o.viewH) : 1;
  const obstacles = Array.isArray(o.obstacles) ? o.obstacles : [];
  const asc = fontSize * 1.08 + 1;
  const desc = fontSize * 0.32 + 1;
  const w = routeLabelTextWidth(text, fontSize);
  const h = asc + desc;
  const EDGE = 4; // 标签离画布边至少这么多像素：保证整块标签都在可见范围内
  const PAD = 3;  // 标签与情绪词之间至少留这么多像素
  const rectAt = (x, y, anchor) => {
    const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
    return { x0, y0: y - asc, x1: x0 + w, y1: y + desc };
  };
  const inView = (r) => r.x0 >= EDGE && r.y0 >= EDGE && r.x1 <= viewW - EDGE && r.y1 <= viewH - EDGE;
  const clearOfObstacles = (r) => {
    const l = r.x0 - PAD; const t = r.y0 - PAD; const rr = r.x1 + PAD; const b = r.y1 + PAD;
    return obstacles.every((ob) => !ob || !(l < ob.x1 && rr > ob.x0 && t < ob.y1 && b > ob.y0));
  };
  const tryAt = (x, y, anchor) => {
    const r = rectAt(x, y, anchor);
    return (inView(r) && clearOfObstacles(r)) ? { x, y, anchor, rect: r } : null;
  };

  // 1) 首节点四周：原位置（右上）会正压首节点自己的情绪词，所以改从下方开始。
  const belowY = first[1] + radius + 5 + asc;
  const midY = first[1] + (asc - desc) / 2;
  const aboveY = first[1] - radius - 6 - desc;
  const near = [
    [first[0] + 9, belowY, 'start'],
    [first[0], belowY, 'middle'],
    [first[0] - 9, belowY, 'end'],
    [first[0] + radius + 10, midY, 'start'],
    [first[0] - radius - 10, midY, 'end'],
    [first[0] + 9, aboveY, 'start'],
    [first[0], aboveY, 'middle'],
    [first[0] - 9, aboveY, 'end'],
  ];
  for (const [x, y, anchor] of near) {
    const hit = tryAt(x, y, anchor);
    if (hit) return hit;
  }

  // 2) 首节点在画布外 / 贴边，或四周都被情绪词占住：把标签框夹进画布，按离首节点由近到远找格位。
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const maxX0 = Math.max(EDGE, viewW - EDGE - w);
  const maxY0 = Math.max(EDGE, viewH - EDGE - h);
  const targetX = clamp(first[0] - w / 2, EDGE, maxX0);
  const targetY = clamp(first[1] - asc, EDGE, maxY0);
  const step = Math.max(8, Math.round(fontSize * 0.75));
  const cols = Math.max(1, Math.floor((maxX0 - EDGE) / step) + 1);
  const rows = Math.max(1, Math.floor((maxY0 - EDGE) / step) + 1);
  const gx = clamp(Math.round((targetX - EDGE) / step), 0, cols - 1);
  const gy = clamp(Math.round((targetY - EDGE) / step), 0, rows - 1);
  const maxRing = Math.max(cols, rows);
  for (let ring = 0; ring <= maxRing; ring += 1) {
    for (let dy = -ring; dy <= ring; dy += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const ix = gx + dx;
        const iy = gy + dy;
        if (ix < 0 || iy < 0 || ix >= cols || iy >= rows) continue;
        const r = { x0: EDGE + ix * step, y0: EDGE + iy * step, x1: 0, y1: 0 };
        r.x1 = r.x0 + w;
        r.y1 = r.y0 + h;
        if (inView(r) && clearOfObstacles(r)) {
          return { x: r.x0, y: r.y0 + asc, anchor: 'start', rect: r };
        }
      }
    }
  }

  // 3) 兜底（整幅画布都被情绪词占满的极端情况）：至少不出画布。
  const r = { x0: targetX, y0: targetY, x1: targetX + w, y1: targetY + h };
  return { x: targetX, y: targetY + asc, anchor: 'start', rect: r };
}

/** 两个平面包（含边距的 b）是不是同一份：bounds 没变就别动视图。 */
function samePlanBox(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 4 || b.length < 4) return false;
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6
    && Math.abs(a[2] - b[2]) < 1e-6 && Math.abs(a[3] - b[3]) < 1e-6;
}

export function createView2d(host, callbacks, initialPalette) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('xmlns', NS);
  host.replaceChildren(svg);

  /** 画布取色（TASK-039）：颜色只由 main.js 的 canvasPalette() 从主题变量读好后推进来。
   *  绘制点一律读 palette，这里不写死任何色值、也不按主题分支挑色。 */
  let palette = { ...(initialPalette || {}) };
  /** 取一个画布色；主题还没推进来时退回 currentColor（继承文字色）。 */
  const ink = (key) => palette[key] || 'currentColor';
  /** 取参考层分类色（区域 / 场景 / 组件 / 手画块 / 标记）。 */
  const catColor = (kind) => (palette.cat && palette.cat[kind]) || 'currentColor';
  /** 数据色换主题：关卡数据里的图例 / 参考层色不动，绘制前按主题系数压明度。
   *  系数与换算法都在 main.js 的取色入口里，这里不写死色值、不按主题分支。 */
  const tune = (color) => (typeof palette.dim === 'function' ? palette.dim(color) : color);
  /** 群组框的透明度也由主题变量给（浅 / 深两套不同），绘制处不按主题分支。 */
  const boxOpacity = () => (palette.groupBoxOpacity == null ? 0.55 : palette.groupBoxOpacity);

  let model = null;
  let selection = null;
  /** 多选集合（PLAN §10.3.4）：只影响高亮；手柄 / 路径编辑仍只认焦点那一件。 */
  let selectionSet = [];
  /** 框选矩形：{x0,y0,x1,y1,add}；拖动结束按矩形选构件。 */
  let marquee = null;
  /** Shift + 左键的待定手势：{ref,x,y}。没拖动就松手 = 加选 / 减选（PLAN §10.3.4）；
   *  拖过 4px 就是平移（Shift 拖动平移的老手感不变），这只手势作废。 */
  let shiftTap = null;
  /** 选中构件坐标轴 gizmo 的拖动：{axis,dir,ppm,sx,sy,total,started}；只沿一根轴走。 */
  let gizmoDrag = null;
  let style = 'schema';
  let levelFilter = -1;
  /** 悬停中的内容（key = type:id）：只让这一处的完整内容文字临时出现。 */
  let hoverContentKey = '';
  let axisModeId = 'ue';
  let view = { zoom: 1, panX: 0, panY: 0 };
  let layout = { k: 1, ox: 0, oy: 0, b: [0, 1, 0, 1] };
  let drag = null;
  let width = 1;
  let height = 1;
  /** 隐藏期间点过「全图」：恢复可见后第一次布局改成重新适配。 */
  let pendingReflow = false;
  /** 这一次布局要不要「bounds 变了也保画面」：模型重建（setModel）与参考层开关
   *  （setOverlay 带 keepView）置位，一次布局用完就清。切轴模式 / 换楼层仍按原口径重新适配。 */
  let keepOnBoundsChange = false;
  let snapOn = true;
  /** 概括图参考层（已按当前楼层过滤）；只读，不参与 pick。 */
  let overlayItems = [];
  let overlayVisible = false;
  /** 武装中的地形工具：{ id, wallMounted, path, previewWidth }；非空时空白/任意处按下都开始拖框。 */
  let tool = null;
  let createDrag = null;
  /** 折线通道草稿：{ points: [[x,y,rise]...], hover: [x,y] }；第三分量是相对起点的累计爬升（米）。
   *  点起点 → 点拐点 → 双击 / Enter 完成。 */
  let pathDraft = null;
  /** 已建通道的路径编辑：拖端点沿本段轴延长 / 拖段中点整段侧移。 */
  let pathEdit = null;
  /** 量尺：{ on, points:[{x,y,z}], fallbackZ }。只画不写数据；hover 留在视图内部（不整幅重画）。 */
  let measure = null;
  let measureHover = null;
  let measureEl = null;
  let snapCache = null;
  /** 旋转拖动（2026-12-13）：{ ref, pivot, startAngle, angle, typed, moved, pointerId, lastClient }。 */
  let rotate = null;
  /** 旋转角度读数框：挂在页面上（不画进 SVG —— 每帧重建会把焦点 / 输入框冲掉）。 */
  let rotateLayer = null;
  let rotateKeyHandler = null;
  let rotateBlurHandler = null;
  /** 巡逻轨迹预览（只改 2D 图标的绘制位置，不改 model / doc；任何编辑由主控关闭）。
   *  on = 正在播；start = 起始时钟（毫秒）；samples = markerId → 当前帧采样点。 */
  let patrolPreviewOn = false;
  let patrolPreviewStart = 0;
  let patrolSamples = new Map();
  let patrolFrame = 0;
  let patrolFrameKind = '';
  /** 地图选点模式：当前在追加航点的 marker id；空 = 不在选点。 */
  let patrolPicking = '';
  /** 路线工具：{ active, mode: ''|'place'|'connect', kind, fromNodeId } —— 只改视图交互状态，不碰数据。 */
  let routeTool = { active: false, mode: '', kind: 'main', fromNodeId: '' };
  /** 路线连线动效：{ edgeId, t0 } | null；线段 0.25 秒从 a 长到 b，播完自动停。 */
  let routeAnim = null;
  let routeAnimFrame = 0;
  let routeAnimKind = '';
  /** 引导挂路线节点选点：正在绑定的引导 id；空 = 不在选点。 */
  let guideNodePick = '';
  /** 引导独立节点选点：正在加独立节点的引导 id；空 = 不在选点。 */
  let guideChildPick = '';
  /** 引导的分类筛选（与左栏清单同一个值）：不在筛选下的引导不画。 */
  let guideFilter = '';
  /** 引导子节点总开关：打开后所有引导的子节点都标出来（不持久化）。 */
  let guideChildrenOn = false;

  /** 路径点交给 leveltools 时保留高度：带第三分量就带着，纯二维（自定义房间 polygon）仍只传 x / y。 */
  function pathPointWithZ(p) {
    return Number.isFinite(Number(p[2])) ? [p[0], p[1], Number(p[2])] : [p[0], p[1]];
  }

  function worldToScreen(wx, wy) {
    const [u, v] = planProject(axisModeId, [wx, wy]);
    return [(u - layout.b[0]) * layout.k + layout.ox, (layout.b[3] - v) * layout.k + layout.oy];
  }

  function screenToWorld(sx, sy) {
    const u = (sx - layout.ox) / layout.k + layout.b[0];
    const v = layout.b[3] - (sy - layout.oy) / layout.k;
    return planUnproject(axisModeId, [u, v]);
  }

  // ---- 量尺（PLAN §10.3.2）：吸附候选 + 两点读数；只画，不写 level.json ----

  function round3(value) { return Math.round(Number(value) * 1000) / 1000; }

  /** 吸附候选：按视口过滤；模型换了才重建（大关卡里每次鼠标移动只投影看得见的那批）。 */
  function visibleSnapPoints() {
    if (!model) return [];
    if (!snapCache || snapCache.model !== model) snapCache = { model, points: collectSnapPoints(model) };
    const [ax, ay] = screenToWorld(0, 0);
    const [bx, by] = screenToWorld(width, height);
    const minX = Math.min(ax, bx) - 1;
    const maxX = Math.max(ax, bx) + 1;
    const minY = Math.min(ay, by) - 1;
    const maxY = Math.max(ay, by) + 1;
    return snapCache.points.filter((p) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY);
  }

  /** 鼠标位置 → 量尺点：先试吸附（12 px），没吸到就是自由点（高度取当前工具面）。 */
  function measurePointAt(sx, sy, noSnap) {
    if (!measure) return null;
    const z = Number.isFinite(measure.fallbackZ) ? measure.fallbackZ : 0;
    if (!noSnap) {
      const hit = pickSnap(visibleSnapPoints(), (c) => worldToScreen(c.x, c.y), sx, sy, 12);
      if (hit) return { x: hit.x, y: hit.y, z: hit.z, kind: hit.kind, label: hit.label };
    }
    const [wx, wy] = screenToWorld(sx, sy);
    return { x: round3(wx), y: round3(wy), z: z, kind: 'free', label: SNAP_LABEL.free };
  }

  /** 路线放置 / 连线落点（引导独立节点选点也复用）：鼠标位置 → 落点。先吸已有对象点（12px 内，同量尺口径），没有再吸网格；Shift 临时关吸附。 */
  function routePickPoint(sx, sy, noSnap) {
    const [wx, wy] = screenToWorld(sx, sy);
    if (!noSnap) {
      const hit = pickSnap(visibleSnapPoints(), (c) => worldToScreen(c.x, c.y), sx, sy, 12);
      if (hit) return [round3(hit.x), round3(hit.y)];
      const step = snapOn ? (model.snap || 0.1) : 0;
      if (step) return [round3(snap(wx, step)), round3(snap(wy, step))];
    }
    return [round3(wx), round3(wy)];
  }

  /** 量尺图层：只重画这一个 <g>，鼠标移动不重建整幅 SVG。 */
  function paintMeasureLayer() {
    if (!measureEl) return;
    if (!measure || !measure.on) { measureEl.replaceChildren(); return; }
    const parts = [];
    const pts = (measure.points || []).filter((p) => p && Number.isFinite(p.x));
    const line = (a, b, cls, dashed) => {
      const pa = worldToScreen(a.x, a.y);
      const pb = worldToScreen(b.x, b.y);
      parts.push(`<line class="${cls}" x1="${pa[0].toFixed(1)}" y1="${pa[1].toFixed(1)}" x2="${pb[0].toFixed(1)}" y2="${pb[1].toFixed(1)}"${dashed ? ' stroke-dasharray="5 4"' : ''}/>`);
      return [pa, pb];
    };
    const label = (pa, pb, text) => {
      const mx = (pa[0] + pb[0]) / 2;
      const my = (pa[1] + pb[1]) / 2 - 7;
      parts.push(`<text class="s2-measure-label" x="${mx.toFixed(1)}" y="${my.toFixed(1)}">${esc(text)}</text>`);
    };
    for (let i = 1; i < pts.length; i += 1) {
      const [pa, pb] = line(pts[i - 1], pts[i], 's2-measure-line', false);
      const r = measureReadout(pts[i - 1], pts[i]);
      label(pa, pb, `${r.dist.toFixed(2)} m${Math.abs(r.dz) >= 0.005 ? ` · ${r.dz > 0 ? '+' : '−'}${Math.abs(r.dz).toFixed(2)}` : ''}`);
    }
    const last = pts[pts.length - 1];
    if (last && measureHover) {
      const [pa, pb] = line(last, measureHover, 's2-measure-line live', true);
      const r = measureReadout(last, measureHover);
      label(pa, pb, `${r.dist.toFixed(2)} m`);
    }
    for (const p of pts) {
      const [sx, sy] = worldToScreen(p.x, p.y);
      parts.push(`<circle class="s2-measure-dot" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.5"/>`);
    }
    if (measureHover) {
      const [sx, sy] = worldToScreen(measureHover.x, measureHover.y);
      parts.push(`<g class="s2-measure-snap"><path d="M ${(sx - 6).toFixed(1)} ${sy.toFixed(1)} H ${(sx + 6).toFixed(1)} M ${sx.toFixed(1)} ${(sy - 6).toFixed(1)} V ${(sy + 6).toFixed(1)}"/><circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.5"/></g>`);
      if (measureHover.kind && measureHover.kind !== 'free') {
        parts.push(`<text class="s2-measure-label snap" x="${(sx + 10).toFixed(1)}" y="${(sy - 10).toFixed(1)}">${esc(measureHover.label || '')}</text>`);
      }
    }
    measureEl.innerHTML = parts.join('');
  }

  function computeLayout(mode = 'center') {
    const rect = host.getBoundingClientRect();
    // 隐藏（切走的页签 / 容器 0×0 / 1×1）时一律不动视图状态：
    // 按隐藏尺寸算出来的 layout 会把画面甩出视口（实测切一次页签 zoom 被顶到 4000%）。
    if (!(rect.width > 1.5) || !(rect.height > 1.5)) {
      if (mode === 'reflow') pendingReflow = true;
      return;
    }
    const prev = layout;
    const prevW = width;
    const prevH = height;
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    // 隐藏期间点过「全图」：恢复可见后的第一次布局按重新适配走。
    const reflow = mode === 'reflow' || pendingReflow;
    pendingReflow = false;
    const raw = model ? model.bounds : [0, 10, 0, 10, 0, 4];
    const extra = overlayBounds();
    const bounds = extra ? (unionAabb([raw, extra]) || raw) : raw;
    const box = aabbToPlanBox(axisModeId, bounds);
    const margin = Math.max(4, (box.u1 - box.u0) * 0.03);
    const b = [box.u0 - margin, box.u1 + margin, box.v0 - margin, box.v1 + margin];
    const planW = Math.max(1e-3, b[1] - b[0]);
    const planH = Math.max(1e-3, b[3] - b[2]);
    const fit = Math.min(width / planW, height / planH) * 0.94 * PLAN_DISPLAY_SCALE;
    // 画布尺寸变了先按 mode 保住画面（都不重排）：
    //   'keep'   = 右栏开合：保持每米像素 k 与内容左上角偏移，多出来的宽度分给两侧留白；
    //   'center' = 窗口缩放 / 切页签：每米像素不变，视口中心对应的内容点留在中心；
    //   'reflow' = 载入 / 换图 / 全图：重新适配。
    const sizeChanged = Math.abs(width - prevW) > 0.5 || Math.abs(height - prevH) > 0.5;
    const canKeep = !reflow && sizeChanged && model && prevW > 1.5 && prevH > 1.5;
    // 画布尺寸没变、但 bounds 变了（改参数 / 撤销 / 删除 / 参考层显隐）：同样不重新适配。
    // 只有置位的那一次算（模型重建、参考层开关带 keepView），且与上面那组互斥：尺寸变了走 keep / center。
    const keepBounds = !reflow && keepOnBoundsChange;
    keepOnBoundsChange = false;
    const boundsChanged = keepBounds && !sizeChanged && model && prevW > 1.5 && prevH > 1.5
      && !samePlanBox(prev.b, b);
    // 'keep'：右栏开合（每米像素 + 左上角偏移不变 + 选中构件最小平移）；'center'：窗口缩放 / 切页签
    // （每米像素不变 + 中心点不动，不做最小平移）；'bounds'：bounds 变了但画布没变（每米像素 +
    // 视口中心的世界点不动）；'reflow'：重新适配（载入 / 换图 / 全图）。
    const keptView = canKeep && mode === 'keep';
    const centeredView = canKeep && mode === 'center';
    const boundsKept = boundsChanged;
    if (keptView) {
      const kept = keepViewOnResize(prev, { fit, width, height, planW, planH });
      if (kept) {
        view.zoom = kept.zoom;
        view.panX = kept.panX;
        view.panY = kept.panY;
      }
    } else if (centeredView) {
      const kept = keepViewOnResizeCentered(
        { k: prev.k, ox: prev.ox, oy: prev.oy, width: prevW, height: prevH },
        { fit, width, height, planW, planH },
      );
      if (kept) {
        view.zoom = kept.zoom;
        view.panX = kept.panX;
        view.panY = kept.panY;
      }
    } else if (boundsKept) {
      const kept = keepViewOnBoundsChange(
        { k: prev.k, ox: prev.ox, oy: prev.oy, box: prev.b, width: prevW, height: prevH },
        { fit, width, height, planW, planH, box: b },
      );
      if (kept) {
        view.zoom = kept.zoom;
        view.panX = kept.panX;
        view.panY = kept.panY;
      }
    }
    const k = fit * view.zoom;
    layout = {
      k,
      ox: (width - planW * k) / 2 + view.panX,
      oy: (height - planH * k) / 2 + view.panY,
      b,
    };
    // 画布窄了 320 px，选中的构件可能正好被裁在右边界外：补一个最小平移把它带回来。
    // 没被裁就一点不动 —— 这是「点一个房间画面不跳」的主路径。
    if (keptView) keepSelectionInView();
  }

  /** 盒子落在 [14, 视口 − 14] 之外时要补的最小平移（屏幕像素）；已经全在里面就返回 [0, 0]。
   *  只平移、不缩放 —— 「画面不跳，东西也别丢在视野外」全靠这一条。 */
  function boxShift(r) {
    const pad = 14;
    const shift = (lo, hi, limit) => {
      if (hi - lo > limit - pad * 2) return limit / 2 - (lo + hi) / 2;
      if (lo < pad) return pad - lo;
      if (hi > limit - pad) return limit - pad - hi;
      return 0;
    };
    return [shift(r.x, r.x + r.w, width), shift(r.y, r.y + r.h, height)];
  }

  /** 视口是 [0, width] × [0, height]（屏幕像素）；超出就挪 view，不缩放。 */
  function keepSelectionInView() {
    if (!selection || selection.type !== 'shape') return;
    const shape = findShapeById(selection.id);
    if (!shape) return;
    const box = shape.group ? groupAabbOf(shape.group) : shape.aabb;
    if (!box) return;
    const [dx, dy] = boxShift(aabbRect(box));
    if (!dx && !dy) return;
    view.panX += dx;
    view.panY += dy;
    layout.ox += dx;
    layout.oy += dy;
  }

  function levelVisible(levelIndex) {
    return levelFilter < 0 || levelIndex === levelFilter;
  }

  function findShapeById(id) {
    return model ? model.shapes.find((shape) => shape.id === id) || null : null;
  }

  function groupMembersOf(group) {
    return model && group ? model.shapes.filter((shape) => shape.group === group) : [];
  }

  function groupAabbOf(group) {
    const members = groupMembersOf(group);
    return members.length ? unionAabb(members.map((shape) => shape.aabb)) : null;
  }

  /** ref → 包围盒：整组按组成员并集、构件里的任一块都按整组、标记按 pos 的 3×3 m 框；
   *  其余 / 找不到返回 null。标记框用设计坐标（与轴模式无关），frame / focus 会自动换到当前轴模式。 */
  function aabbOfRef(ref) {
    if (!model || !ref) return null;
    if (ref.type === 'group') return groupAabbOf(ref.id);
    if (ref.type === 'shape') {
      const shape = findShapeById(ref.id);
      return shape ? (shape.group ? groupAabbOf(shape.group) : shape.aabb) : null;
    }
    if (ref.type === 'marker') {
      const marker = (model.markers || []).find((item) => item.id === ref.id) || null;
      return marker ? markerFocusBox(marker) : null;
    }
    if (ref.type === 'guide') {
      const guide = (model.guides || []).find((item) => item.id === ref.id) || null;
      if (!guide || !Array.isArray(guide.pos)) return null;
      // 取景框 = 引导点 + 所有子节点 + 绑定路线节点的并集。
      const box = guideFocusBox(null, model, guide);
      if (box) return box;
      const p = guide.pos;
      return [p[0] - 1.5, p[0] + 1.5, p[1] - 1.5, p[1] + 1.5, Number(p[2]) - 0.05, Number(p[2]) + 0.05];
    }
    if (ref.type === 'guide-child') {
      const parsed = parseGuideChildRefId(ref.id);
      const guide = parsed ? (model.guides || []).find((item) => item.id === parsed.guideId) || null : null;
      return guide ? guideChildPaintBox(guide, parsed.index) : null;
    }
    if (ref.type === 'route-node') {
      const node = (model.routeNodes || []).find((item) => item && String(item.id || '') === String(ref.id || '')) || null;
      if (!node) return null;
      const x = Number(node.x);
      const y = Number(node.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const z = Number(node.z) || 0;
      return [x - 0.6, x + 0.6, y - 0.6, y + 0.6, z - 0.05, z + 0.25];
    }
    if (ref.type === 'route-edge') {
      const edge = (model.routeEdges || []).find((item) => item && String(item.id || '') === String(ref.id || '')) || null;
      if (!edge) return null;
      const nodes = Array.isArray(model.routeNodes) ? model.routeNodes : [];
      const a = nodes.find((item) => item && String(item.id || '') === String(edge.a || '')) || null;
      const b = nodes.find((item) => item && String(item.id || '') === String(edge.b || '')) || null;
      if (!a || !b) return null;
      const ax = Number(a.x); const ay = Number(a.y);
      const bx = Number(b.x); const by = Number(b.y);
      if (![ax, ay, bx, by].every(Number.isFinite)) return null;
      const za = Number(a.z) || 0; const zb = Number(b.z) || 0;
      return [Math.min(ax, bx) - 0.4, Math.max(ax, bx) + 0.4, Math.min(ay, by) - 0.4, Math.max(ay, by) + 0.4,
        Math.min(za, zb) - 0.05, Math.max(za, zb) + 0.25];
    }
    if (ref.type === 'water') {
      const body = (model.waterBodies || []).find((item) => item.id === ref.id) || null;
      return body ? waterBodyBox(body) : null;
    }
    return null;
  }

  /** 水域包围盒（设计坐标）：河 / 渠按 path，池 / 海按 polygon。 */
  function waterBodyBox(body) {
    if (!body) return null;
    const points = (body.kind === 'river' || body.kind === 'canal') ? body.path : body.polygon;
    if (!Array.isArray(points) || points.length < 2) return null;
    const xs = points.map((p) => Number(p[0])).filter(Number.isFinite);
    const ys = points.map((p) => Number(p[1])).filter(Number.isFinite);
    if (!xs.length || xs.length !== points.length || ys.length !== points.length) return null;
    if (body.kind === 'river' || body.kind === 'canal') {
      const zs = points.map((p) => Number(p[2])).filter(Number.isFinite);
      const z0 = zs.length ? Math.min(...zs) : 0;
      const z1 = zs.length ? Math.max(...zs) : z0;
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), z0, z1];
    }
    const level = Number.isFinite(Number(body.level)) ? Number(body.level) : 0;
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), level, level];
  }

  /**
   * 挂墙窄檐的檐板平面基（2026-12-11）：选中框 / 8 个手柄 / 拖手柄缩放都按檐板自己的方向
   * （u 沿墙、v 挑出）。斜墙上的檐板用轴对齐包围盒会变成一个方块，改不动也看不出是窄檐。
   * 自由放置的窄檐（从墙上取下过）没有宿主，仍走原来的包围盒口径。
   */
  function ledgeFrameOf(entity) {
    if (!entity || !entity.obb || !entity.tool || !model) return null;
    const tool = (model.tools || []).find((item) => item.id === entity.tool) || null;
    if (!tool || tool.type !== 'ledge' || !tool.host) return null;
    return ledgePlanFrame(entity.obb, tool.out);
  }

  /** 组 key（tool:T2）→ 挂墙窄檐的檐板平面基；不是挂墙窄檐返回 null。 */
  function ledgeFrameOfGroup(group) {
    if (!model || !group || !String(group).startsWith('tool:')) return null;
    const toolId = String(group).slice(5);
    const tool = (model.tools || []).find((item) => item.id === toolId) || null;
    if (!tool || tool.type !== 'ledge' || !tool.host) return null;
    const shape = model.shapes.find((item) => item.tool === toolId && item.obb) || null;
    if (!shape) return null;
    return ledgePlanFrame(shape.obb, tool.out);
  }

  /**
   * 窗户的「沿墙方向」平面基（2026-12-12）：只用来摆两个横向手柄 / 画选中框。
   * 窗只落一块窗台板，obb 的 yaw 就是墙的朝向 —— 斜墙上的窗手柄跟着墙斜，
   * 拖起来只改沿墙宽，窗台板深度与窗高都不动。
   */
  function openingFrameOf(entity) {
    if (!entity || !entity.obb || !entity.tool || !model) return null;
    const tool = (model.tools || []).find((item) => item.id === entity.tool) || null;
    if (!tool || tool.type !== 'window') return null;
    return openingPlanFrame(entity.obb);
  }

  /** 组 key（tool:T2）→ 窗户的沿墙平面基；不是窗返回 null。 */
  function openingFrameOfGroup(group) {
    if (!model || !group || !String(group).startsWith('tool:')) return null;
    const toolId = String(group).slice(5);
    const tool = (model.tools || []).find((item) => item.id === toolId) || null;
    if (!tool || tool.type !== 'window') return null;
    const shape = model.shapes.find((item) => item.tool === toolId && item.obb) || null;
    if (!shape) return null;
    return openingPlanFrame(shape.obb);
  }

  /** 选中框是多边形（挂墙窄檐）时用它描边；其余仍用矩形。 */
  function paintLedgeFrameBox(frame, { dashed = false, className = '' } = {}) {
    const corners = ledgePlanCorners(frame);
    if (corners.length < 4) return '';
    const pts = corners.map(([wx, wy]) => {
      const s = worldToScreen(wx, wy);
      return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
    }).join(' ');
    const cls = className ? ` class="${className}"` : '';
    const dash = dashed ? 'stroke-dasharray="4 3"' : 'stroke-dasharray="none"';
    return `<polygon${cls} points="${pts}" fill="none" stroke="${ink('groupBox')}" stroke-opacity="${boxOpacity()}" stroke-width="1" ${dash} pointer-events="none"/>`;
  }

  function groupOfSelection() {
    if (!selection || selection.type !== 'shape') return '';
    const shape = findShapeById(selection.id);
    return shape && shape.group ? shape.group : '';
  }

  function overlayBounds() {
    if (!overlayVisible || !overlayItems.length) return null;
    return unionAabb(overlayItems.map((item) => [item.x0, item.x1, item.y0, item.y1, 0, 1]));
  }

  /** AABB → 屏幕矩形（按当前轴模式）。 */
  function aabbRect(aabb) {
    const box = aabbToPlanBox(axisModeId, aabb);
    const x0 = (box.u0 - layout.b[0]) * layout.k + layout.ox;
    const x1 = (box.u1 - layout.b[0]) * layout.k + layout.ox;
    const y0 = (layout.b[3] - box.v1) * layout.k + layout.oy;
    const y1 = (layout.b[3] - box.v0) * layout.k + layout.oy;
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  }

  /** 参考层样式：level.json 的 `view.overlay` 优先，缺省用内置色。 */
  function overlayStyle(item) {
    const base = OVERLAY_STYLE[item.kind] || OVERLAY_STYLE.other;
    const builtin = catColor(base.cat);
    const custom = model && model.view && model.view.overlay
      ? model.view.overlay[item.kind] : null;
    if (!custom) return { stroke: builtin, fill: builtin, fillOpacity: base.fillOpacity, dash: base.dash };
    // 存进关卡的自定义参考层色是数据，按主题压明度后再画（深色主题系数 = 1，原色不动）。
    return { stroke: tune(custom.color), fill: tune(custom.color), fillOpacity: custom.opacity2d, dash: base.dash };
  }

  /** 参考层：矩形铺底 + 文字单独一层；两块都 pointer-events: none，点不到。 */
  function paintOverlay() {
    if (!overlayVisible || !overlayItems.length) return { rects: '', labels: '' };
    const rects = [];
    const labels = [];
    const sorted = overlayItems.slice().sort((a, b) => (OVERLAY_RANK[a.kind] || 9) - (OVERLAY_RANK[b.kind] || 9));
    for (const item of sorted) {
      const style = overlayStyle(item);
      if (item.kind === 'marker') {
        const [sx, sy] = worldToScreen((item.x0 + item.x1) / 2, (item.y0 + item.y1) / 2);
        rects.push(`<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.6" fill="${style.fill}" fill-opacity="0.75"/>`);
        continue;
      }
      const r = aabbRect([item.x0, item.x1, item.y0, item.y1, 0, 1]);
      if (r.w < 1 || r.h < 1) continue;
      const dash = style.dash ? ` stroke-dasharray="${style.dash}"` : '';
      // 圆形 / 不规则形状按真实形状画；矩形与既有组件仍走下面的 <rect>（一字不动）。
      const polyScreen = item.shape === 'polygon' && Array.isArray(item.points) && item.points.length >= 3
        ? item.points.map((p) => worldToScreen(Number(p[0]), Number(p[1])))
        : null;
      if (item.shape === 'ellipse') {
        rects.push(`<ellipse cx="${(r.x + r.w / 2).toFixed(1)}" cy="${(r.y + r.h / 2).toFixed(1)}" `
          + `rx="${(r.w / 2).toFixed(1)}" ry="${(r.h / 2).toFixed(1)}" `
          + `fill="${style.fill}" fill-opacity="${style.fillOpacity}" stroke="${style.stroke}" stroke-opacity="0.5" `
          + `stroke-width="0.9"${dash}/>`);
      } else if (polyScreen) {
        const pts = polyScreen.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
        rects.push(`<polygon points="${pts}" `
          + `fill="${style.fill}" fill-opacity="${style.fillOpacity}" stroke="${style.stroke}" stroke-opacity="0.5" `
          + `stroke-width="0.9"${dash}/>`);
      } else {
        rects.push(`<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" `
          + `fill="${style.fill}" fill-opacity="${style.fillOpacity}" stroke="${style.stroke}" stroke-opacity="0.5" `
          + `stroke-width="0.9"${dash} rx="1"/>`);
      }
      if (!item.label || layout.k < 3) continue;
      // 区域 / 场景块的白盒名字在左上角：参考层文字挪到左下角，别叠在同一个位置。
      const bottom = item.kind === 'area' || item.kind === 'scene';
      const labelY = bottom
        ? Math.max(r.y + 12, r.y + r.h - (item.detail && layout.k > 6 ? 18 : 7))
        : r.y + 12;
      labels.push(`<text class="s2-overlay-label" x="${(r.x + 4).toFixed(1)}" y="${labelY.toFixed(1)}">${esc(item.label)}</text>`);
      if (item.detail && layout.k > 6) {
        labels.push(`<text class="s2-overlay-detail" x="${(r.x + 4).toFixed(1)}" y="${(labelY + 12).toFixed(1)}">${esc(item.detail)}</text>`);
      }
    }
    return {
      rects: `<g class="s2-underlay" pointer-events="none">${rects.join('')}</g>`,
      labels: `<g class="s2-overlay-labels" pointer-events="none">${labels.join('')}</g>`,
    };
  }

    // TASK-052：任务点按 qrole 上色（三色表在 model.js 唯一源），其余占位仍用构建包颜色。
  function markerAttrs(marker) {
    const attrs = marker && marker.attrs;
    return attrs && typeof attrs === 'object' && !Array.isArray(attrs) ? attrs : {};
  }

  // ---- 巡逻轨迹预览（2D 专用；纯展示，不改模型） ----
  function patrolClockNow() {
    if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  /** 每帧按「已播秒数 ÷ 各自周期」采样所有可动画的 encounter 路径；没有模型 / 未开启就清空。 */
  function refreshPatrolSamples() {
    if (!patrolPreviewOn || !model) {
      if (patrolSamples.size) patrolSamples = new Map();
      return;
    }
    const seconds = Math.max(0, (patrolClockNow() - patrolPreviewStart) / 1000);
    const next = new Map();
    for (const marker of model.markers || []) {
      if (!marker || marker.kind !== 'encounter') continue;
      const info = patrolRouteInfo(patrolPointsWithOrigin(marker.path, marker.pos), marker.patrolMode);
      if (!info.animatable) continue;
      const period = patrolPeriodSeconds(info.points, info.mode);
      if (!(period > 0)) continue;
      const sample = samplePatrolRoute(info.points, info.mode, (seconds / period) % 1);
      if (sample) next.set(marker.id, sample);
    }
    patrolSamples = next;
  }

  function stopPatrolFrames() {
    if (patrolFrame) {
      if (patrolFrameKind === 'raf' && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(patrolFrame);
      } else if (patrolFrameKind === 'timer' && typeof clearTimeout === 'function') {
        clearTimeout(patrolFrame);
      }
    }
    patrolFrame = 0;
    patrolFrameKind = '';
  }

  /** 一帧：2D 里正在输入的控件（通道坡度框）留着焦点 —— 这帧不重建 SVG，下一帧照排。 */
  function patrolTick() {
    if (!patrolPreviewOn) return;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const editing = Boolean(active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName || '')
      && svg.contains && svg.contains(active));
    if (!editing) render();
    schedulePatrolFrame();
  }

  /** 自己排下一帧（rAF 优先；没有就退回 ~30fps 的 setTimeout；都没有就不排）。 */
  function schedulePatrolFrame() {
    if (!patrolPreviewOn || patrolFrame) return;
    if (typeof requestAnimationFrame === 'function') {
      patrolFrameKind = 'raf';
      patrolFrame = requestAnimationFrame(() => {
        patrolFrame = 0;
        patrolTick();
      });
      return;
    }
    if (typeof setTimeout === 'function') {
      patrolFrameKind = 'timer';
      patrolFrame = setTimeout(() => {
        patrolFrame = 0;
        patrolTick();
      }, 33);
    }
  }

  /** 路线连线动效：停掉自己排的下一帧。 */
  function stopRouteAnimFrame() {
    if (!routeAnimFrame) return;
    if (routeAnimKind === 'raf' && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(routeAnimFrame);
    else if (routeAnimKind === 'timer' && typeof clearTimeout === 'function') clearTimeout(routeAnimFrame);
    routeAnimFrame = 0;
    routeAnimKind = '';
  }

  /** 路线连线动效一帧：没到头就重画并排下一帧，到头就把动效收掉、按完整画一帧后停。 */
  function routeAnimTick() {
    routeAnimFrame = 0;
    routeAnimKind = '';
    if (!routeAnim) return;
    if (routeAnimProgress(routeAnim, Date.now()) >= 1) {
      routeAnim = null;
      render();
      return;
    }
    render();
    scheduleRouteAnimFrame();
  }

  /** 路线连线动效自己排帧（rAF 优先；没有就退回 ~16ms 定时器；都没有就不排）。 */
  function scheduleRouteAnimFrame() {
    if (!routeAnim || routeAnimFrame) return;
    if (typeof requestAnimationFrame === 'function') {
      routeAnimKind = 'raf';
      routeAnimFrame = requestAnimationFrame(() => routeAnimTick());
      return;
    }
    if (typeof setTimeout === 'function') {
      routeAnimKind = 'timer';
      routeAnimFrame = setTimeout(() => routeAnimTick(), 16);
    }
  }

  /** 光标口径：巡逻选点 / 路线工具 / 量尺 / 武装工具都是十字；预览本身不改光标。 */
  function updateCursor() {
    svg.style.cursor = (patrolPicking || routeTool.active || (measure && measure.on) || tool) ? 'crosshair' : '';
    if (guideNodePick || guideChildPick) svg.style.cursor = 'crosshair';
  }

  /** 巡逻方向小箭头（屏幕坐标；沿 a → b 放在约 55% 处）。 */
  function patrolArrowMarkup(a, b, active, color) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const t = 0.55;
    const cx = a[0] + dx * t;
    const cy = a[1] + dy * t;
    const size = active ? 7.5 : 5.5;
    const half = active ? 3.4 : 2.5;
    const tipX = cx + ux * size;
    const tipY = cy + uy * size;
    const baseX = cx - ux * size * 0.25;
    const baseY = cy - uy * size * 0.25;
    const nx = -uy;
    const ny = ux;
    return '<polygon class="s2-patrol-arrow' + (active ? ' active' : '') + '" points="'
      + tipX.toFixed(1) + ',' + tipY.toFixed(1) + ' '
      + (baseX + nx * half).toFixed(1) + ',' + (baseY + ny * half).toFixed(1) + ' '
      + (baseX - nx * half).toFixed(1) + ',' + (baseY - ny * half).toFixed(1)
      + '" fill="' + color + '"/>';
  }

  /** 往返路线的末端回头标：终点处一对相反方向的小箭头（去 / 回）。 */
  function patrolTurnMarkup(pts, active, color) {
    if (pts.length < 2) return '';
    const end = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    const dx = end[0] - prev[0];
    const dy = end[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const size = active ? 6.5 : 4.5;
    const half = active ? 3.2 : 2.3;
    const chevron = (dir) => {
      const bx = end[0] - ux * dir * 2;
      const by = end[1] - uy * dir * 2;
      return '<polygon class="s2-patrol-turn-arrow" points="'
        + (bx + ux * dir * size).toFixed(1) + ',' + (by + uy * dir * size).toFixed(1) + ' '
        + (bx + nx * half).toFixed(1) + ',' + (by + ny * half).toFixed(1) + ' '
        + (bx - nx * half).toFixed(1) + ',' + (by - ny * half).toFixed(1)
        + '" fill="' + color + '"/>';
    };
    return '<g class="s2-patrol-turn' + (active ? ' active' : '') + '">' + chevron(1) + chevron(-1) + '</g>';
  }

  /** TASK-059：照明设施形状（由类型表驱动、不进占位体体系）：2D 按 size 与 mount 画占地形状。 */
  function paintLights() {
    if (!model || !Array.isArray(model.markers)) return '';
    const parts = [];
    for (const marker of model.markers) {
      if (!marker || marker.kind !== 'light') continue;
      const pos = marker.pos;
      if (!Array.isArray(pos) || pos.length !== 3) continue;
      if (!levelVisible(marker.levelIndex)) continue;
      const info = resolveLight(marker);
      if (!info) continue;
      const [sx, sy] = info.size;
      const rad = (Number(info.rot) || 0) * Math.PI / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const wall = info.mount === 'wall';
      // 地面型以落点为中心；壁挂型原点在墙面上、模型沿 +X 伸出。
      const local = wall
        ? [[0, -sy / 2], [sx, -sy / 2], [sx, sy / 2], [0, sy / 2]]
        : [[-sx / 2, -sy / 2], [sx / 2, -sy / 2], [sx / 2, sy / 2], [-sx / 2, sy / 2]];
      const pts = local.map(([lx, ly]) => worldToScreen(
        pos[0] + lx * cos - ly * sin,
        pos[1] + lx * sin + ly * cos,
      ));
      const color = lightColorHex(info.light.color);
      const d = pts.map((point) => point[0].toFixed(1) + ',' + point[1].toFixed(1)).join(' ');
      parts.push('<g class="s2-light" data-light="' + esc(marker.id) + '" pointer-events="none">');
      parts.push('<polygon points="' + d + '" fill="' + color + '" fill-opacity="0.28" stroke="' + color
        + '" stroke-width="1.4" stroke-opacity="0.95"/>');
      const [fx, fy] = facingVector(info.rot);
      const from = worldToScreen(pos[0], pos[1]);
      const len = Math.max(0.8, Math.min(2.4, Math.max(sx, sy)));
      const to = worldToScreen(pos[0] + fx * len, pos[1] + fy * len);
      parts.push('<line x1="' + from[0].toFixed(1) + '" y1="' + from[1].toFixed(1)
        + '" x2="' + to[0].toFixed(1) + '" y2="' + to[1].toFixed(1)
        + '" stroke="' + color + '" stroke-width="1.6" stroke-opacity="0.9"/>');
      parts.push('</g>');
    }
    return parts.join('');
  }

  /** 引导点的统一颜色：随主题（深色亮 / 浅色深）；描边用画布底色（深色深描边 / 浅色浅描边）。 */
  function guideInk() { return ink('guide') || ink('fg') || 'currentColor'; }
  function guideEdgeInk() { return ink('bg') || 'currentColor'; }
  /** 分类筛选同时管视口：不在当前筛选分类下的引导不画。 */
  function guideVisible(guide) { return guideCategoryMatches(guide, guideFilter); }

  /** 绑定路线节点（guide.nodeId）在 2D 的落点（设计坐标）；未绑定 / 节点不在了返回 null。 */
  function guideBindingTarget(guide) {
    const nodeId = guide && guide.nodeId != null ? String(guide.nodeId) : '';
    if (!nodeId) return null;
    const node = (model.routeNodes || []).find((row) => row && String(row.id || '') === nodeId) || null;
    if (!node || !Number.isFinite(Number(node.x)) || !Number.isFinite(Number(node.y))) return null;
    return [Number(node.x), Number(node.y), Number(node.z) || 0];
  }

  /** 选中一条引导时：从引导点到每个子节点一条连线 + 角色文字；引用型子节点给被引用对象加高亮圈 / 框
   *  （只描边，不盖掉对象本身颜色），独立节点画一个自己的小点；再画引导 → 绑定路线节点的连线。
   *  子节点默认只在选中该引导时标出；总开关打开后所有引导的子节点都标出来。
   *  独立节点的文字常显（不受选中 / 总开关限制）；分类筛选下的引导不画。 */
  function paintGuideLinks(sel) {
    if (!model || !Array.isArray(model.guides) || !model.guides.length) return '';
    const f = (n) => n.toFixed(1);
    const color = guideInk();
    const edge = guideEdgeInk();
    const parts = [];
    for (const guide of model.guides) {
      if (!guide || !Array.isArray(guide.pos) || !guideVisible(guide)) continue;
      const from = worldToScreen(guide.pos[0], guide.pos[1]);
      if (!Number.isFinite(from[0]) || !Number.isFinite(from[1])) continue;
      const active = Boolean(sel && sel.type === 'guide' && sel.id === guide.id);
      const children = Array.isArray(guide.children) ? guide.children : [];
      // 独立节点的文字常显（2D / 3D 一致）。
      for (const child of children) {
        if (!child || child.ref) continue;
        const text = String(child.text || '').trim();
        if (!text) continue;
        const target = guideChildPaintPos(child);
        if (!target) continue;
        const to = worldToScreen(target[0], target[1]);
        if (!Number.isFinite(to[0]) || !Number.isFinite(to[1])) continue;
        parts.push(`<text class="s2-guide-child-text" x="${f(to[0])}" y="${f(to[1] - 9)}" text-anchor="middle" fill="${ink('fg')}" pointer-events="none">${esc(text)}</text>`);
      }
      if (active) {
        const boundTarget = guideBindingTarget(guide);
        if (boundTarget) {
          const to = worldToScreen(boundTarget[0], boundTarget[1]);
          if (Number.isFinite(to[0]) && Number.isFinite(to[1])) {
            parts.push(`<line class="s2-guide-bind-line" x1="${f(from[0])}" y1="${f(from[1])}" x2="${f(to[0])}" y2="${f(to[1])}" stroke="${ink('select') || color}" stroke-width="1.6" stroke-opacity="0.9" stroke-dasharray="2 3" pointer-events="none"/>`);
          }
        }
      }
      if (!(active || guideChildrenOn)) continue;
      for (let i = 0; i < children.length; i += 1) {
        const child = children[i];
        if (!child) continue;
        const target = guideChildPaintPos(child);
        if (!target) continue;
        const to = worldToScreen(target[0], target[1]);
        if (!Number.isFinite(to[0]) || !Number.isFinite(to[1])) continue;
        parts.push(`<line class="s2-guide-link" x1="${f(from[0])}" y1="${f(from[1])}" x2="${f(to[0])}" y2="${f(to[1])}" stroke="${color}" stroke-width="1.4" stroke-opacity="0.9" stroke-dasharray="5 3" pointer-events="none"/>`);
        const mx = (from[0] + to[0]) / 2;
        const my = (from[1] + to[1]) / 2;
        const roleText = guideChildRoleLabel(child);
        if (roleText) {
          parts.push(`<text class="s2-guide-role" x="${f(mx)}" y="${f(my - 4)}" text-anchor="middle" fill="${color}" font-size="10" pointer-events="none">${esc(roleText)}</text>`);
        }
        const ref = child.ref && typeof child.ref === 'object' ? child.ref : null;
        if (ref) {
          if (ref.type === 'marker') {
            parts.push(`<circle class="s2-guide-halo" cx="${f(to[0])}" cy="${f(to[1])}" r="21" fill="none" stroke="${color}" stroke-width="1.6" stroke-dasharray="4 3" pointer-events="none"/>`);
          } else if (ref.type === 'shape') {
            const shape = (model.shapes || []).find((item) => item.id === ref.id) || null;
            if (shape) {
              const r = aabbRect(shape.aabb);
              parts.push(`<rect class="s2-guide-halo" x="${f(r.x - 3)}" y="${f(r.y - 3)}" width="${f(Math.max(1, r.w + 6))}" height="${f(Math.max(1, r.h + 6))}" fill="none" stroke="${color}" stroke-width="1.6" stroke-dasharray="4 3" pointer-events="none"/>`);
            }
          } else if (ref.type === 'water') {
            const body = (model.waterBodies || []).find((item) => item.id === ref.id) || null;
            if (body) {
              const pts = (body.kind === 'river' || body.kind === 'canal') ? body.path : body.polygon;
              const xs = (pts || []).map((p) => Number(p && p[0])).filter(Number.isFinite);
              const ys = (pts || []).map((p) => Number(p && p[1])).filter(Number.isFinite);
              if (xs.length && ys.length) {
                const r = aabbRect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), 0, 1]);
                parts.push(`<rect class="s2-guide-halo" x="${f(r.x - 3)}" y="${f(r.y - 3)}" width="${f(Math.max(1, r.w + 6))}" height="${f(Math.max(1, r.h + 6))}" fill="none" stroke="${color}" stroke-width="1.6" stroke-dasharray="4 3" pointer-events="none"/>`);
              }
            }
          }
        } else if (active) {
          // 独立节点：选中这条引导时可拖（2D 拖点 = setGuideChildPos）；切换总开关带出来的不抢点击。
          parts.push(`<g class="s2-guide-child" data-ref="guide-child:${esc(guideChildRefId(guide.id, i))}">`);
          parts.push(`<circle class="s2-guide-child-hit" cx="${f(to[0])}" cy="${f(to[1])}" r="11" fill="transparent" pointer-events="all"/>`);
          parts.push(`<circle class="s2-guide-child-dot" cx="${f(to[0])}" cy="${f(to[1])}" r="4.6" fill="${color}" stroke="${edge}" stroke-width="1.4" pointer-events="none"/>`);
          parts.push('</g>');
        } else {
          parts.push(`<circle class="s2-guide-child-dot" cx="${f(to[0])}" cy="${f(to[1])}" r="4.6" fill="${color}" stroke="${edge}" stroke-width="1.4" pointer-events="none"/>`);
        }
      }
    }
    if (!parts.length) return '';
    return `<g class="s2-guide-links">${parts.join('')}</g>`;
  }

  /** 引导点：统一颜色的圆点（不再按目的分类着色）；状态用形状：
   *  valid 实心 / pending 实心 + 外圈虚线 / invalid 空心圈；有缺项（guide.problems 非空）才亮红色警告角标。 */
  function paintGuides(sel) {
    if (!model || !Array.isArray(model.guides) || !model.guides.length) return '';
    const parts = [];
    const color = guideInk();
    const edge = guideEdgeInk();
    for (const guide of model.guides) {
      if (!guide || !Array.isArray(guide.pos) || !guideVisible(guide)) continue;
      const s = worldToScreen(guide.pos[0], guide.pos[1]);
      if (!Number.isFinite(s[0]) || !Number.isFinite(s[1])) continue;
      const active = Boolean(sel && sel.type === 'guide' && sel.id === guide.id);
      const shape = guideStateShape(guide);
      const warn = guideHasProblems(guide);
      const z = Number(view.zoom) > 0 ? Number(view.zoom) : 1;
      const r = 9 * z;
      const cx = s[0]; const cy = s[1];
      const f = (n) => n.toFixed(1);
      parts.push(`<g class="s2-guide state-${shape}${active ? ' active' : ''}${warn ? ' has-warn' : ''}" data-ref="guide:${esc(guide.id)}">`);
      parts.push(`<title>${esc(guide.id + ' · ' + (guide.name || '未命名引导') + (warn ? ' · 有缺项' : ''))}</title>`);
      parts.push(`<circle class="s2-guide-hit" cx="${f(cx)}" cy="${f(cy)}" r="${Math.max(14, r + 7)}" fill="transparent" pointer-events="all"/>`);
      if (shape === 'invalid') {
        parts.push(`<circle class="s2-guide-dot is-invalid" cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="none" stroke="${color}" stroke-width="2" pointer-events="none"/>`);
      } else {
        parts.push(`<circle class="s2-guide-dot is-${shape}" cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${color}" stroke="${edge}" stroke-width="1.4" pointer-events="none"/>`);
        if (shape === 'pending') {
          parts.push(`<circle class="s2-guide-ring" cx="${f(cx)}" cy="${f(cy)}" r="${f(r + 4.5)}" fill="none" stroke="${color}" stroke-width="1.3" stroke-dasharray="3 2.5" pointer-events="none"/>`);
        }
      }
      if (warn) {
        parts.push(`<circle class="s2-guide-warn" cx="${f(cx + r * 0.8)}" cy="${f(cy - r * 0.8)}" r="${Math.max(5, r * 0.5)}" fill="${ink('bad')}" stroke="${ink('bg')}" stroke-width="1"/>`);
        parts.push(`<text class="s2-guide-warn-mark" x="${f(cx + r * 0.8)}" y="${f(cy - r * 0.8 + Math.max(3.4, r * 0.33))}" text-anchor="middle" fill="${ink('bg')}" font-size="${Math.max(8, r * 0.7)}" font-weight="700" pointer-events="none">!</text>`);
      }
      if (active) {
        parts.push(`<circle class="s2-guide-active" cx="${f(cx)}" cy="${f(cy)}" r="${f(r + 7)}" fill="none" stroke="${ink('select') || color}" stroke-width="1.3" pointer-events="none"/>`);
      }
      parts.push('</g>');
    }
    return parts.join('');
  }

  /** 2D 标签字号（像素）：与 style.css 的 --fs-sm（12.5px × --fs-scale）同口径，避让估算用。
   *  字号只看 main.js 写在 <html> 行内样式上的 --fs-scale（不读 computedStyle，配色仍只走 canvasPalette）。 */
  function routeLabelFontSize() {
    let scale = 1;
    try {
      const inline = document.documentElement && document.documentElement.style;
      const raw = inline ? parseFloat(inline.getPropertyValue('--fs-scale')) : NaN;
      if (Number.isFinite(raw) && raw > 0) scale = raw;
    } catch { /* 无行内字号时按 100% */ }
    return 12.5 * scale;
  }

  /** 路线（网状图 · 节点 + 线段）：直线发光光带 + 中点圆点 / 箭头 + 起终点环 + 节点两行文字。
   *  线段类型取 model.routeEdges[i].kind（main 已按两端更细的那个算好）；颜色只走调色板。 */
  function paintRoutes(sel) {
    if (!model || !Array.isArray(model.routeNodes) || !model.routeNodes.length) return '';
    const f = (n) => n.toFixed(1);
    const nodes = model.routeNodes.filter((node) => node && Number.isFinite(Number(node.x)) && Number.isFinite(Number(node.y)));
    if (!nodes.length) return '';
    const edges = Array.isArray(model.routeEdges) ? model.routeEdges.filter((edge) => edge && typeof edge === 'object') : [];
    const nodeById = new Map();
    const screenById = new Map();
    for (const node of nodes) {
      const id = String(node.id || '');
      nodeById.set(id, node);
      screenById.set(id, worldToScreen(Number(node.x), Number(node.y)));
    }
    const nodeSelId = sel && sel.type === 'route-node' ? String(sel.id || '') : '';
    const edgeSelId = sel && sel.type === 'route-edge' ? String(sel.id || '') : '';
    const hoverNodeId = hoverContentKey.startsWith('route-node:') ? hoverContentKey.slice('route-node:'.length) : '';
    // 选中的引导如果绑定了路线节点（guide.nodeId）：高亮那个节点和与它相连的线段（只加描边 / 外圈，不改类型颜色）。
    const guideSel = sel && sel.type === 'guide' ? (model.guides || []).find((item) => item && item.id === sel.id) || null : null;
    const boundNodeId = guideSel && guideVisible(guideSel) && guideBindingTarget(guideSel)
      ? String(guideSel.nodeId || '') : '';
    const labelFontSize = routeLabelFontSize();
    const anim = routeAnim;
    const animProgress = anim ? routeAnimProgress(anim, Date.now()) : 1;
    const parts = [];

    // 线段先画（压在节点下面）：两节点之间的直线，不贴地、不采样、不曲线。
    for (const edge of edges) {
      const id = String(edge.id || '');
      const a = nodeById.get(String(edge.a || ''));
      const b = nodeById.get(String(edge.b || ''));
      if (!a || !b) continue;
      const sa = screenById.get(String(a.id || ''));
      const sb = screenById.get(String(b.id || ''));
      if (!sa || !sb) continue;
      const st = routeNodeKindStyle(String(edge.kind || '') || edgeKindOf(a.kind, b.kind));
      const color = ink(st.paletteKey) || ink('fg');
      const active = edgeSelId === id;
      const boundHere = Boolean(boundNodeId && (String(a.id || '') === boundNodeId || String(b.id || '') === boundNodeId));
      const width = st.width2d + (active ? 1.6 : 0);
      const glowWidth = width * 2.8;
      const glowOpacity = st.opacity2d * 0.22;
      const dashAttr = st.dashed ? ' stroke-dasharray="6 5"' : '';
      // 连线动效：只画到 a + (b - a) * progress；播完按完整画。
      let ax = sa[0]; let ay = sa[1]; let bx = sb[0]; let by = sb[1];
      let growing = false;
      if (anim && anim.edgeId === id && animProgress < 1) {
        bx = ax + (bx - ax) * animProgress;
        by = ay + (by - ay) * animProgress;
        growing = true;
      }
      parts.push(`<g class="s2-route-edge kind-${esc(st.tier)}${active ? ' active' : ''}${boundHere ? ' guide-bound' : ''}${st.dashed ? ' dashed' : ''}" data-ref="route-edge:${esc(id)}">`);
      parts.push(`<title>${esc(id)}</title>`);
      if (boundHere) {
        parts.push(`<line class="s2-route-guide-bound" x1="${f(sa[0])}" y1="${f(sa[1])}" x2="${f(sb[0])}" y2="${f(sb[1])}" stroke="${ink('select') || ink('accent')}" stroke-opacity="0.7" stroke-width="${f(width + 5)}" stroke-linecap="round" pointer-events="none"/>`);
      }
      // 透明宽带只接管点击（选线段）；真正的线不拦点击。
      parts.push(`<line class="s2-route-edge-hit" x1="${f(ax)}" y1="${f(ay)}" x2="${f(bx)}" y2="${f(by)}" stroke="transparent" stroke-width="${f(Math.max(12, st.width2d + 8))}" stroke-linecap="round" pointer-events="stroke"/>`);
      // 发光半透明光带：外层宽光晕 + 内芯亮线；特殊类型画虚线（style.dashed）。
      parts.push(`<line class="s2-route-edge-glow" x1="${f(ax)}" y1="${f(ay)}" x2="${f(bx)}" y2="${f(by)}" stroke="${color}" stroke-opacity="${glowOpacity.toFixed(2)}" stroke-width="${f(glowWidth)}" stroke-linecap="round"${dashAttr} pointer-events="none"/>`);
      parts.push(`<line class="s2-route-edge-line" x1="${f(ax)}" y1="${f(ay)}" x2="${f(bx)}" y2="${f(by)}" stroke="${color}" stroke-opacity="${st.opacity2d}" stroke-width="${f(width)}" stroke-linecap="round"${dashAttr} pointer-events="none"/>`);
      // 中点：双向画圆点，单向画箭头（指向 a → b）；生长中先不画。
      const dx = sb[0] - sa[0];
      const dy = sb[1] - sa[1];
      const len = Math.hypot(dx, dy);
      if (!growing && len >= 12 && len > 0) {
        const mx = (sa[0] + sb[0]) / 2;
        const my = (sa[1] + sb[1]) / 2;
        if (edge.oneWay === true) {
          const ux = dx / len;
          const uy = dy / len;
          const px = -uy;
          const py = ux;
          const size = Math.max(5, width * 1.9);
          parts.push(`<polygon class="s2-route-edge-arrow" points="${f(mx + ux * size)},${f(my + uy * size)} ${f(mx - ux * size * 0.6 + px * size * 0.62)},${f(my - uy * size * 0.6 + py * size * 0.62)} ${f(mx - ux * size * 0.6 - px * size * 0.62)},${f(my - uy * size * 0.6 - py * size * 0.62)}" fill="${color}" fill-opacity="${st.opacity2d}" stroke="${ink('bg')}" stroke-width="0.8" pointer-events="none"/>`);
        } else {
          parts.push(`<circle class="s2-route-edge-mid" cx="${f(mx)}" cy="${f(my)}" r="${f(Math.max(2.4, width * 0.62))}" fill="${color}" fill-opacity="${st.opacity2d}" stroke="${ink('bg')}" stroke-width="1" pointer-events="none"/>`);
        }
      }
      parts.push('</g>');
    }

    // 节点：圆点 + 起点绿环 / 终点红环 + 选中 / 引导高亮外圈 + 两行文字（第二行只在选中 / 悬停时画）。
    for (const node of nodes) {
      const id = String(node.id || '');
      const s = screenById.get(id);
      const st = routeNodeKindStyle(node.kind);
      const color = ink(st.paletteKey) || ink('fg');
      const active = nodeSelId === id;
      const hovered = hoverNodeId === id;
      const boundHere = Boolean(boundNodeId && boundNodeId === id);
      const r = st.nodeRadius2d + (active ? 1 : 0);
      parts.push(`<g class="s2-route-node kind-${esc(st.tier)}${active ? ' active' : ''}${hovered ? ' hover' : ''}${boundHere ? ' guide-bound' : ''}" data-ref="route-node:${esc(id)}">`);
      parts.push(`<title>${esc(routeNodeTitle(node) + ' · ' + routeNodeDetail(node))}</title>`);
      parts.push(`<circle class="s2-route-node-hit" cx="${f(s[0])}" cy="${f(s[1])}" r="${f(Math.max(10, st.nodeRadius2d + 6))}" fill="transparent" pointer-events="all"/>`);
      parts.push(`<circle class="s2-route-node-dot" cx="${f(s[0])}" cy="${f(s[1])}" r="${f(r)}" fill="${color}" stroke="${ink('bg')}" stroke-width="1.6" pointer-events="none"/>`);
      if (node.start === true) {
        parts.push(`<circle class="s2-route-start-ring" cx="${f(s[0])}" cy="${f(s[1])}" r="${f(r + 3)}" fill="none" stroke="${ink('ok') || color}" stroke-width="1.8" pointer-events="none"/>`);
      }
      if (node.end === true) {
        parts.push(`<circle class="s2-route-end-ring" cx="${f(s[0])}" cy="${f(s[1])}" r="${f(r + 5.4)}" fill="none" stroke="${ink('bad') || color}" stroke-width="1.8" pointer-events="none"/>`);
      }
      if (boundHere) {
        parts.push(`<circle class="s2-route-guide-node" cx="${f(s[0])}" cy="${f(s[1])}" r="${f(r + 7.8)}" fill="none" stroke="${ink('select') || ink('accent')}" stroke-width="1.8" pointer-events="none"/>`);
      }
      if (active) {
        parts.push(`<circle class="s2-route-node-ring" cx="${f(s[0])}" cy="${f(s[1])}" r="${f(r + 7)}" fill="none" stroke="${ink('select') || color}" stroke-width="1.4" stroke-dasharray="3 2" pointer-events="none"/>`);
      }
      // 文字：第一行 = 节点名称（没名称用 id）；第二行 = 类型 · 起终点 · 情绪词，只在选中 / 悬停时画（密网里不吵）。
      const showDetail = active || hovered;
      const lineH = labelFontSize * 1.15;
      const titleY = s[1] - r - 6 - (showDetail ? lineH : 0);
      parts.push(`<text class="s2-route-node-title" x="${f(s[0])}" y="${f(titleY)}" text-anchor="middle" fill="${ink('fg')}" font-size="${f(labelFontSize)}" pointer-events="none">${esc(routeNodeTitle(node))}</text>`);
      if (showDetail) {
        const detail = routeNodeDetail(node);
        if (detail) {
          parts.push(`<text class="s2-route-node-detail" x="${f(s[0])}" y="${f(s[1] - r - 6)}" text-anchor="middle" fill="${ink('fg2') || ink('fg')}" font-size="${f(labelFontSize * 0.92)}" pointer-events="none">${esc(detail)}</text>`);
        }
      }
      parts.push('</g>');
    }
    return `<g class="s2-routes">${parts.join('')}</g>`;
  }

  /** 标记点：盖在构件之上（点标记优先选中标记）；隐藏层不画，未注册 kind 用兜底色。
   *  图标 / 常驻标签 / 收集合成图标由 marker-art.js 按 markerIconModel 生成（唯一规则源）；
   *  命中垫、朝向箭头、选中虚线圈仍按像素锚点拼在同一个 .s2-marker 组里。 */
  function paintMarkers(sel, setKeys) {
    if (!model || !Array.isArray(model.markers) || !model.markers.length) return '';
    const parts = [];
    for (const marker of model.markers) {
      const pos = marker.pos;
      if (!Array.isArray(pos) || pos.length !== 3) continue;
      if (!levelVisible(marker.levelIndex)) continue;
      // 预览时只让「画在哪」跟着采样点走：z / 归层 / 选中 / 保存仍用原 marker.pos（模型只读）。
      const walking = patrolSamples.get(marker.id) || null;
      const s = walking ? worldToScreen(walking.x, walking.y) : worldToScreen(pos[0], pos[1]);
      const style = markerStyle(marker.kind);
      const active = Boolean((sel && sel.type === 'marker' && sel.id === marker.id) || setKeys.has('marker:' + marker.id));
      if (marker.kind === 'concept') {
        // 白盒概念图：2D 上是一张带缩略图的标记（框住图位可点选，不画普通图标 / 朝向箭头）。
        const spec = conceptMarkerSpec(marker);
        const bubble = model.bubble || { nodes: [] };
        const node = (bubble.nodes || []).find((n) => n && String(n.id) === spec.bubbleId) || null;
        const c = node ? conceptOfNode(node) : null;
        const img = c && c.image ? ((model.conceptImages || {})[c.image] || null) : null;
        const missing = !node || !c || !c.image || Boolean(img && img.error);
        const tw = Math.max(20, Math.min(150, 52 * view.zoom));
        const th = Math.max(16, tw / conceptAspect(img));
        const x0 = s[0] - tw / 2;
        const y0 = s[1] - th / 2;
        const title = node ? (node.label || node.id) : '（气泡已删除）';
        parts.push('<g class="s2-marker s2-concept' + (active ? ' active' : '') + '" data-ref="marker:' + esc(marker.id) + '">');
        parts.push('<title>' + esc('概念图 · ' + title + ' · ' + marker.id) + '</title>');
        parts.push('<rect class="s2-concept-hit" x="' + (x0 - 4).toFixed(1) + '" y="' + (y0 - 4).toFixed(1)
          + '" width="' + (tw + 8).toFixed(1) + '" height="' + (th + 8).toFixed(1) + '" fill="transparent" pointer-events="all"/>');
        if (img && img.dataUrl) {
          parts.push('<image class="s2-concept-img" href="' + img.dataUrl + '" x="' + x0.toFixed(1) + '" y="' + y0.toFixed(1)
            + '" width="' + tw.toFixed(1) + '" height="' + th.toFixed(1) + '" preserveAspectRatio="xMidYMid slice" pointer-events="none"/>');
        } else {
          parts.push('<rect class="s2-concept-empty" x="' + x0.toFixed(1) + '" y="' + y0.toFixed(1)
            + '" width="' + tw.toFixed(1) + '" height="' + th.toFixed(1) + '" pointer-events="none"/>');
          parts.push('<text class="s2-concept-missing" x="' + s[0].toFixed(1) + '" y="' + (s[1] + 4).toFixed(1)
            + '" text-anchor="middle" font-size="12" pointer-events="none">' + esc(missing ? CONCEPT_MISSING_TEXT : '读取中…') + '</text>');
        }
        parts.push('<rect class="s2-concept-frame' + (active ? ' active' : '') + '" x="' + x0.toFixed(1) + '" y="' + y0.toFixed(1)
          + '" width="' + tw.toFixed(1) + '" height="' + th.toFixed(1) + '" fill="none" pointer-events="none"/>');
        if (active) {
          parts.push('<rect class="s2-concept-sel" x="' + (x0 - 4).toFixed(1) + '" y="' + (y0 - 4).toFixed(1)
            + '" width="' + (tw + 8).toFixed(1) + '" height="' + (th + 8).toFixed(1) + '" fill="none" pointer-events="none"/>');
        }
        parts.push('</g>');
        continue;
      }
      // 内容图标跟画布缩放走：缩放哪一档，图标 / 底牌 / 朝向箭头就按同一倍数放大或缩小。
      const art = markerIconArt(markerIconModel(marker), marker, s[0], s[1], {
        active, color: style.color, shape: style.shape, scale: view.zoom,
      });
      const r = art.radius;
      const attrText = Object.entries(art.attrs || {})
        .filter(([, value]) => value != null && value !== '')
        .map(([key, value]) => ' ' + key + '="' + esc(String(value)) + '"').join('');
      parts.push('<g class="s2-marker"' + attrText + ' data-ref="marker:' + esc(marker.id) + '">');
      parts.push('<title>' + esc(marker.id + ' · ' + (marker.kind || '')) + '</title>');
      // 命中垫：框住图标本体 + 3px 底牌 + 1.5px 描边再多留一点；最大档同理。
      const hitR = Math.max(14, r + 7);
      parts.push('<circle class="s2-marker-hit" cx="' + s[0].toFixed(1) + '" cy="' + s[1].toFixed(1) + '" r="' + hitR + '" fill="transparent" pointer-events="all"/>');
      parts.push(art.markup);
      // 朝向箭头：出生点 / 存档点 / 敌人投放点 / NPC。0° 沿设计 +X（随轴模式换算屏幕方向）。
      const facing = markerFacingOf(marker);
      // 箭头从底牌（r + 3，外加描边）外侧起笔，不压在边框上。
      const arrowStart = r + 6 * view.zoom;
      // 预览里敌人朝向跟着当前行走方向（回程时自动反向）；非预览 / 没有朝向的 kind 照旧。
      if (walking && facing != null) {
        const facing = walking.angle;
        parts.push(facingArrowMarkup(s[0], s[1], facing, style.color, arrowStart, active, view.zoom));
      } else if (facing != null) parts.push(facingArrowMarkup(s[0], s[1], facing, style.color, arrowStart, active, view.zoom));
      // 选中可定向的内容标记：在图标外画带双箭头的旋转圈（圈上小圆握点随当前角度走）。
      // 只在单选、没有武装工具 / 量尺 / 路径编辑、没在巡逻预览时出现，免得和那些交互抢指针。
      const rotRing = active && sel && sel.type === 'marker' && sel.id === marker.id
        && selectionSet.length <= 1 && hasMarkerRotateRing(marker.kind) && !isTriggerSummon(marker)
        && !walking && !patrolPreviewOn && !tool && !(measure && measure.on) && !pathDraft && !pathEdit;
      if (active) {
        if (rotRing) {
          parts.push(markerRotateRingMarkup(s[0], s[1], r, ink('accent') || style.color, marker.id, markerRotationOf(marker) || 0));
        } else {
          parts.push('<circle class="s2-marker-active" cx="' + s[0].toFixed(1) + '" cy="' + s[1].toFixed(1) + '" r="' + (r + 6)
            + '" fill="none" stroke="' + (ink('accent') || style.color) + '" stroke-width="1.2" stroke-dasharray="3 2"/>');
        }
      }
      parts.push('</g>');
    }
    return parts.join('');
  }

  /**
   * 内容标记的旋转圈：图标外一圈带双箭头的细环 + 一个随当前角度走的握点。
   * 画成可拖的透明粗环（data-rotate）由 pointerdown 的现有旋转通道接住；键盘 / 角度读数也沿用。
   */
  function markerRotateRingMarkup(cx, cy, r, color, markerId, angleDeg) {
    const R = r + 14;
    const f = (n) => Number(n).toFixed(1);
    const arrows = [];
    for (const deg of [60, 240]) {
      const a = deg * Math.PI / 180;
      const px = cx + R * Math.cos(a);
      const py = cy - R * Math.sin(a);
      // 屏幕坐标（y 向下）里，世界逆时针方向的切线。
      const tx = -Math.sin(a);
      const ty = -Math.cos(a);
      const nx = -ty;
      const ny = tx;
      const tipX = px + tx * 9;
      const tipY = py + ty * 9;
      const bx = px - tx * 2;
      const by = py - ty * 2;
      arrows.push('<polygon points="' + f(tipX) + ',' + f(tipY) + ' '
        + f(bx + nx * 4.4) + ',' + f(by + ny * 4.4) + ' '
        + f(bx - nx * 4.4) + ',' + f(by - ny * 4.4) + '" fill="' + color + '" pointer-events="none"/>');
    }
    const ka = (Number(angleDeg) || 0) * Math.PI / 180;
    const kx = cx + R * Math.cos(ka);
    const ky = cy - R * Math.sin(ka);
    return '<g class="s2-marker-rotate" data-rotate-ring="' + esc(markerId) + '">'
      + '<title>拖动圆圈旋转角度（Shift 按 15° 吸附，拖动中可直接输入角度，Esc 取消）</title>'
      + '<circle class="s2-marker-rotate-ring" cx="' + f(cx) + '" cy="' + f(cy) + '" r="' + f(R)
      + '" fill="none" stroke="' + color + '" stroke-width="1.5" stroke-opacity="0.9" pointer-events="none"/>'
      + arrows.join('')
      + '<circle class="s2-marker-rotate-grip" cx="' + f(kx) + '" cy="' + f(ky) + '" r="4.2" fill="var(--canvas-bg)" stroke="'
      + color + '" stroke-width="2" pointer-events="none"/>'
      + '<circle class="s2-marker-rotate-hit" data-rotate="1" data-ref="marker:' + esc(markerId) + '" cx="' + f(cx)
      + '" cy="' + f(cy) + '" r="' + f(R) + '" fill="none" stroke="transparent" stroke-width="16" pointer-events="stroke"/>'
      + '</g>';
  }

  /** 标记朝向箭头（px）：从标记中心外沿出发、箭头尖沿朝向；0° = 设计 +X、逆时针为正。 */
  function facingArrowMarkup(cx, cy, facing, color, startPx, active, zoomScale = 1) {
    const [dx, dy] = facingVector(facing);
    const [du, dv] = planProject(axisModeId, [dx, dy]);
    const norm = Math.hypot(du, dv) || 1;
    const ux = du / norm;
    const uy = -dv / norm;
    const z = Number(zoomScale) > 0 ? Number(zoomScale) : 1;
    const strokeW = (active ? 2.4 : 1.8) * z;
    const total = startPx + (active ? 23 : 19) * z;
    const tipX = cx + ux * total;
    const tipY = cy + uy * total;
    const head = (active ? 8.5 : 7.5) * z;
    const half = (active ? 4.4 : 3.8) * z;
    const neckX = tipX - ux * head;
    const neckY = tipY - uy * head;
    const shaftX = tipX - ux * (head - z);
    const shaftY = tipY - uy * (head - z);
    const nx = -uy;
    const ny = ux;
    const f = (n) => n.toFixed(1);
    return '<g class="s2-facing" pointer-events="none">'
      + '<line x1="' + f(cx + ux * startPx) + '" y1="' + f(cy + uy * startPx)
      + '" x2="' + f(shaftX) + '" y2="' + f(shaftY)
      + '" stroke="' + color + '" stroke-width="' + strokeW + '" stroke-linecap="round"/>'
      + '<polygon points="' + f(tipX) + ',' + f(tipY) + ' '
      + f(neckX + nx * half) + ',' + f(neckY + ny * half) + ' '
      + f(neckX - nx * half) + ',' + f(neckY - ny * half)
      + '" fill="' + color + '"/></g>';
  }

  /** 怪物组 2D 外轮廓：选中组内任意一只时，沿全体成员图标外围留固定间距画一条平滑闭合曲线。
   *  跨房、相距远也仍是一个整体；只是认组，不代表范围。3D 不画这个轮廓。 */
  function paintMonsterGroupOutlines(sel) {
    if (!model || !sel || sel.type !== 'marker') return '';
    const selected = (model.markers || []).find((marker) => marker && marker.id === sel.id) || null;
    if (!selected || !isMonsterMarker(selected) || !selected.group) return '';
    const members = (model.markers || []).filter((marker) => marker && isMonsterMarker(marker)
      && marker.group === selected.group);
    if (!members.length) return '';
    const pts = members.map((marker) => worldToScreen(marker.pos[0], marker.pos[1]));
    const zoom = Number(view.zoom) || 1;
    const hull = groupOutlineScreenPoints(pts, 12 * zoom, 10 * zoom);
    if (hull.length < 3) return '';
    const color = ink('accent') || markerStyle('encounter').color;
    return '<path class="s2-monster-group-outline" data-group-id="' + esc(selected.group)
      + '" d="' + esc(smoothClosedPath(hull)) + '" fill="' + color + '" fill-opacity="0.04" stroke="' + color
      + '" stroke-width="2" stroke-linejoin="round" pointer-events="none"/>';
  }

  /** 占位体积（TASK-044 §6.6）：圆柱画圆、盒 / 锥画矩形；点体积任意处都选中对应标记。
   *  朝向箭头在 paintMarkers 里统一画（四类标记共用，不再按占位体积重复画）。
   *  整块可点（pointer-events="all"）：命中由体积自己的 <g> 接管，点进体积里就落到这个标记，
   *  不再按轮廓细分（这是 TASK-044 主脑已接受的行为，改注释不改实现）。 */
  function paintPlaceholders(sel, setKeys) {
    if (!model || !Array.isArray(model.placeholders) || !model.placeholders.length) return '';
    const parts = [];
    for (const ph of model.placeholders) {
      // 批 5 六类由 paintBatch5 画（扇形 / 圆环 / 体积），这里不再画一遍占位盒，
      // 也不会用「整块可点」的命中垫挡住盒里的构件（TASK-044 第 1 轮退回点）。
      if (BATCH5_KINDS.includes(ph.klass)) continue;
      const pos = ph.pos;
      if (!Array.isArray(pos) || pos.length !== 3) continue;
      const size = Array.isArray(ph.size) && ph.size.length === 3 ? ph.size.map(Number) : [1, 1, 2];
      const w = Math.max(size[0] || 0, 0.2);
      const d = Math.max(size[1] || 0, 0.2);
      const r = aabbRect([pos[0] - w / 2, pos[0] + w / 2, pos[1] - d / 2, pos[1] + d / 2, 0, 1]);
      if (r.w < 0.5 && r.h < 0.5) continue;
      const marker = (model.markers || []).find((m) => m.id === ph.id) || null;
      const phAttrs = markerAttrs(marker);
      const active = Boolean((sel && sel.type === 'marker' && sel.id === ph.id)
        || (setKeys && setKeys.has('marker:' + ph.id)));
      const questTint = marker && marker.kind === 'quest' ? QUEST_ROLE_COLOR[phAttrs.qrole] : null;
      const color = questTint || ph.color || ink('text');
      // 机关模型（已入册）：不画方盒，画同一份网格投影出的俯视轮廓；朝向绕落点转。
      const mref = marker ? modelRefOf(marker) : null;
      const entry = mref && model.modelById ? model.modelById[mref.modelId] : null;
      const top = entry && entry.topData;
      if (top && Array.isArray(top.triangles) && top.triangles.length && Array.isArray(top.convexHull)) {
        const yaw = (Number(mref.yaw) || 0) * Math.PI / 180;
        const cos = Math.cos(yaw);
        const sin = Math.sin(yaw);
        const toScreen = (lx, ly) => {
          const wx = Number(pos[0]) + cos * Number(lx) - sin * Number(ly);
          const wy = Number(pos[1]) + sin * Number(lx) + cos * Number(ly);
          return worldToScreen(wx, wy);
        };
        const d = top.triangles.map((tri) => tri.map((pt, i) => {
          const [sx, sy] = toScreen(pt[0], pt[1]);
          return (i === 0 ? 'M' : 'L') + sx.toFixed(1) + ' ' + sy.toFixed(1);
        }).join('') + 'Z').join('');
        const hull = top.convexHull.map((pt, i) => {
          const [sx, sy] = toScreen(pt[0], pt[1]);
          return (i === 0 ? 'M' : 'L') + sx.toFixed(1) + ' ' + sy.toFixed(1);
        }).join('') + 'Z';
        parts.push('<g class="s2-ph s2-model" data-ref="marker:' + esc(ph.id) + '" pointer-events="all">');
        parts.push('<path d="' + d + '" fill="' + color + '" fill-opacity="0.3" stroke="none"/>');
        parts.push('<path d="' + hull + '" fill="none" stroke="' + color
          + '" stroke-opacity="0.95" stroke-width="' + (active ? 2 : 1.1) + '" stroke-linejoin="round"/>');
        parts.push('</g>');
        continue;
      }
      // 整体可点选（§6.6：占位体积可点选），点体积任意处都落到对应标记
      parts.push('<g class="s2-ph" data-ref="marker:' + esc(ph.id) + '" pointer-events="all">');
      const sw = active ? 2 : 1.1;
      if (ph.shape === 'cylinder') {
        parts.push('<ellipse cx="' + (r.x + r.w / 2).toFixed(1) + '" cy="' + (r.y + r.h / 2).toFixed(1)
          + '" rx="' + (r.w / 2).toFixed(1) + '" ry="' + (r.h / 2).toFixed(1)
          + '" fill="' + color + '" fill-opacity="0.16" stroke="' + color + '" stroke-opacity="0.9" stroke-width="' + sw + '"/>');
      } else if (ph.shape === 'cone') {
        parts.push('<polygon points="' + (r.x + r.w / 2).toFixed(1) + ',' + r.y.toFixed(1) + ' '
          + (r.x + r.w).toFixed(1) + ',' + (r.y + r.h).toFixed(1) + ' '
          + r.x.toFixed(1) + ',' + (r.y + r.h).toFixed(1)
          + '" fill="' + color + '" fill-opacity="0.16" stroke="' + color + '" stroke-opacity="0.9" stroke-width="' + sw + '"/>');
      } else {
        parts.push('<rect x="' + r.x.toFixed(1) + '" y="' + r.y.toFixed(1) + '" width="' + Math.max(r.w, 1).toFixed(1)
          + '" height="' + Math.max(r.h, 1).toFixed(1) + '" fill="' + color + '" fill-opacity="0.16" stroke="'
          + color + '" stroke-opacity="0.9" stroke-width="' + sw + '" rx="1"/>');
      }
      // NPC（TASK-052）：交互半径圈（attrs.radius，cm → m）。朝向箭头由 paintMarkers 统一画。
      if (marker && marker.kind === 'npc' && Number.isFinite(Number(phAttrs.radius)) && Number(phAttrs.radius) > 0) {
        const radM = Number(phAttrs.radius) / 100;
        const ring = aabbRect([pos[0] - radM, pos[0] + radM, pos[1] - radM, pos[1] + radM, 0, 1]);
        parts.push('<ellipse cx="' + (ring.x + ring.w / 2).toFixed(1) + '" cy="' + (ring.y + ring.h / 2).toFixed(1)
          + '" rx="' + Math.max(ring.w / 2, 0.5).toFixed(1) + '" ry="' + Math.max(ring.h / 2, 0.5).toFixed(1)
          + '" fill="none" stroke="' + color + '" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="4 3"'
          + ' pointer-events="none"/>');
      }
      parts.push('</g>');
    }
    return parts.join('');
  }

  /** 落点配对的可交互门工具（type: 'mechdoor'）；普通机关落点返回 null。 */
  function mechDoorToolOfPlacement(placement) {
    if (!placement || !placement.doorToolId) return null;
    const tools = model && Array.isArray(model.tools) ? model.tools : [];
    const tool = tools.find((item) => item && item.id === placement.doorToolId);
    return tool && tool.type === 'mechdoor' ? tool : null;
  }

  /**
   * 可交互门（2026-12-31 批次②b，照效果图）：不物化门板，2D 直接按门洞尺寸画一条实心亮琥珀细条
   * （长 = 洞口宽、厚 = 宿主墙厚），再在洞口一侧画一条白色虚线示意开门方向。
   * 点选走配对那处机关落点（data-ref="proto:<落点 id>"）：点它就选中落点、右栏出「可交互门」面板。
   */
  function paintMechDoors(sel) {
    const tools = model && Array.isArray(model.tools) ? model.tools : [];
    const doors = tools.filter((tool) => tool && tool.type === 'mechdoor');
    if (!doors.length) return '';
    const barColor = ink('mechdoor');
    const openColor = ink('mechdoorOpen') || ink('fg');
    const placements = model && model.prototypes && Array.isArray(model.prototypes.placements)
      ? model.prototypes.placements : [];
    const outline = doors.map((door) => {
      const c = Array.isArray(door.center) ? door.center : [];
      const cx = Number(c[0]); const cy = Number(c[1]);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) return '';
      const w = Math.max(0.2, Number(door.width) || 0);
      // 厚度 = 宿主墙厚（效果图里门条和墙一样厚）；door.thickness 是门板厚（params.doorThickness），不拿来画洞口。
      const th = Math.max(0.05, mechDoorWallThickness(door, model));
      const alongX = String(door.axis || 'x') !== 'y';
      const corners = alongX
        ? [[cx - w / 2, cy - th / 2], [cx + w / 2, cy - th / 2], [cx + w / 2, cy + th / 2], [cx - w / 2, cy + th / 2]]
        : [[cx - th / 2, cy - w / 2], [cx + th / 2, cy - w / 2], [cx + th / 2, cy + w / 2], [cx - th / 2, cy + w / 2]];
      const pts = corners.map(([wx, wy]) => {
        const s = worldToScreen(wx, wy);
        return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
      }).join(' ');
      // 开门方向虚线：从洞口一端沿垂直墙方向伸向宿主内部（房间 / 自定义房间 / 通道；长度 = 洞口宽；
      // 独立墙没有内部，保持固定一侧；左开 / 右开第三批再做）。
      const openSign = mechDoorOpenSign(door, model);
      const hx = alongX ? cx + w / 2 : cx;
      const hy = alongX ? cy : cy + w / 2;
      const dx = alongX ? 0 : w * openSign;
      const dy = alongX ? w * openSign : 0;
      const a = worldToScreen(hx, hy);
      const b = worldToScreen(hx + dx, hy + dy);
      const placement = placements.find((p) => p && (p.id === door.placementId || p.doorToolId === door.id)) || null;
      const pid = placement ? String(placement.id) : '';
      const active = Boolean(pid && sel && sel.type === 'proto' && sel.id === pid);
      const refAttr = pid ? ` data-placement="${esc(pid)}" data-ref="proto:${esc(pid)}"` : '';
      return `<g class="s2-mech-door${active ? ' active' : ''}"${refAttr}>`
        + `<polygon class="s2-mech-door-bar" points="${pts}" fill="${barColor}" fill-opacity="1" stroke="${barColor}" stroke-opacity="0.95" stroke-width="${active ? 2 : 0.8}" pointer-events="all"/>`
        + `<path class="s2-mech-door-open" d="M ${a[0].toFixed(1)} ${a[1].toFixed(1)} L ${b[0].toFixed(1)} ${b[1].toFixed(1)}" fill="none" stroke="${openColor}" stroke-opacity="0.95" stroke-width="1.2" stroke-dasharray="4 3" pointer-events="none"/></g>`;
    }).join('');
    return outline;
  }

  /** 原型工坊：本关摆放的工程副本，只读轮廓（不可抢选旧内容）；有俯视尺寸就按尺寸画，没有就 1m 方框。 */
  function paintPrototypePlacements(sel) {
    const list = model && model.prototypes && Array.isArray(model.prototypes.placements) ? model.prototypes.placements : [];
    if (!list.length) return '';
    const color = ink('accent');
    const outline = list.map((p) => {
      if (!p || !Array.isArray(p.pos) || p.pos.length < 2) return '';
      const copy = model.protoById && model.protoById[p.copyId] ? model.protoById[p.copyId] : null;
      const top = copy && copy.topData ? copy.topData : null;
      const size = top && Array.isArray(top.size) ? top.size.map(Number) : null;
      // 可交互门的落点框按门洞宽高画（长 = 洞口宽、厚 = 宿主墙厚），不再套副本俯视 202×20 的外框。
      const doorTool = mechDoorToolOfPlacement(p);
      const w = doorTool ? Math.max(0.2, Number(doorTool.width) || 0)
        : Math.max(0.2, Number((size && size[0]) || 1));
      const d = doorTool ? Math.max(0.05, mechDoorWallThickness(doorTool, model))
        : Math.max(0.2, Number((size && size[1]) || 1));
      const yaw = (Number(p.yaw) || 0) * Math.PI / 180;
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([lx, ly]) => {
        const wx = Number(p.pos[0]) + cos * lx - sin * ly;
        const wy = Number(p.pos[1]) + sin * lx + cos * ly;
        const [sx, sy] = worldToScreen(wx, wy);
        return `${sx.toFixed(1)},${sy.toFixed(1)}`;
      }).join(' ');
      const [tx, ty] = worldToScreen(Number(p.pos[0]), Number(p.pos[1]));
      const active = sel && sel.type === 'proto' && sel.id === p.id;
      return `<g class="s2-proto-placement${active ? ' active' : ''}" data-placement="${esc(p.id)}" data-ref="proto:${esc(p.id)}" pointer-events="all">`
        + `<polygon points="${pts}" fill="${color}" fill-opacity="${active ? 0.24 : 0.14}" stroke="${color}" stroke-opacity="0.9" stroke-width="${active ? 2.2 : 1.2}" stroke-dasharray="5 3"/></g>`;
    }).join('');
    // 机关线 · 控制关系（2026-12-20）：红色移动箭头，从控制者指向被控者；选中任一端时更醒目。
    const byId = new Map(list.filter((p) => p && p.id).map((p) => [String(p.id), p]));
    const controlInk = ink('bad') || ink('accent');
    const arrows = [];
    for (const p of list) {
      if (!p || !Array.isArray(p.controls) || !Array.isArray(p.pos)) continue;
      for (const targetId of p.controls) {
        const q = byId.get(String(targetId));
        if (!q || !Array.isArray(q.pos)) continue;
        const [sx, sy] = worldToScreen(Number(p.pos[0]), Number(p.pos[1]));
        const [tx, ty] = worldToScreen(Number(q.pos[0]), Number(q.pos[1]));
        const dx = tx - sx; const dy = ty - sy; const len = Math.hypot(dx, dy);
        if (!(len > 2)) continue;
        const ux = dx / len; const uy = dy / len;
        const bx = tx - ux * 12; const by = ty - uy * 12;
        const active = sel && sel.type === 'proto' && (sel.id === p.id || sel.id === q.id);
        arrows.push(`<line class="s2-proto-control" x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="${controlInk}" stroke-width="${active ? 2.6 : 1.6}" stroke-opacity="${active ? 0.95 : 0.55}" stroke-dasharray="7 5" pointer-events="none"><animate attributeName="stroke-dashoffset" from="12" to="0" dur="0.7s" repeatCount="indefinite"/></line>`
          + `<polygon class="s2-proto-control-head" points="${tx.toFixed(1)},${ty.toFixed(1)} ${(tx - ux * 11 - uy * 5).toFixed(1)},${(ty - uy * 11 + ux * 5).toFixed(1)} ${(tx - ux * 11 + uy * 5).toFixed(1)},${(ty - uy * 11 - ux * 5).toFixed(1)}" fill="${controlInk}" fill-opacity="${active ? 0.95 : 0.65}" pointer-events="none"/>`);
      }
    }
    return outline + arrows.join('');
  }

  /** 遭遇（TASK-044 §6.6）：触发盒虚线 + 警戒实线圆 / 脱战虚线圆 + 巡逻折线 + 落点波次标签。 */
  function paintEncounters(sel) {
    if (!model) return '';
    const parts = [];
    const encounters = Array.isArray(model.encounters) ? model.encounters : [];
    for (const encounter of encounters) {
      const box = encounter.triggerBox || { center: [0, 0, 0], size: [0, 0, 0] };
      const c = Array.isArray(box.center) ? box.center.map(Number) : [0, 0, 0];
      const s = Array.isArray(box.size) ? box.size.map(Number) : [0, 0, 0];
      const active = Boolean(sel && sel.type === 'encounter' && sel.id === encounter.id);
      const color = catColor('marker') || ink('accent');
      const circle = (radius, dash) => {
        const rr = aabbRect([c[0] - radius, c[0] + radius, c[1] - radius, c[1] + radius, 0, 1]);
        return '<ellipse cx="' + (rr.x + rr.w / 2).toFixed(1) + '" cy="' + (rr.y + rr.h / 2).toFixed(1)
          + '" rx="' + (rr.w / 2).toFixed(1) + '" ry="' + (rr.h / 2).toFixed(1) + '" fill="none" stroke="' + color
          + '" stroke-opacity="0.75" stroke-width="1.1"' + (dash ? ' stroke-dasharray="5 4"' : '') + '/>';
      };
      if (encounter.leashRadius) parts.push(circle(encounter.leashRadius, true));
      if (encounter.alertRadius) parts.push(circle(encounter.alertRadius, false));
      if (s.every((v) => v > 0)) {
        const rb = aabbRect([c[0] - s[0] / 2, c[0] + s[0] / 2, c[1] - s[1] / 2, c[1] + s[1] / 2, 0, 1]);
        // 只接管轮廓的命中（pointer-events="stroke" 的透明加粗描边带）；盒内部不拦截——
        // 盒里的构件 / 标记照常可点，整场遭遇靠点边框抓起（TASK-044 第 2 轮退回点）。
        parts.push('<g class="s2-encounter" data-ref="encounter:' + esc(encounter.id) + '" pointer-events="none">');
        parts.push('<rect x="' + rb.x.toFixed(1) + '" y="' + rb.y.toFixed(1) + '" width="' + Math.max(rb.w, 1).toFixed(1)
          + '" height="' + Math.max(rb.h, 1).toFixed(1)
          + '" fill="none" stroke="transparent" stroke-width="10" pointer-events="stroke"/>');
        parts.push('<rect x="' + rb.x.toFixed(1) + '" y="' + rb.y.toFixed(1) + '" width="' + Math.max(rb.w, 1).toFixed(1)
          + '" height="' + Math.max(rb.h, 1).toFixed(1) + '" fill="none" stroke="' + color
          + '" stroke-opacity="' + (active ? 1 : 0.9) + '" stroke-width="' + (active ? 2.2 : 1.4)
          + '" stroke-dasharray="6 3" pointer-events="none" rx="1"/>');
        parts.push('</g>');
      }
    }
    // 巡逻线 + 航点号 + 波次标签：落点自己带的 path / wave（与 encounter 归属无关，没挂遭遇也画）
    for (const marker of model.markers || []) {
      if (marker.kind !== 'encounter') continue;
      const active = Boolean(sel && sel.type === 'marker' && sel.id === marker.id);
      const path = patrolPointsWithOrigin(marker.path, marker.pos);
      const mode = normalizePatrolMode(marker.patrolMode);
      const routeColor = active ? (ink('accent') || catColor('marker')) : catColor('marker');
      if (path.length >= 2) {
        const pts = path.map((p) => worldToScreen(p[0], p[1]));
        // loop：折线回到首点（闭合段也在同一条 polyline 里）；pingpong：开放折线（不画闭合段）。
        const drawn = mode === 'loop' ? pts.concat([pts[0]]) : pts;
        const ptsText = drawn.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
        parts.push('<g class="s2-patrol-route' + (active ? ' active' : '') + '" data-patrol-id="' + esc(marker.id)
          + '" data-patrol-mode="' + mode + '" pointer-events="none">');
        parts.push('<polyline points="' + ptsText + '" class="s2-patrol-line ' + mode + (active ? ' active' : '')
          + '" fill="none" stroke="' + routeColor + '" stroke-linejoin="round"/>');
        for (const leg of patrolLegs(path, mode)) {
          const a = worldToScreen(leg.a[0], leg.a[1]);
          const b = worldToScreen(leg.b[0], leg.b[1]);
          if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 14) continue;
          parts.push(patrolArrowMarkup(a, b, active, routeColor));
        }
        if (mode === 'pingpong') parts.push(patrolTurnMarkup(pts, active, routeColor));
        parts.push('</g>');
      }
      // 航点圆点 + 数字：≥2 点的路线一直标；只有 1 个点（正在编排）时只在选中时标出来。
      if (path.length && (active || path.length >= 2)) {
        for (let i = 0; i < path.length; i += 1) {
          const p = worldToScreen(path[i][0], path[i][1]);
          const on = ink('bg');
          parts.push('<g class="s2-patrol-point' + (active ? ' active' : '') + '" data-patrol-id="' + esc(marker.id)
            + '" data-patrol-index="' + i + '" pointer-events="none">');
          parts.push('<circle class="s2-patrol-point-dot" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1)
            + '" r="' + (active ? 7 : 5.5) + '" fill="' + on + '" stroke="' + routeColor + '"/>');
          parts.push('<text class="s2-patrol-point-no" x="' + p[0].toFixed(1) + '" y="' + (p[1] + 3).toFixed(1)
            + '" text-anchor="middle">' + (i + 1) + '</text>');
          parts.push('</g>');
        }
      }
      if (active) {
        // 选中时的模式 / 提示字：放在最后一个航点上方（单点时提示还差一个）。
        const labelPt = path.length ? worldToScreen(path[path.length - 1][0], path[path.length - 1][1]) : null;
        if (labelPt) {
          const label = mode === 'loop' ? '循环' : '往返';
          parts.push('<text class="s2-patrol-mode-label" x="' + (labelPt[0] + 10).toFixed(1) + '" y="'
            + (labelPt[1] - 9).toFixed(1) + '" pointer-events="none">' + esc(label) + '</text>');
          if (path.length === 1) {
            parts.push('<text class="s2-patrol-hint-label" x="' + (labelPt[0] + 10).toFixed(1) + '" y="'
              + (labelPt[1] + 5).toFixed(1) + '" pointer-events="none">还差 1 个航点</text>');
          }
        }
      }
    }
    return parts.join('');
  }

  /** 批 5（TASK-053 §6.1–6.5）：潜行视野锥 / 听觉圈 / 遮挡件 / 演出点 / 镜头 / 音频圈 / 雾区。
   *  除了盒体的「透明描边带」可以点中，**其余一律 pointer-events="none"**：
   *  盒里的构件 / 标记照常可点（TASK-044 第 1 轮退回点，别再犯）。 */
  function paintBatch5(sel) {
    if (!model || !Array.isArray(model.markers)) return '';
    const parts = [];
    const isActive = (id) => Boolean(sel && sel.type === 'marker' && sel.id === id);
    const label = (x, y, text, color) => '<text class="s2-label" x="' + (x + 7).toFixed(1) + '" y="' + (y - 6).toFixed(1)
      + '" pointer-events="none" fill="' + color + '">' + esc(text) + '</text>';
    for (const marker of model.markers) {
      const kind = marker.kind;
      // 与 paintMarkers 同口径：标记点本身不按楼层隐藏，批 5 的标注跟着标记一起画
      if (!Array.isArray(marker.pos)) continue;
      const color = markerStyle(kind).color;
      const active = isActive(marker.id);
      const sw = active ? 2 : 1.2;
      if (kind === 'cutscene') {
        const info = cutsceneInfo(marker);
        if (!info) continue;
        const p = worldToScreen(info.cx, info.cy);
        parts.push('<g class="s2-cutscene" data-ref="marker:' + esc(marker.id) + '" pointer-events="none">');
        const r = 9;
        parts.push('<rect x="' + (p[0] - r).toFixed(1) + '" y="' + (p[1] - r).toFixed(1) + '" width="' + (r * 2) + '" height="' + (r * 2)
          + '" fill="' + color + '" fill-opacity="0.18" stroke="' + color + '" stroke-width="' + sw + '" rx="2"/>');
        parts.push('</g>');
        continue;
      }
      if (kind === 'camera') {
        const cam = cameraRay(marker);
        if (!cam) continue;
        const p = worldToScreen(cam.cx, cam.cy);
        const t = worldToScreen(cam.tip[0], cam.tip[1]);
        parts.push('<g class="s2-camera" data-ref="marker:' + esc(marker.id) + '" pointer-events="none">');
        // 朝向：固定 3 米的示意方向线 + 端点（臂长 / 俯仰 / 净空参数已删）
        parts.push('<line x1="' + p[0].toFixed(1) + '" y1="' + p[1].toFixed(1) + '" x2="' + t[0].toFixed(1) + '" y2="' + t[1].toFixed(1)
          + '" stroke="' + color + '" stroke-width="' + (sw + 0.4) + '" stroke-opacity="0.95"/>');
        parts.push('<circle cx="' + t[0].toFixed(1) + '" cy="' + t[1].toFixed(1) + '" r="2.6" fill="' + color + '"/>');
        parts.push('</g>');
        continue;
      }
      if (kind === 'audio') {
        const ring = audioRing(marker);
        if (!ring) continue;
        parts.push('<g class="s2-audio" data-ref="marker:' + esc(marker.id) + '" pointer-events="none">');
        if (!ring.global) {
          const rr = aabbRect([ring.cx - ring.r, ring.cx + ring.r, ring.cy - ring.r, ring.cy + ring.r, 0, 1]);
          // 音频圈：实线圆（与听觉的虚线圆区分），颜色按类型
          parts.push('<ellipse class="s2-audio-ring" cx="' + (rr.x + rr.w / 2).toFixed(1) + '" cy="' + (rr.y + rr.h / 2).toFixed(1)
            + '" rx="' + Math.max(rr.w / 2, 0.5).toFixed(1) + '" ry="' + Math.max(rr.h / 2, 0.5).toFixed(1)
            + '" fill="' + ring.color + '" fill-opacity="0.05" stroke="' + ring.color
            + '" stroke-opacity="0.8" stroke-width="1.1"/>');
        }
        parts.push('</g>');
        continue;
      }
    }
    return parts.join('');
  }

  /** 水域（TASK-062）：2D 画不透明蓝色水面；河 / 渠按 width 画带状多边形（不是细线），池 / 海按 polygon。
   *  预览层（model.preview）用生成结果的 waterGeometry / waterfalls 替换水，并用虚线描边区分；预览永远不改文档。 */
  function paintWaterBodies(sel) {
    if (!model) return '';
    const preview = model.preview || null;
    const bodies = Array.isArray(model.waterBodies) ? model.waterBodies : [];
    const parts = [];
    const screenPoints = (points) => (Array.isArray(points) ? points : [])
      .filter((p) => Array.isArray(p) && p.length >= 2)
      .map((p) => worldToScreen(Number(p[0]), Number(p[1])));
    const polygonSvg = (pts, opts = {}) => {
      const screen = pts.map((p) => worldToScreen(Number(p[0]), Number(p[1])));
      if (screen.length < 3) return '';
      const text = screen.map((s) => `${s[0].toFixed(1)},${s[1].toFixed(1)}`).join(' ');
      const dashed = Boolean(opts.dashed);
      const stroke = dashed ? WATERFALL_COLOR : WATER_COLOR;
      const dash = dashed ? ' stroke-dasharray="6 4"' : '';
      const sw = opts.active ? 2.4 : 1.2;
      return `<polygon class="${opts.cls || 's2-water'}" points="${text}" fill="${WATER_COLOR}" fill-opacity="1" stroke="${stroke}" stroke-opacity="1" stroke-width="${sw}"${dash}/>`;
    };
    const waterfallSvg = (path, index, width, dashed, point) => {
      if (!Array.isArray(path) || index < 0 || index + 1 >= path.length) return '';
      const a = path[index];
      const b = path[index + 1];
      const ax = Number(a[0]);
      const ay = Number(a[1]);
      const bx = Number(b[0]);
      const by = Number(b[1]);
      const len = Math.hypot(bx - ax, by - ay);
      if (!(len > 1e-6)) return '';
      const at = waterFallPointOf({ point }, a, b);   // TASK-063：竖条画在落点；缺 point 回退中点
      const cx = at[0];
      const cy = at[1];
      const half = Math.max(0.2, (Number(width) > 0 ? Number(width) : DEFAULT_WATER_WIDTH) / 2);
      const px = (-(by - ay) / len) * half;
      const py = ((bx - ax) / len) * half;
      const p1 = worldToScreen(cx + px, cy + py);
      const p2 = worldToScreen(cx - px, cy - py);
      const dash = dashed ? ' stroke-dasharray="5 3"' : '';
      return `<line class="s2-waterfall" x1="${p1[0].toFixed(1)}" y1="${p1[1].toFixed(1)}" x2="${p2[0].toFixed(1)}" y2="${p2[1].toFixed(1)}" stroke="${WATERFALL_COLOR}" stroke-opacity="1" stroke-width="3.2" stroke-linecap="round"${dash} pointer-events="none"/>`;
    };
    if (preview) {
      const geometry = preview.waterGeometry && typeof preview.waterGeometry === 'object' ? preview.waterGeometry : {};
      const falls = Array.isArray(preview.waterfalls) ? preview.waterfalls : [];
      for (const body of bodies) {
        const entry = geometry[body.id];
        if (!entry) continue;
        const kind = String(entry.kind || body.kind || '');
        const isLine = kind === 'river' || kind === 'canal';
        const inner = [];
        if (isLine) {
          const paths = Array.isArray(entry.paths) ? entry.paths : [];
          const width = Number(body.width) > 0 ? Number(body.width) : 0;
          for (const path of paths) {
            const ring = width > 0 ? waterBandOutline(path, width) : null;
            const svg = ring ? polygonSvg(ring, { dashed: true }) : '';
            if (svg) inner.push(svg);
          }
          const used = new Set();
          for (const path of paths) {
            for (let i = 0; i < path.length - 1; i += 1) {
              const diff = Math.abs(Number(path[i][2]) - Number(path[i + 1][2]));
              if (!(diff > WATERFALL_DROP_THRESHOLD + 1e-9)) continue;
              const hit = falls.find((f, idx) => !used.has(idx) && f.waterBodyId === body.id
                && Number(f.atPoint) === i && Math.abs(Number(f.drop) - diff) < 1e-3);
              if (!hit) continue;
              used.add(falls.indexOf(hit));
              const bar = waterfallSvg(path, i, hit.width, true, hit.point);
              if (bar) inner.push(bar);
            }
          }
        } else {
          for (const poly of (Array.isArray(entry.polygons) ? entry.polygons : [])) {
            const svg = polygonSvg(poly, { dashed: true });
            if (svg) inner.push(svg);
          }
        }
        if (inner.length) parts.push(`<g class="s2-water-body preview" pointer-events="none">${inner.join('')}</g>`);
      }
      return parts.join('');
    }
    for (const body of bodies) {
      const isLine = body.kind === 'river' || body.kind === 'canal';
      const active = Boolean(sel && sel.type === 'water' && sel.id === body.id);
      const inner = [];
      if (isLine) {
        const path = Array.isArray(body.path) ? body.path : [];
        const width = Number(body.width);
        if (path.length >= 2 && Number.isFinite(width) && width > 0) {
          const ring = waterBandOutline(path, width);
          const svg = ring ? polygonSvg(ring, { active }) : '';
          if (svg) inner.push(svg);
          for (const fall of waterFallRecordsFromPaths(body.id, [path], width)) {
            const bar = waterfallSvg(path, fall.atPoint, fall.width, false, fall.point);
            if (bar) inner.push(bar);
          }
        }
      } else {
        const polygon = Array.isArray(body.polygon) ? body.polygon : [];
        if (polygon.length >= 3) {
          const svg = polygonSvg(polygon, { active });
          if (svg) inner.push(svg);
        }
      }
      if (inner.length) {
        // 水域编辑入口隐藏：只读预览，不可点选（没有 data-ref、不接鼠标事件）。
        parts.push(`<g class="s2-water-body${active ? ' on' : ''}" pointer-events="none">${inner.join('')}</g>`);
      }
    }
    return parts.join('');
  }

  /** 2D 水域路径点手柄（只在 2D 做；3D 无顶点手柄）：河 / 渠 path，池 / 海 polygon（闭合）。 */
  function paintWaterHandles() {
    // 水域编辑入口隐藏：不再画路径点手柄（只读预览）。
    return '';
  }

  /** 触发区（TASK-051 §7.2-B3）：虚线体积框 + 到目标的连线。
   *  命中只走轮廓：盒体组 pointer-events="none"，只有一条透明加粗描边（pointer-events="stroke"）接管点击，
   *  盒内部的构件 / 标记照常可点（TASK-044 第 1 轮退回过的同一个坑，别再踩）。 */
  function paintTriggerZones(sel) {
    if (!model) return '';
    const zones = Array.isArray(model.triggerZones) ? model.triggerZones : [];
    if (!zones.length) return '';
    const parts = [];
    const color = catColor('trigger') || catColor('marker') || ink('accent');
    // 连线用模型里的标记与触发区解析目标（show / audio 是预留类型，不画线）
    const docLike = { birdseye: { markers: model.markers || [] }, triggerZones: zones };
    for (const zone of zones) {
      const zoneSelected = Boolean(sel && sel.type === 'trigger-zone' && sel.id === zone.id);
      const selectedMarkerId = sel && sel.type === 'marker' ? sel.id : '';
      for (const link of zoneLinks(docLike, zone)) {
        if (link.type === 'summon' && !zoneSelected && link.ref !== selectedMarkerId) continue;
        const p0 = worldToScreen(link.from[0], link.from[1]);
        const p1 = worldToScreen(link.to[0], link.to[1]);
        parts.push('<line class="s2-trigger-link" x1="' + p0[0].toFixed(1) + '" y1="' + p0[1].toFixed(1)
          + '" x2="' + p1[0].toFixed(1) + '" y2="' + p1[1].toFixed(1) + '" stroke="' + color
          + '" stroke-opacity="0.55" stroke-width="1.1" stroke-dasharray="2 3" pointer-events="none"/>');
      }
    }
    for (const zone of zones) {
      const center = zone.box.center;
      const size = zone.box.size;
      if (!size.every((v) => v > 0)) continue;
      const active = Boolean(sel && sel.type === 'trigger-zone' && sel.id === zone.id);
      const rb = aabbRect([center[0] - size[0] / 2, center[0] + size[0] / 2,
        center[1] - size[1] / 2, center[1] + size[1] / 2, 0, 1]);
      parts.push('<g class="s2-trigger-zone" data-ref="trigger-zone:' + esc(zone.id) + '" pointer-events="none">');
      parts.push('<rect x="' + rb.x.toFixed(1) + '" y="' + rb.y.toFixed(1) + '" width="' + Math.max(rb.w, 1).toFixed(1)
        + '" height="' + Math.max(rb.h, 1).toFixed(1)
        + '" fill="none" stroke="transparent" stroke-width="10" pointer-events="stroke"/>');
      parts.push('<rect x="' + rb.x.toFixed(1) + '" y="' + rb.y.toFixed(1) + '" width="' + Math.max(rb.w, 1).toFixed(1)
        + '" height="' + Math.max(rb.h, 1).toFixed(1) + '" fill="none" stroke="' + color
        + '" stroke-opacity="' + (active ? 1 : 0.9) + '" stroke-width="' + (active ? 2.2 : 1.4)
        + '" stroke-dasharray="2 3" pointer-events="none" rx="1"/>');
      parts.push('</g>');
    }
    return parts.join('');
  }

  /** 拖框预览：门 / 窗 / 墙按实际长条，其余就是拖框；只画一层虚线够看。 */
  function paintCreatePreview() {
    if (!createDrag || !tool) return '';
    if (createDrag.cut) {
      const target = createDrag.cut.target;
      const rad = (Number(target.yaw) || 0) * (Math.PI / 180);
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      if (target.plane === 'mountain') {
        // 山体缺口（3b-3a）：拖框是平面里的轴对齐矩形（夹到山体 aabb 的平面范围）。
        const halfL = target.length / 2;
        const halfD = target.depth / 2;
        const clampX = (v) => Math.max(target.center[0] - halfL, Math.min(target.center[0] + halfL, v));
        const clampY = (v) => Math.max(target.center[1] - halfD, Math.min(target.center[1] + halfD, v));
        const x0 = Math.min(clampX(createDrag.cut.startX), clampX(createDrag.cur[0]));
        const x1 = Math.max(clampX(createDrag.cut.startX), clampX(createDrag.cur[0]));
        const y0 = Math.min(clampY(createDrag.cut.startY), clampY(createDrag.cur[1]));
        const y1 = Math.max(clampY(createDrag.cut.startY), clampY(createDrag.cur[1]));
        const width = x1 - x0;
        const depth = y1 - y0;
        if (width < 1e-6 || depth < 1e-6) return '';
        const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([px, py]) => worldToScreen(px, py));
        const xs = corners.map((c) => c[0]);
        const ys = corners.map((c) => c[1]);
        const tint = ink('accent');
        return `<g class="s2-create-preview" pointer-events="none">`
          + `<polygon points="${corners.map((c) => `${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(' ')}" fill="${tint}" fill-opacity="0.12" stroke="${tint}" stroke-opacity="0.95" stroke-width="1.4" stroke-dasharray="5 3"/>`
          + `<text class="s2-label" x="${(Math.max(...xs) + 6).toFixed(1)}" y="${(Math.min(...ys) - 6).toFixed(1)}">${esc(`缺口 ${width.toFixed(1)} × ${depth.toFixed(1)} m`)}</text>`
          + '</g>';
      }
      if (target.plane === 'floor') {
        const vx = -uy;
        const vy = ux;
        const along = Math.max(-target.length / 2, Math.min(target.length / 2,
          (createDrag.cur[0] - target.center[0]) * ux + (createDrag.cur[1] - target.center[1]) * uy));
        const down = Math.max(-target.depth / 2, Math.min(target.depth / 2,
          (createDrag.cur[0] - target.center[0]) * vx + (createDrag.cur[1] - target.center[1]) * vy));
        const startAlong = createDrag.cut.startAlong;
        const startDown = createDrag.cut.startDown;
        const width = Math.min(target.length, Math.abs(along - startAlong));
        const depth = Math.min(target.depth, Math.abs(down - startDown));
        if (width < 1e-6 || depth < 1e-6) return '';
        const midA = (startAlong + along) / 2;
        const midD = (startDown + down) / 2;
        const cx = target.center[0] + ux * midA + vx * midD;
        const cy = target.center[1] + uy * midA + vy * midD;
        const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([su, sv]) => worldToScreen(
          cx + (ux * su * width / 2) + (vx * sv * depth / 2),
          cy + (uy * su * width / 2) + (vy * sv * depth / 2),
        ));
        const tint = ink('accent');
        return `<g class="s2-create-preview" pointer-events="none">`
          + `<polygon points="${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}" fill="${tint}" fill-opacity="0.12" stroke="${tint}" stroke-opacity="0.95" stroke-width="1.4" stroke-dasharray="5 3"/>`
          + `<text class="s2-label" x="${(Math.max(...pts.map((p) => p[0])) + 6).toFixed(1)}" y="${(Math.min(...pts.map((p) => p[1])) - 6).toFixed(1)}">${esc(`剔除 ${width.toFixed(1)} × ${depth.toFixed(1)} m`)}</text>`
          + '</g>';
      }
      const raw = (createDrag.cur[0] - target.center[0]) * ux
        + (createDrag.cur[1] - target.center[1]) * uy;
      const startAlong = createDrag.cut.startAlong;
      const along = Math.max(-target.length / 2, Math.min(target.length / 2, raw));
      if (Math.abs(along - startAlong) < 1e-6) return '';
      const width = Math.max(CUT_MIN_SIZE, Math.min(target.length, Math.abs(along - startAlong)));
      let mid = (startAlong + along) / 2;
      mid = Math.max(-target.length / 2 + width / 2, Math.min(target.length / 2 - width / 2, mid));
      const height = Math.min(CUT_DEFAULT_HEIGHT, target.height);
      const wx = target.center[0] + ux * mid;
      const wy = target.center[1] + uy * mid;
      const a = worldToScreen(wx - ux * width / 2, wy - uy * width / 2);
      const b = worldToScreen(wx + ux * width / 2, wy + uy * width / 2);
      const tint = ink('accent');
      return `<g class="s2-create-preview" pointer-events="none">`
        + `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${tint}" stroke-opacity="0.95" stroke-width="3" stroke-dasharray="5 3" stroke-linecap="round"/>`
        + `<text class="s2-label" x="${(Math.max(a[0], b[0]) + 6).toFixed(1)}" y="${(Math.min(a[1], b[1]) - 6).toFixed(1)}">${esc(`宽 ${width.toFixed(1)} m · 高 ${height.toFixed(1)} m`)}</text>`
        + '</g>';
    }
    const dx = createDrag.cur[0] - createDrag.start[0];
    const dy = createDrag.cur[1] - createDrag.start[1];
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return '';
    const direction = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    const raw = {
      x0: Math.min(createDrag.start[0], createDrag.cur[0]),
      x1: Math.max(createDrag.start[0], createDrag.cur[0]),
      y0: Math.min(createDrag.start[1], createDrag.cur[1]),
      y1: Math.max(createDrag.start[1], createDrag.cur[1]),
    };
    const preview = previewFootprint(tool.id, raw, direction, { doorWidth: tool.previewWidth });
    const r = aabbRect([preview.x0, preview.x1, preview.y0, preview.y1, 0, 1]);
    const w = Math.max(0, preview.x1 - preview.x0);
    const h = Math.max(0, preview.y1 - preview.y0);
    // 装饰落点：有承托面就贴上去，没有也能放（2026-12-12 起不再画红拒绝）
    const probe = tool.decor && callbacks.groundProbe ? callbacks.groundProbe(preview) : null;
    const tint = ink('accent');
    const label = `${w.toFixed(1)} × ${h.toFixed(1)} m${tool.decor && !(probe && probe.ok) ? ' · 没有地面，不挂载' : ''}`;
    return `<g class="s2-create-preview" pointer-events="none">`
      + `<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${Math.max(r.w, 1).toFixed(1)}" height="${Math.max(r.h, 1).toFixed(1)}" `
      + `fill="${tint}" fill-opacity="0.12" stroke="${tint}" stroke-opacity="0.95" stroke-width="1.2" stroke-dasharray="5 3" rx="1"/>`
      + `<text class="s2-label" x="${(r.x + r.w + 4).toFixed(1)}" y="${(r.y + 10).toFixed(1)}">${esc(label)}</text>`
      + '</g>';
  }

  /** 工具记录的路径点数组：通道存在 path，自定义房间 / 自定义平台只写 polygon（§6.3 不加 path 别名）。 */
  function toolPathPoints(toolRec) {
    if (!toolRec) return null;
    const points = (toolRec.type === 'polyroom' || toolRec.type === 'polyplatform' || toolRec.type === 'mountain') ? toolRec.polygon : toolRec.path;
    return Array.isArray(points) && points.length >= 2 ? points : null;
  }

  /** 选中通道 / 自定义房间时画路径手柄：端点（方块）+ 每段中点（菱形）；只读之外的编辑入口。 */
  function paintPathHandles() {
    if (!model || tool || !selection || selection.type !== 'shape') return '';
    const shape = model.shapes.find((item) => item.id === selection.id);
    const toolRec = shape && shape.tool ? (model.tools || []).find((item) => item.id === shape.tool) : null;
    const closed = Boolean(toolRec && (toolRec.type === 'polyroom' || toolRec.type === 'polyplatform' || toolRec.type === 'mountain'));
    const isStair = Boolean(toolRec && toolRec.type === 'stair');
    const pathPoints = toolPathPoints(toolRec);
    if (!pathPoints || (!closed && toolRec.type !== 'corridor' && !isStair)) return '';
    const parts = ['<g class="s2-path-handles">'];
    const pts = pathPoints.map((p) => worldToScreen(p[0], p[1]));
    const n = pathPoints.length;
    for (let i = 0; i < n; i += 1) {
      // 楼梯的每个拐点都要能拖（多段）；通道 / 桥仍只给首尾手柄，中间拖动走段中点。
      if (!closed && !isStair && i !== 0 && i !== n - 1) continue;
      const [x, y] = pts[i];
      parts.push(`<rect class="s2-path-handle" data-path-kind="point" data-path-index="${i}" `
        + `x="${(x - 5).toFixed(1)}" y="${(y - 5).toFixed(1)}" width="10" height="10" rx="2" `
        + `fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.8" style="cursor:move"/>`);
    }
    // 楼梯只有起点 / 终点两个手柄（没有「拖段」或加减拐点）；通道 / 自定义轮廓照旧有段手柄。
    if (!closed && !isStair) {
      const segEnd = n - 1;
      for (let i = 0; i < segEnd; i += 1) {
        const j = (i + 1) % n;
        const mx = (pts[i][0] + pts[j][0]) / 2;
        const my = (pts[i][1] + pts[j][1]) / 2;
        parts.push(`<rect class="s2-path-handle" data-path-kind="segment" data-path-index="${i}" `
          + `x="${(mx - 5).toFixed(1)}" y="${(my - 5).toFixed(1)}" width="10" height="10" rx="1" `
          + `transform="rotate(45 ${mx.toFixed(1)} ${my.toFixed(1)})" `
          + `fill="${ink('bg')}" stroke="${catColor('component')}" stroke-width="1.6" style="cursor:crosshair"/>`);
      }
    }
    // 山体（闭合区域，3b-2）：每条边中点一个菱形「加点」手柄（含首尾相接的末边）；
    // 每个顶点旁一个「－」删点手柄（至少保留 3 个点，少了由主控拒绝并给中文提示）。
    if (closed && toolRec.type === 'mountain') {
      for (let i = 0; i < n; i += 1) {
        const j = (i + 1) % n;
        const mx = (pts[i][0] + pts[j][0]) / 2;
        const my = (pts[i][1] + pts[j][1]) / 2;
        parts.push(`<g class="s2-path-add" data-path-kind="insert" data-path-index="${i}" style="cursor:copy">`
          + `<rect x="${(mx - 7).toFixed(1)}" y="${(my - 7).toFixed(1)}" width="14" height="14" rx="1" `
          + `transform="rotate(45 ${mx.toFixed(1)} ${my.toFixed(1)})" `
          + `fill="${ink('bg')}" stroke="${catColor('component')}" stroke-width="1.6"/>`
          + '<title>在这条边中点加一个顶点</title></g>');
      }
      for (let i = 0; i < n; i += 1) {
        // 「－」放在顶点右下方 14 px：不压住顶点方块（拖点仍点得中）。
        const cx = pts[i][0] + 14;
        const cy = pts[i][1] + 14;
        parts.push(`<g class="s2-path-del" data-path-kind="remove" data-path-index="${i}" style="cursor:pointer">`
          + `<rect x="${(cx - 9).toFixed(1)}" y="${(cy - 9).toFixed(1)}" width="18" height="18" fill="transparent"/>`
          + `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="${ink('bg')}" stroke="${ink('bad')}" stroke-width="1.4"/>`
          + `<path d="M ${(cx - 3).toFixed(1)} ${cy.toFixed(1)} H ${(cx + 3).toFixed(1)}" stroke="${ink('bad')}" stroke-width="1.4" fill="none"/>`
          + '<title>删掉这个顶点（至少保留 3 个点）</title></g>');
      }
    }
    // 通道：段中点外侧一个「＋」加点、每个中间拐点旁一个「－」删点（PLAN §10.3.3）。
    // 段中点原来的菱形还留给「整段侧移」，所以「＋」沿法线挪开 20 px，不抢同一个点。
    if (!closed && toolRec.type === 'corridor') {
      for (let i = 0; i < n - 1; i += 1) {
        const dx = pts[i + 1][0] - pts[i][0];
        const dy = pts[i + 1][1] - pts[i][1];
        const len = Math.hypot(dx, dy) || 1;
        const cx = (pts[i][0] + pts[i + 1][0]) / 2 + (-dy / len) * 20;
        const cy = (pts[i][1] + pts[i + 1][1]) / 2 + (dx / len) * 20;
        parts.push(`<g class="s2-path-add" data-path-kind="insert" data-path-index="${i}" style="cursor:copy">`
          + `<rect x="${(cx - 9).toFixed(1)}" y="${(cy - 9).toFixed(1)}" width="18" height="18" fill="transparent"/>`
          + `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="${ink('bg')}" stroke="${catColor('component')}" stroke-width="1.4"/>`
          + `<path d="M ${(cx - 3.5).toFixed(1)} ${cy.toFixed(1)} H ${(cx + 3.5).toFixed(1)} M ${cx.toFixed(1)} ${(cy - 3.5).toFixed(1)} V ${(cy + 3.5).toFixed(1)}" stroke="${catColor('component')}" stroke-width="1.4" fill="none"/>`
          + '</g>');
      }
      for (let i = 1; i < n - 1; i += 1) {
        // 「－」放在拐点右下方：段中点的坡度输入框（foreignObject）在段中点上方偏右，
        // 放在上方会被输入框挡住点不到（2026-12-11 实测）。右下这一侧没有其它手柄。
        const cx = pts[i][0] + 14;
        const cy = pts[i][1] + 14;
        parts.push(`<g class="s2-path-del" data-path-kind="remove" data-path-index="${i}" style="cursor:pointer">`
          + `<rect x="${(cx - 9).toFixed(1)}" y="${(cy - 9).toFixed(1)}" width="18" height="18" fill="transparent"/>`
          + `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="${ink('bg')}" stroke="${ink('bad')}" stroke-width="1.4"/>`
          + `<path d="M ${(cx - 3).toFixed(1)} ${cy.toFixed(1)} H ${(cx + 3).toFixed(1)}" stroke="${ink('bad')}" stroke-width="1.4" fill="none"/>`
          + '</g>');
      }
    }
    parts.push('</g>');
    return parts.join('');
  }

  /** 起草期的坡度框：只给「最后一段」一个；提交后改草稿点并立刻重画（不碰 state.doc、不进撤销栈）。 */
  function paintDraftSlopeInput() {
    if (!pathDraft || pathDraft.points.length < 2) return '';
    const index = pathDraft.points.length - 2;
    const a = pathDraft.points[index];
    const b = pathDraft.points[index + 1];
    const slope = segmentSlope(a, b);
    const [ax, ay] = worldToScreen(a[0], a[1]);
    const [bx, by] = worldToScreen(b[0], b[1]);
    const x = ((ax + bx) / 2 + 12).toFixed(1);
    const y = ((ay + by) / 2 - 32).toFixed(1);
    return '<g class="s2-slopes">'
      + `<foreignObject class="s2-slope" data-slope-draft="1" data-slope-index="${index}" `
      + `x="${x}" y="${y}" width="184" height="24">`
      + '<div class="s2-slope-body">'
      + `<input type="number" class="s2-slope-input" data-slope-kind="angle" data-slope-index="${index}" step="0.5" value="${slope.angleDeg.toFixed(1)}" title="本段坡度角度（°）：正上坡、负下坡，上限 ±44°"/>`
      + '<span class="s2-slope-unit">°</span>'
      + `<input type="number" class="s2-slope-input" data-slope-kind="rise" data-slope-index="${index}" step="0.05" value="${slope.rise.toFixed(2)}" title="本段爬升高度（米）"/>`
      + '<span class="s2-slope-unit">m</span>'
      + '</div></foreignObject></g>';
  }

  /** 起草期提交坡度：数据改动全在本视图（草稿点），失败时草稿原样，提示交给主控。 */
  function submitDraftSlope(index, input) {
    if (!pathDraft) return;
    const out = applySegmentSlope(pathDraft.points, index, input);
    if (out.ok) pathDraft.points = out.path;
    render();
    if (callbacks.onDraftSlope) callbacks.onDraftSlope(index, input, out);
  }

  /** 选中通道时，在每段中点旁画两个互斥坡度输入框（角度 ° / 爬升 m）；值按当前路径现场算，不缓存。 */
  function paintSlopeInputs() {
    // 工具武装 / 正在起草：只出起草期的「最后一段」那一组。
    if (tool || pathDraft) return paintDraftSlopeInput();
    if (!model || !selection || selection.type !== 'shape') return '';
    const shape = model.shapes.find((item) => item.id === selection.id);
    const toolRec = shape && shape.tool ? (model.tools || []).find((item) => item.id === shape.tool) : null;
    if (!toolRec || toolRec.type !== 'corridor') return '';
    const pathPoints = toolPathPoints(toolRec);
    if (!pathPoints) return '';
    const parts = ['<g class="s2-slopes">'];
    for (let i = 0; i < pathPoints.length - 1; i += 1) {
      const slope = segmentSlope(pathPoints[i], pathPoints[i + 1]);
      const [ax, ay] = worldToScreen(pathPoints[i][0], pathPoints[i][1]);
      const [bx, by] = worldToScreen(pathPoints[i + 1][0], pathPoints[i + 1][1]);
      // 段中点菱形手柄是 10×10 旋转 45°（对角约 14 px），框底要抬到中点上方 32 px 才不压手柄。
      const x = ((ax + bx) / 2 + 12).toFixed(1);
      const y = ((ay + by) / 2 - 32).toFixed(1);
      parts.push(
        `<foreignObject class="s2-slope" data-tool-id="${esc(toolRec.id)}" data-slope-index="${i}" `
        + `x="${x}" y="${y}" width="184" height="24">`
        + '<div class="s2-slope-body">'
        + `<input type="number" class="s2-slope-input" data-slope-kind="angle" data-slope-index="${i}" step="0.5" value="${slope.angleDeg.toFixed(1)}" title="坡度角度（°）：正上坡、负下坡，上限 ±44°"/>`
        + '<span class="s2-slope-unit">°</span>'
        + `<input type="number" class="s2-slope-input" data-slope-kind="rise" data-slope-index="${i}" step="0.05" value="${slope.rise.toFixed(2)}" title="这一段爬升高度（米）"/>`
        + '<span class="s2-slope-unit">m</span>'
        + '</div></foreignObject>'
      );
    }
    parts.push('</g>');
    return parts.length > 2 ? parts.join('') : '';
  }

  /** 画布内坡度输入框：同段两框互斥（focus 时禁用另一个）、只认 change 提交、其余事件隔离。 */
  function wireSlopeInputs() {
    for (const input of svg.querySelectorAll('.s2-slope-input')) {
      const wrap = input.closest('.s2-slope');
      const index = Number(input.getAttribute('data-slope-index'));
      const kind = input.getAttribute('data-slope-kind');
      const isDraft = Boolean(wrap && wrap.getAttribute('data-slope-draft'));
      const partner = wrap
        ? wrap.querySelector(`.s2-slope-input[data-slope-kind="${kind === 'angle' ? 'rise' : 'angle'}"]`)
        : null;
      for (const type of ['pointerdown', 'pointerup', 'click', 'dblclick', 'keyup']) {
        input.addEventListener(type, (event) => event.stopPropagation());
      }
      input.addEventListener('focus', () => { if (partner) partner.disabled = true; });
      input.addEventListener('blur', () => { if (partner) partner.disabled = false; });
      input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          input.blur();
          render();
          return;
        }
        // 起草期必须吃掉 Enter：主控的全局 Enter 不判焦点，会直接把折线收工。
        if (isDraft && event.key === 'Enter') {
          event.preventDefault();
          input.blur();
        }
      });
      input.addEventListener('change', (event) => {
        event.stopPropagation();
        if (!wrap) return;
        const slopeInput = { kind, value: Number(input.value) };
        if (isDraft) { submitDraftSlope(index, slopeInput); return; }
        if (!callbacks.onSegmentSlope) return;
        callbacks.onSegmentSlope(wrap.getAttribute('data-tool-id'), index, slopeInput);
      });
    }
  }

  function paintPathDraft() {
    if (!pathDraft || !pathDraft.points.length) return '';
    const closed = Boolean(tool && tool.closed);
    const pts = pathDraft.points.map((p) => worldToScreen(p[0], p[1]));
    const last = pts[pts.length - 1];
    const hover = pathDraft.hover ? worldToScreen(pathDraft.hover[0], pathDraft.hover[1]) : null;
    const path = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const parts = ['<g class="s2-path-preview" pointer-events="none">'];
    // 宽度带：画「建出来会是什么样」（外沿 = 净宽/2 + 墙厚，拐角交于外斜接点）。
    const bandHalf = tool && Number(tool.pathHalf) > 0 ? Number(tool.pathHalf) : 0;
    if (bandHalf) {
      const world = pathDraft.points.map((p) => [p[0], p[1]]);
      if (pathDraft.hover) world.push([pathDraft.hover[0], pathDraft.hover[1]]);
      const ring = mitredBandOutline(world, bandHalf);
      if (ring) {
        const ringPts = ring.map(([wx, wy]) => {
          const [sx, sy] = worldToScreen(wx, wy);
          return sx.toFixed(1) + ',' + sy.toFixed(1);
        }).join(' ');
        parts.push('<polygon class="s2-path-band" points="' + ringPts + '"/>');
      }
    }
    if (pts.length > 1) {
      parts.push(`<polyline points="${path}" fill="none" stroke="${ink('accent')}" stroke-width="2" stroke-opacity="0.95" stroke-linejoin="round"/>`);
    }
    if (closed && pts.length >= 3) {
      // 闭合边：最后一点直接连回起点（任意角度都行，不做拉正）。
      const first = pts[0];
      parts.push(`<line x1="${last[0].toFixed(1)}" y1="${last[1].toFixed(1)}" x2="${first[0].toFixed(1)}" y2="${first[1].toFixed(1)}" stroke="${ink('accent')}" stroke-width="1.4" stroke-opacity="0.85" stroke-dasharray="6 4"/>`);
    }
    if (hover && pathDraft.points.length) {
      parts.push(`<line x1="${last[0].toFixed(1)}" y1="${last[1].toFixed(1)}" x2="${hover[0].toFixed(1)}" y2="${hover[1].toFixed(1)}" stroke="${ink('accent')}" stroke-width="1.2" stroke-opacity="0.75" stroke-dasharray="5 4"/>`);
    }
    for (let i = 0; i < pts.length; i += 1) {
      parts.push(`<circle cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="${i === 0 ? 4 : 3}" fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.6"/>`);
    }
    const labelAt = hover || last;
    parts.push(`<text class="s2-label" x="${(labelAt[0] + 8).toFixed(1)}" y="${(labelAt[1] - 8).toFixed(1)}">${closed ? '双击 / Enter 闭合 · Esc 取消' : '双击 / Enter 完成 · Esc 取消'}</text>`);
    parts.push('</g>');
    return parts.join('');
  }

  /** 完成折线：至少 2 个点才回调；不管成功与否都清草稿，工具保持武装。 */
  function finishPath() {
    if (!pathDraft) return false;
    // 第三分量是相对起点的累计爬升，交给主控再叠加统一基准面 z（TASK-036 §6.1）。
    const points = pathDraft.points.map((p) => [p[0], p[1], Number.isFinite(Number(p[2])) ? Number(p[2]) : 0]);
    // 起点高度：第一点点中的构件给的绝对 z（没点中 = null，主控照老规矩用这一层地面）。
    const rawStart = pathDraft.baseZ;
    const startZ = rawStart == null || !Number.isFinite(Number(rawStart)) ? null : Number(rawStart);
    // 两端点中的宿主（房间 / 平台）：新建后优先按它们连（端点联通，2026-12-13）。
    const startHost = pathDraft.startHost || '';
    const endHost = pathDraft.endHost || '';
    // 楼梯终点落在一块更高的平台 / 地面上（含被地板剔除挖出的洞口）：取最高那块台面的顶标高，
    // 让最后一级台阶与平台齐平。2D 起点没点中能站面（startZ = null）时照旧不自动对高。
    let endZ = null;
    if (tool && tool.id === 'stair' && points.length >= 2 && startZ != null) {
      const end = points[points.length - 1];
      let top = null;
      for (const shape of (model && model.shapes) || []) {
        const hit = shapeGroundTopAt(shape, end);
        if (!hit || !Number.isFinite(hit.z) || !(hit.z > startZ + 0.05)) continue;
        if (top == null || hit.z > top) top = hit.z;
      }
      const cutTop = floorCutTopAt(model && model.tools, end[0], end[1]);
      if (cutTop != null && cutTop > startZ + 0.05 && (top == null || cutTop > top)) top = cutTop;
      endZ = top;
    }
    pathDraft = null;
    render();
    if (points.length < 2) return false;
    const direction = Math.abs(points[1][0] - points[0][0]) >= Math.abs(points[1][1] - points[0][1]) ? 'x' : 'y';
    const closed = Boolean(tool && tool.closed);
    if (callbacks.onCreate) callbacks.onCreate({ tool: tool ? tool.id : 'corridor', path: points, direction, click: false, closed, startZ, startHost, endHost, endZ });
    return true;
  }

  function cancelPath() {
    if (!pathDraft) return false;
    pathDraft = null;
    render();
    return true;
  }

  /** 选中集合的并集包围盒（工具按整组）。没东西可量返回 null。 */
  function selectionUnionAabb() {
    if (!model || !selectionSet.length) return null;
    let box = null;
    for (const ref of selectionSet) {
      let aabb = null;
      if (ref.type === 'group') aabb = groupAabbOf(ref.id);
      else if (ref.type === 'shape') {
        const shape = model.shapes.find((item) => item.id === ref.id);
        aabb = shape ? (shape.group ? groupAabbOf(shape.group) : shape.aabb) : null;
      } else if (ref.type === 'water') {
        const body = (model.waterBodies || []).find((item) => item.id === ref.id);
        aabb = body ? waterBodyBox(body) : null;
      }
      if (aabb) box = box ? unionAabb([box, aabb]) : aabb.slice();
    }
    return box;
  }

  // ---- 旋转（2026-12-13）：框角外侧的旋转热区 + 鼠标旁角度框 ----
  // 口径：转的是真实几何；显示框按构件自身方向摆（转过角度的矩形就是斜框），
  // 其余构件 / 多选按世界包围盒。拖动中按住 Shift 按 15° 吸附；拖动中直接敲数字可精确输入，
  // 回车提交、Esc 取消；松手也算提交（没动过就什么都不留）。角度框是页面浮层，不画进 SVG。

  const ROTATE_TOOL_TYPES = new Set([
    'room', 'platform', 'cube', 'stair', 'deck', 'wall', 'corridor', 'bridge', 'brokenbridge',
    'polyroom', 'polyplatform', 'cylinder', 'cone', 'railing',
  ]);
  const HOSTED_TOOL_TYPES = new Set(['door', 'porch', 'window', 'ledge']);

  function toolOfShape(shape) {
    return shape && shape.tool ? (model.tools || []).find((item) => item.id === shape.tool) || null : null;
  }

  /** 组 key（tool:T2）→ 工具记录；不是工具组返回 null。 */
  function toolRecordOfGroup(group) {
    if (!group || !String(group).startsWith('tool:')) return null;
    return (model.tools || []).find((item) => item.id === String(group).slice(5)) || null;
  }

  /** 矩形自身盒子 → 旋转 / 定向框（轴对齐的不算「转过角度」，返回 null 走老路径）。 */
  function planFrameFromBox(box, ref) {
    if (!box || !(Math.abs(box.yaw) > 1e-9)) return null;
    const rad = (box.yaw * Math.PI) / 180;
    return {
      kind: 'plan',
      cx: box.cx,
      cy: box.cy,
      w: box.w,
      d: box.d,
      yaw: box.yaw,
      u: [Math.cos(rad), Math.sin(rad)],
      v: [-Math.sin(rad), Math.cos(rad)],
      ref,
    };
  }

  /** 旋转 / 定向框：单件矩形工具（房间 / 平台 / 立方体）用自身盒子（可能是斜的），其余用并集 AABB。
   *  三轴转过的装饰例外：它的自身盒子已经不是平面矩形（俯视图是投影轮廓），按 AABB 出框更直观。 */
  function planFrameOfSelection() {
    if (!model || !selection) return null;
    if (selectionSet.length <= 1 && selection.type === 'shape') {
      const shape = findShapeById(selection.id);
      // 刚换栏杆 / 隐藏墙时旧 shape id 可能已不在新 model 里：没有选中框，等主控补选。
      if (!shape) return null;
      const tool = toolOfShape(shape);
      const box = tool && !decorShapeTilted(shape) ? planBoxOf(tool) : null;
      const frame = planFrameFromBox(box, shape.group ? { type: 'group', id: shape.group } : { type: 'shape', id: shape.id });
      if (frame) return frame;
    }
    const box = selectionUnionAabb();
    if (!box) return null;
    const ref = selectionSet.length > 1
      ? selectionSet[selectionSet.length - 1]
      : (selection.type === 'shape' ? selection : null);
    if (!ref) return null;
    return {
      kind: 'aabb',
      cx: (box[0] + box[1]) / 2,
      cy: (box[2] + box[3]) / 2,
      w: box[1] - box[0],
      d: box[3] - box[2],
      yaw: 0,
      u: [1, 0],
      v: [0, 1],
      ref,
    };
  }

  /** 框的四角（世界坐标），顺序与 planBoxCorners 一致：左下 / 右下 / 右上 / 左上。 */
  function frameCornersWorld(frame) {
    const out = [];
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      out.push([
        frame.cx + ((su * frame.w) / 2) * frame.u[0] + ((sv * frame.d) / 2) * frame.v[0],
        frame.cy + ((su * frame.w) / 2) * frame.u[1] + ((sv * frame.d) / 2) * frame.v[1],
      ]);
    }
    return out;
  }

  /** 四角外侧的旋转热区（小圆圈 + 弯箭头）；鼠标移上去是旋转光标。 */
  function paintRotateZones(frame) {
    if (!frame) return '';
    const ref = `${frame.ref.type}:${frame.ref.id}`;
    const [ccx, ccy] = worldToScreen(frame.cx, frame.cy);
    const out = [];
    for (const [wx, wy] of frameCornersWorld(frame)) {
      const [sx, sy] = worldToScreen(wx, wy);
      let dx = sx - ccx;
      let dy = sy - ccy;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const px = sx + dx * 17;
      const py = sy + dy * 17;
      out.push(`<g class="s2-rotate" data-rotate="1" data-ref="${esc(ref)}" transform="translate(${px.toFixed(1)} ${py.toFixed(1)})">`
        + `<circle r="6.5" fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.3"/>`
        + `<path d="M -3 1.8 A 3.4 3.4 0 1 1 2.6 -2.2" fill="none" stroke="${ink('accent')}" stroke-width="1.2"/>`
        + '<path d="M 2.6 -2.2 L 4.4 -3.1 L 3.5 -1.1 Z" fill="' + ink('accent') + '" stroke="none"/>'
        + '</g>');
    }
    return out.join('');
  }

  function ensureRotateLayer() {
    if (rotateLayer) return rotateLayer;
    rotateLayer = document.createElement('div');
    rotateLayer.className = 'rot-angle';
    rotateLayer.style.display = 'none';
    document.body.appendChild(rotateLayer);
    return rotateLayer;
  }

  function showRotateHint(clientX, clientY, text) {
    const layer = ensureRotateLayer();
    layer.textContent = text;
    layer.style.left = `${Number(clientX) + 16}px`;
    layer.style.top = `${Number(clientY) - 34}px`;
    layer.style.display = 'block';
  }

  function hideRotateHint() {
    if (!rotateLayer) return;
    rotateLayer.style.display = 'none';
    rotateLayer.textContent = '';
  }

  function pointerAngleDeg(event) {
    const [wx, wy] = screenToWorld(...localPoint(event));
    return (Math.atan2(wy - rotate.pivot[1], wx - rotate.pivot[0]) * 180) / Math.PI;
  }

  function typedRotateValue() {
    if (!rotate || rotate.typed === '' || rotate.typed == null) return null;
    const value = Number(rotate.typed);
    return Number.isFinite(value) ? value : null;
  }

  /** 拖动中直接敲数字：覆盖鼠标角度，回车提交、Esc 取消。 */
  function onRotateKey(event) {
    if (!rotate) return;
    const tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      finishRotate(null, false, true);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finishRotate(null, true, false);
      return;
    }
    if (event.key === 'Backspace') {
      event.preventDefault();
      rotate.typed = rotate.typed.slice(0, -1);
      applyTypedRotation();
      return;
    }
    if (event.key === '-' || event.key === '.' || /^[0-9]$/.test(event.key)) {
      event.preventDefault();
      if (event.key === '-' && rotate.typed) return;
      rotate.typed = `${rotate.typed}${event.key}`.slice(0, 8);
      applyTypedRotation();
    }
  }

  function applyTypedRotation() {
    if (!rotate) return;
    const value = typedRotateValue();
    if (value == null) {
      showRotateHint(rotate.lastClient[0], rotate.lastClient[1], `${Math.round(rotate.angle * 10) / 10}°`);
      return;
    }
    rotate.angle = value;
    rotate.moved = Math.abs(value) > 1e-9;
    if (callbacks.onRotate) callbacks.onRotate(rotate.ref, value);
    showRotateHint(rotate.lastClient[0], rotate.lastClient[1], `${value}°`);
  }

  function beginRotate(zone, event) {
    const refText = zone.getAttribute('data-ref') || '';
    const colon = refText.indexOf(':');
    const ref = colon > 0 ? { type: refText.slice(0, colon), id: refText.slice(colon + 1) } : null;
    if (!ref || !callbacks.onRotateStart) return false;
    const begin = callbacks.onRotateStart(ref);
    if (!begin || !Array.isArray(begin.pivot)) return false;
    rotate = {
      ref,
      pivot: begin.pivot,
      startAngle: 0,
      angle: 0,
      typed: '',
      moved: false,
      pointerId: event.pointerId,
      lastClient: [event.clientX, event.clientY],
    };
    rotate.startAngle = pointerAngleDeg(event);
    rotateKeyHandler = (ev) => onRotateKey(ev);
    window.addEventListener('keydown', rotateKeyHandler, true);
    // 窗口失焦（Alt+Tab 等）时指针不再有 up：按取消处理，别留一个转了一半的状态。
    rotateBlurHandler = () => finishRotate(null, true, false);
    window.addEventListener('blur', rotateBlurHandler, true);
    showRotateHint(event.clientX, event.clientY, '0°');
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
    return true;
  }

  /** 结束旋转：提交（松手 / 回车）或取消（Esc / pointercancel / 没动过）。 */
  function finishRotate(event, cancelled, commit) {
    if (!rotate) return;
    const state = rotate;
    rotate = null;
    if (rotateKeyHandler) {
      window.removeEventListener('keydown', rotateKeyHandler, true);
      rotateKeyHandler = null;
    }
    if (rotateBlurHandler) {
      window.removeEventListener('blur', rotateBlurHandler, true);
      rotateBlurHandler = null;
    }
    hideRotateHint();
    try { svg.releasePointerCapture(event && event.pointerId != null ? event.pointerId : state.pointerId); } catch { /* 忽略 */ }
    const moved = state.moved || state.typed !== '';
    if (cancelled || !moved) {
      if (callbacks.onRotateCancel) callbacks.onRotateCancel();
      return;
    }
    if (commit && callbacks.onCommit) callbacks.onCommit();
  }

  /** 按自身方向拖 8 个手柄：把指针换成框的局部坐标再改对应两条边（内角不变）。 */
  function resizePlanByHandle(frame, handle, wx, wy, step) {
    const slot = HANDLES.find((item) => item.id === handle);
    if (!slot) return null;
    const dx = wx - frame.cx;
    const dy = wy - frame.cy;
    let du = dx * frame.u[0] + dy * frame.u[1];
    let dv = dx * frame.v[0] + dy * frame.v[1];
    if (step) {
      du = snap(du, step);
      dv = snap(dv, step);
    }
    const halfW = frame.w / 2;
    const halfD = frame.d / 2;
    let u0 = -halfW;
    let u1 = halfW;
    let v0 = -halfD;
    let v1 = halfD;
    if (slot.u === 0) u0 = Math.min(du, u1 - 0.2);
    if (slot.u === 1) u1 = Math.max(du, u0 + 0.2);
    if (slot.v === 0) v0 = Math.min(dv, v1 - 0.2);
    if (slot.v === 1) v1 = Math.max(dv, v0 + 0.2);
    const cu = (u0 + u1) / 2;
    const cv = (v0 + v1) / 2;
    return {
      cx: frame.cx + cu * frame.u[0] + cv * frame.v[0],
      cy: frame.cy + cu * frame.u[1] + cv * frame.v[1],
      w: u1 - u0,
      d: v1 - v0,
    };
  }

  /** 选中构件的坐标轴（2D 只画平面两根轴）：拖轴 = 只沿这根轴移动（PLAN §10.3.4）。 */
  function paintAxisGizmo() {
    const box = selectionUnionAabb();
    if (!box) return '';
    const [cx, cy] = aabbCenter(box);
    const [sx, sy] = worldToScreen(cx, cy);
    const start = 14;
    const len = 52;
    const out = [`<g class="s2-axis">`];
    out.push(`<circle class="s2-axis-dot" pointer-events="none" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3"/>`);
    for (const info of planAxisInfo(axisModeId)) {
      const axis = info.tripod;
      if (!axis) continue;
      const [dx, dy] = info.screen;
      const x0 = sx + dx * start;
      const y0 = sy + dy * start;
      const x1 = sx + dx * len;
      const y1 = sy + dy * len;
      // 轴尖三角：屏幕方向已知，按垂直方向展开两条边就是箭头。
      const px = -dy;
      const py = dx;
      const head = 6;
      const hx = x1 - dx * head * 1.6;
      const hy = y1 - dy * head * 1.6;
      const pts = `${x1.toFixed(1)},${y1.toFixed(1)} ${(hx + px * head * 0.7).toFixed(1)},${(hy + py * head * 0.7).toFixed(1)} ${(hx - px * head * 0.7).toFixed(1)},${(hy - py * head * 0.7).toFixed(1)}`;
      out.push(`<g class="s2-axis-item" pointer-events="auto" data-axis-gizmo="${info.design}" data-dir-x="${dx}" data-dir-y="${dy}" data-ppm="${layout.k.toFixed(4)}">`);
      out.push(`<line class="s2-axis-hit" x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}"/>`);
      out.push(`<line class="s2-axis-bar" x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${axis.color}"/>`);
      out.push(`<polygon class="s2-axis-head" points="${pts}" fill="${axis.color}"/>`);
      out.push(`<text class="s2-axis-name" x="${(x1 + dx * 12).toFixed(1)}" y="${(y1 + dy * 12 + 4).toFixed(1)}" fill="${axis.color}" text-anchor="middle">${axis.engine}</text>`);
      out.push('</g>');
    }
    out.push('</g>');
    return out.join('');
  }

  /** 选中房间 / 地板（含自定义房间 / 平台 / 装饰·平台 / 旧数据地板）时，沿选中框外沿标「长 / 宽」。
   *  数字与右栏「房间长 / 房间宽」同一口径；旋转过的沿它自己的两条边量。
   *  只在单选、没武装工具 / 没在量尺 / 没在编辑路径时显示；标注层不接指针，不抢点选。 */
  function paintSelectionDimensions() {
    if (!model || !selection || selectionSet.length > 1) return '';
    if (tool || (measure && measure.on) || pathDraft || pathEdit) return '';
    const frame = selectionDimensionFrame(model, selection);
    if (!frame) return '';
    // 框角外侧的旋转热区（paintRotateZones 那 4 个圆圈）也要躲开：圆角小、标注文字别压住它。
    const avoid = [];
    const rotateFrame = planFrameOfSelection();
    if (rotateFrame) {
      const [ccx, ccy] = worldToScreen(rotateFrame.cx, rotateFrame.cy);
      for (const [wx, wy] of frameCornersWorld(rotateFrame)) {
        const [sx, sy] = worldToScreen(wx, wy);
        let dx = sx - ccx;
        let dy = sy - ccy;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len;
        dy /= len;
        const px = sx + dx * 17;
        const py = sy + dy * 17;
        avoid.push([px - 10, py - 10, px + 10, py + 10]);
      }
    }
    const labels = layoutDimensionLabels(frame, worldToScreen, width, height, avoid);
    if (!labels.length) return '';
    const line = (cls, p, q) => `<line class="${cls}" x1="${p[0].toFixed(1)}" y1="${p[1].toFixed(1)}" x2="${q[0].toFixed(1)}" y2="${q[1].toFixed(1)}"/>`;
    const out = ['<g class="s2-dims" pointer-events="none">'];
    for (const item of labels) {
      out.push(line('s2-dim-ext', item.edgeA, item.a));
      out.push(line('s2-dim-ext', item.edgeB, item.b));
      out.push(line('s2-dim-line', item.a, item.b));
      for (const end of [item.a, item.b]) {
        out.push(line('s2-dim-tick', [end[0] - item.tick[0], end[1] - item.tick[1]], [end[0] + item.tick[0], end[1] + item.tick[1]]));
      }
      out.push(`<text class="s2-dim-label" data-dim="${item.key}" x="${item.labelAt[0].toFixed(1)}" y="${item.labelAt[1].toFixed(1)}" text-anchor="middle" dominant-baseline="central">${esc(item.text)}</text>`);
    }
    out.push('</g>');
    return out.join('');
  }

  /** 内容缩放文字（2026-12-23 确稿）：三档 + 选中 / 悬停强制完整 + 互相避让。 */
  function paintContentLabels(sel, setKeys) {
    if (!model) return '';
    const apparentPx = MARKER_ICON_SIZE * Math.max(0.01, Number(view.zoom) || 1);
    const selKey = sel && sel.type && sel.id != null ? (sel.type + ':' + sel.id) : '';
    const candidates = [];
    for (const item of buildContentLabels(model)) {
      if (!item || !Array.isArray(item.pos) || !item.pos.every(Number.isFinite)) continue;
      const forced = item.key === selKey || item.key === hoverContentKey || Boolean(setKeys && setKeys.has(item.key));
      if (!forced && item.levelIndex != null && !levelVisible(item.levelIndex)) continue;
      const tier = contentLabelTier(apparentPx, forced);
      if (tier === 'none') continue;
      const lines = contentLabelLines(item, tier, { full: forced });
      if (!lines.length) continue;
      // 巡逻轨迹预览：图标画在采样点上，文字也跟着走（不改 model.pos）。
      const walking = item.refType === 'marker' ? (patrolSamples.get(item.ref.id) || null) : null;
      const p = walking ? worldToScreen(walking.x, walking.y) : worldToScreen(item.pos[0], item.pos[1]);
      if (![p[0], p[1]].every(Number.isFinite)) continue;
      if (p[0] < -4 || p[0] > width + 4 || p[1] < -4 || p[1] > height + 4) continue;
      let gap = apparentPx / 2 + 4;
      let anchorY = p[1];
      if (item.itemKind === 'concept') {
        // 文字放在图卡下方，不压图片：先按 paintMarkers 的同一尺寸算出卡片半高。
        const marker = (model.markers || []).find((row) => row && row.id === item.ref.id) || null;
        const spec = marker ? conceptMarkerSpec(marker) : null;
        const node = spec ? ((model.bubble && Array.isArray(model.bubble.nodes) ? model.bubble.nodes : [])
          .find((row) => row && String(row.id) === String(spec.bubbleId)) || null) : null;
        const concept = node ? conceptOfNode(node) : null;
        const img = concept && concept.image ? ((model.conceptImages || {})[concept.image] || null) : null;
        const tw = Math.max(20, Math.min(150, 52 * view.zoom));
        const th = Math.max(16, tw / conceptAspect(img));
        anchorY = p[1] + th / 2;
        gap = 6;
      } else if (item.itemKind === 'guide') {
        gap = 10 * Math.max(0.1, Number(view.zoom) || 1) + 8;
      }
      candidates.push({
        ...item, lines, tier, forced, anchorX: p[0], anchorY, gap,
        priority: forced ? 3 : (tier === 'near' ? 1 : 0),
      });
    }
    if (!candidates.length) return '';
    const placed = layoutContentLabels(candidates, { width, height });
    if (!placed.length) return '';
    const out = ['<g class="s2-content-labels" pointer-events="none">'];
    for (const item of placed) {
      const stroke = item.color && /^#[0-9a-f]{3,8}$/i.test(String(item.color))
        ? ' stroke="' + esc(item.color) + '" stroke-opacity="0.75"' : '';
      out.push('<g class="s2-content-label tier-' + item.tier + (item.forced ? ' forced' : '')
        + '" data-content-label="' + esc(item.key) + '">');
      out.push('<rect class="s2-content-label-bg" x="' + item.x.toFixed(1) + '" y="' + item.y.toFixed(1)
        + '" width="' + item.w.toFixed(1) + '" height="' + item.h.toFixed(1) + '" rx="4"' + stroke + '/>');
      item.lines.forEach((line, i) => {
        const baseline = item.y + CONTENT_LABEL_PAD_Y + i * CONTENT_LABEL_LINE_HEIGHT
          + (i === 0 ? CONTENT_LABEL_FONT : CONTENT_LABEL_SUB_FONT);
        out.push('<text class="' + (i === 0 ? 's2-content-label-name' : 's2-content-label-detail')
          + '" x="' + (item.x + CONTENT_LABEL_PAD_X).toFixed(1) + '" y="' + baseline.toFixed(1) + '">'
          + esc(line) + '</text>');
      });
      out.push('</g>');
    }
    out.push('</g>');
    return out.join('');
  }

  function render(mode = 'center') {
    if (!model) { svg.replaceChildren(); return; }
    computeLayout(mode);
    refreshPatrolSamples();
    const parts = [];
    const sel = selection;
    const axes = planAxes(axisModeId);
    const selShape = sel && sel.type === 'shape' ? findShapeById(sel.id) : null;
    const selGroup = selShape && selShape.group ? selShape.group : '';
    const multi = selectionSet.length > 1;
    const setKeys = new Set(selectionSet.map((ref) => `${ref.type}:${ref.id}`));
    // 选中墙段时只高亮这一面墙（点墙 = 选墙），不要把整组房间一起点亮；
    // 整组手柄照旧画，房间仍可整体拖动 / 缩放。
    // 墙段（含被换成栏杆的那一段：part 仍是 wall:…）只高亮这一面。
    const selIsWall = Boolean(selShape && selShape.tool
      && (selShape.kind === 'wall' || String(selShape.part || '').startsWith('wall:')));
    const selGroupBox = selGroup ? groupAabbOf(selGroup) : null;
    const overlay = paintOverlay();
    // 拱桥：拱只改 z，平面形状不变 → 二维按「没有拱的同一条桥」的平面分解画一次，
    // 桥仍是原来那条直带（不出块间接缝、重叠处也不叠深）。
    const archIds = archedBridgeIds(model.tools);
    const archPlans = new Map();
    const archPainted = new Set();
    const archPlanOf = (toolId) => {
      if (!archPlans.has(toolId)) {
        const rec = (model.tools || []).find((item) => item.id === toolId) || null;
        archPlans.set(toolId, rec ? archBridgePlan(rec) : new Map());
      }
      return archPlans.get(toolId);
    };
    const paintArchPlan = (toolId, kind, color, sw, dim, op) => {
      const mark = `${toolId}:${kind}`;
      if (archPainted.has(mark)) return false;
      const polys = archPlanOf(toolId).get(kind) || [];
      if (!polys.length) return false;
      archPainted.add(mark);
      // 先合成、再整体给一次透明度：块与块重叠的地方不会叠深。
      parts.push(`<g opacity="${op}">`);
      for (const poly of polys) {
        const points = poly.map(([wx, wy]) => {
          const s = worldToScreen(wx, wy);
          return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
        }).join(' ');
        parts.push(`<polygon points="${points}" fill="${color}" stroke="none"/>`);
      }
      parts.push('</g>');
      const dash = kind === 'railing' ? 'stroke-dasharray="3 3"' : '';
      const edgeOp = dim ? 0.2 : 0.85;
      for (const [a, b] of outerEdges(polys)) {
        const pa = worldToScreen(a[0], a[1]);
        const pb = worldToScreen(b[0], b[1]);
        parts.push(`<line x1="${pa[0].toFixed(1)}" y1="${pa[1].toFixed(1)}" x2="${pb[0].toFixed(1)}" y2="${pb[1].toFixed(1)}" stroke="${color}" stroke-opacity="${edgeOp}" stroke-width="${sw}" ${dash}/>`);
      }
      return true;
    };

    // 底面「拼块」：房间 / 自定义房间 / 通道 / 桥把一整片地面切成很多块（自定义房间的斜边按 x 切片、
    // 通道和桥每段一块），每块各描一圈边 → 条与条之间露出一道道竖线，看着不像一个整体。
    // 这里按「工具 + kind」把同一片地面的块合成一次画：一条 path 只填一次（交界处不出抗锯齿细线、
    // 重叠处不叠深），只描不属于别的块内部的边（外轮廓）。分组口径见 shared/deck-plan.js。
    // 每块仍留一个透明多边形当命中区，点选 / 选中高亮跟以前一样。
    const deckPlans = deckGroups(model.shapes, archIds);
    const paintDeckFill = (plan, color, op) => {
      // 合成片只负责看，不接指针：点选落在每块自己的透明命中区上。
      const d = deckPathD(plan.polys, ([wx, wy]) => worldToScreen(wx, wy));
      parts.push(`<path d="${d}" fill="${color}" fill-opacity="${op}" fill-rule="nonzero" stroke="none" pointer-events="none"/>`);
    };
    const paintDeckEdges = (plan, color, sw, edgeOp) => {
      for (const [a, b] of outerEdges(plan.polys)) {
        const pa = worldToScreen(a[0], a[1]);
        const pb = worldToScreen(b[0], b[1]);
        parts.push(`<line x1="${pa[0].toFixed(1)}" y1="${pa[1].toFixed(1)}" x2="${pb[0].toFixed(1)}" y2="${pb[1].toFixed(1)}" stroke="${color}" stroke-opacity="${edgeOp}" stroke-width="${sw}" pointer-events="none"/>`);
      }
    };

    parts.push(`<defs><pattern id="hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="6" stroke="${ink('hatch')}" stroke-width="1"/></pattern></defs>`);
    if (overlay.rects) parts.push(overlay.rects);
    // 合成片压在所有构件底下（参考层之上）。
    for (const plan of deckPlans.values()) {
      const deckDim = !levelVisible(plan.levelIndex);
      const deckBase = shapeOpacity(model, plan.kind, '2d');
      paintDeckFill(plan, shapeColor(model, plan.kind),
        deckDim ? 0.06 : (style === 'plan' ? deckBase * PLAN_STYLE_OPACITY_RATIO : deckBase));
      paintDeckEdges(plan, shapeColor(model, plan.kind), style === 'plan' ? 1.1 : 0.8, deckDim ? 0.2 : 0.85);
    }
    // 选中的合成片只高亮外轮廓一次（与拱桥同口径）：一片一圈，
    // 不按块描、也不把块间接缝描回来。Set 记已高亮过的片。
    const deckHighlighted = new Set();

    // 构件：按绘制层排序，门 / 圆柱压在墙 / 地面之上（工具物化的新墙段可能排在门之后，
    // 不排序的话门会被同位置的过梁盖住、点不中）。sort 稳定，同层保持数组顺序。
    const SHAPE_DRAW_RANK = {
      floor: 0, platform: 0, bridge: 0, ramp: 0, stair: 0, prop: 0, mountain: 0,
      railing: 1, wall: 1, doorway: 1, cube: 1,
      // 窗台板（window）/ 窄檐（ledge）/ 门廊顶板与柱（porch）都压在墙上，必须排在 wall 之后才点得中；
      // 圆锥俯视就是一个圆，与圆柱同层（§9.5 T4）。
      door: 2, cylinder: 2, cone: 2, ledge: 2, porch: 2, window: 2,
      cut: 3,
    };
    const orderedShapes = model.shapes.slice().sort((a, b) => (SHAPE_DRAW_RANK[a.kind] ?? 1) - (SHAPE_DRAW_RANK[b.kind] ?? 1));
    for (const shape of orderedShapes) {
      const r = aabbRect(shape.aabb);
      const dim = !levelVisible(shape.levelIndex);
      const color = tune(shapeColor(model, shape.kind));
      const active = Boolean((sel && sel.type === 'shape' && sel.id === shape.id)
        || (selGroup && shape.group === selGroup && !selIsWall)
        || setKeys.has(`shape:${shape.id}`)
        || (shape.group && setKeys.has(`group:${shape.group}`)));
      const baseOp = dim ? 0.06 : shapeOpacity(model, shape.kind, '2d');
      const op = dim ? 0.06 : (style === 'plan' ? baseOp * PLAN_STYLE_OPACITY_RATIO : baseOp);
      const sw = active ? 2.2 : (style === 'plan' ? 1.1 : 0.8);
      parts.push(`<g class="s2-shape" data-ref="shape:${esc(shape.id)}">`);
      const deck = deckPlans.get(deckKeyOf(shape));
      if (shape.kind === 'mountain') {
        // 山体（3b 重做）：polygon = 可编辑的区域边界（只描边）；plan = 生成结果的 2D 外轮廓（实心，图例色）。
        // 不再画旧棱台顶面 / 尖顶；collision 不进 2D。
        // 多块区域重叠全部保留、不避让：各画各的 plan 自然叠出融合观感。
        // 预览态（TASK-062）：区域边界虚线，与已写入数据区分（手柄口径与现有闭合路径一致）。
        const previewDash = model && model.preview ? ' stroke-dasharray="6 4"' : '';
        const rawPoly = Array.isArray(shape.polygon) && shape.polygon.length >= 3 ? shape.polygon : null;
        const planPoly = Array.isArray(shape.plan) && shape.plan.length >= 3 ? shape.plan : null;
        const outer = rawPoly || [
          [shape.aabb[0], shape.aabb[2]], [shape.aabb[1], shape.aabb[2]],
          [shape.aabb[1], shape.aabb[3]], [shape.aabb[0], shape.aabb[3]],
        ];
        const pointStr = (poly) => poly.map(([wx, wy]) => {
          const s = worldToScreen(wx, wy);
          return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
        }).join(' ');
        const fillPoly = planPoly || outer;
        parts.push(`<polygon class="s2-mountain-plan" points="${pointStr(fillPoly)}" fill="${color}" fill-opacity="${dim ? 0.05 : op}" stroke="none"/>`);
        parts.push(`<polygon class="s2-mountain-area" points="${pointStr(outer)}" fill="none" stroke="${ink('accent')}" stroke-opacity="${dim ? 0.2 : (active ? 0.95 : 0.7)}" stroke-width="${sw}"${previewDash}/>`);
      } else if (deck) {
        // 这片地面已经在上面的合成里画过一次（见 paintDeckFill / paintDeckEdges）：这里只留命中区，
        // 保证每一块照样点得中；整片被选中时只把外轮廓高亮一次，块与块之间不重新描线。
        const planPoly = planPolygonOf(shape);
        const hit = (Array.isArray(planPoly) ? planPoly : [])
          .map(([wx, wy]) => {
            const s = worldToScreen(wx, wy);
            return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
          }).join(' ');
        parts.push(`<polygon points="${hit}" fill="${color}" fill-opacity="0" stroke="none" pointer-events="all"/>`);
        if (active && !deckHighlighted.has(deck)) {
          deckHighlighted.add(deck);
          paintDeckEdges(deck, color, 2.2, 0.95);
        }
      } else if (Array.isArray(shape.plan) && shape.plan.length >= 3) {
        // 2026-12-26：贴合轮廓的地面 / 局部调整后的面片，按真实平面轮廓画（不是 aabb 方框）。
        const pts = shape.plan.map(([wx, wy]) => {
          const s = worldToScreen(wx, wy);
          return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
        }).join(' ');
        parts.push(`<polygon points="${pts}" fill="${color}" fill-opacity="${op}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.85}" stroke-width="${sw}"/>`);
      } else if (shape.mesh) {
        // 纯竖直 / 投影为一条线的连接面：2D 没有面积，不拿 aabb 顶替；3D 里照常显示。
      } else if (shape.obb && OBB_AS_POLYGON.has(shape.kind)) {
        if (shape.kind === 'cut') {
          // 剔除矩形：俯视是一条沿墙的细带（宽 × 薄片厚）——虚线 + 低填充；
          // 另画一条透明粗线当命中区，平面图里细带也能点中（2D / 3D 都能选剔除本身）。
          const poly = obbPlanPolygon(shape.obb);
          const points = poly.map(([wx, wy]) => {
            const s = worldToScreen(wx, wy);
            return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
          }).join(' ');
          const cutTool = (model.tools || []).find((item) => item && item.id === shape.tool) || null;
          const cf = cutFrameOfTool(cutTool, model.tools || []);
          parts.push(`<polygon points="${points}" fill="${color}" fill-opacity="${dim ? 0.04 : 0.2}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.95}" stroke-width="${sw + 0.3}" stroke-dasharray="4 2"/>`);
          if (cf) {
            const a = worldToScreen(cf.center[0] - cf.u[0] * cf.width / 2, cf.center[1] - cf.u[1] * cf.width / 2);
            const b = worldToScreen(cf.center[0] + cf.u[0] * cf.width / 2, cf.center[1] + cf.u[1] * cf.width / 2);
            parts.push(`<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${color}" stroke-opacity="${dim ? 0.15 : 0.75}" stroke-width="1.1" stroke-dasharray="3 3" pointer-events="none"/>`);
            parts.push(`<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${color}" stroke-opacity="0.001" stroke-width="14" stroke-linecap="round" pointer-events="stroke"/>`);
          }
        } else {
        // 俯视投影多边形：绕 yaw / pitch 后不再是轴对齐矩形，按凸包画。
        const poly = obbPlanPolygon(shape.obb);
        const pts = poly.map(([wx, wy]) => worldToScreen(wx, wy));
        const points = pts.map(([sx, sy]) => `${sx.toFixed(1)},${sy.toFixed(1)}`).join(' ');
        const dash = shape.kind === 'railing' ? 'stroke-dasharray="3 3"' : '';
        if (archIds.size && shape.tool && archIds.has(shape.tool)) {
          // 拱桥的块：整条桥按平面分解画一次（见 paintArchPlan），每块自己只留一个透明多边形
          // 给点选 / 选中高亮用 —— 画面上不重复描边，也不会在重叠处叠深。
          paintArchPlan(shape.tool, shape.kind, color, sw, dim, op);
          parts.push(`<polygon points="${points}" fill="${color}" fill-opacity="0" stroke="none" pointer-events="all"/>`);
        } else {
          parts.push(`<polygon points="${points}" fill="${color}" fill-opacity="${op}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.85}" stroke-width="${sw}" ${dash}/>`);
        }
        if (shape.kind === 'ledge' && !dim) {
          // 檐板中线：沿墙方向一条线，示意「窄檐是挂在墙上的窄条」（§9.3.3 宽 × 挑出）。
          const frame = ledgePlanFrame(shape.obb, 1);
          if (frame) {
            const a = worldToScreen(
              frame.center[0] - frame.u[0] * frame.width / 2,
              frame.center[1] - frame.u[1] * frame.width / 2,
            );
            const b = worldToScreen(
              frame.center[0] + frame.u[0] * frame.width / 2,
              frame.center[1] + frame.u[1] * frame.width / 2,
            );
            parts.push(`<path d="M ${a[0].toFixed(1)} ${a[1].toFixed(1)} L ${b[0].toFixed(1)} ${b[1].toFixed(1)}" stroke="${color}" stroke-opacity="0.5" stroke-width="0.8" pointer-events="none"/>`);
          }
        }
        }
      } else if (shape.kind === 'doorway') {
        parts.push(`<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" fill="${ink('bg')}" stroke="${color}" stroke-width="${sw}" stroke-opacity="${dim ? 0.2 : 0.95}"/>`);
        if (style === 'plan') {
          const cx = r.x + r.w / 2;
          const cy = r.y + r.h / 2;
          const rad = Math.max(r.w, r.h) * 0.9 + 4;
          parts.push(`<path d="M ${cx.toFixed(1)} ${cy.toFixed(1)} m ${rad.toFixed(1)} 0 a ${rad.toFixed(1)} ${rad.toFixed(1)} 0 0 1 ${(-rad).toFixed(1)} ${rad.toFixed(1)}" fill="none" stroke="${color}" stroke-opacity="0.45" stroke-width="1"/>`);
        }
      } else if (shape.kind === 'door') {
        // 装饰门（2026-12-31 批次②b，照效果图）：灰褐实心细条，不再画开门方向虚线
        // （能开的门是 mechdoor，由 paintMechDoors 画亮琥珀细条 + 白色开门虚线）。
        // 转过角度的门（obb）：按自身投影多边形画（斜墙上跟着墙斜），不再套世界包围盒。
        if (shape.obb) {
          const poly = obbPlanPolygon(shape.obb);
          const points = poly.map(([wx, wy]) => {
            const s = worldToScreen(wx, wy);
            return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
          }).join(' ');
          parts.push(`<polygon points="${points}" fill="${color}" fill-opacity="${dim ? 0.1 : Math.min(1, op * 1.6)}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.95}" stroke-width="${sw}"/>`);
        } else {
          parts.push(`<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${Math.max(r.w, 1).toFixed(1)}" height="${Math.max(r.h, 1).toFixed(1)}" `
            + `fill="${color}" fill-opacity="${dim ? 0.1 : Math.min(1, op * 1.6)}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.95}" stroke-width="${sw}" rx="1"/>`);
          // 装饰门不再画开门方向虚线（能开的门是可交互门，开门虚线在 paintMechDoors 里）。
        }
      } else if (shape.kind === 'cylinder' || shape.kind === 'cone') {
        // 圆柱 / 圆锥：俯视都是圆 → 画椭圆（AABB 是正方形外接盒）+ 十字；不是方盒。
        // 三轴转过角度（躺平 / 斜靠）时改按真实投影轮廓画：平面图上是长条 / 椭圆，不是一个正圆。
        const decorPoly = decorShapeTilted(shape) ? decorShapePlanPolygon(shape) : null;
        if (decorPoly && decorPoly.length >= 3) {
          const points = decorPoly.map(([wx, wy]) => {
            const s = worldToScreen(wx, wy);
            return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
          }).join(' ');
          parts.push(`<polygon points="${points}" fill="${color}" fill-opacity="${op}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.9}" stroke-width="${sw}"/>`);
        } else {
          const cx = r.x + r.w / 2;
          const cy = r.y + r.h / 2;
          const rx = Math.max(r.w / 2, 1.5);
          const ry = Math.max(r.h / 2, 1.5);
          parts.push(`<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" `
            + `fill="${color}" fill-opacity="${op}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.9}" stroke-width="${sw}"/>`);
          parts.push(`<path d="M ${(cx - rx).toFixed(1)} ${cy.toFixed(1)} L ${(cx + rx).toFixed(1)} ${cy.toFixed(1)} M ${cx.toFixed(1)} ${(cy - ry).toFixed(1)} L ${cx.toFixed(1)} ${(cy + ry).toFixed(1)}" stroke="${color}" stroke-opacity="${dim ? 0.15 : 0.45}" stroke-width="0.8"/>`);
        }
      } else if (shape.kind === 'ledge') {
        // 窄檐：细长条 + 沿长边一条中线（表示檐板挑出方向），填充透明度沿用同一 op（§9.3.3）。
        const cx = r.x + r.w / 2;
        const cy = r.y + r.h / 2;
        const alongX = r.w >= r.h;
        parts.push(`<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${Math.max(r.w, 1).toFixed(1)}" height="${Math.max(r.h, 1).toFixed(1)}" `
          + `fill="${color}" fill-opacity="${op}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.85}" stroke-width="${sw}" rx="1"/>`);
        parts.push(`<path d="M ${(alongX ? r.x : cx).toFixed(1)} ${(alongX ? cy : r.y).toFixed(1)} L ${(alongX ? r.x + r.w : cx).toFixed(1)} ${(alongX ? cy : r.y + r.h).toFixed(1)}" stroke="${color}" stroke-opacity="${dim ? 0.15 : 0.5}" stroke-width="0.8"/>`);
      } else if (shape.kind === 'window') {
        // 窗台板：压在墙中心线上的一块薄板，颜色取图例里的 window 色；中轴虚线表示「窗台、不填窗扇」（D5）。
        // 有 obb 的窗走上面的多边形分支（OBB_AS_POLYGON 口径不变），这里只管轴对齐窗台板。
        const cx = r.x + r.w / 2;
        const cy = r.y + r.h / 2;
        const alongX = r.w >= r.h;
        parts.push(`<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${Math.max(r.w, 1).toFixed(1)}" height="${Math.max(r.h, 1).toFixed(1)}" `
          + `fill="${color}" fill-opacity="${op}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.9}" stroke-width="${sw}" rx="1"/>`);
        parts.push(`<path d="M ${(alongX ? r.x : cx).toFixed(1)} ${(alongX ? cy : r.y).toFixed(1)} L ${(alongX ? r.x + r.w : cx).toFixed(1)} ${(alongX ? cy : r.y + r.h).toFixed(1)}" stroke="${color}" stroke-opacity="${dim ? 0.15 : 0.7}" stroke-width="1" stroke-dasharray="4 3"/>`);
      } else if (shape.kind === 'stair' && style === 'plan') {
        parts.push(`<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" fill="url(#hatch)" stroke="${color}" stroke-width="${sw}"/>`);
      } else {
        const dash = shape.kind === 'railing' ? 'stroke-dasharray="3 3"' : '';
        parts.push(`<rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" `
          + `fill="${color}" fill-opacity="${op}" stroke="${color}" stroke-opacity="${dim ? 0.2 : 0.85}" stroke-width="${sw}" ${dash} rx="1"/>`);
      }
      // 画布上不标 S 编号（2026-12-12 用户拍板）：构件靠形状 / 颜色认，编号只留在右栏标题里。
      // 拱桥 / 合成底面本来就不标块号（一片地板就是一个工具）；现在普通构件也一并不标。
      parts.push('</g>');
    }

    // 参考层文字：压在白盒构件之上，只读不拦点击
    if (overlay.labels) parts.push(overlay.labels);

    // 占位体积（TASK-044）：画在构件之上、标记之下，只接管轮廓命中
    const placeholderPaint = paintPlaceholders(sel, setKeys);
    if (placeholderPaint) parts.push(placeholderPaint);
    const mechDoorPaint = paintMechDoors(sel);
    if (mechDoorPaint) parts.push(mechDoorPaint);
    const protoPlacementPaint = paintPrototypePlacements(sel);
    if (protoPlacementPaint) parts.push(protoPlacementPaint);

    // 机关类型 + 范围（TASK-047）：画在占位之上、标记之下，pointer-events="none" 不抢点选

    // 怪物组外轮廓（选中任意成员时出现；2D 专用，画在标记之下）
    const monsterGroupPaint = paintMonsterGroupOutlines(sel);
    if (monsterGroupPaint) parts.push(monsterGroupPaint);

    // 水域（TASK-062）：画在构件之上、标记之下；预览态用生成结果替换并虚线区分
    const waterPaint = paintWaterBodies(sel);
    if (waterPaint) parts.push(waterPaint);

    // 触发区（TASK-051）：虚线体积框 + 连线，同样画在标记之下、只描边命中
    const triggerPaint = paintTriggerZones(sel);
    if (triggerPaint) parts.push(triggerPaint);

    // 批 5（TASK-053）：视野锥 / 听觉圈 / 遮挡件 / 演出 / 镜头 / 音频 / 雾（画在标记之下）
    const batch5Paint = paintBatch5(sel);
    if (batch5Paint) parts.push(batch5Paint);

    // TASK-059：照明设施形状（画在标记之下）
    const lightPaint = paintLights();
    if (lightPaint) parts.push(lightPaint);

    // 引导目的（体验层）：选中的那条先画连线与关联元素高亮（压在其他标记之下），再画目的图标本身。
    const guideLinkPaint = paintGuideLinks(sel);
    if (guideLinkPaint) parts.push(guideLinkPaint);

    // 标记点：画在选中框之前（盖在构件上，点标记优先选中标记）。
    const markerPaint = paintMarkers(sel, setKeys);
    if (markerPaint) parts.push(markerPaint);

    const guidePaint = paintGuides(sel);
    if (guidePaint) parts.push(guidePaint);

    // 路线（体验层）：画在标记 / 引导之上，节点圆点与情绪词不会被盖住；选中框 / 手柄还在最上面。
    const routePaint = paintRoutes(sel);
    if (routePaint) parts.push(routePaint);

    // 整体控件：选中任一构件时，整组亮一个虚线外框（手柄单独画）；多选时不画外框与手柄，
    // 只靠每个构件自身的高亮表达（PLAN §10.3.4：多选只给批量动作）。
    // 挂墙窄檐的外框是檐板自己的斜框（跟着墙体角度），其余构件仍是轴对齐矩形。
    const selLedgeFrame = selShape && !multi && !selIsWall ? ledgeFrameOf(selShape) : null;
    // 窗户按沿墙方向画选中框（和它的手柄同一套基）：斜墙上的窗不再套一个轴对齐大框。
    const selOpeningFrame = selShape && !multi && !selIsWall && !selLedgeFrame ? openingFrameOf(selShape) : null;
    if (selGroupBox && !multi) {
      const planFrame = selShape && !selIsWall ? planFrameOfSelection() : null;
      if (planFrame && planFrame.kind === 'plan') {
        // 转过角度的房间 / 平台 / 立方体：外框也按自身方向摆（世界 AABB 会显得大一圈、方向也不对）。
        const pts = frameCornersWorld(planFrame).map(([wx, wy]) => {
          const s = worldToScreen(wx, wy);
          return `${s[0].toFixed(1)},${s[1].toFixed(1)}`;
        }).join(' ');
        parts.push(`<polygon class="s2-group-box" points="${pts}" fill="none" stroke="${ink('groupBox')}" stroke-opacity="${boxOpacity()}" stroke-width="1" stroke-dasharray="4 3" pointer-events="none"/>`);
      } else if (selLedgeFrame) {
        parts.push(paintLedgeFrameBox(selLedgeFrame, { dashed: true, className: 's2-group-box' }));
      } else if (selOpeningFrame) {
        parts.push(paintLedgeFrameBox(selOpeningFrame, { dashed: true, className: 's2-group-box' }));
      } else {
        const r = aabbRect(selGroupBox);
        parts.push(`<rect class="s2-group-box" x="${(r.x - 3).toFixed(1)}" y="${(r.y - 3).toFixed(1)}" width="${(r.w + 6).toFixed(1)}" height="${(r.h + 6).toFixed(1)}" fill="none" stroke="${ink('groupBox')}" stroke-opacity="${boxOpacity()}" stroke-width="1" stroke-dasharray="4 3" pointer-events="none" rx="2"/>`);
      }
    }

    // 选中手柄：整体控件画在组并集上，data-ref 用 group:<key>（多选不画，避免误缩一件）
    if (sel && sel.type === 'shape' && !multi) {
      const entity = model.shapes.find((s) => s.id === sel.id);
      if (entity) {
        const group = entity.group || '';
        const box = group ? groupAabbOf(group) : entity.aabb;
        const ref = group ? `group:${group}` : `shape:${entity.id}`;
        // 门板是薄件（THIN_PART_TOOLS）：8 个缩放手柄会把本体盖住，门只拖动、
        // 宽 / 高在右栏参数里改。窗 / 窄檐走各自的沿墙手柄（见下）。其它工具保留 8 个手柄。
        const tool = entity.tool
          ? (model.tools || []).find((item) => item.id === entity.tool) || null
          : null;
        const ledgeFrame = tool && tool.type === 'ledge' ? ledgeFrameOf(entity) : null;
        // 窗户：只出两个沿墙手柄（2026-12-12 用户口径「窗要能横向缩放」）。
        // 宽跟着手走、另一端不动；窗高 / 窗台高仍在右栏改。
        const openingFrame = tool && tool.type === 'window' ? openingFrameOf(entity) : null;
        const cutToolHere = tool && tool.type === 'cut' ? tool : null;
        if (ledgeFrame) {
          // 挂墙窄檐：8 个手柄按檐板自己的方向摆（斜墙上跟着墙斜），拖起来改「沿墙长 / 挑出」。
          for (const [along, across] of LEDGE_HANDLE_SIGNS) {
            const wx = ledgeFrame.center[0]
              + ledgeFrame.u[0] * (along * ledgeFrame.width) / 2
              + ledgeFrame.v[0] * (across * ledgeFrame.depth) / 2;
            const wy = ledgeFrame.center[1]
              + ledgeFrame.u[1] * (along * ledgeFrame.width) / 2
              + ledgeFrame.v[1] * (across * ledgeFrame.depth) / 2;
            const s = worldToScreen(wx, wy);
            parts.push(`<rect class="s2-handle" data-handle="${ledgeHandleId(along, across)}" data-ref="${esc(ref)}" x="${(s[0] - 4).toFixed(1)}" y="${(s[1] - 4).toFixed(1)}" width="8" height="8" fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.4"/>`);
          }
        } else if (openingFrame) {
          // 窗户：两个沿墙手柄（左右两端）。拖哪端，那端跟手、另一端不动；
          // 手柄本身是斜的（斜墙 / 坡道墙都跟墙走），拖动只改沿墙宽。
          for (const along of OPENING_HANDLE_SIGNS) {
            const wx = openingFrame.center[0] + openingFrame.u[0] * (along * openingFrame.width) / 2;
            const wy = openingFrame.center[1] + openingFrame.u[1] * (along * openingFrame.width) / 2;
            const s = worldToScreen(wx, wy);
            parts.push(`<rect class="s2-handle" data-handle="${openingHandleId(along)}" data-ref="${esc(ref)}" x="${(s[0] - 4).toFixed(1)}" y="${(s[1] - 4).toFixed(1)}" width="8" height="8" fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.4"/>`);
          }
        } else if (cutToolHere) {
          // 墙面剔除：平面里只出沿墙宽的两个手柄（高在右栏 / 3D 的八个手柄里改）。
          // 地板剔除：平面里就是它的全部尺寸 → 八个手柄（角 + 边中点），宽 / 深都能拖。
          const cf = cutFrameOfTool(cutToolHere, model.tools || []);
          if (cf && cf.plane === 'floor') {
            for (const [su, sv] of FLOOR_CUT_HANDLE_SIGNS) {
              const wx = cf.center[0] + cf.u[0] * su * cf.width / 2 + cf.v[0] * sv * cf.height / 2;
              const wy = cf.center[1] + cf.u[1] * su * cf.width / 2 + cf.v[1] * sv * cf.height / 2;
              const s = worldToScreen(wx, wy);
              parts.push(`<rect class="s2-handle" data-handle="cf:${su}:${sv}" data-ref="${esc(ref)}" x="${(s[0] - 4).toFixed(1)}" y="${(s[1] - 4).toFixed(1)}" width="8" height="8" fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.4"/>`);
            }
          } else if (cf) {
            for (const along of [-1, 1]) {
              const wx = cf.center[0] + cf.u[0] * (along * cf.width) / 2;
              const wy = cf.center[1] + cf.u[1] * (along * cf.width) / 2;
              const s = worldToScreen(wx, wy);
              parts.push(`<rect class="s2-handle" data-handle="cw:${along}" data-ref="${esc(ref)}" x="${(s[0] - 4).toFixed(1)}" y="${(s[1] - 4).toFixed(1)}" width="8" height="8" fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.4"/>`);
            }
          }
        } else if (box && (!tool || (!THIN_PART_TOOLS.has(tool.type) && tool.type !== 'stair'))
          && !decorShapeTilted(entity)) {
          const plan = tool ? planBoxOf(tool) : null;
          const obliqueWall = Boolean(tool && (tool.type === 'wall' || tool.type === 'railing')
            && Math.abs(tool.line[0] - tool.line[2]) > 1e-9
            && Math.abs(tool.line[1] - tool.line[3]) > 1e-9);
          if (plan && Math.abs(plan.yaw) > 1e-9) {
            // 转过角度的房间 / 平台 / 立方体：8 个手柄跟着自身方向摆，拖起来按局部轴改尺寸。
            const rad = (plan.yaw * Math.PI) / 180;
            const ux = Math.cos(rad);
            const uy = Math.sin(rad);
            const vx = -uy;
            const vy = ux;
            for (const h of HANDLES) {
              const wx = plan.cx + (h.u - 0.5) * plan.w * ux + (h.v - 0.5) * plan.d * vx;
              const wy = plan.cy + (h.u - 0.5) * plan.w * uy + (h.v - 0.5) * plan.d * vy;
              const s = worldToScreen(wx, wy);
              parts.push(`<rect class="s2-handle" data-handle="${h.id}" data-ref="${esc(ref)}" x="${(s[0] - 4).toFixed(1)}" y="${(s[1] - 4).toFixed(1)}" width="8" height="8" fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.4"/>`);
            }
          } else if (!obliqueWall) {
            const r = aabbRect(box);
            for (const h of HANDLES) {
              const hx = r.x + r.w * h.u;
              const hy = r.y + r.h * h.v;
              parts.push(`<rect class="s2-handle" data-handle="${h.id}" data-ref="${esc(ref)}" x="${(hx - 4).toFixed(1)}" y="${(hy - 4).toFixed(1)}" width="8" height="8" fill="${ink('bg')}" stroke="${ink('accent')}" stroke-width="1.4"/>`);
            }
          }
        }
      }
    }

    // 拖框预览 / 折线通道草稿
    const createPreview = paintCreatePreview();
    if (createPreview) parts.push(createPreview);
    const pathPreview = paintPathDraft();
    if (pathPreview) parts.push(pathPreview);
    const pathHandles = paintPathHandles();
    if (pathHandles) parts.push(pathHandles);
    const waterHandles = paintWaterHandles();
    if (waterHandles) parts.push(waterHandles);
    const slopeInputs = paintSlopeInputs();
    if (slopeInputs) parts.push(slopeInputs);

    // 框选矩形（多选）：只画，不吃指针。
    if (marquee) {
      const mx = Math.min(marquee.x0, marquee.x1);
      const my = Math.min(marquee.y0, marquee.y1);
      const mw = Math.abs(marquee.x1 - marquee.x0);
      const mh = Math.abs(marquee.y1 - marquee.y0);
      parts.push(`<rect class="s2-marquee" x="${mx.toFixed(1)}" y="${my.toFixed(1)}" width="${mw.toFixed(1)}" height="${mh.toFixed(1)}" fill="${ink('accent')}" fill-opacity="0.08" stroke="${ink('accent')}" stroke-opacity="0.7" stroke-dasharray="4 3" pointer-events="none"/>`);
    }

    // 框角外侧的旋转热区（选中才出；工具起草 / 量尺 / 路径编辑时不抢）。
    if (!tool && !(measure && measure.on) && !pathDraft && !pathEdit) {
      const rotateSelShape = sel && sel.type === 'shape' ? findShapeById(sel.id) : null;
      const rotateSelTool = rotateSelShape ? toolOfShape(rotateSelShape) : null;
      // 剔除的朝向由它所在的墙决定（跟着宿主转），不单独旋转 —— 不出旋转热区。
      const rotateFrame = rotateSelTool && rotateSelTool.type === 'cut' ? null : planFrameOfSelection();
      const rotateZones = rotateFrame ? paintRotateZones(rotateFrame) : '';
      if (rotateZones) parts.push(rotateZones);
    }

    // 选中构件的坐标轴 gizmo（2D 只画平面两根轴）：拖轴 = 只沿这根轴移动。
    if (!tool && !(measure && measure.on)) {
      const gizmo = paintAxisGizmo();
      if (gizmo) parts.push(gizmo);
    }

    // 选中房间 / 地板的长宽：沿选中框外沿画，压在构件和手柄之上，不吃指针。
    const dimPaint = paintSelectionDimensions();
    if (dimPaint) parts.push(dimPaint);

    // 内容缩放文字：最上层只读（pointer-events: none），不抢图标 / 手柄点击。
    const contentLabelPaint = paintContentLabels(sel, setKeys);
    if (contentLabelPaint) parts.push(contentLabelPaint);

    // 比例尺 + 轴提示
    const stepMeters = niceStep(60 / layout.k);
    const px = stepMeters * layout.k;
    parts.push(`<g opacity="0.7"><line x1="12" y1="${height - 14}" x2="${12 + px}" y2="${height - 14}" stroke="${ink('fg2')}" stroke-width="2"/><text class="s2-label" x="12" y="${height - 19}">${stepMeters} m</text></g>`);
    parts.push(`<text class="s2-label" x="${width - 12}" y="${height - 16}" text-anchor="end" fill-opacity="0.8">+${axes.v.engine} ↑　+${axes.u.engine} →</text>`);
    // 量尺图层：单独一个 <g>，鼠标移动只重画它（不重建整幅）。
    parts.push('<g class="s2-measure" pointer-events="none"></g>');

    svg.innerHTML = parts.join('');
    wireSlopeInputs();
    measureEl = svg.querySelector('.s2-measure');
    paintMeasureLayer();
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    if (callbacks && callbacks.onZoom) callbacks.onZoom(view.zoom);
  }

  function pick(event) {
    const el = event.target.closest('[data-ref],[data-handle]');
    if (!el) return null;
    const refAttr = el.getAttribute('data-ref');
    if (!refAttr) return null;
    // 第一个冒号切分：group key 自己带冒号（group:door:1），不能 split(':') 取第二段。
    const idx = refAttr.indexOf(':');
    if (idx < 0) return null;
    return {
      type: refAttr.slice(0, idx),
      id: refAttr.slice(idx + 1),
      handle: el.getAttribute('data-handle'),
    };
  }

  /** 剔除的显示 / 手柄平面基（3b-3a）：宿主是山体时按水平面处理（等价地板剔除的口径），其余照 cutFrameOf。 */
  function cutFrameOfTool(cutTool, toolsList) {
    if (!cutTool || cutTool.type !== 'cut') return null;
    const hostTool = cutTool.host && cutTool.host.tool
      ? ((Array.isArray(toolsList) ? toolsList : []).find((item) => item && item.id === cutTool.host.tool) || null)
      : null;
    return cutFrameWithHost(cutTool, hostTool);
  }

  function localPoint(event) {
    const rect = svg.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  /** 通道路径手柄命中（端点 / 段中点）。 */
  function pickPath(event) {
    const el = document.elementFromPoint(event.clientX, event.clientY);
    const handle = el && el.closest ? el.closest('[data-path-kind]') : null;
    if (!handle || !svg.contains(handle)) return null;
    return {
      kind: handle.getAttribute('data-path-kind'),
      index: Number(handle.getAttribute('data-path-index')),
    };
  }

  function applyHandle(aabb, handle, u, v, step) {
    let next = aabb.slice();
    if (handle.u === 0 || handle.u === 1) {
      const value = step ? snap(u, step) : roundTo(u);
      next = withEdge(next, planEdgeIndex(axisModeId, 'u', handle.u), value);
    }
    if (handle.v === 0 || handle.v === 1) {
      const value = step ? snap(v, step) : roundTo(v);
      // 屏幕上 = 最大边（屏幕 y 向下，v1 在上），与 u 轴相反；写反会让 n / s 手柄拖动无效。
      next = withEdge(next, planEdgeIndex(axisModeId, 'v', handle.v), value);
    }
    return next;
  }

  /**
   * 第一点点中的那件给出的起点高度（绝对 z）；不算 / 没点中就 null（照老规矩落到这一层地面）。
   * 通道 / 桥 / 断桥 / 楼梯按这个定（TAB 切「仅以地面 / 以任意组件判断高度」），其它折线工具一律 null。
   * 楼梯：第一个点决定楼梯的起始高度（2D 同样认点中的能站面；起点面多高，楼梯就从多高起步）。
   * 2D 取的是「画面上点中的那一件」：与点选同一套命中（叠着时是画在上面的那件）。
   */
  function draftStartZ(event, point) {
    if (!tool || !model || !(isSpanTool(tool) || tool.id === 'stair')) return null;
    const hit = pick(event);
    if (!hit || hit.type !== 'shape' || hit.handle) return null;
    const shape = model.shapes.find((item) => item.id === hit.id);
    const out = shape ? shapeStartHeight(shape, tool.startHeightMode, point) : null;
    return out ? out.z : null;
  }

  /**
   * 点中的那件属于哪件宿主（房间 / 平台）：端点联通新建时优先连它。
   * 点空 / 点到非宿主的构件 → ''。落在房间墙上也算这间房（墙的 tool 就是房间）。
   */
  function draftLinkHost(event) {
    if (!model) return '';
    const hit = pick(event);
    if (!hit || hit.type !== 'shape' || hit.handle) return '';
    const shape = model.shapes.find((item) => item.id === hit.id);
    const toolId = shape && shape.tool ? String(shape.tool) : '';
    if (!toolId) return '';
    const host = (model.tools || []).find((item) => item.id === toolId);
    return host && isLinkHost(host) ? toolId : '';
  }

  svg.addEventListener('pointerdown', (event) => {
    if (!model) return;
    const [sx, sy] = localPoint(event);
    // 巡逻航点选点（优先于 gizmo / 量尺 / 工具 / 选中 / 拖动）：左键只追加航点，
    // 不选别的对象、不建形、不拖已选 marker；中 / 右键仍走下面的平移。
    if (patrolPicking && event.button === 0) {
      const [wx, wy] = screenToWorld(sx, sy);
      event.preventDefault();
      if (callbacks.onPatrolPick) callbacks.onPatrolPick([wx, wy]);
      return;
    }
    // 路线工具：左键按下且正在放置 / 连线（或按着 Ctrl / Alt）→ 只把落点交给主控，
    // 本次按下不选、不拖、不框选、不建形，直接 return。
    if (event.button === 0 && routeTool.active
      && (routeTool.mode !== '' || event.ctrlKey || event.altKey)) {
      const pointerHit = pick(event);
      const hitRef = pointerHit && (pointerHit.type === 'route-node' || pointerHit.type === 'route-edge')
        ? { type: pointerHit.type, id: pointerHit.id } : null;
      const pos = routePickPoint(sx, sy, Boolean(event.shiftKey));
      event.preventDefault();
      if (callbacks.onRoutePointer) {
        callbacks.onRoutePointer({
          pos,
          hitRef,
          mods: { shift: Boolean(event.shiftKey), ctrl: Boolean(event.ctrlKey), alt: Boolean(event.altKey) },
        });
      }
      return;
    }
    // 引导挂路线节点：左键只点路线节点（点空白处什么都不做），Enter / Esc 结束。
    if (guideNodePick && event.button === 0) {
      event.preventDefault();
      const el = event.target.closest ? event.target.closest('[data-ref]') : null;
      const attr = el ? String(el.getAttribute('data-ref') || '') : '';
      if (attr.startsWith('route-node:')) {
        const nodeId = attr.slice('route-node:'.length);
        if (nodeId && callbacks.onGuideNodePick) callbacks.onGuideNodePick(nodeId);
      }
      return;
    }
    // 引导独立节点选点：左键在该处加一个独立节点（吸附口径同路线选点，Shift 临时关吸附）。
    if (guideChildPick && event.button === 0) {
      const point = routePickPoint(sx, sy, Boolean(event.shiftKey));
      event.preventDefault();
      if (callbacks.onGuideChildPick) callbacks.onGuideChildPick(point);
      return;
    }
    // 坐标轴 gizmo：按住某一根轴 = 只沿这根轴移动（先于别的命中判断，箭头压在最上面）。
    const gizmoHit = event.button === 0 && event.target.closest ? event.target.closest('[data-axis-gizmo]') : null;
    if (gizmoHit) {
      gizmoDrag = {
        axis: Number(gizmoHit.getAttribute('data-axis-gizmo')),
        dir: [Number(gizmoHit.getAttribute('data-dir-x')), Number(gizmoHit.getAttribute('data-dir-y'))],
        ppm: Number(gizmoHit.getAttribute('data-ppm')) || layout.k,
        sx: event.clientX,
        sy: event.clientY,
        total: 0,
        started: false,
      };
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    // 路线工具正在放置 / 连线时右键 = 取消（不触发别的右键行为）。
    if (routeTool.active && routeTool.mode !== '' && event.button === 2) {
      event.preventDefault();
      if (callbacks.onRouteCancel) callbacks.onRouteCancel();
      return;
    }
    // 拖路线节点中按右键：中断拖动（cancel）。
    if (drag && drag.type === 'route-node' && event.button === 2) {
      const nodeDrag = drag;
      drag = null;
      try { svg.releasePointerCapture(nodeDrag.pointerId); } catch { /* 忽略 */ }
      if (nodeDrag.started && callbacks.onRouteNodeDrag) callbacks.onRouteNodeDrag(nodeDrag.nodeId, 'cancel', null);
      event.preventDefault();
      return;
    }
    if (event.button === 1 || event.button === 2) {
      drag = { type: 'pan', sx, sy, panX: view.panX, panY: view.panY };
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    // 量尺模式：左键 = 落一个量点（中 / 右键仍平移；Shift 临时关吸附）。工具武装也不抢。
    if (measure && measure.on) {
      const point = measurePointAt(sx, sy, Boolean(event.shiftKey));
      if (point && callbacks.onMeasurePoint) callbacks.onMeasurePoint(point);
      measureHover = null;
      paintMeasureLayer();
      event.preventDefault();
      return;
    }
    // 工具武装时左键先归工具：Shift 改为临时锁正交（不再关吸附），平移走中键 / 右键。
    if (tool && event.button === 0) {
      const [wx, wy] = screenToWorld(sx, sy);
      if (tool.path) {
        const step = snapOn ? (model.snap || 0.1) : 0;
        // 折线工具（通道 / 桥 / 自定义房间）方向都跟着鼠标自由走；按住 Shift 临时锁正交。
        // 自定义房间现在允许任意角度（斜边），回车把最后一点连回起点就算闭合。
        const lockOrtho = Boolean(event.shiftKey);
        // 落点前先把正在输入的起草期坡度提交掉：焦点切换（blur → change）发生在 pointerdown 之后，
        // 而下面会重画整块 SVG，不先提交就会把用户刚敲的值连同输入框一起丢掉。
        const activeSlope = document.activeElement;
        if (activeSlope && activeSlope.classList && activeSlope.classList.contains('s2-slope-input')) activeSlope.blur();
        if (!pathDraft) {
          const first = draftPoint([wx, wy], null, step, lockOrtho);
          // 起点高度：通道 / 桥 / 楼梯 = 第一点点中的构件顶面（TAB 切「仅地面 / 任意组件」）；点空 / 不认就是 null。
          // 点的第三分量仍是「相对起点的累计爬升」，绝对高度由 baseZ 单独带出去（不写进草稿点）。
          pathDraft = {
            points: [[first[0], first[1], 0]],
            hover: first,
            baseZ: draftStartZ(event, first),
            startHost: draftLinkHost(event),
            endHost: '',
          };
        } else if (event.detail >= 2) {
          finishPath();
          event.preventDefault();
          return;
        } else {
          const prev = pathDraft.points[pathDraft.points.length - 1];
          let next = draftPoint([wx, wy], prev, step, lockOrtho);
          const prevRise = Number.isFinite(Number(prev[2])) ? Number(prev[2]) : 0;
          // 楼梯（2026-12-17 晚）：多段折线；已有两点后下一段只吸附到「直行 / 左 90° / 右 90° / 折返 180°」。
          // 直行 = 延长上一段（不新增拐点）；转角处由几何自动生成休息平台。双击 / Enter 完成。
          let mergeLast = false;
          if (tool && tool.id === 'stair' && pathDraft.points.length >= 2) {
            const snapped = snapStairNextPoint(pathDraft.points, [wx, wy]);
            if (snapped) { next = snapped.point; mergeLast = snapped.merge; }
          }
          const moved = Math.hypot(next[0] - prev[0], next[1] - prev[1]) > 1e-4;
          if (moved && mergeLast) {
            pathDraft.points[pathDraft.points.length - 1] = [next[0], next[1], prevRise];
            pathDraft.endHost = draftLinkHost(event);
          } else if (moved) {
            pathDraft.points.push([next[0], next[1], prevRise]);
            // 终点联通看最后一笔落在哪件宿主上（双重点结束那一下不算）。
            pathDraft.endHost = draftLinkHost(event);
          }
          pathDraft.hover = next;
        }
        render();
        event.preventDefault();
        return;
      }
      if (tool.id === 'cut') {
        // 剔除：点中的可以是墙 / 栏杆（沿墙拖宽度），也可以是房间 / 平台的地板 / 装饰·平台的台板
        // （在它的平面基上拖出矩形宽 × 深）。
        const hit = pick(event);
        const shape = hit && hit.type === 'shape'
          ? model.shapes.find((item) => item.id === hit.id) || null : null;
        const target = shape ? cutTargetFromShape(shape, model.tools || []) : null;
        // 平面尺寸的目标（地板 / 山体）：宽、深都要 ≥ 最小尺寸；墙 / 栏杆：宽、高都要 ≥ 最小尺寸。
        const planTarget = Boolean(target && (target.plane === 'floor' || target.plane === 'mountain'));
        if (!target || !(target.length >= CUT_MIN_SIZE)
          || !((planTarget ? target.depth : target.height) >= CUT_MIN_SIZE)) {
          if (callbacks.onCutMiss) callbacks.onCutMiss();
          event.preventDefault();
          return;
        }
        const rad = (Number(target.yaw) || 0) * (Math.PI / 180);
        if (target.plane === 'mountain') {
          // 山体缺口（3b-3a）：在山体底面的水平面上拖矩形（世界 X / Y，夹到山体 aabb 的平面范围）。
          // 独立分支：不落进地板 / 墙面两条既有分支。
          const halfL = target.length / 2;
          const halfD = target.depth / 2;
          const startX = Math.max(target.center[0] - halfL, Math.min(target.center[0] + halfL, wx));
          const startY = Math.max(target.center[1] - halfD, Math.min(target.center[1] + halfD, wy));
          createDrag = {
            cut: { target, startX, startY },
            start: [startX, startY], cur: [startX, startY], sx, sy,
          };
          svg.setPointerCapture(event.pointerId);
          event.preventDefault();
          return;
        }
        if (target.plane === 'floor') {
          const ux = Math.cos(rad);
          const uy = Math.sin(rad);
          const vx = -uy;
          const vy = ux;
          const rawDown = (wx - target.center[0]) * vx + (wy - target.center[1]) * vy;
          createDrag = {
            cut: {
              target,
              startAlong: Math.max(-target.length / 2, Math.min(target.length / 2,
                (wx - target.center[0]) * ux + (wy - target.center[1]) * uy)),
              startDown: Math.max(-target.depth / 2, Math.min(target.depth / 2, rawDown)),
            },
            start: [wx, wy], cur: [wx, wy], sx, sy,
          };
          svg.setPointerCapture(event.pointerId);
          event.preventDefault();
          return;
        }
        const rawAlong = (wx - target.center[0]) * Math.cos(rad) + (wy - target.center[1]) * Math.sin(rad);
        const half = target.length / 2;
        createDrag = {
          cut: { target, startAlong: Math.max(-half, Math.min(half, rawAlong)) },
          start: [wx, wy], cur: [wx, wy], sx, sy,
        };
        svg.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }
      createDrag = { start: [wx, wy], cur: [wx, wy], sx, sy };
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    // 框角外侧的旋转热区：按住拖动 = 绕选中框中心旋转（Shift = 15° 吸附）。
    // 要排在 Shift 分支之前：Shift + 旋转热区是「吸附着转」，不是 Shift 平移。
    const rotateZone = event.target.closest ? event.target.closest('[data-rotate]') : null;
    if (event.button === 0 && rotateZone && beginRotate(rotateZone, event)) return;
    if (event.shiftKey && event.button === 0) {
      // Shift + 点 = 加选 / 减选（PLAN §10.3.4）；按住 Shift 拖动仍是平移，所以选中推迟到松手：
      // 命中手柄时不算「点构件」（手柄属于拖动边界，加进选中没有意义）。
      const tapHit = pick(event);
      shiftTap = tapHit && !tapHit.handle
        ? { ref: { type: tapHit.type, id: tapHit.id }, x: event.clientX, y: event.clientY }
        : null;
      drag = { type: 'pan', sx, sy, panX: view.panX, panY: view.panY };
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (event.button !== 0) return;
    const pathHit = pickPath(event);
    // 通道「＋ / －」：加 / 删拐点（不进入拖动，数据改动交给宿主 + 撤销栈）。
    if (pathHit && (pathHit.kind === 'insert' || pathHit.kind === 'remove')
      && selection && selection.type === 'shape') {
      const hitShape = model.shapes.find((item) => item.id === selection.id);
      const hitTool = hitShape && hitShape.tool ? (model.tools || []).find((item) => item.id === hitShape.tool) : null;
      // 通道（＋ / －）与山体（闭合区域的边中点菱形 / 顶点旁 －）都走同两个回调，由主控按工具类型分派。
      if (hitTool && (hitTool.type === 'corridor' || hitTool.type === 'mountain')) {
        if (pathHit.kind === 'insert' && callbacks.onPathInsert) callbacks.onPathInsert(hitTool.id, pathHit.index);
        if (pathHit.kind === 'remove' && callbacks.onPathRemove) callbacks.onPathRemove(hitTool.id, pathHit.index);
        event.preventDefault();
        return;
      }
    }
    if (pathHit && selection && selection.type === 'water' && pathHit.kind === 'point') {
      const body = (model.waterBodies || []).find((item) => item.id === selection.id) || null;
      const points = body ? ((body.kind === 'river' || body.kind === 'canal') ? body.path : body.polygon) : null;
      if (body && Array.isArray(points) && pathHit.index >= 0 && pathHit.index < points.length) {
        const [wx, wy] = screenToWorld(sx, sy);
        pathEdit = {
          kind: 'point',
          index: pathHit.index,
          waterId: body.id,
          closed: body.kind === 'pool' || body.kind === 'sea',
          free: false,
          orig: points.map(pathPointWithZ),
          start: [wx, wy],
        };
        if (callbacks.onEditStart) callbacks.onEditStart({ type: 'path', id: body.id });
        svg.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }
    }
    if (pathHit && selection && selection.type === 'shape') {
      const shape = model.shapes.find((item) => item.id === selection.id);
      const toolRec = shape && shape.tool ? (model.tools || []).find((item) => item.id === shape.tool) : null;
      const pathPoints = toolPathPoints(toolRec);
      if (toolRec && (toolRec.type === 'corridor' || toolRec.type === 'polyroom'
        || toolRec.type === 'polyplatform' || toolRec.type === 'mountain' || toolRec.type === 'stair') && pathPoints) {
        const [wx, wy] = screenToWorld(sx, sy);
        pathEdit = {
          kind: pathHit.kind,
          index: pathHit.index,
          toolId: toolRec.id,
          closed: toolRec.type === 'polyroom' || toolRec.type === 'polyplatform' || toolRec.type === 'mountain',
          // 楼梯的起点 / 终点自由拖（不锁 X / Y 轴）；通道仍按原来的轴向拖点。
          // 山体是任意形状的封闭区域：顶点自由拖（不把相邻边拉成横平竖直），否则拖不出不规则轮廓。
          free: toolRec.type === 'stair' || toolRec.type === 'mountain',
          orig: pathPoints.map(pathPointWithZ),
          start: [wx, wy],
        };
        if (callbacks.onEditStart) callbacks.onEditStart({ type: 'path', id: toolRec.id });
        svg.setPointerCapture(event.pointerId);
        event.preventDefault();
        return;
      }
    }
    const hit = pick(event);
    if (!hit) {
      // 空白处按下：开始框选（松手时不到 4 px 就当「点空白清选中」）。
      marquee = { x0: sx, y0: sy, x1: sx, y1: sy, add: Boolean(event.shiftKey) };
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    // 引导的独立子节点不是新的可选中类型：点住只拖子节点落点（走 onGeometry → setGuideChildPos）。
    if (hit.type === 'guide-child') {
      const parsed = parseGuideChildRefId(hit.id);
      const guide = parsed ? (model.guides || []).find((item) => item.id === parsed.guideId) || null : null;
      const child = guide && Array.isArray(guide.children) ? guide.children[parsed.index] : null;
      const p = guideChildPaintPos(child);
      if (!p || !parsed) return;
      const [wx, wy] = screenToWorld(sx, sy);
      drag = { type: 'move', ref: { type: 'guide-child', id: hit.id }, start: [wx, wy], orig: [p[0], p[0], p[1], p[1], p[2], p[2]] };
      if (callbacks.onEditStart) callbacks.onEditStart({ type: 'guide', id: parsed.guideId });
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    // 整体控件的手柄：不换选中，直接缩整组。
    if (hit.handle && hit.type === 'group') {
      const box = groupAabbOf(hit.id);
      if (!box) return;
      // 挂墙窄檐：手柄按檐板自己的方向摆的（lh:<沿墙>:<挑出>），拖起来走「宽 / 挑出」两轴，
      // 不再按世界轴包围盒缩 —— 斜墙上后者会把檐板撑成方块。
      if (parseLedgeHandle(hit.handle)) {
        const frame = ledgeFrameOfGroup(hit.id);
        if (frame) {
          drag = { type: 'ledge', ref: { type: 'group', id: hit.id }, handle: hit.handle, frame };
          if (callbacks.onEditStart) callbacks.onEditStart({ type: 'group', id: hit.id });
          svg.setPointerCapture(event.pointerId);
          return;
        }
      }
      // 窗户的两个沿墙手柄：拖起来只改沿墙宽（斜墙也按窗自己的方向算，不碰包围盒）。
      if (parseOpeningHandle(hit.handle)) {
        const frame = openingFrameOfGroup(hit.id);
        if (frame) {
          drag = { type: 'opening', ref: { type: 'group', id: hit.id }, handle: hit.handle, frame };
          if (callbacks.onEditStart) callbacks.onEditStart({ type: 'group', id: hit.id });
          svg.setPointerCapture(event.pointerId);
          return;
        }
      }
      if (/^cw:(-?1)$/.test(hit.handle || '')) {
        const cutToolRec = toolRecordOfGroup(hit.id);
        const cf = cutFrameOfTool(cutToolRec, model.tools || []);
        if (cf) {
          drag = {
            type: 'cut', ref: { type: 'group', id: hit.id },
            sign: Number(String(hit.handle).slice(3)) > 0 ? 1 : -1,
            frame: cf,
            center: cf.center.slice(), width: cf.width, height: cf.height,
          };
          if (callbacks.onEditStart) callbacks.onEditStart({ type: 'group', id: hit.id });
          svg.setPointerCapture(event.pointerId);
          return;
        }
      }
      // 边中点手柄带一个 0（cf:1:0 / cf:0:-1 …），角手柄两个都是 ±1：两种都要认。
      const cfHandle = /^cf:(-?1|0):(-?1|0)$/.exec(hit.handle || '');
      if (cfHandle) {
        const cutToolRec = toolRecordOfGroup(hit.id);
        const cf = cutFrameOfTool(cutToolRec, model.tools || []);
        if (cf && cf.plane === 'floor') {
          drag = {
            type: 'cutfloor', ref: { type: 'group', id: hit.id },
            sx: Number(cfHandle[1]), sy: Number(cfHandle[2]),
            frame: cf,
            center: cf.center.slice(), width: cf.width, height: cf.height,
          };
          if (callbacks.onEditStart) callbacks.onEditStart({ type: 'group', id: hit.id });
          svg.setPointerCapture(event.pointerId);
          return;
        }
      }
      const planTool = toolRecordOfGroup(hit.id);
      const planFrame = planTool ? planFrameFromBox(planBoxOf(planTool), { type: 'group', id: hit.id }) : null;
      drag = {
        type: 'resize', ref: { type: 'group', id: hit.id }, handle: hit.handle,
        orig: planFrame ? null : box.slice(), plan: planFrame,
      };
      if (callbacks.onEditStart) callbacks.onEditStart({ type: 'group', id: hit.id });
      svg.setPointerCapture(event.pointerId);
      return;
    }
    callbacks.onSelect({ type: hit.type, id: hit.id }, { x: event.clientX, y: event.clientY, add: false });
    const [wx, wy] = screenToWorld(sx, sy);
    // 标记是点：拖动 = 只改 pos 的 x / y（z 不动），走与构件同一套 onGeometry → setRefAabb。
    if (hit.type === 'marker' && !hit.handle) {
      const marker = (model.markers || []).find((item) => item.id === hit.id) || null;
      if (!marker) return;
      const p = marker.pos;
      drag = { type: 'move', ref: { type: 'marker', id: hit.id }, start: [wx, wy], orig: [p[0], p[0], p[1], p[1], p[2], p[2]] };
      if (callbacks.onEditStart) callbacks.onEditStart({ type: 'marker', id: hit.id });
      return;
    }
    // 引导目的（体验层）：点住菱形图标直接拖落点（只改 pos，走与标记同一套 onGeometry）。
    if (hit.type === 'guide' && !hit.handle) {
      const guide = (model.guides || []).find((item) => item.id === hit.id) || null;
      if (!guide || !Array.isArray(guide.pos)) return;
      const p = guide.pos;
      drag = { type: 'move', ref: { type: 'guide', id: hit.id }, start: [wx, wy], orig: [p[0], p[0], p[1], p[1], p[2], p[2]] };
      if (callbacks.onEditStart) callbacks.onEditStart({ type: 'guide', id: hit.id });
      return;
    }
    // 路线节点：选中后按住可拖（拖过 3px 才算拖动，拖动中不吸附）；位置改动交给主控 onRouteNodeDrag。
    if (hit.type === 'route-node' && !hit.handle) {
      const node = (model.routeNodes || []).find((item) => item && String(item.id || '') === String(hit.id)) || null;
      if (!node) return;
      drag = {
        type: 'route-node',
        nodeId: String(node.id),
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        started: false,
        lastPos: null,
      };
      svg.setPointerCapture(event.pointerId);
      return;
    }
    if (hit.type === 'water' && !hit.handle) {
      const body = (model.waterBodies || []).find((item) => item.id === hit.id) || null;
      const box = body ? waterBodyBox(body) : null;
      if (!box) return;
      drag = { type: 'move', ref: { type: 'water', id: hit.id }, start: [wx, wy], orig: box };
      if (callbacks.onEditStart) callbacks.onEditStart({ type: 'water', id: hit.id });
      return;
    }
    if (hit.type === 'proto' && !hit.handle) {
      // 机关落点（2026-12-20 机关线）：点住直接拖，只改这一处 pos 的 x / y（z 不动）。
      const p = ((model.prototypes && model.prototypes.placements) || []).find((item) => item && item.id === hit.id) || null;
      if (!p || !Array.isArray(p.pos)) return;
      const pos = p.pos;
      drag = { type: 'move', ref: { type: 'proto', id: hit.id }, start: [wx, wy], orig: [pos[0], pos[0], pos[1], pos[1], pos[2], pos[2]] };
      if (callbacks.onEditStart) callbacks.onEditStart({ type: 'proto', id: hit.id });
      return;
    }
    if (hit.handle) {
      const shape = hit.type === 'shape' ? model.shapes.find((item) => item.id === hit.id) : null;
      const planTool = shape ? toolOfShape(shape) : null;
      const planFrame = planTool ? planFrameFromBox(planBoxOf(planTool), hit) : null;
      drag = { type: 'resize', ref: hit, handle: hit.handle, orig: null, plan: planFrame };
      if (callbacks.onEditStart) callbacks.onEditStart(hit);
    } else {
      // 画布上只有构件能选中：区域框 / 标记不画，也就点不到。
      const entity = hit.type === 'shape' ? model.shapes.find((s) => s.id === hit.id) : null;
      if (!entity) return;
      const group = entity.group || '';
      if (group) {
        const box = groupAabbOf(group);
        if (!box) return;
        const ref = { type: 'group', id: group };
        drag = { type: 'move', ref, start: [wx, wy], orig: box };
        if (callbacks.onEditStart) callbacks.onEditStart(ref);
      } else {
        const orig = entity.aabb.slice();
        drag = { type: 'move', ref: hit, start: [wx, wy], orig };
        if (callbacks.onEditStart) callbacks.onEditStart(hit);
      }
    }
    svg.setPointerCapture(event.pointerId);
  });

  svg.addEventListener('pointermove', (event) => {
    if (!model) return;
    // 旋转拖动：按「指针相对中心转过的角度」实时预览；Shift 按 15° 吸附，敲了数字就以数字为准。
    if (rotate) {
      rotate.lastClient = [event.clientX, event.clientY];
      if (typedRotateValue() == null) {
        let angle = normDeg(pointerAngleDeg(event) - rotate.startAngle);
        if (event.shiftKey) angle = normDeg(Math.round(angle / 15) * 15);
        rotate.angle = angle;
        if (Math.abs(angle) > 0.01) rotate.moved = true;
        if (callbacks.onRotate) callbacks.onRotate(rotate.ref, angle);
        showRotateHint(event.clientX, event.clientY, `${Math.round(angle * 10) / 10}°`);
      } else {
        showRotateHint(event.clientX, event.clientY, `${typedRotateValue()}°`);
      }
      return;
    }
    // 拖坐标轴：只取鼠标位移在这根轴屏幕方向上的投影，按吸附取整后交给主控落数据。
    if (gizmoDrag) {
      const dx = event.clientX - gizmoDrag.sx;
      const dy = event.clientY - gizmoDrag.sy;
      const meters = (dx * gizmoDrag.dir[0] + dy * gizmoDrag.dir[1]) / gizmoDrag.ppm;
      const step = snapOn ? (model.snap || 0.1) : 0;
      const total = step ? snap(meters, step) : roundTo(meters);
      if (!gizmoDrag.started) {
        if (callbacks.onAxisStart && callbacks.onAxisStart() === false) { gizmoDrag = null; return; }
        gizmoDrag.started = true;
      }
      if (Math.abs(total - gizmoDrag.total) > 1e-9) {
        gizmoDrag.total = total;
        if (callbacks.onAxisMove) callbacks.onAxisMove(gizmoDrag.axis, total);
      }
      return;
    }
    const [sx, sy] = localPoint(event);
    // 量尺模式：只更新吸附 / 橡皮筋（重画量尺图层 + 报读数出去），不碰选择与拖拽。
    if (measure && measure.on && !drag) {
      const point = measurePointAt(sx, sy, Boolean(event.shiftKey));
      const prev = measureHover;
      measureHover = point;
      if (!prev || !point || prev.x !== point.x || prev.y !== point.y || prev.z !== point.z || prev.kind !== point.kind) {
        paintMeasureLayer();
        if (callbacks.onMeasureHover) callbacks.onMeasureHover(point);
      }
      return;
    }
    const [wx, wy] = screenToWorld(sx, sy);
    if (marquee) {
      marquee.x1 = sx;
      marquee.y1 = sy;
      render();
      return;
    }
    if (createDrag) {
      createDrag.cur = [wx, wy];
      callbacks.onHover([wx, wy]);
      render();
      return;
    }
    if (pathDraft) {
      // 正在起草期坡度框里打字：不重画（整块 SVG 重建会销毁输入框、丢焦点与未提交的值）。
      const activeSlope = document.activeElement;
      if (activeSlope && activeSlope.classList && activeSlope.classList.contains('s2-slope-input')) return;
      const step = snapOn ? (model.snap || 0.1) : 0;
      const prev = pathDraft.points[pathDraft.points.length - 1];
      let hover = draftPoint([wx, wy], prev, step, Boolean(event.shiftKey));
      if (tool && tool.id === 'stair' && pathDraft.points.length >= 2) {
        const snapped = snapStairNextPoint(pathDraft.points, [wx, wy]);
        if (snapped) hover = snapped.point;
      }
      pathDraft.hover = hover;
      render();
      return;
    }
    if (pathEdit) {
      const step = (event.shiftKey || !snapOn) ? 0 : (model.snap || 0.1);
      const orig = pathEdit.orig;
      // 拖端点 / 拖段只改 x / y：第三分量原样带着，坡度不被抹平（TASK-036 §6.5）。
      const points = orig.map(pathPointWithZ);
      if (pathEdit.kind === 'point' && pathEdit.free) {
        // 楼梯：起点 / 终点自由拖（x、y 都跟手）。
        const index = pathEdit.index;
        points[index][0] = step ? snap(wx, step) : roundTo(wx);
        points[index][1] = step ? snap(wy, step) : roundTo(wy);
      } else if (pathEdit.kind === 'point' && pathEdit.closed && isAxisAlignedRing(orig)) {
        // 目前是横平竖直的多边形：拖顶点时把相邻两点的共享坐标一起带走，
        // 相邻两条边仍然是水平 / 垂直（其余边本来就不受影响）。
        const n = orig.length;
        const index = pathEdit.index;
        const prevIndex = (index - 1 + n) % n;
        const nextIndex = (index + 1) % n;
        points[index][0] = step ? snap(wx, step) : roundTo(wx);
        points[index][1] = step ? snap(wy, step) : roundTo(wy);
        if (Math.abs(orig[index][0] - orig[prevIndex][0]) < 1e-6) points[prevIndex][0] = points[index][0];
        else points[prevIndex][1] = points[index][1];
        if (Math.abs(orig[index][0] - orig[nextIndex][0]) < 1e-6) points[nextIndex][0] = points[index][0];
        else points[nextIndex][1] = points[index][1];
      } else if (pathEdit.kind === 'point' && pathEdit.closed) {
        // 已经带斜边的多边形：顶点自由拖（拖动就是改形状，不再强求横平竖直）。
        const index = pathEdit.index;
        points[index][0] = step ? snap(wx, step) : roundTo(wx);
        points[index][1] = step ? snap(wy, step) : roundTo(wy);
      } else if (pathEdit.kind === 'point') {
        const index = pathEdit.index;
        const other = index === 0 ? 1 : orig.length - 2;
        const axis = Math.abs(orig[other][0] - orig[index][0]) >= Math.abs(orig[other][1] - orig[index][1]) ? 'x' : 'y';
        if (axis === 'x') points[index][0] = step ? snap(wx, step) : roundTo(wx);
        else points[index][1] = step ? snap(wy, step) : roundTo(wy);
      } else {
        const index = pathEdit.index;
        const a = orig[index];
        const b = orig[(index + 1) % orig.length];
        const axis = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 'x' : 'y';
        const perp = axis === 'x' ? 1 : 0;
        const now = perp === 1 ? wy : wx;
        let delta = now - pathEdit.start[perp];
        if (step) delta = snap(delta, step);
        points[index][perp] = roundTo(a[perp] + delta);
        points[(index + 1) % orig.length][perp] = roundTo(b[perp] + delta);
      }
      if (pathEdit.waterId) {
        if (callbacks.onWaterPathEdit) callbacks.onWaterPathEdit(pathEdit.waterId, points);
      } else if (callbacks.onPathEdit) callbacks.onPathEdit(pathEdit.toolId, points);
      return;
    }
    if (drag && drag.type === 'route-node') {
      // 拖过 3px 才算拖动（拖动中不吸附）：start → move…；松手 end 由 endDrag 发。
      if (!drag.started && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) > 3) {
        drag.started = true;
        if (callbacks.onRouteNodeDrag) callbacks.onRouteNodeDrag(drag.nodeId, 'start', null);
      }
      if (drag.started) {
        drag.lastPos = [round3(wx), round3(wy)];
        if (callbacks.onRouteNodeDrag) callbacks.onRouteNodeDrag(drag.nodeId, 'move', drag.lastPos);
      }
      return;
    }
    if (!drag) {
      const hoverHit = pick(event);
      const hoverKey = hoverHit && !hoverHit.handle
        && ['marker', 'guide', 'encounter', 'trigger-zone', 'proto', 'water', 'route-node'].includes(hoverHit.type)
        ? (hoverHit.type + ':' + hoverHit.id) : '';
      if (hoverKey !== hoverContentKey) {
        hoverContentKey = hoverKey;
        render();
      }
      callbacks.onHover([wx, wy]);
      return;
    }
    if (drag.type === 'pan') {
      // 松手前拖过 4px = 真的要平移，不再是「Shift 点构件」。
      if (shiftTap && Math.hypot(event.clientX - shiftTap.x, event.clientY - shiftTap.y) > 4) shiftTap = null;
      view.panX = drag.panX + (sx - drag.sx);
      view.panY = drag.panY + (sy - drag.sy);
      render();
      return;
    }
    const noSnap = event.shiftKey || !snapOn;
    const step = noSnap ? 0 : (model.snap || 0.1);
    if (drag.type === 'move') {
      const orig = drag.orig;
      const dx = wx - drag.start[0];
      const dy = wy - drag.start[1];
      const nx = aabbWithSnap(orig[0] + dx, orig[1] + dx, step);
      const ny = aabbWithSnap(orig[2] + dy, orig[3] + dy, step);
      callbacks.onGeometry(drag.ref, [nx[0], nx[1], ny[0], ny[1], orig[4], orig[5]]);
    } else if (drag.type === 'resize') {
      const handle = HANDLES.find((h) => h.id === drag.handle);
      if (!handle) return;
      if (drag.plan) {
        // 转过角度的矩形：把手柄位置换算成框的局部坐标再改两条边，内角不变。
        const plan = resizePlanByHandle(drag.plan, drag.handle, wx, wy, step);
        if (plan && callbacks.onPlanGeometry) callbacks.onPlanGeometry(drag.ref, plan);
        return;
      }
      if (!drag.orig) {
        if (drag.ref.type === 'group') {
          const box = groupAabbOf(drag.ref.id);
          if (!box) return;
          drag.orig = box.slice();
        } else {
          const entity = drag.ref.type === 'shape'
            ? model.shapes.find((s) => s.id === drag.ref.id)
            : null;
          if (!entity) return;
          drag.orig = entity.aabb.slice();
        }
      }
      const [u, v] = planProject(axisModeId, [wx, wy]);
      callbacks.onGeometry(drag.ref, applyHandle(drag.orig, handle, u, v, step));
    } else if (drag.type === 'ledge') {
      // 挂墙窄檐的斜手柄：按檐板自己的两轴算「沿墙长 / 挑出 / 檐板中心」，交给主控写回参数。
      // 檐板必须贴墙（D1），所以靠墙那一面永远不动 —— 挑出只从墙面往外长。
      const plan = resizeLedgeByHandle(drag.frame, drag.handle, [wx, wy], step);
      if (plan && callbacks.onLedgeGeometry) callbacks.onLedgeGeometry(drag.ref, plan);
    } else if (drag.type === 'opening') {
      // 窗户的横向手柄：只算「沿墙宽 + 洞口中心」，窗高 / 窗台高不受影响。
      const plan = resizeOpeningByHandle(drag.frame, drag.handle, [wx, wy], step);
      if (plan && callbacks.onOpeningGeometry) callbacks.onOpeningGeometry(drag.ref, plan);
    } else if (drag.type === 'cutfloor') {
      // 地板剔除的八个手柄：拖到哪条边 / 角，对应的边跟手、对边不动；宽和深都在平面内改。
      const cf = drag.frame;
      const ux = cf.u[0];
      const uy = cf.u[1];
      const vx = cf.v[0];
      const vy = cf.v[1];
      let width = drag.width;
      let depth = drag.height;
      let cu = 0;
      let cv = 0;
      if (drag.sx !== 0) {
        let s = (wx - drag.center[0]) * ux + (wy - drag.center[1]) * uy;
        if (step) s = snap(s, step);
        const anchor = -drag.sx * drag.width / 2;
        width = roundTo(Math.max(CUT_MIN_SIZE, drag.sx > 0 ? s - anchor : anchor - s));
        cu = anchor + drag.sx * width / 2;
      }
      if (drag.sy !== 0) {
        let s = (wx - drag.center[0]) * vx + (wy - drag.center[1]) * vy;
        if (step) s = snap(s, step);
        const anchor = -drag.sy * drag.height / 2;
        depth = roundTo(Math.max(CUT_MIN_SIZE, drag.sy > 0 ? s - anchor : anchor - s));
        cv = anchor + drag.sy * depth / 2;
      }
      const center = [
        roundTo(drag.center[0] + ux * cu + vx * cv),
        roundTo(drag.center[1] + uy * cu + vy * cv),
        drag.center[2],
      ];
      if (callbacks.onCutGeometry) {
        callbacks.onCutGeometry(drag.ref, { center, width, height: depth });
      }
    } else if (drag.type === 'cut') {
      // 剔除的沿墙手柄：拖哪端，哪端跟手、另一端不动；只改宽，高 / 中心高度不动。
      const ux = drag.frame.u[0];
      const uy = drag.frame.u[1];
      let s = (wx - drag.center[0]) * ux + (wy - drag.center[1]) * uy;
      if (step) s = snap(s, step);
      const half = drag.width / 2;
      let width = half + drag.sign * s;
      if (!(width >= CUT_MIN_SIZE)) width = CUT_MIN_SIZE;
      width = roundTo(width);
      const mid = -drag.sign * half + drag.sign * width / 2;
      const center = [
        roundTo(drag.center[0] + ux * mid),
        roundTo(drag.center[1] + uy * mid),
        drag.center[2],
      ];
      if (callbacks.onCutGeometry) {
        callbacks.onCutGeometry(drag.ref, { center, width, height: drag.height });
      }
    }
  });

  function finishCreate(event, cancelled) {
    const started = createDrag;
    createDrag = null;
    try { svg.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
    if (cancelled || !started || !tool) { render(); return; }
    const [sx, sy] = localPoint(event);
    const [wx, wy] = screenToWorld(sx, sy);
    const dx = wx - started.start[0];
    const dy = wy - started.start[1];
    const click = Math.hypot(sx - started.sx, sy - started.sy) < 4;
    if (started.cut) {
      const target = started.cut.target;
      const rad = (Number(target.yaw) || 0) * (Math.PI / 180);
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      if (target.plane === 'mountain') {
        // 山体缺口（3b-3a）：平面里的轴对齐矩形；松手产出 center = [cx, cy, 山体底面 z]、yaw = 0、
        // width × height = 矩形的 X × Y；不带 plane、不带 depth（挖穿）。点一下不拖 = 默认 1.2 × 1.2 m。
        const halfL = target.length / 2;
        const halfD = target.depth / 2;
        const clampX = (v) => Math.max(target.center[0] - halfL, Math.min(target.center[0] + halfL, v));
        const clampY = (v) => Math.max(target.center[1] - halfD, Math.min(target.center[1] + halfD, v));
        const curX = clampX(wx);
        const curY = clampY(wy);
        const startX = clampX(started.cut.startX);
        const startY = clampY(started.cut.startY);
        let width;
        let depth;
        let cx;
        let cy;
        if (click) {
          width = Math.min(CUT_DEFAULT_WIDTH, target.length);
          depth = Math.min(CUT_DEFAULT_HEIGHT, target.depth);
          cx = startX;
          cy = startY;
        } else {
          width = Math.abs(curX - startX);
          depth = Math.abs(curY - startY);
          if (width < CUT_MIN_SIZE || depth < CUT_MIN_SIZE) {
            // 矩形太小：按现有 CUT_MIN_SIZE 口径判 miss。
            if (callbacks.onCutMiss) callbacks.onCutMiss();
            render();
            return;
          }
          cx = (startX + curX) / 2;
          cy = (startY + curY) / 2;
        }
        width = roundTo(Math.min(width, target.length));
        depth = roundTo(Math.min(depth, target.depth));
        cx = roundTo(Math.max(target.center[0] - halfL + width / 2, Math.min(target.center[0] + halfL - width / 2, cx)));
        cy = roundTo(Math.max(target.center[1] - halfD + depth / 2, Math.min(target.center[1] + halfD - depth / 2, cy)));
        render();
        if (callbacks.onCreate) {
          callbacks.onCreate({
            tool: 'cut',
            cut: {
              center: [cx, cy, target.center[2]], yaw: 0,
              width, height: depth, hostToolId: target.hostId,
            },
          });
        }
        return;
      }
      if (target.plane === 'floor') {
        const vx = -uy;
        const vy = ux;
        const halfL = target.length / 2;
        const halfD = target.depth / 2;
        const curAlong = Math.max(-halfL, Math.min(halfL,
          (wx - target.center[0]) * ux + (wy - target.center[1]) * uy));
        const curDown = Math.max(-halfD, Math.min(halfD,
          (wx - target.center[0]) * vx + (wy - target.center[1]) * vy));
        const startAlong = started.cut.startAlong;
        const startDown = started.cut.startDown;
        let width;
        let depth;
        let midAlong;
        let midDown;
        if (click) {
          width = Math.min(CUT_DEFAULT_WIDTH, target.length);
          depth = Math.min(CUT_DEFAULT_HEIGHT, target.depth);
          midAlong = startAlong;
          midDown = startDown;
        } else {
          width = Math.abs(curAlong - startAlong);
          depth = Math.abs(curDown - startDown);
          if (width < CUT_MIN_SIZE || depth < CUT_MIN_SIZE) { render(); return; }
          midAlong = (startAlong + curAlong) / 2;
          midDown = (startDown + curDown) / 2;
        }
        width = Math.min(width, target.length);
        depth = Math.min(depth, target.depth);
        if (width < CUT_MIN_SIZE || depth < CUT_MIN_SIZE) { render(); return; }
        midAlong = Math.max(-halfL + width / 2, Math.min(halfL - width / 2, midAlong));
        midDown = Math.max(-halfD + depth / 2, Math.min(halfD - depth / 2, midDown));
        const cx = target.center[0] + ux * midAlong + vx * midDown;
        const cy = target.center[1] + uy * midAlong + vy * midDown;
        render();
        if (callbacks.onCreate) {
          callbacks.onCreate({
            tool: 'cut',
            cut: {
              center: [cx, cy, target.center[2]], yaw: target.yaw,
              width, height: depth, plane: 'floor', hostToolId: target.hostId,
            },
          });
        }
        return;
      }
      const half = target.length / 2;
      const curAlong = Math.max(-half, Math.min(half,
        (wx - target.center[0]) * ux + (wy - target.center[1]) * uy));
      const startAlong = started.cut.startAlong;
      const height = Math.max(CUT_MIN_SIZE, Math.min(CUT_DEFAULT_HEIGHT, target.height));
      let width = click ? Math.min(CUT_DEFAULT_WIDTH, target.length) : Math.abs(curAlong - startAlong);
      if (!click && width < CUT_MIN_SIZE) width = CUT_MIN_SIZE;
      width = Math.min(width, target.length);
      if (width < CUT_MIN_SIZE) { render(); return; }
      let mid = click ? startAlong : (startAlong + curAlong) / 2;
      mid = Math.max(-half + width / 2, Math.min(half - width / 2, mid));
      const cx = target.center[0] + ux * mid;
      const cy = target.center[1] + uy * mid;
      const zc = (Number(target.z0) + Number(target.z1)) / 2;
      render();
      if (callbacks.onCreate) {
        callbacks.onCreate({
          tool: 'cut',
          cut: {
            center: [cx, cy, zc], yaw: target.yaw, width, height, hostToolId: target.hostId,
          },
        });
      }
      return;
    }
    const direction = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    let x0 = started.start[0];
    let x1 = wx;
    let y0 = started.start[1];
    let y1 = wy;
    if (click) { x1 = x0; y1 = y0; }
    const step = (event.shiftKey || !snapOn) ? 0 : (model.snap || 0.1);
    if (step) {
      x0 = snap(x0, step); x1 = snap(x1, step);
      y0 = snap(y0, step); y1 = snap(y1, step);
    }
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    render();
    if (callbacks.onCreate) {
      callbacks.onCreate({
        tool: tool.id, x0, x1, y0, y1, direction, click,
        // 初始点击位置：房间类型的基础高度按这一点判断（主控取它下面的能站面 → 选中层 → 1F）。
        startX: started.start[0], startY: started.start[1],
      });
    }
  }

  function endDrag(event, cancelled = false) {
    // 路线节点拖动松手：拖过才发 end / cancel；没拖过的只是点选（选中已在按下时发过）。
    if (drag && drag.type === 'route-node') {
      const nodeDrag = drag;
      drag = null;
      try {
        svg.releasePointerCapture(event && event.pointerId != null ? event.pointerId : nodeDrag.pointerId);
      } catch { /* 忽略 */ }
      if (nodeDrag.started && callbacks.onRouteNodeDrag) {
        if (cancelled) {
          callbacks.onRouteNodeDrag(nodeDrag.nodeId, 'cancel', null);
        } else {
          const [sx, sy] = event && event.clientX != null ? localPoint(event) : [0, 0];
          const [wx, wy] = screenToWorld(sx, sy);
          callbacks.onRouteNodeDrag(nodeDrag.nodeId, 'end', [round3(wx), round3(wy)]);
        }
      }
      return;
    }
    // 旋转松手：拖动过 / 敲过数字就提交（一步撤销），没动过就撤销这次空编辑。
    if (rotate) {
      finishRotate(event, cancelled, !cancelled);
      return;
    }
    // 拖坐标轴松手：提交一次（主控在 onAxisEnd 里 commitEdit），松开时不再走别的拖拽分支。
    if (gizmoDrag) {
      const axisDragState = gizmoDrag;
      gizmoDrag = null;
      try { svg.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
      if (axisDragState.started && callbacks.onAxisEnd) callbacks.onAxisEnd();
      return;
    }
    // Shift 点（按住没拖动）：加选 / 减选。拖动过就是平移，这只手势已在 pointermove 里清掉。
    const shiftTapAtUp = shiftTap;
    shiftTap = null;
    if (shiftTapAtUp && !cancelled && callbacks.onSelect) {
      callbacks.onSelect(shiftTapAtUp.ref, { x: shiftTapAtUp.x, y: shiftTapAtUp.y, add: true });
    }
    if (marquee) {
      const box = marquee;
      marquee = null;
      try { svg.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
      const w = Math.abs(box.x1 - box.x0);
      const h = Math.abs(box.y1 - box.y0);
      render();
      if (cancelled) return;
      // 只是点了一下空白（没拖动）：清选中；按住 Shift 时保留原集合。
      if (w < 4 && h < 4) {
        if (!box.add && callbacks.onSelect) callbacks.onSelect(null);
        return;
      }
      const [ax, ay] = screenToWorld(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1));
      const [bx, by] = screenToWorld(Math.max(box.x0, box.x1), Math.max(box.y0, box.y1));
      const x0 = Math.min(ax, bx);
      const x1 = Math.max(ax, bx);
      const y0 = Math.min(ay, by);
      const y1 = Math.max(ay, by);
      const ids = [];
      for (const shape of model ? model.shapes : []) {
        if (levelFilter >= 0 && shape.levelIndex !== levelFilter) continue;
        const a = shape.aabb;
        if (a[1] < x0 || a[0] > x1 || a[3] < y0 || a[2] > y1) continue;
        ids.push(shape.id);
      }
      // 标记按点判：落进框里就选中（多选可与构件混选）。
      const rect = { x0, x1, y0, y1 };
      const markerIds = [];
      for (const marker of (model ? (model.markers || []) : [])) {
        if (levelFilter >= 0 && marker.levelIndex !== levelFilter) continue;
        if (!markerInRect(marker.pos, rect)) continue;
        markerIds.push(marker.id);
      }
      if (callbacks.onSelectMany) callbacks.onSelectMany(ids, { add: box.add, markerIds });
      return;
    }
    if (pathEdit) {
      pathEdit = null;
      try { svg.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
      if (!cancelled && callbacks.onCommit) callbacks.onCommit();
      return;
    }
    if (createDrag) { finishCreate(event, cancelled); return; }
    if (!drag) return;
    const wasEdit = drag.type === 'move' || drag.type === 'resize' || drag.type === 'ledge'
      || drag.type === 'opening' || drag.type === 'cut';
    drag = null;
    try { svg.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
    if (wasEdit) callbacks.onCommit();
  }

  svg.addEventListener('pointerup', (event) => endDrag(event, false));
  svg.addEventListener('pointercancel', (event) => endDrag(event, true));
  svg.addEventListener('dblclick', (event) => {
    // 选点中双击 = 连落两个航点（两次 pointerdown 已处理），不要再触发双击构件 / 结束折线。
    if (patrolPicking) { event.preventDefault(); return; }
    if (routeTool.active) { event.preventDefault(); return; }
    if (guideNodePick || guideChildPick) { event.preventDefault(); return; }
    if (tool && tool.path && pathDraft) {
      event.preventDefault();
      finishPath();
      return;
    }
    // 双击构件：交给宿主判断「是不是在用户编组里」→ 进组单选（PLAN §10.3.5）。
    const hit = pick(event);
    if (hit && callbacks.onDblClick) callbacks.onDblClick({ type: hit.type, id: hit.id });
  });
  svg.addEventListener('contextmenu', (event) => event.preventDefault());

  /** 路线 Esc：拖节点中 → 中断拖动（cancel）；工具激活且正在放置 / 连线 → onRouteCancel()。 */
  function onRouteKey(event) {
    if (!event || event.key !== 'Escape') return;
    const tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (drag && drag.type === 'route-node') {
      const nodeDrag = drag;
      drag = null;
      try { if (svg.releasePointerCapture) svg.releasePointerCapture(nodeDrag.pointerId); } catch { /* 忽略 */ }
      if (nodeDrag.started && callbacks.onRouteNodeDrag) callbacks.onRouteNodeDrag(nodeDrag.nodeId, 'cancel', null);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (routeTool.active && routeTool.mode !== '') {
      event.preventDefault();
      event.stopPropagation();
      if (callbacks.onRouteCancel) callbacks.onRouteCancel();
    }
  }
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('keydown', onRouteKey, true);

  svg.addEventListener('wheel', (event) => {
    event.preventDefault();
    const [sx, sy] = localPoint(event);
    const before = screenToWorld(sx, sy);
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    view.zoom = Math.min(40, Math.max(0.15, view.zoom * factor));
    computeLayout();
    const after = screenToWorld(sx, sy);
    view.panX += (after[0] - before[0]) * layout.k;
    view.panY -= (after[1] - before[1]) * layout.k;
    render();
  }, { passive: false });

  // 指针离开画布：收掉悬停临时显示的完整文字。
  svg.addEventListener('pointerleave', () => {
    if (!hoverContentKey) return;
    hoverContentKey = '';
    render();
  });

  function aabbWithSnap(lo, hi, step) {
    if (!step) return [lo, hi];
    const size = hi - lo;
    const snappedLo = snap(lo, step);
    return [snappedLo, roundTo(snappedLo + size)];
  }

  function niceStep(raw) {
    const steps = [0.5, 1, 2, 5, 10, 20, 50, 100];
    for (const s of steps) if (s >= raw) return s;
    return 100;
  }

  return {
    /** 换主题：把新配色换上后整幅重画（'keep' 不动缩放 / 平移，只换颜色）。 */
    setPalette(next) {
      palette = { ...(next || {}) };
      render('keep');
    },
    setModel(nextModel, nextSelection) {
      model = nextModel;
      selection = nextSelection;
      // 模型重建了（改参数 / 撤销 / 拖动）：bounds 变了也不重新适配，画面留在原处。
      keepOnBoundsChange = true;
      render();
    },
    setSelection(next) { selection = next; render(); },
    /**
     * 巡逻轨迹预览：开启后自己排 rAF（没有 rAF 退回 ~30fps 定时器），每帧只 render 2D；
     * 只把 encounter 图标画在采样点上，不改 model / doc，也不产快照。关闭立刻停表并恢复原位。
     * 幂等：重复传同一个状态不重新起表 / 不重复 render。
     */
    setPatrolPreview(enabled) {
      const next = Boolean(enabled);
      if (next === patrolPreviewOn) return patrolPreviewOn;
      if (!next) {
        patrolPreviewOn = false;
        stopPatrolFrames();
        patrolSamples = new Map();
        render();
        return false;
      }
      patrolPreviewOn = true;
      patrolPreviewStart = patrolClockNow();
      patrolSamples = new Map();
      render();
      schedulePatrolFrame();
      return true;
    },
    patrolPreviewActive() { return patrolPreviewOn; },
    /** 选点模式：传 marker id 进入（左键只追加航点），传空退出。只改视图交互状态。 */
    setPatrolPicking(markerId) {
      const id = markerId ? String(markerId) : '';
      if (patrolPicking === id) return;
      patrolPicking = id;
      // 进 / 出选点都丢掉正在进行的本地点选手势，免得松手时又把旧拖动提交掉。
      drag = null;
      createDrag = null;
      pathDraft = null;
      pathEdit = null;
      marquee = null;
      shiftTap = null;
      gizmoDrag = null;
      updateCursor();
      render();
    },
    patrolPickingId() { return patrolPicking; },
    /** 路线工具：{ active, mode: ''|'place'|'connect', kind, fromNodeId }。
     *  只改视图交互状态 + 光标，幂等；不碰数据。 */
    setRouteTool(next) {
      const src = next && typeof next === 'object' ? next : {};
      const mode = src.mode === 'place' || src.mode === 'connect' ? src.mode : '';
      const kind = ['main', 'secondary', 'capillary', 'special'].includes(String(src.kind || ''))
        ? String(src.kind) : 'main';
      const toolNext = {
        active: Boolean(src.active),
        mode,
        kind,
        fromNodeId: src.fromNodeId ? String(src.fromNodeId) : '',
      };
      if (routeTool.active === toolNext.active && routeTool.mode === toolNext.mode
        && routeTool.kind === toolNext.kind && routeTool.fromNodeId === toolNext.fromNodeId) return;
      routeTool = toolNext;
      drag = null;
      createDrag = null;
      pathDraft = null;
      pathEdit = null;
      marquee = null;
      shiftTap = null;
      gizmoDrag = null;
      updateCursor();
      render();
    },
    /** 路线连线动效：{ edgeId, t0 } | null。线段 0.25 秒从 a 端长到 b 端，播完自己停；
     *  null 立刻按完整画。只改视图，不碰 model / doc。 */
    setRouteAnim(next) {
      stopRouteAnimFrame();
      if (!next || typeof next !== 'object' || !next.edgeId) {
        routeAnim = null;
        render();
        return;
      }
      const t0 = Number(next.t0);
      const anim = { edgeId: String(next.edgeId), t0: Number.isFinite(t0) ? t0 : Date.now() };
      if (routeAnimProgress(anim, Date.now()) >= 1) {
        routeAnim = null;
        render();
        return;
      }
      routeAnim = anim;
      render();
      scheduleRouteAnimFrame();
    },
    /** 引导显示：分类筛选（不在筛选下的引导不画）+ 子节点总开关（不持久化，只改视图）。 */
    setGuideDisplay(next) {
      const opts = next && typeof next === 'object' ? next : {};
      const filter = String(opts.filter == null ? '' : opts.filter);
      const showChildren = Boolean(opts.showChildren);
      if (guideFilter === filter && guideChildrenOn === showChildren) return;
      guideFilter = filter;
      guideChildrenOn = showChildren;
      render();
    },
    /** 引导挂路线节点选点：传引导 id 进入（左键只点路线节点），传空退出。只改视图交互状态。 */
    setGuideNodePick(guideId) {
      const id = guideId ? String(guideId) : '';
      if (guideNodePick === id) return;
      guideNodePick = id;
      if (id) guideChildPick = '';
      drag = null;
      createDrag = null;
      pathDraft = null;
      pathEdit = null;
      marquee = null;
      shiftTap = null;
      gizmoDrag = null;
      updateCursor();
      render();
    },
    guideNodePickId() { return guideNodePick; },
    /** 引导独立节点选点：传引导 id 进入（左键在该处加一个独立节点），传空退出。 */
    setGuideChildPick(guideId) {
      const id = guideId ? String(guideId) : '';
      if (guideChildPick === id) return;
      guideChildPick = id;
      if (id) guideNodePick = '';
      drag = null;
      createDrag = null;
      pathDraft = null;
      pathEdit = null;
      marquee = null;
      shiftTap = null;
      gizmoDrag = null;
      updateCursor();
      render();
    },
    guideChildPickId() { return guideChildPick; },
    /** 多选集合（只影响高亮；手柄 / 路径编辑仍只认焦点那一件）。 */
    setSelectionSet(next) {
      selectionSet = Array.isArray(next) ? next.map((ref) => ({ type: ref.type, id: ref.id })) : [];
      render();
    },
    /** 量尺：{ on, points:[{x,y,z}], fallbackZ }。只画不写数据；关掉即清空量线。 */
    setMeasure(next) {
      measure = next && next.on
        ? {
          on: true,
          points: (next.points || []).filter((p) => p && Number.isFinite(p.x)),
          fallbackZ: Number.isFinite(Number(next.fallbackZ)) ? Number(next.fallbackZ) : 0,
        }
        : null;
      if (!measure) measureHover = null;
      updateCursor();
      paintMeasureLayer();
    },
    /** 概括图参考层：main 已按当前楼层过滤；这里只负责画。
     *  opts.keepView：只换显隐时保住取景 —— 开关参考层时画面一点不动、不缩放（2026-12-12 用户拍板）。 */
    setOverlay(items, visible, opts) {
      overlayItems = Array.isArray(items) ? items.slice() : [];
      overlayVisible = Boolean(visible);
      // keepView：参考层范围一变也跟着保画面（k 与视口中心的世界点不动）。
      // 换层 / 换图与以前一样重新适配 —— 只有主进程显式要 keepView 的那一次才保。
      keepOnBoundsChange = Boolean(opts && opts.keepView);
      render();
    },
    /** 武装 / 取消地形工具：非空时左键拖框建控件。 */
    setTool(next) {
      tool = next && next.id
        ? {
          id: next.id,
          wallMounted: Boolean(next.wallMounted),
          path: Boolean(next.path),
          closed: Boolean(next.closed),
          decor: Boolean(next.decor),
          previewWidth: Number(next.previewWidth) || 0,
          pathHalf: Number(next.pathHalf) || 0,
          // 通道起点高度按「点中的构件」取时认哪一类（TAB 切「仅地面 / 任意组件」）；
          // 只对 corridor 生效，别的折线工具不用这个字段。
          startHeightMode: normalizeStartHeightMode(next.startHeightMode),
        }
        : null;
      createDrag = null;
      pathDraft = null;
      pathEdit = null;
      updateCursor();
      render();
    },
    pathActive() { return Boolean(pathDraft && pathDraft.points.length); },
    finishPath,
    cancelPath,
    /** 只换「通道起点高度按哪类构件判断」：不动草稿、不重建 —— 起草中途按 TAB 也不丢点。 */
    setStartHeightMode(next) {
      if (tool) tool.startHeightMode = normalizeStartHeightMode(next);
    },
    setStyle(next) { style = next; render(); },
    setLevelFilter(index) { levelFilter = index; render(); },
    setAxisMode(next) { axisModeId = next || 'ue'; render(); },
    setSnapEnabled(next) { snapOn = Boolean(next); },
    reset() { view = { zoom: 1, panX: 0, panY: 0 }; render('reflow'); },
    /** 换关卡：清掉视图状态，下一帧按新模型的 bounds 重新适配（不在旧模型上先画一帧）。 */
    refitNext() { view = { zoom: 1, panX: 0, panY: 0 }; pendingReflow = true; },
    /** 记「上次看到哪里」：视口中心对应的设计坐标 + 相对全图适配的缩放。隐藏时没有取景可记。 */
    viewState() {
      if (!model || !(width > 1.5) || !(height > 1.5) || !(layout.k > 0)) return null;
      const rect = host.getBoundingClientRect();
      if (!(rect.width > 1.5) || !(rect.height > 1.5)) return null;
      const [cx, cy] = screenToWorld(width / 2, height / 2);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
      return { zoom: view.zoom, cx, cy };
    },
    /** 还原「上次看到哪里」：按当前数据重新适配出一个基准，再把记下的世界点摆回视口中心。 */
    setViewState(saved) {
      if (!model || !saved) return false;
      const zoom = Number(saved.zoom);
      const cx = Number(saved.cx);
      const cy = Number(saved.cy);
      if (!(zoom > 0) || !Number.isFinite(zoom) || !Number.isFinite(cx) || !Number.isFinite(cy)) return false;
      const rect = host.getBoundingClientRect();
      if (!(rect.width > 1.5) || !(rect.height > 1.5)) return false;
      view.zoom = Math.min(40, Math.max(0.05, zoom));
      view.panX = 0;
      view.panY = 0;
      render('reflow');
      const [sx, sy] = worldToScreen(cx, cy);
      view.panX += width / 2 - sx;
      view.panY += height / 2 - sy;
      render();
      return true;
    },
    zoomBy(factor) {
      view.zoom = Math.min(40, Math.max(0.15, view.zoom * factor));
      render();
    },
    zoomLabel() { return `${Math.round(view.zoom * 100)}%`; },
    /** 定位（问题列表 / 命令面板跳转）：构件、标记都按同一个包围盒居中并放大。 */
    focus(ref) {
      if (!model || !ref) return;
      const box = aabbOfRef(ref);
      if (!box) return;
      const c = aabbCenter(box);
      view.zoom = Math.max(view.zoom, 2.2);
      render();
      const [sx, sy] = worldToScreen(c[0], c[1]);
      view.panX -= sx - width / 2;
      view.panY -= sy - height / 2;
      render();
    },
    /** F：把选中的东西摆到画面中心并按它的大小取景（大小件都占视口六成左右）。
     *  只动镜头，不切楼层 / 不改选中；用户的整组按整组成员并集取景。 */
    frame(ref) {
      if (!model || !ref) return false;
      const box = ref.type === 'ugroup' ? selectionUnionAabb() : aabbOfRef(ref);
      if (!box) return false;
      const plan = aabbToPlanBox(axisModeId, box);
      const fit = view.zoom > 0 && layout.k > 0 ? layout.k / view.zoom : 0;
      const zoom = focusZoomFor(
        Math.max(1e-3, plan.u1 - plan.u0), Math.max(1e-3, plan.v1 - plan.v0),
        width, height, fit,
      );
      if (zoom != null) view.zoom = zoom;
      render();
      const c = aabbCenter(box);
      const [sx, sy] = worldToScreen(c[0], c[1]);
      view.panX -= sx - width / 2;
      view.panY -= sy - height / 2;
      render();
      return true;
    },
    /** 新建东西之后的收尾（不缩放、不重新适配）：只在它跑出画面时补一次最小平移。
     *  在画面里就一点都不动 —— 「建完工具 / 节点画面跳一下」就是 focus() 把 zoom 抬到 2.2 干的。 */
    reveal(ref) {
      if (!model || !ref) return false;
      const box = aabbOfRef(ref);
      if (!box) return false;
      const [dx, dy] = boxShift(aabbRect(box));
      if (!dx && !dy) return false;
      view.panX += dx;
      view.panY += dy;
      render();
      return true;
    },
    render,
    /** mode：'keep' 右栏开合（每米像素 + 左上角偏移不变）/ 'center' 窗口缩放与切页签（中心锚定）/
     *  'reflow' 重新适配。默认 'center'：尺寸一变就保住画面中心，别跟着重排。 */
    resize(mode = 'center') { render(mode); },
    getSvg() { return svg; },
    /** 把一个世界平面点摆到画面中心（目标设计点文字跳转用；只动镜头，不改数据 / 不缩放）。 */
    centerOn(wx, wy) {
      if (!model) return false;
      render();
      const [sx, sy] = worldToScreen(Number(wx) || 0, Number(wy) || 0);
      view.panX -= sx - width / 2;
      view.panY -= sy - height / 2;
      render();
      return true;
    },
    /** 设计坐标 → 画布像素（房间中央按钮定位用）。 */
    project(wx, wy) { return worldToScreen(Number(wx) || 0, Number(wy) || 0); },
    /** 近旁快捷面板的定位锚点：图标在视口里的中心与半径（像素，相对画布）。 */
    markerScreenAnchor(markerId) {
      if (!model) return null;
      const marker = (model.markers || []).find((item) => item && item.id === markerId) || null;
      if (!marker || !Array.isArray(marker.pos) || !levelVisible(marker.levelIndex)) return null;
      const [x, y] = worldToScreen(Number(marker.pos[0]) || 0, Number(marker.pos[1]) || 0);
      const r = Math.max(17, (MARKER_ICON_SIZE / 2 + 6) * Math.max(0.01, Number(view.zoom) || 1));
      return { x, y, r };
    },
    /** 鼠标 client 坐标 → 设计世界平面坐标（局部调整选区用）。 */
    clientToWorld(clientX, clientY) {
      const rect = svg.getBoundingClientRect();
      return screenToWorld(clientX - rect.left, clientY - rect.top);
    },
  };
}

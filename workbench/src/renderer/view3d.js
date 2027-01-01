// 3D 视图：从同一份模型派生的块面。透视 / 俯览 / 楼层淡显 / 点选 / 平面拖动。
// 逐区白盒只立两样：概括图参考面（只读、不可 raycast）+ 工作台放置的组件。
// 区域框不立（数据仍在 level.json，别处照用）；标记点立成小球并可点选（TASK-042）；
// 三类占位体积自 TASK-044 起按尺寸立（§6.6，主脑裁决反转旧口径）。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { designToThree, threeToDesign, aabbToThree, axisMode } from '../shared/axis.js';
import { aabbCenter, unionAabb } from '../shared/geometry.js';
import { cameraBasis, fitDistanceForBox } from './camera-math.js';
import { axisViewAngles } from './axis-view.js';
import { SPEED_DEFAULT, clampSpeedScale, stepSpeedScale } from './view3d-speed.js';
import { viewOffsetForCanvas, minimalRevealShift, revealPanDistance, pixelsPerUnit } from './view3d-keep.js';
import { obbCorners, obbAxes } from '../shared/obb.js';
import { decorFrame, isDecor3dType } from '../shared/decor-rotation.js';
import { shapeColor, shapeOpacity, markerStyle, QUEST_ROLE_COLOR } from '../shared/model.js';
import { modelRefOf } from '../shared/model-library.js';
import { markerFacingOf, facingVector } from '../shared/marker-facing.js';
import {
  activePassiveLabel, bodySizeOf, bodyScaleOf, isMonsterMarker, isTriggerSummon,
  monsterFootprintOf,
} from '../shared/monster-rules.js';
import { createMonsterModel, createTriggerSummonModel } from './monster-models.js';
import { resolveLight, lightColorHex } from '../shared/light-types.js';
import { resolveSunlight, sunlightLighting } from '../shared/sunlight.js';
import { markerThreeFocus } from '../shared/marker-focus.js';
import {
  conceptMarkerSpec, conceptOfNode, conceptAspect, CONCEPT_MISSING_TEXT,
} from '../shared/concept.js';
import { patrolPointsWithOrigin } from '../shared/patrol-route.js';
import { routeNodeKindStyle, routeNodeTitle, routeNodeDetail } from './route-graph-view.js';
import { routeEdgeSurfacePath } from './route-surface.js';
import {
  guideCategoryMatches, guideStateShape, guideHasProblems, guideChildPaintPos, guideChildRoleLabel,
  guideFocusPoints, parseGuideChildRefId,
} from './guide-view.js';
import { draftPoint, segmentSlope, applySegmentSlope } from '../shared/corridor-slope.js';
import { snapStairNextPoint, toolLocalAxes, toolIdFromGroup, MOUNTAIN_FINALIZED_REASON, WATER_COLOR, WATERFALL_COLOR, DEFAULT_WATER_WIDTH, WATERFALL_DROP_THRESHOLD, waterFallPointOf, waterFallRecordsFromPaths, ceilingPreviewShapes } from '../shared/leveltools.js';
import { shapeStartHeight, startHeightMode as normalizeStartHeightMode } from '../shared/start-height.js';
import { isRoomTypeTool, roomBaseZ } from '../shared/room-base.js';
import { isSpanTool, isLinkHost } from '../shared/end-link.js';
import { buildHeightLabels } from '../shared/height-labels.js';
import { MARKER_ICON_SIZE } from '../shared/marker-presentation.js';
import { buildContentLabels, contentLabelLines, contentLabelTier } from '../shared/content-labels.js';
import { layoutContentLabels } from '../shared/content-label-layout.js';
import { fenceBars } from '../shared/fence.js';
import { stairTrimColor, stairTrimPlan } from './stair-trim.js';
import {
  CUT_MIN_SIZE, CUT_DEFAULT_WIDTH, CUT_DEFAULT_HEIGHT,
  cutFrameWithHost, cutTargetFromShape, isFloorCutTool, floorCutContainsPlanPoint,
} from '../shared/cut.js';
import { collectSnapPoints, pickSnap, measureReadout, SNAP_LABEL } from '../shared/measure.js';
import { zoneLinks } from '../shared/trigger-zones.js';
import {
  cameraRay, audioRing, cutsceneInfo, BATCH5_KINDS, AUDIO_TYPE_COLOR,
} from '../shared/batch5-geo.js';
import {
  planeDragMeters, scaleFactorFromDrag, snapScaleFactor, snapToStep,
} from '../shared/transform-gizmo.js';

/** 默认视角：方位 135°（斜 45°）+ 仰角 37°。「默认视角」按钮与相机初值共用这一份口径。 */
const DEFAULT_YAW = Math.PI * 0.75;
const DEFAULT_PITCH = THREE.MathUtils.degToRad(37);

// obb 的 12 个三角形：按 obbCorners 的角点顺序取外法向绕序（u x v = w 右手系）。
const OBB_FACE_INDICES = [
  0, 3, 2, 0, 2, 1,
  4, 5, 6, 4, 6, 7,
  0, 1, 5, 0, 5, 4,
  3, 7, 6, 3, 6, 2,
  0, 4, 7, 0, 7, 3,
  1, 2, 6, 1, 6, 5,
];

/** 网状路线线段：虚线分段 [起, 止]（沿线段长度方向，单位米）。 */
function routeDashSpans(len, width) {
  const dash = Math.max(0.4, width * 1.2);
  const gap = Math.max(0.25, width * 0.8);
  const spans = [];
  for (let s = 0; s < len; s += dash + gap) spans.push([s, Math.min(len, s + dash)]);
  return spans;
}

/** 折线光带离地高度（米）：贴在面上但不和地面 / 踏步顶面抢深度。 */
const ROUTE_RIBBON_LIFT = 0.06;

/** 去掉坏点 / 相邻重复点，返回 [x,y,z]（three 坐标）的新数组。 */
function routeCleanPolyline(points) {
  const out = [];
  for (const p of (Array.isArray(points) ? points : [])) {
    if (!Array.isArray(p) || p.length < 3) continue;
    const q = [Number(p[0]), Number(p[1]), Number(p[2])];
    if (!q.every(Number.isFinite)) continue;
    const prev = out[out.length - 1];
    if (prev && Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]) < 1e-6) continue;
    out.push(q);
  }
  return out;
}

/** 把一条折线按弧长切成虚线小段（特殊路线用）；实线就整条返回。 */
function routeRibbonSubpaths(points, dashed, dashWidth) {
  const src = routeCleanPolyline(points);
  if (src.length < 2) return [];
  if (!dashed) return [src];
  const cum = [0];
  for (let i = 1; i < src.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(
      src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1], src[i][2] - src[i - 1][2],
    ));
  }
  const total = cum[cum.length - 1];
  if (!(total > 1e-6)) return [];
  const at = (d) => {
    for (let i = 1; i < src.length; i += 1) {
      if (d <= cum[i] + 1e-9) {
        const span = cum[i] - cum[i - 1];
        const t = span > 1e-9 ? Math.max(0, Math.min(1, (d - cum[i - 1]) / span)) : 0;
        return [
          src[i - 1][0] + (src[i][0] - src[i - 1][0]) * t,
          src[i - 1][1] + (src[i][1] - src[i - 1][1]) * t,
          src[i - 1][2] + (src[i][2] - src[i - 1][2]) * t,
        ];
      }
    }
    return src[src.length - 1].slice();
  };
  const out = [];
  for (const [s0, e0] of routeDashSpans(total, dashWidth)) {
    const s = Math.max(0, s0);
    const e = Math.min(total, e0);
    if (!(e - s > 1e-4)) continue;
    const part = [at(s)];
    for (let i = 1; i < src.length - 1; i += 1) {
      if (cum[i] > s + 1e-6 && cum[i] < e - 1e-6) part.push(src[i].slice());
    }
    part.push(at(e));
    if (part.length >= 2) out.push(part);
  }
  return out;
}

/**
 * 沿折线铺一条宽度均匀的带面。
 * points: three 坐标 [[x,y,z],...]；width: 总宽（米）；
 * opts: { dashed, dashWidth, profile }；profile = [{ t:0..1 横向位置, color:THREE.Color, alpha }]。
 * 索引按「沿路逐排」排：供连线动效用 drawRange 从 a 端长到 b 端。
 */
function routeRibbonGeometry(points, width, opts = {}) {
  const profile = Array.isArray(opts.profile) && opts.profile.length >= 2 ? opts.profile : null;
  const parts = routeRibbonSubpaths(points, Boolean(opts.dashed), Number(opts.dashWidth) || width);
  if (!profile || !parts.length) return new THREE.BufferGeometry();
  const cols = profile.length;
  const pos = [];
  const col = [];
  const idx = [];
  const half = Math.max(0, Number(width) || 0) / 2;
  for (const part of parts) {
    const n = part.length;
    const sides = [];
    let lastSide = [1, 0];
    for (let i = 0; i < n; i += 1) {
      const a = part[Math.max(0, i - 1)];
      const b = part[Math.min(n - 1, i + 1)];
      let sx = -(b[2] - a[2]);
      let sz = b[0] - a[0];
      const l = Math.hypot(sx, sz);
      if (l > 1e-6) {
        sx /= l; sz /= l;
        lastSide = [sx, sz];
      } else {
        sx = lastSide[0]; sz = lastSide[1];
      }
      sides.push([sx, sz]);
    }
    const startRow = pos.length / 3 / cols;
    for (let i = 0; i < n; i += 1) {
      const [sx, sz] = sides[i];
      for (const stop of profile) {
        const off = (Number(stop.t) - 0.5) * 2 * half;
        pos.push(part[i][0] + sx * off, part[i][1], part[i][2] + sz * off);
        col.push(stop.color.r, stop.color.g, stop.color.b, Number(stop.alpha));
      }
    }
    for (let i = 0; i < n - 1; i += 1) {
      for (let k = 0; k < cols - 1; k += 1) {
        const a = (startRow + i) * cols + k;
        const b = a + 1;
        const c = (startRow + i + 1) * cols + k;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  geo.setIndex(idx);
  return geo;
}

/** 沿折线的细圆管（命中体 / 选中描边 / 引导关联描边用）。 */
function routePathTubeGeometry(points, radius) {
  const src = routeCleanPolyline(points);
  if (src.length < 2) return new THREE.BufferGeometry();
  const curve = new THREE.CatmullRomCurve3(src.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal');
  const len = curve.getLength();
  const segs = Math.min(420, Math.max(8, Math.ceil(len * 2)));
  return new THREE.TubeGeometry(curve, segs, radius, 6, false);
}

/** 折线弧长中点与那里的方向（中点方向箭头 / 圆点用）。 */
function routePathMidFrame(points) {
  const src = routeCleanPolyline(points);
  if (src.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < src.length; i += 1) {
    cum.push(cum[i - 1] + Math.hypot(
      src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1], src[i][2] - src[i - 1][2],
    ));
  }
  const half = cum[cum.length - 1] / 2;
  for (let i = 1; i < src.length; i += 1) {
    if (half <= cum[i] + 1e-9) {
      const span = cum[i] - cum[i - 1];
      const t = span > 1e-9 ? Math.max(0, Math.min(1, (half - cum[i - 1]) / span)) : 0;
      const point = [
        src[i - 1][0] + (src[i][0] - src[i - 1][0]) * t,
        src[i - 1][1] + (src[i][1] - src[i - 1][1]) * t,
        src[i - 1][2] + (src[i][2] - src[i - 1][2]) * t,
      ];
      const dir = [src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1], src[i][2] - src[i - 1][2]];
      const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      return { point, dir: [dir[0] / l, dir[1] / l, dir[2] / l] };
    }
  }
  return null;
}

export function createView3d(host, callbacks, initialPalette) {
  /** 画布取色（TASK-039）：颜色只由 main.js 的 canvasPalette() 从主题变量读好后推进来。 */
  let palette = { ...(initialPalette || {}) };
  /** 取一个画布色；主题还没推进来时先不着色（null），推到之后立刻补上。 */
  const ink = (key) => palette[key] || null;
  /** 取参考层分类色。 */
  const catColor = (kind) => (palette.cat && palette.cat[kind]) || null;
  /** 数据色换主题：关卡数据里的图例 / 参考层色不动，建材质前按主题系数压明度。
   *  系数与换算法都在 main.js 的取色入口里，这里不写死色值、不按主题分支。 */
  const tune = (color) => (typeof palette.dim === 'function' ? palette.dim(color) : color);
  /** 选中框 / 预览线的强调蓝：同样只从主题变量取（浅色主题下压深）。 */
  const selectInk = () => ink('select') || ink('accent');
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.domElement.style.display = 'block';
  host.replaceChildren(renderer.domElement);
  // 高度标注覆盖层：纯显示（pointer-events: none 在 style.css 里），不吃点选 / 拖动 / 摇镜 / 滚轮。
  const labelLayer = document.createElement('div');
  labelLayer.className = 'height-labels';
  host.appendChild(labelLayer);
  // 内容缩放文字（2026-12-23）：DOM 覆盖层，不吃指针（pointer-events: none）。
  const contentLabelLayer = document.createElement('div');
  contentLabelLayer.className = 'content-labels';
  host.appendChild(contentLabelLayer);
  const contentRaycaster = new THREE.Raycaster();
  let hoverContentKey = '';
  // 坡度输入覆盖层（TASK-036）：与「高度标注」完全独立（标注关掉照样能填坡度）。层本身不吃指针，
  // 只有输入框节点吃 —— 不拦 3D 的点选 / 拖动 / 摇镜 / 滚轮。
  const slopeLayer = document.createElement('div');
  slopeLayer.className = 'v3-slope-layer';
  host.appendChild(slopeLayer);
  /** 坡度框节点按 key 复用（toolId:index / draft:index）；绝不 replaceChildren —— 会销毁正在输入的节点。 */
  const slopeNodes = new Map();
  /** 标签节点按 id 复用，文本每次重排都从 buildHeightLabels 重新生成（不缓存内容）。 */
  const labelNodes = new Map();
  let heightLabelsVisible = true;

  // 右上角坐标轴（2026-12-11）：从「关卡角落的世界轴尖」改成固定角标 —— 像 UE 那样常驻右上角、随视角转，
  // 点一根轴就转到该轴的正视图。画在 DOM 覆盖层里：标签清楚、好点，且不吃 3D 的点选 / 拖动 / 摇镜 / 滚轮。
  const SVG_NS = 'http://www.w3.org/2000/svg';
  /** 角标半径（viewBox 单位）：轴尖落在离中心多远处。 */
  const AXIS_GIZMO_R = 40;
  const axisGizmo = document.createElement('div');
  axisGizmo.className = 'axis-gizmo';
  axisGizmo.setAttribute('role', 'group');
  axisGizmo.setAttribute('aria-label', '坐标轴：点轴切换正视图');
  const axisSvg = document.createElementNS(SVG_NS, 'svg');
  axisSvg.setAttribute('viewBox', '-60 -60 120 120');
  axisGizmo.appendChild(axisSvg);
  host.appendChild(axisGizmo);

  // 角落太阳罗盘（2026-12-27，整关自然光）：只在 natural 预览时出现，暖黄箭头指当前太阳方位 + 方位 / 高度读数；
  // 挂在坐标轴角标正下方（右角），纯显示（pointer-events: none）。颜色全走主题变量（--canvas-sun / --canvas-fg-2），
  // 深浅主题都能读。只作意图表达，不参与验收。
  const sunCompass = document.createElement('div');
  sunCompass.className = 'sun-compass';
  sunCompass.hidden = true;
  const sunCompassSvg = document.createElementNS(SVG_NS, 'svg');
  sunCompassSvg.setAttribute('viewBox', '-50 -50 100 100');
  sunCompassSvg.setAttribute('aria-hidden', 'true');
  sunCompass.appendChild(sunCompassSvg);
  host.appendChild(sunCompass);
  // 预览标注（2026-12-27 · DS-5）：自然光预览开启时在画布左上角标一行「预览 · 非验收依据」，
  // 让导出的意图图自带「这不是验收证据」的标记（硬口径：工作台只作预览，验收只认 UE 截图）。
  // 与太阳罗盘同生共死：updateSunCompass 显示，uniform / 缺省分支隐藏；纯只读，不吃 3D 的点选 / 拖动 / 摇镜 / 滚轮。
  const sunPreviewNote = document.createElement('div');
  sunPreviewNote.className = 'sun-preview-note';
  sunPreviewNote.hidden = true;
  sunPreviewNote.textContent = '预览 · 非验收依据（验收只认 UE 截图）';
  host.appendChild(sunPreviewNote);
  /** 罗盘箭头组（箭头初始指 +X，按方位角逆时针转）与底部读数；建一次，之后只改属性。 */
  let sunCompassArrow = null;
  let sunCompassReadout = null;
  function buildSunCompassDom() {
    if (sunCompassArrow) return;
    const svgEl = (tag, attrs) => {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, String(value));
      return node;
    };
    sunCompassSvg.appendChild(svgEl('circle', { class: 'sun-compass-dial', r: 44 }));
    sunCompassSvg.appendChild(svgEl('line', { class: 'sun-compass-axis', x1: -44, y1: 0, x2: 44, y2: 0 }));
    sunCompassSvg.appendChild(svgEl('line', { class: 'sun-compass-axis', x1: 0, y1: 44, x2: 0, y2: -44 }));
    const arrow = svgEl('g', { class: 'sun-compass-arrow' });
    arrow.appendChild(svgEl('line', { x1: 0, y1: 0, x2: 34, y2: 0 }));
    arrow.appendChild(svgEl('path', { d: 'M 40 0 L 28 -7 L 28 7 Z' }));
    sunCompassSvg.appendChild(arrow);
    sunCompassSvg.appendChild(svgEl('circle', { class: 'sun-compass-hub', r: 3.4 }));
    sunCompassSvg.appendChild(svgEl('text', { class: 'sun-compass-tick', x: 44, y: -6 })).textContent = 'X';
    sunCompassSvg.appendChild(svgEl('text', { class: 'sun-compass-tick', x: 6, y: -44 })).textContent = 'Y';
    sunCompassArrow = arrow;
    sunCompassReadout = document.createElement('div');
    sunCompassReadout.className = 'sun-compass-readout';
    sunCompass.appendChild(sunCompassReadout);
  }
  /** 罗盘：按当前 sunlight 摆箭头（表盘：屏幕右 = 设计 +X、屏幕上 = 设计 +Y；方位角逆时针为正）并刷新读数。 */
  function updateSunCompass(resolved) {
    buildSunCompassDom();
    sunCompass.hidden = false;
    sunPreviewNote.hidden = false;
    const az = Math.round(Number(resolved.params.sunAzimuthDeg) || 0);
    const el = Math.round(Number(resolved.params.sunElevationDeg) || 0);
    sunCompassArrow.setAttribute('transform', `rotate(${-az})`);
    sunCompassReadout.textContent = `方位 ${az}°\n高度 ${el}°`;
    sunCompass.setAttribute('role', 'img');
    sunCompass.setAttribute('aria-label', `太阳罗盘：方位 ${az}°，高度 ${el}°`);
    sunCompass.title = '太阳方位（+X 朝右、+Y 朝上，逆时针为正）· 只作预览，不参与验收';
  }
  /** 三根轴的 SVG 节点（按 tripod 顺序），buildAxisGizmoDom 重建。 */
  let axisNodes = [];
  /** 上一次「由远到近」的轴顺序：只有顺序变了才重排 DOM。 */
  let axisOrderKey = '';

  // 选中构件的坐标轴 gizmo（2026-12-11）：跟着选中的东西走，拖一根轴 = 只沿这根轴移动。
  // 画在 DOM 覆盖层里（投影 → 屏幕坐标）：标签清楚、尺寸恒定，也不跟 3D 的点选 / 摇镜抢。
  const selAxisLayer = document.createElement('div');
  selAxisLayer.className = 'sel-axis';
  const selAxisSvg = document.createElementNS(SVG_NS, 'svg');
  selAxisSvg.setAttribute('class', 'sel-axis-svg');
  selAxisLayer.appendChild(selAxisSvg);
  host.appendChild(selAxisLayer);
  /** 三根箭头（按 tripod 顺序）；只在换轴模式时重建，拖动期间节点不换（否则会丢 pointer capture）。 */
  let selAxisNodes = [];
  /** gizmo 的中心点节点（buildSelAxisDom 建、repositionSelAxis 挪）。 */
  let selAxisDot = null;
  /** 上一次建箭头用的轴模式：换模式才重建；模型重建（拖动中每帧都会重建）不换节点，否则会丢 pointer capture。 */
  let selAxisBuiltMode = '';
  /** 3D 变换坐标：world = 世界轴；local = 当前（最后选中的）构件自身轴（UE 的 World / Local）。 */
  let coordSpace = 'world';
  /** 正在拖的轴：{design,sx,sy,dir,ppm,total,started}。 */
  let selAxisDrag = null;

  // 装饰三轴旋转圆环（2026-12-13 用户拍板，按 UE 的旋转手柄手感）：
  // 选中圆柱 / 圆锥 / 立方体后，物件中心出三个环，按住某个环拖动 = 绕那根自身轴转；
  // Shift 按 15° 吸附；一次拖动 = 一步撤销；Esc 取消。环画在 DOM 覆盖层里，尺寸按投影算。
  const rotRingLayer = document.createElement('div');
  rotRingLayer.className = 'rot-ring';
  const rotRingSvg = document.createElementNS(SVG_NS, 'svg');
  rotRingSvg.setAttribute('class', 'rot-ring-svg');
  rotRingLayer.appendChild(rotRingSvg);
  host.appendChild(rotRingLayer);
  /** 三个环：{axis, index, flip, g, hit, ring}；轴顺序固定（翻滚 / 倾斜 / 朝向）。 */
  let rotRingNodes = [];
  /** 正在拖环：{axis, flip, start, sign, delta, started}。 */
  let rotRingDrag = null;
  /** 拖环时的键盘监听（Esc 取消）。 */
  let rotRingKeyHandler = null;
  /** 旋转环的轴口径（与 obb 的 yaw / pitch / roll 一一对应）。 */
  const ROT_RING_SPECS = [
    { axis: 'roll', index: 0, flip: false },   // 绕自身 X（u）翻滚
    { axis: 'pitch', index: 1, flip: true },   // 绕自身 Y（v）倾斜；正 pitch = 绕 −v 右手转
    { axis: 'yaw', index: 2, flip: false },    // 绕自身 Z（w）朝向
  ];

  // 3D 变换手柄（2026-12-26 按已确认方案重做）：移动 / 旋转 / 缩放三种模式，一次只出当前模式。
  // 直径恒定的屏幕手柄（不跟物体大小缩）、只画朝向镜头的半圈；节点常驻，拖动中重建模型不丢指针。
  selAxisLayer.style.display = 'none';
  rotRingLayer.style.display = 'none';
  const TF_AXIS_NAMES = ['X', 'Y', 'Z'];
  const TF_START = 12;
  const TF_LEN = 78;
  const TF_RING_R = 78;
  const TF_PLANE_D = 23;
  const TF_PLANE_S = 14;
  const TF_SCALE_HANDLE_PX = 64;
  const TF_UNIFORM_PX = 68;
  const tfLayer = document.createElement('div');
  tfLayer.className = 'tf-gizmo';
  const tfSvg = document.createElementNS(SVG_NS, 'svg');
  tfSvg.setAttribute('class', 'tf-gizmo-svg');
  tfLayer.appendChild(tfSvg);
  const tfReadout = document.createElement('div');
  tfReadout.className = 'tf-readout';
  tfReadout.hidden = true;
  host.appendChild(tfLayer);
  host.appendChild(tfReadout);
  let tfMode = 'move';
  let tfCaps = { move: true, rotate: true, scale: true, monsterOnly: false };
  let tfSnap = {
    move: { on: true, step: 0.1 },
    rotate: { on: true, step: 10 },
    scale: { on: true, step: 0.25 },
  };
  let tfSnapInvert = false;
  let tfDrag = null;
  let tfFrame = null;
  /** 每种模式的根节点 + 各手柄的屏幕几何/命中节点。 */
  const tfModeGroups = {};
  const tfHandles = [];
  const tfCenterDot = document.createElementNS(SVG_NS, 'circle');
  tfCenterDot.setAttribute('class', 'tf-center-dot');
  tfCenterDot.setAttribute('r', '3.6');
  tfSvg.appendChild(tfCenterDot);

  function tfMakeSvg(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, String(value));
    return node;
  }

  function tfGroup(mode) {
    const g = tfMakeSvg('g', { class: `tf-mode tf-mode-${mode}`, 'data-tf-mode': mode });
    tfSvg.appendChild(g);
    tfModeGroups[mode] = g;
    return g;
  }

  function tfAddHandle(mode, kind, axis, extra, build) {
    const sign = extra && extra.sign != null ? Number(extra.sign) : 1;
    const g = tfMakeSvg('g', {
      class: `tf-handle tf-${mode}-${kind} tf-axis-${axis == null ? 'uniform' : axis}`,
      'data-tf-handle': kind,
      'data-tf-axis': axis == null ? -1 : axis,
      'data-tf-sign': sign,
    });
    for (const [key, value] of Object.entries(extra || {})) g.setAttribute(key, String(value));
    const hit = tfMakeSvg('path', { class: 'tf-hit' });
    const vis = build(g, hit);
    g.appendChild(hit);
    tfModeGroups[mode].appendChild(g);
    g.addEventListener('pointerdown', (event) => beginTfDrag(mode, kind, axis, extra && extra.axis2, event, g, sign));
    const item = { mode, kind, axis: axis == null ? -1 : axis, g, hit, vis, sign, ...extra };
    tfHandles.push(item);
    return item;
  }

  function buildTfGizmoDom() {
    if (tfHandles.length) return;
    for (const mode of ['move', 'rotate', 'scale']) tfGroup(mode);
    // 移动：三根箭头 + 三个平面手柄。
    for (let i = 0; i < 3; i += 1) {
      tfAddHandle('move', 'axis', i, null, (g, hit) => {
        const line = tfMakeSvg('line', { class: 'tf-line tf-axis-line' });
        const head = tfMakeSvg('polygon', { class: 'tf-head tf-axis-head' });
        g.append(line, head);
        g.appendChild(tfMakeSvg('title', {})).textContent = `沿 ${TF_AXIS_NAMES[i]} 轴移动`;
        return { line, head };
      });
    }
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) {
      const normalAxis = 3 - i - j;
      tfAddHandle('move', 'plane', i, { axis2: j, planeNormal: normalAxis }, (g, hit) => {
        hit.classList.add('tf-plane-face');
        const face = tfMakeSvg('path', { class: 'tf-plane-face tf-plane-fill' });
        g.appendChild(face);
        g.appendChild(tfMakeSvg('title', {})).textContent = `同时沿 ${TF_AXIS_NAMES[i]} / ${TF_AXIS_NAMES[j]} 移动`;
        return { face };
      });
    }
    // 旋转：三个朝向镜头的半圈。颜色沿用 UE 轴色，不受顶栏 Unity 轴口径影响。
    for (let i = 0; i < 3; i += 1) {
      tfAddHandle('rotate', 'axis', i, null, (g, hit) => {
        const ring = tfMakeSvg('path', { class: 'tf-line tf-rot-ring' });
        g.appendChild(ring);
        g.appendChild(tfMakeSvg('title', {})).textContent = `绕 ${TF_AXIS_NAMES[i]} 轴旋转`;
        return { ring };
      });
    }
    // 缩放：三根带方块的轴 + 中心等比手柄。
    for (let i = 0; i < 3; i += 1) {
      for (const sign of [1, -1]) {
        tfAddHandle('scale', 'axis', i, { sign }, (g, hit) => {
        const line = tfMakeSvg('line', { class: 'tf-line tf-axis-line' });
        const box = tfMakeSvg('rect', { class: 'tf-head tf-scale-box', width: 10, height: 10, rx: 1 });
        g.append(line, box);
        g.appendChild(tfMakeSvg('title', {})).textContent = `沿 ${TF_AXIS_NAMES[i]} 轴${sign > 0 ? '正' : '负'}向缩放（对面固定）`;
        return { line, box };
        });
      }
    }
    tfAddHandle('scale', 'uniform', null, null, (g, hit) => {
      hit.classList.add('tf-uniform-face');
      const box = tfMakeSvg('rect', { class: 'tf-uniform-face tf-uniform-box', width: 13, height: 13, rx: 2 });
      g.appendChild(box);
      g.appendChild(tfMakeSvg('title', {})).textContent = '等比缩放';
      return { box };
    });
  }

  function tfIdentityAxes() {
    return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  }

  /** 当前手柄的三个轴向：世界 = 设计 X/Y/Z；自身 = 最后点选那件的自身轴。 */
  function tfAxes() {
    if (coordSpace !== 'local') return tfIdentityAxes();
    const axes = selectionLocalAxes();
    return axes && axes.length === 3 ? axes : tfIdentityAxes();
  }

  function tfTarget() {
    if (!model || tool || (measure && measure.on) || pathDraft || !selectionSet.length) return null;
    if (!tfCaps[tfMode]) return null;
    if (tfCaps.monsterOnly) {
      const ref = selectionSet[selectionSet.length - 1];
      const marker = ref && ref.type === 'marker'
        ? (model.markers || []).find((item) => item && item.id === ref.id) || null : null;
      if (!marker || !isMonsterMarker(marker) || !Array.isArray(marker.pos)) return null;
      const h = bodySizeOf(marker).heightM;
      return {
        center: [marker.pos[0], marker.pos[1], marker.pos[2] + h * 0.5],
        axes: tfAxes(),
      };
    }
    let box = null;
    for (let i = selectionSet.length - 1; i >= 0; i -= 1) {
      box = refAabbOf(selectionSet[i]);
      if (box) break;
    }
    if (!box) return null;
    const center = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2];
    return { center, axes: tfAxes() };
  }

  /** 朝镜头的部分才显示：正面看是整圈，侧看只剩前半圈；正侧面太细就不画。 */
  function tfRingPaths(center, axes, index, radiusWorld) {
    const c3 = designToThree(center);
    const cam = camera.position;
    const toCam = new THREE.Vector3(cam.x - c3[0], cam.y - c3[1], cam.z - c3[2]);
    const distance = toCam.length() || 1;
    toCam.multiplyScalar(1 / distance);
    const n3 = designToThree(axes[index]);
    const nVec = new THREE.Vector3(n3[0], n3[1], n3[2]).normalize();
    const facing = Math.abs(nVec.dot(toCam));
    if (facing < 0.045) return '';
    const e1 = axes[(index + 1) % 3];
    const e2 = axes[(index + 2) % 3];
    const e13 = designToThree(e1);
    const e23 = designToThree(e2);
    const v3 = [e13[0], e13[1], e13[2]];
    const w3 = [e23[0], e23[1], e23[2]];
    const samples = [];
    const N = 96;
    for (let i = 0; i < N; i += 1) {
      const t = (i / N) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const off3 = [v3[0] * c + w3[0] * s, v3[1] * c + w3[1] * s, v3[2] * c + w3[2] * s];
      const near = off3[0] * toCam.x + off3[1] * toCam.y + off3[2] * toCam.z;
      const offDesign = threeToDesign(off3);
      const p = projectDesign({
        x: center[0] + offDesign[0] * radiusWorld,
        y: center[1] + offDesign[1] * radiusWorld,
        z: center[2] + offDesign[2] * radiusWorld,
      });
      samples.push({ p, show: p != null && near >= -0.96 * facing });
    }
    if (samples.every((s) => !s.show)) return '';
    const runs = [];
    let run = [];
    for (let i = 0; i < N * 2; i += 1) {
      const s = samples[i % N];
      if (s.show && s.p) {
        run.push(s.p);
      } else if (run.length) {
        runs.push(run);
        run = [];
      }
    }
    if (run.length) runs.push(run);
    // 全圈（所有采样都在）才闭合；半圈留开口，不要把背面连起来。
    const all = samples.every((s) => s.show);
    return runs.map((points) => {
      const d = points.map((p, i) => `${i ? 'L' : 'M'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
      return `${d}${all && points.length === N ? ' Z' : ''}`;
    }).join(' ');
  }

  function tfHideReadout() {
    tfReadout.hidden = true;
    tfReadout.textContent = '';
  }

  function tfShowReadout(text, event) {
    if (!text) return tfHideReadout();
    const rect = host.getBoundingClientRect();
    const x = event && Number.isFinite(event.clientX) ? event.clientX - rect.left + 18 : rect.width / 2;
    const y = event && Number.isFinite(event.clientY) ? event.clientY - rect.top - 28 : rect.height / 2;
    tfReadout.hidden = false;
    tfReadout.textContent = text;
    tfReadout.style.left = `${Math.max(8, Math.min(rect.width - 150, x))}px`;
    tfReadout.style.top = `${Math.max(8, Math.min(rect.height - 28, y))}px`;
  }

  function repositionTfGizmo() {
    const target = tfTarget();
    if (!target) {
      tfFrame = null;
      tfLayer.style.display = 'none';
      return;
    }
    tfLayer.style.display = '';
    const c0 = projectDesign({ x: target.center[0], y: target.center[1], z: target.center[2] });
    if (!c0) {
      tfFrame = null;
      tfLayer.style.display = 'none';
      return;
    }
    tfFrame = { ...target, centerScreen: c0 };
    for (const mode of ['move', 'rotate', 'scale']) {
      tfModeGroups[mode].style.display = mode === tfMode ? '' : 'none';
    }
    tfCenterDot.style.display = tfMode === 'scale' ? 'none' : '';
    tfCenterDot.setAttribute('cx', c0[0].toFixed(2));
    tfCenterDot.setAttribute('cy', c0[1].toFixed(2));
    const dirs = [];
    const pxPerMeter = [];
    for (let i = 0; i < 3; i += 1) {
      const d = target.axes[i];
      const p1 = projectDesign({
        x: target.center[0] + d[0], y: target.center[1] + d[1], z: target.center[2] + d[2],
      });
      const vx = p1 ? p1[0] - c0[0] : 0;
      const vy = p1 ? p1[1] - c0[1] : 0;
      const len = Math.hypot(vx, vy);
      pxPerMeter.push(len);
      dirs.push(len > 0.0001 ? [vx / len, vy / len] : [0, 0]);
    }
    // 屏幕半径固定 78px：换算成世界半径只用于投影采样（不跟物体大小走）。
    const camRight = camBasis().right;
    const rightDesign = threeToDesign([camRight.x, camRight.y, camRight.z]);
    const pr = projectDesign({
      x: target.center[0] + rightDesign[0],
      y: target.center[1] + rightDesign[1],
      z: target.center[2] + rightDesign[2],
    });
    const screenPpm = pr ? Math.hypot(pr[0] - c0[0], pr[1] - c0[1]) : 0;
    const ringRadiusWorld = screenPpm > 0.001 ? TF_RING_R / screenPpm : 1;
    for (const h of tfHandles) {
      if (h.mode !== tfMode) { h.g.style.display = 'none'; continue; }
      if (tfCaps.monsterOnly && tfMode === 'rotate' && h.axis !== 2) {
        h.g.style.display = 'none';
        continue;
      }
      h.g.style.display = '';
      const title = h.g.querySelector('title');
      if (title && h.mode === 'rotate') {
        title.textContent = tfCaps.monsterOnly ? '绕竖直轴旋转（朝向）' : `绕 ${TF_AXIS_NAMES[h.axis]} 轴旋转`;
      }
      if (h.kind === 'axis' && h.mode !== 'rotate') {
        const axis = h.axis;
        const sign = h.sign || 1;
        const dx = dirs[axis][0] * sign;
        const dy = dirs[axis][1] * sign;
        if (pxPerMeter[axis] < 2 || (!dx && !dy)) { h.g.style.display = 'none'; continue; }
        const x0 = c0[0] + dx * TF_START;
        const y0 = c0[1] + dy * TF_START;
        const x1 = c0[0] + dx * TF_LEN;
        const y1 = c0[1] + dy * TF_LEN;
        h.hit.setAttribute('d', `M ${x0.toFixed(2)} ${y0.toFixed(2)} L ${x1.toFixed(2)} ${y1.toFixed(2)}`);
        h.vis.line.setAttribute('x1', x0.toFixed(2));
        h.vis.line.setAttribute('y1', y0.toFixed(2));
        h.vis.line.setAttribute('x2', x1.toFixed(2));
        h.vis.line.setAttribute('y2', y1.toFixed(2));
        if (h.mode === 'move') {
          const hx = x1 - dx * 11;
          const hy = y1 - dy * 11;
          const px = -dy * 5.5;
          const py = dx * 5.5;
          h.vis.head.setAttribute('points',
            `${x1.toFixed(2)},${y1.toFixed(2)} ${(hx + px).toFixed(2)},${(hy + py).toFixed(2)} ${(hx - px).toFixed(2)},${(hy - py).toFixed(2)}`);
        } else {
          h.vis.box.setAttribute('x', (x1 - 5).toFixed(2));
          h.vis.box.setAttribute('y', (y1 - 5).toFixed(2));
        }
        h.dir = [dx, dy];
        h.pxPerMeter = pxPerMeter[axis];
      } else if (h.kind === 'plane') {
        const i = h.axis;
        const j = h.axis2;
        if (pxPerMeter[i] < 2 || pxPerMeter[j] < 2) { h.g.style.display = 'none'; continue; }
        const a = dirs[i];
        const b = dirs[j];
        const base = [c0[0] + a[0] * TF_PLANE_D + b[0] * TF_PLANE_D,
          c0[1] + a[1] * TF_PLANE_D + b[1] * TF_PLANE_D];
        const p1 = base;
        const p2 = [base[0] + a[0] * TF_PLANE_S, base[1] + a[1] * TF_PLANE_S];
        const p3 = [p2[0] + b[0] * TF_PLANE_S, p2[1] + b[1] * TF_PLANE_S];
        const p4 = [base[0] + b[0] * TF_PLANE_S, base[1] + b[1] * TF_PLANE_S];
        const d = [p1, p2, p3, p4].map((p, k) => `${k ? 'L' : 'M'} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(' ') + ' Z';
        h.hit.setAttribute('d', d);
        h.vis.face.setAttribute('d', d);
        h.planeBasis = [
          [(projectDesign({ x: target.center[0] + target.axes[i][0], y: target.center[1] + target.axes[i][1], z: target.center[2] + target.axes[i][2] }) || c0)[0] - c0[0],
            (projectDesign({ x: target.center[0] + target.axes[i][0], y: target.center[1] + target.axes[i][1], z: target.center[2] + target.axes[i][2] }) || c0)[1] - c0[1]],
          [(projectDesign({ x: target.center[0] + target.axes[j][0], y: target.center[1] + target.axes[j][1], z: target.center[2] + target.axes[j][2] }) || c0)[0] - c0[0],
            (projectDesign({ x: target.center[0] + target.axes[j][0], y: target.center[1] + target.axes[j][1], z: target.center[2] + target.axes[j][2] }) || c0)[1] - c0[1]],
        ];
        h.dir = [a, b];
      } else if (h.kind === 'axis' && h.mode === 'rotate') {
        const d = tfRingPaths(target.center, target.axes, h.axis, ringRadiusWorld);
        if (!d) { h.g.style.display = 'none'; continue; }
        h.hit.setAttribute('d', d);
        h.vis.ring.setAttribute('d', d);
      } else if (h.kind === 'uniform') {
        const s = 6.5;
        const d = `M ${c0[0].toFixed(2)} ${(c0[1] - s).toFixed(2)} L ${(c0[0] + s).toFixed(2)} ${c0[1].toFixed(2)} L ${c0[0].toFixed(2)} ${(c0[1] + s).toFixed(2)} L ${(c0[0] - s).toFixed(2)} ${c0[1].toFixed(2)} Z`;
        h.hit.setAttribute('d', d);
        h.vis.box.setAttribute('x', (c0[0] - s).toFixed(2));
        h.vis.box.setAttribute('y', (c0[1] - s).toFixed(2));
        h.vis.box.setAttribute('width', String(s * 2));
        h.vis.box.setAttribute('height', String(s * 2));
        h.center = c0;
      }
    }
  }

  function tfPointerRay(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    return raycaster.ray.clone();
  }

  function tfNormalizeDeg(d) {
    return ((d + 540) % 360) - 180;
  }

  /** 射线打到旋转环所在平面：以环轴为法向，返回绕轴的累计角度（弧度，右手定则）。 */
  function tfAngleAt(event, frame, index) {
    const n = designToThree(frame.axes[index]);
    const c = designToThree(frame.center);
    const normal = new THREE.Vector3(n[0], n[1], n[2]).normalize();
    const center = new THREE.Vector3(c[0], c[1], c[2]);
    const ray = tfPointerRay(event);
    const denom = normal.dot(ray.direction);
    if (Math.abs(denom) > 0.06) {
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center);
      const hit = ray.intersectPlane(plane, new THREE.Vector3());
      if (hit) {
        const e1 = designToThree(frame.axes[(index + 1) % 3]);
        const e2 = designToThree(frame.axes[(index + 2) % 3]);
        const v = hit.clone().sub(center);
        return {
          mode: 'plane',
          angle: Math.atan2(
            v.x * e2[0] + v.y * e2[1] + v.z * e2[2],
            v.x * e1[0] + v.y * e1[1] + v.z * e1[2],
          ),
        };
      }
    }
    // 环几乎侧对镜头时，平面求交会抖：退回屏幕绕心角，并按“镜头在轴的哪一侧”校正正负。
    const rect = host.getBoundingClientRect();
    const sx = event.clientX - rect.left - frame.centerScreen[0];
    const sy = event.clientY - rect.top - frame.centerScreen[1];
    const toCam = camera.position.clone().sub(center);
    const sign = normal.dot(toCam) >= 0 ? -1 : 1;
    return { mode: 'screen', angle: Math.atan2(sy, sx) * sign };
  }

  function tfDragReadout(drag, amounts, angle, factor) {
    const fmt = (v, digits = 2) => {
      const x = Math.abs(v) < 0.0005 ? 0 : v;
      return `${x > 0 ? '+' : ''}${x.toFixed(digits)}`;
    };
    if (drag.mode === 'move') {
      if (drag.kind === 'plane') {
        const i = drag.axis;
        const j = drag.axis2;
        return `${TF_AXIS_NAMES[i]} ${fmt(amounts[i])} m · ${TF_AXIS_NAMES[j]} ${fmt(amounts[j])} m`;
      }
      return `${TF_AXIS_NAMES[drag.axis]} ${fmt(amounts[drag.axis])} m`;
    }
    if (drag.mode === 'rotate') {
      return tfCaps.monsterOnly ? `朝向 ${fmt(angle, 1)}°` : `${TF_AXIS_NAMES[drag.axis]} 轴旋转 ${fmt(angle, 1)}°`;
    }
    return `${drag.kind === 'uniform' ? '等比' : TF_AXIS_NAMES[drag.axis]}缩放 ${Number(factor).toFixed(2)}×`;
  }

  function beginTfDrag(mode, kind, axis, axis2, event, node, sign) {
    if (tfDrag || event.button !== 0 || !tfFrame) return;
    const frame = {
      center: tfFrame.center.slice(),
      centerScreen: tfFrame.centerScreen.slice(),
      axes: tfFrame.axes.map((a) => a.slice()),
    };
    const payload = {
      mode,
      kind,
      axis: axis == null ? -1 : axis,
      ...(sign == null || sign === 1 ? {} : { sign }),
      ...(axis2 == null ? {} : { axis2 }),
    };
    if (callbacks.onGizmoStart && callbacks.onGizmoStart(payload) === false) return;
    event.preventDefault();
    event.stopPropagation();
    const drag = {
      ...payload,
      node,
      pointerId: event.pointerId,
      frame,
      sx: event.clientX,
      sy: event.clientY,
      moved: false,
      lastKey: '',
      lastAngle: null,
      totalDeg: 0,
    };
    const h = tfHandles.find((item) => item.mode === mode && item.kind === kind
      && item.axis === (axis == null ? -1 : axis) && (axis2 == null || item.axis2 === axis2)
      && (sign == null || (item.sign || 1) === sign));
    if (mode === 'move') {
      if (kind === 'axis') {
        drag.dir = h && h.dir ? h.dir.slice() : [0, 1];
        drag.pxPerMeter = h && h.pxPerMeter > 0 ? h.pxPerMeter : 1;
      } else {
        drag.dir = h && h.dir ? h.dir.map((v) => v.slice()) : [[1, 0], [0, 1]];
        drag.planeBasis = h && h.planeBasis ? h.planeBasis.map((v) => v.slice()) : [[1, 0], [0, 1]];
      }
    } else if (mode === 'rotate') {
      const hit = tfAngleAt(event, frame, axis);
      drag.angleMode = hit.mode;
      drag.lastAngle = hit.angle;
      drag.totalDeg = 0;
    } else if (mode === 'scale' && kind === 'axis') {
      drag.dir = h && h.dir ? h.dir.slice() : [0, 1];
    } else if (mode === 'scale' && kind === 'uniform') {
      const rect = host.getBoundingClientRect();
      const r = [event.clientX - rect.left - frame.centerScreen[0], event.clientY - rect.top - frame.centerScreen[1]];
      const len = Math.hypot(r[0], r[1]);
      drag.uniformDir = len > 3 ? [r[0] / len, r[1] / len] : [Math.SQRT1_2, -Math.SQRT1_2];
    }
    tfDrag = drag;
    node.classList.add('dragging');
    tfLayer.classList.add('dragging');
    try { node.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
  }

  function moveTfDrag(event) {
    if (!tfDrag) return;
    const drag = tfDrag;
    const dx = event.clientX - drag.sx;
    const dy = event.clientY - drag.sy;
    const snapCfg = tfSnap[drag.mode] || { on: false, step: 0 };
    const snapped = Boolean(snapCfg && snapCfg.on) && !tfSnapInvert;
    const payload = {
      mode: drag.mode,
      kind: drag.kind,
      axis: drag.axis,
      ...(drag.sign == null || drag.sign === 1 ? {} : { sign: drag.sign }),
      ...(drag.axis2 == null ? {} : { axis2: drag.axis2 }),
    };
    let key = '';
    if (drag.mode === 'move') {
      const amounts = [0, 0, 0];
      if (drag.kind === 'axis') {
        const raw = (dx * drag.dir[0] + dy * drag.dir[1]) / drag.pxPerMeter;
        amounts[drag.axis] = snapped ? snapToStep(raw, snapCfg.step) : raw;
      } else {
        const got = planeDragMeters(dx, dy, drag.planeBasis);
        if (!got) return;
        amounts[drag.axis] = snapped ? snapToStep(got[0], snapCfg.step) : got[0];
        amounts[drag.axis2] = snapped ? snapToStep(got[1], snapCfg.step) : got[1];
      }
      key = amounts.map((v) => v.toFixed(6)).join(',');
      payload.amounts = amounts;
      payload.text = tfDragReadout(drag, amounts, 0, 1);
    } else if (drag.mode === 'rotate') {
      const hit = tfAngleAt(event, drag.frame, drag.axis);
      const prevMode = drag.angleMode;
      drag.angleMode = hit.mode;
      // 平面求交 / 屏幕退回之间切换的那一下，角度基准没有可比性：重置本次基准，不跳一大截。
      if (prevMode !== hit.mode) {
        drag.lastAngle = hit.angle;
      } else {
        const step = tfNormalizeDeg(((hit.angle - drag.lastAngle) * 180) / Math.PI);
        if (Number.isFinite(step) && Math.abs(step) < 170) drag.totalDeg += step;
        drag.lastAngle = hit.angle;
      }
      const angle = snapped ? snapToStep(drag.totalDeg, snapCfg.step) : drag.totalDeg;
      key = angle.toFixed(6);
      payload.angle = angle;
      payload.text = tfDragReadout(drag, null, angle, 1);
    } else if (drag.kind === 'axis') {
      const dragPx = dx * drag.dir[0] + dy * drag.dir[1];
      let factor = scaleFactorFromDrag(dragPx, TF_SCALE_HANDLE_PX);
      if (snapped) factor = snapScaleFactor(factor, snapCfg.step);
      factor = Math.max(0.05, factor);
      key = factor.toFixed(6);
      payload.factor = factor;
      payload.text = tfDragReadout(drag, null, 0, factor);
    } else {
      const dragPx = dx * drag.uniformDir[0] + dy * drag.uniformDir[1];
      let factor = scaleFactorFromDrag(dragPx, TF_UNIFORM_PX);
      if (snapped) factor = snapScaleFactor(factor, snapCfg.step);
      factor = Math.max(0.05, factor);
      key = factor.toFixed(6);
      payload.factor = factor;
      payload.text = tfDragReadout(drag, null, 0, factor);
    }
    if (key === drag.lastKey) return;
    drag.lastKey = key;
    drag.moved = true;
    tfShowReadout(payload.text, event);
    if (callbacks.onGizmoMove) callbacks.onGizmoMove(payload);
  }

  function finishTfDrag(event, cancelled) {
    if (!tfDrag) return;
    const drag = tfDrag;
    tfDrag = null;
    drag.node.classList.remove('dragging');
    tfLayer.classList.remove('dragging');
    tfHideReadout();
    try { drag.node.releasePointerCapture(drag.pointerId); } catch { /* 忽略 */ }
    if (cancelled || !drag.moved) {
      if (callbacks.onGizmoCancel) callbacks.onGizmoCancel();
      return;
    }
    if (callbacks.onGizmoEnd) callbacks.onGizmoEnd();
  }

  window.addEventListener('pointermove', (event) => {
    if (!tfDrag) return;
    event.preventDefault();
    moveTfDrag(event);
  }, { passive: false });
  window.addEventListener('pointerup', (event) => {
    if (!tfDrag || (event.pointerId != null && event.pointerId !== tfDrag.pointerId)) return;
    finishTfDrag(event, false);
  });
  window.addEventListener('pointercancel', (event) => {
    if (!tfDrag || (event.pointerId != null && event.pointerId !== tfDrag.pointerId)) return;
    finishTfDrag(event, true);
  });

  // 剔除矩形的八个拉伸手柄（2026-12-16）：选中剔除时出现在矩形四角 / 四边中点，
  // 拖手柄按剔除自己的墙面基改宽 / 高（对边不动）。DOM 覆盖层，节点常驻 —— 拖动中重建模型也不丢。
  const CUT_HANDLE_SIGNS = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
  let cutHandleDrag = null;
  const cutHandleLayer = document.createElement('div');
  cutHandleLayer.className = 'v3-cut-handles';
  host.appendChild(cutHandleLayer);
  const cutHandleNodes = CUT_HANDLE_SIGNS.map(([sx, sy]) => {
    const node = document.createElement('div');
    node.className = 'v3-cut-handle';
    node.dataset.sx = String(sx);
    node.dataset.sy = String(sy);
    node.style.display = 'none';
    node.addEventListener('pointerdown', (event) => beginCutHandleDrag(event, sx, sy));
    cutHandleLayer.appendChild(node);
    return node;
  });

  // 山体区域边界手柄（3b-2·新做）：选中山体时出现 —— 每个顶点一个可拖方块、每条边中点一个菱形「加点」、
  // 每个顶点旁一个「－」删点。照剔除八手柄的先例：DOM 覆盖层、节点按签名重建；
  // 拖顶点时只发 onMountainPathLive 实时重算（不写撤销快照），松手才落定一次。
  const mountainHandleLayer = document.createElement('div');
  mountainHandleLayer.className = 'v3-mountain-handles';
  Object.assign(mountainHandleLayer.style, {
    position: 'absolute', left: '0', top: '0', right: '0', bottom: '0',
    overflow: 'hidden', pointerEvents: 'none', zIndex: '6',
  });
  host.appendChild(mountainHandleLayer);
  let mountainHandleDrag = null;
  let mountainHandleSig = '';
  let mountainHandleNodes = [];

  /** 手柄节点样式（内联，不动 style.css）：顶点方块 / 边中点菱形 / 顶点旁圆形「－」。
   *  颜色只从画布调色板取（ink / catColor），不写死色值、不按主题分支。 */
  function styleMountainHandleNode(node, kind) {
    const base = {
      position: 'absolute', left: '0px', top: '0px', boxSizing: 'border-box',
      pointerEvents: 'auto', touchAction: 'none', display: 'none',
      background: ink('bg') || 'transparent',
    };
    if (kind === 'point') {
      Object.assign(node.style, base, {
        width: '12px', height: '12px', borderRadius: '2px',
        border: '2px solid ' + (selectInk() || 'currentColor'), transform: 'translate(-50%, -50%)',
        cursor: 'move',
      });
      node.title = '拖动改山体区域顶点（实时重算）';
    } else if (kind === 'insert') {
      Object.assign(node.style, base, {
        width: '10px', height: '10px', borderRadius: '1px',
        border: '1.6px solid ' + (catColor('component') || ink('accent') || 'currentColor'),
        transform: 'translate(-50%, -50%) rotate(45deg)', cursor: 'copy',
      });
      node.title = '在这条边中点加一个顶点';
    } else {
      Object.assign(node.style, base, {
        width: '13px', height: '13px', borderRadius: '50%',
        border: '1.5px solid ' + (ink('fg2') || ink('accent') || 'currentColor'),
        transform: 'translate(-50%, -50%)',
        color: ink('fg') || ink('fg2') || 'currentColor',
        font: '11px/10px sans-serif', textAlign: 'center', cursor: 'pointer',
      });
      node.textContent = '−';
      node.title = '删掉这个顶点（至少保留 3 个点）';
    }
  }

  /** 当前选中的单件是不是山体；是就返回 { rec, shape, polygon }（工具武装 / 多选 / 剔除起草时让位）。 */
  function selectedMountainTool() {
    if (!model || !selection || selection.type !== 'shape') return null;
    if (tool || cutCreate) return null;
    if (selectionSet.length > 1) return null;
    const shape = model.shapes.find((item) => item.id === selection.id) || null;
    if (!shape || shape.kind !== 'mountain' || !shape.tool) return null;
    const rec = (model.tools || []).find((item) => item.id === shape.tool) || null;
    if (!rec || rec.type !== 'mountain') return null;
    if (!Array.isArray(rec.polygon) || rec.polygon.length < 3) return null;
    return { rec, shape, polygon: rec.polygon };
  }

  function removeMountainHandleListeners() {
    window.removeEventListener('pointermove', moveMountainHandleDrag);
    window.removeEventListener('pointerup', endMountainHandleDrag);
    window.removeEventListener('pointercancel', cancelMountainHandleDrag);
  }

  function beginMountainHandleDrag(event, kind, index) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const info = selectedMountainTool();
    if (!info) return;
    // 加点 / 删点：一次性动作交给主控（拍快照 → 改 polygon → 重算 → 中文提示）；
    // 定稿 / 少于 3 个点的拒绝与提示也由主控统一给（与 2D 同一条链）。
    if (kind === 'insert') { if (callbacks.onPathInsert) callbacks.onPathInsert(info.rec.id, index); return; }
    if (kind === 'remove') { if (callbacks.onPathRemove) callbacks.onPathRemove(info.rec.id, index); return; }
    // 顶点拖动：定稿后一律被拒并给中文提示（整体平移仍可用）。
    if (info.rec.finalized === true) {
      if (callbacks.onPathReject) callbacks.onPathReject(MOUNTAIN_FINALIZED_REASON);
      return;
    }
    // 撤销快照只在按下时拍这一次（主控 beginGroupEdit({type:'path'}) 只拍快照、不记组拖动基准）；
    // 拖动过程中只实时重算，松手才提交。
    if (callbacks.onEditStart) callbacks.onEditStart({ type: 'path', id: info.rec.id });
    mountainHandleDrag = {
      toolId: info.rec.id,
      index,
      planeZ: Number(info.shape.aabb && info.shape.aabb[4]) || 0,
      orig: info.polygon.map((pt) => [Number(pt[0]), Number(pt[1])]),
    };
    window.addEventListener('pointermove', moveMountainHandleDrag);
    window.addEventListener('pointerup', endMountainHandleDrag);
    window.addEventListener('pointercancel', cancelMountainHandleDrag);
  }

  function moveMountainHandleDrag(event) {
    const drag = mountainHandleDrag;
    if (!drag) return;
    const point = rayDesignOnPlane(event, planeOfFloorCut(drag.planeZ));
    if (!point) return;
    const step = Number(model && model.snap) > 0 ? Number(model.snap) : 0.1;
    const snapped = (value) => (step > 0 ? Math.round(value / step) * step : value);
    const round = (value) => Math.round(value * 1000) / 1000;
    const next = drag.orig.map((pt) => [pt[0], pt[1]]);
    next[drag.index] = [round(snapped(point[0])), round(snapped(point[1]))];
    if (callbacks.onMountainPathLive) callbacks.onMountainPathLive(drag.toolId, next);
  }

  function finishMountainHandleDrag(cancelled) {
    const drag = mountainHandleDrag;
    if (!drag) return;
    mountainHandleDrag = null;
    removeMountainHandleListeners();
    if (cancelled && callbacks.onMountainPathLive) callbacks.onMountainPathLive(drag.toolId, drag.orig);
    if (callbacks.onPathDragEnd) callbacks.onPathDragEnd();
  }

  function endMountainHandleDrag() { finishMountainHandleDrag(false); }
  function cancelMountainHandleDrag() { finishMountainHandleDrag(true); }

  /** 选中山体时把手柄投影到屏幕上：顶点（方块）→ 边中点（菱形加点）→ 顶点旁（－ 删点）。
   *  拖动中 rebuild 后也会走这里，位置跟着新 polygon 实时挪。 */
  function repositionMountainHandles() {
    const info = selectedMountainTool();
    if (!info) {
      if (mountainHandleNodes.length) {
        mountainHandleLayer.replaceChildren();
        mountainHandleNodes = [];
        mountainHandleSig = '';
      }
      return;
    }
    const polygon = info.polygon;
    const n = polygon.length;
    const sig = `${info.rec.id}:${info.shape.id}:${n}:${info.rec.finalized === true ? 1 : 0}`;
    if (sig !== mountainHandleSig) {
      mountainHandleSig = sig;
      mountainHandleLayer.replaceChildren();
      mountainHandleNodes = [];
      const addNode = (kind, index) => {
        const node = document.createElement('div');
        node.className = `v3-mountain-handle v3-mountain-handle-${kind}`;
        node.dataset.mk = kind;
        node.dataset.index = String(index);
        styleMountainHandleNode(node, kind);
        node.addEventListener('pointerdown', (event) => beginMountainHandleDrag(event, kind, index));
        mountainHandleLayer.appendChild(node);
        mountainHandleNodes.push(node);
      };
      for (let i = 0; i < n; i += 1) addNode('point', i);
      for (let i = 0; i < n; i += 1) addNode('insert', i);
      for (let i = 0; i < n; i += 1) addNode('remove', i);
    }
    const z = Number(info.shape.aabb && info.shape.aabb[4]) || 0;
    const place = (node, x, y, dxPx = 0, dyPx = 0) => {
      const scr = projectDesign({ x: Number(x), y: Number(y), z });
      if (!scr) { node.style.display = 'none'; return; }
      node.style.display = '';
      node.style.left = `${(scr[0] + dxPx).toFixed(1)}px`;
      node.style.top = `${(scr[1] + dyPx).toFixed(1)}px`;
    };
    // 创建顺序固定：前 n 个顶点、接着 n 个边中点、最后 n 个删点。
    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      place(mountainHandleNodes[i], polygon[i][0], polygon[i][1]);
      place(mountainHandleNodes[n + i], (Number(polygon[i][0]) + Number(polygon[j][0])) / 2,
        (Number(polygon[i][1]) + Number(polygon[j][1])) / 2);
      place(mountainHandleNodes[2 * n + i], polygon[i][0], polygon[i][1], 15, 15);
    }
  }

  const scene = new THREE.Scene();
  scene.background = ink('bg') ? new THREE.Color(ink('bg')) : null;

  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 4000);
  /** 基准视场角：尺寸变化只改 fov（相机位姿一点不动），fitView / reset 算距离前必须先复位到它。 */
  const BASE_FOV = camera.fov;
  const target = new THREE.Vector3(0, 2, 0);
  const cam = { yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH, distance: 90 };

  // 均匀受光（缺省 / sunlight.mode = "uniform"）：这三盏灯是现行 3D 外观的唯一来源，数值一个字都不能动。
  const UNIFORM_LIGHTING = {
    hemiSky: 0xdfe9ff, hemiGround: 0x2a2f36, hemi: 1.15,
    sunColor: 0xffffff, sun: 1.35, sunPos: [40, 90, 30],
    fillColor: 0x6f88ff, fill: 0.35, fillPos: [-50, 30, -40],
  };
  const hemi = new THREE.HemisphereLight(UNIFORM_LIGHTING.hemiSky, UNIFORM_LIGHTING.hemiGround, UNIFORM_LIGHTING.hemi);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(UNIFORM_LIGHTING.sunColor, UNIFORM_LIGHTING.sun);
  sun.position.set(UNIFORM_LIGHTING.sunPos[0], UNIFORM_LIGHTING.sunPos[1], UNIFORM_LIGHTING.sunPos[2]);
  scene.add(sun);
  scene.add(sun.target);
  const fill = new THREE.DirectionalLight(UNIFORM_LIGHTING.fillColor, UNIFORM_LIGHTING.fill);
  fill.position.set(UNIFORM_LIGHTING.fillPos[0], UNIFORM_LIGHTING.fillPos[1], UNIFORM_LIGHTING.fillPos[2]);
  scene.add(fill);
  /** 整关级环境光下限（ambientFloor，natural 才点亮）：uniform 恒 0，不参与现行外观；它永不被遮挡（防死黑）。 */
  const ambient = new THREE.AmbientLight(0xffffff, 0);
  scene.add(ambient);

  // 整关自然光（2026-12-27，references/自然光流程.md §4.3）：3D 预览的阴影与曝光，只在 mode === 'natural' 时生效。
  // 硬口径：工作台只作预览、不参与验收（验收只认 UE 截图）；这里不写死任何死黑阈值，也不读写工程级 自然光.json。
  /** 预览开关（LW_SHOT 意图图用，见 setSunlight）：非空时临时盖过关卡数据。 */
  let sunlightOverride = null;
  /** 是否已经切进过自然光（uniform 从没切过时一个字节都不动）。 */
  let sunlightApplied = false;

  /** 当前生效的自然光描述：只有「设置页传进来的预览开关」或「关卡数据 level.json.sunlight」。 */
  function sunlightNow() {
    if (sunlightOverride) return resolveSunlight(sunlightOverride);
    return (model && model.sunlight) || resolveSunlight(null);
  }
  function naturalLightOn() { return Boolean(sunlightNow().natural); }

  /** 退回均匀受光（缺省 / uniform）：三盏灯与色调映射恢复原值、关阴影、收罗盘。 */
  function resetUniformLighting() {
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    hemi.color.setHex(UNIFORM_LIGHTING.hemiSky);
    hemi.groundColor.setHex(UNIFORM_LIGHTING.hemiGround);
    hemi.intensity = UNIFORM_LIGHTING.hemi;
    sun.color.setHex(UNIFORM_LIGHTING.sunColor);
    sun.intensity = UNIFORM_LIGHTING.sun;
    sun.position.set(UNIFORM_LIGHTING.sunPos[0], UNIFORM_LIGHTING.sunPos[1], UNIFORM_LIGHTING.sunPos[2]);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = false;
    fill.color.setHex(UNIFORM_LIGHTING.fillColor);
    fill.intensity = UNIFORM_LIGHTING.fill;
    fill.position.set(UNIFORM_LIGHTING.fillPos[0], UNIFORM_LIGHTING.fillPos[1], UNIFORM_LIGHTING.fillPos[2]);
    ambient.intensity = 0;
    sunlightApplied = false;
    sunCompass.hidden = true;
    sunPreviewNote.hidden = true;
  }

  /** 自然光：按 sunAzimuthDeg / sunElevationDeg 摆太阳方向光并投影（renderer.shadowMap + 方向光 castShadow
   *  + 网格 castShadow / receiveShadow），按 skyIntensity / skyColor / exposureBias / ambientFloor 映射天光与曝光。
   *  天光不遮蔽（硬前提）：半球光与环境光在 three 里永远不被遮挡，几何阴影只压直射太阳光 —— 阴影区必有底光。 */
  function applySunlight() {
    const resolved = sunlightNow();
    const natural = Boolean(resolved.natural);
    // 阴影只加在受光构件网格（兰伯特材质）上：基础材质（引导点 / 标记 / 路线 / 文字牌）不吃光，也不该投影。
    const litMeshes = [];
    for (const group of [shapesGroup, waterGroup]) {
      group.traverse((obj) => {
        if (!obj || !obj.isMesh || !obj.material || !obj.material.isMeshLambertMaterial) return;
        obj.castShadow = natural;
        obj.receiveShadow = natural;
        litMeshes.push(obj);
      });
    }
    if (!natural) {
      if (sunlightApplied) {
        resetUniformLighting();
        // 阴影开关变了：three 的材质着色器要重编译（shadowMap.enabled / receiveShadow 变了必须 needsUpdate）。
        for (const mesh of litMeshes) mesh.material.needsUpdate = true;
      }
      sunPreviewNote.hidden = true;
      sunCompass.hidden = true;
      return;
    }
    const light = sunlightLighting(resolved);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = light.exposure;
    // 投影范围 = 整关包围盒（three 坐标）；太阳位姿 = 模型中心 + 朝太阳方向 × 距离。
    const box = aabbToThree((model && model.bounds) || [0, 10, 0, 10, 0, 4]);
    const cx = (box[0] + box[1]) / 2;
    const cy = (box[2] + box[3]) / 2;
    const cz = (box[4] + box[5]) / 2;
    const radius = Math.max(4, 0.5 * Math.hypot(box[1] - box[0], box[3] - box[2], box[5] - box[4]));
    const dir = designToThree(light.direction);
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const distance = Math.max(60, radius * 1.6);
    sun.position.set(cx + (dir[0] / len) * distance, cy + (dir[1] / len) * distance, cz + (dir[2] / len) * distance);
    sun.target.position.set(cx, cy, cz);
    sun.target.updateMatrixWorld();
    sun.color.setRGB(light.sunColor[0] / 255, light.sunColor[1] / 255, light.sunColor[2] / 255);
    sun.intensity = light.sunIntensity;
    sun.castShadow = true;
    if (sun.shadow.mapSize.x !== light.shadowMapSize || sun.shadow.mapSize.y !== light.shadowMapSize) {
      sun.shadow.mapSize.set(light.shadowMapSize, light.shadowMapSize);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    const shadowCam = sun.shadow.camera;
    shadowCam.left = -radius; shadowCam.right = radius; shadowCam.top = radius; shadowCam.bottom = -radius;
    shadowCam.near = 0.1;
    shadowCam.far = distance + radius * 2;
    shadowCam.updateProjectionMatrix();
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.05;
    // 蓝色补光是均匀受光那一套的；自然光下停掉，阴影里只留不遮蔽的天光 + 整关级环境光下限。
    fill.intensity = 0;
    hemi.color.setRGB(light.skyColor[0] / 255, light.skyColor[1] / 255, light.skyColor[2] / 255);
    hemi.groundColor.setRGB(light.groundColor[0] / 255, light.groundColor[1] / 255, light.groundColor[2] / 255);
    hemi.intensity = light.skyIntensity;
    ambient.color.setRGB(light.skyColor[0] / 255, light.skyColor[1] / 255, light.skyColor[2] / 255);
    ambient.intensity = light.ambientIntensity;
    // 第一次切进自然光（或从 natural 换参数）：受光材质重编译，阴影才会出现在着色器里。
    if (!sunlightApplied) {
      for (const mesh of litMeshes) mesh.material.needsUpdate = true;
    }
    sunlightApplied = true;
    updateSunCompass(resolved);
  }

  const shapesGroup = new THREE.Group();
  const selectionGroup = new THREE.Group();
  const gridGroup = new THREE.Group();
  const overlayGroup = new THREE.Group();
  /** 遭遇要素（警戒 / 脱战圈、巡逻线）单独一层（TASK-046）：
   *  参考面重建（buildOverlay 会清空 overlayGroup）时不会把它们一起清掉。 */
  const encounterGroup = new THREE.Group();
  /** 机关范围（TASK-047 S9）单独一层：线框不进 meshes 拾取列表，不抢点击。 */
  const mechanismGroup = new THREE.Group();
  /** 触发区（TASK-051）单独一层：每次重建先清自己，换配色不会叠出一堆重复盒体。 */
  const triggerGroup = new THREE.Group();
  /** 水域（TASK-062）单独一层：每次重建先清自己，换配色 / 预览不会叠面。 */
  const waterGroup = new THREE.Group();
  /** 批 5（TASK-053）单独一层：视野锥 / 听觉圈 / 遮挡件 / 演出 / 镜头 / 音频 / 雾。 */
  const batch5Group = new THREE.Group();
  /** 照明设施（TASK-059）单独一层：地面型盒体 / 壁挂型贴墙盒体，重建先清自己。 */
  const lightGroup = new THREE.Group();
  /** 路线（体验层 · 网状图）单独一层：节点 + 线段（发光光带 / 细圆管）+ 不可见命中体；重建先清自己。 */
  const routeGroup = new THREE.Group();
  /** 路线层里进过拾取列表的网格（换主题重建时先从 meshes 里摘掉，避免重复拾取）。 */
  let routeMeshes = [];
  /** 路线命中体（节点命中球 / 线段命中管）：只用于路线指针判定（节点优先于线段）。 */
  let routeHitMeshes = [];
  /** 线段画面记录：edgeId → { group（从 a 生长到 b 的线段组，局部 X = 方向）, decor（中点圆点 / 箭头）, len }。 */
  let edgeVisuals = new Map();
  /** 连线动效：{ edgeId, t0 }；rAF（没有就定时器）逐帧把线段从 a 长到 b，播完自己停。 */
  let routeAnim = null;
  let routeAnimRaf = 0;
  let routeAnimTimer = 0;
  /** 引导（体验层）单独一层：统一色点 + 状态形状 + 子节点连线 / 角色文字牌；重建先清自己。 */
  const guideGroup = new THREE.Group();
  /** 引导层里进过拾取列表的网格（重建 / 换主题先从 meshes 里摘掉，避免重复拾取）。 */
  let guideMeshes = [];
  /** 引导文字牌纹理缓存（文字 + 颜色 → CanvasTexture）。 */
  const guideTextTextures = new Map();
  /** 六档怪物旁的“主动 / 被动 · 召”短标签纹理缓存（文字 + 是否召 → { texture, aspect }）。 */
  const monsterLabelTextures = new Map();
  /** 引导的分类筛选（与左栏清单同一个值）：不在筛选下的引导不画。 */
  let guideFilter = '';
  /** 引导子节点总开关：打开后所有引导的子节点都标出来（不持久化）。 */
  let guideChildrenOn = false;
  /** 白盒概念图（2026-12-22）：引用了气泡图概念图的 3D 立牌（不受灯光影响，永远绕竖轴朝镜头）。 */
  const conceptGroup = new THREE.Group();
  const conceptTextures = new Map();
  let conceptTextureEpoch = 0;
  const previewGroup = new THREE.Group();
  /** 机关模型实例（GLB）：缓存共享几何 / 材质，这里只放本次的克隆节点，重建时摘掉而不 dispose 缓存。 */
  const modelGroup = new THREE.Group();
  scene.add(shapesGroup, selectionGroup, gridGroup, overlayGroup, encounterGroup, mechanismGroup, triggerGroup, waterGroup, batch5Group, lightGroup, routeGroup, guideGroup, conceptGroup, previewGroup, modelGroup);
  const glbCache = new Map();

  // 量尺（PLAN §10.3.2）：线 / 点 / 读数全部画在 DOM 覆盖层上（投影后就是屏幕坐标）。
  // 不用 WebGL 线段：线宽在 WebGL 里恒 1px，压在块面上几乎看不见；DOM 的线可以画粗、还能带描边。
  const measureLayer = document.createElement('div');
  measureLayer.className = 'v3-measure-layer';
  host.appendChild(measureLayer);
  /** 量为 { on, points:[{x,y,z}], fallbackZ }；hover 留在视图内部（每次移动只重画覆盖层）。 */
  let measure = null;
  let measureHover = null;
  let measureSnapCache = null;

  let model = null;
  let selection = null;
  /** 多选集合（PLAN §10.3.4）：只影响高亮描边；拖动仍按焦点那一件。 */
  let selectionSet = [];
  let protoControlMats = [];
  let levelFilter = -1;
  let iso = false;
  let axisModeId = 'ue';
  let overlayItems = [];
  let overlayVisible = false;
  let tool = null;
  let toolZ = 0;
  let createDrag = null;
  /** 剔除起草（3D 里对着墙 / 栏杆拖矩形）：{target,startAlong,startUp,curAlong,curUp,...} */
  let cutCreate = null;
  let pathDraft = null;
  const meshes = [];
  /** 上一次「可见」画布高度：隐藏期间的尺寸变化不参与距离补偿（那是 0×0 的空尺寸）。 */
  let lastH = 0;
  /** 上一次「可见」画布宽度：判断尺寸变化要不要重新取景（右栏开合不算）。 */
  let lastW = 0;
  /** 满幅宽（右栏开合前那一刻的画布宽）：画布被右栏挤窄时按它出画面，画面像素级不动。0 = 还没量过。 */
  let frameW = 0;

  function sizeOf() {
    const rect = host.getBoundingClientRect();
    return [Math.max(1, rect.width), Math.max(1, rect.height)];
  }

  /** 真实相机的右 / 上方向（世界坐标单位向量）：只认 camera.position 与 target。
   *  不拿 cam.yaw / cam.pitch 重算 —— 俯览会把角度吸附到 45°/90°，用 cam 值会跟画面不一致。 */
  function camBasis() {
    const dir = [
      camera.position.x - target.x,
      camera.position.y - target.y,
      camera.position.z - target.z,
    ];
    const { right, up } = cameraBasis(dir);
    return {
      right: new THREE.Vector3(right[0], right[1], right[2]),
      up: new THREE.Vector3(up[0], up[1], up[2]),
    };
  }

  function updateCamera() {
    const [w, h] = sizeOf();
    // 隐藏（切走的页签）时容器是 0×0 / 1×1：一律不动 —— 按它算出来的相机与画布尺寸会把画面拍扁，切回来还不恢复。
    if (w <= 1.5 || h <= 1.5) return;
    if (!(frameW > 0)) frameW = w;
    // 可见 → 可见、画布高度从 lastH 变到 h：相机位姿一点不动，只改视场角，
    // 让 tan(fov/2) 与 h 成正比 —— 画面绕图像中心均匀缩放，像素级不变（不改透视）。
    if (lastH > 1.5 && Math.abs(h - lastH) > 0.5) {
      const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      const nextFov = THREE.MathUtils.radToDeg(2 * Math.atan(tanHalf * h / lastH));
      camera.fov = Math.max(5, Math.min(150, nextFov));
    }
    lastH = h;
    lastW = w;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = `${w}px`;
    renderer.domElement.style.height = `${h}px`;
    applyProjection(w, h);
    const pitch = iso ? THREE.MathUtils.degToRad(45) : cam.pitch;
    const yaw = iso ? Math.round(cam.yaw / (Math.PI / 2)) * (Math.PI / 2) : cam.yaw;
    const x = target.x + cam.distance * Math.cos(pitch) * Math.sin(yaw);
    const y = target.y + cam.distance * Math.sin(pitch);
    const z = target.z + cam.distance * Math.cos(pitch) * Math.cos(yaw);
    camera.position.set(x, y, z);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    updateAxisGizmo();
    faceConceptCards();
    faceGuideRings();
    renderer.render(scene, camera);
    repositionLabels();
    repositionContentLabels();
    repositionTfGizmo();
    repositionCutHandles();
    repositionMountainHandles();
    repositionSlopes();
    repositionMeasure();
  }

  /** 投影：右栏让画布变窄时不重新取景，按「满幅」居中出画面、只显示左侧那一段 —— 画面像素级不动。
   *  画布回到满幅后 offsetX = 0，投影中心重新回到画布中心。 */
  function applyProjection(w, h) {
    const offsetX = viewOffsetForCanvas(frameW, w);
    if (Math.abs(offsetX) > 0.01) {
      camera.setViewOffset(w, h, offsetX, 0, w, h);   // 内部把 aspect 设为 w / h
      return;
    }
    camera.clearViewOffset();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  /** 相机要重新取景（全图 / 默认视角 / F 聚焦）：补偿清零，按当前画布（含右栏占掉的宽度）算。 */
  function reframe() {
    const [w] = sizeOf();
    frameW = w > 1.5 ? w : 0;
  }

  /** 把高度标注按当前相机投影到画布像素坐标；相机后方 / 画布外的标签不显示。 */
  function repositionLabels() {
    if (!heightLabelsVisible || !model) {
      if (labelNodes.size) {
        labelLayer.replaceChildren();
        labelNodes.clear();
      }
      return;
    }
    const [w, h] = sizeOf();
    const labels = buildHeightLabels(model, selection, { levelFilter });
    const seen = new Set();
    const vec = new THREE.Vector3();
    for (const item of labels) {
      const d = designToThree(item.pos);
      vec.set(d[0], d[1], d[2]).project(camera);
      if (!Number.isFinite(vec.x) || !Number.isFinite(vec.y) || !Number.isFinite(vec.z)) continue;
      if (vec.z > 1 || vec.z < -1) continue;   // 相机后方 / 超出裁剪面
      const x = (vec.x * 0.5 + 0.5) * w;
      const y = (-vec.y * 0.5 + 0.5) * h;
      if (x < 0 || x > w || y < 0 || y > h) continue;
      let node = labelNodes.get(item.id);
      if (!node) {
        node = document.createElement('span');
        node.className = 'height-label kind-' + item.kind;
        labelLayer.appendChild(node);
        labelNodes.set(item.id, node);
      }
      if (node.textContent !== item.text) node.textContent = item.text;
      node.style.transform = 'translate(' + x.toFixed(1) + 'px, ' + y.toFixed(1) + 'px) translate(-50%, -50%)';
      seen.add(item.id);
    }
    for (const [id, node] of labelNodes) {
      if (seen.has(id)) continue;
      node.remove();
      labelNodes.delete(id);
    }
  }

  function escapeLabelHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** 整个模型刚打开时（满图适配）的相机距离：作为 3D 的「等效图标大小 = 24px」基准。 */
  function contentFitDistance() {
    if (!model) return 90;
    const b = model.bounds;
    const dx = Math.max((b && b[1]) - (b && b[0]), 8);
    const dy = Math.max((b && b[3]) - (b && b[2]), 8);
    const dz = Math.max((b && b[5]) - (b && b[4]), 4);
    const diagonal = Math.hypot(dx, dy, dz);
    const fov = THREE.MathUtils.degToRad(BASE_FOV);
    return (diagonal / (2 * Math.tan(fov / 2))) * 0.92 + 4;
  }

  /** 3D 里被实体构件挡住 → 不出文字；选中 / 悬停直接跳过这个检查（始终显示）。 */
  function contentLabelOccluded(item, worldPos, distance) {
    if (!item || item.refType === 'water') return false;
    if (!(distance > 0.05)) return false;
    const blockers = [];
    for (const mesh of meshes) {
      const ref = mesh && mesh.userData && mesh.userData.ref;
      if (mesh && mesh.visible !== false && ref && ref.type === 'shape' && !mesh.userData.edges) blockers.push(mesh);
    }
    if (!blockers.length) return false;
    const dir = new THREE.Vector3().subVectors(worldPos, camera.position).normalize();
    contentRaycaster.set(camera.position, dir);
    contentRaycaster.near = 0;
    contentRaycaster.far = Math.max(0.01, distance - 0.15);
    const hits = contentRaycaster.intersectObjects(blockers, false);
    contentRaycaster.far = Infinity;
    return hits.length > 0;
  }

  /** 3D 路线节点文字候选：平时不画（与预览图一样干净）；选中 / 悬停才出名称和明细。 */
  function routeNodeLabelCandidates() {
    if (!model || !Array.isArray(model.routeNodes)) return [];
    const out = [];
    for (const node of model.routeNodes) {
      if (!node || node.id == null || node.id === '') continue;
      const x = Number(node.x);
      const y = Number(node.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const title = routeNodeTitle(node);
      if (!title) continue;
      const detail = routeNodeDetail(node);
      out.push({
        key: 'route-node:' + String(node.id),
        ref: { type: 'route-node', id: String(node.id) },
        refType: 'route-node',
        itemKind: 'route-node',
        levelIndex: null,
        pos: [x, y, Number.isFinite(Number(node.z)) ? Number(node.z) : 0],
        color: null,
        name: title,
        extras: detail ? [detail] : [],
      });
    }
    return out;
  }

  /** 内容缩放文字（3D DOM 覆盖层）：与 2D 共用同一份文字 / 档位门槛 / 避让算法。 */
  function repositionContentLabels() {
    if (!model) {
      if (contentLabelLayer.childElementCount) contentLabelLayer.replaceChildren();
      return;
    }
    const [w, h] = sizeOf();
    if (!(w > 1.5) || !(h > 1.5)) {
      if (contentLabelLayer.childElementCount) contentLabelLayer.replaceChildren();
      return;
    }
    const fitDist = contentFitDistance();
    const sel = selection;
    const selKey = sel && sel.type && sel.id != null ? (sel.type + ':' + sel.id) : '';
    const selKeys = new Set((selectionSet || []).map((ref) => ref.type + ':' + ref.id));
    if (selKey) selKeys.add(selKey);
    const candidates = [];
    const vec = new THREE.Vector3();
    for (const item of [...buildContentLabels(model), ...routeNodeLabelCandidates()]) {
      if (!item || !Array.isArray(item.pos) || !item.pos.every(Number.isFinite)) continue;
      const forced = selKeys.has(item.key) || item.key === hoverContentKey;
      if (!forced && levelFilter >= 0 && item.levelIndex != null && item.levelIndex !== levelFilter) continue;
      // 3D 里的锚点比 2D 多一点视觉中心：标记球心 / 引导菱形 / 机关落点略抬。
      const zOff = item.refType === 'marker' ? (item.itemKind === 'concept' ? 0.9 : 0.32)
        : item.refType === 'guide' ? 0.95 : item.refType === 'proto' ? 0.35 : 0;
      const wp = designToThree([item.pos[0], item.pos[1], item.pos[2] + zOff]);
      vec.set(wp[0], wp[1], wp[2]);
      const distance = camera.position.distanceTo(vec);
      if (!(distance > 0.01)) continue;
      const apparentPx = MARKER_ICON_SIZE * fitDist / distance;
      let tier = 'near';
      let lines = [];
      if (item.refType === 'route-node') {
        // 路线节点：平时不显示名字牌（预览图里没有文字）；选中 / 悬停时才显示名称 + 类型 / 起终点 / 情绪词。
        if (!forced) continue;
        lines = [item.name, ...(Array.isArray(item.extras) ? item.extras : [])];
        lines = lines.filter((line) => line != null && String(line) !== '');
      } else {
        tier = contentLabelTier(apparentPx, forced);
        if (tier === 'none') continue;
        lines = contentLabelLines(item, tier, { full: forced });
      }
      if (!lines.length) continue;
      vec.project(camera);
      if (![vec.x, vec.y, vec.z].every(Number.isFinite) || vec.z > 1 || vec.z < -1) continue;
      const sx = (vec.x * 0.5 + 0.5) * w;
      const sy = (-vec.y * 0.5 + 0.5) * h;
      if (sx < -4 || sx > w + 4 || sy < -4 || sy > h + 4) continue;
      if (!forced && contentLabelOccluded(item, new THREE.Vector3(wp[0], wp[1], wp[2]), distance)) continue;
      candidates.push({
        ...item, lines, tier, forced, anchorX: sx, anchorY: sy,
        gap: Math.max(10, Math.min(38, apparentPx / 2 + 4)),
        priority: forced ? 3 : (tier === 'near' ? 1 : 0),
      });
    }
    const placed = layoutContentLabels(candidates, { width: w, height: h });
    if (!placed.length) {
      if (contentLabelLayer.childElementCount) contentLabelLayer.replaceChildren();
      return;
    }
    contentLabelLayer.innerHTML = placed.map((item) => {
      const lines = item.lines.map((line, i) => '<div class="content-label-' + (i === 0 ? 'name' : 'detail') + '">'
        + escapeLabelHtml(line) + '</div>').join('');
      return '<div class="content-label tier-' + item.tier + (item.forced ? ' forced' : '')
        + '" data-content-label="' + escapeLabelHtml(item.key) + '" style="left:' + item.x.toFixed(1) + 'px;top:'
        + item.y.toFixed(1) + 'px">' + lines + '</div>';
    }).join('');
  }

  // ---- 量尺（PLAN §10.3.2）：设计坐标 → 屏幕投影、吸附、线段与文字 ----

  const measureVec = new THREE.Vector3();

  /** 设计坐标点 → 画布像素；在相机后方 / 裁剪面外返回 null。 */
  function projectDesign(c) {
    if (!c) return null;
    const d = designToThree([c.x, c.y, c.z]);
    measureVec.set(d[0], d[1], d[2]).project(camera);
    if (!Number.isFinite(measureVec.x) || !Number.isFinite(measureVec.y)) return null;
    if (measureVec.z > 1 || measureVec.z < -1) return null;
    const [w, h] = sizeOf();
    return [(measureVec.x * 0.5 + 0.5) * w, (-measureVec.y * 0.5 + 0.5) * h];
  }

  function measureSnapCandidates() {
    if (!model) return [];
    if (!measureSnapCache || measureSnapCache.model !== model) {
      measureSnapCache = { model, points: collectSnapPoints(model) };
    }
    return measureSnapCache.points;
  }

  /** 鼠标事件 → 量尺点：优先吸到附近候选点（10 px），否则用射线命中的表面点，再不行落当前层地面。 */
  function measurePointAt3d(event, noSnap) {
    const rect = renderer.domElement.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    if (!noSnap) {
      const hit = pickSnap(measureSnapCandidates(), projectDesign, sx, sy, 10);
      if (hit) return { x: hit.x, y: hit.y, z: hit.z, kind: hit.kind, label: hit.label };
    }
    const picked = pickAt(event);
    if (picked && picked.point) {
      const d = threeToDesign([picked.point.x, picked.point.y, picked.point.z]);
      return { x: d[0], y: d[1], z: d[2], kind: 'surface', label: SNAP_LABEL.surface };
    }
    const floorZ = Number.isFinite(measure.fallbackZ) ? measure.fallbackZ : 0;
    const ground = designPointFromGround(event, floorZ);
    if (!ground) return null;
    return { x: ground[0], y: ground[1], z: floorZ, kind: 'free', label: SNAP_LABEL.free };
  }

  function updateMeasureGeometry() {
    // 线也画在 DOM 层里（见 repositionMeasure），这里只负责在点数变化后重画一次。
    repositionMeasure();
  }

  /** 覆盖层：每段一条线 + 两端点 + 中点读数；吸附点画十字。全部按投影后的屏幕坐标画。 */
  function repositionMeasure() {
    if (!measure || !measure.on) {
      if (measureLayer.childElementCount) measureLayer.replaceChildren();
      return;
    }
    const [w, h] = sizeOf();
    const pts = (measure.points || []).filter((p) => p && Number.isFinite(p.x));
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('class', 'v3-measure-svg');
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.setAttribute('pointer-events', 'none');
    const nodes = [svg];
    const labelNode = (p, text, cls) => {
      const s = projectDesign(p);
      if (!s) return;
      const span = document.createElement('span');
      span.className = `v3-measure-label ${cls || ''}`.trim();
      span.textContent = text;
      span.style.transform = `translate(${s[0].toFixed(1)}px, ${s[1].toFixed(1)}px) translate(-50%, -50%)`;
      nodes.push(span);
    };
    const lineNode = (a, b, dashed) => {
      const sa = projectDesign(a);
      const sb = projectDesign(b);
      if (!sa || !sb) return;
      const line = document.createElementNS(svgNs, 'line');
      line.setAttribute('x1', sa[0].toFixed(1));
      line.setAttribute('y1', sa[1].toFixed(1));
      line.setAttribute('x2', sb[0].toFixed(1));
      line.setAttribute('y2', sb[1].toFixed(1));
      line.setAttribute('class', dashed ? 'v3-measure-line live' : 'v3-measure-line');
      svg.appendChild(line);
    };
    const dotNode = (p) => {
      const s = projectDesign(p);
      if (!s) return;
      const dot = document.createElementNS(svgNs, 'circle');
      dot.setAttribute('cx', s[0].toFixed(1));
      dot.setAttribute('cy', s[1].toFixed(1));
      dot.setAttribute('r', '4');
      dot.setAttribute('class', 'v3-measure-dot');
      svg.appendChild(dot);
    };
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      lineNode(a, b, false);
      const r = measureReadout(a, b);
      const text = `${r.dist.toFixed(2)} m${Math.abs(r.dz) >= 0.005 ? ` · ${r.dz > 0 ? '+' : '−'}${Math.abs(r.dz).toFixed(2)}` : ''}`;
      labelNode({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }, text, '');
      dotNode(a);
      dotNode(b);
    }
    const last = pts[pts.length - 1];
    if (last && measureHover) {
      lineNode(last, measureHover, true);
      const r = measureReadout(last, measureHover);
      labelNode({ x: (last.x + measureHover.x) / 2, y: (last.y + measureHover.y) / 2, z: (last.z + measureHover.z) / 2 }, `${r.dist.toFixed(2)} m`, 'live');
      if (measureHover.kind && measureHover.kind !== 'free') labelNode(measureHover, measureHover.label || '', 'snap');
    }
    measureLayer.replaceChildren(...nodes);
  }

  /** 选中通道的每一段 / 起草期的最后一段：段中点 + 该段坡度值（投影与 repositionLabels 同一套）。 */
  function slopeEntries() {
    if (!model) return [];
    if (pathDraft && pathDraft.points.length >= 2) {
      const index = pathDraft.points.length - 2;
      const a = pathDraft.points[index];
      const b = pathDraft.points[index + 1];
      const baseZ = draftBaseZ(pathDraft);
      const base = baseZ == null ? toolZ : baseZ;
      return [{
        key: 'draft:' + index,
        toolId: '',
        index,
        a,
        b,
        za: base + (Number.isFinite(Number(a[2])) ? Number(a[2]) : 0),
        zb: base + (Number.isFinite(Number(b[2])) ? Number(b[2]) : 0),
      }];
    }
    if (!selection || selection.type !== 'shape') return [];
    const shape = model.shapes.find((item) => item.id === selection.id);
    const toolRec = shape && shape.tool ? (model.tools || []).find((item) => item.id === shape.tool) : null;
    if (!toolRec || toolRec.type !== 'corridor') return [];
    const points = Array.isArray(toolRec.path) ? toolRec.path : [];
    const out = [];
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      out.push({
        key: toolRec.id + ':' + i,
        toolId: toolRec.id,
        index: i,
        a,
        b,
        za: Number.isFinite(Number(a[2])) ? Number(a[2]) : 0,
        zb: Number.isFinite(Number(b[2])) ? Number(b[2]) : 0,
      });
    }
    return out;
  }

  /** 段中点旁两个互斥输入框（角度 ° / 爬升 m）；节点按 key 复用，事件与 2D 那套同款。 */
  function buildSlopeNode(entry) {
    const wrap = document.createElement('div');
    wrap.className = 'v3-slope';
    wrap.setAttribute('data-slope-index', String(entry.index));
    if (entry.toolId) wrap.setAttribute('data-tool-id', entry.toolId);
    else wrap.setAttribute('data-slope-draft', '1');
    const body = document.createElement('div');
    body.className = 'v3-slope-body';
    const make = (kind, step, title) => {
      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'v3-slope-input';
      input.setAttribute('data-slope-kind', kind);
      input.setAttribute('step', step);
      input.title = title;
      return input;
    };
    const angle = make('angle', '0.5', '这一段坡度角度（°）：正上坡、负下坡，上限 ±44°');
    const rise = make('rise', '0.05', '这一段爬升高度（米）');
    const degree = document.createElement('span');
    degree.className = 's2-slope-unit';
    degree.textContent = '°';
    const meter = document.createElement('span');
    meter.className = 's2-slope-unit';
    meter.textContent = 'm';
    body.append(angle, degree, rise, meter);
    wrap.appendChild(body);
    for (const input of [angle, rise]) {
      const partner = input === angle ? rise : angle;
      for (const type of ['pointerdown', 'pointerup', 'click', 'dblclick', 'keyup']) {
        input.addEventListener(type, (event) => event.stopPropagation());
      }
      input.addEventListener('focus', () => { partner.disabled = true; });
      input.addEventListener('blur', () => { partner.disabled = false; });
      input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        // Enter / Esc 一律吃掉：别让主控把 Enter 当「结束折线」、Esc 当「取消草稿」。
        if (event.key === 'Enter') {
          event.preventDefault();
          input.blur();
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          input.blur();
          repositionSlopes(true);
        }
      });
      input.addEventListener('change', (event) => {
        event.stopPropagation();
        submitSlope(wrap, input);
      });
    }
    return { wrap, angle, rise };
  }

  /** 提交一段坡度：起草期只改草稿点；画完后交给主控（成功 / 失败都由它在模型上重排回位）。 */
  function submitSlope(wrap, input) {
    const index = Number(wrap.getAttribute('data-slope-index'));
    const payload = { kind: input.getAttribute('data-slope-kind'), value: Number(input.value) };
    if (wrap.getAttribute('data-slope-draft')) {
      if (!pathDraft) return;
      const out = applySegmentSlope(pathDraft.points, index, payload);
      if (out.ok) pathDraft.points = out.path;
      buildPreview();
      updateCamera();
      repositionSlopes(true);
      if (callbacks.onDraftSlope) callbacks.onDraftSlope(index, payload, out);
      return;
    }
    if (!callbacks.onSegmentSlope) return;
    callbacks.onSegmentSlope(wrap.getAttribute('data-tool-id'), index, payload);
    // 主控已重建模型（成功 / 失败都调 setModel）：这里按模型值强制回写显示值。
    repositionSlopes(true);
  }

  /** 把坡度框按当前相机投影到画布像素坐标；force 时连正在输入的框也按模型值回写。 */
  function repositionSlopes(force = false) {
    const [w, h] = sizeOf();
    const entries = (w > 1.5 && h > 1.5) ? slopeEntries() : [];
    const seen = new Set();
    const vec = new THREE.Vector3();
    for (const entry of entries) {
      const mid = [
        (Number(entry.a[0]) + Number(entry.b[0])) / 2,
        (Number(entry.a[1]) + Number(entry.b[1])) / 2,
        (entry.za + entry.zb) / 2 + 0.08,
      ];
      const d = designToThree(mid);
      vec.set(d[0], d[1], d[2]).project(camera);
      if (!Number.isFinite(vec.x) || !Number.isFinite(vec.y) || !Number.isFinite(vec.z)) continue;
      if (vec.z > 1 || vec.z < -1) continue;   // 相机后方 / 超出裁剪面
      const x = (vec.x * 0.5 + 0.5) * w;
      const y = (-vec.y * 0.5 + 0.5) * h;
      if (x < 0 || x > w || y < 0 || y > h) continue;
      seen.add(entry.key);
      let node = slopeNodes.get(entry.key);
      if (!node) {
        node = buildSlopeNode(entry);
        slopeLayer.appendChild(node.wrap);
        slopeNodes.set(entry.key, node);
      }
      node.wrap.style.display = '';
      node.wrap.style.transform = 'translate(' + x.toFixed(1) + 'px, ' + y.toFixed(1) + 'px) translate(-50%, -100%)';
      const slope = segmentSlope(entry.a, entry.b);
      if (force || document.activeElement !== node.angle) node.angle.value = slope.angleDeg.toFixed(1);
      if (force || document.activeElement !== node.rise) node.rise.value = slope.rise.toFixed(2);
    }
    for (const [key, node] of slopeNodes) {
      if (seen.has(key)) continue;
      node.wrap.remove();
      slopeNodes.delete(key);
    }
  }
  function disposeGroup(group) {
    for (const child of [...group.children]) {
      group.remove(child);
      child.traverse((node) => {
        if (node.geometry) node.geometry.dispose();
        if (node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          for (const m of mats) m.dispose();
        }
      });
    }
  }

  function groupMembersOf(group) {
    return model && group ? model.shapes.filter((shape) => shape.group === group) : [];
  }

  function groupAabbOf(group) {
    const members = groupMembersOf(group);
    if (!members.length) return null;
    const box = members[0].aabb.slice();
    for (const member of members.slice(1)) {
      box[0] = Math.min(box[0], member.aabb[0]); box[1] = Math.max(box[1], member.aabb[1]);
      box[2] = Math.min(box[2], member.aabb[2]); box[3] = Math.max(box[3], member.aabb[3]);
      box[4] = Math.min(box[4], member.aabb[4]); box[5] = Math.max(box[5], member.aabb[5]);
    }
    return box;
  }

  /** 参考层落在哪一层：1F → model.levels[0].z；找不到用 0。 */
  function levelZ(floorNo) {
    if (!model || !Array.isArray(model.levels)) return 0;
    const level = model.levels[Number(floorNo) - 1];
    return level && Number.isFinite(level.z) ? level.z : 0;
  }

  /** 参考层椭圆点列（设计口径米）：按包围盒取 48 段，画成真圆 / 真椭圆。 */
  function overlayEllipsePoints(item, segments = 48) {
    const cx = (item.x0 + item.x1) / 2;
    const cy = (item.y0 + item.y1) / 2;
    const rx = (item.x1 - item.x0) / 2;
    const ry = (item.y1 - item.y0) / 2;
    const out = [];
    for (let i = 0; i < segments; i += 1) {
      const t = (i / segments) * Math.PI * 2;
      out.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]);
    }
    return out;
  }

  /** 参考层薄片（椭圆 / 多边形）：挤出 0.02（与矩形参考面同厚），轴向沿用 designToThree。 */
  function addOverlayPanel(points, color, opacity, z) {
    let cx = 0;
    let cy = 0;
    for (const p of points) { cx += p[0]; cy += p[1]; }
    cx /= points.length;
    cy /= points.length;
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0] - cx, points[0][1] - cy);
    for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0] - cx, points[i][1] - cy);
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: false, steps: 1 });
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geom, mat);
    // Shape 的 XY 平面绕 X 转 -90° → 世界 (x, 0, -y)，与 designToThree 的 X / -Y 映射一致。
    mesh.rotation.x = -Math.PI / 2;
    const pos = designToThree([cx, cy, z]);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.raycast = () => {};
    mesh.renderOrder = 2;
    overlayGroup.add(mesh);
    const loop = points.map((p) => {
      const q = designToThree([p[0], p[1], z]);
      return new THREE.Vector3(q[0], q[1], q[2]);
    });
    const edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loop),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false, depthTest: false }));
    edge.raycast = () => {};
    edge.renderOrder = 998;
    overlayGroup.add(edge);
  }

  /** 地面带状网格（TASK-046）：把一圈 / 一条折线铺成有宽度的扁带子。
   *  WebGL 的 LineBasicMaterial.linewidth 在多数平台恒为 1 像素（与上方量尺注释同一个坑），
   *  全景（「全图」取景）下 24 米直径的圈只剩十几像素、单像素描边读不出来 —— 这里直接用三角带，
   *  宽度是世界米，任何距离都按像素粗得出来。拾取口径与原来一致：raycast 置空、不进 meshes。
   *  @param {THREE.Vector3[]} points 采样好的点列（同一高度、铺在 XZ 平面）
   *  @param {number} width 带宽（米）
   *  @param {{closed?:boolean, dash?:number, gap?:number, opacity?:number, renderOrder?:number}} opts
   *      dash / gap = 虚线段长 / 间隔长（米）；dash 为 0 就是实线
   */
  function addBand(points, width, color, opts) {
    const o = opts || {};
    const n = points ? points.length : 0;
    if (n < 2) return null;
    const closed = Boolean(o.closed);
    const halfW = Math.max(Number(width) || 0, 0.02) / 2;
    const segs = closed ? n : n - 1;
    // 段切向 / 段长只取 XZ 分量：带子才平贴地面（高度不参与法向）。
    const tan = [];
    const segLen = [];
    for (let i = 0; i < segs; i += 1) {
      const a = points[i];
      const b = points[(i + 1) % n];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      segLen.push(len);
      tan.push(len > 1e-9 ? { x: dx / len, z: dz / len } : { x: 1, z: 0 });
    }
    // 每个顶点往两侧各让 halfW；拐角按斜接拉长，折线转弯处带子才不会变细或裂口。
    const offs = [];
    for (let i = 0; i < n; i += 1) {
      let t;
      let cosHalf = 1;
      if (!closed && i === 0) t = tan[0];
      else if (!closed && i === n - 1) t = tan[segs - 1];
      else {
        const t0 = tan[(i - 1 + segs) % segs];
        const t1 = tan[i % segs];
        const sx = t0.x + t1.x;
        const sz = t0.z + t1.z;
        const len = Math.hypot(sx, sz);
        t = len > 1e-9 ? { x: sx / len, z: sz / len } : t1;
        cosHalf = Math.sqrt(Math.max(0, (1 + (t0.x * t1.x + t0.z * t1.z)) / 2));
      }
      const miter = 1 / Math.max(0.45, cosHalf);   // 尖角封顶 2.2 倍，免得长刺
      offs.push({ x: -t.z * halfW * miter, z: t.x * halfW * miter });
    }
    const dash = Math.max(Number(o.dash) || 0, 0);
    const dashGap = Math.max(Number(o.gap) || 0, 0);
    const period = dash + dashGap;
    const pos = [];
    const idx = [];
    let acc = 0;
    for (let i = 0; i < segs; i += 1) {
      const mid = acc + segLen[i] / 2;
      acc += segLen[i];
      if (period > 0 && (mid % period) > dash) continue;   // 落在虚线的间隔里：跳过这一段
      const a = points[i];
      const b = points[(i + 1) % n];
      const oa = offs[i];
      const ob = offs[(i + 1) % n];
      const base = pos.length / 3;
      pos.push(a.x + oa.x, a.y, a.z + oa.z, a.x - oa.x, a.y, a.z - oa.z,
        b.x + ob.x, b.y, b.z + ob.z, b.x - ob.x, b.y, b.z - ob.z);
      idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
    if (!idx.length) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geom.setIndex(idx);
    const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: Number.isFinite(o.opacity) ? o.opacity : 0.8,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    }));
    mesh.raycast = () => {};
    mesh.renderOrder = Number.isFinite(o.renderOrder) ? o.renderOrder : 998;
    encounterGroup.add(mesh);
    return mesh;
  }

  /** 朝向箭头（出生点 / 存档点 / 敌人投放点 / NPC）：贴地实心箭头，0° 沿设计 +X、逆时针为正。
   *  只是显示辅助：raycast 关闭、不进 meshes，点不到也不抢选中。 */
  function addFacingArrow(marker, color, opacity, length) {
    const facing = markerFacingOf(marker);
    const pos = marker && marker.pos;
    if (facing == null || !Array.isArray(pos) || pos.length !== 3) return null;
    const [dx, dy] = facingVector(facing);
    const lateral = [-dy, dx];
    const L = Math.max(Number(length) || 1.3, 0.5);
    const shaftHalf = Math.max(L * 0.055, 0.06);
    const headHalf = Math.max(L * 0.16, 0.18);
    const neck = Math.max(L - Math.max(L * 0.31, 0.3), L * 0.45);
    const z = Number(pos[2]) + 0.08;
    const pt = (along, side) => designToThree([
      Number(pos[0]) + dx * along + lateral[0] * side,
      Number(pos[1]) + dy * along + lateral[1] * side,
      z,
    ]);
    const tris = [
      [pt(0, -shaftHalf), pt(0, shaftHalf), pt(neck, shaftHalf)],
      [pt(0, -shaftHalf), pt(neck, shaftHalf), pt(neck, -shaftHalf)],
      [pt(neck, -headHalf), pt(neck, headHalf), pt(L, 0)],
    ];
    const coords = [];
    for (const tri of tris) for (const p of tri) coords.push(p[0], p[1], p[2]);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
    const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({
      color: new THREE.Color(color), transparent: true, opacity, depthTest: false, depthWrite: false,
      side: THREE.DoubleSide,
    }));
    mesh.raycast = () => {};
    mesh.renderOrder = 1002;
    mesh.userData = { facingArrow: true, markerId: marker.id };
    shapesGroup.add(mesh);
    return mesh;
  }

  /** 按固定步长（米）加密折线：虚线才有足够细的段可切。 */
  function samplePath(points, step) {
    const out = [];
    const pointStep = Math.max(Number(step) || 0.25, 0.05);
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const parts = Math.max(1, Math.ceil(len / pointStep));
      for (let k = 0; k < parts; k += 1) {
        const f = k / parts;
        out.push(new THREE.Vector3(
          a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f,
        ));
      }
    }
    out.push(points[points.length - 1].clone());
    return out;
  }

  /** 整关包围盒对角线（米）：圈 / 巡逻线的带宽按它定，全图取景下才始终有 8–12 像素粗。 */
  function modelDiagonal() {
    const b = model && Array.isArray(model.bounds) ? model.bounds : null;
    if (!b || b.length !== 6) return 120;
    return Math.hypot(Math.max(b[1] - b[0], 8), Math.max(b[3] - b[2], 8), Math.max(b[5] - b[4], 4));
  }

  /** 参考面样式：level.json 的 `view.overlay` 优先，缺省用内置色。 */
  function overlayLook(kind) {
    // 内置色由主题变量给（同 2D 的 --canvas-cat-*），这里只管透明度口径。
    const fallback = {
      area: { color: catColor('area'), opacity: 0.08 },
      scene: { color: catColor('scene'), opacity: 0.07 },
      component: { color: catColor('component'), opacity: 0.1 },
      other: { color: catColor('other'), opacity: 0.06 },
    };
    const base = fallback[kind] || fallback.other;
    const custom = model && model.view && model.view.overlay ? model.view.overlay[kind] : null;
    return custom ? { color: tune(custom.color), opacity: custom.opacity3d } : base;
  }

  /** 概括图参考面：只读半透明平面 + 边线；不在 meshes 里，点不到。 */
  function buildOverlay() {
    disposeGroup(overlayGroup);
    if (!overlayVisible || !overlayItems.length) return;
    for (const item of overlayItems) {
      if (!item || item.kind === 'marker') continue;
      const dx = item.x1 - item.x0;
      const dy = item.y1 - item.y0;
      if (dx <= 0.05 || dy <= 0.05) continue;
      const look = overlayLook(item.kind);
      const color = new THREE.Color(look.color);
      const z = levelZ(item.floorNo) + 0.03;
      const cx = (item.x0 + item.x1) / 2;
      const cy = (item.y0 + item.y1) / 2;
      // 圆形 / 不规则形状按真实形状铺参考面；矩形与既有组件仍走下面的薄盒（一字不动）。
      if (item.shape === 'ellipse') {
        addOverlayPanel(overlayEllipsePoints(item), color, look.opacity, z);
        continue;
      }
      if (item.shape === 'polygon' && Array.isArray(item.points) && item.points.length >= 3) {
        addOverlayPanel(item.points.map((p) => [Number(p[0]), Number(p[1])]), color, look.opacity, z);
        continue;
      }
      // three 轴：X = 设计 X、Z = -设计 Y；平面用薄盒，尺寸按这个映射换。
      const geom = new THREE.BoxGeometry(dx, 0.02, dy);
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: look.opacity,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geom, mat);
      const pos = designToThree([cx, cy, z]);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.raycast = () => {};
      mesh.renderOrder = 2;
      overlayGroup.add(mesh);
      const edgeMat = new THREE.LineBasicMaterial({
        color, transparent: true, opacity: 0.7, depthWrite: false, depthTest: false,
      });
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geom), edgeMat);
      edge.position.copy(mesh.position);
      edge.raycast = () => {};
      edge.renderOrder = 998;
      overlayGroup.add(edge);
    }
  }

  /** 拖框预览：一层蓝色线框，只读；不参与 raycast。 */
  function buildPreview() {
    disposeGroup(previewGroup);
    if (cutCreate) {
      const t = cutCreate.target;
      const rad = (Number(t.yaw) || 0) * Math.PI / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const vx = -uy;
      const vy = ux;
      const a0 = Math.min(cutCreate.startAlong, cutCreate.curAlong);
      const a1 = Math.max(cutCreate.startAlong, cutCreate.curAlong);
      const b0 = Math.min(cutCreate.startUp, cutCreate.curUp);
      const b1 = Math.max(cutCreate.startUp, cutCreate.curUp);
      const width = a1 - a0;
      const height = b1 - b0;
      if (width < 0.02 || height < 0.02) return;
      const midA = (a0 + a1) / 2;
      const midUp = (b0 + b1) / 2;
      let at;
      if (t.plane === 'mountain') {
        // 山体缺口（3b-3a）：矩形躺在山体底面上（宽沿 u = X、深沿 v = Y），抬 0.02 免得和底面闪面。
        const center = [
          t.center[0] + ux * midA + vx * midUp,
          t.center[1] + uy * midA + vy * midUp,
          Number(t.z0) + 0.02,
        ];
        at = (su, sv) => {
          const d = designToThree([
            center[0] + ux * su * width / 2 + vx * sv * height / 2,
            center[1] + uy * su * width / 2 + vy * sv * height / 2,
            center[2],
          ]);
          return new THREE.Vector3(d[0], d[1], d[2]);
        };
      } else if (t.plane === 'floor') {
        // 地板剔除：矩形躺在地板顶面上（宽沿 u、深沿 v），比顶面抬一点免得和地板闪面。
        const center = [
          t.center[0] + ux * midA + vx * midUp,
          t.center[1] + uy * midA + vy * midUp,
          Number(t.z1) + 0.02,
        ];
        at = (su, sv) => {
          const d = designToThree([
            center[0] + ux * su * width / 2 + vx * sv * height / 2,
            center[1] + uy * su * width / 2 + vy * sv * height / 2,
            center[2],
          ]);
          return new THREE.Vector3(d[0], d[1], d[2]);
        };
      } else {
        const zc = (Number(t.z0) + Number(t.z1)) / 2;
        const center = [t.center[0] + ux * midA, t.center[1] + uy * midA, zc + midUp];
        at = (su, sv) => {
          const d = designToThree([
            center[0] + ux * su * width / 2,
            center[1] + uy * su * width / 2,
            center[2] + sv * height / 2,
          ]);
          return new THREE.Vector3(d[0], d[1], d[2]);
        };
      }
      const corners = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
      const tint = selectInk();
      const planeGeom = new THREE.BufferGeometry().setFromPoints([
        corners[0], corners[1], corners[2], corners[0], corners[2], corners[3],
      ]);
      const sheet = new THREE.Mesh(planeGeom, new THREE.MeshBasicMaterial({
        color: tint, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthTest: false,
      }));
      sheet.renderOrder = 998;
      sheet.raycast = () => {};
      previewGroup.add(sheet);
      const lineGeom = new THREE.BufferGeometry().setFromPoints([...corners, corners[0]]);
      const line = new THREE.Line(lineGeom, new THREE.LineBasicMaterial({
        color: tint, transparent: true, opacity: 0.95, depthTest: false,
      }));
      line.renderOrder = 999;
      line.raycast = () => {};
      previewGroup.add(line);
      return;
    }
    if (pathDraft && pathDraft.points.length) {
      // 每个草稿点按自己的高度画（第三分量 = 相对起点的累计爬升）：填过坡度的段在预览里就抬升。
      // 起点高度来自第一点点中的构件（baseZ），没点中就是工具层高。
      const baseZ = draftBaseZ(pathDraft);
      const base = baseZ == null ? toolZ : baseZ;
      const toThree = (p, rise) => {
        const extra = Number.isFinite(Number(rise)) ? Number(rise) : 0;
        const q = designToThree([p[0], p[1], base + extra + 0.06]);
        return new THREE.Vector3(q[0], q[1], q[2]);
      };
      const points = pathDraft.points.map((p) => toThree(p, p[2]));
      const lastPoint = pathDraft.points[pathDraft.points.length - 1];
      let hover = pathDraft.hover ? toThree(pathDraft.hover, lastPoint ? lastPoint[2] : 0) : null;
      // 楼梯悬停到高处的能站面时，hover 的第三分量是它相对起点的爬升：预览线跟着抬到那个面。
      if (hover && pathDraft.hover && Number.isFinite(Number(pathDraft.hover[2]))) {
        hover = toThree(pathDraft.hover, Number(pathDraft.hover[2]));
      }
      if (points.length > 1) {
        const geom = new THREE.BufferGeometry().setFromPoints(points);
        const line = new THREE.Line(geom, new THREE.LineBasicMaterial({
          color: selectInk(), transparent: true, opacity: 0.95, depthTest: false,
        }));
        line.renderOrder = 999;
        line.raycast = () => {};
        previewGroup.add(line);
      }
      if (hover) {
        const last = points[points.length - 1];
        const geom = new THREE.BufferGeometry().setFromPoints([last, hover]);
        const line = new THREE.Line(geom, new THREE.LineBasicMaterial({
          color: selectInk(), transparent: true, opacity: 0.7, depthTest: false,
        }));
        line.renderOrder = 999;
        line.raycast = () => {};
        previewGroup.add(line);
      }
      for (const p of points) {
        const geom = new THREE.SphereGeometry(0.14, 10, 8);
        const dot = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ color: selectInk(), depthTest: false }));
        dot.position.copy(p);
        dot.renderOrder = 999;
        dot.raycast = () => {};
        previewGroup.add(dot);
      }
      return;
    }
    if (!createDrag) return;
    const x0 = Math.min(createDrag.start[0], createDrag.cur[0]);
    const x1 = Math.max(createDrag.start[0], createDrag.cur[0]);
    const y0 = Math.min(createDrag.start[1], createDrag.cur[1]);
    const y1 = Math.max(createDrag.start[1], createDrag.cur[1]);
    if (x1 - x0 < 0.02 || y1 - y0 < 0.02) return;
    // 房间类型：拖框画在新建后的基础高度上（初始点击位置定的那个面 / 选中层 / 1F）。
    const roomZ = tool && isRoomTypeTool(tool.id) && createDrag && Number.isFinite(Number(createDrag.baseZ))
      ? Number(createDrag.baseZ)
      : null;
    // 装饰落点：有承托面就画在真实地面上，没有就按当前层高示意（2026-12-12 起不再画红拒绝）
    const probe = tool && tool.decor && callbacks.groundProbe
      ? callbacks.groundProbe({ x0, x1, y0, y1 })
      : null;
    const groundZ = roomZ != null ? roomZ : (probe && probe.ok ? Number(probe.z) : toolZ);
    const z = (Number.isFinite(groundZ) ? groundZ : toolZ) + 0.06;
    const tint = selectInk();
    const toThree = (x, y) => {
      const q = designToThree([x, y, z]);
      return new THREE.Vector3(q[0], q[1], q[2]);
    };
    const points = [
      toThree(x0, y0),
      toThree(x1, y0),
      toThree(x1, y1),
      toThree(x0, y1),
    ];
    const geom = new THREE.BufferGeometry().setFromPoints([...points, points[0]]);
    const line = new THREE.Line(geom, new THREE.LineBasicMaterial({
      color: tint, transparent: true, opacity: 0.95, depthTest: false,
    }));
    line.renderOrder = 999;
    line.raycast = () => {};
    previewGroup.add(line);
  }

  function boxMesh(aabb, color, { opacity = 1, solid = true, levelIndex = 0, ref = null } = {}) {
    const c = aabbToThree(aabb);
    const size = new THREE.Vector3(c[1] - c[0], c[3] - c[2], c[5] - c[4]);
    const center = new THREE.Vector3((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
    const geom = new THREE.BoxGeometry(Math.max(size.x, 0.02), Math.max(size.y, 0.02), Math.max(size.z, 0.02));
    const dim = levelFilter >= 0 && levelIndex !== levelFilter;
    const material = new THREE.MeshLambertMaterial({
      color: new THREE.Color(color),
      transparent: opacity < 1 || dim,
      opacity: dim ? 0.07 : opacity,
      side: THREE.DoubleSide,
      depthWrite: opacity >= 1 && !dim,
    });
    const mesh = new THREE.Mesh(geom, material);
    mesh.position.copy(center);
    mesh.userData = { ref, baseOpacity: dim ? 0.07 : opacity, dim, color };
    if (!solid) {
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geom),
        new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: dim ? 0.15 : 0.5 }),
      );
      edges.position.copy(center);
      edges.userData = { ref, edges: true };
      return { mesh, edges };
    }
    return { mesh, edges: null };
  }

  /** OBB：8 角点直接建几何（已是世界坐标），法线 flat；不再用 aabb 中心定位。 */
  function obbGeometry(obb) {
    const pts = obbCorners(obb).map((p) => designToThree(p));
    const positions = new Float32Array(OBB_FACE_INDICES.length * 3);
    OBB_FACE_INDICES.forEach((index, i) => {
      const p = pts[index];
      positions[i * 3] = p[0];
      positions[i * 3 + 1] = p[1];
      positions[i * 3 + 2] = p[2];
    });
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.computeVertexNormals();   // 非索引几何：每个三角形独立法线（flat）
    return geom;
  }

  function obbMesh(obb, color, { opacity = 1, solid = true, levelIndex = 0, ref = null } = {}) {
    const geom = obbGeometry(obb);
    const dim = levelFilter >= 0 && levelIndex !== levelFilter;
    const material = new THREE.MeshLambertMaterial({
      color: new THREE.Color(color),
      transparent: opacity < 1 || dim,
      opacity: dim ? 0.07 : opacity,
      side: THREE.DoubleSide,
      depthWrite: opacity >= 1 && !dim,
    });
    const mesh = new THREE.Mesh(geom, material);
    mesh.userData = { ref, baseOpacity: dim ? 0.07 : opacity, dim, color };
    if (!solid) {
      // 边线用同一几何：共面三角形的内部对角线会被 EdgesGeometry 按角度合并掉。
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geom),
        new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: dim ? 0.15 : 0.5 }),
      );
      edges.userData = { ref, edges: true };
      return { mesh, edges };
    }
    return { mesh, edges: null };
  }

  /** railing 件的本地框：有 obb 用它自己的三轴（坡道栏杆的 pitch 也跟着）；
   *  老数据没有 obb 时按 AABB 的长边当栏杆长、短边当厚，竖直立着。 */
  function railingFrame(shape) {
    if (shape.obb) return { center: shape.obb.center, size: shape.obb.size, basis: obbBasis(shape.obb) };
    const a = Array.isArray(shape.aabb) && shape.aabb.length === 6
      ? shape.aabb.map(Number) : [0, 0.1, 0, 0.1, 0, 1];
    const sx = Math.max(0.02, Math.abs(a[1] - a[0]));
    const sy = Math.max(0.02, Math.abs(a[3] - a[2]));
    const sz = Math.max(0.1, Math.abs(a[5] - a[4]));
    const alongX = sx >= sy;
    const bu = designToThree(alongX ? [1, 0, 0] : [0, 1, 0]);
    const bv = designToThree(alongX ? [0, 1, 0] : [-1, 0, 0]);
    const bw = designToThree([0, 0, 1]);
    return {
      center: [(a[0] + a[1]) / 2, (a[2] + a[3]) / 2, (a[4] + a[5]) / 2],
      size: [Math.max(sx, sy), Math.min(sx, sy), sz],
      basis: new THREE.Matrix4().makeBasis(
        new THREE.Vector3(bu[0], bu[1], bu[2]),
        new THREE.Vector3(bv[0], bv[1], bv[2]),
        new THREE.Vector3(bw[0], bw[1], bw[2]),
      ),
    };
  }

  /**
   * 栏杆按栅栏画（2026-12-15 用户口径）：一根 railing 件的范围不变，里面拼出立柱 + 三道横杆。
   * 各杆件合并成一个 BufferGeometry（一个 Mesh）—— 仍是一个可点选的构件，不会变成一堆散件；
   * 2D / 数据 / 构建包 / UE 的 railing 语义都不变（UE 那边本来就是 Blockout_Railing 栅栏蓝图）。
   */
  function railingMesh(shape, color, { opacity = 1, levelIndex = 0, ref = null } = {}) {
    const frame = railingFrame(shape);
    const bars = fenceBars(frame.size[0], frame.size[1], frame.size[2]);
    const pieces = [];
    for (const bar of bars) {
      const geom = new THREE.BoxGeometry(bar.size[0], bar.size[1], bar.size[2]);
      geom.translate(bar.center[0], bar.center[1], bar.center[2]);
      pieces.push(geom);
    }
    const geometry = pieces.length
      ? mergeGeometries(pieces, false)
      : new THREE.BoxGeometry(frame.size[0], frame.size[1], frame.size[2]);
    for (const piece of pieces) piece.dispose();
    const dim = levelFilter >= 0 && levelIndex !== levelFilter;
    const material = new THREE.MeshLambertMaterial({
      color: new THREE.Color(color),
      transparent: opacity < 1 || dim,
      opacity: dim ? 0.07 : opacity,
      side: THREE.DoubleSide,
      depthWrite: opacity >= 1 && !dim,
    });
    const mesh = new THREE.Mesh(geometry, material);
    const c = designToThree(frame.center);
    mesh.position.set(c[0], c[1], c[2]);
    mesh.setRotationFromMatrix(frame.basis);
    mesh.userData = { ref, baseOpacity: dim ? 0.07 : opacity, dim, color };
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry),
      new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: dim ? 0.15 : 0.5 }),
    );
    edges.position.copy(mesh.position);
    edges.quaternion.copy(mesh.quaternion);
    edges.userData = { ref, edges: true };
    return { mesh, edges };
  }

  /**
   * 楼梯（2026-12-17）：一件 kind=stair 的范围不变，3D 里按本地 +X 上行拼出真正的踏步造型
   * （踏步与两侧包边合并成一个 Mesh 的两个材质槽，仍是一个可点选构件，不拆成散件）。步数与 UE 的
   * Blockout_Stairs_Linear 同口径：高差 ÷ 45 cm，至少 2 级。
   */
  function stairMesh(shape, color, { opacity = 1, levelIndex = 0, ref = null } = {}) {
    let center;
    let size;
    let basis;
    if (shape.obb) {
      center = shape.obb.center;
      size = shape.obb.size;
      basis = obbBasis(shape.obb);
    } else {
      const a = shape.aabb.map(Number);
      const dx = Math.abs(a[1] - a[0]);
      const dy = Math.abs(a[3] - a[2]);
      const dz = Math.abs(a[5] - a[4]);
      const alongX = dx >= dy;
      center = [(a[0] + a[1]) / 2, (a[2] + a[3]) / 2, (a[4] + a[5]) / 2];
      size = [Math.max(dx, dy), Math.max(0.02, Math.min(dx, dy)), Math.max(0.02, dz)];
      const bu = designToThree(alongX ? [1, 0, 0] : [0, 1, 0]);
      const bv = designToThree(alongX ? [0, 1, 0] : [-1, 0, 0]);
      const bw = designToThree([0, 0, 1]);
      basis = new THREE.Matrix4().makeBasis(
        new THREE.Vector3(bu[0], bu[1], bu[2]),
        new THREE.Vector3(bv[0], bv[1], bv[2]),
        new THREE.Vector3(bw[0], bw[1], bw[2]),
      );
    }
    const L = Math.max(0.05, Number(size[0]) || 0.05);
    const W = Math.max(0.05, Number(size[1]) || 0.05);
    const H = Math.max(0.05, Number(size[2]) || 0.05);
    // 新楼梯（2026-12-17 起）由工具写明这一段实际几级（级数 = 水平长度 ÷ 单级步长）；
    // 老数据没有 stairSteps 时仍按 UE 蓝图老口径「高差 ÷ 45 cm、至少 2 级」兜底。
    const rawSteps = Number(shape.stairSteps);
    const steps = Number.isFinite(rawSteps) && rawSteps > 0
      ? Math.min(200, Math.max(1, Math.round(rawSteps)))
      : Math.min(200, Math.max(2, Math.round(H / 0.45)));
    const run = L / steps;
    const rise = H / steps;
    const pieces = [];
    for (let i = 0; i < steps; i += 1) {
      const h = rise * (i + 1);
      const geom = new THREE.BoxGeometry(run, W, h);
      geom.translate(-L / 2 + run * (i + 0.5), 0, -H / 2 + h / 2);
      pieces.push(geom);
    }
    const stairGeometry = mergeGeometries(pieces, false);
    for (const piece of pieces) piece.dispose();
    const dim = levelFilter >= 0 && levelIndex !== levelFilter;
    // 包边（2026-12-17）：每段梯左右各一条米白斜条，沿本地 +X 随坡度上行；与踏步合并在同一个
    // Mesh 的两个材质槽里（一组几何 + 两套材质），仍是一颗可点选 / 淡显的楼梯，不新增可拾取件。
    const trimPlan = stairTrimPlan({ length: L, width: W, height: H, rise });
    const trimPieces = [];
    for (const bar of trimPlan.bars) {
      const piece = new THREE.BoxGeometry(bar.size[0], bar.size[1], bar.size[2]);
      piece.rotateY(bar.angle);
      piece.translate(bar.center[0], bar.center[1], bar.center[2]);
      trimPieces.push(piece);
    }
    const trimGeometry = mergeGeometries(trimPieces, false);
    for (const piece of trimPieces) piece.dispose();
    const geometry = mergeGeometries([stairGeometry, trimGeometry], true);
    stairGeometry.dispose();
    trimGeometry.dispose();
    const makeStairMaterial = (matColor) => new THREE.MeshLambertMaterial({
      color: new THREE.Color(matColor),
      transparent: opacity < 1 || dim,
      opacity: dim ? 0.07 : opacity,
      side: THREE.DoubleSide,
      depthWrite: opacity >= 1 && !dim,
    });
    const material = makeStairMaterial(color);
    const trimColor = stairTrimColor(color);
    const trimMaterial = makeStairMaterial(trimColor);
    const mesh = new THREE.Mesh(geometry, [material, trimMaterial]);
    const c = designToThree(center);
    mesh.position.set(c[0], c[1], c[2]);
    mesh.setRotationFromMatrix(basis);
    mesh.userData = { ref, baseOpacity: dim ? 0.07 : opacity, dim, color, trimColor };
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry),
      new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: dim ? 0.15 : 0.5 }),
    );
    edges.position.copy(mesh.position);
    edges.quaternion.copy(mesh.quaternion);
    edges.userData = { ref, edges: true };
    return { mesh, edges };
  }

  /**
   * 剔除矩形（工作台里的可选标记）：半透明薄片 + 亮边线，能看见、能点中；
   * 用 Basic 材质不吃光，暗色 / 浅色主题都清楚；dim 层压到几乎透明。
   */
  function cutMesh(shape, color, { levelIndex = 0, ref = null } = {}) {
    const dim = levelFilter >= 0 && levelIndex !== levelFilter;
    let geom;
    if (shape.obb) geom = obbGeometry(shape.obb);
    else {
      const c = aabbToThree(shape.aabb);
      geom = new THREE.BoxGeometry(
        Math.max(0.02, c[1] - c[0]), Math.max(0.02, c[3] - c[2]), Math.max(0.02, c[5] - c[4]),
      );
      geom.translate((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
    }
    const opacity = dim ? 0.05 : 0.24;
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color), transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
    });
    const mesh = new THREE.Mesh(geom, material);
    mesh.userData = { ref, baseOpacity: opacity, dim, color };
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geom),
      new THREE.LineBasicMaterial({
        color: new THREE.Color(color), transparent: true, opacity: dim ? 0.14 : 0.95,
      }),
    );
    edges.userData = { ref, edges: true };
    return { mesh, edges };
  }

  /** 圆柱：AABB 是外接方盒，半径取 XY 短边的一半，高度 = Z 跨度。
   *  带 obb（三轴转过角度）时改按本地尺寸 + 三根轴摆：躺平 / 斜靠的圆柱也画对。 */
  function cylinderMesh(aabb, color, { levelIndex = 0, ref = null, obb = null } = {}) {
    const dim = levelFilter >= 0 && levelIndex !== levelFilter;
    const material = new THREE.MeshLambertMaterial({
      color: new THREE.Color(color),
      transparent: dim,
      opacity: dim ? 0.07 : 1,
      side: THREE.DoubleSide,
      depthWrite: !dim,
    });
    let geom;
    let position;
    let basis = null;
    if (obb) {
      const radius = Math.max(0.02, Math.min(obb.size[0], obb.size[1]) / 2);
      const height = Math.max(0.02, obb.size[2]);
      geom = new THREE.CylinderGeometry(radius, radius, height, 24);
      geom.rotateX(Math.PI / 2);   // 轴向改成局部 +Z，与 obb 的 w 轴一致
      basis = obbBasis(obb);
      const c = designToThree(obb.center);
      position = new THREE.Vector3(c[0], c[1], c[2]);
    } else {
      const c = aabbToThree(aabb);
      const spanX = c[1] - c[0];
      const spanZ = c[5] - c[4];
      const height = c[3] - c[2];
      const radius = Math.max(0.02, Math.min(spanX, spanZ) / 2);
      geom = new THREE.CylinderGeometry(radius, radius, Math.max(height, 0.02), 24);
      position = new THREE.Vector3((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
    }
    const mesh = new THREE.Mesh(geom, material);
    mesh.position.copy(position);
    if (basis) mesh.setRotationFromMatrix(basis);
    mesh.userData = { ref, baseOpacity: dim ? 0.07 : 1, dim, color };
    return mesh;
  }

  /** 圆锥：同圆柱；带 obb 时按本地轴摆（锥尖在 +w 那头）。 */
  function coneMesh(aabb, color, { levelIndex = 0, ref = null, obb = null } = {}) {
    const dim = levelFilter >= 0 && levelIndex !== levelFilter;
    const material = new THREE.MeshLambertMaterial({
      color: new THREE.Color(color),
      transparent: dim,
      opacity: dim ? 0.07 : 1,
      side: THREE.DoubleSide,
      depthWrite: !dim,
    });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    if (obb) {
      const radius = Math.max(0.02, Math.min(obb.size[0], obb.size[1]) / 2);
      const height = Math.max(0.02, obb.size[2]);
      const geom = new THREE.ConeGeometry(radius, height, 24);
      geom.rotateX(Math.PI / 2);
      mesh.geometry = geom;
      mesh.setRotationFromMatrix(obbBasis(obb));
      const c = designToThree(obb.center);
      mesh.position.set(c[0], c[1], c[2]);
    } else {
      const c = aabbToThree(aabb);
      const spanX = c[1] - c[0];
      const spanZ = c[5] - c[4];
      const height = c[3] - c[2];
      const radius = Math.max(0.02, Math.min(spanX, spanZ) / 2);
      mesh.geometry = new THREE.ConeGeometry(radius, Math.max(height, 0.02), 24);
      mesh.position.set((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
    }
    mesh.userData = { ref, baseOpacity: dim ? 0.07 : 1, dim, color };
    return mesh;
  }

  /** 2026-12-26：三角网格地面（贴合轮廓 / 局部调整后的连接面）；不是盒体。 */
  function meshShapeMesh(shape, color, { levelIndex = 0, ref = null, opacity = null } = {}) {
    const dim = levelFilter >= 0 && levelIndex !== levelFilter;
    const material = new THREE.MeshLambertMaterial({
      color: new THREE.Color(color),
      transparent: dim,
      opacity: dim ? 0.07 : (opacity == null ? 1 : opacity),
      side: THREE.DoubleSide,
      depthWrite: !dim,
    });
    const positions = [];
    for (const tri of shape.mesh.t) {
      for (const index of tri) {
        const p = shape.mesh.v[index];
        if (!p) continue;
        const q = designToThree([Number(p[0]), Number(p[1]), Number(p[2])]);
        positions.push(q[0], q[1], q[2]);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, material);
    mesh.userData = { ref, baseOpacity: dim ? 0.07 : (opacity == null ? 1 : opacity), dim, color };
    return { mesh, edges: null };
  }

  /** obb 的三根本地轴（设计坐标）→ three 的旋转矩阵（列 = 局部 X / Y / Z 在 three 里的方向）。 */
  function obbBasis(obb) {
    const [u, v, w] = obbAxes(obb);
    const bu = designToThree(u);
    const bv = designToThree(v);
    const bw = designToThree(w);
    return new THREE.Matrix4().makeBasis(
      new THREE.Vector3(bu[0], bu[1], bu[2]),
      new THREE.Vector3(bv[0], bv[1], bv[2]),
      new THREE.Vector3(bw[0], bw[1], bw[2]),
    );
  }

  // TASK-052：任务三点按 qrole 上色（三色表在 model.js 唯一源，与 2D 同一份）。
  /** 占位体积（TASK-044 §6.6）：敌人 / 机关 / 场景按尺寸立圆柱 / 盒 / 锥；有 facing 的盒按 yaw 转。
   *  ref 指回标记，点体积就选中对应标记（右栏出标记卡片）。 */
  function buildPlaceholders() {
    if (!model || !Array.isArray(model.placeholders) || !model.placeholders.length) return;
    for (const ph of model.placeholders) {
      // 批 5 六类由 buildBatch5 立（扇形 / 圆环 / 体积），这里不再立占位盒
      if (BATCH5_KINDS.includes(ph.klass)) continue;
      const pos = ph.pos;
      if (!Array.isArray(pos) || pos.length !== 3) continue;
      const size = Array.isArray(ph.size) && ph.size.length === 3 ? ph.size.map(Number) : [1, 1, 2];
      const [w, d, h] = [Math.max(size[0] || 0, 0.1), Math.max(size[1] || 0, 0.1), Math.max(size[2] || 0, 0.1)];
      const aabb = [pos[0] - w / 2, pos[0] + w / 2, pos[1] - d / 2, pos[1] + d / 2, pos[2], pos[2] + h];
      const marker = (model.markers || []).find((m) => m.id === ph.id) || null;
      // 六档怪物用 3D 白盒模型，触发召唤点用六芒星：不再立旧的通用占位盒 / 球。
      if (marker && (isMonsterMarker(marker) || isTriggerSummon(marker))) continue;
      // 有已入册模型的机关：方盒 / 圆柱占位让位给真正的模型（加载成功后才让位；失败仍是原占位）。
      if (marker && modelReadyForMarker(marker)) continue;
      const phAttrs = marker && marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs)
        ? marker.attrs : {};
      // TASK-052：任务点按 qrole 上色；朝向统一走 markerFacingOf（四类标记一套口径）
      const questTint = marker && marker.kind === 'quest' ? QUEST_ROLE_COLOR[phAttrs.qrole] : null;
      const facing = markerFacingOf(marker);
      const color = questTint ? tune(questTint) : (ph.color ? tune(ph.color) : ink('text'));
      const ref = { type: 'marker', id: ph.id };
      let mesh;
      if (ph.shape === 'cylinder') {
        mesh = cylinderMesh(aabb, color, { ref });
      } else if (ph.shape === 'cone') {
        mesh = coneMesh(aabb, color, { ref });
      } else if (facing != null) {
        const built = obbMesh({ center: [pos[0], pos[1], pos[2] + h / 2], size: [w, d, h], yaw: facing, pitch: 0 },
          color, { opacity: 0.75, solid: true, ref });
        mesh = built.mesh;
        if (built.edges) { built.edges.raycast = () => {}; shapesGroup.add(built.edges); }
      } else {
        const built = boxMesh(aabb, color, { opacity: 0.75, solid: true, ref });
        mesh = built.mesh;
        if (built.edges) { built.edges.raycast = () => {}; shapesGroup.add(built.edges); }
      }
      mesh.userData.kind = 'placeholder';
      shapesGroup.add(mesh);
      meshes.push(mesh);
      // NPC（TASK-052 §6.2）：交互半径圈（attrs.radius，cm → m，贴地面）。
      // 朝向箭头由 buildMarkers 统一画；这里的辅助线不可拾取，不抢选中。
      if (marker && marker.kind === 'npc') {
        const radiusM = Number(phAttrs.radius) / 100;
        if (Number.isFinite(radiusM) && radiusM > 0) {
          const loopPts = [];
          const steps = 48;
          for (let i = 0; i < steps; i += 1) {
            const ang = (Math.PI * 2 * i) / steps;
            loopPts.push(designToThree([pos[0] + Math.cos(ang) * radiusM, pos[1] + Math.sin(ang) * radiusM, pos[2] + 0.05]));
          }
          const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loopPts),
            new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false }));
          ring.userData = { ref };
          ring.raycast = () => {};
          shapesGroup.add(ring);
        }
      }
    }
  }

  function modelCacheKey(entry) {
    return String(entry.id) + ':' + String((entry.sha256 && entry.sha256.glb) || entry.baselineModelSha || '')
      + ':' + String((entry.assetBase64 || entry.glbBase64 || '').length);
  }

  /** 模型条目对应的 GLB 是否已经解析好；只有这一步成功，占位方盒才让位。 */
  function modelReadyForMarker(marker) {
    const ref = modelRefOf(marker);
    if (!ref || !model || !model.modelById) return false;
    const entry = model.modelById[ref.modelId];
    if (!entry || !entry.glbBase64) return false;
    const rec = glbCache.get(modelCacheKey(entry));
    return Boolean(rec && rec.status === 'ok' && rec.root);
  }

  /** 按条目缓存解析好的 GLB；同一条目多处实例共享几何 / 材质。 */
  function ensureModelLoaded(entry) {
    const key = modelCacheKey(entry);
    let rec = glbCache.get(key);
    if (rec) return rec;
    rec = { status: 'loading', root: null, error: '' };
    glbCache.set(key, rec);
    try {
      const binary = atob(String(entry.glbBase64 || ''));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      new GLTFLoader().parse(bytes.buffer, '', (gltf) => {
        rec.status = 'ok';
        rec.root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
        if (model) build({ keepCamera: true });
      }, (error) => {
        rec.status = 'failed';
        rec.error = String((error && error.message) || error || '模型解析失败');
        if (model) build({ keepCamera: true });
      });
    } catch (error) {
      rec.status = 'failed';
      rec.error = String((error && error.message) || error || '模型解析失败');
    }
    return rec;
  }

  /** 已加载的机关模型实例：替换同一标记的占位盒，位置 = 落点，绕 Z 按 attrs.modelYaw 转。 */
  function buildModelInstances() {
    for (const child of [...modelGroup.children]) modelGroup.remove(child);
    if (!model) return;
    for (const marker of model.markers || []) {
      const ref = modelRefOf(marker);
      if (!ref) continue;
      const entry = model.modelById && model.modelById[ref.modelId];
      if (!entry || !entry.glbBase64) continue;
      const rec = ensureModelLoaded(entry);
      if (rec.status !== 'ok' || !rec.root) continue;
      const clone = rec.root.clone(true);
      const p = designToThree(marker.pos);
      clone.position.set(p[0], p[1], p[2]);
      clone.rotation.y = (Number(ref.yaw) || 0) * Math.PI / 180;
      const pickRef = { type: 'marker', id: marker.id };
      clone.traverse((node) => {
        if (!node.isMesh) return;
        node.userData.ref = pickRef;
        node.userData.kind = 'model';
        // 模型只是外壳：不挡住墙 / 地面的点选顺序由 raycaster 距离自然决定；点中它的任何网格都回到同一标记。
        meshes.push(node);
      });
      clone.userData.kind = 'model-instance';
      clone.userData.markerId = marker.id;
      clone.userData.modelId = entry.id;
      modelGroup.add(clone);
    }
    // 原型工坊：本关摆放的工程副本模型（只显示，不抢旧构件的点选）。母版/副本文件读不到就不画，不崩。
    const protoById = (model && model.protoById) || {};
    const protoPlacements = (model && model.prototypes && Array.isArray(model.prototypes.placements))
      ? model.prototypes.placements : [];
    for (const placement of protoPlacements) {
      if (!placement || !Array.isArray(placement.pos) || !protoById[placement.copyId]) continue;
      const entry = protoById[placement.copyId];
      if (!entry.glbBase64) continue;
      const rec = ensureModelLoaded(entry);
      if (rec.status !== 'ok' || !rec.root) continue;
      const clone = rec.root.clone(true);
      const p = designToThree(placement.pos);
      clone.position.set(p[0], p[1], p[2]);
      clone.rotation.y = (Number(placement.yaw) || 0) * Math.PI / 180;
      clone.traverse((node) => {
        if (!node.isMesh) return;
        node.userData.ref = { type: 'proto', id: placement.id };
        node.userData.kind = 'prototype-instance';
        meshes.push(node);
      });
      clone.userData.kind = 'prototype-instance';
      clone.userData.placementId = placement.id;
      clone.userData.copyId = placement.copyId;
      modelGroup.add(clone);
      // 可交互门（2026-12-31 批次②b，照效果图）：门的正上方一块「可交互门」文字牌；模型仍是上面这枚副本 glb，不重做。
      const doorTool = placement.doorToolId
        ? ((model.tools || []).find((item) => item && item.id === placement.doorToolId && item.type === 'mechdoor') || null)
        : null;
      if (doorTool) {
        const label = guideTextSprite('可交互门', ink('fg'), 1);
        if (label) {
          const top = designToThree([
            Number(placement.pos[0]), Number(placement.pos[1]),
            (Number(placement.pos[2]) || 0) + (Number(doorTool.height) || 2),
          ]);
          label.position.set(top[0], top[1] + 0.35, top[2]);
          modelGroup.add(label);
        }
      }
    }
    // 机关线 · 控制关系（2026-12-20）：红色箭头，从控制者指向被控者。
    const pById = new Map(protoPlacements.filter((p) => p && p.id).map((p) => [String(p.id), p]));
    const controlInk = ink('bad') || ink('accent');
    protoControlMats = [];
    for (const p of protoPlacements) {
      if (!p || !Array.isArray(p.controls) || !Array.isArray(p.pos)) continue;
      for (const targetId of p.controls) {
        const q = pById.get(String(targetId));
        if (!q || !Array.isArray(q.pos)) continue;
        const a = designToThree([Number(p.pos[0]), Number(p.pos[1]), Number(p.pos[2] || 0) + 1.2]);
        const b = designToThree([Number(q.pos[0]), Number(q.pos[1]), Number(q.pos[2] || 0) + 1.2]);
        const pa = new THREE.Vector3(a[0], a[1], a[2]);
        const pb = new THREE.Vector3(b[0], b[1], b[2]);
        const dir = new THREE.Vector3().subVectors(pb, pa);
        if (dir.length() < 0.05) continue;
        dir.normalize();
        const active = selection && selection.type === 'proto' && (selection.id === p.id || selection.id === targetId);
        const mat = new THREE.LineBasicMaterial({ color: new THREE.Color(controlInk), transparent: true, opacity: active ? 1 : 0.7, depthTest: false });
        const geo = new THREE.BufferGeometry().setFromPoints([pa, pb.clone().addScaledVector(dir, -0.35)]);
        const line = new THREE.Line(geo, mat);
        line.raycast = () => {};
        line.userData.kind = 'proto-control';
        modelGroup.add(line);
        protoControlMats.push({ mat, phase: 0 });
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.4, 8),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(controlInk), transparent: true, opacity: active ? 1 : 0.8, depthTest: false }));
        cone.position.copy(pb);
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        cone.raycast = () => {};
        cone.userData.kind = 'proto-control';
        modelGroup.add(cone);
        protoControlMats.push({ mat: cone.material, phase: 1.2 });
      }
    }
  }

  /** 触发区（TASK-051 §7.2-B4）：盒体线框（只描边可点选）+ 到目标的连线。
   *  实体盒 opacity 0.05 且 raycast 置空（射线穿过去，盒里的构件 / 标记照常先被选中），
   *  线框（LineSegments）进 meshes 可拾取；连线走地面带（不可拾取，不抢点击）。 */
  function buildTriggerZones() {
    disposeGroup(triggerGroup);   // 只清自己这层：换配色 / 重建时不会叠加重复盒体
    if (!model) return;
    const zones = Array.isArray(model.triggerZones) ? model.triggerZones : [];
    if (!zones.length) return;
    const color = tune(catColor('trigger') || catColor('other'));
    const docLike = { birdseye: { markers: model.markers || [] }, triggerZones: zones };
    const band = Math.max(0.4, Math.min(modelDiagonal() * 0.008, 1.6));
    for (const zone of zones) {
      const center = zone.box.center;
      const size = zone.box.size;
      if (!size.every((v) => v > 0)) continue;
      const aabb = [center[0] - size[0] / 2, center[0] + size[0] / 2,
        center[1] - size[1] / 2, center[1] + size[1] / 2,
        center[2] - size[2] / 2, center[2] + size[2] / 2];
      const built = boxMesh(aabb, color, { opacity: 0.05, solid: false, ref: { type: 'trigger-zone', id: zone.id } });
      // 体积只画不拾取：射线穿过盒体，盒里的构件 / 标记仍然先被选中
      built.mesh.raycast = () => {};
      triggerGroup.add(built.mesh);
      if (built.edges) {
        triggerGroup.add(built.edges);
        // 线框可拾取：抓一个触发区靠点它的边框（Line 命中容差见 raycaster.params.Line.threshold）
        meshes.push(built.edges);
      }
      // 连线：从盒中心到目标（机关 / 装置的标记点、另一个触发区的盒中心），预留类型不画
      for (const link of zoneLinks(docLike, zone)) {
        const list = [link.from, link.to].map((p) => {
          const q = designToThree([Number(p[0]), Number(p[1]), Number(p[2])]);
          return new THREE.Vector3(q[0], q[1], q[2]);
        });
        const linkMesh = addBand(list, band, color, { dash: band * 4, gap: band * 2.2, opacity: 0.7, renderOrder: 996 });
        if (linkMesh) {
          linkMesh.userData.triggerLinkType = link.type;
          linkMesh.userData.triggerLinkRef = link.ref;
          linkMesh.userData.triggerLinkZone = zone.id;
          if (link.type === 'summon') linkMesh.visible = false;
        }
      }
    }
    updateTriggerLinkVisibility();
  }

  /** 触发事件 ↔ 触发召唤点的连线只有选中其中一端时才显示；触发事件之间的旧链线照旧。 */
  function updateTriggerLinkVisibility() {
    const sel = selection;
    encounterGroup.traverse((child) => {
      const data = child && child.userData;
      if (!data || data.triggerLinkType !== 'summon') return;
      child.visible = Boolean(sel && ((sel.type === 'trigger-zone' && sel.id === data.triggerLinkZone)
        || (sel.type === 'marker' && sel.id === data.triggerLinkRef)));
    });
  }

  /** 水域（TASK-062）：3D 画成不透明水平水面（河 / 渠沿 path 按 width 铺带、池 / 海按 polygon），
   *  落差 > WATERFALL_DROP_THRESHOLD 的段拆成上游半段水平水面 + 落点竖直水面 + 下游半段水平水面（TASK-063）；
   *  颜色与 2D 读同一常量（WATER_COLOR / WATERFALL_COLOR）。
   *  预览态（model.preview）用生成结果的 waterGeometry / waterfalls 替换水，虚线描边区分；永远不改文档。 */
  function buildWater() {
    disposeGroup(waterGroup);
    if (!model) return;
    const preview = model.preview || null;
    const bodies = Array.isArray(model.waterBodies) ? model.waterBodies : [];
    if (!bodies.length) return;
    const addMesh = (positions, color, ref) => {
      const pts = positions.map((q) => designToThree(q));
      const arr = new Float32Array(pts.length * 3);
      pts.forEach((q, i) => { arr[i * 3] = q[0]; arr[i * 3 + 1] = q[1]; arr[i * 3 + 2] = q[2]; });
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      geom.computeVertexNormals();
      const mat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(color), transparent: false, opacity: 1, side: THREE.DoubleSide, depthWrite: true,
      });
      const mesh = new THREE.Mesh(geom, mat);
      // 水域编辑入口隐藏：只读预览，不进可拾取列表、不接射线。
      mesh.userData = { ref: null, water: true };
      mesh.raycast = () => {};
      waterGroup.add(mesh);
      return mesh;
    };
    const addEdgeLoop = (points, z, opts = {}) => {
      if (!Array.isArray(points) || points.length < 2) return;
      const loop = points.map((pt) => {
        const q = designToThree([Number(pt[0]), Number(pt[1]), z]);
        return new THREE.Vector3(q[0], q[1], q[2]);
      });
      const geom = new THREE.BufferGeometry().setFromPoints(loop);
      const dashed = Boolean(opts.dashed);
      const mat = dashed
        ? new THREE.LineDashedMaterial({ color: new THREE.Color(WATERFALL_COLOR), dashSize: 2.4, gapSize: 1.4, depthTest: false })
        : new THREE.LineBasicMaterial({ color: new THREE.Color(WATER_COLOR), transparent: false });
      const edge = new THREE.LineLoop(geom, mat);
      if (dashed) edge.computeLineDistances();
      edge.raycast = () => {};
      edge.renderOrder = 999;
      waterGroup.add(edge);
    };
    const addFlatPolygon = (polygon, z, ref, opts = {}) => {
      const points = (Array.isArray(polygon) ? polygon : [])
        .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
        .map((pt) => [Number(pt[0]), Number(pt[1])]);
      if (points.length < 3) return;
      let cx = 0;
      let cy = 0;
      for (const pt of points) { cx += pt[0]; cy += pt[1]; }
      cx /= points.length;
      cy /= points.length;
      const shape = new THREE.Shape();
      shape.moveTo(points[0][0] - cx, points[0][1] - cy);
      for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0] - cx, points[i][1] - cy);
      shape.closePath();
      const geom = new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false, steps: 1 });
      const mat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(WATER_COLOR), transparent: false, opacity: 1, side: THREE.DoubleSide, depthWrite: true,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.rotation.x = -Math.PI / 2;
      const pos = designToThree([cx, cy, z]);
      mesh.position.set(pos[0], pos[1], pos[2]);
      // 水域编辑入口隐藏：只读预览，不进可拾取列表、不接射线。
      mesh.userData = { ref: null, water: true };
      mesh.raycast = () => {};
      waterGroup.add(mesh);
      addEdgeLoop(points, z, { dashed: Boolean(opts.dashed) });
    };
    const addRibbon = (a, b, width, z, ref, opts = {}) => {
      const ax = Number(a[0]);
      const ay = Number(a[1]);
      const bx = Number(b[0]);
      const by = Number(b[1]);
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-6)) return;
      const half = Math.max(0.05, (Number(width) > 0 ? Number(width) : DEFAULT_WATER_WIDTH) / 2);
      const nx = (-dy / len) * half;
      const ny = (dx / len) * half;
      const p1 = [ax + nx, ay + ny];
      const p2 = [bx + nx, by + ny];
      const p3 = [bx - nx, by - ny];
      const p4 = [ax - nx, ay - ny];
      addMesh([[p1[0], p1[1], z], [p2[0], p2[1], z], [p3[0], p3[1], z],
        [p1[0], p1[1], z], [p3[0], p3[1], z], [p4[0], p4[1], z]], WATER_COLOR, ref);
      if (opts.dashed) addEdgeLoop([p1, p2, p3, p4], z, { dashed: true });
    };
    const addFall = (a, b, point, width, za, zb, opts = {}) => {
      const ax = Number(a[0]);
      const ay = Number(a[1]);
      const bx = Number(b[0]);
      const by = Number(b[1]);
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-6)) return;
      const half = Math.max(0.05, (Number(width) > 0 ? Number(width) : DEFAULT_WATER_WIDTH) / 2);
      const nx = (-dy / len) * half;
      const ny = (dx / len) * half;
      const at = waterFallPointOf({ point }, a, b);   // TASK-063：竖面挂在落点（法向宽度 = 河宽）；缺 point 回退中点
      const p1 = [at[0] + nx, at[1] + ny];
      const p2 = [at[0] - nx, at[1] - ny];
      const top = Math.max(Number(za), Number(zb));
      const bottom = Math.min(Number(za), Number(zb));
      addMesh([[p1[0], p1[1], top], [p2[0], p2[1], top], [p2[0], p2[1], bottom],
        [p1[0], p1[1], top], [p2[0], p2[1], bottom], [p1[0], p1[1], bottom]], WATERFALL_COLOR, null);
      if (opts.dashed) {
        const loopPts = [[p1[0], p1[1], top], [p2[0], p2[1], top], [p2[0], p2[1], bottom], [p1[0], p1[1], bottom]];
        const q = loopPts.map((pt) => designToThree(pt));
        const edge = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(q.map((v) => new THREE.Vector3(v[0], v[1], v[2]))),
          new THREE.LineDashedMaterial({ color: new THREE.Color(WATERFALL_COLOR), dashSize: 2.4, gapSize: 1.4, depthTest: false }),
        );
        edge.computeLineDistances();
        edge.raycast = () => {};
        edge.renderOrder = 999;
        waterGroup.add(edge);
      }
    };
    if (preview) {
      const geometry = preview.waterGeometry && typeof preview.waterGeometry === 'object' ? preview.waterGeometry : {};
      const falls = Array.isArray(preview.waterfalls) ? preview.waterfalls : [];
      for (const body of bodies) {
        const entry = geometry[body.id];
        if (!entry) continue;
        const kind = String(entry.kind || body.kind || '');
        if (kind === 'river' || kind === 'canal') {
          const paths = Array.isArray(entry.paths) ? entry.paths : [];
          const width = Number(body.width) > 0 ? Number(body.width) : DEFAULT_WATER_WIDTH;
          const used = new Set();
          for (const path of paths) {
            if (!Array.isArray(path) || path.length < 2) continue;
            for (let i = 0; i < path.length - 1; i += 1) {
              const diff = Math.abs(Number(path[i][2]) - Number(path[i + 1][2]));
              let hit = null;
              if (diff > WATERFALL_DROP_THRESHOLD + 1e-9) {
                hit = falls.find((f, idx) => !used.has(idx) && f.waterBodyId === body.id
                  && Number(f.atPoint) === i && Math.abs(Number(f.drop) - diff) < 1e-3) || null;
                if (hit) used.add(falls.indexOf(hit));
              }
              if (!hit) {
                addRibbon(path[i], path[i + 1], width, Number(path[i][2]), null, { dashed: true });
                continue;
              }
              const at = waterFallPointOf(hit, path[i], path[i + 1]);   // TASK-063：落差段拆上游半段 + 落点竖面 + 下游半段
              addRibbon(path[i], at, width, Number(path[i][2]), null, { dashed: true });
              addRibbon(at, path[i + 1], width, Number(path[i + 1][2]), null, { dashed: true });
              addFall(path[i], path[i + 1], at, hit.width, path[i][2], path[i + 1][2], { dashed: true });
            }
          }
        } else {
          for (const poly of (Array.isArray(entry.polygons) ? entry.polygons : [])) {
            addFlatPolygon(poly, Number.isFinite(Number(body.level)) ? Number(body.level) : 0, null, { dashed: true });
          }
        }
      }
      return;
    }
    for (const body of bodies) {
      const isLine = body.kind === 'river' || body.kind === 'canal';
      const ref = { type: 'water', id: body.id };
      if (isLine) {
        const path = Array.isArray(body.path) ? body.path : [];
        const width = Number(body.width);
        if (path.length < 2 || !Number.isFinite(width) || !(width > 0)) continue;
        const falls = waterFallRecordsFromPaths(body.id, [path], width);
        const fallAt = new Map(falls.map((fall) => [fall.atPoint, fall]));
        for (let i = 0; i < path.length - 1; i += 1) {
          const fall = fallAt.get(i);
          if (!fall) {
            addRibbon(path[i], path[i + 1], width, Number(path[i][2]), ref, {});
            continue;
          }
          const at = waterFallPointOf(fall, path[i], path[i + 1]);   // TASK-063：落差段拆上游半段 + 落点竖面 + 下游半段
          addRibbon(path[i], at, width, Number(path[i][2]), ref, {});
          addRibbon(at, path[i + 1], width, Number(path[i + 1][2]), ref, {});
          addFall(path[i], path[i + 1], at, fall.width, path[i][2], path[i + 1][2], {});
        }
      } else {
        const polygon = Array.isArray(body.polygon) ? body.polygon : [];
        const level = Number(body.level);
        if (polygon.length >= 3 && Number.isFinite(level)) addFlatPolygon(polygon, level, ref, {});
      }
    }
  }

  /** 批 5（TASK-053 §6.1–6.5）：视野锥 / 听觉圈 / 遮挡件 / 演出 / 镜头 / 音频 / 雾。
   *  换算全部来自 shared/batch5-geo.js（与 2D 同一函数，端点数值由测试锁住）。
   *  实体面与半透明体一律 raycast 置空（射线穿过去），只有盒体线框进 meshes 可拾取。 */
  function buildBatch5() {
    disposeGroup(batch5Group);   // 只清自己这层：换配色 / 重建时不会叠加
    if (!model || !Array.isArray(model.markers)) return;
    const band = Math.max(0.35, Math.min(modelDiagonal() * 0.008, 1.8));
    const toV = (x, y, z) => {
      const q = designToThree([Number(x), Number(y), Number(z)]);
      return new THREE.Vector3(q[0], q[1], q[2]);
    };
    const lineOf = (points, color, opts = {}) => {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({
          color: new THREE.Color(color),
          transparent: true,
          opacity: opts.opacity == null ? 0.95 : opts.opacity,
        }),
      );
      line.userData = { ref: opts.ref || null };
      line.raycast = () => {};
      batch5Group.add(line);
      return line;
    };
    const ringBand = (cx, cy, z, radius, color, opts = {}) => {
      const segs = Math.max(48, Math.min(360, Math.ceil((Math.PI * 2 * radius) / 0.35)));
      const pts = [];
      for (let i = 0; i < segs; i += 1) {
        const a = (Math.PI * 2 * i) / segs;
        pts.push(toV(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, z));
      }
      addBand(pts, opts.width || band, color, {
        closed: true,
        dash: opts.dash || 0,
        gap: opts.gap || 0,
        opacity: opts.opacity == null ? 0.85 : opts.opacity,
        renderOrder: opts.renderOrder || 995,
      });
    };
    for (const marker of model.markers) {
      if (!Array.isArray(marker.pos) || marker.pos.length !== 3) continue;
      const color = tune(markerStyle(marker.kind).color || ink('text'));
      const ref = { type: 'marker', id: marker.id };
      const [px, py, pz] = marker.pos.map(Number);
      if (![px, py, pz].every((v) => Number.isFinite(v))) continue;

      if (marker.kind === 'cutscene') {
        const info = cutsceneInfo(marker);
        if (!info) continue;
        const size = 1.6;
        const aabb = [px - size / 2, px + size / 2, py - size / 2, py + size / 2, pz, pz + 1.2];
        const built = boxMesh(aabb, color, { opacity: 0.28, solid: false, ref });
        built.mesh.raycast = () => {};
        built.mesh.userData.kind = 'batch5';
        batch5Group.add(built.mesh);
        if (built.edges) {
          built.edges.userData.kind = 'batch5';
          batch5Group.add(built.edges);
          meshes.push(built.edges);
        }
        continue;
      }

      if (marker.kind === 'camera') {
        const cam = cameraRay(marker);
        if (!cam) continue;
        // 朝向：固定 3 米的示意方向线（臂长 / 俯仰 / 净空参数已删）
        addBand([toV(cam.cx, cam.cy, pz + 0.05), toV(cam.tip[0], cam.tip[1], pz + 0.05)],
          Math.max(0.35, band), color, { opacity: 0.95, renderOrder: 995 });
        continue;
      }

      if (marker.kind === 'audio') {
        const ring = audioRing(marker);
        if (!ring) continue;
        const ringColor = tune(ring.color || AUDIO_TYPE_COLOR[ring.atype] || color);
        if (!ring.global) ringBand(ring.cx, ring.cy, pz + 0.03, ring.r, ringColor, { width: band, opacity: 0.85 });
        continue;
      }
    }
  }

  /** 遭遇（TASK-044 §6.6）：触发盒线框（只描边可点选）+ 警戒 / 脱战地面圈 + 巡逻折线。
   *  体积本身不进拾取列表：盒内的构件 / 标记照常可点（第 2 轮退回点）。
   *  圈与巡逻线自 TASK-046 起改画带状网格（世界米宽），与旧版一样不可拾取、不抢点击。 */
  function buildEncounters() {
    disposeGroup(encounterGroup);   // 只清自己这层：圈与巡逻线重画，不碰参考面与构件
    if (!model) return;
    const color = tune(catColor('marker') || catColor('other'));
    // 带宽按整关尺度给（全图取景下 ≈ 8–12 像素粗），再按半径封顶，免得小圈被粗带糊死。
    const band = Math.max(0.5, Math.min(modelDiagonal() * 0.012, 2.6));
    for (const encounter of (model.encounters || [])) {
      const box = encounter.triggerBox || {};
      const c = Array.isArray(box.center) ? box.center.map(Number) : null;
      const s = Array.isArray(box.size) ? box.size.map(Number) : null;
      if (!c || !s || s.length !== 3 || !s.every((v) => v > 0)) continue;
      const aabb = [c[0] - s[0] / 2, c[0] + s[0] / 2, c[1] - s[1] / 2, c[1] + s[1] / 2, c[2] - s[2] / 2, c[2] + s[2] / 2];
      const built = boxMesh(aabb, color, { opacity: 0.05, solid: false, ref: { type: 'encounter', id: encounter.id } });
      // 体积只画不拾取：射线穿过盒体，盒里的构件 / 标记仍然先被选中
      built.mesh.raycast = () => {};
      shapesGroup.add(built.mesh);
      if (built.edges) {
        shapesGroup.add(built.edges);
        // 线框可拾取：抓一场遭遇靠点它的边框（Line 命中容差见 raycaster.params.Line.threshold）
        meshes.push(built.edges);
      }
      // 警戒 / 脱战：地面圈（带状网格，不可拾取，不抢点击）。
      // 2D 是「警戒实线 / 脱战虚线」，3D 照样分开：警戒更粗更亮做实线，脱战更细更淡做虚线。
      const groundZ = c[2] - s[2] / 2 + 0.02;
      const ring = (radius, kind) => {
        if (!(radius > 0)) return;
        const alert = kind === 'alert';
        const width = Math.max(0.4, Math.min(band * (alert ? 1 : 0.7), radius * 0.2));
        const segs = Math.max(72, Math.min(512, Math.ceil((Math.PI * 2 * radius) / 0.25)));
        const pts = [];
        for (let i = 0; i < segs; i += 1) {
          const a = (Math.PI * 2 * i) / segs;
          const q = designToThree([c[0] + Math.cos(a) * radius, c[1] + Math.sin(a) * radius, groundZ]);
          pts.push(new THREE.Vector3(q[0], q[1], q[2]));
        }
        addBand(pts, width, color, {
          closed: true,
          dash: alert ? 0 : width * 2.4,
          gap: alert ? 0 : width * 1.6,
          opacity: alert ? 0.9 : 0.62,
          renderOrder: alert ? 999 : 998,
        });
      };
      ring(encounter.leashRadius, 'leash');
      ring(encounter.alertRadius, 'alert');
    }
    // 巡逻折线：落点自带的 path（带状虚线，同样不可拾取、不进 meshes）
    for (const marker of (model.markers || [])) {
      const patrolPath = marker.kind === 'encounter' ? patrolPointsWithOrigin(marker.path, marker.pos) : [];
      if (marker.kind !== 'encounter' || patrolPath.length < 2) continue;
      const pts = samplePath(patrolPath.map((p) => {
        const q = designToThree([Number(p[0]), Number(p[1]), Number(marker.pos[2]) + 0.05]);
        return new THREE.Vector3(q[0], q[1], q[2]);
      }), 0.25);
      const width = Math.max(0.4, band * 0.8);
      addBand(pts, width, color, {
        dash: width * 3,
        gap: width * 1.6,
        opacity: 0.85,
        renderOrder: 997,
      });
    }
  }


  /** 标记点：小球 + 透明命中球；颜色取 MARKER_STYLE，未注册 kind 用兜底色，别层压暗。 */
  function buildMarkers() {
    if (!model || !Array.isArray(model.markers)) return;
    for (const marker of model.markers) {
      const pos = marker.pos;
      if (!Array.isArray(pos) || pos.length !== 3) continue;
      if (marker.kind === 'concept') continue;   // 概念图由 buildConceptCards 画成立牌，不出普通小球 / 朝向箭头
      const c = designToThree(pos);
      const dim = levelFilter >= 0 && marker.levelIndex !== levelFilter;
      const ref = { type: 'marker', id: marker.id };
      const isMonster = isMonsterMarker(marker);
      const isSummon = isTriggerSummon(marker);
      if (isMonster || isSummon) {
        const group = isMonster ? createMonsterModel(marker.tier) : createTriggerSummonModel();
        if (group) {
          group.position.set(c[0], c[1], c[2]);
          if (isMonster) group.rotation.y = (markerFacingOf(marker) || 0) * Math.PI / 180;
          if (isMonster) group.scale.multiplyScalar(bodyScaleOf(marker));
          group.traverse((child) => {
            if (!child.isMesh) return;
            child.userData.ref = ref;
            child.userData.kind = 'marker';
            child.userData.baseOpacity = 1;
            child.userData.dim = dim;
            child.userData.monsterTier = marker.tier;
            child.userData.unlinked = Boolean(marker.unlinked);
            meshes.push(child);
          });
          // 未关联：保留原色 + 红色轮廓 + 红色胶囊标签「未关联」（静态不闪烁）。
          if (isMonster && marker.unlinked) {
            addUnlinkedOutline(group);
            const h = bodySizeOf(marker).heightM;
            const sprite = monsterUnlinkedSprite(Math.max(0.9, Math.min(3.6, h * 0.26)));
            if (sprite) {
              const at = designToThree([pos[0], pos[1] + 0.8 + h + 0.55, pos[2]]);
              sprite.position.set(at[0], at[1], at[2]);
              shapesGroup.add(sprite);
            }
          }
          shapesGroup.add(group);
        }
        if (isMonster) {
          const h = bodySizeOf(marker).heightM;
          const wide = monsterFootprintOf(marker)[0];
          const labelParts = [activePassiveLabel(marker.activePassiveEffective)];
          if (marker.summoned) labelParts.push('召');
          const label = labelParts.filter(Boolean).join(' · ');
          if (label) {
            const sprite = monsterStatusSprite(label, marker.summoned, Math.max(0.8, Math.min(4.2, h * 0.24)));
            if (sprite) {
              const at = designToThree([
                pos[0] + wide * 0.55, pos[1] + 0.8 + h * 0.12, pos[2] + h * 0.64,
              ]);
              sprite.position.set(at[0], at[1], at[2]);
              shapesGroup.add(sprite);
            }
          }
          const facing = markerFacingOf(marker);
          if (facing != null) addFacingArrow(marker, catColor('marker') || ink('accent') || ink('fg') || '', dim ? 0.35 : 0.9, Math.max(1.25, wide * 0.6 + 1.05));
        }
        continue;
      }
      const style = markerStyle(marker.kind);
      const opacity = dim ? 0.25 : 0.95;
      const geom = new THREE.SphereGeometry(0.32, 12, 10);
      const material = new THREE.MeshLambertMaterial({
        color: new THREE.Color(style.color), transparent: true, opacity, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geom, material);
      mesh.position.set(c[0], c[1] + 0.32, c[2]);
      mesh.userData = { ref, group: '', kind: 'marker', baseOpacity: opacity, dim, color: style.color };
      shapesGroup.add(mesh);
      meshes.push(mesh);
      // 透明命中球：标记本体小，3D 里靠它点得中（不参与渲染）。
      const pickGeom = new THREE.SphereGeometry(0.8, 8, 6);
      const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      const pick = new THREE.Mesh(pickGeom, pickMat);
      pick.position.copy(mesh.position);
      pick.userData = { ref };
      shapesGroup.add(pick);
      meshes.push(pick);
      // 朝向箭头：出生点 / 存档点 / 敌人投放点 / NPC 都画（缺省 0° = +X）。
      const facing = markerFacingOf(marker);
      if (facing != null) {
        const ph = (model.placeholders || []).find((item) => item.id === marker.id);
        const span = ph && Array.isArray(ph.size)
          ? Math.max(Number(ph.size[0]) || 0, Number(ph.size[1]) || 0) : 0;
        addFacingArrow(marker, style.color, dim ? 0.35 : 0.95, Math.max(1.25, span / 2 + 1.05));
      }
    }
  }

  /** 引导点的统一颜色：随主题（深色亮 / 浅色深）；描边用画布底色。 */
  function guideInk() { return ink('guide') || ink('fg') || ink('accent'); }
  /** 引导目标（role: 'goal'）的高亮色：第二个强调色，随主题；主题没推来时退回引导点色。 */
  function goalInk() { return ink('goal') || ink('guide') || ink('fg') || ink('accent'); }
  function guideVisible(guide) { return guideCategoryMatches(guide, guideFilter); }

  /** 引导文字牌纹理：canvas 画字 → THREE.CanvasTexture（照 conceptTextTexture 的做法）；按文字 + 颜色缓存。 */
  function guideTextTexture(text, color) {
    const key = `${color || ''}|${text}`;
    const hit = guideTextTextures.get(key);
    if (hit) return hit;
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 256, 64);
    ctx.fillStyle = color || ink('fg') || '';
    ctx.font = '600 30px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(text || ''), 128, 32);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    guideTextTextures.set(key, texture);
    return texture;
  }

  /** 引导文字牌（Sprite = 始终面向镜头；SpriteMaterial = 不受场景灯光影响）。 */
  function guideTextSprite(text, color, scale = 1) {
    const label = String(text || '').trim();
    if (!label) return null;
    const material = new THREE.SpriteMaterial({
      map: guideTextTexture(label, color), transparent: true, depthTest: false, depthWrite: false,
      toneMapped: false, fog: false,
    });
    const sprite = new THREE.Sprite(material);
    const width = Math.max(1.0, Math.min(4.2, 0.28 * [...label].length + 0.5)) * scale;
    sprite.scale.set(width, width * 0.25, 1);
    sprite.renderOrder = 999;
    sprite.raycast = () => {};
    return sprite;
  }

  /**
   * 六档怪物旁的短标签（2026-12-28 美术确认）：深色圆角胶囊 + 细金边（带“召”时）；
   * 左边一截短横线，文字“主动 / 被动 · 召”中“召”用金色。与引导文字牌分开，别改引导样式。
   */
  function monsterStatusTexture(text, summoned) {
    const key = `${summoned ? '1' : '0'}|${text}`;
    const hit = monsterLabelTextures.get(key);
    if (hit) return hit;
    const bg = ink('bg') || ink('chip') || '';
    const fg = ink('fg') || ink('accent') || '';
    const gold = ink('summon') || ink('accent') || ink('fg') || '';
    const neutral = ink('fg2') || ink('fg') || '';
    const border = summoned ? gold : neutral;
    const dpr = 2;
    const fontSize = 34;
    const font = `700 ${fontSize}px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = font;
    const parts = String(text).split(' · ');
    const sep = ' · ';
    const sepWidth = probe.measureText(sep).width;
    const partWidths = parts.map((part) => probe.measureText(part).width);
    const contentW = partWidths.reduce((sum, w) => sum + w, 0) + sepWidth * Math.max(0, parts.length - 1);
    const padX = 20;
    const leadW = 24;
    const leadGap = 12;
    const logicalH = 72;
    const logicalW = Math.ceil(padX * 2 + leadW + leadGap + contentW);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, logicalW, logicalH);
    const x = 4;
    const y = 4;
    const w = logicalW - 8;
    const h = logicalH - 8;
    const r = 14;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = border;
    ctx.stroke();
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = border;
    ctx.beginPath();
    ctx.moveTo(x + padX, logicalH / 2);
    ctx.lineTo(x + padX + leadW, logicalH / 2);
    ctx.stroke();
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let tx = x + padX + leadW + leadGap;
    const ty = logicalH / 2 + 1;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      ctx.fillStyle = part === '召' && summoned ? gold : fg;
      ctx.fillText(part, tx, ty);
      tx += partWidths[i];
      if (i < parts.length - 1) {
        ctx.fillStyle = summoned ? gold : neutral;
        ctx.fillText(sep, tx, ty);
        tx += sepWidth;
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    const entry = { texture, aspect: logicalW / logicalH };
    monsterLabelTextures.set(key, entry);
    return entry;
  }

  /** 六档怪物旁的状态胶囊（Sprite：始终面向镜头、不受场景灯光影响）。 */
  function monsterStatusSprite(text, summoned, scale = 1) {
    const label = String(text || '').trim();
    if (!label) return null;
    const info = monsterStatusTexture(label, summoned);
    const material = new THREE.SpriteMaterial({
      map: info.texture, transparent: true, depthTest: false, depthWrite: false,
      toneMapped: false, fog: false,
    });
    const sprite = new THREE.Sprite(material);
    const width = Math.max(1.0, Math.min(4.0, 0.25 * [...label].length + 0.45)) * scale;
    sprite.scale.set(width, width / info.aspect, 1);
    sprite.renderOrder = 999;
    sprite.raycast = () => {};
    return sprite;
  }

  /** 未关联的怪物：保留原色 + 红色轮廓（每个网格加一层红色线框轮廓，静态不闪烁）。 */
  function addUnlinkedOutline(group) {
    const material = new THREE.LineBasicMaterial({ color: new THREE.Color(ink('bad') || ink('accent') || ink('fg')), transparent: true, opacity: 0.95 });
    const extras = [];
    group.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(child.geometry, 28), material);
      edges.userData.unlinkedOutline = true;
      extras.push(edges);
    });
    for (const edges of extras) group.add(edges);
    return extras;
  }

  /** 未关联的红色胶囊标签「未关联」（Sprite：始终面向镜头、不受场景灯光影响）。 */
  function monsterUnlinkedSprite(scale = 1) {
    const key = 'unlinked:未关联';
    let info = monsterLabelTextures.get(key);
    if (!info) {
      const dpr = 2;
      const fontSize = 34;
      const font = `700 ${fontSize}px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
      const red = ink('bad') || ink('accent') || ink('fg') || '';
      const onRed = ink('bg') || ink('chip') || ink('fg') || '';
      const text = '未关联';
      const probe = document.createElement('canvas').getContext('2d');
      probe.font = font;
      const padX = 24;
      const logicalH = 72;
      const logicalW = Math.ceil(padX * 2 + probe.measureText(text).width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(logicalW * dpr);
      canvas.height = Math.round(logicalH * dpr);
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      const x = 4;
      const y = 4;
      const w = logicalW - 8;
      const h = logicalH - 8;
      const r = h / 2;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      ctx.fillStyle = red;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = red;
      ctx.stroke();
      ctx.font = font;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillStyle = onRed;
      ctx.fillText(text, logicalW / 2, logicalH / 2 + 1);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      info = { texture, aspect: logicalW / logicalH };
      monsterLabelTextures.set(key, info);
    }
    const material = new THREE.SpriteMaterial({
      map: info.texture, transparent: true, depthTest: false, depthWrite: false,
      toneMapped: false, fog: false,
    });
    const sprite = new THREE.Sprite(material);
    const width = Math.max(1.0, Math.min(4.0, 0.25 * 3 + 0.6)) * scale;
    sprite.scale.set(width, width / info.aspect, 1);
    sprite.renderOrder = 999;
    sprite.raycast = () => {};
    sprite.userData.unlinkedFlag = true;
    return sprite;
  }

  /** 待检查的外圈虚线：圆周上交替画 / 空的线段（billboard 面向镜头）。 */
  function guideDashRingGeometry(radius, segments = 44, on = 3, off = 2) {
    const pts = [];
    for (let i = 0; i < segments; i += 1) {
      if (i % (on + off) >= on) continue;
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a0) * radius, Math.sin(a0) * radius, 0));
      pts.push(new THREE.Vector3(Math.cos(a1) * radius, Math.sin(a1) * radius, 0));
    }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }

  /** 无效的空心圈：只剩描边的一圈薄环（不填色），按镜头朝向。 */
  function guideHollowRing(outer, inner, color) {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(inner, outer, 28),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide, transparent: true, opacity: 0.98 }),
    );
    mesh.userData.billboard = true;
    return mesh;
  }

  /** 子节点在 three 里的落点：引用型跟被引用对象（guideTargetThree），算不出退回存的 pos；独立节点用 livePos / pos。 */
  function guideChildTargetThree(child) {
    if (!child) return null;
    const ref = child.ref && typeof child.ref === 'object' ? child.ref : null;
    if (ref) {
      const hit = guideTargetThree(ref);
      if (hit) return hit;
    }
    const p = guideChildPaintPos(child);
    return p ? designToThree(p) : null;
  }

  /** 绑定路线节点（guide.nodeId）在 three 里的落点；未绑定 / 节点不在了返回 null。 */
  function guideBindingTargetThree(guide) {
    if (!guide || typeof guide.nodeId !== 'string' || !guide.nodeId) return null;
    const node = routeNodeOf(guide.nodeId);
    if (!node || !Number.isFinite(Number(node.x)) || !Number.isFinite(Number(node.y))) return null;
    const c = routeNodeThree(node);
    const st = routeNodeKindStyle(node.kind);
    return [c[0], c[1] + st.nodeLift3d, c[2]];
  }

  /** 画一条引导的子节点：引导点 → 子节点连线 + 角色文字牌；引用型子节点给被引用对象加高亮框（只描边，
   *  不盖掉对象本身颜色）；独立节点画一个自己的小点。 */
  function paintGuideChildren(group, guide) {
    if (!model || !guide || !Array.isArray(guide.pos)) return;
    const originPos = guide.pos;
    const o = designToThree(originPos);
    const oy = o[1] + 0.95;
    const origin = new THREE.Vector3(o[0], oy, o[2]);
    const color = guideInk();
    const children = Array.isArray(guide.children) ? guide.children : [];
    const linePts = [];
    for (const child of children) {
      if (!child) continue;
      const target = guideChildTargetThree(child);
      if (!target) continue;
      linePts.push(origin.clone());
      linePts.push(new THREE.Vector3(target[0], target[1], target[2]));
      const roleText = guideChildRoleLabel(child);
      if (roleText) {
        const sprite = guideTextSprite(roleText, color, 0.8);
        if (sprite) {
          sprite.position.set((origin.x + target[0]) / 2, (origin.y + target[1]) / 2 + 0.35, (origin.z + target[2]) / 2);
          group.add(sprite);
        }
      }
      const ref = child.ref && typeof child.ref === 'object' ? child.ref : null;
      if (ref) {
        const haloBox = guideChildHaloBox(child);
        if (haloBox) {
          const c = aabbToThree(haloBox);
          const geom = new THREE.BoxGeometry(
            Math.max(0.1, c[1] - c[0] + 0.08), Math.max(0.1, c[3] - c[2] + 0.08), Math.max(0.1, c[5] - c[4] + 0.08),
          );
          const edges = new THREE.LineSegments(
            new THREE.EdgesGeometry(geom),
            new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.95, depthTest: false }),
          );
          edges.position.set((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
          edges.raycast = () => {};
          group.add(edges);
        }
      } else {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(color) }));
        dot.position.set(target[0], target[1], target[2]);
        dot.raycast = () => {};
        group.add(dot);
      }
    }
    if (linePts.length) {
      const lines = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(linePts),
        new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.92, depthTest: false }),
      );
      lines.raycast = () => {};
      group.add(lines);
    }
  }

  /** 引用型子节点对应的被引用对象包围盒（marker / shape / water）；认不出返回 null。 */
  function guideChildHaloBox(child) {
    const ref = child && child.ref && typeof child.ref === 'object' ? child.ref : null;
    if (!ref || !model) return null;
    if (ref.type === 'marker') {
      const hit = (model.markers || []).find((item) => item.id === ref.id) || null;
      return hit && Array.isArray(hit.pos)
        ? [hit.pos[0] - 0.7, hit.pos[0] + 0.7, hit.pos[1] - 0.7, hit.pos[1] + 0.7, hit.pos[2], hit.pos[2] + 1.2]
        : null;
    }
    if (ref.type === 'shape') {
      const hit = (model.shapes || []).find((item) => item.id === ref.id) || null;
      return hit ? hit.aabb : null;
    }
    if (ref.type === 'water') {
      const hit = (model.waterBodies || []).find((item) => item.id === ref.id) || null;
      return hit ? waterBodyBox(hit) : null;
    }
    return null;
  }

  /** 自然光意图预览：引导目标（role: 'goal'）高亮描边 —— 走主题高亮色（--canvas-goal），只描边、不盖对象本身颜色；
   *  引用型目标描被引用对象的包围盒，独立节点画一圈面向镜头的高亮环。只在 natural 预览下画。 */
  function paintGuideGoals(group, guide) {
    if (!model || !guide || !Array.isArray(guide.children)) return;
    const color = goalInk();
    if (!color) return;
    for (const child of guide.children) {
      if (!child || child.role !== 'goal') continue;
      const target = guideChildTargetThree(child);
      if (!target) continue;
      const haloBox = guideChildHaloBox(child);
      if (haloBox) {
        const c = aabbToThree(haloBox);
        // 比普通子节点高亮框再外扩一点（0.2 m），让「要去的目标」一眼认得出。
        const geom = new THREE.BoxGeometry(
          Math.max(0.1, c[1] - c[0] + 0.2), Math.max(0.1, c[3] - c[2] + 0.2), Math.max(0.1, c[5] - c[4] + 0.2),
        );
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geom),
          new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.98, depthTest: false }),
        );
        edges.position.set((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
        edges.raycast = () => {};
        edges.renderOrder = 998;
        group.add(edges);
      } else {
        const ring = guideHollowRing(0.62, 0.52, color);
        ring.position.set(target[0], target[1], target[2]);
        ring.raycast = () => {};
        group.add(ring);
      }
    }
  }

  /** 清掉引导层：连同拾取列表里的登记一起摘掉，换配色 / 换筛选 / 重建不叠旧点。 */
  function disposeGuideGroup() {
    for (const mesh of guideMeshes) {
      const i = meshes.indexOf(mesh);
      if (i >= 0) meshes.splice(i, 1);
    }
    guideMeshes = [];
    disposeGroup(guideGroup);
  }

  /** 引导点：统一颜色（不按目的分类着色）；状态用形状：valid 实心球 / pending 实心球 + 外圈虚线 /
   *  invalid 空心圈；有缺项（guide.problems 非空）才在顶上给红色警告标记（红点 + 短杠，不只靠颜色）。
   *  分类筛选下不画；独立节点文字常显；总开关打开时所有引导的子节点都标出来。 */
  function buildGuides() {
    disposeGuideGroup();
    if (!model || !Array.isArray(model.guides)) return;
    const color = guideInk();
    const edge = ink('bg');
    for (const guide of model.guides) {
      const pos = guide && guide.pos;
      if (!Array.isArray(pos) || pos.length < 3 || !pos.slice(0, 3).every((v) => Number.isFinite(Number(v)))) continue;
      if (!guideVisible(guide)) continue;
      const shape = guideStateShape(guide);
      const warn = guideHasProblems(guide);
      const c = designToThree(pos);
      const y = c[1] + 0.95;
      const ref = { type: 'guide', id: guide.id };
      if (shape === 'invalid') {
        // 无效 = 空心圈（只有描边、不填色），面向镜头。
        const ring = guideHollowRing(0.44, 0.32, color);
        ring.position.set(c[0], y, c[2]);
        ring.userData = { ...ring.userData, ref, kind: 'guide' };
        guideGroup.add(ring);
      } else {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.30, 16, 12),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(color) }),
        );
        mesh.position.set(c[0], y, c[2]);
        mesh.userData = { ref, group: '', kind: 'guide', baseOpacity: 0.98, dim: false, color };
        guideGroup.add(mesh);
        guideMeshes.push(mesh);
        meshes.push(mesh);
        if (edge) {
          // 描边：比点大一圈、只露轮廓的深 / 浅底色壳（随主题：深色主题深描边、浅色主题浅描边）。
          const shell = new THREE.Mesh(
            new THREE.SphereGeometry(0.37, 16, 12),
            new THREE.MeshBasicMaterial({ color: new THREE.Color(edge), side: THREE.BackSide }),
          );
          shell.position.copy(mesh.position);
          shell.raycast = () => {};
          guideGroup.add(shell);
        }
        if (shape === 'pending') {
          const ring = new THREE.LineSegments(
            guideDashRingGeometry(0.64, 44, 3, 2),
            new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.95, depthTest: false }),
          );
          ring.position.set(c[0], y, c[2]);
          ring.userData = { billboard: true, ref, kind: 'guide' };
          ring.raycast = () => {};
          guideGroup.add(ring);
        }
      }
      // 透明命中球（可点选 / 拖动改 pos）。
      const pick = new THREE.Mesh(
        new THREE.SphereGeometry(1.0, 8, 6),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      );
      pick.position.set(c[0], y, c[2]);
      pick.userData = { ref };
      guideGroup.add(pick);
      guideMeshes.push(pick);
      meshes.push(pick);
      if (warn) {
        const warnMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(ink('bad') || color) });
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), warnMat);
        ball.position.set(c[0], y + 0.98, c[2]);
        ball.userData = { ref };
        guideGroup.add(ball);
        guideMeshes.push(ball);
        meshes.push(ball);
        const barColor = ink('bg') || color;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.26, 0.09), new THREE.MeshBasicMaterial({ color: new THREE.Color(barColor) }));
        bar.position.set(c[0], y + 1.03, c[2] - 0.29);
        bar.raycast = () => {};
        guideGroup.add(bar);
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 5), new THREE.MeshBasicMaterial({ color: new THREE.Color(barColor) }));
        dot.position.set(c[0], y + 0.82, c[2] - 0.29);
        dot.raycast = () => {};
        guideGroup.add(dot);
      }
      // 独立节点的文字常显（文字就是它的全部内容；2D / 3D 一致）。
      const children = Array.isArray(guide.children) ? guide.children : [];
      for (const child of children) {
        if (!child || child.ref) continue;
        const text = String(child.text || '').trim();
        if (!text) continue;
        const target = guideChildPaintPos(child);
        if (!target) continue;
        const tc = designToThree(target);
        const sprite = guideTextSprite(text, ink('fg'), 0.9);
        if (!sprite) continue;
        sprite.position.set(tc[0], tc[1] + 0.45, tc[2]);
        guideGroup.add(sprite);
      }
      if (guideChildrenOn) paintGuideChildren(guideGroup, guide);
      // 自然光意图预览：引导目标（role: 'goal'）高亮描边常显；uniform 下什么都不加（外观不变）。
      if (naturalLightOn()) paintGuideGoals(guideGroup, guide);
    }
  }

  /** 面向镜头的引导圆环（外圈虚线 / 空心圈）：每帧在 updateCamera 里重算朝向。 */
  function faceGuideRings() {
    for (const child of guideGroup.children) {
      if (!child || !child.userData || !child.userData.billboard) continue;
      child.lookAt(camera.position);
    }
  }

  /** 清掉路线层：连同拾取列表里的登记一起摘掉，换配色 / 重建不叠旧线。 */
  function disposeRouteGroup() {
    for (const mesh of routeMeshes) {
      const i = meshes.indexOf(mesh);
      if (i >= 0) meshes.splice(i, 1);
    }
    routeMeshes = [];
    routeHitMeshes = [];
    disposeGroup(routeGroup);
  }

  /** 路线节点查询（model.routeNodes 已按类型过滤过：直接画、不再自己过滤）。 */
  function routeNodeOf(id) {
    if (!model || id == null || id === '') return null;
    const key = String(id);
    return (Array.isArray(model.routeNodes) ? model.routeNodes : [])
      .find((row) => row && String(row.id) === key) || null;
  }

  /** 路线线段查询（model.routeEdges）。 */
  function routeEdgeOf(id) {
    if (!model || id == null || id === '') return null;
    const key = String(id);
    return (Array.isArray(model.routeEdges) ? model.routeEdges : [])
      .find((row) => row && String(row.id) === key) || null;
  }

  /** 路线节点在 three 里的落点（设计 x / y / 贴地 z）。 */
  function routeNodeThree(node) {
    const x = Number(node && node.x);
    const y = Number(node && node.y);
    const z = Number(node && node.z);
    const c = designToThree([Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0, Number.isFinite(z) ? z : 0]);
    return [c[0], c[1], c[2]];
  }

  /** 路线线段的三维折线（贴地采样，再抬 ROUTE_RIBBON_LIFT；three 坐标）。 */
  function routeEdgeThreePath(edge) {
    const a = routeNodeOf(edge && edge.a);
    const b = routeNodeOf(edge && edge.b);
    if (!a || !b) return [];
    const design = routeEdgeSurfacePath(a, b, (model && model.shapes) || [], 1.0);
    const out = [];
    for (const p of design) {
      const c = designToThree([p[0], p[1], p[2] + ROUTE_RIBBON_LIFT]);
      out.push([c[0], c[1], c[2]]);
    }
    return routeCleanPolyline(out);
  }

  /** 路线节点 / 光晕用的径向白光贴图（材质颜色染成路线色；只建一次）。 */
  let routeGlowTextureCache = null;
  function routeGlowTexture() {
    if (routeGlowTextureCache) return routeGlowTextureCache;
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.26, 'rgba(255,255,255,0.5)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.16)');
    g.addColorStop(0.82, 'rgba(255,255,255,0.04)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    routeGlowTextureCache = new THREE.CanvasTexture(canvas);
    routeGlowTextureCache.colorSpace = THREE.SRGBColorSpace;
    return routeGlowTextureCache;
  }

  /** 线段加粗描边（选中线段 / 多选高亮用；只描边不改类型颜色）。 */
  function routeEdgeStroke(group, edge, radius, opacity) {
    if (!model || !edge) return;
    const pts = routeEdgeThreePath(edge);
    if (pts.length < 2) return;
    const color = selectInk() || ink('fg');
    const tube = new THREE.Mesh(
      routePathTubeGeometry(pts, radius),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity, depthTest: false }),
    );
    tube.raycast = () => {};
    group.add(tube);
  }

  /** 路线节点高亮外圈（选中 / 多选；只加外圈，不改类型颜色）。 */
  function routeNodeHighlightRing(st, p) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(st.nodeRadius3d + 0.45, Math.max(0.04, st.nodeRadius3d * 0.18), 8, 32),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(selectInk()), transparent: true, opacity: 0.95, depthTest: false }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(p[0], p[1] + st.nodeLift3d, p[2]);
    ring.raycast = () => {};
    return ring;
  }

  /** 网状路线（体验层）：贴地发光飘带 + 扁平发光圆片。
   *  线段按可走面（地面 / 平台 / 桥 / 楼梯 / 坡道）采高度：平面投影仍是两节点之间的直线，
   *  高度沿楼梯起伏，不穿进地面；宽光晕 + 带亮边的半透明带面 + 虚线 / 中点箭头 / 圆点 + 起终点光环。
   *  节点 / 线段各带不可见命中体（节点球半径 ≥ 0.75 m，线段管 0.35 m），可点选成 route-node / route-edge。 */
  function buildRoutes() {
    stopRouteAnim();
    disposeRouteGroup();
    edgeVisuals = new Map();
    if (!model) return;
    const nodes = Array.isArray(model.routeNodes) ? model.routeNodes : [];
    const edges = Array.isArray(model.routeEdges) ? model.routeEdges : [];
    if (!nodes.length) return;
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const geoCache = new Map();
    const geoOf = (key, make) => {
      if (!geoCache.has(key)) geoCache.set(key, make());
      return geoCache.get(key);
    };
    const glowTex = routeGlowTexture();
    const mixWhite = (base, amount) => base.clone().lerp(new THREE.Color(1, 1, 1), amount);
    const addGlowPlane = (cx, cy, cz, size, color, opacity) => {
      if (!glowTex) return;
      const geo = geoOf('route-glow|' + size, () => new THREE.PlaneGeometry(size, size));
      const mat = new THREE.MeshBasicMaterial({
        map: glowTex, color: new THREE.Color(color), transparent: true, opacity,
        depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(cx, cy, cz);
      mesh.userData = { routeGlow: true };
      mesh.raycast = () => {};
      mesh.renderOrder = 1;
      routeGroup.add(mesh);
    };
    // 节点：扁平发光圆片 + 亮边（主线 / 支线 / 特殊）+ 软光晕 + 不可见命中球 + 起点绿环 / 终点红环。
    for (const node of nodes) {
      if (!node || node.id == null || node.id === '') continue;
      const x = Number(node.x);
      const y = Number(node.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const st = routeNodeKindStyle(node.kind);
      const color = ink(st.paletteKey) || ink('fg');
      if (!color) continue;
      const base = new THREE.Color(color);
      const ref = { type: 'route-node', id: String(node.id) };
      const c = routeNodeThree(node);
      const r = Number(st.nodeRadius3d) || 0.2;
      const yPos = c[1] + (Number.isFinite(Number(st.nodeLift3d)) ? Number(st.nodeLift3d) : 0);
      const discGeo = geoOf('disc|' + r, () => {
        const g = new THREE.CircleGeometry(r, 40);
        g.rotateX(-Math.PI / 2);
        return g;
      });
      const dot = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({
        color: base, transparent: true, opacity: st.opacity3d, depthWrite: false,
        side: THREE.DoubleSide, toneMapped: false,
      }));
      dot.position.set(c[0], yPos, c[2]);
      dot.userData = { ref, kind: 'route-node', color };
      dot.raycast = () => {};
      dot.renderOrder = 3;
      routeGroup.add(dot);
      if (st.rim3d) {
        const rimGeo = geoOf('disc-rim|' + r, () => {
          const g = new THREE.RingGeometry(r * 0.8, r, 40);
          g.rotateX(-Math.PI / 2);
          return g;
        });
        const rim = new THREE.Mesh(rimGeo, new THREE.MeshBasicMaterial({
          color: mixWhite(base, 0.72), transparent: true, opacity: 0.92, depthWrite: false,
          side: THREE.DoubleSide, toneMapped: false,
        }));
        rim.position.set(c[0], yPos + 0.006, c[2]);
        rim.userData = { ref, kind: 'route-node', color };
        rim.raycast = () => {};
        rim.renderOrder = 4;
        routeGroup.add(rim);
      }
      addGlowPlane(c[0], yPos + 0.008, c[2], r * (st.tier === 'capillary' ? 3.2 : 4.6), color, st.tier === 'capillary' ? 0.35 : 0.42);
      const pick = new THREE.Mesh(
        geoOf('pick|' + r, () => new THREE.SphereGeometry(Math.max(0.75, r + 0.45), 10, 8)),
        hitMat,
      );
      pick.position.set(c[0], yPos, c[2]);
      pick.userData = { ref, routeHit: true };
      routeGroup.add(pick);
      meshes.push(pick);
      routeMeshes.push(pick);
      routeHitMeshes.push(pick);
      const addRing = (tag, radius, ringColor) => {
        if (!ringColor) return;
        const tubeR = Math.max(0.055, r * (st.tier === 'capillary' ? 0.22 : 0.2));
        const ring = new THREE.Mesh(
          geoOf('ring|' + tag + '|' + radius + '|' + tubeR, () => {
            const g = new THREE.TorusGeometry(radius, tubeR, 12, 40);
            g.rotateX(Math.PI / 2);
            return g;
          }),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(ringColor), transparent: true, opacity: 0.95, depthWrite: false,
            side: THREE.DoubleSide, toneMapped: false,
          }),
        );
        ring.position.set(c[0], yPos + 0.02, c[2]);
        ring.userData = { ref, kind: 'route-node', color: ringColor };
        ring.raycast = () => {};
        ring.renderOrder = 4;
        routeGroup.add(ring);
        addGlowPlane(c[0], yPos + 0.012, c[2], radius * 4.2 + 0.3, ringColor, 0.3);
      };
      if (node.start === true) addRing('start', r + 0.22, ink('ok') || ink('fg'));
      if (node.end === true) addRing('end', r + 0.38, ink('bad') || ink('fg'));
    }
    // 线段 = 平面直线投影 + 沿可走面的高度折线；横向铺宽光晕 + 带亮边 / 高光中心的半透明带面。
    const profileCache = new Map();
    const profilesFor = (kind) => {
      if (profileCache.has(kind)) return profileCache.get(kind);
      const st = routeNodeKindStyle(kind);
      const color = ink(st.paletteKey) || ink('fg');
      if (!color) return null;
      const base = new THREE.Color(color);
      const rim = mixWhite(base, 0.7);
      const op = Number.isFinite(Number(st.opacity3d)) ? Number(st.opacity3d) : 1;
      const bodyStops = st.rim3d
        ? [[0, rim, 0.95], [0.065, rim, 0.95], [0.18, base, 0.55], [0.5, base, 0.46],
          [0.82, base, 0.55], [0.935, rim, 0.95], [1, rim, 0.95]]
        : [[0, base, 0.16], [0.27, base, 0.86], [0.5, base, 1], [0.73, base, 0.86], [1, base, 0.16]];
      const glowMax = st.tier === 'capillary' ? 0.5 : (st.tier === 'special' ? 0.32 : 0.28);
      const glowStops = [[0, 0], [0.14, 0.18], [0.3, 0.55], [0.5, 1], [0.7, 0.55], [0.86, 0.18], [1, 0]];
      const out = {
        base,
        body: bodyStops.map(([t, cc, a]) => ({ t, color: cc, alpha: a * op })),
        glow: glowStops.map(([t, k]) => ({ t, color: base.clone(), alpha: k * glowMax * op })),
      };
      profileCache.set(kind, out);
      return out;
    };
    for (const edge of edges) {
      if (!edge || edge.id == null || edge.id === '') continue;
      const a = routeNodeOf(edge.a);
      const b = routeNodeOf(edge.b);
      if (!a || !b) continue;
      if (!Number.isFinite(Number(a.x)) || !Number.isFinite(Number(a.y))) continue;
      if (!Number.isFinite(Number(b.x)) || !Number.isFinite(Number(b.y))) continue;
      const st = routeNodeKindStyle(edge.kind);
      const profiles = profilesFor(edge.kind);
      if (!profiles) continue;
      const path = routeEdgeThreePath(edge);
      if (path.length < 2) continue;
      const ref = { type: 'route-edge', id: String(edge.id) };
      const len = path.slice(1).reduce((sum, p, i) => sum + Math.hypot(
        p[0] - path[i][0], p[1] - path[i][1], p[2] - path[i][2],
      ), 0);
      const lineGroup = new THREE.Group();
      routeGroup.add(lineGroup);
      const addPart = (geo, mat, order) => {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData = { ref, kind: 'route-edge', color: ink(st.paletteKey) || ink('fg') };
        mesh.raycast = () => {};
        mesh.renderOrder = order;
        lineGroup.add(mesh);
        return mesh;
      };
      const glowWidth = st.tier === 'capillary'
        ? Math.max(0.6, st.width3d * 5)
        : Math.max(st.width3d * 2.4, st.width3d + 0.5);
      const halo = addPart(
        routeRibbonGeometry(path, glowWidth, { dashed: st.dashed, dashWidth: st.width3d, profile: profiles.glow }),
        new THREE.MeshBasicMaterial({
          vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending, toneMapped: false,
        }),
        2,
      );
      const body = addPart(
        routeRibbonGeometry(path, st.width3d, { dashed: st.dashed, dashWidth: st.width3d, profile: profiles.body }),
        new THREE.MeshBasicMaterial({
          vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
        }),
        3,
      );
      // 命中管：不可见，半径 0.35 m（整条线段），只用于点选。
      const hit = new THREE.Mesh(routePathTubeGeometry(path, 0.35), hitMat);
      hit.userData = { ref, routeHit: true };
      routeGroup.add(hit);
      meshes.push(hit);
      routeMeshes.push(hit);
      routeHitMeshes.push(hit);
      // 中点：双向发光圆点 / 单向带光的三角箭头（指向 a→b）。
      const mid = routePathMidFrame(path);
      let decor = null;
      if (mid) {
        decor = new THREE.Group();
        const px = mid.point[0];
        const py = mid.point[1] + 0.02;
        const pz = mid.point[2];
        const tdir = new THREE.Vector3(mid.dir[0], mid.dir[1], mid.dir[2]);
        if (tdir.lengthSq() < 1e-12) tdir.set(1, 0, 0);
        tdir.normalize();
        const sideVec = new THREE.Vector3(-tdir.z, 0, tdir.x);
        if (sideVec.lengthSq() < 1e-12) sideVec.set(1, 0, 0);
        sideVec.normalize();
        if (edge.oneWay === true) {
          const L = Math.max(0.65, st.width3d * 2.4);
          const half = Math.max(0.22, st.width3d * 1.15);
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute([
            px + tdir.x * L * 0.55, py + tdir.y * L * 0.55, pz + tdir.z * L * 0.55,
            px - tdir.x * L * 0.45 + sideVec.x * half, py - tdir.y * L * 0.45, pz - tdir.z * L * 0.45 + sideVec.z * half,
            px - tdir.x * L * 0.45 - sideVec.x * half, py - tdir.y * L * 0.45, pz - tdir.z * L * 0.45 - sideVec.z * half,
          ], 3));
          geo.setIndex([0, 1, 2]);
          const arrow = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
            color: mixWhite(profiles.base, 0.5), transparent: true, opacity: 0.98, depthWrite: false,
            side: THREE.DoubleSide, toneMapped: false,
          }));
          arrow.userData = { ref, kind: 'route-edge', color: ink(st.paletteKey) || ink('fg') };
          arrow.raycast = () => {};
          arrow.renderOrder = 5;
          decor.add(arrow);
        } else {
          const r = Math.max(0.11, st.width3d * 0.22);
          const geo = new THREE.CircleGeometry(r, 28);
          geo.rotateX(-Math.PI / 2);
          const dot = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
            color: mixWhite(profiles.base, 0.35), transparent: true, opacity: 0.95, depthWrite: false,
            side: THREE.DoubleSide, toneMapped: false,
          }));
          dot.position.set(px, py, pz);
          const normalVec = new THREE.Vector3().crossVectors(sideVec, tdir).normalize();
          dot.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(sideVec, tdir, normalVec));
          dot.userData = { ref, kind: 'route-edge', color: ink(st.paletteKey) || ink('fg') };
          dot.raycast = () => {};
          dot.renderOrder = 5;
          decor.add(dot);
        }
        decor.userData = { ref, kind: 'route-edge-decor' };
        routeGroup.add(decor);
      }
      edgeVisuals.set(String(edge.id), { group: lineGroup, decor, len, parts: [halo, body] });
    }
  }

  /** 按进度把一条线段的带面从 a 端画到 b 端（每条带面的索引设 drawRange）；中点标记播完才显示。 */
  function setRouteReveal(rec, progress) {
    if (!rec) return;
    const k = Math.max(0, Math.min(1, progress));
    for (const mesh of (rec.parts || [])) {
      const geo = mesh.geometry;
      const total = geo && geo.index
        ? geo.index.count
        : (geo && geo.attributes && geo.attributes.position ? geo.attributes.position.count : 0);
      if (total > 0) geo.setDrawRange(0, Math.floor((total * k) / 3) * 3);
    }
    if (rec.group) rec.group.visible = k > 0;
    if (rec.decor) rec.decor.visible = k >= 1;
  }

  /** 停掉连线动效：正在动的线段立刻按完整画（中点标记显示）。 */
  function stopRouteAnim() {
    if (routeAnimRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(routeAnimRaf);
    if (routeAnimTimer) clearTimeout(routeAnimTimer);
    routeAnimRaf = 0;
    routeAnimTimer = 0;
    if (routeAnim) {
      const rec = edgeVisuals.get(routeAnim.edgeId);
      if (rec) setRouteReveal(rec, 1);
    }
    routeAnim = null;
  }

  /** 动效进度：clamp((now - t0) / 250, 0, 1)（0.25 秒从 a 长到 b）。 */
  function routeAnimProgress(t0, now) {
    const raw = (now - t0) / 250;
    if (!Number.isFinite(raw)) return 1;
    return Math.max(0, Math.min(1, raw));
  }

  /** 按进度摆线段的画面：带面从 a 端往 b 端长（按弧长顺序画索引）；中点标记播完才显示。 */
  function applyRouteAnim(edgeId, progress) {
    const rec = edgeVisuals.get(String(edgeId));
    if (!rec) return;
    const p = Math.max(0, Math.min(1, progress));
    setRouteReveal(rec, p);
  }

  /** 动效用的「现在」：t0 是 epoch 毫秒（Date.now）就用 Date.now，是页面相对毫秒（performance.now）就用 performance.now。 */
  function routeClockNow(t0) {
    if (t0 >= 1e11) return Date.now();
    return (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
  }

  function stepRouteAnim() {
    routeAnimRaf = 0;
    routeAnimTimer = 0;
    if (!routeAnim) return;
    const progress = routeAnimProgress(routeAnim.t0, routeClockNow(routeAnim.t0));
    applyRouteAnim(routeAnim.edgeId, progress);
    if (progress >= 1) {
      const rec = edgeVisuals.get(routeAnim.edgeId);
      if (rec) setRouteReveal(rec, 1);
      routeAnim = null;
      updateCamera();
      return;
    }
    updateCamera();
    if (typeof requestAnimationFrame === 'function') routeAnimRaf = requestAnimationFrame(stepRouteAnim);
    else routeAnimTimer = setTimeout(stepRouteAnim, 16);
  }

  /** 连线动效（main 推 { edgeId, t0 } | null）：只改画面，不改 model / doc；null 立刻按完整画。 */
  function runRouteAnim(anim) {
    const edgeId = anim && anim.edgeId != null && anim.edgeId !== '' ? String(anim.edgeId) : '';
    const t0 = Number(anim && anim.t0);
    if (!edgeId || !Number.isFinite(t0)) {
      stopRouteAnim();
      updateCamera();
      return;
    }
    stopRouteAnim();
    if (!edgeVisuals.has(edgeId)) return;
    routeAnim = { edgeId, t0 };
    stepRouteAnim();
  }

  /** 被关联元素在 three 里的落点（设计坐标换算）；找不到返回 null。 */
  function guideTargetThree(link) {
    if (!model || !link) return null;
    if (link.type === 'marker') {
      const hit = (model.markers || []).find((item) => item.id === link.id) || null;
      if (!hit || !Array.isArray(hit.pos)) return null;
      const c = designToThree(hit.pos);
      return [c[0], c[1] + 0.32, c[2]];
    }
    if (link.type === 'shape') {
      const hit = (model.shapes || []).find((item) => item.id === link.id) || null;
      return hit ? designToThree(aabbCenter(hit.aabb)) : null;
    }
    if (link.type === 'water') {
      const hit = (model.waterBodies || []).find((item) => item.id === link.id) || null;
      const box = hit ? waterBodyBox(hit) : null;
      return box ? designToThree(aabbCenter(box)) : null;
    }
    return null;
  }

  /** TASK-059：照明设施形状（类型表驱动，不进占位体系）。
   *  地面型：落点为底中心立盒；壁挂型：贴墙面 + mountHeightM 立盒，朝向按 attrs.rot。 */
  function buildLights() {
    disposeGroup(lightGroup);
    if (!model || !Array.isArray(model.markers)) return;
    for (const marker of model.markers) {
      if (!marker || marker.kind !== 'light') continue;
      const pos = marker.pos;
      if (!Array.isArray(pos) || pos.length !== 3) continue;
      const values = pos.map(Number);
      if (!values.every((v) => Number.isFinite(v))) continue;
      const info = resolveLight(marker);
      if (!info) continue;
      const [sx, sy, sz] = info.size;
      const rad = (Number(info.rot) || 0) * Math.PI / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const wall = info.mount === 'wall';
      const lx = wall ? sx / 2 : 0;
      const lz = wall ? info.mountHeightM + sz / 2 : sz / 2;
      const center = [values[0] + lx * cos, values[1] + lx * sin, values[2] + lz];
      const color = lightColorHex(info.light.color);
      const geom = new THREE.BoxGeometry(Math.max(sx, 0.05), Math.max(sz, 0.05), Math.max(sy, 0.05));
      const dim = levelFilter >= 0 && marker.levelIndex !== levelFilter;
      const opacity = dim ? 0.25 : 0.55;
      const material = new THREE.MeshLambertMaterial({
        color: new THREE.Color(color), transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geom, material);
      const p = designToThree(center);
      mesh.position.set(p[0], p[1], p[2]);
      mesh.rotation.y = rad;
      const ref = { type: 'marker', id: marker.id };
      mesh.userData = { ref, group: '', kind: 'light', baseOpacity: opacity, dim, color };
      lightGroup.add(mesh);
      meshes.push(mesh);
    }
  }

  /** 白盒概念图：缺图 / 读取中的文字卡纹理（画在 canvas 上，不联网、不受灯光影响）。 */
  function conceptTextTexture(kind) {
    const key = kind === 'missing' ? '__missing__' : '__loading__';
    const hit = conceptTextures.get(key);
    if (hit && hit.texture) return hit.texture;
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 288;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = ink('bg'); ctx.fillRect(0, 0, 512, 288);
    ctx.strokeStyle = ink('line'); ctx.lineWidth = 4; ctx.strokeRect(6, 6, 500, 276);
    ctx.fillStyle = ink('fg');
    ctx.font = '600 34px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(kind === 'missing' ? CONCEPT_MISSING_TEXT : '读取中…', 256, 144);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    conceptTextures.set(key, { dataUrl: '', texture });
    return texture;
  }

  /** 白盒概念图 3D 立牌：只有图片本身、没有边框；MeshBasicMaterial = 不受场景灯光影响。
   *  位置 = 底边中点（放置点按 design z 向上抬 concept_lift 米），宽按 concept_width，高按原图比例。
   *  朝向在 updateCamera 里每帧按镜头绕竖轴（Y）转 —— 始终竖直、永远面向你看。 */
  function buildConceptCards() {
    disposeGroup(conceptGroup);
    conceptTextureEpoch += 1;
    const epoch = conceptTextureEpoch;
    if (!model || !Array.isArray(model.markers)) return;
    const bubble = model.bubble || { nodes: [] };
    const images = model.conceptImages || {};
    for (const marker of model.markers) {
      if (!marker || marker.kind !== 'concept') continue;
      const pos = marker.pos;
      if (!Array.isArray(pos) || pos.length !== 3 || !pos.every((v) => Number.isFinite(Number(v)))) continue;
      const spec = conceptMarkerSpec(marker);
      const node = (bubble.nodes || []).find((n) => n && String(n.id) === spec.bubbleId) || null;
      const concept = node ? conceptOfNode(node) : null;
      const image = concept && concept.image ? images[concept.image] : null;
      const dataUrl = image && image.dataUrl ? image.dataUrl : '';
      const missing = !node || !concept || !concept.image || Boolean(image && image.error);
      const width = Math.max(0.05, Number(spec.width) || 2);
      const height = width / conceptAspect(image);
      const lift = Number.isFinite(spec.lift) ? spec.lift : 1;
      // designToThree 吃设计坐标 [x, y, z]（设计 Z 上）；卡片中心 = 放置点 z + 向上偏移 + 半高。
      const c = designToThree([Number(pos[0]), Number(pos[1]), Number(pos[2]) + lift + height / 2]);
      const geometry = new THREE.PlaneGeometry(width, height);
      let material;
      const materialOpts = {
        transparent: true,
        side: THREE.DoubleSide,
        toneMapped: false,
        fog: false,
        depthWrite: true,
      };
      if (dataUrl) {
        const cached = conceptTextures.get(concept.image);
        if (cached && cached.dataUrl === dataUrl) {
          material = new THREE.MeshBasicMaterial({ ...materialOpts, map: cached.texture, color: 0xffffff });
        } else {
          // 纹理还在读：先用中性灰，读完再贴（同一张图只加载一次）。
          material = new THREE.MeshBasicMaterial({ ...materialOpts, color: 0x737b88 });
          const loader = new THREE.TextureLoader();
          loader.load(dataUrl, (texture) => {
            try {
              texture.colorSpace = THREE.SRGBColorSpace;
              texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
              texture.needsUpdate = true;
              conceptTextures.set(concept.image, { dataUrl, texture });
              if (conceptTextureEpoch === epoch) {
                material.map = texture;
                material.color.set(0xffffff);
                material.needsUpdate = true;
              }
            } catch { /* 忽略 */ }
          }, undefined, () => {
            if (conceptTextureEpoch === epoch) {
              material.map = conceptTextTexture('missing');
              material.color.set(0xffffff);
              material.needsUpdate = true;
            }
          });
        }
      } else {
        material = new THREE.MeshBasicMaterial({
          ...materialOpts, map: conceptTextTexture(missing ? 'missing' : 'loading'), color: 0xffffff,
        });
      }
      const dim = levelFilter >= 0 && marker.levelIndex !== levelFilter;
      material.opacity = dim ? 0.25 : 1;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(c[0], c[1], c[2]);
      mesh.userData = { ref: { type: 'marker', id: marker.id }, markerId: marker.id, kind: 'conceptCard' };
      conceptGroup.add(mesh);
      meshes.push(mesh);
    }
  }

  /** 概念图立牌只绕竖轴转：始终竖直，玩家抬头 / 低头也不会躺倒。 */
  function faceConceptCards() {
    for (const child of conceptGroup.children) {
      if (!child || !child.userData || child.userData.kind !== 'conceptCard') continue;
      child.rotation.set(0, Math.atan2(camera.position.x - child.position.x, camera.position.z - child.position.z), 0);
    }
  }

  /** 建三根轴的 SVG（模型 / 轴模式变化时重建）；位置与朝向每次 updateCamera 重算。 */
  function buildAxisGizmoDom() {
    axisSvg.replaceChildren();
    axisNodes = [];
    axisOrderKey = '';
    if (!model) {
      axisGizmo.style.display = 'none';
      return;
    }
    axisGizmo.style.display = '';
    const mode = axisMode(axisModeId);
    const center = document.createElementNS(SVG_NS, 'circle');
    center.setAttribute('class', 'axis-gizmo-center');
    center.setAttribute('cx', '0');
    center.setAttribute('cy', '0');
    center.setAttribute('r', '2.4');
    axisSvg.appendChild(center);
    mode.tripod.forEach((axis, index) => {
      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'axis-gizmo-item');
      g.setAttribute('data-axis-engine', String(axis.engine));
      g.setAttribute('role', 'button');
      g.setAttribute('tabindex', '0');
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `看 +${axis.engine} ${axis.name}`;
      g.appendChild(title);
      const hit = document.createElementNS(SVG_NS, 'line');
      hit.setAttribute('class', 'axis-gizmo-hit');
      const bar = document.createElementNS(SVG_NS, 'line');
      bar.setAttribute('class', 'axis-gizmo-bar');
      bar.setAttribute('stroke', axis.color);
      const tip = document.createElementNS(SVG_NS, 'circle');
      tip.setAttribute('class', 'axis-gizmo-tip');
      tip.setAttribute('r', '5.2');
      tip.setAttribute('fill', axis.color);
      const name = document.createElementNS(SVG_NS, 'text');
      name.setAttribute('class', 'axis-gizmo-name');
      name.setAttribute('fill', axis.color);
      name.textContent = axis.engine;
      g.append(hit, bar, tip, name);
      g.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        snapViewToAxis(axis);
      });
      g.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        snapViewToAxis(axis);
      });
      axisSvg.appendChild(g);
      axisNodes.push({
        index, dir: designToThree(axis.design), g, hit, bar, tip, name,
      });
    });
  }

  /** 按当前相机姿态摆三根轴（屏幕空间）：轴投影到画面后指向哪就画哪；远的先画、近的压在上面。 */
  function updateAxisGizmo() {
    if (!model || !axisNodes.length || axisGizmo.style.display === 'none') return;
    // 相机四元数的逆：世界方向 → 相机本地（x 右 / y 上 / z 朝屏幕外）。
    const inv = camera.quaternion.clone().invert();
    const v = new THREE.Vector3();
    const items = axisNodes.map((node) => {
      v.set(node.dir[0], node.dir[1], node.dir[2]).applyQuaternion(inv);
      return { node, x: v.x * AXIS_GIZMO_R, y: -v.y * AXIS_GIZMO_R, z: v.z };
    });
    items.sort((a, b) => a.z - b.z);
    const order = items.map((it) => it.node.index).join(',');
    if (order !== axisOrderKey) {
      axisOrderKey = order;
      for (const it of items) axisSvg.appendChild(it.node.g);
    }
    for (const { node, x, y } of items) {
      const len = Math.hypot(x, y);
      // 轴尖标签往外再挪一点；轴正对镜头（投影几乎为 0）时标签落到中心上方，轴尖仍可点。
      const ox = len > 1e-6 ? (x / len) * 12 : 0;
      const oy = len > 1e-6 ? (y / len) * 12 : -13;
      for (const line of [node.hit, node.bar]) {
        line.setAttribute('x1', '0');
        line.setAttribute('y1', '0');
        line.setAttribute('x2', x.toFixed(2));
        line.setAttribute('y2', y.toFixed(2));
      }
      node.tip.setAttribute('cx', x.toFixed(2));
      node.tip.setAttribute('cy', y.toFixed(2));
      node.name.setAttribute('x', (x + ox).toFixed(2));
      node.name.setAttribute('y', (y + oy).toFixed(2));
    }
  }

  /** 点轴 = 相机转到「从该轴正方向看回去」的角度：准星与距离不动，只改角度（俯览会强行改角度，先让位）。 */
  function snapViewToAxis(axis) {
    if (!model) return;
    const angles = axisViewAngles(axis.design);
    iso = false;
    cam.yaw = angles.yaw;
    cam.pitch = angles.pitch;
    updateCamera();
    if (callbacks.onViewSnap) callbacks.onViewSnap(axis.engine);
  }

  /** 水域包围盒（设计坐标）：河 / 渠按 path，池 / 海按 polygon。 */
  function waterBodyBox(body) {
    if (!body) return null;
    const points = (body.kind === 'river' || body.kind === 'canal') ? body.path : body.polygon;
    if (!Array.isArray(points) || points.length < 2) return null;
    const xs = points.map((pt) => Number(pt[0])).filter(Number.isFinite);
    const ys = points.map((pt) => Number(pt[1])).filter(Number.isFinite);
    if (!xs.length || xs.length !== points.length || ys.length !== points.length) return null;
    if (body.kind === 'river' || body.kind === 'canal') {
      const zs = points.map((pt) => Number(pt[2])).filter(Number.isFinite);
      const z0 = zs.length ? Math.min(...zs) : 0;
      const z1 = zs.length ? Math.max(...zs) : z0;
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), z0, z1];
    }
    const level = Number.isFinite(Number(body.level)) ? Number(body.level) : 0;
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), level, level];
  }

  /** 单个选中单位（工具按整组）的包围盒。 */
  function refAabbOf(ref) {
    if (!model || !ref) return null;
    if (ref.type === 'group') return groupAabbOf(ref.id);
    if (ref.type === 'shape') {
      const shape = model.shapes.find((item) => item.id === ref.id);
      return shape ? (shape.group ? groupAabbOf(shape.group) : shape.aabb) : null;
    }
    if (ref.type === 'water') {
      const body = (model.waterBodies || []).find((item) => item.id === ref.id) || null;
      return body ? waterBodyBox(body) : null;
    }
    return null;
  }

  /** 选中集合的并集包围盒（工具按整组）。 */
  function selectionUnionAabb() {
    if (!model || !selectionSet.length) return null;
    let box = null;
    for (const ref of selectionSet) {
      const aabb = refAabbOf(ref);
      if (aabb) box = box ? unionAabb([box, aabb]) : aabb.slice();
    }
    return box;
  }

  /** UE 口径：变换手柄落在「最后选中（焦点）」那一件的轴心；多选也同理，不是并集中心。 */
  function selectionFocusAabb() {
    if (!model || !selectionSet.length) return null;
    const focus = selectionSet[selectionSet.length - 1];
    return refAabbOf(focus) || selectionUnionAabb();
  }

  /** 焦点件的工具记录（3D 自身坐标系要用它的朝向）。 */
  function focusToolForAxes() {
    if (!model || !selectionSet.length) return null;
    const ref = selectionSet[selectionSet.length - 1];
    let toolId = '';
    if (ref.type === 'group') toolId = toolIdFromGroup(ref.id);
    else if (ref.type === 'shape') {
      const shape = model.shapes.find((item) => item.id === ref.id);
      if (shape) toolId = shape.tool || toolIdFromGroup(shape.group);
    }
    if (!toolId) return null;
    return (model.tools || []).find((item) => item.id === toolId) || null;
  }

  /** 3D 自身坐标系（设计坐标系的单位向量 [X,Y,Z]）；没有可用的自身朝向 → null（退回世界轴）。 */
  function selectionLocalAxes() {
    const tool = focusToolForAxes();
    if (!tool) return null;
    const docLike = { birdseye: { tools: model.tools || [], shapes: model.shapes || [] } };
    return toolLocalAxes(docLike, tool);
  }

  /** 建三根箭头（换轴模式 / 坐标空间时重建一次；节点常驻，拖动期间不会被换掉）。 */
  function buildSelAxisDom() {
    const builtKey = axisModeId + '|' + coordSpace;
    if (selAxisNodes.length && selAxisBuiltMode === builtKey) return;
    selAxisBuiltMode = builtKey;
    selAxisDrag = null;
    selAxisSvg.replaceChildren();
    selAxisNodes = [];
    // 自身坐标的轴名 / 颜色按 UE 自身轴口径 X 红 / Y 绿 / Z 蓝，不跟欧盟轴模式的改名走。
    const mode = coordSpace === 'local' ? axisMode('ue') : axisMode(axisModeId);
    // 中心点：纯显示，不吃指针（箭头从中点外侧一点开始，正中仍可正常拖构件）。
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('class', 'sel-axis-dot');
    dot.setAttribute('r', '3');
    selAxisSvg.appendChild(dot);
    mode.tripod.forEach((axis) => {
      const design = axis.design.findIndex((v) => v === 1);
      if (design < 0) return;
      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'sel-axis-item');
      g.setAttribute('data-axis-gizmo', String(design));
      g.setAttribute('data-coord-space', coordSpace);
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = coordSpace === 'local'
        ? `拖动 = 只沿自身 ${axis.engine} 轴移动`
        : `拖动 = 只沿世界 ${axis.engine} 轴移动`;
      const hit = document.createElementNS(SVG_NS, 'line');
      hit.setAttribute('class', 'sel-axis-hit');
      const bar = document.createElementNS(SVG_NS, 'line');
      bar.setAttribute('class', 'sel-axis-bar');
      bar.setAttribute('stroke', axis.color);
      const head = document.createElementNS(SVG_NS, 'polygon');
      head.setAttribute('class', 'sel-axis-head');
      head.setAttribute('fill', axis.color);
      const name = document.createElementNS(SVG_NS, 'text');
      name.setAttribute('class', 'sel-axis-name');
      name.setAttribute('fill', axis.color);
      name.setAttribute('text-anchor', 'middle');
      name.textContent = axis.engine;
      g.append(title, hit, bar, head, name);
      g.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        const ppm = Number(g.dataset.ppm) || 0;
        const ux = Number(g.dataset.dirX) || 0;
        const uy = Number(g.dataset.dirY) || 0;
        if (!(ppm > 0) || (!ux && !uy)) return;
        event.preventDefault();
        event.stopPropagation();
        selAxisDrag = {
          design, sx: event.clientX, sy: event.clientY, dir: [ux, uy], ppm, total: 0, started: false,
        };
        try { g.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
      });
      g.addEventListener('pointermove', (event) => {
        if (!selAxisDrag || selAxisDrag.design !== design) return;
        const dx = event.clientX - selAxisDrag.sx;
        const dy = event.clientY - selAxisDrag.sy;
        const meters = (dx * selAxisDrag.dir[0] + dy * selAxisDrag.dir[1]) / selAxisDrag.ppm;
        // 3D 的其它拖动手势都按 0.1 m 吸附，拖轴保持一致。
        const total = Math.round(meters / 0.1) * 0.1;
        if (!selAxisDrag.started) {
          if (callbacks.onAxisStart && callbacks.onAxisStart() === false) { selAxisDrag = null; return; }
          selAxisDrag.started = true;
        }
        if (Math.abs(total - selAxisDrag.total) > 1e-9) {
          selAxisDrag.total = total;
          if (callbacks.onAxisMove) callbacks.onAxisMove(design, total);
        }
      });
      const endDrag = (event) => {
        if (!selAxisDrag || selAxisDrag.design !== design) return;
        const started = selAxisDrag.started;
        selAxisDrag = null;
        try { g.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
        if (started && callbacks.onAxisEnd) callbacks.onAxisEnd();
      };
      g.addEventListener('pointerup', endDrag);
      g.addEventListener('pointercancel', endDrag);
      selAxisSvg.appendChild(g);
      selAxisNodes.push({ axis, design, g, hit, bar, head, name });
    });
    selAxisDot = dot;
  }

  /** 按当前相机把箭头摆到选中构件中心：轴投影到画面后指向哪就画哪；正对镜头（投影太短）的轴不画。 */
  function repositionSelAxis() {
    if (!model || !selectionSet.length || tool || (measure && measure.on) || !selAxisNodes.length) {
      selAxisLayer.style.display = 'none';
      return;
    }
    const box = selectionFocusAabb();
    if (!box) { selAxisLayer.style.display = 'none'; return; }
    const center = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2];
    const c0 = projectDesign({ x: center[0], y: center[1], z: center[2] });
    if (!c0) { selAxisLayer.style.display = 'none'; return; }
    selAxisLayer.style.display = '';
    if (selAxisDot) {
      selAxisDot.setAttribute('cx', c0[0].toFixed(2));
      selAxisDot.setAttribute('cy', c0[1].toFixed(2));
    }
    const START = 14;
    const LEN = 58;
    const localAxes = coordSpace === 'local' ? selectionLocalAxes() : null;
    for (const node of selAxisNodes) {
      const d = (localAxes && localAxes[node.design]) || node.axis.design;
      const c1 = projectDesign({ x: center[0] + d[0], y: center[1] + d[1], z: center[2] + d[2] });
      if (!c1) { node.g.style.display = 'none'; continue; }
      let dx = c1[0] - c0[0];
      let dy = c1[1] - c0[1];
      const len = Math.hypot(dx, dy);
      // 正对镜头的轴投影成一个点：画出来也没法拖，直接不显示（阈值按像素，远处缩放也不误藏）。
      if (!(len > 2) || !Number.isFinite(len)) { node.g.style.display = 'none'; continue; }
      dx /= len;
      dy /= len;
      const x0 = c0[0] + dx * START;
      const y0 = c0[1] + dy * START;
      const x1 = c0[0] + dx * LEN;
      const y1 = c0[1] + dy * LEN;
      for (const line of [node.hit, node.bar]) {
        line.setAttribute('x1', x0.toFixed(2));
        line.setAttribute('y1', y0.toFixed(2));
        line.setAttribute('x2', x1.toFixed(2));
        line.setAttribute('y2', y1.toFixed(2));
      }
      const hx = x1 - dx * 10;
      const hy = y1 - dy * 10;
      const px = -dy;
      const py = dx;
      node.head.setAttribute('points', `${x1.toFixed(2)},${y1.toFixed(2)} ${(hx + px * 5).toFixed(2)},${(hy + py * 5).toFixed(2)} ${(hx - px * 5).toFixed(2)},${(hy - py * 5).toFixed(2)}`);
      node.name.setAttribute('x', (c0[0] + dx * (LEN + 13)).toFixed(2));
      node.name.setAttribute('y', (c0[1] + dy * (LEN + 13) + 4).toFixed(2));
      node.g.style.display = '';
      // 拖动用：屏幕方向 + 每米的像素数（1 m 的投影长度）；相机没动，整次拖动沿用这一份。
      node.g.dataset.dirX = dx.toFixed(4);
      node.g.dataset.dirY = dy.toFixed(4);
      node.g.dataset.ppm = len.toFixed(3);
    }
  }

  /** 三轴旋转的目标：单件、真装饰（圆柱 / 圆锥 / 立方体），并且没在放件 / 量尺 / 画折线。 */
  function rotRingTarget() {
    if (!model || tool || (measure && measure.on) || pathDraft) return null;
    if (selectionSet.length > 1 || !selection || selection.type !== 'shape') return null;
    const shape = model.shapes.find((item) => item.id === selection.id);
    if (!shape || !shape.tool) return null;
    const target = (model.tools || []).find((item) => item.id === shape.tool);
    if (!target || !isDecor3dType(target.type)) return null;
    const frame = decorFrame(target);
    return frame ? { tool: target, frame } : null;
  }

  /** 环的颜色按对象自身轴 X / Y / Z 取（与右上角角标同一套色，UE 红绿蓝）。 */
  function ringColor(index) {
    const tripod = axisMode('ue').tripod;
    const axis = tripod.find((item) => item.design[index] === 1);
    return axis ? axis.color : 'currentColor';
  }

  /** 建三个环（只建一次）：每个环 = 一条可见曲线 + 一条透明粗命中线。 */
  function buildRotRingDom() {
    if (rotRingNodes.length) return;
    rotRingNodes = ROT_RING_SPECS.map((spec) => {
      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'rot-ring-item');
      g.setAttribute('data-rot-axis', spec.axis);
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = spec.axis === 'yaw'
        ? '拖动 = 绕自身 Z 轴转（朝向）'
        : (spec.axis === 'pitch' ? '拖动 = 绕自身 Y 轴转（倾斜）' : '拖动 = 绕自身 X 轴转（翻滚）');
      g.appendChild(title);
      const hit = document.createElementNS(SVG_NS, 'path');
      hit.setAttribute('class', 'rot-ring-hit');
      const ring = document.createElementNS(SVG_NS, 'path');
      ring.setAttribute('class', 'rot-ring-line');
      ring.setAttribute('stroke', ringColor(spec.index));
      ring.setAttribute('fill', 'none');
      g.append(hit, ring);
      g.addEventListener('pointerdown', (event) => beginRingDrag(spec, event, g));
      g.addEventListener('pointermove', (event) => moveRingDrag(event));
      const end = (event) => finishRingDrag(event, false);
      g.addEventListener('pointerup', end);
      g.addEventListener('pointercancel', (event) => finishRingDrag(event, true));
      rotRingSvg.appendChild(g);
      return { spec, g, hit, ring, title };
    });
  }

  /** 鼠标相对环中心的角度（屏幕坐标，y 向下：顺时针为正）。 */
  function ringPointerAngle(event, center) {
    const rect = host.getBoundingClientRect();
    return (Math.atan2(event.clientY - rect.top - center[1], event.clientX - rect.left - center[0]) * 180) / Math.PI;
  }

  /** 按当前相机把三个环摆到选中的装饰上；正对镜头看不出来的环照样画（拖动仍然有效）。 */
  function repositionRotRings() {
    if (!rotRingNodes.length) return;
    const target = rotRingTarget();
    if (!target) {
      rotRingLayer.style.display = 'none';
      return;
    }
    const { center, axes, size } = target.frame;
    const c0 = projectDesign({ x: center[0], y: center[1], z: center[2] });
    if (!c0) {
      rotRingLayer.style.display = 'none';
      return;
    }
    // 世界半径：跟物件大小走，但屏幕上夹在 72–170 px，太小拖不到、太大盖住画面。
    const { right } = camBasis();
    const rightDesign = threeToDesign([right.x, right.y, right.z]);
    const p1 = projectDesign({
      x: center[0] + rightDesign[0],
      y: center[1] + rightDesign[1],
      z: center[2] + rightDesign[2],
    });
    const ppm = p1 ? Math.hypot(p1[0] - c0[0], p1[1] - c0[1]) : 0;
    if (!(ppm > 0.01)) {
      rotRingLayer.style.display = 'none';
      return;
    }
    const maxDim = Math.max(size[0], size[1], size[2]);
    let radius = Math.max(0.35, maxDim * 0.62);
    const px = radius * ppm;
    if (px < 72) radius = 72 / ppm;
    else if (px > 170) radius = 170 / ppm;

    rotRingLayer.style.display = '';
    for (const node of rotRingNodes) {
      const { index, flip } = node.spec;
      const e1 = index === 0 ? axes[1] : axes[0];
      const e2 = index === 2 ? axes[1] : axes[2];
      const pieces = [];
      let visible = true;
      for (let i = 0; i <= 64; i += 1) {
        const t = (i / 64) * Math.PI * 2;
        const cos = Math.cos(t);
        const sin = Math.sin(t);
        const p = projectDesign({
          x: center[0] + radius * (e1[0] * cos + e2[0] * sin),
          y: center[1] + radius * (e1[1] * cos + e2[1] * sin),
          z: center[2] + radius * (e1[2] * cos + e2[2] * sin),
        });
        if (!p) { visible = false; break; }
        pieces.push(`${i ? 'L' : 'M'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`);
      }
      if (!visible) { node.g.style.display = 'none'; continue; }
      node.g.style.display = '';
      const d = `${pieces.join(' ')} Z`;
      node.hit.setAttribute('d', d);
      node.ring.setAttribute('d', d);
      const angle = Number(target.frame.angles[node.spec.axis]) || 0;
      const label = node.spec.axis === 'yaw' ? '朝向（绕自身 Z 轴）'
        : (node.spec.axis === 'pitch' ? '倾斜（绕自身 Y 轴）' : '翻滚（绕自身 X 轴）');
      node.title.textContent = `${label} 当前 ${Math.round(angle * 10) / 10}° · 拖动转动，按住 Shift 按 15° 吸附`;
    }
  }

  /** 开始拖环：通知主控快照一次；方向由「环法向朝不朝相机」决定（右手定则 → 屏幕顺时针 / 逆时针）。 */
  function beginRingDrag(spec, event, g) {
    if (event.button !== 0) return;
    const target = rotRingTarget();
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const { center, axes } = target.frame;
    const c0 = projectDesign({ x: center[0], y: center[1], z: center[2] });
    if (!c0) return;
    if (callbacks.onRotateStart && callbacks.onRotateStart(spec.axis) === false) return;
    const normal = axes[spec.index].map((v) => (spec.flip ? -v : v));
    const normalThree = designToThree(normal);
    const centerThree = designToThree(center);
    const toCam = camera.position.clone().sub(new THREE.Vector3(centerThree[0], centerThree[1], centerThree[2]));
    const facing = normalThree[0] * toCam.x + normalThree[1] * toCam.y + normalThree[2] * toCam.z;
    rotRingDrag = {
      axis: spec.axis,
      sign: facing > 0 ? -1 : 1,
      center: c0,
      start: ringPointerAngle(event, c0),
      delta: 0,
      moved: false,
      pointerId: event.pointerId,
      node: g,
    };
    rotRingKeyHandler = (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      finishRingDrag(null, true);
    };
    window.addEventListener('keydown', rotRingKeyHandler, true);
    try { g.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
    g.classList.add('dragging');
  }

  function moveRingDrag(event) {
    if (!rotRingDrag) return;
    let diff = ringPointerAngle(event, rotRingDrag.center) - rotRingDrag.start;
    diff = ((diff + 540) % 360) - 180;
    let delta = rotRingDrag.sign * diff;
    if (event.shiftKey) delta = Math.round(delta / 15) * 15;
    if (Math.abs(delta - rotRingDrag.delta) < 1e-9) return;
    rotRingDrag.delta = delta;
    if (Math.abs(delta) > 1e-9) rotRingDrag.moved = true;
    if (callbacks.onRotate) callbacks.onRotate(rotRingDrag.axis, delta);
  }

  function finishRingDrag(event, cancelled) {
    if (!rotRingDrag) return;
    const dragState = rotRingDrag;
    rotRingDrag = null;
    if (rotRingKeyHandler) {
      window.removeEventListener('keydown', rotRingKeyHandler, true);
      rotRingKeyHandler = null;
    }
    for (const node of rotRingNodes) node.g.classList.remove('dragging');
    try {
      const node = dragState.node;
      node.releasePointerCapture(event && event.pointerId != null ? event.pointerId : dragState.pointerId);
    } catch { /* 忽略 */ }
    if (cancelled || !dragState.moved) {
      if (callbacks.onRotateCancel) callbacks.onRotateCancel();
      return;
    }
    if (callbacks.onRotateEnd) callbacks.onRotateEnd();
  }

  /** 把「构件默认参数」里的 3D 不透明度套到材质上；楼层压暗（dim）保持 0.07。 */
  function applyShapeOpacity(mesh, opacity) {    if (!mesh || !mesh.material || (mesh.userData && mesh.userData.dim)) return;
    const value = Math.max(0, Math.min(1, Number(opacity)));
    if (!Number.isFinite(value)) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      mat.transparent = value < 1;
      mat.opacity = value;
      mat.depthWrite = value >= 1;
      mat.needsUpdate = true;
    }
    if (mesh.userData) mesh.userData.baseOpacity = value;
  }

  /** 地面网格：颜色一律从主题变量取（canvasPalette 推进来），换主题时由 setPalette 重建。
   *  密度口径沿用第 2 轮（尺寸 ×1.2、格数 = 尺寸 / 2），本轮只换颜色。 */
  function buildGrid() {
    disposeGroup(gridGroup);
    if (!model) return;
    const center = ink('grid1');
    const minor = ink('grid2');
    if (!center || !minor) return;
    const b = model.bounds;
    const span = Math.max(10, b[1] - b[0], b[3] - b[2]);
    const grid = new THREE.GridHelper(span * 1.2, Math.round(span / 2), center, minor);
    const centerThree = designToThree(aabbCenter([b[0], b[1], b[2], b[3], 0, 1]));
    grid.position.set(centerThree[0], 0, centerThree[2]);
    gridGroup.add(grid);
  }

  /** keepCamera：拖动移动后的重建沿用当前相机（不重新适配）；其它路径照旧 fitView。 */
  function clampN(value, lo, hi) {
    return Math.max(lo, Math.min(hi, value));
  }

  /** 选中的单件是不是剔除；是就返回剔除工具记录。 */
  function selectedCutTool() {
    if (!model || !selection || selection.type !== 'shape') return null;
    const shape = model.shapes.find((item) => item.id === selection.id) || null;
    if (!shape || shape.kind !== 'cut' || !shape.tool) return null;
    const rec = (model.tools || []).find((item) => item.id === shape.tool) || null;
    return rec && rec.type === 'cut' ? rec : null;
  }

  /** 选中剔除的平面基（3b-3a）：宿主是山体时按水平面给（等价地板剔除 plane='floor'，8 个手柄在底面平面里），
   *  其它剔除原样 cutFrameOf。 */
  function cutFrameOfRec(rec) {
    if (!rec) return null;
    const hostTool = rec.host && rec.host.tool
      ? ((model && model.tools) || []).find((item) => item && item.id === rec.host.tool) || null
      : null;
    return cutFrameWithHost(rec, hostTool);
  }

  /** 剔除矩形所在的竖直平面（过 center、法向 = 水平面内 u 的左法向）。 */
  function planeOfCut(center, yaw) {
    const rad = (Number(yaw) || 0) * Math.PI / 180;
    const n = designToThree([-Math.sin(rad), Math.cos(rad), 0]);
    const c = designToThree(center);
    return new THREE.Plane(
      new THREE.Vector3(n[0], n[1], n[2]),
      -(n[0] * c[0] + n[1] * c[1] + n[2] * c[2]),
    );
  }

  /** 地板剔除的起草平面：过地板顶面、法向朝上（three 的 y 就是设计 z）。 */
  function planeOfFloorCut(z) {
    return new THREE.Plane(new THREE.Vector3(0, 1, 0), -Number(z));
  }

  /** 鼠标射线与某个平面求交 → 设计坐标（x,y,z）；交不到返回 null。 */
  function rayDesignOnPlane(event, plane) {
    if (!plane) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.ray.intersectPlane(plane, tmpVec);
    if (!hit) return null;
    return threeToDesign([hit.x, hit.y, hit.z]);
  }

  /** 选中剔除时把八个拉伸手柄投影到屏幕上；没选中 / 工具武装 / 多选时全部收起。 */
  function repositionCutHandles() {
    const rec = selectedCutTool();
    const show = Boolean(rec) && !tool && !cutCreate && selectionSet.length <= 1;
    const frame = show ? cutFrameOfRec(rec) : null;
    cutHandleNodes.forEach((node, index) => {
      if (!frame) { node.style.display = 'none'; return; }
      const [sx, sy] = CUT_HANDLE_SIGNS[index];
      let x;
      let y;
      let z;
      if (frame.plane === 'floor') {
        // 地板剔除：八个手柄围在水平矩形四周（角 + 边中点）。
        x = frame.center[0] + frame.u[0] * sx * frame.width / 2 + frame.v[0] * sy * frame.height / 2;
        y = frame.center[1] + frame.u[1] * sx * frame.width / 2 + frame.v[1] * sy * frame.height / 2;
        z = frame.center[2] + 0.04;
      } else {
        x = frame.center[0] + frame.u[0] * sx * frame.width / 2;
        y = frame.center[1] + frame.u[1] * sx * frame.width / 2;
        z = frame.center[2] + sy * frame.height / 2;
      }
      const p = projectDesign({ x, y, z });
      if (!p) { node.style.display = 'none'; return; }
      node.style.display = '';
      node.style.left = `${p[0].toFixed(1)}px`;
      node.style.top = `${p[1].toFixed(1)}px`;
      node.style.cursor = sx === 0 ? (sy === 0 ? 'default' : 'ns-resize')
        : (sy === 0 ? 'ew-resize' : ((sx * sy > 0) ? 'nwse-resize' : 'nesw-resize'));
    });
  }

  function removeCutHandleListeners() {
    window.removeEventListener('pointermove', moveCutHandleDrag);
    window.removeEventListener('pointerup', endCutHandleDrag);
    window.removeEventListener('pointercancel', cancelCutHandleDrag);
  }

  function beginCutHandleDrag(event, sx, sy) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rec = selectedCutTool();
    const frame = rec ? cutFrameOfRec(rec) : null;
    if (!rec || !frame) return;
    const rad = (Number(rec.yaw) || 0) * Math.PI / 180;
    if (callbacks.onEditStart) callbacks.onEditStart({ type: 'group', id: `tool:${rec.id}` });
    const floor = frame.plane === 'floor';
    cutHandleDrag = {
      toolId: rec.id,
      ref: { type: 'group', id: `tool:${rec.id}` },
      sx, sy,
      floor,
      plane: floor ? planeOfFloorCut(frame.center[2] + 0.04) : planeOfCut(frame.center, rec.yaw),
      start: {
        center: frame.center.slice(),
        width: frame.width,
        height: frame.height,
        ux: Math.cos(rad),
        uy: Math.sin(rad),
      },
    };
    window.addEventListener('pointermove', moveCutHandleDrag);
    window.addEventListener('pointerup', endCutHandleDrag);
    window.addEventListener('pointercancel', cancelCutHandleDrag);
  }

  function moveCutHandleDrag(event) {
    const drag = cutHandleDrag;
    if (!drag) return;
    const p = rayDesignOnPlane(event, drag.plane);
    if (!p) return;
    const st = drag.start;
    const step = Number(model && model.snap) > 0 ? Number(model.snap) : 0.1;
    const round = (v) => Math.round(v * 1000) / 1000;
    let width = st.width;
    let height = st.height;
    let cu = 0;
    let cw = 0;
    if (drag.sx !== 0) {
      const s = (p[0] - st.center[0]) * st.ux + (p[1] - st.center[1]) * st.uy;
      const snapped = step > 0 ? Math.round(s / step) * step : s;
      const anchor = -drag.sx * st.width / 2;
      width = round(Math.max(CUT_MIN_SIZE, drag.sx > 0 ? snapped - anchor : anchor - snapped));
      cu = anchor + drag.sx * width / 2;
    }
    if (drag.sy !== 0) {
      // 墙面：第二个手柄方向 = 竖直（设计 z）；地板：第二个手柄方向 = 平面内 v 轴。
      const z = drag.floor
        ? (p[0] - st.center[0]) * (-st.uy) + (p[1] - st.center[1]) * st.ux
        : p[2] - st.center[2];
      const snapped = step > 0 ? Math.round(z / step) * step : z;
      const anchor = -drag.sy * st.height / 2;
      height = round(Math.max(CUT_MIN_SIZE, drag.sy > 0 ? snapped - anchor : anchor - snapped));
      cw = anchor + drag.sy * height / 2;
    }
    const center = drag.floor
      ? [
        round(st.center[0] + st.ux * cu - st.uy * cw),
        round(st.center[1] + st.uy * cu + st.ux * cw),
        round(st.center[2]),
      ]
      : [
        round(st.center[0] + st.ux * cu),
        round(st.center[1] + st.uy * cu),
        round(st.center[2] + cw),
      ];
    if (callbacks.onCutGeometry) callbacks.onCutGeometry(drag.ref, { center, width, height });
  }

  function finishCutHandleDrag(cancelled) {
    const drag = cutHandleDrag;
    if (!drag) return;
    cutHandleDrag = null;
    removeCutHandleListeners();
    if (cancelled) {
      const st = drag.start;
      if (callbacks.onCutGeometry) {
        callbacks.onCutGeometry(drag.ref, { center: st.center, width: st.width, height: st.height });
      }
    }
    if (callbacks.onCutEditEnd) callbacks.onCutEditEnd();
  }

  function endCutHandleDrag() { finishCutHandleDrag(false); }
  function cancelCutHandleDrag() { finishCutHandleDrag(true); }

  /** 房间属性「显示天花板」的 3D 预览：只画出来看，不写 shapes / 不进构建包 / 不参与点选。 */
  function buildCeilingPreviews() {
    const previews = ceilingPreviewShapes(model);
    if (!previews.length) return;
    const color = tune(shapeColor(model, 'ceiling'));
    for (const shape of previews) {
      const opts = { opacity: 1, solid: false, levelIndex: shape.levelIndex, ref: null };
      const built = shape.mesh && Array.isArray(shape.mesh.v) && Array.isArray(shape.mesh.t)
        ? meshShapeMesh(shape, color, { levelIndex: shape.levelIndex, opacity: 1 })
        : (shape.obb ? obbMesh(shape.obb, color, opts) : boxMesh(shape.aabb, color, opts));
      const mesh = built.mesh;
      mesh.userData.kind = 'ceiling';
      mesh.userData.aabb = shape.aabb;
      mesh.userData.group = '';
      mesh.userData.ceilingPreview = true;
      mesh.raycast = () => {};
      applyShapeOpacity(mesh, shapeOpacity(model, 'ceiling', '3d'));
      shapesGroup.add(mesh);
      if (built.edges) {
        built.edges.raycast = () => {};
        shapesGroup.add(built.edges);
      }
    }
  }

  function build(opts) {
    disposeGroup(shapesGroup);
    disposeGroup(selectionGroup);
    disposeGroup(gridGroup);
    disposeGroup(conceptGroup);
    disposeRouteGroup();
    disposeGuideGroup();
    meshes.length = 0;
    if (!model) { applySunlight(); buildAxisGizmoDom(); updateCamera(); return; }

    buildGrid();

    for (const shape of model.shapes) {
      const color = tune(shapeColor(model, shape.kind));
      let mesh;
      let edges = null;
      if (shape.kind === 'cylinder') {
        mesh = cylinderMesh(shape.aabb, color, {
          levelIndex: shape.levelIndex,
          ref: { type: 'shape', id: shape.id },
          obb: shape.obb || null,
        });
      } else if (shape.kind === 'cone') {
        // 圆锥：几何自带锥形，不能落进盒分支；cube / ledge / porch / window 仍走下面的盒 / obb 分支。
        mesh = coneMesh(shape.aabb, color, {
          levelIndex: shape.levelIndex,
          ref: { type: 'shape', id: shape.id },
          obb: shape.obb || null,
        });
      } else if (shape.mesh && Array.isArray(shape.mesh.v) && Array.isArray(shape.mesh.t)) {
        // 山体（3b 重做）也走这一条：shape.mesh = 生成器网格（白盒灰 + DoubleSide），
        // 3b-3b 起旧内收棱台画法已删 —— 山体只走通用 mesh 分支；别在它前面插专用分支，会把带 mesh 的山体拦回旧画法。
        // 贴合轮廓的地面 / 局部调整面 / 山体同一口径；边线不额外画（edges = null）。
        const built = meshShapeMesh(shape, color, {
          levelIndex: shape.levelIndex,
          ref: { type: 'shape', id: shape.id },
        });
        mesh = built.mesh;
        edges = built.edges;
      } else if (shape.kind === 'cut') {
        // 剔除矩形：半透明薄片 + 亮边线，本身可 raycast 点选（即便它把身后的墙挖空了）。
        const built = cutMesh(shape, color, {
          levelIndex: shape.levelIndex,
          ref: { type: 'shape', id: shape.id },
        });
        mesh = built.mesh;
        edges = built.edges;
      } else if (shape.kind === 'railing') {
        // 栏杆 = 栅栏（立柱 + 横杆）：数据仍是一根 railing 件，3D 按它的范围拼出栅栏造型。
        const built = railingMesh(shape, color, {
          levelIndex: shape.levelIndex,
          ref: { type: 'shape', id: shape.id },
        });
        mesh = built.mesh;
        edges = built.edges;
      } else if (shape.kind === 'stair') {
        // 楼梯：按本地 +X 上行拼真正的踏步（一件 stair 仍是一个可点选构件，不是方块）。
        const built = stairMesh(shape, color, {
          levelIndex: shape.levelIndex,
          ref: { type: 'shape', id: shape.id },
        });
        mesh = built.mesh;
        edges = built.edges;
      } else if (shape.obb) {
        const built = obbMesh(shape.obb, color, {
          opacity: 1,
          solid: shape.kind === 'wall' || shape.kind === 'prop' || shape.kind === 'door',
          levelIndex: shape.levelIndex,
          ref: { type: 'shape', id: shape.id },
        });
        mesh = built.mesh;
        edges = built.edges;
      } else {
        const built = boxMesh(shape.aabb, color, {
          opacity: 1,
          solid: shape.kind === 'wall' || shape.kind === 'prop' || shape.kind === 'door',
          levelIndex: shape.levelIndex,
          ref: { type: 'shape', id: shape.id },
        });
        mesh = built.mesh;
        edges = built.edges;
      }
      mesh.userData.kind = shape.kind;
      mesh.userData.aabb = shape.aabb;
      mesh.userData.group = shape.group || '';
      applyShapeOpacity(mesh, shape.kind === 'cut'
        ? (levelFilter >= 0 && shape.levelIndex !== levelFilter ? 0.05 : 0.24)
        : shapeOpacity(model, shape.kind, '3d'));
      shapesGroup.add(mesh);
      meshes.push(mesh);
      if (edges) {
        edges.raycast = () => {};
        shapesGroup.add(edges);
      }
      // 装饰门（2026-12-31 批次②b，照效果图）：门板正上方一块「装饰门」文字牌（沿用引导那套 canvas 文字牌）。
      if (shape.kind === 'door' && Array.isArray(shape.aabb)) {
        const label = guideTextSprite('装饰门', ink('fg'), 1);
        if (label) {
          const c = designToThree([
            (Number(shape.aabb[0]) + Number(shape.aabb[1])) / 2,
            (Number(shape.aabb[2]) + Number(shape.aabb[3])) / 2,
            Number(shape.aabb[5]) || 0,
          ]);
          label.position.set(c[0], c[1] + 0.35, c[2]);
          shapesGroup.add(label);
        }
      }
      // 预览态（TASK-062）：山体底面虚线描边，与已写入数据区分。
      if (shape.kind === 'mountain' && model.preview && Array.isArray(shape.polygon) && shape.polygon.length >= 3) {
        const z = Number(shape.aabb[4]) || 0;
        const loop = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(shape.polygon.map((pt) => {
            const q = designToThree([Number(pt[0]), Number(pt[1]), z]);
            return new THREE.Vector3(q[0], q[1], q[2]);
          })),
          new THREE.LineDashedMaterial({ color: new THREE.Color(color), dashSize: 3, gapSize: 1.6, depthTest: false }),
        );
        loop.computeLineDistances();
        loop.raycast = () => {};
        loop.renderOrder = 999;
        shapesGroup.add(loop);
      }
    }

    buildCeilingPreviews();
    buildMarkers();
    buildConceptCards();
    buildGuides();
    buildLights();
    buildRoutes();
    buildPlaceholders();
    buildModelInstances();

    drawSelection();
    buildOverlay();
    buildEncounters();
    buildTriggerZones();
    buildWater();
    buildBatch5();
    buildPreview();
    // 自然光：所有受光网格都建好后按 sunlight 摆太阳 / 天光 / 曝光（uniform 则原样退回均匀受光）。
    applySunlight();
    buildAxisGizmoDom();
    if (!(opts && opts.keepCamera)) fitView();
    updateCamera();
  }

  function drawSelection() {
    disposeGroup(selectionGroup);
    if (!model) return;
    // 多选：每件各描一圈边（同 group 的构件只描一次，避免同一间房画好几遍）。
    if (selectionSet.length > 1) {
      const seen = new Set();
      for (const ref of selectionSet) {
        if (ref.type === 'route-node') {
          const node = routeNodeOf(ref.id);
          if (node) selectionGroup.add(routeNodeHighlightRing(routeNodeKindStyle(node.kind), routeNodeThree(node)));
          continue;
        }
        if (ref.type === 'route-edge') {
          const edge = routeEdgeOf(ref.id);
          if (edge) routeEdgeStroke(selectionGroup, edge, Math.max(0.08, routeNodeKindStyle(edge.kind).width3d * 1.1 + 0.08), 0.4);
          continue;
        }
        let aabb = null;
        if (ref.type === 'group') aabb = groupAabbOf(ref.id);
        else if (ref.type === 'shape') {
          const shape = model.shapes.find((s) => s.id === ref.id);
          aabb = shape ? (shape.group ? groupAabbOf(shape.group) : shape.aabb) : null;
        } else if (ref.type === 'marker') {
          const marker = (model.markers || []).find((n) => n.id === ref.id) || null;
          aabb = marker ? [marker.pos[0], marker.pos[0], marker.pos[1], marker.pos[1], marker.pos[2], marker.pos[2]] : null;
        } else if (ref.type === 'water') {
          const body = (model.waterBodies || []).find((item) => item.id === ref.id) || null;
          aabb = body ? waterBodyBox(body) : null;
        }
        if (!aabb) continue;
        const key = aabb.map((v) => Number(v).toFixed(2)).join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        const c = aabbToThree(aabb);
        const geom = new THREE.BoxGeometry(c[1] - c[0] + 0.06, c[3] - c[2] + 0.06, c[5] - c[4] + 0.06);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom), new THREE.LineBasicMaterial({ color: selectInk() }));
        edges.position.set((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
        edges.raycast = () => {};
        selectionGroup.add(edges);
      }
      return;
    }
    if (!selection) return;
    if (selection.type === 'marker') {
      const marker = (model.markers || []).find((m) => m.id === selection.id) || null;
      if (!marker) return;
      const c = designToThree(marker.pos);
      if (isMonsterMarker(marker)) {
        const h = bodySizeOf(marker).heightM;
        const wide = monsterFootprintOf(marker)[0];
        const geom = new THREE.BoxGeometry(wide + 0.18, h + 0.18, wide + 0.18);
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geom),
          new THREE.LineBasicMaterial({ color: selectInk() }),
        );
        const center = designToThree([marker.pos[0], marker.pos[1], marker.pos[2] + h / 2]);
        edges.position.set(center[0], center[1], center[2]);
        edges.raycast = () => {};
        selectionGroup.add(edges);
        return;
      }
      if (isTriggerSummon(marker)) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.62, 0.72, 28),
          new THREE.MeshBasicMaterial({ color: selectInk(), side: THREE.DoubleSide, depthWrite: false }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(c[0], c[1] + 0.06, c[2]);
        ring.raycast = () => {};
        selectionGroup.add(ring);
        return;
      }
      const geom = new THREE.SphereGeometry(0.6, 12, 8);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geom),
        new THREE.LineBasicMaterial({ color: selectInk() }),
      );
      edges.position.set(c[0], c[1] + 0.32, c[2]);
      edges.raycast = () => {};
      selectionGroup.add(edges);
      return;
    }
    if (selection.type === 'guide') {
      const guide = (model.guides || []).find((item) => item.id === selection.id) || null;
      if (!guide || !Array.isArray(guide.pos) || !guideVisible(guide)) return;
      const color = guideInk();
      const origin = designToThree(guide.pos);
      const oy = origin[1] + 0.95;
      // 子节点：总开关打开时 buildGuides 已经把全部引导的子节点画出来了，这里只补选中这一条。
      if (!guideChildrenOn) paintGuideChildren(selectionGroup, guide);
      // 引导 → 绑定路线节点（guide.nodeId）：一条连线 + 节点外圈 + 它的线段描边（不改路线本身颜色）；未绑定不画。
      const boundNode = guideBindingTargetThree(guide);
      if (boundNode) {
        const line = new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(origin[0], oy, origin[2]),
            new THREE.Vector3(boundNode[0], boundNode[1], boundNode[2]),
          ]),
          new THREE.LineBasicMaterial({ color: new THREE.Color(selectInk() || color), transparent: true, opacity: 0.95, depthTest: false }),
        );
        line.raycast = () => {};
        selectionGroup.add(line);
        const boundRec = routeNodeOf(guide.nodeId);
        const st = routeNodeKindStyle(boundRec ? boundRec.kind : 'main');
        const nodeRing = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.SphereGeometry(st.nodeRadius3d + 0.55, 10, 8)),
          new THREE.LineBasicMaterial({ color: selectInk() || color }),
        );
        nodeRing.position.set(boundNode[0], boundNode[1], boundNode[2]);
        nodeRing.raycast = () => {};
        selectionGroup.add(nodeRing);
        if (boundRec) {
          for (const edge of (model.routeEdges || [])) {
            if (!edge || (String(edge.a) !== String(guide.nodeId) && String(edge.b) !== String(guide.nodeId))) continue;
            const est = routeNodeKindStyle(edge.kind);
            routeEdgeStroke(selectionGroup, edge, est.width3d + 0.12, 0.26);
          }
        }
      }
      const ring = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.SphereGeometry(0.52, 8, 6)),
        new THREE.LineBasicMaterial({ color: selectInk() }),
      );
      ring.position.set(origin[0], oy, origin[2]);
      ring.raycast = () => {};
      selectionGroup.add(ring);
      return;
    }
    if (selection.type === 'route-node') {
      const node = routeNodeOf(selection.id);
      if (!node) return;
      const st = routeNodeKindStyle(node.kind);
      selectionGroup.add(routeNodeHighlightRing(st, routeNodeThree(node)));
      return;
    }
    if (selection.type === 'route-edge') {
      const edge = routeEdgeOf(selection.id);
      if (!edge) return;
      const st = routeNodeKindStyle(edge.kind);
      routeEdgeStroke(selectionGroup, edge, Math.max(0.08, st.width3d * 1.1 + 0.08), 0.45);
      return;
    }
    if (selection.type === 'water') {
      const body = (model.waterBodies || []).find((item) => item.id === selection.id) || null;
      const aabb = body ? waterBodyBox(body) : null;
      if (!aabb) return;
      const c = aabbToThree(aabb);
      const geom = new THREE.BoxGeometry(Math.max(0.1, c[1] - c[0] + 0.06), Math.max(0.1, c[3] - c[2] + 0.06), Math.max(0.1, c[5] - c[4] + 0.06));
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom), new THREE.LineBasicMaterial({ color: selectInk() }));
      edges.position.set((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
      edges.raycast = () => {};
      selectionGroup.add(edges);
      return;
    }
    if (selection.type !== 'shape') return;
    const shape = model.shapes.find((s) => s.id === selection.id);
    // 山体（3b-2）：选中时用虚线画出区域边界（polygon 在底面标高上），参照预览虚线那套（LineLoop + 虚线材质）。
    // 下面照旧再给一圈 AABB 描边 —— 「整体在哪」与「正在编辑的边界」两个参照都有。
    if (shape && shape.kind === 'mountain' && Array.isArray(shape.polygon) && shape.polygon.length >= 3) {
      const baseZ = Number(Array.isArray(shape.aabb) ? shape.aabb[4] : 0) || 0;
      const boundary = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(shape.polygon.map((pt) => {
          const q = designToThree([Number(pt[0]), Number(pt[1]), baseZ + 0.02]);
          return new THREE.Vector3(q[0], q[1], q[2]);
        })),
        new THREE.LineDashedMaterial({ color: new THREE.Color(selectInk()), dashSize: 1.2, gapSize: 0.8, depthTest: false }),
      );
      boundary.computeLineDistances();
      boundary.raycast = () => {};
      boundary.renderOrder = 998;
      selectionGroup.add(boundary);
    }
    // 转过角度的构件：选中描边按它自己的朝向画（世界 AABB 会显得又大又歪）。
    if (shape && shape.obb) {
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(obbGeometry(shape.obb)),
        new THREE.LineBasicMaterial({ color: selectInk() }),
      );
      edges.raycast = () => {};
      selectionGroup.add(edges);
      return;
    }
    const aabb = shape ? (shape.group ? groupAabbOf(shape.group) : shape.aabb) : null;
    if (!aabb) return;
    const c = aabbToThree(aabb);
    const geom = new THREE.BoxGeometry(c[1] - c[0] + 0.06, c[3] - c[2] + 0.06, c[5] - c[4] + 0.06);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom), new THREE.LineBasicMaterial({ color: selectInk() }));
    edges.position.set((c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2);
    edges.raycast = () => {};
    selectionGroup.add(edges);
  }

  function fitView() {
    if (!model) return;
    const b = model.bounds;
    const dx = Math.max(b[1] - b[0], 8);
    const dy = Math.max(b[3] - b[2], 8);
    const dz = Math.max(b[5] - b[4], 4);
    const diagonal = Math.hypot(dx, dy, dz);
    // 尺寸补偿改过 fov：适配前先复位基准视场角，否则算出来的距离会越算越偏。
    camera.fov = BASE_FOV;
    const fov = THREE.MathUtils.degToRad(camera.fov);
    cam.distance = (diagonal / (2 * Math.tan(fov / 2))) * 0.92 + 4;
    const center = aabbCenter([b[0], b[1], b[2], b[3], b[4], b[5]]);
    const c = designToThree(center);
    target.set(c[0], Math.max(1, c[1]), c[2]);
    // 适配之后以当前可见高度为准：updateCamera 不该把这次 fit 当成分辨率变化再补一次距离。
    // 隐藏时（拿不到可见尺寸）记 0 —— 恢复可见后第一次重排按「重新适配」生效，不再补偿。
    const [fw, fh] = sizeOf();
    const visible = fw > 1.5 && fh > 1.5;
    // 重新适配按「现在这块画布」算：右栏的宽度补偿清零（否则取景中心会偏到画布外）。
    frameW = visible ? fw : 0;
    lastH = visible ? fh : 0;
    updateCamera();
  }

  /** 当前楼层条选中态下「看得见的全部内容」的设计口径 AABB：白盒构件 + 当前显示的概括图参考面。
   *  levelFilter >= 0 只取该层；< 0（全部 / 总览）取所有层。没有内容返回 null。 */
  function contentBoundsForLevel() {
    if (!model) return null;
    const boxes = [];
    for (const shape of model.shapes) {
      if (levelFilter >= 0 && shape.levelIndex !== levelFilter) continue;
      if (Array.isArray(shape.aabb) && shape.aabb.length === 6) boxes.push(shape.aabb);
    }
    if (overlayVisible) {
      for (const item of overlayItems) {
        if (!item || item.kind === 'marker') continue;   // 与 buildOverlay 同款剔除
        if (!((item.x1 - item.x0) > 0.05) || !((item.y1 - item.y0) > 0.05)) continue;
        const z = levelZ(item.floorNo);
        boxes.push([item.x0, item.x1, item.y0, item.y1, z, z + 0.02]);
      }
    }
    return boxes.length ? unionAabb(boxes) : null;
  }

  /** 恢复默认视角：斜 37° / 方位 135°，把当前选中层的全部内容装进画面。无内容返回 false（相机一点不动）。 */
  function resetDefaultView() {
    const box = contentBoundsForLevel();
    if (!box) return false;
    // 尺寸补偿改过 fov：适配前必须先复位基准视场角（同 fitView 的口径）。
    camera.fov = BASE_FOV;
    cam.yaw = DEFAULT_YAW;
    cam.pitch = DEFAULT_PITCH;
    // 精确中心：不夹 y —— 夹了就不是「刚好装下」。
    const c = designToThree(aabbCenter(box));
    target.set(c[0], c[1], c[2]);
    const [w, h] = sizeOf();
    const visible = w > 1.5 && h > 1.5;
    const aspect = visible ? w / h : 1;
    // 同 fitView：默认视角按现在这块画布适配，右栏的宽度补偿清零。
    frameW = visible ? w : 0;
    lastH = visible ? h : 0;
    cam.distance = fitDistanceForBox(aabbToThree(box), {
      yaw: cam.yaw, pitch: cam.pitch, fovDeg: BASE_FOV, aspect,
    });
    updateCamera();
    return true;
  }

  // ---- 交互 ----
  const raycaster = new THREE.Raycaster();
  // 触发盒线框靠 Line 拾取：场景单位是**米**（designToThree 不缩放），默认容差 1 m 太粗、
  // 会把盒内都吸走；放到 0.25 m 刚好抓得住边框又不挡盒里的构件 / 标记。
  raycaster.params.Line.threshold = 0.25;
  const ndc = new THREE.Vector2();
  let pointer = null;
  let drag = null;
  /** 键盘移动速度倍率（默认 1）：只作用于 tick() 的键盘移动，不影响平移与拖动。 */
  let speedScale = SPEED_DEFAULT;
  /** 右键是否按住：按住时滚轮调速度、不缩放。 */
  let rightHeld = false;
  /** 左键按在空白处的待定手势：位移超过 4px 才转平移，没超过就松手 = 取消选中。 */
  let emptyPress = null;
  /** Shift + 左键按在构件上的待定手势：没拖动就松手 = 加选 / 减选（PLAN §10.3.4）；
   *  拖过 4px 才转成「只改高度」的 lift，老手感不变。 */
  let shiftTap = null;
  /** 上一次在 3D 里点选命中的点：右栏展开后用它判断「选中的东西是不是被挡住了」。 */
  let lastPick = null;
  /** 网状路线工具状态（main 用 setRouteTool 推；只影响视图交互与光标）：{ active, mode, kind, fromNodeId }。 */
  let routeTool = { active: false, mode: '', kind: 'main', fromNodeId: '' };
  /** 正在按住的路线节点手势：{ nodeId, sx, sy, started }（拖过 3px 才 start，松手 end，Esc / 右键 cancel）。 */
  let routeNodeDrag = null;

  /** 光标口径：量尺 / 武装工具 / 路线工具（放置、连线）都显示十字。 */
  function applyCursor() {
    const cross = Boolean(measure) || Boolean(tool) || Boolean(routeTool.active && routeTool.mode);
    renderer.domElement.style.cursor = cross ? 'crosshair' : '';
  }

  /** 把射线按指针位置摆好（与 pickAt 同一口径）。 */
  function aimRay(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
  }

  /** 路线命中体：指针直接压在节点命中球 / 线段命中管上时给 { type, id }，否则 null；节点优先于线段。 */
  function routeHitAt(event) {
    if (!routeHitMeshes.length) return null;
    aimRay(event);
    const hits = raycaster.intersectObjects(routeHitMeshes, false);
    let edgeRef = null;
    for (const hit of hits) {
      const ref = hit.object && hit.object.userData ? hit.object.userData.ref : null;
      if (!ref) continue;
      if (ref.type === 'route-node') return { type: 'route-node', id: String(ref.id) };
      if (ref.type === 'route-edge' && !edgeRef) edgeRef = { type: 'route-edge', id: String(ref.id) };
    }
    return edgeRef;
  }

  /** 路线落点（3D）：点哪面贴哪面 —— 取射线命中的那个面的设计坐标 [x, y, z]；没命中面退回 0 平面。 */
  function routePointerPos(event) {
    if (!model) return null;
    aimRay(event);
    const hits = raycaster.intersectObjects(meshes, false);
    for (const hit of hits) {
      const ud = hit.object && hit.object.userData ? hit.object.userData : {};
      if (ud.routeHit) continue;   // 路线命中体只是点选范围，不是「面」
      if (!hit.point) continue;
      const d = threeToDesign([hit.point.x, hit.point.y, hit.point.z]);
      if (Number.isFinite(d[0]) && Number.isFinite(d[1]) && Number.isFinite(d[2])) return [d[0], d[1], d[2]];
    }
    const flat = designPointFromGround(event, 0);
    return flat ? [flat[0], flat[1], 0] : null;
  }

  function routeModsOf(event) {
    return { shift: Boolean(event.shiftKey), ctrl: Boolean(event.ctrlKey), alt: Boolean(event.altKey) };
  }

  /** 取消正在进行的路线节点拖动（Esc / 右键 / 失焦）：给 main 发 cancel，位置不落盘。 */
  function cancelRouteNodeDrag() {
    if (!routeNodeDrag) return false;
    const gesture = routeNodeDrag;
    routeNodeDrag = null;
    if (gesture.started && callbacks.onRouteNodeDrag) callbacks.onRouteNodeDrag(gesture.nodeId, 'cancel', null);
    return true;
  }

  /** 选中对象在 3D 里的包围盒（设计口径）：构件按所属组取整组；区域 / 标记在 3D 里没有实体。 */
  function selectionAabb() {
    if (!selection || !model) return null;
    if (selection.type === 'group') return groupAabbOf(selection.id);
    if (selection.type !== 'shape') return null;
    const shape = model.shapes.find((s) => s.id === selection.id) || null;
    if (!shape) return null;
    return shape.group ? groupAabbOf(shape.group) : shape.aabb;
  }

  /** 判「被挡住」用哪个点：点选就用鼠标命中的那个点（长墙也只认你点的地方），否则用包围盒中心。 */
  function revealPoint() {
    if (!selection) return null;
    if (lastPick && lastPick.point && lastPick.ref
      && lastPick.ref.type === selection.type && lastPick.ref.id === selection.id) {
      return lastPick.point;
    }
    const box = selectionAabb();
    if (!box) return null;
    const c = designToThree(aabbCenter(box));
    return new THREE.Vector3(c[0], c[1], c[2]);
  }

  /** 右栏展开后，选中的东西可能正好被挤到右栏底下：补一次最小横移把它带回可见范围。
   *  只做横向（右栏只改画布宽度），纵向一点不动。返回是否真的动过。 */
  function revealSelection(w, h) {
    if (!selection || !model || !(w > 1.5 && h > 1.5)) return false;
    const point = revealPoint();
    if (!point) return false;
    const proj = point.clone().project(camera);
    if (!Number.isFinite(proj.x) || !Number.isFinite(proj.z) || proj.z > 1 || proj.z < -1) return false;
    const x = (proj.x * 0.5 + 0.5) * w;
    const dx = minimalRevealShift(x, w);
    if (!dx) return false;
    // 相机沿自身右方向横移：深度 depth 处的点走 −K·a/depth 像素，反解出 a。
    const forward = new THREE.Vector3().subVectors(target, camera.position);
    if (!(forward.lengthSq() > 1e-12)) return false;
    forward.normalize();
    const depth = new THREE.Vector3().subVectors(point, camera.position).dot(forward);
    const shift = revealPanDistance(dx, depth, h, camera.fov);
    if (!shift) return false;
    target.addScaledVector(camBasis().right, shift);
    updateCamera();
    return true;
  }

  /** 新建东西之后的收尾（不重新取景、不改距离 / 朝向）：只在选中件整个跑出画面时补一次最小平移。
   *  在画面里就一点都不动 —— 「建完工具画面跳一下」原来是建完又 setModel + fitView 一次。 */
  function reveal() {
    if (!selection || !model) return false;
    const [w, h] = sizeOf();
    if (!(w > 1.5 && h > 1.5)) return false;
    const point = revealPoint();
    if (!point) return false;
    const proj = point.clone().project(camera);
    if (!Number.isFinite(proj.x) || !Number.isFinite(proj.y) || proj.z > 1 || proj.z < -1) return false;
    const dx = minimalRevealShift((proj.x * 0.5 + 0.5) * w, w);
    const dy = minimalRevealShift((0.5 - proj.y * 0.5) * h, h);
    if (!dx && !dy) return false;
    const forward = new THREE.Vector3().subVectors(target, camera.position);
    if (!(forward.lengthSq() > 1e-12)) return false;
    forward.normalize();
    const depth = new THREE.Vector3().subVectors(point, camera.position).dot(forward);
    if (!(depth > 1e-6) || !(pixelsPerUnit(h, camera.fov) > 0)) return false;
    const basis = camBasis();
    // 横移：像素位移 = −K·a/depth；竖移：相机往上挪，画面上点往下走（同 K，符号相反）。
    target.addScaledVector(basis.right, revealPanDistance(dx, depth, h, camera.fov));
    target.addScaledVector(basis.up, -revealPanDistance(dy, depth, h, camera.fov));
    updateCamera();
    return true;
  }

  /** 3D 点选统一入口（返回最近的一个可拾取构件）。 */
  function pickAt(event) { return pickAtAccepting(event, null); }

  /** 带筛选的点选：剔除起草时只要墙 / 栏杆，别的构件（含剔除自身的薄片）跳过。 */
  function pickAtAccepting(event, accept = null) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(meshes, false);
    // 路线命中体：节点优先于线段（线段命中管近一点也让位给节点命中球）。
    const hasRouteNode = hits.some((hit) => {
      const ref = hit.object.userData && hit.object.userData.ref;
      return Boolean(ref && ref.type === 'route-node' && !(accept && !accept(ref, hit.object)));
    });
    for (const hit of hits) {
      const ref = hit.object.userData && hit.object.userData.ref;
      if (ref && accept && !accept(ref, hit.object)) continue;
      if (hasRouteNode && ref && ref.type === 'route-edge') continue;
      // point 给 Shift 拖高定位竖直平面用（OBB 网格没有 position，只能靠命中点）。
      if (ref) return { ref, object: hit.object, point: hit.point.clone() };
    }
    return null;
  }

  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const tmpVec = new THREE.Vector3();

  function groundPoint(event, height) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const plane = groundPlane.clone();
    plane.constant = -height;
    const hit = raycaster.ray.intersectPlane(plane, tmpVec);
    return hit ? [hit.x, hit.z] : null;
  }

  function designPointFromGround(event, height) {
    const hit = groundPoint(event, height);
    // groundPoint 返回 [three X, three Z]；three X = 设计 X、three Z = -设计 Y。
    if (!hit) return null;
    const d = threeToDesign([hit[0], height, hit[1]]);
    return [d[0], d[1]];
  }

  /** 草稿的起点绝对高度；没点中构件（baseZ = null）时返回 null。 */
  function draftBaseZ(draft) {
    const raw = draft && draft.baseZ;
    return raw == null || !Number.isFinite(Number(raw)) ? null : Number(raw);
  }

  /** 起草时鼠标投到哪个水平面：起点带出来的绝对高度 + 这一点的累计爬升（没起手就是工具层高）。 */
  function draftPlaneZ() {
    if (!pathDraft) return toolZ;
    const base = draftBaseZ(pathDraft);
    const last = pathDraft.points[pathDraft.points.length - 1];
    const rise = last && Number.isFinite(Number(last[2])) ? Number(last[2]) : 0;
    return (base == null ? toolZ : base) + rise;
  }

  /**
   * 房间类型的初始点击：3D 真正点中的那一件 → 命中点；基础高度 = 点中能站的面 → 选中层 → 1F。
   * 点空时 point = null，位置由调用方按基础高度那个平面反推。
   */
  function roomStartInfo(event) {
    const hit = model ? pickAt(event) : null;
    let point = null;
    if (hit && hit.ref && hit.ref.type === 'shape' && hit.point) {
      const d = threeToDesign([hit.point.x, hit.point.y, hit.point.z]);
      if (Number.isFinite(d[0]) && Number.isFinite(d[1])) point = [d[0], d[1]];
    }
    const out = roomBaseZ({
      shapes: (model && model.shapes) || [],
      levels: (model && model.levels) || [],
      levelIndex: levelFilter,
      point: point ? { x: point[0], y: point[1] } : null,
    });
    return { z: out.z, point };
  }

  /**
   * 第一点点中的那件给出的起点高度（绝对 z）+ 命中点的平面落点；不算 / 没点中就 null。
   * 通道 / 桥 / 断桥 / 楼梯按这个定（TAB 切「仅以地面 / 以任意组件判断高度」），其它折线工具一律 null。
   * 3D 取的是「鼠标真正点中的那一件」：点平台顶就从平台顶起，位置也用命中点（不用层平面反推）。
   */
  function draftStartZ(event) {
    if (!model || !tool || !(isSpanTool(tool) || tool.id === 'stair')) return null;
    const hit = pickAt(event);
    if (!hit || !hit.ref || hit.ref.type !== 'shape') return null;
    const shape = model.shapes.find((item) => item.id === hit.ref.id);
    if (!shape) return null;
    const p = hit.point ? threeToDesign([hit.point.x, hit.point.y, hit.point.z]) : null;
    const out = shapeStartHeight(shape, tool.startHeightMode, p ? { x: p[0], y: p[1] } : null);
    if (!out) return null;
    return { z: out.z, point: p ? [p[0], p[1]] : null };
  }

  /**
   * 楼梯终点落在「被地板剔除挖出的洞口」上：射线穿过洞口、打在平台顶面那个水平面上，
   * 落点在剔除矩形里 → 取该平台的顶面标高（与平台齐平）。只认比已经点中的面更高的洞口。
   */
  function stairCutFaceHit(event, minZ = null) {
    if (!model || !tool || tool.id !== 'stair') return null;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    let best = null;
    for (const cut of model.tools || []) {
      if (!cut || cut.type !== 'cut' || !isFloorCutTool(cut)) continue;
      const z = Number(cut.center && cut.center[2]);
      if (!Number.isFinite(z)) continue;
      if (minZ != null && z <= minZ + 0.02) continue;
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -z);
      const p = raycaster.ray.intersectPlane(plane, tmpVec);
      if (!p) continue;
      const d = threeToDesign([p.x, p.y, p.z]);
      if (!floorCutContainsPlanPoint(cut, d[0], d[1])) continue;
      if (!best || z > best.z) best = { point: [d[0], d[1]], z };
    }
    return best;
  }

  /**
   * 楼梯（2026-12-17）：3D 里鼠标点中一个「能站的面」→ 面上的设计 XY + 面顶高度（终点对高用）。
   * 平台被地板剔除挖了洞时，点洞里也认那块平台的顶面（不会掉到洞里更低的构件 / 地上）。
   * 点空 / 点到的不是能站的面 → null；调用方退回草稿平面投影，不给对高目标。
   */
  function stairFaceHit(event) {
    if (!model || !tool || tool.id !== 'stair') return null;
    const hit = pickAt(event);
    let surfaceHit = null;
    if (hit && hit.ref && hit.ref.type === 'shape' && hit.point) {
      const shape = model.shapes.find((item) => item.id === hit.ref.id);
      if (shape) {
        const p = threeToDesign([hit.point.x, hit.point.y, hit.point.z]);
        const surface = shapeStartHeight(shape, tool.startHeightMode, [p[0], p[1]]);
        if (surface) surfaceHit = { point: [p[0], p[1]], z: surface.z };
      }
    }
    const cutHit = stairCutFaceHit(event, surfaceHit ? surfaceHit.z : null);
    if (cutHit && (!surfaceHit || cutHit.z > surfaceHit.z + 0.02)) return cutHit;
    return surfaceHit;
  }

  /** 真正点中的那件属于哪件宿主（房间 / 平台）：新建端点联通时优先连它。 */
  function draftLinkHost(event) {
    if (!model) return '';
    const hit = pickAt(event);
    if (!hit || !hit.ref || hit.ref.type !== 'shape') return '';
    const shape = model.shapes.find((item) => item.id === hit.ref.id);
    const toolId = shape && shape.tool ? String(shape.tool) : '';
    if (!toolId) return '';
    const host = (model.tools || []).find((item) => item.id === toolId);
    return host && isLinkHost(host) ? toolId : '';
  }

  /** 悬停读数：命中构件 → 命中点的设计坐标；否则当前工具平面上的点（未武装 = 0 平面）。 */
  function hoverDesignPoint(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(meshes, false);
    for (const hit of hits) {
      if (!(hit.object.userData && hit.object.userData.ref)) continue;
      const d = threeToDesign([hit.point.x, hit.point.y, hit.point.z]);
      return [d[0], d[1], d[2]];
    }
    const flat = designPointFromGround(event, tool ? draftPlaneZ() : 0);
    return flat ? [flat[0], flat[1], tool ? draftPlaneZ() : 0] : null;
  }

  /** 空闲态（没拖动 / 没起草 / 没拖框）才报坐标：只改读数，不 rebuild / 不 render / 不 fitView。 */
  function emitHover(event) {
    if (!model) return;
    const hoverHit = pickAt(event);
    const hoverRef = hoverHit && hoverHit.ref;
    const hoverKey = hoverRef && ['marker', 'guide', 'encounter', 'trigger-zone', 'proto', 'water', 'route-node'].includes(hoverRef.type)
      ? (hoverRef.type + ':' + hoverRef.id) : '';
    if (hoverKey !== hoverContentKey) {
      hoverContentKey = hoverKey;
      repositionContentLabels();
    }
    if (!callbacks.onHover) return;
    const pos = hoverDesignPoint(event);
    if (pos) callbacks.onHover(pos);
  }

  /** Shift 拖高的竖直平面：过构件、法线 = 相机视线在水平面的投影（退化时用相机右向量）。 */
  function liftPlaneAt(point) {
    const dir = new THREE.Vector3().subVectors(target, camera.position);
    dir.y = 0;
    if (dir.lengthSq() < 1e-8) dir.copy(camBasis().right);
    if (dir.lengthSq() < 1e-8) return null;
    dir.normalize();
    return new THREE.Plane(dir, -dir.dot(point));
  }

  /** 射线与该竖直平面的交点高度（three Y = 设计 Z）。 */
  function rayPlaneY(event, plane) {
    if (!plane) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.ray.intersectPlane(plane, tmpVec);
    return hit ? hit.y : null;
  }

  function finishPath() {
    if (!pathDraft) return false;
    // 第三分量是相对起点的累计爬升，交给主控再叠加统一基准面 z（TASK-036 §6.1）。
    const points = pathDraft.points.map((p) => [p[0], p[1], Number.isFinite(Number(p[2])) ? Number(p[2]) : 0]);
    // 起点高度：第一点点中的构件给的绝对 z（没点中 = null，主控照老规矩用这一层地面）。
    const rawStart = pathDraft.baseZ;
    const startZ = rawStart == null || !Number.isFinite(Number(rawStart)) ? null : Number(rawStart);
    const startHost = pathDraft.startHost || '';
    const endHost = pathDraft.endHost || '';
    // 楼梯：最后点中的那个能站面的绝对高度（用于终点对高；没点中面 = null，按步长算）。
    const rawEnd = pathDraft.endZ;
    const endZ = tool && tool.id === 'stair' && rawEnd != null && Number.isFinite(Number(rawEnd))
      ? Number(rawEnd) : null;
    pathDraft = null;
    buildPreview();
    updateCamera();
    if (points.length < 2) return false;
    const direction = Math.abs(points[1][0] - points[0][0]) >= Math.abs(points[1][1] - points[0][1]) ? 'x' : 'y';
    if (callbacks.onCreate) callbacks.onCreate({ tool: tool ? tool.id : 'corridor', path: points, direction, click: false, startZ, startHost, endHost, endZ });
    return true;
  }

  function cancelPath() {
    if (!pathDraft) return false;
    pathDraft = null;
    buildPreview();
    updateCamera();
    return true;
  }

  renderer.domElement.addEventListener('dblclick', (event) => {
    if (!tool || !tool.path || !pathDraft) return;
    event.preventDefault();
    finishPath();
  });

  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (!model) return;
    renderer.domElement.setPointerCapture(event.pointerId);
    // 量尺模式：左键落一个量点（右键仍摇镜）。量尺优先于工具武装，避免误建构件。
    if (measure && measure.on && event.button === 0) {
      const point = measurePointAt3d(event, Boolean(event.shiftKey));
      if (point && callbacks.onMeasurePoint) callbacks.onMeasurePoint(point);
      measureHover = null;
      updateMeasureGeometry();
      repositionMeasure();
      return;
    }
    // 网状路线工具（放置 / 连线，或按住 Ctrl / Alt 临时落点）：本次按下只报路线指针，不选、不拖、不框选、不建形。
    if (event.button === 0 && routeTool.active
      && (routeTool.mode !== '' || event.ctrlKey || event.altKey)) {
      if (callbacks.onRoutePointer) {
        callbacks.onRoutePointer({
          pos: routePointerPos(event),
          hitRef: routeHitAt(event),
          mods: routeModsOf(event),
        });
      }
      return;
    }
    // 工具武装：左键在“当前层”水平面上拖框；右键一律摇动视角（Shift 只给折线锁正交）。
    if (tool && event.button === 0) {
      if (tool.id === 'cut') {
        // 剔除：点中的可以是墙 / 栏杆（竖向矩形），也可以是房间 / 平台的地板 / 装饰·平台的台板（水平矩形）；
        // 剔除自己的薄片不参与起草。
        const hit = pickAtAccepting(event, (ref) => {
          if (!ref || ref.type !== 'shape') return false;
          const sh = model.shapes.find((item) => item.id === ref.id) || null;
          return Boolean(sh && cutTargetFromShape(sh, model.tools || []));
        });
        const shape = hit ? model.shapes.find((item) => item.id === hit.ref.id) || null : null;
        const target = shape ? cutTargetFromShape(shape, model.tools || []) : null;
        if (!target || !(target.length >= CUT_MIN_SIZE)) {
          if (callbacks.onCutMiss) callbacks.onCutMiss();
          return;
        }
        const floorCut = target.plane === 'floor';
        const mountainCut = target.plane === 'mountain';
        const span = (floorCut || mountainCut) ? target.depth : target.height;
        if (!(span >= CUT_MIN_SIZE)) {
          if (callbacks.onCutMiss) callbacks.onCutMiss();
          return;
        }
        const p = hit.point ? threeToDesign([hit.point.x, hit.point.y, hit.point.z]) : null;
        if (!p) return;
        const rad = (Number(target.yaw) || 0) * Math.PI / 180;
        const ux = Math.cos(rad);
        const uy = Math.sin(rad);
        if (mountainCut) {
          // 山体缺口（3b-3a）：在山体底面（z0）的水平面里拖矩形（u = X、v = Y）；独立分支。
          const along = clampN(p[0] - target.center[0], -target.length / 2, target.length / 2);
          const across = clampN(p[1] - target.center[1], -target.depth / 2, target.depth / 2);
          cutCreate = {
            target,
            startAlong: along, curAlong: along,
            startUp: across, curUp: across,
            sx: event.clientX, sy: event.clientY,
            plane: planeOfFloorCut(target.z0),
          };
          buildPreview();
          updateCamera();
          return;
        }
        if (floorCut) {
          const vx = -uy;
          const vy = ux;
          const along = clampN((p[0] - target.center[0]) * ux + (p[1] - target.center[1]) * uy,
            -target.length / 2, target.length / 2);
          const across = clampN((p[0] - target.center[0]) * vx + (p[1] - target.center[1]) * vy,
            -target.depth / 2, target.depth / 2);
          cutCreate = {
            target,
            startAlong: along, curAlong: along,
            startUp: across, curUp: across,
            sx: event.clientX, sy: event.clientY,
            plane: planeOfFloorCut(target.z1),
          };
          buildPreview();
          updateCamera();
          return;
        }
        const zc = (Number(target.z0) + Number(target.z1)) / 2;
        const halfH = Math.max(0.01, (Number(target.z1) - Number(target.z0)) / 2);
        const along = clampN((p[0] - target.center[0]) * ux + (p[1] - target.center[1]) * uy,
          -target.length / 2, target.length / 2);
        const up = clampN(p[2] - zc, -halfH, halfH);
        cutCreate = {
          target,
          startAlong: along, curAlong: along,
          startUp: up, curUp: up,
          sx: event.clientX, sy: event.clientY,
          plane: planeOfCut([target.center[0], target.center[1], zc], target.yaw),
        };
        buildPreview();
        updateCamera();
        return;
      }
      // 房间类型：基础高度按「初始点击位置」定（点中能站的面 → 选中层 → 1F），拖框 / 起草都画在那个高度上。
      const roomtype = isRoomTypeTool(tool.id);
      if (tool.path) {
        // 落点前先把正在输入的起草期坡度提交掉：新点会换掉输入框的 key，不先提交就丢值。
        const activeSlope = document.activeElement;
        if (activeSlope && activeSlope.classList && activeSlope.classList.contains('v3-slope-input')) activeSlope.blur();
        // 折线工具（通道 / 桥 / 自定义房间）方向自由走，Shift 临时锁正交；自定义房间允许任意角度。
        const lockOrtho = Boolean(event.shiftKey);
        if (!pathDraft) {
          // 起点高度：通道 / 桥 = 第一点点中的构件顶面（TAB 切「仅地面 / 任意组件」）；点空 / 不认就是 null。
          // 房间类型 = 初始点击位置的能站面 → 选中层 → 1F（固定只认能站的面，不跟 TAB）。
          // 点中的时候位置也用命中点（3D 里按层平面反推会偏）。
          const info = roomtype ? roomStartInfo(event) : null;
          const hitStart = roomtype ? null : draftStartZ(event);
          const baseZ = info ? info.z : (hitStart ? hitStart.z : null);
          // 房间类型点空：第一点落在基础高度那个平面上（不是工具层高，透视下要按真正的高度反推 XY）。
          const planePoint = roomtype ? designPointFromGround(event, baseZ) : null;
          const raw = (info && info.point) || (hitStart && hitStart.point) || planePoint
            || designPointFromGround(event, toolZ);
          if (!raw) return;
          const first = draftPoint(raw, null, 0.1, lockOrtho);
          pathDraft = {
            points: [[first[0], first[1], 0]],
            hover: first,
            baseZ,
            startHost: draftLinkHost(event),
            endHost: '',
            endZ: null,
          };
        } else if (event.detail >= 2) {
          finishPath();
          return;
        } else {
          // 折线起草中：鼠标投在草稿那一层（起点高度 + 累计爬升）。
          // 楼梯优先认 3D 里真正点中的「能站的面」：位置用面上的点；最后一点的面高 = 终点对高目标。
          const stairFace = stairFaceHit(event);
          const start = designPointFromGround(event, draftPlaneZ());
          const stairAt = stairFace ? stairFace.point : start;
          if (!stairAt) return;
          const prev = pathDraft.points[pathDraft.points.length - 1];
          let next;
          if (stairFace) next = draftPoint(stairFace.point, prev, 0.1, lockOrtho);
          else next = draftPoint(start, prev, 0.1, lockOrtho);
          const prevRise = Number.isFinite(Number(prev[2])) ? Number(prev[2]) : 0;
          // 楼梯（2026-12-17 晚）：多段；下一段只吸附到直行 / 左 90° / 右 90° / 折返 180°（直行延长上一段）。
          let mergeLast = false;
          if (tool && tool.id === 'stair' && pathDraft.points.length >= 2) {
            const snapped = snapStairNextPoint(pathDraft.points, [stairAt[0], stairAt[1]]);
            if (snapped) { next = snapped.point; mergeLast = snapped.merge; }
          }
          const moved = Math.hypot(next[0] - prev[0], next[1] - prev[1]) > 1e-4;
          if (moved && mergeLast) {
            pathDraft.points[pathDraft.points.length - 1] = [next[0], next[1], prevRise];
            pathDraft.endHost = draftLinkHost(event);
            if (tool && tool.id === 'stair') pathDraft.endZ = stairFace ? stairFace.z : null;
          } else if (moved) {
            pathDraft.points.push([next[0], next[1], prevRise]);
            pathDraft.endHost = draftLinkHost(event);
            if (tool && tool.id === 'stair') pathDraft.endZ = stairFace ? stairFace.z : null;
          }
          pathDraft.hover = next;
        }
        buildPreview();
        updateCamera();
        return;
      }
      if (roomtype) {
        // 拖框：起点 = 初始点击位置（命中点优先），拖框平面与预览都按新建后的基础高度。
        const info = roomStartInfo(event);
        const start = info.point || designPointFromGround(event, info.z) || designPointFromGround(event, toolZ);
        if (!start) return;
        createDrag = {
          start, cur: start, sx: event.clientX, sy: event.clientY,
          planeZ: info.z, baseZ: info.z,
        };
      } else {
        const start = designPointFromGround(event, toolZ);
        if (!start) return;
        createDrag = { start, cur: start, sx: event.clientX, sy: event.clientY };
      }
      buildPreview();
      updateCamera();
      return;
    }
    if (event.button === 2) {
      if (cancelRouteNodeDrag()) return;   // 右键中断节点拖动（给 main 发 cancel，不摇镜）
      if (routeTool.active && routeTool.mode !== '') {
        if (callbacks.onRouteCancel) callbacks.onRouteCancel();
        return;
      }
      rightHeld = true;
      drag = { type: 'orbit', x: event.clientX, y: event.clientY, yaw: cam.yaw, pitch: cam.pitch };
      return;
    }
    if (event.button !== 0) return;
    const hit = pickAt(event);
    if (hit) {
      // 先记命中点再选：选中会同步展开右栏（画布变窄），补最小横移时要用这个点判断挡没挡住。
      lastPick = { ref: hit.ref, point: hit.point ? hit.point.clone() : null };
      const group = hit.object.userData.group || '';
      const dragRef = group ? { type: 'group', id: group } : hit.ref;
      const origin = hit.object.position.clone();
      if (event.shiftKey) {
        // Shift + 点 = 加选 / 减选（PLAN §10.3.4）。Shift + 按住拖动仍是只改高度，所以选中
        // 推迟到松手：拖过 4px 才转成 lift（与空白平移同一阈值），没拖就是点击。
        // 平面必须过命中点：OBB 网格的 position 恒为 (0,0,0)，用它会算错拖动灵敏度。
        // 路线节点 / 线段：Shift 只做轻点加选，不转 lift。
        const routeOnly = Boolean(hit.ref && (hit.ref.type === 'route-node' || hit.ref.type === 'route-edge'));
        shiftTap = {
          ref: hit.ref, x: event.clientX, y: event.clientY, dragRef, object: hit.object, origin,
          plane: liftPlaneAt(hit.point || origin), startY: origin.y, routeOnly,
        };
        return;
      }
      callbacks.onSelect(hit.ref, { x: event.clientX, y: event.clientY, add: false });
      // 网状路线节点：点选即选中，按住拖过 3px 开始拖动（位置由 main 按 onRouteNodeDrag 落盘）。
      if (hit.ref && hit.ref.type === 'route-node') {
        routeNodeDrag = { nodeId: String(hit.ref.id), sx: event.clientX, sy: event.clientY, started: false };
        return;
      }
      // 网状路线线段：只点选，不拖动。
      if (hit.ref && hit.ref.type === 'route-edge') return;
      const hitShape = hit.ref && hit.ref.type === 'shape'
        ? model.shapes.find((item) => item.id === hit.ref.id) || null
        : null;
      const cutRec = hitShape && hitShape.kind === 'cut' && hitShape.tool
        ? (model.tools || []).find((item) => item.id === hitShape.tool && item.type === 'cut') || null
        : null;
      if (cutRec) {
        // 剔除矩形按它自己的面拖动：墙面上沿墙左右 / 上下改位置与中心高度；
        // 地板上是在过顶面的水平面里平移（改 x / y）；山体缺口（3b-3a）同地板，在底面水平面里平移。
        const dragFrame = cutFrameOfRec(cutRec);
        const flatDrag = Boolean(dragFrame && dragFrame.plane === 'floor');
        const plane = flatDrag
          ? planeOfFloorCut(cutRec.center[2] + 0.04)
          : planeOfCut(cutRec.center, cutRec.yaw);
        const startPt = rayDesignOnPlane(event, plane);
        drag = {
          type: 'cutmove', ref: dragRef, plane,
          last: startPt, moved: false,
        };
        if (callbacks.onEditStart) callbacks.onEditStart(dragRef);
        return;
      }
      const start = groundPoint(event, 0);
      drag = { type: 'move', ref: dragRef, start, object: hit.object, origin, moved: false, total: [0, 0] };
      if (callbacks.onEditStart) callbacks.onEditStart(dragRef);
      return;
    }
    emptyPress = { x: event.clientX, y: event.clientY, target: target.clone() };
  });

  renderer.domElement.addEventListener('pointermove', (event) => {
    // 量尺模式：只更新吸附 / 橡皮筋与读数，不碰选择、拖动、摇镜。
    if (measure && measure.on && !drag && event.buttons !== 2) {
      const point = measurePointAt3d(event, Boolean(event.shiftKey));
      const prev = measureHover;
      measureHover = point;
      if (!prev || !point || prev.x !== point.x || prev.y !== point.y || prev.z !== point.z || prev.kind !== point.kind) {
        updateMeasureGeometry();
        repositionMeasure();
        if (callbacks.onMeasureHover) callbacks.onMeasureHover(point);
      }
      return;
    }
    // 路线节点拖动：拖过 3px 才 start，之后每次移动都报 move（位置取射线命中的面，不吸附）。
    if (routeNodeDrag) {
      if (!routeNodeDrag.started) {
        if (Math.hypot(event.clientX - routeNodeDrag.sx, event.clientY - routeNodeDrag.sy) <= 3) return;
        routeNodeDrag.started = true;
        if (callbacks.onRouteNodeDrag) callbacks.onRouteNodeDrag(routeNodeDrag.nodeId, 'start', null);
      }
      if (callbacks.onRouteNodeDrag) callbacks.onRouteNodeDrag(routeNodeDrag.nodeId, 'move', routePointerPos(event));
      return;
    }
    if (cutCreate) {
      const p = rayDesignOnPlane(event, cutCreate.plane);
      if (p) {
        const t = cutCreate.target;
        const rad = (Number(t.yaw) || 0) * Math.PI / 180;
        const ux = Math.cos(rad);
        const uy = Math.sin(rad);
        if (t.plane === 'mountain') {
          // 山体缺口：矩形在底面水平面里（u = X、v = Y），夹到山体 aabb 平面范围。
          cutCreate.curAlong = clampN(p[0] - t.center[0], -t.length / 2, t.length / 2);
          cutCreate.curUp = clampN(p[1] - t.center[1], -t.depth / 2, t.depth / 2);
          buildPreview();
          updateCamera();
          return;
        }
        if (t.plane === 'floor') {
          const vx = -uy;
          const vy = ux;
          cutCreate.curAlong = clampN((p[0] - t.center[0]) * ux + (p[1] - t.center[1]) * uy,
            -t.length / 2, t.length / 2);
          cutCreate.curUp = clampN((p[0] - t.center[0]) * vx + (p[1] - t.center[1]) * vy,
            -t.depth / 2, t.depth / 2);
          buildPreview();
          updateCamera();
          return;
        }
        const zc = (Number(t.z0) + Number(t.z1)) / 2;
        const halfH = Math.max(0.01, (Number(t.z1) - Number(t.z0)) / 2);
        cutCreate.curAlong = clampN((p[0] - t.center[0]) * ux + (p[1] - t.center[1]) * uy,
          -t.length / 2, t.length / 2);
        cutCreate.curUp = clampN(p[2] - zc, -halfH, halfH);
        buildPreview();
        updateCamera();
      }
      return;
    }
    if (drag && drag.type === 'cutmove') {
      const p = rayDesignOnPlane(event, drag.plane);
      if (!p || !drag.last) return;
      const step = [p[0] - drag.last[0], p[1] - drag.last[1], p[2] - drag.last[2]];
      if (Math.abs(step[0]) + Math.abs(step[1]) + Math.abs(step[2]) < 1e-6) return;
      drag.moved = true;
      const ok = callbacks.onMove(drag.ref, step);
      if (ok !== false) drag.last = p;
      return;
    }
    if (pathDraft) {
      const stairFace = stairFaceHit(event);
      const now = stairFace ? stairFace.point : designPointFromGround(event, draftPlaneZ());
      if (now) {
        const prev = pathDraft.points[pathDraft.points.length - 1];
        let hover = draftPoint(now, prev, 0.1, Boolean(event.shiftKey));
        if (tool && tool.id === 'stair' && pathDraft.points.length >= 2) {
          const snapped = snapStairNextPoint(pathDraft.points, [now[0], now[1]]);
          if (snapped) hover = [snapped.point[0], snapped.point[1], hover[2]];
        }
        // 楼梯悬停到高处的面：预览线跟着抬到那个面的高度（只是画面，不改草稿数据）。
        if (tool && tool.id === 'stair' && stairFace) {
          const base = draftBaseZ(pathDraft);
          hover = [hover[0], hover[1], stairFace.z - (base == null ? toolZ : base)];
        }
        pathDraft.hover = hover;
        buildPreview();
        updateCamera();
      }
      return;
    }
    if (createDrag) {
      // 房间类型按初始点击定下来的那个高度拖动（createDrag.planeZ）；其它工具还是当前层高。
      const plane = Number.isFinite(Number(createDrag.planeZ)) ? Number(createDrag.planeZ) : toolZ;
      const now = designPointFromGround(event, plane);
      if (now) {
        createDrag.cur = now;
        buildPreview();
        updateCamera();
      }
      return;
    }
    rightHeld = (event.buttons & 2) !== 0;
    if (shiftTap && !drag) {
      // 拖过 4px：Shift 拖动 = 只改高度（老手感），这只「点击」手势作废并转成 lift。
      if (Math.hypot(event.clientX - shiftTap.x, event.clientY - shiftTap.y) <= 4) return;
      const tap = shiftTap;
      shiftTap = null;
      if (tap.routeOnly) return;   // 路线节点 / 线段：Shift 只做轻点加选，不转 lift
      drag = {
        type: 'lift', ref: tap.dragRef, object: tap.object, origin: tap.origin, plane: tap.plane,
        start: tap.plane ? rayPlaneY(event, tap.plane) : null, startY: tap.startY, dz: 0, moved: false,
      };
      if (callbacks.onEditStart) callbacks.onEditStart(tap.dragRef);
    }
    if (emptyPress && !drag) {
      if (Math.hypot(event.clientX - emptyPress.x, event.clientY - emptyPress.y) > 4) {
        drag = { type: 'pan', x: emptyPress.x, y: emptyPress.y, target: emptyPress.target };
        emptyPress = null;
      } else {
        return;
      }
    }
    if (!drag) { emitHover(event); return; }
    if (drag.type === 'lift') {
      const y = rayPlaneY(event, drag.plane);
      if (y == null || drag.start == null) return;
      const dz = Math.round((y - drag.start) / 0.1) * 0.1;
      if (Math.abs(dz) > 1e-9) drag.moved = true;
      drag.dz = dz;
      drag.object.position.y = drag.startY + dz;
      updateCamera();
      return;
    }
    if (drag.type === 'orbit') {
      cam.yaw = drag.yaw - (event.clientX - drag.x) * 0.006;
      cam.pitch = Math.max(0.05, Math.min(1.45, drag.pitch + (event.clientY - drag.y) * 0.005));
      updateCamera();
      return;
    }
    if (drag.type === 'pan') {
      const scale = cam.distance * 0.0016;
      // 内容跟手：right 必须是真实相机右向量（worldUp × 视线），反向会让鼠标往右、内容往左。
      const { right, up } = camBasis();
      target.copy(drag.target)
        .addScaledVector(right, -(event.clientX - drag.x) * scale)
        .addScaledVector(up, (event.clientY - drag.y) * scale);
      updateCamera();
      return;
    }
    if (drag.type === 'move') {
      const now = groundPoint(event, 0);
      if (!now || !drag.start) return;
      const dx = now[0] - drag.start[0];
      const dz = now[1] - drag.start[1];
      if (Math.abs(dx) + Math.abs(dz) > 0.001) drag.moved = true;
      drag.object.position.x += dx;
      drag.object.position.z += dz;
      drag.total[0] += dx;    // 设计 X = three X
      drag.total[1] += -dz;   // 设计 Y = -three Z
      drag.start = now;
      updateCamera();
    }
  });

  function finishCreate(event, cancelled) {
    const started = createDrag;
    createDrag = null;
    try { renderer.domElement.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
    buildPreview();
    updateCamera();
    if (cancelled || !started || !tool) return;
    const plane = Number.isFinite(Number(started.planeZ)) ? Number(started.planeZ) : toolZ;
    const now = designPointFromGround(event, plane) || started.cur;
    const click = Math.hypot(event.clientX - started.sx, event.clientY - started.sy) < 4;
    let x0 = started.start[0];
    let x1 = now[0];
    let y0 = started.start[1];
    let y1 = now[1];
    const direction = Math.abs(x1 - x0) >= Math.abs(y1 - y0) ? 'x' : 'y';
    if (click) { x1 = x0; y1 = y0; }
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (callbacks.onCreate) {
      callbacks.onCreate({
        tool: tool.id, x0, x1, y0, y1, direction, click,
        // 初始点击位置：房间类型的基础高度按这一点判断（主控取它下面的能站面 → 选中层 → 1F）。
        startX: started.start[0], startY: started.start[1],
      });
    }
  }

  function finishCutCreate(event, cancelled) {
    const started = cutCreate;
    cutCreate = null;
    try { renderer.domElement.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
    buildPreview();
    updateCamera();
    if (cancelled || !started || !tool) return;
    const t = started.target;
    const round3 = (v) => Math.round(v * 1000) / 1000;
    if (t.plane === 'mountain') {
      // 山体缺口（3b-3a）：在底面水平面里拖出的矩形（宽沿 u = X、深沿 v = Y）；点一下 = 默认 1.2 × 1.2 m。
      // 产出的剔除不带 plane、不带 depth（= 挖穿），与 2D 同口径。
      const spanD = Math.max(0.01, Number(t.depth));
      const moved = Math.hypot(event.clientX - started.sx, event.clientY - started.sy) >= 4;
      let width = Math.abs(started.curAlong - started.startAlong);
      let depth = Math.abs(started.curUp - started.startUp);
      let midAlong = (started.startAlong + started.curAlong) / 2;
      let midDown = (started.startUp + started.curUp) / 2;
      if (!moved || width < CUT_MIN_SIZE || depth < CUT_MIN_SIZE) {
        width = Math.min(CUT_DEFAULT_WIDTH, t.length);
        depth = Math.min(CUT_DEFAULT_HEIGHT, spanD);
        midAlong = started.startAlong;
        midDown = started.startUp;
      }
      width = round3(clampN(width, CUT_MIN_SIZE, t.length));
      depth = round3(clampN(depth, CUT_MIN_SIZE, spanD));
      midAlong = clampN(midAlong, -t.length / 2 + width / 2, t.length / 2 - width / 2);
      midDown = clampN(midDown, -spanD / 2 + depth / 2, spanD / 2 - depth / 2);
      const center = [
        round3(t.center[0] + midAlong),
        round3(t.center[1] + midDown),
        round3(Number(t.z0) || 0),
      ];
      if (callbacks.onCreate) {
        callbacks.onCreate({
          tool: 'cut',
          cut: { center, yaw: 0, width, height: depth, hostToolId: t.hostId },
        });
      }
      return;
    }
    if (t.plane === 'floor') {
      // 地板剔除：在水平面上拖出的矩形（宽沿 u、深沿 v）；点一下 = 在落点处放默认 1.2 × 1.2 m。
      const spanD = Math.max(0.01, Number(t.depth));
      const moved = Math.hypot(event.clientX - started.sx, event.clientY - started.sy) >= 4;
      let width = Math.abs(started.curAlong - started.startAlong);
      let depth = Math.abs(started.curUp - started.startUp);
      let midAlong = (started.startAlong + started.curAlong) / 2;
      let midDown = (started.startUp + started.curUp) / 2;
      if (!moved || width < CUT_MIN_SIZE || depth < CUT_MIN_SIZE) {
        width = Math.min(CUT_DEFAULT_WIDTH, t.length);
        depth = Math.min(CUT_DEFAULT_HEIGHT, spanD);
        midAlong = started.startAlong;
        midDown = started.startUp;
      }
      width = round3(clampN(width, CUT_MIN_SIZE, t.length));
      depth = round3(clampN(depth, CUT_MIN_SIZE, spanD));
      midAlong = clampN(midAlong, -t.length / 2 + width / 2, t.length / 2 - width / 2);
      midDown = clampN(midDown, -spanD / 2 + depth / 2, spanD / 2 - depth / 2);
      const rad = (Number(t.yaw) || 0) * Math.PI / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const center = [
        round3(t.center[0] + ux * midAlong - uy * midDown),
        round3(t.center[1] + uy * midAlong + ux * midDown),
        round3(t.center[2]),
      ];
      if (callbacks.onCreate) {
        callbacks.onCreate({
          tool: 'cut',
          cut: { center, yaw: t.yaw, width, height: depth, plane: 'floor', hostToolId: t.hostId },
        });
      }
      return;
    }
    const zc = (Number(t.z0) + Number(t.z1)) / 2;
    const spanH = Math.max(0.01, Number(t.z1) - Number(t.z0));
    const halfH = spanH / 2;
    const moved = Math.hypot(event.clientX - started.sx, event.clientY - started.sy) >= 4;
    let width = Math.abs(started.curAlong - started.startAlong);
    let height = Math.abs(started.curUp - started.startUp);
    let midAlong = (started.startAlong + started.curAlong) / 2;
    let midUp = (started.startUp + started.curUp) / 2;
    if (!moved || width < CUT_MIN_SIZE || height < CUT_MIN_SIZE) {
      // 点一下墙 / 栏杆（没拖）＝ 在落点处放一个默认 1.2 × 1.2 m 的矩形。
      width = Math.min(CUT_DEFAULT_WIDTH, t.length);
      height = Math.min(CUT_DEFAULT_HEIGHT, spanH);
      midAlong = started.startAlong;
      midUp = started.startUp;
    }
    width = round3(clampN(width, CUT_MIN_SIZE, t.length));
    height = round3(clampN(height, CUT_MIN_SIZE, spanH));
    midAlong = clampN(midAlong, -t.length / 2 + width / 2, t.length / 2 - width / 2);
    midUp = clampN(midUp, -halfH + height / 2, halfH - height / 2);
    const rad = (Number(t.yaw) || 0) * Math.PI / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const center = [
      round3(t.center[0] + ux * midAlong),
      round3(t.center[1] + uy * midAlong),
      round3(zc + midUp),
    ];
    if (callbacks.onCreate) {
      callbacks.onCreate({
        tool: 'cut',
        cut: { center, yaw: t.yaw, width, height, hostToolId: t.hostId },
      });
    }
  }

  function finish(event, cancelled = false) {
    if (routeNodeDrag) {
      const gesture = routeNodeDrag;
      routeNodeDrag = null;
      try { renderer.domElement.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
      if (gesture.started && callbacks.onRouteNodeDrag) {
        callbacks.onRouteNodeDrag(gesture.nodeId, cancelled ? 'cancel' : 'end', cancelled ? null : routePointerPos(event));
      }
      return;
    }
    if (cutCreate) {
      finishCutCreate(event, cancelled);
      return;
    }
    if (pathDraft) {
      buildPreview();
      updateCamera();
      return;
    }
    if (createDrag) { finishCreate(event, cancelled); return; }
    rightHeld = false;
    // Shift 点（按住没拖动）：加选 / 减选（PLAN §10.3.4）。拖动过的已在 pointermove 里转成 lift。
    if (shiftTap) {
      const tap = shiftTap;
      shiftTap = null;
      if (!cancelled && callbacks.onSelect) callbacks.onSelect(tap.ref, { x: tap.x, y: tap.y, add: true });
    }
    if (emptyPress) {
      emptyPress = null;
      if (!cancelled) callbacks.onSelect(null);
    }
    if (!drag) return;
    try { renderer.domElement.releasePointerCapture(event.pointerId); } catch { /* 忽略 */ }
    if (drag.type === 'lift') {
      const lifted = drag;
      drag = null;
      // 取消 / 没动过：网格回到拖动前的位置，不落数据。
      if (cancelled || Math.abs(lifted.dz) <= 1e-9) {
        lifted.object.position.y = lifted.startY;
        updateCamera();
        if (callbacks.onDragEnd) callbacks.onDragEnd();
        return;
      }
      // onMove 严格返回 false = 主控拒绝（楼层带保护）→ 网格弹回。
      const ok = callbacks.onMove(lifted.ref, [0, 0, lifted.dz]);
      if (ok === false) {
        lifted.object.position.y = lifted.startY;
        updateCamera();
      }
      if (callbacks.onDragEnd) callbacks.onDragEnd();
      return;
    }
    if (drag.type === 'move' && drag.moved) {
      const ok = callbacks.onMove(drag.ref, drag.total);
      if (ok === false && drag.origin) {
        drag.object.position.copy(drag.origin);
        updateCamera();
      }
    }
    drag = null;
    if (callbacks.onDragEnd) callbacks.onDragEnd();
  }

  renderer.domElement.addEventListener('pointerup', (event) => finish(event, false));
  renderer.domElement.addEventListener('pointercancel', (event) => finish(event, true));
  renderer.domElement.addEventListener('pointerleave', () => {
    if (!hoverContentKey) return;
    hoverContentKey = '';
    repositionContentLabels();
  });
  renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
  renderer.domElement.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (rightHeld) {
      const next = stepSpeedScale(speedScale, event.deltaY < 0 ? 1 : -1);
      if (next !== speedScale) {
        speedScale = next;
        if (callbacks.onSpeed) callbacks.onSpeed(speedScale);
      }
      return;
    }
    cam.distance = Math.max(2, Math.min(3000, cam.distance * (event.deltaY > 0 ? 1.1 : 1 / 1.1)));
    updateCamera();
  }, { passive: false });

  const keys = new Set();
  buildTfGizmoDom();
  window.addEventListener('keydown', (event) => {
    if (host.classList.contains('hidden')) return;
    const tag = (event.target && event.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    // Esc：先中断路线节点拖动；路线工具在放置 / 连线模式时交给 main 取消（不再触发别的 Esc 行为）。
    if (event.key === 'Escape') {
      if (tfDrag) {
        event.preventDefault();
        finishTfDrag(null, true);
        return;
      }
      if (cancelRouteNodeDrag()) { event.preventDefault(); return; }
      if (routeTool.active && routeTool.mode !== '') {
        event.preventDefault();
        if (callbacks.onRouteCancel) callbacks.onRouteCancel();
        return;
      }
    }
    const lower = event.key.toLowerCase();
    // 5.9 的「临时反转当前吸附」：按住 X 时本次拖动不吃吸附，松开恢复（轻按不常驻）。
    if (lower === 'x' && !event.ctrlKey && !event.metaKey && !event.altKey) tfSnapInvert = true;
    keys.add(lower);
  });
  window.addEventListener('keyup', (event) => {
    keys.delete(event.key.toLowerCase());
    if (event.key.toLowerCase() === 'x') tfSnapInvert = false;
  });
  // 窗口失焦：右键状态与按键表都会失真，清掉（拖动中的手势不在这里收尾）。
  window.addEventListener('blur', () => {
    rightHeld = false;
    keys.clear();
    tfSnapInvert = false;
    if (tfDrag) finishTfDrag(null, true);
    emptyPress = null;
    shiftTap = null;
    cancelRouteNodeDrag();
  });

  let raf = 0;
  function tick() {
    raf = requestAnimationFrame(tick);
    if (protoControlMats.length) {
      const t = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
      for (const item of protoControlMats) {
        if (item && item.mat) item.mat.opacity = 0.6 + 0.3 * Math.sin(t * 4 + item.phase);
      }
    }
    if (host.classList.contains('hidden') || !keys.size || !rightHeld) return;
    const speed = cam.distance * 0.02 * speedScale;
    const { right } = camBasis();
    const forward = new THREE.Vector3().subVectors(target, camera.position); forward.y = 0; forward.normalize();
    if (keys.has('w')) target.addScaledVector(forward, speed);
    if (keys.has('s')) target.addScaledVector(forward, -speed);
    if (keys.has('a')) target.addScaledVector(right, -speed);
    if (keys.has('d')) target.addScaledVector(right, speed);
    if (keys.has('q')) target.y -= speed;
    if (keys.has('e')) target.y += speed;
    updateCamera();
  }
  tick();

  const observer = new ResizeObserver(() => updateCamera());
  observer.observe(host);

  return {
    /** 量尺：{ on, points:[{x,y,z}], fallbackZ }。只画不写数据；关掉即清空量与文字。 */
    setMeasure(next) {
      measure = next && next.on
        ? {
          on: true,
          points: (next.points || []).filter((p) => p && Number.isFinite(p.x)),
          fallbackZ: Number.isFinite(Number(next.fallbackZ)) ? Number(next.fallbackZ) : 0,
        }
        : null;
      if (!measure) measureHover = null;
      applyCursor();
      updateMeasureGeometry();
      repositionMeasure();
    },
    /** 换主题：换背景色 + 按新配色重建参考面（渲染循环下一帧就生效）。 */
    setPalette(next) {
      palette = { ...(next || {}) };
      scene.background = ink('bg') ? new THREE.Color(ink('bg')) : null;
      buildOverlay();
      buildEncounters();   // 触发盒线框 / 圈 / 巡逻线挂在 overlayGroup 之后追加，重建参考面时要一起补
      buildTriggerZones();   // 触发区盒体线框与连线同理：重建参考面时一起补
      buildWater();   // 水域（TASK-062）：换配色时一起重画
      buildBatch5();   // 批 5 视野锥 / 圆环 / 体积同理：换配色时一起重画
      buildLights();   // TASK-059：照明设施形状同理
      buildRoutes();   // 路线（体验层）：线和点颜色跟主题走
      buildGuides();   // 引导（体验层）：统一色点 / 角色文字牌颜色跟主题走
      drawSelection();   // 选中引导的连线 / 高亮框颜色也跟主题走
      buildConceptCards();   // 概念图缺图 / 读取中的文字卡颜色跟主题走
      buildGrid();
      faceConceptCards();
    },
    setModel(nextModel, nextSelection, opts) {
      // 同一份模型引用（切回页签、切视图重渲染）不许 rebuild / fitView：那会把用户转好的相机重置。
      if (nextModel === model) {
        selection = nextSelection;
        drawSelection();
        updateTriggerLinkVisibility();
        buildOverlay();
        buildPreview();
        updateCamera();
        return;
      }
      model = nextModel;
      selection = nextSelection;
      build(opts);
    },
    /** 原型库状态（本关摆放 / 工程副本模型）回来或变化后：保持镜头重画，不改旧模型选择。 */
    refreshPrototypes() {
      if (model) build({ keepCamera: true });
    },
    /** 概念图图片数据 / 气泡图换图后：重建立牌纹理，保住镜头。 */
    refreshConceptImages() {
      if (model) build({ keepCamera: true });
    },
    setSelection(next) { selection = next; drawSelection(); updateTriggerLinkVisibility(); updateCamera(); },
    /** 引导显示：分类筛选（不在筛选下的引导不画）+ 子节点总开关（不持久化）；变化后重建引导层与选中层。 */
    setGuideDisplay(next) {
      const opts = next && typeof next === 'object' ? next : {};
      const filter = String(opts.filter == null ? '' : opts.filter);
      const showChildren = Boolean(opts.showChildren);
      if (guideFilter === filter && guideChildrenOn === showChildren) return;
      guideFilter = filter;
      guideChildrenOn = showChildren;
      buildGuides();
      drawSelection();
      updateCamera();
    },
    /** 自然光预览开关（LW_SHOT 意图图用）：临时把 3D 自然光换成指定参数（只影响本次预览，不改关卡数据、
     *  不写工程级 自然光.json、不进撤销栈）；传 null 回到关卡数据 level.json.sunlight。 */
    setSunlight(next) {
      sunlightOverride = next && typeof next === 'object' ? next : null;
      if (model) build({ keepCamera: true });
    },
    /** 多选集合（只影响描边高亮；拖动仍按焦点那一件）。 */
    setSelectionSet(next) {
      selectionSet = Array.isArray(next) ? next.map((ref) => ({ type: ref.type, id: ref.id })) : [];
      drawSelection();
      updateCamera();
    },
    /** 概括图参考面：main 已按当前楼层过滤；只读、不可 raycast。 */
    setOverlay(items, visible) {
      overlayItems = Array.isArray(items) ? items.slice() : [];
      overlayVisible = Boolean(visible);
      buildOverlay();
      updateCamera();
    },
    /** 武装 / 取消地形工具：非空时左键在 toolZ 水平面上拖框或点折线。 */
    setTool(next, z) {
      tool = next && next.id ? {
        id: next.id,
        path: Boolean(next.path),
        closed: Boolean(next.closed),
        decor: Boolean(next.decor),
        // 通道起点高度按「点中的构件」取时认哪一类（TAB 切「仅地面 / 任意组件」）。
        startHeightMode: normalizeStartHeightMode(next.startHeightMode),
      } : null;
      toolZ = Number.isFinite(Number(z)) ? Number(z) : 0;
      createDrag = null;
      cutCreate = null;
      pathDraft = null;
      applyCursor();
      buildPreview();
      updateCamera();
    },
    pathActive() { return Boolean(pathDraft && pathDraft.points.length); },
    finishPath,
    cancelPath,
    /** 只换「通道起点高度按哪类构件判断」：不动草稿、不重建 —— 起草中途按 TAB 也不丢点。 */
    setStartHeightMode(next) {
      if (tool) tool.startHeightMode = normalizeStartHeightMode(next);
    },
    /** 网状路线工具：{ active, mode: ''|'place'|'connect', kind, fromNodeId }；只改交互状态 + 光标，幂等。 */
    setRouteTool(next) {
      const raw = next && typeof next === 'object' ? next : {};
      const active = Boolean(raw.active);
      const mode = active && (raw.mode === 'place' || raw.mode === 'connect') ? raw.mode : '';
      const kind = ['main', 'secondary', 'capillary', 'special'].includes(String(raw.kind)) ? String(raw.kind) : 'main';
      const fromNodeId = mode === 'connect' ? String(raw.fromNodeId || '') : '';
      if (routeTool.active === active && routeTool.mode === mode
        && routeTool.kind === kind && routeTool.fromNodeId === fromNodeId) return;
      routeTool = { active, mode, kind, fromNodeId };
      applyCursor();
    },
    /** 路线连线动效：{ edgeId, t0 } | null（0.25 秒从 a 长到 b；null 立刻按完整画；不改 model / doc）。 */
    setRouteAnim(anim) {
      runRouteAnim(anim);
    },
    /** 只读：当前键盘移动速度倍率。 */
    speedScale() { return speedScale; },
    /** 值没变就别 build（build 末尾有 fitView，会把相机重置）。 */
    setAxisMode(next) {
      const mode = next || 'ue';
      if (mode === axisModeId) return;
      axisModeId = mode;
      build();
    },
    /** 3D 变换坐标空间：'world' 世界坐标 / 'local' 自身坐标（UE 的 World / Local）。 */
    setCoordSpace(next) {
      const space = next === 'local' ? 'local' : 'world';
      if (space === coordSpace) return;
      coordSpace = space;
      updateCamera();
    },
    /** 当前 3D 变换模式：'move' | 'rotate' | 'scale'。一次只画这一套手柄。 */
    setTransformMode(next) {
      const mode = next === 'rotate' || next === 'scale' ? next : 'move';
      if (mode === tfMode) return;
      tfMode = mode;
      updateCamera();
    },
    /** 主控按当前选区算出的三种能力；不能做的模式不画假手柄。 */
    setGizmoCapabilities(next) {
      const raw = next && typeof next === 'object' ? next : {};
      tfCaps = {
        move: raw.move !== false, rotate: Boolean(raw.rotate), scale: Boolean(raw.scale),
        monsterOnly: Boolean(raw.monsterOnly),
      };
      updateCamera();
    },
    /** 3D 吸附：{ move:{on,step}, rotate:{on,step}, scale:{on,step} }。 */
    setGizmoSnap(next) {
      const raw = next && typeof next === 'object' ? next : {};
      for (const key of ['move', 'rotate', 'scale']) {
        const cur = tfSnap[key];
        const val = raw[key] && typeof raw[key] === 'object' ? raw[key] : {};
        const on = val.on == null ? cur.on : Boolean(val.on);
        const step = Number(val.step);
        tfSnap[key] = { on, step: Number.isFinite(step) && step > 0 ? step : cur.step };
      }
    },
    gizmoDragging() { return Boolean(tfDrag); },
    isRightButtonHeld() { return rightHeld; },
    /** 切楼层（总览 / 1F / 2F）只换哪一层亮、哪一层暗：相机原地不动，
     *  不然每切一层都 fitView 一次，视角被弹回全景（同一位置的东西也跟着重排）。 */
    setLevelFilter(index) {
      if (index === levelFilter) return;
      levelFilter = index;
      build({ keepCamera: true });
    },
    setIsometric(value) { iso = value; updateCamera(); },
    /** 高度标注开关：只切覆盖层显隐（不重建场景、不动相机）。 */
    setHeightLabelsVisible(next) {
      heightLabelsVisible = next !== false;
      labelLayer.style.display = heightLabelsVisible ? '' : 'none';
      repositionLabels();
    },
    /** 新建东西之后的收尾：只在它跑出画面时补一次最小平移（不重新适配镜头）。 */
    reveal,
    /** 设计坐标 → 画布像素（房间中央按钮定位用）；相机后方 / 画面外返回 null。 */
    projectPoint(pos) {
      const p = projectDesign({ x: Number(pos && pos[0]) || 0, y: Number(pos && pos[1]) || 0, z: Number(pos && pos[2]) || 0 });
      return p;
    },
    /** 当前 3D 镜头离本关地面零点（设计 z = 0）的高度（米）：目标设计中期的显示门槛用这个值。 */
    cameraHeight() {
      return camera.position.y;
    },
    /** 把镜头移到某个目标设计中期点上，并保证镜头高度不低于显示门槛（米）。 */
    focusGoalMid(pos, threshold) {
      if (!model || !Array.isArray(pos) || pos.length < 2) return false;
      const x = Number(pos[0]);
      const y = Number(pos[1]);
      const z = Number.isFinite(Number(pos[2])) ? Number(pos[2]) : 0;
      if (![x, y, z].every(Number.isFinite)) return false;
      const [w, h] = sizeOf();
      if (!(w > 1.5) || !(h > 1.5)) return false;
      reframe();
      const t = designToThree([x, y, z]);
      target.set(t[0], t[1] + 0.5, t[2]);
      const need = Math.max(0, Number(threshold) || 0);
      cam.pitch = Math.max(cam.pitch, 0.5);
      const needDist = (need + 1.2 - target.y) / Math.max(0.08, Math.sin(cam.pitch));
      cam.distance = Math.max(2, Math.min(3000, Math.max(cam.distance, needDist)));
      updateCamera();
      return true;
    },
    /** 鼠标 client 坐标 → 设计地面（z = 0）上的点 [x, y, 0]；打不到返回 null（目标设计放点 / 拖动用）。 */
    goalGroundPoint(clientX, clientY) {
      const dom = renderer.domElement;
      const rect = dom.getBoundingClientRect();
      if (!(rect.width > 1) || !(rect.height > 1)) return null;
      const nx = ((Number(clientX) - rect.left) / rect.width) * 2 - 1;
      const ny = -(((Number(clientY) - rect.top) / rect.height) * 2 - 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(nx, ny), camera);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const hit = new THREE.Vector3();
      const p = ray.ray.intersectPlane(plane, hit);
      if (!p) return null;
      const d = threeToDesign([p.x, p.y, p.z]);
      if (!d.every(Number.isFinite)) return null;
      return [d[0], d[1], 0];
    },
    /** 近旁快捷面板的定位锚点：怪物 / 触发召唤点在视口里的中心与视觉半径（像素）。 */
    markerScreenAnchor(markerId) {
      if (!model) return null;
      const marker = (model.markers || []).find((item) => item && item.id === markerId) || null;
      if (!marker || !Array.isArray(marker.pos) || marker.pos.length !== 3) return null;
      if (levelFilter >= 0 && marker.levelIndex !== levelFilter) return null;
      const pos = marker.pos;
      const isMonster = isMonsterMarker(marker);
      if (!isMonster && !isTriggerSummon(marker)) return null;
      let p = null;
      let r = 26;
      if (isMonster) {
        const h = bodySizeOf(marker).heightM;
        const wide = monsterFootprintOf(marker)[0];
        const midZ = pos[2] + Math.max(0.45, h * 0.5);
        p = projectDesign({ x: pos[0], y: pos[1], z: midZ })
          || projectDesign({ x: pos[0], y: pos[1], z: pos[2] + 0.3 });
        const edge = projectDesign({ x: pos[0] + wide / 2, y: pos[1], z: midZ });
        if (p && edge) {
          r = Math.max(18, Math.min(70, Math.abs(edge[0] - p[0]) + Math.abs(edge[1] - p[1])));
        }
      } else {
        p = projectDesign({ x: pos[0], y: pos[1], z: pos[2] + 0.15 });
      }
      return p ? { x: p[0], y: p[1], r } : null;
    },
    resetDefaultView,
    reset() { fitView(true); },
    /** 记「上次看到哪里」：相机朝向 / 距离 + 目标点（设计坐标，米）。隐藏时没有取景可记。 */
    viewState() {
      if (!model) return null;
      const [w, h] = sizeOf();
      if (!(w > 1.5) || !(h > 1.5)) return null;
      const d = threeToDesign([target.x, target.y, target.z]);
      if (![d[0], d[1], d[2], cam.yaw, cam.pitch, cam.distance].every(Number.isFinite)) return null;
      return { yaw: cam.yaw, pitch: cam.pitch, distance: cam.distance, tx: d[0], ty: d[1], tz: d[2] };
    },
    /** 还原「上次看到哪里」：只把相机摆回去，不改数据、不重画模型。 */
    setViewState(saved) {
      if (!model || !saved) return false;
      const yaw = Number(saved.yaw);
      const pitch = Number(saved.pitch);
      const distance = Number(saved.distance);
      const tx = Number(saved.tx);
      const ty = Number(saved.ty);
      const tz = Number(saved.tz);
      if (![yaw, pitch, distance, tx, ty, tz].every(Number.isFinite)) return false;
      const [w, h] = sizeOf();
      if (!(w > 1.5) || !(h > 1.5)) return false;
      cam.yaw = yaw;
      cam.pitch = Math.max(0.05, Math.min(1.45, pitch));
      cam.distance = Math.max(2, Math.min(3000, distance));
      const t = designToThree([tx, ty, tz]);
      target.set(t[0], t[1], t[2]);
      updateCamera();
      return true;
    },
    fit(ref) {
      if (!model || !ref) return;
      // 聚焦是「把相机挪到这个东西上」：先按现在这块画布重新取景，右栏的宽度补偿清零。
      reframe();
      if (ref.type === 'marker') {
        // 标记：相机眼睛对到小球附近（pos.z + 0.32，target.y 至少 0.5），距离 12 m；
        // 2D 的 3×3 m 框与这里共用 shared/marker-focus.js，pos 不随轴模式换轴。
        const marker = (model.markers || []).find((m) => m.id === ref.id) || null;
        const focus = markerThreeFocus(marker);
        if (!focus) return;
        target.set(focus.target[0], focus.target[1], focus.target[2]);
        cam.distance = focus.distance;
        updateCamera();
        return;
      }
      if (ref.type === 'guide') {
        const guide = (model.guides || []).find((g) => g.id === ref.id) || null;
        if (!guide || !Array.isArray(guide.pos)) return;
        // 取景 = 引导点 + 所有子节点 + 绑定路线节点的并集；只有一个点退回 14 m。
        const pts = guideFocusPoints(null, model, guide);
        if (pts.length <= 1) {
          const c = designToThree(guide.pos);
          target.set(c[0], Math.max(0.5, c[1] + 0.95), c[2]);
          cam.distance = 14;
          updateCamera();
          return;
        }
        const xs = pts.map((pt) => pt[0]);
        const ys = pts.map((pt) => pt[1]);
        const zs = pts.map((pt) => pt[2] || 0);
        const center = designToThree([
          (Math.min(...xs) + Math.max(...xs)) / 2,
          (Math.min(...ys) + Math.max(...ys)) / 2,
          (Math.min(...zs) + Math.max(...zs)) / 2,
        ]);
        target.set(center[0], Math.max(0.5, center[1] + 0.95), center[2]);
        const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        cam.distance = Math.max(10, Math.min(120, 12 + span * 1.6));
        updateCamera();
        return;
      }
      if (ref.type === 'guide-child') {
        const parsed = parseGuideChildRefId(ref.id);
        const guide = parsed ? (model.guides || []).find((g) => g.id === parsed.guideId) || null : null;
        const child = guide && Array.isArray(guide.children) ? guide.children[parsed.index] : null;
        const at = guideChildTargetThree(child);
        if (!at) return;
        target.set(at[0], Math.max(0.5, at[1] + 0.3), at[2]);
        cam.distance = 10;
        updateCamera();
        return;
      }
      if (ref.type === 'route-node' || ref.type === 'route-edge') {
        let nodes = [];
        if (ref.type === 'route-node') {
          const node = routeNodeOf(ref.id);
          if (node) nodes = [node];
        } else {
          const edge = routeEdgeOf(ref.id);
          if (edge) {
            const a = routeNodeOf(edge.a);
            const b = routeNodeOf(edge.b);
            if (a) nodes.push(a);
            if (b) nodes.push(b);
          }
        }
        const usable = nodes.filter((n) => Number.isFinite(Number(n.x)) && Number.isFinite(Number(n.y)));
        if (!usable.length) return;
        const xs = usable.map((n) => Number(n.x));
        const ys = usable.map((n) => Number(n.y));
        const zs = usable.map((n) => Number(n.z) || 0);
        const center = designToThree([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2]);
        target.set(center[0], Math.max(0.5, center[1] + 0.24), center[2]);
        const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        cam.distance = Math.max(10, Math.min(120, 12 + span * 1.6));
        updateCamera();
        return;
      }
      if (ref.type === 'group') {
        const aabb = groupAabbOf(ref.id);
        if (!aabb) return;
        const c = designToThree(aabbCenter(aabb));
        target.set(c[0], Math.max(0.5, c[1]), c[2]);
        cam.distance = Math.max(6, Math.max(aabb[1] - aabb[0], aabb[3] - aabb[2]) * 2.4 + 8);
        updateCamera();
        return;
      }
      if (ref.type === 'water') {
        const body = (model.waterBodies || []).find((item) => item.id === ref.id) || null;
        const aabb = body ? waterBodyBox(body) : null;
        if (!aabb) return;
        const c = designToThree(aabbCenter(aabb));
        target.set(c[0], Math.max(0.5, c[1]), c[2]);
        cam.distance = Math.max(6, Math.max(aabb[1] - aabb[0], aabb[3] - aabb[2]) * 2.4 + 8);
        updateCamera();
        return;
      }
      if (ref.type !== 'shape') return;
      const shape = model.shapes.find((s) => s.id === ref.id);
      const aabb = shape ? (shape.group ? groupAabbOf(shape.group) : shape.aabb) : null;
      if (!aabb) return;
      const c = designToThree(aabbCenter(aabb));
      target.set(c[0], Math.max(0.5, c[1]), c[2]);
      cam.distance = Math.max(6, Math.max(aabb[1] - aabb[0], aabb[3] - aabb[2]) * 2.4 + 8);
      updateCamera();
    },
    /** mode='keep'：右栏开合（画布宽度变了，画面像素级不动）；默认 = 窗口缩放 / 切视图（尺寸真变了才重新取景）。 */
    resize(mode) {
      const [w, h] = sizeOf();
      const visible = w > 1.5 && h > 1.5;
      if (mode === 'keep') {
        // 画布窄于满幅：补偿一直生效（updateCamera 里按 frameW 算），画面不动；
        // 回到满幅（或更宽）：补偿清零，投影中心重新回到画布中心。
        if (visible && frameW > 0 && w >= frameW - 0.5) frameW = w;
        updateCamera();
        if (visible) revealSelection(w, h);
        return;
      }
      const sizeChanged = visible && lastW > 1.5 && lastH > 1.5
        && (Math.abs(w - lastW) > 0.5 || Math.abs(h - lastH) > 0.5);
      if (sizeChanged) frameW = w;
      updateCamera();
    },
    rebuild() { build(); },
  };
}

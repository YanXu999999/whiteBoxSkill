// 渲染层入口：状态、左栏（阶段分组 / 大纲树）、四视图（2D / 3D / 计划图 / 文档）、
// 右栏三页签（属性 / 图例 / 构建）、命令面板、弹窗栈、编辑与保存校验。
import {
  buildModel, deriveLevels, levelIndexFor, clampLevelFilter, isLevelDoc, LEVEL_SCHEMA, MARKER_KINDS,
  legendStyles, viewAppearance, applyLegendAppearance, applyViewAppearance, colorToHex,
} from '../shared/model.js';
import { skeletonModel, skeletonWarnings, canAddSpawn, isSkeletonTool } from '../shared/skeleton.js';
import { mountainWarnings } from '../shared/mountain-warnings.js';
import { decorativeDoorTip } from '../shared/decorative-door-tip.js';
import { attachedCounts } from '../shared/host-follow.js';
import {
  readCreationDefaults, writeCreationDefaults, normalizeCreationDefaults,
  defaultValues as creationDefaultValues, toolFootprint, toolPathWidth, toolCreateCtx,
} from '../shared/creation-defaults.js';
import {
  cloneDoc, bumpVersion, carrySaveState, contentSignature, serialize, moveRef, setRefAabb, setShapeKind, setShapeRot,
  addShape, removeRef, duplicateRef, refAabb, nextMarkerId,
  groupMembers, groupAabb, scaleGroupTo, scaleGroupFrom, ungroup,
  planFloorRemoval, planOutOfBandRemoval, planRemovedBandsRemoval, applyFloorRemoval,
} from '../shared/edit.js';
import { createMarkerAt, setMarkerField, setMarkerDescription, setMarkerAttrs, removeMarkerAttr, setMarkerAttrField, setMarkerPatrolPath, setMarkerLightField, snapLightHost } from '../shared/markers.js';
import { markerFacingOf, markerRotationOf, setMarkerRotation } from '../shared/marker-facing.js';
import {
  patrolPointsWithOrigin, syncPatrolOrigin, isAnimatablePatrol, addPatrolPoint, removePatrolPoint, movePatrolPoint,
} from '../shared/patrol-route.js';
import {
  createTriggerZoneAt, setTriggerZoneField, addTarget, setTargetField, removeTarget,
  addCondition, setConditionField, removeCondition,
} from '../shared/trigger-zones.js';
import { intervalInBands } from '../shared/height-guard.js';
import { withEdge, unionAabb } from '../shared/geometry.js';
import { bandsFromNodes, bandsOfDoc, diffBands, bandLayerForZ } from '../shared/flow-bands.js';
import { axisMode, designToEngine } from '../shared/axis.js';
import {
  toolById, toolLabel, defaultFootprint, fitRectToArea, normRect, noAreaPlacementZ, nextToolId,
  createRoom, createCorridor, createPolyRoom, createWall, createRailing, createDoor, createCylinder,
  createLedge, createBridge, createBrokenBridge, createPorch, createWindow, createCone, createCube, createStair, createDeck, createCut,
  createPlatform, createPolyPlatform, setPolyPlatformPath, createMountain, setMountainPath, rerollMountain,
  createMechDoor, setMechDoorSize, syncMechDoorsToMetrics, removeProtoPlacementWithDoor,
  applyMechDoorPlacementParams, MECH_DOOR_TYPE, mechDoorToolOf, mechDoorPlacementOf,
  OPENER_TYPES, RAILING_HEIGHT, MIN_WALL_HEIGHT, DEFAULT_MOUNTAIN_HEIGHT, MOUNTAIN_FINALIZED_REASON,
  findTool, toolUnion, moveTool, resizeToolToAabb, resizeLedgePlan, resizeOpeningPlan, setToolField, setRoomTiltAxis, setCutGeometry,
  isRoomTiltTool, roomTiltPivot, rotateRoomTiltByMatrix,
  setCorridorPath, setPolyRoomPath, setStairPath, setCorridorSegmentSlope, detachDoor, detachLedge, moveDoorTo,
  stairMetrics, migrateLegacyStairs,
  insertCorridorPoint, removeCorridorPoint,
  mirrorToolsInPlace, mirrorToolCopies, arrayTools,
  removeTool, duplicateTool,
  setToolWallHidden, setToolAllWallsHidden, unhideAllWalls, wallHiddenCount, stripLegacyWallHides,
  setToolWallRailing, railKeysOf, railingWallsOf, wallRailed,
  wallKeysOf, hiddenWallsOf, wallKeyFromPart,
  showOverlapWallsOf, setToolShowOverlapWalls, setToolShowCeiling, OVERLAP_WALL_TYPES,
  sameSizeAabb, toolForShape, toolIdFromGroup, metricsDoor, materializeCorridorAffected,
  toolLocalAxes,
  materializeAll, materializeTool,
  captureRotation, applyRotation, resizeToolToPlan,
  decorGround, decorProbePoint, isDecorType, rectGroundPoint, isStandSurface, NO_DECOR_GROUND_REASON,
  decorHostForShape, setDecorHost, setDecorAngle, decorRotationAngles,
  WATER_KIND_LABEL, WATER_COLOR, createWaterBody, setWaterBodyField, setWaterBodyPath,
  localAdjustmentsOf, addLocalAdjustment, setLocalAdjustment, removeLocalAdjustment,
} from '../shared/leveltools.js';
import { makeObb, obbAabb } from '../shared/obb.js';
import { normDeg, rotatePoint } from '../shared/rotation.js';
import { decorFrame, isDecor3dType } from '../shared/decor-rotation.js';
import { rotationFromObbAngles, matrixToObbAngles, multiplyMatrices } from '../shared/room-tilt.js';
import {
  rotationMatrixAboutAxis, rotateAboutPivot,
} from '../shared/transform-gizmo.js';
import {
  followSpanEnds, forceLinkSpanEnd, spanLinkState, spanLinkHostAt,
  setEndLinkSwitch, isSpanTool,
} from '../shared/end-link.js';
import { startHeightMode, startHeightModeLabel } from '../shared/start-height.js';
import { isRoomTypeTool, roomBaseZ } from '../shared/room-base.js';
import {
  parseConceptOverlay, overlayFromCells, overlayContentEquals,
  overlayForFloor, overlayFloorFor, overlaySummary, floorOfLayerName,
} from '../shared/concept-overlay.js';
import { renderMarkdown } from '../shared/markdown.js';
import {
  SCENE_SECTIONS, parseScenes, findScene, appendSceneRow, nodeCaptionHtml, nodeMetaLine,
} from '../shared/flow-scenes.js';
import { flowNodesFromDrawio } from '../shared/flow-meta.js';
import { createView2d } from './view2d.js';
import { createView3d } from './view3d.js';
import {
  ACTIVE_PASSIVE_OPTIONS, TRIGGER_SUMMON_TIER, MONSTER_TIERS, MONSTER_TIER_LABELS,
  upsertMonsterDesign, createMonsterDesign, deleteMonsterDesign, renameMonsterDesign,
  duplicateMonsterDesign, linkMarkerToDesign, monsterDesignsOf, findMonsterDesign,
  unlinkedMarkers, clearUnlinkedMarkers, isLinkedMarker, designFieldsOf,
  addSummonMethodOption, removeSummonMethodOption,
  isMonsterMarker, isTriggerSummon,
} from '../shared/monster-rules.js';
import {
  monsterDesignPageHtml, monsterSummaryText, markersUsingDesign, usedCountOf,
  monsterDeleteConfirmBodyHtml, saveUnlinkedBodyHtml, MONSTER_IMAGE_DIR,
} from './monster-design.js';
import {
  assignMonstersToTrigger, createMonsterGroup, joinMonsterGroup, setMonsterGroup,
  unassignMonsterFromTrigger, findMonsterGroup, monsterGroupsOf,
} from '../shared/monster-groups.js';
import { setSummonEvent } from '../shared/trigger-summons.js';
import { measureReadout, formatReadout, chainTotal, measureText, SNAP_LABEL } from '../shared/measure.js';
import { standingElevation } from '../shared/height-labels.js';
import {
  sameRef, refsOfShapes, refsOfMarkers, mergeToUnits, selectionSummary,
} from '../shared/selection.js';
import {
  groupsOf, groupById, addGroup, removeGroup, renameGroup, pruneGroups, groupOfUnit, expandUnit, groupSummary,
} from '../shared/usergroup.js';
import { createFigureView } from './figures.js';
import { createDrawioView } from './drawioview.js';
import { createBubbleView, ensureBubbleData, syncFlowBubbles, bubbleDescendants } from './bubbleview.js';
import {
  conceptOfNode, conceptBubbleNode, conceptMarkerSpec, CONCEPT_PLACEHOLDER_NOTE,
} from '../shared/concept.js';
import {
  stageByNo, wantedDocs,
  VIEW_TABS, FIGURE_KINDS, figureKindForStage,
  DEFAULT_WORKSPACE, DEFAULT_WORKSPACE_STAGE,
  workspaceTab, workspaceTabOf, workspaceTabForKey, isWorkspaceStage, viewForTab,
  conceptPlanEnabled, workspaceTabVisible, CONCEPT_PLAN_META_KEY,
} from './stages.js';
import {
  docTabsHtml, tocHtml, figureBarHtml, emptyFigureHtml, emptyDocHtml, fmtBytes, fmtTime,
  defaultDocFile,
} from './docview.js';
import {
  sideHtml, issueBarText, issueListHtml, figureToolHtml, nextLayerName,
  nearPanelHtml, summonMethodRowsHtml,
  remapLayerSel, focusAfterLayerDelete, terrainToolHtml, terrainContentHtml, railTabsHtml, devCheckHtml, skeletonRailHtml,
  overlayStatusText, wallKeyLabel,
  FOLD_DEFAULT_COLLAPSED, foldDefaultFolded, foldFolded, MARKER_KIND_LABEL,
} from './panels.js';
import {
  devCheckStatusOf, setDevCheckStatus, setDevCheckNote,
} from '../shared/devcheck.js';
import {
  expandStageCheck, setStageCheckStatus, setStageCheckNote, effectiveStageItem, rollbackStageCheck,
} from '../shared/stagecheck.js';
import {
  PROTO_KINDS, protoBlock, addProtoNeed, addProtoPlacement, updateProtoNeed, removeProtoNeed,
  updateProtoPlacement, removeProtoPlacement, isMechanismKind, defaultInitialState, defaultMechanismParams,
  mechanismPlacementProblems,
} from '../shared/prototypes.js';
import { railBuiltinMechById, isRailBuiltinMechTool } from '../shared/rail-builtin-mechs.js';
import { initPrototypeUI } from './prototype-ui.js';
import {
  guideCategoriesOf, guidesOf, findGuide, findGuideCategory, guideDisplayName,
  addGuideCategory, renameGuideCategory, removeGuideCategory,
  createGuide, setGuideField, setGuideVerdict, setGuideVerdictNote, setGuideDevStatus, setGuideDevNote,
  addGuideRefChild, addGuideTextChild, removeGuideChild, setGuideChildRole, setGuideChildPos, setGuideChildText,
  setGuideRouteNode, pruneStaleGuideLinks, guideLinkRefsOf,
  guideVerdictOf, GUIDE_VERDICT_DEFAULT, GUIDE_DEV_STATUS_DOING, GUIDE_ROLE_DEFAULT,
} from '../shared/guides.js';
import {
  GOAL_DEFAULT_HEIGHT, midGoalsOf, findMidGoal, longTermOf, midHeightOf, midGoalText, midGoalPos,
  midGoalDisplayNo, midGoalLabel, guidesForMidGoal, guideMidGoalIdOf, setGuideMidGoal,
  goalPositionCheck, goalPosOutside, goalOuterRect,
  addMidGoal, setLongTerm, setMidHeight, setMidGoalText, setMidGoalPos, removeMidGoal, moveMidGoalToTarget,
} from '../shared/goals.js';
import {
  ROUTE_NODE_KIND_VALUES, ROUTE_NODE_KIND_LABEL,
  findRouteNode, findRouteEdge, edgeKindOf,
  createRouteNode, setRouteNodeField, setRouteNodePos, setRouteNodeZ,
  addRouteNodeEmotion, removeRouteNodeEmotion,
  setRouteEdgeOneWay, reverseRouteEdge, removeRouteEdge, removeRouteNode,
  insertNodeIntoEdge, connectNodes,
  routeProblems, routeGateProblems, routeEmotionGate, routeNodeAreaId,
  areaIdAtPos, migrateRoutesToGraph,
} from '../shared/route-graph.js';
import {
  ROUTE_FILTERS, ROUTE_FILTER_VALUES, visibleRouteGraph, resolvePlaceTarget, nextEmotionWord,
} from './route-graph-view.js';
import { routeSurfaceCandidates } from './route-surface.js';
import { nearPanelPlacement } from './near-panel-placement.js';
import {
  attachGuideChildPositions, parseGuideChildRefId, guideChildRefId,
} from './guide-view.js';
import {
  colorSettingsHtml, creationDefaultsHtml, sunlightSettingsHtml, normalizeTheme,
  FONT_SCALE_MIN, FONT_SCALE_MAX, normalizeFontScale, fontScaleSettingsHtml,
} from './settingspage.js';
import {
  SUNLIGHT_MODES, SUNLIGHT_PRESETS, SUNLIGHT_PARAM_KEYS,
  sunlightDraft, applySunlightDraft,
} from '../shared/sunlight.js';
import { paletteItems, filterPalette } from './palette.js';
import { pushModal, popModal, topModal, modalStackHtml, modalErrorHtml, MODAL_ERROR_SLOT } from './modal.js';
import { readSession, writeSession, clearSessionFile } from './session.js';
import { readViewMemory, writeViewMemory, rememberCanvasView } from './view-memory.js';
import { railSplitRange, clampRailTop, RAIL_SPLIT_STEP } from './rail-split.js';
import { installNumberScrub } from './num-scrub.js';
import { shortcutHintModel, shortcutHintsHtml } from './shortcut-hints.js';

const $ = (id) => document.getElementById(id);
const api = window.lwapi || null;
const PREVIEW = !api;
let protoUI = null;

/** 外观主题（TASK-038）：入口顶部同步套上 data-theme，首帧就是上次选的那套，不会先闪深色。 */
const SAVED_THEME = (() => {
  try { return window.localStorage.getItem('lw.theme') === 'light' ? 'light' : 'dark'; }
  catch { return 'dark'; }
})();
document.documentElement.dataset.theme = SAVED_THEME;

/** 界面字号（本机）：入口顶部先套 --fs-scale，首帧就是上次选的大小（默认 100%＝现在的字号）。 */
const SAVED_FONT_SCALE = (() => {
  try { return normalizeFontScale(window.localStorage.getItem('lw.fontScale')); }
  catch { return 100; }
})();
document.documentElement.style.setProperty('--fs-scale', String(SAVED_FONT_SCALE / 100));

const PALETTE_KIND = { command: '命令', stage: '阶段', ref: '定位' };

/** 流程图快捷工具的状态：design.md 三张场景表 + 两张卡片的输入 / 下拉 / 类型。 */
function blankFlowScenes() {
  return {
    file: '', mtime: 0, loading: false, tried: '', loaded: false, error: '',
    scenes: { sections: {}, entries: [] },
    draft: { startend: '', process: '' },
    // 快捷卡片上的高度区间（米）：两个都填才写 `高0~8m`；不填就走区域 Z 范围
    heights: { startend: { min: '', max: '' }, process: { min: '', max: '' } },
    // 不预先选中任何一项：输入框空着时下拉也空着，第一项才点得动（原生 select 选中同一项不发 change）
    pick: { startend: '', process: '' },
    newType: 'core',
  };
}

/** 3D 吸附默认：UE5.9 的 位置 10cm / 旋转 10° / 缩放 25%；三类各自可开关、可改档。 */
const SNAP3D_DEFAULT = Object.freeze({
  move: Object.freeze({ on: true, step: 0.1 }),
  rotate: Object.freeze({ on: true, step: 10 }),
  scale: Object.freeze({ on: true, step: 0.25 }),
});

function normalizeSnap3d(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const key of ['move', 'rotate', 'scale']) {
    const value = src[key] && typeof src[key] === 'object' ? src[key] : {};
    const step = Number(value.step);
    out[key] = {
      on: value.on == null ? SNAP3D_DEFAULT[key].on : Boolean(value.on),
      step: Number.isFinite(step) && step > 0 ? step : SNAP3D_DEFAULT[key].step,
    };
  }
  return out;
}

function readSnap3d() {
  try { return normalizeSnap3d(JSON.parse(window.localStorage.getItem('lw.snap3d') || 'null')); } catch { return normalizeSnap3d(null); }
}

function writeSnap3d(value) {
  try { window.localStorage.setItem('lw.snap3d', JSON.stringify(normalizeSnap3d(value))); } catch { /* 忽略 */ }
}

const state = {
  doc: null,
  model: null,
  file: null,
  sha: '',
  project: null,
  selection: null,
  /** 多选集合（PLAN §10.3.4）：selection 是其中「焦点」那一件（右栏 / 手柄 / 量尺用它）。
   *  单选时 selected 恒为 [selection]；空集合时两者都是 null / []。 */
  selected: [],
  /** 双击「进组」后记住是哪一个组：Esc 回到整组。null = 没进组。 */
  groupEnter: null,
  /** 阵列弹窗的当前输入（弹窗关闭早于 onChoice，值要先收在这里）。 */
  arrayDraft: null,
  /** 新建关卡弹窗的当前输入（弹窗关闭早于 onChoice，值要先收在这里）。 */
  newLevelDraft: null,
  /** 点墙后的快捷开关：{ toolId, key, hidden, x, y }；空 = 不显示。 */
  wallQuick: null,
  stage: DEFAULT_WORKSPACE_STAGE,
  view: '2d',
  /** 白盒页签里上次是 2D 还是 3D：去流程图 / 概念图页签时 state.view 会变成 figure，回白盒要靠它找回 3D。 */
  whiteboxView: '2d',
  figKind: 'flow',
  /** 流程图页内的三个看法：flow 流程图 / bubble 气泡图 / split 左右分屏（快捷键 1 / 2 / 3）。 */
  flowView: 'flow',
  style: 'schema',
  levelFilter: -1,
  /** 关卡骨架模式（2026-12-19）：只改看 / 改的范围，不写进 level.json。 */
  skeleton: false,
  /** 骨架模式下的标尺提醒（rebuild 时现算）：坡度 / 落点。 */
  skeletonWarnings: [],
  /** 山体提醒（3b-3a，rebuild 时现算）：山体盖住了出生点 / 门洞 / 通道·桥梁·窄檐 / 楼梯（只提醒不拦保存）。 */
  mountainWarnings: [],
  protoState: null,
  /** 上一次读原型库状态失败的原因（读失败时 state.protoState 保留上一次成功状态，不覆盖成空）。 */
  protoStateError: '',
  /** 关卡骨架的剪贴板（Ctrl+C / X / V）：{ items:[{kind:'tool'|'marker', data}], cut }。 */
  clipboard: null,
  /** 白盒左栏上方工具区的高度（CSS px，存 session.railTop）；null = 没拖过，保持原来的自适应高度。 */
  railTop: null,
  /** 白盒左栏下方三个切页：scene 场景 / content 内容 / exp 体验（快捷键 1 / 2 / 3）。 */
  railTab: 'scene',
  /** 开发项检查列表的收起键（区域 / 房间，key 形如 area:A1 / room:A1:T1）：来回切页签保持。 */
  devCheck: {
    collapsed: [], scroll: 0,
    // 2026-12-23：页内四个子页（阶段查看 / 原型需求 / 内容投放 / 引导清单）+ 引导清单的筛选条件。
    tab: 'stages',
    guideFilters: { category: '', verdict: '', devStatus: '', q: '' },
    /** 2026-12-24：默认收起的备注 / 理由的「展开编辑」键（阶段条目 id；引导是 `guide:<id>`）。重绘不丢。 */
    openNotes: [],
    /** 2026-12-24：正在编辑的原型需求行 id（平时显示文本，点一下才进入编辑）。 */
    protoEdit: [],
  },
  /** 阶段查看（2026-12-20）：硬证据由主进程读；工程级状态读自 BuildWhiteboxTool/阶段查看.json。 */
  stageCheck: { evidence: null, projectState: { items: {} }, loading: false, error: '', levelFile: '' },
  /** 体验页「引导」区的目的分类筛选（'' = 全部）；同时管左栏清单与 2D / 3D 视口，不写关卡。 */
  guideFilter: '',
  /** 引导子节点总开关：默认只显示选中那一条引导的子节点；打开后所有引导的子节点都显示（不写关卡、不持久化）。 */
  guideChildrenOn: false,
  /** 引导挂路线节点选点：正在绑定的引导 id；空 = 不在选点（只影响交互，不进撤销栈）。 */
  guideNodePick: '',
  /** 引导加独立节点选点：正在加子节点的引导 id；空 = 不在选点。 */
  guideChildPick: '',
  /** 体验页「引导」区正在编辑的分类（新增 / 改名）：{ id, name } | null。不写关卡。 */
  guideCatDraft: null,
  /** 目标设计（2026-12-30，体验层）：放点 / 选引导项关联 / 正在编辑的文字 / 悬停 / 拖顺序。只影响界面，不进撤销栈。 */
  goalPlace: false,
  goalLinkMid: '',
  goalEditing: null,
  goalHoverMid: '',
  goalSortDrag: '',
  /** 武装「新建引导」时记下创建前的选区（元素 refs）：落点一放就把它们按「吸引注意」带进去。 */
  guidePendingLinks: [],
  /** 3D 高度标注开关：默认开；只影响覆盖层，不写 session / localStorage。 */
  heightLabels: true,
  /** 量尺（PLAN §10.3.2）：只读、不写 level.json；points = [{x,y,z,kind,label}]，hover 是鼠标那一点。 */
  measure: { on: false, points: [], hover: null },
  /** 2026-12-26 局部调整：当前打开的 toolId / 正在改的那一块 / 是否在 2D 拖新选区。只在本机。 */
  localFloor: null,
  /** 巡逻轨迹预览（只动 2D 图标，不改 pos / 不进撤销栈）：播着时任何实际编辑都会关掉。 */
  patrolPreview: false,
  /** 地图选点模式：正在追加航点的 marker id；空 = 不在选点（只影响交互，不进撤销栈）。 */
  patrolPicking: '',
  /** 按 R 快捷归属：记住当前选中的怪物 id 列表；空 = 不在选点。只影响交互，不进撤销栈。 */
  summonAssignIds: [],
  /** 路线选点模式：正在追加节点的路线 id；空 = 不在选点（只影响交互，不进撤销栈）。 */
  // 网状路线工具：active = 左栏「体验」页签激活；mode = '' | 'place' | 'connect'
  routeTool: { active: false, mode: '', kind: 'main', fromNodeId: '' },
  routeFilter: 'all',
  routeLastNodeId: '',
  routeDrag: null,
  routeAnim: null,
  routeToastKey: '',
  snap: (() => {
    try { return window.localStorage.getItem('lw.snap') !== 'off'; } catch { return true; }
  })(),
  axisMode: (() => {
    try {
      const saved = window.localStorage.getItem('lw.axisMode');
      return saved === 'unity' ? 'unity' : 'ue';
    } catch { return 'ue'; }
  })(),
  /** 3D 变换坐标空间：world = 世界坐标；local = 当前焦点构件自身坐标（Z 键 / 左上角两个状态切换）。 */
  coordSpace: (() => {
    try { return window.localStorage.getItem('lw.coordSpace') === 'local' ? 'local' : 'world'; } catch { return 'world'; }
  })(),
  /** 3D 变换模式（2026-12-26）：move 移动 / rotate 旋转 / scale 缩放；只记本机，不写关卡。 */
  transformMode: (() => {
    try {
      const m = window.localStorage.getItem('lw.transformMode');
      return m === 'rotate' || m === 'scale' ? m : 'move';
    } catch { return 'move'; }
  })(),
  /** 3D 吸附：三类各自开关 + 步长（位置米 / 旋转度 / 缩放倍数）。 */
  snap3d: readSnap3d(),
  dirty: false,
  /** 最近一次载入 / 保存时的内容签名（忽略版本与更新时间）：用来判断保存有没有实际改动。 */
  savedSignature: '',
  history: [],
  future: [],
  issues: [],
  validation: { status: 'idle', at: '', message: '' },
  figArea: '',
  /** 概念图左栏「添加区域」选中的流程图节点；空 = 用第一个可建节点的节点。 */
  flowAreaId: '',
  /** 流程图编辑器实时报上来的节点（含还没保存的新节点）：概念图下拉用它即时更新。 */
  liveFlowNodes: null,
  /** 流程图 .drawio 里手填的节点高度区间：level.json 还没写进去时给概念图兜底（只补缺，不改数据）。 */
  flowFileNodes: null,
  /** drawio cell id → level.json 节点 id：概念图里按未保存节点建的组件在流程图保存后换绑。 */
  flowCellRemap: {},
  /** 概念图组件高度超出流程图节点区间时的提示（数组；空 = 正常）。 */
  figWarn: null,
  figBusy: false,
  figErr: '',
  sideTab: 'props',
  sideOpen: false,
  collapsedGroups: [],
  /** 右栏折叠（TASK-038）：明确收起的区块键；'+' 前缀表示「明确展开」（只用于默认收起的动态区块）。 */
  collapsedSections: [...FOLD_DEFAULT_COLLAPSED],
  /** 外观：深 / 浅，本机存储；只改界面，不写关卡数据。入口是菜单「设置 → 外观」子菜单。 */
  theme: SAVED_THEME,
  /** 界面字号（百分比 80–150）：本机存储，只改本机显示，不写关卡数据。 */
  fontScale: SAVED_FONT_SCALE,
  /** 武装中的地形工具 id；空 = 没在放控件。 */
  tool: '',
  /** 通道工具的墙高参数（米）：新建通道用；选中通道后改左栏会改当前通道。 */
  toolWallHeight: 3,
  /** 通道起点高度按「第一点点中的构件」取时认哪一类（2026-12-13 用户口径）：
   *  'ground' = 仅以地面（能站的承托面）判断；'any' = 以任意组件判断（墙顶 / 圆锥 / 门窗也算）。
   *  武装通道时视口底部提示「按 TAB 切换」，只影响本次会话，不写关卡数据也不写 session。 */
  corridorStartHeight: 'ground',
  /** 新建构件 / 放置工具的默认参数：本机全局，只影响下一次创建。 */
  creationDefaults: (() => {
    try { return readCreationDefaults(window.localStorage); } catch { return normalizeCreationDefaults(null); }
  })(),
  /** 设置弹窗的当前输入（弹窗关闭早于 onChoice，值要先收在这里）。 */
  settingsDraft: null,
  /** LW_SHOT 截图用的自然光预览开关（只盖内存里的 3D 预览，不改关卡数据）。 */
  sunlightPreview: null,
  /** 概括图参考层：显示 / 隐藏；看哪一层只跟楼层条（选中 1F 就只显示 1F，「总览」= 全部层）。 */
  overlayOn: true,
  /** 已保存概括图的解析结果；items 是全量，按楼层过滤后交给视图。 */
  concept: {
    key: '', loading: false, path: '', mtime: 0, error: '',
    items: [], layers: [], fallback: false, truncated: false,
  },
  palette: { open: false, query: '', index: 0, items: [] },
  modals: [],
  /** 内容设计页签里的页面：'doc' 文档 / 'monster' 怪物设计（只影响界面）。 */
  docPage: 'doc',
  /** 怪物设计页面：展开行 / 类型筛选 / 搜索 / 新建草稿 / 名字聚焦 / 效果图缓存（只影响界面，不写关卡）。 */
  monsterPage: {
    open: [], tierFilter: '', query: '', draft: null, draftError: '', focusName: '', images: {}, imageLoading: {},
  },
  /** 刚放下的六档投放点的两级选择面板：{ markerId, tier, query, lastPick: { tier, name } } | null（不进撤销栈）。 */
  linkPick: null,
  docs: {
    catalog: null,
    file: '',
    loadedFile: '',
    loading: '',
    html: '',
    headings: [],
    error: '',
    text: '',
    mtime: 0,
    eol: '\n',
    bom: false,
    editing: false,
    preview: false,
    draft: null,
    saving: false,
  },
  flowScenes: blankFlowScenes(),
  /** 气泡图概念图：图片相对路径 → { dataUrl, width, height, error }（只放内存，不写关卡）。 */
  conceptImages: {},
  /** 正在读的概念图（避免同一个路径并发重复读）。 */
  conceptImageLoading: {},
  /** 左栏「概念图」这次选的是哪个气泡的图位（再点画布放一处）。 */
  conceptPick: '',
};

let view2d = null;
let view3d = null;
/** 上一次交给 view3d 的模型引用：切页签时引用没变就别 setModel（不然会 build + fitView 重置相机）。 */
let view3dModelRef = null;
/** 3D 镜头现在对应的是不是「这一关」：同一关里在 2D 改过 / 选过东西，切回 3D 也保住镜头；
 *  只有换关卡（loadLevel 的 !sameFile）才清掉，下一次进 3D 按新数据重新适配。 */
let view3dLevelFramed = false;
/** 2D 连续拖整体控件手柄时的原始几何：每次按原始组映射到目标盒，避免二次缩放。 */
let groupDragBase = null;
/** 多选拖动（PLAN §10.3.4）：{ ref, base, applied, units:[{ref, aabb}] }；null = 不是多选拖动。 */
let multiDrag = null;
/** 旋转拖动（2026-12-13）：{ basis, bare, pivot, tools }；null = 没有在转。 */
let rotationEdit = null;
/** 装饰三轴旋转（3D 环）：{ toolId, axis, base }；null = 没有在转。 */
let decorRotateEdit = null;
/** 3D 变换手柄拖动：{ mode, baseDoc, units, axes, pivot, ... }；null = 没在拖。 */
let gizmoEdit = null;
/** 不能用的模式只提示一次，避免选中 / 重算时同一句话刷屏。 */
let gizmoNoticeKey = '';
let figView = null;
let figLoadedKey = '';
let figObjectUrl = '';
/** 内嵌 drawio：流程图用 min 界面（不带图层），概括图用完整界面（图层窗口在「查看」菜单里）。 */
let drawioView = null;
let drawioUi = '';
const drawioViews = {};
let drawioLayers = { layers: [], current: '', error: '' };
/** 楼层条选中了谁：'' = 总览（= 全部层都选中），'2F' = 只这一层。用户没点过时按可见性推（见 figLayerPicked）。 */
let figLayerSel = null;
/** 用户是否亲手点过楼层条（没点过就别把桥中途报的临时状态当成选中）。 */
let figLayerPicked = false;
/** 这次选层是在哪份 level.json 上选的：换关卡后层名要重算，不拿旧的套新图。 */
let figLayerLevel = '';
/** 白盒先选的层还没法交给概括图编辑器（没建 / 正在载入）：等它把图层报上来后应用一次。 */
let figLayerPending = null;
/** 旧版「总览」图层并进 1F 的提示只弹一次（每次载入图重置）。 */
let layersNoteShown = false;
let drawioFile = '';
let drawioMtime = 0;
let drawioToken = 0;
/** 概括图 drawio 的比例尺（px / 米，来自 `<mxfile data-lw-scale>`）：选中组件时用它在标注里换算长宽。 */
let conceptScale = 10;
/** 每个内嵌编辑器（min = 流程图 / kennedy = 概括图）现在载的是哪份图：切页签回来不重灌这份图。
 *  重灌会把编辑器里没保存的改动、选中的楼层、缩放都打回磁盘上的那一版。 */
const drawioLoaded = {};
/** 内置 drawio 能不能用（打包版缺 resources/drawio 时退回只读预览）。 */
let drawioAvailable = false;
/** 每份关卡、每张画布「上次看到哪里」：只记界面取景，写本机存储，不写 level.json。 */
let viewMemory = {};
let viewMemoryWriteTimer = 0;
/** 换到一份关卡后，这份关卡的取景先挂着：对应画布第一次可见时还回去（用一次就删）。 */
let pendingViewMemory = {};
/** 气泡图视图：随流程图页签建一次，之后只在数据 / 主题变化时重画。 */
let bubbleView = null;
let bubbleSaveTimer = 0;
/** 分屏时左侧流程图占的宽度比例（0.25–0.75，只存在这次会话里）。 */
let flowSplitRatio = 0.5;
let flowSplitDragging = false;

/** 引擎构建状态：只由右栏「引擎」页读写（PLAN §10.3.1）。 */
const ueState = {
  entry: null,
  projectDir: '',
  log: [],
  running: false,
  kind: '',
  report: null,
  error: '',
  /** 一键流水线：steps 四步、current 正在跑、done 跑过的、failed 卡住的那步（空 = 没在流水线里）。 */
  pipeline: { steps: [], current: '', done: [], failed: '' },
};

/** 四步的中文名：单步按钮、日志、流水线共用一份。 */
const UE_RUN_LABEL = { backup: '备份', build: '生成', smoke: '冒烟', geometry: '几何校验', drift: '差异审计' };
const UE_PIPELINE_STEPS = ['backup', 'build', 'smoke', 'geometry'];

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function projectDirOf() {
  if (state.project && state.project.dir) return state.project.dir;
  if (!state.file) return '';
  const parts = state.file.split(/[\\/]/);
  // <工程>/BuildWhiteboxTool/<编号>_Level.json → 往上两级
  if (parts.length >= 3 && parts[parts.length - 2] === 'BuildWhiteboxTool') {
    return parts.slice(0, -2).join('\\');
  }
  return parts.slice(0, -1).join('\\');
}

/** 当前关卡是否启用阶段 5（概括鸟瞰图）；没打开关卡按启用算（空态四个页签）。 */
function conceptPlanOn() {
  return conceptPlanEnabled(state.doc);
}

// ---------- 逐区白盒：地形工具 + 概括图参考层 ----------

function blankConcept() {
  return {
    key: '', loading: false, path: '', mtime: 0, error: '',
    // 磁盘解析出的换算基准：实时图元（编辑器内存）也按同一份 origin / scale 换算成米
    origin: null, scale: 10,
    items: [], layers: [], fallback: false, truncated: false,
  };
}

/** 概括图编辑器的实时图元缓存（`concept:items` 报上来的全图 cells）。
 *  key = state.file + '|' + drawioPath：换关卡 / 换图就对不上，自动退回磁盘数据。
 *  parsed 是 overlayFromCells 的结果；实时优先、失败退回磁盘（见 overlayData）。 */
let conceptLive = { key: '', cells: null, parsed: null };

/** 实时缓存的 key：哪份关卡 + 哪份概括图。 */
function conceptLiveKey() {
  const fig = conceptFigure();
  return String(state.file || '') + '|' + (fig ? String(fig.drawioPath || '') : '');
}

/** 实时图元 → 参考层结果：origin / scale 跟已保存的解析结果走（缺 origin 时按区域范围兜底）。 */
function parseConceptLive(cells) {
  const saved = Array.isArray(state.concept.origin) ? state.concept.origin : null;
  const guess = saved ? null : conceptFallbackOrigin();
  const origin = saved || (Array.isArray(guess) ? guess : null);
  const scale = Number.isFinite(Number(state.concept.scale)) && Number(state.concept.scale) > 0
    ? Number(state.concept.scale)
    : 10;
  return overlayFromCells(cells, { origin, scale, fallback: !saved && Boolean(guess) });
}

/** 写入实时图元缓存并立即按当前 origin / scale 换算（解析失败时 overlayData 会退回磁盘）。 */
function setConceptLive(cells, key) {
  conceptLive = { key, cells: Array.isArray(cells) ? cells : null, parsed: null };
  if (conceptLive.cells) conceptLive.parsed = parseConceptLive(conceptLive.cells);
}

/** 磁盘解析拿到新的 origin / scale 后，用同一份实时 cells 重算一遍（切页签前先到的那批图元）。 */
function refreshConceptLiveParsed() {
  if (!conceptLive.cells || conceptLive.key !== conceptLiveKey()) return;
  conceptLive.parsed = parseConceptLive(conceptLive.cells);
}

function clearConceptLive() {
  conceptLive = { key: '', cells: null, parsed: null };
}

/** 实时内容与磁盘解析是不是同一份（保存之后两者一致）：一致就按「已保存」显示。
 *  判定在 concept-overlay.js 的 overlayContentEquals（纯函数，比 items 全部字段 + layers）。 */
function conceptLiveMatchesSaved() {
  const live = conceptLive.parsed;
  if (!live || !live.ok || !Array.isArray(state.concept.items)) return false;
  return overlayContentEquals(live, { items: state.concept.items, layers: state.concept.layers });
}

/** 参考层数据来源：编辑器里载着当前这份图、且实时解析成功 → 用实时的；否则用磁盘的。
 *  实时内容与磁盘一致（没改动 / 刚保存）时按「已保存」显示，避免状态一直挂着「未保存」。
 *  只读口径不变：这份数据只给 view2d / view3d 画，不参与选中、不写回。 */
function overlayData() {
  if (conceptEditorOnCurrentFigure()
    && conceptLive.key === conceptLiveKey()
    && conceptLive.parsed && conceptLive.parsed.ok
    && !conceptLiveMatchesSaved()) {
    return { items: conceptLive.parsed.items, layers: conceptLive.parsed.layers, source: 'live' };
  }
  return { items: state.concept.items, layers: state.concept.layers, source: 'saved' };
}

/** 向概念图编辑器要一次实时图元（编辑器没建 / 还没就绪就跳过）。 */
function requestConceptItems() {
  const view = drawioViews.kennedy;
  if (view && view.isReady() && typeof view.requestConceptItems === 'function') {
    view.requestConceptItems();
  }
}

function conceptFigure() {
  const list = figuresOf('concept');
  return list.length ? list[0] : null;
}

/** 当前操作区域：选中区域 → 它；选中构件 / 标记 → 所属区；否则 null。 */
function currentArea() {
  if (!state.model || !state.selection) return null;
  const sel = state.selection;
  if (sel.type === 'area') return state.model.areas.find((area) => area.id === sel.id) || null;
  if (sel.type === 'shape') {
    const shape = state.model.shapes.find((item) => item.id === sel.id);
    return shape ? state.model.areas.find((area) => area.id === shape.areaId) || null : null;
  }
  if (sel.type === 'marker') {
    const marker = state.model.markers.find((item) => item.id === sel.id);
    return marker ? state.model.areas.find((area) => area.id === marker.areaId) || null : null;
  }
  return null;
}

/** 选中的构件 / 标记所在层（0-based）；区域或没选中返回 null。 */
function selectedLevelIndex() {
  if (!state.model || !state.selection) return null;
  const sel = state.selection;
  if (sel.type === 'shape') {
    const shape = state.model.shapes.find((item) => item.id === sel.id);
    return shape && Number.isInteger(shape.levelIndex) ? shape.levelIndex : null;
  }
  if (sel.type === 'marker') {
    const marker = state.model.markers.find((item) => item.id === sel.id);
    return marker && Number.isInteger(marker.levelIndex) ? marker.levelIndex : null;
  }
  return null;
}

/** 新控件落在哪一层：楼层条 → 选中控件所在层 → 区域 zmin 对应的层。 */
function placementLevelIndex(area) {
  if (!state.model) return 0;
  if (state.levelFilter >= 0) return state.levelFilter;
  const selected = selectedLevelIndex();
  if (selected != null) return selected;
  if (!area || !Array.isArray(area.aabb)) return 0;
  // 楼层 = 区间带：落点 z 落在哪条带就落哪层；带外（区间没盖住）归最低层，别造出不存在层号
  const index = levelIndexFor(state.model.levels, area.aabb[4]);
  return index >= 0 ? index : 0;
}

/** 当前层的落点标高：落点下面有面（平地面 / 平台 / 桥 / 窄檐）就贴它的顶面；
 *  下面没有面就按**选中层的地面**（同层平地面里最低的那块顶面，没有就取区域底面）。
 *  不拿「这一层最高的面」冒充层底：层里有坡道 / 楼梯时（坡顶 4 m、楼梯顶 12.5 m），
 *  旧口径会让空地上新建的房间一直落到那个高度，看起来像「怎么建都在 2F」（2026-12-12 用户拍板）。
 *  **房间类型不吃这条**（2026-12-13）：房间 / 自定义房间 / 矩形平台 / 自定义平台按
 *  「初始点击位置有能站的面 → 选中层的层底 → 1F」三档走 `shared/room-base.js` 的 roomBaseZ()。 */
function walkableTopFor(area, levelIndex, rect = null) {
  if (!area || !Array.isArray(area.aabb)) {
    // 无区域：同层可走面 / 层带下限兜底，不再直接 0（否则会落到带外被下次载入删掉）
    return noAreaPlacementZ({
      levels: (state.model && state.model.levels) || [],
      shapes: (state.model && state.model.shapes) || [],
      levelIndex,
      rect,
    });
  }
  if (!state.model) return area.aabb[4];
  // §9.3.2：窄檐也可走 —— 落点落在檐板上时要能站上去。斜面（坡道 / 楼梯）不当落点面。
  const kinds = new Set(['floor', 'platform', 'bridge', 'ledge']);
  const walkables = state.model.shapes.filter((shape) => shape.areaId === area.id
    && shape.levelIndex === levelIndex
    && kinds.has(shape.kind)
    && isStandSurface(shape));
  if (!walkables.length) return area.aabb[4];
  if (rect) {
    const cx = (rect.x0 + rect.x1) / 2;
    const cy = (rect.y0 + rect.y1) / 2;
    const under = walkables.filter((shape) => cx >= shape.aabb[0] && cx <= shape.aabb[1]
      && cy >= shape.aabb[2] && cy <= shape.aabb[3]);
    if (under.length) return Math.max(...under.map((shape) => shape.aabb[5]));
  }
  // 落点不在任何面下：站这一层的地面（同层平地面里最低的顶面），不拿平台顶 / 坡顶冒充整层地面。
  const floors = walkables.filter((shape) => shape.kind === 'floor');
  if (floors.length) return Math.min(...floors.map((shape) => shape.aabb[5]));
  return area.aabb[4];
}

// ---------- 网状路线（节点 + 线段）的地面高度与画布数据 ----------

/** 某个平面位置的地面标高（老口径）：有区域 → 该区当前层的可走面顶面 / 层地面；没有区域 → 兜底。 */
function routeGroundZAt(x, y) {
  if (!state.model) return 0;
  const rect = { x0: x, x1: x, y0: y, y1: y };
  const areaId = areaIdAtPos(state.doc, [x, y]);
  const area = areaId ? (state.model.areas || []).find((item) => item.id === areaId) || null : null;
  if (!area) {
    const li = state.levelFilter >= 0 ? state.levelFilter : 0;
    return walkableTopFor(null, li, rect);
  }
  const band = levelIndexFor(state.model.levels, area.aabb[4]);
  const li = state.levelFilter >= 0 ? state.levelFilter : (band >= 0 ? band : 0);
  return walkableTopFor(area, li, rect);
}

/** 路线节点用的所有可落面候选（跨层 / 跨区域，见 route-surface.js）。 */
function routeSurfaceCandidatesAt(x, y) {
  return routeSurfaceCandidates((state.model && state.model.shapes) || [], x, y);
}

/**
 * 节点贴地高度：当前楼层上最高的可落面（房间 / 平台 / 桥 / 窄檐 / 楼梯 / 斜面都算），
 * 当前楼层没有候选就退回老口径；没选楼层时先按老口径定高度，再在候选里挑够得着的（≤ 2.5 m）。
 */
function routeNodeGroundZ(x, y) {
  if (!state.model) return 0;
  const cands = routeSurfaceCandidatesAt(x, y);
  if (state.levelFilter >= 0) {
    const pool = cands.filter((c) => c.levelIndex === state.levelFilter);
    if (pool.length) return Math.max(...pool.map((c) => Number(c.z)));
    return routeGroundZAt(x, y);
  }
  const base = routeGroundZAt(x, y);
  let best = null;
  for (const c of cands) {
    if (!best || Math.abs(c.z - base) < Math.abs(best.z - base)) best = c;
  }
  return best && Math.abs(best.z - base) <= 2.5 ? Number(best.z) : base;
}

/** 节点高度：入库的 z 优先；没有（老数据 / 迁移过来的节点）就按当前楼层地面算。 */
function routeNodeZOf(node) {
  const z = Number(node && node.z);
  if (Number.isFinite(z)) return z;
  const p = node && Array.isArray(node.pos) ? node.pos : null;
  const x = p ? Number(p[0]) : NaN;
  const y = p ? Number(p[1]) : NaN;
  return Number.isFinite(x) && Number.isFinite(y) ? routeNodeGroundZ(x, y) : 0;
}

/** 画布用的路线图（不改 doc）：节点带 x / y / z / 区域 / 情绪词，线段带类型。已按类型过滤。 */
function buildRouteGraph(doc) {
  const { nodes, edges } = visibleRouteGraph(doc, state.routeFilter);
  return {
    nodes: nodes.map((node) => {
      const p = Array.isArray(node.pos) ? node.pos : [NaN, NaN];
      return {
        id: String(node.id || ''),
        kind: String(node.kind || 'main'),
        name: String(node.name || ''),
        x: Number(p[0]),
        y: Number(p[1]),
        z: routeNodeZOf(node),
        start: node.start === true,
        end: node.end === true,
        emotion: (Array.isArray(node.emotion) ? node.emotion : [])
          .map((row) => ({ label: String((row && row.label) || '').trim() }))
          .filter((row) => row.label),
        areaId: routeNodeAreaId(doc, node.id),
      };
    }),
    edges: edges.map((edge) => {
      const a = findRouteNode(doc, edge.a);
      const b = findRouteNode(doc, edge.b);
      return {
        id: String(edge.id || ''),
        a: String(edge.a || ''),
        b: String(edge.b || ''),
        oneWay: edge.oneWay === true,
        kind: edgeKindOf(a && a.kind, b && b.kind),
      };
    }),
  };
}

/** 新控件的落点标高：这一层的可走面顶面 / 层地面（有地板时不再从区域底面起算）。 */
function placementZFor(area) {
  if (!area || !Array.isArray(area.aabb)) return walkableTopFor(null, placementLevelIndex(null), null);
  const z = walkableTopFor(area, placementLevelIndex(area));
  return Math.max(area.aabb[4], Math.min(area.aabb[5], z));
}

/** 工具落点高度：跟落点条一样先按「同层」收边 —— 选着 1F 的区域却在 2F 放，不拿 1F 区域的底面冒充 2F。 */
function toolZ() {
  return placementZFor(selectedPlacementArea());
}

// ---------- 装饰贴地 + 挂载（2026-12-11 贴地，2026-12-12 加挂载）----------
// 装饰四类（圆柱 / 圆锥 / 立方体 / 墙）放置与拖动都优先贴到落点下面的承托面；
// 承托面属于哪个构件就挂上去（房间类型 / 通道 / 桥 / 断桥 / 窄檐）。
// 落点下面什么面都没有也能放（2026-12-12 用户拍板）：这时不挂载，停在落点高度。

/** 落点下面最高的承托面；取不到返回 ok:false（不再等于「不许放」，只是没有东西可挂）。 */
function decorGroundAt(point, levelIndex, excludeToolId = '') {
  if (!state.model || !point) return { ok: false, reason: NO_DECOR_GROUND_REASON };
  return decorGround({
    shapes: state.model.shapes || [],
    levelIndex,
    x: point.x,
    y: point.y,
    excludeToolId,
  });
}

/** 装饰工具的落点标高：有承托面就贴上去；没有返回 null（停在落点高度、不挂载）。 */
function decorPlacementZ(rect, levelIndex) {
  const out = decorGroundAt(rectGroundPoint(rect), levelIndex);
  return out.ok ? out.z : null;
}

/** 落点下面托着的构件 id（房间类型 / 通道 / 桥 / 断桥 / 窄檐）；没有就空串。 */
function decorHostForRect(rect, levelIndex) {
  const out = decorGroundAt(rectGroundPoint(rect), levelIndex);
  return out.ok ? decorHostForShape(state.doc, out.shapeId) : '';
}

/** 拖动装饰时按哪一层查地面：楼层条优先，其次这件自己所在的层。 */
function decorLevelIndex(tool) {
  if (state.levelFilter >= 0) return state.levelFilter;
  const own = ((state.model && state.model.shapes) || [])
    .find((shape) => shape && shape.tool === (tool && tool.id) && Number.isInteger(shape.levelIndex));
  return own ? own.levelIndex : 0;
}

/**
 * 工具平移统一入口：装饰四类跟着地面走（有面就贴上、并重新判断挂载；没面就停在落点高度）。
 * 非装饰照旧走 moveTool。
 */
function moveToolGrounded(doc, toolId, delta) {
  const tool = findTool(doc, toolId);
  if (!tool) return false;
  const step = [Number(delta[0]) || 0, Number(delta[1]) || 0, Number(delta[2]) || 0];
  if (!isDecorType(tool.type)) return moveTool(doc, toolId, step);
  const ground = decorGroundAt(decorProbePoint(tool, step), decorLevelIndex(tool), tool.id);
  const dz = ground.ok ? ground.z - (Number(tool.z) || 0) : step[2];
  const moved = moveTool(doc, toolId, [step[0], step[1], dz]);
  if (moved) setDecorHost(doc, toolId, ground.ok ? decorHostForShape(doc, ground.shapeId) : '');
  return moved;
}

/** 装饰拖框预览：有承托面就按真实地面标高示意；没有也照常画（只是不会挂载）。 */
function previewDecorGround(rect) {
  if (!state.model) return { ok: false, reason: NO_DECOR_GROUND_REASON };
  const area = resolveCreateArea(rect);
  return decorGroundAt(rectGroundPoint(rect), placementLevelIndex(area));
}

/** 参考层看哪一层：只跟楼层条（选中 1F / 2F…；「全部」= 总览）。 */
function overlayFloorInfo() {
  return { floor: overlayFloorFor(state.levelFilter) };
}

/** 视图条参考层按钮的上下文：先把全量解析结果按楼层收成一份摘要。
 *  楼层与图层列表跟概念图无关（白盒层级只认流程图），所以非 ready 状态也带上 floor / layerRows。 */
function overlayRailCtx() {
  const info = overlayFloorInfo();
  const base = {
    on: state.overlayOn,
    floor: info.floor,
    layerRows: layerRows(),
  };
  if (!state.model) return { state: 'idle', ...base };
  if (!conceptPlanOn()) return { state: 'off', ...base };
  const fig = conceptFigure();
  if (!fig || !fig.hasDrawio) return { state: 'missing', ...base };
  if (state.concept.loading) return { state: 'loading', ...base };
  if (state.concept.error) return { state: 'error', error: state.concept.error, ...base };
  const data = overlayData();
  const live = data.source === 'live' ? conceptLive.parsed : null;
  const summary = overlaySummary({
    items: data.items,
    layers: data.layers,
    levels: state.model.levels,
    floor: info.floor,
  });
  return {
    state: 'ready',
    ...base,
    ...summary,
    // 数据来源：live = 编辑器内存（含未保存绘制），saved = 磁盘上的 .drawio
    source: data.source,
    fallback: live ? live.fallback : state.concept.fallback,
    truncated: live ? live.truncated : state.concept.truncated,
  };
}

/** 左栏图层列表：**只列白盒楼层**（= 流程图节点手填的高度区间），带区间。
 *  层数不照搬概括图：概括图多出来的旧层在这里不出现（白盒层级受限于流程图）。 */
function layerRows() {
  if (!state.model) return [];
  return (state.model.levels || []).map((level, index) => {
    const z = Number(level && level.z);
    const zmax = level && level.zmax != null ? Number(level.zmax) : null;
    return {
      name: (level && level.name) || `${index + 1}F`,
      floorNo: index + 1,
      levelZ: Number.isFinite(z) ? z : null,
      band: Number.isFinite(zmax) ? { min: z, max: zmax } : null,
      disabled: false,
    };
  });
}

/** 把按当前层过滤后的参考块推给两个视图。
 *  opts.keepView：只换了显隐（参考层开 / 关）时保住 2D 取景，画面不跳、不闪。 */
function syncOverlayViews(opts) {
  // 关卡骨架模式不叠概括图参考层：只看骨架自己的那几样。
  if (state.skeleton) {
    if (view2d) view2d.setOverlay([], false);
    if (view3d) view3d.setOverlay([], false);
    return;
  }
  const info = overlayFloorInfo();
  const data = overlayData();
  // 实时（编辑器内存，含未保存的绘制）优先；没有实时数据就退回磁盘解析结果（改动前的行为）
  const items = data.source === 'live'
    ? overlayForFloor(data.items, info.floor)
    : overlayForFloor(state.concept.items, info.floor);
  if (view2d) view2d.setOverlay(items, state.overlayOn, opts);
  if (view3d) view3d.setOverlay(items, state.overlayOn);
}

function selectedTool() {
  if (!state.doc || !state.selection || state.selection.type !== 'shape') return null;
  const shape = ((state.doc.birdseye || {}).shapes || []).find((item) => item.id === state.selection.id);
  return toolForShape(state.doc, shape);
}

// ---------- 局部调整（2026-12-26 用户确认）：只在单选房间类型构件时出现，在 2D 框选 ----------
const LOCAL_FLOOR_TYPES = new Set(['room', 'polyroom', 'platform', 'polyplatform']);

function localAdjustSelectedTool() {
  if (!state.doc || !state.model) return null;
  const ids = [...new Set(selectedToolIds())];
  if (ids.length !== 1) return null;
  const tool = findTool(state.doc, ids[0]);
  if (!tool || !LOCAL_FLOOR_TYPES.has(tool.type)) return null;
  return tool;
}

function localAdjustCurrent(tool = localAdjustSelectedTool()) {
  if (!tool) return null;
  const info = state.localFloor;
  if (!info || info.toolId !== tool.id) return null;
  const list = localAdjustmentsOf(tool);
  let adj = list.find((a) => String(a.id) === String(info.activeId)) || null;
  if (!adj && list.length) { adj = list[0]; info.activeId = adj.id; }
  return { info, list, adj };
}

function renderLocalAdjustUi() {
  const btn = $('btnLocalAdjust');
  const panel = $('localAdjustPanel');
  if (!btn || !panel) return;
  const tool = localAdjustSelectedTool();
  const box = $('localAdjustPickBox');
  const onCanvas = currentMode() === 'whitebox' && (state.view === '2d' || state.view === '3d');
  if (!tool || !onCanvas) {
    if (state.localFloor) { state.localFloor = null; if (box) box.classList.add('hidden'); }
    btn.classList.add('hidden');
    panel.classList.add('hidden');
    return;
  }
  if (state.localFloor && state.localFloor.toolId !== tool.id) state.localFloor = null;
  btn.classList.remove('hidden');
  btn.classList.toggle('on', Boolean(state.localFloor));
  btn.setAttribute('aria-pressed', state.localFloor ? 'true' : 'false');
  const cur = localAdjustCurrent(tool);
  if (!cur) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    if (box) box.classList.add('hidden');
    return;
  }
  const { info, list, adj } = cur;
  panel.classList.remove('hidden');
  const rows = [`<div class="lap-head"><span class="lap-title">局部调整</span>`
    + `<button type="button" data-lap-act="pick"${info.picking ? ' class="on"' : ''}>${info.picking ? '正在框选…（Esc 取消）' : '＋ 框选新区域'}</button>`
    + `<button type="button" data-lap-act="close">收起</button></div>`];
  if (list.length) {
    rows.push('<div class="lap-row">');
    for (const item of list) {
      rows.push(`<button type="button" data-lap-act="select" data-lap-id="${esc(item.id)}"${adj && item.id === adj.id ? ' class="on"' : ''}>`
        + `${esc(item.id)} · Z${Number(item.offset?.[2] || 0).toFixed(2)} · ${Number(item.angle || 0).toFixed(0)}°</button>`);
    }
    rows.push('</div>');
  }
  if (adj) {
    const off = Array.isArray(adj.offset) ? adj.offset : [0, 0, 0];
    rows.push(`<div class="lap-row"><label>X <input type="number" step="0.1" data-lap-field="x" value="${esc(off[0])}"></label>`
      + `<label>Y <input type="number" step="0.1" data-lap-field="y" value="${esc(off[1])}"></label>`
      + `<label>Z <input type="number" step="0.1" data-lap-field="z" value="${esc(off[2])}"></label></div>`);
    rows.push(`<div class="lap-row"><label>绕边倾斜 <input type="number" step="1" data-lap-field="angle" value="${esc(adj.angle)}"> °</label>`
      + `<label>合页 <select data-lap-field="edge">`
      + [['w', '左边'], ['e', '右边'], ['s', '下边'], ['n', '上边']].map(([id, label]) =>
        `<option value="${id}"${adj.edge === id ? ' selected' : ''}>${label}</option>`).join('')
      + '</select></label></div>');
    rows.push(`<div class="lap-row"><button type="button" class="danger" data-lap-act="delete" data-lap-id="${esc(adj.id)}">删除这块调整</button>`
      + `<button type="button" data-lap-act="pick">再框一块</button></div>`);
  }
  rows.push('<div class="lap-tip">三轴偏移是米，角度是度；正角度把远离合页的一侧抬起。改数值或拖 2D 坐标轴会即时生效。</div>');
  panel.innerHTML = rows.join('');
}

function beginLocalAdjustPick() {
  const tool = localAdjustSelectedTool();
  if (!tool || !state.localFloor) return;
  state.localFloor.picking = true;
  state.localFloor.drag = null;
  const box = $('localAdjustPickBox');
  if (box) box.classList.add('hidden');
  if (state.view !== '2d') setView('2d');
  toast('在 2D 俯视图的地面上按住左键拖一个矩形框；Esc 取消', 'ok');
  renderViewbar();
}

function endLocalAdjustPick() {
  if (!state.localFloor) return;
  state.localFloor.picking = false;
  state.localFloor.drag = null;
  const box = $('localAdjustPickBox');
  if (box) box.classList.add('hidden');
  renderViewbar();
}

function localAdjustPointerDown(event) {
  const info = state.localFloor;
  if (!info || !info.picking || event.button !== 0) return;
  if (state.view !== '2d' || !view2d) return;
  event.preventDefault();
  event.stopPropagation();
  info.drag = {
    pointerId: event.pointerId, x0: event.clientX, y0: event.clientY,
    x1: event.clientX, y1: event.clientY,
  };
  try { view2d.getSvg().setPointerCapture(event.pointerId); } catch {}
  localAdjustPaintPickBox();
}

function localAdjustPointerMove(event) {
  const info = state.localFloor;
  if (!info || !info.picking || !info.drag || event.pointerId !== info.drag.pointerId) return;
  event.preventDefault();
  event.stopPropagation();
  info.drag.x1 = event.clientX;
  info.drag.y1 = event.clientY;
  localAdjustPaintPickBox();
}

function localAdjustPaintPickBox() {
  const box = $('localAdjustPickBox');
  const drag = state.localFloor && state.localFloor.drag;
  if (!box) return;
  if (!drag) { box.classList.add('hidden'); return; }
  const left = Math.min(drag.x0, drag.x1);
  const top = Math.min(drag.y0, drag.y1);
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  box.style.width = `${Math.abs(drag.x1 - drag.x0)}px`;
  box.style.height = `${Math.abs(drag.y1 - drag.y0)}px`;
  box.classList.remove('hidden');
}

function localAdjustPointerUp(event) {
  const info = state.localFloor;
  if (!info || !info.picking || !info.drag || event.pointerId !== info.drag.pointerId) return;
  event.preventDefault();
  event.stopPropagation();
  const drag = info.drag;
  info.drag = null;
  const box = $('localAdjustPickBox');
  if (box) box.classList.add('hidden');
  if (Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0) < 6) return;
  const a = view2d.clientToWorld(drag.x0, drag.y0);
  const b = view2d.clientToWorld(drag.x1, drag.y1);
  const step = state.snap ? 0.1 : 0.01;
  const snap = (v) => Math.round(v / step) * step;
  const rect = [snap(Math.min(a[0], b[0])), snap(Math.max(a[0], b[0])),
    snap(Math.min(a[1], b[1])), snap(Math.max(a[1], b[1]))];
  snapshot();
  const out = addLocalAdjustment(state.doc, info.toolId, rect);
  if (!out.ok) {
    state.history.pop();
    flashCenterMessage(out.reason || '这块选区加不上', 'bad');
    renderViewbar();
    return;
  }
  info.activeId = out.adjustment.id;
  info.picking = false;
  state.dirty = true;
  commitEdit();
  renderAll();
  toast(`已加局部调整 ${out.adjustment.id}`, 'ok');
}

function localAdjustPointerCancel(event) {
  const info = state.localFloor;
  if (!info || !info.drag) return;
  if (event && event.pointerId != null && event.pointerId !== info.drag.pointerId) return;
  info.drag = null;
  const box = $('localAdjustPickBox');
  if (box) box.classList.add('hidden');
}

function localAdjustCommand(action, id, field, value) {
  const tool = localAdjustSelectedTool();
  const cur = tool ? localAdjustCurrent(tool) : null;
  if (!tool || !cur) return;
  if (action === 'pick') { beginLocalAdjustPick(); return; }
  if (action === 'close') { state.localFloor = null; renderAll(); return; }
  if (action === 'select') { cur.info.activeId = id; renderViewbar(); return; }
  if (action === 'delete') {
    snapshot();
    const out = removeLocalAdjustment(state.doc, tool.id, id);
    if (!out.ok) { state.history.pop(); flashCenterMessage(out.reason || '这块调整删不掉', 'bad'); renderAll(); return; }
    state.localFloor.activeId = '';
    state.dirty = true;
    commitEdit();
    renderAll();
    return;
  }
  if (action === 'field') {
    const adj = cur.adj;
    if (!adj) return;
    let patch = null;
    if (field === 'x' || field === 'y' || field === 'z') {
      const v = Number(value);
      if (!Number.isFinite(v)) { flashCenterMessage('请输入有效数字', 'bad'); renderAll(); return; }
      const off = (Array.isArray(adj.offset) ? adj.offset : [0, 0, 0]).map(Number);
      off[{ x: 0, y: 1, z: 2 }[field]] = v;
      patch = { offset: off };
    } else if (field === 'angle') {
      const v = Number(value);
      if (!Number.isFinite(v)) { flashCenterMessage('请输入有效角度', 'bad'); renderAll(); return; }
      patch = { angle: v };
    } else if (field === 'edge') {
      patch = { edge: value };
    }
    if (!patch) return;
    snapshot();
    const out = setLocalAdjustment(state.doc, tool.id, adj.id, patch);
    if (!out.ok) { state.history.pop(); flashCenterMessage(out.reason || '这次调整不成立', 'bad'); renderAll(); return; }
    state.dirty = true;
    commitEdit();
    renderAll();
  }
}

// ---------- 点墙快捷键：鼠标左侧 30px 的「隐藏 / 显示这一段墙（H）」+「替换为栏杆（G）」 ----------
/** 选中的构件如果是某面墙的墙段，给出快捷开关的目标；否则 null。
 *  房间 / 自定义房间 / 通道的墙：H 隐藏 + G 换栏杆；
 *  单独创建的装饰墙：2026-12-13 起没有隐藏入口，只保留 G 换栏杆。 */
function wallQuickTarget(ref, point) {
  if (!ref || ref.type !== 'shape' || !point || !state.model || !state.doc) return null;
  const shape = state.model.shapes.find((item) => item.id === ref.id) || null;
  if (!shape || !shape.tool) return null;
  const key = wallKeyFromPart(shape.part);
  if (!key) return null;
  const tool = (state.model.tools || []).find((item) => item.id === shape.tool) || null;
  if (!tool) return null;
  const hideable = wallKeysOf(state.doc, tool).includes(key);
  const railable = railKeysOf(state.doc, tool).includes(key);
  if (!hideable && !railable) return null;
  return {
    toolId: tool.id,
    key,
    hideable,
    railable,
    hidden: hiddenWallsOf(tool).includes(key),
    railed: wallRailed(tool, key),
    x: Number(point.x) || 0,
    y: Number(point.y) || 0,
  };
}

/** 画布选中后调用：点的是墙就出快捷开关，点别的 / 空白就收起来。 */
function updateWallQuick(ref, point) {
  state.wallQuick = wallQuickTarget(ref, point);
  renderWallQuick();
}

function clearWallQuick() {
  if (!state.wallQuick) return;
  state.wallQuick = null;
  renderWallQuick();
}

/** 按数据实时刷新按钮文案 / 位置：墙高亮与按钮永远跟 level.json 一致。 */
function renderWallQuick() {
  const btn = $('wallQuick');
  if (!btn) return;
  const q = state.wallQuick;
  const tool = q && state.doc ? findTool(state.doc, q.toolId) : null;
  const canHide = Boolean(q && tool && wallKeysOf(state.doc, tool).includes(q.key));
  const canRail = Boolean(q && tool && railKeysOf(state.doc, tool).includes(q.key));
  if (!q || !tool || (!canHide && !canRail)) {
    if (q) state.wallQuick = null;
    btn.classList.add('hidden');
    renderShortcutHints();
    return;
  }
  const liveHidden = hiddenWallsOf(tool).includes(q.key);
  const liveRailed = wallRailed(tool, q.key);
  if (liveHidden !== q.hidden || liveRailed !== q.railed || q.hideable !== canHide || q.railable !== canRail) {
    state.wallQuick = { ...q, hidden: liveHidden, railed: liveRailed, hideable: canHide, railable: canRail };
  }
  const label = wallKeyLabel(tool, q.key);
  const buttons = [];
  if (canHide) {
    const hideTitle = liveHidden ? '显示这段墙（生成时 UE 会重新建出来）' : '隐藏这段墙（2D / 3D / 构建包 / UE 都不建）';
    buttons.push(`<button type="button" class="wall-quick-btn" data-wall-quick="hide" title="${hideTitle}">${liveHidden ? `显示${label}` : `隐藏${label}`}（H）</button>`);
  }
  if (canRail) {
    const railTitle = liveRailed ? '恢复为实心墙（挂在墙上的门窗 / 窄檐跟着回来）' : '把这段墙换成 1 m 高的栏杆（可再按一次恢复）';
    buttons.push(`<button type="button" class="wall-quick-btn${liveRailed ? ' on' : ''}" data-wall-quick="rail" title="${railTitle}">${liveRailed ? '恢复为墙' : '替换为栏杆'}（G）</button>`);
  }
  btn.innerHTML = buttons.join('');
  btn.classList.remove('hidden');
  // 整组按钮右边缘落在鼠标左侧 30px；左边放不下就翻到鼠标右侧。
  const width = btn.offsetWidth || 96;
  const height = btn.offsetHeight || 26;
  const margin = 10;
  let left = q.x - 30 - width;
  if (left < margin) left = Math.min(q.x + 30, window.innerWidth - width - margin);
  const top = Math.max(margin, Math.min(q.y - height / 2, window.innerHeight - height - margin));
  btn.style.left = `${Math.round(left)}px`;
  btn.style.top = `${Math.round(top)}px`;
  renderShortcutHints();
}

/** 快捷开关：隐藏 / 显示当前这段墙；按钮留在原处，可以再点回来。 */
function toggleWallQuick() {
  const q = state.wallQuick;
  if (!q || !state.doc) return;
  const tool = findTool(state.doc, q.toolId);
  if (!tool) { clearWallQuick(); return; }
  const label = wallKeyLabel(tool, q.key);
  snapshot();
  const out = setToolWallHidden(state.doc, q.toolId, q.key, !q.hidden);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '墙体显示改不了', 'bad');
    return;
  }
  state.dirty = true;
  commitEdit();
  // 新 model 已经 rebuild：先把失效的选中件落到同工具还存在的构件上，再刷 2D / 3D。
  // （选中旧 shape id 直接进 view2d.setModel 会在选中框那里读到空；必须在这里先修好。）
  const sel = state.selection;
  const stillThere = sel && sel.type === 'shape'
    && state.model.shapes.some((shape) => shape.id === sel.id);
  if (!stillThere) {
    // 显示回墙时新 shape 的 id 会变：优先落回同一面墙（栏杆件 part 仍是 wall:…）。
    const fallback = state.model.shapes.find((shape) => shape.tool === q.toolId
      && wallKeyFromPart(shape.part) === q.key)
      || state.model.shapes.find((shape) => shape.tool === q.toolId) || null;
    select(fallback ? { type: 'shape', id: fallback.id } : null);
  }
  renderAll();
  renderWallQuick();
  toast(out.hidden ? `已隐藏 ${label}` : `已显示 ${label}`, 'ok');
}

/** 快捷开关：把当前这段墙换成栏杆 / 恢复为墙；按钮留在原处，可再点回来。 */
function toggleWallRailingQuick() {
  const q = state.wallQuick;
  if (!q || !state.doc) return;
  const tool = findTool(state.doc, q.toolId);
  if (!tool) { clearWallQuick(); return; }
  const label = wallKeyLabel(tool, q.key);
  const nextRailed = !wallRailed(tool, q.key);
  snapshot();
  const out = setToolWallRailing(state.doc, q.toolId, q.key, nextRailed);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '替换为栏杆改不了', 'bad');
    return;
  }
  state.dirty = true;
  commitEdit();
  // 换栏杆 / 恢复墙会换掉 shape id：先修选中再刷画布，优先落回同一面墙的新形状（part 仍是 wall:…）。
  const sel = state.selection;
  const stillThere = sel && sel.type === 'shape'
    && state.model.shapes.some((shape) => shape.id === sel.id);
  if (!stillThere) {
    const fallback = state.model.shapes.find((shape) => shape.tool === q.toolId
      && wallKeyFromPart(shape.part) === q.key)
      || state.model.shapes.find((shape) => shape.tool === q.toolId) || null;
    select(fallback ? { type: 'shape', id: fallback.id } : null);
  }
  renderAll();
  renderWallQuick();
  toast(nextRailed ? `已把${label}替换为栏杆` : `已把${label}恢复为墙`, 'ok');
}

// ---------- 视口顶部中央：隐藏 / 显示全部墙体 + 显示重叠墙体（选中房间 / 通道 / 装饰墙时出现） ----------

/** 选中的构件属于哪个能隐藏墙的工具；没有就 null。
 *  2026-12-13 用户拍板：装饰四类（圆柱 / 圆锥 / 立方体 / 单独创建的墙）都没有隐藏入口，
 *  顶部那个位置统一改放「从构件上取下」（只在挂着宿主时出现）。 */
function roomWallsQuickInfo() {
  if (!state.doc || !state.selection || state.selection.type !== 'shape') return null;
  const tool = selectedTool();
  if (!tool) return null;
  const keys = wallKeysOf(state.doc, tool);
  const detach = isDecorType(tool.type) && Boolean(tool.host);
  if (!keys.length && !detach) return null;
  const hidden = hiddenWallsOf(tool).filter((key) => keys.includes(key));
  return { tool, total: keys.length, hiddenCount: hidden.length, detach };
}

function stopRoomWallsQuick() {
  const el = $('roomWallsQuick');
  if (el) el.classList.add('hidden');
}

/** 顶部中央固定条：按钮 1 = 隐藏 / 显示全部墙体；按钮 2 = 显示重叠墙体（只在 room / polyroom 上出）；
 *  装饰四类（圆柱 / 圆锥 / 立方体 / 单独创建的墙）只出「从构件上取下」。
 *  位置由 CSS 固定（视口顶部中央），不再跟着房间中心走。 */
function renderRoomWallsQuick() {
  const el = $('roomWallsQuick');
  if (!el) return;
  const info = roomWallsQuickInfo();
  const show = info && !state.tool && !state.measure.on
    && currentMode() === 'whitebox' && (state.view === '2d' || state.view === '3d');
  if (!show) { stopRoomWallsQuick(); return; }
  const allHidden = info.total > 0 && info.hiddenCount >= info.total;
  const overlapCapable = OVERLAP_WALL_TYPES.includes(info.tool.type);
  const overlapOn = overlapCapable && showOverlapWallsOf(info.tool);
  const buttons = [];
  if (info.total > 0) {
    if (!allHidden) {
      buttons.push(`<button type="button" class="rw-btn${info.hiddenCount === 0 ? ' primary' : ''}" data-action="room-walls-hide">隐藏全部墙体</button>`);
    }
    if (info.hiddenCount > 0) {
      buttons.push(`<button type="button" class="rw-btn${allHidden ? ' primary' : ''}" data-action="room-walls-show">显示全部墙体</button>`);
    }
  }
  if (overlapCapable) {
    buttons.push(`<button type="button" class="rw-btn${overlapOn ? ' primary' : ''}" data-action="room-overlap-walls-toggle" title="这个房间和别的房间重叠时，重叠区的墙不再自动隐藏（存进关卡，UE 也照它建）">${overlapOn ? '重叠墙体已显示' : '显示重叠墙体'}</button>`);
  }
  if (info.detach) {
    buttons.push(`<button type="button" class="rw-btn primary" data-action="detach-decor" title="原地变成自由摆放：不再跟着下面的构件移动 / 缩放 / 删除">从构件上取下</button>`);
  }
  const key = `${info.tool.id}|${info.hiddenCount}/${info.total}|${overlapOn ? 1 : 0}|${info.detach ? 1 : 0}`;
  if (el.dataset.state !== key) {
    el.innerHTML = buttons.join('');
    el.dataset.state = key;
  }
  el.classList.remove('hidden');
}

/** 2D 顶部读数：选中件「站在上面的那个面」的标高（2026-12-13 用户拍板：2D 看不到高度，选中就给数）。
 *  取不到时退回几何底面；口径写在 shared/height-labels.js 的 standingElevation 里。
 *  顶部墙体 / 取下按钮那一排显示时，读数往下让一行，不压按钮。 */
function renderSelectionHeight() {
  const el = $('selHeight');
  if (!el) return;
  const onCanvas = currentMode() === 'whitebox' && state.view === '2d';
  const elevation = onCanvas && state.model && state.selection
    ? standingElevation(state.model, state.selection)
    : null;
  if (!Number.isFinite(elevation)) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = `高度：${elevation.toFixed(2)}米`;
  const bar = $('roomWallsQuick');
  el.classList.toggle('pushed', Boolean(bar) && !bar.classList.contains('hidden'));
  el.classList.remove('hidden');
}

/** 一次隐藏 / 显示这个工具的全部墙；改完保持选中同一工具还存在的构件。 */
function applyAllToolWalls(tool, hide) {
  if (!tool || !state.doc) return;
  const total = wallKeysOf(state.doc, tool).length;
  snapshot();
  const out = setToolAllWallsHidden(state.doc, tool.id, hide);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '墙体显示改不了', 'bad');
    renderSide();
    return;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  const sel = state.selection;
  const stillThere = sel && sel.type === 'shape'
    && state.model.shapes.some((shape) => shape.id === sel.id);
  if (!stillThere) {
    const fallback = state.model.shapes.find((shape) => shape.tool === tool.id) || null;
    select(fallback ? { type: 'shape', id: fallback.id } : null);
  }
  renderRoomWallsQuick();
  toast(hide ? `已隐藏全部 ${total} 面墙` : '已显示全部墙体', 'ok');
}

/** 开 / 关「显示重叠墙体」（只影响选中的这一间房）：走 snapshot + commitEdit，失败回滚并 toast。 */
function applyToolOverlapWalls(tool, show) {
  if (!tool || !state.doc) return;
  snapshot();
  const out = setToolShowOverlapWalls(state.doc, tool.id, show);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '重叠墙体开关改不了', 'bad');
    renderSide();
    return;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  const sel = state.selection;
  const stillThere = sel && sel.type === 'shape'
    && state.model.shapes.some((shape) => shape.id === sel.id);
  if (!stillThere) {
    const fallback = state.model.shapes.find((shape) => shape.tool === tool.id) || null;
    select(fallback ? { type: 'shape', id: fallback.id } : null);
  }
  renderRoomWallsQuick();
  toast(out.show ? '这个房间的重叠区墙体已显示' : '重叠区墙体恢复自动隐藏', 'ok');
}

/** 把选中的装饰从宿主上取下（原地变成自由摆放）。
 *  四类装饰（圆柱 / 圆锥 / 立方体 / 单独创建的墙）的入口都在视口顶部中央（2026-12-13 用户拍板）。 */
function detachSelectedDecor() {
  const tool = selectedTool();
  if (!tool || !isDecorType(tool.type) || !tool.host) return false;
  snapshot();
  const out = setDecorHost(state.doc, tool.id, '');
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '取不下来', 'bad');
    return false;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  toast(`已把${toolLabel(tool.type)} ${tool.id} 从构件上取下（原地变成自由摆放）`, 'ok');
  return true;
}

function toolPreviewWidth() {
  if (!state.model) return 1.04;
  const auto = metricsDoor(state.model.metrics).width;
  const custom = Number((state.creationDefaults.values || {})['door.width']);
  return Number.isFinite(custom) ? Math.max(auto, custom) : auto;
}

/** 2D 起草预览带的外半宽：与 createToolFromCanvas 实际建出来的通道同源（净宽/2 + 墙厚）。 */
function toolPathHalf(widget) {
  if (!widget || !widget.path) return 0;
  const width = toolPathWidth(widget.id, state.creationDefaults);
  const half = (Number(width) || 2.4) / 2;
  const side = widget.id === 'bridge' || widget.id === 'brokenbridge' ? 'bridge' : 'corridor';
  const thickness = Number((state.creationDefaults.values || {})[`${side}.wallThickness`]) || 0;
  return half + thickness;
}

function syncToolViews() {
  // 标记工具 id 形如 marker:<kind>，不在 TOOLS 里：单独传一个带 kind 的武装态。
  const isMarker = String(state.tool || '').startsWith('marker:');
  const markerKind = isMarker ? String(state.tool).slice('marker:'.length) : '';
  const isModelTool = String(state.tool || '').startsWith('model:');
  const isTriggerZone = state.tool === 'trigger-zone';
  const isWaterTool = String(state.tool || '').startsWith('water:');
  const waterKind = isWaterTool ? String(state.tool).slice('water:'.length) : '';
  const isGuideTool = String(state.tool || '').startsWith('guide:');
  // mech: = 内容 → 机关按钮（按设计卡 id）；mech-builtin: = 左栏通道组内置机关按钮（批次③a，按原型 id）。
  const isMechTool = String(state.tool || '').startsWith('mech:') || isRailBuiltinMechTool(state.tool);
  const widget = !isMarker && !isModelTool && !isTriggerZone && !isWaterTool && !isGuideTool && state.tool ? toolById(state.tool) : null;
  if (view2d) {
    view2d.setTool(isGuideTool ? { id: String(state.tool) }
      : isMechTool ? { id: String(state.tool) }
      : isTriggerZone ? { id: 'trigger-zone' }
      : isWaterTool ? { id: String(state.tool), path: true, closed: waterKind === 'pool' || waterKind === 'sea' }
      : isMarker ? { id: String(state.tool), kind: markerKind }
      : isModelTool ? { id: String(state.tool), kind: 'model' }
      : widget ? {
        id: widget.id,
        wallMounted: Boolean(widget.wallMounted),
        path: Boolean(widget.path),
        closed: Boolean(widget.closed),
        decor: widget.cat === 'decor',
        previewWidth: toolPreviewWidth(),
        pathHalf: toolPathHalf(widget),
        startHeightMode: startHeightMode(state.corridorStartHeight),
      } : null);
  }
  if (view3d) {
    view3d.setTool(isGuideTool ? { id: String(state.tool) } : isMechTool ? { id: String(state.tool) } : isTriggerZone ? { id: 'trigger-zone' } : isWaterTool ? { id: String(state.tool), path: true, closed: waterKind === 'pool' || waterKind === 'sea' } : isMarker ? { id: String(state.tool), kind: markerKind } : isModelTool ? { id: String(state.tool), kind: 'model' } : widget ? {
      id: widget.id,
      path: Boolean(widget.path),
      closed: Boolean(widget.closed),
      decor: widget.cat === 'decor',
      startHeightMode: startHeightMode(state.corridorStartHeight),
    } : null, toolZ());
  }
}

function railWallHeight() {
  const tool = selectedTool();
  if (tool && tool.type === 'corridor') return tool.wallHeight;
  return state.toolWallHeight;
}

function renderToolRail() {
  const host = $('toolRail');
  const content = $('contentRail');
  const tabs = $('railTabs');
  if (!host && !content) return;
  const overlay = overlayRailCtx();
  const ctx = {
    model: state.model,
    doc: state.doc,
    selection: state.selection,
    tool: state.tool,
    overlay,
    toolWallHeight: railWallHeight(),
    railTab: state.railTab,
    guideFilter: state.guideFilter,
    guideChildrenOn: state.guideChildrenOn,
    guideCatDraft: state.guideCatDraft,
    goalPlace: state.goalPlace,
    goalLinkMid: state.goalLinkMid,
    skeleton: Boolean(state.skeleton),
    conceptPick: state.conceptPick,
    conceptImages: state.conceptImages,
  };
  if (state.skeleton) {
    // 关卡骨架：楼层 / 参考图 / 三切页都不出现，左栏只有骨架那几样工具。
    if (host) host.innerHTML = '';
    if (tabs) tabs.innerHTML = '';
    if (content) content.innerHTML = skeletonRailHtml(ctx);
    updateRefButton(overlay);
    return;
  }
  if (host) host.innerHTML = terrainToolHtml(ctx);
  if (tabs) tabs.innerHTML = railTabsHtml(ctx);
  if (content) content.innerHTML = terrainContentHtml(ctx);
  updateRefButton(overlay);
}

/** 视图条上的参考层按钮：一颗按钮顶原来的「参考层 / 显示 / 状态 / 只读说明」四行。
 *  点一下 = 显示 / 隐藏；完整状态（有效层 / 块数 / 白盒层数 / 异常）与只读口径都放 title。 */
function updateRefButton(overlay = overlayRailCtx()) {
  const btn = $('btnRefLayer');
  if (!btn) return;
  const ready = overlay.state === 'ready';
  const on = ready && Boolean(overlay.on);
  btn.classList.toggle('hidden', !state.model);
  btn.disabled = !ready;
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  const stateEl = btn.querySelector('.ref-pill-state');
  if (stateEl) {
    stateEl.textContent = ready ? (on ? '显示' : '隐藏')
      : overlay.state === 'loading' ? '读取中' : '不可用';
  }
  const status = overlayStatusText(overlay);
  // 一次悬停把原来三行说清：有效层 / 块数 / 层数 / 异常 + 只读 + 怎么切换
  btn.title = ready
    ? `参考层：${status}\n只读、不能选中；选中哪一层就只显示概括图那一层（总览 = 全部层）\n点一下切换显示 / 隐藏`
    : `参考层：${status}`;
}

/** 原地刷新参考层相关按钮与图层行（选楼层 / 选控件 / 开关时不重绘整个工具面板，免得滚动位置跳）。 */
function updateRefRail() {
  const host = $('toolRail');
  const overlay = overlayRailCtx();
  updateRefButton(overlay);
  if (!host) return;
  const floor = Number(overlay.floor);
  const levels = (state.model && state.model.levels) || [];
  const currentName = floor > 0 && levels[floor - 1]
    ? (levels[floor - 1].name || `${floor}F`)
    : '';
  for (const btn of host.querySelectorAll('[data-action="ref-layer"]')) {
    const name = btn.dataset.layer || '';
    const on = name === 'overview' ? !(floor > 0) : name === currentName;
    btn.classList.toggle('on', on);
    const dot = btn.querySelector('.layer-eye');
    if (dot) dot.textContent = on ? '◉' : '○';
  }
}

function toggleOverlay() {
  if (overlayRailCtx().state !== 'ready') return;
  state.overlayOn = !state.overlayOn;
  // 只换显隐：2D 保住取景，否则参考层范围一变整幅图就缩放 / 平移一下（看着像闪）。
  syncOverlayViews({ keepView: true });
  updateRefRail();
  persistSession();
}

/** 白盒楼层条与参考层一起切层；点概念图层行也走这里。 */
function setLevelFilter(index) {
  state.levelFilter = clampLevelFilter(state.model && state.model.levels, index);
  if (view2d) view2d.setLevelFilter(state.levelFilter);
  if (view3d) view3d.setLevelFilter(state.levelFilter);
  syncOverlayViews();
  syncToolViews();
  // 换层 = 2D 自由点的落点高度变了：量尺刷一次（已落的点不动）。
  syncMeasureViews();
  updateRefRail();
  renderViewbar();
  persistSession();
}

/** 点左栏图层某一行：白盒楼层条 + 参考层一起切到该层；总览 = 全部层。
 *  概括鸟瞰图左栏 / drawio 的「图层」窗口有这一层就一起选中（没有就只切白盒）。 */
function setRefLayer(name) {
  if (name === 'overview') {
    setLevelFilter(-1);
    syncConceptToLayer('');
    return;
  }
  if (!name || !state.model) return;
  const index = (state.model.levels || [])
    .findIndex((level, i) => ((level && level.name) || `${i + 1}F`) === name);
  if (index < 0) return;
  setLevelFilter(index);
  syncConceptToLayer(name);
}

// ---------- 白盒左栏三个切页（场景 / 内容 / 体验）+ 开发项检查 ----------
/** 白盒左栏下方三个切页的快捷键：1 场景 / 2 内容 / 3 体验（旧的 1~4 视图快捷键已移除）。 */
const RAIL_TAB_BY_KEY = { '1': 'scene', '2': 'content', '3': 'exp' };

function setRailTab(next) {
  const tab = next === 'content' || next === 'exp' ? next : 'scene';
  if (state.railTab === tab) return;
  state.railTab = tab;
  // 离开体验页就收掉路线工具，并把「激活」同步给两个视图：
  // Ctrl / Alt 快捷放置只认体验页，切到场景 / 内容后画布不能再拦截左键。
  if (tab !== 'exp' && state.routeTool.mode) endRouteTool({ silent: true });
  if (tab !== 'exp') {
    if (state.goalPlace) endGoalPlace({ silent: true });
    if (state.goalLinkMid) endGoalLink({ silent: true });
    if (state.goalEditing) state.goalEditing = null;
  }
  pushRouteTool();
  renderToolRail();
  renderGoalOverlay();
  persistSession();
}

/** 正在输入的「进行中备注」标记 id：同一次输入只拍一次撤销快照（失焦 / 列表重绘后清掉）。 */
let devNoteEditId = '';
/** 点左侧导航后的一小段静默：程序滚动触发的 scroll 事件别把刚点亮的项改掉（用户再滚时照常跟随）。 */
let devCheckNavQuietUntil = 0;

/** 开发项检查列表（F5）：按 state.model 渲染；收起状态在 state.devCheck.collapsed，滚动位置也在 state 里。 */
function renderDevCheck() {
  const host = $('checkHost');
  if (!host) return;
  devNoteEditId = '';
  if (state.devCheck.tab === 'stages' && state.stageCheck.levelFile !== (state.file || '')) {
    loadStageEvidence();
  }
  const keep = Number.isFinite(Number(state.devCheck.scroll)) ? Number(state.devCheck.scroll) : 0;
  host.innerHTML = devCheckHtml({
    model: state.model,
    doc: state.doc,
    devCheckCollapsed: state.devCheck.collapsed,
    devCheckTab: state.devCheck.tab,
    guideFilters: state.devCheck.guideFilters,
    protoState: state.protoState,
    stageCheck: state.stageCheck,
    devCheckOpenNotes: state.devCheck.openNotes,
    protoEdit: state.devCheck.protoEdit,
  });
  host.scrollTop = keep;
  syncDevCheckNavCurrent();
}

/** 点开发项检查里区域 / 房间行：收起或展开（状态存 state，切走再切回来保持不变）。 */
function toggleDevCheckNode(key) {
  if (!key) return;
  const list = Array.isArray(state.devCheck.collapsed) ? state.devCheck.collapsed : [];
  const at = list.indexOf(key);
  if (at >= 0) list.splice(at, 1);
  else list.push(key);
  state.devCheck.collapsed = list;
  renderDevCheck();
}

/** 展开一条默认收起的备注 / 理由（键存 state，重绘不丢），展开后把光标放进输入框。 */
function openDevCheckNote(key) {
  if (!key) return;
  const list = Array.isArray(state.devCheck.openNotes) ? state.devCheck.openNotes : [];
  if (!list.includes(key)) list.push(key);
  state.devCheck.openNotes = list;
  renderDevCheck();
  const id = key.startsWith('guide:') ? key.slice(6) : key;
  focusDevCheckField(key.startsWith('guide:') ? '.gc-reason input' : '.sc-note', id);
}

/** 收起一条已经写完的备注 / 理由（写完即回到一行灰字）。 */
function closeDevCheckNote(key) {
  const list = Array.isArray(state.devCheck.openNotes) ? state.devCheck.openNotes : [];
  const at = list.indexOf(key);
  if (at < 0) return;
  list.splice(at, 1);
  state.devCheck.openNotes = list;
}

/** 原型需求行进入 / 退出编辑。 */
function openProtoNeedEdit(id) {
  if (!id) return;
  const list = Array.isArray(state.devCheck.protoEdit) ? state.devCheck.protoEdit : [];
  if (!list.includes(id)) list.push(id);
  state.devCheck.protoEdit = list;
  renderDevCheck();
  focusDevCheckField('.pc-name', id);
}

function closeProtoNeedEdit(id) {
  const list = Array.isArray(state.devCheck.protoEdit) ? state.devCheck.protoEdit : [];
  const at = list.indexOf(id);
  if (at < 0) return;
  list.splice(at, 1);
  state.devCheck.protoEdit = list;
}

/** 重绘后把光标放进刚展开的那个输入框（id 里有 @ 之类的字符，按属性选择器取值）。 */
function focusDevCheckField(selector, id) {
  const host = $('checkHost');
  if (!host) return;
  const safe = String(id).replace(/["\\]/g, '\\$&');
  const el = host.querySelector(`${selector}[data-id="${safe}"]`);
  if (el && typeof el.focus === 'function') el.focus();
}

/** 开发项检查左侧快捷跳转：滚到当前子页里的某个锚点（只滚检查页这个容器，不动别处）。 */
function jumpDevCheckSection(targetId) {
  const host = $('checkHost');
  if (!host || !targetId) return;
  if (targetId === 'dc-top') {
    host.scrollTop = 0;
    devCheckNavQuietUntil = Date.now() + 150;
    syncDevCheckNavCurrent();
    return;
  }
  const safe = window.CSS && window.CSS.escape ? window.CSS.escape(targetId) : targetId;
  const target = host.querySelector(`#${safe}`);
  if (!target) return;
  const hostRect = host.getBoundingClientRect();
  const bar = host.querySelector('.dc-tabbar');
  const barBottom = bar ? bar.getBoundingClientRect().bottom - hostRect.top : 0;
  // 吸顶的页签会占住顶部：锚点要落在页签下面，别被盖住。
  const top = target.getBoundingClientRect().top - hostRect.top + host.scrollTop - Math.max(12, barBottom + 12);
  host.scrollTop = Math.max(0, top);
  devCheckNavQuietUntil = Date.now() + 150;
  paintDevCheckNavCurrent(targetId);
}

/** 左侧快捷导航的「当前位置」：吸顶页签正下方最近经过的那一项点亮（类似 Word 的导航窗格）。 */
function syncDevCheckNavCurrent() {
  const host = $('checkHost');
  if (!host || currentMode() !== 'check') return;
  const links = Array.from(host.querySelectorAll('.dc-nav-link[data-target]'))
    .filter((link) => link.dataset.target !== 'dc-top');
  if (!links.length) return;
  const hostRect = host.getBoundingClientRect();
  const bar = host.querySelector('.dc-tabbar');
  const threshold = (bar ? bar.getBoundingClientRect().bottom - hostRect.top : 0) + 16;
  const items = links.map((link) => {
    const safe = window.CSS && window.CSS.escape ? window.CSS.escape(link.dataset.target) : link.dataset.target;
    return { link, target: host.querySelector(`#${safe}`) };
  }).filter((item) => item.target);
  if (!items.length) return;
  let current = items[0].link.dataset.target;
  for (const item of items) {
    if (item.target.getBoundingClientRect().top - hostRect.top <= threshold) current = item.link.dataset.target;
  }
  paintDevCheckNavCurrent(current);
}

/** 把左侧导航的当前项画出来（toggle .is-current + aria-current）。 */
function paintDevCheckNavCurrent(targetId) {
  const host = $('checkHost');
  if (!host) return;
  for (const link of host.querySelectorAll('.dc-nav-link[data-target]')) {
    const on = link.dataset.target === targetId;
    link.classList.toggle('is-current', on);
    if (on) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}

/** 点某个内容的「跳转」：切到白盒 3D 并选中 + 自动聚焦这个内容（标记）。 */
function jumpToDevCheckItem(id) {
  if (!state.model || !id) return;
  const marker = (state.model.markers || []).find((item) => item.id === id);
  if (!marker) {
    toast('这个内容已经不在投放列表里了', 'bad');
    return;
  }
  // 先记下检查列表的滚动位置；切走再切回来还是这一屏。
  const host = $('checkHost');
  if (host) state.devCheck.scroll = host.scrollTop;
  const ref = { type: 'marker', id };
  if (currentMode() !== 'whitebox') setMode('whitebox');
  setView('3d');
  revealFloorFor(ref);
  select(ref);
  if (view3d) view3d.fit(ref);
  renderViewbar();
  toast(`已跳到白盒 3D 并聚焦：${marker.ref || marker.id}`, '');
}

/** 开发项检查：改某条内容的完成度（未开始 / 等资源 / 进行中 / 已完成）。进行中才出备注输入框。 */
function changeDevCheckStatus(id, raw) {
  if (!state.doc || !id) return;
  const marker = (((state.doc || {}).birdseye || {}).markers || []).find((item) => item && item.id === id);
  if (!marker) {
    toast('这个内容已经不在投放列表里了', 'bad');
    renderDevCheck();
    return;
  }
  if (devCheckStatusOf(marker) === String(raw == null ? '' : raw)) { renderDevCheck(); return; }
  snapshot();
  const out = setDevCheckStatus(state.doc, id, raw);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '完成度改不了', 'bad');
    renderDevCheck();
    return;
  }
  state.dirty = true;
  rebuild();
  renderTopbar();
  renderDevCheck();
}

/**
 * 开发项检查：「进行中备注」随输入即时写进 state.doc（不重绘，光标不丢）。
 * 第一次输入时拍一次撤销快照；空备注 = 删掉 devNote 字段。
 */
function updateDevCheckNote(el) {
  if (!state.doc || !el) return;
  const id = el.dataset.id || '';
  const marker = (((state.doc || {}).birdseye || {}).markers || []).find((item) => item && item.id === id);
  if (!marker) return;
  if (devNoteEditId !== id) {
    snapshot();
    devNoteEditId = id;
  }
  const out = setDevCheckNote(state.doc, id, el.value);
  if (!out.ok) {
    toast(out.reason || '备注写不了', 'bad');
    return;
  }
  // 列表下次重绘读 state.model：同一份备注也同步过去（不重建模型，输入不卡）。
  const inModel = ((state.model && state.model.markers) || []).find((item) => item && item.id === id);
  if (inModel) inModel.devNote = out.value;
  state.dirty = true;
  renderTopbar();
}

// ---------- 关卡引导（体验层 · 2026-12-19） ----------

// ---------- 阶段查看（2026-12-20 定稿《工作流与工具总图》5.5 / 5.6） ----------

let stageEvidenceAsk = 0;

function stageCheckItemOf(id) {
  if (!state.doc) return null;
  return expandStageCheck(state.doc).find((item) => item.id === id) || null;
}

/** 工程级的（1 环境、4 标尺）记在 state.stageCheck.projectState；其余记在 doc.stageCheck。 */
function stageCheckStoreFor(item) {
  if (item.scope === 'project') return state.stageCheck.projectState;
  if (!state.doc.stageCheck || typeof state.doc.stageCheck !== 'object') state.doc.stageCheck = { items: {} };
  if (!state.doc.stageCheck.items || typeof state.doc.stageCheck.items !== 'object') state.doc.stageCheck.items = {};
  return state.doc.stageCheck;
}

async function saveProjectStageState() {
  if (!api || !api.stageCheckWriteProject) return;
  try {
    const res = await api.stageCheckWriteProject({ projectDir: projectDirOf(), state: state.stageCheck.projectState });
    if (res && res.ok === false) toast('工程级状态没写进去：' + (res.reason || '未知原因'), 'bad');
  } catch (error) {
    toast('工程级状态没写进去：' + String((error && error.message) || error), 'bad');
  }
}

/** 读硬证据（报告 / 文件 / design.md 文本）与工程级状态；只读，不改数据。 */
async function loadStageEvidence() {
  if (!api || !api.stageCheckEvidence || !state.doc) return;
  const fileNow = state.file || '';
  if (state.stageCheck.levelFile !== fileNow) {
    state.stageCheck.levelFile = fileNow;
    state.stageCheck.evidence = null;
    state.stageCheck.projectState = { items: {} };
  }
  const ask = ++stageEvidenceAsk;
  state.stageCheck.loading = true;
  state.stageCheck.error = '';
  if (currentMode() === 'check' && state.devCheck.tab === 'stages') renderDevCheck();
  try {
    const res = await api.stageCheckEvidence({
      projectDir: projectDirOf(),
      levelFile: state.file || '',
      levelId: (state.doc.meta && state.doc.meta.levelId) || '',
    });
    if (ask !== stageEvidenceAsk) return;
    state.stageCheck.evidence = res || null;
    state.stageCheck.projectState = (res && res.projectState && typeof res.projectState === 'object')
      ? res.projectState : { items: {} };
  } catch (error) {
    if (ask !== stageEvidenceAsk) return;
    state.stageCheck.error = String((error && error.message) || error);
  }
  state.stageCheck.loading = false;
  if (currentMode() === 'check' && state.devCheck.tab === 'stages') renderDevCheck();
}

function changeStageCheckStatus(id, raw) {
  if (!state.doc || !id) return;
  const item = stageCheckItemOf(id);
  if (!item) { toast('这条阶段清单已经不在了', 'bad'); return; }
  const store = stageCheckStoreFor(item);
  if (item.scope === 'project') {
    const out = setStageCheckStatus(store, id, raw);
    if (!out.ok) { toast(out.reason || '状态改不了', 'bad'); return; }
    saveProjectStageState();
    renderDevCheck();
    return;
  }
  snapshot();
  const out = setStageCheckStatus(store, id, raw);
  if (!out.ok) { state.history.pop(); toast(out.reason || '状态改不了', 'bad'); return; }
  state.dirty = true;
  rebuild();
  renderTopbar();
  renderDevCheck();
}

function updateStageCheckNote(el) {
  if (!state.doc || !el) return;
  const id = el.dataset.id || '';
  const item = stageCheckItemOf(id);
  if (!item) return;
  // 写完就收起：下一次重绘回到「一行灰字 / 待填输入框」。
  closeDevCheckNote(id);
  const store = stageCheckStoreFor(item);
  if (item.scope === 'project') {
    setStageCheckNote(store, id, el.value);
    saveProjectStageState();
    renderDevCheck();
    return;
  }
  snapshot();
  const out = setStageCheckNote(store, id, el.value);
  if (!out.ok) { state.history.pop(); toast(out.reason || '备注写不了', 'bad'); return; }
  state.dirty = true;
  rebuild();
  renderTopbar();
  renderDevCheck();
}

function jumpStageGoto(target) {
  const to = String(target || '');
  if (to === 'doc') { setMode('doc'); return; }
  if (to === 'flow') { setMode('flow'); return; }
  if (to === 'concept') { setMode('concept'); return; }
  if (to === 'whitebox') { setMode('whitebox'); setView('3d'); return; }
}

// ---------- 开发中回改（2026-12-20 定稿 5.6）----------

/** 回改之后：把受影响的、已经点亮过的条目退回「进行中 · 需重核」；没碰的不动。 */
function stageRecheckForChange(kind, areaId) {
  if (!state.doc) return 0;
  if (!state.doc.stageCheck || typeof state.doc.stageCheck !== 'object') state.doc.stageCheck = { items: {} };
  let ids = [];
  if (kind === 'encounter') {
    ids = ['s11-tiers', 's11-accept'];
    if (areaId) ids.push(`place@${areaId}`, `accept@${areaId}`);
    ids.push('s16-diff', 's16-intent', 's16-baseline', 's16-human', 's16-approved');
  } else if (kind === 'prototype') {
    ids = ['s6-needs', 's6-accepted', 's5-mechanisms', 's6-joined', 's14-mechanisms',
      's16-diff', 's16-intent', 's16-baseline', 's16-human', 's16-approved'];
  }
  if (!ids.length) return 0;
  const wanted = new Set(ids);
  let touched = 0;
  for (const item of expandStageCheck(state.doc)) {
    const hitMechArea = kind === 'prototype' && item.baseId === 'mechanisms' && (!areaId || item.areaId === areaId);
    if (item.scope === 'project' || (!wanted.has(item.id) && !hitMechArea)) continue;
    const eff = effectiveStageItem(item, state.doc, state.stageCheck.evidence, state.doc.stageCheck);
    if (['done', 'in_progress', 'todo', 'na'].includes(eff.status)) {
      touched += rollbackStageCheck(state.doc.stageCheck, [item.id]);
    }
  }
  if (touched) state.dirty = true;
  return touched;
}

/** 开发项检查 → 内容投放：加一条怪物投放（encounter）。落点先放区域中心地面，之后可在白盒拖。
 *  新建时不传 tier（共享层会拒并回滚）；建完用 linkMarkerToDesign 关联选中的怪物设计。 */
function addEncounterFromCheck() {
  if (!state.doc || !state.model) return;
  const host = $('checkHost');
  if (!host) return;
  const read = (name) => {
    const el = host.querySelector(`[data-dc-add="${name}"]`);
    return el ? String(el.value == null ? '' : el.value).trim() : '';
  };
  const areaId = read('area');
  const designName = read('design');
  if (!areaId) { toast('先选怪物投放在哪个区域', 'bad'); return; }
  if (!designName) { toast('新投放点必须关联怪物设计：先选一条设计（没有就去「内容设计 → 怪物设计」新建）', 'bad'); return; }
  if (!findMonsterDesign(state.doc, designName)) { toast('找不到这条怪物设计', 'bad'); return; }
  const area = (state.doc.areas || []).find((a) => a && String(a.id) === areaId);
  if (!area || !Array.isArray(area.aabb) || area.aabb.length < 6) { toast('找不到这个区域', 'bad'); return; }
  const ab = area.aabb;
  const x = (Number(ab[0]) + Number(ab[1])) / 2;
  const y = (Number(ab[2]) + Number(ab[3])) / 2;
  const z = Number(ab[4]);
  snapshot();
  const out = createMarkerAt(state.doc, { kind: 'encounter', x, y, z, areaId });
  if (!out.ok) { state.history.pop(); toast(out.reason || '怪物投放加不上', 'bad'); return; }
  const linked = linkMarkerToDesign(state.doc, out.id, designName);
  if (!linked.ok) { state.history.pop(); toast('关联怪物设计失败', 'bad'); return; }
  setMarkerField(state.doc, out.id, 'role', 'guard');
  state.dirty = true;
  rebuild();
  renderTopbar();
  stageRecheckForChange('encounter', areaId);
  renderDevCheck();
  toast(`已加怪物投放 ${out.id}（${designName}，${areaId}，默认驻守）`, 'ok');
}

/** 开发项检查 → 内容投放：删一条怪物投放（连带清掉指向它的引导关联）。 */
function deleteEncounterFromCheck(id) {
  if (!state.doc || !id) return;
  const marker = ((state.doc.birdseye || {}).markers || []).find((m) => m && m.id === id);
  if (!marker) { toast('这条怪物投放已经不在了', 'bad'); renderDevCheck(); return; }
  if (typeof window !== 'undefined' && typeof window.confirm === 'function'
    && !window.confirm(`删掉这条怪物投放「${marker.ref || id}」？`)) return;
  snapshot();
  const ok = removeRef(state.doc, { type: 'marker', id });
  if (!ok) { state.history.pop(); toast('删不了这条投放', 'bad'); return; }
  if (typeof pruneStaleGuideLinks === 'function') pruneStaleGuideLinks(state.doc);
  state.dirty = true;
  rebuild();
  renderTopbar();
  stageRecheckForChange('encounter', marker.areaId || '');
  renderDevCheck();
  toast(`已删怪物投放 ${id}`, 'ok');
}

/** 开发项检查 → 内容投放：改现有怪物投放的档位 / 类型（之前阶段的设计数据）。 */
function changeEncounterFieldFromCheck(el, field) {
  if (!state.doc || !el) return;
  const id = el.dataset.id || '';
  const marker = ((state.doc.birdseye || {}).markers || []).find((m) => m && m.id === id);
  if (!marker) { renderDevCheck(); return; }
  let raw = String(el.value == null ? '' : el.value);
  if (String(marker[field] == null ? '' : marker[field]) === raw) return;
  snapshot();
  const out = setMarkerField(state.doc, id, field, raw);
  if (!out || out.ok === false) {
    state.history.pop();
    toast((out && out.reason) || '这个字段改不了', 'bad');
    renderDevCheck();
    return;
  }
  state.dirty = true;
  rebuild();
  renderTopbar();
  stageRecheckForChange('encounter', marker.areaId || '');
  renderDevCheck();
}

/** 开发项检查页内切换子页：stages（阶段查看）/ prototypes（原型需求）/ content（内容投放）/ guides（引导清单）。 */
function setDevCheckTab(tab) {
  const wanted = (tab === 'mechanisms' || tab === 'abilities') ? 'prototypes' : tab;
  const next = ['content', 'prototypes', 'stages', 'guides'].includes(wanted) ? wanted : 'stages';
  if (state.devCheck.tab === next) return;
  state.devCheck.tab = next;
  state.devCheck.scroll = 0;
  if (next === 'prototypes') refreshProtoState();
  if (next === 'stages') loadStageEvidence();
  renderDevCheck();
}

/** 本关原型需求各自绑的工程副本（id:copyId …）：用来判断这次改的是不是「加入本关 / 选副本」。 */
function protoCopyBindings() {
  return protoBlock(state.doc || {}).needs.map((n) => String((n && n.id) || '') + ':' + String((n && n.copyId) || '')).join('|');
}

/** 开发项检查里对“原型需求 / 摆放朝向”的小修改：走关卡自己的撤销 / 脏标记 / 保存锁。 */
function commitPrototypeDocEdit(run) {
  if (!state.doc) return { ok: false, reason: '还没有打开关卡' };
  snapshot();
  const copyBindingsBefore = protoCopyBindings();
  const out = run(state.doc);
  if (!out || out.ok === false) {
    state.history.pop();
    return out || { ok: false, reason: '没有改成' };
  }
  state.dirty = true;
  stageRecheckForChange('prototype');
  rebuild();
  renderAll();
  // 「加入本关」选中 / 绑定了工程副本（needs[].copyId 变了）：立刻写盘，不等手动保存 ——
  // 否则没保存就关、或被外部写回重载一次，copyId 就丢了，机关再也放不下去。
  if (protoCopyBindings() !== copyBindingsBefore && state.file && api && !PREVIEW) void save();
  return out;
}

function addProtoNeedFromCheck(kind) {
  const input = $('checkHost').querySelector(`[data-proto-new-name="${kind}"]`);
  const name = input ? String(input.value || '').trim() : '';
  if (!name) { toast('先写这项原型在本关需要什么', 'bad'); return; }
  const out = commitPrototypeDocEdit((doc) => addProtoNeed(doc, { kind, name }));
  if (out && out.ok) { toast('已登记本关原型需求；选了工程副本后就能看落实状态', 'ok'); renderDevCheck(); }
  else toast((out && (out.reason || out.error)) || '需求没有加上', 'bad');
}

/** 引导清单 / 右栏「引导关联」的跳转：切到白盒 3D、选中并聚焦这条引导目的。 */
function jumpToGuide(id) {
  if (!state.doc || !state.model || !id) return;
  const guide = findGuide(state.doc, id);
  if (!guide) {
    toast('这条引导目的已经不在清单里了', 'bad');
    return;
  }
  const host = $('checkHost');
  if (host) state.devCheck.scroll = host.scrollTop;
  const ref = { type: 'guide', id };
  if (currentMode() !== 'whitebox') setMode('whitebox');
  setView('3d');
  select(ref);
  if (view3d) view3d.fit(ref);
  renderViewbar();
  toast(`已跳到白盒 3D 并聚焦：${guideDisplayName(guide)}`, '');
}

/** 一次可撤销的引导小修改：失败把快照弹掉，成功 commitEdit + 重建界面。 */
function commitGuideEdit(run) {
  if (!state.doc) return null;
  snapshot();
  const out = run(state.doc);
  if (!out || !out.ok) {
    state.history.pop();
    toast((out && out.reason) || '这条引导改不了', 'bad');
    return null;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  return out;
}

/** 引导清单 / 右栏：改有效性结论。 */
function changeGuideVerdict(id, raw) {
  if (!state.doc) return;
  const guide = findGuide(state.doc, id);
  if (!guide) { renderDevCheck(); return; }
  const value = String(raw == null ? '' : raw);
  if (guideVerdictOf(guide) === value) { renderDevCheck(); return; }
  const out = commitGuideEdit((doc) => setGuideVerdict(doc, id, value));
  if (out && value === 'invalid' && !String(guide.verdictNote || '').trim()) {
    toast('已判为无效：请写一句理由', '');
  }
}

/** 改「无效的理由」。 */
function changeGuideVerdictNote(id, value) {
  closeDevCheckNote(`guide:${id}`);
  commitGuideEdit((doc) => setGuideVerdictNote(doc, id, value));
}

/** 改完成度（未开始 / 等资源 / 进行中 / 已完成）。 */
function changeGuideDevStatus(id, raw) {
  if (!state.doc) return;
  const guide = findGuide(state.doc, id);
  if (!guide) { renderDevCheck(); return; }
  const value = String(raw == null ? '' : raw);
  if (guide.devStatus === value) return;
  commitGuideEdit((doc) => setGuideDevStatus(doc, id, value));
}

/** 改「进行中备注」。 */
function changeGuideDevNote(id, value) {
  commitGuideEdit((doc) => setGuideDevNote(doc, id, value));
}

/** 右栏 / 引导清单 里的字段修改（name / category / intent / note）。 */
function changeGuideField(id, field, value) {
  commitGuideEdit((doc) => setGuideField(doc, id, field, value));
}

// ---------- 体验页 · 引导（2026-12-25 批次 3：子节点按 children 下标接线、挂路线节点、独立节点选点） ----------

/** 把视口要的引导显示状态推给两块画布：分类筛选（同时管清单和视口）+ 子节点总开关。 */
function syncGuideDisplay() {
  const next = { filter: state.guideFilter, showChildren: Boolean(state.guideChildrenOn) };
  if (view2d) view2d.setGuideDisplay(next);
  if (view3d) view3d.setGuideDisplay(next);
}

/** 引导子节点总开关（体验页引导标题行的小眼睛）：不持久化；改了立刻重画两块画布。 */
function toggleGuideChildren() {
  state.guideChildrenOn = !state.guideChildrenOn;
  syncGuideDisplay();
  renderToolRail();
  toast(state.guideChildrenOn
    ? '子节点总开关已打开：所有引导的子节点都显示'
    : '子节点总开关已关闭：只在选中一条引导时显示它的子节点', '');
}

/** 选点还站得住吗：那条引导还在。 */
function guidePickStillValid(guideId) {
  return Boolean(guideId && state.doc && findGuide(state.doc, guideId));
}

/** 退出「引导挂路线节点」选点（UI 模式，不进撤销栈）。 */
function endGuideNodePick(opts = {}) {
  if (!state.guideNodePick) return false;
  state.guideNodePick = '';
  if (view2d) view2d.setGuideNodePick('');
  if (!opts.silent) {
    renderViewbar();
    renderSide();
    renderToolRail();
  }
  renderNearPanel();
  return true;
}

/** 退出「引导加独立节点」选点（UI 模式，不进撤销栈）。 */
function endGuideChildPick(opts = {}) {
  if (!state.guideChildPick) return false;
  state.guideChildPick = '';
  if (view2d) view2d.setGuideChildPick('');
  if (!opts.silent) {
    renderViewbar();
    renderSide();
    renderToolRail();
  }
  renderNearPanel();
  return true;
}

/** 一次退出两种引导选点（切视图 / 换工具 / 换关卡 / 选中换走时用）。 */
function endGuidePicks(opts = {}) {
  let any = false;
  if (state.guideNodePick && endGuideNodePick(opts)) any = true;
  if (state.guideChildPick && endGuideChildPick(opts)) any = true;
  return any;
}

/** 进入「引导挂路线节点」选点：先到 2D、让位给选点（取消工具 / 量尺 / 其它选点），选中这条引导。 */
function startGuideNodePick(guideId) {
  if (!state.doc || !state.model) return false;
  const guide = findGuide(state.doc, guideId);
  if (!guide) { toast('找不到这条引导', 'bad'); return false; }
  if (state.view !== '2d') setView('2d');
  if (state.tool) cancelTool();
  if (state.measure.on) setMeasureMode(false, { silent: true });
  if (state.patrolPicking) endPatrolPick({ silent: true });
  if (state.routeTool.mode) endRouteTool({ silent: true });
  if (state.guideChildPick) endGuideChildPick({ silent: true });
  state.guideNodePick = String(guide.id);
  if (view2d) view2d.setGuideNodePick(String(guide.id));
  setFocusedSelection({ type: 'guide', id: String(guide.id) });
  renderAll();
  return true;
}

function toggleGuideNodePick(guideId) {
  if (!state.doc) return;
  const id = String(guideId || '');
  if (!id) return;
  if (state.guideNodePick === id) {
    endGuideNodePick();
    toast('已完成选节点', '');
    return;
  }
  if (!startGuideNodePick(id)) return;
  toast('选节点：在 2D 地图上左键点一个路线节点（点空白处不做任何事）· Enter / Esc 结束', '');
}

/** 画布上点了一个路线节点：把引导挂到这个节点（只改 nodeId，不动引导自己的落点 pos）。 */
function bindGuideNodeFromPick(picked) {
  const guideId = state.guideNodePick;
  if (!guideId || !picked) return;
  const nodeId = typeof picked === 'string' ? picked : String((picked && (picked.nodeId || picked.id)) || '');
  const node = state.doc && nodeId ? findRouteNode(state.doc, nodeId) : null;
  if (!node) return;
  const out = commitGuideEdit((doc) => setGuideRouteNode(doc, guideId, nodeId));
  if (!out) return;
  endGuideNodePick();
  renderAll();
  toast(`已挂到节点「${node.name || nodeId}」（引导自身的落点没动）`, 'ok');
}

/** 解除引导的路线节点绑定（只提示、不拦保存）。 */
function unbindGuideRoute(guideId) {
  if (!state.doc || !guideId) return;
  const out = commitGuideEdit((doc) => setGuideRouteNode(doc, guideId, ''));
  if (out) toast('已解除路线节点绑定（有效性退回待检查）', '');
}

/** 进入「引导加独立节点」选点：先到 2D、让位给选点，选中这条引导。 */
function startGuideChildPick(guideId) {
  if (!state.doc || !state.model) return false;
  const guide = findGuide(state.doc, guideId);
  if (!guide) { toast('找不到这条引导', 'bad'); return false; }
  if (state.view !== '2d') setView('2d');
  if (state.tool) cancelTool();
  if (state.measure.on) setMeasureMode(false, { silent: true });
  if (state.patrolPicking) endPatrolPick({ silent: true });
  if (state.routeTool.mode) endRouteTool({ silent: true });
  if (state.guideNodePick) endGuideNodePick({ silent: true });
  state.guideChildPick = String(guide.id);
  if (view2d) view2d.setGuideChildPick(String(guide.id));
  setFocusedSelection({ type: 'guide', id: String(guide.id) });
  renderAll();
  return true;
}

function toggleGuideChildPick(guideId) {
  if (!state.doc) return;
  const id = String(guideId || '');
  if (!id) return;
  if (state.guideChildPick === id) {
    endGuideChildPick();
    toast('已完成加独立节点', '');
    return;
  }
  if (!startGuideChildPick(id)) return;
  toast('加独立节点：在 2D 地图上左键点一下放一个（吸附到对象点 / 网格，Shift 临时关吸附）· Enter / Esc 结束', '');
}

/** 2D 画布点一下 = 在该处加一个独立子节点（z 取所在地面，同路线节点口径；角色默认 attract）。 */
function addGuideChildPickPoint(point) {
  const guideId = state.guideChildPick;
  if (!guideId || !state.doc) return;
  if (!findGuide(state.doc, guideId)) { endGuideChildPick({ silent: true }); return; }
  const x = Number(point && point[0]);
  const y = Number(point && point[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const z = routeGroundZAt(x, y);
  const out = commitGuideEdit((doc) => addGuideTextChild(doc, guideId, {
    pos: [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round(Number(z) * 1000) / 1000],
    text: '', role: GUIDE_ROLE_DEFAULT,
  }));
  if (out) toast('已加一个独立节点（角色先按「吸引注意」）：在右栏写文字 / 改角色 · Enter / Esc 结束选点', '');
}

/** 子节点：改角色（按 children 下标）。 */
function changeGuideChildRole(id, index, role) {
  const out = commitGuideEdit((doc) => setGuideChildRole(doc, id, Number(index), role));
  if (out) toast('已改子节点角色（有效性退回待检查）', '');
}

/** 子节点：改文字（引用型留空即可）。 */
function changeGuideChildText(id, index, text) {
  commitGuideEdit((doc) => setGuideChildText(doc, id, Number(index), text));
}

/** 子节点：移除。 */
function removeGuideChildAt(id, index) {
  const out = commitGuideEdit((doc) => removeGuideChild(doc, id, Number(index)));
  if (out) toast('已移除这个子节点（有效性退回待检查）', '');
}

/** 子节点行的「跳转」：引用型跳到被引用对象并选中它；独立节点聚焦到那个点（不是新的可选中类型）。 */
function jumpToGuideChild(guideId, index) {
  if (!state.doc || !state.model || !guideId) return;
  const guide = findGuide(state.doc, guideId);
  if (!guide) { toast('这条引导已经不在清单里了', 'bad'); return; }
  const children = Array.isArray(guide.children) ? guide.children : [];
  const child = children[index];
  if (!child) { toast('这个子节点已经不在了', 'bad'); return; }
  const ref = child.ref && typeof child.ref === 'object' ? child.ref : null;
  if (currentMode() !== 'whitebox') setMode('whitebox');
  setView('3d');
  if (ref && ref.id) {
    const target = { type: String(ref.type), id: String(ref.id) };
    select(target);
    if (view3d) view3d.fit(target);
    renderViewbar();
    toast('已跳到白盒 3D 并聚焦被引用的对象', '');
    return;
  }
  select({ type: 'guide', id: guideId });
  if (view3d) view3d.fit({ type: 'guide-child', id: guideChildRefId(guideId, index) });
  renderViewbar();
  toast('已跳到白盒 3D 并聚焦这个独立节点', '');
}

/** 节点面板「＋ 在这个节点上加引导」：新建引导（落点 = 节点位置），绑定到这个节点；分类留空、不加子节点。 */
function addGuideFromRouteNode(nodeId) {
  if (!state.doc || !state.model || !nodeId) return;
  const node = findRouteNode(state.doc, nodeId);
  if (!node) { toast('找不到这个节点', 'bad'); return; }
  const row = (state.model.routeNodes || []).find((item) => item && item.id === nodeId) || null;
  const p = Array.isArray(node.pos) ? node.pos : null;
  const x = row && Number.isFinite(Number(row.x)) ? Number(row.x) : (p ? Number(p[0]) : NaN);
  const y = row && Number.isFinite(Number(row.y)) ? Number(row.y) : (p ? Number(p[1]) : NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) { toast('这个节点已经不在了', 'bad'); return; }
  const z = row && Number.isFinite(Number(row.z)) ? Number(row.z) : routeNodeZOf(node);
  snapshot();
  const out = createGuide(state.doc, { pos: [x, y, z], category: '' });
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '引导没建出来', 'bad');
    return;
  }
  const bound = setGuideRouteNode(state.doc, out.id, nodeId);
  if (!bound.ok) {
    const snap = state.history.pop();
    if (snap) state.doc = JSON.parse(snap.doc);
    rebuild();
    renderAll();
    toast(bound.reason || '挂不上这个节点', 'bad');
    return;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  select({ type: 'guide', id: out.id });
  toast(`已新建引导 ${out.id} 并挂到节点「${node.name || nodeId}」：在右栏起名、选目的分类`, 'ok');
}

/** 节点 / 线段面板的「跳转」：跳到 3D 并聚焦它。 */
function jumpToRouteRef(type, id) {
  if (!state.doc || !state.model || !id) return;
  const ref = { type: type === 'route-edge' ? 'route-edge' : 'route-node', id: String(id) };
  if (state.routeTool.mode) endRouteTool({ silent: true });
  endGuidePicks({ silent: true });
  if (currentMode() !== 'whitebox') setMode('whitebox');
  setView('3d');
  select(ref);
  if (view3d) view3d.fit(ref);
  renderViewbar();
  const node = ref.type === 'route-node' ? findRouteNode(state.doc, id) : null;
  toast(`已跳到白盒 3D 并聚焦：${node ? (node.name || id) : '线段 ' + id}`, '');
}

/** 概括图编辑器现在载的是不是当前关卡的概括图，而且已经灌进去了（没建 / 还在换图都算 false）。 */
function conceptEditorOnCurrentFigure() {
  const fig = conceptFigure();
  const loaded = drawioLoaded.kennedy;
  const view = drawioViews.kennedy;
  return Boolean(fig && loaded && loaded.path === fig.drawioPath
    && view && view.isReady() && view.isLoaded());
}

/** 概括图里有没有这一层：编辑器报过图层就用实时的，否则用已保存概念图的解析结果。 */
function conceptLayerExists(name) {
  const want = String(name || '');
  if (!want) return true;
  const live = drawioLayers && Array.isArray(drawioLayers.layers) ? drawioLayers.layers : [];
  const list = live.length ? live : (state.concept.layers || []);
  return list.some((layer) => layer && layer.name === want);
}

/** 白盒楼层条 index（0-based；-1 = 全部）→ 概括图的层名（概念图里可能没有这一层）。 */
function layerNameForFloor(index) {
  if (!Number.isInteger(index) || index < 0) return '';
  const no = index + 1;
  const live = drawioLayers && Array.isArray(drawioLayers.layers) ? drawioLayers.layers : [];
  const list = live.length ? live : (state.concept.layers || []);
  const hit = list.find((layer) => layer && floorOfLayerName(layer.name) === no);
  return hit ? hit.name : `${no}F`;
}

/** 白盒切层 → 概括鸟瞰图：左栏选中态跟着换；编辑器在就只显示这一层。
 *  编辑器没建 / 正在载入时先记下来，等它把图层报上来（applyPendingConceptLayer）再应用。 */
function syncConceptToLayer(name) {
  const want = name === 'overview' ? '' : String(name || '');
  if (want && !conceptLayerExists(want)) return false;
  figLayerSel = want;
  figLayerPicked = true;
  figLayerLevel = state.file || '';
  const view = drawioViews.kennedy;
  const live = drawioLayers && Array.isArray(drawioLayers.layers) ? drawioLayers.layers : [];
  if (!view || !conceptEditorOnCurrentFigure() || !live.length) {
    figLayerPending = { name: want, level: figLayerLevel };
    return false;
  }
  figLayerPending = null;
  const keep = want || (live.some((layer) => layer && layer.name === drawioLayers.current) ? drawioLayers.current : '');
  view.setLayers(want ? [want] : null, keep);
  return true;
}

/** 白盒先选的层：等概括图编辑器回报图层后应用一次。
 *  编辑器载入前可能先报一次旧 / 空模型，所以一直留到「显隐真的到位」才算应用完（否则载入会把它盖回去）；
 *  这一层已经不在图里就不硬套，退回按可见性推。 */
function applyPendingConceptLayer(layers) {
  const pending = figLayerPending;
  if (!pending) return false;
  if (pending.level !== (state.file || '')) { figLayerPending = null; return false; }
  const list = Array.isArray(layers) ? layers : [];
  if (!list.length) return false;
  const want = pending.name || '';
  if (want && !list.some((layer) => layer && layer.name === want)) {
    // 层名在图里不存在（被改名 / 删掉）：退回按可见性推，别把画布切到看不见的层
    figLayerPending = null;
    figLayerPicked = false;
    figLayerSel = null;
    return false;
  }
  // 选一层 = 只有它可见 + 当前编辑层是它；选总览 = 全部可见。已经到位就把 pending 收掉，不再发消息
  const settled = want
    ? list.every((layer) => layer && (layer.name === want ? layer.visible : !layer.visible))
      && drawioLayers.current === want
    : list.every((layer) => layer && layer.visible);
  figLayerSel = want;
  figLayerPicked = true;
  figLayerLevel = pending.level;
  if (settled) { figLayerPending = null; return false; }
  const view = drawioViews.kennedy;
  if (!view) return false;
  const keep = want || (list.some((layer) => layer.name === drawioLayers.current) ? drawioLayers.current : '');
  view.setLayers(want ? [want] : null, keep);
  return true;
}

/** 概括鸟瞰图切层（左栏 / 图层窗口 / 选中组件）→ 逐区白盒：楼层条与参考层一起切到该层。
 *  白盒没有这一层（例如概念图多出 4F）就不动白盒，只让概括图那边亮着。 */
function syncWhiteboxToLayer(name) {
  if (!state.model) return false;
  const want = name === 'overview' ? '' : String(name || '');
  if (!want) {
    setLevelFilter(-1);
    return true;
  }
  const floor = floorOfLayerName(want);
  if (!(floor > 0) || !state.model.levels[floor - 1]) return false;
  setLevelFilter(floor - 1);
  return true;
}

function setTool(id) {
  // 标记工具 marker:<kind>：kind 必须是 13 种已注册之一（不给未注册 kind 入口）。
  const wantedMarker = String(id || '').startsWith('marker:') ? String(id).slice('marker:'.length) : '';
  const wantedModel = String(id || '').startsWith('model:') ? String(id).slice('model:'.length) : '';
  const wantedWater = String(id || '').startsWith('water:') ? String(id).slice('water:'.length) : '';
  const wantedGuide = String(id || '').startsWith('guide:') ? String(id).slice('guide:'.length) : '';
  const wantedMech = String(id || '').startsWith('mech:') ? String(id).slice('mech:'.length) : '';
  const mechNeed = wantedMech ? protoBlock(state.doc || {}).needs.find((n) => n && n.id === wantedMech
    && isMechanismKind(n.kind) && n.copyId) : null;
  const wantedBuiltin = isRailBuiltinMechTool(id) ? railBuiltinMechById(id) : null;
  const builtinNeed = wantedBuiltin && state.doc ? builtinMechNeedOf(state.doc, wantedBuiltin) : null;
  const next = id === 'trigger-zone' ? 'trigger-zone'
    : (wantedGuide && findGuideCategory(state.doc, wantedGuide)) ? ('guide:' + wantedGuide)
    : (wantedWater && WATER_KIND_LABEL[wantedWater]) ? ('water:' + wantedWater)
    : (wantedMarker && MARKER_KINDS.includes(wantedMarker)) ? ('marker:' + wantedMarker)
    : (wantedModel && modelEntryById(wantedModel)) ? ('model:' + wantedModel)
    : mechNeed ? ('mech:' + wantedMech)
    : (wantedBuiltin && builtinNeed) ? ('mech-builtin:' + wantedBuiltin.protoId)
    : (id && toolById(id) ? id : '');
  // 出生点全工作台只允许一个（2026-12-19 用户拍板）：已有一个就不让再武装放置工具。
  // 旧关卡里已经有多条的不删、不改，只是不能再新增。
  if (next === 'marker:spawn' && !canAddSpawn(state.doc)) {
    toast('全工作台只允许一个出生点：先删掉现有的才能再放', 'bad');
    return;
  }
  // 武装工具与选点互斥：点左栏工具 = 退出选点（只改 UI 模式，不关预览）。
  const armedBefore = String(state.tool || '');
  // 重复点同一项 = 取消武装（后面给提示）。
  const disarmSame = Boolean(next && next === state.tool);
  if (next && state.routeTool.mode) endRouteTool({ silent: true });
  if (next && (state.guideNodePick || state.guideChildPick)) endGuidePicks({ silent: true });
  if (next && state.patrolPicking) endPatrolPick({ silent: true });
  state.tool = next && next === state.tool ? '' : next;
  if (state.tool !== 'marker:concept') state.conceptPick = '';
  if (state.tool) clearWallQuick();
  syncToolViews();
  renderToolRail();
  renderViewbar();
  renderRoomWallsQuick();
  renderNearPanel();
  if (state.tool) {
    const isMarker = String(state.tool || '').startsWith('marker:');
    const markerKind = isMarker ? String(state.tool).slice('marker:'.length) : '';
    const isModelTool = String(state.tool || '').startsWith('model:');
    const isWaterTool = String(state.tool || '').startsWith('water:');
    const waterKind = isWaterTool ? String(state.tool).slice('water:'.length) : '';
    const isGuideTool = String(state.tool || '').startsWith('guide:');
    const guideCategory = isGuideTool ? findGuideCategory(state.doc, String(state.tool).slice('guide:'.length)) : null;
    const def = isMarker || isModelTool || isWaterTool || isGuideTool ? null : toolById(state.tool);
    const isTriggerZone = state.tool === 'trigger-zone';
    const isMechTool = String(state.tool || '').startsWith('mech:') || isRailBuiltinMechTool(state.tool);
    const hint = isWaterTool
      ? ((waterKind === 'pool' || waterKind === 'sea')
        ? '点起点 → 点拐点 → 双击 / Enter 闭合；Esc 取消'
        : '点起点 → 点拐点 → 双击 / Enter 结束；Esc 取消')
      : isMarker
      ? '在画布上点一下放标记；Esc 取消'
      : isModelTool
      ? '在画布上点一下放机关模型（仍会生成普通机关标记）；Esc 取消'
      : isGuideTool
      ? '在画布上点一下放引导目的落点；Esc 取消'
      : isTriggerZone
      ? '在画布上点一下放触发事件（默认体积 6 × 6 × 3 米）；Esc 取消'
      : isMechTool
      ? '在画布上点一下放一处机关（之后在逐区投放里选初始状态、填参数、写控制关系）；Esc 取消'
      : def && def.path
        ? '点起点 → 点拐点 → 双击 / Enter 结束；建完一件自动退出，Esc 取消'
        : '在画布上拖出范围 / 单击按默认尺寸；建完一件自动退出，Esc 取消';
    const picked = toolPickLabel(state.tool);
    toast('已选工具：' + picked + '；' + hint, '');
  } else if (disarmSame) {
    // 重复点同一项 = 取消武装（2026-12-31）：以前这里什么都不说，用户以为点坏了。
    toast('已取消工具：' + toolPickLabel(armedBefore) + '（再点一次又能选上）', '');
  } else if (id) {
    // 点了工具却没武装上（机关卡还没选副本 / 已经不在了）：说清原因，不许静默。
    toast(armFailedReason(id), 'bad');
  }
}

/** 左栏工具项的名字（武装提示 / 取消武装提示共用）。 */
function toolPickLabel(tool) {
  const isMarker = String(tool || '').startsWith('marker:');
  const markerKind = isMarker ? String(tool).slice('marker:'.length) : '';
  const isModelTool = String(tool || '').startsWith('model:');
  const isWaterTool = String(tool || '').startsWith('water:');
  const waterKind = isWaterTool ? String(tool).slice('water:'.length) : '';
  const isGuideTool = String(tool || '').startsWith('guide:');
  const guideCategory = isGuideTool && state.doc ? findGuideCategory(state.doc, String(tool).slice('guide:'.length)) : null;
  const isMechTool = String(tool || '').startsWith('mech:');
  const isBuiltinMechTool = isRailBuiltinMechTool(tool);
  const builtinMech = isBuiltinMechTool ? railBuiltinMechById(tool) : null;
  return tool === 'trigger-zone' ? '触发事件'
    : isGuideTool ? ('引导目的 · ' + ((guideCategory && guideCategory.name) || '引导'))
    : isWaterTool ? ('水域 · ' + (WATER_KIND_LABEL[waterKind] || waterKind))
    : isMarker ? ((MARKER_KIND_LABEL[markerKind] || markerKind) + '标记')
    : isModelTool ? ('机关模型 ' + ((modelEntryById(String(tool).slice('model:'.length)) || {}).name || ''))
    : isBuiltinMechTool ? ('机关 · ' + ((builtinMech && builtinMech.label) || ''))
    : isMechTool ? ('机关 · ' + ((protoBlock(state.doc || {}).needs.find((n) => n.id === String(tool).slice('mech:'.length)) || {}).name || ''))
    : toolLabel(tool);
}

/**
 * 左栏「通道」组内置机关按钮（批次③a）→ 本关那张机关设计卡：
 * 按卡名（= 原型名）找 kind 是机关类且有副本的那张；找不到 → null。
 */
function builtinMechNeedOf(doc, entry) {
  if (!entry) return null;
  return protoBlock(doc || {}).needs.find((n) => n && n.name === entry.needName
    && isMechanismKind(n.kind) && n.copyId) || null;
}

/** 左栏点了工具却没武装上的原因（红字提示用）。 */
function armFailedReason(id) {
  if (isRailBuiltinMechTool(id)) {
    const entry = railBuiltinMechById(id);
    if (!entry) return '这个内置机关按钮对不上原型：刷新一下工作台再试';
    const card = protoBlock(state.doc || {}).needs.find((n) => n && n.name === entry.needName);
    if (!card) return `本关还没有「${entry.label}」的机关设计卡（${entry.needName}）：先到原型库点「加入本关」`;
    if (!isMechanismKind(card.kind)) return `「${entry.label}」的设计卡不是机关类（${String(card.kind || '未分类')}）：到原型库重新登记`;
    if (!card.copyId) return `「${entry.label}」的设计卡还没领本工程副本：先到原型库点「加入本关」`;
    return '这个内置机关按钮现在用不了：刷新一下工作台再试';
  }
  const wantedMech = String(id || '').startsWith('mech:') ? String(id).slice('mech:'.length) : '';
  if (wantedMech) {
    const need = protoBlock(state.doc || {}).needs.find((n) => n && n.id === wantedMech);
    if (!need) return '这张机关设计卡已经不在了：到原型库（或开发项检查）重新登记';
    if (!isMechanismKind(need.kind)) return '角色能力不摆在场景里：到「开发项检查 → 角色能力」关联它';
    if (!need.copyId) return '这张机关设计卡还没选本工程副本：先到原型库点「加入本关」';
  }
  return '这个工具现在选不了：可能它要的对象还没加入本关，或已经被删掉';
}

/** 清武装：只改状态 + 视图（不重画界面，调用方自己 render）。
 *  建完一件自动退出（2026-12-12 口径：一次只建一件）走这里，Esc 取消也走这里。 */
function disarmTool() {
  if (!state.tool) return false;
  state.tool = '';
  state.guidePendingLinks = [];
  state.conceptPick = '';
  syncToolViews();
  renderNearPanel();
  return true;
}

function cancelTool() {
  if (!disarmTool()) return;
  renderToolRail();
  renderViewbar();
  renderRoomWallsQuick();
  renderNearPanel();
}

/** 缺 data-lw-origin 时按区域范围推算：gen_plan 的 origin = (minX-2, maxY+2)。 */
function conceptFallbackOrigin() {
  const areas = (state.doc && state.doc.areas) || [];
  let minX = Infinity;
  let maxY = -Infinity;
  for (const area of areas) {
    if (!area || !Array.isArray(area.aabb)) continue;
    minX = Math.min(minX, Number(area.aabb[0]));
    maxY = Math.max(maxY, Number(area.aabb[3]));
  }
  return Number.isFinite(minX) && Number.isFinite(maxY) ? [minX - 2, maxY + 2] : null;
}

/** 读已保存的概括图；同一份文件 / mtime 只解析一次。
 *  soft=true（进逐区白盒时用）：照样绕过缓存重读一遍，但**读之前不清空**现有内容——
 *  磁盘那份就是「重启后会看到的样子」，编辑器没建 / 载入中 / 实时数据被挡时靠它才对得上。
 *  实时数据与磁盘不同时 overlayData 仍优先用实时的（未保存的绘制不会丢）。 */
async function ensureConceptOverlay(force = false, soft = false) {
  if (!api || !state.file) {
    state.concept = blankConcept();
    clearConceptLive();
    syncOverlayViews();
    return false;
  }
  const fig = conceptFigure();
  const path = fig && fig.hasDrawio ? String(fig.drawioPath || '') : '';
  const key = `${state.file}|${path}|${fig ? (fig.drawioMtime || 0) : 0}|${conceptPlanOn()}`;
  // 每次进逐区白盒都向概念图编辑器要一次实时图元（编辑器没建就跳过）
  requestConceptItems();
  // 上一次读失败（文件被占用 / 手里还是旧图）：别拿这个 key 当缓存，下次进来再试一次
  if (!force && key === state.concept.key && !state.concept.error) return true;
  state.concept = soft && state.concept.path === path
    ? { ...state.concept, key, loading: true, error: '' }
    : { ...blankConcept(), key, loading: true, path };
  if (!conceptPlanOn() || !path) {
    state.concept.loading = false;
    clearConceptLive();
    syncOverlayViews();
    renderToolRail();
    return false;
  }
  syncOverlayViews();
  updateRefRail();
  // 读失败时：soft（进白盒时的重读）保住上一版内容，只把错误记下来给参考层按钮用
  const failed = (error, mtime = 0) => {
    state.concept = soft && state.concept.path === path
      ? { ...state.concept, key, loading: false, mtime, error }
      : { ...blankConcept(), key, path, mtime, error };
    syncOverlayViews();
    renderToolRail();
    return false;
  };
  let res = null;
  try { res = await api.drawioRead(path); } catch { res = null; }
  if (key !== state.concept.key) return false;
  if (!res || !res.ok) return failed((res && res.error) || '读不到概括图 drawio');
  const parsed = parseConceptOverlay(String(res.text || ''), {
    fallbackOrigin: conceptFallbackOrigin(),
  });
  if (!parsed.ok) return failed(parsed.error, res.mtime || 0);
  state.concept = {
    ...blankConcept(),
    key,
    path,
    mtime: res.mtime || 0,
    // 换算基准也存下来：实时图元按同一份 origin / scale 换算，两份结果才对得上
    origin: parsed.origin,
    scale: parsed.scale,
    items: parsed.items,
    layers: parsed.layers,
    fallback: parsed.fallback,
    truncated: parsed.truncated,
  };
  // 实时 cells 可能先到（那时还没有 origin / scale）：磁盘解析完再按新基准重算一次
  refreshConceptLiveParsed();
  syncOverlayViews();
  renderToolRail();
  return true;
}

/** 取景记忆写盘慢一点：连续滚动 / 拖动时只排一次，250ms 后把最新的一份写进本机存储。 */
function scheduleViewMemoryWrite() {
  if (viewMemoryWriteTimer) return;
  viewMemoryWriteTimer = setTimeout(() => {
    viewMemoryWriteTimer = 0;
    writeViewMemory(window.localStorage, viewMemory);
  }, 250);
}

/** 关窗前把还没来得及写的取景立刻写下去（窗口销毁不会等 250ms 的定时器）。 */
function flushViewMemory() {
  if (!viewMemoryWriteTimer) return;
  clearTimeout(viewMemoryWriteTimer);
  viewMemoryWriteTimer = 0;
  writeViewMemory(window.localStorage, viewMemory);
}

/** 记一张画布「上次看到哪里」（按当前这份关卡分开记；无效取景不入账）。 */
function rememberView(canvas, view) {
  if (!rememberCanvasView(viewMemory, state.file || '', canvas, view)) return false;
  scheduleViewMemoryWrite();
  return true;
}

/** 离开画布前 / 关窗前：把白盒 2D、3D 现在的取景记下来（drawio 的由编辑器自己报）。 */
function captureVisibleViewMemory() {
  if (!state.model || currentMode() !== 'whitebox') return;
  if (state.view === '2d' && view2d) rememberView('2d', view2d.viewState());
  if (state.view === '3d' && view3d) rememberView('3d', view3d.viewState());
}

/** 白盒 2D / 3D：新载入的这份关卡第一次可见时，把记下的取景还回去（一次就够，之后照旧由各视图保住画面）。 */
function applyPendingViewMemory() {
  if (!state.model) return;
  if (state.view === '2d' && view2d && pendingViewMemory['2d']) {
    if (view2d.setViewState(pendingViewMemory['2d'])) delete pendingViewMemory['2d'];
  }
  if (state.view === '3d' && view3d && pendingViewMemory['3d']) {
    if (view3d.setViewState(pendingViewMemory['3d'])) delete pendingViewMemory['3d'];
  }
}

/** 上次关闭前的界面状态：只记怎么看，不记编辑内容。 */
function persistSession() {
  captureVisibleViewMemory();
  try { writeSession(window.localStorage, state); } catch { /* 忽略 */ }
}

function applySessionPrefs(session) {
  if (!session) return;
  // 界面上只有顶栏页签（阶段 6 可能关掉）：旧会话里的旧编号落到默认页签，视图跟着页签走。
  if (session.stage) state.stage = isWorkspaceStage(session.stage) ? session.stage : DEFAULT_WORKSPACE_STAGE;
  if (session.whiteboxView === '2d' || session.whiteboxView === '3d') state.whiteboxView = session.whiteboxView;
  state.view = viewForTab(workspaceTabOf(state.stage), session.view || state.view, state.whiteboxView);
  // 旧会话没有 whiteboxView：停在白盒且 view 是 2D / 3D 时，就以它为准记下来。
  if (state.view === '2d' || state.view === '3d') state.whiteboxView = state.view;
  if (session.sideTab) state.sideTab = session.sideTab;
  if (session.style) state.style = session.style;
  if (Number.isFinite(session.railTop) && session.railTop > 0) state.railTop = session.railTop;
  if (session.railTab) state.railTab = session.railTab;
  // 会话恢复时模型还没载入：先记账，载入关卡后再按真实楼层对账（见 loadLevel）
  if (Number.isInteger(session.levelFilter)) {
    state.levelFilter = state.model
      ? clampLevelFilter(state.model.levels, session.levelFilter)
      : session.levelFilter;
  }
  if (session.figKind) state.figKind = session.figKind;
  if (session.figArea) state.figArea = session.figArea;
  if (typeof session.overlayOn === 'boolean') state.overlayOn = session.overlayOn;
  if (Array.isArray(session.collapsedGroups)) state.collapsedGroups = session.collapsedGroups;
  if (Array.isArray(session.collapsedSections)) state.collapsedSections = session.collapsedSections;
}

/** 把界面收回显示得出来的页签：阶段 / 视图 / 图种都跟着页签走，旧会话不留下界面上到不了的状态。 */
function normalizeWorkspace() {
  // 阶段 5 可选：这份关卡把它关掉时不能停在这个页签上，落回默认页签。
  const hiddenConcept = state.stage === '6' && !conceptPlanOn();
  if (!isWorkspaceStage(state.stage) || hiddenConcept) state.stage = DEFAULT_WORKSPACE_STAGE;
  const tab = workspaceTabOf(state.stage);
  state.view = viewForTab(tab, state.view, state.whiteboxView);
  if (state.view === '2d' || state.view === '3d') state.whiteboxView = state.view;
  if (tab.id === 'flow') state.figKind = 'flow';
  if (tab.id === 'concept') state.figKind = 'concept';
  if (tab.id !== 'whitebox') {
    state.sideOpen = false;
    state.tool = '';
  }
}

/** 启动时重开上次的关卡；读不到就清掉文件记录，界面偏好保留。 */
async function restoreSession(session) {
  if (!api || !session || !session.file) return false;
  if (state.file) return false;
  let level = null;
  try { level = await api.readLevel(session.file); } catch { level = null; }
  if (state.file) return false; // 期间被命令行参数抢先打开了
  if (!level || !level.doc) {
    toast('上次打开的关卡读不到了，已清除记录', 'bad');
    clearSessionFile(window.localStorage);
    return false;
  }
  let projectInfo = null;
  if (session.projectDir) {
    try { projectInfo = await api.scanProject(session.projectDir); } catch { projectInfo = null; }
  }
  if (!projectInfo || !projectInfo.dir) projectInfo = { dir: session.projectDir || '' };
  loadLevel(level, projectInfo);
  // loadLevel 会按默认规则重置这些，恢复成上次的样子再画一遍。
  if (session.figKind) state.figKind = session.figKind;
  if (session.figArea) state.figArea = session.figArea;
  if (session.collapsedGroups) state.collapsedGroups = session.collapsedGroups;
  if (Array.isArray(session.collapsedSections)) state.collapsedSections = session.collapsedSections;
  normalizeWorkspace();
  renderAll();
  return true;
}

function pushUeLog(line) {
  ueState.log.push(line);
  if (ueState.log.length > 300) ueState.log.shift();
  const el = document.getElementById('ueLog');
  if (el) {
    el.textContent = ueState.log.join('\n');
    el.scrollTop = el.scrollHeight;
  }
}

async function runUeStep(kind) {
  if (!api || ueState.running) return;
  const projectDir = projectDirOf();
  if (!projectDir) { toast('先打开一份关卡或工程，才知道往哪个工程构建', 'bad'); return; }
  const label = UE_RUN_LABEL[kind] || kind;
  ueState.projectDir = projectDir;
  ueState.running = true;
  ueState.kind = kind;
  ueState.error = '';
  ueState.log = [];
  renderSide();
  pushUeLog(`[workbench] ${label}开始：${projectDir}`);
  const res = await api.ueRun({ projectDir, kind });
  ueState.running = false;
  ueState.kind = '';
  if (res && res.entry) ueState.entry = res.entry;
  if (res && res.readback) ueState.report = res.readback;
  if (!res || !res.ok) {
    ueState.error = (res && (res.error || `退出码 ${res.code}`)) || '未知错误';
    pushUeLog(`[workbench] ${label}失败：${ueState.error}`);
  } else {
    pushUeLog(`[workbench] ${label}完成`);
  }
  renderSide();
  renderViewbar();
  return Boolean(res && res.ok);
}

/**
 * 一键流水线（PLAN §10.3.1）：备份 → 生成 → 冒烟 → 几何校验，逐步跑、失败即停。
 * 每一步都是关掉编辑器后 headless 跑一个脚本；跑完立刻回读，报告跟着刷新。
 */
async function runUePipeline() {
  if (!api || ueState.running) return;
  const projectDir = projectDirOf();
  if (!projectDir) { toast('先打开一份关卡或工程，才知道往哪个工程构建', 'bad'); return; }
  // 先过一次前置检查：不过就不开跑，省得白等四个 UE 启动。
  ueState.projectDir = projectDir;
  ueState.entry = await api.uePreflight(projectDir);
  if (!ueState.entry || !ueState.entry.ready) {
    ueState.error = '前置检查没过：先修 ❌ 项再跑流水线';
    renderSide();
    toast('前置检查没过，先修 ❌ 项', 'bad');
    return;
  }
  ueState.running = true;
  ueState.log = [];
  ueState.error = '';
  ueState.pipeline = { steps: UE_PIPELINE_STEPS.slice(), current: '', done: [], failed: '' };
  renderSide();
  pushUeLog(`[workbench] 流水线开始：备份 → 生成 → 冒烟 → 几何校验 · ${projectDir}`);
  let ok = true;
  for (const kind of UE_PIPELINE_STEPS) {
    ueState.pipeline.current = kind;
    ueState.kind = kind;
    renderSide();
    pushUeLog(`[workbench] ── ${UE_RUN_LABEL[kind]}开始`);
    const started = Date.now();
    const res = await api.ueRun({ projectDir, kind });
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    if (res && res.entry) ueState.entry = res.entry;
    if (res && res.readback) ueState.report = res.readback;
    const stepOk = Boolean(res && res.ok);
    if (stepOk) {
      ueState.pipeline.done.push(kind);
      pushUeLog(`[workbench] ── ${UE_RUN_LABEL[kind]}完成（${secs}s）`);
    } else {
      const why = (res && (res.error || `退出码 ${res.code}`)) || '未知错误';
      ueState.pipeline.failed = kind;
      ueState.error = `${UE_RUN_LABEL[kind]}失败：${why}`;
      pushUeLog(`[workbench] ── ${UE_RUN_LABEL[kind]}失败（${secs}s）：${why}`);
      ok = false;
      break;
    }
    // 每步跑完就回读一次：报告卡跟着走，不用等全部结束。
    const read = await api.ueReadback(projectDir);
    if (read && read.readback) ueState.report = read.readback;
    renderSide();
  }
  ueState.running = false;
  ueState.kind = '';
  ueState.pipeline.current = '';
  pushUeLog(ok ? '[workbench] 流水线跑完' : '[workbench] 流水线中断，后面的步骤没有再跑');
  renderSide();
  renderViewbar();
  toast(ok ? '引擎流水线跑完：四步都过了' : `流水线卡在「${UE_RUN_LABEL[ueState.pipeline.failed] || ''}」，看日志`, ok ? 'ok' : 'bad');
}

async function checkUe() {
  if (!api) return;
  const projectDir = projectDirOf();
  if (!projectDir) { toast('先打开一份关卡或工程', 'bad'); return; }
  ueState.projectDir = projectDir;
  ueState.entry = await api.uePreflight(projectDir);
  ueState.error = '';
  renderSide();
  renderViewbar();
}

async function readUeReports() {
  if (!api) return;
  const projectDir = projectDirOf();
  if (!projectDir) return;
  const res = await api.ueReadback(projectDir);
  ueState.entry = (res && res.entry) || ueState.entry;
  ueState.report = (res && res.readback) || null;
  renderSide();
}

// ---------- B10 / B12 / B4：验收（差异审计 · 总报告 · 版本快照 · 区域状态） ----------
const AREA_STATE_LABEL = { planned: '未建（planned）', built: '已建（built）', tested: '实测通过（tested）', handTuned: '已手调（handTuned）', approved: '已完成（approved）' };

async function runAcceptanceReport() {
  if (!api || !api.acceptanceReportAll || !state.file) return;
  toast('正在跑总报告…', '');
  const res = await api.acceptanceReportAll(state.file);
  if (!res || !res.ok) {
    toast(`总报告失败：${(res && res.error) || '未知原因'}`, 'bad');
    return;
  }
  await readUeReports();
  const verdict = res.report && res.report.verdict;
  const text = { pass: '通过', fail: '不通过', incomplete: '不完整（有未执行 / 退化项）' }[verdict] || String(verdict || '已出');
  toast(`总报告已出：${text}`, verdict === 'pass' ? 'ok' : 'bad');
}

async function snapshotAcceptanceVersion() {
  if (!api || !api.acceptanceSnapshot || !state.file) return;
  const res = await api.acceptanceSnapshot(state.file);
  if (!res || !res.ok) { toast(`版本快照失败：${(res && res.error) || '未知原因'}`, 'bad'); return; }
  await readUeReports();
  toast(`已存版本快照 versions/v${res.version}.json`, 'ok');
}

async function setAreaStateFromUi(el) {
  if (!api || !api.acceptanceSetAreaState || !state.file) return;
  const res = await api.acceptanceSetAreaState({ file: state.file, areaId: el.dataset.area || '', state: el.value });
  if (!res || !res.ok) { toast(`区域状态没写成：${(res && res.error) || '未知原因'}`, 'bad'); return; }
  await readUeReports();
  toast(`${el.dataset.area} 区域状态已记为 ${AREA_STATE_LABEL[el.value] || el.value}`, 'ok');
}

// ---------- 提示与弹窗 ----------
let toastTimer = 0;
function toast(message, tone = '') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast ${tone}`.trim();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

/** 交互被拒绝时在屏幕正中闪约 1 秒（硬规则 27）；不代替底部常驻提示。 */
let centerFlashTimer = 0;
function flashCenterMessage(message, tone = 'bad') {
  if (!message) return;
  let el = document.getElementById('centerFlash');
  if (!el) {
    el = document.createElement('div');
    el.id = 'centerFlash';
    document.body.appendChild(el);
  }
  el.className = `center-flash ${tone}`.trim();
  el.textContent = message;
  clearTimeout(centerFlashTimer);
  centerFlashTimer = setTimeout(() => el.classList.add('hidden'), 1100);
}

function renderModals() {
  const host = $('modalStack');
  host.innerHTML = modalStackHtml(state.modals);
  host.classList.toggle('hidden', !state.modals.length);
}

function openModal(modal) {
  state.modals = pushModal(state.modals, modal);
  renderModals();
}

function closeModal(id, reason = 'programmatic') {
  const modal = state.modals.find((item) => item.id === id) || null;
  state.modals = popModal(state.modals, id);
  renderModals();
  // 走按钮关闭时不喊 onClose：那条路由 onChoice 收尾，别让同一个弹窗回两次话。
  if (reason !== 'action' && modal && typeof modal.onClose === 'function') modal.onClose();
  return modal;
}

/** 弹窗就地报错：只更新错误行插槽（不重画整层，输入框内容原样保留）；没有插槽返回 false 由调用方整层重画。 */
function paintModalError(modal) {
  const host = $('modalStack');
  if (!host || !host.querySelectorAll) return false;
  const layer = [...host.querySelectorAll('[data-modal-layer]')].find((el) => el.dataset.modalLayer === modal.id) || null;
  const slot = layer ? layer.querySelector('[data-modal-error-slot]') : null;
  if (!slot) return false;
  slot.innerHTML = modalErrorHtml(modal.error);
  return true;
}

/** 有 beforeChoice 钩子的弹窗：返回非空串 = 拦下这次点击（弹窗不关、输入不动，只出红字）；没钩子 / 返回空 = 照旧关。 */
function interceptModalChoice(modal, choice) {
  if (!modal || typeof modal.beforeChoice !== 'function') return false;
  const problem = modal.beforeChoice(choice);
  if (!problem) return false;
  modal.error = String(problem);
  if (!paintModalError(modal)) renderModals();
  return true;
}

/** 收掉弹窗上的红字（用户改了输入时用）；不重画输入框。 */
function clearModalError(id) {
  const modal = state.modals.find((item) => item.id === id);
  if (!modal || !modal.error) return;
  modal.error = '';
  if (!paintModalError(modal)) renderModals();
}

function openHelp() {
  openModal({
    id: 'help',
    title: '快捷键与操作',
    body: `<ul>
      <li><b>页签</b>：顶部 内容设计 / 流程图 / 白盒 / 开发项检查；启用概括鸟瞰图时多一个「概括鸟瞰图」页签，左栏与右栏跟着换。开发项检查按 区域 → 房间 → 内容名称 三级列出所有内容投放，点「跳转」切到白盒 3D 并自动聚焦；来回切页签保持展开 / 收起与滚动位置</li>
      <li><b>菜单 → 设置 → 概括鸟瞰图</b>：勾选 = 启用阶段 5（写回 <code>level.json</code> 的 <code>meta.conceptPlanEnabled</code>，版本 +1）；取消 = 隐藏页签、后续跳过阶段 5</li>
      <li><b>白盒 · 左栏三切页</b>：图层 / 楼层下面分「场景」（地形工具 + 新增的「地形」类型占位）/「内容」（内容标记）/「体验」（目标设计 + 路线 + 引导），快捷键 1 / 2 / 3 切换；原来的 1~4 视图快捷键已移除</li>
      <li><b>体验 · 目标设计</b>：只在「白盒 + 左栏体验页签」显示。左栏点「＋ 中期目标」后在 2D / 3D 的地图外（整关可玩范围最外矩形之外）点一下放点；点只能拖、拖进地图松手会弹回。左上角长期目标单击可改；中期目标未选中只占 1 行、选中才展开全文，点文字跳到它的点，悬停行尾出 ⋮⋮（拖动排序）与 ✎（改字，双击文字也行），回车或点别处保存、Esc 放弃；3D 里镜头高度达到「3D 显示高度」（默认 20 米，可改）才显示中期点，选中的那条也不例外。选中中期目标时 2D / 3D 都可按 <kbd>R</kbd> 再点一个引导项，把它挂成这条中期的短期目标（一个引导项只属一条；挂到别处直接改挂；挂上 / 解绑把引导项退回「待检查」）；Esc / 右键 / 点空白退出。右栏可解除关联、改高度、删除中期目标（名下引导项保留并解除关联）；文字在左上角改。</li>
      <li><b>体验 · 引导</b>：点目的分类旁的 ＋ → 在画布上点一下放「引导目的」落点（先选中的元素会一起带上，角色先按「吸引注意」）。选中目的后在右栏写名称 / 分类 / 意图 / 有效性 / 完成度 / 备注、改关联元素角色（关联元素从画布选中后在它右栏底部「引导关联」里加入）；拖菱形改落点。有效性不是「有效」或有缺项时图标亮红色警告。F5「开发项检查」的「引导清单」子页可按分类 / 区域 / 有效性 / 完成度 / 关键词筛选，行内改结论与完成度 → 「跳转」回白盒 3D 聚焦</li>
      <li><b>白盒 · 地形工具</b>：左栏点工具后在 2D / 3D 拖出范围，单击按默认尺寸；<b>建完一件就自动退出创建</b>（一次只建一件，折线工具以双击 / <kbd>Enter</kbd> 结束那一条为一件），要再建重新点工具；<kbd>Esc</kbd> 取消。房间 / 通道 / 门 / 圆柱 / 墙 生成后是整体控件，拖动 / 缩放 / 删除按整体走，右栏可拆散</li>
      <li><b>白盒 · 装饰贴地</b>：装饰四类（圆柱 / 圆锥 / 立方体 / 墙）放置和拖动都自动贴到下面的地面 / 平台 / 桥 / 窄檐顶面，也可以叠在已放的立方体 / 圆柱上；底下找不到承托面就不给放（拖框变红、「没有地面」），拖动时停在地上不悬空</li>
      <li><b>白盒 · 墙体 / 栏杆</b>：选中房间 / 自定义房间 / 通道后，右栏「墙体」里逐面看状态，视口顶部中央有「隐藏全部墙体 / 显示全部墙体」；选中任意一面墙（含单独创建的墙）时，鼠标左侧出快捷开关：<b>H</b> 隐藏 / 显示这一段墙，<b>G</b> 替换为栏杆 / 恢复为墙（单独创建的墙没有隐藏入口，只出 G）。隐藏或换成栏杆的墙不画也不进 UE，挂在上面的门窗 / 窄檐跟着不显示，恢复墙时回来。装饰里也可以直接放独立「栏杆」。</li>
      <li><b>白盒 · 参考层</b>：视图条 3D / 2D 右边的「参考层」按钮切换显示 / 隐藏（鼠标停上去看有效层 / 块数 / 白盒层数）；只读、不能选中；只跟楼层条——选中 1F 就只显示概括图 1F 那一层，总览 = 全部层；读已保存的概括图。画布上只画参考层和工作台放置的组件</li>
      <li><b>2D</b>：拖方块移动 · 拖角/边缩放 · 滚轮缩放 · Shift 拖动平移 · Shift 点构件加选 / 减选 · 选中后拖构件中心的坐标轴 = 只沿那根轴移动 · F 聚焦选中 · 视图条里可开关吸附</li>
      <li><b>3D</b>：左键点选 · 左键按住拖动改位置 · 左键拖空白平移 · Shift 点构件加选 / 减选（按住拖动仍是只改高度） · 顶栏按钮或 W / E / R 切 移动 / 旋转 / 缩放，一次只显示当前模式的整套手柄：移动拖箭头或平面块 · 旋转拖圈（只画朝向镜头的一半） · 缩放拖两侧方块（抓住哪边就从哪边伸缩，对面固定）或中心方块（等比、中心不动） · 右键按住摇动视角；按住右键时 WASD 平移镜头、Q / E 升降 · 滚轮缩放 · F 聚焦选中 · Z 切世界 / 自身坐标 · 「3D 吸附」三类分别开关、调档，按住 X 临时反转 · 按住右键滚轮调移动速度</li>
      <li><b>怪物组与触发召唤</b>：选中六档怪物后按 <kbd>R</kbd>，再点六芒星触发召唤点即可快捷归属（选中多只时一起归属）；也可在怪物面板改归属 / 取消。归属后图标与模型旁显示「召」，同点怪物自动成为一个仇恨组。选中组内任意一只，2D 画布会用闭合弧线围出整组（3D 不画组外圈）。「敌人投放点」的档位里选「触发召唤」可放触发点；其出现方式文字只记录、不执行。</li>
      <li><b>流程图 / 概括鸟瞰图</b>：在嵌入的 drawio 里直接改，保存走编辑器右上角「保存」或 Ctrl+S（自动回写 level.json）；出图只走命令行脚本</li>
      <li><b>属性与快捷键提示</b>：白盒里选中构件才出右栏属性，Esc 或 × 收起。画布右下角的只读文字说明会跟着当前状态变：量尺 / 放置 / 连线 / 选点时先说正在做的事；有选中目标时列出此刻可用的快捷键（多选分清「对选中的全部」和「只对最后点选的一件」）；没选中时列出当前 2D / 3D 视图的常态键鼠操作。旧图例入口已移除，鼠标旁的按钮和上面的快捷键提示照旧。</li>
      <li><b>设置</b>：菜单「设置 → 颜色配置…」调 2D / 3D 各元素的颜色与透明度（写进当前关卡的 <code>legend</code> 与 <code>view</code>，引擎仍只读构件颜色）；弹窗底部的「恢复默认配色」把整页改回内置白盒配色，再点「应用到关卡」才写进关卡；「设置 → 构件默认参数…」调新建构件 / 放置工具的默认长宽高与角度（只影响下一次创建，存在本机）；鼠标停在「设置 → 外观」上，旁边展开「深色模式 / 浅色模式」，点哪项立即换、不弹窗，只改界面并记在本机；「设置 → 界面字号…」用滑杆或减 / 加按钮把工作台文字整体放大或缩小（六档字号同比例，默认 100%），可实时预览，取消不改，只记本机显示、不写关卡</li>
      <li><b>设置 → 自然光…</b>：整关一套自然光（太阳方位 / 高度、时段、天光强度与颜色、曝光偏置、环境光下限），不做逐区、不涉及窗与开口；只改当前关卡的 <code>level.json.sunlight</code>，绝不读写工程级 <code>BuildWhiteboxTool/标尺/自然光.json</code>；选了「自定义」参数即自动标「未验证（需回标尺关重验）」；工作台只作预览、不参与验收（验收只认 UE 截图）</li>
      <li><b>量尺（M）</b>：2D / 3D 里点两点读距离 / 高差 / 坡度 / 方位；吸附到角点 / 边中点 / 路径点，<kbd>Shift</kbd> 临时关吸附，<kbd>Esc</kbd> 先清点再退出。读数在画布左下角卡片里，可复制。只量不写，不进关卡数据</li>
      <li><b>快捷键</b>：F1 / F2 / F3 / F4 / F5 切顶部 内容设计 / 流程图 / 概括鸟瞰图 / 白盒 / 开发项检查（页签名后面写着；焦点在嵌入的 drawio 里也认 F1~F5）· 流程图页里 1 / 2 / 3 切 流程图 / 气泡图 / 分屏；气泡图里按（~）切 通道 / 流程 · Ctrl+K 命令面板 · Ctrl+E 编辑文档 · 白盒里按（·）来回切 2D / 3D（· 是 Esc 下面那个键） · 3D 里按（Z）切世界坐标 / 自身坐标 · 3D 里 W / E / R 切移动 / 旋转 / 缩放（按住右键看视角时 E 归升降；编辑路线时 R 仍连线；选中中期目标时 R 改为关联引导项；选中六档怪物时 R 改为快捷归属，再点触发召唤点） · 1 / 2 / 3 切白盒左栏 场景 / 内容 / 体验 · M 量尺 · H 隐藏 / 显示选中的单面墙 · G 把选中的单面墙替换为栏杆 / 恢复为墙 · Ctrl+S 保存 · Ctrl+Z 撤销 · Ctrl+Shift+Z 重做 · Ctrl+D 复制 · Delete 删除 · Esc 关闭</li>
      <li><b>编辑边界</b>：几何只动白名单（<code>areas[].aabb</code> / <code>shapes[]</code> / <code>markers[].pos</code>）；标记的语义字段与 <code>attrs</code> 也可编辑（按 kind 只出该类型字段，新建时其余必填字段留空、由校验提示补全）。例外是菜单「设置」写的 <code>meta.conceptPlanEnabled</code>、<code>legend</code> 颜色 / 透明度和 <code>view</code> 视图外观。</li>
    </ul>`,
    actions: [{ choice: 'close', label: '知道了', kind: 'primary' }],
  });
}

// ---------- 设置：颜色配置 / 构件默认参数 ----------
/** 颜色配置：读当前关卡的 legend + view，应用后写回同一份数据（2D / 3D 立即重画）。 */
function openColorSettings() {
  if (!state.doc) {
    toast('先打开一份关卡：颜色配置会写进这份关卡的数据', 'bad');
    return;
  }
  const draft = { mode: 'colors', legend: legendStyles(state.doc), view: viewAppearance(state.doc) };
  state.settingsDraft = draft;
  showColorSettingsModal(draft);
}

/** 颜色配置弹窗：底部三个动作——恢复默认配色 / 取消 / 应用到关卡。 */
function showColorSettingsModal(draft) {
  openModal({
    id: 'color-settings',
    title: '颜色配置',
    size: 'wide',
    body: colorSettingsHtml(draft),
    actions: [
      { choice: 'reset', label: '恢复默认配色' },
      { choice: 'cancel', label: '取消' },
      { choice: 'apply', label: '应用到关卡', kind: 'primary' },
    ],
    onChoice: (choice) => {
      if (choice === 'apply') applyColorSettings();
      else if (choice === 'reset') {
        // 只改草案：弹窗重新打开显示内置配色，点「应用到关卡」才写进关卡。
        resetColorDraft(draft);
        state.settingsDraft = draft;
        showColorSettingsModal(draft);
        toast('已恢复默认配色（还没应用到关卡）', '');
      } else {
        state.settingsDraft = null;
      }
    },
    onClose: () => { state.settingsDraft = null; },
  });
}

/** 把颜色草案改回内置白盒配色；不动关卡数据。 */
function resetColorDraft(draft) {
  if (!draft) return;
  draft.legend = legendStyles({});
  draft.view = viewAppearance({});
}

function applyColorSettings() {
  const draft = state.settingsDraft;
  if (!draft || draft.mode !== 'colors' || !state.doc) return;
  snapshot();
  applyLegendAppearance(state.doc, draft.legend);
  applyViewAppearance(state.doc, draft.view);
  state.settingsDraft = null;
  state.dirty = true;
  rebuild();
  // 3D 里应用完不重新适配镜头：只换材质颜色 / 透明度。
  refresh3dAfterRebuild();
  renderAll();
  toast('颜色已应用 · 按 Ctrl+S 保存到关卡文件', 'ok');
}

// ---------- 设置：自然光（整关 sunlight，2026-12-27） ----------
// 只改当前关卡的 level.json.sunlight；绝不读写工程级 BuildWhiteboxTool/标尺/自然光.json（硬口径：工作台只作预览、
// 不参与验收，验收只认 UE 截图）。preset = custom 即自动「未验证（需回标尺关重验）」。

/** 自然光设置：读当前关卡的 sunlight 草稿（mode / preset / custom 六个字段）。 */
function openSunlightSettings() {
  if (!state.doc) {
    toast('先打开一份关卡：自然光参数写在这份关卡的数据里', 'bad');
    return;
  }
  const draft = { kind: 'sunlight', ...sunlightDraft(state.doc.sunlight) };
  state.settingsDraft = draft;
  showSunlightSettingsModal(draft);
}

/** 自然光弹窗：恢复缺省（均匀受光）/ 取消 / 应用到关卡。 */
function showSunlightSettingsModal(draft) {
  openModal({
    id: 'sunlight-settings',
    title: '自然光',
    size: 'wide',
    body: sunlightSettingsHtml(draft),
    actions: [
      { choice: 'reset', label: '恢复缺省（均匀受光）' },
      { choice: 'cancel', label: '取消' },
      { choice: 'apply', label: '应用到关卡', kind: 'primary' },
    ],
    onChoice: (choice) => {
      if (choice === 'apply') applySunlightSettings();
      else if (choice === 'reset') {
        // 只改草案：弹窗显示缺省值，点「应用到关卡」才写进关卡。
        const base = sunlightDraft(null);
        draft.mode = base.mode;
        draft.preset = base.preset;
        draft.params = base.params;
        state.settingsDraft = draft;
        showSunlightSettingsModal(draft);
        toast('已恢复缺省（均匀受光，还没应用到关卡）', '');
      } else {
        state.settingsDraft = null;
      }
    },
    onClose: () => { state.settingsDraft = null; },
  });
}

/** 把自然光草案写回当前关卡的 level.json.sunlight（一步撤销），随后重画 3D 预览。 */
function applySunlightSettings() {
  const draft = state.settingsDraft;
  if (!draft || draft.kind !== 'sunlight' || !state.doc) return;
  snapshot();
  const out = applySunlightDraft(state.doc, draft);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '自然光参数不合法', 'bad');
    return;
  }
  state.settingsDraft = null;
  state.dirty = true;
  rebuild();
  refresh3dAfterRebuild();
  renderAll();
  if (out.unverified) toast('自然光已应用：本关覆盖（未验证，需回标尺关重验）· 按 Ctrl+S 保存到关卡文件', 'ok');
  else if (out.removed) toast('自然光已应用：缺省（均匀受光）· 按 Ctrl+S 保存到关卡文件', 'ok');
  else toast('自然光已应用：继承工程级已验证参数 · 按 Ctrl+S 保存到关卡文件', 'ok');
}

/** LW_SHOT 自动截图（主进程 captureShots）用的预览开关：临时把 3D 自然光换成指定参数。
 *  只影响内存里的预览（不改 state.doc、不进撤销栈、不写工程级 BuildWhiteboxTool/标尺/自然光.json）；
 *  传 null 回到关卡数据 level.json.sunlight。 */
function setSunlightPreview(next) {
  state.sunlightPreview = next && typeof next === 'object' ? next : null;
  if (view3d) view3d.setSunlight(state.sunlightPreview);
}
window.__lwPreviewSunlight = setSunlightPreview;

// ---------- 外观（TASK-038）：深浅主题只改属性 + 本机存储，不碰关卡数据 ----------

/** 画布数据色压明度（TASK-039 R2）：关卡数据里的图例 / 参考层色原样不动，
 *  只在绘制前按主题给的系数压 HSL 明度——色相与饱和度不变，「明度编码通行性」的相对次序也就不变。
 *  系数来自 --canvas-ink-scale（深色 = 1，即原色），所以这里没有按主题挑色的分支，也没有第二套色值。 */
function dimCanvasColor(color, scale) {
  const hex = String(color || '').trim();
  const k = Number(scale);
  if (!(k > 0) || k === 1 || !/^#[0-9a-fA-F]{6}$/.test(hex)) return color;
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rgb[0]) h = ((rgb[1] - rgb[2]) / d + (rgb[1] < rgb[2] ? 6 : 0)) / 6;
    else if (max === rgb[1]) h = ((rgb[2] - rgb[0]) / d + 2) / 6;
    else h = ((rgb[0] - rgb[1]) / d + 4) / 6;
  }
  const nl = Math.max(0, Math.min(1, l * k));
  const a = s * Math.min(nl, 1 - nl);
  const ch = [0, 8, 4].map((n) => {
    const seg = (n + h * 12) % 12; // HSL 的 12 段色环：R=0 / G=8 / B=4
    return Math.round(255 * (nl - a * Math.max(-1, Math.min(seg - 3, 9 - seg, 1))));
  });
  return '#' + ch.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** 画布取色统一入口（TASK-039）：画布颜色一律从这里读主题变量，读一次交给 view2d / view3d。
 *  画布代码里不许再写死颜色，也不许按主题分支挑色。 */
function canvasPalette() {
  const cs = getComputedStyle(document.documentElement);
  const read = (name) => (cs.getPropertyValue(name) || '').trim();
  const inkScale = Number(read('--canvas-ink-scale')) || 1;
  return {
    bg: read('--canvas-bg'),
    ink: read('--canvas-ink'),
    fg: read('--canvas-fg'),
    fg2: read('--canvas-fg-2'),
    accent: read('--canvas-accent'),
    summon: read('--canvas-summon'),
    chip: read('--canvas-chip'),
    line: read('--canvas-line'),
    hatch: read('--canvas-hatch'),
    shadow: read('--canvas-shadow'),
    select: read('--canvas-select'),
    /** 群组选中虚线框 / 地面网格（TASK-039-R3）：同样只从主题变量取，绘制处不按主题分支。 */
    groupBox: read('--canvas-group-box'),
    groupBoxOpacity: Number(read('--canvas-group-box-opacity')) || 1,
    grid1: read('--canvas-grid-1'),
    grid2: read('--canvas-grid-2'),
    inkScale,
    /** 数据色压明度（浅色主题用）；不按主题分支，只看系数。 */
    dim: (color) => dimCanvasColor(color, inkScale),
    ok: read('--ok'),
    warn: read('--warn'),
    bad: read('--bad'),
    cat: {
      area: read('--canvas-cat-area'),
      scene: read('--canvas-cat-scene'),
      component: read('--canvas-cat-component'),
      other: read('--canvas-cat-other'),
      marker: read('--canvas-cat-marker'),
    },
    /** 路线四种类型（体验层）：主路 / 支路 / 毛细血管三级明度 + 特殊品红；随主题走。 */
    'route-main': read('--canvas-route-main'),
    'route-secondary': read('--canvas-route-secondary'),
    'route-capillary': read('--canvas-route-capillary'),
    'route-special': read('--canvas-route-special'),
    /** 引导点（体验层）：统一一个颜色，不按目的分类着色；随主题（深浅各自适配）。 */
    guide: read('--canvas-guide'),
    /** 整关自然光（2026-12-27）：意图图的两个强调色 —— 太阳方向暖黄 + 引导目标高亮。 */
    sun: read('--canvas-sun'),
    goal: read('--canvas-goal'),
    /** 可交互门（2026-12-31 批次②b）：2D 洞口实心亮琥珀细条 + 白色开门方向虚线；随主题。 */
    mechdoor: read('--canvas-mechdoor'),
    mechdoorOpen: read('--canvas-mechdoor-open'),
  };
}

/** 换主题后把新配色推给两块画布：2D 立即重画、3D 立即换底并重建参考面（不用刷新、不用切页签）。 */
function syncCanvasTheme() {
  const palette = canvasPalette();
  if (view2d) view2d.setPalette(palette);
  if (view3d) view3d.setPalette(palette);
}

/** 换主题：只动 data-theme 与本机存储；不置 dirty、不进撤销栈、不重建几何。
 *  换完把主题回报给主进程，菜单「设置 → 外观」里那一项的单选勾才会跟着挪。 */
function applyTheme(theme) {
  const next = normalizeTheme(theme);
  document.documentElement.dataset.theme = next;
  state.theme = next;
  try { window.localStorage.setItem('lw.theme', next); } catch { /* 忽略 */ }
  syncCanvasTheme();
  // 内嵌 drawio 的深浅是页面参数：连同未保存的 XML 重载，只换外观、不改内容。
  for (const view of Object.values(drawioViews)) {
    if (view && typeof view.setTheme === 'function') void view.setTheme(next);
  }
  if (bubbleView) bubbleView.render();
  syncMenu();
}

/** 界面字号：只把 --fs-scale 设为百分数 / 100；六档字号按同一比例变，布局尺寸不动。 */
function setFontScaleCss(percent) {
  const next = normalizeFontScale(percent);
  document.documentElement.style.setProperty('--fs-scale', String(next / 100));
  syncTopbarFit();
  syncViewbarFit();
  // 顶栏 / 视口条折行或侧栏变宽后，画布可用区域跟着变：让 2D / 3D / 图视图重新量一次尺寸。
  if (view2d) view2d.resize('center');
  if (view3d) view3d.resize();
  if (figView) figView.resize();
  renderShortcutHints();
  return next;
}

/** 落定界面字号：改显示 + 记到本机。不进撤销栈、不碰关卡数据。 */
function applyFontScale(percent) {
  const next = setFontScaleCss(percent);
  state.fontScale = next;
  try { window.localStorage.setItem('lw.fontScale', String(next)); } catch { /* 忽略 */ }
  return next;
}

/** 字号弹窗输入时把滑杆 / 百分比 / 加减按钮的禁用态一起刷新（不重建弹窗，拖动不丢焦点）。 */
function paintFontScaleDraft(percent) {
  const value = normalizeFontScale(percent);
  const range = $('fontScaleRange');
  if (range && Number(range.value) !== value) range.value = String(value);
  const out = $('fontScaleValue');
  if (out) out.textContent = `${value}%`;
  for (const btn of document.querySelectorAll('[data-action="font-scale-step"]')) {
    const step = Number(btn.dataset.step) || 0;
    btn.disabled = step < 0 ? value <= FONT_SCALE_MIN : value >= FONT_SCALE_MAX;
  }
}

function openFontSettings() {
  const draft = { mode: 'font', value: state.fontScale };
  state.settingsDraft = draft;
  showFontSettingsModal(draft);
}

/** 界面字号弹窗：恢复默认 / 取消 / 应用；拖动时先预览，取消或按 Esc 回到已保存的字号。 */
function showFontSettingsModal(draft) {
  openModal({
    id: 'font-settings',
    title: '界面字号',
    body: fontScaleSettingsHtml(draft.value),
    actions: [
      { choice: 'reset', label: '恢复默认 100%' },
      { choice: 'cancel', label: '取消' },
      { choice: 'apply', label: '应用', kind: 'primary' },
    ],
    onChoice: (choice) => {
      if (choice === 'apply') applyFontScaleDraft();
      else if (choice === 'reset') {
        draft.value = 100;
        setFontScaleCss(100);
        state.settingsDraft = draft;
        showFontSettingsModal(draft);
        toast('已恢复默认字号（还没应用）', '');
      } else {
        setFontScaleCss(state.fontScale);
        state.settingsDraft = null;
      }
    },
    onClose: () => {
      if (state.settingsDraft !== draft) return;
      setFontScaleCss(state.fontScale);
      state.settingsDraft = null;
    },
  });
}

function applyFontScaleDraft() {
  const draft = state.settingsDraft;
  if (!draft || draft.mode !== 'font') return;
  const next = applyFontScale(draft.value);
  state.settingsDraft = null;
  toast(`界面字号已设为 ${next}%（已记住，只改本机显示）`, 'ok');
}

/** 构件默认参数：本机全局；只影响下一次新建，不改已有构件。 */
function openCreationDefaults() {
  const draft = { mode: 'defaults', values: { ...state.creationDefaults.values } };
  state.settingsDraft = draft;
  openModal({
    id: 'creation-defaults',
    title: '构件默认参数',
    size: 'wide',
    body: creationDefaultsHtml(draft.values),
    actions: [
      { choice: 'cancel', label: '取消' },
      { choice: 'apply', label: '保存默认值', kind: 'primary' },
    ],
    onChoice: (choice) => {
      if (choice === 'apply') applyCreationDefaults();
      else state.settingsDraft = null;
    },
    onClose: () => { state.settingsDraft = null; },
  });
}

function applyCreationDefaults() {
  const draft = state.settingsDraft;
  if (!draft || draft.mode !== 'defaults') return;
  state.creationDefaults = normalizeCreationDefaults({ values: draft.values });
  state.settingsDraft = null;
  writeCreationDefaults(window.localStorage, state.creationDefaults);
  // 左栏通道墙高输入框同步到新的默认值；已经放着 / 建好的构件不变。
  state.toolWallHeight = Number(state.creationDefaults.values['corridor.wallHeight']) || state.toolWallHeight;
  renderRail();
  syncToolViews();
  toast('默认参数已保存：只影响下一次创建', 'ok');
}

function settingsDraftModalId(draft) {
  if (!draft) return '';
  if (draft.kind === 'sunlight') return 'sunlight-settings';
  return draft.mode === 'colors' ? 'color-settings' : 'creation-defaults';
}

/** 设置弹窗正文按当前草稿重画（自然光页切 mode / preset 时，六字段的可用状态与「未验证」提示要跟着变）。 */
function refreshSettingsDraftModal() {
  const draft = state.settingsDraft;
  if (!draft) return;
  const modal = state.modals.find((item) => item.id === settingsDraftModalId(draft));
  if (!modal) return;
  modal.body = draft.kind === 'sunlight'
    ? sunlightSettingsHtml(draft)
    : (draft.mode === 'colors' ? colorSettingsHtml(draft) : creationDefaultsHtml(draft.values));
  renderModals();
}

/** 设置弹窗里的「恢复默认」：只改表单，不应用、不关窗。 */
function resetSettingsDraft() {
  const draft = state.settingsDraft;
  if (!draft) return;
  if (draft.kind === 'sunlight') {
    const base = sunlightDraft(null);
    draft.mode = base.mode;
    draft.preset = base.preset;
    draft.params = base.params;
  } else if (draft.mode === 'colors') {
    resetColorDraft(draft);
  } else {
    draft.values = creationDefaultValues();
  }
  refreshSettingsDraftModal();
  toast('已恢复默认值（还没应用）', '');
}

/** 设置表单输入：颜色存 #rrggbb，透明度夹在 0–1，默认参数收数字。 */
function setSettingsValue(draft, path, raw) {
  if (!draft || !path) return;
  // 自然光设置页（2026-12-27）：mode / preset 走枚举，六字段只收数字（清空记 NaN，应用时报不合法，不悄悄当 0）。
  if (draft.kind === 'sunlight') {
    const key = String(path).replace(/^sunlight\./, '');
    if (key === 'mode') { if (SUNLIGHT_MODES.includes(raw)) draft.mode = raw; return; }
    if (key === 'preset') { if (SUNLIGHT_PRESETS.includes(raw)) draft.preset = raw; return; }
    if (key === 'skyColor') { const hex = colorToHex(raw); if (hex) draft.params.skyColor = hex; return; }
    if (SUNLIGHT_PARAM_KEYS.includes(key)) {
      draft.params[key] = String(raw).trim() === '' ? NaN : Number(raw);
    }
    return;
  }
  if (draft.mode === 'font') {
    draft.value = normalizeFontScale(raw);
    setFontScaleCss(draft.value);
    paintFontScaleDraft(draft.value);
    return;
  }
  if (draft.mode === 'defaults') {
    const n = Number(raw);
    if (Number.isFinite(n)) draft.values[path] = n;
    return;
  }
  const parts = String(path).split('.');
  let node = draft;
  for (let i = 0; i < parts.length - 1; i += 1) {
    node = node[parts[i]];
    if (!node || typeof node !== 'object') return;
  }
  const key = parts[parts.length - 1];
  if (key === 'color') {
    const hex = colorToHex(raw);
    if (hex) node[key] = hex;
    return;
  }
  const n = Number(raw);
  if (Number.isFinite(n)) node[key] = Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
}

// ---------- 模型与渲染 ----------
function rebuild() {
  // 旧路线数据（routes[]）在载入时迁成网状图；幂等，不标未保存。
  if (state.doc) migrateRoutesToGraph(state.doc);
  state.model = state.doc ? buildModel(state.doc, state.issues) : null;
  if (state.model) {
    // 概念图图片数据只在内存里，按引用挂上，2D / 3D 读同一份（不写关卡）。
    state.model.conceptImages = state.conceptImages;
    state.model.flowNodes = ((state.doc.flow || {}).nodes || []).length;
    // 网状路线给 2D / 3D 画用：节点高度优先用入库的 z，没有就按当前楼层地面算。
    const routeGraph = buildRouteGraph(state.doc);
    state.model.routeNodes = routeGraph.nodes;
    state.model.routeEdges = routeGraph.edges;
    state.model.routes = routeGraph.nodes.length;
    // 引导子节点实时位置（引用型跟被引用对象）：2D / 3D 绘制与取景读同一份。
    attachGuideChildPositions(state.model, state.doc);
    state.model.protoById = Object.fromEntries(((state.protoState && state.protoState.copies) || [])
      .filter((c) => c && c.id)
      .map((c) => [c.id, { ...c, glbBase64: c.assetBase64 || '' }]));
    // 关卡骨架（2026-12-19）：同一份数据只看房间 / 平台（含自定义）/ 通道 / 出生点 / 存档点。
    // 提醒要在过滤前算（要用整关的 shapes 判落点），模型再换成骨架视图。
    state.skeletonWarnings = state.skeleton ? skeletonWarnings(state.doc, state.model) : [];
    // 山体提醒（3b-3a）：同样要在骨架过滤前算 —— 骨架视图里山体被藏起来，但提醒照样算整关的。
    state.mountainWarnings = mountainWarnings(state.doc, state.model);
    if (state.skeleton) state.model = skeletonModel(state.model);
  } else {
    state.skeletonWarnings = [];
    state.mountainWarnings = [];
  }
  if (state.doc) void ensureConceptImagesLoaded();
}

// ---------- 气泡图概念图：内存里的图片数据（相对路径 → data URL / 原始宽高） ----------
function conceptImageDims(dataUrl) {
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth || 1600, height: img.naturalHeight || 900 });
      img.onerror = () => resolve({ width: 1600, height: 900 });
      img.src = dataUrl;
    } catch { resolve({ width: 1600, height: 900 }); }
  });
}

/** 把气泡图里引用到的概念图读进内存（SVG 缩略图 / 3D 纹理 / 左栏选择器都要用）。
 *  读回后刷新气泡图、2D / 3D、左栏与右栏只读预览；数据本身不动。 */
async function ensureConceptImagesLoaded() {
  if (!api || !api.conceptReadImage || !state.file || !state.doc || PREVIEW) return;
  const fileAtStart = state.file;
  const wanted = new Set();
  for (const n of ((state.doc.bubble && state.doc.bubble.nodes) || [])) {
    const c = conceptOfNode(n);
    if (c.image) wanted.add(c.image);
  }
  let changed = false;
  for (const key of Object.keys(state.conceptImages)) {
    if (!wanted.has(key)) { delete state.conceptImages[key]; changed = true; }
  }
  const todo = [];
  for (const image of wanted) {
    const cur = state.conceptImages[image];
    if (cur && (cur.dataUrl || cur.error)) continue;
    if (state.conceptImageLoading[image]) continue;
    state.conceptImageLoading[image] = true;
    todo.push((async () => {
      let entry = { error: '读不到图片' };
      try {
        const res = await api.conceptReadImage({ levelJson: fileAtStart, image });
        if (res && res.ok && res.dataUrl) {
          const dims = await conceptImageDims(res.dataUrl);
          entry = { dataUrl: res.dataUrl, width: dims.width, height: dims.height };
        } else entry = { error: (res && res.error) || '读不到图片' };
      } catch (error) {
        entry = { error: String((error && error.message) || error) };
      }
      if (state.file !== fileAtStart) return;
      delete state.conceptImageLoading[image];
      state.conceptImages[image] = entry;
      changed = true;
    })());
  }
  if (todo.length) await Promise.all(todo);
  if (state.file !== fileAtStart) return;
  if (!changed) return;
  if (bubbleView) bubbleView.render();
  if (state.model && state.doc) {
    state.model.bubble = state.doc.bubble || state.model.bubble;
    state.model.conceptImages = state.conceptImages;
  }
  if (view2d && state.model) view2d.setModel(state.model, state.selection);
  if (view3d && state.model && typeof view3d.refreshConceptImages === 'function') view3d.refreshConceptImages();
  renderToolRail();
  if (state.selection && state.selection.type === 'marker') renderSide();
}

/**
 * 原型库状态：当前工程副本 + 母版清单；所有写操作完成后重新读取。
 * 读取失败（抛错 / 没有结果 / ok:false）时**不覆盖**上一次成功的 state.protoState：
 * 只记下 state.protoStateError，免得一次读失败就把本工程副本从内存里抹掉、落点时误报「找不到副本」。
 */
let protoRefreshSeq = 0;
/** 应用一次读取结果：成功才覆盖状态并刷新模型 / 视图；失败保留上一次成功状态，只记错误。
 *  返回 { ok, error }（浮层的 onState 也读这个结论，自己同样保留上一次成功的列表）。 */
function applyProtoState(data) {
  const dir = projectDirOf();
  const prev = state.protoState;
  const sameProject = Boolean(prev && prev.projectDir && prev.projectDir === dir);
  const ok = Boolean(data) && data.ok !== false;
  const copies = (data && Array.isArray(data.copies)) ? data.copies : [];
  // 同一个工程里上一次读到过副本、这回一个都没有：按读取异常处理（工程原型.json 被改坏 / 挪走），不拿它覆盖。
  const lost = ok && sameProject && !copies.length && ((prev && prev.copies) || []).length > 0;
  if (!ok || lost) {
    const why = (data && (data.error || data.message))
      || (lost ? '工程原型.json 里读不到任何本工程副本（文件被改坏或挪走？）' : '原型库状态读取失败');
    const changed = state.protoStateError !== why;
    state.protoStateError = why;
    if (changed) toast('原型库状态读取失败：' + why + '（已保留上一次成功状态）', 'bad');
    return { ok: false, error: why };
  }
  state.protoStateError = '';
  state.protoState = data;
  if (state.model) {
    state.model.protoById = Object.fromEntries((copies.filter((c) => c && c.id))
      .map((c) => [c.id, { ...c, glbBase64: c.assetBase64 || '' }]));
  }
  return { ok: true, error: '' };
}

async function refreshProtoState() {
  if (!api || PREVIEW) return false;
  const dir = projectDirOf();
  const seq = ++protoRefreshSeq;
  if (!dir) { state.protoState = null; state.protoStateError = ''; if (currentMode() === 'check') renderDevCheck(); return false; }
  let data = null;
  try { data = await api.prototypesState({ projectDir: dir }); } catch (error) { data = { ok: false, error: String((error && error.message) || error) }; }
  if (seq !== protoRefreshSeq) return false;
  const verdict = applyProtoState(data);
  if (currentMode() === 'check') renderDevCheck();
  if (verdict.ok && view3d && state.model) view3d.refreshPrototypes();
  if (protoUI) protoUI.render();
  return verdict.ok;
}

/** B8：旧机关模型库已删；保留空查找让旧会话里残留的 model: 工具安全失效。 */
function modelEntryById() { return null; }

// ---------- 布局：顶栏页签决定三栏怎么摆 ----------
const SIDE_TAB_LABEL = { props: '属性', legend: '图例', build: '引擎' };

let lastSideShown = null;

function currentTab() {
  const tab = workspaceTabOf(state.stage);
  if (tab && workspaceTabVisible(tab.id, state.doc)) return tab;
  return workspaceTab(DEFAULT_WORKSPACE);
}

function currentMode() {
  const tab = currentTab();
  return tab ? tab.id : DEFAULT_WORKSPACE;
}

/**
 * 只改布局，不动功能：哪块出现、哪块让位，全在这里。
 * 内容设计 = 左目录 + 文档正文；流程图 = 整幅图；概括鸟瞰图 = 左工具占位 + 图占中右；
 * 逐区白盒 = 左工具占位 + 中画布 + 右栏（选中才出现）。
 */
function applyLayout() {
  const mode = currentMode();
  const canvasMode = mode === 'whitebox';
  const checkMode = mode === 'check';
  // 流程图 / 概括鸟瞰图都是「图」页签：左栏放图工具（概念图另有楼层条）。
  const figMode = mode === 'flow' || mode === 'concept';
  const app = $('app');
  if (app) app.dataset.mode = mode;
  // 关卡骨架模式：只影响白盒页签里的显示范围（CSS 用 data-skeleton 藏掉骨架用不着的控件）。
  const skelView = canvasMode && Boolean(state.skeleton);
  if (app) app.dataset.skeleton = skelView ? '1' : '0';
  $('rail').classList.toggle('skeleton', skelView);
  // 左栏：白盒 = 楼层 + 三切页；概括图 / 流程图 = 图工具；内容设计 = 目录；开发项检查独占整幅列表。
  $('rail').classList.toggle('hidden', checkMode);
  $('railTabs').classList.toggle('hidden', !canvasMode);
  $('figRail').classList.toggle('hidden', !figMode);
  $('toolRail').classList.toggle('hidden', !canvasMode);
  $('contentRail').classList.toggle('hidden', !canvasMode);
  $('docTocRail').classList.toggle('hidden', mode !== 'doc');
  $('checkHost').classList.toggle('hidden', !checkMode);
  $('viewbar').classList.toggle('hidden', mode !== 'whitebox');
  const sideShown = mode === 'whitebox' && state.sideOpen;
  $('side').classList.toggle('hidden', !sideShown);
  if (sideShown !== lastSideShown) {
    lastSideShown = sideShown;
    resizeViews();
  }
  $('railSplitter').classList.toggle('hidden', !canvasMode);
  applyRailTopStyle();
  renderFigWarn();
}

function railSplitSpace() {
  const rail = $('rail');
  if (!rail) return 0;
  const foot = $('railFoot');
  const splitter = $('railSplitter');
  const railH = rail.getBoundingClientRect().height;
  const footH = foot ? foot.getBoundingClientRect().height : 0;
  const splitH = splitter ? splitter.getBoundingClientRect().height : 0;
  return Math.max(0, railH - footH - splitH);
}

/** 把 state.railTop 落到样式（只在白盒页签生效）；没拖过 = 不写高度，保持原来的自适应布局。 */
function applyRailTopStyle() {
  const rail = $('rail');
  const tool = $('toolRail');
  const splitter = $('railSplitter');
  if (!rail || !tool || !splitter) return;
  const whitebox = currentMode() === 'whitebox' && !state.skeleton;
  const fixed = whitebox && state.railTop !== null && Number.isFinite(Number(state.railTop)) && Number(state.railTop) > 0;
  rail.classList.toggle('rail-split-fixed', fixed);
  if (!whitebox) {
    rail.style.removeProperty('--rail-top-h');
    return;
  }
  const range = railSplitRange(railSplitSpace());
  const height = fixed ? clampRailTop(state.railTop, range) : Math.round(tool.getBoundingClientRect().height);
  if (fixed) rail.style.setProperty('--rail-top-h', height + 'px');
  else rail.style.removeProperty('--rail-top-h');
  splitter.setAttribute('aria-valuemin', String(range.min));
  splitter.setAttribute('aria-valuemax', String(range.max));
  splitter.setAttribute('aria-valuenow', String(height));
}

let railTopDrag = null;

function startRailTopDrag(event) {
  if (event.button !== 0 || currentMode() !== 'whitebox') return;
  const tool = $('toolRail');
  const splitter = $('railSplitter');
  if (!tool || !splitter || !splitter.getClientRects().length) return;
  event.preventDefault();
  const range = railSplitRange(railSplitSpace());
  const startTop = clampRailTop(tool.getBoundingClientRect().height, range);
  railTopDrag = {
    pointerId: event.pointerId, startY: event.clientY, startTop, range,
    last: startTop, moved: false, prevTop: state.railTop,
  };
  try { splitter.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
  splitter.classList.add('dragging');
  document.body.classList.add('rail-split-dragging');
}

function moveRailTopDrag(event) {
  if (!railTopDrag || event.pointerId !== railTopDrag.pointerId) return;
  const dy = event.clientY - railTopDrag.startY;
  if (!railTopDrag.moved && Math.abs(dy) < 2) return;
  railTopDrag.moved = true;
  event.preventDefault();
  railTopDrag.last = clampRailTop(railTopDrag.startTop + dy, railTopDrag.range);
  state.railTop = railTopDrag.last;
  applyRailTopStyle();
}

function endRailTopDrag(event, cancelled) {
  if (!railTopDrag) return;
  if (event && event.pointerId !== undefined && event.pointerId !== railTopDrag.pointerId) return;
  const drag = railTopDrag;
  railTopDrag = null;
  const splitter = $('railSplitter');
  if (splitter) {
    splitter.classList.remove('dragging');
    try { if (splitter.hasPointerCapture(drag.pointerId)) splitter.releasePointerCapture(drag.pointerId); } catch { /* 忽略 */ }
  }
  document.body.classList.remove('rail-split-dragging');
  if (cancelled || !drag.moved) {
    state.railTop = drag.prevTop;
    applyRailTopStyle();
    return;
  }
  state.railTop = drag.last;
  applyRailTopStyle();
  persistSession();
}

/** 分隔条也支持键盘：↑ / ↓ 每次 16 px（Shift 64 px），与拖动共用同一套范围与保存。 */
function nudgeRailTop(event) {
  const dir = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (!dir || currentMode() !== 'whitebox') return;
  event.preventDefault();
  event.stopPropagation();
  const range = railSplitRange(railSplitSpace());
  const wanted = state.railTop !== null && Number.isFinite(Number(state.railTop))
    ? Number(state.railTop)
    : $('toolRail').getBoundingClientRect().height;
  const step = event.shiftKey ? RAIL_SPLIT_STEP * 4 : RAIL_SPLIT_STEP;
  state.railTop = clampRailTop(clampRailTop(wanted, range) + dir * step, range);
  applyRailTopStyle();
  persistSession();
}

/** 右栏开合会改画布宽度：下一帧把三个视图重新量一遍，别让图停在旧尺寸上。
 *  2D 只在窗口缩放那种「用户主动改尺寸」时重新适配，右栏让出来的宽度不重排画面。
 *  3D 同理：按原像素位置钉住画面，只在选中件被右栏挡住时补一次最小横移。 */
function resizeViews() {
  // 2D 先同步量一次：右栏是这一拍才显示的，随后任何一次 render（默认 'center'）都会读到新宽度；
  // 让它先把这次宽度变化按「右栏」口径吃掉，别让中心锚定抢走。
  if (view2d) view2d.resize('keep');
  // 3D 也同步量一次（不等下一帧）：宽度补偿当场生效，一次绘制都不闪。
  if (view3d) view3d.resize('keep');
  requestAnimationFrame(() => {
    if (view2d) view2d.resize('keep');
    if (view3d) view3d.resize('keep');
    if (figView) figView.resize();
  });
}

// ---------- 目标设计（体验层 · 2026-12-30 用户定稿）----------
// 左上角轻量文字 + 2D / 3D 地图外中期点 + 选中连线；只在「白盒 + 体验页签」显示。
// 画面部分用覆盖在画布上的 DOM 层画，位置每帧按当前 2D 投影 / 3D 相机投影刷新；
// 不切入两块画布的拾取逻辑（拖动 / 放点 / 选引导项都用这一层的命中）。
let goalDrag = null;
let goalSyncSig = '';
const GOAL_STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.6 L14.4 9.6 L22.4 12 L14.4 14.4 L12 22.4 L9.6 14.4 L1.6 12 L9.6 9.6 Z"/></svg>';
const GOAL_PENCIL_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const GOAL_GRIP_SVG = '<svg width="11" height="13" viewBox="0 0 11 13" fill="currentColor" aria-hidden="true"><circle cx="3" cy="2.5" r="1.2"/><circle cx="8" cy="2.5" r="1.2"/><circle cx="3" cy="6.5" r="1.2"/><circle cx="8" cy="6.5" r="1.2"/><circle cx="3" cy="10.5" r="1.2"/><circle cx="8" cy="10.5" r="1.2"/></svg>';

function goalLayerActive() {
  return Boolean(state.doc && state.model && currentMode() === 'whitebox' && state.railTab === 'exp'
    && (state.view === '2d' || state.view === '3d'));
}

function goalSelectedMidId() {
  return state.selection && state.selection.type === 'goal-mid' ? String(state.selection.id || '') : '';
}

/** 3V 镜头高度够不够显示中期点（2D 永远算够）。 */
function goalCameraHeightOk() {
  if (state.view !== '3d') return true;
  if (!view3d || typeof view3d.cameraHeight !== 'function') return false;
  const h = Number(view3d.cameraHeight());
  return Number.isFinite(h) && h >= midHeightOf(state.doc);
}

/** 目标设计坐标（相对画布像素）→ 当前视图的屏幕点；不在画面里 / 相机后方返回 null。 */
function goalProject(pos) {
  if (!pos) return null;
  if (state.view === '2d' && view2d) {
    const p = view2d.project(Number(pos[0]) || 0, Number(pos[1]) || 0);
    if (!p || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) return null;
    return { x: Number(p[0]), y: Number(p[1]) };
  }
  if (state.view === '3d' && view3d && typeof view3d.projectPoint === 'function') {
    const p = view3d.projectPoint([Number(pos[0]) || 0, Number(pos[1]) || 0, pos.length > 2 ? (Number(pos[2]) || 0) : 0]);
    if (!p || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) return null;
    return { x: Number(p[0]), y: Number(p[1]) };
  }
  return null;
}

function goalProjectGuide(guide) {
  const pos = guide && Array.isArray(guide.pos) && guide.pos.length >= 2 ? guide.pos : null;
  if (!pos) return null;
  return goalProject([Number(pos[0]), Number(pos[1]), pos.length > 2 ? Number(pos[2]) : 0]);
}

/** 鼠标 client 坐标 → 设计地面（z = 0）上的点；2D / 3D 共用。 */
function goalWorldFromClient(clientX, clientY) {
  if (state.view === '2d' && view2d && typeof view2d.clientToWorld === 'function') {
    const p = view2d.clientToWorld(clientX, clientY);
    if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) return null;
    return [Number(p.x), Number(p.y), 0];
  }
  if (state.view === '3d' && view3d && typeof view3d.goalGroundPoint === 'function') {
    return view3d.goalGroundPoint(clientX, clientY);
  }
  return null;
}

/** 一次可撤销的目标设计修改：失败 / 没改动就把快照弹掉；成功 commitEdit + renderAll。 */
function commitGoalEdit(run, opts = {}) {
  if (!state.doc) return null;
  const before = JSON.stringify(state.doc);
  snapshot();
  const out = run(state.doc);
  if (!out || !out.ok) {
    const top = state.history[state.history.length - 1];
    if (top && top.doc === before) state.history.pop();
    if (!opts.silent && out && out.reason) toast(out.reason, 'bad');
    return null;
  }
  if (JSON.stringify(state.doc) === before) {
    const top = state.history[state.history.length - 1];
    if (top && top.doc === before) state.history.pop();
    if (!opts.silentRender) renderGoalOverlay();
    return out;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  return out;
}

/** 选中一条中期目标；jump = 把视野移到它的点（2D 居中；3D 居中并保证镜头升到门槛以上）。 */
function selectGoalMid(id, opts = {}) {
  if (!state.doc) return false;
  const mid = findMidGoal(state.doc, id);
  if (!mid) return false;
  const key = String(mid.id || '');
  select({ type: 'goal-mid', id: key });
  if (opts.jump) {
    const pos = midGoalPos(mid);
    if (!pos) {
      flashCenterMessage('这条中期目标还没有位置', 'bad');
      return true;
    }
    if (state.view === '2d' && view2d && typeof view2d.centerOn === 'function') view2d.centerOn(pos[0], pos[1]);
    else if (state.view === '3d' && view3d && typeof view3d.focusGoalMid === 'function') {
      view3d.focusGoalMid(pos, midHeightOf(state.doc));
    }
    syncGoalOverlayPositions(true);
  }
  return true;
}

function clearCanvasModesForGoal() {
  if (state.tool) cancelTool();
  if (state.measure.on) setMeasureMode(false, { silent: true });
  if (state.routeTool.mode) endRouteTool({ silent: true });
  if (state.patrolPicking) endPatrolPick({ silent: true });
  if (state.guideNodePick || state.guideChildPick) endGuidePicks({ silent: true });
  if (state.goalLinkMid) endGoalLink({ silent: true });
}

function startGoalPlace() {
  if (!state.doc || !state.model) return;
  if (!goalLayerActive()) return;
  if (state.goalPlace) { endGoalPlace(); return; }
  clearCanvasModesForGoal();
  state.goalEditing = null;
  state.goalPlace = true;
  renderToolRail();
  renderGoalOverlay();
  toast('放中期目标：在 2D / 3D 的地图外点一下放点；位置不合法不放 · Esc 取消', '');
}

function endGoalPlace(opts = {}) {
  if (!state.goalPlace) return false;
  state.goalPlace = false;
  if (!opts.silent) toast('已取消放中期目标', '');
  renderToolRail();
  renderGoalOverlay();
  return true;
}

function startGoalLink(midId) {
  if (!state.doc || !state.model) return;
  const mid = findMidGoal(state.doc, midId);
  if (!mid) { toast('先选中一条中期目标', 'bad'); return; }
  if (!goalLayerActive()) return;
  clearCanvasModesForGoal();
  if (state.goalPlace) endGoalPlace({ silent: true });
  state.goalEditing = null;
  state.goalLinkMid = String(mid.id || '');
  renderGoalOverlay();
  toast(`选引导项：点一个引导项，就把它挂到${midGoalLabel(state.doc, mid.id) || '这条中期目标'}下 · Esc / 右键 / 点空白退出`, '');
}

function endGoalLink(opts = {}) {
  if (!state.goalLinkMid) return false;
  state.goalLinkMid = '';
  renderGoalOverlay();
  if (!opts.silent) toast('已退出关联', '');
  return true;
}

/** 在画布上点了一下（放点模式）：合法才落点，随后自动选中并进入文字编辑。 */
function createGoalMidAt(clientX, clientY) {
  if (!state.doc) return;
  const pos = goalWorldFromClient(clientX, clientY);
  if (!pos) { flashCenterMessage('这里点不到地面，换个位置再点', 'bad'); return; }
  const check = goalPositionCheck(state.doc, pos);
  if (!check.ok) { flashCenterMessage(check.reason || '这里不能放中期目标', 'bad'); return; }
  const out = commitGoalEdit((doc) => addMidGoal(doc, pos, ''), { silent: true });
  if (!out || !out.ok) return;
  state.goalPlace = false;
  select({ type: 'goal-mid', id: out.id });
  state.goalEditing = { kind: 'mid', id: out.id };
  renderToolRail();
  renderGoalOverlay();
  focusGoalEditInput();
  toast('已放中期目标；写一段玩家在这段游戏过程里经历什么、意识到什么', '');
}

/** 在画布上点了一下（选引导项模式）：最近的一个引导项在 18 px 内就挂上；没点中 = 退出。 */
function pickGoalLinkAt(clientX, clientY) {
  if (!state.doc || !state.goalLinkMid) return;
  const midId = state.goalLinkMid;
  const layer = $('goalLayer');
  const rect = layer ? layer.getBoundingClientRect() : { left: 0, top: 0 };
  const px = Number(clientX) - rect.left;
  const py = Number(clientY) - rect.top;
  let hit = null;
  let best = 18;
  for (const guide of guidesOf(state.doc)) {
    const p = goalProjectGuide(guide);
    if (!p) continue;
    const d = Math.hypot(p.x - px, p.y - py);
    if (d <= best) { best = d; hit = guide; }
  }
  if (!hit) {
    endGoalLink({ silent: true });
    toast('已退出关联：没有点中引导项', '');
    return;
  }
  const guideId = String(hit.id || '');
  const guideName = guideDisplayName(hit);
  const out = commitGoalEdit((doc) => setGuideMidGoal(doc, guideId, midId));
  state.goalLinkMid = '';
  renderGoalOverlay();
  if (!out || !out.ok) return;
  if (out.unchanged) {
    toast(`引导「${guideName}」已经挂在这条中期目标下`, '');
    return;
  }
  const toLabel = midGoalLabel(state.doc, midId) || '这条中期目标';
  const fromLabel = out.moved ? (midGoalLabel(state.doc, out.from) || '另一条中期目标') : '';
  const movedText = out.moved ? `已从${fromLabel}移到${toLabel}` : `已挂为${toLabel}的短期目标`;
  toast(`引导「${guideName}」${movedText}${out.reset ? '（有效性退回待检查）' : ''}`, 'ok');
}

function unlinkGuideFromGoal(guideId) {
  if (!state.doc) return;
  const guide = findGuide(state.doc, guideId);
  if (!guide) { renderAll(); return; }
  const from = guideMidGoalIdOf(guide);
  if (!from) return;
  const fromLabel = midGoalLabel(state.doc, from) || '中期目标';
  const name = guideDisplayName(guide);
  const out = commitGoalEdit((doc) => setGuideMidGoal(doc, guideId, ''));
  if (out && out.ok) toast(`已解除引导「${name}」与${fromLabel}的关联${out.reset ? '（有效性退回待检查）' : ''}`, '');
}

function deleteGoalMid(id) {
  if (!state.doc) return;
  const mid = findMidGoal(state.doc, id);
  if (!mid) return;
  const label = midGoalLabel(state.doc, id) || '这条中期目标';
  if (state.goalEditing && state.goalEditing.kind === 'mid' && String(state.goalEditing.id) === String(id)) state.goalEditing = null;
  if (state.goalLinkMid === String(id)) state.goalLinkMid = '';
  if (goalSelectedMidId() === String(id)) select(null);
  const out = commitGoalEdit((doc) => removeMidGoal(doc, id));
  if (!out || !out.ok) return;
  const n = Array.isArray(out.guides) ? out.guides.length : 0;
  toast(n ? `已删除${label}；名下 ${n} 条引导项保留并解除关联（退回待检查）` : `已删除${label}`, 'ok');
}

function changeGoalHeight(raw) {
  if (!state.doc) return;
  const out = commitGoalEdit((doc) => setMidHeight(doc, raw), { silent: true });
  if (!out || !out.ok) {
    flashCenterMessage((out && out.reason) || '3D 显示高度要写一个不小于 0 的数字（米）', 'bad');
    renderToolRail();
    renderGoalOverlay();
  }
}

function goalOverlayHtml(doc) {
  const editing = state.goalEditing;
  const selId = goalSelectedMidId();
  const long = longTermOf(doc);
  const editingLong = Boolean(editing && editing.kind === 'long');
  const longHtml = editingLong
    ? `<input id="goalLongInput" class="gq-longinput" type="text" data-goal-edit="long" value="${escapeHtml(long)}"
        placeholder="写一句整关的长期目标" autocomplete="off"/>`
    : `<div class="gq-longtext" data-goal-act="edit-long" title="单击文字编辑长期目标">${long
        ? `${escapeHtml(long)}<span class="gq-pencil">${GOAL_PENCIL_SVG}</span>`
        : '<span class="gq-placeholder">点击填写长期目标</span>'}</div>`;
  const rows = midGoalsOf(doc).map((mid) => {
    const id = String(mid.id || '');
    const no = midGoalDisplayNo(doc, id);
    const text = midGoalText(mid);
    const selected = id === selId;
    const editingThis = Boolean(editing && editing.kind === 'mid' && String(editing.id) === id);
    const textHtml = editingThis
      ? `<textarea class="gq-midedit" data-goal-edit="mid" data-id="${escapeHtml(id)}" rows="${Math.max(3, Math.min(8, Math.ceil(text.length / 26) + 1))}"
          placeholder="写一段玩家在这段游戏过程里经历什么、意识到什么…">${escapeHtml(text)}</textarea>`
      : `<div class="gq-text" data-goal-act="select" data-id="${escapeHtml(id)}"
          title="点一下：选中并跳到它的点；双击改字">${text.trim() ? escapeHtml(text) : '<span class="gq-placeholder">（空）双击或点 ✎ 填写</span>'}</div>`;
    return `<div class="gq-row${selected ? ' sel' : ''}${editingThis ? ' editing' : ''}" data-goal-row="${escapeHtml(id)}">
      <span class="gq-idx">${escapeHtml(no)}</span>
      ${textHtml}
      <span class="gq-actions">
        <button type="button" class="gq-iconbtn gq-grip" draggable="true" data-goal-grip="${escapeHtml(id)}" title="拖动调整顺序">${GOAL_GRIP_SVG}</button>
        <button type="button" class="gq-iconbtn gq-pencilbtn" data-goal-act="edit-mid" data-id="${escapeHtml(id)}" title="改文字">${GOAL_PENCIL_SVG}</button>
      </span>
    </div>`;
  }).join('');
  return `<div class="goal-overlay">
    <div class="gq-label">长期目标</div>
    ${longHtml}
    <div class="gq-midlist">${rows || '<div class="gq-empty">还没有中期目标：在左栏「目标设计」点「＋ 中期目标」，再在 2D / 3D 地图外点一下。</div>'}</div>
  </div>`;
}

function renderGoalOverlay() {
  const layer = $('goalLayer');
  if (!layer) return;
  const host = document.querySelector('.stage-host');
  const active = goalLayerActive();
  if (host) host.classList.toggle('goal-layer-on', active);
  if (host) host.classList.toggle('goal-layer-3d', active && state.view === '3d');
  layer.classList.toggle('hidden', !active);
  if (!active) {
    layer.innerHTML = '';
    goalSyncSig = '';
    if (state.goalEditing) state.goalEditing = null;
    if (state.goalHoverMid) state.goalHoverMid = '';
    return;
  }
  layer.classList.toggle('is-3d', state.view === '3d');
  const doc = state.doc;
  const selId = goalSelectedMidId();
  const points = midGoalsOf(doc).map((mid) => {
    const id = String(mid.id || '');
    const pos = midGoalPos(mid);
    if (!pos) return '';
    const no = midGoalDisplayNo(doc, id);
    return `<button type="button" class="goal-point${id === selId ? ' sel' : ''}" data-goal-point="${escapeHtml(id)}"
        style="left:-200px;top:-200px" title="中期目标 ${escapeHtml(no)} · 按住拖动">
        <span class="gp-halo"></span><span class="gp-ring"></span><span class="gp-star">${GOAL_STAR_SVG}</span><span class="gp-num">${escapeHtml(no)}</span>
      </button>`;
  }).join('');
  const capture = state.goalPlace
    ? '<div class="goal-capture" data-goal-capture="place" title="在 2D / 3D 的地图外点一下放中期目标 · Esc 取消"></div>'
    : state.goalLinkMid
      ? '<div class="goal-capture link" data-goal-capture="link" title="点一个引导项挂到选中的中期目标 · Esc / 右键 / 点空白退出"></div>'
      : '';
  layer.innerHTML = `${capture}${goalOverlayHtml(doc)}<svg class="goal-links" aria-hidden="true"></svg><div class="goal-rings" aria-hidden="true"></div>${points}<div class="goal-bubble" hidden></div>`;
  goalSyncSig = '';
  syncGoalOverlayPositions(true);
}

/** 每帧刷新：中期点 / 选中连线 / 引导项外圈 / 悬停文字的位置与门槛显隐（数据不变、DOM 不重建）。 */
function syncGoalOverlayPositions(force = false) {
  const layer = $('goalLayer');
  if (!layer || layer.classList.contains('hidden') || !state.doc || !state.model) return;
  const rect = layer.getBoundingClientRect();
  const showPoints = goalCameraHeightOk();
  const selId = goalSelectedMidId();
  const hoverId = state.goalHoverMid && findMidGoal(state.doc, state.goalHoverMid) ? state.goalHoverMid : '';
  const pts = {};
  const sig = [];
  for (const el of layer.querySelectorAll('.goal-point')) {
    const id = el.dataset.goalPoint || '';
    const mid = findMidGoal(state.doc, id);
    const pos = mid ? midGoalPos(mid) : null;
    const p = pos ? goalProject(pos) : null;
    if (!showPoints || !p) { el.style.display = 'none'; continue; }
    el.style.display = '';
    el.style.left = `${p.x.toFixed(1)}px`;
    el.style.top = `${p.y.toFixed(1)}px`;
    el.classList.toggle('sel', id === selId);
    el.classList.toggle('hover', id === hoverId);
    pts[id] = p;
    sig.push(`p:${id}:${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  const links = layer.querySelector('.goal-links');
  const rings = layer.querySelector('.goal-rings');
  let lineMarkup = '';
  let ringMarkup = '';
  if (showPoints && selId && pts[selId]) {
    const from = pts[selId];
    for (const guide of guidesForMidGoal(state.doc, selId)) {
      const gp = goalProjectGuide(guide);
      if (!gp) continue;
      lineMarkup += `<path d="M ${from.x.toFixed(1)} ${from.y.toFixed(1)} L ${gp.x.toFixed(1)} ${gp.y.toFixed(1)}"/>`;
      ringMarkup += `<span class="goal-guide-ring" style="left:${gp.x.toFixed(1)}px;top:${gp.y.toFixed(1)}px"></span>`;
      sig.push(`l:${guide.id}:${gp.x.toFixed(1)},${gp.y.toFixed(1)}`);
    }
  }
  const nextSig = sig.join('|');
  if (force || nextSig !== goalSyncSig) {
    goalSyncSig = nextSig;
    if (links) links.innerHTML = lineMarkup;
    if (rings) rings.innerHTML = ringMarkup;
  }
  const bubble = layer.querySelector('.goal-bubble');
  if (!bubble) return;
  const bid = state.view === '3d' && showPoints ? (hoverId || selId) : '';
  const bmid = bid ? findMidGoal(state.doc, bid) : null;
  const bpt = bmid ? pts[bid] : null;
  if (!bmid || !bpt) { bubble.hidden = true; return; }
  const bText = midGoalText(bmid).trim() || '（还没写文字，点左上角队列里的 ✎ 填写）';
  const bNo = midGoalDisplayNo(state.doc, bid);
  const bKey = `${bid}|${bText}`;
  if (bubble.dataset.key !== bKey) {
    bubble.dataset.key = bKey;
    bubble.innerHTML = `<div class="gb-label">中期目标 ${escapeHtml(bNo)}</div><div class="gb-text">${escapeHtml(bText)}</div>`;
  }
  bubble.hidden = false;
  const bw = bubble.offsetWidth;
  const bh = bubble.offsetHeight;
  const layerW = rect.width;
  const layerH = rect.height;
  let bx = bpt.x - bw - 16;
  if (bx < 8) bx = bpt.x + 16;
  bx = Math.max(8, Math.min(layerW - bw - 8, bx));
  let by = bpt.y - bh - 16;
  if (by < 8) by = bpt.y + 16;
  by = Math.max(8, Math.min(layerH - bh - 8, by));
  bubble.style.left = `${Math.round(bx)}px`;
  bubble.style.top = `${Math.round(by)}px`;
}

function goalSyncLoop() {
  try {
    if (goalLayerActive()) syncGoalOverlayPositions();
  } catch { /* 画面刷新失败不能拖垮主循环 */ }
  requestAnimationFrame(goalSyncLoop);
}

function focusGoalEditInput() {
  const el = $('goalLongInput') || (document.querySelector('#goalLayer .gq-midedit'));
  if (!el) return;
  try {
    el.focus();
    if (el.tagName === 'INPUT') el.select();
  } catch { /* 忽略 */ }
}

function startGoalEditLong() {
  if (!goalLayerActive()) return;
  state.goalPlace = false;
  state.goalLinkMid = '';
  state.goalEditing = { kind: 'long' };
  renderToolRail();
  renderGoalOverlay();
  focusGoalEditInput();
}

function startGoalEditMid(id) {
  if (!goalLayerActive()) return;
  const mid = findMidGoal(state.doc, id);
  if (!mid) return;
  state.goalPlace = false;
  state.goalLinkMid = '';
  state.goalEditing = { kind: 'mid', id: String(mid.id || '') };
  if (goalSelectedMidId() !== String(mid.id || '')) select({ type: 'goal-mid', id: String(mid.id || '') });
  renderToolRail();
  renderGoalOverlay();
  focusGoalEditInput();
}

function commitGoalEditor(el) {
  if (!state.doc || !el) return;
  const kind = el.id === 'goalLongInput' ? 'long' : 'mid';
  const cur = state.goalEditing;
  if (!cur || cur.kind !== kind || (kind === 'mid' && String(cur.id) !== String(el.dataset.id))) return;
  const value = String(el.value == null ? '' : el.value);
  state.goalEditing = null;
  const out = kind === 'long'
    ? commitGoalEdit((doc) => setLongTerm(doc, value))
    : commitGoalEdit((doc) => setMidGoalText(doc, el.dataset.id, value));
  if (!out || !out.ok) renderGoalOverlay();
}

function onGoalEditKeyDown(event) {
  const t = event.target;
  if (!t || !(t.id === 'goalLongInput' || (t.classList && t.classList.contains('gq-midedit')))) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    state.goalEditing = null;
    renderGoalOverlay();
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    event.stopPropagation();
    commitGoalEditor(t);
    return;
  }
  event.stopPropagation();
}

function onGoalEditBlur(event) {
  const t = event.target;
  if (!t || !(t.id === 'goalLongInput' || (t.classList && t.classList.contains('gq-midedit')))) return;
  commitGoalEditor(t);
}

function onGoalPointerDown(event) {
  if (event.button !== 0) return;
  const target = event.target && event.target.closest ? event.target : null;
  const cap = target ? target.closest('[data-goal-capture]') : null;
  if (cap) {
    event.preventDefault();
    event.stopPropagation();
    if (state.goalPlace) createGoalMidAt(event.clientX, event.clientY);
    else if (state.goalLinkMid) pickGoalLinkAt(event.clientX, event.clientY);
    return;
  }
  const pt = target ? target.closest('[data-goal-point]') : null;
  if (!pt || state.goalPlace || state.goalLinkMid) return;
  event.preventDefault();
  event.stopPropagation();
  const id = pt.dataset.goalPoint || '';
  const mid = findMidGoal(state.doc, id);
  if (!mid) return;
  select({ type: 'goal-mid', id });
  const pos = midGoalPos(mid);
  if (!pos) return;
  snapshot();
  const top = state.history[state.history.length - 1];
  goalDrag = {
    id, startX: event.clientX, startY: event.clientY, active: false,
    before: top ? top.doc : JSON.stringify(state.doc),
  };
}

function onGoalGlobalPointerMove(event) {
  if (!goalDrag) return;
  const dx = event.clientX - goalDrag.startX;
  const dy = event.clientY - goalDrag.startY;
  if (!goalDrag.active) {
    if (Math.hypot(dx, dy) < 4) return;
    goalDrag.active = true;
    state.goalEditing = null;
    state.goalHoverMid = '';
    const layer = $('goalLayer');
    const el = layer ? layer.querySelector(`.goal-point[data-goal-point="${goalDrag.id}"]`) : null;
    if (el) el.classList.add('dragging');
  }
  const pos = goalWorldFromClient(event.clientX, event.clientY);
  if (!pos) return;
  const out = setMidGoalPos(state.doc, goalDrag.id, [pos[0], pos[1], 0]);
  if (!out.ok) return;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  refresh3dAfterRebuild({ keepCamera: true });
}

function finishGoalDrag(cancelled = false) {
  if (!goalDrag) return;
  const drag = goalDrag;
  goalDrag = null;
  const layer = $('goalLayer');
  const el = layer ? layer.querySelector(`.goal-point[data-goal-point="${drag.id}"]`) : null;
  if (el) el.classList.remove('dragging');
  const top = state.history[state.history.length - 1];
  if (!drag.active || cancelled) {
    if (!drag.active) {
      if (top && top.doc === drag.before) state.history.pop();
      return;
    }
    // 取消拖动：回到原位
    state.doc = JSON.parse(drag.before);
    if (top && top.doc === drag.before) state.history.pop();
    rebuild();
    if (view2d) view2d.setModel(state.model, state.selection);
    refresh3dAfterRebuild({ keepCamera: true });
    renderAll();
    return;
  }
  const mid = findMidGoal(state.doc, drag.id);
  const pos = mid ? midGoalPos(mid) : null;
  const check = pos ? goalPositionCheck(state.doc, pos) : { ok: false, reason: '中期目标的位置无效' };
  if (!check.ok) {
    state.doc = JSON.parse(drag.before);
    if (top && top.doc === drag.before) state.history.pop();
    rebuild();
    if (view2d) view2d.setModel(state.model, state.selection);
    refresh3dAfterRebuild({ keepCamera: true });
    renderAll();
    flashCenterMessage(check.reason || '中期目标必须放在整张地图的外面', 'bad');
    return;
  }
  if (JSON.stringify(state.doc) === drag.before) {
    if (top && top.doc === drag.before) state.history.pop();
    renderAll();
    return;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
}

function onGoalDragStart(event) {
  const target = event.target && event.target.closest ? event.target : null;
  const grip = target ? target.closest('[data-goal-grip]') : null;
  if (!grip) return;
  state.goalSortDrag = grip.dataset.goalGrip || '';
  event.stopPropagation();
  if (event.dataTransfer) {
    try {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', state.goalSortDrag);
    } catch { /* 忽略 */ }
  }
}

function onGoalDragOver(event) {
  if (!state.goalSortDrag) return;
  const target = event.target && event.target.closest ? event.target : null;
  const row = target ? target.closest('[data-goal-row]') : null;
  if (!row) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  const layer = $('goalLayer');
  if (layer) for (const el of layer.querySelectorAll('.gq-row.drop')) el.classList.remove('drop');
  row.classList.add('drop');
}

function onGoalDrop(event) {
  if (!state.goalSortDrag) return;
  const target = event.target && event.target.closest ? event.target : null;
  const row = target ? target.closest('[data-goal-row]') : null;
  if (!row) return;
  event.preventDefault();
  const dragId = state.goalSortDrag;
  state.goalSortDrag = '';
  const targetId = row.dataset.goalRow || '';
  if (!dragId || !targetId) return;
  const layer = $('goalLayer');
  if (layer) for (const el of layer.querySelectorAll('.gq-row.drop')) el.classList.remove('drop');
  if (dragId === targetId) { renderGoalOverlay(); return; }
  const out = commitGoalEdit((doc) => moveMidGoalToTarget(doc, dragId, targetId));
  if (out && out.ok && out.changed) toast(`已调整顺序：${midGoalLabel(state.doc, dragId)} 现在是第 ${midGoalDisplayNo(state.doc, dragId)} 条`, '');
}

function onGoalDragEnd() {
  state.goalSortDrag = '';
  const layer = $('goalLayer');
  if (layer) for (const el of layer.querySelectorAll('.gq-row.drop')) el.classList.remove('drop');
}

function initGoalLayer() {
  const host = document.querySelector('.stage-host');
  if (!host || $('goalLayer')) return;
  const layer = document.createElement('div');
  layer.id = 'goalLayer';
  layer.className = 'goal-layer hidden';
  host.appendChild(layer);

  layer.addEventListener('click', (event) => {
    const act = event.target && event.target.closest ? event.target.closest('[data-goal-act]') : null;
    if (!act) return;
    const kind = act.dataset.goalAct || '';
    if (kind === 'edit-long') { event.preventDefault(); startGoalEditLong(); return; }
    if (kind === 'edit-mid') { event.preventDefault(); event.stopPropagation(); startGoalEditMid(act.dataset.id || ''); return; }
    if (kind === 'select') { event.preventDefault(); selectGoalMid(act.dataset.id || '', { jump: true }); return; }
  });
  layer.addEventListener('dblclick', (event) => {
    const t = event.target && event.target.closest ? event.target.closest('.gq-text[data-goal-act="select"]') : null;
    if (!t) return;
    event.preventDefault();
    event.stopPropagation();
    startGoalEditMid(t.dataset.id || '');
  });
  layer.addEventListener('keydown', onGoalEditKeyDown);
  layer.addEventListener('focusout', onGoalEditBlur);
  layer.addEventListener('pointerover', (event) => {
    const pt = event.target && event.target.closest ? event.target.closest('[data-goal-point]') : null;
    if (!pt) return;
    const id = pt.dataset.goalPoint || '';
    if (id && state.goalHoverMid !== id) state.goalHoverMid = id;
  });
  layer.addEventListener('pointerout', (event) => {
    const pt = event.target && event.target.closest ? event.target.closest('[data-goal-point]') : null;
    if (!pt) return;
    const to = event.relatedTarget;
    if (to && pt.contains(to)) return;
    if (state.goalHoverMid === (pt.dataset.goalPoint || '')) state.goalHoverMid = '';
  });
  layer.addEventListener('pointerdown', onGoalPointerDown);
  window.addEventListener('pointermove', onGoalGlobalPointerMove);
  window.addEventListener('pointerup', () => finishGoalDrag(false));
  window.addEventListener('pointercancel', () => finishGoalDrag(true));
  layer.addEventListener('dragstart', onGoalDragStart);
  layer.addEventListener('dragover', onGoalDragOver);
  layer.addEventListener('drop', onGoalDrop);
  layer.addEventListener('dragend', onGoalDragEnd);
  layer.addEventListener('contextmenu', (event) => {
    if (!state.goalPlace && !state.goalLinkMid) return;
    event.preventDefault();
    if (state.goalPlace) endGoalPlace({ silent: true });
    if (state.goalLinkMid) endGoalLink({ silent: true });
  });

  const cr = $('contentRail');
  if (cr) {
    cr.addEventListener('click', (event) => {
      const btn = event.target && event.target.closest ? event.target.closest('[data-goal-rail]') : null;
      if (!btn) return;
      const act = btn.dataset.goalRail || '';
      if (act === 'add') { event.preventDefault(); startGoalPlace(); }
      else if (act === 'select') { event.preventDefault(); selectGoalMid(btn.dataset.id || '', { jump: true }); }
    });
    cr.addEventListener('change', (event) => {
      const inp = event.target && event.target.closest ? event.target.closest('[data-goal-rail="height"]') : null;
      if (!inp) return;
      changeGoalHeight(inp.value);
    });
  }
  requestAnimationFrame(goalSyncLoop);
}

function renderAll() {
  applyLayout();
  syncGuideDisplay();
  // 路线工具的「激活」跟着页签 / 左栏切页走：整体重绘时补推一次，别让视图停在旧状态。
  pushRouteTool();
  renderTopbar();
  renderViewbar();
  renderStageHost();
  renderGoalOverlay();
  renderRail();
  renderSideHead();
  renderSide();
  renderIssues();
  renderWallQuick();
  renderRoomWallsQuick();
  renderSelectionHeight();
  renderNearPanel();
  renderSkeletonWarn();
  renderMountainWarn();
  applyRailTopStyle();
}

function renderTopbar() {
  $('dirtyDot').classList.toggle('hidden', !state.dirty);
  for (const btn of $('axisMode').querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.axis === state.axisMode);
  }
  // 顶部页签：按当前关卡显隐（阶段 5 可关），高亮跟着当前阶段。
  for (const btn of $('modeTabs').querySelectorAll('button')) {
    const tab = workspaceTab(btn.dataset.mode);
    const shown = Boolean(tab) && workspaceTabVisible(tab.id, state.doc);
    btn.classList.toggle('hidden', !shown);
    btn.classList.toggle('active', shown && tab.no === state.stage);
  }
  if (state.model) {
    $('levelLabel').textContent = `${state.model.levelId || '—'} ${state.model.name || ''}`.trim();
    $('levelLabel').classList.remove('muted');
    $('versionLabel').textContent = `v${state.model.version}`;
    $('versionLabel').classList.remove('hidden');
  } else {
    $('levelLabel').textContent = '未打开关卡';
    $('levelLabel').classList.add('muted');
    $('versionLabel').classList.add('hidden');
  }
  syncTopbarFit();
}

/** 顶栏自适应（字号放大后）：量实际的按钮边界；中间页签跟左 / 右控件挤在一起就改两行（页签下一行居中）。 */
function syncTopbarFit() {
  const bar = document.querySelector('.topbar');
  if (!bar) return;
  const was = bar.classList.contains('topbar-wrap');
  bar.classList.remove('topbar-wrap');
  const visible = (el) => el.getBoundingClientRect().width > 0;
  const tabs = [...bar.querySelectorAll('.mode-tabs button')].filter(visible);
  const left = [...bar.querySelectorAll('.top-left > *')].filter(visible);
  const right = [...bar.querySelectorAll('.top-right > *')].filter(visible);
  let wrapped = false;
  if (tabs.length && left.length && right.length) {
    const tabsLeft = Math.min(...tabs.map((el) => el.getBoundingClientRect().left));
    const tabsRight = Math.max(...tabs.map((el) => el.getBoundingClientRect().right));
    const leftRight = Math.max(...left.map((el) => el.getBoundingClientRect().right));
    const rightLeft = Math.min(...right.map((el) => el.getBoundingClientRect().left));
    wrapped = tabsLeft < leftRight || tabsRight > rightLeft;
  }
  if (wrapped) bar.classList.add('topbar-wrap');
  if (wrapped !== was) {
    // 顶栏变高 / 变矮会改画布可用高度：跟着重新量一次（宽度没变，保持当前画面位置）。
    if (view2d) view2d.resize('keep');
    if (view3d) view3d.resize('keep');
    if (figView) figView.resize();
  }
}

/** 视口条（白盒工具条）自适应：字号放大后按钮装不下，才折成多行；100% 时保持原来的单行。 */
function syncViewbarFit() {
  const bar = $('viewbar');
  if (!bar) return;
  const was = bar.classList.contains('viewbar-wrap');
  bar.classList.remove('viewbar-wrap');
  const wrapped = bar.scrollWidth > bar.clientWidth + 1;
  if (wrapped) bar.classList.add('viewbar-wrap');
  if (wrapped !== was) {
    if (view2d) view2d.resize('keep');
    if (view3d) view3d.resize('keep');
    if (figView) figView.resize();
  }
}

// ---------- 左栏：地形工具，或图工具 / 文档目录 ----------
function renderRail() {
  renderFigRail();
  renderDocTocRail();
  renderToolRail();
  renderRailFoot();
}

/** 流程图快捷工具的场景数据在 design/design.md 的 §5.1–§5.3；按文档 mtime 读一次缓存住。 */
function designDocEntry() {
  const docs = state.docs.catalog ? state.docs.catalog.docs : [];
  return docs.find((doc) => doc.name === 'design.md') || docs.find((doc) => doc.title === '设计文档') || null;
}

function applyFlowScenesDoc(raw) {
  const flow = state.flowScenes;
  const text = String(raw == null ? '' : raw);
  const body = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  const parsed = parseScenes(body);
  flow.scenes = parsed;
  flow.loaded = true;
  // 三张表只要缺一张就提示，其余照用（老文档可能还没写 5.3）
  flow.error = SCENE_SECTIONS
    .filter((def) => !parsed.sections[def.id] || !parsed.sections[def.id].table)
    .map((def) => (parsed.sections[def.id] && parsed.sections[def.id].error) || `design.md 里没找到 §${def.num} ${def.label}`)
    .join('；');
  if (!parsed.entries.some((entry) => entry.name === flow.pick.process)) flow.pick.process = '';
}

async function ensureFlowScenes() {
  const flow = state.flowScenes;
  if (PREVIEW || !api) return;
  const doc = designDocEntry();
  const key = doc ? `${doc.file}|${Math.round(doc.mtime || 0)}` : `none|${projectDirOf()}`;
  if (flow.loading || flow.tried === key) return;
  flow.tried = key;
  flow.loading = true;
  if (!doc) {
    flow.loading = false;
    flow.loaded = true;
    flow.scenes = { sections: {}, entries: [] };
    flow.error = '这份工程没有 design/design.md：快捷工具没有场景数据';
    renderFigRail();
    return;
  }
  const res = await api.docsRead(doc.file);
  flow.loading = false;
  if (!res || !res.ok) {
    flow.loaded = true;
    flow.scenes = { sections: {}, entries: [] };
    flow.error = `读 design.md 失败：${(res && res.error) || '未知错误'}`;
  } else {
    flow.file = doc.file;
    flow.mtime = res.mtime || doc.mtime || 0;
    applyFlowScenesDoc(res.text);
  }
  renderFigRail();
}

/** 把新场景名写进 §5.x 表尾：读盘 → 插一行 → 写回（mtime 乐观锁，保留 BOM 与原换行）。 */
async function appendSceneToDoc(name, target) {
  if (PREVIEW || !api) return { ok: false, error: '预览模式不能写文档' };
  const doc = designDocEntry();
  if (!doc) return { ok: false, error: '这份工程没有 design/design.md，没地方写新场景' };
  if (state.docs.editing && state.docs.file === doc.file && docDirty()) {
    return { ok: false, error: '「内容设计」里还有没保存的文档改动，先保存或取消再写' };
  }
  const read = await api.docsRead(doc.file);
  if (!read || !read.ok) return { ok: false, error: `读 design.md 失败：${(read && read.error) || '未知错误'}` };
  const raw = String(read.text || '');
  const bom = raw.charCodeAt(0) === 0xFEFF;
  const body = bom ? raw.slice(1) : raw;
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const appended = appendSceneRow(body.replace(/\r\n/g, '\n'), target.id, name);
  if (!appended.ok) return { ok: false, error: appended.error };
  const out = eol === '\r\n' ? appended.text.replace(/\n/g, '\r\n') : appended.text;
  const written = await api.docsWrite({ file: doc.file, text: (bom ? '\uFEFF' : '') + out, expectMtime: read.mtime || 0 });
  if (!written || !written.ok) {
    return { ok: false, error: `写 design.md 失败：${(written && (written.error || written.reason)) || '未知错误'}` };
  }
  const flow = state.flowScenes;
  flow.file = doc.file;
  flow.mtime = written.mtime || Date.now();
  applyFlowScenesDoc(appended.text);
  if (state.docs.loadedFile === doc.file && !state.docs.editing) loadDoc(doc.file);
  refreshCatalog();
  return { ok: true, entry: appended.entry, replacedEmpty: appended.replacedEmpty };
}

/** 快捷卡片的「确定」：始末节点插圆形；过程节点插矩形，输入框里的新名字先写进选中的模板表。
 *  输入框与下拉是同一个控件：从下拉里选会把值写进输入框，所以这里只看输入框。 */
async function insertQuickFromRail(kind) {
  const flow = state.flowScenes;
  const text = String((flow.draft && flow.draft[kind]) || '').trim();
  if (!text) {
    toast(kind === 'startend'
      ? '先输入节点文字，或点输入框右边的 ▾ 选「关卡开始 / 关卡结束」'
      : '先输入场景名，或点输入框右边的 ▾ 从模板表里选', 'bad');
    return;
  }
  // 高度区间可空：两个都填才写 `高0~8m`，只填一个拦下（区域 Z 兜底时都留空）
  const range = (flow.heights && flow.heights[kind]) || {};
  const minText = String(range.min == null ? '' : range.min).trim();
  const maxText = String(range.max == null ? '' : range.max).trim();
  let height = null;
  if (minText || maxText) {
    if (!minText || !maxText) { toast('高度区间要上下限一起填，或者两个都留空（走区域 Z 范围）', 'bad'); return; }
    const hmin = Number(minText);
    const hmax = Number(maxText);
    if (!Number.isFinite(hmin) || !Number.isFinite(hmax) || hmax < hmin) {
      toast('高度区间要填数字，且下限 ≤ 上限（米；地下层下限填负数）', 'bad');
      return;
    }
    height = { min: hmin, max: hmax };
  }
  const heightLine = nodeMetaLine(null, height);
  const orderFlow = Boolean(state.doc && state.doc.flow && state.doc.flow.layout === 'order');
  if (!drawioView || !drawioView.isReady()) { toast('编辑器还没就绪，等图载入完再点', 'bad'); return; }
  if (!drawioView.isBridgeReady()) { toast('编辑器内部还没接上：重启工作台后再试', 'bad'); return; }
  if (kind === 'startend') {
    if (!drawioView.insertShape('startend', nodeCaptionHtml(text, orderFlow ? '' : heightLine))) { toast('插入失败：编辑器没接上', 'bad'); return; }
    flow.draft.startend = '';
    flow.pick.startend = '';
    renderFigRail();
    toast(`已插入圆形「${text}」${heightLine ? `（${heightLine}）` : ''}`);
    return;
  }
  const known = findScene(flow.scenes, text);
  if (known) {
    drawioView.insertShape('process', nodeCaptionHtml(known.name, orderFlow ? '' : nodeMetaLine(known, height)));
    flow.draft.process = '';
    flow.pick.process = '';
    renderFigRail();
    toast(`已插入矩形「${known.name}」${heightLine ? `（${heightLine}）` : ''}`);
    return;
  }
  // 不在三张模板表里：先按「新名字写到」选中的那张表插一行，写成功了才插图，免得图和文档对不上
  const target = SCENE_SECTIONS.find((def) => def.id === (flow.newType || 'core')) || SCENE_SECTIONS[0];
  const written = await appendSceneToDoc(text, target);
  if (!written.ok) { toast(written.error, 'bad'); return; }
  drawioView.insertShape('process', nodeCaptionHtml(text, orderFlow ? '' : heightLine));
  flow.draft.process = '';
  flow.pick.process = '';
  renderFigRail();
  toast(`已插入矩形「${text}」${heightLine ? `（${heightLine}）` : ''}，并把新行写进 §${target.num} ${target.label}`, 'ok');
}

/** 图页签左栏：文件信息 + 保存 / 重载 / 全图 / 重出初稿（概念图另加楼层条）。 */
function renderFigRail() {
  const stage = stageByNo(state.stage);
  const fig = currentFigure();
  const concept = Boolean(fig && fig.view === 'concept');
  const nodeSet = concept ? flowNodeSet() : null;
  $('figRail').innerHTML = figureToolHtml({
    figView: fig,
    stage,
    flowScenes: state.flowScenes,
    layers: concept ? drawioLayers : null,
    // 用户亲手点过就按点的来；没点过按可见性推（只亮一层 = 那一层，全可见 = 总览）
    layerSel: concept
      ? (figLayerPicked && typeof figLayerSel === 'string' ? figLayerSel : autoLayerSel(drawioLayers))
      : '',
    floors: concept ? floorLayerNames() : [],
    flowNodes: nodeSet ? nodeSet.nodes : [],
    layerBands: nodeSet ? nodeSet.bands : [],
    flowAreaId: concept ? state.flowAreaId : '',
  });
  if (fig && fig.view === 'flow') ensureFlowScenes();
  if (concept) ensureFlowFileNodes();
}

/** 内容设计页签：左栏放当前文档的二三级标题，正文只吃中间。 */
function renderDocTocRail() {
  const host = $('docTocRail');
  const tab = currentTab();
  if (!tab || tab.id !== 'doc') { host.innerHTML = ''; return; }
  if (state.docPage === 'monster') {
    host.innerHTML = '<div class="toc-head">怪物设计</div><div class="toc-monster">'
      + escapeHtml(monsterSummaryText(state.doc || {}))
      + '<div class="toc-empty">表格里直接改；改名连带同步投放点，删除前会确认。</div></div>';
    return;
  }
  const docs = state.docs.catalog ? state.docs.catalog.docs : [];
  const active = docs.find((d) => d.file === state.docs.file) || null;
  const head = `<div class="toc-head">${escapeHtml(active ? active.title : '目录')}</div>`;
  if (!active) {
    host.innerHTML = `${head}<div class="toc-empty">${state.file ? '这份文档还没有' : '还没打开关卡'}</div>`;
    return;
  }
  if (state.docs.loadedFile !== active.file) {
    host.innerHTML = `${head}<div class="toc-empty">读取中…</div>`;
    return;
  }
  host.innerHTML = head + tocHtml(state.docs.headings);
}

function renderRailFoot() {
  const stage = stageByNo(state.stage);
  const tab = currentTab();
  const active = (state.docs.catalog ? state.docs.catalog.docs : []).find((d) => d.file === state.docs.file);
  if (tab && tab.id === 'doc') {
    // 内容设计：左栏说的是当前文档，不再拿 design.md 的产物清单冒充；怪物设计页面单独一句。
    if (state.docPage === 'monster') $('railFoot').textContent = '内容设计 · 怪物设计';
    else $('railFoot').textContent = active ? `${active.name} · ${fmtBytes(active.bytes)}` : '内容设计 · 目录';
  } else {
    $('railFoot').textContent = state.skeleton
      ? '关卡骨架 · 房间 / 平台 / 通道 / 出生点 · 存档点'
      : `${stage.no} ${stage.name} · ${stage.artifacts.join(' / ')}`;
  }
  $('railFoot').title = `准出：${stage.gate}`;
}

// ---------- 中栏：四视图与动作条 ----------
const TRANSFORM_MODE_LABEL = Object.freeze({ move: '移动', rotate: '旋转', scale: '缩放' });

/** 当前选区在三种模式里各能不能做：主控算出能力，3D 视图据此决定画不画手柄。 */
function gizmoCapabilityInfo() {
  const units = axisDragUnits();
  const ids = selectedToolIds();
  const tools = ids.map((id) => findTool(state.doc, id)).filter(Boolean);
  const allTools = units.length > 0 && units.length === state.selected.length
    && ids.length === units.length && tools.length === ids.length;
  const monsterOnly = units.length > 0 && units.length === (state.selected || []).length
    && units.every((unit) => unit.type === 'marker' && isMonsterMarker(rawMarkerById(unit.id)));
  const rotate = allTools && tools.every((tool) => isDecor3dType(tool.type) || isRoomTiltTool(tool));
  // 楼梯按终点 / 步高改、剔除是挖洞片：它们不是普通可缩放的 3D 物件，不画假手柄。
  const scale = allTools && tools.every((tool) => tool.type !== 'cut' && tool.type !== 'stair');
  const canRotate = monsterOnly || rotate;
  const canScale = !monsterOnly && scale;
  let reason = '';
  if (units.length && state.transformMode === 'rotate' && !canRotate) {
    reason = '这批里有不能旋转的对象：3D 旋转只支持圆柱、圆锥、立方体和房间类型（房间 / 自定义房间 / 矩形平台 / 自定义平台）；整组不转';
  } else if (units.length && state.transformMode === 'scale' && !canScale) {
    reason = monsterOnly
      ? '怪物的大小由体型档位决定，不能用坐标轴缩放；需要改大小请改「体型」'
      : '这批里有不能缩放的对象（楼梯、剔除或非构件）：整组不缩放';
  }
  return { move: units.length > 0, rotate: canRotate, scale: canScale, monsterOnly, units, ids, tools, reason };
}

function syncGizmoSnapToView() {
  if (view3d) view3d.setGizmoSnap(state.snap3d);
}

function announceGizmoUnavailable(force = false) {
  if (state.view !== '3d' || currentMode() !== 'whitebox' || !state.model || !state.selected.length) {
    gizmoNoticeKey = '';
    return;
  }
  const info = gizmoCapabilityInfo();
  if (info[state.transformMode]) { gizmoNoticeKey = ''; return; }
  const key = `${state.transformMode}|${state.selected.map((r) => `${r.type}:${r.id}`).join(',')}`;
  if (!force && key === gizmoNoticeKey) return;
  gizmoNoticeKey = key;
  flashCenterMessage(info.reason || '这个对象不能在这个模式下变换');
}

/** 推一次能力和吸附设置；选了东西却做不了当前模式时，在画面正中说明原因。 */
function updateGizmoCapabilities() {
  const info = gizmoCapabilityInfo();
  if (view3d) {
    view3d.setGizmoCapabilities({
      move: info.move, rotate: info.rotate, scale: info.scale, monsterOnly: info.monsterOnly,
    });
  }
  announceGizmoUnavailable(false);
  return info;
}

/** W / E / R 或按钮切换 3D 变换模式；一次只显示当前模式的手柄。 */
function setTransformMode(next) {
  const mode = next === 'rotate' || next === 'scale' ? next : 'move';
  if (view3d && view3d.gizmoDragging && view3d.gizmoDragging()) return;
  if (state.transformMode === mode) {
    if (state.view === '3d') announceGizmoUnavailable(true);
    return;
  }
  state.transformMode = mode;
  try { window.localStorage.setItem('lw.transformMode', mode); } catch { /* 忽略 */ }
  if (view3d) view3d.setTransformMode(mode);
  gizmoNoticeKey = '';
  renderViewbar();
  renderShortcutHints();
  if (state.view === '3d') updateGizmoCapabilities();
}

/** 切换 3D 变换坐标空间（世界坐标 / 自身坐标）；只改怎么看 / 怎么拖，不改任何数据。 */
function setCoordSpace(next) {
  const space = next === 'local' ? 'local' : 'world';
  if (state.coordSpace === space) return;
  state.coordSpace = space;
  try { window.localStorage.setItem('lw.coordSpace', space); } catch { /* 忽略 */ }
  if (view3d) view3d.setCoordSpace(space);
  renderViewbar();
  toast(space === 'local' ? '自身坐标：手柄沿最后选中构件的自身轴' : '世界坐标：手柄沿世界 X / Y / Z', '');
}

function renderViewbar() {
  const view = state.view;
  const hasModel = Boolean(state.model);
  const is2d = view === '2d';
  const is3d = view === '3d';
  // 开发项检查页签沿用上次的 view（2d / 3d），但它不是画布：浮条 / 量尺 / 吸附这些不能跟着出现。
  const isCanvas = (is2d || is3d) && currentMode() === 'whitebox';
  const isFigure = view === 'figure';

  for (const btn of $('viewMode').querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.view === view);
  }
  for (const btn of $('skeletonSwitch').querySelectorAll('button')) {
    btn.classList.toggle('active', (btn.dataset.skeleton === '1') === Boolean(state.skeleton));
  }

  $('style2d').classList.toggle('hidden', !is2d || !hasModel);
  for (const btn of $('style2d').querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.style === state.style);
  }

  const levels = state.model ? state.model.levels : [];
  $('levelFilter').innerHTML = `<button data-level="-1" class="${state.levelFilter < 0 ? 'active' : ''}">全部</button>`
    + levels.map((l) => `<button data-level="${l.index}" class="${state.levelFilter === l.index ? 'active' : ''}">${l.name}</button>`).join('');
  // 楼层条只在 2D 出：3D 里「看哪一层」已经由左栏「图层 / 楼层」表达，两处重复（2026-12-11）。
  $('levelFilter').classList.toggle('hidden', !is2d || levels.length <= 1);

  $('tools3d').classList.toggle('hidden', !is3d || !hasModel);
  for (const btn of $('tools3d').querySelectorAll('button')) {
    if (btn.dataset.transformMode) {
      const active = btn.dataset.transformMode === state.transformMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      continue;
    }
    const kind = btn.dataset['3d'];
    const on = kind === 'height' ? state.heightLabels
      : kind === 'space-world' ? state.coordSpace === 'world'
        : kind === 'space-local' ? state.coordSpace === 'local' : false;
    btn.classList.toggle('active', on);
  }

  const canFit = (isCanvas || isFigure) && hasModel;
  $('btnFit').classList.toggle('hidden', !canFit);
  const measureBtn = $('btnMeasure');
  measureBtn.classList.toggle('hidden', !isCanvas || !hasModel);
  measureBtn.classList.toggle('active', state.measure.on);
  // 引擎构建只在桌面版有（要拉命令行 + 读工程目录）；打开右栏「引擎」页时按钮保持亮。
  const engineBtn = $('btnEngine');
  if (engineBtn) {
    engineBtn.classList.toggle('hidden', !isCanvas || !hasModel || !api);
    engineBtn.classList.toggle('active', Boolean(state.sideOpen && state.sideTab === 'build'));
  }
  $('btnDefaultView').classList.toggle('hidden', !(is3d && hasModel));
  $('zoomLabel').classList.toggle('hidden', !canFit);
  const toolDef = state.tool ? toolById(state.tool) : null;
  const toolHint = isCanvas && state.tool
    ? `正在放：${toolLabel(state.tool)} · ${toolDef && toolDef.id === 'stair' ? '点起点 / 拐点，双击或 Enter 完成（连续多段，转角只支持 90° / 180°，自动生成平台）' : (toolDef && toolDef.path ? '点起点 / 拐点，双击或 Enter 完成' : '拖出范围 / 单击按默认尺寸')} · 建完一件自动退出 · Esc 取消`
    : '';
  $('hintText').textContent = !hasModel
    ? '未打开关卡：点顶栏「打开工程…」或「打开关卡…」'
    : state.measure.on
      ? '量尺：点两点读距离 · Shift 临时关吸附 · Esc 清空 · 读数与复制在左下角卡片'
      : state.guideNodePick
        ? '引导挂节点：在 2D 画布上左键点一个路线节点（点空白处不做任何事）· Enter / Esc 结束选点 · 右键拖动平移'
        : state.guideChildPick
          ? '引导加独立节点：在 2D 画布上左键点一下放一个（吸附到对象点 / 网格，Shift 临时关吸附）· Enter / Esc 结束 · 右键拖动平移'
          : state.routeTool.mode === 'place'
            ? `放${ROUTE_NODE_KIND_LABEL[state.routeTool.kind] || '节点'}：左键点一下放一个（连续放自动连线）· Esc / 右键结束`
            : state.routeTool.mode === 'connect'
              ? '连线：点已有节点连上 / 点空地新建同类型节点并连上 · Esc / 右键结束'
        : state.patrolPicking
          ? '巡逻选点：在 2D 画布上左键逐个追加航点 · Enter / Esc 完成选点 · 右键拖动平移'
        : toolHint || (state.patrolPreview
          ? '巡逻轨迹预览中（只动 2D 图标，不改投放点位置）· 再点左下「查看巡逻轨迹」或开始编辑即关闭'
          : state.skeleton
            ? '关卡骨架：左栏选工具新建 · 拖动手柄 / 右栏填数 · Ctrl+C / X / V 复制 / 剪切 / 粘贴 · Delete 删除 · Ctrl+Z 撤销'
          : is3d
            ? '左键点选 / 拖动改位置 · W/E/R 切 移动/旋转/缩放 · 拖空白平移 · 右键摇动视角（按住时 WASD/QE 移动镜头） · 滚轮缩放 · F 聚焦 · 按住右键滚轮调速'
              + ' · 按住 Shift 左键拖动改高度'
            : is2d
              ? '拖方块移动 · 拖角缩放 · 滚轮缩放 · Shift 平移 · F 聚焦'
              : isFigure
                ? '滚轮缩放 · 拖动平移 · 保存走编辑器「保存」'
                : '点顶部「内容设计」读文档 · 点目录或 §N 跳到章节');
  $('zoomLabel').textContent = isFigure
    ? (figView ? figView.zoomLabel() : '—')
    : isCanvas ? (view2d ? view2d.zoomLabel() : '—') : '—';

  // 编辑操作条：量尺开着时左下角让给读数卡（条本身留原地会叠住）。
  $('floatTools').classList.toggle('hidden', !isCanvas || !state.model || state.measure.on);
  // 「查看巡逻轨迹」：亮 / 灭只跟 state.patrolPreview 走 —— 切换视图 / 选中 / 重画都不清零。
  const patrolBtn = $('btnPatrolPreview');
  if (patrolBtn) {
    patrolBtn.classList.toggle('on', Boolean(state.patrolPreview));
    patrolBtn.setAttribute('aria-pressed', state.patrolPreview ? 'true' : 'false');
    patrolBtn.title = state.patrolPreview
      ? '巡逻轨迹预览中：再点一次关闭（任何编辑也会自动关闭）'
      : '查看巡逻轨迹：所有带有效路径的敌人在 2D 画布上按路径移动（只预览，不改投放点位置）';
  }
  updateRefButton();
  const hiddenWalls = state.doc ? wallHiddenCount(state.doc) : 0;
  const hiddenWallsBtn = $('btnHiddenWalls');
  if (hiddenWallsBtn) {
    hiddenWallsBtn.classList.toggle('hidden', hiddenWalls <= 0);
    hiddenWallsBtn.textContent = `已隐藏 ${hiddenWalls} 面墙`;
    hiddenWallsBtn.title = `显示全部被隐藏的墙（${hiddenWalls} 面）`;
  }
  // 吸附开关搬到了视图条（原来在左下浮动条）。
  const snapBtn = $('btnSnap');
  const snapCm = state.model ? Math.round((state.model.snap || 0.1) * 100) : 10;
  snapBtn.classList.toggle('hidden', !is2d || !hasModel);
  snapBtn.textContent = state.snap ? `吸附 ${snapCm}cm` : '吸附关';
  snapBtn.classList.toggle('on', state.snap);
  snapBtn.setAttribute('aria-pressed', state.snap ? 'true' : 'false');
  snapBtn.title = state.snap
    ? `8 点吸附已开（${snapCm}cm，点一下关掉）；按住 Shift 临时关闭`
    : '8 点吸附已关（点一下打开）；按住 Shift 临时关闭';
  const snap3dBtn = $('btnSnap3d');
  if (snap3dBtn) {
    const s3 = state.snap3d;
    snap3dBtn.classList.toggle('hidden', !is3d || !hasModel);
    snap3dBtn.classList.toggle('on', Boolean(s3.move.on || s3.rotate.on || s3.scale.on));
    snap3dBtn.setAttribute('aria-expanded', $('tfSnapPop') && !$('tfSnapPop').classList.contains('hidden') ? 'true' : 'false');
    snap3dBtn.textContent = `3D 吸附 · ${s3.move.step}m / ${s3.rotate.step}° / ${Math.round(s3.scale.step * 100)}%`;
    snap3dBtn.title = '3D 吸附：位置 / 旋转 / 缩放三类分别开关与调档；按住 X 临时反转';
  }
  if (!is3d && $('tfSnapPop')) $('tfSnapPop').classList.add('hidden');
  // 编辑操作条：复制 / 删除跟「有没有选中」走，镜像 / 阵列只对构件工具有效（与右栏同一口径）。
  const floatTools = $('floatTools');
  const sel = state.selection;
  for (const action of ['duplicate', 'delete']) {
    const btn = floatTools.querySelector(`[data-action="${action}"]`);
    if (btn) btn.disabled = !sel;
  }
  const mirrorable = Boolean(sel) && selectedToolIds().length > 0;
  for (const action of ['mirror-x', 'mirror-y', 'mirror-copy-x', 'array-tools']) {
    const btn = floatTools.querySelector(`[data-action="${action}"]`);
    if (btn) btn.disabled = !mirrorable;
  }
  const cutBtn = floatTools.querySelector('[data-action="cut"]');
  if (cutBtn) {
    const armed = state.tool === 'cut';
    cutBtn.classList.toggle('on', armed);
    cutBtn.setAttribute('aria-pressed', armed ? 'true' : 'false');
  }
  renderCorridorStartHint();
  renderLinkWarn();
  renderShortcutHints();
  syncViewbarFit();
  renderLocalAdjustUi();
}

// ---------- 白盒画布右下角：只读的当前操作 / 选中快捷键说明 ----------

/** 选中快捷键的输入集合：正常是 selected；极少数路径只设了焦点，退回单件。 */
function shortcutSelectionRefs() {
  if (Array.isArray(state.selected) && state.selected.length) return state.selected;
  return state.selection ? [state.selection] : [];
}

/** 与 focusSelection() 同一口径：焦点这一件在当前视图能不能聚焦。 */
function shortcutSelectionCanFocus(view, ref) {
  if (!ref || !ref.type) return false;
  const solid = ref.type === 'shape' || ref.type === 'group' || ref.type === 'marker' || ref.type === 'guide';
  return solid || ref.type === 'route-node' || ref.type === 'route-edge'
    || (ref.type === 'ugroup' && view === '2d');
}

/** 与 duplicateSelection() 同一口径：有一件能复制才提示 Ctrl+D（出生点等不能复制）。 */
function shortcutSelectionCanDuplicate() {
  return shortcutSelectionRefs().some((ref) => {
    const unit = unitOfRef(ref) || ref;
    return unit.type === 'shape' || unit.type === 'group' || unit.type === 'water';
  });
}

/** 与 deleteSelection() 同一口径：区域、原型件不能在画布里按 Delete 删。 */
function shortcutSelectionCanDelete() {
  return shortcutSelectionRefs().some((ref) => {
    const unit = unitOfRef(ref) || ref;
    return unit.type !== 'area' && unit.type !== 'proto';
  });
}

/** 关卡骨架的 Ctrl+C / Ctrl+X 只收骨架工具与出生点 / 存档点。 */
function shortcutSkeletonCanCopy() {
  if (!state.skeleton || !state.doc) return false;
  const markers = ((state.doc.birdseye || {}).markers || []);
  return shortcutSelectionRefs().some((ref) => {
    const unit = unitOfRef(ref) || ref;
    if (unit.type === 'group') {
      const toolId = toolIdFromGroup(unit.id);
      const tool = toolId ? findTool(state.doc, toolId) : null;
      return Boolean(tool && isSkeletonTool(tool));
    }
    if (unit.type === 'marker') {
      const marker = markers.find((item) => item && item.id === unit.id);
      return Boolean(marker && (marker.kind === 'spawn' || marker.kind === 'checkpoint'));
    }
    return false;
  });
}

/** 关卡骨架剪贴板里确实有当前可粘贴的东西（出生点已存在时不再提示粘贴）。 */
function shortcutSkeletonCanPaste() {
  if (!state.skeleton || !state.doc) return false;
  const clip = state.clipboard;
  if (!clip || !Array.isArray(clip.items) || !clip.items.length) return false;
  return clip.items.some((item) => {
    if (!item || !item.data) return false;
    if (item.kind === 'tool') return isSkeletonTool(item.data);
    if (item.kind === 'marker') {
      return item.data.kind === 'checkpoint'
        || (item.data.kind === 'spawn' && canAddSpawn(state.doc));
    }
    return false;
  });
}

/** 当前墙段快捷状态（按数据重新读，避免显示已经失效的 H / G）。 */
function shortcutWallQuick() {
  const q = state.wallQuick;
  if (!q || !state.doc) return null;
  const tool = findTool(state.doc, q.toolId);
  if (!tool) return null;
  const hideable = wallKeysOf(state.doc, tool).includes(q.key);
  const railable = railKeysOf(state.doc, tool).includes(q.key);
  if (!hideable && !railable) return null;
  return {
    hideable,
    railable,
    hidden: hiddenWallsOf(tool).includes(q.key),
    railed: wallRailed(tool, q.key),
  };
}

/** 交给纯文字模型的当前上下文；null = 不在白盒 2D / 3D 画布里，整块隐藏。 */
function shortcutHintInput() {
  const view = state.view;
  if (currentMode() !== 'whitebox' || !state.model || (view !== '2d' && view !== '3d')) return null;
  if (state.summonAssignIds.length) return { view, modeText: '快捷归属：点六芒星触发召唤点；Esc 取消' };
  if (state.goalPlace) return { view, modeText: '放中期目标：在 2D / 3D 的地图外点一下；位置不合法不放 · Esc 取消' };
  if (state.goalLinkMid) return { view, modeText: '选引导项：点一个引导项挂到选中的中期目标；Esc / 右键 / 点空白退出' };
  const modeActive = Boolean(state.measure.on || state.guideNodePick || state.guideChildPick
    || state.routeTool.mode || state.patrolPicking || state.tool || state.patrolPreview);
  if (modeActive) return { view, modeText: $('hintText').textContent || '' };

  const skeleton = Boolean(state.skeleton);
  const selection = state.selection;
  if (!selection) return { view, skeleton, canPaste: shortcutSkeletonCanPaste() };

  const refs = shortcutSelectionRefs();
  const multi = refs.length > 1 && selection.type !== 'ugroup';
  const last = refs.length ? refs[refs.length - 1] : null;
  return {
    view,
    skeleton,
    selectionType: selection.type,
    selectedCount: multi ? refs.length : 1,
    multi,
    canFocus: shortcutSelectionCanFocus(view, selection),
    canDuplicate: shortcutSelectionCanDuplicate(),
    canDelete: shortcutSelectionCanDelete(),
    canCopy: shortcutSkeletonCanCopy(),
    canPaste: shortcutSkeletonCanPaste(),
    canEnterGroup: selection.type === 'ugroup' && Boolean(last && last.type !== 'ugroup'),
    canSummonAssign: selection.type === 'marker' && isMonsterMarker(rawMarkerById(selection.id)),
    wallQuick: shortcutWallQuick(),
    escapeLabel: state.groupEnter ? '回到整组' : undefined,
  };
}

/** 刷右下角说明。内容跟随：当前模式 > 选中对象快捷键 > 当前视图常态操作。 */
function renderShortcutHints() {
  const el = $('shortcutHints');
  if (!el) return;
  // 让说明浮在左下工具条上方，避免窄窗口里两块文字 / 按钮互相压住。
  const tools = $('floatTools');
  const lift = tools && !tools.classList.contains('hidden') ? Math.max(0, tools.offsetHeight) + 8 : 0;
  el.style.setProperty('--hints-lift', `${lift}px`);
  const ctx = shortcutHintInput();
  const model = ctx ? shortcutHintModel(ctx) : null;
  if (!model) {
    el.innerHTML = '';
    el.classList.add('hidden');
    delete el.dataset.kind;
    return;
  }
  el.innerHTML = shortcutHintsHtml(model);
  el.dataset.kind = model.kind;
  el.classList.remove('hidden');
}

/** 视口下方红字：选中的通道 / 桥有哪一端「够不着」或「只跟到 44° 为止」。
 *  只在白盒画布、且选中的是折线构件时出现；不是报错弹窗，跟着选中走。 */
function renderLinkWarn() {
  const el = $('linkWarn');
  if (!el) return;
  const show = currentMode() === 'whitebox' && Boolean(state.model)
    && (state.view === '2d' || state.view === '3d');
  const tool = show ? selectedTool() : null;
  if (!tool || !isSpanTool(tool) || !Array.isArray(tool.path) || tool.path.length < 2) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  const link = spanLinkState(state.doc, tool, endLinkOpts());
  const lines = [];
  for (const [index, item] of link.ends.entries()) {
    const endName = index === 0 ? '起点' : '终点';
    if (item.state === 'atLimit') {
      lines.push(`${toolLabel(tool.type)} ${tool.id} ${endName}：坡已到头，还差 ${Number(item.shortfall).toFixed(2)} 米才够到 ${item.hostId}`);
    } else if (item.state === 'tooSteep') {
      lines.push(`${toolLabel(tool.type)} ${tool.id} ${endName}：够不着 ${item.hostId}（这一段太短，坡会超过 44°）`);
    } else if (item.state === 'hostGone') {
      lines.push(`${toolLabel(tool.type)} ${tool.id} ${endName}：底下的房间 / 平台已经删了，这一端留在原处`);
    }
  }
  el.classList.toggle('hidden', !lines.length);
  el.textContent = '';
  for (const line of lines) {
    const span = document.createElement('span');
    span.textContent = line;
    el.appendChild(span);
  }
}

/** 视口底部一行：通道 / 桥武装时提示「按 TAB 切换（当前：仅以地面 / 以任意组件判断高度）」。
 *  只影响界面提示；切换动作在主控 keydown 里，模式存 state.corridorStartHeight（不落盘、不写关卡）。 */
function renderCorridorStartHint() {
  const el = $('corridorStartHint');
  if (!el) return;
  const armedSpan = state.tool === 'corridor' || state.tool === 'bridge' || state.tool === 'brokenbridge';
  const on = currentMode() === 'whitebox' && Boolean(state.model) && armedSpan
    && (state.view === '2d' || state.view === '3d');
  el.classList.toggle('hidden', !on);
  if (!on) {
    if (el.dataset.mode) { el.textContent = ''; delete el.dataset.mode; }
    return;
  }
  const mode = startHeightMode(state.corridorStartHeight);
  if (el.dataset.mode === mode) return;
  el.dataset.mode = mode;
  el.innerHTML = `按 <kbd>TAB</kbd> 切换（当前：${startHeightModeLabel(mode)}）`;
}

function renderStageHost() {
  const stage = stageByNo(state.stage);
  const view = state.view;
  const hasModel = Boolean(state.model);
  const mode = currentMode();
  const showCheck = mode === 'check';
  $('stageNo').textContent = stage.no;
  $('stageName').textContent = stage.name;
  $('stageGate').textContent = state.file
    ? `准出：${stage.gate} · ${state.file.split(/[\\/]/).pop()}`
    : `准出：${stage.gate}`;
  syncToolViews();

  const showCanvas = mode === 'whitebox' && (view === '2d' || view === '3d') && hasModel;
  const showFigure = (mode === 'flow' || mode === 'concept') && view === 'figure' && hasModel;
  const showDoc = mode === 'doc' && view === 'doc' && hasModel;
  if (showCanvas && currentMode() === 'whitebox') ensureConceptOverlay();

  $('stageHead').classList.toggle('hidden', !showCanvas);
  $('canvas2d').classList.toggle('hidden', !(showCanvas && view === '2d'));
  $('canvas3d').classList.toggle('hidden', !(showCanvas && view === '3d'));
  $('figureHost').classList.toggle('hidden', !showFigure);
  $('docHost').classList.toggle('hidden', !showDoc);
  $('checkHost').classList.toggle('hidden', !showCheck);

  if (showCheck) {
    $('stagePlaceholder').classList.add('hidden');
    renderDevCheck();
    return;
  }

  const placeholder = $('stagePlaceholder');
  placeholder.classList.toggle('hidden', showCanvas || showFigure || showDoc);
  if (!showCanvas && !showFigure && !showDoc) {
    if (!hasModel) {
      placeholder.innerHTML = '<h3>还没有打开关卡</h3><div class="muted">点顶栏「打开工程…」选择 UE / Unity 工程目录，或直接打开一份 *_Level.json。</div>';
    } else {
      placeholder.innerHTML = `<h3>${escapeHtml(stage.no)} ${escapeHtml(stage.name)}</h3>
        <div class="artifacts">${stage.artifacts.join(' · ')}</div>
        <div class="muted">准出：${escapeHtml(stage.gate)}</div>
        <div class="muted">这个阶段还没有接入主视图：产物列在上面；点上方 2D / 3D / 计划图 / 文档 可随时切视图。</div>`;
    }
    return;
  }

  if (showCanvas && view === '2d' && view2d) {
    view2d.setAxisMode(state.axisMode);
    view2d.setStyle(state.style);
    view2d.setLevelFilter(state.levelFilter);
    view2d.setSnapEnabled(state.snap);
    view2d.setModel(state.model, state.selection);
  }
  if (showCanvas && view === '3d' && view3d) {
    view3d.setAxisMode(state.axisMode);
    view3d.setLevelFilter(state.levelFilter);
    view3d.setTransformMode(state.transformMode);
    syncGizmoSnapToView();
    // 切回页签：模型引用没变就只量一次尺寸（相机 / 画面都不动）；引用变了就重建 ——
    // 但这一关的镜头已经定型过（在 3D 里转过、拉近过），重建也只按 keepCamera 来，
    // 不重新适配：在 2D 里改 / 选构件不该把 3D 的视角弹回全景。换关卡才重新适配。
    if (view3dModelRef !== state.model) {
      view3dModelRef = state.model;
      view3d.setModel(state.model, state.selection, view3dLevelFramed ? { keepCamera: true } : undefined);
      view3dLevelFramed = true;
    } else {
      view3d.resize();
    }
    updateGizmoCapabilities();
  }
  if (showCanvas) syncOverlayViews();
  if (showCanvas) applyPendingViewMemory();
  if (showFigure) renderFigure();
  if (showDoc) renderDoc();
}

// ---------- 图 ----------
function areaList() {
  return state.model ? state.model.areas.map((a) => ({ id: a.id, name: a.name || '' })) : [];
}

function figuresOf(view) {
  const cat = state.docs.catalog;
  if (!cat) return [];
  return cat.figures.filter((f) => f.view === view);
}

function currentFigure() {
  const kind = state.figKind || 'flow';
  const list = figuresOf(kind);
  if (!list.length) return null;
  if (kind === 'area') {
    return list.find((f) => f.areaId === state.figArea) || list[0];
  }
  return list[0];
}

function warnNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '?';
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

/** 概念图左上角的红字：组件高度超出所属流程图节点区间（桥扫描全部组件后报上来）。 */
function renderFigWarn() {
  const el = $('figWarn');
  if (!el) return;
  const items = Array.isArray(state.figWarn) ? state.figWarn : [];
  if (currentMode() !== 'concept' || !items.length) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  const first = items[0] || {};
  const range = first.min != null && first.max != null
    ? `${warnNumber(first.min)}~${warnNumber(first.max)}`
    : '?';
  const more = items.length > 1 ? `，另有 ${items.length - 1} 个` : '';
  el.textContent = `⚠ 区域高度超出流程图节点区间：${first.label || first.flowId || '—'} A${first.seq || 1} 高${warnNumber(first.height)}米（区间${range}米）${more}`;
  el.classList.remove('hidden');
}

function ensureFigView() {
  if (!figView) {
    figView = createFigureView($('figureCanvas'), {
      onZoom: () => {
        // 图视图不在前台时不改共用的缩放标签：切回白盒后它的异步回调会盖掉 2D 的读数
        if (state.view === 'figure' && $('zoomLabel')) $('zoomLabel').textContent = figView.zoomLabel();
      },
    });
  }
  return figView;
}

/** 流程图页签里的三个看法（快捷键 1 / 2 / 3）。 */
function flowSubView() {
  return state.flowView === 'bubble' || state.flowView === 'split' ? state.flowView : 'flow';
}

function flowViewSwitchHtml() {
  const cur = flowSubView();
  const item = (id, label, key) => `<button data-action="flow-view" data-flow-view="${id}" class="${cur === id ? 'active' : ''}" title="${label}（快捷键 ${key}）">${label}<span class="ky">（${key}）</span></button>`;
  return `<div class="seg flow-subview-seg" aria-label="流程图看法">${item('flow', '流程图', '1')}${item('bubble', '气泡图', '2')}${item('split', '分屏', '3')}</div>`;
}

function setFlowView(next) {
  const value = next === 'bubble' || next === 'split' ? next : 'flow';
  if (value === flowSubView()) return false;
  state.flowView = value;
  renderFigure();
  return true;
}

/** 气泡图可见时按 ~：在「通道」和「流程」两个看法之间来回切（不改数据，不改气泡位置）。 */
function toggleBubbleMode() {
  if (currentMode() !== 'flow' || flowSubView() === 'flow') return false;
  if (state.modals.length || state.palette.open) return false;
  const view = ensureBubbleView();
  const next = view.getMode() === 'flow' ? 'channel' : 'flow';
  view.setMode(next);
  toast(next === 'flow' ? '气泡图：流程模式 · 再按（~）回到通道' : '气泡图：通道模式 · 再按（~）切到流程', '');
  return true;
}

async function addConceptPlaceholderFor(bubbleId) {
  if (!api || !api.conceptAddPlaceholder || !state.doc || !state.file) return { ok: false, error: '占位图只在桌面版、打开关卡后可用' };
  const fileAtStart = state.file;
  const node = ensureBubbleData(state.doc).nodes.find((n) => n && String(n.id) === String(bubbleId));
  if (!node) return { ok: false, error: '这个气泡已经不在了' };
  let res;
  try { res = await api.conceptAddPlaceholder({ levelJson: fileAtStart, bubbleId: node.id, label: node.label || node.id }); }
  catch (error) { return { ok: false, error: String((error && error.message) || error) }; }
  if (state.file !== fileAtStart) return { ok: false, error: '关卡已经切换' };
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || '占位图没生成' };
  if (!node.concept || typeof node.concept !== 'object' || Array.isArray(node.concept)) node.concept = {};
  node.concept.image = res.image;
  delete node.concept.keywords;
  return { ok: true, image: res.image };
}

async function pickConceptImageFor(bubbleId) {
  if (!api || !api.conceptImportImage || !state.doc || !state.file) return { ok: false, error: '选图片只在桌面版、打开关卡后可用' };
  const fileAtStart = state.file;
  let res;
  try { res = await api.conceptImportImage({ levelJson: fileAtStart, bubbleId, source: '' }); }
  catch (error) { return { ok: false, error: String((error && error.message) || error) }; }
  if (state.file !== fileAtStart) return { ok: false, error: '关卡已经切换' };
  if (res && res.canceled) return { ok: false, canceled: true };
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || '图片没拷进来' };
  const node = ensureBubbleData(state.doc).nodes.find((n) => n && String(n.id) === String(bubbleId));
  if (!node) return { ok: false, error: '这个气泡已经不在了' };
  if (!node.concept || typeof node.concept !== 'object' || Array.isArray(node.concept)) node.concept = {};
  node.concept.image = res.image;
  delete node.concept.keywords;
  return { ok: true, image: res.image };
}

async function fillConceptPlaceholdersFor(ids) {
  const list = Array.isArray(ids) ? ids : [];
  let created = 0;
  let lastError = '';
  for (const id of list) {
    const res = await addConceptPlaceholderFor(id);
    if (res && res.ok) created += 1; else lastError = (res && res.error) || lastError;
  }
  if (created && lastError) toast(`占位图已生成 ${created} 张；有没生成的：${lastError}`, 'bad');
  return created ? { ok: true, created, error: lastError } : { ok: false, error: lastError || '没有生成占位图' };
}

/** 点气泡右下角概念图缩略图：弹大图（只读）。 */
function openConceptPreview(bubbleId) {
  const doc = state.doc;
  if (!doc) return;
  const node = conceptBubbleNode(doc, bubbleId);
  if (!node) return;
  const c = conceptOfNode(node);
  const img = c.image ? state.conceptImages[c.image] : null;
  let media;
  if (img && img.dataUrl) media = `<img class="concept-big" src="${img.dataUrl}" alt="概念图" />`;
  else if (img && img.error) media = `<div class="concept-missing">图片读取失败：${escapeHtml(img.error)}</div>`;
  else media = '<div class="concept-missing">图片读取中…</div>';
  const keywords = c.keywords.length ? c.keywords.join('、') : CONCEPT_PLACEHOLDER_NOTE;
  const req = c.request.trim() ? `<div class="concept-note"><b>自定义出图要求</b><div>${escapeHtml(c.request)}</div></div>` : '';
  const sum = c.summary.trim() ? `<div class="concept-note"><b>设计摘要</b><div>${escapeHtml(c.summary)}</div></div>` : '';
  openModal({
    id: 'concept-preview',
    title: `概念图 · ${escapeHtml(node.label || node.id)}`,
    size: 'wide',
    body: `<div class="concept-preview">${media}
      <dl class="kv"><dt>关键词</dt><dd>${escapeHtml(keywords)}</dd></dl>
      ${req}${sum}</div>`,
    actions: [{ choice: 'close', label: '关闭', kind: 'primary' }],
  });
  if (c.image && !img) void ensureConceptImagesLoaded();
}

/** 气泡图视图：跟流程图共用 state.doc；改一处自动保存并同步另一张图。 */
function ensureBubbleView() {
  if (!bubbleView) {
    bubbleView = createBubbleView($('bubbleHost'), {
      getDoc: () => state.doc,
      onChange: () => {
        // 改之前先把磁盘上的旧流程状态留一份（保存会晚 320ms；备份读的是旧磁盘状态）。
        void backupFlowState('气泡图修改前');
        state.dirty = true;
        renderTopbar();
        scheduleBubbleSave();
        void ensureConceptImagesLoaded();
      },
      onSelectFlow: (flowId) => {
        if (state.flowView !== 'split' && state.flowView !== 'flow') return;
        const view = drawioViews.min;
        if (view && view.selectFlow) view.selectFlow(flowId ? String(flowId) : '');
      },
      onFlowLabel: (flowId, label) => {
        const view = drawioViews.min;
        if (view && view.setFlowLabel) view.setFlowLabel(String(flowId), String(label));
      },
      getConceptImages: () => state.conceptImages,
      onPreviewConcept: (bubbleId) => openConceptPreview(bubbleId),
      addConceptPlaceholder: (bubbleId) => addConceptPlaceholderFor(bubbleId),
      pickConceptImage: (bubbleId) => pickConceptImageFor(bubbleId),
      fillConceptPlaceholders: (ids) => fillConceptPlaceholdersFor(ids),
      toast: (text, tone) => toast(text || '', tone || ''),
    });
  }
  return bubbleView;
}

function scheduleBubbleSave() {
  clearTimeout(bubbleSaveTimer);
  bubbleSaveTimer = setTimeout(() => {
    bubbleSaveTimer = 0;
    if (state.file && state.dirty) void save();
  }, 320);
}

function flowBackupTarget() {
  const fig = figuresOf('flow')[0] || null;
  return { levelJson: state.file || '', drawioPath: fig ? String(fig.drawioPath || '') : '' };
}

async function backupFlowState(reason) {
  if (!api || !api.flowBackupSave || !state.file) return false;
  try {
    const res = await api.flowBackupSave({ ...flowBackupTarget(), reason: reason || '流程图变更' });
    return Boolean(res && res.ok);
  } catch { return false; }
}

function flowBackupTime(at) {
  const ms = Date.parse(String(at || ''));
  return Number.isFinite(ms) ? fmtTime(ms) : (at || '—');
}

async function openFlowBackupList() {
  if (!api || !api.flowBackupList) { toast('流程备份只在桌面版里可用', 'bad'); return; }
  const target = flowBackupTarget();
  if (!target.levelJson) { toast('还没打开关卡', 'bad'); return; }
  const res = await api.flowBackupList(target);
  if (!res || !res.ok) { toast(`读不到流程图备份：${(res && res.error) || '未知错误'}`, 'bad'); return; }
  const rows = Array.isArray(res.backups) ? res.backups : [];
  const body = rows.length
    ? `<div class="flow-backup-list">${rows.map((b) => `<div class="flow-backup-row">
        <span class="fb-time">${escapeHtml(flowBackupTime(b.at))}</span>
        <span class="fb-reason">${escapeHtml(b.reason || '流程状态')} · v${Number(b.version) || '—'}</span>
        <span class="fb-count muted">流程 ${Number(b.flowNodes) || 0} 步 / ${Number(b.flowEdges) || 0} 线 · 气泡 ${Number(b.bubbleNodes) || 0} 个 / 通道 ${Number(b.bubbleEdges) || 0}</span>
        <button class="btn tiny" data-flow-backup-pick="${escapeHtml(b.file)}">预览 / 恢复</button>
      </div>`).join('')}</div>
      <p class="muted">每关只留最近 5 份流程图状态（流程图、气泡图、流程内容一起）。恢复前会先把当前状态也留一份。</p>`
    : '<p>这个关卡还没有流程备份。每次流程重出 / 手改后会先留一份，最多 5 份。</p>';
  openModal({
    id: 'flow-backup-list',
    title: `流程图备份（${Number(res.count) || rows.length}/5）`,
    size: 'wide',
    body,
    actions: [{ choice: 'close', label: '关闭' }],
    onChoice: () => {},
  });
}

async function previewFlowBackup(file) {
  if (!api || !api.flowBackupRead) return;
  const res = await api.flowBackupRead({ levelJson: state.file || '', file });
  if (!res || !res.ok) { toast(`读不到这份备份：${(res && res.error) || '未知错误'}`, 'bad'); return; }
  const labels = (res.labels || []).slice(0, 30);
  const more = (res.labels || []).length > labels.length ? ` 等 ${(res.labels || []).length} 个` : '';
  openModal({
    id: 'flow-backup-preview',
    title: `备份预览 · ${flowBackupTime(res.at)}`,
    size: 'wide',
    body: `<p><b>${escapeHtml(res.reason || '流程状态')}</b> · 数据 v${Number(res.version) || '—'} · 布局 ${escapeHtml(res.flowLayout || '—')}</p>
      <p>流程图：${Number(res.flowNodes) || 0} 步 / ${Number(res.flowEdges) || 0} 条连线；气泡图：${Number(res.bubbleNodes) || 0} 个气泡 / ${Number(res.bubbleEdges) || 0} 条通道。</p>
      <p>流程顺序：${labels.length ? labels.map((x) => escapeHtml(x)).join(' → ') + escapeHtml(more) : '（没有节点）'}</p>
      <p class="muted">恢复会把这一刻的流程图、气泡图（位置 / 大小 / 嵌套 / 箭头）和流程内容一起带回来。</p>`,
    actions: [
      { choice: 'cancel', label: '取消', kind: 'ghost' },
      { choice: 'restore', label: '恢复到这一刻', kind: 'primary' },
    ],
    onChoice: (choice) => { if (choice === 'restore') void restoreFlowBackup(file); },
  });
}

async function restoreFlowBackup(file) {
  if (!api || !api.flowBackupRestore) return false;
  clearTimeout(bubbleSaveTimer); bubbleSaveTimer = 0;
  // 恢复前先让当前未保存的修改落盘（恢复脚本也会再留“恢复前”备份）。
  if (state.dirty && !(await save())) { toast('没有恢复：当前状态没保存成功', 'bad'); return false; }
  const res = await api.flowBackupRestore({ ...flowBackupTarget(), file });
  if (!res || !res.ok) { toast(`恢复失败：${(res && res.error) || '未知错误'}`, 'bad'); return false; }
  // 流程图文件已被恢复脚本换掉：清掉内嵌 drawio 的已载缓存，让它按磁盘重载。
  delete drawioLoaded.min;
  if (drawioUi === 'min') drawioFile = '';
  drawioToken += 1;
  flushViewMemory?.();
  await reloadLevel();
  if (bubbleView) { bubbleView.refit(); }
  toast('已恢复流程图备份：流程图、气泡图、流程内容一起回到那一刻', 'ok');
  return true;
}

function renderFigure() {
  renderFigWarn();
  const stage = stageByNo(state.stage);
  const fig = currentFigure();
  const figBar = $('figureBar');
  figBar.innerHTML = figureBarHtml({
    figure: fig,
    figures: state.docs.catalog ? state.docs.catalog.figures : [],
    areas: areaList(),
    areaId: state.figArea,
    generating: state.figBusy,
    error: state.figErr,
    desktop: Boolean(api),
    stageNo: stage.no,
    stageName: stage.name,
    stageGate: stage.gate,
    // 图由页签固定（流程图 / 概括鸟瞰图）：不再给四张图的种类页签。
    kinds: [],
    activeKind: state.figKind,
  });
  const isFlow = Boolean(fig && fig.view === 'flow');
  if (isFlow) {
    figBar.insertAdjacentHTML('afterbegin', flowViewSwitchHtml());
    figBar.insertAdjacentHTML('afterbegin', '<button class="btn tiny" data-action="flow-backup" title="最近 5 份流程图状态：看时间、预览、恢复">流程图备份</button>');
  }
  const canvas = $('figureCanvas');
  const empty = $('figureEmpty');
  const fv = flowSubView();
  const bubbleShown = isFlow && fv !== 'flow' && Boolean(state.doc);
  // 流程图 / 概括鸟瞰图都直接内嵌 drawio 编辑；其余图仍是 SVG 只读预览。
  const useDrawio = drawioAvailable && Boolean(fig) && (fig.view === 'flow' || fig.view === 'concept') && Boolean(fig.hasDrawio);
  const anyDrawio = useDrawio && (!isFlow || fv !== 'bubble');

  // 先统一收起旧宿主：概括图的 wide 编辑器 / 流程图的 min 编辑器 / 气泡视图。
  for (const id of ['drawioHost', 'drawioHostWide']) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }
  $('flowSplitHandle').classList.add('hidden');
  $('bubbleHost').classList.add('hidden');
  $('flowViews').classList.toggle('hidden', !(anyDrawio || bubbleShown));

  if (bubbleShown) {
    const host = $('bubbleHost');
    host.classList.remove('hidden');
    host.style.flex = fv === 'split' ? `0 0 ${Math.max(24, Math.round((1 - flowSplitRatio) * 100))}%` : '1 1 auto';
    if (anyDrawio) $('flowSplitHandle').classList.remove('hidden');
    ensureBubbleView().render();
  }

  if (anyDrawio) {
    canvas.classList.add('hidden');
    empty.classList.add('hidden');
    const wantUi = drawioUiFor(fig.view);
    const activeHost = drawioHostFor(wantUi);
    activeHost.classList.remove('hidden');
    if (figView) figView.setFigure('');
    renderDrawio(fig, wantUi);
    return;
  }
  if (bubbleShown) {
    canvas.classList.add('hidden');
    empty.classList.add('hidden');
    if (figView) figView.setFigure('');
    return;
  }

  if (!api || !fig || !fig.hasSvg) {
    canvas.classList.add('hidden');
    empty.classList.remove('hidden');
    if (!api) {
      empty.innerHTML = emptyFigureHtml({ figure: fig, desktop: false });
    } else if (!fig) {
      const kindDef = FIGURE_KINDS.find((k) => k.id === state.figKind);
      empty.innerHTML = `<div class="fig-empty"><h3>${escapeHtml(kindDef ? kindDef.label : '这张图')}还没登记</h3>
        <div class="muted">${state.figKind === 'area' ? '区域图按区生成：关卡里要有区域（areas）。' : '图要在打开了带 design/ 的工程后才会登记。'}</div>
        <div class="muted">先打开带 <code>design/</code> 的工程，再看这一页。</div></div>`;
    } else {
      empty.innerHTML = emptyFigureHtml({
        figure: fig,
        desktop: true,
        levelName: state.model ? state.model.name : '',
        levelJson: state.file || '',
        designDir: state.docs.catalog ? state.docs.catalog.designDir : '',
      });
    }
    if (figView) figView.setFigure('');
    return;
  }
  empty.classList.add('hidden');
  const hadSize = canvas.classList.contains('hidden');
  canvas.classList.remove('hidden');
  const viewer = ensureFigView();
  if (hadSize) viewer.resize();
  loadFigureSvg(fig);
}

async function loadFigureSvg(fig) {
  if (!api) return;
  const key = `${fig.svgPath}|${Math.round(fig.svgMtime || 0)}`;
  if (key === figLoadedKey) return;
  figLoadedKey = key;
  const res = await api.docsFigure(fig.svgPath);
  if (!res || !res.ok) {
    state.figErr = (res && res.error) || '图读不出来';
    renderFigure();
    return;
  }
  const blob = new Blob([res.text], { type: 'image/svg+xml' });
  if (figObjectUrl) URL.revokeObjectURL(figObjectUrl);
  figObjectUrl = URL.createObjectURL(blob);
  ensureFigView().setFigure(figObjectUrl, res.box || null);
}

// ---------- 内嵌 drawio ----------
/** 概念图用完整 drawio 界面（有「查看 → 图层」）；流程图保持原来的紧凑界面。 */
function drawioUiFor(view) {
  return view === 'concept' ? 'kennedy' : 'min';
}

/** 只有概括鸟瞰图要图层（楼层）；流程图是纯流程，编辑器里不出现「图层」窗口与快捷键。 */
function figureHasLayers(view) {
  return view === 'concept';
}

function drawioHostFor(ui) {
  if (ui !== 'kennedy') return $('drawioHost');
  let host = document.getElementById('drawioHostWide');
  if (!host) {
    host = document.createElement('div');
    host.id = 'drawioHostWide';
    host.className = 'drawio-host hidden';
    $('drawioHost').after(host);
  }
  return host;
}

/** 楼层条要的层名：按模型里推导出来的楼层 1F / 2F …（跨多层就是多个层）。 */
function floorLayerNames() {
  const levels = (state.model && state.model.levels) || [];
  return levels.map((level, index) => ({
    name: `${index + 1}F`,
    z: level.z,
    label: level.name || '',
  }));
}

/** 还没选过的时候按可见性推选中态：全可见 = 总览，只剩一层可见 = 那一层。 */
function autoLayerSel(data) {
  const list = (data && data.layers) || [];
  if (!list.length) return '';
  if (list.every((layer) => layer.visible)) return '';
  const shown = list.filter((layer) => layer.visible);
  return shown.length === 1 ? shown[0].name : '';
}

/** level.json 里的流程图节点（未合并实时状态）。 */
function levelFlowNodes() {
  const nodes = ((state.doc && state.doc.flow) || {}).nodes || [];
  return nodes
    .filter((node) => node && node.id)
    .map((node) => ({
      id: String(node.id),
      label: node.label || String(node.id),
      role: node.role || '',
      areaId: node.areaId || '',
      heightMin: node.heightMin,
      heightMax: node.heightMax,
      height: node.height,
    }));
}

/** 流程图编辑器实时报上来的节点合并进 level.json 的节点：新加的节点用 `cell:<drawio id>` 临时标识。
 *  已保存节点按 `node-Nx` 对应；实时标签 / 区间优先（编辑器里还没保存的改动也进下拉）。 */
function mergeLiveFlowNodes() {
  const level = levelFlowNodes();
  const live = Array.isArray(state.liveFlowNodes) ? state.liveFlowNodes : null;
  if (!live || !live.length) return applyFlowFileMeta(level);
  const liveId = (item) => {
    if (item.savedId) return String(item.savedId);
    const mapped = state.flowCellRemap[`cell:${item.cellId}`];
    return mapped ? String(mapped) : '';
  };
  const bySaved = new Map();
  for (const node of live) {
    const id = liveId(node);
    if (id) bySaved.set(id, node);
  }
  const known = new Set(level.map((node) => node.id));
  const merged = level.map((node) => {
    const item = bySaved.get(node.id);
    if (!item) return node;
    const hasHeight = item.heightMin != null || item.heightMax != null || item.height != null;
    return {
      ...node,
      label: item.label || node.label,
      areaId: item.areaId || node.areaId,
      ...(hasHeight ? { heightMin: item.heightMin, heightMax: item.heightMax, height: item.height } : {}),
    };
  });
  for (const item of live) {
    if (!item || !item.cellId) continue;
    const id = liveId(item);
    if (id && known.has(id)) continue;
    merged.push({
      id: id || `cell:${item.cellId}`,
      label: item.label || item.cellId,
      role: item.role || '',
      areaId: item.areaId || '',
      heightMin: item.heightMin,
      heightMax: item.heightMax,
      height: item.height,
      live: !id,
    });
  }
  return applyFlowFileMeta(merged);
}

/** 流程图 .drawio 里手填的高度区间，只给「level.json 里还没有区间」的节点补缺。
 *  典型情况：在流程图里双击节点写了 `高40~100m`，还没保存（或保存时没回写），
 *  概念图只认 level.json 时区间就退回区域 Z（0~8），左栏图层标注不全、还会误报超区间。
 *  配节点先按 `node-Nx`，老图那种自动 cell id 再按唯一同名配；已有区间一律不动。 */
function applyFlowFileMeta(nodes) {
  const file = Array.isArray(state.flowFileNodes) ? state.flowFileNodes : [];
  if (!file.length) return nodes;
  const hasNum = (value) => value != null && Number.isFinite(Number(value));
  const hasRange = (node) => hasNum(node && node.heightMin) && hasNum(node && node.heightMax);
  const bySaved = new Map();
  const byLabel = new Map();
  for (const item of file) {
    if (!item) continue;
    if (item.savedId) bySaved.set(String(item.savedId), item);
    const label = String(item.label || '').trim();
    if (!label) continue;
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(item);
  }
  const labelCount = new Map();
  for (const node of nodes) {
    const label = String(node.label || '').trim();
    if (!label) continue;
    labelCount.set(label, (labelCount.get(label) || 0) + 1);
  }
  return nodes.map((node) => {
    if (hasRange(node)) return node;
    if (hasNum(node.height) && Number(node.height) > 0) return node;
    let hit = bySaved.get(String(node.id)) || null;
    if (!hit) {
      const label = String(node.label || '').trim();
      const candidates = label ? byLabel.get(label) || [] : [];
      if (labelCount.get(label) === 1 && candidates.length === 1) hit = candidates[0];
    }
    if (!hit) return node;
    if (hasRange(hit)) return { ...node, heightMin: hit.heightMin, heightMax: hit.heightMax };
    if (hasNum(hit.height) && Number(hit.height) > 0) return { ...node, height: hit.height };
    return node;
  });
}

/** 一个节点的有效高度区间：手填区间 → 旧单值 → 所属区域 z 范围 → 无。
 *  返回 [min,max] 或 null。 */
function resolveNodeInterval(node, areaById) {
  const min = Number(node && node.heightMin);
  const max = Number(node && node.heightMax);
  if (Number.isFinite(min) && Number.isFinite(max) && 0 <= min && min <= max) return [min, max];
  const single = Number(node && node.height);
  if (Number.isFinite(single) && single > 0) return [single, single];
  const area = areaById.get(String((node && node.areaId) || ''));
  if (area && Number.isFinite(area.zmin) && Number.isFinite(area.zmax) && area.zmax >= area.zmin) {
    return [area.zmin, area.zmax];
  }
  return null;
}

/** 给节点算区间与图层。**楼层只由手填高度区间定义**（见 shared/flow-bands.js）：
 *  手填区间去重排序 → 第 k 条 → kF；节点层 = 它的高度下限落在哪条带。
 *  一个手填区间都没有时（老工程 / 还没填），退回「所有区间排名」的老口径（楼层这时仍由区域 z 推）。 */
function decorateFlowNodes(rawNodes) {
  const areas = ((state.doc && state.doc.areas) || []).map((area) => ({
    id: area.id,
    name: area.name || area.id,
    zmin: Array.isArray(area.aabb) ? Number(area.aabb[4]) : NaN,
    zmax: Array.isArray(area.aabb) ? Number(area.aabb[5]) : NaN,
  }));
  const areaById = new Map(areas.map((area) => [String(area.id), area]));
  const nodes = rawNodes.map((node) => {
    node.area = areaById.get(String(node.areaId)) || null;
    node.interval = resolveNodeInterval(node, areaById);
    return node;
  });
  // 手填区间的带：楼层 / 图层 / 左栏标注的正主
  const explicit = bandsFromNodes(nodes);
  // 兜底带：把区域 z 也算进来排名（不定义楼层，只用于老工程给节点一个层名）
  const fallback = bandsFromNodes(nodes
    .filter((node) => Array.isArray(node.interval))
    .map((node) => ({ heightMin: node.interval[0], heightMax: node.interval[1] })));
  const bands = explicit.length ? explicit : fallback;
  for (const node of nodes) {
    node.layer = Array.isArray(node.interval) ? bandLayerForZ(bands, node.interval[0]) : '';
  }
  return { nodes, bands, areas };
}

/** 当前节点集：level.json + 流程图实时节点，带 interval / layer / bands。
 *  老图的 drawio cell id 不是 node-N 时，桥会在加载时把 id 配回 N；这里再做一层保险：
 *  实时节点若和已保存节点同名，优先保留已保存的那条；同标签 + 同区间 + 同层的重复项只留一条。 */
function flowNodeSet() {
  const raw = mergeLiveFlowNodes();
  const savedLabels = new Set(raw.filter((node) => !node.live).map((node) => String(node.label || '').trim()));
  const filtered = raw.filter((node) => !node.live || !savedLabels.has(String(node.label || '').trim()));
  const result = decorateFlowNodes(filtered);
  const seen = new Set();
  result.nodes = result.nodes.filter((node) => {
    const key = [
      String(node.label || '').trim(),
      Array.isArray(node.interval) ? node.interval.join('~') : '',
      node.layer || '',
    ].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return result;
}

/** 流程图节点（带区间 / 图层）：左栏「添加区域」的选项，也是概括图组件名称 / 高度 / 图层的来源。 */
function flowNodesForRail() {
  return flowNodeSet().nodes;
}

/** 能建区域的流程图节点：现在进入 / 离开关卡的始末节点也要能建区域。 */
function flowAreaNodes() {
  return flowNodesForRail();
}

/** 左栏当前选中的流程图节点；没选过就用第一个。 */
/** 建概念图组件前的统一校验（圆形 / 不规则形状用）：编辑器与桥就绪、节点有高度区间、高度合法。
 *  矩形分支保持原样（一字未动），这里只服务本轮新增的两个入口。 */
function areaAddTarget() {
  if (!drawioView || !drawioView.isReady()) { toast('编辑器还没就绪，等图载入完再点', 'bad'); return null; }
  if (!drawioView.isBridgeReady()) { toast('编辑器内部还没接上：重启工作台后再试', 'bad'); return null; }
  const node = selectedFlowAreaNode();
  if (!node) { toast('流程图里还没有可建区域的节点：先去流程图加节点', 'bad'); return null; }
  if (!Array.isArray(node.interval)) { toast('这个节点没有高度区间：先在流程图快捷卡片填下限 / 上限', 'bad'); return null; }
  const input = $('figRail').querySelector('[data-area-height]');
  const height = input ? Number(input.value) : Number(node.interval[0]);
  if (!Number.isFinite(height)) { toast('先填一个高度（米）', 'bad'); return null; }
  if (height < node.interval[0] || height > node.interval[1]) {
    toast(`高度要落在流程图节点区间 ${node.interval[0]}~${node.interval[1]} 米内`, 'bad');
    return null;
  }
  return { node, height };
}

function selectedFlowAreaNode() {
  const nodes = flowAreaNodes();
  return nodes.find((node) => node.id === state.flowAreaId) || nodes[0] || null;
}

/** 推给内嵌 drawio 的同步数据：组件按 flow 节点名 / 高度 / 区间 / 图层同步，选中时按比例尺算米数。 */
function editorSyncData() {
  const set = flowNodeSet();
  const markers = {};
  for (const marker of ((state.doc && state.doc.birdseye && state.doc.birdseye.markers) || [])) {
    if (marker && marker.id) markers[String(marker.id)] = { z: Number((Array.isArray(marker.pos) ? marker.pos[2] : 0)) || 0 };
  }
  const scenes = {};
  const areaZ = new Map((set.areas || []).map((area) => [String(area.id), Number(area.zmin)]));
  for (const scene of ((state.doc && state.doc.scenes) || [])) {
    if (!scene || !scene.id) continue;
    const zs = (Array.isArray(scene.areas) ? scene.areas : [])
      .map((id) => areaZ.get(String(id))).filter((z) => Number.isFinite(z));
    scenes[String(scene.id)] = { z: zs.length ? Math.min(...zs) : 0 };
  }
  return {
    scale: conceptScale || 10,
    nodes: set.nodes.map((node) => ({
      id: node.id,
      label: node.label,
      role: node.role || '',
      areaId: node.areaId || '',
      heightMin: node.heightMin,
      heightMax: node.heightMax,
      height: node.height,
      interval: node.interval || null,
      layer: node.layer || '',
    })),
    bands: set.bands,
    areas: set.areas,
    markers,
    scenes,
    remap: state.flowCellRemap || {},
  };
}

/** 把最新的节点 / 区域 / 比例尺推给两个内嵌编辑器；没就绪的会在 hello 里自己拿到。 */
function syncEditorData() {
  const data = editorSyncData();
  for (const ui of ['min', 'kennedy']) {
    const view = drawioViews[ui];
    if (view && typeof view.refreshSync === 'function') view.refreshSync(data);
  }
}

/** 只推概括鸟瞰图：流程图编辑器里的节点一变（还没保存的区间 / 新节点），
 *  概念图的区间带、组件标签、左上角红字要立刻跟上。只推一边，免得流程图回扫形成来回触发。 */
let conceptSyncSig = '';
function syncConceptEditor() {
  const view = drawioViews.kennedy;
  if (!view || typeof view.refreshSync !== 'function') return false;
  const data = editorSyncData();
  const sig = JSON.stringify([
    data.scale,
    data.remap,
    data.bands,
    data.areas,
    data.markers,
    data.scenes,
    data.nodes.map((node) => [node.id, node.label, node.role, node.areaId,
      node.heightMin, node.heightMax, node.height, node.interval, node.layer]),
  ]);
  if (sig === conceptSyncSig) return false;
  conceptSyncSig = sig;
  view.refreshSync(data);
  return true;
}

/** 读流程图 .drawio 里手填的高度区间（`高40~100m`）：level.json 还没回写时给概念图兜底。
 *  同一份图 / 同一个 mtime 只读一次；换了关卡或图重出过（mtime 变）会再读。 */
let flowFileKey = '';
let flowFileLoading = false;
async function ensureFlowFileNodes() {
  if (!api || !state.file) return false;
  const flowFig = figuresOf('flow')[0] || null;
  const path = flowFig && flowFig.hasDrawio ? String(flowFig.drawioPath || '') : '';
  const key = `${state.file}|${path}|${flowFig ? (flowFig.drawioMtime || 0) : 0}`;
  if (!path) {
    state.flowFileNodes = null;
    flowFileKey = key;
    return false;
  }
  if (flowFileLoading || key === flowFileKey) return false;
  flowFileKey = key;
  flowFileLoading = true;
  try {
    const res = await api.drawioRead(path);
    if (key !== flowFileKey) return false;
    if (!res || !res.ok) {
      state.flowFileNodes = null;
      return false;
    }
    state.flowFileNodes = flowNodesFromDrawio(String(res.text || ''));
    renderFigRail();
    syncEditorData();
    return true;
  } finally {
    flowFileLoading = false;
  }
}

/** 在概念图里双击组件改第一行 = 改流程图节点名：写 level.json，再同步两边所有组件。 */
async function renameFlowNodeFromConcept(info) {
  const data = info || {};
  const flowId = String(data.flowId || '');
  const name = String(data.name == null ? '' : data.name).replace(/\s+/g, ' ').trim();
  if (!flowId || !name) return false;
  // 还没保存到 level.json 的新节点：只改流程图编辑器里的 cell，不进文件
  if (flowId.startsWith('cell:')) {
    const cellId = flowId.slice(5);
    const live = (state.liveFlowNodes || []).find((item) => item && item.cellId === cellId);
    if (live && live.label === name) { syncEditorData(); return true; }
    if (!drawioViews.min || !drawioViews.min.renameFlowCell) {
      toast('这个流程图节点还没保存：先切到流程图页签再改名', 'bad');
      return false;
    }
    if (live) live.label = name;
    drawioViews.min.renameFlowCell(cellId, name);
    syncEditorData();
    toast(`流程图节点改名「${name}」：概括图里同名的组件一起改了（还没保存到 level.json）`, 'ok');
    return true;
  }
  const nodes = ((state.doc && state.doc.flow) || {}).nodes || [];
  const node = nodes.find((item) => item && String(item.id) === flowId);
  if (!node) return false;
  if (name === node.label) {
    // 名字没变（比如只把组件第一行改回节点名、丢了 A2 编号）：不写文件，只把组件标签归一
    syncEditorData();
    return true;
  }
  const before = node.label || '';
  node.label = name;
  state.dirty = true;
  const ok = await save();
  if (!ok) {
    node.label = before;
    state.dirty = true;
    return false;
  }
  syncEditorData();
  toast(`流程图节点「${before}」→「${name}」：概括图里同名的组件一起改了`, 'ok');
  return true;
}

function ensureDrawioView(ui, allowLayers = true) {
  const mode = ui || 'min';
  if (!drawioViews[mode]) {
    drawioViews[mode] = createDrawioView(drawioHostFor(mode), {
      title: mode === 'min' ? '流程图' : '概括鸟瞰图',
      ui: mode,
      layers: allowLayers,
      floors: () => (mode === 'min' ? [] : floorLayerNames()),
      syncData: () => editorSyncData(),
      onSave: (xml) => saveDrawioFile(xml),
      onComponent: (data) => {
        // 概念图左栏建完一块：桥回报实际编号（同节点已有 A1… 就接 A2）
        if (!data || !data.flowId) return;
        const node = flowNodesForRail().find((item) => item.id === String(data.flowId));
        const label = node ? node.label : String(data.flowId);
        const where = data.layer ? `（${data.layer}）` : '';
        toast(`已建「${label} A${Number(data.seq) || 1}」${where}`, 'ok');
        renderFigRail();
      },
      onRename: (data) => { renameFlowNodeFromConcept(data); },
      // 画轮廓少于 3 个点：形状不建，提示一句（画布上不留东西）
      onPolygonCancel: (data) => {
        if (data && data.reason === 'too-few') {
          toast('至少要 3 个点才能围出形状：再点几下，双击 / 回车闭合', 'bad');
        }
      },
      onFlowNodes: (nodes) => {
        // 流程图编辑器实时节点（含未保存的新节点）：概念图下拉立即更新
        state.liveFlowNodes = Array.isArray(nodes) ? nodes : null;
        if (currentMode() === 'concept') renderFigRail();
        // 实时节点带着手填的高度区间：概念图的区间带 / 红字也要立刻跟上（不用等保存）
        syncConceptEditor();
      },
      // 流程图里选中一步：气泡图（或分屏右侧）亮起对应的气泡（默认自己的外泡，也可映射到更深的泡）
      onFlowSelect: (flowId) => {
        if (mode !== 'min' || !flowId) return;
        if (state.flowView === 'bubble' || state.flowView === 'split') {
          ensureBubbleView().setSelectedFlow(flowId);
        }
      },
      onConceptItems: (cells) => {
        // 概念图编辑器实时图元（含未保存的绘制）：参考层实时优先；流程图编辑器没有这个通道
        if (mode !== 'kennedy') return;
        setConceptLive(cells, conceptLiveKey());
        syncOverlayViews();
        updateRefRail();
      },
      onWarn: (items) => {
        state.figWarn = Array.isArray(items) && items.length ? items : null;
        renderFigWarn();
      },
      // 焦点在 drawio 编辑器里按 F1~F4：桥转发过来，跟顶栏页签一样切（流程图 ⇄ 概括图 ⇄ 内容设计 ⇄ 白盒）
      onHostKey: (key) => { switchByFunctionKey(key); },
      // 画布上选中一个组件：左栏图层条同步选中它所在的层（drawio 当前编辑层桥里已经切过）
      // 编辑器报告当前取景（缩放 + 中心）：记成这张画布「上次看到哪里」，重开工作台 / 换回这份关卡时还原。
      onView: (viewState) => {
        const fig = figuresOf(mode === 'min' ? 'flow' : 'concept')[0];
        const loaded = drawioLoaded[mode];
        if (!fig || !loaded || loaded.path !== fig.drawioPath) return;
        rememberView(mode === 'min' ? 'flow' : 'concept', viewState);
      },
      onComponentSelect: (data) => {
        const layer = String((data && data.layer) || '');
        if (!layer) return;
        if (figLayerPicked && figLayerSel === layer) return;
        figLayerSel = layer;
        figLayerPicked = true;
        figLayerLevel = state.file || '';
        // 三处一个选中态：逐区白盒的楼层条 / 参考层也跟着切到这一层
        syncWhiteboxToLayer(layer);
        renderFigRail();
      },
      onLayers: (data) => {
        // 流程图编辑器不带图层（noLayers）：它的桥在 capture / hello 时仍会报一次空图层，
        // 那不是概括图的图层状态，不能拿它去重排 / 清掉楼层条的选中层。
        if (mode !== 'kennedy') return;
        // 图还没灌进编辑器时桥会先报旧图 / 空模型（载入过程中还会报几次当前层变化）：
        // 那不是用户选层，别拿它覆盖楼层条和白盒（等 load 之后的第一次回报再处理）。
        if (!drawioViews.kennedy || !drawioViews.kennedy.isLoaded()) return;
        const layers = (data && data.layers) || [];
        const removed = Array.isArray(data && data.removed) ? data.removed : [];
        const overviewPicked = Boolean(data && data.overview);
        const currentPicked = Boolean(data && data.currentChanged && data.current);
        // 在 drawio 自带「图层」窗口里点「总览」：左栏也点亮「总览」（= 全部层可见）
        if (data && data.overview) { figLayerSel = ''; figLayerPicked = true; }
        // 在图层窗口里点某一层：左栏选中态跟着走，画布也只显示这一层（和左栏点层一致）
        if (data && data.currentChanged && data.current) { figLayerSel = data.current; figLayerPicked = true; }
        if (overviewPicked || currentPicked) figLayerLevel = state.file || '';
        // 在 drawio 的「图层」窗口里删层后：选中的那层没了就默认选中上一层（没有就下一层），
        // 没亲手选过又删到一层都不显示时也一样，免得画布空着。选完只显示它。
        const focus = focusAfterLayerDelete(figLayerSel, figLayerPicked, layers, removed);
        const lost = Boolean(figLayerPicked && typeof figLayerSel === 'string' && figLayerSel
          && removed.some((item) => item && item.name === figLayerSel));
        let focusPicked = false;
        let renamedNow = false;
        if (focus && layers.some((layer) => layer && layer.name === focus)) {
          figLayerSel = focus;
          figLayerPicked = true;
          focusPicked = true;
          drawioView.setLayers([focus], focus);
        } else if (lost) {
          // 选中的层被删了、又没有相邻层可选（整图都没层了）：退回按可见性推
          figLayerPicked = false;
          figLayerSel = null;
        } else if (figLayerPicked && typeof figLayerSel === 'string' && figLayerSel) {
          // 在 drawio 的「图层」窗口里删层 / 拖层级后，桥会按位置把层名重排：选中层跟着换到同一层的新名字
          const next = remapLayerSel(figLayerSel, layers, data && data.renamed);
          if (next == null) { figLayerPicked = false; figLayerSel = null; }
          else if (next !== figLayerSel) { figLayerSel = next; renamedNow = true; }
        }
        drawioLayers = data;
        // 旧版图里那层「总览」被桥并进 1F 了：说一次原因，别让用户以为图丢了。
        if (data && data.note === 'merged-overview' && !layersNoteShown) {
          layersNoteShown = true;
          toast('旧版的「总览」图层已并进 1F：总览只是「所有层同时可见」（保存后落盘）');
        }
        // 白盒先选的层：等编辑器把图层报上来后再应用一次（编辑器没建 / 正在载入时走这里）
        const pendingApplied = applyPendingConceptLayer(layers);
        // 图层窗口里的动作也同步到逐区白盒：点总览 / 点某层 / 删层后默认选上一层 / 层名按位置重排
        if (!pendingApplied && figLayerPicked
          && (overviewPicked || currentPicked || focusPicked || renamedNow)) {
          syncWhiteboxToLayer(overviewPicked ? '' : figLayerSel);
          // 在图层窗口里点某一层 = 左栏点某一层：只显示这一层（总览已经是全部可见，不用再收）
          if (currentPicked && !overviewPicked && typeof figLayerSel === 'string' && figLayerSel) {
            const conceptView = drawioViews.kennedy;
            if (conceptView) conceptView.setLayers([figLayerSel], figLayerSel);
          }
        }
        renderFigRail();
        // 图层变了（加层 / 删层 / 改名 / 换显隐）：参考层立刻按新的层表重算一次，
        // 不用等下一个图元上报 —— 新加一层后马上画进去的东西，白盒这边当场就该有位置。
        if (currentMode() === 'whitebox') {
          syncOverlayViews();
          updateRefRail();
        }
        // 流程图保存时概念图还没建：等它载入完，再补一次「删孤儿组件 / 清空层」
        if (pendingFlowRemoval.length && !flowCleanupBusy) {
          const ids = pendingFlowRemoval.slice();
          const bands = pendingFlowBands.slice();
          pendingFlowRemoval = [];
          pendingFlowBands = [];
          setTimeout(async () => { await cleanupConceptAfterFlow(ids, bands); await pruneOutOfBand(); }, 0);
        } else {
          // 图刚载入：顺手查一次「来源节点已删」的孤儿组件（老数据 / 别的窗口删过节点）
          const loaded = drawioLoaded.kennedy;
          const loadedKey = `${state.file || ''}|${loaded ? loaded.path : ''}|${loaded ? loaded.mtime : ''}`;
          if (loaded && loaded.mtime && conceptCleanupCheckedFor !== loadedKey && !flowCleanupBusy
            && drawioViews.kennedy && drawioViews.kennedy.isBridgeReady()) {
            conceptCleanupCheckedFor = loadedKey;
            setTimeout(async () => { await cleanupConceptAfterFlow([], []); await pruneOutOfBand(); }, 400);
          }
        }
      },
      onError: (data) => {
        if (data && data.event === 'timeout') toast('drawio 编辑器没启动：检查 workbench/vendor/drawio', 'bad');
      },
    });
  }
  drawioView = drawioViews[mode];
  drawioUi = mode;
  return drawioView;
}

/** 切回一个**已经载着这张图**的编辑器：宿主指针与楼层条跟着换，图本身不动。
 *  编辑器把最后一次的楼层状态留在自己身上（drawioview.layers()），所以左栏能立刻画回原来的层与选中态。 */
function activateDrawio(fig, ui, loaded) {
  drawioUi = ui;
  drawioFile = fig.drawioPath;
  drawioMtime = loaded.mtime || 0;
  const view = ensureDrawioView(ui, figureHasLayers(fig.view));
  drawioLayers = view.layers();
  renderFigRail();
}

async function renderDrawio(fig, ui = 'min') {
  const loaded = drawioLoaded[ui];
  if (loaded && loaded.path === fig.drawioPath) {
    // 这个编辑器里还载着同一张图（切页签回来了）：保持原样，不读盘重灌。
    activateDrawio(fig, ui, loaded);
    return;
  }
  if (drawioFile === fig.drawioPath && drawioUi === ui) return;
  const view = ensureDrawioView(ui, figureHasLayers(fig.view));
  const token = ++drawioToken;
  drawioUi = ui;
  drawioFile = fig.drawioPath;
  drawioMtime = 0;
  drawioLayers = { layers: [], current: '', error: '' };
  // 概括图换了一份图：旧的实时图元作废（等桥按新模型再报）
  if (ui === 'kennedy') clearConceptLive();
  layersNoteShown = false;
  // 楼层条的选中态只属于带图层的编辑器：载流程图时别清，切回概括鸟瞰图还要用它画回原来那一层。
  if (figureHasLayers(fig.view)) {
    if (figLayerPicked && figLayerLevel === (state.file || '')) {
      // 同一份关卡里刚在白盒那边选过层（概括图编辑器可能还没建）：保留选中，载入后应用一次
      figLayerPending = { name: String(figLayerSel == null ? '' : figLayerSel), level: figLayerLevel };
    } else {
      figLayerSel = null;
      figLayerPicked = false;
      figLayerLevel = '';
      figLayerPending = null;
    }
  }
  const res = await api.drawioRead(fig.drawioPath);
  if (token !== drawioToken) return;
  if (!res || !res.ok) {
    delete drawioLoaded[ui];
    drawioFile = '';
    figLayerPending = null;
    drawioHostFor(ui).classList.add('hidden');
    const empty = $('figureEmpty');
    empty.classList.remove('hidden');
    empty.innerHTML = `<div class="fig-empty"><h3>${escapeHtml(fig.label)}还没有 drawio</h3>
      <div class="muted">${escapeHtml((res && res.error) || '读不到文件')}</div>
      <div class="muted">先在命令行跑 scripts/gen_flow.py 或 gen_plan.py 出初稿（界面不放出图按钮）。</div></div>`;
    return;
  }
  drawioMtime = res.mtime || 0;
  drawioLoaded[ui] = { path: fig.drawioPath, mtime: drawioMtime };
  // 概括图的比例尺写在 mxfile 头里（1 m = N px），选中组件时长宽换算成米要用它
  const scaleMatch = /<mxfile[^>]*\bdata-lw-scale="([^"]+)"/.exec(String(res.text || ''));
  if (ui === 'kennedy' && scaleMatch) conceptScale = Number(scaleMatch[1]) || 10;
  // 编辑器换了一份图：下一次推送不要被签名挡住（新编辑器要从头拿一遍区间 / 图层）
  if (ui === 'kennedy') conceptSyncSig = '';
  // 换到这份关卡后第一次载图：把上次记下的取景交给编辑器（载入完再还）；没有就照旧全图适配。
  const viewKey = fig.view === 'concept' ? 'concept' : 'flow';
  const savedView = pendingViewMemory[viewKey] || null;
  if (savedView) delete pendingViewMemory[viewKey];
  view.load(res.text, `${(state.model && state.model.levelId) || ''} ${fig.label}`.trim(), savedView);
}

/** 存 drawio 前把头里的 data-lw-version 标成当前数据版本。
 *  import_plan 用这个判断「图是不是旧版数据画的」；自动回写会把 level.json 版本 +1，
 *  不标的话第二次保存必然被拒（图是 v4、数据是 v5）。 */
function stampDrawioVersion(xml, version) {
  const v = Number(version) || 0;
  const text = String(xml || '');
  if (!v) return text;
  if (/data-lw-version="/.test(text)) return text.replace(/data-lw-version="[^"]*"/, `data-lw-version="${v}"`);
  return text.replace('<mxfile', `<mxfile data-lw-version="${v}"`);
}

async function saveDrawioFile(xml) {
  if (!api || !drawioFile) return false;
  const figNow = currentFigure();
  const isConcept = Boolean(figNow && figNow.view === 'concept');
  const beforeLayers = isConcept
    ? (state.concept.layers || []).map((layer) => ({ id: layer.id, name: layer.name }))
    : null;
  const text = stampDrawioVersion(xml, state.model ? state.model.version : 0);
  const res = await api.drawioSave({ file: drawioFile, text, expectMtime: drawioMtime });
  if (!res || !res.ok) {
    toast(`drawio 保存失败：${(res && res.error) || '未知错误'}`, 'bad');
    return false;
  }
  drawioMtime = res.mtime || 0;
  // 切页签回来时 activateDrawio 用的是 drawioLoaded 里记的 mtime：保存后要一起更新，
  // 否则再保存会被当成「drawio 已被外部修改」。
  if (drawioLoaded[drawioUi] && drawioLoaded[drawioUi].path === drawioFile) {
    drawioLoaded[drawioUi].mtime = drawioMtime;
  }
  await importFlowFromDrawio();
  // 回写后宿主可能又推了一次同步（标签 / 颜色），这里最后清一次 drawio 的 modified，
  // 否则关窗时 drawio 的 beforeunload 仍会弹「有没保存的改动」。
  if (drawioView && drawioView.markSaved) drawioView.markSaved();
  await refreshCatalog();
  renderFigure();
  renderRail();
  if (isConcept) {
    // 保存后重新解析这份图，拿新的图层 id 列表；旧图里有、新图里没有的层 = 用户删掉的层
    await ensureConceptOverlay(true);
    await cascadeConceptLayerDeletes(beforeLayers);
  }
  return true;
}

// ---------------------------------------------------------------------------
// 图层级联删除：概括图删层（或流程图删节点导致层消失）→ 白盒同层数据一起删。
// 只在这里改 level.json 的 areas / shapes / markers 之外的东西（引用清理），写前先整份备份。
// ---------------------------------------------------------------------------

let flowCleanupBusy = false;
/** 「保存后关闭」正在跑：别在这时候弹「要不要一起删白盒数据」这类确认框（窗口马上就没）。
 *  需要清的东西先记账，下次打开这份关卡再问。 */
let closeSaveMode = false;
/** 流程图保存时概念图编辑器还没建：把删掉的节点 id 留着，等概念图打开后再清。 */
let pendingFlowRemoval = [];
/** 和 pendingFlowRemoval 一起留着的旧区间带：清层时按它找白盒楼层。 */
let pendingFlowBands = [];
/** 概括图载入后只自动查一次孤儿组件（换图 / 保存后 mtime 变了再查一次）。 */
let conceptCleanupCheckedFor = '';

/** 概括图编辑器现在载着当前关卡的图、且已经灌进去了。 */
function conceptEditorReady() {
  const fig = conceptFigure();
  const view = drawioViews.kennedy;
  return Boolean(fig && fig.hasDrawio && view && view.isReady() && view.isLoaded());
}

/** 当前流程节点集推出来的图层名（1F / 2F…）：没有高度区间的层都要清掉。 */
function desiredConceptLayers() {
  try {
    return new Set((flowNodeSet().bands || []).map((band) => band && band.layer).filter(Boolean));
  } catch {
    return new Set();
  }
}

/** 把概念图编辑器里的改动直接写回 `.drawio`（组件 / 空层清理用），不回写 level.json 几何。 */
async function saveConceptEditorXml(reason = '清理') {
  if (!api) return false;
  const fig = conceptFigure();
  const view = drawioViews.kennedy;
  if (!fig || !fig.hasDrawio || !view || !view.isReady()) {
    toast(`${reason}没保存：概括图编辑器还没就绪`, 'bad');
    return false;
  }
  const xml = await view.requestXml();
  if (!xml) {
    toast(`${reason}没保存：没能从编辑器导出 XML`, 'bad');
    return false;
  }
  const expectMtime = fig.drawioMtime || state.concept.mtime || 0;
  const res = await api.drawioSave({
    file: fig.drawioPath,
    text: stampDrawioVersion(xml, state.model ? state.model.version : 0),
    expectMtime,
  });
  if (!res || !res.ok) {
    toast(`概括图保存失败：${(res && res.error) || '未知错误'}`, 'bad');
    return false;
  }
  view.markSaved();
  if (drawioLoaded.kennedy && drawioLoaded.kennedy.path === fig.drawioPath) {
    drawioLoaded.kennedy.mtime = res.mtime || 0;
  }
  await refreshCatalog();
  await ensureConceptOverlay(true);
  renderFigRail();
  return true;
}

const DRAWIO_UI_LABEL = { min: '流程图', kennedy: '概括鸟瞰图' };

/** 等换外观后的 drawio 编辑器重新载入（只等一下，不无限卡住关窗）。 */
async function waitDrawioReloaded(view, timeoutMs = 9000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (view.isReady() && view.isLoaded()) return true;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return view.isReady() && view.isLoaded();
}

/** 存**某一个** drawio 编辑器里还没落盘的改动（关窗「保存后关闭」用）。
 *  不看当前页签是谁：流程图 / 概括图两个编辑器可能都脏着，各自按自己的文件存。
 *  返回 { ok, saved }：ok=false 表示这张图没存好，窗口不能关。 */
async function saveDrawioEditor(ui) {
  const label = DRAWIO_UI_LABEL[ui] || '图';
  const view = drawioViews[ui];
  const loaded = drawioLoaded[ui];
  if (!api || !view || !loaded || !loaded.path) return { ok: true, saved: false };
  // 刚切完深浅外观：drawio 正在重载、桥还没接上的那几秒。先把载入等完再继续——
  // 以前这里直接判失败弹「流程图编辑器还没接上」，会把人卡在关不掉的弹窗里。
  const wasPending = typeof view.hasPendingChanges === 'function' && view.hasPendingChanges();
  if (!view.isReady() || !view.isLoaded()) {
    const ok = await waitDrawioReloaded(view, wasPending ? 9000 : 1500);
    if (!ok) {
      if (wasPending) return { ok: false, error: `${label}正在换外观重载，稍等一秒再点关闭` };
      return { ok: true, saved: false };
    }
  }
  if (!view.isReady() || !view.isLoaded()) return { ok: true, saved: false };
  // 导出走的是 drawio 自带的 export 协议，不依赖我们注入的桥。桥还没报 ready 时
  // 不能当成没改动；保守地按「可能有改动」去 export 一次（多存一次不会丢东西）。
  let modified = true;
  if (view.isBridgeReady()) modified = typeof view.isModified === 'function' ? await view.isModified() : false;
  if (!modified) return { ok: true, saved: false };
  const xml = await view.requestXml();
  if (!xml) return { ok: false, error: `${label}没能导出内容` };
  const res = await api.drawioSave({
    file: loaded.path,
    text: stampDrawioVersion(xml, state.model ? state.model.version : 0),
    expectMtime: loaded.mtime,
  });
  if (!res || !res.ok) {
    return { ok: false, error: `${label}保存失败：${(res && res.error) || '未知错误'}` };
  }
  loaded.mtime = res.mtime || 0;
  if (drawioLoaded[drawioUi] && drawioLoaded[drawioUi].path === loaded.path) drawioMtime = loaded.mtime;
  // 和页签里点「保存」走同一条回写：流程图 → import_flow，概括图 → import_plan
  const fig = figuresOf(ui === 'min' ? 'flow' : 'concept')[0];
  const written = fig ? await importFlowFromDrawio(loaded.path, fig.view) : true;
  view.markSaved();
  if (!written) return { ok: false, error: `${label}已写盘，但没能回写 level.json` };
  return { ok: true, saved: true };
}

let closeSaveBusy = false;
/** 关窗前先查一遍：白盒几何 / 文档编辑 / 两张 drawio 图，哪些还没落盘。
 *  返回 { unsaved, summary }：summary 直接进主进程的提示文案（如「白盒、文档」）。 */
async function unsavedSummary() {
  const parts = [];
  if (api && docDirty()) parts.push('文档');
  if (!PREVIEW && state.file && state.dirty) parts.push('白盒');
  for (const ui of ['min', 'kennedy']) {
    const view = drawioViews[ui];
    const loaded = drawioLoaded[ui];
    if (!api || !view || !loaded || !loaded.path) continue;
    // 换外观重载期间的未保存状态：drawio 还没 ready 也不能当没改。
    if (typeof view.hasPendingChanges === 'function' && view.hasPendingChanges()) {
      parts.push(DRAWIO_UI_LABEL[ui] || '图');
      continue;
    }
    // 编辑器还没接好时不冒充「没改动」：图上可能有东西，按有改动算
    if (!view.isReady() || !view.isLoaded()) continue;
    if (!view.isBridgeReady()) { parts.push(`${DRAWIO_UI_LABEL[ui] || '图'}（编辑器还没接好）`); continue; }
    if (await view.isModified()) parts.push(DRAWIO_UI_LABEL[ui] || '图');
  }
  return { unsaved: parts.length > 0, summary: parts.join('、') };
}

/** 关窗「保存后关闭」：把还没落盘的改动全存好，再让主进程销毁窗口。
 *  顺序是 文档 → 白盒数据 → 流程图 → 概括图：流程图会回写节点 / 高度区间，
 *  概括图里的组件跟着换名，所以概括图最后存。返回 { ok, error }。 */
async function saveAllBeforeClose() {
  if (closeSaveBusy) return { ok: false, error: '上一次保存还没走完' };
  closeSaveBusy = true;
  closeSaveMode = true;
  toast('正在保存并关闭…', '');
  try {
    if (api && docDirty()) {
      const ok = await saveDoc();
      if (!ok) return { ok: false, error: '文档没保存成功' };
    }
    if (!PREVIEW && state.dirty && state.file) {
      const ok = await save();
      if (!ok) return { ok: false, error: '白盒数据没保存成功（文件可能已被外部改过）' };
    }
    for (const ui of ['min', 'kennedy']) {
      const r = await saveDrawioEditor(ui);
      if (!r.ok) return { ok: false, error: r.error || `${DRAWIO_UI_LABEL[ui] || '图'}没保存成功` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  } finally {
    closeSaveBusy = false;
    closeSaveMode = false;
  }
}

/** 删这些概念图层对应的白盒楼层。
 *  楼层就是流程图区间带：层名 → 同号的白盒层（`1F` = 第 1 条带）。
 *  弯子路：区间带刚没了的层（cleanup 传进来的旧带），退回按旧区间盖住的白盒 z 找。 */
function floorsForLayers(layerNames, bandsOverride) {
  const levels = (state.model && state.model.levels) || [];
  const bands = Array.isArray(bandsOverride)
    ? bandsOverride
    : (() => { try { return flowNodeSet().bands || []; } catch { return []; } })();
  const sameNames = !Array.isArray(bandsOverride);
  const floors = [];
  const labels = {};
  for (const name of Array.isArray(layerNames) ? layerNames : []) {
    const no = floorOfLayerName(name);
    const band = bands.find((item) => item && item.layer === name);
    let hits = [];
    if (sameNames) {
      // 层名就是带名：同号对应，不用再拿 z 猜
      const at = bands.findIndex((item) => item && item.layer === name);
      if (at >= 0 && at < levels.length) hits = [at];
    }
    if (!hits.length && band) {
      hits = levels
        .map((level, index) => ({ index, z: Number(level && level.z) }))
        .filter((item) => Number.isFinite(item.z)
          && item.z >= Number(band.min) - 0.01 && item.z <= Number(band.max) + 0.01)
        .map((item) => item.index);
    }
    if (!hits.length && Number.isInteger(no) && no >= 1) hits = [no - 1];
    for (const index of hits) {
      if (index < 0 || index >= levels.length) continue;
      floors.push(index);
      if (!(index in labels)) labels[index] = name;
    }
  }
  return { floors: [...new Set(floors)], labels };
}

/** 白盒删除计划的人话摘要（确认弹窗用）。 */
function floorPruneHtml(plan, labels) {
  if (!plan || plan.empty) {
    return '<p class="muted">白盒这些层没有区域 / 构件 / 标记，删图层不会动 level.json 的白盒数据。</p>';
  }
  const lines = plan.floors.map((index) => {
    const name = (labels && labels[index]) || `${index + 1}F`;
    const z = plan.floorZ[plan.floors.indexOf(index)];
    const areas = plan.areas.filter((area) => area.floor === index);
    const shapes = plan.shapes.filter((shape) => shape.floor === index);
    const markers = plan.markers.filter((marker) => marker.floor === index);
    const names = areas.map((area) => `${area.id} ${area.name || ''}`.trim()).join('、') || '无';
    return `<li><b>${escapeHtml(name)}</b>（白盒 z=${Number(z)} m）：区域 ${areas.length}（${escapeHtml(names)}）· 构件 ${shapes.length} · 标记 ${markers.length}</li>`;
  }).join('');
  const refs = [];
  if (plan.counts.links) refs.push(`连线 ${plan.counts.links}`);
  if (plan.counts.exits) refs.push(`出口 ${plan.counts.exits}`);
  if (plan.counts.routes) refs.push(`路线 ${plan.counts.routes}`);
  if (plan.counts.scenes) refs.push(`场景 ${plan.counts.scenes}`);
  if (plan.counts.sections) refs.push(`剖面 ${plan.counts.sections}`);
  if (plan.counts.flowNodes) refs.push(`流程图区域引用 ${plan.counts.flowNodes}`);
  return `<ul class="prune-list">${lines}</ul>
    <p>白盒合计：区域 <b>${plan.counts.areas}</b> · 构件 <b>${plan.counts.shapes}</b> · 标记 <b>${plan.counts.markers}</b>。</p>
    ${refs.length ? `<p>同时清理 level.json 里的引用：${refs.join(' / ')}。</p>` : ''}
    <p>写入前会整份备份到 <code>BuildWhiteboxTool/backup/</code>；删除只能从备份恢复。</p>`;
}

/** 执行白盒楼层删除：备份 → 改 doc → 走同一套版本锁保存。 */
async function applyFloorPrune(plan, label = '') {
  if (!plan || plan.empty) {
    toast('白盒没有这些层的区域 / 构件 / 标记，level.json 不用改', '');
    return false;
  }
  if (!api || !state.file || !state.doc) return false;
  const backup = await api.backupLevel({ file: state.file, tag: 'delete' });
  if (!backup || !backup.ok) {
    toast(`备份失败，已中止删除：${(backup && backup.error) || '未知错误'}`, 'bad');
    return false;
  }
  snapshot();
  applyFloorRemoval(state.doc, plan);
  state.dirty = true;
  const ok = await save();
  if (!ok) {
    toast(`白盒数据没写进 level.json（保存被拒），备份在 ${backup.file}`, 'bad');
    return false;
  }
  // 楼层可能少了几层：楼层过滤退回「全部」，免得停在一个已经不存在的层号上
  setLevelFilter(-1);
  toast(`${label ? `${label}：` : ''}已删白盒 ${plan.counts.areas} 区域 / ${plan.counts.shapes} 构件 / ${plan.counts.markers} 标记；备份 ${String(backup.file).split(/[\\/]/).pop()}`, 'ok');
  return true;
}

let bandPruneBusy = false;
/** 楼层 = 流程图区间带：z 落在所有带外的区域 / 构件 / 标记**直接删**（用户 2026-12-04 拍板）。
 *  备份 + 版本锁保存走同一套；没有带（老工程 / 还没填区间）时什么都不做。 */
async function pruneOutOfBand() {
  if (bandPruneBusy || !api || !state.file || !state.doc || !state.model) return false;
  const levels = state.model.levels || [];
  if (!levels.some((level) => Number.isFinite(Number(level.zmax)))) return false;
  const plan = planOutOfBandRemoval(state.doc, levels);
  if (plan.empty) return false;
  bandPruneBusy = true;
  try {
    return await applyFloorPrune(plan, '流程图区间没盖住');
  } finally {
    bandPruneBusy = false;
  }
}

/** 弹窗：删这些概念图层时，白盒同层数据要不要一起删。
 *  mode='after-save'：图上的层已经删了，只问白盒；'cleanup'：组件 / 空层还没动，一起确认。 */
function openPruneModal({ layerNames, labels, plan, mode, orphanCount = 0, onCleanOnly, onPrune }) {
  const list = Array.isArray(layerNames) ? layerNames : [];
  // 只剩孤儿组件、没有要删的层：不涉及白盒数据，只问删不删组件
  if (mode === 'cleanup' && !list.length) {
    openModal({
      id: 'concept-cleanup',
      title: '删掉没有来源的组件？',
      tone: 'danger',
      body: `<p>概括图里有 <b>${orphanCount}</b> 个组件绑定的流程图节点已经删了，位置还留在图上。</p>
        <p>删掉后只保存概括图，不动白盒数据。</p>`,
      actions: [
        { choice: 'cancel', label: '取消', kind: 'ghost' },
        { choice: 'diagram', label: '删组件', kind: 'danger' },
      ],
      onChoice: (choice) => { if (choice === 'diagram' && onCleanOnly) onCleanOnly(); },
    });
    return;
  }
  const title = mode === 'cleanup' ? '清理概括图并删除白盒数据？' : '图层删了：白盒数据要一起删吗？';
  const intro = mode === 'cleanup'
    ? `<p>流程图删掉了节点，概括图里这些内容已经失去来源：<b>${escapeHtml(list.join('、') || '无')}</b>${orphanCount ? `，另有 ${orphanCount} 个孤儿组件` : ''}。清掉这些图层后，白盒对应的楼层也要一起处理。</p>
      <p class="muted">确定清理会把概括图编辑器里<b>还没保存的改动一起保存</b>。</p>`
    : `<p>概括图里删掉了这些图层：<b>${escapeHtml(list.join('、') || '无')}</b>。图已经保存，但白盒同一层的数据还在。</p>`;
  openModal({
    id: mode === 'cleanup' ? 'concept-cleanup' : 'floor-prune',
    title,
    tone: 'danger',
    body: `${intro}${floorPruneHtml(plan, labels)}
      <p class="muted">「只删图上层」= 概括图删掉组件 / 空层，白盒的 areas / shapes / markers 不动；之后仍可从白盒侧单独删。</p>`,
    actions: mode === 'cleanup'
      ? [
        { choice: 'cancel', label: '取消', kind: 'ghost' },
        { choice: 'diagram', label: '只删图上层', kind: 'ghost' },
        { choice: 'both', label: '删图层 + 删白盒数据', kind: 'danger' },
      ]
      : [
        { choice: 'keep', label: '保留白盒数据', kind: 'ghost' },
        { choice: 'delete', label: '删白盒同层数据', kind: 'danger' },
      ],
    onChoice: (choice) => {
      if (mode === 'cleanup') {
        if (choice === 'diagram' && onCleanOnly) onCleanOnly();
        if (choice === 'both' && onPrune) onPrune();
      } else if (choice === 'delete' && onPrune) onPrune();
    },
  });
}

/** 流程图保存后：清孤儿组件 + 没有区间带的空层，再按用户选择级联白盒。
 *  只清图不删白盒；删白盒走备份 + 版本锁。 */
async function cleanupConceptAfterFlow(removedIds, oldBands) {
  const ids = Array.isArray(removedIds) ? removedIds.filter(Boolean) : [];
  const view = drawioViews.kennedy;
  if (!view || !view.isLoaded() || closeSaveMode) {
    if (ids.length) pendingFlowRemoval = [...new Set([...pendingFlowRemoval, ...ids])];
    if (Array.isArray(oldBands) && oldBands.length) pendingFlowBands = oldBands;
    return false;
  }
  if (flowCleanupBusy) return false;
  flowCleanupBusy = true;
  try {
    // 孤儿组件按「当前 nodes 不认识的 lwFlow」算：一次能把以前删节点留下的也清掉
    const counted = await view.orphanComponents();
    const report = await view.requestLayersNow();
    const layers = (report && report.layers) || (view.layers() && view.layers().layers) || [];
    const desired = desiredConceptLayers();
    const byLayer = { ...(counted.byLayer || {}) };
    // 楼层 = 区间带之后，多出来的 `NF` 空层（区间没了 / 手加的）也要清掉，层数才对得上流程图。
    // 老工程（没有手填区间、楼层还按区域 z 推）只清「旧流程图里有区间、现在区间没了」的层，
    // 不按层名乱删；用户自定义层名（不是 NF）一律不动。
    const banded = (state.model && state.model.levels ? state.model.levels : [])
      .some((level) => level && Number.isFinite(Number(level.zmax)));
    const oldBandNames = new Set((Array.isArray(oldBands) ? oldBands : [])
      .map((band) => band && band.layer).filter(Boolean));
    const stale = layers.filter((layer) => {
      if (!layer || !layer.name) return false;
      if (desired.has(layer.name)) return false;
      if (banded && !desired.size) return false;
      if (!banded && !oldBandNames.has(layer.name)) return false;
      if (banded && !floorOfLayerName(layer.name)) return false;
      const orphans = Number(byLayer[layer.name]) || 0;
      return Math.max(0, Number(layer.count || 0) - orphans) === 0;
    });
    const staleNames = stale.map((layer) => layer.name);
    const orphanCount = Number(counted.total) || 0;
    const orphanIds = Array.isArray(counted.flowIds) ? counted.flowIds : [];
    if (!orphanCount && !staleNames.length) return false;
    // 概括图里要清的层名仍按旧区间带对到白盒楼层（只用于弹窗上的层名标注）。
    const mapped = floorsForLayers(staleNames, oldBands);
    // 白盒删哪些数据只认**高度范围**：删掉中间一条带时，原来的 3F 改叫 2F，
    // 它的区间还在、数据必须原样保留。只有新带都不盖住的对象才进删除计划。
    const afterBands = bandsOfDoc(state.doc);
    const plan = planRemovedBandsRemoval(state.doc, oldBands, afterBands);

    const runDiagram = async () => {
      let removed = 0;
      if (orphanCount) removed = await view.removeComponents(orphanIds);
      let removedLayers = [];
      if (staleNames.length) {
        const after = await view.removeLayers(staleNames);
        removedLayers = staleNames;
        if (!after) toast('删空层失败：drawio 没回报图层状态', 'bad');
      }
      if (removed || removedLayers.length) {
        const saved = await saveConceptEditorXml('概括图清理');
        if (saved) {
          toast(`概括图已清理：组件 -${removed}，空层 ${removedLayers.join('、') || '无'}`, 'ok');
        }
      } else {
        toast('概括图里没有要清的组件或空层', '');
      }
      return { removed, removedLayers };
    };

    try {
      openPruneModal({
        layerNames: staleNames,
        labels: mapped.labels,
        plan,
        mode: 'cleanup',
        orphanCount,
        onCleanOnly: () => { runDiagram(); },
        onPrune: async () => {
          const done = await runDiagram();
          if (!done.removed && !done.removedLayers.length) return;
          if (plan && !plan.empty) await applyFloorPrune(plan);
        },
      });
    } catch (error) {
      toast(`清理确认弹窗打不开：${String(error && error.message || error)}`, 'bad');
    }
    return true;
  } finally {
    flowCleanupBusy = false;
  }
}

/** 概括图保存后：对比保存前后的图层 id，找出被删掉的层 → 问要不要删白盒同层数据。 */
async function cascadeConceptLayerDeletes(beforeLayers) {
  const oldLayers = Array.isArray(beforeLayers) ? beforeLayers : [];
  if (!oldLayers.length || !state.model) return false;
  const fresh = (state.concept.layers || []);
  const freshIds = new Set(fresh.map((layer) => String(layer && layer.id)));
  const removed = oldLayers.filter((layer) => layer && layer.id && !freshIds.has(String(layer.id)));
  if (!removed.length) return false;
  const names = removed.map((layer) => String(layer.name || '')).filter(Boolean);
  const mapped = floorsForLayers(names);
  if (!mapped.floors.length) return false;
  const plan = planFloorRemoval(state.doc, state.model.levels, mapped.floors);
  if (plan.empty) {
    toast(`概括图删了 ${names.join('、')}：白盒这些层没有区域 / 构件 / 标记，不用改 level.json`, '');
    return false;
  }
  openPruneModal({
    layerNames: names,
    labels: mapped.labels,
    plan,
    mode: 'after-save',
    onPrune: () => applyFloorPrune(plan),
  });
  return true;
}

/** drawio 保存后自动回写 level.json：流程图走 import_flow（节点/连线），概念图走 import_plan（几何）。 */
/** 流程图保存后，把「按未保存节点建的组件」从 cell:<id> 换绑到 level.json 的 N 编号。
 *  import_flow 的 report.cells 给了 drawio cell id → N id。 */
function applyFlowRemap(report) {
  const cells = report && report.cells;
  if (!cells || typeof cells !== 'object') return {};
  const remap = {};
  for (const [cellId, nodeId] of Object.entries(cells)) {
    if (!cellId || !nodeId) continue;
    remap[`cell:${cellId}`] = String(nodeId);
  }
  if (!Object.keys(remap).length) return remap;
  state.flowCellRemap = { ...state.flowCellRemap, ...remap };
  if (drawioViews.kennedy) drawioViews.kennedy.remapComponents(remap);
  if (String(state.flowAreaId).startsWith('cell:') && remap[state.flowAreaId]) {
    state.flowAreaId = remap[state.flowAreaId];
  }
  // 保存后以 level.json 的节点为准；流程图编辑器下次改动会再发实时节点
  state.liveFlowNodes = null;
  return remap;
}

/** 流程图删了步骤：它的气泡、子泡和通道是否一起删，先问用户；没子泡没通道就静默镜像删掉。
 *  选“保留”= 把失去流程来源的外泡改成普通手加气泡（flowId 清空）。 */
async function cleanupRemovedFlowBubbles(removedIds) {
  if (!Array.isArray(removedIds) || !removedIds.length || !state.doc) return;
  const b = ensureBubbleData(state.doc);
  const ids = new Set(removedIds.map(String));
  const roots = b.nodes.filter((n) => n.flowId && ids.has(String(n.flowId)));
  if (!roots.length) return;
  const all = new Set();
  for (const r of roots) {
    all.add(r.id);
    for (const d of bubbleDescendants(b, r.id)) all.add(d);
  }
  const edgeCount = b.edges.filter((e) => all.has(e.from) || all.has(e.to)).length;
  const childCount = all.size - roots.length;
  const drop = async (doDelete) => {
    if (doDelete) {
      b.nodes = b.nodes.filter((n) => !all.has(n.id));
      b.edges = b.edges.filter((e) => !all.has(e.from) && !all.has(e.to));
    } else {
      for (const r of roots) delete r.flowId;
    }
    state.dirty = true;
    if (bubbleView) bubbleView.render();
    await save();
  };
  if (!childCount && !edgeCount) { await drop(true); return; }
  const names = roots.slice(0, 4).map((r) => r.label || r.id).join('、') + (roots.length > 4 ? ' 等' : '');
  openModal({
    id: 'flow-bubble-remove',
    title: '流程图删了步骤：气泡图要一起删吗？',
    tone: 'danger',
    body: `<p>你删了流程图里的「${escapeHtml(names)}」。它们在气泡图里还有 <b>${childCount}</b> 个子气泡、<b>${edgeCount}</b> 条通道。</p>
      <p>「连子泡和通道一起删」会把它们从气泡图里清掉；「保留为手加气泡」只断开和流程步骤的关联，气泡和通道都留着。</p>`,
    actions: [
      { choice: 'keep', label: '保留为手加气泡', kind: 'ghost' },
      { choice: 'delete', label: '连子泡和通道一起删', kind: 'danger' },
    ],
    onChoice: (choice) => { void drop(choice === 'delete'); },
  });
}

async function importFlowFromDrawio(fileArg, viewArg) {
  const file = fileArg || drawioFile;
  if (!api || !file || !state.file) return false;
  let view = viewArg;
  if (!view) {
    const fig = currentFigure();
    view = fig ? fig.view : 'flow';
  }
  if (view === 'concept') return importConceptGeometry(file);
  if (!api.flowImport) return false;
  // 必须在 import_flow 写盘之前抓：保存会触发文件监听 / 自动重载，state.doc 很快就变成新流程了
  // 「改动前」必须取磁盘上那份（state.doc）：实时节点已经带着刚删掉 / 刚加上的节点，
  // 拿它当旧带会把「删中间层、后面的层改名」判断成别的东西。写盘前抓。
  let oldBands = [];
  try { oldBands = bandsOfDoc(state.doc); } catch { oldBands = []; }
  const res = await api.flowImport({ levelJson: state.file, drawioPath: file });
  if (!res || !res.ok) {
    toast(`drawio 已保存，但节点/连线没回写 level.json：${(res && (res.error || res.reason)) || '未知错误'}`, 'bad');
    return false;
  }
  const rep = res.report || {};
  applyFlowRemap(rep);
  if (!rep.changed) {
    toast('已保存 drawio（结构没变，level.json 未改）', 'ok');
    // 结构没变也要同步一次：概念图组件的编号 / 名称可能被手改过，按 flow 节点归一
    syncEditorData();
    return true;
  }
  const nodes = rep.nodes || {};
  const edges = rep.edges || {};
  await reloadLevel();
  // 删掉的流程步骤在气泡图里还可能带着子泡 / 通道：先问一句再决定删不删（不静默连坐）。
  await cleanupRemovedFlowBubbles(rep.removedNodeIds || []);
  // 楼层只看高度区间：新节点带来一条原先没有的区间 → 概括图补空层（桥按新带补），白盒楼层多一层；
  // 区间重复不新增。删除时真正少了哪条带由 cleanupConceptAfterFlow / 带外清理处理。
  const bandDiff = diffBands(oldBands, bandsOfDoc(state.doc));
  const addedNote = bandDiff.added.length
    ? `；新楼层 ${bandDiff.added.map((band) => `${band.layer}（${Number(band.min)}~${Number(band.max)} m）`).join('、')}`
    : '';
  toast(`已回写 level.json v${rep.version}：节点 +${nodes.added || 0}/-${nodes.removed || 0}，连线 +${edges.added || 0}/-${edges.removed || 0}${addedNote}`, 'ok');
  // 改名 / 改高度回写后，概括图里同源的组件跟着换名字与高度
  syncEditorData();
  // 删掉的节点 → 概括图里绑定它们的组件、没有高度区间的空层；按用户选择再级联白盒
  await cleanupConceptAfterFlow(rep.removedNodeIds || [], oldBands);
  // 区间变了 = 楼层变了：落在所有带外的区域 / 构件 / 标记直接删（备份 + 版本锁）
  await pruneOutOfBand();
  void backupFlowState('流程图修改');
  return true;
}

/** 概念图：把拖动过的区域框 / 标记位置回写 level.json（import_plan.py，版本锁 + 白名单）。 */
async function importConceptGeometry(fileArg) {
  const file = fileArg || drawioFile;
  if (!api || !api.planImport) return false;
  const res = await api.planImport({ levelJson: state.file, drawioPath: file });
  if (!res || !res.ok) {
    toast(`drawio 已保存，但几何没回写 level.json：${(res && res.error) || '未知错误'}`, 'bad');
    return false;
  }
  if (res.skipped) {
    toast(res.note || 'drawio 已保存（图里没有带 id 的对象，几何不回写）', '');
    return true;
  }
  if (!res.changed) {
    toast('已保存 drawio（几何没变，level.json 未改）', 'ok');
    return true;
  }
  toast('已把区域 / 标记的几何回写 level.json（版本 +1）', 'ok');
  // 等 level 回读 / 组件标签同步走完，saveDrawioFile 再清 drawio 的 modified
  await reloadLevel();
  syncEditorData();
  return true;
}

async function generateFigure(force) {
  if (!api || !state.file || state.figBusy) return;
  const fig = currentFigure();
  if (!fig) return;
  if (!force && fig.hasDrawio) {
    // 图现在是可编辑源：再出图会把编辑器里的手改盖掉，先问一句。
    openModal({
      id: 'fig-overwrite',
      title: '覆盖 drawio？',
      tone: 'danger',
      body: `<p><code>${escapeHtml(fig.drawioPath.split(/[\\/]/).pop() || '这张图')}</code> 已经存在，重新出图会覆盖你在内嵌编辑器里做的改动。</p>
        <p>要保留手改，先在编辑器里「保存」；重出后编辑器会自动换成新初稿。</p>`,
      actions: [
        { choice: 'cancel', label: '取消', kind: 'ghost' },
        { choice: 'force', label: '覆盖并重出', kind: 'danger' },
      ],
      onChoice: (choice) => { if (choice === 'force') generateFigure(true); },
    });
    return;
  }
  state.figBusy = true;
  state.figErr = '';
  renderFigure();
  const res = await api.docsGenerate({
    projectDir: projectDirOf(),
    levelJson: state.file,
    levelId: state.model ? state.model.levelId : '',
    view: fig.view,
    areaId: fig.areaId,
    force: Boolean(force),
  });
  state.figBusy = false;
  if (!res || !res.ok) {
    state.figErr = (res && res.error) || (res && res.reason) || '出图失败';
    toast(`出图失败：${state.figErr}`, 'bad');
  } else {
    figLoadedKey = '';
    // 磁盘上的图已经换成新初稿了：内嵌 drawio 必须重新载入，否则编辑器里还是旧内容。
    delete drawioLoaded[drawioUiFor(fig.view)];
    drawioFile = '';
    drawioToken += 1;
    drawioLayers = { layers: [], current: '', error: '' };
    clearConceptLive();
    toast(`已出图：${fig.label}${fig.areaId ? ` ${fig.areaId}` : ''}`, 'ok');
  }
  await refreshCatalog();
  renderStageHost();
  renderSide();
}

function openFigureFile(which) {
  const fig = currentFigure();
  if (!fig || !api) return;
  const target = which === 'drawio'
    ? fig.drawioPath
    : (state.docs.catalog && state.docs.catalog.designDir) || '';
  if (target) api.openPath(target);
}

// ---------- 文档 ----------
function activeDoc() {
  const docs = state.docs.catalog ? state.docs.catalog.docs : [];
  return docs.find((d) => d.file === state.docs.file) || null;
}

function docDirty() {
  return Boolean(state.docs.editing && state.docs.draft !== state.docs.text);
}

function resetDocEditor() {
  state.docs.editing = false;
  state.docs.preview = false;
  state.docs.draft = null;
}

/** docbar 的按钮与元信息：编辑中 / 预览 / 只读三种状态只差这一条。 */
function renderDocBar(active) {
  const editing = Boolean(state.docs.editing && active);
  const dirty = editing && state.docs.draft !== state.docs.text;
  $('docMeta').textContent = active
    ? `${fmtBytes(active.bytes)} · ${fmtTime(active.mtime)}${active.kind === 'report' ? ' · 报告' : ''}${dirty ? ' · 未保存' : ''}`
    : '';
  $('btnDocEdit').classList.toggle('hidden', !active || editing || !api || state.docs.loadedFile !== active.file);
  $('btnDocSave').classList.toggle('hidden', !editing);
  $('btnDocCancel').classList.toggle('hidden', !editing);
  $('btnDocPreview').classList.toggle('hidden', !editing);
  $('btnDocPreview').textContent = state.docs.preview ? '继续编辑' : '预览';
  $('btnDocFolder').classList.toggle('hidden', !active || !api);
}

// ---------- 怪物设计页面（内容设计页签 F1 内的一个页面）：表格 + 展开行，打开就能直接改 ----------
const MONSTER_DESIGN_ERROR_TEXT = {
  NO_DOC: '没有关卡数据', BAD_DESIGNS: '设计清单坏了（不是数组）', BAD_ROW: '设计内容无效',
  NAME_REQUIRED: '名称必填', BAD_TIER: '类型必填（六档之一）', BAD_ATTACK_TYPE: '攻击方式必填（远程 / 近战 / 召唤）',
  BAD_ACTIVE_PASSIVE: '主动 / 被动只能是 主动 或 被动', BAD_BODY_SIZE: '体型不在九档里',
  BAD_MOVE_MODE: '移动方式不在四选里', BAD_DUTIES: '职能值不合法（或有重复）',
  ABILITY_LOCK_NOTE_REQUIRED: '职能选了「能力锁」时必须写能力锁说明', DUP: '已有同名设计',
  NOT_FOUND: '找不到这条设计', NO_DESIGN: '找不到这条怪物设计',
};

function designErrorText(code) {
  return MONSTER_DESIGN_ERROR_TEXT[code] || '设计没有保存';
}

/** 从「内容设计」页签进到怪物设计页面（可带六档类型筛选）。 */
function openMonsterDesignPage(tierFilter) {
  state.docPage = 'monster';
  if (typeof tierFilter === 'string') state.monsterPage.tierFilter = MONSTER_TIERS.includes(tierFilter) ? tierFilter : '';
  state.monsterPage.focusName = '';
  if (currentMode() !== 'doc' || state.view !== 'doc') { setMode('doc'); return; }
  renderAll();
}

/** 回到「内容设计」的文档正文页。 */
function closeMonsterDesignPage() {
  state.docPage = 'doc';
  renderAll();
}

/** 效果图读给界面（dataUrl 缓存；同一路径不重复读）。 */
function ensureMonsterImage(rel) {
  const imagePath = String(rel || '').trim();
  if (!imagePath || !state.doc || !state.file || !api || !api.monsterReadImage) return;
  const cache = state.monsterPage.images;
  if (cache[imagePath] || state.monsterPage.imageLoading[imagePath]) return;
  state.monsterPage.imageLoading[imagePath] = true;
  api.monsterReadImage({ levelJson: state.file, image: imagePath }).then((res) => {
    state.monsterPage.imageLoading[imagePath] = false;
    state.monsterPage.images[imagePath] = res && res.ok ? { dataUrl: res.dataUrl } : { error: (res && res.error) || '读取失败' };
    if (currentMode() === 'doc' && state.docPage === 'monster') renderMonsterDesignPage();
  }).catch(() => { state.monsterPage.imageLoading[imagePath] = false; });
}

function ensureMonsterImages() {
  for (const design of monsterDesignsOf(state.doc)) {
    const rel = typeof design.image === 'string' ? design.image.trim() : '';
    if (rel) ensureMonsterImage(rel);
  }
}

function focusMonsterPageInput(selector, name) {
  const host = $('monsterDesignHost');
  if (!host) return;
  const nodes = [...host.querySelectorAll(selector)];
  const hit = name == null ? nodes[0] : nodes.find((node) => node.dataset && node.dataset.name === name);
  if (!hit) return;
  hit.focus();
  const isSearch = Boolean(hit.dataset && hit.dataset.action === 'md-search');
  if (!isSearch && typeof hit.select === 'function') { try { hit.select(); } catch { /* 忽略 */ } }
  if (isSearch && typeof hit.setSelectionRange === 'function') {
    const end = String(hit.value || '').length;
    try { hit.setSelectionRange(end, end); } catch { /* 忽略 */ }
  }
}

function renderMonsterDesignPage() {
  const host = $('monsterDesignHost');
  if (!host) return;
  ensureMonsterImages();
  host.innerHTML = monsterDesignPageHtml({ doc: state.doc, monsterPage: state.monsterPage });
  const focusName = state.monsterPage.focusName;
  if (focusName) {
    state.monsterPage.focusName = '';
    focusMonsterPageInput('input[data-action="md-rename"]', focusName);
    return;
  }
  if (state.monsterPage.focusSearch) {
    state.monsterPage.focusSearch = false;
    focusMonsterPageInput('input[data-action="md-search"]');
    return;
  }
  if (state.monsterPage.focusDraft) {
    state.monsterPage.focusDraft = '';
    focusMonsterPageInput('input[data-action="' + state.monsterPage.focusDraft + '"]');
    return;
  }
  if (state.monsterPage.draft && !(host.activeElement && host.activeElement.dataset)) {
    focusMonsterPageInput('input[data-action="md-draft-name"]');
  }
}

/** 页面只在「内容设计 + 怪物设计」时重画（别把别的页签也刷到）。 */
function refreshMonsterSurface() {
  if (currentMode() === 'doc' && state.view === 'doc' && state.docPage === 'monster') renderMonsterDesignPage();
}

/** 改一条设计：一次 upsertMonsterDesign 同步完成（连带同步投放点，同一步撤销）。 */
function changeDesignField(name, patch, opts = {}) {
  if (!state.doc || !name) return false;
  const design = findMonsterDesign(state.doc, name);
  if (!design) { toast('这条设计已经不在了', 'bad'); refreshMonsterSurface(); return false; }
  const before = JSON.stringify(state.doc);
  snapshot();
  const out = upsertMonsterDesign(state.doc, { ...design, ...patch });
  if (!out.ok) {
    state.history.pop();
    toast(designErrorText(out.error), 'bad');
    refreshMonsterSurface();
    renderSide();
    return false;
  }
  if (JSON.stringify(state.doc) === before) { state.history.pop(); return false; }
  state.dirty = true;
  commitEdit();
  refreshMonsterSurface();
  if (opts.toastAffected !== false) {
    const n = usedCountOf(state.doc, out.design.name);
    toast(n ? `影响了 ${n} 个点` : '已保存设计（当前没有投放点引用它）', 'ok');
  }
  return true;
}

/** 新建设计：必填顺序 名称 → 类型 → 攻击方式；重名 / 缺项拦下不写数据。 */
function createDraftDesign() {
  const draft = state.monsterPage.draft || {};
  const name = String(draft.name || '').trim();
  const fail = (message, action) => {
    state.monsterPage.draftError = message;
    state.monsterPage.focusDraft = action || '';
    renderMonsterDesignPage();
    return true;
  };
  if (!name) return fail('先写名称（必填 1/3）', 'md-draft-name');
  if (findMonsterDesign(state.doc, name)) return fail(`重名：已有设计「${name}」，换一个名字`, 'md-draft-name');
  if (!MONSTER_TIERS.includes(draft.tier)) return fail('接着选类型（必填 2/3，六档之一）', 'md-draft-tier');
  if (!['ranged', 'melee', 'summon'].includes(draft.attackType)) return fail('最后选攻击方式（必填 3/3）', 'md-draft-attack');
  snapshot();
  const out = createMonsterDesign(state.doc, { name, tier: draft.tier, attackType: draft.attackType });
  if (!out.ok) {
    state.history.pop();
    state.monsterPage.draftError = designErrorText(out.error);
    renderMonsterDesignPage();
    return true;
  }
  state.dirty = true;
  state.monsterPage.draft = null;
  state.monsterPage.draftError = '';
  if (!state.monsterPage.open.includes(out.design.name)) state.monsterPage.open.push(out.design.name);
  commitEdit();
  state.monsterPage.focusName = out.design.name;
  refreshMonsterSurface();
  toast(`已新建设计「${out.design.name}」`, 'ok');
  return true;
}

/** 改名：走 renameMonsterDesign（连带改所有引用它的投放点），成功后提示「已同步 N 个点」，可撤销。 */
function renameDesignFromInput(el) {
  if (!state.doc || !el) return;
  const oldName = String(el.dataset.name || '');
  const next = String(el.value == null ? '' : el.value).trim();
  if (!next) { toast('名称必填：没有改名', 'bad'); el.value = oldName; return; }
  if (next === oldName) return;
  if (findMonsterDesign(state.doc, next)) {
    toast(`重名：已有设计「${next}」，没有改名`, 'bad');
    el.value = oldName;
    return;
  }
  snapshot();
  const out = renameMonsterDesign(state.doc, oldName, next);
  if (!out.ok) {
    state.history.pop();
    toast(designErrorText(out.error), 'bad');
    el.value = oldName;
    renderMonsterDesignPage();
    return;
  }
  state.dirty = true;
  state.monsterPage.open = state.monsterPage.open.map((item) => (item === oldName ? next : item));
  commitEdit();
  state.monsterPage.focusName = next;
  refreshMonsterSurface();
  toast(`已同步 ${out.synced.length} 个点`, 'ok');
}

/** 删除设计：先弹确认并列出引用它的 N 个点；确认后这些点变成未关联（保存时才清除）。 */
function openDeleteDesignModal(name) {
  if (!state.doc) return;
  const design = findMonsterDesign(state.doc, name);
  if (!design) { toast('这条设计已经不在了', 'bad'); refreshMonsterSurface(); return; }
  const affected = markersUsingDesign(state.doc, name);
  openModal({
    id: 'monster-design-delete',
    title: `删除怪物设计「${name}」`,
    tone: 'danger',
    body: monsterDeleteConfirmBodyHtml(state.doc, design, affected),
    actions: [
      { choice: 'cancel', label: '取消', kind: 'ghost' },
      { choice: 'delete', label: affected.length ? `删除（${affected.length} 个点变为未关联）` : '删除', kind: 'danger' },
    ],
    onChoice: (choice) => {
      if (choice !== 'delete') return;
      const target = findMonsterDesign(state.doc, name);
      if (!target) return;
      snapshot();
      const out = deleteMonsterDesign(state.doc, name);
      if (!out.ok) { state.history.pop(); toast('删不掉这条设计', 'bad'); return; }
      state.dirty = true;
      state.monsterPage.open = state.monsterPage.open.filter((item) => item !== name);
      commitEdit();
      refreshMonsterSurface();
      if (currentMode() === 'check') renderDevCheck();
      toast(out.affected.length
        ? `已删除设计「${name}」：${out.affected.length} 个点变成未关联（保存时才清除）`
        : `已删除设计「${name}」`, 'ok');
    },
  });
}

/** 选择效果图：拷进工程 design/monsterImage/（同名加后缀不覆盖），字段存相对工程根的路径。 */
async function pickMonsterImage(name) {
  if (!api || !api.monsterImportImage) { toast('选效果图只在桌面版可用', 'bad'); return; }
  const res = await api.monsterImportImage({ levelJson: state.file, designName: name });
  if (!res || !res.ok) {
    if (!(res && res.canceled)) toast((res && res.error) || '效果图没选上', 'bad');
    return;
  }
  ensureMonsterImage(res.image);
  changeDesignField(name, { image: res.image }, { toastAffected: false });
  toast(`效果图已复制进 ${res.image}`, 'ok');
}

/** 手动清理 design/monsterImage/ 里没被任何设计引用的图片（不自动清）。 */
function openCleanMonsterImagesModal() {
  if (!api || !api.monsterCleanupImages) { toast('清理图片只在桌面版可用', 'bad'); return; }
  const used = monsterDesignsOf(state.doc).map((design) => String(design.image || '').trim()).filter(Boolean);
  openModal({
    id: 'monster-clean-images',
    title: '清理未被引用的效果图',
    tone: 'danger',
    body: '<p>只清 <code>' + MONSTER_IMAGE_DIR + '/</code> 里没被任何怪物设计引用的图片；被设计引用的不动。这个动作不可撤销。</p>',
    actions: [
      { choice: 'cancel', label: '取消', kind: 'ghost' },
      { choice: 'clean', label: '清理', kind: 'danger' },
    ],
    onChoice: (choice) => {
      if (choice !== 'clean') return;
      Promise.resolve(api.monsterCleanupImages({ levelJson: state.file, used })).then((res) => {
        if (!res || !res.ok) { toast((res && res.error) || '清理没成功', 'bad'); return; }
        const removed = Array.isArray(res.removed) ? res.removed : [];
        const cache = state.monsterPage.images;
        for (const rel of removed) delete cache[rel];
        refreshMonsterSurface();
        toast(removed.length ? `已清理 ${removed.length} 张未引用的图片` : '没有未引用的图片，什么都没删', 'ok');
      }).catch(() => toast('清理没成功', 'bad'));
    },
  });
}

/** 怪物设计页面的点击动作；认领返回 true。 */
function onMonsterPageClick(action, btn) {
  const page = state.monsterPage;
  if (action === 'md-new') {
    page.draft = { name: '', tier: MONSTER_TIERS.includes(page.tierFilter) ? page.tierFilter : '', attackType: '' };
    page.draftError = '';
    page.focusDraft = 'md-draft-name';
    renderMonsterDesignPage();
    return true;
  }
  if (action === 'md-draft-cancel') {
    page.draft = null; page.draftError = ''; page.focusDraft = '';
    renderMonsterDesignPage();
    return true;
  }
  if (action === 'md-draft-create') return createDraftDesign();
  if (action === 'md-toggle') {
    const name = String(btn.dataset.name || '');
    const at = page.open.indexOf(name);
    if (at >= 0) page.open.splice(at, 1); else page.open.push(name);
    renderMonsterDesignPage();
    return true;
  }
  if (action === 'md-filter-tier') {
    const tier = String(btn.dataset.tier || '');
    page.tierFilter = MONSTER_TIERS.includes(tier) ? tier : '';
    renderMonsterDesignPage();
    return true;
  }
  if (action === 'md-duplicate') {
    const name = String(btn.dataset.name || '');
    snapshot();
    const out = duplicateMonsterDesign(state.doc, name);
    if (!out.ok) { state.history.pop(); toast(designErrorText(out.error), 'bad'); return true; }
    state.dirty = true;
    if (!page.open.includes(out.design.name)) page.open.push(out.design.name);
    commitEdit();
    page.focusName = out.design.name;
    refreshMonsterSurface();
    toast(`已复制「${name}」→「${out.design.name}」：名字已选中，可直接改`, 'ok');
    return true;
  }
  if (action === 'md-delete') { openDeleteDesignModal(String(btn.dataset.name || '')); return true; }
  if (action === 'md-image-pick') { void pickMonsterImage(String(btn.dataset.name || '')); return true; }
  if (action === 'md-clean-images') { openCleanMonsterImagesModal(); return true; }
  return false;
}


function renderDoc() {
  const stage = stageByNo(state.stage);
  const docs = state.docs.catalog ? state.docs.catalog.docs : [];
  if (!docs.some((d) => d.file === state.docs.file)) {
    state.docs.file = defaultDocFile(stage, docs);
  }
  const onMonsterPage = state.docPage === 'monster';
  const monsterTab = $('docTabMonster');
  if (monsterTab) {
    monsterTab.classList.toggle('hidden', !state.doc);
    monsterTab.classList.toggle('active', onMonsterPage);
    // 先摘出来：下面整份重写 #docTabs，会把挂进去的节点一起冲掉
    monsterTab.remove();
  }
  const docTabs = $('docTabs');
  docTabs.innerHTML = docTabsHtml(docs, onMonsterPage ? '' : state.docs.file);
  if (monsterTab) {
    // 怪物设计按钮排在「设计文档」页签之后；没有设计文档就排最前
    const designTab = Array.prototype.find.call(
      docTabs.querySelectorAll('[data-action="pick-doc"]'),
      (t) => (t.textContent || '').trim() === '设计文档',
    );
    if (designTab) designTab.after(monsterTab);
    else docTabs.prepend(monsterTab);
  }
  const monsterHost = $('monsterDesignHost');
  if (onMonsterPage) {
    // 内容设计页签里的「怪物设计」页面：不用文档正文 / 编辑器。
    $('docBody').classList.add('hidden');
    $('docEmpty').classList.add('hidden');
    if (monsterHost) monsterHost.classList.remove('hidden');
    renderDocBar(null);
    renderMonsterDesignPage();
    renderDocTocRail();
    return;
  }
  if (monsterHost) monsterHost.classList.add('hidden');
  const active = activeDoc();
  renderDocBar(active);

  const empty = $('docEmpty');
  if (!active) {
    $('docBody').classList.add('hidden');
    empty.classList.remove('hidden');
    const want = wantedDocs(stage);
    empty.innerHTML = emptyDocHtml({ docs, wanted: want.length ? want.join(' / ') : '文档' });
    return;
  }
  empty.classList.add('hidden');
  $('docBody').classList.remove('hidden');
  if (state.docs.loadedFile !== active.file && state.docs.loading !== active.file) loadDoc(active.file);
  renderDocContent();
}

function renderDocContent() {
  const active = activeDoc();
  if (!active) return;
  const editing = Boolean(state.docs.editing && state.docs.loadedFile === active.file);
  const showEditor = editing && !state.docs.preview;
  const editor = $('docEditor');
  $('docEditor').classList.toggle('hidden', !showEditor);
  $('docMain').classList.toggle('hidden', showEditor);
  if (showEditor) {
    if (editor.value !== (state.docs.draft || '')) editor.value = state.docs.draft || '';
    renderDocTocRail();
    return;
  }
  if (state.docs.loadedFile !== active.file) {
    const error = state.docs.error;
    $('docMain').innerHTML = error
      ? `<div class="doc-empty"><h3>读不了这份文档</h3><div class="muted">${escapeHtml(error)}</div></div>`
      : '<div class="muted">读取中…</div>';
    renderDocTocRail();
    return;
  }
  if (editing && state.docs.preview) {
    // 预览还没保存的改动：现渲染草稿，不动磁盘
    const { html } = renderMarkdown(state.docs.draft || '');
    $('docMain').innerHTML = html;
    renderDocTocRail();
    return;
  }
  $('docMain').innerHTML = state.docs.html;
  renderDocTocRail();
}

async function loadDoc(file) {
  if (!api) return;
  state.docs.loading = file;
  state.docs.error = '';
  const res = await api.docsRead(file);
  state.docs.loading = '';
  if (!res || !res.ok) {
    state.docs.error = (res && res.error) || '读文档失败';
    state.docs.loadedFile = '';
    renderDoc();
    return;
  }
  const raw = String(res.text || '');
  state.docs.bom = raw.charCodeAt(0) === 0xFEFF;
  const body = state.docs.bom ? raw.slice(1) : raw;
  state.docs.eol = body.includes('\r\n') ? '\r\n' : '\n';
  const { html, headings } = renderMarkdown(body.replace(/\r\n/g, '\n'));
  state.docs.file = file;
  state.docs.loadedFile = file;
  state.docs.html = html;
  state.docs.headings = headings;
  state.docs.text = body.replace(/\r\n/g, '\n');
  state.docs.mtime = res.mtime || 0;
  // 换了一份文档：编辑框回到只读，除非它本来就是正在编的那份
  if (state.docs.editing && state.docs.loadedFile === file && state.docs.draft == null) {
    state.docs.draft = state.docs.text;
  }
  if (!$('docHost').classList.contains('hidden')) {
    $('docMain').scrollTop = 0;
    renderDocContent();
    renderDocBar(activeDoc());
  }
}

// ---------- 文档编辑 ----------
function startDocEdit() {
  const active = activeDoc();
  if (!active || !api || state.docs.loadedFile !== active.file) return;
  state.docs.editing = true;
  state.docs.preview = false;
  state.docs.draft = state.docs.text;
  renderDoc();
  const editor = $('docEditor');
  if (editor) {
    editor.focus();
    // 刚显示出来的 textarea 在同一帧里设 scrollTop 会被忽略，下一帧再归零
    requestAnimationFrame(() => {
      editor.scrollTop = 0;
      editor.selectionStart = 0;
      editor.selectionEnd = 0;
    });
  }
}

function cancelDocEdit() {
  resetDocEditor();
  renderDoc();
}

async function saveDoc() {
  if (!state.docs.editing || state.docs.saving) return false;
  const active = activeDoc();
  if (!active || !api) return false;
  state.docs.saving = true;
  const normalized = String(state.docs.draft == null ? '' : state.docs.draft).replace(/\r\n/g, '\n');
  const body = state.docs.eol === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized;
  const payload = (state.docs.bom ? '\uFEFF' : '') + body;
  const res = await api.docsWrite({ file: active.file, text: payload, expectMtime: state.docs.mtime });
  state.docs.saving = false;
  if (!res || !res.ok) {
    toast(`文档保存失败：${(res && res.error) || '未知错误'}`, 'bad');
    return false;
  }
  state.docs.text = state.docs.draft;
  state.docs.mtime = res.mtime || Date.now();
  const { html, headings } = renderMarkdown(state.docs.text);
  state.docs.html = html;
  state.docs.headings = headings;
  resetDocEditor();
  renderDoc();
  renderRail();
  refreshCatalog().then(() => renderDoc());
  toast('已保存文档', 'ok');
  return true;
}

/** 切文档 / 载入新关卡前：有未保存改动先问一句。 */
function leaveDocEditor(next) {
  if (!docDirty()) {
    resetDocEditor();
    next();
    return;
  }
  openModal({
    id: 'doc-dirty',
    title: '文档有未保存的改动',
    body: `<p><code>${escapeHtml((activeDoc() || {}).name || '这份文档')}</code> 改过了但还没保存。</p><p>丢弃会回到磁盘上的版本。</p>`,
    actions: [
      { choice: 'cancel', label: '取消', kind: 'ghost' },
      { choice: 'discard', label: '丢弃改动', kind: 'ghost' },
      { choice: 'save', label: '保存', kind: 'primary' },
    ],
    onChoice: (choice) => {
      if (choice === 'discard') { resetDocEditor(); next(); }
      if (choice === 'save') saveDoc().then((ok) => { if (ok) next(); });
    },
  });
}


/** 文档内跳转：目录与 §N 都滚到对应标题，并闪一下背景。 */
function jumpToAnchor(anchor) {
  const el = document.getElementById(anchor);
  if (!el) return;
  el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

async function refreshCatalog() {
  if (!api || !state.file) {
    state.docs.catalog = null;
    return;
  }
  const areas = areaList();
  const cat = await api.docsCatalog({
    projectDir: projectDirOf(),
    levelJson: state.file,
    levelId: state.model ? state.model.levelId : '',
    areas,
  });
  state.docs.catalog = cat || null;
  if (!state.figArea && areas.length) state.figArea = areas[0].id;
  if (currentMode() === 'whitebox') ensureConceptOverlay();
  renderTopbar();
  renderRail();
  renderSide();
}

// ---------- 页签与视图切换（顶栏页签是唯一的界面入口） ----------
function setMode(mode) {
  const tab = workspaceTab(mode);
  if (!tab || !workspaceTabVisible(tab.id, state.doc)) return;
  if (state.summonAssignIds.length) cancelSummonAssign(true);
  setStage(tab.no);
}

/**
 * 顶栏页签的功能键：F1 内容设计 / F2 流程图 / F3 概括鸟瞰图 / F4 白盒（页签名后面写着）。
 * 只在页签真的显示时才认（阶段 6 关掉后 F3 不响应），已经在那一页就什么都不做。
 * 返回有没有接住：接住 = 这个键归页面用，别再交给下层。
 */
function switchByFunctionKey(key) {
  // 气泡图 / 分屏里按 ~：在「通道」和「流程」两个看法之间切换。
  if ((key === '~' || key === '`') && currentMode() === 'flow') {
    if (state.modals.length || state.palette.open) return false;
    return toggleBubbleMode();
  }
  // 流程图页签里：1 = 流程图 / 2 = 气泡图 / 3 = 分屏（只在页签里、且没开弹窗时）。
  if ((key === '1' || key === '2' || key === '3') && currentMode() === 'flow') {
    if (state.modals.length || state.palette.open) return false;
    return setFlowView(key === '1' ? 'flow' : key === '2' ? 'bubble' : 'split');
  }
  const tab = workspaceTabForKey(key);
  if (!tab || !workspaceTabVisible(tab.id, state.doc)) return false;
  // 弹窗 / 命令面板开着时先不切页签：那是前台，切走会把它们晾在别的页上。
  if (state.modals.length || state.palette.open) return false;
  if (tab.no !== state.stage) setMode(tab.id);
  return true;
}

function setStage(no) {
  if (state.patrolPicking) endPatrolPick({ silent: true });
  if (state.routeTool.mode) endRouteTool({ silent: true });
  if (state.guideNodePick || state.guideChildPick) endGuidePicks({ silent: true });
  if (state.goalPlace) endGoalPlace({ silent: true });
  if (state.goalLinkMid) endGoalLink({ silent: true });
  if (state.goalEditing) state.goalEditing = null;
  // 换页签前先记下这张画布「看到哪里」：回来时（哪怕重开了工作台）还回原位。
  captureVisibleViewMemory();
  // 离开开发项检查前先记下列表滚动位置：checkHost 被隐藏后浏览器会把 scrollTop 归 0。
  if (currentMode() === 'check') {
    const checkHost = $('checkHost');
    if (checkHost) state.devCheck.scroll = checkHost.scrollTop;
  }
  // 界面上只有显示的页签；旧会话 / 旧调用 / 关掉的阶段 5 都落到默认页签。
  const wanted = workspaceTabOf(no);
  const tab = wanted && workspaceTabVisible(wanted.id, state.doc)
    ? wanted
    : workspaceTabOf(DEFAULT_WORKSPACE_STAGE);
  // 离开白盒前去流程图 / 概念图时 state.view 会变成 figure：先把白盒的 2D / 3D 单独记着。
  if (state.view === '2d' || state.view === '3d') state.whiteboxView = state.view;
  state.stage = tab.no;
  state.view = viewForTab(tab, state.view, state.whiteboxView);
  if (state.view === '2d' || state.view === '3d') state.whiteboxView = state.view;
  if (tab.id !== 'whitebox' && state.tool) {
    state.tool = '';
    syncToolViews();
  }
  const kind = figureKindForStage(stageByNo(state.stage));
  if (kind) state.figKind = kind;
  // 换页签就收起右栏；白盒页签里等选中再出属性。
  state.sideOpen = tab.id === 'whitebox' && Boolean(state.selection);
  state.sideTab = 'props';
  const stage = stageByNo(state.stage);
  // 当前文档不属于新页签要的文档 → 回到该页签的默认文档（文档页签里还能切）
  const want = wantedDocs(stage);
  if (want.length) {
    const cur = (state.docs.catalog ? state.docs.catalog.docs : []).find((d) => d.file === state.docs.file);
    if (!cur || !want.includes(cur.title)) state.docs.file = '';
  }
  if ((stage.kind === 'figure' || stage.kind === 'doc') && !state.docs.catalog && api && state.file) {
    refreshCatalog().then(() => { renderStageHost(); renderSide(); });
  }
  // 进逐区白盒 = 参考层重新对一次盘：概括图重读一遍（soft：读之前不清空，读失败保住上一版）。
  // 这样「保存 → 关掉 → 重开」能看到的那份，切回白盒这一下就能看到，不用重启工作台。
  if (tab.id === 'whitebox' && api && state.file) ensureConceptOverlay(true, true);
  renderAll();
  persistSession();
}

function setView(view) {
  if (!VIEW_TABS.some((tab) => tab.id === view)) return;
  if (state.routeTool.mode) endRouteTool({ silent: true });
  if (state.patrolPicking) endPatrolPick({ silent: true });
  if (state.guideNodePick || state.guideChildPick) endGuidePicks({ silent: true });
  if (state.goalPlace) endGoalPlace({ silent: true });
  if (state.goalLinkMid) endGoalLink({ silent: true });
  if (state.goalEditing) state.goalEditing = null;
  // 2D ⇄ 3D 也是「切换」：走之前先记下这一边看到哪里。
  captureVisibleViewMemory();
  if (view === 'doc') { setStage('4'); return; }
  if (view === 'figure') { setStage('5'); return; }
  // 2D / 3D 只属于逐区白盒页签。
  if (state.stage !== '13') {
    state.stage = DEFAULT_WORKSPACE_STAGE;
    state.sideOpen = false;
    state.sideTab = 'props';
    if (!state.docs.catalog && api && state.file) refreshCatalog().then(() => renderAll());
  }
  state.view = view;
  state.whiteboxView = view;
  renderAll();
  if (view === '2d' && view2d) view2d.setStyle(state.style);
  // 两个视图各存一份量尺状态：切过来时补推一次（量完切视图，量线还在）。
  syncMeasureViews();
  persistSession();
}

/**
 * 关卡骨架模式（2026-12-19 用户拍板）：白盒页签里的一个简化编辑视图。
 * 跟白盒是**同一份数据**（同一个 doc、同一个 undo 栈）：这里只是把可看可改的范围缩到
 * 房间 / 平台（含自定义）/ 通道 / 出生点 / 存档点。切模式不改任何数据。
 */
function setSkeletonMode(on) {
  const next = Boolean(on);
  if (state.skeleton === next) return;
  if (next && !state.doc) { toast('先打开关卡再用关卡骨架', 'bad'); return; }
  state.skeleton = next;
  // 这些是白盒里才有的临时态：切模式时收掉，别让它们挂在被藏起来的对象上。
  if (state.tool) { state.tool = ''; state.guidePendingLinks = []; syncToolViews(); }
  if (state.routeTool.mode) endRouteTool({ silent: true });
  if (state.guideNodePick || state.guideChildPick) endGuidePicks({ silent: true });
  if (state.goalPlace) endGoalPlace({ silent: true });
  if (state.goalLinkMid) endGoalLink({ silent: true });
  if (state.goalEditing) state.goalEditing = null;
  if (state.measure.on) setMeasureMode(false);
  if (state.patrolPreview) stopPatrolPreview();
  clearWallQuick();
  state.selection = null;
  state.selected = [];
  state.sideOpen = false;
  state.sideTab = 'props';
  state.railTab = 'scene';
  state.levelFilter = -1;
  if (view2d) view2d.setLevelFilter(-1);
  if (view3d) view3d.setLevelFilter(-1);
  if (state.doc) rebuild();
  view3dModelRef = null;
  if (view2d) view2d.setModel(state.model, null);
  renderAll();
  if (next) toast('关卡骨架：只显示房间 / 平台 / 通道和出生点 / 存档点', '');
  else toast('回到白盒：全部构件与内容标记都回来了', '');
}

/** 关卡骨架的标尺提醒条（只提醒不拦保存）：点一条 → 选中并跳到它。 */
function renderSkeletonWarn() {
  const el = $('skeletonWarn');
  if (!el) return;
  const list = state.skeleton && currentMode() === 'whitebox' && (state.view === '2d' || state.view === '3d')
    ? (state.skeletonWarnings || []) : [];
  el.classList.toggle('hidden', !list.length);
  if (!list.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="sk-warn-head">不合标尺 ${list.length} 处 · 只提醒，不拦保存</div>`
    + list.map((w, i) => `<button type="button" class="sk-warn-item" data-sk-warn="${i}" title="点一下选中并跳到它">${escapeHtml(w.message || '')}</button>`).join('');
}

/** 山体提醒条（3b-3a）：山体盖住了出生点 / 门洞 / 通道·桥梁·窄檐 / 楼梯 —— 只提醒不拦保存；
 *  文案直接用 mountainWarnings() 返回条目的 text（字段名是 text 不是 message）；点一条 → 选中该山体并跳过去。 */
function renderMountainWarn() {
  const el = $('mountainWarn');
  if (!el) return;
  const list = currentMode() === 'whitebox' && (state.view === '2d' || state.view === '3d')
    ? (state.mountainWarnings || []) : [];
  el.classList.toggle('hidden', !list.length);
  if (!list.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="sk-warn-head">山体提醒 ${list.length} 处 · 只提醒，不拦保存</div>`
    + list.map((w, i) => `<button type="button" class="sk-warn-item" data-mt-warn="${i}" title="点一下选中并跳到它">${escapeHtml(w.text || '')}</button>`).join('');
}

/** 山体提醒条目 → 选中该山体（山体工具物化出的那条 kind=mountain 构件）并跳过去。 */
function focusMountainWarning(mountainId) {
  const shape = (((state.doc && state.doc.birdseye && state.doc.birdseye.shapes) || []))
    .find((item) => item && item.kind === 'mountain' && item.tool === mountainId) || null;
  if (shape) focusRef({ type: 'shape', id: shape.id });
}

// ---------- 量尺（PLAN §10.3.2）：只读，不写 level.json / 构建包 / 引擎 ----------

/** 2D 自由点的高度：先按当前楼层的地面，其次选中件的底面，最后 0（吸附点自带高度）。 */
function measureFallbackZ() {
  const levels = (state.model && state.model.levels) || [];
  const level = state.levelFilter >= 0 ? levels[state.levelFilter] : null;
  if (level && Number.isFinite(Number(level.z))) return Number(level.z);
  const shape = state.model && state.selection && state.selection.type === 'shape'
    ? state.model.shapes.find((item) => item.id === state.selection.id) : null;
  return shape && Number.isFinite(shape.aabb[4]) ? shape.aabb[4] : 0;
}

function measureViewsState() {
  return { on: state.measure.on, points: state.measure.points, fallbackZ: measureFallbackZ() };
}

function syncMeasureViews() {
  const payload = measureViewsState();
  if (view2d) view2d.setMeasure(payload);
  if (view3d) view3d.setMeasure(payload);
}

function setMeasureMode(on, opts = {}) {
  const next = Boolean(on);
  if (next && state.tool) cancelTool();
  if (next && state.routeTool.mode) endRouteTool({ silent: true });
  if (next && (state.guideNodePick || state.guideChildPick)) endGuidePicks({ silent: true });
  if (next && state.patrolPicking) endPatrolPick({ silent: true });
  state.measure.on = next;
  if (!next) { state.measure.points = []; state.measure.hover = null; }
  syncMeasureViews();
  renderMeasureCard();
  renderViewbar();
  renderRoomWallsQuick();
  renderNearPanel();
  if (!opts.silent) {
    toast(next ? '量尺：点两点读距离 · Shift 临时关吸附 · Esc 清空' : '已退出量尺', next ? '' : '');
  }
}

function measurePoint(point) {
  if (!point) return;
  state.measure.points.push({ x: point.x, y: point.y, z: point.z, kind: point.kind, label: point.label });
  state.measure.hover = null;
  syncMeasureViews();
  renderMeasureCard();
}

function measureHover(point) {
  state.measure.hover = point || null;
  renderMeasureCard();
}

function clearMeasure() {
  state.measure.points = [];
  state.measure.hover = null;
  syncMeasureViews();
  renderMeasureCard();
}

// ---------- 巡逻路径编排（右栏点表 + 地图选点）与 2D 轨迹预览 ----------
/** 当前选中的、真正的敌人投放点（kind = encounter）的原始 doc 对象；不是就 null。 */
function selectedEncounterMarker() {
  if (!state.doc || !state.selection || state.selection.type !== 'marker') return null;
  const list = ((state.doc.birdseye || {}).markers) || [];
  const marker = list.find((item) => item && item.id === state.selection.id) || null;
  return marker && isMonsterMarker(marker) ? marker : null;
}

/** 原始关卡数据里的标记（不改模型）；按 id 找。 */
function rawMarkerById(id) {
  if (!state.doc || !id) return null;
  return (((state.doc.birdseye || {}).markers) || []).find((marker) => marker && marker.id === id) || null;
}

/** 当前多选中可用于快捷归属的六档怪物 id 列表。 */
function selectedMonsterIdsForSummon() {
  const ids = [];
  for (const ref of state.selected || []) {
    if (!ref || ref.type !== 'marker') continue;
    const marker = rawMarkerById(ref.id);
    if (isMonsterMarker(marker)) ids.push(marker.id);
  }
  return ids;
}

/** R 快捷归属：记下选中的怪物，下一次点触发召唤点即完成。 */
function startSummonAssign() {
  if (!state.doc || !state.model) return false;
  const ids = selectedMonsterIdsForSummon();
  if (!ids.length) return false;
  const triggers = (state.model.markers || []).filter((marker) => isTriggerSummon(marker));
  if (!triggers.length) {
    toast('本关还没有触发召唤点：先在画布上放一个', 'bad');
    return true;
  }
  state.summonAssignIds = ids;
  state.tool = '';
  syncToolViews();
  renderShortcutHints();
  renderNearPanel();
  toast(`已记住 ${ids.length} 只怪物：点一个触发召唤点完成归属；Esc 取消`, '');
  return true;
}

function cancelSummonAssign(silent = false) {
  if (!state.summonAssignIds.length) return false;
  state.summonAssignIds = [];
  renderShortcutHints();
  renderNearPanel();
  if (!silent) toast('已取消快捷归属', '');
  return true;
}

/** 快捷归属的落点：必须是触发召唤点；失败时不动原有归属。 */
function finishSummonAssign(triggerId) {
  const trigger = rawMarkerById(triggerId);
  if (!isTriggerSummon(trigger)) {
    toast('这里不是触发召唤点：请点六芒星标记，Esc 取消', 'bad');
    return false;
  }
  if (!state.summonAssignIds.length) return false;
  const count = state.summonAssignIds.length;
  snapshot();
  const out = assignMonstersToTrigger(state.doc, state.summonAssignIds, trigger.id);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '快捷归属没有成功', 'bad');
    renderSide();
    return false;
  }
  state.summonAssignIds = [];
  state.dirty = true;
  commitEdit();
  renderAll();
  toast(`已把 ${count} 只怪归到触发召唤点 ${trigger.id}：它们显示「召」并自动成组`, 'ok');
  return true;
}

/** 按钮高亮 / aria-pressed 只跟 state.patrolPreview 走（renderViewbar 也按它画，不会清零）。 */
function syncPatrolPreviewButton() {
  const btn = $('btnPatrolPreview');
  if (!btn) return;
  const on = Boolean(state.patrolPreview);
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

/**
 * 立即关闭巡逻轨迹预览并停表、恢复原位。幂等：snapshot / commitEdit / undo / redo 可以随便调。
 * 返回刚才是否在播放。只改视图状态，不碰 doc / model，不产生撤销步骤。
 */
function stopPatrolPreview() {
  const was = Boolean(state.patrolPreview);
  state.patrolPreview = false;
  if (view2d) view2d.setPatrolPreview(false);
  syncPatrolPreviewButton();
  return was;
}

/** 当前模型里有效可动画（encounter、≥2 个有效点、总长 > 0）的路线条数。 */
function patrolRouteCount() {
  return ((state.model && state.model.markers) || [])
    .filter((marker) => marker && isMonsterMarker(marker)
      && isAnimatablePatrol(patrolPointsWithOrigin(marker.path, marker.pos), marker.patrolMode))
    .length;
}

/** 左下角「查看巡逻轨迹」：开 / 关。没有可动画路线就提示、不点亮；3D 里先切到 2D。 */
function togglePatrolPreview() {
  if (state.patrolPreview) {
    stopPatrolPreview();
    renderViewbar();
    toast('已关闭巡逻轨迹预览', '');
    return;
  }
  if (!state.model) return;
  const count = patrolRouteCount();
  if (!count) {
    stopPatrolPreview();
    toast('这一关没有可预览的巡逻路线：先在敌人投放点的右栏落至少 1 个巡逻航点（起点固定是投放点自身，总长要大于 0）', 'bad');
    return;
  }
  if (state.patrolPicking) endPatrolPick({ silent: true });
  if (state.measure.on) setMeasureMode(false, { silent: true });
  if (state.tool) cancelTool();
  if (state.view !== '2d') setView('2d');
  state.patrolPreview = true;
  if (view2d) view2d.setPatrolPreview(true);
  syncPatrolPreviewButton();
  renderViewbar();
  toast(`巡逻轨迹预览：${count} 条路线在 2D 画布上移动（只动图标，不改投放点位置）· 再点一次关闭 · 任何编辑会自动关闭`, '');
}

/** 退出地图选点（UI 模式，不是编辑；不关预览、不进撤销栈）。 */
function endPatrolPick(opts = {}) {
  if (!state.patrolPicking) return false;
  state.patrolPicking = '';
  if (view2d) view2d.setPatrolPicking('');
  if (!opts.silent) {
    renderViewbar();
    renderSide();
    renderRoomWallsQuick();
  }
  renderNearPanel();
  return true;
}

/** 选点还站得住吗：选中的仍是同一个 marker、它还在、还是 encounter。 */
function patrolPickStillValid() {
  if (!state.patrolPicking || !state.doc) return false;
  if (!(state.selection && state.selection.type === 'marker' && state.selection.id === state.patrolPicking)) return false;
  const list = ((state.doc.birdseye || {}).markers) || [];
  return list.some((marker) => marker && marker.id === state.patrolPicking && isMonsterMarker(marker));
}

/** 进入地图选点：先到 2D、让位给选点（取消量尺 / 武装工具），保持当前投放点选中。 */
function startPatrolPick() {
  const marker = selectedEncounterMarker();
  if (!marker) return false;
  if (state.view !== '2d') setView('2d');
  if (state.tool) cancelTool();
  if (state.measure.on) setMeasureMode(false, { silent: true });
  state.patrolPicking = marker.id;
  if (view2d) view2d.setPatrolPicking(marker.id);
  renderViewbar();
  renderSide();
  renderRoomWallsQuick();
  renderNearPanel();
  toast('巡逻选点：在 2D 画布上左键逐个追加航点 · Enter / Esc 完成选点', '');
  return true;
}

function togglePatrolPick() {
  const marker = selectedEncounterMarker();
  if (!marker) return;
  if (state.patrolPicking === marker.id) {
    endPatrolPick();
    toast('已完成巡逻选点', '');
    return;
  }
  startPatrolPick();
}

/** 一次路径编辑 = 一步撤销：先 snapshot（同时关预览）→ 纯函数算新路径 → 写回 → commitEdit → 重画。 */
function applyPatrolPathChange(compute, okMessage) {
  const marker = selectedEncounterMarker();
  if (!marker) return false;
  snapshot();
  const out = compute(marker);
  if (!out || !out.ok) {
    state.history.pop();
    if (out && out.reason) toast(out.reason, 'bad');
    renderSide();
    return false;
  }
  // 存盘路线永远以投放点自身为第 1 个点；清空（[]）保持清空，不写 [投放点] 冒充一条路径。
  const nextPath = out.path.length ? patrolPointsWithOrigin(out.path, marker.pos) : [];
  const written = setMarkerPatrolPath(state.doc, marker.id, nextPath);
  if (!written.ok) {
    state.history.pop();
    toast(written.reason || '巡逻路径写不了', 'bad');
    renderSide();
    return false;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  if (okMessage) toast(okMessage, '');
  return true;
}

/** 2D 画布点一下 = 在选中投放点的路径末尾追加一个航点（第 1 个点固定是投放点自身；round 0.01）。 */
function addPatrolPickPoint(point) {
  const marker = selectedEncounterMarker();
  if (!marker || state.patrolPicking !== marker.id) return;
  applyPatrolPathChange((item) => addPatrolPoint(item.path, point, item.pos));
}

function undoPatrolWaypoint() {
  applyPatrolPathChange((marker) => {
    const path = patrolPointsWithOrigin(marker.path, marker.pos);
    if (path.length <= 1) return { ok: false, reason: '还没有航点' };
    const out = removePatrolPoint(path, path.length - 1, marker.pos);
    // 只剩投放点自己 = 没有巡逻路线了：删掉 path 字段，和「清空」一致。
    return out.ok && out.path.length <= 1 ? { ok: true, path: [] } : out;
  }, '已撤销上一个航点');
}

function removePatrolWaypoint(index) {
  applyPatrolPathChange((marker) => removePatrolPoint(marker.path, Number(index), marker.pos), '已删除这个航点');
}

function movePatrolWaypoint(index, direction) {
  applyPatrolPathChange((marker) => movePatrolPoint(marker.path, Number(index), direction, marker.pos));
}

function clearPatrolWaypoints() {
  applyPatrolPathChange((marker) => {
    if (patrolPointsWithOrigin(marker.path, marker.pos).length <= 1) return { ok: false, reason: '路径已经是空的' };
    return { ok: true, path: [] };
  }, '已清空巡逻路径');
}

// ---------- 网状路线（节点 + 线段）编辑 ----------

/** 自动插入容差（米，三维）：放节点 / 连线 / 拖动松手时，落点离已有节点或线段这么近就插进去。 */
const ROUTE_TOL = 1;

/** 左栏「体验」页签激活时，Ctrl（放主线节点）/ Alt（放引导）快捷放置才生效。 */
function routeToolActive() {
  return currentMode() === 'whitebox' && state.railTab === 'exp';
}

/** 把工具状态推给两个视图（只改视图交互状态 + 光标，不改数据）。 */
function pushRouteTool() {
  const tool = { ...state.routeTool, active: routeToolActive() };
  if (view2d && view2d.setRouteTool) view2d.setRouteTool(tool);
  if (view3d && view3d.setRouteTool) view3d.setRouteTool(tool);
}

/** 工具还站得住吗：连线模式的起点节点被删掉就退出。 */
function routeToolStillValid() {
  if (!state.doc) return false;
  if (state.routeTool.mode === 'connect') return Boolean(findRouteNode(state.doc, state.routeTool.fromNodeId));
  return true;
}

function setRouteTool(next) {
  state.routeTool = { ...state.routeTool, ...next };
  if (state.routeTool.mode !== 'connect') state.routeTool.fromNodeId = '';
  if (!state.routeTool.mode) state.routeLastNodeId = '';
  pushRouteTool();
  renderToolRail();
  renderViewbar();
  renderNearPanel();
}

/** 结束路线工具（Esc / 右键 / 连到已有节点之后）。 */
function endRouteTool(opts = {}) {
  if (!state.routeTool.mode && !state.routeLastNodeId) return false;
  state.routeTool = { ...state.routeTool, mode: '', fromNodeId: '' };
  state.routeLastNodeId = '';
  pushRouteTool();
  if (!opts.silent) {
    renderToolRail();
    renderViewbar();
  }
  return true;
}

/** 进路线工具前把别的画布模式让开。 */
function clearCanvasModesForRoute() {
  if (state.tool) cancelTool();
  if (state.measure.on) setMeasureMode(false, { silent: true });
  if (state.patrolPicking) endPatrolPick({ silent: true });
  endGuidePicks({ silent: true });
}

/** 进入「放节点」工具：工具保持激活可连续放，连续放时自动连线。 */
function startRoutePlace(kind) {
  if (!state.doc || !state.model) return;
  const k = ROUTE_NODE_KIND_VALUES.includes(String(kind)) ? String(kind) : 'main';
  if (state.routeTool.mode === 'place' && state.routeTool.kind === k) { endRouteTool(); return; }
  clearCanvasModesForRoute();
  if (currentMode() !== 'whitebox') setMode('whitebox');
  setRouteTool({ mode: 'place', kind: k, fromNodeId: '' });
  toast(`放${ROUTE_NODE_KIND_LABEL[k]}：左键点一下放一个（连续放会自动连线）· Esc / 右键结束`, '');
}

/** 选中节点按 R：从这个节点拉线（点已有节点连上 / 点空地新建同类型节点并连上）。 */
function startRouteConnect(nodeId) {
  if (!state.doc || !state.model) return;
  const node = findRouteNode(state.doc, nodeId);
  if (!node) { toast('先选中一个路线节点', 'bad'); return; }
  clearCanvasModesForRoute();
  if (currentMode() !== 'whitebox') setMode('whitebox');
  setRouteTool({ mode: 'connect', fromNodeId: String(nodeId) });
  select({ type: 'route-node', id: String(nodeId) });
  toast('连线：点已有节点连上 / 点空地新建同类型节点并连上 · Esc / 右键结束', '');
}

/** 类型过滤：只看主线 / 主线 + 支线 / 全部。 */
function setRouteFilter(value) {
  const next = ROUTE_FILTER_VALUES.includes(String(value)) ? String(value) : 'all';
  if (state.routeFilter === next) return;
  state.routeFilter = next;
  rebuild();
  renderAll();
}

/** 每次编辑后立刻校验：不通过就弹一条非模态提示（同批问题不重复弹）。 */
function routeCheckAfterEdit() {
  if (!state.doc) return;
  const notes = routeProblems(state.doc).concat(routeGateProblems(state.doc)).map((row) => row.message);
  const emo = routeEmotionGate(state.doc);
  if (!emo.hasTense) notes.push('情绪词还缺「紧张」或「压迫」');
  if (!emo.hasRelax) notes.push('情绪词还缺「放松」');
  if (!notes.length) { state.routeToastKey = ''; return; }
  const key = notes.join('|');
  if (key === state.routeToastKey) return;
  state.routeToastKey = key;
  const head = notes.slice(0, 3).join('；');
  toast(`路线还没过阶段 13 的准出：${head}${notes.length > 3 ? ` 等 ${notes.length} 条` : ''}`, 'bad');
}

/** 一次编辑 = 一步撤销：失败回滚 doc，成功才标未保存 + 重绘 + 校验。 */
function applyRouteEdit(fn, opts = {}) {
  if (!state.doc) return null;
  snapshot();
  const before = state.history.length ? state.history[state.history.length - 1].doc : null;
  let out = null;
  try { out = fn(state.doc); } catch (error) { out = { ok: false, reason: String((error && error.message) || error) }; }
  if (!out || out.ok === false) {
    if (before != null) state.doc = JSON.parse(before);
    state.history.pop();
    rebuild();
    if (!opts.silent) toast((out && out.reason) || '路线改不了', 'bad');
    if (opts.renderOnFail) renderSide();
    return null;
  }
  if (before != null && before === JSON.stringify(state.doc)) {
    state.history.pop();
    if (opts.renderOnFail) renderSide();
    return { ok: true, unchanged: true };
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  routeCheckAfterEdit();
  return out;
}

/** 新线段从起点长到终点（0.25 秒）。 */
function playRouteAnim(edgeIds) {
  const list = (Array.isArray(edgeIds) ? edgeIds : [edgeIds]).map((row) => String(row || '')).filter(Boolean);
  if (!list.length) return;
  const anim = { edgeId: list[list.length - 1], t0: Date.now() };
  state.routeAnim = anim;
  if (view2d && view2d.setRouteAnim) view2d.setRouteAnim(anim);
  if (view3d && view3d.setRouteAnim) view3d.setRouteAnim(anim);
  setTimeout(() => {
    if (!state.routeAnim || state.routeAnim.t0 !== anim.t0) return;
    state.routeAnim = null;
    if (view2d && view2d.setRouteAnim) view2d.setRouteAnim(null);
    if (view3d && view3d.setRouteAnim) view3d.setRouteAnim(null);
  }, 320);
}

/** 画布给的落点 → 三维坐标：3D 给命中面高度（点哪面贴哪面），2D 按当前楼层地面算。 */
function routePointerPos3(pos) {
  const x = Number(pos[0]);
  const y = Number(pos[1]);
  const z = pos.length >= 3 && Number.isFinite(Number(pos[2])) ? Number(pos[2]) : routeNodeGroundZ(x, y);
  return [x, y, z];
}

/** 画布左键（工具激活时）：放节点 / 连线 / 放引导 / 普通选中，都在这里判。 */
function onRoutePointer(payload) {
  if (!state.doc || !state.model || !payload) return;
  // 双保险：就算视图里的激活态没同步过来，不在体验页也一律不放节点 / 不放引导。
  if (!routeToolActive()) return;
  const pos = Array.isArray(payload.pos) ? payload.pos : null;
  if (!pos || !Number.isFinite(Number(pos[0])) || !Number.isFinite(Number(pos[1]))) return;
  const mods = payload.mods || {};
  if (mods.alt) { placeGuideAtPointer(pos); return; }
  const tool = state.routeTool;
  if (tool.mode === 'connect' && !mods.ctrl) { routeConnectAt(pos, tool.fromNodeId); return; }
  const kind = mods.ctrl ? 'main' : (tool.mode === 'place' ? tool.kind : '');
  if (kind) { routePlaceAt(pos, kind); return; }
  select(payload.hitRef || null);
}

/** 放一个节点：落在已有节点上就改用它；落在线段上就把线段一分为二；连续放时自动连到上一个。 */
function routePlaceAt(pos, kind) {
  const [x, y, z] = routePointerPos3(pos);
  const doc = state.doc;
  const hit = resolvePlaceTarget(doc, [x, y, z], ROUTE_TOL, routeNodeZOf);
  const prev = state.routeLastNodeId;
  if (hit.mode === 'node') {
    if (prev && prev !== hit.nodeId && findRouteNode(doc, prev)) {
      const linked = applyRouteEdit((d) => connectNodes(d, prev, hit.nodeId, { tol: ROUTE_TOL, zOf: routeNodeZOf }));
      if (linked && !linked.unchanged) playRouteAnim(linked.createdEdgeIds);
    }
    state.routeLastNodeId = hit.nodeId;
    select({ type: 'route-node', id: hit.nodeId });
    return;
  }
  const out = applyRouteEdit((d) => {
    const made = createRouteNode(d, { kind, pos: [x, y], z });
    if (!made.ok) return made;
    if (hit.mode === 'edge') {
      const split = insertNodeIntoEdge(d, made.id, hit.edgeId);
      if (!split.ok) return split;
    }
    let createdEdgeIds = [];
    if (prev && findRouteNode(d, prev)) {
      const linked = connectNodes(d, prev, made.id, { tol: ROUTE_TOL, zOf: routeNodeZOf });
      if (linked.ok) createdEdgeIds = linked.createdEdgeIds || [];
    }
    return { ok: true, id: made.id, createdEdgeIds };
  });
  if (!out || out.unchanged) return;
  state.routeLastNodeId = out.id;
  playRouteAnim(out.createdEdgeIds);
  select({ type: 'route-node', id: out.id });
}

/** 连线：点已有节点连上 / 点线段或空地新建同类型节点并连上；新线段穿过已有节点会把它们插进来。 */
function routeConnectAt(pos, fromId) {
  if (!state.doc || !fromId || !findRouteNode(state.doc, fromId)) { endRouteTool({ silent: true }); return; }
  const [x, y, z] = routePointerPos3(pos);
  const from = findRouteNode(state.doc, fromId);
  const kind = String((from && from.kind) || 'main');
  const hit = resolvePlaceTarget(state.doc, [x, y, z], ROUTE_TOL, routeNodeZOf, { exceptNodeIds: [fromId] });
  const out = applyRouteEdit((d) => {
    let targetId = '';
    if (hit.mode === 'node') {
      targetId = hit.nodeId;
    } else {
      const made = createRouteNode(d, { kind, pos: [x, y], z });
      if (!made.ok) return made;
      targetId = made.id;
      if (hit.mode === 'edge') {
        const split = insertNodeIntoEdge(d, made.id, hit.edgeId);
        if (!split.ok) return split;
      }
    }
    const linked = connectNodes(d, fromId, targetId, { tol: ROUTE_TOL, zOf: routeNodeZOf });
    if (!linked.ok) return linked;
    return { ok: true, targetId, createdEdgeIds: linked.createdEdgeIds || [], already: linked.already === true };
  });
  if (!out) return;
  if (out.unchanged) { toast('这两个节点已经连上了', ''); endRouteTool(); return; }
  playRouteAnim(out.createdEdgeIds);
  select({ type: 'route-node', id: out.targetId });
  if (hit.mode === 'node') {
    endRouteTool(); // 连到已有节点：一次一连
  } else {
    setRouteTool({ mode: 'connect', fromNodeId: out.targetId }); // 新建了节点：接着往下连
  }
}

/** 拖动节点：z 跟着地面重算；松手时三维 1 m 内有别的节点就取消，有线段就插进去。 */
function onRouteNodeDrag(nodeId, phase, pos) {
  if (!state.doc || !nodeId) return;
  const id = String(nodeId);
  if (phase === 'start') {
    if (!findRouteNode(state.doc, id)) return;
    snapshot();
    state.routeDrag = { nodeId: id };
    return;
  }
  const drag = state.routeDrag;
  if (!drag || drag.nodeId !== id) return;
  const before = state.history.length ? state.history[state.history.length - 1].doc : null;
  if (phase === 'cancel') {
    if (before != null) state.doc = JSON.parse(before);
    state.history.pop();
    state.routeDrag = null;
    rebuild();
    renderAll();
    return;
  }
  if (phase === 'move') {
    if (!Array.isArray(pos) || !Number.isFinite(Number(pos[0])) || !Number.isFinite(Number(pos[1]))) return;
    const [x, y, z] = routePointerPos3(pos);
    setRouteNodePos(state.doc, id, [x, y]);
    setRouteNodeZ(state.doc, id, z);
    rebuild();
    if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
    if (view3d) view3d.setModel(state.model, state.selection, { keepCamera: true });
    return;
  }
  if (phase !== 'end') return;
  state.routeDrag = null;
  const node = findRouteNode(state.doc, id);
  if (!node) { state.history.pop(); rebuild(); renderAll(); return; }
  const at = Array.isArray(pos) && Number.isFinite(Number(pos[0])) && Number.isFinite(Number(pos[1]))
    ? routePointerPos3(pos)
    : [Number(node.pos[0]), Number(node.pos[1]), routeNodeZOf(node)];
  const hit = resolvePlaceTarget(state.doc, at, ROUTE_TOL, routeNodeZOf, { exceptNodeIds: [id] });
  if (hit.mode === 'node') {
    if (before != null) state.doc = JSON.parse(before);
    state.history.pop();
    rebuild();
    renderAll();
    toast('那里已经有节点了，节点没动', 'bad');
    return;
  }
  if (hit.mode === 'edge') insertNodeIntoEdge(state.doc, id, hit.edgeId);
  if (before != null && before === JSON.stringify(state.doc)) {
    state.history.pop();
    renderAll();
    return;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  routeCheckAfterEdit();
}

/** 删掉选中的节点（连带它的线段；挂着的引导变未绑定）或只删线段。 */
function deleteRouteSelection() {
  const sel = state.selection;
  if (!state.doc || !sel) return false;
  if (sel.type === 'route-node') {
    const id = sel.id;
    setFocusedSelection(null);
    const out = applyRouteEdit((d) => removeRouteNode(d, id));
    if (out && !out.unchanged) {
      const edges = out.removedEdgeIds && out.removedEdgeIds.length ? `（连带 ${out.removedEdgeIds.length} 条线段）` : '';
      toast(`已删除节点${edges}`, 'ok');
      if (out.unboundGuides && out.unboundGuides.length) {
        toast(`挂在它上面的 ${out.unboundGuides.length} 条引导已变成未绑定`, 'bad');
      }
    }
    return true;
  }
  if (sel.type === 'route-edge') {
    const id = sel.id;
    setFocusedSelection(null);
    const out = applyRouteEdit((d) => removeRouteEdge(d, id));
    if (out && !out.unchanged) toast('已删除线段', 'ok');
    return true;
  }
  return false;
}

// ---- 面板动作 ----

function changeRouteNodeField(id, field, value) {
  return applyRouteEdit((d) => setRouteNodeField(d, id, field, value), { renderOnFail: true });
}

function addRouteNodeEmotionAt(id) {
  applyRouteEdit((d) => addRouteNodeEmotion(d, id, nextEmotionWord(findRouteNode(d, id))), { renderOnFail: true });
}

function removeRouteNodeEmotionAt(id, index) {
  applyRouteEdit((d) => removeRouteNodeEmotion(d, id, Number(index)), { renderOnFail: true });
}

/** 改一个情绪词（同节点内不重词）。 */
function setRouteNodeEmotionLabel(id, index, label) {
  applyRouteEdit((d) => {
    const node = findRouteNode(d, id);
    if (!node || !Array.isArray(node.emotion)) return { ok: false, reason: '找不到这个节点' };
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= node.emotion.length) return { ok: false, reason: '情绪词序号越界' };
    const word = String(label == null ? '' : label).trim();
    if (!word) return { ok: false, reason: '情绪词不能为空' };
    if (node.emotion.some((row, k) => k !== i && row && String(row.label || '').trim() === word)) {
      return { ok: false, reason: '这个节点已经有这个词了' };
    }
    node.emotion[i] = { label: word };
    return { ok: true };
  }, { renderOnFail: true });
}

/** T：切换单向 / 双向。 */
function toggleRouteEdgeOneWay(id) {
  applyRouteEdit((d) => {
    const edge = findRouteEdge(d, id);
    if (!edge) return { ok: false, reason: '找不到这条线段' };
    return setRouteEdgeOneWay(d, id, edge.oneWay !== true);
  }, { renderOnFail: true });
}

/** Shift+T：反转单向线段的方向。 */
function reverseRouteEdgeDir(id) {
  applyRouteEdit((d) => reverseRouteEdge(d, id), { renderOnFail: true });
}

/** Alt + 左键：在落点放一条引导（不绑节点）。 */
function placeGuideAtPointer(pos) {
  if (!state.doc) return;
  const [x, y, z] = routePointerPos3(pos);
  snapshot();
  const out = createGuide(state.doc, { pos: [x, y, z], category: '' });
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '引导没建出来', 'bad');
    return;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  select({ type: 'guide', id: out.id });
  toast(`已新建引导 ${out.id}（没绑路线节点）：在右栏起名、选目的分类`, 'ok');
}

function copyMeasure() {
  const text = measureText(state.measure.points);
  if (!text) { toast('先量两个点再复制', 'bad'); return; }
  const done = () => toast('读数已复制', 'ok');
  const fail = () => toast('复制失败：剪贴板不可用', 'bad');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fail);
  else fail();
}

/** 读数卡：量尺开着就常驻画布左下角；按钮走委托（不每次重建都绑监听）。 */
function renderMeasureCard() {
  const el = $('measureCard');
  if (!el) return;
  const on = state.measure.on;
  el.classList.toggle('hidden', !on);
  if (!on) { el.innerHTML = ''; return; }
  const pts = state.measure.points;
  const hover = state.measure.hover;
  const last = pts[pts.length - 1];
  let main = '点第一个点';
  let detail = '吸附到构件角点 / 边中点 / 路径点 · Shift 临时关吸附';
  if (last && hover) {
    const r = measureReadout(last, hover);
    const shown = formatReadout(r);
    main = shown.main;
    detail = shown.detail;
  } else if (pts.length >= 2) {
    // 刚点完一段：卡片停在「上一段」的读数上，不用再把鼠标挪回去看。
    const shown = formatReadout(measureReadout(pts[pts.length - 2], last));
    main = shown.main;
    detail = `上一段 · ${shown.detail}`;
  } else if (last) {
    main = `已落 ${pts.length} 个点`;
    detail = '移动鼠标看实时读数，再点一下定下来';
  }
  const chain = chainTotal(pts);
  const chainHtml = chain.segments > 1
    ? `<div class="mc-hint">累计 ${chain.segments} 段 · ${chain.dist.toFixed(2)} m（水平 ${chain.planar.toFixed(2)} m）</div>`
    : '';
  const snapPoint = hover || last;
  const snapHtml = snapPoint && snapPoint.kind && snapPoint.kind !== 'free'
    ? `<div class="mc-hint">${hover ? '吸附' : '上次落点'}：${escapeHtml(snapPoint.label || SNAP_LABEL[snapPoint.kind] || '')}</div>`
    : '';
  el.innerHTML = '<div class="mc-head"><span class="mc-title">量尺</span><span class="spacer"></span>'
    + '<button class="btn tiny" data-mc="copy">复制</button>'
    + '<button class="btn tiny" data-mc="clear">清空</button>'
    + '<button class="btn tiny ghost" data-mc="close">×</button></div>'
    + `<div class="mc-main">${escapeHtml(main)}</div>`
    + `<div class="mc-detail">${escapeHtml(detail)}</div>`
    + snapHtml + chainHtml
    + '<div class="mc-hint">只量不写：不进关卡数据、不进引擎</div>';
}

function renderSideHead() {
  $('sideTitle').textContent = SIDE_TAB_LABEL[state.sideTab] || '属性';
}

function setSideTab(tab) {
  state.sideTab = ['props', 'legend', 'build'].includes(tab) ? tab : 'props';
  if (state.sideTab !== 'props') state.sideOpen = true;
  applyLayout();
  renderSideHead();
  renderSide();
  persistSession();
}

// ---------- 右栏与底栏 ----------
function sideCtx() {
  return {
    model: state.model,
    doc: state.doc,
    selection: state.selection,
    /** 多选集合（PLAN §10.3.4）：>1 时右栏只出批量卡片。 */
    selected: state.selected,
    stage: stageByNo(state.stage),
    validation: state.validation,
    axisMode: state.axisMode,
    ue: ueState,
    projectDir: projectDirOf(),
    desktop: Boolean(api),
    docs: state.docs.catalog,
    activeDoc: state.docs.file,
    figView: currentFigure(),
    figArea: state.figArea,
    figBusy: state.figBusy,
    sideTab: state.sideTab,
    /** 右栏折叠状态（TASK-038）：整栏重绘时按它直接写出 hidden。 */
    collapsedSections: state.collapsedSections,
    conceptPlan: conceptPlanOn(),
    /** 巡逻路径专用区：现在在给哪个 marker 地图选点 / 轨迹预览是否在播。 */
    patrolPick: state.patrolPicking,
    patrolPreview: Boolean(state.patrolPreview),
    /** 网状路线：工具状态 + 类型过滤。 */
    routeTool: state.routeTool,
    routeFilter: state.routeFilter,
    routeFilters: ROUTE_FILTERS,
    /** 引导选点：现在在给哪条引导挂路线节点 / 加独立节点。 */
    guideNodePick: state.guideNodePick,
    guideChildPick: state.guideChildPick,
    // 右栏「起点 / 终点」两行要显示联通状态与原因（2026-12-13）。
    endLink: { bands: (state.model && state.model.levels) || [] },
    conceptImages: state.conceptImages,
    /** 刚放下的投放点的两级选择面板状态（近旁面板用）。 */
    linkPick: state.linkPick,
    /** 怪物设计页面状态（内容设计页签用）。 */
    monsterPage: state.monsterPage,
  };
}

/**
 * 折叠开关（TASK-038）：状态进 state.collapsedSections，跟 collapsedGroups 同机制持久化。
 * 只重绘右栏，不 renderAll（整栏重绘会连带画布）。
 */
function toggleFold(key) {
  const k = String(key || '');
  if (!k) return;
  const folded = foldFolded(state, k);
  const defaultFolded = foldDefaultFolded(k);
  const strip = (list, item) => list.filter((x) => x !== item);
  const openKey = '+' + k;
  if (folded) {
    // 展开：默认收起的键记一条「明确展开」，默认展开的把收起标记去掉。
    state.collapsedSections = defaultFolded
      ? [...strip(strip(state.collapsedSections, k), openKey), openKey]
      : strip(state.collapsedSections, k);
  } else {
    // 收起：默认收起的把「明确展开」去掉；默认展开的记一条收起。
    state.collapsedSections = defaultFolded
      ? strip(state.collapsedSections, openKey)
      : [...strip(state.collapsedSections, k), k];
  }
  persistSession();
  renderSide();
}

// ---------- 六档投放点：职能多选 / 能力锁说明（逐点覆盖，留空继承设计）----------
/** 勾选一个职能就整体替换该点的 duties（空数组 = 删键 = 继承设计）；一次点击 = 一步撤销。 */
function applyMarkerDutyToggle(el) {
  if (!state.doc || !el) return;
  const group = el.closest ? el.closest('.duties-group') : null;
  const markerId = String(el.dataset.marker || (group && group.dataset.marker) || '');
  if (!markerId) return;
  const boxes = group ? [...group.querySelectorAll('input[type="checkbox"]')] : [el];
  const values = boxes.filter((box) => box.checked).map((box) => String(box.dataset.duty || '')).filter(Boolean);
  const before = JSON.stringify(state.doc);
  snapshot();
  const out = setMarkerField(state.doc, markerId, 'duties', values);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason === 'DESIGN_READONLY' ? '职能不能写在这个点上（先在档位里切回六档怪物）' : (out.reason || '职能改不了'), 'bad');
    renderAll();
    return;
  }
  if (JSON.stringify(state.doc) === before) { state.history.pop(); return; }
  state.dirty = true;
  commitEdit();
  renderAll();
}

/** 能力锁说明：只写投放点自己的覆盖值（空 = 删键 = 继承设计）。 */
function applyMarkerAbilityNote(el) {
  if (!state.doc || !el) return;
  const markerId = String(el.dataset.marker || '');
  if (!markerId) return;
  const raw = String(el.value == null ? '' : el.value);
  const marker = rawMarkerById(markerId);
  if (!marker) return;
  const own = typeof marker.abilityLockNote === 'string' ? marker.abilityLockNote : '';
  if (own === raw.trim()) return;
  const before = JSON.stringify(state.doc);
  snapshot();
  const out = setMarkerField(state.doc, markerId, 'abilityLockNote', raw);
  if (!out.ok) {
    state.history.pop();
    toast('能力锁说明改不了', 'bad');
    renderAll();
    return;
  }
  if (JSON.stringify(state.doc) === before) { state.history.pop(); return; }
  state.dirty = true;
  commitEdit();
  renderAll();
}

/** 把六档投放点的档位切成「触发召唤」（第七个创建选项）；点本身保留，怪物属性被清掉。 */
function convertMarkerToTrigger(markerId) {
  if (!state.doc || !markerId) return;
  const marker = rawMarkerById(markerId);
  if (!marker || !isMonsterMarker(marker)) return;
  if (typeof window !== 'undefined' && typeof window.confirm === 'function'
    && !window.confirm('把这个投放点改成触发召唤点？怪物的类型 / 攻击方式 / 职能等会清掉，点本身保留。')) return;
  snapshot();
  const out = setMarkerField(state.doc, markerId, 'tier', TRIGGER_SUMMON_TIER);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '档位改不了', 'bad');
    return;
  }
  if (state.linkPick && state.linkPick.markerId === markerId) state.linkPick = null;
  state.dirty = true;
  commitEdit();
  renderAll();
  toast('已改为触发召唤点：出现方式在面板里写', 'ok');
}

// ---------- 投放点关联设计：放点后的两级选择（六档类型 → 名称）----------
function linkPickLast() {
  try {
    const raw = JSON.parse(window.localStorage.getItem('lw.linkPickLast') || 'null');
    if (raw && typeof raw === 'object') {
      return { tier: MONSTER_TIERS.includes(raw.tier) ? raw.tier : '', name: String(raw.name || '') };
    }
  } catch { /* 忽略 */ }
  return { tier: '', name: '' };
}

function linkPickRemember(pick) {
  try { window.localStorage.setItem('lw.linkPickLast', JSON.stringify(pick)); } catch { /* 忽略 */ }
}

/** 放点后打开两级选择（只有放点会触发；不提供「去关联 / 更换设计」入口）：默认记住上次选的类型与名称。 */
function startLinkPick(markerId) {
  const last = linkPickLast();
  state.linkPick = { markerId, tier: last.tier, query: '', pending: '', lastPick: last, focusSearch: false };
  renderNearPanel();
}

/** 两级选择里点「关联」：选中名称后调 linkMarkerToDesign（一次调用完成；同一步撤销）。 */
function linkPickConfirm() {
  const pick = state.linkPick;
  if (!pick || !state.doc) return;
  const panel = $('nearPanel');
  const select = panel ? panel.querySelector('.lp-select') : null;
  const name = String((select && select.value) || pick.pending || (pick.lastPick && pick.lastPick.name) || '').trim();
  if (!name) { toast('先选一个名称', 'bad'); return; }
  const design = findMonsterDesign(state.doc, name);
  if (!design) { toast('找不到这条怪物设计', 'bad'); return; }
  snapshot();
  const out = linkMarkerToDesign(state.doc, pick.markerId, name);
  if (!out.ok) {
    state.history.pop();
    toast(out.error === 'NOT_MONSTER' ? '这个点不是六档投放点，不能关联设计' : '关联失败', 'bad');
    return;
  }
  state.dirty = true;
  const tier = MONSTER_TIERS.includes(design.tier) ? design.tier : '';
  linkPickRemember({ tier, name });
  state.linkPick = null;
  commitEdit();
  renderAll();
  toast(`已关联「${name}」`, 'ok');
}


function renderSide() {
  finishInlineFieldEdit();
  $('sidePanel').innerHTML = sideHtml(sideCtx());
}

// ---------- 出现方式 / 近旁名称：连续输入自动保存，结束输入时入候选 ----------
let inlineFieldEdit = null;
let nearPanelDragHidden = false;
let nearPanelRaf = 0;
let nearPanelHtmlSig = '';

function inlineTargetInfo(el) {
  if (!el || !state.doc || !state.model) return null;
  let markerId = el.dataset ? (el.dataset.inlineMarker || '') : '';
  let field = el.dataset ? (el.dataset.inlineField || '') : '';
  if (!markerId && el.dataset && el.dataset.action === 'set-marker-field' && el.dataset.field === 'ref'
    && state.selection && state.selection.type === 'marker') {
    markerId = state.selection.id;
    field = 'ref';
  }
  if (!markerId || !['ref', 'summonMethod'].includes(field)) return null;
  const marker = rawMarkerById(markerId);
  if (!marker) return null;
  if (field === 'summonMethod' && !isTriggerSummon(marker)) return null;
  return { markerId, field };
}

function syncInlineFieldControls(markerId, field, raw) {
  for (const el of document.querySelectorAll('[data-inline-field]')) {
    if (!el.dataset || el.dataset.inlineField !== field || el.dataset.inlineMarker !== markerId) continue;
    if (el === document.activeElement) continue;
    if ('value' in el) el.value = raw;
  }
  if (field === 'ref') {
    const title = $('nearPanelName');
    if (title) title.textContent = String(raw || '').trim() || '未命名';
    const head = document.querySelector('#nearPanel .near-head b');
    if (head) head.textContent = String(raw || '').trim() || '未命名';
  }
}

function applyInlineFieldInput(el) {
  const info = inlineTargetInfo(el);
  if (!info) return false;
  if (inlineFieldEdit && (inlineFieldEdit.markerId !== info.markerId || inlineFieldEdit.field !== info.field)) {
    finishInlineFieldEdit();
  }
  if (!inlineFieldEdit) {
    const before = JSON.stringify(state.doc);
    snapshot();
    inlineFieldEdit = {
      markerId: info.markerId, field: info.field, before, wasDirty: Boolean(state.dirty),
    };
  }
  const raw = String(el.value == null ? '' : el.value);
  const out = setMarkerField(state.doc, info.markerId, info.field, raw);
  if (!out.ok) {
    toast(out.reason || '这个字段改不了', 'bad');
    return false;
  }
  state.dirty = true;
  rebuild();
  renderTopbar();
  if (view2d) view2d.setModel(state.model, state.selection);
  refresh3dAfterRebuild({ keepCamera: true });
  syncInlineFieldControls(info.markerId, info.field, raw);
  positionNearPanel();
  return true;
}

/** 结束一次连续输入：把出现方式的完整非空句子加入本关候选，并把整次输入收成一步撤销。 */
function finishInlineFieldEdit() {
  if (!inlineFieldEdit) return false;
  const edit = inlineFieldEdit;
  inlineFieldEdit = null;
  if (edit.field === 'summonMethod') {
    const marker = rawMarkerById(edit.markerId);
    if (marker && isTriggerSummon(marker) && typeof marker.summonMethod === 'string' && marker.summonMethod.trim()) {
      addSummonMethodOption(state.doc, marker.summonMethod);
    }
  }
  const changed = JSON.stringify(state.doc) !== edit.before;
  if (!changed) {
    const top = state.history[state.history.length - 1];
    if (top && top.doc === edit.before) state.history.pop();
    state.dirty = edit.wasDirty;
    renderTopbar();
  }
  closeSummonMenus();
  return changed;
}

function closeSummonMenus() {
  for (const menu of document.querySelectorAll('.summon-method-menu')) menu.classList.add('hidden');
  for (const arrow of document.querySelectorAll('.summon-method-arrow')) arrow.setAttribute('aria-expanded', 'false');
}

function toggleSummonMenu(control) {
  const menu = control && control.querySelector('.summon-method-menu');
  if (!menu) return;
  const opening = menu.classList.contains('hidden');
  closeSummonMenus();
  if (!opening) return;
  menu.innerHTML = summonMethodRowsHtml(sideCtx());
  menu.classList.remove('hidden');
  menu.classList.remove('up');
  const host = menu.closest('.stage-host') || $('sidePanel');
  const hostRect = host ? host.getBoundingClientRect() : null;
  const menuRect = menu.getBoundingClientRect();
  if (hostRect && menuRect.bottom > hostRect.bottom - 8) menu.classList.add('up');
  const arrow = control.querySelector('.summon-method-arrow');
  if (arrow) arrow.setAttribute('aria-expanded', 'true');
}

/**
 * 近旁快捷面板的当前对象：只认单选（用户编组按一个对象算）。
 * 排除：剔除、旧式普通构件（无工具）、机关摆放、路线线段、区域。
 */
function nearPanelTarget() {
  if (!state.doc || !state.model) return null;
  // 刚放下的六档投放点：先出两级选择面板（类型 → 名称），选完再回到普通近旁面板。
  if (state.linkPick && state.linkPick.markerId) {
    const pickMarker = rawMarkerById(state.linkPick.markerId);
    if (pickMarker && pickMarker.kind === 'encounter' && !isTriggerSummon(pickMarker)) {
      return { type: 'link-pick', id: pickMarker.id, entity: pickMarker };
    }
    state.linkPick = null;
  }
  if (!state.selection) return null;
  const sel = state.selection;
  if (sel.type === 'ugroup') {
    const group = groupById(state.doc, sel.id);
    return group ? { type: 'ugroup', id: group.id, entity: group } : null;
  }
  if ((state.selected || []).length !== 1) return null;
  if (sel.type === 'marker') {
    const marker = rawMarkerById(sel.id);
    return marker ? { type: 'marker', id: marker.id, entity: marker } : null;
  }
  if (sel.type === 'shape') {
    const shape = (((state.doc.birdseye || {}).shapes) || []).find((item) => item && item.id === sel.id) || null;
    const tool = shape && shape.tool ? findTool(state.doc, shape.tool) : null;
    if (!tool || tool.type === 'cut') return null;
    return { type: 'tool', id: tool.id, tool, shape };
  }
  if (sel.type === 'water') {
    const body = (((state.doc || {}).waterBodies) || []).find((item) => item && item.id === sel.id) || null;
    return body ? { type: 'water', id: body.id, entity: body } : null;
  }
  if (sel.type === 'trigger-zone') {
    const zone = (((state.doc || {}).triggerZones) || []).find((item) => item && item.id === sel.id) || null;
    return zone ? { type: 'trigger-zone', id: zone.id, entity: zone } : null;
  }
  if (sel.type === 'guide') {
    const guide = findGuide(state.doc, sel.id);
    return guide ? { type: 'guide', id: guide.id, entity: guide } : null;
  }
  if (sel.type === 'route-node') {
    const node = findRouteNode(state.doc, sel.id);
    return node ? { type: 'route-node', id: String(node.id || sel.id), entity: node } : null;
  }
  return null;
}

/** 量尺 / 放置 / 连线 / 选点类模式：当前模式优先，近旁面板先不出现。 */
function nearPanelSuppressed() {
  return Boolean(state.measure.on || state.tool
    || (state.routeTool && state.routeTool.mode)
    || state.guideNodePick || state.guideChildPick || state.patrolPicking
    || (state.summonAssignIds && state.summonAssignIds.length));
}

/** 近旁面板的锚点（选中对象在视口里的中心与视觉半径，像素）；算不出返回 null。 */
function nearPanelAnchor(target) {
  if (!target) return null;
  const view = state.view;
  if (target.type === 'marker' || target.type === 'link-pick') {
    const marker = target.entity || {};
    if (view === '2d' && view2d) return view2d.markerScreenAnchor(marker.id);
    if (view === '3d' && view3d) {
      if (isMonsterMarker(marker) || isTriggerSummon(marker)) return view3d.markerScreenAnchor(marker.id);
      const pos = Array.isArray(marker.pos) ? marker.pos : null;
      if (!pos) return null;
      const modelMarker = (state.model.markers || []).find((item) => item && item.id === marker.id) || null;
      if (state.levelFilter >= 0 && modelMarker && Number.isInteger(modelMarker.levelIndex)
        && modelMarker.levelIndex !== state.levelFilter) return null;
      const p = view3d.projectPoint([Number(pos[0]) || 0, Number(pos[1]) || 0, (Number(pos[2]) || 0) + 0.5]);
      return p ? { x: p[0], y: p[1], r: 22 } : null;
    }
    return null;
  }
  let box = null;
  let center = null;
  if (target.type === 'tool') {
    const modelShape = (state.model.shapes || []).find((item) => item && item.id === target.shape.id) || null;
    if (state.levelFilter >= 0 && modelShape && Number.isInteger(modelShape.levelIndex)
      && modelShape.levelIndex !== state.levelFilter) return null;
    box = toolUnion(state.doc, target.tool.id);
  } else if (target.type === 'ugroup') {
    for (const member of (target.entity.members || [])) {
      let b = null;
      if (member.type === 'shape') {
        const shape = (((state.doc.birdseye || {}).shapes) || []).find((item) => item && item.id === member.id) || null;
        if (shape && shape.tool) b = toolUnion(state.doc, shape.tool);
        else b = refAabb(state.doc, member);
      } else if (member.type === 'group') {
        const tid = toolIdFromGroup(member.id);
        b = tid ? toolUnion(state.doc, tid) : refAabb(state.doc, { type: 'group', id: member.id });
      } else {
        b = refAabb(state.doc, member);
      }
      if (b) box = box ? unionAabb([box, b]) : b.slice();
    }
  } else if (target.type === 'route-node') {
    const node = target.entity || {};
    center = [Number(node.x) || 0, Number(node.y) || 0, (Number(node.z) || 0) + 0.2];
  } else {
    box = refAabb(state.doc, { type: target.type, id: target.id });
  }
  if (!center && box) center = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2];
  if (!center || !center.every(Number.isFinite)) return null;
  if (view === '2d' && view2d) {
    const p = view2d.project(center[0], center[1]);
    return p ? { x: p[0], y: p[1], r: 18 } : null;
  }
  if (view === '3d' && view3d) {
    const p = view3d.projectPoint(center);
    return p ? { x: p[0], y: p[1], r: 24 } : null;
  }
  return null;
}

/** 2D 选中物在屏幕上的外框（投影四个角）；用于给拖拽手柄 / 旋转手柄留位。 */
function nearPanel2dSelectionRect(target) {
  if (!view2d || !target) return null;
  let box = null;
  if (target.type === 'tool') box = toolUnion(state.doc, target.tool.id);
  else if (target.type === 'water') box = refAabb(state.doc, { type: 'water', id: target.id });
  else if (target.type === 'ugroup') {
    for (const member of (target.entity.members || [])) {
      let b = null;
      if (member.type === 'shape') {
        const shape = (((state.doc.birdseye || {}).shapes) || []).find((item) => item && item.id === member.id) || null;
        if (shape && shape.tool) b = toolUnion(state.doc, shape.tool);
        else b = refAabb(state.doc, member);
      } else if (member.type === 'group') {
        const tid = toolIdFromGroup(member.id);
        b = tid ? toolUnion(state.doc, tid) : refAabb(state.doc, { type: 'group', id: member.id });
      } else {
        b = refAabb(state.doc, member);
      }
      if (b) box = box ? unionAabb([box, b]) : b.slice();
    }
  }
  if (!box) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [x, y] of [[box[0], box[2]], [box[1], box[2]], [box[1], box[3]], [box[0], box[3]]]) {
    const p = view2d.project(x, y);
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    left = Math.min(left, p[0]);
    right = Math.max(right, p[0]);
    top = Math.min(top, p[1]);
    bottom = Math.max(bottom, p[1]);
  }
  return [left, top, right, bottom].every(Number.isFinite) ? { left, top, right, bottom } : null;
}

/** 用户编组在 3D 里的手柄中心：和画布手柄同一口径（最后点选、且有包围盒的那一件）。 */
function nearPanelGizmoCenter3d() {
  if (!view3d) return null;
  const list = state.selected || [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const ref = list[i];
    let box = null;
    if (ref.type === 'shape') {
      const shape = (((state.doc.birdseye || {}).shapes) || []).find((item) => item && item.id === ref.id) || null;
      if (shape) {
        if (shape.tool) box = toolUnion(state.doc, shape.tool);
        else if (shape.group) box = refAabb(state.doc, { type: 'group', id: shape.group });
        else box = shape.aabb;
      }
    } else if (ref.type === 'group') {
      const tid = toolIdFromGroup(ref.id);
      box = tid ? toolUnion(state.doc, tid) : refAabb(state.doc, { type: 'group', id: ref.id });
    } else if (ref.type === 'water') {
      box = refAabb(state.doc, ref);
    }
    if (!box) continue;
    const p = view3d.projectPoint([
      (box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2,
    ]);
    if (p) return { x: p[0], y: p[1] };
  }
  return null;
}

/** 面板要避开的安全范围：3D 手柄圈 / 2D 选中手柄；再往外才是面板。 */
function nearPanelControlZone(target, anchor) {
  if (state.view === '3d') {
    const marker = target.type === 'marker' || target.type === 'link-pick' ? target.entity : null;
    const gizmo = target.type === 'tool' || target.type === 'water' || target.type === 'ugroup'
      || (marker && (isMonsterMarker(marker) || isTriggerSummon(marker)));
    if (gizmo) {
      let cx = anchor.x;
      let cy = anchor.y;
      if (target.type === 'ugroup') {
        const c = nearPanelGizmoCenter3d();
        if (c) { cx = c.x; cy = c.y; }
      }
      const half = 110;
      return { l: cx - half, t: cy - half, r: cx + half, b: cy + half, gap: 84 };
    }
    const half = Math.max(18, Number(anchor.r) || 18);
    return { l: anchor.x - half, t: anchor.y - half, r: anchor.x + half, b: anchor.y + half, gap: 40 };
  }
  if (target.type === 'tool' || target.type === 'water' || target.type === 'ugroup') {
    const rect = nearPanel2dSelectionRect(target);
    if (rect) {
      const pad = 26;
      return { l: rect.left - pad, t: rect.top - pad, r: rect.right + pad, b: rect.bottom + pad, gap: 36 };
    }
  }
  const half = Math.max(18, Number(anchor.r) || 18) + 10;
  return { l: anchor.x - half, t: anchor.y - half, r: anchor.x + half, b: anchor.y + half, gap: 32 };
}

function hideNearPanel() {
  const panel = $('nearPanel');
  const link = $('nearPanelLink');
  if (panel) panel.classList.add('hidden');
  if (link) link.classList.add('hidden');
  if (nearPanelRaf) { cancelAnimationFrame(nearPanelRaf); nearPanelRaf = 0; }
}

function positionNearPanel() {
  const panel = $('nearPanel');
  const link = $('nearPanelLink');
  const line = $('nearPanelLinkLine');
  const target = nearPanelTarget();
  if (!panel || !link || !line || !target || panel.classList.contains('hidden')) return;
  if (nearPanelSuppressed()) { hideNearPanel(); return; }
  const anchor = nearPanelAnchor(target);
  const host = panel.parentElement;
  if (!anchor || !host) { hideNearPanel(); return; }
  const hostW = host.clientWidth;
  const hostH = host.clientHeight;
  if (!(hostW > 10) || !(hostH > 10)) { hideNearPanel(); return; }
  if (anchor.x < -48 || anchor.y < -48 || anchor.x > hostW + 48 || anchor.y > hostH + 48) {
    hideNearPanel();
    return;
  }
  const w = panel.offsetWidth || 300;
  const h = panel.offsetHeight || 200;
  const zone = nearPanelControlZone(target, anchor);
  const placed = nearPanelPlacement(hostW, hostH, w, h, anchor, zone);
  const left = placed.left;
  const top = placed.top;
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  const lx = Math.max(left, Math.min(left + w, anchor.x));
  const ly = Math.max(top, Math.min(top + h, anchor.y));
  line.setAttribute('x1', anchor.x.toFixed(1));
  line.setAttribute('y1', anchor.y.toFixed(1));
  line.setAttribute('x2', lx.toFixed(1));
  line.setAttribute('y2', ly.toFixed(1));
  link.classList.remove('hidden');
}

function nearPanelFrame() {
  nearPanelRaf = 0;
  const panel = $('nearPanel');
  if (!panel || panel.classList.contains('hidden')) return;
  positionNearPanel();
  nearPanelRaf = requestAnimationFrame(nearPanelFrame);
}

function startNearPanelLoop() {
  if (nearPanelRaf) return;
  nearPanelRaf = requestAnimationFrame(nearPanelFrame);
}

function renderNearPanel() {
  const panel = $('nearPanel');
  if (!panel) return;
  const target = nearPanelTarget();
  if (nearPanelDragHidden || !target || nearPanelSuppressed() || currentMode() !== 'whitebox'
    || (state.view !== '2d' && state.view !== '3d')) {
    nearPanelHtmlSig = '';
    hideNearPanel();
    return;
  }
  const html = nearPanelHtml(sideCtx(), target);
  if (!html) {
    nearPanelHtmlSig = '';
    hideNearPanel();
    return;
  }
  const sig = target.type + ':' + target.id + '|' + html;
  if (nearPanelHtmlSig !== sig) {
    panel.innerHTML = html;
    nearPanelHtmlSig = sig;
  }
  panel.classList.remove('hidden');
  const link = $('nearPanelLink');
  if (link) link.classList.remove('hidden');
  // 两级选择面板的搜索框：边打字边过滤后把焦点与光标还回去。
  if (state.linkPick && state.linkPick.focusSearch) {
    state.linkPick.focusSearch = false;
    const input = panel.querySelector('.lp-search');
    if (input) { input.focus(); const end = String(input.value || '').length; try { input.setSelectionRange(end, end); } catch { /* 忽略 */ } }
  }
  positionNearPanel();
  startNearPanelLoop();
}

function hideNearPanelForDrag() {
  if (nearPanelDragHidden) return;
  nearPanelDragHidden = true;
  closeSummonMenus();
  hideNearPanel();
}

function showNearPanelAfterDrag() {
  if (!nearPanelDragHidden) return;
  nearPanelDragHidden = false;
  renderNearPanel();
}

function onSummonMethodAction(btn) {
  if (!btn || !state.doc) return;
  const control = btn.closest('[data-summon-method]');
  if (!control) return;
  const markerId = control.dataset.marker || '';
  const action = btn.dataset.smAction || '';
  if (action === 'toggle') {
    toggleSummonMenu(control);
    return;
  }
  if (action === 'pick') {
    finishInlineFieldEdit();
    const before = JSON.stringify(state.doc);
    snapshot();
    const out = setMarkerField(state.doc, markerId, 'summonMethod', btn.dataset.text || '');
    if (!out.ok) {
      state.history.pop();
      toast(out.reason || '出现方式写不了', 'bad');
      return;
    }
    if (JSON.stringify(state.doc) === before) {
      state.history.pop();
      closeSummonMenus();
      return;
    }
    state.dirty = true;
    commitEdit();
    renderAll();
    return;
  }
  if (action === 'delete') {
    finishInlineFieldEdit();
    const before = JSON.stringify(state.doc);
    snapshot();
    const out = removeSummonMethodOption(state.doc, btn.dataset.text || '');
    if (!out.ok) {
      state.history.pop();
      toast(out.reason || '候选删不了', 'bad');
      return;
    }
    if (JSON.stringify(state.doc) === before) {
      state.history.pop();
      closeSummonMenus();
      return;
    }
    state.dirty = true;
    commitEdit();
    renderAll();
    toast('已从本关出现方式候选中移除；已经填好的文字不变', 'ok');
  }
}

function applyNearSelectChange(el) {
  if (!el || !state.doc) return false;
  const markerId = el.dataset.nearMarker || '';
  const field = el.dataset.nearField || '';
  if (!markerId || !field) return false;
  finishInlineFieldEdit();
  const before = JSON.stringify(state.doc);
  snapshot();
  const out = setMarkerField(state.doc, markerId, field, String(el.value == null ? '' : el.value));
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '这个字段改不了', 'bad');
    renderSide();
    return false;
  }
  if (JSON.stringify(state.doc) === before) {
    state.history.pop();
    return false;
  }
  state.dirty = true;
  commitEdit();
  renderAll();
  return true;
}

/**
 * 打开右栏「引擎」页（PLAN §10.3.1）：不针对某一件构件，所以不需要先选中东西。
 * 第一次打开自动跑前置检查 + 回读报告，避免面板一片空白。
 */
function openEnginePanel() {
  if (!api) { toast('引擎构建只在桌面版可用', 'bad'); return; }
  if (!state.model || !state.doc) { toast('先打开一份关卡', 'bad'); return; }
  state.sideTab = 'build';
  state.sideOpen = true;
  applyLayout();
  renderSideHead();
  renderSide();
  renderViewbar();
  // 每次打开都重跑前置检查 + 回读报告：工程可能被外部改过、报告也可能是上次跑剩下的。
  checkUe();
  readUeReports();
}

function renderIssues() {
  const ctx = { model: state.model || { counts: { P0: 0, P1: 0, P2: 0 }, issues: [] }, validation: state.validation };
  const text = issueBarText(ctx);
  $('cP0').textContent = text.P0;
  $('cP1').textContent = text.P1;
  $('cP2').textContent = text.P2;
  $('issueSummary').textContent = text.summary;
  $('issueList').innerHTML = issueListHtml(ctx);
  if (state.model) {
    $('countReadout').textContent = `区域 ${state.model.areas.length} · 构件 ${state.model.shapes.length} · 标记 ${state.model.markers.length}`;
  } else {
    $('countReadout').textContent = '';
  }
}

// ---------- 命令面板 ----------
function paletteItemsNow() {
  return paletteItems({ model: state.model });
}

function renderPalette() {
  const host = $('palette');
  host.classList.toggle('hidden', !state.palette.open);
  if (!state.palette.open) return;
  const items = filterPalette(paletteItemsNow(), state.palette.query);
  state.palette.items = items;
  if (state.palette.index >= items.length) state.palette.index = Math.max(0, items.length - 1);
  $('paletteList').innerHTML = items.length
    ? items.map((item, index) => `<div class="palette-item${index === state.palette.index ? ' active' : ''}" data-index="${index}">
        <span class="p-kind">${escapeHtml(PALETTE_KIND[item.kind] || item.kind)}</span>
        <span class="p-label">${escapeHtml(item.label)}</span>
        <span class="p-hint">${escapeHtml(item.hint || '')}</span>
      </div>`).join('')
    : '<div class="palette-empty">没有匹配项</div>';
  $('paletteCount').textContent = `${items.length} 项`;
  const activeEl = $('paletteList').querySelector('.palette-item.active');
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
}

function openPalette() {
  state.palette = { open: true, query: '', index: 0, items: [] };
  $('paletteInput').value = '';
  renderPalette();
  setTimeout(() => { const input = $('paletteInput'); if (input) input.focus(); }, 0);
}

function closePalette() {
  state.palette.open = false;
  state.palette.items = [];
  renderPalette();
}

function runPalette(index) {
  const item = (state.palette.items || [])[index];
  if (!item) return;
  closePalette();
  if (item.kind === 'stage') { setStage(item.value); return; }
  if (item.kind === 'ref') { focusRef({ type: item.refType, id: item.value }); return; }
  switch (item.run) {
    case 'open-project': openProject(); break;
    case 'open-file': openFile(); break;
    case 'save': save(); break;
    case 'validate': validateNow(); break;
    case 'engine': openEnginePanel(); break;
    case 'rebuild-geometry': rebuildToolGeometry(); break;
    case 'help': openHelp(); break;
    case 'color-settings': openColorSettings(); break;
    case 'sunlight-settings': openSunlightSettings(); break;
    case 'creation-defaults': openCreationDefaults(); break;
    case 'font-settings': openFontSettings(); break;
    case 'theme-dark': applyTheme('dark'); break;
    case 'theme-light': applyTheme('light'); break;
    case 'view-2d': setView('2d'); break;
    case 'view-3d': setView('3d'); break;
    case 'view-figure': setView('figure'); break;
    case 'view-doc': setView('doc'); break;
    default: break;
  }
}

// ---------- 编辑 ----------
/**
 * 重建全部工具几何：按 `birdseye.tools[]` 的参数把 `shapes[]` 重算一遍。
 * 存量 shapes 是派生几何，参数没变时重算就是同一份；几何口径更新（比如坡道墙改竖直墙）后
 * 用它把已保存的关卡刷成新口径。整次重建算一步撤销。
 */
function rebuildToolGeometry() {
  if (!state.doc) { toast('先打开关卡', 'bad'); return; }
  const before = state.model ? state.model.shapes.length : 0;
  snapshot();
  materializeAll(state.doc);
  commitEdit();
  renderAll();
  const after = state.model ? state.model.shapes.length : 0;
  toast(`已按工具参数重建几何：构件 ${before} → ${after} 件（可撤销）`, 'ok');
}

function snapshot() {
  // 快照也会在「只点一下选中」时先拍（例如 pointerdown），此时还不算场景编辑：
  // 不在这里停巡逻预览。真正改几何的 apply*、所有落定后的 commitEdit、undo / redo 都会停。
  if (!state.doc) return;
  state.history.push({
    doc: JSON.stringify(state.doc),
    selection: state.selection,
    selected: state.selected.map((ref) => ({ type: ref.type, id: ref.id })),
  });
  if (state.history.length > 50) state.history.shift();
  state.future.length = 0;
}

/** 开始一次拖动 / 缩放：快照 + 整体控件记下原始几何（连续拖手柄不重复缩放）。 */
function beginGroupEdit(hit) {
  snapshot();
  groupDragBase = null;
  multiDrag = null;
  if (!state.doc || !hit) return;
  if (hit.type === 'path') return;
  // 多选拖动：拖的是选中集合里的任意一件 → 整组单位一起平移。
  if (state.selected.length > 1 && beginMultiDrag(hit)) return;
  if (hit.type !== 'group') return;
  const toolId = toolIdFromGroup(hit.id);
  if (toolId) {
    const union = toolUnion(state.doc, toolId);
    if (union) groupDragBase = { kind: 'tool', id: hit.id, toolId, union };
    return;
  }
  const union = groupAabb(state.doc, hit.id);
  const members = groupMembers(state.doc, hit.id).map((shape) => ({ id: shape.id, aabb: shape.aabb.slice() }));
  if (union && members.length) groupDragBase = { id: hit.id, union, members };
}

/** 这一件是不是已经在多选集合里（按「单位」比：同一间房的任一块墙都算）。 */
function isRefInSelection(ref) {
  if (!ref || !state.model || state.selected.length <= 1) return false;
  const shapes = state.model.shapes || [];
  const hitShape = ref.type === 'shape'
    ? shapes.find((item) => item.id === ref.id)
    : (ref.type === 'group' ? shapes.find((item) => item.group === ref.id) : null);
  const unit = ref.type === 'group'
    ? { type: 'group', id: ref.id }
    : (hitShape && hitShape.group ? { type: 'group', id: hitShape.group } : ref);
  return mergeToUnits(shapes, state.selected).some((item) => sameRef(item, unit));
}

/** 多选拖动起点：把选中集合折成「单位」（同组构件算一件）并记下每件当时的包围盒。
 *  拖动过程中用「拖动那件的位移」推所有单位，重复调用不会累积误差。 */
function beginMultiDrag(ref) {
  if (!state.doc || !state.model || state.selected.length <= 1) return false;
  const shapes = state.model.shapes || [];
  // 视图给的 ref 可能是 group（工具整组），也可能是不带 tool 的裸构件；统一折成「单位」再比。
  const hitShape = ref && ref.type === 'shape'
    ? shapes.find((item) => item.id === ref.id)
    : (ref && ref.type === 'group' ? shapes.find((item) => item.group === ref.id) : null);
  const hitUnit = ref && ref.type === 'group'
    ? { type: 'group', id: ref.id }
    : (hitShape && hitShape.group ? { type: 'group', id: hitShape.group } : ref);
  if (!hitUnit) return false;
  const units = mergeToUnits(shapes, state.selected)
    .filter((unit) => unit.type === 'group' || unit.type === 'shape' || unit.type === 'marker')
    .map((unit) => ({ ref: unit, aabb: refAabb(state.doc, unit) }))
    .filter((item) => item.aabb);
  if (units.length < 2) return false;
  if (!units.some((item) => sameRef(item.ref, hitUnit))) return false;
  const base = refAabb(state.doc, hitUnit) || refAabb(state.doc, ref);
  if (!base) return false;
  multiDrag = { ref: hitUnit, altRef: ref, base: base.slice(), applied: [0, 0], units };
  return true;
}

// ---------- 旋转（2026-12-13）：2D 框角外侧拖转，鼠标旁浮出角度框 ----------

/** 选中集合 → 要转的工具 id + 没有工具的裸构件（按世界包围盒转成 obb）。 */
function rotationSelectionTargets() {
  const toolIds = [];
  const bare = [];
  const seenTools = new Set();
  const seenBare = new Set();
  const addTool = (id) => {
    if (!id || seenTools.has(id)) return;
    seenTools.add(id);
    toolIds.push(id);
  };
  const addShape = (shape) => {
    if (!shape) return;
    if (shape.tool) { addTool(shape.tool); return; }
    if (seenBare.has(shape.id)) return;
    seenBare.add(shape.id);
    bare.push({
      id: shape.id,
      aabb: shape.aabb.slice(),
      obb: shape.obb ? JSON.parse(JSON.stringify(shape.obb)) : null,
    });
  };
  const shapes = (state.model && state.model.shapes) || [];
  const refs = state.selected.length ? state.selected : (state.selection ? [state.selection] : []);
  for (const ref of refs) {
    if (!ref) continue;
    if (ref.type === 'shape') addShape(shapes.find((item) => item.id === ref.id));
    else if (ref.type === 'group') {
      const toolId = toolIdFromGroup(ref.id);
      if (toolId) addTool(toolId);
      else for (const member of shapes.filter((item) => item.group === ref.id)) addShape(member);
    }
  }
  return { toolIds, bare };
}

function bareRotationPivot(bare) {
  const boxes = bare.map((item) => item.aabb).filter(Boolean);
  if (!boxes.length) return null;
  const union = boxes.reduce((acc, box) => (acc ? unionAabb([acc, box]) : box.slice()), null);
  return [(union[0] + union[1]) / 2, (union[2] + union[3]) / 2];
}

function aabbToBaseObb(aabb) {
  return {
    center: [(aabb[0] + aabb[1]) / 2, (aabb[2] + aabb[3]) / 2, (aabb[4] + aabb[5]) / 2],
    size: [aabb[1] - aabb[0], aabb[3] - aabb[2], aabb[5] - aabb[4]],
    yaw: 0,
    pitch: 0,
  };
}

/** 开始旋转：一次快照（Esc 取消就整份还原），记下基准（每帧从基准重算，不累积误差）。
 *  内容标记（ref.type === 'marker'）：只转这一颗，绕它自己的位置；写 facing / npc_facing / cam_facing。 */
function beginRotation(ref) {
  if (!state.doc || !state.model) return null;
  if (ref && ref.type === 'marker') {
    const list = ((state.doc.birdseye || {}).markers) || [];
    const marker = list.find((item) => item && item.id === ref.id) || null;
    const base = marker ? markerRotationOf(marker) : null;
    if (!marker || base == null) {
      toast('这个内容不能旋转角度', 'bad');
      return null;
    }
    const pos = Array.isArray(marker.pos) ? marker.pos.map(Number) : null;
    if (!pos || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) return null;
    snapshot();
    rotationEdit = { markerId: marker.id, markerBase: base, pivot: [pos[0], pos[1]] };
    return { pivot: rotationEdit.pivot };
  }
  const targets = rotationSelectionTargets();
  if (!targets.toolIds.length && !targets.bare.length) return null;
  snapshot();
  const basis = targets.toolIds.length ? captureRotation(state.doc, targets.toolIds) : null;
  const toolsOk = Boolean(basis && basis.ok);
  const pivot = toolsOk ? basis.pivot : bareRotationPivot(targets.bare);
  if (!pivot) {
    state.history.pop();
    toast('这批构件不能旋转（挂墙的门窗请连同它所在的墙一起转）', 'bad');
    return null;
  }
  rotationEdit = {
    basis: toolsOk ? basis : null,
    bare: targets.bare,
    pivot,
    tools: toolsOk ? targets.toolIds : [],
  };
  return { pivot };
}

/** 把没有工具的裸构件绕同一个中心转成 obb（2D / 3D / 导出都认 obb）。 */
function rotateBareShapes(bare, pivot, deg) {
  if (!bare || !bare.length) return;
  const shapes = ((state.doc && state.doc.birdseye) || {}).shapes || [];
  for (const item of bare) {
    const shape = shapes.find((entry) => entry.id === item.id);
    if (!shape) continue;
    const base = item.obb || (item.aabb ? aabbToBaseObb(item.aabb) : null);
    if (!base) continue;
    const [cx, cy] = rotatePoint([base.center[0], base.center[1]], pivot, deg);
    const obb = makeObb({
      center: [cx, cy, base.center[2]],
      size: base.size,
      yaw: normDeg(Number(base.yaw) + deg),
      pitch: Number(base.pitch) || 0,
    });
    if (!obb) continue;
    shape.obb = obb;
    shape.aabb = obbAabb(obb);
    shape.rot = 0;
  }
}

/** 旋转预览：按基准转到 deg 度（绝对角度）。 */
function rotateSelectionBy(deg) {
  if (!rotationEdit || !state.doc) return;
  hideNearPanelForDrag();
  stopPatrolPreview();
  if (rotationEdit.markerId) {
    const marker = (((state.doc.birdseye || {}).markers) || [])
      .find((item) => item && item.id === rotationEdit.markerId);
    if (!marker) return;
    if (setMarkerRotation(marker, rotationEdit.markerBase + deg) == null) return;
    state.dirty = true;
    rebuild();
    if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
    renderSide();
    renderIssues();
    renderTopbar();
    return;
  }
  let changed = false;
  if (rotationEdit.basis) {
    const out = applyRotation(state.doc, rotationEdit.basis, deg);
    if (!out.ok) return;
    changed = true;
  }
  if (rotationEdit.bare.length) {
    rotateBareShapes(rotationEdit.bare, rotationEdit.pivot, deg);
    changed = true;
  }
  if (!changed) return;
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
}

/** 取消旋转（Esc / 取消指针）：把快照整份还原，撤销栈同步弹掉这一步。 */
function restoreRotationSnapshot(opts = {}) {
  if (!state.history.length || !state.doc) return;
  const entry = state.history.pop();
  const current = state.doc;
  state.doc = JSON.parse(entry.doc);
  carrySaveState(state.doc, current);
  setFocusedSelection(entry.selection || null);
  state.selected = Array.isArray(entry.selected)
    ? entry.selected.map((ref) => ({ type: ref.type, id: ref.id }))
    : [];
  state.dirty = true;
  rebuild();
  refresh3dAfterRebuild(opts);
  renderAll();
  syncSelectionViews();
}

function cancelRotationEdit() {
  rotationEdit = null;
  restoreRotationSnapshot();
  showNearPanelAfterDrag();
}

// ---------- 装饰三轴旋转（3D 环，2026-12-13）----------
/** 3D 环转的那件装饰：单选、且是真装饰（圆柱 / 圆锥 / 立方体）。 */
function selectedDecorRotTarget() {
  if (!state.doc || !state.model) return null;
  if (state.selected.length > 1) return null;
  const ref = state.selection || state.selected[0] || null;
  if (!ref || ref.type !== 'shape') return null;
  const shape = (state.model.shapes || []).find((item) => item.id === ref.id);
  if (!shape || !shape.tool) return null;
  const tool = findTool(state.doc, shape.tool);
  const angles = tool ? decorRotationAngles(state.doc, tool.id) : null;
  return angles ? { tool, angles } : null;
}

/** 一次环拖动 = 一步撤销：开始只快照一次。 */
function beginDecorRotation(axis) {
  const target = selectedDecorRotTarget();
  if (!target) return false;
  snapshot();
  decorRotateEdit = { toolId: target.tool.id, axis, base: target.angles };
  return { axis, angles: target.angles };
}

/** 按基准角度 + 本次拖动量写回；物化时按最低点落回承托面。 */
function applyDecorRotation(axis, delta) {
  if (!decorRotateEdit || !state.doc) return;
  stopPatrolPreview();
  const base = Number(decorRotateEdit.base[axis]) || 0;
  const out = setDecorAngle(state.doc, decorRotateEdit.toolId, axis, base + delta);
  if (!out.ok) return;
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
  refresh3dAfterRebuild({ keepCamera: true });
  renderSelectionHeight();
}

/** 松手提交：这一次拖动只留前面那一步快照。 */
function endDecorRotation() {
  if (!decorRotateEdit) return;
  decorRotateEdit = null;
  commitEdit({ keepCamera: true });
}

/** Esc / 取消指针：整份还原到拖动前。 */
function cancelDecorRotation() {
  if (!decorRotateEdit) return;
  decorRotateEdit = null;
  restoreRotationSnapshot({ keepCamera: true });
}


/** 转过角度的房间 / 平台 / 立方体：8 个手柄按自身方向改尺寸。 */
function applyPlanGeometry(ref, plan) {
  if (!state.doc || !ref || !plan) return;
  stopPatrolPreview();
  let toolId = '';
  if (ref.type === 'group') toolId = toolIdFromGroup(ref.id);
  else if (ref.type === 'shape') {
    const shape = (state.model.shapes || []).find((item) => item.id === ref.id);
    toolId = (shape && shape.tool) || '';
  }
  if (!toolId) return;
  const out = resizeToolToPlan(state.doc, toolId, plan);
  if (!out.ok) return;
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
}

// ---------- 端点联通（2026-12-13，接 TASK-037）----------
/** 联通重算用的参数：楼层带（与 heightFitsBands 同一份 model.levels）。
 *  手动坡度不再保护端点 —— 用户拍板「连通优先，手动坡度让位」。 */
function endLinkOpts() {
  return { bands: (state.model && state.model.levels) || [] };
}

/** 全量重算：跟住每一端，必要时补 / 清锚；有改动就重算构件，保证画面与数据一致。 */
function runEndLink() {
  if (!state.doc) return { changed: false, results: [] };
  const out = followSpanEnds(state.doc, endLinkOpts());
  if (out.changed) materializeCorridorAffected(state.doc);
  return out;
}

/** 打开关卡时补一次联通关系（老关卡没有 endAnchor）：
 *  端点压在房间 / 平台上、高度也贴着地面才补；只改内存、不标 dirty（真正保存时才落盘）。 */
function linkSpanAnchorsOnLoad(doc) {
  if (!doc) return;
  const out = followSpanEnds(doc, { bands: [] });
  if (out.changed) materializeCorridorAffected(doc);
}

/** 新建折线构件以后：两端各连一次。
 *  点中的那件优先（force：例外地不要求「高度正好贴着地面」，只要 44° 够得着就接）；
 *  没点中的那一端交给 commitEdit 里的自动补链（落在房间上、高度也对得上才接）。 */
function linkNewSpan(doc, tool, payload) {
  if (!doc || !tool || !isSpanTool(tool)) return;
  const hosts = [payload && payload.startHost, payload && payload.endHost];
  for (const end of [0, 1]) {
    const hostId = hosts[end];
    if (hostId) forceLinkSpanEnd(doc, tool, end, hostId, endLinkOpts());
  }
}

/** 编辑重建后立刻刷新 3D：保住当前镜头（不重新适配），并记下这一次已经重建过 ——
 *  随后的 renderAll → renderStageHost 别再把它当成「换了模型」重来一遍（那是一次重新适配）。
 *  只在 3D 页签里生效：在 2D 里编辑时 3D 不重建，等真的切回去再按新模型适配。 */
function refresh3dAfterRebuild(opts) {
  if (!view3d || state.view !== '3d') return;
  view3d.setModel(state.model, state.selection, { keepCamera: true, ...opts });
  view3dModelRef = state.model;
}

/** 一次编辑落定。opts 只用于 3D：keepCamera 显式为 false 才重新适配镜头。
 *  默认保住当前镜头 —— 建工具 / 加构件 / 右栏改参数 / 删 / 复制 / 拆散 / 撤销都不该把视角弹回全景。
 *  想「保证新东西看得见」走 2D 的 view2d.reveal()（只补最小平移，不缩放），别再重新适配整关。 */
function commitEdit(opts) {
  // 统一收尾入口也关一次（幂等）：没走 snapshot 的直接编辑（拖手柄 / 旋转 / 路径编辑）同样停表。
  stopPatrolPreview();
  // 端点对齐挂在重建之前：与用户这次动作同一事务，一次撤销回到改动前。
  runEndLink();
  // 被关联的元素删掉后：自动从各条引导里拿掉，那条引导退回「待检查」（2026-12-19 拍板）。
  const prunedGuides = pruneStaleGuideLinks(state.doc);
  if (prunedGuides.changed) {
    const affected = [...new Set(prunedGuides.removed.map((item) => item.guideId))];
    toast(`关联的元素已被删除：已从 ${affected.length} 条引导里拿掉，并退回「待检查」`, 'bad');
  }
  state.dirty = true;
  rebuild();
  if (view3d && state.model) view3d.refreshPrototypes();
  renderTopbar();
  renderSide();
  renderIssues();
  renderRail();
  refresh3dAfterRebuild(opts);
  // 2D 顶部读数跟数据实时走：改地面高度 / 拖完手柄后不用等下一次整屏刷新。
  renderSelectionHeight();
  // 骨架模式的坡度 / 落点提醒跟着数据走：改完立刻重算（rebuild 里算的）。
  renderSkeletonWarn();
  // 山体提醒（3b-3a）：山体 / 目标一动就重算（rebuild 里算的）。
  renderMountainWarn();
}

/** 窄檐按檐板自身方向缩放（2D 挂墙檐板的斜手柄）：宽 / 挑出 / 沿墙位置一次写回。
 *  斜墙上不能走 resizeToolToAabb —— 轴对齐包围盒比檐板大一圈，会把檐板撑成方块。 */
function applyLedgePlan(ref, plan) {
  if (!state.doc || !ref || !plan) return;
  stopPatrolPreview();
  const toolId = toolIdFromGroup(ref.id);
  if (!toolId) return;
  clearWallQuick();
  const out = resizeLedgePlan(state.doc, toolId, plan);
  if (!out.ok) {
    if (out.reason) toast(out.reason, 'bad');
    return;
  }
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
}

/** 窗户横向缩放（2D 沿墙手柄）：宽 + 洞口中心一次写回（2026-12-12）。
 *  斜墙上不能走 resizeToolToAabb —— 轴对齐包围盒比洞口大一圈，会把窗撑成方块、
 *  还会把窗台板深度一起改掉。放不下（和邻窗挤住 / 墙太短）就这一帧不动。 */
function applyOpeningPlan(ref, plan) {
  if (!state.doc || !ref || !plan) return;
  stopPatrolPreview();
  const toolId = toolIdFromGroup(ref.id);
  if (!toolId) return;
  clearWallQuick();
  const out = resizeOpeningPlan(state.doc, toolId, plan);
  if (!out.ok) {
    if (out.reason) toast(out.reason, 'bad');
    return;
  }
  if (out.unchanged) return;
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
}

/** 剔除矩形改位置 / 宽高（3D 拉伸手柄、2D 沿墙手柄）：缺口实时跟着变。 */
function applyCutGeometry(ref, plan) {
  if (!state.doc || !ref || !plan) return;
  stopPatrolPreview();
  let toolId = '';
  if (ref.type === 'group') toolId = toolIdFromGroup(ref.id);
  else if (ref.type === 'shape') {
    const shape = (state.model.shapes || []).find((item) => item.id === ref.id);
    toolId = (shape && shape.tool) || '';
  }
  if (!toolId) return;
  clearWallQuick();
  const out = setCutGeometry(state.doc, toolId, plan);
  if (!out.ok) {
    if (out.reason) toast(out.reason, 'bad');
    return;
  }
  state.dirty = true;
  rebuild();
  if (state.view === '2d' && view2d) view2d.setModel(state.model, state.selection);
  refresh3dAfterRebuild({ keepCamera: true });
  renderSide();
  renderIssues();
  renderTopbar();
}

// ---------- 选中构件的轴向拖动（坐标轴 gizmo，PLAN §10.3.4） ----------
/** 一次轴拖 = 一步撤销；多选按单位整组沿同一条轴走。 */
let axisDrag = null;

/** 选中的单位（工具整件 / 裸构件 / 标记 / 节点）。 */
function axisDragUnits() {
  if (!state.doc || !state.model) return [];
  return mergeToUnits(state.model.shapes, state.selected)
    .filter((unit) => unit.type === 'group' || unit.type === 'shape' || unit.type === 'marker')
    .filter((unit) => refAabb(state.doc, unit));
}

/** 3D 轴拖用哪三根轴：世界模式 = 设计 X/Y/Z；自身模式 = 最后选中那件（焦点）的自身 X/Y/Z（UE 口径）。
 *  2D 仍是原来的平面世界轴；多选也只看焦点件的朝向（整组沿同一根世界方向一起走）。 */
function axisDragAxes() {
  const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (state.view !== '3d' || state.coordSpace !== 'local' || !state.doc || !state.selected.length) return identity;
  const unit = unitOfRef(state.selected[state.selected.length - 1]);
  let toolId = '';
  if (unit && unit.type === 'group') toolId = toolIdFromGroup(unit.id);
  else if (unit && unit.type === 'shape') {
    const shape = (state.model.shapes || []).find((item) => item.id === unit.id);
    if (shape) toolId = shape.tool || toolIdFromGroup(shape.group);
  }
  const axes = toolId ? toolLocalAxes(state.doc, toolId) : null;
  return axes && axes.length === 3 ? axes : identity;
}

/** 拖轴起点：一次快照（撤销一步回到拖之前）。没东西可动就拒绝，视图据此取消这次拖动。 */
function beginAxisDrag() {
  // 局部调整面板开着时，2D 的 X / Y 坐标轴拖的是当前这块选区的地面偏移（不是整间房）。
  const localTool = state.localFloor ? localAdjustSelectedTool() : null;
  const localCur = localTool ? localAdjustCurrent(localTool) : null;
  if (localCur && localCur.adj) {
    snapshot();
    axisDrag = {
      localAdjust: true, toolId: localTool.id, adjustId: localCur.adj.id,
      baseOffset: (Array.isArray(localCur.adj.offset) ? localCur.adj.offset : [0, 0, 0]).map(Number),
      applied: [0, 0, 0], moved: false, axes: axisDragAxes(),
    };
    hideNearPanelForDrag();
    return true;
  }
  const units = axisDragUnits();
  if (!units.length) return false;
  snapshot();
  axisDrag = { units, applied: [0, 0, 0], moved: false, axes: axisDragAxes() };
  hideNearPanelForDrag();
  return true;
}

/** 拖轴过程：只动一根轴（0 / 1 / 2 = 本地轴序号；世界模式下就是设计 X/Y/Z），按总位移增量落数据。 */
function applyAxisDrag(axis, total) {
  if (!axisDrag || !state.doc) return false;
  stopPatrolPreview();
  const index = axis === 1 ? 1 : (axis === 2 ? 2 : 0);
  const value = Number(total);
  if (!Number.isFinite(value)) return false;
  if (axisDrag.localAdjust) {
    const off = [...axisDrag.baseOffset];
    off[index] = Math.round(((Number(axisDrag.baseOffset[index]) || 0) + value) * 1000) / 1000;
    const out = setLocalAdjustment(state.doc, axisDrag.toolId, axisDrag.adjustId, { offset: off });
    if (!out.ok) { flashCenterMessage(out.reason || '这块局部调整移不了', 'bad'); return false; }
    axisDrag.applied[index] = value;
    axisDrag.moved = true;
    state.dirty = true;
    rebuild();
    renderTopbar();
    renderSide();
    renderIssues();
    if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
    refresh3dAfterRebuild({ keepCamera: true });
    return true;
  }
  const step = value - axisDrag.applied[index];
  if (Math.abs(step) < 1e-9) return true;
  const basis = (axisDrag.axes && axisDrag.axes[index]) || [index === 0 ? 1 : 0, index === 1 ? 1 : 0, index === 2 ? 1 : 0];
  const delta = [basis[0] * step, basis[1] * step, basis[2] * step];
  const dz = delta[2];
  const verticalOnly = Math.abs(dz) > 1e-9 && Math.abs(delta[0]) < 1e-9 && Math.abs(delta[1]) < 1e-9;
  if (Math.abs(dz) > 1e-9) {
    // 高度带保护：任何一件会掉出楼层带就整步拒绝（数据与画面都不动）。
    const bad = axisDrag.units.some((unit) => {
      const span = heightIntervalAfterMove(unit, dz);
      return span && !heightFitsBands(span[0], span[1]);
    });
    if (bad) {
      rejectHeightChange();
      return false;
    }
  }
  const carried = carriedBySelection(axisDrag.units, state.doc);
  if (verticalOnly) {
    // 平台（2026-12-17）：拖高度轴 = 改「距地高」（顶面升降、支承重新接到地面），
    // 不是把整块平台抬离地面。处理完把 unit 记进 carried，下面通用那一轮就不再平移它。
    for (const unit of axisDrag.units) {
      if (carried.has(unit)) continue;
      const axisToolId = unit.type === 'group' ? toolIdFromGroup(unit.id) : '';
      const axisTool = axisToolId ? findTool(state.doc, axisToolId) : null;
      if (axisTool && axisTool.type === 'deck') {
        const out = setToolField(state.doc, axisToolId, 'height', (Number(axisTool.height) || 0) + dz);
        if (!out.ok) return false;
        carried.add(unit);
      }
    }
  }
  for (const unit of axisDrag.units) {
    if (carried.has(unit)) continue;
    moveUnitBy(state.doc, unit, delta);
  }
  axisDrag.applied[index] = value;
  axisDrag.moved = true;
  state.dirty = true;
  rebuild();
  renderTopbar();
  renderSide();
  renderIssues();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  refresh3dAfterRebuild({ keepCamera: true });
  return true;
}

/** 松手：整次轴拖收成一步历史；一下都没动就不留空撤销。 */
function endAxisDrag() {
  if (!axisDrag) return;
  const moved = axisDrag.moved;
  axisDrag = null;
  if (!moved) {
    state.history.pop();
    showNearPanelAfterDrag();
    return;
  }
  commitEdit({ keepCamera: true });
  showNearPanelAfterDrag();
}

// ---------- 3D 变换手柄（移动 / 旋转 / 缩放，2026-12-26） ----------
/** 一个选中单位对应的工具 id（整组 / 单块都折到同一个工具）。 */
function gizmoToolIdOfUnit(unit) {
  if (!unit) return '';
  if (unit.type === 'group') return toolIdFromGroup(unit.id);
  if (unit.type === 'shape') {
    const shape = (state.model && state.model.shapes || []).find((item) => item.id === unit.id);
    return shape ? (shape.tool || toolIdFromGroup(shape.group)) : '';
  }
  return '';
}

function gizmoAxesAreWorld(axes) {
  const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  return Array.isArray(axes) && axes.length === 3 && axes.every((axis, i) =>
    Math.abs(axis[0] - identity[i][0]) < 1e-6
    && Math.abs(axis[1] - identity[i][1]) < 1e-6
    && Math.abs(axis[2] - identity[i][2]) < 1e-6);
}

function gizmoRememberFailure(message) {
  const text = String(message || '这个对象不能用这种方式变换');
  if (!gizmoEdit) return false;
  if (gizmoEdit.lastFail !== text) {
    gizmoEdit.lastFail = text;
    flashCenterMessage(text);
  }
  return false;
}

/** 一次手柄拖动 = 一步撤销；撤销基准记在 gizmoEdit.base。 */
function beginGizmoDrag(payload) {
  if (!state.doc || !state.model || !payload || gizmoEdit) return false;
  const mode = payload.mode === 'rotate' || payload.mode === 'scale' ? payload.mode : 'move';
  // 局部调整面板开着时，3D 的移动箭头（X / Y / Z）拖的是当前选区的三轴偏移。
  if (state.localFloor && mode === 'move') {
    const tool = localAdjustSelectedTool();
    const cur = tool ? localAdjustCurrent(tool) : null;
    if (cur && cur.adj) {
      const base = JSON.stringify(state.doc);
      snapshot();
      gizmoEdit = {
        mode: 'move', localAdjust: true, toolId: tool.id, adjustId: cur.adj.id,
        baseOffset: (Array.isArray(cur.adj.offset) ? cur.adj.offset : [0, 0, 0]).map(Number),
        axes: axisDragAxes(), base, wasDirty: Boolean(state.dirty), moved: false, lastFail: '',
      };
      hideNearPanelForDrag();
      return true;
    }
  }
  const caps = gizmoCapabilityInfo();
  if (!caps[mode]) {
    if (caps.reason) flashCenterMessage(caps.reason);
    return false;
  }
  const units = axisDragUnits();
  if (!units.length) return false;
  const base = JSON.stringify(state.doc);
  const edit = {
    mode,
    base,
    units,
    axes: axisDragAxes(),
    wasDirty: Boolean(state.dirty),
    moved: false,
    lastFail: '',
    pivot: [0, 0, 0],
  };
  // 轴心 = 最后点选那一件的「整件单位」包围盒中心（与 3D 手柄画的位置同一口径：
  // 点房间的一块墙 / 地板也按整间房算，不能只看那一块构件的包围盒）。
  const focusRef = state.selected[state.selected.length - 1];
  const focusUnit = focusRef ? unitOfRef(focusRef) : null;
  const focusBox = focusUnit ? refAabb(state.doc, focusUnit) : null;
  if (focusBox) {
    edit.pivot = [(focusBox[0] + focusBox[1]) / 2, (focusBox[2] + focusBox[3]) / 2, (focusBox[4] + focusBox[5]) / 2];
  } else {
    let box = null;
    for (const unit of units) {
      const b = refAabb(state.doc, unit);
      if (b) box = box ? unionAabb([box, b]) : b.slice();
    }
    if (box) edit.pivot = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2];
  }
  if (mode === 'rotate') {
    if (caps.monsterOnly) {
      edit.monsterOnly = true;
      edit.items = units.map((unit) => {
        const marker = rawMarkerById(unit.id);
        if (!marker || !isMonsterMarker(marker)) return null;
        return { kind: 'monster', id: unit.id, facing: markerFacingOf(marker) || 0 };
      }).filter(Boolean);
      if (edit.items.length !== units.length) return false;
    } else {
    // 已经随选中宿主一起转的挂载装饰不再单独转一遍（否则会转两次）。
    const carried = carriedBySelection(units, state.doc);
    edit.items = [];
    for (const unit of units) {
      if (carried.has(unit)) continue;
      const id = gizmoToolIdOfUnit(unit);
      const tool = findTool(state.doc, id);
      if (!tool) continue;
      if (isDecor3dType(tool.type)) {
        const frame = decorFrame(tool);
        if (frame) edit.items.push({ kind: 'decor', id, angles: { ...frame.angles }, center: frame.center.slice() });
      } else if (isRoomTiltTool(tool)) {
        if (!roomTiltPivot(tool)) continue;
        edit.items.push({ kind: 'room', id });
      }
    }
    if (edit.items.length !== units.length - carried.size) return false;
    }
  } else if (mode === 'scale') {
    edit.uniform = payload.kind === 'uniform';
    edit.axis = payload.axis === 1 || payload.axis === 2 ? payload.axis : 0;
    edit.sign = Number(payload.sign) < 0 ? -1 : 1;
    edit.items = units.map((unit) => {
      const id = gizmoToolIdOfUnit(unit);
      const tool = findTool(state.doc, id);
      const box = refAabb(state.doc, unit);
      const frame = tool && isDecor3dType(tool.type) ? decorFrame(tool) : null;
      return box ? { id, unit, box: box.slice(), frame } : null;
    }).filter(Boolean);
    if (edit.items.length !== units.length) return false;
  }
  snapshot();
  gizmoEdit = edit;
  hideNearPanelForDrag();
  return true;
}

/** 把基准写回画面 / 右栏 / 顶部；返回本次是否真的改变了文档（拖回原位就不算改动）。 */
function afterGizmoApply() {
  if (!gizmoEdit) return false;
  const changed = JSON.stringify(state.doc) !== gizmoEdit.base;
  gizmoEdit.moved = changed;
  state.dirty = changed ? true : gizmoEdit.wasDirty;
  rebuild();
  renderTopbar();
  renderSide();
  renderIssues();
  refresh3dAfterRebuild({ keepCamera: true });
  renderSelectionHeight();
  return changed;
}

/** 松开：有改动才提交；没动或又拖回基准就弹掉空快照。 */
function endGizmoDrag() {
  if (!gizmoEdit) return;
  const moved = gizmoEdit.moved;
  gizmoEdit = null;
  if (!moved) {
    state.history.pop();
    showNearPanelAfterDrag();
    return;
  }
  commitEdit({ keepCamera: true });
  showNearPanelAfterDrag();
}

/** Esc / 取消指针：整份还原到拖动前（光标还在原位也不留下半截变更）。 */
function cancelGizmoDrag() {
  if (!gizmoEdit) return;
  const edit = gizmoEdit;
  gizmoEdit = null;
  state.doc = JSON.parse(edit.base);
  state.dirty = edit.wasDirty;
  const snap = state.history.length ? state.history[state.history.length - 1].doc : null;
  if (snap === edit.base) state.history.pop();
  rebuild();
  renderTopbar();
  renderSide();
  renderIssues();
  refresh3dAfterRebuild({ keepCamera: true });
  renderSelectionHeight();
  showNearPanelAfterDrag();
}

/** 移动：轴向 / 平面拖动都给三根轴的累计米数，从基准整体算，不累计误差。 */
function applyGizmoMove(payload) {
  if (!gizmoEdit || gizmoEdit.mode !== 'move') return false;
  const amounts = Array.isArray(payload && payload.amounts) ? payload.amounts.map(Number) : null;
  if (!amounts || amounts.length !== 3 || !amounts.every(Number.isFinite)) return false;
  if (gizmoEdit.localAdjust) {
    const prev = JSON.stringify(state.doc);
    state.doc = JSON.parse(gizmoEdit.base);
    const delta = [0, 0, 0];
    for (let i = 0; i < 3; i += 1) {
      const axis = gizmoEdit.axes[i] || [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0];
      for (let k = 0; k < 3; k += 1) delta[k] += axis[k] * amounts[i];
    }
    const off = gizmoEdit.baseOffset.map((v, i) => Math.round((v + delta[i]) * 1000) / 1000);
    const out = setLocalAdjustment(state.doc, gizmoEdit.toolId, gizmoEdit.adjustId, { offset: off });
    if (!out.ok) {
      state.doc = JSON.parse(prev);
      if (!gizmoEdit.lastFail || gizmoEdit.lastFail !== out.reason) {
        gizmoEdit.lastFail = out.reason || '';
        flashCenterMessage(out.reason || '这块局部调整移不了', 'bad');
      }
      return false;
    }
    afterGizmoApply();
    return true;
  }
  const prevDoc = JSON.stringify(state.doc);
  state.doc = JSON.parse(gizmoEdit.base);
  const delta = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const axis = gizmoEdit.axes[i] || [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0];
    for (let k = 0; k < 3; k += 1) delta[k] += axis[k] * amounts[i];
  }
  const dz = delta[2];
  if (Math.abs(dz) > 1e-9) {
    const bad = gizmoEdit.units.some((unit) => {
      const span = heightIntervalAfterMove(unit, dz);
      return span && !heightFitsBands(span[0], span[1]);
    });
    if (bad) {
      state.doc = JSON.parse(prevDoc);
      rejectHeightChange();
      return false;
    }
  }
  const verticalOnly = Math.abs(dz) > 1e-9 && Math.abs(delta[0]) < 1e-9 && Math.abs(delta[1]) < 1e-9;
  const carried = carriedBySelection(gizmoEdit.units, state.doc);
  if (verticalOnly) {
    // 平台拖高度：改「距地高」（顶面升降），不是把整块平台拔离地面（老轴拖口径不变）。
    for (const unit of gizmoEdit.units) {
      if (carried.has(unit) || unit.type !== 'group') continue;
      const toolId = toolIdFromGroup(unit.id);
      const tool = toolId ? findTool(state.doc, toolId) : null;
      if (tool && tool.type === 'deck') {
        const out = setToolField(state.doc, toolId, 'height', (Number(tool.height) || 0) + dz);
        if (out.ok) carried.add(unit);
      }
    }
  }
  for (const unit of gizmoEdit.units) {
    if (carried.has(unit)) continue;
    moveUnitBy(state.doc, unit, delta);
  }
  gizmoEdit.lastFail = '';
  return afterGizmoApply();
}

/** 旋转：绕手柄轴（世界 / 自身由开始拖动时的三根轴决定）转整组；
 *  装饰走原有的三轴姿态，房间类型走整件的 3D 刚体旋转（挂件 / 标记 / 挂载装饰一起走）。 */
function applyGizmoRotate(payload) {
  if (!gizmoEdit || gizmoEdit.mode !== 'rotate') return false;
  const axisIndex = payload && (payload.axis === 1 || payload.axis === 2) ? payload.axis : 0;
  const angle = Number(payload && payload.angle);
  if (!Number.isFinite(angle)) return false;
  const prevDoc = JSON.stringify(state.doc);
  state.doc = JSON.parse(gizmoEdit.base);
  const axis = gizmoEdit.axes[axisIndex] || [1, 0, 0];
  const R = rotationMatrixAboutAxis(axis, angle);
  const fail = (message) => {
    state.doc = JSON.parse(prevDoc);
    return gizmoRememberFailure(message);
  };
  if (gizmoEdit.monsterOnly) {
    // 六档怪物只改朝向：每只绕自己的竖轴转，位置 / 体型 / 规则都不动。
    for (const item of gizmoEdit.items) {
      const marker = rawMarkerById(item.id);
      if (!marker || !isMonsterMarker(marker)) return fail('这只怪物已经不存在了');
      const next = setMarkerRotation(marker, (Number(item.facing) || 0) + angle);
      if (next == null) return fail('这只怪物的朝向现在算不出来');
    }
    gizmoEdit.lastFail = '';
    return afterGizmoApply();
  }
  for (const item of gizmoEdit.items) {
    const tool = findTool(state.doc, item.id);
    if (!tool) return fail('这件对象已经不存在了');
    if (isRoomTiltTool(tool)) {
      const out = rotateRoomTiltByMatrix(state.doc, item.id, R, gizmoEdit.pivot);
      if (!out || !out.ok) return fail((out && out.reason) || '这个房间 / 平台现在转不了');
      continue;
    }
    if (!isDecor3dType(tool.type)) return fail('这批里有的对象不能三轴旋转');
    const matrix = multiplyMatrices(R, rotationFromObbAngles(item.angles));
    const nextAngles = matrixToObbAngles(matrix);
    if (!nextAngles) return fail('这一下旋转算不出稳定姿态，先停在原姿态');
    tool.yaw = normDeg(nextAngles.yaw);
    tool.pitch = normDeg(nextAngles.pitch);
    tool.roll = normDeg(nextAngles.roll);
    materializeTool(state.doc, tool);
    const now = decorFrame(tool);
    if (!now) return fail('这件装饰的姿态算不出来');
    const want = rotateAboutPivot(R, item.center, gizmoEdit.pivot);
    const dz = [want[0] - now.center[0], want[1] - now.center[1], want[2] - now.center[2]];
    if (Math.hypot(dz[0], dz[1], dz[2]) > 1e-7) moveTool(state.doc, item.id, dz);
  }
  gizmoEdit.lastFail = '';
  return afterGizmoApply();
}

/** 装饰缩放：沿自身三轴改尺寸，中心按“整组对面固定 / 中心等比”重算。圆柱圆锥始终保持圆形截面。 */
function applyGizmoScaleDecor(payload) {
  const edit = gizmoEdit;
  const factor = Number(payload && payload.factor);
  if (!Number.isFinite(factor) || !(factor > 0)) return { ok: false, reason: '缩放倍数无效' };
  if (Math.abs(factor - 1) < 1e-9) return { ok: true };
  const active = edit.uniform ? null : edit.axis;
  const axisVec = edit.uniform ? null : edit.axes[active];
  let anchor = 0;
  const localIndex = new Map();
  if (!edit.uniform) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const item of edit.items) {
      const tool = findTool(state.doc, item.id);
      const frame = tool ? decorFrame(tool) : null;
      if (!frame) return { ok: false, reason: '这件装饰不能缩放' };
      let li = -1;
      for (let i = 0; i < 3; i += 1) {
        const d = frame.axes[i][0] * axisVec[0] + frame.axes[i][1] * axisVec[1] + frame.axes[i][2] * axisVec[2];
        if (Math.abs(d) > 0.9995) { li = i; break; }
      }
      if (li < 0) return { ok: false, reason: '这个方向缩放会让物件斜切：切到自身坐标，或只选朝向一致的对象' };
      localIndex.set(item.id, li);
      const c = frame.center[0] * axisVec[0] + frame.center[1] * axisVec[1] + frame.center[2] * axisVec[2];
      const half = frame.size[li] / 2;
      lo = Math.min(lo, c - half);
      hi = Math.max(hi, c + half);
    }
    anchor = edit.sign > 0 ? lo : hi;
  }
  for (const item of edit.items) {
    const tool = findTool(state.doc, item.id);
    const frame0 = tool ? decorFrame(tool) : null;
    if (!frame0) return { ok: false, reason: '这件装饰不能缩放' };
    const base = frame0.size.slice();
    const want = base.slice();
    if (edit.uniform) {
      for (let i = 0; i < 3; i += 1) want[i] = base[i] * factor;
    } else {
      const li = localIndex.get(item.id);
      want[li] = base[li] * factor;
    }
    let out;
    if (tool.type === 'cube') {
      out = setToolField(state.doc, item.id, 'footprintWidth', want[0]);
      if (out.ok) out = setToolField(state.doc, item.id, 'footprintDepth', want[1]);
      if (out.ok) out = setToolField(state.doc, item.id, 'height', want[2]);
    } else if (tool.type === 'cylinder' || tool.type === 'cone') {
      // 圆柱 / 圆锥的 X、Y 都是直径（没有椭圆字段）：径向单轴会同时改宽深，仍保持圆形截面。
      const radialScale = edit.uniform || localIndex.get(item.id) !== 2;
      const nextRadius = Math.max(0.1, (radialScale ? base[0] * factor : base[0]) / 2);
      out = setToolField(state.doc, item.id, 'radius', nextRadius);
      if (out.ok) out = setToolField(state.doc, item.id, 'height', want[2]);
    } else {
      return { ok: false, reason: '这件装饰不能缩放' };
    }
    if (!out || !out.ok) return { ok: false, reason: (out && out.reason) || '这件装饰缩不到这么小' };
    const frame1 = decorFrame(tool);
    if (!frame1) return { ok: false, reason: '缩放后的姿态算不出来' };
    let wantCenter;
    if (edit.uniform) {
      wantCenter = [
        edit.pivot[0] + (frame0.center[0] - edit.pivot[0]) * factor,
        edit.pivot[1] + (frame0.center[1] - edit.pivot[1]) * factor,
        edit.pivot[2] + (frame0.center[2] - edit.pivot[2]) * factor,
      ];
    } else {
      const li = localIndex.get(item.id);
      const fActual = frame1.size[li] / Math.max(1e-9, base[li]);
      const c = frame0.center[0] * axisVec[0] + frame0.center[1] * axisVec[1] + frame0.center[2] * axisVec[2];
      const nextC = anchor + (c - anchor) * fActual;
      wantCenter = [
        frame0.center[0] + axisVec[0] * (nextC - c),
        frame0.center[1] + axisVec[1] * (nextC - c),
        frame0.center[2] + axisVec[2] * (nextC - c),
      ];
    }
    const dz = [wantCenter[0] - frame1.center[0], wantCenter[1] - frame1.center[1], wantCenter[2] - frame1.center[2]];
    if (Math.hypot(dz[0], dz[1], dz[2]) > 1e-7) moveTool(state.doc, item.id, dz);
  }
  return { ok: true };
}

/** 普通 3D 工具缩放：世界轴与世界 AABB 同向时，整组按锚点改每个工具的外框并重算挂件。 */
function applyGizmoScaleGeneric(payload) {
  const edit = gizmoEdit;
  const factor = Number(payload && payload.factor);
  if (!Number.isFinite(factor) || !(factor > 0)) return { ok: false, reason: '缩放倍数无效' };
  if (Math.abs(factor - 1) < 1e-9) return { ok: true };
  if (!gizmoAxesAreWorld(edit.axes)) {
    return { ok: false, reason: '这个对象沿自身方向缩放还没有支持：先切回世界坐标，或只选圆柱 / 圆锥 / 立方体' };
  }
  const k = edit.axis;
  let anchor = 0;
  if (!edit.uniform) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const item of edit.items) {
      lo = Math.min(lo, item.box[k * 2]);
      hi = Math.max(hi, item.box[k * 2 + 1]);
    }
    anchor = edit.sign > 0 ? lo : hi;
  }
  for (const item of edit.items) {
    const tool = findTool(state.doc, item.id);
    if (!tool) return { ok: false, reason: '这件对象已经不存在了' };
    const nextBox = item.box.slice();
    if (edit.uniform) {
      for (let a = 0; a < 3; a += 1) {
        nextBox[a * 2] = edit.pivot[a] + (item.box[a * 2] - edit.pivot[a]) * factor;
        nextBox[a * 2 + 1] = edit.pivot[a] + (item.box[a * 2 + 1] - edit.pivot[a]) * factor;
      }
    } else {
      nextBox[k * 2] = anchor + (item.box[k * 2] - anchor) * factor;
      nextBox[k * 2 + 1] = anchor + (item.box[k * 2 + 1] - anchor) * factor;
    }
    const out = resizeToolToAabb(state.doc, item.id, nextBox);
    if (!out || !out.ok) return { ok: false, reason: (out && out.reason) || '这个对象不能用这个方式缩放' };
  }
  return { ok: true };
}

function applyGizmoScale(payload) {
  if (!gizmoEdit || gizmoEdit.mode !== 'scale') return false;
  const prevDoc = JSON.stringify(state.doc);
  state.doc = JSON.parse(gizmoEdit.base);
  const allDecor = gizmoEdit.items.length > 0 && gizmoEdit.items.every((item) => {
    const tool = findTool(state.doc, item.id);
    return tool && isDecor3dType(tool.type);
  });
  let out;
  try {
    out = allDecor ? applyGizmoScaleDecor(payload) : applyGizmoScaleGeneric(payload);
  } catch (error) {
    out = { ok: false, reason: '这次缩放没算下去，已保持原样' };
  }
  if (!out || !out.ok) {
    state.doc = JSON.parse(prevDoc);
    return gizmoRememberFailure(out && out.reason);
  }
  gizmoEdit.lastFail = '';
  return afterGizmoApply();
}

/** 单位平移：工具整组走 moveTool（参数与挂件一起重算），裸构件 / 标记走 moveRef。
 *  多选拖动与坐标轴拖动都必须走这里 —— 只改 shapes 不改工具参数的话，松手后的对齐 / 重算
 *  会按旧参数把一部分构件弹回原地（2026-12-11 用户报「都动了，但有门/窗/墙/地面留在原地」）。 */
function moveUnitBy(doc, unit, delta) {
  if (!unit) return false;
  const toolId = unit.type === 'group' ? toolIdFromGroup(unit.id) : '';
  if (toolId) return moveToolGrounded(doc, toolId, delta);
  return moveRef(doc, unit, delta);
}

/**
 * 多选 / 轴拖里「挂在同一选集构件上」的装饰：宿主会带着它一起走，
 * 这里返回这些单位，调用方跳过它们，免得同一次拖动挪两遍。
 */
function carriedBySelection(refs, doc) {
  const list = Array.isArray(refs) ? refs : [];
  const ids = new Set(list
    .map((ref) => (ref && ref.type === 'group' ? toolIdFromGroup(ref.id) : ''))
    .filter(Boolean));
  const out = new Set();
  for (const ref of list) {
    const id = ref && ref.type === 'group' ? toolIdFromGroup(ref.id) : '';
    if (!id) continue;
    const tool = findTool(doc, id);
    if (tool && (isDecorType(tool.type) || tool.type === 'cut')
      && tool.host && ids.has(tool.host.tool)) out.add(ref);
  }
  return out;
}

function applyGeometry(ref, aabb) {  if (!state.doc || !ref) return;
  stopPatrolPreview();
  clearWallQuick();
  // 多选拖动：按「拖动那件的位移」把集合里每个单位一起平移（重复调用按已应用的量补差）。
  if (multiDrag && (sameRef(ref, multiDrag.ref) || sameRef(ref, multiDrag.altRef))) {
    const delta = [
      (aabb[0] + aabb[1]) / 2 - (multiDrag.base[0] + multiDrag.base[1]) / 2,
      (aabb[2] + aabb[3]) / 2 - (multiDrag.base[2] + multiDrag.base[3]) / 2,
    ];
    const step = [delta[0] - multiDrag.applied[0], delta[1] - multiDrag.applied[1]];
    if (Math.abs(step[0]) < 1e-9 && Math.abs(step[1]) < 1e-9) return;
    // 2026-12-12：装饰不再因「落点没地面」被拒绝（没面就停在落点高度、不挂载），多选整组照旧一起走。
    const carried = carriedBySelection(multiDrag.units.map((unit) => unit.ref), state.doc);
    for (const unit of multiDrag.units) {
      if (carried.has(unit.ref)) continue;
      moveUnitBy(state.doc, unit.ref, [step[0], step[1], 0]);
    }
    multiDrag.applied = delta;
    state.dirty = true;
    rebuild();
    if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
    renderSide();
    renderIssues();
    renderTopbar();
    return;
  }
  if (ref.type === 'guide-child') {
    // 引导的独立子节点 2D 拖拽：只改子节点落点（setGuideChildPos）；引用型子节点没有命中元素、不能拖。
    const parsed = parseGuideChildRefId(ref.id);
    if (!parsed) return;
    const pos = [(Number(aabb[0]) + Number(aabb[1])) / 2, (Number(aabb[2]) + Number(aabb[3])) / 2, Number(aabb[4]) || 0];
    if (!setGuideChildPos(state.doc, parsed.guideId, parsed.index, pos).ok) return;
    state.dirty = true;
    rebuild();
    if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
    renderSide();
    renderIssues();
    renderTopbar();
    return;
  }
  if (ref.type === 'proto') {
    // 机关落点 2D 拖拽（2026-12-20 机关线）：只改这一处 pos 的 x / y，z 不动。
    const p = protoBlock(state.doc).placements.find((item) => item && item.id === ref.id);
    if (!p) return;
    const pos = Array.isArray(p.pos) ? p.pos.map(Number) : [0, 0, 0];
    pos[0] = (Number(aabb[0]) + Number(aabb[1])) / 2;
    pos[1] = (Number(aabb[2]) + Number(aabb[3])) / 2;
    // 可交互门的落点跟着门走：拖落点 = 把门沿墙滑到那儿（门洞 / params 再由门反推回来）。
    const pairedDoor = mechDoorToolOf(state.doc, p);
    if (pairedDoor) {
      moveDoorTo(state.doc, pairedDoor.id, [pos[0], pos[1]]);
      state.dirty = true;
      rebuild();
      if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
      renderSide();
      renderIssues();
      renderTopbar();
      return;
    }
    updateProtoPlacement(state.doc, ref.id, { pos });
    state.dirty = true;
    rebuild();
    if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
    renderSide();
    renderIssues();
    renderTopbar();
    return;
  }
  if (ref.type === 'group') {
    const toolId = toolIdFromGroup(ref.id);
    if (toolId) {
      const old = toolUnion(state.doc, toolId);
      if (old) {
        if (sameSizeAabb(old, aabb)) {
          // 装饰贴地：拖到没地面的地方这一步不动（提示由 moveToolGrounded 给，做了节流）
          if (!moveToolGrounded(state.doc, toolId, [
            (aabb[0] + aabb[1]) / 2 - (old[0] + old[1]) / 2,
            (aabb[2] + aabb[3]) / 2 - (old[2] + old[3]) / 2,
            (aabb[4] + aabb[5]) / 2 - (old[4] + old[5]) / 2,
          ])) return;
        } else {
          const out = resizeToolToAabb(state.doc, toolId, aabb);
          if (!out.ok && out.reason) toast(out.reason, 'bad');
        }
      }
    } else if (groupDragBase && groupDragBase.id === ref.id) {
      scaleGroupFrom(state.doc, ref.id, groupDragBase, aabb);
    } else {
      scaleGroupTo(state.doc, ref.id, aabb);
    }
  } else {
    setRefAabb(state.doc, { type: ref.type, id: ref.id }, aabb);
  }
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
}

/** 折线通道路径编辑：端点沿本段轴延长 / 段中点整段侧移；每次只重算这一份工具。 */
function applyPathEdit(toolId, points) {
  if (!state.doc) return;
  stopPatrolPreview();
  const tool = findTool(state.doc, toolId);
  if (!tool || (tool.type !== 'corridor' && tool.type !== 'polyroom'
    && tool.type !== 'polyplatform' && tool.type !== 'mountain' && tool.type !== 'stair')) return;
  const area = ((state.doc.areas || []).find((item) => item && item.id === tool.areaId)) || null;
  const out = tool.type === 'polyroom'
    ? setPolyRoomPath(state.doc, toolId, points, area)
    : tool.type === 'polyplatform'
      ? setPolyPlatformPath(state.doc, toolId, points, area)
      : tool.type === 'mountain'
        ? setMountainPath(state.doc, toolId, points, area)
        : tool.type === 'stair'
          ? setStairPath(state.doc, toolId, points, area)
          : setCorridorPath(state.doc, toolId, points, area);
  if (!out.ok) {
    toast(out.reason || '路径改不了（段太短或超出区域）', 'bad');
    return;
  }
  state.dirty = true;
  // 拖端点 / 拖段后同样重算端点对齐（这条链路不走 commitEdit）。
  runEndLink();
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
}

/** 2D 水域路径手柄改点：河 / 渠改 path（保留每点水位 z），池 / 海改 polygon（只改点，不动其他字段）。 */
function applyWaterPathEdit(waterId, points) {
  if (!state.doc) return;
  stopPatrolPreview();
  const out = setWaterBodyPath(state.doc, waterId, points);
  if (!out.ok) {
    toast(out.reason || '水域路径改不了（点太少）', 'bad');
    return;
  }
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
}

/** 加 / 删拐点后段号会重排，选中的那件可能已经被合并掉：挂到这条通道现存的第一件上，
 *  否则右栏与「＋ / －」手柄会因为 selection 指向不存在的 shape 而整块消失。 */
function reselectToolShape(toolId) {
  if (!state.selection || state.selection.type !== 'shape') return;
  const shapes = (state.model && state.model.shapes ? state.model.shapes : []).filter((item) => item.tool === toolId);
  if (!shapes.length) { state.selection = null; return; }
  if (shapes.some((item) => item.id === state.selection.id)) return;
  setFocusedSelection({ type: 'shape', id: shapes[0].id });
}

/** 通道加 / 删拐点（PLAN §10.3.3）：一次动作 = 一步撤销；失败就把这一步撤销栈弹掉、给原因。
 *  刷新方式与拖路径手柄（applyPathEdit）一致：只刷 2D 画布，不碰 3D 相机。 */
function insertCorridorPointAt(toolId, segmentIndex) {
  if (!state.doc) return;
  snapshot();
  const out = insertCorridorPoint(state.doc, toolId, segmentIndex, 0.5);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '这里加不了拐点', 'bad');
    return;
  }
  state.dirty = true;
  runEndLink();
  rebuild();
  reselectToolShape(toolId);
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
  toast(`已加一个拐点（第 ${out.index + 1} 个点）`, 'ok');
}

function removeCorridorPointAt(toolId, pointIndex) {
  if (!state.doc) return;
  snapshot();
  const out = removeCorridorPoint(state.doc, toolId, pointIndex);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '这个点删不掉', 'bad');
    return;
  }
  state.dirty = true;
  runEndLink();
  rebuild();
  reselectToolShape(toolId);
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  renderSide();
  renderIssues();
  renderTopbar();
  toast('已删掉这个拐点', 'ok');
}

/** 山体（3b-2）：区域轮廓改完后统一重建 + 重画 + 标脏（2D / 3D 路径编辑共用）。
 *  live = true（3D 拖动中）：失败不弹提示（不每帧刷屏、保持上一个有效形状）；false 时弹中文原因。 */
function applyMountainPath(toolId, points, opts = {}) {
  if (!state.doc) return { ok: false };
  const tool = findTool(state.doc, toolId);
  if (!tool || tool.type !== 'mountain') return { ok: false };
  const area = ((state.doc.areas || []).find((item) => item && item.id === tool.areaId)) || null;
  const out = setMountainPath(state.doc, toolId, points, area);
  if (!out.ok) {
    if (!opts.live) toast(out.reason || '山体区域改不了（点太少或轮廓自交）', 'bad');
    return out;
  }
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  refresh3dAfterRebuild({ keepCamera: true });
  renderSide();
  renderIssues();
  renderTopbar();
  return out;
}

/** 3D 顶点手柄拖动中：实时重算（生成器约 3 ms），不拍快照、不提交撤销 —— 松手由 endPathDrag 落定一次。 */
function liveMountainPath(toolId, points) {
  stopPatrolPreview();
  return applyMountainPath(toolId, points, { live: true });
}

/** 3D 顶点手柄松手：整段拖动只在这里落定一次（撤销快照 = 按下时拍的那条）；
 *  文档没变（只点了一下）就撤掉空快照，不变就都不做。 */
function endPathDrag() {
  const snap = state.history.length ? state.history[state.history.length - 1].doc : null;
  if (snap != null && snap === JSON.stringify(state.doc)) {
    state.history.pop();
    showNearPanelAfterDrag();
    return;
  }
  commitEdit();
  renderAll();
  showNearPanelAfterDrag();
}

/** 路径「加点」分派：通道走 insertCorridorPoint，山体（闭合区域）在边中点插一个顶点。 */
function insertPathPointAt(toolId, segmentIndex) {
  const tool = state.doc ? findTool(state.doc, toolId) : null;
  if (!tool) return;
  if (tool.type === 'mountain') { insertMountainPointAt(toolId, segmentIndex); return; }
  insertCorridorPointAt(toolId, segmentIndex);
}

/** 路径「删点」分派：通道走 removeCorridorPoint，山体删一个顶点（至少保留 3 个点）。 */
function removePathPointAt(toolId, pointIndex) {
  const tool = state.doc ? findTool(state.doc, toolId) : null;
  if (!tool) return;
  if (tool.type === 'mountain') { removeMountainPointAt(toolId, pointIndex); return; }
  removeCorridorPointAt(toolId, pointIndex);
}

/** 山体加顶点：在边 segmentIndex 的真中点（点 i → 点 i+1，末边回到点 0）插一个顶点；一次动作 = 一步撤销。
 *  3b-3b 起直接插真中点：setMountainPath → normalizePolygonPath 带 keepCollinear 保留共线中点，不再外推。 */
function insertMountainPointAt(toolId, segmentIndex) {
  if (!state.doc) return;
  const tool = findTool(state.doc, toolId);
  if (!tool || tool.type !== 'mountain') return;
  if (tool.finalized === true) { toast(MOUNTAIN_FINALIZED_REASON, 'bad'); return; }
  const poly = (Array.isArray(tool.polygon) ? tool.polygon : []).map((pt) => [pt[0], pt[1]]);
  if (poly.length < 3) return;
  const n = poly.length;
  const i = ((Math.trunc(Number(segmentIndex) || 0) % n) + n) % n;
  const j = (i + 1) % n;
  const r3 = (value) => Math.round(value * 1000) / 1000;
  const mid = [
    r3((Number(poly[i][0]) + Number(poly[j][0])) / 2),
    r3((Number(poly[i][1]) + Number(poly[j][1])) / 2),
  ];
  const next = poly.map((pt) => [pt[0], pt[1]]);
  next.splice(i + 1, 0, mid);
  stopPatrolPreview();
  snapshot();
  const out = applyMountainPath(toolId, next);
  if (!out.ok) {
    state.history.pop();
    renderSide();
    return;
  }
  renderAll();
  toast(`已加一个顶点（第 ${i + 2} 个点）`, 'ok');
}

/** 山体删顶点：至少保留 3 个点，少了拒绝并给中文提示；一次动作 = 一步撤销。 */
function removeMountainPointAt(toolId, pointIndex) {
  if (!state.doc) return;
  const tool = findTool(state.doc, toolId);
  if (!tool || tool.type !== 'mountain') return;
  if (tool.finalized === true) { toast(MOUNTAIN_FINALIZED_REASON, 'bad'); return; }
  const poly = (Array.isArray(tool.polygon) ? tool.polygon : []).map((pt) => [pt[0], pt[1]]);
  if (poly.length <= 3) { toast('山体至少要 3 个点（三角形最少），不能再删', 'bad'); return; }
  const n = poly.length;
  const i = ((Math.trunc(Number(pointIndex) || 0) % n) + n) % n;
  const next = poly.filter((_, index) => index !== i).map((pt) => [pt[0], pt[1]]);
  stopPatrolPreview();
  snapshot();
  const out = applyMountainPath(toolId, next);
  if (!out.ok) {
    state.history.pop();
    renderSide();
    return;
  }
  renderAll();
  toast('已删掉这个顶点', 'ok');
}

/** 右栏「换一批」（data-action="reroll-mountain"）：换下一组种子重算；定稿时拒绝并给中文原因。 */
function rerollSelectedMountain() {
  const tool = selectedTool();
  if (!state.doc || !tool || tool.type !== 'mountain') return;
  if (tool.finalized === true) { toast(MOUNTAIN_FINALIZED_REASON, 'bad'); return; }
  stopPatrolPreview();
  snapshot();
  const out = rerollMountain(state.doc, tool.id);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '换一批没成功', 'bad');
    renderSide();
    return;
  }
  state.dirty = true;
  rebuild();
  if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
  refresh3dAfterRebuild({ keepCamera: true });
  renderSide();
  renderIssues();
  renderTopbar();
  renderNearPanel();
  const seed = findTool(state.doc, tool.id);
  toast(`已换一批山体（种子 ${seed ? seed.seed : '—'}）`, 'ok');
}

/** 画布坡度输入（2D / 3D 共用）：改通道某一段的坡度（角度 / 爬升高度）；失败回滚输入框显示值。
 *  opts 只用于 3D 提交：保住当前镜头。2D 提交同样保镜头（2D 里的 3D 画布是隐藏的，
 *  不带 keepCamera 的 setModel 会照样 fitView，切回 3D 就是「视角被弹回全景」）。 */
function applySegmentSlope(toolId, index, input, opts) {
  if (!state.doc) return;
  snapshot();
  const out = setCorridorSegmentSlope(state.doc, toolId, index, input);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '这个坡度改不了', 'bad');
    if (view2d) view2d.setModel(state.model, state.selection);
    // 失败也要让 3D 重排：输入框显示值按模型回位（成功 / 失败都回位）。
    if (view3d) view3d.setModel(state.model, state.selection, { keepCamera: true, ...opts });
    renderSide();
    return;
  }
  // 这一段被用户显式填过坡度：坡度照改，但已经联通的那一端下一帧会跟回宿主地面高度
  // （2026-12-13 用户拍板：连通优先，手动坡度让位）。这里不再做「手动坡度保护」。
  state.dirty = true;
  commitEdit(opts);
  rebuild();
  renderAll();
  if (view2d) view2d.setModel(state.model, state.selection);
  if (view3d) view3d.setModel(state.model, state.selection, { keepCamera: true, ...opts });
}

// ---------- 高度区间与楼层带保护（TASK-035）----------
/** 工具的地面板厚：缺字段时用 0.2 m（与 tools 默认一致）。 */
function toolFloorThickness(tool) {
  return Number.isFinite(Number(tool && tool.floorThickness)) ? Number(tool.floorThickness) : 0.2;
}

/** 工具的墙高：缺字段时用 3 m。 */
function toolWallHeight(tool) {
  return Number.isFinite(Number(tool && tool.wallHeight)) ? Number(tool.wallHeight) : 3;
}

/** 通道路径的 z 列表（缺 z 的点按工具基准面算）。 */
function corridorPathZs(tool) {
  const z = Number.isFinite(Number(tool && tool.z)) ? Number(tool.z) : 0;
  const list = (tool && Array.isArray(tool.path) ? tool.path : [])
    .map((p) => (Number.isFinite(Number(p && p[2])) ? Number(p[2]) : z));
  return list.length ? list : [z];
}

/** 工具自身的 height 字段：缺字段按 0 m（墙 / 门 / 圆柱与 7 个新工具同一口径）。 */
function toolOwnHeight(tool) {
  return Number.isFinite(Number(tool && tool.height)) ? Number(tool.height) : 0;
}

/** 工具改到 zOverride 之后的高度区间（房间 / 通道 / 墙 / 门 / 圆柱 / 7 个新工具各一套口径）。 */
function heightIntervalOfTool(tool, zOverride) {
  if (!tool) return null;
  const z = Number.isFinite(Number(zOverride)) ? Number(zOverride) : Number(tool.z);
  if (!Number.isFinite(z)) return null;
  const ft = toolFloorThickness(tool);
  const wall = toolWallHeight(tool);
  if (tool.type === 'room' || tool.type === 'polyroom') return [z - ft, z + wall];
  // 平台没有墙：高度区间只到地面顶面
  if (tool.type === 'platform' || tool.type === 'polyplatform') return [z - ft, z];
  if (tool.type === 'corridor') {
    const zs = corridorPathZs(tool);
    const base = Number.isFinite(Number(tool.z)) ? Number(tool.z) : z;
    const delta = z - base;
    return [Math.min(...zs) + delta - ft, Math.max(...zs) + delta + wall];
  }
  if (tool.type === 'wall' || tool.type === 'railing' || tool.type === 'door' || tool.type === 'cylinder') {
    return [z, z + toolOwnHeight(tool)];
  }
  // ---- §9.3.3：7 个新工具的高度区间（楼层带保护用）----
  if (tool.type === 'ledge') {
    // 檐板：底面 = z + 距地高 − 板厚、顶面 = z + 距地高（与实物化一致；拖高度轴改的是距地高）
    const top = z + toolOwnHeight(tool);
    const thickness = Number.isFinite(Number(tool.thickness)) ? Math.max(0, Number(tool.thickness)) : ft;
    return [top - thickness, top];
  }
  if (tool.type === 'bridge' || tool.type === 'brokenbridge') {
    // 桥 / 断桥：沿折线最低点减板厚，最高点加栏杆高（无栏杆就只到桥面）；有拱再抬「拱高」。
    const zs = corridorPathZs(tool);
    const base = Number.isFinite(Number(tool.z)) ? Number(tool.z) : z;
    const delta = z - base;
    const rail = tool.railing === false ? 0 : RAILING_HEIGHT;
    const arch = Math.max(0, Number(tool.archHeight) || 0);
    return [Math.min(...zs) + delta - ft, Math.max(...zs) + delta + rail + arch];
  }
  if (tool.type === 'porch') {
    // 门廊：洞口净高之上还有顶板（底面 = z + height，厚 canopyThickness）
    const canopy = Number.isFinite(Number(tool.canopyThickness)) ? Number(tool.canopyThickness) : 0;
    return [z, z + toolOwnHeight(tool) + canopy];
  }
  if (tool.type === 'window') {
    // 窗户：洞开在 sill 以上，整件仍按 z..z+height 占位
    return [z, z + toolOwnHeight(tool)];
  }
  if (tool.type === 'cone' || tool.type === 'cube') {
    return [z, z + toolOwnHeight(tool)];
  }
  if (tool.type === 'stair') {
    const m = stairMetrics(tool);
    return [z, z + (m ? m.rise : 0)];
  }
  if (tool.type === 'deck') {
    const th = Number(tool.thickness) || 0.2;
    return [z + toolOwnHeight(tool) - th, z + toolOwnHeight(tool)];
  }
  if (tool.type === 'mountain') {
    const h = toolOwnHeight(tool) > 0 ? toolOwnHeight(tool) : DEFAULT_MOUNTAIN_HEIGHT;
    return [z, z + h];
  }
  return [z - ft, z + wall];
}

/** 拖动 dz 之后的高度区间：工具按类型算，其它（构件 / 普通编组）按包围盒上下各加 dz。 */
function heightIntervalAfterMove(ref, dz) {
  const toolId = ref.type === 'group' ? toolIdFromGroup(ref.id) : '';
  if (toolId) {
    const tool = findTool(state.doc, toolId);
    if (tool) return heightIntervalOfTool(tool, Number(tool.z) + dz);
  }
  if (ref.type === 'proto') {
    const p = protoBlock(state.doc).placements.find((item) => item && item.id === ref.id);
    if (!p) return false;
    const pos = Array.isArray(p.pos) ? p.pos.map(Number) : [0, 0, 0];
    pos[0] += Number(delta[0]) || 0;
    pos[1] += Number(delta[1]) || 0;
    if (Number.isFinite(dz)) pos[2] += dz;
    updateProtoPlacement(state.doc, ref.id, { pos });
  }
  const aabb = refAabb(state.doc, { type: ref.type, id: ref.id });
  if (!aabb || !Array.isArray(aabb)) return null;
  return [Number(aabb[4]) + dz, Number(aabb[5]) + dz];
}

/** 楼层带保护：没有带时一律放行（与载入时的带外清理同口径）。 */
function heightFitsBands(zLow, zHigh) {
  const levels = (state.model && state.model.levels) || [];
  return intervalInBands(levels, zLow, zHigh);
}

/** 3D 拖动 / 右栏改地面高度共用的拒绝提示：数据与画面都不动。 */
function rejectHeightChange() {
  toast('会掉出楼层范围，下次打开会被清理', 'bad');
}

/** 成功返回 true；被楼层带保护拒绝返回 false（3D 拖动据此把网格弹回）。 */
function applyMove(ref, delta) {
  if (!state.doc || !ref) return false;
  clearWallQuick();
  const dz = Number(Array.isArray(delta) && delta[2] != null ? delta[2] : 0);
  const moveToolId = ref.type === 'group' ? toolIdFromGroup(ref.id) : '';
  const moveToolRec = moveToolId ? findTool(state.doc, moveToolId) : null;
  // 山体（TASK-058）：3D Shift 上下拖 = 只改山高 height，不改底面标高 z；楼层带按新山高判。
  const mountainHeightDrag = Boolean(moveToolRec && moveToolRec.type === 'mountain'
    && Number.isFinite(dz) && Math.abs(dz) > 1e-9);
  if (mountainHeightDrag) {
    // 定稿后 Shift 拖高被拒：数据不动、把 pointerdown 拍的空快照弹掉，并给中文原因。
    if (moveToolRec.finalized === true) {
      state.history.pop();
      toast(MOUNTAIN_FINALIZED_REASON, 'bad');
      return false;
    }
    const curH = Number.isFinite(Number(moveToolRec.height)) && Number(moveToolRec.height) > 0
      ? Number(moveToolRec.height) : DEFAULT_MOUNTAIN_HEIGHT;
    const baseZ = Number.isFinite(Number(moveToolRec.z)) ? Number(moveToolRec.z) : 0;
    if (!heightFitsBands(baseZ, baseZ + Math.max(0.1, curH + dz))) {
      state.history.pop();
      rejectHeightChange();
      return false;
    }
  } else if (Number.isFinite(dz) && Math.abs(dz) > 1e-9) {
    const span = heightIntervalAfterMove(ref, dz);
    if (span && !heightFitsBands(span[0], span[1])) {
      // 3D 拖动在 pointerdown 时已经 snapshot 过（beginGroupEdit）：拒绝就把那条空快照弹掉。
      state.history.pop();
      rejectHeightChange();
      return false;
    }
  }
  if (ref.type === 'group' && toolIdFromGroup(ref.id)
    && Math.abs(dz) > 1e-9
    && (findTool(state.doc, toolIdFromGroup(ref.id)) || {}).type === 'deck') {
    // 平台：Shift 上下拖 = 只改距地高（支承仍自动接地），其它装饰仍走「贴地」那一套。
    const deckId = toolIdFromGroup(ref.id);
    const deckTool = findTool(state.doc, deckId);
    const out = setToolField(state.doc, deckId, 'height', (Number(deckTool.height) || 0) + dz);
    if (!out.ok) return false;
  } else if (mountainHeightDrag) {
    // 山体：Shift 上下拖只改 height（与 deck 的「只改距地高」分开，z 保持不变）。
    const mountainId = toolIdFromGroup(ref.id);
    const curH = Number.isFinite(Number(moveToolRec.height)) && Number(moveToolRec.height) > 0
      ? Number(moveToolRec.height) : DEFAULT_MOUNTAIN_HEIGHT;
    const out = setToolField(state.doc, mountainId, 'height', curH + dz);
    if (!out.ok) {
      toast(out.reason || '山体高度改不了', 'bad');
      return false;
    }
  } else if (ref.type === 'group' && toolIdFromGroup(ref.id)) {
    // 装饰贴地：落点没地面就整步拒绝（3D 拖动据此把网格弹回）
    if (!moveToolGrounded(state.doc, toolIdFromGroup(ref.id), delta)) return false;
  } else {
    moveRef(state.doc, { type: ref.type, id: ref.id }, delta);
    // TASK-059：壁灯移动后重新吸附墙面（吸不上清空 host，校验报 LIGHT_HOST_MISSING）。
    if (ref.type === 'marker') {
      const marker = ((state.doc.birdseye && state.doc.birdseye.markers) || [])
        .find((item) => item && item.id === ref.id);
      if (marker && marker.kind === 'light') snapLightHost(state.doc, marker);
    }
  }
  groupDragBase = null;
  // 拖动移动不重新适配镜头：位置 / 朝向 / 距离都留在原地（其它重建路径照旧 fitView）。
  commitEdit({ keepCamera: true });
  return true;
}

function undo() {
  stopPatrolPreview();
  const prev = state.history.pop();
  if (!prev) return;
  state.future.push({
    doc: JSON.stringify(state.doc),
    selection: state.selection,
    selected: state.selected.map((ref) => ({ type: ref.type, id: ref.id })),
  });
  const current = state.doc;
  state.doc = JSON.parse(prev.doc);
  carrySaveState(state.doc, current);
  setFocusedSelection(prev.selection);
  state.selected = Array.isArray(prev.selected)
    ? prev.selected.map((ref) => ({ type: ref.type, id: ref.id }))
    : (prev.selection ? [{ type: prev.selection.type, id: prev.selection.id }] : []);
  state.dirty = true;
  rebuild();
  refresh3dAfterRebuild();
  renderAll();
  syncSelectionViews();
  // 撤销的是一步「关卡 3C 联动」：说清这一次退回了多少扇可交互门（不静默逐扇撤销）。
  if (prev.note && prev.note.kind === 'metrics-sync') {
    toast(`已撤回 ${prev.note.doors} 扇可交互门的尺寸联动（回到改 3C 之前）`, '');
  }
}

/**
 * 载入关卡后按本关 metrics 校准可交互门：只动「没有单独调整过」的门（sizeOverride = false）。
 * 整次联动只留**一条**撤销记录：撤销一次全部退回，并在 UI 上说清撤回了多少扇。
 */
function applyMetricsToMechDoors() {
  if (!state.doc || !state.model) return;
  const tools = ((state.doc.birdseye || {}).tools || []);
  const auto = tools.filter((item) => item && item.type === MECH_DOOR_TYPE && !item.sizeOverride);
  if (!auto.length) return;
  const before = JSON.stringify(state.doc);
  const out = syncMechDoorsToMetrics(state.doc, (state.model && state.model.metrics) || {});
  if (!out.changed.length) {
    if (out.skipped.length) {
      toast(`${out.skipped.length} 扇可交互门按新的关卡 3C 装不下，保持原样：${out.skipped[0].reason}`, 'bad');
    }
    return;
  }
  state.history.push({
    doc: before,
    selection: state.selection,
    selected: state.selected.map((ref) => ({ type: ref.type, id: ref.id })),
    note: { kind: 'metrics-sync', doors: out.changed.length },
  });
  if (state.history.length > 50) state.history.shift();
  state.future.length = 0;
  state.dirty = true;
  rebuild();
  renderTopbar();
  renderSide();
  renderIssues();
  const skipped = out.skipped.length ? `；另有 ${out.skipped.length} 扇装不下、保持原样` : '';
  toast(`关卡 3C 数值变了：${out.changed.length} 扇可交互门的门洞跟着重算${skipped}（Ctrl+Z 一次全退回）`, 'ok');
}

function redo() {
  stopPatrolPreview();
  const next = state.future.pop();
  if (!next) return;
  state.history.push({
    doc: JSON.stringify(state.doc),
    selection: state.selection,
    selected: state.selected.map((ref) => ({ type: ref.type, id: ref.id })),
  });
  const current = state.doc;
  state.doc = JSON.parse(next.doc);
  carrySaveState(state.doc, current);
  setFocusedSelection(next.selection);
  state.selected = Array.isArray(next.selected)
    ? next.selected.map((ref) => ({ type: ref.type, id: ref.id }))
    : (next.selection ? [{ type: next.selection.type, id: next.selection.id }] : []);
  state.dirty = true;
  rebuild();
  refresh3dAfterRebuild();
  renderAll();
  syncSelectionViews();
}

/** 多选批量删除（PLAN §10.3.4）：一次快照、按单位删（工具整件走 removeTool，挂墙件连带）。
 *  返回删掉的件数；没有可删的就把这一步快照弹掉。 */
function deleteSelectionBatch() {
  const shapes = (state.doc.birdseye || {}).shapes || [];
  const units = mergeToUnits(shapes, state.selected);
  snapshot();
  let removed = 0;
  let failed = 0;
  for (const unit of units) {
    const toolId = unit.type === 'group' && toolIdFromGroup(unit.id) ? toolIdFromGroup(unit.id) : '';
    if (toolId) {
      if (removeTool(state.doc, toolId).ok) removed += 1; else failed += 1;
      continue;
    }
    if (unit.type === 'shape') {
      const shape = shapes.find((item) => item.id === unit.id);
      if (shape && shape.tool) {
        if (removeTool(state.doc, shape.tool).ok) removed += 1; else failed += 1;
        continue;
      }
    }
    if (removeRef(state.doc, unit)) removed += 1; else failed += 1;
  }
  if (!removed) {
    state.history.pop();
    toast('没有可删的对象', 'bad');
    return 0;
  }
  state.selected = [];
  setFocusedSelection(null);
  pruneUserGroups();
  commitEdit();
  renderAll();
  toast(`已删 ${removed} 件${failed ? `（${failed} 件删不掉）` : ''}`, 'ok');
  return removed;
}

/** 多选批量复制：一次快照、按单位复制；复制出来的副本不进选中（原样留着，方便接着批量操作）。 */
function duplicateSelectionBatch() {
  const shapes = (state.doc.birdseye || {}).shapes || [];
  const units = mergeToUnits(shapes, state.selected);
  snapshot();
  let copied = 0;
  let skippedSpawn = 0;
  for (const unit of units) {
    const toolId = unit.type === 'group' && toolIdFromGroup(unit.id) ? toolIdFromGroup(unit.id) : '';
    if (toolId) {
      if (duplicateTool(state.doc, toolId)) copied += 1;
      continue;
    }
    if (unit.type === 'shape') {
      const shape = shapes.find((item) => item.id === unit.id);
      if (shape && shape.tool) {
        if (duplicateTool(state.doc, shape.tool)) copied += 1;
        continue;
      }
    }
    if (unit.type === 'marker') {
      const marker = (((state.doc.birdseye || {}).markers) || []).find((m) => m && m.id === unit.id);
      if (marker && marker.kind === 'spawn') { skippedSpawn += 1; continue; }
    }
    if (duplicateRef(state.doc, unit)) copied += 1;
  }
  if (!copied) {
    state.history.pop();
    toast('没有可复制的对象', 'bad');
    return 0;
  }
  commitEdit();
  renderAll();
  toast(`已复制 ${copied} 件${skippedSpawn ? `（跳过 ${skippedSpawn} 个出生点：只能有一个）` : ''}`, 'ok');
  return copied;
}

/** 当前选中折出来的工具 id（镜像 / 阵列的输入）。 */
function selectedToolIds() {
  if (!state.doc || !state.model) return [];
  return mergeToUnits(state.model.shapes, state.selected)
    .map((unit) => {
      if (unit.type === 'group' && toolIdFromGroup(unit.id)) return toolIdFromGroup(unit.id);
      if (unit.type === 'shape') {
        const shape = (state.model.shapes || []).find((item) => item.id === unit.id);
        if (shape && shape.tool) return shape.tool;
      }
      return '';
    })
    .filter(Boolean);
}

/** 镜像（就地翻面）：外观 / 件数不变，门窗换到另一侧。 */
function mirrorSelection(axis) {
  const ids = selectedToolIds();
  if (!ids.length) { toast('先选要镜像的工具（房间 / 通道 / 墙…）', 'bad'); return; }
  snapshot();
  const out = mirrorToolsInPlace(state.doc, ids, axis);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '镜像不了', 'bad');
    return;
  }
  state.dirty = true;
  commitEdit();
  syncSelectionViews();
  // commitEdit 只刷新 3D；2D 的 model 要显式换新，否则画布还是镜像前的几何。
  if (view2d) view2d.setModel(state.model, state.selection);
  toast(`已镜像 ${out.count} 件（${axis === 'y' ? 'Y' : 'X'} 轴，就地翻面）`, 'ok');
}

/** 镜像复制：贴选区外沿翻一份到外侧（做对称半区用）。 */
function mirrorSelectionCopy(axis) {
  const ids = selectedToolIds();
  if (!ids.length) { toast('先选要镜像复制的工具', 'bad'); return; }
  snapshot();
  const out = mirrorToolCopies(state.doc, ids, axis);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '镜像复制不了', 'bad');
    return;
  }
  state.dirty = true;
  const copies = out.ids.map((id) => {
    const shape = (state.doc.birdseye.shapes || []).find((item) => item.tool === id);
    return shape ? { type: 'shape', id: shape.id } : null;
  }).filter(Boolean);
  if (copies.length) { state.selected = copies; state.selection = copies[copies.length - 1]; }
  commitEdit();
  syncSelectionViews();
  if (view2d) view2d.setModel(state.model, state.selection);
  toast(`镜像复制 ${out.ids.length} 件（贴选区外沿翻到外侧）`, 'ok');
}

/** 阵列：弹窗填数量 / 间距，生成后选中副本。 */
function openArrayDialog() {
  const ids = selectedToolIds();
  if (!ids.length) { toast('先选要阵列的工具（房间 / 通道 / 墙…）', 'bad'); return; }
  // 弹窗按「点确认就关」的流程走：关闭在 onChoice 之前，所以输入值要在 input 事件里先收进 state。
  state.arrayDraft = { count: 3, dx: 6, dy: 0 };
  openModal({
    id: 'array-dialog',
    title: '阵列',
    tone: '',
    body: `<div class="field"><label>数量</label><input id="arrayCount" type="number" min="2" max="64" step="1" value="3"/></div>
      <div class="field"><label>X 间距</label><input id="arrayDx" type="number" step="0.5" value="6"/></div>
      <div class="field"><label>Y 间距</label><input id="arrayDy" type="number" step="0.5" value="0"/></div>
      <div class="muted small">共 ${ids.length} 件作为一份，按「数量 − 1」复制；副本编号自动接、每份都能再单独改参数。间距单位米，可为负。</div>`,
    actions: [
      { choice: 'cancel', label: '取消', kind: 'ghost' },
      { choice: 'ok', label: '生成', kind: 'primary' },
    ],
    onChoice: (choice) => {
      if (choice !== 'ok') return;
      applyArray(ids, { ...state.arrayDraft });
    },
  });
}

function applyArray(ids, params) {
  snapshot();
  const out = arrayTools(state.doc, ids, params);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '阵列生成失败', 'bad');
    return;
  }
  state.dirty = true;
  const copies = out.ids.map((id) => {
    const shape = (state.doc.birdseye.shapes || []).find((item) => item.tool === id);
    return shape ? { type: 'shape', id: shape.id } : null;
  }).filter(Boolean);
  if (copies.length) { state.selected = copies; state.selection = copies[copies.length - 1]; }
  commitEdit();
  syncSelectionViews();
  if (view2d) view2d.setModel(state.model, state.selection);
  toast(`已阵列 ${out.ids.length} 份`, 'ok');
}

/** 当前选中的用户编组（没选中组返回 null）。 */
function currentUserGroup() {
  if (!state.doc || !state.selection || state.selection.type !== 'ugroup') return null;
  return groupById(state.doc, state.selection.id);
}

/** 多选 → 成组（PLAN §10.3.5）：选中变成「整组」焦点，组里成员按单位存进 birdseye.groups。 */
function createGroupFromSelection() {
  if (!state.doc || !state.model) return;
  const units = mergeToUnits(state.model.shapes, state.selected);
  if (!units.length) { toast('先选几件再成组', 'bad'); return; }
  snapshot();
  const out = addGroup(state.doc, units);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '成不了组', 'bad');
    return;
  }
  state.dirty = true;
  state.selected = out.group.members.map((member) => ({ type: member.type, id: member.id }));
  state.selection = { type: 'ugroup', id: out.group.id };
  commitEdit();
  syncSelectionViews();
  toast(`已成组：${out.group.name}（${out.group.members.length} 件）`, 'ok');
}

/** 解散当前组：成员回到多选状态，位置一件不动。 */
function dissolveSelectedGroup() {
  const group = currentUserGroup();
  if (!group) return;
  snapshot();
  const out = removeGroup(state.doc, group.id);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '解散不了', 'bad');
    return;
  }
  state.dirty = true;
  const units = (out.group.members || []).map((member) => ({ type: member.type, id: member.id }));
  state.selected = units;
  state.selection = units.length ? units[units.length - 1] : null;
  commitEdit();
  syncSelectionViews();
  toast(`已解散 ${out.group.name}（${units.length} 件仍在原位）`, 'ok');
}

/** 改组名：右栏组卡片的输入框提交。 */
function renameSelectedGroup(name) {
  const group = currentUserGroup();
  if (!group) return;
  const next = String(name || '').trim();
  if (next === group.name) return;
  snapshot();
  const out = renameGroup(state.doc, group.id, next);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '改不了组名', 'bad');
    renderSide();
    return;
  }
  state.dirty = true;
  commitEdit();
  syncSelectionViews();
  toast(`组名改成「${out.group.name}」`, 'ok');
}

/** 双击进组：只选中点到的这一件（Esc 回整组）。 */
function enterGroupAt(ref) {
  if (!state.doc || !state.model || !ref) return;
  const unit = unitOfRef(ref);
  const group = unit ? groupOfUnit(state.doc, unit) : null;
  if (!group) return;
  state.groupEnter = { id: group.id, name: group.name };
  select(ref, { raw: true });
  toast(`已进入「${group.name}」：现在只选中这一件（Esc 回整组）`, '');
}

/** Esc 从「进组」回到整组。 */
function exitGroupEntry() {
  if (!state.groupEnter) return false;
  const id = state.groupEnter.id;
  state.groupEnter = null;
  const group = groupById(state.doc, id);
  if (!group) return false;
  state.selected = (group.members || []).map((member) => ({ type: member.type, id: member.id }));
  state.selection = { type: 'ugroup', id: group.id };
  syncSelectionViews();
  toast(`回到「${group.name}」整组`, '');
  return true;
}

/** 删完东西以后收拾编组：成员没了就摘掉，一件不剩就把组删掉；当前焦点若已不存在就清掉。 */
function pruneUserGroups() {
  if (!state.doc) return;
  const shapes = (state.doc.birdseye || {}).shapes || [];
  pruneGroups(state.doc, shapes);
  if (state.selection && state.selection.type === 'ugroup' && !groupById(state.doc, state.selection.id)) {
    state.selected = [];
    state.selection = null;
  }
  const alive = new Set(state.selected.map((ref) => `${ref.type}:${ref.id}`));
  if (state.selection && state.selection.type === 'shape' && shapes.length && !alive.size) {
    state.selection = null;
  }
}

/** 骨架里选中的体块上还挂着多少东西（删前确认要报的数）：内容标记 / 门窗窄檐 / 装饰。 */
function skeletonDeleteAttachments() {
  const seen = new Set();
  const total = { markers: 0, hosted: 0, decor: 0 };
  for (const ref of state.selected || []) {
    const unit = unitOfRef(ref);
    if (!unit || unit.type !== 'group') continue;
    const id = toolIdFromGroup(unit.id);
    if (!id || seen.has(id)) continue;
    const tool = findTool(state.doc, id);
    if (!tool || !isSkeletonTool(tool)) continue;
    seen.add(id);
    const c = attachedCounts(state.doc, tool) || {};
    total.markers += Number(c.markers) || 0;
    total.hosted += Number(c.hosted) || 0;
    total.decor += Number(c.decor) || 0;
  }
  return { ...total, total: total.markers + total.hosted + total.decor };
}

function deleteSelection(allowAttached = false) {
  if (!state.doc) return;
  // 关卡骨架：删之前先说清「上面还挂着 N 样东西，会一起删掉」；确认后再走原来的删除（撤销可全回来）。
  if (state.skeleton && !allowAttached) {
    const info = skeletonDeleteAttachments();
    if (info.total > 0) {
      const parts = [];
      if (info.markers) parts.push(`内容标记 ${info.markers}`);
      if (info.hosted) parts.push(`门窗 / 窄檐 ${info.hosted}`);
      if (info.decor) parts.push(`装饰 ${info.decor}`);
      openModal({
        id: 'skeleton-delete',
        title: '上面还挂着东西，会一起删掉',
        tone: 'danger',
        body: `<p>选中的骨架上还挂着 <b>${info.total}</b> 样东西：${escapeHtml(parts.join('、'))}。它们会跟着一起删掉；删完按 Ctrl+Z 能全部回来。</p>`,
        actions: [
          { choice: 'cancel', label: '不删', kind: 'ghost' },
          { choice: 'delete', label: `一起删掉（${info.total}）`, kind: 'primary' },
        ],
        onChoice: (choice) => {
          if (choice === 'delete') deleteSelection(true);
        },
      });
      return;
    }
  }
  if (state.selected.length > 1) { deleteSelectionBatch(); return; }
  if (!state.selection) return;
  // 目标设计：中期目标只从右栏删除按钮删（键盘 Delete 也走同一个流程；可撤销）。
  if (state.selection.type === 'goal-mid') {
    deleteGoalMid(state.selection.id);
    return;
  }
  // 网状路线：删节点（连带它的线段；挂着的引导变未绑定）/ 只删线段。
  if (state.selection.type === 'route-node' || state.selection.type === 'route-edge') {
    deleteRouteSelection();
    return;
  }
  const shape = state.selection.type === 'shape'
    ? ((state.doc.birdseye || {}).shapes || []).find((item) => item.id === state.selection.id)
    : null;
  snapshot();
  if (shape && shape.tool) {
    const toolType = (findTool(state.doc, shape.tool) || {}).type || '';
    const removed = removeTool(state.doc, shape.tool);
    if (!removed.ok) { state.history.pop(); return; }
    setFocusedSelection(null);
    state.dirty = true;
    commitEdit();
    renderAll();
    // D1 §9.3.4：宿主工具的挂墙件（门 / 门廊 / 窗 / 窄檐）已随它一起删掉
    const extra = removed.doors ? `（连带 ${removed.doors} 件挂墙件）` : '';
    toast(`已删${toolLabel(toolType) || '工具'}${extra}`, 'ok');
    return;
  }
  const ref = shape && shape.group
    ? { type: 'group', id: shape.group }
    : { type: state.selection.type, id: state.selection.id };
  const ok = removeRef(state.doc, ref);
  if (!ok) { toast('区域不能在这里删除（改走 Agent）', 'bad'); state.history.pop(); return; }
  setFocusedSelection(null);
  commitEdit();
  renderAll();
}

function duplicateSelection() {
  if (!state.doc) return;
  if (state.selected.length > 1) { duplicateSelectionBatch(); return; }
  if (!state.selection) return;
  if (state.selection.type === 'goal-mid') { toast('中期目标不复制：直接在左栏点「＋ 中期目标」再放一个', 'bad'); return; }
  // 出生点全工作台只允许一个：复制出生点等于再造一个 —— 直接拒绝（旧关卡多条不动）。
  if (state.selection.type === 'marker') {
    const marker = (((state.doc.birdseye || {}).markers) || []).find((m) => m && m.id === state.selection.id);
    if (marker && marker.kind === 'spawn') {
      toast('全工作台只允许一个出生点：不能复制出生点', 'bad');
      return;
    }
  }
  const shape = state.selection.type === 'shape'
    ? ((state.doc.birdseye || {}).shapes || []).find((item) => item.id === state.selection.id)
    : null;
  snapshot();
  if (shape && shape.tool) {
    const copy = duplicateTool(state.doc, shape.tool);
    if (!copy) { state.history.pop(); return; }
    setFocusedSelection(copy.refs[0] ? { type: 'shape', id: copy.refs[0].id } : null);
    state.dirty = true;
    commitEdit();
    renderAll();
    toast(`已复制${toolLabel(copy.tool.type)} · ${copy.tool.id}`, 'ok');
    return;
  }
  const ref = shape && shape.group
    ? { type: 'group', id: shape.group }
    : { type: state.selection.type, id: state.selection.id };
  const next = duplicateRef(state.doc, ref);
  if (!next) { toast('只有构件能复制', 'bad'); state.history.pop(); return; }
  setFocusedSelection(next);
  commitEdit();
  renderAll();
}

/** 拆散整体控件：去掉组内所有构件的 group，之后单件编辑。 */
function ungroupSelection() {
  if (!state.doc || !state.selection || state.selection.type !== 'shape') return;
  const shape = ((state.doc.birdseye || {}).shapes || []).find((item) => item.id === state.selection.id);
  if (!shape || !shape.group) return;
  if (shape.tool) { toast('工具生成的编组由参数控制，不能拆散；删掉后重建', 'bad'); return; }
  const group = shape.group;
  snapshot();
  const count = ungroup(state.doc, group);
  state.dirty = true;
  commitEdit();
  renderAll();
  toast(`已拆散 ${group}（${count} 件）：之后各构件单独编辑`, 'ok');
}

function addNewShape(kind = 'wall') {
  if (!state.doc) return;
  snapshot();
  const model = state.model;
  let center = [model.bounds[0] + 4, model.bounds[2] + 4, 1.5];
  if (state.selection && state.selection.type === 'area') {
    const area = model.areas.find((a) => a.id === state.selection.id);
    if (area) center = [area.center[0], area.center[1], area.aabb[4] + 1.5];
  } else if (state.selection && state.selection.type === 'shape') {
    const shape = model.shapes.find((s) => s.id === state.selection.id);
    if (shape) center = [shape.center[0] + shape.size[0] + 1, shape.center[1], shape.aabb[4] + 1.5];
  }
  const areaId = (state.selection && state.selection.type === 'area')
    ? state.selection.id
    : (model.areas.find((a) => center[0] >= a.aabb[0] && center[0] <= a.aabb[1] && center[1] >= a.aabb[2] && center[1] <= a.aabb[3]) || {}).id;
  const ref = addShape(state.doc, areaId || '', kind, center, model.metrics, state.creationDefaults);
  setFocusedSelection(ref);
  // 建构件不再按整关重新适配：视角留在原处，新构件跑出画面才补一次最小平移。
  commitEdit();
  renderAll();
  if (state.view === '2d' && view2d) view2d.reveal(ref);
  if (state.view === '3d' && view3d) view3d.reveal();
}

/** 可放置的区域：选了某一层就只认这一层的区域（这一层一个区域都没有就返回空，宁可拦住也别放到别的层）。
 *  区域框不再画在画布上（画布只留概括图参考框 + 组件），所以对位靠参考框，落点归属仍按几何找区域。 */
function placementAreas() {
  const areas = (state.model && state.model.areas) || [];
  if (!Number.isInteger(state.levelFilter) || state.levelFilter < 0) return areas;
  return areas.filter((area) => area.levelIndex === state.levelFilter);
}

/** 选中区域只有当它就在当前层时才算数，别把 2F 的控件按 1F 区域的高度放。 */
function selectedPlacementArea() {
  const selected = currentArea();
  if (!selected) return null;
  if (!Number.isInteger(state.levelFilter) || state.levelFilter < 0) return selected;
  return selected.levelIndex === state.levelFilter ? selected : null;
}

/** 拖放落在哪个区：优先当前选中的区域（同层），否则按落点中心在当前层里找。 */
function resolveCreateArea(payload) {
  const selected = selectedPlacementArea();
  if (selected) return selected;
  if (!state.model) return null;
  const cx = (payload.x0 + payload.x1) / 2;
  const cy = (payload.y0 + payload.y1) / 2;
  return placementAreas().find((area) => cx >= area.aabb[0] && cx <= area.aabb[1]
    && cy >= area.aabb[2] && cy <= area.aabb[3]) || null;
}

/** 折线通道的入区：看路径起点 / 中点落在哪个区，不拿「选中了一个别的控件」的区域硬套。 */
function resolvePathArea(path) {
  if (!state.model || !Array.isArray(path) || !path.length) return null;
  const selected = selectedPlacementArea();
  if (selected) return selected;
  const points = [path[0], path[Math.floor(path.length / 2)], path[path.length - 1]];
  const list = placementAreas();
  for (const p of points) {
    const hit = list.find((area) => p[0] >= area.aabb[0] && p[0] <= area.aabb[1]
      && p[1] >= area.aabb[2] && p[1] <= area.aabb[3]);
    if (hit) return hit;
  }
  return resolveCreateArea({ x0: path[0][0], x1: path[0][0], y0: path[0][1], y1: path[0][1] });
}

function pathRect(path) {
  const xs = path.map((p) => p[0]);
  const ys = path.map((p) => p[1]);
  return {
    x0: Math.min(...xs), x1: Math.max(...xs),
    y0: Math.min(...ys), y1: Math.max(...ys),
  };
}

/** 墙 / 圆柱这类「长条」工具允许完全水平的拖拽：短边补到 min，别让零厚度拖框被区域收边判死。 */
function padThinRect(rect, min) {
  const out = { ...rect };
  if (out.x1 - out.x0 < min) {
    const cx = (out.x0 + out.x1) / 2;
    out.x0 = cx - min / 2;
    out.x1 = cx + min / 2;
  }
  if (out.y1 - out.y0 < min) {
    const cy = (out.y0 + out.y1) / 2;
    out.y0 = cy - min / 2;
    out.y1 = cy + min / 2;
  }
  return out;
}

/** 画布落点 / 拖框 → 放一个标记：只写 id / kind / pos / areaId，其余必填字段留空（校验器报 P1）。 */
function createMarkerFromCanvas(payload) {
  if (!state.model || !state.doc) return false;
  const kind = String(payload.tool || '').slice('marker:'.length);
  if (!MARKER_KINDS.includes(kind)) return false;
  if (kind === 'spawn' && !canAddSpawn(state.doc)) {
    toast('全工作台只允许一个出生点：先删掉现有的才能再放', 'bad');
    return false;
  }
  if (kind === 'concept') {
    const chosen = state.conceptPick ? conceptBubbleNode(state.doc, state.conceptPick) : null;
    if (!chosen || !conceptOfNode(chosen).image) {
      toast('先在左栏「内容 → 概念图」里选一张图，再到画布上点一下放', 'bad');
      return false;
    }
  }
  // 单击用落点；拖框用中心（标记是点，不参与构件的吸附 / 切墙）。
  const click = Boolean(payload.click);
  const cx = click ? Number(payload.x0) : (Number(payload.x0) + Number(payload.x1)) / 2;
  const cy = click ? Number(payload.y0) : (Number(payload.y0) + Number(payload.y1)) / 2;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
  // 入区与落点标高沿用构件口径：有区域夹在区域高度范围内，无区域走 noAreaPlacementZ。
  const foundArea = resolveCreateArea(payload) || null;
  const levelIndex = placementLevelIndex(foundArea);
  const rect = { x0: cx, x1: cx, y0: cy, y1: cy };
  const z = foundArea
    ? Math.max(foundArea.aabb[4], Math.min(foundArea.aabb[5], walkableTopFor(foundArea, levelIndex, rect)))
    : walkableTopFor(null, levelIndex, rect);
  // 先 snapshot，写不成再 pop（与其它放置路径一个写法）。
  snapshot();
  const out = createMarkerAt(state.doc, { kind, x: cx, y: cy, z, areaId: foundArea ? foundArea.id : '' });
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '标记没建出来', 'bad');
    return false;
  }
  if (kind === 'concept') {
    // 白盒概念图：引用的是气泡（不是文件）——换图 / 删图 / 重新放图都按同一条引用跟着变。
    // 尺寸 / 高度偏移 / 朝向写默认值，之后在右栏改 attrs。
    out.marker.attrs = {
      concept_bubble: String(state.conceptPick),
      concept_width: 2,
      concept_lift: 1,
      concept_yaw: 0,
    };
  }
  setFocusedSelection({ type: 'marker', id: out.id });
  state.dirty = true;
  const disarmed = disarmTool();
  commitEdit();
  renderAll();
  select(state.selection);
  if (state.view === '2d' && view2d) view2d.reveal(state.selection);
  if (state.view === '3d' && view3d) view3d.reveal();
  const label = MARKER_KIND_LABEL[kind] || kind;
  toast('已放' + label + '标记 ' + out.id + ' · ' + (foundArea ? foundArea.id : '无区域')
    + (disarmed ? ' · 已退出创建' : ''), 'ok');
  // 六档投放点要关联怪物设计：放点后立刻弹出两级选择（类型 → 名称）；点「取消」则该点保留为未关联。
  if (kind === 'encounter' && out.marker && !isTriggerSummon(out.marker)) startLinkPick(out.id);
  return true;
}

/** 机关线：画布落点 → 新摆一处机关（挂在它那张机关设计卡下，不发行为、不跑逻辑）。
 *  2026-12-31：整个过程包在 try/catch 里 —— 任何异常（以前是漏引入 addProtoPlacement 抛的
 *  ReferenceError）都走现有红字 toast，不许再静默失败；每一步早退也要说清原因。 */
async function createMechanismFromCanvas(payload) {
  try {
    if (!state.model || !state.doc) { toast('先打开一份关卡，再放机关', 'bad'); return false; }
    const toolId = String(payload.tool || '');
    let need = null;
    if (toolId.startsWith('mech-builtin:')) {
      // 左栏「通道」组内置机关按钮（2026-12-31 批次③a）：按原型 id 找到本关那张机关设计卡（卡名 = 原型名）。
      // 缺卡 / 卡不是机关类 / 卡没领副本都说清原因早退：关卡数据一个字节不动、不落半成品落点。
      const entry = railBuiltinMechById(toolId);
      if (!entry) { toast('这个内置机关按钮对不上原型：刷新一下工作台再试', 'bad'); return false; }
      const card = protoBlock(state.doc).needs.find((n) => n && n.name === entry.needName);
      if (!card) { toast(`本关还没有「${entry.label}」的机关设计卡（${entry.needName}）：先到原型库点「加入本关」`, 'bad'); return false; }
      if (!isMechanismKind(card.kind)) { toast(`「${entry.label}」的设计卡不是机关类（${String(card.kind || '未分类')}）：到原型库重新登记`, 'bad'); return false; }
      if (!card.copyId) { toast(`「${entry.label}」的设计卡还没领本工程副本：先到原型库点「加入本关」`, 'bad'); return false; }
      need = card;
    } else {
      const needId = toolId.slice('mech:'.length);
      need = protoBlock(state.doc).needs.find((n) => n && n.id === needId && isMechanismKind(n.kind) && n.copyId);
      if (!need) { toast('这张机关设计卡还没加入原型：先到原型库点「加入本关」', 'bad'); return false; }
    }
    const docAtStart = state.doc;
    const findCopy = () => ((state.protoState && state.protoState.copies) || []).find((c) => c && c.id === need.copyId);
    let copy = findCopy();
    // 缺副本先自动重读一次原型库状态（状态可能是旧值，或上一次读失败时被保留的）：读到了就照常放下去。
    if (!copy) { await refreshProtoState(); copy = findCopy(); if (state.doc !== docAtStart) { toast('关卡已经换了，这次机关落点已取消', 'bad'); return false; } }
    if (!copy) {
      const why = state.protoStateError ? ('原型库状态读取失败：' + state.protoStateError) : ('工程原型数据里没有副本 ' + need.copyId);
      toast(`找不到这个机关的本工程副本（${why}）`, 'bad');
      return false;
    }
    const click = Boolean(payload.click);
    const cx = click ? Number(payload.x0) : (Number(payload.x0) + Number(payload.x1)) / 2;
    const cy = click ? Number(payload.y0) : (Number(payload.y0) + Number(payload.y1)) / 2;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) { toast('这个落点读不出坐标，换个位置再点一下', 'bad'); return false; }
    const foundArea = resolveCreateArea(payload) || null;
    const levelIndex = placementLevelIndex(foundArea);
    const rect = { x0: cx, x1: cx, y0: cy, y1: cy };
    const z = foundArea
      ? Math.max(foundArea.aabb[4], Math.min(foundArea.aabb[5], walkableTopFor(foundArea, levelIndex, rect)))
      : walkableTopFor(null, levelIndex, rect);
    snapshot();
    const out = addProtoPlacement(state.doc, {
      needId: need.id, copyId: need.copyId, copy, pos: [cx, cy, z], yaw: 0,
      initialState: defaultInitialState(copy), params: defaultMechanismParams(copy),
    });
    if (!out.ok) { state.history.pop(); toast(out.reason || '机关没有摆上', 'bad'); return false; }
    state.dirty = true;
    const disarmed = disarmTool();
    commitEdit();
    renderAll();
    toast(`已放一处机关 ${out.placement.id}（${need.name}）· 初始状态在「本关摆放」里选` + (disarmed ? ' · 已退出创建' : ''), 'ok');
    return true;
  } catch (error) {
    toast(`机关没有摆上：${String((error && error.message) || error)}`, 'bad');
    return false;
  }
}

// ---------- 体验页 · 引导（2026-12-19） ----------

/** 体验页点某个目的分类旁的 ＋：记下当前选区（内容标记 / 构件 / 水域），再武装「放引导目的」工具。 */
function startGuideCreate(categoryId) {
  if (!state.doc || !state.model) return;
  const cat = findGuideCategory(state.doc, categoryId);
  if (!cat) { toast('这个目的分类已经不在了', 'bad'); return; }
  const refs = guideLinkRefsOf(state.doc, state.selected || []);
  state.guidePendingLinks = refs;
  setTool('guide:' + categoryId);
  if (state.tool && refs.length) {
    toast(`已记下 ${refs.length} 个选中元素：在画布上点一下落点就一起带上（角色先按「吸引注意」）`, '');
  }
}

/** 体验页引导清单里点一行：选中这条引导目的（右栏出属性卡）。 */
function selectGuideFromRail(id) {
  if (!state.doc || !state.model || !id) return;
  if (!findGuide(state.doc, id)) return;
  select({ type: 'guide', id });
}

/** 画布落点 → 新建一条引导目的（体验层）：写落点 / 分类，并把武装前选中的元素按「吸引注意」带上。 */
function createGuideFromCanvas(payload) {
  if (!state.model || !state.doc) return false;
  const categoryId = String(payload.tool || '').slice('guide:'.length);
  const cat = findGuideCategory(state.doc, categoryId);
  if (!cat) { toast('这个目的分类已经不在了', 'bad'); return false; }
  const click = Boolean(payload.click);
  const cx = click ? Number(payload.x0) : (Number(payload.x0) + Number(payload.x1)) / 2;
  const cy = click ? Number(payload.y0) : (Number(payload.y0) + Number(payload.y1)) / 2;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
  const foundArea = resolveCreateArea(payload) || null;
  const levelIndex = placementLevelIndex(foundArea);
  const rect = { x0: cx, x1: cx, y0: cy, y1: cy };
  const z = foundArea
    ? Math.max(foundArea.aabb[4], Math.min(foundArea.aabb[5], walkableTopFor(foundArea, levelIndex, rect)))
    : walkableTopFor(null, levelIndex, rect);
  const pending = Array.isArray(state.guidePendingLinks) ? state.guidePendingLinks.slice() : [];
  snapshot();
  const out = createGuide(state.doc, { pos: [cx, cy, z], category: categoryId });
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '引导没建出来', 'bad');
    return false;
  }
  for (const ref of pending) addGuideRefChild(state.doc, out.id, ref, 'attract');
  state.guidePendingLinks = [];
  setFocusedSelection({ type: 'guide', id: out.id });
  state.dirty = true;
  const disarmed = disarmTool();
  commitEdit();
  renderAll();
  select(state.selection);
  if (state.view === '2d' && view2d) view2d.reveal(state.selection);
  if (state.view === '3d' && view3d) view3d.reveal();
  toast(`已放引导目的 ${out.id}（${cat.name}）` + (pending.length ? ` · 带上 ${pending.length} 个选中元素` : '') + (disarmed ? ' · 已退出创建' : ''), 'ok');
  return true;
}

/** 体验页「管理目的分类」：打开新增 / 改名输入。 */
function beginGuideCatDraft(id) {
  if (!state.doc) return;
  const wanted = String(id || '');
  const cat = wanted ? findGuideCategory(state.doc, wanted) : null;
  if (wanted && !cat) return;
  state.guideCatDraft = { id: cat ? cat.id : '', name: cat ? cat.name : '' };
  renderToolRail();
  const input = $('guideCatDraftInput');
  if (input) { input.focus(); input.select(); }
}

/** 关掉分类输入。 */
function cancelGuideCatDraft() {
  state.guideCatDraft = null;
  renderToolRail();
}

/** 保存新增 / 改名。 */
function saveGuideCatDraft() {
  const draft = state.guideCatDraft;
  if (!draft || !state.doc) return;
  const input = $('guideCatDraftInput');
  const name = input ? String(input.value || '') : '';
  snapshot();
  const out = draft.id ? renameGuideCategory(state.doc, draft.id, name) : addGuideCategory(state.doc, name);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '分类改不了', 'bad');
    return;
  }
  if (out.unchanged) {
    state.history.pop();
    state.guideCatDraft = null;
    renderToolRail();
    return;
  }
  state.guideCatDraft = null;
  state.dirty = true;
  commitEdit();
  renderAll();
  toast(draft.id ? '目的分类已改名' : `已新增目的分类：${name.trim()}`, 'ok');
}

/** 删一个目的分类：还有引导在用时后端会拒绝并说清还有几条。 */
function deleteGuideCategory(id) {
  if (!state.doc || !id) return;
  const cat = findGuideCategory(state.doc, id);
  if (!cat) return;
  snapshot();
  const out = removeGuideCategory(state.doc, id);
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '这个分类删不了', 'bad');
    renderToolRail();
    return;
  }
  if (state.guideFilter === id) state.guideFilter = '';
  state.dirty = true;
  commitEdit();
  renderAll();
  toast(`已删除目的分类「${cat.name}」`, 'ok');
}

/** 画布落点 → 放一个触发区：默认体积 6 × 6 × 3 米，中心在落点（TASK-051 §6.1 / §12-A6）。
 *  目标表默认是空的：断链是真实状态，交给校验器报 LOGIC_ZONE_NO_TARGET，不偷偷挑目标。 */
function createTriggerZoneFromCanvas(payload) {
  if (!state.model || !state.doc) return false;
  const click = Boolean(payload.click);
  const cx = click ? Number(payload.x0) : (Number(payload.x0) + Number(payload.x1)) / 2;
  const cy = click ? Number(payload.y0) : (Number(payload.y0) + Number(payload.y1)) / 2;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
  const foundArea = resolveCreateArea(payload) || null;
  const levelIndex = placementLevelIndex(foundArea);
  const rect = { x0: cx, x1: cx, y0: cy, y1: cy };
  const z = foundArea
    ? Math.max(foundArea.aabb[4], Math.min(foundArea.aabb[5], walkableTopFor(foundArea, levelIndex, rect)))
    : walkableTopFor(null, levelIndex, rect);
  snapshot();
  const out = createTriggerZoneAt(state.doc, { x: cx, y: cy, z, areaId: foundArea ? foundArea.id : '' });
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '触发事件没建出来', 'bad');
    return false;
  }
  setFocusedSelection({ type: 'trigger-zone', id: out.id });
  state.dirty = true;
  const disarmed = disarmTool();
  commitEdit();
  renderAll();
  select(state.selection);
  if (state.view === '2d' && view2d) view2d.reveal(state.selection);
  if (state.view === '3d' && view3d) view3d.reveal();
  toast('已放触发事件 ' + out.id + ' · ' + (foundArea ? foundArea.id : '无区域')
    + ' · 默认体积 6 × 6 × 3 米；右栏加目标（现在还是断链）' + (disarmed ? ' · 已退出创建' : ''), 'ok');
  return true;
}

/** 画布落点 / 折线 → 放一个水域标记（TASK-062）：河 / 渠 = 折线（≥ 2 点），池 / 海 = 多边形（≥ 3 点）。
 *  水域是平行顶层集合 waterBodies[]，没有 source 字段、永不自动生成；字段名与批 0 一致。 */
function createWaterFromCanvas(payload) {
  if (!state.model || !state.doc) return false;
  const kind = String(payload.tool || '').slice('water:'.length);
  if (!WATER_KIND_LABEL[kind]) return false;
  const isLine = kind === 'river' || kind === 'canal';
  const rawPoints = Array.isArray(payload.path) ? payload.path : [];
  if (rawPoints.length < (isLine ? 2 : 3)) {
    toast(isLine ? '河 / 渠至少要 2 个点' : '池 / 海至少要 3 个点', 'bad');
    return false;
  }
  const first = rawPoints[0];
  const foundArea = resolveCreateArea(payload) || null;
  const levelIndex = placementLevelIndex(foundArea);
  const rect = { x0: Number(first[0]), x1: Number(first[0]), y0: Number(first[1]), y1: Number(first[1]) };
  const fallbackZ = foundArea
    ? Math.max(foundArea.aabb[4], Math.min(foundArea.aabb[5], walkableTopFor(foundArea, levelIndex, rect)))
    : walkableTopFor(null, levelIndex, rect);
  const baseZ = Number.isFinite(Number(payload.startZ)) ? Number(payload.startZ) : fallbackZ;
  const points = isLine
    ? rawPoints.map((pt) => [
      Number(pt[0]), Number(pt[1]),
      baseZ + (Number.isFinite(Number(pt[2])) ? Number(pt[2]) : 0),
    ])
    : rawPoints.map((pt) => [Number(pt[0]), Number(pt[1])]);
  snapshot();
  const out = createWaterBody(state.doc, kind, points, { z: baseZ });
  if (!out.ok) {
    state.history.pop();
    toast(out.reason || '水域没建出来', 'bad');
    return false;
  }
  setFocusedSelection({ type: 'water', id: out.id });
  state.dirty = true;
  const disarmed = disarmTool();
  commitEdit();
  renderAll();
  select(state.selection);
  if (state.view === '2d' && view2d) view2d.reveal(state.selection);
  if (state.view === '3d' && view3d) view3d.reveal();
  toast('已放水域 ' + out.id + ' · ' + (WATER_KIND_LABEL[kind] || kind)
    + ' · ' + (isLine ? ('水位 ' + Math.round(baseZ * 100) / 100 + ' m · 宽 ' + out.body.width + ' m') : ('水位 ' + out.body.level + ' m'))
    + (disarmed ? ' · 已退出创建' : ''), 'ok');
  return true;
}

/** 房间类型的基础高度看「初始点击位置」：2D / 3D 拖框带 startX / startY，折线取第一点，都没有才退回拖框中心。 */
function createStartPoint(payload, rect) {
  const sx = Number(payload && payload.startX);
  const sy = Number(payload && payload.startY);
  if (Number.isFinite(sx) && Number.isFinite(sy)) return { x: sx, y: sy };
  if (payload && Array.isArray(payload.path) && payload.path.length) {
    return { x: Number(payload.path[0][0]), y: Number(payload.path[0][1]) };
  }
  return { x: (Number(rect.x0) + Number(rect.x1)) / 2, y: (Number(rect.y0) + Number(rect.y1)) / 2 };
}

/** 2D / 3D 拖框 / 折线 → 生成工具（参数记录 + 物化 shapes）。
 *  2026-12-31：外面包一层 try/catch —— 建件路径里的任何异常（以前是未定义引用）都走现有红字 toast，
 *  不再被吞成「点画布没反应」；入口早退也改成红字说清原因。 */
function createToolFromCanvas(payload) {
  try {
    return createToolFromCanvasInner(payload);
  } catch (error) {
    toast(`没有建出来：${String((error && error.message) || error)}`, 'bad');
    return false;
  }
}

function createToolFromCanvasInner(payload) {
  if (!state.model || !state.doc || !payload || !payload.tool) { toast('先打开一份关卡，再在画布上建东西', 'bad'); return false; }
  if (payload.tool === 'trigger-zone') return createTriggerZoneFromCanvas(payload);
  if (String(payload.tool || '').startsWith('water:')) return createWaterFromCanvas(payload);
  if (String(payload.tool || '').startsWith('guide:')) return createGuideFromCanvas(payload);
  if (String(payload.tool || '').startsWith('marker:')) return createMarkerFromCanvas(payload);
  if (String(payload.tool || '').startsWith('mech:') || isRailBuiltinMechTool(payload.tool)) return createMechanismFromCanvas(payload);
  const def = toolById(payload.tool);
  if (!def) { toast('这个工具现在用不了：可能它要的对象还没加入本关，或已经被删掉', 'bad'); return false; }
  if (def.path && !Array.isArray(payload.path)) {
    toast('这类工具要在画布上点起点和拐点', 'bad');
    return false;
  }
  if (payload.tool === 'cut') {
    // 剔除：在墙面 / 栏杆面上拖出的竖向矩形（2D 只沿墙给宽度、高默认 1.2 m）。
    const spec = payload.cut || {};
    const c = Array.isArray(spec.center) ? spec.center.map(Number) : null;
    if (!c || c.length < 3 || !c.every(Number.isFinite)) {
      toast('剔除要拖在墙、栏杆、房间 / 平台的地板、装饰·平台的台板或山体上', 'bad');
      return false;
    }
    const host = spec.hostToolId ? findTool(state.doc, spec.hostToolId) : null;
    // 山体缺口（3b-3a）：宿主是山体时 toast 说「山体缺口」；area 优先用山体自己的 areaId（下面已有逻辑）。
    const mountainHost = Boolean(host && host.type === 'mountain');
    let cutArea = host && host.areaId
      ? ((state.doc.areas || []).find((item) => item && item.id === host.areaId) || null)
      : null;
    if (!cutArea) {
      cutArea = resolveCreateArea({ x0: c[0] - 0.2, x1: c[0] + 0.2, y0: c[1] - 0.2, y1: c[1] + 0.2 }) || null;
    }
    snapshot();
    const out = createCut(state.doc, spec, { area: cutArea });
    if (!out || !out.ok) {
      state.history.pop();
      toast((out && out.reason) || '没有生成剔除', 'bad');
      return false;
    }
    const cutRefs = out.refs && out.refs.length ? out.refs : [];
    setFocusedSelection(cutRefs[0] ? { type: 'shape', id: cutRefs[0].id } : null);
    state.dirty = true;
    const cutDisarmed = disarmTool();
    commitEdit();
    renderAll();
    if (state.view === '2d' && view2d && state.selection) view2d.reveal(state.selection);
    if (state.view === '3d' && view3d) view3d.reveal();
    const bound = out.tool.host ? ` · 绑定 ${out.tool.host.tool}` : ' · 未绑定宿主';
    toast(`${mountainHost ? '已建山体缺口' : '已建剔除'} · ${cutArea ? cutArea.id : '无区域'}${bound}${cutDisarmed ? ' · 已退出创建' : ''}`, 'ok');
    return true;
  }
  // 找不到区域就按无区域放（area = null）：落点走 noAreaPlacementZ，不再拦人
  const foundArea = (payload.path ? resolvePathArea(payload.path) : resolveCreateArea(payload)) || null;
  const levelIndex = placementLevelIndex(foundArea);
  let rect;
  if (payload.path) {
    rect = pathRect(payload.path);
  } else {
    rect = { x0: payload.x0, x1: payload.x1, y0: payload.y0, y1: payload.y1 };
    if (payload.click) {
      const [width, depth] = toolFootprint(payload.tool, state.creationDefaults) || defaultFootprint(payload.tool);
      const cx = payload.x0;
      const cy = payload.y0;
      rect = { x0: cx - width / 2, x1: cx + width / 2, y0: cy - depth / 2, y1: cy + depth / 2 };
    }
  }
  // 房间类型的基础高度（2026-12-13 用户口径）：初始点击位置下面的能站面 → 选中层的层底 → 1F。
  // 不再走下面那条「同层最低地面 / 区域底面」的兜底（那条仍留给通道 / 桥 / 装饰）。
  const roomBase = isRoomTypeTool(payload.tool)
    ? roomBaseZ({
      shapes: state.model.shapes || [],
      levels: state.model.levels || [],
      levelIndex: state.levelFilter,
      point: createStartPoint(payload, rect),
    })
    : null;
  const z = roomBase
    ? roomBase.z
    : (foundArea
      ? Math.max(foundArea.aabb[4], Math.min(foundArea.aabb[5], walkableTopFor(foundArea, levelIndex, rect)))
      : walkableTopFor(null, levelIndex, rect));
  // 房间类型的基高不在找回区域的高度范围里（点的是别层 / 更高的面），或者区域里放不下墙 ——
  // 这个区域不算数：否则 fitRectToArea 会把框收进别层，createRoom / createPolyRoom 又按区域净高拒建。
  const walledRoom = payload.tool === 'room' || payload.tool === 'polyroom';
  const areaFits = !roomBase || !foundArea || (
    z >= foundArea.aabb[4] - 1e-6
    && (walledRoom ? z + MIN_WALL_HEIGHT <= foundArea.aabb[5] + 1e-6 : z <= foundArea.aabb[5] + 1e-6)
  );
  const area = areaFits ? foundArea : null;
  const metrics = state.model.metrics;
  const ctx = {
    metrics, area, z, direction: payload.direction || 'x',
    // 可交互门落点要绑本工程副本（门01 的 BI0x），副本表只在渲染层有。
    copies: (state.protoState && state.protoState.copies) || [],
    ...toolCreateCtx(payload.tool, state.creationDefaults),
  };
  // 关卡骨架里新建房间只出空盒子（地板 + 四面墙），不带默认门（2026-12-19 用户拍板）。
  if (state.skeleton && payload.tool === 'room') ctx.noDoor = true;
  snapshot();
  let result = null;
  let note = '';
  if (payload.tool === 'room') {
    // 无区域：rect 原样用（不收边）；fitRectToArea 的语义不动
    const fitted = area ? fitRectToArea(rect, area) : { ok: true, rect: normRect(rect), clamped: false };
    if (!fitted.ok) { state.history.pop(); toast(fitted.reason, 'bad'); return false; }
    result = createRoom(state.doc, fitted.rect, ctx);
    note = fitted.clamped ? ' · 已收进区域' : '';
  } else if (payload.tool === 'corridor') {
    // TASK-036：草稿点第三分量是「相对起点的累计爬升」。
    // 2026-12-13：起点高度 = 第一点点中的构件顶面（payload.startZ，TAB 切「仅地面 / 任意组件」）；
    // 没点中 / 点空才是原来的一层地面 ctx.z。
    const rawStart = payload.startZ;
    const startZ = rawStart == null || !Number.isFinite(Number(rawStart)) ? ctx.z : Number(rawStart);
    const corridorPath = payload.path.map((p) => [
      p[0],
      p[1],
      startZ + (Number.isFinite(Number(p[2])) ? Number(p[2]) : 0),
    ]);
    result = createCorridor(state.doc, corridorPath, {
      ...ctx,
      z: startZ,
      wallHeight: Number(state.toolWallHeight) || ctx.wallHeight || 3,
      width: toolPathWidth('corridor', state.creationDefaults) || ctx.width || 2.4,
    });
    linkNewSpan(state.doc, result && result.tool, payload);
  } else if (payload.tool === 'polyroom') {
    result = createPolyRoom(state.doc, payload.path, ctx);
  } else if (payload.tool === 'platform') {
    // 矩形平台：没有墙的房间 —— 只有地面 + 板厚，不带门。
    const fitted = area ? fitRectToArea(rect, area) : { ok: true, rect: normRect(rect), clamped: false };
    if (!fitted.ok) { state.history.pop(); toast(fitted.reason, 'bad'); return false; }
    result = createPlatform(state.doc, fitted.rect, ctx);
    note = fitted.clamped ? ' · 已收进区域' : '';
  } else if (payload.tool === 'polyplatform') {
    result = createPolyPlatform(state.doc, payload.path, ctx);
  } else if (payload.tool === 'mountain') {
    result = createMountain(state.doc, payload.path, ctx);
  } else if (payload.tool === 'wall') {
    const fitted = area
      ? fitRectToArea(padThinRect(rect, 0.3), area)
      : { ok: true, rect: normRect(padThinRect(rect, 0.3)), clamped: false };
    if (!fitted.ok) { state.history.pop(); toast(fitted.reason, 'bad'); return false; }
    // 装饰贴地 + 挂载：落点下面有承托面就贴上去；没有也照放（停在落点高度、不挂载）
    const groundZ = decorPlacementZ(fitted.rect, levelIndex);
    result = createWall(state.doc, fitted.rect, payload.direction || 'x', {
      ...ctx, z: groundZ == null ? ctx.z : groundZ, hostToolId: decorHostForRect(fitted.rect, levelIndex),
    });
    note = fitted.clamped ? ' · 已收进区域' : '';
  } else if (payload.tool === 'railing') {
    const fitted = area
      ? fitRectToArea(padThinRect(rect, 0.3), area)
      : { ok: true, rect: normRect(padThinRect(rect, 0.3)), clamped: false };
    if (!fitted.ok) { state.history.pop(); toast(fitted.reason, 'bad'); return false; }
    // 与其它装饰同一套贴地 + 挂载：落在承托面上挂给宿主，没有也照放。
    const groundZ = decorPlacementZ(fitted.rect, levelIndex);
    result = createRailing(state.doc, fitted.rect, payload.direction || 'x', {
      ...ctx, z: groundZ == null ? ctx.z : groundZ, hostToolId: decorHostForRect(fitted.rect, levelIndex),
    });
    note = fitted.clamped ? ' · 已收进区域' : '';
  } else if (payload.tool === 'door') {
    // 无区域：门就放在拖框中心，不拿区域框去 clamp
    const mx = (rect.x0 + rect.x1) / 2;
    const my = (rect.y0 + rect.y1) / 2;
    const cx = area ? Math.max(area.aabb[0] + 0.2, Math.min(area.aabb[1] - 0.2, mx)) : mx;
    const cy = area ? Math.max(area.aabb[2] + 0.2, Math.min(area.aabb[3] - 0.2, my)) : my;
    result = createDoor(state.doc, [cx, cy], payload.direction || 'x', ctx);
    if (result && result.ok && !result.attached) note = ' · 自由门（附近没有墙）';
  } else if (payload.tool === MECH_DOOR_TYPE) {
    // 可交互门（2026-12-31）：挂墙开洞（不物化门板）+ 洞口自动记一处「机关_门01」落点。
    const mx = (rect.x0 + rect.x1) / 2;
    const my = (rect.y0 + rect.y1) / 2;
    const cx = area ? Math.max(area.aabb[0] + 0.2, Math.min(area.aabb[1] - 0.2, mx)) : mx;
    const cy = area ? Math.max(area.aabb[2] + 0.2, Math.min(area.aabb[3] - 0.2, my)) : my;
    result = createMechDoor(state.doc, [cx, cy], payload.direction || 'x', ctx);
    if (result && result.ok) note = ' · 已开洞 + 记一处 机关_门01 落点';
    if (result && !result.ok) {
      // 尺寸 / 没墙这类拒绝照旧走下面的红字失败提示（不裁剪、不落半成品）。
      state.history.pop();
      toast(result.reason || '这扇可交互门挂不上墙', 'bad');
      return false;
    }
  } else if (payload.tool === 'cylinder') {
    const fitted = area
      ? fitRectToArea(padThinRect(rect, 0.3), area)
      : { ok: true, rect: normRect(padThinRect(rect, 0.3)), clamped: false };
    if (!fitted.ok) { state.history.pop(); toast(fitted.reason, 'bad'); return false; }
    // 装饰贴地 + 挂载：圆柱落在承托面上并挂给托住它的构件；没有面也照放（不挂载）
    const groundZ = decorPlacementZ(fitted.rect, levelIndex);
    result = createCylinder(state.doc, fitted.rect, {
      ...ctx, z: groundZ == null ? ctx.z : groundZ, hostToolId: decorHostForRect(fitted.rect, levelIndex),
    });
    note = fitted.clamped ? ' · 已收进区域' : '';
  } else if (payload.tool === 'ledge') {
    // D1 §9.3.4：窄檐必须挂墙 —— 拖框中心当墙面落点，附近没墙由 createLedge 拒绝
    // （返回 ok:false + reason「附近没有墙：窄檐必须挂在墙上」，统一走下面那条失败提示）。
    const cx0 = (rect.x0 + rect.x1) / 2;
    const cy0 = (rect.y0 + rect.y1) / 2;
    result = createLedge(state.doc, [cx0, cy0], payload.direction || 'x', ctx);
    if (result && result.ok && result.host) note = ' · 已挂墙';
  } else if (payload.tool === 'bridge' || payload.tool === 'brokenbridge') {
    // 同通道（TASK-036）：草稿点第三分量是「相对起点的累计爬升」，叠到统一基准面 z 上。
    // 2026-12-13：起点高度跟第一点点中的构件走（payload.startZ），与通道同一口径。
    const rawStart = payload.startZ;
    const startZ = rawStart == null || !Number.isFinite(Number(rawStart)) ? ctx.z : Number(rawStart);
    const spanPath = payload.path.map((p) => [
      p[0],
      p[1],
      startZ + (Number.isFinite(Number(p[2])) ? Number(p[2]) : 0),
    ]);
    // §9.3.3：桥默认无侧墙（默认参数里 wallThickness = 0，可在「构件默认参数」里改）；栏杆同理由默认值决定。
    const spanCtx = { ...ctx };
    result = payload.tool === 'bridge'
      ? createBridge(state.doc, spanPath, spanCtx)
      : createBrokenBridge(state.doc, spanPath, spanCtx);
    linkNewSpan(state.doc, result && result.tool, payload);
  } else if (payload.tool === 'porch' || payload.tool === 'window') {
    // 同门：门窗族都挂墙，取拖框中心并在区域内夹 0.2 m；sill / height 等留给记录默认值。
    const mx = (rect.x0 + rect.x1) / 2;
    const my = (rect.y0 + rect.y1) / 2;
    const cx = area ? Math.max(area.aabb[0] + 0.2, Math.min(area.aabb[1] - 0.2, mx)) : mx;
    const cy = area ? Math.max(area.aabb[2] + 0.2, Math.min(area.aabb[3] - 0.2, my)) : my;
    result = payload.tool === 'porch'
      ? createPorch(state.doc, [cx, cy], payload.direction || 'x', ctx)
      : createWindow(state.doc, [cx, cy], payload.direction || 'x', ctx);
    if (result && result.ok && !result.attached) {
      note = ` · 自由${toolLabel(payload.tool)}（附近没有墙）`;
    }
  } else if (payload.tool === 'stair') {
    // 楼梯（2026-12-17）：像通道一样按起点 / 终点两点建；底高跟起点（payload.startZ）走，挂给起点托着的宿主。
    if (!Array.isArray(payload.path) || payload.path.length < 2) {
      state.history.pop();
      toast('楼梯需要起点和终点两个点', 'bad');
      return false;
    }
    const rawStart = payload.startZ;
    const startZ = rawStart == null || !Number.isFinite(Number(rawStart)) ? ctx.z : Number(rawStart);
    const first = payload.path[0];
    const startRect = {
      x0: Number(first[0]) - 0.01, x1: Number(first[0]) + 0.01,
      y0: Number(first[1]) - 0.01, y1: Number(first[1]) + 0.01,
    };
    const hostToolId = typeof payload.startHost === 'string' && payload.startHost
      ? payload.startHost : decorHostForRect(startRect, levelIndex);
    // 3D 里最后点中一个比起点高的能站面：最上一级对齐那个面的高度（终点对高）。
    const rawEnd = payload.endZ;
    const endZ = rawEnd == null || !Number.isFinite(Number(rawEnd)) ? null : Number(rawEnd);
    const riseTarget = endZ != null && endZ - startZ > 0.05 ? endZ - startZ : undefined;
    result = createStair(state.doc, payload.path, { ...ctx, z: startZ, hostToolId, riseTarget });
    if (result && result.ok && riseTarget != null) note = ' · 已对齐终点高度';
  } else if (payload.tool === 'cone' || payload.tool === 'cube' || payload.tool === 'deck') {
    const fitted = area
      ? fitRectToArea(padThinRect(rect, 0.3), area)
      : { ok: true, rect: normRect(padThinRect(rect, 0.3)), clamped: false };
    if (!fitted.ok) { state.history.pop(); toast(fitted.reason, 'bad'); return false; }
    // 装饰贴地 + 挂载：圆锥 / 立方体 / 平台落在承托面上；没有面也照放（停在落点高度、不挂载）
    const groundZ = decorPlacementZ(fitted.rect, levelIndex);
    const hostToolId = decorHostForRect(fitted.rect, levelIndex);
    result = payload.tool === 'cone'
      ? createCone(state.doc, fitted.rect, { ...ctx, z: groundZ == null ? ctx.z : groundZ, hostToolId })
      : payload.tool === 'cube'
        ? createCube(state.doc, fitted.rect, { ...ctx, z: groundZ == null ? ctx.z : groundZ, hostToolId })
        : createDeck(state.doc, fitted.rect, { ...ctx, z: groundZ == null ? ctx.z : groundZ, hostToolId });
    note = fitted.clamped ? ' · 已收进区域' : '';
  }
  if (!result || !result.ok) {
    state.history.pop();
    toast((result && result.reason) || '没有生成构件', 'bad');
    return false;
  }
  const refs = result.refs && result.refs.length ? result.refs : [];
  // 可交互门没有门板构件：选中洞口那处机关落点（右栏就是它的门宽 / 门高两行）。
  setFocusedSelection(result.placement
    ? { type: 'proto', id: result.placement.id }
    : (refs[0] ? { type: 'shape', id: refs[0].id } : null));
  state.dirty = true;
  // 一次只建一件（2026-12-12 用户口径）：建成功就退出武装，再建得重新点工具。
  // 失败路径（上面几处 return false）不退，方便在原地重试。
  const disarmed = disarmTool();
  // 建工具也不再按整关重新适配：视角留在原处（新工具就是刚拖出来的那块地），
  // 跑出画面才补一次最小平移 —— 「建完通道画面跳一下」原来是 commitEdit 重新适配 +
  // 后面那次 setModel 再 fitView 一次，两下都去掉。
  commitEdit();
  renderAll();
  if (state.view === '2d' && view2d && state.selection) view2d.reveal(state.selection);
  if (state.view === '3d' && view3d) view3d.reveal();
  const count = refs.length > 1 ? `（${refs.length} 件）` : '';
  const extra = result.attached ? ' · 已断墙' : '';
  const quit = disarmed ? ' · 已退出创建' : '';
  toast(`已建${toolLabel(payload.tool)}${count} · ${area ? area.id : '无区域'}${note}${extra}${quit}`, 'ok');
  return true;
}

// ---------- 打开 / 保存 / 校验 ----------

/**
 * 载入另一份关卡前：几何改动还没保存就先问一句，别默默丢掉。
 * 单实例下「再开一个关卡」就是把当前窗口换成那份，所以这里必须拦。
 */
function guardLevelDirty(then) {
  if (!state.dirty || !state.file) { then(); return; }
  const name = escapeHtml(state.file.split(/[\\/]/).pop());
  openModal({
    id: 'level-dirty-open',
    title: '关卡有未保存的改动',
    tone: 'danger',
    body: `<p><code>${name}</code> 改过但还没保存；打开别的关卡会丢掉这些改动。</p>
      <p>想留着就选「保存后打开」，不想留就「丢掉改动并打开」。</p>`,
    actions: [
      { choice: 'cancel', label: '取消', kind: 'ghost' },
      { choice: 'discard', label: '丢掉改动并打开', kind: 'ghost' },
      { choice: 'save', label: '保存后打开', kind: 'primary' },
    ],
    onChoice: (choice) => {
      if (choice === 'discard') then();
      if (choice === 'save') save().then((ok) => { if (ok) then(); });
    },
  });
}

/** 装饰门提示的记账：同一关卡文件本次会话只提示一次（按文件路径，没路径按关卡号）。 */
const decorativeDoorTipSeen = new Set();

function loadLevel(payload, projectInfo, options = {}) {
  finishInlineFieldEdit();
  if (!payload || !payload.doc) {
    toast(payload && payload.error ? `JSON 解析失败：${payload.error}` : '读不到关卡数据', 'bad');
    return;
  }
  if (!isLevelDoc(payload.doc)) {
    const name = String((payload.file || '').split(/[\\/]/).pop() || '这个文件');
    const got = payload.doc && payload.doc.schema ? String(payload.doc.schema) : '（没有 schema 字段）';
    openModal({
      id: 'bad-level',
      title: '这不是关卡数据',
      tone: 'danger',
      body: `<p><code>${escapeHtml(name)}</code> 的 schema 是 <code>${escapeHtml(got)}</code>，不是 <code>${LEVEL_SCHEMA}</code>，没有载入。</p>
        <p>关卡文件应以 <code>${LEVEL_SCHEMA}</code> 开头；标尺规格、构建包、状态文件都不是关卡，不能当关卡打开。</p>`,
      actions: [{ choice: 'ok', label: '知道了', kind: 'primary' }],
    });
    return;
  }
  if (!options.forceDoc && docDirty()) {
    openModal({
      id: 'doc-dirty-load',
      title: '文档有未保存的改动',
      body: '<p>载入新关卡会丢掉文档编辑框里的改动。</p>',
      actions: [
        { choice: 'cancel', label: '取消', kind: 'ghost' },
        { choice: 'discard', label: '丢改动并载入', kind: 'primary' },
      ],
      onChoice: (choice) => {
        if (choice === 'discard') {
          resetDocEditor();
          loadLevel(payload, projectInfo, { forceDoc: true });
        }
      },
    });
    return;
  }
  // 换关卡无条件重置：预览停表、按钮回 off（不沿用上一关的预览），选点模式也退出。
  stopPatrolPreview();
  endPatrolPick({ silent: true });
  endRouteTool({ silent: true });
  endGuidePicks({ silent: true });
  if (state.goalPlace) endGoalPlace({ silent: true });
  if (state.goalLinkMid) endGoalLink({ silent: true });
  state.goalEditing = null;
  state.goalHoverMid = '';
  state.goalSortDrag = '';
  goalDrag = null;
  const previousFile = state.file;
  const sameFile = Boolean(previousFile && payload.file && previousFile === payload.file);
  if (!sameFile) {
    // 换关卡：实时节点 / 组件换绑 / 高度红字都作废；同一份文件重载（保存后回读）要保留
    state.liveFlowNodes = null;
    state.flowFileNodes = null;
    flowFileKey = '';
    conceptSyncSig = '';
    state.flowCellRemap = {};
    state.figWarn = null;
    // 换关卡：概括图的实时图元缓存跟着作废（同一份文件重载 / 保存后回读要保留）
    clearConceptLive();
  }
  state.doc = payload.doc;
  state.summonAssignIds = [];
  // 换 / 重载关卡：概念图图片缓存作废重读（不同工程可能用同名相对路径）。
  state.conceptImages = {};
  state.conceptImageLoading = {};
  state.conceptPick = '';
  // 怪物设计页面的效果图缓存同样作废（不同工程可能用同名相对路径）；展开 / 草稿 / 两级选择一并清空。
  state.monsterPage = { open: [], tierFilter: '', query: '', draft: null, draftError: '', focusName: '', images: {}, imageLoading: {} };
  state.linkPick = null;
  // 2026-12-13 用户拍板：单独创建的墙不再支持隐藏 —— 老数据里残留的 hiddenWalls 载入时清掉，
  // 那几面墙回到显示中，保存时也不会再写回这个字段。
  stripLegacyWallHides(state.doc);
  // 2026-12-17：上一版矩形 stair（footprint / height）载入时迁成两点路径（保持旧总高与路径长）。
  const legacyStairsMigrated = migrateLegacyStairs(state.doc);
  // 老关卡没有 endAnchor：按「端点压在房间 / 平台上、高度也贴在地面」补一次联通关系。
  // 只改内存，不标 dirty —— 用户真的动过、保存时才把锚写进文件。
  linkSpanAnchorsOnLoad(state.doc);
  // 气泡图的外层场景气泡跟流程节点对齐（首次载入只补数据、不标 dirty）。
  try { syncFlowBubbles(state.doc); } catch { /* 旧数据坏了也不挡载入 */ }
  state.file = payload.file;
  state.sha = payload.sha256;
  // 换到一份关卡：把这份关卡记下的取景挂起，等各画布第一次可见时还回去。
  // 同一份文件保存后回读（sameFile）不动它 —— 那一趟照旧由各视图保住当前画面。
  if (!sameFile) pendingViewMemory = { ...(viewMemory[state.file || ''] || {}) };
  state.savedSignature = contentSignature(state.doc);
  // 迁移过的旧 stair 要让下一次 Ctrl+S 真的写盘：把已保存签名当空（内容与磁盘不一致）。
  if (legacyStairsMigrated) state.savedSignature = '';
  state.project = projectInfo || null;
  setFocusedSelection(null);
  state.wallQuick = null;
  state.tool = '';
  // 关卡引导的界面状态跟着换关卡清掉（筛选 / 分类草稿 / 创建前选区 / 开发项检查子页）。
  state.guidePendingLinks = [];
  state.guideFilter = '';
  state.guideChildrenOn = false;
  state.guideCatDraft = null;
  state.devCheck.tab = 'stages';
  state.devCheck.guideFilters = { category: '', verdict: '', devStatus: '', q: '' };
  // 换 / 载入关卡：上一次会话里的联通关系全部按新关卡的锚重来（见下面 loadLevel 的补链）。
  state.concept = blankConcept();
  state.history.length = 0;
  state.future.length = 0;
  state.dirty = legacyStairsMigrated;
  state.issues = [];
  state.validation = { status: 'idle', at: '', message: '' };
  state.docs = {
    catalog: null, file: '', loadedFile: '', loading: '', html: '', headings: [], error: '',
    text: '', mtime: 0, eol: '\n', bom: false, editing: false, preview: false, draft: null, saving: false,
  };
  state.flowScenes = blankFlowScenes();
  state.figArea = '';
  state.figErr = '';
  // 换关卡：量尺是临时读数，跟着作废（不写盘，不必留）。
  state.measure.points = [];
  state.measure.hover = null;
  figLoadedKey = '';
  rebuild();
  // 关卡 metrics 变了（改了 3C 数值后重载 / 外部改文件）：没单独调整过的可交互门跟着重算尺寸。
  applyMetricsToMechDoors();
  // 楼层条 / 会话里的层号可能已经不存在（新数据没这一层）：对账回「全部」
  state.levelFilter = clampLevelFilter(state.model && state.model.levels, state.levelFilter);
  // 关卡换了：阶段 5 可能被这份数据关掉，先把页签收回来再画。
  normalizeWorkspace();
  // 换关卡是「重新适配」的唯一入口之一：2D 按新数据的 bounds 重排，别拿上一份关卡的取景继续用。
  // 同一份文件重载（保存后回读）仍保住当前画面 —— 那是编辑链路，走 keepViewOnBoundsChange。
  if (!sameFile && view2d) view2d.refitNext();
  // 3D 同口径：换关卡才允许下一次进 3D 重新适配；同一关里改 / 选东西都保镜头。
  if (!sameFile) view3dLevelFramed = false;
  const kind = figureKindForStage(stageByNo(state.stage));
  if (kind) state.figKind = kind;
  renderAll();
  if (!sameFile && bubbleView) bubbleView.refit();
  // 关卡换了：量尺点上一次记的高度 / 吸附缓存都作废，两个视图一起清。
  syncMeasureViews();
  // 关卡换了：把新数据里的流程图节点 / 区域推给已经载入的 drawio（没就绪的会在 hello 里拿到）
  syncEditorData();
  // 老关卡提示一次（2026-12-31 批次②b）：关卡里还有装饰门（type 'door'，不能开）就提示一次；
  // 同一关卡文件本次会话只提示一次，不拦载入、不改数据。
  const decoTip = decorativeDoorTip(state.model, state.file || (state.model && state.model.levelId) || '', decorativeDoorTipSeen);
  if (decoTip) toast(decoTip);
  persistSession();
  syncMenu();
  // 楼层只认流程图区间：载入后先把落在所有带外的区域 / 构件 / 标记直接删（备份 + 版本锁）。
  // 删完 applyFloorPrune 里已经存盘并跑过一次校验，这里不再重复校验。
  // 骨架模式下 model.levels 被清空（不按楼层过滤），这里直接从文档派生出楼层带，别把带外清理也跳过。
  const banded = deriveLevels(state.doc).some((level) => level && Number.isFinite(Number(level.zmax)));
  if (state.file && api && !PREVIEW && banded) {
    pruneOutOfBand().then((done) => { if (!done) validateNow(); });
  } else if (state.file) {
    validateNow();
  }
  if (api) refreshCatalog().then(() => { renderStageHost(); renderSide(); ensureFlowFileNodes(); });
  if (api && api.conceptSyncKeywords) void syncConceptKeywordsDoc();
  // 模型库是主进程按工程目录读的；和关卡加载并行，回来后再把标记上的模型解析进两个视口。
  if (api) refreshProtoState();
  if (api && api.ready) {
    api.ready({
      levelId: state.model ? state.model.levelId : '',
      version: state.model ? state.model.version : 0,
      areas: state.model ? state.model.areas.length : 0,
      shapes: state.model ? state.model.shapes.length : 0,
      markers: state.model ? state.model.markers.length : 0,
      file: state.file,
    });
  }
}

// ---------- 新建关卡 / 老关卡自动播种内置机关（批次③b-1） ----------

/** 从已有的 <编号>_Level.json 推下一个没被占用的编号（L01 → L02）；推不出来返回空串。 */
function suggestNextLevelId(levels) {
  const ids = (Array.isArray(levels) ? levels : [])
    .map((file) => String(file || '').split(/[\\/]/).pop())
    .filter((name) => name.endsWith('_Level.json'))
    .map((name) => name.slice(0, -'_Level.json'.length))
    .filter(Boolean);
  const used = new Set(ids);
  const groups = new Map();
  for (const id of ids) {
    const m = /^([^\d]*)(\d+)$/.exec(id);
    if (!m) continue;
    const prefix = m[1];
    const row = groups.get(prefix) || { num: 0, width: m[2].length, count: 0 };
    row.num = Math.max(row.num, Number(m[2]));
    row.width = Math.max(row.width, m[2].length);
    row.count += 1;
    groups.set(prefix, row);
  }
  let pick = null;
  for (const [prefix, row] of groups) {
    if (!pick || row.count > pick.row.count) pick = { prefix, row };
  }
  if (!pick) return '';
  let n = pick.row.num + 1;
  let candidate = pick.prefix + String(n).padStart(pick.row.width, '0');
  while (used.has(candidate)) {
    n += 1;
    candidate = pick.prefix + String(n).padStart(pick.row.width, '0');
  }
  return candidate;
}

/** 新建关卡前校验编号：返回 '' = 通过；否则返回给用户看的原因（与 scripts/new_level.py 的口径一致）。 */
function newLevelIdProblem(levelId, levels) {
  const id = String(levelId == null ? '' : levelId).trim();
  if (!id) return '先给关卡编号，再点创建';
  if (/[\\/:*?"<>|]/.test(id)) return `关卡编号里不能有路径符号（\\ / : * ? " < > |）：${id}`;
  const want = `${id}_Level.json`.toLowerCase();
  const clash = (Array.isArray(levels) ? levels : [])
    .find((file) => String(file || '').split(/[\\/]/).pop().toLowerCase() === want);
  if (clash) return `这个编号已经有关卡了：${clash}，换个编号`;
  return '';
}

/** 内置机关播种记账：同一关卡文件本次会话只提示一次。 */
const builtinSeedTipSeen = new Set();

/**
 * 打开关卡前补内置机关（工程副本 + 本关设计卡）。
 * 缺不缺由主进程 JS 先判断（seed-builtin 会无条件重写整份关卡文件）；齐了不跑 Python、文件一个字节不改。
 * 失败不挡打开：关卡照常返回，只给一条说明提示（左栏 4 个机关按钮这次用不了 + 原因）。
 */
async function seedBuiltinBeforeOpen(projectDir, levelPayload) {
  if (!api || !levelPayload || !levelPayload.file || !projectDir || !api.seedBuiltin) return levelPayload;
  let out = null;
  try { out = await api.seedBuiltin({ projectDir, levelFile: levelPayload.file }); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
  if (!out) return levelPayload;
  const key = levelPayload.file;
  if (!out.ok) {
    if (!builtinSeedTipSeen.has(key)) {
      builtinSeedTipSeen.add(key);
      toast(`这个关卡的内置机关没补上：左栏 4 个机关按钮这次用不了（${out.error || '原因不明'}）`, '');
    }
    return levelPayload;
  }
  if (!out.seeded) return levelPayload;
  const added = (Array.isArray(out.needs) ? out.needs : []).filter((row) => row && row.created === true).length;
  if (added && !builtinSeedTipSeen.has(key)) {
    builtinSeedTipSeen.add(key);
    toast(`已给这个关卡补上 ${added} 张内置机关设计卡`, 'ok');
  }
  // 播种改写了关卡文件：重新读回再交给 loadLevel（文件里已经有新的设计卡与副本绑定）。
  try {
    const fresh = await api.readLevel(levelPayload.file);
    return fresh || levelPayload;
  } catch { return levelPayload; }
}

/** 「新建关卡…」：编号校验 → new_level.py（带 metrics + 内置 5 机关）→ 读回并打开 → 刷新原型库状态。 */
async function createNewLevel(projectDir, draft) {
  const levelId = String((draft && draft.levelId) || '').trim();
  const name = String((draft && draft.name) || '').trim();
  let info = null;
  try { info = await api.scanProject(projectDir); } catch { info = null; }
  const levels = (info && Array.isArray(info.levels)) ? info.levels : ((state.project && state.project.levels) || []);
  const problem = newLevelIdProblem(levelId, levels);
  if (problem) { toast(problem, 'bad'); return; }
  let out = null;
  try { out = await api.newLevel({ projectDir, levelId, name }); } catch (error) { out = { ok: false, error: String((error && error.message) || error) }; }
  if (!out || out.ok !== true || out.created !== true) {
    const why = out && out.created === false
      ? `这个编号已经有关卡了：${out.levelFile || ''}，换个编号`
      : String((out && out.error) || '新建关卡失败');
    toast(why, 'bad');
    return;
  }
  const levelFile = out.levelFile || '';
  let payload = null;
  try { payload = await api.readLevel(levelFile); } catch (error) { payload = { file: levelFile, error: String((error && error.message) || error) }; }
  if (!payload || !payload.doc) { toast((payload && payload.error) || '新关卡读不出来', 'bad'); return; }
  let fresh = null;
  try { fresh = await api.scanProject(projectDir); } catch { fresh = null; }
  const projectInfo = fresh && fresh.dir ? fresh : { ...(state.project || {}), dir: projectDir };
  loadLevel(payload, projectInfo);
  await refreshProtoState();
  toast(`已新建关卡 ${levelId}，内置 5 个机关已登记好`, 'ok');
}

/** 顶栏「新建关卡…」：没打开工程先红字提示；有未保存改动走 guardLevelDirty；弹框填编号 / 关卡名。 */
function openNewLevel() {
  if (!api) return;
  const dir = projectDirOf();
  if (!state.project || !dir) {
    toast('先打开一个工程，再新建关卡', 'bad');
    return;
  }
  guardLevelDirty(() => {
    const levels = Array.isArray(state.project.levels) ? state.project.levels : [];
    state.newLevelDraft = { levelId: suggestNextLevelId(levels), name: '' };
    openModal({
      id: 'new-level',
      title: '新建关卡',
      body: `<div class="field"><label>关卡编号</label><input id="newLevelId" type="text" value="${escapeHtml(state.newLevelDraft.levelId)}" placeholder="例如 L02"/>${MODAL_ERROR_SLOT}</div>
        <div class="field"><label>关卡名（可空）</label><input id="newLevelName" type="text" value="" placeholder="默认同编号"/></div>
        <div class="muted small">落点：BuildWhiteboxTool/&lt;编号&gt;_Level.json；自动登记内置 5 个机关（BI01–BI05）。</div>`,
      actions: [
        { choice: 'cancel', label: '取消', kind: 'ghost' },
        { choice: 'ok', label: '创建', kind: 'primary' },
      ],
      // 点「创建」先同步校验编号（与 suggestNextLevelId 同源）：不通过就拦下，弹窗不关、输入不动。
      beforeChoice: (choice) => {
        if (choice !== 'ok') return '';
        const levels = Array.isArray(state.project.levels) ? state.project.levels : [];
        return newLevelIdProblem((state.newLevelDraft || {}).levelId, levels);
      },
      onChoice: (choice) => {
        const picked = { ...(state.newLevelDraft || {}) };
        state.newLevelDraft = null;
        if (choice === 'ok') void createNewLevel(dir, picked);
      },
      onClose: () => { state.newLevelDraft = null; },
    });
  });
}

async function openProject() {
  if (!api) return;
  guardLevelDirty(async () => {
    const info = await api.openProject();
    if (!info) return;
    if (info.level) {
      const level = await seedBuiltinBeforeOpen(info.dir || '', info.level);
      loadLevel(level, info);
      return;
    }
    if (!info.levels.length) {
      toast('这个目录里没找到 BuildWhiteboxTool/*_Level.json', 'bad');
      return;
    }
    const first = await api.readLevel(info.levels[0]);
    const level = await seedBuiltinBeforeOpen(info.dir || '', first);
    loadLevel(level, info);
    if (info.levels.length > 1) toast(`找到 ${info.levels.length} 份关卡，已打开 ${info.levels[0].split(/[\\/]/).pop()}`);
  });
}

async function openFile() {
  if (!api) return;
  guardLevelDirty(async () => {
    const res = await api.openLevelDialog();
    if (!res) return;
    const dir = (res.project && res.project.dir) || res.dir || '';
    const level = await seedBuiltinBeforeOpen(dir, res.level);
    loadLevel(level, res.project);
  });
}

function reloadLevel() {
  if (!api || !state.file) return Promise.resolve(false);
  return api.readLevel(state.file).then((level) => {
    loadLevel(level, state.project);
    return true;
  });
}

/** 顶栏菜单的勾选态交给主进程：「设置 → 概括鸟瞰图」勾选 / 置灰，「设置 → 外观」单选深色还是浅色。 */
function syncMenu() {
  if (!api || !api.syncMenu) return;
  api.syncMenu({
    hasLevel: Boolean(state.doc && state.file),
    conceptPlan: conceptPlanOn(),
    theme: normalizeTheme(state.theme),
  });
}

/**
 * 改阶段 5 的启停：写进 `level.json` 的 `meta.conceptPlanEnabled` 再走正常保存（版本 +1、乐观锁）。
 * 关掉时先离开页签，免得保存途中又画一次不显示的页签。
 */
async function setConceptPlan(enabled) {
  if (PREVIEW || !api) return false;
  if (!state.doc || !state.file) {
    toast('先打开一份关卡，才能改「概括鸟瞰图」开关', 'bad');
    syncMenu();
    return false;
  }
  const want = Boolean(enabled);
  if (conceptPlanOn() === want) { syncMenu(); return true; }
  snapshot();
  state.doc.meta = { ...(state.doc.meta || {}), [CONCEPT_PLAN_META_KEY]: want };
  state.dirty = true;
  if (!want && state.stage === '6') setStage(DEFAULT_WORKSPACE_STAGE);
  const ok = await save();
  syncMenu();
  if (!ok) return false;
  toast(want
    ? '已启用概括鸟瞰图：页签已显示，后续阶段 5 照做'
    : '已关闭概括鸟瞰图：页签已隐藏，后续跳过阶段 5', 'ok');
  return true;
}

// ---------- 自动出图：只给概括图 / 路线图 / 区域图。流程图 2026-12-22 起不再自动重出 ----------
// 流程图由访谈确认后生成，之后在工作台里直接改（drawio ↔ level.json 保存即回写）。
// 以前保存后按数据变化自动重出流程图，会把手动摆好的位置 / 改过的文字盖掉；用户明确要求停掉。
function sameJsonSlice(a, b) { return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b); }
function areaDiagramSlice(doc, id) {
  const d = doc || {};
  return {
    area: (d.areas || []).find((a) => a && String(a.id) === String(id)) || null,
    markers: (d.birdseye && Array.isArray(d.birdseye.markers) ? d.birdseye.markers : []).filter((m) => m && String(m.areaId || '') === String(id)),
    shapes: (d.birdseye && Array.isArray(d.birdseye.shapes) ? d.birdseye.shapes : []).filter((s) => s && String(s.areaId || '') === String(id)),
    sections: (Array.isArray(d.sections) ? d.sections : []).filter((s) => s && String(s.areaId || '') === String(id)),
    scenes: (Array.isArray(d.scenes) ? d.scenes : []).filter((s) => s && Array.isArray(s.areas) && s.areas.map(String).includes(String(id))),
  };
}

/** 只看会进图的字段：哪个变了就重出哪张；区域图逐区判。 */
function diagramChangeSet(before, after) {
  const prev = before || {};
  const next = after || {};
  const out = [];
  const areasChanged = !sameJsonSlice(prev.areas, next.areas);
  // 流程图不在这里重出：它是可编辑源，只在用户确认的访谈 / 明确操作后生成；保存数据绝不能盖它。
  const conceptOn = !(next.meta && next.meta.conceptPlanEnabled === false);
  const conceptMarkers = (d) => ((d.birdseye && d.birdseye.markers) || []).filter((m) => m && ['spawn', 'checkpoint', 'respawn'].includes(m.kind));
  if (conceptOn && (!sameJsonSlice(prev.scenes, next.scenes) || !sameJsonSlice(prev.topology, next.topology)
    || !sameJsonSlice(conceptMarkers(prev), conceptMarkers(next)) || areasChanged)) out.push({ view: 'concept' });
  for (const area of (Array.isArray(next.areas) ? next.areas : [])) {
    if (!area || !area.id) continue;
    if (!sameJsonSlice(areaDiagramSlice(prev, area.id), areaDiagramSlice(next, area.id))) out.push({ view: 'area', areaId: String(area.id) });
  }
  return out;
}

async function autoRegenerateViews(before, after) {
  if (!api || !api.docsGenerate || !state.file) return;
  const views = diagramChangeSet(before, after);
  if (!views.length) return;
  const label = { flow: '流程图', concept: '概括图', area: '区域图' };
  let ok = 0;
  const failed = [];
  for (const item of views) {
    try {
      const res = await api.docsGenerate({
        view: item.view, areaId: item.areaId || '',
        projectDir: projectDirOf(), levelJson: state.file,
        levelId: (state.doc && state.doc.meta && state.doc.meta.levelId) || '',
      });
      if (res && res.ok) ok += 1;
      else failed.push(`${label[item.view] || item.view}${item.areaId ? ' ' + item.areaId : ''}：${(res && (res.error || res.reason)) || '没生成'}`);
    } catch (error) {
      failed.push(`${label[item.view] || item.view}${item.areaId ? ' ' + item.areaId : ''}：${String((error && error.message) || error)}`);
    }
  }
  if (ok) toast(`已自动重出 ${ok} 张图`, 'ok');
  if (failed.length) toast(`有 ${failed.length} 张图没重出：${failed[0]}`, 'bad');
}

/** B2：保存成功后自动重跑 build_package.py，同目录 <编号>_构建包.json 跟着更新。 */
async function autoBuildPackage() {
  if (!api || !api.buildPackage || !state.file) return;
  try {
    const res = await api.buildPackage(state.file);
    if (res && res.ok) toast('已自动重建构建包', 'ok');
    else toast(`构建包没重建：${(res && res.error) || '未知原因'}`, 'bad');
  } catch (error) {
    toast(`构建包没重建：${String((error && error.message) || error)}`, 'bad');
  }
}

/** 保存确认「删除并保存」：先整点删除未关联投放点（一步撤销），留可追溯记录，再走正常保存。 */
async function saveAfterClearUnlinked() {
  if (!state.doc || !state.file || PREVIEW) return false;
  const version = state.doc.meta && state.doc.meta.version != null ? state.doc.meta.version : undefined;
  finishInlineFieldEdit();
  snapshot();
  const out = clearUnlinkedMarkers(state.doc) || { removed: [] };
  const removed = Array.isArray(out.removed) ? out.removed : [];
  if (!removed.length) { state.history.pop(); return save(); }
  state.dirty = true;
  commitEdit();
  renderAll();
  // 可追溯记录：优先写工程已有的机制 —— 整关备份（BuildWhiteboxTool/backup/）+ 变更记录（design/<编号>_变更记录.md）。
  try {
    if (api && api.backupLevel) await api.backupLevel({ file: state.file, tag: 'monster-clear' });
  } catch { /* 备份失败不拦保存 */ }
  try {
    if (api && api.monsterRecordClear) await api.monsterRecordClear({ levelJson: state.file, removed, version });
  } catch { /* 记录失败不拦保存 */ }
  toast(`已清除 ${removed.length} 个未关联投放点（可撤销），继续保存`, '');
  return save();
}

/** 把气泡图概念图的关键词同步进 design.md 的自动节（改词即同步；没变不写盘）。 */
async function syncConceptKeywordsDoc() {
  if (!api || !api.conceptSyncKeywords || !state.file || !state.doc) return { ok: false };
  const file = state.file;
  try {
    const res = await api.conceptSyncKeywords({ levelJson: file });
    if (state.file !== file) return res;
    if (res && res.ok && res.changed) refreshCatalog();
    if (!res || !res.ok) toast(`关键词没同步进设计文档：${(res && res.error) || '未知错误'}`, 'bad');
    return res || { ok: false };
  } catch (error) {
    toast(`关键词没同步进设计文档：${String((error && error.message) || error)}`, 'bad');
    return { ok: false };
  }
}

async function save() {
  finishInlineFieldEdit();
  if (!state.doc || !state.file || PREVIEW) return false;
  if (contentSignature(state.doc) === state.savedSignature) {
    // 内容与磁盘一致：不写盘、不 +1 版本（只改 meta.version / updatedAt 不算改动）
    state.dirty = false;
    renderTopbar();
    toast('没有改动，未写盘');
    return true;
  }
  // 保存前若还有未关联的六档投放点：弹一次确认（没有就不弹）。
  const unlinked = unlinkedMarkers(state.doc);
  if (unlinked.length) {
    openModal({
      id: 'save-unlinked-clear',
      title: `保存前会删除 ${unlinked.length} 个未关联投放点`,
      tone: 'danger',
      body: saveUnlinkedBodyHtml(state.doc, unlinked),
      actions: [
        { choice: 'cancel', label: '取消', kind: 'ghost' },
        { choice: 'clear-save', label: '删除并保存', kind: 'danger' },
      ],
      onChoice: (choice) => { if (choice === 'clear-save') void saveAfterClearUnlinked(); },
    });
    return false;
  }
  const beforeDoc = state.doc;
  const next = bumpVersion(cloneDoc(state.doc));
  const text = serialize(next);
  const res = await api.writeLevel({ file: state.file, text, expectSha: state.sha });
  if (!res || !res.ok) {
    if (res && res.reason === 'stale') {
      // 乐观锁冲突：走弹窗栈，不静默覆盖。
      openModal({
        id: 'save-conflict',
        title: '文件已被外部修改',
        tone: 'danger',
        body: `<p>这份 <code>${escapeHtml(state.file.split(/[\\/]/).pop())}</code> 在你编辑期间被外部改过，本次保存已拒绝。</p>
          <p>可以用 <code>python scripts/diff_level.py</code> 对比差异；要放弃本地改动就重新载入。</p>`,
        actions: [
          { choice: 'cancel', label: '继续编辑', kind: 'ghost' },
          { choice: 'reload', label: '重新载入', kind: 'primary' },
        ],
        onChoice: (choice) => { if (choice === 'reload') reloadLevel(); },
      });
    } else {
      toast(`保存失败：${(res && res.reason) || '未知原因'}`, 'bad');
    }
    return false;
  }
  state.doc = next;
  state.sha = res.sha256;
  state.savedSignature = contentSignature(state.doc);
  state.dirty = false;
  rebuild();
  renderAll();
  toast(`已保存 v${state.doc.meta.version}`, 'ok');
  validateNow();
  void autoRegenerateViews(beforeDoc, state.doc);
  void autoBuildPackage();
  void syncConceptKeywordsDoc();
  return true;
}

async function validateNow() {
  if (!api || !state.file) return;
  $('issueSummary').textContent = '校验中…';
  const res = await api.validate(state.file);
  if (!res || !res.ok) {
    state.validation = {
      status: res && res.unavailable ? 'unavailable' : 'error',
      at: '',
      message: (res && res.error) || '未知错误',
    };
    state.issues = [];
  } else {
    state.issues = res.issues;
    state.validation = {
      status: 'ok',
      at: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      message: '',
    };
  }
  rebuild();
  renderIssues();
  renderSide();
  renderRail();
  if (state.view === '2d' && view2d) view2d.setModel(state.model, state.selection);
  // 校验只换问题色 / 提示：不重新适配镜头（在校验前转好的视角要留着）。
  if (state.view === '3d' && view3d) view3d.setModel(state.model, state.selection, { keepCamera: true });
}

// ---------- 选中与定位 ----------
/** 选中集合变了以后要刷的东西：两个视图、右栏、页签 / 工具条、图层条。 */
function syncSelectionViews() {
  if (view2d) {
    view2d.setSelection(state.selection);
    view2d.setSelectionSet(state.selected);
  }
  if (view3d) {
    view3d.setSelection(state.selection);
    view3d.setSelectionSet(state.selected);
    updateGizmoCapabilities();
  }
  // 选点期间换成别的对象 / 取消选中：退出选点（选点只是界面模式，不关预览）。
  if (state.patrolPicking && !patrolPickStillValid()) {
    endPatrolPick({ silent: true });
  }
  // 逐区白盒：选中控件才出右栏属性；取消选中、或收起后不再自己冒出来。
  if (currentMode() === 'whitebox') {
    if (state.selected.length) {
      state.sideOpen = true;
      state.sideTab = 'props';
    } else if (state.sideTab === 'props') {
      state.sideOpen = false;
    }
  }
  applyLayout();
  renderSideHead();
  renderSide();
  renderToolRail();
  renderViewbar();
  // 参考层只跟楼层条：选中控件不再换参考层，只刷新工具落点提示。
  syncToolViews();
  updateRefRail();
  renderRoomWallsQuick();
  // 路线工具：连线的起点节点被删掉就退出。
  if (state.routeTool.mode && !routeToolStillValid()) endRouteTool({ silent: true });
  // 引导选点：选中的仍是那条引导且它还在就保持；换到别的对象 / 引导被删掉就退出。
  if (state.guideNodePick && !(state.selection && state.selection.type === 'guide' && state.selection.id === state.guideNodePick)) endGuideNodePick({ silent: true });
  if (state.guideChildPick && !(state.selection && state.selection.type === 'guide' && state.selection.id === state.guideChildPick)) endGuideChildPick({ silent: true });
  if (state.guideNodePick && !guidePickStillValid(state.guideNodePick)) endGuideNodePick({ silent: true });
  if (state.guideChildPick && !guidePickStillValid(state.guideChildPick)) endGuideChildPick({ silent: true });
  // 目标设计：关联模式只跟选中的那条中期目标走；换选中 / 被删掉就退出。
  if (state.goalLinkMid && !(state.selection && state.selection.type === 'goal-mid' && String(state.selection.id) === String(state.goalLinkMid))) {
    endGoalLink({ silent: true });
  }
  if (state.goalEditing && state.goalEditing.kind === 'mid' && !(state.selection && state.selection.type === 'goal-mid' && String(state.selection.id) === String(state.goalEditing.id))) {
    state.goalEditing = null;
  }
  if ($('goalLayer')) renderGoalOverlay();
  renderSelectionHeight();
  renderNearPanel();
}

/** 只换焦点（老代码里直接写 state.selection 的那些路径走这里）：集合收敛成这一件。
 *  真要加选走 select(ref, { add: true })；要整组换走 setSelectionSet。 */
function setFocusedSelection(ref) {
  state.selection = ref;
  state.selected = ref ? [{ type: ref.type, id: ref.id }] : [];
  // 焦点直接换走 / 被删掉（没有走 syncSelectionViews 的那些分支）也要退出选点，别把选点模式卡在不存在的东西上。
  if (state.patrolPicking && !patrolPickStillValid()) endPatrolPick({ silent: true });
  if (state.routeTool.mode && !routeToolStillValid()) endRouteTool({ silent: true });
  // 引导选点只跟当前这条引导走：焦点换走 / 取消选中 → 退出选点。
  if (state.guideNodePick && !(ref && ref.type === 'guide' && ref.id === state.guideNodePick)) endGuideNodePick({ silent: true });
  if (state.guideChildPick && !(ref && ref.type === 'guide' && ref.id === state.guideChildPick)) endGuideChildPick({ silent: true });
}

/** 把一个 ref 折成「单位」（同一间房的任一块墙 → 那个 group；裸构件保持 shape）。 */
function unitOfRef(ref) {
  if (!ref) return null;
  if (ref.type === 'group') return { type: 'group', id: ref.id };
  if (ref.type !== 'shape' || !state.model) return { type: ref.type, id: ref.id };
  const shape = (state.model.shapes || []).find((item) => item.id === ref.id);
  return shape && shape.group ? { type: 'group', id: shape.group } : { type: 'shape', id: ref.id };
}

/** 这一件在用户编组里吗？在就给出整组（用户编组优先于普通选中）。 */
function groupSelectionOf(ref) {
  const unit = unitOfRef(ref);
  if (!unit || !state.doc) return null;
  const group = groupOfUnit(state.doc, unit);
  if (!group) return null;
  return { group, units: (group.members || []).map((member) => ({ type: member.type, id: member.id })) };
}

/** 框选 / 全选时把编过组的成员换成整组（点一件就等于点整组）。 */
function expandGroupedRefs(refs) {
  const out = [];
  for (const ref of refs || []) {
    const grouped = groupSelectionOf(ref);
    if (grouped) out.push(...grouped.units);
    else out.push(ref);
  }
  return out;
}

/** 一次点击代表哪些「单位」：工具里的一块 = 整个工具（墙也算整间房）；用户编组 = 整组成员。
 *  加选 / 减选按这个集合整体进出，避免只选中构件的一块（PLAN §10.3.4）。 */
function clickUnitsOf(ref, grouped) {
  if (grouped) {
    return grouped.units.map((unit) => unitOfRef(unit)).filter((unit) => unit && unit.id);
  }
  const unit = unitOfRef(ref);
  return unit ? [unit] : [];
}

/** 选集里有没有这个单位（按单位比：工具里任意一块都算已经在里面）。 */
function selectionHasUnit(unit) {
  if (!unit) return false;
  return state.selected.some((item) => sameRef(unitOfRef(item), unit));
}

/** 把某个单位从选集里整件摘掉（可能先后进来过好几块）。 */
function removeUnitFromSelection(unit) {
  if (!unit) return;
  state.selected = state.selected.filter((item) => !sameRef(unitOfRef(item), unit));
}

/** 单位 → 焦点 ref：整组取组里第一块（视图靠它算出整组外框），其余原样。 */
function focusRefOfUnit(unit) {
  if (!unit) return null;
  if (unit.type === 'group' && state.model) {
    const part = (state.model.shapes || []).find((item) => item.group === unit.id);
    if (part) return { type: 'shape', id: part.id };
  }
  return { type: unit.type, id: unit.id };
}

/** 焦点回到选集里最后一件的单位上（减选掉焦点时用）。 */
function lastFocusRef() {
  if (!state.selected.length) return null;
  return focusRefOfUnit(unitOfRef(state.selected[state.selected.length - 1]));
}

/**
 * 换选中。opts.add = Ctrl / Shift 点击（整件切换：构件里的一块也算整个构件）；
 * opts.raw = 不进组（双击进组用）。兼容老口径：只传一个 ref 时就是单选。
 * 点到编过组的东西 = 选中整组。
 */
function select(ref, opts = {}) {
  if (!ref) {
    state.selected = [];
    setFocusedSelection(null);
    syncSelectionViews();
    return;
  }
  const add = Boolean(opts && opts.add);
  const grouped = opts && opts.raw ? null : groupSelectionOf(ref);
  if (grouped) {
    const groupRef = { type: 'ugroup', id: grouped.group.id };
    if (add) {
      // 加选 / 减选一个用户编组：整组成员一起进出（不是只切点中的那一件）。
      const units = clickUnitsOf(ref, grouped);
      const allIn = units.length > 0 && units.every((unit) => selectionHasUnit(unit));
      if (allIn) {
        for (const unit of units) removeUnitFromSelection(unit);
        state.selection = lastFocusRef();
      } else {
        for (const unit of units) {
          if (!selectionHasUnit(unit)) state.selected.push({ type: unit.type, id: unit.id });
        }
        state.selection = ref;
      }
      syncSelectionViews();
      return;
    }
    state.selected = grouped.units;
    state.selection = groupRef;
    syncSelectionViews();
    return;
  }
  if (add) {
    // 整件切换：工具里点哪一块都按整个工具进出（2D 高亮 / 右栏件数 / 后续批量动作才对得上）。
    const units = clickUnitsOf(ref);
    const allIn = units.length > 0 && units.every((unit) => selectionHasUnit(unit));
    if (allIn) {
      for (const unit of units) removeUnitFromSelection(unit);
      state.selection = lastFocusRef();
    } else {
      for (const unit of units) {
        if (!selectionHasUnit(unit)) state.selected.push({ type: unit.type, id: unit.id });
      }
      state.selection = ref;
    }
  } else {
    state.selected = [{ type: ref.type, id: ref.id }];
    setFocusedSelection(ref);
  }
  syncSelectionViews();
}

/** 批量选中（框选 / 全选 / 命令面板）：整组换掉，焦点取最后一件；编过组的成员自动展开。 */
function setSelectionSet(refs) {
  const list = [];
  const seen = new Set();
  for (const ref of expandGroupedRefs(refs)) {
    if (!ref || !ref.id) continue;
    const key = `${ref.type}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ type: ref.type, id: ref.id });
  }
  state.selected = list;
  state.selection = list.length ? list[list.length - 1] : null;
  syncSelectionViews();
}

/** 定位一个对象前，若它被楼层过滤藏起来了，先把楼层条切到它那一层（大纲 / 问题 / 命令面板都走这里）。 */
function revealFloorFor(ref) {
  if (!state.model || !Number.isInteger(state.levelFilter) || state.levelFilter < 0) return;
  const list = ref.type === 'area' ? state.model.areas
    : ref.type === 'marker' ? state.model.markers
      : ref.type === 'shape' ? state.model.shapes : null;
  const target = (list || []).find((item) => item.id === ref.id);
  if (!target || !Number.isInteger(target.levelIndex) || target.levelIndex < 0) return;
  if (target.levelIndex !== state.levelFilter) setLevelFilter(target.levelIndex);
}

function focusRef(ref) {
  if (!ref) return;
  clearWallQuick();
  // 定位要在画布里看：当前在图 / 文档就先切回 2D，再聚焦对象。
  if (state.view !== '2d' && state.view !== '3d') setView('2d');
  revealFloorFor(ref);
  select(ref);
  if (state.view === '2d' && view2d) view2d.focus(ref);
  if (state.view === '3d' && view3d) view3d.fit(ref);
  renderViewbar();
}

/** F：把镜头聚到当前选中的组件或标记上（2D 摆到画面中心并按件取景，3D 移相机）；
 *  选中的东西在画布里没有实体时不动镜头。不切视图 / 楼层、不改选中。 */
function focusSelection() {
  if (!state.model || (state.view !== '2d' && state.view !== '3d')) return;
  const ref = state.selection;
  if (!ref) { toast('先选中构件或标记再按 F', ''); return; }
  const solid = ref.type === 'shape' || ref.type === 'group' || ref.type === 'marker' || ref.type === 'guide';
  // 用户的整组在 2D 里按成员并集取景（没有单件实体，但有外框）；路线 / 路线节点也算可聚焦。
  const framed = solid || ref.type === 'route-node' || ref.type === 'route-edge' || (ref.type === 'ugroup' && state.view === '2d');
  if (!framed) { toast(state.view === '2d' ? '这个对象在 2D 里没有实体' : '这个对象在 3D 里没有实体', ''); return; }
  if (state.view === '2d' && view2d) view2d.frame(ref);
  if (state.view === '3d' && view3d) view3d.fit(ref);
}

function toggleSnap() {
  state.snap = !state.snap;
  try { window.localStorage.setItem('lw.snap', state.snap ? 'on' : 'off'); } catch { /* 忽略 */ }
  if (view2d) view2d.setSnapEnabled(state.snap);
  renderViewbar();
}

/** 3D 吸附弹层：位置 / 旋转 / 缩放三类各自开关、各自调档；不写关卡数据。 */
function renderSnap3dPopover() {
  const pop = $('tfSnapPop');
  if (!pop) return;
  const s = state.snap3d;
  $('tfSnapMoveOn').checked = Boolean(s.move.on);
  $('tfSnapMoveStep').value = String(s.move.step);
  $('tfSnapMoveStep').disabled = !s.move.on;
  $('tfSnapRotateOn').checked = Boolean(s.rotate.on);
  $('tfSnapRotateStep').value = String(s.rotate.step);
  $('tfSnapRotateStep').disabled = !s.rotate.on;
  $('tfSnapScaleOn').checked = Boolean(s.scale.on);
  $('tfSnapScaleStep').value = String(Math.round(s.scale.step * 1000) / 10);
  $('tfSnapScaleStep').disabled = !s.scale.on;
}

function readSnap3dControls() {
  const old = state.snap3d;
  const moveStep = Number($('tfSnapMoveStep').value);
  const rotStep = Number($('tfSnapRotateStep').value);
  const scalePct = Number($('tfSnapScaleStep').value);
  const next = normalizeSnap3d({
    move: { on: $('tfSnapMoveOn').checked, step: moveStep > 0 ? Math.min(10, moveStep) : old.move.step },
    rotate: { on: $('tfSnapRotateOn').checked, step: rotStep > 0 ? Math.min(180, rotStep) : old.rotate.step },
    scale: { on: $('tfSnapScaleOn').checked, step: scalePct > 0 ? Math.min(10, scalePct / 100) : old.scale.step },
  });
  state.snap3d = next;
  writeSnap3d(next);
  syncGizmoSnapToView();
  renderSnap3dPopover();
  renderViewbar();
}

function setSnap3dPopoverOpen(open) {
  const pop = $('tfSnapPop');
  if (!pop) return;
  pop.classList.toggle('hidden', !open);
  if (open) renderSnap3dPopover();
  const btn = $('btnSnap3d');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

// ---------- 事件绑定 ----------
function bindStatic() {
  // 出现方式 / 近旁名称：输入即保存，结束输入时才把完整句子加入候选。
  document.addEventListener('input', (event) => {
    const el = event.target;
    if (el && el.matches && el.matches('[data-inline-field]')) applyInlineFieldInput(el);
  });
  document.addEventListener('focusout', (event) => {
    const el = event.target;
    if (!el || !el.matches || !el.matches('[data-inline-field]')) return;
    const control = el.closest('.summon-method-control');
    if (control && event.relatedTarget && control.contains(event.relatedTarget)) return;
    finishInlineFieldEdit();
  });
  document.addEventListener('keydown', (event) => {
    const el = event.target;
    if (!el || !el.matches || !el.matches('input[data-inline-field]')) return;
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      finishInlineFieldEdit();
      return;
    }
    if (event.key === 'Escape' && el.classList.contains('summon-method-input')) {
      event.preventDefault();
      closeSummonMenus();
      return;
    }
    if (event.key === 'ArrowDown' && el.classList.contains('summon-method-input')) {
      const control = el.closest('[data-summon-method]');
      if (control) {
        event.preventDefault();
        toggleSummonMenu(control);
      }
    }
  });
  document.addEventListener('mousedown', (event) => {
    const target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('[data-sm-action]')) {
      // 别让点下拉箭头 / 候选项 / 垃圾桶先触发输入框失焦，导致第一次点击落空。
      event.preventDefault();
      return;
    }
    if (!target.closest('.summon-method-control')) closeSummonMenus();
  });
  document.addEventListener('click', (event) => {
    const btn = event.target && event.target.closest ? event.target.closest('[data-sm-action]') : null;
    if (btn) onSummonMethodAction(btn);
  });
  $('nearPanel').addEventListener('change', (event) => {
    const el = event.target;
    if (el && el.classList && el.classList.contains('lp-select')) {
      // 两级选择：记住当前选中的名称（重新渲染后还停在这一项）。
      if (state.linkPick) state.linkPick.pending = String(el.value || '');
      return;
    }
    if (!el || !el.matches || !el.matches('select[data-near-field]')) return;
    applyNearSelectChange(el);
  });
  $('nearPanel').addEventListener('input', (event) => {
    const el = event.target;
    if (!el || !el.classList || !el.classList.contains('lp-search')) return;
    if (!state.linkPick) return;
    state.linkPick.query = String(el.value == null ? '' : el.value);
    state.linkPick.focusSearch = true;
    renderNearPanel();
  });
  $('btnOpenProject').addEventListener('click', openProject);
  $('btnNewLevel').addEventListener('click', openNewLevel);
  $('btnOpenFile').addEventListener('click', openFile);
  if (api && !PREVIEW) {
    protoUI = initPrototypeUI({
      api,
      getProjectDir: projectDirOf,
      getDoc: () => state.doc,
      editDoc: (run) => commitPrototypeDocEdit(run),
      // 浮层读到的状态走同一套判定：读失败只记错误、保留上一次成功状态，不覆盖 state.protoState。
      onState: (data) => {
        const verdict = applyProtoState(data);
        if (verdict.ok && view3d && state.model) view3d.refreshPrototypes();
        if (currentMode() === 'check') renderDevCheck();
        return verdict;
      },
      onFocusPlacement: (id) => {
        try { protoUI.closeOverlay(); } catch { /* 忽略 */ }
        setMode('whitebox'); setView('3d');
        select({ type: 'proto', id });
        renderAll();
        toast('选中了这一处机关：红色箭头从控制者指向被控者（选中任一端都亮）', '');
      },
      toast,
    });
    const protoBtn = $('btnPrototypes');
    if (protoBtn) protoBtn.addEventListener('click', () => protoUI.open());
  }
  $('btnFit').addEventListener('click', () => {
    if (state.view === '2d' && view2d) view2d.reset();
    if (state.view === '3d' && view3d) view3d.reset();
    if (state.view === 'figure' && figView) figView.reset();
  });
  $('btnDefaultView').addEventListener('click', () => {
    if (state.view !== '3d' || !view3d || !state.model) return;
    const ok = view3d.resetDefaultView();
    renderViewbar();
    persistSession();
    if (!ok) toast('这一层还没有内容可展示', '');
  });
  $('btnHelp').addEventListener('click', openHelp);

  // 量尺（PLAN §10.3.2）：工具条一个开关 + 左下角读数卡的三个按钮（委托，卡片每次重建都不丢监听）。
  $('btnMeasure').addEventListener('click', () => setMeasureMode(!state.measure.on));
  $('btnSnap').addEventListener('click', toggleSnap);
  $('btnSnap3d').addEventListener('click', () => {
    const pop = $('tfSnapPop');
    setSnap3dPopoverOpen(Boolean(pop && pop.classList.contains('hidden')));
  });
  $('tfSnapPop').addEventListener('click', (event) => {
    if (event.target.closest('[data-tf-snap-close]')) setSnap3dPopoverOpen(false);
  });
  $('tfSnapPop').addEventListener('change', readSnap3dControls);
  document.addEventListener('pointerdown', (event) => {
    const pop = $('tfSnapPop');
    if (!pop || pop.classList.contains('hidden')) return;
    if (event.target.closest && event.target.closest('#tfSnapPop, #btnSnap3d')) return;
    setSnap3dPopoverOpen(false);
  }, true);
  // 引擎构建（PLAN §10.3.1）：视图条入口，不需要先选中构件。
  $('btnEngine').addEventListener('click', () => openEnginePanel());
  $('measureCard').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-mc]');
    if (!btn) return;
    const action = btn.dataset.mc;
    if (action === 'copy') copyMeasure();
    if (action === 'clear') clearMeasure();
    if (action === 'close') setMeasureMode(false);
  });

  // 顶栏页签：唯一的工作台入口。
  $('modeTabs').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-mode]');
    if (btn) setMode(btn.dataset.mode);
  });
  $('btnSideClose').addEventListener('click', () => {
    state.sideOpen = false;
    applyLayout();
  });

  // 内容设计：左栏目录跳到正文标题
  $('rail').addEventListener('click', (event) => {
    const anchor = event.target.closest('a[data-anchor]');
    if (!anchor) return;
    event.preventDefault();
    jumpToAnchor(anchor.dataset.anchor);
  });

  // 左栏：上方图层 / 楼层 + 下方三切页（场景 / 内容 / 体验）+ 三个切页标签共用点击委托
  const onRailClick = (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'tool') setTool(btn.dataset.tool || '');
    if (action === 'concept-pick') {
      const bubbleId = btn.dataset.bubble || '';
      const node = state.doc ? conceptBubbleNode(state.doc, bubbleId) : null;
      if (!node || !conceptOfNode(node).image) {
        toast('这张概念图已经不在了：先到气泡图补图', 'bad');
        renderToolRail();
        return;
      }
      state.conceptPick = node.id;
      if (state.tool !== 'marker:concept') setTool('marker:concept');
      else { syncToolViews(); renderToolRail(); }
      toast(`概念图已选：「${node.label || node.id}」— 到画布上点一下放一处`, '');
    }
    if (action === 'tool-cancel') cancelTool();
    if (action === 'ref-layer') setRefLayer(btn.dataset.layer || 'overview');
    if (action === 'rail-tab') setRailTab(btn.dataset.railtab || 'scene');
    if (action === 'guide-filter') { state.guideFilter = btn.dataset.cat || ''; syncGuideDisplay(); renderToolRail(); }
    if (action === 'guide-children-toggle') toggleGuideChildren();
    if (action === 'guide-new') startGuideCreate(btn.dataset.cat || '');
    if (action === 'guide-select') selectGuideFromRail(btn.dataset.id || '');
    if (action === 'guide-cat-add') beginGuideCatDraft('');
    if (action === 'guide-cat-edit') beginGuideCatDraft(btn.dataset.id || '');
    if (action === 'guide-cat-cancel') cancelGuideCatDraft();
    if (action === 'guide-cat-save') saveGuideCatDraft();
    if (action === 'guide-cat-delete') deleteGuideCategory(btn.dataset.id || '');
    if (action === 'route-tool-place') { startRoutePlace(btn.dataset.kind || 'main'); return; }
    if (action === 'route-tool-connect') { startRouteConnect(btn.dataset.id || ''); return; }
    if (action === 'route-tool-end') { endRouteTool(); return; }
    if (action === 'route-filter') { setRouteFilter(btn.dataset.value || 'all'); return; }
  };
  $('toolRail').addEventListener('click', onRailClick);
  $('railTabs').addEventListener('click', onRailClick);
  $('contentRail').addEventListener('click', onRailClick);
  // 开发项检查：区域 / 房间行收起展开；内容行「跳转」→ 白盒 3D 聚焦；滚动位置记在 state 里。
  $('checkHost').addEventListener('click', (event) => {
    const tabBtn = event.target.closest('[data-action="devcheck-tab"]');
    if (tabBtn) {
      event.preventDefault();
      setDevCheckTab(tabBtn.dataset.tab || 'stages');
      return;
    }
    const navBtn = event.target.closest('[data-action="devcheck-goto"]');
    if (navBtn) {
      event.preventDefault();
      jumpDevCheckSection(navBtn.dataset.target || '');
      return;
    }
    const stageStatusBtn = event.target.closest('[data-action="stage-status"]');
    if (stageStatusBtn) {
      event.preventDefault();
      changeStageCheckStatus(stageStatusBtn.dataset.id || '', stageStatusBtn.dataset.status || '');
      return;
    }
    const stageGoBtn = event.target.closest('[data-action="stage-goto"]');
    if (stageGoBtn) {
      event.preventDefault();
      jumpStageGoto(stageGoBtn.dataset.goto || '');
      return;
    }
    const stageRefresh = event.target.closest('[data-action="stage-refresh"]');
    if (stageRefresh) {
      event.preventDefault();
      loadStageEvidence();
      return;
    }
    const noteOpen = event.target.closest('[data-action="stage-note-open"]');
    if (noteOpen) {
      event.preventDefault();
      openDevCheckNote(noteOpen.dataset.id || '');
      return;
    }
    const guideNoteOpen = event.target.closest('[data-action="gc-verdict-note-open"]');
    if (guideNoteOpen) {
      event.preventDefault();
      openDevCheckNote(`guide:${guideNoteOpen.dataset.id || ''}`);
      return;
    }
    const protoEditBtn = event.target.closest('[data-action="proto-need-edit"]');
    if (protoEditBtn) {
      event.preventDefault();
      openProtoNeedEdit(protoEditBtn.dataset.id || '');
      return;
    }
    const addEncounter = event.target.closest('[data-action="dc-add-encounter"]');
    if (addEncounter) {
      event.preventDefault();
      addEncounterFromCheck();
      return;
    }
    const delEncounter = event.target.closest('[data-action="dc-delete-encounter"]');
    if (delEncounter) {
      event.preventDefault();
      deleteEncounterFromCheck(delEncounter.dataset.id || '');
      return;
    }
    const protoOpen = event.target.closest('[data-action="proto-open"]');
    if (protoOpen) {
      if (protoUI) protoUI.open('', protoOpen.dataset.need || '');
      return;
    }
    const protoOpenPlacement = event.target.closest('[data-action="proto-open-placement"]');
    if (protoOpenPlacement) {
      if (protoUI) protoUI.open(`P:${protoOpenPlacement.dataset.placement || ''}`, '');
      return;
    }
    const protoAdd = event.target.closest('[data-action="proto-need-add"]');
    if (protoAdd) { addProtoNeedFromCheck(protoAdd.dataset.kind || 'basic'); return; }
    const protoRemove = event.target.closest('[data-action="proto-need-remove"]');
    if (protoRemove) {
      const out = commitPrototypeDocEdit((doc) => removeProtoNeed(doc, protoRemove.dataset.id || ''));
      if (!out.ok) toast(out.reason || '移除没有成功', 'bad');
      else renderDevCheck();
      return;
    }
    const guideJump = event.target.closest('[data-action="gc-jump"]');
    if (guideJump) {
      event.preventDefault();
      jumpToGuide(guideJump.dataset.id || '');
      return;
    }
    const jump = event.target.closest('[data-action="devcheck-jump"]');
    if (jump) {
      event.preventDefault();
      jumpToDevCheckItem(jump.dataset.id || '');
      return;
    }
    const toggle = event.target.closest('[data-action="devcheck-toggle"]');
    if (toggle) {
      event.preventDefault();
      toggleDevCheckNode(toggle.dataset.dcKey || '');
    }
  });
  // 开发项检查：完成度下拉（change）+ 进行中备注（input 即时写；失焦结束这次输入）。
  $('checkHost').addEventListener('change', (event) => {
    const status = event.target.closest('[data-action="devcheck-status"]');
    if (status) { changeDevCheckStatus(status.dataset.id || '', status.value); return; }
    const stageNote = event.target.closest('[data-action="stage-note"]');
    if (stageNote) { updateStageCheckNote(stageNote); return; }
    const encTier = event.target.closest('[data-action="dc-encounter-tier"]');
    if (encTier) { changeEncounterFieldFromCheck(encTier, 'tier'); return; }
    const guideVerdict = event.target.closest('[data-action="gc-verdict"]');
    if (guideVerdict) { changeGuideVerdict(guideVerdict.dataset.id || '', guideVerdict.value); return; }
    const guideDev = event.target.closest('[data-action="gc-devstatus"]');
    if (guideDev) { changeGuideDevStatus(guideDev.dataset.id || '', guideDev.value); return; }
    const guideVerdictNote = event.target.closest('[data-action="gc-verdict-note"]');
    if (guideVerdictNote) { changeGuideVerdictNote(guideVerdictNote.dataset.id || '', guideVerdictNote.value); return; }
    const guideDevNote = event.target.closest('[data-action="gc-devnote"]');
    if (guideDevNote) { changeGuideDevNote(guideDevNote.dataset.id || '', guideDevNote.value); return; }
    const guideFilter = event.target.closest('[data-action="gc-filter"]');
    if (guideFilter) {
      const key = guideFilter.dataset.key || '';
      if (Object.prototype.hasOwnProperty.call(state.devCheck.guideFilters, key)) {
        state.devCheck.guideFilters[key] = guideFilter.value;
        state.devCheck.scroll = 0;
        renderDevCheck();
      }
      return;
    }
    if (event.target.closest('[data-action="devcheck-note"]')) devNoteEditId = '';
    const mechInitial = event.target.closest('[data-action="mech-initial"]');
    if (mechInitial) {
      const out = commitPrototypeDocEdit((doc) => updateProtoPlacement(doc, mechInitial.dataset.id || '', { initialState: mechInitial.value }));
      if (!out.ok) toast(out.reason || '初始状态没有保存', 'bad'); else toast('已保存这一处的初始状态', 'ok');
      return;
    }
    const mechParam = event.target.closest('[data-action="mech-param"]');
    if (mechParam) {
      const id = mechParam.dataset.id || ''; const key = mechParam.dataset.key || '';
      const p = protoBlock(state.doc || {}).placements.find((x) => x.id === id);
      if (!p) return;
      const params = { ...(p.params || {}) };
      const raw = String(mechParam.value || '').trim();
      if (raw === '') delete params[key]; else params[key] = Number(raw);
      // 可交互门：门洞尺寸的唯一真相源就是这处落点 —— 改参数要过尺寸校验（拦住不裁剪）并回写门洞。
      if (mechDoorToolOf(state.doc, p)) {
        const out = commitPrototypeDocEdit((doc) => applyMechDoorPlacementParams(doc, id, params));
        if (out.ok) toast('已保存这一处的参数', 'ok'); else toast(out.reason || '参数没有保存', 'bad');
        return;
      }
      const copy = ((state.protoState && state.protoState.copies) || []).find((c) => c && c.id === p.copyId) || null;
      const problems = copy ? mechanismPlacementProblems({ ...p, params }, copy) : [];
      if (problems.length) { toast(problems.join('；'), 'bad'); renderDevCheck(); return; }
      const out = commitPrototypeDocEdit((doc) => updateProtoPlacement(doc, id, { params }));
      if (out.ok) toast('已保存这一处的参数', 'ok'); else toast(out.reason || '参数没有保存', 'bad');
      return;
    }
    const mechControl = event.target.closest('[data-action="mech-control"]');
    if (mechControl) {
      const id = mechControl.dataset.id || ''; const target = mechControl.dataset.target || '';
      const p = protoBlock(state.doc || {}).placements.find((x) => x.id === id);
      if (!p) return;
      const set = new Set(Array.isArray(p.controls) ? p.controls : []);
      if (mechControl.checked) set.add(target); else set.delete(target);
      const out = commitPrototypeDocEdit((doc) => updateProtoPlacement(doc, id, { controls: [...set] }));
      if (out.ok) toast(mechControl.checked ? `已记：${id} 控制 ${target}` : '已取消这条控制关系', 'ok');
      else toast(out.reason || '控制关系没有保存', 'bad');
      return;
    }
    const mechTested = event.target.closest('[data-action="mech-tested"]');
    if (mechTested) {
      const id = mechTested.dataset.id || '';
      if (mechTested.checked && !window.confirm('只在你自己亲手跑过、满意之后才勾。确定这一处已实测通过吗？')) { renderDevCheck(); return; }
      const out = commitPrototypeDocEdit((doc) => updateProtoPlacement(doc, id, { tested: mechTested.checked }));
      if (out.ok) toast(mechTested.checked ? '已记这一处「你实测通过」' : '已撤掉实测通过的标记', 'ok');
      else toast(out.reason || '没有保存', 'bad');
      return;
    }
    const mechPos = event.target.closest('[data-action="mech-pos"]');
    if (mechPos) {
      const id = mechPos.dataset.id || ''; const axis = Number(mechPos.dataset.axis);
      const p = protoBlock(state.doc || {}).placements.find((x) => x.id === id);
      if (!p || !Number.isInteger(axis) || axis < 0 || axis > 2) return;
      if (mechDoorToolOf(state.doc, p)) {
        toast('这处落点跟着墙上的可交互门走：在白盒里拖门或拖墙来挪它', 'bad');
        renderDevCheck();
        return;
      }
      const pos = Array.isArray(p.pos) ? p.pos.map(Number) : [0, 0, 0];
      const v = Number(mechPos.value);
      if (!Number.isFinite(v)) { toast('位置要填数字', 'bad'); renderDevCheck(); return; }
      pos[axis] = v;
      const out = commitPrototypeDocEdit((doc) => updateProtoPlacement(doc, id, { pos }));
      if (out.ok) toast('已保存这一处的位置', 'ok'); else toast(out.reason || '位置没有保存', 'bad');
      return;
    }
    const protoCopy = event.target.closest('[data-action="proto-need-copy"]');
    if (protoCopy) {
      const out = commitPrototypeDocEdit((doc) => updateProtoNeed(doc, protoCopy.dataset.id || '', { copyId: protoCopy.value }));
      if (!out.ok) toast(out.reason || '没有选上', 'bad');
      else { closeProtoNeedEdit(protoCopy.dataset.id || ''); renderDevCheck(); }
      return;
    }
    const protoName = event.target.closest('[data-action="proto-need-name"]');
    if (protoName) {
      const out = commitPrototypeDocEdit((doc) => updateProtoNeed(doc, protoName.dataset.id || '', { name: protoName.value }));
      if (!out.ok) toast(out.reason || '名称没有保存', 'bad');
      else { closeProtoNeedEdit(protoName.dataset.id || ''); renderDevCheck(); }
      return;
    }
  });
  $('checkHost').addEventListener('input', (event) => {
    const note = event.target.closest('[data-action="devcheck-note"]');
    if (note) updateDevCheckNote(note);
  });
  $('checkHost').addEventListener('focusout', (event) => {
    const note = event.target.closest('[data-action="devcheck-note"]');
    if (note && devNoteEditId === (note.dataset.id || '')) devNoteEditId = '';
  });
  $('checkHost').addEventListener('scroll', () => {
    // 隐藏时浏览器会把 scrollTop 归 0，那不是用户滚动：只在自己这页时记。
    if (currentMode() === 'check') {
      state.devCheck.scroll = $('checkHost').scrollTop;
      if (Date.now() >= devCheckNavQuietUntil) syncDevCheckNavCurrent();
    }
  });
  $('railSplitter').addEventListener('pointerdown', startRailTopDrag);
  $('railSplitter').addEventListener('pointermove', moveRailTopDrag);
  $('railSplitter').addEventListener('pointerup', (event) => endRailTopDrag(event, false));
  $('railSplitter').addEventListener('pointercancel', (event) => endRailTopDrag(event, true));
  $('railSplitter').addEventListener('lostpointercapture', (event) => {
    if (railTopDrag) endRailTopDrag(event, false);
  });
  $('railSplitter').addEventListener('keydown', nudgeRailTop);
  $('contentRail').addEventListener('change', (event) => {
    const el = event.target.closest('[data-action="tool-height"]');
    if (!el) return;
    const value = Number(el.value);
    if (!Number.isFinite(value)) return;
    const next = Math.max(0.6, Math.min(12, value));
    state.toolWallHeight = next;
    const tool = selectedTool();
    if (tool && tool.type === 'corridor') {
      snapshot();
      const out = setToolField(state.doc, tool.id, 'wallHeight', next);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '墙高改不了', 'bad');
        renderToolRail();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    renderToolRail();
  });

  $('viewMode').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-view]');
    if (btn) setView(btn.dataset.view);
  });
  $('skeletonSwitch').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-skeleton]');
    if (!btn) return;
    setSkeletonMode(btn.dataset.skeleton === '1');
  });
  $('skeletonWarn').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-sk-warn]');
    if (!btn) return;
    const item = (state.skeletonWarnings || [])[Number(btn.dataset.skWarn)];
    if (item && item.target) focusRef(item.target);
  });
  // 山体提醒条（3b-3a）：点一条 → 选中该山体并跳过去（只选 / 跳，不改数据、不拦保存）。
  $('mountainWarn').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-mt-warn]');
    if (!btn) return;
    const item = (state.mountainWarnings || [])[Number(btn.dataset.mtWarn)];
    if (item) focusMountainWarning(item.mountainId);
  });
  // 参考层开关（视图条，3D / 2D 右边）：只读参考层的显示 / 隐藏
  $('btnRefLayer').addEventListener('click', () => toggleOverlay());
  $('style2d').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-style]');
    if (!btn) return;
    state.style = btn.dataset.style;
    if (view2d) view2d.setStyle(state.style);
    renderViewbar();
    persistSession();
  });
  $('levelFilter').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-level]');
    if (!btn) return;
    const index = Number(btn.dataset.level);
    setLevelFilter(index);
    // 白盒楼层条也是「选层」的一处：概括图左栏 / drawio 图层窗口跟着选中
    syncConceptToLayer(index < 0 ? '' : layerNameForFloor(index));
  });
  $('axisMode').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-axis]');
    if (!btn) return;
    state.axisMode = btn.dataset.axis === 'unity' ? 'unity' : 'ue';
    try { window.localStorage.setItem('lw.axisMode', state.axisMode); } catch { /* 忽略 */ }
    if (view2d) view2d.setAxisMode(state.axisMode);
    if (view3d) view3d.setAxisMode(state.axisMode);
    renderTopbar();
    renderViewbar();
    renderSide();
  });
  $('tools3d').addEventListener('click', (event) => {
    const modeBtn = event.target.closest('button[data-transform-mode]');
    if (modeBtn) {
      setTransformMode(modeBtn.dataset.transformMode);
      return;
    }
    const btn = event.target.closest('button[data-3d]');
    if (!btn) return;
    if (btn.dataset['3d'] === 'space-world' || btn.dataset['3d'] === 'space-local') {
      setCoordSpace(btn.dataset['3d'] === 'space-local' ? 'local' : 'world');
      return;
    }
    if (btn.dataset['3d'] === 'height') {
      state.heightLabels = !state.heightLabels;
      if (view3d) view3d.setHeightLabelsVisible(state.heightLabels);
      renderViewbar();
      return;
    }
  });

  // 画布顶栏：把所有隐藏的墙一次显示回来（房间 / 自定义房间 / 通道）。
  $('btnHiddenWalls').addEventListener('click', () => {
    if (!state.doc) return;
    if (!wallHiddenCount(state.doc)) return;
    snapshot();
    const out = unhideAllWalls(state.doc);
    if (!out.changed) { state.history.pop(); return; }
    state.dirty = true;
    commitEdit();
    renderAll();
    toast(`已显示 ${out.count} 面隐藏的墙`, 'ok');
  });

  // 点墙快捷开关：鼠标左侧 30px 的「隐藏 / 显示这一段墙（H）」「替换为栏杆 / 恢复为墙（G）」
  $('wallQuick').addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const btn = event.target.closest('[data-wall-quick]');
    if (!btn) return;
    if (btn.dataset.wallQuick === 'rail') toggleWallRailingQuick();
    else toggleWallQuick();
  });

  // 视口顶部中央的「隐藏全部墙体 / 显示全部墙体 / 显示重叠墙体 / 从构件上取下」
  $('roomWallsQuick').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();
    if (btn.dataset.action === 'detach-decor') { detachSelectedDecor(); return; }
    const info = roomWallsQuickInfo();
    if (!info) return;
    if (btn.dataset.action === 'room-overlap-walls-toggle') {
      applyToolOverlapWalls(info.tool, !showOverlapWallsOf(info.tool));
      return;
    }
    applyAllToolWalls(info.tool, btn.dataset.action === 'room-walls-hide');
  });

  // 图
  // 图左栏只剩插入工具（流程图）与楼层条（概念图）：保存 / 全图在 drawio 自己身上，出图只走命令行
  $('figRail').addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    // 流程图左栏的插入工具：矩形 / 圆形 / 菱形 / 线条 / 文本 / 多边形
    if (action === 'fig-shape') {
      if (!drawioView || !drawioView.isReady()) { toast('编辑器还没就绪，等图载入完再点', 'bad'); return; }
      if (!drawioView.isBridgeReady()) { toast('编辑器内部还没接上：重启工作台后再试', 'bad'); return; }
      const shape = btn.dataset.shape || '';
      if (!drawioView.insertShape(shape)) { toast('插入失败：编辑器没接上', 'bad'); return; }
      return;
    }
    // 概念图左栏「添加区域」：按选中的流程图节点在它区间对应的图层上建一块矩形
    if (action === 'fig-add-area') {
      if (!drawioView || !drawioView.isReady()) { toast('编辑器还没就绪，等图载入完再点', 'bad'); return; }
      if (!drawioView.isBridgeReady()) { toast('编辑器内部还没接上：重启工作台后再试', 'bad'); return; }
      const node = selectedFlowAreaNode();
      if (!node) { toast('流程图里还没有可建区域的节点：先去流程图加节点', 'bad'); return; }
      if (!Array.isArray(node.interval)) { toast('这个节点没有高度区间：先在流程图快捷卡片填下限 / 上限', 'bad'); return; }
      const input = $('figRail').querySelector('[data-area-height]');
      const height = input ? Number(input.value) : Number(node.interval[0]);
      if (!Number.isFinite(height)) { toast('先填一个高度（米）', 'bad'); return; }
      if (height < node.interval[0] || height > node.interval[1]) {
        toast(`高度要落在流程图节点区间 ${node.interval[0]}~${node.interval[1]} 米内`, 'bad');
        return;
      }
      if (!drawioView.addComponent({ flowId: node.id, name: node.label, height, layer: node.layer || '' })) {
        toast('创建失败：编辑器没接上', 'bad');
        return;
      }
      return;
    }
    // 概念图左栏「创建圆形」：同一套落层 / 编号口径，样式换成 ellipse（宽 = 高），仍是正圆。
    if (action === 'fig-add-ellipse') {
      const target = areaAddTarget();
      if (!target) return;
      if (!drawioView.addComponent({
        flowId: target.node.id, name: target.node.label, height: target.height,
        layer: target.node.layer || '', shape: 'ellipse',
      })) {
        toast('创建失败：编辑器没接上', 'bad');
      }
      return;
    }
    // 概念图左栏「创建不规则形状」：先进画轮廓模式，闭合成形后才建组件（少于 3 点丢弃并提示）。
    if (action === 'fig-add-polygon') {
      const target = areaAddTarget();
      if (!target) return;
      if (!drawioView.startPolygon({
        flowId: target.node.id, name: target.node.label, height: target.height,
        layer: target.node.layer || '',
      })) {
        toast('创建失败：编辑器没接上', 'bad');
      }
      return;
    }
    // 快捷工具：流程始末（圆形）/ 流程过程（矩形）。输入框与下拉是同一个控件，值都在输入框里。
    if (action === 'fig-quick') {
      await insertQuickFromRail(btn.dataset.quick === 'startend' ? 'startend' : 'process');
      return;
    }
    // 输入框右边的下拉箭头：借原生 select 的 showPicker（弹层挂在箭头位置），选项按模板表分组
    if (action === 'fig-quick-pick') {
      const select = btn.closest('.quick-combo')?.querySelector('select');
      if (!select) return;
      // 原生 select 只有「值真的变了」才发 change：点开前先把选中项同步成输入框里的字。
      // 输入框空着（或写的是自由文本）时 select.value 落空 → selectedIndex = -1，
      // 这样点哪一项都算变化，change 一定会来；否则点默认选中的第一项毫无反应。
      const kind = select.dataset.quickSelect === 'startend' ? 'startend' : 'process';
      const text = (state.flowScenes.draft && state.flowScenes.draft[kind]) || '';
      select.value = String(text);
      if (typeof select.showPicker === 'function') {
        try { select.showPicker(); return; } catch { /* 没有用户手势就退回聚焦 */ }
      }
      select.focus();
      return;
    }
    // 「新名字写到」：选核心 / 链接 / 拓展，反写 design.md 时用这张表
    if (action === 'fig-quick-type') {
      const type = ['core', 'link', 'extra'].includes(btn.dataset.type) ? btn.dataset.type : 'core';
      state.flowScenes.newType = type;
      renderFigRail();
      return;
    }
    // 楼层条：「总览」是特殊按钮不是一层 —— 选中它 = 全部层都选中；点某一层 = 只显示它并切到该层编辑。
    if (action === 'fig-layer') {
      if (!drawioView) return;
      const list = drawioLayers.layers || [];
      if (!list.length) { toast('图层还没就绪：编辑器载入完再点', 'bad'); return; }
      const want = btn.dataset.layer || '';
      figLayerLevel = state.file || '';
      if (!want) {
        // 总览没有对应的层可切，编辑层留在原来的楼层上
        figLayerSel = '';
        figLayerPicked = true;
        const keep = list.some((layer) => layer.name === drawioLayers.current) ? drawioLayers.current : '';
        drawioView.setLayers(null, keep);
        drawioView.showLayersWindow();
        syncWhiteboxToLayer('');
        renderFigRail();
        return;
      }
      figLayerSel = want;
      figLayerPicked = true;
      drawioView.setLayers([want], want);
      syncWhiteboxToLayer(want);
      renderFigRail();
      return;
    }
    if (action === 'fig-layer-add') {
      if (!drawioView) return;
      const list = drawioLayers.layers || [];
      if (!list.length) { toast('图层还没就绪：编辑器载入完再加', 'bad'); return; }
      // 名字不给用户起：楼层从 1F 起往上累加，新层接在最后；加完就选中这一层（总览的选中态跟着去掉）
      const name = nextLayerName(list);
      figLayerSel = name;
      figLayerPicked = true;
      figLayerLevel = state.file || '';
      drawioView.addLayer(name);
      syncWhiteboxToLayer(name);
      renderFigRail();
      toast(`已加 ${name}`);
      return;
    }
  });

  // 快捷卡片的输入 / 下拉 / 高度区间只存在状态里，不重画左栏（重画会把焦点和光标弄丢）
  $('figRail').addEventListener('input', (event) => {
    const hminInput = event.target.closest('[data-quick-hmin]');
    const hmaxInput = event.target.closest('[data-quick-hmax]');
    if (hminInput || hmaxInput) {
      const hkind = (hminInput ? hminInput.dataset.quickHmin : hmaxInput.dataset.quickHmax) === 'startend'
        ? 'startend' : 'process';
      const range = state.flowScenes.heights[hkind] || { min: '', max: '' };
      if (hminInput) range.min = hminInput.value;
      else range.max = hmaxInput.value;
      state.flowScenes.heights[hkind] = range;
      return;
    }
    const input = event.target.closest('[data-quick-input]');
    if (!input) return;
    const kind = input.dataset.quickInput === 'startend' ? 'startend' : 'process';
    state.flowScenes.draft[kind] = input.value;
    // 手动改了字就不再算「从下拉里选的」，省得下拉和输入框对不上
    state.flowScenes.pick[kind] = '';
    const select = input.closest('.quick-combo')?.querySelector('select');
    if (select) select.value = '';
  });
  $('figRail').addEventListener('change', (event) => {
    const flowSelect = event.target.closest('[data-concept-flow]');
    if (flowSelect) {
      state.flowAreaId = flowSelect.value || '';
      renderFigRail();
      return;
    }
    const select = event.target.closest('[data-quick-select]');
    if (!select || !select.value) return;
    const kind = select.dataset.quickSelect === 'startend' ? 'startend' : 'process';
    // 下拉选中的值写回输入框：一个控件、一个值
    state.flowScenes.pick[kind] = select.value;
    state.flowScenes.draft[kind] = select.value;
    const input = select.closest('.quick-combo')?.querySelector('input');
    if (input) input.value = select.value;
  });
  // 输入框里回车 = 点这张卡片的「确定」；高度输入框回车也一样
  $('figRail').addEventListener('keydown', (event) => {
    const input = event.target.closest('[data-quick-input]');
    const hminInput = event.target.closest('[data-quick-hmin]');
    const hmaxInput = event.target.closest('[data-quick-hmax]');
    if ((!input && !hminInput && !hmaxInput) || event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const btn = event.target.closest('.quick-card')?.querySelector('[data-action="fig-quick"]');
    if (btn) btn.click();
  });

  $('figureBar').addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'flow-view') {
      setFlowView(target.dataset.flowView);
      return;
    }
    if (action === 'flow-backup') { void openFlowBackupList(); return; }
    if (action === 'fig-open-drawio') openFigureFile('drawio');
    if (action === 'fig-open-folder') openFigureFile('folder');
  });
  $('figureBar').addEventListener('change', (event) => {
    const el = event.target;
    if (el.dataset.action !== 'pick-area') return;
    state.figArea = el.value;
    renderFigure();
    renderSide();
    persistSession();
  });
  // 分屏分隔条：左右拖 = 改气泡图所占宽度（只改界面比例，不写关卡数据）。
  $('flowSplitHandle').addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    flowSplitDragging = true;
    const onMove = (ev) => {
      if (!flowSplitDragging) return;
      const box = $('flowViews').getBoundingClientRect();
      if (!(box.width > 0)) return;
      flowSplitRatio = Math.max(0.25, Math.min(0.75, (ev.clientX - box.left) / box.width));
      $('bubbleHost').style.flex = `0 0 ${Math.max(24, Math.round((1 - flowSplitRatio) * 100))}%`;
    };
    const onUp = () => {
      flowSplitDragging = false;
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
  });

  // 文档 + 怪物设计页面（内容设计页签）
  $('docHost').addEventListener('click', (event) => {
    const pageBtn = event.target.closest('[data-action="pick-doc-page"]');
    if (pageBtn) {
      if ((pageBtn.dataset.page || '') === 'monster') openMonsterDesignPage();
      else closeMonsterDesignPage();
      return;
    }
    const monsterBtn = event.target.closest('[data-action^="md-"]');
    if (monsterBtn && state.docPage === 'monster' && onMonsterPageClick(monsterBtn.dataset.action, monsterBtn)) return;
    const tab = event.target.closest('[data-action="pick-doc"]');
    if (tab) {
      const file = tab.dataset.file;
      leaveDocEditor(() => {
        state.docPage = 'doc';
        state.docs.file = file;
        state.docs.loadedFile = '';
        renderDoc();
        renderSide();
      });
      return;
    }
    const anchor = event.target.closest('a[data-anchor]');
    if (anchor) {
      event.preventDefault();
      jumpToAnchor(anchor.dataset.anchor);
    }
  });
  // 怪物设计页面：输入 / 选择都直接改（没有「查看 / 编辑」两态）。
  $('docHost').addEventListener('change', (event) => {
    const el = event.target;
    if (!el || !el.dataset || state.docPage !== 'monster') return;
    const action = el.dataset.action || '';
    if (action === 'md-rename') { renameDesignFromInput(el); return; }
    if (action === 'md-duty') {
      const group = el.closest('.duties-group');
      const name = String(el.dataset.name || (group && group.dataset.name) || '');
      if (!name || !group) return;
      const values = [...group.querySelectorAll('input[type="checkbox"]')].filter((box) => box.checked)
        .map((box) => String(box.dataset.duty || '')).filter(Boolean);
      changeDesignField(name, { duties: values });
      return;
    }
    if (action === 'md-field') {
      const name = String(el.dataset.name || '');
      const field = String(el.dataset.field || '');
      if (!name || !field) return;
      changeDesignField(name, { [field]: String(el.value == null ? '' : el.value) });
      return;
    }
    if (action === 'md-draft-tier' && state.monsterPage.draft) {
      state.monsterPage.draft.tier = String(el.value || '');
      return;
    }
    if (action === 'md-draft-attack' && state.monsterPage.draft) {
      state.monsterPage.draft.attackType = String(el.value || '');
    }
  });
  $('docHost').addEventListener('input', (event) => {
    const el = event.target;
    if (!el || !el.dataset) return;
    const action = el.dataset.action || '';
    if (action === 'md-search' && state.docPage === 'monster') {
      state.monsterPage.query = String(el.value == null ? '' : el.value);
      state.monsterPage.focusSearch = true;
      renderMonsterDesignPage();
      return;
    }
    if (action === 'md-draft-name' && state.monsterPage.draft) {
      state.monsterPage.draft.name = String(el.value == null ? '' : el.value);
    }
  });
  $('btnDocEdit').addEventListener('click', () => startDocEdit());
  $('btnDocSave').addEventListener('click', () => { saveDoc(); });
  $('btnDocCancel').addEventListener('click', () => cancelDocEdit());
  $('btnDocPreview').addEventListener('click', () => {
    state.docs.preview = !state.docs.preview;
    renderDoc();
  });
  $('docEditor').addEventListener('input', (event) => {
    state.docs.draft = event.target.value;
    renderDocBar(activeDoc());
  });
  $('docEditor').addEventListener('keydown', (event) => {
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === 's') { event.preventDefault(); saveDoc(); return; }
    if (event.key === 'Escape') { event.preventDefault(); cancelDocEdit(); return; }
    if (event.key === 'Tab') {
      event.preventDefault();
      const el = event.target;
      const start = el.selectionStart;
      const text = `${el.value.slice(0, start)}  ${el.value.slice(el.selectionEnd)}`;
      el.value = text;
      el.selectionStart = start + 2;
      el.selectionEnd = start + 2;
      state.docs.draft = text;
      renderDocBar(activeDoc());
    }
  });
  $('btnDocFolder').addEventListener('click', () => {
    const active = (state.docs.catalog ? state.docs.catalog.docs : []).find((d) => d.file === state.docs.file);
    if (active && api) api.openPath(active.file.replace(/[\\/][^\\/]+$/, ''));
  });

  // 问题条
  $('issueCounts').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-level]');
    if (!btn) return;
    const level = btn.dataset.level;
    const first = state.model ? state.model.issues.find((it) => it.level === level && it.ref_id) : null;
    if (first) {
      focusRef({ type: guessRefType(first.ref_id), id: first.ref_id });
      $('issueList').classList.add('hidden');
    } else {
      $('issueList').classList.remove('hidden');
    }
  });
  $('issueToggle').addEventListener('click', () => $('issueList').classList.toggle('hidden'));
  $('issueList').addEventListener('click', (event) => {
    const row = event.target.closest('[data-action="focus-issue"]');
    if (!row) return;
    focusRef({ type: guessRefType(row.dataset.ref), id: row.dataset.ref });
    $('issueList').classList.add('hidden');
  });

  // 编辑操作条（左下角，替换原来的新建 / 复制 / 删除 / 吸附）
  $('floatTools').addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target || target.disabled) return;
    const action = target.dataset.action;
    if (action === 'patrol-preview') { togglePatrolPreview(); return; }
    if (action === 'cut') { setTool('cut'); return; }
    if (action === 'local-adjust') {
      const tool = localAdjustSelectedTool();
      if (!tool) return;
      if (state.localFloor && state.localFloor.toolId === tool.id) {
        state.localFloor = null;
        renderViewbar();
        return;
      }
      state.localFloor = {
        toolId: tool.id, activeId: localAdjustmentsOf(tool)[0]?.id || '', picking: false, drag: null,
      };
      if (!localAdjustmentsOf(tool).length) beginLocalAdjustPick();
      else {
        if (state.view !== '2d') setView('2d');
        else renderAll();
      }
      return;
    }
    if (action === 'duplicate') duplicateSelection();
    if (action === 'mirror-x') mirrorSelection('x');
    if (action === 'mirror-y') mirrorSelection('y');
    if (action === 'mirror-copy-x') mirrorSelectionCopy('x');
    if (action === 'array-tools') openArrayDialog();
    if (action === 'delete') deleteSelection();
  });

  // 右栏
  $('sidePanel').addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    // 山体（3b-2）「换一批」：按钮走 click（不是 change），一次点击 = 一步撤销；定稿 / 被拒都 toast 中文原因。
    if (action === 'reroll-mountain') { rerollSelectedMountain(); return; }
    if (action === 'summon-method-preset') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      snapshot();
      const out = setMarkerField(state.doc, state.selection.id, 'summonMethod', target.dataset.text || '');
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '出现方式写不了', 'bad');
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      return;
    }
    if (action === 'monster-group-new') {
      if (!state.doc) return;
      const ids = (state.selected || []).filter((ref) => ref && ref.type === 'marker')
        .map((ref) => ((state.doc.birdseye && state.doc.birdseye.markers) || [])
          .find((marker) => marker && marker.id === ref.id) || null)
        .filter((marker) => isMonsterMarker(marker));
      if (!ids.length) { toast('先选中要编组的六档怪物', 'bad'); return; }
      snapshot();
      const out = createMonsterGroup(state.doc, ids.map((marker) => marker.id));
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '编组没有成功', 'bad');
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      toast(`已编为怪物组 ${out.group.id}`, 'ok');
      return;
    }
    if (action === 'fold-toggle') { toggleFold(target.dataset.fold || ''); return; }
    if (action === 'guide-jump') { jumpToGuide(target.dataset.id || ''); return; }
    if (action === 'goal-unlink') { unlinkGuideFromGoal(target.dataset.id || ''); return; }
    if (action === 'goal-delete') { deleteGoalMid(target.dataset.id || ''); return; }
    if (action === 'guide-node-pick-toggle') { toggleGuideNodePick(target.dataset.id || ''); return; }
    if (action === 'guide-unbind-route') { unbindGuideRoute(target.dataset.id || ''); return; }
    if (action === 'guide-child-add-point') { toggleGuideChildPick(target.dataset.id || ''); return; }
    if (action === 'guide-child-remove') { removeGuideChildAt(target.dataset.id || '', Number(target.dataset.index)); return; }
    if (action === 'guide-child-jump') { jumpToGuideChild(target.dataset.id || '', Number(target.dataset.index)); return; }
    if (action === 'route-node-add-guide') { addGuideFromRouteNode(target.dataset.id || ''); return; }
    if (action === 'route-jump') { jumpToRouteRef(target.dataset.type || 'route-node', target.dataset.id || ''); return; }
    if (action === 'route-node-connect') { startRouteConnect(target.dataset.id || ''); return; }
    if (action === 'route-node-delete') { select({ type: 'route-node', id: target.dataset.id || '' }); deleteRouteSelection(); return; }
    if (action === 'route-edge-delete') { select({ type: 'route-edge', id: target.dataset.id || '' }); deleteRouteSelection(); return; }
    if (action === 'route-edge-oneway') { toggleRouteEdgeOneWay(target.dataset.id || ''); return; }
    if (action === 'route-edge-reverse') { reverseRouteEdgeDir(target.dataset.id || ''); return; }
    if (action === 'route-node-emotion-add') { addRouteNodeEmotionAt(target.dataset.id || ''); return; }
    if (action === 'route-node-emotion-remove') { removeRouteNodeEmotionAt(target.dataset.id || '', Number(target.dataset.index)); return; }
    // 巡逻路径专用编排区（选中 encounter 时出现）：稳定 action + data-index。
    if (action === 'patrol-pick-toggle') { togglePatrolPick(); return; }
    if (action === 'patrol-undo-point') { undoPatrolWaypoint(); return; }
    if (action === 'patrol-clear') { clearPatrolWaypoints(); return; }
    if (action === 'patrol-remove-point') { removePatrolWaypoint(target.dataset.index); return; }
    if (action === 'patrol-move-up') { movePatrolWaypoint(target.dataset.index, -1); return; }
    if (action === 'patrol-move-down') { movePatrolWaypoint(target.dataset.index, 1); return; }

    if (action === 'fit') { if (state.view === '2d') view2d.reset(); else view3d.reset(); }
    if (action === 'add-shape') addNewShape('wall');
    if (action === 'delete') deleteSelection();
    if (action === 'duplicate') duplicateSelection();
    // 「＋ 键值」是按钮（不触发 change）：点它时从同一行两个输入框读键与值。
    if (action === 'marker-attrs-set' && !target.dataset.key) {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      const box = target.closest('.marker-attr-new');
      const keyEl = box ? box.querySelector('.attr-key-new') : null;
      const valEl = box ? box.querySelector('.attr-val-new') : null;
      const key = keyEl ? String(keyEl.value || '').trim() : '';
      const value = valEl ? String(valEl.value || '') : '';
      if (!key) { toast('先填键名（小写）', 'bad'); return; }
      snapshot();
      const out = setMarkerAttrs(state.doc, state.selection.id, key, value);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个键值写不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    // 触发区的「加 / 删」是按钮（不触发 change）：与「＋ 键值」同款，从按钮所在行读值。
    if (action === 'trigger-target-add') {
      if (!state.doc || !state.selection || state.selection.type !== 'trigger-zone') return;
      const box = target.closest('.trigger-target-new');
      const typeEl = box ? box.querySelector('.trigger-target-type') : null;
      const refEl = box ? box.querySelector('.trigger-target-ref') : null;
      snapshot();
      const out = addTarget(state.doc, state.selection.id, {
        type: typeEl ? typeEl.value : 'zone',
        ref: refEl ? refEl.value : '',
      });
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '目标加不上', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'remove-trigger-target') {
      if (!state.doc || !state.selection || state.selection.type !== 'trigger-zone') return;
      snapshot();
      const out = removeTarget(state.doc, state.selection.id, Number(target.dataset.index));
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这条目标删不掉', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'trigger-condition-add') {
      if (!state.doc || !state.selection || state.selection.type !== 'trigger-zone') return;
      const box = target.closest('.trigger-condition-new');
      const kindEl = box ? box.querySelector('.trigger-condition-kind') : null;
      const refEl = box ? box.querySelector('.trigger-condition-ref') : null;
      snapshot();
      const out = addCondition(state.doc, state.selection.id, {
        kind: kindEl ? kindEl.value : 'key',
        ref: refEl ? refEl.value : '',
      });
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '条件加不上', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'remove-trigger-condition') {
      if (!state.doc || !state.selection || state.selection.type !== 'trigger-zone') return;
      snapshot();
      const out = removeCondition(state.doc, state.selection.id, Number(target.dataset.index));
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这条条件删不掉', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'marker-attrs-del') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      snapshot();
      const out = removeMarkerAttr(state.doc, state.selection.id, target.dataset.key || '');
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个键删不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'ungroup') ungroupSelection();
    if (action === 'batch-group') createGroupFromSelection();
    if (action === 'ugroup-dissolve') dissolveSelectedGroup();
    if (action === 'mirror-x') mirrorSelection('x');
    if (action === 'mirror-y') mirrorSelection('y');
    if (action === 'mirror-copy-x') mirrorSelectionCopy('x');
    if (action === 'mirror-copy-y') mirrorSelectionCopy('y');
    if (action === 'array-tools') openArrayDialog();
    if (action === 'toggle-wall' || action === 'toggle-wall-all') {
      const toolId = target.dataset.tool || '';
      const tool = toolId ? findTool(state.doc, toolId) : selectedTool();
      if (!tool) return;
      const hide = target.dataset.hide === '1';
      snapshot();
      const out = action === 'toggle-wall'
        ? setToolWallHidden(state.doc, tool.id, target.dataset.key || '', hide)
        : setToolAllWallsHidden(state.doc, tool.id, hide);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '墙体显示改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      // commitEdit 只刷 3D；2D 画布要走 renderAll → renderStageHost 才会按新 shapes 重画。
      renderAll();
      // 刚被隐藏的那段墙可能正是当前选中件：落到同一工具还存在的构件上
      // （房间 / 自定义房间落地面；装饰墙全隐藏就取消选中，画布顶栏「已隐藏」可一键恢复）。
      const sel = state.selection;
      const stillThere = sel && sel.type === 'shape'
        && state.model.shapes.some((shape) => shape.id === sel.id);
      if (!stillThere) {
        const fallback = state.model.shapes.find((shape) => shape.tool === tool.id) || null;
        select(fallback ? { type: 'shape', id: fallback.id } : null);
      }
      return;
    }
    if (action === 'detach-decor') { detachSelectedDecor(); return; }
    if (action === 'detach-door') {
      const tool = selectedTool();
      if (!tool || !tool.host) return;
      // §9.3.4：窄檐取下后保留 center / axis（退化成自由放置），门窗族仍走合墙链；其它类型不管。
      if (tool.type === 'ledge') {
        snapshot();
        if (!detachLedge(state.doc, tool.id)) { state.history.pop(); return; }
        state.dirty = true;
        commitEdit();
        renderAll();
          toast('已把窄檐从墙上取下', 'ok');
        return;
      }
      if (!OPENER_TYPES.includes(tool.type)) return;
      snapshot();
      detachDoor(state.doc, tool.id);
      state.dirty = true;
      commitEdit();
      renderAll();
      toast(`已把${toolLabel(tool.type)} ${tool.id} 从墙上取下，墙已合回一段`, 'ok');
    }
    if (action === 'toggle-end-link') {
      const tool = selectedTool();
      if (!tool || !isSpanTool(tool)) return;
      const endIndex = Number(target.dataset.end) === 1 ? 1 : 0;
      const on = target.checked === true;
      snapshot();
      setEndLinkSwitch(tool, endIndex, on);
      if (on) {
        // 打开 = 立刻按「这一端现在压着的房间 / 平台」接一次（高度差得在 44° 能到的范围里）。
        const index = endIndex === 0 ? 0 : tool.path.length - 1;
        const point = tool.path[index];
        const host = spanLinkHostAt(state.doc, Number(point[0]), Number(point[1]));
        if (!host) {
          toast('这一端没压在房间 / 平台上：先把它拖到房间 / 平台上，或者关掉这个开关', 'bad');
        } else {
          const out = forceLinkSpanEnd(state.doc, tool, endIndex, host.id, endLinkOpts());
          if (!out.ok && out.reason === 'tooSteep') {
            toast('够不着：这一段太短，坡度会超过 44°', 'bad');
          }
        }
      }
      state.dirty = true;
      // commitEdit 里做联通重算：从「已解开」切回「自动」时立即跟到宿主地面。
      commitEdit();
      renderAll();
      if (view2d && state.view === '2d') view2d.setModel(state.model, state.selection);
      return;
    }
    if (action === 'ue-check') checkUe();
    if (action === 'ue-backup') runUeStep('backup');
    if (action === 'ue-build') runUeStep('build');
    if (action === 'ue-smoke') runUeStep('smoke');
    if (action === 'ue-geometry') runUeStep('geometry');
    if (action === 'ue-pipeline') runUePipeline();
    if (action === 'ue-cancel') { if (api) api.ueCancel(); }
    if (action === 'ue-readback') readUeReports();
    if (action === 'acceptance-drift') runUeStep('drift');
    if (action === 'acceptance-report') runAcceptanceReport();
    if (action === 'acceptance-snapshot') snapshotAcceptanceVersion();
    if (action === 'pick-doc') {
      const file = target.dataset.file || '';
      if (!file) return;
      if (state.stage !== '4') setStage('4');
      state.docs.file = file;
      state.docs.loadedFile = '';
      renderAll();
      if (!state.docs.catalog) refreshCatalog().then(() => renderAll());
      return;
    }
    if (action === 'fig-open-drawio') openFigureFile('drawio');
    if (action === 'fig-open-folder') openFigureFile('folder');
    if (action === 'focus-issue') {
      const ref = target.dataset.ref;
      if (ref) focusRef({ type: guessRefType(ref), id: ref });
    }
  });

  const onPanelChange = (event) => {
    const el = event.target;
    const action = el.dataset.action;
    if (!action) return;
    // 六档投放点：职能多选（整体替换，留空 = 继承设计）与能力锁说明（留空 = 继承设计）。
    if (action === 'marker-duty-toggle') { applyMarkerDutyToggle(el); return; }
    if (action === 'marker-ability-note') { applyMarkerAbilityNote(el); return; }
    if (action === 'set-monster-group') {
      if (!state.doc) return;
      snapshot();
      const out = setMonsterGroup(state.doc, el.dataset.marker || '', el.value);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '怪物组改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      return;
    }
    if (action === 'set-monster-summon-trigger') {
      if (!state.doc) return;
      const id = el.dataset.marker || '';
      const target = String(el.value || '');
      const marker = (((state.doc || {}).birdseye || {}).markers || []).find((m) => m && m.id === id);
      if (!target && !(marker && marker.summonTriggerId)) return;
      snapshot();
      const out = target
        ? assignMonstersToTrigger(state.doc, [id], target)
        : unassignMonsterFromTrigger(state.doc, id);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '归属改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      toast(target ? '已归到触发召唤点：这只怪显示「召」' : '已解除触发召唤点归属', 'ok');
      return;
    }
    if (action === 'set-summon-event') {
      if (!state.doc) return;
      snapshot();
      const out = setSummonEvent(state.doc, el.dataset.marker || '', el.value);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '触发事件关联改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      return;
    }
    if (action === 'monster-group-join') {
      if (!state.doc || !el.value) return;
      const ids = (state.selected || []).filter((ref) => ref && ref.type === 'marker')
        .map((ref) => ((state.doc.birdseye && state.doc.birdseye.markers) || [])
          .find((marker) => marker && marker.id === ref.id) || null)
        .filter((marker) => isMonsterMarker(marker));
      if (!ids.length) { toast('先选中要加入组的六档怪物', 'bad'); return; }
      snapshot();
      const out = joinMonsterGroup(state.doc, ids.map((marker) => marker.id), el.value);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '加入怪物组没有成功', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      toast(`已把 ${ids.length} 只怪加入 ${out.group.id}`, 'ok');
      return;
    }
    if (action === 'acceptance-area-state') { setAreaStateFromUi(el); return; }
    if (action === 'guide-field') {
      changeGuideField(el.dataset.id || (state.selection && state.selection.id) || '', el.dataset.field || '', el.value);
      return;
    }
    if (action === 'route-node-field') {
      const field = el.dataset.field || '';
      const raw = el.value;
      const value = field === 'start' || field === 'end' ? Boolean(el.checked) : raw;
      changeRouteNodeField(el.dataset.id || '', field, value);
      return;
    }
    if (action === 'route-node-emotion-label') {
      setRouteNodeEmotionLabel(el.dataset.id || '', Number(el.dataset.index), el.value);
      return;
    }
    if (action === 'route-node-emotion-custom') {
      const word = String(el.value == null ? '' : el.value).trim();
      if (!word) { renderSide(); return; }
      setRouteNodeEmotionLabel(el.dataset.id || '', Number(el.dataset.index), word);
      return;
    }
    if (action === 'guide-verdict') { changeGuideVerdict(el.dataset.id || '', el.value); return; }
    if (action === 'guide-verdict-note') { changeGuideVerdictNote(el.dataset.id || '', el.value); return; }
    if (action === 'guide-devstatus') { changeGuideDevStatus(el.dataset.id || '', el.value); return; }
    if (action === 'guide-devnote') { changeGuideDevNote(el.dataset.id || '', el.value); return; }
    if (action === 'guide-child-role') {
      changeGuideChildRole(el.dataset.id || '', Number(el.dataset.index), el.value);
      return;
    }
    if (action === 'guide-child-text') {
      changeGuideChildText(el.dataset.id || '', Number(el.dataset.index), el.value);
      return;
    }
    if (action === 'guide-attach-pick') {
      const guideId = String(el.value || '');
      if (!guideId) return;
      const sel = state.selection;
      if (!sel || !['marker', 'shape', 'water'].includes(sel.type)) return;
      const out = commitGuideEdit((doc) => addGuideRefChild(doc, guideId, { type: sel.type, id: sel.id }, GUIDE_ROLE_DEFAULT));
      if (out) toast('已加入这条引导目的（角色先按「吸引注意」，到引导的右栏可改）', 'ok');
      return;
    }
    if (action === 'ugroup-name') {
      renameSelectedGroup(el.value);
      return;
    }
    if (action === 'set-aabb') {
      if (!state.doc || !state.selection) return;
      const axis = Number(el.dataset.axis);
      const value = Number(el.value);
      if (!Number.isFinite(value)) return;
      // 整体控件 / 工具编组的包围盒：工具按参数重算，旧的按线性缩放落到所有构件。
      if (el.dataset.type === 'group') {
        const shape = state.selection.type === 'shape'
          ? ((state.doc.birdseye || {}).shapes || []).find((item) => item.id === state.selection.id)
          : null;
        const group = shape && shape.group;
        if (!group) return;
        const toolId = toolIdFromGroup(group);
        if (toolId) {
          const box = toolUnion(state.doc, toolId);
          if (!box) return;
          snapshot();
          const out = resizeToolToAabb(state.doc, toolId, withEdge(box, axis, value));
          if (!out.ok) {
            state.history.pop();
            toast(out.reason || '改不了这个尺寸', 'bad');
            return;
          }
        } else {
          const box = groupAabb(state.doc, group);
          if (!box) return;
          snapshot();
          scaleGroupTo(state.doc, group, withEdge(box, axis, value));
        }
        state.dirty = true;
        commitEdit();
        renderAll();
          return;
      }
      const ref = { type: state.selection.type, id: state.selection.id };
      const aabb = refAabb(state.doc, ref);
      if (!aabb) return;
      snapshot();
      setRefAabb(state.doc, ref, withEdge(aabb, axis, value));
      commitEdit();
      renderAll();
    }
    if (action === 'set-pos') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      const marker = state.doc.birdseye.markers.find((m) => m.id === state.selection.id);
      if (!marker) return;
      snapshot();
      const prevPos = Array.isArray(marker.pos) ? marker.pos.slice() : null;
      marker.pos[Number(el.dataset.axis)] = Number(el.value);
      // 敌人投放点自己就是巡逻路线的第 1 个点：改坐标时起点跟着走（老数据没有起点的也补上）。
      if (Number(el.dataset.axis) !== 2) syncPatrolOrigin(marker, prevPos);
      // TASK-059：壁灯改坐标后重新吸附墙面（不吸附到墙时 host 清空，校验报 P1）。
      if (marker.kind === 'light') snapLightHost(state.doc, marker);
      commitEdit();
      renderAll();
    }
    if (action === 'set-trigger-zone-field') {
      if (!state.doc || !state.selection || state.selection.type !== 'trigger-zone') return;
      const field = el.dataset.field || '';
      const raw = String(el.value == null ? '' : el.value);
      snapshot();
      const out = setTriggerZoneField(state.doc, state.selection.id, field, raw);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个字段改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'set-water-field') {
      if (!state.doc || !state.selection || state.selection.type !== 'water') return;
      const field = el.dataset.field || '';
      const raw = String(el.value == null ? '' : el.value);
      snapshot();
      const out = setWaterBodyField(state.doc, state.selection.id, field, raw);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个字段改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'set-trigger-target') {
      if (!state.doc || !state.selection || state.selection.type !== 'trigger-zone') return;
      const index = Number(el.dataset.index);
      const field = el.dataset.field || '';
      const raw = String(el.value == null ? '' : el.value);
      snapshot();
      const out = setTargetField(state.doc, state.selection.id, index, field, raw);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这条目标改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'set-trigger-condition') {
      if (!state.doc || !state.selection || state.selection.type !== 'trigger-zone') return;
      const index = Number(el.dataset.index);
      const field = el.dataset.field || '';
      const raw = String(el.value == null ? '' : el.value);
      snapshot();
      const out = setConditionField(state.doc, state.selection.id, index, field, raw);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这条条件改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'set-marker-description') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      const raw = String(el.value == null ? '' : el.value);
      snapshot();
      const out = setMarkerDescription(state.doc, state.selection.id, raw);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '内容描述写不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'set-marker-field') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      const field = el.dataset.field || '';
      // 勾选框送布尔，其余送原文字符串；空串在 setMarkerField 里 = 删掉这个键（校验器报缺字段）。
      const raw = el.type === 'checkbox' ? Boolean(el.checked) : String(el.value == null ? '' : el.value);
      // 近旁 / 右栏名称输入已经在 input 里逐字落盘；失焦后的 change 只收尾，别再拍一条空撤销。
      if (field === 'ref' && state.selection && state.selection.type === 'marker') {
        const inlineMarker = rawMarkerById(state.selection.id);
        if (inlineMarker && String(inlineMarker.ref == null ? '' : inlineMarker.ref) === raw) {
          const changed = finishInlineFieldEdit();
          if (changed) { state.dirty = true; commitEdit(); renderAll(); }
          else { renderSide(); renderNearPanel(); }
          return;
        }
      }
      snapshot();
      const out = setMarkerField(state.doc, state.selection.id, field, raw);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个字段改不了', 'bad');
        renderSide();
        return;
      }
      if (field === 'path') {
        const edited = (((state.doc || {}).birdseye || {}).markers || [])
          .find((item) => item && item.id === state.selection.id);
        if (edited && edited.kind === 'encounter' && Array.isArray(edited.path) && edited.path.length) {
          edited.path = patrolPointsWithOrigin(edited.path, edited.pos);
        }
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    // TASK-052：NPC / 任务的专用控件（字段写 attrs，键名由字段表固定）；空值 = 删键。
    if (action === 'set-marker-attr-field') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      const field = el.dataset.field || '';
      const raw = el.type === 'checkbox' ? Boolean(el.checked) : String(el.value == null ? '' : el.value);
      snapshot();
      const out = setMarkerAttrField(state.doc, state.selection.id, field, raw);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个值不能用', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    // TASK-059：照明设施专用控件（字段写 attrs：ltype / lstyle / rot / lintensity / lcolor / lrange）。
    if (action === 'set-light-field') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      const field = el.dataset.field || '';
      const raw = String(el.value == null ? '' : el.value);
      snapshot();
      const out = setMarkerLightField(state.doc, state.selection.id, field, raw);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个光源参数改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    // TASK-059：壁灯重新吸附墙面（复用 findDoorHost；吸不上不拦放置，只清空 host 交给校验提示）。
    if (action === 'light-snap') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      const marker = ((state.doc.birdseye && state.doc.birdseye.markers) || [])
        .find((item) => item && item.id === state.selection.id);
      if (!marker || marker.kind !== 'light') return;
      snapshot();
      const out = snapLightHost(state.doc, marker);
      state.dirty = true;
      commitEdit();
      renderAll();
      toast(out.host ? '已吸附到墙面' : '附近没有可挂墙面：贴墙信息留空，校验会提示', out.host ? 'ok' : 'bad');
    }
    if (action === 'marker-attrs-set') {
      if (!state.doc || !state.selection || state.selection.type !== 'marker') return;
      let key = el.dataset.key || '';
      let value = String(el.value == null ? '' : el.value);
      if (!key) {
        const box = el.closest('.marker-attr-new');
        const keyEl = box ? box.querySelector('.attr-key-new') : null;
        const valEl = box ? box.querySelector('.attr-val-new') : null;
        key = keyEl ? String(keyEl.value || '') : '';
        value = valEl ? String(valEl.value || '') : '';
      }
      snapshot();
      const out = setMarkerAttrs(state.doc, state.selection.id, key, value);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个键值写不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
    }
    if (action === 'set-kind') {
      if (!state.doc || !state.selection || state.selection.type !== 'shape') return;
      snapshot();
      setShapeKind(state.doc, state.selection.id, el.value);
      commitEdit();
      renderAll();
    }
    if (action === 'set-rot') {
      if (!state.doc || !state.selection || state.selection.type !== 'shape') return;
      snapshot();
      setShapeRot(state.doc, state.selection.id, Number(el.value));
      commitEdit();
      renderAll();
    }
    if (action === 'toggle-show-ceiling') {
      const tool = selectedTool();
      if (!tool) return;
      snapshot();
      const out = setToolShowCeiling(state.doc, tool.id, Boolean(el.checked));
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个开关改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      return;
    }
    if (action === 'mech-door-size') {
      // 可交互门：右栏改门宽 / 门高（米）→ 写进落点 params（厘米）；校验不过拒绝写入并说清差多少。
      const toolId = el.dataset.tool || '';
      const field = el.dataset.field || '';
      const value = el.value;
      snapshot();
      const out = setMechDoorSize(state.doc, toolId, field === 'width' ? { width: value } : { height: value });
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个尺寸改不了', 'bad');
        renderSide();
        renderAll();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      return;
    }
    if (action === 'set-tool-field') {
      const tool = selectedTool();
      if (!tool) return;
      const field = el.dataset.field || '';
      // 房间 / 平台任意方向转（2026-12-19）：倾斜 / 翻滚走 setRoomTiltAxis（整件重物化 + 挂件继承）。
      // 装饰的圆柱 / 圆锥 / 立方体也有 pitch / roll 字段：它们仍走原来的 setToolField。
      if ((field === 'pitch' || field === 'roll')
        && ['room', 'polyroom', 'platform', 'polyplatform'].includes(tool.type)) {
        snapshot();
        const out = setRoomTiltAxis(state.doc, tool.id, field, el.value);
        if (!out.ok) {
          state.history.pop();
          toast(out.reason || '这个参数改不了', 'bad');
          renderSide();
          return;
        }
        state.dirty = true;
        commitEdit();
        renderAll();
        return;
      }
      // 改地面高度：先按目标高度算区间，通过才动数据（拒绝时数据与画面都不变，也不留快照）。
      if (field === 'z') {
        const target = String(el.value).trim() === '' ? NaN : Number(el.value);
        const span = Number.isFinite(target) ? heightIntervalOfTool(tool, target) : null;
        if (span && !heightFitsBands(span[0], span[1])) {
          rejectHeightChange();
          renderSide();
          return;
        }
      }
      // 复选框字段（如山体「定稿」）读 el.checked（布尔）；其余控件读 el.value（数字 / 下拉按字符串交给 shared 转）。
      const value = field === 'finalized' ? Boolean(el.checked) : el.value;
      snapshot();
      const out = setToolField(state.doc, tool.id, field, value);
      if (!out.ok) {
        state.history.pop();
        toast(out.reason || '这个参数改不了', 'bad');
        renderSide();
        return;
      }
      state.dirty = true;
      commitEdit();
      renderAll();
      // 定稿 / 取消定稿会改禁用态与顶部提示；换一批等按钮的禁用也跟着刷。
      renderNearPanel();
    }
  };
  $('sidePanel').addEventListener('change', onPanelChange);
  $('nearPanel').addEventListener('change', onPanelChange);
  // 近旁面板里的按钮（目前只有山体「换一批」）：它没有整套 click 分发，这里单独兜一个。
  $('nearPanel').addEventListener('click', (event) => {
    const target = event.target && event.target.closest ? event.target.closest('[data-action="reroll-mountain"]') : null;
    if (target) rerollSelectedMountain();
  });
  // 近旁面板里的两级选择（类型分段、关联、取消、去设计页）与「转为触发召唤点」。
  $('nearPanel').addEventListener('click', (event) => {
    const hit = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
    if (!hit) return;
    const action = hit.dataset.action || '';
    if (action === 'lp-pick-tier') {
      if (!state.linkPick) return;
      const tier = String(hit.dataset.tier || '');
      state.linkPick.tier = MONSTER_TIERS.includes(tier) ? tier : '';
      state.linkPick.query = '';
      state.linkPick.pending = '';
      renderNearPanel();
      return;
    }
    if (action === 'lp-cancel') { state.linkPick = null; renderNearPanel(); return; }
    if (action === 'lp-link') { linkPickConfirm(); return; }
    if (action === 'lp-goto-design') {
      const tier = String(hit.dataset.tier || '');
      state.linkPick = null;
      openMonsterDesignPage(MONSTER_TIERS.includes(tier) ? tier : '');
      return;
    }
    if (action === 'marker-to-trigger') { convertMarkerToTrigger(hit.dataset.marker || ''); return; }
  });

  // 命令面板
  $('paletteInput').addEventListener('input', (event) => {
    state.palette.query = event.target.value;
    state.palette.index = 0;
    renderPalette();
  });
  $('paletteInput').addEventListener('keydown', (event) => {
    const count = (state.palette.items || []).length;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (count) { state.palette.index = (state.palette.index + 1) % count; renderPalette(); }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (count) { state.palette.index = (state.palette.index - 1 + count) % count; renderPalette(); }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      runPalette(state.palette.index);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closePalette();
    }
  });
  $('paletteList').addEventListener('click', (event) => {
    const item = event.target.closest('.palette-item');
    if (!item) return;
    runPalette(Number(item.dataset.index));
  });
  $('palette').addEventListener('click', (event) => {
    if (event.target.classList.contains('palette-backdrop')) closePalette();
  });

  // 弹窗里的输入：设置页先收进 settingsDraft；阵列参数收进 arrayDraft。
  // 关闭发生在 onChoice 之前，所以两处都要在输入时就记下来。
  function captureModalInput(event) {
    const el = event.target;
    if (!el) return;
    if (state.settingsDraft && el.dataset && el.dataset.setting) {
      setSettingsValue(state.settingsDraft, el.dataset.setting, el.value);
      // 自然光页切「模式 / 时段预设」：六字段的可用状态与「未验证（需回标尺关重验）」提示要立刻跟着变。
      if (state.settingsDraft.kind === 'sunlight'
        && (el.dataset.setting === 'sunlight.preset' || el.dataset.setting === 'sunlight.mode')) {
        refreshSettingsDraftModal();
      }
    }
    if (state.newLevelDraft && el.id) {
      if (el.id === 'newLevelId') state.newLevelDraft.levelId = el.value;
      if (el.id === 'newLevelName') state.newLevelDraft.name = el.value;
      // 编号报错后用户继续改输入：红字收掉（弹窗不关、输入不动）。
      if (el.id === 'newLevelId' || el.id === 'newLevelName') clearModalError('new-level');
    }
    if (!el.id || !state.arrayDraft) return;
    if (el.id === 'arrayCount') state.arrayDraft.count = Number(el.value);
    if (el.id === 'arrayDx') state.arrayDraft.dx = Number(el.value);
    if (el.id === 'arrayDy') state.arrayDraft.dy = Number(el.value);
  }
  $('modalStack').addEventListener('input', captureModalInput);
  $('modalStack').addEventListener('change', captureModalInput);

  // 弹窗栈：设置页的「恢复默认」只改表单；其余按钮关闭并回 onChoice。
  $('modalStack').addEventListener('click', (event) => {
    if (event.target.closest('[data-action="settings-reset"]')) {
      resetSettingsDraft();
      return;
    }
    const fontStep = event.target.closest('[data-action="font-scale-step"]');
    if (fontStep) {
      const draft = state.settingsDraft;
      if (draft && draft.mode === 'font') setSettingsValue(draft, 'font', draft.value + (Number(fontStep.dataset.step) || 0));
      return;
    }
    const backupPick = event.target.closest('[data-flow-backup-pick]');
    if (backupPick) {
      void previewFlowBackup(backupPick.dataset.flowBackupPick);
      return;
    }
    const btn = event.target.closest('[data-action="modal-run"]');
    if (!btn) return;
    const id = btn.dataset.modal;
    const choice = btn.dataset.choice;
    const modal = state.modals.find((m) => m.id === id);
    // beforeChoice 返回非空 = 拦下：弹窗保持打开、输入不动，只出红字。
    if (interceptModalChoice(modal, choice)) return;
    closeModal(id, 'action');
    if (modal && typeof modal.onChoice === 'function') modal.onChoice(choice);
  });

  /** Ctrl+A 只作用于中间操作区：内容设计全选正文、流程图 / 概括图全选图元，不动整个界面。
   *  焦点在输入框 / 文档编辑器里时让浏览器自己处理（不拦）。 */
  function selectAllInWorkspace() {
    const mode = currentMode();
    if (mode === 'doc') {
      if (state.docs.editing) {
        const editor = $('docEditor');
        if (editor) { editor.focus(); editor.select(); }
        return;
      }
      const main = $('docMain');
      if (!main || main.classList.contains('hidden')) return;
      const range = document.createRange();
      range.selectNodeContents(main);
      const selection = window.getSelection();
      if (!selection) return;
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    if (mode === 'flow' || mode === 'concept') {
      const ui = drawioUiFor(mode);
      const view = drawioViews[ui];
      if (!view || !view.isReady()) return;
      if (typeof view.selectAll === 'function') view.selectAll();
      return;
    }
    // 白盒：全选当前楼层里画得出来的构件（PLAN §10.3.4）。没选层就全选所有层。
    if (!state.model) { toast('还没打开关卡', ''); return; }
    const ids = (state.model.shapes || [])
      .filter((shape) => state.levelFilter < 0 || shape.levelIndex === state.levelFilter)
      .map((shape) => shape.id);
    if (!ids.length) { toast('这一层没有可选的构件', ''); return; }
    setSelectionSet(refsOfShapes(ids));
    toast(`已全选 ${ids.length} 件${state.levelFilter >= 0 ? '（本层）' : ''}`, '');
  }

  // ---------- 关卡骨架的剪贴板（Ctrl+C / X / V，2026-12-19） ----------
  // 只收骨架里看得到的五类工具（房间 / 平台，含自定义；通道）与出生点 / 存档点。
  // 挂件（门窗 / 装饰等）在骨架里不显示，也不写进剪贴板；剪切照常按白盒规矩连带挂件。
  /** 当前选中的骨架单位 → 可序列化的剪贴板条目。 */
  function clipboardEntries() {
    const out = [];
    if (!state.doc) return out;
    const seen = new Set();
    const markers = ((state.doc.birdseye || {}).markers || []);
    for (const ref of state.selected || []) {
      const unit = unitOfRef(ref);
      if (!unit) continue;
      if (unit.type === 'group') {
        const id = toolIdFromGroup(unit.id);
        if (!id || seen.has('tool:' + id)) continue;
        const tool = findTool(state.doc, id);
        if (!tool || !isSkeletonTool(tool)) continue;
        seen.add('tool:' + id);
        out.push({ kind: 'tool', data: JSON.parse(JSON.stringify(tool)) });
      } else if (unit.type === 'marker') {
        if (seen.has('marker:' + unit.id)) continue;
        const marker = markers.find((item) => item && item.id === unit.id);
        if (!marker || (marker.kind !== 'spawn' && marker.kind !== 'checkpoint')) continue;
        seen.add('marker:' + unit.id);
        out.push({ kind: 'marker', data: JSON.parse(JSON.stringify(marker)) });
      }
    }
    return out;
  }

  function copySelectionToClipboard(cut) {
    if (!state.doc || !state.skeleton) return;
    const items = clipboardEntries();
    if (!items.length) {
      toast('先选中骨架里的房间 / 平台 / 通道 / 出生点 / 存档点', '');
      return;
    }
    state.clipboard = { items, cut: Boolean(cut) };
    renderShortcutHints();
    if (cut) {
      // 走和白盒 Delete 同一条删除路径（快照 / 连带挂件 / 撤销都在里面）。
      deleteSelection();
      toast(`已剪切 ${items.length} 件：Ctrl+V 粘贴`, '');
    } else {
      toast(`已复制 ${items.length} 件：Ctrl+V 粘贴`, '');
    }
  }

  function pasteClipboard() {
    const clip = state.clipboard;
    if (!state.doc || !state.model) return;
    if (!state.skeleton) { toast('骨架剪贴板只在「关卡骨架」里粘贴', ''); return; }
    if (!clip || !Array.isArray(clip.items) || !clip.items.length) {
      toast('剪贴板是空的：先用 Ctrl+C 或 Ctrl+X 复制', '');
      return;
    }
    const doc = state.doc;
    if (!doc.birdseye) doc.birdseye = { shapes: [], markers: [], tools: [] };
    if (!Array.isArray(doc.birdseye.tools)) doc.birdseye.tools = [];
    if (!Array.isArray(doc.birdseye.markers)) doc.birdseye.markers = [];
    snapshot();
    // 复制后粘贴错开 1 米（跟白盒 Ctrl+D 的错位一个规矩）；剪切后粘贴回到原位。
    const dx = clip.cut ? 0 : 1;
    const refs = [];
    let added = 0;
    let skippedSpawn = 0;
    let addedTool = false;
    for (const item of clip.items) {
      if (!item || !item.data) continue;
      if (item.kind === 'marker') {
        const data = item.data;
        if (data.kind !== 'spawn' && data.kind !== 'checkpoint') continue;
        if (data.kind === 'spawn' && !canAddSpawn(doc)) { skippedSpawn += 1; continue; }
        const copy = JSON.parse(JSON.stringify(data));
        copy.id = nextMarkerId(doc);
        if (dx && Array.isArray(copy.pos)) {
          copy.pos = [Math.round((Number(copy.pos[0]) + dx) * 1000) / 1000, copy.pos[1], copy.pos[2]];
        }
        doc.birdseye.markers.push(copy);
        refs.push({ type: 'marker', id: copy.id });
        added += 1;
        continue;
      }
      if (item.kind !== 'tool') continue;
      const src = item.data;
      if (!isSkeletonTool(src)) continue;
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = nextToolId(doc);
      // 指向旧对象的连通关系不能原样带走（原 id 可能已经不在了）。
      delete copy.endAnchor;
      doc.birdseye.tools.push(copy);
      materializeTool(doc, copy);
      if (dx) moveTool(doc, copy.id, [dx, 0, 0]);
      refs.push({ type: 'group', id: 'tool:' + copy.id });
      addedTool = true;
      added += 1;
    }
    if (!added) {
      state.history.pop();
      toast(skippedSpawn ? '全工作台只允许一个出生点：先删掉现有的才能再放' : '剪贴板里没有能粘贴的东西', 'bad');
      return;
    }
    if (addedTool) materializeCorridorAffected(doc);
    setSelectionSet(refs);
    state.dirty = true;
    commitEdit();
    renderAll();
    syncSelectionViews();
    if (state.view === '2d' && view2d) view2d.reveal(state.selection);
    if (state.view === '3d' && view3d) view3d.reveal();
    toast(`已粘贴 ${added} 件${skippedSpawn ? `（跳过 ${skippedSpawn} 个出生点：已有一个）` : ''}`, 'ok');
  }

  window.addEventListener('keydown', (event) => {
    const ctrl = event.ctrlKey || event.metaKey;
    const tag = (event.target && event.target.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    const key = event.key.toLowerCase();
    if (ctrl && !event.altKey && key === 'k') {
      event.preventDefault();
      if (state.palette.open) closePalette();
      else if (!state.modals.length) openPalette();
      return;
    }
    // Ctrl+E：内容设计里进文档编辑（再按一次回到预览由 取消 / 保存 控制）
    if (ctrl && !event.altKey && key === 'e' && currentMode() === 'doc' && state.docPage !== 'monster' && !state.docs.editing) {
      event.preventDefault();
      startDocEdit();
      return;
    }
    if (event.key === 'Escape' && $('tfSnapPop') && !$('tfSnapPop').classList.contains('hidden')) {
      event.preventDefault();
      setSnap3dPopoverOpen(false);
      return;
    }
    if (state.palette.open) {
      if (event.key === 'Escape') { event.preventDefault(); closePalette(); }
      return;
    }
    if (state.localFloor) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (state.localFloor.picking) endLocalAdjustPick();
        else { state.localFloor = null; renderAll(); }
      }
      if (state.localFloor && state.localFloor.picking) return;
    }
    // 通道武装时 TAB = 切「起点高度按哪类构件判断」（视口底部那行提示跟着变）。
    // 只在白盒画布 + 通道 / 桥工具 + 没在输入框里时吃 TAB；别的场合 TAB 照旧走焦点切换。
    // 起草中途按也行：只换判定口径，已经起的第一点与草稿点一个不丢。
    if (event.key === 'Tab' && !ctrl && !event.altKey && !event.shiftKey && !typing
      && !state.modals.length && currentMode() === 'whitebox'
      && (state.tool === 'corridor' || state.tool === 'bridge' || state.tool === 'brokenbridge')) {
      event.preventDefault();
      state.corridorStartHeight = startHeightMode(state.corridorStartHeight) === 'any' ? 'ground' : 'any';
      if (view2d && view2d.setStartHeightMode) view2d.setStartHeightMode(state.corridorStartHeight);
      if (view3d && view3d.setStartHeightMode) view3d.setStartHeightMode(state.corridorStartHeight);
      renderCorridorStartHint();
      return;
    }
    // F1~F5：顶栏五个页签（内容设计 / 流程图 / 概括鸟瞰图 / 白盒 / 开发项检查），跟页签后面写的提示一致。
    // 功能键不是打字，焦点在输入框 / 文档编辑器里也认；顺手吃掉 F1 的浏览器默认行为（帮助）。
    // 焦点在嵌入的 drawio 里时收不到这里的键盘——那条路由桥转发（见 drawio-bridge.js 的 host:key）。
    if ((event.key === 'F1' || event.key === 'F2' || event.key === 'F3' || event.key === 'F4' || event.key === 'F5')
      && !ctrl && !event.altKey) {
      event.preventDefault();
      switchByFunctionKey(event.key);
      return;
    }
    // 巡逻选点：Enter / Esc 退出（只改界面模式，不当普通编辑；输入框里照常打字）。
    if (state.patrolPicking && !typing && !state.modals.length && !state.palette.open
      && (event.key === 'Enter' || event.key === 'Escape')) {
      event.preventDefault();
      endPatrolPick();
      toast('已完成巡逻选点', '');
      return;
    }
    // 引导选点（挂路线节点 / 加独立节点）：Enter / Esc 退出（同路线口径）。
    if ((state.guideNodePick || state.guideChildPick) && !typing && !state.modals.length && !state.palette.open
      && (event.key === 'Enter' || event.key === 'Escape')) {
      event.preventDefault();
      const wasNode = Boolean(state.guideNodePick);
      endGuidePicks();
      toast(wasNode ? '已完成选节点' : '已完成加独立节点', '');
      return;
    }
    // 目标设计：放中期目标 / 选引导项关联 —— Esc / 右键退出（Enter 不结束）。
    if ((state.goalPlace || state.goalLinkMid) && !typing && !state.modals.length && !state.palette.open
      && event.key === 'Escape') {
      event.preventDefault();
      if (state.goalPlace) endGoalPlace();
      if (state.goalLinkMid) endGoalLink();
      return;
    }
    // 路线工具：Enter / Esc 结束（同巡逻口径）。
    if (state.routeTool.mode && !typing && !state.modals.length && !state.palette.open
      && (event.key === 'Enter' || event.key === 'Escape')) {
      event.preventDefault();
      endRouteTool();
      return;
    }
    if (event.key === 'Enter' && !state.modals.length && !state.palette.open) {
      if (view2d && view2d.pathActive && view2d.pathActive()) {
        event.preventDefault();
        view2d.finishPath();
        return;
      }
      if (view3d && view3d.pathActive && view3d.pathActive()) {
        event.preventDefault();
        view3d.finishPath();
        return;
      }
    }
    if (event.key === 'Escape') {
      if (state.modals.length) {
        const top = topModal(state.modals);
        if (top) closeModal(top.id, 'escape');
        return;
      }
      if (typing) return;
      if (state.summonAssignIds.length) {
        event.preventDefault();
        cancelSummonAssign();
        return;
      }
      // 量尺：先清点，再按一次退出（PLAN §10.3.2）。
      if (state.measure.on) {
        if (state.measure.points.length) { clearMeasure(); return; }
        setMeasureMode(false);
        return;
      }
      if (view2d && view2d.pathActive && view2d.pathActive()) {
        view2d.cancelPath();
        toast('已取消通道折线（工具还武装着）', '');
        return;
      }
      if (view3d && view3d.pathActive && view3d.pathActive()) {
        view3d.cancelPath();
        toast('已取消通道折线（工具还武装着）', '');
        return;
      }
      if (state.tool) { cancelTool(); return; }
      // 双击进组之后按 Esc：回到整组（不是直接清空）。
      if (state.groupEnter) { exitGroupEntry(); return; }
      clearWallQuick();
      select(null);
      return;
    }
    // 气泡图里按 ~：切「通道 / 流程」。放在 typing 返回之前 —— 在气泡的关键词 / 说明输入框里
    // 改完东西、焦点还留在输入框时，~ 也照样能切（只拦这一颗键，不往输入框里写字）。
    if (!ctrl && !event.altKey && currentMode() === 'flow'
      && !state.modals.length && !state.palette.open
      && (event.key === '~' || event.key === '`' || event.code === 'Backquote')) {
      event.preventDefault();
      switchByFunctionKey('~');
      return;
    }
    if (typing) return;
    // 网状路线：R 从选中节点拉线；T 切单向 / 双向；Shift+T 反转方向。
    if (currentMode() === 'whitebox' && !state.modals.length && !state.palette.open && state.doc && state.selection) {
      const sel = state.selection;
      if (key === 'r' && !ctrl && !event.altKey && sel.type === 'route-node') {
        event.preventDefault();
        startRouteConnect(sel.id);
        return;
      }
      // 目标设计：选中中期目标时 R 优先当「选引导项」用（2D / 3D 都可用；不用于旋转 / 路线连线）。
      if (key === 'r' && !ctrl && !event.altKey && !event.shiftKey && sel.type === 'goal-mid' && goalLayerActive()) {
        event.preventDefault();
        if (state.goalLinkMid) endGoalLink();
        else startGoalLink(sel.id);
        return;
      }
      if (key === 't' && !ctrl && !event.altKey && sel.type === 'route-edge') {
        event.preventDefault();
        if (event.shiftKey) reverseRouteEdgeDir(sel.id);
        else toggleRouteEdgeOneWay(sel.id);
        return;
      }
    }
    // 怪物快捷归属：选中六档怪物后按 R，再点触发召唤点（2D / 3D 都可用）。
    // 3D 里原来 R 是缩放变换；只对“六档怪物”让位，其它选中对象仍走缩放。
    if (key === 'r' && !ctrl && !event.altKey && !event.shiftKey
      && currentMode() === 'whitebox' && state.doc && !state.modals.length && !state.palette.open
      && !state.tool && !state.measure.on) {
      const sel = state.selection;
      if (sel && sel.type === 'marker' && isMonsterMarker(rawMarkerById(sel.id))) {
        event.preventDefault();
        if (state.summonAssignIds.length) cancelSummonAssign();
        else startSummonAssign();
        return;
      }
    }
    // W / E / R：3D 变换模式（移动 / 旋转 / 缩放）。按住右键观察视角时不切模式，
    // 这时 E（以及 Q）仍归视角升降；路线编辑的 R 在上面已经先接走。
    if (!ctrl && !event.altKey && !event.shiftKey && currentMode() === 'whitebox'
      && state.view === '3d' && state.model && !state.modals.length && !state.palette.open
      && !state.tool && !state.measure.on && !state.summonAssignIds.length
      && !(view3d && view3d.isRightButtonHeld && view3d.isRightButtonHeld())) {
      const mode = key === 'w' ? 'move' : (key === 'e' ? 'rotate' : (key === 'r' ? 'scale' : ''));
      if (mode) {
        event.preventDefault();
        setTransformMode(mode);
        return;
      }
    }
    // Z：3D 视口里在世界坐标 / 自身坐标之间切换（等同 UE 的 World / Local；Ctrl+Z 撤销不在此列）。
    if (key === 'z' && !ctrl && !event.altKey && !event.shiftKey
      && currentMode() === 'whitebox' && state.view === '3d' && state.model
      && !state.modals.length && !state.palette.open) {
      event.preventDefault();
      setCoordSpace(state.coordSpace === 'local' ? 'world' : 'local');
      return;
    }
    // H / G：点墙快捷条可见时——H 隐藏 / 显示这一段墙，G 替换为栏杆 / 恢复为墙。
    // 只在白盒画布、没武装工具、没开弹窗时生效，输入框 / 文档编辑器不拦。
    if (!ctrl && !event.altKey && state.wallQuick
      && currentMode() === 'whitebox' && !state.modals.length && !state.palette.open
      && !state.tool && !state.measure.on && (state.view === '2d' || state.view === '3d')) {
      if (key === 'h') {
        event.preventDefault();
        toggleWallQuick();
        return;
      }
      if (key === 'g') {
        event.preventDefault();
        toggleWallRailingQuick();
        return;
      }
    }
    // ·：白盒页签里在 2D / 3D 之间来回切。
    // 中文输入法打出来是间隔号「·」，英文键盘同一个物理键是 `（Backquote），两种都认；
    // 只在白盒页签生效，别的页签按它不跳视图。焦点在输入框 / 文档编辑器里时按它在打字，不拦。
    const dotKey = event.key === '·' || event.key === '`' || event.key === '｀'
      || (event.code === 'Backquote' && !event.shiftKey);
    if (!ctrl && !event.altKey && dotKey) {
      if (currentMode() === 'whitebox') {
        event.preventDefault();
        setView(state.view === '3d' ? '2d' : '3d');
      }
      return;
    }
    // M：白盒画布里的量尺开关（PLAN §10.3.2）；没打开关卡时不响应。
    if (key === 'm' && !ctrl && !event.altKey && !state.modals.length && !state.palette.open
      && currentMode() === 'whitebox' && state.model && (state.view === '2d' || state.view === '3d')) {
      event.preventDefault();
      setMeasureMode(!state.measure.on);
      return;
    }
    // Tab：选中编组时「进组」只选焦点那一件（PLAN §10.3.5）；Esc 回整组。
    if (event.key === 'Tab' && !ctrl && !event.altKey && currentMode() === 'whitebox'
      && state.selection && state.selection.type === 'ugroup' && !state.modals.length) {
      const focus = state.selected.length ? state.selected[state.selected.length - 1] : null;
      if (focus && focus.type !== 'ugroup') {
        event.preventDefault();
        enterGroupAt(focus);
        return;
      }
    }
    // F：把镜头聚到当前选中的组件上（2D 摆到画面中心并按件取景，3D 移相机；不切视图 / 楼层、不改选中）。
    if (key === 'f' && !ctrl && !event.altKey && (state.view === '2d' || state.view === '3d')
      && !state.modals.length && !state.palette.open) {
      event.preventDefault();
      focusSelection();
      return;
    }
    // Ctrl+A：只选中间操作区的内容（文档正文 / 图元），不再选中界面全部文字。
    if (ctrl && !event.altKey && key === 'a') {
      event.preventDefault();
      if (state.modals.length) return;
      selectAllInWorkspace();
      return;
    }
    // 关卡骨架的剪贴板：Ctrl+C 复制 / Ctrl+X 剪切 / Ctrl+V 粘贴（只在骨架模式里）。
    if (ctrl && !event.altKey && state.skeleton && !state.modals.length
      && currentMode() === 'whitebox' && (state.view === '2d' || state.view === '3d')) {
      if (key === 'c') { event.preventDefault(); copySelectionToClipboard(false); return; }
      if (key === 'x') { event.preventDefault(); copySelectionToClipboard(true); return; }
      if (key === 'v') { event.preventDefault(); pasteClipboard(); return; }
    }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelection(); }
    if (ctrl && key === 'd') { event.preventDefault(); duplicateSelection(); }
    if (ctrl && key === 's') { event.preventDefault(); save(); }
    if (ctrl && key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
    if ((ctrl && key === 'y') || (ctrl && event.shiftKey && key === 'z')) {
      event.preventDefault();
      redo();
    }
    // 1 / 2 / 3：流程图页签里是 流程图 / 气泡图 / 分屏；白盒里是左栏 场景 / 内容 / 体验。
    if (!ctrl && !event.altKey && !event.shiftKey && currentMode() === 'flow'
      && !state.modals.length && !state.palette.open
      && (event.key === '1' || event.key === '2' || event.key === '3')) {
      event.preventDefault();
      switchByFunctionKey(event.key);
      return;
    }
    // 1 / 2 / 3：白盒左栏三个切页（场景 / 内容 / 体验）；旧的 1~4 视图快捷键已移除。
    if (!ctrl && !event.altKey && !event.shiftKey && currentMode() === 'whitebox'
      && !state.modals.length && !state.palette.open && RAIL_TAB_BY_KEY[event.key]) {
      event.preventDefault();
      setRailTab(RAIL_TAB_BY_KEY[event.key]);
      return;
    }
  });

  // 2026-12-26：局部调整——2D 拖矩形框选新区域；面板按钮 / 数值改当前那一块。
  const localSvg = view2d.getSvg();
  localSvg.addEventListener('pointerdown', localAdjustPointerDown, true);
  localSvg.addEventListener('pointermove', localAdjustPointerMove, true);
  localSvg.addEventListener('pointerup', localAdjustPointerUp, true);
  localSvg.addEventListener('pointercancel', localAdjustPointerCancel, true);
  $('localAdjustPanel').addEventListener('click', (event) => {
    const btn = event.target.closest ? event.target.closest('[data-lap-act]') : null;
    if (!btn) return;
    localAdjustCommand(btn.dataset.lapAct, btn.dataset.lapId || '');
  });
  $('localAdjustPanel').addEventListener('change', (event) => {
    const input = event.target;
    if (!input || !input.dataset || !input.dataset.lapField) return;
    localAdjustCommand('field', '', input.dataset.lapField, input.value);
  });

  window.addEventListener('resize', () => {
    // 窗口缩放：保持比例 + 画面中心点不动（不再重新适配）。
    syncTopbarFit();
    syncViewbarFit();
    if (view2d) view2d.resize('center');
    if (view3d) view3d.resize();
    if (figView) figView.resize();
    applyRailTopStyle();
    renderShortcutHints();
  });

  // 底栏在字号放大 / 右侧属性栏打开后会折行：把实际高度登记成 --foot-now，
  // 快捷键说明和问题列表继续贴在它上面（没有这个变量时仍用原来的 --foot）。
  const issuebarEl = document.querySelector('.issuebar');
  if (issuebarEl && typeof ResizeObserver === 'function') {
    const syncFootNow = () => $('app').style.setProperty('--foot-now', `${Math.round(issuebarEl.getBoundingClientRect().height)}px`);
    new ResizeObserver(syncFootNow).observe(issuebarEl);
    syncFootNow();
  }
}

function guessRefType(id) {
  if (!state.model || !id) return 'shape';
  if (state.model.areas.some((a) => a.id === id)) return 'area';
  if (state.model.shapes.some((s) => s.id === id)) return 'shape';
  return 'marker';
}

/** 3D 工具条补「高度标注」开关 + 「世界坐标（Z）/ 自身坐标（Z）」两个状态。 */
function ensureHeightLabelButton() {
  const bar = $('tools3d');
  if (!bar || bar.querySelector('[data-3d="height"]')) return;
  // 3D 变换模式：和 UE 一样一次只用一种手柄，按钮常显；W / E / R 与按钮等效。
  const modes = document.createElement('span');
  modes.id = 'transformModes';
  modes.className = 'seg transform-modes';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', '3D 变换模式（W 移动 / E 旋转 / R 缩放）');
  for (const [mode, label, key, title] of [
    ['move', '移动', 'W', '移动模式（W）：箭头 + 平面手柄；直接拖物体仍可移动'],
    ['rotate', '旋转', 'E', '旋转模式（E）：三个轴向旋转圈；按住右键转视角时 E 仍是升降'],
    ['scale', '缩放', 'R', '缩放模式（R）：两侧轴向方块 + 中心等比手柄；单侧拖动对面固定'],
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.transformMode = mode;
    b.textContent = `${label}（${key}）`;
    b.title = title;
    modes.appendChild(b);
  }
  bar.appendChild(modes);
  const modeSep = document.createElement('span');
  modeSep.className = 'coord-space-sep';
  modeSep.setAttribute('aria-hidden', 'true');
  bar.appendChild(modeSep);
  const btn = document.createElement('button');
  btn.dataset['3d'] = 'height';
  btn.textContent = '高度标注';
  btn.title = '3D 里显示楼层 / 房间 / 通道 / 选中的高度数字';
  bar.appendChild(btn);
  const sep = document.createElement('span');
  sep.className = 'coord-space-sep';
  sep.setAttribute('aria-hidden', 'true');
  bar.appendChild(sep);
  const spaceButtons = [
    ['world', 'space-world', '世界坐标（Z）', '3D 变换手柄沿世界 X / Y / Z 轴；切换（Z）'],
    ['local', 'space-local', '自身坐标（Z）', '3D 变换手柄沿最后选中的构件自身 X / Y / Z 轴；切换（Z）'],
  ];
  for (const [space, kind, text, title] of spaceButtons) {
    const b = document.createElement('button');
    b.dataset['3d'] = kind;
    b.dataset.space = space;
    b.textContent = text;
    b.title = title;
    bar.appendChild(b);
  }
  const group = document.createElement('span');
  group.id = 'coordSpace';
  group.className = 'coord-space';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', '3D 变换坐标空间（Z）');
  for (const b of bar.querySelectorAll('button[data-space]')) group.appendChild(b);
  bar.appendChild(group);
}

// ---------- 启动 ----------
async function boot() {
  ensureHeightLabelButton();
  // 数字输入框：悬浮按住左右拖 = 改值（点击进框打字 / 上下箭头照旧）。全局代理一次即可。
  installNumberScrub();
  // 通道墙高输入框的初始值跟「构件默认参数」走（之后在左栏改只影响本次会话）。
  state.toolWallHeight = Number(state.creationDefaults.values['corridor.wallHeight']) || 3;
  // 先按上次关闭前的状态把界面摆好，再决定要不要重开那份关卡。
  const session = readSession(window.localStorage);
  viewMemory = readViewMemory(window.localStorage);
  applySessionPrefs(session);
  normalizeWorkspace();
  // Windows 上单按 Alt 会聚焦菜单栏（路线放置要用 Alt+左键）：全局挡掉。
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Alt' && !event.ctrlKey && !event.shiftKey) event.preventDefault();
  }, true);
  window.addEventListener('keyup', (event) => {
    if (event.key === 'Alt') event.preventDefault();
  }, true);
  view2d = createView2d($('canvas2d'), {
    onSelect: (ref, point) => {
      if (state.summonAssignIds.length) {
        if (ref && ref.type === 'marker' && isTriggerSummon(rawMarkerById(ref.id))) {
          finishSummonAssign(ref.id);
          updateWallQuick(ref, point);
          return;
        }
        if (!ref) cancelSummonAssign(true);
        else toast('请点一个触发召唤点（六芒星）；Esc 取消快捷归属', 'bad');
        return;
      }
      const add = Boolean(point && point.add);
      // 多选状态下按住已选中的那一件 = 准备整组拖动：别先把集合塌成单选。
      if (!add && isRefInSelection(ref)) { updateWallQuick(ref, point); return; }
      select(ref, { add });
      updateWallQuick(ref, point);
    },
    onPatrolPick: (point) => addPatrolPickPoint(point),
    onRoutePointer: (payload) => onRoutePointer(payload),
    onRouteNodeDrag: (nodeId, phase, pos) => onRouteNodeDrag(nodeId, phase, pos),
    onRouteCancel: () => endRouteTool(),
    // 引导选点：2D 左键点路线节点 → 挂节点；左键落点 → 加独立子节点。
    onGuideNodePick: (p) => bindGuideNodeFromPick(p), onGuideChildPick: (p) => addGuideChildPickPoint(p),
    onCreate: (payload) => createToolFromCanvas(payload),
    // 装饰拖框预览：这一块底下有没有地面（没有就画红，提示放不了）
    groundProbe: (rect) => previewDecorGround(rect),
    onHover: (pos) => {
      const [ex, ey, ez] = designToEngine(state.axisMode, [pos[0], pos[1], 0]);
      $('coordReadout').textContent = `${axisMode(state.axisMode).label}  X ${ex.toFixed(2)} · Y ${ey.toFixed(2)} · Z ${ez.toFixed(2)}`;
    },
    onZoom: () => {
      if (state.view === '2d' && $('zoomLabel') && view2d) $('zoomLabel').textContent = view2d.zoomLabel();
    },
    onEditStart: (hit) => beginGroupEdit(hit),
    onGeometry: (ref, aabb) => {
      hideNearPanelForDrag();
      return applyGeometry(ref, aabb);
    },
    onLedgeGeometry: (ref, plan) => applyLedgePlan(ref, plan),
    onOpeningGeometry: (ref, plan) => applyOpeningPlan(ref, plan),
    onCutGeometry: (ref, plan) => applyCutGeometry(ref, plan),
    onCutMiss: () => toast('剔除要拖在墙、栏杆、房间 / 平台的地板、装饰·平台的台板或山体上', 'bad'),
    onPlanGeometry: (ref, plan) => applyPlanGeometry(ref, plan),
    // 旋转：开始 / 预览 / 取消（提交走 onCommit，一次拖动 = 一步撤销）
    onRotateStart: (ref) => beginRotation(ref),
    onRotate: (ref, deg) => rotateSelectionBy(deg),
    onRotateCancel: () => cancelRotationEdit(),
    onPathEdit: (toolId, points) => applyPathEdit(toolId, points),
    onWaterPathEdit: (waterId, points) => applyWaterPathEdit(waterId, points),
    onSegmentSlope: (toolId, index, input) => applySegmentSlope(toolId, index, input),
    // 起草期只负责提示：数据改动在视图内的草稿点上，不落 state.doc、不进撤销栈。
    onDraftSlope: (index, input, result) => {
      if (result && !result.ok && result.reason) toast(result.reason, 'bad');
    },
    onCommit: () => {
      // 2D 的 pointerdown 先拍快照、pointerup 统一走 onCommit —— 只是点一下选中并没有改场景。
      // 文档与快照逐字一致就撤掉这次空快照、不 commitEdit：不标未保存，也不误关巡逻预览。
      const snap = state.history.length ? state.history[state.history.length - 1].doc : null;
      const unchanged = snap != null && snap === JSON.stringify(state.doc);
      if (unchanged) {
        groupDragBase = null;
        multiDrag = null;
        rotationEdit = null;
        state.history.pop();
        showNearPanelAfterDrag();
        return;
      }
      groupDragBase = null;
      multiDrag = null;
      rotationEdit = null;
      commitEdit();
      // 2D 提交也要保镜头：这一步在 2D 页签里跑，3D 画布是隐藏的，但 setModel 不传 keepCamera
      // 会照样 fitView（按整关重算 distance / target）—— 切回 3D 时就是「视角被弹回全景」。
      if (view3d) view3d.setModel(state.model, state.selection, { keepCamera: true });
      showNearPanelAfterDrag();
    },
    onMeasurePoint: (point) => measurePoint(point),
    onMeasureHover: (point) => measureHover(point),
    // 通道（＋ / －）与山体（边中点菱形 / 顶点旁 －）共用这两个回调，按工具类型分派。
    onPathInsert: (toolId, segmentIndex) => insertPathPointAt(toolId, segmentIndex),
    onPathRemove: (toolId, pointIndex) => removePathPointAt(toolId, pointIndex),
    // 框选（多选）：ids 是矩形碰到的构件；add = 按住 Shift 加进原集合。
    onSelectMany: (ids, opts) => {
      const add = Boolean(opts && opts.add);
      // 框选同时收构件与标记（多选可混选）：标记按点判，构件按包围盒判。
      const picked = refsOfShapes(ids).concat(refsOfMarkers((opts && opts.markerIds) || []));
      const next = add ? state.selected.concat(picked) : picked;
      setSelectionSet(next);
      toast(next.length ? `已选 ${next.length} 件` : '框选没有选中东西', next.length ? '' : '');
    },
    // 选中构件的坐标轴 gizmo：拖一根轴 = 只沿这根轴移动（多选整组一起走，一步撤销）。
    onAxisStart: () => beginAxisDrag(),
    onAxisMove: (axis, total) => applyAxisDrag(axis, total),
    onAxisEnd: () => endAxisDrag(),
    // 双击构件：在用户编组里就「进组」只选这一件（Esc 回整组）。
    onDblClick: (ref) => enterGroupAt(ref),
  }, canvasPalette());
  view2d.setSnapEnabled(state.snap);
  view3d = createView3d($('canvas3d'), {
    onRoutePointer: (payload) => onRoutePointer(payload),
    onRouteNodeDrag: (nodeId, phase, pos) => onRouteNodeDrag(nodeId, phase, pos),
    onRouteCancel: () => endRouteTool(),
    onSelect: (ref, point) => {
      if (state.summonAssignIds.length) {
        if (ref && ref.type === 'marker' && isTriggerSummon(rawMarkerById(ref.id))) {
          finishSummonAssign(ref.id);
          updateWallQuick(ref, point);
          return;
        }
        if (!ref) cancelSummonAssign(true);
        else toast('请点一个触发召唤点（六芒星）；Esc 取消快捷归属', 'bad');
        return;
      }
      const add = Boolean(point && point.add);
      // 多选状态下按住已选中的那一件 = 准备整组拖动：别先把集合塌成单选。
      if (!add && isRefInSelection(ref)) { updateWallQuick(ref, point); return; }
      select(ref, { add });
      updateWallQuick(ref, point);
    },
    onCreate: (payload) => createToolFromCanvas(payload),
    // 装饰拖框预览：这一块底下有没有地面（没有就画红，提示放不了）
    groundProbe: (rect) => previewDecorGround(rect),
    // 3D 变换手柄：移动（轴 / 平面）、旋转、缩放共用一套入口；一次拖动 = 一步撤销。
    onGizmoStart: (payload) => beginGizmoDrag(payload),
    onGizmoMove: (payload) => {
      if (!payload) return false;
      if (payload.mode === 'move') return applyGizmoMove(payload);
      if (payload.mode === 'rotate') return applyGizmoRotate(payload);
      if (payload.mode === 'scale') return applyGizmoScale(payload);
      return false;
    },
    onGizmoEnd: () => endGizmoDrag(),
    onGizmoCancel: () => cancelGizmoDrag(),
    onEditStart: (hit) => beginGroupEdit(hit),
    onCutGeometry: (ref, plan) => applyCutGeometry(ref, plan),
    onCutMiss: () => toast('剔除要拖在墙、栏杆、房间 / 平台的地板、装饰·平台的台板或山体上', 'bad'),
    onCutEditEnd: () => {
      groupDragBase = null;
      multiDrag = null;
      commitEdit({ keepCamera: true });
      renderAll();
      showNearPanelAfterDrag();
    },
    // 山体（3b-2）3D 顶点手柄：拖 = 实时重算（不写撤销快照），松手才落定一次；
    // 边中点加 / 删点与 2D 同一条链；定稿时拖点被拒，这里只负责中文提示。
    onPathInsert: (toolId, segmentIndex) => insertPathPointAt(toolId, segmentIndex),
    onPathRemove: (toolId, pointIndex) => removePathPointAt(toolId, pointIndex),
    onMountainPathLive: (toolId, points) => liveMountainPath(toolId, points),
    onPathDragEnd: () => endPathDrag(),
    onPathReject: (reason) => toast(reason || MOUNTAIN_FINALIZED_REASON, 'bad'),
    // delta 的第三分量是高度：3D 普通拖动恒为 0，Shift 拖高时只带 dz。
    onMove: (ref, delta) => {
      hideNearPanelForDrag();
      return applyMove(ref, [delta[0], delta[1], delta[2] == null ? 0 : delta[2]]);
    },
    onDragEnd: () => showNearPanelAfterDrag(),
    onHover: (pos) => {
      const [ex, ey, ez] = designToEngine(state.axisMode, [pos[0], pos[1], pos[2]]);
      $('coordReadout').textContent = `${axisMode(state.axisMode).label}  X ${ex.toFixed(2)} · Y ${ey.toFixed(2)} · Z ${ez.toFixed(2)}`;
    },
    onSpeed: (scale) => toast(`移动速度 ${Math.round(scale * 100)}%`, ''),
    // 3D 里画完改坡度：保住当前镜头（不 fitView），失败路径同样带 opts 重排。
    onSegmentSlope: (toolId, index, input) => applySegmentSlope(toolId, index, input, { keepCamera: true }),
    onDraftSlope: (index, input, result) => {
      if (result && !result.ok && result.reason) toast(result.reason, 'bad');
    },
    onMeasurePoint: (point) => measurePoint(point),
    onMeasureHover: (point) => measureHover(point),
  }, canvasPalette());
  view3d.setHeightLabelsVisible(state.heightLabels);
  view3d.setCoordSpace(state.coordSpace);
  view3d.setTransformMode(state.transformMode);
  syncGizmoSnapToView();
  initGoalLayer();
  bindStatic();
  if (api && api.drawioInfo) {
    try {
      const info = await api.drawioInfo();
      drawioAvailable = Boolean(info && info.ok);
    } catch { drawioAvailable = false; }
  }
  renderAll();
  // 空态先把菜单勾选态归位（没打开关卡时「设置 → 概括鸟瞰图」置灰）。
  syncMenu();
  window.addEventListener('beforeunload', () => { persistSession(); flushViewMemory(); });

  if (PREVIEW && window.__LW_PREVIEW__) {
    const doc = JSON.parse(JSON.stringify(window.__LW_PREVIEW__));
    loadLevel({ doc, file: null, sha256: '', version: doc.meta ? doc.meta.version : 0 }, null);
    toast('浏览器预览：这份数据只读，保存/校验在桌面版里用', '');
    return;
  }

  if (api) {
    if (api.onUeLog) api.onUeLog((line) => pushUeLog(line));
    if (api.onOpenPath) {
      api.onOpenPath((file) => {
        // 重复运行 exe（或把 json 拖给 exe）时，主进程把路径转到这里：同一份就不重载。
        if (!file || file === state.file) return;
        guardLevelDirty(async () => {
          const level = await api.readLevel(file);
          loadLevel(level, null);
        });
      });
    }
    api.onMenu((channel, value) => {
      if (channel === 'menu:open-project') openProject();
      if (channel === 'menu:open-file') openFile();
      if (channel === 'menu:save') save();
      if (channel === 'menu:view') setView(value);
      if (channel === 'menu:set-concept-plan') setConceptPlan(value === true);
      if (channel === 'menu:colors') openColorSettings();
      if (channel === 'menu:sunlight') openSunlightSettings();
      if (channel === 'menu:defaults') openCreationDefaults();
      if (channel === 'menu:font-scale') openFontSettings();
      if (channel === 'menu:set-theme') applyTheme(value);
    });
    // 关窗前的检查：主进程点 × 时先问「还有没有没保存的」（白盒 / 文档 / 两张图都算）。
    if (api.onUnsavedState) {
      api.onUnsavedState(async (id) => {
        let res = { unsaved: true, summary: '' };
        try {
          res = await unsavedSummary();
        } catch { /* 说不清就当有改动，别静默丢东西 */ }
        if (api.unsavedStateResult) {
          api.unsavedStateResult({ id, unsaved: Boolean(res.unsaved), summary: res.summary || '' });
        }
      });
    }
    // 关窗「保存后关闭」：主进程先让我们把改动存好，存完它再销毁窗口。
    if (api.onSaveBeforeClose) {
      api.onSaveBeforeClose(async (id) => {
        let res = { ok: false, error: '没跑起来' };
        try {
          res = await saveAllBeforeClose();
        } catch (error) {
          res = { ok: false, error: String((error && error.message) || error) };
        }
        // 窗口是直接销毁的，不会走 beforeunload：界面状态先自己记一下
        try { persistSession(); flushViewMemory(); } catch { /* 忽略 */ }
        if (api.saveBeforeCloseResult) {
          api.saveBeforeCloseResult({ id, ok: Boolean(res && res.ok), error: (res && res.error) || '' });
        }
      });
    }
    api.onExternalChange((file) => {
      if (file !== state.file) return;
      if (state.dirty) {
        openModal({
          id: 'external-change',
          title: '文件已被外部修改',
          tone: 'danger',
          body: '<p>这份关卡数据在你编辑期间被外部改过，你还有未保存的改动。</p><p>重新载入会丢掉本地改动；先撤销或导出再载入更稳妥。</p>',
          actions: [
            { choice: 'keep', label: '继续编辑', kind: 'ghost' },
            { choice: 'reload', label: '重新载入', kind: 'primary' },
          ],
          onChoice: (choice) => { if (choice === 'reload') reloadLevel(); },
        });
      } else {
        toast('文件已在外部修改，正在重新载入…');
        reloadLevel();
      }
    });

    // 命令行带关卡时以命令行为准；否则重开上次的关卡。
    const info = api.info ? await api.info().catch(() => null) : null;
    if (!(info && info.levelPath)) await restoreSession(session);
  }
}

boot();

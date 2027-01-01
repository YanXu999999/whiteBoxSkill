// 右栏检查器（属性）、图例气泡、左栏大纲树与问题条：只拼 HTML，事件由 main.js 统一委托。
import { stageState, wantedDocs, figureKindForStage } from './stages.js';
import {
  SHAPE_KINDS, MARKER_KINDS, markerStyle, PLACEHOLDER_STYLE, PLACEHOLDER_COLOR,
  ENEMY_TIER_COLOR, COLLECT_TIER_COLOR,
} from '../shared/model.js';
import { OTHER_CLASS, colorOf, styleOf, tierSizeOf, CAMERA_LEGACY_ATTRS } from '../shared/registry.js';
import { axisMode, planAxes } from '../shared/axis.js';
import { SCENE_SECTIONS } from '../shared/flow-scenes.js';
import { TOOL_CATEGORIES, TOOLS, toolLabel, toolSummary, wallKeysOf, hiddenWallsOf, railingWallsOf, wallKeyFromPart, toolIdFromGroup, findTool, isDecorType, stairMetrics, DEFAULT_MOUNTAIN_HEIGHT, MOUNTAIN_LANDFORMS, MOUNTAIN_LANDFORM_LABEL, MOUNTAIN_FINALIZED_REASON, WATER_COLOR, WATER_KIND_LABEL, showCeilingOf } from '../shared/leveltools.js';
import { localAdjustmentsOf, localAdjustedOuterBounds } from '../shared/leveltools.js';
import { mechDoorToolOf } from '../shared/leveltools.js';
import { planBoxOf } from '../shared/rotation.js';
import { roomTiltOf } from '../shared/room-tilt.js';
import { endLinkSwitches, spanLinkState } from '../shared/end-link.js';
import { fmtTime } from './docview.js';
import {
  PROTO_KINDS, buildProtoCheckRows, needStatusOf, protoKindLabel,
  isMechanismKind, mechanismStates, mechanismParamSpecs, mechanismStatusOf, mechanismPlacementProblems,
} from '../shared/prototypes.js';
import { groupById } from '../shared/usergroup.js';
import { RAIL_BUILTIN_MECHS, railBuiltinMechById, railBuiltinMechToolId, isRailBuiltinMechTool } from '../shared/rail-builtin-mechs.js';
// 内置 5 个机关（3b-2）：左栏「内容 → 机关」小节不再列它们（只过滤显示，不改数据）。
import { isBuiltinMechNeedName } from '../shared/builtin-mech-ids.js';
import {
  markerFieldsOf, markerFieldSpec, markerAttrRows, formatMarkerPath, formatMarkerSize, formatMarkerTriple,
  markerAttrFieldValue,
  lightFieldSpecs, lightFieldValue, markerDescriptionOf, DESCRIPTION_KINDS,
} from '../shared/markers.js';
import { zoneBoxOf, TRIGGER_CONDITION_KINDS, TRIGGER_TARGET_TYPES } from '../shared/trigger-zones.js';
import {
  ACTIVE_PASSIVE_OPTIONS, BODY_SIZE_OPTIONS, DEFAULT_BODY_SIZE, ENCOUNTER_TIER_OPTIONS,
  MONSTER_TIERS, MONSTER_TIER_LABELS, summonMethodOptionsOf,
  activePassiveLabel, bodySizeNameOf, defaultActivePassiveOf, findMonsterDesign,
  isMonsterMarker, isTriggerSummon, designFieldsOf, isLinkedMarker, unlinkedMarkers, monsterDesignsOf,
} from '../shared/monster-rules.js';
import {
  dutiesCheckboxesHtml, monsterReadonlyFieldsHtml, monsterAbilityNoteHtml, monsterToTriggerHtml,
  monsterLinkPickPanelHtml, MONSTER_UNLINKED_LABEL, usedCountOf,
} from './monster-design.js';
import {
  findMonsterGroup, groupLabel, monsterGroupsOf, triggerGroupOf,
} from '../shared/monster-groups.js';
import { summonEventIdOf } from '../shared/trigger-summons.js';
import { contentSummary, logicSummary, npcSummary, questSummary, batch5Summary } from '../shared/content-summary.js';
import { cutPlaneOf, isMountainCutTool } from '../shared/cut.js';
import {
  buildDevCheckTree, DEV_CHECK_STATUSES, DEV_CHECK_STATUS_DOING,
} from '../shared/devcheck.js';
import {
  STAGE_CHECKLIST, STAGE_CHECK_STATUSES, expandStageCheck, effectiveStageItem, summarizeStageCheck,
} from '../shared/stagecheck.js';
import {
  GUIDE_ROLES, GUIDE_ROLE_LABEL, GUIDE_VERDICTS, GUIDE_VERDICT_LABEL, GUIDE_VERDICT_DEFAULT,
  GUIDE_DEV_STATUSES, GUIDE_DEV_STATUS_DOING,
  guideVerdictOf, guideDevStatusOf, guideDevStatusLabel, guideDisplayName,
  guideCategoriesOf, findGuideCategory, guidesReferencing,
  guideAreaTitle, guideLinkExists, guideChildrenOf, guideRouteBindingOf,
} from '../shared/guides.js';
import {
  GOAL_DEFAULT_HEIGHT, midGoalsOf, findMidGoal, longTermOf, midHeightOf, midGoalText, midGoalPos,
  midGoalDisplayNo, midGoalLabel, guidesForMidGoal, guideMidGoalIdOf, midGoalDraftProblems,
  goalDesignDraftIssues, goalPosOutside,
} from '../shared/goals.js';
import {
  normalizePatrolMode, patrolPointsWithOrigin, isAnimatablePatrol, patrolRouteLength,
} from '../shared/patrol-route.js';
import {
  ROUTE_NODE_KINDS, ROUTE_NODE_KIND_LABEL, ROUTE_EMOTION_WORDS,
  findRouteNode, routeNodeAreaId,
} from '../shared/route-graph.js';
import {
  ROUTE_FILTERS, routeNodeKindStyle, routeNodeTitle, routeEdgeDetail,
} from './route-graph-view.js';
import {
  guideTree, guideListAreaId, guideStateShape, guideHasProblems, guideBindingNode,
} from './guide-view.js';
import {
  CONCEPT_MISSING_TEXT, CONCEPT_PLACEHOLDER_NOTE, conceptOfNode, conceptMarkerSpec, bubblePathText,
} from '../shared/concept.js';

const PLACEHOLDER_CLASSES = ['enemy', 'mechanism', 'scene'];
const PH_SHAPE_LABEL = { cylinder: '圆柱', box: '方盒', cone: '圆锥' };
const PH_CLASS_LABEL = { enemy: '敌人', mechanism: '玩法机关', scene: '收集' };

// kind 的中文名（工作台里所有物化出来的构件都在这）。
const KIND_LABEL = {
  floor: '可走面', wall: '墙', ramp: '坡道', stair: '楼梯', platform: '平台',
  bridge: '桥', doorway: '门洞', window: '窗', railing: '栏杆', prop: '占位物',
  door: '门板', cylinder: '圆柱',
  ledge: '窄檐', porch: '门廊', cone: '圆锥', cube: '立方体', cut: '剔除', mountain: '山体', ceiling: '天花板（输出生成）',
};

// 山体面板（3b-3b）：地貌下拉从 shared 的 MOUNTAIN_LANDFORMS + MOUNTAIN_LANDFORM_LABEL 生成（单一来源：
// 山峰 / 长岭 / 台地 / 悬崖 / 峡谷），以后不会再和 h3 摘要漂开；
// 谷宽只给三档（与 shared 的 MOUNTAIN_CANYON_GAPS 同值）；岩石数量 / 大小档位。
const MOUNTAIN_LANDFORM_OPTIONS = MOUNTAIN_LANDFORMS.map((value) => [value, MOUNTAIN_LANDFORM_LABEL[value] || value]);
const MOUNTAIN_CANYON_GAP_OPTIONS = [0.2, 0.35, 0.5];
const MOUNTAIN_ROCK_COUNT_OPTIONS = [[0, '无'], [1, '少'], [2, '中'], [3, '多']];
const MOUNTAIN_ROCK_SIZE_OPTIONS = [[0, '小'], [1, '中'], [2, '大']];

/** 山体面板取值归一：地貌 / 谷宽 / 岩石档位 / 种子 / 定稿 / 生成提示（缺字段按 shared 默认口径补齐）。 */
function mountainPanelState(tool, shape) {
  const intOf = (value, lo, hi, fallback) => (Number.isFinite(Number(value))
    ? Math.max(lo, Math.min(hi, Math.trunc(Number(value)))) : fallback);
  const finalized = Boolean(tool) && tool.finalized === true;
  const landform = tool && MOUNTAIN_LANDFORMS.includes(tool.landform) ? tool.landform : 'peak';
  const gapRaw = Number(tool && tool.canyonGap);
  const canyonGap = MOUNTAIN_CANYON_GAP_OPTIONS.includes(gapRaw) ? gapRaw : 0.35;
  const rocks = tool && tool.rocks && typeof tool.rocks === 'object' ? tool.rocks : {};
  const rockCount = intOf(rocks.count, 0, 3, 1);
  const rockSize = intOf(rocks.size, 0, 2, 1);
  const seed = Number.isFinite(Number(tool && tool.seed)) ? Math.trunc(Number(tool.seed)) : 0;
  const problems = shape && shape.mountain && Array.isArray(shape.mountain.problems)
    ? shape.mountain.problems.map((item) => String(item)).filter((item) => item.length > 0) : [];
  return { finalized, landform, canyonGap, rockCount, rockSize, seed, problems };
}

const AREA_KIND_LABEL = {
  teaching: '教学', explore: '探索', combat: '战斗', narrative: '叙事',
  transition: '过渡', climax: '高潮', rest: '休息', secret: '秘密',
};

const MARKER_KIND_LABEL = {
  spawn: '出生点', checkpoint: '存档点', respawn: '复活点', encounter: '敌人投放点', collect: '收集',
  label: '标注', challenge: '玩法机关',
  npc: 'NPC', quest: '任务点',
  // TASK-053（批 5）
  cutscene: '演出', camera: '镜头', audio: '音频',
  // 2026-12-18：内容新增两类（只注册类型，具体逻辑先不处理）
  interact: '交互物', light: '光源',
  // 2026-12-22：白盒内容新增「概念图」（引用气泡图的图位）
  concept: '概念图',
};

const VIEW_KIND_LABEL = {
  canvas: '画布 · 2D / 3D 视口 + 编辑工具',
  figure: '计划图 · 图视图（出图 / 状态 chip）',
  doc: '文档 · 文档页签 + 目录 + §跳转',
};

function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function num(v) {
  return Number(Number(v).toFixed(3)).toString();
}

function issuesFor(ctx, ref) {
  if (!ref) return [];
  return ctx.model.issues.filter((it) => it.ref_id === ref.id);
}

function issueRow(issue) {
  return `<div class="issue-mini" data-action="focus-issue" data-ref="${esc(issue.ref_id || '')}" data-code="${esc(issue.code)}">
    <span class="lv ${esc(issue.level)}">${esc(issue.level)}</span><span class="code">${esc(issue.code)}</span> ${esc(issue.message)}
  </div>`;
}

const STAGE_HINT = {
  canvas: '拖动移动，拖角/边缩放，Shift 关吸附；Ctrl+D 复制，Delete 删除。',
  figure: '图由 Python 出（gen_flow / gen_plan），工作台只显示与缩放；改几何请在 drawio 里改，再走 import_plan.py 回写。',
  doc: '文档只读渲染：点页签切文档，点目录或 §N 跳到章节。要改内容用编辑器改 .md。',
};

// ---------------------------------------------------------------------------
// 右栏折叠（TASK-038）：一行可点的标题 + 折叠体。折叠体**照样输出**，只用 .hidden 包住，
// 这样既有字符串断言不受影响，折叠也不会让输入框消失。状态在 ctx.collapsedSections。
// ---------------------------------------------------------------------------

/** 默认收起的固定区块；其余（含输入框的主参数）一律默认展开。 */
export const FOLD_DEFAULT_COLLAPSED = ['tool.walls', 'host.status', 'overview.fields', 'marker.detail'];

/** 某个折叠键默认是否收起：固定清单 + 动态键（节点条目 / 图例各节，构件颜色那节默认展开）。 */
export function foldDefaultFolded(key) {
  const k = String(key || '');
  if (FOLD_DEFAULT_COLLAPSED.indexOf(k) >= 0) return true;
  if (k.indexOf('node:') === 0) return true;
  if (k.indexOf('legend.') === 0 && k !== 'legend.shapes') return true;
  return false;
}

/**
 * 当前是否收起。collapsedSections 里：plain key = 明确收起；'+' 前缀 = 明确展开
 * （只有「默认收起」的动态区块会用到 '+'，因为它们的键不进固定清单）。
 */
export function foldFolded(ctx, key) {
  const list = (ctx && Array.isArray(ctx.collapsedSections)) ? ctx.collapsedSections : [];
  const k = String(key || '');
  if (list.indexOf('+' + k) >= 0) return false;
  if (list.indexOf(k) >= 0) return true;
  return foldDefaultFolded(k);
}

/** 折叠键 → 折叠体 id（只留安全字符）。 */
function foldBodyId(key) {
  return 'fold-' + String(key).replace(/[^a-zA-Z0-9._-]+/g, '-');
}

/** 区块内问题徽标：只标该区块覆盖到的对象（ref_id 命中才计数），没有就不显示。 */
export function foldBadge(ctx, refIds) {
  const ids = Array.isArray(refIds) ? refIds : [];
  if (!ids.length) return null;
  const issues = ((ctx && ctx.model && ctx.model.issues) || []).filter((it) => ids.indexOf(it.ref_id) >= 0);
  if (issues.some((it) => it.level === 'P0')) return { tone: 'p0', text: 'P0' };
  if (issues.some((it) => it.level === 'P1')) return { tone: 'p1', text: 'P1' };
  return null;
}

/** 折叠块：bodyHtml 照常拼好传进来；opts = { key, title, meta, badge }。 */
export function foldBlock(ctx, opts, bodyHtml) {
  const body = bodyHtml == null ? '' : String(bodyHtml);
  if (!body) return '';
  const key = String((opts && opts.key) || '');
  if (!key) return body;
  const folded = foldFolded(ctx, key);
  const meta = opts.meta ? `<span class="fold-meta">${esc(opts.meta)}</span>` : '';
  const badge = opts.badge ? `<span class="fold-badge ${esc(opts.badge.tone)}">${esc(opts.badge.text)}</span>` : '';
  return `<div class="fold-block">
    <button class="fold-head" type="button" data-action="fold-toggle" data-fold="${esc(key)}" aria-expanded="${folded ? 'false' : 'true'}"><span class="fold-caret">${folded ? '\u25B6' : '\u25BC'}</span><span class="fold-title">${esc(opts.title || '')}</span>${meta}${badge}</button>
    <div class="fold-body${folded ? ' hidden' : ''}" id="${esc(foldBodyId(key))}">${body}</div>
  </div>`;
}

// ---------------------------------------------------------------------------
// 属性页签
// ---------------------------------------------------------------------------

function stagePanel(ctx) {
  const stage = ctx.stage;
  const state = stageState(stage, {
    ...ctx.model,
    hasLevel: Boolean(ctx.doc),
    flowNodes: ((ctx.doc.flow || {}).nodes || []).length,
    routes: ((ctx.model && ctx.model.routeNodes) || []).length,
    figures: ctx.docs ? ctx.docs.figures : undefined,
    docs: ctx.docs ? ctx.docs.docs : undefined,
  });
  const stateLabel = { ready: '有数据', warn: '缺数据', empty: '未接入' }[state] || '未接入';
  const kindText = stage.kind === 'figure'
    ? `${VIEW_KIND_LABEL.figure}${figureKindForStage(stage) ? `（${figureKindForStage(stage)}）` : ''}`
    : (VIEW_KIND_LABEL[stage.kind] || '阶段占位 + 产物清单');
  const docInfo = stage.kind === 'doc' || stage.doc
    ? `<dt>要写</dt><dd>${wantedDocs(stage).map((w) => `<span class="tag">${esc(w)}</span>`).join(' ') || '—'}</dd>`
    : '';
  return `<div class="panel">
    <h3><span class="panel-no">${esc(stage.no)}</span>${esc(stage.name)}</h3>
    <dl class="kv">
      <dt>准出</dt><dd>${esc(stage.gate)}</dd>
      <dt>产物</dt><dd>${stage.artifacts.map((a) => `<span class="tag">${esc(a)}</span>`).join(' ')}</dd>
      <dt>默认视图</dt><dd>${esc(kindText)}</dd>
      <dt>状态</dt><dd><span class="state-text" data-state="${state}">${stateLabel}</span></dd>
      ${docInfo}
    </dl>
    <p class="panel-hint">${esc(STAGE_HINT[stage.kind] || '这个阶段目前只是占位：产物列在上面，主视图还没接入。')}</p>
  </div>`;
}

/** 内容摘要（TASK-044 §6.5）：只读，数量 + 密度；不写盘、没有编辑入口。 */
function contentSummaryPanel(ctx) {
  const summary = contentSummary(ctx.doc);
  const row = (label, markers, count, extra) => '<tr><td>' + label + '</td><td>' + markers
    + '</td><td>' + count + '</td>' + (extra === undefined ? '' : '<td>' + extra + '</td>') + '</tr>';
  const tierBody = summary.tierRows.map((item) => row(esc(item.tier), item.markers, item.count)).join('');
  const roleBody = summary.roleRows.map((item) => row(esc(item.role), item.markers, item.count)).join('');
  const encBody = summary.summonRows.map((item) => row(
    esc(item.id || '—') + (item.name && item.name !== item.id ? ' · ' + esc(item.name) : ''),
    item.count,
    '—',
    esc(item.method || '未填出现方式'),
  )).join('');
  const areaBody = summary.areaRows.map((item) => row(
    esc(item.areaId || '—'),
    item.markers,
    item.count,
    item.density == null ? '—' : item.density + ' 只/100 m²',
  )).join('');
  // 逻辑链（TASK-051 §7.2-B5）：触发区 / 链（目标条数）/ 条件 / 告警；引用不到的逐条列出，不吞。
  const logic = logicSummary(ctx.doc);
  const logicBody = [
    row('触发事件', '', logic.zones),
    row('链（目标）', '', logic.chains),
    row('条件', '', logic.conditions),
    row('告警（引用不到）', '', logic.warnings),
  ].join('');
  // NPC / 任务（TASK-052）：NPC 单独一段（不参与六档）；任务按 qid 去重、三点是否齐逐条列出。
  const npc = npcSummary(ctx.doc);
  const npcBody = npc.rows.map((item) => row(esc(item.label) + '（' + esc(item.role) + '）', '', item.count)).join('');
  const npcReveal = npc.revealRows
    .map((item) => (item.reveal === 'must_see' ? '必经可见 ' : item.reveal === 'on_look' ? '拐进去才见 ' : esc(item.reveal) + ' ') + item.count)
    .join(' · ') || '—';
  const quest = questSummary(ctx.doc);
  const batch5 = batch5Summary(ctx.doc);
  const questBody = quest.rows.map((item) => row(
    esc(item.qid),
    (item.points.giver ? '发布 ' + esc(item.points.giver) : '缺发布')
      + ' / ' + (item.points.target ? '目标 ' + esc(item.points.target) : '缺目标')
      + ' / ' + (item.points.turnin ? '交付 ' + esc(item.points.turnin) : '缺交付'),
    (item.complete ? '三点齐' : '缺 ' + item.missingRoles.length)
      + (item.dupRoles.length ? ' · 重复 ' + esc(item.dupRoles.join('/')) : ''),
  )).join('');
  return '<div class="panel">'
    + '<h3>内容摘要 <span class="muted small">只读</span></h3>'
    + '<dl class="kv"><dt>敌人总数</dt><dd>' + summary.total + ' 只（一个投放点 = 一只）</dd>'
    + '<dt>触发召唤点</dt><dd>' + summary.summonPoints + ' 个</dd></dl>'
    + '<table class="mini-table"><thead><tr><th>档位</th><th>落点</th><th>数量</th></tr></thead><tbody>'
    + (tierBody || '<tr><td colspan="3">还没有怪物落点</td></tr>') + '</tbody></table>'
    + '<table class="mini-table"><thead><tr><th>定位</th><th>落点</th><th>数量</th></tr></thead><tbody>'
    + (roleBody || '<tr><td colspan="3">—</td></tr>') + '</tbody></table>'
    + '<table class="mini-table"><thead><tr><th>触发召唤点</th><th>下属怪</th><th></th><th>出现方式</th></tr></thead><tbody>'
    + (encBody || '<tr><td colspan="4">还没有触发召唤点</td></tr>') + '</tbody></table>'
    + '<table class="mini-table"><thead><tr><th>区域</th><th>落点</th><th>数量</th><th>密度</th></tr></thead><tbody>'
    + (areaBody || '<tr><td colspan="4">—</td></tr>') + '</tbody></table>'
    + '<table class="mini-table"><thead><tr><th>逻辑链</th><th></th><th>数量</th></tr></thead><tbody>'
    + logicBody + '</tbody></table>'
    + (logic.orphanRefs.length
      ? '<p class="muted small">引用不到：' + esc(logic.orphanRefs.join('；')) + '</p>'
      : '')
    + '<table class="mini-table"><thead><tr><th>NPC</th><th></th><th>数量</th></tr></thead><tbody>'
    + (npcBody || '<tr><td colspan="3">还没有 NPC</td></tr>') + '</tbody></table>'
    + '<p class="muted small">NPC 合计 ' + npc.total + ' 个 · ' + npcReveal
    + (npc.missingRole.length ? ' · 未定类别：' + esc(npc.missingRole.join('、')) : '')
    + (npc.missingReveal.length ? ' · 未定可见方式：' + esc(npc.missingReveal.join('、')) : '')
    + '（不参与怪物六档）</p>'
    + '<table class="mini-table"><thead><tr><th>任务</th><th>三点</th><th>状态</th></tr></thead><tbody>'
    + (questBody || '<tr><td colspan="3">还没有任务</td></tr>') + '</tbody></table>'
    + '<p class="muted small">任务 ' + quest.total + ' 条（按 qid 去重，共 ' + quest.points + ' 个任务点）'
    + (quest.incomplete.length ? ' · 三点不齐：' + esc(quest.incomplete.join('、')) : '')
    + (quest.missingQid.length ? ' · 缺 qid：' + esc(quest.missingQid.join('、')) : '') + '</p>'
    // 批 5（TASK-053）：演出 / 镜头 / 音频；演出单列「演多久 / 能不能跳」
    + '<table class="mini-table"><thead><tr><th>批 5</th><th></th><th>数量</th></tr></thead><tbody>'
    + (batch5.rows.length
      ? batch5.rows.map((item) => row(esc(item.label) + '（' + esc(item.kind) + '）', '', item.count)).join('')
      : '<tr><td colspan="3">还没有演出 / 镜头 / 音频</td></tr>')
    + '</tbody></table>'
    + '<p class="muted small">'
    + (batch5.cutscenes.length
      ? batch5.cutscenes.map((item) => esc(item.id) + ' 演 ' + esc(String(item.duration)) + 's · '
        + (item.skippable ? '可跳' : '不可跳')).join('；')
      : '还没有演出点')
    + '</p>'
    + (batch5.warnings.length ? '<p class="muted small">批 5 提醒：' + esc(batch5.warnings.join('；')) + '</p>' : '')
    + '<p class="panel-hint">敌人总数含陷阱怪（定位表里单列）；档位表不含陷阱怪。一个投放点 = 一只，旧 ×N 也只算一点。密度 = 落点数量 ÷ 区域俯视面积。触发召唤点不进怪物总数。NPC 与任务点各算一段，不进敌人六档。批 5 三类（演出 / 镜头 / 音频）另算一段，只做标注与预览。</p>'
    + '</div>';
}

function overviewPanel(ctx) {
  const m = ctx.model;
  const mode = axisMode(ctx.axisMode);
  const pa = planAxes(ctx.axisMode);
  const issueNote = ctx.validation.status === 'unavailable'
    ? `<span class="muted">校验不可用：${esc(ctx.validation.message || '')}</span>`
    : ctx.validation.status === 'idle'
      ? '<span class="muted">未校验，点顶栏「校验」</span>'
      : `${m.counts.P0} / ${m.counts.P1} / ${m.counts.P2}`;
  return `<div class="panel">
    <h3>关卡 · 坐标口径</h3>
    <dl class="kv">
      <dt>编号</dt><dd>${esc(m.levelId || '—')}</dd>
      <dt>名称</dt><dd>${esc(m.name || '—')}</dd>
      <dt>版本</dt><dd>v${esc(m.version)}</dd>
      <dt>更新时间</dt><dd>${esc(m.updatedAt || '—')}</dd>
      <dt>范围</dt><dd>${m.bounds.map(num).join(' / ')}</dd>
      <dt>楼层</dt><dd>${m.levels.map((l) => (l.name.startsWith('z=') ? l.name : `${l.name} z=${num(l.z)}`)).join(' · ') || '—'}</dd>
      <dt>数据量</dt><dd>区域 ${m.areas.length} · 构件 ${m.shapes.length} · 标记 ${m.markers.length}</dd>
      <dt>占位</dt><dd>${(m.placeholders || []).length} 个（敌人 ${m.phCounts ? m.phCounts.enemy || 0 : 0} · 玩法机关 ${m.phCounts ? m.phCounts.mechanism || 0 : 0} · 收集 ${m.phCounts ? m.phCounts.scene || 0 : 0} · NPC ${m.phCounts ? m.phCounts.npc || 0 : 0} · 任务点 ${m.phCounts ? m.phCounts.quest || 0 : 0}）</dd>
      ${(m.unregisteredMarkers || []).length ? `<dt>未注册类</dt><dd>other ${m.unregisteredMarkers.length} 个（${m.unregisteredMarkers.map((item) => esc(item.kind)).join(' · ')}）</dd>` : ''}
      <dt>坐标口径</dt><dd>${esc(mode.label)}：右 +${esc(pa.u.engine)} · 上 +${esc(pa.v.engine)}（数据仍是米、X 前 / Y 右 / Z 上）</dd>
      <dt>校验</dt><dd>${issueNote}</dd>
    </dl>
  </div>
  <div class="panel">
    ${foldBlock(ctx, { key: 'overview.fields', title: '字段说明' }, `<dl class="kv">
      <dt>胶囊</dt><dd>r ${num(m.metrics.capsuleRadius)} m · 高 ${num(m.metrics.capsuleHeight)} m</dd>
      <dt>可跨台阶</dt><dd>${num(m.metrics.maxStep)} m</dd>
      <dt>走速</dt><dd>${num(m.metrics.walkSpeed)} m/s</dd>
      <dt>吸附</dt><dd>${num(m.snap)} m</dd>
    </dl>`)}
  </div>`;
}

function areaPanel(ctx, area) {
  const issues = issuesFor(ctx, area);
  return `<div class="panel">
    <h3>区域 ${esc(area.id)}</h3>
    <dl class="kv">
      <dt>名称</dt><dd>${esc(area.name)}</dd>
      <dt>类型</dt><dd>${AREA_KIND_LABEL[area.kind] || esc(area.kind || '—')}</dd>
      <dt>底面</dt><dd>${num(area.area)} m²</dd>
      <dt>备注</dt><dd>${esc(area.note || '—')}</dd>
      <dt>叙事</dt><dd>${esc(area.story || '—')}</dd>
    </dl>
  </div>
  ${aabbForm(area.aabb, 'area')}
  ${issuePanel(issues)}`;
}

function shapePanel(ctx, shape) {
  const issues = issuesFor(ctx, shape);
  const grouped = Boolean(shape.group);
  const lockHint = grouped
    ? '<p class="panel-hint">属于整体控件：类型 / 朝向 / 单件包围盒先拆散再改。</p>'
    : '';
  return `<div class="panel">
    <h3>构件 ${esc(shape.id)}</h3>
    <div class="field"><label>类型</label>
      <select data-action="set-kind"${grouped ? ' disabled' : ''}>${SHAPE_KINDS.map((k) => `<option value="${k}" ${k === shape.kind ? 'selected' : ''}>${k} · ${KIND_LABEL[k] || ''}</option>`).join('')}</select>
    </div>
    <div class="field"><label>朝向</label>
      <select data-action="set-rot"${grouped ? ' disabled' : ''}>${[0, 90, 180, 270].map((r) => `<option value="${r}" ${Number(shape.rot) === r ? 'selected' : ''}>${r}°</option>`).join('')}</select>
    </div>
    <dl class="kv">
      <dt>区域</dt><dd>${esc(shape.areaId || '—')}</dd>
      <dt>尺寸</dt><dd>${num(shape.size[0])} × ${num(shape.size[1])} × ${num(shape.size[2])} m</dd>
      <dt>备注</dt><dd>${esc(shape.note || '—')}</dd>
      ${grouped ? `<dt>整体</dt><dd>${esc(shape.group)}</dd>` : ''}
    </dl>
    <div class="row-actions">
      <button class="btn tiny" data-action="duplicate">${grouped ? '复制整体' : '复制'}</button>
      <button class="btn tiny" data-action="delete">${grouped ? '删除整体' : '删除'}</button>
    </div>
    ${lockHint}
  </div>
  ${grouped ? '' : aabbForm(shape.aabb, 'shape')}
  ${issuePanel(issues)}`;
}

function toolField(label, field, value, step = 0.05, hint = '', disabled = false) {
  return `<div class="field"><label>${esc(label)}</label>
    <input type="number" step="${step}" data-action="set-tool-field" data-field="${esc(field)}" value="${num(value)}"${disabled ? ' disabled' : ''} />
    ${hint ? `<span class="muted small field-hint">${esc(hint)}</span>` : ''}
  </div>`;
}

/** 房间 / 自定义房间属性里的「显示天花板」：只影响工作台 3D 预览，不改导出。 */
function ceilingPreviewRow(tool) {
  const inputId = `show-ceiling-${esc(tool.id)}`;
  return `<div class="field align-row"><label for="${inputId}">显示天花板</label>
    <span class="align-toggle"><input id="${inputId}" type="checkbox" data-action="toggle-show-ceiling"${showCeilingOf(tool) ? ' checked' : ''} />
    <span class="align-state">只影响工作台 3D 预览</span></span>
    <span class="field-hint">导出到引擎仍照旧按每个房间自动生成天花板。</span></div>`;
}

/** 墙段中文名（与 hostSide 口径一致）：房间四面、自定义房间按边号、装饰墙 main。 */
const WALL_SIDE_LABEL = { n: '北墙', s: '南墙', e: '东墙', w: '西墙', main: '墙', left: '左侧墙', right: '右侧墙' };

/** 墙段中文名（与 hostSide 口径一致）：房间四面、自定义房间按边号、通道按段 + 左右。 */
export function wallKeyLabel(tool, key) {
  const [side, segText] = String(key).split(':');
  const seg = Number(segText) || 0;
  if (tool.type === 'polyroom') return `第 ${seg + 1} 条边`;
  if (tool.type === 'corridor') return `第 ${seg + 1} 段 ${WALL_SIDE_LABEL[side] || side}`;
  return WALL_SIDE_LABEL[side] || side;
}

/**
 * 「墙体」块：逐面显示 / 隐藏。隐藏 = 这段墙不物化，二维 / 三维 / 构建包 / UE 都没有它；
 * 从墙上选中某段进来时，那一行标「当前」。
 */
function wallBlock(ctx, tool, shape) {
  const keys = wallKeysOf(ctx.doc, tool);
  if (!keys.length) return '';
  const hidden = hiddenWallsOf(tool);
  const railed = railingWallsOf(tool);
  const selected = shape && shape.tool === tool.id ? wallKeyFromPart(shape.part) : '';
  const allHidden = keys.every((key) => hidden.includes(key));
  const rows = keys.map((key) => {
    const off = hidden.includes(key);
    const rail = !off && railed.includes(key);
    const current = key === selected;
    const stateText = off ? '已隐藏' : (rail ? '已换栏杆' : '显示中');
    const actionTitle = off ? '点击显示这面墙' : (rail ? '点击隐藏这条栏杆（UE 也不会建）' : '点击隐藏这面墙（UE 也不会建）');
    return `<button class="wall-row${off ? ' off' : ''}${rail ? ' railed' : ''}${current ? ' sel' : ''}" type="button"
      data-action="toggle-wall" data-tool="${esc(tool.id)}" data-key="${esc(key)}" data-hide="${off ? 0 : 1}"
      title="${actionTitle}">
      <span class="wall-name">${esc(wallKeyLabel(tool, key))}${current ? '<span class="wall-cur"> · 当前</span>' : ''}</span>
      <span class="wall-state">${stateText}</span>
    </button>`;
  }).join('');
  const all = keys.length > 1
    ? `<button class="link-btn" type="button" data-action="toggle-wall-all" data-tool="${esc(tool.id)}" data-hide="${allHidden ? 0 : 1}">${allHidden ? '全部显示' : '全部隐藏'}</button>`
    : '';
  const railCount = railed.filter((key) => keys.includes(key) && !hidden.includes(key)).length;
  const meta = `${keys.length} 面${hidden.length ? ` · 已隐藏 ${hidden.length}` : ''}${railCount ? ` · 栏杆 ${railCount}` : ''}`;
  const wallShapeIds = ((ctx.model && ctx.model.shapes) || []).filter((item) => item.tool === tool.id).map((item) => item.id);
  return `<div class="wall-block">
    ${foldBlock(ctx, { key: 'tool.walls', title: '墙体', meta, badge: foldBadge(ctx, wallShapeIds) }, `${all ? `<div class="row-actions">${all}</div>` : ''}
    <div class="wall-rows">${rows}</div>`)}
  </div>`;
}

/** 端点联通的状态文案（2026-12-13）：已联通 / 已解开 / 为什么没连上。 */
const END_LINK_REASON = {
  '': '已联通',
  ok: '已联通',
  off: '已解开',
  noHost: '未联通 · 端点没压在房间 / 平台上',
  offFloor: '未联通 · 端点不在那个地面上',
  tooSteep: '够不着 · 坡会超过 44°',
  outOfBand: '会掉出楼层范围',
  hostGone: '底下的房间 / 平台已删除',
  noPath: '没有可联通的端点',
  atLimit: '跟到 44° 为止',
};

/** 「起点 / 终点」一行：开关 + 当前联通状态（房间 / 平台升高、挪动、缩放时这一端跟着走）。 */
function endLinkRow(ctx, tool, endIndex, label) {
  const opts = ctx.endLink || {};
  const state = spanLinkState(ctx.doc, tool, { bands: Array.isArray(opts.bands) ? opts.bands : [] });
  const item = state.ends[endIndex === 1 ? 1 : 0];
  const on = endLinkSwitches(tool)[endIndex === 1 ? 1 : 0];
  const text = END_LINK_REASON[item.state] || '未联通';
  let detail = '';
  if (item.state === 'ok' && item.hostId) detail = ` → ${item.hostId}`;
  else if (item.state === 'atLimit' && Number.isFinite(item.shortfall)) detail = `（还差 ${num(item.shortfall)} 米）`;
  else if (item.state === 'hostGone') detail = '';
  const tone = item.state === 'ok' ? 'ok' : (item.state === 'off' ? '' : 'bad');
  // 用 div 包而不是 label：label 会把点击转发给勾选框，同一次点击会触发两遍事件。
  return `<div class="field align-row"><label>${esc(label)}</label>
    <div class="align-toggle"><input type="checkbox" data-action="toggle-end-link" data-end="${endIndex}"${on ? ' checked' : ''} />
    <span class="align-state ${tone}">${esc(text + detail)}</span></div></div>`;
}

/** 宿主墙段的中文名（§9.3.3）：n/s/e/w 是房间四面，left/right 是通道两侧，main 是装饰墙，in 是自定义房间轮廓。 */
const HOST_SIDE_LABEL = {
  n: '北墙', s: '南墙', e: '东墙', w: '西墙',
  left: '左侧墙', right: '右侧墙', main: '墙', in: '轮廓墙',
};

/**
 * 门窗 / 窄檐的「挂在哪」一行 + 「从墙上取下」按钮（§9.3.3 / D1）。
 * 段号口径同门那张卡：自定义房间一定带段号，别的宿主只有 seg ≠ 0 才带。
 * 动作名沿用 detach-door：main.js 已把该分支泛化到门窗族 + 窄檐（窄檐走 detachLedge）。
 */
function hostStatusRows(ctx, tool, freeHint) {
  const host = tool.host
    ? (ctx.model.tools || []).find((item) => item.id === tool.host.tool) || null
    : null;
  const side = host
    ? (HOST_SIDE_LABEL[tool.host.side] || tool.host.side)
      + (host.type === 'polyroom' || tool.host.seg ? ` · 第 ${Number(tool.host.seg || 0) + 1} 段` : '')
    : '';
  const status = host
    ? `挂在 ${esc(toolLabel(host.type))} ${esc(host.id)} · ${esc(side)}`
    : `自由摆放（${esc(freeHint)}）`;
  const rows = [`<div class="field"><label>状态</label><div class="muted small">${status}</div></div>`];
  if (host) rows.push('<div class="row-actions"><button class="btn tiny" data-action="detach-door">从墙上取下</button></div>');
  return rows;
}

/** 装饰的挂载状态（2026-12-12）：挂在哪个构件上 / 自由摆放。
 *  2026-12-13 用户拍板：四类装饰的「从构件上取下」统一搬到视口顶部中央，右栏只留状态文字。 */
function decorHostRows(ctx, tool) {
  const host = tool.host
    ? (ctx.model.tools || []).find((item) => item.id === tool.host.tool) || null
    : null;
  const status = host
    ? `挂在 ${esc(toolLabel(host.type))} ${esc(host.id)} · 跟着它移动 / 缩放 / 删除`
    : '自由摆放（下面没有承托它的构件）';
  const rows = [`<div class="field"><label>挂载</label><div class="muted small">${status}</div></div>`];
  if (host) {
    rows.push('<p class="muted small field-hint">「从构件上取下」在视口顶部中央（选中这件时出现）。</p>');
  }
  return rows;
}

/** 剔除的绑定状态：绑定的是被剔墙 / 栏杆 / 地板所属的宿主（房间类型 / 通道 / 桥 / 断桥 / 窄檐 / 装饰·平台）；
 *  宿主是山体（3b-3a）时提示改成「从底面往上挖」的山体口径；非山体宿主逐字不变。 */
function cutHostRows(ctx, tool) {
  const host = tool.host
    ? (ctx.model.tools || []).find((item) => item.id === tool.host.tool) || null
    : null;
  const floor = cutPlaneOf(tool) === 'floor';
  const mountain = isMountainCutTool(tool, host);
  const status = host
    ? `绑定在 ${esc(toolLabel(host.type))} ${esc(host.id)} · 跟着它移动 / 缩放 / 旋转 / 删除`
    : (floor
      ? '未绑定宿主（按顶面标高去切重合的地板）'
      : '未绑定宿主（被剔的墙 / 栏杆本身没有所属的房间 / 平台 / 通道等）');
  const hintText = mountain
    ? '绑定的是被剔山体所属的宿主；矩形范围内的山体会从底面往上被挖掉（挖深留空 = 挖穿），矩形拖离或删除后自动恢复。'
    : `绑定的是被剔${floor ? '地板' : '墙 / 栏杆'}所属的宿主；矩形范围内的${floor ? '地板' : '墙 / 栏杆'}会被挖掉，矩形拖离或删除后自动恢复。`;
  return [
    `<div class="field"><label>绑定宿主</label><div class="muted small">${status}</div></div>`,
    `<p class="muted small field-hint">${hintText}</p>`,
  ];
}

/** 桥栏杆开关（§9.3.3）：0 / 1 数字输入，不用 toolField —— 要带 min / max 约束。 */
function railingRow(tool) {
  const on = tool.railing === false ? 0 : 1;
  return `<div class="field"><label>栏杆</label>
    <input type="number" min="0" max="1" step="1" data-action="set-tool-field" data-field="railing" value="${on}" />
    <span class="muted small field-hint">1 = 两侧栏杆，0 = 不设</span></div>`;
}

/** 檐板是不是斜着挂的（宿主墙不横平竖直）：包围盒对斜檐板没有意义，右栏不给整组包围盒输入。 */
function obliqueLedgeOf(shape) {
  const obb = shape && shape.obb ? shape.obb : null;
  if (!obb) return false;
  const yaw = Number(obb.yaw);
  if (!Number.isFinite(yaw)) return false;
  const mod = Math.abs(Math.abs(yaw) % 90);
  return Math.min(mod, 90 - mod) > 0.5;
}

/** 新工具的右栏卡片：参数 + 整组包围盒；改参数后按工具重算几何。 */
function toolPanel(ctx, tool, group, shape = null) {
  if (!tool) return '';
  const typeLabel = toolLabel(tool.type);
  const id = tool.id;
  const rows = [];
  // 房间 / 平台任意方向转（2026-12-19）：朝向（yaw）之外再加倾斜 pitch / 翻滚 roll 两个数。
  const tilt = roomTiltOf(tool);
  const tiltRows = () => {
    rows.push(toolField('倾斜（度）', 'pitch', tilt.pitch, 1, '绕自身横向轴倾斜；0 = 水平'));
    rows.push(toolField('翻滚（度）', 'roll', tilt.roll, 1, '绕自身纵向轴翻滚；0 = 不翻'));
  };
  if (tool.type === 'room') {
    const box = planBoxOf(tool);
    const localOuter = box && Math.abs(box.yaw) < 1e-9
      && localAdjustmentsOf(tool).length ? localAdjustedOuterBounds(tool) : null;
    rows.push(toolField('地面高度（米）', 'z', tool.z, 0.1));
    rows.push(toolField('房间长（米）', 'footprintWidth', localOuter ? localOuter[1] - localOuter[0] : (box ? box.w : tool.footprint[1] - tool.footprint[0]), 0.1));
    rows.push(toolField('房间宽（米）', 'footprintDepth', localOuter ? localOuter[3] - localOuter[2] : (box ? box.d : tool.footprint[3] - tool.footprint[2]), 0.1));
    rows.push(toolField('朝向（度）', 'yaw', box ? box.yaw : 0, 1, '绕竖直轴转；0 = 与 X 轴对齐'));
    tiltRows();
    rows.push(toolField('墙高（米）', 'wallHeight', tool.wallHeight, 0.1));
    rows.push(toolField('墙厚（米）', 'wallThickness', tool.wallThickness, 0.05));
    rows.push(ceilingPreviewRow(tool));
    rows.push(wallBlock(ctx, tool, shape));
  } else if (tool.type === 'corridor') {
    rows.push(toolField('地面高度（米）', 'z', tool.z, 0.1, '整条通道一起升降，坡度不变；升降会解开两端的联通'));
    if (Array.isArray(tool.path) && tool.path.length >= 2) {
      rows.push(endLinkRow(ctx, tool, 0, '起点联通'));
      rows.push(endLinkRow(ctx, tool, 1, '终点联通'));
      rows.push('<p class="muted small field-hint">联通的端点跟着房间 / 平台走：高度、位置、大小都跟；要那一端坡超过 44° 时只跟到 44°。</p>');
    }
    rows.push(toolField('墙高（米）', 'wallHeight', tool.wallHeight, 0.1));
    rows.push(toolField('净宽（米）', 'width', tool.width, 0.1));
    rows.push(toolField('墙厚（米）', 'wallThickness', tool.wallThickness, 0.05));
    rows.push(wallBlock(ctx, tool, shape));
  } else if (tool.type === 'polyroom') {
    rows.push(toolField('墙高（米）', 'wallHeight', tool.wallHeight, 0.1));
    rows.push(toolField('墙厚（米）', 'wallThickness', tool.wallThickness, 0.05));
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1));
    tiltRows();
    rows.push(ceilingPreviewRow(tool));
    rows.push(wallBlock(ctx, tool, shape));
  } else if (tool.type === 'platform') {
    const box = planBoxOf(tool);
    const localOuter = box && Math.abs(box.yaw) < 1e-9
      && localAdjustmentsOf(tool).length ? localAdjustedOuterBounds(tool) : null;
    rows.push(toolField('地面高度（米）', 'z', tool.z, 0.1));
    rows.push(toolField('平台长（米）', 'footprintWidth', localOuter ? localOuter[1] - localOuter[0] : (box ? box.w : tool.footprint[1] - tool.footprint[0]), 0.1));
    rows.push(toolField('平台宽（米）', 'footprintDepth', localOuter ? localOuter[3] - localOuter[2] : (box ? box.d : tool.footprint[3] - tool.footprint[2]), 0.1));
    rows.push(toolField('朝向（度）', 'yaw', box ? box.yaw : 0, 1, '绕竖直轴转；0 = 与 X 轴对齐'));
    tiltRows();
    rows.push(toolField('地面厚（米）', 'floorThickness', tool.floorThickness, 0.05, '只有地面，没有墙'));
  } else if (tool.type === 'polyplatform') {
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1));
    rows.push(toolField('地面厚（米）', 'floorThickness', tool.floorThickness, 0.05, '只有地面，没有墙'));
    tiltRows();
  } else if (tool.type === 'mountain') {
    // 山体（3b 重做）：地貌 / 高度 / 底面标高 / 谷宽（仅峡谷）/ 岩石数量 / 岩石大小 / 种子 + 换一批 / 定稿 / 生成提示。
    // 定稿后除「定稿」外全部禁用，并在面板最上面给一行提示。
    const ms = mountainPanelState(tool, shape);
    const dis = ms.finalized ? ' disabled' : '';
    if (ms.finalized) {
      rows.push(`<p class="panel-hint mountain-finalized-hint" style="color:var(--warn)">${esc(MOUNTAIN_FINALIZED_REASON)}才能改</p>`);
    }
    rows.push(`<div class="field"><label>地貌</label><select data-action="set-tool-field" data-field="landform"${dis}>`
      + MOUNTAIN_LANDFORM_OPTIONS.map(([value, label]) => `<option value="${value}"${value === ms.landform ? ' selected' : ''}>${esc(label)}</option>`).join('')
      + '</select></div>');
    rows.push(toolField('高度（米）', 'height', Number.isFinite(Number(tool.height)) ? Number(tool.height) : DEFAULT_MOUNTAIN_HEIGHT, 0.1, '3–30 米，从底面标高往上算；3D 里 Shift 上下拖也改这一项', ms.finalized));
    rows.push(toolField('底面标高 z（米）', 'z', Number.isFinite(Number(tool.z)) ? Number(tool.z) : 0, 0.1, '工作台按区域所罩地面最低点算出来的值，允许手改', ms.finalized));
    if (ms.landform === 'canyon') {
      rows.push(`<div class="field"><label>谷宽</label><select data-action="set-tool-field" data-field="canyonGap"${dis}>`
        + MOUNTAIN_CANYON_GAP_OPTIONS.map((gap) => `<option value="${gap}"${Math.abs(gap - ms.canyonGap) < 1e-9 ? ' selected' : ''}>${gap.toFixed(2)}</option>`).join('')
        + '</select><span class="muted small field-hint">只有峡谷有谷宽：0.20 / 0.35 / 0.50</span></div>');
    }
    rows.push(`<div class="field"><label>岩石数量</label><select data-action="set-tool-field" data-field="rocks.count"${dis}>`
      + MOUNTAIN_ROCK_COUNT_OPTIONS.map(([value, label]) => `<option value="${value}"${value === ms.rockCount ? ' selected' : ''}>${esc(label)}</option>`).join('')
      + '</select></div>');
    rows.push(`<div class="field"><label>岩石大小</label><select data-action="set-tool-field" data-field="rocks.size"${dis}>`
      + MOUNTAIN_ROCK_SIZE_OPTIONS.map(([value, label]) => `<option value="${value}"${value === ms.rockSize ? ' selected' : ''}>${esc(label)}</option>`).join('')
      + '</select></div>');
    rows.push(`<div class="field align-row"><label>种子</label>`
      + `<span class="align-toggle"><span class="align-state" data-mountain-seed="${ms.seed}">${ms.seed}</span>`
      + `<button type="button" class="btn tiny" data-action="reroll-mountain"${dis}>换一批</button></span>`
      + '<span class="muted small field-hint">当前种子只读；换一批 = 换下一组种子重算</span></div>');
    rows.push(`<div class="field align-row"><label>定稿</label>`
      + `<span class="align-toggle"><input type="checkbox" data-action="set-tool-field" data-field="finalized"${ms.finalized ? ' checked' : ''} />`
      + `<span class="align-state">${ms.finalized ? '已定稿' : '未定稿'}</span></span>`
      + '<span class="muted small field-hint">定稿后生成结果锁定：参数与区域边界都不能再改（整体移动仍可用），要先取消定稿</span></div>');
    if (ms.problems.length) {
      rows.push(`<div class="field"><label>生成提示</label><ul class="mountain-problems" style="margin:0;padding-left:16px;line-height:1.6">`
        + ms.problems.map((message) => `<li class="muted small">${esc(message)}</li>`).join('') + '</ul></div>');
    }
  } else if (tool.type === 'wall' || tool.type === 'railing') {
    const railing = tool.type === 'railing';
    const wallLen = Math.hypot(tool.line[2] - tool.line[0], tool.line[3] - tool.line[1]);
    const wallYaw = (Math.atan2(tool.line[3] - tool.line[1], tool.line[2] - tool.line[0]) * 180) / Math.PI;
    rows.push(toolField(railing ? '栏杆长（米）' : '墙长（米）', 'length', wallLen, 0.1));
    rows.push(toolField('朝向（度）', 'yaw', Math.round(wallYaw * 10) / 10, 1, '绕竖直轴转；0 = 沿 +X'));
    rows.push(toolField(railing ? '栏杆高（米）' : '墙高（米）', 'height', tool.height, 0.1));
    rows.push(toolField(railing ? '栏杆厚（米）' : '墙厚（米）', 'thickness', tool.thickness, 0.05));
    // 2026-12-13 用户拍板：单独创建的墙不再有「墙体」隐藏块（顶部也不出隐藏 / 显示全部墙体）。
  } else if (tool.type === 'mechdoor') {
    // 可交互门：门宽 / 门高是落点 params 派生的只读值；可改的两行在选中洞口落点时出（mechDoorPanel）。
    rows.push(`<div class="field"><label>门宽（米）</label><div class="muted small">${num(tool.width)}（选中洞口那处机关落点改）</div></div>`);
    rows.push(`<div class="field"><label>门高（米）</label><div class="muted small">${num(tool.height)}（选中洞口那处机关落点改）</div></div>`);
    rows.push('<p class="muted small field-hint">这是一扇能开的门，引擎里会生成 机关_门01</p>');
  } else if (tool.type === 'door') {
    rows.push(toolField('门宽（米）', 'width', tool.width, 0.05));
    rows.push(toolField('门高（米）', 'height', tool.height, 0.05));
    rows.push(foldBlock(ctx, { key: 'host.status', title: '挂载状态' }, hostStatusRows(ctx, tool, '放到墙上自动断墙').join('')));
  } else if (tool.type === 'porch') {
    rows.push(toolField('洞口宽（米）', 'width', tool.width, 0.05));
    rows.push(toolField('洞口净高（米）', 'height', tool.height, 0.05));
    rows.push(toolField('顶板挑出（米）', 'canopyDepth', tool.canopyDepth, 0.05));
    rows.push(toolField('顶板厚（米）', 'canopyThickness', tool.canopyThickness, 0.05));
    rows.push(toolField('柱截面（米）', 'postSize', tool.postSize, 0.05));
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1, '挂墙时跟随宿主，取下后才生效'));
    rows.push(foldBlock(ctx, { key: 'host.status', title: '挂载状态' }, hostStatusRows(ctx, tool, '放到墙上自动断墙').join('')));
  } else if (tool.type === 'window') {
    rows.push(toolField('洞口宽（米）', 'width', tool.width, 0.05));
    rows.push(toolField('窗高（米）', 'height', tool.height, 0.05, '改窗台高会夹窗高，不会顶穿墙顶'));
    rows.push(toolField('窗台高（米）', 'sill', tool.sill, 0.05, '窗台墙段顶面 = 地面 + 窗台高'));
    rows.push(toolField('窗台板深（米）', 'sillDepth', tool.sillDepth, 0.05, '默认 = 墙厚 + 0.1'));
    rows.push(toolField('窗台板厚（米）', 'sillThickness', tool.sillThickness, 0.05));
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1, '挂墙时跟随宿主，取下后才生效'));
    rows.push(foldBlock(ctx, { key: 'host.status', title: '挂载状态' }, hostStatusRows(ctx, tool, '放到墙上自动断墙').join('')));
  } else if (tool.type === 'ledge') {
    rows.push(toolField('沿墙长（米）', 'width', tool.width, 0.05, '沿宿主墙的方向量'));
    rows.push(toolField('挑出（米）', 'depth', tool.depth, 0.05, '从墙面挑出去多少'));
    rows.push(toolField('距地高（米）', 'height', tool.height, 0.1, '檐顶面 = 宿主地面 + 距地高'));
    rows.push(toolField('板厚（米）', 'thickness', tool.thickness, 0.05));
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1, '挂墙时跟随宿主，取下后才生效'));
    rows.push(foldBlock(ctx, { key: 'host.status', title: '挂载状态' }, hostStatusRows(ctx, tool, '贴到墙边自动吸附').join('')));
    if (obliqueLedgeOf(shape)) {
      rows.push('<p class="muted small field-hint">檐板斜着挂在墙上：包围盒是歪的，宽 / 挑出按上面两行改，画布上的 8 个手柄也跟着墙的方向。</p>');
    }
  } else if (tool.type === 'bridge' || tool.type === 'brokenbridge') {
    const segments = Math.max(0, (Array.isArray(tool.path) ? tool.path.length : 0) - 1);
    rows.push(toolField('桥面宽（米）', 'width', tool.width, 0.1));
    rows.push(toolField('桥面厚（米）', 'floorThickness', tool.floorThickness, 0.05));
    rows.push(toolField('侧墙厚（米）', 'wallThickness', tool.wallThickness, 0.05, '0 = 不设侧矮墙'));
    rows.push(railingRow(tool));
    rows.push(toolField('拱高（米）', 'archHeight', tool.archHeight || 0, 0.1, '0 = 直桥；填了 3D 里桥面中间拱起、两端不动，二维平面图仍是直的一条'));
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1, '整条桥一起升降，坡度不变；升降会解开两端的联通'));
    rows.push(`<div class="field"><label>路径</label><div class="muted small">${segments} 段 · ${esc(toolSummary(tool))}</div></div>`);
    if (segments >= 1) {
      rows.push(endLinkRow(ctx, tool, 0, '起点联通'));
      rows.push(endLinkRow(ctx, tool, 1, '终点联通'));
      rows.push('<p class="muted small field-hint">联通的端点跟着房间 / 平台走：高度、位置、大小都跟；要那一端坡超过 44° 时只跟到 44°。</p>');
    }
  } else if (tool.type === 'cone') {
    rows.push(toolField('半径（米）', 'radius', tool.radius, 0.05));
    rows.push(toolField('高（米）', 'height', tool.height, 0.1));
    rows.push(toolField('朝向（度）', 'yaw', Number(tool.yaw) || 0, 1, '绕竖直轴转；0 = 与 X 轴对齐'));
    rows.push(toolField('倾斜（度）', 'pitch', Number(tool.pitch) || 0, 1, '绕自身 Y 轴倒下去：90 = 躺平，180 = 翻过来'));
    rows.push(toolField('翻滚（度）', 'roll', Number(tool.roll) || 0, 1, '绕自身 X 轴滚；和倾斜配合能摆到任意姿态'));
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1));
  } else if (tool.type === 'cube') {
    const box = planBoxOf(tool);
    rows.push(toolField('底面长（米）', 'footprintWidth', box ? box.w : tool.footprint[1] - tool.footprint[0], 0.1));
    rows.push(toolField('底面宽（米）', 'footprintDepth', box ? box.d : tool.footprint[3] - tool.footprint[2], 0.1));
    rows.push(toolField('朝向（度）', 'yaw', box ? box.yaw : 0, 1, '绕竖直轴转；0 = 与 X 轴对齐'));
    rows.push(toolField('倾斜（度）', 'pitch', Number(tool.pitch) || 0, 1, '绕自身 Y 轴倒下去：90 = 躺平，180 = 翻过来'));
    rows.push(toolField('翻滚（度）', 'roll', Number(tool.roll) || 0, 1, '绕自身 X 轴滚；和倾斜配合能摆到任意姿态'));
    rows.push(toolField('高（米）', 'height', tool.height, 0.1));
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1));
  } else if (tool.type === 'stair') {
    const m = stairMetrics(tool);
    const mode = tool.mode === 'arc' ? 'arc' : 'straight';
    const side = tool.curveSide === 'right' ? 'right' : 'left';
    rows.push(toolField('梯段宽（米）', 'width', tool.width, 0.05));
    rows.push(toolField('单级高（米）', 'stepHeight', tool.stepHeight, 0.01, '每级台阶的升高；默认 0.18 m（18 cm）'));
    rows.push(toolField('单级步长（米）', 'stepRun', tool.stepRun, 0.01, '计划步长（默认 0.28 m = 28 cm）：没有终点对高时按它算级数；实际每级踏面 = 该段水平长度 ÷ 该段级数，最后一级外沿正好落在终点'));
    rows.push(`<div class="field"><label>线型</label><select data-action="set-tool-field" data-field="mode">
      <option value="straight"${mode === 'straight' ? ' selected' : ''}>直线</option>
      <option value="arc"${mode === 'arc' ? ' selected' : ''}>圆弧</option>
    </select></div>`);
    if (mode === 'arc') {
      rows.push(toolField('弯曲角度（度）', 'curveAngle', tool.curveAngle, 1, '起点、终点作为圆弧两端时的圆心角；默认 90°'));
    }
    // 圆弧：弯曲方向；多段直线：180° 折返时，后面那条梯往左 / 右哪一侧错开一个梯宽。
    rows.push(`<div class="field"><label>${mode === 'arc' ? '弯曲方向' : '转向 / 折返侧'}</label><select data-action="set-tool-field" data-field="curveSide">
      <option value="left"${side === 'left' ? ' selected' : ''}>${mode === 'arc' ? '向左弯' : '向左（折返后并排到左侧）'}</option>
      <option value="right"${side === 'right' ? ' selected' : ''}>${mode === 'arc' ? '向右弯' : '向右（折返后并排到右侧）'}</option>
    </select></div>`);
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1, '起步面高度（挂载时随宿主）'));
    if (m) {
      const parts = m.mode === 'arc'
        ? `圆弧 · 半径 ${num(m.radius)} m`
        : `${(m.flights || []).length} 段飞行${(m.landings || []).length ? ` + ${m.landings.length} 个平台` : ''}`;
      const tread = m.mode === 'arc'
        ? `每级实际踏面 ${num(m.run)} m`
        : (m.flights || []).map((f, index) => `第 ${index + 1} 段 ${num(f.run)} m`).join(' / ');
      if (m.riseTarget != null) {
        rows.push(`<div class="field"><label>终点对高（米）</label>
          <input type="number" step="0.05" data-action="set-tool-field" data-field="riseTarget" value="${num(m.riseTarget)}" />
          <span class="muted small field-hint">3D 里最后点中一个比起点高的能站面时自动记下：总升高 = 终点面 − 起点面，最上一级对齐终点高度；清空输入框 = 取消终点对高、回到按单级步长算级数。</span></div>`);
      }
      const formula = m.riseTarget != null
        ? `已对齐终点高度：总级数 = 总升高 ÷ 单级高（四舍五入，至少 1 级，每段至少 1 级）后按各段水平长度分摊；单级实高 ${num(m.stepRise)} m；${tread}（= 该段水平长度 ÷ 该段级数）。`
        : `每段级数 = 该段水平长度 ÷ 单级步长（四舍五入，至少 1 级）；总升高 = 总级数 × 单级高；${tread}（= 该段水平长度 ÷ 该段级数）。`;
      rows.push(`<p class="muted small field-hint">自动推导：${parts} · 飞行水平长度合计 ${num(m.pathLength)} m · ${m.steps} 级 · 总升高 ${num(m.rise)} m。${formula}每级踏面按飞行长度均分，最后一级外沿正好落在终点。</p>`);
    }
  } else if (tool.type === 'deck') {
    const box = planBoxOf(tool);
    rows.push(toolField('平台长（米）', 'footprintWidth', box ? box.w : tool.footprint[1] - tool.footprint[0], 0.1));
    rows.push(toolField('平台宽（米）', 'footprintDepth', box ? box.d : tool.footprint[3] - tool.footprint[2], 0.1));
    rows.push(toolField('朝向（度）', 'yaw', box ? box.yaw : 0, 1, '绕竖直轴转；0 = 与 X 轴对齐'));
    rows.push(toolField('距地高（米）', 'height', tool.height, 0.05, '顶面 = 承托面 + 距地高；默认 3 m'));
    rows.push(toolField('板厚（米）', 'thickness', tool.thickness, 0.05, '从顶面向下；不超过距地高'));
    const base = tool.base === 'fill' ? 'fill' : 'posts';
    rows.push(`<div class="field"><label>支承形式</label><select data-action="set-tool-field" data-field="base">
      <option value="posts"${base === 'posts' ? ' selected' : ''}>立柱式 · 四角圆柱落地</option>
      <option value="fill"${base === 'fill' ? ' selected' : ''}>填充式 · 下方缩进方柱落地</option>
    </select><span class="muted small field-hint">支承自动从承托面顶到台板底面，随平台一起移动 / 旋转 / 删除</span></div>`);
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1, '承托面高度（挂载时随宿主）'));
  } else if (tool.type === 'cylinder') {
    rows.push(toolField('半径（米）', 'radius', tool.radius, 0.05));
    rows.push(toolField('高（米）', 'height', tool.height, 0.1));
    rows.push(toolField('朝向（度）', 'yaw', Number(tool.yaw) || 0, 1, '绕竖直轴转；0 = 与 X 轴对齐'));
    rows.push(toolField('倾斜（度）', 'pitch', Number(tool.pitch) || 0, 1, '绕自身 Y 轴倒下去：90 = 躺平，180 = 翻过来'));
    rows.push(toolField('翻滚（度）', 'roll', Number(tool.roll) || 0, 1, '绕自身 X 轴滚；和倾斜配合能摆到任意姿态'));
    rows.push(toolField('地面标高（米）', 'z', tool.z, 0.1));
  } else if (tool.type === 'cut') {
    const cutHost = tool.host && tool.host.tool
      ? ((ctx.model.tools || []).find((item) => item && item.id === tool.host.tool) || null)
      : null;
    if (isMountainCutTool(tool, cutHost)) {
      // 山体缺口（3b-3a）：宽 / 深都在山体平面里；挖深 = 从山体底面往上挖多少米，留空 = 挖穿。
      rows.push(toolField('缺口宽（米）', 'width', tool.width, 0.05, '沿朝向'));
      rows.push(toolField('缺口深（米）', 'height', tool.height, 0.05, '垂直于朝向'));
      rows.push(toolField('朝向（度）', 'yaw', Number(tool.yaw) || 0, 1, '缺口在山体平面内的方向；0 = 沿 +X'));
      const hasDepth = tool.depth != null && Number.isFinite(Number(tool.depth)) && Number(tool.depth) > 0;
      rows.push(`<div class="field"><label>挖深（米）</label>
        <input type="number" min="0" step="0.1" data-action="set-tool-field" data-field="depth" value="${hasDepth ? num(tool.depth) : ''}" placeholder="留空 = 挖穿" />
        <span class="muted small field-hint">从山体底面往上挖多少米；留空 = 一直挖穿</span></div>`);
    } else if (cutPlaneOf(tool) === 'floor') {
      rows.push(toolField('剔除长（米）', 'width', tool.width, 0.05, '地板上沿本地 X 方向（剔除自身的朝向）'));
      rows.push(toolField('剔除宽（米）', 'height', tool.height, 0.05, '地板上第二个方向（垂直于「剔除长」）'));
      rows.push(toolField('顶面高度（米）', 'centerZ', tool.center[2], 0.1, '地板的顶面标高；绑定宿主时跟着地板走'));
      rows.push(toolField('朝向（度）', 'yaw', Number(tool.yaw) || 0, 1, '矩形在地板平面内的方向；0 = 沿 +X'));
    } else {
      rows.push(toolField('剔除宽（米）', 'width', tool.width, 0.05, '沿墙面方向'));
      rows.push(toolField('剔除高（米）', 'height', tool.height, 0.05, '竖直方向'));
      rows.push(toolField('中心高度（米）', 'centerZ', tool.center[2], 0.1, '矩形中心离地高度'));
      rows.push(toolField('朝向（度）', 'yaw', Number(tool.yaw) || 0, 1, '沿墙方向；0 = 沿 +X'));
    }
    rows.push(foldBlock(ctx, { key: 'host.status', title: '绑定宿主' }, cutHostRows(ctx, tool).join('')));
  }
  // 装饰四类：挂载状态 + 取下按钮（2026-12-12）
  if (isDecorType(tool.type)) rows.push(foldBlock(ctx, { key: 'host.status', title: '挂载状态' }, decorHostRows(ctx, tool).join('')));
  const counts = group && group.count ? `${group.count} 件` : '';
  return `<div class="panel tool-panel">
    <h3>工具 · ${esc(typeLabel)} <span class="muted small">${esc(id)}</span></h3>
    <div class="muted small">${esc(group && group.areaId ? group.areaId : tool.areaId || '—')} · ${esc(counts)} · ${esc(toolSummary(tool))}</div>
    ${rows.join('')}
  </div>
  ${group && !(tool.type === 'ledge' && obliqueLedgeOf(shape)) && tool.type !== 'cut' && tool.type !== 'stair' ? aabbForm(group.aabb, 'group') : ''}`;
}

/** 整体控件卡片：组的件数 / 整体尺寸 / 拆散；包围盒数字输入作用到整组。 */
function groupPanel(ctx, shape) {
  const group = ((ctx.model && ctx.model.groups) || []).find((item) => item.id === shape.group);
  if (!group) return '';
  if (group.toolType) return toolPanel(ctx, group.tool, group, shape);
  const width = group.aabb[1] - group.aabb[0];
  const depth = group.aabb[3] - group.aabb[2];
  const height = group.aabb[5] - group.aabb[4];
  return `<div class="panel group-panel">
    <h3>整体控件 · ${esc(toolLabel(group.type))}</h3>
    <div class="muted small">${esc(group.id)} · ${group.count} 件 · ${esc(group.areaId || '—')}</div>
    <dl class="kv">
      <dt>整体尺寸</dt><dd>${num(width)} × ${num(depth)} × ${num(height)} m</dd>
      <dt>组成</dt><dd>${esc((group.kinds || []).join(' / '))}</dd>
    </dl>
    <div class="row-actions">
      <button class="btn tiny" data-action="ungroup">拆散编组</button>
      <button class="btn tiny" data-action="duplicate">复制整体</button>
      <button class="btn tiny" data-action="delete">删除整体</button>
    </div>
    <p class="panel-hint">拖动任一构件整体移动；拖角 / 边缩放整体；Delete 删除整体。缩放是等比例映射，不做门宽固定重算。</p>
  </div>
  ${aabbForm(group.aabb, 'group')}`;
}

/** attrs 值 → 输入框文本（数组走 JSON，布尔走 true/false）。 */
function attrText(value) {
  if (Array.isArray(value)) return JSON.stringify(value);
  if (value === true) return 'true';
  if (value === false) return 'false';
  return String(value == null ? '' : value);
}

/** 一个可编辑语义字段：下拉 / 数字 / 文本 / 勾选 / 路线，统一 data-action="set-marker-field"。 */
function markerFieldCtl(ctx, marker, spec) {
  // TASK-052：带 spec.attr 的字段落在 attrs（NPC / 任务），读写走专用控件 set-marker-attr-field；
  // 其余字段仍是平铺字段（set-marker-field）。用户只看见控件，不用记键名。
  const inAttrs = Boolean(spec.attr);
  let value = inAttrs ? markerAttrFieldValue(marker, spec.attr) : marker[spec.key];
  if (!inAttrs && spec.kind === 'select' && (value == null || value === '') && spec.default != null) value = spec.default;
  const action = inAttrs ? 'set-marker-attr-field' : 'set-marker-field';
  const fieldKey = inAttrs ? spec.attr : spec.key;
  const inlineAttrs = (!inAttrs && marker && marker.kind === 'encounter' && spec.key === 'ref')
    ? ' data-inline-field="ref" data-inline-marker="' + esc(marker.id) + '"'
    : '';
  const label = spec.label || spec.key;
  const hint = spec.hint ? '<span class="muted small field-hint">' + esc(spec.hint) + '</span>' : '';
  // 关联 NPC（TASK-052）：下拉列出本关已有 kind=npc 标记；指不到时保留原值提示，不偷偷改数据。
  if (spec.kind === 'npc-ref') {
    const list = ((ctx && ctx.model && ctx.model.markers) || []).filter((item) => item && item.kind === 'npc');
    let opts = '<option value="">— 未挂 —</option>';
    for (const item of list) {
      opts += '<option value="' + esc(item.id) + '"' + (item.id === value ? ' selected' : '') + '>'
        + esc(item.id) + (item.ref ? ' · ' + esc(item.ref) : '') + '</option>';
    }
    if (value && !list.some((item) => item.id === value)) {
      opts += '<option value="' + esc(value) + '" selected>' + esc(value) + '（不存在）</option>';
    }
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<select data-action="' + action + '" data-field="' + esc(fieldKey) + '">' + opts + '</select>'
      + hint + '</div>';
  }
  // 白盒概念图：下拉只列「气泡图里已经挂图」的气泡（图被删 / 气泡被删后保留原值并标出来）。
  if (spec.kind === 'concept-ref') {
    const bubble = (ctx && ctx.model && ctx.model.bubble) || { nodes: [] };
    const nodes = Array.isArray(bubble.nodes) ? bubble.nodes : [];
    const withImage = nodes.filter((n) => n && conceptOfNode(n).image);
    let opts = '<option value="">— 未选（请选一个气泡概念图）—</option>';
    for (const node of withImage) {
      const path = bubblePathText(bubble, node);
      opts += '<option value="' + esc(node.id) + '"' + (node.id === value ? ' selected' : '') + '>'
        + esc(path) + '</option>';
    }
    if (value && !withImage.some((n) => n.id === value)) {
      opts += '<option value="' + esc(value) + '" selected>（引用的概念图已删除）</option>';
    }
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<select data-action="' + action + '" data-field="' + esc(fieldKey) + '">' + opts + '</select>'
      + hint + '</div>';
  }
  // 所属遭遇：下拉列出本关已有遭遇（TASK-044 §6.6）；指不到时保留原值提示，不偷偷改数据。
  if (spec.kind === 'encounter-ref') {
    const list = (ctx && ctx.model && ctx.model.encounters) || [];
    let opts = '<option value="">— 未挂 —</option>';
    for (const item of list) {
      opts += '<option value="' + esc(item.id) + '"' + (item.id === value ? ' selected' : '') + '>'
        + esc(item.id) + (item.name ? ' · ' + esc(item.name) : '') + '</option>';
    }
    if (value && !list.some((item) => item.id === value)) {
      opts += '<option value="' + esc(value) + '" selected>' + esc(value) + '（不存在）</option>';
    }
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<select data-action="' + action + '" data-field="' + esc(fieldKey) + '">' + opts + '</select>'
      + hint + '</div>';
  }
  // 占位尺寸：[w,d,h] 米；留空 = 按档位默认（占位符里回显默认值，§6.6）。
  if (spec.kind === 'size') {
    const fallback = tierSizeOf('enemy', marker.tier) || styleOf('enemy').size || [1, 1, 2];
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<input type="text" data-action="' + action + '" data-field="' + esc(fieldKey) + '"'
      + ' value="' + esc(formatMarkerSize(value)) + '"'
      + ' placeholder="按档位默认 ' + esc(formatMarkerSize(fallback)) + '" />'
      + hint + '<span class="muted small">按档位默认 ' + esc(formatMarkerSize(fallback)) + ' m</span></div>';
  }
  // 三元组（雾区中心）：填 x,y,z（米），允许 0 / 负；空 = 删键。
  if (spec.kind === 'vec3') {
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<input type="text" data-action="' + action + '" data-field="' + esc(fieldKey) + '"'
      + ' value="' + esc(formatMarkerTriple(value)) + '" placeholder="x,y,z" />' + hint + '</div>';
  }
  // attrs 里的尺寸（遮挡体积 / 雾体积）：走同一套「w,d,h 米」控件，但没有档位兜底文案。
  if (spec.kind === 'size' && spec.attr) {
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<input type="text" data-action="' + action + '" data-field="' + esc(fieldKey) + '"'
      + ' value="' + esc(formatMarkerSize(value)) + '" placeholder="w,d,h（米）" />'
      + hint + '</div>';
  }
  if (spec.kind === 'select') {
    let opts = '<option value="">— 未填 —</option>';
    for (const pair of spec.options) {
      const v = pair[0];
      const text = pair[1];
      // spec.plain：新选择字段（攻击类型 / 功能类型 / 收集方式 / 收集类型 …）只显示中文标签；
      // 旧字段保持「中文（内部值）」原样，不一刀切。
      const shown = spec.plain ? text : text + '（' + v + '）';
      opts += '<option value="' + esc(v) + '"' + (v === value ? ' selected' : '') + '>'
        + esc(shown) + '</option>';
    }
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<select data-action="' + action + '" data-field="' + esc(fieldKey) + '">' + opts + '</select>'
      + hint + '</div>';
  }
  // 多选（duties）：一组勾选框，值的收集与写回由 main.js 的 marker-duty-toggle 处理（不留文本框）。
  // 六档投放点显示的是「生效的职能」：自己没覆盖就继承设计（留空继承设计）。
  if (spec.kind === 'multi') {
    const effective = marker && marker.kind === 'encounter' && spec.key === 'duties'
      ? (designFieldsOf(ctx && ctx.doc, marker).duties || []) : value;
    return '<div class="field"><label>' + esc(label) + '</label>'
      + dutiesCheckboxesHtml({ selected: Array.isArray(effective) ? effective : [], marker: marker.id, inputAction: 'marker-duty-toggle' })
      + hint + '</div>';
  }
  if (spec.kind === 'boolean') {
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<input type="checkbox" data-action="' + action + '" data-field="' + esc(fieldKey) + '"'
      + (value !== false ? ' checked' : '') + ' />' + hint + '</div>';
  }
  if (spec.kind === 'path') {
    return '<div class="field"><label>' + esc(label) + '</label>'
      + '<input type="text" data-action="' + action + '" data-field="' + esc(fieldKey) + '"'
      + ' value="' + esc(formatMarkerPath(value)) + '" placeholder="x,y；x,y" />' + hint + '</div>';
  }
  const attrs = spec.kind === 'number'
    ? 'type="number" step="' + (spec.step == null ? 0.1 : spec.step) + '"'
      + (spec.min != null ? ' min="' + spec.min + '"' : '')
      + (spec.max != null ? ' max="' + spec.max + '"' : '')
    : 'type="text"';
  const shown = value == null || value === '' ? '' : (spec.kind === 'number' ? num(value) : String(value));
  return '<div class="field"><label>' + esc(label) + '</label>'
    + '<input ' + attrs + inlineAttrs + ' data-action="' + action + '" data-field="' + esc(fieldKey) + '"'
    + ' value="' + esc(shown) + '" />' + hint + '</div>';
}

const SUMMON_TRASH_ICON = '<svg class="summon-method-trash" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
  + '<path d="M9 3h6l1 2h3v2H5V5h3l1-2Zm-1 6h2v9H8V9Zm4 0h2v9h-2V9Z" fill="currentColor"/></svg>';

function summonMethodRowsHtml(ctx) {
  const options = summonMethodOptionsOf(ctx.doc);
  if (!options.length) return '<div class="summon-method-empty">还没有候选；直接在框里写完整句子并按回车加入。</div>';
  return options.map((text) => '<div class="summon-method-option" role="option">'
    + '<button type="button" class="summon-method-option-text" data-sm-action="pick" data-text="' + esc(text) + '">'
    + esc(text) + '</button>'
    + '<button type="button" class="summon-method-delete" data-sm-action="delete" data-text="' + esc(text) + '"'
    + ' aria-label="从本关出现方式候选中移除" title="从本关出现方式候选中移除">' + SUMMON_TRASH_ICON + '</button>'
    + '</div>').join('');
}

/** 可输入的出现方式下拉：右栏完整面板与选中近旁面板共用。 */
function summonMethodControlHtml(ctx, marker, opts = {}) {
  const value = typeof marker.summonMethod === 'string' ? marker.summonMethod : '';
  const compact = Boolean(opts.compact);
  return '<div class="summon-method-control' + (compact ? ' compact' : '') + '" data-summon-method data-marker="' + esc(marker.id) + '">'
    + '<div class="summon-method-box">'
    + '<input type="text" class="summon-method-input" data-inline-field="summonMethod" data-inline-marker="' + esc(marker.id) + '"'
    + ' value="' + esc(value) + '" placeholder="写清玩家到哪、做什么交互会触发刷怪" autocomplete="off" spellcheck="false" aria-label="出现方式" />'
    + '<button type="button" class="summon-method-arrow" data-sm-action="toggle" aria-haspopup="listbox" aria-expanded="false"'
    + ' aria-label="展开出现方式候选" title="选择已有说法">▾</button>'
    + '</div>'
    + '<div class="summon-method-menu hidden" role="listbox" aria-label="本关出现方式候选">' + summonMethodRowsHtml(ctx) + '</div>'
    + (compact ? '' : '<span class="muted small field-hint">点箭头选本关候选，也可直接改字；输入时自动保存，结束输入后完整句子会加入候选。只是规划文字，不会在白盒里执行。</span>')
    + '</div>';
}

function summonMethodHtml(ctx, marker) {
  return '<div class="field summon-method-field"><label>出现方式 <span class="muted small">必填</span></label>'
    + summonMethodControlHtml(ctx, marker) + '</div>';
}

function summonEventSelectHtml(ctx, marker) {
  const zones = (ctx.model && ctx.model.triggerZones) || [];
  const current = summonEventIdOf(ctx.doc, marker.id);
  let opts = '<option value="">— 独立（不关联触发事件）—</option>';
  for (const zone of zones) {
    opts += '<option value="' + esc(zone.id) + '"' + (zone.id === current ? ' selected' : '') + '>'
      + esc(zone.id + (zone.name ? ' · ' + zone.name : '')) + '</option>';
  }
  if (current && !zones.some((zone) => zone.id === current)) {
    opts += '<option value="' + esc(current) + '" selected>' + esc(current) + '（不存在）</option>';
  }
  return '<div class="field"><label>所属触发事件</label>'
    + '<select data-action="set-summon-event" data-marker="' + esc(marker.id) + '">' + opts + '</select>'
    + '<span class="muted small field-hint">选一个触发事件时，两者在 2D / 3D 里用线关联；也可独立存在。</span></div>';
}

function monsterGroupHtml(ctx, marker) {
  const groups = Array.isArray(ctx.model && ctx.model.monsterGroups)
    ? ctx.model.monsterGroups : monsterGroupsOf(ctx.doc);
  const group = marker.group ? findMonsterGroup(ctx.doc, marker.group) : null;
  if (marker.summonTriggerId) {
    const gid = group ? groupLabel(group) : (marker.group || '—');
    return '<div class="field"><label>仇恨组</label><div class="muted">' + esc(gid)
      + '（归属触发召唤点自动成组）</div><span class="muted small field-hint">单只移出触发点时会退出该组；删点会整组解除。</span></div>';
  }
  let opts = '<option value="">— 不组 —</option>';
  for (const row of groups) {
    const label = groupLabel(row) + (row.triggerId ? '（触发点自动组）' : '');
    opts += '<option value="' + esc(row.id) + '"' + (row.id === marker.group ? ' selected' : '') + '>'
      + esc(label) + '</option>';
  }
  if (marker.group && !groups.some((row) => row.id === marker.group)) {
    opts += '<option value="' + esc(marker.group) + '" selected>' + esc(marker.group) + '（不存在）</option>';
  }
  return '<div class="field"><label>仇恨组</label>'
    + '<select data-action="set-monster-group" data-marker="' + esc(marker.id) + '">' + opts + '</select>'
    + '<span class="muted small field-hint">加入即同组连锁；一只怪只能在一个组。多选后可用批量“编为怪物组”。</span></div>';
}

function monsterOwnershipHtml(ctx, marker) {
  if (!isMonsterMarker(marker)) return '';
  const triggers = (ctx.model && ctx.model.markers || []).filter((row) => isTriggerSummon(row));
  const current = typeof marker.summonTriggerId === 'string' ? marker.summonTriggerId : '';
  let opts = '<option value="">— 未归属 —</option>';
  for (const row of triggers) {
    opts += '<option value="' + esc(row.id) + '"' + (row.id === current ? ' selected' : '') + '>'
      + esc(row.id + ' · ' + (row.ref || '触发召唤')) + '</option>';
  }
  if (current && !triggers.some((row) => row.id === current)) {
    opts += '<option value="' + esc(current) + '" selected>' + esc(current) + '（不存在）</option>';
  }
  return '<div class="field"><label>归属触发点</label>'
    + '<select data-action="set-monster-summon-trigger" data-marker="' + esc(marker.id) + '">' + opts + '</select>'
    + '<span class="muted small field-hint">也行：先选中怪，按 <kbd>R</kbd> 再点触发召唤点。归属后才显示「召」。</span></div>';
}

/** 扩展字段 attrs：一行一个键（键只读、校验小写）+ 值输入 + 删除；底部一行加新键值。 */
function markerAttrsHtml(marker) {
  // 右栏已有专用控件的 attrs 不再在「扩展字段」里重复出现；镜头删掉的旧三项也不显示。
  const managed = new Set(markerFieldsOf(marker.kind).filter((field) => field.attr).map((field) => field.attr));
  const hidden = new Set([...managed]);
  if (marker.kind === 'camera') for (const key of CAMERA_LEGACY_ATTRS) hidden.add(key);
  // 镜头 / 演出的旧 attrs.memo 已并入上面的「内容描述」，这里不再重复出手改行。
  const rows = markerAttrRows(marker)
    .filter((row) => !hidden.has(row.key) && !(DESCRIPTION_KINDS.includes(marker.kind) && row.key === 'memo'))
    .map((row) => '<div class="field marker-attr">'
    + '<label>' + esc(row.key) + '</label>'
    + '<input type="text" data-action="marker-attrs-set" data-key="' + esc(row.key) + '"'
    + ' value="' + esc(attrText(row.value)) + '" />'
    + '<button class="btn tiny" data-action="marker-attrs-del" data-key="' + esc(row.key) + '" title="删除这个键">删</button>'
    + '</div>').join('');
  return '<div class="marker-attrs">'
    + '<div class="muted small">扩展字段（attrs）· 键名小写；值只能是标量或标量数组（数组写 JSON，如 ["a","b"]）</div>'
    + (rows || '<div class="muted small">还没有扩展字段</div>')
    + '<div class="field marker-attr-new">'
    + '<label>＋ 键值</label>'
    + '<input type="text" class="attr-key-new" placeholder="键（小写）" />'
    + '<input type="text" class="attr-val-new" placeholder="值" />'
    + '<button class="btn tiny" data-action="marker-attrs-set">加</button>'
    + '</div></div>';
}

function triggerZonePanel(ctx, zone) {
  const areas = (ctx.model && ctx.model.areas) || [];
  const box = zoneBoxOf(zone);
  const tri = (list) => (Array.isArray(list) ? list.map(num).join(',') : '');
  const areaOpts = ['<option value="">— 未指定区域 —</option>'].concat(
    areas.map((area) => '<option value="' + esc(area.id) + '"'
      + (area.id === zone.areaId ? ' selected' : '') + '>' + esc(area.id + ' · ' + (area.name || '')) + '</option>'),
  ).join('');
  const targetLabel = { zone: '触发事件', show: '演出', audio: '音频', summon: '触发召唤点' };
  const typeOpts = (current) => TRIGGER_TARGET_TYPES.map((value) => '<option value="' + esc(value) + '"'
    + (value === current ? ' selected' : '') + '>' + esc(targetLabel[value] || value) + '</option>').join('');
  const kindOpts = (current) => TRIGGER_CONDITION_KINDS.map((value) => '<option value="' + esc(value) + '"'
    + (value === current ? ' selected' : '') + '>' + esc(value) + '</option>').join('');
  const f = (label, field, inner, hint) => '<div class="field"><label>' + esc(label) + '</label>' + inner
    + (hint ? '<span class="muted small field-hint">' + esc(hint) + '</span>' : '') + '</div>';
  const targets = Array.isArray(zone.targets) ? zone.targets : [];
  const conditions = Array.isArray(zone.conditions) ? zone.conditions : [];
  // 目标表：类型 / 指向 / 顺序（顺序 = 同一触发区内的执行次序，改它 = 移到该位并整体重编号）
  const targetRows = targets.map((target, index) => '<div class="field trigger-target" data-index="' + index + '">'
    + '<label>目标 ' + (index + 1) + '</label>'
    + '<select data-action="set-trigger-target" data-index="' + index + '" data-field="type">'
    + typeOpts(String(target && target.type || 'zone')) + '</select>'
    + '<input type="text" data-action="set-trigger-target" data-index="' + index + '" data-field="ref"'
    + ' value="' + esc(target && target.ref || '') + '" placeholder="触发事件 / 触发召唤点 / 标记 id" />'
    + '<input type="number" min="0" step="1" data-action="set-trigger-target" data-index="' + index + '"'
    + ' data-field="order" value="' + index + '" title="执行顺序（0 起）" />'
    + '<button class="btn tiny danger" data-action="remove-trigger-target" data-index="' + index + '">删除</button>'
    + '</div>').join('');
  const conditionRows = conditions.map((condition, index) => '<div class="field trigger-condition" data-index="' + index + '">'
    + '<label>条件 ' + (index + 1) + '</label>'
    + '<select data-action="set-trigger-condition" data-index="' + index + '" data-field="kind">'
    + kindOpts(String(condition && condition.kind || 'key')) + '</select>'
    + '<input type="text" data-action="set-trigger-condition" data-index="' + index + '" data-field="ref"'
    + ' value="' + esc(condition && condition.ref || '') + '" placeholder="钥匙标记 id" />'
    + '<button class="btn tiny danger" data-action="remove-trigger-condition" data-index="' + index + '">删除</button>'
    + '</div>').join('');
  return '<div class="panel">'
    + '<h3>触发事件 ' + esc(zone.id) + '</h3>'
    + '<dl class="kv">'
    + '<dt>目标</dt><dd>' + targets.length + ' 条 · 条件 ' + conditions.length + ' 条</dd>'
    + '<dt>区域</dt><dd>' + esc(zone.areaId || '—') + '</dd>'
    + '</dl>'
    + f('名称', 'name', '<input type="text" data-action="set-trigger-zone-field" data-field="name" value="'
      + esc(zone.name || '') + '" placeholder="选填；留空只显示「触发事件」" />')
    + f('体积中心（米）', 'center', '<input type="text" data-action="set-trigger-zone-field" data-field="center" value="'
      + esc(tri(box.center)) + '" placeholder="x,y,z" />', '2D / 3D 也可整体拖动')
    + f('体积尺寸（米）', 'size', '<input type="text" data-action="set-trigger-zone-field" data-field="size" value="'
      + esc(tri(box.size)) + '" placeholder="w,d,h" />', '每项 > 0；新建默认 6 × 6 × 3')
    + f('区域', 'areaId', '<select data-action="set-trigger-zone-field" data-field="areaId">' + areaOpts + '</select>')
    + f('备注', 'note', '<input type="text" data-action="set-trigger-zone-field" data-field="note" value="'
      + esc(zone.note || '') + '" />')
    + '<div class="field"><label>目标</label>'
    + '<span class="muted small field-hint">按 order 依次执行（0 起、唯一、递增）</span>'
    + (targetRows || '<div class="muted small">还没有目标 —— 这是断链，校验会报 LOGIC_ZONE_NO_TARGET</div>') + '</div>'
    + '<div class="field trigger-target-new"><label>＋ 目标</label>'
    + '<select class="trigger-target-type">' + typeOpts('zone') + '</select>'
    + '<input type="text" class="trigger-target-ref" placeholder="目标 id" />'
    + '<button class="btn tiny" data-action="trigger-target-add">加</button></div>'
    + '<div class="field"><label>条件</label>'
    + '<span class="muted small field-hint">全部满足才触发</span>'
    + (conditionRows || '<div class="muted small">没有条件 = 玩家进入即触发</div>') + '</div>'
    + '<div class="field trigger-condition-new"><label>＋ 条件</label>'
    + '<select class="trigger-condition-kind">' + kindOpts('key') + '</select>'
    + '<input type="text" class="trigger-condition-ref" placeholder="ref" />'
    + '<button class="btn tiny" data-action="trigger-condition-add">加</button></div>'
    + '<div class="row-actions"><button class="btn tiny danger" data-action="delete">删除触发事件</button></div>'
    + '<p class="panel-hint">条件：钥匙（key）。'
    + '目标四种：触发事件（链式）/ 触发召唤点 / 演出 / 音频（后两者本轮只记录，引擎侧跳过）。'
    + '顺序 0 起、唯一、递增。</p>'
    + '</div>';
}

function waterPanel(ctx, body) {
  const kind = String(body.kind || '');
  const isLine = kind === 'river' || kind === 'canal';
  const f = (label, field, inner, hint) => '<div class="field"><label>' + esc(label) + '</label>' + inner
    + (hint ? '<span class="muted small field-hint">' + esc(hint) + '</span>' : '') + '</div>';
  const widthValue = body.width != null && Number.isFinite(Number(body.width)) ? num(body.width) : '';
  const levelValue = body.level != null && Number.isFinite(Number(body.level)) ? num(body.level) : '';
  const count = isLine
    ? (Array.isArray(body.path) ? body.path.length : 0)
    : (Array.isArray(body.polygon) ? body.polygon.length : 0);
  const levelText = isLine && Array.isArray(body.path) && body.path[0] && Number.isFinite(Number(body.path[0][2]))
    ? num(body.path[0][2]) + ' m（逐点水位）'
    : '—';
  return '<div class="panel water-panel">'
    + '<h3>水域 ' + esc(body.id) + ' · ' + esc(WATER_KIND_LABEL[kind] || kind) + '</h3>'
    + '<dl class="kv">'
    + '<dt>形态</dt><dd>' + (isLine ? '折线 · ' + count + ' 个点' : '多边形 · ' + count + ' 个点') + '</dd>'
    + '<dt>' + (isLine ? '水位' : '水面标高') + '</dt><dd>' + (isLine ? esc(levelText) : esc(levelValue === '' ? '—' : levelValue + ' m')) + '</dd>'
    + '</dl>'
    + (isLine
      ? f('宽度（米）', 'width', '<input type="number" min="0.1" step="0.1" data-action="set-water-field" data-field="width" value="' + esc(widthValue) + '" />', '河 / 渠按这条宽度画带状水面')
      : f('水位（米）', 'level', '<input type="number" step="0.1" data-action="set-water-field" data-field="level" value="' + esc(levelValue) + '" />', '池 / 海的水面标高'))
    + f('备注', 'note', '<input type="text" data-action="set-water-field" data-field="note" value="' + esc(body.note || '') + '" />')
    + '<div class="row-actions"><button class="btn tiny danger" data-action="delete">删除水域</button></div>'
    + '<p class="panel-hint">河 / 渠 = 折线（≥ 2 点）；池 / 海 = 多边形（≥ 3 点）。2D 选中后拖路径手柄改点；3D 只显示。类型建成后不可改（要改就删了重画）；瀑布在相邻两点水位差 &gt; 0.5 m 处自动出现。</p>'
    + '</div>';
}

/** 巡逻路径专用编排区（encounter）：巡逻方式 + 地图选点 + 航点表 + 旧文本输入（收在次要的折叠里）。 */
function patrolEditorHtml(ctx, marker, modeSpec) {
  const markerId = String(marker.id || '');
  // 有效路线：第 1 个点固定是投放点自身（老数据没有的，显示时也补上，不改数据）。
  const path = patrolPointsWithOrigin(marker.path, marker.pos);
  const mode = normalizePatrolMode(marker.patrolMode);
  const picking = Boolean(ctx && ctx.patrolPick && ctx.patrolPick === markerId);
  const previewOn = Boolean(ctx && ctx.patrolPreview);
  const canAnimate = isAnimatablePatrol(path, mode);
  const hasWaypoints = path.length > 1;
  const total = canAnimate ? patrolRouteLength(path, mode) : 0;
  const coord = (n) => String(Math.round(Number(n) * 100) / 100);
  const rows = path.map((point, index) => {
    if (index === 0) {
      // 第 1 个点 = 投放点自身：固定，不给上移 / 下移 / 删除。
      return '<li class="patrol-waypoint origin" data-patrol-waypoint="0" data-patrol-origin="1"'
        + ' data-x="' + coord(point[0]) + '" data-y="' + coord(point[1]) + '">'
        + '<span class="patrol-waypoint-text">1 · 起点（投放点） x=' + coord(point[0]) + ', y=' + coord(point[1]) + '</span>'
        + '<span class="patrol-waypoint-btns"><span class="muted small">固定起点</span></span></li>';
    }
    const first = index === 1;
    const last = index === path.length - 1;
    return '<li class="patrol-waypoint' + (picking ? ' picking' : '') + '" data-patrol-waypoint="' + index
      + '" data-x="' + coord(point[0]) + '" data-y="' + coord(point[1]) + '">'
      + '<span class="patrol-waypoint-text">' + (index + 1) + ' · x=' + coord(point[0]) + ', y=' + coord(point[1]) + '</span>'
      + '<span class="patrol-waypoint-btns">'
      + '<button type="button" class="btn tiny" data-action="patrol-move-up" data-index="' + index
      + '" title="上移这个航点（不能移到固定起点之前）"' + (first ? ' disabled' : '') + '>上移</button>'
      + '<button type="button" class="btn tiny" data-action="patrol-move-down" data-index="' + index
      + '" title="下移这个航点"' + (last ? ' disabled' : '') + '>下移</button>'
      + '<button type="button" class="btn tiny danger" data-action="patrol-remove-point" data-index="' + index
      + '" title="删除这个航点">删除</button>'
      + '</span></li>';
  }).join('');
  const pickLabel = picking ? '完成选点' : (hasWaypoints ? '继续在地图上选点' : '在地图上选点');
  const status = canAnimate
    ? '起点 = 投放点自身 · 共 ' + path.length + ' 个点 · 路线长 ' + total.toFixed(2) + ' m（'
      + (mode === 'loop' ? '循环：末点回到起点' : '往返：到终点原路折返') + '）'
    : (hasWaypoints
      ? '起点 = 投放点自身 · 已有 ' + path.length + ' 个点 · 再落至少 1 个航点（且总长大于 0）才会播放预览'
      : '起点 = 投放点自身。点「在地图上选点」后，在 2D 画布上左键逐个追加巡逻航点。');
  return '<section class="panel patrol-panel" data-patrol-editor="' + esc(markerId) + '" data-patrol-mode="' + mode + '">'
    + '<h3>巡逻路径<span class="patrol-preview-badge' + (previewOn && canAnimate ? '' : ' hidden')
    + '">预览中</span></h3>'
    + markerFieldCtl(ctx, marker, modeSpec)
    + '<div class="row-actions patrol-actions">'
    + '<button type="button" class="btn tiny primary patrol-pick-btn' + (picking ? ' on' : '')
    + '" data-action="patrol-pick-toggle" aria-pressed="' + (picking ? 'true' : 'false')
    + '" title="点一下到 2D 地图上左键逐个追加航点（第一个点固定是投放点自身）；再点这里或按 Enter 完成">' + pickLabel + '</button>'
    + '<button type="button" class="btn tiny" data-action="patrol-undo-point" title="删掉最后一个航点（撤销上一点）"'
    + (hasWaypoints ? '' : ' disabled') + '>撤销上一点</button>'
    + '<button type="button" class="btn tiny danger" data-action="patrol-clear" title="清空全部航点（path 字段一起删掉）"'
    + (hasWaypoints ? '' : ' disabled') + '>清空路径</button>'
    + '</div>'
    + '<div class="muted small patrol-status">' + esc(status) + '</div>'
    + (picking
      ? '<div class="patrol-picking-tip">选点中：在 2D 地图上左键逐个追加航点 · <kbd>Enter</kbd> / <kbd>Esc</kbd> 完成选点</div>'
      : '')
    + '<ol class="patrol-waypoints" data-patrol-waypoints="' + esc(markerId) + '">'
    + (rows || '<li class="patrol-waypoint-empty muted small">还没有航点</li>')
    + '</ol>'
    + '<details class="patrol-manual"><summary>手动输入路线文本（旧口径）</summary>'
    + markerFieldCtl(ctx, marker, {
      key: 'path', label: '巡逻路线文本', kind: 'path',
      hint: 'x,y；x,y（至少 2 个航点，保存为数组；单点请用上面的地图选点）',
    })
    + '</details>'
    + '</section>';
}

/** 照明设施（TASK-059）：类型 / 样式 / 朝向 / 覆盖参数 / 贴墙宿主；选项全部来自照明类型表。 */
function lightFieldCtl(marker, spec) {
  const label = esc(spec.label || spec.key);
  const hint = spec.hint ? '<span class="muted small field-hint">' + esc(spec.hint) + '</span>' : '';
  const value = lightFieldValue(marker, spec.key);
  if (spec.kind === 'readonly') {
    const shown = value ? String(value) : '未吸附（吸不上不拦放置，校验报 P1）';
    return '<div class="field"><label>' + label + '</label>'
      + '<div class="muted small light-host" data-light-host="' + esc(value) + '">' + esc(shown) + '</div>'
      + hint + '</div>';
  }
  if (spec.kind === 'select') {
    let opts = '<option value="">— 未填 —</option>';
    for (const pair of spec.options || []) {
      const v = pair[0];
      const text = pair[1];
      opts += '<option value="' + esc(v) + '"' + (v === value ? ' selected' : '') + '>'
        + esc(text + '（' + v + '）') + '</option>';
    }
    return '<div class="field"><label>' + label + '</label>'
      + '<select data-action="set-light-field" data-field="' + esc(spec.key) + '">' + opts + '</select>'
      + hint + '</div>';
  }
  if (spec.kind === 'number') {
    const shown = value === '' || value == null ? '' : num(value);
    return '<div class="field"><label>' + label + '</label>'
      + '<input type="number" step="' + (spec.step == null ? 1 : spec.step) + '"'
      + (spec.min != null ? ' min="' + spec.min + '"' : '') + (spec.max != null ? ' max="' + spec.max + '"' : '')
      + (spec.placeholder ? ' placeholder="' + esc(spec.placeholder) + '"' : '')
      + ' data-action="set-light-field" data-field="' + esc(spec.key) + '"'
      + ' value="' + esc(shown) + '" />' + hint + '</div>';
  }
  return '<div class="field"><label>' + label + '</label>'
    + '<input type="text" data-action="set-light-field" data-field="' + esc(spec.key) + '"'
    + ' value="' + esc(value) + '"' + (spec.placeholder ? ' placeholder="' + esc(spec.placeholder) + '"' : '') + ' />'
    + hint + '</div>';
}

function lightFieldsHtml(marker) {
  if (!marker || marker.kind !== 'light') return '';
  const specs = lightFieldSpecs(marker);
  if (!specs.length) return '';
  const hasHost = specs.some((spec) => spec.key === 'host');
  const snap = hasHost
    ? '<div class="row-actions"><button type="button" class="btn tiny" data-action="light-snap"'
      + ' title="按最近可挂墙面重新吸附（复用门窗吸附口径）；吸不上只清空贴墙信息，不拦放置">吸附到墙</button></div>'
    : '';
  return '<div class="light-fields">'
    + '<div class="muted small">照明设施（类型 / 样式来自照明类型表；覆盖参数留空 = 用类型表默认）</div>'
    + specs.map((spec) => lightFieldCtl(marker, spec)).join('')
    + snap + '</div>';
}

/** 白盒「概念图」选中后的只读预览：大图 + 关键词 + 出图说明（文字来自气泡图，只读）。 */
function conceptReadonlyHtml(ctx, marker) {
  const spec = conceptMarkerSpec(marker);
  const bubble = (ctx && ctx.model && ctx.model.bubble) || { nodes: [] };
  const node = (Array.isArray(bubble.nodes) ? bubble.nodes : []).find((n) => n && String(n.id) === spec.bubbleId) || null;
  const concept = node ? conceptOfNode(node) : null;
  const data = concept && concept.image ? (ctx.conceptImages || {})[concept.image] : null;
  let media;
  if (!node || !concept || !concept.image) {
    media = '<div class="concept-missing">' + esc(CONCEPT_MISSING_TEXT) + '</div>';
  } else if (data && data.dataUrl) {
    media = '<img class="concept-big" src="' + data.dataUrl + '" alt="概念图" />';
  } else if (data && data.error) {
    media = '<div class="concept-missing">图片读取失败：' + esc(data.error) + '</div>';
  } else {
    media = '<div class="muted small">图片读取中…</div>';
  }
  const keywordText = concept && concept.keywords.length ? concept.keywords.join('、') : CONCEPT_PLACEHOLDER_NOTE;
  const noteResult = concept && concept.request.trim()
    ? '<div class="concept-note"><b>自定义出图要求</b><div>' + esc(concept.request) + '</div></div>' : '';
  const summaryResult = concept && concept.summary.trim()
    ? '<div class="concept-note"><b>设计摘要</b><div>' + esc(concept.summary) + '</div></div>' : '';
  return '<div class="concept-readonly">'
    + '<div class="concept-readonly-title">引用的概念图 · ' + esc(node ? (node.label || node.id) : '（气泡已删除）') + '</div>'
    + media
    + '<dl class="kv"><dt>关键词</dt><dd>' + esc(keywordText) + '</dd></dl>'
    + noteResult + summaryResult
    + '<div class="muted small">以上文字来自气泡图，这里只读；要改请回气泡图。</div>'
    + '</div>';
}

function markerPanel(ctx, marker) {
  const st = markerStyle(marker.kind);
  const issues = issuesFor(ctx, marker);
  let fields = markerFieldsOf(marker.kind).filter((spec) => {
    if (!spec.when) return true;
    const current = marker[spec.when.key] || 'repeatable';
    return current === spec.when.value;
  });
  const isSummon = marker.kind === 'encounter' && isTriggerSummon(marker);
  const isMonster = isMonsterMarker(marker);
  if (marker.kind === 'encounter') {
    if (isSummon) {
      fields = fields.filter((spec) => spec.key === 'tier' || spec.key === 'ref')
        .map((spec) => (spec.key === 'ref' ? { ...spec, label: '名称' } : spec));
    } else {
      // 六档投放点：档位 / 攻击方式 / 主动被动 / 体型只读（由怪物设计决定），名称 / 引用也不在这里手改。
      const roKeys = ['tier', 'attackType', 'activePassive', 'bodySize', 'ref', 'summonMethod', 'abilityLockNote'];
      fields = fields.filter((spec) => !roKeys.includes(spec.key));
    }
  }
  const isConcept = marker.kind === 'concept';
  const hasDescription = DESCRIPTION_KINDS.includes(marker.kind);
  const descText = hasDescription ? markerDescriptionOf(marker) : '';
  const bubble = (ctx.model && ctx.model.bubble) || { nodes: [] };
  const conceptNode = isConcept ? ((bubble.nodes || []).find((n) => n && String(n.id) === conceptMarkerSpec(marker).bubbleId) || null) : null;
  // 未注册 kind：只出位置与 attrs，不给 kind 下拉、也不改语义字段（§6-6）。
  // TASK-047：device 的语义键在 attrs（dtype / motion），字段表为空但有专用控件，所以按 kind 注册表判定。
  const registered = MARKER_KINDS.includes(marker.kind);
  // encounter：path / patrolMode 不各画一行，改在「巡逻路径」专用区里（同一个字段、同一个 set-marker-field）。
  const isEncounter = marker.kind === 'encounter';
  const modeSpec = fields.find((spec) => spec.key === 'patrolMode') || null;
  const fieldHtml = fields.map((spec) => {
    if (isEncounter && (spec.key === 'path' || spec.key === 'patrolMode')) {
      return spec.key === 'path' ? patrolEditorHtml(ctx, marker, modeSpec) : '';
    }
    return markerFieldCtl(ctx, marker, spec);
  }).join('');
  const summonHtml = isSummon
    ? summonMethodHtml(ctx, marker) + summonEventSelectHtml(ctx, marker)
    : '';
  const monsterHtml = isMonster
    ? monsterOwnershipHtml(ctx, marker) + monsterGroupHtml(ctx, marker)
    : '';
  // 六档投放点的只读设计字段 + 能力锁说明（可覆盖）+ 转为触发召唤点（第七个创建选项）。
  const monsterReadonlyBlock = isMonster
    ? '<div class="monster-ro-block"><div class="muted small">以下 4 项由怪物设计决定（只读）；要改请到「内容设计 → 怪物设计」</div>'
      + monsterReadonlyFieldsHtml(ctx.doc, marker, { variant: 'side' })
      + monsterAbilityNoteHtml(ctx.doc, marker, 'side') + '</div>'
    : '';
  const noteHtml = registered && !hasDescription
    ? '<div class="field"><label>备注</label>'
      + '<input type="text" data-action="set-marker-field" data-field="note"'
      + ' value="' + esc(marker.note || '') + '" /></div>'
    : '';
  const descHtml = hasDescription
    ? '<div class="field"><label>内容描述</label>'
      + '<textarea rows="2" data-action="set-marker-description" data-field="description"'
      + ' placeholder="写这段镜头 / 演出要做什么">' + esc(descText) + '</textarea>'
      + '<span class="muted small field-hint">原来的两处备注已合并在这里；旧内容保留显示。</span></div>'
    : '';
  return '<div class="panel">'
    + '<h3>标记 ' + esc(marker.id) + '</h3>'
    + '<dl class="kv">'
    + '<dt>类型</dt><dd><i class="swatch" style="background:' + st.color + '"></i>'
    + esc(MARKER_KIND_LABEL[marker.kind] || marker.kind) + '</dd>'
    + '<dt>区域</dt><dd>' + esc(marker.areaId || '—') + '</dd>'
    + '<dt>名称</dt><dd>' + esc(isConcept ? ((conceptNode && conceptNode.label) || '—') : (marker.ref || '—')) + '</dd>'
    + '</dl>'
    + (registered ? '' : '<p class="panel-hint">未注册内容类型：只能改位置与扩展字段（键值）。</p>')
    + (isConcept ? conceptReadonlyHtml(ctx, marker) : '')
    + monsterReadonlyBlock
    + fieldHtml
    + summonHtml
    + monsterHtml
    + monsterToTriggerHtml(marker, 'side')
    + lightFieldsHtml(marker)
    + descHtml
    + noteHtml
    + foldBlock(ctx, { key: 'marker.detail', title: '明细', badge: foldBadge(ctx, [marker.id]) },
      '<dl class="kv">'
      + (marker.tier ? '<dt>' + (isSummon ? '类型' : '档位') + '</dt><dd>'
        + esc(isSummon ? '触发召唤' : marker.tier) + '</dd>' : '')
      + (marker.role ? '<dt>定位</dt><dd>' + esc(marker.role) + '</dd>' : '')
      + (marker.ctype ? '<dt>玩法机关</dt><dd>' + esc(marker.ctype) + ' / ' + esc(marker.stage || '—') + '</dd>' : '')
      + (isMonster ? '<dt>体型</dt><dd>' + esc(bodySizeNameOf(marker.bodySize)) + '</dd>' : '')
      + (isMonster && activePassiveLabel(marker.activePassiveEffective) ? '<dt>主动 / 被动</dt><dd>' + esc(activePassiveLabel(marker.activePassiveEffective)) + '</dd>' : '')
      + '<dt>' + (hasDescription ? '内容描述' : '备注') + '</dt><dd>' + esc((hasDescription ? descText : marker.note) || '—') + '</dd>'
      + '</dl>')
    + (isConcept ? '' : markerAttrsHtml(marker))
    + '</div>'
    + posForm(marker.pos)
    + issuePanel(issues);
}

function aabbForm(aabb, type) {
  const labels = ['x 最小', 'x 最大', 'y 最小', 'y 最大', 'z 最小', 'z 最大'];
  return `<div class="panel">
    <h3>包围盒（米）</h3>
    <div class="grid-2">
      ${aabb.map((v, i) => `<div class="field"><label>${labels[i]}</label>
        <input type="number" step="0.05" data-action="set-aabb" data-type="${type}" data-axis="${i}" value="${num(v)}" /></div>`).join('')}
    </div>
  </div>`;
}

function posForm(pos) {
  const labels = ['x', 'y', 'z'];
  return `<div class="panel">
    <h3>位置（米）</h3>
    ${pos.map((v, i) => `<div class="field"><label>${labels[i]}</label>
      <input type="number" step="0.1" data-action="set-pos" data-axis="${i}" value="${num(v)}" /></div>`).join('')}
  </div>`;
}

function issuePanel(issues) {
  if (!issues.length) {
    return '<div class="panel"><h3>本对象的校验</h3><div class="muted small">没有问题</div></div>';
  }
  return `<div class="panel"><h3>本对象的校验（${issues.length}）</h3>${issues.map(issueRow).join('')}</div>`;
}

/** 多选批量卡片（PLAN §10.3.4）：只给动作，不给参数。 */
function batchPanel(ctx) {
  const selected = (ctx && Array.isArray(ctx.selected)) ? ctx.selected : [];
  const shapes = (ctx && ctx.model && ctx.model.shapes) || [];
  const doc = (ctx && ctx.doc) || {};
  const units = (() => {
    const out = [];
    const seen = new Set();
    const push = (unit) => {
      const key = `${unit.type}:${unit.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(unit);
    };
    for (const ref of selected) {
      if (!ref || !ref.id) continue;
      if (ref.type === 'shape') {
        const shape = shapes.find((item) => item.id === ref.id);
        if (shape && shape.group) { push({ type: 'group', id: shape.group }); continue; }
        push({ type: 'shape', id: ref.id });
        continue;
      }
      push({ type: ref.type, id: ref.id });
    }
    return out;
  })();
  const counts = new Map();
  for (const unit of units) {
    let label = '构件';
    const toolId = unit.type === 'group' ? toolIdFromGroup(unit.id) : '';
    if (toolId) {
      const tool = findTool(doc, toolId);
      label = tool ? toolLabel(tool.type) : '工具';
    } else if (unit.type === 'marker') label = '标记';
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const kinds = [...counts.entries()].map(([name, n]) => `${name} ${n}`).join(' · ');
  const selectedMarkers = selected.filter((ref) => ref && ref.type === 'marker')
    .map((ref) => (doc.birdseye && Array.isArray(doc.birdseye.markers) ? doc.birdseye.markers : [])
      .find((marker) => marker && marker.id === ref.id) || null)
    .filter(Boolean);
  const allMonsters = selected.length > 0 && selectedMarkers.length === selected.length
    && selectedMarkers.every((marker) => isMonsterMarker(marker));
  const monsterBatch = allMonsters
    ? '<div class="panel-hint">已选 ' + selectedMarkers.length + ' 只怪物。'
      + '<div class="row-actions">'
      + '<button class="btn tiny" data-action="monster-group-new" title="新建一个怪物组并放入选中的怪物">编为怪物组</button>'
      + '</div>'
      + '<div class="field"><label>加入编号组</label><select data-action="monster-group-join">'
      + '<option value="">— 选择编号组 —</option>'
      + monsterGroupsOf(doc).map((group) => '<option value="' + esc(group.id) + '">'
        + esc(groupLabel(group) + (group.triggerId ? '（触发点自动组）' : '')) + '</option>').join('')
      + '</select></div></div>'
    : '';
  return `<div class="panel">
    <h3>多选 · ${esc(String(selected.length))} 件</h3>
    <div class="batch-summary">${esc(kinds || '—')}</div>
    <div class="row-actions">
      <button class="btn tiny" data-action="duplicate" title="Ctrl+D：复制选中的每一件">复制</button>
      <button class="btn tiny danger" data-action="delete" title="Delete：删掉选中的每一件">删除</button>
      <button class="btn tiny" data-action="batch-group" title="成组：把选中的东西当一件用（只影响编辑，不进引擎）">成组</button>
    </div>
    <div class="row-actions">
      <button class="btn tiny" data-action="mirror-x" title="就地沿 X 翻面（门窗换到另一侧）">镜像 X</button>
      <button class="btn tiny" data-action="mirror-y" title="就地沿 Y 翻面（门窗换到另一侧）">镜像 Y</button>
      <button class="btn tiny" data-action="mirror-copy-x" title="贴选区外沿复制一份镜像到外侧">镜像复制 X</button>
      <button class="btn tiny" data-action="array-tools" title="按数量 / 间距复制多份">阵列…</button>
    </div>
    <p class="panel-hint">拖动任一件 = 整组一起移动；<kbd>Ctrl</kbd> / <kbd>Shift</kbd> 点击加减；<kbd>Ctrl+A</kbd> 全选本层；<kbd>Esc</kbd> 清空。<br/>多选只给批量动作：改尺寸 / 改参数请单选（按选中的最后一件是焦点）。</p>
    ${monsterBatch}
  </div>`;
}

/** 用户编组卡片（PLAN §10.3.5）：组名可改、成员按类别计数、复制 / 删除 / 解散。 */
function userGroupPanel(ctx, group) {
  if (!group) return '<div class="panel"><h3>编组</h3><div class="muted small">这个组已经不在了。</div></div>';
  const doc = (ctx && ctx.doc) || {};
  const counts = new Map();
  for (const member of group.members || []) {
    let label = '构件';
    const toolId = member.type === 'group' ? toolIdFromGroup(member.id) : '';
    if (toolId) {
      const tool = findTool(doc, toolId);
      label = tool ? toolLabel(tool.type) : '工具';
    } else if (member.type === 'marker') label = '标记';
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const kinds = [...counts.entries()].map(([name, n]) => `${name} ${n}`).join(' · ');
  return `<div class="panel">
    <h3>编组</h3>
    <div class="field"><label>组名</label>
      <input type="text" class="input" data-action="ugroup-name" value="${esc(group.name)}" title="改完回车 / 失焦即保存（可撤销）"/>
    </div>
    <div class="muted small">${esc(kinds || '—')} · 点成员任一件 = 选中整组；双击 = 进组单选（<kbd>Esc</kbd> 回整组）</div>
    <div class="row-actions">
      <button class="btn tiny" data-action="duplicate">复制</button>
      <button class="btn tiny danger" data-action="delete">删除</button>
      <button class="btn tiny" data-action="ugroup-dissolve">解散组</button>
    </div>
    <p class="panel-hint">编组只影响工作台里的选中 / 拖动 / 删除：<b>不进构建包、不进 UE</b>（引擎里仍是一堆方块）。</p>
  </div>`;
}

// ---------------------------------------------------------------------------
// 关卡引导（体验层）：一条「引导目的」的属性卡 + 选中元素右栏的反查「引导关联」。
// ---------------------------------------------------------------------------

/** 关联元素的显示名：内容标记 / 构件 / 水域；找不到就标「已不在」。 */
function guideLinkLabel(doc, link) {
  if (!link) return '';
  const id = String(link.id || '');
  if (link.type === 'marker') {
    const list = (((doc || {}).birdseye || {}).markers || []);
    const hit = list.find((item) => item && item.id === id) || null;
    if (!hit) return `标记 ${id}（已不在）`;
    const kindLabel = MARKER_KIND_LABEL[hit.kind] || hit.kind || '标记';
    const ref = typeof hit.ref === 'string' ? hit.ref.trim() : '';
    return `${kindLabel}${ref ? ' · ' + ref : ''} ${id}`;
  }
  if (link.type === 'shape') {
    const list = (((doc || {}).birdseye || {}).shapes || []);
    const hit = list.find((item) => item && item.id === id) || null;
    if (!hit) return `构件 ${id}（已不在）`;
    const kindLabel = KIND_LABEL[hit.kind] || hit.kind || '构件';
    return `${kindLabel} ${id}`;
  }
  if (link.type === 'water') {
    const list = (doc && Array.isArray(doc.waterBodies)) ? doc.waterBodies : [];
    const hit = list.find((item) => item && item.id === id) || null;
    if (!hit) return `水域 ${id}（已不在）`;
    return `水域 ${WATER_KIND_LABEL[hit.kind] || hit.kind || ''} ${id}`.trim();
  }
  return `${link.type || '?'} ${id}`;
}

function guideCategoryOptionsHtml(doc, selected) {
  return guideCategoriesOf(doc)
    .map((cat) => `<option value="${esc(cat.id)}"${cat.id === selected ? ' selected' : ''}>${esc(cat.name)}</option>`)
    .join('');
}

/** 引导卡里的子节点显示名：引用型用 guideLinkLabel；独立节点显示它自己的文字（空则「（空文字）」）。 */
function guideChildName(doc, child) {
  if (!child) return '';
  const ref = child.ref && typeof child.ref === 'object' ? child.ref : null;
  if (ref) return guideLinkLabel(doc, ref);
  const text = String(child.text || '').trim();
  return text || '（空文字）';
}

/** 引导卡里的「挂路线节点」区：当前绑定 + 选节点 / 解除绑定；未绑定只提示、不拦。 */
function guideBindingHtml(ctx, guide) {
  const doc = ctx.doc || {};
  const id = String(guide.id || '');
  const picked = Boolean(ctx.guideNodePick && ctx.guideNodePick === id);
  const binding = guideRouteBindingOf(guide);
  const node = binding ? findRouteNode(doc, binding.nodeId) : null;
  const bound = Boolean(node);
  let line = '<span class="muted">未绑定路线节点（只提示，不拦）</span>';
  if (bound) {
    const label = String(node.name || '') || String(node.id || '');
    line = `<span class="guide-binding-text" data-guide-binding="${esc(String(node.id))}">${esc(label)}</span>
      <button class="btn tiny ghost" type="button" data-action="guide-unbind-route" data-id="${esc(id)}" title="解除绑定（只提示，不拦保存）">解除绑定</button>`;
  }
  return `<div class="guide-binding-block">
      <div class="tool-sub">挂路线节点</div>
      <div class="guide-binding-line">${line}</div>
      <div class="row-actions">
        <button class="btn tiny guide-node-pick-btn${picked ? ' on' : ''}" type="button" data-action="guide-node-pick-toggle"
          data-id="${esc(id)}" aria-pressed="${picked ? 'true' : 'false'}"
          title="在地图上点一个路线节点，就把这条引导挂到它上面">${picked ? '完成选节点' : '在地图上选节点'}</button>
      </div>
      ${picked ? '<div class="guide-picking-tip">选节点中：在 2D 地图上左键点一个路线节点（点空白处不做任何事）· <kbd>Enter</kbd> / <kbd>Esc</kbd> 结束</div>' : ''}
    </div>`;
}

/** 选中一条引导目的时的右栏属性卡：基本字段 + 挂路线节点 + 子节点逐行编辑（引用型 / 独立节点）。 */
function guidePanel(ctx, guide) {
  const doc = ctx.doc || {};
  const id = String(guide.id || '');
  const children = Array.isArray(guide.children) ? guide.children : guideChildrenOf(guide);
  const verdict = guideVerdictOf(guide);
  const devStatus = guideDevStatusOf(guide);
  const problems = Array.isArray(guide.problems) ? guide.problems : [];
  const childPicking = Boolean(ctx.guideChildPick && ctx.guideChildPick === id);
  const verdictOptions = GUIDE_VERDICTS
    .map((row) => `<option value="${esc(row.value)}"${row.value === verdict ? ' selected' : ''}>${esc(row.label)}</option>`)
    .join('');
  const devOptions = GUIDE_DEV_STATUSES
    .map((row) => `<option value="${esc(row.value)}"${row.value === devStatus ? ' selected' : ''}>${esc(row.label)}</option>`)
    .join('');
  const childRows = children.map((child, index) => {
    const ref = child && child.ref && typeof child.ref === 'object' ? child.ref : null;
    const name = guideChildName(doc, child);
    const missing = Boolean(ref && !guideLinkExists(doc, ref));
    const roleOptions = GUIDE_ROLES
      .map((row) => `<option value="${esc(row.value)}"${row.value === (child && child.role) ? ' selected' : ''}>${esc(row.label)}</option>`)
      .join('');
    return `<div class="guide-child-row${missing ? ' is-missing' : ''}" data-guide-child="${index}">
      <div class="guide-child-what" title="${esc(name)}">${esc(name)}</div>
      <select class="guide-child-role" data-action="guide-child-role" data-id="${esc(id)}" data-index="${index}"
        aria-label="「${esc(name)}」在这条引导里的角色">${roleOptions}</select>
      <input class="guide-child-text" type="text" data-action="guide-child-text" data-id="${esc(id)}" data-index="${index}"
        value="${esc(child && child.text ? child.text : '')}" placeholder="${ref ? '文字（可空）' : '写一句文字'}" autocomplete="off"/>
      <button class="btn tiny ghost" type="button" data-action="guide-child-jump" data-id="${esc(id)}" data-index="${index}"
        title="${ref ? '跳到这个被引用的对象并选中它' : '跳到 3D 并聚焦这个子节点'}">跳转</button>
      <button class="btn tiny ghost" type="button" data-action="guide-child-remove" data-id="${esc(id)}" data-index="${index}"
        title="移除这个子节点">移除</button>
    </div>`;
  }).join('');
  return `<div class="panel guide-panel" data-guide-id="${esc(id)}">
    <h3>引导目的 <span class="muted small">${esc(id)}</span>
      <button class="btn tiny" type="button" data-action="guide-jump" data-id="${esc(id)}"
        title="跳到 3D 并聚焦这条引导（引导点 + 子节点 + 绑定节点）">跳转</button></h3>
    <div class="field"><label for="guide-name">名称</label>
      <input id="guide-name" type="text" data-action="guide-field" data-field="name" data-id="${esc(id)}"
        value="${esc(guide.name || '')}" placeholder="给这条引导起个名" autocomplete="off"/></div>
    <div class="field"><label>目的分类</label>
      <select data-action="guide-field" data-field="category" data-id="${esc(id)}" aria-label="目的分类">
        <option value="">（未选目的分类）</option>${guideCategoryOptionsHtml(doc, guide.category)}
      </select></div>
    <div class="field"><label>意图</label>
      <textarea rows="2" data-action="guide-field" data-field="intent" data-id="${esc(id)}"
        placeholder="要让玩家看到什么 / 做什么">${esc(guide.intent || '')}</textarea></div>
    <div class="field"><label>有效性</label>
      <select data-action="guide-verdict" data-id="${esc(id)}" aria-label="有效性结论">${verdictOptions}</select></div>
    <div class="field"><label>理由</label>
      <input type="text" data-action="guide-verdict-note" data-id="${esc(id)}"
        value="${esc(guide.verdictNote || '')}" placeholder="无效必须写一句理由" autocomplete="off"/></div>
    <div class="field"><label>完成度</label>
      <select data-action="guide-devstatus" data-id="${esc(id)}" aria-label="完成度">${devOptions}</select></div>
    ${devStatus === GUIDE_DEV_STATUS_DOING ? `<div class="field"><label>制作备注</label>
      <input type="text" data-action="guide-devnote" data-id="${esc(id)}" value="${esc(guide.devNote || '')}"
        placeholder="写点备注（可选）" autocomplete="off"/></div>` : ''}
    <div class="field"><label>备注</label>
      <textarea rows="2" data-action="guide-field" data-field="note" data-id="${esc(id)}"
        placeholder="其它想记的（可空）">${esc(guide.note || '')}</textarea></div>
    ${guideBindingHtml(ctx, guide)}
    <div class="guide-links-block">
      <div class="tool-sub">实现方式（${children.length}）</div>
      ${children.length ? childRows : '<div class="muted small">还没有子节点：点「＋ 独立节点」在 2D 地图上放一个点，或到画布上选中一个内容标记 / 构件 / 水域，在它右栏的「引导关联」里加进来。</div>'}
      <div class="row-actions">
        <button class="btn tiny guide-child-add-btn${childPicking ? ' on' : ''}" type="button" data-action="guide-child-add-point"
          data-id="${esc(id)}" aria-pressed="${childPicking ? 'true' : 'false'}"
          title="在 2D 地图上点一下放一个独立节点（点一下加一个；Enter / Esc 结束）">${childPicking ? '完成添加' : '＋ 独立节点'}</button>
      </div>
      ${childPicking ? '<div class="guide-picking-tip">加独立节点中：在 2D 地图上左键点一下放一个（吸附到对象点 / 网格，Shift 临时关吸附）· <kbd>Enter</kbd> / <kbd>Esc</kbd> 结束</div>' : ''}
    </div>
    ${problems.length ? `<div class="guide-problems"><b>⚠ 还有缺项</b><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
    <div class="row-actions">
      <button class="btn tiny danger" type="button" data-action="delete">删除这条引导</button>
    </div>
    <p class="panel-hint">拖地图上的圆点可改引导落点；选中引导时可拖独立子节点的小点改落点（引用型跟着被引用对象走，不能拖）。改意图 / 分类 / 子节点 / 角色 / 挂路线节点后，有效性会自己退回「待检查」。</p>
  </div>`;
}

/** 选中一个可关联元素（标记 / 构件 / 水域）时，右栏底部的反查「引导关联」。 */
function guideRefsPanel(ctx) {
  const sel = ctx.selection;
  if (!sel || !['marker', 'shape', 'water'].includes(sel.type)) return '';
  const doc = ctx.doc || {};
  const refs = guidesReferencing(doc, { type: sel.type, id: sel.id });
  const all = (ctx.model && ctx.model.guides) || [];
  const rows = refs.map((row) => `<button class="guide-ref-row" type="button" data-action="guide-jump"
      data-id="${esc(row.guideId)}" title="跳到这条引导目的">
      <span class="guide-ref-name">${esc(row.name)}</span>
      <span class="guide-ref-role">${esc(row.roleLabel)}</span>
    </button>`).join('');
  const pick = all.length
    ? `<div class="field"><label>加入引导</label>
        <select data-action="guide-attach-pick" aria-label="把这个元素加入哪条引导目的">
          <option value="">（选一条引导目的…）</option>
          ${all.map((guide) => `<option value="${esc(guide.id)}">${esc(guideDisplayName(guide))}</option>`).join('')}
        </select></div>`
    : '';
  return `<div class="panel guide-refs-panel">
    <h3>引导关联</h3>
    <p class="panel-hint">这个元素被哪些引导目的引用为子节点（只引用、不管理）：</p>
    ${rows || '<div class="muted small">还没有被任何引导目的关联。</div>'}
    ${pick}
  </div>`;
}

/** 右栏「中期目标」属性卡（2026-12-30 用户定稿）：描述只读（去左上角改）、位置、名下短期目标（引导项）、解除 / 删除。 */
function goalMidPanel(ctx, mid) {
  const doc = ctx.doc || {};
  const id = String(mid.id || '');
  const no = midGoalDisplayNo(doc, id);
  const text = midGoalText(mid);
  const pos = midGoalPos(mid);
  const outside = pos ? goalPosOutside(doc, pos) : false;
  const guides = guidesForMidGoal(doc, id);
  const coord = (v) => String(Math.round(Number(v) * 100) / 100);
  const rows = guides.map((guide) => {
    const gid = String(guide.id || '');
    const cat = findGuideCategory(doc, guide.category);
    const verdict = guideVerdictOf(guide);
    const catText = cat ? String(cat.name || cat.id) : '未分类';
    return `<div class="p-short" data-goal-guide="${esc(gid)}">
      <div class="p-short-top">
        <i class="gdot"></i><span class="sname">${esc(guideDisplayName(guide))}</span>
        <span class="stag">${esc(catText)} · ${esc(GUIDE_VERDICT_LABEL[verdict] || verdict)}</span>
        <button type="button" class="unlink" data-action="goal-unlink" data-id="${esc(gid)}"
          title="只解除这条引导项与当前中期目标的关联，不删除引导项">解除关联</button>
      </div>
      <div class="p-intent">意图：${esc(String(guide.intent || '').trim() || '（还没写意图）')}</div>
    </div>`;
  }).join('');
  return `<section class="panel goal-mid-panel" data-goal-mid="${esc(id)}">
    <div class="p-title"><span class="star">✦</span>中期目标 ${esc(no)}
      <span class="p-chip">${outside ? '地图外' : '待补'}</span></div>
    <div class="p-fieldlabel">中期描述 · 一段可换行的文字</div>
    <div class="p-textbox">${text.trim() ? esc(text) : '<span class="muted">（还没写文字）到左上角队列里点 ✎ 或双击这条中期目标来写。</span>'}</div>
    <div class="p-note">改文字请到左上角队列里点 ✎ 或双击；这里只读。</div>
    <div class="p-fieldlabel">位置</div>
    <div class="p-pos">${pos
      ? `<code>x ${coord(pos[0])} · y ${coord(pos[1])} · z ${coord(pos[2])}</code>　·　${outside ? '整张地图之外' : '<span class="goal-bad">在地图内，请拖到地图外</span>'}`
      : '<span class="goal-bad">（还没放位置）</span>'}${pos ? '<br>挪位置：在 2D / 3D 里直接按住这个点拖动。' : ''}</div>
    <div class="p-div"></div>
    <div class="p-sub">短期目标（${guides.length}）<small>= 挂在名下的引导项</small></div>
    ${rows || '<div class="goal-panel-empty">名下还没有引导项。选中这条中期目标后按 R，再点一个引导项。</div>'}
    <div class="p-hintbox"><kbd>R</kbd> 选中中期目标后按 R，再点一个引导项，就把它挂到这条中期目标下。一个引导项同时只属于一条；挂到别处会直接改挂并提示。挂上 / 解绑会把引导项退回「待检查」。</div>
    <button type="button" class="p-delete" data-action="goal-delete" data-id="${esc(id)}">删除中期目标</button>
    <div class="p-delete-note">删除时名下的引导项保留，只解除关联并提示。</div>
  </section>`;
}

/**
 * 可交互门的属性面板（选中洞口那处「机关_门01」落点时出）：只有两行可改 —— 门宽 / 门高（米），
 * 值写进落点 params（厘米）；外加一行灰字说明（2026-12-31 批次②b 照效果图收成一行：
 * 默认「这是一扇能开的门，引擎里会生成 机关_门01」，单独调整过就换成「已单独调整：…」）。
 * 开门角度 / 开关耗时 / 交互半径等行为参数不在这里（按项目口径只在「逐区投放」的落点条目里填）。装饰门的面板不变。
 */
function mechDoorPanel(ctx, tool, placement) {
  const row = (label, field, value) => `<div class="field"><label>${esc(label)}</label>
      <input type="number" step="0.02" data-action="mech-door-size" data-tool="${esc(tool.id)}" data-field="${esc(field)}" value="${num(value)}" />
    </div>`;
  const sizeHint = tool.sizeOverride
    ? '已单独调整：这扇门不再跟随关卡 3C 的通用门尺寸'
    : '这是一扇能开的门，引擎里会生成 机关_门01';
  const issues = issuesFor(ctx, { type: 'proto', id: placement.id });
  return `<div class="panel">
    <h3>可交互门</h3>
    ${row('门宽（米）', 'width', tool.width)}
    ${row('门高（米）', 'height', tool.height)}
    <p class="muted small field-hint">${esc(sizeHint)}</p>
  </div>
  ${issuePanel(issues)}`;
}

function propsHtml(ctx) {
  const selected = Array.isArray(ctx.selected) ? ctx.selected : [];
  const sel = ctx.selection;
  // 可交互门：选中的是洞口那处落点（2D / 3D 里画的就是它），出它的门宽 / 门高两行。
  if (sel && sel.type === 'proto') {
    const placements = (((ctx.doc || {}).prototypes || {}).placements || []);
    const placement = Array.isArray(placements) ? placements.find((p) => p && p.id === sel.id) : null;
    const tool = mechDoorToolOf(ctx.doc, placement);
    if (tool) return [stagePanel(ctx), mechDoorPanel(ctx, tool, placement)].join('');
  }
  // 用户编组选中（PLAN §10.3.5）：只出组卡片（成员整组一起动，不给单件参数）。
  if (sel && sel.type === 'ugroup') {
    return [stagePanel(ctx), userGroupPanel(ctx, groupById(ctx.doc, sel.id))].join('');
  }
  // 多选（PLAN §10.3.4 / Q2-A）：只给批量动作，不合并编辑参数（混选时没有一致语义）。
  if (selected.length > 1) return [stagePanel(ctx), batchPanel(ctx)].join('');
  const parts = [stagePanel(ctx)];
  const entity = sel
    ? (sel.type === 'area' ? ctx.model.areas.find((a) => a.id === sel.id)
      : sel.type === 'shape' ? ctx.model.shapes.find((s) => s.id === sel.id)
          : sel.type === 'trigger-zone' ? ((ctx.model.triggerZones || []).find((z) => z.id === sel.id) || null)
              : sel.type === 'water' ? ((ctx.model.waterBodies || []).find((w) => w.id === sel.id) || null)
                : sel.type === 'guide' ? ((ctx.model.guides || []).find((g) => g.id === sel.id) || null)
                  : sel.type === 'route-node' ? ((ctx.model.routeNodes || []).find((n) => n.id === sel.id) || null)
                    : sel.type === 'route-edge' ? ((ctx.model.routeEdges || []).find((e) => e.id === sel.id) || null)
                      : sel.type === 'goal-mid' ? findMidGoal(ctx.doc, sel.id)
                        : ctx.model.markers.find((m) => m.id === sel.id))
    : null;
  // 选中驱动分区：选中的对象优先（编辑时不用往下滚）。
  const hasSelection = Boolean(sel && entity);
  if (hasSelection) {
    if (sel.type === 'area') parts.push(areaPanel(ctx, entity));
    if (sel.type === 'shape') {
      if (entity.tool) {
        // 新工具：整组参数卡片（AABB 在里面），不再显示单个派生构件的类型 / 朝向。
        const group = ((ctx.model.groups || []).find((item) => item.id === entity.group)) || null;
        parts.push(toolPanel(ctx, (ctx.model.tools || []).find((item) => item.id === entity.tool) || null, group, entity));
      } else {
        // 旧整体控件先生成组卡片，再是选中单件的属性（单件类型 / 朝向 / 包围盒在组里禁用）。
        if (entity.group) parts.push(groupPanel(ctx, entity));
        parts.push(shapePanel(ctx, entity));
      }
    }
    if (sel.type === 'marker') parts.push(markerPanel(ctx, entity));
    if (sel.type === 'trigger-zone') parts.push(triggerZonePanel(ctx, entity));
    // 水域编辑面板隐藏；水域仍可在 2D / 3D 里只读预览（选中不再给编辑面板）。
    if (sel.type === 'guide') parts.push(guidePanel(ctx, entity));
    if (sel.type === 'route-node') parts.push(routeNodePanel(ctx, entity));
    if (sel.type === 'route-edge') parts.push(routeEdgePanel(ctx, entity));
    if (sel.type === 'goal-mid') parts.push(goalMidPanel(ctx, entity));
    if (sel.type !== 'goal-mid') parts.push(guideRefsPanel(ctx));
  }
  if (!hasSelection) {
    parts.push(overviewPanel(ctx));
    parts.push(contentSummaryPanel(ctx));
  }
  return parts.join('');
}

// ---------------------------------------------------------------------------
// 图例页签
// ---------------------------------------------------------------------------

function legendSection(ctx, key, title, rows, wide = false) {
  return `<div class="legend-group">
    ${foldBlock(ctx, { key: `legend.${key}`, title }, `<div class="legend-grid${wide ? ' wide' : ''}">${rows}</div>`)}
  </div>`;
}

function legendPanel(ctx) {
  const m = ctx.model;
  const shapeRows = SHAPE_KINDS.map((k) => `<span class="legend-item"><i class="swatch" style="background:${m.legend[k] || '#888'}"></i>${esc(KIND_LABEL[k] || k)}<b>${k}</b></span>`).join('');
  const phRows = PLACEHOLDER_CLASSES.map((k) => {
    const style = PLACEHOLDER_STYLE[k];
    return `<span class="legend-item"><i class="swatch ph-shape ${style.shape}" style="background:${PLACEHOLDER_COLOR[k]}"></i><span>占位·${esc(style.label)}</span><b>${esc(PH_SHAPE_LABEL[style.shape] || style.shape)} ${style.size.map(num).join('×')} m</b></span>`;
  }).join('');
  const enemyRows = Object.entries(ENEMY_TIER_COLOR)
    .map(([tier, color]) => `<span class="legend-item"><i class="swatch" style="background:${color}"></i>${esc(tier)}</span>`).join('');
  const collectRows = Object.entries(COLLECT_TIER_COLOR)
    .map(([tier, color]) => `<span class="legend-item"><i class="swatch" style="background:${color}"></i>${esc(tier)}</span>`).join('');
  const markerRows = MARKER_KINDS.map((kind) => {
    const st = markerStyle(kind);
    return `<span class="legend-item"><i class="swatch" style="background:${st.color}"></i>${esc(MARKER_KIND_LABEL[kind] || kind)}</span>`;
  }).join('');
  // 批 5（TASK-053）：演出画方块；镜头画臂；音频画实线圆。
  const batch5Hint = {
    cutscene: '紫方块 = 演出点（时长 / 可跳过）',
    camera: '薄荷绿射线 = 臂长；虚线框 = 净空',
    audio: '亮黄实线圆 = 半径（颜色按类型）',
  };
  const batch5Rows = ['cutscene', 'camera', 'audio'].map((kind) => {
    const st = markerStyle(kind);
    return `<span class="legend-item"><i class="swatch" style="background:${st.color}"></i><span>${esc(MARKER_KIND_LABEL[kind] || kind)}</span><b>${esc(batch5Hint[kind])}</b></span>`;
  }).join('');
  // 未注册类（老数据为空）：只有非空时才多一行，老工程的图例逐字不变
  const unregistered = m.unregisteredMarkers || [];
  const unregisteredRows = unregistered
    .map((item) => `<span class="legend-item"><i class="swatch ph-shape box" style="background:${colorOf(OTHER_CLASS)}"></i><span>未注册 · ${esc(item.kind)}</span><b>${esc(item.id)}</b></span>`)
    .join('');
  return `<div class="panel">
    <h3>图例</h3>
    <p class="panel-hint">颜色与尺寸唯一来源 <code>model.js</code>，与 <code>build_package.py</code> 逐项对账（测试会跑 python 比对）。</p>
    ${legendSection(ctx, 'shapes', `构件（${SHAPE_KINDS.length} 种）`, shapeRows)}
    ${legendSection(ctx, 'placeholder', '三类占位（与引擎同一套体块）', phRows, true)}
    ${legendSection(ctx, 'enemy', '敌人六档', enemyRows)}
    ${legendSection(ctx, 'collect', '收集四档', collectRows)}
    ${legendSection(ctx, 'marker', `标记（${MARKER_KINDS.length} 种）`, markerRows)}
    ${legendSection(ctx, 'batch5', '批 5：演出 / 镜头 / 音频', batch5Rows, true)}
    ${unregistered.length ? legendSection(ctx, 'unregistered', `未注册类（other ${unregistered.length} 个）`, unregisteredRows) : ''}
  </div>`;
}

// ---------------------------------------------------------------------------
// 构建页签：检查 → 备份 → 生成 → 回读
// ---------------------------------------------------------------------------

/** 四步流水线的状态：todo / active / done / fail，全从 ueState 派生。 */
export function buildSteps(ctx) {
  const ue = (ctx && ctx.ue) || {};
  const entry = ue.entry || null;
  const report = ue.report || {};
  const running = Boolean(ue.running);
  const kind = ue.kind || '';
  const items = entry && Array.isArray(entry.items) ? entry.items : [];
  const backups = Array.isArray(report.backups) ? report.backups : [];
  const lastBackup = backups.length ? backups[backups.length - 1] : null;
  const build = report.build || null;
  const smoke = report.smoke || null;
  const geometry = report.geometry || null;
  const failed = (ue.pipeline && ue.pipeline.failed) || '';
  /** 单步状态：跑过 = done；正在跑 = active；这一步失败过 = fail；否则 todo。 */
  const stateOf = (key, done, bad) => {
    if (running && kind === key) return 'active';
    if (bad || failed === key) return 'fail';
    return done ? 'done' : 'todo';
  };

  const check = {
    key: 'check',
    label: '检查',
    state: entry ? (entry.ready ? 'done' : 'fail') : 'todo',
    detail: entry ? `${items.filter((i) => i.ok).length}/${items.length} 项通过` : '还没检查',
  };
  const backup = {
    key: 'backup',
    label: '备份',
    state: stateOf('backup', Boolean(lastBackup), false),
    detail: lastBackup
      ? `最近：${lastBackup.at || String(lastBackup.backupPath || '').split('/').pop() || '有记录'}`
      : (running && kind === 'backup' ? '备份中…' : '还没备份'),
  };
  const buildStep = {
    key: 'build',
    label: '生成',
    state: stateOf('build', Boolean(build), Boolean(ue.error && !build)),
    detail: build
      ? `${build.generated} 个图元${build.placeholders && build.placeholders.generated ? ` + 占位 ${build.placeholders.generated}` : ''}`
      : (running && kind === 'build' ? '生成中…' : '待生成'),
  };
  const smokeStep = {
    key: 'smoke',
    label: '冒烟',
    state: stateOf('smoke', Boolean(smoke), Boolean(smoke && smoke.ok === false)),
    detail: smoke
      ? (smoke.ok === false
        ? `有 ${(smoke.issues || []).length} 个问题`
        : `${smoke.actors ?? '—'}/${smoke.expected ?? '—'} 个 actor 对上`)
      : (running && kind === 'smoke' ? '回读中…' : '等冒烟报告'),
  };
  const geometryStep = {
    key: 'geometry',
    label: '几何校验',
    state: stateOf('geometry', Boolean(geometry), Boolean(geometry && geometry.ok === false)),
    detail: geometry
      ? (geometry.ok === false
        ? `有 ${(geometry.issues || []).length} 个问题`
        : (geometry.traceRan === false ? '未执行（射线 API 不可用）' : `采样 ${geometry.samples ?? 0} 点 · 通过`))
      : (running && kind === 'geometry' ? '采样中…' : '等几何报告'),
  };
  return [check, backup, buildStep, smokeStep, geometryStep];
}

function stepperHtml(steps) {
  return `<div class="stepper">${steps.map((step, index) => `<div class="step" data-state="${step.state}" title="${esc(step.detail)}">
      <span class="idx">${index + 1}</span>
      <span class="lbl">${esc(step.label)}</span>
      <span class="st"></span>
    </div>`).join('')}</div>
    <div class="stepper-note">${steps.map((s) => esc(s.detail)).join(' → ')}</div>`;
}

/** B12 / B4：右栏「引擎」页底部的验收区（差异审计 · 总报告 · 版本快照 · 区域状态）。 */
function acceptanceHtml(ctx, ready) {
  const ue = ctx.ue || {};
  const acc = (ue.report && ue.report.acceptance) || {};
  const total = acc.total;
  const drift = acc.drift;
  const status = acc.status;
  const versions = Array.isArray(acc.versions) ? acc.versions : [];
  const verdictText = { pass: '通过', fail: '不通过', incomplete: '不完整（有未执行 / 退化）' };
  let totalHtml = '<div class="muted small">还没有总报告（点「跑总报告」）。</div>';
  if (total) {
    const counts = (total.dataChecks && total.dataChecks.counts) || {};
    totalHtml = `<div class="ue-report"><b>总报告：${esc(verdictText[total.verdict] || total.verdict || '已出')}</b>
      · 数据校验 P0 ${esc(counts.P0 ?? 0)} / P1 ${esc(counts.P1 ?? 0)} / P2 ${esc(counts.P2 ?? 0)}
      <div class="muted">${esc(total.generatedAt || '')}${total.reasons && total.reasons.length ? ' · ' + esc(total.reasons.slice(0, 2).join('；')) : ''}</div></div>`;
  }
  let driftHtml = '<div class="muted small">还没有差异报告（点「差异审计」）。</div>';
  if (drift) {
    const issues = Array.isArray(drift.issues) ? drift.issues : [];
    driftHtml = `<div class="ue-report"><b>差异审计：${issues.length} 条差异</b>
      · 基线 ${drift.baselineIsWorkingCopy ? '⚠ 退化为工作副本' : 'v' + esc(drift.baselineVersion)}
      · 工作副本 v${esc(drift.workingVersion ?? '—')} · 手摆 ${esc(drift.handPlacedCount ?? 0)}
      <div class="muted">${esc(drift.startedAt || '')} · 只读；意图由你逐条判</div></div>`;
  }
  const areas = (ctx.doc && Array.isArray(ctx.doc.areas)) ? ctx.doc.areas : [];
  const recorded = (status && status.areas) || {};
  const areaStates = [['planned', '未建（planned）'], ['built', '已建（built）'], ['tested', '实测通过（tested）'], ['handTuned', '已手调（handTuned）'], ['approved', '已完成（approved）']];
  const areaRows = areas.map((area) => {
    const cur = (recorded[area.id] && recorded[area.id].state) || 'planned';
    return `<label class="acc-area-row"><span>${esc(area.id)} ${esc(area.name || '')}</span>
      <select data-action="acceptance-area-state" data-area="${esc(area.id)}">${areaStates.map(([v, t]) => `<option value="${v}"${cur === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  }).join('');
  return `<div class="acceptance-box">
    <h4 class="sub-h">验收（16.1 差异 / 16.2 总报告）</h4>
    <div class="row-actions">
      <button class="btn tiny" type="button" data-action="acceptance-drift" ${ready ? '' : 'disabled'}>差异审计</button>
      <button class="btn tiny" type="button" data-action="acceptance-report">跑总报告</button>
      <button class="btn tiny" type="button" data-action="acceptance-snapshot">存版本快照</button>
    </div>
    <div class="muted small">差异审计要关掉 UE 编辑器后跑；总报告只读已有报告。版本快照：${versions.length ? versions.map((v) => 'v' + esc(v)).join(' · ') : '还没有'}${ue.acceptanceBusy ? ' · 正在跑…' : ''}</div>
    ${driftHtml}${totalHtml}
    <details class="acc-status"><summary>区域状态（阶段 15 · _状态.json）</summary>${areaRows || '<div class="muted small">还没有区域。</div>'}</details>
  </div>`;
}

function buildPanel(ctx) {
  const ue = ctx.ue || {};
  const entry = ue.entry;
  const report = ue.report;
  const steps = buildSteps(ctx);
  if (!ctx.desktop) {
    return `<div class="panel">
      <h3>引擎构建（UE）</h3>
      <div class="muted small">构建要读工程目录、拉起引擎命令行并回读报告，只在桌面版可用。</div>
    </div>`;
  }
  const hasPackage = Boolean(entry && entry.packagePath) && entry.items
    && entry.items.some((i) => i.id === 'package' && i.ok);
  const sourceText = hasPackage ? '构建包（生成时优先读）' : 'level.json（没有构建包）';
  const rows = entry
    ? `<dl class="kv">
        <dt>工程</dt><dd>${esc(entry.projectDir || '—')}</dd>
        <dt>关卡数据</dt><dd>${esc(entry.levelId || '—')} · ${esc((entry.levelJson || '').split(/[\\/]/).pop() || '—')}</dd>
        <dt>数据来源</dt><dd>${sourceText}</dd>
        <dt>引擎</dt><dd>${esc(entry.engineRoot || '—')}</dd>
      </dl>`
    : '<div class="muted small">还没检查。点「检查」看这个工程缺什么。</div>';
  const items = entry && Array.isArray(entry.items)
    ? `<ul class="ue-check">${entry.items.map((item) => `
        <li class="${item.ok ? 'ok' : 'bad'}">
          <span class="mark">${item.ok ? '✅' : '❌'}</span>
          <span class="lbl">${esc(item.label)}</span>
          <span class="detail">${esc(item.detail || '')}</span>
        </li>`).join('')}</ul>`
    : '';
  const UE_LABEL = { backup: '备份', build: '生成', smoke: '冒烟', geometry: '几何校验' };
  const runningText = ue.pipeline && ue.pipeline.current
    ? `流水线正在跑「${UE_LABEL[ue.pipeline.current] || ue.pipeline.current}」`
    : `正在${UE_LABEL[ue.kind] || '构建'}`;
  const busy = ue.running
    ? `<div class="ue-busy">${esc(runningText)}… 日志见下方 · 可取消</div>`
    : '';
  const err = ue.error ? `<div class="ue-error">${esc(ue.error)}</div>` : '';
  const ready = !ue.running && entry && entry.ready;
  const hasBuild = Boolean(report && report.build);
  let summary = '';
  if (report && report.build) {
    const b = report.build;
    const ph = b.placeholders || null;
    const kinds = Object.entries(b.byKind || {}).map(([k, v]) => `${k} ${v}`).join(' · ');
    const phLine = ph && ph.generated
      ? `<div class="muted">占位 ${ph.generated} 个：${Object.entries(ph.byClass || {}).map(([k, v]) => `${PH_CLASS_LABEL[k] || k} ${v}`).join(' · ')}</div>`
      : '';
    summary = `<div class="ue-report">
      <div><b>生成 ${b.generated} 个</b>${ph && ph.generated ? ` + 占位 ${ph.generated} 个` : ''} · ${esc(kinds)}</div>
      ${phLine}
      <div class="muted">${b.source === 'package' ? '构建包' : 'level.json'} v${esc(b.levelVersion)}${b.packageHash ? ` · 包 ${esc(b.packageHash.slice(0, 12))}…` : ''} · ${Math.round((b.durationMs || 0) / 1000)} s</div>
    </div>`;
  }
  const issueRows = (list) => {
    const rows = Array.isArray(list) ? list : [];
    if (!rows.length) return '<div class="muted">没有发现问题。</div>';
    return `<ul class="ue-issues">${rows.map((it) => `<li><span class="lv ${esc(it.level || '')}">${esc(it.level || '')}</span> <code>${esc(it.code || '')}</code> ${esc(it.message || '')}</li>`).join('')}</ul>`;
  };
  const smoke = report && report.smoke;
  const geometry = report && report.geometry;
  const smokeCard = smoke
    ? `<div class="ue-report">
        <div><b>冒烟 ${smoke.ok === false ? '有问题' : '通过'}</b> · actor ${smoke.actors ?? '—'}/${smoke.expected ?? '—'}</div>
        <div class="muted">图元 ${smoke.primitives ? `${smoke.primitives.actors}/${smoke.primitives.expected}` : '—'} · 占位 ${smoke.placeholders ? `${smoke.placeholders.actors}/${smoke.placeholders.expected}` : '—'} · 容差 ${smoke.toleranceCm ?? '—'} cm${smoke.error ? ` · 错误：${esc(smoke.error)}` : ''}</div>
        ${issueRows(smoke.issues)}
      </div>`
    : '';
  const geometryCard = geometry
    ? `<div class="ue-report">
        <div><b>几何校验 ${geometry.ok === false ? '有问题' : (geometry.traceRan === false ? '未执行' : '通过')}</b> · 生成物 ${geometry.generatedActors ?? '—'} 个</div>
        <div class="muted">可走面采样 ${geometry.samples ?? 0} 点 · 地形采样 ${geometry.terrainSamples ?? 0} 点 · ${Math.round((geometry.durationMs || 0) / 1000)} s${geometry.note ? ` · ${esc(geometry.note)}` : ''}${geometry.error ? ` · 错误：${esc(geometry.error)}` : ''}</div>
        ${issueRows(geometry.issues)}
      </div>`
    : '';
  const nextText = (() => {
    if (!entry) return '先点「检查」：确认工程、引擎、脚本与编辑器状态。';
    if (!entry.ready) {
      const bad = (entry.items || []).filter((i) => !i.ok && i.id !== 'package').map((i) => i.label);
      return `先修前置检查里的 ❌ 项${bad.length ? `：${bad.join('、')}` : ''}。`;
    }
    if (!report || !report.build) return '点「一键跑完」（备份 → 生成 → 冒烟 → 几何校验），或按单步按钮一步步来。';
    if (!report.smoke) return '白盒已生成：下一步「冒烟」——回读 actor 数量与包围盒，确认引擎里和设计一致。';
    if (report.smoke.ok === false) return '冒烟有问题：看下面冒烟卡里的 issues，修完再跑一次（生成是幂等的，不会堆叠）。';
    if (!report.geometry) return '冒烟通过：下一步「几何校验」——按网格采样可走面，查空洞与高度偏差。';
    if (report.geometry.ok === false) return '几何校验有问题：看下面几何卡；采样跑不起来时报告里会写原因（不阻断流程）。';
    if (report.geometry.traceRan === false) return '前三步都过了；几何校验在这个版本跑不起来（射线 API 在 headless 下不可用），去 UE 里手动跑一遍关验收。';
    return '四步都过了：去 UE 里跑一遍关，按阶段 14 记一行实测。';
  })();
  const backups = report && Array.isArray(report.backups) ? report.backups : [];
  const backupList = backups.length
    ? `<div class="ue-backups">备份记录：${backups.map((b) => `<span class="tag" title="${esc(b.backupPath || '')}">${esc(b.at || '—')}</span>`).join(' ')}</div>`
    : '';
  const log = (ue.log && ue.log.length)
    ? `<pre id="ueLog" class="ue-log">${esc(ue.log.join('\n'))}</pre>`
    : '<pre id="ueLog" class="ue-log muted">（还没有日志）</pre>';
  return `<div class="panel">
    <h3>引擎构建（UE）</h3>
    ${stepperHtml(steps)}
    ${rows}
    <div class="row-actions">
      <button class="btn tiny primary" data-action="ue-pipeline" ${!ready ? 'disabled' : ''}>一键跑完</button>
      <button class="btn tiny" data-action="ue-check" ${ue.running ? 'disabled' : ''}>检查</button>
      ${ue.running ? '<button class="btn tiny" data-action="ue-cancel">取消</button>' : ''}
    </div>
    <div class="row-actions">
      <button class="btn tiny" data-action="ue-backup" ${ready ? '' : 'disabled'}>备份</button>
      <button class="btn tiny" data-action="ue-build" ${ready ? '' : 'disabled'}>生成</button>
      <button class="btn tiny" data-action="ue-smoke" ${ready && hasBuild ? '' : 'disabled'}>冒烟</button>
      <button class="btn tiny" data-action="ue-geometry" ${ready && hasBuild ? '' : 'disabled'}>几何校验</button>
      <button class="btn tiny" data-action="ue-readback">回读报告</button>
    </div>
    ${busy}${err}
    <div class="ue-next">下一步：${esc(nextText)}</div>
    <h4 class="sub-h">前置检查清单</h4>
    ${items || '<div class="muted small">检查覆盖：.uproject / config / 关卡数据 / 构建包 / UnrealEditor-Cmd / 四个引擎脚本 / 编辑器已关闭。</div>'}
    ${summary}${smokeCard}${geometryCard}${backupList}${log}
    ${acceptanceHtml(ctx, ready)}
    <p class="panel-hint">流水线：备份 → 生成 → 冒烟 → 几何校验，失败即停、不往下跑；每一步都是关掉编辑器后 headless 跑一个脚本（Q1 拍板只走命令行这条路，不接 MCP）。生成幂等（按 config.tag 清理后重建）；日志实时 · 可取消 · 每步超时。</p>
  </div>`;
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

/** 楼层号：1F → 1、2F → 2；空名 / 自己起的名字返回 0。图层就是楼层，名字只有这一种。 */
function floorNoOf(name) {
  const m = /^(\d+)F$/i.exec(String(name == null ? '' : name).trim());
  return m ? parseInt(m[1], 10) : 0;
}

/** 下一个楼层名：现有最大楼层 +1（一层都没有就从 1F 开始）。「＋ 新图层」用它，不再自己起名。 */
export function nextLayerName(layers) {
  let max = 0;
  (Array.isArray(layers) ? layers : []).forEach((layer) => {
    max = Math.max(max, floorNoOf(layer && layer.name));
  });
  return `${max + 1}F`;
}

/** 桥在 drawio 的「图层」窗口里按位置重排了层名（删中间层 / 拖层级）之后，把左栏选中的层换到同一个层的新名字。
 *  返回原名字或新名字；返回 null = 选中的那一层已经没了，调用方退回「按可见性推」。
 *  「总览」不是层（空名字），原样返回。 */
export function remapLayerSel(sel, layers, renamed) {
  if (!sel) return sel;
  const hit = (Array.isArray(renamed) ? renamed : []).find((item) => item && item.from === sel && item.to);
  if (hit) return hit.to;
  return (Array.isArray(layers) ? layers : []).some((layer) => layer && layer.name === sel) ? sel : null;
}

/** 在 drawio 的「图层」窗口里删掉层之后，左栏该默认选中哪一层：
 *  - 删的是亲手选中的那层 → 选列表里更靠上的那层（没有就下一层）；
 *  - 没亲手选过、删完一层都不显示了 → 选被删层的上一层，别让画布空着。
 *  `removed` 是桥给的 [{name, visible, above, below}]；返回 '' = 保持原样。 */
export function focusAfterLayerDelete(sel, picked, layers, removed) {
  const list = Array.isArray(layers) ? layers : [];
  const gone = Array.isArray(removed) ? removed : [];
  if (!list.length || !gone.length) return '';
  if (picked && sel) {
    const lost = gone.find((item) => item && item.name === sel);
    if (!lost) return '';
    return lost.above || lost.below || '';
  }
  if (!picked && !list.some((layer) => layer && layer.visible)) {
    const lost = gone.find((item) => item && item.visible) || gone[0];
    return (lost && (lost.above || lost.below)) || '';
  }
  return '';
}

/** 概念图的楼层条：自上而下固定 1F / 2F / 3F…（新加的层排在最后）。
 *  「总览」是特殊按钮不是一层：选中它就等于「全部层都选中」（所有层同时可见）；
 *  单独选中某一层时「总览」不亮，哪怕别的层碰巧也还可见。 */
function conceptLayersHtml(ctx) {
  const data = ctx.layers || {};
  const all = Array.isArray(data.layers) ? data.layers : [];
  const current = data.current || '';
  const sel = typeof ctx.layerSel === 'string' ? ctx.layerSel : current;
  const bands = Array.isArray(ctx.layerBands) ? ctx.layerBands : [];
  const bandOf = (name) => bands.find((band) => band && band.layer === name) || null;
  const bandNum = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '?';
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  };
  // 旧版那层「总览」不列成行（桥会把它并进 1F）；名字不是 NF 的排到最后。
  const rows = all
    .filter((layer) => layer && layer.name !== '总览')
    .map((layer, index) => ({ layer, index, no: floorNoOf(layer.name) }))
    .sort((a, b) => (a.no || 1e9) - (b.no || 1e9) || a.index - b.index)
    .map(({ layer }) => {
      // 选中态看的是「选了哪一层」，不是编辑器里碰巧的当前层
      const on = sel === layer.name;
      const band = bandOf(layer.name);
      const tag = band
        ? `<span class="layer-tag band" title="这一层的高度区间">${bandNum(band.min)}~${bandNum(band.max)} m</span>`
        : '';
      return `<button class="layer-row${on ? ' on' : ''}" type="button" data-action="fig-layer" data-layer="${esc(layer.name)}" title="${layer.visible ? '显示中' : '已隐藏'}">
        <span class="layer-eye">${layer.visible ? '◉' : '○'}</span>
        <span class="layer-name">${esc(layer.name)}</span>
        ${tag}
      </button>`;
    }).join('');
  const allVisible = all.length > 0 && all.every((layer) => layer.visible);
  const allSelected = sel === '';
  const next = nextLayerName(all);
  return `<div class="layer-panel">
    <div class="tool-sub">图层 / 楼层</div>
    <button class="layer-row overview${allSelected ? ' on' : ''}" type="button" data-action="fig-layer" data-layer="" title="不是一层：选中它 = 全部层都选中（所有楼层同时可见）。点它会打开 drawio 的「图层」窗口">
      <span class="layer-eye">${allVisible ? '◉' : '○'}</span>
      <span class="layer-name">总览</span>
      <span class="layer-tag">全部层</span>
    </button>
    ${rows}
    <button class="layer-row add" type="button" data-action="fig-layer-add" title="按顺序加下一层：${esc(next)}">${all.length ? `＋ 新图层（${esc(next)}）` : '＋ 新图层'}</button>
  </div>`;
}

/** 流程图左栏的插入工具：点一下在当前画布中心放一个基础形状（走桥里的 mxGraph API）。 */
const FLOW_SHAPES = [
  { id: 'rect', label: '矩形', glyph: '▭' },
  { id: 'ellipse', label: '圆形', glyph: '◯' },
  { id: 'rhombus', label: '菱形', glyph: '◇' },
  { id: 'line', label: '线条', glyph: '╱' },
  { id: 'text', label: '文本', glyph: 'T' },
  { id: 'polygon', label: '多边形', glyph: '⬡' },
];

/** 流程始末节点的下拉：只有这两个入口（文字仍以输入框为准）。 */
const STARTEND_PICKS = ['关卡开始', '关卡结束'];

/** 流程过程节点的下拉：只列 design.md §5.1 / §5.2 / §5.3 的「模板」表（示例不算），按节分组。
 *  某一节的模板是空的时候，那组里放一个不可选的「空」；三张都空就只显示一个「空」。 */
function flowSceneOptions(flow) {
  const entries = (flow && flow.scenes && flow.scenes.entries) || [];
  const picked = (flow && flow.pick && flow.pick.process) || '';
  if (!entries.length) {
    const label = flow && flow.loaded ? '空' : '正在读 design.md…';
    return `<option value="" disabled selected>${esc(label)}</option>`;
  }
  const groups = SCENE_SECTIONS.map((def) => {
    const items = entries.filter((entry) => entry.id === def.id);
    const opts = items.length
      ? items.map((entry) => `<option value="${esc(entry.name)}"${picked === entry.name ? ' selected' : ''}>${esc(entry.name)}</option>`).join('')
      : '<option value="" disabled>空</option>';
    return `<optgroup label="${esc(`${def.num} ${def.label}`)}">${opts}</optgroup>`;
  }).join('');
  return `<option value="" disabled>从模板表里选…</option>${groups}`;
}

/** 一个「输入框 + 下拉箭头」的合并控件：打字与选表共用同一个值，下拉挂在箭头右侧的原生 select 上。 */
function quickCombo({ kind, value, placeholder, options, title }) {
  return `<div class="quick-combo">
    <input class="quick-input" data-quick-input="${kind}" value="${esc(value || '')}"
      placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" />
    <button class="quick-arrow" type="button" data-action="fig-quick-pick" data-quick="${kind}"
      title="${esc(title || '从下拉里选')}" aria-label="打开下拉">▾</button>
    <select class="quick-native" data-quick-select="${kind}" tabindex="-1" aria-hidden="true">${options}</select>
  </div>`;
}

/** 一张快捷卡片里的高度区间：下限 / 上限两格（米、可空）。
 *  两个都填才写 `高0~8m`；只填一个由渲染层拦下（区域 Z 兜底时不填）。 */
function quickHeight({ kind, value }) {
  const range = value || {};
  const min = range.min == null ? '' : String(range.min);
  const max = range.max == null ? '' : String(range.max);
  return `<div class="quick-height">
    <span class="quick-height-label">高度 m</span>
    <input class="quick-height-input" type="number" min="0" step="1" inputmode="decimal"
      data-quick-hmin="${kind}" value="${esc(min)}" placeholder="下限" autocomplete="off" />
    <span class="quick-height-sep">~</span>
    <input class="quick-height-input" type="number" min="0" step="1" inputmode="decimal"
      data-quick-hmax="${kind}" value="${esc(max)}" placeholder="上限" autocomplete="off" />
  </div>`;
}

/** 两张快捷卡片：流程始末（圆形）/ 流程过程（矩形）。输入框与下拉合成一个控件。 */
function flowQuickHtml(ctx) {
  const flow = ctx.flowScenes || {};
  const draft = flow.draft || {};
  const heights = flow.heights || {};
  const entries = (flow.scenes && flow.scenes.entries) || [];
  const pick = flow.pick || {};
  const startendPick = STARTEND_PICKS.includes(pick.startend) ? pick.startend : '';
  const newType = flow.newType || 'core';
  // 模板表是空的就显示「空」，不显示 0
  const counts = SCENE_SECTIONS
    .map((def) => `${def.short} ${entries.filter((entry) => entry.id === def.id).length || '空'}`)
    .join(' · ');
  const types = SCENE_SECTIONS.map((def) => `<button class="qtype${newType === def.id ? ' on' : ''}" type="button"
      data-action="fig-quick-type" data-type="${def.id}" title="新名字写进 §${def.num} ${def.label}">${def.short}</button>`).join('');
  const problem = flow.loaded && flow.error
    ? `<div class="quick-warn">${esc(flow.error)}</div>`
    : '';
  const startendOptions = STARTEND_PICKS
    .map((value) => `<option value="${value}"${startendPick === value ? ' selected' : ''}>${value}</option>`).join('');
  return `<div class="quick-card">
    <div class="quick-title"><i class="quick-glyph">◯</i><span>流程始末节点</span><b class="quick-shape">圆形</b></div>
    ${quickCombo({
      kind: 'startend',
      value: draft.startend,
      placeholder: '节点文字（或点 ▾ 选）',
      options: startendOptions,
      title: '选「关卡开始 / 关卡结束」',
    })}
    ${quickHeight({ kind: 'startend', value: heights.startend })}
    <div class="quick-foot">
      <span class="quick-hint">插圆形</span>
      <button class="quick-go" type="button" data-action="fig-quick" data-quick="startend">确定</button>
    </div>
  </div>
  <div class="quick-card">
    <div class="quick-title"><i class="quick-glyph">▭</i><span>流程过程节点</span><b class="quick-shape">矩形</b></div>
    ${quickCombo({
      kind: 'process',
      value: draft.process,
      placeholder: '场景名（可写新名字）',
      options: flowSceneOptions(flow),
      title: '从三张模板表里选',
    })}
    ${quickHeight({ kind: 'process', value: heights.process })}
    <div class="quick-types">
      <span class="quick-types-label">新名字写到</span>${types}
    </div>
    <div class="quick-foot">
      <span class="quick-hint">${esc(counts)}</span>
      <button class="quick-go" type="button" data-action="fig-quick" data-quick="process">确定</button>
    </div>
  </div>
  ${problem}`;
}

function flowToolsHtml(ctx = {}) {
  const buttons = FLOW_SHAPES.map((shape) => `<button class="tool-item act shape-btn" type="button"
      data-action="fig-shape" data-shape="${shape.id}" title="插入${shape.label}">
      <span class="shape-glyph">${shape.glyph}</span><span>${shape.label}</span>
    </button>`).join('');
  return `<div class="tool-rail flow-tools">
    <div class="tool-head"><span>流程图工具</span><span class="tool-tag">快捷</span></div>
    ${flowQuickHtml(ctx)}
    <div class="tool-sub">基础形状</div>
    <div class="shape-grid">${buttons}</div>
  </div>`;
}

/** 概念图左栏的「添加区域」：从流程图节点里选一个，点一下按节点区间建一块矩形。
 *  编号由桥按已有组件的 lwSeq 自动接（A1 / A2…）；高度默认取区间下限，可先改；
 *  图层由区间排名决定（最低区间 → 1F）。 */
function conceptAddHtml(ctx) {
  const nodes = (Array.isArray(ctx.flowNodes) ? ctx.flowNodes : [])
    .filter((node) => node && node.id && node.label);
  const chosen = nodes.find((node) => node.id === ctx.flowAreaId) || nodes[0] || null;
  if (!nodes.length) {
    return `<div class="area-add">
      <div class="tool-sub">添加区域（概括鸟瞰图组件）</div>
      <div class="tool-hint">流程图里还没有节点。先在流程图页签加节点（不保存也可以，列表会实时更新），这里才会出现选项。</div>
    </div>`;
  }
  const interval = chosen && Array.isArray(chosen.interval) ? chosen.interval : null;
  const layer = chosen && chosen.layer ? chosen.layer : '';
  const defaultHeight = interval ? interval[0] : '';
  const options = nodes.map((node) => `<option value="${esc(node.id)}"${chosen && node.id === chosen.id ? ' selected' : ''}>${esc(node.label)}</option>`).join('');
  const controls = interval
    ? `<div class="area-height-row">
        <span class="area-height-label">高度</span>
        <input class="area-height-input" type="number" step="0.1" data-area-height
          value="${esc(defaultHeight)}" min="${esc(interval[0])}" max="${esc(interval[1])}" />
        <span class="area-height-unit">m</span>
        <span class="area-add-range">区间 ${esc(interval[0])}~${esc(interval[1])} m · ${esc(layer)}</span>
      </div>`
    : `<div class="area-no-range">这个流程图节点没有高度区间：先去流程图快捷卡片填下限 / 上限（或给区域补 Z 范围）。</div>`;
  return `<div class="area-add">
      <div class="tool-sub">添加区域（概括鸟瞰图组件）</div>
    <select class="area-flow-select" data-concept-flow title="选一个流程图节点；建出来的矩形会跟它同名">
      ${options}
    </select>
    <div class="area-add-preview">
      <span class="area-add-name">${esc(chosen ? chosen.label : '')} A1 / A2…</span>
      <span class="area-add-height">${interval ? `默认高${esc(interval[0])}米` : '未设高度区间'}</span>
    </div>
    ${controls}
    <button class="tool-item act area-add-go" type="button" data-action="fig-add-area"
      ${interval ? '' : 'disabled'} title="在当前节点区间对应的图层上建一块矩形，编号自动接在该节点已有组件后面">＋ 创建矩形${layer ? `（进 ${esc(layer)}）` : ''}</button>
    <div class="area-add-shapes">
      <button class="tool-item act area-add-go" type="button" data-action="fig-add-ellipse"
        ${interval ? '' : 'disabled'} title="在当前节点区间对应的图层上建一个正圆（宽 = 高），编号自动接在该节点已有组件后面">＋ 创建圆形${layer ? `（进 ${esc(layer)}）` : ''}</button>
      <button class="tool-item act area-add-go" type="button" data-action="fig-add-polygon"
        ${interval ? '' : 'disabled'} title="在画布上点几下描出轮廓：双击 / 回车 / 点回第一个点闭合成形，Esc / 右键取消">＋ 创建不规则形状${layer ? `（进 ${esc(layer)}）` : ''}</button>
    </div>
  </div>`;
}

/**
 * 图页签的左栏工具面板：概念图是文件信息 + 图层 / 楼层，流程图只放插入工具。
 * 保存 / 载入 / 全图 / 出图都不放左栏：保存走编辑器右上角「保存」或 Ctrl+S（同一套 export xml），
 * 全图在编辑器工具条里；出图只走命令行（scripts/gen_flow.py、gen_plan.py），界面不再给按钮。
 */
export function figureToolHtml(ctx = {}) {
  const fig = ctx.figView;
  if (!fig) {
    return `<div class="tool-rail">
      <div class="tool-head"><span>${esc((ctx.stage && ctx.stage.name) || '图')}</span></div>
      <div class="tool-hint">这张图还没登记：先打开带 <code>design/</code> 的工程。</div>
    </div>`;
  }
  if (fig.view === 'flow') return flowToolsHtml(ctx);
  const concept = fig.view === 'concept';
  const name = String(fig.drawioPath || '').split(/[\\/]/).pop() || '';
  const when = fig.drawioMtime ? fmtTime(fig.drawioMtime) : '—';
  // 内嵌编辑的图（流程图 / 概括图）保存即回写，只有「level.json 比图新」需要提示；
  // 「drawio 未回写」只剩区域图那种只看 svg 预览的图还成立。
  const state = !fig.hasDrawio ? ['empty', '还没生成 drawio']
    : fig.stale ? ['warn', 'level.json 比图新']
      : (!fig.editable && fig.pendingImport) ? ['warn', 'drawio 有改动没回写']
        : ['ready', '与数据同步'];
  const hint = concept
    ? ''
    : '保存走编辑器右上角「保存」或 <kbd>Ctrl+S</kbd>：会把节点 / 连线 / 标签回写 <code>level.json</code>（结构没变就只存 drawio）；位置留在 drawio 里。';
  return `<div class="tool-rail">
    <div class="tool-head"><span>${esc(fig.label)}</span><span class="tool-tag">drawio</span></div>
    <dl class="kv">
      <dt>文件</dt><dd class="kv-ell" title="${esc(fig.drawioPath)}">${esc(name || '—')}</dd>
      <dt>修改</dt><dd>${esc(when)}</dd>
      <dt>状态</dt><dd><span class="state-text" data-state="${state[0]}">${esc(state[1])}</span></dd>
    </dl>
    ${concept ? conceptLayersHtml(ctx) : ''}
    ${concept ? conceptAddHtml(ctx) : ''}
    ${hint ? `<div class="tool-hint">${hint}</div>` : ''}
  </div>`;
}

/** 参考层状态一句话：有效层 + 命中块数 + 白盒层数 + 异常。 */
export function overlayStatusText(overlay) {
  if (!overlay || overlay.state === 'idle') return '打开关卡后可以对照概括图';
  if (overlay.state === 'off') return '阶段 6 未启用概括鸟瞰图';
  if (overlay.state === 'missing') return '还没有概括图 drawio：先在命令行出初稿';
  if (overlay.state === 'loading') return '参考层读取中…';
  if (overlay.state === 'error') return `参考层读不了：${overlay.error || '未知错误'}`;
  const floorName = overlay.floor > 0 ? `${overlay.floor}F` : '全部层';
  const parts = [`${floorName} · ${overlay.matched} 块`];
  parts.push(`白盒 ${overlay.levelCount} 层`);
  if (!overlay.on) parts.push('已隐藏');
      if (overlay.floor > 0 && !overlay.hasFloor) parts.push('概括鸟瞰图没有这一层');
      if (overlay.unlayered) parts.push('概括鸟瞰图未分层（自定义层名）');
  if (overlay.fallback) parts.push('缺 origin，位置按区域推算');
  if (overlay.truncated) parts.push('超过 2000 块，只画前 2000');
  // 数据来源：编辑器里还没保存的绘制（source = live）。已保存 / 缺省时文案保持不变
  if (overlay.source === 'live') parts.push('实时（未保存）');
  return parts.join(' · ');
}

function refLayersHtml(overlay) {
  const rows = Array.isArray(overlay.layerRows) ? overlay.layerRows : [];
  const floor = Number(overlay.floor);
  const overviewOn = !(floor > 0);
  const overview = `<button class="layer-row overview${overviewOn ? ' on' : ''}" type="button"
    data-action="ref-layer" data-layer="overview" title="不是一层：白盒楼层条与参考层都切到全部层">
    <span class="layer-eye">${overviewOn ? '◉' : '○'}</span>
    <span class="layer-name">总览</span>
    <span class="layer-tag">全部层</span>
  </button>`;
  if (!rows.length) {
    return `<div class="layer-panel ref-layers">
      <div class="tool-sub">图层 / 楼层</div>
      <div class="ref-layer-scroll">${overview}</div>
      <div class="tool-hint">白盒还没有楼层：楼层只由流程图节点手填的高度区间定义（例如 <code>高0~10m</code>），填完这里就有 1F / 2F。</div>
    </div>`;
  }
  const body = rows.map((row) => {
    const on = floor > 0 && row.floorNo === floor;
    const range = row.band
      ? `${num(row.band.min)}~${num(row.band.max)} m`
      : (row.levelZ != null ? `z=${num(row.levelZ)} m` : '');
    const tag = range ? `<span class="layer-tag band">${range}</span>` : '';
    const title = `白盒楼层条和参考层一起切到 ${row.name || '未标层'}`;
    return `<button class="layer-row${on ? ' on' : ''}" type="button"
      data-action="ref-layer" data-layer="${esc(row.name || '')}" title="${esc(title)}">
      <span class="layer-eye">${on ? '◉' : '○'}</span>
      <span class="layer-name">${esc(row.name || '未标层')}</span>
      ${tag}
    </button>`;
  }).join('');
  return `<div class="layer-panel ref-layers">
    <div class="tool-sub">图层 / 楼层</div>
    <div class="ref-layer-scroll">${overview}${body}</div>
  </div>`;
}

/** 地形工具面板（`#toolRail` 的 innerHTML）：只剩「图层 / 楼层」列表（保持不变）；
 *  地形工具搬进下方「场景」切页（见 terrainContentHtml）。 */
export function terrainToolHtml(ctx = {}) {
  const model = ctx.model;
  const overlay = ctx.overlay || {};
  if (!model) {
    return '<div class="tool-hint">打开关卡后这里会显示图层 / 楼层。</div>';
  }
  return refLayersHtml(overlay);
}

/** 白盒左栏下方三个切页：场景（地形工具）/ 内容（内容标记）/ 体验（路线 + 引导）。 */
export const RAIL_TABS = Object.freeze([
  { id: 'scene', label: '场景', key: '1' },
  { id: 'content', label: '内容', key: '2' },
  { id: 'exp', label: '体验', key: '3' },
]);

/** 三个切页的标签条（`#railTabs` 的 innerHTML）。 */
export function railTabsHtml(ctx = {}) {
  if (!ctx.model) return '';
  const active = RAIL_TABS.some((tab) => tab.id === ctx.railTab) ? ctx.railTab : 'scene';
  return RAIL_TABS.map((tab) => `<button class="rail-tab${tab.id === active ? ' on' : ''}" type="button"
      role="tab" aria-selected="${tab.id === active ? 'true' : 'false'}"
      data-action="rail-tab" data-railtab="${tab.id}" title="${esc(tab.label)}（快捷键 ${tab.key}）">${esc(tab.label)}<span class="tab-key">（${tab.key}）</span></button>`).join('');
}

/** 正在放：三个切页共用（放了别的页签的控件也还看得见当前武装的是什么）。 */
function railActiveParts(ctx = {}) {
  const tool = ctx.tool || '';
  // 标记工具：id 形如 marker:<kind>，不在 TOOLS 里。
  const isMarker = String(tool || '').startsWith('marker:');
  const markerKind = isMarker ? String(tool).slice('marker:'.length) : '';
  const markerLabel = isMarker ? (MARKER_KIND_LABEL[markerKind] || markerKind) : '';
  // 触发区（TASK-051）：工具 id 写死 trigger-zone（≠ marker:trigger 那个「一个点」的入口）。
  const isTriggerZoneTool = tool === 'trigger-zone';
  const isGuideTool = String(tool || '').startsWith('guide:');
  const guideCat = isGuideTool ? findGuideCategory(ctx.doc, String(tool).slice('guide:'.length)) : null;
  // 水域（TASK-062）：工具 id 形如 water:<kind>，不在 TOOLS 里（平行顶层集合 waterBodies[]）。
  const isWaterTool = String(tool || '').startsWith('water:');
  const waterKind = isWaterTool ? String(tool).slice('water:'.length) : '';
  // 内置机关按钮（批次③a）：id 形如 mech-builtin:<原型 id>，不在 TOOLS 里（不是几何工具）。
  const isBuiltinMechTool = isRailBuiltinMechTool(tool);
  const builtinMech = isBuiltinMechTool ? railBuiltinMechById(tool) : null;
  const toolDef = isMarker || isTriggerZoneTool || isWaterTool || isGuideTool || isBuiltinMechTool ? null : TOOLS.find((item) => item.id === tool) || null;
  const activeHint = isWaterTool
    ? ((waterKind === 'pool' || waterKind === 'sea')
      ? '点起点 → 点拐点 → 双击 / Enter 闭合；建完一件自动退出，Esc 取消'
      : '点起点 → 点拐点 → 双击 / Enter 结束；建完一件自动退出，Esc 取消')
    : isTriggerZoneTool
    ? '点一下放一个触发事件（默认体积 6 × 6 × 3 米，中心在落点）；Esc 取消'
    : isMarker
    ? ('在画布上点一下放' + markerLabel + '标记；Esc 取消')
    : isGuideTool
    ? '在画布上点一下放引导目的落点；Esc 取消'
    : isBuiltinMechTool
    ? '在画布上点一下放一处机关落点（不挂墙、不挂通道）；建完一件自动退出，Esc 取消'
    : toolDef
      ? `${toolDef.closed
        ? '点起点 → 点拐点 → 双击 / Enter 闭合'
        : toolDef.path ? '点起点 → 点拐点 → 双击 / Enter 结束' : '拖出范围 / 单击按默认尺寸'}；建完一件自动退出，Esc 取消`
      : '';
  const activeLabel = isWaterTool ? ('水域 · ' + (WATER_KIND_LABEL[waterKind] || waterKind))
    : isGuideTool ? ('引导目的 · ' + ((guideCat && guideCat.name) || '引导'))
    : isTriggerZoneTool ? '触发事件'
    : isBuiltinMechTool ? ('机关 · ' + ((builtinMech && builtinMech.label) || ''))
    : isMarker ? ('标记 · ' + markerLabel) : toolLabel(tool);
  const active = tool
    ? `<div class="terrain-active" title="${esc(activeHint)}">正在放：<b>${esc(activeLabel)}</b>
      <button type="button" data-action="tool-cancel">取消 (Esc)</button></div>`
    : '';
  return active;
}

/**
 * 左栏按钮的图形小图标（琥珀色线框风格的内联 SVG）：门窗组 4 个（2026-12-31 批次②b：可交互门 / 装饰门 /
 * 门廊 / 窗户）+ 通道组 4 个原有按钮与 4 个内置机关按钮（批次③a，照效果图：通道 / 窄檐 / 桥梁 / 断桥 /
 * 移动平台 / 电梯 / 攀爬 / 传送点）。其余按钮仍是原来的文字 glyph。
 */
const OPENING_ICON_SVG = {
  mechdoor: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="1.5" width="7" height="13" rx="0.6"/></svg>',
  door: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="3.5" width="13" height="5.5" rx="0.6"/><line x1="1.5" y1="12.5" x2="14.5" y2="12.5"/></svg>',
  porch: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="2" width="13" height="2.5" rx="0.6"/><line x1="4.5" y1="4.5" x2="4.5" y2="14"/><line x1="11.5" y1="4.5" x2="11.5" y2="14"/></svg>',
  window: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="1.5" width="10" height="13" rx="0.6"/><line x1="3" y1="8" x2="13" y2="8"/></svg>',
  // 以下 8 个是批次③a（效果图：左栏「通道」组）：同样琥珀色、细线框、14×14、线宽 1.6。
  corridor: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="4.5" height="12" rx="0.8"/><rect x="9.5" y="2" width="4.5" height="12" rx="0.8"/></svg>',
  ledge: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M 4.5 2.5 V 11.5 H 13.5"/></svg>',
  bridge: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.8" y="8.8" width="12.4" height="4.2" rx="0.9"/><line x1="4.4" y1="3.8" x2="4.4" y2="13"/><line x1="11.6" y1="3.8" x2="11.6" y2="13"/></svg>',
  brokenbridge: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="3.6" x2="4" y2="10.4"/><path d="M 2 12.8 V 10.2 H 6 V 12.8"/><line x1="12" y1="3.6" x2="12" y2="10.4"/><path d="M 10 12.8 V 10.2 H 14 V 12.8"/></svg>',
  'mech-builtin:mech.movingplatform01': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M 2.4 5.8 H 7 M 4.4 3.8 L 2.4 5.8 L 4.4 7.8"/><path d="M 8.8 5.8 H 13.6 M 11.6 3.8 L 13.6 5.8 L 11.6 7.8"/><rect x="2" y="9.8" width="12" height="3.6" rx="0.8"/></svg>',
  'mech-builtin:mech.stepelevator01': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.4"/><path d="M 5.8 11 V 5.2 M 4 7 L 5.8 5.2 L 7.6 7"/><path d="M 10.2 5 V 10.8 M 8.4 9 L 10.2 10.8 L 12 9"/></svg>',
  'mech-builtin:mech.climb01': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4.8" y1="1.8" x2="4.8" y2="14.2"/><line x1="11.2" y1="1.8" x2="11.2" y2="14.2"/><line x1="4.8" y1="5" x2="11.2" y2="5"/><line x1="4.8" y1="8" x2="11.2" y2="8"/><line x1="4.8" y1="11" x2="11.2" y2="11"/></svg>',
  'mech-builtin:mech.teleport01': '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.4"/><circle cx="8" cy="8" r="3.2"/></svg>',
};

/** 左栏按钮图标：门窗组 4 个 + 通道组 8 个用琥珀线框 SVG（色调走 .shape-glyph-icon），其余照旧是文字 glyph。 */
function toolGlyphHtml(item) {
  const icon = item ? OPENING_ICON_SVG[item.id] : '';
  if (icon) return `<span class="shape-glyph shape-glyph-icon">${icon}</span>`;
  return `<span class="shape-glyph">${item.glyph}</span>`;
}

/** 「场景」切页：现有地形工具（房间类型 / 通道 / 门窗 / 装饰）+ 新增的「地形」类型（只占位）。 */
function sceneTabHtml(ctx = {}) {
  const tool = ctx.tool || '';
  const corridorHeight = Number(ctx.toolWallHeight ?? 3);
  const cats = TOOL_CATEGORIES.map((cat) => {
    // 剔除工具从「装饰」工具列表里撤掉入口，保留在左下编辑操作条（hiddenInRail 只影响这一栏）。
    const items = TOOLS.filter((item) => item.cat === cat.id && !item.hiddenInRail);
    // 通道组（批次③a，照效果图）：4 个原有工具后面接 4 个内置机关按钮（不是几何工具：
    // 单独的按钮清单 + mech-builtin: 前缀，不进 TOOL_TYPES / TOOLS）。
    const builtinButtons = cat.id === 'corridor'
      ? RAIL_BUILTIN_MECHS.map((entry) => {
        const id = railBuiltinMechToolId(entry.protoId);
        return `<button
      class="tool-item act terrain-btn${tool === id ? ' on' : ''}" type="button"
      data-action="tool" data-tool="${esc(id)}" title="${esc('在画布上点一下放一处「' + entry.needName + '」机关落点；不挂墙、不挂通道，Esc 取消')}">
      ${toolGlyphHtml({ id, glyph: '' })}<span>${esc(entry.label)}</span>
    </button>`;
      }).join('')
      : '';
    const buttons = items.map((item) => `<button
      class="tool-item act terrain-btn${tool === item.id ? ' on' : ''}" type="button"
      data-action="tool" data-tool="${esc(item.id)}" title="${esc(item.hint)}">
      ${toolGlyphHtml(item)}<span>${esc(item.label)}</span>
    </button>`).join('') + builtinButtons;
    const extra = cat.id === 'corridor'
      ? `<div class="field tool-num"><label>墙高（米）</label>
        <input type="number" min="0.6" max="12" step="0.1" data-action="tool-height" value="${num(corridorHeight)}" />
        <span class="muted small">新建通道用 · 选中后改当前</span></div>`
      : '';
    return `<div class="terrain-cat">
      <div class="tool-sub">${esc(cat.label)}${cat.hint ? `<span>${esc(cat.hint)}</span>` : ''}</div>
      <div class="shape-grid${items.length === 1 ? ' one' : ''}">${buttons}</div>
      ${extra}
    </div>`;
  }).join('');
  // 2026-12-30（3b-3b）：「地形 → 生成地形」入口退役（自动补山已停，写入什么都不做）—— 场景切页到「装饰」为止。
  // 2026-12-31：水域的新增 / 编辑入口隐藏（水域数据仍可读，2D / 3D 照旧预览），不再在场景页出现水域组。
  return `${railActiveParts(ctx)}${cats}`;
}

/** 水域：2026-12-23 从「内容」切页挪到「场景」切页末尾（3b-3b 起前面不再有「生成地形」组）。 */
function waterCatHtml(tool = '') {
  const waterKinds = ['river', 'canal', 'pool', 'sea'];
  const waterButtons = waterKinds.map((kind) => '<button class="tool-item act terrain-btn'
    + (tool === ('water:' + kind) ? ' on' : '') + '" type="button"'
    + ' data-action="tool" data-tool="water:' + kind + '"'
    + ' title="放一个' + (WATER_KIND_LABEL[kind] || kind) + '水域：' + ((kind === 'pool' || kind === 'sea') ? '点起点 → 点拐点 → 双击 / Enter 闭合' : '点起点 → 点拐点 → 双击 / Enter 结束') + '">'
    + '<span class="shape-glyph" style="color:' + WATER_COLOR + '">≈</span>'
    + '<span>' + (WATER_KIND_LABEL[kind] || kind) + '</span></button>').join('');
  return '<div class="terrain-cat water-cat">'
    + '<div class="tool-sub">水域<span>河 / 渠折线 · 池 / 海多边形</span></div>'
    + '<div class="shape-grid">' + waterButtons + '</div>'
    + '</div>';
}

/** 「内容」切页（2026-12-23 用户定顺序与改名）：旧「玩法机关」标记入口已移除；水域挪到场景页。 */
function contentTabHtml(ctx = {}) {
  const tool = ctx.tool || '';
  const markerButton = (kind) => {
    const st = markerStyle(kind);
    const on = tool === ('marker:' + kind) ? ' on' : '';
    return '<button class="tool-item act terrain-btn' + on + '" type="button"'
      + ' data-action="tool" data-tool="marker:' + esc(kind) + '"'
      + ' title="放一个' + esc(MARKER_KIND_LABEL[kind] || kind) + '标记（在画布上点一下）">'
      + '<span class="shape-glyph" style="color:' + st.color + '">●</span>'
      + '<span>' + esc(MARKER_KIND_LABEL[kind] || kind) + '</span></button>';
  };
  // 触发事件（原「触发区」，TASK-051 §6.1）：顶层集合入口。
  const triggerEventButton = '<button class="tool-item act terrain-btn'
    + (tool === 'trigger-zone' ? ' on' : '') + '" type="button"'
    + ' data-action="tool" data-tool="trigger-zone"'
    + ' title="点一下放一个触发事件：默认体积 6 × 6 × 3 米，中心在落点；名称选填">'
    + '<span class="shape-glyph" style="color:#8f7fff">◫</span><span>触发事件</span></button>';
  // 主列表顺序：敌人投放点在收集前；触发事件在标注后面（原「玩法机关」的位置）。
  // challenge = 旧「玩法机关」内容标记：主列表不再给入口，老关卡已有数据仍保留显示与编辑。
  const railOrder = [
    'spawn', 'checkpoint', 'respawn', 'encounter',
    'collect', 'label', '@trigger-event', 'npc', 'quest',
    'cutscene', 'camera', 'audio', 'interact', 'light',
  ];
  const contentButtons = railOrder.map((key) => {
    if (key === '@trigger-event') return triggerEventButton;
    return markerButton(key);
  }).join('');
  const contentCat = '<div class="terrain-cat">'
    + '<div class="tool-sub">内容<span>点一下放</span></div>'
    + '<div class="shape-grid">' + contentButtons + '</div>'
    + '</div>';
  // 白盒「概念图」：内容是气泡图里已经挂图的气泡（不是自由创建）。选一张 → 画布点一下放一处。
  const conceptBubble = (ctx.doc && ctx.doc.bubble && Array.isArray(ctx.doc.bubble.nodes)) ? ctx.doc.bubble : { nodes: [] };
  const conceptNodes = conceptBubble.nodes.filter((n) => n && conceptOfNode(n).image);
  const conceptImages = ctx.conceptImages || {};
  const conceptPick = String(ctx.conceptPick || '');
  const conceptButtons = conceptNodes.map((node) => {
    const image = conceptOfNode(node).image;
    const info = conceptImages[image];
    const path = bubblePathText(conceptBubble, node);
    const on = tool === 'marker:concept' && conceptPick === String(node.id) ? ' on' : '';
    const thumb = info && info.dataUrl
      ? '<img class="concept-pick-img" src="' + info.dataUrl + '" alt="" />'
      : '<span class="shape-glyph">▧</span>';
    return '<button class="tool-item act terrain-btn concept-pick-btn' + on + '" type="button"'
      + ' data-action="concept-pick" data-bubble="' + esc(node.id) + '"'
      + ' title="用「' + esc(path) + '」这张概念图：先点选，再到画布上点一下放一处">'
      + thumb + '<span>' + esc(path) + '</span></button>';
  }).join('');
  const conceptCat = '<div class="terrain-cat concept-cat">'
    + '<div class="tool-sub">概念图<span>引用气泡图的图 · 点一下放</span></div>'
    + (conceptButtons
      ? '<div class="shape-grid concept-pick-grid">' + conceptButtons + '</div>'
      : '<div class="panel-hint">还没有可引用的概念图：先到「流程图 → 气泡图」给气泡挂概念图。</div>')
    + '</div>';
  // 机关线（2026-12-20 定稿）：只列已「加入本关」的机关设计卡；2026-12-23 起在「机关」小节里
  // 分成「基础机关」「玩法机关」两小组（先后顺序也是用户定的）。
  // 3b-2（2027-01-01 用户确认）：内置 5 个机关不再列在这里 —— 它们的入口是左栏「通道」组 4 个按钮
  // 与「门窗」组的可交互门。判定按**机关设计卡的卡名**（needs[].name），不按副本来源：批次③a 的
  // builtinMechNeedOf（renderer/main.js）就是按卡名找卡的，口径必须一致；用户改了卡名时通道组按钮
  // 会失效，这里必须还能把那张卡列出来当兜底入口（按副本来源隐藏会把它彻底变成放不进画布）。
  const mechNeeds = (((ctx.doc || {}).prototypes || {}).needs || []).filter((n) => n
    && (n.kind === 'basic' || n.kind === 'gameplay') && n.copyId && !isBuiltinMechNeedName(n.name));
  const mechGroup = (kind, label) => {
    const list = mechNeeds.filter((n) => n.kind === kind);
    const buttons = list.map((n) => '<button class="tool-item act terrain-btn'
      + (tool === ('mech:' + n.id) ? ' on' : '') + '" type="button"'
      + ' data-action="tool" data-tool="mech:' + esc(n.id) + '"'
      + ' title="在画布上点一下放一处「' + esc(n.name || n.id) + '」——只摆放，不跑逻辑">'
      + '<span class="shape-glyph" style="color:#e05656">⚙</span><span>' + esc(n.name || n.id) + '</span></button>').join('');
    return '<div class="tool-sub mech-sub">' + label + '</div>'
      + (buttons ? '<div class="shape-grid">' + buttons + '</div>'
        : '<div class="panel-hint">还没有加入本关的' + label + '。</div>');
  };
  // 过滤后一张都不剩（关卡里只有内置 5 个机关，或一张机关卡都没有）时整个小节不显示：
  // 连标题和「还没有可摆的机关」提示都不出（3b-2 用户确认的效果图右半张）。
  const mechCat = mechNeeds.length
    ? '<div class="terrain-cat">'
      + '<div class="tool-sub">机关<span>已加入本关 · 点一下放</span></div>'
      + mechGroup('basic', '基础机关') + mechGroup('gameplay', '玩法机关')
      + '</div>'
    : '';
  return railActiveParts(ctx) + contentCat + conceptCat + mechCat;
}

/** 体验页「引导」区：目的分类筛选 / 分类旁的 ＋ 新建 / 分类管理 / 当前筛选下的三级树（区域 → 路线节点 → 引导）。 */
function guideRailHtml(ctx = {}) {
  const doc = ctx.doc || {};
  const model = ctx.model || {};
  const guides = Array.isArray(model.guides) ? model.guides : [];
  const cats = guideCategoriesOf(doc);
  const filter = String(ctx.guideFilter || '');
  const draft = ctx.guideCatDraft && typeof ctx.guideCatDraft === 'object' ? ctx.guideCatDraft : null;
  const counts = new Map();
  for (const cat of cats) counts.set(cat.id, 0);
  for (const guide of guides) {
    const key = guide.category || '';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const chip = (id, label, count) => `<button class="guide-filter-chip${filter === id ? ' on' : ''}" type="button"
    data-action="guide-filter" data-cat="${esc(id)}" aria-pressed="${filter === id ? 'true' : 'false'}">${esc(label)} <b>${count}</b></button>`;
  const categoryChips = cats.map((cat) => `<span class="guide-filter-wrap">
      ${chip(cat.id, cat.name, counts.get(cat.id) || 0)}
      <button class="guide-new-btn" type="button" data-action="guide-new" data-cat="${esc(cat.id)}"
        title="新建一条「${esc(cat.name)}」引导：在画布上点一下落点">＋</button>
    </span>`).join('');
  const uncategorized = counts.get('') || 0;
  // 清单与视口共用同一个筛选值（state.guideFilter）；这里只用它筛清单，分组口径统一走 guideTree。
  const tree = guideTree(doc, model, { category: filter });
  const guideRow = (guide) => {
    const cat = cats.find((row) => row.id === guide.category) || null;
    const active = Boolean(ctx.selection && ctx.selection.type === 'guide' && ctx.selection.id === guide.id);
    const verdict = guideVerdictOf(guide);
    const verdictLabel = GUIDE_VERDICT_LABEL[verdict] || GUIDE_VERDICT_LABEL[GUIDE_VERDICT_DEFAULT];
    const unbound = !guideBindingNode(doc, guide);
    const warn = guideHasProblems(guide);
    return `<button class="guide-row${active ? ' on' : ''}${warn ? ' has-warn' : ''}" type="button"
        data-action="guide-select" data-id="${esc(guide.id)}"
        title="${esc(guide.id + ' · ' + guideDisplayName(guide) + ' · ' + verdictLabel + (unbound ? ' · 未绑定路线节点' : ''))}">
      <span class="guide-row-dot" aria-hidden="true"></span>
      <span class="guide-row-name">${esc(guideDisplayName(guide))}</span>
      <span class="guide-row-cat">${esc(cat ? cat.name : '未分类')}</span>
      ${warn ? '<span class="guide-row-warn" title="有缺项">!</span>' : ''}
      <span class="guide-row-verdict v-${esc(verdict)}" title="有效性：${esc(verdictLabel)}">${esc(verdictLabel)}</span>
    </button>`;
  };
  // 左栏只留紧凑平铺清单（2026-12-30 按效果图）：状态形状改回小圆点 + 右侧有效性文字；
  // 区域 / 路线节点分组只留在「开发项检查 → 引导清单」里，左栏不再叠两级标题。
  const flatRows = tree.flatMap((area) => area.nodes.flatMap((group) => group.guides));
  const treeHtml = flatRows.map(guideRow).join('');
  const admins = cats.map((cat) => `<div class="guide-cat-row">
      <span class="guide-cat-name">${esc(cat.name)}</span>
      <button class="btn tiny ghost" type="button" data-action="guide-cat-edit" data-id="${esc(cat.id)}">改名</button>
      <button class="btn tiny ghost" type="button" data-action="guide-cat-delete" data-id="${esc(cat.id)}">删除</button>
    </div>`).join('');
  const draftHtml = draft
    ? `<div class="guide-cat-draft">
        <input id="guideCatDraftInput" type="text" maxlength="24" value="${esc(draft.name || '')}" placeholder="分类名" autocomplete="off"/>
        <button class="btn tiny primary" type="button" data-action="guide-cat-save">保存</button>
        <button class="btn tiny ghost" type="button" data-action="guide-cat-cancel">取消</button>
      </div>`
    : '<button class="btn tiny ghost" type="button" data-action="guide-cat-add">＋ 新增分类</button>';
  return `<div class="guide-filters">
      ${chip('', '全部', guides.length)}
      ${categoryChips}
      ${uncategorized ? chip('__none__', '未分类', uncategorized) : ''}
    </div>
    <div class="guide-list">${treeHtml ? `<div class="guide-tree">${treeHtml}</div>` : `<div class="exp-guide-empty">${filter ? '这个分类下还没有引导目的。' : '还没有引导目的。点一个分类旁的 ＋，再在画布上点落点。'}</div>`}</div>
    <details class="guide-cat-admin"${draft ? ' open' : ''}>
      <summary>管理目的分类</summary>
      ${admins}${draftHtml}
    </details>`;
}

/** 体验页「目标设计」区（2026-12-30 用户定稿）：排在「路线节点」上面；紧凑排法。 */
function goalRailHtml(ctx = {}) {
  const doc = ctx.doc || {};
  const mids = midGoalsOf(doc);
  const threshold = midHeightOf(doc);
  const selId = ctx.selection && ctx.selection.type === 'goal-mid' ? String(ctx.selection.id || '') : '';
  const placing = Boolean(ctx.goalPlace);
  const rows = mids.map((mid) => {
    const id = String(mid.id || '');
    const no = midGoalDisplayNo(doc, id);
    const text = midGoalText(mid).trim();
    const needs = midGoalDraftProblems(doc, mid);
    return `<button type="button" class="g-item${id === selId ? ' sel' : ''}" data-goal-rail="select" data-id="${esc(id)}"
        title="选中并跳到这个中期目标${needs.length ? '；待补：' + esc(needs.join('、')) : ''}">
        <span class="g-id">${esc(no)}</span>
        <span class="g-name">${esc(text || '（空）点击填写')}</span>
        ${needs.length ? `<span class="g-need" title="待补：${esc(needs.join('、'))}"></span>` : ''}
      </button>`;
  }).join('');
  return `<div class="goal-group">
    <div class="gs-head">
      <span class="r-sec"><span class="gstar">✦</span>目标设计</span>
      <button type="button" class="g-add${placing ? ' on' : ''}" data-goal-rail="add"
        title="${placing ? '正在放点：在 2D / 3D 地图外点一下；Esc 取消' : '进入放点：在 2D / 3D 的地图外点一下放一个中期目标'}">${placing ? '放点中… Esc 取消' : '＋ 中期目标'}</button>
    </div>
    <div class="g-height"><label for="goal-mid-height">3D 显示高度</label>
      <span class="g-inwrap"><input id="goal-mid-height" type="number" min="0" step="1" data-goal-rail="height"
        value="${esc(String(threshold))}" aria-label="3D 显示高度（米）"/> 米</span></div>
    <div class="g-list">
      ${rows || '<div class="g-empty">还没有中期目标。点右上角「＋ 中期目标」，在 2D / 3D 地图外点一下。</div>'}
    </div>
  </div>`;
}

/** 「体验」切页：目标设计 + 路线 + 引导（目的分类 / 创建 / 筛选查看）。 */
function expTabHtml(ctx = {}) {
  const goalBlock = `<div class="terrain-cat exp-goal">
    ${goalRailHtml(ctx)}
  </div>`;
  const routeBlock = `<div class="terrain-cat exp-route">
    <div class="tool-sub">路线节点</div>
    ${routeRailHtml(ctx)}
  </div>`;
  // 引导子节点总开关（标题行右侧的小眼睛）：默认只在选中一条引导时显示它的子节点。
  const guideChildrenOn = Boolean(ctx.guideChildrenOn);
  const guideBlock = `<div class="terrain-cat exp-guide">
    <div class="tool-sub"><span class="tool-sub-name">引导</span>
      <button class="ref-eye guide-children-eye${guideChildrenOn ? ' on' : ''}" type="button" data-action="guide-children-toggle"
        aria-pressed="${guideChildrenOn ? 'true' : 'false'}"
        title="${guideChildrenOn ? '隐藏所有引导的子节点' : '显示所有引导的子节点（平时只在选中一条引导时显示）'}">${guideChildrenOn ? '◉' : '○'}</button></div>
    ${guideRailHtml(ctx)}
  </div>`;
  return railActiveParts(ctx) + goalBlock + routeBlock + guideBlock;
}

// ---------------------------------------------------------------------------
// 路线（体验层 · 节点序列）：左栏清单 + 右栏属性卡（节点、情绪点编辑）
// ---------------------------------------------------------------------------

/** 路线节点类型色：走主题变量（与 2D / 3D 同一份 --canvas-route-*）。 */
function routeColorVar(kind) {
  return 'var(--canvas-' + routeNodeKindStyle(kind).paletteKey + ')';
}

/** 体验页「路线节点」区：四种节点放置按钮 + 类型过滤（路线清单不再放左栏）。 */
function routeRailHtml(ctx = {}) {
  const tool = ctx.routeTool || { mode: '', kind: 'main' };
  const filter = ctx.routeFilter || 'all';
  const filters = Array.isArray(ctx.routeFilters) && ctx.routeFilters.length ? ctx.routeFilters : ROUTE_FILTERS;
  // 左栏紧凑排法（2026-12-30）：按钮只放短名；完整类型名留在 title 里。
  const shortLabel = { main: '主线', secondary: '支路', capillary: '毛细', special: '特殊' };
  const placeBtns = ROUTE_NODE_KINDS.map((row) => {
    const on = tool.mode === 'place' && tool.kind === row.value;
    return `<button class="btn tiny route-place-btn${on ? ' on' : ''}" type="button" data-action="route-tool-place"
      data-kind="${esc(row.value)}" aria-pressed="${on ? 'true' : 'false'}"
      title="进入「放${esc(row.label)}」：左键在场景里点一下放一个，连续放自动连线 · Esc / 右键结束">
      <span class="route-row-dot" style="background:${esc(routeColorVar(row.value))}"></span>${esc(shortLabel[row.value] || row.label)}</button>`;
  }).join('');
  const filterBtns = filters.map((row, index) => {
    const on = filter === row.value;
    return `${index ? '<span class="route-filter-sep">·</span>' : ''}<button class="btn tiny ghost route-filter-btn${on ? ' on' : ''}" type="button" data-action="route-filter"
      data-value="${esc(row.value)}" aria-pressed="${on ? 'true' : 'false'}">${esc(row.label)}</button>`;
  }).join('');
  return `<div class="row-actions route-place-row">${placeBtns}</div>
    ${tool.mode === 'connect' ? '<div class="route-picking-tip">连线中：点已有节点连上 / 点空地新建同类型节点并连上 · <kbd>Esc</kbd> / 右键结束</div>' : ''}
    <div class="row-actions route-filter-row"><span class="muted small">显示</span>${filterBtns}</div>`;
}

/** 右栏「路线节点」属性卡：名称 / 类型（四种）/ 起点终点 / 情绪词 / 拉线与引导 / 删除。 */
function routeNodePanel(ctx, node) {
  const id = String(node.id || '');
  const kind = String(node.kind || 'main');
  const emotion = Array.isArray(node.emotion) ? node.emotion : [];
  const coord = (n) => String(Math.round(Number(n) * 100) / 100);
  const kindOptions = ROUTE_NODE_KINDS.map((row) => `<option value="${esc(row.value)}"${row.value === kind ? ' selected' : ''}>${esc(row.label)}</option>`).join('');
  const emotionRows = emotion.map((row, index) => {
    const label = String((row && row.label) || '');
    const custom = !ROUTE_EMOTION_WORDS.includes(label);
    const opts = ROUTE_EMOTION_WORDS.map((word) => `<option value="${esc(word)}"${word === label ? ' selected' : ''}>${esc(word)}</option>`).join('')
      + (custom ? `<option value="${esc(label)}" selected>${esc(label)}（自定义）</option>` : '');
    return `<div class="route-emotion-row" data-route-emotion="${index}">
        <select data-action="route-node-emotion-label" data-id="${esc(id)}" data-index="${index}" aria-label="情绪词">${opts}</select>
        <input type="text" data-action="route-node-emotion-custom" data-id="${esc(id)}" data-index="${index}"
          value="${esc(custom ? label : '')}" placeholder="自定义词" autocomplete="off" aria-label="自定义情绪词"/>
        <button class="btn tiny ghost" type="button" data-action="route-node-emotion-remove" data-id="${esc(id)}" data-index="${index}"
          title="删掉这个词">×</button>
      </div>`;
  }).join('');
  const areaText = node.areaId ? '区域 ' + String(node.areaId) : '未归属区域';
  return `<section class="panel route-panel" data-route-node="${esc(id)}" data-route-kind="${esc(kind)}">
    <h3>${esc(routeNodeTitle(node))} <span class="route-kind-tag">${esc(ROUTE_NODE_KIND_LABEL[kind] || kind)}</span> <code>${esc(id)}</code>
      <button class="btn tiny" type="button" data-action="route-jump" data-type="route-node" data-id="${esc(id)}"
        title="跳到 3D 并聚焦这个节点">跳转</button></h3>
    <div class="field"><label for="route-node-name">节点名称</label>
      <input id="route-node-name" type="text" data-action="route-node-field" data-field="name" data-id="${esc(id)}"
        value="${esc(node.name || '')}" placeholder="节点名" autocomplete="off"/></div>
    <div class="field"><label>节点类型</label>
      <select data-action="route-node-field" data-field="kind" data-id="${esc(id)}" aria-label="节点类型">${kindOptions}</select></div>
    <div class="row-actions route-actions">
      <label class="check"><input type="checkbox" data-action="route-node-field" data-field="start" data-id="${esc(id)}"${node.start ? ' checked' : ''}/> 起点</label>
      <label class="check"><input type="checkbox" data-action="route-node-field" data-field="end" data-id="${esc(id)}"${node.end ? ' checked' : ''}/> 终点</label>
    </div>
    <div class="muted small route-status">位置 x=${coord(node.x)}, y=${coord(node.y)}, z=${coord(node.z)} · ${esc(areaText)}</div>
    <div class="route-emotions">${emotionRows}
      <button class="btn tiny ghost route-emotion-add" type="button" data-action="route-node-emotion-add" data-id="${esc(id)}"
        title="在这个节点上加一个情绪词">＋ 情绪词</button>
    </div>
    <div class="row-actions route-footer">
      <button class="btn tiny primary" type="button" data-action="route-node-connect" data-id="${esc(id)}"
        title="从这个节点拉线（等同按 R）">从这里拉线（R）</button>
      <button class="btn tiny" type="button" data-action="route-node-add-guide" data-id="${esc(id)}"
        title="在这个节点上新建一条引导（落点 = 节点位置，并绑定到这个节点）">＋ 在此节点加引导</button>
      <button class="btn tiny danger" type="button" data-action="route-node-delete" data-id="${esc(id)}"
        title="删掉这个节点和与它相连的线段（挂在上面的引导变成未绑定）">删除节点</button>
    </div>
    <div class="muted small">情绪词五档：${esc(ROUTE_EMOTION_WORDS.join(' / '))}，也可手写自定义词（只记词，不记强度）</div>
  </section>`;
}

/** 右栏「路线线段」属性卡：方向（双向 / 单向）/ 反转 / 删除。线段不存类型，画法取两端节点里更细的那个。 */
function routeEdgePanel(ctx, edge) {
  const id = String(edge.id || '');
  const oneWay = edge.oneWay === true;
  const kind = String(edge.kind || 'main');
  const detail = routeEdgeDetail(ctx.doc || {}, edge) || (oneWay ? '单向' : '双向');
  return `<section class="panel route-panel" data-route-edge="${esc(id)}" data-route-kind="${esc(kind)}">
    <h3>线段 <span class="route-kind-tag">${esc(ROUTE_NODE_KIND_LABEL[kind] || kind)}</span> <code>${esc(id)}</code>
      <button class="btn tiny" type="button" data-action="route-jump" data-type="route-edge" data-id="${esc(id)}"
        title="跳到 3D 并聚焦这条线段">跳转</button></h3>
    <div class="muted small route-status">${esc(detail)} · ${esc(String(edge.a || ''))} → ${esc(String(edge.b || ''))}</div>
    <div class="row-actions route-actions">
      <button class="btn tiny" type="button" data-action="route-edge-oneway" data-id="${esc(id)}"
        title="切换单向 / 双向（等同按 T）">${oneWay ? '改成双向' : '改成单向'}（T）</button>
      <button class="btn tiny" type="button" data-action="route-edge-reverse" data-id="${esc(id)}"${oneWay ? '' : ' disabled'}
        title="反转方向（等同 Shift+T）">反转方向（Shift+T）</button>
      <button class="btn tiny danger" type="button" data-action="route-edge-delete" data-id="${esc(id)}"
        title="只删这条线段，两端节点留着">删除线段</button>
    </div>
    <div class="muted small">线段不存类型：画法取两端节点里更细的那个（主线最粗，毛细最细，特殊优先）。</div>
  </section>`;
}

/** 白盒左栏下方切页内容（`#contentRail` 的 innerHTML）：按 ctx.railTab 分 场景 / 内容 / 体验。 */
export function terrainContentHtml(ctx = {}) {
  const model = ctx.model;
  if (!model) return '';
  const tab = RAIL_TABS.some((item) => item.id === ctx.railTab) ? ctx.railTab : 'scene';
  if (tab === 'content') return contentTabHtml(ctx);
  if (tab === 'exp') return expTabHtml(ctx);
  return sceneTabHtml(ctx);
}

/** 关卡骨架模式（2026-12-19）：左栏只留 房间 / 平台（含自定义）与通道，外加出生点 / 存档点。
 *  和「白盒」是同一份数据，只是可看可改的范围缩小到这几样。 */
export function skeletonRailHtml(ctx = {}) {
  const tool = ctx.tool || '';
  const def = (id) => TOOLS.find((item) => item.id === id) || null;
  const btn = (id) => {
    const item = def(id);
    if (!item) return '';
    return `<button class="tool-item act terrain-btn${tool === id ? ' on' : ''}" type="button"
      data-action="tool" data-tool="${esc(id)}" title="${esc(item.hint || item.label)}">
      <span class="shape-glyph">${item.glyph || '▢'}</span><span>${esc(item.label)}</span>
    </button>`;
  };
  const markers = (((ctx.doc || {}).birdseye || {}).markers || []);
  const spawnCount = markers.filter((m) => m && m.kind === 'spawn').length;
  const ckCount = markers.filter((m) => m && m.kind === 'checkpoint').length;
  const markerBtn = (kind, label, color, disabled, title) => `<button
      class="tool-item act terrain-btn${tool === ('marker:' + kind) ? ' on' : ''}" type="button"
      data-action="tool" data-tool="marker:${esc(kind)}" ${disabled ? 'disabled' : ''} title="${esc(title)}">
      <span class="shape-glyph" style="color:${color}">●</span><span>${esc(label)}</span>
    </button>`;
  const spawnBtn = markerBtn('spawn', '出生点', markerStyle('spawn').color || '#3ddc84', spawnCount > 0,
    spawnCount > 0
      ? '全工作台只允许一个出生点：先删掉现有的才能再放'
      : '在画布上点一下放出生点（全工作台只允许一个）');
  const ckBtn = markerBtn('checkpoint', '存档点', markerStyle('checkpoint').color || '#58c4ff', false,
    '在画布上点一下放存档点（个数不限）');
  const countLine = `<div class="panel-hint">出生点 ${spawnCount} 个 · 存档点 ${ckCount} 个</div>`;
  return `${railActiveParts(ctx)}
    <div class="terrain-cat">
      <div class="tool-sub">房间</div>
      <div class="shape-grid">${btn('room')}${btn('polyroom')}</div>
    </div>
    <div class="terrain-cat">
      <div class="tool-sub">平台</div>
      <div class="shape-grid">${btn('platform')}${btn('polyplatform')}</div>
    </div>
    <div class="terrain-cat">
      <div class="tool-sub">通道</div>
      <div class="shape-grid one">${btn('corridor')}</div>
    </div>
    <div class="terrain-cat">
      <div class="tool-sub">出生点 / 存档点</div>
      <div class="shape-grid">${spawnBtn}${ckBtn}</div>
      ${countLine}
    </div>
    <div class="panel-hint">关卡骨架只显示房间、平台、通道和出生点 / 存档点，跟白盒是同一份数据。</div>`;
}

/** 引导清单的计算结果（2026-12-25 改版）：正文与左侧导航共用同一份；分组统一走 guideTree（区域 → 路线节点 → 引导）。 */
function guideCheckModel(ctx) {
  const model = ctx.model || {};
  const doc = ctx.doc || {};
  const guides = Array.isArray(model.guides) ? model.guides : [];
  const cats = guideCategoriesOf(doc);
  const filters = ctx.guideFilters && typeof ctx.guideFilters === 'object' ? ctx.guideFilters : {};
  // 区域口径与清单分组统一走 guideListAreaId（已绑定 = 绑定节点所在区域，未绑定 = 落点所在区域）：
  // 汇总「按区域」/ 左侧导航 / 清单分组三处共用这一份，不再各算各的。
  const areaOf = (guide) => guideListAreaId(doc, model, guide);
  const areaIds = [];
  for (const area of (model.areas || [])) if (area && area.id && !areaIds.includes(area.id)) areaIds.push(area.id);
  for (const guide of guides) {
    const key = areaOf(guide);
    if (key && !areaIds.includes(key)) areaIds.push(key);
  }
  const unassignedCount = guides.filter((guide) => !areaOf(guide)).length;
  const tree = guideTree(doc, model, filters);
  return { doc, guides, cats, filters, areaIds, unassignedCount, tree, areaOf };
}

/** 引导清单的左侧导航：按区域分组（带条数）；没有条目就不给导航。 */
function guideCheckNavGroups(ctx) {
  const { tree } = guideCheckModel(ctx);
  if (!tree.length) return [];
  return [{ title: '区域', items: tree.map((area, index) => ({
    label: area.areaTitle,
    target: `gc-area-${index}`,
    count: area.nodes.reduce((sum, group) => sum + group.guides.length, 0),
  })) }];
}

/** 引导清单（开发项检查的子页）：汇总（目的分类 / 区域）+ 四个筛选（分类 / 有效性 / 完成度 / 搜索）+
 *  按「区域 → 路线节点 → 引导」分组的清单（可跳转 / 行内改有效性 / 完成度 / 理由 / 制作备注 / 缺项提示）。 */
function guideCheckBody(ctx) {
  const { doc, guides, cats, filters, areaIds, unassignedCount, tree, areaOf } = guideCheckModel(ctx);
  const fCat = String(filters.category || '');
  const fVerdict = String(filters.verdict || '');
  const fDev = String(filters.devStatus || '');
  const openNotes = new Set(Array.isArray(ctx.devCheckOpenNotes) ? ctx.devCheckOpenNotes : []);

  const statCells = (list) => {
    const counts = { pending: 0, valid: 0, invalid: 0 };
    for (const guide of list) counts[guide.verdict] = (counts[guide.verdict] || 0) + 1;
    return `<td>${list.length}</td><td class="gc-num-pending">${counts.pending}</td><td class="gc-num-valid">${counts.valid}</td><td class="gc-num-invalid">${counts.invalid}</td>`;
  };
  const catRows = cats.map((cat) => `<tr><th>${esc(cat.name)}</th>${statCells(guides.filter((g) => g.category === cat.id))}</tr>`).join('');
  const uncategorized = guides.filter((g) => !g.category || !cats.some((cat) => cat.id === g.category));
  const areaRows = areaIds.map((areaId) => `<tr><th>${esc(guideAreaTitle(doc, areaId))}</th>${statCells(guides.filter((g) => areaOf(g) === areaId))}</tr>`).join('')
    + (unassignedCount ? `<tr><th>未归属区域</th>${statCells(guides.filter((g) => !areaOf(g)))}</tr>` : '');
  const summary = `<div class="gc-summary">
    <div class="gc-summary-block">
      <h3>按目的分类</h3>
      <table class="gc-summary-table"><thead><tr><th>目的分类</th><th>共</th><th>待检查</th><th>有效</th><th>无效</th></tr></thead>
        <tbody>${catRows}${uncategorized.length ? `<tr><th>未分类</th>${statCells(uncategorized)}</tr>` : ''}
          <tr class="gc-sum-total"><th>合计</th>${statCells(guides)}</tr></tbody></table>
    </div>
    <div class="gc-summary-block">
      <h3>按区域</h3>
      <table class="gc-summary-table"><thead><tr><th>区域</th><th>共</th><th>待检查</th><th>有效</th><th>无效</th></tr></thead>
        <tbody>${areaRows || '<tr><td colspan="5" class="muted">还没有引导目的</td></tr>'}</tbody></table>
    </div>
  </div>`;
  const opt = (value, label, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`;
  const filterBar = `<div class="gc-filters">
    <label>目的分类<select data-action="gc-filter" data-key="category">${opt('', '全部', fCat)}${cats.map((cat) => opt(cat.id, cat.name, fCat)).join('')}${opt('__none__', '未分类', fCat)}</select></label>
    <label>有效性<select data-action="gc-filter" data-key="verdict">${opt('', '全部', fVerdict)}${GUIDE_VERDICTS.map((row) => opt(row.value, row.label, fVerdict)).join('')}</select></label>
    <label>完成度<select data-action="gc-filter" data-key="devStatus">${opt('', '全部', fDev)}${GUIDE_DEV_STATUSES.map((row) => opt(row.value, row.label, fDev)).join('')}</select></label>
    <label>搜索<input type="text" data-action="gc-filter" data-key="q" value="${esc(filters.q || '')}" placeholder="名称 / 意图" autocomplete="off"/></label>
  </div>`;

  if (!guides.length) {
    return `${summary}${filterBar}<div class="devcheck-empty">
      <h3>还没有引导目的</h3>
      <div class="muted">到「白盒」页签的左栏「体验」→「引导」：点一个目的分类旁的 ＋，在画布上点一下落点。</div>
    </div>`;
  }
  const itemHtml = (guide) => {
    const cat = cats.find((row) => row.id === guide.category) || null;
    const verdict = guide.verdict || GUIDE_VERDICT_DEFAULT;
    const devStatus = guide.devStatus || 'not_started';
    const children = Array.isArray(guide.children) ? guide.children : [];
    const unbound = !guideBindingNode(doc, guide);
    const vOpts = GUIDE_VERDICTS
      .map((row) => `<option value="${esc(row.value)}"${row.value === verdict ? ' selected' : ''}>${esc(row.label)}</option>`).join('');
    const dOpts = GUIDE_DEV_STATUSES
      .map((row) => `<option value="${esc(row.value)}"${row.value === devStatus ? ' selected' : ''}>${esc(row.label)}</option>`).join('');
    const problems = Array.isArray(guide.problems) ? guide.problems : [];
    // 理由默认收起：判无效要写、或已经写过才出现；已写的显示成一行灰字，点一下展开编辑。
    const noteText = String(guide.verdictNote || '');
    let reasonHtml = '';
    if (openNotes.has(`guide:${guide.id}`) || (verdict === 'invalid' && !noteText)) {
      reasonHtml = `<label class="gc-field gc-reason">理由
          <input type="text" data-action="gc-verdict-note" data-id="${esc(guide.id)}" value="${esc(guide.verdictNote || '')}"
            placeholder="无效必须写一句理由" autocomplete="off"/></label>`;
    } else if (noteText) {
      reasonHtml = `<button type="button" class="gc-reason-summary" data-action="gc-verdict-note-open" data-id="${esc(guide.id)}"
          title="点一下展开编辑">理由：${esc(noteText)}</button>`;
    }
    const devNoteHtml = devStatus === GUIDE_DEV_STATUS_DOING ? `<label class="gc-field gc-devnote">进行中备注
          <input type="text" data-action="gc-devnote" data-id="${esc(guide.id)}" value="${esc(guide.devNote || '')}"
            placeholder="写点备注（可选）" autocomplete="off"/></label>` : '';
    const notesHtml = reasonHtml || devNoteHtml ? `<div class="gc-item-row gc-notes">${reasonHtml}${devNoteHtml}</div>` : '';
    const goalOwnerLabel = midGoalLabel(doc, guideMidGoalIdOf(guide)) || '未归属';
    return `<div class="gc-item v-${esc(verdict)}${guideHasProblems(guide) ? ' has-warn' : ''}" data-guide-id="${esc(guide.id)}">
      <div class="gc-item-main">
        <span class="guide-state-shape gc-state-shape is-${esc(guideStateShape(guide))}" title="有效性：${esc(GUIDE_VERDICT_LABEL[verdict] || verdict)}"></span>
        <span class="gc-name" title="${esc(guideDisplayName(guide))}">${esc(guideDisplayName(guide))}</span>
        <span class="gc-sub">${esc(guide.id)} · ${esc(cat ? cat.name : '未分类')}${unbound ? ' · 未绑定' : ''} · ${children.length} 个子节点 · 所属中期目标：${esc(goalOwnerLabel)}</span>
      </div>
      <div class="gc-item-ops">
        <label class="gc-field">有效性
          <select data-action="gc-verdict" data-id="${esc(guide.id)}" data-gc-verdict="${esc(verdict)}" aria-label="「${esc(guideDisplayName(guide))}」的有效性">${vOpts}</select></label>
        <label class="gc-field">完成度
          <select data-action="gc-devstatus" data-id="${esc(guide.id)}" data-gc-dev="${esc(devStatus)}" aria-label="「${esc(guideDisplayName(guide))}」的完成度">${dOpts}</select></label>
        <button class="dc-jump" type="button" data-action="gc-jump" data-id="${esc(guide.id)}"
          title="跳转到白盒 3D 并自动聚焦「${esc(guideDisplayName(guide))}」">跳转</button>
      </div>
      ${guide.intent ? `<div class="gc-intent">意图：${esc(guide.intent)}</div>` : ''}
      ${notesHtml}
      ${problems.length ? `<div class="gc-problems">⚠ ${problems.map((p) => esc(p)).join('；')}</div>` : ''}
    </div>`;
  };
  const groupsHtml = tree.map((area, index) => {
    const total = area.nodes.reduce((sum, group) => sum + group.guides.length, 0);
    return `<section class="gc-group" id="gc-area-${index}" data-gc-area="${esc(area.areaId)}">
      <h3 class="gc-group-head">${esc(area.areaTitle)} <span class="gc-group-count">${total}</span></h3>
      ${area.nodes.map((group) => `<div class="gc-route-group">
          <h4 class="gc-route-head">${esc(group.nodeName)}
            ${group.unbound ? '<span class="guide-unbound-badge">未绑定</span>' : `<span class="gc-route-kind">${esc(ROUTE_NODE_KIND_LABEL[group.kind] || group.kind || '')}</span>`}
            <span class="gc-route-count">${group.guides.length}</span></h4>
          ${group.guides.map(itemHtml).join('')}
        </div>`).join('')}
    </section>`;
  }).join('');
  return `${summary}${filterBar}
    <div class="gc-list" aria-label="引导清单">${groupsHtml || '<div class="muted"><p>没有符合筛选条件的引导目的。</p></div>'}</div>`;
}

/** 左侧快捷跳转的一条：点一下滚到当前子页里对应的 id（事件在 main.js 统一委托）。 */
function dcNavLinkHtml(label, target, count = null) {
  return `<button type="button" class="dc-nav-link" data-action="devcheck-goto" data-target="${esc(target)}" title="跳到「${esc(label)}」">
    <span class="dc-nav-label">${esc(label)}</span>${count == null ? '' : `<span class="dc-nav-count">${esc(String(count))}</span>`}</button>`;
}

/** 开发项检查左侧快捷跳转导航：每个子页都有，同样的位置和样式。 */
function devCheckNavHtml(groups) {
  const body = (groups || []).filter((group) => group && group.items && group.items.length).map((group) => `${group.title ? `<div class="dc-nav-group">${esc(group.title)}</div>` : ''}
    ${group.items.map((item) => dcNavLinkHtml(item.label, item.target, item.count)).join('')}`).join('');
  return `<aside class="dc-nav" aria-label="开发项检查快捷跳转">
    <div class="dc-nav-head"><span class="dc-nav-title">快捷跳转</span>
      <button type="button" class="dc-nav-top" data-action="devcheck-goto" data-target="dc-top" title="回到这一页的顶部">↑ 顶部</button></div>
    ${body ? `<nav class="dc-nav-list">${body}</nav>` : '<div class="dc-nav-empty">这一页暂时没有可跳转的条目。</div>'}
  </aside>`;
}

/** 开发项检查页壳：左＝快捷跳转导航；右＝吸顶的子页页签 → 正文（不再显示页头文字）。 */
function devCheckShell(tabActive, tabbar, body, navGroups) {
  return `<div class="devcheck" data-dc-tab="${esc(tabActive)}">
    ${devCheckNavHtml(navGroups)}
    <div class="dc-main" id="dc-top">${tabbar}${body}</div>
  </div>`;
}

/**
 * 「开发项检查（F5）」页签的正文：区域（1 级）→ 房间（2 级）→ 内容名称（3 级）三级树。
 * 每个内容右侧一个「跳转」按钮（data-action="devcheck-jump" + data-id）；区域 / 房间行点一下收起 / 展开。
 * 收起状态在 ctx.devCheckCollapsed（state 里保存）→ 从别的页签切回来看到的还是同一屏。
 * 2026-12-18：每条内容加「完成度」下拉（未开始 / 等资源 / 进行中 / 已完成）；
 * 只有进行中才显示备注输入框（data-action="devcheck-note"）。
 * 2026-12-19：页内顶部两个子页「内容投放」「引导清单」；引导清单是目的分类 / 区域汇总 + 筛选 + 行内改有效性 / 完成度。
 * 2026-12-22：去掉页头文字，只留吸顶的页签；左侧加当前子页的快捷跳转导航。
 * 2026-12-23：引导清单从阶段查看提出，单独成第 4 个页签（阶段查看 → 原型需求 → 内容投放 → 引导清单）。
 */
export function devCheckHtml(ctx = {}) {
  const model = ctx.model;
  if (!model) {
    return `<div class="devcheck devcheck-solo"><div class="devcheck-empty">
      <h3>还没有打开关卡</h3>
      <div class="muted">点顶栏「打开工程…」或「打开关卡…」；打开后这里会按 区域 → 房间 → 内容 罗列所有内容投放。</div>
    </div></div>`;
  }
  const rawTab = String(ctx.devCheckTab || 'stages');
  const tab = ['content', 'guides', 'mechanisms', 'abilities', 'stages', 'prototypes'].includes(rawTab) ? rawTab : 'stages';
  const tabActive = tab === 'mechanisms' || tab === 'abilities' ? 'prototypes' : tab;
  const tabbar = (actions = '') => `<div class="dc-tabbar">
    <div class="dc-tabs" role="tablist" aria-label="开发项检查子页">
      <button class="dc-tab${tabActive === 'stages' ? ' on' : ''}" type="button" role="tab" aria-selected="${tabActive === 'stages' ? 'true' : 'false'}"
        data-action="devcheck-tab" data-tab="stages">阶段查看</button>
      <button class="dc-tab${tabActive === 'prototypes' ? ' on' : ''}" type="button" role="tab" aria-selected="${tabActive === 'prototypes' ? 'true' : 'false'}"
        data-action="devcheck-tab" data-tab="prototypes">原型需求</button>
      <button class="dc-tab${tabActive === 'content' ? ' on' : ''}" type="button" role="tab" aria-selected="${tabActive === 'content' ? 'true' : 'false'}"
        data-action="devcheck-tab" data-tab="content">内容投放</button>
      <button class="dc-tab${tabActive === 'guides' ? ' on' : ''}" type="button" role="tab" aria-selected="${tabActive === 'guides' ? 'true' : 'false'}"
        data-action="devcheck-tab" data-tab="guides">引导清单</button>
    </div>
    ${actions ? `<div class="dc-tabbar-actions">${actions}</div>` : ''}
  </div>`;
  const protoCounts = () => {
    const doc = ctx.doc || {};
    const basic = buildProtoCheckRows(doc, 'basic').length;
    const gameplay = buildProtoCheckRows(doc, 'gameplay').length;
    const ability = buildProtoCheckRows(doc, 'ability').length;
    return { basic, gameplay, ability, mech: basic + gameplay, total: basic + gameplay + ability };
  };
  if (tab === 'prototypes') {
    const counts = protoCounts();
    const nav = [{ title: '需求分类', items: [
      { label: '基础机关', target: 'dc-group-basic', count: counts.basic },
      { label: '玩法机关', target: 'dc-group-gameplay', count: counts.gameplay },
      { label: '角色能力', target: 'dc-group-ability', count: counts.ability },
    ] }];
    const actions = '<button class="btn tiny" type="button" data-action="proto-open">打开原型库</button>';
    return devCheckShell('prototypes', tabbar(actions), `${protoNeedsHtml(ctx, 'mechanisms')}${protoNeedsHtml(ctx, 'abilities')}`, nav);
  }
  if (tab === 'stages') {
    const sc = ctx.stageCheck || {};
    const nav = [
      { title: '阶段', items: STAGE_CHECKLIST.stages.map((stage) => ({
        label: `${stage.number == null ? '' : String(stage.number) + ' · '}${stage.name}`,
        target: `sc-stage-${stage.id}`,
      })) },
    ];
    const notice = `${sc.loading ? '<p class="sc-loading">正在读报告与工程文件…</p>' : ''}${sc.error ? `<p class="sc-error">证据读不到：${esc(sc.error)}（自动项先不亮，仍可手点）</p>` : ''}`;
    const actions = '<button type="button" class="sc-goto" data-action="stage-refresh">重新读证据</button>';
    return devCheckShell('stages', tabbar(actions), `${notice}${stageCheckBody(ctx)}`, nav);
  }
  if (tab === 'mechanisms' || tab === 'abilities') {
    const counts = protoCounts();
    const nav = tab === 'mechanisms'
      ? [{ title: '机关分类', items: [
          { label: '基础机关', target: 'dc-group-basic', count: counts.basic },
          { label: '玩法机关', target: 'dc-group-gameplay', count: counts.gameplay },
        ] }]
      : [{ title: '需求分类', items: [{ label: '角色能力', target: 'dc-group-ability', count: counts.ability }] }];
    const actions = '<button class="btn tiny" type="button" data-action="proto-open">打开原型库</button>';
    return devCheckShell(tabActive, tabbar(actions), `<div data-dc-proto="${tab}">${protoNeedsHtml(ctx, tab)}</div>`, nav);
  }
  if (tab === 'guides') {
    return devCheckShell(tabActive, tabbar(), guideCheckBody(ctx), guideCheckNavGroups(ctx));
  }
  const tree = buildDevCheckTree(model, (kind) => MARKER_KIND_LABEL[kind] || kind);
  const collapsed = new Set(Array.isArray(ctx.devCheckCollapsed) ? ctx.devCheckCollapsed : []);
  const tierPairs = ENCOUNTER_TIER_OPTIONS.map(([value, label]) => [value, label]);
  const tierOptionsHtml = (current = '') => tierPairs
    .map(([value, label]) => `<option value="${value}"${value === current ? ' selected' : ''}>${label}</option>`).join('');
  const areaOptions = (Array.isArray(model.areas) ? model.areas : []).filter((a) => a && a.id)
    .map((a) => `<option value="${esc(a.id)}">${esc(a.id)}${a.name ? ' ' + esc(a.name) : ''}</option>`).join('');
  // 新建投放点必须关联怪物设计（新建时不传 tier；建完用 linkMarkerToDesign 关联）。
  const designList = monsterDesignsOf(ctx.doc);
  const designOptions = designList.map((design) => {
    const name = String(design.name == null ? '' : design.name).trim();
    return `<option value="${esc(name)}">${esc(name)} · ${esc(MONSTER_TIER_LABELS[design.tier] || '—')}</option>`;
  }).join('');
  const addMonsterHtml = `<details class="dc-addbox" id="dc-addbox">
    <summary>＋ 添加怪物投放（回改）</summary>
    <div class="dc-addrow">
      <select data-dc-add="area" aria-label="怪物投放所属区域"><option value="">选区域</option>${areaOptions}</select>
      <select data-dc-add="design" aria-label="关联怪物设计">${designList.length ? '<option value="">选怪物设计</option>' + designOptions : '<option value="">还没有怪物设计</option>'}</select>
      <button type="button" class="dc-jump" data-action="dc-add-encounter">添加怪物投放</button>
      <button type="button" class="dc-jump" data-action="dc-goto-design" title="到「内容设计 → 怪物设计」新建一条设计">去怪物设计页面</button>
    </div>
    <p class="dc-hint">新投放点必须关联怪物设计：类型 / 攻击方式 / 主动被动 / 体型由设计带入（这里不再选档位）。定位默认「驻守」；落点是区域中心地面，放完可在白盒 3D 拖到位置。删怪物用每条的「删除」。</p>
  </details>`;
  const mechDrop = mechanismDropHtml(ctx);
  const nav = [
    { title: '', items: [{ label: '添加怪物投放', target: 'dc-addbox' }] },
    { title: '区域', items: tree.areas.map((area, index) => ({ label: area.name, target: `dc-area-${index}`, count: area.count })) },
    ...(mechDrop ? [{ title: '机关', items: [{ label: '机关投放（逐区）', target: 'dc-mech-drop' }] }] : []),
  ];
  if (!tree.total) {
    const body = `${addMonsterHtml}<div class="devcheck-empty">
      <h3>还没有内容物投放</h3>
      <div class="muted">到「白盒」页签的左栏「内容」里点一种标记，在画布上放一个。</div>
    </div>${mechDrop}`;
    return devCheckShell('content', tabbar(), body, nav);
  }
  const markerOf = (id) => (((ctx.doc || {}).birdseye || {}).markers || []).find((m) => m && m.id === id) || null;
  const itemHtml = (item) => {
    const doing = item.devStatus === DEV_CHECK_STATUS_DOING;
    const statusOptions = DEV_CHECK_STATUSES
      .map((status) => `<option value="${esc(status.value)}"${status.value === item.devStatus ? ' selected' : ''}>${esc(status.label)}</option>`)
      .join('');
    // 2026-12-24：左侧信息区放名称 / 副标题 / 属性（数量、档位是属性不是操作）；
    // 右侧操作列只留 完成度 + 删除 + 跳转，四页共用同一个列宽。
    const encMarker = item.kind === 'encounter' ? markerOf(item.id) : null;
    const encSummon = Boolean(encMarker && isTriggerSummon(encMarker));
    const encUnlinked = Boolean(encMarker && !encSummon && !isLinkedMarker(ctx.doc, encMarker));
    let encounterAttrs = '';
    if (item.kind === 'encounter' && encSummon) {
      // 触发召唤点：档位下拉仍可切回六档怪物（切回后该点未关联）。
      encounterAttrs = `<label class="dc-inline">档位 <select class="dc-status" data-action="dc-encounter-tier" data-id="${esc(item.id)}"
          aria-label="「${esc(item.name)}」档位">${tierOptionsHtml(item.tier)}</select></label>`;
    } else if (item.kind === 'encounter') {
      // 六档投放点：档位只读（由怪物设计决定）；未关联实时标红。
      encounterAttrs = `<span class="dc-inline dc-ro">类型 <b class="dc-tier-ro">${esc(MONSTER_TIER_LABELS[item.tier] || item.tier || '—')}</b></span>`
        + (encUnlinked ? ' <span class="dc-unlinked-badge" data-dc-unlinked="1">未关联</span>' : '');
    }
    // 条件按钮不出现时，用同样式的隐形占位占住宽度：同一页里每个控件的横坐标都一样。
    const delHtml = item.kind === 'encounter' ? `<button type="button" class="dc-jump dc-del" data-action="dc-delete-encounter" data-id="${esc(item.id)}"
          title="删除这条怪物投放">删除</button>` : '<span class="dc-jump ops-gap" aria-hidden="true">删除</span>';
    return `<div class="dc-item${doing ? ' is-doing' : ''}${encUnlinked ? ' dc-unlinked' : ''}" role="treeitem" aria-level="3"
      data-dc-level="3" data-dc-item="${esc(item.id)}" data-dc-status="${esc(item.devStatus)}"${encUnlinked ? ' data-dc-unlinked="1"' : ''}>
      <div class="dc-item-main">
        <span class="dc-level">内容</span>
        <span class="dc-name" title="${esc(item.name)}">${esc(item.name)}</span>
        <span class="dc-sub">${esc(item.kindLabel)} · ${esc(item.id)}</span>
        ${encounterAttrs}
      </div>
      <div class="dc-item-ops">
        <label class="dc-status-wrap" title="完成度">
          <span class="dc-status-label">完成度</span>
          <select class="dc-status" data-action="devcheck-status" data-id="${esc(item.id)}"
            aria-label="「${esc(item.name)}」的完成度">${statusOptions}</select>
        </label>
        ${delHtml}
        <button class="dc-jump" type="button" data-action="devcheck-jump" data-id="${esc(item.id)}"
          title="跳转到白盒 3D 并自动聚焦「${esc(item.name)}」">跳转</button>
      </div>
      ${doing ? `<div class="dc-note">
        <label class="dc-note-label" for="dc-note-${esc(item.id)}">进行中备注</label>
        <input class="dc-note-input" id="dc-note-${esc(item.id)}" type="text" data-action="devcheck-note"
          data-id="${esc(item.id)}" value="${esc(item.devNote)}" placeholder="写点备注（可选）" autocomplete="off" />
      </div>` : ''}
    </div>`;
  };
  const areasHtml = tree.areas.map((area, areaIndex) => {
    const areaClosed = collapsed.has(area.key);
    const roomsHtml = area.rooms.map((room) => {
      const roomClosed = collapsed.has(room.key);
      return `<div class="dc-room${roomClosed ? ' collapsed' : ''}" role="treeitem" aria-level="2"
          data-dc-node="room" data-dc-key="${esc(room.key)}" data-dc-level="2">
          <button class="dc-row dc-l2" type="button" data-action="devcheck-toggle"
            data-dc-key="${esc(room.key)}" aria-expanded="${roomClosed ? 'false' : 'true'}">
            <span class="dc-caret">${roomClosed ? '▸' : '▾'}</span>
            <span class="dc-level">房间</span>
            <span class="dc-name" title="${esc(room.name)}">${esc(room.name)}</span>
            <span class="dc-count">${room.count}</span>
          </button>
          <div class="dc-children">${room.items.map(itemHtml).join('')}</div>
        </div>`;
    }).join('');
    return `<section class="dc-area${areaClosed ? ' collapsed' : ''}" id="dc-area-${areaIndex}" role="treeitem" aria-level="1"
        data-dc-node="area" data-dc-key="${esc(area.key)}" data-dc-level="1">
        <button class="dc-row dc-l1" type="button" data-action="devcheck-toggle"
          data-dc-key="${esc(area.key)}" aria-expanded="${areaClosed ? 'false' : 'true'}">
          <span class="dc-caret">${areaClosed ? '▸' : '▾'}</span>
          <span class="dc-level">区域</span>
          <span class="dc-name" title="${esc(area.name)}">${esc(area.name)}</span>
          <span class="dc-count">${area.count}</span>
        </button>
        <div class="dc-children">${roomsHtml}</div>
      </section>`;
  }).join('');
  const body = `${addMonsterHtml}
    <div class="dc-tree" role="tree" aria-label="内容投放列表">${areasHtml}</div>
    ${mechDrop}`;
  return devCheckShell('content', tabbar(), body, nav);
}

/** 阶段 12 逐区投放 · 机关落点：每处的初始状态 / 参数 / 位置 / 控制关系 / 你实测通过，都在这里填。 */
function mechanismDropHtml(ctx = {}) {
  const doc = ctx.doc || {};
  const block = doc.prototypes && typeof doc.prototypes === 'object' ? doc.prototypes : {};
  const needs = (Array.isArray(block.needs) ? block.needs : []).filter((n) => n && isMechanismKind(n.kind));
  if (!needs.length) return '';
  const placements = (Array.isArray(block.placements) ? block.placements : []).filter((p) => p && p.id);
  const copies = (ctx.protoState && ctx.protoState.copies) || [];
  const copyOf = (id) => copies.find((c) => c && c.id === id) || null;
  const areaName = (id) => {
    const a = (Array.isArray(doc.areas) ? doc.areas : []).find((x) => x && String(x.id) === String(id));
    return a ? `${a.id}${a.name ? ' ' + a.name : ''}` : (id || '未写区域');
  };
  const groups = new Map();
  for (const need of needs) {
    const key = String((need.design && need.design.areaId) || '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(need);
  }
  const rows = [];
  for (const [areaId, list] of groups) {
    const row = [];
    for (const need of list) {
      const copy = copyOf(need.copyId);
      const states = copy ? mechanismStates(copy) : [];
      const specs = copy ? mechanismParamSpecs(copy) : [];
      const ps = placements.filter((p) => p.needId === need.id);
      row.push(`<div class="mech-drop-card"><div class="mech-drop-head"><b>${esc(need.name || need.id)}</b>
        <span class="muted">${esc(need.id)} · ${esc(protoKindLabel(need.kind))} · ${copy ? esc(copy.name || copy.id) : '还没加入原型'}</span></div>`);
      if (!ps.length) row.push('<div class="muted small">这一区还没摆这个机关：白盒「内容 → 机关」里点它、在视口点一下放一处。</div>');
      for (const p of ps) {
        const problems = copy ? mechanismPlacementProblems(p, copy) : [];
        const specInputs = specs.map((s) => `<label class="mech-field">${esc(s.name || s.key)}
          <input type="number" step="any" data-action="mech-param" data-id="${esc(p.id)}" data-key="${esc(s.key)}"
            value="${p.params && p.params[s.key] !== undefined ? esc(String(p.params[s.key])) : ''}"
            placeholder="${esc(String(s.default ?? ''))}" aria-label="${esc(s.name || s.key)}" />${esc(s.unit || '')}
          <span class="muted small">${esc(String(s.min ?? ''))}~${esc(String(s.max ?? ''))}</span></label>`).join('');
        const otherPs = placements.filter((q) => q.id !== p.id && (needs.find((n) => n.id === q.needId) || {}).design
          && String(((needs.find((n) => n.id === q.needId) || {}).design || {}).areaId || '') === areaId);
        const controlBoxes = otherPs.map((q) => `<label class="mech-check"><input type="checkbox" data-action="mech-control"
          data-id="${esc(p.id)}" data-target="${esc(q.id)}" ${Array.isArray(p.controls) && p.controls.includes(q.id) ? 'checked' : ''} />
          ${esc(q.id)}${esc(((needs.find((n) => n.id === q.needId) || {}).name) || '')}</label>`).join('');
        const pos = Array.isArray(p.pos) ? p.pos : [0, 0, 0];
        row.push(`<div class="mech-drop-row" data-mech-placement="${esc(p.id)}">
          <div><b>${esc(p.id)}</b> <span class="muted">${esc(mechanismStatusOf(p).label)} · 位置</span>
            ${['x', 'y', 'z'].map((ax, i) => `<input type="number" step="0.1" data-action="mech-pos" data-id="${esc(p.id)}" data-axis="${i}" value="${esc(String(Number(pos[i] || 0).toFixed(2)))}" aria-label="位置 ${ax}" style="width:4.2em"/>`).join(' ')}
          </div>
          <label class="mech-field">初始状态
            ${states.length ? `<select data-action="mech-initial" data-id="${esc(p.id)}">${states.map((s) => `<option value="${esc(s.value)}" ${String(p.initialState) === String(s.value) ? 'selected' : ''}>${esc(s.label || s.value)}</option>`).join('')}</select>` : '<span class="muted">原型还没有列可选初始状态</span>'}
          </label>
          ${specInputs || '<span class="muted small">这个原型没有可调参数</span>'}
          <label class="mech-check"><input type="checkbox" data-action="mech-tested" data-id="${esc(p.id)}" ${p.tested ? 'checked' : ''} /> 你实测通过</label>
          ${controlBoxes ? `<div class="mech-controls"><span class="muted">控制谁（箭头从这一处指向它）：</span>${controlBoxes}</div>` : ''}
          ${problems.length ? `<div class="mech-problem">⚠ ${esc(problems.join('；'))}</div>` : ''}
        </div>`);
      }
      row.push('</div>');
    }
    rows.push(`<section class="mech-drop-area"><h3>${esc(areaName(areaId))} · 机关投放</h3>${row.join('')}</section>`);
  }
  return `<section class="mech-drop" id="dc-mech-drop"><h3>机关投放（逐区 · 每处落点）</h3>
    <p class="dc-hint">初始状态必选（从原型列的状态里选）；参数逐处可不同、超出范围保存会被挡；控制关系只连机关落点（箭头从控制者指向被控者）；「你实测通过」只有你能勾。</p>
    ${rows.join('')}</section>`;
}

/**
 * 阶段查看（第 1 个子页）：按 16 号流程逐阶段列必答／必交项（清单唯一来源 scripts/stage-checklist.json）。
 * 状态按钮只改状态（五档）；自动项只认主进程读来的硬证据；文档关键词只显示灰字提示。
 * 页签由 devCheckHtml 统一输出；这里只出阶段清单正文。
 */
function stageCheckBody(ctx) {
  const doc = ctx.doc || {};
  const sc = ctx.stageCheck || {};
  const evidence = sc.evidence || null;
  const projectState = sc.projectState || { items: {} };
  const storeOf = (item) => (item.scope === 'project' ? projectState : (doc.stageCheck || null));
  const openNotes = new Set(Array.isArray(ctx.devCheckOpenNotes) ? ctx.devCheckOpenNotes : []);
  const goalDraft = goalDesignDraftIssues(doc);
  const all = expandStageCheck(doc);
  const itemHtml = (item) => {
    const eff = effectiveStageItem(item, doc, evidence, storeOf(item));
    const badges = [
      eff.source === 'auto' ? '<span class="sc-badge auto">自动证据</span>' : '',
      eff.recheck ? '<span class="sc-badge recheck">需重核</span>' : '',
    ].join('');
    const buttons = STAGE_CHECK_STATUSES.map((s) => `<button type="button" class="sc-status-btn${eff.status === s.value ? ' on' : ''}"
      data-action="stage-status" data-id="${esc(item.id)}" data-status="${esc(s.value)}" aria-pressed="${eff.status === s.value ? 'true' : 'false'}">${esc(s.label)}</button>`).join('');
    // 2026-12-24：备注默认收起——待补 / 不适用要写原因、或已经写过才出输入框；
    // 已写的显示成一行灰字（点一下展开编辑）；空的又不必填时只留一个极轻的「＋ 备注」。
    const note = String(eff.note || '');
    const editing = openNotes.has(item.id) || eff.missingReason;
    let noteHtml = '';
    if (editing) {
      noteHtml = `<input class="sc-note" type="text" data-action="stage-note" data-id="${esc(item.id)}" value="${esc(eff.note)}"
          placeholder="备注：待补 / 不适用写原因；复用写『沿用自 XX』" autocomplete="off" />`;
    } else if (note) {
      noteHtml = `<button type="button" class="sc-note-summary" data-action="stage-note-open" data-id="${esc(item.id)}"
          title="点一下展开编辑">备注：${esc(note)}</button>`;
    }
    // 空的又不必填：只在说明文字末尾挂一个极轻的入口，不单独占一行。
    const addNoteHtml = (!editing && !note) ? `<button type="button" class="sc-note-add" data-action="stage-note-open" data-id="${esc(item.id)}"
          title="给这一条加备注">＋ 备注</button>` : '';
    return `<div class="sc-item${eff.recheck ? ' is-recheck' : ''}" data-sc-id="${esc(item.id)}" data-sc-status="${esc(eff.status)}" data-sc-source="${esc(eff.source)}">
      <div class="sc-item-main">
        <div class="sc-item-head"><span class="sc-item-title">${esc(item.title)}</span>${badges}</div>
        <div class="sc-detail">${esc(item.detail || '')}${addNoteHtml}</div>
        ${eff.hint ? `<div class="sc-hint">疑似已写（命中「${esc(eff.hint)}」）——只算提示，不算完成，请你确认。</div>` : ''}
        ${eff.missingReason ? '<div class="sc-missing">待补 / 不适用要写原因。</div>' : ''}
        ${item.id === 's13-goals' && eff.status !== 'done' && goalDraft.length ? `<div class="sc-goal-draft"><b>待补：</b>${goalDraft.map((p) => esc(p)).join('；')}</div>` : ''}
        ${noteHtml}
      </div>
      <div class="sc-buttons" role="group" aria-label="${esc(item.title)} 状态">${buttons}</div>
    </div>`;
  };
  const stagesHtml = STAGE_CHECKLIST.stages.map((stage) => {
    const items = all.filter((it) => it.stageId === stage.id);
    let body = '';
    if (stage.perArea) {
      const areas = Array.isArray(doc.areas) ? doc.areas.filter((a) => a && a.id) : [];
      if (!areas.length) body = '<p class="sc-empty">还没有区域；先在内容设计里定区域，这里才能按区展开。</p>';
      else {
        body = areas.map((area) => {
          const areaItems = items.filter((it) => it.areaId === String(area.id));
          return `<div class="sc-area"><div class="sc-area-name">${esc(area.id)}${area.name ? ' · ' + esc(area.name) : ''}</div>${areaItems.map(itemHtml).join('')}</div>`;
        }).join('');
      }
    } else {
      body = items.map(itemHtml).join('');
    }
    const effs = items.map((it) => effectiveStageItem(it, doc, evidence, storeOf(it)));
    // 2026-12-24 进度口径：豁免（不适用）的条目不进分母；全部豁免时显示「全部豁免」。
    const done = effs.filter((e) => e.status === 'done').length;
    const denom = items.length - effs.filter((e) => e.status === 'na').length;
    const progress = denom <= 0 ? 'na' : (done >= denom ? 'full' : (done > 0 ? 'mid' : 'none'));
    const countText = denom <= 0 ? '全部豁免' : `完成 ${done} / ${denom}`;
    const percent = denom <= 0 ? 0 : Math.round((done / denom) * 100);
    return `<section class="sc-stage" id="sc-stage-${esc(stage.id)}" data-sc-stage="${esc(stage.id)}">
      <div class="sc-stage-head">
        <h3 class="sc-stage-title">${stage.number == null ? '' : esc(String(stage.number)) + ' · '}${esc(stage.name)}</h3>
        <span class="sc-stage-count" data-sc-progress="${progress}">${countText}</span>
        <span class="sc-progress" data-sc-progress="${progress}" role="img" aria-label="${esc(countText)}"><span class="sc-progress-fill" style="width:${percent}%"></span></span>
        ${stage.goto ? `<button type="button" class="sc-goto" data-action="stage-goto" data-goto="${esc(stage.goto)}">去这一步的页面 →</button>` : ''}
      </div>
      ${body || '<p class="sc-empty">这一阶段暂时没有可列的条目。</p>'}
    </section>`;
  }).join('');
  return `<div class="sc-list" aria-label="阶段查看清单">${stagesHtml}</div>`;
}

/** 开发项检查 · 原型需求（机关 / 角色能力）：本关需求清单；页头已收进吸顶页签。 */
function protoNeedsHtml(ctx, tab) {
  const doc = ctx.doc;
  const proto = ctx.protoState || {};
  const copies = Array.isArray(proto.copies) ? proto.copies : [];
  const groups = tab === 'mechanisms'
    ? [{ kind: 'basic', title: '基础机关' }, { kind: 'gameplay', title: '玩法机关' }]
    : [{ kind: 'ability', title: '角色能力' }];
  const sections = groups.map(({ kind, title }) => {
    const rows = buildProtoCheckRows(doc, kind);
    const optionsFor = (need) => {
      const list = copies.filter((c) => c && c.kind === kind && !c.preserved);
      return '<option value="">未选原型</option>' + list.map((c) => `<option value="${esc(c.id)}"${need.copyId === c.id ? ' selected' : ''}>${esc(c.name || c.id)} · 源 v${esc((c.source || {}).version || '?')}${c.modified ? ' · 本工程已改' : ''}</option>`).join('');
    };
    const editing = new Set(Array.isArray(ctx.protoEdit) ? ctx.protoEdit : []);
    const rowsHtml = rows.map((need) => {
      const st = needStatusOf(need, copies);
      const placementsText = kind === 'ability' ? '' : `<span class="pc-sub">摆放 ${need.placements.length} 处</span>`;
      // 2026-12-24：名称与副本平时是文本（点一下进入编辑）；右侧操作列只留三个按钮。
      const copy = copies.find((c) => c && c.id === need.copyId) || null;
      const copyLabel = copy
        ? `${copy.name || copy.id} · 源 v${(copy.source || {}).version || '?'}${copy.modified ? ' · 本工程已改' : ''}`
        : '未选原型';
      const fieldsHtml = editing.has(need.id)
        ? `<input class="pc-name" type="text" data-action="proto-need-name" data-id="${esc(need.id)}" value="${esc(need.name || '')}" aria-label="原型需求名称" />
        <select class="pc-copy" data-action="proto-need-copy" data-id="${esc(need.id)}" aria-label="对应的本工程副本">${optionsFor(need)}</select>`
        : `<button type="button" class="pc-name-text" data-action="proto-need-edit" data-id="${esc(need.id)}" title="点一下改名">${esc(need.name || '（未命名）')}</button>
        <button type="button" class="pc-copy-text" data-action="proto-need-edit" data-id="${esc(need.id)}" title="点一下改对应的副本">${esc(copyLabel)}</button>`;
      return `<div class="pc-row" data-proto-need="${esc(need.id)}" data-proto-kind="${esc(kind)}">
        <div class="pc-main">
          <span class="pc-id">${esc(need.id)}</span>
          ${fieldsHtml}
          <span class="pc-state ${st.tone}">${esc(st.label)}</span>
          ${placementsText}
        </div>
        <div class="pc-ops">
          <button class="btn tiny" type="button" data-action="proto-open" data-need="${esc(need.id)}">原型库…</button>
          ${need.placements.length ? `<button class="btn tiny" type="button" data-action="proto-open-placement" data-placement="${esc(need.placements[0].id)}">查看摆放</button>` : '<span class="btn tiny ops-gap" aria-hidden="true">查看摆放</span>'}
          <button class="btn tiny ghost" type="button" data-action="proto-need-remove" data-id="${esc(need.id)}">移除</button>
        </div>
      </div>`;
    }).join('');
    return `<section class="pc-group" id="dc-group-${esc(kind)}" data-proto-group="${esc(kind)}">
      <h3 class="pc-group-title">${esc(title)} <span class="pc-count">${rows.length}</span></h3>
      <div class="pc-rows">${rowsHtml || '<div class="muted pc-empty">还没有登记这一类需求。</div>'}</div>
      <div class="pc-add">
        <input type="text" class="pc-add-name" data-proto-new-name="${esc(kind)}" placeholder="写本关需要的${esc(title)}名称" aria-label="新增${esc(title)}需求名称" />
        <button class="btn tiny" type="button" data-action="proto-need-add" data-kind="${esc(kind)}">＋ 登记需求</button>
      </div>
    </section>`;
  }).join('');
  return `<div class="pc-sheet">${sections}</div>`;
}

export function sideHtml(ctx) {
  if (!ctx.model || !ctx.doc) {
    return '<div class="empty-side">还没有打开关卡。<br/>点顶栏「打开工程…」或「打开关卡…」。</div>';
  }
  const tab = ctx.sideTab || 'props';
  if (tab === 'legend') return legendPanel(ctx);
  if (tab === 'build') return buildPanel(ctx);
  return propsHtml(ctx);
}

export function issueBarText(ctx) {  const counts = ctx.model ? ctx.model.counts : { P0: 0, P1: 0, P2: 0 };
  return {
    P0: counts.P0, P1: counts.P1, P2: counts.P2,
    summary: ctx.validation.status === 'ok'
      ? `校验于 ${ctx.validation.at}`
      : ctx.validation.status === 'unavailable'
        ? '校验不可用'
        : '未校验',
  };
}

export function issueListHtml(ctx) {
  if (!ctx.model || !ctx.model.issues.length) return '';
  return ctx.model.issues
    .map((it) => `<div class="issue-row" data-action="focus-issue" data-ref="${esc(it.ref_id || '')}" data-code="${esc(it.code)}">
      <span class="lv ${esc(it.level)}">${esc(it.level)}</span>
      <span class="code">${esc(it.code)}</span>
      <span>${esc(it.message)}</span>
    </div>`)
    .join('');
}

export { KIND_LABEL, AREA_KIND_LABEL, MARKER_KIND_LABEL, summonMethodRowsHtml };

function nearOptionsHtml(options, value, emptyLabel) {
  let out = emptyLabel == null ? '' : '<option value="">' + esc(emptyLabel) + '</option>';
  for (const pair of options) {
    const id = String(pair[0]);
    out += '<option value="' + esc(id) + '"' + (id === String(value == null ? '' : value) ? ' selected' : '') + '>'
      + esc(pair[1]) + '</option>';
  }
  return out;
}

/** 近旁快捷面板的统一外框：标题 + 类型小标签 + 常用几行。 */
function nearPanelFrameHtml(title, pill, rows, lw) {
  const body = rows.filter(Boolean).join('');
  if (!body) return '';
  return '<div class="near-body">'
    + '<div class="near-head"><i class="near-dot" aria-hidden="true"></i><b id="nearPanelName">' + esc(title) + '</b>'
    + '<span class="near-kind">' + esc(pill) + '</span></div>'
    + '<div class="near-rows"' + (lw ? ' style="--lw:' + lw + 'px"' : '') + '>' + body + '</div></div>';
}

function nearRowHtml(label, control) {
  return '<label class="near-row"><span>' + esc(label) + '</span>' + control + '</label>';
}

/** 选中一个对象时面板标题显示的名字：有名字用名字，没有就用类型名。 */
function nearMarkerTitleOf(marker, ctx) {
  const kind = marker.kind;
  if (kind === 'spawn' || kind === 'checkpoint' || kind === 'respawn') return MARKER_KIND_LABEL[kind] || kind;
  if (kind === 'quest') return String(markerAttrFieldValue(marker, 'qname') || '').trim() || '任务点';
  if (kind === 'label') return String(marker.ref || '').trim() || '标注';
  if (kind === 'concept') {
    const bubble = (ctx && ctx.model && ctx.model.bubble) || { nodes: [] };
    const id = conceptMarkerSpec(marker).bubbleId;
    const node = (Array.isArray(bubble.nodes) ? bubble.nodes : []).find((item) => item && String(item.id) === id) || null;
    return String((node && node.label) || marker.ref || '').trim() || '概念图';
  }
  return String(marker.ref || '').trim() || MARKER_KIND_LABEL[kind] || kind;
}

/** 一个标记字段的紧凑行；沿用完整属性面板的 data-action，改完两边同步。 */
function nearMarkerFieldRow(ctx, marker, spec, labelOverride) {
  if (!spec) return '';
  const inAttrs = Boolean(spec.attr);
  let value = inAttrs ? markerAttrFieldValue(marker, spec.attr) : marker[spec.key];
  if (!inAttrs && spec.kind === 'select' && (value == null || value === '') && spec.default != null) value = spec.default;
  const action = inAttrs ? 'set-marker-attr-field' : 'set-marker-field';
  const fieldKey = inAttrs ? spec.attr : spec.key;
  const label = labelOverride || spec.label || spec.key;
  if (spec.kind === 'npc-ref') {
    const list = ((ctx && ctx.model && ctx.model.markers) || []).filter((item) => item && item.kind === 'npc');
    let opts = '<option value="">— 未挂 —</option>';
    for (const item of list) {
      opts += '<option value="' + esc(item.id) + '"' + (item.id === value ? ' selected' : '') + '>'
        + esc(item.id + (item.ref ? ' · ' + item.ref : '')) + '</option>';
    }
    if (value && !list.some((item) => item.id === value)) {
      opts += '<option value="' + esc(value) + '" selected>' + esc(value + '（不存在）') + '</option>';
    }
    return nearRowHtml(label, '<select class="near-select" data-action="' + action + '" data-field="' + esc(fieldKey) + '">' + opts + '</select>');
  }
  if (spec.kind === 'concept-ref') {
    const bubble = (ctx && ctx.model && ctx.model.bubble) || { nodes: [] };
    const nodes = Array.isArray(bubble.nodes) ? bubble.nodes : [];
    const withImage = nodes.filter((item) => item && conceptOfNode(item).image);
    let opts = '<option value="">— 未选 —</option>';
    for (const node of withImage) {
      opts += '<option value="' + esc(node.id) + '"' + (node.id === value ? ' selected' : '') + '>'
        + esc(bubblePathText(bubble, node)) + '</option>';
    }
    if (value && !withImage.some((item) => item.id === value)) {
      opts += '<option value="' + esc(value) + '" selected>（引用的概念图已删除）</option>';
    }
    return nearRowHtml(label, '<select class="near-select" data-action="' + action + '" data-field="' + esc(fieldKey) + '">' + opts + '</select>');
  }
  if (spec.kind === 'select') {
    let opts = '<option value="">— 未填 —</option>';
    for (const pair of spec.options || []) {
      opts += '<option value="' + esc(pair[0]) + '"' + (pair[0] === value ? ' selected' : '') + '>' + esc(pair[1]) + '</option>';
    }
    return nearRowHtml(label, '<select class="near-select" data-action="' + action + '" data-field="' + esc(fieldKey) + '">' + opts + '</select>');
  }
  if (spec.kind === 'boolean') {
    return nearRowHtml(label, '<input class="near-check" type="checkbox" data-action="' + action + '" data-field="' + esc(fieldKey) + '"'
      + (value !== false ? ' checked' : '') + ' />');
  }
  if (spec.kind === 'number') {
    const shown = value == null || value === '' ? '' : num(value);
    return nearRowHtml(label, '<input class="near-input" type="number" step="' + (spec.step == null ? 0.1 : spec.step) + '"'
      + (spec.min != null ? ' min="' + spec.min + '"' : '') + (spec.max != null ? ' max="' + spec.max + '"' : '')
      + ' data-action="' + action + '" data-field="' + esc(fieldKey) + '" value="' + esc(shown) + '" />');
  }
  return nearRowHtml(label, '<input class="near-input" type="text" data-action="' + action + '" data-field="' + esc(fieldKey) + '"'
    + ' value="' + esc(value == null ? '' : value) + '" />');
}

/** 光源字段的紧凑行（类型 / 亮度 / 颜色 / 照射范围）。 */
function nearLightFieldRow(marker, spec) {
  const value = lightFieldValue(marker, spec.key);
  const label = spec.label || spec.key;
  if (spec.kind === 'select') {
    let opts = '<option value="">— 未填 —</option>';
    for (const pair of spec.options || []) {
      opts += '<option value="' + esc(pair[0]) + '"' + (pair[0] === value ? ' selected' : '') + '>' + esc(pair[1]) + '</option>';
    }
    return nearRowHtml(label, '<select class="near-select" data-action="set-light-field" data-field="' + esc(spec.key) + '">' + opts + '</select>');
  }
  const attrs = (spec.kind === 'number'
    ? ' type="number" step="' + (spec.step == null ? 1 : spec.step) + '"'
      + (spec.min != null ? ' min="' + spec.min + '"' : '') + (spec.max != null ? ' max="' + spec.max + '"' : '')
    : ' type="text"')
    + ' data-action="set-light-field" data-field="' + esc(spec.key) + '"'
    + ' value="' + esc(spec.kind === 'number' && value !== '' && value != null ? num(value) : value) + '"';
  return nearRowHtml(label, '<input class="near-input"' + attrs + ' />');
}

/** 六档怪物 / 触发召唤：六档 = 设计只读字段 + 职能多选（可覆盖）+ 能力锁说明（可覆盖）+ 定位；
 *  触发召唤点 = 名称 + 出现方式（沿用原样）。 */
function nearEncounterPanelHtml(ctx, marker) {
  const isSummon = isTriggerSummon(marker);
  const id = esc(marker.id);
  const design = isSummon ? null : findMonsterDesign(ctx && ctx.doc, marker.ref);
  const linked = !isSummon && isLinkedMarker(ctx && ctx.doc, marker);
  const name = isSummon
    ? (String(marker.ref || '').trim() || '未命名')
    : (design ? String(design.name) : (String(marker.ref || '').trim() || '未命名'));
  const pillText = isSummon ? '触发召唤'
    : (linked ? (MONSTER_TIER_LABELS[marker.tier] || marker.tier || '怪物') : MONSTER_UNLINKED_LABEL);
  const head = '<div class="near-head"><i class="near-dot" aria-hidden="true"></i><b id="nearPanelName">' + esc(name) + '</b>'
    + '<span class="near-kind' + (!isSummon && !linked ? ' near-kind-unlinked' : '') + '">' + esc(pillText) + '</span></div>';
  const row = (label, inner) => '<label class="near-row"><span>' + esc(label) + '</span>' + inner + '</label>';
  const nameInput = '<input type="text" class="near-input" data-near-field="ref" data-near-marker="' + id + '"'
    + ' data-inline-field="ref" data-inline-marker="' + id + '" value="' + esc(marker.ref || '') + '" autocomplete="off" />';
  if (isSummon) {
    return '<div class="near-body">' + head
      + '<div class="near-rows">'
      + row('名称', nameInput)
      + '<div class="near-row near-row-method"><span>出现方式</span>'
      + summonMethodControlHtml(ctx, marker, { compact: true }) + '</div>'
      + '</div></div>';
  }
  const roleSpec = markerFieldSpec('encounter', 'role');
  const roleValue = marker.role || '';
  const fields = designFieldsOf(ctx && ctx.doc, marker);
  const select = (field, options, value, emptyLabel) => '<select class="near-select" data-near-field="' + esc(field)
    + '" data-near-marker="' + id + '">' + nearOptionsHtml(options, value, emptyLabel) + '</select>';
  return '<div class="near-body near-encounter' + (linked ? '' : ' near-unlinked') + '" data-near-encounter="' + id + '">' + head
    + '<div class="near-rows">'
    + monsterReadonlyFieldsHtml(ctx && ctx.doc, marker, { variant: 'near' })
    + '<div class="near-row near-row-duties"><span>职能</span>'
    + dutiesCheckboxesHtml({ selected: fields.duties || [], marker: marker.id, inputAction: 'marker-duty-toggle' })
    + '</div>'
    + '<div class="near-row near-row-ro"><span></span><span class="muted small">职能留空 = 继承设计；档位 / 攻击方式 / 主动被动 / 体型由设计决定</span></div>'
    + monsterAbilityNoteHtml(ctx && ctx.doc, marker, 'near')
    + row('定位', select('role', (roleSpec && roleSpec.options) || [], roleValue, '— 未填 —'))
    + monsterToTriggerHtml(marker, 'near')
    + '</div></div>';
}

/** 其余内容标记的常用几项。 */
function nearOtherMarkerPanelHtml(ctx, marker) {
  const kind = marker.kind;
  const rowOf = (key) => nearMarkerFieldRow(ctx, marker, markerFieldSpec(kind, key));
  const rows = [];
  let lw = 104;
  if (kind === 'spawn' || kind === 'checkpoint' || kind === 'respawn') {
    rows.push(rowOf('facing'));
  } else if (kind === 'collect') {
    rows.push(rowOf('tier'), rowOf('collectMethod'), rowOf('collectType'), rowOf('count'));
  } else if (kind === 'label') {
    rows.push(rowOf('ref'));
  } else if (kind === 'npc') {
    rows.push(rowOf('nrole'), rowOf('npc_facing'), rowOf('radius'), rowOf('hint'));
  } else if (kind === 'quest') {
    rows.push(rowOf('qrole'), rowOf('qname'), rowOf('npc'));
  } else if (kind === 'cutscene') {
    rows.push(rowOf('duration'), rowOf('skippable'));
    rows.push(nearRowHtml('内容描述', '<textarea class="near-input near-area" rows="2" data-action="set-marker-description" data-field="description"'
      + ' placeholder="写这段演出要做什么">' + esc(markerDescriptionOf(marker)) + '</textarea>'));
  } else if (kind === 'camera') {
    rows.push(rowOf('cam_facing'), rowOf('cam_control'), rowOf('cam_need'));
    lw = 146;
  } else if (kind === 'audio') {
    rows.push(rowOf('atype'), rowOf('radius'), rowOf('memo'));
  } else if (kind === 'interact') {
    const specs = markerFieldsOf('interact').filter((spec) => spec.key === 'ref' || spec.key === 'refreshCondition'
      || (spec.when && (marker[spec.when.key] || 'repeatable') === spec.when.value));
    for (const spec of specs) rows.push(nearMarkerFieldRow(ctx, marker, spec));
  } else if (kind === 'light') {
    for (const key of ['ltype', 'lintensity', 'lcolor', 'lrange']) {
      const spec = lightFieldSpecs(marker).find((item) => item.key === key);
      if (spec) rows.push(nearLightFieldRow(marker, spec));
    }
  } else if (kind === 'concept') {
    rows.push(rowOf('concept_bubble'), rowOf('concept_yaw'));
  } else {
    return '';
  }
  const pill = (kind === 'spawn' || kind === 'checkpoint' || kind === 'respawn')
    ? '内容' : (MARKER_KIND_LABEL[kind] || kind);
  return nearPanelFrameHtml(nearMarkerTitleOf(marker, ctx), pill, rows, lw);
}

/** 搭建件（工具）的常用几项：数值沿用完整属性面板的字段与保存口径。 */
function nearToolPanelHtml(ctx, tool, shape = null) {
  if (!tool || tool.type === 'cut') return '';
  const rows = [];
  const numRow = (label, field, value, step = 0.05, disabled = false) => {
    const shown = Number.isFinite(Number(value)) ? num(value) : '';
    rows.push(nearRowHtml(label, '<input class="near-input" type="number" step="' + step + '"'
      + ' data-action="set-tool-field" data-field="' + esc(field) + '" value="' + esc(shown) + '"'
      + (disabled ? ' disabled' : '') + ' />'));
  };
  const selectRow = (label, field, options, value, disabled = false) => {
    const opts = (options || []).map(([v, text]) => '<option value="' + esc(String(v)) + '"'
      + (String(v) === String(value) ? ' selected' : '') + '>' + esc(String(text)) + '</option>').join('');
    rows.push(nearRowHtml(label, '<select class="near-select" data-action="set-tool-field" data-field="' + esc(field) + '"'
      + (disabled ? ' disabled' : '') + '>' + opts + '</select>'));
  };
  const checkRow = (label, action, checked) => {
    rows.push(nearRowHtml(label, '<input class="near-check" type="checkbox" data-action="' + action + '"' + (checked ? ' checked' : '') + ' />'));
  };
  const type = tool.type;
  const box = planBoxOf(tool);
  const localOuter = box && Math.abs(box.yaw) < 1e-9 && localAdjustmentsOf(tool).length ? localAdjustedOuterBounds(tool) : null;
  if (type === 'room') {
    numRow('房间长（米）', 'footprintWidth', localOuter ? localOuter[1] - localOuter[0] : (box ? box.w : tool.footprint[1] - tool.footprint[0]), 0.1);
    numRow('房间宽（米）', 'footprintDepth', localOuter ? localOuter[3] - localOuter[2] : (box ? box.d : tool.footprint[3] - tool.footprint[2]), 0.1);
    numRow('墙高（米）', 'wallHeight', tool.wallHeight, 0.1);
    numRow('墙厚（米）', 'wallThickness', tool.wallThickness, 0.05);
    checkRow('显示天花板', 'toggle-show-ceiling', showCeilingOf(tool));
  } else if (type === 'polyroom') {
    numRow('墙高（米）', 'wallHeight', tool.wallHeight, 0.1);
    numRow('墙厚（米）', 'wallThickness', tool.wallThickness, 0.05);
    numRow('地面标高（米）', 'z', tool.z, 0.1);
    checkRow('显示天花板', 'toggle-show-ceiling', showCeilingOf(tool));
  } else if (type === 'platform') {
    numRow('平台长（米）', 'footprintWidth', localOuter ? localOuter[1] - localOuter[0] : (box ? box.w : tool.footprint[1] - tool.footprint[0]), 0.1);
    numRow('平台宽（米）', 'footprintDepth', localOuter ? localOuter[3] - localOuter[2] : (box ? box.d : tool.footprint[3] - tool.footprint[2]), 0.1);
    numRow('地面高度（米）', 'z', tool.z, 0.1);
    numRow('地面厚（米）', 'floorThickness', tool.floorThickness, 0.05);
  } else if (type === 'polyplatform') {
    numRow('地面标高（米）', 'z', tool.z, 0.1);
    numRow('地面厚（米）', 'floorThickness', tool.floorThickness, 0.05);
  } else if (type === 'corridor') {
    numRow('净宽（米）', 'width', tool.width, 0.1);
    numRow('墙高（米）', 'wallHeight', tool.wallHeight, 0.1);
    numRow('墙厚（米）', 'wallThickness', tool.wallThickness, 0.05);
    numRow('地面高度（米）', 'z', tool.z, 0.1);
  } else if (type === 'wall' || type === 'railing') {
    const railing = type === 'railing';
    const wallLen = Math.hypot(tool.line[2] - tool.line[0], tool.line[3] - tool.line[1]);
    const wallYaw = (Math.atan2(tool.line[3] - tool.line[1], tool.line[2] - tool.line[0]) * 180) / Math.PI;
    numRow(railing ? '栏杆长（米）' : '墙长（米）', 'length', wallLen, 0.1);
    numRow(railing ? '栏杆高（米）' : '墙高（米）', 'height', tool.height, 0.1);
    numRow(railing ? '栏杆厚（米）' : '墙厚（米）', 'thickness', tool.thickness, 0.05);
    numRow('朝向（度）', 'yaw', wallYaw, 1);
  } else if (type === 'stair') {
    numRow('梯段宽（米）', 'width', tool.width, 0.05);
    numRow('单级高（米）', 'stepHeight', tool.stepHeight, 0.01);
    numRow('单级步长（米）', 'stepRun', tool.stepRun, 0.01);
    numRow('地面标高（米）', 'z', tool.z, 0.1);
  } else if (type === 'deck') {
    numRow('平台长（米）', 'footprintWidth', box ? box.w : tool.footprint[1] - tool.footprint[0], 0.1);
    numRow('平台宽（米）', 'footprintDepth', box ? box.d : tool.footprint[3] - tool.footprint[2], 0.1);
    numRow('距地高（米）', 'height', tool.height, 0.05);
    numRow('板厚（米）', 'thickness', tool.thickness, 0.05);
  } else if (type === 'cylinder' || type === 'cone') {
    numRow('半径（米）', 'radius', tool.radius, 0.05);
    numRow('高（米）', 'height', tool.height, 0.1);
    numRow('地面标高（米）', 'z', tool.z, 0.1);
  } else if (type === 'cube') {
    numRow('底面长（米）', 'footprintWidth', box ? box.w : tool.footprint[1] - tool.footprint[0], 0.1);
    numRow('底面宽（米）', 'footprintDepth', box ? box.d : tool.footprint[3] - tool.footprint[2], 0.1);
    numRow('高（米）', 'height', tool.height, 0.1);
    numRow('地面标高（米）', 'z', tool.z, 0.1);
  } else if (type === 'mechdoor') {
    // 可交互门的门宽 / 门高在选中洞口落点时改（mechDoorPanel）；近旁面板不给可编辑行。
    numRow('门宽（米）', 'width', tool.width, 0.05, true);
    numRow('门高（米）', 'height', tool.height, 0.05, true);
  } else if (type === 'door') {
    numRow('门宽（米）', 'width', tool.width, 0.05);
    numRow('门高（米）', 'height', tool.height, 0.05);
  } else if (type === 'porch') {
    numRow('洞口宽（米）', 'width', tool.width, 0.05);
    numRow('洞口净高（米）', 'height', tool.height, 0.05);
    numRow('顶板挑出（米）', 'canopyDepth', tool.canopyDepth, 0.05);
    numRow('地面标高（米）', 'z', tool.z, 0.1);
  } else if (type === 'window') {
    numRow('洞口宽（米）', 'width', tool.width, 0.05);
    numRow('窗高（米）', 'height', tool.height, 0.05);
    numRow('窗台高（米）', 'sill', tool.sill, 0.05);
  } else if (type === 'ledge') {
    numRow('沿墙长（米）', 'width', tool.width, 0.05);
    numRow('挑出（米）', 'depth', tool.depth, 0.05);
    numRow('距地高（米）', 'height', tool.height, 0.1);
    numRow('板厚（米）', 'thickness', tool.thickness, 0.05);
  } else if (type === 'bridge' || type === 'brokenbridge') {
    numRow('桥面宽（米）', 'width', tool.width, 0.1);
    numRow('拱高（米）', 'archHeight', tool.archHeight || 0, 0.1);
    numRow('栏杆', 'railing', tool.railing === false ? 0 : 1, 1);
    numRow('地面标高（米）', 'z', tool.z, 0.1);
  } else if (type === 'mountain') {
    // 山体（3b 重做）：与完整属性面板同一套字段；定稿后除「定稿」外全部禁用 + 顶上一行提示。
    const ms = mountainPanelState(tool, shape);
    const dis = ms.finalized ? ' disabled' : '';
    if (ms.finalized) {
      rows.push(nearRowHtml('提示', '<span class="near-state mountain-finalized-hint">' + esc(MOUNTAIN_FINALIZED_REASON) + '才能改</span>'));
    }
    selectRow('地貌', 'landform', MOUNTAIN_LANDFORM_OPTIONS, ms.landform, ms.finalized);
    numRow('高度（米）', 'height', Number.isFinite(Number(tool.height)) ? Number(tool.height) : DEFAULT_MOUNTAIN_HEIGHT, 0.1, ms.finalized);
    numRow('底面标高 z（米）', 'z', Number.isFinite(Number(tool.z)) ? Number(tool.z) : 0, 0.1, ms.finalized);
    if (ms.landform === 'canyon') {
      selectRow('谷宽', 'canyonGap', MOUNTAIN_CANYON_GAP_OPTIONS.map((gap) => [gap, gap.toFixed(2)]), String(ms.canyonGap), ms.finalized);
    }
    selectRow('岩石数量', 'rocks.count', MOUNTAIN_ROCK_COUNT_OPTIONS, ms.rockCount, ms.finalized);
    selectRow('岩石大小', 'rocks.size', MOUNTAIN_ROCK_SIZE_OPTIONS, ms.rockSize, ms.finalized);
    rows.push(nearRowHtml('种子', '<span class="near-seed-group" style="display:flex;align-items:center;gap:6px">'
      + '<span class="near-state" data-mountain-seed="' + ms.seed + '">' + ms.seed + '</span>'
      + '<button type="button" class="btn tiny" data-action="reroll-mountain"' + dis + '>换一批</button></span>'));
    rows.push(nearRowHtml('定稿', '<input class="near-check" type="checkbox" data-action="set-tool-field" data-field="finalized"'
      + (ms.finalized ? ' checked' : '') + ' />'));
    for (const message of ms.problems) {
      rows.push(nearRowHtml('生成提示', '<span class="near-state">' + esc(message) + '</span>'));
    }
  } else {
    return '';
  }
  return nearPanelFrameHtml(toolLabel(type), '场景', rows, 104);
}

function nearWaterPanelHtml(ctx, body) {
  const kind = String(body.kind || '');
  const isLine = kind === 'river' || kind === 'canal';
  const rows = [];
  if (isLine) {
    const widthValue = body.width != null && Number.isFinite(Number(body.width)) ? num(body.width) : '';
    rows.push(nearRowHtml('宽度（米）', '<input class="near-input" type="number" min="0.1" step="0.1"'
      + ' data-action="set-water-field" data-field="width" value="' + esc(widthValue) + '" />'));
  } else {
    const levelValue = body.level != null && Number.isFinite(Number(body.level)) ? num(body.level) : '';
    rows.push(nearRowHtml('水位（米）', '<input class="near-input" type="number" step="0.1"'
      + ' data-action="set-water-field" data-field="level" value="' + esc(levelValue) + '" />'));
  }
  rows.push(nearRowHtml('备注', '<input class="near-input" type="text" data-action="set-water-field" data-field="note"'
    + ' value="' + esc(body.note || '') + '" />'));
  return nearPanelFrameHtml('水域', '场景', rows, 104);
}

function nearTriggerZonePanelHtml(ctx, zone) {
  const box = zoneBoxOf(zone);
  const areas = (ctx && ctx.model && ctx.model.areas) || [];
  const sizeText = Array.isArray(box.size) ? box.size.map(num).join(',') : '';
  const areaOpts = ['<option value="">— 未指定区域 —</option>'].concat(
    areas.map((area) => '<option value="' + esc(area.id) + '"' + (area.id === zone.areaId ? ' selected' : '') + '>'
      + esc(area.id + ' · ' + (area.name || '')) + '</option>'),
  ).join('');
  const rows = [
    nearRowHtml('名称', '<input class="near-input" type="text" data-action="set-trigger-zone-field" data-field="name"'
      + ' value="' + esc(zone.name || '') + '" />'),
    nearRowHtml('体积尺寸', '<input class="near-input" type="text" data-action="set-trigger-zone-field" data-field="size"'
      + ' value="' + esc(sizeText) + '" placeholder="w,d,h" />'),
    nearRowHtml('区域', '<select class="near-select" data-action="set-trigger-zone-field" data-field="areaId">' + areaOpts + '</select>'),
    nearRowHtml('备注', '<input class="near-input" type="text" data-action="set-trigger-zone-field" data-field="note"'
      + ' value="' + esc(zone.note || '') + '" />'),
  ];
  return nearPanelFrameHtml(String(zone.name || '').trim() || '触发事件', '触发事件', rows, 104);
}

function nearGuidePanelHtml(ctx, guide) {
  const id = esc(guide.id);
  const verdict = guideVerdictOf(guide);
  const devStatus = guideDevStatusOf(guide);
  const cats = guideCategoriesOf(ctx && ctx.doc);
  const rows = [
    nearRowHtml('名称', '<input class="near-input" type="text" data-action="guide-field" data-field="name" data-id="' + id + '"'
      + ' value="' + esc(guide.name || '') + '" />'),
    nearRowHtml('目的分类', '<select class="near-select" data-action="guide-field" data-field="category" data-id="' + id + '">'
      + '<option value="">— 未选 —</option>'
      + cats.map((cat) => '<option value="' + esc(cat.id) + '"' + (String(cat.id) === String(guide.category || '') ? ' selected' : '') + '>'
        + esc(cat.name) + '</option>').join('') + '</select>'),
    nearRowHtml('有效性', '<select class="near-select" data-action="guide-verdict" data-id="' + id + '">'
      + GUIDE_VERDICTS.map((row) => '<option value="' + esc(row.value) + '"' + (row.value === verdict ? ' selected' : '') + '>'
        + esc(row.label) + '</option>').join('') + '</select>'),
    nearRowHtml('完成度', '<select class="near-select" data-action="guide-devstatus" data-id="' + id + '">'
      + GUIDE_DEV_STATUSES.map((row) => '<option value="' + esc(row.value) + '"' + (row.value === devStatus ? ' selected' : '') + '>'
        + esc(row.label) + '</option>').join('') + '</select>'),
  ];
  return nearPanelFrameHtml(String(guide.name || '').trim() || '引导目的', '引导目的', rows, 104);
}

function nearRouteNodePanelHtml(ctx, node) {
  const id = esc(node.id);
  const kind = String(node.kind || 'main');
  const rows = [
    nearRowHtml('节点名称', '<input class="near-input" type="text" data-action="route-node-field" data-field="name" data-id="' + id + '"'
      + ' value="' + esc(node.name || '') + '" />'),
    nearRowHtml('节点类型', '<select class="near-select" data-action="route-node-field" data-field="kind" data-id="' + id + '">'
      + ROUTE_NODE_KINDS.map((row) => '<option value="' + esc(row.value) + '"' + (row.value === kind ? ' selected' : '') + '>'
        + esc(row.label) + '</option>').join('') + '</select>'),
    nearRowHtml('起点', '<input class="near-check" type="checkbox" data-action="route-node-field" data-field="start" data-id="' + id + '"'
      + (node.start ? ' checked' : '') + ' />'),
    nearRowHtml('终点', '<input class="near-check" type="checkbox" data-action="route-node-field" data-field="end" data-id="' + id + '"'
      + (node.end ? ' checked' : '') + ' />'),
  ];
  return nearPanelFrameHtml(String(node.name || '').trim() || routeNodeTitle(node) || '路线节点', '路线节点', rows, 104);
}

function nearUserGroupPanelHtml(ctx, group) {
  const rows = [
    nearRowHtml('组名', '<input class="near-input" type="text" data-action="ugroup-name" value="' + esc(group.name || '') + '" />'),
  ];
  return nearPanelFrameHtml(String(group.name || '').trim() || '编组', '编组', rows, 104);
}

/** 选中任意一个对象时的近旁快捷面板；排除的类型 / 不认识的东西返回空串。 */
export function nearPanelHtml(ctx, target) {
  if (!ctx || !target) return '';
  // 刚放下的六档投放点：先出「两级选择」面板（六档类型 → 名称），选完再关联设计。
  if (target.type === 'link-pick' && target.entity) return monsterLinkPickPanelHtml(ctx, target.entity);
  // 直接传标记（老调用 / 测试）或 { type:'marker', entity } 包装；其它对象的 entity 也可能有 kind 字段，不能靠它认。
  const marker = target.type === 'marker' && target.entity ? target.entity
    : (!target.type && target.kind && target.id ? target : null);
  if (marker) {
    if (!MARKER_KINDS.includes(marker.kind) || marker.kind === 'challenge') return '';
    if (marker.kind === 'encounter') return nearEncounterPanelHtml(ctx, marker);
    return nearOtherMarkerPanelHtml(ctx, marker);
  }
  if (target.type === 'tool' && target.tool) return nearToolPanelHtml(ctx, target.tool, target.shape || null);
  // 水域近旁快捷面板隐藏（与水域编辑入口一起收掉，只保留预览）。
  if (target.type === 'trigger-zone' && target.entity) return nearTriggerZonePanelHtml(ctx, target.entity);
  if (target.type === 'guide' && target.entity) return nearGuidePanelHtml(ctx, target.entity);
  if (target.type === 'route-node' && target.entity) return nearRouteNodePanelHtml(ctx, target.entity);
  if (target.type === 'ugroup' && target.entity) return nearUserGroupPanelHtml(ctx, target.entity);
  return '';
}

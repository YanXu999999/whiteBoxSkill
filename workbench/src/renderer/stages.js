// 15 个阶段节点的数据表：画布（8/9/13）、图（5/6/10/12）、文档（4/11/12/15）、其余占位。
//
// 界面口径（2026-12 布局调整）：
//   - 界面只留四个工作台页签（见 WORKSPACE_TABS）：内容设计 4 / 流程图 5 / 概括鸟瞰图 6 /
//     白盒 13，页签居中放在顶栏；其余阶段不再出现在左栏。
//   - 阶段 6 是可选阶段：level.json 的 meta.conceptPlanEnabled 为 false 时整项不出现，
//     顶栏只剩三个页签（见 visibleWorkspaceTabs）。
//   - 阶段表本身不改：编号、闸门、产物、就绪度判据全部照旧，测试与会话兼容仍按 15 条读。
export const STAGES = [
  { no: '1', name: '环境', kind: 'placeholder', gate: '必需项全绿', artifacts: ['环境报告.md', 'MCP报告.md'] },
  { no: '2', name: '3C 数值', kind: 'placeholder', gate: '数值有出处', artifacts: ['metrics 表'] },
  { no: '3', name: '3C 标尺', kind: 'placeholder', gate: '整关通过初步验收', artifacts: ['标尺关卡', '标尺_测站表.md'] },
  { no: '4', name: '内容设计', kind: 'doc', doc: 'design', gate: '一次拍板', artifacts: ['design.md §5'] },
  { no: '5', name: '流程图', kind: 'figure', figure: 'flow', gate: '四类自查全过', artifacts: ['流程图.drawio'] },
  { no: '6', name: '概括鸟瞰图', kind: 'figure', figure: 'concept', gate: '用户拍板', artifacts: ['概括图.svg'] },
  { no: '7', name: '机关原型', kind: 'placeholder', gate: '每个展台能跑', artifacts: ['机关关卡'] },
  { no: '8', name: '走动白盒', kind: 'canvas', gate: '从出生点走到出口', artifacts: ['白盒报告.md'] },
  { no: '9', name: '机关实例化', kind: 'canvas', gate: '能跑完整个流程', artifacts: ['机关实例'] },
  { no: '10', name: '路线与情绪', kind: 'figure', figure: 'route', gate: '用户拍板', artifacts: ['路线图.svg'] },
  { no: '11', name: '玩法规划', kind: 'doc', doc: 'plan', gate: '用户一次拍板', artifacts: ['design.md §5.5', '四份明细'] },
  { no: '12', name: '逐区投放', kind: 'figure', figure: 'area', doc: 'detail', gate: '每区完成判据', artifacts: ['区域图_<区>.svg', '四份明细'] },
  { no: '13', name: '白盒', kind: 'canvas', gate: '区完成判据', artifacts: ['几何校验报告.md'] },
  { no: '14', name: '实测与手调', kind: 'placeholder', gate: '用户判定', artifacts: ['状态.json'] },
  { no: '15', name: '差异审计', kind: 'doc', doc: 'report', gate: '用户说整体验收', artifacts: ['差异报告.md'] },
];

export const DEFAULT_STAGE = '8';

/** 左栏五组：只用于显示层折叠，不参与阶段编号与闸门。 */
export const STAGE_GROUPS = [
  { key: 'prep', name: '准备', nos: ['1', '2', '3'] },
  { key: 'design', name: '设计', nos: ['4', '5', '6'] },
  { key: 'whitebox', name: '白盒', nos: ['7', '8', '9'] },
  { key: 'plan', name: '规划', nos: ['10', '11', '12'] },
  { key: 'build', name: '构建', nos: ['13', '14', '15'] },
];

/** 中间展示窗口的四个视图页签：与阶段解耦，顺序照概念稿（3D / 2D / 计划图 / 文档）。 */
export const VIEW_TABS = [
  { id: '3d', label: '3D' },
  { id: '2d', label: '2D' },
  { id: 'figure', label: '计划图' },
  { id: 'doc', label: '文档' },
];

/** 计划图的四个槽位（与 scripts/docs.js 的 FIGURE_VIEWS 同键）。 */
export const FIGURE_KINDS = [
  { id: 'flow', label: '流程图', stage: '5' },
  { id: 'concept', label: '概括图', stage: '6' },
  { id: 'route', label: '路线图', stage: '10' },
  { id: 'area', label: '区域图', stage: '12' },
];

/**
 * 顶部工作台页签：界面只留四个入口（阶段 4 / 5 / 6 / 13），其余阶段从界面上移除。
 * 四个页签各配一个功能键（key：F1~F4，从左到右）；页签名后面直接写「（F1）」提示。
 * 阶段 6 可选：level.json 关掉它时只显示三个（见 visibleWorkspaceTabs），表本身不删；
 * 功能键固定不动——关掉概括鸟瞰图后 F3 不响应，白盒仍是 F4。
 * STAGES / STAGE_GROUPS 仍是数据源（测试、命令面板关键字、会话兼容照旧读），只是不再画出来。
 */
export const WORKSPACE_TABS = [
  { id: 'doc', no: '4', label: '内容设计', key: 'F1' },
  { id: 'flow', no: '5', label: '流程图', key: 'F2' },
  { id: 'concept', no: '6', label: '概括鸟瞰图', key: 'F3' },
  { id: 'whitebox', no: '13', label: '白盒', key: 'F4' },
  // 2026-12-18：开发项检查（内容投放列表 + 跳到白盒 3D 聚焦）。不是流程阶段，no 只作页签键。
  { id: 'check', no: 'check', label: '开发项检查', key: 'F5' },
];

/** 「开发项检查」页签占位用的阶段描述（不进 STAGES，不占流程阶段编号）。 */
export const DEV_CHECK_STAGE = Object.freeze({
  no: 'check', name: '开发项检查', kind: 'check', gate: '所有内容物投放可见可跳转', artifacts: [],
});

/** 阶段 6 的页签 id：关掉概括鸟瞰图时只摘这一项，别按编号散写。 */
export const CONCEPT_PLAN_TAB_ID = 'concept';

/** 阶段 6 开关注在 level.json 的 meta 里（缺字段 = 启用，旧文件不用迁移）。 */
export const CONCEPT_PLAN_META_KEY = 'conceptPlanEnabled';

/**
 * 概括鸟瞰图启停：只有显式写 `false` 才算关闭。
 * 没打开关卡（doc 为空）也按启用算，空态仍显示四个页签。
 */
export function conceptPlanEnabled(doc) {
  const meta = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc.meta : null;
  if (!meta || typeof meta !== 'object') return true;
  return meta[CONCEPT_PLAN_META_KEY] !== false;
}

/** 当前关卡能显示的顶栏页签：关掉阶段 6 时「概括鸟瞰图」整项不出现。 */
export function visibleWorkspaceTabs(doc) {
  if (conceptPlanEnabled(doc)) return WORKSPACE_TABS;
  return WORKSPACE_TABS.filter((tab) => tab.id !== CONCEPT_PLAN_TAB_ID);
}

/** 某个页签在当前关卡里显示不显示（顶栏 / 命令面板 / 会话恢复共用这一条）。 */
export function workspaceTabVisible(id, doc) {
  return visibleWorkspaceTabs(doc).some((tab) => tab.id === id);
}

/** 默认落在白盒：白盒是主线，内容 / 流程图 / 概括图都是它的上游材料。 */
export const DEFAULT_WORKSPACE = 'whitebox';
export const DEFAULT_WORKSPACE_STAGE = '13';

export function workspaceTab(id) {
  return WORKSPACE_TABS.find((tab) => tab.id === id) || null;
}

export function workspaceTabOf(stageNo) {
  return WORKSPACE_TABS.find((tab) => tab.no === stageNo) || null;
}

/** 功能键（'F1'~'F4'）对应的页签；大小写都认，别的键返回 null。 */
export function workspaceTabForKey(key) {
  const wanted = String(key == null ? '' : key).toUpperCase();
  if (!wanted) return null;
  return WORKSPACE_TABS.find((tab) => tab.key === wanted) || null;
}

export function isWorkspaceStage(stageNo) {
  return WORKSPACE_TABS.some((tab) => tab.no === stageNo);
}

/**
 * 页签对应的视图：内容设计=文档；流程图 / 概括鸟瞰图=计划图；白盒=画布。
 * 白盒的 2D / 3D 由 whiteboxView 单独记着 —— 去流程图 / 概念图页签时 current 会变成
 * figure，直接看 current 会把 3D 丢回 2D；所以从别的页签回白盒只认这份记忆。
 */
export function viewForTab(tab, current, whiteboxView = '') {
  if (!tab) return current || '2d';
  if (tab.id === 'doc') return 'doc';
  if (tab.id === 'flow' || tab.id === 'concept') return 'figure';
  // 开发项检查不是画布视图：保留原来记着的 2D / 3D（跳转时再切到 3D）。
  if (tab.id === 'check') return current || '2d';
  if (whiteboxView === '2d' || whiteboxView === '3d') return whiteboxView;
  return current === '3d' ? '3d' : '2d';
}

/** 这个阶段默认落在哪个计划图槽位（占位阶段返回空）。 */
export function figureKindForStage(stage) {
  return (stage && stage.figure) || '';
}

/** 这个阶段默认用哪些视图（切阶段时决定落到哪个页签；不是可选项，页签永远四个）。 */
export function stageViews(stage) {
  if (!stage) return [];
  if (stage.kind === 'canvas') return ['2d', '3d'];
  if (stage.kind === 'figure') return stage.doc ? ['figure', 'doc'] : ['figure'];
  if (stage.kind === 'doc') return ['doc'];
  return [];
}

/** 切阶段时落在哪个视图：画布保持用户上次的 2D/3D，图与文档各自固定。 */
export function defaultView(stage, current) {
  const views = stageViews(stage);
  if (!views.length) return current || '2d';
  if (stage.kind === 'canvas' && views.includes(current)) return current;
  if (stage.kind === 'figure' && current === 'doc' && views.includes('doc')) return 'doc';
  return views[0];
}

/** 阶段就绪度：有数据 / 有图 / 有文档才算 ready，缺关键数据算 warn，什么都没接入算 empty。 */
export function stageState(stage, ctx) {
  if (!stage) return 'empty';
  if (!ctx) return 'empty';
  // 没打开关卡时所有阶段都是「未接入」，不能拿 warn 冒充「缺数据」。
  if (ctx.hasLevel === false) return 'empty';
  if (stage.kind === 'figure') {
    if (Array.isArray(ctx.figures)) {
      const figs = ctx.figures.filter((f) => f.view === stage.figure);
      if (!figs.length) return 'empty';
      if (figs.some((f) => f.hasSvg && !f.stale)) return 'ready';
      return 'warn';
    }
  }
  if (stage.kind === 'doc') {
    if (Array.isArray(ctx.docs)) return docReadiness(stage, ctx.docs);
    return 'empty';
  }
  switch (stage.no) {
    case '5': return ctx.flowNodes > 0 ? 'ready' : 'warn';
    case '6': return (ctx.areas || []).length ? 'ready' : 'empty';
    case '10': return ctx.routes > 0 ? 'ready' : 'warn';
    case '12': return (ctx.markers || []).length ? 'ready' : 'warn';
    case '8':
    case '9':
    case '13': return (ctx.shapes || []).length ? 'ready' : 'empty';
    default: return 'empty';
  }
}

/** 文档阶段该有哪些文档：返回按重要度排的标题（catalog 的 title）。 */
export function wantedDocs(stage) {
  if (!stage || stage.kind !== 'doc' && !(stage.kind === 'figure' && stage.doc)) return [];
  if (stage.doc === 'design') return ['设计文档'];
  if (stage.doc === 'plan') return ['设计文档', '怪物', '道具', '场景', '机关'];
  if (stage.doc === 'detail') return ['场景', '道具', '机关', '怪物'];
  if (stage.doc === 'report') return ['差异报告'];
  return [];
}

function docReadiness(stage, docs) {
  const want = wantedDocs(stage);
  if (!want.length) return docs.length ? 'ready' : 'warn';
  const have = new Set(docs.map((d) => d.title));
  const hit = want.filter((w) => have.has(w)).length;
  if (hit === want.length) return 'ready';
  return hit > 0 ? 'warn' : 'warn';
}

export function stageByNo(no) {
  return STAGES.find((s) => s.no === no)
    || (no === DEV_CHECK_STAGE.no ? DEV_CHECK_STAGE : null)
    || STAGES.find((s) => s.no === DEFAULT_STAGE);
}

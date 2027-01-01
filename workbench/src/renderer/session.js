// 上次关闭前的界面状态：关卡、阶段、视图、页签、图槽位、折叠与显示偏好。
// 只记「怎么看」，不记任何编辑内容：盘点数据仍以文件为唯一来源。
import { STAGES, VIEW_TABS, FIGURE_KINDS, WORKSPACE_TABS } from './stages.js';

export const SESSION_KEY = 'lw.session';

const STAGE_NOS = new Set([...STAGES.map((stage) => stage.no), ...WORKSPACE_TABS.map((tab) => tab.no)]);
const VIEW_IDS = new Set([...VIEW_TABS.map((tab) => tab.id), 'stage']);
const SIDE_TABS = new Set(['props', 'legend', 'build']);
const STYLES = new Set(['schema', 'plan']);
const FIG_KINDS = new Set(FIGURE_KINDS.map((kind) => kind.id));
const RAIL_TABS = new Set(['scene', 'content', 'exp']);
/** 2026-12-18：白盒左栏改成三个切页后，旧的「上方工具区高度」不再是同一个东西，读旧会话时丢掉 railTop。 */
export const RAIL_LAYOUT = 2;

function text(value) {
  return typeof value === 'string' && value.trim() ? value : '';
}

/** 把外部读到的 session 过滤成白名单字段；坏值一律丢掉。 */
export function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  if (text(raw.file)) out.file = raw.file;
  if (text(raw.projectDir)) out.projectDir = raw.projectDir;
  if (STAGE_NOS.has(raw.stage)) out.stage = raw.stage;
  if (VIEW_IDS.has(raw.view)) out.view = raw.view;
  // 白盒里上次是 2D 还是 3D：去流程图 / 概念图页签时 view 会变成 figure，回白盒要靠它找回 3D。
  if (raw.whiteboxView === '2d' || raw.whiteboxView === '3d') out.whiteboxView = raw.whiteboxView;
  if (SIDE_TABS.has(raw.sideTab)) out.sideTab = raw.sideTab;
  if (STYLES.has(raw.style)) out.style = raw.style;
  if (Number.isInteger(raw.levelFilter)) out.levelFilter = raw.levelFilter;
  if (raw.railLayout === RAIL_LAYOUT && Number.isFinite(raw.railTop) && raw.railTop > 0) {
    out.railTop = Math.round(raw.railTop);
    out.railLayout = RAIL_LAYOUT;
  }
  if (RAIL_TABS.has(raw.railTab)) out.railTab = raw.railTab;
  if (FIG_KINDS.has(raw.figKind)) out.figKind = raw.figKind;
  if (typeof raw.figArea === 'string') out.figArea = raw.figArea;
  if (typeof raw.overlayOn === 'boolean') out.overlayOn = raw.overlayOn;
  if (Array.isArray(raw.collapsedGroups)) {
    out.collapsedGroups = [...new Set(raw.collapsedGroups.filter((key) => typeof key === 'string'))];
  }
  if (Array.isArray(raw.collapsedSections)) {
    out.collapsedSections = [...new Set(raw.collapsedSections.filter((key) => typeof key === 'string'))];
  }
  return out;
}

/** 渲染层 state → session（只取界面状态，不碰 doc/model）。 */
export function sessionFromState(state) {
  if (!state || typeof state !== 'object') return {};
  return normalizeSession({
    file: state.file || '',
    projectDir: (state.project && state.project.dir) || '',
    stage: state.stage,
    view: state.view,
    whiteboxView: state.whiteboxView,
    sideTab: state.sideTab,
    style: state.style,
    levelFilter: state.levelFilter,
    railTop: state.railTop,
    railLayout: RAIL_LAYOUT,
    railTab: state.railTab,
    figKind: state.figKind,
    figArea: state.figArea,
    overlayOn: state.overlayOn,
    collapsedGroups: state.collapsedGroups,
    collapsedSections: state.collapsedSections,
  }) || {};
}

export function readSession(storage) {
  try {
    const raw = storage.getItem(SESSION_KEY);
    if (!raw) return null;
    return normalizeSession(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeSession(storage, state) {
  try {
    storage.setItem(SESSION_KEY, JSON.stringify(sessionFromState(state)));
    return true;
  } catch {
    return false;
  }
}

/** 上次的关卡读不到了：只清文件路径，保留界面偏好。 */
export function clearSessionFile(storage) {
  const session = readSession(storage) || {};
  delete session.file;
  delete session.projectDir;
  try {
    storage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch { /* 忽略 */ }
}

// 图与文档的界面片段：只拼 HTML，事件由 main.js 统一委托。
import { outline } from '../shared/markdown.js';
import { wantedDocs } from './stages.js';

export function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

export function fmtTime(ms) {
  if (!ms) return '—';
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 这个阶段默认读哪份文档：想要的都不在就返回空串，界面给「还没有……」的引导。 */
export function defaultDocFile(stage, docs) {
  const want = wantedDocs(stage);
  for (const title of want) {
    const hit = (docs || []).find((d) => d.title === title);
    if (hit) return hit.file;
  }
  if (want.length) return '';
  return docs && docs.length ? docs[0].file : '';
}

/** 这个阶段该切到哪个阶段去读某份文档（右栏点文档时用）。 */
export function docStageFor(title) {
  if (title === '差异报告') return '15';
  if (title === '设计文档') return '4';
  if (title === '白盒报告') return '8';
  return '11';
}

/** 文档页签：四份明细 + design.md 一起列，点哪个读哪个。 */export function docTabsHtml(docs, activeFile) {
  if (!docs || !docs.length) return '';
  return docs.map((doc) => {
    const active = doc.file === activeFile ? ' active' : '';
    const kind = doc.kind === 'report' ? ' report' : '';
    return `<button class="doc-tab${active}${kind}" data-action="pick-doc" data-file="${esc(doc.file)}" title="${esc(doc.file)}">${esc(doc.title)}</button>`;
  }).join('');
}

/** 目录：只收二级 / 三级标题，点击滚动到正文里的标题。 */
export function tocHtml(headings) {
  const items = outline(headings);
  if (!items.length) return '<div class="toc-empty">这份文档没有二级标题</div>';
  return items.map((h) => `<a class="toc-item lv${h.level}" href="#${esc(h.id)}" data-action="jump-anchor" data-anchor="${esc(h.id)}">${esc(h.text)}</a>`).join('');
}

/** 图状态标签：数据比图新 / drawio 有未回写改动 / 还没出图。 */
export function figureChips(figure) {
  if (!figure) return '';
  const has = Boolean(figure.hasFigure || figure.hasSvg);
  const chips = [];
  if (!has) chips.push('<span class="chip warn">还没出图</span>');
  if (figure.stale) chips.push('<span class="chip warn" title="level.json 比图新">数据比图新</span>');
  if (figure.pendingImport) chips.push('<span class="chip bad" title="drawio 比 svg 新，可能有手工改动没回写">drawio 未回写</span>');
  if (has && !figure.stale && !figure.pendingImport) chips.push('<span class="chip ok">与数据同步</span>');
  return chips.join('');
}

/** 计划图四个槽位的页签：流程图 / 概括图 / 路线图 / 区域图，状态点来自 catalog。 */
export function figureKindTabsHtml(kinds, activeId) {
  if (!kinds || !kinds.length) return '';
  return `<div class="seg fig-kinds">${kinds.map((kind) => {
    const state = kind.state === 'ok' ? 'ok' : kind.state === 'bad' ? 'bad' : kind.state === 'warn' ? 'warn' : '';
    return `<button data-action="pick-fig-kind" data-kind="${esc(kind.id)}" class="${kind.id === activeId ? 'active' : ''}" title="${esc(kind.hint || '')}"><i class="dot ${state}"></i>${esc(kind.label)}${kind.count ? ` <b>${kind.count}</b>` : ''}</button>`;
  }).join('')}</div>`;
}

/** 图顶部动作条：四个槽位页签 + 区域下拉 + 状态 chip + 动作；阶段只做上下文。 */
export function figureBarHtml({
  figure, figures, areas, areaId, generating, error, desktop, stageNo, stageName = '', stageGate = '',
  kinds = [], activeKind = '',
}) {
  const kindTabs = figureKindTabsHtml(kinds, activeKind || (figure ? figure.view : ''));
  if (!desktop) return `${kindTabs}<span class="muted">浏览器预览：图要读工程目录并跑 Python，桌面版才有。</span>`;
  if (!figure) {
    return `${kindTabs}<span class="muted">这张图还没登记：先打开带 design/ 的工程，用命令行出图（gen_flow / gen_plan）后再回这个页签。</span>`;
  }
  const areaOptions = (figure.view === 'area' && areas && areas.length)
    ? `<label class="fig-pick" title="区域图按区切换">区域
        <select data-action="pick-area">${areas.map((a) => `<option value="${esc(a.id)}" ${a.id === areaId ? 'selected' : ''}>${esc(a.id)} ${esc(a.name || '')}</option>`).join('')}</select>
      </label>`
    : '';
  return `${kindTabs}
    ${areaOptions}
    ${figureChips(figure)}
    <span class="spacer"></span>
    ${figure.hasDrawio ? '<button class="btn tiny" data-action="fig-open-drawio">打开 drawio</button>' : ''}
    <button class="btn tiny" data-action="fig-open-folder">目录</button>
    ${error ? `<span class="chip bad" title="${esc(error)}">出图失败</span>` : ''}`;
}

/** 图区没有 svg 时的占位（不自动出图，因为会覆盖 drawio）。 */
export function emptyFigureHtml({ figure, desktop, levelName, levelJson, designDir }) {
  if (!desktop) return '<div class="fig-empty"><h3>浏览器预览里没有图</h3><div class="muted">图由 Python 读工程目录生成，只在桌面版里显示。</div></div>';
  if (!figure) {
    return `<div class="fig-empty"><h3>没有找到工程</h3><div class="muted">打开带 BuildWhiteboxTool/ 与 design/ 的工程后，这里显示 ${esc(levelName || '关卡')} 的图。</div></div>`;
  }
  const level = levelJson || '<关卡>';
  const dir = designDir || '<design>';
  const cmd = figure.view === 'flow'
    ? `python scripts/gen_flow.py "${level}" --out "${figure.drawioPath}"`
    : `python scripts/gen_plan.py "${level}" --out-dir "${dir}" --view ${figure.view}${figure.areaId ? ` --area ${figure.areaId}` : ''}`;
  return `<div class="fig-empty">
    <h3>${esc(figure.label)}还没出图</h3>
    <div class="muted">界面上不放出图按钮（免得覆盖手改）；要初稿就跑脚本：</div>
    <pre class="md-pre"><code>${esc(cmd)}</code></pre>
    <div class="muted">${figure.view === 'flow'
      ? '流程图只出 .drawio 初稿，之后在工作台里用内嵌 drawio 编辑（不再生成 SVG）。'
      : `图是派生文件，布局只有 <code>scripts/gen_flow.py</code> / <code>gen_plan.py</code> 一份。${figure.pendingImport ? '注意：drawio 比 svg 新，先跑 import_plan.py 回写。' : ''}`}</div>
  </div>`;
}

/** 没有这个文档时的引导。 */
export function emptyDocHtml({ docs, wanted }) {
  const names = (docs || []).map((d) => d.name).join('、');
  return `<div class="doc-empty">
    <h3>还没有 ${esc(wanted || '文档')}</h3>
    <div class="muted">这个阶段的产物写在 <code>&lt;工程&gt;/design/</code> 下。${names ? `现有：${esc(names)}。` : '该目录里还没有 .md 文件。'}</div>
  </div>`;
}

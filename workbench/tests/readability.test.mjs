// TASK-038 第 2 轮（R2 可读性修补）：中文用界面字体 / 长标签不竖排 / 左栏小标题不折行。
// 纯源码契约：只读 style.css 与 panels.js，不启 Electron。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
const PANELS = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');

const MONO_FAMILY = /monospace|Cascadia|Consolas/i;

/** 取某个选择器的规则体：从行首的选择器开始，到第一个 } 为止。 */
function blockOf(selector) {
  const at = CSS.indexOf('\n' + selector);
  assert.ok(at >= 0, 'style.css 里找不到选择器 ' + selector);
  const end = CSS.indexOf('}', at);
  assert.ok(end > at, selector + ' 规则没有闭合');
  return CSS.slice(at + 1, end);
}

const CJK = /[\u4e00-\u9fff]/g;
const cjkCount = (text) => (String(text).match(CJK) || []).length;

// ---------------------------------------------------------------- A3

test('A3：承载中文的界面选择器不用等宽字体（数字 / 坐标仍等宽）', () => {
  // 本轮点名必须改的两条
  for (const sel of ['.field label', '.kv dt']) {
    const block = blockOf(sel);
    assert.doesNotMatch(block, /var\(--mono\)/, sel + ' 仍在用 var(--mono)');
    assert.doesNotMatch(block, MONO_FAMILY, sel + ' 仍写着等宽字体族');
    assert.match(block, /font-family:\s*inherit/, sel + ' 应显式继承界面字体');
  }
  // 同类高风险：左栏 / 顶栏 / 底栏 / 右栏 / 设置页里承载中文的选择器（逐条核过清单）
  const chineseSelectors = [
    '.rail-foot', '.tool-tag', '.ref-pill .ref-pill-state',
    '.quick-shape', '.area-add-range', '.area-add-preview', '.area-flow-select',
    '.ctx-chip', '.hint', '.stage-gate', '.canvas3d .height-label',
    '.placeholder .artifacts', '.s2-label', '.s2-overlay-detail', '.figbar',
    '.fig-warn', '.bar-stage', '.fig-pick select', '.chip', '.doc-meta',
    '.docmain a.sec-link', '.issue-summary', '.align-state', '.wall-row',
    '.wall-quick', '.link-btn', '.stepper-note', '.ue-check .detail', '.ue-backups',
    '.palette-item .p-kind', '.palette-foot', '.settings-head > em',
    '.settings-basic-head', '.measure-card .mc-detail',
  ];
  for (const sel of chineseSelectors) {
    const block = blockOf(sel);
    assert.doesNotMatch(block, /var\(--mono\)/, sel + ' 里是中文，不该用等宽字体');
    assert.doesNotMatch(block, MONO_FAMILY, sel + ' 里是中文，不该写等宽字体族');
  }
  // 反向：纯数字 / 坐标 / 代码 / 拉丁标识仍保留等宽（防止把等宽一刀切掉）
  for (const sel of ['.coord', '.zoom', '.s2-axis-name', '.issue-row .code', '.panel h3 .panel-no']) {
    assert.match(blockOf(sel), /var\(--mono\)/, sel + ' 是数值 / 标识，应保留等宽');
  }
  // 数值输入框等宽、文本输入与下拉用界面字体
  assert.match(CSS, /\.field input\[type="number"\]\s*\{\s*font-family:\s*var\(--mono\)/, '数值输入框应保留等宽');
  assert.doesNotMatch(blockOf('.field input, .field select'), /var\(--mono\)/, '下拉选项是中文，不该用等宽');
});

// ---------------------------------------------------------------- A1

test('A1：右栏字段标签只放短名，说明走 .field-hint（不塞进标签）', () => {
  // 标签文本 ≤ 6 个汉字：静态 <label>…</label> 与 toolField('…') 的标签一起核
  const labels = [];
  for (const m of PANELS.matchAll(/<label>([^<]*)<\/label>/g)) {
    if (!m[1].includes('${')) labels.push(m[1]);
  }
  for (const m of PANELS.matchAll(/toolField\('([^']+)'/g)) labels.push(m[1]);
  assert.ok(labels.length > 10, '没扫到右栏标签（口径出错）');
  for (const label of labels) {
    assert.ok(cjkCount(label) <= 6, '字段标签过长会把标签列挤成竖排：' + label);
  }
  // 包围盒的轴名是混排（x 最小），同样不许再长
  const axis = PANELS.match(/const labels = \['([^']+)', '([^']+)', '([^']+)', '([^']+)', '([^']+)', '([^']+)'\]/);
  assert.ok(axis, '找不到包围盒轴名');
  for (const name of axis.slice(1)) assert.ok(cjkCount(name) <= 3, '轴名过长：' + name);

  // 说明走 .field-hint（左栏字段的说明仍留在标签外）
  assert.match(PANELS, /field-hint">1 = 两侧栏杆，0 = 不设</, '说明应走 .field-hint');
  // .field-hint 必须独占下面一整行（否则会被挤进 56px 标签列）
  const hint = blockOf('.field > .field-hint');
  assert.match(hint, /grid-column:\s*1 \/ -1/, '.field-hint 需跨满整行');
});

// ---------------------------------------------------------------- A2

test('A2：左栏小标题一行（标题不拆字）', () => {
  const ts = blockOf('.terrain-cat .tool-sub');
  assert.match(ts, /white-space:\s*nowrap/, '小标题行不许折行');
  assert.match(ts, /flex-wrap:\s*nowrap/, '小标题行不换行');
  // 标题用独立元素（文本节点没法 nowrap）
  assert.match(PANELS, /<span class="tool-sub-name">引导<\/span>/, '标题应包成 .tool-sub-name');
  assert.match(blockOf('.terrain-cat .tool-sub .tool-sub-name'), /white-space:\s*nowrap|font-size:\s*var\(--fs-sm\)/);
});

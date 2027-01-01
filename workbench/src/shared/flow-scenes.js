// design.md 的 §5.1 / §5.2 / §5.3 场景表：给流程图左栏「流程过程节点」的下拉取数，
// 也负责把输入框里的新名字写回对应的那张表。
//
// 纯函数，不碰 DOM、不碰文件：渲染层负责读 / 写 design.md（mtime 乐观锁），`node --test` 直接测这里。
//
// 口径（跟 references/design-doc.md 的模板一致）：
//   - 三节：5.1 核心场景 / 5.2 链接场景 / 5.3 拓展场景；表头决定列，不按列号写死。
//   - **只认「模板」表**（用户真正维护的那张）；`**示例**` 下面是参考样例，不算场景、也不写。
//     模板表靠表上方最近的一行标签（`**模板**` / `**示例**`）认；没有标签时取这一节的第一张表。
//     模板表是空的时候（只剩一行空格）下拉显示「空」，不可选。
//   - 第一列永远是场景名（5.1 / 5.3 叫「场景」，5.2 叫「从 → 到」）。
//   - 「时长（s）」/「耗时（s）」→ 节点时长；「强度」→ 节点强度；「对应区域」→ 节点区域。
//     强度只认 1–5 的单个数字；「1–2」这种区间会照样画在节点第二行，但不会写进 level.json（不猜数）。

export const SCENE_SECTIONS = [
  { id: 'core', num: '5.1', label: '核心场景', short: '核心' },
  { id: 'link', num: '5.2', label: '链接场景', short: '链接' },
  { id: 'extra', num: '5.3', label: '拓展场景', short: '拓展' },
];

/** 节点第二行（元信息）的字色：跟 gen_flow.py 的 COLORS["metaFont"] 同一个值。 */
export const META_COLOR = '#9aa4b2';

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const TABLE_ROW_RE = /^\s*\|(.+)\|\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const FENCE_RE = /^\s*```/;
const NUMBER_RE = /^\s*(\d+(?:\.\d+)?)/;
const INTENSITY_RE = /^\s*([1-5])\s*$/;
const AREA_RE = /^[A-Za-z][\w-]*\d+$/;
/** 5.3 里「无（本关不设独立拓展）」这类行不是场景，不进下拉。 */
const NONE_NAME_RE = /^(?:无(?:[（(].*)?|—|-|–)$/;

export function htmlEscape(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function splitCells(line) {
  const inner = String(line).replace(/^\s*\|/, '').replace(/\|\s*$/, '');
  const cells = [];
  let buf = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') { buf += '|'; i += 1; continue; }
    if (ch === '|') { cells.push(buf.trim()); buf = ''; continue; }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

function isNoneName(name) {
  return NONE_NAME_RE.test(String(name || '').trim());
}

/** 找 `### 5.x` 这一节的 [start, end) 行号范围；标题层级不定，取下一个同级或更高级标题为结束。 */
function sectionRange(lines, num) {
  const pattern = new RegExp(`^5\\.${num}(?:\\s|$|　)`);
  let start = -1;
  let level = 0;
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (FENCE_RE.test(lines[i])) { inFence = !inFence; continue; }
    if (inFence) continue;
    const heading = HEADING_RE.exec(lines[i]);
    if (!heading) continue;
    if (start < 0) {
      if (pattern.test(heading[2].trim())) { start = i; level = heading[1].length; }
      continue;
    }
    if (heading[1].length <= level) return { start, end: i };
  }
  return start < 0 ? null : { start, end: lines.length };
}

/** 一节里所有 Markdown 表：表头 / 分隔行 / 数据行（行号保留，反写要按行插）。 */
function tablesIn(lines, start, end) {
  const tables = [];
  let i = start + 1;
  while (i < end) {
    if (TABLE_ROW_RE.test(lines[i]) && i + 1 < end && TABLE_SEP_RE.test(lines[i + 1])) {
      const header = splitCells(lines[i]);
      const rows = [];
      let j = i + 2;
      while (j < end && TABLE_ROW_RE.test(lines[j])) {
        rows.push({ cells: splitCells(lines[j]), line: j });
        j += 1;
      }
      tables.push({ header, rows, startLine: i, sepLine: i + 1, endLine: j - 1 });
      i = j;
      continue;
    }
    i += 1;
  }
  return tables;
}

function columnIndex(header, pattern) {
  for (let i = 0; i < header.length; i += 1) {
    if (pattern.test(header[i] || '')) return i;
  }
  return -1;
}

/** 一节的表 → 场景条目（第一列名字 + 时长 / 强度 / 区域）。 */
function entriesOf(table, def) {
  if (!table) return [];
  const cols = {
    seconds: columnIndex(table.header, /时长|耗时/),
    intensity: columnIndex(table.header, /强度/),
    area: columnIndex(table.header, /对应区域/),
  };
  const out = [];
  for (const row of table.rows) {
    const name = String(row.cells[0] || '').trim();
    if (!name || isNoneName(name)) continue;
    const secondsCell = cols.seconds >= 0 ? String(row.cells[cols.seconds] || '') : '';
    const secondsMatch = NUMBER_RE.exec(secondsCell);
    const intensityCell = cols.intensity >= 0 ? String(row.cells[cols.intensity] || '').trim() : '';
    const intensityMatch = INTENSITY_RE.exec(intensityCell);
    const areaCell = cols.area >= 0 ? String(row.cells[cols.area] || '').trim() : '';
    out.push({
      id: def.id,
      num: def.num,
      label: def.label,
      name,
      seconds: secondsMatch ? Number(secondsMatch[1]) : 0,
      intensity: intensityMatch ? Number(intensityMatch[1]) : 0,
      intensityText: intensityCell,
      areaId: AREA_RE.test(areaCell) ? areaCell : '',
      line: row.line,
    });
  }
  return out;
}

/** 表上方最近那行标签：`**模板**` → '模板'，`**示例**` → '示例'，其他/没有 → ''。
 *  只往上扫到空行之外的第一句；碰到标题或上一张表就停。 */
function labelAbove(lines, table, start) {
  for (let i = table.startLine - 1; i > start; i -= 1) {
    const line = String(lines[i] || '').trim();
    if (!line) continue;
    if (HEADING_RE.test(line) || TABLE_ROW_RE.test(line)) return '';
    if (/模板|模版/.test(line)) return '模板';
    if (/示例/.test(line)) return '示例';
    return '';
  }
  return '';
}

/**
 * 解析整份 design.md。
 * @returns {{sections: Object, entries: Array, error: string}} entries 是三张「模板」表拍平的场景清单。
 */
export function parseScenes(markdown) {
  const lines = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n').split('\n');
  const sections = {};
  const entries = [];
  let anyFound = false;
  for (const def of SCENE_SECTIONS) {
    const range = sectionRange(lines, def.num.replace(/^5\./, ''));
    if (!range) {
      sections[def.id] = { ...def, found: false, table: null, entries: [], empty: true, error: `design.md 里没找到 §${def.num} ${def.label}` };
      continue;
    }
    anyFound = true;
    const tables = tablesIn(lines, range.start, range.end);
    const labeled = tables.map((table) => ({ table, label: labelAbove(lines, table, range.start) }));
    // 只认「模板」表：示例是参考样例，不列进下拉、也不反写。没有标签的单独一张表按模板算。
    const picked = labeled.find((item) => item.label === '模板') || labeled.find((item) => item.label === '') || null;
    const table = picked ? picked.table : null;
    const items = entriesOf(table, def);
    sections[def.id] = {
      ...def,
      found: true,
      table,
      entries: items,
      empty: items.length === 0,
      error: table ? '' : `§${def.num} ${def.label} 没有模板表（「示例」不算）`,
    };
    entries.push(...items);
  }
  const error = anyFound ? '' : 'design.md 里没找到 §5.1–§5.3 的场景表';
  return { sections, entries, error };
}

/** 场景名（精确匹配）→ 条目；找不到返回 null。 */
export function findScene(parsed, name) {
  const clean = String(name == null ? '' : name).trim();
  if (!clean || !parsed || !Array.isArray(parsed.entries)) return null;
  return parsed.entries.find((entry) => entry.name === clean) || null;
}

/**
 * 把新场景写回 §5.x「模板」表的最后一行；模板里的空行直接替换，不留空白行。
 * @returns {{ok: boolean, text?: string, line?: number, replacedEmpty?: boolean, section?: Object, entry?: Object, error?: string, reason?: string}}
 */
export function appendSceneRow(markdown, sectionId, name) {
  const def = SCENE_SECTIONS.find((item) => item.id === sectionId);
  if (!def) return { ok: false, error: `未知的场景表：${sectionId}` };
  const clean = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  if (!clean) return { ok: false, error: '场景名是空的' };
  const text = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n');
  const parsed = parseScenes(text);
  const section = parsed.sections[def.id];
  if (!section || !section.found || !section.table) {
    return { ok: false, error: `design.md 里没有 §${def.num} ${def.label} 的模板表，没法写新行` };
  }
  if (section.entries.some((entry) => entry.name === clean)) {
    return { ok: false, reason: 'duplicate', error: `§${def.num} ${def.label} 里已经有「${clean}」` };
  }
  const width = Math.max(2, section.table.header.length);
  const cells = new Array(width).fill('');
  cells[0] = clean.replace(/\|/g, '\\|');
  const row = `| ${cells.join(' | ')} |`;
  const lines = text.split('\n');
  const last = section.table.rows.length ? section.table.rows[section.table.rows.length - 1] : null;
  let line = -1;
  let replacedEmpty = false;
  if (last && last.cells.every((cell) => !String(cell).trim())) {
    line = last.line;
    lines[line] = row;
    replacedEmpty = true;
  } else if (last) {
    line = last.line + 1;
    lines.splice(line, 0, row);
  } else {
    line = section.table.sepLine + 1;
    lines.splice(line, 0, row);
  }
  const next = lines.join('\n');
  const reparsed = parseScenes(next);
  const entry = reparsed.entries.find((item) => item.id === def.id && item.name === clean) || null;
  return {
    ok: true,
    text: next,
    line,
    replacedEmpty,
    section: { id: def.id, num: def.num, label: def.label, short: def.short },
    entry,
  };
}

function shortNum(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** 高度令牌：`{min:0,max:8}` → `高0~8m`；单值 30 → `高30m`；空 / 非法 → 空串。
 *  与 gen_flow.py 的 node_height_label 同形（区间上下限都手填时才写区间；下限可为负 = 地下层）。 */
export function flowHeightToken(height) {
  if (height && typeof height === 'object') {
    const min = Number(height.min);
    const max = Number(height.max);
    if (Number.isFinite(min) && Number.isFinite(max) && max >= min) {
      return min === max ? `高${shortNum(min)}m` : `高${shortNum(min)}~${shortNum(max)}m`;
    }
    return '';
  }
  const single = Number(height);
  return Number.isFinite(single) && single > 0 ? `高${shortNum(single)}m` : '';
}

/** 场景条目 → 节点第二行的文字：`125s · 强度1–2 · A1 · 高0~8m`（与 gen_flow.py 的 node_caption 同形）。
 *  height 可以是单值（旧）或 `{min,max}`（快捷卡片的手填区间）；填了才追加。 */
export function nodeMetaLine(entry, height) {
  const token = flowHeightToken(height);
  if (!entry && !token) return '';
  const parts = [];
  if (Number(entry && entry.seconds) > 0) parts.push(`${shortNum(entry.seconds)}s`);
  if (entry && entry.intensityText) parts.push(`强度${entry.intensityText}`);
  if (entry && entry.areaId) parts.push(entry.areaId);
  if (token) parts.push(token);
  return parts.join(' · ');
}

/** 概括图组件的编号：`东侧城墙` + 1 → `东侧城墙 A1`（一个流程图节点可以有多块，按创建顺序编号）。 */
export function componentName(flowName, seq) {
  const name = String(flowName == null ? '' : flowName).trim();
  const no = Math.max(1, Math.round(Number(seq) || 1));
  return `${name} A${no}`.trim();
}

/** 概括图组件第二行 / 选中标签里的高度：`高0米` / `高10米`；空值返回空串。
 *  高度可以是 0（默认取流程图节点区间下限），所以 0 也要显示。 */
export function componentHeightLine(height) {
  if (height == null || String(height).trim() === '') return '';
  const h = Number(height);
  return Number.isFinite(h) && h >= 0 ? `高${shortNum(h)}米` : '';
}

/** 节点 value（drawio 的 html=1 标签）：第一行名字、第二行灰字元信息。 */
export function nodeCaptionHtml(name, meta) {
  const label = htmlEscape(name);
  const extra = String(meta == null ? '' : meta).trim();
  if (!extra) return label;
  return `${label}<br><font style='font-size:11px;color:${META_COLOR}'>${htmlEscape(extra)}</font>`;
}

// Markdown 子集 → HTML：只做 design.md 与四份明细真会用到的语法。
// 纯函数、不碰 DOM，`node --test` 直接测；渲染层只负责把结果塞进 DOM。
//
// 支持的语法（够读设计文档，不做完整 CommonMark）：
//   标题 # ~ ######（带编号的标题自动生成 §N 锚点）
//   段落 / 换行拼接（中文之间不塞空格）
//   表格（GFM，支持 :--- 对齐）
//   围栏代码块 ```lang
//   有序 / 无序列表（按缩进嵌套）
//   引用 >（内部再按块渲染，可含表格）
//   分隔线 ---
//   行内：`code`、**粗**、*斜*、[文字](链接)、§5.5 章节跳转
//
// 约定：原文里的 HTML 一律转义，不执行；链接只放 href，不插事件。

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^\s*```+\s*([^\s`]*)\s*$/;
const HR_RE = /^\s*([-*_])\s*(?:\1\s*){2,}$/;
const UL_RE = /^(\s*)[-*+]\s+(.*)$/;
const OL_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const TABLE_ROW_RE = /^\s*\|(.+)\|\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;

const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]$/;

export function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 标题编号：`5.1 核心场景` → `5.1`；没有编号返回空串。 */
export function headingNumber(text) {
  const m = /^(\d+(?:\.\d+)*)[.、]?\s+/.exec(String(text || '').trim());
  return m ? m[1] : '';
}

/** 编号 → 锚点 id（`5.1` → `sec-5-1`，避免 id 里带点的选择器麻烦）。 */
export function sectionAnchor(num) {
  return `sec-${String(num || '').replace(/\./g, '-')}`;
}

/** 两行拼成一行：中文接中文不加空格，其余加一个空格。 */
export function joinLines(a, b) {
  if (!a) return b || '';
  if (!b) return a;
  if (CJK.test(a) && /^[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/.test(b)) return a + b;
  return `${a} ${b}`;
}

/**
 * 行内渲染。options.sections 是 { "5.5": "sec-5-5" }，用来把 `§5.5` 变成跳转链接。
 */
export function renderInline(text, options = {}) {
  const sections = options.sections || {};
  const source = String(text == null ? '' : text);
  const out = [];
  // 链接的 URL 允许一层括号（`...(a)`），否则 `javascript:alert(1)` 会被截断成半截。
  const pattern = /(`[^`]*`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\((?:[^()\n]|\([^()\n]*\))+\))/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    out.push(plain(match.index > last ? source.slice(last, match.index) : '', sections));
    out.push(token(match, sections));
    last = match.index + match[0].length;
  }
  out.push(plain(source.slice(last), sections));
  return out.join('');
}

function plain(text, sections) {
  if (!text) return '';
  const escaped = esc(text);
  return escaped.replace(/§\s?(\d+(?:\.\d+)*)/g, (whole, num) => {
    const anchor = sections[num];
    if (!anchor) return whole;
    return `<a class="sec-link" href="#${anchor}" data-anchor="${anchor}" title="跳到 §${esc(num)}">§${esc(num)}</a>`;
  });
}

function token(match, sections) {
  const raw = match[0];
  if (raw.startsWith('`')) return `<code>${esc(raw.slice(1, -1))}</code>`;
  if (raw.startsWith('**')) return `<strong>${renderInline(raw.slice(2, -2), sections)}</strong>`;
  if (raw.startsWith('*')) return `<em>${renderInline(raw.slice(1, -1), sections)}</em>`;
  const link = /^\[([^\]]+)\]\(((?:[^()\n]|\([^()\n]*\))+)\)$/.exec(raw);
  if (link) {
    const href = link[2].trim();
    const safe = /^(https?:|mailto:|#)/i.test(href) ? href : '';
    const label = renderInline(link[1], sections);
    return safe
      ? `<a href="${esc(safe)}" ${safe.startsWith('#') ? '' : 'target="_blank" rel="noreferrer" '}>${label}</a>`
      : `<span title="${esc(href)}">${label}</span>`;
  }
  return esc(raw);
}

function splitCells(line) {
  const inner = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '');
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

function alignments(sep) {
  return splitCells(sep).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return '';
  });
}

function isBlockStart(line, next) {
  if (!line.trim()) return true;
  if (FENCE_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (QUOTE_RE.test(line)) return true;
  if (UL_RE.test(line) || OL_RE.test(line)) return true;
  if (TABLE_ROW_RE.test(line) && next && TABLE_SEP_RE.test(next)) return true;
  return false;
}

function startsListItem(line) {
  return UL_RE.test(line) || OL_RE.test(line);
}

function listMarker(line) {
  const ul = UL_RE.exec(line);
  if (ul) return { indent: ul[1].length, ordered: false, text: ul[2] };
  const ol = OL_RE.exec(line);
  if (ol) return { indent: ol[1].length, ordered: true, text: ol[3] };
  return null;
}

function renderList(items, sections) {
  let html = '';
  const stack = [];
  for (const item of items) {
    const tag = item.ordered ? 'ol' : 'ul';
    if (!stack.length) {
      html += `<${tag}>`;
      stack.push({ tag, indent: item.indent });
    } else if (item.indent > stack[stack.length - 1].indent) {
      html += `<${tag}>`;
      stack.push({ tag, indent: item.indent });
    } else {
      while (stack.length > 1 && item.indent < stack[stack.length - 1].indent) {
        html += `</li></${stack.pop().tag}>`;
      }
      if (stack[stack.length - 1].tag !== tag) {
        html += `</li></${stack.pop().tag}><${tag}>`;
        stack.push({ tag, indent: item.indent });
      } else {
        html += '</li>';
      }
    }
    html += `<li>${renderInline(item.text, { sections })}`;
  }
  while (stack.length) html += `</li></${stack.pop().tag}>`;
  return html;
}

/**
 * 渲染整份 Markdown。
 * @returns {{html: string, headings: Array<{level:number,num:string,text:string,id:string}>}}
 */
export function renderMarkdown(markdown) {
  const lines = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n').split('\n');
  const headings = [];
  const sections = {};
  const blocks = [];

  // 先扫一遍标题，建 §N → 锚点表，正文里的 §N 才能跳。
  for (const line of lines) {
    const m = HEADING_RE.exec(line);
    if (!m) continue;
    const text = m[2].trim();
    const num = headingNumber(text);
    if (num && !sections[num]) sections[num] = sectionAnchor(num);
  }

  let i = 0;
  let headingIndex = 0;
  while (i < lines.length) {
    const line = lines[i];
    const next = lines[i + 1] || '';

    if (!line.trim()) { i += 1; continue; }

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const lang = fence[1] || '';
      const body = [];
      i += 1;
      while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) { body.push(lines[i]); i += 1; }
      i += 1;
      blocks.push(`<pre class="md-pre"><code${lang ? ` class="lang-${esc(lang)}"` : ''}>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      const num = headingNumber(text);
      const id = num ? sectionAnchor(num) : `h-${headingIndex}`;
      headingIndex += 1;
      headings.push({ level, num, text, id });
      blocks.push(`<h${level} id="${id}">${renderInline(text, { sections })}</h${level}>`);
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) { blocks.push('<hr/>'); i += 1; continue; }

    if (QUOTE_RE.test(line)) {
      const body = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        body.push(QUOTE_RE.exec(lines[i])[1]);
        i += 1;
      }
      const inner = renderMarkdown(body.join('\n'));
      blocks.push(`<blockquote>${inner.html}</blockquote>`);
      continue;
    }

    if (TABLE_ROW_RE.test(line) && TABLE_SEP_RE.test(next)) {
      const header = splitCells(line);
      const align = alignments(next);
      i += 2;
      const rows = [];
      while (i < lines.length && TABLE_ROW_RE.test(lines[i])) {
        rows.push(splitCells(lines[i]));
        i += 1;
      }
      const style = (idx) => (align[idx] ? ` class="al-${align[idx]}"` : '');
      const head = header.map((cell, idx) => `<th${style(idx)}>${renderInline(cell, { sections })}</th>`).join('');
      const body = rows.map((row) => {
        const cells = header.map((_, idx) => `<td${style(idx)}>${renderInline(row[idx] || '', { sections })}</td>`).join('');
        return `<tr>${cells}</tr>`;
      }).join('');
      blocks.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
      continue;
    }

    if (startsListItem(line)) {
      const items = [];
      while (i < lines.length) {
        const marker = listMarker(lines[i]);
        if (marker) { items.push(marker); i += 1; continue; }
        if (!lines[i].trim()) {
          // 空行后还是列表项就继续，否则结束列表
          if (listMarker(lines[i + 1] || '')) { i += 1; continue; }
          break;
        }
        if (items.length && /^\s{2,}\S/.test(lines[i]) && !isBlockStart(lines[i], lines[i + 1])) {
          items[items.length - 1].text = joinLines(items[items.length - 1].text, lines[i].trim());
          i += 1;
          continue;
        }
        break;
      }
      blocks.push(renderList(items, sections));
      continue;
    }

    // 段落：直到空行或下一个块
    const para = [line.trim()];
    i += 1;
    while (i < lines.length && !isBlockStart(lines[i], lines[i + 1])) {
      para.push(lines[i].trim());
      i += 1;
    }
    blocks.push(`<p>${renderInline(para.reduce((acc, cur) => joinLines(acc, cur), ''), { sections })}</p>`);
  }

  return { html: blocks.join('\n'), headings, sections };
}

/** 标题表 → 目录（默认收到三级，四份明细最深的层级）。 */
export function outline(headings, maxLevel = 3) {
  return (headings || []).filter((h) => h.level >= 2 && h.level <= maxLevel);
}

export function plainText(markdown) {
  return String(markdown == null ? '' : markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`|[\]()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

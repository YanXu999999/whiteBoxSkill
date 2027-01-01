// Markdown 渲染：设计文档真会用到的语法逐条锁住，避免改渲染器时把表格 / 跳转弄坏。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  renderMarkdown, renderInline, headingNumber, sectionAnchor, outline, esc, plainText,
} from '../src/shared/markdown.js';

test('标题：带编号的生成 §N 锚点，不带编号的给序号锚点', () => {
  const { html, headings } = renderMarkdown('# L01 设计\n\n## 1. 一页速览\n\n### 5.1 核心场景\n');
  assert.match(html, /<h1 id="h-0">L01 设计<\/h1>/);
  assert.match(html, /<h2 id="sec-1">/);
  assert.match(html, /<h3 id="sec-5-1">/);
  assert.deepEqual(headings.map((h) => [h.level, h.num]), [[1, ''], [2, '1'], [3, '5.1']]);
});

test('标题编号：`5.1 核心场景` / `3.3 关键尺寸` 都认，`设置` 不认', () => {
  assert.equal(headingNumber('5.1 核心场景'), '5.1');
  assert.equal(headingNumber('1. 一页速览'), '1');
  assert.equal(headingNumber('12.1.3 细则'), '12.1.3');
  assert.equal(headingNumber('设置项'), '');
  assert.equal(sectionAnchor('5.1'), 'sec-5-1');
});

test('§ 跳转：指向存在的章节才变链接，不存在的原样保留', () => {
  const { html } = renderMarkdown('## 5. 场景\n\n### 5.5 内容规划\n\n见 §5.5 与 §9.9，另见 `§5`。\n');
  assert.match(html, /<a class="sec-link" href="#sec-5-5"/);
  assert.match(html, /§9\.9/);
  assert.doesNotMatch(html, /href="#sec-9-9"/);
  assert.match(html, /<code>§5<\/code>/, '行内代码里的 § 不该变成链接');
});

test('表格：GFM 表头 / 对齐 / 行内代码 / 转义竖线', () => {
  const md = [
    '| 项 | 值 | 说明 |',
    '|---|---:|:---:|',
    '| `capsuleRadius` | 42 | **粗** |',
    '| 门宽 | 104 | a \\| b |',
  ].join('\n');
  const { html } = renderMarkdown(md);
  assert.match(html, /<table class="md-table">/);
  assert.match(html, /<th class="al-right">值<\/th>/);
  assert.match(html, /<th class="al-center">说明<\/th>/);
  assert.match(html, /<code>capsuleRadius<\/code>/);
  assert.match(html, /<strong>粗<\/strong>/);
  assert.match(html, /a \| b/);
});

test('表格：数据行比表头多/少都不会越界', () => {
  const { html } = renderMarkdown('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |');
  assert.match(html, /<td>1<\/td><td><\/td>/);
  assert.equal((html.match(/<td>/g) || []).length, 4, '多出的单元格丢弃（表头两列）');
});

test('列表：缩进嵌套 + 有序 / 无序混排', () => {
  const { html } = renderMarkdown('1. 一\n   - 子项\n2. 二\n');
  assert.match(html, /<ol><li>一<ul><li>子项<\/li><\/ul><\/li><li>二<\/li><\/ol>/);
});

test('代码块：内容转义、语言类名保留，内部不解析 Markdown', () => {
  const { html } = renderMarkdown('```python\nprint("<编号>")\n# 不是标题\n```');
  assert.match(html, /<pre class="md-pre"><code class="lang-python">/);
  assert.match(html, /&lt;编号&gt;/);
  assert.match(html, /# 不是标题/);
  assert.doesNotMatch(html, /<h1/);
});

test('引用：可含表格，内部按块渲染', () => {
  const { html } = renderMarkdown('> 表格：\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n');
  assert.match(html, /<blockquote>[\s\S]*<table class="md-table">/);
});

test('段落：中文换行不加空格，英文换行补空格', () => {
  const cjk = renderMarkdown('这一行是中文\n接着写完。').html;
  assert.match(cjk, /<p>这一行是中文接着写完。<\/p>/);
  const latin = renderMarkdown('hello\nworld').html;
  assert.match(latin, /<p>hello world<\/p>/);
});

test('行内：`<编号>` 这类尖括号一律转义，不产生标签', () => {
  const { html } = renderMarkdown('写进 `<编号>_怪物.md`，不在代码里的 <工程> 也转义。');
  assert.match(html, /<code>&lt;编号&gt;_怪物.md<\/code>/);
  assert.match(html, /&lt;工程&gt;/);
  assert.doesNotMatch(html, /<工程>/);
});

test('行内：链接只放 href，javascript: 之类不给可点', () => {
  const ok = renderMarkdown('见 [文档](https://example.com/a)。').html;
  assert.match(ok, /<a href="https:\/\/example.com\/a" target="_blank" rel="noreferrer" >文档<\/a>/);
  const bad = renderMarkdown('见 [坏链接](javascript:alert(1))。').html;
  assert.doesNotMatch(bad, /href="javascript/);
  assert.match(bad, /<span title="javascript:alert\(1\)">坏链接<\/span>/);
});

test('分隔线 / 水平线不吞段落', () => {
  const { html } = renderMarkdown('上\n\n---\n\n下');
  assert.match(html, /<p>上<\/p>\n<hr\/>\n<p>下<\/p>/);
});

test('目录：只收二级 / 三级标题', () => {
  const { headings } = renderMarkdown('# 标题\n\n## 1. 甲\n\n### 1.1 乙\n\n#### 1.1.1 丙\n');
  assert.deepEqual(outline(headings).map((h) => h.text), ['1. 甲', '1.1 乙']);
  assert.equal(outline(headings, 4).length, 3);
});

test('esc / plainText 兜底：null 不炸', () => {
  assert.equal(esc(null), '');
  assert.equal(renderMarkdown(null).html, '');
  assert.equal(plainText('## 标题\n\n正文 | 表格').includes('标题'), true);
});

test('renderInline：单独的星号与竖线按原文输出', () => {
  assert.equal(renderInline('2 * 3 = 6'), '2 * 3 = 6');
  assert.equal(renderInline('a|b'), 'a|b');
});

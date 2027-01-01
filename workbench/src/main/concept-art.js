// 气泡图概念图的文件侧（主进程用，纯 Node，便于 node --test 直接测）：
//   · 图片库 = <工程>/design/<编号>_概念图/（用户读得到；拷工程 / 流程备份都带着）
//   · level.json 里只存相对 level.json 所在目录的路径（正斜杠），搬整个工程不会断
//   · 换图不覆盖旧文件（流程备份恢复旧图还找得回来）；删图 / 删气泡都不删文件
//   · design.md 的「概念图关键词」一节由工作台自动维护（HTML 注释包起来，改词就重写这一节）
const fs = require('node:fs');
const path = require('node:path');

const KEYWORDS_START = '<!-- lw:concept-keywords:start -->';
const KEYWORDS_END = '<!-- lw:concept-keywords:end -->';
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp'];
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp' };

function levelPaths(levelJson) {
  const abs = path.resolve(String(levelJson || ''));
  const name = path.basename(abs);
  const levelId = name.endsWith('_Level.json') ? name.slice(0, -'_Level.json'.length) : name.replace(/\.json$/i, '');
  const projectDir = path.dirname(path.dirname(abs));
  const designDir = path.join(projectDir, 'design');
  return {
    ok: Boolean(levelJson),
    levelJson: abs,
    levelId,
    projectDir,
    designDir,
    libraryDir: path.join(designDir, `${levelId}_概念图`),
    designMd: path.join(designDir, 'design.md'),
  };
}

function safeId(value) {
  return String(value == null ? '' : value).replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'bubble';
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 绝对文件 → 相对 level.json 的存储路径（正斜杠）。 */
function storedPath(levelJson, absoluteFile) {
  return path.relative(path.dirname(path.resolve(levelJson)), absoluteFile).split(path.sep).join('/');
}

/** 存储路径 → 绝对文件；必须落在 design 目录里（防越界）。 */
function resolveStoredImage(levelJson, stored) {
  if (!stored) return '';
  const info = levelPaths(levelJson);
  const abs = path.resolve(path.dirname(info.levelJson), String(stored).replace(/\//g, path.sep));
  const root = info.designDir.endsWith(path.sep) ? info.designDir : info.designDir + path.sep;
  if (abs !== info.designDir && !abs.startsWith(root)) return '';
  return abs;
}

/** 读图给渲染层：data URL（SVG / 3D 纹理由它来，不依赖 file:// 权限）。 */
function readImage(levelJson, stored) {
  const abs = resolveStoredImage(levelJson, stored);
  if (!abs) return { ok: false, error: '图片不在 design 图库内' };
  let data;
  try { data = fs.readFileSync(abs); } catch { return { ok: false, error: '找不到图片' }; }
  const mime = MIME[path.extname(abs).toLowerCase()] || 'image/png';
  return { ok: true, dataUrl: `data:${mime};base64,${data.toString('base64')}`, mtime: fs.statSync(abs).mtimeMs, bytes: data.length };
}

/** 把关卡外的本地图片拷进图库（自动改名、不覆盖旧图），返回相对路径。 */
function importImage(levelJson, bubbleId, sourceFile) {
  if (!levelJson) return { ok: false, error: '还没有打开关卡' };
  if (!sourceFile) return { ok: false, error: '没有选择图片' };
  const ext = path.extname(String(sourceFile)).toLowerCase();
  if (!IMAGE_EXTS.includes(ext)) return { ok: false, error: `只收图片：${IMAGE_EXTS.join(' ')}` };
  if (!fs.existsSync(sourceFile)) return { ok: false, error: '选中的图片不存在' };
  const info = levelPaths(levelJson);
  try {
    fs.mkdirSync(info.libraryDir, { recursive: true });
    const base = `${safeId(bubbleId)}_${timestamp()}`;
    let dest = path.join(info.libraryDir, `${base}${ext}`);
    for (let i = 2; fs.existsSync(dest) && i < 1000; i += 1) dest = path.join(info.libraryDir, `${base}-${i}${ext}`);
    fs.copyFileSync(sourceFile, dest);
    return { ok: true, image: storedPath(levelJson, dest), width: 0, height: 0 };
  } catch (error) {
    return { ok: false, error: `图片拷不进图库：${error.message}` };
  }
}

/** 占位图的落盘位置（同气泡的占位图固定一个名字；已被真图替换后原来的占位图还在）。 */
function placeholderFile(levelJson, bubbleId) {
  const info = levelPaths(levelJson);
  return path.join(info.libraryDir, `${safeId(bubbleId)}_占位.png`);
}

function plainText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

/** 表格单元格里的竖线 / 换行要压平，否则会把 markdown 表撑坏。 */
function mdCell(value) {
  return plainText(value).replace(/\|/g, '\\|') || '—';
}

function normKeywords(value) {
  const list = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(/[,，、;；\n]+/) : []);
  const out = [];
  for (const item of list) {
    const word = String(item == null ? '' : item).trim();
    if (word && !out.includes(word)) out.push(word);
  }
  return out;
}

function bubblePathOf(nodes, node) {
  const byId = new Map((nodes || []).filter((n) => n && n.id).map((n) => [String(n.id), n]));
  const parts = [];
  let cur = node;
  const seen = new Set();
  while (cur && !seen.has(String(cur.id))) {
    seen.add(String(cur.id));
    parts.unshift(plainText(cur.label || cur.id));
    cur = cur.parentId ? byId.get(String(cur.parentId)) || null : null;
  }
  return parts.join(' / ');
}

/** 有图 + 有关键词的气泡 → 关键词表的行（保气泡顺序）。 */
function keywordRows(doc) {
  const nodes = doc && doc.bubble && Array.isArray(doc.bubble.nodes) ? doc.bubble.nodes : [];
  const rows = [];
  for (const node of nodes) {
    if (!node || !node.concept || typeof node.concept !== 'object') continue;
    const image = typeof node.concept.image === 'string' ? node.concept.image.trim() : '';
    if (!image) continue;
    const words = normKeywords(node.concept.keywords);
    if (!words.length) continue;
    rows.push({ label: plainText(node.label || node.id), path: bubblePathOf(nodes, node), keywords: words });
  }
  return rows;
}

/** design.md 里的「概念图关键词」自动节；没有任何有图有词的气泡时返回空串。 */
function keywordsSection(doc) {
  const rows = keywordRows(doc);
  if (!rows.length) return '';
  const lines = [
    KEYWORDS_START,
    '## 概念图关键词',
    '',
    '> 自动生成，勿手改：由工作台按气泡图概念图自动维护，只列有图且有关键词的气泡；改词请回气泡图编辑，这一节手改会被覆盖。',
    '',
    '| 气泡 | 关键词 |',
    '| --- | --- |',
    ...rows.map((row) => `| ${mdCell(row.path)} | ${mdCell(row.keywords.join('、'))} |`),
    KEYWORDS_END,
  ];
  return lines.join('\n');
}

/** 从 design.md 文本里替换 / 删除 / 追加自动节，返回新文本（纯函数，方便测）。 */
function replaceKeywordsSection(text, section) {
  const src = String(text == null ? '' : text);
  const start = src.indexOf(KEYWORDS_START);
  const end = src.indexOf(KEYWORDS_END);
  let before = src;
  let after = '';
  if (start >= 0 && end > start) {
    before = src.slice(0, start);
    after = src.slice(end + KEYWORDS_END.length);
  }
  // 去掉旧块前后我们自己加的空行，再按需接上新块
  if (start >= 0 && end > start) {
    before = before.replace(/\n+$/, '');
    after = after.replace(/^\n+/, '');
  }
  if (!section) {
    if (start < 0 || end <= start) return src;
    let out = `${before}${after ? `\n\n${after}` : ''}`;
    out = out.replace(/[ \t]+\n/g, '\n');
    if (!out.endsWith('\n')) out += '\n';
    return out;
  }
  let head = before;
  if (head) head = head.replace(/\n+$/, '');
  let tail = after.replace(/^\n+/, '');
  let out = head ? `${head}\n\n${section}` : section;
  if (tail) out += `\n\n${tail}`;
  if (!out.endsWith('\n')) out += '\n';
  return out;
}

/** 按当前 level.json 重写 design.md 的关键词自动节：改词立刻同步（只在文件内容真变时写盘）。 */
function syncKeywords(levelJson) {
  const info = levelPaths(levelJson);
  if (!fs.existsSync(info.levelJson)) return { ok: false, error: '找不到关卡文件' };
  let doc;
  try { doc = JSON.parse(fs.readFileSync(info.levelJson, 'utf8').replace(/^\uFEFF/, '')); }
  catch (error) { return { ok: false, error: `关卡文件读不出来：${error.message}` }; }
  if (!fs.existsSync(info.designMd)) return { ok: true, skipped: true, changed: false, rows: 0, note: '没有 design.md' };
  let oldText = '';
  try { oldText = fs.readFileSync(info.designMd, 'utf8'); }
  catch (error) { return { ok: false, error: `design.md 读不出来：${error.message}` }; }
  const section = keywordsSection(doc);
  const nextText = replaceKeywordsSection(oldText, section);
  const changed = nextText !== oldText;
  if (changed) { try { fs.writeFileSync(info.designMd, nextText, 'utf8'); } catch (error) { return { ok: false, error: `design.md 写不进去：${error.message}` }; } }
  return { ok: true, changed, rows: keywordRows(doc).length };
}

module.exports = {
  KEYWORDS_START, KEYWORDS_END, IMAGE_EXTS, MIME,
  levelPaths, safeId, storedPath, resolveStoredImage, readImage, importImage, placeholderFile,
  normKeywords, bubblePathOf, keywordRows, keywordsSection, replaceKeywordsSection, syncKeywords,
};

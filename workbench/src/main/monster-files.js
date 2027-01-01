// 怪物设计的文件侧（主进程用，纯 Node，便于 node --test 直接测）：
//   · 效果图库 = <工程>/design/monsterImage/（用户读得到；拷工程 / 流程备份都带着）
//   · level.json 的设计记录里只存相对工程根的路径（正斜杠）：design/monsterImage/哥布林.png
//   · 同名不覆盖：已存在就加后缀（哥布林_2.png、哥布林_3.png …）
//   · 清理未被引用的图片只在用户手动点按钮时跑（不自动清）
//   · 保存时清除未关联投放点：在工程已有的 <设计目录>/<编号>_变更记录.md 里追加一条记录（不另建文件）
const fs = require('node:fs');
const path = require('node:path');

const IMAGE_DIR_REL = 'design/monsterImage';
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp'];
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp' };

/** 关卡文件 → 工程目录 / 设计目录 / 效果图库 / 编号。 */
function levelPaths(levelJson) {
  const abs = path.resolve(String(levelJson || ''));
  const name = path.basename(abs);
  const levelId = name.endsWith('_Level.json') ? name.slice(0, -'_Level.json'.length) : name.replace(/\.json$/i, '');
  const projectDir = path.dirname(path.dirname(abs));
  const designDir = path.join(projectDir, 'design');
  return {
    levelJson: abs,
    levelId,
    projectDir,
    designDir,
    imageDir: path.join(projectDir, 'design', 'monsterImage'),
    changeLog: path.join(designDir, `${levelId}_变更记录.md`),
  };
}

/** 设计名 → 安全文件名（保留中文，去掉路径分隔符等）；空名兜底 monster。 */
function safeName(value) {
  const text = String(value == null ? '' : value).trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^_+|_+$/g, '');
  return text || 'monster';
}

/** 相对工程根的存储路径（正斜杠）：design/monsterImage/<文件名>。 */
function storedPath(fileName) {
  return `${IMAGE_DIR_REL}/${fileName}`;
}

/** 存储路径 → 绝对文件；只认 design/monsterImage/ 下的文件（防越界）。 */
function resolveStoredImage(levelJson, stored) {
  if (!stored) return '';
  const info = levelPaths(levelJson);
  const rel = String(stored).replace(/\\/g, '/');
  const abs = path.resolve(info.projectDir, rel);
  const root = info.imageDir.endsWith(path.sep) ? info.imageDir : info.imageDir + path.sep;
  if (!abs.startsWith(root)) return '';
  return abs;
}

/** 读效果图给渲染层：data URL（缩略图 / 大图都走它）。 */
function readImage(levelJson, stored) {
  const abs = resolveStoredImage(levelJson, stored);
  if (!abs) return { ok: false, error: '效果图不在 design/monsterImage/ 里' };
  let data;
  try { data = fs.readFileSync(abs); } catch { return { ok: false, error: '找不到图片' }; }
  const mime = MIME[path.extname(abs).toLowerCase()] || 'image/png';
  return { ok: true, dataUrl: `data:${mime};base64,${data.toString('base64')}`, bytes: data.length };
}

/** 把任意目录选来的图片拷进 design/monsterImage/（同名加后缀，不覆盖已有文件）。 */
function importImage(levelJson, designName, sourceFile) {
  if (!levelJson) return { ok: false, error: '还没有打开关卡' };
  if (!sourceFile) return { ok: false, error: '没有选择图片' };
  const ext = path.extname(String(sourceFile)).toLowerCase();
  if (!IMAGE_EXTS.includes(ext)) return { ok: false, error: `只收图片：${IMAGE_EXTS.join(' ')}` };
  if (!fs.existsSync(sourceFile)) return { ok: false, error: '选中的图片不存在' };
  const info = levelPaths(levelJson);
  try {
    fs.mkdirSync(info.imageDir, { recursive: true });
    const base = safeName(designName);
    let fileName = `${base}${ext}`;
    for (let i = 2; fs.existsSync(path.join(info.imageDir, fileName)) && i < 1000; i += 1) {
      fileName = `${base}_${i}${ext}`;
    }
    const dest = path.join(info.imageDir, fileName);
    if (fs.existsSync(dest)) return { ok: false, error: '同名图片太多，先清理未引用的图片' };
    fs.copyFileSync(sourceFile, dest);
    return { ok: true, image: storedPath(fileName), file: dest };
  } catch (error) {
    return { ok: false, error: `图片拷不进 design/monsterImage/：${error.message}` };
  }
}

/** 效果图库里的全部图片文件名（相对路径 design/monsterImage/<name>）。 */
function listImages(levelJson) {
  const info = levelPaths(levelJson);
  try {
    return fs.readdirSync(info.imageDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && IMAGE_EXTS.includes(path.extname(entry.name).toLowerCase()))
      .map((entry) => storedPath(entry.name))
      .sort();
  } catch { return []; }
}

/** 清理未被引用的图片：只删 design/monsterImage/ 里、且不在 used 清单里的图片。 */
function cleanupImages(levelJson, used) {
  if (!levelJson) return { ok: false, error: '还没有打开关卡' };
  const info = levelPaths(levelJson);
  const keep = new Set((Array.isArray(used) ? used : [])
    .map((item) => String(item || '').replace(/\\/g, '/').trim())
    .filter(Boolean));
  const removed = [];
  const kept = [];
  for (const rel of listImages(levelJson)) {
    if (keep.has(rel)) { kept.push(rel); continue; }
    const abs = resolveStoredImage(levelJson, rel);
    if (!abs) continue;
    try { fs.unlinkSync(abs); removed.push(rel); } catch { /* 删不掉就留着 */ }
  }
  if (!removed.length && !fs.existsSync(info.imageDir)) return { ok: true, removed: [], kept };
  return { ok: true, removed, kept };
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 一条记录文本：保存时清除的未关联投放点（编号 + 区域 + 原名称）。 */
function clearRecordBlock(removed, version) {
  const rows = (Array.isArray(removed) ? removed : []).map((item) => {
    const id = String(item && item.id || '—');
    const area = String(item && item.areaId || '') || '未属区域';
    const ref = String(item && item.ref || '').trim() || '（无名称）';
    return `- ${id} · ${area} · ${ref}`;
  });
  return [
    '',
    `## ${stamp()} 保存时清除未关联投放点`,
    '',
    `- 版本：v${version == null ? '—' : version}`,
    `- 清除 ${rows.length} 个未关联的六档投放点（未关联任何怪物设计）：`,
    ...rows,
    '- 可从 BuildWhiteboxTool/versions/ 的快照恢复。',
    '',
  ].join('\n');
}

/** 把「保存时清除未关联投放点」追加进工程已有的 <编号>_变更记录.md（没有就建这一份已有的约定文件）。 */
function appendClearRecord(levelJson, removed, version) {
  if (!levelJson) return { ok: false, error: '还没有打开关卡' };
  const info = levelPaths(levelJson);
  const block = clearRecordBlock(removed, version);
  try {
    fs.mkdirSync(info.designDir, { recursive: true });
    let old = '';
    try { old = fs.readFileSync(info.changeLog, 'utf8'); } catch { old = ''; }
    if (!old.trim()) old = `# ${info.levelId} 变更记录\n`;
    const next = `${old.replace(/\s+$/, '')}\n${block}`;
    fs.writeFileSync(info.changeLog, next, 'utf8');
    return { ok: true, file: info.changeLog };
  } catch (error) {
    return { ok: false, error: `变更记录写不进去：${error.message}` };
  }
}

module.exports = {
  IMAGE_DIR_REL, IMAGE_EXTS, MIME,
  levelPaths, safeName, storedPath, resolveStoredImage, readImage, importImage,
  listImages, cleanupImages, clearRecordBlock, appendClearRecord,
};

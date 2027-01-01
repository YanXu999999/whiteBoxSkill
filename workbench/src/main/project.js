// 工程读写：扫描、带版本锁的保存、调 Python 校验。
// 只碰几何白名单由渲染层负责；这里是落盘与安全检查。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { migrateLevel } = require('./level-migrate');

const LEVEL_SUFFIX = '_Level.json';

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 找 skill 仓库根（scripts/validate_layout.py 所在处）。 */
function findSkillRoot(appPath) {
  const candidates = [];
  if (process.env.LW_SKILL_ROOT) candidates.push(process.env.LW_SKILL_ROOT);
  if (appPath) {
    candidates.push(path.resolve(appPath, '..'));
    candidates.push(path.resolve(appPath, '..', '..'));
    // 打包版：validate_layout.py 作为 extraResource 放在 resources/runtime/scripts 下
    candidates.push(path.resolve(path.dirname(appPath), 'runtime'));
  }
  candidates.push(path.resolve(__dirname, '..', '..', '..'));
  for (const root of candidates) {
    try {
      if (fs.existsSync(path.join(root, 'scripts', 'validate_layout.py'))) return root;
    } catch { /* 忽略 */ }
  }
  return null;
}

function listLevelFiles(dir) {
  if (!dir) return [];
  const out = [];
  const toolDir = path.join(dir, 'BuildWhiteboxTool');
  const search = fs.existsSync(toolDir) ? toolDir : dir;
  let entries = [];
  try { entries = fs.readdirSync(search, { withFileTypes: true }); } catch { return []; }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.endsWith('.json') && entry.name.includes('_Level')) out.push(path.join(search, entry.name));
  }
  out.sort();
  return out;
}

function scanProject(dir) {
  const levels = listLevelFiles(dir);
  const designDir = path.join(dir, 'design');
  let designFiles = [];
  if (fs.existsSync(designDir)) {
    designFiles = fs.readdirSync(designDir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(designDir, e.name))
      .sort();
  }
  const configPath = path.join(dir, 'BuildWhiteboxTool', 'level-whitebox.config.json');
  return {
    dir,
    levels,
    designDir: fs.existsSync(designDir) ? designDir : '',
    designFiles,
    configPath: fs.existsSync(configPath) ? configPath : '',
    hasToolDir: fs.existsSync(path.join(dir, 'BuildWhiteboxTool')),
  };
}

function readLevel(file) {
  const text = fs.readFileSync(file, 'utf8');
  let doc = null;
  let error = '';
  try {
    doc = JSON.parse(text.replace(/^\uFEFF/, ''));
    // 旧数据在载入时转换一次（路线 areas → points、引导 links → children）；不改老文件，直到用户保存。
    if (doc) migrateLevel(doc);
  } catch (err) {
    error = err.message;
  }
  return {
    file,
    text,
    sha256: sha256(text),
    doc,
    error,
    version: doc && doc.meta ? Number(doc.meta.version || 0) : 0,
    mtime: fs.statSync(file).mtimeMs,
  };
}

/** 删除前备份：同目录 backup/ 下留一份整份 JSON（不可撤销的级联删除先走这里）。 */
function backupLevel(file, tag = 'delete') {
  try {
    if (!file) return { ok: false, error: '没有关卡文件' };
    const dir = path.join(path.dirname(file), 'backup');
    fs.mkdirSync(dir, { recursive: true });
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
      + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const base = path.basename(file).replace(/\.json$/i, '');
    const out = path.join(dir, `${base}_${tag}-${stamp}.json`);
    fs.copyFileSync(file, out);
    return { ok: true, file: out, bytes: fs.statSync(out).size };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/** 乐观锁保存：期望的 sha256 必须与当前文件一致，否则拒绝。 */
function writeLevel(file, text, expectSha) {
  const current = fs.readFileSync(file, 'utf8');
  const currentSha = sha256(current);
  if (expectSha && currentSha !== expectSha) {
    return { ok: false, reason: 'stale', code: 'STALE_WRITE', sha256: currentSha };
  }
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
  return { ok: true, sha256: sha256(text), mtime: fs.statSync(file).mtimeMs };
}

/** 子进程统一走 UTF-8：Windows 上 Python 默认按 GBK 写 stdout，中文提示会变乱码、正则也匹配不到。 */
function pythonEnv() {
  return { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
}

function pythonCommand() {
  return process.env.LW_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
}

/** 调现有校验器（规则只有一份，界面只渲染）。 */
function validateLevel(skillRoot, file, timeoutMs = 60000) {
  return new Promise((resolve) => {
    if (!skillRoot) {
      resolve({ ok: false, unavailable: true, error: '未找到 skill 仓库（scripts/validate_layout.py）' });
      return;
    }
    const script = path.join(skillRoot, 'scripts', 'validate_layout.py');
    const child = spawn(pythonCommand(), [script, file, '--format', 'json'], { windowsHide: true, env: pythonEnv() });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 忽略 */ } }, timeoutMs);
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { err += chunk.toString('utf8'); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, unavailable: true, error: `python 调用失败：${error.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const result = JSON.parse(out);
        resolve({
          ok: true,
          counts: result.counts || { P0: 0, P1: 0, P2: 0 },
          issues: result.issues || [],
          exitCode: code,
        });
      } catch (error) {
        resolve({
          ok: false,
          unavailable: code === 2,
          error: err.trim() || `校验器输出无法解析（exit ${code}）`,
          raw: out.slice(0, 4000),
        });
      }
    });
  });
}

module.exports = {
  LEVEL_SUFFIX,
  sha256,
  findSkillRoot,
  listLevelFiles,
  scanProject,
  readLevel,
  writeLevel,
  backupLevel,
  validateLevel,
  pythonCommand,
  pythonEnv,
};

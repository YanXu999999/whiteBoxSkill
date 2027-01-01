// 引擎适配层（目前只有 UE）：前置检查 / 备份 / 生成 / 回读报告。
// 这里只出现引擎差异；共享层与渲染层不认识 unreal。

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const REPORT_SUFFIX = {
  build: '_白盒报告',
  smoke: '_冒烟报告',
  geometry: '_几何校验报告',
  backup: 'backup/_备份记录.json',
};

/**
 * 一次流水线由四步组成（PLAN §10.3.1）：备份 → 生成 → 冒烟 → 几何校验。
 * 每一步都是「关掉编辑器、headless 跑一个 Python 脚本」，脚本吃同一份配置；Q1 拍板只做这条命令行路径。
 */
const RUN_SCRIPTS = Object.freeze({
  backup: 'backup_level.py',
  build: 'gen_ue_blockout.py',
  smoke: 'ue_smoke_check.py',
  geometry: 'validate_ue.py',
  drift: 'drift_ue.py',
});

const RUN_LABEL = Object.freeze({
  backup: '备份',
  build: '生成',
  smoke: '冒烟',
  geometry: '几何校验',
  drift: '差异审计',
});

/** 超时：生成最久（要清旧 actor + 建全部构件），其余给 10 分钟。 */
const RUN_TIMEOUT_MS = Object.freeze({
  backup: 10 * 60 * 1000,
  build: 15 * 60 * 1000,
  smoke: 10 * 60 * 1000,
  geometry: 10 * 60 * 1000,
  drift: 10 * 60 * 1000,
});

function findUproject(projectDir) {
  if (!projectDir || !fs.existsSync(projectDir)) return '';
  const entries = fs.readdirSync(projectDir, { withFileTypes: true });
  const top = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.uproject'));
  if (top.length) return path.join(projectDir, top[0].name);
  return '';
}

function readConfig(projectDir) {
  const file = path.join(projectDir, 'BuildWhiteboxTool', 'level-whitebox.config.json');
  if (!fs.existsSync(file)) return { file, config: null };
  try {
    return { file, config: JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) };
  } catch (error) {
    return { file, config: null, error: error.message };
  }
}

function resolvePair(projectDir, config) {
  const levelJson = path.resolve(projectDir, config.levelJson || '');
  const name = path.basename(levelJson);
  const levelId = name.endsWith('_Level.json') ? name.slice(0, -'_Level.json'.length) : name.replace(/\.json$/i, '');
  let packagePath = '';
  if (config.buildPackage) packagePath = path.resolve(projectDir, config.buildPackage);
  else if (levelId) packagePath = path.join(path.dirname(levelJson), `${levelId}_构建包.json`);
  return { levelJson, levelId, packagePath };
}

function engineCommand(engineRoot) {
  if (!engineRoot) return '';
  return path.join(engineRoot, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe');
}

/** tasklist 的输出里有没有 UnrealEditor.exe。 */
function parseTasklist(text) {
  if (!text) return false;
  return /UnrealEditor\.exe/i.test(text) && !/INFO:\s*No tasks/i.test(text);
}

function editorRunning() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq UnrealEditor.exe', '/NH'], { windowsHide: true }, (error, stdout) => {
      if (error) { resolve(false); return; }
      resolve(parseTasklist(String(stdout || '')));
    });
  });
}

/** 前置检查：缺一项就不该开跑。 */
async function preflight(projectDir, skillRoot) {
  const items = [];
  const push = (id, label, ok, detail) => items.push({ id, label, ok: Boolean(ok), detail: detail || '' });

  const projOk = Boolean(projectDir) && fs.existsSync(projectDir);
  push('project', '工程目录', projOk, projectDir || '未指定');

  const uproject = projOk ? findUproject(projectDir) : '';
  push('uproject', '.uproject', Boolean(uproject), uproject || '工程根目录下没有 .uproject');

  const { file: configFile, config, error: configError } = projOk
    ? readConfig(projectDir)
    : { file: '', config: null };
  push('config', 'level-whitebox.config.json', Boolean(config && config.levelJson),
    config ? configFile : `缺配置${configError ? `（${configError}）` : ''}：先跑 env_check.py --write-config`);

  const pair = config ? resolvePair(projectDir, config) : { levelJson: '', levelId: '', packagePath: '' };
  const hasLevel = Boolean(pair.levelJson) && fs.existsSync(pair.levelJson);
  push('level', '关卡数据', hasLevel, hasLevel ? pair.levelJson : (pair.levelJson || '配置里没有 levelJson'));
  const hasPackage = Boolean(pair.packagePath) && fs.existsSync(pair.packagePath);
  push('package', '构建包（优先）', hasPackage,
    hasPackage ? pair.packagePath : '没有构建包，生成脚本会回退读 level.json');

  const engineRoot = (config && config.engineRoot) || '';
  const engineExe = engineCommand(engineRoot);
  push('engine', 'UnrealEditor-Cmd', Boolean(engineExe) && fs.existsSync(engineExe),
    engineExe || '配置里没有 engineRoot');

  const scripts = skillRoot ? path.join(skillRoot, 'scripts') : '';
  const missing = [];
  if (!scripts) missing.push('未指定技能目录');
  else {
    for (const [kind, file] of Object.entries(RUN_SCRIPTS)) {
      if (!fs.existsSync(path.join(scripts, file))) missing.push(`${file}（${RUN_LABEL[kind]}）`);
    }
  }
  push('scripts', '引擎脚本（备份 / 生成 / 冒烟 / 几何校验 / 差异审计）', missing.length === 0,
    missing.length ? `缺：${missing.join('、')}` : scripts);

  const running = await editorRunning();
  push('editor-closed', '编辑器未运行', !running,
    running ? 'UE 编辑器正在运行：先关掉编辑器，或改用编辑器内菜单执行' : '没有检测到 UnrealEditor.exe');

  return {
    projectDir,
    uproject,
    engineRoot,
    engineExe,
    config,
    configFile,
    levelJson: pair.levelJson,
    levelId: pair.levelId,
    packagePath: pair.packagePath,
    scriptsDir: scripts,
    items,
    ready: items.filter((i) => i.id !== 'package').every((i) => i.ok),
  };
}

function scriptArgs(entry, scriptName) {
  return [
    entry.uproject,
    '-run=pythonscript',
    `-script=${path.join(entry.scriptsDir, scriptName)}`,
    '-unattended',
    '-nosplash',
    '-nop4',
  ];
}

/** 四步共用一套命令行：同一份 .uproject + 同一个脚本目录，只有脚本名不同。 */
function runCommand(entry, kind) {
  const script = RUN_SCRIPTS[kind];
  if (!script) return null;
  return { exe: entry.engineExe, args: scriptArgs(entry, script) };
}

function buildCommand(entry) {
  return runCommand(entry, 'build');
}

function backupCommand(entry) {
  return runCommand(entry, 'backup');
}

let current = null;

/** 跑一次 UE 批处理；stdout/stderr 逐行回调，可取消。kind 取 backup / build / smoke / geometry。 */
function runUe(entry, kind, { onLog, timeoutMs } = {}) {
  const command = runCommand(entry, kind);
  return new Promise((resolve) => {
    if (!command) {
      resolve({ ok: false, error: `未知步骤：${kind}` });
      return;
    }
    if (current) {
      resolve({ ok: false, error: '已有一次构建在跑' });
      return;
    }
    const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : (RUN_TIMEOUT_MS[kind] || 10 * 60 * 1000);
    const env = { ...process.env };
    delete env.LW_CONFIG;
    const child = spawn(command.exe, command.args, {
      cwd: entry.projectDir,
      windowsHide: true,
      env,
    });
    current = child;
    let tail = '';
    const emit = (line) => {
      const text = String(line || '').replace(/\r$/, '');
      if (!text) return;
      tail = `${tail}${text}\n`.slice(-8000);
      if (onLog) onLog(text);
    };
    const timer = setTimeout(() => {
      emit(`[workbench] ${RUN_LABEL[kind] || kind}超时（${Math.round(limit / 60000)} 分钟），终止 UE 进程`);
      try { child.kill(); } catch { /* 忽略 */ }
    }, limit);
    child.stdout.on('data', (chunk) => String(chunk).split(/\r?\n/).forEach(emit));
    child.stderr.on('data', (chunk) => String(chunk).split(/\r?\n/).forEach(emit));
    child.on('error', (error) => {
      clearTimeout(timer);
      current = null;
      resolve({ ok: false, error: error.message, tail });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      current = null;
      resolve({ ok: code === 0, code, tail });
    });
  });
}

function cancelUe() {
  if (!current) return false;
  try { current.kill(); } catch { /* 忽略 */ }
  current = null;
  return true;
}

function readJsonIfExists(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch { return null; }
}

function readTextIfExists(file) {
  try {
    if (!fs.existsSync(file)) return '';
    return fs.readFileSync(file, 'utf8');
  } catch { return ''; }
}

/** 回读三份报告 + 备份记录。 */
function readback(entry) {
  const dir = entry.levelJson ? path.dirname(entry.levelJson) : path.join(entry.projectDir, 'BuildWhiteboxTool');
  const stem = path.join(dir, entry.levelId || 'L');
  const build = REPORT_SUFFIX.build;
  const smoke = REPORT_SUFFIX.smoke;
  const geometry = REPORT_SUFFIX.geometry;
  const backupRecords = readJsonIfExists(path.join(entry.projectDir, 'BuildWhiteboxTool', REPORT_SUFFIX.backup)) || [];
  const result = {
    build: readJsonIfExists(`${stem}${build}.json`),
    buildMd: readTextIfExists(`${stem}${build}.md`),
    smoke: readJsonIfExists(`${stem}${smoke}.json`),
    geometry: readJsonIfExists(`${stem}${geometry}.json`),
    // B12 / B4：验收三件套 + 版本快照清单（只读；读不到就是 null / 空数组）
    acceptance: {
      total: readJsonIfExists(`${stem}_总报告.json`),
      drift: readJsonIfExists(`${stem}_差异报告.json`),
      status: readJsonIfExists(`${stem}_状态.json`),
      versions: (() => {
        try {
          return fs.readdirSync(path.join(dir, 'versions'))
            .map((name) => /^v(\d+)\.json$/i.exec(name)).filter(Boolean)
            .map((m) => Number(m[1])).sort((a, b) => a - b);
        } catch { return []; }
      })(),
    },
    backups: Array.isArray(backupRecords) ? backupRecords.slice(-5) : [],
    missing: [],
  };
  if (!result.build) result.missing.push(`${entry.levelId || 'L'}${build}.json`);
  if (!result.smoke) result.missing.push(`${entry.levelId || 'L'}${smoke}.json`);
  if (!result.geometry) result.missing.push(`${entry.levelId || 'L'}${geometry}.json`);
  return result;
}

module.exports = {
  findUproject,
  readConfig,
  resolvePair,
  engineCommand,
  parseTasklist,
  preflight,
  runCommand,
  buildCommand,
  backupCommand,
  RUN_SCRIPTS,
  RUN_LABEL,
  runUe,
  cancelUe,
  readback,
};

// Electron 主进程：窗口、工程选择、文件监听、IPC。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, dialog, ipcMain, shell, Menu, screen, protocol } = require('electron');

const project = require('./project');
const ue = require('./ue');
const docs = require('./docs');
const argv = require('./argv');
const prototypeLibrary = require('./prototype-library');
const stagecheck = require('./stagecheck');
const acceptance = require('./acceptance');
const conceptArt = require('./concept-art');
const monsterFiles = require('./monster-files');

// 内嵌 drawio 编辑器走自定义协议：必须在 app ready 之前注册成标准 / 安全 scheme，
// 否则 iframe 里的 localStorage 会抛 SecurityError，编辑器初始化会静默失败。
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'drawio',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const DRAWIO_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
};

/** 内置 drawio 网页版的位置：打包版在 resources/drawio，开发版在 workbench/vendor/drawio。 */
function drawioRoot() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'drawio') : '',
    path.join(__dirname, '..', '..', 'vendor', 'drawio'),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
    } catch { /* 忽略 */ }
  }
  return '';
}

/** 跑一个 Python 脚本，取最后一行 JSON 当报告（import_flow 用）。 */
function runPythonJson(script, args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let child = null;
    try {
      child = spawn(project.pythonCommand(), [script, ...args], { windowsHide: true, env: project.pythonEnv() });
    } catch (error) {
      resolve({ ok: false, reason: 'spawn', error: error.message, report: null });
      return;
    }
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 忽略 */ } }, timeoutMs);
    child.stdout.on('data', (chunk) => { out = (out + String(chunk)).slice(-20000); });
    child.stderr.on('data', (chunk) => { err = (err + String(chunk)).slice(-20000); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, reason: 'spawn', error: error.message, report: null });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const last = out.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      let report = null;
      try { report = JSON.parse(last); } catch { report = null; }
      resolve({
        ok: code === 0 && Boolean(report && report.ok),
        code,
        report,
        error: report && Array.isArray(report.errors) && report.errors.length ? report.errors.join('；') : '',
        tail: (out + err).slice(-4000),
      });
    });
  });
}

let bridgeSource = null;
/** 注入到 drawio 页面的桥（按楼层切图层用）；从 asar 里读一次就缓存。 */
function drawioBridgeScript() {
  if (bridgeSource == null) {
    try {
      bridgeSource = fs.readFileSync(path.join(__dirname, 'drawio-bridge.js'), 'utf8');
    } catch {
      bridgeSource = '';
    }
  }
  return bridgeSource;
}

/** 跑一个 Python 脚本，只按退出码判成败，保留输出尾巴（import_plan 只打人读的文本）。 */
function runPythonText(script, args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let child = null;
    try {
      child = spawn(project.pythonCommand(), [script, ...args], { windowsHide: true, env: project.pythonEnv() });
    } catch (error) {
      resolve({ code: -1, output: String(error && error.message) });
      return;
    }
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 忽略 */ } }, timeoutMs);
    child.stdout.on('data', (chunk) => { out = (out + String(chunk)).slice(-20000); });
    child.stderr.on('data', (chunk) => { err = (err + String(chunk)).slice(-20000); });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, output: `${err}${error.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output: `${out}${err}` });
    });
  });
}

// ---------- 内置机关（批次③b-1）：新建关卡 / 老关卡自动播种 ----------

/** 内置 5 个机关的原型 id（与 builtin-prototypes/原型清单.json 一致）。 */
const BUILTIN_PROTO_IDS = ['mech.door01', 'mech.movingplatform01', 'mech.stepelevator01', 'mech.climb01', 'mech.teleport01'];

/** 从 Python 脚本的多行 JSON 输出里抠出 JSON（第一个 { 到最后一个 }）；失败返回 null。 */
function parseJsonBlock(text) {
  const s = String(text || '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; }
}

/**
 * 打开关卡前判断缺不缺内置机关（必须在 JS 里先判：seed-builtin 会无条件重写整份关卡文件）。
 * 读 <工程>/BuildWhiteboxTool/原型库/工程原型.json 的 copies[].source.id 与关卡 prototypes.needs[].copyId：
 * 内置 5 个原型每一个都要有副本、且有一张设计卡绑着那个副本的 copyId；全满足返回 []。
 */
function builtinSeedMissing(projectDir, levelDoc) {
  const copyIdBySource = {};
  try {
    const file = path.join(projectDir, 'BuildWhiteboxTool', '原型库', '工程原型.json');
    const pdata = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    for (const c of Array.isArray(pdata && pdata.copies) ? pdata.copies : []) {
      const sourceId = c && c.source && c.source.id;
      if (sourceId && !copyIdBySource[sourceId]) copyIdBySource[sourceId] = String(c.id || '');
    }
  } catch { /* 工程原型.json 没有 / 读不出来 = 一个副本都没有 */ }
  const needs = levelDoc && levelDoc.prototypes && Array.isArray(levelDoc.prototypes.needs) ? levelDoc.prototypes.needs : [];
  const bound = new Set(needs.map((n) => (n && n.copyId ? String(n.copyId) : '')).filter(Boolean));
  return BUILTIN_PROTO_IDS.filter((id) => {
    const copyId = copyIdBySource[id];
    return !copyId || !bound.has(copyId);
  });
}

/**
 * 老关卡自动播种内置机关：先在 JS 里判断缺不缺，缺才跑 scripts/prototype_library.py seed-builtin（runPythonText + 多行 JSON 解析）。
 * 齐了 → 不跑 Python、不改文件，返回 { ok: true, seeded: false, copies: [], needs: [] }。
 * 失败 → 返回 { ok: false, seeded: false, error }，调用方照常打开关卡。
 */
async function seedBuiltinLevel(skillRoot, projectDir, levelFile) {
  if (!projectDir || !levelFile) return { ok: false, seeded: false, error: '缺少工程目录或关卡文件' };
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(levelFile, 'utf8').replace(/^\uFEFF/, '')); } catch (error) {
    return { ok: false, seeded: false, error: '关卡数据读不出来：' + String((error && error.message) || error) };
  }
  const missing = builtinSeedMissing(projectDir, doc);
  if (!missing.length) return { ok: true, seeded: false, copies: [], needs: [], error: '' };
  const script = skillRoot ? path.join(skillRoot, 'scripts', 'prototype_library.py') : '';
  if (!script || !fs.existsSync(script)) return { ok: false, seeded: false, error: '没找到 scripts/prototype_library.py' };
  const result = await runPythonText(script, ['seed-builtin', '--project', projectDir, '--level', levelFile], 120000);
  const parsed = parseJsonBlock(result && result.output);
  if ((result && result.code) !== 0 || !parsed) {
    const why = String((result && result.output) || '').trim().split(/\r?\n/).filter(Boolean).pop()
      || `内置机关播种失败（exit ${result && result.code}）`;
    return { ok: false, seeded: false, error: why };
  }
  return {
    ok: true, seeded: true, error: '',
    copies: Array.isArray(parsed.copies) ? parsed.copies : [],
    needs: Array.isArray(parsed.needs) ? parsed.needs : [],
  };
}

/** 新建关卡：跑 scripts/new_level.py --json（runPythonText + 多行 JSON 解析），返回 { ok, levelFile, created, copies, needs }。 */
async function createLevelFile(skillRoot, projectDir, levelId, name) {
  const script = skillRoot ? path.join(skillRoot, 'scripts', 'new_level.py') : '';
  if (!script || !fs.existsSync(script)) return { ok: false, error: '没找到 scripts/new_level.py' };
  const args = ['--project-dir', projectDir, '--level-id', levelId, '--name', name || '', '--json'];
  const result = await runPythonText(script, args, 120000);
  const parsed = parseJsonBlock(result && result.output);
  if ((result && result.code) !== 0 || !parsed) {
    const why = String((result && result.output) || '').trim().split(/\r?\n/).filter(Boolean).pop()
      || `新建关卡失败（exit ${result && result.code}）`;
    return { ok: false, error: why };
  }
  return parsed;
}

async function serveDrawio(root, request) {
  let rel = decodeURIComponent(new URL(request.url).pathname || '/').replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  if (rel === 'lw-bridge.js') {
    const js = drawioBridgeScript();
    return new Response(js || '/* lw bridge missing */', {
      headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' },
    });
  }
  const file = path.normalize(path.join(root, rel));
  if (file !== root && !file.startsWith(root + path.sep)) {
    return new Response('forbidden', { status: 403 });
  }
  if (rel === 'index.html') {
    // 桥要赶在 drawio 的 app.min.js 之前跑：bootstrap.js 负责异步拉 app.min.js，
    // 拉完在自己的回调里立刻 App.main()，定时器抢不到，只能先挂住 EditorUi / init 的赋值。
    try {
      const html = await fs.promises.readFile(file, 'utf8');
      const injected = html.includes('<script src="js/bootstrap.js"></script>')
        ? html.replace('<script src="js/bootstrap.js"></script>',
          '<script src="lw-bridge.js"></script>\n\t<script src="js/bootstrap.js"></script>')
        : html.includes('<script src="js/main.js"></script>')
          ? html.replace('<script src="js/main.js"></script>',
            '<script src="lw-bridge.js"></script>\n<script src="js/main.js"></script>')
          : html;
      return new Response(injected, {
        headers: { 'content-type': DRAWIO_MIME['.html'], 'cache-control': 'no-cache' },
      });
    } catch {
      return new Response('not found', { status: 404 });
    }
  }
  try {
    const data = await fs.promises.readFile(file);
    return new Response(data, {
      headers: {
        'content-type': DRAWIO_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-cache',
      },
    });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

const DEBUG_LOG = path.join(os.tmpdir(), 'lw-workbench.log');
function trace(message) {
  if (!process.env.LW_DEBUG) return;
  try {
    fs.appendFileSync(DEBUG_LOG, `${new Date().toISOString()} ${message}\n`);
  } catch { /* 忽略 */ }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 调试用：LW_SHOT=<目录> 时按新界面（顶栏四个页签）自动截一组图。 */
async function captureShots(win, dir) {
  const shot = async (name) => {
    const image = await win.webContents.capturePage();
    const png = image.toPNG();
    fs.writeFileSync(path.join(dir, name), png);
    trace(`shot ${name} ${png.length}B`);
  };
  const click = (selector) => win.webContents.executeJavaScript(
    `document.querySelector(${JSON.stringify(selector)})?.click(); true`,
  );
  const run = (code) => win.webContents.executeJavaScript(code);
  win.show();
  win.focus();
  win.setAlwaysOnTop(true, 'screen-saver');
  win.webContents.setBackgroundThrottling(false);
  await sleep(2400);
  // 固定从「逐区白盒」开始：没选中 → 右栏不出现，画布吃满。
  await click('#modeTabs [data-mode="whitebox"]');
  await sleep(600);
  await click('#viewMode button[data-view="2d"]');
  await sleep(500);
  await shot('01-whitebox.png');
  // 点画布上的一个构件选中 → 右栏属性出现（左栏大纲树已移除，改成真点 2D 画布）
  const spot = await run(`(() => {
    const el = document.querySelector('#canvas2d .s2-shape');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  if (spot) {
    win.webContents.sendInputEvent({
      type: 'mouseDown', x: spot.x, y: spot.y, button: 'left', clickCount: 1,
    });
    win.webContents.sendInputEvent({
      type: 'mouseUp', x: spot.x, y: spot.y, button: 'left', clickCount: 1,
    });
  }
  await sleep(800);
  await shot('02-whitebox-select.png');
  // 右下角：选中目标时显示该对象的快捷键说明。
  await shot('03-shortcut-selected.png');
  // 3D 与轴模式
  await click('#viewMode button[data-view="3d"]');
  await sleep(1400);
  await shot('04-whitebox-3d.png');
  await click('#axisMode button[data-axis="unity"]');
  await sleep(700);
  await shot('05-3d-unity.png');
  await click('#axisMode button[data-axis="ue"]');
  await sleep(300);
  // 内容设计：左目录 + 正文，右栏不出现
  await click('#modeTabs [data-mode="doc"]');
  await sleep(1800);
  await shot('06-doc.png');
  // 文档编辑：进编辑 → 改一行 → 保存 → 还原（验证写盘与回读）
  await click('#btnDocEdit');
  await sleep(600);
  await shot('06b-doc-edit.png');
  await run("(() => { const t = document.getElementById('docEditor'); window.__lwDocOrig = t.value; t.value = t.value.replace('## 1. 一页速览', '## 1. 一页速览（工具里改的）'); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
  await click('#btnDocSave');
  await sleep(1500);
  await shot('06c-doc-saved.png');
  await click('#btnDocEdit');
  await sleep(500);
  await run("(() => { const t = document.getElementById('docEditor'); t.value = window.__lwDocOrig; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
  await click('#btnDocSave');
  await sleep(1200);
  // 切另一份文档：左栏目录跟着换
  await run("document.querySelectorAll('#docTabs [data-action=\"pick-doc\"]')[1]?.click(); true");
  await sleep(1100);
  await shot('07-doc-detail.png');
  const anchor = await run("document.querySelector('#docTocRail a[data-anchor]')?.getAttribute('data-anchor') || ''");
  if (anchor) {
    await run(`document.querySelector(${JSON.stringify(`#docTocRail a[data-anchor="${anchor}"]`)}).click(); true`);
    await sleep(800);
    await shot('08-doc-jump.png');
  }
  // 流程图：整幅
  await click('#modeTabs [data-mode="flow"]');
  await sleep(6000);
  await shot('09-flow.png');
  // 左栏不再有保存 / 重新载入 / 全图 / 重新出初稿：保存走内嵌 drawio 自己的「保存」（在 iframe 里，宿主够不着）
  await shot('09b-flow-rail.png');
  // 概括鸟瞰图：左工具占位 + 图占中右
  await click('#modeTabs [data-mode="concept"]');
  await sleep(1600);
  await shot('10-concept.png');
  // 回白盒再开命令面板
  await click('#modeTabs [data-mode="whitebox"]');
  await sleep(600);
  await run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true})); true");
  await sleep(500);
  await run("const i=document.getElementById('paletteInput'); i.value='区域'; i.dispatchEvent(new Event('input',{bubbles:true})); true");
  await sleep(400);
  await shot('11-palette.png');
  await run("document.getElementById('paletteInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true");
  await sleep(300);
  // 弹窗栈：帮助
  await click('#btnHelp');
  await sleep(500);
  await shot('12-modal-help.png');
  await run("document.querySelector('#modalStack [data-choice]').click(); true");
  await sleep(300);
  // 设置：颜色配置 / 构件默认参数（命令面板入口，浏览器预览同款）
  await run("(() => { window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true})); return true; })()");
  await sleep(350);
  await run("(() => { const el=document.getElementById('paletteInput'); el.value='颜色配置'; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  await sleep(250);
  await run("(() => { document.getElementById('paletteInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return true; })()");
  await sleep(600);
  await shot('14-color-settings.png');
  await run("document.querySelector('#modalStack [data-choice=\"cancel\"]')?.click(); true");
  await sleep(300);
  await run("(() => { window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true})); return true; })()");
  await sleep(350);
  await run("(() => { const el=document.getElementById('paletteInput'); el.value='构件默认参数'; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  await sleep(250);
  await run("(() => { document.getElementById('paletteInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return true; })()");
  await sleep(600);
  await shot('15-creation-defaults.png');
  await run("(() => { const card=document.querySelector('#modalStack .modal-card'); if(card) card.scrollTop=640; return true; })()");
  await sleep(300);
  await shot('16-creation-defaults-tools.png');
  await run("document.querySelector('#modalStack [data-choice=\"cancel\"]')?.click(); true");
  await sleep(300);
  // 从隐藏左栏的页签切回白盒：画布宽度变了，2D / 3D 要按新尺寸重画
  await click('#modeTabs [data-mode="flow"]');
  await sleep(900);
  await click('#modeTabs [data-mode="whitebox"]');
  await sleep(900);
  await shot('13-whitebox-back.png');
  // 应用一次颜色：可走面改亮洋红 → 2D / 3D 都应该立刻变色（只改内存，不保存）
  await click('#viewMode button[data-view="2d"]');
  await sleep(400);
  await run("(() => { window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true})); return true; })()");
  await sleep(350);
  await run("(() => { const el=document.getElementById('paletteInput'); el.value='颜色配置'; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  await sleep(250);
  await run("(() => { document.getElementById('paletteInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return true; })()");
  await sleep(500);
  await run("(() => { const el=document.querySelector('[data-setting=\"legend.floor.color\"]'); if(!el) return false; el.value='#ff00ff'; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  await sleep(250);
  await run("document.querySelector('#modalStack [data-choice=\"apply\"]')?.click(); true");
  await sleep(900);
  await shot('17-color-applied-2d.png');
  await click('#viewMode button[data-view="3d"]');
  await sleep(1200);
  await shot('18-color-applied-3d.png');
  // 自然光意图图（2026-12-27 · DS-3）：3D 立体光影 + 角落太阳罗盘箭头 + 引导目标高亮描边。
  // 只作预览 / 意图表达，不算验收证据（验收只认 UE 截图）；预览开关只改内存里的 3D 渲染 ——
  // 不写关卡数据、不写工程级 BuildWhiteboxTool/标尺/自然光.json。白天 / 夜晚各一张（同机位，只换时段）；
  // LW_SHOT_SUNLIGHT=doc 时按关卡数据本身的 sunlight 出一张。
  if (String(process.env.LW_SHOT_SUNLIGHT || '').toLowerCase() === 'doc') {
    await run("window.__lwPreviewSunlight && window.__lwPreviewSunlight(null); true");
    await sleep(900);
    await shot('19-sunlight-intent.png');
  } else {
    for (const [preset, name] of [['day', '19-sunlight-intent-day.png'], ['night', '20-sunlight-intent-night.png']]) {
      await run(`window.__lwPreviewSunlight && window.__lwPreviewSunlight({ mode: 'natural', preset: '${preset}' }); true`);
      await sleep(1200);
      await shot(name);
    }
  }
  win.setAlwaysOnTop(false);
  // 截图模式跑完自己退出，不留一个空窗口在桌面。
  setTimeout(() => { try { app.quit(); } catch { /* 忽略 */ } }, 600);
}

process.on('uncaughtException', (error) => trace(`uncaught: ${error && error.stack}`));
process.on('unhandledRejection', (error) => trace(`unhandledRejection: ${error && error.stack}`));
trace(`module load argv=${JSON.stringify(process.argv)}`);

if (!app) {
  // 环境里带着 ELECTRON_RUN_AS_NODE=1 时，electron 会当纯 Node 跑，这里直接说清楚。
  console.error('[workbench] 未拿到 Electron app。请检查 ELECTRON_RUN_AS_NODE 环境变量（应为空）。');
  process.exit(1);
}

// 单实例：重复运行 EXE 不再开第二个窗口，而是把已有窗口提到最前；命令行带关卡就在那个窗口打开。
// 理由：两个窗口各持一份过期数据改同一份 _Level.json，只有先保存的那个能成，另一个会被乐观锁拒掉。
if (!app.requestSingleInstanceLock()) {
  trace('second instance → 交给已有窗口后退出');
  process.exit(0);
}

app.on('second-instance', (_event, commandLine) => {
  trace(`second-instance ${JSON.stringify(commandLine)}`);
  focusWindow();
  const file = argv.levelPathFromArgs((commandLine || []).slice(1));
  if (file && win && !win.isDestroyed()) win.webContents.send('level:open-path', file);
});

let win = null;
let watcher = null;
let skillRoot = null;
let drawioDir = '';
let windowStateTimer = 0;
/** 自己写盘的时间戳：保存也会触发 fs.watch，静默窗口内不当成「外部修改」。 */
let selfWriteAt = 0;
const SELF_WRITE_GRACE_MS = 1200;

/** 把已有窗口提到最前（重复运行 exe 时走这里，不再开第二个窗口）。 */
function focusWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  // 只有 show + focus 时，Windows 的前台锁会把窗口压在别的程序后面；
  // moveTop + 短促置顶 + app.focus 才真的能让人看见它上来了。
  win.moveTop();
  win.setAlwaysOnTop(true, 'screen-saver');
  app.focus({ steal: true });
  win.focus();
  setTimeout(() => {
    if (win && !win.isDestroyed()) win.setAlwaysOnTop(false);
  }, 300);
}

/** 窗口位置：记在 userData/window.json，换显示器或位置跑出屏幕时回退成默认大小。 */
function readWindowState() {
  try {
    const file = path.join(app.getPath('userData'), 'window.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const width = Math.round(Number(raw.width)) || 0;
    const height = Math.round(Number(raw.height)) || 0;
    if (width < 1080 || height < 680) return { width: 1480, height: 900, maximized: raw.maximized === true };
    let x = Number.isFinite(Number(raw.x)) ? Math.round(Number(raw.x)) : null;
    let y = Number.isFinite(Number(raw.y)) ? Math.round(Number(raw.y)) : null;
    if (x != null && y != null) {
      const area = screen.getDisplayMatching({ x, y, width, height }).workArea;
      const offScreen = x + width < area.x + 120 || x > area.x + area.width - 120
        || y + height < area.y + 120 || y > area.y + area.height - 80;
      if (offScreen) { x = null; y = null; }
    }
    return { width, height, x, y, maximized: raw.maximized === true };
  } catch {
    return null;
  }
}

function saveWindowState() {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
    const file = path.join(app.getPath('userData'), 'window.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...bounds, maximized: win.isMaximized() }, null, 2), 'utf8');
  } catch { /* 忽略 */ }
}

function scheduleWindowStateSave() {
  clearTimeout(windowStateTimer);
  windowStateTimer = setTimeout(saveWindowState, 400);
}

// ---------------------------------------------------------------------------
// 关窗守门（2026-12-11）：点 × 先问渲染层「还有没有没保存的东西」——
// 白盒几何、文档编辑、流程图 / 概括图各自的 drawio 改动都算（以前只靠 drawio 的
// beforeunload 兜，纯白盒改动根本没有提示，关一次就丢）。
// 有才弹框：保存后关闭 = 先全存回磁盘再退出（存失败窗口留着）；仍然关闭 = 丢掉改动；
// 取消 = 留在窗口里。没有改动就直接放行（照旧走真正的 close，界面状态能记进会话）。
// 另留一道 will-prevent-unload 兜底：drawio 自己的 beforeunload 一旦拦下 unload，也走同一套问法。
// ---------------------------------------------------------------------------

/** 等渲染层回报的等待者：requestId → { resolve, timer }。 */
const closeSaveWaiters = new Map();
const unsavedWaiters = new Map();
let closeSaveSeq = 0;
let unsavedSeq = 0;
/** 一次只开一个关窗提示：连点 × 不叠框。 */
let closePromptOpen = false;
/** 已经确认可以关（没改动 / 已经存好 / 用户要丢掉）：close 事件不再拦。 */
let closeAllowed = false;
/** LW_SHOT 自动截图模式跑完自己退，不能弹框等人。 */
const AUTO_CLOSE = Boolean(process.env.LW_SHOT);

/** 问渲染层：现在有哪些还没落盘的东西。界面没回应返回 { ok:false }。 */
function requestRendererUnsavedState(timeoutMs = 6000) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) { resolve({ ok: true, unsaved: false, summary: '' }); return; }
    unsavedSeq += 1;
    const id = `u${Date.now()}-${unsavedSeq}`;
    const timer = setTimeout(() => {
      if (!unsavedWaiters.delete(id)) return;
      resolve({ ok: false });
    }, timeoutMs);
    unsavedWaiters.set(id, { resolve, timer });
    win.webContents.send('app:unsaved-state', id);
  });
}

/** 渲染层回报「有哪些没保存的」：唤起等着的那次关窗。 */
function settleUnsavedState(payload) {
  const data = payload || {};
  const waiter = unsavedWaiters.get(data.id);
  if (!waiter) return;
  clearTimeout(waiter.timer);
  unsavedWaiters.delete(data.id);
  waiter.resolve({
    ok: true,
    unsaved: data.unsaved === true,
    summary: String(data.summary || '').slice(0, 120),
  });
}

/** 让渲染层把还没落盘的改动全部存好；超时就当没存成（窗口留着，不静默丢改动）。 */
function requestRendererSaveBeforeClose(timeoutMs = 180000) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) { resolve({ ok: true }); return; }
    closeSaveSeq += 1;
    const id = `${Date.now()}-${closeSaveSeq}`;
    const timer = setTimeout(() => {
      if (!closeSaveWaiters.delete(id)) return;
      resolve({ ok: false, error: '保存超过 3 分钟没有回应' });
    }, timeoutMs);
    closeSaveWaiters.set(id, { resolve, timer });
    win.webContents.send('app:save-before-close', id);
  });
}

/** 渲染层回报「存完了」：唤起等着的那次关窗。 */
function settleCloseSave(payload) {
  const data = payload || {};
  const waiter = closeSaveWaiters.get(data.id);
  if (!waiter) return;
  clearTimeout(waiter.timer);
  closeSaveWaiters.delete(data.id);
  waiter.resolve({ ok: data.ok === true, error: data.error ? String(data.error) : '' });
}

/** 什么都不存直接关：drawio 的 beforeunload 还在，close 会被顶回来，所以销毁窗口。 */
function closeWindowDiscarding() {
  closeAllowed = true;
  saveWindowState();
  if (win && !win.isDestroyed()) win.destroy();
}

/** 确认可以关：走一次真正的 close（页面正常卸载，界面状态记进会话）。 */
function closeWindowNormally() {
  closeAllowed = true;
  saveWindowState();
  if (win && !win.isDestroyed()) win.close();
}

/** 点 × / 退出：先查有没有没保存的，有就问一句。fromUnload = drawio 已经拦下 unload 的兜底路径。 */
async function guardCloseWithUnsaved(fromUnload = false) {
  if (!win || win.isDestroyed() || closePromptOpen) return;
  // 自动截图模式跑完自己退，不能弹框等人
  if (AUTO_CLOSE) { closeWindowDiscarding(); return; }
  closePromptOpen = true;
  try {
    const state = await requestRendererUnsavedState();
    if (!state.ok) {
      // 界面没回应：问不到就别假装知道有没有改动
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['仍然关闭', '取消'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: '界面没有回应',
        message: '问不到界面里还有没有没保存的改动。',
        detail: '「仍然关闭」直接退出（可能丢掉没保存的改动）；「取消」留着，等界面缓过来再点 ×。',
      });
      trace(`close unknown choice=${response}`);
      if (response === 0) closeWindowDiscarding();
      return;
    }
    if (!state.unsaved) {
      trace('close: nothing unsaved');
      // 兜底路径下 unload 已经被 drawio 顶回来了：再 close 会来回顶，直接销毁。
      if (fromUnload) closeWindowDiscarding();
      else closeWindowNormally();
      return;
    }
    // 自动化 / 回归：LW_CLOSE_TEST=save|discard|cancel 时代替人按按钮，不弹原生框
    // （原生框抢焦点，截图 / 无人值守的回归跑不了）。正常使用不设这个变量就走真弹框。
    const autoAnswer = { save: 0, discard: 1, cancel: 2 }[process.env.LW_CLOSE_TEST];
    let response = autoAnswer;
    if (response == null) {
      ({ response } = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['保存后关闭', '仍然关闭', '取消'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
        title: '有没保存的改动',
        message: `还有没保存的改动：${state.summary || '白盒 / 图 / 文档'}。`,
        detail: '「保存后关闭」先把它们存回磁盘再退出；'
          + '「仍然关闭」会丢掉这些改动；「取消」留在窗口里。',
      }));
    } else {
      trace(`close test-answer=${process.env.LW_CLOSE_TEST}`);
    }
    trace(`close choice=${response} unsaved=${state.summary}`);
    if (response === 2) return;
    if (response === 1) { closeWindowDiscarding(); return; }
    const saved = await requestRendererSaveBeforeClose();
    if (!saved.ok) {
      trace(`close save failed: ${saved.error || ''}`);
      await dialog.showMessageBox(win, {
        type: 'error',
        buttons: ['好'],
        defaultId: 0,
        noLink: true,
        title: '没保存成功，窗口留着',
        message: '「保存后关闭」没走完，窗口没有关。',
        detail: saved.error
          ? `原因：${saved.error}`
          : '界面没有回应，可能还在忙。等一下再点 × 重试，或用「仍然关闭」。',
      });
      return;
    }
    trace('saved before close');
    closeWindowDiscarding();
  } finally {
    closePromptOpen = false;
  }
}

function createWindow() {
  const saved = readWindowState();
  const options = {
    width: saved ? saved.width : 1480,
    height: saved ? saved.height : 900,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#0f1216',
    title: '关卡白盒工作台',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };
  if (saved && saved.x != null && saved.y != null) {
    options.x = saved.x;
    options.y = saved.y;
  }
  win = new BrowserWindow(options);
  if (saved && saved.maximized) win.maximize();
  win.on('resize', scheduleWindowStateSave);
  win.on('move', scheduleWindowStateSave);
  // 点 × / 菜单退出 / 任务栏关闭都走这里：先问有没有没保存的，有就拦下来问一句。
  // 白盒几何、文档编辑、图上的改动全算（以前只靠 drawio 的 beforeunload，纯白盒改动没提示）。
  win.on('close', (event) => {
    saveWindowState();
    if (closeAllowed || AUTO_CLOSE) return;
    event.preventDefault();
    guardCloseWithUnsaved().catch((error) => trace(`close prompt failed: ${error && error.message}`));
  });
  // 兜底：drawio 自己的 beforeunload 一旦拦下 unload，也走同一套问法（正常路径上面已经拦掉了）。
  win.webContents.on('will-prevent-unload', () => {
    trace('will-prevent-unload');
    if (closeAllowed || AUTO_CLOSE) { closeWindowDiscarding(); return; }
    guardCloseWithUnsaved(true).catch((error) => trace(`close prompt failed: ${error && error.message}`));
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  if (process.env.LW_DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' });
}

/** 命令行带一份关卡 JSON 就直接打开：electron . path/to/L01_Level.json */
function cliLevelPath() {
  return argv.levelPathFromArgs(process.argv.slice(1));
}

function watchLevel(file) {
  if (watcher) { try { watcher.close(); } catch { /* 忽略 */ } watcher = null; }
  if (!file) return;
  try {
    watcher = fs.watch(file, { persistent: false }, () => {
      // 自己保存（写临时文件 + rename）同样会触发 watch：静默窗口内忽略，
      // 否则每次保存都会紧跟着「文件已被外部修改」的自动重载，来不及看改动。
      if (Date.now() - selfWriteAt < SELF_WRITE_GRACE_MS) return;
      if (win && !win.isDestroyed()) win.webContents.send('level:changed-externally', file);
    });
  } catch { watcher = null; }
}

/** 菜单里「设置 → 概括鸟瞰图 / 外观」的当前状态：渲染层每次载入 / 切换关卡 / 换主题都会同步过来。 */
const menuState = { conceptPlan: true, levelOpen: false, theme: 'dark' };

function buildMenu() {
  // 菜单只是界面：视图切换的 IPC / 快捷键处理仍留在渲染层，这里不渲染菜单项。
  // 「设置 → 概括鸟瞰图」是阶段 5 的启停开关：勾选态与可用态由渲染层按当前关卡同步
  // （menu:sync）；点一下只把新状态发回去，真正写 level.json 的是渲染层。
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '打开工程目录…',
          accelerator: 'CmdOrCtrl+O',
          click: () => win && win.webContents.send('menu:open-project'),
        },
        {
          label: '打开关卡 JSON…',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => win && win.webContents.send('menu:open-file'),
        },
        { type: 'separator' },
        {
          label: '保存',
          accelerator: 'CmdOrCtrl+S',
          click: () => win && win.webContents.send('menu:save'),
        },
        { type: 'separator' },
        { label: '开发者工具', role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '设置',
      submenu: [
        {
          id: 'concept-plan',
          label: '概括鸟瞰图',
          type: 'checkbox',
          checked: menuState.conceptPlan,
          enabled: menuState.levelOpen,
          click: (item) => {
            if (win && !win.isDestroyed()) win.webContents.send('menu:set-concept-plan', Boolean(item.checked));
          },
        },
        { type: 'separator' },
        {
          id: 'color-settings',
          label: '颜色配置…',
          enabled: menuState.levelOpen,
          click: () => {
            if (win && !win.isDestroyed()) win.webContents.send('menu:colors');
          },
        },
        {
          // 整关自然光（2026-12-27）：只改当前关卡的 level.json.sunlight；不写工程级 标尺/自然光.json。
          id: 'sunlight-settings',
          label: '自然光…',
          enabled: menuState.levelOpen,
          click: () => {
            if (win && !win.isDestroyed()) win.webContents.send('menu:sunlight');
          },
        },
        {
          id: 'creation-defaults',
          label: '构件默认参数…',
          click: () => {
            if (win && !win.isDestroyed()) win.webContents.send('menu:defaults');
          },
        },
        {
          id: 'font-settings',
          label: '界面字号…',
          click: () => {
            if (win && !win.isDestroyed()) win.webContents.send('menu:font-scale');
          },
        },
        {
          // 外观是二级菜单：鼠标停在「外观」上就在旁边展开两项单选，选中即生效，不再弹窗。
          id: 'appearance',
          label: '外观',
          submenu: [
            {
              id: 'theme-dark',
              label: '深色模式',
              type: 'radio',
              checked: menuState.theme !== 'light',
              click: () => {
                menuState.theme = 'dark';
                if (win && !win.isDestroyed()) win.webContents.send('menu:set-theme', 'dark');
              },
            },
            {
              id: 'theme-light',
              label: '浅色模式',
              type: 'radio',
              checked: menuState.theme === 'light',
              click: () => {
                menuState.theme = 'light';
                if (win && !win.isDestroyed()) win.webContents.send('menu:set-theme', 'light');
              },
            },
          ],
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  trace(`menu concept=${menuState.conceptPlan} enabled=${menuState.levelOpen}`);
}

app.whenReady().then(() => {
  trace('whenReady');
  skillRoot = project.findSkillRoot(app.getAppPath());
  trace(`skillRoot=${skillRoot}`);
  drawioDir = drawioRoot();
  trace(`drawioDir=${drawioDir || 'missing'}`);
  if (drawioDir) {
    protocol.handle('drawio', (request) => serveDrawio(drawioDir, request));
  }
  buildMenu();
  trace('menu built');
  try {
    createWindow();
    trace('window created');
  } catch (error) {
    trace(`createWindow failed: ${error && error.stack}`);
    throw error;
  }

  ipcMain.handle('app:info', () => ({
    skillRoot,
    version: app.getVersion(),
    electron: process.versions.electron,
    python: project.pythonCommand(),
    levelPath: cliLevelPath(),
  }));

  ipcMain.handle('project:open', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: '选择 UE / Unity 工程目录（含 BuildWhiteboxTool/ 或 design/）',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    const dir = res.filePaths[0];
    const info = project.scanProject(dir);
    if (info.levels.length && info.levels.length === 1) {
      const level = project.readLevel(info.levels[0]);
      watchLevel(info.levels[0]);
      return { ...info, level };
    }
    return info;
  });

  ipcMain.handle('project:scan', (_event, dir) => project.scanProject(dir));

  ipcMain.handle('level:open-dialog', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: '选择关卡 JSON（*_Level.json）',
      filters: [{ name: '关卡数据', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    const file = res.filePaths[0];
    const level = project.readLevel(file);
    const dir = path.dirname(path.dirname(file));
    watchLevel(file);
    return { file, level, dir, project: project.scanProject(dir) };
  });

  ipcMain.handle('level:read', (_event, file) => {
    const level = project.readLevel(file);
    watchLevel(file);
    return level;
  });

  ipcMain.handle('level:write', (_event, payload) => {
    const result = project.writeLevel(payload.file, payload.text, payload.expectSha);
    if (result && result.ok) selfWriteAt = Date.now();
    return result;
  });

  // 级联删除（图层 → 白盒数据）不可撤销，写之前先整份备份到 BuildWhiteboxTool/backup/。
  ipcMain.handle('level:backup', (_event, payload) => {
    const result = project.backupLevel(payload && payload.file, (payload && payload.tag) || 'delete');
    trace(`backup ok=${result.ok} file=${result.file || result.error || ''}`);
    return result;
  });

  ipcMain.handle('level:validate', async (_event, file) => {
    const result = await project.validateLevel(skillRoot, file);
    trace(`validate ok=${result.ok} counts=${JSON.stringify(result.counts || {})} error=${result.error || ''}`);
    return result;
  });

  // 保存后自动重建构建包（B2）：同一份 level.json → 同目录 <编号>_构建包.json
  ipcMain.handle('level:build-package', async (_event, file) => {
    const script = skillRoot ? path.join(skillRoot, 'scripts', 'build_package.py') : '';
    if (!script || !fs.existsSync(script)) {
      return { ok: false, unavailable: true, error: '没找到 scripts/build_package.py' };
    }
    if (!file) return { ok: false, error: '没有关卡文件' };
    const result = await runPythonText(script, [file], 120000);
    const ok = result.code === 0;
    const tail = String(result.output || '').trim();
    const last = tail.split(/\r?\n/).filter(Boolean).pop() || '';
    trace(`build-package ok=${ok} code=${result.code}`);
    return { ok, code: result.code, output: tail.slice(-2000), error: ok ? '' : (last || `构建包重建失败（exit ${result.code}）`) };
  });

  // 新建关卡（批次③b-1）：走 scripts/new_level.py（带完整 metrics + 内置 5 机关）
  ipcMain.handle('level:new', async (_event, payload) => {
    const data = payload || {};
    const out = await createLevelFile(skillRoot, data.projectDir || '', data.levelId || '', data.name || '');
    trace(`new-level ok=${out && out.ok} created=${out && out.created} error=${(out && out.error) || ''}`);
    return out;
  });

  // 老关卡自动播种内置机关（批次③b-1）：JS 先判断缺不缺，缺才跑 prototype_library.py seed-builtin；齐了文件一个字节不改。
  ipcMain.handle('level:seed-builtin', async (_event, payload) => {
    const data = payload || {};
    const out = await seedBuiltinLevel(skillRoot, data.projectDir || '', data.levelFile || '');
    if (out && out.seeded) selfWriteAt = Date.now(); // 自己写的，别被文件监听当成外部改动
    trace(`seed-builtin ok=${out && out.ok} seeded=${out && out.seeded} error=${(out && out.error) || ''}`);
    return out;
  });

  // B10/B12：工作台一键跑总报告（report_all.py → <编号>_总报告.json/.md）
  ipcMain.handle('acceptance:report-all', async (_event, file) => {
    const script = skillRoot ? path.join(skillRoot, 'scripts', 'report_all.py') : '';
    if (!script || !fs.existsSync(script)) return { ok: false, unavailable: true, error: '没找到 scripts/report_all.py' };
    if (!file) return { ok: false, error: '没有关卡文件' };
    const result = await runPythonText(script, [file], 120000);
    // 0 通过 / 1 有失败 / 3 未执行或退化：报告都写了，都算跑出结果；2 才是输入错误
    const ran = result.code === 0 || result.code === 1 || result.code === 3;
    let report = null;
    try {
      const { dir, levelId } = acceptance.levelParts(file);
      report = JSON.parse(fs.readFileSync(path.join(dir, `${levelId}_总报告.json`), 'utf8').replace(/^\uFEFF/, ''));
    } catch { report = null; }
    trace(`acceptance:report-all code=${result.code} verdict=${report && report.verdict}`);
    return {
      ok: ran && Boolean(report), code: result.code, report,
      error: ran ? '' : (String(result.output || '').trim().split(/\r?\n/).filter(Boolean).pop() || `总报告失败（exit ${result.code}）`),
    };
  });

  // B4：版本快照与区域状态（_状态.json）
  ipcMain.handle('acceptance:snapshot', (_event, file) => acceptance.snapshotVersion(file));
  ipcMain.handle('acceptance:set-area-state', (_event, payload) => acceptance.writeAreaState(payload && payload.file, payload || {}));

  // 原型工坊：母版原型库 + 当前工程副本。入册/退回只能由用户在工作台点按后写回母版。
  ipcMain.handle('prototypes:state', (_event, payload) => prototypeLibrary.projectState(payload || {}));
  ipcMain.handle('prototypes:set-library-path', (_event, payload) => {
    const data = payload || {};
    const out = prototypeLibrary.setLibraryPath(data.projectDir || '', data.libraryPath || '');
    return out.ok ? prototypeLibrary.projectState({ projectDir: data.projectDir || '', libraryDir: out.libraryPath }) : out;
  });
  ipcMain.handle('prototypes:create-library', (_event, payload) => {
    const data = payload || {};
    const out = prototypeLibrary.createLibrary(data.libraryDir || '', data.confirmed === true);
    return out.ok ? prototypeLibrary.projectState({ projectDir: data.projectDir || '', libraryDir: data.libraryDir || '' }) : out;
  });
  ipcMain.handle('prototypes:decide', (_event, payload) => prototypeLibrary.decideEntry(payload || {}));
  ipcMain.handle('prototypes:import-copy', (_event, payload) => prototypeLibrary.importCopy(payload || {}));
  ipcMain.handle('prototypes:switch-copy', (_event, payload) => prototypeLibrary.switchCopy(payload || {}));

  // 阶段查看：只读报告 / 文件的硬证据，以及工程级状态（BuildWhiteboxTool/阶段查看.json）。
  ipcMain.handle('stagecheck:evidence', (_event, payload) => {
    const data = payload || {};
    return stagecheck.buildEvidence(data.projectDir || '', data.levelFile || '', data.levelId || '');
  });
  ipcMain.handle('stagecheck:write-project', (_event, payload) => {
    const data = payload || {};
    return stagecheck.writeProjectState(data.projectDir || '', data.state || {});
  });

  ipcMain.handle('shell:open', (_event, target) => shell.openPath(target));

  ipcMain.handle('app:ready', (_event, info) => {
    trace(`app:ready ${JSON.stringify(info)}`);
    console.log('[workbench] ready', JSON.stringify(info));
    return true;
  });

  // 渲染层同步「设置 → 概括鸟瞰图」的勾选态（勾选 = 启用阶段 5；没打开关卡时置灰）与
  // 「设置 → 外观」子菜单里单选的那一项（深色 / 浅色）。
  // 重新 build 一次菜单，保证 Windows 上勾选态真的重画。
  ipcMain.handle('menu:sync', (_event, payload) => {
    const data = payload || {};
    menuState.conceptPlan = data.conceptPlan !== false;
    menuState.levelOpen = data.hasLevel === true;
    menuState.theme = data.theme === 'light' ? 'light' : 'dark';
    buildMenu();
    return true;
  });

  ipcMain.handle('ue:preflight', async (_event, projectDir) => {
    const entry = await ue.preflight(projectDir, skillRoot);
    trace(`ue:preflight ready=${entry.ready} project=${projectDir}`);
    return entry;
  });

  ipcMain.handle('ue:run', async (_event, payload) => {
    const entry = await ue.preflight(payload && payload.projectDir, skillRoot);
    if (!entry.ready) {
      return { ok: false, error: '前置检查未通过，先修 ❌ 项', entry };
    }
    const kind = payload && ['backup', 'build', 'smoke', 'geometry', 'drift'].includes(payload.kind) ? payload.kind : 'build';
    trace(`ue:run kind=${kind}`);
    const result = await ue.runUe(entry, kind, {
      onLog: (line) => {
        if (win && !win.isDestroyed()) win.webContents.send('ue:log', line);
      },
    });
    trace(`ue:run done ok=${result.ok} code=${result.code}`);
    return { ...result, entry, readback: ue.readback(entry) };
  });

  ipcMain.handle('ue:cancel', () => ue.cancelUe());

  ipcMain.handle('ue:readback', async (_event, projectDir) => {
    const entry = await ue.preflight(projectDir, skillRoot);
    return { entry, readback: ue.readback(entry) };
  });

  // ---- 文档与计划图（C-2）----

  const levelMtimeOf = (levelJson) => {
    try { return fs.statSync(levelJson).mtimeMs; } catch { return 0; }
  };

  ipcMain.handle('docs:catalog', (_event, payload) => {
    const data = payload || {};
    return docs.catalog({
      projectDir: data.projectDir,
      levelJson: data.levelJson,
      levelId: data.levelId,
      areas: data.areas || [],
      levelMtime: levelMtimeOf(data.levelJson),
    });
  });

  ipcMain.handle('docs:read', (_event, file) => docs.readDoc(file));
  ipcMain.handle('docs:write', (_event, payload) => docs.writeDoc(payload));

  ipcMain.handle('docs:figure', (_event, svgPath) => docs.readFigure(svgPath));

  // ---- 气泡图概念图（2026-12-22）：图片库、占位图、设计文档关键词自动节 ----
  ipcMain.handle('concept:read-image', (_event, payload) => {
    const data = payload || {};
    return conceptArt.readImage(data.levelJson || '', data.image || '');
  });
  ipcMain.handle('concept:import-image', async (_event, payload) => {
    const data = payload || {};
    if (!data.levelJson || !fs.existsSync(data.levelJson)) return { ok: false, error: '还没有打开关卡' };
    let source = String(data.source || '');
    if (!source) {
      const res = await dialog.showOpenDialog(win, {
        title: '选择一张概念图（会拷进这个关卡的 design 图库）',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
      source = res.filePaths[0];
    }
    return conceptArt.importImage(data.levelJson, data.bubbleId || '', source);
  });
  ipcMain.handle('concept:add-placeholder', async (_event, payload) => {
    const data = payload || {};
    if (!data.levelJson || !fs.existsSync(data.levelJson)) return { ok: false, error: '还没有打开关卡' };
    const script = skillRoot ? path.join(skillRoot, 'scripts', 'concept_images.py') : '';
    if (!script || !fs.existsSync(script)) return { ok: false, error: '没找到 scripts/concept_images.py' };
    const out = conceptArt.placeholderFile(data.levelJson, data.bubbleId || '');
    const res = await runPythonJson(script, ['placeholder', '--out', out, '--title', String(data.label || '')], 30000);
    const report = res && res.report;
    if (!res || !res.ok || !report || !report.ok) {
      return { ok: false, error: (report && report.error) || res.error || '占位图没画出来' };
    }
    return { ok: true, image: conceptArt.storedPath(data.levelJson, out), width: report.width, height: report.height };
  });
  ipcMain.handle('concept:sync-keywords', (_event, payload) => {
    const data = payload || {};
    return conceptArt.syncKeywords(data.levelJson || '');
  });

  // ---- 怪物设计效果图 / 变更记录（design/monsterImage/、design/<编号>_变更记录.md）----
  ipcMain.handle('monster:read-image', (_event, payload) => {
    const data = payload || {};
    return monsterFiles.readImage(data.levelJson || '', data.image || '');
  });
  ipcMain.handle('monster:import-image', async (_event, payload) => {
    const data = payload || {};
    if (!data.levelJson || !fs.existsSync(data.levelJson)) return { ok: false, error: '还没有打开关卡' };
    let source = String(data.source || '');
    if (!source) {
      const res = await dialog.showOpenDialog(win, {
        title: '选择怪物效果图（会拷进 design/monsterImage/）',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
      source = res.filePaths[0];
    }
    return monsterFiles.importImage(data.levelJson, data.designName || '', source);
  });
  ipcMain.handle('monster:cleanup-images', (_event, payload) => {
    const data = payload || {};
    return monsterFiles.cleanupImages(data.levelJson || '', data.used || []);
  });
  ipcMain.handle('monster:record-clear', (_event, payload) => {
    const data = payload || {};
    return monsterFiles.appendClearRecord(data.levelJson || '', data.removed || [], data.version);
  });

  ipcMain.handle('drawio:info', () => ({ ok: Boolean(drawioDir), dir: drawioDir }));
  ipcMain.handle('drawio:read', (_event, file) => docs.readDrawio(file));
  ipcMain.handle('drawio:save', (_event, payload) => docs.writeDrawio(payload));

  // 关窗「保存后关闭」：渲染层把改动存完后回报一次（见 guardCloseWithUnsaved）。
  ipcMain.on('app:save-before-close-result', (_event, payload) => {
    trace(`save-before-close result ok=${Boolean(payload && payload.ok)}`);
    settleCloseSave(payload);
  });
  // 关窗前先问渲染层「还有没有没保存的」：白盒 / 文档 / 两张 drawio 图都算。
  ipcMain.on('app:unsaved-state-result', (_event, payload) => {
    trace(`unsaved-state unsaved=${Boolean(payload && payload.unsaved)} summary=${(payload && payload.summary) || ''}`);
    settleUnsavedState(payload);
  });

  // drawio → level.json：调 scripts/import_flow.py，最后一行是 JSON 报告。
  ipcMain.handle('flow:import', async (_event, payload) => {
    const data = payload || {};
    const script = skillRoot ? path.join(skillRoot, 'scripts', 'import_flow.py') : '';
    if (!script || !fs.existsSync(script)) return { ok: false, reason: 'no-script', error: '没找到 scripts/import_flow.py' };
    if (!data.levelJson || !fs.existsSync(data.levelJson)) return { ok: false, reason: 'no-level', error: '关卡文件不存在' };
    if (!data.drawioPath || !fs.existsSync(data.drawioPath)) return { ok: false, reason: 'no-drawio', error: 'drawio 不存在' };
    const res = await runPythonJson(script, [data.levelJson, data.drawioPath], 60000);
    trace(`flow:import code=${res.code} changed=${Boolean(res.report && res.report.changed)}`);
    return res;
  });

  // 概念图 → level.json：import_plan.py 只回写白名单几何（区域框 / 标记位置），版本锁在脚本里。
  ipcMain.handle('plan:import', async (_event, payload) => {
    const data = payload || {};
    const script = skillRoot ? path.join(skillRoot, 'scripts', 'import_plan.py') : '';
    if (!script || !fs.existsSync(script)) return { ok: false, reason: 'no-script', error: '没找到 scripts/import_plan.py' };
    if (!data.levelJson || !fs.existsSync(data.levelJson)) return { ok: false, reason: 'no-level', error: '关卡文件不存在' };
    if (!data.drawioPath || !fs.existsSync(data.drawioPath)) return { ok: false, reason: 'no-drawio', error: 'drawio 不存在' };
    const res = await runPythonText(script, [data.drawioPath, '--level', data.levelJson], 60000);
    const changed = /已回写\s+\d+\s+个元素/.test(res.output);
    // 「没有可回写的元素」是正常情况：图里已经没有带 id 的区域/标记（手画的图），图本身已经存了。
    const nothing = /没有可回写的元素/.test(res.output);
    // 图上连一个数据里有的对象都没有（只画了组件 / 区域框与标记都被删过）：
    // 也不是「几何没变」，要告诉用户这张图本来就不回写 level.json。
    const noObjects = /NO_IMPORTABLE/.test(res.output);
    trace(`plan:import code=${res.code} changed=${changed} nothing=${nothing} noObjects=${noObjects}`);
    return {
      ok: res.code === 0 || nothing,
      code: res.code,
      changed,
      skipped: nothing || noObjects,
      note: nothing
        ? '图里没有带 id 的区域 / 标记，几何不回写（drawio 已保存）'
        : noObjects
          ? '这张图里没有区域框 / 标记，只存 drawio（组件的位置 / 高度只存在图里）：level.json 不需要改'
          : '',
      output: res.output.slice(-4000),
      error: res.code === 0 || nothing ? '' : (res.output.trim().split(/\r?\n/).filter(Boolean).pop() || '导入失败'),
    };
  });

  ipcMain.handle('docs:generate', async (_event, payload) => {
    const data = payload || {};
    const spec = docs.figureSpec({
      view: data.view,
      projectDir: data.projectDir,
      levelJson: data.levelJson,
      levelId: data.levelId,
      areaId: data.areaId,
    });
    if (!spec) return { ok: false, reason: 'bad-view', error: `未知的图：${data.view || '空'}` };
    trace(`docs:generate view=${data.view} area=${data.areaId || '-'} force=${Boolean(data.force)}`);
    const result = await docs.generate(spec, {
      skillRoot,
      levelMtime: levelMtimeOf(data.levelJson),
      force: Boolean(data.force),
    });
    trace(`docs:generate done ok=${result.ok} reason=${result.reason || ''}`);
    return result;
  });

  // 流程图 / 气泡图的 5 份滚动备份：重出前 / 恢复前自动拍，界面里可列、可读、可恢复。
  const flowBackupScriptPath = () => (skillRoot ? path.join(skillRoot, 'scripts', 'flow_backup.py') : '');
  const flowBackupCall = async (args) => {
    const script = flowBackupScriptPath();
    if (!script || !fs.existsSync(script)) return { ok: false, error: '没找到 scripts/flow_backup.py' };
    const res = await runPythonJson(script, args, 60000);
    if (res && res.report) return res.report;
    return { ok: false, error: (res && (res.error || res.reason)) || '流程图备份失败' };
  };
  ipcMain.handle('flow:backup-save', (_event, payload) => flowBackupCall([
    'save', String((payload && payload.levelJson) || ''), String((payload && payload.drawioPath) || ''),
    '--reason', String((payload && payload.reason) || '流程图变更'),
  ]));
  ipcMain.handle('flow:backup-list', (_event, payload) => flowBackupCall([
    'list', String((payload && payload.levelJson) || ''),
  ]));
  ipcMain.handle('flow:backup-read', (_event, payload) => flowBackupCall([
    'read', String((payload && payload.levelJson) || ''), String((payload && payload.file) || ''),
  ]));
  ipcMain.handle('flow:backup-restore', (_event, payload) => flowBackupCall([
    'restore', String((payload && payload.levelJson) || ''), String((payload && payload.drawioPath) || ''),
    String((payload && payload.file) || ''),
  ]));

  win.webContents.on('did-finish-load', () => {
    trace('did-finish-load');
    const file = cliLevelPath();
    trace(`cliLevelPath=${file}`);
    if (file) win.webContents.send('level:open-path', file);
    if (process.env.LW_SHOT) {
      const dir = process.env.LW_SHOT;
      try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 忽略 */ }
      captureShots(win, dir)
        .catch((error) => trace(`shots failed: ${error && error.stack}`))
        .finally(() => { try { app.quit(); } catch { /* 忽略 */ } });
    }
  });
  win.webContents.on('render-process-gone', (_event, details) => trace(`render-gone ${JSON.stringify(details)}`));
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    trace(`console[${level}] ${message} (${String(sourceId || '').split(/[\\/]/).pop()}:${line})`);
  });
  win.on('closed', () => trace('window closed'));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (watcher) { try { watcher.close(); } catch { /* 忽略 */ } }
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', saveWindowState);

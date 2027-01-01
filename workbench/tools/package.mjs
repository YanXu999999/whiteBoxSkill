// 打包成双击可用的免安装桌面版：dist/白盒工作台-win32-x64/白盒工作台.exe
// 用法：node tools/package.mjs
import { packager } from '@electron/packager';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
// 默认出到 dist/；应用正开着时那个目录被 exe 占着（EBUSY），可以用 LW_DIST=dist-next 出一份新的。
const out = process.env.LW_DIST ? path.resolve(root, String(process.env.LW_DIST)) : path.join(root, 'dist');

function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    try {
      total += entry.isDirectory() ? dirSize(full) : fs.statSync(full).size;
    } catch { /* 忽略 */ }
  }
  return total;
}

if (!fs.existsSync(path.join(root, 'src', 'renderer', 'bundle.js'))) {
  console.error('缺少 src/renderer/bundle.js，先跑 npm run build');
  process.exit(1);
}

const electronVersion = JSON.parse(
  fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8'),
).version;

// 打包不再联网：把 node_modules 里的 Electron 解压目录压成官方命名的 zip，
// 用 electronZipDir 指给 packager（GitHub 断线时也能出包）。
const zipDir = path.join(root, 'build', 'electron-zip');
const zipName = `electron-v${electronVersion}-win32-x64.zip`;
const zipPath = path.join(zipDir, zipName);
if (!fs.existsSync(zipPath)) {
  const dist = path.join(root, 'node_modules', 'electron', 'dist');
  if (!fs.existsSync(path.join(dist, 'electron.exe'))) {
    console.error(`缺少 Electron 解压目录：${dist}`);
    process.exit(1);
  }
  fs.mkdirSync(zipDir, { recursive: true });
  console.log(`压缩本地 Electron → ${zipName}`);
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Compress-Archive -Path '${path.join(dist, '*')}' -DestinationPath '${zipPath}' -Force`,
  ], { stdio: 'inherit' });
}
console.log(`electron zip  ${Math.round(fs.statSync(zipPath).size / 1024 / 1024)} MB`);

// 打包版要能独立跑校验与 UE 构建：把纯 Python 脚本整份放进 resources/runtime
// （不能放进 asar：Python 解释器读不了 asar）
const runtimeDir = path.join(root, 'runtime');
const runtimeScripts = path.join(runtimeDir, 'scripts');
fs.rmSync(runtimeScripts, { recursive: true, force: true });
fs.mkdirSync(runtimeScripts, { recursive: true });
const sourceScripts = path.join(root, '..', 'scripts');
// 内容类注册表（content-classes.json）是 Python 与 JS 的唯一类表，必须随 .py 一起进 runtime；
// 只拷 .py 的话打包版的 content_registry.py 会找不到表。
const pyFiles = fs.readdirSync(sourceScripts).filter((name) => name.endsWith('.py') || name.endsWith('.json'));
if (!pyFiles.includes('validate_layout.py') || !pyFiles.includes('gen_ue_blockout.py')
    || !pyFiles.includes('content-classes.json')) {
  console.error(`脚本不全：${sourceScripts}`);
  process.exit(1);
}
for (const name of pyFiles) {
  fs.copyFileSync(path.join(sourceScripts, name), path.join(runtimeScripts, name));
}
// 概念图 3D UI 立牌的 C++ 模板：装机脚本（install_ue_concept_card.py）要拷进 UE 工程，随 runtime 一起走。
const conceptTemplates = path.join(sourceScripts, 'ue_templates');
if (fs.existsSync(conceptTemplates)) {
  fs.cpSync(conceptTemplates, path.join(runtimeScripts, 'ue_templates'), { recursive: true });
}
const pyCount = pyFiles.filter((name) => name.endsWith('.py')).length;
console.log(`runtime/scripts  ${pyCount} 个 .py + ${pyFiles.length - pyCount} 个 .json`);

// 内嵌 drawio：把 vendor/drawio（从 draw.war 解出来的静态网页版）整份放进 resources。
const drawioDir = path.join(root, 'vendor', 'drawio');
if (!fs.existsSync(path.join(drawioDir, 'index.html'))) {
  console.error('缺少 vendor/drawio（内置 drawio 网页版）：先跑 powershell -File tools/extract-drawio.ps1');
  process.exit(1);
}
const drawioMb = Math.round(dirSize(drawioDir) / 1024 / 1024);
console.log(`vendor/drawio  ${drawioMb} MB`);

// 机关模型库：主进程按 resources/model-library 读内置库；打包版不能只在源码里找。
const modelLibraryDir = path.join(root, '..', 'model-library');
if (!fs.existsSync(path.join(modelLibraryDir, 'catalog.json'))) {
  console.error(`缺少机关模型库：${modelLibraryDir}`);
  process.exit(1);
}

// 内置机关原型库（2026-12-31）：新建关卡自带的 5 个机关定义与模型也随 resources 走，
// 打包版 runtime 里的 prototype_library.py / new_level.py 在仓库外也能找到它（路径见 builtin_library_dir）。
const builtinPrototypesDir = path.join(root, '..', 'builtin-prototypes');
if (!fs.existsSync(path.join(builtinPrototypesDir, '原型清单.json'))) {
  console.error(`缺少内置机关原型库：${builtinPrototypesDir}`);
  process.exit(1);
}

const paths = await packager({
  dir: root,
  out,
  name: '白盒工作台',
  executableName: '白盒工作台',
  platform: 'win32',
  arch: 'x64',
  electronVersion,
  // 用本地压好的 Electron zip，不走 GitHub 下载
  electronZipDir: zipDir,
  overwrite: true,
  prune: true,
  asar: true,
  extraResource: [runtimeDir, drawioDir, modelLibraryDir, builtinPrototypesDir],
  ignore: [
    /^\/node_modules($|\/)/,
    /^\/preview($|\/)/,
    /^\/tests($|\/)/,
    /^\/tools($|\/)/,
    // dist / dist-next / dist-old 这些打包产物都不进 asar
    /^\/dist[^/]*($|\/)/,
    /^\/build($|\/)/,
    /^\/runtime($|\/)/,
    /^\/vendor($|\/)/,
    // 开发期临时目录（TASK-061-R3）：截图残留 .tmp_shot / 验证残留 _verify 不进安装包
    /^\/\.tmp_shot($|\/)/,
    /^\/_verify($|\/)/,
    /^\/\.gitignore$/,
    /\.md$/,
  ],
  win32metadata: {
    CompanyName: 'level-whitebox',
    FileDescription: '关卡白盒工作台',
    ProductName: '关卡白盒工作台',
  },
});

// 只保留英文和中文界面语言：Electron 自带语言包 + 内置 drawio 的翻译文件。
const KEEP_LOCALES = new Set(['en-US', 'zh-CN', 'zh-TW']);
const KEEP_DIA = new Set(['dia.txt', 'dia_zh.txt', 'dia_zh-tw.txt']);
for (const dir of paths) {
  const localesDir = path.join(dir, 'locales');
  if (fs.existsSync(localesDir)) {
    let removed = 0;
    for (const name of fs.readdirSync(localesDir)) {
      if (!name.endsWith('.pak')) continue;
      if (!KEEP_LOCALES.has(name.replace(/\.pak$/, ''))) {
        fs.rmSync(path.join(localesDir, name), { force: true });
        removed += 1;
      }
    }
    console.log(`界面语言裁剪：只保留 ${[...KEEP_LOCALES].join(' / ')}，移除 ${removed} 个语言包`);
  }
  const diaDir = path.join(dir, 'resources', 'drawio', 'resources');
  if (fs.existsSync(diaDir)) {
    let removed = 0;
    for (const name of fs.readdirSync(diaDir)) {
      if (/^dia_.*\.txt$/.test(name) && !KEEP_DIA.has(name)) {
        fs.rmSync(path.join(diaDir, name), { force: true });
        removed += 1;
      }
    }
    console.log(`drawio 语言裁剪：只保留英文 / 简中 / 繁中，移除 ${removed} 个翻译文件`);
  }
}

for (const dir of paths) {
  console.log(`打包完成：${dir}`);
  console.log(`可执行：${path.join(dir, '白盒工作台.exe')}`);
}

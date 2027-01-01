// 文档与计划图：列出 design/ 下的文档、读文档、出图（调 Python 生成 SVG / drawio）。
//
// 三条纪律：
//   1. 图是派生文件，生成器只有 scripts/gen_flow.py 与 scripts/gen_plan.py，这里不重写布局。
//   2. 打开图**不自动出图**：出图会覆盖 drawio，必须由人点。
//   3. drawio 比 svg 新（有人手工改了图但没回写）时拒绝出图，除非显式 force。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { svgContentBox } = require('./svgbox');

/** 四张图的槽位：view → 文件名后缀 / 生成器。 */
const FIGURE_VIEWS = {
  flow: { label: '流程图', stage: '5', suffix: '流程图', script: 'gen_flow.py' },
  concept: { label: '概括鸟瞰图', stage: '6', suffix: '概括图', script: 'gen_plan.py' },
  route: { label: '路线与情绪图', stage: '10', suffix: '路线图', script: 'gen_plan.py' },
  area: { label: '区域详图', stage: '12', suffix: '区域图', script: 'gen_plan.py' },
};

/** 四份明细 + design.md 的排序（其余 .md 按文件名排在后面）。 */
const DOC_ORDER = [
  ['design.md', '设计文档'],
  ['_怪物.md', '怪物'],
  ['_道具.md', '道具'],
  ['_场景.md', '场景'],
  ['_机关.md', '机关'],
  ['_验收.md', '验收'],
  ['_资源量.md', '资源量'],
  ['_变更记录.md', '变更记录'],
];

const MTIME_TOLERANCE_MS = 2000;
// 「数据 vs 图」的判定窗口：保存图之后要等 import 把 level.json 写回来，
// 数据总比图晚一两秒，用 2 s 会把「刚保存完」误判成「数据比图新」。
const FIGURE_SYNC_TOLERANCE_MS = 10000;

function levelIdOf(levelJson) {
  const name = path.basename(levelJson || '');
  return name.endsWith('_Level.json') ? name.slice(0, -'_Level.json'.length) : name.replace(/\.json$/i, '');
}

function statOr(file) {
  try { return fs.statSync(file); } catch { return null; }
}

function docTitle(name, levelId) {
  const bare = String(name).replace(/\.md$/i, '');
  for (const [tail, title] of DOC_ORDER) {
    if (tail === 'design.md') { if (bare === 'design') return title; continue; }
    if (bare === `${levelId}${tail.replace(/\.md$/, '')}`) return title;
    if (bare.endsWith(tail.replace(/\.md$/, ''))) return title;
  }
  return bare.replace(/^[^_]*_/, '') || bare;
}

function docRank(name, levelId) {
  const bare = String(name).replace(/\.md$/i, '');
  for (let i = 0; i < DOC_ORDER.length; i += 1) {
    const [tail] = DOC_ORDER[i];
    const target = tail === 'design.md' ? 'design' : `${levelId}${tail.replace(/\.md$/, '')}`;
    if (bare === target) return i;
  }
  return DOC_ORDER.length + 1;
}

/** 列文档：design/ 下的 .md + BuildWhiteboxTool 里的差异报告。 */
function listDocs(projectDir, levelId) {
  const id = levelId || '';
  const designDir = projectDir ? path.join(projectDir, 'design') : '';
  const docs = [];
  if (designDir && fs.existsSync(designDir)) {
    let names = [];
    try { names = fs.readdirSync(designDir); } catch { names = []; }
    for (const name of names.filter((n) => /\.md$/i.test(n))) {
      const file = path.join(designDir, name);
      const st = statOr(file);
      if (!st || !st.isFile()) continue;
      docs.push({
        kind: 'design',
        name,
        title: docTitle(name, id),
        file,
        bytes: st.size,
        mtime: st.mtimeMs,
        rank: docRank(name, id),
      });
    }
  }
  const toolDir = projectDir ? path.join(projectDir, 'BuildWhiteboxTool') : '';
  if (toolDir && fs.existsSync(toolDir)) {
    for (const tail of ['_差异报告.md', '_白盒报告.md']) {
      const file = path.join(toolDir, `${id}${tail}`);
      const st = statOr(file);
      if (!st || !st.isFile()) continue;
      docs.push({
        kind: 'report',
        name: path.basename(file),
        title: tail === '_差异报告.md' ? '差异报告' : '白盒报告',
        file,
        bytes: st.size,
        mtime: st.mtimeMs,
        rank: DOC_ORDER.length + 2 + (tail === '_白盒报告.md' ? 1 : 0),
      });
    }
  }
  docs.sort((a, b) => (a.rank - b.rank) || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  return docs;
}

/** 一个图槽位的路径与生成命令（area 需要 areaId）。 */
function figureSpec({ view, projectDir, levelJson, levelId, areaId }) {
  const def = FIGURE_VIEWS[view];
  if (!def) return null;
  const id = levelId || levelIdOf(levelJson);
  const designDir = path.join(projectDir || path.dirname(levelJson || '.'), 'design');
  const suffix = view === 'area' ? `${def.suffix}_${areaId}` : def.suffix;
  const base = path.join(designDir, `${id}_${suffix}`);
  return {
    view,
    label: def.label,
    stage: def.stage,
    areaId: areaId || '',
    designDir,
    levelJson: levelJson || '',
    svgPath: `${base}.svg`,
    drawioPath: `${base}.drawio`,
    script: def.script,
  };
}

/** 图状态：有没有、图比数据旧没旧、drawio 有没有未回写的手工改动。
 *  流程图 / 概括图都在工作台里内嵌编辑、保存时自动回写 level.json，所以判据是 level.json vs drawio；
 *  这两张图的 svg 在工作台里根本不看，按 svg 判会变成永远「未回写」（保存只写 drawio、不再出 svg）。
 *  区域图仍只有 svg 预览，照旧按 svg 判。 */
function figureState(spec, levelMtime = 0) {
  const svg = statOr(spec.svgPath);
  const drawio = statOr(spec.drawioPath);
  const level = Number(levelMtime || 0);
  const svgMtime = svg ? svg.mtimeMs : 0;
  const drawioMtime = drawio ? drawio.mtimeMs : 0;
  const isFlow = spec.view === 'flow';
  // 内嵌编辑的图（流程图 / 概括图）：保存时自动 import 回写，判「level.json 比图新」用 drawio
  const editable = isFlow || spec.view === 'concept';
  const figureMtime = editable ? drawioMtime : svgMtime;
  const hasFigureFile = editable ? Boolean(drawio) : Boolean(svg);
  // 保存 → import_plan / import_flow 写 level.json 之间有 python 启停，数据总比图晚一两秒：
  // 判定窗口放宽到 10 s，刚保存完不会误报「数据比图新」。
  // 流程图照旧不判（它的图只在工作台里改，数据一保存就会显得「更新」，报了反而是噪声）。
  const levelNewer = !isFlow && hasFigureFile && level > figureMtime + FIGURE_SYNC_TOLERANCE_MS;
  // 「未回写」只剩区域图（svg 预览）还成立：内嵌编辑的两张保存即回写，不再报。
  const pendingImport = !editable && drawio
    ? (svg ? drawioMtime > svgMtime + MTIME_TOLERANCE_MS : drawioMtime > level + MTIME_TOLERANCE_MS)
    : false;
  return {
    view: spec.view,
    label: spec.label,
    stage: spec.stage,
    areaId: spec.areaId,
    svgPath: spec.svgPath,
    drawioPath: spec.drawioPath,
    hasSvg: Boolean(svg),
    hasDrawio: Boolean(drawio),
    hasFigure: isFlow ? Boolean(drawio) : Boolean(svg),
    svgMtime,
    drawioMtime,
    levelMtime: level,
    /** 这张图在工作台里内嵌编辑（保存即回写）：界面据此决定要不要提示「未回写」。 */
    editable,
    stale: levelNewer,
    pendingImport,
  };
}

/** 生成命令；gen_plan 的 --prefix 固定传关卡编号，避免文件名跟数据里的 levelId 打架。
 *  流程图只出 drawio（工作台内嵌 drawio 编辑，不再生成 SVG）。 */
function figureCommands(spec, skillRoot) {
  const scripts = skillRoot ? path.join(skillRoot, 'scripts') : '';
  if (!scripts) return null;
  const script = path.join(scripts, spec.script);
  if (!fs.existsSync(script)) return null;
  if (spec.view === 'flow') {
    return [{ script, args: [script, spec.levelJson, '--out', spec.drawioPath] }];
  }
  const args = [script, spec.levelJson, '--out-dir', spec.designDir, '--view', spec.view, '--prefix', levelIdOf(spec.levelJson)];
  if (spec.view === 'area' && spec.areaId) args.push('--area', spec.areaId);
  return [{ script, args }];
}

function pythonCommand() {
  return process.env.LW_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
}

/** 跑出图命令；图小，同步等结果，只回尾段日志。多份产物按顺序跑，全部成功才算成功。 */
function generate(spec, { skillRoot, levelMtime = 0, force = false, timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    const state = figureState(spec, levelMtime);
    if (state.pendingImport && !force) {
      resolve({
        ok: false,
        reason: 'pending-import',
        error: 'drawio 比 svg 新：图里可能有没回写的手工改动。先跑 import_plan.py 回写，或确认丢弃后再重出。',
        state,
      });
      return;
    }
    const commands = figureCommands(spec, skillRoot);
    if (!commands) {
      resolve({ ok: false, reason: 'no-skill-root', error: '没找到 skill 仓库（缺 scripts/gen_flow.py / gen_plan.py）', state });
      return;
    }
    if (!spec.levelJson || !fs.existsSync(spec.levelJson)) {
      resolve({ ok: false, reason: 'no-level', error: `关卡数据不存在：${spec.levelJson || '未指定'}`, state });
      return;
    }
    try { fs.mkdirSync(spec.designDir, { recursive: true }); } catch { /* 目录已在 */ }

    let tail = '';
    const emit = (chunk) => { tail = `${tail}${String(chunk)}`.slice(-8000); };
    const runOne = (command) => new Promise((done) => {
      const child = spawn(pythonCommand(), command.args, { windowsHide: true });
      const timer = setTimeout(() => {
        emit('\n[workbench] 出图超时，终止进程');
        try { child.kill(); } catch { /* 忽略 */ }
      }, timeoutMs);
      child.stdout.on('data', emit);
      child.stderr.on('data', emit);
      child.on('error', (error) => {
        clearTimeout(timer);
        done({ ok: false, code: null, error: error.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        done({ ok: code === 0, code });
      });
    });

    (async () => {
      for (const command of commands) {
        const one = await runOne(command);
        if (!one.ok) {
          const after = figureState(spec, levelMtime);
          resolve({
            ok: false,
            reason: one.code == null ? 'spawn' : `exit-${one.code}`,
            code: one.code,
            tail,
            error: one.error || `生成脚本退出码 ${one.code}`,
            state: after,
          });
          return;
        }
      }
      const after = figureState(spec, levelMtime);
      const hasFigure = spec.view === 'flow' ? after.hasDrawio : after.hasSvg;
      const what = spec.view === 'flow' ? 'drawio' : 'svg';
      resolve({
        ok: hasFigure,
        reason: hasFigure ? '' : `no-${what}`,
        code: 0,
        tail,
        error: hasFigure ? '' : `脚本退出码 0 但没生成 ${what}`,
        state: after,
      });
    })();
  });
}

/** 读 SVG 文本：渲染层用 Blob URL 显示，重出图后天然不吃旧缓存。
 *  同时回内容包围盒，单区详图这种"画布大、内容小"的图才能铺满屏幕。 */
function readFigure(svgPath, limitBytes = 8 * 1024 * 1024) {
  try {
    const st = fs.statSync(svgPath);
    if (st.size > limitBytes) {
      return { ok: false, error: `svg 超过 ${Math.round(limitBytes / 1024 / 1024)} MB，先用浏览器打开`, bytes: st.size, mtime: st.mtimeMs };
    }
    const text = fs.readFileSync(svgPath, 'utf8');
    return {
      ok: true,
      text,
      bytes: st.size,
      mtime: st.mtimeMs,
      box: svgContentBox(text),
    };
  } catch (error) {
    return { ok: false, error: error.message, text: '', bytes: 0, mtime: 0 };
  }
}

/** 写文档：只写 .md，先查外部改动，临时文件 + rename。 */
function writeDoc({ file, text, expectMtime = 0 } = {}) {
  try {
    if (!file || !/\.md$/i.test(file)) return { ok: false, reason: 'bad', error: '只能写 .md 文档' };
    if (typeof text !== 'string') return { ok: false, reason: 'bad', error: '没有内容' };
    const st = statOr(file);
    if (!st) return { ok: false, reason: 'missing', error: '文档不存在（先用编辑器新建）' };
    if (expectMtime && Math.abs(st.mtimeMs - Number(expectMtime)) > MTIME_TOLERANCE_MS) {
      return { ok: false, reason: 'stale', error: '文档已被外部修改，先重新载入', mtime: st.mtimeMs };
    }
    const tmp = `${file}.lw-tmp-${process.pid}`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
    const after = statOr(file);
    return {
      ok: true,
      mtime: after ? after.mtimeMs : Date.now(),
      bytes: after ? after.size : Buffer.byteLength(text, 'utf8'),
      sha256: crypto.createHash('sha256').update(text, 'utf8').digest('hex'),
    };
  } catch (error) {
    return { ok: false, reason: 'io', error: error.message };
  }
}

/** 读 drawio：渲染层交给内嵌编辑器显示；超上限不读。 */
function readDrawio(file, limitBytes = 16 * 1024 * 1024) {
  try {
    const st = fs.statSync(file);
    if (st.size > limitBytes) {
      return { ok: false, error: `drawio 超过 ${Math.round(limitBytes / 1024 / 1024)} MB`, text: '', bytes: st.size, mtime: st.mtimeMs };
    }
    return { ok: true, text: fs.readFileSync(file, 'utf8'), bytes: st.size, mtime: st.mtimeMs };
  } catch (error) {
    return { ok: false, error: error.message, text: '', bytes: 0, mtime: 0 };
  }
}

/** 写 drawio：先查外部改动（乐观锁），再临时文件 + rename，避免写一半。 */
function writeDrawio({ file, text, expectMtime = 0 } = {}) {
  try {
    if (!file || typeof text !== 'string') return { ok: false, reason: 'bad', error: '没有文件名或内容' };
    if (!text.includes('<mxfile')) return { ok: false, reason: 'bad', error: '内容不是 drawio（缺 mxfile）' };
    const st = statOr(file);
    if (st && expectMtime && Math.abs(st.mtimeMs - Number(expectMtime)) > MTIME_TOLERANCE_MS) {
      return { ok: false, reason: 'stale', error: 'drawio 已被外部修改，先重新打开再保存', mtime: st.mtimeMs };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.lw-tmp-${process.pid}`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
    const after = statOr(file);
    return { ok: true, mtime: after ? after.mtimeMs : Date.now(), bytes: after ? after.size : Buffer.byteLength(text, 'utf8') };
  } catch (error) {
    return { ok: false, reason: 'io', error: error.message };
  }
}

/** 文档读取：只读文本，超上限截断并说明。 */
function readDoc(file, limitBytes = 1.5 * 1024 * 1024) {
  try {
    const st = fs.statSync(file);
    const truncated = st.size > limitBytes;
    const text = fs.readFileSync(file, 'utf8');
    return {
      ok: true,
      file,
      text: truncated ? text.slice(0, limitBytes) : text,
      bytes: st.size,
      truncated,
      mtime: st.mtimeMs,
      sha256: crypto.createHash('sha256').update(text, 'utf8').digest('hex'),
    };
  } catch (error) {
    return { ok: false, file, error: error.message, text: '', bytes: 0 };
  }
}

/** 一个工程的文档 + 四张图的总览，渲染层开工程时拿一次。 */
function catalog({ projectDir, levelJson, levelId, areas = [], levelMtime = 0 }) {
  const id = levelId || levelIdOf(levelJson);
  const specs = [];
  for (const view of ['flow', 'concept', 'route']) {
    specs.push(figureSpec({ view, projectDir, levelJson, levelId: id }));
  }
  for (const area of areas) {
    if (!area || !area.id) continue;
    specs.push(figureSpec({ view: 'area', projectDir, levelJson, levelId: id, areaId: area.id }));
  }
  return {
    levelId: id,
    levelJson: levelJson || '',
    designDir: projectDir ? path.join(projectDir, 'design') : '',
    docs: listDocs(projectDir, id),
    figures: specs.filter(Boolean).map((spec) => ({
      ...figureState(spec, levelMtime),
      areaName: (areas.find((a) => a.id === spec.areaId) || {}).name || '',
    })),
  };
}

module.exports = {
  FIGURE_VIEWS,
  DOC_ORDER,
  MTIME_TOLERANCE_MS,
  levelIdOf,
  listDocs,
  docTitle,
  figureSpec,
  figureState,
  figureCommands,
  generate,
  readDoc,
  writeDoc,
  readFigure,
  readDrawio,
  writeDrawio,
  catalog,
};

// 阶段查看的「硬证据」读取（主进程；只读报告与文件，不写数据）。
// 自动判定本身在 shared/stagecheck.js 里（纯函数，可被 node --test 直接测）。
const fs = require('node:fs');
const path = require('node:path');

const STAGE_STATE_FILE = '阶段查看.json';

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function isFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

function listNames(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

function reportOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    status: String(raw.status || ''),
    ok: raw.ok === true || raw.status === 'passed' || raw.status === 'ok',
  };
}

function buildEvidence(projectDir, levelFile, levelId) {
  const project = String(projectDir || '');
  const id = String(levelId || '') || (levelFile
    ? path.basename(String(levelFile)).replace(/_Level\.json$/i, '')
    : '');
  const base = path.join(project, 'BuildWhiteboxTool');
  const designDir = path.join(project, 'design');
  const rulerDir = path.join(base, '标尺');

  const areaFiles = listNames(designDir);
  const areaPrefix = id ? `${id}_区域图_` : '__none_区域图_';
  const areaDrawio = areaFiles
    .filter((name) => name.startsWith(areaPrefix) && name.endsWith('.drawio'))
    .map((name) => name.slice(areaPrefix.length, name.length - '.drawio'.length))
    .filter(Boolean);

  const versions = listNames(path.join(base, 'versions')).filter((name) => /^v\d+\.json$/i.test(name));

  const files = {
    design: isFile(path.join(designDir, 'design.md')),
    envReport: isFile(path.join(base, '环境报告.md')),
    mcpReport: isFile(path.join(base, 'MCP报告.md')),
    rulerSpec: isFile(path.join(rulerDir, '标尺_Ruler.json')),
    flowDrawio: Boolean(id) && isFile(path.join(designDir, `${id}_流程图.drawio`)),
    conceptDrawio: Boolean(id) && isFile(path.join(designDir, `${id}_概括图.drawio`)),
    areaDrawio,
    versions: versions.length > 0,
  };

  const reports = {
    rulerCheck: reportOf(readJson(path.join(rulerDir, '标尺_校验报告.json'))),
    whitebox: reportOf(readJson(path.join(base, `${id}_白盒报告.json`))),
    smoke: reportOf(readJson(path.join(base, `${id}_冒烟报告.json`))),
    geometry: reportOf(readJson(path.join(base, `${id}_几何校验报告.json`))),
    diff: readJson(path.join(base, `${id}_差异报告.json`)),
    mechanismCheck: reportOf(readJson(path.join(base, `${id}_机关核对报告.json`))),
  };

  const projectState = readJson(path.join(base, STAGE_STATE_FILE));
  const normalizedProjectState = {
    schema: 'level-whitebox/stage-check/1',
    items: (projectState && projectState.items && typeof projectState.items === 'object' && !Array.isArray(projectState.items))
      ? projectState.items : {},
  };

  return {
    files,
    reports,
    designText: readText(path.join(designDir, 'design.md')),
    projectState: normalizedProjectState,
  };
}

function writeProjectState(projectDir, state) {
  const project = String(projectDir || '');
  if (!project) return { ok: false, reason: '没有工程目录' };
  const base = path.join(project, 'BuildWhiteboxTool');
  const items = (state && state.items && typeof state.items === 'object' && !Array.isArray(state.items))
    ? state.items : {};
  try {
    fs.mkdirSync(base, { recursive: true });
    const file = path.join(base, STAGE_STATE_FILE);
    const payload = { schema: 'level-whitebox/stage-check/1', items, updatedAt: new Date().toISOString() };
    fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: String((error && error.message) || error) };
  }
}

module.exports = { buildEvidence, writeProjectState, STAGE_STATE_FILE };

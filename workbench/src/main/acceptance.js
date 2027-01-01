// B4：versions/ 与 <编号>_状态.json 的正式入口（只做文件读写，纯函数；测试见 workbench/tests/acceptance.test.mjs）。
const fs = require('node:fs');
const path = require('node:path');

const AREA_STATES = ['planned', 'built', 'tested', 'handTuned', 'approved'];
const STATUS_SCHEMA = 'level-whitebox-status/1';

function levelParts(file) {
  const dir = path.dirname(String(file || ''));
  const base = path.basename(String(file || ''));
  const levelId = base.replace(/_Level\.json$/i, '').replace(/\.json$/i, '') || 'L';
  return { dir, base, levelId };
}

function readJson(file) {
  try {
    if (!file || !fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch { return null; }
}

function statusPath(file) {
  const { dir, levelId } = levelParts(file);
  return path.join(dir, `${levelId}_状态.json`);
}

function versionsOf(file) {
  const { dir } = levelParts(file);
  try {
    return fs.readdirSync(path.join(dir, 'versions'))
      .map((name) => /^v(\d+)\.json$/i.exec(name)).filter(Boolean)
      .map((m) => Number(m[1])).sort((a, b) => a - b);
  } catch { return []; }
}

/** 把当前 level.json 整份冻结成 versions/vN.json（N = 现有最大 + 1），不覆盖旧快照。 */
function snapshotVersion(file) {
  if (!file || !fs.existsSync(file)) return { ok: false, error: '没有关卡文件' };
  try {
    const { dir } = levelParts(file);
    const vdir = path.join(dir, 'versions');
    fs.mkdirSync(vdir, { recursive: true });
    const nums = versionsOf(file);
    // 也防别的文件占名：vN 必须是全新的一份
    let next = (nums.length ? nums[nums.length - 1] : 0) + 1;
    let target = path.join(vdir, `v${next}.json`);
    while (fs.existsSync(target)) { next += 1; target = path.join(vdir, `v${next}.json`); }
    fs.copyFileSync(file, target);
    return { ok: true, version: next, file: target, versions: versionsOf(file) };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

function readStatus(file) {
  const p = statusPath(file);
  const doc = readJson(p);
  if (doc && typeof doc === 'object') return { ok: true, exists: true, file: p, doc };
  const { levelId } = levelParts(file);
  return {
    ok: true, exists: fs.existsSync(p), file: p,
    doc: { schema: STATUS_SCHEMA, levelId, areas: {} },
  };
}

/** 写某区状态（阶段 15，规划数据之外的施工事实）。未知区 / 非法状态拒绝。 */
function writeAreaState(file, payload) {
  const data = payload || {};
  const areaId = String(data.areaId || '');
  const state = String(data.state || '');
  if (!areaId) return { ok: false, error: '缺少区域 id' };
  if (!AREA_STATES.includes(state)) return { ok: false, error: `未知状态：${state}` };
  const level = readJson(file);
  if (!level) return { ok: false, error: '读不到关卡数据' };
  const areaIds = new Set((Array.isArray(level.areas) ? level.areas : []).map((a) => String(a && a.id || '')));
  if (!areaIds.has(areaId)) return { ok: false, error: `关卡里没有区域 ${areaId}` };
  const status = readStatus(file).doc;
  const next = { ...status, schema: STATUS_SCHEMA, levelId: status.levelId || levelParts(file).levelId, areas: { ...(status.areas || {}) } };
  const prev = next.areas[areaId] || {};
  const note = data.note !== undefined ? String(data.note) : String(prev.note || '');
  next.areas[areaId] = { ...prev, state, note, at: new Date().toISOString() };
  try {
    fs.mkdirSync(path.dirname(statusPath(file)), { recursive: true });
    fs.writeFileSync(statusPath(file), JSON.stringify(next, null, 2) + '\n', 'utf8');
    return { ok: true, file: statusPath(file), doc: next };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

module.exports = { AREA_STATES, STATUS_SCHEMA, levelParts, statusPath, versionsOf, snapshotVersion, readStatus, writeAreaState };

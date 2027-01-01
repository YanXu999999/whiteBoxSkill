// 原型工坊（主进程）：templateProject 里的母版原型库 + 当前工程自己的副本。
// 原型库不是关卡数据；母版只读给工作台，入册/退回由用户在工作台明确点击后才写回母版。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const LIB_SCHEMA = 'level-whitebox-prototype-library/1';
const PROJECT_SCHEMA = 'level-whitebox-project-prototypes/1';
const CATALOG_NAME = '原型清单.json';
const KINDS = { ability: '角色能力', basic: '基础机关', gameplay: '玩法机关' };

function sha256(text) { return crypto.createHash('sha256').update(String(text)).digest('hex'); }
function sha256File(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}
function nowIso() { return new Date().toISOString(); }
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; }
}
function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function text(value) { return typeof value === 'string' ? value : ''; }
function libDirName() { return '原型库'; }
function catalogFile(libraryDir) { return path.join(libraryDir || '', CATALOG_NAME); }
function projectLibDir(projectDir) { return projectDir ? path.join(projectDir, 'BuildWhiteboxTool', libDirName()) : ''; }
function projectFile(projectDir) { return projectDir ? path.join(projectLibDir(projectDir), '工程原型.json') : ''; }
function copyDir(projectDir, copyId) { return projectDir && copyId ? path.join(projectLibDir(projectDir), '工程副本', String(copyId)) : ''; }
function inside(root, rel) {
  if (!root || typeof rel !== 'string' || !rel.trim()) return '';
  try {
    const base = path.resolve(root);
    const full = path.resolve(base, rel);
    if (full === base || !full.startsWith(base + path.sep)) return '';
    return full;
  } catch { return ''; }
}
function emptyProject() { return { schema: PROJECT_SCHEMA, copies: [] }; }
function loadProjectFile(projectDir) {
  if (!projectDir) return emptyProject();
  const data = readJson(projectFile(projectDir), null);
  if (!data || typeof data !== 'object') return emptyProject();
  if (!Array.isArray(data.copies)) data.copies = [];
  return data;
}
function coreFields(entry) {
  const e = entry || {};
  return {
    name: e.name || '', kind: e.kind || 'basic', note: e.note || '', doc: e.doc || '',
    testLevel: e.testLevel || '', dependencies: Array.isArray(e.dependencies) ? clone(e.dependencies) : [],
    params: Array.isArray(e.params) ? clone(e.params) : [],
    measurements: Array.isArray(e.measurements) ? clone(e.measurements) : [],
    parts: Array.isArray(e.parts) ? clone(e.parts) : [],
    model: e.model && typeof e.model === 'object' ? clone(e.model) : {},
    actorClass: e.actorClass || '', states: Array.isArray(e.states) ? clone(e.states) : [],
    defaultState: e.defaultState || '', paramSpecs: Array.isArray(e.paramSpecs) ? clone(e.paramSpecs) : [],
  };
}
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .filter((k) => value[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  return JSON.stringify(value === undefined ? null : value);
}
function sameValue(a, b) { return canonical(a) === canonical(b); }

function loadLibraryStatic(libraryDir) {
  if (!libraryDir) return { ok: false, missing: true, error: '没有指定原型库位置' };
  const file = catalogFile(libraryDir);
  if (!fs.existsSync(file)) return { ok: false, missing: true, error: '这个位置还没有母版原型库' };
  const data = readJson(file, null);
  if (!data || !Array.isArray(data.entries)) return { ok: false, error: '原型清单读不出来或格式不对' };
  return { ok: true, data, file, text: fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') };
}

function safeText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function b64(file) { try { return fs.readFileSync(file).toString('base64'); } catch { return ''; } }

function enrichModel(entry, root) {
  const out = clone(entry);
  const model = out.model && typeof out.model === 'object' ? out.model : {};
  const glb = inside(root, model.glb);
  const top = inside(root, model.top);
  const thumb = inside(root, model.thumb);
  out.assetBase64 = glb && fs.existsSync(glb) ? b64(glb) : '';
  out.topData = top && fs.existsSync(top) ? readJson(top, null) : null;
  out.thumbDataUrl = thumb && fs.existsSync(thumb) ? `data:image/png;base64,${b64(thumb)}` : '';
  const doc = inside(root, out.doc);
  out.docText = doc && fs.existsSync(doc) ? safeText(doc) : '';
  out.docExists = Boolean(doc && fs.existsSync(doc));
  return out;
}

function enrichedCatalog(libraryDir) {
  const loaded = loadLibraryStatic(libraryDir);
  if (!loaded.ok) return loaded;
  return {
    ok: true, dir: libraryDir, sha: sha256(loaded.text),
    entries: loaded.data.entries.map((e) => enrichModel(e, libraryDir)),
  };
}

function settingsFile(projectDir) { return projectDir ? path.join(projectLibDir(projectDir), '设置.json') : ''; }
function resolveLibraryDir(projectDir) {
  if (!projectDir) return '';
  const s = readJson(settingsFile(projectDir), null);
  if (s && typeof s.libraryPath === 'string' && s.libraryPath.trim()) return s.libraryPath;
  const cfg = readJson(path.join(projectDir, 'BuildWhiteboxTool', 'level-whitebox.config.json'), null);
  if (cfg && typeof cfg.prototypeLibraryPath === 'string' && cfg.prototypeLibraryPath.trim()) return cfg.prototypeLibraryPath;
  return '';
}
function setLibraryPath(projectDir, libraryPath) {
  if (!projectDir) return { ok: false, error: '先打开一个工程或关卡' };
  const value = String(libraryPath || '').trim();
  if (!value) return { ok: false, error: '请填原型库位置' };
  if (!path.isAbsolute(value)) return { ok: false, error: '原型库位置要写完整路径' };
  const file = settingsFile(projectDir);
  writeJsonAtomic(file, { libraryPath: path.normalize(value) });
  return { ok: true, libraryPath: path.normalize(value) };
}

function createLibrary(libraryDir, confirmed) {
  if (!confirmed) return { ok: false, error: '创建原型库要先征得用户同意，并在同意后确认位置' };
  if (!libraryDir || !path.isAbsolute(libraryDir)) return { ok: false, error: '原型库位置要写完整路径' };
  if (fs.existsSync(catalogFile(libraryDir))) return { ok: true, existed: true };
  fs.mkdirSync(libraryDir, { recursive: true });
  writeJsonAtomic(catalogFile(libraryDir), { schema: LIB_SCHEMA, updatedAt: nowIso(), entries: [] });
  return { ok: true, existed: false };
}

function approvalProblems(libraryDir, entry) {
  const problems = [];
  if (!text(entry.testLevel).trim()) problems.push('缺专用测试关卡');
  if (!text(entry.doc).trim()) problems.push('缺说明文档');
  else { const d = inside(libraryDir, entry.doc); if (!d || !fs.existsSync(d)) problems.push('说明文档文件不存在'); }
  const model = entry.model && typeof entry.model === 'object' ? entry.model : {};
  const g = inside(libraryDir, model.glb);
  if (!g || !fs.existsSync(g)) problems.push('缺可查看的三维模型文件');
  if (!Array.isArray(entry.measurements) || !entry.measurements.length) problems.push('缺实测值');
  if (entry.kind === 'gameplay' && (!Array.isArray(entry.parts) || !entry.parts.length)) problems.push('玩法机关必须按玩法拆出至少一个部件');
  if (entry.kind === 'basic' || entry.kind === 'gameplay') {
    if (!text(entry.actorClass).trim()) problems.push('机关原型必须登记会跑的机关在引擎里的类（actorClass）');
    const states = Array.isArray(entry.states) ? entry.states : [];
    const stateValues = states.map((s) => (s && typeof s === 'object' ? text(s.value) : text(s))).filter(Boolean);
    const defaultState = text(entry.defaultState);
    if (states.length && stateValues.length !== states.length) problems.push('可选初始状态每项都要有 value');
    if (stateValues.length && !defaultState) problems.push('有可选的初始状态就必须给 defaultState');
    if (defaultState && stateValues.length && !stateValues.includes(defaultState)) problems.push('defaultState 不在 states 里');
    const specs = Array.isArray(entry.paramSpecs) ? entry.paramSpecs : [];
    for (const spec of specs) {
      if (!spec || typeof spec !== 'object' || !text(spec.key).trim()) { problems.push('可调参数每项都要有 key'); continue; }
      const lo = Number(spec.min); const hi = Number(spec.max);
      if (spec.min !== undefined && spec.min !== null && spec.min !== '' && spec.max !== undefined && spec.max !== null && spec.max !== ''
        && Number.isFinite(lo) && Number.isFinite(hi) && lo > hi) problems.push(`可调参数 ${spec.key} 的下限大于上限`);
    }
  }
  return problems;
}

function decideEntry(payload) {
  const libraryDir = text(payload && payload.libraryDir);
  if (!libraryDir) return { ok: false, error: '还没有指定母版原型库位置' };
  const loaded = loadLibraryStatic(libraryDir);
  if (!loaded.ok) return loaded;
  if (payload.expectSha && sha256(loaded.text) !== String(payload.expectSha)) {
    return { ok: false, reason: 'stale', error: '原型清单已被别人改过，请重新载入后再操作' };
  }
  const id = text(payload.id);
  const version = Number(payload.version) || 0;
  const action = text(payload.action);
  const data = loaded.data;
  const entry = data.entries.find((e) => e && e.id === id && Number(e.version) === version);
  if (!entry) return { ok: false, error: '清单里找不到这个候选原型' };
  if (entry.status !== 'candidate') return { ok: false, error: '只有待验收的候选原型才能入册或退回' };
  entry.history = Array.isArray(entry.history) ? entry.history : [];
  if (action === 'approve') {
    const problems = approvalProblems(libraryDir, entry);
    if (problems.length) return { ok: false, error: '还不能入册：' + problems.join('；') };
    entry.status = 'approved'; entry.step = 6; entry.approvedBy = 'user'; entry.approvedAt = nowIso();
    delete entry.reworkReason;
    entry.history.push({ at: nowIso(), action: 'approved', by: 'user' });
  } else if (action === 'rework') {
    entry.status = 'rework'; entry.step = 2; entry.reworkReason = text(payload.reason).trim().slice(0, 500) || '需要修改';
    entry.updatedAt = nowIso(); entry.history.push({ at: nowIso(), action: 'rework', by: 'user', note: entry.reworkReason });
  } else return { ok: false, error: '不认识的动作' };
  data.schema = LIB_SCHEMA; data.updatedAt = nowIso();
  writeJsonAtomic(loaded.file, data);
  return { ok: true, sha: sha256(fs.readFileSync(loaded.file, 'utf8').replace(/^\uFEFF/, '')), entry };
}

function fileExt(model, field) { const rel = text(model && model[field]); return path.basename(rel); }
function copyEntryFilesToDir(srcRoot, entry, targetDir, existingRel) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  const local = coreFields(entry);
  const oldModel = entry.model && typeof entry.model === 'object' ? entry.model : {};
  const newModel = {};
  for (const field of ['glb', 'top', 'thumb']) {
    const src = inside(srcRoot, oldModel[field]);
    if (src && fs.existsSync(src) && fs.statSync(src).isFile()) {
      const name = field === 'thumb' ? 'thumb.png' : (field === 'top' ? 'top.json' : 'model.glb');
      fs.copyFileSync(src, path.join(targetDir, name));
      newModel[field] = name;
    }
  }
  const doc = inside(srcRoot, entry.doc);
  if (doc && fs.existsSync(doc)) { fs.copyFileSync(doc, path.join(targetDir, '说明.md')); local.doc = '说明.md'; }
  local.model = newModel;
  return local;
}
function digestCopy(projectDir, copy) {
  const dir = copyDir(projectDir, copy.id);
  const glb = inside(dir, copy.local && copy.local.model && copy.local.model.glb);
  return glb && fs.existsSync(glb) ? sha256File(glb) : '';
}
function copyModified(projectDir, copy) {
  if (!copy || copy.preserved) return false;
  if (copy.localVariant) return true;
  if (!sameValue(copy.local, copy.baseline)) return true;
  const actual = digestCopy(projectDir, copy);
  return Boolean(copy.baselineModelSha) && actual !== copy.baselineModelSha;
}

function projectState(payload) {
  const projectDir = text(payload && payload.projectDir);
  if (!projectDir) return { ok: false, error: '先打开一个工程或关卡' };
  const libraryDir = text(payload && payload.libraryDir) || resolveLibraryDir(projectDir);
  const lib = libraryDir ? enrichedCatalog(libraryDir) : { ok: false, missing: true, error: '还没有指定母版原型库位置' };
  const pdata = loadProjectFile(projectDir);
  const copies = pdata.copies.map((c) => {
    const d = copyDir(projectDir, c.id);
    const out = clone(c);
    const glb = inside(d, c.local && c.local.model && c.local.model.glb);
    const top = inside(d, c.local && c.local.model && c.local.model.top);
    out.assetBase64 = glb && fs.existsSync(glb) ? b64(glb) : '';
    out.topData = top && fs.existsSync(top) ? readJson(top, null) : null;
    const doc = inside(d, c.local && c.local.doc);
    out.docText = doc && fs.existsSync(doc) ? safeText(doc) : '';
    out.modified = copyModified(projectDir, c);
    return out;
  });
  const updates = [];
  if (lib && lib.ok) {
    for (const copy of copies) {
      if (copy.preserved) continue;
      const src = copy.source || {};
      const candidates = lib.entries.filter((e) => e.id === src.id && e.status === 'approved' && Number(e.version) > Number(src.version));
      if (!candidates.length) continue;
      candidates.sort((a, b) => Number(b.version) - Number(a.version));
      updates.push({ copyId: copy.id, sourceId: src.id, fromVersion: src.version, toVersion: candidates[0].version, modified: copy.modified });
    }
  }
  return { ok: true, projectDir, libraryDir, library: lib, copies, updates, setup: !libraryDir };
}

function importCopy(payload) {
  const projectDir = text(payload && payload.projectDir);
  const libraryDir = text(payload && payload.libraryDir) || resolveLibraryDir(projectDir);
  const lib = enrichedCatalog(libraryDir);
  if (!lib.ok) return lib;
  const entry = lib.entries.find((e) => e.id === payload.id && Number(e.version) === Number(payload.version));
  if (!entry) return { ok: false, error: '母版清单里找不到这个版本' };
  if (entry.status !== 'approved') return { ok: false, error: '只有用户通过并入册的原型才能领到工程' };
  const pdata = loadProjectFile(projectDir);
  let n = 1; const ids = new Set(pdata.copies.map((c) => c.id));
  let copyId = ''; do { copyId = `PC${String(n).padStart(3, '0')}`; n += 1; } while (ids.has(copyId));
  const targetDir = copyDir(projectDir, copyId);
  const local = copyEntryFilesToDir(libraryDir, entry, targetDir);
  const copy = {
    id: copyId, name: local.name || copyId, kind: local.kind, source: { id: entry.id, version: Number(entry.version) },
    baseline: clone(local), baselineModelSha: digestCopy(projectDir, { id: copyId, local }), local, preserved: false, createdAt: nowIso(),
  };
  pdata.copies.push(copy); writeJsonAtomic(projectFile(projectDir), pdata);
  return { ok: true, copyId, copy };
}

function preserveCopy(projectDir, pdata, copy) {
  const ids = new Set(pdata.copies.map((c) => c.id));
  let n = 1; let newId = ''; do { newId = `${copy.id}-local${n}`; n += 1; } while (ids.has(newId));
  const src = copyDir(projectDir, copy.id); const dst = copyDir(projectDir, newId);
  fs.cpSync(src, dst, { recursive: true });
  const old = clone(copy); old.id = newId; old.name = `${copy.name || copy.id}（本工程改版留档）`; old.preserved = true; old.preservedAt = nowIso();
  pdata.copies.push(old);
}

function switchCopy(payload) {
  const projectDir = text(payload && payload.projectDir);
  const libraryDir = text(payload && payload.libraryDir) || resolveLibraryDir(projectDir);
  const pdata = loadProjectFile(projectDir);
  const copy = pdata.copies.find((c) => c.id === payload.copyId);
  if (!copy) return { ok: false, error: '工程副本里找不到这一项' };
  const entry = enrichedCatalog(libraryDir).entries?.find((e) => e.id === (copy.source || {}).id && Number(e.version) === Number(payload.version));
  if (!entry) return { ok: false, error: '母版清单里找不到这个版本' };
  if (entry.status !== 'approved') return { ok: false, error: '只能切到已通过入册的版本' };
  const modified = copyModified(projectDir, copy);
  if (modified && !payload.force) return { ok: false, needConfirm: true, modified: true, error: '当前工程副本已有本地改动，切换新版会覆盖它，请确认。' };
  const preserved = Boolean(payload.preserve && modified);
  if (preserved) preserveCopy(projectDir, pdata, copy);
  const local = copyEntryFilesToDir(libraryDir, entry, copyDir(projectDir, copy.id));
  copy.source = { id: entry.id, version: Number(entry.version) };
  delete copy.localVariant; delete copy.inheritedFrom;
  copy.baseline = clone(local); copy.local = local; copy.name = local.name || copy.id; copy.kind = local.kind;
  copy.baselineModelSha = digestCopy(projectDir, copy);
  writeJsonAtomic(projectFile(projectDir), pdata);
  return { ok: true, copyId: copy.id, preserved };
}

module.exports = {
  LIB_SCHEMA, PROJECT_SCHEMA, KINDS, catalogFile, projectDir: projectLibDir, projectFile, copyDir,
  resolveLibraryDir, setLibraryPath, createLibrary, enrichedCatalog, loadLibraryStatic,
  projectState, decideEntry, importCopy, switchCopy, copyModified, approvalProblems,
};

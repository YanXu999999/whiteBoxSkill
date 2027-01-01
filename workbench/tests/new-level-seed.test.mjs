// 批次③b-1：顶栏「新建关卡…」+ 老关卡自动播种内置机关。
// 判据 1–5、8–11：渲染层用受控 harness（真实源码切片）；主进程脚本调用用真实 Python + 临时工程验文件内容。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import {
  protoBlock, isMechanismKind, addProtoPlacement, defaultInitialState, defaultMechanismParams,
} from '../src/shared/prototypes.js';
import { isRailBuiltinMechTool, railBuiltinMechById } from '../src/shared/rail-builtin-mechs.js';
import { buildModel } from '../src/shared/model.js';
import { pushModal, popModal, modalStackHtml, modalErrorHtml, MODAL_ERROR_SLOT } from '../src/renderer/modal.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');
const project = require('../src/main/project.js');
const protoLib = require(path.join(ROOT, 'workbench', 'src', 'main', 'prototype-library.js'));

const INDEX_SRC = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'renderer', 'index.html'), 'utf8');
const RENDERER_SRC = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'renderer', 'main.js'), 'utf8');
const MAIN_SRC = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'main', 'main.js'), 'utf8');
const PRELOAD_SRC = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'main', 'preload.js'), 'utf8');

const NAMES = ['机关_门01', '机关_移动平台01', '机关_踏步电梯01', '机关_攀爬01', '机关_传送点01'];
const METRICS = {
  capsuleRadius: 42, capsuleHalfHeight: 96, walkSpeed: 600, runSpeed: 900,
  jumpZ: 420, gravity: -1960, maxStep: 45, maxSlopeDeg: 44,
  cameraArm: 300, cameraOffset: [0, 0, 64],
};

/** 主进程脚本切片：runPythonText + parseJsonBlock + builtinSeedMissing + seedBuiltinLevel + createLevelFile。 */
function mainProcessHarness() {
  const a = MAIN_SRC.indexOf('function runPythonText(');
  const b = MAIN_SRC.indexOf('async function serveDrawio(', a);
  assert.ok(a >= 0 && b > a, '找不到主进程脚本切片');
  const factory = new Function(
    'fs', 'path', 'spawn', 'project', 'setTimeout',
    `${MAIN_SRC.slice(a, b)}\nreturn { runPythonText, parseJsonBlock, builtinSeedMissing, seedBuiltinLevel, createLevelFile };`,
  );
  return factory(fs, path, spawn, project, setTimeout);
}

/** 渲染层「新建 / 播种」切片。 */
function rendererHarness(env) {
  const a = RENDERER_SRC.indexOf('// ---------- 新建关卡 / 老关卡自动播种内置机关（批次③b-1） ----------');
  const b = RENDERER_SRC.indexOf('async function openProject() {', a);
  assert.ok(a >= 0 && b > a, '找不到新建 / 播种切片');
  const factory = new Function(
    'state', 'api', 'toast', 'escapeHtml', 'projectDirOf', 'guardLevelDirty', 'openModal', 'loadLevel', 'refreshProtoState', 'MODAL_ERROR_SLOT',
    `${RENDERER_SRC.slice(a, b)}\nreturn { suggestNextLevelId, newLevelIdProblem, seedBuiltinBeforeOpen, createNewLevel, openNewLevel, builtinSeedTipSeen };`,
  );
  return factory(env.state, env.api, env.toast, env.escapeHtml, env.projectDirOf, env.guardLevelDirty,
    env.openModal, env.loadLevel, env.refreshProtoState, MODAL_ERROR_SLOT);
}

/** setTool 受控作用域（真实源码切片 + 真 shared 判定，其余副作用打桩）。 */
function setToolHarness(env) {
  const a = RENDERER_SRC.indexOf('function setTool(id) {');
  const b = RENDERER_SRC.indexOf('function toolPickLabel(tool) {', a);
  const c = RENDERER_SRC.indexOf('function builtinMechNeedOf(doc, entry) {');
  const d = RENDERER_SRC.indexOf('/** 左栏点了工具却没武装上的原因', c);
  assert.ok(a >= 0 && b > a && c >= 0 && d > c, '找不到 setTool / builtinMechNeedOf');
  const factory = new Function(
    'state', 'toast', 'protoBlock', 'isMechanismKind', 'isRailBuiltinMechTool', 'railBuiltinMechById',
    'findGuideCategory', 'WATER_KIND_LABEL', 'MARKER_KINDS', 'modelEntryById', 'toolById', 'canAddSpawn',
    'endRouteTool', 'endGuidePicks', 'endPatrolPick', 'clearWallQuick', 'syncToolViews', 'renderToolRail',
    'renderViewbar', 'renderRoomWallsQuick', 'renderNearPanel', 'armFailedReason', 'toolPickLabel',
    `${RENDERER_SRC.slice(c, d)}\n${RENDERER_SRC.slice(a, b)}\nreturn setTool;`,
  );
  return factory(env.state, env.toast, protoBlock, isMechanismKind, isRailBuiltinMechTool, railBuiltinMechById,
    env.findGuideCategory, env.WATER_KIND_LABEL, env.MARKER_KINDS, env.modelEntryById, env.toolById, env.canAddSpawn,
    env.endRouteTool, env.endGuidePicks, env.endPatrolPick, env.clearWallQuick, env.syncToolViews, env.renderToolRail,
    env.renderViewbar, env.renderRoomWallsQuick, env.renderNearPanel, env.armFailedReason, env.toolPickLabel);
}

/** createMechanismFromCanvas 受控作用域（同 builtin-prototypes.test.mjs 做法，多注入 railBuiltinMechById）。 */
function mechanismHarness(env) {
  const i = RENDERER_SRC.indexOf('async function createMechanismFromCanvas(payload) {');
  const j = RENDERER_SRC.indexOf('// ---------- 体验页 · 引导', i);
  assert.ok(i >= 0 && j > i, '找不到 createMechanismFromCanvas');
  const factory = new Function(
    'state', 'toast', 'protoBlock', 'isMechanismKind', 'addProtoPlacement',
    'defaultInitialState', 'defaultMechanismParams', 'resolveCreateArea', 'placementLevelIndex',
    'walkableTopFor', 'snapshot', 'commitEdit', 'renderAll', 'disarmTool', 'refreshProtoState', 'railBuiltinMechById',
    `${RENDERER_SRC.slice(i, j)}\nreturn createMechanismFromCanvas;`,
  );
  return factory(env.state, env.toast, protoBlock, isMechanismKind, addProtoPlacement,
    defaultInitialState, defaultMechanismParams, env.resolveCreateArea, env.placementLevelIndex,
    env.walkableTopFor, env.snapshot, env.commitEdit, env.renderAll, env.disarmTool, env.refreshProtoState, railBuiltinMechById);
}

function oldLevelProject(levelId = 'Old01') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-old-'));
  const toolDir = path.join(dir, 'BuildWhiteboxTool');
  fs.mkdirSync(toolDir, { recursive: true });
  const file = path.join(toolDir, `${levelId}_Level.json`);
  fs.writeFileSync(file, JSON.stringify({
    schema: 'level-whitebox/1', meta: { levelId, name: '老关卡', version: 1 }, areas: [],
  }, null, 2) + '\n', 'utf8');
  return { dir, file };
}

test('判据1 + 接线：顶栏「新建关卡…」排在「打开关卡…」前，其余三按钮不变；IPC / preload / 事件都接上', () => {
  const start = INDEX_SRC.indexOf('<div class="top-actions">');
  const end = INDEX_SRC.indexOf('</div>', start);
  assert.ok(start >= 0 && end > start);
  const block = INDEX_SRC.slice(start, end);
  const buttons = [...block.matchAll(/<button id="([^"]+)" class="btn ghost"[^>]*>([^<]+)<\/button>/g)]
    .map((m) => ({ id: m[1], label: m[2] }));
  assert.deepEqual(buttons.map((b) => b.id), ['btnPrototypes', 'btnOpenProject', 'btnNewLevel', 'btnOpenFile']);
  assert.deepEqual(buttons.map((b) => b.label), ['原型库…', '打开工程…', '新建关卡…', '打开关卡…']);
  assert.ok(RENDERER_SRC.includes("$('btnNewLevel').addEventListener('click', openNewLevel);"));
  assert.ok(MAIN_SRC.includes("ipcMain.handle('level:new'"));
  assert.ok(MAIN_SRC.includes("ipcMain.handle('level:seed-builtin'"));
  assert.ok(PRELOAD_SRC.includes("newLevel: (payload) => ipcRenderer.invoke('level:new', payload)"));
  assert.ok(PRELOAD_SRC.includes("seedBuiltin: (payload) => ipcRenderer.invoke('level:seed-builtin', payload)"));
});

test('主进程：两个脚本都走 runPythonText + 多行 JSON 抠取；parseJsonBlock 能解 indent=2 的多行输出', () => {
  const mainH = mainProcessHarness();
  const a = MAIN_SRC.indexOf('async function seedBuiltinLevel(');
  const b = MAIN_SRC.indexOf('async function serveDrawio(', a);
  const block = MAIN_SRC.slice(a, b);
  assert.ok(block.includes("runPythonText(script, ['seed-builtin', '--project', projectDir, '--level', levelFile]"));
  assert.ok(block.includes('runPythonText(script, args, 120000)'));
  assert.ok(block.includes('parseJsonBlock('));
  assert.ok(block.includes("path.join(skillRoot, 'scripts', 'prototype_library.py')"));
  assert.ok(block.includes("path.join(skillRoot, 'scripts', 'new_level.py')"));
  const parsed = mainH.parseJsonBlock('错误：x\n{\n  "ok": true,\n  "copies": [\n    { "copyId": "BI01" }\n  ],\n  "needs": []\n}\n');
  assert.deepEqual(parsed, { ok: true, copies: [{ copyId: 'BI01' }], needs: [] });
  assert.equal(mainH.parseJsonBlock('错误：没有 JSON'), null);
});

test('判据2：没打开工程点「新建关卡…」→ 红字提示，不弹框、不建文件', () => {
  const toasts = [];
  const modals = [];
  let newLevelCalls = 0;
  const h = rendererHarness({
    state: { project: null, newLevelDraft: null },
    api: { newLevel: async () => { newLevelCalls += 1; return { ok: true }; } },
    toast: (m, t) => toasts.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => '',
    guardLevelDirty: (then) => { then(); },
    openModal: (m) => modals.push(m),
    loadLevel: () => {},
    refreshProtoState: async () => true,
  });
  h.openNewLevel();
  assert.equal(modals.length, 0, '不弹框');
  assert.equal(newLevelCalls, 0, '不建文件');
  assert.deepEqual(toasts, [{ m: '先打开一个工程，再新建关卡', t: 'bad' }]);
});

test('判据3：有未保存改动 → 走 guardLevelDirty，确认后才弹新建框，不直接丢改动', () => {
  const toasts = [];
  const modals = [];
  let pending = null;
  const h = rendererHarness({
    state: { project: { dir: 'P:\\proj', levels: [] }, newLevelDraft: null, dirty: true, file: 'P:\\proj\\BuildWhiteboxTool\\L01_Level.json' },
    api: { newLevel: async () => { throw new Error('不该新建'); } },
    toast: (m, t) => toasts.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => 'P:\\proj',
    guardLevelDirty: (then) => { pending = then; },
    openModal: (m) => modals.push(m),
    loadLevel: () => {},
    refreshProtoState: async () => true,
  });
  h.openNewLevel();
  assert.ok(pending, '要交给 guardLevelDirty 拦');
  assert.equal(modals.length, 0, '没确认丢改动前不许弹新建框');
  assert.equal(toasts.length, 0);
  pending();
  assert.equal(modals.length, 1);
  assert.equal(modals[0].id, 'new-level');
  assert.deepEqual(modals[0].actions.map((a) => a.label), ['取消', '创建']);
  const body = modals[0].body;
  assert.ok(body.includes('newLevelId'));
  assert.ok(body.includes('newLevelName'));
});

test('判据4：编号已存在 → 红字说明，不建、不覆盖、不打开；原文件逐字节不变', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-exists-'));
  const toolDir = path.join(tmpDir, 'BuildWhiteboxTool');
  fs.mkdirSync(toolDir, { recursive: true });
  const file = path.join(toolDir, 'L01_Level.json');
  const original = JSON.stringify({
    schema: 'level-whitebox/1', meta: { levelId: 'L01', name: '老关卡', version: 1 }, areas: [],
  }, null, 2) + '\n';
  fs.writeFileSync(file, original, 'utf8');
  const before = fs.readFileSync(file);
  const info = project.scanProject(tmpDir);
  const toasts = [];
  let newLevelCalls = 0;
  let loads = 0;
  const h = rendererHarness({
    state: { project: info, newLevelDraft: null },
    api: {
      scanProject: async (dir) => project.scanProject(dir),
      newLevel: async () => { newLevelCalls += 1; return { ok: true, created: true }; },
      readLevel: async () => { throw new Error('不该打开'); },
    },
    toast: (m, t) => toasts.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => tmpDir,
    guardLevelDirty: (then) => then(),
    openModal: () => {},
    loadLevel: () => { loads += 1; },
    refreshProtoState: async () => true,
  });
  await h.createNewLevel(tmpDir, { levelId: 'L01', name: '新' });
  assert.equal(newLevelCalls, 0, '不调 new_level.py');
  assert.equal(loads, 0, '不打开任何东西');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].t, 'bad');
  assert.ok(toasts[0].m.includes('这个编号已经有关卡了'), toasts[0].m);
  assert.ok(toasts[0].m.includes(file), '要说清是哪份文件：' + toasts[0].m);
  assert.ok(toasts[0].m.includes('换个编号'), toasts[0].m);
  assert.deepEqual(fs.readFileSync(file), before, '原文件逐字节不变');
});

test('判据5：编号为空 / 含 \\ / : * ? " < > | → 红字说明，不建', async () => {
  const toasts = [];
  let newLevelCalls = 0;
  const h = rendererHarness({
    state: { project: { dir: 'P:\\proj', levels: [] }, newLevelDraft: null },
    api: {
      scanProject: async () => ({ dir: 'P:\\proj', levels: [] }),
      newLevel: async () => { newLevelCalls += 1; return { ok: true, created: true }; },
      readLevel: async () => ({ doc: {} }),
    },
    toast: (m, t) => toasts.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => 'P:\\proj',
    guardLevelDirty: (then) => then(),
    openModal: () => {},
    loadLevel: () => {},
    refreshProtoState: async () => true,
  });
  await h.createNewLevel('P:\\proj', { levelId: '   ', name: '' });
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].t, 'bad');
  assert.ok(toasts[0].m.includes('关卡编号'), toasts[0].m);
  for (const bad of ['L\\01', 'L/01', 'L:01', 'L*01', 'L?01', 'L"01', 'L<01', 'L>01', 'L|01']) {
    const before = toasts.length;
    await h.createNewLevel('P:\\proj', { levelId: bad, name: '' });
    assert.ok(toasts.length > before, bad + ' 要有红字说明');
    const last = toasts[toasts.length - 1];
    assert.equal(last.t, 'bad', bad);
    assert.ok(last.m.includes('路径符号'), bad + ' → ' + last.m);
    assert.ok(last.m.includes(bad), bad + ' → ' + last.m);
  }
  assert.equal(newLevelCalls, 0, '一个都不能落到 new_level.py');
});

test('判据6：正常新建 → 文件落点、schema、metrics 10 项逐项相等、5 张卡按序、BI01–BI05 都在', async () => {
  const mainH = mainProcessHarness();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-new-'));
  const out = await mainH.createLevelFile(ROOT, tmpDir, 'L01', '新关卡');
  assert.equal(out.ok, true, out.error || '');
  assert.equal(out.created, true);
  const file = path.join(tmpDir, 'BuildWhiteboxTool', 'L01_Level.json');
  assert.equal(out.levelFile, file);
  assert.ok(fs.existsSync(file));
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(doc.schema, 'level-whitebox/1');
  assert.deepEqual(Object.keys(doc.metrics).sort(), Object.keys(METRICS).sort(), 'metrics 10 项齐全');
  for (const [key, value] of Object.entries(METRICS)) assert.deepEqual(doc.metrics[key], value, 'metrics.' + key);
  assert.deepEqual(doc.metrics, METRICS);
  assert.equal(doc.prototypes.needs.length, 5);
  assert.deepEqual(doc.prototypes.needs.map((n) => n.name), NAMES);
  assert.deepEqual(doc.prototypes.needs.map((n) => n.copyId), ['BI01', 'BI02', 'BI03', 'BI04', 'BI05']);
  for (const id of ['BI01', 'BI02', 'BI03', 'BI04', 'BI05']) {
    const dir = path.join(tmpDir, 'BuildWhiteboxTool', '原型库', '工程副本', id);
    assert.ok(fs.statSync(dir).isDirectory(), id + ' 要在工程副本里');
  }
  const pdata = JSON.parse(fs.readFileSync(path.join(tmpDir, 'BuildWhiteboxTool', '原型库', '工程原型.json'), 'utf8'));
  assert.deepEqual(pdata.copies.map((c) => c.id), ['BI01', 'BI02', 'BI03', 'BI04', 'BI05']);
  assert.deepEqual(pdata.copies.map((c) => c.source.id),
    ['mech.door01', 'mech.movingplatform01', 'mech.stepelevator01', 'mech.climb01', 'mech.teleport01']);
});

test('新建流程（渲染层）：编号建议 → newLevel → readLevel → loadLevel → refreshProtoState → 绿字提示', async () => {
  const mainH = mainProcessHarness();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-newflow-'));
  const toolDir = path.join(tmpDir, 'BuildWhiteboxTool');
  fs.mkdirSync(toolDir, { recursive: true });
  const existing = path.join(toolDir, 'L01_Level.json');
  fs.writeFileSync(existing, JSON.stringify({ schema: 'level-whitebox/1', meta: { levelId: 'L01' }, areas: [] }), 'utf8');
  const info = project.scanProject(tmpDir);
  const toasts = [];
  let loaded = null;
  let refreshed = 0;
  const h = rendererHarness({
    state: { project: info, newLevelDraft: { levelId: 'L02', name: '新关卡' } },
    api: {
      scanProject: async (dir) => project.scanProject(dir),
      newLevel: async (payload) => mainH.createLevelFile(ROOT, payload.projectDir, payload.levelId, payload.name),
      readLevel: async (file) => project.readLevel(file),
      seedBuiltin: async () => ({ ok: true, seeded: false }),
    },
    toast: (m, t) => toasts.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => tmpDir,
    guardLevelDirty: (then) => then(),
    openModal: () => {},
    loadLevel: (payload, projectInfo) => { loaded = { payload, projectInfo }; },
    refreshProtoState: async () => { refreshed += 1; return true; },
  });
  assert.equal(h.suggestNextLevelId(info.levels), 'L02', 'L01 → L02');
  assert.equal(h.suggestNextLevelId(['C:\\p\\BuildWhiteboxTool\\Test_Level.json']), '', '推不出来留空');
  assert.equal(h.suggestNextLevelId([]), '');
  await h.createNewLevel(tmpDir, { levelId: 'L02', name: '新关卡' });
  assert.ok(loaded, '要打开新关卡');
  assert.equal(loaded.payload.doc.meta.levelId, 'L02');
  assert.equal(loaded.payload.doc.prototypes.needs.length, 5);
  assert.ok(loaded.projectInfo.levels.includes(path.join(toolDir, 'L02_Level.json')));
  assert.equal(refreshed, 1, '要刷新原型库状态');
  assert.deepEqual(toasts, [{ m: '已新建关卡 L02，内置 5 个机关已登记好', t: 'ok' }]);
});

test('判据7：新建后左栏机关按钮能武装，画布点一下能落一处机关', async () => {
  const mainH = mainProcessHarness();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-arm-'));
  const out = await mainH.createLevelFile(ROOT, tmpDir, 'L01', '新关卡');
  assert.equal(out.ok, true, out.error || '');
  const doc = JSON.parse(fs.readFileSync(out.levelFile, 'utf8'));
  const protoState = protoLib.projectState({ projectDir: tmpDir, libraryDir: '' });
  assert.equal(protoState.ok, true);

  const setToasts = [];
  const noop = () => {};
  const state = { doc, tool: '', routeTool: {}, guideNodePick: null, guideChildPick: null, patrolPicking: null, conceptPick: '' };
  const setTool = setToolHarness({
    state,
    toast: (m, t) => setToasts.push({ m, t }),
    findGuideCategory: () => null,
    WATER_KIND_LABEL: {},
    MARKER_KINDS: [],
    modelEntryById: () => null,
    toolById: () => null,
    canAddSpawn: () => true,
    endRouteTool: noop,
    endGuidePicks: noop,
    endPatrolPick: noop,
    clearWallQuick: noop,
    syncToolViews: noop,
    renderToolRail: noop,
    renderViewbar: noop,
    renderRoomWallsQuick: noop,
    renderNearPanel: noop,
    armFailedReason: () => '武装失败',
    toolPickLabel: () => '移动平台',
  });
  setTool('mech-builtin:mech.movingplatform01');
  assert.equal(state.tool, 'mech-builtin:mech.movingplatform01', '左栏机关按钮要能武装：' + JSON.stringify(setToasts));
  assert.equal(setToasts.length, 1);
  assert.equal(setToasts[0].t, '');
  assert.ok(setToasts[0].m.includes('已选工具'), setToasts[0].m);

  const mToasts = [];
  const mechEnv = {
    state: { doc, model: buildModel(doc), tool: state.tool, dirty: false, history: [], protoState, protoStateError: '' },
    toast: (m, t) => mToasts.push({ m, t }),
    resolveCreateArea: () => null,
    placementLevelIndex: () => 0,
    walkableTopFor: () => 0,
    snapshot: () => mechEnv.state.history.push('snap'),
    commitEdit: () => {},
    renderAll: () => {},
    disarmTool: () => { const had = Boolean(mechEnv.state.tool); mechEnv.state.tool = ''; return had; },
    refreshProtoState: async () => false,
  };
  const create = mechanismHarness(mechEnv);
  const ok = await create({ tool: 'mech-builtin:mech.movingplatform01', click: true, x0: 1, y0: 2, x1: 1, y1: 2 });
  assert.equal(ok, true, JSON.stringify(mToasts));
  assert.equal(doc.prototypes.placements.length, 1, '画布点一下要落一处机关');
  const placed = doc.prototypes.placements[0];
  assert.equal(placed.copyId, 'BI02', '移动平台 = BI02');
  assert.equal(placed.needId, 'PN02');
  assert.equal(placed.initialState, 'start');
  assert.equal(mToasts.length, 1);
  assert.equal(mToasts[0].t, 'ok');
});

test('判据8：老关卡（没有 prototypes）打开 → 自动补齐 5 张卡 + 副本，文件被改写，提示一次', async () => {
  const mainH = mainProcessHarness();
  const { dir, file } = oldLevelProject();
  const beforeText = fs.readFileSync(file, 'utf8');
  const mainOut = await mainH.seedBuiltinLevel(ROOT, dir, file);
  assert.equal(mainOut.ok, true, mainOut.error || '');
  assert.equal(mainOut.seeded, true);
  assert.equal(mainOut.needs.filter((row) => row.created === true).length, 5);
  const afterText = fs.readFileSync(file, 'utf8');
  assert.notEqual(afterText, beforeText, '老关卡文件要被改写');
  const doc = JSON.parse(afterText);
  assert.equal(doc.prototypes.needs.length, 5);
  assert.deepEqual(doc.prototypes.needs.map((n) => n.name), NAMES);
  assert.deepEqual(doc.prototypes.needs.map((n) => n.copyId), ['BI01', 'BI02', 'BI03', 'BI04', 'BI05']);
  for (const id of ['BI01', 'BI02', 'BI03', 'BI04', 'BI05']) {
    assert.ok(fs.existsSync(path.join(dir, 'BuildWhiteboxTool', '原型库', '工程副本', id)), id + ' 副本要补上');
  }

  // 渲染层：打开前播种 → 重新读回新文件 + 提示一次
  const second = oldLevelProject();
  const toasts = [];
  const reads = [];
  const api = {
    seedBuiltin: async (payload) => mainH.seedBuiltinLevel(ROOT, payload.projectDir, payload.levelFile),
    readLevel: async (f) => { reads.push(f); return project.readLevel(f); },
  };
  const h = rendererHarness({
    state: { project: null },
    api,
    toast: (m, t) => toasts.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => second.dir,
    guardLevelDirty: (then) => then(),
    openModal: () => {},
    loadLevel: () => {},
    refreshProtoState: async () => true,
  });
  const payload = project.readLevel(second.file);
  assert.equal(payload.doc.prototypes, undefined, '老关卡确实没有 prototypes');
  const fresh = await h.seedBuiltinBeforeOpen(second.dir, payload);
  assert.equal(fresh.doc.prototypes.needs.length, 5, '重新读回来的关卡要有 5 张卡');
  assert.equal(reads.length, 1, '播种后要重新读回关卡');
  assert.deepEqual(toasts, [{ m: '已给这个关卡补上 5 张内置机关设计卡', t: 'ok' }]);

  // 同一关卡文件本次会话只提示一次（即使再次报告 seed 成功）
  const t2 = [];
  const h2 = rendererHarness({
    state: {},
    api: {
      seedBuiltin: async () => ({ ok: true, seeded: true, needs: [{ created: true }] }),
      readLevel: async () => ({ doc: {} }),
    },
    toast: (m, t) => t2.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => '/p',
    guardLevelDirty: (then) => then(),
    openModal: () => {},
    loadLevel: () => {},
    refreshProtoState: async () => true,
  });
  const fake = { file: '/p/BuildWhiteboxTool/Old_Level.json', doc: {} };
  await h2.seedBuiltinBeforeOpen('/p', fake);
  await h2.seedBuiltinBeforeOpen('/p', fake);
  assert.equal(t2.length, 1, '同一关卡文件本次会话只提示一次');
});

test('判据9 + 10：已齐了的老关卡 / 新关卡再打开 → 文件逐字节不变、不跑 Python、不提示', async () => {
  const mainH = mainProcessHarness();
  const old = oldLevelProject();
  const first = await mainH.seedBuiltinLevel(ROOT, old.dir, old.file);
  assert.equal(first.seeded, true);
  const oldBytes = fs.readFileSync(old.file);
  const oldMtime = fs.statSync(old.file).mtimeMs;
  // 把 skillRoot 指到不存在的目录：齐了就该在跑 Python 之前直接返回；若还去跑就会报错
  const out = await mainH.seedBuiltinLevel(path.join(old.dir, 'no-skill'), old.dir, old.file);
  assert.deepEqual(out, { ok: true, seeded: false, copies: [], needs: [], error: '' });
  assert.deepEqual(fs.readFileSync(old.file), oldBytes, '老关卡文件逐字节不变');
  assert.equal(fs.statSync(old.file).mtimeMs, oldMtime, 'mtime 不变（没重写）');

  const newDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-newdone-'));
  const created = await mainH.createLevelFile(ROOT, newDir, 'L01', '');
  assert.equal(created.ok, true, created.error || '');
  const newBytes = fs.readFileSync(created.levelFile);
  const newMtime = fs.statSync(created.levelFile).mtimeMs;
  const outNew = await mainH.seedBuiltinLevel(path.join(newDir, 'no-skill'), newDir, created.levelFile);
  assert.deepEqual(outNew, { ok: true, seeded: false, copies: [], needs: [], error: '' });
  assert.deepEqual(fs.readFileSync(created.levelFile), newBytes, '新关卡文件逐字节不变');
  assert.equal(fs.statSync(created.levelFile).mtimeMs, newMtime);

  const toasts = [];
  let reads = 0;
  const h = rendererHarness({
    state: {},
    api: {
      seedBuiltin: async () => out,
      readLevel: async () => { reads += 1; return null; },
    },
    toast: (m, t) => toasts.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => old.dir,
    guardLevelDirty: (then) => then(),
    openModal: () => {},
    loadLevel: () => {},
    refreshProtoState: async () => true,
  });
  const payload = project.readLevel(old.file);
  const same = await h.seedBuiltinBeforeOpen(old.dir, payload);
  assert.equal(same, payload, 'seeded false 原样返回');
  assert.equal(reads, 0, '齐了不重读');
  assert.equal(toasts.length, 0, '齐了不提示');
});

test('判据11：播种失败（内置库不在）→ 关卡照常打开，一条说明提示，不崩', async () => {
  const mainH = mainProcessHarness();
  // 造一个没有 builtin-prototypes 的“仓库”：只放 scripts/prototype_library.py
  const fakeRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-nolib-'));
  fs.mkdirSync(path.join(fakeRepo, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'prototype_library.py'), path.join(fakeRepo, 'scripts', 'prototype_library.py'));
  const { dir, file } = oldLevelProject();
  const before = fs.readFileSync(file);
  const savedEnv = process.env.LW_BUILTIN_PROTOTYPES;
  delete process.env.LW_BUILTIN_PROTOTYPES;
  let out = null;
  try {
    out = await mainH.seedBuiltinLevel(fakeRepo, dir, file);
  } finally {
    if (savedEnv === undefined) delete process.env.LW_BUILTIN_PROTOTYPES;
    else process.env.LW_BUILTIN_PROTOTYPES = savedEnv;
  }
  assert.equal(out.ok, false);
  assert.equal(out.seeded, false);
  assert.ok(out.error.includes('builtin-prototypes'), out.error);
  assert.deepEqual(fs.readFileSync(file), before, '失败时关卡文件一个字节不动');

  const toasts = [];
  let reads = 0;
  const h = rendererHarness({
    state: {},
    api: {
      seedBuiltin: async (payload) => mainH.seedBuiltinLevel(fakeRepo, payload.projectDir, payload.levelFile),
      readLevel: async () => { reads += 1; return null; },
    },
    toast: (m, t) => toasts.push({ m, t }),
    escapeHtml: (s) => String(s),
    projectDirOf: () => dir,
    guardLevelDirty: (then) => then(),
    openModal: () => {},
    loadLevel: () => {},
    refreshProtoState: async () => true,
  });
  const payload = project.readLevel(file);
  const back = await h.seedBuiltinBeforeOpen(dir, payload);
  assert.equal(back, payload, '失败不挡打开：原样返回关卡');
  assert.equal(reads, 0, '失败时不重读');
  assert.equal(toasts.length, 1, '只给一条说明提示');
  assert.notEqual(toasts[0].t, 'bad', '不许红字刷屏');
  assert.ok(toasts[0].m.includes('左栏 4 个机关按钮这次用不了'), toasts[0].m);
  assert.ok(toasts[0].m.includes('builtin-prototypes'), toasts[0].m);
});

// ------------------------------------------------------------------ 批次四：「新建关卡」弹窗就地报错

test('新建关卡弹窗：beforeChoice 用 state.project.levels 同步校验编号；不通过不关、草稿原样保留', () => {
  const modals = [];
  const state = { project: { dir: 'P\\proj', levels: ['P\\BuildWhiteboxTool\\L01_Level.json'] }, newLevelDraft: null, modals: [] };
  const h = rendererHarness({
    state,
    api: { newLevel: async () => { throw new Error('不该新建'); } },
    toast: () => {},
    escapeHtml: (s) => String(s),
    projectDirOf: () => 'P\\proj',
    guardLevelDirty: (then) => then(),
    openModal: (m) => { modals.push(m); state.modals = [m]; },
    loadLevel: () => {},
    refreshProtoState: async () => true,
  });
  h.openNewLevel();
  assert.equal(modals.length, 1);
  const modal = modals[0];
  assert.equal(typeof modal.beforeChoice, 'function', '新建关卡弹窗要有校验钩子');
  assert.ok(modal.body.includes(MODAL_ERROR_SLOT), '编号输入框下面留了红字插槽');
  assert.ok(modal.body.indexOf('newLevelId') < modal.body.indexOf(MODAL_ERROR_SLOT), '插槽在编号输入框之后');

  state.newLevelDraft = { levelId: '', name: 'x' };
  assert.equal(modal.beforeChoice('cancel'), '', '取消不校验');
  assert.equal(modal.beforeChoice('ok'), '先给关卡编号，再点创建', '空编号文案逐字');

  state.newLevelDraft = { levelId: 'L/03', name: '' };
  assert.equal(modal.beforeChoice('ok'), '关卡编号里不能有路径符号（\\ / : * ? " < > |）：L/03', '路径符号文案逐字');

  state.newLevelDraft = { levelId: 'L01', name: '' };
  assert.equal(modal.beforeChoice('ok'), '这个编号已经有关卡了：P\\BuildWhiteboxTool\\L01_Level.json，换个编号', '已存在文案逐字');
  assert.deepEqual(state.newLevelDraft, { levelId: 'L01', name: '' }, '拦下时草稿一个字不动');
  assert.equal(state.modals.length, 1, '拦下时弹窗还开着');

  state.newLevelDraft = { levelId: 'L03', name: '新' };
  assert.equal(modal.beforeChoice('ok'), '', '校验通过返回空');
});

/** 弹窗渲染 / 拦截切片：renderModals → openHelp 之前的全部函数（真实源码）。 */
function modalHarness(state, host) {
  const a = RENDERER_SRC.indexOf('function renderModals() {');
  const b = RENDERER_SRC.indexOf('function openHelp() {', a);
  assert.ok(a >= 0 && b > a, '找不到弹窗切片');
  const factory = new Function(
    'state', '$', 'pushModal', 'popModal', 'modalStackHtml', 'modalErrorHtml',
    `${RENDERER_SRC.slice(a, b)}\nreturn { renderModals, openModal, closeModal, paintModalError, interceptModalChoice, clearModalError };`,
  );
  return factory(state, () => host, pushModal, popModal, modalStackHtml, modalErrorHtml);
}

function fakeModalHost() {
  const slot = { innerHTML: '' };
  const layer = { dataset: { modalLayer: 'new-level' }, querySelector: (sel) => (sel === '[data-modal-error-slot]' ? slot : null) };
  return {
    slot, innerHTML: '', classList: { toggle() {} },
    querySelectorAll: (sel) => (sel === '[data-modal-layer]' ? [layer] : []),
  };
}

test('弹窗拦截（新建关卡编号）：beforeChoice 返回非空 → 不关弹窗、输入框不动、红字就地渲染', () => {
  const host = fakeModalHost();
  const state = { modals: [] };
  let chosen = 0;
  const h = modalHarness(state, host);
  const modal = {
    id: 'new-level', title: '新建关卡', body: `<input id="newLevelId"/>${MODAL_ERROR_SLOT}`,
    actions: [{ choice: 'ok', label: '创建' }],
    beforeChoice: () => '这个编号已经有关卡了：L02_Level.json，换个编号',
    onChoice: () => { chosen += 1; },
  };
  h.openModal(modal);
  host.innerHTML = '<div id="typed">L02</div>'; // 模拟用户已经敲进输入框的内容
  const blocked = h.interceptModalChoice(modal, 'ok');
  assert.equal(blocked, true, '钩子返回非空要拦下');
  assert.equal(state.modals.length, 1, '弹窗保持打开，不 popModal');
  assert.equal(chosen, 0, '拦下就不走 onChoice');
  assert.equal(host.innerHTML, '<div id="typed">L02</div>', '没有重画整层：输入框内容一个字不动');
  assert.equal(modal.error, '这个编号已经有关卡了：L02_Level.json，换个编号', '错误文案记在 modal 上');
  assert.equal(host.slot.innerHTML, '<div class="modal-error" role="alert">这个编号已经有关卡了：L02_Level.json，换个编号</div>', '红字就地写进插槽');

  // 用户继续改输入 → 红字消失（不关弹窗、不动输入）
  h.clearModalError('new-level');
  assert.equal(modal.error, '');
  assert.equal(host.slot.innerHTML, '', '红字收掉');
  assert.equal(host.innerHTML, '<div id="typed">L02</div>', '清红字同样不重画整层');
  assert.equal(state.modals.length, 1, '弹窗还开着');
});

test('弹窗拦截：没钩子 / 钩子返回空 → 行为与原来一致（照旧关闭并走 onChoice）', () => {
  const host = fakeModalHost();
  const state = { modals: [] };
  const h = modalHarness(state, host);
  // 没钩子的老弹窗（冲突 / 覆盖确认 / 设置页 / 帮助等）
  let closed = 0;
  h.openModal({ id: 'conflict', title: '冲突', body: '<p>x</p>', onChoice: () => { closed += 1; } });
  const conflict = state.modals.find((m) => m.id === 'conflict');
  assert.equal(h.interceptModalChoice(conflict, 'reload'), false, '没钩子不拦');
  h.closeModal('conflict', 'action');
  conflict.onChoice('reload');
  assert.equal(closed, 1);
  assert.equal(state.modals.length, 0, '照旧关掉');

  // 钩子返回空串（校验通过 / 取消）
  const modal = {
    id: 'new-level', title: '新建关卡', body: '<input id="newLevelId"/>',
    beforeChoice: () => '',
    onChoice: () => {},
  };
  h.openModal(modal);
  assert.equal(h.interceptModalChoice(modal, 'ok'), false, '返回空不拦');
  assert.equal(Boolean(modal.error), false, '不留红字');
  assert.equal(state.modals.length, 1, '拦截器本身不关；由点击处理器接着 closeModal');
});


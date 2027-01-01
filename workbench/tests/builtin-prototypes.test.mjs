// 内置机关（2026-12-31）：新建关卡自带 5 个机关 —— 工作台读得到副本、内容→机关列得出、能各放一处。
// 数据与模型随 skill 仓库走（builtin-prototypes/），母版原型库路径为空 / 不存在时照常可用。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import {
  protoBlock, isMechanismKind, addProtoPlacement, defaultInitialState, defaultMechanismParams,
} from '../src/shared/prototypes.js';
import { buildModel } from '../src/shared/model.js';
import { terrainContentHtml } from '../src/renderer/panels.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const protoLib = require(path.join(ROOT, 'workbench', 'src', 'main', 'prototype-library.js'));

const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'builtin-prototypes', '原型清单.json'), 'utf8'));
const NAMES = ['机关_门01', '机关_移动平台01', '机关_踏步电梯01', '机关_攀爬01', '机关_传送点01'];

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lw-builtin-')); }

/** 新建关卡：走仓库里真实的 scripts/new_level.py（工作台母版库路径先清成不存在的目录）。 */
function newLevelProject(levelId = 'T01') {
  const project = tmp();
  fs.mkdirSync(path.join(project, 'BuildWhiteboxTool', '原型库'), { recursive: true });
  fs.writeFileSync(path.join(project, 'BuildWhiteboxTool', '原型库', '设置.json'),
    JSON.stringify({ libraryPath: path.join(project, '不存在的母版原型库') }), 'utf8');
  execFileSync('python', ['-X', 'utf8', path.join(ROOT, 'scripts', 'new_level.py'),
    '--project-dir', project, '--level-id', levelId], {
    encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  });
  const file = path.join(project, 'BuildWhiteboxTool', `${levelId}_Level.json`);
  return { project, file, doc: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

/** 截 main.js 的 createMechanismFromCanvas，在受控作用域里跑（与 proto-import-coverage 同一做法）。 */
function mechanismHarness(env) {
  const src = fs.readFileSync(path.join(ROOT, 'workbench/src/renderer/main.js'), 'utf8');
  const i = src.indexOf('async function createMechanismFromCanvas(payload) {');
  assert.ok(i >= 0, '找不到 createMechanismFromCanvas');
  const j = src.indexOf('// ---------- 体验页 · 引导', i);
  assert.ok(j > i, '找不到 createMechanismFromCanvas 的结尾');
  const factory = new Function(
    'state', 'toast', 'protoBlock', 'isMechanismKind', 'addProtoPlacement',
    'defaultInitialState', 'defaultMechanismParams', 'resolveCreateArea', 'placementLevelIndex',
    'walkableTopFor', 'snapshot', 'commitEdit', 'renderAll', 'disarmTool', 'refreshProtoState',
    src.slice(i, j) + '\nreturn createMechanismFromCanvas;',
  );
  return factory(
    env.state, env.toast, protoBlock, isMechanismKind, addProtoPlacement,
    defaultInitialState, defaultMechanismParams, env.resolveCreateArea, env.placementLevelIndex,
    env.walkableTopFor, env.snapshot, env.commitEdit, env.renderAll, env.disarmTool, env.refreshProtoState,
  );
}

test('内置机关清单与模型随仓库走：5 条已入册、模型 / 说明 / 方案都在，没有预览图', () => {
  assert.deepEqual(CATALOG.entries.map((e) => e.name), NAMES);
  assert.deepEqual(CATALOG.entries.map((e) => e.status), NAMES.map(() => 'approved'));
  assert.deepEqual(CATALOG.entries.map((e) => e.kind), NAMES.map(() => 'basic'));
  for (const entry of CATALOG.entries) {
    assert.ok(entry.actorClass.startsWith('/Game/'), entry.actorClass);
    assert.ok(entry.states.some((s) => s.value === entry.defaultState), entry.id);
    assert.ok(entry.paramSpecs.length > 0, entry.id);
    const dir = path.join(ROOT, 'builtin-prototypes');
    const glb = fs.readFileSync(path.join(dir, entry.model.glb));
    assert.equal(glb.subarray(0, 4).toString('latin1'), 'glTF', '模型是真 glb');
    assert.ok(fs.statSync(path.join(dir, entry.doc)).size > 0);
    assert.ok(fs.existsSync(path.join(dir, `${entry.name}_方案.md`)));
    assert.equal(fs.existsSync(path.join(dir, `${entry.name}_预览.png`)), false, '预览图不进仓库');
  }
});

test('新建关卡（母版库不可用）→ 5 张机关设计卡 + BI01–BI05 副本；工作台读得到模型与说明', () => {
  const { project, doc } = newLevelProject();
  const needs = protoBlock(doc).needs;
  assert.deepEqual(needs.map((n) => n.name), NAMES);
  assert.deepEqual(needs.map((n) => n.copyId), ['BI01', 'BI02', 'BI03', 'BI04', 'BI05']);
  assert.deepEqual(needs.map((n) => n.kind), NAMES.map(() => 'basic'));
  for (const need of needs) {
    assert.equal(need.design.purpose, '', '7 项设计内容保持待补，自动登记不替用户写设计');
    assert.equal(need.designApprovedAt, undefined);
  }
  // 主进程侧（工作台「原型库」用的同一个读取口）：母版库不可用也不影响内置副本
  const state = protoLib.projectState({ projectDir: project, libraryDir: '' });
  assert.equal(state.ok, true);
  assert.equal(state.library.ok, false, '母版原型库确实不可用');
  assert.deepEqual(state.copies.map((c) => c.id), ['BI01', 'BI02', 'BI03', 'BI04', 'BI05']);
  assert.deepEqual(state.copies.map((c) => c.source.id), CATALOG.entries.map((e) => e.id));
  for (const copy of state.copies) {
    assert.ok(copy.assetBase64 && copy.assetBase64.length > 100, '3D 预览要拿到 glb');
    assert.ok(copy.docText && copy.docText.length > 100, '说明文档读得到');
    assert.ok(copy.local.actorClass.startsWith('/Game/'));
    assert.equal(copy.modified, false, '刚领的副本不算本工程改版');
  }
});

test('内容 → 机关：5 个内置机关不再列在这里（3b-2 起改走「通道」组与「门窗」组），但照旧能各放一处（初始状态取副本默认）', async () => {
  const { project, doc } = newLevelProject();
  const state = protoLib.projectState({ projectDir: project, libraryDir: '' });
  const html = terrainContentHtml({ railTab: 'content', doc, model: buildModel(doc), tool: '' });
  // 批次③b-2（2027-01-01 用户确认）：内置 5 个机关已经有「通道」组 4 个按钮与「门窗」组的可交互门，
  // 「内容 → 机关」小节不再重复列它们；关卡里只剩它们时整个小节不显示（见 builtin-mech-hide.test.mjs）。
  assert.equal(html.includes('data-tool="mech:'), false, '内置 5 个机关不再出现在「机关」小节');
  assert.equal(html.includes('已加入本关 · 点一下放'), false, '连「机关」小节标题都不显示');
  assert.equal(html.includes('还没有可摆的机关'), false);
  for (const name of NAMES) assert.equal(html.includes(name), false, '内置机关卡名不该出现在左栏：' + name);

  const toasts = [];
  const env = {
    state: { doc, model: buildModel(doc), tool: '', dirty: false, history: [], protoState: state, protoStateError: '' },
    toast: (message, tone) => toasts.push({ message, tone }),
    resolveCreateArea: () => null,
    placementLevelIndex: () => 0,
    walkableTopFor: () => 0,
    snapshot: () => env.state.history.push('snap'),
    commitEdit: () => {},
    renderAll: () => {},
    disarmTool: () => { const had = Boolean(env.state.tool); env.state.tool = ''; return had; },
    refreshProtoState: async () => false,
  };
  const create = mechanismHarness(env);
  for (const [i, need] of protoBlock(doc).needs.entries()) {
    const ok = await create({ tool: 'mech:' + need.id, click: true, x0: i * 4, y0: 2, x1: i * 4, y1: 2 });
    assert.equal(ok, true, need.name + ' 要能放下去');
  }
  const placements = protoBlock(doc).placements;
  assert.deepEqual(placements.map((p) => p.id), ['PP01', 'PP02', 'PP03', 'PP04', 'PP05']);
  assert.deepEqual(placements.map((p) => p.copyId), ['BI01', 'BI02', 'BI03', 'BI04', 'BI05']);
  assert.deepEqual(placements.map((p) => p.initialState), ['closed', 'start', 'bottom', 'ready', 'ready']);
  assert.deepEqual(placements.map((p) => p.needId), ['PN01', 'PN02', 'PN03', 'PN04', 'PN05']);
  assert.ok(placements.every((p) => Object.keys(p.params).length > 0), '默认参数按副本 paramSpecs 带上');
  assert.equal(toasts.length, 5);
  assert.ok(toasts.every((t) => t.tone === 'ok' && /^已放一处机关 PP0\d/.test(t.message)));
});

test('新建关卡幂等：再跑一次 new_level.py 不重复建副本、不重复登记设计卡', () => {
  const { project, file, doc } = newLevelProject();
  execFileSync('python', ['-X', 'utf8', path.join(ROOT, 'scripts', 'new_level.py'),
    '--project-dir', project, '--level-id', 'T01'], {
    encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  });
  const again = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(protoBlock(again).needs.length, 5);
  assert.deepEqual(protoBlock(again).needs.map((n) => n.copyId), protoBlock(doc).needs.map((n) => n.copyId));
  const state = protoLib.projectState({ projectDir: project, libraryDir: '' });
  assert.equal(state.copies.length, 5);
});

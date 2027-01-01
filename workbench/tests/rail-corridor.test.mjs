// 左栏「通道」组 8 个按钮（2026-12-31 批次③a，照效果图确认）：
// 4 个原有按钮换琥珀线框图标；4 个内置机关按钮（移动平台 / 电梯 / 攀爬 / 传送点）点一下在画布放一处机关落点。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { buildModel } from '../src/shared/model.js';
import { terrainContentHtml } from '../src/renderer/panels.js';
import { TOOL_TYPES, TOOLS } from '../src/shared/leveltools.js';
import {
  protoBlock, isMechanismKind, addProtoPlacement, defaultInitialState, defaultMechanismParams,
} from '../src/shared/prototypes.js';
import {
  RAIL_BUILTIN_MECHS, railBuiltinMechById, railBuiltinMechToolId, isRailBuiltinMechTool,
} from '../src/shared/rail-builtin-mechs.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const protoLib = require(path.join(ROOT, 'workbench', 'src', 'main', 'prototype-library.js'));

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/renderer/main.js');
const PANELS = read('../src/renderer/panels.js');

function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = to ? text.indexOf(to, i + from.length) : text.length;
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

function blankDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'T03', name: '通道组图标测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lw-rail3a-')); }

/** 新建关卡：走仓库里真实的 scripts/new_level.py（母版库路径先清成不存在的目录）。 */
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

/** 截 main.js 的 createMechanismFromCanvas，在受控作用域里跑（与 builtin-prototypes.test 同一做法，多传内置按钮查找）。 */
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
    'railBuiltinMechById',
    src.slice(i, j) + '\nreturn createMechanismFromCanvas;',
  );
  return factory(
    env.state, env.toast, protoBlock, isMechanismKind, addProtoPlacement,
    defaultInitialState, defaultMechanismParams, env.resolveCreateArea, env.placementLevelIndex,
    env.walkableTopFor, env.snapshot, env.commitEdit, env.renderAll, env.disarmTool, env.refreshProtoState,
    railBuiltinMechById,
  );
}

function harnessEnv(doc, state) {
  const toasts = [];
  const env = {
    toasts,
    state: {
      doc, model: buildModel(doc), tool: '', dirty: false, history: [],
      protoState: state, protoStateError: '',
    },
    toast: (message, tone) => toasts.push({ message, tone }),
    resolveCreateArea: () => null,
    placementLevelIndex: () => 0,
    walkableTopFor: () => 2.5,
    snapshot: () => env.state.history.push('snap'),
    commitEdit: () => {},
    renderAll: () => {},
    disarmTool: () => { const had = Boolean(env.state.tool); env.state.tool = ''; return had; },
    refreshProtoState: async () => false,
  };
  return env;
}

// ---------------------------------------------------------------- 判据 1 / 2：按钮与图标

test('左栏「通道」组 8 个按钮：顺序 / 文字照效果图，全部是琥珀线框 SVG（与门窗组同款）', () => {
  const html = terrainContentHtml({ model: buildModel(blankDoc()), railTab: 'scene' });
  const start = html.indexOf('<div class="tool-sub">通道');
  const end = html.indexOf('<div class="tool-sub">门窗');
  assert.ok(start >= 0 && end > start, '左栏顺序：通道组在门窗组前面');
  const group = html.slice(start, end);
  const buttons = [...group.matchAll(/<button[^>]*data-tool="[^"]+"[\s\S]*?<\/button>/g)].map((m) => m[0]);
  assert.equal(buttons.length, 8, '通道组 8 个按钮');
  const ids = buttons.map((b) => (b.match(/data-tool="([^"]+)"/) || [])[1]);
  assert.deepEqual(ids, [
    'corridor', 'ledge', 'bridge', 'brokenbridge',
    'mech-builtin:mech.movingplatform01', 'mech-builtin:mech.stepelevator01',
    'mech-builtin:mech.climb01', 'mech-builtin:mech.teleport01',
  ], '顺序照效果图：通道 / 窄檐 / 桥梁 / 断桥 / 移动平台 / 电梯 / 攀爬 / 传送点');
  const labels = buttons.map((b) => (b.match(/<span>([^<]+)<\/span>/) || [])[1]);
  assert.deepEqual(labels, ['通道', '窄檐', '桥梁', '断桥', '移动平台', '电梯', '攀爬', '传送点']);
  for (const b of buttons) {
    const label = (b.match(/<span>([^<]+)<\/span>/) || [])[1];
    assert.match(b, /<span class="shape-glyph shape-glyph-icon"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1\.6" stroke-linecap="round" stroke-linejoin="round"/, label + ' 是琥珀线框图标（线宽 1.6，与门窗组一致）');
  }
  // 通道 8 + 门窗 4 = 12 个图形图标；其余按钮的 glyph 一个字没变。
  assert.equal((html.match(/class="shape-glyph shape-glyph-icon"/g) || []).length, 12, '通道 8 + 门窗 4 共 12 个图形图标');
  for (const glyph of ['▣', '⬠', '▤', '⬡', '◯', '△', '▢', '◲', '▥', '▮', '≡', '⛰']) {
    assert.ok(html.includes(`<span class="shape-glyph">${glyph}</span>`) || html.includes(`>${glyph}</span>`)
      || html.includes(glyph), '其余按钮 glyph 仍是 ' + glyph);
  }
  // 4 个新增按钮不是几何工具：不进 TOOL_TYPES / TOOLS。
  for (const entry of RAIL_BUILTIN_MECHS) {
    assert.equal(TOOL_TYPES.includes(entry.protoId), false, entry.protoId + ' 不进 TOOL_TYPES');
    assert.equal(TOOL_TYPES.includes(railBuiltinMechToolId(entry.protoId)), false);
    assert.equal(TOOLS.some((t) => t.id === entry.protoId || isRailBuiltinMechTool(t.id)), false, entry.protoId + ' 不进 TOOLS');
  }
});

test('通道组 8 个图标形状照效果图：线框全部 14×14 同色同线宽', () => {
  const icons = slice(PANELS, 'const OPENING_ICON_SVG = {', '};');
  // 通道 = 两道平行竖条（两道墙）
  assert.match(icons, /corridor: '[^']*<rect x="2" y="2" width="4\.5" height="12"[^']*<rect x="9\.5" y="2" width="4\.5" height="12"/, '通道 = 两道平行竖条');
  // 窄檐 = L 形折角
  assert.match(icons, /ledge: '[^']*<path d="M 4\.5 2\.5 V 11\.5 H 13\.5"/, '窄檐 = L 形折角');
  // 桥梁 = 一块横桥面 + 上面两根立柱
  assert.match(icons, /bridge: '[^']*<rect x="1\.8" y="8\.8"[^']*<line x1="4\.4"[^']*<line x1="11\.6"/, '桥梁 = 横桥面 + 两根立柱');
  // 断桥 = 两根立柱 + 中间断开（左右两片，中间没有连线）
  assert.match(icons, /brokenbridge: '[^']*<line x1="4" y1="3\.6"[^']*M 2 12\.8 V 10\.2 H 6 V 12\.8[^']*<line x1="12" y1="3\.6"[^']*M 10 12\.8 V 10\.2 H 14 V 12\.8/, '断桥 = 两根立柱 + 中间断开');
  // 移动平台 = 一块平台 + 上方左右两个箭头
  assert.match(icons, /'mech-builtin:mech\.movingplatform01': '[^']*<path d="M 2\.4 5\.8 H 7 M 4\.4 3\.8 L 2\.4 5\.8 L 4\.4 7\.8"[^']*<path d="M 8\.8 5\.8 H 13\.6 M 11\.6 3\.8 L 13\.6 5\.8 L 11\.6 7\.8"[^']*<rect x="2" y="9\.8" width="12" height="3\.6"/, '移动平台 = 平台 + 左右两个箭头');
  // 电梯 = 一个方框 + 框内上下两个箭头
  assert.match(icons, /'mech-builtin:mech\.stepelevator01': '[^']*<rect x="2" y="2" width="12" height="12" rx="1\.4"[^']*M 5\.8 11 V 5\.2[^']*4 7 L 5\.8 5\.2 L 7\.6 7[^']*M 10\.2 5 V 10\.8[^']*8\.4 9 L 10\.2 10\.8 L 12 9/, '电梯 = 方框 + 框内上下箭头');
  // 攀爬 = 一架梯子（两竖 + 三横档）
  assert.match(icons, /'mech-builtin:mech\.climb01': '[^']*<line x1="4\.8" y1="1\.8" x2="4\.8" y2="14\.2"[^']*<line x1="11\.2" y1="1\.8" x2="11\.2" y2="14\.2"[^']*<line x1="4\.8" y1="5" x2="11\.2" y2="5"[^']*<line x1="4\.8" y1="8" x2="11\.2" y2="8"[^']*<line x1="4\.8" y1="11" x2="11\.2" y2="11"/, '攀爬 = 梯子（两竖 + 三横档）');
  // 传送点 = 一个方框 + 框内一个圆
  assert.match(icons, /'mech-builtin:mech\.teleport01': '[^']*<rect x="2" y="2" width="12" height="12" rx="1\.4"[^']*<circle cx="8" cy="8" r="3\.2"/, '传送点 = 方框 + 框内一个圆');
  // 8 个都和门窗组同款：viewBox 16、svg 渲染 14×14、琥珀色走同一个 class。
  const svgTags = [...icons.matchAll(/<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1\.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">/g)];
  assert.equal(svgTags.length, 12, '图标表里共 12 个同款 SVG（门窗 4 + 通道 8）');
});

// ---------------------------------------------------------------- 判据 3：四个机关各放一处

test('点内置机关按钮 → 画布点一下：移动平台 / 电梯 / 攀爬 / 传送点各放一处，字段正确', async () => {
  const { project, doc } = newLevelProject();
  const state = protoLib.projectState({ projectDir: project, libraryDir: '' });
  assert.equal(state.ok, true);
  const env = harnessEnv(doc, state);
  const create = mechanismHarness(env);
  const EXPECT = [
    { tool: 'mech-builtin:mech.movingplatform01', needName: '机关_移动平台01', copyId: 'BI02', initialState: 'start' },
    { tool: 'mech-builtin:mech.stepelevator01', needName: '机关_踏步电梯01', copyId: 'BI03', initialState: 'bottom' },
    { tool: 'mech-builtin:mech.climb01', needName: '机关_攀爬01', copyId: 'BI04', initialState: 'ready' },
    { tool: 'mech-builtin:mech.teleport01', needName: '机关_传送点01', copyId: 'BI05', initialState: 'ready' },
  ];
  const needs = protoBlock(doc).needs;
  for (const [i, e] of EXPECT.entries()) {
    assert.equal(isRailBuiltinMechTool(e.tool), true);
    assert.equal(railBuiltinMechById(e.tool).needName, e.needName, '按钮绑的原型设计卡名');
    const x = i * 4;
    const ok = await create({ tool: e.tool, click: true, x0: x, y0: 2, x1: x, y1: 2 });
    assert.equal(ok, true, e.needName + ' 要能放下去');
  }
  const placements = protoBlock(doc).placements;
  assert.equal(placements.length, 4, '四个机关各落一处');
  for (const [i, e] of EXPECT.entries()) {
    const need = needs.find((n) => n.name === e.needName);
    const copy = state.copies.find((c) => c.id === e.copyId);
    const p = placements[i];
    assert.ok(need && copy, e.needName + ' 的设计卡与工程副本都在');
    assert.equal(isMechanismKind(need.kind), true, e.needName + ' 的设计卡是机关类');
    assert.equal(p.needId, need.id, e.needName + ' 绑到本关那张设计卡');
    assert.equal(p.copyId, e.copyId, e.needName + ' 绑本工程副本');
    assert.equal(p.copyId, need.copyId);
    assert.equal(p.yaw, 0, e.needName + ' 默认朝向 yaw = 0');
    assert.equal(p.partId, '', e.needName + ' 不绑定通道 / 部件（partId 留空）');
    assert.equal(p.partId === '' && !p.hostId, true, '落点不挂墙、不挂通道');
    assert.equal(p.initialState, defaultInitialState(copy), e.needName + ' 初始状态 = 副本默认值');
    assert.equal(p.initialState, e.initialState, e.needName + ' 的内置默认状态');
    assert.deepEqual(p.params, defaultMechanismParams(copy), e.needName + ' 参数 = 副本默认值');
    assert.ok(Object.keys(p.params).length > 0, e.needName + ' 默认参数按副本 paramSpecs 带上');
    assert.deepEqual(p.pos, [i * 4, 2, 2.5], e.needName + ' 落在点哪儿就是哪儿（z 按现有取法）');
  }
  assert.equal(env.toasts.filter((t) => t.tone === 'ok').length, 4, '每处都报绿字成功');
  assert.ok(env.toasts.every((t) => t.tone === 'ok' && /^已放一处机关 PP0\d/.test(t.message)));
});

// ---------------------------------------------------------------- 判据 4：缺卡 / 缺副本不落半成品

test('缺设计卡 / 卡不是机关类 / 卡没领副本 / 缺工程副本：红字说清原因，关卡数据一个字节不动', async () => {
  const REASON = [
    {
      name: '缺设计卡',
      mutate: (doc) => { doc.prototypes.needs = doc.prototypes.needs.filter((n) => n.name !== '机关_移动平台01'); },
      expect: /本关还没有「移动平台」的机关设计卡（机关_移动平台01）/,
    },
    {
      name: '卡不是机关类',
      mutate: (doc) => {
        const n = doc.prototypes.needs.find((x) => x.name === '机关_移动平台01');
        n.kind = 'ability';
      },
      expect: /不是机关类/,
    },
    {
      name: '卡没领副本',
      mutate: (doc) => {
        const n = doc.prototypes.needs.find((x) => x.name === '机关_移动平台01');
        n.copyId = '';
      },
      expect: /还没领本工程副本/,
    },
    {
      name: '缺工程副本',
      mutate: () => {},
      dropCopies: true,
      expect: /找不到这个机关的本工程副本（工程原型数据里没有副本 BI02）/,
    },
  ];
  for (const c of REASON) {
    const { project, doc } = newLevelProject();
    const state = protoLib.projectState({ projectDir: project, libraryDir: '' });
    c.mutate(doc);
    if (c.dropCopies) state.copies = [];
    const env = harnessEnv(doc, state);
    const create = mechanismHarness(env);
    const before = JSON.stringify(doc);
    const ok = await create({ tool: 'mech-builtin:mech.movingplatform01', click: true, x0: 1, y0: 1, x1: 1, y1: 1 });
    assert.equal(ok, false, c.name + '：不落点');
    assert.equal(JSON.stringify(doc), before, c.name + '：关卡数据一个字节不动');
    assert.equal(protoBlock(doc).placements.length, 0, c.name + '：不落半成品落点');
    assert.equal(env.toasts.length, 1, c.name + '：只有一条提示');
    assert.equal(env.toasts[0].tone, 'bad', c.name + '：是红字提示');
    assert.match(env.toasts[0].message, c.expect, c.name + '：说清原因');
  }
});

// ---------------------------------------------------------------- 按钮接入（武装 / 画布分发）

test('内置机关按钮接入：setTool / 失败提示 / 画布分发都认 mech-builtin:，且不是几何工具', () => {
  assert.match(MAIN, /const wantedBuiltin = isRailBuiltinMechTool\(id\) \? railBuiltinMechById\(id\) : null;/, 'setTool 认 mech-builtin:');
  assert.match(MAIN, /\(wantedBuiltin && builtinNeed\) \? \('mech-builtin:' \+ wantedBuiltin\.protoId\)/, '武装成 mech-builtin:<原型 id>');
  assert.match(MAIN, /function builtinMechNeedOf\(doc, entry\)/, '按卡名找本关机关设计卡');
  assert.match(MAIN, /if \(isRailBuiltinMechTool\(id\)\) \{[\s\S]{0,600}本关还没有「\$\{entry\.label\}」的机关设计卡/, '武装失败说清原因');
  assert.match(MAIN, /isRailBuiltinMechTool\(payload\.tool\)\) return createMechanismFromCanvas\(payload\)/, '画布分发到机关落点流程');
  assert.match(MAIN, /const isMechTool = String\(state\.tool \|\| ''\)\.startsWith\('mech:'\) \|\| isRailBuiltinMechTool\(state\.tool\);/, '2D / 3D 武装同步');
  assert.match(PANELS, /function railActiveParts[\s\S]{0,1200}isBuiltinMechTool/, '「正在放」认内置机关按钮');
});

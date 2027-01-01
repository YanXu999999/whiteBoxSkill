// 白盒视口放机关：引入覆盖（用了但没引入 → ReferenceError）+ 点击落位不抛未定义引用。
// 背景：main.js 从 shared/prototypes.js 引入时漏了 addProtoPlacement，createMechanismFromCanvas 调用它直接抛
// ReferenceError，被吞成「点画布没反应」的静默失败（2026-12-31 修）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  addProtoNeed, protoBlock, isMechanismKind, addProtoPlacement, defaultInitialState, defaultMechanismParams,
} from '../src/shared/prototypes.js';

const WORKBENCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RENDERER_DIR = path.join(WORKBENCH, 'src', 'renderer');
const SHARED_DIR = path.join(WORKBENCH, 'src', 'shared');
const PROTOTYPES_FILE = path.join(SHARED_DIR, 'prototypes.js');
const MAIN_SRC = fs.readFileSync(path.join(RENDERER_DIR, 'main.js'), 'utf8');

/** 去注释 / 去字符串：只留代码骨架，避免文案 / 注释里的同名文字算成「用到」。 */
function strip(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

/** shared/prototypes.js 导出的符号名。 */
function exportsOf(file) {
  const src = fs.readFileSync(file, 'utf8');
  return [...src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_$]+)/g)].map((m) => m[1]);
}

/** 某个 renderer 文件从 target 文件（相对路径解析后一致）引入的本地名字 + 是否 \* as 整体引入。 */
function importsFrom(file, target) {
  const src = fs.readFileSync(file, 'utf8');
  const local = new Set();
  let star = false; let touches = false;
  for (const m of src.matchAll(/import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
    const spec = m[2];
    if (!spec.startsWith('.')) continue;
    if (path.resolve(path.dirname(file), spec) !== target) continue;
    touches = true;
    const clause = m[1];
    const brace = clause.match(/\{([\s\S]*)\}/);
    if (brace) {
      for (const part of brace[1].split(',')) {
        const t = part.trim();
        if (!t) continue;
        const asM = t.match(/^([A-Za-z0-9_$]+)\s+as\s+([A-Za-z0-9_$]+)$/);
        local.add(asM ? asM[2] : t);
      }
    }
    if (/\*\s+as\s+/.test(clause)) star = true;
  }
  return { local, star, touches };
}

test('renderer 文件从 shared/prototypes.js 引入的符号要覆盖它实际用到的全部导出（用了但没引入 → ReferenceError）', () => {
  const exported = exportsOf(PROTOTYPES_FILE);
  assert.ok(exported.includes('addProtoPlacement'), '共享模块必须先导出 addProtoPlacement');
  const files = fs.readdirSync(RENDERER_DIR).filter((n) => n.endsWith('.js') && n !== 'bundle.js');
  let checked = 0;
  for (const name of files) {
    const file = path.join(RENDERER_DIR, name);
    const { local, star, touches } = importsFrom(file, PROTOTYPES_FILE);
    if (!touches && !star) continue;
    assert.equal(star, false, name + ' 不许用 import * 整体引入原型模块：写了才查得出漏引入');
    checked += 1;
    const body = strip(fs.readFileSync(file, 'utf8').replace(/import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?/g, ' '));
    const used = exported.filter((ex) => new RegExp('\\b' + ex + '\\b').test(body));
    const missing = used.filter((ex) => !local.has(ex));
    assert.deepEqual(missing, [], name + ' 从 shared/prototypes.js 漏引入：' + missing.join('、') + '（用了但没引入，运行时抛 ReferenceError）');
    assert.ok(used.length > 0, name + ' 引入了原型模块却一个符号都没用到？');
  }
  assert.ok(checked >= 2, '至少 main.js / prototype-ui.js 要查过');
});

/** 截 main.js 一段源码：从 from 起、到 to 前为止。 */
function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

const COPY = {
  id: 'PC001', kind: 'basic', name: '机关_门01',
  local: {
    name: '机关_门01', kind: 'basic', actorClass: '/Game/WB/BP_Door.BP_Door_C',
    states: [{ value: 'closed', label: '关' }, { value: 'open', label: '开' }], defaultState: 'closed',
    paramSpecs: [{ key: 'openTime', name: '开门时长', unit: 's', default: 2, min: 0.5, max: 10 }],
  },
};

function levelWithDoor() {
  const doc = {
    schema: 'level-whitebox/1', meta: { levelId: 'T1' },
    areas: [{ id: 'A1', name: '门厅', aabb: [0, 0, 0, 20, 20, 3] }],
    birdseye: { shapes: [], tools: [], markers: [] }, prototypes: { needs: [], placements: [] },
  };
  const need = addProtoNeed(doc, { kind: 'basic', name: '机关_门01' }).need;
  doc.prototypes.needs[0].copyId = 'PC001';
  return doc;
}

/** 把 createMechanismFromCanvas 原样装进一个受控作用域跑（shared/prototypes.js 用真的，其余给桩）。 */
function mechanismHarness(env) {
  const src = slice(MAIN_SRC, 'async function createMechanismFromCanvas(payload) {', '// ---------- 体验页 · 引导');
  const factory = new Function(
    'state', 'toast', 'protoBlock', 'isMechanismKind', 'addProtoPlacement',
    'defaultInitialState', 'defaultMechanismParams', 'resolveCreateArea', 'placementLevelIndex',
    'walkableTopFor', 'snapshot', 'commitEdit', 'renderAll', 'disarmTool', 'refreshProtoState',
    src + '\nreturn createMechanismFromCanvas;',
  );
  return factory(
    env.state, env.toast, protoBlock, isMechanismKind, addProtoPlacement,
    defaultInitialState, defaultMechanismParams, env.resolveCreateArea, env.placementLevelIndex,
    env.walkableTopFor, env.snapshot, env.commitEdit, env.renderAll, env.disarmTool, env.refreshProtoState,
  );
}

function envWith(doc, protoState, extras = {}) {
  const toasts = [];
  const env = {
    toasts,
    state: {
      doc, model: { id: 'm' }, tool: 'mech:PN01', dirty: false, history: [], protoState, protoStateError: '',
    },
    toast: (message, tone) => toasts.push({ message, tone }),
    resolveCreateArea: () => doc.areas[0],
    placementLevelIndex: () => 0,
    walkableTopFor: () => 0,
    snapshot: () => { env.state.history.push('snap'); },
    commitEdit: () => {},
    renderAll: () => {},
    disarmTool: () => { const had = Boolean(env.state.tool); env.state.tool = ''; return had; },
    refreshProtoState: async () => { env.refreshed = (env.refreshed || 0) + 1; return false; },
  };
  return Object.assign(env, extras);
}

test('视口点击创建机关：不抛未定义引用，落一处机关、自动退出武装、保留「已放一处机关」绿字', async () => {
  const doc = levelWithDoor();
  const env = envWith(doc, { ok: true, projectDir: 'P', copies: [COPY] });
  const create = mechanismHarness(env);
  const ok = await create({ tool: 'mech:PN01', click: true, x0: 5, y0: 6, x1: 5, y1: 6 });
  assert.equal(ok, true);
  assert.equal(protoBlock(doc).placements.length, 1, '关卡里要真落一处机关');
  assert.equal(protoBlock(doc).placements[0].copyId, 'PC001');
  assert.equal(protoBlock(doc).placements[0].initialState, 'closed', '初始状态取副本默认值');
  assert.equal(env.state.tool, '', '放下一处后自动退出武装');
  const okToast = env.toasts.get ? env.toasts.get(0) : env.toasts[0];
  assert.match(okToast.message, /^已放一处机关 PP01（机关_门01）· 初始状态在「本关摆放」里选 · 已退出创建$/);
  assert.equal(okToast.tone, 'ok');
  assert.equal(env.state.dirty, true);
});

test('视口点击创建机关：缺副本先自动重试一次刷新；仍缺 → 红字说明原因，不静默', async () => {
  const doc = levelWithDoor();
  // 第一次拿状态时副本没读到（旧状态 / 读失败被保留）；重试刷新后读到
  const env = envWith(doc, { ok: true, projectDir: 'P', copies: [] });
  env.refreshProtoState = async () => {
    env.refreshed = (env.refreshed || 0) + 1;
    env.state.protoState = { ok: true, projectDir: 'P', copies: [COPY] };
    return true;
  };
  const create = mechanismHarness(env);
  const ok = await create({ tool: 'mech:PN01', click: true, x0: 5, y0: 6, x1: 5, y1: 6 });
  assert.equal(ok, true, '重试刷新读到副本后要能放下去');
  assert.equal(env.refreshed, 1, '缺副本只自动重试一次刷新');
  assert.equal(protoBlock(doc).placements.length, 1);

  // 重试后仍然缺：必须红字说清原因，不许静默
  const doc2 = levelWithDoor();
  const env2 = envWith(doc2, { ok: true, projectDir: 'P', copies: [] });
  env2.state.protoStateError = '工程原型.json 里读不到任何本工程副本（文件被改坏或挪走？）';
  const create2 = mechanismHarness(env2);
  const ok2 = await create2({ tool: 'mech:PN01', click: true, x0: 5, y0: 6, x1: 5, y1: 6 });
  assert.equal(ok2, false);
  assert.equal(protoBlock(doc2).placements.length, 0, '放不下去时关卡数据不许变');
  assert.equal(env2.toasts.length, 1);
  assert.equal(env2.toasts[0].tone, 'bad', '必须是红字');
  assert.match(env2.toasts[0].message, /找不到这个机关的本工程副本/);
  assert.match(env2.toasts[0].message, /原型库状态读取失败：工程原型\.json 里读不到任何本工程副本/);
  assert.equal(env2.refreshed, 1, '缺副本先重试刷新过一次');
});

test('建件入口兜底：createToolFromCanvas 包 try/catch，异常走现有红字 toast；机关分支不静默早退', () => {
  assert.ok(/function createToolFromCanvas\(payload\) \{\s*\n\s*try \{\s*\n\s*return createToolFromCanvasInner\(payload\);\s*\n\s*\} catch \(error\) \{/.test(MAIN_SRC),
    'createToolFromCanvas 要包 try/catch 兜住未定义引用这类异常');
  assert.ok(MAIN_SRC.includes('function createToolFromCanvasInner(payload) {'), '原来的建件分支体改名成 createToolFromCanvasInner');
  const inner = slice(MAIN_SRC, 'function createToolFromCanvas(payload) {', '// ---------- 打开 / 保存 / 校验 ----------');
  assert.ok(/if \(!state\.model \|\| !state\.doc \|\| !payload \|\| !payload\.tool\) \{ toast\([^\n]+, 'bad'\); return false; \}/.test(inner), '入口早退要给红字');
  assert.ok(/if \(!def\) \{ toast\([^\n]+, 'bad'\); return false; \}/.test(inner), '不认识的工具早退要给红字');
  const mech = slice(MAIN_SRC, 'async function createMechanismFromCanvas(payload) {', '// ---------- 体验页 · 引导');
  assert.ok(/\} catch \(error\) \{\s*\n\s*toast\(/.test(mech), '机关落点异常要红字兜底');
  assert.ok(!/if \(!Number\.isFinite\(cx\) \|\| !Number\.isFinite\(cy\)\) return false;/.test(mech), '坐标不对不许静默早退');
});

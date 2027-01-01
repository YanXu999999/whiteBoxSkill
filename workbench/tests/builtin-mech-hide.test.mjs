// 批次③b-2（2027-01-01 用户确认）：内置 5 个机关不再出现在左栏「内容 → 机关」小节与原型库页
// （母版原型库 + 本工程副本）；「本关摆放」照旧列出来（内置机关的落点仍要看得见名字、改朝向、查看、移除、记实测通过）。
// 只影响显示：调用前后 doc / data 的 JSON.stringify 完全相等。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BUILTIN_MECH_PROTO_IDS, BUILTIN_MECH_NEED_NAMES,
  isBuiltinMechProtoId, isBuiltinMechNeedName, isBuiltinMechCopy,
} from '../src/shared/builtin-mech-ids.js';
import { buildModel } from '../src/shared/model.js';
import { terrainContentHtml } from '../src/renderer/panels.js';
import { initPrototypeUI } from '../src/renderer/prototype-ui.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

const IDS = ['mech.door01', 'mech.movingplatform01', 'mech.stepelevator01', 'mech.climb01', 'mech.teleport01'];
const NAMES = ['机关_门01', '机关_移动平台01', '机关_踏步电梯01', '机关_攀爬01', '机关_传送点01'];
const BI = ['BI01', 'BI02', 'BI03', 'BI04', 'BI05'];

// ------------------------------------------------------------------ 1. 纯数据 + 纯函数

test('builtin-mech-ids：5 个内置原型 id 与 5 个卡名，精确匹配、坏值不崩返回 false', () => {
  assert.deepEqual([...BUILTIN_MECH_PROTO_IDS], IDS);
  assert.deepEqual([...BUILTIN_MECH_NEED_NAMES], NAMES);
  assert.equal(Object.isFrozen(BUILTIN_MECH_PROTO_IDS), true, '导出常量不许被改');
  assert.equal(Object.isFrozen(BUILTIN_MECH_NEED_NAMES), true);

  for (const id of IDS) assert.equal(isBuiltinMechProtoId(id), true, id + ' 是内置原型 id');
  for (let i = 0; i < IDS.length; i += 1) {
    assert.equal(isBuiltinMechProtoId(IDS[i]), true);
    assert.equal(isBuiltinMechProtoId(NAMES[i]), false, '卡名不算原型 id');
    assert.equal(isBuiltinMechNeedName(NAMES[i]), true, NAMES[i] + ' 是内置机关卡名');
    assert.equal(isBuiltinMechNeedName(IDS[i]), false, '原型 id 不算卡名');
  }
  // 精确匹配：大小写 / 前后空格 / 前缀都不算
  for (const weird of ['mech.door01 ', ' mech.door01', 'MECH.DOOR01', 'mech.door01x', 'mech.door0', 'mech.door001']) {
    assert.equal(isBuiltinMechProtoId(weird), false, weird + ' 不该算内置原型 id');
  }
  for (const weird of ['机关_门01 ', '机关_门010', '机关_门', '机关_门1']) {
    assert.equal(isBuiltinMechNeedName(weird), false, weird + ' 不该算内置机关卡名');
  }
  // 坏值：不崩、返回 false
  for (const bad of [null, undefined, '', 0, 1, 123, {}, [], ['mech.door01'], { id: 'mech.door01' }, true, () => {}]) {
    assert.equal(isBuiltinMechProtoId(bad), false, '坏值不是内置原型 id：' + String(bad));
    assert.equal(isBuiltinMechNeedName(bad), false, '坏值不是内置机关卡名：' + String(bad));
  }

  assert.equal(isBuiltinMechCopy({ source: { id: 'mech.door01', version: 1 } }), true);
  assert.equal(isBuiltinMechCopy({ source: { id: 'mech.teleport01' } }), true);
  assert.equal(isBuiltinMechCopy({ source: { id: 'mech.custom01', version: 1 } }), false);
  for (const bad of [null, undefined, '', 'mech.door01', 0, [], {}, { source: null }, { source: {} },
    { source: { id: 'mech.door01' } }, { source: 'mech.door01' }, { id: 'mech.door01' }]) {
    const expect = Boolean(bad && typeof bad === 'object' && bad.source && typeof bad.source === 'object'
      && bad.source.id === 'mech.door01');
    assert.equal(isBuiltinMechCopy(bad), expect, '缺 source / 坏副本不崩：' + JSON.stringify(bad));
  }
  assert.equal(isBuiltinMechCopy({ source: null }), false, '缺 source 的副本不算内置');
  assert.equal(isBuiltinMechCopy({}), false, '缺 source 的副本不算内置');
});

// ------------------------------------------------------------------ 2. 左栏「内容 → 机关」小节

function levelDoc(needs, placements = []) {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'T1', name: '隐藏内置机关测试', version: 1 },
    areas: [],
    legend: {},
    birdseye: { shapes: [], markers: [], tools: [] },
    prototypes: { needs, placements },
  };
}
const need = (id, name, kind = 'basic', copyId = '') => ({ id, name, kind, copyId, design: {} });
const mechNeed = (i) => need('PN0' + (i + 1), NAMES[i], 'basic', BI[i]);

/** 真实左栏渲染：terrainContentHtml(railTab: 'content') 走的就是 contentTabHtml。 */
function contentRail(doc, tool = '') {
  return terrainContentHtml({
    railTab: 'content', doc, model: buildModel(doc), tool,
    overlay: { state: 'off', on: false, floor: 1, layerRows: [] },
  });
}
const CAT_COUNT = (html) => (html.match(/class="terrain-cat/g) || []).length;
const MECH_TITLE = '<div class="tool-sub">机关<span>已加入本关 · 点一下放</span></div>';
const mechToolIds = (html) => [...html.matchAll(/data-tool="(mech:[^"]+)"/g)].map((m) => m[1]);

test('内容 → 机关：关卡里只有内置 5 张卡 → 整个小节不出现（没有标题、没有提示、没有 mech: 按钮）', () => {
  const doc = levelDoc([0, 1, 2, 3, 4].map(mechNeed));
  const html = contentRail(doc);
  assert.equal(html.includes('机关<span>'), false, '连「机关」小节标题都不出');
  assert.equal(html.includes(MECH_TITLE), false);
  assert.equal(html.includes('还没有可摆的机关'), false, '也不出「还没有可摆的机关」提示');
  assert.equal(html.includes('基础机关'), false);
  assert.equal(html.includes('玩法机关'), false);
  assert.deepEqual(mechToolIds(html), [], '一个 mech: 按钮都没有');
  for (const name of NAMES) assert.equal(html.includes(name), false, name + ' 不该出现在左栏');
  assert.equal(CAT_COUNT(html), 2, '只剩「内容」「概念图」两个组');
  assert.ok(html.includes('data-tool="marker:spawn"'), '「内容」组本身还在');
  assert.ok(html.includes('class="terrain-cat concept-cat"'), '「概念图」组本身还在');
});

test('内容 → 机关：内置 5 张 + 自定义基础机关 + 自定义玩法机关 → 小节出现，只列自定义的，内置 5 个卡名一个都不出现', () => {
  const doc = levelDoc([
    ...[0, 1, 2, 3, 4].map(mechNeed),
    need('PN06', '机关_自定义01', 'basic', 'BI06'),
    need('PN07', '机关_自定义02', 'gameplay', 'BI07'),
  ]);
  const html = contentRail(doc);
  assert.equal(html.includes(MECH_TITLE), true, '小节照常出现');
  assert.deepEqual(mechToolIds(html), ['mech:PN06', 'mech:PN07'], '只列自定义机关');
  assert.equal(html.includes('机关_自定义01'), true);
  assert.equal(html.includes('机关_自定义02'), true);
  for (const name of NAMES) assert.equal(html.includes(name), false, name + ' 是内置机关卡名，不该出现在左栏');
  assert.equal(CAT_COUNT(html), 3, '「内容」「概念图」「机关」三个组');
  assert.ok(html.includes('>基础机关<'), '基础机关组标题还在');
  assert.ok(html.includes('>玩法机关<'), '玩法机关组标题还在');
  assert.ok(html.indexOf('>基础机关<') < html.indexOf('>玩法机关<'), '基础机关在上、玩法机关在下');
  assert.equal(html.includes('还没有加入本关的'), false, '两组都有卡，不出空组提示');
  // 按钮本身一个字都没改（class / data-action / data-tool / title）
  assert.ok(html.includes('<button class="tool-item act terrain-btn" type="button" data-action="tool" data-tool="mech:PN06" title="在画布上点一下放一处「机关_自定义01」——只摆放，不跑逻辑">'));
});

test('内容 → 机关：内置 5 张 + 只有自定义基础机关 → 空的玩法机关组照旧显示「还没有加入本关的玩法机关。」', () => {
  const doc = levelDoc([...[0, 1, 2, 3, 4].map(mechNeed), need('PN06', '机关_自定义01', 'basic', 'BI06')]);
  const html = contentRail(doc);
  assert.deepEqual(mechToolIds(html), ['mech:PN06']);
  assert.ok(html.includes('>基础机关<'));
  assert.ok(html.includes('>玩法机关<'));
  assert.ok(html.includes('<div class="panel-hint">还没有加入本关的玩法机关。</div>'), '空的那一组照旧给提示');
  assert.equal(html.includes('还没有加入本关的基础机关'), false, '基础机关组有卡，不该给空组提示');
});

test('内容 → 机关：只有自定义机关（没有内置）→ 照旧全列', () => {
  const doc = levelDoc([
    need('PN01', '机关_自定义01', 'basic', 'BI01'),
    need('PN02', '机关_自定义02', 'gameplay', 'BI02'),
    need('PN03', '机关_自定义03', 'gameplay', 'BI03'),
  ]);
  const html = contentRail(doc);
  assert.equal(html.includes(MECH_TITLE), true);
  assert.deepEqual(mechToolIds(html), ['mech:PN01', 'mech:PN02', 'mech:PN03']);
  for (const name of ['机关_自定义01', '机关_自定义02', '机关_自定义03']) assert.equal(html.includes(name), true);
  assert.equal(CAT_COUNT(html), 3);
});

test('内容 → 机关：一张机关卡都没有 → 小节整段不出现', () => {
  const html = contentRail(levelDoc([]));
  assert.equal(html.includes('机关<span>'), false, '没有卡时也不出小节标题');
  assert.equal(html.includes('还没有可摆的机关'), false);
  assert.deepEqual(mechToolIds(html), []);
  assert.equal(CAT_COUNT(html), 2);
});

test('内容 → 机关：卡片是内置机关但卡名被用户改过（机关_门01 → 大门）→ 这张卡仍然列出来（按卡名判定的兜底）', () => {
  const needs = [0, 1, 2, 3, 4].map(mechNeed);
  needs[0] = need('PN01', '大门', 'basic', 'BI01');
  const html = contentRail(levelDoc(needs));
  assert.equal(html.includes(MECH_TITLE), true, '有没藏住的卡，小节就要出来');
  assert.deepEqual(mechToolIds(html), ['mech:PN01'], '改过名的内置卡还能从「机关」小节点选');
  assert.equal(html.includes('>大门<') || html.includes('大门</span>'), true, '显示用户改过的卡名');
  for (const name of NAMES.slice(1)) assert.equal(html.includes(name), false, name + ' 其余 4 张内置卡仍然藏起来');
  assert.equal(html.includes('机关_门01'), false, '旧卡名已改，不该再有');
});

test('内容 → 机关：滤掉内置机关不影响「正在放」提示与其它切页', () => {
  const doc = levelDoc([0, 1, 2, 3, 4].map(mechNeed));
  const html = contentRail(doc, 'marker:spawn');
  assert.ok(html.includes('正在放：<b>标记 · 出生点</b>'));
  assert.equal(html.includes(MECH_TITLE), false, '武装别的工具时「机关」小节同样不出现');
  assert.equal(contentRail(doc).includes('data-tool="water:'), false, '水域仍不在内容切页');
});

// ------------------------------------------------------------------ 3. 原型库页（母版 + 本工程副本 + 本关摆放 + 预览）

if (!globalThis.document) globalThis.document = { createElement: () => null, body: { appendChild() {} } };

const ENTRY_FIELDS = { kind: 'basic', status: 'approved', version: 1, testLevel: 'L_T', measurements: [], params: [], parts: [], docText: '说明文档内容' };
const builtinEntries = (assetBase64 = 'Z2x0Zg==') => IDS.map((id, i) => ({ ...ENTRY_FIELDS, id, name: NAMES[i], assetBase64 }));
const builtinCopies = (assetBase64 = 'Z2x0Zg==') => IDS.map((id, i) => ({
  id: BI[i], name: NAMES[i], kind: 'basic', source: { id, version: 1 }, assetBase64, local: {},
}));
const customEntries = [
  { ...ENTRY_FIELDS, id: 'mech.custom01', name: '机关_自定义01', assetBase64: 'Q1VTVA==' },
  { ...ENTRY_FIELDS, id: 'mech.custom02', name: '机关_自定义02', kind: 'gameplay', status: 'candidate', version: 2, assetBase64: '' },
];
const customCopies = [{ id: 'BI06', name: '机关_自定义01', kind: 'basic', source: { id: 'mech.custom01', version: 1 }, assetBase64: 'Q1VTVA==', local: {} }];

/** 最小 DOM 壳：只够 prototype-ui 的 render() 跑出 HTML（列表滚动 / 预览宿主都当不存在）。 */
function domRoot() {
  return {
    id: '', className: '', innerHTML: '', listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
}
const noopApi = {
  prototypesDecide: async () => ({ ok: false }),
  prototypesImportCopy: async () => ({ ok: false }),
  prototypesSetLibraryPath: async () => ({ ok: false }),
  prototypesCreateLibrary: async () => ({ ok: false }),
  prototypesSwitchCopy: async () => ({ ok: false }),
};
/** 真 initPrototypeUI + 真 render()：只把 Document / 网络口换成壳。 */
function mountPrototypeUI(data, doc) {
  const root = domRoot();
  globalThis.document.createElement = () => root;
  globalThis.document.body = { appendChild() {} };
  const toasts = [];
  const ui = initPrototypeUI({
    api: { ...noopApi, prototypesState: async () => data },
    getProjectDir: () => 'P',
    getDoc: () => doc,
    editDoc: () => ({ ok: false, reason: '测试里不改数据' }),
    onState: (next) => ({ ok: Boolean(next) && next.ok !== false, error: '' }),
    toast: (message, tone) => toasts.push({ message, tone }),
  });
  return { ui, root, toasts };
}
function libData(entries, copies, updates = []) {
  return { ok: true, libraryDir: '', library: { ok: true, entries, sha: 'sha1' }, copies, updates };
}
/** 摆了一处内置机关（副本 BI01 · 机关_门01）。 */
const PLACEMENT = { id: 'PP01', copyId: 'BI01', needId: '', partId: '', pos: [1, 2, 0], yaw: 90, initialState: 'closed', params: {}, controls: [], tested: false };
const placedDoc = () => levelDoc([], [PLACEMENT]);
const sliceBetween = (text, from, to) => {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '渲染结果里找不到：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '渲染结果里找不到结尾：' + to);
  return text.slice(i, j);
};

test('原型库页：母版列表藏内置 5 个；「已入册 N · 待你验收 M」按过滤后的条数算', async () => {
  const data = libData([...builtinEntries(), ...customEntries], [...builtinCopies(), ...customCopies]);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open();
  const html = root.innerHTML;
  const master = sliceBetween(html, '<h3>母版原型库', '<section data-proto-copies>');
  for (const id of IDS) assert.equal(master.includes(id), false, id + ' 的母版条目不该出现在母版列表');
  for (const name of NAMES) assert.equal(master.includes(name), false, name + ' 的母版条目不该出现在母版列表');
  assert.equal(master.includes('mech.custom01'), true, '自定义机关照旧列出来');
  assert.equal(master.includes('mech.custom02'), true);
  // 7 条入册 / 2 条待验收 → 滤掉 5 条内置已入册后 = 已入册 1 · 待你验收 1
  assert.ok(master.includes('<span class="muted">已入册 1 · 待你验收 1</span>'), '计数 = 过滤后的实际条数（1 入册 + 1 待验收）');
  assert.equal(html.includes('已入册 6'), false, '不许把滤掉的 5 条还算进标题');
  assert.equal((master.match(/<article class="proto-card/g) || []).length, 2, '母版列表只剩 2 张卡');
});

test('原型库页：本工程副本藏内置 5 个副本，「N 项」按过滤后的条数；「本关摆放」的内置机关落点照旧在，显示副本名不是裸 copyId', async () => {
  const data = libData([...builtinEntries(), ...customEntries], [...builtinCopies(), ...customCopies]);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open();
  const html = root.innerHTML;
  const copies = sliceBetween(html, '<section data-proto-copies>', '</section>');
  for (const id of IDS) assert.equal(copies.includes(id), false, id + ' 的原型副本不该出现在本工程副本');
  for (const bi of BI) assert.equal(copies.includes(bi), false, bi + ' 是内置机关副本，不该出现在本工程副本');
  assert.ok(copies.includes('<span class="muted">1 项</span>'), '「N 项」= 过滤后的 1 项');
  assert.equal(copies.includes('6 项'), false, '不许把滤掉的 5 项还算进去');
  assert.equal((copies.match(/<article class="proto-card/g) || []).length, 1, '本工程副本列表只剩 1 张卡');
  assert.equal(copies.includes('机关_自定义01'), true, '自定义机关的副本照旧列出来');

  // 本关摆放：落点还在，名字走完整 data.copies 查出来的副本名（不是裸 copyId）
  const placements = sliceBetween(html, 'class="proto-placements"', '</aside>');
  assert.ok(placements.includes('data-proto-placement="PP01"'), '内置机关的落点仍然列出来');
  assert.ok(placements.includes('机关_门01'), '落点显示副本名');
  assert.equal(placements.includes('>BI01<'), false, '不许退化成裸 copyId');
  assert.equal(placements.includes('PP01</b> 机关_门01'), true, '落点行 = 编号 + 副本名');
  // 摆放 / 移除 / 改朝向 / 查看 / 记实测通过的按钮一个都不少
  for (const act of ['update-placement-yaw', 'select', 'focus-placement', 'remove-placement', 'toggle-tested']) {
    assert.ok(placements.includes('data-proto-action="' + act + '"'), '落点仍然有 ' + act + ' 按钮');
  }
  assert.ok(placements.includes('data-key="P:PP01"'), '「查看」按钮仍然指向 P:PP01');
  assert.ok(html.includes('<span class="muted">1 处</span>'), '「本关摆放」处数不受隐藏影响');
});

test('原型库页：预览选中被隐藏的母版条目 / 副本 → 不崩、不把内置机关漏出来（退回占位或可见项）', async () => {
  // 预览：隐藏母版条目被选中 → 退到看得见的项（本工程副本 BI06），预览标题不会是内置机关
  const data = libData([...builtinEntries(), ...customEntries], [...builtinCopies(), ...customCopies]);
  const a = mountPrototypeUI(data, placedDoc());
  await a.ui.open('L:mech.door01@v1');
  assert.ok(a.root.innerHTML.includes('<h3 id="protoPreviewTitle">机关_自定义01</h3>'), '隐藏条目不参与预览，退到看得见的项');
  assert.equal(a.root.innerHTML.includes('机关_门01 v1'), false, '内置母版条目的名字不许当预览标题');
  // 隐藏副本被选中同样不漏
  const b = mountPrototypeUI(data, placedDoc());
  await b.ui.open('C:BI03');
  assert.ok(b.root.innerHTML.includes('<h3 id="protoPreviewTitle">机关_自定义01</h3>'), '隐藏副本不参与预览');
  assert.equal(b.root.innerHTML.includes('v1</h3>'), false, '预览标题不是内置机关');

  // 一张可见模型都没有（自定义项没带模型）→ 退回「三维查看」占位，不崩不报错
  const bare = libData([...builtinEntries(''), ...customEntries.map((e) => ({ ...e, assetBase64: '' }))],
    [...builtinCopies(''), ...customCopies.map((c) => ({ ...c, assetBase64: '' }))]);
  const c = mountPrototypeUI(bare, placedDoc());
  await c.ui.open('L:mech.teleport01@v1');
  assert.ok(c.root.innerHTML.includes('<h3 id="protoPreviewTitle">三维查看</h3>'), '退回「三维查看」占位');
  assert.ok(c.root.innerHTML.includes('选一个模型后在这里查看；拖动旋转视角，滚轮缩放。'), '预览宿主是占位文案');
});

test('原型库页：P: 的「查看」照旧能看——用完整的 data.copies 查副本名（内置机关的落点照旧能查看）', async () => {
  const data = libData([...builtinEntries(), ...customEntries], [...builtinCopies(), ...customCopies]);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open('P:PP01');
  assert.ok(root.innerHTML.includes('<h3 id="protoPreviewTitle">摆放 PP01 · 机关_门01</h3>'), 'P: 仍能查到内置机关副本名');
});

test('原型库页：placementRows / placeForm 仍用完整 data.copies（源文件逐字没改）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'workbench/src/renderer/prototype-ui.js'), 'utf8');
  assert.ok(src.includes('const c = (data.copies || []).find((x) => x.id === p.copyId);'), 'placementRows 的副本查找没被改');
  assert.ok(src.includes('const copies = (data.copies || []).filter((c) => c && c.kind !== \'ability\' && !c.preserved);'), 'placeForm 的副本清单没被改');
  assert.ok(src.includes('const c = p ? (d.copies || []).find((x) => x.id === p.copyId) : null;'), 'P: 预览的副本查找没被改');
});

// ------------------------------------------------------------------ 4. 隐藏不改数据

test('隐藏不改数据：contentTabHtml 调用前后 doc 的 JSON.stringify 完全相等', () => {
  const doc = levelDoc([...[0, 1, 2, 3, 4].map(mechNeed), need('PN06', '机关_自定义01', 'basic', 'BI06')]);
  const before = JSON.stringify(doc);
  const html = contentRail(doc);
  const after = JSON.stringify(doc);
  assert.equal(after, before, '左栏渲染不许改关卡数据');
  assert.equal(JSON.parse(after).prototypes.needs.length, 6, '6 张机关卡一张都没被删');
  assert.equal(JSON.parse(after).prototypes.needs.filter((n) => NAMES.includes(n.name)).length, 5, '内置 5 张卡还在数据里，只是不显示');
  assert.equal(html.includes('机关_自定义01'), true);
});

test('隐藏不改数据：原型库 render 前后 data 的 JSON.stringify 完全相等', async () => {
  const data = libData([...builtinEntries(), ...customEntries], [...builtinCopies(), ...customCopies]);
  const doc = placedDoc();
  const dataBefore = JSON.stringify(data);
  const docBefore = JSON.stringify(doc);
  const { ui, root } = mountPrototypeUI(data, doc);
  await ui.open();
  await ui.open('P:PP01');
  await ui.open('L:mech.door01@v1');
  assert.equal(JSON.stringify(data), dataBefore, '原型库渲染不许改 data');
  assert.equal(JSON.stringify(doc), docBefore, '原型库渲染不许改关卡数据');
  assert.equal(JSON.parse(JSON.stringify(data)).library.entries.length, 7, '母版 7 条还在数据里，只是不显示 5 条');
  assert.equal(JSON.parse(JSON.stringify(data)).copies.length, 6, '副本 6 条还在数据里，只是不显示 5 条');
  assert.ok(root.innerHTML.length > 500, '确实渲染出页面');
});

// ------------------------------------------------------------------ 5. 空态文案说实话（批次③b-2 返修：只改文案，计数一个字不动）

const OLD_MASTER_EMPTY = '母版库还是空的。先有具体原型任务，再按六步登记和开发。';
const NEW_MASTER_EMPTY = '母版原型库里目前只有内置机关，它们不在这里列。内置机关随关卡白盒 skill 自带，不需要从母版库领取。';
const OLD_COPIES_EMPTY = '本工程还没有领取原型。只有你通过并已入册的母版版本才有“领到本工程”。';
const NEW_COPIES_EMPTY = '本工程已自动登记内置机关（门 / 移动平台 / 电梯 / 攀爬 / 传送点），它们不在这里列：改走左栏「通道」组的 4 个按钮与「门窗」组的可交互门摆放。';
const masterSection = (html) => sliceBetween(html, '<h3>母版原型库', '<section data-proto-copies>');
const copiesSection = (html) => sliceBetween(html, '<section data-proto-copies>', '</section>');

test('空态文案：母版库真的 0 条 → 仍说原文案，不出现新文案；「已入册 0 · 待你验收 0」不变', async () => {
  const data = libData([], []);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open();
  const html = root.innerHTML;
  const master = masterSection(html);
  assert.ok(master.includes(`<div class="muted">${OLD_MASTER_EMPTY}</div>`), '真空母版库照旧说原文案');
  assert.equal(html.includes(NEW_MASTER_EMPTY), false, '真空母版库不许出现新文案');
  assert.equal(master.includes('<span class="muted">已入册 0 · 待你验收 0</span>'), true, '计数照旧是 0 / 0');
  assert.equal((master.match(/<article class="proto-card/g) || []).length, 0, '一张母版卡都没有');
});

test('空态文案：母版库 ≥1 条但全被 ③b-2 隐藏（只有内置机关）→ 显示新文案，不出现旧文案；计数仍是 0 / 0', async () => {
  const data = libData([...builtinEntries()], []);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open();
  const html = root.innerHTML;
  const master = masterSection(html);
  assert.ok(master.includes(`<div class="muted">${NEW_MASTER_EMPTY}</div>`), '隐藏导致空 → 新文案');
  assert.equal(html.includes(OLD_MASTER_EMPTY), false, '隐藏导致空时不许再出现旧文案');
  assert.equal(master.includes('<span class="muted">已入册 0 · 待你验收 0</span>'), true, '5 条内置已入册仍按过滤后算 → 0 / 0');
  assert.equal(master.includes('已入册 5'), false, '不许把隐藏的 5 条算进标题');
  assert.equal((master.match(/<article class="proto-card/g) || []).length, 0, '母版列表仍然一张卡都不列');
  // 同一份渲染里，本工程副本确实是 0 个（copies 为空）→ 副本区仍说原文案
  const copies = copiesSection(html);
  assert.ok(copies.includes(OLD_COPIES_EMPTY), '副本真的 0 个 → 副本区照旧说原文案');
  assert.equal(html.includes(NEW_COPIES_EMPTY), false);
});

test('空态文案：工程副本真的 0 个 → 仍说原文案，不出现新文案；「0 项」不变', async () => {
  const data = libData([], []);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open();
  const html = root.innerHTML;
  const copies = copiesSection(html);
  assert.ok(copies.includes(`<div class="muted">${OLD_COPIES_EMPTY}</div>`), '真空工程照旧说原文案');
  assert.equal(html.includes(NEW_COPIES_EMPTY), false, '真空工程不许出现新文案');
  assert.equal(copies.includes('<span class="muted">0 项</span>'), true, '计数照旧是 0 项');
  assert.equal((copies.match(/<article class="proto-card/g) || []).length, 0, '一张副本卡都没有');
});

test('空态文案：工程副本 ≥1 个但全是内置 → 显示新文案，不出现旧文案；「0 项」不变', async () => {
  const data = libData([], [...builtinCopies()]);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open();
  const html = root.innerHTML;
  const copies = copiesSection(html);
  assert.ok(copies.includes(`<div class="muted">${NEW_COPIES_EMPTY}</div>`), '隐藏导致空 → 新文案');
  assert.equal(html.includes(OLD_COPIES_EMPTY), false, '隐藏导致空时不许再出现旧文案');
  assert.equal(copies.includes('<span class="muted">0 项</span>'), true, '5 个内置副本仍按过滤后算 → 0 项');
  assert.equal(copies.includes('5 项'), false, '不许把隐藏的 5 项算进标题');
  assert.equal((copies.match(/<article class="proto-card/g) || []).length, 0, '副本列表仍然一张卡都不列');
  // 同一份渲染里，母版库确实是 0 条（entries 为空）→ 母版区仍说原文案
  assert.ok(masterSection(html).includes(`<div class="muted">${OLD_MASTER_EMPTY}</div>`), '母版真的 0 条 → 母版区照旧说原文案');
  assert.equal(html.includes(NEW_MASTER_EMPTY), false);
});

test('空态文案：两区都被隐藏导致空 → 两句新文案同时出现、两句旧文案都不出现；计数都是 0', async () => {
  const data = libData([...builtinEntries()], [...builtinCopies()]);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open();
  const html = root.innerHTML;
  const master = masterSection(html);
  const copies = copiesSection(html);
  assert.ok(master.includes(`<div class="muted">${NEW_MASTER_EMPTY}</div>`));
  assert.ok(copies.includes(`<div class="muted">${NEW_COPIES_EMPTY}</div>`));
  assert.equal(html.includes(OLD_MASTER_EMPTY), false);
  assert.equal(html.includes(OLD_COPIES_EMPTY), false);
  assert.equal(master.includes('<span class="muted">已入册 0 · 待你验收 0</span>'), true);
  assert.equal(copies.includes('<span class="muted">0 项</span>'), true);
  assert.equal((html.match(/<article class="proto-card/g) || []).length, 0, '两区都没卡');
});

test('空态文案：有可见项时照旧列卡片，四句空态文案（两新两旧）一句都不出现', async () => {
  const data = libData([...builtinEntries(), ...customEntries], [...builtinCopies(), ...customCopies]);
  const { ui, root } = mountPrototypeUI(data, placedDoc());
  await ui.open();
  const html = root.innerHTML;
  const master = masterSection(html);
  const copies = copiesSection(html);
  for (const text of [OLD_MASTER_EMPTY, NEW_MASTER_EMPTY, OLD_COPIES_EMPTY, NEW_COPIES_EMPTY]) {
    assert.equal(html.includes(text), false, '有可见项时不该出现空态文案：' + text);
  }
  assert.equal((master.match(/<article class="proto-card/g) || []).length, 2, '母版列表 2 张自定义卡');
  assert.equal((copies.match(/<article class="proto-card/g) || []).length, 1, '本工程副本 1 张自定义卡');
  assert.equal(master.includes('<span class="muted">已入册 1 · 待你验收 1</span>'), true, '计数照旧按过滤后的条数');
  assert.equal(copies.includes('<span class="muted">1 项</span>'), true);
});

test('空态文案返修没改坏隐藏逻辑：两区都没漏内置机关；「本关摆放」与 P: 查看照旧；render 前后 data / doc 原样', async () => {
  const data = libData([...builtinEntries()], [...builtinCopies()]);
  const doc = placedDoc();
  const dataBefore = JSON.stringify(data);
  const docBefore = JSON.stringify(doc);
  const { ui, root } = mountPrototypeUI(data, doc);
  await ui.open();
  const html = root.innerHTML;
  const master = masterSection(html);
  const copies = copiesSection(html);
  // 母版区 / 副本区内，内置 id、内置卡名、BI01–BI05 命中数全为 0
  for (const id of IDS) {
    assert.equal((master.match(new RegExp(id.replace('.', '\\.'), 'g')) || []).length, 0, '母版区内置 id 命中数应为 0：' + id);
    assert.equal((copies.match(new RegExp(id.replace('.', '\\.'), 'g')) || []).length, 0, '副本区内置 id 命中数应为 0：' + id);
  }
  for (const name of NAMES) {
    assert.equal((master.match(new RegExp(name, 'g')) || []).length, 0, '母版区内置卡名命中数应为 0：' + name);
    assert.equal((copies.match(new RegExp(name, 'g')) || []).length, 0, '副本区内置卡名命中数应为 0：' + name);
  }
  for (const bi of BI) {
    assert.equal((master.match(new RegExp(bi, 'g')) || []).length, 0, '母版区 BI 命中数应为 0：' + bi);
    assert.equal((copies.match(new RegExp(bi, 'g')) || []).length, 0, '副本区 BI 命中数应为 0：' + bi);
  }
  // 本关摆放：内置机关的落点照旧在，显示副本名（不是裸 BI01），五个按钮齐全
  const placements = sliceBetween(html, 'class="proto-placements"', '</aside>');
  assert.equal(placements.includes('data-proto-placement="PP01"'), true, '内置机关的落点仍然列出来');
  assert.equal(placements.includes('机关_门01'), true, '落点显示副本名');
  assert.equal(placements.includes('>BI01<'), false, '不许退化成裸 copyId');
  assert.equal(placements.includes('PP01</b> 机关_门01'), true, '落点行 = 编号 + 副本名');
  for (const act of ['update-placement-yaw', 'select', 'focus-placement', 'remove-placement', 'toggle-tested']) {
    assert.equal((placements.match(new RegExp('data-proto-action="' + act + '"', 'g')) || []).length, 1, '落点仍然有且只有一个 ' + act + ' 按钮');
  }
  assert.equal(placements.includes('data-key="P:PP01"'), true, '「查看」按钮仍然指向 P:PP01');
  assert.equal(html.includes('<span class="muted">1 处</span>'), true, '「本关摆放」处数不受隐藏影响');
  // P: 的「查看」照旧能看（用完整 data.copies 查副本名）
  await ui.open('P:PP01');
  assert.equal(root.innerHTML.includes('<h3 id="protoPreviewTitle">摆放 PP01 · 机关_门01</h3>'), true, 'P: 仍能查到内置机关副本名');
  // 渲染前后 data / doc 原样
  assert.equal(JSON.stringify(data), dataBefore, '原型库渲染不许改 data');
  assert.equal(JSON.stringify(doc), docBefore, '原型库渲染不许改关卡数据');
  assert.equal(JSON.parse(JSON.stringify(data)).library.entries.length, 5, '母版 5 条还在数据里，只是不显示');
  assert.equal(JSON.parse(JSON.stringify(data)).copies.length, 5, '副本 5 条还在数据里，只是不显示');
});


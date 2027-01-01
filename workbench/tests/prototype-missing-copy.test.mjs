// 批次四（2027-01-01）：原型库「本关摆放」副本查不到时的兜底文案 + 删掉没人调的 chosenFromKey()。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { initPrototypeUI } from '../src/renderer/prototype-ui.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SRC = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'renderer', 'prototype-ui.js'), 'utf8');

if (!globalThis.document) globalThis.document = { createElement: () => null, body: { appendChild() {} } };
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
function mount(data, doc) {
  const root = domRoot();
  globalThis.document.createElement = () => root;
  globalThis.document.body = { appendChild() {} };
  const ui = initPrototypeUI({
    api: { ...noopApi, prototypesState: async () => data },
    getProjectDir: () => 'P',
    getDoc: () => doc,
    editDoc: () => ({ ok: false, reason: '测试里不改数据' }),
    onState: (next) => ({ ok: Boolean(next) && next.ok !== false, error: '' }),
    toast: () => {},
  });
  return { ui, root };
}
const copy = { id: 'BI06', name: '机关_自定义01', kind: 'basic', source: { id: 'mech.custom01', version: 1 }, assetBase64: 'Q1VTVA==', local: {} };
const doc = {
  schema: 'level-whitebox/1',
  meta: { levelId: 'T4', name: '批四兜底文案', version: 1 },
  areas: [],
  legend: {},
  birdseye: { shapes: [], markers: [], tools: [] },
  prototypes: {
    needs: [],
    placements: [
      { id: 'PP01', copyId: 'BI02', needId: '', partId: '', pos: [1, 2, 0], yaw: 90, initialState: 'closed', params: {}, controls: [], tested: false },
      { id: 'PP02', copyId: 'BI06', needId: '', partId: '', pos: [1, 2, 0], yaw: 90, initialState: 'closed', params: {}, controls: [], tested: false },
    ],
  },
};
const data = { ok: true, libraryDir: '', library: { ok: true, entries: [], sha: 'sha1' }, copies: [copy], updates: [] };

test('本关摆放：副本查不到 → 行内显示「副本 BI02（本工程里找不到这个副本了）」灰色小字；查得到的一字不变', async () => {
  const { ui, root } = mount(data, doc);
  await ui.open();
  const html = root.innerHTML;
  assert.ok(html.includes('<b>PP01</b> <span class="muted small">副本 BI02（本工程里找不到这个副本了）</span>'), '查不到副本要有兜底文案（灰色小字）');
  assert.ok(html.includes('<b>PP02</b> 机关_自定义01'), '查得到副本的行一个字不变');
  assert.equal(html.includes('>BI02<'), false, '不再只剩裸编号');
});

test('三维预览标题：副本查不到 → 「摆放 PP01 · 副本 BI02（本工程里找不到这个副本了）」；查得到的一字不变', async () => {
  const missing = mount(data, doc);
  await missing.ui.open('P:PP01');
  assert.ok(missing.root.innerHTML.includes('<h3 id="protoPreviewTitle">摆放 PP01 · 副本 BI02（本工程里找不到这个副本了）</h3>'), '预览标题兜底文案逐字');
  const found = mount(data, doc);
  await found.ui.open('P:PP02');
  assert.ok(found.root.innerHTML.includes('<h3 id="protoPreviewTitle">摆放 PP02 · 机关_自定义01</h3>'), '查得到副本的标题一字不变');
});

test('死代码 chosenFromKey 已删掉，文件里没有残留引用', () => {
  assert.equal(SRC.includes('chosenFromKey'), false, '整个函数与引用都删干净');
  assert.equal(SRC.includes('function missingCopyText'), true, '兜底文案函数在');
});

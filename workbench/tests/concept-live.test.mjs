// 概括图 → 逐区白盒「实时」通道：
//   桥在概念图模式采集全图 cells（含未保存的绘制）报给宿主，宿主用 overlayFromCells 换算成参考层；
//   流程图模式绝不发这条消息；编辑器的 requestConceptItems() 让宿主能主动要一次。
// 桥在 vm 里跑（与 layers.test.mjs 同一个思路），用最小的 mxGraph 假模型驱动真实代码。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { createDrawioView } from '../src/renderer/drawioview.js';

const BRIDGE_SRC = readFileSync(new URL('../src/main/drawio-bridge.js', import.meta.url), 'utf8');

let cellSeq = 0;

class FakeCell {
  constructor(value) {
    this.value = value;
    this.id = 'c' + (++cellSeq);
    this.visible = true;
    this.vertex = false;
    this.edge = false;
    this.style = '';
    this.geom = null;
    this.children = [];
    this.parent = null;
  }

  getId() { return this.id; }
  setId(id) { this.id = id; }
  setVertex(flag) { this.vertex = Boolean(flag); }
}

/** 桥用到的那部分 mxGraphModel：根的子节点 = 图层；cell 自带 geometry / style / 顶点 / 连线标记。 */
function createModel() {
  const listeners = [];
  const root = new FakeCell('root');
  root.id = '0';
  return {
    root,
    updateLevel: 0,
    beginUpdate() { this.updateLevel += 1; },
    endUpdate() {
      this.updateLevel = Math.max(0, this.updateLevel - 1);
      if (!this.updateLevel) this.fire();
    },
    touch() { if (!this.updateLevel) this.fire(); },
    fire() { listeners.slice().forEach((fn) => fn()); },
    addListener(name, fn) { if (name === 'change') listeners.push(fn); },
    getRoot() { return root; },
    getParent(cell) { return cell ? cell.parent : null; },
    getChildCount(cell) { return cell ? cell.children.length : 0; },
    getChildAt(cell, index) { return cell ? cell.children[index] : null; },
    getValue(cell) { return cell ? cell.value : ''; },
    getStyle(cell) { return cell ? cell.style : ''; },
    getGeometry(cell) { return cell ? cell.geom : null; },
    isVertex(cell) { return Boolean(cell && cell.vertex); },
    isEdge(cell) { return Boolean(cell && cell.edge); },
    setValue(cell, value) { cell.value = value; this.touch(); return value; },
    valueForCellChanged(cell, value) { const previous = cell.value; cell.value = value; return previous; },
    isVisible(cell) { return Boolean(cell) && cell.visible !== false; },
    setVisible(cell, visible) { cell.visible = Boolean(visible); this.touch(); },
    add(parent, cell, index) {
      if (cell.parent) {
        const old = cell.parent.children;
        const at = old.indexOf(cell);
        if (at >= 0) old.splice(at, 1);
      }
      cell.parent = parent;
      const to = typeof index === 'number' && index >= 0
        ? Math.min(index, parent.children.length)
        : parent.children.length;
      parent.children.splice(to, 0, cell);
      this.touch();
      return cell;
    },
    remove(cell) {
      if (cell.parent) {
        const at = cell.parent.children.indexOf(cell);
        if (at >= 0) cell.parent.children.splice(at, 1);
        cell.parent = null;
      }
      this.touch();
      return cell;
    },
  };
}

/** 把桥跑在 vm 里；layers 是窗口自上而下的层名（root 子节点顺序反过来）。 */
function createBridge(layersTopDown, search = '') {
  const posted = [];
  const handlers = {};
  const timers = [];
  let timerId = 0;
  const sandbox = {
    console,
    location: { search },
    document: { head: null, createElement: () => ({}) },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: (fn, ms) => { timerId += 1; timers.push({ id: timerId, fn, ms }); return timerId; },
    clearTimeout: (id) => {
      const at = timers.findIndex((timer) => timer.id === id);
      if (at >= 0) timers.splice(at, 1);
    },
  };
  sandbox.window = sandbox;
  sandbox.parent = { postMessage: (text) => posted.push(JSON.parse(text)) };
  sandbox.addEventListener = (name, fn) => { handlers[name] = fn; };
  sandbox.mxCell = FakeCell;
  sandbox.mxGeometry = function () {};
  vm.createContext(sandbox);
  vm.runInContext(BRIDGE_SRC, sandbox, { filename: 'drawio-bridge.js' });

  const model = createModel();
  const layerCells = layersTopDown.slice().reverse().map((name) => new FakeCell(name));
  layerCells.forEach((cell) => {
    cell.parent = model.root;
    // drawio 的默认层 id 是 1；其它层是随机 id（这里固定成 L2，断言好读）
    if (cell.value === '1F') cell.id = '1';
    else if (cell.value === '2F') cell.id = 'L2';
  });
  model.root.children = layerCells;
  const graph = {
    model,
    defaultParent: layerCells[layerCells.length - 1] || null,
    getModel() { return model; },
    getDefaultParent() { return this.defaultParent; },
    setDefaultParent(cell) { this.defaultParent = cell; },
    addCell(cell, parent, index) { model.add(parent, cell, index); return cell; },
  };
  const ui = {
    editor: { graph },
    actions: { layersWindow: { refreshLayers() {} } },
    fireEvent() {},
  };
  const bridge = sandbox.__lwBridge;
  bridge.state.ui = ui;
  bridge.state.ready = true;

  function send(message) { handlers.message({ data: JSON.stringify(message) }); }
  function conceptMessages() { return posted.filter((msg) => msg.lw === 'concept:items'); }
  function runTimers(ms) {
    const due = timers.filter((timer) => timer.ms === ms);
    timers.splice(0, timers.length);
    due.forEach((timer) => timer.fn());
  }
  function layer(name) { return layerCells.find((cell) => cell.value === name); }
  function edit(fn) {
    model.beginUpdate();
    try { fn(); } finally { model.endUpdate(); }
  }

  // 先走一条宿主消息：让桥挂上 model 监听（真实流程里是 init 后的 report / hello）
  send({ lw: 'layers:list' });

  return { bridge, model, graph, posted, send, conceptMessages, runTimers, layer, edit };
}

/** 造一个图元 cell（顶点 + geometry + 可选 style）。 */
function block(id, value, geom, extra = {}) {
  const cell = new FakeCell(value);
  cell.id = id;
  cell.vertex = extra.edge ? false : true;
  cell.edge = Boolean(extra.edge);
  cell.visible = extra.visible !== false;
  cell.style = extra.style || '';
  cell.geom = geom || null;
  return cell;
}

test('概念图：concept:items 先序上报全图 cells（含图层 cell、不含根），字段与 mxGraph 对齐', () => {
  const ctx = createBridge(['1F', '2F']);
  const one = ctx.layer('1F');
  const two = ctx.layer('2F');
  ctx.edit(() => {
    ctx.model.add(one, block('A1', 'A1 前庭', { x: 20, y: 40, width: 300, height: 200 }), 0);
    ctx.model.add(one, block('lw-bg', '', { x: 0, y: 0, width: 100, height: 100 }), 1);
    ctx.model.add(two, block('B2', '东侧城墙 A1', { x: 120, y: 20, width: 80, height: 60 }, { style: 'lwFlow=N4;' }), 0);
  });
  const before = ctx.conceptMessages().length;
  ctx.send({ lw: 'concept:items:list' });
  const list = ctx.conceptMessages();
  assert.equal(list.length, before + 1, '主动要一次就立刻报一次');
  const msg = list[list.length - 1];
  // root 子节点顺序 = drawio 内部顺序（2F 在下、1F 在上），先序遍历按这个顺序
  assert.deepEqual(msg.cells.map((cell) => cell.id), ['L2', 'B2', '1', 'A1', 'lw-bg'], '先序：图层在前、后代紧跟');
  assert.equal(msg.cells.some((cell) => cell.id === '0'), false, '不含根 cell');

  const layerCell = msg.cells.find((cell) => cell.id === '1');
  assert.equal(layerCell.parent, '0');
  assert.equal(layerCell.value, '1F');
  assert.equal(layerCell.vertex, false);
  assert.equal(layerCell.geometry, null);

  const area = msg.cells.find((cell) => cell.id === 'A1');
  assert.equal(area.parent, '1');
  assert.equal(area.vertex, true);
  assert.equal(area.edge, false);
  assert.deepEqual(area.geometry, { x: 20, y: 40, width: 300, height: 200 });
  assert.equal(area.value, 'A1 前庭');

  const component = msg.cells.find((cell) => cell.id === 'B2');
  assert.equal(component.parent, 'L2');
  assert.equal(component.style, 'lwFlow=N4;');
  assert.equal(component.visible, true);
});

test('概念图：单元格自己的 visible 照实上报；图层隐藏不过滤图元', () => {
  const ctx = createBridge(['1F']);
  const one = ctx.layer('1F');
  ctx.edit(() => {
    ctx.model.add(one, block('A1', '看得见', { x: 0, y: 0, width: 50, height: 50 }), 0);
    ctx.model.add(one, block('A2', '自己隐藏', { x: 60, y: 0, width: 50, height: 50 }, { visible: false }), 1);
    ctx.model.setVisible(one, false); // 图层藏起来：图元照样要报
  });
  ctx.send({ lw: 'concept:items:list' });
  const msg = ctx.conceptMessages()[ctx.conceptMessages().length - 1];
  const ids = msg.cells.map((cell) => cell.id);
  assert.deepEqual(ids, ['1', 'A1', 'A2'], '隐藏图层里的图元也在');
  assert.equal(msg.cells.find((cell) => cell.id === 'A1').visible, true);
  assert.equal(msg.cells.find((cell) => cell.id === 'A2').visible, false, 'cell 自己的显隐照实报');
  assert.equal(msg.cells[0].visible, false, '图层 cell 自己的显隐也照实报');
});

test('概念图：模型变更后防抖 250ms 报一次（不当场连发）', () => {
  const ctx = createBridge(['1F']);
  const one = ctx.layer('1F');
  const before = ctx.conceptMessages().length;
  ctx.edit(() => { ctx.model.add(one, block('A1', '刚画的', { x: 0, y: 0, width: 50, height: 50 }), 0); });
  assert.equal(ctx.conceptMessages().length, before, '变更当下不发，等防抖');
  ctx.runTimers(250);
  assert.equal(ctx.conceptMessages().length, before + 1, '250ms 后报一次');
  const msg = ctx.conceptMessages()[ctx.conceptMessages().length - 1];
  assert.ok(msg.cells.some((cell) => cell.id === 'A1'));
});

test('概念图：hello 处理完后立刻报一次', () => {
  const ctx = createBridge(['1F']);
  const before = ctx.conceptMessages().length;
  ctx.send({ lw: 'hello', floors: [] });
  assert.equal(ctx.conceptMessages().length, before + 1, 'hello 立刻报一次（不等防抖）');
});

test('流程图模式（noLayers）：绝不发 concept:items', () => {
  const ctx = createBridge(['1F'], '?noLayers=1');
  const one = ctx.layer('1F');
  ctx.edit(() => { ctx.model.add(one, block('n1', '节点', { x: 0, y: 0, width: 50, height: 50 }), 0); });
  ctx.runTimers(250);
  ctx.send({ lw: 'concept:items:list' });
  ctx.send({ lw: 'hello', floors: [] });
  assert.equal(ctx.conceptMessages().length, 0, '流程图模式一个字都不发');
});

/** 造一个最小的 DOM，让 drawioview 能跑在 node 里；返回派发消息的入口。 */
function fakeDom() {
  const listeners = [];
  const posted = [];
  const frame = {
    className: '',
    title: '',
    src: '',
    clientWidth: 800,
    clientHeight: 600,
    setAttribute() {},
    contentWindow: { postMessage: (text) => posted.push(JSON.parse(text)) },
    remove() {},
  };
  const host = { replaceChildren() {} };
  globalThis.document = { createElement: () => frame };
  globalThis.window = {
    addEventListener: (name, fn) => { if (name === 'message') listeners.push(fn); },
    removeEventListener: () => {},
  };
  return {
    host,
    frame,
    posted,
    emit(data) { listeners.forEach((fn) => fn({ source: frame.contentWindow, data: JSON.stringify(data) })); },
    restore() { delete globalThis.document; delete globalThis.window; },
  };
}

test('drawioview：concept:items 交给 onConceptItems；requestConceptItems 就绪后才发消息', () => {
  const dom = fakeDom();
  const got = [];
  const view = createDrawioView(dom.host, {
    ui: 'kennedy',
    onConceptItems: (cells) => got.push(cells),
  });
  try {
    assert.equal(view.requestConceptItems(), false, '还没 init：不发消息、返回 false');
    dom.emit({ lw: 'concept:items', cells: [{ id: 'A1', parent: '1' }] });
    assert.deepEqual(got, [[{ id: 'A1', parent: '1' }]], 'cells 原样交给回调');
    dom.emit({ lw: 'concept:items', cells: 'not-an-array' });
    assert.deepEqual(got[1], [], 'cells 不是数组时给空数组');

    dom.emit({ event: 'init' });
    assert.equal(view.requestConceptItems(), true, 'init 之后能主动要');
    assert.deepEqual(dom.posted.filter((msg) => msg.lw === 'concept:items:list'), [{ lw: 'concept:items:list' }]);
  } finally {
    view.destroy();
    dom.restore();
  }
});

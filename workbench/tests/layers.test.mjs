// 在 drawio 的「图层」窗口里删层 / 拖层级：桥要按位置重排层名（1F / 2F / 3F…），
// 并把新名字回报给宿主（左栏据此刷新列表、跟着换选中层）。
// 这里把注入 drawio 页面的桥跑在 vm 里，用最小的 mxGraph 假模型驱动真实的监听 / 重排代码。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const BRIDGE_SRC = readFileSync(new URL('../src/main/drawio-bridge.js', import.meta.url), 'utf8');

let cellSeq = 0;

class FakeCell {
  constructor(value) {
    this.value = value;
    this.id = `c${++cellSeq}`;
    this.visible = true;
    this.children = [];
    this.parent = null;
  }

  getId() { return this.id; }
  setId(id) { this.id = id; }
  setVertex() {}
}

/** 只实现桥用到的那部分 mxGraphModel：根节点子节点 = 图层，下标 0 是窗口最底层。 */
function createModel() {
  const listeners = [];
  const root = new FakeCell('root');
  root.id = '0';
  return {
    root,
    updateLevel: 0,
    listeners,
    beginUpdate() { this.updateLevel += 1; },
    endUpdate() {
      this.updateLevel = Math.max(0, this.updateLevel - 1);
      if (!this.updateLevel) this.fire();
    },
    touch() { if (!this.updateLevel) this.fire(); },
    fire() { listeners.slice().forEach((fn) => fn()); },
    addListener(name, fn) { if (name === 'change') listeners.push(fn); },
    getRoot() { return root; },
    getParent(cell) { return cell.parent; },
    getChildCount(cell) { return cell.children.length; },
    getChildAt(cell, index) { return cell.children[index]; },
    getValue(cell) { return cell.value; },
    setValue(cell, value) { cell.value = value; this.touch(); return value; },
    // 桥改层名走这个：不建 undo、不发 CHANGE（故意和 setValue 区分开）
    valueForCellChanged(cell, value) { const previous = cell.value; cell.value = value; return previous; },
    isVisible(cell) { return cell.visible !== false; },
    setVisible(cell, visible) { cell.visible = Boolean(visible); this.touch(); },
    add(parent, cell, index) {
      if (cell.parent) {
        const old = cell.parent.children;
        const at = old.indexOf(cell);
        if (at >= 0) old.splice(at, 1);
      }
      cell.parent = parent;
      const to = typeof index === 'number' && index >= 0 ? Math.min(index, parent.children.length) : parent.children.length;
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

function createBridge(layersTopDown) {
  const posted = [];
  const handlers = {};
  const sandbox = {
    console,
    location: { search: '' },
    document: { head: null, createElement: () => ({}) },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  sandbox.window = sandbox;
  sandbox.parent = { postMessage: (text) => posted.push(JSON.parse(text)) };
  sandbox.addEventListener = (name, fn) => { handlers[name] = fn; };
  sandbox.mxCell = FakeCell;
  sandbox.mxGeometry = function () {};
  vm.createContext(sandbox);
  vm.runInContext(BRIDGE_SRC, sandbox, { filename: 'drawio-bridge.js' });

  const model = createModel();
  // 窗口自上而下 = layersTopDown；root 子节点是反过来的（下标 0 = 最底层）
  const cells = layersTopDown.slice().reverse().map((name) => new FakeCell(name));
  cells.forEach((cell) => { cell.parent = model.root; });
  model.root.children = cells;

  const graph = {
    model,
    defaultParent: cells[cells.length - 1] || null,
    getModel() { return model; },
    getDefaultParent() { return this.defaultParent; },
    setDefaultParent(cell) { this.defaultParent = cell; },
    // drawio 的「＋」走 graph.addCell(cell, root)，不带位置
    addCell(cell, parent, index) {
      model.add(parent, cell, index);
      return cell;
    },
  };
  let refreshCalls = 0;
  const ui = {
    editor: { graph },
    actions: { layersWindow: { refreshLayers() { refreshCalls += 1; } } },
    fireEvent() {},
  };
  const bridge = sandbox.__lwBridge;
  bridge.state.ui = ui;
  bridge.state.ready = true;

  function send(message) { handlers.message({ data: JSON.stringify(message) }); }
  function last() { return posted[posted.length - 1]; }
  function namesTopDown() { return model.root.children.slice().reverse().map((cell) => cell.value); }
  function edit(fn) {
    model.beginUpdate();
    try { fn(); } finally { model.endUpdate(); }
  }

  // 先走一条宿主消息：让桥挂上 model 监听并记下基线（真实流程里是 init 后的 report / hello）
  send({ lw: 'layers:list' });

  return {
    bridge, model, graph, ui, posted, send, last, namesTopDown, edit,
    refreshCalls: () => refreshCalls,
    cell: (name) => cells.find((c) => c.value === name),
  };
}

test('删中间的层：剩下的层按位置改名（不留空号），宿主收到新列表与改名映射', () => {
  const ctx = createBridge(['1F', '2F', '3F']);
  ctx.graph.defaultParent = null; // drawio 删掉当前层时会把默认父节点清掉
  ctx.edit(() => ctx.model.remove(ctx.cell('2F')));

  assert.deepEqual(ctx.namesTopDown(), ['1F', '2F'], '窗口自上而下仍是 1F / 2F，没有 2F / 3F 空号');
  const msg = ctx.last();
  assert.equal(msg.lw, 'layers');
  assert.deepEqual(msg.layers.map((layer) => layer.name), ['2F', '1F'], '回报的是实际模型顺序（自下而上）');
  assert.deepEqual(msg.renamed, [{ from: '3F', to: '2F' }], '3F 改成 2F');
  assert.deepEqual(msg.removed, [{ name: '2F', visible: true, above: '1F', below: '2F' }], '带上被删层与上一层 / 下一层');
  assert.equal(msg.current, '1F', '当前层没了就落到 1F，编辑不会落到 root');
  assert.equal(ctx.graph.defaultParent, ctx.cell('1F'));
  assert.ok(ctx.refreshCalls() >= 1, 'drawio 自带的图层面板要刷成新名字');
});

test('流程图新节点带出新高度区间：概括图同步时补出空层；少带时桥不擅自删层', () => {
  const ctx = createBridge(['1F']);
  const before = ctx.posted.length;
  ctx.send({ lw: 'sync', sync: { bands: [
    { min: 0, max: 10, layer: '1F' },
    { min: 12, max: 15, layer: '2F' },
  ] } });
  assert.deepEqual(ctx.namesTopDown(), ['1F', '2F'], '新区间带 → 多一层 2F，排在最后');
  assert.equal(ctx.cell('2F').visible, true, '新建的层是显示中的（不是看不见的空层）');
  const msg = ctx.posted.slice().reverse().find((item) => item.lw === 'layers');
  assert.ok(msg, '补层后要回报图层列表');
  assert.ok(msg.layers.some((layer) => layer.name === '2F' && layer.count === 0));
  assert.ok(ctx.posted.length > before);
  // 同一个区间再来一次同步（同节点再次上报 / 第二个同区间节点）：不重复建层
  ctx.send({ lw: 'sync', sync: { bands: [
    { min: 0, max: 10, layer: '1F' },
    { min: 12, max: 15, layer: '2F' },
  ] } });
  assert.deepEqual(ctx.namesTopDown(), ['1F', '2F']);
  // 节点删掉后带少了：桥只等宿主确认，不自己删旧层
  ctx.send({ lw: 'sync', sync: { bands: [{ min: 0, max: 10, layer: '1F' }] } });
  assert.deepEqual(ctx.namesTopDown(), ['1F', '2F'], '删层要走宿主确认 / 白盒级联，桥不能抢先删');
  assert.equal(ctx.cell('1F').visible, true);
});

test('初稿那层没名字：hello 先把原层收成 1F 再同步区间带，不会多出一个空 1F 把内容挤去 2F', () => {
  const ctx = createBridge(['']);
  const original = ctx.cell('');
  ctx.send({ lw: 'hello', floors: [{ name: '1F' }], sync: {
    bands: [{ min: 0, max: 10, layer: '1F' }], nodes: [], areas: [],
  } });
  assert.deepEqual(ctx.namesTopDown(), ['1F'], '只有一层 1F，不是 1F 空层 + 2F 内容层');
  assert.deepEqual(ctx.model.root.children, [original], '原来那层（连同内容）就是现在的 1F');
  assert.equal(ctx.cell('1F'), original);
});

test('C6/W22：区域框 / 标记 / 场景块也按世界 z 归到高度带那一层（不只组件）', () => {
  const ctx = createBridge(['1F']);
  const add = (id) => {
    const cell = new FakeCell(id);
    cell.id = id;
    ctx.edit(() => ctx.model.add(ctx.cell('1F'), cell));
    return cell;
  };
  const a1 = add('A1'); const a2 = add('A2');
  const m1 = add('M1'); const m2 = add('M2');
  const s1 = add('lw-scene:S1'); const s1label = add('lw-scene:S1:label');
  ctx.send({ lw: 'sync', sync: {
    bands: [{ min: 0, max: 8, layer: '1F' }, { min: 12, max: 20, layer: '2F' }],
    nodes: [],
    areas: [{ id: 'A1', zmin: 0, zmax: 4 }, { id: 'A2', zmin: 14, zmax: 20 }],
    markers: { M1: { z: 0 }, M2: { z: 15 } },
    scenes: { S1: { z: 14 } },
  } });
  assert.equal(a1.parent, ctx.cell('1F'));
  assert.equal(a2.parent, ctx.cell('2F'), '二楼区域框要在 2F');
  assert.equal(m1.parent, ctx.cell('1F'));
  assert.equal(m2.parent, ctx.cell('2F'), '二楼标记要在 2F');
  assert.equal(s1.parent, ctx.cell('2F'), '二楼场景块要在 2F');
  assert.equal(s1label.parent, ctx.cell('2F'), '场景块的标注跟着块走');
});

test('drawio 的「＋」加层：新层排在最后（不是第一层），名字接最大楼层', () => {
  const ctx = createBridge(['1F', '2F']);
  ctx.graph.defaultParent = ctx.cell('1F');
  ctx.edit(() => ctx.graph.addCell(new FakeCell('未命名图层'), ctx.model.root));

  assert.deepEqual(ctx.namesTopDown(), ['1F', '2F', '3F'], '新层落在最底 = 左栏最后，原有层名不动');
  const msg = ctx.last();
  assert.deepEqual(msg.renamed, [{ from: '未命名图层', to: '3F' }]);
  assert.equal(msg.current, '1F', '当前层还在原来那层');
});

test('拖图层改层级：名字按新位置重排（上下互换）', () => {
  const ctx = createBridge(['1F', '2F', '3F']);
  // 把最底下的 3F 拖到最上面：root 顺序变 [2F, 1F, 3F]
  ctx.edit(() => ctx.model.add(ctx.model.root, ctx.cell('3F'), 2));

  assert.deepEqual(ctx.namesTopDown(), ['1F', '2F', '3F'], '窗口仍是 1F / 2F / 3F 的顺序');
  const msg = ctx.last();
  assert.deepEqual(msg.renamed, [
    { from: '2F', to: '3F' },
    { from: '1F', to: '2F' },
    { from: '3F', to: '1F' },
  ]);
  assert.equal(msg.current, '2F', '当前层还是原来那个 cell（原 1F 被拖到中间，改名 2F）');
});

test('改显隐：只刷新左栏眼睛，不改名字', () => {
  const ctx = createBridge(['1F', '2F']);
  ctx.graph.defaultParent = ctx.cell('1F');
  ctx.edit(() => ctx.model.setVisible(ctx.cell('1F'), false));

  const msg = ctx.last();
  assert.equal(msg.renamed, undefined, '没删层 / 拖层就不重排名字');
  const hidden = msg.layers.find((layer) => layer.name === '1F');
  assert.equal(hidden.visible, false, '左栏能拿到新的显隐');
  assert.equal(msg.current, '1F');
});

test('形状改动不触发图层回报（只在层本身变了时发消息）', () => {
  const ctx = createBridge(['1F', '2F']);
  const before = ctx.posted.length;
  ctx.edit(() => { ctx.cell('1F').children.push(new FakeCell('一个图元')); });
  assert.equal(ctx.posted.length, before, '图层没变就不发 layers 消息');
});

test('手动改名不重排（删层 / 拖层时才按位置改名）', () => {
  const ctx = createBridge(['1F', '2F']);
  ctx.edit(() => ctx.model.setValue(ctx.cell('2F'), '地下室'));

  assert.deepEqual(ctx.namesTopDown(), ['1F', '地下室'], '用户起的名字保留');
  assert.equal(ctx.last().renamed, undefined);
});

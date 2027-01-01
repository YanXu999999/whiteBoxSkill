// num-scrub 的 DOM 侧：用最小假 window / input 跑真事件序列，锁住
// 「每格像素 / 每格增量（默认 0.5、Ctrl 1、Alt 0.1）/ 整数框不变 / 松手只发一次 change /
// 拖到一半换修饰键不跳数」这些口径。不装 jsdom，只实现 handler 用到的那几个接口。
import test from 'node:test';
import assert from 'node:assert/strict';

import { installNumberScrub, SCRUB_THRESHOLD } from '../src/renderer/num-scrub.js';

function makeWindow() {
  const listeners = new Map();
  const win = {
    __lwNumberScrub: null,
    doc: null,
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      if (!list.includes(fn)) list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
    dispatch(type, payload) {
      for (const fn of (listeners.get(type) || []).slice()) fn(payload);
    },
    setTimeout() { return 1; },
    clearTimeout() {},
    getSelection: () => null,
    Event: class FakeEvent {
      constructor(type, init) {
        this.type = type;
        this.bubbles = Boolean(init && init.bubbles);
      }
    },
  };
  win.document = {
    activeElement: null,
    body: {
      classes: new Set(),
      classList: {
        add: (name) => win.document.body.classes.add(name),
        remove: (name) => win.document.body.classes.delete(name),
        contains: (name) => win.document.body.classes.has(name),
      },
    },
  };
  return win;
}

function makeInput({ value = '3', step = '1', min = null, max = null } = {}) {
  const attrs = new Map();
  if (step != null) attrs.set('step', step);
  if (min != null) attrs.set('min', String(min));
  if (max != null) attrs.set('max', String(max));
  return {
    tagName: 'INPUT',
    type: 'number',
    value: String(value),
    disabled: false,
    readOnly: false,
    isConnected: true,
    events: [],
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setPointerCapture() {},
    releasePointerCapture() {},
    blur() {},
    dispatchEvent(event) { this.events.push(event); return true; },
  };
}

function event(type, opts = {}) {
  return {
    type,
    target: null,
    button: 0,
    pointerId: 1,
    pointerType: 'mouse',
    clientX: 0,
    clientY: 0,
    altKey: false,
    ctrlKey: false,
    shiftKey: false,
    key: '',
    preventDefault() {},
    stopPropagation() {},
    ...opts,
  };
}

/** 装一次、给一个输入框，返回能按 px 拖的驱动器。 */
function setup(inputOpts) {
  const win = makeWindow();
  const input = makeInput(inputOpts);
  win.document.activeElement = input;
  input.blur = () => { win.document.activeElement = null; };
  installNumberScrub(win);
  const drag = (from, to, mods = {}) => {
    win.dispatch('pointerdown', event('pointerdown', { target: input, clientX: from, clientY: 40 }));
    win.dispatch('pointermove', event('pointermove', { target: input, clientX: from + Math.trunc((to - from) / 2), clientY: 40, ...mods }));
    win.dispatch('pointermove', event('pointermove', { target: input, clientX: to, clientY: 40, ...mods }));
    win.dispatch('pointerup', event('pointerup', { target: input, clientX: to, clientY: 40, ...mods }));
  };
  return { win, input, drag };
}

test('默认一格 0.5：40 px = 10 格 = +5，松手只发一次 change', () => {
  const { input, drag } = setup({ value: '20', step: '0.05', min: 0, max: 60 });
  drag(100, 140);
  assert.equal(input.value, '25');
  assert.equal(input.events.filter((e) => e.type === 'change').length, 1);
  assert.equal(input.events[0].bubbles, true, 'change 要冒泡，右栏靠容器上的委托监听收');
});

test('按住 Alt 一格 0.1：40 px = +1', () => {
  const { input, drag } = setup({ value: '20', step: '0.05', min: 0, max: 60 });
  drag(100, 140, { altKey: true });
  assert.equal(input.value, '21');
});

test('按住 Ctrl 一格 1：40 px = +10', () => {
  const { input, drag } = setup({ value: '20', step: '0.05', min: 0, max: 60 });
  drag(100, 140, { ctrlKey: true });
  assert.equal(input.value, '30');
});

test('Ctrl 和 Alt 一起按：细的（0.1）优先', () => {
  const { input, drag } = setup({ value: '20', step: '0.05', min: 0, max: 60 });
  drag(100, 140, { ctrlKey: true, altKey: true });
  assert.equal(input.value, '21');
});

test('整数框（数量 / 秒数 / 栏杆）按修饰键也走整数：3 + 40 px = 13', () => {
  const plain = setup({ value: '3', step: '1', min: 1, max: 64 });
  plain.drag(100, 140);
  assert.equal(plain.input.value, '13');

  const withAlt = setup({ value: '3', step: '1', min: 1, max: 64 });
  withAlt.drag(100, 140, { altKey: true });
  assert.equal(withAlt.input.value, '13', 'Alt 只对小数框生效，不会拖出 3.5');

  const withCtrl = setup({ value: '3', step: '1', min: 1, max: 64 });
  withCtrl.drag(100, 140, { ctrlKey: true });
  assert.equal(withCtrl.input.value, '13');
});

test('位移小于 3 px 算点击：值不动、不发 change，原生聚焦打字照旧', () => {
  const { input, drag } = setup({ value: '20', step: '0.05' });
  drag(100, 100 + SCRUB_THRESHOLD - 1);
  assert.equal(input.value, '20');
  assert.equal(input.events.filter((e) => e.type === 'change').length, 0);
});

test('竖着拖（想滚面板）不算拖拽', () => {
  const { win, input } = setup({ value: '20', step: '0.05' });
  win.dispatch('pointerdown', event('pointerdown', { target: input, clientX: 100, clientY: 40 }));
  win.dispatch('pointermove', event('pointermove', { target: input, clientX: 110, clientY: 120 }));
  win.dispatch('pointerup', event('pointerup', { target: input, clientX: 110, clientY: 120 }));
  assert.equal(input.value, '20');
});

test('拖到一半按下 Alt：以此刻的值重新起算，数字不往回跳', () => {
  const { win, input } = setup({ value: '20', step: '0.05', min: 0, max: 60 });
  win.dispatch('pointerdown', event('pointerdown', { target: input, clientX: 100, clientY: 40 }));
  win.dispatch('pointermove', event('pointermove', { target: input, clientX: 140, clientY: 40 }));
  assert.equal(input.value, '25', '默认 0.5 × 10 格');
  win.dispatch('pointermove', event('pointermove', { target: input, clientX: 140, clientY: 40, altKey: true }));
  assert.equal(input.value, '25', '换模式那一下不跳数');
  win.dispatch('pointermove', event('pointermove', { target: input, clientX: 144, clientY: 40, altKey: true }));
  assert.equal(input.value, '25.1', '然后按 0.1 继续走');
  win.dispatch('pointerup', event('pointerup', { target: input, clientX: 144, clientY: 40, altKey: true }));
  assert.equal(input.value, '25.1');
});

test('Esc 取消：值回到拖动前，不提交', () => {
  const { win, input } = setup({ value: '20', step: '0.05' });
  win.dispatch('pointerdown', event('pointerdown', { target: input, clientX: 100, clientY: 40 }));
  win.dispatch('pointermove', event('pointermove', { target: input, clientX: 140, clientY: 40 }));
  assert.equal(input.value, '25');
  win.dispatch('keydown', event('keydown', { key: 'Escape' }));
  assert.equal(input.value, '20');
  win.dispatch('pointerup', event('pointerup', { target: input, clientX: 140, clientY: 40 }));
  assert.equal(input.events.filter((e) => e.type === 'change').length, 0);
});

test('值没变不发 change（拖出去又拖回原点）', () => {
  const { win, input } = setup({ value: '20', step: '0.05' });
  win.dispatch('pointerdown', event('pointerdown', { target: input, clientX: 100, clientY: 40 }));
  win.dispatch('pointermove', event('pointermove', { target: input, clientX: 160, clientY: 40 }));
  win.dispatch('pointermove', event('pointermove', { target: input, clientX: 100, clientY: 40 }));
  win.dispatch('pointerup', event('pointerup', { target: input, clientX: 100, clientY: 40 }));
  assert.equal(input.value, '20');
  assert.equal(input.events.filter((e) => e.type === 'change').length, 0);
});

test('拖拽期间整页禁选中的开关会加上又摘掉', () => {
  const { win, input } = setup({ value: '20', step: '0.05' });
  win.dispatch('pointerdown', event('pointerdown', { target: input, clientX: 100, clientY: 40 }));
  win.dispatch('pointermove', event('pointermove', { target: input, clientX: 120, clientY: 40 }));
  assert.equal(win.document.body.classes.has('num-scrub'), true);
  win.dispatch('pointerup', event('pointerup', { target: input, clientX: 120, clientY: 40 }));
  assert.equal(win.document.body.classes.has('num-scrub'), false);
});

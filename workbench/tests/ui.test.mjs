// 界面数据层：命令面板、弹窗栈。纯字符串 / 纯数据，没有 DOM 也能测。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import { paletteItems, filterPalette } from '../src/renderer/palette.js';
import {
  pushModal, popModal, topModal, hasModal, modalStackHtml, modalErrorHtml, MODAL_ERROR_SLOT,
} from '../src/renderer/modal.js';
import {
  SESSION_KEY, normalizeSession, sessionFromState, readSession, writeSession, clearSessionFile,
} from '../src/renderer/session.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const model = buildModel(doc);

const RENDERER = new URL('../src/renderer/', import.meta.url);
const INDEX_SRC = readFileSync(new URL('index.html', RENDERER), 'utf8');
const PANELS_SRC = readFileSync(new URL('panels.js', RENDERER), 'utf8');
const RENDERER_MAIN_SRC = readFileSync(new URL('main.js', RENDERER), 'utf8');

// ---- 左栏大纲树 / 右栏文档与图：整块移除 ----

test('左栏大纲树与右栏「文档与图」都整块移除，不给回入口', () => {
  assert.doesNotMatch(INDEX_SRC, /railSearch|outlineTree|searchInput/, '左栏筛选框与大纲树容器已删');
  assert.doesNotMatch(PANELS_SRC, /outlineHtml|文档与图|jump-figure/, '面板不再拼大纲树与文档清单');
  assert.doesNotMatch(RENDERER_MAIN_SRC, /renderOutline|pick-ref|toggle-area/, '渲染层没有大纲事件与重画');
});

// ---- 命令面板 ----

test('命令面板：命令 / 视图 / 页签 4 个阶段 / 区域构件标记都在', () => {
  const items = paletteItems({ model });
  assert.ok(items.some((item) => item.run === 'validate'), '有校验命令');
  assert.ok(!items.some((item) => item.run === 'build'), '构建页签已从界面移除，命令面板不再留入口');
  assert.ok(items.some((item) => item.id === 'view.figure'), '有视图切换');
  assert.equal(items.filter((item) => item.kind === 'stage').length, 4);
  assert.deepEqual(
    items.filter((item) => item.kind === 'stage').map((item) => item.value),
    ['4', '5', '6', '13'],
    '只列顶栏四个页签对应的阶段',
  );
  assert.ok(items.some((item) => item.kind === 'ref' && item.value === 'S1'));
  assert.ok(items.some((item) => item.kind === 'ref' && item.refType === 'area'));
});

test('命令面板：空查询先给命令与阶段，不拿一长串区域刷屏', () => {
  const items = paletteItems({ model });
  const empty = filterPalette(items, '');
  assert.ok(empty.length > 0);
  assert.ok(empty.every((item) => item.kind === 'command' || item.kind === 'stage'));
  assert.ok(empty.some((item) => item.id === 'stage.13'));
});

test('命令面板：按标签 / 关键词过滤，稳定排序并限量', () => {
  const items = paletteItems({ model });
  const shapeHit = filterPalette(items, 'S1');
  assert.equal(shapeHit[0].id, 'ref.shape.S1');
  const stageHit = filterPalette(items, '13');
  assert.ok(stageHit.some((item) => item.id === 'stage.13'));
  const cmdHit = filterPalette(items, '校验');
  assert.ok(cmdHit.some((item) => item.run === 'validate'));
  const none = filterPalette(items, 'zzz-不存在');
  assert.deepEqual(none, []);
  assert.equal(filterPalette(items, '阶段', 3).length, 3);
});

test('命令面板：几何口径更新后能重建全部工具几何', () => {
  const items = paletteItems({ model });
  const hit = items.find((item) => item.run === 'rebuild-geometry');
  assert.ok(hit, '有「重建全部工具几何」命令');
  assert.match(hit.label, /重建全部工具几何/);
  assert.match(RENDERER_MAIN_SRC, /case 'rebuild-geometry': rebuildToolGeometry\(\)/, '命令已接线');
  assert.match(RENDERER_MAIN_SRC, /function rebuildToolGeometry\(\)/, '重建函数存在');
  assert.match(RENDERER_MAIN_SRC, /materializeAll\(state\.doc\)/, '按工具参数重算 shapes');
  assert.match(RENDERER_MAIN_SRC, /import \{[\s\S]*materializeAll[\s\S]*\} from '\.\.\/shared\/leveltools\.js'/);
});

// ---- 弹窗栈 ----

test('弹窗栈：push / pop / top，同 id 不叠两层', () => {
  let stack = [];
  stack = pushModal(stack, { id: 'a', title: '冲突', actions: [{ choice: 'reload', label: '重新载入', kind: 'primary' }] });
  assert.equal(stack.length, 1);
  assert.equal(topModal(stack).id, 'a');
  assert.equal(hasModal(stack, 'a'), true);
  stack = pushModal(stack, { id: 'b', title: '帮助' });
  assert.equal(topModal(stack).id, 'b');
  stack = popModal(stack, 'b');
  assert.equal(stack.length, 1);
  assert.equal(topModal(stack).id, 'a');
  stack = popModal(stack);
  assert.equal(stack.length, 0);
  assert.equal(topModal(stack), null);
  const twice = pushModal(pushModal([], { id: 'c', title: '旧' }), { id: 'c', title: '新' });
  assert.equal(twice.length, 1);
  assert.equal(twice[0].title, '新');
});

test('弹窗栈：最上层带 top，动作按钮带 data-choice，标题转义', () => {
  let stack = pushModal([], { id: 'a', title: '冲突', body: '<p>x</p>' });
  stack = pushModal(stack, {
    id: 'b',
    title: 'a<b>',
    body: '<p>drawio 未回写</p>',
    tone: 'danger',
    actions: [
      { choice: 'cancel', label: '取消' },
      { choice: 'force', label: '丢弃并重出图', kind: 'danger' },
    ],
  });
  const html = modalStackHtml(stack);
  assert.match(html, /modal-layer top/);
  assert.match(html, /data-choice="force"/);
  assert.match(html, /data-choice="cancel"/);
  assert.match(html, /drawio 未回写/);
  assert.match(html, /a&lt;b&gt;/);
  assert.equal(modalStackHtml([]), '');
});

test('弹窗内联报错：modal.error 渲染到插槽（编号输入框正下方），没插槽接在末尾，没错误时不渲染', () => {
  const modal = {
    id: 'new-level',
    title: '新建关卡',
    error: '先给关卡编号，再点创建',
    body: `<div class="field"><label>关卡编号</label><input id="newLevelId"/>${MODAL_ERROR_SLOT}</div>`,
    actions: [{ choice: 'ok', label: '创建', kind: 'primary' }],
  };
  const html = modalStackHtml([modal]);
  assert.ok(html.includes('<div data-modal-error-slot><div class="modal-error" role="alert">先给关卡编号，再点创建</div></div>'), '错误行落在插槽里');
  assert.ok(html.indexOf('newLevelId') < html.indexOf('modal-error'), '错误行在编号输入框之后');

  const clean = modalStackHtml([{ ...modal, error: '' }]);
  assert.ok(clean.includes('<div data-modal-error-slot></div>'), '没错误时插槽空着');
  assert.equal(clean.includes('class="modal-error"'), false, '没错误不渲染错误行');

  const noSlot = modalStackHtml([{ id: 'x', title: '确认', body: '<p>要点</p>', error: '出错了' }]);
  assert.ok(noSlot.includes('<p>要点</p><div class="modal-error" role="alert">出错了</div>'), '没插槽时错误行接在 body 末尾');

  const plain = modalStackHtml([{ id: 'conflict', title: '冲突', body: '<p>冲突</p>' }]);
  assert.ok(plain.includes('<div class="modal-body"><p>冲突</p></div>'), '没有 error 的老弹窗一个字不变');
  assert.equal(plain.includes('modal-error'), false);

  assert.equal(modalErrorHtml('a<b>'), '<div class="modal-error" role="alert">a&lt;b&gt;</div>', '错误文案要转义');
  assert.equal(modalErrorHtml(''), '');
});

// ---- 内嵌 drawio ----

test('内嵌 drawio：界面走中文（iframe 带 lang=zh，读内置 dia_zh.txt）', () => {
  const source = readFileSync(new URL('../src/renderer/drawioview.js', import.meta.url), 'utf8');
  assert.match(source, /drawio:\/\/app\/index\.html\?embed=1&proto=json/);
  assert.match(source, /lang=zh/, '没有 lang=zh 就退回英文界面');
});

// ---- 上次关闭前的状态 ----

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

test('会话：白名单外的字段全部丢掉，正常的留下', () => {
  const session = normalizeSession({
    file: 'D:/P/BuildWhiteboxTool/L01_Level.json',
    projectDir: 'D:/P',
    stage: '8',
    view: 'figure',
    sideTab: 'build',
    style: 'plan',
    levelFilter: 2,
    iso: true,
    figKind: 'area',
    figArea: 'A2',
    collapsedGroups: ['design', 'design', 3],
    doc: { secret: 1 },
    model: {},
  });
  assert.equal(session.file, 'D:/P/BuildWhiteboxTool/L01_Level.json');
  assert.equal(session.projectDir, 'D:/P');
  assert.equal(session.stage, '8');
  assert.equal(session.view, 'figure');
  assert.equal(session.sideTab, 'build');
  assert.equal(session.style, 'plan');
  assert.equal(session.levelFilter, 2);
  assert.equal(session.iso, undefined, '俯览按钮已移除，旧会话的 iso 字段不再恢复');
  assert.equal(session.figKind, 'area');
  assert.equal(session.figArea, 'A2');
  assert.deepEqual(session.collapsedGroups, ['design']);
  assert.equal(session.collapsedAreas, undefined);
  assert.equal(session.doc, undefined);
  assert.equal(session.model, undefined);
});

test('会话：坏值与坏 JSON 当没有；占位阶段的视图算合法', () => {
  assert.equal(normalizeSession(null), null);
  assert.equal(normalizeSession('x'), null);
  assert.equal(normalizeSession([]), null);
  const bad = normalizeSession({ stage: '99', view: 'pdf', sideTab: 'x', style: 'art', figKind: 'nope' });
  assert.deepEqual(bad, {});
  assert.equal(normalizeSession({ view: 'stage' }).view, 'stage');
  const storage = memoryStorage();
  storage.setItem(SESSION_KEY, '{坏 JSON');
  assert.equal(readSession(storage), null);
});

test('会话：state → 存储 → 读回；清文件时保留界面偏好', () => {
  const storage = memoryStorage();
  const state = {
    file: 'D:/P/BuildWhiteboxTool/L01_Level.json',
    project: { dir: 'D:/P' },
    stage: '11',
    view: 'doc',
    sideTab: 'legend',
    style: 'schema',
    levelFilter: -1,
    figKind: 'flow',
    figArea: '',
    collapsedGroups: ['prep'],
    doc: { secret: 1 },
    model: { secret: 2 },
  };
  assert.equal(writeSession(storage, state), true);
  const read = readSession(storage);
  assert.equal(read.file, 'D:/P/BuildWhiteboxTool/L01_Level.json');
  assert.equal(read.projectDir, 'D:/P');
  assert.equal(read.stage, '11');
  assert.equal(read.view, 'doc');
  assert.equal(read.sideTab, 'legend');
  assert.equal(sessionFromState(state).doc, undefined);

  clearSessionFile(storage);
  const after = readSession(storage);
  assert.equal(after.file, undefined);
  assert.equal(after.projectDir, undefined);
  assert.equal(after.stage, '11');
  assert.equal(after.sideTab, 'legend');
});

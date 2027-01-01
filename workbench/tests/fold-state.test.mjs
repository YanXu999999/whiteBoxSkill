// 右栏折叠状态（TASK-038）：跨重绘保持、切换对象保持、会话白名单与写回。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import { sideHtml, foldFolded, foldDefaultFolded, FOLD_DEFAULT_COLLAPSED } from '../src/renderer/panels.js';
import { normalizeSession, sessionFromState, SESSION_KEY, readSession, writeSession } from '../src/renderer/session.js';
import { createRoom } from '../src/shared/leveltools.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const levelDoc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));

function roomDoc() {
  const d = {
    meta: { levelId: 'P39', name: 'room', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
  const a = createRoom(d, { x0: 0, x1: 6, y0: 0, y1: 5 }, { area: null, z: 0, wallHeight: 3 });
  const b = createRoom(d, { x0: 8, x1: 14, y0: 0, y1: 5 }, { area: null, z: 0, wallHeight: 3 });
  assert.equal(a.ok && b.ok, true);
  const m = buildModel(d);
  return {
    doc: d,
    model: m,
    shapeA: m.shapes.find((item) => item.tool === a.tool.id),
    shapeB: m.shapes.find((item) => item.tool === b.tool.id),
  };
}

const ctxOf = (env, shape, over = {}) => ({
  model: env.model,
  doc: env.doc,
  selection: shape ? { type: 'shape', id: shape.id } : null,
  stage: stageByNo(DEFAULT_STAGE),
  validation: { status: 'idle', at: '', message: '' },
  ...over,
});

test('折叠状态：同一份 state 连续渲染两次，折叠属性完全一致', () => {
  const env = roomDoc();
  const ctx = ctxOf(env, env.shapeA);
  assert.equal(sideHtml(ctx), sideHtml(ctx));
});

test('折叠状态：展开后切换选中对象（键不变），回来仍是展开', () => {
  const env = roomDoc();
  const ctxA = ctxOf(env, env.shapeA, { collapsedSections: ['+tool.walls'] });
  const ctxB = ctxOf(env, env.shapeB, { collapsedSections: ctxA.collapsedSections });
  assert.equal(foldFolded(ctxA, 'tool.walls'), false);
  assert.equal(foldFolded(ctxB, 'tool.walls'), false);
  assert.match(sideHtml(ctxB), /data-fold="tool.walls"[^>]*aria-expanded="true"/);
});

test('折叠状态：收起 / 展开的判定口径（默认收起的键要靠 + 前缀展开）', () => {
  assert.deepEqual(FOLD_DEFAULT_COLLAPSED, ['tool.walls', 'host.status', 'overview.fields', 'marker.detail']);
  assert.equal(foldDefaultFolded('tool.walls'), true);
  assert.equal(foldDefaultFolded('legend.enemy'), true);
  assert.equal(foldDefaultFolded('legend.shapes'), false);
  assert.equal(foldDefaultFolded('node:WN1:entries:E1'), true);
  assert.equal(foldFolded({}, 'tool.walls'), true);
  assert.equal(foldFolded({ collapsedSections: [] }, 'tool.walls'), true);
  assert.equal(foldFolded({ collapsedSections: ['+tool.walls'] }, 'tool.walls'), false);
  assert.equal(foldFolded({ collapsedSections: ['marker.detail'] }, 'marker.detail'), true);
  assert.equal(foldFolded({ collapsedSections: [] }, 'overview.other'), false);
});

test('会话：collapsedSections 进白名单，坏值丢掉并去重', () => {
  const out = normalizeSession({ collapsedSections: ['a', 1, null, 'a', 'b'] });
  assert.deepEqual(out.collapsedSections, ['a', 'b']);
  assert.equal(normalizeSession({ collapsedSections: 'nope' }).collapsedSections, undefined);
});

test('会话：sessionFromState 带上 collapsedSections；没有该字段也不抛错', () => {
  const state = { file: '', stage: '8', view: '2d', sideTab: 'props', collapsedSections: ['tool.walls'] };
  assert.deepEqual(sessionFromState(state).collapsedSections, ['tool.walls']);
  assert.doesNotThrow(() => sessionFromState({ stage: '8' }));
  assert.equal(sessionFromState({ stage: '8' }).collapsedSections, undefined);
});

test('会话：老 session 只有 file / view 时照常读出，不受新字段影响', () => {
  const out = normalizeSession({ file: 'D:/x/L01_Level.json', view: '2d' });
  assert.equal(out.file, 'D:/x/L01_Level.json');
  assert.equal(out.view, '2d');
  assert.equal(out.collapsedSections, undefined);
});

test('会话：读 → 写 → 读 保持折叠偏好（本机存储往返）', () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const state = { stage: '8', view: '2d', collapsedSections: ['tool.walls', '+node:WN1:entries:E1'] };
  assert.equal(writeSession(storage, state), true);
  assert.equal(store.has(SESSION_KEY), true);
  const back = readSession(storage);
  assert.deepEqual(back.collapsedSections, ['tool.walls', '+node:WN1:entries:E1']);
  assert.ok(levelDoc.meta);
});

// 关卡骨架相关的小集成断言：骨架里新建房间不带默认门；白盒普通房间仍然带门。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { createRoom, createPlatform } from '../src/shared/leveltools.js';
import { buildModel } from '../src/shared/model.js';
import { skeletonModel, skeletonWarnings } from '../src/shared/skeleton.js';

function baseDoc() {
  const doc = JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/L01_Level.json', import.meta.url), 'utf8'));
  // 只清 birdseye，其余（metrics / areas / flow）照留，createRoom 用 area:null 建。
  doc.birdseye = { ...(doc.birdseye || {}), shapes: [], markers: [], tools: [] };
  return doc;
}

test('createRoom(noDoor:true)：骨架新建房间只有空盒子，不带默认门', () => {
  const doc = baseDoc();
  const out = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, { area: null, z: 0, wallHeight: 3, noDoor: true });
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.door, null);
  const tools = doc.birdseye.tools || [];
  assert.equal(tools.length, 1);
  assert.equal(tools[0].type, 'room');
  assert.equal(tools.some((t) => t.type === 'door'), false);
  const shapes = doc.birdseye.shapes || [];
  assert.ok(shapes.length > 0);
  assert.ok(shapes.every((s) => s.tool === out.tool.id));
  assert.ok(shapes.some((s) => s.kind === 'floor'));
  assert.ok(shapes.some((s) => s.kind === 'wall'));
});

test('createRoom 默认（白盒）：带一扇默认可交互门（开洞 + 一处 机关_门01 落点），不是装饰门', () => {
  const doc = baseDoc();
  const out = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, { area: null, z: 0, wallHeight: 3 });
  assert.equal(out.ok, true, out.reason);
  assert.ok(out.door && out.door.id);
  assert.equal(out.door.type, 'mechdoor', '默认门是可交互门');
  const tools = doc.birdseye.tools || [];
  assert.ok(tools.some((t) => t.type === 'mechdoor'));
  assert.equal(tools.some((t) => t.type === 'door'), false, '不再放装饰门');
  const placements = (doc.prototypes && doc.prototypes.placements) || [];
  assert.equal(placements.length, 1, '洞口记了一处机关落点');
  assert.equal(placements[0].initialState, 'closed');
  assert.equal(placements[0].doorToolId, out.door.id);
});

test('skeletonModel：空骨架（旧式无工具）不报错，skeletonWarnings 也没坡警告', () => {
  const doc = baseDoc();
  doc.birdseye.shapes = [{ id: 'S1', kind: 'floor', aabb: [0, 4, 0, 4, -0.4, 0], areaId: '' }];
  const model = buildModel(doc);
  const skel = skeletonModel(model);
  assert.equal(skel.shapes.length, 0);
  assert.equal(skeletonWarnings(doc, model).some((w) => w.kind === 'slope'), false);
});

test('骨架里的平台 / 房间 都进 skeletonModel；被过滤的装饰不在', () => {
  const doc = baseDoc();
  const r = createRoom(doc, { x0: 2, x1: 10, y0: 2, y1: 8 }, { area: null, z: 0, wallHeight: 3, noDoor: true });
  const p = createPlatform(doc, { x0: 12, x1: 18, y0: 2, y1: 7 }, { area: null, z: 0 });
  assert.equal(r.ok && p.ok, true);
  const model = buildModel(doc);
  const skel = skeletonModel(model);
  const types = skel.tools.map((t) => t.type).sort();
  assert.deepEqual(types, ['platform', 'room']);
  assert.equal(skel.shapes.length, model.shapes.length);
});

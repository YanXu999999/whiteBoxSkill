// 模型与编辑的核心断言：用仓库里的夹具跑，不构造假数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel, legendColors, metricsMeters, deriveLevels, shapeColor } from '../src/shared/model.js';
import {
  cloneDoc, bumpVersion, serialize, moveRef, dragEdge, addShape, removeRef,
  duplicateRef, nextShapeId, geometryProjection, semanticProjection, findShape,
} from '../src/shared/edit.js';
import { snap, roundTo, pointSegmentDistance, withEdge, aabbValid } from '../src/shared/geometry.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const load = (name) => JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8'));
const FIXTURE_NAMES = ['L01_Level.json', 'H01_Level.json', 'K01_Level.json', 'L07_Level.json'];

const L01 = load('L01_Level.json');

test('四份夹具都能建出模型（2D/3D 不会因为数据形状不同而崩）', () => {
  for (const name of FIXTURE_NAMES) {
    const doc = load(name);
    const model = buildModel(doc);
    assert.ok(model.areas.length > 0, `${name} 应有区域`);
    assert.ok(model.bounds.length === 6, `${name} bounds 应合法`);
    for (const shape of model.shapes) {
      assert.ok(aabbValid(shape.aabb), `${name} 构件 ${shape.id} 的 AABB 应合法`);
    }
    for (const marker of model.markers) {
      assert.equal(marker.pos.length, 3, `${name} 标记 ${marker.id} 应有 3 个坐标`);
      assert.ok(marker.levelIndex >= 0, `${name} 标记 ${marker.id} 应能归层`);
    }
  }
});

test('四份夹具：楼层、图例、编辑都不依赖具体某一份', () => {
  for (const name of FIXTURE_NAMES) {
    const doc = load(name);
    const model = buildModel(doc);
    assert.ok(model.levels.length >= 1);
    assert.equal(Object.keys(model.legend).length >= 8, true);
    const copy = cloneDoc(doc);
    const first = copy.birdseye.shapes[0];
    const before = semanticProjection(copy);
    assert.ok(moveRef(copy, { type: 'shape', id: first.id }, [0.5, 0, 0]));
    assert.deepEqual(semanticProjection(copy), before, `${name} 移动构件不该改语义字段`);
  }
});

test('模型：区域 / 构件 / 标记都能读出来', () => {
  const model = buildModel(L01);
  assert.equal(model.levelId, 'L01');
  assert.equal(model.areas.length, 4);
  assert.equal(model.shapes.length, 23);
  assert.equal(model.markers.length, 7);
  assert.equal(model.areas[0].id, 'A1');
  assert.equal(model.shapes[0].kind, 'floor');
  assert.deepEqual(model.bounds, [0, 108, -12, 12, 0, 16]);
});

test('模型：metrics 从厘米换成米', () => {
  const m = metricsMeters(L01);
  assert.equal(m.capsuleRadius, 0.42);
  assert.equal(m.capsuleHeight, 1.92);
  assert.equal(m.maxStep, 0.45);
  assert.equal(m.walkSpeed, 6);
});

test('模型：legend 浮点色转成 hex，缺省回落到内置表', () => {
  const colors = legendColors(L01);
  assert.equal(colors.floor, '#dedbd3');
  assert.equal(colors.wall, '#737d88');
  const model = buildModel(L01);
  assert.equal(shapeColor(model, 'doorway'), '#3f8f9c');
  assert.equal(shapeColor(model, 'not-a-kind'), '#888888');
});

test('模型：楼层由区域 z 推出，构件按底标高归层', () => {
  const levels = deriveLevels(L01);
  assert.deepEqual(levels.map((l) => l.z), [0, 4]);
  const model = buildModel(L01);
  const high = model.shapes.find((s) => s.id === 'S17');
  assert.equal(high.levelIndex, 1);
  const ground = model.shapes.find((s) => s.id === 'S1');
  assert.equal(ground.levelIndex, 0);
});

test('模型：漏数据的文件不崩，bounds 有兜底', () => {
  const model = buildModel({ schema: 'level-whitebox/1', meta: { levelId: 'X' } });
  assert.deepEqual(model.areas, []);
  assert.deepEqual(model.shapes, []);
  assert.equal(model.bounds.length, 6);
});

test('几何：吸附与四舍五入', () => {
  assert.equal(snap(1.24, 0.1), 1.2);
  assert.equal(snap(1.26, 0.1), 1.3);
  assert.equal(roundTo(0.30000000000000004, 3), 0.3);
  assert.equal(pointSegmentDistance([0, 1], [0, 0], [2, 0]), 1);
});

test('几何：拖边保持 min<max，不会造出非法 AABB', () => {
  const box = [0, 4, 0, 4, 0, 3];
  const crossed = withEdge(box, 0, 9);
  assert.ok(aabbValid(crossed));
  assert.ok(crossed[0] <= crossed[1]);
});

test('编辑：移动构件只改几何，语义字段一字不动', () => {
  const before = cloneDoc(L01);
  const after = cloneDoc(L01);
  assert.ok(moveRef(after, { type: 'shape', id: 'S9' }, [1.5, 0.5, 0]));
  const moved = findShape(after, 'S9');
  assert.deepEqual(moved.aabb, [23.5, 25.5, -0.5, 1.5, 0, 1]);
  assert.deepEqual(semanticProjection(before), semanticProjection(after));
  assert.notDeepEqual(geometryProjection(before), geometryProjection(after));
});

test('编辑：拖区域边角，区域 AABB 变化且不越界', () => {
  const doc = cloneDoc(L01);
  assert.ok(dragEdge(doc, { type: 'area', id: 'A1' }, 1, 32));
  assert.equal(doc.areas[0].aabb[1], 32);
  assert.ok(aabbValid(doc.areas[0].aabb));
});

test('编辑：标记拖动只改 pos', () => {
  const before = cloneDoc(L01);
  const doc = cloneDoc(L01);
  assert.ok(moveRef(doc, { type: 'marker', id: 'M1' }, [1, 1, 0]));
  assert.deepEqual(doc.birdseye.markers[0].pos, [3, 1, 0]);
  assert.deepEqual(semanticProjection(before), semanticProjection(doc));
});

test('编辑：增删构件与 ID 分配', () => {
  const doc = cloneDoc(L01);
  assert.equal(nextShapeId(doc), 'S24');
  const ref = addShape(doc, 'A2', 'wall', [46, 6, 1.5], metricsMeters(L01));
  assert.equal(ref.id, 'S24');
  assert.equal(doc.birdseye.shapes.length, 24);
  assert.ok(aabbValid(findShape(doc, 'S24').aabb));
  const copy = duplicateRef(doc, ref);
  assert.equal(copy.id, 'S25');
  assert.ok(removeRef(doc, copy));
  assert.equal(doc.birdseye.shapes.length, 24);
  assert.ok(removeRef(doc, ref));
  assert.equal(doc.birdseye.shapes.length, 23);
});

test('编辑：区域不能在这里删', () => {
  const doc = cloneDoc(L01);
  assert.equal(removeRef(doc, { type: 'area', id: 'A1' }), false);
  assert.equal(doc.areas.length, 4);
});

test('保存：版本 +1、时间刷新、序列化可回读', () => {
  const doc = cloneDoc(L01);
  const now = new Date('2026-11-29T22:30:00+08:00');
  bumpVersion(doc, now);
  assert.equal(doc.meta.version, 2);
  assert.match(doc.meta.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  const text = serialize(doc);
  assert.ok(text.endsWith('\n'));
  assert.deepEqual(JSON.parse(text), doc);
});

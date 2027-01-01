// 山体工具重做 · 3a 共享层：部件数据 / 提醒纯函数 / buildModel 透传 / 剔除挂接导出。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MOUNTAIN_PARTS, mountainPart, mountainPartsByFamily, mountainPartIds,
} from '../src/shared/mountain-parts.js';
import { mountainWarnings } from '../src/shared/mountain-warnings.js';
import { buildModel } from '../src/shared/model.js';
import {
  CUT_MOUNTAIN_HOST_TYPES, isMountainCutTool, mountainCutOf,
  isCutTool, cutFrameOf, cutBoxOf, subtractCutFromParts,
} from '../src/shared/cut.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const libRoot = path.resolve(here, '..', '..', 'model-library', 'mountain');
const partsJsonPath = path.resolve(here, '..', 'src', 'shared', 'mountain-parts.json');

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

// ---------------------------------------------------------------- A 部件数据

test('A 部件数据：mountain-parts.json 与模型库 28 件逐件逐值一致', () => {
  const catalog = readJson(path.join(libRoot, 'catalog.json'));
  assert.equal(catalog.schema, 'level-whitebox-mountain-library/1');
  assert.equal(catalog.entries.length, 28);
  assert.equal(Object.keys(MOUNTAIN_PARTS).length, 28);
  assert.deepEqual(readJson(partsJsonPath), MOUNTAIN_PARTS);
  assert.deepEqual(mountainPartIds(), catalog.entries.map((e) => e.id).sort());

  const families = new Set();
  for (const entry of catalog.entries) {
    const part = MOUNTAIN_PARTS[entry.id];
    assert.ok(part, '缺部件 ' + entry.id);
    assert.deepEqual(Object.keys(part).sort(), ['base', 'family', 'height', 'id', 't', 'v']);
    assert.equal(part.id, entry.id);
    assert.equal(part.family, entry.family);
    assert.deepEqual(part.height, entry.height);
    assert.deepEqual(part.base, entry.base);
    const mesh = readJson(path.join(libRoot, entry.files.mesh));
    assert.equal(part.v.length, mesh.v.length, entry.id + ' v.length');
    assert.equal(part.t.length, mesh.t.length, entry.id + ' t.length');
    assert.deepEqual(part.v, mesh.v, entry.id + ' v');
    assert.deepEqual(part.t, mesh.t, entry.id + ' t');
    families.add(part.family);
  }
  assert.deepEqual([...families].sort(), ['cliff', 'dome', 'mesa', 'peak', 'ridge', 'rock', 'scree', 'skew', 'wedge']);
});

test('A 部件数据：mountainPart / mountainPartsByFamily / mountainPartIds 行为', () => {
  assert.deepEqual(mountainPart('mountain.peak.a'), MOUNTAIN_PARTS['mountain.peak.a']);
  assert.equal(mountainPart('mountain.not-exist'), null);
  assert.equal(mountainPart(null), null);
  assert.equal(mountainPart(undefined), null);

  const ids = mountainPartIds();
  assert.equal(ids.length, 28);
  assert.deepEqual(ids, [...ids].sort());
  ids.push('mountain.fake');
  assert.equal(mountainPartIds().length, 28, 'mountainPartIds 返回副本');

  const expectCounts = { peak: 5, skew: 3, ridge: 3, cliff: 4, mesa: 4, dome: 2, wedge: 2, rock: 3, scree: 2 };
  for (const [family, count] of Object.entries(expectCounts)) {
    const list = mountainPartsByFamily(family);
    assert.equal(list.length, count, family + ' 件数');
    assert.deepEqual(list.map((p) => p.id), [...list.map((p) => p.id)].sort());
    for (const p of list) {
      assert.equal(p.family, family);
      assert.deepEqual(p, MOUNTAIN_PARTS[p.id]);
    }
  }
  assert.deepEqual(mountainPartsByFamily('nope'), []);
  assert.deepEqual(mountainPartsByFamily(null), []);
});

// ---------------------------------------------------------------- B 山体提醒

function blankDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'MW', name: 'mountain-warnings', version: 1 },
    metrics: {},
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function mountainShape(extra = {}) {
  return {
    id: 'S1',
    kind: 'mountain',
    tool: 'MT1',
    plan: [[0, 0], [10, 0], [10, 10], [0, 10]],
    aabb: [0, 10, 0, 10, 0, 12],
    ...extra,
  };
}

test('B 提醒：出生点被山体盖住 → 报 MOUNTAIN_COVERS_SPAWN；纯函数、确定性、稳定排序', () => {
  const doc = blankDoc();
  doc.birdseye.shapes = [mountainShape()];
  doc.birdseye.markers = [{ id: 'SP1', kind: 'spawn', pos: [5, 5, 0] }];
  const model = buildModel(doc);

  const warnings = mountainWarnings(doc, model);
  assert.ok(warnings.length >= 1);
  const hit = warnings.find((w) => w.code === 'MOUNTAIN_COVERS_SPAWN');
  assert.ok(hit, '缺 MOUNTAIN_COVERS_SPAWN');
  assert.equal(hit.level, 'warn');
  assert.equal(hit.mountainId, 'MT1');
  assert.deepEqual(hit.targetIds, ['SP1']);
  assert.equal(hit.text, '山体 MT1 盖住了出生点');
  assert.deepEqual(Object.keys(hit).sort(), ['code', 'level', 'mountainId', 'targetIds', 'text']);

  // 不传 model 也报同一条
  assert.deepEqual(mountainWarnings(doc), warnings);

  // 纯函数：调用前后 doc / model 不变
  const beforeDoc = JSON.stringify(doc);
  const beforeModel = JSON.stringify(model);
  const again = mountainWarnings(doc, model);
  assert.equal(JSON.stringify(doc), beforeDoc);
  assert.equal(JSON.stringify(model), beforeModel);
  // 同输入两次输出逐字节相同
  assert.equal(JSON.stringify(again), JSON.stringify(warnings));

  // 多山体 / 多目标时稳定排序
  const multi = blankDoc();
  multi.birdseye.shapes = [
    mountainShape({ id: 'S2', tool: 'MT2', plan: [[20, 0], [30, 0], [30, 10], [20, 10]], aabb: [20, 30, 0, 10, 0, 12] }),
    mountainShape(),
  ];
  multi.birdseye.markers = [
    { id: 'SP3', kind: 'spawn', pos: [25, 5, 0] },
    { id: 'SP2', kind: 'spawn', pos: [6, 5, 0] },
    { id: 'SP1', kind: 'spawn', pos: [4, 5, 0] },
  ];
  const multiWarnings = mountainWarnings(multi);
  assert.deepEqual(multiWarnings.map((w) => w.mountainId + '|' + w.code), [
    'MT1|MOUNTAIN_COVERS_SPAWN',
    'MT2|MOUNTAIN_COVERS_SPAWN',
  ]);
  assert.deepEqual(multiWarnings[0].targetIds, ['SP1', 'SP2']);
  assert.equal(multiWarnings[0].text, '山体 MT1 盖住了出生点（SP1、SP2）');
});

test('B 提醒：水域被山体盖住 → 0 条；山体外的出生点 / 高度不交 → 0 条', () => {
  const doc = blankDoc();
  doc.birdseye.shapes = [mountainShape()];
  doc.waterBodies = [{ id: 'W1', kind: 'water', polygon: [[0, 0], [10, 0], [10, 10], [0, 10]], z: 0, surfaceZ: 1 }];
  doc.birdseye.waterBodies = [{ id: 'W2', center: [5, 5], radius: 4, z: 0 }];
  doc.areas = [{ id: 'A1', aabb: [0, 10, 0, 10, 0, 1] }];
  assert.deepEqual(mountainWarnings(doc), []);
  assert.deepEqual(mountainWarnings(doc, buildModel(doc)), []);

  // 出生点在山体外
  const outside = blankDoc();
  outside.birdseye.shapes = [mountainShape()];
  outside.birdseye.markers = [{ id: 'SP1', kind: 'spawn', pos: [50, 50, 0] }];
  assert.deepEqual(mountainWarnings(outside), []);

  // 高度区间不交：山体 [20, 30] vs 出生点 z=0（容差 0.05 也不交）
  const high = blankDoc();
  high.birdseye.shapes = [mountainShape({ aabb: [0, 10, 0, 10, 20, 30] })];
  high.birdseye.markers = [{ id: 'SP1', kind: 'spawn', pos: [5, 5, 0] }];
  assert.deepEqual(mountainWarnings(high), []);

  // 高度容差 0.05：山体底面 0.04 仍算相交，0.06 不算
  const tolIn = blankDoc();
  tolIn.birdseye.shapes = [mountainShape({ aabb: [0, 10, 0, 10, 0.04, 12] })];
  tolIn.birdseye.markers = [{ id: 'SP1', kind: 'spawn', pos: [5, 5, 0] }];
  assert.equal(mountainWarnings(tolIn).length, 1);
  const tolOut = blankDoc();
  tolOut.birdseye.shapes = [mountainShape({ aabb: [0, 10, 0, 10, 0.06, 12] })];
  tolOut.birdseye.markers = [{ id: 'SP1', kind: 'spawn', pos: [5, 5, 0] }];
  assert.deepEqual(mountainWarnings(tolOut), []);
});

test('B 提醒：门洞 / 通道·桥梁·窄檐 / 楼梯各自 code 正确（有构件时）', () => {
  const doc = blankDoc();
  doc.birdseye.shapes = [
    mountainShape(),
    { id: 'SD', kind: 'door', tool: 'TD', aabb: [2, 4, 4, 4.3, 0, 2.2] },
    { id: 'SC', kind: 'floor', tool: 'TC', aabb: [4, 8, 2, 4, 0, 0.3] },
    { id: 'SS', kind: 'stair', tool: 'TS', aabb: [1, 3, 1, 3, 0, 3] },
  ];
  doc.birdseye.tools = [
    { id: 'TD', type: 'door', center: [3, 4], axis: 'x', width: 2, height: 2.2, thickness: 0.2, z: 0 },
    { id: 'TC', type: 'corridor', path: [[4, 3, 0], [8, 3, 0]], width: 2, z: 0 },
    { id: 'TS', type: 'stair', path: [[1, 1], [3, 1]], width: 1.2, z: 0 },
  ];
  const warnings = mountainWarnings(doc, buildModel(doc));
  const codes = warnings.map((w) => w.code).sort();
  assert.deepEqual(codes, ['MOUNTAIN_COVERS_DOOR', 'MOUNTAIN_COVERS_PATH', 'MOUNTAIN_COVERS_STAIR', 'MOUNTAIN_COVERS_SPAWN'].slice(0, 3));
  assert.deepEqual(warnings.find((w) => w.code === 'MOUNTAIN_COVERS_DOOR').targetIds, ['TD']);
  assert.deepEqual(warnings.find((w) => w.code === 'MOUNTAIN_COVERS_PATH').targetIds, ['TC']);
  assert.deepEqual(warnings.find((w) => w.code === 'MOUNTAIN_COVERS_STAIR').targetIds, ['TS']);
  assert.match(warnings.find((w) => w.code === 'MOUNTAIN_COVERS_DOOR').text, /门洞/);
  assert.match(warnings.find((w) => w.code === 'MOUNTAIN_COVERS_PATH').text, /通道/);
  assert.match(warnings.find((w) => w.code === 'MOUNTAIN_COVERS_STAIR').text, /楼梯/);

  // 无构件（只有工具记录）也能认出来
  const bare = blankDoc();
  bare.birdseye.shapes = [mountainShape()];
  bare.birdseye.tools = [
    { id: 'TC2', type: 'bridge', path: [[2, 5, 0], [8, 5, 0]], width: 2, z: 0 },
    { id: 'TL2', type: 'ledge', center: [5, 5], axis: 'x', width: 2, depth: 1, height: 2, z: 0 },
  ];
  const bareWarnings = mountainWarnings(bare);
  assert.deepEqual(bareWarnings.map((w) => w.code), ['MOUNTAIN_COVERS_PATH']);
  assert.deepEqual(bareWarnings[0].targetIds, ['TC2', 'TL2']);
  assert.match(bareWarnings[0].text, /桥梁、窄檐/);
});

test('B 提醒：脏输入不抛异常（null / 空 / 坏几何）', () => {
  assert.deepEqual(mountainWarnings(null), []);
  assert.deepEqual(mountainWarnings(undefined, null), []);
  assert.deepEqual(mountainWarnings({}, {}), []);
  const dirty = blankDoc();
  dirty.birdseye.shapes = [
    null,
    { id: 'S1', kind: 'mountain' },
    { id: 'S2', kind: 'mountain', plan: [[0, 0], [1, 1]], aabb: [0, 1, 0, 1, 0, 1] },
    { id: 'S3', kind: 'mountain', plan: [[0, 0], [10, 0], [10, 10], [0, 10]], aabb: [0, 10, 0, 'x', 0, 12] },
    { id: 'S4', kind: 'mountain', plan: 'bad', aabb: [0, 10, 0, 10, 0, 12] },
  ];
  dirty.birdseye.markers = [null, { kind: 'spawn', pos: [5, 5, 0] }, { id: 'SP2', kind: 'spawn', pos: 'bad' }];
  dirty.birdseye.tools = [null, { id: 'T1', type: 'corridor' }, { id: 'T2', type: 'door' }];
  assert.deepEqual(mountainWarnings(dirty), []);
});

// ---------------------------------------------------------------- C buildModel 透传

test('C buildModel：透传 collision / mountain，现有字段与行为不变', () => {
  const doc = blankDoc();
  const collision = { v: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], t: [[0, 1, 2]] };
  const mountain = { partIds: ['mountain.peak.a'], landform: 'peak', seed: 7 };
  const mesh = { v: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], t: [[0, 1, 2]] };
  doc.birdseye.shapes = [{
    id: 'S1',
    kind: 'mountain',
    areaId: 'A1',
    aabb: [0, 10, 0, 10, 0, 12],
    rot: 0,
    group: 'tool:T1',
    tool: 'T1',
    part: 'body',
    polygon: [[0, 0], [10, 0], [10, 10], [0, 10]],
    slope: 8,
    mesh,
    plan: [[0, 0], [10, 0], [10, 10], [0, 10]],
    collision,
    mountain,
  }];
  const model = buildModel(doc);
  const s = model.shapes[0];
  assert.deepEqual(s.collision, collision);
  assert.deepEqual(s.mountain, mountain);
  assert.deepEqual(s.polygon, [[0, 0], [10, 0], [10, 10], [0, 10]]);
  assert.equal(s.slope, 8);
  assert.deepEqual(s.mesh, mesh);
  assert.deepEqual(s.plan, [[0, 0], [10, 0], [10, 10], [0, 10]]);
  assert.equal(s.kind, 'mountain');
  assert.deepEqual(s.aabb, [0, 10, 0, 10, 0, 12]);
  assert.equal(s.tool, 'T1');
  assert.equal(s.part, 'body');
  assert.equal(s.group, 'tool:T1');
  assert.equal(s.areaId, 'A1');

  // 缺失 / 坏值 → null
  const plain = blankDoc();
  plain.birdseye.shapes = [
    { id: 'P1', kind: 'floor', aabb: [0, 2, 0, 2, 0, 0.2] },
    { id: 'P2', kind: 'mountain', aabb: [0, 2, 0, 2, 0, 3], collision: { v: [] }, mountain: 'bad' },
    { id: 'P3', kind: 'mountain', aabb: [0, 2, 0, 2, 0, 3], collision: { v: 'x', t: [] }, mountain: null },
  ];
  const plainModel = buildModel(plain);
  assert.equal(plainModel.shapes[0].collision, null);
  assert.equal(plainModel.shapes[0].mountain, null);
  assert.equal(plainModel.shapes[1].collision, null);
  assert.equal(plainModel.shapes[1].mountain, null);
  assert.equal(plainModel.shapes[2].collision, null);
  assert.equal(plainModel.shapes[2].mountain, null);
});

// ---------------------------------------------------------------- D 剔除挂接导出

test('D 山体剔除：CUT_MOUNTAIN_HOST_TYPES / isMountainCutTool', () => {
  assert.deepEqual(CUT_MOUNTAIN_HOST_TYPES, ['mountain']);
  const host = { id: 'MT1', type: 'mountain' };
  const cut = { type: 'cut', center: [1, 2, 0], yaw: 0, width: 1, height: 1, host: { tool: 'MT1' } };
  assert.equal(isMountainCutTool(cut, host), true);
  assert.equal(isMountainCutTool(cut, { id: 'MT1', type: 'room' }), false);
  assert.equal(isMountainCutTool(cut, null), false);
  assert.equal(isMountainCutTool(cut, undefined), false);
  assert.equal(isMountainCutTool(cut, { type: 'mountain' }), false, 'hostTool 缺 id');
  assert.equal(isMountainCutTool({ ...cut, host: { tool: 'MT2' } }, host), false, 'host 对不上');
  assert.equal(isMountainCutTool({ ...cut, host: null }, host), false);
  assert.equal(isMountainCutTool({ ...cut, type: 'wall' }, host), false);
  assert.equal(isMountainCutTool(null, host), false);
});

test('D 山体剔除：mountainCutOf 映射与非法输入', () => {
  assert.deepEqual(
    mountainCutOf({ type: 'cut', center: [5, 6, 99], yaw: 30, width: 2, height: 1.5 }),
    { cx: 5, cy: 6, yaw: 30, w: 2, h: 1.5, depth: Infinity },
  );
  // depth：有限正数 → 原值；缺省 / null / Infinity → 挖穿；≤0 / 非有限 → null
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, depth: 3 }).depth, 3);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, depth: null }).depth, Infinity);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, depth: undefined }).depth, Infinity);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, depth: Infinity }).depth, Infinity);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, depth: 0 }), null);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, depth: -2 }), null);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, depth: NaN }), null);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, depth: -Infinity }), null);
  // yaw 缺省 0；坏 yaw → null
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1 }).yaw, 0);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, yaw: Infinity }), null);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 1, yaw: 'oops' }), null);
  // center / width / height 非法 → null
  assert.equal(mountainCutOf(null), null);
  assert.equal(mountainCutOf({ width: 1, height: 1 }), null);
  assert.equal(mountainCutOf({ center: [0], width: 1, height: 1 }), null);
  assert.equal(mountainCutOf({ center: [NaN, 0], width: 1, height: 1 }), null);
  assert.equal(mountainCutOf({ center: [0, Infinity], width: 1, height: 1 }), null);
  assert.equal(mountainCutOf({ center: [0, 0], width: 0, height: 1 }), null);
  assert.equal(mountainCutOf({ center: [0, 0], width: -1, height: 1 }), null);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: 0 }), null);
  assert.equal(mountainCutOf({ center: [0, 0], width: 1, height: NaN }), null);
  // 不读 center[2]
  assert.deepEqual(
    mountainCutOf({ center: [1, 2, NaN], width: 1, height: 1 }),
    { cx: 1, cy: 2, yaw: 0, w: 1, h: 1, depth: Infinity },
  );
});

test('D 现有剔除函数行为不变：isCutTool / cutFrameOf / cutBoxOf / subtractCutFromParts', () => {
  const tool = { type: 'cut', center: [5, 2, 1.5], yaw: 30, width: 2, height: 1.2, host: null };
  assert.equal(isCutTool(tool), true);
  assert.equal(isCutTool({ ...tool, width: 0 }), false);
  assert.equal(isCutTool({ ...tool, center: [0, 0] }), false);
  assert.equal(isCutTool({ ...tool, type: 'wall' }), false);

  const f = cutFrameOf(tool);
  assert.deepEqual(f.center, [5, 2, 1.5]);
  assert.equal(f.plane, 'wall');
  assert.equal(f.width, 2);
  assert.equal(f.height, 1.2);
  assert.equal(f.depth, 1.2);
  assert.equal(f.yaw, 30);

  const box = cutBoxOf(tool);
  assert.deepEqual(box.center, [5, 2, 1.5]);
  assert.deepEqual(box.half, [1, 0.6, 0.6]);
  assert.equal(box.axes.length, 3);
  assert.equal(box.axes[2][2], 1);

  const wall = { key: 'wall:s', kind: 'wall', aabb: [3, 7, 1.9, 2.1, 0, 3] };
  const cut = { type: 'cut', center: [5, 2, 1.5], yaw: 0, width: 2, height: 1.2, host: null };
  const parts = subtractCutFromParts([wall], cut, 'c0');
  assert.ok(parts.length > 0);
  assert.ok(parts.every((p) => p.kind === 'wall'));
  // 没被切到的件原样返回
  const far = { key: 'wall:far', kind: 'wall', aabb: [20, 22, 1.9, 2.1, 0, 3] };
  assert.deepEqual(subtractCutFromParts([far], cut, 'c0'), [far]);
});

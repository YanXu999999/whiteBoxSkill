// 关卡骨架纯函数单测：skeletonModel 过滤 / bounds、地板坡度、通道坡度、落点、出生点。
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildModel } from '../src/shared/model.js';
import { makeObb, obbAxes, obbAabb } from '../src/shared/obb.js';
import {
  SKELETON_TOOL_TYPES, SKELETON_MARKER_KINDS, isSkeletonTool, skeletonModel,
  roomTiltSlopeDeg, skeletonWarnings, spawnCount, canAddSpawn,
} from '../src/shared/skeleton.js';

function blankDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'SK01', name: '骨架单测', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96, maxSlopeDeg: 44 },
    coordinates: { snapCm: 10 },
    areas: [{ id: 'A1', name: '大区域', aabb: [0, 40, 0, 30, 0, 6] }],
    birdseye: { shapes: [], markers: [], tools: [] },
  };
}

function landingDoc({ shapes = [], markers = [], tools = [] } = {}) {
  const doc = blankDoc();
  doc.areas = [];
  doc.birdseye = { shapes, markers, tools };
  return doc;
}

function landing(id) {
  return { id: `landing:${id}`, kind: 'landing', target: { type: 'marker', id }, message: '不在地面上' };
}

// ---------------------------------------------------------------- 常量 / 判定

test('骨架类型常量与 isSkeletonTool', () => {
  assert.deepEqual(SKELETON_TOOL_TYPES, ['room', 'polyroom', 'platform', 'polyplatform', 'corridor']);
  assert.deepEqual(SKELETON_MARKER_KINDS, ['spawn', 'checkpoint']);
  for (const type of SKELETON_TOOL_TYPES) assert.equal(isSkeletonTool({ type }), true, type);
  for (const type of ['door', 'window', 'decor', 'stair', 'bridge', 'ledge', 'prop', '']) {
    assert.equal(isSkeletonTool({ type }), false, type);
  }
  assert.equal(isSkeletonTool(null), false);
  assert.equal(isSkeletonTool(undefined), false);
  assert.equal(isSkeletonTool({}), false);
});

// ---------------------------------------------------------------- skeletonModel

function fullDoc() {
  const doc = blankDoc();
  doc.flow = { nodes: [{ id: 'N1', heightMin: 0, heightMax: 5 }] };
  doc.encounters = [{ id: 'E1', name: '遭遇', triggerBox: { center: [1, 1, 1], size: [2, 2, 2] }, waveCount: 1 }];
  doc.triggerZones = [{ id: 'Z1', box: { center: [1, 1, 1], size: [2, 2, 2] }, targets: [], conditions: [] }];
  doc.waterBodies = [{ id: 'W1', kind: 'lake', polygon: [[0, 0], [1, 0], [0, 1]], level: 0 }];
  doc.terrain = { anything: true };
  doc.guides = [{ id: 'G1', name: '引导', pos: [1, 1, 1] }];
  doc.guideCategories = [{ id: 'C1', name: '分类', color: '#8fa8c8' }];
  doc.birdseye.tools = [
    { id: 'T1', type: 'room', areaId: 'A1', center: [2, 2], w: 4, d: 4, z: 0, wallHeight: 3 },
    { id: 'T2', type: 'platform', areaId: 'A1', center: [7, 2], w: 4, d: 4, z: 0 },
    { id: 'T3', type: 'corridor', areaId: 'A1', z: 0, path: [[0, 5, 0], [1, 6, 0]] },
    { id: 'T4', type: 'door', areaId: 'A1', center: [0, 4.2], width: 1.2, height: 2.2 },
    { id: 'T5', type: 'decor', areaId: 'A1', center: [22, 22], z: 0 },
    { id: 'T6', type: 'stair', areaId: 'A1', center: [30, 30], z: 0 },
    { id: 'T7', type: 'polyroom', areaId: 'A1', polygon: [[0, 5], [1, 5], [1, 6]], z: 0, wallHeight: 3 },
    { id: 'T8', type: 'polyplatform', areaId: 'A1', polygon: [[6, 5], [8, 5], [8, 7], [6, 7]], z: 0 },
  ];
  doc.birdseye.shapes = [
    { id: 'S1', kind: 'floor', tool: 'T1', group: 'tool:T1', aabb: [0, 4, 0, 4, 0, 0.2] },
    { id: 'S2', kind: 'wall', tool: 'T1', group: 'tool:T1', aabb: [0, 0.2, 0, 4, 0, 3] },
    { id: 'S3', kind: 'floor', tool: 'T2', group: 'tool:T2', aabb: [5, 9, 0, 4, 0, 0.3] },
    { id: 'S4', kind: 'floor', tool: 'T3', group: 'tool:T3', aabb: [0, 1, 5, 7, 0, 0.2] },
    { id: 'S5', kind: 'door', tool: 'T4', group: 'tool:T4', aabb: [-1, 2, 4, 4.2, 0, 2.2] },
    { id: 'S6', kind: 'prop', tool: 'T5', group: 'tool:T5', aabb: [20, 25, 20, 25, 0, 4] },
    { id: 'S7', kind: 'floor', tool: '', aabb: [-5, -2, 0, 2, 0, 0.2] },
    { id: 'S8', kind: 'floor', tool: 'T7', group: 'tool:T7', aabb: [0, 1, 6, 7, 0, 0.2] },
    { id: 'S9', kind: 'platform', tool: 'T8', group: 'tool:T8', aabb: [6, 8, 5, 7, 0, 0.2] },
    { id: 'S10', kind: 'stair', tool: 'T6', group: 'tool:T6', aabb: [29, 31, 29, 31, 0, 2] },
  ];
  doc.birdseye.markers = [
    { id: 'M1', kind: 'spawn', pos: [1, 1, 0.3], note: '出生' },
    { id: 'M2', kind: 'checkpoint', pos: [8, 2, 0.4] },
    { id: 'M3', kind: 'encounter', pos: [30, 30, 5] },
    { id: 'M4', kind: 'label', pos: [4, 4, 4] },
    { id: 'M5', kind: 'weird_kind', pos: [12, 12, 12] },
    { id: 'M6', kind: 'checkpoint', pos: [11, 8, 2] },
  ];
  return doc;
}

test('skeletonModel：只留五类工具及其 shapes / groups 和 spawn / checkpoint', () => {
  const doc = fullDoc();
  const issues = [{ level: 'P1', code: 'TEST', message: '示例问题', ref_id: 'S5' }];
  const model = buildModel(doc, issues, { tools: [{ id: 'preview' }], waterGeometry: { a: 1 }, waterfalls: [{ id: 'w' }] });

  // 先确认全量 model 里这些集合确实都有东西，过滤断言才有意义。
  assert.ok(model.tools.length > 5);
  assert.ok(model.shapes.length >= 10);
  assert.ok(model.markers.length === 6);
  assert.equal(model.encounters.length, 0, '遭遇战已取消，旧数据不再派生');
  assert.ok(model.triggerZones.length === 1);
  assert.ok(model.waterBodies.length === 1);
  assert.ok(model.terrain);
  assert.ok(model.preview);
  assert.ok(model.levels.length >= 1);
  assert.ok(model.bands.length === 1);
  assert.ok(model.guides.length === 1);
  assert.ok(model.guideCategories.length >= 1);
  assert.ok(model.placeholders.length > 0);
  assert.ok(model.unregisteredMarkers.length >= 1);
  assert.equal(model.issues.length, 1);
  assert.deepEqual(model.counts, { P0: 0, P1: 1, P2: 0 });
  assert.deepEqual(model.bounds, [0, 40, 0, 30, 0, 6]);

  const before = JSON.parse(JSON.stringify(model));
  const sk = skeletonModel(model);

  assert.notEqual(sk, model);
  assert.deepEqual(sk.tools.map((t) => t.id), ['T1', 'T2', 'T3', 'T7', 'T8']);
  assert.deepEqual(sk.shapes.map((s) => s.id), ['S1', 'S2', 'S3', 'S4', 'S8', 'S9']);
  assert.deepEqual(sk.markers.map((m) => m.id), ['M1', 'M2', 'M6']);
  assert.deepEqual(sk.groups.map((g) => g.id), ['tool:T1', 'tool:T2', 'tool:T3', 'tool:T7', 'tool:T8']);
  assert.equal(sk.groups[0].count, 2);
  // 组里的 tool 指向保留工具（同一份新对象，不是原 model 的引用）
  assert.equal(sk.groups.find((g) => g.id === 'tool:T1').tool, sk.tools.find((t) => t.id === 'T1'));
  assert.notEqual(sk.tools.find((t) => t.id === 'T1'), model.tools.find((t) => t.id === 'T1'));

  // areas 保留，其它集合清空 / 置空；counts 不改。
  assert.deepEqual(sk.areas, model.areas);
  assert.deepEqual(sk.metrics, model.metrics);
  for (const key of ['encounters', 'triggerZones', 'waterBodies', 'guides', 'guideCategories',
    'placeholders', 'unregisteredMarkers', 'levels', 'bands', 'issues']) {
    assert.deepEqual(sk[key], [], key);
  }
  assert.equal(sk.terrain, null);
  assert.equal(sk.preview, null);
  assert.deepEqual(sk.counts, model.counts);
  for (const value of Object.values(sk.phCounts)) assert.equal(value, 0);

  // bounds 只按保留下来的 shapes + markers 重算，比原来（按区域）收紧。
  assert.deepEqual(sk.bounds, [0, 11, 0, 8, 0, 3]);
  assert.ok(sk.bounds[1] < model.bounds[1]);
  assert.ok(sk.bounds[3] < model.bounds[3]);
  assert.ok(sk.bounds[5] < model.bounds[5]);

  // 原 model 一字未改。
  assert.deepEqual(model, before);

  // 返回的是深拷贝：改输出不影响输入。
  sk.tools[0].type = 'changed';
  sk.shapes[0].aabb[0] = -999;
  sk.shapes[0].obb = { hacked: true };
  sk.markers[1].pos[0] = -777;
  sk.areas[0].name = '改名了';
  sk.counts.P0 = 9;
  sk.legend.floor = '#000000';
  sk.metrics.maxSlopeDeg = 1;
  assert.deepEqual(model, before);
  assert.deepEqual(sk.areas[0].name, '改名了');
});

test('skeletonModel：没有 areas / 没有可显示几何时 bounds 给安全值 [0,0,0,0,0,0]', () => {
  const empty = buildModel({ schema: 'level-whitebox/1', birdseye: { shapes: [], markers: [], tools: [] } });
  assert.notDeepEqual(empty.bounds, [0, 0, 0, 0, 0, 0]); // buildModel 的兜底不是这个值
  const sk = skeletonModel(empty);
  assert.deepEqual(sk.bounds, [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(sk.tools, []);
  assert.deepEqual(sk.shapes, []);
  assert.deepEqual(sk.markers, []);
  assert.deepEqual(sk.groups, []);
  assert.deepEqual(sk.areas, []);
  assert.deepEqual(sk.counts, { P0: 0, P1: 0, P2: 0 });
});

test('skeletonModel：只有被过滤工具的 shapes 被剔除（不依赖原 tool 引用）', () => {
  const doc = blankDoc();
  doc.birdseye.tools = [
    { id: 'T1', type: 'room', center: [0, 0], w: 2, d: 2, z: 0 },
    { id: 'T4', type: 'door', center: [0, 1], width: 1, height: 2 },
  ];
  doc.birdseye.shapes = [
    { id: 'S1', kind: 'floor', tool: 'T1', group: 'tool:T1', aabb: [0, 2, 0, 2, 0, 0.2] },
    { id: 'S2', kind: 'door', tool: 'T4', group: 'tool:T4', aabb: [0, 1, 0, 1, 0, 2] },
    // 同一个 id 的 tool 名，但 shapes.tool 用的是另一个不存在的 id → 不保留
    { id: 'S3', kind: 'floor', tool: 'T99', aabb: [0, 2, 0, 2, 0, 0.2] },
  ];
  const model = buildModel(doc);
  const sk = skeletonModel(model);
  assert.deepEqual(sk.tools.map((t) => t.id), ['T1']);
  assert.deepEqual(sk.shapes.map((s) => s.id), ['S1']);
  assert.deepEqual(sk.groups.map((g) => g.id), ['tool:T1']);
  assert.deepEqual(sk.bounds, [0, 2, 0, 2, 0, 0.2]);
});

// ---------------------------------------------------------------- 地板坡度

const closeTo = (actual, expected, eps = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} != ${expected}`);
};

test('roomTiltSlopeDeg：pitch / roll 按 obbAxes 口径（yaw 不影响坡度）', () => {
  const room = { type: 'room' };
  closeTo(roomTiltSlopeDeg(room), 0);
  closeTo(roomTiltSlopeDeg({ ...room, pitch: 0, roll: 0 }), 0);
  closeTo(roomTiltSlopeDeg({ ...room, pitch: 30 }), 30);
  closeTo(roomTiltSlopeDeg({ ...room, pitch: -30 }), 30);
  closeTo(roomTiltSlopeDeg({ ...room, roll: 90 }), 90);
  closeTo(roomTiltSlopeDeg({ ...room, pitch: 30, roll: 90 }), 90);
  closeTo(roomTiltSlopeDeg({ ...room, pitch: 45, roll: 45 }), 60);
  closeTo(roomTiltSlopeDeg({ ...room, pitch: 90 }), 90);
  closeTo(roomTiltSlopeDeg({ ...room, pitch: 360 }), 0);
  closeTo(roomTiltSlopeDeg({ ...room, pitch: 390 }), 30);
  closeTo(roomTiltSlopeDeg({ ...room, roll: -90 }), 90);
  // yaw 只转水平朝向，不改变坡度
  closeTo(roomTiltSlopeDeg({ ...room, yaw: 137, pitch: 30 }), 30);
  closeTo(roomTiltSlopeDeg({ ...room, yaw: -53, pitch: 30, roll: 60 }),
    roomTiltSlopeDeg({ ...room, pitch: 30, roll: 60 }));
  // 与 obbAxes 的法向口径一致
  const obb = { center: [0, 0, 0], size: [1, 1, 1], yaw: 25, pitch: 35, roll: 40 };
  const w = obbAxes(obb)[2];
  closeTo(roomTiltSlopeDeg({ ...room, pitch: 35, roll: 40 }), Math.acos(Math.abs(w[2])) * 180 / Math.PI);
});

test('roomTiltSlopeDeg：四类都算；其它类型 / 缺省 / 坏值返回 0', () => {
  for (const type of ['room', 'polyroom', 'platform', 'polyplatform']) {
    closeTo(roomTiltSlopeDeg({ type, pitch: 30 }), 30);
    closeTo(roomTiltSlopeDeg({ type, roll: 30 }), 30);
  }
  for (const type of ['corridor', 'door', 'decor', 'stair', 'prop', '']) {
    closeTo(roomTiltSlopeDeg({ type, pitch: 60, roll: 60 }), 0);
  }
  assert.equal(roomTiltSlopeDeg(null), 0);
  assert.equal(roomTiltSlopeDeg(undefined), 0);
  closeTo(roomTiltSlopeDeg({ type: 'room', pitch: NaN, roll: undefined }), 0);
  closeTo(roomTiltSlopeDeg({ type: 'room', pitch: 'oops', roll: 'oops' }), 0);
});

// ---------------------------------------------------------------- 通道坡度

test('通道坡度：在 / 不在上限（30° 不报、52° 报），id / target / 文案按约定', () => {
  const slope52 = 10 * Math.tan(52 * Math.PI / 180);
  const slope30 = 10 * Math.tan(30 * Math.PI / 180);
  const doc = blankDoc();
  doc.birdseye.tools = [
    { id: 'T1', type: 'corridor', z: 0, path: [[0, 0, 0], [20, 0, 0], [30, 0, slope52]] },
    { id: 'T2', type: 'corridor', z: 0, path: [[0, 0, 0], [10, 0, slope30]] },
  ];
  const warnings = skeletonWarnings(doc);
  assert.deepEqual(warnings, [{
    id: 'slope:tool:T1:1',
    kind: 'slope',
    target: { type: 'group', id: 'tool:T1' },
    message: '这段坡 52°，上限 44°',
  }]);
});

test('通道坡度：刚好在上限不报；略超按段报（44.1°）；上限 / 角度保留 1 位小数去掉 .0', () => {
  const at44 = 10 * Math.tan(44 * Math.PI / 180);
  const over441 = 10 * Math.tan(44.1 * Math.PI / 180);
  const doc = blankDoc();
  doc.birdseye.tools = [
    { id: 'T1', type: 'corridor', z: 0, path: [[0, 0, 0], [10, 0, at44]] },
    { id: 'T2', type: 'corridor', z: 0, path: [[0, 0, 0], [10, 0, over441]] },
  ];
  const warnings = skeletonWarnings(doc);
  assert.deepEqual(warnings.map((w) => w.id), ['slope:tool:T2:0']);
  assert.equal(warnings[0].message, '这段坡 44.1°，上限 44°');

  // 上限读这关原值（度）：改成 30 → 同一条坡的文案带 30；改成 60 → 不报。
  doc.metrics.maxSlopeDeg = 30;
  const overWarn = skeletonWarnings(doc).find((w) => w.id === 'slope:tool:T2:0');
  assert.equal(overWarn.message, '这段坡 44.1°，上限 30°');
  assert.equal(skeletonWarnings(doc).find((w) => w.id === 'slope:tool:T1:0').message, '这段坡 44°，上限 30°');
  doc.metrics.maxSlopeDeg = 60;
  assert.deepEqual(skeletonWarnings(doc), []);
  delete doc.metrics.maxSlopeDeg; // 缺省 44
  assert.deepEqual(skeletonWarnings(doc).map((w) => w.id), ['slope:tool:T2:0']);
});

test('通道坡度：多点逐段检查、按段号顺序；水平距为 0 跳过；点 z 缺省取 tool.z', () => {
  // 段 0: 0 → 30°；段 1: 30° → 45°（报）；段 2: 水平距 0 跳过；段 3: 同高 → 平。
  const doc = blankDoc();
  const z30 = 10 * Math.tan(30 * Math.PI / 180);
  doc.birdseye.tools = [{
    id: 'T1', type: 'corridor', z: 0,
    path: [[0, 0, 0], [10, 0, z30], [20, 0, z30 + 10], [20, 0, z30 + 10], [30, 0, z30 + 10]],
  }];
  const warnings = skeletonWarnings(doc);
  assert.deepEqual(warnings.map((w) => w.id), ['slope:tool:T1:1']);
  assert.equal(warnings[0].message, '这段坡 45°，上限 44°');

  // 点只有 [x,y]：z 取 tool.z。z=5，点 0 缺 z → 5，点 1 z=5 → 平；点 2 z=10 → run 5, dz 5 → 45° 报。
  const fallback = blankDoc();
  fallback.birdseye.tools = [{
    id: 'T9', type: 'corridor', z: 5, path: [[0, 0], [5, 0, 5], [10, 0, 10]],
  }];
  const fbWarnings = skeletonWarnings(fallback);
  assert.deepEqual(fbWarnings.map((w) => w.id), ['slope:tool:T9:1']);
  assert.equal(fbWarnings[0].message, '这段坡 45°，上限 44°');
});

test('通道 / 房间坡度：tools 顺序 + 段号，非骨架类型不报', () => {
  const doc = blankDoc();
  doc.birdseye.tools = [
    { id: 'T1', type: 'corridor', z: 0, path: [[0, 0, 0], [1, 0, 1], [2, 0, 2]] }, // 两段都是 45°
    { id: 'T2', type: 'room', pitch: 52, roll: 0 },
    { id: 'T3', type: 'polyroom', pitch: 30, roll: 0 },
    { id: 'T4', type: 'platform', pitch: 0, roll: 90 },
    { id: 'T5', type: 'polyplatform', pitch: 30, roll: 0 },
    { id: 'T6', type: 'corridor', z: 0, path: [[0, 0, 0], [10, 0, 0]], pitch: 70 },
    { id: 'T7', type: 'door', pitch: 80 },
    { id: 'T8', type: 'stair', pitch: 80 },
  ];
  const warnings = skeletonWarnings(doc);
  assert.deepEqual(warnings.map((w) => w.id), ['slope:tool:T1:0', 'slope:tool:T1:1', 'slope:tool:T2', 'slope:tool:T4']);
  assert.deepEqual(warnings[0], {
    id: 'slope:tool:T1:0', kind: 'slope', target: { type: 'group', id: 'tool:T1' }, message: '这段坡 45°，上限 44°',
  });
  assert.deepEqual(warnings[2], {
    id: 'slope:tool:T2', kind: 'slope', target: { type: 'group', id: 'tool:T2' }, message: '地板坡度 52°，上限 44°',
  });
  assert.equal(warnings[3].message, '地板坡度 90°，上限 44°');

  // 传 buildModel 的 model：用 model.tools（按 id 排序）算，结果一致。
  const model = buildModel(doc);
  assert.deepEqual(skeletonWarnings(doc, model), warnings);
  const beforeDoc = JSON.stringify(doc);
  skeletonWarnings(doc, model);
  assert.equal(JSON.stringify(doc), beforeDoc);
});

// ---------------------------------------------------------------- 落点

test('落点：水平 floor / platform 顶面（xy ±0.05、z ±0.25 含边界），超出容差报不在地面上', () => {
  const shapes = [
    { id: 'S1', kind: 'floor', aabb: [0, 4, 0, 2, 0, 3] },
    { id: 'S2', kind: 'platform', aabb: [10, 12, 0, 2, 0, 1] },
  ];
  const markers = [
    { id: 'M1', kind: 'spawn', pos: [2, 1, 3] },               // 顶面正中
    { id: 'M2', kind: 'checkpoint', pos: [4.05, 2.05, 3.25] }, // 容差边界：站得住
    { id: 'M3', kind: 'checkpoint', pos: [4.06, 1, 3] },       // x 超容差
    { id: 'M4', kind: 'checkpoint', pos: [2, 1, 3.26] },       // z 超容差
    { id: 'M5', kind: 'checkpoint', pos: [11, 1, 1.1] },       // platform 顶面附近
  ];
  const doc = landingDoc({ shapes, markers });
  assert.deepEqual(skeletonWarnings(doc), [landing('M3'), landing('M4')]);
});

test('落点：带 obb 的斜地板按局部三轴判定（斜面上的点站得住，世界 AABB 顶面不算）', () => {
  const obb = makeObb({ center: [0, 1, 2], size: [4, 4, 0.5], yaw: 20, pitch: 30, roll: 10 });
  const shape = { id: 'S1', kind: 'floor', aabb: obbAabb(obb), obb };
  const [u, v, w] = obbAxes(obb);
  const top = (su, sv, lift = 0) => [0, 1, 2].map((i) => obb.center[i]
    + su * u[i] + sv * v[i] + (obb.size[2] / 2 + lift) * w[i]);

  const onTop = top(1.5, -1.2);        // 斜顶面上的点
  const lifted = top(1.5, -1.2, 0.3);  // 沿法向抬 0.3 m：超出 0.25 容差
  const aabbTop = [onTop[0], onTop[1], obbAabb(obb)[5]]; // 世界 AABB 的顶面高度，但不在斜面上
  assert.ok(Math.abs(onTop[2] - aabbTop[2]) > 0.3, '测试点应离 AABB 顶面足够远');

  const doc = landingDoc({
    shapes: [shape],
    markers: [
      { id: 'M1', kind: 'spawn', pos: onTop },
      { id: 'M2', kind: 'checkpoint', pos: lifted },
      { id: 'M3', kind: 'checkpoint', pos: aabbTop },
      { id: 'M4', kind: 'checkpoint', pos: top(-1.8, 1.8, 0.2) }, // 法向容差内，站得住
    ],
  });
  assert.deepEqual(skeletonWarnings(doc).map((w) => w.id), ['landing:M2', 'landing:M3']);

  // 同样的坐标如果只按 AABB 判就会被当成站得住 → 说明 obb 分支真的生效了。
  const aabbOnly = landingDoc({
    shapes: [{ id: 'S1', kind: 'floor', aabb: obbAabb(obb) }],
    markers: [{ id: 'M3', kind: 'checkpoint', pos: aabbTop }],
  });
  assert.deepEqual(skeletonWarnings(aabbOnly), []);
});

test('落点：无 shape / 悬空 / 只有墙面顶 → 按 markers 顺序报；只认 floor / platform', () => {
  const doc = landingDoc({
    markers: [
      { id: 'M3', kind: 'checkpoint', pos: [2, 1, 3] },
      { id: 'M1', kind: 'spawn', pos: [0, 0, 10] },
      { id: 'M2', kind: 'encounter', pos: [0, 0, 10] },
      { id: 'M4', kind: 'label', pos: [0, 0, 10] },
    ],
  });
  assert.deepEqual(skeletonWarnings(doc), [landing('M3'), landing('M1')]);

  const wallOnly = landingDoc({
    shapes: [
      { id: 'W1', kind: 'wall', aabb: [0, 4, 0, 4, 0, 3] },
      { id: 'D1', kind: 'door', aabb: [0, 4, 0, 4, 0, 3] },
      { id: 'R1', kind: 'ramp', aabb: [0, 4, 0, 4, 0, 3] },
      { id: 'T1', kind: 'stair', aabb: [0, 4, 0, 4, 0, 3] },
    ],
    markers: [{ id: 'M1', kind: 'spawn', pos: [2, 2, 3] }, { id: 'M2', kind: 'checkpoint', pos: [2, 2, 3] }],
  });
  assert.deepEqual(skeletonWarnings(wallOnly), [landing('M1'), landing('M2')]);
});

test('落点：传了 model 用 model.shapes；不传则从 doc.birdseye.shapes 自己挑', () => {
  const doc = landingDoc({
    shapes: [{ id: 'S1', kind: 'floor', aabb: [0, 4, 0, 4, 0, 3] }],
    markers: [{ id: 'M1', kind: 'spawn', pos: [2, 2, 3] }],
  });
  assert.deepEqual(skeletonWarnings(doc), []);
  const model = buildModel(doc);
  assert.deepEqual(skeletonWarnings(doc, model), []);

  // model.shapes 里没有可站的地板（比如传了 skeletonModel 过滤后的模型）→ 就按它报落点。
  const filtered = skeletonModel(model);
  assert.equal(filtered.shapes.length, 0);
  assert.deepEqual(skeletonWarnings(doc, filtered), [landing('M1')]);
});

test('落点：坡度和落点一起返回时，先坡度（tools 顺序）后落点（markers 顺序）', () => {
  const doc = landingDoc({
    tools: [{ id: 'T1', type: 'room', pitch: 60 }],
    shapes: [{ id: 'S1', kind: 'floor', tool: 'T1', aabb: [0, 4, 0, 4, 0, 1] }],
    markers: [
      { id: 'M2', kind: 'checkpoint', pos: [2, 2, 0.9] },
      { id: 'M1', kind: 'spawn', pos: [2, 2, 8] },
    ],
  });
  const warnings = skeletonWarnings(doc);
  assert.deepEqual(warnings.map((w) => w.id), ['slope:tool:T1', 'landing:M1']);
  assert.deepEqual(warnings.map((w) => w.kind), ['slope', 'landing']);
});

// ---------------------------------------------------------------- 出生点

test('spawnCount / canAddSpawn：0 可加，1 / 2 都不能再加；checkpoint 不计', () => {
  const doc = (markers) => landingDoc({ markers });
  const spawn = (id) => ({ id, kind: 'spawn', pos: [0, 0, 0] });
  const checkpoint = (id) => ({ id, kind: 'checkpoint', pos: [0, 0, 0] });

  assert.equal(spawnCount(doc([])), 0);
  assert.equal(canAddSpawn(doc([])), true);

  assert.equal(spawnCount(doc([checkpoint('C1'), checkpoint('C2')])), 0);
  assert.equal(canAddSpawn(doc([checkpoint('C1'), checkpoint('C2')])), true);

  assert.equal(spawnCount(doc([spawn('M1')])), 1);
  assert.equal(canAddSpawn(doc([spawn('M1')])), false);

  const twoSpawns = doc([spawn('M1'), checkpoint('C1'), spawn('M2')]);
  assert.equal(spawnCount(twoSpawns), 2);
  assert.equal(canAddSpawn(twoSpawns), false);

  // 旧关卡已有多条：不删、不额外提示（只有原本的落点提醒），只是不能再新增。
  assert.deepEqual(skeletonWarnings(twoSpawns).map((w) => w.id), ['landing:M1', 'landing:C1', 'landing:M2']);
  assert.equal(skeletonModel(buildModel(twoSpawns)).markers.filter((m) => m.kind === 'spawn').length, 2);

  assert.equal(spawnCount(null), 0);
  assert.equal(canAddSpawn(null), true);
  assert.equal(spawnCount({}), 0);
  assert.equal(canAddSpawn({}), true);
});

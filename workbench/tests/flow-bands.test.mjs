// 楼层 = 流程图节点的**手填高度区间**（1F / 2F…）：
// 带怎么排、z 归哪条带（重叠取 min 最大）、带外怎么算、带外数据怎么删。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  explicitIntervalOf, bandsFromNodes, bandsOfDoc, diffBands, bandIndexForZ, bandLayerForZ,
} from '../src/shared/flow-bands.js';
import {
  buildModel, deriveLevels, levelIndexFor, shapeLevelIndexFor,
} from '../src/shared/model.js';
import {
  planFloorRemoval, planOutOfBandRemoval, planRemovedBandsRemoval, applyFloorRemoval, cloneDoc,
} from '../src/shared/edit.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const load = (name) => JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8'));
const L01 = load('L01_Level.json');
const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');

/** 一道 5 层关卡：区间带覆盖 -12 ~ 48 m（和 user101 的口径一致）。 */
function bandDoc() {
  const doc = cloneDoc(L01);
  doc.flow.nodes = [
    { id: 'N1', label: '下井', areaId: 'A1', heightMin: -12, heightMax: 0 },
    { id: 'N2', label: '主街', areaId: 'A2', heightMin: 0, heightMax: 12 },
    { id: 'N3', label: '环廊', areaId: 'A3', heightMin: 12, heightMax: 36 },
    { id: 'N4', label: '塔顶', areaId: 'A4', heightMin: 36, heightMax: 48 },
  ];
  return doc;
}

test('手填区间才定义楼层：heightMin/heightMax → 单值 height → 都没有', () => {
  assert.deepEqual(explicitIntervalOf({ heightMin: 0, heightMax: 8 }), [0, 8]);
  assert.deepEqual(explicitIntervalOf({ heightMin: 6, heightMax: 6 }), [6, 6]);
  assert.deepEqual(explicitIntervalOf({ heightMin: -12, heightMax: 0 }), [-12, 0], '地下层下限可以是负数');
  assert.deepEqual(explicitIntervalOf({ height: 30 }), [30, 30]);
  assert.equal(explicitIntervalOf({ heightMin: 8, heightMax: 0 }), null, '下限 > 上限不算');
  assert.equal(explicitIntervalOf({ areaId: 'A1' }), null, '退回区域 Z 的节点不进带');
});

test('带：去重 + 按 (min,max) 升序排名 1F/2F…；一条手填都没有 → 空', () => {
  const bands = bandsFromNodes([
    { heightMin: 5, heightMax: 30 },
    { heightMin: 0, heightMax: 10 },
    { heightMin: 0, heightMax: 10 },
    { areaId: 'A1' },
    { height: 40 },
  ]);
  assert.deepEqual(bands.map((band) => [band.layer, band.min, band.max]), [
    ['1F', 0, 10],
    ['2F', 5, 30],
    ['3F', 40, 40],
  ]);
  assert.deepEqual(bandsOfDoc({ flow: { nodes: [{ id: 'N1' }] } }), [], '没手填 → 不定义楼层');
});

test('楼层带按高度范围认身份：加节点新开区间 → 多一条带；已有带改名不算新增 / 删除', () => {
  const before = bandsFromNodes([{ heightMin: 0, heightMax: 10 }, { heightMin: 20, heightMax: 30 }]);
  const inserted = bandsFromNodes([
    { heightMin: 0, heightMax: 10 }, { heightMin: 12, heightMax: 15 }, { heightMin: 20, heightMax: 30 },
  ]);
  const diff = diffBands(before, inserted);
  assert.deepEqual(diff.added.map((band) => [band.layer, band.min, band.max]), [['2F', 12, 15]]);
  assert.equal(diff.removed.length, 0);
  assert.deepEqual(diff.kept.map((item) => [item.from.layer, item.to.layer]), [['1F', '1F'], ['2F', '3F']]);
  // 同一个区间再来一个节点不产生新带：节点数变多，带仍是那两条
  const same = bandsFromNodes([
    { heightMin: 0, heightMax: 10 }, { heightMin: 0, heightMax: 10 },
    { heightMin: 20, heightMax: 30 }, { heightMin: 20, heightMax: 30 },
  ]);
  assert.deepEqual(same.map((band) => band.layer), ['1F', '2F']);
  assert.deepEqual(diffBands(before, same), { added: [], removed: [], kept: [
    { from: before[0], to: same[0] }, { from: before[1], to: same[1] },
  ] });
  // 删中间的带：后面的 3F 改叫 2F，但范围 20~30 还在 → 不算删除
  const middleGone = bandsFromNodes([{ heightMin: 0, heightMax: 10 }, { heightMin: 20, heightMax: 30 }]);
  const drop = diffBands(inserted, middleGone);
  assert.deepEqual(drop.removed.map((band) => [band.layer, band.min, band.max]), [['2F', 12, 15]]);
  assert.deepEqual(drop.kept.map((item) => [item.from.layer, item.to.layer]), [['1F', '1F'], ['3F', '2F']]);
});

test('删节点后白盒只删真正消失的带：原 3F 改叫 2F 时，z 20~30 的数据一处都不动', () => {
  const doc = {
    flow: { nodes: [
      { id: 'N1', heightMin: 0, heightMax: 10 },
      { id: 'N3', heightMin: 20, heightMax: 30 },
    ] },
    areas: [
      { id: 'A1', name: '地面', aabb: [0, 4, 0, 4, 5, 6] },
      { id: 'A2', name: '中段', aabb: [0, 4, 0, 4, 15, 16] },
      { id: 'A3', name: '高层', aabb: [0, 4, 0, 4, 25, 26] },
    ],
    birdseye: {
      shapes: [
        { id: 'S1', kind: 'floor', aabb: [0, 2, 0, 2, 5, 6] },
        { id: 'S2', kind: 'floor', aabb: [0, 2, 0, 2, 15, 16] },
        { id: 'S3', kind: 'floor', aabb: [0, 2, 0, 2, 25, 26] },
      ],
      markers: [
        { id: 'M1', kind: 'spawn', pos: [1, 1, 5] },
        { id: 'M2', kind: 'spawn', pos: [1, 1, 15] },
        { id: 'M3', kind: 'spawn', pos: [1, 1, 25] },
      ],
    },
  };
  const oldBands = bandsFromNodes([
    { heightMin: 0, heightMax: 10 }, { heightMin: 12, heightMax: 18 }, { heightMin: 20, heightMax: 30 },
  ]);
  const newBands = bandsFromNodes([{ heightMin: 0, heightMax: 10 }, { heightMin: 20, heightMax: 30 }]);
  assert.deepEqual(newBands.map((band) => band.layer), ['1F', '2F'], '原 3F 现在是 2F');
  const plan = planRemovedBandsRemoval(doc, oldBands, newBands);
  assert.equal(plan.kind, 'removedBands');
  assert.deepEqual(plan.removedBands.map((band) => [band.layer, band.min, band.max]), [['2F', 12, 18]]);
  assert.deepEqual(plan.areas.map((area) => area.id), ['A2'], '只有消失的 12~18 那条带里的区域被收');
  assert.deepEqual(plan.shapes.map((shape) => shape.id), ['S2'], 'z 25 的原 3F 数据还在新 2F 带里，必须保留');
  assert.deepEqual(plan.markers.map((marker) => marker.id), ['M2']);
  // 一条带都不剩（退回按区域 z 兜底）时不按区间带删数据
  const none = planRemovedBandsRemoval(doc, oldBands, []);
  assert.equal(none.empty, true);
  assert.equal(none.areas.length + none.shapes.length + none.markers.length, 0);
});

test('归层：重叠 / 下界重合取 min 最大（更贴近）的那条；带外 -1', () => {
  const bands = bandsFromNodes([{ heightMin: 0, heightMax: 10 }, { heightMin: 5, heightMax: 30 }]);
  assert.equal(bandLayerForZ(bands, 0), '1F');
  assert.equal(bandLayerForZ(bands, 4), '1F');
  assert.equal(bandLayerForZ(bands, 8), '2F', '0~10 与 5~30 重叠 → 归 min 更大的 2F');
  assert.equal(bandLayerForZ(bands, 30), '2F');
  assert.equal(bandLayerForZ(bands, 31), '', '带外');
  assert.equal(bandLayerForZ(bands, -1), '', '带外');
  assert.equal(bandIndexForZ([], 3), -1);
  // 下界重合：-12~0 与 0~12 交界，z=0 归上面那条
  const stacked = bandsFromNodes([{ heightMin: -12, heightMax: 0 }, { heightMin: 0, heightMax: 12 }]);
  assert.equal(bandLayerForZ(stacked, 0), '2F');
  assert.equal(bandLayerForZ(stacked, -12), '1F');
});

test('楼层：有手填区间就按带（z + zmax + 1F…），没有才退回区域 z 聚类', () => {
  const levels = deriveLevels(bandDoc());
  assert.deepEqual(levels.map((level) => [level.name, level.z, level.zmax]), [
    ['1F', -12, 0], ['2F', 0, 12], ['3F', 12, 36], ['4F', 36, 48],
  ]);
  // 夹具里没有手填区间 → 老口径（区域 z 聚类），不炸也不变
  assert.deepEqual(deriveLevels(L01).map((level) => level.z), [0, 4]);
  assert.equal(deriveLevels(L01)[0].zmax, undefined, '退回口径不带 zmax');
});

test('模型：构件 / 标记按世界 z 归带；带外 levelIndex = -1', () => {
  const doc = bandDoc();
  doc.areas = [
    { id: 'A1', name: '入口', aabb: [0, 10, 0, 10, 0, 6] },
    { id: 'A2', name: '塔顶', aabb: [0, 10, 0, 10, 36, 48] },
  ];
  doc.birdseye.shapes = [
    { id: 'S1', areaId: 'A1', kind: 'floor', aabb: [0, 4, 0, 4, 0, 0.4] },
    { id: 'S2', areaId: 'A1', kind: 'floor', aabb: [0, 4, 0, 4, 40, 40.4] },
  ];
  doc.birdseye.markers = [
    { id: 'M1', areaId: 'A2', kind: 'spawn', pos: [1, 1, 40] },
    { id: 'M2', areaId: 'A1', kind: 'spawn', pos: [1, 1, 4] },
  ];
  const model = buildModel(doc);
  assert.equal(model.areas.find((a) => a.id === 'A1').levelIndex, 1, '区域下界 z=0 在下界上 → 2F（与构件同一套归层）');
  assert.equal(model.areas.find((a) => a.id === 'A2').levelIndex, 3, '区域 z=36 → 4F');
  assert.equal(model.shapes.find((s) => s.id === 'S1').levelIndex, 1, 'z=0 在下界上 → 2F');
  assert.equal(model.shapes.find((s) => s.id === 'S2').levelIndex, 3, 'z=40 → 4F');
  assert.equal(model.markers.find((m) => m.id === 'M1').levelIndex, 3);
  assert.equal(model.markers.find((m) => m.id === 'M2').levelIndex, 1);
  assert.equal(levelIndexFor(model.levels, -30), -1, '带外');
  // 带外区域：渲染层按这个 -1 在「某层」里不画，只在「全部」里出现
  doc.areas.push({ id: 'A9', name: '带外', aabb: [0, 10, 0, 10, 60, 66] });
  assert.equal(buildModel(doc).areas.find((a) => a.id === 'A9').levelIndex, -1);
});

test('构件归层：底面沉在最低带下的地面板 / 收口墙按 z 区间归到最低那条带（不再 -1）', () => {
  // 示例关卡的区间带：1F 0~10、2F 5~30（重叠）。地面板 / 通道板底面 = -0.4（板厚向下），
  // 按底面 z 判会掉到所有带外 → 单层视图里被压暗、也选不进那一层；带外清理却因为「贴带下限算在带内」保留。
  const doc = {
    schema: 'level-whitebox/1',
    flow: { nodes: [{ heightMin: 0, heightMax: 10 }, { heightMin: 5, heightMax: 30 }] },
    areas: [],
    birdseye: {
      shapes: [
        { id: 'SL', kind: 'floor', aabb: [0, 4, 0, 4, -0.4, 0] },
        { id: 'SL2', kind: 'floor', aabb: [0, 4, 0, 4, -0.354, 4] },
        { id: 'SW', kind: 'wall', aabb: [0, 4, 0, 4, 0, 3] },
        { id: 'SC', kind: 'wall', aabb: [0, 4, 0, 4, -0.383, 6.617] },
        { id: 'SH', kind: 'wall', aabb: [0, 4, 0, 4, 6, 9] },
        { id: 'SN', kind: 'floor', aabb: [0, 4, 0, 4, -30, -20] },
      ],
      markers: [],
    },
  };
  const levels = deriveLevels(doc);
  assert.deepEqual(levels.map((level) => [level.name, level.z, level.zmax]), [['1F', 0, 10], ['2F', 5, 30]]);
  const model = buildModel(doc);
  const floor = (id) => model.shapes.find((shape) => shape.id === id).levelIndex;
  assert.equal(floor('SL'), 0, '地面板 [-0.4,0] 贴在 1F 下限 → 1F');
  assert.equal(floor('SL2'), 0, '坡道板 [-0.354,4] → 1F');
  assert.equal(floor('SW'), 0, '底面在带里 → 还是 1F');
  assert.equal(floor('SC'), 0, '贴带下限的收口墙 → 最低那条带 1F');
  assert.equal(floor('SH'), 1, '底面 6 在 2F 带里 → 2F（老口径不被改）');
  assert.equal(floor('SN'), -1, '全在带下方 → 仍是带外');
  // 纯函数口径：带外才走区间兜底
  assert.equal(shapeLevelIndexFor(levels, [0, 4, 0, 4, 0, 3]), 0);
  assert.equal(shapeLevelIndexFor(levels, [0, 4, 0, 4, -0.4, 0]), 0);
  assert.equal(shapeLevelIndexFor(levels, [0, 4, 0, 4, 40, 41]), -1);
});

test('构件归层：工具整组跟工具高度走（5 米房间的地台一起算 2F，坡道不被劈两半）', () => {
  const doc = {
    schema: 'level-whitebox/1',
    flow: { nodes: [{ heightMin: 0, heightMax: 10 }, { heightMin: 5, heightMax: 30 }] },
    areas: [],
    birdseye: {
      shapes: [
        { id: 'R1F', kind: 'floor', tool: 'R1', group: 'tool:R1', aabb: [0, 4, 0, 4, -0.4, 0] },
        { id: 'W1F', kind: 'wall', tool: 'R1', group: 'tool:R1', aabb: [0, 4, 0, 4, 0, 3] },
        { id: 'R2F', kind: 'floor', tool: 'R2', group: 'tool:R2', aabb: [10, 14, 0, 4, 4.6, 5] },
        { id: 'W2F', kind: 'wall', tool: 'R2', group: 'tool:R2', aabb: [10, 14, 0, 4, 5, 8] },
        { id: 'D2F', kind: 'door', tool: 'D1', group: 'tool:D1', aabb: [10, 11, 0, 1, 5, 7] },
        { id: 'RAMP', kind: 'wall', tool: 'C1', group: 'tool:C1', aabb: [20, 24, 0, 4, 5, 8] },
        { id: 'LONE', kind: 'floor', aabb: [30, 34, 0, 4, -0.4, 0] },
      ],
      tools: [
        { id: 'R1', type: 'room', z: 0 },
        { id: 'R2', type: 'room', z: 5 },
        { id: 'D1', type: 'door', z: 5 },
        { id: 'C1', type: 'corridor', z: 0 },
      ],
      markers: [],
    },
  };
  const model = buildModel(doc);
  const level = (id) => model.shapes.find((shape) => shape.id === id).levelIndex;
  assert.equal(level('R1F'), 0);
  assert.equal(level('W1F'), 0);
  assert.equal(level('R2F'), 1, '5 米房间的地台跟工具走 → 2F（不再因为板底 4.6 掉回 1F）');
  assert.equal(level('W2F'), 1);
  assert.equal(level('D2F'), 1, '挂在 2F 墙上的门 → 2F');
  assert.equal(level('RAMP'), 0, '从 1F 起的坡道整条算 1F（不按墙底 5 米劈到 2F）');
  assert.equal(level('LONE'), 0, '没有工具的构件仍按自己的 z（贴带下限的区间兜底）');
});

test('带外删除：区间漏掉的区域 / 构件 / 标记连带引用一起删；没带时什么都不做', () => {
  const doc = cloneDoc(L01);
  const levels = deriveLevels(doc);
  // 没有 zmax（退回区域聚类）→ 不裁数据
  assert.equal(planOutOfBandRemoval(doc, levels).empty, true);

  const banded = bandDoc();
  // L01 的区域 z：A1 0~8、A2 0~10、A3 0~14、A4 4~16（都在带里）；把一道地面挪到带外
  banded.areas = banded.areas.map((area) => (area.id === 'A4' ? { ...area, aabb: [0, 8, 0, 8, 60, 66] } : area));
  const newLevels = deriveLevels(banded);
  const plan = planOutOfBandRemoval(banded, newLevels);
  assert.deepEqual(plan.areas.map((area) => area.id), ['A4'], '只有跑到带外的区域被收');
  assert.equal(plan.areas[0].floor, -1);
  assert.ok(plan.shapes.every((shape) => shape.areaId === 'A4'), '区域里的构件跟着走，别留孤儿');
  assert.equal(plan.empty, false);

  const before = cloneDoc(banded);
  applyFloorRemoval(banded, plan);
  assert.equal(banded.areas.some((area) => area.id === 'A4'), false);
  assert.equal(banded.areas.length, before.areas.length - 1);
  assert.equal((banded.birdseye.shapes || []).some((shape) => shape.areaId === 'A4'), false);
  assert.deepEqual(banded.routes, before.routes, '路线是节点序列：删区域 / 带外区域不再改路线数据');
});

test('按楼层删带：带口径上层号 = 带号，删的是这条带盖住的 z', () => {
  const doc = bandDoc();
  doc.areas = [
    { id: 'A1', name: '地面', aabb: [0, 10, 0, 10, 0, 6] },
    { id: 'A2', name: '环廊', aabb: [0, 10, 0, 10, 20, 24] },
  ];
  const levels = deriveLevels(doc);
  const plan = planFloorRemoval(doc, levels, [2]);
  assert.deepEqual(plan.floors, [2]);
  assert.deepEqual(plan.floorZ, [12], '3F 的层底 = 带的下限');
  assert.deepEqual(plan.areas.map((area) => area.id), ['A2'], 'z=20 落在 12~36');
  assert.equal(plan.areas[0].floor, 2);
});
test('载入关卡就清带外数据：loadLevel 里接 pruneOutOfBand（没有区间带就不删）', () => {
  const fn = MAIN_SRC.slice(MAIN_SRC.indexOf('function loadLevel('), MAIN_SRC.indexOf('async function openProject('));
  assert.match(fn, /pruneOutOfBand\(\)\.then/, '载入后先把带外的区域 / 构件 / 标记删掉');
  assert.match(fn, /Number\.isFinite\(Number\(level\.zmax\)\)/, '先确认有区间带，老工程不乱删');
  assert.match(fn, /if \(!done\) validateNow\(\)/, '删过的话 save 里已经校验过，不重复跑');
});

test('带外判据：构件按 z 区间与楼层带相交（地面贴带下限不被误删）', () => {
  const doc = bandDoc();
  // 带：-12~0 / 0~12 / 12~36 / 36~48（bandDoc 的手填区间）
  doc.birdseye.shapes = [
    { id: 'SF', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, -0.4, 0] },
    { id: 'SB', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, -30, -20] },
    { id: 'ST', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, 60, 66] },
    { id: 'SX', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, -2, 3] },
  ];
  doc.birdseye.markers = [];
  const levels = deriveLevels(doc);
  const plan = planOutOfBandRemoval(doc, levels);
  const ids = plan.shapes.map((shape) => shape.id);
  assert.equal(ids.includes('SF'), false, '地面 [-0.4,0] 与带 [0,12] 在 z=0 相接 → 相交 → 保留');
  assert.equal(ids.includes('SB'), true, '全在带下方的构件仍然删（清理没被削弱）');
  assert.equal(ids.includes('ST'), true, '全在带上方的构件仍然删');
  assert.equal(ids.includes('SX'), false, '跨带 [-2,3] 与带相交 → 保留');
  assert.equal(plan.areas.length, 0, '没有区域被带外清理收走');

  // aabb[5] 缺失 / 非有限数 → 退回按底面 z（与改动前一致）
  doc.birdseye.shapes = [
    { id: 'SN', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, -30, null] },
    { id: 'SN2', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, 0, NaN] },
    { id: 'SN3', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, 60, 'x'] },
  ];
  const fallback = planOutOfBandRemoval(doc, levels);
  const fallbackIds = fallback.shapes.map((shape) => shape.id);
  assert.equal(fallbackIds.includes('SN'), true, '底面 z=-30 无顶面 → 按点判 → 带外');
  assert.equal(fallbackIds.includes('SN2'), false, '底面 z=0 顶面 NaN → 按点判 → 在带内');
  assert.equal(fallbackIds.includes('SN3'), true, '底面 z=60 顶面非数 → 按点判 → 带外');
});

test('按楼层删回归：仍按底面 z 归层，不改成区间相交', () => {
  const doc = bandDoc();
  doc.birdseye.shapes = [
    { id: 'SX', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, -2, 3] },
    { id: 'SF', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, -0.4, 0] },
    { id: 'SUP', areaId: '', kind: 'floor', aabb: [0, 4, 0, 4, 60, 66] },
  ];
  doc.birdseye.markers = [];
  const levels = deriveLevels(doc);
  const plan = planFloorRemoval(doc, levels, [0]);
  const ids = plan.shapes.map((shape) => shape.id).sort();
  assert.deepEqual(ids, ['SF', 'SX'], '底面 z=-2 / -0.4 都落 -12~0 → 归 1F');
  assert.equal(plan.shapes.find((shape) => shape.id === 'SX').floor, 0, '跨带构件按底面 z 归层');
  assert.equal(plan.shapes.some((shape) => shape.id === 'SUP'), false, '带外构件不因按楼层删被收');
});

test('区域 / 标记判据不变：仍按单 z 落在所有区间外就删，区域内构件靠 inArea 走', () => {
  const doc = bandDoc();
  doc.areas = [
    { id: 'A1', name: '在带里', aabb: [0, 8, 0, 8, 0, 6] },
    { id: 'A4', name: '带外', aabb: [0, 8, 0, 8, 60, 66] },
  ];
  doc.birdseye.shapes = [
    { id: 'SA4', areaId: 'A4', kind: 'floor', aabb: [0, 2, 0, 2, 60, 61] },
    { id: 'SA1', areaId: 'A1', kind: 'floor', aabb: [0, 2, 0, 2, 0, 0.4] },
  ];
  doc.birdseye.markers = [
    { id: 'M1', areaId: 'A1', kind: 'spawn', pos: [1, 1, 3] },
    { id: 'M9', areaId: '', kind: 'spawn', pos: [1, 1, 60] },
  ];
  const levels = deriveLevels(doc);
  const plan = planOutOfBandRemoval(doc, levels);
  assert.deepEqual(plan.areas.map((area) => area.id), ['A4'], '区域仍按单 z：z=60 带外');
  assert.equal(plan.markers.some((marker) => marker.id === 'M1'), false, '带内标记保留');
  assert.equal(plan.markers.some((marker) => marker.id === 'M9'), true, '带外标记仍删');
  assert.equal(plan.shapes.some((shape) => shape.id === 'SA4'), true, '带外区域里的构件靠 inArea 跟着走');
  assert.equal(plan.shapes.some((shape) => shape.id === 'SA1'), false, '带内区域的构件保留');
});

// 内容摘要（2026-12-28 口径）：一个投放点 = 一只；触发召唤点不进怪物总数；遭遇战已取消。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contentSummary, logicSummary } from '../src/shared/content-summary.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const load = (name) => JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8'));

test('L01：旧 ×3 也只算一个投放点（2 个怪物点）', () => {
  const s = contentSummary(load('L01_Level.json'));
  assert.equal(s.total, 2);
  assert.equal('undetermined' in s, false);
});

test('L01：按档位 / 按定位 / 按区域；不再有按遭遇', () => {
  const s = contentSummary(load('L01_Level.json'));
  assert.deepEqual(s.tierRows, [
    { tier: 'strong', markers: 1, count: 1 },
    { tier: 'normal', markers: 1, count: 1 },
  ]);
  assert.deepEqual(s.roleRows, [
    { role: 'patrol', markers: 1, count: 1 },
    { role: 'guard', markers: 1, count: 1 },
  ]);
  assert.equal('encounterRows' in s, false);
  assert.equal(s.summonPoints, 0);
  assert.equal(s.areaRows.length, 1);
  const a2 = s.areaRows[0];
  assert.equal(a2.areaId, 'A2');
  assert.equal(a2.count, 2);
  assert.equal(a2.area, 768, 'A2 aabb 32 × 24 m');
  assert.equal(a2.density, 0.26, '2 ÷ 768 × 100 = 0.26 只/100 m²');
});

test('陷阱怪：计入总数、按定位单列、同样进档位表；count 不再放大数量', () => {
  const doc = load('L01_Level.json');
  doc.birdseye.markers.push({
    id: 'M21', areaId: 'A2', kind: 'encounter', role: 'trap', tier: 'weak', count: 2, trigger: 8,
    pos: [50, 0, 0], ref: 'E-09',
  });
  const s = contentSummary(doc);
  assert.equal(s.total, 3);
  assert.deepEqual(s.tierRows.map((r) => r.tier), ['strong', 'normal', 'weak'], '陷阱怪有 tier 就进档位表');
  const trap = s.roleRows.find((r) => r.role === 'trap');
  assert.deepEqual(trap, { role: 'trap', markers: 1, count: 1 });
  // 陷阱怪没填 tier 也要报缺，不再特殊豁免
  doc.birdseye.markers.find((m) => m.id === 'M21').tier = undefined;
  assert.deepEqual(contentSummary(doc).missingTier, ['M21']);
});

test('设计关联计数：designCount / markerCount / unlinkedCount（触发召唤点不算）', () => {
  const doc = {
    schema: 'level-whitebox/1',
    monsterDesigns: [
      { name: '哥布林', tier: 'normal', attackType: 'melee' },
      { name: '史莱姆', tier: 'weak', attackType: 'melee' },
    ],
    birdseye: {
      markers: [
        { id: 'M1', kind: 'encounter', tier: 'normal', pos: [0, 0, 0], ref: '哥布林' },
        { id: 'M2', kind: 'encounter', tier: 'weak', pos: [1, 0, 0], ref: ' 哥布林 ' },
        { id: 'M3', kind: 'encounter', tier: 'weak', pos: [2, 0, 0], ref: '不存在' },
        { id: 'M4', kind: 'encounter', tier: 'elite', pos: [3, 0, 0], ref: '' },
        { id: 'S1', kind: 'encounter', tier: 'trigger_summon', pos: [4, 0, 0], summonMethod: '到达此处触发召唤' },
        { id: 'P1', kind: 'spawn', pos: [5, 0, 0] },
      ],
    },
  };
  const s = contentSummary(doc);
  assert.equal(s.designCount, 2);
  assert.equal(s.markerCount, 4, '四个六档投放点，触发召唤点 / 出生点不算');
  assert.equal(s.unlinkedCount, 2, 'M3 / M4 未关联');
  assert.equal(s.total, 4);
});

test('旧 count 字段不再影响计数：删掉 / 写 9 都是同一个点', () => {
  const doc = load('L01_Level.json');
  const m5 = doc.birdseye.markers.find((m) => m.id === 'M5');
  m5.count = 9;
  assert.equal(contentSummary(doc).total, 2);
  delete m5.count;
  assert.equal(contentSummary(doc).total, 2);
});

test('触发召唤点与下属怪分开统计：点不进六档；下属怪照样算六档', () => {
  const doc = {
    schema: 'level-whitebox/1',
    birdseye: { markers: [
      { id: 'S1', kind: 'encounter', tier: 'trigger_summon', pos: [0, 0, 0], summonMethod: '到达此处触发召唤' },
      { id: 'M1', kind: 'encounter', tier: 'normal', role: 'guard', pos: [1, 0, 0], summonTriggerId: 'S1' },
      { id: 'M2', kind: 'encounter', tier: 'weak', role: 'guard', pos: [2, 0, 0], summonTriggerId: 'S1' },
      { id: 'M3', kind: 'encounter', tier: 'weak', role: 'guard', pos: [3, 0, 0], summonTriggerId: 'S1' },
    ] },
  };
  const s = contentSummary(doc);
  assert.equal(s.total, 3);
  assert.equal(s.summonPoints, 1);
  assert.equal(s.summonRows[0].count, 3);
  assert.equal(s.summonRows[0].members.length, 3);
  assert.equal(s.tierRows.reduce((sum, row) => sum + row.count, 0), 3);
});

test('密度：无区域 / 空区域 / 面积为 0 → null（面板显示「—」）', () => {
  const doc = {
    schema: 'level-whitebox/1',
    areas: [{ id: 'A1', aabb: [0, 0, 0, 10, 0, 4] }],
    birdseye: {
      markers: [
        { id: 'M1', kind: 'encounter', pos: [1, 1, 0], tier: 'normal', role: 'guard', count: 2 },
        { id: 'M2', kind: 'encounter', pos: [2, 2, 0], areaId: '', tier: 'normal', role: 'guard' },
        { id: 'M3', kind: 'encounter', pos: [3, 3, 0], areaId: 'A1', tier: 'normal', role: 'guard' },
      ],
    },
  };
  const s = contentSummary(doc);
  const byArea = Object.fromEntries(s.areaRows.map((row) => [row.areaId, row]));
  assert.equal(byArea[''].density, null, '空区域不算密度');
  assert.equal(byArea.A1.density, null, 'aabb 面积为 0 时不算密度');
  assert.equal(byArea.A1.count, 1);
  assert.deepEqual(s.missingTier, []);
});

test('逻辑链摘要：老关卡零变化；show/audio 预留不算告警；缺的 zone 目标告警', () => {
  const doc = load('L01_Level.json');
  assert.deepEqual(logicSummary(doc), { zones: 0, chains: 0, conditions: 0, warnings: 0, orphanRefs: [] });
  doc.triggerZones = [{
    id: 'T101',
    areaId: 'A2',
    box: { center: [34, -8, 1], size: [6, 6, 3] },
    conditions: [{ kind: 'key', ref: 'M5' }],
    targets: [
      { ref: 'T102', type: 'zone', order: 0 },
      { ref: 'T999', type: 'zone', order: 1 },
      { ref: 'X1', type: 'show', order: 2 },
    ],
    note: '',
  }];
  doc.triggerZones.push({
    id: 'T102', areaId: 'A2', box: { center: [0, 0, 0], size: [2, 2, 2] },
    conditions: [], targets: [{ ref: 'X1', type: 'show', order: 0 }], note: '',
  });
  const s = logicSummary(doc);
  assert.equal(s.zones, 2);
  assert.equal(s.chains, 4);
  assert.equal(s.conditions, 1);
  assert.equal(s.warnings, 1, 'show 是预留类型不算告警；只有 T999 找不到');
  assert.match(s.orphanRefs[0], /T101 → T999/);
});

test('逻辑链摘要：key 找标记；clear 已取消（未知类型告警）；触发召唤目标能找到点', () => {
  const doc = load('L01_Level.json');
  doc.birdseye.markers.push({ id: 'S1', kind: 'encounter', tier: 'trigger_summon', pos: [0, 0, 0], summonMethod: '到达此处触发召唤' });
  doc.triggerZones = [{
    id: 'T101',
    areaId: 'A2',
    box: { center: [0, 0, 0], size: [6, 6, 3] },
    conditions: [
      { kind: 'clear', ref: 'M5' },
      { kind: 'key', ref: 'M5' },
      { kind: 'key', ref: 'M999' },
      { kind: 'flag', ref: 'M5' },
    ],
    targets: [{ ref: 'S1', type: 'summon', order: 0 }],
    note: '',
  }];
  const s = logicSummary(doc);
  assert.equal(s.zones, 1);
  assert.equal(s.chains, 1);
  assert.equal(s.conditions, 4);
  assert.equal(s.warnings, 3, 'clear 不再允许 + key 指不到 + kind 不在允许值内');
});

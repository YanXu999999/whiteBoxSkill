// 怪物设计记录（level.json.monsterDesigns[]）与投放点关联：共享层全部导出函数的用例。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import * as monsterRules from '../src/shared/monster-rules.js';
import {
  ATTACK_TYPE_OPTIONS, ATTACK_TYPE_VALUES, DUTY_OPTIONS, DUTY_VALUES, MOVE_MODE_OPTIONS, MOVE_MODE_VALUES,
  clearUnlinkedMarkers, createMonsterDesign, designFieldsOf, duplicateMonsterDesign, deleteMonsterDesign,
  findMonsterDesign, isLinkedMarker, linkMarkerToDesign, migrateMonsterDesignFields, monsterDesignsOf,
  renameMonsterDesign, unlinkedMarkers, upsertMonsterDesign,
} from '../src/shared/monster-rules.js';
import {
  createMarkerAt, createTriggerSummonAt, setMarkerField,
} from '../src/shared/markers.js';
import { buildModel } from '../src/shared/model.js';
import { markerIconModel } from '../src/shared/marker-presentation.js';
import { buildContentLabels, contentLabelLines } from '../src/shared/content-labels.js';
import { contentSummary } from '../src/shared/content-summary.js';
import { skeletonModel } from '../src/shared/skeleton.js';

const require = createRequire(import.meta.url);
const mainMigrate = require('../src/main/level-migrate.js');

function blankDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'T01', version: 1 },
    monsterDesigns: [],
    monsterGroups: [],
    areas: [{ id: 'A1', name: '区', aabb: [0, 0, 0, 20, 20, 4] }],
    birdseye: { shapes: [], tools: [], markers: [] },
    triggerZones: [],
  };
}

function pushMarker(doc, marker) {
  doc.birdseye.markers.push(marker);
  return marker;
}

function gd(overrides = {}) {
  return {
    name: '哥布林步兵', tier: 'normal', attackType: 'melee', activePassive: 'active',
    bodySize: 't2', moveMode: 'ground', duties: ['guide', 'teach'], trait: '怕火',
    note: '初期小怪', image: 'design/monsterImage/哥布林步兵.png',
    modelRef: '/Game/Mob/Goblin', animRef: '/Game/Mob/Goblin/Anim', ...overrides,
  };
}

test('值域常量：攻击三值、职能六值、移动四值', () => {
  assert.deepEqual([...ATTACK_TYPE_VALUES], ['ranged', 'melee', 'summon']);
  assert.deepEqual([...DUTY_VALUES], ['guide', 'show', 'escort', 'drive', 'ability_lock', 'teach']);
  assert.deepEqual([...MOVE_MODE_VALUES], ['ground', 'fly', 'climb', 'swim']);
  assert.equal(ATTACK_TYPE_OPTIONS.length, 3);
  assert.equal(DUTY_OPTIONS.length, 6);
  assert.equal(MOVE_MODE_OPTIONS.length, 4);
});

test('monsterDesignsOf / findMonsterDesign：原样保留顺序，按 trim 后名字精确匹配', () => {
  const doc = blankDoc();
  const a = { name: '甲', tier: 'weak', attackType: 'melee' };
  const b = { name: ' 乙 ', tier: 'normal', attackType: 'ranged' };
  doc.monsterDesigns = [a, null, b, { name: '丙', tier: 'elite', attackType: 'summon' }];
  assert.deepEqual(monsterDesignsOf(doc).map((row) => row.name), ['甲', ' 乙 ', '丙']);
  assert.equal(monsterDesignsOf(doc)[0], a, '返回原对象、不改顺序');
  assert.equal(findMonsterDesign(doc, '乙'), b, '名字两端空白按 trim 匹配');
  assert.equal(findMonsterDesign(doc, ' 甲 '), a);
  assert.equal(findMonsterDesign(doc, '丁'), null);
  assert.equal(findMonsterDesign(doc, ''), null);
  assert.equal(findMonsterDesign(null, '甲'), null);
  assert.deepEqual(monsterDesignsOf(null), []);
});

test('upsertMonsterDesign：正常新增 / 更新，返回 { ok, design }', () => {
  const doc = blankDoc();
  const made = upsertMonsterDesign(doc, gd());
  assert.equal(made.ok, true);
  assert.equal(made.error, undefined);
  assert.equal(made.design, doc.monsterDesigns[0], '返回清单里的同一对象');
  assert.deepEqual(made.design, {
    name: '哥布林步兵', tier: 'normal', attackType: 'melee', activePassive: 'active',
    bodySize: 't2', moveMode: 'ground', duties: ['guide', 'teach'], trait: '怕火',
    note: '初期小怪', image: 'design/monsterImage/哥布林步兵.png',
    modelRef: '/Game/Mob/Goblin', animRef: '/Game/Mob/Goblin/Anim',
  });
  // 更新：同名字原地改，不新增行；没传的可选字段保留
  const updated = upsertMonsterDesign(doc, { name: ' 哥布林步兵 ', tier: 'elite', attackType: 'ranged' });
  assert.equal(updated.ok, true);
  assert.equal(doc.monsterDesigns.length, 1);
  assert.equal(updated.design.tier, 'elite');
  assert.equal(updated.design.attackType, 'ranged');
  assert.equal(updated.design.note, '初期小怪', '未传的可选字段保留');
  assert.deepEqual(updated.design.duties, ['guide', 'teach']);
  // 空字符串可选字段 = 删键
  const cleared = upsertMonsterDesign(doc, {
    name: '哥布林步兵', tier: 'elite', attackType: 'ranged', activePassive: '', bodySize: '',
    moveMode: '', trait: '', note: '', image: '', modelRef: '', animRef: '', duties: [],
  });
  assert.equal(cleared.ok, true);
  for (const key of ['activePassive', 'bodySize', 'moveMode', 'trait', 'note', 'image', 'modelRef', 'animRef', 'duties']) {
    assert.equal(key in cleared.design, false, key + ' 空值应删键');
  }
});

test('upsertMonsterDesign：每种校验失败都返回 { ok:false, error } 且不改数据', () => {
  const doc = blankDoc();
  const base = { name: '哥布林', tier: 'normal', attackType: 'melee' };
  assert.equal(upsertMonsterDesign(doc, { ...base, name: '   ' }).error, 'NAME_REQUIRED');
  assert.equal(upsertMonsterDesign(null, base).ok, false);
  assert.equal(upsertMonsterDesign(doc, null).error, 'BAD_ROW');
  assert.equal(upsertMonsterDesign(doc, { ...base, tier: 'legendary' }).error, 'BAD_TIER');
  assert.equal(upsertMonsterDesign(doc, { name: '哥布林', attackType: 'melee' }).error, 'BAD_TIER');
  assert.equal(upsertMonsterDesign(doc, { name: '哥布林', tier: 'normal' }).error, 'BAD_ATTACK_TYPE');
  assert.equal(upsertMonsterDesign(doc, { ...base, attackType: 'laser' }).error, 'BAD_ATTACK_TYPE');
  assert.equal(upsertMonsterDesign(doc, { ...base, activePassive: 'both' }).error, 'BAD_ACTIVE_PASSIVE');
  assert.equal(upsertMonsterDesign(doc, { ...base, bodySize: 't9' }).error, 'BAD_BODY_SIZE');
  assert.equal(upsertMonsterDesign(doc, { ...base, moveMode: 'teleport' }).error, 'BAD_MOVE_MODE');
  assert.equal(upsertMonsterDesign(doc, { ...base, duties: 'guide' }).error, 'BAD_DUTIES');
  assert.equal(upsertMonsterDesign(doc, { ...base, duties: ['guide', 'tank'] }).error, 'BAD_DUTIES');
  assert.equal(upsertMonsterDesign(doc, { ...base, duties: ['guide', 'guide'] }).error, 'BAD_DUTIES', '不允许重复');
  assert.equal(upsertMonsterDesign(doc, { ...base, duties: ['ability_lock'] }).error, 'ABILITY_LOCK_NOTE_REQUIRED');
  assert.equal(upsertMonsterDesign(doc, { ...base, duties: ['ability_lock'], abilityLockNote: '  ' }).error, 'ABILITY_LOCK_NOTE_REQUIRED');
  assert.equal(doc.monsterDesigns.length, 0, '失败不落任何设计');
  // ability_lock 带说明可以写入
  const ok = upsertMonsterDesign(doc, { ...base, duties: ['ability_lock'], abilityLockNote: '二阶段解锁突进' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.design.duties, ['ability_lock']);
  assert.equal(ok.design.abilityLockNote, '二阶段解锁突进');
  // 后续更新把 ability_lock 去掉、不传说明：允许
  const off = upsertMonsterDesign(doc, { ...base, duties: ['guide'] });
  assert.equal(off.ok, true);
  // 重名（数据里已有两条同名）→ DUP
  doc.monsterDesigns.push({ name: ' 哥布林 ', tier: 'weak', attackType: 'melee' });
  const dup = upsertMonsterDesign(doc, base);
  assert.deepEqual(dup, { ok: false, error: 'DUP' });
});

test('upsertMonsterDesign：连带同步六档投放点只读字段，投放点 duties / abilityLockNote 不被覆盖', () => {
  const doc = blankDoc();
  const linked = pushMarker(doc, {
    id: 'M1', kind: 'encounter', tier: 'weak', attackType: 'summon', activePassive: 'passive',
    bodySize: 't0', ref: '哥布林步兵', duties: ['show'], abilityLockNote: '本点单独写', group: 'G1',
  });
  const spaced = pushMarker(doc, { id: 'M2', kind: 'encounter', tier: 'weak', ref: ' 哥布林步兵 ', bodySize: 't0' });
  const other = pushMarker(doc, { id: 'M3', kind: 'encounter', tier: 'weak', ref: '别的怪', activePassive: 'passive' });
  const trigger = pushMarker(doc, {
    id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '哥布林步兵', summonMethod: '到达此处触发召唤',
  });
  const spawn = pushMarker(doc, { id: 'SP', kind: 'spawn', ref: '哥布林步兵', pos: [0, 0, 0] });
  const res = upsertMonsterDesign(doc, gd({ tier: 'elite', attackType: 'ranged', activePassive: 'passive', bodySize: 't4' }));
  assert.equal(res.ok, true);
  for (const marker of [linked, spaced]) {
    assert.equal(marker.tier, 'elite');
    assert.equal(marker.attackType, 'ranged');
    assert.equal(marker.activePassive, 'passive');
    assert.equal(marker.bodySize, 't4');
  }
  assert.deepEqual(linked.duties, ['show'], '投放点 duties 不被设计覆盖');
  assert.equal(linked.abilityLockNote, '本点单独写', '投放点 abilityLockNote 不被覆盖');
  assert.equal(linked.group, 'G1', '编组不动');
  assert.equal(other.tier, 'weak', '别的 ref 不动');
  assert.equal(other.activePassive, 'passive');
  assert.equal(trigger.tier, 'trigger_summon', '触发召唤点豁免同步');
  assert.equal('activePassive' in trigger, false);
  assert.equal(spawn.activePassive, undefined);
  // 设计清空 activePassive → 投放点也清掉；设计清空 bodySize → 投放点写回 t1
  const res2 = upsertMonsterDesign(doc, {
    name: '哥布林步兵', tier: 'elite', attackType: 'ranged', activePassive: '', bodySize: '',
  });
  assert.equal(res2.ok, true);
  assert.equal('activePassive' in linked, false, '设计为空则清空投放点的 activePassive');
  assert.equal(linked.bodySize, 't1', '设计 bodySize 为空则投放点写 t1');
  assert.equal(spaced.bodySize, 't1');
  assert.deepEqual(linked.duties, ['show']);
});

test('deleteMonsterDesign：只删设计不改投放点，affected 列出引用它的投放点', () => {
  const doc = blankDoc();
  upsertMonsterDesign(doc, gd());
  upsertMonsterDesign(doc, gd({ name: '史莱姆', tier: 'weak' }));
  const m1 = pushMarker(doc, { id: 'M1', kind: 'encounter', tier: 'normal', ref: '哥布林步兵' });
  const m2 = pushMarker(doc, { id: 'M2', kind: 'encounter', tier: 'normal', ref: ' 哥布林步兵 ' });
  pushMarker(doc, { id: 'M3', kind: 'encounter', tier: 'normal', ref: '史莱姆' });
  pushMarker(doc, { id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '哥布林步兵' });
  const out = deleteMonsterDesign(doc, '哥布林步兵');
  assert.equal(out.ok, true);
  assert.deepEqual(out.affected, ['M1', 'M2']);
  assert.deepEqual(monsterDesignsOf(doc).map((row) => row.name), ['史莱姆']);
  assert.equal(doc.birdseye.markers.length, 4, '投放点一个不删');
  assert.equal(m1.tier, 'normal');
  assert.equal(m2.ref, ' 哥布林步兵 ');
  assert.deepEqual(deleteMonsterDesign(doc, '哥布林步兵'), { ok: false, affected: [] });
});

test('renameMonsterDesign：改名连带六档投放点 ref；空名字 / 重名 / 找不到都拒绝', () => {
  const doc = blankDoc();
  upsertMonsterDesign(doc, gd({ name: '哥布林步兵' }));
  upsertMonsterDesign(doc, gd({ name: '哥布林弓手', tier: 'strong' }));
  const m1 = pushMarker(doc, { id: 'M1', kind: 'encounter', tier: 'normal', ref: '哥布林步兵', facing: 90 });
  const m2 = pushMarker(doc, { id: 'M2', kind: 'encounter', tier: 'normal', ref: ' 哥布林步兵 ' });
  const m3 = pushMarker(doc, { id: 'M3', kind: 'encounter', tier: 'normal', ref: '哥布林弓手' });
  const trigger = pushMarker(doc, { id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '哥布林步兵' });

  assert.deepEqual(renameMonsterDesign(doc, '哥布林步兵', '  '), { ok: false, synced: [], error: 'NAME_REQUIRED' });
  assert.deepEqual(renameMonsterDesign(doc, '不存在', '新名'), { ok: false, synced: [], error: 'NOT_FOUND' });
  assert.deepEqual(renameMonsterDesign(doc, '哥布林步兵', '哥布林弓手'), { ok: false, synced: [], error: 'DUP' });
  assert.equal(findMonsterDesign(doc, '哥布林步兵').name, '哥布林步兵', '失败不改名');
  assert.equal(findMonsterDesign(doc, '哥布林弓手').tier, 'strong', '目标设计不被覆盖');

  const out = renameMonsterDesign(doc, '哥布林步兵', '哥布林勇士');
  assert.equal(out.ok, true);
  assert.deepEqual(out.synced, ['M1', 'M2']);
  assert.equal(findMonsterDesign(doc, '哥布林步兵'), null);
  assert.equal(findMonsterDesign(doc, '哥布林勇士').tier, 'normal');
  assert.equal(m1.ref, '哥布林勇士');
  assert.equal(m2.ref, '哥布林勇士');
  assert.equal(m1.facing, 90);
  assert.equal(m3.ref, '哥布林弓手', '别的怪不动');
  assert.equal(trigger.ref, '哥布林步兵', '触发召唤点不改 ref');
});

test('duplicateMonsterDesign：整行复制，副本命名唯一（副本 / 副本 2 / 副本 3）', () => {
  const doc = blankDoc();
  upsertMonsterDesign(doc, gd({ name: '哥布林步兵' }));
  upsertMonsterDesign(doc, gd({ name: '史莱姆', tier: 'weak' }));
  const first = duplicateMonsterDesign(doc, '哥布林步兵');
  assert.equal(first.ok, true);
  assert.equal(first.design.name, '哥布林步兵 副本');
  assert.deepEqual(first.design, { ...findMonsterDesign(doc, '哥布林步兵'), name: '哥布林步兵 副本' });
  assert.notEqual(first.design.duties, findMonsterDesign(doc, '哥布林步兵').duties, '数组是副本，不共享引用');
  assert.deepEqual(doc.monsterDesigns.map((row) => row.name), ['哥布林步兵', '哥布林步兵 副本', '史莱姆'], '插在原行后面');
  const second = duplicateMonsterDesign(doc, '哥布林步兵');
  assert.equal(second.design.name, '哥布林步兵 副本 2');
  // 已存在「副本 2」被占用时继续往下找
  doc.monsterDesigns.push({ name: '哥布林步兵 副本 3', tier: 'weak', attackType: 'melee' });
  const third = duplicateMonsterDesign(doc, '哥布林步兵');
  assert.equal(third.design.name, '哥布林步兵 副本 4');
  assert.equal(duplicateMonsterDesign(doc, '不存在').ok, false);
  assert.equal(duplicateMonsterDesign(doc, '不存在').error, 'NOT_FOUND');
  // 副本数量正确：每次只加一条
  assert.equal(doc.monsterDesigns.filter((row) => row.name.startsWith('哥布林步兵')).length, 5);
});

test('designFieldsOf：只读字段取设计值，duties / abilityLockNote 允许投放点覆盖，缺省值正确', () => {
  const doc = blankDoc();
  upsertMonsterDesign(doc, gd({
    name: '哥布林步兵', tier: 'elite', attackType: 'ranged', activePassive: 'passive',
    bodySize: 't3', moveMode: 'fly', duties: ['guide', 'ability_lock'], abilityLockNote: '设计说明',
  }));
  const marker = pushMarker(doc, {
    id: 'M1', kind: 'encounter', tier: 'weak', attackType: 'melee', activePassive: 'active',
    bodySize: 't0', ref: '哥布林步兵', duties: ['teach'], abilityLockNote: '本点说明',
  });
  assert.deepEqual(designFieldsOf(doc, marker), {
    tier: 'elite', attackType: 'ranged', activePassive: 'passive', bodySize: 't3', moveMode: 'fly',
    duties: ['teach'], abilityLockNote: '本点说明',
  });
  // 投放点没写 duties / abilityLockNote → 用设计的
  delete marker.duties;
  delete marker.abilityLockNote;
  const fromDesign = designFieldsOf(doc, marker);
  assert.deepEqual(fromDesign.duties, ['guide', 'ability_lock']);
  assert.equal(fromDesign.abilityLockNote, '设计说明');
  // 设计选项为空 → 缺省（bodySize → t1，moveMode → ground，其余空）
  upsertMonsterDesign(doc, {
    name: '哥布林步兵', tier: 'elite', attackType: 'ranged', activePassive: '', bodySize: '',
    moveMode: '', duties: [], abilityLockNote: '',
  });
  assert.deepEqual(designFieldsOf(doc, marker), {
    tier: 'elite', attackType: 'ranged', activePassive: '', bodySize: 't1', moveMode: 'ground',
    duties: [], abilityLockNote: '',
  });
  // 未关联的投放点：只读字段不取投放点自己的值，按缺省返回
  const orphan = pushMarker(doc, { id: 'M2', kind: 'encounter', tier: 'boss', ref: '没设计', duties: ['show'] });
  assert.deepEqual(designFieldsOf(doc, orphan), {
    tier: '', attackType: '', activePassive: '', bodySize: 't1', moveMode: 'ground',
    duties: ['show'], abilityLockNote: '',
  });
  assert.deepEqual(designFieldsOf(doc, null), {
    tier: '', attackType: '', activePassive: '', bodySize: 't1', moveMode: 'ground',
    duties: [], abilityLockNote: '',
  });
});

test('isLinkedMarker / unlinkedMarkers：六档命中设计算已关联；触发召唤点与其它 kind 豁免', () => {
  const doc = blankDoc();
  upsertMonsterDesign(doc, gd({ name: '哥布林步兵' }));
  const linked = pushMarker(doc, { id: 'M1', kind: 'encounter', tier: 'normal', ref: '哥布林步兵' });
  const spaced = pushMarker(doc, { id: 'M2', kind: 'encounter', tier: 'normal', ref: ' 哥布林步兵 ' });
  const missing = pushMarker(doc, { id: 'M3', kind: 'encounter', tier: 'weak', ref: '史莱姆' });
  const blank = pushMarker(doc, { id: 'M4', kind: 'encounter', tier: 'weak' });
  const trap = pushMarker(doc, { id: 'M5', kind: 'encounter', tier: 'weak', role: 'trap', ref: '陷阱' });
  const trigger = pushMarker(doc, { id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '哥布林步兵' });
  const triggerUnlinked = pushMarker(doc, { id: 'S2', kind: 'encounter', tier: 'trigger_summon', ref: '史莱姆' });
  const spawn = pushMarker(doc, { id: 'SP', kind: 'spawn', ref: '哥布林步兵' });
  assert.equal(isLinkedMarker(doc, linked), true);
  assert.equal(isLinkedMarker(doc, spaced), true);
  assert.equal(isLinkedMarker(doc, missing), false);
  assert.equal(isLinkedMarker(doc, blank), false);
  assert.equal(isLinkedMarker(doc, trigger), false, '触发召唤点豁免');
  assert.equal(isLinkedMarker(doc, spawn), false);
  assert.equal(isLinkedMarker(doc, null), false);
  assert.deepEqual(unlinkedMarkers(doc).map((m) => m.id), ['M3', 'M4', 'M5']);
  assert.equal(unlinkedMarkers(doc).includes(trigger), false);
  assert.equal(unlinkedMarkers(doc).includes(triggerUnlinked), false);
  assert.equal(unlinkedMarkers(doc).includes(spawn), false);
  assert.deepEqual(unlinkedMarkers(null), []);
});

test('clearUnlinkedMarkers：整点删除（位置 / 朝向 / 编组 / 路线一起删），空组清掉，已关联的留', () => {
  const doc = blankDoc();
  doc.monsterGroups = [{ id: 'G1', name: '' }, { id: 'G2', name: '弃组' }, { id: 'G3', name: '' }];
  upsertMonsterDesign(doc, gd({ name: '哥布林步兵' }));
  const keep = pushMarker(doc, {
    id: 'M1', kind: 'encounter', tier: 'normal', ref: '哥布林步兵', group: 'G1', pos: [1, 1, 0],
  });
  pushMarker(doc, {
    id: 'M2', kind: 'encounter', tier: 'weak', ref: '史莱姆', group: 'G2', facing: 45,
    path: [[0, 0], [3, 0]], patrolMode: 'loop', pos: [2, 2, 0], areaId: 'A1', note: '删掉',
  });
  pushMarker(doc, { id: 'M3', kind: 'encounter', tier: 'weak', ref: '', areaId: 'A1', pos: [3, 3, 0], group: 'G3' });
  pushMarker(doc, { id: 'M4', kind: 'encounter', tier: 'weak', ref: '丢弃', pos: [4, 4, 0], group: 'G1' });
  const trigger = pushMarker(doc, { id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '史莱姆', pos: [5, 5, 0] });
  const spawn = pushMarker(doc, { id: 'SP', kind: 'spawn', ref: '史莱姆', pos: [6, 6, 0] });

  const out = clearUnlinkedMarkers(doc);
  assert.deepEqual(out, {
    removed: [
      { id: 'M2', ref: '史莱姆', areaId: 'A1', pos: [2, 2, 0] },
      { id: 'M3', ref: '', areaId: 'A1', pos: [3, 3, 0] },
      { id: 'M4', ref: '丢弃', areaId: '', pos: [4, 4, 0] },
    ],
  });
  assert.deepEqual(doc.birdseye.markers.map((m) => m.id), ['M1', 'S1', 'SP'], '整点删除；触发召唤点 / 出生点不动');
  assert.equal(keep.group, 'G1');
  assert.deepEqual(doc.monsterGroups.map((g) => g.id), ['G1'], 'G2 / G3 没成员了被清掉；G1 还有 M1 保留');
  assert.equal(trigger.group, undefined);
  assert.equal(spawn.pos[0], 6);
  // 再清一次无事发生
  assert.deepEqual(clearUnlinkedMarkers(doc), { removed: [] });
  // clearUnlinkedMarkers 不删除设计
  assert.equal(monsterDesignsOf(doc).length, 1);
});

test('migrateMonsterDesignFields：dutyType → duties 并删旧键；设计缺 attackType 补 melee；幂等', () => {
  const doc = blankDoc();
  doc.monsterDesigns = [
    { name: '哥布林步兵', tier: 'normal' },
    { name: '史莱姆', tier: 'weak', attackType: 'ranged' },
    { name: '无攻击', tier: 'elite', attackType: '  ' },
  ];
  doc.birdseye.markers.push(
    { id: 'M1', kind: 'encounter', tier: 'normal', ref: '哥布林步兵', dutyType: 'guide' },
    { id: 'M2', kind: 'encounter', tier: 'normal', ref: '史莱姆', dutyType: 'teach', duties: ['show'] },
    { id: 'M3', kind: 'encounter', tier: 'normal', ref: '史莱姆', dutyType: 'tank' },
    { id: 'M4', kind: 'encounter', tier: 'normal', ref: '史莱姆' },
  );
  assert.equal(migrateMonsterDesignFields(doc), true);
  const byId = (id) => doc.birdseye.markers.find((m) => m.id === id);
  assert.deepEqual(byId('M1').duties, ['guide']);
  assert.equal('dutyType' in byId('M1'), false);
  assert.deepEqual(byId('M2').duties, ['show'], '已有 duties 不被旧单值覆盖');
  assert.equal('dutyType' in byId('M2'), false);
  assert.equal('duties' in byId('M3'), false, '旧值不在六值内：删 dutyType、不编 duties');
  assert.equal('dutyType' in byId('M3'), false);
  assert.equal('duties' in byId('M4'), false);
  assert.equal(doc.monsterDesigns[0].attackType, 'melee');
  assert.equal(doc.monsterDesigns[1].attackType, 'ranged', '已有 attackType 不动');
  assert.equal(doc.monsterDesigns[2].attackType, 'melee', '空白 attackType 补 melee');
  assert.equal(migrateMonsterDesignFields(doc), false, '第二次幂等');
});

test('主进程 CJS 镜像：migrateMonsterDesignFields 与 shared 逐值一致，migrateLevel 会触发', () => {
  const seed = () => ({
    schema: 'level-whitebox/1',
    meta: { levelId: 'T', version: 1 },
    monsterDesigns: [
      { name: '哥布林步兵', tier: 'normal' },
      { name: '史莱姆', tier: 'weak', attackType: 'ranged' },
    ],
    birdseye: {
      shapes: [],
      markers: [
        { id: 'M1', kind: 'encounter', tier: 'normal', ref: '哥布林步兵', dutyType: 'guide', bodySize: 't1' },
        { id: 'M2', kind: 'encounter', tier: 'normal', ref: '史莱姆', dutyType: 'teach', duties: ['show'] },
        { id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '史莱姆', summonMethod: '到达此处触发召唤' },
      ],
    },
  });
  const viaShared = seed();
  const viaMain = seed();
  assert.equal(migrateMonsterDesignFields(viaShared), true);
  assert.equal(mainMigrate.migrateMonsterDesignFields(viaMain), true);
  assert.deepEqual(viaMain, viaShared, '主进程与共享迁移逐值相同');
  const viaLevel = seed();
  assert.equal(mainMigrate.migrateLevel(viaLevel), true);
  assert.deepEqual(viaLevel.birdseye.markers.find((m) => m.id === 'M1').duties, ['guide']);
  assert.equal('dutyType' in viaLevel.birdseye.markers.find((m) => m.id === 'M1'), false);
  assert.equal(viaLevel.monsterDesigns[0].attackType, 'melee');
  assert.equal(mainMigrate.migrateLevel(viaLevel), false, '迁移后幂等');
});

test('skeletonModel 保留 monsterDesigns（深拷贝，不再写空数组）', () => {
  const doc = blankDoc();
  upsertMonsterDesign(doc, gd({ name: '哥布林步兵' }));
  const model = buildModel(doc);
  const skel = skeletonModel(model);
  assert.equal(skel.monsterDesigns.length, 1);
  assert.equal(skel.monsterDesigns[0].name, '哥布林步兵');
  assert.equal(skel.monsterDesigns[0].tier, 'normal');
  assert.notEqual(skel.monsterDesigns, model.monsterDesigns);
  assert.notEqual(skel.monsterDesigns[0], model.monsterDesigns[0], '深拷贝，不共享引用');
  skel.monsterDesigns[0].name = '改副本';
  assert.equal(model.monsterDesigns[0].name, '哥布林步兵');
  // 没有设计清单的老数据 → 空数组
  assert.deepEqual(skeletonModel({}).monsterDesigns, []);
  assert.deepEqual(skeletonModel({ monsterDesigns: 'bad' }).monsterDesigns, []);
});

test('model / marker-presentation / content-labels：未关联与 activePassive 回退（传 doc）', () => {
  const doc = blankDoc();
  upsertMonsterDesign(doc, gd({ name: '哥布林步兵', activePassive: 'passive', tier: 'elite' }));
  doc.birdseye.markers.push(
    { id: 'M1', kind: 'encounter', tier: 'elite', ref: '哥布林步兵', pos: [1, 0, 0], duties: ['guide', 'teach'] },
    { id: 'M2', kind: 'encounter', tier: 'weak', ref: '没设计', pos: [2, 0, 0], duties: ['guide'] },
    { id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '没设计', pos: [3, 0, 0], summonMethod: '到达此处触发召唤' },
  );
  const model = buildModel(doc);
  const m1 = model.markers.find((m) => m.id === 'M1');
  const m2 = model.markers.find((m) => m.id === 'M2');
  const s1 = model.markers.find((m) => m.id === 'S1');
  assert.deepEqual(m1.duties, ['guide', 'teach']);
  assert.equal(m1.unlinked, false);
  assert.equal(m2.unlinked, true);
  assert.equal(s1.unlinked, false, '触发召唤点不算未关联');
  assert.equal(m1.activePassiveEffective, 'passive');

  // markerIconModel 传 doc：投放点没有 activePassiveEffective 时也能回退到设计默认
  const raw = { id: 'R1', kind: 'encounter', tier: 'elite', ref: '哥布林步兵', pos: [0, 0, 0] };
  const icon = markerIconModel(raw, doc);
  assert.equal(icon.activePassive, 'passive', '传 doc 时 activePassiveOf 回退到设计默认');
  assert.equal(icon.unlinked, false);
  assert.equal(markerIconModel(raw).activePassive, '', '不传 doc 时无法回退');
  const rawUnlinked = { id: 'R2', kind: 'encounter', tier: 'weak', ref: '没设计', pos: [0, 0, 0] };
  const iconUnlinked = markerIconModel(rawUnlinked, doc);
  assert.equal(iconUnlinked.unlinked, true);
  assert.ok(iconUnlinked.markText.includes('未关联'));

  // 内容标签：已关联的不带「未关联」，未关联的近档显示「未关联」
  const rows = buildContentLabels(model);
  const nearOf = (id) => contentLabelLines(rows.find((row) => row.ref.id === id), 'near', { full: true }).join(' | ');
  assert.equal(nearOf('M1').includes('未关联'), false);
  assert.ok(nearOf('M1').includes('引导、教学'), '多选功能类型按中文顿号连接');
  assert.ok(nearOf('M2').includes('未关联'));
});

test('投放点字段口径：duties 多选可写 / 拒未知值 / 触发召唤点拒绝；新建设计字段不丢', () => {
  const doc = blankDoc();
  const enc = createMarkerAt(doc, { kind: 'encounter', x: 1, y: 1, z: 0 });
  assert.equal(setMarkerField(doc, enc.id, 'duties', ['guide', 'ability_lock']).ok, true);
  assert.deepEqual(enc.marker.duties, ['guide', 'ability_lock']);
  assert.equal(setMarkerField(doc, enc.id, 'duties', ['guide', 'nope']).ok, false);
  assert.deepEqual(enc.marker.duties, ['guide', 'ability_lock'], '拒绝后原值不变');
  // 六档投放点的档位只读（切到普通档也被拦）
  const tierOut = setMarkerField(doc, enc.id, 'tier', 'normal');
  assert.equal(tierOut.ok, false);
  assert.equal(tierOut.reason, 'DESIGN_READONLY');
  // 例外：切到触发召唤点仍允许；duties 属怪物专属字段被清掉
  assert.equal(setMarkerField(doc, enc.id, 'tier', 'trigger_summon').ok, true);
  assert.equal('duties' in enc.marker, false);
  assert.equal(setMarkerField(doc, enc.id, 'duties', ['guide']).ok, false, '触发召唤点不能写 duties');
  // 例外：从触发召唤点切回六档档位也允许（切回后没有任何设计 = 未关联）
  const back = setMarkerField(doc, enc.id, 'tier', 'normal');
  assert.equal(back.ok, true);
  assert.equal(enc.marker.tier, 'normal');
  assert.equal(enc.marker.bodySize, 't1');
  assert.equal(isLinkedMarker(doc, enc.marker), false, '切回六档后没有设计 → 未关联');
  // 触发召唤点不能关联设计
  const trig = createTriggerSummonAt(doc, { x: 2, y: 2, z: 0 });
  assert.equal(createMonsterDesign(doc, gd({ name: trig.id })).ok, true);
  assert.deepEqual(linkMarkerToDesign(doc, trig.id, trig.id), { ok: false, error: 'NOT_MONSTER' });
  assert.equal(isLinkedMarker(doc, trig.marker), false);
  // 再放一只六档投放点（未关联），contentSummary 新计数与设计清单对得上
  pushMarker(doc, { id: 'M9', kind: 'encounter', tier: 'normal', ref: '没设计', pos: [4, 4, 0] });
  const s = contentSummary(doc);
  assert.equal(s.designCount, 1);
  assert.equal(s.markerCount, 2, '两个触发召唤点不算六档投放点（enc 已切回六档 + M9）');
  assert.equal(s.unlinkedCount, 2);
});

test('linkMarkerToDesign：写 ref 并同步四只读字段；保留 duties / abilityLockNote；三种错误码', () => {
  const doc = blankDoc();
  assert.equal(createMonsterDesign(doc, gd({
    name: '哥布林步兵', tier: 'elite', attackType: 'ranged', activePassive: 'passive', bodySize: 't4',
  })).ok, true);
  assert.equal(createMonsterDesign(doc, { name: '空默认', tier: 'weak', attackType: 'summon' }).ok, true);
  const m1 = pushMarker(doc, {
    id: 'M1', kind: 'encounter', tier: 'weak', ref: '旧名', attackType: 'melee', activePassive: 'active',
    bodySize: 't0', duties: ['show'], abilityLockNote: '本点说明', facing: 30,
  });
  const out = linkMarkerToDesign(doc, 'M1', ' 哥布林步兵 ');
  assert.equal(out.ok, true);
  assert.equal(out.marker, m1);
  assert.equal(out.error, undefined);
  assert.equal(m1.ref, '哥布林步兵', 'ref 写成 trim 后的设计名');
  assert.equal(m1.tier, 'elite');
  assert.equal(m1.attackType, 'ranged');
  assert.equal(m1.activePassive, 'passive');
  assert.equal(m1.bodySize, 't4');
  assert.deepEqual(m1.duties, ['show'], '投放点自己的 duties 不动');
  assert.equal(m1.abilityLockNote, '本点说明', '投放点自己的 abilityLockNote 不动');
  assert.equal(m1.facing, 30, '其它字段不动');
  assert.equal(isLinkedMarker(doc, m1), true);
  // 设计 activePassive 为空 → 删掉投放点的；设计 bodySize 为空 → 写 t1
  const m2 = pushMarker(doc, {
    id: 'M2', kind: 'encounter', tier: 'boss', activePassive: 'active', bodySize: 't7', ref: '',
  });
  const out2 = linkMarkerToDesign(doc, 'M2', '空默认');
  assert.equal(out2.ok, true);
  assert.equal(out2.marker, m2);
  assert.equal('activePassive' in m2, false, '设计为空则删键');
  assert.equal(m2.bodySize, 't1', '设计为空写 t1');
  assert.equal(m2.tier, 'weak');
  assert.equal(m2.attackType, 'summon');
  assert.equal(m2.ref, '空默认');
  // 错误返回且不改数据
  const trigger = pushMarker(doc, { id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '哥布林步兵' });
  assert.deepEqual(linkMarkerToDesign(doc, 'S1', '哥布林步兵'), { ok: false, error: 'NOT_MONSTER' });
  assert.equal(trigger.ref, '哥布林步兵');
  assert.equal('attackType' in trigger, false);
  pushMarker(doc, { id: 'SP', kind: 'spawn', ref: '哥布林步兵' });
  assert.deepEqual(linkMarkerToDesign(doc, 'SP', '哥布林步兵'), { ok: false, error: 'NOT_MONSTER' });
  assert.deepEqual(linkMarkerToDesign(doc, 'M1', '不存在的设计'), { ok: false, error: 'NO_DESIGN' });
  assert.equal(m1.tier, 'elite');
  assert.deepEqual(linkMarkerToDesign(doc, 'NOPE', '哥布林步兵'), { ok: false, error: 'NOT_FOUND' });
});

test('只读拦截：六档投放点写 tier / attackType / activePassive / bodySize 一律 DESIGN_READONLY，数据不变', () => {
  const doc = blankDoc();
  assert.equal(createMonsterDesign(doc, gd({
    name: '甲', tier: 'elite', attackType: 'ranged', activePassive: 'passive', bodySize: 't3',
  })).ok, true);
  const raw = pushMarker(doc, { id: 'M1', kind: 'encounter', ref: '甲' });
  assert.equal(linkMarkerToDesign(doc, 'M1', '甲').ok, true);
  for (const [key, value] of [['tier', 'weak'], ['attackType', 'melee'], ['activePassive', 'active'], ['bodySize', 't8']]) {
    const out = setMarkerField(doc, 'M1', key, value);
    assert.deepEqual(out, { ok: false, reason: 'DESIGN_READONLY' }, key);
  }
  // 清空同样被拦
  for (const key of ['tier', 'attackType', 'activePassive', 'bodySize']) {
    assert.deepEqual(setMarkerField(doc, 'M1', key, ''), { ok: false, reason: 'DESIGN_READONLY' }, key + ' 清空');
  }
  assert.equal(raw.tier, 'elite');
  assert.equal(raw.attackType, 'ranged');
  assert.equal(raw.activePassive, 'passive');
  assert.equal(raw.bodySize, 't3');
  // 未关联的六档投放点同样只读
  pushMarker(doc, { id: 'M2', kind: 'encounter', ref: '' });
  for (const [key, value] of [['tier', 'weak'], ['attackType', 'melee'], ['activePassive', 'active'], ['bodySize', 't8']]) {
    assert.equal(setMarkerField(doc, 'M2', key, value).reason, 'DESIGN_READONLY', key);
  }
  assert.equal('tier' in doc.birdseye.markers.find((m) => m.id === 'M2'), false);
  // duties 可逐点覆盖
  assert.equal(setMarkerField(doc, 'M1', 'duties', ['teach']).ok, true);
  assert.deepEqual(raw.duties, ['teach']);
  // 例外：切到触发召唤点清掉怪物专属字段；再切回六档仍允许，此时无设计 = 未关联
  assert.equal(setMarkerField(doc, 'M1', 'tier', 'trigger_summon').ok, true);
  assert.equal(raw.tier, 'trigger_summon');
  for (const key of ['attackType', 'activePassive', 'bodySize', 'duties']) {
    assert.equal(key in raw, false, key + ' 切换时被清掉');
  }
  const back = setMarkerField(doc, 'M1', 'tier', 'normal');
  assert.equal(back.ok, true);
  assert.equal(back.value, 'normal');
  assert.equal(raw.tier, 'normal');
  assert.equal(raw.bodySize, 't1');
  assert.equal(isLinkedMarker(doc, raw), true, 'ref 仍是 甲，切回后仍命中设计');
});

test('createMonsterDesign：校验复用 upsert 同一套；重名 DUP 不覆盖不改数据；成功时同步同名投放点', () => {
  const doc = blankDoc();
  const first = createMonsterDesign(doc, gd({ name: '哥布林步兵', tier: 'normal' }));
  assert.equal(first.ok, true);
  assert.equal(first.design, doc.monsterDesigns[0]);
  assert.equal(doc.monsterDesigns.length, 1);
  // 校验规则与 upsert 完全一致（同一套错误码）
  assert.equal(createMonsterDesign(doc, gd({ name: '甲', tier: 'bad' })).error, 'BAD_TIER');
  assert.equal(createMonsterDesign(doc, { name: '乙', tier: 'normal' }).error, 'BAD_ATTACK_TYPE');
  assert.equal(createMonsterDesign(doc, { name: '乙', tier: 'normal', attackType: 'laser' }).error, 'BAD_ATTACK_TYPE');
  assert.equal(createMonsterDesign(doc, { name: '乙', tier: 'normal', attackType: 'melee', activePassive: 'x' }).error, 'BAD_ACTIVE_PASSIVE');
  assert.equal(createMonsterDesign(doc, { name: '乙', tier: 'normal', attackType: 'melee', bodySize: 't9' }).error, 'BAD_BODY_SIZE');
  assert.equal(createMonsterDesign(doc, { name: '乙', tier: 'normal', attackType: 'melee', moveMode: 'x' }).error, 'BAD_MOVE_MODE');
  assert.equal(createMonsterDesign(doc, { name: '乙', tier: 'normal', attackType: 'melee', duties: ['nope'] }).error, 'BAD_DUTIES');
  assert.equal(createMonsterDesign(doc, { name: '乙', tier: 'normal', attackType: 'melee', duties: ['guide', 'guide'] }).error, 'BAD_DUTIES');
  assert.equal(createMonsterDesign(doc, { name: '乙', tier: 'normal', attackType: 'melee', duties: ['ability_lock'] }).error, 'ABILITY_LOCK_NOTE_REQUIRED');
  assert.equal(createMonsterDesign(doc, { name: '   ', tier: 'normal', attackType: 'melee' }).error, 'NAME_REQUIRED');
  assert.equal(createMonsterDesign(null, gd()).ok, false);
  assert.equal(doc.monsterDesigns.length, 1, '失败不落任何设计');
  // 重名拦保存：精确 / 带空白都拒绝，已有设计与关联投放点原样
  const marker = pushMarker(doc, { id: 'M1', kind: 'encounter', tier: 'weak', ref: '哥布林步兵', attackType: 'summon' });
  const beforeDesign = JSON.stringify(doc.monsterDesigns);
  assert.deepEqual(createMonsterDesign(doc, gd({
    name: ' 哥布林步兵 ', tier: 'elite', attackType: 'ranged', duties: ['guide'], activePassive: 'passive',
  })), { ok: false, error: 'DUP' });
  assert.equal(JSON.stringify(doc.monsterDesigns), beforeDesign, '已有设计不被覆盖');
  assert.equal(marker.tier, 'weak', '关联投放点不被改动');
  assert.equal(marker.attackType, 'summon');
  // 成功时同步所有 ref 等于该名字的六档投放点
  const m2 = pushMarker(doc, {
    id: 'M2', kind: 'encounter', tier: 'weak', ref: '兽人', activePassive: 'active', bodySize: 't0',
    attackType: 'melee', duties: ['guide'], abilityLockNote: '本点说明',
  });
  const created = createMonsterDesign(doc, {
    name: '兽人', tier: 'boss', attackType: 'summon', activePassive: 'passive', bodySize: 't6', duties: ['show'],
  });
  assert.equal(created.ok, true);
  assert.equal(m2.tier, 'boss');
  assert.equal(m2.attackType, 'summon');
  assert.equal(m2.activePassive, 'passive');
  assert.equal(m2.bodySize, 't6');
  assert.deepEqual(m2.duties, ['guide'], '投放点 duties 不被新设计覆盖');
  assert.equal(m2.abilityLockNote, '本点说明');
});

test('applyMonsterDesignDefault 已删除（导出里不再有它）', () => {
  assert.equal('applyMonsterDesignDefault' in monsterRules, false);
});

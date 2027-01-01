import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BODY_SIZES, ENCOUNTER_TIER_OPTIONS, TRIGGER_SUMMON_LABEL,
  SUMMON_METHOD_PRESETS, addSummonMethodOption, ensureSummonMethodOptions,
  activePassiveOf, bodyScaleOf, createMonsterDesign, findMonsterDesign,
  isMonsterMarker, isTriggerSummon, linkMarkerToDesign, monsterFootprintOf,
  removeSummonMethodOption, summonMethodOptionsOf, upsertMonsterDesign,
} from '../src/shared/monster-rules.js';
import { buildModel } from '../src/shared/model.js';
import { createTriggerSummonAt, createMarkerAt, setMarkerField } from '../src/shared/markers.js';
import { markerIconModel } from '../src/shared/marker-presentation.js';
import { markerIconArt } from '../src/renderer/marker-art.js';
import {
  assignMonstersToTrigger, convexHull2, createMonsterGroup, dissolveMonsterGroup,
  findMonsterGroup, groupMembers, groupOutlineScreenPoints, joinMonsterGroup, nextMonsterGroupId,
  setMonsterGroup, smoothClosedPath, unassignMonsterFromTrigger,
} from '../src/shared/monster-groups.js';
import { setSummonEvent, summonEventIdOf, summonPointsOfEvent } from '../src/shared/trigger-summons.js';
import { createTriggerZoneAt, findTriggerZone, zoneLinks } from '../src/shared/trigger-zones.js';
import { removeRef } from '../src/shared/edit.js';

function blankDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'T01', version: 1 },
    birdseye: {
      shapes: [],
      tools: [],
      markers: [
        { id: 'M1', kind: 'encounter', tier: 'normal', pos: [0, 0, 0], ref: '哥布林' },
        { id: 'M2', kind: 'encounter', tier: 'weak', pos: [6, 0, 0], ref: '史莱姆' },
        { id: 'M3', kind: 'encounter', tier: 'weak', pos: [20, 10, 0], ref: '史莱姆' },
      ],
    },
    triggerZones: [],
  };
}

test('体型九档：中文名 + 固定全高 + 默认小型体', () => {
  assert.equal(BODY_SIZES.length, 9);
  assert.deepEqual(BODY_SIZES.map((b) => b.name), [
    '微型体', '小型体', '中型体', '大型体', '巨型体', '超巨型体', '巨构体', '地形体', '场景体',
  ]);
  assert.deepEqual(BODY_SIZES.map((b) => b.heightM), [0.8, 1.6, 3, 5, 7, 11, 22, 50, 100]);
  assert.equal(bodyScaleOf({ bodySize: 't1' }), 1.6 / 1.8);
  assert.equal(bodyScaleOf({ bodySize: 'unknown' }), 1.6 / 1.8);
});

test('档位下拉：六档强度 + 触发召唤点（同一下拉，不是第七强度）', () => {
  assert.equal(ENCOUNTER_TIER_OPTIONS.length, 7);
  assert.equal(ENCOUNTER_TIER_OPTIONS.at(-1)[0], 'trigger_summon');
  assert.equal(ENCOUNTER_TIER_OPTIONS.at(-1)[1], TRIGGER_SUMMON_LABEL);
  assert.deepEqual(ENCOUNTER_TIER_OPTIONS.map(([id]) => id), [
    'core_boss', 'boss', 'elite', 'strong', 'normal', 'weak', 'trigger_summon',
  ]);
});

test('出现方式候选：缺字段显示四条初始项；首次建立后全删为空也不补种', () => {
  const doc = blankDoc();
  assert.deepEqual(summonMethodOptionsOf(doc), [...SUMMON_METHOD_PRESETS]);
  assert.equal('summonMethodOptions' in doc, false, '只读查看不改关卡数据');

  assert.deepEqual(ensureSummonMethodOptions(doc), [...SUMMON_METHOD_PRESETS]);
  assert.deepEqual(doc.summonMethodOptions, [...SUMMON_METHOD_PRESETS]);
  assert.deepEqual(ensureSummonMethodOptions(doc), doc.summonMethodOptions, '已有数组原样沿用');

  const added = addSummonMethodOption(doc, '  打开闸门后触发召唤  ');
  assert.equal(added.ok, true);
  assert.equal(added.added, true);
  assert.equal(doc.summonMethodOptions.at(-1), '打开闸门后触发召唤');
  assert.equal(addSummonMethodOption(doc, '打开闸门后触发召唤').added, false, '重复不加');
  assert.equal(addSummonMethodOption(doc, '   ').ok, false, '空白不加');

  for (const text of [...doc.summonMethodOptions]) {
    assert.equal(removeSummonMethodOption(doc, text).removed, true);
  }
  assert.deepEqual(doc.summonMethodOptions, []);
  assert.deepEqual(summonMethodOptionsOf(doc), [], '显式空清单不再回退四条初始项');
  assert.deepEqual(ensureSummonMethodOptions(doc), [], '再次打开不自动补种');
});

test('出现方式候选删除只动候选清单，不改触发点已填文字', () => {
  const doc = blankDoc();
  const trigger = createTriggerSummonAt(doc, { x: 0, y: 0, z: 0 }).marker;
  assert.equal(setMarkerField(doc, trigger.id, 'summonMethod', '开门后触发召唤').ok, true);
  assert.equal(addSummonMethodOption(doc, '开门后触发召唤').ok, true);
  assert.equal(removeSummonMethodOption(doc, '开门后触发召唤').removed, true);
  assert.equal(trigger.summonMethod, '开门后触发召唤');
});

test('触发召唤点：放置 / 出现方式 / 归属后召字与自动组 / 删点整组解除', () => {
  const doc = blankDoc();
  const made = createTriggerSummonAt(doc, { x: 2, y: 3, z: 0, areaId: 'A1', ref: '宝箱' });
  assert.equal(made.ok, true);
  const trigger = made.marker;
  assert.equal(isTriggerSummon(trigger), true);
  assert.equal(isMonsterMarker(trigger), false);
  assert.equal(trigger.tier, 'trigger_summon');
  assert.equal('bodySize' in trigger, false);

  const r = assignMonstersToTrigger(doc, ['M1', 'M2'], trigger.id);
  assert.equal(r.ok, true);
  assert.equal(r.group.id, 'G1');
  assert.equal(findMonsterGroup(doc, 'G1').triggerId, trigger.id);
  assert.deepEqual(groupMembers(doc, 'G1').map((m) => m.id).sort(), ['M1', 'M2']);
  assert.equal(triggerIconBadge(doc, 'M1'), '召');

  // 直接怪通过“加入编号组”进来，不显示召；单只移出触发点会退出自动组。
  assert.equal(joinMonsterGroup(doc, ['M3'], 'G1').ok, true);
  assert.equal(doc.birdseye.markers.find((m) => m.id === 'M3').summonTriggerId, undefined);
  assert.equal(triggerIconBadge(doc, 'M3'), '');
  assert.equal(unassignMonsterFromTrigger(doc, 'M1').ok, true);
  assert.equal(groupMembers(doc, 'G1').length, 2);

  // 组外再建组 / 一怪不能进两个组：加入新组 = 从原组移走。
  assert.equal(createMonsterGroup(doc, ['M1'], { name: '独立组' }).ok, true);
  assert.equal(groupMembers(doc, 'G1').length, 2);
  assert.equal(groupMembers(doc, 'G2').map((m) => m.id).join(','), 'M1');
  assert.equal(joinMonsterGroup(doc, ['M1'], 'G1').ok, true, '直接怪可以回到触发点组');
  assert.equal(groupMembers(doc, 'G2').length, 0);
});

test('删触发点：整组（含后来加入的直接怪）全部解除；不影响别的组', () => {
  const doc = blankDoc();
  const made = createTriggerSummonAt(doc, { x: 0, y: 0, z: 0 });
  const triggerId = made.id;
  assert.equal(assignMonstersToTrigger(doc, ['M1', 'M2'], triggerId).ok, true);
  assert.equal(joinMonsterGroup(doc, ['M3'], 'G1').ok, true);
  assert.equal(setMonsterGroup(doc, 'M3', 'G1').ok, true);
  assert.equal(removeRef(doc, { type: 'marker', id: triggerId }), true);
  assert.equal(doc.monsterGroups.length, 0);
  for (const id of ['M1', 'M2', 'M3']) {
    const m = doc.birdseye.markers.find((x) => x.id === id);
    assert.equal(m.group, undefined);
    assert.equal(m.summonTriggerId, undefined);
  }
});

test('主动 / 被动：按怪物名读设计清单；linkMarkerToDesign 带入只读字段；改设计同步、duties 不被覆盖', () => {
  const doc = blankDoc();
  assert.equal(createMonsterDesign(doc, {
    name: '哥布林', tier: 'normal', attackType: 'melee', activePassive: 'active',
  }).ok, true);
  assert.equal(findMonsterDesign(doc, '哥布林').activePassive, 'active');
  const made = createMarkerAt(doc, { kind: 'encounter', x: 1, y: 1, z: 0 });
  assert.equal(linkMarkerToDesign(doc, made.id, '哥布林').ok, true);
  assert.equal(made.marker.ref, '哥布林');
  assert.equal(made.marker.tier, 'normal');
  assert.equal(made.marker.attackType, 'melee');
  assert.equal(made.marker.activePassive, 'active');
  assert.equal(made.marker.bodySize, 't1');
  assert.equal(activePassiveOf(made.marker, doc), 'active');
  // 投放点的 duties 逐点覆盖，不随设计变
  assert.equal(setMarkerField(doc, made.id, 'duties', ['guide']).ok, true);
  upsertMonsterDesign(doc, {
    name: '哥布林', tier: 'elite', attackType: 'ranged', activePassive: 'passive',
  });
  assert.equal(made.marker.activePassive, 'passive', '设计改了主动/被动 → 投放点跟着变');
  assert.equal(made.marker.tier, 'elite');
  assert.equal(made.marker.attackType, 'ranged');
  assert.deepEqual(made.marker.duties, ['guide'], '投放点自己的 duties 不被覆盖');
  assert.equal(activePassiveOf(made.marker, doc), 'passive');
});

test('图标：六芒星触发点、六档轮廓 + 左下主/被、右下召', () => {
  const trig = { id: 'S1', kind: 'encounter', tier: 'trigger_summon', pos: [0, 0, 0], summonMethod: '到达此处触发召唤' };
  const icon = markerIconModel(trig);
  assert.equal(icon.kind, 'trigger_summon');
  assert.equal(icon.glyph, 'hexagram');
  const art = markerIconArt(icon, trig, 100, 100, { scale: 1 });
  assert.match(art.markup, /s2-icon-trigger-summon/);
  assert.match(art.markup, /data-icon-glyph="hexagram"/);
  assert.equal((art.markup.match(/s2-trigger-summon-line/g) || []).length, 2, '六芒星画成两枚三角形的金线');
  assert.match(art.markup, /s2-trigger-summon-spark/, '中心菱形光点');
  assert.match(art.markup, /fill="none" stroke="#f4b942"/, '双三角只描边、不填实心');

  const m = { id: 'M1', kind: 'encounter', tier: 'elite', pos: [0, 0, 0], activePassive: 'active', summonTriggerId: 'S1' };
  const mModel = buildModel({ ...blankDoc(), birdseye: { shapes: [], tools: [], markers: [trig, m] } });
  const mm = mModel.markers.find((x) => x.id === 'M1');
  const monIcon = markerIconModel(mm);
  assert.equal(monIcon.activePassive, 'active');
  assert.equal(monIcon.summoned, true);
  const monArt = markerIconArt(monIcon, mm, 100, 100, { scale: 1 });
  assert.match(monArt.markup, /data-badge="主"/);
  assert.match(monArt.markup, /data-badge="召"/);
  assert.match(art.markup, /data-icon="trigger_summon"/);
});

test('外轮廓：选中组时包含所有成员（跨房、远距也一个整体）', () => {
  const pts = [[10, 10], [80, 20], [330, 310]];
  const hull = groupOutlineScreenPoints(pts, 14, 10);
  assert.ok(hull.length >= 3);
  for (const [px, py] of pts) {
    // 图标中心必须在凸包内部（点到凸包所有边的同一侧或边界上）
    for (let i = 0; i < hull.length; i += 1) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
      assert.ok(cross >= -0.05, '成员中心不应落在轮廓外');
    }
  }
  assert.match(smoothClosedPath(hull), /^M .* Q .* Z$/);
  assert.deepEqual(convexHull2([[0, 0], [1, 0], [0, 1], [0.2, 0.2]]), [[0, 0], [1, 0], [0, 1]]);
});

test('触发事件关联：一个事件可连多个点，一个点只属于一个事件；删点同时断开', () => {
  const doc = blankDoc();
  const z = createTriggerZoneAt(doc, { x: 5, y: 5, z: 0, areaId: 'A1' }).zone;
  const a = createTriggerSummonAt(doc, { x: 1, y: 1, z: 0 });
  const b = createTriggerSummonAt(doc, { x: 2, y: 2, z: 0 });
  assert.equal(setSummonEvent(doc, a.id, z.id).ok, true);
  assert.equal(setSummonEvent(doc, b.id, z.id).ok, true);
  assert.equal(summonEventIdOf(doc, a.id), z.id);
  assert.deepEqual(summonPointsOfEvent(doc, z.id).map((m) => m.id).sort(), [a.id, b.id].sort());
  assert.deepEqual(zoneLinks(doc, findTriggerZone(doc, z.id)).map((link) => link.type).sort(), ['summon', 'summon']);
  assert.equal(setSummonEvent(doc, a.id, '').ok, true);
  assert.equal(summonEventIdOf(doc, a.id), '');
  assert.deepEqual(summonPointsOfEvent(doc, z.id).map((m) => m.id), [b.id]);
  assert.equal(setSummonEvent(doc, b.id, z.id).ok, true);
  removeRef(doc, { type: 'marker', id: b.id });
  assert.equal(summonEventIdOf(doc, b.id), '');
});

function triggerIconBadge(doc, markerId) {
  const model = buildModel(doc);
  const marker = model.markers.find((x) => x.id === markerId);
  const icon = markerIconModel(marker);
  return icon.summoned ? '召' : '';
}

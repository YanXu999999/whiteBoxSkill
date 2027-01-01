// 标记展示规则（图标 / 常驻短标 / 附加短文字）+ 2026-12-17 新增平铺字段的纯数据层测试。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ICON_VIEWBOX, MARKER_ICON_SCALE, MARKER_ICON_RADIUS, MARKER_ICON_SIZE,
  ENEMY_ICON_ORDER, ENEMY_ICON_RANK, ENCOUNTER_ICON_SPECS, ENCOUNTER_ICON_FALLBACK,
  ENCOUNTER_ICON_DESIGN, encounterIconSpec,
  ENCOUNTER_ATTACK_LABELS, ENCOUNTER_DUTY_LABELS, encounterMarkText, markerLabelOf,
  COLLECT_METHOD_ORDER, COLLECT_METHOD_SPECS, COLLECT_TYPE_ORDER, COLLECT_TYPE_SPECS,
  collectTypeSpecs, collectMethodSpec, collectTypeSpec, collectIconModel, markerIconModel,
} from '../src/shared/marker-presentation.js';
import { ENEMY_TIER_COLOR, MARKER_STYLE, buildModel } from '../src/shared/model.js';
import {
  createMarkerAt, setMarkerField, markerFieldSpec, markerFieldsOf,
} from '../src/shared/markers.js';
import { createMonsterDesign, linkMarkerToDesign } from '../src/shared/monster-rules.js';
import { semanticProjection } from '../src/shared/edit.js';

function emptyDoc() {
  return { schema: 'level-whitebox/1', meta: { levelId: 'T' }, areas: [], birdseye: { shapes: [], markers: [] } };
}

test('敌人六档图标：六个不同轮廓、尺寸统一 24px（撤回 3 倍放大）、BOSS 两档是骷髅且核心多王冠', () => {
  assert.deepEqual([...ENEMY_ICON_ORDER], ['weak', 'normal', 'strong', 'elite', 'boss', 'core_boss']);
  assert.equal(ENCOUNTER_ICON_DESIGN.order, ENEMY_ICON_ORDER);
  const specs = ENEMY_ICON_ORDER.map((tier) => ENCOUNTER_ICON_SPECS[tier]);
  assert.equal(specs.length, 6);
  assert.equal(new Set(specs.map((spec) => spec.glyph)).size, 6, '六个 glyph 互不相同');
  assert.equal(new Set(specs.map((spec) => spec.path)).size, 6, '六个轮廓 path 互不相同');
  assert.equal(new Set(specs.map((spec) => spec.label)).size, 6, '六档各有中文标签');
  for (const [index, spec] of specs.entries()) {
    assert.equal(spec.id, ENEMY_ICON_ORDER[index]);
    assert.equal(spec.rank, ENEMY_ICON_RANK[spec.id]);
    assert.equal(spec.rank, index);
    assert.equal(spec.color, ENEMY_TIER_COLOR[spec.id], '沿用既有档位颜色，不另起一套');
    assert.equal(spec.viewBox, ICON_VIEWBOX);
    assert.equal(spec.fillRule, 'evenodd');
    assert.ok(spec.path.startsWith('M'));
    assert.ok(spec.radius > 0);
    assert.ok(spec.description.length > 0);
  }
  const radii = specs.map((spec) => spec.radius);
  assert.equal(MARKER_ICON_SCALE, 1, '不再放大 3 倍');
  assert.equal(MARKER_ICON_RADIUS, 12);
  assert.equal(MARKER_ICON_SIZE, 24);
  assert.deepEqual(radii, [12, 12, 12, 12, 12, 12], '六档尺寸统一');
  assert.equal(ENCOUNTER_ICON_FALLBACK.radius, MARKER_ICON_RADIUS);
  for (const method of Object.values(COLLECT_METHOD_SPECS)) assert.equal(method.radius, MARKER_ICON_RADIUS);
  assert.match(ENCOUNTER_ICON_SPECS.boss.glyph, /skull/);
  assert.match(ENCOUNTER_ICON_SPECS.core_boss.glyph, /skull/);
  assert.ok(ENCOUNTER_ICON_SPECS.core_boss.path.length > ENCOUNTER_ICON_SPECS.boss.path.length,
    '核心 Boss 的轮廓比普通 Boss 多出王冠');

  // 未知 / 缺失 / 原型链上的键都走兜底 spec，不抛错
  assert.equal(encounterIconSpec('boss'), ENCOUNTER_ICON_SPECS.boss);
  assert.equal(encounterIconSpec('nope'), ENCOUNTER_ICON_FALLBACK);
  assert.equal(encounterIconSpec(''), ENCOUNTER_ICON_FALLBACK);
  assert.equal(encounterIconSpec(null), ENCOUNTER_ICON_FALLBACK);
  assert.equal(encounterIconSpec(undefined), ENCOUNTER_ICON_FALLBACK);
  assert.equal(encounterIconSpec(3), ENCOUNTER_ICON_FALLBACK);
  assert.equal(encounterIconSpec('toString'), ENCOUNTER_ICON_FALLBACK);
  assert.equal(ENCOUNTER_ICON_FALLBACK.glyph, 'unknown');
  assert.equal(new Set([...specs.map((spec) => spec.glyph), ENCOUNTER_ICON_FALLBACK.glyph]).size, 7);
});

test('markerLabelOf：只给 spawn / checkpoint / respawn 常驻短标', () => {
  assert.equal(markerLabelOf({ kind: 'spawn' }), '出生点');
  assert.equal(markerLabelOf({ kind: 'checkpoint' }), '存档');
  assert.equal(markerLabelOf({ kind: 'respawn' }), '复活点');
  for (const kind of ['encounter', 'collect', 'npc', 'label', 'challenge']) {
    assert.equal(markerLabelOf({ kind }), '', kind + ' 不画常驻文字');
  }
  assert.equal(markerLabelOf(null), '');
  assert.equal(markerLabelOf(undefined), '');
  assert.equal(markerLabelOf({}), '');
  assert.equal(markerLabelOf('spawn'), '');
});

test('encounterMarkText：攻击在左、功能类型在中、未关联在右；空 / 坏值 / 非对象安全', () => {
  assert.deepEqual({ ...ENCOUNTER_ATTACK_LABELS }, { ranged: '远', melee: '近', summon: '召' });
  assert.deepEqual({ ...ENCOUNTER_DUTY_LABELS }, {
    guide: '引导', show: '演出', escort: '护援', drive: '驱赶', ability_lock: '能力锁', teach: '教学',
  });
  assert.equal(encounterMarkText({ attackType: 'ranged' }), '远');
  assert.equal(encounterMarkText({ attackType: 'melee' }), '近');
  assert.equal(encounterMarkText({ attackType: 'summon' }), '召');
  assert.equal(encounterMarkText({ duties: ['guide'] }), '引导');
  assert.equal(encounterMarkText({ attackType: 'ranged', duties: ['guide'] }), '远 | 引导');
  assert.equal(encounterMarkText({ duties: ['guide', 'teach'], attackType: 'summon' }), '召 | 引导·教学');
  assert.equal(encounterMarkText({ attackType: 'ranged', duties: ['guide'], unlinked: true }), '远 | 引导 | 未关联');
  assert.equal(encounterMarkText({}), '');
  assert.equal(encounterMarkText({ attackType: '', duties: [] }), '');
  assert.equal(encounterMarkText({ attackType: 'laser', duties: ['guide'] }), '引导');
  assert.equal(encounterMarkText({ attackType: 'ranged', duties: ['lure'] }), '远');
  assert.equal(encounterMarkText({ attackType: 'laser', duties: ['tank'] }), '');
  assert.equal(encounterMarkText(null), '');
  assert.equal(encounterMarkText('ranged'), '');
  assert.equal(encounterMarkText({ attackType: 3, duties: { guide: true } }), '');
  assert.equal(encounterMarkText({ attackType: 'toString', duties: ['constructor'] }), '');
});

test('收集物图标：方式 2 种外框 + 类型 6 种内芯，glyph / 轮廓 / 颜色互不相同', () => {
  assert.deepEqual([...COLLECT_METHOD_ORDER], ['pickup', 'chest']);
  const methods = COLLECT_METHOD_ORDER.map((id) => COLLECT_METHOD_SPECS[id]);
  assert.equal(new Set(methods.map((spec) => spec.glyph)).size, 2);
  assert.equal(new Set(methods.map((spec) => spec.path)).size, 2);
  assert.equal(new Set(methods.map((spec) => spec.label)).size, 2);
  assert.equal(new Set(methods.map((spec) => spec.color)).size, 2);
  assert.equal(COLLECT_METHOD_SPECS.pickup.label, '直接拾取');
  assert.equal(COLLECT_METHOD_SPECS.chest.label, '宝箱');
  for (const method of methods) {
    assert.equal(method.viewBox, ICON_VIEWBOX);
    assert.ok(method.path.startsWith('M'));
    assert.ok(method.innerScale > 0 && method.innerScale < 1);
    assert.equal(method.innerOffset.length, 2);
    assert.ok(method.frameStrokeWidth > 0);
    assert.ok(method.radius > 0);
  }
  assert.equal(collectTypeSpecs, COLLECT_TYPE_SPECS, '小写别名指向同一份冻结对象');
  assert.deepEqual([...COLLECT_TYPE_ORDER],
    ['common_material', 'rare_material', 'core_material', 'weapon', 'armor', 'accessory']);
  const types = COLLECT_TYPE_ORDER.map((id) => COLLECT_TYPE_SPECS[id]);
  assert.equal(new Set(types.map((spec) => spec.label)).size, 6);
  assert.equal(new Set(types.map((spec) => spec.glyph)).size, 6);
  assert.equal(new Set(types.map((spec) => spec.path)).size, 6);
  assert.equal(new Set(types.map((spec) => spec.color)).size, 6);
  for (const spec of types) {
    assert.equal(spec.viewBox, ICON_VIEWBOX);
    assert.equal(spec.fillRule, 'evenodd');
    assert.ok(spec.path.startsWith('M'));
    assert.ok(spec.description.length > 0);
  }
  // 颜色口径：普通材料绿 / 稀有蓝 / 核心橙红 / 武器红 / 防具钢青 / 饰品紫
  assert.equal(COLLECT_TYPE_SPECS.common_material.color, '#4caf50');
  assert.equal(COLLECT_TYPE_SPECS.rare_material.color, '#3b9cff');
  assert.equal(COLLECT_TYPE_SPECS.core_material.color, '#ff6b35');
  assert.equal(COLLECT_TYPE_SPECS.weapon.color, '#e5484d');
  assert.equal(COLLECT_TYPE_SPECS.armor.color, '#4fa9b8');
  assert.equal(COLLECT_TYPE_SPECS.accessory.color, '#b07bff');
  // 外层框架与内芯符号是两套 id，不在同一个命名空间里撞名
  assert.equal(new Set([...methods.map((spec) => spec.glyph), ...types.map((spec) => spec.glyph)]).size, 8);
  assert.equal(collectMethodSpec('pickup'), COLLECT_METHOD_SPECS.pickup);
  assert.equal(collectMethodSpec('magnet'), null);
  assert.equal(collectMethodSpec(null), null);
  assert.equal(collectMethodSpec('toString'), null);
  assert.equal(collectTypeSpec('weapon'), COLLECT_TYPE_SPECS.weapon);
  assert.equal(collectTypeSpec('wood'), null);
  assert.equal(collectTypeSpec(7), null);
  assert.equal(collectTypeSpec('constructor'), null);
});

test('collectIconModel：2×6 = 12 种完整组合；只含单边 / 坏值是明确 fallback', () => {
  const models = [];
  for (const methodId of COLLECT_METHOD_ORDER) {
    for (const typeId of COLLECT_TYPE_ORDER) {
      const method = COLLECT_METHOD_SPECS[methodId];
      const type = COLLECT_TYPE_SPECS[typeId];
      const model = collectIconModel({ kind: 'collect', collectMethod: methodId, collectType: typeId });
      assert.equal(model.complete, true, `${methodId}+${typeId} 应完整`);
      assert.equal(model.fallback, false);
      assert.equal(model.method, method);
      assert.equal(model.type, type);
      assert.equal(model.glyph, `${method.glyph}+${type.glyph}`);
      assert.equal(model.color, type.color, '主色取内芯类型色');
      assert.equal(model.label, `${method.label} · ${type.label}`);
      assert.equal(model.radius, method.radius);
      models.push(model);
    }
  }
  assert.equal(models.length, 12);
  assert.equal(new Set(models.map((model) => model.glyph)).size, 12, '12 个组合的 glyph 不重复');
  assert.equal(new Set(models.map((model) => `${model.method.glyph}:${model.type.glyph}`)).size, 12);
  // 同一类型下两种方式的差异：外框 glyph / path / label / 颜色都不同
  for (const typeId of COLLECT_TYPE_ORDER) {
    const row = models.filter((model) => model.type.id === typeId);
    assert.equal(row.length, 2);
    assert.notEqual(row[0].method.glyph, row[1].method.glyph, typeId + ' 两种方式的 glyph 不同');
    assert.notEqual(row[0].method.path, row[1].method.path);
    assert.notEqual(row[0].method.label, row[1].method.label);
    assert.notEqual(row[0].method.color, row[1].method.color);
    assert.equal(row[0].color, row[1].color, '同类型主色相同');
  }
  // 同一方式下六类的差异：内芯 glyph / path / 颜色都不同
  for (const methodId of COLLECT_METHOD_ORDER) {
    const row = models.filter((model) => model.method.id === methodId);
    assert.equal(row.length, 6);
    assert.equal(new Set(row.map((model) => model.type.glyph)).size, 6);
    assert.equal(new Set(row.map((model) => model.type.path)).size, 6);
    assert.equal(new Set(row.map((model) => model.color)).size, 6);
  }

  const onlyMethod = collectIconModel({ kind: 'collect', collectMethod: 'pickup' });
  assert.equal(onlyMethod.complete, false);
  assert.equal(onlyMethod.fallback, true);
  assert.equal(onlyMethod.method.id, 'pickup');
  assert.equal(onlyMethod.type, null);
  assert.equal(onlyMethod.glyph, null);
  assert.equal(onlyMethod.color, null);
  assert.equal(onlyMethod.label, '直接拾取');

  const onlyType = collectIconModel({ kind: 'collect', collectType: 'weapon' });
  assert.equal(onlyType.complete, false);
  assert.equal(onlyType.fallback, true);
  assert.equal(onlyType.method, null);
  assert.equal(onlyType.type.id, 'weapon');
  assert.equal(onlyType.glyph, null);
  assert.equal(onlyType.color, '#e5484d');
  assert.equal(onlyType.label, '武器');

  const bad = collectIconModel({ kind: 'collect', collectMethod: 'magnet', collectType: 'wood' });
  assert.equal(bad.complete, false);
  assert.equal(bad.fallback, true);
  assert.equal(bad.method, null);
  assert.equal(bad.type, null);
  assert.equal(bad.glyph, null);
  assert.equal(bad.label, '');

  const empty = collectIconModel({ kind: 'collect' });
  assert.equal(empty.complete, false);
  assert.equal(empty.fallback, true);
  assert.equal(empty.method, null);
  assert.equal(empty.type, null);
  assert.equal(collectIconModel(null), null);
  assert.equal(collectIconModel({ kind: 'spawn', collectMethod: 'pickup', collectType: 'weapon' }), null);
});

test('字段表：新 select 字段有中文标签 / 选项 / plain，值域与规则模块一致', () => {
  const fields = markerFieldsOf('encounter');
  const byKey = (kind, key) => markerFieldsOf(kind).find((field) => field.key === key);
  const enc = {
    attackType: byKey('encounter', 'attackType'),
    patrolMode: byKey('encounter', 'patrolMode'),
  };
  const duties = byKey('encounter', 'duties');
  const col = {
    collectMethod: byKey('collect', 'collectMethod'),
    collectType: byKey('collect', 'collectType'),
  };
  assert.deepEqual(enc.attackType.options.map(([value]) => value), Object.keys(ENCOUNTER_ATTACK_LABELS));
  assert.deepEqual(enc.attackType.options.map(([, label]) => label), ['远程', '近战', '召唤']);
  assert.equal(duties.kind, 'multi');
  assert.equal(duties.plain, true);
  assert.equal(duties.attr, undefined);
  assert.match(duties.label, /[\u4e00-\u9fff]/);
  assert.deepEqual(duties.options, [
    ['guide', '引导'], ['show', '演出'], ['escort', '护援'], ['drive', '驱赶'], ['ability_lock', '能力锁'], ['teach', '教学'],
  ]);
  assert.deepEqual(enc.patrolMode.options, [['loop', '循环'], ['pingpong', '往返']]);
  assert.deepEqual(col.collectMethod.options.map(([value]) => value), [...COLLECT_METHOD_ORDER]);
  assert.deepEqual(col.collectMethod.options.map(([, label]) => label),
    COLLECT_METHOD_ORDER.map((id) => COLLECT_METHOD_SPECS[id].label));
  assert.deepEqual(col.collectType.options.map(([value]) => value), [...COLLECT_TYPE_ORDER]);
  assert.deepEqual(col.collectType.options.map(([, label]) => label),
    COLLECT_TYPE_ORDER.map((id) => COLLECT_TYPE_SPECS[id].label));
  for (const spec of [...Object.values(enc), ...Object.values(col)]) {
    assert.equal(spec.kind, 'select');
    assert.equal(spec.plain, true, spec.key + ' 让面板只显示中文标签');
    assert.match(spec.label, /[\u4e00-\u9fff]/, spec.key + ' 的 label 用中文');
    assert.equal(spec.attr, undefined, spec.key + ' 是顶层平铺字段');
  }
  // 旧字段保持原样，path 的 spec / setMarkerField 行为没有动
  assert.equal(fields.find((field) => field.key === 'role').kind, 'select');
  assert.equal(fields.find((field) => field.key === 'tier').kind, 'select');
  assert.equal(fields.find((field) => field.key === 'path').kind, 'path');
  assert.equal(markerFieldSpec('spawn', 'attackType'), null);
  assert.equal(markerFieldSpec('collect', 'patrolMode'), null);
});

test('setMarkerField：只读四字段被拦，duties / patrolMode 可写 / 清空 / 拒非法 / 错 kind 拒绝；新建不编造字段', () => {
  const doc = emptyDoc();
  const enc = createMarkerAt(doc, { kind: 'encounter', x: 1, y: 1, z: 0 });
  for (const key of ['attackType', 'duties', 'patrolMode']) {
    assert.equal(key in enc.marker, false, '新建不写 ' + key);
  }
  const marker = enc.marker;
  assert.equal(setMarkerField(doc, enc.id, 'role', 'patrol').ok, true);
  // 只读四字段：不关联设计、直接写也被拦
  for (const [key, value] of [['tier', 'normal'], ['attackType', 'ranged'], ['activePassive', 'active'], ['bodySize', 't2']]) {
    const out = setMarkerField(doc, enc.id, key, value);
    assert.equal(out.ok, false, key);
    assert.equal(out.reason, 'DESIGN_READONLY', key);
  }
  // 关联设计后只读字段由 linkMarkerToDesign 带入
  assert.equal(createMonsterDesign(doc, {
    name: '甲', tier: 'normal', attackType: 'ranged', activePassive: 'active', bodySize: 't2',
  }).ok, true);
  assert.equal(linkMarkerToDesign(doc, enc.id, '甲').ok, true);
  assert.equal(marker.tier, 'normal');
  assert.equal(marker.attackType, 'ranged');
  assert.equal(marker.activePassive, 'active');
  assert.equal(marker.bodySize, 't2');
  // 关联后仍然不可手改
  for (const [key, value] of [['tier', 'elite'], ['attackType', 'melee'], ['activePassive', 'passive'], ['bodySize', 't8']]) {
    const out = setMarkerField(doc, enc.id, key, value);
    assert.equal(out.ok, false, key);
    assert.equal(out.reason, 'DESIGN_READONLY', key);
  }
  assert.equal(marker.tier, 'normal');
  assert.equal(marker.attackType, 'ranged');
  assert.equal(marker.activePassive, 'active');
  assert.equal(marker.bodySize, 't2');
  assert.equal(setMarkerField(doc, enc.id, 'duties', ['guide', 'teach']).ok, true);
  assert.equal(setMarkerField(doc, enc.id, 'patrolMode', 'pingpong').ok, true);
  assert.deepEqual(marker.duties, ['guide', 'teach']);
  assert.equal(marker.patrolMode, 'pingpong');
  assert.equal(marker.role, 'patrol', '旧 role 并存、不被替代');
  // 合法性：坏值拒绝且不改原值
  assert.equal(setMarkerField(doc, enc.id, 'duties', ['tank']).ok, false);
  assert.equal(setMarkerField(doc, enc.id, 'patrolMode', 'zigzag').ok, false);
  assert.deepEqual(marker.duties, ['guide', 'teach']);
  assert.equal(marker.patrolMode, 'pingpong');
  // 任意 encounter 都能写 path（预览），旧 path 解析不变
  assert.equal(setMarkerField(doc, enc.id, 'path', '0,0; 4,0').ok, true);
  assert.deepEqual(marker.path, [[0, 0], [4, 0]]);
  // 空值 = 删键
  assert.equal(setMarkerField(doc, enc.id, 'patrolMode', '').ok, true);
  assert.equal('patrolMode' in marker, false, 'patrolMode 清空后键消失');
  assert.equal(setMarkerField(doc, enc.id, 'duties', '').ok, true);
  assert.equal('duties' in marker, false, 'duties 清空后键消失');
  assert.equal(setMarkerField(doc, enc.id, 'duties', ['guide']).ok, true);
  assert.deepEqual(marker.duties, ['guide']);
  assert.equal(setMarkerField(doc, enc.id, 'duties', []).ok, true);
  assert.equal('duties' in marker, false, '空数组 = 删键');
  assert.equal(setMarkerField(doc, enc.id, 'duties', ['guide']).ok, true);
  // 可写字段属于可编辑语义字段：写入不会改变"不许变"的投影
  const before = semanticProjection(doc);
  assert.equal(setMarkerField(doc, enc.id, 'duties', ['teach']).ok, true);
  assert.deepEqual(semanticProjection(doc), before);

  // collect 两个字段同样可写 / 清空 / 拒非法
  const col = createMarkerAt(doc, { kind: 'collect', x: 2, y: 1, z: 0 });
  for (const key of ['collectMethod', 'collectType']) {
    assert.equal(key in col.marker, false, '新建不写 ' + key);
  }
  assert.equal(setMarkerField(doc, col.id, 'collectMethod', 'chest').ok, true);
  assert.equal(setMarkerField(doc, col.id, 'collectType', 'accessory').ok, true);
  assert.equal(col.marker.collectMethod, 'chest');
  assert.equal(col.marker.collectType, 'accessory');
  assert.equal(setMarkerField(doc, col.id, 'collectMethod', 'gift').ok, false);
  assert.equal(setMarkerField(doc, col.id, 'collectType', 'wood').ok, false);
  assert.equal(col.marker.collectMethod, 'chest');
  assert.equal(col.marker.collectType, 'accessory');
  for (const key of ['collectMethod', 'collectType']) {
    assert.equal(setMarkerField(doc, col.id, key, '').ok, true);
    assert.equal(key in col.marker, false);
  }

  // 错 kind：字段不属于该类型 → 拒绝，且不落键
  for (const [id, key, value] of [
    [col.id, 'attackType', 'ranged'], [col.id, 'duties', ['guide']], [col.id, 'patrolMode', 'loop'],
    [enc.id, 'collectMethod', 'pickup'], [enc.id, 'collectType', 'weapon'],
  ]) {
    const target = doc.birdseye.markers.find((item) => item.id === id);
    const out = setMarkerField(doc, id, key, value);
    assert.equal(out.ok, false, `${target.kind} 不接受 ${key}`);
    assert.match(out.reason, /不属于/);
    assert.equal(key in target, false);
  }
  const spawn = createMarkerAt(doc, { kind: 'spawn', x: 0, y: 0, z: 0 });
  assert.equal(setMarkerField(doc, spawn.id, 'attackType', 'ranged').ok, false);
  assert.equal(setMarkerField(doc, spawn.id, 'collectType', 'weapon').ok, false);
});

test('buildModel 透传五个平铺字段并保留旧字段；markerIconModel 按 kind 给唯一模型', () => {
  const doc = emptyDoc();
  doc.monsterDesigns = [{ name: 'E-01', tier: 'elite', attackType: 'ranged' }];
  doc.birdseye.markers.push(
    {
      id: 'M1', kind: 'encounter', pos: [1, 2, 0], tier: 'elite', role: 'patrol', count: 2,
      attackType: 'ranged', duties: ['guide'], patrolMode: 'pingpong',
      path: [[0, 0], [4, 0], [4, 4]], ref: 'E-01',
    },
    { id: 'M2', kind: 'collect', pos: [2, 2, 0], tier: 'important', count: 1, ref: '宝箱',
      collectMethod: 'chest', collectType: 'weapon' },
    { id: 'M3', kind: 'spawn', pos: [0, 0, 0] },
    { id: 'M4', kind: 'checkpoint', pos: [3, 0, 0] },
    { id: 'M5', kind: 'encounter', pos: [6, 0, 0], tier: 'normal', role: 'guard' },
    { id: 'M6', kind: 'label', pos: [6, 6, 0] },
  );
  const model = buildModel(doc);
  const byId = (id) => model.markers.find((marker) => marker.id === id);
  const m1 = byId('M1');
  assert.equal(m1.attackType, 'ranged');
  assert.deepEqual(m1.duties, ['guide']);
  assert.equal(m1.patrolMode, 'pingpong');
  assert.equal(m1.unlinked, false, 'E-01 在设计清单里');
  assert.equal(m1.collectMethod, '');
  assert.equal(m1.collectType, '');
  assert.equal(m1.tier, 'elite');
  assert.equal(m1.role, 'patrol');
  assert.equal(m1.count, 1, '旧的 count=2 也只算一个投放点');
  assert.deepEqual(m1.path, [[0, 0], [4, 0], [4, 4]]);
  const m2 = byId('M2');
  assert.equal(m2.collectMethod, 'chest');
  assert.equal(m2.collectType, 'weapon');
  assert.equal(m2.tier, 'important');
  assert.equal(m2.count, 1);
  const legacy = byId('M5');
  assert.equal(legacy.attackType, '');
  assert.deepEqual(legacy.duties, []);
  assert.equal(legacy.unlinked, true, '没有 ref / 不在设计清单 → 未关联');
  assert.equal(legacy.patrolMode, '');
  assert.equal(legacy.collectMethod, '');
  assert.equal(legacy.collectType, '');

  const icon1 = markerIconModel(m1);
  assert.equal(icon1.kind, 'encounter');
  assert.equal(icon1.tier, 'elite');
  assert.equal(icon1.spec, ENCOUNTER_ICON_SPECS.elite);
  assert.equal(icon1.glyph, 'star');
  assert.equal(icon1.shape, 'star');
  assert.equal(icon1.radius, MARKER_ICON_RADIUS);
  assert.equal(icon1.rank, 3);
  assert.equal(icon1.color, ENEMY_TIER_COLOR.elite);
  assert.equal(icon1.fallback, false);
  assert.equal(icon1.markText, '远 | 引导');
  assert.equal(icon1.label, '精英');

  const icon2 = markerIconModel(m2);
  assert.equal(icon2.kind, 'collect');
  assert.equal(icon2.complete, true);
  assert.equal(icon2.fallback, false);
  assert.equal(icon2.method, COLLECT_METHOD_SPECS.chest);
  assert.equal(icon2.type, COLLECT_TYPE_SPECS.weapon);
  assert.equal(icon2.glyph, 'chest_frame+sword');
  assert.equal(icon2.label, '宝箱 · 武器');
  assert.equal(icon2.color, '#e5484d');

  const spawnModel = markerIconModel(byId('M3'));
  assert.equal(spawnModel.kind, 'spawn');
  assert.equal(spawnModel.label, '出生点');
  assert.equal(spawnModel.glyph, 'spawn');
  assert.equal(spawnModel.shape, MARKER_STYLE.spawn.shape);
  assert.equal(spawnModel.color, MARKER_STYLE.spawn.color);
  const checkpointModel = markerIconModel(byId('M4'));
  assert.equal(checkpointModel.kind, 'checkpoint');
  assert.equal(checkpointModel.label, '存档');
  assert.equal(checkpointModel.glyph, 'checkpoint');
  assert.equal(checkpointModel.shape, MARKER_STYLE.checkpoint.shape);
  assert.equal(checkpointModel.color, MARKER_STYLE.checkpoint.color);

  // 旧数据 / 坏值：兜底模型，不抛错
  const legacyIcon = markerIconModel(legacy);
  assert.equal(legacyIcon.kind, 'encounter');
  assert.equal(legacyIcon.spec, ENCOUNTER_ICON_SPECS.normal);
  assert.equal(legacyIcon.unlinked, true);
  assert.equal(legacyIcon.markText, '未关联', '没有关联设计的投放点标「未关联」');
  const fallbackIcon = markerIconModel({ kind: 'encounter', tier: 'legendary', attackType: 'bad' });
  assert.equal(fallbackIcon.fallback, true);
  assert.equal(fallbackIcon.spec, ENCOUNTER_ICON_FALLBACK);
  assert.equal(fallbackIcon.tier, '');
  assert.equal(fallbackIcon.radius, MARKER_ICON_RADIUS);
  assert.equal(fallbackIcon.markText, '');
  const incompleteIcon = markerIconModel({ kind: 'collect', collectMethod: 'pickup' });
  assert.equal(incompleteIcon.kind, 'collect');
  assert.equal(incompleteIcon.complete, false);
  assert.equal(incompleteIcon.fallback, true);
  // 其它 kind / 空 → null
  assert.equal(markerIconModel(byId('M6')), null);
  for (const kind of ['npc', 'quest', 'challenge', 'audio', 'camera', 'cutscene', 'label']) {
    assert.equal(markerIconModel({ kind }), null, kind);
  }
  assert.equal(markerIconModel(null), null);
  assert.equal(markerIconModel(undefined), null);
  assert.equal(markerIconModel({}), null);
});

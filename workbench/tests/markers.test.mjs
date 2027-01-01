// 标记纯函数层（TASK-042 S1）：新建 / 按 kind 改字段 / attrs 增删改 / id 唯一。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel, MARKER_KINDS } from '../src/shared/model.js';
import {
  NPC_ATTR_SPECS, QUEST_ATTR_SPECS,
  CUTSCENE_ATTR_SPECS, CAMERA_ATTR_SPECS, AUDIO_ATTR_SPECS,
  CONCEPT_ATTR_SPECS,
} from '../src/shared/registry.js';
import { nextMarkerId, semanticProjection, geometryProjection } from '../src/shared/edit.js';
import {
  MARKER_FIELD_SPECS, markerFieldsOf, markerFieldSpec, createMarkerAt,
  setMarkerField, setMarkerAttrs, removeMarkerAttr, parseMarkerPath,
  formatMarkerPath, isMarkerAttrValue, markerAttrRows,
} from '../src/shared/markers.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const load = (name) => JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8'));

function emptyDoc() {
  return { schema: 'level-whitebox/1', meta: { levelId: 'T' }, areas: [], birdseye: { shapes: [], markers: [] } };
}

test('全部 kind（15 种）都能新建：只写 id / kind / pos / areaId（note 可选）', () => {
  const doc = emptyDoc();
  assert.equal(MARKER_KINDS.length, 15);
  assert.ok(MARKER_KINDS.includes('interact') && MARKER_KINDS.includes('light'));
  assert.ok(MARKER_KINDS.includes('concept'));
  for (const [index, kind] of MARKER_KINDS.entries()) {
    const out = createMarkerAt(doc, { kind, x: index + 0.123456, y: index + 2, z: 0.5, areaId: 'A1' });
    assert.equal(out.ok, true, kind);
    assert.equal(out.marker.kind, kind);
    const wantedKeys = ['areaId', 'id', 'kind', 'pos'];
    if (kind === 'encounter') wantedKeys.push('bodySize');
    assert.deepEqual(Object.keys(out.marker).sort(), wantedKeys.sort());
    assert.equal(out.marker.pos.length, 3);
    assert.equal(out.marker.pos[0], Math.round((index + 0.123456) * 1000) / 1000);
  }
  assert.equal(doc.birdseye.markers.length, MARKER_KINDS.length);
});

test('新建不编造必填字段：encounter 建出来没有 role / tier / ref，由校验器报 P1', () => {
  const doc = emptyDoc();
  const out = createMarkerAt(doc, { kind: 'encounter', x: 1, y: 1, z: 0 });
  assert.equal(out.ok, true);
  for (const field of ['tier', 'role', 'ref', 'group', 'count', 'path', 'trigger', 'note', 'size', 'encounterId', 'wave']) {
    assert.equal(field in out.marker, false, field);
  }
  assert.equal(out.marker.bodySize, 't1', '新建投放点默认小型体');
  assert.equal(out.marker.areaId, '');
});

test('未注册 kind 不给新建入口', () => {
  const doc = emptyDoc();
  const out = createMarkerAt(doc, { kind: 'weird_42', x: 0, y: 0, z: 0 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /未注册/);
  assert.equal(doc.birdseye.markers.length, 0);
});

test('id 唯一且续号：新建接着现有最大编号', () => {
  const doc = emptyDoc();
  createMarkerAt(doc, { kind: 'spawn', x: 0, y: 0, z: 0 });
  createMarkerAt(doc, { kind: 'spawn', x: 1, y: 0, z: 0 });
  assert.deepEqual(doc.birdseye.markers.map((m) => m.id), ['M1', 'M2']);
  assert.equal(nextMarkerId(doc), 'M3');
});

test('字段表与校验器对齐：encounter / collect / challenge / npc / quest 有各自的字段', () => {
  const keys = (kind) => markerFieldsOf(kind).map((field) => field.key);
  assert.deepEqual(keys('encounter'),
    ['tier', 'role', 'attackType', 'duties', 'abilityLockNote', 'ref', 'activePassive', 'bodySize', 'path', 'patrolMode',
      'trigger', 'facing', 'refreshCondition', 'refreshNeed', 'refreshChance', 'summonMethod']);
  assert.deepEqual(keys('collect'), ['tier', 'collectMethod', 'collectType', 'count', 'ref',
    'refreshCondition', 'refreshNeed', 'refreshChance']);
  assert.deepEqual(keys('challenge'), ['ctype', 'stage', 'precursor']);
  // TASK-052：NPC / 任务的字段键名（朝向是 npc_facing，裁决 A1）
  assert.deepEqual(keys('npc'), ['nrole', 'npc_facing', 'radius', 'reveal', 'hint']);
  assert.deepEqual(keys('quest'), ['qrole', 'qname', 'qid', 'npc']);
  // 未注册 kind：没有字段表
  assert.deepEqual(markerFieldsOf('weird_42'), []);
  // 字段表里的键都在校验器的平铺字段名里
  const FLAT = new Set([
    'id', 'areaId', 'kind', 'pos', 'ref', 'facing', 'note', 'tier', 'role', 'group',
    'path', 'trigger', 'count',
    'ctype', 'stage', 'precursor', 'encounterId', 'wave', 'size',
    'attackType', 'duties', 'abilityLockNote', 'patrolMode', 'collectMethod', 'collectType',
    'refreshCondition', 'refreshNeed', 'refreshChance',
    'activePassive', 'bodySize', 'summonMethod', 'summonTriggerId',
  ]);
  // TASK-052：带 spec.attr 的字段（npc / quest）落 attrs，键名必须来自注册表的 attrs 规格
  // TASK-053：批 5 六类的字段同样落 attrs（键名见裁决 A1–A4）
  const ATTR_KEYS = new Set([
    ...Object.keys(NPC_ATTR_SPECS), ...Object.keys(QUEST_ATTR_SPECS),
    ...Object.keys(CUTSCENE_ATTR_SPECS), ...Object.keys(CAMERA_ATTR_SPECS),
    ...Object.keys(AUDIO_ATTR_SPECS),
    ...Object.keys(CONCEPT_ATTR_SPECS),
  ]);
  for (const [kind, specs] of Object.entries(MARKER_FIELD_SPECS)) {
    for (const spec of specs) {
      if (spec.attr) {
        assert.ok(ATTR_KEYS.has(spec.attr), `${kind}.attrs.${spec.attr}`);
        assert.equal(spec.attr, spec.key, `${kind} 的控件键与 attrs 键同名`);
      } else {
        assert.ok(FLAT.has(spec.key), `${kind}.${spec.key}`);
      }
    }
  }
  // facing 给 spawn / checkpoint / respawn / encounter（朝右的箭头；NPC 的朝向仍在 attrs.npc_facing）
  for (const kind of ['spawn', 'checkpoint', 'respawn', 'encounter']) {
    assert.ok(markerFieldSpec(kind, 'facing'), kind + ' 应该有 facing');
  }
  assert.deepEqual(keys('spawn'), ['ref', 'facing']);
  assert.deepEqual(keys('checkpoint'), ['ref', 'facing']);
  assert.deepEqual(keys('respawn'), ['ref', 'facing']);
  for (const removed of ['resource', 'landmark', 'trigger', 'exit', 'viewpoint', 'occluder',
    'mechanism', 'device', 'stealth', 'sightblock', 'fog']) {
    assert.equal(markerFieldsOf(removed).length, 0, removed + ' 已移除，不应再有字段表');
  }
});

test('改语义字段：encounter 的 role / trigger 可写；档位 / 攻击 / 主动被动 / 体型只读；旧 count / group 不是手填字段', () => {
  const doc = emptyDoc();
  const { id } = createMarkerAt(doc, { kind: 'encounter', x: 0, y: 0, z: 0 });
  assert.equal(setMarkerField(doc, id, 'role', 'patrol').ok, true);
  assert.equal(setMarkerField(doc, id, 'count', '3').ok, false);
  assert.equal(setMarkerField(doc, id, 'group', 'G1').ok, false);
  assert.equal(setMarkerField(doc, id, 'trigger', '4.5').ok, true);
  const marker = doc.birdseye.markers[0];
  assert.equal(marker.role, 'patrol');
  assert.equal('count' in marker, false);
  assert.equal(marker.trigger, 4.5);
  // 只读四字段：一律 DESIGN_READONLY、不改数据
  for (const [key, value] of [['tier', 'elite'], ['attackType', 'ranged'], ['activePassive', 'active'], ['bodySize', 't2']]) {
    const out = setMarkerField(doc, id, key, value);
    assert.equal(out.ok, false, key);
    assert.equal(out.reason, 'DESIGN_READONLY', key);
  }
  assert.equal('tier' in marker, false);
  assert.equal('attackType' in marker, false);
  assert.equal('activePassive' in marker, false);
  assert.equal(marker.bodySize, 't1', '创建时缺省体型不动');
  // 未知枚举值同样被只读拦截
  assert.equal(setMarkerField(doc, id, 'tier', 'godtier').reason, 'DESIGN_READONLY');
  // 不属于该 kind 的字段拒绝
  assert.equal(setMarkerField(doc, id, 'mtype', 'key_door').ok, false);
  // 旧 count / group 字段不再属于怪物投放点
  assert.match(setMarkerField(doc, id, 'count', '1').reason, /不属于/);
});

test('留空 = 删键（校验器报缺字段），不写空串占位', () => {
  const doc = emptyDoc();
  const { id } = createMarkerAt(doc, { kind: 'collect', x: 0, y: 0, z: 0 });
  setMarkerField(doc, id, 'tier', 'key');
  assert.equal(doc.birdseye.markers[0].tier, 'key');
  const out = setMarkerField(doc, id, 'tier', '');
  assert.equal(out.ok, true);
  assert.equal('tier' in doc.birdseye.markers[0], false);
});

test('challenge 字段可写', () => {
  const doc = emptyDoc();
  const chal = createMarkerAt(doc, { kind: 'challenge', x: 0, y: 0, z: 0 }).id;
  assert.equal(setMarkerField(doc, chal, 'ctype', 'chase').ok, true);
  assert.equal(setMarkerField(doc, chal, 'stage', 'verify').ok, true);
  assert.equal(setMarkerField(doc, chal, 'precursor', '地面先塌一块').ok, true);
});

test('巡逻路线：文本「x,y；x,y」↔ 数组，少于 2 个点拒绝', () => {
  assert.deepEqual(parseMarkerPath('1,2; 3.5,4'), [[1, 2], [3.5, 4]]);
  assert.equal(parseMarkerPath('1,2'), null);
  assert.equal(parseMarkerPath('1; 2,3'), null);
  assert.equal(formatMarkerPath([[1, 2], [3.5, 4]]), '1,2；3.5,4');
  const doc = emptyDoc();
  const { id } = createMarkerAt(doc, { kind: 'encounter', x: 0, y: 0, z: 0 });
  assert.equal(setMarkerField(doc, id, 'path', '0,0; 4,0; 4,4').ok, true);
  assert.deepEqual(doc.birdseye.markers[0].path, [[0, 0], [4, 0], [4, 4]]);
  assert.equal(setMarkerField(doc, id, 'path', 'only one').ok, false);
});

test('attrs：增 / 改 / 删；键名必须小写', () => {
  const doc = emptyDoc();
  const { id } = createMarkerAt(doc, { kind: 'label', x: 0, y: 0, z: 0 });
  assert.equal(setMarkerAttrs(doc, id, 'bossHp', '120').ok, false);
  assert.equal(setMarkerAttrs(doc, id, 'boss_hp', '120').ok, true);
  assert.equal(doc.birdseye.markers[0].attrs.boss_hp, 120);
  assert.equal(setMarkerAttrs(doc, id, 'boss_hp', '180').ok, true);
  assert.equal(doc.birdseye.markers[0].attrs.boss_hp, 180);
  assert.equal(setMarkerAttrs(doc, id, 'tags', '["a","b"]').ok, true);
  assert.deepEqual(doc.birdseye.markers[0].attrs.tags, ['a', 'b']);
  assert.equal(setMarkerAttrs(doc, id, 'flag', 'true').ok, true);
  assert.equal(doc.birdseye.markers[0].attrs.flag, true);
  assert.equal(setMarkerAttrs(doc, id, 'note2', '{"x":1}').ok, false, '对象值拒绝');
  assert.equal(setMarkerAttrs(doc, id, 'arr', '[{"a":1}]').ok, false, '数组套对象拒绝');
  assert.equal(setMarkerAttrs(doc, id, '', 'x').ok, false);
  assert.equal(isMarkerAttrValue(['a', 1, true]), true);
  assert.equal(isMarkerAttrValue({ a: 1 }), false);
  // 删除
  assert.equal(removeMarkerAttr(doc, id, 'flag').ok, true);
  assert.equal('flag' in doc.birdseye.markers[0].attrs, false);
  assert.equal(removeMarkerAttr(doc, id, 'flag').ok, false);
  assert.deepEqual(markerAttrRows(doc.birdseye.markers[0]).map((row) => row.key), ['boss_hp', 'tags']);
});

test('未注册 kind 的已有标记：能改 attrs，没有字段表也不崩', () => {
  const doc = emptyDoc();
  doc.birdseye.markers.push({ id: 'M1', kind: 'weird_42', pos: [1, 2, 0] });
  assert.equal(setMarkerAttrs(doc, 'M1', 'hp', '10').ok, true);
  assert.equal(setMarkerField(doc, 'M1', 'tier', 'boss').ok, false);
});

test('老夹具打开：标记一颗不少，模型投影带新字段且不改老字段', () => {
  for (const name of ['L01_Level.json', 'H01_Level.json', 'K01_Level.json', 'L07_Level.json']) {
    const doc = load(name);
    const before = doc.birdseye.markers.length;
    const model = buildModel(doc);
    assert.equal(model.markers.length, before, name);
    for (const marker of model.markers) {
      assert.equal(typeof marker.group, 'string');
      assert.equal(marker.attrs === null || typeof marker.attrs === 'object', true);
      assert.equal(marker.pos.length, 3);
    }
  }
});

test('投影口径：改标记语义字段 / attrs 不算「改了不许变的字段」', () => {
  const doc = emptyDoc();
  const { id } = createMarkerAt(doc, { kind: 'encounter', x: 0, y: 0, z: 0 });
  const before = semanticProjection(doc);
  setMarkerField(doc, id, 'role', 'guard');
  setMarkerAttrs(doc, id, 'hp', '9');
  assert.deepEqual(semanticProjection(doc), before);
  assert.deepEqual(geometryProjection(doc), geometryProjection(doc));
  // 改 kind / id 仍会露出来（这两样不许变）
  doc.birdseye.markers[0].kind = 'label';
  assert.notDeepEqual(semanticProjection(doc), before);
});

test('note：全部 kind 都能写、能读回、清空后键消失（未注册 kind 仍不给）', () => {
  const doc = emptyDoc();
  for (const kind of MARKER_KINDS) {
    const { id } = createMarkerAt(doc, { kind, x: 0, y: 0, z: 0 });
    const out = setMarkerField(doc, id, 'note', '备注-' + kind);
    assert.equal(out.ok, true, kind);
    assert.equal(doc.birdseye.markers.find((m) => m.id === id).note, '备注-' + kind, kind);
    const cleared = setMarkerField(doc, id, 'note', '');
    assert.equal(cleared.ok, true, kind);
    assert.equal('note' in doc.birdseye.markers.find((m) => m.id === id), false, kind);
  }
  doc.birdseye.markers.push({ id: 'MX', kind: 'weird_42', pos: [0, 0, 0] });
  assert.equal(setMarkerField(doc, 'MX', 'note', 'x').ok, false);
});

test('字段表隔离：collect 保留 count；怪物有 role/path/trigger/主被动/体型；旧遭遇战字段已移除', () => {
  const keysOf = (kind) => markerFieldsOf(kind).map((field) => field.key);
  for (const kind of MARKER_KINDS) {
    const keys = keysOf(kind);
    if (kind !== 'encounter' && kind !== 'collect') {
      assert.equal(keys.includes('count'), false, kind + ' 不该有 count');
      assert.equal(keys.includes('tier'), false, kind + ' 不该有 tier');
    }
    if (kind !== 'encounter') {
      for (const key of ['role', 'path', 'trigger']) {
        assert.equal(keys.includes(key), false, kind + ' 不该有 ' + key);
      }
    }
    // 顶层 facing 只给 spawn / checkpoint / respawn / encounter
    const facingKinds = ['spawn', 'checkpoint', 'respawn', 'encounter'];
    assert.equal(keys.includes('facing'), facingKinds.includes(kind),
      kind + (facingKinds.includes(kind) ? ' 应该有 facing' : ' 不该有 facing'));
    for (const key of ['encounterId', 'wave', 'size', 'group']) {
      assert.equal(keys.includes(key), false, kind + ' 已取消旧字段 ' + key);
    }
    // 2026-12-17：展示 / 巡逻编排字段只给对应的 kind
    for (const key of ['attackType', 'duties', 'abilityLockNote', 'patrolMode']) {
      assert.equal(keys.includes(key), kind === 'encounter', kind + ' 的 ' + key + ' 隔离口径不对');
    }
    assert.equal(keys.includes('summonMethod'), kind === 'encounter', kind + ' 的 summonMethod 表项');
    for (const key of ['collectMethod', 'collectType']) {
      assert.equal(keys.includes(key), kind === 'collect', kind + ' 的 ' + key + ' 隔离口径不对');
    }
  }
  // 第 2 轮退回点名的 4 种：确实没有 count
  for (const kind of ['spawn', 'checkpoint']) {
    assert.equal(keysOf(kind).includes('count'), false, kind);
  }
  // 机关 / 挑战的隔离名单（validate_layout.py:1470 / :1490 同款）
  for (const kind of ['challenge']) {
    for (const key of ['tier', 'count', 'role', 'group', 'path', 'trigger', 'encounterId', 'wave', 'size']) {
      assert.equal(keysOf(kind).includes(key), false, kind + ' 不该有 ' + key);
    }
  }
});

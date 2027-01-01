// 2026-12-23 内容缩放文字（用户逐条确认）：
// 三档门槛 / 每类文字 / 刷新条件 / 名称选填 / 内容描述合并 / 屏幕避让 / 2D·3D 接线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import {
  buildContentLabels, contentLabelLines, contentLabelTier, refreshLineOf,
  CONTENT_LABEL_MID_PX, CONTENT_LABEL_NEAR_PX, estimateLabelWidth,
} from '../src/shared/content-labels.js';
import { layoutContentLabels } from '../src/shared/content-label-layout.js';
import {
  markerDescriptionOf, setMarkerDescription, markerFieldsOf,
  setMarkerField, REFRESH_CONDITION_DEFAULT,
} from '../src/shared/markers.js';
import { setTriggerZoneField } from '../src/shared/trigger-zones.js';
import { createEncounterAt, setEncounterField } from '../src/shared/encounters.js';
import { sideHtml, terrainContentHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');

function allDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'T', name: '文字测试' },
    monsterDesigns: [{ name: '骷髅兵', tier: 'elite', attackType: 'melee', activePassive: 'active', bodySize: 't2' }],
    birdseye: {
      shapes: [],
      markers: [
        { id: 'M1', kind: 'spawn', pos: [0, 0, 0], ref: '入口' },
        { id: 'M2', kind: 'checkpoint', pos: [1, 0, 0], ref: 'CP-01' },
        { id: 'M3', kind: 'respawn', pos: [2, 0, 0] },
        {
          id: 'M4', kind: 'encounter', pos: [3, 0, 0], ref: '骷髅兵',
          tier: 'elite', role: 'patrol', attackType: 'melee', duties: ['guide'],
          activePassive: 'active', bodySize: 't2', count: 2,
        },
        {
          id: 'M5', kind: 'collect', pos: [4, 0, 0], tier: 'core',
          collectMethod: 'chest', collectType: 'weapon', count: 2,
        },
        { id: 'M6', kind: 'label', pos: [5, 0, 0], ref: '别掉下去' },
        { id: 'M7', kind: 'challenge', pos: [6, 0, 0], ctype: 'platforming', stage: 'practice', precursor: '看见对面的平台' },
        {
          id: 'M8', kind: 'npc', pos: [7, 0, 0], ref: '铁匠',
          attrs: { nrole: 'trade', reveal: 'on_look', hint: '要看看货吗？', radius: 300, npc_facing: 90 },
        },
        {
          id: 'M9', kind: 'quest', pos: [8, 0, 0],
          attrs: { qrole: 'giver', qid: 'Q03', npc: 'M8' },
        },
        {
          id: 'M10', kind: 'cutscene', pos: [9, 0, 0], note: '给玩家一点停顿',
          attrs: { duration: 12, skippable: false, memo: '旧备注也保留' },
        },
        {
          id: 'M11', kind: 'camera', pos: [10, 0, 0], note: '切镜要干脆',
          attrs: { cam_facing: 180, cam_control: 'locked', cam_need: '让玩家回头看见桥断了', memo: '旧的镜头备注' },
        },
        { id: 'M12', kind: 'audio', pos: [11, 0, 0], attrs: { atype: 'ambient', radius: 800 } },
        { id: 'M13', kind: 'interact', pos: [12, 0, 0], ref: '机关拉杆' },
        { id: 'M14', kind: 'light', pos: [13, 0, 0], attrs: { ltype: 'street_lamp', lstyle: 'default', lrange: 8 } },
        { id: 'M15', kind: 'concept', pos: [14, 0, 0], attrs: { concept_bubble: 'B1' } },
      ],
    },
    guides: [{
      id: 'G1', name: '让玩家看见高台', category: 'wayfind', intent: '抬头', pos: [2, 2, 0],
      verdict: 'pending', devStatus: 'in_progress', children: [],
    }],
    encounters: [{
      id: 'E1', name: '', triggerBox: { center: [3, 0, 0], size: [6, 6, 3] },
      waveCount: 2, clearCondition: 'all_dead', note: '',
    }],
    triggerZones: [{
      id: 'T1', name: '开桥', box: { center: [5, 5, 0], size: [6, 6, 3] },
      targets: [{ type: 'show', ref: 'S03', order: 0 }], conditions: [{ kind: 'key', ref: 'K1' }],
    }],
    bubble: { nodes: [{ id: 'B1', label: '废弃钟楼', concept: { image: 'clock.png', keywords: ['荒废', '压迫', '暮色'] } }] },
    waterBodies: [{ id: 'W1', kind: 'river', path: [[0, 9, 0], [8, 9, 0]], width: 4 }],
    prototypes: {
      needs: [{ id: 'PN01', name: '机关_门01', kind: 'basic', copyId: 'PC001' }],
      placements: [{
        id: 'PP01', copyId: 'PC001', needId: 'PN01', pos: [6, 6, 0], initialState: 'closed',
        params: {}, controls: ['PP02', 'PP03'], note: '',
      }],
    },
  };
}

function allModel() {
  const doc = allDoc();
  const model = buildModel(doc);
  model.protoById = { PC001: { id: 'PC001', name: '机关_门01', kind: 'basic', states: [{ value: 'closed', label: '关闭' }] } };
  return { doc, model };
}

function labelsOf(model) {
  const rows = buildContentLabels(model);
  const by = (key) => rows.find((row) => row.key === key);
  const near = (key) => contentLabelLines(by(key), 'near', { full: true });
  return { rows, by, near };
}

test('三档门槛：同一把尺，30px 中 / 48px 近；选中或悬停强制近档', () => {
  assert.equal(CONTENT_LABEL_MID_PX, 30);
  assert.equal(CONTENT_LABEL_NEAR_PX, 48);
  assert.equal(contentLabelTier(0), 'none');
  assert.equal(contentLabelTier(29.9), 'none');
  assert.equal(contentLabelTier(30), 'mid');
  assert.equal(contentLabelTier(47.9), 'mid');
  assert.equal(contentLabelTier(48), 'near');
  assert.equal(contentLabelTier(1, true), 'near', '选中 / 悬停不受缩放门槛影响');
});

test('旧常驻三标：出生 / 存档 / 复活点的文字，近档第二行有引用才有', () => {
  const { model } = allModel();
  const { near, by } = labelsOf(model);
  assert.equal(by('marker:M1').name, '出生点');
  assert.deepEqual(by('marker:M1').extras, ['引用：入口']);
  assert.equal(by('marker:M2').name, '存档点');
  assert.deepEqual(by('marker:M2').extras, ['引用：CP-01']);
  assert.equal(by('marker:M3').name, '复活点');
  assert.deepEqual(near('marker:M3'), ['复活点'], '没填引用就只有一行');
});

test('敌人：名称 / 档位·定位·攻击·功能·主动被动·体型 / 数量不再进文字 / 刷新条件', () => {
  const { model } = allModel();
  const { by, near } = labelsOf(model);
  assert.equal(by('marker:M4').name, '敌人 · 骷髅兵');
  assert.deepEqual(near('marker:M4'), [
    '敌人 · 骷髅兵',
    '精英 · 巡逻 · 近战 · 引导 · 主动 · 中型体',
    '刷新条件：可重复刷新',
  ]);
  assert.deepEqual(contentLabelLines(by('marker:M4'), 'mid'), ['敌人 · 骷髅兵'], '中档只有第一行');
});

test('收集：类型当名字；方式·档位·数量；近档带刷新条件', () => {
  const { model } = allModel();
  const { by, near } = labelsOf(model);
  assert.equal(by('marker:M5').name, '收集 · 武器');
  assert.deepEqual(near('marker:M5'), ['收集 · 武器', '宝箱 · 核心 · ×2', '刷新条件：可重复刷新']);
});

test('标注 / 玩法机关（旧数据）/ NPC / 任务点', () => {
  const { model } = allModel();
  const { by, near } = labelsOf(model);
  assert.deepEqual(near('marker:M6'), ['标注 · 别掉下去']);
  assert.deepEqual(near('marker:M7'), ['玩法机关 · 平台跳跃', '练习 · 前兆：看见对面的平台']);
  assert.deepEqual(near('marker:M8'), ['NPC · 铁匠', '交易 · 拐进去才见 · 要看看货吗？']);
  assert.deepEqual(near('marker:M9'), ['任务点 · Q03', '发布 · 关联 NPC：铁匠（M8）']);
});

test('演出 / 镜头：内容描述合并旧两处备注；镜头不再显示臂长 / 俯仰 / 净空', () => {
  const { model } = allModel();
  const { near } = labelsOf(model);
  assert.deepEqual(near('marker:M10'), [
    '演出 · 12秒', '不可跳过', '内容描述：旧备注也保留 / 给玩家一点停顿',
  ]);
  assert.deepEqual(near('marker:M11'), [
    '镜头 · 让玩家回头看见桥断了', '玩家不可控制', '内容描述：旧的镜头备注 / 切镜要干脆',
  ]);
  const cam = near('marker:M11').join(' ');
  for (const banned of ['臂', '俯仰', '净空']) assert.equal(cam.includes(banned), false, '不再显示 ' + banned);
});

test('音频 / 交互物 / 光源 / 概念图 / 水域 / 引导', () => {
  const { model } = allModel();
  const { by, near } = labelsOf(model);
  assert.deepEqual(near('marker:M12'), ['音频 · 环境', '半径 8米']);
  assert.deepEqual(near('marker:M13'), ['交互物 · 机关拉杆', '刷新条件：可重复刷新']);
  assert.match(near('marker:M14').join(' | '), /^光源 · .* \| /);
  assert.ok(near('marker:M14').join(' | ').includes('照射范围 8米'));
  assert.deepEqual(near('marker:M15'), ['概念图 · 废弃钟楼', '荒废、压迫、暮色']);
  assert.deepEqual(near('guide:G1'), ['引导 · 让玩家看见高台', '指路 · 待检查 · 进行中']);
  assert.deepEqual(near('water:W1'), ['河']);
});

test('触发召唤点 / 触发事件：点有自己的标题与出现方式；旧的遭遇战不再有文字', () => {
  const { doc, model } = allModel();
  const { by, near } = labelsOf(model);
  assert.equal(by('encounter:E1'), undefined, '遭遇战已取消，不再产出文字候选');
  assert.equal(by('trigger-zone:T1').name, '触发事件 · 开桥');
  assert.deepEqual(near('trigger-zone:T1'), ['触发事件 · 开桥', '目标 1 条 · 条件 1 条']);
  doc.birdseye.markers.push({
    id: 'S1', kind: 'encounter', tier: 'trigger_summon', pos: [0, 0, 0], ref: '西侧宝箱',
    summonMethod: '与宝箱交互触发召唤',
  });
  const next = labelsOf(buildModel(doc));
  assert.equal(next.by('marker:S1').name, '触发召唤 · 西侧宝箱');
  assert.deepEqual(next.near('marker:S1'), ['触发召唤 · 西侧宝箱', '出现方式：与宝箱交互触发召唤']);
});

test('触发事件名称可写可清空；机关摆放 / 触发事件 / 遭遇战都有文字', () => {
  const { doc, model } = allModel();
  assert.equal(setTriggerZoneField(doc, 'T1', 'name', '新桥落成').ok, true);
  assert.equal(buildModel(doc).triggerZones[0].name, '新桥落成');
  assert.equal(setTriggerZoneField(doc, 'T1', 'name', '').ok, true);
  assert.equal(buildModel(doc).triggerZones[0].name, '');
  const { near } = labelsOf(model);
  assert.deepEqual(near('proto:PP01'), ['基础机关 · 机关_门01', '关闭 · 控制 2 处']);
});

test('刷新条件四种取值与缺省；概率 / 完成条件按需带出', () => {
  const base = { id: 'M1', kind: 'interact', pos: [0, 0, 0] };
  assert.equal(refreshLineOf(base), '刷新条件：可重复刷新', '缺省 = 可重复刷新');
  assert.equal(REFRESH_CONDITION_DEFAULT, 'repeatable');
  assert.equal(refreshLineOf({ ...base, refreshCondition: 'never' }), '刷新条件：不刷新');
  assert.equal(refreshLineOf({ ...base, refreshCondition: 'repeatable' }), '刷新条件：可重复刷新');
  assert.equal(refreshLineOf({ ...base, refreshCondition: 'after_complete', refreshNeed: '击败桥头全部敌人' }),
    '刷新条件：完成条件后刷新 · 击败桥头全部敌人');
  assert.equal(refreshLineOf({ ...base, refreshCondition: 'probability', refreshChance: 30 }), '刷新条件：概率刷新 30%');
  const doc = allDoc();
  assert.equal(setMarkerField(doc, 'M4', 'refreshCondition', 'probability').ok, true);
  assert.equal(setMarkerField(doc, 'M4', 'refreshChance', 40).ok, true);
  const model = buildModel(doc);
  assert.ok(labelsOf(model).near('marker:M4').includes('刷新条件：概率刷新 40%'));
});

test('内容描述：两处旧备注合并为一栏；写回后只剩 marker.note', () => {
  const { doc } = allModel();
  const cam = doc.birdseye.markers.find((m) => m.id === 'M11');
  assert.equal(markerDescriptionOf(cam), '旧的镜头备注 / 切镜要干脆');
  assert.equal(setMarkerDescription(doc, 'M11', '新的内容描述').ok, true);
  assert.equal(cam.note, '新的内容描述');
  assert.equal('memo' in cam.attrs, false, '旧备注被合并吸收');
  assert.equal(markerDescriptionOf(cam), '新的内容描述');
  assert.equal(setMarkerDescription(doc, 'M1', '不能写到普通标记').ok, false);
});

test('右栏字段：镜头删三项加两项；刷新条件默认显示「可重复刷新」，条件字段按选项出现', () => {
  const { doc, model } = allModel();
  const camFields = markerFieldsOf('camera').map((f) => f.key);
  assert.deepEqual(camFields, ['cam_facing', 'cam_control', 'cam_need']);
  for (const gone of ['pitch', 'arm', 'clearance', 'memo']) assert.equal(camFields.includes(gone), false);
  const camHtml = sideHtml({
    model, doc, selection: { type: 'marker', id: 'M11' }, selected: [], stage: stageByNo(DEFAULT_STAGE),
    validation: { status: 'idle', at: '', message: '' }, sideTab: 'props',
  });
  assert.match(camHtml, /过程中玩家是否可控制/);
  assert.match(camHtml, /镜头需求/);
  assert.match(camHtml, /data-action="set-marker-description"/);
  assert.match(camHtml, /旧的镜头备注 \/ 切镜要干脆/);
  assert.doesNotMatch(camHtml, /data-field="arm"/);
  assert.doesNotMatch(camHtml, /data-field="pitch"/);
  assert.doesNotMatch(camHtml, /data-field="clearance"/);
  // 刷新条件：M4 没写 → 下拉选中的是默认「可重复刷新」；条件 / 概率两格先不出现
  const encBase = {
    model, doc, selection: { type: 'marker', id: 'M4' }, selected: [], stage: stageByNo(DEFAULT_STAGE),
    validation: { status: 'idle', at: '', message: '' }, sideTab: 'props',
  };
  const encHtml = sideHtml(encBase);
  assert.match(encHtml, /data-field="refreshCondition"/);
  assert.match(encHtml, /value="repeatable" selected/);
  assert.doesNotMatch(encHtml, /data-field="refreshNeed"/);
  assert.doesNotMatch(encHtml, /data-field="refreshChance"/);
  assert.equal(setMarkerField(doc, 'M4', 'refreshCondition', 'after_complete').ok, true);
  const afterModel = buildModel(doc);
  const after = sideHtml({ ...encBase, model: afterModel });
  assert.match(after, /data-field="refreshNeed"/);
  assert.doesNotMatch(after, /data-field="refreshChance"/);
});

test('老镜头里的俯仰 / 臂长 / 净空数值：右栏不显示、画面文字不出现，只安静留着', () => {
  const { doc } = allModel();
  const cam = doc.birdseye.markers.find((m) => m.id === 'M11');
  Object.assign(cam.attrs, { pitch: -10, arm: 300, clearance: 400 });
  const model = buildModel(doc);
  const html = sideHtml({
    model, doc, selection: { type: 'marker', id: 'M11' }, selected: [], stage: stageByNo(DEFAULT_STAGE),
    validation: { status: 'idle', at: '', message: '' }, sideTab: 'props',
  });
  for (const key of ['pitch', 'arm', 'clearance']) {
    assert.doesNotMatch(html, new RegExp('data-field="' + key + '"'));
    assert.doesNotMatch(html, new RegExp('data-key="' + key + '"'));
  }
  const text = contentLabelLines(buildContentLabels(model).find((row) => row.key === 'marker:M11'), 'near').join(' ');
  for (const word of ['俯仰', '臂长', '净空']) assert.equal(text.includes(word), false, word);
});

test('避让：选中 / 悬停强制保留；近档先于中档；重叠时后来的隐藏', () => {
  const item = (key, extra = {}) => ({
    key, lines: ['一行'], anchorX: 100, anchorY: 100, gap: 10, priority: 0, forced: false, ...extra,
  });
  const placed = layoutContentLabels([
    item('mid-1'),
    item('near-1', { priority: 1, lines: ['近档一行', '近档第二行'] }),
    item('near-2', { priority: 1 }),
  ], { width: 500, height: 400 });
  assert.deepEqual(placed.map((row) => row.key), ['near-1'], '先放信息更全的；重叠的后来者隐藏');
  const forced = layoutContentLabels([
    item('a'), item('b', { forced: true, priority: 3 }), item('c', { forced: true, priority: 3 }),
  ], { width: 500, height: 400 });
  assert.equal(forced.filter((row) => row.key === 'b' || row.key === 'c').length, 2, '强制项都在');
  assert.equal(forced.some((row) => row.key === 'a'), false, '压住强制项的普通文字隐藏');
  const apart = layoutContentLabels([
    item('a', { anchorX: 320 }), item('b', { forced: true, priority: 3 }),
  ], { width: 500, height: 400 });
  assert.ok(apart.some((row) => row.key === 'a'), '不压住强制项时，普通文字照常放');
});

test('过长的一行按宽度截断成省略号；选中 / 悬停（full）才显示全文', () => {
  const long = { name: '这是一个特别特别特别特别特别特别特别特别长的名字', extras: ['这句描述也特别特别特别特别特别特别特别特别特别特别特别长'] };
  const normal = contentLabelLines(long, 'near');
  assert.ok(normal.every((line) => line.endsWith('…')), normal.join('|'));
  assert.ok(normal.every((line) => estimateLabelWidth(line, 13) <= 260), '截断后仍不超过上限太多');
  const full = contentLabelLines(long, 'near', { full: true });
  assert.deepEqual(full, [long.name, ...long.extras], 'full=true 原文不截');
});

test('2D / 3D 接线：三档、选中/悬停强制、遮挡、避让与新增字段都走同一来源', () => {
  for (const src of [VIEW2D, VIEW3D]) {
    assert.match(src, /from '\.\.\/shared\/content-labels\.js'/);
    assert.match(src, /contentLabelTier\(/);
    assert.match(src, /buildContentLabels\(model\)/);
    assert.match(src, /layoutContentLabels\(/);
  }
  assert.match(VIEW2D, /function paintContentLabels\(sel, setKeys\)/);
  assert.match(VIEW2D, /hoverContentKey/);
  assert.match(VIEW2D, /hoverKey !== hoverContentKey/);
  assert.match(VIEW2D, /contentLabelLines\(item, tier, \{ full: forced \}\)/);
  assert.match(VIEW3D, /function repositionContentLabels\(\)/);
  assert.match(VIEW3D, /contentLabelOccluded\(item/);
  assert.match(VIEW3D, /repositionContentLabels\(\);/);
  assert.match(VIEW3D, /hoverKey !== hoverContentKey/);
  assert.match(MAIN, /if \(action === 'set-marker-description'\)/);
  assert.match(MAIN, /setMarkerDescription\(state\.doc/);
});

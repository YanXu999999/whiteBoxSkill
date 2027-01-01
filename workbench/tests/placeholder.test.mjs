// 三类占位（机关 / 敌人 / 场景）：工作台模型派生、图例、以及和 Python 构建包表的跨语言对账。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildModel, placeholderSpec, placeholdersFromMarkers, placeholderClass, placeholderColor, placeholderSize,
  PLACEHOLDER_STYLE, ENEMY_TIER_COLOR, COLLECT_TIER_COLOR,
} from '../src/shared/model.js';
import { registrySpec } from '../src/shared/registry.js';
import { sideHtml } from '../src/renderer/panels.js';
import { stageByNo } from '../src/renderer/stages.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const doc = JSON.parse(readFileSync(path.join(repoRoot, 'tests', 'fixtures', 'L01_Level.json'), 'utf8'));
const model = buildModel(doc);

const baseCtx = (over = {}) => ({
  model,
  doc,
  selection: null,
  stage: stageByNo('8'),
  validation: { status: 'idle', at: '', message: '' },
  axisMode: 'ue',
  desktop: false,
  ...over,
});

test('占位分类：机关 / 敌人 / 场景三类，其余标记不占位', () => {
  assert.equal(placeholderClass('encounter'), 'enemy');
  assert.equal(placeholderClass('challenge'), 'mechanism');
  assert.equal(placeholderClass('collect'), 'scene');
  for (const kind of ['spawn', 'checkpoint', 'label']) {
    assert.equal(placeholderClass(kind), '', `${kind} 不是三类占位`);
  }
  for (const kind of ['resource', 'landmark', 'trigger', 'exit', 'viewpoint', 'occluder',
    'mechanism', 'device', 'stealth', 'sightblock', 'fog']) {
    assert.equal(placeholderClass(kind), '', `${kind} 已移除`);
  }
});

test('模型：L01 派生 3 个占位（敌人 2 · 场景 1），字段与尺寸按表', () => {
  assert.equal(model.placeholders.length, 3);
  // TASK-052：NPC / 任务点也成为占位类，计数各一列（L01 里没有）
  assert.deepEqual(model.phCounts, { enemy: 2, mechanism: 0, scene: 1, npc: 0, quest: 0 });
  const byId = Object.fromEntries(model.placeholders.map((p) => [p.id, p]));
  assert.deepEqual(Object.keys(byId).sort(), ['M3', 'M5', 'M6']);
  const enemy = byId.M5;
  assert.equal(enemy.klass, 'enemy');
  assert.equal(enemy.shape, 'cylinder');
  // 2026-12-28：敌人大小由体型档（默认小型体 1.6m）× 外形宽深比决定；旧 size / 旧档位默认尺寸作废。
  assert.deepEqual(enemy.size, [1.04, 1.04, 1.6]);
  assert.deepEqual(byId.M6.size, [1.44, 1.44, 1.6]);
  assert.deepEqual(byId.M3.size, PLACEHOLDER_STYLE.scene.size);
  assert.equal(enemy.label, 'A2_PH_enemy_M5');
  assert.equal(enemy.color, ENEMY_TIER_COLOR.normal);
  assert.equal(byId.M6.color, ENEMY_TIER_COLOR.strong);
  assert.equal(byId.M3.color, COLLECT_TIER_COLOR.important);
});

test('尺寸：敌人用体型，不再读旧 size / 旧档位默认；其他类仍读 marker.size', () => {
  const style = { shape: 'cylinder', size: [1, 1, 2] };
  assert.deepEqual(placeholderSize({ size: [9, 9, 9], tier: 'boss' }, 'enemy', style), [1.44, 1.44, 1.6],
    '敌人忽略旧 size，默认小型体');
  assert.deepEqual(placeholderSize({ tier: 'elite', bodySize: 't2' }, 'enemy', style), [1.65, 1.65, 3]);
  assert.deepEqual(placeholderSize({ tier: 'godtier' }, 'enemy', style), [1.2, 1.2, 1.6]);
  assert.deepEqual(placeholderSize({ size: [9, 9, 9], tier: 'boss' }, 'scene', style), [9, 9, 9],
    '非敌人仍用 marker.size');
  assert.deepEqual(placeholderSize({}, 'scene', style), [1, 1, 2]);
});

test('模型：占位不改标记，也不凭空造标记', () => {
  assert.equal(model.markers.length, doc.birdseye.markers.length);
  assert.equal(model.shapes.length, doc.birdseye.shapes.length);
});

test('派生：非法 pos 跳过；未注册类型走 other 兜底；排序稳定', () => {
  const list = placeholdersFromMarkers([
    { id: 'M1', kind: 'encounter', pos: [0, 0, 0] },
    { id: 'M2', kind: 'encounter', pos: [1, 1] },
    { id: 'M3', kind: 'nope', pos: [0, 0, 0] },
    { id: 'M0', kind: 'collect', pos: [2, 2, 2], areaId: 'A1' },
  ]);
  // 排序键 (区域, 类, id)：没区域的排最前，与 python build_package 同口径
  assert.deepEqual(list.map((p) => p.id), ['M1', 'M3', 'M0']);
  assert.equal(list[1].klass, 'other', '未注册类型不再静默丢弃');
  assert.equal(list[1].kind, 'nope');
  assert.equal(list[1].label, 'PH_nope_M3', '未注册占位 label 保留 kind 原文');
  assert.equal(list[2].klass, 'scene');
  assert.equal(list[0].klass, 'enemy');
});

test('颜色：敌人看六档、收集看四档', () => {
  assert.equal(placeholderColor({ kind: 'encounter', tier: 'core_boss' }, 'enemy'), ENEMY_TIER_COLOR.core_boss);
  assert.equal(placeholderColor({ kind: 'encounter', tier: '' }, 'enemy'), '#ff5d5d');
  assert.equal(placeholderColor({ kind: 'collect', tier: 'key' }, 'scene'), COLLECT_TIER_COLOR.key);
  assert.equal(placeholderColor({ kind: 'collect', tier: '' }, 'scene'), '#59c2d9');
});

test('跨语言：工作台的占位表与 python build_package 的表逐项一致', () => {
  const dump = execFileSync('python', [
    '-c',
    'import json,sys; sys.path.insert(0,"scripts"); import build_package as bp; print(json.dumps(bp.placeholder_spec(), ensure_ascii=False))',
  ], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  const py = JSON.parse(dump);
  assert.deepEqual(placeholderSpec(), py, '改了一边没改另一边 → 这里红');
  const registryDump = execFileSync('python', [
    '-c',
    'import json,sys; sys.path.insert(0,"scripts"); import content_registry as r; print(json.dumps(r.registry_spec(), ensure_ascii=False))',
  ], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  assert.deepEqual(registrySpec(), JSON.parse(registryDump), 'JS 与 Python 必须读到同一份注册表');
});

test('未注册：模型出 other 占位（灰方块 1×1×1），右栏单列「未注册类」', () => {
  const bad = JSON.parse(JSON.stringify(doc));
  bad.birdseye.markers.find((m) => m.id === 'M5').kind = 'monster';
  const badModel = buildModel(bad);
  assert.equal(badModel.placeholders.length, 3);
  assert.equal(badModel.phCounts.other, 1);
  const other = badModel.placeholders.find((p) => p.klass === 'other');
  assert.equal(other.shape, 'box');
  assert.deepEqual(other.size, [1, 1, 1]);
  assert.equal(other.color, '#8b98a8');
  assert.equal(other.label, 'A2_PH_monster_M5');
  assert.deepEqual(badModel.unregisteredMarkers, [{ id: 'M5', kind: 'monster' }]);
  const ctxBad = { ...baseCtx(), model: badModel, doc: bad };
  assert.match(sideHtml(ctxBad), /未注册类/);
  assert.match(sideHtml({ ...ctxBad, sideTab: 'legend' }), /未注册类（other 1 个）/);
  assert.doesNotMatch(sideHtml(baseCtx()), /未注册类/, '老数据不出现新行');
});

test('attrs：模型透传扩展字段；老数据没有就是 null', () => {
  const withAttrs = JSON.parse(JSON.stringify(doc));
  withAttrs.birdseye.markers[0].attrs = { bossHp: 120, loot: ['a', 'b'] };
  const attrsModel = buildModel(withAttrs);
  assert.deepEqual(attrsModel.markers.find((m) => m.id === 'M1').attrs, { bossHp: 120, loot: ['a', 'b'] });
  assert.equal(model.markers.find((m) => m.id === 'M1').attrs, null);
});

test('右栏：概览显示占位数量，图例页签列出三类占位', () => {
  const overview = sideHtml(baseCtx());
  assert.match(overview, /3 个（敌人 2 · 玩法机关 0 · 收集 1 · NPC 0 · 任务点 0）/);
  const html = sideHtml(baseCtx({ sideTab: 'legend' }));
  assert.match(html, /占位·敌人/);
  assert.match(html, /占位·玩法机关/);
  assert.match(html, /占位·收集/);
  assert.match(html, /ph-shape cylinder/);
  assert.match(html, /ph-shape box/);
  assert.match(html, /ph-shape cone/);
  assert.equal(PLACEHOLDER_STYLE.mechanism.label, '玩法机关');
  assert.doesNotMatch(overview, /挑战/);
  assert.doesNotMatch(html, /挑战/);
});

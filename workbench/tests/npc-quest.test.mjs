// TASK-052：NPC 六类 + 任务三点 —— 注册表 / 字段控件 / attrs 专用写入 / 摘要 / 2D 3D 画法 / 跨语言。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

import {
  NPC_KIND, QUEST_KIND, NPC_ATTR_SPECS, QUEST_ATTR_SPECS, classOfKind, styleOf, collideOf,
  npcQuestSpec,
} from '../src/shared/registry.js';
import { MARKER_KINDS, MARKER_STYLE, buildModel } from '../src/shared/model.js';
import {
  markerFieldsOf, setMarkerAttrField, markerAttrFieldValue, markerAttrFieldSpec,
} from '../src/shared/markers.js';
import { npcSummary, questSummary } from '../src/shared/content-summary.js';
import { sideHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const repoRoot = new URL('../..', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const base = () => JSON.parse(readFileSync(new URL('D01_Level.json', FIXTURES), 'utf8'));

test('注册表：npc / quest 各一行（尺寸 / 形状 / 不挡路），kind 表同步', () => {
  assert.equal(classOfKind('npc'), NPC_KIND);
  assert.equal(classOfKind('quest'), QUEST_KIND);
  assert.equal(styleOf('npc').shape, 'cylinder');
  assert.deepEqual(styleOf('npc').size, [0.6, 0.6, 1.8]);
  assert.equal(styleOf('quest').shape, 'cylinder');
  assert.deepEqual(styleOf('quest').size, [0.5, 0.5, 0.5]);
  assert.equal(collideOf('npc'), false, 'NPC 占位不挡路');
  assert.equal(collideOf('quest'), false);
  for (const kind of ['npc', 'quest']) {
    assert.ok(MARKER_KINDS.includes(kind), kind + ' 在工作台 kind 表里');
    assert.equal(typeof MARKER_STYLE[kind].color, 'string');
    assert.equal(typeof MARKER_STYLE[kind].shape, 'string');
  }
});

test('跨语言：工作台的 NPC / 任务字段规格与 Python 现算逐项一致', () => {
  const dump = execFileSync('python', [
    '-c',
    'import json,sys; sys.path.insert(0,"scripts"); import content_registry as r; print(json.dumps(r.npc_quest_spec(), ensure_ascii=False))',
  ], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  assert.deepEqual(npcQuestSpec(), JSON.parse(dump), '改了一边没改另一边 → 这里红');
});

test('字段表：NPC 五个 / 任务四个（含选填任务名称），全部走 attrs，控件类型固定', () => {
  const npc = markerFieldsOf('npc');
  assert.deepEqual(npc.map((f) => f.attr), ['nrole', 'npc_facing', 'radius', 'reveal', 'hint']);
  assert.deepEqual(npc.map((f) => f.kind), ['select', 'number', 'number', 'select', 'text']);
  const quest = markerFieldsOf('quest');
  assert.deepEqual(quest.map((f) => f.attr), ['qrole', 'qname', 'qid', 'npc']);
  assert.deepEqual(quest.map((f) => f.kind), ['select', 'text', 'text', 'npc-ref']);
  // 键名对齐裁决 A1：朝向是 npc_facing，不是 facing
  assert.equal(markerAttrFieldSpec('npc', 'facing'), null, 'facing 不是 NPC 的 attrs 键');
  assert.ok(NPC_ATTR_SPECS.npc_facing && QUEST_ATTR_SPECS.qrole);
});

test('setMarkerAttrField：写 / 校验 / 清空删键；非本类字段拒绝', () => {
  const doc = base();
  const ok1 = setMarkerAttrField(doc, 'M201', 'nrole', 'trade');
  assert.equal(ok1.ok, true);
  assert.equal(markerAttrFieldValue(doc.birdseye.markers.find((m) => m.id === 'M201'), 'nrole'), 'trade');
  assert.equal(setMarkerAttrField(doc, 'M201', 'nrole', 'boss').ok, false, '六类外拒绝');
  assert.equal(setMarkerAttrField(doc, 'M201', 'radius', '20').ok, false, '小于 50 拒绝');
  assert.equal(setMarkerAttrField(doc, 'M201', 'radius', '2000').ok, false, '大于 1000 拒绝');
  assert.equal(setMarkerAttrField(doc, 'M201', 'radius', '800').ok, true);
  assert.equal(markerAttrFieldValue(doc.birdseye.markers.find((m) => m.id === 'M201'), 'radius'), 800);
  assert.equal(setMarkerAttrField(doc, 'M201', 'npc_facing', '45').ok, true);
  assert.equal(setMarkerAttrField(doc, 'M203', 'qid', 'Q202').ok, true);
  const removed = setMarkerAttrField(doc, 'M203', 'qid', '');
  assert.equal(removed.removed, true, '空值 = 删键');
  assert.equal(markerAttrFieldValue(doc.birdseye.markers.find((m) => m.id === 'M203'), 'qid'), undefined);
  // 字段不属于该类型：encounter 没有 task 字段，npc 没有 qid
  assert.equal(setMarkerAttrField(doc, 'M201', 'qid', 'Q1').ok, false);
  assert.equal(setMarkerAttrField(doc, 'M5', 'nrole', 'guide').ok, false);
});

test('右栏：NPC / 任务字段出专用控件（下拉 / 数字 / 文本 / NPC 引用），不是手填键值', () => {
  const doc = base();
  const model = buildModel(doc);
  const ctx = (id) => ({
    model, doc, selection: { type: 'marker', id },
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' },
  });
  const npcHtml = sideHtml(ctx('M201'));
  for (const field of ['nrole', 'npc_facing', 'radius', 'reveal', 'hint']) {
    assert.match(npcHtml, new RegExp('data-action="set-marker-attr-field" data-field="' + field + '"'), field);
  }
  assert.match(npcHtml, /value="guide" selected/);
  assert.match(npcHtml, /value="must_see" selected/);
  const questHtml = sideHtml(ctx('M203'));
  for (const field of ['qrole', 'qname', 'qid', 'npc']) {
    assert.match(questHtml, new RegExp('data-action="set-marker-attr-field" data-field="' + field + '"'), field);
  }
  assert.match(questHtml, /value="giver" selected/);
  // NPC 引用是下拉，列出本关 NPC（M201 / M202）
  assert.match(questHtml, /<select[^>]*data-field="npc"[\s\S]*?value="M201" selected/);
  assert.match(questHtml, /M201/);
  assert.match(questHtml, /M202/);
});

test('摘要：NPC 单独一段（六类计数），不参与怪物六档', () => {
  const doc = base();
  const npc = npcSummary(doc);
  assert.equal(npc.total, 2);
  assert.deepEqual(npc.rows.map((r) => r.role), ['guide', 'narrative']);
  assert.deepEqual(npc.rows.map((r) => r.count), [1, 1]);
  assert.deepEqual(npc.missingRole, []);
  assert.deepEqual(npc.revealRows, [{ reveal: 'must_see', count: 1 }, { reveal: 'on_look', count: 1 }]);
  const model = buildModel(doc);
  const summary = buildModel(doc);
  assert.equal(summary.phCounts.npc, 2);
  assert.equal(summary.phCounts.quest, 3);
  // 六档统计仍只算 encounter：NPC / 任务点不进去
  assert.equal(model.markers.filter((m) => m.kind === 'npc').length, 2);
  const html = sideHtml({
    model: summary, doc, selection: null,
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' },
  });
  assert.match(html, /NPC 合计 2 个/, '摘要里有 NPC 一段');
  assert.match(html, /任务 1 条（按 qid 去重，共 3 个任务点）/, '摘要里有任务一段');
});

test('摘要：任务按 qid 去重 + 三点是否齐', () => {
  const doc = base();
  const quest = questSummary(doc);
  assert.equal(quest.total, 1);
  assert.equal(quest.points, 3);
  assert.deepEqual(quest.rows[0].points, { giver: 'M203', target: 'M204', turnin: 'M205' });
  assert.equal(quest.rows[0].complete, true);
  assert.deepEqual(quest.incomplete, []);
  // 缺交付点 → 单列出来
  const missing = base();
  missing.birdseye.markers = missing.birdseye.markers.filter((m) => m.id !== 'M205');
  const q2 = questSummary(missing);
  assert.deepEqual(q2.incomplete, ['Q101']);
  assert.deepEqual(q2.rows[0].missingRoles, ['turnin']);
  // 缺 qid 的点不吞
  const noQid = base();
  delete noQid.birdseye.markers.find((m) => m.id === 'M204').attrs.qid;
  assert.deepEqual(questSummary(noQid).missingQid, ['M204']);
});

test('2D：NPC 画半径圈 + 朝向箭头（统一读标记朝向），任务点按 qrole 上色', () => {
  assert.match(VIEW2D, /marker\.kind === 'npc' && Number\.isFinite\(Number\(phAttrs\.radius\)\)/, '半径圈按 attrs.radius');
  assert.match(VIEW2D, /markerFacingOf\(marker\)/, '朝向箭头统一读四类标记的朝向');
  assert.match(VIEW2D, /facingArrowMarkup\(s\[0\], s\[1\], facing/, 'NPC 与出生点等共用同一支箭头');
  assert.match(VIEW2D, /QUEST_ROLE_COLOR \} from '\.\.\/shared\/model\.js'/, '任务点三色从 model.js 取（不写死在视图里）');
  assert.match(VIEW2D, /const questTint = marker && marker\.kind === 'quest'/, '任务点按 qrole 取色');
  assert.match(VIEW2D, /stroke-dasharray="4 3"/, '半径圈是虚线圈');
});

test('3D：NPC 立半径线环 + 朝向箭头；任务点按 qrole 上色', () => {
  assert.match(VIEW3D, /QUEST_ROLE_COLOR \} from '\.\.\/shared\/model\.js'/, '任务点三色从 model.js 取');
  assert.match(VIEW3D, /new THREE\.LineLoop/, '半径圈是线环');
  assert.match(VIEW3D, /marker\.kind === 'npc'/, 'NPC 专属几何');
  assert.match(VIEW3D, /markerFacingOf\(marker\)/, '朝向箭头统一读四类标记的朝向');
  assert.match(VIEW3D, /addFacingArrow\(marker, style\.color/, 'NPC 与出生点等共用同一支箭头');
  assert.match(VIEW3D, /ring\.raycast = \(\) => \{\}/, '辅助线不抢拾取');
});

test('主控：set-marker-attr-field 写 attrs（空值删键），走 setMarkerAttrField', () => {
  assert.match(MAIN, /action === 'set-marker-attr-field'/);
  assert.match(MAIN, /setMarkerAttrField\(state\.doc, state\.selection\.id, field, raw\)/);
});

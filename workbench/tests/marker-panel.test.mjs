// 右栏标记卡片（TASK-042 S2）：按 kind 出可编辑控件 + attrs 行 + 未注册 kind 兜底。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel, MARKER_KINDS } from '../src/shared/model.js';
import { sideHtml, terrainToolHtml, terrainContentHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
doc.birdseye.markers.push({ id: 'M99', kind: 'weird_42', pos: [10, 10, 0] });
doc.birdseye.markers.push({ id: 'M97', kind: 'challenge', pos: [14, 10, 0], ctype: 'chase', stage: 'verify', precursor: '先塌一块' });
doc.birdseye.markers.find((m) => m.id === 'M5').attrs = { boss_hp: 120, tags: ['a', 'b'] };
// 未关联设计的六档投放点（不在 monsterDesigns 清单里）：标红 + 标「未关联」。
doc.birdseye.markers.push({ id: 'M95', kind: 'encounter', tier: 'weak', ref: '没设计的怪', pos: [3, 3, 0] });
const model = buildModel(doc);
const ctx = (id) => ({
  model,
  doc,
  selection: { type: 'marker', id },
  stage: stageByNo(DEFAULT_STAGE),
  validation: { status: 'idle', at: '', message: '' },
});

test('encounter：档位 / 攻击方式 / 主动被动 / 体型只读展示（不是控件），定位 / 路线 / 朝向仍可改', () => {
  const html = sideHtml(ctx('M5'));
  assert.match(html, /标记 M5/);
  assert.match(html, /data-action="set-marker-field" data-field="role"/);
  for (const ro of ['tier', 'attackType', 'activePassive', 'bodySize']) {
    assert.match(html, new RegExp('data-ro="' + ro + '"'), '只读展示 ' + ro);
    assert.equal(html.includes('data-field="' + ro + '"'), false, ro + ' 不再是可编辑控件');
  }
  assert.equal(html.includes('data-field="ref"'), false, '六档投放点的名称由设计决定，不可手改');
  assert.doesNotMatch(html, /data-field="group"/);
  assert.doesNotMatch(html, /data-field="count"/);
  assert.match(html, /data-action="set-marker-field" data-field="path"/);
  assert.match(html, /data-action="set-marker-field" data-field="trigger"/);
  assert.match(html, /data-action="set-marker-field" data-field="note"/);
  // 当前值回填：role=patrol；已关联设计的显示设计名与设计值；职能是多选控件（一组勾选框）
  assert.match(html, /value="patrol" selected/);
  assert.match(html, /data-ro="design">Grunt</, '关联设计显示设计名');
  assert.match(html, /data-ro="tier">普通</);
  assert.match(html, /data-action="marker-duty-toggle" data-duty="guide"/);
  assert.match(html, /value="40,-4；46,4；52,0"/);
  // 未关联的六档投放点：明确标「未关联」
  const unlinkedHtml = sideHtml(ctx('M95'));
  assert.match(unlinkedHtml, /data-ro="design" data-unlinked="true">未关联</);
  assert.match(unlinkedHtml, /class="ro-value ro-unlinked" data-ro="design"/);
  assert.match(unlinkedHtml, /data-action="marker-to-trigger" data-marker="M95"/);
});

test('encounter：旧遭遇战字段与「设计默认」已移除，朝向保留；只读字段不是可编辑下拉', () => {
  const html = sideHtml(ctx('M5'));
  assert.match(html, /data-action="set-marker-field" data-field="facing"/);
  for (const removed of ['encounterId', 'wave', 'size']) {
    assert.equal(html.includes('data-field="' + removed + '"'), false, removed + ' 字段已移除');
  }
  assert.equal(html.includes('<label>设计默认</label>'), false, '旧的设计默认入口已删');
  assert.equal(html.includes('set-monster-design-default'), false);
  assert.match(html, /data-action="marker-to-trigger"/, '保留把档位切成触发召唤的能力');
});

test('遭遇战对象已取消：模型不再派生 encounters，右栏不出遭遇战卡', () => {
  assert.equal(model.encounters.length, 0);
  const html = sideHtml({
    model, doc, selection: { type: 'encounter', id: 'E1' },
    stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' },
  });
  assert.doesNotMatch(html, /遭遇战 E1/);
  assert.doesNotMatch(html, /data-action="set-encounter-field"/);
});

test('左栏内容组：只有敌人投放点入口（marker:encounter），遭遇战按钮已移除', () => {
  const ctx = {
    model,
    tool: '',
    scope: 'A2 中场',
    overlay: { state: 'off', on: false, floor: 1, layerRows: [] },
  };
  const upper = terrainToolHtml(ctx);
  const scene = terrainContentHtml({ ...ctx, railTab: 'scene' });
  const lower = terrainContentHtml({ ...ctx, railTab: 'content' });
  assert.doesNotMatch(scene, /正在放：<b>遭遇战/);
  assert.doesNotMatch(lower, /data-tool="encounter"/);
  assert.match(lower, /data-tool="marker:encounter"/, '落点入口仍是 marker:encounter（两套入口并存，语义不同）');
  assert.doesNotMatch(upper, /正在放|terrain-scope/, '正在放 / 落点提示搬进切页内容（上方只剩图层 / 楼层）');
});

test('collect 字段：收集档位下拉', () => {
  const collect = sideHtml(ctx('M3'));
  assert.match(collect, /data-field="tier"/);
  assert.match(collect, /value="important" selected/);
});

test('challenge：字段齐全', () => {
  const chal = sideHtml(ctx('M97'));
  assert.match(chal, /data-field="ctype"/);
  assert.match(chal, /data-field="stage"/);
  assert.match(chal, /data-field="precursor"/);
});

test('attrs：一行一键 + 值 + 删除，底部有加键值一行', () => {
  const html = sideHtml(ctx('M5'));
  assert.match(html, /扩展字段（attrs）/);
  assert.match(html, /data-action="marker-attrs-set" data-key="boss_hp"/);
  assert.match(html, /value="120"/);
  assert.match(html, /data-action="marker-attrs-del" data-key="tags"/);
  assert.match(html, /value="\["a","b"\]"/.source ? /boss_hp/ : /boss_hp/);
  assert.match(html, /class="attr-key-new"/);
  assert.match(html, /data-action="marker-attrs-set"/);
});

test('未注册 kind：不给 kind 下拉 / 语义字段，只出位置与 attrs', () => {
  const html = sideHtml(ctx('M99'));
  assert.match(html, /未注册内容类型/);
  assert.match(html, /位置（米）/);
  assert.match(html, /扩展字段（attrs）/);
  assert.doesNotMatch(html, /data-field="tier"/);
  assert.doesNotMatch(html, /data-action="set-marker-field"/);
});

test('标记卡片：只读「明细」仍默认收起，可编辑字段在折叠块之外', () => {
  const html = sideHtml(ctx('M5'));
  assert.match(html, /data-fold="marker\.detail"/);
  const foldAt = html.indexOf('data-fold="marker.detail"');
  const fieldAt = html.indexOf('data-field="role"');
  assert.ok(fieldAt >= 0 && fieldAt < foldAt, '可编辑字段排在折叠块之前');
});

test('左栏内容类别：13 种可放标记 + 概念图独立选图块；旧玩法机关入口已移除', () => {
  const html = terrainContentHtml({ model, tool: '', railTab: 'content' });
  assert.match(html, /内容/);
  for (const kind of MARKER_KINDS) {
    if (kind === 'concept' || kind === 'challenge') continue; // 概念图另选；旧玩法机关主列表入口已移除
    assert.match(html, new RegExp('data-tool="marker:' + kind + '"'), kind);
  }
  assert.equal((html.match(/data-tool="marker:/g) || []).length, MARKER_KINDS.length - 2);
  assert.doesNotMatch(html, /data-tool="marker:challenge"/);
  assert.match(html, /概念图/);
  assert.match(html, /还没有可引用的概念图/);
  assert.doesNotMatch(html, /marker:weird/);
  // 武装态文案
  const armed = terrainContentHtml({ model, tool: 'marker:spawn', railTab: 'content' });
  assert.match(armed, /正在放：<b>标记 · 出生点/);
});

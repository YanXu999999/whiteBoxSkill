// 出现方式：可输入单行下拉 + 每关候选管理；近旁面板与右栏共用同一个控件。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import { sideHtml, nearPanelHtml, summonMethodRowsHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const STYLE = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
const doc = JSON.parse(readFileSync(new URL('../../tests/fixtures/L01_Level.json', import.meta.url), 'utf8'));
const monster = doc.birdseye.markers.find((item) => item.id === 'M5');
for (const key of ['encounterId', 'wave', 'size', 'count', 'path', 'patrolMode', 'trigger', 'group']) delete monster[key];
Object.assign(monster, {
  kind: 'encounter', tier: 'elite', role: 'guard', ref: '黑骑士',
  activePassive: 'active', bodySize: 't2', facing: 0,
});
doc.birdseye.markers.push({
  id: 'M900', kind: 'encounter', tier: 'trigger_summon', pos: [54, 5, 0], areaId: 'A2',
  ref: '宝箱触发点', summonMethod: '与宝箱交互触发召唤',
});
const model = buildModel(doc);
const ctx = {
  model, doc, selection: { type: 'marker', id: 'M900' },
  stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' },
};

test('右栏出现方式：单行输入框 + 可点开的候选，删除按钮只显示垃圾桶图标', () => {
  const html = sideHtml(ctx);
  assert.match(html, /class="summon-method-input"/);
  assert.match(html, /type="text"/);
  assert.doesNotMatch(html, /data-field="summonMethod"[\s\S]{0,120}<textarea/, '不再是多行文本框');
  assert.match(html, /data-sm-action="toggle"/);
  assert.match(html, /data-sm-action="pick" data-text="到达此处触发召唤"/);
  assert.match(html, /data-sm-action="pick" data-text="清除上一批后触发召唤"/);
  const deletes = html.match(/<button[^>]*data-sm-action="delete"[^>]*>[\s\S]*?<\/button>/g) || [];
  assert.equal(deletes.length, 4, '四条初始候选都能删除');
  for (const button of deletes) {
    assert.match(button, /<svg[\s\S]*<\/svg>/);
    assert.equal(button.replace(/<[^>]+>/g, ''), '', '按钮可见内容只有图标');
  }
  assert.match(html, /data-inline-field="summonMethod"/, '输入框接入逐字自动保存');
});

test('候选清单：显式空数组显示空清单，不补回四条初始项', () => {
  const empty = JSON.parse(JSON.stringify(doc));
  empty.summonMethodOptions = [];
  const emptyModel = buildModel(empty);
  const html = summonMethodRowsHtml({ model: emptyModel, doc: empty });
  assert.doesNotMatch(html, /data-sm-action="pick"/);
  assert.match(html, /还没有候选/);
});

test('近旁面板：六档怪物 = 只读字段 + 职能多选 + 定位、触发召唤点 = 名称 + 出现方式', () => {
  const monsterHtml = nearPanelHtml(ctx, monster);
  assert.match(monsterHtml, /data-near-field="role"/);
  for (const ro of ['design', 'tier', 'attackType', 'activePassive', 'bodySize']) {
    assert.match(monsterHtml, new RegExp('data-ro="' + ro + '"'), '只读 ' + ro);
  }
  for (const field of ['ref', 'tier', 'attackType', 'activePassive', 'bodySize', 'summonMethod']) {
    assert.doesNotMatch(monsterHtml, new RegExp('data-near-field="' + field + '"'), '六档怪物不出 ' + field + ' 控件');
  }
  assert.match(monsterHtml, /data-action="marker-duty-toggle" data-duty="guide"/);
  assert.equal(monsterHtml.includes('未关联'), true, '没关联设计的点明确标「未关联」');
  const trigger = doc.birdseye.markers.find((item) => item.id === 'M900');
  const triggerHtml = nearPanelHtml(ctx, trigger);
  assert.match(triggerHtml, /data-near-field="ref"/);
  assert.match(triggerHtml, /class="summon-method-input"/);
  assert.match(triggerHtml, /data-sm-action="toggle"/);
  assert.match(triggerHtml, /出现方式/);
});

test('交互接线：逐字保存只拍一次快照，结束输入才入候选；拖动隐藏、松手恢复', () => {
  assert.match(MAIN, /function applyInlineFieldInput\(/);
  assert.match(MAIN, /if \(!inlineFieldEdit\) \{[\s\S]{0,160}snapshot\(\);[\s\S]{0,160}inlineFieldEdit = \{/);
  assert.match(MAIN, /function finishInlineFieldEdit\(/);
  assert.match(MAIN, /addSummonMethodOption\(state\.doc, marker\.summonMethod\)/);
  assert.match(MAIN, /function onSummonMethodAction\(/);
  assert.match(MAIN, /removeSummonMethodOption\(state\.doc, btn\.dataset\.text/);
  assert.match(MAIN, /function applyNearSelectChange\(/);
  assert.match(MAIN, /function renderNearPanel\(/);
  assert.match(MAIN, /function hideNearPanelForDrag\(/);
  assert.match(MAIN, /onDragEnd: \(\) => showNearPanelAfterDrag\(\)/);
  assert.match(MAIN, /document\.addEventListener\('focusout'/);
  assert.match(MAIN, /if \(event\.key === 'Enter' && !event\.isComposing\)/);
  assert.match(MAIN, /event\.key === 'ArrowDown'/);
  assert.match(STYLE, /\.near-panel \{[\s\S]*?background: var\(--card-bg\)/, '近旁面板使用不透明底色');
  assert.match(STYLE, /\.near-panel-link \{/);
});

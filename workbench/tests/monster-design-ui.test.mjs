// 怪物设计页面 + 投放点关联设计（两级选择 / 只读字段 / duties 多选 / 未关联标红 / 删除与保存确认）界面层用例。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildModel } from '../src/shared/model.js';
import { markerIconModel } from '../src/shared/marker-presentation.js';
import { unlinkedMarkers, designFieldsOf } from '../src/shared/monster-rules.js';
import { setMarkerField } from '../src/shared/markers.js';
import * as monsterDesignModule from '../src/renderer/monster-design.js';
import { markerIconArt } from '../src/renderer/marker-art.js';
import { sideHtml, nearPanelHtml, devCheckHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';
import {
  monsterDesignPageHtml, monsterSummaryText, markersUsingDesign, monsterDeleteConfirmBodyHtml,
  saveUnlinkedBodyHtml, monsterReadonlyFieldsHtml, monsterLinkPickPanelHtml, dutiesCheckboxesHtml,
  MONSTER_IMAGE_PLACEHOLDER,
} from '../src/renderer/monster-design.js';

const require = createRequire(import.meta.url);
const monsterFiles = require('../src/main/monster-files.js');
const MAIN = fs.readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const PANELS = fs.readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const VIEW3D = fs.readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const STYLE = fs.readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
const INDEX = fs.readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');

function sampleDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'MD1', version: 1 },
    areas: [{ id: 'A1', name: '前院', kind: 'explore', aabb: [0, 10, 0, 10, 0, 4] }],
    monsterDesigns: [
      {
        name: '哥布林步兵', tier: 'normal', attackType: 'melee', activePassive: 'active', bodySize: 't2',
        moveMode: 'ground', duties: ['guide', 'teach'], trait: '怕火', note: '初期小怪',
        image: 'design/monsterImage/哥布林步兵.png', modelRef: '/Game/Mob/Goblin', animRef: '/Game/Mob/Goblin/Anim',
      },
      {
        name: '哥布林弓手', tier: 'strong', attackType: 'ranged', duties: ['ability_lock'],
        abilityLockNote: '二阶段解锁突进',
      },
      { name: '晶簇守卫', tier: 'elite', attackType: 'summon' },
    ],
    monsterGroups: [],
    triggerZones: [],
    birdseye: {
      shapes: [], tools: [], markers: [
        { id: 'M1', kind: 'encounter', tier: 'normal', ref: '哥布林步兵', pos: [1, 1, 0], areaId: 'A1' },
        { id: 'M2', kind: 'encounter', tier: 'normal', ref: '哥布林步兵', pos: [2, 1, 0], areaId: 'A1' },
        { id: 'M3', kind: 'encounter', tier: 'strong', ref: '哥布林弓手', pos: [3, 1, 0], areaId: 'A1', duties: ['guide'], abilityLockNote: '本点单独写' },
        { id: 'M4', kind: 'encounter', tier: 'weak', ref: '没设计', pos: [4, 1, 0], areaId: 'A1' },
        { id: 'S1', kind: 'encounter', tier: 'trigger_summon', ref: '宝箱', pos: [5, 1, 0], areaId: 'A1', summonMethod: '到达此处触发召唤' },
      ],
    },
  };
}

const page = (extra = {}) => ({
  open: [], tierFilter: '', query: '', images: {}, imageLoading: {}, draft: null, draftError: '',
  focusName: '', ...extra,
});

const itemOf = (xml, name) => xml.split('<div class="md-item"').find((chunk) => chunk.includes('data-md-name="' + name + '"')) || '';

const ctxOf = (doc, id) => ({
  model: buildModel(doc), doc, selection: { type: 'marker', id },
  stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' },
});

test('怪物设计页：汇总文案固定口径（N 条设计 · M 个投放点 · K 个未关联 · 保存时将清除）', () => {
  const doc = sampleDoc();
  assert.equal(monsterSummaryText(doc), '3 条设计 · 4 个投放点 · 1 个未关联 · 保存时将清除');
  const html = monsterDesignPageHtml({ doc, monsterPage: page() });
  assert.match(html, /data-md-summary="1">3 条设计 · 4 个投放点 · 1 个未关联 · 保存时将清除</);
});

test('怪物设计页：常显关键列 + 每行 56px 缩略图位 / 未设置效果图占位 / 已用在 N 个点 + ＋ 新建设计', () => {
  const doc = sampleDoc();
  const html = monsterDesignPageHtml({ doc, monsterPage: page({ open: ['哥布林步兵'] }) });
  for (const col of ['名称', '类型', '攻击方式', '主动被动', '体型', '职能', '已用点数']) {
    assert.match(html, new RegExp('class="md-head-text">' + col + '<'), '常显列 ' + col);
  }
  assert.match(html, /class="btn tiny primary" data-action="md-new">＋ 新建设计</);
  // 分段筛选（六档）+ 按名称搜索
  for (const tier of ['core_boss', 'boss', 'elite', 'strong', 'normal', 'weak']) {
    assert.match(html, new RegExp('data-action="md-filter-tier" data-tier="' + tier + '"'), '筛选 ' + tier);
  }
  assert.match(html, /data-action="md-filter-tier" data-tier="">全部</);
  assert.match(html, /class="md-search" type="search" data-action="md-search"/);
  // 行：类型色带 + 缩略图位（无图 = 未设置效果图，不回退档位图）+ 已用在 N 个点
  const step = itemOf(html, '哥布林步兵');
  assert.match(step, /class="md-band" style="background:#9aa7b8"/);
  assert.match(step, /class="md-thumb md-img-empty" data-md-image-loading="design\/monsterImage\/哥布林步兵.png"/);
  assert.match(step, /class="md-used" data-md-used="哥布林步兵">已用在 2 个点</);
  const archer = itemOf(html, '哥布林弓手');
  assert.match(archer, /已用在 1 个点/);
  assert.match(archer, /class="md-thumb md-img-empty">未设置效果图</, '没有效果图时显示占位块');
  assert.equal(itemOf(html, '晶簇守卫').includes('已用在 0 个点'), true);
});

test('怪物设计页：展开行是卡片（左大图 + 右两列字段），展开内容照常输出、CSS 120ms 高度过渡', () => {
  const doc = sampleDoc();
  const html = monsterDesignPageHtml({ doc, monsterPage: page({ open: ['哥布林步兵'] }) });
  assert.match(html, /class="md-expand md-open" data-md-expand="哥布林步兵"/);
  const step = itemOf(html, '哥布林步兵');
  assert.match(step, /class="md-card" data-md-card="哥布林步兵"/);
  assert.match(step, /class="md-card-image"/);
  assert.match(step, /class="md-card-fields"/);
  for (const label of ['特性', '备注', '移动方式', '效果图', '模型引用', '动画引用']) {
    assert.match(step, new RegExp('<label>' + label + '</label>'), '展开字段 ' + label);
  }
  assert.match(step, /data-action="md-rename" data-name="哥布林步兵" value="哥布林步兵"/, '名称输入框（改名走 renameMonsterDesign）');
  assert.match(step, /data-field="modelRef"[^>]*value="\/Game\/Mob\/Goblin"/);
  assert.match(step, /data-field="animRef"[^>]*value="\/Game\/Mob\/Goblin\/Anim"/);
  assert.match(step, /placeholder="\/Game\/\.\.\."/, '资源引用带 /Game/... 格式提示');
  assert.match(step, /data-action="md-image-pick" data-name="哥布林步兵"/);
  // 收起的那条也把展开卡输出在 DOM 里（只靠 CSS 收起来）
  assert.match(html, /class="md-expand" data-md-expand="哥布林弓手"/);
  assert.match(STYLE, /\.md-expand \{[^}]*transition: grid-template-rows 120ms/);
});

test('能力锁说明只在 duties 含 ability_lock 时出现', () => {
  const doc = sampleDoc();
  const html = monsterDesignPageHtml({ doc, monsterPage: page() });
  assert.match(itemOf(html, '哥布林弓手'), /data-field="abilityLockNote"/, '选了能力锁的设计才有说明输入框');
  assert.equal(itemOf(html, '哥布林步兵').includes('data-field="abilityLockNote"'), false);
  assert.equal(itemOf(html, '晶簇守卫').includes('data-field="abilityLockNote"'), false);
  // 投放点侧：生效 duties 含 ability_lock（M3 自己覆盖成 guide → 不含；M1 继承设计 guide/teach → 不含）
  const model = buildModel(doc);
  assert.equal(nearPanelHtml({ doc, model, linkPick: null }, doc.birdseye.markers.find((m) => m.id === 'M1')).includes('marker-ability-note'), false);
  doc.birdseye.markers.find((m) => m.id === 'M1').duties = ['ability_lock'];
  assert.match(nearPanelHtml({ doc, model: buildModel(doc), linkPick: null }, doc.birdseye.markers.find((m) => m.id === 'M1')), /data-action="marker-ability-note" data-marker="M1"/);
});

test('怪物设计页：类型筛选 / 搜索过滤 / 新建设计草稿行（必填顺序：名称 → 类型 → 攻击方式）', () => {
  const doc = sampleDoc();
  const byTier = monsterDesignPageHtml({ doc, monsterPage: page({ tierFilter: 'strong' }) });
  assert.equal(byTier.includes('data-md-name="哥布林弓手"'), true);
  assert.equal(byTier.includes('data-md-name="哥布林步兵"'), false);
  const byQuery = monsterDesignPageHtml({ doc, monsterPage: page({ query: '晶簇' }) });
  assert.equal(byQuery.includes('data-md-name="晶簇守卫"'), true);
  assert.equal(byQuery.includes('data-md-name="哥布林步兵"'), false);
  const draft = monsterDesignPageHtml({ doc, monsterPage: page({ draft: { name: '', tier: '', attackType: '' }, draftError: '先写名称（必填 1/3）' }) });
  assert.match(draft, /data-md-draft="1"/);
  assert.match(draft, /必填顺序：名称 → 类型 → 攻击方式/);
  assert.match(draft, /data-action="md-draft-name"/);
  assert.match(draft, /data-action="md-draft-tier"/);
  assert.match(draft, /data-action="md-draft-attack"/);
  assert.match(draft, /data-md-draft-hint="1">先写名称（必填 1\/3）</);
  assert.match(draft, /data-action="md-draft-create"/);
  assert.ok(draft.indexOf('data-action="md-draft-name"') < draft.indexOf('data-action="md-draft-tier"'));
  assert.ok(draft.indexOf('data-action="md-draft-tier"') < draft.indexOf('data-action="md-draft-attack"'));
});

test('近旁两级选择面板：先六档类型（分段按钮），再名称（下拉 + 搜索过滤，带攻击方式 + 职能）', () => {
  const doc = sampleDoc();
  const marker = doc.birdseye.markers.find((m) => m.id === 'M4');
  const base = { markerId: 'M4', tier: '', query: '', pending: '', lastPick: { tier: '', name: '' } };
  const html = monsterLinkPickPanelHtml({ doc, linkPick: base }, marker);
  assert.match(html, /data-link-pick="M4"/);
  assert.match(html, /near-kind-unlinked">未关联</);
  for (const tier of ['core_boss', 'boss', 'elite', 'strong', 'normal', 'weak']) {
    assert.match(html, new RegExp('data-action="lp-pick-tier" data-tier="' + tier + '"'), '两级类型 ' + tier);
  }
  assert.equal(html.includes('lp-select'), false, '还没选类型时不出名称下拉');
  assert.match(html, /data-action="lp-cancel"/);
  // 选了类型 → 名称下拉，选项显示 名称 + 攻击方式 + 职能；默认记住上次选的名称
  const picked = monsterLinkPickPanelHtml({ doc, linkPick: { ...base, tier: 'normal', query: '', lastPick: { tier: 'normal', name: '哥布林步兵' } } }, marker);
  assert.match(picked, /data-action="lp-search"/);
  assert.match(picked, /class="near-select lp-select" data-action="lp-select"/);
  assert.match(picked, /<option value="哥布林步兵" selected>哥布林步兵 · 近战 · 引导、教学<\/option>/);
  assert.match(picked, /data-action="lp-link">关联</);
  assert.match(picked, /data-action="lp-cancel">取消</);
  // 搜索过滤
  const filtered = monsterLinkPickPanelHtml({ doc, linkPick: { ...base, tier: 'normal', query: '不存在的名字' } }, marker);
  assert.equal(filtered.includes('<option value="哥布林步兵"'), false);
  assert.match(filtered, /没有符合搜索的名称/);
  // 经由近旁面板入口也能出两级选择
  assert.equal(nearPanelHtml({ doc, model: buildModel(doc), linkPick: { ...base, tier: 'elite' } }, { type: 'link-pick', id: 'M4', entity: marker }), monsterLinkPickPanelHtml({ doc, linkPick: { ...base, tier: 'elite' } }, marker));
});

test('近旁两级选择面板：该类型还没有设计 → 提示 + 跳到怪物设计页面的按钮', () => {
  const doc = sampleDoc();
  const marker = doc.birdseye.markers.find((m) => m.id === 'M4');
  const html = monsterLinkPickPanelHtml({ doc, linkPick: { markerId: 'M4', tier: 'weak', query: '', pending: '', lastPick: {} } }, marker);
  assert.match(html, /class="lp-empty" data-lp-empty="1">该类型还没有设计</);
  assert.match(html, /data-action="lp-goto-design" data-tier="weak">去怪物设计页面</);
  assert.match(html, /data-action="lp-cancel"/);
  assert.equal(html.includes('lp-select'), false);
});

test('只读四字段：档位 / 攻击方式 / 主动被动 / 体型渲染为只读展示（不是可编辑控件）', () => {
  const doc = sampleDoc();
  const m1 = doc.birdseye.markers.find((m) => m.id === 'M1');
  const html = monsterReadonlyFieldsHtml(doc, m1, { variant: 'side' });
  assert.match(html, /data-ro="design">哥布林步兵</);
  assert.match(html, /data-ro="tier">普通</);
  assert.match(html, /data-ro="attackType">近战</);
  assert.match(html, /data-ro="activePassive">主动</);
  assert.match(html, /data-ro="bodySize">中型体</);
  for (const forbidden of ['<select', '<input', 'data-field=']) {
    assert.equal(html.includes(forbidden), false, '只读块里没有 ' + forbidden);
  }
  assert.equal(designFieldsOf(doc, m1).tier, 'normal');
  // 右栏面板：四字段都不再是可编辑控件，只读块在
  const side = sideHtml(ctxOf(doc, 'M1'));
  for (const field of ['tier', 'attackType', 'activePassive', 'bodySize', 'ref']) {
    assert.equal(side.includes('data-field="' + field + '"'), false, '右栏不再有可编辑的 ' + field);
  }
  assert.match(side, /class="monster-ro-block"/);
  for (const ro of ['tier', 'attackType', 'activePassive', 'bodySize']) assert.match(side, new RegExp('data-ro="' + ro + '"'));
  // 近旁面板：同样只读，不再出档位 / 主动被动 / 体型下拉
  const near = nearPanelHtml({ doc, model: buildModel(doc), linkPick: null }, m1);
  for (const field of ['tier', 'activePassive', 'bodySize']) {
    assert.equal(near.includes('data-near-field="' + field + '"'), false, '近旁不再有可编辑的 ' + field);
  }
  assert.equal(near.includes('<option value="core_boss"'), false);
  assert.match(near, /data-action="marker-to-trigger" data-marker="M1"/, '保留切成触发召唤点的能力');
});

test('duties 多选控件：设计页 / 投放点面板（右栏与近旁）都是勾选框，不再退化成文本框', () => {
  const html = dutiesCheckboxesHtml({ selected: ['guide', 'ability_lock'], name: '哥布林步兵', inputAction: 'md-duty' });
  assert.match(html, /class="duties-group" data-name="哥布林步兵"/);
  assert.match(html, /<input type="checkbox" data-action="md-duty" data-duty="guide" checked \/>/);
  assert.match(html, /<input type="checkbox" data-action="md-duty" data-duty="ability_lock" checked \/>/);
  assert.equal((html.match(/type="checkbox"/g) || []).length, 6, '六个职能各一个勾选框');
  const doc = sampleDoc();
  const m1 = doc.birdseye.markers.find((m) => m.id === 'M1');
  const near = nearPanelHtml({ doc, model: buildModel(doc), linkPick: null }, m1);
  assert.match(near, /data-action="marker-duty-toggle" data-duty="guide" data-marker="M1" checked \/>/, 'M1 没有自己的 duties → 继承设计（引导 / 教学）');
  assert.match(near, /data-action="marker-duty-toggle" data-duty="teach" data-marker="M1" checked \/>/);
  const m3 = doc.birdseye.markers.find((m) => m.id === 'M3');
  const near3 = nearPanelHtml({ doc, model: buildModel(doc), linkPick: null }, m3);
  assert.match(near3, /data-action="marker-duty-toggle" data-duty="guide" data-marker="M3" checked \/>/, 'M3 自己的覆盖值');
  assert.equal(near3.includes('data-duty="teach" data-marker="M3" checked'), false);
  assert.equal(near3.includes('marker-ability-note'), false, 'M3 自己覆盖成 guide → 生效职能里没有能力锁，说明框不出现');
  // 覆盖职能含 ability_lock 时才出现「能力锁说明」输入框（并回显本点自己的覆盖值）
  m3.duties = ['ability_lock'];
  const near3b = nearPanelHtml({ doc, model: buildModel(doc), linkPick: null }, m3);
  assert.match(near3b, /data-action="marker-ability-note" data-marker="M3" value="本点单独写"/);
  m3.duties = ['guide'];
  const side = sideHtml(ctxOf(doc, 'M1'));
  assert.match(side, /data-action="marker-duty-toggle" data-duty="guide" data-marker="M1" checked \/>/);
  assert.equal(side.includes('data-field="duties"'), false, 'duties 不再走文本输入');
  // abilityLockNote 逐点覆盖：走共享层 setMarkerField；空值 = 删键（继承设计）
  const out = setMarkerField(doc, 'M1', 'abilityLockNote', '  二阶段解锁  ');
  assert.equal(out.ok, true);
  assert.equal(m1.abilityLockNote, '二阶段解锁');
  assert.equal(setMarkerField(doc, 'M1', 'abilityLockNote', '   ').ok, true);
  assert.equal('abilityLockNote' in m1, false);
});

test('投放点 abilityLockNote 走共享层：setMarkerField 可写 / 空值删键 / 触发召唤点拒收；渲染层旁路已删', () => {
  const doc = sampleDoc();
  const m1 = doc.birdseye.markers.find((m) => m.id === 'M1');
  const s1 = doc.birdseye.markers.find((m) => m.id === 'S1');
  assert.equal(s1.tier, 'trigger_summon');
  // 可写（trim 后落值）
  assert.deepEqual(setMarkerField(doc, 'M1', 'abilityLockNote', '  二阶段解锁  '), { ok: true, value: '二阶段解锁' });
  assert.equal(m1.abilityLockNote, '二阶段解锁');
  // 空值（含纯空白 / null）= 删键 = 继承设计
  assert.equal(setMarkerField(doc, 'M1', 'abilityLockNote', '').ok, true);
  assert.equal('abilityLockNote' in m1, false);
  assert.equal(setMarkerField(doc, 'M1', 'abilityLockNote', '   ').ok, true);
  assert.equal('abilityLockNote' in m1, false);
  assert.equal(setMarkerField(doc, 'M1', 'abilityLockNote', null).ok, true);
  assert.equal('abilityLockNote' in m1, false);
  // 触发召唤点拒收（MONSTER_ONLY_FIELDS 仍含 abilityLockNote），不落键
  const rejected = setMarkerField(doc, 'S1', 'abilityLockNote', '不该写');
  assert.equal(rejected.ok, false);
  assert.match(rejected.reason, /触发召唤点没有怪物属性/);
  assert.equal('abilityLockNote' in s1, false);
  // 渲染层旁路已删：monster-design.js 不再导出，main.js 不再引用
  assert.equal('setMarkerAbilityLockNote' in monsterDesignModule, false);
  assert.equal(MAIN.includes('setMarkerAbilityLockNote'), false);
  assert.match(MAIN, /setMarkerField\(state\.doc, markerId, 'abilityLockNote', raw\)/);
});

test('删除确认弹窗列出引用它的 N 个点（确认后变成未关联，保存时才清除）', () => {
  const doc = sampleDoc();
  const design = doc.monsterDesigns[0];
  const affected = markersUsingDesign(doc, '哥布林步兵');
  assert.deepEqual(affected.map((m) => m.id), ['M1', 'M2']);
  const html = monsterDeleteConfirmBodyHtml(doc, design, affected);
  assert.match(html, /引用它的 <b>2<\/b> 个投放点会变成「未关联」/);
  assert.match(html, /data-md-del-point="M1"/);
  assert.match(html, /data-md-del-point="M2"/);
  assert.match(html, /<b>M1<\/b> · A1 前院 · 哥布林步兵/);
  assert.match(html, /不会立刻删点，保存时才清除/);
  // 没人引用时也有确认正文
  assert.match(monsterDeleteConfirmBodyHtml(doc, doc.monsterDesigns[2], []), /目前没有投放点引用它/);
});

test('保存确认弹窗：列出将被删除的点（编号 + 所在区域 + 原名称），写明可从 versions/ 恢复', () => {
  const doc = sampleDoc();
  const unlinked = unlinkedMarkers(doc);
  assert.deepEqual(unlinked.map((m) => m.id), ['M4']);
  const html = saveUnlinkedBodyHtml(doc, unlinked);
  assert.match(html, /<b>将删除 1 个投放点<\/b>/);
  assert.match(html, /<th>编号<\/th><th>所在区域<\/th><th>原名称<\/th>/);
  assert.match(html, /data-md-clear-point="M4"/);
  assert.match(html, /<td>M4<\/td>/);
  assert.match(html, /<td>A1 前院<\/td>/);
  assert.match(html, /<td>没设计<\/td>/);
  assert.match(html, /BuildWhiteboxTool\/versions\//);
});

test('未关联标红（2D）：原色保留 + 红色实线描边 + 右上角红色「未」角标 + data-unlinked', () => {
  const doc = sampleDoc();
  const model = buildModel(doc);
  const rawOf = (id) => doc.birdseye.markers.find((m) => m.id === id);
  const artOf = (id) => markerIconArt(markerIconModel(model.markers.find((m) => m.id === id)), rawOf(id), 60, 60, { scale: 1 });
  const bad = artOf('M4');
  assert.equal(bad.attrs['data-unlinked'], 'true');
  assert.match(bad.markup, /class="s2-unlinked-outline" data-icon-outline="unlinked"/);
  assert.match(bad.markup, /stroke="#e5484d"/);
  assert.match(bad.markup, /class="s2-status-badge s2-status-badge-unlinked" data-badge="未"/);
  assert.match(bad.markup, /fill="#e5484d"/);
  assert.match(bad.markup, />未<\/text>/);
  // 已关联的不标红
  const ok = artOf('M1');
  assert.equal(ok.attrs['data-unlinked'], 'false');
  assert.equal(ok.markup.includes('s2-status-badge-unlinked'), false);
  assert.equal(ok.markup.includes('s2-unlinked-outline'), false);
  // 静态不闪烁：表红类不带动画
  assert.equal(/\.s2-status-badge-unlinked[^}]*animation/.test(STYLE), false);
});

test('未关联标红（3D）：保留原色 + 红色轮廓 + 红色胶囊标签「未关联」', () => {
  assert.match(VIEW3D, /function addUnlinkedOutline\(group\)/);
  assert.match(VIEW3D, /new THREE\.LineSegments\(new THREE\.EdgesGeometry\(child\.geometry, 28\), material\)/);
  assert.match(VIEW3D, /function monsterUnlinkedSprite\(scale = 1\)/);
  assert.match(VIEW3D, /const text = '未关联'/);
  assert.match(VIEW3D, /new THREE\.Color\(ink\('bad'\) \|\| ink\('accent'\)/, '轮廓色取画布坏色（不写死十六进制）');
  assert.match(VIEW3D, /const red = ink\('bad'\) \|\| ink\('accent'\)/, '胶囊底色取画布坏色');
  assert.match(VIEW3D, /if \(isMonster && marker\.unlinked\) \{\s*addUnlinkedOutline\(group\);/);
  assert.match(VIEW3D, /monsterUnlinkedSprite\(Math\.max\(0\.9/);
});

test('开发项检查列表：未关联的六档投放点标红（dc-unlinked + 未关联徽标），已关联的不标', () => {
  const doc = sampleDoc();
  const html = devCheckHtml({ model: buildModel(doc), doc, devCheckTab: 'content', devCheckCollapsed: [] });
  const itemOfId = (id) => {
    const at = html.indexOf('data-dc-item="' + id + '"');
    if (at < 0) return '';
    return html.slice(Math.max(0, at - 220), at + 400);
  };
  const bad = itemOfId('M4');
  assert.match(bad, /class="dc-item[^"]*dc-unlinked"/);
  assert.match(bad, /data-dc-unlinked="1"/);
  assert.match(bad, /<span class="dc-unlinked-badge" data-dc-unlinked="1">未关联<\/span>/);
  const ok = itemOfId('M1');
  assert.equal(ok.includes('dc-unlinked'), false);
  assert.equal(ok.includes('data-action="dc-encounter-tier"'), false, '六档投放点不再出档位下拉');
  assert.match(ok, /class="dc-inline dc-ro">类型 <b class="dc-tier-ro">普通<\/b>/);
  assert.match(STYLE, /\.dc-item\.dc-unlinked \{[^}]*var\(--bad\)/);
});

test('接线：内容设计页签的怪物设计入口 / 放点后开两级选择 / 保存确认清除 / 旧入口已删', () => {
  assert.match(INDEX, /id="docTabMonster"[^>]*data-action="pick-doc-page" data-page="monster"/);
  assert.match(INDEX, /id="monsterDesignHost"/);
  assert.match(MAIN, /function openMonsterDesignPage\(tierFilter\)/);
  assert.match(MAIN, /if \(onMonsterPage\) \{/);
  assert.match(MAIN, /function onMonsterPageClick\(action, btn\)/);
  assert.match(MAIN, /duplicateMonsterDesign\(state\.doc, name\)/);
  assert.match(MAIN, /renameMonsterDesign\(state\.doc, oldName, next\)/);
  assert.match(MAIN, /toast\(`已同步 \$\{out\.synced\.length\} 个点`, 'ok'\)/);
  assert.match(MAIN, /createMonsterDesign\(state\.doc, \{ name, tier: draft\.tier, attackType: draft\.attackType \}\)/);
  assert.match(MAIN, /deleteMonsterDesign\(state\.doc, name\)/);
  assert.match(MAIN, /toast\(n \? `影响了 \$\{n\} 个点`/);
  // 放点后立刻弹出两级选择
  assert.match(MAIN, /if \(kind === 'encounter' && out\.marker && !isTriggerSummon\(out\.marker\)\) startLinkPick\(out\.id\)/);
  assert.match(MAIN, /return \{ type: 'link-pick', id: pickMarker\.id, entity: pickMarker \}/);
  assert.match(MAIN, /linkMarkerToDesign\(state\.doc, pick\.markerId, name\)/);
  assert.match(MAIN, /if \(action === 'lp-cancel'\) \{ state\.linkPick = null; renderNearPanel\(\); return; \}/);
  // 保存前确认 + 清除 + 可追溯记录
  assert.match(MAIN, /const unlinked = unlinkedMarkers\(state\.doc\);/);
  assert.match(MAIN, /id: 'save-unlinked-clear'/);
  assert.match(MAIN, /\{ choice: 'cancel', label: '取消', kind: 'ghost' \},\s*\{ choice: 'clear-save', label: '删除并保存', kind: 'danger' \}/);
  assert.match(MAIN, /clearUnlinkedMarkers\(state\.doc\)/);
  assert.match(MAIN, /api\.monsterRecordClear\(\{ levelJson: state\.file, removed, version \}\)/);
  assert.match(MAIN, /api\.backupLevel\(\{ file: state\.file, tag: 'monster-clear' \}\)/);
  // 效果图拷贝 + 手动清理
  assert.match(MAIN, /api\.monsterImportImage\(\{ levelJson: state\.file, designName: name \}\)/);
  assert.match(MAIN, /api\.monsterCleanupImages\(\{ levelJson: state\.file, used \}\)/);
  assert.match(STYLE, /@keyframes modal-fade-in \{ from \{ opacity: 0; \} to \{ opacity: 1; \} \}\s*\.modal-layer \{ animation: modal-fade-in 100ms/);
});

test('旧「设计默认」入口已删：src 里零命中 set-monster-design-default', () => {
  assert.equal(MAIN.includes('set-monster-design-default'), false);
  assert.equal(PANELS.includes('set-monster-design-default'), false);
});

test('效果图复制 / 读取 / 清理 / 变更记录（主进程 monster-files，真实文件）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-monster-files-'));
  try {
    const designDir = path.join(dir, 'design');
    const toolDir = path.join(dir, 'BuildWhiteboxTool');
    fs.mkdirSync(designDir, { recursive: true });
    fs.mkdirSync(toolDir, { recursive: true });
    const levelJson = path.join(toolDir, 'L01_Level.json');
    fs.writeFileSync(levelJson, JSON.stringify({ schema: 'level-whitebox/1', monsterDesigns: [] }), 'utf8');
    const srcA = path.join(dir, 'a.png');
    const srcB = path.join(dir, 'b.png');
    fs.writeFileSync(srcA, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]));
    fs.writeFileSync(srcB, Buffer.from([0x89, 0x50, 0x4e, 0x47, 2]));

    // 同名加后缀（哥布林_2.png），不覆盖已有文件；路径相对工程根
    const first = monsterFiles.importImage(levelJson, '哥布林步兵', srcA);
    assert.equal(first.ok, true);
    assert.equal(first.image, 'design/monsterImage/哥布林步兵.png');
    const second = monsterFiles.importImage(levelJson, '哥布林步兵', srcB);
    assert.equal(second.ok, true);
    assert.equal(second.image, 'design/monsterImage/哥布林步兵_2.png');
    const third = monsterFiles.importImage(levelJson, '哥布林步兵', srcA);
    assert.equal(third.image, 'design/monsterImage/哥布林步兵_3.png');
    assert.deepEqual(fs.readFileSync(path.join(designDir, 'monsterImage', '哥布林步兵.png')), fs.readFileSync(srcA), '第一次拷贝的文件没被覆盖');
    assert.deepEqual(fs.readFileSync(path.join(designDir, 'monsterImage', '哥布林步兵_2.png')), fs.readFileSync(srcB));

    const read = monsterFiles.readImage(levelJson, 'design/monsterImage/哥布林步兵.png');
    assert.equal(read.ok, true);
    assert.match(read.dataUrl, /^data:image\/png;base64,/);
    assert.equal(monsterFiles.readImage(levelJson, 'design/别处.png').ok, false, '只认 design/monsterImage/ 里的图');

    // 清理未被引用的图片：被引用的不动，其余删掉
    const cleaned = monsterFiles.cleanupImages(levelJson, ['design/monsterImage/哥布林步兵.png']);
    assert.equal(cleaned.ok, true);
    assert.deepEqual(cleaned.removed.sort(), ['design/monsterImage/哥布林步兵_2.png', 'design/monsterImage/哥布林步兵_3.png']);
    assert.equal(fs.existsSync(path.join(designDir, 'monsterImage', '哥布林步兵.png')), true);
    assert.equal(fs.existsSync(path.join(designDir, 'monsterImage', '哥布林步兵_2.png')), false);

    // 变更记录写进工程已有的 <编号>_变更记录.md（不是新造的文件）
    const logged = monsterFiles.appendClearRecord(levelJson, [{ id: 'M4', areaId: 'A1', ref: '没设计' }], 3);
    assert.equal(logged.ok, true);
    assert.equal(logged.file, path.join(designDir, 'L01_变更记录.md'));
    const text = fs.readFileSync(logged.file, 'utf8');
    assert.match(text, /保存时清除未关联投放点/);
    assert.match(text, /- M4 · A1 · 没设计/);
    assert.match(text, /versions\//);
    assert.match(text, /版本：v3/);
    // 第二次追加不覆盖旧记录
    monsterFiles.appendClearRecord(levelJson, [{ id: 'M5', areaId: 'A1', ref: '' }], 4);
    const text2 = fs.readFileSync(logged.file, 'utf8');
    assert.equal((text2.match(/保存时清除未关联投放点/g) || []).length, 2);
    assert.match(text2, /- M5 · A1 · （无名称）/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

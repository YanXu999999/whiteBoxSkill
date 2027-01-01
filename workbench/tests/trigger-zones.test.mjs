// 触发区（TASK-051 §6.1 / §7.2）：纯函数层 + 2D / 3D / 右栏 / 装配的源码契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import { semanticProjection, geometryProjection, refAabb, removeRef } from '../src/shared/edit.js';
import { logicSummary } from '../src/shared/content-summary.js';
import {
  DEFAULT_ZONE_SIZE, TRIGGER_CONDITION_KINDS, TRIGGER_TARGET_TYPES,
  triggerZonesOf, findTriggerZone, nextTriggerZoneId, createTriggerZoneAt, moveTriggerZone,
  setTriggerZoneField, addTarget, setTargetField, setTargetOrder, removeTarget,
  addCondition, setConditionField, removeCondition, removeTriggerZone, zoneBoxOf,
  targetPoint, zoneLinks,
} from '../src/shared/trigger-zones.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const PANELS = read('../src/renderer/panels.js');
const MAIN = read('../src/renderer/main.js');

const emptyDoc = () => ({ schema: 'level-whitebox/1', areas: [{ id: 'A2', name: '中庭', aabb: [0, 10, 0, 10, 0, 4] }], birdseye: { shapes: [], markers: [] } });

function docWithMechanisms() {
  const doc = emptyDoc();
  doc.encounters = [{ id: 'E1', areaId: 'A2', triggerBox: { center: [5, 5, 0], size: [6, 6, 3] } }];
  return doc;
}

// ---------- 常量与缺省 ----------
test('常量：默认体积 6 × 6 × 3；条件只认 key；目标含触发召唤点', () => {
  assert.deepEqual([6, 6, 3], DEFAULT_ZONE_SIZE);
  assert.deepEqual(['key'], TRIGGER_CONDITION_KINDS);
  assert.deepEqual(['zone', 'show', 'audio', 'summon'], TRIGGER_TARGET_TYPES);
});

test('缺省：没有 triggerZones 当空数组，且不改 doc', () => {
  const doc = emptyDoc();
  assert.deepEqual(triggerZonesOf(doc), []);
  assert.equal('triggerZones' in doc, false);
  assert.deepEqual(triggerZonesOf(null), []);
});

test('续号：从 T101 起，跳过已用的号', () => {
  const doc = emptyDoc();
  assert.equal(nextTriggerZoneId(doc), 'T101');
  createTriggerZoneAt(doc, { x: 1, y: 1, z: 0 });
  assert.equal(nextTriggerZoneId(doc), 'T102');
  doc.triggerZones.push({ id: 'T105', box: { center: [0, 0, 0], size: [1, 1, 1] } });
  createTriggerZoneAt(doc, { x: 2, y: 2, z: 0 });
  assert.equal(nextTriggerZoneId(doc), 'T103');
});

// ---------- 新建 / 改体积 ----------
test('新建：默认体积 6 × 6 × 3，中心在落点，目标为空（断链交给校验器）', () => {
  const doc = emptyDoc();
  const out = createTriggerZoneAt(doc, { x: 34, y: -8, z: 1, areaId: 'A2' });
  assert.equal(out.ok, true);
  assert.equal(out.id, 'T101');
  assert.deepEqual({ center: [34, -8, 1], size: [6, 6, 3] }, out.zone.box);
  assert.equal(out.zone.areaId, 'A2');
  assert.deepEqual([], out.zone.targets);
  assert.deepEqual([], out.zone.conditions);
  assert.equal(doc.triggerZones.length, 1);
  assert.equal(createTriggerZoneAt(doc, { x: NaN, y: 0, z: 0 }).ok, false, '坏坐标不建');
  assert.equal(createTriggerZoneAt(doc, { x: 0, y: 0, z: 0, id: 'T101' }).ok, false, '同号不重复建');
});

test('改体积：中心三项任意数、尺寸三项必须 > 0；坏值拒绝且不改数据', () => {
  const doc = emptyDoc();
  const { id } = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  assert.equal(setTriggerZoneField(doc, id, 'center', '10, 20, 3').ok, true);
  assert.deepEqual([10, 20, 3], findTriggerZone(doc, id).box.center);
  assert.equal(setTriggerZoneField(doc, id, 'size', '4,4,2').ok, true, '§6.1 示例 4×4×2 也合法');
  assert.deepEqual([4, 4, 2], findTriggerZone(doc, id).box.size);
  for (const bad of ['6,0,3', '6,6', '6,6,-1', 'a,b,c']) {
    assert.equal(setTriggerZoneField(doc, id, 'size', bad).ok, false, bad);
  }
  assert.deepEqual([4, 4, 2], findTriggerZone(doc, id).box.size, '坏值不改数据');
  assert.equal(setTriggerZoneField(doc, id, 'note', '中庭触发').ok, true);
  assert.equal(findTriggerZone(doc, id).note, '中庭触发');
});

test('整体平移：只动中心，尺寸不变', () => {
  const doc = emptyDoc();
  const { id } = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  moveTriggerZone(doc, id, [5, -2, 1]);
  assert.deepEqual({ center: [5, -2, 1], size: [6, 6, 3] }, findTriggerZone(doc, id).box);
  assert.equal(moveTriggerZone(doc, id, [NaN, 0, 0]).ok, false);
});

test('zoneBoxOf：坏盒按 0 尺寸返回（画图据此跳过）', () => {
  assert.deepEqual({ center: [0, 0, 0], size: [0, 0, 0] }, zoneBoxOf({ box: { center: [0, 0], size: [6, -1, 3] } }));
  assert.deepEqual({ center: [1, 2, 3], size: [4, 5, 6] }, zoneBoxOf({ box: { center: [1, 2, 3], size: [4, 5, 6] } }));
});

// ---------- 目标与顺序 ----------
test('目标：order 自动接尾 0..n-1；类型必须在允许值内；ref 不能空', () => {
  const doc = docWithMechanisms();
  const { id } = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  assert.equal(addTarget(doc, id, { ref: 'T201', type: 'zone' }).ok, true);
  assert.equal(addTarget(doc, id, { ref: 'T202', type: 'zone' }).ok, true);
  assert.deepEqual([0, 1], findTriggerZone(doc, id).targets.map((t) => t.order));
  assert.equal(addTarget(doc, id, { ref: 'T201', type: 'trigger' }).ok, false, 'type 不在允许值内');
  assert.equal(addTarget(doc, id, { ref: 'T201', type: 'mechanism' }).ok, false, '机关目标已移除');
  assert.equal(addTarget(doc, id, { ref: '', type: 'zone' }).ok, false, 'ref 不能空');
  assert.equal(addTarget(doc, id, { ref: 'T101', type: 'show' }).ok, true, 'show 预留放行');
});

test('顺序：把第 3 条移到 0 → 整体重编号，仍是从 0 起的唯一序列', () => {
  const doc = docWithMechanisms();
  const { id } = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  addTarget(doc, id, { ref: 'T201', type: 'zone' });
  addTarget(doc, id, { ref: 'T202', type: 'zone' });
  addTarget(doc, id, { ref: 'E1', type: 'show' });
  assert.equal(setTargetOrder(doc, id, 2, 0).ok, true);
  const zone = findTriggerZone(doc, id);
  assert.deepEqual(['E1', 'T201', 'T202'], zone.targets.map((t) => t.ref));
  assert.deepEqual([0, 1, 2], zone.targets.map((t) => t.order));
  assert.equal(setTargetField(doc, id, 0, 'order', 9).ok, false, '顺序越界拒绝');
});

test('删目标：剩下的整体重编号（不留下空洞）', () => {
  const doc = docWithMechanisms();
  const { id } = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  addTarget(doc, id, { ref: 'T201', type: 'zone' });
  addTarget(doc, id, { ref: 'T202', type: 'zone' });
  assert.equal(removeTarget(doc, id, 0).ok, true);
  const zone = findTriggerZone(doc, id);
  assert.deepEqual(['T202'], zone.targets.map((t) => t.ref));
  assert.deepEqual([0], zone.targets.map((t) => t.order));
});

// ---------- 条件 ----------
test('条件：只认 key；clear 已随遭遇战取消', () => {
  const doc = docWithMechanisms();
  const { id } = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  assert.equal(addCondition(doc, id, { kind: 'key', ref: 'K1' }).ok, true);
  assert.equal(addCondition(doc, id, { kind: 'clear', ref: 'E1' }).ok, false);
  assert.equal(addCondition(doc, id, { kind: 'mech_state', ref: 'M111', state: 'running' }).ok, false, 'mech_state 已移除');
  assert.equal(addCondition(doc, id, { kind: 'flag', ref: 'M111' }).ok, false, 'kind 不在允许值内');
  assert.equal(addCondition(doc, id, { kind: 'key' }).ok, false, '缺 ref');
  const zone = findTriggerZone(doc, id);
  assert.equal(zone.conditions.length, 1);
});

test('改条件：kind 只能保持 key；clear / state 均不可写', () => {
  const doc = docWithMechanisms();
  const { id } = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  addCondition(doc, id, { kind: 'key', ref: 'K1' });
  assert.equal(setConditionField(doc, id, 0, 'kind', 'clear').ok, false);
  assert.equal(findTriggerZone(doc, id).conditions[0].kind, 'key');
  assert.equal(setConditionField(doc, id, 0, 'state', 'open').ok, false);
  assert.equal(removeCondition(doc, id, 0).ok, true);
  assert.deepEqual([], findTriggerZone(doc, id).conditions);
});

// ---------- 删除 / 连线 ----------
test('删触发区：只删自己（引用它的目标由校验器报）', () => {
  const doc = docWithMechanisms();
  const first = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  const second = createTriggerZoneAt(doc, { x: 2, y: 0, z: 0 });
  addTarget(doc, second.id, { ref: first.id, type: 'zone' });
  assert.equal(removeTriggerZone(doc, first.id).ok, true);
  assert.deepEqual([second.id], doc.triggerZones.map((z) => z.id));
  assert.equal(findTriggerZone(doc, second.id).targets[0].ref, first.id, '不动别的触发区的目标');
});

test('连线：zone 取另一个触发区的中心、show/audio 不画线', () => {
  const doc = docWithMechanisms();
  const a = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  const b = createTriggerZoneAt(doc, { x: 10, y: 0, z: 0 });
  const zone = findTriggerZone(doc, a.id);
  zone.targets = [
    { ref: b.id, type: 'zone', order: 0 },
    { ref: 'T999', type: 'zone', order: 1 },
    { ref: 'X1', type: 'show', order: 2 },
  ];
  const links = zoneLinks(doc, zone);
  assert.equal(links.length, 1, '只有能解析的一条画线');
  assert.deepEqual([10, 0, 0], links[0].to);
  assert.deepEqual([0, 0, 0], links[0].from, '连线起点 = 触发区中心');
  assert.equal(targetPoint(doc, { ref: 'X1', type: 'audio' }), null);
});

// ---------- 模型派生 / 摘要 / 投影 ----------
test('model：triggerZones 进模型（盒归一成 center/size）', () => {
  const doc = docWithMechanisms();
  createTriggerZoneAt(doc, { x: 34, y: -8, z: 1, areaId: 'A2' });
  const model = buildModel(doc);
  assert.equal(model.triggerZones.length, 1);
  assert.deepEqual({ center: [34, -8, 1], size: [6, 6, 3] }, model.triggerZones[0].box);
  assert.equal(model.triggerZones[0].id, 'T101');
});

test('摘要：触发区 / 链 / 条件 / 告警按条数统计，引用不到的逐条列出', () => {
  const doc = docWithMechanisms();
  const a = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  const b = createTriggerZoneAt(doc, { x: 10, y: 0, z: 0 });
  addTarget(doc, a.id, { ref: b.id, type: 'zone' });
  addTarget(doc, a.id, { ref: 'T999', type: 'zone' });
  addTarget(doc, b.id, { ref: 'X1', type: 'show' });
  addCondition(doc, a.id, { kind: 'key', ref: 'K404' });
  const summary = logicSummary(doc);
  assert.equal(summary.zones, 2);
  assert.equal(summary.chains, 3);
  assert.equal(summary.conditions, 1);
  assert.equal(summary.warnings, 2, 'T999 找不到 + K404 找不到');
  assert.equal(summary.orphanRefs.length, 2);
  assert.match(summary.orphanRefs[0], /T101/);
});

test('摘要：没有触发区时全 0（老关卡零变化）', () => {
  const summary = logicSummary(emptyDoc());
  assert.deepEqual({ zones: 0, chains: 0, conditions: 0, warnings: 0, orphanRefs: [] }, summary);
});

test('投影：触发区盒 / 目标 / 条件不进「不许变」，盒属于可编辑几何', () => {
  const doc = docWithMechanisms();
  const { id } = createTriggerZoneAt(doc, { x: 0, y: 0, z: 0 });
  const before = semanticProjection(doc);
  const geo = geometryProjection(doc);
  setTriggerZoneField(doc, id, 'size', '8,8,4');
  addTarget(doc, id, { ref: 'T201', type: 'zone' });
  addCondition(doc, id, { kind: 'key', ref: 'K1' });
  assert.deepEqual(semanticProjection(doc), before, '改触发区不算改了「不许变」的字段');
  assert.notDeepEqual(geometryProjection(doc), geo, '盒属于几何（允许变）');
});

test('选中 / 删除：refAabb 按盒出框；removeRef 能删触发区', () => {
  const doc = docWithMechanisms();
  const { id } = createTriggerZoneAt(doc, { x: 5, y: 5, z: 1, areaId: 'A2' });
  assert.deepEqual([2, 8, 2, 8, -0.5, 2.5], refAabb(doc, { type: 'trigger-zone', id }));
  assert.equal(removeRef(doc, { type: 'trigger-zone', id }), true);
  assert.deepEqual([], doc.triggerZones);
});

// ---------- 2D / 3D / 右栏 / 装配的源码契约 ----------
test('2D：虚线框只描边命中，盒内不挡构件（组 pointer-events=none + 透明描边带）', () => {
  const start = VIEW2D.indexOf('function paintTriggerZones');
  assert.ok(start > 0, '有触发区绘制函数');
  const body = VIEW2D.slice(start, VIEW2D.indexOf('/** 拖框预览', start));
  assert.match(body, /data-ref="trigger-zone:' \+ esc\(zone\.id\)/, '带 trigger-zone ref，pick() 能认');
  assert.match(body, /pointer-events="none">'\s*\);/, '盒体组不接管命中（盒内构件照常可点）');
  assert.match(body, /stroke="transparent" stroke-width="10" pointer-events="stroke"/, '只有加粗透明描边接管点击');
  assert.match(body, /stroke-dasharray="2 3" pointer-events="none" rx="1"/, '可见虚线框自己不抢点击');
  assert.equal((body.match(/fill="/g) || []).length, (body.match(/fill="none"/g) || []).length,
    '触发区框只用 fill="none"：没有实心面去挡盒内构件');
  assert.match(VIEW2D, /const triggerPaint = paintTriggerZones\(sel\);/, 'render 里调用');
});

test('3D：实体盒 opacity 0.05 且不可拾取，线框进 meshes 可点选', () => {
  const start = VIEW3D.indexOf('function buildTriggerZones');
  assert.ok(start > 0, '有触发区 3D 构建函数');
  const body = VIEW3D.slice(start, VIEW3D.indexOf('/** 遭遇（TASK-044', start));
  assert.match(body, /opacity: 0\.05, solid: false, ref: \{ type: 'trigger-zone', id: zone\.id \}/);
  assert.match(body, /built\.mesh\.raycast = \(\) => \{\};/, '盒面射线穿过');
  assert.match(body, /meshes\.push\(built\.edges\)/, '线框进拾取列表');
  assert.match(body, /disposeGroup\(triggerGroup\)/, '先清自己这层，重复重建不叠盒体');
});

test('右栏：工具入口 + 面板动作齐全（体积 / 目标 / 条件 / 顺序）', () => {
  assert.match(PANELS, /data-tool="trigger-zone"/, '内容工具组有触发区入口');
  assert.match(PANELS, /function triggerZonePanel\(ctx, zone\)/);
  for (const action of ['set-trigger-zone-field', 'set-trigger-target', 'remove-trigger-target',
    'trigger-target-add', 'set-trigger-condition', 'remove-trigger-condition', 'trigger-condition-add']) {
    assert.ok(PANELS.includes(action), '面板动作 ' + action);
    assert.ok(MAIN.includes(action), 'main 里接了 ' + action);
  }
  assert.match(PANELS, /data-field="center"/);
  assert.match(PANELS, /data-field="size"/);
  assert.match(PANELS, /data-field="order"/);
  assert.match(PANELS, /if \(sel\.type === 'trigger-zone'\) parts\.push\(triggerZonePanel\(ctx, entity\)\)/);
});

test('装配：画布落点建触发区、工具 id 不与 marker:trigger 撞', () => {
  assert.match(MAIN, /if \(payload\.tool === 'trigger-zone'\) return createTriggerZoneFromCanvas\(payload\);/);
  assert.match(MAIN, /function createTriggerZoneFromCanvas\(payload\)/);
  assert.match(MAIN, /id === 'trigger-zone' \? 'trigger-zone'/, 'setTool 认 trigger-zone');
  assert.match(MAIN, /createTriggerZoneAt\(state\.doc, \{ x: cx, y: cy, z, areaId/);
});

test('右栏动作挂在正确的委托链上：按钮类走 click、输入类走 change', () => {
  // 实机踩过的坑：把「加 / 删」按钮动作写进 change 链 → 点按钮什么也不发生（页面也不报错）。
  const clickStart = MAIN.indexOf("$('sidePanel').addEventListener('click'");
  const changeStart = MAIN.indexOf("const onPanelChange = (event) => {");
  assert.ok(clickStart > 0 && changeStart > clickStart, '右栏两条委托链都在');
  assert.match(MAIN, /\$\('sidePanel'\)\.addEventListener\('change', onPanelChange\);/, '右栏 change 仍走同一套处理');
  assert.match(MAIN, /\$\('nearPanel'\)\.addEventListener\('change', onPanelChange\);/, '近旁面板 change 与右栏共用同一套处理');
  const clickBody = MAIN.slice(clickStart, changeStart);
  const changeBody = MAIN.slice(changeStart);
  for (const action of ['trigger-target-add', 'remove-trigger-target',
    'trigger-condition-add', 'remove-trigger-condition']) {
    assert.ok(clickBody.includes("action === '" + action + "'"), '按钮动作应在 click 链：' + action);
    assert.ok(!changeBody.includes("action === '" + action + "'"), '按钮动作不该出现在 change 链：' + action);
  }
  for (const action of ['set-trigger-zone-field', 'set-trigger-target', 'set-trigger-condition']) {
    assert.ok(changeBody.includes("action === '" + action + "'"), '输入动作应在 change 链：' + action);
    assert.ok(!clickBody.includes("action === '" + action + "'"), '输入动作不该出现在 click 链：' + action);
  }
});

test('摘要面板：逻辑链一段（触发事件 / 链 / 条件 / 告警）', () => {
  assert.match(PANELS, /const logic = logicSummary\(ctx\.doc\);/);
  assert.match(PANELS, /row\('触发事件', '', logic\.zones\)/);
  assert.match(PANELS, /row\('链（目标）', '', logic\.chains\)/);
  assert.match(PANELS, /row\('条件', '', logic\.conditions\)/);
  assert.match(PANELS, /row\('告警（引用不到）', '', logic\.warnings\)/);
});

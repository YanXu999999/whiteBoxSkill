// 原型工坊：主进程母版库读写 + 工程副本 + 关卡需求/摆放纯函数。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import protoLib from '../src/main/prototype-library.js';
import {
  addProtoNeed, updateProtoNeed, removeProtoNeed, addProtoPlacement, updateProtoPlacement,
  removeProtoPlacement, buildProtoCheckRows, needStatusOf, PROTO_KINDS, joinProtoNeedPlan,
} from '../src/shared/prototypes.js';
import { buildModel } from '../src/shared/model.js';
import { devCheckHtml } from '../src/renderer/panels.js';

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lw-proto-')); }
function shaText(t) { return crypto.createHash('sha256').update(t).digest('hex'); }
function entry(extra = {}) {
  return {
    id: 'mech.demo', version: 1, name: '演示机关', kind: 'basic', status: 'candidate', step: 5,
    note: '只用于测试', doc: '说明.md', testLevel: 'L_Proto_Demo', dependencies: [],
    params: [{ name: '行程', value: '5m' }], measurements: [{ name: '实测行程', value: '5.0m' }],
    parts: [{ id: 'base', name: '底座', role: '固定' }, { id: 'move', name: '活动件', role: '移动' }],
    model: { glb: 'model.glb' }, history: [],
    actorClass: '/Game/Test/BP_Demo.BP_Demo_C',
    states: [{ value: 'top', label: '顶部' }, { value: 'bottom', label: '底部' }], defaultState: 'top',
    paramSpecs: [{ key: 'travel', name: '行程', unit: 'm', default: 3, min: 1, max: 10 }],
    ...extra,
  };
}
function writeMaster(dir, entries) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '说明.md'), '# 说明\n这是操作与实测说明。', 'utf8');
  fs.writeFileSync(path.join(dir, 'model.glb'), Buffer.from('glTF-demo'));
  const file = path.join(dir, '原型清单.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 'level-whitebox-prototype-library/1', entries }, null, 2), 'utf8');
  return shaText(fs.readFileSync(file, 'utf8'));
}

test('母版库：创建须显式确认；候选须用户点通过，入册前检查模型/文档/实测值', () => {
  const root = tmp(); const lib = path.join(root, 'templateProject', 'BuildWhiteboxTool', '原型库');
  assert.equal(protoLib.createLibrary(lib, false).ok, false);
  assert.equal(fs.existsSync(protoLib.catalogFile(lib)), false);
  assert.equal(protoLib.createLibrary(lib, true).ok, true);
  assert.equal(protoLib.createLibrary(lib, true).existed, true);
  const sha = writeMaster(lib, [entry()]);
  const bad = protoLib.decideEntry({ libraryDir: lib, id: 'mech.demo', version: 1, action: 'approve', expectSha: 'stale' });
  assert.equal(bad.reason, 'stale');
  const ok = protoLib.decideEntry({ libraryDir: lib, id: 'mech.demo', version: 1, action: 'approve', expectSha: sha });
  assert.equal(ok.ok, true); assert.equal(ok.entry.status, 'approved'); assert.equal(ok.entry.approvedBy, 'user');
  assert.ok(ok.entry.approvedAt);
  const again = protoLib.decideEntry({ libraryDir: lib, id: 'mech.demo', version: 1, action: 'rework' });
  assert.equal(again.ok, false);
});

test('母版库：未入册不能领；领到工程的是独立副本；改副本不动母版', () => {
  const root = tmp(); const lib = path.join(root, 'templateProject', 'BuildWhiteboxTool', '原型库');
  const project = path.join(root, 'projectB'); fs.mkdirSync(project);
  writeMaster(lib, [entry()]);
  assert.equal(protoLib.importCopy({ projectDir: project, libraryDir: lib, id: 'mech.demo', version: 1 }).ok, false);
  const sha = shaText(fs.readFileSync(protoLib.catalogFile(lib), 'utf8'));
  protoLib.decideEntry({ libraryDir: lib, id: 'mech.demo', version: 1, action: 'approve', expectSha: sha });
  const got = protoLib.importCopy({ projectDir: project, libraryDir: lib, id: 'mech.demo', version: 1 });
  assert.equal(got.ok, true); assert.equal(got.copyId, 'PC001');
  let state = protoLib.projectState({ projectDir: project, libraryDir: lib });
  assert.equal(state.copies.length, 1); assert.equal(state.copies[0].modified, false); assert.ok(state.copies[0].assetBase64);
  // 模拟按本工程需要修改副本（只写工程数据）
  const pfile = protoLib.projectFile(project);
  const pdata = JSON.parse(fs.readFileSync(pfile, 'utf8'));
  pdata.copies[0].local.note = '本工程修改了说明';
  pdata.copies[0].local.params.push({ name: '本工程额外参数', value: 'x' });
  fs.writeFileSync(pfile, JSON.stringify(pdata, null, 2), 'utf8');
  state = protoLib.projectState({ projectDir: project, libraryDir: lib });
  assert.equal(state.copies[0].modified, true);
  assert.equal(state.library.entries[0].note, '只用于测试');
  assert.equal(protoLib.projectState({ projectDir: project, libraryDir: lib }).library.entries[0].note, '只用于测试');
  // 第二份领取不受第一份局部修改影响
  const second = protoLib.importCopy({ projectDir: project, libraryDir: lib, id: 'mech.demo', version: 1 });
  assert.equal(second.ok, true); assert.equal(second.copyId, 'PC002');
  assert.equal(protoLib.copyModified(project, second.copy), false);
});

test('母版出 v2：旧副本不变只提示；切版有本地改动先要确认，可留存改版再换', () => {
  const root = tmp(); const lib = path.join(root, 'templateProject', 'BuildWhiteboxTool', '原型库');
  const project = path.join(root, 'projectB'); fs.mkdirSync(project);
  writeMaster(lib, [entry()]);
  let sha = shaText(fs.readFileSync(protoLib.catalogFile(lib), 'utf8'));
  protoLib.decideEntry({ libraryDir: lib, id: 'mech.demo', version: 1, action: 'approve', expectSha: sha });
  protoLib.importCopy({ projectDir: project, libraryDir: lib, id: 'mech.demo', version: 1 });
  const pfile = protoLib.projectFile(project);
  const pdata = JSON.parse(fs.readFileSync(pfile, 'utf8'));
  pdata.copies[0].local.note = '本工程局部改版';
  fs.writeFileSync(pfile, JSON.stringify(pdata, null, 2), 'utf8');
  // 母版新增一个已通过的 v2（旧 v1 保留）
  writeMaster(lib, [entry({ status: 'approved' }), entry({ version: 2, name: '演示机关新版', status: 'approved' })]);
  let state = protoLib.projectState({ projectDir: project, libraryDir: lib });
  assert.equal(state.updates.length, 1); assert.equal(state.updates[0].toVersion, 2); assert.equal(state.updates[0].modified, true);
  assert.equal(state.copies[0].source.version, 1, '未拍板不自动换');
  assert.equal(state.copies[0].local.note, '本工程局部改版');
  const refused = protoLib.switchCopy({ projectDir: project, libraryDir: lib, copyId: 'PC001', version: 2 });
  assert.equal(refused.ok, false); assert.equal(refused.needConfirm, true);
  const done = protoLib.switchCopy({ projectDir: project, libraryDir: lib, copyId: 'PC001', version: 2, force: true, preserve: true });
  assert.equal(done.ok, true); assert.equal(done.preserved, true);
  state = protoLib.projectState({ projectDir: project, libraryDir: lib });
  const current = state.copies.find((c) => c.id === 'PC001'); const kept = state.copies.find((c) => c.id !== 'PC001');
  assert.equal(current.source.version, 2); assert.equal(current.local.name, '演示机关新版'); assert.equal(current.modified, false);
  assert.equal(kept.local.note, '本工程局部改版'); assert.equal(kept.preserved, true);
  assert.ok(state.library.entries.some((e) => e.version === 1 && e.status === 'approved'), '旧版不删');
});

test('关卡需求/摆放：分基础玩法、选副本、增删改、关联计数；旧关卡无 prototypes 不变', () => {
  const doc = { schema: 'level-whitebox/1', meta: { levelId: 'T1' }, birdseye: { shapes: [], tools: [], markers: [] } };
  assert.equal(addProtoNeed(doc, { kind: 'bogus', name: 'x' }).ok, false);
  const basic = addProtoNeed(doc, { kind: 'basic', name: '电梯需求' });
  const play = addProtoNeed(doc, { kind: 'gameplay', name: '玩法组合需求' });
  const ability = addProtoNeed(doc, { kind: 'ability', name: '位移能力需求' });
  assert.deepEqual([basic.need.id, play.need.id, ability.need.id], ['PN01', 'PN02', 'PN03']);
  assert.equal(updateProtoNeed(doc, 'PN01', { copyId: 'PC001' }).ok, true);
  assert.equal(removeProtoNeed(doc, 'PN02').ok, true);
  assert.deepEqual(buildProtoCheckRows(doc, 'basic').map((r) => r.name), ['电梯需求']);
  assert.deepEqual(buildProtoCheckRows(doc, 'gameplay'), []);
  assert.equal(buildProtoCheckRows(doc, 'ability').length, 1);
  const placed = addProtoPlacement(doc, { copyId: 'PC001', needId: 'PN01', partId: 'move', pos: [1, 2, 3], yaw: 90 });
  assert.equal(placed.ok, true); assert.equal(placed.placement.id, 'PP01');
  assert.equal(updateProtoPlacement(doc, 'PP01', { yaw: 180 }).placement.yaw, 180);
  assert.equal(buildProtoCheckRows(doc, 'basic')[0].placements.length, 1);
  const rows = buildProtoCheckRows(doc, 'basic');
  assert.equal(needStatusOf(rows[0], [{ id: 'PC001', kind: 'basic', modified: true }]).label, '本工程已改·待试跑');
  const model = buildModel(doc);
  assert.equal(model.prototypes.needs.length, 2, '模型把 prototypes 带给工作台（已移除一条玩法需求）');
  assert.equal(model.prototypes.placements[0].yaw, 180);
  const html = devCheckHtml({ doc, model, devCheckTab: 'mechanisms', protoState: { copies: [{ id: 'PC001', kind: 'basic', name: '电梯副本', modified: true, source: { version: 1 } }] } });
  assert.match(html, /data-dc-proto="mechanisms"/); assert.match(html, /基础机关/); assert.match(html, /玩法机关/);
  assert.match(html, /电梯需求/); assert.match(html, /本工程已改/);
  const abil = devCheckHtml({ doc, model, devCheckTab: 'abilities', protoState: { copies: [] } });
  assert.match(abil, /data-dc-proto="abilities"/); assert.match(abil, /位移能力需求/);
  assert.equal(removeProtoPlacement(doc, 'PP01').ok, true);
  assert.equal(removeProtoNeed(doc, 'PN01').ok, true);
  assert.equal(buildProtoCheckRows(doc, 'basic').length, 0);
  assert.equal(devCheckHtml({ doc: { birdseye: { shapes: [], tools: [], markers: [] } }, model: buildModel({ birdseye: { shapes: [], tools: [], markers: [] } }) }).includes('数据不存在'), false, '旧关卡不崩不要求迁移');
});

test('加入本关：没有原型需求就自动登记并绑定；已有同原型需求就沿用；手动未绑定的照旧绑定/让选', () => {
  const doc = { schema: 'level-whitebox/1', meta: { levelId: 'T1' } };
  const copies = [{ id: 'PC001', kind: 'basic', source: { id: 'mech.demo', version: 1 } }];
  let plan = joinProtoNeedPlan(doc, { kind: 'basic', name: '演示机关', copyId: 'PC001', sourceId: 'mech.demo', copies });
  assert.equal(plan.ok, true);
  assert.equal(plan.action, 'create');
  assert.equal(plan.name, '演示机关');
  const made = addProtoNeed(doc, { kind: plan.kind, name: plan.name, copyId: 'PC001' });
  assert.equal(made.ok, true);
  assert.equal(made.need.id, 'PN01');
  assert.equal(made.need.kind, 'basic');
  assert.equal(made.need.copyId, 'PC001');
  assert.equal(made.need.designApprovedAt, undefined, '自动登记不等于用户拍板');
  assert.equal(made.need.design.purpose, '', '7 项设计内容保持待补');
  // 再点一次 / 同一原型的另一个版本：沿用同一张卡，不重复建
  plan = joinProtoNeedPlan(doc, { kind: 'basic', name: '演示机关', copyId: 'PC001', sourceId: 'mech.demo', copies });
  assert.equal(plan.action, 'reuse'); assert.equal(plan.needId, 'PN01');
  const copies2 = [...copies, { id: 'PC002', kind: 'basic', source: { id: 'mech.demo', version: 2 } }];
  plan = joinProtoNeedPlan(doc, { kind: 'basic', name: '演示机关', copyId: 'PC002', sourceId: 'mech.demo', copies: copies2 });
  assert.equal(plan.action, 'reuse'); assert.equal(plan.needId, 'PN01');
  // 另一机关（没有未绑定的同类需求）→ 新建
  const copies3 = [...copies2, { id: 'PC003', kind: 'basic', source: { id: 'mech.other', version: 1 } }];
  plan = joinProtoNeedPlan(doc, { kind: 'basic', name: '另一个机关', copyId: 'PC003', sourceId: 'mech.other', copies: copies3 });
  assert.equal(plan.action, 'create');
  // 手动登记、还没绑副本的同类需求：照旧绑定；多于一张让用户选
  const doc2 = { schema: 'level-whitebox/1', meta: { levelId: 'T2' } };
  addProtoNeed(doc2, { kind: 'basic', name: '手动需求' });
  plan = joinProtoNeedPlan(doc2, { kind: 'basic', name: '演示机关', copyId: 'PC001', sourceId: 'mech.demo', copies });
  assert.equal(plan.action, 'bind'); assert.equal(plan.needId, 'PN01');
  addProtoNeed(doc2, { kind: 'basic', name: '手动需求2' });
  plan = joinProtoNeedPlan(doc2, { kind: 'basic', name: '演示机关', copyId: 'PC001', sourceId: 'mech.demo', copies });
  assert.equal(plan.action, 'choose');
  assert.deepEqual(plan.choices.map((c) => c.id), ['PN01', 'PN02']);
  // 角色能力不在这条线里；缺来源也不能乱建
  assert.equal(joinProtoNeedPlan(doc2, { kind: 'ability', name: 'x', copyId: 'PC001', sourceId: 'mech.demo', copies }).ok, false);
  assert.equal(joinProtoNeedPlan(doc2, { kind: 'basic', name: 'x', copyId: '', sourceId: 'mech.demo', copies }).ok, false);
  assert.equal(joinProtoNeedPlan(doc2, { kind: 'basic', name: 'x', copyId: 'PC001', sourceId: '', copies }).ok, false);
});

test('来源提示与规则表齐全', () => {
  assert.deepEqual(PROTO_KINDS.map((k) => k.value), ['ability', 'basic', 'gameplay']);
});

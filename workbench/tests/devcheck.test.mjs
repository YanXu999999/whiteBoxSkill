// 开发项检查（F5，2026-12-18）：所有内容投放按 区域 → 房间 → 内容名称 三级分组；
// 每项一个「跳转」按钮（切白盒 3D + 聚焦）；来回切页签保持展开 / 收起与滚动位置。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel, markerStyle } from '../src/shared/model.js';
import {
  buildDevCheckTree, DEV_CHECK_STATUSES, devCheckStatusOf, devCheckStatusLabel,
  setDevCheckStatus, setDevCheckNote,
} from '../src/shared/devcheck.js';
import { devCheckHtml, MARKER_KIND_LABEL } from '../src/renderer/panels.js';

const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const STAGES_SRC = readFileSync(new URL('../src/renderer/stages.js', import.meta.url), 'utf8');
const INDEX_SRC = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
const CSS_SRC = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

/** 合成一份能被 buildModel 读的最小关卡：2 个区域、2 个房间、5 个内容。 */
function sampleDoc() {
  const room = (id, footprint, z = 0) => ({
    id, type: 'room', areaId: '',
    footprint, center: [(footprint[0] + footprint[1]) / 2, (footprint[2] + footprint[3]) / 2],
    width: footprint[1] - footprint[0], depth: footprint[3] - footprint[2], yaw: 0,
    z, wallHeight: 3, wallThickness: 0.3, floorThickness: 0.4,
  });
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'DC1', name: '开发项检查测试', version: 1 },
    areas: [
      { id: 'A1', name: '前院', kind: 'explore', aabb: [0, 10, 0, 10, 0, 4] },
      { id: 'A2', name: '后院', kind: 'explore', aabb: [20, 30, 0, 10, 0, 4] },
    ],
    birdseye: {
      shapes: [],
      tools: [
        room('T1', [1, 5, 1, 5]),
        { id: 'T2', type: 'polyroom', areaId: '', polygon: [[21, 1], [25, 1], [25, 5], [21, 5]], z: 0, wallHeight: 3 },
      ],
      markers: [
        { id: 'M1', kind: 'spawn', areaId: '', pos: [2, 2, 0] },
        { id: 'M2', kind: 'collect', areaId: 'A2', pos: [22, 2, 0], ref: '金叶子' },
        { id: 'M3', kind: 'label', areaId: 'A1', pos: [8, 8, 0], ref: '露台' },
        { id: 'M4', kind: 'camera', areaId: '', pos: [100, 100, 0] },
        { id: 'M5', kind: 'quest', areaId: '', pos: [2.5, 2.5, 3.5] },
      ],
    },
  };
}

const labelOf = (kind) => MARKER_KIND_LABEL[kind] || kind;

test('三级树：区域 → 房间 → 内容；去重、计数、房间按几何归属', () => {
  const model = buildModel(sampleDoc());
  const tree = buildDevCheckTree(model, labelOf);
  assert.equal(tree.total, 5);
  assert.equal(tree.areaCount, 3, '两个区域 + 未归属区域');
  assert.equal(tree.roomCount, 2, 'T1（矩形房间）与 T2（自定义房间）');
  assert.deepEqual(tree.areas.map((a) => a.id), ['A1', 'A2', '']);

  const a1 = tree.areas.find((area) => area.id === 'A1');
  assert.equal(a1.name, 'A1 前院');
  assert.equal(a1.count, 3);
  const t1 = a1.rooms.find((room) => room.id === 'T1');
  assert.equal(t1.name, '房间 T1');
  assert.deepEqual(t1.items.map((item) => item.id), ['M1']);
  assert.equal(t1.items[0].name, '出生点 M1', '没有 ref → 类型名 + id');
  assert.equal(t1.items[0].kindLabel, '出生点');
  const loose = a1.rooms.find((room) => room.id === '');
  assert.equal(loose.name, '未归入房间');
  assert.deepEqual(loose.items.map((item) => item.id), ['M3', 'M5'], '不在房间 / 高于房顶的归未归入房间');

  const a2 = tree.areas.find((area) => area.id === 'A2');
  assert.deepEqual(a2.rooms.map((room) => room.id), ['T2']);
  assert.equal(a2.rooms[0].items[0].name, '金叶子', '有 ref → 内容名称用 ref');

  const none = tree.areas.find((area) => area.id === '');
  assert.equal(none.name, '未归属区域');
  assert.deepEqual(none.rooms.map((room) => room.name), ['未归入房间']);
  assert.deepEqual(none.rooms[0].items.map((item) => item.id), ['M4']);
});

test('三级树：空房间 / 空区域不列；未注册 kind 用原 kind 兜底，不抛错', () => {
  const doc = sampleDoc();
  doc.areas.push({ id: 'A3', name: '空区域', kind: 'rest', aabb: [40, 50, 0, 10, 0, 4] });
  doc.birdseye.tools.push({
    id: 'T3', type: 'room', areaId: 'A1', footprint: [6, 9, 0, 1],
    center: [7.5, 0.5], width: 3, depth: 1, yaw: 0, z: 0, wallHeight: 3,
  });
  // 放在 A1 里但不在任何房间（T1 = [1,5]×[1,5]，T3 = [6,9]×[0,1]）→ 归「未归入房间」。
  doc.birdseye.markers.push({ id: 'MX', kind: 'weird_kind', areaId: 'A1', pos: [9.5, 9.5, 0] });
  const tree = buildDevCheckTree(buildModel(doc), (kind) => (kind === 'weird_kind' ? kind : labelOf(kind)));
  assert.ok(!tree.areas.some((area) => area.id === 'A3'), '空区域不列');
  assert.ok(!tree.areas.find((area) => area.id === 'A1').rooms.some((room) => room.id === 'T3'), '空房间不列');
  const mxRoom = tree.areas.find((area) => area.id === 'A1').rooms.find((room) => room.items.some((item) => item.id === 'MX'));
  assert.ok(mxRoom);
  assert.equal(mxRoom.items.find((item) => item.id === 'MX').name, 'weird_kind MX');
  assert.equal(buildDevCheckTree(buildModel({ ...doc, birdseye: { shapes: [], tools: [], markers: [] } })).total, 0);
});

test('列表 HTML：区域 1 级 / 房间 2 级 / 内容名称 3 级；每条内容一个跳转按钮', () => {
  const model = buildModel(sampleDoc());
  const html = devCheckHtml({ model, devCheckCollapsed: [], devCheckTab: 'content' });
  assert.match(html, /data-dc-tab="content"/);
  assert.doesNotMatch(html, /class="dc-head"/, '页头文字已经去掉，只留页签');
  assert.match(html, /data-dc-node="area"[^>]*data-dc-level="1"/);
  assert.match(html, /data-dc-node="room"[^>]*data-dc-level="2"/);
  assert.equal((html.match(/data-dc-level="3"/g) || []).length, 5, '5 条内容都是 3 级');
  assert.equal((html.match(/data-action="devcheck-jump"/g) || []).length, 5, '每条内容一个跳转按钮');
  for (const id of ['M1', 'M2', 'M3', 'M4', 'M5']) {
    assert.match(html, new RegExp(`data-action="devcheck-jump" data-id="${id}"`), id);
  }
  assert.match(html, /A1 前院/);
  assert.match(html, /房间 T1/);
  assert.match(html, /未归入房间/);
  assert.match(html, /未归属区域/);
  assert.match(html, /金叶子/);
  assert.match(html, /出生点 M1/);
});

test('列表 HTML：收起状态按 key 输出 collapsed / aria-expanded；空列表给空态', () => {
  const model = buildModel(sampleDoc());
  const closed = devCheckHtml({ model, devCheckCollapsed: ['area:A1', 'room:A2:T2'], devCheckTab: 'content' });
  assert.match(closed, /class="dc-area collapsed"[^>]*data-dc-key="area:A1"/);
  assert.match(closed, /class="dc-room collapsed"[^>]*data-dc-key="room:A2:T2"/);
  assert.match(closed, /data-dc-key="area:A1"[^>]*aria-expanded="false"/);
  assert.match(closed, /data-dc-key="room:A2:T2"[^>]*aria-expanded="false"/);
  assert.doesNotMatch(closed, /class="dc-area collapsed"[^>]*data-dc-key="area:A2"/);
  const open = devCheckHtml({ model, devCheckCollapsed: [], devCheckTab: 'content' });
  assert.doesNotMatch(open, /class="dc-area collapsed"/);
  const empty = devCheckHtml({ model: buildModel({ ...sampleDoc(), birdseye: { shapes: [], tools: [], markers: [] } }), devCheckTab: 'content' });
  assert.match(empty, /还没有内容物投放/);
  assert.match(devCheckHtml({ model: null }), /还没有打开关卡/);
});

test('接线：F5 页签 / checkHost；跳转播到白盒 3D 并聚焦；收起与滚动状态存在 state 里', () => {
  assert.match(INDEX_SRC, /data-mode="check"[^>]*>开发项检查<span class="tab-key">（F5）<\/span><\/button>/);
  assert.match(INDEX_SRC, /id="checkHost" class="check-host hidden"/);
  assert.match(STAGES_SRC, /if \(tab\.id === 'check'\) return current \|\| '2d';/, 'check 页签保留视图状态');
  assert.match(MAIN_SRC, /const showCheck = mode === 'check';/);
  assert.match(MAIN_SRC, /if \(showCheck\) \{[\s\S]{0,120}renderDevCheck\(\);[\s\S]{0,60}return;/);
  assert.match(MAIN_SRC, /\$\('rail'\)\.classList\.toggle\('hidden', checkMode\)/);
  assert.match(MAIN_SRC, /devCheck: \{[\s\S]{0,120}collapsed: \[\], scroll: 0,[\s\S]{0,200}tab: 'stages',[\s\S]{0,120}guideFilters:/, '默认子页 = 排序第一的阶段查看');
  assert.match(MAIN_SRC, /devCheckCollapsed: state\.devCheck\.collapsed/);
  assert.match(MAIN_SRC, /state\.devCheck\.scroll = \$?\('?checkHost'?\)\.scrollTop|state\.devCheck\.scroll = host\.scrollTop/);
  assert.match(MAIN_SRC, /host\.scrollTop = keep;/);
  assert.match(MAIN_SRC, /data-action="devcheck-toggle"/);
  assert.match(MAIN_SRC, /data-action="devcheck-jump"/);
  const jump = MAIN_SRC.slice(MAIN_SRC.indexOf('function jumpToDevCheckItem('), MAIN_SRC.indexOf('function conceptEditorOnCurrentFigure('));
  assert.match(jump, /setMode\('whitebox'\)/, '跳转先切回白盒页签');
  assert.match(jump, /setView\('3d'\)/, '白盒里切 3D');
  assert.match(jump, /revealFloorFor\(ref\)/, '被楼层过滤藏起来就先切层');
  assert.match(jump, /select\(ref\)/, '选中这个内容');
  assert.match(jump, /view3d\.fit\(ref\)/, '3D 相机自动聚焦');
  assert.match(CSS_SRC, /\.check-host \{/);
  assert.match(CSS_SRC, /\.dc-area\.collapsed > \.dc-children, \.dc-room\.collapsed > \.dc-children \{ display: none; \}/);
});

test('新增两类内容：交互物 interact / 光源 light 已注册（样式 + 中文名 + 不接逻辑）', () => {
  assert.equal(MARKER_KIND_LABEL.interact, '交互物');
  assert.equal(MARKER_KIND_LABEL.light, '光源');
  assert.ok(markerStyle('interact').color && markerStyle('interact').shape);
  assert.ok(markerStyle('light').color && markerStyle('light').shape);
  assert.notEqual(markerStyle('interact').color, markerStyle('light').color);
});

// ---------- 2026-12-18：完成度（未开始 / 等资源 / 进行中 / 已完成）+ 进行中备注 ----------

test('完成度：四档文案与缺省；模型带出每条内容的完成度与备注', () => {
  assert.deepEqual(DEV_CHECK_STATUSES.map((item) => item.label), ['未开始', '等资源', '进行中', '已完成']);
  assert.deepEqual(DEV_CHECK_STATUSES.map((item) => item.value), ['not_started', 'waiting', 'in_progress', 'done']);
  assert.equal(devCheckStatusOf({}), 'not_started', '缺省 = 未开始');
  assert.equal(devCheckStatusOf({ devStatus: 'bogus' }), 'not_started', '坏值按未开始显示');
  assert.equal(devCheckStatusLabel('in_progress'), '进行中');

  const doc = sampleDoc();
  doc.birdseye.markers[0].devStatus = 'waiting';
  doc.birdseye.markers[1].devStatus = 'in_progress';
  doc.birdseye.markers[1].devNote = '等美术出材质';
  doc.birdseye.markers[2].devStatus = 'done';
  const tree = buildDevCheckTree(buildModel(doc), labelOf);
  const byId = new Map(tree.areas.flatMap((area) => area.rooms.flatMap((room) => room.items)).map((item) => [item.id, item]));
  assert.equal(byId.get('M1').devStatus, 'waiting');
  assert.equal(byId.get('M2').devStatus, 'in_progress');
  assert.equal(byId.get('M2').devNote, '等美术出材质');
  assert.equal(byId.get('M3').devStatus, 'done');
  assert.equal(byId.get('M4').devStatus, 'not_started');
  assert.equal(byId.get('M4').devNote, '');
});

test('完成度读写：只收四档；未开始删字段；备注空则删；切走完成度时备注保留', () => {
  const doc = sampleDoc();
  const marker = doc.birdseye.markers[0];
  assert.equal(setDevCheckStatus(doc, 'M1', 'nonsense').ok, false);
  assert.equal(setDevCheckStatus(doc, 'NOPE', 'done').ok, false);
  assert.equal('devStatus' in marker, false, '拒绝坏值时不写字段');
  for (const value of ['waiting', 'in_progress', 'done']) {
    assert.equal(setDevCheckStatus(doc, 'M1', value).ok, true);
    assert.equal(marker.devStatus, value);
  }
  assert.equal(setDevCheckStatus(doc, 'M1', 'not_started').ok, true);
  assert.equal('devStatus' in marker, false, '选未开始 = 不写字段（缺省）');

  assert.equal(setDevCheckNote(doc, 'M1', '还在做碰撞').value, '还在做碰撞');
  assert.equal(marker.devNote, '还在做碰撞');
  setDevCheckStatus(doc, 'M1', 'done');
  assert.equal(marker.devNote, '还在做碰撞', '切走完成度时备注保留（只是列表不显示）');
  assert.equal(setDevCheckNote(doc, 'M1', '   ').ok, true);
  assert.equal('devNote' in marker, false, '只有空白 = 删掉备注');
  assert.equal(setDevCheckNote(doc, 'NOPE', 'x').ok, false);
});

test('列表 HTML：每条内容一个完成度下拉（四选一）；只有进行中那条出备注输入框', () => {
  const doc = sampleDoc();
  doc.birdseye.markers[1].devStatus = 'in_progress';
  doc.birdseye.markers[1].devNote = '等「程序」<接入>';
  const html = devCheckHtml({ model: buildModel(doc), devCheckCollapsed: [], devCheckTab: 'content' });
  assert.equal((html.match(/data-action="devcheck-status"/g) || []).length, 5, '5 条内容都有完成度下拉');
  for (const [value, label] of [['not_started', '未开始'], ['waiting', '等资源'], ['in_progress', '进行中'], ['done', '已完成']]) {
    assert.equal((html.match(new RegExp(`<option value="${value}"[^>]*>${label}</option>`, 'g')) || []).length, 5, label);
  }
  assert.match(html, /data-dc-item="M1" data-dc-status="not_started"/);
  assert.match(html, /<option value="not_started" selected>未开始<\/option>/);
  assert.match(html, /data-dc-item="M2" data-dc-status="in_progress"/);
  assert.match(html, /<option value="in_progress" selected>进行中<\/option>/);
  assert.equal((html.match(/data-action="devcheck-note"/g) || []).length, 1, '只有进行中那一条有备注输入框');
  assert.match(html, /class="dc-item is-doing"[^>]*data-dc-item="M2"/);
  assert.match(html, /id="dc-note-M2"[^>]*data-id="M2" value="等「程序」&lt;接入&gt;"/);
  assert.match(html, /进行中备注/);
  // 切回别的完成度后：备注不再显示在列表里（数据里仍保留）
  doc.birdseye.markers[1].devStatus = 'done';
  const doneHtml = devCheckHtml({ model: buildModel(doc), devCheckCollapsed: [], devCheckTab: 'content' });
  assert.equal((doneHtml.match(/data-action="devcheck-note"/g) || []).length, 0);
  assert.doesNotMatch(doneHtml, /dc-note-M2/);
});

test('接线：完成度下拉 change → 写 doc / 重绘；备注 input 即时写、只拍一次撤销快照；重绘清输入态', () => {
  assert.match(MAIN_SRC, /import \{[\s\S]{0,200}setDevCheckStatus, setDevCheckNote[\s\S]{0,80}\} from '\.\.\/shared\/devcheck\.js';/);
  assert.match(MAIN_SRC, /let devNoteEditId = '';/);
  assert.match(MAIN_SRC, /function changeDevCheckStatus\(id, raw\)/);
  assert.match(MAIN_SRC, /function updateDevCheckNote\(el\)/);
  assert.match(MAIN_SRC, /setDevCheckStatus\(state\.doc, id, raw\)/);
  assert.match(MAIN_SRC, /setDevCheckNote\(state\.doc, id, el\.value\)/);
  assert.match(MAIN_SRC, /\$\('checkHost'\)\.addEventListener\('change',[\s\S]{0,400}data-action="devcheck-status"/);
  assert.match(MAIN_SRC, /\$\('checkHost'\)\.addEventListener\('input',[\s\S]{0,200}data-action="devcheck-note"/);
  const update = MAIN_SRC.slice(MAIN_SRC.indexOf('function updateDevCheckNote('), MAIN_SRC.indexOf('function conceptEditorOnCurrentFigure('));
  assert.match(update, /if \(devNoteEditId !== id\) \{\s*snapshot\(\);\s*devNoteEditId = id;/);
  assert.match(update, /inModel\.devNote = out\.value/);
  assert.match(MAIN_SRC, /devNoteEditId === \(note\.dataset\.id \|\| ''\)\) devNoteEditId = '';/);
  assert.match(MAIN_SRC, /function renderDevCheck\(\) \{[\s\S]{0,160}devNoteEditId = '';/);
  assert.match(CSS_SRC, /\.dc-status \{/);
  assert.match(CSS_SRC, /\.dc-note \{/);
  assert.match(CSS_SRC, /\.dc-note-input \{/);
  // 2026-12-24 排版整理：每条改成「左侧信息区 + 右侧操作列」两列栅格（操作列不换行）。
  assert.match(CSS_SRC, /\.dc-item \{[\s\S]{0,120}grid-template-columns: minmax\(0, 1fr\) auto;/);
});

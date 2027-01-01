// 阶段查看（2026-12-20 定稿《工作流与工具总图》5.5 / 5.6）：
// 唯一来源清单、五档状态、硬证据自动判定、灰字提示、按区展开、工程级状态、
// 以及工作台接线（子页、状态按钮、备注、重新读证据、IPC）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  STAGE_CHECKLIST, STAGE_CHECK_STATUSES, STAGE_CHECK_STATUS_VALUES,
  stageRecordOf, stageStoredStatusOf, setStageCheckStatus, setStageCheckNote,
  rollbackStageCheck, autoStatusOf, expandStageCheck, effectiveStageItem, summarizeStageCheck,
} from '../src/shared/stagecheck.js';
import { buildModel } from '../src/shared/model.js';
import { devCheckHtml } from '../src/renderer/panels.js';

const require = createRequire(import.meta.url);
const mainStage = require('../src/main/stagecheck.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.resolve(HERE, '..', rel), 'utf8');
const MAIN_SRC = read('src/renderer/main.js');
const PANELS_SRC = read('src/renderer/panels.js');
const PRELOAD_SRC = read('src/main/preload.js');
const PROCESS_SRC = read('src/main/main.js');
const CSS_SRC = read('src/renderer/style.css');

function sampleDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'SC1', name: '阶段查看测试', version: 1, conceptPlanEnabled: true },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96, walkSpeed: 600, jumpZ: 420, gravity: -1960, maxStep: 45, maxSlopeDeg: 44 },
    areas: [{ id: 'A1', name: '前院', kind: 'explore', aabb: [0, 10, 0, 10, 0, 4] }, { id: 'A2', name: '后院', kind: 'explore', aabb: [20, 30, 0, 10, 0, 4] }],
    scenes: [{ id: 'S1', name: '院落' }],
    flow: { nodes: [{ id: 'N1' }], edges: [{ from: 'N1', to: 'N1' }] },
    // 网状路线（阶段 13 准出用）：起点 N1 → 中段 N2 → 终点 N3；情绪词「紧张」「放松」各一处。
    routeNodes: [
      { id: 'N1', kind: 'main', name: '入口', pos: [5, 5], z: 0, start: true, end: false, emotion: [{ label: '紧张' }] },
      { id: 'N2', kind: 'main', name: '中段', pos: [10, 5], z: 0, start: false, end: false, emotion: [] },
      { id: 'N3', kind: 'main', name: '出口', pos: [15, 5], z: 0, start: false, end: true, emotion: [{ label: '放松' }] },
    ],
    routeEdges: [
      { id: 'E1', a: 'N1', b: 'N2', oneWay: false },
      { id: 'E2', a: 'N2', b: 'N3', oneWay: false },
    ],
    guides: [{ id: 'G1', pos: [1, 1, 0], category: 'guide', children: [{ pos: [1, 1, 0], role: 'attract', text: '看左边' }] }],
    encounters: [],
    birdseye: { shapes: [], tools: [], markers: [{ id: 'M1', kind: 'encounter', areaId: 'A1', pos: [2, 2, 0] }] },
  };
}

const baseEvidence = () => ({
  files: {
    design: true, envReport: true, mcpReport: true, rulerSpec: true, flowDrawio: true,
    // 路线图证据已退役（阶段 13 不再出 <编号>_路线图.drawio）。
    conceptDrawio: true, areaDrawio: ['A1'], versions: true,
  },
  reports: {
    rulerCheck: { ok: true, status: 'ok' }, whitebox: { status: 'passed', ok: true },
    smoke: { status: 'passed', ok: true }, geometry: { status: 'passed', ok: true }, diff: { differences: [] },
  },
  designText: '剧情背景：旧宅\n情绪核心：压迫\n',
});

test('唯一来源清单：18 组（开工五问 + 0–16），id 不重复，12 号按区展开', () => {
  assert.equal(STAGE_CHECKLIST.stages.length, 18);
  assert.equal(STAGE_CHECKLIST.stages[0].id, 'gate');
  assert.deepEqual(STAGE_CHECKLIST.stages.slice(1).map((s) => s.number), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const ids = new Set();
  let baseCount = 0;
  for (const stage of STAGE_CHECKLIST.stages) {
    for (const item of stage.items) {
      assert.ok(item.id && item.title && item.detail, `缺字段: ${stage.id}/${item.id}`);
      assert.ok(!ids.has(item.id), `重复 id: ${item.id}`);
      ids.add(item.id);
      baseCount += 1;
    }
  }
  assert.equal(baseCount, 47, '2026-12-20 O6 瘦身：90 → 46 条；2026-12-30 目标设计 +1 → 47 条');
  assert.equal(STAGE_CHECKLIST.stages.find((s) => s.id === 's12').perArea, true);
  assert.equal(STAGE_CHECKLIST.stages.find((s) => s.id === 's4').scope, 'project');
  assert.equal(STAGE_CHECKLIST.stages.find((s) => s.id === 's1').scope, 'project');
  const doc = sampleDoc();
  const all = expandStageCheck(doc);
  assert.equal(all.length, baseCount - 4 + 2 * 4, '两个区 × 12 号 4 条（替换未展开的 4 条）');
  assert.ok(all.some((it) => it.id === 'place@A1' && it.stageId === 's12' && it.areaId === 'A1'));
  assert.ok(all.some((it) => it.id === 'place@A2' && it.stageName === '逐区投放'));
  assert.equal(expandStageCheck({}).filter((it) => it.stageId === 's12').length, 0, '没区域时暂不展开');
});

test('五档状态：只收五档；未开始 = 删；备注空 = 删；重新点 = 清需重核', () => {
  assert.deepEqual(STAGE_CHECK_STATUSES.map((s) => s.value), ['not_started', 'in_progress', 'todo', 'done', 'na']);
  assert.deepEqual(STAGE_CHECK_STATUSES.map((s) => s.label), ['未开始', '进行中', '待补', '已完成', '不适用（豁免）']);
  const store = { items: {} };
  assert.equal(setStageCheckStatus(store, 's2-story', 'bogus').ok, false);
  assert.equal(stageStoredStatusOf(store, 's2-story'), 'not_started');
  assert.equal(setStageCheckStatus(store, 's2-story', 'todo').ok, true);
  assert.equal(store.items['s2-story'].status, 'todo');
  assert.equal(setStageCheckNote(store, 's2-story', '还没写剧情').ok, true);
  assert.equal(store.items['s2-story'].note, '还没写剧情');
  setStageCheckStatus(store, 's2-story', 'done');
  assert.equal(store.items['s2-story'].recheck, undefined, '点了状态 = 重新确认');
  assert.equal(setStageCheckNote(store, 's2-story', '  ').value, '');
  assert.equal('note' in store.items['s2-story'], false);
  setStageCheckStatus(store, 's2-story', 'not_started');
  assert.equal('s2-story' in store.items, false, '状态 + 备注都没了 → 整条记录删');
  assert.equal(setStageCheckStatus(store, 'x', 'na').ok, true);
  assert.equal(stageStoredStatusOf(store, 'x'), 'na');
  assert.equal(stageRecordOf({}, 'x'), null);
});

test('回改：只把传给它的条目退回进行中 + 需重核，别的已完成不动', () => {
  const store = { items: { a: { status: 'done' }, b: { status: 'done', note: '沿用自母版' }, c: { status: 'not_started' } } };
  const n = rollbackStageCheck(store, ['a', 'b']);
  assert.equal(n, 2);
  assert.deepEqual([store.items.a.status, store.items.a.recheck], ['in_progress', true]);
  assert.equal(store.items.b.note, '沿用自母版');
  assert.deepEqual([store.items.b.status, store.items.b.recheck], ['in_progress', true]);
  assert.equal(store.items.c.recheck, undefined, '没点名的没被殃及');
  setStageCheckStatus(store, 'a', 'done');
  assert.equal(store.items.a.recheck, undefined, '重新确认后清需重核');
});

test('自动判定：只认硬证据；证据缺就不亮；概念图关闭 → 不适用；未执行不算通过', () => {
  const doc = sampleDoc();
  const ev = baseEvidence();
  const all = expandStageCheck(doc);
  const byId = (id) => all.find((it) => it.id === id);
  const eff = (id, e = ev, d = doc) => effectiveStageItem(byId(id), d, e, { items: {} });

  assert.equal(eff('s0-skeleton').status, 'done');
  assert.equal(eff('s0-skeleton').source, 'auto');
  assert.equal(eff('s3-metrics').status, 'done');
  assert.equal(eff('s8-file').status, 'done');
  assert.equal(eff('s9-concepts').status, 'done');
  assert.equal(eff('place@A1').status, 'done');
  assert.equal(eff('plan@A1').status, 'done');
  assert.equal(eff('s13-guides').status, 'done');
  assert.equal(eff('s13-routes').status, 'done');
  assert.equal(eff('s16-versions').status, 'done');
  assert.equal(eff('s16-approved').status, 'not_started');

  const m = { ...doc, metrics: { ...doc.metrics } };
  delete m.metrics.maxSlopeDeg;
  assert.equal(eff('s3-metrics', ev, m).status, 'not_started', '缺字段不自动亮');

  const geo = baseEvidence();
  geo.reports.geometry = { status: 'unverified', ok: false };
  assert.equal(eff('s14-geometry', geo).status, 'not_started', '未执行不算通过');

  const conceptOff = { ...doc, meta: { ...doc.meta, conceptPlanEnabled: false } };
  const off = effectiveStageItem(byId('s9-concepts'), conceptOff, ev, { items: {} });
  assert.deepEqual([off.status, off.source], ['na', 'auto']);

  // 阶段 13 准出（网状路线）＝ 四条连通性 + 情绪词门槛；节点类型组合完全不限。
  const withGraph = (nodes, edges) => ({ ...doc, routeNodes: nodes, routeEdges: edges });
  const baseNodes = doc.routeNodes;
  const baseEdges = doc.routeEdges;
  const patchNode = (id, patch) => baseNodes.map((node) => (node.id === id ? { ...node, ...patch } : node));

  const noStart = withGraph(baseNodes.map((node) => ({ ...node, start: false })), baseEdges);
  assert.equal(eff('s13-routes', ev, noStart).status, 'not_started', '没有起点不亮');
  const noEnd = withGraph(baseNodes.map((node) => ({ ...node, end: false })), baseEdges);
  assert.equal(eff('s13-routes', ev, noEnd).status, 'not_started', '没有终点不亮');

  // 起点走不到任何终点（两段都改成单向且都朝中段汇入）
  const blocked = withGraph(baseNodes, [
    { id: 'E1', a: 'N1', b: 'N2', oneWay: true },
    { id: 'E2', a: 'N3', b: 'N2', oneWay: true },
  ]);
  assert.equal(eff('s13-routes', ev, blocked).status, 'not_started', '起点走不到终点不亮');

  // 孤立节点（多一个没连任何线段的节点）
  const isolated = withGraph(
    [...baseNodes, { id: 'N9', kind: 'capillary', pos: [20, 5], z: 0, emotion: [] }],
    baseEdges,
  );
  assert.equal(eff('s13-routes', ev, isolated).status, 'not_started', '孤立节点不亮');

  // 网状：多起点多终点 + 支线 / 毛细 / 特殊混连，类型组合不限，照样亮
  const mesh = withGraph(
    [
      ...baseNodes,
      { id: 'N4', kind: 'secondary', pos: [10, 10], z: 0, start: true, end: false, emotion: [] },
      { id: 'N5', kind: 'special', pos: [15, 10], z: 0, start: false, end: true, emotion: [] },
      { id: 'N6', kind: 'capillary', pos: [12, 8], z: 0, start: false, end: false, emotion: [] },
    ],
    [
      ...baseEdges,
      { id: 'E3', a: 'N4', b: 'N6', oneWay: false },
      { id: 'E4', a: 'N6', b: 'N5', oneWay: false },
      { id: 'E5', a: 'N2', b: 'N5', oneWay: true },
    ],
  );
  assert.equal(eff('s13-routes', ev, mesh).status, 'done', '网状（多起点多终点 + 各类节点）照样亮');

  // 情绪词门槛：必须同时有「紧张」或「压迫」之一 + 「放松」一处（按词判）
  const noTense = withGraph(patchNode('N1', { emotion: [] }), baseEdges);
  assert.equal(eff('s13-routes', ev, noTense).status, 'not_started', '缺紧张 / 压迫不亮');
  const noRelax = withGraph(patchNode('N3', { emotion: [] }), baseEdges);
  assert.equal(eff('s13-routes', ev, noRelax).status, 'not_started', '缺放松不亮');
  const pressureAndRelax = withGraph(patchNode('N1', { emotion: [{ label: '压迫' }] }), baseEdges);
  assert.equal(eff('s13-routes', ev, pressureAndRelax).status, 'done', '用「压迫」代替「紧张」也算');
});

test('提示：文档里搜到只算「疑似已写」，状态仍是未开始；手动优先于自动', () => {
  const doc = sampleDoc();
  const ev = baseEvidence();
  const item = expandStageCheck(doc).find((it) => it.id === 's2-story');
  const eff = effectiveStageItem(item, doc, ev, { items: {} });
  assert.equal(eff.status, 'not_started');
  assert.equal(eff.hint, '剧情背景');

  const store = { items: { 's2-story': { status: 'todo', note: '待你写' } } };
  const manual = effectiveStageItem(item, doc, ev, store);
  assert.equal(manual.status, 'todo');
  assert.equal(manual.source, 'manual');

  const noNote = { items: { 's2-story': { status: 'na' } } };
  const missing = effectiveStageItem(item, doc, ev, noNote);
  assert.equal(missing.status, 'na');
  assert.equal(missing.missingReason, true, '不适用没写原因 → 缺原因提醒');

  const overAuto = { items: { 's0-skeleton': { status: 'na', note: '沿用旧工程' } } };
  assert.equal(effectiveStageItem(expandStageCheck(doc).find((it) => it.id === 's0-skeleton'), doc, ev, overAuto).status, 'na');
});

test('HTML：阶段查看（第 1 个子页）+ 阶段分组 + 五档按钮 + 自动徽标 + 按区 + 提示 + 缺原因', () => {
  const doc = sampleDoc();
  doc.stageCheck = { items: { 's2-boss': { status: 'na' } } };
  const model = buildModel(doc);
  const evidence = baseEvidence();
  const html = devCheckHtml({
    model, doc, devCheckTab: 'stages',
    stageCheck: { evidence, projectState: { items: { 's1-env': { status: 'done' } } } },
  });
  assert.match(html, /data-action="devcheck-tab" data-tab="stages">阶段查看<\/button>/);
  assert.match(html, /data-action="devcheck-tab" data-tab="stages"[^>]*aria-selected="true"|aria-selected="true"\s+data-action="devcheck-tab" data-tab="stages"/);
  assert.match(html, /data-dc-tab="stages"/);
  assert.doesNotMatch(html, /class="dc-head"|class="dc-title"|class="dc-summary"/, '页头文字已移除，只留页签');
  assert.match(html, /data-sc-stage="s2"/);
  assert.match(html, /data-sc-id="s0-skeleton" data-sc-status="done" data-sc-source="auto"/);
  assert.match(html, /class="sc-badge auto">自动证据/);
  assert.match(html, /data-action="stage-status" data-id="s0-skeleton" data-status="na"/);
  assert.match(html, /data-sc-id="place@A1"/);
  assert.match(html, /A1 · 前院/);
  assert.match(html, /疑似已写（命中「剧情背景」）/);
  assert.match(html, /待补 \/ 不适用要写原因/);
  assert.match(html, /data-action="stage-refresh"/);
  assert.match(html, /data-action="stage-goto" data-goto="flow"/);
  const sum = summarizeStageCheck(expandStageCheck(doc), doc, evidence, (it) => (it.scope === 'project' ? { items: {} } : doc.stageCheck));
  assert.equal(sum.total, 47 - 4 + 2 * 4);
  assert.ok(sum.done > 0 && sum.auto > 0);
  assert.ok(sum.missingReason >= 1);
});

test('硬证据读取：报告 / 文件 / 版本 / 区域图 / 工程状态；写工程状态', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-stagecheck-'));
  try {
    fs.mkdirSync(path.join(dir, 'design'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'BuildWhiteboxTool', '标尺'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'BuildWhiteboxTool', 'versions'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'design', 'design.md'), '剧情背景：旧宅\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'design', 'L01_流程图.drawio'), '<mxfile/>', 'utf8');
    fs.writeFileSync(path.join(dir, 'design', 'L01_区域图_A1.drawio'), '<mxfile/>', 'utf8');
    fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', '环境报告.md'), '# 环境', 'utf8');
    fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'MCP报告.md'), '# MCP', 'utf8');
    fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', '标尺', '标尺_Ruler.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', '标尺', '标尺_校验报告.json'), JSON.stringify({ ok: true, status: 'ok' }), 'utf8');
    fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'L01_白盒报告.json'), JSON.stringify({ status: 'passed', ok: true }), 'utf8');
    fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'L01_冒烟报告.json'), JSON.stringify({ status: 'failed', ok: false }), 'utf8');
    fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'L01_几何校验报告.json'), JSON.stringify({ status: 'unverified', ok: false }), 'utf8');
    fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'versions', 'v1.json'), '{}', 'utf8');

    const ev = mainStage.buildEvidence(dir, path.join(dir, 'BuildWhiteboxTool', 'L01_Level.json'), 'L01');
    assert.equal(ev.files.design, true);
    assert.equal(ev.files.envReport, true);
    assert.equal(ev.files.flowDrawio, true);
    assert.equal(ev.files.conceptDrawio, false);
    assert.deepEqual(ev.files.areaDrawio, ['A1']);
    assert.equal(ev.files.versions, true);
    assert.equal(ev.reports.rulerCheck.ok, true);
    assert.equal(ev.reports.whitebox.status, 'passed');
    assert.equal(ev.reports.smoke.status, 'failed');
    assert.equal(ev.reports.geometry.status, 'unverified');
    assert.match(ev.designText, /剧情背景/);

    const wrote = mainStage.writeProjectState(dir, { items: { 's1-env': { status: 'done' } } });
    assert.equal(wrote.ok, true);
    const again = mainStage.buildEvidence(dir, '', 'L01');
    assert.equal(again.projectState.items['s1-env'].status, 'done');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('接线：子页 / 状态按钮 / 备注 / 重新读证据 / 跳转 / preload / IPC', () => {
  assert.match(MAIN_SRC, /import \{[\s\S]{0,120}expandStageCheck, setStageCheckStatus, setStageCheckNote/);
  assert.match(MAIN_SRC, /stageCheck: \{ evidence: null, projectState: \{ items: \{\} \}, loading: false, error: '', levelFile: '' \}/);
  assert.match(MAIN_SRC, /\['content', 'prototypes', 'stages', 'guides'\]\.includes\(wanted\)/);
  assert.match(MAIN_SRC, /if \(next === 'stages'\) loadStageEvidence\(\);/);
  assert.match(MAIN_SRC, /async function loadStageEvidence\(\)/);
  assert.match(MAIN_SRC, /function changeStageCheckStatus\(id, raw\)/);
  assert.match(MAIN_SRC, /function updateStageCheckNote\(el\)/);
  assert.match(MAIN_SRC, /data-action="stage-status"/);
  assert.match(MAIN_SRC, /data-action="stage-note"/);
  assert.match(MAIN_SRC, /data-action="stage-refresh"/);
  assert.match(MAIN_SRC, /stageCheck: state\.stageCheck/);
  assert.match(MAIN_SRC, /api\.stageCheckEvidence\(\{/);
  assert.match(MAIN_SRC, /api\.stageCheckWriteProject\(\{ projectDir: projectDirOf\(\), state: state\.stageCheck\.projectState \}\)/);
  assert.match(PANELS_SRC, /from '\.\.\/shared\/stagecheck\.js'/);
  assert.match(PANELS_SRC, /data-tab="stages">阶段查看<\/button>/);
  assert.match(PANELS_SRC, /function stageCheckBody\(ctx\)/);
  assert.match(PRELOAD_SRC, /stageCheckEvidence: \(payload\) => ipcRenderer\.invoke\('stagecheck:evidence', payload\)/);
  assert.match(PRELOAD_SRC, /stageCheckWriteProject: \(payload\) => ipcRenderer\.invoke\('stagecheck:write-project', payload\)/);
  assert.match(PROCESS_SRC, /require\('\.\/stagecheck'\)/);
  assert.match(PROCESS_SRC, /ipcMain\.handle\('stagecheck:evidence'/);
  assert.match(PROCESS_SRC, /ipcMain\.handle\('stagecheck:write-project'/);
  assert.match(CSS_SRC, /\.sc-status-btn\.on/);
  assert.match(CSS_SRC, /\.sc-badge\.recheck/);
});

test('回改：开发项检查里按怪物设计加怪物、删怪物；六档只读 + 未关联标红；改完把相关条目退回需重核', () => {
  const doc = sampleDoc();
  doc.monsterDesigns = [{ name: '哥布林', tier: 'normal', attackType: 'melee' }];
  doc.birdseye.markers[0].tier = 'normal';
  doc.birdseye.markers[0].count = 2;
  const html = devCheckHtml({ model: buildModel(doc), doc, devCheckTab: 'content', devCheckCollapsed: [] });
  assert.match(html, /data-action="dc-add-encounter"/);
  assert.match(html, /data-dc-add="area"/);
  assert.match(html, /data-dc-add="design"/);
  assert.doesNotMatch(html, /data-dc-add="tier"/, '新建不再选档位');
  assert.doesNotMatch(html, /data-dc-add="name"/);
  assert.match(html, /data-action="dc-goto-design"/);
  assert.match(html, /<option value="哥布林">/);
  assert.doesNotMatch(html, /data-dc-add="count"/);
  assert.doesNotMatch(html, /data-action="dc-encounter-count"/);
  // 六档投放点：档位只读展示（不再出档位下拉）；未关联标红
  assert.doesNotMatch(html, /data-action="dc-encounter-tier" data-id="M1"/);
  assert.match(html, /class="dc-inline dc-ro">类型 <b class="dc-tier-ro">普通<\/b>/);
  assert.match(html, /class="dc-item dc-unlinked"/);
  assert.match(html, /<span class="dc-unlinked-badge" data-dc-unlinked="1">未关联<\/span>/);
  assert.match(html, /data-action="dc-delete-encounter" data-id="M1"/);
  assert.match(MAIN_SRC, /function stageRecheckForChange\(kind, areaId\)/);
  assert.match(MAIN_SRC, /function addEncounterFromCheck\(\)/);
  assert.match(MAIN_SRC, /function deleteEncounterFromCheck\(id\)/);
  assert.match(MAIN_SRC, /function changeEncounterFieldFromCheck\(el, field\)/);
  assert.match(MAIN_SRC, /data-action="dc-add-encounter"/);
  assert.match(MAIN_SRC, /data-action="dc-delete-encounter"/);
  assert.doesNotMatch(MAIN_SRC, /data-action="dc-encounter-count"/);
  assert.match(MAIN_SRC, /data-action="dc-encounter-tier"/, '触发召唤点仍可切回六档');
  assert.match(MAIN_SRC, /createMarkerAt\(state\.doc, \{ kind: 'encounter'/);
  assert.doesNotMatch(MAIN_SRC, /setMarkerField\(state\.doc, out\.id, 'tier', tier\)/, '新建投放点不再传 tier');
  assert.match(MAIN_SRC, /linkMarkerToDesign\(state\.doc, out\.id, designName\)/);
  assert.match(MAIN_SRC, /stageRecheckForChange\('encounter', areaId\)/);
  assert.match(MAIN_SRC, /stageRecheckForChange\('prototype'\)/);
  assert.match(MAIN_SRC, /rollbackStageCheck\(state\.doc\.stageCheck, \[item\.id\]\)/);
});

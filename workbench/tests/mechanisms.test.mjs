// 机关线（2026-12-20 定稿）：设计卡 7 项、落点初始状态/参数/控制、状态与阶段查看自动项。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  addProtoNeed, updateProtoNeed, addProtoPlacement, updateProtoPlacement,
  mechanismDesignProblems, mechanismPlacementProblems, mechanismStatusOf, mechanismSummary,
  mechanismStates, mechanismParamSpecs, defaultInitialState, defaultMechanismParams, protoBlock,
} from '../src/shared/prototypes.js';
import { expandStageCheck, effectiveStageItem, autoStatusOf } from '../src/shared/stagecheck.js';
import { buildModel } from '../src/shared/model.js';
import { devCheckHtml } from '../src/renderer/panels.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const mainSrc = fs.readFileSync(path.join(ROOT, 'workbench/src/renderer/main.js'), 'utf8');
const uiSrc = fs.readFileSync(path.join(ROOT, 'workbench/src/renderer/prototype-ui.js'), 'utf8');
const panelsSrc = fs.readFileSync(path.join(ROOT, 'workbench/src/renderer/panels.js'), 'utf8');

const COPY = {
  id: 'PC001', kind: 'basic', name: '大厅升降台', modified: false,
  local: {
    name: '大厅升降台', kind: 'basic', actorClass: '/Game/WB/BP_Lift.BP_Lift_C',
    states: [{ value: 'top', label: '顶部' }, { value: 'bottom', label: '底部' }], defaultState: 'top',
    paramSpecs: [
      { key: 'travel', name: '行程', unit: 'm', default: 3, min: 1, max: 10 },
      { key: 'speed', name: '速度', unit: 'm/s', default: 2, min: 0.5, max: 5 },
    ],
  },
};

function filledDesign() {
  return {
    areaId: 'A1', purpose: '把玩家送到二层', discover: '看到平台', trigger: '站上去按开关',
    feedback: '升到二层', failure: '掉回一层可重来', depends: [], acceptance: '按一下能升到二层',
  };
}

test('机关设计卡 7 项必填；角色能力不吃这一套', () => {
  const doc = {};
  const basic = addProtoNeed(doc, { kind: 'basic', name: '大厅升降台' });
  assert.equal(mechanismDesignProblems(basic.need).length, 7);
  updateProtoNeed(doc, basic.need.id, { design: filledDesign() });
  assert.deepEqual(mechanismDesignProblems(protoBlock(doc).needs[0]), []);
  const d = protoBlock(doc).needs[0].design;
  d.failure = '';
  assert.deepEqual(mechanismDesignProblems(protoBlock(doc).needs[0]), ['failure']);
  const abil = addProtoNeed(doc, { kind: 'ability', name: '二段跳' });
  assert.deepEqual(mechanismDesignProblems(abil.need), [], '能力不在这条线里');
});

test('落点：初始状态必选、参数逐处可不同且在范围内、控制只连别的落点', () => {
  const doc = {};
  const need = addProtoNeed(doc, { kind: 'basic', name: '大厅升降台' }).need;
  updateProtoNeed(doc, need.id, { copyId: 'PC001', design: filledDesign() });
  assert.equal(mechanismStates(COPY)[0].value, 'top');
  assert.equal(defaultInitialState(COPY), 'top');
  assert.deepEqual(defaultMechanismParams(COPY), { travel: 3, speed: 2 });
  assert.equal(mechanismParamSpecs(COPY).length, 2);

  const missing = addProtoPlacement(doc, { copyId: 'PC001', needId: need.id, copy: COPY, pos: [0, 0, 0] });
  assert.equal(missing.ok, false, '不选初始状态不让保存');
  const p1 = addProtoPlacement(doc, { copyId: 'PC001', needId: need.id, copy: COPY, pos: [0, 0, 0], yaw: 0, initialState: 'top', params: { travel: 3 } });
  assert.equal(p1.ok, true);
  assert.equal(p1.placement.initialState, 'top');
  const p2 = addProtoPlacement(doc, { copyId: 'PC001', needId: need.id, copy: COPY, pos: [5, 0, 0], yaw: 90, initialState: 'bottom', params: { travel: 6 } });
  assert.equal(p2.ok, true);
  assert.equal(p2.placement.params.travel, 6, '每处可以不同');
  assert.ok(mechanismPlacementProblems(p2.placement, COPY).length === 0);
  assert.ok(mechanismPlacementProblems({ ...p2.placement, params: { travel: 99 } }, COPY).some((x) => x.includes('上限')));
  assert.ok(mechanismPlacementProblems({ ...p2.placement, params: { fly: 1 } }, COPY).some((x) => x.includes('没有可调参数')));
  assert.ok(mechanismPlacementProblems({ ...p2.placement, initialState: 'middle' }, COPY).length > 0);
  assert.equal(updateProtoPlacement(doc, p1.placement.id, { controls: [p2.placement.id, p1.placement.id] }).placement.controls.join(','), p2.placement.id, '不能控制自己');
  assert.deepEqual(missing.reason, '先给这一处选初始状态');
});

test('落点状态：已落位 → 已进关卡 → 你实测通过；卡上汇总', () => {
  const doc = {};
  const need = addProtoNeed(doc, { kind: 'basic', name: '大厅升降台' }).need;
  updateProtoNeed(doc, need.id, { copyId: 'PC001', design: filledDesign() });
  const p = addProtoPlacement(doc, { copyId: 'PC001', needId: need.id, copy: COPY, pos: [0, 0, 0], initialState: 'top' }).placement;
  assert.equal(mechanismStatusOf(p).label, '已落位');
  const report = { placements: [{ id: p.id, ok: true, issues: [] }] };
  assert.equal(mechanismStatusOf(p, report).label, '已进关卡');
  updateProtoPlacement(doc, p.id, { tested: true });
  assert.equal(mechanismStatusOf(protoBlock(doc).placements[0], report).label, '你实测通过');
  assert.deepEqual(mechanismSummary(doc, report), { total: 1, tested: 1, inLevel: 0, placed: 0 });
});

test('阶段查看：机关设计齐 → 自动亮；机关核对报告通过 → 自动亮', () => {
  const doc = { meta: { levelId: 'T01' }, areas: [{ id: 'A1', name: '门厅' }], prototypes: { needs: [], placements: [] } };
  const item = (list, id) => list.find((x) => x.id === id);
  let all = expandStageCheck(doc);
  assert.equal(autoStatusOf(item(all, 's5-mechanisms'), doc, {}), null, '没机关不自动亮');
  const need = addProtoNeed(doc, { kind: 'basic', name: '大厅升降台' }).need;
  updateProtoNeed(doc, need.id, { copyId: 'PC001', design: filledDesign() });
  all = expandStageCheck(doc);
  assert.equal(autoStatusOf(item(all, 's5-mechanisms'), doc, {}).status, 'done');
  assert.equal(autoStatusOf(item(all, 'mechanisms@A1'), doc, {}), null, '还没落位');
  const p = addProtoPlacement(doc, { copyId: 'PC001', needId: need.id, copy: COPY, pos: [0, 0, 0], initialState: 'top' }).placement;
  all = expandStageCheck(doc);
  assert.equal(autoStatusOf(item(all, 'mechanisms@A1'), doc, {}).status, 'done');
  const ev = { reports: { mechanismCheck: { status: 'passed', ok: true } } };
  assert.equal(autoStatusOf(item(all, 's14-mechanisms'), doc, ev).status, 'done');
  assert.equal(autoStatusOf(item(all, 's14-mechanisms'), doc, { reports: { mechanismCheck: { status: 'failed', ok: false } } }), null);
});

test('接线：加入本关、白盒机关类、画布点击落位、控制箭头、实测按钮都在', () => {
  assert.match(uiSrc, /data-proto-action="join-level"/);
  assert.match(uiSrc, /join-level/);
  assert.match(uiSrc, /import\s*\{[^}]*\bjoinProtoNeedPlan\b[^}]*\}\s*from\s*'\.\.\/shared\/prototypes\.js';/,
    '加入本关用共享的自动登记原型需求逻辑');
  const joinAt = uiSrc.indexOf("if (act === 'join-level') {");
  const useAt = uiSrc.indexOf("if (act === 'use-copy') {");
  assert.ok(joinAt >= 0 && useAt > joinAt);
  const joinBranch = uiSrc.slice(joinAt, useAt);
  assert.doesNotMatch(joinBranch, /立一张机关设计卡/, '2026-12-29 起不再拦用户先去手动建卡');
  assert.match(joinBranch, /joinProtoNeedPlan/);
  assert.match(joinBranch, /addProtoNeed\(d, \{ kind: entry\.kind, name: plan\.name, copyId \}\)/);
  assert.match(uiSrc, /data-proto-initial/);
  assert.match(uiSrc, /data-proto-action="toggle-tested"/);
  assert.match(uiSrc, /data-proto-action="focus-placement"/);
  assert.match(panelsSrc, /data-tool="mech:/);
  assert.match(mainSrc, /function createMechanismFromCanvas/);
  assert.match(mainSrc, /startsWith\('mech:'\)/);
  assert.match(mainSrc, /type: 'proto'/);
  assert.match(mainSrc, /wantedMech/);
});

test('原型库：查看模型 / 领到本工程不重画列表；updateProtoNeed 有引入，加入本关后主界面立刻刷新', () => {
  assert.match(uiSrc, /import\s*\{[^}]*\bupdateProtoNeed\b[^}]*\}\s*from\s*'\.\.\/shared\/prototypes\.js';/,
    '加入本关用的 updateProtoNeed 必须从共享模块引入');
  const selectAt = uiSrc.indexOf("if (act === 'select') {");
  const approveAt = uiSrc.indexOf("if (act === 'approve') {");
  assert.ok(selectAt >= 0 && approveAt > selectAt);
  const selectBranch = uiSrc.slice(selectAt, approveAt);
  assert.doesNotMatch(selectBranch, /\brender\s*\(/, '查看模型只更新预览与高亮，不重画列表');
  assert.match(selectBranch, /showSelectedPreview\(\)/);
  const importAt = uiSrc.indexOf("if (act === 'import-copy') {");
  const joinAt = uiSrc.indexOf("if (act === 'join-level') {");
  assert.ok(importAt >= 0 && joinAt > importAt);
  const importBranch = uiSrc.slice(importAt, joinAt);
  assert.doesNotMatch(importBranch, /\brender\s*\(/, '领到本工程不改写母版列表 DOM');
  assert.match(importBranch, /applyImportedCopy\(\)/);
  assert.match(uiSrc, /const keepList = oldList \? oldList\.scrollTop : 0;/, '整页重画时也要记住列表滚动位置');
  assert.match(uiSrc, /data-proto-copies/, '领取后只补本工程副本区');
  const commitAt = mainSrc.indexOf('function commitPrototypeDocEdit(run) {');
  const addAt = mainSrc.indexOf('function addProtoNeedFromCheck(');
  assert.ok(commitAt >= 0 && addAt > commitAt);
  const commit = mainSrc.slice(commitAt, addAt);
  assert.match(commit, /renderAll\(\)/, '加入本关后白盒左栏机关列表要立刻重画');
});

test('原型库：点卡片等于查看模型；领到工程 / 加入本关也选中该模型；按钮右下；摆放表单按需出现', () => {
  assert.match(uiSrc, /function selectCard\(card\)/);
  assert.match(uiSrc, /if \(!btn\) \{\s*const card = e\.target\.closest\('\.proto-card'\);\s*if \(card\) selectCard\(card\);/,
    '点卡片空白等于点查看模型');
  const importAt = uiSrc.indexOf("if (act === 'import-copy') {");
  const joinAt = uiSrc.indexOf("if (act === 'join-level') {");
  const useAt = uiSrc.indexOf("if (act === 'use-copy') {");
  assert.ok(importAt >= 0 && joinAt > importAt && useAt > joinAt);
  const importBranch = uiSrc.slice(importAt, joinAt);
  assert.match(importBranch, /selectCard\(btn\.closest\('\.proto-card'\)\)/, '领到本工程也要选中这张卡片的模型');
  const joinBranch = uiSrc.slice(joinAt, useAt);
  assert.match(joinBranch, /selectCard\(btn\.closest\('\.proto-card'\)\)/, '加入本关也要选中这张卡片的模型');
  assert.match(uiSrc, /if \(!doc \|\| !placingCopyId\) return '';/, '摆放表单不常态显示');
  assert.match(uiSrc, /placingCopyId = selectedCopyId;/, '只有点「用它摆放 / 关联需求」才打开摆放表单');
  assert.match(uiSrc, /placingCopyId = '';\s*\n\s*if \(key\) previewKey = key;/, '重新打开原型库时收起点摆放表单');
  const css = fs.readFileSync(path.join(ROOT, 'workbench/src/renderer/style.css'), 'utf8');
  assert.match(css, /\.proto-actions \{[^}]*justify-content:\s*flex-end/, '卡片操作按钮靠右下');
  assert.match(css, /\.proto-card \{[^}]*cursor:\s*pointer/, '卡片可点');
});

test('阶段 12 逐区投放页：每处机关的初始状态/参数/位置/控制/实测都在这里可改', () => {
  const doc = { schema: 'level-whitebox/1', meta: { levelId: 'T1' }, areas: [{ id: 'A1', name: '门厅' }],
    birdseye: { shapes: [], tools: [], markers: [] }, prototypes: { needs: [], placements: [] } };
  const need = addProtoNeed(doc, { kind: 'basic', name: '大厅升降台' }).need;
  updateProtoNeed(doc, need.id, { copyId: 'PC001', design: filledDesign() });
  addProtoPlacement(doc, { copyId: 'PC001', needId: need.id, copy: COPY, pos: [1, 2, 0], yaw: 0, initialState: 'top', params: { travel: 3 } });
  addProtoPlacement(doc, { copyId: 'PC001', needId: need.id, copy: COPY, pos: [4, 2, 0], yaw: 0, initialState: 'bottom', params: { travel: 6 } });
  const model = buildModel(doc);
  const html = devCheckHtml({ doc, model, devCheckTab: 'content', protoState: { copies: [COPY] } });
  assert.match(html, /机关投放（逐区/);
  assert.match(html, /data-action="mech-initial" data-id="PP01"/);
  assert.match(html, /data-action="mech-param" data-id="PP01" data-key="travel"/);
  assert.match(html, /data-action="mech-pos" data-id="PP01" data-axis="0"/);
  assert.match(html, /data-action="mech-control"/);
  assert.match(html, /data-action="mech-tested" data-id="PP01"/);
  assert.match(html, /初始在|顶部|底部/);
});

test('白盒画布：机关落点可点选可拖动（2D 有 data-ref，2D/3D 有 proto 拖动分支）', () => {
  const v2 = fs.readFileSync(path.join(ROOT, 'workbench/src/renderer/view2d.js'), 'utf8');
  const v3 = fs.readFileSync(path.join(ROOT, 'workbench/src/renderer/view3d.js'), 'utf8');
  assert.match(v2, /data-ref="proto:\$\{esc\(p\.id\)\}"/);
  assert.match(v2, /hit\.type === 'proto' && !hit\.handle/);
  assert.match(v3, /node\.userData\.ref = \{ type: 'proto', id: placement\.id \}/);
  assert.match(mainSrc, /ref\.type === 'proto'\) \{\s*\n\s*\/\/ 机关落点 2D 拖拽/);
  assert.match(mainSrc, /if \(ref\.type === 'proto'\) \{\s*\n\s*const p = protoBlock\(state\.doc\)\.placements/);
});

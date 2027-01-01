// 阶段 5 可选：开关在 level.json 的 meta.conceptPlanEnabled，页签 / 命令面板 / 菜单跟它走。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  WORKSPACE_TABS, CONCEPT_PLAN_META_KEY,
  conceptPlanEnabled, visibleWorkspaceTabs, workspaceTabVisible,
} from '../src/renderer/stages.js';
import { paletteItems } from '../src/renderer/palette.js';
import { buildModel } from '../src/shared/model.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const model = buildModel(doc);
const noConcept = { ...doc, meta: { ...doc.meta, conceptPlanEnabled: false } };

const RENDERER = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
const PRELOAD = readFileSync(new URL('../src/main/preload.js', import.meta.url), 'utf8');

test('开关字段：缺字段 / 坏值按启用，只有显式 false 才算关闭', () => {
  assert.equal(CONCEPT_PLAN_META_KEY, 'conceptPlanEnabled');
  assert.equal(conceptPlanEnabled(null), true);
  assert.equal(conceptPlanEnabled({}), true);
  assert.equal(conceptPlanEnabled({ meta: {} }), true, '旧文件没有这个字段 = 启用，不迁移');
  assert.equal(conceptPlanEnabled({ meta: { conceptPlanEnabled: true } }), true);
  assert.equal(conceptPlanEnabled({ meta: { conceptPlanEnabled: false } }), false);
  assert.equal(conceptPlanEnabled({ meta: { conceptPlanEnabled: 'false' } }), true, '只认布尔 false');
  assert.equal(conceptPlanEnabled([]), true);
});

test('页签表：默认五个（含开发项检查）；关掉阶段 5 只剩四个，表本身不删', () => {
  assert.equal(WORKSPACE_TABS.length, 5, 'WORKSPACE_TABS 是数据表，关的是显示');
  assert.equal(visibleWorkspaceTabs(null).length, 5, '没打开关卡按启用，空态仍五个');
  assert.equal(visibleWorkspaceTabs(doc).length, 5);
  assert.deepEqual(
    visibleWorkspaceTabs(noConcept).map((tab) => tab.id),
    ['doc', 'flow', 'whitebox', 'check'],
  );
  assert.equal(workspaceTabVisible('concept', noConcept), false);
  assert.equal(workspaceTabVisible('flow', noConcept), true);
  assert.equal(workspaceTabVisible('concept', doc), true);
  assert.equal(workspaceTabVisible('check', noConcept), true);
});

test('命令面板：关掉阶段 5 时不列该阶段，默认仍是四项', () => {
  const all = paletteItems({ model });
  assert.deepEqual(
    all.filter((item) => item.kind === 'stage').map((item) => item.value),
    ['4', '5', '6', '13'],
  );
  const cut = paletteItems({ model, doc: noConcept });
  assert.deepEqual(
    cut.filter((item) => item.kind === 'stage').map((item) => item.value),
    ['4', '5', '13'],
  );
});

test('渲染层：页签按开关显隐，落在隐藏页签上退回避默认页签', () => {
  assert.match(RENDERER, /function conceptPlanOn\(\)/);
  assert.match(RENDERER, /workspaceTabVisible\(tab\.id, state\.doc\)/, '显隐用同一份判断');
  assert.match(RENDERER, /btn\.classList\.toggle\('hidden', !shown\)/, '顶栏按钮按它藏');
  assert.match(RENDERER, /const hiddenConcept = state\.stage === '6' && !conceptPlanOn\(\)/,
    '恢复会话 / 换关卡时不能停在关掉的页签');
  assert.match(RENDERER, /const tab = wanted && workspaceTabVisible\(wanted\.id, state\.doc\)/,
    'setStage 兜底回默认页签');
  assert.match(RENDERER, /if \(!tab \|\| !workspaceTabVisible\(tab\.id, state\.doc\)\) return;/,
    'setMode 不落到关掉的页签');
});

test('渲染层：设置切换写回 level.json（版本 +1、乐观锁）并同步菜单', () => {
  assert.match(RENDERER, /async function setConceptPlan\(enabled\)/);
  assert.match(RENDERER, /state\.doc\.meta = \{ \.\.\.\(state\.doc\.meta \|\| \{\}\), \[CONCEPT_PLAN_META_KEY\]: want \}/);
  assert.match(RENDERER, /const ok = await save\(\);/);
  assert.match(RENDERER, /channel === 'menu:set-concept-plan'/);
  assert.match(RENDERER, /api\.syncMenu\(\{[\s\S]{0,200}?conceptPlan: conceptPlanOn\(\)[\s\S]{0,120}?theme: normalizeTheme\(state\.theme\)/);
  assert.match(RENDERER, /已启用概括鸟瞰图/);
  assert.match(RENDERER, /已关闭概括鸟瞰图/);
});

test('主进程菜单：「设置」排在「文件」后面，勾选项就是阶段 5 启停', () => {
  const fileAt = MAIN.indexOf("label: '文件'");
  const settingsAt = MAIN.indexOf("label: '设置'");
  assert.ok(fileAt >= 0 && settingsAt > fileAt, '「设置」在「文件」右侧');
  assert.match(MAIN, /id: 'concept-plan'/);
  assert.match(MAIN, /label: '概括鸟瞰图'/);
  assert.match(MAIN, /type: 'checkbox'/);
  assert.match(MAIN, /const menuState = \{ conceptPlan: true, levelOpen: false, theme: 'dark' \}/);
  assert.match(MAIN, /checked: menuState\.conceptPlan/);
  assert.match(MAIN, /enabled: menuState\.levelOpen/, '没打开关卡时置灰');
  assert.match(MAIN, /menu:set-concept-plan/);
  assert.match(MAIN, /ipcMain\.handle\('menu:sync'[\s\S]*?menuState\.conceptPlan = data\.conceptPlan !== false[\s\S]*?buildMenu\(\);/,
    '同步后重建菜单，Windows 上勾选态才重画');
  assert.match(PRELOAD, /syncMenu: \(payload\) => ipcRenderer\.invoke\('menu:sync', payload\)/);
  assert.match(PRELOAD, /\['menu:set-concept-plan', 'arg'\]/, '菜单点一下要能回到渲染层');
});

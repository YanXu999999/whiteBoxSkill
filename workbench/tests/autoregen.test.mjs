// 自动出图：保存成功后按数据变化重出受影响的图（2026-12-20，B1 自动版）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/renderer/main.js');
const PRELOAD = read('../src/main/preload.js');

test('自动出图接线：保存后按变化重出仍保留；流程图不再走这条路', () => {
  assert.match(MAIN, /function diagramChangeSet\(before, after\)/);
  assert.match(MAIN, /async function autoRegenerateViews\(before, after\)/);
  assert.match(MAIN, /const beforeDoc = state\.doc;/);
  assert.match(MAIN, /void autoRegenerateViews\(beforeDoc, state\.doc\);/);
  assert.match(MAIN, /api\.docsGenerate\(\{/);
  assert.match(PRELOAD, /docsGenerate: \(payload\) => ipcRenderer\.invoke\('docs:generate', payload\)/);
});

test('自动出图判定：只有 concepts / area 两类；路线图已整体退役；flow 绝不自动重出', () => {
  for (const view of ['concept', 'area']) {
    assert.match(MAIN, new RegExp(`view: '${view}'`), '缺少视图 ' + view);
  }
  const slice = MAIN.slice(MAIN.indexOf('function diagramChangeSet'), MAIN.indexOf('async function autoRegenerateViews'));
  // 阶段 13 不再出 <编号>_路线图.drawio：路线改成网状图后没有任何图要自动重出。
  assert.doesNotMatch(slice, /view: 'route'/, '路线图已退役，不该再自动重出');
  assert.doesNotMatch(slice, /prev\.routes/, '路线变化不再进 autoRegenerateViews');
  assert.doesNotMatch(slice, /view: 'flow'/, '流程图不能自动重出（会盖手改）');
  assert.doesNotMatch(slice, /prev\.flow/, '流程图变化不能进 autoRegenerateViews');
  for (const key of ['areas', 'scenes', 'topology']) {
    assert.match(MAIN, new RegExp(`prev\\.${key}`), '缺少变化判定 ' + key);
  }
  assert.match(MAIN, /sections: \(Array\.isArray\(d\.sections\)/, '区域图变化判定要覆盖 sections');
  assert.match(MAIN, /conceptPlanEnabled === false/);
  assert.match(MAIN, /areaDiagramSlice\(prev, area\.id\)/);
  assert.match(MAIN, /areaId: String\(area\.id\)/);
  assert.match(MAIN, /if \(!views\.length\) return;/);
});

test('自动出图结果：成功与失败都有提示，不静默', () => {
  assert.match(MAIN, /已自动重出 \$\{ok\} 张图/);
  assert.match(MAIN, /张图没重出/);
});

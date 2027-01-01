// 删除级联 + Ctrl+A 的接线契约：界面文案 / 桥消息 / 备份入口不能被改没了。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

const main = read('src/renderer/main.js');
const bridge = read('src/main/drawio-bridge.js');
const view = read('src/renderer/drawioview.js');
const project = read('src/main/project.js');
const preload = read('src/main/preload.js');
const electronMain = read('src/main/main.js');

test('Ctrl+A 只作用于中间操作区：文档正文 / 当前 drawio 图元 / 白盒拦下', () => {
  assert.match(main, /function selectAllInWorkspace\(\)/);
  assert.match(main, /range\.selectNodeContents\(main\)/, '内容设计选正文');
  assert.match(main, /typeof view\.selectAll === 'function'/, '图页签交给编辑器');
  assert.match(main, /已全选 \$\{ids\.length\} 件/);
  assert.match(main, /setSelectionSet\(refsOfShapes\(ids\)\)/, '白盒 Ctrl+A 走多选集合');
  // 键盘处理里 Ctrl+A 先 preventDefault，且输入框里不拦（typing 分支在前）
  const keyBlock = main.slice(main.indexOf('window.addEventListener(\'keydown\''), main.indexOf('window.addEventListener(\'resize\''));
  assert.match(keyBlock, /key === 'a'/);
  assert.match(keyBlock, /selectAllInWorkspace\(\)/);
  assert.ok(keyBlock.indexOf("if (typing) return;") < keyBlock.indexOf("key === 'a'"), 'typing 要先放行');
});

test('drawio 编辑器：全选 / 删组件 / 删层 / 孤儿审计的消息都在', () => {
  assert.match(view, /selectAll\(\)/);
  assert.match(view, /lw: 'select-all'/);
  assert.match(view, /orphanComponents\(/);
  assert.match(view, /lw: 'component:orphans'/);
  assert.match(view, /removeComponents\(/);
  assert.match(view, /lw: 'component:remove'/);
  assert.match(view, /removeLayers\(/);
  assert.match(view, /lw: 'layers:remove'/);
  assert.match(bridge, /data\.lw === 'select-all'/);
  assert.match(bridge, /function selectAllContent/);
  assert.match(bridge, /data\.lw === 'component:orphans'/);
  assert.match(bridge, /data\.lw === 'component:remove'/);
  assert.match(bridge, /data\.lw === 'layers:remove'/);
  assert.match(bridge, /deletable=0\|pointerEvents=0/, '全选要跳过背景 / 图例');
  assert.match(bridge, /count: model\.getChildCount\(cell\)/, '图层带内容数，宿主才能判断空层');
});

test('流程图删节点后清孤儿组件 / 空层，并按旧区间带找白盒楼层', () => {
  assert.match(main, /async function cleanupConceptAfterFlow\(removedIds, oldBands\)/);
  assert.match(main, /await view\.orphanComponents\(\)/);
  assert.match(main, /oldBandNames\.has\(layer\.name\)/, '老工程只清旧带名，不按层名乱删白盒');
  assert.match(main, /const banded = \(state\.model && state\.model\.levels/, '楼层带口径要单独判');
  assert.match(main, /!floorOfLayerName\(layer\.name\)/, '带口径下只清 NF 层，自定义层名不动');
  assert.match(main, /floorsForLayers\(staleNames, oldBands\)/, '按 reload 前的区间带映射');
  assert.match(main, /await view\.removeComponents\(orphanIds\)/);
  assert.match(main, /await view\.removeLayers\(staleNames\)/);
  assert.match(main, /await saveConceptEditorXml\('概括图清理'\)/);
  // import_flow 之前抓旧区间带（写盘前 state.doc 还是磁盘上那份，不受实时节点影响）
  const importFn = main.slice(main.indexOf('async function importFlowFromDrawio'), main.indexOf('async function importConceptGeometry'));
  assert.ok(importFn.indexOf('bandsOfDoc(state.doc)') < importFn.indexOf('await api.flowImport('), 'oldBands 取磁盘上的旧流程、在写盘前抓');
  assert.match(importFn, /cleanupConceptAfterFlow\(rep\.removedNodeIds \|\| \[\], oldBands\)/);
  assert.match(importFn, /await pruneOutOfBand\(\)/, '区间变了要顺手删带外数据');
  assert.match(importFn, /diffBands\(oldBands, bandsOfDoc\(state\.doc\)\)/, '新增楼层按区间范围判断并写进保存提示');
  const cleanupFn = main.slice(main.indexOf('async function cleanupConceptAfterFlow'), main.indexOf('async function cascadeConceptLayerDeletes'));
  assert.match(cleanupFn, /planRemovedBandsRemoval\(state\.doc, oldBands, afterBands\)/, '白盒删数据按区间带是否真的消失算，不按会改名的层号');
  assert.doesNotMatch(cleanupFn, /planFloorRemoval\(state\.doc, state\.model\.levels, mapped\.floors\)/, '旧层号映射不能拿去删白盒');
});

test('概括图删层后按保存前后的图层 id 找删除，弹窗确认后备份再删白盒', () => {
  assert.match(main, /const beforeLayers = isConcept/);
  assert.match(main, /await ensureConceptOverlay\(true\)/);
  assert.match(main, /await cascadeConceptLayerDeletes\(beforeLayers\)/);
  assert.match(main, /async function cascadeConceptLayerDeletes\(beforeLayers\)/);
  assert.match(main, /freshIds\.has\(String\(layer\.id\)\)/, '按 id 判断删掉的层');
  assert.match(main, /planFloorRemoval\(state\.doc, state\.model\.levels, mapped\.floors\)/);
  assert.match(main, /api\.backupLevel\(\{ file: state\.file, tag: 'delete' \}\)/);
  assert.match(main, /applyFloorRemoval\(state\.doc, plan\)/);
  assert.match(main, /已删白盒 .* 区域/);
  // 弹窗两条路：只删图上层 / 删图层 + 删白盒数据；后保存路径是保留 / 删除
  assert.match(main, /删图层 \+ 删白盒数据/);
  assert.match(main, /只删图上层/);
  assert.match(main, /保留白盒数据/);
  assert.match(main, /删白盒同层数据/);
  assert.match(main, /删除只能从备份恢复/);
});

test('删除前备份：主进程 / preload 都暴露 level:backup', () => {
  assert.match(project, /function backupLevel\(file, tag = 'delete'\)/);
  assert.match(project, /backupLevel,/);
  assert.match(project, /copyFileSync\(file, out\)/);
  assert.match(preload, /backupLevel: \(payload\) => ipcRenderer\.invoke\('level:backup'/);
  assert.match(electronMain, /ipcMain\.handle\('level:backup'/);
});

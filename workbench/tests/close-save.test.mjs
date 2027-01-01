// 关窗守门（2026-12-11）：点 × 先问「还有没有没保存的」→ 有才弹 保存后关闭 / 仍然关闭 / 取消。
// 白盒几何、文档编辑、两张 drawio 图都算；没改动直接放行。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const MAIN_SRC = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
const PRELOAD_SRC = readFileSync(new URL('../src/main/preload.js', import.meta.url), 'utf8');
const RENDERER_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const VIEW_SRC = readFileSync(new URL('../src/renderer/drawioview.js', import.meta.url), 'utf8');
const BRIDGE_SRC = readFileSync(new URL('../src/main/drawio-bridge.js', import.meta.url), 'utf8');

test('主进程：close 事件先拦下来问有没有没保存的，问完才决定关不关', () => {
  assert.match(MAIN_SRC, /win\.on\('close', \(event\) => \{/, '点 × 走 close 事件');
  assert.match(MAIN_SRC, /event\.preventDefault\(\)/, '没问清楚之前不许关');
  assert.match(MAIN_SRC, /guardCloseWithUnsaved\(\)\.catch/, '拦下来以后去查改动');
  assert.match(MAIN_SRC, /requestRendererUnsavedState/, '要给渲染层发询问');
  assert.match(MAIN_SRC, /ipcMain\.on\('app:unsaved-state-result'/, '要收渲染层的回报');
  assert.match(MAIN_SRC, /if \(closeAllowed \|\| AUTO_CLOSE\) return/, '确认过了 / 自动截图模式不再拦');
  // 渲染层说没改动就不再弹框，直接走真正的 close（界面状态还能记进会话）
  assert.match(MAIN_SRC, /if \(!state\.unsaved\) \{/, '没改动走单独分支');
  assert.match(MAIN_SRC, /if \(fromUnload\) closeWindowDiscarding\(\);[\s\S]{0,40}else closeWindowNormally\(\);/, '没改动直接放行');
});

test('主进程：有改动才弹三按钮，保存后关闭排第一、取消是 Esc', () => {
  assert.match(MAIN_SRC, /buttons: \['保存后关闭', '仍然关闭', '取消'\]/);
  assert.match(MAIN_SRC, /defaultId: 0/);
  assert.match(MAIN_SRC, /cancelId: 2/, '取消要绑 cancelId，Esc 不误关');
  assert.match(MAIN_SRC, /title: '有没保存的改动'/);
  assert.match(MAIN_SRC, /还有没保存的改动：/, '提示里要写清是哪几样没保存');
  // 界面没回应时不能假装「没改动」：只给「仍然关闭 / 取消」
  assert.match(MAIN_SRC, /buttons: \['仍然关闭', '取消'\]/);
  assert.match(MAIN_SRC, /界面没有回应/);
});

test('主进程：保存后关闭要等回报，存成功才销毁；存失败窗口留着', () => {
  const saved = MAIN_SRC.indexOf('const saved = await requestRendererSaveBeforeClose()');
  const destroy = MAIN_SRC.indexOf('closeWindowDiscarding()', saved);
  assert.ok(saved > 0 && destroy > saved, '先存再关');
  assert.match(MAIN_SRC, /if \(!saved\.ok\)/, '存失败不关窗');
  assert.match(MAIN_SRC, /title: '没保存成功，窗口留着'/);
  assert.match(MAIN_SRC, /closePromptOpen/, '连点 × 不叠框');
  // 自动截图 / 无人值守回归：LW_CLOSE_TEST 代替人按按钮（正常使用不设就走真弹框）
  assert.match(MAIN_SRC, /process\.env\.LW_CLOSE_TEST/);
  assert.match(MAIN_SRC, /\{ save: 0, discard: 1, cancel: 2 \}/);
});

test('预加载：关窗前检查 + 保存前关闭，两个口子都通', () => {
  assert.match(PRELOAD_SRC, /onUnsavedState: \(handler\) =>/);
  assert.match(PRELOAD_SRC, /on\('app:unsaved-state'/);
  assert.match(PRELOAD_SRC, /unsavedStateResult: \(payload\) => ipcRenderer\.send\('app:unsaved-state-result', payload\)/);
  assert.match(PRELOAD_SRC, /onSaveBeforeClose: \(handler\) =>/);
  assert.match(PRELOAD_SRC, /saveBeforeCloseResult: \(payload\) => ipcRenderer\.send\('app:save-before-close-result', payload\)/);
});

test('渲染层：没保存的清单覆盖白盒 / 文档 / 两张 drawio 图', () => {
  assert.match(RENDERER_SRC, /async function unsavedSummary\(\)/);
  assert.match(RENDERER_SRC, /parts\.push\('文档'\)/);
  assert.match(RENDERER_SRC, /parts\.push\('白盒'\)/, '纯白盒改动也要报（以前这里漏了，关窗没提示）');
  assert.match(RENDERER_SRC, /isBridgeReady\(\)\) \{ parts\.push/, '编辑器没接好时按有改动算，不冒充干净');
  assert.match(RENDERER_SRC, /api\.onUnsavedState\(async \(id\) =>/);
  assert.match(RENDERER_SRC, /api\.unsavedStateResult\(/);
});

test('渲染层：保存后关闭按编辑器逐个存，流程图先、概括图后', () => {
  assert.match(RENDERER_SRC, /async function saveDrawioEditor\(ui\)/);
  assert.match(RENDERER_SRC, /async function saveAllBeforeClose\(\)/);
  assert.match(RENDERER_SRC, /for \(const ui of \['min', 'kennedy'\]\)/, '两个编辑器都要过一遍');
  assert.match(RENDERER_SRC, /persistSession\(\)/, '窗口是直接销毁的，界面状态先自己记');
  // 关窗前不弹「要不要一起删白盒数据」：窗口马上就没，记账留给下次
  assert.match(RENDERER_SRC, /!view\.isLoaded\(\) \|\| closeSaveMode/);
  assert.match(RENDERER_SRC, /let closeSaveMode = false/);
});

test('drawio：桥能答「有没有没保存的改动」，视图能问、超时按有改动算', () => {
  assert.match(BRIDGE_SRC, /data\.lw === 'modified'/);
  assert.match(BRIDGE_SRC, /post\(\{ lw: 'modified', modified: Boolean\(/);
  assert.match(VIEW_SRC, /isModified\(timeoutMs = 3000\)/);
  assert.match(VIEW_SRC, /post\(\{ lw: 'modified' \}\)/);
  assert.match(VIEW_SRC, /resolve\(true\)/, '桥没回应就当有改动，宁可多存一次');
});

test('换外观重载时关窗不卡死：等载完再存；桥没接上也能用导出 XML 保存', () => {
  const fn = RENDERER_SRC.slice(RENDERER_SRC.indexOf('async function saveDrawioEditor(ui)'), RENDERER_SRC.indexOf('let closeSaveBusy = false;'));
  assert.match(RENDERER_SRC, /async function waitDrawioReloaded\(view, timeoutMs = 9000\)/);
  assert.match(fn, /await waitDrawioReloaded\(view, wasPending \? 9000 : 1500\)/);
  assert.doesNotMatch(fn, /if \(!view\.isBridgeReady\(\)\) return \{ ok: false, error:/, '旧代码：桥一没就绪就直接拒绝保存');
  assert.match(fn, /let modified = true;/);
  assert.match(fn, /if \(view\.isBridgeReady\(\)\) modified = typeof view\.isModified === 'function' \? await view\.isModified\(\) : false;/);
  assert.match(fn, /const xml = await view\.requestXml\(\);/, '桥没报 ready 也试 drawio 自带 export');
  assert.match(VIEW_SRC, /if \(pendingModified\) return Promise\.resolve\(true\)/);
  assert.match(VIEW_SRC, /hasPendingChanges\(\) \{ return pendingModified; \}/);
  const us = RENDERER_SRC.slice(RENDERER_SRC.indexOf('async function unsavedSummary()'), RENDERER_SRC.indexOf('async function saveAllBeforeClose()'));
  assert.match(us, /typeof view\.hasPendingChanges === 'function' && view\.hasPendingChanges\(\)/);
});

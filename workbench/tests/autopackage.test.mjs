// B2：保存成功后自动重建构建包（2026-12-20）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/main/main.js');
const PRELOAD = read('../src/main/preload.js');
const RENDERER = read('../src/renderer/main.js');

test('B2 接线：主进程新增 level:build-package，preload 暴露 buildPackage', () => {
  assert.match(MAIN, /ipcMain\.handle\('level:build-package'/);
  assert.match(MAIN, /scripts', 'build_package\.py'/);
  assert.match(MAIN, /runPythonText\(script, \[file\], 120000\)/);
  assert.match(PRELOAD, /buildPackage: \(file\) => ipcRenderer\.invoke\('level:build-package', file\)/);
});

test('B2 保存后自动重建：成功/失败都提示，不用手动点', () => {
  assert.match(RENDERER, /async function autoBuildPackage\(\)/);
  assert.match(RENDERER, /api\.buildPackage\(state\.file\)/);
  assert.match(RENDERER, /void autoBuildPackage\(\);/);
  assert.match(RENDERER, /已自动重建构建包/);
  assert.match(RENDERER, /构建包没重建/);
  // 调用点必须在 save() 成功分支（写盘成功之后）
  const saveBody = RENDERER.slice(RENDERER.indexOf('async function save()'));
  const okAt = saveBody.indexOf("state.sha = res.sha256");
  const buildAt = saveBody.indexOf('void autoBuildPackage();');
  assert.ok(okAt > 0 && buildAt > okAt, 'autoBuildPackage 必须在保存成功分支里调用');
});

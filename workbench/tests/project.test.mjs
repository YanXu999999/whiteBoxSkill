// 主进程里的落盘与校验：版本锁、原子写、调 Python 校验器。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const project = require('../src/main/project.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const fixture = path.join(repoRoot, 'tests', 'fixtures', 'L01_Level.json');

function tempCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-'));
  const file = path.join(dir, 'L01_Level.json');
  fs.copyFileSync(fixture, file);
  return file;
}

test('工程根：能找到 scripts/validate_layout.py', () => {
  const root = project.findSkillRoot(path.resolve(here, '..'));
  assert.ok(root, '应能找到仓库根');
  assert.ok(fs.existsSync(path.join(root, 'scripts', 'validate_layout.py')));
});

test('读取：带 sha256 / 版本 / 解析结果', () => {
  const file = tempCopy();
  const level = project.readLevel(file);
  assert.equal(level.error, '');
  assert.equal(level.version, 1);
  assert.equal(level.doc.meta.levelId, 'L01');
  assert.match(level.sha256, /^[0-9a-f]{64}$/);
});

test('保存：sha256 对得上才写，并刷新 sha', () => {
  const file = tempCopy();
  const before = project.readLevel(file);
  const text = before.text.replace('"version": 1', '"version": 2');
  const res = project.writeLevel(file, text, before.sha256);
  assert.equal(res.ok, true);
  assert.notEqual(res.sha256, before.sha256);
  const after = project.readLevel(file);
  assert.equal(after.version, 2);
});

test('保存：外部改过文件就拒绝（乐观锁）', () => {
  const file = tempCopy();
  const before = project.readLevel(file);
  fs.writeFileSync(file, before.text.replace('"version": 1', '"version": 9'), 'utf8');
  const res = project.writeLevel(file, before.text, before.sha256);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'STALE_WRITE');
  const after = project.readLevel(file);
  assert.equal(after.version, 9, '被拒绝时不能改动文件');
});

test('扫描：工程目录里能找到 BuildWhiteboxTool/*_Level.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwproj-'));
  fs.mkdirSync(path.join(dir, 'BuildWhiteboxTool'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'design'), { recursive: true });
  fs.copyFileSync(fixture, path.join(dir, 'BuildWhiteboxTool', 'L01_Level.json'));
  fs.writeFileSync(path.join(dir, 'design', 'design.md'), '# 设计', 'utf8');
  const info = project.scanProject(dir);
  assert.equal(info.levels.length, 1);
  assert.ok(info.levels[0].endsWith('L01_Level.json'));
  assert.equal(info.designFiles.length, 1);
  assert.equal(info.hasToolDir, true);
});

test('校验：Python 校验器能跑通并给出 counts', async () => {
  const root = project.findSkillRoot(path.resolve(here, '..'));
  const file = tempCopy();
  const res = await project.validateLevel(root, file);
  assert.equal(res.ok, true, res.error || '');
  assert.ok(res.counts && typeof res.counts.P0 === 'number');
  assert.equal(res.counts.P0, 0);
  assert.ok(Array.isArray(res.issues));
});

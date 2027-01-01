// B4 / B10 / B12：versions 快照、_状态.json 入口、工作台总报告 / 差异审计接线（2026-12-20）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const acceptance = require('../src/main/acceptance.js');
const ue = require('../src/main/ue.js');
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/main/main.js');
const PRELOAD = read('../src/main/preload.js');
const RENDERER = read('../src/renderer/main.js');
const PANELS = read('../src/renderer/panels.js');

function tempProject() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lw-acc-'));
  mkdirSync(path.join(dir, 'BuildWhiteboxTool'), { recursive: true });
  const file = path.join(dir, 'BuildWhiteboxTool', 'L01_Level.json');
  writeFileSync(file, JSON.stringify({ schema: 'level-whitebox/1', meta: { levelId: 'L01', version: 3 }, areas: [{ id: 'A1', name: '入口' }, { id: 'A2', name: '庭院' }] }), 'utf8');
  return { dir, file };
}

test('B4 版本快照：v1、v2 递增，不改旧快照，副本内容一致', () => {
  const { dir, file } = tempProject();
  const first = acceptance.snapshotVersion(file);
  assert.equal(first.ok, true);
  assert.equal(first.version, 1);
  const level = JSON.parse(readFileSync(file, 'utf8'));
  level.meta.version = 4;
  writeFileSync(file, JSON.stringify(level), 'utf8');
  const second = acceptance.snapshotVersion(file);
  assert.equal(second.version, 2);
  const vdir = path.join(dir, 'BuildWhiteboxTool', 'versions');
  assert.deepEqual(readdirSync(vdir).sort(), ['v1.json', 'v2.json']);
  assert.equal(JSON.parse(readFileSync(path.join(vdir, 'v1.json'), 'utf8')).meta.version, 3, '旧快照没被覆盖');
  assert.deepEqual(acceptance.versionsOf(file), [1, 2]);
});

test('B4 区域状态：写入 _状态.json 可读回；未知区域 / 非法状态拒绝', () => {
  const { dir, file } = tempProject();
  let out = acceptance.writeAreaState(file, { areaId: 'A1', state: 'tested', note: '手测过' });
  assert.equal(out.ok, true);
  assert.equal(out.file, path.join(dir, 'BuildWhiteboxTool', 'L01_状态.json'));
  const back = acceptance.readStatus(file);
  assert.equal(back.exists, true);
  assert.equal(back.doc.schema, 'level-whitebox-status/1');
  assert.equal(back.doc.areas.A1.state, 'tested');
  assert.equal(back.doc.areas.A1.note, '手测过');
  assert.ok(back.doc.areas.A1.at);
  out = acceptance.writeAreaState(file, { areaId: 'A2', state: 'approved' });
  assert.equal(out.ok, true);
  assert.equal(out.doc.areas.A1.state, 'tested', '写一个区不丢另一个区');
  assert.equal(acceptance.writeAreaState(file, { areaId: 'A9', state: 'tested' }).ok, false);
  assert.equal(acceptance.writeAreaState(file, { areaId: 'A1', state: 'done' }).ok, false);
});

test('B10/B12 接线：report_all / drift / snapshot / status 都在工作台里有入口', () => {
  assert.match(MAIN, /acceptance:report-all/);
  assert.match(MAIN, /report_all\.py/);
  assert.match(MAIN, /acceptance:snapshot/);
  assert.match(MAIN, /acceptance:set-area-state/);
  assert.match(PRELOAD, /acceptanceReportAll/);
  assert.match(PRELOAD, /acceptanceSnapshot/);
  assert.match(PRELOAD, /acceptanceSetAreaState/);
  assert.match(RENDERER, /async function runAcceptanceReport\(\)/);
  assert.match(RENDERER, /async function snapshotAcceptanceVersion\(\)/);
  assert.match(RENDERER, /async function setAreaStateFromUi\(el\)/);
  for (const action of ['acceptance-drift', 'acceptance-report', 'acceptance-snapshot', 'acceptance-area-state']) {
    assert.ok(PANELS.includes(`data-action="${action}"`) || RENDERER.includes(`action === '${action}'`), '缺 action ' + action);
  }
  assert.match(RENDERER, /action === 'acceptance-drift'\) runUeStep\('drift'\)/);
});

test('B12 引擎适配：drift 是合法步骤，回读带验收/版本/状态', () => {
  assert.ok(ue.RUN_SCRIPTS.drift === 'drift_ue.py');
  assert.ok(ue.RUN_LABEL.drift === '差异审计');
  assert.match(MAIN, /\['backup', 'build', 'smoke', 'geometry', 'drift'\]/);
  const { dir, file } = tempProject();
  const b = path.join(dir, 'BuildWhiteboxTool');
  writeFileSync(path.join(b, 'L01_总报告.json'), JSON.stringify({ verdict: 'passed' }), 'utf8');
  mkdirSync(path.join(b, 'versions'), { recursive: true });
  writeFileSync(path.join(b, 'versions', 'v3.json'), '{}', 'utf8');
  const r = ue.readback({ projectDir: dir, levelJson: file, levelId: 'L01' });
  assert.equal(r.acceptance.total.verdict, 'passed');
  assert.deepEqual(r.acceptance.versions, [3]);
  assert.equal(r.acceptance.drift, null);
});

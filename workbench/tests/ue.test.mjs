// 引擎适配层（ue.js）的纯逻辑：工程探测、路径解析、命令拼装、报告回读。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ue = require('../src/main/ue.js');

function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-ue-'));
  fs.writeFileSync(path.join(dir, 'Demo.uproject'), JSON.stringify({ FileVersion: 3, EngineAssociation: '5.9' }), 'utf8');
  fs.mkdirSync(path.join(dir, 'BuildWhiteboxTool'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'level-whitebox.config.json'), JSON.stringify({
    levelJson: 'BuildWhiteboxTool/L01_Level.json',
    levelPath: '/Game/Whitebox/L_WB_L01',
    engineRoot: 'D:/FakeUE',
  }), 'utf8');
  fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'L01_Level.json'), '{}', 'utf8');
  return dir;
}

test('findUproject：工程根找 .uproject', () => {
  const dir = tempProject();
  assert.ok(ue.findUproject(dir).endsWith('Demo.uproject'));
  assert.equal(ue.findUproject(path.join(dir, 'nope')), '');
});

test('readConfig：读到配置，坏 JSON 不抛', () => {
  const dir = tempProject();
  const ok = ue.readConfig(dir);
  assert.equal(ok.config.levelPath, '/Game/Whitebox/L_WB_L01');
  const broken = path.join(dir, 'BuildWhiteboxTool', 'level-whitebox.config.json');
  fs.writeFileSync(broken, '{oops', 'utf8');
  const bad = ue.readConfig(dir);
  assert.equal(bad.config, null);
  assert.ok(bad.error);
});

test('resolvePair：构建包默认与 level.json 同目录同名', () => {
  const dir = tempProject();
  const pair = ue.resolvePair(dir, { levelJson: 'BuildWhiteboxTool/L01_Level.json' });
  assert.equal(pair.levelId, 'L01');
  assert.ok(pair.levelJson.endsWith('L01_Level.json'));
  assert.ok(pair.packagePath.endsWith('L01_构建包.json'));
  const explicit = ue.resolvePair(dir, { levelJson: 'BuildWhiteboxTool/L01_Level.json', buildPackage: 'x/y.json' });
  assert.ok(explicit.packagePath.replace(/\\/g, '/').endsWith('x/y.json'));
});

test('engineCommand：拼 UnrealEditor-Cmd', () => {
  const exe = ue.engineCommand('D:/UE_5.9').replace(/\\/g, '/');
  assert.ok(exe.endsWith('Engine/Binaries/Win64/UnrealEditor-Cmd.exe'));
  assert.equal(ue.engineCommand(''), '');
});

test('parseTasklist：判断编辑器是否在跑', () => {
  assert.equal(ue.parseTasklist('INFO: No tasks are running which match the specified criteria.'), false);
  assert.equal(ue.parseTasklist('UnrealEditor.exe           1234 Console    1    500,000 K'), true);
  assert.equal(ue.parseTasklist(''), false);
});

test('buildCommand / backupCommand：脚本与工程都带上', () => {
  const entry = { uproject: 'D:/P/Demo.uproject', engineExe: 'D:/UE/UnrealEditor-Cmd.exe', scriptsDir: 'D:/skill/scripts' };
  const build = ue.buildCommand(entry);
  assert.ok(build.args.includes('-run=pythonscript'));
  assert.ok(build.args.some((a) => a.endsWith('gen_ue_blockout.py')));
  assert.ok(build.args.includes(entry.uproject));
  const backup = ue.backupCommand(entry);
  assert.ok(backup.args.some((a) => a.endsWith('backup_level.py')));
});

test('runCommand：原有四步加差异审计各跑自己的脚本，未知步骤给 null', () => {
  const entry = { uproject: 'D:/P/Demo.uproject', engineExe: 'D:/UE/UnrealEditor-Cmd.exe', scriptsDir: 'D:/skill/scripts' };
  assert.deepEqual(Object.keys(ue.RUN_SCRIPTS).sort(), ['backup', 'build', 'drift', 'geometry', 'smoke']);
  assert.ok(ue.runCommand(entry, 'backup').args.some((a) => a.endsWith('backup_level.py')));
  assert.ok(ue.runCommand(entry, 'build').args.some((a) => a.endsWith('gen_ue_blockout.py')));
  assert.ok(ue.runCommand(entry, 'smoke').args.some((a) => a.endsWith('ue_smoke_check.py')));
  assert.ok(ue.runCommand(entry, 'geometry').args.some((a) => a.endsWith('validate_ue.py')));
  assert.ok(ue.runCommand(entry, 'drift').args.some((a) => a.endsWith('drift_ue.py')));
  assert.equal(ue.runCommand(entry, 'nope'), null);
  assert.equal(ue.RUN_LABEL.geometry, '几何校验');
});

test('readback：三份报告与备份记录都能读，缺的列进 missing', () => {
  const dir = tempProject();
  const entry = { projectDir: dir, levelJson: path.join(dir, 'BuildWhiteboxTool', 'L01_Level.json'), levelId: 'L01' };
  const first = ue.readback(entry);
  assert.equal(first.build, null);
  assert.equal(first.missing.length, 3);
  assert.deepEqual(first.backups, []);

  fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'L01_白盒报告.json'), JSON.stringify({ generated: 23, byKind: { floor: 4 } }), 'utf8');
  fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'L01_白盒报告.md'), '# ok', 'utf8');
  fs.mkdirSync(path.join(dir, 'BuildWhiteboxTool', 'backup'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'backup', '_备份记录.json'), JSON.stringify([{ backupPath: '/Game/A' }, { backupPath: '/Game/B' }]), 'utf8');

  const second = ue.readback(entry);
  assert.equal(second.build.generated, 23);
  assert.equal(second.buildMd.trim(), '# ok');
  assert.deepEqual(second.missing, ['L01_冒烟报告.json', 'L01_几何校验报告.json']);
  assert.equal(second.backups.length, 2);
});

test('preflight：空工程如实报缺，不会假装能构建', async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-ue-empty-'));
  const entry = await ue.preflight(empty, '');
  assert.equal(entry.ready, false);
  const bad = entry.items.filter((i) => !i.ok).map((i) => i.id);
  assert.ok(bad.includes('uproject'));
  assert.ok(bad.includes('config'));
  assert.ok(bad.includes('engine'));
});

test('preflight：配置齐的工程除编辑器状态外全绿', async () => {
  const dir = tempProject();
  const engineDir = path.join(dir, 'FakeUE', 'Engine', 'Binaries', 'Win64');
  fs.mkdirSync(engineDir, { recursive: true });
  fs.writeFileSync(path.join(engineDir, 'UnrealEditor-Cmd.exe'), '');
  fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'level-whitebox.config.json'), JSON.stringify({
    levelJson: 'BuildWhiteboxTool/L01_Level.json',
    engineRoot: path.join(dir, 'FakeUE'),
  }), 'utf8');
  const scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { recursive: true });
  for (const file of ['gen_ue_blockout.py', 'backup_level.py', 'ue_smoke_check.py', 'validate_ue.py', 'drift_ue.py']) {
    fs.writeFileSync(path.join(scripts, file), '');
  }
  const entry = await ue.preflight(dir, dir);
  const blocking = entry.items
    .filter((i) => !i.ok && i.id !== 'package' && i.id !== 'editor-closed')
    .map((i) => i.id);
  assert.deepEqual(blocking, [], `除包/编辑器状态外不该有阻断项：${blocking}`);
  const pkg = entry.items.find((i) => i.id === 'package');
  assert.equal(pkg.ok, false, '没有构建包时应提示会回退 level.json');
  const editorItem = entry.items.find((i) => i.id === 'editor-closed');
  assert.equal(entry.ready, editorItem.ok, 'ready 只该被编辑器未关闭挡住');
});

// 文档与计划图（主进程）：目录排序、图槽位、出图命令、未回写拒覆盖、读文档。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const docs = require('../src/main/docs.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const fixture = path.join(repoRoot, 'tests', 'fixtures', 'L01_Level.json');

function tempProject({ withLevel = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-docs-'));
  fs.mkdirSync(path.join(dir, 'design'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'BuildWhiteboxTool'), { recursive: true });
  const levelJson = path.join(dir, 'BuildWhiteboxTool', 'L01_Level.json');
  if (withLevel) fs.copyFileSync(fixture, levelJson);
  return { dir, levelJson };
}

function touch(file, ms, text = 'x') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  const when = new Date(ms);
  fs.utimesSync(file, when, when);
}

test('文档目录：design.md 第一，四份明细按固定顺序，其它与报告排后面', () => {
  const { dir, levelJson } = tempProject();
  fs.writeFileSync(path.join(dir, 'design', 'design.md'), '# 设计', 'utf8');
  fs.writeFileSync(path.join(dir, 'design', 'L01_机关.md'), '# 机关', 'utf8');
  fs.writeFileSync(path.join(dir, 'design', 'L01_怪物.md'), '# 怪物', 'utf8');
  fs.writeFileSync(path.join(dir, 'design', 'L01_场景.md'), '# 场景', 'utf8');
  fs.writeFileSync(path.join(dir, 'design', 'L01_道具.md'), '# 道具', 'utf8');
  fs.writeFileSync(path.join(dir, 'design', 'L01_资源量.md'), '# 资源', 'utf8');
  fs.writeFileSync(path.join(dir, 'design', 'README.md'), '# 杂项', 'utf8');
  fs.writeFileSync(path.join(dir, 'BuildWhiteboxTool', 'L01_差异报告.md'), '# 差异', 'utf8');
  const list = docs.listDocs(dir, 'L01');
  assert.deepEqual(list.map((d) => d.title), ['设计文档', '怪物', '道具', '场景', '机关', '资源量', 'README', '差异报告']);
  assert.equal(list[0].file, path.join(dir, 'design', 'design.md'));
  assert.equal(list[list.length - 1].kind, 'report');
  assert.equal(list[1].name, 'L01_怪物.md');
  assert.equal(docs.listDocs(dir, 'L01')[0].title.length > 0, true);
  assert.equal(docs.listDocs(path.join(dir, 'nope'), 'L01').length, 0);
  assert.ok(levelJson);
});

test('图槽位：四张图的后缀与目录按约定', () => {
  const flow = docs.figureSpec({ view: 'flow', projectDir: 'D:/P', levelJson: 'D:/P/BuildWhiteboxTool/L01_Level.json', levelId: 'L01' });
  // 流程图不再生成 svg：路径还留着给旧调用方，但生成流程不会用它
  assert.equal(flow.svgPath.replace(/\\/g, '/'), 'D:/P/design/L01_流程图.svg');
  assert.equal(flow.drawioPath.replace(/\\/g, '/'), 'D:/P/design/L01_流程图.drawio');
  assert.equal(flow.script, 'gen_flow.py');
  const concept = docs.figureSpec({ view: 'concept', projectDir: 'D:/P', levelJson: 'x/L01_Level.json' });
  assert.equal(concept.svgPath.replace(/\\/g, '/'), 'D:/P/design/L01_概括图.svg');
  assert.equal(concept.script, 'gen_plan.py');
  const area = docs.figureSpec({ view: 'area', projectDir: 'D:/P', levelJson: 'x/L01_Level.json', areaId: 'A2' });
  assert.equal(area.svgPath.replace(/\\/g, '/'), 'D:/P/design/L01_区域图_A2.svg');
  assert.equal(docs.figureSpec({ view: 'nope' }), null);
});

test('图状态：内嵌编辑的图按 level.json vs drawio 判；区域图仍按 svg 判', () => {
  const { dir, levelJson } = tempProject();
  const spec = docs.figureSpec({ view: 'concept', projectDir: dir, levelJson, levelId: 'L01' });
  const levelMtime = fs.statSync(levelJson).mtimeMs;
  const before = docs.figureState(spec, levelMtime);
  assert.equal(before.hasSvg, false);
  assert.equal(before.hasDrawio, false);
  assert.equal(before.editable, true, '概念图在工作台里内嵌编辑');
  assert.equal(before.stale, false);
  assert.equal(before.pendingImport, false);

  const base = Date.now() - 600_000;
  touch(spec.svgPath, base, '<svg/>');
  touch(spec.drawioPath, base + 30_000, '<mxfile/>');
  // 保存图之后要等 import 写回 level.json：那一两秒数据本就比图新，不算 stale
  assert.equal(docs.figureState(spec, base + 33_000).stale, false, '保存回写的窗口内不报数据比图新');
  assert.equal(docs.figureState(spec, base + 120_000).stale, true, '数据真的改过 → 数据比图新');
  assert.equal(docs.figureState(spec, base - 120_000).pendingImport, false, '内嵌编辑的图保存即回写，不再报未回写');

  const area = docs.figureSpec({ view: 'area', projectDir: dir, levelJson, levelId: 'L01', areaId: 'A2' });
  touch(area.svgPath, base, '<svg/>');
  touch(area.drawioPath, base + 30_000, '<mxfile/>');
  const areaState = docs.figureState(area, base - 120_000);
  assert.equal(areaState.editable, false, '区域图只有 svg 预览');
  assert.equal(areaState.pendingImport, true, '区域图：drawio 比 svg 新 → 有未回写的手工改动');
});

test('出图命令：flow 只出 drawio，plan 三张走 gen_plan 并带 --prefix', () => {
  const flow = docs.figureCommands(
    docs.figureSpec({ view: 'flow', projectDir: 'D:/P', levelJson: 'D:/P/BuildWhiteboxTool/L01_Level.json' }),
    repoRoot,
  );
  assert.equal(flow.length, 1, 'flow 不再生成 svg');
  assert.ok(flow[0].args[0].endsWith('gen_flow.py'));
  assert.ok(flow[0].args.some((a) => a.endsWith('L01_流程图.drawio')), '只写 drawio');
  assert.ok(!flow[0].args.some((a) => a.endsWith('.svg')), '不该再出现 svg 输出');

  const area = docs.figureCommands(
    docs.figureSpec({ view: 'area', projectDir: 'D:/P', levelJson: 'D:/P/BuildWhiteboxTool/L01_Level.json', areaId: 'A2' }),
    repoRoot,
  )[0];
  assert.ok(area.args[0].endsWith('gen_plan.py'));
  assert.equal(area.args[area.args.indexOf('--view') + 1], 'area');
  assert.equal(area.args[area.args.indexOf('--area') + 1], 'A2');
  assert.equal(area.args[area.args.indexOf('--prefix') + 1], 'L01');
  assert.equal(area.args[area.args.indexOf('--out-dir') + 1].replace(/\\/g, '/'), 'D:/P/design');
  assert.equal(docs.figureCommands(docs.figureSpec({ view: 'flow', projectDir: 'D:/P', levelJson: 'x' }), ''), null);
  assert.equal(docs.figureCommands(docs.figureSpec({ view: 'concept', projectDir: 'D:/P', levelJson: 'x' }), 'D:/nope'), null);
});

test('出图：区域图的 drawio 比 svg 新时拒绝覆盖（除非 force）', async () => {
  const { dir, levelJson } = tempProject();
  const spec = docs.figureSpec({ view: 'area', projectDir: dir, levelJson, levelId: 'L01', areaId: 'A2' });
  const base = Date.now() - 60_000;
  touch(spec.svgPath, base, '<svg/>');
  touch(spec.drawioPath, base + 30_000, '<mxfile/>');
  const refused = await docs.generate(spec, { skillRoot: repoRoot, levelMtime: base - 120_000 });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'pending-import');
  assert.match(refused.error, /import_plan/);

  const forced = await docs.generate(spec, { skillRoot: repoRoot, levelMtime: base - 120_000, force: true });
  assert.notEqual(forced.reason, 'pending-import', 'force 应越过未回写检查');
});

test('出图：缺关卡数据 / 缺 skill 仓库如实报错', async () => {
  const { dir } = tempProject({ withLevel: false });
  const spec = docs.figureSpec({ view: 'flow', projectDir: dir, levelJson: path.join(dir, 'nope_Level.json'), levelId: 'L01' });
  const noLevel = await docs.generate(spec, { skillRoot: repoRoot });
  assert.equal(noLevel.ok, false);
  assert.equal(noLevel.reason, 'no-level');
  const noSkill = await docs.generate(spec, { skillRoot: '' });
  assert.equal(noSkill.reason, 'no-skill-root');
});

test('出图：真跑 python（flow 只出 drawio，concept 出 svg + drawio）', async () => {
  const { dir, levelJson } = tempProject();
  const flow = docs.figureSpec({ view: 'flow', projectDir: dir, levelJson, levelId: 'L01' });
  const flowRes = await docs.generate(flow, { skillRoot: repoRoot });
  assert.equal(flowRes.ok, true, flowRes.error || flowRes.tail);
  assert.ok(fs.existsSync(flow.drawioPath), 'flow 出可编辑 drawio');
  assert.equal(fs.existsSync(flow.svgPath), false, 'flow 不再生成 svg');
  assert.equal(flowRes.state.hasFigure, true);
  assert.equal(flowRes.state.stale, false, 'flow 的状态不按 mtime 判');

  const concept = docs.figureSpec({ view: 'concept', projectDir: dir, levelJson, levelId: 'L01' });
  const conceptRes = await docs.generate(concept, { skillRoot: repoRoot });
  assert.equal(conceptRes.ok, true, conceptRes.error || conceptRes.tail);
  assert.ok(fs.readFileSync(concept.svgPath, 'utf8').includes('<svg'));
  assert.ok(fs.existsSync(concept.drawioPath), 'drawio 与 svg 同一次导出');
  assert.equal(conceptRes.state.pendingImport, false);
});

test('图状态：flow 以 drawio 为图，不算 stale / 未回写', () => {
  const { dir, levelJson } = tempProject();
  const spec = docs.figureSpec({ view: 'flow', projectDir: dir, levelJson, levelId: 'L01' });
  assert.equal(docs.figureState(spec, Date.now()).hasFigure, false);
  const base = Date.now() - 60_000;
  touch(spec.drawioPath, base + 30_000, '<mxfile/>');
  const edited = docs.figureState(spec, base);
  assert.equal(edited.hasFigure, true);
  assert.equal(edited.hasDrawio, true);
  assert.equal(edited.stale, false);
  assert.equal(edited.pendingImport, false);
});

test('读文档：正常返回文本与 sha，缺文件不抛', () => {
  const { dir } = tempProject();
  const file = path.join(dir, 'design', 'design.md');
  fs.writeFileSync(file, '# 设计\n\n见 §5.5。', 'utf8');
  const ok = docs.readDoc(file);
  assert.equal(ok.ok, true);
  assert.match(ok.text, /见 §5\.5/);
  assert.match(ok.sha256, /^[0-9a-f]{64}$/);
  const missing = docs.readDoc(path.join(dir, 'design', 'nope.md'));
  assert.equal(missing.ok, false);
  assert.ok(missing.error);
  const big = docs.readDoc(file, 3);
  assert.equal(big.truncated, true);
  assert.equal(big.text.length, 3);
});

test('总览：每张图一格，区域图按 areaId 展开，文档一起给', () => {
  const { dir, levelJson } = tempProject();
  fs.writeFileSync(path.join(dir, 'design', 'design.md'), '# 设计', 'utf8');
  const cat = docs.catalog({
    projectDir: dir,
    levelJson,
    levelId: 'L01',
    areas: [{ id: 'A1', name: '入口庭院' }, { id: 'A2', name: '断墙战场' }],
    levelMtime: 1,
  });
  assert.equal(cat.docs.length, 1);
  assert.deepEqual(cat.figures.map((f) => f.view), ['flow', 'concept', 'route', 'area', 'area']);
  assert.deepEqual(cat.figures.filter((f) => f.view === 'area').map((f) => f.areaId), ['A1', 'A2']);
  assert.equal(cat.figures.find((f) => f.view === 'area').areaName, '入口庭院');
});

test('写文档：只收 .md，旧 mtime 拒绝，成功写回并回新 mtime', () => {
  const { dir } = tempProject();
  const file = path.join(dir, 'design', 'design.md');
  fs.writeFileSync(file, '# 旧\n', 'utf8');
  const mtime = fs.statSync(file).mtimeMs;
  const ok = docs.writeDoc({ file, text: '# 新\n\n正文\n', expectMtime: mtime });
  assert.equal(ok.ok, true, ok.error);
  assert.equal(fs.readFileSync(file, 'utf8'), '# 新\n\n正文\n');
  assert.ok(ok.mtime > 0);
  assert.match(ok.sha256, /^[0-9a-f]{64}$/);

  const stale = docs.writeDoc({ file, text: '# 别写', expectMtime: mtime - 60000 });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'stale');
  assert.equal(fs.readFileSync(file, 'utf8'), '# 新\n\n正文\n', '被拒时不动文件');

  assert.equal(docs.writeDoc({ file: path.join(dir, 'design', 'x.txt'), text: 'x' }).reason, 'bad');
  assert.equal(docs.writeDoc({ file: path.join(dir, 'design', 'nope.md'), text: 'x' }).reason, 'missing');
});

test('读写 drawio：非 mxfile 拒绝，写回后能读，旧 mtime 拒绝', () => {
  const { dir } = tempProject();
  const file = path.join(dir, 'design', 'L01_流程图.drawio');
  const xml = '<mxfile><diagram id="flow"><mxGraphModel/></diagram></mxfile>';
  const wrote = docs.writeDrawio({ file, text: xml });
  assert.equal(wrote.ok, true, wrote.error);
  const read = docs.readDrawio(file);
  assert.equal(read.ok, true);
  assert.match(read.text, /mxfile/);
  assert.equal(read.bytes, Buffer.byteLength(xml));

  assert.equal(docs.writeDrawio({ file, text: '<html>不是 drawio</html>' }).reason, 'bad');
  const stale = docs.writeDrawio({ file, text: xml, expectMtime: wrote.mtime - 60000 });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'stale');
  assert.equal(docs.readDrawio(path.join(dir, 'design', 'nope.drawio')).ok, false);
});

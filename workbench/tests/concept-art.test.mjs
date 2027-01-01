// 2026-12-22 气泡概念图文件侧：图片库 / 换图不覆盖 / design.md 关键词自动节。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const conceptArt = require('../src/main/concept-art.js');

function tmpProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-concept-'));
  const toolDir = path.join(root, 'BuildWhiteboxTool');
  const designDir = path.join(root, 'design');
  fs.mkdirSync(toolDir, { recursive: true });
  fs.mkdirSync(designDir, { recursive: true });
  const levelJson = path.join(toolDir, 'L01_Level.json');
  const doc = {
    schema: 'level-whitebox/1', meta: { levelId: 'L01', version: 1 },
    bubble: { nodes: [
      { id: 'B1', label: '进入庭院', parentId: '', concept: { image: '../design/L01_概念图/b1.png', keywords: ['压迫', '潮湿'] } },
      { id: 'B2', label: '东侧', parentId: 'B1', concept: { keywords: ['没图不列'] } },
      { id: 'B3', label: '房间一', parentId: 'B2', concept: { image: '../design/L01_概念图/b3.png', keywords: [] } },
      { id: 'B4', label: '有图有词|竖线', parentId: 'B1', concept: { image: '../design/L01_概念图/b4.png', keywords: ['光', '压迫'] } },
    ] },
  };
  fs.writeFileSync(levelJson, JSON.stringify(doc, null, 2), 'utf8');
  fs.writeFileSync(path.join(designDir, 'design.md'), '# 设计文档\n\n## 1. 一页速览\n\n庭院。\n\n## 13. 变更记录\n\n- 初稿。\n', 'utf8');
  return { root, levelJson, designMd: path.join(designDir, 'design.md'), doc };
}

test('关键词表：只列有图且有词的气泡；层级路径 / 竖线转义 / 空关键词和没图不列', () => {
  const { doc } = tmpProject();
  const rows = conceptArt.keywordRows(doc);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.path), ['进入庭院', '进入庭院 / 有图有词|竖线']);
  assert.deepEqual(rows[1].keywords, ['光', '压迫']);
  const section = conceptArt.keywordsSection(doc);
  assert.ok(section.startsWith(conceptArt.KEYWORDS_START));
  assert.ok(section.endsWith(conceptArt.KEYWORDS_END));
  assert.match(section, /\| 进入庭院 \| 压迫、潮湿 \|/);
  assert.match(section, /有图有词\\\|竖线/);
  assert.doesNotMatch(section, /没图不列|房间一/);
  assert.match(section, /自动生成/);
  assert.equal(conceptArt.keywordsSection({ bubble: { nodes: [] } }), '');
});

test('design.md 自动节：追加 / 重写不变重复 / 删光就整节拿掉，前后正文保留', () => {
  const before = '# 设计文档\n\n## 1. 一页速览\n\n庭院。\n';
  const s1 = `${conceptArt.KEYWORDS_START}\n## 概念图关键词\n\n| 气泡 | 关键词 |\n| --- | --- |\n| 入口 | 光 |\n${conceptArt.KEYWORDS_END}`;
  const s2 = s1.replace('| 入口 | 光 |', '| 入口 | 压迫 |');
  const once = conceptArt.replaceKeywordsSection(before, s1);
  assert.match(once, /^# 设计文档\n\n## 1\. 一页速览\n\n庭院。\n\n<!-- lw:concept-keywords:start -->/);
  assert.equal(once.split(conceptArt.KEYWORDS_START).length - 1, 1);
  const twice = conceptArt.replaceKeywordsSection(once, s2);
  assert.equal(twice.split(conceptArt.KEYWORDS_START).length - 1, 1, '重写不能重复块');
  assert.match(twice, /\| 入口 \| 压迫 \|/);
  assert.doesNotMatch(twice, /\| 入口 \| 光 \|/);
  const gone = conceptArt.replaceKeywordsSection(twice, '');
  assert.doesNotMatch(gone, /lw:concept-keywords/);
  assert.match(gone, /# 设计文档[\s\S]*庭院。/);
  assert.ok(gone.endsWith('\n'));
});

test('syncKeywords：写盘 / 没变不写 / 改词立刻重写 / 删图后该行消失', () => {
  const { levelJson, designMd, doc } = tmpProject();
  const first = conceptArt.syncKeywords(levelJson);
  assert.equal(first.ok, true);
  assert.equal(first.changed, true);
  assert.equal(first.rows, 2);
  const text1 = fs.readFileSync(designMd, 'utf8');
  assert.match(text1, /\| 进入庭院 \| 压迫、潮湿 \|/);
  assert.match(text1, /\| 进入庭院 \/ 有图有词\\\|竖线 \| 光、压迫 \|/);
  const mtime1 = fs.statSync(designMd).mtimeMs;
  const again = conceptArt.syncKeywords(levelJson);
  assert.equal(again.changed, false);
  assert.equal(fs.statSync(designMd).mtimeMs, mtime1, '内容没变不写盘');

  doc.bubble.nodes[0].concept.keywords = ['压迫', '高墙', '潮湿'];
  delete doc.bubble.nodes[3].concept.image;
  fs.writeFileSync(levelJson, JSON.stringify(doc, null, 2), 'utf8');
  const changed = conceptArt.syncKeywords(levelJson);
  assert.equal(changed.changed, true);
  const text2 = fs.readFileSync(designMd, 'utf8');
  assert.match(text2, /压迫、高墙、潮湿/);
  assert.doesNotMatch(text2, /光、压迫/);
  assert.equal(text2.split(conceptArt.KEYWORDS_START).length - 1, 1, '仍只有一节');

  delete doc.bubble.nodes[0].concept.keywords;
  fs.writeFileSync(levelJson, JSON.stringify(doc, null, 2), 'utf8');
  conceptArt.syncKeywords(levelJson);
  const text3 = fs.readFileSync(designMd, 'utf8');
  assert.doesNotMatch(text3, /lw:concept-keywords/);
  assert.match(text3, /## 13\. 变更记录/);
});

test('图片库：换图拷新文件不覆盖旧图，只有 design 内相对路径可读；删气泡不删文件', () => {
  const { root, levelJson } = tmpProject();
  const src1 = path.join(root, 'a.png');
  const src2 = path.join(root, 'b.png');
  fs.writeFileSync(src1, Buffer.from('first-image-bytes'));
  fs.writeFileSync(src2, Buffer.from('second-image-bytes'));
  const one = conceptArt.importImage(levelJson, 'f-N1', src1);
  assert.equal(one.ok, true);
  assert.match(one.image, /^\.\.\/design\/L01_概念图\/f-N1_\d{8}-\d{6}\.png$/);
  const abs1 = conceptArt.resolveStoredImage(levelJson, one.image);
  assert.equal(fs.readFileSync(abs1, 'utf8'), 'first-image-bytes');
  const two = conceptArt.importImage(levelJson, 'f-N1', src2);
  assert.equal(two.ok, true);
  assert.notEqual(two.image, one.image, '换图用新文件名');
  assert.ok(fs.existsSync(abs1), '旧文件保留（备份找回）');
  assert.equal(fs.readFileSync(conceptArt.resolveStoredImage(levelJson, two.image), 'utf8'), 'second-image-bytes');
  assert.equal(conceptArt.importImage(levelJson, 'B1', path.join(root, 'x.txt')).ok, false);
  fs.writeFileSync(path.join(root, 'x.txt'), 'no');
  assert.equal(conceptArt.importImage(levelJson, 'B1', path.join(root, 'x.txt')).ok, false);
  const read = conceptArt.readImage(levelJson, one.image);
  assert.equal(read.ok, true);
  assert.match(read.dataUrl, /^data:image\/png;base64,/);
  assert.equal(conceptArt.resolveStoredImage(levelJson, '../../secret.png'), '', '越界路径拒绝');
  const ph = conceptArt.placeholderFile(levelJson, 'f-N1');
  assert.match(ph, /design[\\/]L01_概念图[\\/]f-N1_占位\.png$/);
});

test('缺 design.md：跳过不报错（不阻止保存）；level.json 不存在返回错误', () => {
  const { root, levelJson } = tmpProject();
  fs.rmSync(path.join(root, 'design', 'design.md'));
  const r = conceptArt.syncKeywords(levelJson);
  assert.equal(r.ok, true);
  assert.equal(r.skipped, true);
  const bad = conceptArt.syncKeywords(path.join(root, 'none.json'));
  assert.equal(bad.ok, false);
});

// 打开闸门 + 无改动保存：不是关卡数据不载入；内容没变（只差版本 / 时间）就不写盘、不 +1。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { isLevelDoc, LEVEL_SCHEMA } from '../src/shared/model.js';
import { cloneDoc, bumpVersion, contentSignature } from '../src/shared/edit.js';

const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const readJson = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const L01 = readJson('../../tests/fixtures/L01_Level.json');
const RULER = readJson('../../tests/fixtures/标尺_Ruler.json');

function slice(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `找不到 ${startMarker}`);
  const b = src.indexOf(endMarker, a);
  return b > a ? src.slice(a, b) : src.slice(a);
}

test('isLevelDoc：关卡通过；标尺规格 / 构建包 schema / 空值 / 数组都拒绝', () => {
  assert.equal(isLevelDoc(L01), true);
  assert.equal(isLevelDoc(RULER), false, '标尺规格不是关卡');
  assert.equal(isLevelDoc({ ...L01, schema: 'level-whitebox-build/1' }), false);
  assert.equal(isLevelDoc({ ...L01, schema: undefined }), false);
  assert.equal(isLevelDoc(null), false);
  assert.equal(isLevelDoc([]), false);
  assert.equal(LEVEL_SCHEMA, 'level-whitebox/1');
});

test('contentSignature：只差版本 / 更新时间不算改动；几何与阶段 6 开关算改动', () => {
  const saved = cloneDoc(L01);
  const same = cloneDoc(L01);
  bumpVersion(same, new Date('2026-12-11T23:00:00+08:00'));
  assert.equal(contentSignature(same), contentSignature(saved), '版本 / 更新时间不参与比较');

  const moved = cloneDoc(L01);
  moved.birdseye.shapes[0].aabb[1] += 1;
  assert.notEqual(contentSignature(moved), contentSignature(saved), '几何改动要算');

  const noConcept = cloneDoc(L01);
  noConcept.meta.conceptPlanEnabled = false;
  assert.notEqual(contentSignature(noConcept), contentSignature(saved), '阶段 6 开关要算（它也要保存）');
});

test('main.js：打开前先验 schema，通过后才赋 state.doc 并记下签名', () => {
  const load = slice(MAIN, 'function loadLevel(payload', 'async function openProject()');
  const guard = load.indexOf('if (!isLevelDoc(payload.doc))');
  assert.ok(guard >= 0, 'loadLevel 要先检查 isLevelDoc');
  assert.ok(guard < load.indexOf('state.doc = payload.doc;'), '检查要在赋值之前');
  assert.ok(load.includes('state.savedSignature = contentSignature(state.doc);'), '载入后要记下内容签名');
  assert.match(load, /schema 是[\s\S]*不是[\s\S]*LEVEL_SCHEMA/, '提示里要写明实际 schema');
});

test('main.js：保存前比对签名，没改动不 bumpVersion；保存成功后刷新签名', () => {
  const save = slice(MAIN, 'async function save() {', 'async function validateNow() {');
  const check = save.indexOf('contentSignature(state.doc) === state.savedSignature');
  assert.ok(check >= 0, 'save 要先比对内容签名');
  assert.ok(check < save.indexOf('bumpVersion('), '比对要在 bumpVersion 之前');
  assert.ok(save.includes("toast('没有改动，未写盘')"));
  assert.ok(save.includes('state.savedSignature = contentSignature(state.doc);'), '写盘成功后要刷新签名');
});

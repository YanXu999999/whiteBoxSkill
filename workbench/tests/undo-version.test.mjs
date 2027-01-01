// 撤销 / 重做只回退内容：版本号不能被历史快照带回旧值。
// 背景：构建包按 `meta.version` 判新旧；撤销后保存若复用旧号，旧包会被当成"最新"静默采用。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { cloneDoc, bumpVersion, carrySaveState } from '../src/shared/edit.js';

const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const L01 = JSON.parse(readFileSync(new URL('../../tests/fixtures/L01_Level.json', import.meta.url), 'utf8'));

function slice(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `找不到 ${startMarker}`);
  const b = src.indexOf(endMarker, a);
  return b > a ? src.slice(a, b) : src.slice(a);
}

test('撤销：快照里的旧版本号不会带回来，下一次保存继续 +1', () => {
  const loaded = cloneDoc(L01);                       // 载入时 v1
  const edited = cloneDoc(L01);                       // 建完构件、保存后 v2
  edited.birdseye.shapes.push({ id: 'S99', areaId: 'A1', kind: 'wall', aabb: [1, 2, 1, 2, 0, 1] });
  bumpVersion(edited, new Date('2026-12-11T23:00:00+08:00'));
  assert.equal(edited.meta.version, 2);

  const restored = carrySaveState(cloneDoc(loaded), edited);   // 撤销恢复的是 v1 的快照
  assert.equal(restored.meta.version, 2, '撤销后仍应是最近保存的版本号');
  assert.equal(restored.meta.updatedAt, edited.meta.updatedAt);
  bumpVersion(restored, new Date('2026-12-11T23:01:00+08:00'));
  assert.equal(restored.meta.version, 3, '撤销后保存必须继续 +1，不能复用 2');
});

test('撤销 / 重做都先接上当前版本号，再重建', () => {
  for (const [name, end] of [
    ['function undo() {', 'function redo() {'],
    ['function redo() {', 'function deleteSelection() {'],
  ]) {
    const block = slice(MAIN, name, end);
    assert.ok(block.includes('const current = state.doc;'), `${name} 要先记下当前文档`);
    assert.ok(block.includes('carrySaveState(state.doc, current);'), `${name} 要保留当前版本号`);
    assert.ok(
      block.indexOf('carrySaveState(state.doc, current);') < block.indexOf('rebuild();'),
      `${name} 要在重建前接上版本号`,
    );
  }
});

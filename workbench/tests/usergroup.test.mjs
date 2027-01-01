// 用户编组（PLAN §10.3.5）的纯逻辑：成组 / 解散 / 改名 / 展开 / 清理。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  groupsOf, groupById, nextGroupId, nextGroupName, groupOfUnit, expandUnit,
  addGroup, removeGroup, renameGroup, pruneGroups, groupSummary, unitsInOtherGroup,
} from '../src/shared/usergroup.js';

function blankDoc() {
  return { birdseye: { shapes: [], markers: [], tools: [] } };
}

const room = { type: 'group', id: 'room:1' };
const bridge = { type: 'group', id: 'bridge:2' };
const bare = { type: 'shape', id: 'S9' };

test('成组：自动编号与默认名，成员去重后落进 birdseye.groups', () => {
  const doc = blankDoc();
  const out = addGroup(doc, [room, bridge]);
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.group.id, 'G1');
  assert.equal(out.group.name, '组 1');
  assert.deepEqual(groupsOf(doc).map((g) => g.id), ['G1']);
  const second = addGroup(doc, [bare]);
  assert.equal(second.group.id, 'G2');
  assert.equal(second.group.name, '组 2');
});

test('成组：一个单位只许在一个组里；重复 / 空集合拒绝', () => {
  const doc = blankDoc();
  assert.equal(addGroup(doc, [room]).ok, true);
  const again = addGroup(doc, [room, bare]);
  assert.equal(again.ok, false);
  assert.match(again.reason, /已经编过组/);
  const dup = addGroup(doc, [bare, bare]);
  assert.equal(dup.ok, false);
  assert.match(dup.reason, /两次/);
  assert.equal(addGroup(doc, []).ok, false);
  assert.equal(groupsOf(doc).length, 1, '失败不会留下半个组');
});

test('groupOfUnit / expandUnit：点任一件 → 整组成员', () => {
  const doc = blankDoc();
  addGroup(doc, [room, bridge, bare], { name: '断墙+桥' });
  assert.equal(groupOfUnit(doc, room).id, 'G1');
  assert.equal(groupOfUnit(doc, { type: 'shape', id: 'nope' }), null);
  assert.deepEqual(expandUnit(doc, bridge), [room, bridge, bare]);
  assert.deepEqual(expandUnit(doc, { type: 'shape', id: 'X1' }), [{ type: 'shape', id: 'X1' }]);
  assert.deepEqual(expandUnit(doc, null), []);
});

test('unitsInOtherGroup：返回被占用的那些单位', () => {
  const doc = blankDoc();
  addGroup(doc, [room]);
  assert.deepEqual(unitsInOtherGroup(doc, [room, bare]), [room]);
  assert.deepEqual(unitsInOtherGroup(doc, [bare]), []);
});

test('改名 / 解散：空名拒绝；解散后 birdseye.groups 清空并删键', () => {
  const doc = blankDoc();
  addGroup(doc, [room]);
  assert.match(renameGroup(doc, 'G1', '   ').reason, /不能为空/);
  assert.equal(renameGroup(doc, 'G1', '  入口区  ').ok, true);
  assert.equal(groupById(doc, 'G1').name, '入口区');
  const out = removeGroup(doc, 'G1');
  assert.equal(out.ok, true);
  assert.equal(groupById(doc, 'G1'), null);
  assert.equal('groups' in doc.birdseye, false, '最后一组解散后不留空数组');
  assert.match(removeGroup(doc, 'G1').reason, /没有/);
});

test('pruneGroups：成员没了就从组里拿掉；一件不剩就把组删掉', () => {
  const doc = blankDoc();
  addGroup(doc, [room, bare]);
  const shapes = [
    { id: 'S1', group: 'room:1' },
    { id: 'S2', group: 'bridge:2' },
  ];
  // S9 不在了 → 拿掉；room:1 还有 S1 → 保留
  const first = pruneGroups(doc, shapes);
  assert.equal(first.changed, true);
  assert.deepEqual(groupById(doc, 'G1').members, [room]);
  // 房间也没了 → 整组删掉
  const second = pruneGroups(doc, [{ id: 'S2', group: 'bridge:2' }]);
  assert.equal(second.changed, true);
  assert.equal(groupById(doc, 'G1'), null);
  // 没变化时不动
  const third = pruneGroups(doc, []);
  assert.equal(third.changed, false);
});

test('摘要：名字 + 件数 + 分类', () => {
  const doc = blankDoc();
  const { group } = addGroup(doc, [room, bridge]);
  assert.equal(groupSummary(group, ['房间 1', '桥 1']), '组 1 · 2 件（房间 1 · 桥 1）');
  assert.equal(groupSummary(group, []), '组 1 · 2 件');
  assert.equal(groupSummary(null, []), '');
});

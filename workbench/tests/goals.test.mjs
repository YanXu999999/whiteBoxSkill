import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GOAL_DEFAULT_HEIGHT, goalDesignOf, longTermOf, midHeightOf, midGoalsOf, findMidGoal,
  normalizeGoalPos, midGoalText, midGoalPos, nextMidGoalId, midGoalDisplayNo, midGoalLabel,
  goalOuterRect, goalPosOutside, goalPositionCheck,
  guideMidGoalIdOf, guidesForMidGoal, setGuideMidGoal,
  midGoalDraftProblems, goalDesignDraftIssues, goalDesignComplete,
  setLongTerm, setMidHeight, addMidGoal, setMidGoalText, setMidGoalPos,
  removeMidGoal, moveMidGoalToIndex, moveMidGoalToTarget,
} from '../src/shared/goals.js';
import { autoStatusOf, expandStageCheck, STAGE_CHECKLIST } from '../src/shared/stagecheck.js';

function baseDoc() {
  return {
    meta: { levelId: 'T01', name: '测试关' },
    areas: [
      { id: 'A1', aabb: [0, 30, -10, 10, 0, 8] },
      { id: 'A2', aabb: [40, 60, -20, 20, 0, 12] },
    ],
    guides: [
      { id: 'G1', name: '甲', verdict: 'valid', pos: [1, 1, 0], children: [] },
      { id: 'G2', name: '乙', verdict: 'pending', pos: [2, 2, 0], children: [] },
      { id: 'G3', name: '丙', verdict: 'invalid', verdictNote: '太暗', pos: [3, 3, 0], children: [] },
    ],
  };
}

test('缺省 goalDesign：空草稿 + 默认 20 米；老关卡照常', () => {
  const doc = baseDoc();
  assert.equal(goalDesignOf(doc), null);
  assert.equal(longTermOf(doc), '');
  assert.equal(midHeightOf(doc), GOAL_DEFAULT_HEIGHT);
  assert.equal(midHeightOf(doc), 20);
  assert.deepEqual(midGoalsOf(doc), []);
  assert.deepEqual(goalDesignDraftIssues(doc), ['长期目标为空', '还没有中期目标']);
  assert.equal(goalDesignComplete(doc), false);
});

test('长期目标：一句话、换行折成空格、空 = 留空；高度可改且拒坏值', () => {
  const doc = baseDoc();
  assert.equal(setLongTerm(doc, '  让玩家\n 学会看风向  ').ok, true);
  assert.equal(longTermOf(doc), '让玩家 学会看风向');
  assert.equal(setLongTerm(doc, '').ok, true);
  assert.equal(longTermOf(doc), '');
  assert.equal('longTerm' in doc.goalDesign, false);

  assert.equal(setMidHeight(doc, 12.5).ok, true);
  assert.equal(midHeightOf(doc), 12.5);
  assert.equal(setMidHeight(doc, 0).ok, true);
  assert.equal(midHeightOf(doc), 0);
  for (const bad of ['', 'abc', -1, NaN, Infinity, null]) {
    assert.equal(setMidHeight(doc, bad).ok, false);
  }
  assert.equal(midHeightOf(doc), 0);
  // 坏值按默认 20 读
  doc.goalDesign.midHeight = 'x';
  assert.equal(midHeightOf(doc), 20);
  doc.goalDesign.midHeight = -5;
  assert.equal(midHeightOf(doc), 20);
});

test('整关最外矩形：跨楼层取并包；点必须在矩形之外', () => {
  const doc = baseDoc();
  assert.deepEqual(goalOuterRect(doc), { xmin: 0, xmax: 60, ymin: -20, ymax: 20 });
  assert.equal(goalPosOutside(doc, [0, 5, 0]), false);
  assert.equal(goalPosOutside(doc, [30, 0, 0]), false);
  assert.equal(goalPosOutside(doc, [61, 0, 0]), true);
  assert.equal(goalPosOutside(doc, [-0.01, 0, 0]), true);
  assert.equal(goalPosOutside(doc, [30, 20.01, 0]), true);
  assert.equal(goalPositionCheck(doc, [30, 0, 0]).ok, false);
  assert.match(goalPositionCheck(doc, [30, 0, 0]).reason, /地图/);
  assert.equal(goalPositionCheck(doc, [80, 0, 0]).ok, true);
  // 没有区域时看概括图构件；都没有就放行
  const noArea = { birdseye: { shapes: [{ aabb: [0, 10, 0, 10, 0, 4] }] } };
  assert.deepEqual(goalOuterRect(noArea), { xmin: 0, xmax: 10, ymin: 0, ymax: 10 });
  assert.equal(goalPosOutside(noArea, [5, 5, 0]), false);
  assert.equal(goalPosOutside({}, [5, 5, 0]), true);
});

test('新增 / 改文字 / 改位置：位置自动规整，空文字可留空', () => {
  const doc = baseDoc();
  const a = addMidGoal(doc, [80, 5, 0]);
  assert.equal(a.ok, true);
  assert.equal(a.id, 'MG1');
  assert.deepEqual(findMidGoal(doc, 'MG1').pos, [80, 5, 0]);
  assert.equal(midGoalText(findMidGoal(doc, 'MG1')), '');
  assert.equal(nextMidGoalId(doc), 'MG2');
  assert.equal(midGoalDisplayNo(doc, 'MG1'), '01');
  assert.equal(midGoalLabel(doc, 'MG1'), '中期目标 01');
  assert.equal(addMidGoal(doc, 'nope').ok, false);
  assert.deepEqual(normalizeGoalPos([1.23456, 2]), [1.235, 2, 0]);

  assert.equal(setMidGoalText(doc, 'MG1', '  第一行\n第二行  ').ok, true);
  assert.equal(midGoalText(findMidGoal(doc, 'MG1')), '第一行\n第二行');
  assert.equal(setMidGoalPos(doc, 'MG1', [90.12345, -30, 0]).ok, true);
  assert.deepEqual(midGoalPos(findMidGoal(doc, 'MG1')), [90.123, -30, 0]);
  assert.equal(setMidGoalPos(doc, 'MG1', [0, 0, 0]).ok, true, '写操作只校验形状；内外由交互/校验管');
  assert.equal(setMidGoalPos(doc, 'MG1', [0]).ok, false);
  assert.equal(setMidGoalText(doc, 'MG1', '').ok, true);
  assert.equal(midGoalText(findMidGoal(doc, 'MG1')), '');

  // 新增第二条、标签随队列顺序变
  const b = addMidGoal(doc, [-30, 0, 0], '第二条');
  assert.equal(b.id, 'MG2');
  assert.equal(midGoalLabel(doc, 'MG2'), '中期目标 02');
});

test('短期目标 = 引导项：单归属；改挂 / 解绑退回待检查', () => {
  const doc = baseDoc();
  addMidGoal(doc, [80, 0, 0], '一');
  addMidGoal(doc, [90, 0, 0], '二');
  let out = setGuideMidGoal(doc, 'G1', 'MG1');
  assert.equal(out.ok, true);
  assert.equal(out.reset, true);
  assert.equal(doc.guides[0].verdict, 'pending');
  assert.equal(guideMidGoalIdOf(doc.guides[0]), 'MG1');
  assert.equal(guidesForMidGoal(doc, 'MG1').length, 1);

  // G2 本来 pending：挂上不产生 reset
  out = setGuideMidGoal(doc, 'G2', 'MG1');
  assert.equal(out.reset, false);
  assert.equal(guidesForMidGoal(doc, 'MG1').length, 2);

  // G3 已挂 MG1 再挂 MG2：直接改挂；从 valid/invalid 都回 pending
  setGuideMidGoal(doc, 'G3', 'MG1');
  doc.guides[2].verdict = 'valid';
  out = setGuideMidGoal(doc, 'G3', 'MG2');
  assert.equal(out.moved, true);
  assert.equal(out.from, 'MG1');
  assert.equal(out.to, 'MG2');
  assert.equal(out.reset, true);
  assert.equal(doc.guides[2].midGoalId, 'MG2');
  assert.equal(doc.guides[2].verdict, 'pending');
  assert.equal(guidesForMidGoal(doc, 'MG1').length, 2);
  assert.equal(guidesForMidGoal(doc, 'MG2').length, 1);

  // 解绑
  doc.guides[0].verdict = 'valid';
  out = setGuideMidGoal(doc, 'G1', '');
  assert.equal(out.ok, true);
  assert.equal('midGoalId' in doc.guides[0], false);
  assert.equal(doc.guides[0].verdict, 'pending');

  // 挂到不存在的中期目标：拒绝，不改
  assert.equal(setGuideMidGoal(doc, 'G1', 'MG9').ok, false);
  assert.equal('midGoalId' in doc.guides[0], false);
});

test('待补清单与定稿：缺文字 / 缺位置 / 没挂引导项都会列出来', () => {
  const doc = baseDoc();
  setLongTerm(doc, '一句话');
  const a = addMidGoal(doc, [80, 0, 0]);
  setMidGoalText(doc, a.id, '一段体验');
  assert.deepEqual(midGoalDraftProblems(doc, findMidGoal(doc, a.id)), ['没挂引导项']);
  setGuideMidGoal(doc, 'G1', a.id);
  assert.equal(goalDesignComplete(doc), true);
  assert.deepEqual(goalDesignDraftIssues(doc), []);

  const b = addMidGoal(doc, [90, 0, 0]);
  assert.deepEqual(goalDesignDraftIssues(doc), ['中期目标 02 缺文字', '中期目标 02 没挂引导项']);
  setMidGoalText(doc, b.id, '第二条');
  assert.deepEqual(goalDesignDraftIssues(doc), ['中期目标 02 没挂引导项']);
  // 位置在内部：算缺项
  setMidGoalPos(doc, b.id, [30, 0, 0]);
  assert.deepEqual(goalDesignDraftIssues(doc), ['中期目标 02 位置不在地图外', '中期目标 02 没挂引导项']);
  setMidGoalPos(doc, b.id, [90, 0, 0]);
  setGuideMidGoal(doc, 'G2', b.id);
  assert.equal(goalDesignComplete(doc), true);
});

test('删除中期目标：名下引导项保留、解除关联、回待检查', () => {
  const doc = baseDoc();
  addMidGoal(doc, [80, 0, 0], '一');
  addMidGoal(doc, [90, 0, 0], '二');
  setGuideMidGoal(doc, 'G1', 'MG1');
  doc.guides[0].verdict = 'valid';
  setGuideMidGoal(doc, 'G2', 'MG1');
  setGuideMidGoal(doc, 'G3', 'MG2');
  const out = removeMidGoal(doc, 'MG1');
  assert.equal(out.ok, true);
  assert.deepEqual(out.guides.sort(), ['G1', 'G2']);
  assert.deepEqual(out.resetGuides, ['G1']);
  assert.equal(doc.guides.length, 3);
  assert.equal('midGoalId' in doc.guides[0], false);
  assert.equal(doc.guides[0].verdict, 'pending');
  assert.equal('midGoalId' in doc.guides[1], false);
  assert.equal(doc.guides[2].midGoalId, 'MG2');
  assert.equal(findMidGoal(doc, 'MG1'), null);
  assert.equal(findMidGoal(doc, 'MG2').id, 'MG2');
  assert.equal(removeMidGoal(doc, 'MG1').ok, false);
});

test('队列顺序可调：按下标 / 拖到另一条；标签随顺序变', () => {
  const doc = baseDoc();
  addMidGoal(doc, [80, 0, 0], 'A');
  addMidGoal(doc, [81, 0, 0], 'B');
  addMidGoal(doc, [82, 0, 0], 'C');
  assert.equal(moveMidGoalToIndex(doc, 'MG1', 1).ok, true);
  assert.deepEqual(midGoalsOf(doc).map((m) => m.text), ['B', 'A', 'C']);
  assert.equal(midGoalLabel(doc, 'MG1'), '中期目标 02');
  assert.equal(moveMidGoalToTarget(doc, 'MG3', 'MG2').ok, true);
  assert.deepEqual(midGoalsOf(doc).map((m) => m.text), ['C', 'B', 'A']);
  assert.equal(moveMidGoalToIndex(doc, 'MG2', 99).ok, true);
  assert.deepEqual(midGoalsOf(doc).map((m) => m.text), ['C', 'A', 'B']);
  assert.equal(moveMidGoalToIndex(doc, 'MG2', 2).unchanged, true);
  assert.equal(moveMidGoalToIndex(doc, 'MG9', 1).ok, false);
  assert.equal(moveMidGoalToTarget(doc, 'MG1', 'MG9').ok, false);
});

test('坏数据只读兜底，不抛错', () => {
  assert.equal(longTermOf({ goalDesign: { longTerm: 123 } }), '');
  assert.deepEqual(midGoalsOf({ goalDesign: { midGoals: 'x' } }), []);
  assert.deepEqual(midGoalsOf({ goalDesign: { midGoals: [null, 1, { id: 'MG1' }] } }).map((m) => m.id), ['MG1']);
  assert.equal(midHeightOf({ goalDesign: { midHeight: true } }), 20);
  assert.equal(nextMidGoalId({ goalDesign: { midGoals: [{ id: 'MG1' }, { id: 'MG3' }] } }), 'MG2');
});

test('阶段 13 目标设计条目：齐全才算自动完成；缺项只出待补（不算完成）', () => {
  const item = STAGE_CHECKLIST.stages.find((s) => s.id === 's13').items.find((it) => it.id === 's13-goals');
  assert.ok(item);
  assert.equal(item.auto, 'goals');
  assert.equal(expandStageCheck(baseDoc()).some((it) => it.id === 's13-goals'), true);
  const doc = baseDoc();
  assert.equal(autoStatusOf(item, doc, null), null);
  setLongTerm(doc, '一句话');
  addMidGoal(doc, [80, 0, 0], '一段体验');
  assert.equal(autoStatusOf(item, doc, null), null, '还没挂引导项不算完成');
  setGuideMidGoal(doc, 'G1', 'MG1');
  assert.deepEqual(autoStatusOf(item, doc, null), { status: 'done' });
  setMidGoalPos(doc, 'MG1', [0, 0, 0]);
  assert.equal(autoStatusOf(item, doc, null), null, '位置在地图内不算完成');
});

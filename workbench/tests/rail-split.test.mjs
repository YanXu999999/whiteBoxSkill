// 白盒左栏上下分隔条（2026-12-16）：拖动改上方工具区高度、上下都有下限、偏好进 session。
// 纯计算 + 源码契约，不需要 Electron。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { railSplitRange, clampRailTop, RAIL_SPLIT_MIN_TOP, RAIL_SPLIT_MIN_BOTTOM } from '../src/renderer/rail-split.js';
import { normalizeSession, sessionFromState, readSession, writeSession } from '../src/renderer/session.js';

const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const INDEX_SRC = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
const CSS_SRC = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

test('高度范围：常规窗口里上方 ≥ 120、下方 ≥ 140，拖动不会把任一边挤没', () => {
  const range = railSplitRange(1313);
  assert.equal(range.min, RAIL_SPLIT_MIN_TOP);
  assert.equal(range.max, 1313 - RAIL_SPLIT_MIN_BOTTOM);
  for (const total of [1, 10, 100, 240, 260, 400, 700, 1313, 2400]) {
    const r = railSplitRange(total);
    assert.ok(r.min >= 0 && r.max >= r.min, `范围合法 total=${total}`);
    assert.ok(r.max <= total, `max 不超过 total=${total}`);
    assert.ok(r.min <= Math.ceil(total * 0.45) + 1, `小窗口不硬要下限 total=${total}`);
    assert.ok(total - r.max <= Math.ceil(total * 0.45) + 1, `下方同样保留 total=${total}`);
  }
  assert.deepEqual(railSplitRange(0), { min: 0, max: 0 });
  assert.deepEqual(railSplitRange(-50), { min: 0, max: 0 });
  assert.deepEqual(railSplitRange(NaN), { min: 0, max: 0 });
});

test('夹取高度：越界回到上下限，四舍五入；坏值给下限', () => {
  const range = railSplitRange(1000); // 120 .. 860
  assert.equal(clampRailTop(500.4, range), 500);
  assert.equal(clampRailTop(1, range), 120);
  assert.equal(clampRailTop(99999, range), 860);
  assert.equal(clampRailTop(NaN, range), 120);
  assert.equal(clampRailTop('300', range), 300);
  assert.equal(clampRailTop(500, null), 0);
});

test('会话：railTop 进白名单并往返；坏值丢掉，不影响别的偏好', () => {
  assert.equal(normalizeSession({ railTop: 420.6, railLayout: 2 }).railTop, 421);
  assert.equal(normalizeSession({ railLayout: 2 }).railLayout, undefined, '没有 railTop 就不带版本号');
  assert.equal(normalizeSession({ railTop: 420.6 }).railTop, undefined, '旧版 railTop 含义不同，丢掉');
  for (const bad of [0, -3, '400', null, NaN, Infinity]) {
    const got = normalizeSession({ railTop: bad, railLayout: 2 });
    assert.equal(got.railTop, undefined, `坏值 ${String(bad)} 丢掉`);
    assert.equal(got.railLayout, undefined, `坏值 ${String(bad)} 不带版本号`);
  }
  assert.equal(sessionFromState({ stage: '13', railTop: 333.4 }).railTop, 333);
  assert.equal(sessionFromState({ stage: '13' }).railTop, undefined);
  assert.equal(sessionFromState({ stage: '13', railTab: 'content' }).railTab, 'content');
  assert.equal(normalizeSession({ railTab: 'nope' }).railTab, undefined, 'railTab 只认三个切页');
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const state = { stage: '13', railTop: 555, collapsedSections: ['overview.fields'] };
  assert.equal(writeSession(storage, state), true);
  const back = readSession(storage);
  assert.equal(back.railTop, 555);
  assert.deepEqual(back.collapsedSections, ['overview.fields']);
});

test('index：分隔条夹在上方工具区与 .rail-scroll 之间，默认隐藏；上下两截的容器不动', () => {
  const iTool = INDEX_SRC.indexOf('id="toolRail"');
  const iSplit = INDEX_SRC.indexOf('id="railSplitter"');
  const iScroll = INDEX_SRC.indexOf('class="rail-scroll"');
  assert.ok(iTool >= 0 && iSplit > iTool && iScroll > iSplit, 'toolRail → railSplitter → rail-scroll');
  const tagOpen = INDEX_SRC.lastIndexOf('<div', iSplit);
  const tag = INDEX_SRC.slice(tagOpen, INDEX_SRC.indexOf('>', iSplit));
  assert.match(tag, /class="rail-splitter hidden"/, '默认隐藏，applyLayout 按白盒页签显示');
  assert.match(tag, /role="separator"/);
  assert.match(tag, /aria-orientation="horizontal"/);
  assert.match(tag, /tabindex="0"/, '可聚焦，支持键盘微调');
  const scroll = INDEX_SRC.slice(iScroll, INDEX_SRC.indexOf('id="railFoot"'));
  assert.match(scroll, /id="figRail"[\s\S]*id="contentRail"[\s\S]*id="docTocRail"/, '原有三块顺序不变');
});

test('样式：分隔条用上下拖的光标 / 悬停高亮；定高后上方整截可滚，旧的内部高度上限让位', () => {
  const split = CSS_SRC.slice(CSS_SRC.indexOf('\n.rail-splitter {'), CSS_SRC.indexOf('body.rail-split-dragging'));
  assert.match(split, /cursor:\s*row-resize/);
  assert.match(split, /touch-action:\s*none/);
  assert.match(split, /\.rail-splitter:hover::before[\s\S]*background:\s*var\(--accent-line\)/, '悬停时线变亮');
  assert.match(CSS_SRC, /\.rail\.rail-split-fixed #toolRail \{[\s\S]*?flex:\s*0 0 var\(--rail-top-h\)[\s\S]*?overflow-y:\s*auto/);
  assert.match(CSS_SRC, /\.rail\.rail-split-fixed \.terrain-scroll \{[^}]*max-height:\s*none; overflow:\s*visible; \}/);
  assert.match(CSS_SRC, /\.rail\.rail-split-fixed \.ref-layer-scroll \{[^}]*max-height:\s*none; overflow:\s*visible; \}/);
  assert.match(CSS_SRC, /#app\[data-mode="whitebox"\] \.rail \.terrain-rail \{ border-bottom: 0; \}/, '旧底线收掉，由分隔条画线');
  assert.match(CSS_SRC, /body\.rail-split-dragging[\s\S]*cursor:\s*row-resize !important/);
  assert.match(CSS_SRC, /\.rail-foot \{\s*flex: 0 0 auto;/, '底脚不参与收缩：拖动时它的高度不能跟着变，否则可用范围会抖');
});

test('接线：白盒才显示分隔条，指针拖动 / 键盘微调都走同一套 state.railTop 并保存', () => {
  const layout = MAIN_SRC.slice(MAIN_SRC.indexOf('function applyLayout()'), MAIN_SRC.indexOf('function railSplitSpace()'));
  assert.match(layout, /\$\('railSplitter'\)\.classList\.toggle\('hidden', !canvasMode\)/);
  assert.match(layout, /applyRailTopStyle\(\)/);
  assert.match(MAIN_SRC, /import \{ railSplitRange, clampRailTop, RAIL_SPLIT_STEP \} from '\.\/rail-split\.js';/);
  assert.match(MAIN_SRC, /railTop: null/, '默认不写死高度');
  assert.match(MAIN_SRC, /\$\('railSplitter'\)\.addEventListener\('pointerdown', startRailTopDrag\)/);
  assert.match(MAIN_SRC, /\$\('railSplitter'\)\.addEventListener\('pointermove', moveRailTopDrag\)/);
  assert.match(MAIN_SRC, /\$\('railSplitter'\)\.addEventListener\('pointerup'/);
  assert.match(MAIN_SRC, /\$\('railSplitter'\)\.addEventListener\('pointercancel'/);
  assert.match(MAIN_SRC, /\$\('railSplitter'\)\.addEventListener\('keydown', nudgeRailTop\)/);
  const move = MAIN_SRC.slice(MAIN_SRC.indexOf('function moveRailTopDrag('), MAIN_SRC.indexOf('function endRailTopDrag('));
  assert.match(move, /railTopDrag\.startTop \+ dy, railTopDrag\.range/, '跟手位移 = 起始高度 + 鼠标位移');
  assert.match(move, /state\.railTop = railTopDrag\.last/);
  assert.match(move, /applyRailTopStyle\(\)/);
  const end = MAIN_SRC.slice(MAIN_SRC.indexOf('function endRailTopDrag('), MAIN_SRC.indexOf('function nudgeRailTop('));
  assert.match(end, /if \(cancelled \|\| !drag\.moved\)/, '没拖动 / 取消 = 还原');
  assert.match(end, /state\.railTop = drag\.last;[\s\S]*persistSession\(\);/);
  assert.match(MAIN_SRC, /if \(Number\.isFinite\(session\.railTop\) && session\.railTop > 0\) state\.railTop = session\.railTop;/);
  assert.match(MAIN_SRC, /window\.addEventListener\('resize', \(\) => \{[\s\S]*?applyRailTopStyle\(\);/);
});

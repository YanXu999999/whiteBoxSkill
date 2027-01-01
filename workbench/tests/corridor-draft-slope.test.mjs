// TASK-036：通道坡度「边画边填」——草稿点带累计爬升、起草期 / 3D 画完后的坡度输入、拖柄保留高度。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { draftPoint, segmentSlope, applySegmentSlope } from '../src/shared/corridor-slope.js';
import {
  createCorridor, findTool, setCorridorPath,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [0, 30, 0, 20, 0, 12], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const STYLE = read('../src/renderer/style.css');

function blankDoc() {
  return {
    meta: { levelId: 'T02', name: '通道起草坡度', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: 3, ...extra };
}

function slice(src, from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, '找不到 ' + from);
  const b = to ? src.indexOf(to, a) : -1;
  return b > a ? src.slice(a, b) : src.slice(a);
}

/** 与两个视图里落点那行同款的规则：新点高度 = 上个点高度 + 上一段已填的爬升（没填就是 +0）。 */
function pushDraftPoint(points, xy) {
  const prev = points[points.length - 1];
  const prevRise = Number.isFinite(Number(prev[2])) ? Number(prev[2]) : 0;
  const next = [xy[0], xy[1], prevRise];
  return points.concat([next]);
}

// ---------------- 草稿点第三分量（相对起点的累计爬升） ----------------

test('草稿点：起点恒为 0，落点沿用上个点的高度（上一段没填就是 +0）', () => {
  let points = [[0, 0, 0]];
  points = pushDraftPoint(points, [10, 0]);
  assert.deepEqual(points, [[0, 0, 0], [10, 0, 0]]);
  points = pushDraftPoint(points, [20, 0]);
  assert.deepEqual(points, [[0, 0, 0], [10, 0, 0], [20, 0, 0]]);
  // 两个视图的落点都按这套写：起点 [x, y, 0]，后续点用 prevRise。
  assert.ok(VIEW2D.includes('[first[0], first[1], 0]'));
  assert.ok(VIEW2D.includes('[next[0], next[1], prevRise]'));
  assert.ok(VIEW3D.includes('[first[0], first[1], 0]'));
  assert.ok(VIEW3D.includes('[next[0], next[1], prevRise]'));
});

test('草稿点：填了坡度的段爬到新高度，再落点后下一段从那个高度继续（不是回落）', () => {
  const path = [[0, 0, 0], [10, 0, 0]];
  const up = applySegmentSlope(path, 0, { kind: 'rise', value: 2 });
  assert.equal(up.ok, true);
  assert.equal(up.path[1][2], 2);
  const grown = pushDraftPoint(up.path, [20, 0]);
  assert.equal(grown[2][2], 2, '新点沿上个点高度');
  assert.equal(segmentSlope(grown[1], grown[2]).rise, 0, '下一段默认仍平');
});

// ---------------- 起草期改坡度：只动最后一段 / 非法值拒绝 ----------------

test('applySegmentSlope 作用在草稿点：只动本段终点与后续点，前面各点不动', () => {
  const draft = [[0, 0, 0], [10, 0, 0], [20, 0, 0], [30, 0, 0]];
  const out = applySegmentSlope(draft, 0, { kind: 'rise', value: 2 });
  assert.equal(out.ok, true);
  assert.deepEqual(out.path[0], [0, 0, 0]);
  assert.equal(out.path[1][2], 2);
  assert.equal(out.path[2][2], 2, '后续点整体平移');
  assert.equal(out.path[3][2], 2);
  assert.deepEqual(draft, [[0, 0, 0], [10, 0, 0], [20, 0, 0], [30, 0, 0]], '不改入参');
});

test('applySegmentSlope 作用在最后一段：只抬这一段，前面高度原样', () => {
  const draft = [[0, 0, 0], [10, 0, 3], [20, 0, 3]];
  const out = applySegmentSlope(draft, 1, { kind: 'angle', value: 30 });
  assert.equal(out.ok, true);
  assert.equal(out.path[1][2], 3, '本段起点不动');
  assert.ok(Math.abs(out.path[2][2] - (3 + 10 * Math.tan(Math.PI / 6))) < 1e-6, '终点 = 起点 + run × tan30');
});

test('applySegmentSlope 拒绝非法值：超 ±44° / 零长度段 / 非数字，草稿原样', () => {
  const draft = [[0, 0, 0], [10, 0, 0]];
  const before = JSON.parse(JSON.stringify(draft));
  assert.equal(applySegmentSlope(draft, 0, { kind: 'angle', value: 45 }).ok, false);
  assert.equal(applySegmentSlope(draft, 0, { kind: 'rise', value: 100 }).ok, false);
  assert.equal(applySegmentSlope(draft, 0, { kind: 'angle', value: '20' }).ok, false);
  assert.equal(applySegmentSlope([[0, 0, 0], [0, 0, 0]], 0, { kind: 'angle', value: 10 }).ok, false);
  assert.deepEqual(draft, before);
});

// ---------------- finishPath payload / 建通道映射 ----------------

test('finishPath payload 带第三分量：2D 保留 closed，3D 不带 closed', () => {
  const fin2d = slice(VIEW2D, 'function finishPath() {', 'function cancelPath() {');
  assert.ok(fin2d.includes("Number.isFinite(Number(p[2])) ? Number(p[2]) : 0"));
  assert.ok(fin2d.includes('closed'));
  const fin3d = slice(VIEW3D, 'function finishPath() {', 'function cancelPath() {');
  assert.ok(fin3d.includes("Number.isFinite(Number(p[2])) ? Number(p[2]) : 0"));
  assert.ok(!fin3d.includes('closed'), '3D 的 onCreate 不带 closed');
});

test('createToolFromCanvas：草稿爬升映射成 ctx.z + rise（建成后保留坡度）', () => {
  const doc = blankDoc();
  const z = 8;
  const draft = [[2, 5, 0], [12, 5, 1.5]];
  const mapped = draft.map((p) => [p[0], p[1], z + (Number.isFinite(Number(p[2])) ? Number(p[2]) : 0)]);
  const res = createCorridor(doc, mapped, ctx({ z }));
  assert.equal(res.ok, true);
  const tool = findTool(doc, res.tool.id);
  assert.equal(tool.z, z);
  assert.ok(Math.abs(Number(tool.path[0][2]) - z) < 1e-6);
  assert.ok(Math.abs(Number(tool.path[1][2]) - (z + 1.5)) < 1e-6);
  assert.ok(Math.abs(segmentSlope(tool.path[0], tool.path[1]).rise - 1.5) < 1e-6);
  // main 里就是这一句：统一基准面（通道 / 桥都是起点高度 startZ）+ 草稿累计爬升。
  assert.ok(MAIN.includes('startZ + (Number.isFinite(Number(p[2])) ? Number(p[2]) : 0)'));
});

test('setCorridorPath 保留第三分量：拖端点 / 拖段不把坡度抹平', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5, 0], [12, 5, 1.5]], ctx({ z: 0 }));
  assert.equal(res.ok, true);
  const tool = findTool(doc, res.tool.id);
  const out = setCorridorPath(doc, tool.id, [[2, 5, 0], [14, 5, 1.5]], AREA);
  assert.equal(out.ok, true);
  const after = findTool(doc, tool.id);
  assert.ok(Math.abs(Number(after.path[0][2])) < 1e-6);
  assert.ok(Math.abs(Number(after.path[1][2]) - 1.5) < 1e-6);
  assert.ok(Math.abs(segmentSlope(after.path[0], after.path[1]).rise - 1.5) < 1e-6, '高度原样带着');
});

test('view2d 拖端点 / 拖段：orig 与交给主控的点都保留第三分量', () => {
  assert.ok(VIEW2D.includes('orig: pathPoints.map(pathPointWithZ)'));
  assert.ok(VIEW2D.includes('const points = orig.map(pathPointWithZ)'));
  assert.ok(VIEW2D.includes("return Number.isFinite(Number(p[2])) ? [p[0], p[1], Number(p[2])] : [p[0], p[1]];"));
});

// ---------------- 起草期坡度输入框（2D） ----------------

test('view2d 起草期坡度框：只给最后一段、提交走视图内的 applySegmentSlope', () => {
  assert.ok(VIEW2D.includes('data-slope-draft="1"'));
  assert.ok(VIEW2D.includes('applySegmentSlope(pathDraft.points, index, input)'));
  assert.ok(VIEW2D.includes('callbacks.onDraftSlope('));
  const draft = slice(VIEW2D, 'function paintDraftSlopeInput() {', 'function submitDraftSlope(');
  assert.ok(draft.includes('pathDraft.points.length - 2'), '只给最后一段');
  // 工具武装 / 起草时走起草期那一组，不与「选中通道」那组打架。
  assert.ok(VIEW2D.includes('if (tool || pathDraft) return paintDraftSlopeInput();'));
});

test('起草期坡度框吃掉 Enter / Escape（2D 与 3D 都吃掉，避免收工 / 取消整条草稿）', () => {
  const wire2d = slice(VIEW2D, 'function wireSlopeInputs() {', 'function paintPathDraft() {');
  assert.ok(wire2d.includes("event.key === 'Enter'"));
  assert.ok(wire2d.includes('isDraft'));
  assert.ok(wire2d.includes("event.key === 'Escape'"));
  const node3d = slice(VIEW3D, 'function buildSlopeNode(entry) {', 'function submitSlope(');
  assert.ok(node3d.includes("event.key === 'Enter'"));
  assert.ok(node3d.includes("event.key === 'Escape'"));
  assert.ok(node3d.includes('event.stopPropagation()'));
});

// ---------------- 3D 覆盖层与回调 ----------------

test('view3d 坡度覆盖层：独立层、不吃指针、节点按 key 复用', () => {
  assert.ok(VIEW3D.includes("slopeLayer.className = 'v3-slope-layer'"));
  assert.ok(VIEW3D.includes('host.appendChild(slopeLayer)'));
  assert.ok(!VIEW3D.includes('labelLayer.appendChild(slopeLayer)'), '不许塞进高度标注层');
  assert.ok(VIEW3D.includes("input.className = 'v3-slope-input'"));
  assert.ok(VIEW3D.includes('slopeNodes.get(entry.key)'));
  assert.ok(!slice(VIEW3D, 'function repositionSlopes(', 'function disposeGroup(').includes('replaceChildren'));
  assert.ok(STYLE.includes('.canvas3d .v3-slope-layer'));
  assert.ok(STYLE.includes('pointer-events: none'));
  assert.ok(STYLE.includes('.canvas3d .v3-slope { position: absolute; left: 0; top: 0; pointer-events: auto; }'));
});

test('view3d 画完后每段输入框走 onSegmentSlope；main 注册到 applySegmentSlope', () => {
  assert.ok(VIEW3D.includes("callbacks.onSegmentSlope(wrap.getAttribute('data-tool-id'), index, payload)"));
  assert.ok(VIEW3D.includes('repositionSlopes();'), 'updateCamera 末尾要重排');
  assert.ok(MAIN.includes('onSegmentSlope: (toolId, index, input) => applySegmentSlope(toolId, index, input, { keepCamera: true })'));
});

test('applySegmentSlope 带 opts：成功与失败两条路径都把 opts 传给 commitEdit / 3D 重排', () => {
  const fn = slice(MAIN, 'function applySegmentSlope(toolId, index, input, opts) {', '// ---------- 高度区间与楼层带保护');
  // 2026-12-13：2D 提交也保镜头 —— 调用点显式给 keepCamera，opts 仍然叠在上面（3D 传的照旧生效）。
  assert.equal((fn.match(/view3d\.setModel\(state\.model, state\.selection, \{ keepCamera: true, \.\.\.opts \}\)/g) || []).length, 2,
    '失败 + 成功各一次，且都保镜头');
  assert.ok(fn.includes('commitEdit(opts);'));
});

test('镜头保持：applyMove 与 3D 改坡度都显式传 keepCamera', () => {
  assert.ok(slice(MAIN, 'function applyMove(ref, delta) {', 'function undo() {').includes('commitEdit({ keepCamera: true });'));
  assert.ok(MAIN.includes('applySegmentSlope(toolId, index, input, { keepCamera: true })'));
});

test('view3d 起草预览按草稿点自己的高度抬升（hover 沿用最后一个点的高度）', () => {
  assert.ok(VIEW3D.includes('pathDraft.points.map((p) => toThree(p, p[2]))'));
  // 2026-12-13：起点高度可以由「第一点点中的构件」带出来（baseZ），没点中才用工具层高。
  assert.ok(VIEW3D.includes('const base = baseZ == null ? toolZ : baseZ;'), 'base = 起点高度 / 工具层高');
  assert.ok(VIEW3D.includes('base + extra + 0.06'), '预览按 base + 本点爬升抬升');
  assert.ok(VIEW3D.includes('toThree(pathDraft.hover, lastPoint ? lastPoint[2] : 0)'));
});

test('draftPoint 仍是纯二维（第三分量由视图包一层，签名不动）', () => {
  assert.deepEqual(draftPoint([3.37, 1.02], [0, 0], 0.1, false), [3.4, 1.0]);
  assert.equal(draftPoint([1, 1], [0, 0], 0.1, false).length, 2);
});

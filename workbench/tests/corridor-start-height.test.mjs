// 2026-12-13 用户口径：通道起点高度按「第一点点中的构件」取，视口底部按 TAB 切两个口径
//   ground（默认）= 仅以地面判断：房间 / 平台地面、桥面、窄檐、立方体 / 圆柱顶面（斜面不算）
//   any         = 以任意组件判断：墙顶 / 圆锥 / 门窗 / 栏杆……（斜面按落点那一处的高度）
// 这里锁三样：纯函数规则、2D / 3D 把起点高度带出去、主控 TAB 切换与底部提示的接线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  START_HEIGHT_MODE_ANY, START_HEIGHT_MODE_GROUND, START_HEIGHT_MODES,
  shapeStartHeight, startHeightMode, startHeightModeLabel,
} from '../src/shared/start-height.js';
import { makeObb, obbAabb } from '../src/shared/obb.js';

const VIEW2D = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const VIEW3D = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
const STYLE = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

/** 造一件最小的 shape：aabb 的顶面 = z1。 */
function shape(kind, z1, extra = {}) {
  return { id: 'S1', kind, aabb: [0, 4, 0, 2, z1 - 0.4, z1], ...extra };
}

// ---------------- 模式 ----------------

test('两个模式：坏值一律当 ground，标签与用户看到的那行字一致', () => {
  assert.deepEqual(START_HEIGHT_MODES, [START_HEIGHT_MODE_GROUND, START_HEIGHT_MODE_ANY]);
  assert.equal(startHeightMode('any'), 'any');
  assert.equal(startHeightMode('ground'), 'ground');
  for (const bad of [undefined, null, '', 'ANY', '组件', 1, {}]) {
    assert.equal(startHeightMode(bad), 'ground', '坏值当 ground：' + String(bad));
  }
  assert.equal(startHeightModeLabel('ground'), '仅以地面判断高度');
  assert.equal(startHeightModeLabel('any'), '以任意组件判断高度');
});

// ---------------- ground：只认能站的承托面 ----------------

test('ground：房间 / 平台地面、桥面、窄檐、立方体 / 圆柱顶面都算（取顶面高度）', () => {
  for (const kind of ['floor', 'platform', 'bridge', 'ledge', 'cube', 'cylinder']) {
    const out = shapeStartHeight(shape(kind, 5), 'ground');
    assert.ok(out, kind + ' 应该算');
    assert.equal(out.z, 5);
    assert.equal(out.kind, kind);
  }
});

test('ground：墙 / 门 / 窗 / 门廊 / 栏杆 / 圆锥 不算（落到这一层地面）', () => {
  for (const kind of ['wall', 'door', 'window', 'porch', 'railing', 'cone']) {
    assert.equal(shapeStartHeight(shape(kind, 3), 'ground'), null, kind + ' 不该算');
  }
});

test('ground：带坡度的面不算（坡道 / 斜通道板不当落点面，与 isStandSurface 同口径）', () => {
  const obb = makeObb({ center: [0, 0, 1], size: [4, 2, 0.2], yaw: 0, pitch: 20 });
  const sloped = {
    id: 'S9', kind: 'floor', aabb: [-2, 2, -1, 1, 0.2, 2.3], obb,
  };
  assert.equal(shapeStartHeight(sloped, 'ground'), null);
});

test('ground：结构不完整 / 顶面不是数 → null（不猜）', () => {
  assert.equal(shapeStartHeight(null, 'ground'), null);
  assert.equal(shapeStartHeight({ kind: 'floor' }, 'ground'), null);
  assert.equal(shapeStartHeight({ kind: 'floor', aabb: [0, 1, 0, 1, 0, NaN] }, 'ground'), null);
  assert.equal(shapeStartHeight({ kind: 'floor', aabb: [0, 1, 0, 1, 0, 'x'] }, 'ground'), null);
});

// ---------------- any：任意组件 ----------------

test('any：墙顶 / 圆锥 / 门窗 / 栏杆都算，取各自顶面', () => {
  for (const kind of ['wall', 'door', 'window', 'porch', 'railing', 'cone', 'floor', 'cube']) {
    const out = shapeStartHeight(shape(kind, 7), 'any');
    assert.ok(out, kind + ' 应该算');
    assert.equal(out.z, 7);
  }
  // ground 不认的，在 any 里认
  assert.equal(shapeStartHeight(shape('wall', 3), 'ground'), null);
  assert.equal(shapeStartHeight(shape('wall', 3), 'any').z, 3);
});

test('any：带坡度的面按「落点那一处」的面上高度算，不拿 aabb 顶（坡顶）冒充整块面', () => {
  // 沿 +X 上坡 20°、宽 2 m、长 4 m、板厚 0.2 的斜板；盒心 z = 1（aabb 由 obb 现算）
  const obb = makeObb({ center: [0, 0, 1], size: [4, 2, 0.2], yaw: 0, pitch: 20 });
  const sloped = { id: 'S8', kind: 'floor', aabb: obbAabb(obb), obb };
  const low = shapeStartHeight(sloped, 'any', { x: -1.8, y: 0 });
  const mid = shapeStartHeight(sloped, 'any', { x: 0, y: 0 });
  const high = shapeStartHeight(sloped, 'any', { x: 1.8, y: 0 });
  assert.ok(low && mid && high, '三个点都应该算得出');
  assert.ok(low.z < mid.z && mid.z < high.z, '沿上坡方向逐点抬高');
  // 顶面是一个斜面：每米 x 抬 tan20°；三个点的读数落在同一条直线上。
  const slope = Math.tan((20 * Math.PI) / 180);
  assert.ok(Math.abs((high.z - low.z) / 3.6 - slope) < 0.01, `每米抬升 = tan20° ≈ ${slope.toFixed(3)}`);
  assert.ok(Math.abs(mid.z - (low.z + high.z) / 2) < 0.01, '中点落在两端连线上');
  assert.ok(low.z < Number(sloped.aabb[5]) - 1, '低端明显低于 aabb 顶（不是整块取最高点）');
  assert.ok(Math.abs(high.z - Number(sloped.aabb[5])) < 0.05, '坡顶那一端就是 aabb 顶');
});

test('any：不给平面点 / 点不在顶面范围内 → 退回 aabb 顶面', () => {
  const obb = makeObb({ center: [0, 0, 1], size: [4, 2, 0.2], yaw: 0, pitch: 20 });
  const sloped = { id: 'S7', kind: 'floor', aabb: [-2, 2, -1, 1, 0.2, 2.3], obb };
  assert.equal(shapeStartHeight(sloped, 'any', { x: 50, y: 50 }).z, sloped.aabb[5]);
  assert.equal(shapeStartHeight(sloped, 'any').z, sloped.aabb[5]);
});

// ---------------- 2D / 3D 把起点高度带出去 ----------------

test('2D：第一点点中的那件算起点高度，放进草稿 baseZ；完成时带 startZ 出去', () => {
  assert.ok(VIEW2D.includes('baseZ: draftStartZ(event, first)'), '第一点按命中构件算 baseZ');
  assert.ok(VIEW2D.includes("if (!tool || !model || !(isSpanTool(tool) || tool.id === 'stair')) return null;"),
    '通道 / 桥 / 断桥 / 楼梯都按这个定（房间类型的第一点高度由主控按 path[0] 算，不走这条）');
  assert.ok(VIEW2D.includes('shapeStartHeight(shape, tool.startHeightMode, point)'));
  assert.ok(VIEW2D.includes('const hit = pick(event);'), '2D 取画面上点中的那一件');
  assert.ok(VIEW2D.includes('const startZ = rawStart == null || !Number.isFinite(Number(rawStart)) ? null : Number(rawStart);'),
    '没点中 = null（主控落到这一层地面），不把 null 当 0');
  assert.ok(VIEW2D.includes('closed, startZ, startHost, endHost, endZ });'), 'finishPath 把起点高度、两端点中的宿主与终点对高交给主控');
});

test('3D：以真正点中的那一件为准，位置也取命中点；后续点画在草稿那一层', () => {
  assert.ok(VIEW3D.includes('const hit = pickAt(event);'), '3D 用真实命中');
  assert.ok(VIEW3D.includes('const baseZ = info ? info.z : (hitStart ? hitStart.z : null);'),
    '起点高度：房间类型按初始点击 → 选中层 → 1F；通道 / 桥按命中面');
  assert.ok(VIEW3D.includes('const raw = (info && info.point) || (hitStart && hitStart.point) || planePoint'),
    '点中构件时位置也用命中点（不按层平面反推）');
  assert.ok(VIEW3D.includes('const start = designPointFromGround(event, draftPlaneZ());'), '后续点画在草稿那一层');
  assert.ok(VIEW3D.includes('planeZ: info.z, baseZ: info.z'), '房间类型拖框按基础高度拖动 / 预览');
  assert.ok(VIEW3D.includes('function draftPlaneZ()'));
  assert.ok(VIEW3D.includes('base + extra + 0.06'), '预览按草稿起点高度画');
  assert.ok(VIEW3D.includes('za: base + (Number.isFinite(Number(a[2])) ? Number(a[2]) : 0)'), '坡度框显示绝对高度');
});

test('两个视图都留了「只换口径不动草稿」的入口（起草中途按 TAB 不丢点）', () => {
  for (const src of [VIEW2D, VIEW3D]) {
    assert.ok(src.includes('setStartHeightMode(next) {'));
    assert.ok(src.includes('if (tool) tool.startHeightMode = normalizeStartHeightMode(next);'));
  }
});

// ---------------- 主控：落点高度 / TAB / 底部提示 ----------------

test('主控：建通道 / 桥都用 payload.startZ 当起点高度，没带才用这一层地面', () => {
  assert.ok(MAIN.includes('const rawStart = payload.startZ;'));
  assert.ok(MAIN.includes('const startZ = rawStart == null || !Number.isFinite(Number(rawStart)) ? ctx.z : Number(rawStart);'));
  assert.ok(MAIN.includes('startZ + (Number.isFinite(Number(p[2])) ? Number(p[2]) : 0),'), '路径 = 起点 + 本点累计爬升');
  assert.ok(MAIN.includes('z: startZ,') && MAIN.includes('createCorridor(state.doc, corridorPath'), '记录里的 z 也是起点高度');
  // 2026-12-13：桥 / 断桥跟通道同一口径（起点跟第一点点中的构件走），不再是 ctx.z
  assert.ok(MAIN.includes('startZ + (Number.isFinite(Number(p[2])) ? Number(p[2]) : 0),'));
  assert.ok(!MAIN.includes('ctx.z + (Number.isFinite(Number(p[2]))'), '桥 / 断桥不再叠 ctx.z');
});

test('主控：TAB 只在通道 / 桥武装时切换，两个视图与提示同步', () => {
  assert.ok(MAIN.includes("state.corridorStartHeight = startHeightMode(state.corridorStartHeight) === 'any' ? 'ground' : 'any';"));
  assert.ok(MAIN.includes("event.key === 'Tab'"), '认 TAB');
  assert.ok(MAIN.includes("&& (state.tool === 'corridor' || state.tool === 'bridge' || state.tool === 'brokenbridge')"),
    '只在白盒 + 通道 / 桥工具时吃 TAB');
  assert.ok(MAIN.includes('view2d.setStartHeightMode(state.corridorStartHeight)'));
  assert.ok(MAIN.includes('view3d.setStartHeightMode(state.corridorStartHeight)'));
  assert.ok(MAIN.includes('renderCorridorStartHint();'), '视图条每帧刷提示');
});

test('底部提示：文案、两个模式名、只在通道 / 桥武装时出现', () => {
  assert.ok(HTML.includes('id="corridorStartHint"'), '视口底部有这一行');
  assert.ok(MAIN.includes('el.innerHTML = `按 <kbd>TAB</kbd> 切换（当前：${startHeightModeLabel(mode)}）`;'));
  assert.ok(MAIN.includes("const armedSpan = state.tool === 'corridor' || state.tool === 'bridge' || state.tool === 'brokenbridge';"));
  assert.ok(MAIN.includes('const on = currentMode() === \'whitebox\' && Boolean(state.model) && armedSpan'));
  assert.ok(STYLE.includes('.corridor-start-hint'), '样式在');
  assert.ok(STYLE.includes('pointer-events: none'), '不吃指针（不挡画布）');
  // 默认「仅以地面判断高度」
  assert.ok(MAIN.includes("corridorStartHeight: 'ground'"));
});

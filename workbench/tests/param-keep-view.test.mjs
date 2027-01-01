// 改构件参数时画面不跳：2D 保住取景（bounds 变了也不重新适配）、3D 保住镜头。
// 纯函数算数值 + 源码契约（computeLayout 的三条保画面分支、换关卡才重新适配）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { keepViewOnBoundsChange } from '../src/renderer/view2d.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const MAIN = read('../src/renderer/main.js');

function slice(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `找不到 ${startMarker}`);
  const b = endMarker ? src.indexOf(endMarker, a) : -1;
  return b > a ? src.slice(a, b) : src.slice(a);
}

/** 按 view2d 的布局口径把「世界平面坐标」算成屏幕坐标（layout: 中心留白 + pan）。 */
function screenOf(layout, box, point) {
  return [
    (point[0] - box[0]) * layout.k + layout.ox,
    (box[3] - point[1]) * layout.k + layout.oy,
  ];
}

test('2D bounds 变大：每米像素不变、视口中心的世界点不动', () => {
  // 上一帧：884×715 画布，20 px/m，内容左上角偏移 (100, 50)，平面包 [0,50]×[0,30]。
  const prev = { k: 20, ox: 100, oy: 50, box: [0, 50, 0, 30], width: 884, height: 715 };
  // 房间往西 / 南各长 2 m：包变成 [-2,52]×[-2,32]，适配比例跟着变小。
  const next = {
    fit: Math.min(884 / 54, 715 / 34) * 0.94,
    width: 884, height: 715, planW: 54, planH: 34,
    box: [-2, 52, -2, 32],
  };
  const kept = keepViewOnBoundsChange(prev, next);
  assert.ok(kept, '给了合法输入就要算出补偿');
  const k = next.fit * kept.zoom;
  assert.ok(Math.abs(k - prev.k) < 1e-9, '每米像素不变');
  const ox = (next.width - next.planW * k) / 2 + kept.panX;
  const oy = (next.height - next.planH * k) / 2 + kept.panY;
  const layoutAfter = { k, ox, oy };
  const layoutBefore = { k: prev.k, ox: prev.ox, oy: prev.oy };
  // 视口中心对应的世界点：前后都落在画布中心。
  const u = (prev.width / 2 - prev.ox) / prev.k + prev.box[0];
  const v = prev.box[3] - (prev.height / 2 - prev.oy) / prev.k;
  const [sx, sy] = screenOf(layoutAfter, next.box, [u, v]);
  assert.ok(Math.abs(sx - next.width / 2) < 1e-9, '中心 x 不动');
  assert.ok(Math.abs(sy - next.height / 2) < 1e-9, '中心 y 不动');
  // 其它构件（世界坐标没变的那种）屏幕位置一字不动 —— 这正是「改一个参数整幅图别跳」。
  for (const point of [[0, 0], [10, 5], [30, 20], [-1.5, 28]]) {
    const before = screenOf(layoutBefore, prev.box, point);
    const after = screenOf(layoutAfter, next.box, point);
    assert.ok(Math.abs(before[0] - after[0]) < 1e-9, `x 不漂：${point}`);
    assert.ok(Math.abs(before[1] - after[1]) < 1e-9, `y 不漂：${point}`);
  }
});

test('2D bounds 整体平移（只改原点）：内容也不跟着挪', () => {
  // 同一块包整体向东 5 m：旧口径按「相对 bounds 的坐标」锚定会把整幅图推走 5 m × k。
  const prev = { k: 10, ox: 50, oy: 40, box: [0, 50, 0, 30], width: 800, height: 600 };
  const next = { fit: Math.min(800 / 50, 600 / 30) * 0.94, width: 800, height: 600, planW: 50, planH: 30, box: [5, 55, 0, 30] };
  const kept = keepViewOnBoundsChange(prev, next);
  assert.ok(kept);
  const k = next.fit * kept.zoom;
  const layoutAfter = {
    k,
    ox: (next.width - next.planW * k) / 2 + kept.panX,
    oy: (next.height - next.planH * k) / 2 + kept.panY,
  };
  const before = screenOf({ k: prev.k, ox: prev.ox, oy: prev.oy }, prev.box, [10, 8]);
  const after = screenOf(layoutAfter, next.box, [10, 8]);
  assert.ok(Math.abs(before[0] - after[0]) < 1e-9, '世界点 x 不漂');
  assert.ok(Math.abs(before[1] - after[1]) < 1e-9, '世界点 y 不漂');
});

test('2D 保画面纯函数：坏输入返回 null，zoom 夹在 [0.05, 40]', () => {
  const next = { fit: 1, width: 10, height: 10, planW: 1, planH: 1, box: [0, 1, 0, 1] };
  assert.equal(keepViewOnBoundsChange(null, next), null);
  assert.equal(keepViewOnBoundsChange({ k: 0, ox: 0, oy: 0, box: [0, 1, 0, 1], width: 10, height: 10 }, next), null);
  assert.equal(keepViewOnBoundsChange({ k: 1, ox: 0, oy: 0, box: null, width: 10, height: 10 }, next), null);
  assert.equal(keepViewOnBoundsChange({ k: 1, ox: 0, oy: 0, box: [0, 1, 0, 1], width: 10, height: 10 }, { ...next, fit: 0 }), null);
  const huge = keepViewOnBoundsChange(
    { k: 1e6, ox: 0, oy: 0, box: [0, 1, 0, 1], width: 10, height: 10 },
    { ...next, box: [0, 1, 0, 1] },
  );
  assert.equal(huge.zoom, 40, 'zoom 上限 40');
  const tiny = keepViewOnBoundsChange(
    { k: 1e-6, ox: 0, oy: 0, box: [0, 1, 0, 1], width: 10, height: 10 },
    { ...next, box: [0, 1, 0, 1] },
  );
  assert.equal(tiny.zoom, 0.05, 'zoom 下限 0.05');
});

test('2D computeLayout：模型重建 / 参考层开关（keepView）才保画面，切轴模式 / 换层照旧重排', () => {
  const fn = slice(VIEW2D, 'function computeLayout(mode = \'center\') {', '  /** 视口是 [0, width]');
  assert.ok(fn.includes('const keepBounds = !reflow && keepOnBoundsChange;'), '置位的那一次保画面');
  assert.ok(fn.includes('keepOnBoundsChange = false;'), '一次布局用完就清');
  assert.ok(fn.includes('!samePlanBox(prev.b, b)'), 'bounds 变没变要按平面包判');
  assert.ok(fn.includes('} else if (boundsKept) {'), '保画面接在 keep / center 之后（三者互斥）');
  assert.ok(fn.includes('keepViewOnBoundsChange('), '走新增的纯函数');
  const boundsAt = fn.indexOf('} else if (boundsKept) {');
  const kAt = fn.indexOf('const k = fit * view.zoom;');
  assert.ok(boundsAt > 0 && kAt > boundsAt, '补完视图再算 k');
  // 两条置位链路：模型重建（setModel）与参考层显隐（setOverlay 带 keepView）；
  // 换层 / 换图不带 keepView，仍按原口径重新适配。
  const setModel = slice(VIEW2D, 'setModel(nextModel, nextSelection) {', 'setSelection(next) {');
  assert.ok(setModel.includes('keepOnBoundsChange = true;'));
  const setOverlay = slice(VIEW2D, 'setOverlay(items, visible, opts) {', 'setTool(next) {');
  assert.ok(setOverlay.includes('keepOnBoundsChange = Boolean(opts && opts.keepView);'),
    '只有主进程显式要 keepView 的那一次才保画面');
  // 参考层开关点下去就走这条：只换显隐，画面不许跳。
  assert.match(MAIN, /function toggleOverlay\(\) \{[\s\S]{0,400}?syncOverlayViews\(\{ keepView: true \}\);/,
    '开关参考层 = keepView');
  // 隐藏时早退 / 全图走 reflow 这两条老口径不能动
  assert.match(VIEW2D, /if \(!\(rect\.width > 1\.5\) \|\| !\(rect\.height > 1\.5\)\) \{/);
  assert.match(VIEW2D, /reset\(\) \{ view = \{ zoom: 1, panX: 0, panY: 0 \}; render\('reflow'\); \}/);
});

test('2D 参考层开关：范围一变也保住每米像素与视口中心（开关一次画面不跳 / 不闪）', () => {
  const W = 900;
  const H = 600;
  const k = 20;
  // 开着参考层：参考层把平面包撑到 [-40,80]×[-30,50]（加 3% 边距后的 bOn）。
  const bOn = [-43.6, 83.6, -34, 54];
  const planWOn = bOn[1] - bOn[0];
  const planHOn = bOn[3] - bOn[2];
  const oxOn = (W - planWOn * k) / 2;
  const oyOn = (H - planHOn * k) / 2;
  // 关掉参考层：只剩白盒 [0,20]×[0,10]（加边距后的 bOff），「全图适配」比例变大。
  const bOff = [-4, 24, -4, 14];
  const planWOff = bOff[1] - bOff[0];
  const planHOff = bOff[3] - bOff[2];
  const fitOff = Math.min(W / planWOff, H / planHOff) * 0.94;
  const kept = keepViewOnBoundsChange(
    { k, ox: oxOn, oy: oyOn, box: bOn, width: W, height: H },
    { fit: fitOff, width: W, height: H, planW: planWOff, planH: planHOff, box: bOff },
  );
  assert.ok(kept, '合法输入就要算出补偿');
  const kOff = kept.zoom * fitOff;
  assert.ok(Math.abs(kOff - k) < 1e-9, '每米像素不变');
  const layoutOff = { k: kOff, ox: (W - planWOff * kOff) / 2 + kept.panX, oy: (H - planHOff * kOff) / 2 + kept.panY };
  for (const point of [[0, 0], [20, 0], [5, 5], [19.5, 9.5]]) {
    const before = screenOf({ k, ox: oxOn, oy: oyOn }, bOn, point);
    const after = screenOf(layoutOff, bOff, point);
    assert.ok(Math.abs(before[0] - after[0]) < 1e-9, `x 不跳：${point}`);
    assert.ok(Math.abs(before[1] - after[1]) < 1e-9, `y 不跳：${point}`);
  }
});

test('换关卡才重新适配：refitNext 存在，loadLevel 只在 !sameFile 时调它', () => {
  assert.match(VIEW2D, /refitNext\(\) \{ view = \{ zoom: 1, panX: 0, panY: 0 \}; pendingReflow = true; \}/);
  const load = slice(MAIN, 'function loadLevel(', 'async function openProject()');
  assert.ok(load.includes('if (!sameFile && view2d) view2d.refitNext();'), '换关卡重新适配');
  assert.ok(load.indexOf('if (!sameFile && view2d) view2d.refitNext();') < load.indexOf('renderAll();'),
    '先标记待重排，再画');
});

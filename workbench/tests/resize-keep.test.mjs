// 窗口缩放 / 切页签保持画面：2D 中心锚定、3D 相机距离补偿、SVG 查看器保持、drawio 快照还原。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { keepViewOnResize, keepViewOnResizeCentered } from '../src/renderer/view2d.js';
import { keepFigureViewCentered } from '../src/renderer/figures.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const FIGURES = read('../src/renderer/figures.js');
const BRIDGE = read('../src/main/drawio-bridge.js');
const MAIN = read('../src/renderer/main.js');

test('2D 中心锚定：每米像素不变，旧视口中心对应的内容点留在新视口中心', () => {
  const prev = { k: 31.25, ox: 402.5, oy: 18.4, width: 1480, height: 715 };
  const next = { fit: 26.5, width: 1180, height: 575, planW: 120, planH: 26 };
  const kept = keepViewOnResizeCentered(prev, next);
  assert.ok(kept, '尺寸变了要给补偿');
  // 旧视口中心对应的「屏幕相对内容坐标」（layout: screen = 中心留白 + 内容坐标 * k）
  const u = (prev.width / 2 - prev.ox) / prev.k;
  const v = (prev.height / 2 - prev.oy) / prev.k;
  const k = next.fit * kept.zoom;
  assert.ok(Math.abs(k - prev.k) < 1e-9, '每米像素不变');
  const ox = (next.width - next.planW * k) / 2 + kept.panX;
  const oy = (next.height - next.planH * k) / 2 + kept.panY;
  assert.ok(Math.abs(ox + u * k - next.width / 2) < 1e-9, '视口中心 x 不动');
  assert.ok(Math.abs(oy + v * k - next.height / 2) < 1e-9, '视口中心 y 不动');

  // 放大回原尺寸：仍然围绕同一个中心点，来回不漂
  const back = keepViewOnResizeCentered(
    { k, ox, oy, width: next.width, height: next.height },
    { fit: next.fit, width: 1480, height: 715, planW: 120, planH: 26 },
  );
  assert.ok(back, '放回去也要给补偿');
  const k2 = next.fit * back.zoom;
  assert.ok(Math.abs(k2 - prev.k) < 1e-9, '每米像素仍不变');
  const ox2 = (1480 - 120 * k2) / 2 + back.panX;
  const oy2 = (715 - 26 * k2) / 2 + back.panY;
  assert.ok(Math.abs(ox2 + u * k2 - 740) < 1e-9, '回到原尺寸后中心 x 不漂');
  assert.ok(Math.abs(oy2 + v * k2 - 357.5) < 1e-9, '回到原尺寸后中心 y 不漂');
});

test('2D 中心锚定：无效输入返回 null，zoom 夹在 [0.05, 40]', () => {
  const size = { fit: 1, width: 10, height: 10, planW: 1, planH: 1 };
  assert.equal(keepViewOnResizeCentered(null, size), null, '没有上一帧不补偿');
  assert.equal(keepViewOnResizeCentered({ k: 0, ox: 0, oy: 0, width: 10, height: 10 }, size), null, 'k 不合法不补偿');
  assert.equal(keepViewOnResizeCentered({ k: 1, ox: 0, oy: 0, width: 10, height: 10 }, null), null, '没有新尺寸不补偿');
  assert.equal(keepViewOnResizeCentered({ k: 1, ox: 0, oy: 0, width: 10, height: 10 }, { fit: 0, width: 10, height: 10, planW: 1, planH: 1 }), null, 'fit 不合法不补偿');
  assert.equal(keepViewOnResizeCentered({ k: 1e6, ox: 0, oy: 0, width: 10, height: 10 }, size).zoom, 40, 'zoom 上限 40');
  assert.equal(keepViewOnResizeCentered({ k: 1e-6, ox: 0, oy: 0, width: 10, height: 10 }, size).zoom, 0.05, 'zoom 下限 0.05');

  // 右栏开合那条老口径不许被改
  const kept = keepViewOnResize({ k: 31.25, ox: 402.5, oy: 18.4 }, { fit: 26.5, width: 884, height: 715, planW: 120, planH: 26 });
  assert.ok(Math.abs(26.5 * kept.zoom - 31.25) < 1e-9, 'keepViewOnResize 仍是每米像素不变');
});

test('2D：mode 三档接线、隐藏早退、全图走 reflow、右栏开合仍走 keep', () => {
  assert.match(VIEW2D, /function computeLayout\(mode = 'center'\)/);
  assert.match(VIEW2D, /function render\(mode = 'center'\)/);
  assert.match(VIEW2D, /resize\(mode = 'center'\) \{ render\(mode\); \}/);
  assert.match(VIEW2D, /if \(!\(rect\.width > 1\.5\) \|\| !\(rect\.height > 1\.5\)\) \{/, '隐藏（≤1.5）早退');
  assert.match(VIEW2D, /if \(mode === 'reflow'\) pendingReflow = true;/);
  assert.match(VIEW2D, /reset\(\) \{ view = \{ zoom: 1, panX: 0, panY: 0 \}; render\('reflow'\); \}/);
  assert.match(VIEW2D, /const keptView = canKeep && mode === 'keep';/);
  assert.match(VIEW2D, /const centeredView = canKeep && mode === 'center';/);
  assert.match(VIEW2D, /if \(keptView\) keepSelectionInView\(\);/, '只有 keep 才做最小平移');
  assert.match(MAIN, /view2d\.resize\('keep'\)/, '右栏开合显式传 keep');
});

test('3D：尺寸补偿改视场角、相机位姿不动、同一模型引用不重建', () => {
  assert.match(VIEW3D, /const BASE_FOV = camera\.fov;/, '模块初始化记下基准视场角');
  assert.match(VIEW3D, /let lastH = 0;/, '记住上一次可见高度');
  assert.match(VIEW3D, /if \(w <= 1\.5 \|\| h <= 1\.5\) return;/, '隐藏时 updateCamera 直接返回');
  assert.match(VIEW3D, /if \(lastH > 1\.5 && Math\.abs\(h - lastH\) > 0\.5\) \{/, '只在可见→可见的尺寸变化时补偿');
  assert.match(VIEW3D, /const tanHalf = Math\.tan\(THREE\.MathUtils\.degToRad\(camera\.fov\) \/ 2\);/, '取当前 tan(fov/2)');
  assert.match(VIEW3D, /const nextFov = THREE\.MathUtils\.radToDeg\(2 \* Math\.atan\(tanHalf \* h \/ lastH\)\);/, 'tan(fov/2) 按高度比缩放');
  assert.match(VIEW3D, /camera\.fov = Math\.max\(5, Math\.min\(150, nextFov\)\);/, '视场角夹在 [5, 150]');
  assert.doesNotMatch(VIEW3D, /cam\.distance = Math\.max\(2, Math\.min\(3000, cam\.distance \* h \/ lastH\)\)/, '尺寸补偿不许再改相机距离');
  assert.match(VIEW3D, /lastH = h;/, '补偿/渲染后更新高度');
  assert.match(VIEW3D, /if \(nextModel === model\) \{/, '同一模型引用不 build');
  assert.match(VIEW3D, /if \(mode === axisModeId\) return;/, 'axisMode 没变不 build');
  assert.match(VIEW3D, /if \(index === levelFilter\) return;/, 'levelFilter 没变不 build');
  const sameRef = VIEW3D.slice(VIEW3D.indexOf('if (nextModel === model) {'));
  const firstBuild = sameRef.indexOf('build();');
  const firstReturn = sameRef.indexOf('return;');
  assert.ok(firstReturn > 0 && (firstBuild < 0 || firstReturn < firstBuild), '同引用分支先 return，不落到 build()');
  assert.ok(!/fitView/.test(sameRef.slice(0, firstReturn)), '同引用分支不许 fitView');
});

test('3D：fov 在 updateProjectionMatrix 之前赋值，fitView / reset 先复位 BASE_FOV', () => {
  const updStart = VIEW3D.indexOf('function updateCamera()');
  const updEnd = VIEW3D.indexOf('function disposeGroup(');
  assert.ok(updStart > 0 && updEnd > updStart, '找得到 updateCamera');
  const upd = VIEW3D.slice(updStart, updEnd);
  const fovAt = upd.indexOf('camera.fov = Math.max(5, Math.min(150, nextFov));');
  const projAt = upd.indexOf('camera.updateProjectionMatrix()');
  assert.ok(fovAt > 0 && projAt > fovAt, 'fov 必须在 updateProjectionMatrix 之前赋值');
  assert.doesNotMatch(upd, /cam\.distance =/, '尺寸变化不动相机距离');

  const fitStart = VIEW3D.indexOf('function fitView()');
  const fitEnd = VIEW3D.indexOf('// ---- 交互 ----');
  assert.ok(fitStart > 0 && fitEnd > fitStart, '找得到 fitView');
  const fit = VIEW3D.slice(fitStart, fitEnd);
  const resetFovAt = fit.indexOf('camera.fov = BASE_FOV;');
  const useFovAt = fit.indexOf('THREE.MathUtils.degToRad(camera.fov)');
  assert.ok(resetFovAt > 0, 'fitView 复位基准视场角');
  assert.ok(useFovAt > resetFovAt, '复位在算距离之前');
  assert.match(VIEW3D, /reset\(\) \{ fitView\(/, 'reset 走 fitView（同一套复位）');
});

test('3D 视场角补偿数学：tan(fov/2) 与画布高度成正比，画面像素级不变', () => {
  const tanHalf = (fovDeg) => Math.tan((fovDeg * Math.PI) / 180 / 2);
  const nextFov = (fov, h, lastH) => {
    const v = (2 * Math.atan(tanHalf(fov) * (h / lastH)) * 180) / Math.PI;
    return Math.max(5, Math.min(150, v));
  };
  // 画布 715 → 575 → 825：屏幕尺寸 ∝ h / tan(fov/2)，补偿后应保持恒定
  const base = 715;
  const k = base / tanHalf(55);
  const f1 = nextFov(55, 575, base);
  assert.ok(Math.abs(575 / tanHalf(f1) - k) < 1e-6, '缩小后每像素对应的模型尺寸不变');
  const f2 = nextFov(f1, 825, 575);
  assert.ok(Math.abs(825 / tanHalf(f2) - k) < 1e-6, '放回去也不漂');
  assert.ok(f2 > f1, '画布变高 → 视场角变大');
  assert.equal(nextFov(55, 1e9, 1), 150, '夹到上限 150');
  assert.equal(nextFov(6, 1, 1e9), 5, '夹到下限 5');
});
test('SVG 查看器：resize 只保持不重排，fit 只在 load / 换图 / 全图', () => {
  assert.match(FIGURES, /export function keepFigureViewCentered\(prev, next\)/);
  const start = FIGURES.indexOf('resize() {');
  assert.ok(start > 0, '要有 resize()');
  const body = FIGURES.slice(start, FIGURES.indexOf('zoomLabel() {', start));
  assert.ok(!/\bfit\(\)/.test(body), 'resize 里不许再调 fit()');
  assert.match(body, /keepFigureViewCentered\(/, 'resize 用中心锚定');
  assert.match(FIGURES, /img\.addEventListener\('load'/, 'load 才适配');
  assert.match(FIGURES, /reset: fit,/, '全图按钮仍然是 fit');
  assert.match(FIGURES, /if \(url === view\.url\) \{\s*\n\s*if \(box\) \{ view\.box = box; fit\(\); \}/, '换 box 才适配');
  assert.match(FIGURES, /if \(!\(rect\.width > 1\.5\) \|\| !\(rect\.height > 1\.5\)\) return null;/, '隐藏尺寸返回 null');
});

test('SVG 查看器中心锚定纯函数：比例不变 + 内容中心相对视口中心不动', () => {
  const prev = { scale: 2, tx: -100, ty: -50, width: 800, height: 600 };
  const kept = keepFigureViewCentered(prev, { width: 1000, height: 700 });
  assert.ok(kept);
  assert.equal(kept.scale, 2, 'scale 不变');
  assert.equal(kept.tx, 0);
  assert.equal(kept.ty, 0);
  // 内容中心相对视口中心的偏移：
  const offX = (p, s) => (p.tx + 100 * p.scale) - s.width / 2;
  assert.ok(Math.abs(offX(kept, { width: 1000 }) - offX(prev, { width: 800 })) < 1e-9, 'x 中心偏移不变');
  const offY = (p, s) => (p.ty + 100 * p.scale) - s.height / 2;
  assert.ok(Math.abs(offY(kept, { height: 700 }) - offY(prev, { height: 600 })) < 1e-9, 'y 中心偏移不变');
  assert.equal(keepFigureViewCentered(null, { width: 1, height: 1 }), null);
  assert.equal(keepFigureViewCentered({ ...prev, width: 0 }, { width: 1, height: 1 }), null);
});

// keepView 块：从状态对象到 applyVisibility 之前的所有函数（测试用来做源码契约断言）。
const KEEP_START = BRIDGE.indexOf('var keepView =');
const KEEP_END = BRIDGE.indexOf('function applyVisibility');
const KEEP = BRIDGE.slice(KEEP_START, KEEP_END);

/** 从桥源码里抠出一个具名函数（花括号配对），用于把纯函数拉出来单测。 */
function extractFn(name) {
  const at = BRIDGE.indexOf('function ' + name + '(');
  assert.ok(at > 0, '找得到 ' + name);
  let i = BRIDGE.indexOf('{', at);
  let depth = 0;
  for (; i < BRIDGE.length; i += 1) {
    if (BRIDGE[i] === '{') depth += 1;
    else if (BRIDGE[i] === '}') {
      depth -= 1;
      if (depth === 0) return BRIDGE.slice(at, i + 1);
    }
  }
  throw new Error('花括号没配对：' + name);
}

const { centerModelPoint, scrollTarget } = new Function(
  extractFn('centerModelPoint') + '\n' + extractFn('scrollTarget') +
  '\nreturn { centerModelPoint, scrollTarget };',
)();

test('drawio：keepView 只动滚动条 —— 不写 translate、不调 validate、不回写旧 scroll', () => {
  assert.ok(KEEP_START > 0 && KEEP_END > KEEP_START, '找得到 keepView 块');
  // 硬禁止（第 3 轮）：drawio 每次 validate() 都用布局重算 translate，外部写入会被覆盖并破坏它的滚动补偿。
  assert.doesNotMatch(KEEP, /view\.translate\s*(?:\.\s*[A-Za-z_$][\w$]*\s*)?=(?!=)/, '不许写 view.translate');
  assert.doesNotMatch(KEEP, /setTranslate\s*\(/, '不许调 setTranslate');
  assert.doesNotMatch(KEEP, /view\.validate\s*\(/, '不许在锚定 / 还原路径调 view.validate()');
  assert.doesNotMatch(KEEP, /\bsnap\.(?:left|top)\b/, '不许把旧的 scrollLeft / scrollTop 写回去');
  assert.doesNotMatch(KEEP, /keepView\.restore\b/, '第 2 轮的 restore 标记已删除');
  // 快照 = 容器中心对应的模型点；还原 = 用当前 translate / scale / 尺寸现算滚动条。
  assert.match(KEEP, /function centerModelPoint\(/, '抽成纯函数');
  assert.match(KEEP, /x: \(w \/ 2 \+ scrollLeft\) \/ sc - tx/, '快照记容器中心对应的模型点');
  assert.match(KEEP, /y: \(h \/ 2 \+ scrollTop\) \/ sc - ty/);
  assert.match(KEEP, /function scrollTarget\(/, '还原也抽成纯函数');
  assert.match(KEEP, /Math\.round\(\(mc\.x \+ tx\) \* scale - w \/ 2\)/, '还原公式 + Math.round');
  assert.match(KEEP, /Math\.round\(\(mc\.y \+ ty\) \* scale - h \/ 2\)/);
  assert.match(KEEP, /g\.container\.scrollLeft = target\.left;/, '只写滚动条');
  assert.match(KEEP, /g\.container\.scrollTop = target\.top;/);
  // 三条观察入口 + 两个编辑器都挂。
  assert.match(BRIDGE, /hookViewKeep\(g\);/, 'watchLayerModel 里挂上');
  assert.match(BRIDGE, /setInterval\(keepViewTick, 200\)/, '200ms 轮询');
  assert.match(BRIDGE, /window\.addEventListener\('resize', keepViewTick\)/);
  assert.match(BRIDGE, /var original = g\.view\.validate;/, 'validate 钩子');
});

test('drawio：纯函数幂等 —— 同一份中心模型点在同一 translate / scale / 尺寸下算出同一目标', () => {
  // 场景取自第 2 轮实测：1180x760 容器，scale 1.6，translate 738/288，scroll 400/200。
  const sc = 1.6;
  const tx = 738;
  const ty = 288;
  const mc = centerModelPoint(1180, 760, 400, 200, sc, tx, ty);
  assert.ok(Math.abs(mc.x - ((590 + 400) / sc - tx)) < 1e-9, 'mc.x 由中心 + 滚动反解');
  assert.ok(Math.abs(mc.y - ((380 + 200) / sc - ty)) < 1e-9, 'mc.y 由中心 + 滚动反解');

  // 容器放大到 1480x900（translate / scale 不变）：内容中心应保持不动。
  const t1 = scrollTarget(mc, sc, tx, ty, 1480, 900);
  assert.deepEqual(t1, { left: 250, top: 130 }, '放大后目标滚动位置');
  const back = centerModelPoint(1480, 900, t1.left, t1.top, sc, tx, ty);
  assert.ok(Math.abs(back.x - mc.x) < 0.5 / sc && Math.abs(back.y - mc.y) < 0.5 / sc, '中心模型点不动（残差 ≤0.5px）');

  // 幂等：用算出来的 scroll 再算一遍，目标值不变（重复写不会累加）。
  assert.deepEqual(scrollTarget(mc, sc, tx, ty, 1480, 900), t1);
  assert.deepEqual(scrollTarget(mc, sc, tx, ty, 1180, 760), { left: 400, top: 200 }, '原尺寸还原回原滚动');

  // 整数：浏览器本来就把 scroll 截断成整数，先取整把残差压到 ≤0.5px。
  const t2 = scrollTarget(centerModelPoint(1181, 761, 0.4, 0.6, 1.3, 10.7, 3.3), 1.3, 10.7, 3.3, 1181, 761);
  assert.ok(Number.isInteger(t2.left) && Number.isInteger(t2.top), 'Math.round 出整数');
});

test('drawio：锚定 / 还原窗口内不记快照，窗口结束才重新记快照', () => {
  const capStart = BRIDGE.indexOf('function captureView()');
  const capEnd = BRIDGE.indexOf('function restoreScale(');
  assert.ok(capStart > 0 && capEnd > capStart, '找得到 captureView');
  const cap = BRIDGE.slice(capStart, capEnd);
  assert.match(cap, /if \(keepView\.pending \|\| keepView\.anchoring\) return;/, '待还原 / 正在锚定不记');
  assert.match(cap, /if \(Date\.now\(\) < keepView\.busyUntil\) return;/, '重放窗口内不记');
  const pendingAt = cap.indexOf('if (keepView.pending || keepView.anchoring) return;');
  const busyAt = cap.indexOf('if (Date.now() < keepView.busyUntil) return;');
  const snapAt = cap.indexOf('keepView.snap = {');
  assert.ok(pendingAt > 0 && busyAt > pendingAt && snapAt > busyAt, '两处守卫都在写快照之前');
  assert.match(cap, /mc: centerModelPoint\(/, '快照记中心模型点');

  const winStart = BRIDGE.indexOf('function openAnchorWindow()');
  const winEnd = BRIDGE.indexOf('function keepViewTick()');
  assert.ok(winStart > 0 && winEnd > winStart, '找得到 openAnchorWindow');
  const win = BRIDGE.slice(winStart, winEnd);
  assert.match(win, /if \(!viewSize\(g\)\) \{ keepView\.pending = true; return; \}/, '0×0 不当基准，只标记待还原');
  assert.match(win, /keepView\.busyUntil = Date\.now\(\) \+ 900;/, '开窗即封住快照');
  assert.match(win, /keepView\.anchoring = true;/);
  assert.match(win, /apply\(\);\s*\n\s*setTimeout\(apply, 60\);\s*\n\s*setTimeout\(apply, 250\);\s*\n\s*setTimeout\(apply, 600\);/, '0/60/250/600ms 重放');
  assert.match(win, /\}, 900\);/, '最后一拍 900ms');
  assert.match(win, /restoreScale\(g, snap\);\s*\n\s*applyTarget\(g, snap\);/, '每一拍都现读 translate / scale / 尺寸再写');
  assert.match(win, /keepView\.busyUntil = 0;[\s\S]{0,160}captureView\(\);/, '窗口结束再记新快照');
  assert.match(win, /keepView\.userAt > startedAt/, '用户中途操作就不覆盖');
});

test('drawio：尺寸一变 / 待还原就开锚定窗口，尺寸没变才记快照', () => {
  const tickStart = BRIDGE.indexOf('function keepViewTick()');
  const tickEnd = BRIDGE.indexOf('function hookViewKeep(');
  assert.ok(tickStart > 0 && tickEnd > tickStart, '找得到 keepViewTick');
  const tick = BRIDGE.slice(tickStart, tickEnd);
  assert.match(tick, /if \(!size\) \{ if \(keepView\.snap\) keepView\.pending = true; return; \}/, '隐藏只标记待还原');
  assert.match(tick, /\{ openAnchorWindow\(\); return; \}/, '待还原 → 开窗口');
  assert.match(tick, /if \(!keepView\.snap \|\| !keepView\.size\) \{ captureView\(\); return; \}/, '首批没有快照 → 记快照');
  assert.match(tick, /Math\.abs\(size\.w - keepView\.size\.w\) > 0\.5 \|\| Math\.abs\(size\.h - keepView\.size\.h\) > 0\.5/, '可见缩放：尺寸相对快照变了');
  assert.match(tick, /openAnchorWindow\(\);[\s\S]{0,40}return;/, '尺寸变了 → 开窗口');
  assert.match(tick, /captureView\(\);\s*\n\s*\} catch/, '尺寸没变 → 记快照');
});
test('main：窗口缩放走 center，切页签按模型引用守卫', () => {
  assert.match(MAIN, /window\.addEventListener\('resize'[\s\S]{0,200}view2d\.resize\('center'\)/);
  assert.match(MAIN, /let view3dModelRef = null;/);
  assert.match(MAIN, /if \(view3dModelRef !== state\.model\) \{[\s\S]{0,400}view3d\.setModel\(state\.model, state\.selection, view3dLevelFramed \? \{ keepCamera: true \} : undefined\);[\s\S]{0,120}\} else \{[\s\S]{0,40}view3d\.resize\(\);/);
});

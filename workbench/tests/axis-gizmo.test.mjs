// 选中构件的坐标轴 gizmo（2026-12-11）：2D 两根轴 / 3D 三根轴，拖一根轴 = 只沿这根轴移动；
// 加选 / 减选按「整个构件」进出（工具里点哪一块都算整件）。这里锁纯函数与源码契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { planAxisInfo, tripodOfDesign } from '../src/shared/axis.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const V2 = read('../src/renderer/view2d.js');
const V3 = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const README = read('../README.md');
const CSS = read('../src/renderer/style.css');

const sliceBetween = (text, from, to) => {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
};

test('轴信息：2D 平面两根轴按轴模式取引擎名 / 颜色；3D 三根轴按设计轴取', () => {
  const ue = planAxisInfo('ue');
  assert.deepEqual(ue.map((a) => a.design), [0, 1], 'UE：右 = 设计 X、上 = 设计 Y');
  assert.deepEqual(ue.map((a) => a.tripod.engine), ['X', 'Y']);
  assert.equal(ue[0].tripod.color, '#ff5d5d', 'UE X 红');
  const unity = planAxisInfo('unity');
  assert.deepEqual(unity.map((a) => a.design), [1, 0], 'Unity：右 = 设计 Y、上 = 设计 X');
  assert.deepEqual(unity.map((a) => a.tripod.engine), ['X', 'Z']);
  assert.equal(tripodOfDesign('ue', 2).engine, 'Z', '设计 Z = UE Z');
  assert.equal(tripodOfDesign('unity', 2).engine, 'Y', '设计 Z = Unity Y');
  assert.equal(tripodOfDesign('ue', 1).design[1], 1);
});

test('2D：选中后在构件中心画两根轴；拖轴优先于别的命中，松手才提交', () => {
  assert.match(V2, /function paintAxisGizmo\(/, '有画轴函数');
  assert.match(V2, /planAxisInfo\(axisModeId\)/, '两根轴来自 planAxisInfo');
  assert.match(V2, /data-axis-gizmo="\$\{info\.design\}"/, '轴上带设计轴下标');
  assert.match(V2, /data-ppm="\$\{layout\.k\.toFixed\(4\)\}"/, '带每米像素（拖轴换算用）');
  assert.match(V2, /if \(!tool && !\(measure && measure\.on\)\) \{\n\s*const gizmo = paintAxisGizmo\(\);/, '工具 / 量尺时不画');
  const pd = sliceBetween(V2, "svg.addEventListener('pointerdown'", "svg.addEventListener('pointermove'");
  assert.match(pd, /const gizmoHit = event\.button === 0 && event\.target\.closest/, '按下先认轴');
  assert.match(pd, /gizmoDrag = \{/, '起轴拖');
  assert.match(pd, /svg\.setPointerCapture\(event\.pointerId\)/, '捕获在 svg 上（重画不丢手势）');
  const pm = sliceBetween(V2, "svg.addEventListener('pointermove'", 'const [sx, sy] = localPoint(event);');
  assert.match(pm, /dx \* gizmoDrag\.dir\[0\] \+ dy \* gizmoDrag\.dir\[1\]/, '只取这根轴上的投影');
  assert.match(pm, /callbacks\.onAxisMove\(gizmoDrag\.axis, total\)/, '把整根轴的位移交给主控');
  const end = sliceBetween(V2, 'function endDrag(', 'if (marquee) {');
  assert.match(end, /if \(gizmoDrag\) \{/, '松手先收轴拖');
  assert.match(end, /callbacks\.onAxisEnd\(\)/, '提交一次');
});

test('3D：新变换手柄只显示当前模式；移动 / 旋转 / 缩放共用投影、吸附与拖动入口', () => {
  assert.match(V3, /const tfLayer = document\.createElement\('div'\);/, '有覆盖层');
  assert.match(V3, /tfModeGroups\[mode\]\.style\.display = mode === tfMode \? '' : 'none'/, '一次只显示当前模式');
  assert.match(V3, /function buildTfGizmoDom\(\)/, '建三种模式的手柄');
  assert.match(V3, /tfAddHandle\('move', 'plane'/, '移动有平面手柄');
  assert.match(V3, /tfAddHandle\('rotate', 'axis'/, '旋转有三轴圈');
  assert.match(V3, /for \(const sign of \[1, -1\]\)/, '缩放轴向两侧都有方块');
  assert.match(V3, /tfAddHandle\('scale', 'uniform'/, '缩中有中心等比手柄');
  assert.match(V3, /function repositionTfGizmo\(\)/, '每帧按相机摆');
  assert.match(V3, /if \(!model \|\| tool \|\| \(measure && measure\.on\) \|\| pathDraft \|\| !selectionSet\.length\) return null;/, '没选中 / 工具 / 量尺时藏起来');
  assert.match(V3, /repositionTfGizmo\(\);/, 'updateCamera 里重摆');
  assert.match(V3, /const TF_LEN = 78;/, '手柄在屏幕上长度恒定');
  assert.match(V3, /callbacks\.onGizmoStart\(payload\)/, '按下交给主控');
  assert.match(V3, /callbacks\.onGizmoMove\(payload\)/, '拖动交给主控');
  assert.match(V3, /callbacks\.onGizmoEnd\(\)/, '松手提交');
  assert.match(V3, /callbacks\.onGizmoCancel\(\)/, '取消交回基准');
});

test('主控：轴拖按单位整体移动、一步撤销、3D 高度带保护', () => {
  assert.match(MAIN, /function beginAxisDrag\(\)/, '有起点');
  assert.match(MAIN, /function applyAxisDrag\(axis, total\)/, '有过程');
  assert.match(MAIN, /function endAxisDrag\(\)/, '有收尾');
  assert.match(MAIN, /mergeToUnits\(state\.model\.shapes, state\.selected\)/, '多选折成单位整体走');
  assert.match(MAIN, /const basis = \(axisDrag\.axes && axisDrag\.axes\[index\]\) \|\|/, '取本次拖动的世界 / 自身轴方向');
  assert.match(MAIN, /const delta = \[basis\[0\] \* step, basis\[1\] \* step, basis\[2\] \* step\];/, '只沿这根轴移动');
  assert.match(MAIN, /const verticalOnly = Math\.abs\(dz\) > 1e-9 && Math\.abs\(delta\[0\]\) < 1e-9 && Math\.abs\(delta\[1\]\) < 1e-9;/, '纯竖轴单独处理（平台距地高）');
  assert.match(MAIN, /heightFitsBands\(span\[0\], span\[1\]\)/, '高度带保护');
  assert.match(MAIN, /if \(!moved\) \{\n\s*state\.history\.pop\(\);/, '一下没动不留空撤销');
  assert.match(MAIN, /commitEdit\(\{ keepCamera: true \}\)/, '松手提交（镜头不动）');
  assert.match(MAIN, /onAxisStart: \(\) => beginAxisDrag\(\)/, '2D / 3D 都接起点');
  assert.match(MAIN, /onAxisMove: \(axis, total\) => applyAxisDrag\(axis, total\)/, '都接过程');
  assert.match(MAIN, /onAxisEnd: \(\) => endAxisDrag\(\)/, '都接收尾');
});

test('加选：工具里点任意一块都按整个构件进出（不再只算那一块）', () => {
  assert.match(MAIN, /function clickUnitsOf\(ref, grouped\)/, '点一下 = 一组单位');
  assert.match(MAIN, /return grouped\.units\.map\(\(unit\) => unitOfRef\(unit\)\)/, '用户编组整组算');
  assert.match(MAIN, /const unit = unitOfRef\(ref\);/, '普通构件折算成单位（工具整组）');
  assert.match(MAIN, /function selectionHasUnit\(unit\)/, '按单位查重');
  assert.match(MAIN, /function removeUnitFromSelection\(unit\)/, '按单位整件摘掉');
  assert.match(MAIN, /state\.selected\.push\(\{ type: unit\.type, id: unit\.id \}\)/, '加的是单位（group），不是单块 shape');
  assert.match(MAIN, /if \(allIn\) \{/, '已选就整件减选');
  assert.doesNotMatch(MAIN, /toggleRef\(/, '不再按单块 ref 切换');
});

test('多选 / 轴拖：工具整组走 moveTool（只改 shapes 不改参数，松手重算会弹回一部分）', () => {
  assert.match(MAIN, /function moveUnitBy\(doc, unit, delta\) \{/, '有统一的单位平移');
  assert.match(MAIN, /const toolId = unit\.type === 'group' \? toolIdFromGroup\(unit\.id\) : '';/, '整组取工具 id');
  assert.match(MAIN, /if \(toolId\) return moveToolGrounded\(doc, toolId, delta\);/, '整组走 moveToolGrounded（参数 + 挂件一起重算；装饰贴地也走这一条）');
  assert.match(MAIN, /for \(const unit of multiDrag\.units\) \{\s*if \(carried\.has\(unit\.ref\)\) continue;\s*moveUnitBy\(state\.doc, unit\.ref, \[step\[0\], step\[1\], 0\]\);/, '多选拖动走它');
  assert.match(MAIN, /for \(const unit of axisDrag\.units\) \{\s*if \(carried\.has\(unit\)\) continue;\s*moveUnitBy\(state\.doc, unit, delta\);/, '坐标轴拖动也走它');
  assert.doesNotMatch(MAIN, /for \(const unit of multiDrag\.units\) moveRef\(/, '多选拖动不再只挪 shapes');
  assert.doesNotMatch(MAIN, /for \(const unit of axisDrag\.units\) moveRef\(/, '轴拖不再只挪 shapes');
});

test('样式与说明：两根轴 / 三根轴都有样式，README 写了拖轴移动', () => {
  assert.match(CSS, /\.s2-axis-item/, '2D 轴样式');
  assert.match(CSS, /\.canvas3d \.tf-handle/, '3D 变换手柄样式');
  assert.match(README, /坐标轴/, 'README 提到坐标轴');
  assert.match(README, /单侧|对面固定/, 'README 写明单轴缩放口径');
});

// 3D 变换手柄（2026-12-26 按确认口径）：三模式、单侧锚定、吸附、平面拖动与回调接线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  rotationMatrixAboutAxis, rotateAboutPivot, snapToStep, snapScaleFactor,
  scaleFactorFromDrag, scaleFromAnchor, planeDragMeters, transformVector,
} from '../src/shared/transform-gizmo.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/renderer/main.js');
const VIEW3D = read('../src/renderer/view3d.js');
const HTML = read('../src/renderer/index.html');
const CSS = read('../src/renderer/style.css');
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

test('绕轴旋转：Z 90° 把 +X 转到 +Y；X 90° 把 +Y 转到 +Z；绕别的 pivot 转也一致', () => {
  const z = transformVector(rotationMatrixAboutAxis([0, 0, 1], 90), [1, 0, 0]);
  near(z[0], 0); near(z[1], 1); near(z[2], 0);
  const x = transformVector(rotationMatrixAboutAxis([1, 0, 0], 90), [0, 1, 0]);
  near(x[0], 0); near(x[1], 0); near(x[2], 1);
  const p = rotateAboutPivot(rotationMatrixAboutAxis([0, 0, 1], 90), [5, 2, 1], [3, 2, 0]);
  near(p[0], 3); near(p[1], 4); near(p[2], 1);
});

test('吸附：位移按步长四舍五入；缩放从 1 起算、默认 25% 一档；负方向也对', () => {
  near(snapToStep(0.36, 0.1), 0.4);
  near(snapToStep(-0.36, 0.1), -0.4);
  near(snapToStep(23, 10), 20);
  near(snapScaleFactor(1.36, 0.25), 1.25);
  near(snapScaleFactor(1.38, 0.25), 1.5);
  near(snapScaleFactor(0.1, 0.25), 0.25, 1e-9);
  const factor = scaleFactorFromDrag(72, 72);
  near(factor, 2);
  near(scaleFactorFromDrag(-36, 72), 0.5);
  assert.ok(scaleFactorFromDrag(-9999, 72) >= 0.05, '缩小不会变负数 / 反向');
});

test('单轴单侧缩放：对面锚点固定，拖过零也只逼近最小尺寸（由上层封底）', () => {
  near(scaleFromAnchor(2, 0, 1.5), 3);
  near(scaleFromAnchor(2, 2, 1.5), 2, 1e-12); // 对面边本身不动
  near(scaleFromAnchor(2, 0, 0.5), 1);
  const p = planeDragMeters(10, -5, [[2, 0], [0, 4]]);
  near(p[0], 5); near(p[1], -1.25);
  assert.equal(planeDragMeters(1, 1, [[1, 0], [2, 0]]), null, '两轴投影重合成一条线时不给错误位移');
});

test('3D 手柄：一次只显示当前模式；不画轴字母；环只取朝向镜头的一半', () => {
  assert.match(VIEW3D, /const tfModeGroups = \{\};/);
  assert.match(VIEW3D, /tfModeGroups\[mode\]\.style\.display = mode === tfMode \? '' : 'none'/);
  assert.match(VIEW3D, /const facing = Math\.abs\(nVec\.dot\(toCam\)\);/);
  assert.match(VIEW3D, /const near = .*toCam\.x \+/);
  assert.doesNotMatch(VIEW3D, /class: 'tf-axis-name'/, '不画轴字母');
  assert.match(VIEW3D, /const TF_LEN = 78;/, '屏幕上固定长度');
  assert.match(VIEW3D, /h\.hit\.setAttribute\('d', d\);\s*h\.vis\.ring\.setAttribute\('d', d\);/);
  assert.match(CSS, /\.tf-handle:hover \.tf-line/);
  assert.match(CSS, /\.tf-handle\.dragging \.tf-line/);
  assert.match(CSS, /\.canvas3d \.tf-gizmo \{[^}]*pointer-events: none;/);
});

test('手柄模式与快捷键：移动 / 旋转 / 缩放按钮常显；W / E / R 与按钮等效，右键看视角时让位', () => {
  assert.match(HTML, /id="tfSnapPop"/);
  assert.match(MAIN, /modes\.id = 'transformModes';/);
  assert.match(MAIN, /setTransformMode\(modeBtn\.dataset\.transformMode\)/);
  const keyBlock = MAIN.slice(MAIN.indexOf('// W / E / R：3D 变换模式'), MAIN.indexOf('// Z：3D 视口里'));
  assert.match(keyBlock, /!\(view3d && view3d\.isRightButtonHeld && view3d\.isRightButtonHeld\(\)\)/);
  assert.match(MAIN, /if \(view3d && view3d\.gizmoDragging && view3d\.gizmoDragging\(\)\) return;/);
  // 路线节点按 R 仍然先拉线，不被缩放模式抢走。
  assert.ok(MAIN.indexOf('if (key === \'r\' && !ctrl && !event.altKey && sel.type === \'route-node\')')
    < MAIN.indexOf("key === 'w' ? 'move'"));
  // 视角导航只在按住右键时跑（否则按 W 切模式会同时把镜头拖走）。
  assert.match(VIEW3D, /if \(host\.classList\.contains\('hidden'\) \|\| !keys\.size \|\| !rightHeld\) return;/);
});

test('主控变换：基准一次；移动 / 旋转 / 缩放各自从基准算总账；一次拖动一步撤销，Esc 还原', () => {
  assert.match(MAIN, /function beginGizmoDrag\(payload\)/);
  assert.match(MAIN, /edit = \{[\s\S]{0,260}?base,[\s\S]{0,180}?moved: false/);
  assert.match(MAIN, /function afterGizmoApply\(\)/);
  assert.match(MAIN, /const changed = JSON\.stringify\(state\.doc\) !== gizmoEdit\.base;/);
  assert.match(MAIN, /function endGizmoDrag\(\)/);
  assert.match(MAIN, /if \(!moved\) \{[\s\S]{0,80}?state\.history\.pop\(\);/);
  assert.match(MAIN, /function cancelGizmoDrag\(\)/);
  assert.match(MAIN, /state\.doc = JSON\.parse\(edit\.base\);/);
  assert.match(MAIN, /function applyGizmoMove\(payload\)/);
  assert.match(MAIN, /function applyGizmoRotate\(payload\)/);
  assert.match(MAIN, /function applyGizmoScale\(payload\)/);
  assert.match(MAIN, /onGizmoStart: \(payload\) => beginGizmoDrag\(payload\)/);
  assert.match(MAIN, /onGizmoEnd: \(\) => endGizmoDrag\(\)/);
  assert.match(MAIN, /onGizmoCancel: \(\) => cancelGizmoDrag\(\)/);
});

test('缩放：装饰单轴对面固定、中心等比；多选整组作为一体；不能压成零 / 负 / 镜像', () => {
  assert.match(MAIN, /anchor = edit\.sign > 0 \? lo : hi;/);
  assert.match(MAIN, /nextC = anchor \+ \(c - anchor\) \* fActual/);
  assert.match(VIEW3D, /const snapped = Boolean\(snapCfg && snapCfg\.on\) && !tfSnapInvert;/);
  assert.match(VIEW3D, /factor = Math\.max\(0\.05, factor\);/);
  assert.match(MAIN, /edit\.pivot\[a\] \+ \(item\.box\[a \* 2\] - edit\.pivot\[a\]\) \* factor/);
  // 圆柱 / 圆锥保持圆形截面；径向单轴改直径，高度轴改高。
  assert.match(MAIN, /圆柱 \/ 圆锥的 X、Y 都是直径（没有椭圆字段）/);
  assert.match(MAIN, /const radialScale = edit\.uniform \|\| localIndex\.get\(item\.id\) !== 2;/);
});

test('吸附默认值与 UI：三类独立开关和调档；默认 0.1 m / 10° / 25%；按住 X 临时反转', () => {
  assert.match(MAIN, /move: Object\.freeze\(\{ on: true, step: 0\.1 \}\)/);
  assert.match(MAIN, /rotate: Object\.freeze\(\{ on: true, step: 10 \}\)/);
  assert.match(MAIN, /scale: Object\.freeze\(\{ on: true, step: 0\.25 \}\)/);
  for (const id of ['tfSnapMoveOn', 'tfSnapMoveStep', 'tfSnapRotateOn', 'tfSnapRotateStep', 'tfSnapScaleOn', 'tfSnapScaleStep']) {
    assert.match(HTML, new RegExp(`id="${id}"`));
  }
  assert.match(VIEW3D, /if \(lower === 'x' && !event\.ctrlKey && !event\.metaKey && !event\.altKey\) tfSnapInvert = true;/);
  assert.match(VIEW3D, /if \(event\.key\.toLowerCase\(\) === 'x'\) tfSnapInvert = false;/);
  assert.match(MAIN, /function readSnap3dControls\(\)/);
  assert.match(MAIN, /\$\('tfSnapPop'\)\.addEventListener\('change', readSnap3dControls\)/);
  assert.match(MAIN, /window\.localStorage\.setItem\('lw\.snap3d'/);
});

test('旋转范围：装饰 + 四类房间 / 平台；做不了的整组拒绝并在画面正中说明', () => {
  assert.match(MAIN, /const rotate = allTools && tools\.every\(\(tool\) => isDecor3dType\(tool\.type\) \|\| isRoomTiltTool\(tool\)\);/);
  assert.match(MAIN, /const scale = allTools && tools\.every\(\(tool\) => tool\.type !== 'cut' && tool\.type !== 'stair'\);/);
  assert.match(MAIN, /flashCenterMessage\(info\.reason \|\| '这个对象不能在这个模式下变换'\)/);
  assert.match(MAIN, /function flashCenterMessage\(/);
  assert.match(CSS, /\.center-flash \{[^}]*left: 50%; top: 46%;/);
  // 不能把选中里能动的悄悄动一半；能力不满足就不画这套手柄。
  assert.match(VIEW3D, /if \(!tfCaps\[tfMode\]\) return null;/);
  // 房间 / 平台：走整件 3D 旋转；挂载装饰已在宿主里跟着转的不要重复转。
  assert.match(MAIN, /if \(isRoomTiltTool\(tool\)\) \{\s*const out = rotateRoomTiltByMatrix\(state\.doc, item\.id, R, gizmoEdit\.pivot\);/);
  assert.match(MAIN, /kind: 'room', id/);
  assert.match(MAIN, /kind: 'decor', id/);
  assert.match(MAIN, /const carried = carriedBySelection\(units, state\.doc\);\s*edit\.items = \[\];/);
  // 手柄中心和主控旋转支点同口径：点工具里的一块也算整件单位，不取那一片墙的 AABB。
  assert.match(MAIN, /const focusUnit = focusRef \? unitOfRef\(focusRef\) : null;\s*const focusBox = focusUnit \? refAabb\(state\.doc, focusUnit\) : null;/);
});

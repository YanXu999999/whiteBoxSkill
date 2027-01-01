// 3D 世界坐标 / 自身坐标（2026-12-18，参考 UE）：所有房间 / 通道 / 门窗 / 装饰都有自身坐标系；
// 左上角「高度标注」右侧两个状态 + Z 键切换；自身模式按最后选中的构件轴拖。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { toolLocalAxes } from '../src/shared/leveltools.js';
import { createRoom, createDoor } from '../src/shared/leveltools.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const MAIN = read('../src/renderer/main.js');
const VIEW3D = read('../src/renderer/view3d.js');
const CSS = read('../src/renderer/style.css');

const near = (actual, expected, msg = '') => {
  assert.equal(actual.length, expected.length, msg + ' 维度');
  for (let i = 0; i < expected.length; i += 1) {
    assert.ok(Math.abs(actual[i] - expected[i]) < 1e-6, `${msg} [${i}] ${actual[i]} ≠ ${expected[i]}`);
  }
};
const nearAxes = (axes, expected, msg = '') => {
  assert.ok(axes, msg + ' 有自身坐标系');
  for (let i = 0; i < 3; i += 1) near(axes[i], expected[i], msg + ' 轴' + i);
};
const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

test('自身坐标系：房间 / 平台 / 自定义轮廓 / 通道 / 桥 / 楼梯 跟着自身的朝向', () => {
  nearAxes(toolLocalAxes(null, { type: 'room', footprint: [0, 6, 0, 4], yaw: 0 }), IDENTITY, 'room 朝 0');
  nearAxes(toolLocalAxes(null, {
    type: 'room', yaw: 90, center: [0, 0], width: 6, depth: 4,
  }), [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], 'room 朝 +Y');
  nearAxes(toolLocalAxes(null, {
    type: 'platform', yaw: 180, center: [0, 0], width: 4, depth: 4,
  }), [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], 'platform 转 180°');
  nearAxes(toolLocalAxes(null, {
    type: 'deck', yaw: -90, center: [0, 0], width: 4, depth: 4, height: 3,
  }), [[0, -1, 0], [1, 0, 0], [0, 0, 1]], 'deck 朝 -Y');
  nearAxes(toolLocalAxes(null, {
    type: 'polyroom', polygon: [[0, 0], [0, 5], [4, 5], [4, 0]],
  }), [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], '自定义房间：首段方向 = 自身 X');
  nearAxes(toolLocalAxes(null, {
    type: 'polyplatform', polygon: [[0, 0], [3, 4], [3, 6], [0, 2]],
  }), [[0.6, 0.8, 0], [-0.8, 0.6, 0], [0, 0, 1]], '自定义平台：斜的首段也归一成单位轴');
  nearAxes(toolLocalAxes(null, {
    type: 'corridor', path: [[0, 0], [0, 8], [5, 8]],
  }), [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], '通道：首段方向');
  nearAxes(toolLocalAxes(null, {
    type: 'bridge', path: [[0, 0, 1], [-4, 0, 2]],
  }), [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], '桥：首段水平方向，Z 仍向上');
  nearAxes(toolLocalAxes(null, {
    type: 'stair', path: [[0, 0], [2, 0], [2, 3]],
  }), [[1, 0, 0], [0, 1, 0], [0, 0, 1]], '楼梯：首段方向');
  nearAxes(toolLocalAxes(null, {
    type: 'wall', line: [0, 0, 3, 4],
  }), [[0.6, 0.8, 0], [-0.8, 0.6, 0], [0, 0, 1]], '墙：线的方向');
  nearAxes(toolLocalAxes(null, {
    type: 'railing', line: [2, 5, 2, 8],
  }), [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], '栏杆：线的方向');
});

test('自身坐标系：门 / 门廊 / 窗 / 窄檐 跟宿主墙，装饰跟自己的 yaw / pitch / roll', () => {
  // 自由摆放的门（axis = y）：u / v / w 就是它自己的三根轴
  nearAxes(toolLocalAxes(null, {
    type: 'door', axis: 'y', center: [1, 2], width: 1, height: 2, thickness: 0.15, z: 0,
  }), [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], '自由门（沿 Y）');
  nearAxes(toolLocalAxes(null, {
    type: 'window', axis: 'x', center: [1, 2], width: 1, height: 1, thickness: 0.15, z: 0,
  }), [[1, 0, 0], [0, 1, 0], [0, 0, 1]], '自由窗（沿 X）');
  // 挂在旋转 90° 房间墙上的门：取宿主墙的 frame.u / v / w
  const doc = { meta: { levelId: 'CS01' }, areas: [], birdseye: { shapes: [], markers: [], tools: [] } };
  const room = createRoom(doc, { x0: 0, y0: 0, x1: 6, y1: 4 }, {
    area: { id: 'A1', aabb: [0, 20, 0, 20, 0, 8] }, z: 0,
  }).tool;
  room.yaw = 90;
  room.center = [3, 2];
  room.width = 6;
  room.depth = 4;
  const door = createDoor(doc, [5, 2], 'y', {
    area: { id: 'A1', aabb: [0, 20, 0, 20, 0, 8] }, z: 0,
  });
  assert.equal(door.ok, true);
  const doorTool = doc.birdseye.tools.find((t) => t.type === 'door');
  assert.ok(doorTool);
  const axes = toolLocalAxes(doc, doorTool);
  assert.ok(axes, '挂墙的门有自身坐标系');
  assert.ok(Math.abs(axes[2][2] - 1) < 1e-6, 'Z 仍大致向上');
  // 装饰：yaw 直接转；立方体 / 圆柱 / 圆锥带 pitch、roll 时三根轴都跟着转（单位正交）。
  nearAxes(toolLocalAxes(null, {
    type: 'cylinder', center: [0, 0], radius: 0.5, height: 2, z: 0, yaw: 90, pitch: 0, roll: 0,
  }), [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], '圆柱 yaw 90°');
  const tilted = toolLocalAxes(null, {
    type: 'cube', center: [0, 0], width: 2, depth: 2, height: 2, z: 0, yaw: 0, pitch: 90, roll: 0,
  });
  assert.ok(tilted, '躺平的立方体有自身坐标系');
  near(tilted[0], [0, 0, 1], 'pitch 90° 后本地 X 转到上方');
  near(tilted[1], [0, 1, 0], '本地 Y 仍是左右方向');
  near(tilted[2], [-1, 0, 0], '本地 Z 转到 -X');
  for (const axis of tilted) {
    assert.ok(Math.abs(Math.hypot(axis[0], axis[1], axis[2]) - 1) < 1e-6, '单位轴');
  }
  assert.equal(toolLocalAxes(null, { type: 'unknown' }), null, '未知类型退回世界轴');
  assert.equal(toolLocalAxes(null, null), null);
});

test('3D 世界 / 自身切换：两个状态在高度标注右侧，标注（Z），三套手柄共用同一组轴', () => {
  // 按钮：由 JS 动态建在 #tools3d（高度标注 → 世界坐标（Z）/ 自身坐标（Z））
  const ensure = MAIN.slice(MAIN.indexOf('function ensureHeightLabelButton()'), MAIN.indexOf('// ---------- 启动 ----------'));
  assert.match(ensure, /btn\.dataset\['3d'\] = 'height';/);
  assert.match(ensure, /bar\.appendChild\(btn\);/);
  assert.match(ensure, /\['world', 'space-world', '世界坐标（Z）'/);
  assert.match(ensure, /\['local', 'space-local', '自身坐标（Z）'/);
  assert.doesNotMatch(ensure, /切换键：Z|俯览/, '快捷键统一写（Z），不再用旧写法');
  assert.ok(ensure.indexOf("b.dataset['3d'] = kind") > 0);
  assert.match(MAIN, /kind === 'space-world' \? state\.coordSpace === 'world'/);
  assert.match(MAIN, /kind === 'space-local' \? state\.coordSpace === 'local'/);
  // 状态：默认世界坐标，可持久化；切换函数调 view3d.setCoordSpace 并重画按钮高亮
  assert.match(MAIN, /coordSpace: \(\(\) => \{[\s\S]*?window\.localStorage\.getItem\('lw\.coordSpace'\) === 'local' \? 'local' : 'world'/);
  const setter = MAIN.slice(MAIN.indexOf('function setCoordSpace(next) {'), MAIN.indexOf('function renderViewbar() {'));
  assert.match(setter, /state\.coordSpace = space;/);
  assert.match(setter, /window\.localStorage\.setItem\('lw\.coordSpace', space\)/);
  assert.match(setter, /if \(view3d\) view3d\.setCoordSpace\(space\);/);
  assert.match(setter, /renderViewbar\(\);/);
  assert.match(MAIN, /view3d\.setCoordSpace\(state\.coordSpace\);/);
  // 点击两个状态按钮
  assert.match(MAIN, /btn\.dataset\['3d'\] === 'space-world' \|\| btn\.dataset\['3d'\] === 'space-local'/);
  // Z 键：只在白盒 3D 视口、没在输入框 / 弹窗 / 命令面板里时切换；Ctrl+Z 仍是撤销
  const z = MAIN.slice(MAIN.indexOf("// Z：3D 视口里在世界坐标 / 自身坐标之间切换"), MAIN.indexOf("// H / G：点墙快捷条可见时"));
  assert.match(z, /if \(key === 'z' && !ctrl && !event\.altKey && !event\.shiftKey/);
  assert.match(z, /currentMode\(\) === 'whitebox' && state\.view === '3d' && state\.model/);
  assert.match(z, /!state\.modals\.length && !state\.palette\.open/);
  assert.match(z, /setCoordSpace\(state\.coordSpace === 'local' \? 'world' : 'local'\);/);
  assert.ok(MAIN.indexOf("if (ctrl && key === 'z' && !event.shiftKey)") > MAIN.indexOf(z), 'Ctrl+Z 撤销在 Z 切换之后仍然生效（ctrl 不满足 Z 切换条件）');
  // 3D：焦点件（最后选中）的自身轴 + 焦点轴心，多选不再用并集中心（UE 口径）。
  assert.match(VIEW3D, /function selectionFocusAabb\(\) \{[\s\S]*?const focus = selectionSet\[selectionSet\.length - 1\];/);
  assert.match(VIEW3D, /function selectionLocalAxes\(\) \{[\s\S]*?toolLocalAxes\(docLike, tool\)/);
  const axesFn = VIEW3D.slice(VIEW3D.indexOf('function tfAxes()'), VIEW3D.indexOf('function tfTarget()'));
  assert.match(axesFn, /if \(coordSpace !== 'local'\) return tfIdentityAxes\(\);/);
  assert.match(axesFn, /const axes = selectionLocalAxes\(\);/);
  assert.match(VIEW3D, /setCoordSpace\(next\) \{/);
  assert.match(VIEW3D, /coordSpace = space;\s*updateCamera\(\);/);
  // 旋转把手柄所在轴直接交给主控（世界坐标不跟物体、自身坐标才跟物体）；颜色固定为 UE 的 X/Y/Z 三色。
  assert.match(MAIN, /const axis = gizmoEdit\.axes\[axisIndex\] \|\| \[1, 0, 0\];/);
  assert.match(VIEW3D, /class: `tf-handle tf-\$\{mode\}-\$\{kind\} tf-axis-\$\{axis == null \? 'uniform' : axis\}`/);
  assert.match(CSS, /\.canvas3d \.tf-axis-0 \{ color: var\(--tf-x\); \}/);
  assert.match(CSS, /\.canvas3d \.tf-axis-1 \{ color: var\(--tf-y\); \}/);
  assert.match(CSS, /\.canvas3d \.tf-axis-2 \{ color: var\(--tf-z\); \}/);
  // 主控轴拖：一次拖动记下三根轴；局部轴按方向向量投影量落数据；高度带保护对任意带 Z 的轴都生效
  assert.match(MAIN, /function axisDragAxes\(\) \{/);
  assert.match(MAIN, /axes: axisDragAxes\(\),/);
  assert.match(MAIN, /const axis = gizmoEdit\.axes\[i\] \|\| \[/);
  assert.match(MAIN, /if \(Math\.abs\(dz\) > 1e-9\) \{[\s\S]*?heightIntervalAfterMove\(unit, dz\)/);
  // 样式：分隔条 + 两个状态沿用 .seg button 的选中态
  assert.match(CSS, /#tools3d \.coord-space-sep \{/);
});

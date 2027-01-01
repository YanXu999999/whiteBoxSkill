// 2026-12-16 用户拍板：装饰里新增「楼梯」「平台」两个组件——可走、挂载。
// 2026-12-17 用户口径：楼梯 = 起点 + 终点两点绘制（像通道），直线 / 圆弧可选，单级高 & 单级步长默认 18 cm × 28 cm（约 32.7°）；
// 平台 = 立柱 / 填充两种自动落地支承，默认距地高 3 m；拖平台高度轴改「距地高」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  TOOL_TYPES, TOOLS, DECOR_TYPES, toolById, toolLabel, isDecorType,
  createRoom, createStair, createDeck, setStairPath, migrateLegacyStairs, stairMetrics, snapStairNextPoint,
  findTool, mountedDecor, moveTool, resizeToolToAabb, setToolField,
  duplicateTool, mirrorToolsInPlace, removeTool, decorGround, toolSummary,
} from '../src/shared/leveltools.js';
import { buildModel } from '../src/shared/model.js';

const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const VIEW2D_SRC = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const VIEW3D_SRC = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');

const AREA = { id: 'A1', aabb: [0, 40, 0, 30, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '楼梯 / 平台装饰测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: 3, ...extra };
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape && shape.tool === toolId);
}

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

test('声明表：stair / deck 属于装饰；楼梯改成路径工具（起点 + 终点），默认单级高 / 步长 18 / 28 cm', () => {
  assert.ok(TOOL_TYPES.includes('stair'));
  assert.ok(TOOL_TYPES.includes('deck'));
  assert.equal(toolById('stair').cat, 'decor');
  assert.equal(toolById('deck').cat, 'decor');
  assert.equal(toolLabel('stair'), '楼梯');
  assert.equal(toolLabel('deck'), '平台');
  assert.equal(isDecorType('stair'), true);
  assert.equal(isDecorType('deck'), true);
  assert.ok(DECOR_TYPES.includes('stair') && DECOR_TYPES.includes('deck'));
  assert.equal(toolById('stair').path, true);
  assert.equal(toolById('stair').twoPoint, true);
  assert.equal(toolById('stair').default, undefined, '楼梯不再拖矩形');
});

test('楼梯（直线）：起点 / 终点两点；级数 = 水平长度 ÷ 步长，总高 = 级数 × 单级高；默认 18 / 28 cm（约 32.7°）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 12, y0: 2, y1: 9 }, ctx()).tool;
  const res = createStair(doc, [[3, 3], [5, 3]], ctx({ hostToolId: room.id }));
  assert.equal(res.ok, true, res.reason);
  const stair = res.tool;
  assert.equal(stair.type, 'stair');
  assert.deepEqual(stair.path, [[3, 3], [5, 3]]);
  assert.equal(stair.width, 1.2);
  assert.equal(stair.stepHeight, 0.18, '单级高默认 0.18 m = 18 cm');
  assert.equal(stair.stepRun, 0.28, '单级步长默认 0.28 m = 28 cm');
  assert.equal(stair.mode, 'straight');
  assert.deepEqual(stair.host, { tool: room.id });
  assert.equal(stair.height, undefined, '总升高不再手填 / 不存');
  const m = stairMetrics(stair);
  assert.equal(m.steps, 7, '2 m ÷ 0.28 m = 7.14 → 7 级');
  near(m.rise, 1.26, 1e-9, '7 级 × 0.18 m = 1.26 m');
  assert.equal(m.pathLength, 2);
  const shapes = shapesOf(doc, stair.id);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].kind, 'stair');
  assert.equal(shapes[0].part, 'body');
  assert.equal(shapes[0].stairSteps, 7);
  assert.ok(shapes[0].obb);
  assert.deepEqual(shapes[0].obb.size, [2, 1.2, 1.26]);
  assert.deepEqual(shapes[0].aabb, [3, 5, 2.4, 3.6, 0, 1.26]);
  assert.ok(toolSummary(stair).includes('7 级'));
  // 改步长 / 单级高 / 梯段宽 → 即时重算级数、总高与几何
  assert.equal(setToolField(doc, stair.id, 'stepRun', 0.25).ok, true);
  assert.equal(stairMetrics(stair).steps, 8, '2 m ÷ 0.25 m = 8 级');
  near(shapesOf(doc, stair.id)[0].aabb[5], 1.44, 1e-9, '总升高 8 × 0.18');
  assert.equal(setToolField(doc, stair.id, 'stepHeight', 0.15).ok, true);
  near(stairMetrics(stair).rise, 1.2, 1e-9, '8 × 0.15');
  assert.equal(shapesOf(doc, stair.id)[0].stairSteps, 8);
  assert.equal(setToolField(doc, stair.id, 'width', 1.5).ok, true);
  near(shapesOf(doc, stair.id)[0].obb.size[1], 1.5, 1e-9);
});

test('楼梯（圆弧）：起点、终点是弧的两端；角度默认 90°、可换左右；弧长 ÷ 步长 得级数', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 24, y0: 2, y1: 16 }, ctx()).tool;
  const res = createStair(doc, [[14, 4], [17, 4]], ctx({
    hostToolId: room.id, mode: 'arc', curveAngle: 90, curveSide: 'left',
  }));
  assert.equal(res.ok, true, res.reason);
  const stair = res.tool;
  assert.equal(stair.mode, 'arc');
  assert.equal(stair.curveAngle, 90);
  assert.equal(stair.curveSide, 'left');
  const m = stairMetrics(stair);
  near(m.radius, 3 / Math.SQRT2, 1e-3, 'R = 弦长 ÷ (2 sin(θ/2))');
  near(m.pathLength, m.radius * Math.PI / 2, 1e-6, '弧长 = R × θ');
  assert.equal(m.steps, Math.max(1, Math.round(m.pathLength / 0.28)));
  near(m.rise, m.steps * 0.18, 1e-9);
  assert.ok(m.center[1] < 4, '向左弯：圆心在弦的右侧（南），弧凸向左（北）');
  const shapes = shapesOf(doc, stair.id);
  assert.ok(shapes.length > 1, '圆弧楼梯物化成多段短直梯');
  assert.ok(shapes.every((shape) => shape.kind === 'stair' && shape.obb));
  assert.equal(shapes.reduce((sum, shape) => sum + shape.stairSteps, 0), m.steps, '各段踏步级数合计 = 总级数');
  near(shapes[0].aabb[4], 0, 1e-9, '第一段从地面起步');
  near(shapes[shapes.length - 1].aabb[5], m.rise, 1e-6, '最后一段顶 = 总升高');
  // 换弯曲方向 / 角度 → 重算（圆心换到另一侧）
  assert.equal(setToolField(doc, stair.id, 'curveSide', 'right').ok, true);
  assert.ok(stairMetrics(stair).center[1] > 4, '向右弯：圆心在北');
  assert.equal(setToolField(doc, stair.id, 'curveAngle', 60).ok, true);
  assert.equal(setToolField(doc, stair.id, 'curveAngle', 90).ok, true, '改回 90');
  // 改回直线 → 只一件 stair，两点仍是起点 / 终点
  assert.equal(setToolField(doc, stair.id, 'mode', 'straight').ok, true);
  assert.equal(shapesOf(doc, stair.id).length, 1);
  assert.deepEqual(stair.path, [[14, 4], [17, 4]]);
});

test('拖端点改楼梯：setStairPath 两个点自由移动并重算；decorProbePoint / setDecorPlanPoint 按整段走', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 20, y0: 2, y1: 14 }, ctx()).tool;
  const stair = createStair(doc, [[3, 3], [5, 3]], ctx({ hostToolId: room.id })).tool;
  const out = setStairPath(doc, stair.id, [[4, 4], [8, 6]]);
  assert.equal(out.ok, true, out.reason);
  assert.deepEqual(stair.path, [[4, 4], [8, 6]]);
  const d = Math.hypot(4, 2);
  assert.equal(stairMetrics(stair).steps, Math.round(d / 0.28));
  near(shapesOf(doc, stair.id)[0].aabb[5], Math.round(d / 0.28) * 0.18, 1e-6);
  assert.equal(setStairPath(doc, stair.id, [[4, 4], [4, 4]]).ok, false, '起终点重合拒绝');
});

test('旧版矩形 stair 载入迁移：变两点路径，保留旧总高与旧路径长；再存就是新口径', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 30, y0: 2, y1: 26 }, ctx()).tool;
  doc.birdseye.tools.push({
    id: 'T99', type: 'stair', areaId: 'A1',
    footprint: [17, 23, 14.1, 15.9], center: [20, 15], width: 6, depth: 1.8, yaw: 0,
    height: 2, z: 0, host: { tool: room.id },
  });
  assert.equal(migrateLegacyStairs(doc), true);
  const stair = findTool(doc, 'T99');
  assert.deepEqual(stair.path, [[17, 15], [23, 15]]);
  assert.equal(stair.width, 1.8, '旧 depth（跨向）→ 新 width（梯段宽）');
  assert.equal(stair.mode, 'straight');
  assert.equal(migrateLegacyStairs(doc), false, '已经是新口径就不再动');
  const m = stairMetrics(stair);
  assert.equal(m.steps, 11, '旧总高 2 m ÷ 默认 0.18 m = 11.1 → 11 级');
  near(m.rise, 2, 0.01, '迁移保留旧总升高（单级高取 3 位小数，允许毫米级误差）');
  near(stair.stepHeight, 2 / 11, 1e-3, '旧总高 2 m / 11 级');
  near(stair.stepRun, 6 / 11, 1e-3, '旧路径长 6 m / 11 级');
  assert.equal(stair.footprint, undefined);
  assert.equal(stair.height, undefined);
  const shapes = shapesOf(doc, 'T99');
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].stairSteps, 11);
});

test('平台装饰：默认距地高 3 m；立柱式 = 台板 + 四角四根圆柱落地', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 18, y0: 2, y1: 14 }, ctx()).tool;
  const res = createDeck(doc, { x0: 4, x1: 10, y0: 4, y1: 9 }, ctx({ hostToolId: room.id }));
  assert.equal(res.ok, true, res.reason);
  const deck = res.tool;
  assert.equal(deck.height, 3, '平台默认距地高 3 m');
  assert.equal(deck.base, 'posts', '默认立柱式');
  const posts = shapesOf(doc, deck.id);
  assert.equal(posts.length, 5, '一件台板 + 四根圆柱');
  assert.equal(posts.filter((shape) => shape.kind === 'platform').length, 1);
  const columns = posts.filter((shape) => shape.kind === 'cylinder');
  assert.equal(columns.length, 4);
  assert.deepEqual(posts[0].aabb, [4, 10, 4, 9, 2.8, 3]);
  for (const column of columns) {
    assert.equal(column.aabb[4], 0, '圆柱从地面起');
    assert.equal(column.aabb[5], 2.8, '圆柱顶到台板底面');
    assert.ok(Math.abs((column.aabb[1] - column.aabb[0]) - (column.aabb[3] - column.aabb[2])) < 1e-9, '圆柱截面是正圆外接方盒');
  }
  const centers = columns.map((shape) => [(shape.aabb[0] + shape.aabb[1]) / 2, (shape.aabb[2] + shape.aabb[3]) / 2]);
  assert.equal(new Set(centers.map((p) => Math.round(p[0] * 100))).size, 2);
  assert.equal(new Set(centers.map((p) => Math.round(p[1] * 100))).size, 2);
  assert.equal(setToolField(doc, deck.id, 'base', 'fill').ok, true);
  assert.equal(deck.base, 'fill');
  assert.equal(setToolField(doc, deck.id, 'base', 'posts').ok, true);
  assert.equal(deck.base, 'posts');
  assert.equal(setToolField(doc, deck.id, 'base', 'nonsense').ok, false);
});

test('平台装饰：填充式 = 台板下方一块缩进的方柱，从地面顶到台板底；改尺寸 / 朝向重算', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 16, y0: 2, y1: 12 }, ctx()).tool;
  const res = createDeck(doc, { x0: 4, x1: 10, y0: 4, y1: 9 }, ctx({
    hostToolId: room.id, height: 3.2, thickness: 0.2, base: 'fill',
  }));
  assert.equal(res.ok, true, res.reason);
  const deck = res.tool;
  assert.equal(deck.type, 'deck');
  assert.equal(deck.base, 'fill');
  assert.deepEqual(deck.host, { tool: room.id });
  let shapes = shapesOf(doc, deck.id);
  assert.equal(shapes.length, 2, '一件台板 + 一块缩进方柱');
  assert.equal(shapes[0].kind, 'platform');
  assert.equal(shapes[0].part, 'body');
  assert.deepEqual(shapes[0].aabb, [4, 10, 4, 9, 3, 3.2]);
  const fill = shapes.find((shape) => shape.part === 'fill');
  assert.ok(fill);
  assert.equal(fill.kind, 'cube');
  assert.deepEqual(fill.aabb, [4.4, 9.6, 4.4, 8.6, 0, 3], '比平台每边缩进 0.4 m，从地面到台板底');
  const ground = decorGround({
    shapes: doc.birdseye.shapes.map((shape) => ({ ...shape, levelIndex: 0 })), levelIndex: 0, x: 6, y: 6,
  });
  assert.equal(ground.ok, true);
  assert.equal(ground.z, 3.2);
  assert.equal(setToolField(doc, deck.id, 'thickness', 0.4).ok, true);
  assert.ok(Math.abs(shapesOf(doc, deck.id)[0].aabb[4] - 2.8) < 1e-9);
  assert.equal(setToolField(doc, deck.id, 'height', 0.2).ok, true, '距地高缩到比板厚还小时夹板厚');
  assert.ok(Number(deck.thickness) <= Number(deck.height) + 1e-9);
  assert.equal(setToolField(doc, deck.id, 'height', 3.2).ok, true);
  assert.equal(setToolField(doc, deck.id, 'thickness', 0.2).ok, true);
  assert.equal(setToolField(doc, deck.id, 'footprintWidth', 7).ok, true);
  assert.equal(setToolField(doc, deck.id, 'footprintDepth', 6).ok, true);
  assert.equal(setToolField(doc, deck.id, 'yaw', 90).ok, true);
  assert.ok(shapesOf(doc, deck.id)[0].obb, '转过角度带 obb');
  assert.equal(shapesOf(doc, deck.id)[0].kind, 'platform');
});

test('平台高度轴：主控的 Z 轴拖 / Shift 上下拖 = 改「距地高」（不是把平台抬离地面）', () => {
  assert.match(MAIN_SRC, /axisTool && axisTool\.type === 'deck'/);
  assert.match(MAIN_SRC, /setToolField\(state\.doc, axisToolId, 'height'/);
  assert.match(MAIN_SRC, /\(findTool\(state\.doc, toolIdFromGroup\(ref\.id\)\) \|\| \{\}\)\.type === 'deck'/);
});

test('挂载：宿主平移 / 缩放 / 删除时楼梯与平台跟着走，自身尺寸不随宿主缩放', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 12, y0: 2, y1: 9 }, ctx()).tool;
  const stair = createStair(doc, [[3, 3], [5, 3]], ctx({ hostToolId: room.id })).tool;
  const deck = createDeck(doc, { x0: 4, x1: 10, y0: 4, y1: 9 }, ctx({ hostToolId: room.id, height: 3, thickness: 0.2 })).tool;
  assert.deepEqual(mountedDecor(doc, room.id).map((item) => item.id).sort(), [stair.id, deck.id].sort());

  const stairBox = shapesOf(doc, stair.id)[0].aabb.slice();
  const deckBox = shapesOf(doc, deck.id)[0].aabb.slice();
  assert.equal(moveTool(doc, room.id, [2, 1, 0]), true);
  const stairMoved = shapesOf(doc, stair.id)[0].aabb;
  const deckMoved = shapesOf(doc, deck.id)[0].aabb;
  near(stairMoved[0], stairBox[0] + 2, 1e-6, '楼梯跟着宿主 X');
  near(stairMoved[2], stairBox[2] + 1, 1e-6, '楼梯跟着宿主 Y');
  near(deckMoved[0], deckBox[0] + 2, 1e-6, '平台跟着宿主 X');
  near(deckMoved[2], deckBox[2] + 1, 1e-6, '平台跟着宿主 Y');
  assert.deepEqual(stair.path, [[5, 4], [7, 4]]);
  assert.deepEqual(stairMoved.map((v) => Math.round(v * 1000) / 1000), [5, 7, 3.4, 4.6, 0, 1.26]);

  const stairW = stair.width;
  const stairH = stair.stepHeight;
  const stairR = stair.stepRun;
  const deckW = deck.width;
  const deckD = deck.depth;
  const deckH = deck.height;
  const deckT = deck.thickness;
  const r = resizeToolToAabb(doc, room.id, [2, 20, 2, 12, -0.4, 3]);
  assert.equal(r.ok, true, r.reason);
  // 宿主挪过 [2,1,0] + 缩放：楼梯是装饰，只按比例挪中点，路径长度 / 尺寸不变
  const mid = [(stair.path[0][0] + stair.path[1][0]) / 2, (stair.path[0][1] + stair.path[1][1]) / 2];
  near(mid[0], 5.6, 1e-3, '楼梯中点新 X');
  near(mid[1], 3.4286, 1e-3, '楼梯中点新 Y');
  const stairScaled = shapesOf(doc, stair.id)[0].aabb;
  near(stairScaled[0], 4.6, 1e-3, '楼梯新 X0');
  near(stairScaled[1], 6.6, 1e-3, '楼梯新 X1');
  near(stairScaled[2], 2.8286, 1e-3, '楼梯新 Y0');
  near(stairScaled[3], 4.0286, 1e-3, '楼梯新 Y1');
  assert.deepEqual([stair.width, stair.stepHeight, stair.stepRun, deck.width, deck.depth, deck.height, deck.thickness],
    [stairW, stairH, stairR, deckW, deckD, deckH, deckT]);
  removeTool(doc, room.id);
  assert.equal(findTool(doc, stair.id), null);
  assert.equal(findTool(doc, deck.id), null);
});

test('复制 / 镜像 / 单独移动：楼梯路径按两点整体走；镜像后圆弧左右跟着翻', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 14, y0: 2, y1: 9 }, ctx()).tool;
  const stair = createStair(doc, [[3, 3], [5, 3]], ctx({ hostToolId: room.id })).tool;
  const before = shapesOf(doc, stair.id)[0].aabb.slice();
  assert.equal(moveTool(doc, stair.id, [0.5, 0, 0]), true);
  near(shapesOf(doc, stair.id)[0].aabb[0], before[0] + 0.5, 1e-6, '楼梯本身可整体拖动');
  assert.deepEqual(stair.path, [[3.5, 3], [5.5, 3]]);
  const dup = duplicateTool(doc, stair.id);
  assert.ok(dup && dup.tool && dup.tool.id !== stair.id);
  assert.equal(dup.tool.type, 'stair');
  assert.equal(shapesOf(doc, dup.tool.id).length, 1);
  assert.deepEqual(dup.tool.path, [[4.5, 3], [6.5, 3]]);
  assert.equal(setToolField(doc, stair.id, 'mode', 'arc').ok, true);
  stair.curveSide = 'left';
  const mirrored = mirrorToolsInPlace(doc, [stair.id], 'x');
  assert.equal(mirrored.ok, true, mirrored.reason);
  assert.equal(stair.curveSide, 'right', '镜像后左右弯反过来');
  assert.ok(shapesOf(doc, stair.id).length > 1);
  assert.ok(shapesOf(doc, stair.id).every((shape) => shape.kind === 'stair'));
});

test('楼梯 3D 预览：按本地 +X 拼出真正的踏步；用 shape.stairSteps（新口径）', () => {
  assert.match(VIEW3D_SRC, /function stairMesh\(shape, color/);
  assert.match(VIEW3D_SRC, /if \(shape\.kind === 'stair'\) \{\s*\n\s*\/\/ 楼梯/);
  assert.match(VIEW3D_SRC, /shape\.stairSteps/);
  assert.match(VIEW3D_SRC, /Math\.round\(rawSteps\)/);
  assert.match(VIEW3D_SRC, /Math\.round\(H \/ 0\.45\)/, '老数据没有 stairSteps 时仍按高差 ÷ 45 cm 兜底');
  assert.match(VIEW3D_SRC, /new THREE\.BoxGeometry\(run, W, h\)/, '每一级踏步是一个台阶块');
  assert.match(VIEW3D_SRC, /mergeGeometries\(pieces, false\)/, '踏步合成一个可点选的 stair 构件');
});

test('3D 预览拿到真实 stairSteps：模型层不能把 stairSteps 漏掉（20 cm 楼梯画成 6 级大台阶的根因）', () => {
  const doc = blankDoc();
  createStair(doc, [[3, 3], [5, 3]], ctx());
  const model = buildModel(doc);
  const stairShape = model.shapes.find((shape) => shape.kind === 'stair');
  assert.ok(stairShape);
  assert.equal(stairShape.stairSteps, 7, 'buildModel 要把 shape.stairSteps 带出来给 view3d（2 m ÷ 0.28 m = 7 级）');
  // view3d 的画面步数：有 stairSteps 用 stairSteps；没有才退回 高差 ÷ 45 cm。
  // 2 m 长默认 18×28 cm → 7 级、总高 1.26 m；漏掉字段时 round(1.26/0.45)=3 级。
  const fallback = Math.max(2, Math.round(1.26 / 0.45));
  assert.notEqual(stairShape.stairSteps, fallback, '不能退回旧兜底步数');
});

test('楼梯连续多段 · 90° 转角：两段飞行在平台边缘收住，平台顶 = 到此累计升高；级数按段分别取整', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 30, y0: 2, y1: 26 }, ctx()).tool;
  const res = createStair(doc, [[3, 3], [7, 3], [7, 7]], ctx({ hostToolId: room.id }));
  assert.equal(res.ok, true, res.reason);
  const stair = res.tool;
  assert.deepEqual(stair.path, [[3, 3], [7, 3], [7, 7]]);
  const m = stairMetrics(stair);
  assert.equal(m.mode, 'straight');
  assert.equal(m.flights.length, 2, '两段飞行');
  assert.equal(m.landings.length, 1, '一个转角平台');
  // 梯宽 1.2 → 每段在平台两边各让半梯宽 0.6：4 − 0.6 = 3.4 m；3.4 ÷ 0.28 = 12.14 → 12 级
  assert.deepEqual(m.flights.map((f) => Math.round(f.length * 1000) / 1000), [3.4, 3.4]);
  assert.deepEqual(m.flights.map((f) => f.steps), [12, 12]);
  assert.equal(m.steps, 24);
  near(m.rise, 4.32, 1e-6, '24 级 × 0.18 m');
  near(m.flights[0].z1, 2.16, 1e-6);
  assert.deepEqual(m.landings[0].center, [7, 3]);
  assert.deepEqual([m.landings[0].w, m.landings[0].d], [1.2, 1.2], '90° 平台 = 梯宽 × 梯宽');
  near(m.landings[0].z, 2.16, 1e-6, '平台顶面 = 第一段飞行的累计升高');
  const shapes = shapesOf(doc, stair.id);
  assert.equal(shapes.length, 3, '两块梯段 + 一块平台');
  assert.deepEqual(shapes.map((s) => s.kind), ['stair', 'stair', 'platform']);
  assert.deepEqual(shapes.filter((s) => s.kind === 'stair').map((s) => s.stairSteps), [12, 12]);
  assert.deepEqual(shapes.map((s) => s.part), ['body', 'flight:1', 'land:1']);
  assert.deepEqual(shapes[1].aabb.map((v) => Math.round(v * 1000) / 1000), [6.4, 7.6, 3.6, 7, 2.16, 4.32]);
  assert.equal(shapes[2].aabb[5], shapes[1].aabb[4], '平台顶面贴第二段飞行起点');
  assert.equal(shapes[2].aabb[4] < shapes[2].aabb[5], true, '平台是水平厚板，不是斜坡');
  assert.equal(shapes[2].stairSteps, undefined, '平台不算踏步');
  assert.equal(setToolField(doc, stair.id, 'mode', 'arc').ok, false, '多段只能直线段');
});

test('楼梯连续多段 · 180° 折返：后一条梯自动并排错开一个梯宽；可改用左 / 右侧', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 30, y0: 2, y1: 26 }, ctx()).tool;
  const res = createStair(doc, [[8, 3], [3, 3], [8, 3]], ctx({ hostToolId: room.id }));
  assert.equal(res.ok, true, res.reason);
  const stair = res.tool;
  let m = stairMetrics(stair);
  assert.equal(m.flights.length, 2);
  assert.equal(m.landings.length, 1);
  assert.equal(m.landings[0].turn, 'uturn');
  assert.deepEqual(m.flights.map((f) => Math.round(f.length * 1000) / 1000), [4.4, 4.4]);
  assert.deepEqual(m.flights.map((f) => f.steps), [16, 16]);
  assert.equal(m.steps, 32);
  near(m.rise, 5.76, 1e-6);
  // 默认 left：向西走时向左侧（南）错开 1.2 m → 第二条梯中心线 y=1.8（第一条中心线 y=3）
  near((m.flights[0].start[1] + m.flights[0].end[1]) / 2, 3, 1e-6);
  near((m.flights[1].start[1] + m.flights[1].end[1]) / 2, 1.8, 1e-6);
  const landing = m.landings[0];
  assert.deepEqual([landing.w, landing.d], [1.2, 2.4], '180° 平台 = 梯宽 × 2 梯宽，跨住并排两条梯');
  near(landing.center[0], 3, 1e-6);
  near(landing.center[1], 2.4, 1e-6);
  let shapes = shapesOf(doc, stair.id);
  assert.equal(shapes.length, 3);
  assert.equal(shapes.filter((s) => s.kind === 'platform').length, 1);
  assert.equal(shapes.filter((s) => s.kind === 'stair').reduce((n, s) => n + s.stairSteps, 0), 32);
  // 左右侧可改 → 平台与后一条梯一起换到另一侧
  assert.equal(setToolField(doc, stair.id, 'curveSide', 'right').ok, true);
  m = stairMetrics(stair);
  near((m.flights[1].start[1] + m.flights[1].end[1]) / 2, 4.2, 1e-6, '向右折返');
  near(m.landings[0].center[1], 3.6, 1e-6);
  shapes = shapesOf(doc, stair.id);
  assert.equal(shapes.length, 3);
  assert.equal(shapes.filter((s) => s.kind === 'platform').length, 1);
});

test('楼梯只支持 90° / 180° 转向：斜角拐点拒绝；直行点并入上一段；拐点吸附', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 30, y0: 2, y1: 26 }, ctx()).tool;
  const bad = createStair(doc, [[3, 3], [7, 3], [9, 6]], ctx({ hostToolId: room.id }));
  assert.equal(bad.ok, false);
  assert.ok(bad.reason.includes('90° 或 180°'), bad.reason);
  assert.equal(doc.birdseye.tools.some((t) => t.type === 'stair'), false, '拒绝时不能留下半成品');
  const ok = createStair(doc, [[3, 3], [5, 3], [7, 3], [7, 5]], ctx({ hostToolId: room.id }));
  assert.equal(ok.ok, true, ok.reason);
  assert.deepEqual(ok.tool.path, [[3, 3], [7, 3], [7, 5]], '同向直行的中间点自动并掉');
  assert.equal(setStairPath(doc, ok.tool.id, [[3, 3], [7, 3], [9, 6]]).ok, false);
  assert.deepEqual(ok.tool.path, [[3, 3], [7, 3], [7, 5]], '非法拖动不改原路径');

  const pts = [[0, 0], [4, 0]];
  assert.deepEqual(snapStairNextPoint(pts, [7, 0.6]), { point: [7, 0], merge: true, turn: 'straight' });
  assert.deepEqual(snapStairNextPoint(pts, [4.9, 3]), { point: [4, 3], merge: false, turn: 'left' });
  assert.deepEqual(snapStairNextPoint(pts, [3, -4]), { point: [4, -4], merge: false, turn: 'right' });
  assert.deepEqual(snapStairNextPoint(pts, [0.5, 0.3]), { point: [0.5, 0], merge: false, turn: 'uturn' });
  assert.deepEqual(snapStairNextPoint([[0, 0]], [2.3, 1.7]).point, [2.3, 1.7], '第一段自由角度');
});

test('楼梯像通道一样连续多段起草：点拐点不自动完成，双击 / Enter 完成；拐点都可拖（2D）', () => {
  assert.doesNotMatch(VIEW2D_SRC, /if \(tool && tool\.id === 'stair'\) \{\s*\n\s*finishPath\(\)/);
  assert.doesNotMatch(VIEW3D_SRC, /if \(tool && tool\.id === 'stair'\) \{\s*\n\s*finishPath\(\)/);
  assert.match(VIEW2D_SRC, /snapStairNextPoint\(pathDraft\.points, \[wx, wy\]\)/);
  assert.match(VIEW3D_SRC, /snapStairNextPoint\(pathDraft\.points, \[stairAt\[0\], stairAt\[1\]\]\)/);
  assert.match(VIEW2D_SRC, /const isStair = Boolean\(toolRec && toolRec\.type === 'stair'\)/);
  assert.match(VIEW2D_SRC, /if \(!closed && !isStair && i !== 0 && i !== n - 1\) continue;/);
  assert.match(VIEW2D_SRC, /pathEdit\.kind === 'point' && pathEdit\.free/);
});

test('终点即最后一级台阶：踏面按该段水平长度均分，最后一级外沿正好落在最后点击的终点', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 30, y0: 2, y1: 26 }, ctx()).tool;
  // 2 m 画 7 级：每级踏面 = 2 ÷ 7 ≈ 0.2857 m（不是 7 × 0.28 = 1.96 m 提前 4 cm 收住）
  const res = createStair(doc, [[3, 3], [5, 3]], ctx({ hostToolId: room.id }));
  assert.equal(res.ok, true, res.reason);
  const m = stairMetrics(res.tool);
  near(m.flights[0].run, 2 / 7, 1e-9, '实际踏面 = 该段水平长度 ÷ 级数');
  assert.deepEqual(m.flights[0].end, [5, 3], '最后一级外沿 = 最后点击的终点');
  const shape = shapesOf(doc, res.tool.id)[0];
  near(shape.aabb[1], 5, 1e-9, '几何最远边 = 最后点击的 X');
  near(m.rise, 1.26, 1e-9, '总升高仍是 7 × 18 cm');
  // 多段：末段终点不动；每段自己的实际踏面 = 该段长度 ÷ 该段级数
  const multi = createStair(doc, [[10, 3], [14, 3], [14, 7]], ctx({ hostToolId: room.id }));
  assert.equal(multi.ok, true, multi.reason);
  const mm = stairMetrics(multi.tool);
  assert.deepEqual(mm.flights.map((f) => f.end), [[13.4, 3], [14, 7]], '末段收在最后点击的终点');
  for (const f of mm.flights) near(f.run * f.steps, f.length, 1e-9, '踏面 × 级数 = 该段水平长度');
  // 圆弧：每级实际步长 = 弧长 ÷ 级数
  const arc = createStair(doc, [[16, 4], [19, 4]], ctx({ hostToolId: room.id, mode: 'arc', curveAngle: 90, curveSide: 'left' }));
  assert.equal(arc.ok, true, arc.reason);
  const am = stairMetrics(arc.tool);
  near(am.run * am.steps, am.pathLength, 1e-9, '弧长 ÷ 级数 = 每级实际踏面');
  assert.deepEqual(am.end, [19, 4], '圆弧终点 = 最后点击的终点');
});

test('3D 终点对高：最上一级对齐终点面的高度，总级数按单级高折算后分摊到各段', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 30, y0: 2, y1: 26 }, ctx()).tool;
  // 直线：终点面比起点高 1.5 m → round(1.5 / 0.18) = 8 级；单级实高 = 1.5 / 8 = 0.1875 m
  const res = createStair(doc, [[3, 3], [5, 3]], ctx({ hostToolId: room.id, riseTarget: 1.5 }));
  assert.equal(res.ok, true, res.reason);
  const stair = res.tool;
  assert.equal(stair.riseTarget, 1.5);
  const m = stairMetrics(stair);
  assert.equal(m.steps, 8);
  near(m.stepRise, 1.5 / 8, 1e-9, '单级实高 = 总升高 ÷ 级数');
  near(m.rise, 1.5, 1e-9, '总升高 = 终点面 − 起点面');
  near(m.flights[0].run, 0.25, 1e-9, '踏面仍按画出的长度均分（2 ÷ 8）');
  assert.deepEqual(m.flights[0].end, [5, 3], '终点 XY 不动');
  const shape = shapesOf(doc, stair.id)[0];
  near(shape.aabb[5], 1.5, 1e-9, '最上一级 = 终点面高度');
  assert.equal(shape.stairSteps, 8);
  // 改单级高 → 级数跟着高度重算（0.25 → 6 级），总升高仍锁在 1.5 m
  assert.equal(setToolField(doc, stair.id, 'stepHeight', 0.25).ok, true);
  assert.equal(stairMetrics(stair).steps, 6);
  near(stairMetrics(stair).rise, 1.5, 1e-9);
  near(shapesOf(doc, stair.id)[0].aabb[5], 1.5, 1e-9);
  // 清空终点对高 → 回到按单级步长算级数（2 ÷ 0.28 = 7 级）
  assert.equal(setToolField(doc, stair.id, 'riseTarget', '').ok, true);
  assert.equal(stair.riseTarget, undefined);
  assert.equal(stairMetrics(stair).steps, 7);
  assert.equal(setToolField(doc, stair.id, 'riseTarget', -1).ok, false, '负数拒绝');
});

test('3D 终点对高 + 多段：总级数按各段长度分摊（每段至少 1 级），平台与总升高仍连贯', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 30, y0: 2, y1: 26 }, ctx()).tool;
  const res = createStair(doc, [[10, 3], [14, 3], [14, 7]], ctx({ hostToolId: room.id, riseTarget: 4.5 }));
  assert.equal(res.ok, true, res.reason);
  const m = stairMetrics(res.tool);
  assert.equal(m.steps, Math.round(4.5 / 0.18), '总级数 = round(总升高 ÷ 单级高) = 25');
  assert.equal(m.flights.reduce((n, f) => n + f.steps, 0), m.steps);
  assert.ok(m.flights.every((f) => f.steps >= 1), '每段至少 1 级');
  near(m.rise, 4.5, 1e-9, '总升高 = 4.5 m');
  near(m.stepRise, 4.5 / 25, 1e-9, '25 级均分 4.5 m');
  assert.deepEqual(m.flights[1].end, [14, 7], '最后一级外沿 = 最后点击的终点');
  near(m.landings[0].z, m.flights[0].z1, 1e-9, '平台顶 = 第一段累计升高');
  near(m.flights[1].z1, 4.5, 1e-9, '末段顶 = 总升高 = 终点面高度');
  const shapes = shapesOf(doc, res.tool.id);
  near(Math.max(...shapes.map((s) => s.aabb[5])), 4.5, 1e-9, '物化结果最高点 = 终点面高度');
  assert.equal(shapes.filter((s) => s.kind === 'stair').reduce((n, s) => n + s.stairSteps, 0), 25);
  // 折返算不少级；每段至少 1 级、总数仍 = 25
  const uturn = createStair(doc, [[22, 6], [17, 6], [22, 6]], ctx({ hostToolId: room.id, riseTarget: 4.5 }));
  assert.equal(uturn.ok, true, uturn.reason);
  const um = stairMetrics(uturn.tool);
  assert.equal(um.steps, 25);
  assert.ok(um.flights.every((f) => f.steps >= 1));
});

test('3D 起草：首点取能站面高度、末点取面高作为终点对高；双击 / Enter 结束不变', () => {
  // 首点：draftStartZ 接受楼梯（在能站面上时给出面高与命中点）
  assert.match(VIEW3D_SRC, /if \(!model \|\| !tool \|\| !\(isSpanTool\(tool\) \|\| tool\.id === 'stair'\)\) return null;/);
  // 后续点：优先用 3D 真正点中的能站面的 XY + 面高；点空回退到草稿平面，不给对高目标
  assert.match(VIEW3D_SRC, /function stairFaceHit\(event\)/);
  assert.match(VIEW3D_SRC, /const stairFace = stairFaceHit\(event\);\s*\n\s*const start = designPointFromGround\(event, draftPlaneZ\(\)\);\s*\n\s*const stairAt = stairFace \? stairFace\.point : start;/);
  assert.match(VIEW3D_SRC, /if \(tool && tool\.id === 'stair'\) pathDraft\.endZ = stairFace \? stairFace\.z : null;/);
  assert.match(VIEW3D_SRC, /const endZ = tool && tool\.id === 'stair' && rawEnd != null/);
  assert.match(VIEW3D_SRC, /onCreate\(\{ tool: tool \? tool\.id : 'corridor', path: points, direction, click: false, startZ, startHost, endHost, endZ \}\)/);
  // 主控：终点面高于起点面才写终点对高（≤ 5 cm 不算，退回按步长算）
  assert.match(MAIN_SRC, /const endZ = rawEnd == null \|\| !Number\.isFinite\(Number\(rawEnd\)\) \? null : Number\(rawEnd\);/);
  assert.match(MAIN_SRC, /const riseTarget = endZ != null && endZ - startZ > 0\.05 \? endZ - startZ : undefined;/);
  assert.match(MAIN_SRC, /createStair\(state\.doc, payload\.path, \{ \.\.\.ctx, z: startZ, hostToolId, riseTarget \}\)/);
  assert.match(MAIN_SRC, /已对齐终点高度/);
  // 仍靠双击 / Enter 完成：点第二下不自动收工
  assert.doesNotMatch(VIEW3D_SRC, /if \(tool && tool\.id === 'stair' && pathDraft\.points\.length === 1\) \{\s*\n\s*finishPath\(\)/);
});

test('终点对高随复制 / 镜像 / 移动一起保留（只变位置，不变总升高）', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 2, x1: 30, y0: 2, y1: 26 }, ctx()).tool;
  const stair = createStair(doc, [[3, 3], [5, 3]], ctx({ hostToolId: room.id, riseTarget: 1.5 })).tool;
  assert.equal(moveTool(doc, stair.id, [0.5, 0, 0]), true);
  assert.equal(stair.riseTarget, 1.5);
  near(stairMetrics(stair).rise, 1.5, 1e-9, '平移不改总升高');
  const dup = duplicateTool(doc, stair.id);
  assert.equal(dup.tool.riseTarget, 1.5, '复制带上终点对高');
  near(stairMetrics(dup.tool).rise, 1.5, 1e-9);
  assert.equal(mirrorToolsInPlace(doc, [stair.id], 'x').ok, true);
  assert.equal(stair.riseTarget, 1.5, '镜像不改总升高');
  near(stairMetrics(stair).rise, 1.5, 1e-9);
});

test('第一个点决定楼梯的起始高度：2D / 3D 第一下都按点中的能站面高度定起点 z', () => {
  // 3D：draftStartZ 对楼梯生效（首点取能站面的高度与命中点）
  assert.match(VIEW3D_SRC, /if \(!model \|\| !tool \|\| !\(isSpanTool\(tool\) \|\| tool\.id === 'stair'\)\) return null;/);
  // 2D：同样把第一下点中的能站面高度放进草稿 baseZ（= 楼梯的起始高度）
  assert.match(VIEW2D_SRC, /if \(!tool \|\| !model \|\| !\(isSpanTool\(tool\) \|\| tool\.id === 'stair'\)\) return null;/);
  assert.match(VIEW2D_SRC, /baseZ: draftStartZ\(event, first\)/);
  // 主控：楼梯 z = 第一点点中的面高（没有才落回这一层）；总升高 = 终点面 − 这个起始高度
  assert.match(MAIN_SRC, /result = createStair\(state\.doc, payload\.path, \{ \.\.\.ctx, z: startZ, hostToolId, riseTarget \}\)/);
  assert.match(MAIN_SRC, /const riseTarget = endZ != null && endZ - startZ > 0\.05 \? endZ - startZ : undefined;/);
  // 起点高于终点 / 同高：不是「终点对高」，仍按级数 × 单级高自动升高（但 z 仍 = 起点面高）
  const doc = blankDoc();
  const stair = createStair(doc, [[3, 3], [5, 3]], ctx({ z: 3 })).tool;
  assert.equal(stair.z, 3, '起点面高 3 m → 楼梯从 3 m 起步');
  const m = stairMetrics(stair);
  assert.equal(m.riseTarget, null);
  near(m.rise, 1.26, 1e-9, '没有终点对高时按级数 × 单级高');
  near(shapesOf(doc, stair.id)[0].aabb[4], 3, 1e-9, '物化底面 = 起点面高度');
  near(shapesOf(doc, stair.id)[0].aabb[5], 4.26, 1e-9, '顶面 = 起点面 + 总升高');
});

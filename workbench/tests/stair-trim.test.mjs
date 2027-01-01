// 2026-12-17：楼梯 3D 预览两侧“包边”——只改 3D 预览，不改 level.json / shapes / 构建包 / UE / 2D。
// 这里既测纯几何契约（真实 helper + three 合并），也用真实 createStair 产物验证直线 / 反向 / 圆弧 / 多段。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { stairTrimPlan, stairTrimColor } from '../src/renderer/stair-trim.js';
import { createRoom, createStair, stairMetrics } from '../src/shared/leveltools.js';
import { obbAxes } from '../src/shared/obb.js';

const VIEW3D_SRC = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
const TRIM_SRC = readFileSync(new URL('../src/renderer/stair-trim.js', import.meta.url), 'utf8');
const LEVELTOOLS_SRC = readFileSync(new URL('../src/shared/leveltools.js', import.meta.url), 'utf8');

const AREA = { id: 'A1', aabb: [0, 50, 0, 40, 0, 10], name: '包边测试区' };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '楼梯包边测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: { capsuleRadius: 0.42, capsuleHeight: 1.92 }, wallHeight: 3, ...extra };
}

function shapesOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape && shape.tool === toolId);
}

function near(actual, expected, tol = 1e-6, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol, `${label} ${actual} ≈ ${expected}`);
}

function planOfArgs(args) {
  return stairTrimPlan(args);
}

/** 用真实 helper 的规划生成两条包边的合并几何（与 view3d 的生成方式一致），返回 BufferGeometry。 */
function trimGeometryOf(plan) {
  const pieces = [];
  for (const bar of plan.bars) {
    const piece = new THREE.BoxGeometry(bar.size[0], bar.size[1], bar.size[2]);
    piece.rotateY(bar.angle);
    piece.translate(bar.center[0], bar.center[1], bar.center[2]);
    pieces.push(piece);
  }
  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  merged.computeBoundingBox();
  return merged;
}

/** 按 view3d 的口径把 shape.obb / stairSteps 换算成该段包边规划。 */
function planOfShape(shape) {
  const [L, W, H] = shape.obb.size.map((v) => Math.max(0.05, Number(v) || 0.05));
  const raw = Number(shape.stairSteps);
  const steps = Number.isFinite(raw) && raw > 0
    ? Math.min(200, Math.max(1, Math.round(raw)))
    : Math.min(200, Math.max(2, Math.round(H / 0.45)));
  return stairTrimPlan({ length: L, width: W, height: H, rise: H / steps });
}

function hexToRgb(hex) {
  const text = String(hex).trim().replace('#', '');
  const full = text.length === 3 ? text.split('').map((ch) => ch + ch).join('') : text;
  assert.match(full, /^[0-9a-fA-F]{6}$/, `颜色应为 6 位十六进制：${hex}`);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
}

function hslOfHex(hex) {
  const [r, g, b] = hexToRgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h, s, l };
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

test('包边几何：每段两侧各一条实体斜棱条，左右镜像、沿本地 +X 斜升', () => {
  const L = 2; const W = 1.2; const H = 1.26; const rise = 0.18;
  const plan = planOfArgs({ length: L, width: W, height: H, rise });
  assert.equal(plan.bars.length, 2, '每段楼梯恰好两条包边（左右各一）');
  assert.deepEqual(plan.bars.map((bar) => bar.side), [-1, 1]);
  for (const bar of plan.bars) {
    near(bar.size[0], Math.hypot(L, H), 1e-9, '沿坡长度');
    assert.ok(bar.size[1] >= 0.1 && bar.size[1] <= 0.14, `包边宽 ${bar.size[1]} 应是可见的实体宽度`);
    assert.ok(bar.size[2] >= 0.1 && bar.size[2] <= 0.13, `包边厚 ${bar.size[2]} 应是可见的实体厚度`);
    near(bar.angle, -plan.slope, 1e-12);
    const dir = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), bar.angle);
    assert.ok(dir.x > 0.8 && dir.z > 0.5, '旋转后的长轴沿本地 +X 且向上抬升，不是反向 / 纯水平');
  }
  const [left, right] = plan.bars;
  assert.ok(left.center[1] < 0 && right.center[1] > 0, '两条分居梯宽两侧');
  near(left.center[0], right.center[0], 1e-12, '左右 X 对齐');
  near(left.center[2], right.center[2], 1e-12, '左右高度一致');
  near(left.center[1], -right.center[1], 1e-12, '左右中心 y 互为镜像');
  assert.equal(left.size.join(','), right.size.join(','), '左右尺寸一致');
  assert.equal(left.angle, right.angle, '左右绕坡角一致');
  const geometry = trimGeometryOf(plan);
  const bb = geometry.boundingBox;
  near(bb.min.y, -bb.max.y, 1e-6, '整体几何关于梯宽中线镜像');
  near(bb.min.x, -bb.max.x, 1e-6, '整体几何沿长度方向对称');
  near(bb.max.y, W / 2 + plan.outward, 1e-6, '只向外挑出 outward');
  near(bb.min.y, -(W / 2 + plan.outward), 1e-6);
  geometry.dispose();
});

test('包边沿坡度连续：顶面正好在每一级踏面外角上方留 1 cm，不悬空、不反向', () => {
  const cases = [
    { length: 2, width: 1.2, height: 1.26, steps: 7 },
    { length: 3.2, width: 1.5, height: 2.1, steps: 12 },
    { length: 1.12, width: 1.2, height: 0.72, steps: 4 },
  ];
  for (const item of cases) {
    const L = item.length; const H = item.height; const steps = item.steps; const rise = H / steps;
    const plan = stairTrimPlan({ length: L, width: item.width, height: H, rise });
    const topShift = plan.lift;
    const topReach = L / 2 - (plan.trimThickness / 2) * Math.sin(plan.slope);
    assert.ok(topReach > 0, '包边顶面覆盖到接近高端');
    const zSlope = (x) => (H * x) / L;
    for (let i = 0; i < steps; i += 1) {
      const xFront = -L / 2 + (L / steps) * i;
      const xBack = -L / 2 + (L / steps) * (i + 1);
      const xEnd = Math.min(xBack, topReach);
      if (xEnd < xFront) continue;
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const x = xFront + (xEnd - xFront) * t;
        if (x > topReach + 1e-9) continue;
        // 该级踏面的顶高（stairMesh：第 i 级顶 = -H/2 + rise * (i + 1)）。
        const treadTop = -H / 2 + rise * (i + 1);
        const delta = zSlope(x) + topShift - treadTop;
        assert.ok(delta >= plan.clearance - 1e-6, `第 ${i + 1} 级 x=${x.toFixed(3)} 包边顶面低于踏面 ${delta}`);
        assert.ok(delta <= rise + plan.clearance + 1e-6, `第 ${i + 1} 级包边顶面高出踏面过多 ${delta}`);
      }
    }
    // 顶面一直随 +X 升高：最高点一定在高端、最低点一定在低端。
    const geometry = trimGeometryOf(plan);
    const pos = geometry.getAttribute('position');
    let lowZ = Infinity; let lowX = 0; let highZ = -Infinity; let highX = 0;
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i); const z = pos.getZ(i);
      if (x < lowX) { lowX = x; lowZ = z; }
      if (x > highX) { highX = x; highZ = z; }
    }
    assert.ok(highZ > lowZ + H * 0.5, '包边在 +X 一侧明显更高，顺着这段楼梯的上行方向斜升');
    geometry.dispose();
  }
});

test('包边不吞通行面、只略微外挑：边缘压进 ≤10% 梯宽，宽度方向外挑 ≤2.5 cm，AABB 超出有限', () => {
  for (const W of [0.8, 1.2, 1.5, 2.4]) {
    const L = 2; const H = 1.26; const rise = 0.18;
    const plan = stairTrimPlan({ length: L, width: W, height: H, rise });
    const inside = plan.trimWidth - plan.outward;
    assert.ok(inside > 0, '包边里侧压在踏面边缘上，不留缝');
    assert.ok(inside <= W * 0.1 + 1e-9, `梯宽 ${W} 时单侧只占 ${inside} m（≤10%）`);
    assert.ok(plan.outward > 0 && plan.outward <= 0.025 + 1e-12, '外挑不超过 2.5 cm');
    assert.ok(W - 2 * inside >= W * 0.8 - 1e-9, '中间通行面仍保留 ≥ 80%');
    const geometry = trimGeometryOf(plan);
    const bb = geometry.boundingBox;
    near(bb.max.y, W / 2 + plan.outward, 1e-6);
    near(bb.min.y, -(W / 2 + plan.outward), 1e-6);
    const xOver = (plan.trimThickness / 2) * Math.sin(plan.slope);
    assert.ok(bb.max.x <= L / 2 + xOver + 1e-6, '长度方向高端只多出包边厚的斜投影');
    assert.ok(bb.min.x >= -L / 2 - xOver - 1e-6, '长度方向低端只多出包边厚的斜投影');
    assert.ok(bb.max.x >= L / 2 - 1e-6 && bb.min.x <= -L / 2 + 1e-6, '包边覆盖整段长度');
    assert.ok(bb.min.z >= -H / 2 - 1e-6, '包边底角不掉到楼梯底面以下');
    assert.ok(bb.max.z <= H / 2 + rise + plan.clearance + 1e-6, '顶面最多高出原顶一级踏步 + 1 cm');
    assert.ok(bb.max.z > H / 2 + plan.clearance, '包边顶面确实露在踏步外侧可辨认');
    geometry.dispose();
  }
  // 窄梯：两条包边不能互相重叠。
  for (const W of [0.1, 0.3, 0.6]) {
    const plan = stairTrimPlan({ length: 1.2, width: W, height: 0.9, rise: 0.15 });
    const inside = plan.trimWidth - plan.outward;
    assert.ok(W - 2 * inside > 0, `梯宽 ${W} 的窄梯两条包边仍有间隙`);
    assert.ok(plan.trimWidth <= W * 0.25 + 1e-12, '窄梯包边宽按 1/4 梯宽封顶');
  }
});

test('包边颜色：由踏步基色提亮并压低饱和，米白 / 浅暖灰在深浅主题下都与暖沙踏步有区分', () => {
  for (const base of ['#b3a384', '#7f745f', '#b89f86']) {
    const trim = stairTrimColor(base);
    assert.notEqual(trim.toLowerCase(), base.toLowerCase(), '包边不能直接复用踏步色');
    assert.match(trim, /^#[0-9A-F]{6}$/, '输出可交给 THREE.Color 的十六进制颜色');
    const a = hslOfHex(base); const b = hslOfHex(trim);
    assert.ok(b.l >= a.l + 0.15, `包边应比基色亮出一档：${base} L=${a.l.toFixed(3)} → ${trim} L=${b.l.toFixed(3)}`);
    assert.ok(b.s <= Math.min(a.s, 0.166) + 0.002, '包边压低饱和度（允许 8 位色值取整误差），读作米白 / 浅暖灰而不是另一种彩色');
    assert.ok(b.l <= 0.901, '不提成纯白，不抢选中态');
    near(b.h, a.h, 0.01, '保持暖色相');
  }
  // 画布里没有写死色值：颜色只从传入的（已被主题 tune 过的）踏步色派生。
  assert.doesNotMatch(TRIM_SRC, /#[0-9a-fA-F]{3,8}\b/, 'helper 里不能写死颜色');
  assert.match(VIEW3D_SRC, /import \{ stairTrimColor, stairTrimPlan \} from '\.\/stair-trim\.js';/);
  assert.match(VIEW3D_SRC, /const trimColor = stairTrimColor\(color\);/);
  assert.match(VIEW3D_SRC, /const trimMaterial = makeStairMaterial\(trimColor\);/);
});

test('同一个可选中楼梯：包边并入同一个 Mesh（两个材质槽），仍是一颗构件、一次拾取、同步淡显', () => {
  const start = VIEW3D_SRC.indexOf('function stairMesh(');
  const stairSrc = VIEW3D_SRC.slice(start, VIEW3D_SRC.indexOf('function cutMesh(', start));
  assert.equal((stairSrc.match(/new THREE\.Mesh\(/g) || []).length, 1, 'stairMesh 只 new 一个 Mesh');
  assert.match(stairSrc, /new THREE\.Mesh\(geometry, \[material, trimMaterial\]\)/, '踏步 + 包边 = 同一 Mesh 的两个材质槽');
  assert.match(stairSrc, /mergeGeometries\(\[stairGeometry, trimGeometry\], true\)/, '两组几何合并时生成材质分组');
  assert.match(stairSrc, /const trimMaterial = makeStairMaterial\(trimColor\);/);
  assert.match(stairSrc, /const material = makeStairMaterial\(color\);/);
  assert.match(stairSrc, /mesh\.userData = \{ ref, baseOpacity: dim \? 0\.07 : opacity, dim, color, trimColor \};/);
  assert.doesNotMatch(stairSrc, /new THREE\.Group|\.add\(trim|trimMesh|trim\.userData/, '没有额外子网格 / 子件');
  // 两个材质槽共用同一个建材质函数 → transparent / opacity / dim 的口径一致。
  assert.match(stairSrc, /const makeStairMaterial = \(matColor\) => new THREE\.MeshLambertMaterial\(\{[\s\S]*?transparent: opacity < 1 \|\| dim,[\s\S]*?opacity: dim \? 0\.07 : opacity,[\s\S]*?depthWrite: opacity >= 1 && !dim,[\s\S]*?\}\);/);
  // build() 的 stair 分支仍然只拿 built.mesh / built.edges，只向 meshes 推一次。
  const branchStart = VIEW3D_SRC.indexOf('const built = stairMesh(shape, color', start);
  const branch = VIEW3D_SRC.slice(branchStart, VIEW3D_SRC.indexOf('} else if (shape.obb)', branchStart));
  assert.match(branch, /const built = stairMesh\(shape, color,/);
  assert.match(branch, /mesh = built\.mesh;[\s\S]*?edges = built\.edges;/);
  const buildStart = VIEW3D_SRC.indexOf('function build(opts)');
  const buildBody = VIEW3D_SRC.slice(buildStart, VIEW3D_SRC.indexOf('function drawSelection()', buildStart));
  assert.equal((buildBody.match(/meshes\.push\(mesh\)/g) || []).length, 1, 'build() 里每个 shape 只往 meshes 推一颗 mesh');
  assert.match(buildBody, /shapesGroup\.add\(mesh\);\s*\n\s*meshes\.push\(mesh\);/);
  assert.match(VIEW3D_SRC, /raycaster\.intersectObjects\(meshes, false\)/, '拾取仍按同一份 meshes 列表、非递归');
  // 材质槽的透明 / 淡显统一走 applyShapeOpacity（它本来就支持数组材质）。
  const opacityStart = VIEW3D_SRC.indexOf('function applyShapeOpacity(');
  const opacitySrc = VIEW3D_SRC.slice(opacityStart, VIEW3D_SRC.indexOf('function buildGrid()', opacityStart));
  assert.match(opacitySrc, /const mats = Array\.isArray\(mesh\.material\) \? mesh\.material : \[mesh\.material\];/);
  assert.match(opacitySrc, /for \(const mat of mats\) \{[\s\S]*?mat\.opacity = value;[\s\S]*?\}/);
  assert.match(buildBody, /applyShapeOpacity\(mesh, shape\.kind === 'cut'/);
  // dispose 也覆盖材质数组。
  const disposeStart = VIEW3D_SRC.indexOf('function disposeGroup(group)');
  const disposeSrc = VIEW3D_SRC.slice(disposeStart, VIEW3D_SRC.indexOf('function groupMembersOf(', disposeStart));
  assert.match(disposeSrc, /if \(node\.material\) \{[\s\S]*?const mats = Array\.isArray\(node\.material\) \? node\.material : \[node\.material\];[\s\S]*?for \(const m of mats\) m\.dispose\(\);/);
});

test('合并后的渲染几何：group 0 = 踏步、group 1 = 包边，两组连续覆盖全部索引', () => {
  const L = 2; const W = 1.2; const H = 1.26;
  const steps = 7; const rise = H / steps; const run = L / steps;
  const stepPieces = [];
  for (let i = 0; i < steps; i += 1) {
    const h = rise * (i + 1);
    const geom = new THREE.BoxGeometry(run, W, h);
    geom.translate(-L / 2 + run * (i + 0.5), 0, -H / 2 + h / 2);
    stepPieces.push(geom);
  }
  const stairGeometry = mergeGeometries(stepPieces, false);
  for (const piece of stepPieces) piece.dispose();
  const plan = stairTrimPlan({ length: L, width: W, height: H, rise });
  const trimGeometry = trimGeometryOf(plan);
  const merged = mergeGeometries([stairGeometry, trimGeometry], true);
  assert.ok(merged, '踏步与包边的属性一致，可合并为一个 BufferGeometry');
  assert.equal(merged.groups.length, 2);
  assert.deepEqual(merged.groups.map((group) => group.materialIndex), [0, 1], '材质槽 0 踏面、1 包边');
  const total = merged.index ? merged.index.count : merged.getAttribute('position').count;
  const stepCount = stairGeometry.index ? stairGeometry.index.count : stairGeometry.getAttribute('position').count;
  assert.equal(merged.groups[0].start, 0);
  assert.equal(merged.groups[0].count, stepCount, 'group 0 覆盖且只覆盖踏步索引');
  assert.equal(merged.groups[1].start, merged.groups[0].count);
  assert.equal(merged.groups[0].count + merged.groups[1].count, total, '分组覆盖全部索引，没有漏画 / 多画');
  merged.computeBoundingBox();
  const bb = merged.boundingBox;
  assert.ok(bb.max.z > H / 2, '合并后的 Mesh 顶上有包边露出来');
  assert.ok(bb.max.y > W / 2 && bb.min.y < -W / 2, '两侧包边都超出原梯宽边缘一点');
  assert.ok(bb.min.z >= -H / 2 - 1e-6 && bb.min.x <= -L / 2 + 1e-6 && bb.max.x >= L / 2 - 1e-6);
  stairGeometry.dispose(); trimGeometry.dispose(); merged.dispose();
});

test('真实楼梯全覆盖：直线 / 反向旋转 / 圆弧每一碎段 / 多段每一段 flight 都有左右对称包边', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 1, x1: 48, y0: 1, y1: 38 }, ctx()).tool;

  const checkFlight = (shape, label) => {
    assert.ok(shape.obb, `${label}: 该段 stair 应有 obb`);
    const plan = planOfShape(shape);
    assert.equal(plan.bars.length, 2, `${label}: 每段两侧各一条`);
    const [u, v, w] = obbAxes(shape.obb);
    near(dot(u, u), 1, 1e-6);
    near(dot(v, v), 1, 1e-6);
    near(dot(w, w), 1, 1e-6);
    near(dot(u, v), 0, 1e-6); near(dot(u, w), 0, 1e-6); near(dot(v, w), 0, 1e-6);
    assert.ok(w[2] > 0.99, `${label}: OBB 的本地 +Z 仍朝上`);
    assert.ok(Math.abs(u[2]) < 1e-6, `${label}: OBB 的本地 +X 是这段的水平走向`);
    const sides = plan.bars.map((bar) => (
      dot([u[0] * 0 + v[0] * bar.center[1] + w[0] * bar.center[2],
        u[1] * 0 + v[1] * bar.center[1] + w[1] * bar.center[2],
        u[2] * 0 + v[2] * bar.center[1] + w[2] * bar.center[2]], v)
    ));
    assert.ok(sides[0] < 0 && sides[1] > 0, `${label}: 世界坐标下左右分居 OBB 中线两侧`);
    near(Math.abs(sides[0]), Math.abs(sides[1]), 1e-6, `${label}: 左右到中线等距`);
    near(Math.abs(sides[0]), Math.abs(plan.bars[1].center[1]), 1e-6);
    // 沿本地 +X 在 OBB 里看是上坡：高端在 +u 方向 → 不管世界 yaw 是正是反，包边不左右 / 上下颠倒。
    const slopeDir = [u[0] * Math.cos(plan.slope) + w[0] * Math.sin(plan.slope),
      u[1] * Math.cos(plan.slope) + w[1] * Math.sin(plan.slope),
      u[2] * Math.cos(plan.slope) + w[2] * Math.sin(plan.slope)];
    assert.ok(slopeDir[2] > 0.2, `${label}: 包边长轴沿坡向升高`);
    near(dot(slopeDir, slopeDir), 1, 1e-6);
    assert.ok(dot(slopeDir, u) > 0.8, `${label}: 包边沿该段 OBB 的 +X 走向`);
    return plan;
  };

  // 1) 直线（+X 上行）：包边两轴与共享几何都保持原样。
  const straight = createStair(doc, [[3, 3], [5, 3]], ctx({ hostToolId: room.id }));
  assert.equal(straight.ok, true, straight.reason);
  const straightShapes = shapesOf(doc, straight.tool.id);
  assert.equal(straightShapes.length, 1);
  assert.equal(straightShapes[0].kind, 'stair');
  assert.equal(straightShapes[0].part, 'body');
  assert.equal(straightShapes[0].stairSteps, 7);
  assert.deepEqual(straightShapes[0].obb.size, [2, 1.2, 1.26]);
  assert.deepEqual(straightShapes[0].aabb, [3, 5, 2.4, 3.6, 0, 1.26]);
  const straightPlan = checkFlight(straightShapes[0], '直线');
  const straightU = obbAxes(straightShapes[0].obb)[0];
  near(straightU[0], 1, 1e-6); near(straightU[1], 0, 1e-6);
  // 包边高端（本地 +L/2、+H/2）落在终点上方：直线终点 = [5, 3]。
  const end = straightShapes[0].obb.center.map((c, i) => c + straightU[i] * 1 + [0, 0, 1][i] * 0.63);
  near(end[0], 5, 1e-3); near(end[1], 3, 1e-3);

  // 2) 反向路径（从右往左画，yaw = 180°）与斜向旋转：OBB 朝向跟着路径，包边仍贴在该段两侧并朝终点升。
  for (const [path, label] of [
    [[[30, 26], [28, 26]], '反向 180°'],
    [[[24, 20], [21, 23]], '斜向旋转'],
  ]) {
    const res = createStair(doc, path, ctx({ hostToolId: room.id }));
    assert.equal(res.ok, true, res.reason);
    const shape = shapesOf(doc, res.tool.id)[0];
    const plan = checkFlight(shape, label);
    const [u] = obbAxes(shape.obb);
    const dx = path[1][0] - path[0][0]; const dy = path[1][1] - path[0][1];
    const len = Math.hypot(dx, dy);
    near(dot(u, [dx / len, dy / len, 0]), 1, 1e-6, `${label}: OBB +X = 起点到终点的走向`);
    // 包边最高端（本地 +X 端 + 坡度）在世界里落到终点一侧。
    const halfRun = (plan.slopeLength * Math.cos(plan.slope)) / 2;
    const halfRise = (plan.slopeLength * Math.sin(plan.slope)) / 2;
    const high = [shape.obb.center[0] + u[0] * halfRun,
      shape.obb.center[1] + u[1] * halfRun,
      shape.obb.center[2] + halfRise];
    near(high[0], path[1][0], 1e-3, `${label}: 包边高端 x 跟着终点`);
    near(high[1], path[1][1], 1e-3, `${label}: 包边高端 y 跟着终点`);
    near(high[2], shape.aabb[5], 1e-6, `${label}: 包边高端 z 跟着该段顶高`);
  }

  // 3) 圆弧：拆成多段短直梯，每一小段都恰好两条边条，合计 2 × 段数；各段 OBB 各自朝向切线。
  const arc = createStair(doc, [[14, 4], [17, 4]], ctx({
    hostToolId: room.id, mode: 'arc', curveAngle: 90, curveSide: 'left',
  }));
  assert.equal(arc.ok, true, arc.reason);
  const arcMetrics = stairMetrics(arc.tool);
  const arcShapes = shapesOf(doc, arc.tool.id);
  assert.ok(arcShapes.length > 1, '圆弧仍是多段碎段');
  assert.ok(arcShapes.every((shape) => shape.kind === 'stair' && shape.obb));
  assert.equal(arcShapes.reduce((sum, shape) => sum + shape.stairSteps, 0), arcMetrics.steps, '各段级数合计不变');
  near(arcShapes[0].aabb[4], 0, 1e-9); near(arcShapes[arcShapes.length - 1].aabb[5], arcMetrics.rise, 1e-6);
  let arcBars = 0;
  const arcU = [];
  for (let i = 0; i < arcShapes.length; i += 1) {
    const plan = checkFlight(arcShapes[i], `圆弧段 ${i}`);
    arcBars += plan.bars.length;
    const [u] = obbAxes(arcShapes[i].obb);
    arcU.push(u);
    // 每一碎段的 OBB +X 都从低端指向高端（切线方向跟着弧走，不是统一世界方向）。
    assert.ok(u[2] === 0 || Math.abs(u[2]) < 1e-6);
  }
  assert.equal(arcBars, arcShapes.length * 2, '圆弧每碎段都有两条包边，没有漏段');
  assert.ok(arcU.some((u) => u[0] < -0.05 || u[1] < -0.05 || u[1] > 0.05), '圆弧各段朝向确实不同，包边跟随各段 OBB 朝向');

  // 4) 多段：每段 flight 都有包边；转角平台是 kind=platform，不走 stairMesh，因此没有多余包边。
  const multi = createStair(doc, [[3, 16], [7, 16], [7, 20]], ctx({ hostToolId: room.id }));
  assert.equal(multi.ok, true, multi.reason);
  const multiShapes = shapesOf(doc, multi.tool.id);
  assert.deepEqual(multiShapes.map((shape) => shape.kind), ['stair', 'stair', 'platform']);
  const multiMetric = stairMetrics(multi.tool);
  const flights = multiShapes.filter((shape) => shape.kind === 'stair');
  assert.equal(flights.length, 2, '两段 flight 各自都走 stairMesh');
  assert.equal(flights.reduce((sum, shape) => sum + shape.stairSteps, 0), multiMetric.steps);
  for (let i = 0; i < flights.length; i += 1) checkFlight(flights[i], `多段 flight ${i + 1}`);
  assert.equal(multiShapes[2].stairSteps, undefined, '平台不是踏步');
  assert.equal((VIEW3D_SRC.match(/stairTrimPlan\(/g) || []).length, 1, '包边规划只在 stairMesh 调用一次，平台分支不画');
});

test('只改 3D 预览：shared 楼梯几何 / 导出脚本不引用包边，原有楼梯源码断言仍成立', () => {
  assert.doesNotMatch(LEVELTOOLS_SRC, /stairTrim|stair-trim|包边/, 'shared 几何 / 数据不参与包边');
  const buildPkg = readFileSync(new URL('../../scripts/build_package.py', import.meta.url), 'utf8');
  const genUe = readFileSync(new URL('../../scripts/gen_ue_blockout.py', import.meta.url), 'utf8');
  assert.doesNotMatch(buildPkg, /stairTrim|stair-trim/, 'build_package 不引用 3D 包边');
  assert.doesNotMatch(genUe, /stairTrim|stair-trim/, 'UE 输出脚本不引用 3D 包边');
  // 包边插在踏步 geometry 之后；踏步 / 级数口径的一砖一瓦都保留（旧断言不删）。
  assert.match(VIEW3D_SRC, /function stairMesh\(shape, color/);
  assert.match(VIEW3D_SRC, /const rawSteps = Number\(shape\.stairSteps\);/);
  assert.match(VIEW3D_SRC, /Math\.round\(H \/ 0\.45\)/);
  assert.match(VIEW3D_SRC, /new THREE\.BoxGeometry\(run, W, h\)/);
  assert.match(VIEW3D_SRC, /const stairGeometry = mergeGeometries\(pieces, false\);/);
  const stairStart = VIEW3D_SRC.indexOf('function stairMesh(');
  const stairSrc = VIEW3D_SRC.slice(stairStart, VIEW3D_SRC.indexOf('function cutMesh(', stairStart));
  assert.ok(stairSrc.indexOf('const stairGeometry = mergeGeometries(pieces, false)') < stairSrc.indexOf('const trimPlan = stairTrimPlan('), '包边只在原踏步几何生成之后追加');
  assert.ok(stairSrc.indexOf('const trimPlan = stairTrimPlan(') < stairSrc.indexOf('const mesh = new THREE.Mesh(geometry, [material, trimMaterial])'));
});

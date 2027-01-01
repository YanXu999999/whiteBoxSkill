// 山体生成器：不规则封闭区域 + 高度 + 地貌 + 岩石档位 + 种子 → 世界坐标拼接网格。
//
// 纯函数、确定性：只用 Math 与自带 PRNG（mulberry32），不碰 Math.random / Date / performance，
// 不依赖浏览器或 Node 专有 API，渲染层与 node --test 都能直接 import。
//
// 约定：单位米；角度绕 Z、逆时针为正、单位度；+X 宽 / +Y 深 / +Z 向上。
// 部件库只读（model-library/mountain），由调用方以 parts 映射传进来：
//   parts[id] = { family, height:[z0,z1], base:{halfW,halfD,sides}, v:[[x,y,z]...], t:[[a,b,c]...] }

const DEG = Math.PI / 180;

// —— 配方常数（v8 已确认构图反推，不要随手改） ——
const ROT_JITTER = 12; // 槽位朝向抖动 ±12°
const POS_JITTER = 0.03; // 槽位位置抖动 ±0.03（归一化 uv）
const H_MIN = 3;
const H_MAX = 30;
const MIN_POINTS = 3;
const MIN_AREA = 16; // m²
const MIN_SHORT = 4; // m
const FRAME_GAIN = 0.04; // 最小外接矩形面积比轴对齐包围盒小不到 4% 时退回包围盒
const BASE_BAND = 0.02; // 底面凸包取 z ≤ 0.02 × 部件高度 的顶点
const OVERFLOW_RATIO = 0.12; // 溢出圈容差 = clamp(0.12 × 区域短边, 1.0, 2.5) m
const OVERFLOW_MIN = 1.0;
const OVERFLOW_MAX = 2.5;
const SXY_REF = 9.0; // sxy = clamp(b / 9.0, 0.55, 2.0)
const SXY_MIN = 0.55;
const SXY_MAX = 2.0;
const SZ_MIN = 0.6;
const SZ_MAX = 2.2;
const SZ_OK_LO = 0.9; // sz 落在 [0.9, 1.1] 之外记一条 problems
const SZ_OK_HI = 1.1;
const BISECT_STEPS = 12; // 溢出圈二分回拉最多 12 次
const CANYON_GAP_DEFAULT = 0.35;
const CANYON_CLEAR = 0.02; // 谷壁凸包距谷底带的最小净空
const ROCK_COUNTS = [0, 3, 6, 10];
const SCREE_RATIO = 1.33;
const ROCK_BAND = [1.15, 1.5]; // 岩石偏好带：最近山体块底面凸包的 1.15–1.50 倍（只是偏好，不是硬约束）
const SCREE_BAND = [1.02, 1.6]; // 碎石偏好带
// 岩石 / 碎石落位硬约束：底面凸包之间的净距（相交 = 0，直接拒绝）
const CLEAR_ROCK_BLOCK = 0.3; // 岩石 ↔ 山体块（峡谷谷壁同样按 0.3 判，比判据里的 0.1 更严）
const CLEAR_ROCK_ROCK = 0.3; // 岩石 ↔ 岩石
const CLEAR_SCREE = 0.12; // 碎石 ↔ 山体块 / 岩石 / 碎石
// 峡谷：谷底中间留可通行带 PASS_STRIP = clamp(0.45 × 谷宽, 1.2, 2.4)，岩石 / 碎石只落在带外两侧
const PASS_STRIP_RATIO = 0.45;
const PASS_STRIP_MIN = 1.2;
const PASS_STRIP_MAX = 2.4;
const SIDE_MARGIN = 0.01; // 可通行带边缘再让 1 cm，避免浮点压线
const CANYON_ROCK_ROT_JITTER = 20; // 峡谷岩石朝向：长轴沿峡谷轴 ±20°
const ROCK_TRIES_BAND = 4000; // 偏好带内每块岩石 / 碎石的尝试上限
const ROCK_TRIES_ANY = 4000; // 放宽后（区域内任意位置 + 硬约束）的尝试上限
const SCREE_GAP = [0.15, 2.0]; // 碎石沿母岩凸包外推的间隙范围（下限已高于 0.12 硬净距）
const ROCK_DOWNGRADE = ['mountain.rock.l', 'mountain.rock.m', 'mountain.rock.s']; // 峡谷岩石降档顺序
const ROCK_SIZE_IDS = [
  ['mountain.rock.s'],
  ['mountain.rock.l', 'mountain.rock.m'],
  ['mountain.rock.l'],
];
const SCREE_IDS = ['mountain.scree.a', 'mountain.scree.b'];

// 槽位表：族 / nu / nv / 相对高度 r / 朝向（度）。
const SLOT_TABLE = {
  peak: [
    { family: 'peak', nu: 0.0189, nv: 0.0333, r: 1.0, rot: 20 },
    { family: 'peak', nu: -0.5472, nv: -0.2222, r: 0.833, rot: 100 },
    { family: 'peak', nu: 0.5245, nv: -0.3333, r: 0.667, rot: 200 },
    { family: 'peak', nu: -0.2755, nv: 0.5556, r: 0.542, rot: 300 },
    { family: 'skew', nu: 0.2981, nv: 0.5333, r: 0.58, rot: 60 },
    { family: 'wedge', nu: -0.0943, nv: -0.5111, r: 0.417, rot: 270 },
  ],
  ridge: [
    { family: 'cliff', nu: -0.0189, nv: 0.0444, r: 1.0, rot: 0 },
    { family: 'cliff', nu: -0.4717, nv: -0.0444, r: 0.917, rot: 15 },
    { family: 'cliff', nu: 0.5472, nv: 0.1111, r: 0.75, rot: -10 },
    { family: 'ridge', nu: -0.2453, nv: 0.2889, r: 0.917, rot: 8 },
    { family: 'ridge', nu: 0.1698, nv: -0.2889, r: 0.583, rot: -6 },
  ],
  mesa: [
    { family: 'mesa', nu: -0.0566, nv: 0.0, r: 1.0, rot: 10 },
    { family: 'mesa', nu: 0.3962, nv: -0.1333, r: 0.75, rot: -15 },
    { family: 'mesa', nu: -0.5623, nv: 0.2444, r: 0.667, rot: 30 },
    { family: 'mesa', nu: 0.1623, nv: 0.5556, r: 0.417, rot: 0 },
  ],
  cliff: [
    { family: 'cliff', nu: -0.0189, nv: 0.1778, r: 1.0, rot: 0 },
    { family: 'cliff', nu: -0.4717, nv: 0.2444, r: 0.917, rot: 12 },
    { family: 'cliff', nu: 0.4943, nv: 0.2111, r: 0.75, rot: -8 },
  ],
};

// 峡谷四个槽位：谷壁贴在 ±cy，两块用最高件、两块用次高件（峡谷允许重复用件）。
function canyonSlots(cy, b) {
  const nv = cy / b;
  return [
    { family: 'cliff', nu: -0.3585, nv, r: 1.0, rot: 0, tier: 'high' },
    { family: 'cliff', nu: 0.4717, nv, r: 0.917, rot: 0, tier: 'second' },
    { family: 'cliff', nu: 0.3208, nv: -nv, r: 1.0, rot: 180, tier: 'high' },
    { family: 'cliff', nu: -0.5094, nv: -nv, r: 0.917, rot: 180, tier: 'second' },
  ];
}

const LANDFORMS = ['peak', 'ridge', 'mesa', 'cliff', 'canyon'];

// ---------- 小工具 ----------

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normDeg(a) {
  let x = a % 360;
  if (x > 180) x -= 360;
  if (x <= -180) x += 360;
  return x;
}

// 自带 PRNG（mulberry32）：同一 seed 必得同一序列。
function mulberry32(seed) {
  let a = (Number(seed) || 0) >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 平面几何 ----------

function pointInPolygon(x, y, poly) {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polygonArea(poly) {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    s += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return s / 2;
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const L2 = vx * vx + vy * vy;
  let t = L2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / L2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function boundaryDistance(x, y, poly) {
  let m = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = segmentDistance(x, y, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (d < m) m = d;
  }
  return m;
}

// 区域外距离：区域内为 0，区域外为到边界的最近距离
function outsideDistance(x, y, poly) {
  return pointInPolygon(x, y, poly) ? 0 : boundaryDistance(x, y, poly);
}

function segmentsCross(a, b, c, d) {
  const e = 1e-9;
  const cross = (ox, oy, px, py) => ox * py - oy * px;
  const d1 = cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]);
  const d2 = cross(b[0] - a[0], b[1] - a[1], d[0] - a[0], d[1] - a[1]);
  const d3 = cross(d[0] - c[0], d[1] - c[1], a[0] - c[0], a[1] - c[1]);
  const d4 = cross(d[0] - c[0], d[1] - c[1], b[0] - c[0], b[1] - c[1]);
  const s1 = (d1 > e && d2 < -e) || (d1 < -e && d2 > e);
  const s2 = (d3 > e && d4 < -e) || (d3 < -e && d4 > e);
  return s1 && s2;
}

function polygonSelfIntersects(poly) {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if (j === i || j === (i + 1) % n || (j + 1) % n === i) continue;
      if (segmentsCross(a, b, poly[j], poly[(j + 1) % n])) return true;
    }
  }
  return false;
}

// 凸包：Andrew 单调链；逆时针，起点是字典序最小的点。
function convexHull(points) {
  const pts = points.map((p) => [p[0], p[1]]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const uniq = [];
  for (const p of pts) {
    const last = uniq[uniq.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-12) uniq.push(p);
  }
  if (uniq.length <= 2) return uniq;
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of uniq) {
    while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function centroidOf(poly) {
  let x = 0, y = 0;
  for (const p of poly) {
    x += p[0];
    y += p[1];
  }
  return [x / poly.length, y / poly.length];
}

function projectRect(poly, u, v) {
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of poly) {
    const pu = p[0] * u[0] + p[1] * u[1];
    const pv = p[0] * v[0] + p[1] * v[1];
    if (pu < minU) minU = pu;
    if (pu > maxU) maxU = pu;
    if (pv < minV) minV = pv;
    if (pv > maxV) maxV = pv;
  }
  return { minU, maxU, minV, maxV };
}

// 轴对齐包围盒框架；竖长区域（高 > 宽）同样把长边当 u。
function bboxFrame(poly) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of poly) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const w = maxX - minX, h = maxY - minY;
  const portrait = h > w;
  const u = portrait ? [0, 1] : [1, 0];
  const v = [-u[1], u[0]];
  const r = projectRect(poly, u, v);
  const cu = (r.minU + r.maxU) / 2, cv = (r.minV + r.maxV) / 2;
  return {
    c: [cu * u[0] + cv * v[0], cu * u[1] + cv * v[1]],
    u, v,
    a: (r.maxU - r.minU) / 2,
    b: (r.maxV - r.minV) / 2,
    area: (r.maxU - r.minU) * (r.maxV - r.minV),
  };
}

// 最小面积外接矩形：枚举每条多边形边方向（旋转卡壳），长边作 u、短边作 v。
function minAreaFrame(poly) {
  let best = null;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length];
    let dx = B[0] - A[0], dy = B[1] - A[1];
    const L = Math.hypot(dx, dy);
    if (L < 1e-12) continue;
    dx /= L;
    dy /= L;
    const u = [dx, dy], v = [-dy, dx];
    const r = projectRect(poly, u, v);
    const area = (r.maxU - r.minU) * (r.maxV - r.minV);
    if (!best || area < best.area - 1e-9) best = { area, u, v, portrait: false };
  }
  if (!best) return null;
  let u = best.u;
  // 长边作 u：若短边方向更长就换轴
  const r0 = projectRect(poly, best.u, best.v);
  if (r0.maxV - r0.minV > r0.maxU - r0.minU) u = best.v;
  // u 的符号规范成「朝 +X」；同一矩形的两种取法结果一致
  if (u[0] < 0 || (Math.abs(u[0]) < 1e-12 && u[1] < 0)) u = [-u[0], -u[1]];
  const v = [-u[1], u[0]];
  const r = projectRect(poly, u, v);
  const cu = (r.minU + r.maxU) / 2, cv = (r.minV + r.maxV) / 2;
  return {
    c: [cu * u[0] + cv * v[0], cu * u[1] + cv * v[1]],
    u, v,
    a: (r.maxU - r.minU) / 2,
    b: (r.maxV - r.minV) / 2,
    area: (r.maxU - r.minU) * (r.maxV - r.minV),
  };
}

// 区域框架：最小外接矩形收益不足 4% 时退回轴对齐包围盒（不为极小收益整体旋转）。
function regionFrame(poly) {
  const bb = bboxFrame(poly);
  const mr = minAreaFrame(poly);
  const useMin = !!mr && mr.area < bb.area * (1 - FRAME_GAIN);
  const f = useMin ? mr : bb;
  return {
    c: f.c, u: f.u, v: f.v, a: f.a, b: f.b, area: f.area,
    ang: Math.atan2(f.u[1], f.u[0]) / DEG,
    source: useMin ? 'min-area' : 'bbox',
  };
}

// ---------- 部件预处理 ----------

// 底面凸包 = mesh.json 里 z ≤ 0.02 × 部件高度 的顶点 XY 凸包（局部坐标）。
function prepParts(parts) {
  const list = [];
  const src = parts && typeof parts === 'object' ? parts : {};
  for (const id of Object.keys(src).sort()) {
    const p = src[id];
    if (!p || !Array.isArray(p.v) || !Array.isArray(p.t) || !Array.isArray(p.height) || !p.base) continue;
    const H = p.height[1] - p.height[0];
    if (!(H > 0)) continue;
    const band = p.height[0] + BASE_BAND * H;
    const basePts = [];
    for (const q of p.v) if (q[2] <= band + 1e-9) basePts.push([q[0], q[1]]);
    const hull = convexHull(basePts.length >= 3 ? basePts : p.v.map((q) => [q[0], q[1]]));
    let minY = Infinity, maxY = -Infinity;
    for (const q of hull) {
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    list.push({
      id,
      family: String(p.family || ''),
      H,
      hull,
      yHalf: (maxY - minY) / 2,
      hullCen: centroidOf(hull),
      v: p.v,
      t: p.t,
    });
  }
  return list;
}

function transformHull(hull, pos, sx, sy, rotZ) {
  const r = rotZ * DEG, co = Math.cos(r), si = Math.sin(r);
  const out = [];
  for (const q of hull) {
    const X = q[0] * sx, Y = q[1] * sy;
    out.push([pos[0] + X * co - Y * si, pos[1] + X * si + Y * co]);
  }
  return out;
}

// 底面凸包在世界里的最大越界距离（区域内为 0）
function hullOutside(part, pos, sx, sy, rotZ, poly) {
  const r = rotZ * DEG, co = Math.cos(r), si = Math.sin(r);
  let worst = 0;
  for (const q of part.hull) {
    const X = q[0] * sx, Y = q[1] * sy;
    const wx = pos[0] + X * co - Y * si, wy = pos[1] + X * si + Y * co;
    const d = outsideDistance(wx, wy, poly);
    if (d > worst) worst = d;
  }
  return worst;
}

// 点在某个底面凸包上的归一化倍率：1 = 正好在凸包周上（从凸包重心沿射线量）。
function hullNormDistance(px, py, shape) {
  const dx = px - shape.cx, dy = py - shape.cy;
  if (Math.hypot(dx, dy) < 1e-12) return 0;
  let tHit = Infinity;
  const H = shape.hull, n = H.length;
  for (let i = 0; i < n; i++) {
    const A = H[i], B = H[(i + 1) % n];
    const ex = B[0] - A[0], ey = B[1] - A[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-15) continue;
    const ax = A[0] - shape.cx, ay = A[1] - shape.cy;
    const t = (ax * ey - ay * ex) / den;
    const s = (ax * dy - ay * dx) / den;
    if (t > 0 && s >= -1e-9 && s <= 1 + 1e-9 && t < tHit) tHit = t;
  }
  return tHit === Infinity ? Infinity : 1 / tHit;
}

// 两个凸多边形（逆时针）是否相交：分离轴判定；相切也算相交。
function hullsOverlap(A, B) {
  for (let pass = 0; pass < 2; pass++) {
    const poly = pass === 0 ? A : B;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const nx = a[1] - b[1], ny = b[0] - a[0];
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const p of A) {
        const s = p[0] * nx + p[1] * ny;
        if (s < minA) minA = s;
        if (s > maxA) maxA = s;
      }
      for (const p of B) {
        const s = p[0] * nx + p[1] * ny;
        if (s < minB) minB = s;
        if (s > maxB) maxB = s;
      }
      if (maxA < minB - 1e-12 || maxB < minA - 1e-12) return false;
    }
  }
  return true;
}

// 两个凸多边形的净距：相交返回 0，否则取最近的顶点-边距离（非相交凸多边形的最小距离必在顶点-边对上）。
function hullsClearance(A, B) {
  if (hullsOverlap(A, B)) return 0;
  let m = Infinity;
  const nA = A.length, nB = B.length;
  for (let i = 0; i < nA; i++) {
    const p = A[i];
    for (let j = 0; j < nB; j++) {
      const d = segmentDistance(p[0], p[1], B[j][0], B[j][1], B[(j + 1) % nB][0], B[(j + 1) % nB][1]);
      if (d < m) m = d;
    }
  }
  for (let j = 0; j < nB; j++) {
    const p = B[j];
    for (let i = 0; i < nA; i++) {
      const d = segmentDistance(p[0], p[1], A[i][0], A[i][1], A[(i + 1) % nA][0], A[(i + 1) % nA][1]);
      if (d < m) m = d;
    }
  }
  return m;
}

// 底面凸包是否整块落在区域内（顶点 + 边中点，非凸区域也稳）
function hullInsidePolygon(hull, poly) {
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    if (!pointInPolygon(a[0], a[1], poly)) return false;
    if (!pointInPolygon((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, poly)) return false;
  }
  return true;
}

// 从 (cx, cy) 沿 (dx, dy) 射出，到凸包边界的距离
function hullRayExit(hull, cx, cy, dx, dy) {
  let tHit = Infinity;
  const n = hull.length;
  for (let i = 0; i < n; i++) {
    const A = hull[i], B = hull[(i + 1) % n];
    const ex = B[0] - A[0], ey = B[1] - A[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-15) continue;
    const ax = A[0] - cx, ay = A[1] - cy;
    const t = (ax * ey - ay * ex) / den;
    const s = (ax * dy - ay * dx) / den;
    if (t > 1e-9 && s >= -1e-9 && s <= 1 + 1e-9 && t < tHit) tHit = t;
  }
  return tHit === Infinity ? 0 : tHit;
}

// =====================================================================================
// 以下两段是「碰撞代理」与「剔除几何」：同样是纯函数、无 import（合并进本文件，保证整套生成器零依赖）。
// 对外也以具名导出提供：standableGroups / crownSurface / collisionSurfaces /
// normalizeCuts / cutSurface / cutSurfaces / boxFaces / faceCap / fillSegments2D。
// =====================================================================================

// ---------- 碰撞代理：代理 = 部件网格 + 每个可站面连通组的 55° 帐篷顶盖 ----------
//
// 帐篷（medial-axis / hip roof）：底面 = 该组顶点的 XY 凸包（逆时针）整体抬到 z0 = bottomZ + 0.01；
// 顶面 = z0 + tan55° × 到凸包边界（各边所在直线）的距离 —— 按「最近边」把凸包分出若干胞腔，
// 每个胞腔是一个平面，法线 z 分量恰为 cos55°（< cos45°），帐篷自身任何面都不可站。

const COS55 = Math.cos(55 * DEG); // 可站面门槛：法线 z 分量 ≥ 0.5736
const TAN55 = Math.tan(55 * DEG);
const TENT_LIFT = 0.01; // 顶盖底面 z0 = 组内最高点 + 0.01 m（不与部件顶面共面）
const TENT_CACHE = new WeakMap(); // 组对象 → tentGeometry 结果（standableGroups 算过的帐篷几何，crownSurface 直接复用，不重算）

// 凸包：Andrew 单调链；逆时针，起点是字典序最小的点
function convexHull2(points) {
  const pts = points.map((q) => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const uniq = [];
  for (const q of pts) {
    const l = uniq[uniq.length - 1];
    if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 1e-12) uniq.push(q);
  }
  if (uniq.length <= 2) return uniq;
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  for (const q of uniq) {
    while (lo.length >= 2 && turn(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const up = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    while (up.length >= 2 && turn(up[up.length - 2], up[up.length - 1], uniq[i]) <= 0) up.pop();
    up.push(uniq[i]);
  }
  lo.pop();
  up.pop();
  return lo.concat(up);
}

// 去掉凸包上（几乎）共线的顶点：共线顶点会让它的 Voronoi 胞腔约束退化成 a,b≈0 的半平面（数值上裁不准），
// 帐篷就会破。高度阈值 1e-7 m —— 去掉这种点不改变凸包所围的区域。
function simplifyHull(hull) {
  const h = hull.slice();
  let changed = h.length > 3;
  while (changed && h.length > 3) {
    changed = false;
    for (let i = 0; i < h.length; i++) {
      const A = h[(i + h.length - 1) % h.length], B = h[i], C = h[(i + 1) % h.length];
      const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      const chord = Math.hypot(C[0] - A[0], C[1] - A[1]);
      if (chord > 0 && Math.abs(cr) / chord < 1e-7) {
        h.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return h;
}

// 凸包的「最小宽度」= 凸包在所有方向投影宽度的最小值（= 最小面积外接矩形的短边）
function minWidth(hull) {
  let best = Infinity;
  const n = hull.length;
  for (let i = 0; i < n; i++) {
    const A = hull[i], B = hull[(i + 1) % n];
    let dx = B[0] - A[0], dy = B[1] - A[1];
    const L = Math.hypot(dx, dy);
    if (L < 1e-12) continue;
    dx /= L;
    dy /= L;
    const nx = -dy, ny = dx;
    let mn = Infinity, mx = -Infinity;
    for (const q of hull) {
      const s = q[0] * nx + q[1] * ny;
      if (s < mn) mn = s;
      if (s > mx) mx = s;
    }
    if (mx - mn < best) best = mx - mn;
  }
  return best === Infinity ? 0 : best;
}

// 2D 凸多边形按半平面 a·x + b·y + c ≥ 0 裁剪（Sutherland–Hodgman；边界点两边都留，保证相邻胞腔共用脊线）
function clipPoly2DHalf(poly, a, b, c) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const A = poly[i], B = poly[(i + 1) % n];
    const da = a * A[0] + b * A[1] + c;
    const db = a * B[0] + b * B[1] + c;
    const inA = da >= -1e-12;
    const inB = db >= -1e-12;
    if (inA) out.push(A);
    if (inA !== inB) {
      const t = da / (da - db);
      out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]);
    }
  }
  return out.length >= 3 ? out : null;
}

// 55° 帐篷几何：底面（朝下）+ 顶面胞腔（每个恰 55°）。hull 逆时针、n ≥ 3。
// 返回 { tris: [[p,p,p]...], apex: 帐篷最高点 [x,y,z], z0 }
function tentGeometry(hull, bottomZ) {
  const n = hull.length;
  const z0 = bottomZ + TENT_LIFT;
  // 每条边 i 的内法线（逆时针凸包内部在左边）与直线方程 d_i(p) = ax_i·x + ay_i·y + ac_i ≥ 0
  const ax = new Array(n);
  const ay = new Array(n);
  const ac = new Array(n);
  for (let i = 0; i < n; i++) {
    const A = hull[i], B = hull[(i + 1) % n];
    const ex = B[0] - A[0], ey = B[1] - A[1];
    const L = Math.hypot(ex, ey) || 1;
    ax[i] = -ey / L;
    ay[i] = ex / L;
    ac[i] = -(ax[i] * A[0] + ay[i] * A[1]);
  }
  const tris = [];
  // 底面：凸包（逆时针）反过来扇形三角化 → 法线朝下（nz = −1）
  for (let i = 1; i + 1 < n; i++) {
    tris.push([[hull[0][0], hull[0][1], z0], [hull[i + 1][0], hull[i + 1][1], z0], [hull[i][0], hull[i][1], z0]]);
  }
  let apex = [hull[0][0], hull[0][1], z0];
  // 顶面：边 i 的胞腔 = 凸包 ∩ { d_i ≤ d_j }（半平面 d_j − d_i ≥ 0），胞腔顶点抬到 z0 + tan55° × d_i
  for (let i = 0; i < n; i++) {
    let cell = hull.map((q) => [q[0], q[1]]);
    for (let j = 0; j < n && cell; j++) {
      if (j === i) continue;
      cell = clipPoly2DHalf(cell, ax[j] - ax[i], ay[j] - ay[i], ac[j] - ac[i]);
    }
    if (!cell || cell.length < 3) continue;
    const pts = [];
    for (const q of cell) {
      const d = ax[i] * q[0] + ay[i] * q[1] + ac[i];
      const p = [q[0], q[1], z0 + TAN55 * d];
      pts.push(p);
      if (p[2] > apex[2]) apex = p;
    }
    for (let k = 1; k + 1 < pts.length; k++) tris.push([pts[0], pts[k], pts[k + 1]]);
  }
  return { tris, apex, z0 };
}

// 一个闭合曲面（部件网格，世界坐标）的可站面连通组。
// 返回：[{ faces, verts, hull, bottomZ, shortHalf, apex:[x,y,z], lift, partTop, tentZ0, degenerate? }]
// lift = 帐篷最高点 z − 部件顶（口径：帐篷最高 z − 部件顶）；apex 字段名保留，含义改为帐篷最高点
export function standableGroups(v, t) {
  const n = t.length;
  if (n === 0) return [];
  const stand = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = v[t[i][0]], b = v[t[i][1]], c = v[t[i][2]];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const L = Math.hypot(nx, ny, nz);
    if (L < 1e-12) continue; // 退化面不算可站面
    stand[i] = nz / L >= COS55 - 1e-12 ? 1 : 0;
  }

  // 并查集：通过共享边连通的可站面归成一组
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const nx = parent[x];
      parent[x] = r;
      x = nx;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const edges = new Map();
  for (let i = 0; i < n; i++) {
    const tri = t[i];
    for (const [x, y] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
      const k = x < y ? x + ':' + y : y + ':' + x;
      const list = edges.get(k);
      if (list) list.push(i);
      else edges.set(k, [i]);
    }
  }
  for (const list of edges.values()) {
    if (list.length < 2) continue;
    const first = list[0];
    if (!stand[first]) continue;
    for (let k = 1; k < list.length; k++) if (stand[list[k]]) union(first, list[k]);
  }

  let partTop = -Infinity;
  for (const q of v) if (q[2] > partTop) partTop = q[2];

  const buckets = new Map();
  for (let i = 0; i < n; i++) {
    if (!stand[i]) continue;
    const r = find(i);
    const list = buckets.get(r);
    if (list) list.push(i);
    else buckets.set(r, [i]);
  }

  const out = [];
  for (const faces of buckets.values()) {
    const vs = new Set();
    for (const f of faces) for (const k of t[f]) vs.add(k);
    const verts = [...vs].sort((a, b) => a - b);
    let bottomZ = -Infinity;
    const pts = [];
    for (const k of verts) {
      if (v[k][2] > bottomZ) bottomZ = v[k][2];
      pts.push([v[k][0], v[k][1]]);
    }
    const hull = simplifyHull(convexHull2(pts));
    if (hull.length < 3) {
      // 退化组（投影成一条线 / 一个点）：不静默丢，带 degenerate 标记，由 generateMountain 写进 problems
      let cx = 0, cy = 0;
      for (const k of verts) { cx += v[k][0]; cy += v[k][1]; }
      cx /= Math.max(1, verts.length);
      cy /= Math.max(1, verts.length);
      out.push({
        faces, verts, hull, bottomZ, shortHalf: 0,
        apex: [cx, cy, bottomZ + TENT_LIFT], lift: bottomZ + TENT_LIFT - partTop, partTop,
        tentZ0: bottomZ + TENT_LIFT, degenerate: true,
      });
      continue;
    }
    const shortHalf = minWidth(hull) / 2;
    const tent = tentGeometry(hull, bottomZ);
    const group = {
      faces,
      verts,
      hull,
      bottomZ,
      shortHalf,
      apex: tent.apex,
      lift: tent.apex[2] - partTop,
      partTop,
      tentZ0: tent.z0,
    };
    TENT_CACHE.set(group, tent);
    out.push(group);
  }
  return out;
}

// 帐篷的快速焊接：按 1e-7 量化合并（相邻胞腔的脊线顶点只差浮点噪声）
function weldTentFast(tris) {
  const map = new Map();
  const v = [];
  const t = [];
  for (const tri of tris) {
    if (!(polyArea3(tri) > TINY)) continue;
    const ids = [];
    for (const p of tri) {
      const k = Math.round(p[0] * 1e7) + ',' + Math.round(p[1] * 1e7) + ',' + Math.round(p[2] * 1e7);
      let id = map.get(k);
      if (id === undefined) {
        id = v.length;
        v.push([p[0], p[1], p[2]]);
        map.set(k, id);
      }
      ids.push(id);
    }
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;
    t.push(ids);
  }
  return { v, t };
}

// 每条无向边是否恰被 2 个三角共享
function edgesPaired(t) {
  const ec = new Map();
  for (const tri of t) {
    for (const [x, y] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
      const k = x < y ? x + '_' + y : y + '_' + x;
      ec.set(k, (ec.get(k) || 0) + 1);
    }
  }
  for (const n of ec.values()) if (n !== 2) return false;
  return true;
}

// 顶盖：55° 帐篷（独立闭合曲面：底面朝下 + 顶面胞腔）。
// 先走快速量化焊接；如果还有 T 形接缝没对齐，再退回 weldTriangles + fixTJunctions 兜底。
export function crownSurface(group) {
  if (!group || group.degenerate || group.hull.length < 3) return { v: [], t: [] };
  const tent = TENT_CACHE.get(group) || tentGeometry(group.hull, group.bottomZ);
  const fast = weldTentFast(tent.tris);
  if (edgesPaired(fast.t)) return fast;
  const welded = weldTriangles(tent.tris);
  return fixTJunctions(welded.v, welded.t);
}

// 单个部件的代理：surfaces[0] = 部件网格本身（浅拷贝），其后 = 各可站面组的帐篷（退化组不加）
export function collisionSurfaces(v, t) {
  const groups = standableGroups(v, t);
  const surfaces = [{ v: v.map((q) => [q[0], q[1], q[2]]), t: t.map((q) => [q[0], q[1], q[2]]) }];
  for (const g of groups) {
    if (g.degenerate) continue;
    surfaces.push(crownSurface(g));
  }
  return { surfaces, groups };
}

// ---------- 剔除几何：盒减法 + 封口 ----------

const EPS = 1e-9; // 平面分类容差
const TINY = 1e-11; // 退化片门槛
const WELD = 1e7; // 顶点焊接精度 1e-7 m
const TJ_TOL = 1e-6; // T 形接缝判定容差

// ---------- 1) 剔除参数 ----------

// 校验并规整 cuts：非法条目忽略并写中文 problems，不影响其它 cut。
export function normalizeCuts(rawCuts, baseZ) {
  const problems = [];
  const boxes = [];
  if (rawCuts == null) return { boxes, problems };
  if (!Array.isArray(rawCuts)) {
    problems.push('剔除参数不是数组，已忽略');
    return { boxes, problems };
  }
  const num = (x) => (x === null || x === undefined || x === '' || typeof x === 'boolean' ? NaN : Number(x));
  for (let i = 0; i < rawCuts.length; i++) {
    const tag = '剔除 ' + (i + 1);
    const c = rawCuts[i];
    if (!c || typeof c !== 'object') {
      problems.push(tag + ' 参数不是对象，已忽略');
      continue;
    }
    const cx = num(c.cx), cy = num(c.cy), yaw = num(c.yaw), w = num(c.w), h = num(c.h);
    if (![cx, cy, yaw, w, h].every((q) => Number.isFinite(q))) {
      problems.push(tag + ' 缺少字段或含非有限数，已忽略');
      continue;
    }
    if (!(w > 0) || !(h > 0)) {
      problems.push(tag + ' 宽 / 深必须大于 0，已忽略');
      continue;
    }
    let top;
    if (c.depth === undefined || c.depth === null || c.depth === Infinity) {
      top = Infinity; // 挖穿
    } else {
      const d = num(c.depth);
      if (!Number.isFinite(d)) {
        problems.push(tag + ' depth 无效，已忽略');
        continue;
      }
      if (!(d > 0)) {
        problems.push(tag + ' depth 必须大于 0，已忽略');
        continue;
      }
      top = baseZ + d;
    }
    const a = yaw * DEG;
    boxes.push({
      index: i + 1, cx, cy, yaw, w, h, hw: w / 2, hh: h / 2, top,
      cos: Math.cos(a), sin: Math.sin(a),
    });
  }
  return { boxes, problems };
}

// ---------- 2) 凸多边形按平面切分 ----------

// 把凸多边形沿平面切成 eval ≤ 0 的一侧（keepInside=true）或 eval ≥ 0 的一侧（keepInside=false）
function clipPolyHalf(poly, evalFn, keepInside) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const A = poly[i], B = poly[(i + 1) % n];
    const da = evalFn(A), db = evalFn(B);
    const inA = keepInside ? da <= EPS : da >= -EPS;
    const inB = keepInside ? db <= EPS : db >= -EPS;
    if (inA) out.push(A);
    if (inA !== inB) {
      const t = da / (da - db);
      out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
    }
  }
  return out.length >= 3 ? out : null;
}

function polyArea3(poly) {
  let s = 0;
  const A = poly[0];
  for (let i = 1; i + 1 < poly.length; i++) {
    const B = poly[i], C = poly[i + 1];
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
    const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    s += Math.hypot(nx, ny, nz) / 2;
  }
  return s;
}

// 盒的 5 个半空间（盒内 = 对所有半空间满足 dot(p, n) ≤ d）；盒底 = baseZ 不设平面
function boxHalfSpaces(box) {
  const { cos, sin, hw, hh, top, cx, cy } = box;
  const u0 = cos * cx + sin * cy;
  const v0 = -sin * cx + cos * cy;
  const list = [
    { n: [cos, sin, 0], d: u0 + hw }, // u ≤ hw
    { n: [-cos, -sin, 0], d: -u0 + hw }, // −u ≤ hw
    { n: [-sin, cos, 0], d: v0 + hh }, // v ≤ hh
    { n: [sin, -cos, 0], d: -v0 + hh }, // −v ≤ hh
  ];
  if (Number.isFinite(top)) list.push({ n: [0, 0, 1], d: top }); // z ≤ top
  return list;
}

// ---------- 3) 2D：截线环的奇偶填充（扫描带梯形分解）+ 裁到矩形 ----------

// 线段汤（闭合截线环）的奇偶填充：扫描带梯形分解 → 凸四边形（2D，逆时针）。
// 不裁矩形：先对完整环做奇偶填充，再把梯形裁到盒面矩形——环一旦被裁断就不再有奇偶意义。
export function fillSegments2D(segs) {
  const ys = [];
  for (const s of segs) ys.push(s[1], s[3]);
  ys.sort((a, b) => a - b);
  const uy = [];
  for (const y of ys) if (!uy.length || y - uy[uy.length - 1] > 1e-9) uy.push(y);
  const xAt = (s, y) => s[0] + ((s[2] - s[0]) * (y - s[1])) / (s[3] - s[1]);
  const quads = [];
  for (let k = 0; k + 1 < uy.length; k++) {
    const y0 = uy[k], y1 = uy[k + 1];
    if (y1 - y0 < 1e-9) continue;
    const ym = (y0 + y1) / 2;
    const cross = [];
    for (const s of segs) {
      const lo = Math.min(s[1], s[3]), hi = Math.max(s[1], s[3]);
      if (lo > ym || hi < ym) continue;
      if (Math.abs(s[3] - s[1]) < 1e-12) continue; // 水平段不参与求交
      cross.push({ x: xAt(s, ym), s });
    }
    cross.sort((a, b) => a.x - b.x);
    for (let i = 0; i + 1 < cross.length; i += 2) {
      const sA = cross[i].s, sB = cross[i + 1].s;
      const xa0 = xAt(sA, y0), xa1 = xAt(sA, y1);
      const xb0 = xAt(sB, y0), xb1 = xAt(sB, y1);
      if (Math.max(xb0 - xa0, xb1 - xa1) < 1e-10) continue;
      quads.push([[xa0, y0], [xb0, y0], [xb1, y1], [xa1, y1]]);
    }
  }
  return quads;
}

// 2D 凸多边形裁到轴对齐矩形（Sutherland–Hodgman，保内）
function clipPoly2DRect(poly, xmin, xmax, ymin, ymax) {
  const planes = [
    (q) => q[0] - xmax,
    (q) => xmin - q[0],
    (q) => q[1] - ymax,
    (q) => ymin - q[1],
  ];
  let cur = poly;
  for (const ev of planes) {
    const out = [];
    const n = cur.length;
    for (let i = 0; i < n; i++) {
      const A = cur[i], B = cur[(i + 1) % n];
      const da = ev(A), db = ev(B);
      const inA = da <= EPS, inB = db <= EPS;
      if (inA) out.push(A);
      if (inA !== inB) {
        const t = da / (da - db);
        out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]);
      }
    }
    cur = out;
    if (cur.length < 3) return null;
  }
  return cur;
}

function polyArea2(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

// ---------- 4) 盒面封口 ----------

// 盒的 5 个面（4 侧面 + 顶面）：O + e1*a + e2*b，(e1 × e2) = 指向盒内的法线
export function boxFaces(box, zLo, zHi) {
  const { cos, sin, cx, cy, hw, hh, top } = box;
  const xd = [cos, sin, 0], yd = [-sin, cos, 0], zd = [0, 0, 1];
  const P = (u, v, z) => [cx + xd[0] * u + yd[0] * v, cy + xd[1] * u + yd[1] * v, z];
  const face = (O, e1, e2, aMin, aMax, bMin, bMax, n) => {
    const d = O[0] * n[0] + O[1] * n[1] + O[2] * n[2];
    return { O, e1, e2, aMin, aMax, bMin, bMax, n, d };
  };
  const faces = [
    face(P(hw, 0, 0), zd, yd, zLo, zHi, -hh, hh, xd), // +u 侧面，法线 −x
    face(P(-hw, 0, 0), yd, zd, -hh, hh, zLo, zHi, xd), // −u 侧面，法线 +x
    face(P(0, hh, 0), xd, zd, -hw, hw, zLo, zHi, yd), // +v 侧面，法线 −y
    face(P(0, -hh, 0), zd, xd, zLo, zHi, -hw, hw, yd), // −v 侧面，法线 +y
  ];
  if (Number.isFinite(top)) faces.push(face(P(0, 0, top), yd, xd, -hh, hh, -hw, hw, zd)); // 顶面，法线 −z
  return faces;
}

// 闭合曲面在某个盒面上的封口（盒面 ∩ 实体的部分），返回 3D 三角形数组
export function faceCap(surface, face) {
  const { O, e1, e2, n, d, aMin, aMax, bMin, bMax } = face;
  const proj = (p) => {
    const rx = p[0] - O[0], ry = p[1] - O[1], rz = p[2] - O[2];
    return [rx * e1[0] + ry * e1[1] + rz * e1[2], rx * e2[0] + ry * e2[1] + rz * e2[2]];
  };
  const signed = (p) => p[0] * n[0] + p[1] * n[1] + p[2] * n[2] - d;
  const segs = [];
  const pushSeg = (A, B) => {
    const a = proj(A), b = proj(B);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-10) return;
    segs.push([a[0], a[1], b[0], b[1]]);
  };
  for (const tri of surface.t) {
    const P = [surface.v[tri[0]], surface.v[tri[1]], surface.v[tri[2]]];
    const ds = [signed(P[0]), signed(P[1]), signed(P[2])];
    const on = [Math.abs(ds[0]) <= EPS, Math.abs(ds[1]) <= EPS, Math.abs(ds[2]) <= EPS];
    const onCount = (on[0] ? 1 : 0) + (on[1] ? 1 : 0) + (on[2] ? 1 : 0);
    if (onCount === 3) continue; // 整面贴在平面上：交给相邻三角形
    if (onCount === 2) {
      // 整条边贴在平面上：只在第三个顶点位于负侧时输出一次，避免相邻两个三角形重复输出
      const k = on[0] ? (on[1] ? 2 : 1) : 0;
      if (ds[k] < -EPS) {
        const ids = [0, 1, 2].filter((i) => i !== k);
        pushSeg(P[ids[0]], P[ids[1]]);
      }
      continue;
    }
    if (onCount === 1) {
      const k = on[0] ? 0 : on[1] ? 1 : 2;
      const i = (k + 1) % 3, j = (k + 2) % 3;
      if ((ds[i] > EPS && ds[j] < -EPS) || (ds[i] < -EPS && ds[j] > EPS)) {
        const t = ds[i] / (ds[i] - ds[j]);
        pushSeg(P[k], [
          P[i][0] + (P[j][0] - P[i][0]) * t,
          P[i][1] + (P[j][1] - P[i][1]) * t,
          P[i][2] + (P[j][2] - P[i][2]) * t,
        ]);
      }
      continue;
    }
    const cross = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      if ((ds[i] > EPS && ds[j] < -EPS) || (ds[i] < -EPS && ds[j] > EPS)) {
        const t = ds[i] / (ds[i] - ds[j]);
        cross.push([
          P[i][0] + (P[j][0] - P[i][0]) * t,
          P[i][1] + (P[j][1] - P[i][1]) * t,
          P[i][2] + (P[j][2] - P[i][2]) * t,
        ]);
      }
    }
    if (cross.length === 2) pushSeg(cross[0], cross[1]);
  }
  if (segs.length === 0) return [];
  const quads = fillSegments2D(segs);
  const out = [];
  const to3 = (q) => [
    O[0] + e1[0] * q[0] + e2[0] * q[1],
    O[1] + e1[1] * q[0] + e2[1] * q[1],
    O[2] + e1[2] * q[0] + e2[2] * q[1],
  ];
  for (const quad of quads) {
    const poly = clipPoly2DRect(quad, aMin, aMax, bMin, bMax);
    if (!poly || Math.abs(polyArea2(poly)) < 1e-10) continue;
    for (let i = 1; i + 1 < poly.length; i++) {
      const A = to3(poly[0]), B = to3(poly[i]), C = to3(poly[i + 1]);
      if (polyArea3([A, B, C]) < TINY) continue;
      out.push([A, B, C]);
    }
  }
  return out;
}

// ---------- 5) 焊接 + T 形接缝补齐 ----------

// 顶点焊接：按 1e-6 容差合并（不同公式算出的同一交点可能差 1e-12~1e-9，按格点取整会漏）
function weldTriangles(tris) {
  const TOL = 1e-6;
  const cell = 1e-5;
  const grid = new Map();
  const v = [];
  const gk = (ix, iy, iz) => ix + ',' + iy + ',' + iz;
  const lookup = (p) => {
    const ix = Math.floor(p[0] / cell), iy = Math.floor(p[1] / cell), iz = Math.floor(p[2] / cell);
    let best = -1, bestD = TOL;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const list = grid.get(gk(ix + dx, iy + dy, iz + dz));
          if (!list) continue;
          for (const id of list) {
            const q = v[id];
            const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
            if (d <= bestD) {
              bestD = d;
              best = id;
            }
          }
        }
      }
    }
    return best;
  };
  const t = [];
  for (const tri of tris) {
    if (!(polyArea3(tri) > TINY)) continue;
    const ids = [];
    for (const p of tri) {
      let id = lookup(p);
      if (id < 0) {
        id = v.length;
        v.push([p[0], p[1], p[2]]);
        const k = gk(Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell));
        const list = grid.get(k);
        if (list) list.push(id);
        else grid.set(k, [id]);
      }
      ids.push(id);
    }
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;
    t.push(ids);
  }
  return { v, t };
}

// 把落在三角形边上的其它顶点插进边里（T 形接缝 → 每条边成对）
function fixTJunctions(v, t) {
  const cell = 1.0;
  const grid = new Map();
  const gk = (ix, iy, iz) => ix + ',' + iy + ',' + iz;
  for (let i = 0; i < v.length; i++) {
    const q = v[i];
    const k = gk(Math.floor(q[0] / cell), Math.floor(q[1] / cell), Math.floor(q[2] / cell));
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  const out = [];
  for (const tri of t) {
    const ring = [];
    let split = false;
    for (let e = 0; e < 3; e++) {
      const ia = tri[e], ib = tri[(e + 1) % 3];
      const A = v[ia], B = v[ib];
      const ex = B[0] - A[0], ey = B[1] - A[1], ez = B[2] - A[2];
      const L2 = ex * ex + ey * ey + ez * ez;
      ring.push(ia);
      if (L2 < 1e-18) continue;
      const ix0 = Math.floor((Math.min(A[0], B[0]) - 1e-5) / cell);
      const ix1 = Math.floor((Math.max(A[0], B[0]) + 1e-5) / cell);
      const iy0 = Math.floor((Math.min(A[1], B[1]) - 1e-5) / cell);
      const iy1 = Math.floor((Math.max(A[1], B[1]) + 1e-5) / cell);
      const iz0 = Math.floor((Math.min(A[2], B[2]) - 1e-5) / cell);
      const iz1 = Math.floor((Math.max(A[2], B[2]) + 1e-5) / cell);
      const hits = [];
      const seen = new Set();
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iy = iy0; iy <= iy1; iy++) {
          for (let iz = iz0; iz <= iz1; iz++) {
            const list = grid.get(gk(ix, iy, iz));
            if (!list) continue;
            for (const c of list) {
              if (c === ia || c === ib || seen.has(c)) continue;
              const px = v[c][0] - A[0], py = v[c][1] - A[1], pz = v[c][2] - A[2];
              const s = (px * ex + py * ey + pz * ez) / L2;
              if (s <= 1e-6 || s >= 1 - 1e-6) continue;
              const qx = A[0] + s * ex - v[c][0], qy = A[1] + s * ey - v[c][1], qz = A[2] + s * ez - v[c][2];
              if (Math.hypot(qx, qy, qz) > TJ_TOL) continue;
              seen.add(c);
              hits.push([s, c]);
            }
          }
        }
      }
      if (hits.length) {
        hits.sort((a, b) => a[0] - b[0]);
        for (const [, c] of hits) ring.push(c);
        split = true;
      }
    }
    if (!split) {
      out.push(tri);
      continue;
    }
    // ring 是「三角形的三条边 + 边上插点」组成的凸多边形：只从严格凸角切耳，
    // 边上的共线插点会被保留成三角形顶点（从角上扇形三角化会把它们吞掉，边还是原来的长边）。
    const poly = ring.slice();
    let guard = poly.length * 2 + 8;
    while (poly.length >= 3 && guard-- > 0) {
      let cut = -1;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[(i + poly.length - 1) % poly.length], b = poly[i], c = poly[(i + 1) % poly.length];
        if (a === b || b === c || a === c) {
          cut = i; // 重复点直接去掉
          break;
        }
        const A = v[a], B = v[b], C = v[c];
        const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
        const wx = C[0] - A[0], wy = C[1] - A[1], wz = C[2] - A[2];
        const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        const n2 = nx * nx + ny * ny + nz * nz;
        if (n2 <= 1e-24) continue; // 共线点：不是角
        // 凸多边形切耳要先确认耳内（含边界）没有别的环上顶点——否则对角线会把边上的共线插点吞掉
        const nl = Math.sqrt(n2);
        let empty = true;
        for (const w of poly) {
          if (w === a || w === b || w === c) continue;
          const P = v[w];
          const s1 = ((B[1] - A[1]) * (P[2] - A[2]) - (B[2] - A[2]) * (P[1] - A[1])) * nx
            + ((B[2] - A[2]) * (P[0] - A[0]) - (B[0] - A[0]) * (P[2] - A[2])) * ny
            + ((B[0] - A[0]) * (P[1] - A[1]) - (B[1] - A[1]) * (P[0] - A[0])) * nz;
          const s2 = ((C[1] - B[1]) * (P[2] - B[2]) - (C[2] - B[2]) * (P[1] - B[1])) * nx
            + ((C[2] - B[2]) * (P[0] - B[0]) - (C[0] - B[0]) * (P[2] - B[2])) * ny
            + ((C[0] - B[0]) * (P[1] - B[1]) - (C[1] - B[1]) * (P[0] - B[0])) * nz;
          const s3 = ((A[1] - C[1]) * (P[2] - C[2]) - (A[2] - C[2]) * (P[1] - C[1])) * nx
            + ((A[2] - C[2]) * (P[0] - C[0]) - (A[0] - C[0]) * (P[2] - C[2])) * ny
            + ((A[0] - C[0]) * (P[1] - C[1]) - (A[1] - C[1]) * (P[0] - C[0])) * nz;
          const eps = -1e-9 * nl;
          if (s1 >= eps && s2 >= eps && s3 >= eps) {
            empty = false;
            break;
          }
        }
        if (!empty) continue;
        cut = i;
        break;
      }
      if (cut < 0) break;
      if (poly.length === 3) {
        const [a, b, c] = poly;
        if (a !== b && b !== c && a !== c && polyArea3([v[a], v[b], v[c]]) > TINY) out.push([a, b, c]);
        break;
      }
      const a = poly[(cut + poly.length - 1) % poly.length], b = poly[cut], c = poly[(cut + 1) % poly.length];
      if (a !== b && b !== c && a !== c && polyArea3([v[a], v[b], v[c]]) > TINY) out.push([a, b, c]);
      poly.splice(cut, 1);
    }
  }
  return { v, t: out };
}

// ---------- 6) 单个闭合曲面：顺序应用所有 cut ----------

function cutOnce(surface, box, baseZ) {
  const hsp = boxHalfSpaces(box).map((pl) => ({
    eval: (q) => q[0] * pl.n[0] + q[1] * pl.n[1] + q[2] * pl.n[2] - pl.d,
  }));
  const tris = [];
  // 盒外片：按 5 个半空间逐个切分，保留盒外部分（凸多边形 → 扇形三角化）
  for (const tri of surface.t) {
    let pieces = [[surface.v[tri[0]], surface.v[tri[1]], surface.v[tri[2]]]];
    for (const pl of hsp) {
      const next = [];
      for (const poly of pieces) {
        const out = clipPolyHalf(poly, pl.eval, false);
        if (out && polyArea3(out) > TINY) {
          for (let i = 1; i + 1 < out.length; i++) tris.push([out[0], out[i], out[i + 1]]);
        }
        const inn = clipPolyHalf(poly, pl.eval, true);
        if (inn && polyArea3(inn) > TINY * 1e-3) next.push(inn);
      }
      pieces = next;
      if (pieces.length === 0) break;
    }
  }
  // 盒面封口
  let zMin = Infinity, zMax = -Infinity;
  for (const q of surface.v) {
    if (q[2] < zMin) zMin = q[2];
    if (q[2] > zMax) zMax = q[2];
  }
  const zLo = Math.min(baseZ, zMin) - 0.5;
  const zHi = Number.isFinite(box.top) ? box.top : zMax + 1;
  for (const face of boxFaces(box, zLo, zHi)) {
    for (const tri of faceCap(surface, face)) tris.push(tri);
  }
  const welded = weldTriangles(tris);
  return fixTJunctions(welded.v, welded.t);
}

// 把一个闭合曲面按顺序应用所有 cut 盒（每个 cut 独立封口）
export function cutSurface(surface, boxes, baseZ) {
  let cur = { v: surface.v, t: surface.t };
  for (const box of boxes) cur = cutOnce(cur, box, baseZ);
  return cur;
}

// 一组闭合曲面（部件网格 + 各顶盖）都做同样的盒减法 + 封口
export function cutSurfaces(surfaces, boxes, baseZ) {
  return surfaces.map((s) => cutSurface(s, boxes, baseZ));
}

// ---------- 剔除后处理：丢孤岛 / 丢孤儿帐篷（第二阶段返工） ----------
// 约定：cutSurface 的输出已经焊接过（同一位置同一顶点 id），所以「共享顶点」可以直接按 id 连通。

// 按共享顶点分连通分量：返回 [{ tris: [三角下标...], verts: [顶点下标...] }]
function meshComponents(mesh) {
  const nv = mesh.v.length;
  const parent = new Int32Array(nv);
  for (let i = 0; i < nv; i++) parent[i] = i;
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const nx = parent[x];
      parent[x] = r;
      x = nx;
    }
    return r;
  };
  for (const tri of mesh.t) {
    const a = find(tri[0]), b = find(tri[1]), c = find(tri[2]);
    if (a !== b) parent[a] = b;
    const c2 = find(c), a2 = find(a);
    if (c2 !== a2) parent[c2] = a2;
  }
  const byRoot = new Map();
  for (let i = 0; i < mesh.t.length; i++) {
    const r = find(mesh.t[i][0]);
    let comp = byRoot.get(r);
    if (!comp) {
      comp = { tris: [], verts: [], seen: new Set() };
      byRoot.set(r, comp);
    }
    comp.tris.push(i);
    for (const k of mesh.t[i]) {
      if (!comp.seen.has(k)) {
        comp.seen.add(k);
        comp.verts.push(k);
      }
    }
  }
  const out = [];
  for (const comp of byRoot.values()) out.push({ tris: comp.tris, verts: comp.verts });
  return out;
}

// 从三角子集重建网格（顶点压缩、重新编号）
function subMeshOf(mesh, triList) {
  const map = new Map();
  const v = [];
  const t = [];
  for (const ti of triList) {
    const tri = mesh.t[ti];
    const ids = [];
    for (const k of tri) {
      let id = map.get(k);
      if (id === undefined) {
        id = v.length;
        v.push([mesh.v[k][0], mesh.v[k][1], mesh.v[k][2]]);
        map.set(k, id);
      }
      ids.push(id);
    }
    t.push(ids);
  }
  return { v, t };
}

// 丢孤岛：没有任何顶点 z ≤ baseZ + 1e-6 的连通分量整块丢掉（剔下来的悬空碎块不留）
function dropUngrounded(mesh, baseZ) {
  const keep = [];
  for (const comp of meshComponents(mesh)) {
    let grounded = false;
    for (const k of comp.verts) {
      if (mesh.v[k][2] <= baseZ + 1e-6) {
        grounded = true;
        break;
      }
    }
    if (grounded) for (const ti of comp.tris) keep.push(ti);
  }
  return subMeshOf(mesh, keep);
}

// 存活可站面的向上射线起点：形心 + 三个「顶点向形心收 10%」的点，各沿 +Z 抬 1e-6
function standableRays(mesh) {
  const rays = [];
  for (const tri of mesh.t) {
    const A = mesh.v[tri[0]], B = mesh.v[tri[1]], C = mesh.v[tri[2]];
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
    const wx = C[0] - A[0], wy = C[1] - A[1], wz = C[2] - A[2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const L = Math.hypot(nx, ny, nz);
    if (L < 1e-12 || nz / L < COS55 - 1e-12) continue;
    const cx = (A[0] + B[0] + C[0]) / 3;
    const cy = (A[1] + B[1] + C[1]) / 3;
    const cz = (A[2] + B[2] + C[2]) / 3;
    rays.push([cx, cy, cz + 1e-6]);
    for (const Q of [A, B, C]) {
      rays.push([0.9 * Q[0] + 0.1 * cx, 0.9 * Q[1] + 0.1 * cy, 0.9 * Q[2] + 0.1 * cz + 1e-6]);
    }
  }
  return rays;
}

// 从 (x, y, z) 沿 +Z 的射线是否打到 mesh 的 triList 里的任意三角（XY 重心坐标 + 命中点 z > z）
function upRayHits(mesh, triList, x, y, z) {
  for (const ti of triList) {
    const tri = mesh.t[ti];
    const A = mesh.v[tri[0]], B = mesh.v[tri[1]], C = mesh.v[tri[2]];
    const d = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    if (Math.abs(d) < 1e-14) continue; // 竖直三角：+Z 射线打不到（零测度）
    const w1 = ((x - A[0]) * (C[1] - A[1]) - (y - A[1]) * (C[0] - A[0])) / d;
    const w2 = ((B[0] - A[0]) * (y - A[1]) - (B[1] - A[1]) * (x - A[0])) / d;
    const w0 = 1 - w1 - w2;
    if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
    const zh = w0 * A[2] + w1 * B[2] + w2 * C[2];
    if (zh > z) return true;
  }
  return false;
}

// ---------- 主入口 ----------

export function generateMountain(input, parts) {
  const inp = input && typeof input === 'object' ? input : {};
  const problems = [];
  const baseZ = Number.isFinite(Number(inp.baseZ)) ? Number(inp.baseZ) : 0;
  const empty = () => ({
    blocks: [],
    rocks: [],
    mesh: { v: [], t: [] },
    collision: { v: [], t: [] },
    aabb: [0, 0, 0, 0, 0, 0],
    plan: [],
    top: baseZ,
    stats: { blocks: 0, rocks: 0, scree: 0, verts: 0, tris: 0, collisionVerts: 0, collisionTris: 0, cuts: 0 },
    problems,
  });

  // 1) 区域校验（拒绝时只回 problems）
  const rawPoly = Array.isArray(inp.polygon) ? inp.polygon : [];
  const poly = [];
  for (const q of rawPoly) {
    if (Array.isArray(q) && q.length >= 2) poly.push([Number(q[0]), Number(q[1])]);
  }
  if (poly.length < MIN_POINTS) {
    problems.push('区域点数不足 3 个');
    return empty();
  }
  for (const q of poly) {
    if (!Number.isFinite(q[0]) || !Number.isFinite(q[1])) {
      problems.push('区域坐标无效');
      return empty();
    }
  }
  if (polygonSelfIntersects(poly)) {
    problems.push('区域边界自相交');
    return empty();
  }
  if (Math.abs(polygonArea(poly)) < MIN_AREA) {
    problems.push('区域面积不足 16 m²');
    return empty();
  }
  const frame = regionFrame(poly);
  const shortSide = 2 * frame.b;
  if (shortSide < MIN_SHORT) {
    problems.push('区域短边不足 4 m');
    return empty();
  }

  // 2) 高度夹取
  let height = Number(inp.height);
  if (!Number.isFinite(height)) height = H_MIN;
  if (height < H_MIN) {
    problems.push('高度低于 ' + H_MIN + ' m，已按 ' + H_MIN + ' m 生成');
    height = H_MIN;
  } else if (height > H_MAX) {
    problems.push('高度超过 ' + H_MAX + ' m，已按 ' + H_MAX + ' m 生成');
    height = H_MAX;
  }

  // 3) 地貌
  const landform = String(inp.landform || '');
  if (!LANDFORMS.includes(landform)) {
    problems.push('未知地貌类型：' + landform);
    return empty();
  }
  let canyon = null;
  if (landform === 'canyon') {
    let g = inp.canyonGap == null ? CANYON_GAP_DEFAULT : Number(inp.canyonGap);
    if (!Number.isFinite(g) || g <= 0 || g >= 1) {
      problems.push('谷宽比例无效，已按 ' + CANYON_GAP_DEFAULT + ' 处理');
      g = CANYON_GAP_DEFAULT;
    }
    const gap = g * shortSide;
    const wall = (shortSide - gap) / 2;
    canyon = { gap, wall, cy: gap / 2 + wall / 2, half: gap / 2 };
  }

  // 4) 部件库
  const partList = prepParts(parts);
  if (partList.length === 0) {
    problems.push('缺少部件库');
    return empty();
  }
  const byId = new Map(partList.map((p) => [p.id, p]));

  const seed = Number.isFinite(Number(inp.seed)) ? Number(inp.seed) : 0;
  const rnd = mulberry32(seed);
  const sxy = clamp(frame.b / SXY_REF, SXY_MIN, SXY_MAX);
  const overflowM = clamp(OVERFLOW_RATIO * shortSide, OVERFLOW_MIN, OVERFLOW_MAX);
  const used = new Set();
  const blocks = [];
  const blockParts = [];
  const shapes = [];
  const slots = canyon ? canyonSlots(canyon.cy, frame.b) : SLOT_TABLE[landform].map((s) => ({ ...s }));
  const fc = frame.c;

  const lerpToCenter = (pos, t) => [fc[0] + t * (pos[0] - fc[0]), fc[1] + t * (pos[1] - fc[1])];

  // 5) 槽位逐个落位
  for (let si = 0; si < slots.length; si++) {
    const slot = slots[si];
    const fam = partList.filter((p) => p.family === slot.family);
    if (fam.length === 0) {
      problems.push('缺少 ' + slot.family + ' 族部件，槽位 ' + (si + 1) + ' 已跳过');
      continue;
    }
    const h = height * slot.r;

    // 选件：峡谷固定取最高 / 次高件；其余按「避开已用 → 高度档内 → PRNG 取 1 件 → 退化取最接近」
    let pick = null;
    if (slot.tier) {
      const sorted = fam.slice().sort((a, b) => (b.H - a.H) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      if (slot.tier === 'second' && sorted.length < 2) {
        problems.push('cliff 族不足 2 件，谷壁沿用最高件');
      }
      pick = slot.tier === 'high' ? sorted[0] : sorted[1] || sorted[0];
    } else {
      let pool = fam.filter((p) => !used.has(p.id));
      if (pool.length === 0) pool = fam;
      const band = Math.max(0.6, 0.08 * h);
      const inBand = pool.filter((p) => Math.abs(p.H - h) <= band + 1e-9);
      if (inBand.length === 0) {
        let bestD = Infinity;
        for (const p of pool) {
          const d = Math.abs(p.H - h);
          if (d < bestD - 1e-12) {
            bestD = d;
            pick = p;
          }
        }
      } else if (inBand.length === 1) {
        pick = inBand[0];
      } else {
        pick = inBand[Math.min(inBand.length - 1, Math.floor(rnd() * inBand.length))];
      }
    }
    if (!pick) continue;
    used.add(pick.id);

    const sz = clamp(h / pick.H, SZ_MIN, SZ_MAX);
    if (sz < SZ_OK_LO - 1e-9 || sz > SZ_OK_HI + 1e-9) {
      problems.push('槽位 ' + (si + 1) + '（' + pick.id + '）高度拉伸比 ' + sz.toFixed(2) + ' 超出 0.9–1.1');
    }
    const sx = sxy;
    const sy = canyon && slot.tier ? canyon.wall / (2 * pick.yHalf) : sxy;

    // 种子抖动：朝向 ±12°、位置 ±0.03；峡谷谷壁不转、只朝谷外偏，保证谷宽精确
    const rotJit = canyon ? 0 : (rnd() * 2 - 1) * ROT_JITTER;
    const nuJit = (rnd() * 2 - 1) * POS_JITTER;
    const nvJit = canyon ? rnd() * POS_JITTER : (rnd() * 2 - 1) * POS_JITTER;
    const nu = slot.nu + nuJit;
    const nv = slot.nv + (canyon ? Math.sign(slot.nv) * nvJit : nvJit);
    const rotZ = normDeg(slot.rot + frame.ang + rotJit);
    let pos = [
      fc[0] + frame.u[0] * nu * frame.a + frame.v[0] * nv * frame.b,
      fc[1] + frame.u[1] * nu * frame.a + frame.v[1] * nv * frame.b,
    ];

    // 溢出圈：底面凸包逐点「在区域内或距边界 ≤ overflowM」；不满足回拉。
    // 峡谷谷壁的 v 由谷宽钉死（凸包最近点 ≥ 谷宽/2 + 净空），所以只沿峡谷轴向（u）朝区域中心回拉——
    // 径向回拉会把谷壁推进谷底带，和「谷底带内不许有部件」直接冲突。
    if (canyon) {
      const sgn = Math.sign(slot.nv) || 1;
      const hc = Math.cos(rotZ * DEG), hs = Math.sin(rotZ * DEG);
      let minV0 = Infinity, maxV0 = -Infinity;
      for (const q of pick.hull) {
        const X = q[0] * sx, Y = q[1] * sy;
        const wx = X * hc - Y * hs, wy = X * hs + Y * hc;
        const vv = wx * frame.v[0] + wy * frame.v[1];
        if (vv < minV0) minV0 = vv;
        if (vv > maxV0) maxV0 = vv;
      }
      const cle = canyon.half + CANYON_CLEAR;
      const bandV = sgn > 0 ? cle - minV0 : -cle - maxV0;
      const va = bandV + sgn * nvJit * frame.b;
      let ua = (slot.nu + nuJit) * frame.a;
      const toWorld = (uu, vv) => [
        fc[0] + frame.u[0] * uu + frame.v[0] * vv,
        fc[1] + frame.u[1] * uu + frame.v[1] * vv,
      ];
      pos = toWorld(ua, va);
      if (hullOutside(pick, pos, sx, sy, rotZ, poly) > overflowM) {
        if (hullOutside(pick, toWorld(0, va), sx, sy, rotZ, poly) > overflowM) {
          problems.push('槽位 ' + (si + 1) + '（' + pick.id + '）超出区域且无法拉回，已丢弃');
          continue;
        }
        let lo = 0, hi = 1;
        for (let k = 0; k < BISECT_STEPS; k++) {
          const mid = (lo + hi) / 2;
          if (hullOutside(pick, toWorld(ua * mid, va), sx, sy, rotZ, poly) <= overflowM) lo = mid;
          else hi = mid;
        }
        ua *= lo;
        pos = toWorld(ua, va);
      }
      // 保险：变换后凸包不得进入谷底带（|v| ≤ 谷宽/2）
      const hullT = transformHull(pick.hull, pos, sx, sy, rotZ);
      let minAbsV = Infinity;
      for (const q of hullT) {
        const vv = Math.abs((q[0] - fc[0]) * frame.v[0] + (q[1] - fc[1]) * frame.v[1]);
        if (vv < minAbsV) minAbsV = vv;
      }
      if (minAbsV < canyon.half) {
        problems.push('槽位 ' + (si + 1) + '（' + pick.id + '）侵入谷底带，已丢弃');
        continue;
      }
    } else if (hullOutside(pick, pos, sx, sy, rotZ, poly) > overflowM) {
      if (hullOutside(pick, fc, sx, sy, rotZ, poly) > overflowM) {
        problems.push('槽位 ' + (si + 1) + '（' + pick.id + '）超出区域且无法拉回，已丢弃');
        continue;
      }
      let lo = 0, hi = 1;
      for (let k = 0; k < BISECT_STEPS; k++) {
        const mid = (lo + hi) / 2;
        if (hullOutside(pick, lerpToCenter(pos, mid), sx, sy, rotZ, poly) <= overflowM) lo = mid;
        else hi = mid;
      }
      pos = lerpToCenter(pos, lo);
    }

    blocks.push({ id: pick.id, x: pos[0], y: pos[1], rotZ, sx, sy, sz });
    blockParts.push(pick);
    const hullT = transformHull(pick.hull, pos, sx, sy, rotZ);
    const r = rotZ * DEG, co = Math.cos(r), si2 = Math.sin(r);
    const Xc = pick.hullCen[0] * sx, Yc = pick.hullCen[1] * sy;
    shapes.push({ hull: hullT, cx: pos[0] + Xc * co - Yc * si2, cy: pos[1] + Xc * si2 + Yc * co });
  }

  // 6) 岩石与碎石：每块都是可辨认的独立障碍——
  //    底面凸包之间按硬净距判定（相交 = 0 直接拒绝），「1.15–1.50 / 1.02–1.60 倍带」只当偏好：
  //    先在偏好带内试，放不下再放宽到「区域内任意位置 + 硬约束」，仍放不下才丢弃 / 降档。
  //    山体块循环在这一段之前，随机数消耗变化不影响山体块落位。
  const rockCfg = inp.rocks && typeof inp.rocks === 'object' ? inp.rocks : {};
  const rockIdx = clamp(Math.trunc(Number(rockCfg.count) || 0), 0, 3);
  const sizeIdx = clamp(Math.trunc(Number(rockCfg.size) || 0), 0, 2);
  const nRock = ROCK_COUNTS[rockIdx];
  const nScree = nRock > 0 ? Math.round(nRock * SCREE_RATIO) : 0;
  const rockIds = ROCK_SIZE_IDS[sizeIdx];
  const rocks = [];
  const scree = [];

  if (nRock > 0 && shapes.length > 0) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const q of poly) {
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    let uMin = Infinity, uMax = -Infinity;
    for (const q of poly) {
      const s = q[0] * frame.u[0] + q[1] * frame.u[1];
      if (s < uMin) uMin = s;
      if (s > uMax) uMax = s;
    }

    // 每件岩石 / 碎石的底面凸包（局部）、重心、外接半径（局部量，只算一次）
    const infoCache = new Map();
    const infoOf = (id) => {
      if (infoCache.has(id)) return infoCache.get(id);
      const part = byId.get(id);
      let info = null;
      if (part) {
        let rad = 0, anchorRad = 0;
        for (const q of part.hull) {
          const r = Math.hypot(q[0] - part.hullCen[0], q[1] - part.hullCen[1]);
          if (r > rad) rad = r;
          const ar = Math.hypot(q[0], q[1]);
          if (ar > anchorRad) anchorRad = ar;
        }
        info = { hull: part.hull, cen: part.hullCen, rad, anchorRad };
      }
      infoCache.set(id, info);
      return info;
    };

    // 候选障碍的世界形状：底面凸包 + 重心 + 外接半径
    const makeShape = (id, info, x, y, rotZ) => {
      const r = rotZ * DEG, co = Math.cos(r), si = Math.sin(r);
      return {
        id, x, y, rotZ,
        hull: transformHull(info.hull, [x, y], 1, 1, rotZ),
        cx: x + info.cen[0] * co - info.cen[1] * si,
        cy: y + info.cen[0] * si + info.cen[1] * co,
        rad: info.rad,
      };
    };

    // 硬净距：包围圆先排除（圆距够即肯定够），再做凸多边形精确净距
    const isClear = (A, B, need) => {
      if (Math.hypot(A.cx - B.cx, A.cy - B.cy) - A.rad - B.rad >= need) return true;
      return hullsClearance(A.hull, B.hull) >= need;
    };

    const canyonHalf = canyon ? canyon.half : 0;
    const passHalf = canyon ? clamp(PASS_STRIP_RATIO * canyon.gap, PASS_STRIP_MIN, PASS_STRIP_MAX) / 2 : 0;
    const passEdge = passHalf + SIDE_MARGIN; // 峡谷：底面凸包顶点必须 ≥ 这个 |v|（可通行带之外）

    const normD = (x, y) => {
      let m = Infinity;
      for (const s of shapes) {
        const d = hullNormDistance(x, y, s);
        if (d < m) m = d;
      }
      return m;
    };
    const rockShapes = [];
    const screeShapes = [];

    // 候选障碍：整块在区域内 + 与山体块 / 已放岩石 / 已放碎石都够净距
    const fits = (sh, needBlock, needRock, needScree) => {
      if (!hullInsidePolygon(sh.hull, poly)) return false;
      for (const b of shapes) if (!isClear(sh, b, needBlock)) return false;
      for (const r of rockShapes) if (!isClear(sh, r, needRock)) return false;
      for (const q of screeShapes) if (!isClear(sh, q, needScree)) return false;
      return true;
    };
    // 峡谷：底面凸包每个顶点都落在可通行带之外
    const outsidePassStrip = (hull) => {
      for (const q of hull) {
        const vv = Math.abs((q[0] - fc[0]) * frame.v[0] + (q[1] - fc[1]) * frame.v[1]);
        if (vv < passEdge) return false;
      }
      return true;
    };
    const sampleAnywhere = () => [minX + rnd() * (maxX - minX), minY + rnd() * (maxY - minY)];
    const sampleCanyon = () => {
      const uu = uMin + rnd() * (uMax - uMin);
      const vv = (rnd() < 0.5 ? -1 : 1) * (passHalf + rnd() * Math.max(0, canyonHalf - passHalf));
      return [fc[0] + frame.u[0] * uu + frame.v[0] * vv, fc[1] + frame.u[1] * uu + frame.v[1] * vv];
    };

    // —— 岩石 ——
    for (let k = 0; k < nRock; k++) {
      const wantId = rockIds[Math.min(k, rockIds.length - 1)];
      let placedSh = null;
      if (canyon) {
        // 峡谷：在可通行带外的侧带里试；放不下按 l → m → s 逐级降档，再放不下就丢
        let from = ROCK_DOWNGRADE.indexOf(wantId);
        if (from < 0) from = ROCK_DOWNGRADE.length - 1;
        for (let di = from; di < ROCK_DOWNGRADE.length && !placedSh; di++) {
          const id = ROCK_DOWNGRADE[di];
          const info = infoOf(id);
          if (!info) continue;
          for (let t = 0; t < ROCK_TRIES_ANY && !placedSh; t++) {
            const pt = sampleCanyon();
            const rotZ = normDeg(frame.ang + (rnd() < 0.5 ? 0 : 180) + (rnd() * 2 - 1) * CANYON_ROCK_ROT_JITTER);
            const sh = makeShape(id, info, pt[0], pt[1], rotZ);
            if (!outsidePassStrip(sh.hull)) continue;
            if (!fits(sh, CLEAR_ROCK_BLOCK, CLEAR_ROCK_ROCK, CLEAR_SCREE)) continue;
            placedSh = sh;
          }
        }
      } else {
        const info = infoOf(wantId);
        if (info) {
          // 先在 1.15–1.50 倍偏好带内试
          for (let t = 0; t < ROCK_TRIES_BAND && !placedSh; t++) {
            const pt = sampleAnywhere();
            const rotZ = rnd() * 360;
            if (!pointInPolygon(pt[0], pt[1], poly)) continue;
            const d = normD(pt[0], pt[1]);
            if (d < ROCK_BAND[0] || d > ROCK_BAND[1]) continue;
            const sh = makeShape(wantId, info, pt[0], pt[1], rotZ);
            if (!fits(sh, CLEAR_ROCK_BLOCK, CLEAR_ROCK_ROCK, CLEAR_SCREE)) continue;
            placedSh = sh;
          }
          // 放宽：区域内任意位置 + 硬约束
          for (let t = 0; t < ROCK_TRIES_ANY && !placedSh; t++) {
            const pt = sampleAnywhere();
            const rotZ = rnd() * 360;
            if (!pointInPolygon(pt[0], pt[1], poly)) continue;
            const sh = makeShape(wantId, info, pt[0], pt[1], rotZ);
            if (!fits(sh, CLEAR_ROCK_BLOCK, CLEAR_ROCK_ROCK, CLEAR_SCREE)) continue;
            placedSh = sh;
          }
        }
      }
      if (placedSh) {
        rockShapes.push(placedSh);
        rocks.push({ id: placedSh.id, x: placedSh.x, y: placedSh.y, rotZ: placedSh.rotZ, sx: 1, sy: 1, sz: 1 });
      }
    }

    // —— 碎石 ——
    for (let k = 0; k < nScree; k++) {
      const id = SCREE_IDS[k % 2];
      const info = infoOf(id);
      if (!info) continue;
      if (!canyon && rockShapes.length === 0) break; // 非峡谷：碎石贴着岩石，没有岩石就不放
      let placedSh = null;
      if (canyon) {
        for (let t = 0; t < ROCK_TRIES_ANY && !placedSh; t++) {
          const pt = sampleCanyon();
          const rotZ = rnd() * 360;
          const sh = makeShape(id, info, pt[0], pt[1], rotZ);
          if (!outsidePassStrip(sh.hull)) continue;
          if (!fits(sh, CLEAR_SCREE, CLEAR_SCREE, CLEAR_SCREE)) continue;
          placedSh = sh;
        }
      } else {
        // 从母岩底面凸包沿随机方向射出，越过凸包边界后再外推（碎石自身外接半径 + 间隙 0.15–2.0 m）
        for (let t = 0; t < ROCK_TRIES_BAND && !placedSh; t++) {
          const parent = rockShapes[Math.min(rockShapes.length - 1, Math.floor(rnd() * rockShapes.length))];
          const ang = rnd() * Math.PI * 2;
          const gap = SCREE_GAP[0] + rnd() * (SCREE_GAP[1] - SCREE_GAP[0]);
          const dx = Math.cos(ang), dy = Math.sin(ang);
          const dist = hullRayExit(parent.hull, parent.cx, parent.cy, dx, dy) + info.anchorRad + gap;
          const x = parent.cx + dx * dist;
          const y = parent.cy + dy * dist;
          const rotZ = rnd() * 360;
          if (!pointInPolygon(x, y, poly)) continue;
          const d = normD(x, y);
          if (d < SCREE_BAND[0] || d > SCREE_BAND[1]) continue;
          const sh = makeShape(id, info, x, y, rotZ);
          if (!fits(sh, CLEAR_SCREE, CLEAR_SCREE, CLEAR_SCREE)) continue;
          placedSh = sh;
        }
        // 放宽：区域内任意位置 + 硬约束
        for (let t = 0; t < ROCK_TRIES_ANY && !placedSh; t++) {
          const pt = sampleAnywhere();
          const rotZ = rnd() * 360;
          if (!pointInPolygon(pt[0], pt[1], poly)) continue;
          const sh = makeShape(id, info, pt[0], pt[1], rotZ);
          if (!fits(sh, CLEAR_SCREE, CLEAR_SCREE, CLEAR_SCREE)) continue;
          placedSh = sh;
        }
      }
      if (placedSh) {
        screeShapes.push(placedSh);
        scree.push({ id: placedSh.id, x: placedSh.x, y: placedSh.y, rotZ: placedSh.rotZ, sx: 1, sy: 1, sz: 1 });
      }
    }
  }
  if (rocks.length < nRock) problems.push((canyon ? '峡谷过窄，' : '') + '岩石只放下 ' + rocks.length + '/' + nRock + ' 块');
  if (scree.length < nScree) problems.push((canyon ? '峡谷过窄，' : '') + '碎石只放下 ' + scree.length + '/' + nScree + ' 块');

  // 7) 拼网格 + 碰撞代理（第二阶段返工口径）
  //    · 无 cuts：走不切路径——视觉 = 部件网格原样拼接（与返工前逐位相同）；代理 = 部件网格 + 各可站面组的 55° 帐篷
  //    · 有 cuts：逐部件 ①盒减法+封口 → ②丢孤岛（不落地的连通分量）→ ③在保留网格上重算可站面组并加帐篷
  //      → ④帐篷按「盒顶已过帐篷底面才按全高切、否则整块留」的规则切 → ⑤丢孤儿帐篷（没有存活可站面射线命中的分量）
  //      → ⑥视觉与代理的部件曲面共用同一份保留网格
  const rockOut = rocks.concat(scree);
  const items = [];
  for (let i = 0; i < blocks.length; i++) items.push({ item: blocks[i], part: blockParts[i] });
  for (const q of rockOut) items.push({ item: q, part: byId.get(q.id) });

  const cutInfo = normalizeCuts(inp.cuts, baseZ);
  for (const msg of cutInfo.problems) problems.push(msg);
  const cutBoxes = cutInfo.boxes;
  const hasCuts = cutBoxes.length > 0;

  const partMeshes = [];
  for (const it of items) {
    const part = it.part;
    if (!part) continue;
    const b = it.item;
    const r = b.rotZ * DEG, co = Math.cos(r), si = Math.sin(r);
    const pv = [];
    for (const q of part.v) {
      const X = q[0] * b.sx, Y = q[1] * b.sy;
      pv.push([b.x + X * co - Y * si, b.y + X * si + Y * co, baseZ + q[2] * b.sz]);
    }
    partMeshes.push({ id: it.item.id, v: pv, t: part.t.map((tri) => [tri[0], tri[1], tri[2]]) });
  }

  const v = [];
  const t = [];
  const cv = [];
  const ct = [];
  const appendMesh = (dstV, dstT, mesh) => {
    const off = dstV.length;
    for (const q of mesh.v) dstV.push([q[0], q[1], q[2]]);
    for (const tri of mesh.t) dstT.push([tri[0] + off, tri[1] + off, tri[2] + off]);
  };

  for (const pm of partMeshes) {
    let vis = pm;
    const tents = [];
    if (!hasCuts) {
      vis = pm;
      for (const g of standableGroups(pm.v, pm.t)) {
        if (g.degenerate) {
          problems.push('部件 ' + pm.id + ' 有可站面无法加顶盖');
          continue;
        }
        tents.push(crownSurface(g));
      }
    } else {
      // ① 逐盒切 + 封口
      const cutPart = cutSurface(pm, cutBoxes, baseZ);
      // ② 丢孤岛
      vis = dropUngrounded(cutPart, baseZ);
      // ③ 在保留网格上重算可站面组 → 每组建 55° 帐篷
      const rays = standableRays(vis);
      for (const g of standableGroups(vis.v, vis.t)) {
        if (g.degenerate) {
          problems.push('部件 ' + pm.id + ' 有可站面无法加顶盖');
          continue;
        }
        const tent = crownSurface(g);
        if (!tent.t.length) continue;
        // ④ 帐篷切法：box.top 是 Infinity（挖穿），或 box.top ≥ 帐篷底面 z0（盒顶已过帐篷底面，该罩内的组面必然全被挖掉）
        //    → 按全高切（盒顶不设半空间，免得半空留一块朝下的封口面）；否则（岩顶还在）这个盒不切帐篷
        const z0 = g.tentZ0;
        const fullBoxes = [];
        for (const b of cutBoxes) {
          if (!Number.isFinite(b.top) || b.top >= z0) fullBoxes.push({ ...b, top: Infinity });
        }
        const cutTent = fullBoxes.length ? cutSurface(tent, fullBoxes, baseZ) : tent;
        // ⑤ 丢孤儿帐篷：只留被存活可站面的向上射线命中的分量
        for (const comp of meshComponents(cutTent)) {
          let hit = false;
          for (const ray of rays) {
            if (upRayHits(cutTent, comp.tris, ray[0], ray[1], ray[2])) {
              hit = true;
              break;
            }
          }
          if (hit) tents.push(subMeshOf(cutTent, comp.tris));
        }
      }
    }
    // ⑥ 拼接：视觉 = 保留的部件网格；代理 = 保留的部件网格 + 保留的帐篷
    appendMesh(v, t, vis);
    appendMesh(cv, ct, vis);
    for (const s of tents) appendMesh(cv, ct, s);
  }

  let aabb = [0, 0, 0, 0, 0, 0];
  let top = baseZ;
  let plan = [];
  if (v.length > 0) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const q of v) {
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
      if (q[2] < minZ) minZ = q[2];
      if (q[2] > maxZ) maxZ = q[2];
    }
    aabb = [minX, maxX, minY, maxY, minZ, maxZ];
    top = maxZ;
    plan = convexHull(v.map((q) => [q[0], q[1]]));
  }

  return {
    blocks,
    rocks: rockOut,
    mesh: { v, t },
    collision: { v: cv, t: ct },
    aabb,
    plan,
    top,
    stats: {
      blocks: blocks.length,
      rocks: rocks.length,
      scree: scree.length,
      verts: v.length,
      tris: t.length,
      collisionVerts: cv.length,
      collisionTris: ct.length,
      cuts: cutBoxes.length,
    },
    problems,
  };
}

export default generateMountain;

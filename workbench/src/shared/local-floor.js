// 局部地面调整的纯几何：选区裁剪、三角化、三轴偏移 / 绕边倾斜后的面片。
//
// 口径（2026-12-26 用户确认）：
//   · 自定义房间 / 自定义平台的整片地面直接按轮廓三角化，不再用窄条去逼近斜边；
//   · 局部调整把矩形选区和地面重叠的部分当一块「披萨」：原地那一块被搬走，选区边界逐点
//     连回原位置，扫出来的所有面自动补成新的地面连接面；
//   · 每块调整都只记四组值：矩形框、合页边、倾角、三轴偏移；合页边跟着选区走。
//
// 这里不读文档、不写文件，node --test 可以直接调用。

import { planBoxCorners, planBoxOf } from './rotation.js';

const EPS = 1e-7;

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function r6(value) {
  const n = Math.round(num(value) * 1e6) / 1e6;
  return n === 0 ? 0 : n;
}

export function polygonSignedArea2(poly) {
  let sum = 0;
  const list = Array.isArray(poly) ? poly : [];
  for (let i = 0; i < list.length; i += 1) {
    const a = list[i];
    const b = list[(i + 1) % list.length];
    sum += num(a[0]) * num(b[1]) - num(b[0]) * num(a[1]);
  }
  return sum / 2;
}

export function cleanPoly2(poly) {
  const out = [];
  for (const p of Array.isArray(poly) ? poly : []) {
    if (!p || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) continue;
    const q = [r6(p[0]), r6(p[1])];
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev[0] - q[0]) <= EPS && Math.abs(prev[1] - q[1]) <= EPS) continue;
    out.push(q);
  }
  while (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) <= EPS && Math.abs(a[1] - b[1]) <= EPS) out.pop();
    else break;
  }
  return out;
}

function ensureCCW(poly) {
  const list = cleanPoly2(poly);
  if (list.length >= 3 && polygonSignedArea2(list) < 0) list.reverse();
  return list;
}

function pointInTriangle2(p, a, b, c) {
  const cross = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  const d1 = cross(a, b, p);
  const d2 = cross(b, c, p);
  const d3 = cross(c, a, p);
  return d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9;
}

/** 耳切三角化：支持凹多边形，返回 [[p0,p1,p2], ...]（逆时针）。 */
export function triangulatePoly2(poly) {
  const pts = ensureCCW(poly);
  if (pts.length < 3) return [];
  if (pts.length === 3) return [[pts[0], pts[1], pts[2]]];
  const ids = pts.map((_, i) => i);
  const out = [];
  let guard = 0;
  while (ids.length > 3 && guard < pts.length * pts.length + 32) {
    guard += 1;
    let cut = -1;
    const n = ids.length;
    for (let k = 0; k < n; k += 1) {
      const ia = ids[(k - 1 + n) % n];
      const ib = ids[k];
      const ic = ids[(k + 1) % n];
      const a = pts[ia];
      const b = pts[ib];
      const c = pts[ic];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-10) continue;
      let blocked = false;
      for (let j = 0; j < n; j += 1) {
        const id = ids[j];
        if (id === ia || id === ib || id === ic) continue;
        if (pointInTriangle2(pts[id], a, b, c)) { blocked = true; break; }
      }
      if (blocked) continue;
      out.push([a, b, c]);
      cut = k;
      break;
    }
    if (cut < 0) break;
    ids.splice(cut, 1);
  }
  if (ids.length === 3) {
    const a = pts[ids[0]];
    const b = pts[ids[1]];
    const c = pts[ids[2]];
    if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 1e-10) out.push([a, b, c]);
  }
  return out;
}

/** 半平面裁剪（axis = 0 / 1；keepGreater = 保留 >= bound 的一边）。 */
export function clipPolyHalf(poly, axis, bound, keepGreater) {
  const src = cleanPoly2(poly);
  if (src.length < 3) return [];
  const inside = (p) => (keepGreater ? p[axis] >= bound - EPS : p[axis] <= bound + EPS);
  const out = [];
  for (let i = 0; i < src.length; i += 1) {
    const a = src[i];
    const b = src[(i + 1) % src.length];
    const ia = inside(a);
    const ib = inside(b);
    if (ia) out.push([a[0], a[1]]);
    if (ia !== ib) {
      const den = b[axis] - a[axis];
      if (Math.abs(den) > 1e-12) {
        const t = (bound - a[axis]) / den;
        const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        q[axis] = bound;
        out.push(q);
      }
    }
  }
  return cleanPoly2(out);
}

/**
 * 把一个多边形按矩形分区：inside = 矩形内部分，outside = 矩形外的互不重叠的凸/一般多边形。
 * 这里四块外围区域是互不重叠的：左、右、中上、中下。
 */
export function clipPolyToRect(poly, rect) {
  const src = cleanPoly2(poly);
  if (src.length < 3) return { inside: [], outside: [] };
  const [x0, x1, y0, y1] = rect;
  const left = clipPolyHalf(src, 0, x0, false);
  const afterLeft = clipPolyHalf(src, 0, x0, true);
  const right = clipPolyHalf(afterLeft, 0, x1, true);
  const band = clipPolyHalf(afterLeft, 0, x1, false);
  const bottom = clipPolyHalf(band, 1, y0, false);
  const afterBottom = clipPolyHalf(band, 1, y0, true);
  const top = clipPolyHalf(afterBottom, 1, y1, true);
  const inside = clipPolyHalf(afterBottom, 1, y1, false);
  const keep = (p) => p.length >= 3 && Math.abs(polygonSignedArea2(p)) > 1e-9;
  return {
    inside: keep(inside) ? inside : [],
    outside: [left, right, bottom, top].filter(keep),
  };
}

/** 矩形选框是不是有效（任意一角宽高 > 0）。 */
export function normalizeRect(raw) {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const vals = raw.map(Number);
  if (!vals.every(Number.isFinite)) return null;
  const rect = [Math.min(vals[0], vals[1]), Math.max(vals[0], vals[1]),
    Math.min(vals[2], vals[3]), Math.max(vals[2], vals[3])].map(r6);
  if (!(rect[1] - rect[0] > 1e-4) || !(rect[3] - rect[2] > 1e-4)) return null;
  return rect;
}

/** 平面凸包（单调链；用于连接面的 2D 外轮廓）。 */
export function convexHull(points) {
  const list = [...new Map((Array.isArray(points) ? points : [])
    .filter((p) => p && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [`${r6(p[0])}|${r6(p[1])}`, [r6(p[0]), r6(p[1])]])).values()]
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  if (list.length <= 2) return list;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of list) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-10) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const p = list[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-10) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** 房间 / 平台的地面轮廓（世界平面坐标、逆时针）。 */
export function floorBasePolygon(tool) {
  if (!tool) return [];
  if (tool.type === 'polyroom' || tool.type === 'polyplatform') {
    return ensureCCW(tool.polygon || []);
  }
  if (tool.type === 'room' || tool.type === 'platform') {
    const box = planBoxOf(tool);
    if (!box) return [];
    return ensureCCW(planBoxCorners(box));
  }
  return [];
}

/** 合页边：w / e / s / n 分别贴矩形左 / 右 / 下 / 上边。正向角度把远离合页的一侧抬起。 */
export function hingeInfo(rect, edge) {
  const [x0, x1, y0, y1] = rect;
  if (edge === 'e') return { dir: [-1, 0], s: (p) => x1 - p[0] };
  if (edge === 's') return { dir: [0, 1], s: (p) => p[1] - y0 };
  if (edge === 'n') return { dir: [0, -1], s: (p) => y1 - p[1] };
  return { dir: [1, 0], s: (p) => p[0] - x0 };
}

/**
 * 局部调整对一点的作用：绕矩形的一条边倾斜，再整体按 XYZ 平移。
 * 这里用「竖向保持竖直」的剪切式倾斜——顶面 = 真正绕边旋转的平板，墙和天花板
 * 则保持「到地面的竖向高度不变」（用户 2026-12-26 拍板）。
 */
export function applyAdjustmentPoint(point, adj, baseZ = 0) {
  const rect = adj.rect;
  const info = hingeInfo(rect, adj.edge);
  const rad = (num(adj.angle) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = info.s(point);
  const h = num(point[2], baseZ) - baseZ;
  const ns = s * cos - h * sin;
  const dz = s * sin + h * cos;
  const dx = info.dir[0] * (ns - s);
  const dy = info.dir[1] * (ns - s);
  const off = Array.isArray(adj.offset) ? adj.offset : [0, 0, 0];
  return [
    r6(point[0] + dx + num(off[0])),
    r6(point[1] + dy + num(off[1])),
    r6(baseZ + dz + num(off[2])),
  ];
}

/**
 * 墙 / 竖直构件用的剪切式变换：顶面的平面位置按同一个绕边倾斜缩进、竖向抬高，
 * 但竖直高度不跟着转（墙从地面到墙顶的可用高度不变，门板仍竖直）。
 */
export function applyAdjustmentShearPoint(point, adj, baseZ = 0) {
  const info = hingeInfo(adj.rect, adj.edge);
  const rad = (num(adj.angle) * Math.PI) / 180;
  const s = info.s(point);
  const ns = s * Math.cos(rad);
  const off = Array.isArray(adj.offset) ? adj.offset : [0, 0, 0];
  return [
    r6(point[0] + info.dir[0] * (ns - s) + num(off[0])),
    r6(point[1] + info.dir[1] * (ns - s) + num(off[1])),
    r6(num(point[2], baseZ) + s * Math.sin(rad) + num(off[2])),
  ];
}

function round3Point(p) {
  return [r3num(p[0]), r3num(p[1]), r3num(p[2])];
}

function r3num(value) {
  const n = Math.round(num(value) * 1000) / 1000;
  return n === 0 ? 0 : n;
}

export function meshAabb(mesh) {
  const v = mesh && Array.isArray(mesh.v) ? mesh.v : [];
  if (!v.length) return [0, 0, 0, 0, 0, 0];
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity;
  let y1 = -Infinity; let z0 = Infinity; let z1 = -Infinity;
  for (const p of v) {
    x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
    y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
    z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
  }
  return [r3num(x0), r3num(x1), r3num(y0), r3num(y1), r3num(z0), r3num(z1)];
}

/** 顶点 + 三角面 → 成品 mesh（去掉退化三角）。 */
export function makeMesh(vertices, triangles) {
  const v = vertices.map(round3Point);
  const t = [];
  for (const tri of triangles) {
    if (!Array.isArray(tri) || tri.length !== 3) continue;
    const a = v[tri[0]]; const b = v[tri[1]]; const c = v[tri[2]];
    if (!a || !b || !c) continue;
    const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2];
    const vx = c[0] - a[0]; const vy = c[1] - a[1]; const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz <= 1e-14) continue;
    t.push([tri[0], tri[1], tri[2]]);
  }
  return { v, t };
}

/**
 * 一个凸多边形（顶面带各自的 z）向下挤板厚 → 有顶面、底面、四周侧面的几何体。
 * points = [[x,y,z], ...]（按逆时针绕向上）。
 */
export function prismMesh(points, thickness) {
  const top = points.map(round3Point);
  if (top.length < 3) return null;
  const ft = Math.max(0.01, num(thickness, 0.4));
  const tris2 = triangulatePoly2(top.map((p) => [p[0], p[1]]));
  const verts = top.map((p) => [p[0], p[1], p[2]]);
  const baseIndex = top.length;
  for (const p of top) verts.push([p[0], p[1], p[2] - ft]);
  const triangles = [];
  for (const tri of tris2) {
    // 按 2D 点找顶点索引（顶面同一 XY 的点不会重复）。
    const find = (q) => top.findIndex((p) => Math.abs(p[0] - q[0]) <= 1e-5 && Math.abs(p[1] - q[1]) <= 1e-5);
    const ia = find(tri[0]); const ib = find(tri[1]); const ic = find(tri[2]);
    if (ia < 0 || ib < 0 || ic < 0) continue;
    triangles.push([ia, ib, ic]);
    triangles.push([baseIndex + ia, baseIndex + ic, baseIndex + ib]);
  }
  // 侧面：把每条顶边和对应的底边连成两个三角。只保留外轮廓，内部三角边不连。
  const edges = collectBoundaryEdges([top.map((p) => [p[0], p[1]])]);
  for (const e of edges) {
    const ia = top.findIndex((p) => Math.abs(p[0] - e.a[0]) <= 1e-5 && Math.abs(p[1] - e.a[1]) <= 1e-5);
    const ib = top.findIndex((p) => Math.abs(p[0] - e.b[0]) <= 1e-5 && Math.abs(p[1] - e.b[1]) <= 1e-5);
    if (ia < 0 || ib < 0) continue;
    triangles.push([ia, baseIndex + ib, ib]);
    triangles.push([ia, baseIndex + ia, baseIndex + ib]);
  }
  return makeMesh(verts, triangles);
}

/**
 * 合并若干凸多边形的边界：出现两次的边（相邻面共用）消掉，只剩一次的就是外轮廓。
 * 返回 [{ a:[x,y], b:[x,y] }]。
 */
export function collectBoundaryEdges(polys) {
  const map = new Map();
  for (const poly of polys || []) {
    const pts = cleanPoly2(poly);
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (Math.abs(a[0] - b[0]) <= 1e-7 && Math.abs(a[1] - b[1]) <= 1e-7) continue;
      const ka = `${r6(a[0])}|${r6(a[1])}`;
      const kb = `${r6(b[0])}|${r6(b[1])}`;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const prev = map.get(key);
      if (prev) prev.count += 1;
      else map.set(key, { a: [r6(a[0]), r6(a[1])], b: [r6(b[0]), r6(b[1])], count: 1 });
    }
  }
  return [...map.values()].filter((e) => e.count % 2 === 1).map((e) => ({ a: e.a, b: e.b }));
}

/** 连接面（原边 a-b → 移后 a'-b'）→ 两个三角；端点没动的退化边自动消失。 */
export function connectorTriangles(a, b, a2, b2) {
  const out = [];
  const push = (p, q, r) => {
    const ux = q[0] - p[0]; const uy = q[1] - p[1]; const uz = q[2] - p[2];
    const vx = r[0] - p[0]; const vy = r[1] - p[1]; const vz = r[2] - p[2];
    const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz <= 1e-12) return;
    // 连接面的三角形统一成「朝上」（竖直面则保持不动）——UE 导出会按左手系统一翻面，
    // 这样斜的连接面在引擎里才能从上面踩到碰撞，而不会因为朝向随机变成背面。
    if (nz < -1e-12) out.push([p, r, q]);
    else out.push([p, q, r]);
  };
  push(a, b, b2);
  push(a, b2, a2);
  return out;
}

/** 由若干三角面拼一个 mesh（连接面用）。 */
export function meshFromTrianglePoints(triPoints) {
  const verts = [];
  const tris = [];
  const keyOf = (p) => `${r6(p[0])}|${r6(p[1])}|${r6(p[2])}`;
  const at = new Map();
  for (const tri of triPoints) {
    const ids = [];
    for (const p of tri) {
      const key = keyOf(p);
      let id = at.get(key);
      if (id == null) { id = verts.length; verts.push(round3Point(p)); at.set(key, id); }
      ids.push(id);
    }
    tris.push(ids);
  }
  return makeMesh(verts, tris);
}

export function isRoomAdjustTool(tool) {
  return Boolean(tool) && ['room', 'polyroom', 'platform', 'polyplatform'].includes(tool.type);
}

export function joinAdjacentRects(a, b) {
  return a[0] <= b[1] + 1e-6 && b[0] <= a[1] + 1e-6 && a[2] <= b[3] + 1e-6 && b[2] <= a[3] + 1e-6;
}

export function rectsOverlap(a, b) {
  return joinAdjacentRects(a, b) && a[0] < b[1] - 1e-6 && b[0] < a[1] - 1e-6
    && a[2] < b[3] - 1e-6 && b[2] < a[3] - 1e-6;
}

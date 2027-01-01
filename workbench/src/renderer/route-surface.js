// 路线 3D 走线用的「可落面」纯函数：把每处平面位置上的平地面 / 楼梯飞行段 / 斜板候选
// 整理出来，再沿路线折线「走」出一串控制点高度。
//
// 用户口径（2026-12-26 再次确认）：3D 路线要像预览图那样**贴地、沿楼梯 / 坡道走**，不穿进地板或悬空；
// 平地面 / 平台 / 桥 / 窄檐照旧贴面；线永远在实体上方（不埋进踏步 / 平台体）。
// 只依赖 obb 的轴与平面判定，不拉整个 leveltools.js；纯函数，可直接被 node --test 调用。
import { obbAxes, pointInObbPlan } from '../shared/obb.js';

/** 平可走面 / 带坡度的板：跟 walkableTopFor / isStandSurface 同一张种类表。 */
const WALKABLE_KINDS = new Set(['floor', 'platform', 'bridge', 'ledge']);

const EPS = 1e-6;
const SLOPE_PITCH = 0.01;
const NEAR_Z = 2.5;
/** 表面交界处两侧高度差小于这个值就不插点（基本是同一高度）。 */
const EDGE_MIN_DROP = 0.01;
/** 同一块斜面内部：段内高度剖面高出弦线超过这个值才补折点（楼梯封顶折点）。 */
const KINK_MIN_DEV = 0.005;

function num(value) {
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

/** obb 结构可用才返回它（坏数据返回 null）。 */
function validObb(obb) {
  if (!obb || typeof obb !== 'object' || Array.isArray(obb)) return null;
  if (!Array.isArray(obb.center) || obb.center.length !== 3) return null;
  if (!Array.isArray(obb.size) || obb.size.length !== 3) return null;
  if (!obb.center.every((v) => num(v) != null)) return null;
  if (!obb.size.every((v) => num(v) != null && Number(v) > 0)) return null;
  if (num(obb.yaw) == null || num(obb.pitch) == null) return null;
  return obb;
}

/** 带坡度的板：顶面（obb 本地 +w 面）在 (x, y) 这一处的高度；点不在顶面范围内返回 null。
 *  与 shared/start-height.js 的 slopedTopZAt 同一口径。 */
function slopedTopZ(obb, x, y) {
  const [u, v, w] = obbAxes(obb);
  const hx = Number(obb.size[0]) / 2;
  const hy = Number(obb.size[1]) / 2;
  const hz = Number(obb.size[2]) / 2;
  if (![hx, hy, hz].every((n) => Number.isFinite(n))) return null;
  // 顶面中心 = 盒心 + 半个高沿法向
  const cx = Number(obb.center[0]) + hz * w[0];
  const cy = Number(obb.center[1]) + hz * w[1];
  const det = u[0] * v[1] - u[1] * v[0];
  if (!(Math.abs(det) > 1e-9)) return null;
  const dx = x - cx;
  const dy = y - cy;
  const a = (dx * v[1] - dy * v[0]) / det;
  const b = (u[0] * dy - u[1] * dx) / det;
  if (Math.abs(a) > hx + EPS || Math.abs(b) > hy + EPS) return null;
  const z = Number(obb.center[2]) + hz * w[2] + a * u[2] + b * v[2];
  return Number.isFinite(z) ? z : null;
}

/** 平可走面的平面范围：有 obb 用 obb 俯视投影，否则用 aabb 矩形（与现有口径一致）。 */
function inFlatPlan(shape, obb, aabb, x, y) {
  if (obb) return pointInObbPlan(obb, x, y);
  return x >= aabb[0] && x <= aabb[1] && y >= aabb[2] && y <= aabb[3];
}

/**
 * 某平面位置上所有「可落面」候选（跨所有层、跨所有区域，不按 areaId / levelIndex 过滤）。
 * @param {Array<object>} shapes 模型里的 shapes
 * @param {number} x
 * @param {number} y
 * @returns {Array<{z:number, levelIndex:number|null, sloped:boolean, zMin:number, zMax:number, kind:string, shapeId:string}>}
 *   按 z 升序、z 相差 < 1e-6 视为同一个去重。
 */
export function routeSurfaceCandidates(shapes, x, y) {
  const px = num(x);
  const py = num(y);
  if (!Array.isArray(shapes) || px == null || py == null) return [];
  const out = [];
  const push = (item) => {
    if (!Number.isFinite(item.z)) return;
    out.push(item);
  };
  for (const shape of shapes) {
    if (!shape || typeof shape !== 'object') continue;
    const kind = String(shape.kind || '');
    const aabb = Array.isArray(shape.aabb) && shape.aabb.length === 6
      ? shape.aabb.map((v) => num(v))
      : null;
    if (!aabb || aabb.some((v) => v == null)) continue;
    const hasObb = shape.obb != null;
    const obb = hasObb ? validObb(shape.obb) : null;
    if (hasObb && !obb) continue; // 带坏 obb 的构件直接跳过
    const levelIndex = Number.isInteger(shape.levelIndex) ? shape.levelIndex : null;
    const shapeId = shape.id == null ? '' : String(shape.id);
    const pitch = obb ? Math.abs(Number(obb.pitch)) : 0;

    // 楼梯飞行段（kind === 'stair'，带 obb）：沿 +u（实测就是从起点 / 低端到终点 / 高端）取
    // 「踏步外角线」——与 view3d 的 stairMesh 同口径：第 i 级踏面顶 = 底 + rise*(i+1)，
    // 外角线 = 底 + rise + t*H（每级台阶的下坡外沿），超过最后一级踏面就封顶在梯顶。 */
    if (kind === 'stair' && obb) {
      const [u, v] = obbAxes(obb);
      const dx = px - Number(obb.center[0]);
      const dy = py - Number(obb.center[1]);
      const a = dx * u[0] + dy * u[1];
      const b = dx * v[0] + dy * v[1];
      const hx = Number(obb.size[0]) / 2;
      const hy = Number(obb.size[1]) / 2;
      if (Math.abs(a) > hx + EPS || Math.abs(b) > hy + EPS) continue;
      const H = aabb[5] - aabb[4];
      const rawSteps = Number(shape.stairSteps);
      const steps = Number.isFinite(rawSteps) && rawSteps > 0
        ? Math.min(200, Math.max(1, Math.round(rawSteps)))
        : Math.min(200, Math.max(2, Math.round(H / 0.45))); // 与 view3d stairMesh 兜底完全一致
      const rise = H / steps;
      const t = Math.max(0, Math.min(1, a / Number(obb.size[0]) + 0.5));
      const z = Math.min(aabb[5], aabb[4] + rise + t * H);
      push({ z, levelIndex, sloped: true, zMin: aabb[4], zMax: aabb[5], kind, shapeId });
      continue;
    }

    // 带坡度的板（可走板类，|pitch| > 0.01）：顶面按 obb 本地 +w 面在该点的高度。
    if (obb && pitch > SLOPE_PITCH) {
      if (!WALKABLE_KINDS.has(kind)) continue; // 墙 / 门窗 / 栏杆 / 圆柱 / 圆锥等不当落点面
      const z = slopedTopZ(obb, px, py);
      if (z == null) continue;
      push({ z, levelIndex, sloped: true, zMin: aabb[4], zMax: aabb[5], kind, shapeId });
      continue;
    }

    // 平可走面：平地面 / 平台 / 桥 / 窄檐（没有 obb 或坡度 ≤ 0.01）。
    if (!WALKABLE_KINDS.has(kind)) continue;
    if (!inFlatPlan(shape, obb, aabb, px, py)) continue;
    const z = aabb[5];
    push({ z, levelIndex, sloped: false, zMin: z, zMax: z, kind, shapeId });
  }
  out.sort((p, q) => p.z - q.z);
  const deduped = [];
  for (const item of out) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(prev.z - item.z) < 1e-6) continue;
    deduped.push(item);
  }
  return deduped;
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

/** 从候选里挑与 target 最接近的；并列取高者。 */
function pickClosest(list, target) {
  let best = null;
  for (const item of list) {
    if (!best) { best = item; continue; }
    const d = Math.abs(item.z - target);
    const bd = Math.abs(best.z - target);
    if (d < bd - 1e-9 || (Math.abs(d - bd) <= 1e-9 && item.z > best.z)) best = item;
  }
  return best;
}

/** 候选身份：换了面就换 key（用于在交界处插点）。 */
function candKey(c) {
  return c.kind + ':' + c.shapeId + ':' + (c.sloped ? 1 : 0);
}

function isSlopedKey(key) {
  return typeof key === 'string' && key.length > 2 && key.slice(-2) === ':1';
}

function samePoint(a, b) {
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
}

/**
 * 沿路线折线「走」出高度：返回控制点（3D 画线用）+ 每个节点的高度。
 * 采样口径与现有 sampleGroundPath 完全一致：节点本身 + 每段按 ≤step 等分内插、
 * 去掉与上一点重合的点、坐标 round2（z 也 round2）。
 *
 * 走线规则：斜面（楼梯 / 坡道）优先且可悬空；平可走面同层照旧取最高面（现有贴面口径），
 * 跨层取离上一高度最近的平可走面；完全没有候选就沿用上一高度（悬空，不跳）。
 * 后处理只在「两个控制点之间」插点（不改已有采样点高度、不改 nodeZ）：
 *   1) 面身份变了 → 二分找到切换位置，插一个高度 = 两侧较高者的点（上 / 下平台、落差）；
 *   2) 同一块斜面内部高度剖面有折点（楼梯封顶）而折线会切进实体时 → 补出折点。
 *
 * @param {Array<[number, number]>} points 路线节点平面坐标
 * @param {(x:number, y:number) => Array<object>} candidatesAt 平面位置的可落面候选
 * @param {(x:number, y:number) => {z:number, levelIndex:number|null}} startAt 起点高度（现有口径）
 * @param {number} [step]
 * @returns {{control: Array<[number, number, number]>, nodeZ: number[]}}
 */
export function walkSurfacePath(points, candidatesAt, startAt, step = 1.2) {
  const pts = Array.isArray(points)
    ? points
      .filter((point) => Array.isArray(point) && point.length >= 2
        && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
      .map((point) => [Number(point[0]), Number(point[1])])
    : [];
  const candAt = typeof candidatesAt === 'function' ? candidatesAt : () => [];
  const startFn = typeof startAt === 'function' ? startAt : null;
  const stride = Number(step) > 0 ? Number(step) : 1.2;
  const nodeZ = [];

  const readCandidates = (x, y) => {
    const raw = candAt(x, y);
    if (!Array.isArray(raw)) return [];
    const list = [];
    for (const c of raw) {
      if (!c || !Number.isFinite(Number(c.z))) continue;
      list.push({
        z: Number(c.z),
        levelIndex: c.levelIndex === undefined || c.levelIndex === null ? null : Number(c.levelIndex),
        sloped: Boolean(c.sloped),
        zMin: Number.isFinite(Number(c.zMin)) ? Number(c.zMin) : Number(c.z),
        zMax: Number.isFinite(Number(c.zMax)) ? Number(c.zMax) : Number(c.z),
        kind: c.kind == null ? '' : String(c.kind),
        shapeId: c.shapeId == null ? '' : String(c.shapeId),
      });
    }
    return list;
  };

  /** 选面（纯函数）：返回 { z, level, key }；state = { prevZ, curLevel, hasPrev }。 */
  const chooseAt = (x, y, state) => {
    const cands = readCandidates(x, y);
    const sloped = cands.filter((c) => c.sloped);
    const flat = cands.filter((c) => !c.sloped);

    // 1. 第一个采样点：起点高度；该点就在斜面里（高度落在斜面上下沿内）就取斜面高度、层待定。
    if (!state.hasPrev) {
      let z = 0;
      let level = null;
      if (startFn) {
        const s = startFn(x, y);
        if (s && Number.isFinite(Number(s.z))) {
          z = Number(s.z);
          level = s.levelIndex === undefined || s.levelIndex === null ? null : Number(s.levelIndex);
        }
      }
      const inside = sloped.find((c) => c.zMin - 0.05 <= z && z <= c.zMax + 0.05);
      if (inside) return { z: inside.z, level: null, key: candKey(inside) };
      return { z, level, key: 'start' };
    }

    // 2a. 斜面优先：够得着（|c.z − prevZ| ≤ 2.5）的取与 prevZ 最接近的（并列取高者），层待定。
    const reachable = sloped.filter((c) => Math.abs(c.z - state.prevZ) <= NEAR_Z);
    if (reachable.length) {
      const pick = pickClosest(reachable, state.prevZ);
      return { z: pick.z, level: null, key: candKey(pick) };
    }

    // 2b. 同层平可走面：保持现有贴面口径，同层取最高的面。
    const same = flat.filter((c) => c.levelIndex === state.curLevel);
    if (same.length) {
      let pick = same[0];
      for (const c of same) if (c.z > pick.z) pick = c;
      return { z: pick.z, level: state.curLevel, key: candKey(pick) };
    }

    // 2c. 跨层落地 / 落差：取与 prevZ 最接近的平可走面（并列取高者），层号跟过去。
    if (flat.length) {
      const pick = pickClosest(flat, state.prevZ);
      return { z: pick.z, level: pick.levelIndex, key: candKey(pick) };
    }

    // 2d. 完全没有候选：沿用上一高度（悬空，不跳），层号不变。
    return { z: state.prevZ, level: state.curLevel, key: 'none' };
  };

  const control = [];
  const keys = [];
  const states = [];
  let prevZ = 0;
  let curLevel = null;
  let hasPrev = false;

  const push = (x, y, nodeIndex = -1) => {
    const prev = control[control.length - 1];
    if (prev && Math.abs(prev[0] - x) < 1e-6 && Math.abs(prev[1] - y) < 1e-6) {
      if (nodeIndex >= 0) nodeZ[nodeIndex] = prev[2];
      return;
    }
    const res = chooseAt(x, y, { prevZ, curLevel, hasPrev });
    let z = Number(res.z);
    if (!Number.isFinite(z)) z = hasPrev ? prevZ : 0;
    z = round2(z);
    const level = res.level === undefined || res.level === null ? null : res.level;
    prevZ = z;
    curLevel = level;
    hasPrev = true;
    control.push([round2(x), round2(y), z]);
    keys.push(res.key);
    states.push({ prevZ: z, curLevel: level, hasPrev: true });
    if (nodeIndex >= 0) nodeZ[nodeIndex] = z;
  };

  if (!pts.length) return { control, nodeZ };
  push(pts[0][0], pts[0][1], 0);
  for (let i = 1; i < pts.length; i += 1) {
    const ax = pts[i - 1][0];
    const ay = pts[i - 1][1];
    const bx = pts[i][0];
    const by = pts[i][1];
    const len = Math.hypot(bx - ax, by - ay);
    const parts = Math.max(1, Math.ceil(len / stride));
    for (let k = 1; k <= parts; k += 1) {
      const t = k / parts;
      push(ax + (bx - ax) * t, ay + (by - ay) * t, k === parts ? i : -1);
    }
  }

  // ---------- 后处理：只在相邻控制点之间插点（不改已有采样点高度、不改 nodeZ） ----------

  /** 某个候选身份在 (x, y) 处的高度；不在范围内返回 null。 */
  const surfaceZAt = (x, y, key) => {
    const cands = readCandidates(x, y);
    const hit = cands.find((c) => candKey(c) === key);
    return hit ? hit.z : null;
  };

  /** 同一块斜面的段内高度剖面高出弦线时，把折点补出来（楼梯封顶处；线性斜板 dev ≈ 0 不插点）。 */
  const refineSloped = (a, b, key, t0, t1, depth = 0) => {
    if (depth > 4 || !(t1 - t0 > 1e-7)) return [];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const sampleAt = (t) => {
      const z = surfaceZAt(a[0] + dx * t, a[1] + dy * t, key);
      if (z == null) return null;
      return { z, dev: z - (a[2] + t * (b[2] - a[2])) };
    };
    let bestT = null;
    let best = null;
    const N = 32;
    for (let k = 0; k <= N; k += 1) {
      const t = t0 + (t1 - t0) * (k / N);
      const hit = sampleAt(t);
      if (hit && (!best || hit.dev > best.dev)) { best = hit; bestT = t; }
    }
    if (!best || best.dev <= KINK_MIN_DEV) return [];
    // 峰值附近三分细化
    let lo = Math.max(t0, bestT - (t1 - t0) / N);
    let hi = Math.min(t1, bestT + (t1 - t0) / N);
    const devAt = (t) => {
      const hit = sampleAt(t);
      return hit ? hit.dev : -Infinity;
    };
    for (let k = 0; k < 30; k += 1) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (devAt(m1) < devAt(m2)) lo = m1; else hi = m2;
    }
    const tPeak = (lo + hi) / 2;
    const peak = sampleAt(tPeak);
    if (!peak || peak.dev <= KINK_MIN_DEV) return [];
    if (tPeak - t0 < 1e-6 || t1 - tPeak < 1e-6) return [];
    const px = a[0] + dx * tPeak;
    const py = a[1] + dy * tPeak;
    const p = [round2(px), round2(py), round2(peak.z)];
    if (samePoint(p, a) || samePoint(p, b)) return [];
    return [
      ...refineSloped(a, p, key, t0, tPeak, depth + 1),
      p,
      ...refineSloped(p, b, key, tPeak, t1, depth + 1),
    ];
  };

  const merged = [];
  for (let i = 0; i < control.length; i += 1) {
    const a = control[i];
    merged.push(a);
    if (i >= control.length - 1) continue;
    const b = control[i + 1];
    const state = states[i];
    const keyA = keys[i];
    const keyB = keys[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-9)) continue;

    const between = [];
    let splitT = null;

    if (keyA !== keyB) {
      const keyAt = (t) => chooseAt(a[0] + dx * t, a[1] + dy * t, state).key;
      if (keyAt(0) === keyB) {
        splitT = 0;
      } else {
        let lo = 0;
        let hi = 1;
        for (let k = 0; k < 20; k += 1) {
          const mid = (lo + hi) / 2;
          if (keyAt(mid) === keyB) hi = mid; else lo = mid;
        }
        splitT = (lo + hi) / 2;
        const px = a[0] + dx * splitT;
        const py = a[1] + dy * splitT;
        const ux = dx / len;
        const uy = dy / len;
        const eps = 0.001;
        const zA = Number(chooseAt(px - ux * eps, py - uy * eps, state).z);
        const zB = Number(chooseAt(px + ux * eps, py + uy * eps, state).z);
        if (Number.isFinite(zA) && Number.isFinite(zB) && Math.abs(zA - zB) >= EDGE_MIN_DROP) {
          const ix = round2(px);
          const iy = round2(py);
          const iz = round2(Math.max(zA, zB));
          const p = [ix, iy, iz];
          if (!samePoint(p, a) && !samePoint(p, b)) between.push({ t: splitT, p });
        }
      }
    }

    // 同一块斜面的高度剖面折点（楼梯封顶）：只在斜面自己存在的区间里找。
    const leftSloped = isSlopedKey(keyA);
    const rightSloped = isSlopedKey(keyB);
    const paramOf = (p) => (Math.abs(dx) >= Math.abs(dy)
      ? (dx === 0 ? 0 : (p[0] - a[0]) / dx)
      : (dy === 0 ? 0 : (p[1] - a[1]) / dy));
    if (leftSloped) {
      const t0 = 0;
      const t1 = splitT == null ? 1 : splitT;
      for (const p of refineSloped(a, b, keyA, t0, t1)) {
        if (!samePoint(p, a) && !samePoint(p, b)) between.push({ t: paramOf(p), p });
      }
    }
    if (rightSloped && splitT != null) {
      for (const p of refineSloped(a, b, keyB, splitT, 1)) {
        if (!samePoint(p, a) && !samePoint(p, b)) between.push({ t: paramOf(p), p });
      }
    }

    between.sort((u, v) => u.t - v.t);
    for (const item of between) {
      const last = merged[merged.length - 1];
      if (samePoint(item.p, last) || samePoint(item.p, b)) continue;
      merged.push(item.p);
    }
  }
  return { control: merged, nodeZ };
}

/**
 * 网状路线的一条线段（两节点之间的直线平面投影）在 3D 里要贴着的折线。
 * 平面投影仍是两节点之间的直线；只在高度方向沿可走面采样（平地面 / 平台 / 桥 / 窄檐 / 楼梯 / 坡道），
 * 所以看起来是贴着地面、沿楼梯上去，而不是两点间一根穿进地面的直斜线。
 * 返回设计坐标 [[x,y,z], ...]（至少两个点，端点用节点自己的高度）。
 */
export function routeEdgeSurfacePath(a, b, shapes, step = 1.0) {
  const ax = Number(a && a.x);
  const ay = Number(a && a.y);
  const az = Number(a && a.z);
  const bx = Number(b && b.x);
  const by = Number(b && b.y);
  if (![ax, ay, az, bx, by].every(Number.isFinite)) return [];
  const pts = [[ax, ay], [bx, by]];
  const candidatesAt = (x, y) => routeSurfaceCandidates(shapes, x, y);
  let level = null;
  let best = Infinity;
  for (const c of candidatesAt(ax, ay)) {
    if (c.sloped) continue;
    const d = Math.abs(Number(c.z) - az);
    if (d <= 0.05 && d < best && c.levelIndex !== null) { best = d; level = c.levelIndex; }
  }
  const startAt = () => ({ z: az, levelIndex: level });
  const res = walkSurfacePath(pts, candidatesAt, startAt, step);
  const out = res.control.map((p) => [Number(p[0]), Number(p[1]), Number(p[2])]);
  if (!out.length) return [];
  // 端点的 z 以节点当时落好的高度为准；中间点仍由贴地采样决定。
  out[0][2] = az;
  if (out.length === 1) {
    if (Math.abs(bx - ax) < 1e-6 && Math.abs(by - ay) < 1e-6) {
      out.push([bx, by, Number(b && b.z)]);
    }
  } else {
    out[out.length - 1][2] = Number.isFinite(Number(b && b.z)) ? Number(b.z) : out[out.length - 1][2];
  }
  return out;
}

/**
 * 沿控制折线按最近线段线性插值出 (x, y) 处的高度（不做任何平滑）。
 * @param {Array<[number, number, number]>} control
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function pathHeightAt(control, x, y) {
  const pts = (Array.isArray(control) ? control : [])
    .filter((p) => Array.isArray(p) && p.length >= 3
      && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])) && Number.isFinite(Number(p[2])))
    .map((p) => [Number(p[0]), Number(p[1]), Number(p[2])]);
  if (!pts.length) return 0;
  if (pts.length === 1) return pts[0][2];
  const px = Number(x);
  const py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return pts[0][2];
  let bestDist = Infinity;
  let bestZ = pts[0][2];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    let t = len2 > 1e-12 ? ((px - a[0]) * dx + (py - a[1]) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = a[0] + dx * t;
    const qy = a[1] + dy * t;
    const dist = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (dist < bestDist - 1e-12) {
      bestDist = dist;
      bestZ = a[2] + t * (b[2] - a[2]);
    }
  }
  return Number.isFinite(bestZ) ? bestZ : 0;
}

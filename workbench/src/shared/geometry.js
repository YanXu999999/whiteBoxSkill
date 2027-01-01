// 纯几何工具：AABB、点到线段距离、吸附。2D 与 3D 共用，不依赖 DOM。

export function aabbValid(aabb) {
  if (!Array.isArray(aabb) || aabb.length !== 6) return false;
  for (const v of aabb) if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  return aabb[0] < aabb[1] && aabb[2] < aabb[3] && aabb[4] < aabb[5];
}

export function aabbCenter(aabb) {
  return [(aabb[0] + aabb[1]) / 2, (aabb[2] + aabb[3]) / 2, (aabb[4] + aabb[5]) / 2];
}

export function aabbSize(aabb) {
  return [aabb[1] - aabb[0], aabb[3] - aabb[2], aabb[5] - aabb[4]];
}

export function footprintArea(aabb) {
  return (aabb[1] - aabb[0]) * (aabb[3] - aabb[2]);
}

export function pointInAabb(p, aabb) {
  return p[0] >= aabb[0] && p[0] <= aabb[1]
    && p[1] >= aabb[2] && p[1] <= aabb[3]
    && p[2] >= aabb[4] && p[2] <= aabb[5];
}

export function unionAabb(list) {
  if (!list.length) return null;
  const out = [...list[0]];
  for (const a of list.slice(1)) {
    out[0] = Math.min(out[0], a[0]); out[1] = Math.max(out[1], a[1]);
    out[2] = Math.min(out[2], a[2]); out[3] = Math.max(out[3], a[3]);
    out[4] = Math.min(out[4], a[4]); out[5] = Math.max(out[5], a[5]);
  }
  return out;
}

export function snap(value, step) {
  if (!step || step <= 0) return value;
  return roundTo(Math.round(value / step) * step, 6);
}

export function roundTo(value, digits = 3) {
  const f = 10 ** digits;
  const v = Math.round(value * f) / f;
  return Object.is(v, -0) ? 0 : v;
}

/** 点到线段距离（2D）。 */
export function pointSegmentDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

/** 把 AABB 的某条边拖到 newCoord（axis: 0..5），保持合法性。 */
export function withEdge(aabb, axis, newCoord) {
  const out = aabb.slice();
  out[axis] = newCoord;
  const lo = axis % 2 === 0 ? axis : axis - 1;
  const hi = axis % 2 === 0 ? axis + 1 : axis;
  if (out[lo] > out[hi]) {
    const t = out[lo]; out[lo] = out[hi]; out[hi] = t;
  }
  if (out[hi] - out[lo] < 0.02) out[hi] = out[lo] + 0.02;
  return out;
}

/** 平移 AABB（三个轴各自偏移）。 */
export function translateAabb(aabb, d) {
  return [
    aabb[0] + d[0], aabb[1] + d[0],
    aabb[2] + d[1], aabb[3] + d[1],
    aabb[4] + d[2], aabb[5] + d[2],
  ];
}

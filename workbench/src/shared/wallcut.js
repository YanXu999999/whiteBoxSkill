// 通道通行带切墙：把「其它通道的净宽通行带」当成墙的开口（openings），
// 交给 wallParts 统一切段——与门洞并列，由 mergedOpenings 合并。
//
// 口径（2026-12，用户拍板）：
//   - 只认净宽：带 = 中心线两侧各 width / 2（不含通道自己的墙厚）；
//   - z 区间重叠才切：墙 [origin.z, origin.z + height] vs 带 [z0, z1]；
//   - 断到底不留过梁：opening.top = 墙高，wallParts 只在 top < 墙高 − 0.02 时补 head；
//   - 通道自己的墙不被自己的带切：由调用方按 tool.id 排除。
//
// 纯函数：不依赖 DOM / Electron / leveltools，可直接被 node --test 调用。

import { frameFromBox, frameIsAxisAligned, framePoint } from './sideframe.js';
import { planBoxCorners, planBoxOf } from './rotation.js';

export const CUT_EPS = 1e-4;

/** req2 §9.3.4：通道端点区深度（墙厚上限 0.6 m，端面到墙中心的 cut 不会超过它）。 */
export const END_ZONE = 0.6;

/** 顶点去重容差（纯几何，与 CUT_EPS 的「面积 / 判定」口径分开）。 */
const DUP_EPS = 1e-9;

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

/** 路径点 z：缺省回落到 tool.z（与 corridorSegments 的上层口径一致）。 */
function pointZ(tool, point) {
  const z = Number(point && point[2]);
  if (Number.isFinite(z)) return z;
  return num(tool && tool.z);
}

/** 通道第 seg 段的净宽通行带：俯视矩形 poly（4 个 [x, y]）+ z 区间。 */
export function corridorBand(tool, seg) {
  const half = Math.max(0, num(tool && tool.width) / 2);
  const yaw = num(seg && seg.yaw) * (Math.PI / 180);
  // 水平方向 e = (cos yaw, sin yaw)，横向 v = (−sin yaw, cos yaw)：坡度不影响俯视带。
  const vx = -Math.sin(yaw);
  const vy = Math.cos(yaw);
  const ax = num(seg && seg.a && seg.a[0]);
  const ay = num(seg && seg.a && seg.a[1]);
  const bx = num(seg && seg.b && seg.b[0]);
  const by = num(seg && seg.b && seg.b[1]);
  const a = [ax, ay];
  const b = [bx, by];
  const poly = [
    [a[0] + vx * half, a[1] + vy * half],
    [b[0] + vx * half, b[1] + vy * half],
    [b[0] - vx * half, b[1] - vy * half],
    [a[0] - vx * half, a[1] - vy * half],
  ];
  const zA = pointZ(tool, seg && seg.a);
  const zB = pointZ(tool, seg && seg.b);
  return {
    index: num(seg && seg.index),
    toolId: (tool && tool.id) || '',
    poly,
    z0: Math.min(zA, zB),
    z1: Math.max(zA, zB) + num(tool && tool.wallHeight),
  };
}

/** 通道全部段的通行带（与 corridorSegments 同口径：只取水平分量，0 长段跳过）。 */
export function corridorBands(tool) {
  const path = tool && Array.isArray(tool.path) ? tool.path : [];
  const bands = [];
  const segs = [];
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1];
    const b = path[i];
    const dx = num(b[0]) - num(a[0]);
    const dy = num(b[1]) - num(a[1]);
    const length = Math.hypot(dx, dy);
    if (length < 1e-9) continue;
    const seg = {
      index: i - 1,
      a,
      b,
      yaw: Math.atan2(dy, dx) * (180 / Math.PI),
    };
    // req2 §9.3.4：每条带带 endZones 占位，循环结束后只给首段 start、末段 end。
    const band = corridorBand(tool, seg);
    band.endZones = { start: null, end: null };
    bands.push(band);
    segs.push(seg);
  }
  if (bands.length) {
    // 首段入口区；末段出口区（单段通道的同一带两者都非 null）。
    bands[0].endZones.start = endZonePoly(tool, segs[0].a, segs[0].b, 'start');
    const last = bands.length - 1;
    bands[last].endZones.end = endZonePoly(tool, segs[last].a, segs[last].b, 'end');
  }
  return bands;
}

/**
 * req2 §9.3.4：端点区矩形——沿该段方向从端点起 0…END_ZONE，横向 ±净宽/2。
 * which = 'start' 取 seg.a 向 b 方向；'end' 取 seg.b 向 a 方向（都朝段内）。
 */
function endZonePoly(tool, a, b, which) {
  const half = Math.max(0, num(tool && tool.width) / 2);
  const dx = num(b && b[0]) - num(a && a[0]);
  const dy = num(b && b[1]) - num(a && a[1]);
  const length = Math.hypot(dx, dy);
  if (!(length > 1e-9)) return null;
  const ex = dx / length;
  const ey = dy / length;
  const vx = -ey;
  const vy = ex;
  const at = which === 'start' ? a : b;
  const dir = which === 'start' ? 1 : -1;
  const px = num(at && at[0]);
  const py = num(at && at[1]);
  const qx = px + ex * END_ZONE * dir;
  const qy = py + ey * END_ZONE * dir;
  return [
    [px + vx * half, py + vy * half],
    [qx + vx * half, qy + vy * half],
    [qx - vx * half, qy - vy * half],
    [px - vx * half, py - vy * half],
  ];
}

function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function dedupePoints(points) {
  const out = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev[0] - p[0]) <= DUP_EPS && Math.abs(prev[1] - p[1]) <= DUP_EPS) continue;
    out.push(p);
  }
  while (out.length > 2) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) <= DUP_EPS && Math.abs(a[1] - b[1]) <= DUP_EPS) out.pop();
    else break;
  }
  return out;
}

/** 线段 pq 与直线 c1c2 求交（Sutherland–Hodgman 的边交点）。 */
function lineCut(p, q, c1, c2) {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const ex = c2[0] - c1[0];
  const ey = c2[1] - c1[1];
  const denom = dx * ey - dy * ex;
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-12) {
    return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  }
  const t = ((c1[0] - p[0]) * ey - (c1[1] - p[1]) * ex) / denom;
  return [p[0] + dx * t, p[1] + dy * t];
}

/** Sutherland–Hodgman：凸裁剪窗口 clip 裁剪 subject，返回交多边形顶点。 */
function clipConvexPolygon(subject, clip, eps) {
  const sign = polygonArea(clip) >= 0 ? 1 : -1;
  const inside = (c1, c2, p) => {
    const cross = (c2[0] - c1[0]) * (p[1] - c1[1]) - (c2[1] - c1[1]) * (p[0] - c1[0]);
    return sign * cross >= -eps;
  };
  let output = dedupePoints(subject);
  for (let i = 0; i < clip.length; i += 1) {
    if (output.length < 3) break;
    const c1 = clip[i];
    const c2 = clip[(i + 1) % clip.length];
    const input = output;
    output = [];
    for (let j = 0; j < input.length; j += 1) {
      const cur = input[j];
      const prev = input[(j + input.length - 1) % input.length];
      const curIn = inside(c1, c2, cur);
      const prevIn = inside(c1, c2, prev);
      if (curIn) {
        if (!prevIn) output.push(lineCut(prev, cur, c1, c2));
        output.push(cur);
      } else if (prevIn) {
        output.push(lineCut(prev, cur, c1, c2));
      }
    }
    output = dedupePoints(output);
  }
  return output;
}

/** 一条墙（frame）被一个带切掉的沿 u 区间；不相交 / 交面积极小 / z 不重叠 → null。 */
export function bandCutInterval(frame, band, eps = CUT_EPS) {
  if (!frame || !band || !Array.isArray(band.poly) || band.poly.length < 3) return null;
  const wallZ0 = num(frame.origin[2]);
  const wallZ1 = wallZ0 + num(frame.height);
  const bandZ0 = num(band.z0);
  const bandZ1 = num(band.z1);
  if (!(bandZ0 < wallZ1 - eps && wallZ0 < bandZ1 - eps)) return null;
  const length = num(frame.length);
  const half = num(frame.thickness) / 2;
  if (!(length > 0) || !(half > 0)) return null;
  // 墙的俯视矩形：沿 u 0..length、横向 ±thickness/2（只用 x / y）。
  const rect = [
    framePoint(frame, 0, -half, 0),
    framePoint(frame, length, -half, 0),
    framePoint(frame, length, half, 0),
    framePoint(frame, 0, half, 0),
  ].map((p) => [p[0], p[1]]);
  const inter = clipConvexPolygon(rect, band.poly, eps);
  if (inter.length < 3) return null;
  if (Math.abs(polygonArea(inter)) <= eps) return null;
  // 投影到 u 的水平分量：除以 |u_xy|² 才是沿途弧长（斜墙的 u 带坡度，|u_xy| < 1）。
  const ux = num(frame.u[0]);
  const uy = num(frame.u[1]);
  const len2 = ux * ux + uy * uy;
  if (len2 <= 1e-12) return null;
  const ox = num(frame.origin[0]);
  const oy = num(frame.origin[1]);
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of inter) {
    const along = ((p[0] - ox) * ux + (p[1] - oy) * uy) / len2;
    if (along < lo) lo = along;
    if (along > hi) hi = along;
  }
  const a = clamp(lo, 0, length);
  const b = clamp(hi, 0, length);
  if (b - a <= 0.02) return null;
  // req2 §9.3.4：额外给出裁剪后的多边形顶点（a / b 语义与数值不变）。
  return { a, b, inter };
}

/** req2 §9.3.4：裁剪多边形是否落在该带的端点区（面积判定，不做中心点近似）。 */
function hitsEndZone(band, inter, eps) {
  const zones = band && band.endZones;
  if (!zones || !Array.isArray(inter) || inter.length < 3) return false;
  for (const zone of [zones.start, zones.end]) {
    if (!Array.isArray(zone) || zone.length < 3) continue;
    const clipped = clipConvexPolygon(zone, inter, eps);
    if (clipped.length >= 3 && Math.abs(polygonArea(clipped)) > eps) return true;
  }
  return false;
}

/** 门窗开口的沿 u 区间：优先 a / b（弧长），兼容直接传 door 工具（center + width）。 */
function spanOfOpening(item, frame, side) {
  if (!item) return null;
  const a = Number(item.a);
  const b = Number(item.b);
  if (Number.isFinite(a) && Number.isFinite(b)) return [Math.min(a, b), Math.max(a, b)];
  const center = item.center;
  const width = Number(item.width);
  if (!Array.isArray(center) || !(width > 0) || !frame) return null;
  if (item.axis && side && side.axis && item.axis !== side.axis) return null;
  const ux = num(frame.u[0]);
  const uy = num(frame.u[1]);
  const len2 = ux * ux + uy * uy;
  if (!(len2 > 1e-12)) return null;
  const along = ((num(center[0]) - num(frame.origin[0])) * ux
    + (num(center[1]) - num(frame.origin[1])) * uy) / len2;
  return [along - width / 2, along + width / 2];
}

/** cut 与同一 side 上某条门窗开口沿墙区间重叠 > 0.02 m。 */
function doorOverlapsCut(cut, doors, frame, side) {
  for (const door of doors) {
    const span = spanOfOpening(door, frame, side);
    if (!span) continue;
    const lo = Math.max(cut.a, span[0]);
    const hi = Math.min(cut.b, span[1]);
    if (hi - lo > 0.02) return true;
  }
  return false;
}

/**
 * 一条 side 被一组带切出的 openings（可直接并入 wallParts 的 openings）。
 * options.doors：同一 side 上已有的门窗开口，req2 端点段遇门时让位（不切）。
 * options.endZone：> 0 才启用端点让位（端点区深度由 corridorBands 用 END_ZONE 生成）。
 */
export function corridorOpenings(side, bands, options = {}) {
  if (!side || !Array.isArray(bands) || !bands.length) return [];
  // 兼容旧调用把第三个参数当 eps（数字）传的写法。
  const opts = options && typeof options === 'object' ? options : { eps: options };
  const eps = Number.isFinite(Number(opts.eps)) ? Number(opts.eps) : CUT_EPS;
  const doors = Array.isArray(opts.doors) ? opts.doors : [];
  const endZone = Number.isFinite(Number(opts.endZone)) ? Number(opts.endZone) : END_ZONE;
  const frame = side.frame || frameFromBox(side.box, side.axis);
  if (!frame) return [];
  const height = num(frame.height);
  const axisAligned = frameIsAxisAligned(frame);
  const axisIndex = side.axis === 'x' ? 0 : 1;
  const hasBox = Array.isArray(side.box) && side.box.length === 6;
  const spanStart = hasBox ? side.box[axisIndex === 0 ? 0 : 2] : 0;
  const spanEnd = hasBox ? side.box[axisIndex === 0 ? 1 : 3] : 0;
  const openings = [];
  for (const band of bands) {
    const cut = bandCutInterval(frame, band, eps);
    if (!cut) continue;
    // req2 §9.3.4：端点区（入口 / 出口段）与门重叠 → 让位给门，本条 cut 丢弃。
    if (endZone > 0 && doors.length && hitsEndZone(band, cut.inter, eps)
      && doorOverlapsCut(cut, doors, frame, side)) continue;
    let aWorld = 0;
    let bWorld = 0;
    if (axisAligned && hasBox) {
      // 世界坐标直接由 frame 推（通道段墙可能朝 −x / −y，用 box[0] + a 会镜像）。
      const w0 = framePoint(frame, cut.a, 0, 0)[axisIndex];
      const w1 = framePoint(frame, cut.b, 0, 0)[axisIndex];
      aWorld = clamp(Math.min(w0, w1), spanStart, spanEnd);
      bWorld = clamp(Math.max(w0, w1), spanStart, spanEnd);
    }
    openings.push({
      doorId: 'corridor:' + band.toolId + ':' + band.index,
      a: cut.a,
      b: cut.b,
      bottom: 0,
      // 断到底不留过梁：top = 墙高，wallParts 只有 top < 墙高 − 0.02 才补 head。
      top: height,
      width: cut.b - cut.a,
      height,
      aWorld,
      bWorld,
    });
  }
  return openings;
}

/**
 * req1 §9.3.4：房间互切带——room 取 footprint 四角，polyroom 取 polygon（深拷贝）。
 * 只服务「切房间自己的墙」，墙由调用方按 type 分派。
 */
export function roomBands(tool) {
  if (!tool) return [];
  const z0 = num(tool.z);
  const z1 = z0 + num(tool.wallHeight);
  let poly = null;
  if (tool.type === 'room') {
    // 转过角度的房间：足迹是斜的矩形，用自身盒子的四个角（互切带跟着斜）。
    const planBox = planBoxOf(tool);
    if (planBox && Math.abs(planBox.yaw) > 1e-9) {
      poly = planBoxCorners(planBox);
    } else {
      const f = tool.footprint;
      if (!Array.isArray(f) || f.length < 4) return [];
      const x0 = num(f[0]);
      const x1 = num(f[1]);
      const y0 = num(f[2]);
      const y1 = num(f[3]);
      poly = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    }
  } else if (tool.type === 'polyroom') {
    const src = tool.polygon;
    if (!Array.isArray(src) || src.length < 3) return [];
    // 原样深拷贝（不改调用方的 polygon，也不把它当可变引用带进带里）。
    poly = src
      .filter((p) => Array.isArray(p) && p.length >= 2)
      .map((p) => [p[0], p[1]]);
    if (poly.length < 3) return [];
  } else {
    return [];
  }
  return [{ index: 0, toolId: tool.id || '', poly, z0, z1 }];
}

/**
 * req1 §9.3.4：其它 room / polyroom 的互切带（排除自己）。
 * tools 由调用方传 toolsOf(doc)；本模块不 import leveltools，避免循环依赖。
 */
export function roomCutBands(tools, selfToolId) {
  const bands = [];
  for (const tool of Array.isArray(tools) ? tools : []) {
    if (!tool) continue;
    if (tool.type !== 'room' && tool.type !== 'polyroom') continue;
    if (tool.id === selfToolId) continue;
    bands.push(...roomBands(tool));
  }
  return bands;
}

/**
 * req1 §9.3.4：房间互切开口——与 corridorOpenings 同口径（z 重叠 / 俯视相交 / aWorld），
 * 但断到底且 whole = true（wallParts 整段吃掉，不留 2 cm 残段）。
 *
 * 2026-12-12 用户拍板：**门优先**——这段互切正好压着挂在本墙上的门时，互切让位、这段墙不取消，
 * 只按门洞开洞（门洞 + 两侧墙垛 + 门楣都在）；重叠区里没有门的部分照旧整段取消。
 * options.doors：同一 side 上的门窗开口（与 corridorOpenings 的端点让位同口径）。
 * options.skipBand(band, cut)：调用方判「这一段互切整段让位」（例：对面那间房在本墙同一条线上
 * 也有一面墙 → 两面重合的墙只留一面，不许两面一起取消）。
 */
export function roomOpenings(side, bands, options = {}) {
  if (!side || !Array.isArray(bands) || !bands.length) return [];
  // 兼容旧调用把第三个参数当 eps（数字）传的写法。
  const opts = options && typeof options === 'object' ? options : { eps: options };
  const eps = Number.isFinite(Number(opts.eps)) ? Number(opts.eps) : CUT_EPS;
  const doors = Array.isArray(opts.doors) ? opts.doors : [];
  const skipBand = typeof opts.skipBand === 'function' ? opts.skipBand : null;
  const frame = side.frame || frameFromBox(side.box, side.axis);
  if (!frame) return [];
  // 本墙墙高：side.height 优先（与 wallParts 的 z + height 一致），缺省回落到 frame.height。
  const height = Number.isFinite(Number(side.height)) ? Number(side.height) : num(frame.height);
  const axisAligned = frameIsAxisAligned(frame);
  const axisIndex = side.axis === 'x' ? 0 : 1;
  const hasBox = Array.isArray(side.box) && side.box.length === 6;
  const spanStart = hasBox ? side.box[axisIndex === 0 ? 0 : 2] : 0;
  const spanEnd = hasBox ? side.box[axisIndex === 0 ? 1 : 3] : 0;
  const openings = [];
  for (const band of bands) {
    const cut = bandCutInterval(frame, band, eps);
    if (!cut) continue;
    // 门优先（2026-12-12）：互切压着本墙上的门 → 让位，这段墙保留、只按门洞开洞。
    if (doors.length && doorOverlapsCut(cut, doors, frame, side)) continue;
    // 重合的墙只留一面（2026-12-12）：这段互切压着对面那间房同一条线上的墙 → 本墙让位不切。
    if (skipBand && skipBand(band, cut)) continue;
    let aWorld = 0;
    let bWorld = 0;
    if (axisAligned && hasBox) {
      const w0 = framePoint(frame, cut.a, 0, 0)[axisIndex];
      const w1 = framePoint(frame, cut.b, 0, 0)[axisIndex];
      aWorld = clamp(Math.min(w0, w1), spanStart, spanEnd);
      bWorld = clamp(Math.max(w0, w1), spanStart, spanEnd);
    }
    openings.push({
      doorId: 'room:' + band.toolId,
      a: cut.a,
      b: cut.b,
      bottom: 0,
      top: height,
      width: cut.b - cut.a,
      height,
      aWorld,
      bWorld,
      // 房间互切断到底：整段被吃光时 wallParts 返回空，不留 2 cm 残段。
      whole: true,
    });
  }
  return openings;
}

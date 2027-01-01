// 可交互门的外观口径（2026-12-31 批次②b 返修）：2D 里门那条细条的厚度 = 宿主墙厚，
// 不是门自己的 thickness（那是落点 params.doorThickness，默认 8 cm 的门板厚）。
// 纯函数：不依赖 DOM / Electron，只读入参，不抛异常。
import { pointSegmentDistance } from './geometry.js';

/** 一段墙构件的厚度：带 obb 的取 obb.size 的厚度那一维（[沿墙长, 墙厚, 墙高]）；轴对齐的取 aabb 平面短边。 */
export function wallShapeThickness(shape) {
  if (!shape || typeof shape !== 'object') return 0;
  const obb = shape.obb;
  if (obb && Array.isArray(obb.size)) {
    const t = Number(obb.size[1]);
    if (Number.isFinite(t) && t > 0.02) return t;
  }
  const aabb = shape.aabb;
  if (Array.isArray(aabb) && aabb.length >= 4) {
    const short = Math.min(Number(aabb[1]) - Number(aabb[0]), Number(aabb[3]) - Number(aabb[2]));
    if (Number.isFinite(short) && short > 0.02) return short;
  }
  return 0;
}

/**
 * 可交互门的洞口厚度 = 宿主墙厚（照效果图：门条与墙一样厚）。
 * ① 宿主那段墙的墙段（tool === host.tool、part 以 wall:<side> 开头）：有 obb 取 obb 厚度维，轴对齐取 aabb 短边；
 * ② 取不到 → 宿主工具的墙厚字段（房间 / 通道 wallThickness，独立墙 thickness）；
 * ③ 都没有 → 退回门自己的 thickness（宁可细，不要崩）。
 */
export function mechDoorWallThickness(door, model) {
  const host = door && door.host && typeof door.host === 'object' ? door.host : null;
  if (host) {
    const prefix = `wall:${String(host.side || '')}:`;
    const shapes = model && Array.isArray(model.shapes) ? model.shapes : [];
    for (const shape of shapes) {
      if (!shape || shape.tool !== host.tool) continue;
      if (!String(shape.part || '').startsWith(prefix)) continue;
      const t = wallShapeThickness(shape);
      if (t > 0) return t;
    }
    const tools = model && Array.isArray(model.tools) ? model.tools : [];
    const hostTool = tools.find((item) => item && item.id === host.tool) || null;
    const field = hostTool
      ? Number(hostTool.wallThickness != null ? hostTool.wallThickness : hostTool.thickness) : 0;
    if (Number.isFinite(field) && field > 0) return field;
  }
  const own = door ? Number(door.thickness) : 0;
  return Number.isFinite(own) && own > 0 ? own : 0.2;
}

/** 宿主工具的平面中心（房间用 footprint 中心、自定义房间用 polygon 包围盒中心、通道用 path 包围盒中心）；
 *  独立墙 / 别的类型 / 坏值 → null。 */
export function hostInteriorCenter(tool) {
  if (!tool || typeof tool !== 'object') return null;
  const finish = (x0, x1, y0, y1) => {
    if (![x0, x1, y0, y1].every(Number.isFinite)) return null;
    if (!(x1 >= x0) || !(y1 >= y0)) return null;
    return [(x0 + x1) / 2, (y0 + y1) / 2];
  };
  const boundsOf = (points) => {
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    for (const p of points) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const x = Number(p[0]); const y = Number(p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return finish(x0, x1, y0, y1);
  };
  if (tool.type === 'room') {
    const fp = tool.footprint;
    if (Array.isArray(fp) && fp.length >= 4) {
      const boxed = finish(Number(fp[0]), Number(fp[1]), Number(fp[2]), Number(fp[3]));
      if (boxed) return boxed;
    }
    const c = tool.center;
    if (Array.isArray(c) && c.length >= 2) {
      const x = Number(c[0]); const y = Number(c[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
    }
    return null;
  }
  if (tool.type === 'polyroom') {
    return Array.isArray(tool.polygon) && tool.polygon.length >= 3 ? boundsOf(tool.polygon) : null;
  }
  if (tool.type === 'corridor') {
    return Array.isArray(tool.path) && tool.path.length >= 2 ? boundsOf(tool.path) : null;
  }
  return null;
}

/** 点是否落在宿主的平面「内部」：房间看 footprint 盒、自定义房间看 polygon（射线法）、
 *  通道看到 path 折线的距离 < width / 2；平台 / 独立墙 / 别的类型 / 坏值 → false。
 *  （2027-01-01 返修：包围盒中心在非凸宿主上会落到形状外面，改成「点在里面」判定。） */
export function hostInteriorContains(tool, point) {
  if (!tool || typeof tool !== 'object') return false;
  if (!Array.isArray(point) || point.length < 2) return false;
  const px = Number(point[0]); const py = Number(point[1]);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
  if (tool.type === 'room') {
    const fp = tool.footprint;
    if (!Array.isArray(fp) || fp.length < 4) return false;
    const x0 = Number(fp[0]); const x1 = Number(fp[1]);
    const y0 = Number(fp[2]); const y1 = Number(fp[3]);
    if (![x0, x1, y0, y1].every(Number.isFinite)) return false;
    if (!(x1 >= x0) || !(y1 >= y0)) return false;
    return px >= x0 && px <= x1 && py >= y0 && py <= y1;
  }
  if (tool.type === 'polyroom') {
    if (!Array.isArray(tool.polygon) || tool.polygon.length < 3) return false;
    return pointInPolygonPlan(tool.polygon, px, py);
  }
  if (tool.type === 'corridor') {
    const half = Number(tool.width) / 2;
    if (!Number.isFinite(half) || half <= 0) return false;
    if (!Array.isArray(tool.path) || tool.path.length < 2) return false;
    return distanceToPolyline([px, py], tool.path) < half;
  }
  return false;
}

/** 点是否在多边形内（射线法；边界算内）。poly = [[x,y], …]。 */
function pointInPolygonPlan(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = Array.isArray(poly[i]) ? poly[i] : [];
    const b = Array.isArray(poly[j]) ? poly[j] : [];
    const xi = Number(a[0]); const yi = Number(a[1]);
    const xj = Number(b[0]); const yj = Number(b[1]);
    if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
    const cross = (x - xi) * (yj - yi) - (y - yi) * (xj - xi);
    const onEdge = Math.abs(cross) <= 1e-9
      && x >= Math.min(xi, xj) - 1e-9 && x <= Math.max(xi, xj) + 1e-9
      && y >= Math.min(yi, yj) - 1e-9 && y <= Math.max(yi, yj) + 1e-9;
    if (onEdge) return true;
    if ((yi > y) !== (yj > y)) {
      const at = xi + ((y - yi) * (xj - xi)) / (yj - yi);
      if (x < at) inside = !inside;
    }
  }
  return inside;
}

/** 点到折线的最短距离（2D）。 */
function distanceToPolyline(p, points) {
  let best = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]; const b = points[i];
    if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) continue;
    const pa = [Number(a[0]), Number(a[1])];
    const pb = [Number(b[0]), Number(b[1])];
    if (![...pa, ...pb].every(Number.isFinite)) continue;
    best = Math.min(best, pointSegmentDistance(p, pa, pb));
  }
  return best;
}

/**
 * 可交互门开门方向虚线该朝哪一侧（2026-12-31 批次③a；2027-01-01 返修：非凸宿主也指对）：
 * 指向宿主内部 —— 拿门中心沿洞口法线两侧各探一小段（宿主墙厚 / 2 + 0.05），哪一侧落在宿主内部就朝哪一侧。
 * 两侧都判不出（都在内 / 都在外）或拿不到宿主内部时，退回按「宿主包围盒中心」判（凸宿主与旧口径一致）。
 * 返回 1 表示沿 +y（axis 'x' 的门）/ +x（axis 'y' 的门），-1 表示反过来。
 * 宿主是独立墙（host.side === 'main'）、找不到宿主或宿主没有内部（平台等）→ 保持原来的固定一侧（1）。
 */
export function mechDoorOpenSign(door, model) {
  const host = door && door.host && typeof door.host === 'object' ? door.host : null;
  if (!host || String(host.side || '') === 'main') return 1;
  const tools = model && Array.isArray(model.tools) ? model.tools : [];
  const hostTool = tools.find((item) => item && item.id === host.tool) || null;
  const c = door && Array.isArray(door.center) ? door.center : [];
  const cx = Number(c[0]); const cy = Number(c[1]);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return 1;
  const alongX = String(door.axis || 'x') !== 'y';
  // axis 'x' 的门在 x 向开洞，垂直墙方向是 y；axis 'y' 的门垂直墙方向是 x。
  const reach = mechDoorWallThickness(door, model) / 2 + 0.05;
  const probePos = alongX ? [cx, cy + reach] : [cx + reach, cy];
  const probeNeg = alongX ? [cx, cy - reach] : [cx - reach, cy];
  const inPos = hostInteriorContains(hostTool, probePos);
  const inNeg = hostInteriorContains(hostTool, probeNeg);
  if (inPos !== inNeg) return inPos ? 1 : -1;
  // 两侧都判不出：退回按宿主包围盒中心判（凸宿主与旧口径一致）。
  const center = hostInteriorCenter(hostTool);
  if (!center) return 1;
  const offset = alongX ? center[1] - cy : center[0] - cx;
  if (Math.abs(offset) < 1e-9) return 1;
  return offset > 0 ? 1 : -1;
}

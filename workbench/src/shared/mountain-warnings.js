// 山体提醒（只提示不拦）：山体盖住要紧目标（出生点 / 门洞 / 通道·桥梁·窄檐 / 楼梯）时报一条。
// 目标口径与 skeleton.js 的 skeletonWarnings 同源：markers 读 doc.birdseye.markers，
// tools / shapes 有 model 时读 model.tools / model.shapes，否则退回 doc.birdseye 里的。
// 纯函数：不依赖 DOM / Electron，不改入参，不抛异常；同输入同输出（按 mountainId + code + targetIds 稳定排序）。
// 水域不在目标集合里，一律不提醒；本法不做任何写入，只返回提醒列表。

const HEIGHT_TOL = 0.05;
const EPS = 1e-6;
const DEG = Math.PI / 180;

const DOOR_TOOL_TYPES = ['door', 'mechdoor', 'porch', 'window'];
const PATH_TOOL_TYPES = ['corridor', 'bridge', 'brokenbridge', 'ledge'];
const STAIR_TOOL_TYPES = ['stair'];

const DOOR_SHAPE_KINDS = ['door', 'doorway', 'window', 'porch'];
const PATH_SHAPE_KINDS = ['bridge', 'ledge'];
const STAIR_SHAPE_KINDS = ['stair'];

const PATH_LABEL = { corridor: '通道', bridge: '桥梁', brokenbridge: '桥梁', ledge: '窄檐' };
const DEFAULT_LABEL = { spawn: '出生点', door: '门洞', path: '通道', stair: '楼梯' };
const CODE_OF_CAT = {
  spawn: 'MOUNTAIN_COVERS_SPAWN',
  door: 'MOUNTAIN_COVERS_DOOR',
  path: 'MOUNTAIN_COVERS_PATH',
  stair: 'MOUNTAIN_COVERS_STAIR',
};

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function toNum(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function positive(value, fallback) {
  const n = toNum(value);
  return n != null && n > 0 ? n : fallback;
}

function compareStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validAabb(aabb) {
  return Array.isArray(aabb) && aabb.length === 6
    && aabb.every(finite)
    && aabb[0] <= aabb[1] && aabb[2] <= aabb[3] && aabb[4] <= aabb[5];
}

function cleanPlan(raw) {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const out = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const x = toNum(p[0]);
    const y = toNum(p[1]);
    if (x == null || y == null) return null;
    out.push([x, y]);
  }
  return out;
}

function rectRing(x0, x1, y0, y1) {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

function obbRing(obb) {
  if (!obb || typeof obb !== 'object') return null;
  const c = Array.isArray(obb.center) ? obb.center : [];
  const size = Array.isArray(obb.size) ? obb.size : [];
  const cx = toNum(c[0]);
  const cy = toNum(c[1]);
  const w = toNum(size[0]);
  const d = toNum(size[1]);
  if (cx == null || cy == null || w == null || d == null || !(w > 0) || !(d > 0)) return null;
  const yaw = toNum(obb.yaw != null ? obb.yaw : 0) || 0;
  const rad = yaw * DEG;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -Math.sin(rad);
  const vy = Math.cos(rad);
  const hw = w / 2;
  const hd = d / 2;
  return [
    [cx - ux * hw - vx * hd, cy - uy * hw - vy * hd],
    [cx + ux * hw - vx * hd, cy + uy * hw - vy * hd],
    [cx + ux * hw + vx * hd, cy + uy * hw + vy * hd],
    [cx - ux * hw + vx * hd, cy - uy * hw + vy * hd],
  ];
}

function segmentRing(a, b, width) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (!(len > EPS)) return null;
  const nx = (-dy / len) * (width / 2);
  const ny = (dx / len) * (width / 2);
  return [
    [a[0] + nx, a[1] + ny],
    [b[0] + nx, b[1] + ny],
    [b[0] - nx, b[1] - ny],
    [a[0] - nx, a[1] - ny],
  ];
}

function segmentPointDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const l2 = vx * vx + vy * vy;
  let t = l2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (segmentPointDist(x, y, xj, yj, xi, yi) <= EPS) return true;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segmentsCross(a, b, c, d) {
  const cross = (ox, oy, px, py) => ox * py - oy * px;
  const d1 = cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]);
  const d2 = cross(b[0] - a[0], b[1] - a[1], d[0] - a[0], d[1] - a[1]);
  const d3 = cross(d[0] - c[0], d[1] - c[1], a[0] - c[0], a[1] - c[1]);
  const d4 = cross(d[0] - c[0], d[1] - c[1], b[0] - c[0], b[1] - c[1]);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS))
    && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}

function ringBbox(ring) {
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  for (const p of ring) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  }
  return [x0, x1, y0, y1];
}

function ringsIntersect(a, b) {
  if (!a || !b || a.length < 3 || b.length < 3) return false;
  const ba = ringBbox(a);
  const bb = ringBbox(b);
  if (ba[1] < bb[0] - EPS || bb[1] < ba[0] - EPS || ba[3] < bb[2] - EPS || bb[3] < ba[2] - EPS) return false;
  for (const p of a) if (pointInRing(p[0], p[1], b)) return true;
  for (const p of b) if (pointInRing(p[0], p[1], a)) return true;
  for (let i = 0; i < a.length; i += 1) {
    const a1 = a[i];
    const a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j += 1) {
      const b1 = b[j];
      const b2 = b[(j + 1) % b.length];
      if (segmentsCross(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

function categoryOfTool(tool) {
  if (!tool || typeof tool !== 'object') return null;
  const type = String(tool.type || '');
  if (DOOR_TOOL_TYPES.includes(type)) return { cat: 'door', label: DEFAULT_LABEL.door };
  if (PATH_TOOL_TYPES.includes(type)) return { cat: 'path', label: PATH_LABEL[type] || DEFAULT_LABEL.path };
  if (STAIR_TOOL_TYPES.includes(type)) return { cat: 'stair', label: DEFAULT_LABEL.stair };
  return null;
}

function categoryOfShapeKind(kind) {
  if (DOOR_SHAPE_KINDS.includes(kind)) return { cat: 'door', label: DEFAULT_LABEL.door };
  if (PATH_SHAPE_KINDS.includes(kind)) return { cat: 'path', label: PATH_LABEL[kind] || DEFAULT_LABEL.path };
  if (STAIR_SHAPE_KINDS.includes(kind)) return { cat: 'stair', label: DEFAULT_LABEL.stair };
  return null;
}

function toolIdOfShape(shape) {
  if (!shape) return '';
  if (typeof shape.tool === 'string' && shape.tool) return shape.tool;
  if (typeof shape.group === 'string' && shape.group.startsWith('tool:')) return shape.group.slice(5);
  return '';
}

function targetFromShape(shape, tool) {
  if (!shape || typeof shape !== 'object' || shape.kind === 'mountain') return null;
  const cat = categoryOfTool(tool) || categoryOfShapeKind(String(shape.kind || ''));
  if (!cat) return null;
  if (!validAabb(shape.aabb)) return null;
  const id = (tool && typeof tool.id === 'string' && tool.id)
    || (typeof shape.id === 'string' && shape.id) || '';
  if (!id) return null;
  const rings = [];
  const plan = cleanPlan(shape.plan) || cleanPlan(shape.polygon);
  if (plan) rings.push(plan);
  else {
    const obb = obbRing(shape.obb);
    if (obb) rings.push(obb);
    else rings.push(rectRing(shape.aabb[0], shape.aabb[1], shape.aabb[2], shape.aabb[3]));
  }
  return { id, cat: cat.cat, label: cat.label, z0: shape.aabb[4], z1: shape.aabb[5], rings, points: [] };
}

function targetFromTool(tool) {
  const cat = categoryOfTool(tool);
  if (!cat) return null;
  const id = typeof tool.id === 'string' ? tool.id : '';
  if (!id) return null;
  const type = String(tool.type || '');
  const rings = [];
  const zRaw = toNum(tool.z);
  const z = zRaw == null ? 0 : zRaw;
  let z0;
  let z1;
  if (DOOR_TOOL_TYPES.includes(type) || type === 'ledge') {
    const c = Array.isArray(tool.center) ? tool.center : [];
    const cx = toNum(c[0]);
    const cy = toNum(c[1]);
    if (cx == null || cy == null) return null;
    const width = positive(tool.width, 0);
    const depth = type === 'ledge' ? positive(tool.depth, 0) : positive(tool.thickness, 0.2);
    if (!(width > 0) || !(depth > 0)) return null;
    if (tool.axis === 'y') rings.push(rectRing(cx - depth / 2, cx + depth / 2, cy - width / 2, cy + width / 2));
    else rings.push(rectRing(cx - width / 2, cx + width / 2, cy - depth / 2, cy + depth / 2));
    z0 = z;
    z1 = z + positive(tool.height, 2.2);
  } else {
    // corridor / bridge / brokenbridge / stair：折线路径 + 宽。
    const path = Array.isArray(tool.path) ? tool.path : [];
    const width = positive(tool.width, 1.2);
    const pts = [];
    for (const p of path) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const x = toNum(p[0]);
      const y = toNum(p[1]);
      if (x == null || y == null) continue;
      pts.push([x, y, toNum(p[2])]);
    }
    for (let i = 0; i + 1 < pts.length; i += 1) {
      const ring = segmentRing(pts[i], pts[i + 1], width);
      if (ring) rings.push(ring);
    }
    if (!rings.length) return null;
    const zs = pts.map((p) => p[2]).filter((v) => v != null);
    const lo = zs.length ? Math.min(...zs) : z;
    const hi = zs.length ? Math.max(...zs) : z;
    const rise = positive(tool.riseTarget, 0);
    const thick = positive(tool.floorThickness, 0.1);
    z0 = Math.min(lo, z);
    z1 = Math.max(hi, z + rise) + thick;
  }
  return { id, cat: cat.cat, label: cat.label, z0, z1, rings, points: [] };
}

function collectTargets(doc, model) {
  const targets = [];
  const docMarkers = doc && doc.birdseye && Array.isArray(doc.birdseye.markers) ? doc.birdseye.markers : [];
  for (const marker of docMarkers) {
    if (!marker || marker.kind !== 'spawn') continue;
    const pos = marker.pos;
    if (!Array.isArray(pos) || pos.length < 2) continue;
    const x = toNum(pos[0]);
    const y = toNum(pos[1]);
    if (x == null || y == null) continue;
    const z = toNum(pos[2]);
    const id = typeof marker.id === 'string' && marker.id ? marker.id : '';
    if (!id) continue;
    targets.push({
      id,
      cat: 'spawn',
      label: DEFAULT_LABEL.spawn,
      z0: z == null ? 0 : z,
      z1: z == null ? 0 : z,
      rings: [],
      points: [[x, y]],
    });
  }
  const modelTools = model && Array.isArray(model.tools) ? model.tools : null;
  const docTools = doc && doc.birdseye && Array.isArray(doc.birdseye.tools) ? doc.birdseye.tools : [];
  const tools = modelTools || docTools;
  const toolMap = new Map();
  for (const tool of tools) {
    if (tool && typeof tool.id === 'string' && tool.id) toolMap.set(tool.id, tool);
  }
  const modelShapes = model && Array.isArray(model.shapes) ? model.shapes : null;
  const docShapes = doc && doc.birdseye && Array.isArray(doc.birdseye.shapes) ? doc.birdseye.shapes : [];
  const shapes = modelShapes || docShapes;
  const seenTools = new Set();
  for (const shape of shapes) {
    if (!shape || typeof shape !== 'object') continue;
    const toolId = toolIdOfShape(shape);
    const tool = toolId ? toolMap.get(toolId) || null : null;
    if (toolId && tool) seenTools.add(toolId);
    const target = targetFromShape(shape, tool);
    if (target) targets.push(target);
  }
  for (const tool of tools) {
    if (!tool || typeof tool !== 'object') continue;
    if (typeof tool.id === 'string' && seenTools.has(tool.id)) continue;
    const target = targetFromTool(tool);
    if (target) targets.push(target);
  }
  return targets;
}

function collectMountains(doc, model) {
  const modelShapes = model && Array.isArray(model.shapes) ? model.shapes : null;
  const docShapes = doc && doc.birdseye && Array.isArray(doc.birdseye.shapes) ? doc.birdseye.shapes : [];
  const shapes = modelShapes || docShapes;
  const out = [];
  for (const shape of shapes) {
    if (!shape || typeof shape !== 'object' || shape.kind !== 'mountain') continue;
    if (!validAabb(shape.aabb)) continue;
    const plan = cleanPlan(shape.plan) || cleanPlan(shape.polygon);
    if (!plan) continue;
    const id = (typeof shape.tool === 'string' && shape.tool)
      || (typeof shape.id === 'string' && shape.id) || '';
    if (!id) continue;
    out.push({ id, plan, z0: shape.aabb[4], z1: shape.aabb[5] });
  }
  return out;
}

function heightOverlap(mountain, target) {
  return mountain.z0 <= target.z1 + HEIGHT_TOL && target.z0 <= mountain.z1 + HEIGHT_TOL;
}

function planHitsTarget(plan, target) {
  for (const p of target.points) {
    if (pointInRing(p[0], p[1], plan)) return true;
  }
  for (const ring of target.rings) {
    if (ringsIntersect(plan, ring)) return true;
  }
  return false;
}

/** 山体盖住要紧目标时的提醒列表（只提示不拦；水域不提醒）。 */
export function mountainWarnings(doc, model = null) {
  const warnings = [];
  try {
    const mountains = collectMountains(doc, model);
    if (!mountains.length) return warnings;
    const targets = collectTargets(doc, model);
    if (!targets.length) return warnings;
    const grouped = new Map();
    for (const mountain of mountains) {
      for (const target of targets) {
        try {
          if (!heightOverlap(mountain, target)) continue;
          if (!planHitsTarget(mountain.plan, target)) continue;
        } catch {
          continue;
        }
        const key = mountain.id + '\u0000' + target.cat;
        let group = grouped.get(key);
        if (!group) {
          group = { mountainId: mountain.id, cat: target.cat, labels: new Set(), targetIds: new Set() };
          grouped.set(key, group);
        }
        group.labels.add(target.label || DEFAULT_LABEL[target.cat]);
        group.targetIds.add(target.id);
      }
    }
    for (const group of grouped.values()) {
      const ids = [...group.targetIds].sort(compareStr);
      const labels = [...group.labels].sort(compareStr);
      const labelText = labels.length ? labels.join('、') : DEFAULT_LABEL[group.cat];
      const suffix = ids.length > 1 ? `（${ids.join('、')}）` : '';
      warnings.push({
        code: CODE_OF_CAT[group.cat],
        level: 'warn',
        text: `山体 ${group.mountainId} 盖住了${labelText}${suffix}`,
        mountainId: group.mountainId,
        targetIds: ids,
      });
    }
    warnings.sort((a, b) => compareStr(a.mountainId, b.mountainId)
      || compareStr(a.code, b.code)
      || compareStr(a.targetIds.join('\u0000'), b.targetIds.join('\u0000')));
  } catch {
    // 输入脏就少报几条，不抛异常。
  }
  return warnings;
}

// 开发项检查（F5）：把模型里所有内容投放（birdseye.markers[]）按
// 区域（1 级）→ 房间（2 级）→ 内容名称（3 级）分组。buildDevCheckTree 只读；
// 每条内容的「完成度 / 进行中备注」由 setDevCheckStatus / setDevCheckNote 写回 level.json。
//
// 口径（2026-12-18）：
// - 房间 = birdseye.tools[] 里的 room / polyroom（矩形房间按自身盒子的 yaw，自定义房间按多边形）；
//   内容标记落在房间平面内、且 z 在 [tool.z, tool.z + wallHeight] 内才算「在这个房间」——
//   同一位置上下叠两层房间时按 z 区分。
// - 归组优先按几何：在哪个房间里就归哪个房间（区域跟房间走）；不在任何房间里的，
//   按标记自己的 areaId，没有就按落点是否在区域 aabb 内兜底；都不在 → 「未归属区域」。
// - 只列有内容的区域 / 房间（没投放内容的不刷屏）；不在任何房间的内容归该区域的「未归入房间」。
// - 完成度（2026-12-18）：每条内容一个，四档 not_started（未开始，缺省）/ waiting（等资源）/
//   in_progress（进行中）/ done（已完成）；devStatus 缺省 = 未开始（不写字段，旧关卡不用迁移）。
//   只有进行中时列表才显示备注输入框（devNote，可空）；切走完成度时备注保留但不显示。
import { pointInAabb } from './geometry.js';
import { planBoxOf, planBoxAabb, pointInPlanBox } from './rotation.js';
import { pointInPolygon } from './bridge-plan.js';
import { toolLabel } from './leveltools.js';
import { WORK_STATUS_LABELS } from './status-labels.js';

export const DEV_CHECK_UNASSIGNED_AREA = '';

/** 完成度四档（顺序即下拉选项顺序）。2026-12-20 O3：中文名从共享状态词典取（in_progress = 进行中）。 */
export const DEV_CHECK_STATUSES = Object.freeze(
  ['not_started', 'waiting', 'in_progress', 'done'].map((value) =>
    Object.freeze({ value, label: WORK_STATUS_LABELS[value] })),
);
export const DEV_CHECK_STATUS_VALUES = Object.freeze(DEV_CHECK_STATUSES.map((item) => item.value));
export const DEV_CHECK_STATUS_DEFAULT = 'not_started';
export const DEV_CHECK_STATUS_DOING = 'in_progress';

/** marker 的完成度：缺省 / 坏值都按「未开始」。 */
export function devCheckStatusOf(marker) {
  const raw = marker && typeof marker.devStatus === 'string' ? marker.devStatus : '';
  return DEV_CHECK_STATUS_VALUES.includes(raw) ? raw : DEV_CHECK_STATUS_DEFAULT;
}

/** marker 的完成度中文名。 */
export function devCheckStatusLabel(value) {
  const hit = DEV_CHECK_STATUSES.find((item) => item.value === value);
  return (hit || DEV_CHECK_STATUSES[0]).label;
}

function findMarkerInDoc(doc, id) {
  const list = doc && doc.birdseye && Array.isArray(doc.birdseye.markers) ? doc.birdseye.markers : [];
  return list.find((marker) => marker && marker.id === id) || null;
}

/**
 * 写某条内容的完成度：四档之一；选「未开始」= 删掉 devStatus（缺省就是未开始）。
 * @returns {{ok:boolean, value?:string, reason?:string}}
 */
export function setDevCheckStatus(doc, id, raw) {
  const marker = findMarkerInDoc(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个内容投放' };
  const value = String(raw == null ? '' : raw);
  if (!DEV_CHECK_STATUS_VALUES.includes(value)) {
    return { ok: false, reason: '完成度只能选：未开始 / 等资源 / 进行中 / 已完成' };
  }
  if (value === DEV_CHECK_STATUS_DEFAULT) delete marker.devStatus;
  else marker.devStatus = value;
  return { ok: true, value };
}

/** 写进行中备注（devNote）：空 / 只有空白 = 删字段，不写空串。 */
export function setDevCheckNote(doc, id, raw) {
  const marker = findMarkerInDoc(doc, id);
  if (!marker) return { ok: false, reason: '找不到这个内容投放' };
  const text = String(raw == null ? '' : raw);
  if (!text.trim()) {
    delete marker.devNote;
    return { ok: true, value: '' };
  }
  marker.devNote = text;
  return { ok: true, value: text };
}

function naturalId(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'en', { numeric: true });
}

function centerOfRoom(tool) {
  if (Array.isArray(tool.center) && tool.center.length >= 2) {
    return [Number(tool.center[0]), Number(tool.center[1])];
  }
  if (Array.isArray(tool.polygon) && tool.polygon.length) {
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (const p of tool.polygon) {
      const x = Number(p && p[0]);
      const y = Number(p && p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      sx += x;
      sy += y;
      n += 1;
    }
    if (n) return [sx / n, sy / n];
  }
  const f = tool.footprint;
  if (Array.isArray(f) && f.length >= 4) {
    return [(Number(f[0]) + Number(f[1])) / 2, (Number(f[2]) + Number(f[3])) / 2];
  }
  return null;
}

function planAreaOfRoom(tool) {
  if (tool.type === 'polyroom') {
    const poly = Array.isArray(tool.polygon) ? tool.polygon : [];
    if (poly.length < 3) return Infinity;
    let sum = 0;
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      sum += Number(a[0]) * Number(b[1]) - Number(b[0]) * Number(a[1]);
    }
    return Math.abs(sum) / 2;
  }
  const box = planBoxOf(tool);
  return box ? box.w * box.d : Infinity;
}

function roomContainsPlan(tool, x, y) {
  if (tool.type === 'polyroom') {
    return pointInPolygon(Array.isArray(tool.polygon) ? tool.polygon : [], x, y);
  }
  const box = planBoxOf(tool);
  return box ? pointInPlanBox(box, [x, y]) : false;
}

function roomZRange(tool) {
  const raw = Number(tool.z);
  const z0 = Number.isFinite(raw) ? raw : 0;
  const rawH = Number(tool.wallHeight);
  const h = Number.isFinite(rawH) && rawH > 0 ? rawH : 3;
  return [z0, z0 + h];
}

function areaForPoint(areas, pos) {
  for (const area of areas) {
    if (Array.isArray(area.aabb) && area.aabb.length === 6 && pointInAabb(pos, area.aabb)) return area;
  }
  return null;
}

function planBBoxOfRoom(tool) {
  if (tool.type === 'polyroom') {
    const poly = Array.isArray(tool.polygon) ? tool.polygon : [];
    if (poly.length < 3) return null;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const p of poly) {
      const x = Number(p && p[0]);
      const y = Number(p && p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return Number.isFinite(x0) && x1 > x0 && y1 > y0 ? [x0, x1, y0, y1] : null;
  }
  const box = planBoxOf(tool);
  return box ? planBoxAabb(box) : null;
}

/** 房间没写 areaId 时：按平面重叠面积找最贴近的区域（同一高度带内优先）；都碰不到就空。 */
function areaForRoom(areas, tool) {
  const bbox = planBBoxOfRoom(tool);
  if (!bbox) return null;
  const [z0, z1] = roomZRange(tool);
  let best = null;
  let bestOverlap = 0;
  for (const area of areas) {
    const aabb = area && area.aabb;
    if (!Array.isArray(aabb) || aabb.length !== 6) continue;
    if (aabb[5] < z0 || aabb[4] > z1) continue;
    const w = Math.min(bbox[1], aabb[1]) - Math.max(bbox[0], aabb[0]);
    const d = Math.min(bbox[3], aabb[3]) - Math.max(bbox[2], aabb[2]);
    const overlap = (w > 0 && d > 0) ? w * d : 0;
    if (overlap > bestOverlap) { bestOverlap = overlap; best = area; }
  }
  return best;
}

/** 区域名：`A1 朱雀门水门`（区域 id 是列表的一级标识；名字缺省就只写 id）。 */
function areaTitle(area, id) {
  if (!area) return '未归属区域';
  const name = String(area.name || '').trim();
  return name && name !== id ? `${id} ${name}` : String(id || '未归属区域');
}

/**
 * @param {object} model buildModel(doc) 的结果（读 areas / markers / tools）
 * @param {(kind:string)=>string} labelOf kind → 中文名（不给就直接用 kind）
 * @returns {{total:number, areaCount:number, roomCount:number, areas:Array}}
 */
export function buildDevCheckTree(model, labelOf = (kind) => String(kind || '')) {
  const safeLabel = (kind) => {
    let text = '';
    try { text = String(labelOf(kind) || ''); } catch { text = ''; }
    return text || String(kind || '内容');
  };
  const rawAreas = (model && Array.isArray(model.areas) ? model.areas : [])
    .filter((area) => area && area.id);
  const areaById = new Map(rawAreas.map((area) => [area.id, area]));
  const markers = (model && Array.isArray(model.markers) ? model.markers : [])
    .filter((marker) => marker && Array.isArray(marker.pos) && marker.pos.length >= 2);

  const rooms = ((model && Array.isArray(model.tools) ? model.tools : [])
    .filter((tool) => tool && (tool.type === 'room' || tool.type === 'polyroom'))
    .map((tool) => {
      const center = centerOfRoom(tool);
      let areaId = areaById.has(tool.areaId) ? String(tool.areaId) : '';
      if (!areaId) {
        const hit = (center ? areaForPoint(rawAreas, [center[0], center[1], (Number.isFinite(Number(tool.z)) ? Number(tool.z) : 0) + 0.1]) : null)
          || areaForRoom(rawAreas, tool);
        areaId = hit ? String(hit.id) : '';
      }
      return {
        tool,
        id: String(tool.id || ''),
        type: tool.type,
        name: `${toolLabel(tool.type)} ${tool.id}`,
        areaId,
        center,
        zRange: roomZRange(tool),
        planArea: planAreaOfRoom(tool),
        items: [],
      };
    })
    .sort((a, b) => naturalId(a.id, b.id)));

  const buckets = new Map();
  const bucketOf = (areaId) => {
    const key = areaId || DEV_CHECK_UNASSIGNED_AREA;
    if (!buckets.has(key)) buckets.set(key, { loose: [] });
    return buckets.get(key);
  };

  for (const marker of markers) {
    const x = Number(marker.pos[0]);
    const y = Number(marker.pos[1]);
    const z = Number(marker.pos[2]);
    const containing = (Number.isFinite(x) && Number.isFinite(y))
      ? rooms.filter((room) => {
        const zz = Number.isFinite(z) ? z : room.zRange[0];
        if (zz < room.zRange[0] - 0.05 || zz > room.zRange[1] + 0.05) return false;
        return roomContainsPlan(room.tool, x, y);
      })
      : [];
    let room = null;
    if (containing.length) {
      // 多个房间重叠：优先顺序 同区域 → 平面更小 → 编号。
      containing.sort((a, b) => (a.planArea - b.planArea) || naturalId(a.id, b.id));
      room = containing[0];
    }
    let areaId = '';
    if (room) {
      areaId = room.areaId || (areaById.has(marker.areaId) ? String(marker.areaId) : '');
      if (!areaId) {
        const hit = areaForPoint(rawAreas, [x, y, Number.isFinite(z) ? z : 0]);
        areaId = hit ? String(hit.id) : '';
      }
    } else {
      areaId = areaById.has(marker.areaId) ? String(marker.areaId) : '';
      if (!areaId) {
        const hit = areaForPoint(rawAreas, [x, y, Number.isFinite(z) ? z : 0]);
        areaId = hit ? String(hit.id) : '';
      }
    }
    const kind = String(marker.kind || '');
    const kindLabel = safeLabel(marker.kind);
    const ref = typeof marker.ref === 'string' ? marker.ref.trim() : '';
    const item = {
      id: String(marker.id || ''),
      kind,
      kindLabel,
      ref,
      name: ref || `${kindLabel} ${marker.id}`,
      pos: marker.pos.slice(0, 3),
      levelIndex: Number.isInteger(marker.levelIndex) ? marker.levelIndex : -1,
      devStatus: devCheckStatusOf(marker),
      devNote: typeof marker.devNote === 'string' ? marker.devNote : '',
      tier: typeof marker.tier === 'string' ? marker.tier : '',
      count: Number.isFinite(Number(marker.count)) ? Number(marker.count) : 1,
    };
    const bucket = bucketOf(areaId);
    if (room) room.items.push(item);
    else bucket.loose.push(item);
  }

  // 区域顺序：原模型里的区域顺序；「未归属区域」永远放最后。
  const orderedIds = rawAreas.map((area) => String(area.id));
  for (const id of buckets.keys()) if (!orderedIds.includes(id)) orderedIds.push(id);

  const areas = [];
  let total = 0;
  let roomCount = 0;
  for (const id of orderedIds) {
    if (!buckets.has(id)) continue;
    const bucket = buckets.get(id);
    const roomNodes = rooms
      .filter((room) => room.items.length && (room.areaId || '') === id)
      .map((room) => {
        roomCount += 1;
        total += room.items.length;
        return {
          key: `room:${id}:${room.id}`,
          id: room.id,
          name: room.name,
          type: room.type,
          count: room.items.length,
          items: room.items,
        };
      });
    if (bucket.loose.length) {
      roomNodes.push({
        key: `room:${id}:__none__`,
        id: '',
        name: '未归入房间',
        type: '',
        count: bucket.loose.length,
        items: bucket.loose,
      });
      total += bucket.loose.length;
    }
    if (!roomNodes.length) continue;
    const area = areaById.get(id) || null;
    const count = roomNodes.reduce((sum, room) => sum + room.count, 0);
    areas.push({
      key: `area:${id || '__none__'}`,
      id: String(id || ''),
      name: areaTitle(area, id),
      count,
      rooms: roomNodes,
    });
  }

  return { total, areaCount: areas.length, roomCount, areas };
}

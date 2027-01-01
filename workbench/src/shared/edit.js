// 编辑操作：几何白名单 + 标记的可编辑语义字段（TASK-042）。
// 白名单（与 scripts/import_plan.py 同源，工作台额外允许 Z）：
//   areas[].aabb、birdseye.shapes[]（含增删）、birdseye.markers[].pos、
//   birdseye.tools[]（逐区白盒新工具的参数层；它物化出的 shapes 是派生几何）
// 标记的语义字段 / attrs 由 shared/markers.js 按 kind 收口（新建只写 id / kind / pos / areaId）。
// 其它：flow / routes / sections / topology / metrics / scenes 只读。
// 例外：meta.conceptPlanEnabled（阶段 5 页签开关）与 legend 颜色 / view 视图外观，
// 由工作台菜单「设置」写，属于界面设置而不是设计内容，见 src/renderer/main.js。

import { translateAabb, withEdge, roundTo, unionAabb } from './geometry.js';
import { levelIndexFor } from './model.js';
import { diffBands } from './flow-bands.js';
import { findEncounter, removeEncounter } from './encounters.js';
import { findTriggerZone, removeTriggerZone, zoneBoxOf } from './trigger-zones.js';
import { shapeSizeFor, shapeRotFor } from './creation-defaults.js';
import { syncPatrolOrigin } from './patrol-route.js';
import { cleanupMarkerGroupsOnRemove } from './monster-groups.js';
import { removeSummonFromEvents } from './trigger-summons.js';

export function cloneDoc(doc) {
  return JSON.parse(JSON.stringify(doc));
}

function localIso(now = new Date()) {
  const pad = (n, w = 2) => String(Math.abs(n)).padStart(w, '0');
  const off = -now.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    + `T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
    + `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

/** 版本 +1 并刷新时间（保存前调用一次）。 */
export function bumpVersion(doc, now = new Date()) {
  const meta = doc.meta || (doc.meta = {});
  meta.version = Number(meta.version || 0) + 1;
  meta.updatedAt = localIso(now);
  return doc;
}

/**
 * 撤销 / 重做只回退内容：版本号与更新时间取当前（最近一次载入 / 保存）的值。
 * 历史快照里带着当时的旧 `meta.version`，直接恢复会让下一次保存重复用旧号；
 * 构建包按 `meta.version` 判新旧，重复号会被当成"最新"，旧包就会被静默采用。
 */
export function carrySaveState(doc, from) {
  const source = from && from.meta;
  if (!doc || !source) return doc;
  const meta = doc.meta || (doc.meta = {});
  if (source.version !== undefined) meta.version = source.version;
  if (source.updatedAt !== undefined) meta.updatedAt = source.updatedAt;
  return doc;
}

/**
 * 内容签名：去掉版本号与更新时间，判断「这次保存有没有实际内容改动」。
 * 没改动就不写盘，版本号也就不会白白 +1；只改 meta.conceptPlanEnabled（阶段 5 开关）仍算改动。
 */
export function contentSignature(doc) {
  const copy = cloneDoc(doc);
  if (copy && copy.meta && typeof copy.meta === 'object') {
    delete copy.meta.version;
    delete copy.meta.updatedAt;
  }
  return JSON.stringify(copy);
}

export function serialize(doc) {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function findShape(doc, id) {
  return ((doc.birdseye || {}).shapes || []).find((s) => s.id === id) || null;
}

export function findArea(doc, id) {
  return (doc.areas || []).find((a) => a.id === id) || null;
}

export function findMarker(doc, id) {
  return ((doc.birdseye || {}).markers || []).find((m) => m.id === id) || null;
}

/** 水域（TASK-062）：顶层 waterBodies[] 的查找 / 包围盒 / 平移（edit.js 内自足，不反向依赖 leveltools）。 */
function findWaterBody(doc, id) {
  return ((doc && doc.waterBodies) || []).find((item) => item && item.id === id) || null;
}

function waterPointsOf(body) {
  if (!body || typeof body !== 'object') return null;
  const raw = (body.kind === 'river' || body.kind === 'canal') ? body.path : body.polygon;
  if (!Array.isArray(raw) || raw.length < 2) return null;
  return raw;
}

function waterBoxOf(body) {
  const points = waterPointsOf(body);
  if (!points) return null;
  const xs = [];
  const ys = [];
  for (const p of points) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    xs.push(x);
    ys.push(y);
  }
  if (!xs.length) return null;
  if (body.kind === 'river' || body.kind === 'canal') {
    const zs = points.map((p) => Number(p[2])).filter((v) => Number.isFinite(v));
    const z0 = zs.length ? Math.min(...zs) : 0;
    const z1 = zs.length ? Math.max(...zs) : z0;
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), z0, z1];
  }
  const level = Number.isFinite(Number(body.level)) ? Number(body.level) : 0;
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), level, level];
}

function translateWaterBody(body, dx, dy) {
  const points = waterPointsOf(body);
  if (!points) return false;
  for (const p of points) {
    p[0] = roundTo(Number(p[0]) + dx);
    p[1] = roundTo(Number(p[1]) + dy);
  }
  return true;
}

export function getRef(doc, ref) {
  if (!ref) return null;
  if (ref.type === 'area') return findArea(doc, ref.id);
  if (ref.type === 'shape') return findShape(doc, ref.id);
  if (ref.type === 'marker') return findMarker(doc, ref.id);
  if (ref.type === 'encounter') return findEncounter(doc, ref.id);
  if (ref.type === 'trigger-zone') return findTriggerZone(doc, ref.id);
  if (ref.type === 'water') return findWaterBody(doc, ref.id);
  if (ref.type === 'guide') {
    const list = doc && Array.isArray(doc.guides) ? doc.guides : [];
    return list.find((item) => item && item.id === ref.id) || null;
  }
  return null;
}

/** 取实体的 AABB（标记退化成 0 尺寸盒，方便统一拖拽；整体控件取并集）。 */
export function refAabb(doc, ref) {
  if (ref && ref.type === 'group') return groupAabb(doc, ref.id);
  const entity = getRef(doc, ref);
  if (!entity) return null;
  if (ref.type === 'marker') {
    const p = entity.pos;
    return [p[0], p[0], p[1], p[1], p[2], p[2]];
  }
  if (ref.type === 'guide') {
    const p = entity.pos;
    if (!Array.isArray(p) || p.length < 2) return null;
    return [p[0], p[0], p[1], p[1], Number(p[2]) || 0, Number(p[2]) || 0];
  }
  if (ref.type === 'encounter') {
    // 遭遇按触发盒出框（可整体拖；不做拖角改尺寸，尺寸走右栏数字）
    const box = entity.triggerBox || {};
    const c = Array.isArray(box.center) ? box.center.map(Number) : [0, 0, 0];
    const s = Array.isArray(box.size) ? box.size.map(Number) : [0, 0, 0];
    return [c[0] - s[0] / 2, c[0] + s[0] / 2, c[1] - s[1] / 2, c[1] + s[1] / 2, c[2] - s[2] / 2, c[2] + s[2] / 2];
  }
  if (ref.type === 'water') return waterBoxOf(entity);
  if (ref.type === 'trigger-zone') {
    // 触发区同口径：按 box 出框（可整体拖；尺寸走右栏数字）
    const { center: c, size: s } = zoneBoxOf(entity);
    return [c[0] - s[0] / 2, c[0] + s[0] / 2, c[1] - s[1] / 2, c[1] + s[1] / 2, c[2] - s[2] / 2, c[2] + s[2] / 2];
  }
  return entity.aabb;
}

export function setRefAabb(doc, ref, aabb) {
  if (ref.type === 'group') return scaleGroupTo(doc, ref.id, aabb);
  if (ref.type === 'guide') {
    const guide = getRef(doc, ref);
    if (!guide) return false;
    guide.pos = [roundTo(aabb[0]), roundTo(aabb[2]), roundTo(aabb[4])];
    return true;
  }
  if (ref.type === 'marker') {
    const marker = findMarker(doc, ref.id);
    if (!marker) return false;
    const prevPos = Array.isArray(marker.pos) ? marker.pos.slice() : null;
    marker.pos = [roundTo(aabb[0]), roundTo(aabb[2]), roundTo(aabb[4])];
    // 敌人投放点自己就是巡逻路线的第 1 个点：拖 / 改位置时把路线起点一起带过去。
    if (marker.kind === 'encounter') syncPatrolOrigin(marker, prevPos);
    return true;
  }
  if (ref.type === 'water') {
    const body = findWaterBody(doc, ref.id);
    if (!body) return false;
    const old = waterBoxOf(body);
    if (!old) return false;
    const dx = (Number(aabb[0]) + Number(aabb[1])) / 2 - (old[0] + old[1]) / 2;
    const dy = (Number(aabb[2]) + Number(aabb[3])) / 2 - (old[2] + old[3]) / 2;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    return translateWaterBody(body, dx, dy);
  }
  if (ref.type === 'trigger-zone') {
    const zone = findTriggerZone(doc, ref.id);
    if (!zone) return false;
    const size = zoneBoxOf(zone).size;
    zone.box = {
      center: [
        roundTo((Number(aabb[0]) + Number(aabb[1])) / 2),
        roundTo((Number(aabb[2]) + Number(aabb[3])) / 2),
        roundTo((Number(aabb[4]) + Number(aabb[5])) / 2),
      ],
      size,
    };
    return true;
  }
  if (ref.type === 'encounter') {
    const encounter = findEncounter(doc, ref.id);
    if (!encounter) return false;
    const box = encounter.triggerBox && typeof encounter.triggerBox === 'object' ? { ...encounter.triggerBox } : {};
    const size = Array.isArray(box.size) ? box.size.map(Number) : [6, 6, 3];
    box.center = [
      roundTo((Number(aabb[0]) + Number(aabb[1])) / 2),
      roundTo((Number(aabb[2]) + Number(aabb[3])) / 2),
      roundTo((Number(aabb[4]) + Number(aabb[5])) / 2),
    ];
    box.size = size;
    encounter.triggerBox = box;
    return true;
  }
  const entity = getRef(doc, ref);
  if (!entity) return false;
  entity.aabb = aabb.map((v) => roundTo(v));
  return true;
}

export function moveRef(doc, ref, delta) {
  const aabb = refAabb(doc, ref);
  if (!aabb) return false;
  return setRefAabb(doc, ref, translateAabb(aabb, delta));
}

export function dragEdge(doc, ref, axis, worldValue) {
  const aabb = refAabb(doc, ref);
  if (!aabb) return false;
  if (ref.type === 'marker') return false;
  return setRefAabb(doc, ref, withEdge(aabb, axis, worldValue));
}

function nextId(list, prefix) {
  const used = new Set((list || []).map((item) => item && item.id));
  let n = 1;
  while (used.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

export function nextShapeId(doc) {
  const shapes = (doc.birdseye || {}).shapes || [];
  return nextId(shapes, 'S');
}

export function nextMarkerId(doc) {
  const markers = (doc.birdseye || {}).markers || [];
  return nextId(markers, 'M');
}

/** 新建构件：默认尺寸按 kind 推（门洞 / 墙有最小值）；可用「构件默认参数」覆盖。 */
export function defaultSize(kind, metrics, defaults) {
  return shapeSizeFor(kind, metrics || {}, defaults || null);
}

export function addShape(doc, areaId, kind, center, metrics, defaults) {
  if (!doc.birdseye) doc.birdseye = { shapes: [], markers: [] };
  if (!Array.isArray(doc.birdseye.shapes)) doc.birdseye.shapes = [];
  const size = defaultSize(kind, metrics || {}, defaults || null);
  const [cx, cy, cz] = center;
  const id = nextShapeId(doc);
  const shape = {
    id,
    areaId: areaId || '',
    kind,
    aabb: [cx - size[0] / 2, cx + size[0] / 2,
      cy - size[1] / 2, cy + size[1] / 2,
      Math.max(0, cz - size[2] / 2), Math.max(0, cz - size[2] / 2) + size[2]]
      .map((v) => roundTo(v)),
    rot: shapeRotFor(kind, defaults || null),
    note: '',
  };
  doc.birdseye.shapes.push(shape);
  return { id, type: 'shape' };
}

// ---------------------------------------------------------------------------
// 整体控件（地形工具的组合件）：group key 形如 `door:1`；同组一起移动 / 缩放 / 删除。
// ---------------------------------------------------------------------------

export function groupMembers(doc, group) {
  if (!group) return [];
  return (((doc || {}).birdseye || {}).shapes || [])
    .filter((shape) => shape && shape.group === group);
}

export function groupAabb(doc, group) {
  const members = groupMembers(doc, group);
  return members.length ? unionAabb(members.map((member) => member.aabb)) : null;
}

/** 下一个组号：按同类型已有的最大编号 +1（door:1 → door:2）。 */
export function nextWidgetGroup(doc, type) {
  const prefix = `${String(type || 'widget')}:`;
  let max = 0;
  for (const shape of (((doc || {}).birdseye || {}).shapes || [])) {
    const group = shape && shape.group;
    if (typeof group !== 'string' || !group.startsWith(prefix)) continue;
    const n = Number.parseInt(group.slice(prefix.length), 10);
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return `${prefix}${max + 1}`;
}

/** 一次写入一组构件（地形工具用）：id 顺序接，group 原样挂。 */
export function addShapes(doc, areaId, drafts) {
  if (!doc.birdseye) doc.birdseye = { shapes: [], markers: [] };
  if (!Array.isArray(doc.birdseye.shapes)) doc.birdseye.shapes = [];
  const refs = [];
  for (const draft of Array.isArray(drafts) ? drafts : []) {
    if (!draft || !Array.isArray(draft.aabb) || draft.aabb.length !== 6) continue;
    const id = nextShapeId(doc);
    const shape = {
      id,
      areaId: areaId || '',
      kind: draft.kind || 'prop',
      aabb: draft.aabb.map((value) => roundTo(value)),
      rot: [0, 90, 180, 270].includes(Number(draft.rot)) ? Number(draft.rot) : 0,
      note: draft.note || '',
    };
    if (draft.group) shape.group = String(draft.group);
    doc.birdseye.shapes.push(shape);
    refs.push({ id, type: 'shape' });
  }
  return refs;
}

export function translateGroup(doc, group, delta) {
  const members = groupMembers(doc, group);
  for (const shape of members) {
    shape.aabb = translateAabb(shape.aabb, delta).map((value) => roundTo(value));
  }
  return members.length;
}

/** 整体缩放到新并集：每个成员 AABB 按旧并集 → 新并集线性映射（不做参数化重算）。 */
export function scaleGroupTo(doc, group, aabb) {
  if (!Array.isArray(aabb) || aabb.length !== 6) return false;
  const old = groupAabb(doc, group);
  const members = groupMembers(doc, group);
  if (!old || !members.length) return false;
  return mapGroupMembers(members, old, aabb);
}

/**
 * 从「拖拽开始那一版」缩放：连续拖手柄时，每次都用原始组形状映射到当前目标盒，
 * 避免把上一帧已经缩放过的几何再缩一次。
 * @param {{id:string, union:number[], members:{id:string,aabb:number[]}[]}} base
 */
export function scaleGroupFrom(doc, group, base, aabb) {
  if (!base || base.id !== group || !Array.isArray(base.union) || !Array.isArray(base.members)) return false;
  if (!Array.isArray(aabb) || aabb.length !== 6) return false;
  const shapes = (((doc || {}).birdseye || {}).shapes || []);
  const members = [];
  for (const entry of base.members) {
    const shape = shapes.find((item) => item && item.id === entry.id);
    if (shape) members.push({ shape, aabb: entry.aabb });
  }
  if (!members.length) return false;
  return mapGroupMembers(members.map((entry) => entry.shape), base.union, aabb, members.map((entry) => entry.aabb));
}

function mapGroupMembers(members, old, target, bases = null) {
  const scale = [0, 1, 2].map((axis) => {
    const oldSize = old[axis * 2 + 1] - old[axis * 2];
    const newSize = target[axis * 2 + 1] - target[axis * 2];
    return oldSize > 1e-6 ? newSize / oldSize : 1;
  });
  members.forEach((shape, index) => {
    const box = bases ? bases[index] : shape.aabb;
    const next = [];
    for (let axis = 0; axis < 3; axis += 1) {
      const lo = roundTo(target[axis * 2] + (box[axis * 2] - old[axis * 2]) * scale[axis]);
      let hi = roundTo(target[axis * 2] + (box[axis * 2 + 1] - old[axis * 2]) * scale[axis]);
      if (hi - lo < 0.02) hi = roundTo(lo + 0.02);
      next.push(lo, hi);
    }
    shape.aabb = next;
  });
  return true;
}

export function removeGroup(doc, group) {
  const shapes = ((doc || {}).birdseye || {}).shapes || [];
  let removed = 0;
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    if (shapes[i] && shapes[i].group === group) {
      shapes.splice(i, 1);
      removed += 1;
    }
  }
  return removed;
}

/** 复制整组：新 group key、沿 +X 偏 1 m；返回新组第一件的 ref。 */
export function duplicateGroup(doc, group) {
  const members = groupMembers(doc, group);
  if (!members.length) return null;
  const nextGroup = nextWidgetGroup(doc, String(group).split(':')[0]);
  let first = null;
  for (const member of members) {
    const id = nextShapeId(doc);
    const copy = {
      ...JSON.parse(JSON.stringify(member)),
      id,
      aabb: translateAabb(member.aabb, [1, 0, 0]).map((value) => roundTo(value)),
      group: nextGroup,
    };
    doc.birdseye.shapes.push(copy);
    if (!first) first = { id, type: 'shape', group: nextGroup };
  }
  return first;
}

export function ungroup(doc, group) {
  const members = groupMembers(doc, group);
  for (const shape of members) delete shape.group;
  return members.length;
}

export function removeRef(doc, ref) {  if (ref.type === 'shape') {
    const shapes = (doc.birdseye || {}).shapes || [];
    const idx = shapes.findIndex((s) => s.id === ref.id);
    if (idx < 0) return false;
    shapes.splice(idx, 1);
    return true;
  }
  if (ref.type === 'group') return removeGroup(doc, ref.id) > 0;
  if (ref.type === 'encounter') return removeEncounter(doc, ref.id).ok;
  if (ref.type === 'trigger-zone') return removeTriggerZone(doc, ref.id).ok;
  if (ref.type === 'water') {
    const list = (doc && Array.isArray(doc.waterBodies)) ? doc.waterBodies : [];
    const idx = list.findIndex((item) => item && item.id === ref.id);
    if (idx < 0) return false;
    list.splice(idx, 1);
    return true;
  }
  if (ref.type === 'marker') {
    const markers = (doc.birdseye || {}).markers || [];
    const idx = markers.findIndex((m) => m.id === ref.id);
    if (idx < 0) return false;
    const [marker] = markers.splice(idx, 1);
    removeSummonFromEvents(doc, marker.id);
    cleanupMarkerGroupsOnRemove(doc, marker);
    return true;
  }
  if (ref.type === 'guide') {
    const list = doc && Array.isArray(doc.guides) ? doc.guides : [];
    const idx = list.findIndex((g) => g && g.id === ref.id);
    if (idx < 0) return false;
    list.splice(idx, 1);
    return true;
  }
  return false; // 区域是拓扑骨架，删除走 Agent，不在这里做
}

// ---------------------------------------------------------------------------
// 楼层删除（概括图层级联到白盒）：按楼层 z 收集区域 / 构件 / 标记，并把 level.json
// 里指向这些区域的引用一起清掉，避免删完留下一堆 MISSING_AREA / MISSING_MARKER。
// 这里只负责「计划 / 执行」，备份、确认与落盘由调用方做。
// ---------------------------------------------------------------------------

/** 与 model.levelIndexFor 同口径（带口径：落在 [z, zmax] 内，重叠取 min 最大；带外 -1）。 */
function floorIndexFor(levels, z) {
  return levelIndexFor(levels, z);
}

/** 楼层描述收口：带口径要带上 `zmax`，否则归层会退回「z ≥ 层底」的老算法。 */
function validLevels(levels) {
  return (Array.isArray(levels) ? levels : [])
    .map((level) => {
      const object = level !== null && typeof level === 'object';
      const zmax = object && Number.isFinite(Number(level.zmax)) ? Number(level.zmax) : null;
      return { z: Number(object ? level.z : level), zmax };
    })
    .filter((level) => Number.isFinite(level.z));
}

function emptyRemovalPlan(floors = [], floorZ = [], kind = 'floor') {
  return {
    kind,
    floors,
    floorZ,
    areas: [],
    shapes: [],
    markers: [],
    routeIds: [],
    sceneIds: [],
    sectionIds: [],
    links: 0,
    exits: 0,
    flowNodeIds: [],
    counts: { areas: 0, shapes: 0, markers: 0, links: 0, exits: 0, routes: 0, scenes: 0, sections: 0, flowNodes: 0 },
    empty: true,
  };
}

/**
 * 计划删除若干白盒楼层（0-based levelIndex）。
 * @param {object} doc level.json
 * @param {Array<{z:number,zmax?:number}|number>} levels model.levels（决定 z → 楼层号）
 * @param {number[]} floorIndexes 要删的楼层
 * @returns {object} 计划（不修改 doc）
 */
export function planFloorRemoval(doc, levels, floorIndexes = []) {
  const list = validLevels(levels);
  const wanted = [...new Set((Array.isArray(floorIndexes) ? floorIndexes : [])
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 0 && value < list.length))];
  if (!list.length || !wanted.length) return emptyRemovalPlan([], [], 'floor');
  const floorSet = new Set(wanted);
  const plan = collectRemovalPlan(doc, (z) => floorSet.has(floorIndexFor(list, z)));
  assignItemFloors(plan, list);
  plan.kind = 'floor';
  plan.floors = wanted;
  plan.floorZ = wanted.map((index) => list[index].z);
  plan.empty = !Object.values(plan.counts).some((value) => value > 0);
  return plan;
}

/** 计划删除「不在任何高度带里」的区域 / 构件 / 标记（楼层 = 流程图区间带时才成立）。
 *  区域 / 标记按单 z 判：落在所有区间外即带外；构件按 z 区间判：与所有带都不相交才是带外
 *  （地面 [z-地面厚, z] 与带下限相接算相交，见 2026-12 带外口径）。 */
export function planOutOfBandRemoval(doc, levels) {
  const list = validLevels(levels);
  const bands = list.filter((level) => level.zmax !== null);
  if (!bands.length) return emptyRemovalPlan([], [], 'outOfBand');
  const plan = collectRemovalPlan(doc, (z, zTop) => {
    // 顶面缺失 / 非有限数 → 退回点语义（与按单 z 判一致）。
    const top = Number.isFinite(Number(zTop)) ? Number(zTop) : z;
    return !bands.some((level) => z <= level.zmax && top >= level.z);
  });
  assignItemFloors(plan, list);
  plan.kind = 'outOfBand';
  plan.empty = !Object.values(plan.counts).some((value) => value > 0);
  return plan;
}

/** 流程图节点增删后，只有**真正消失**的区间带才连带删白盒数据。
 *  是否同一条带只认高度范围：删掉中间一条带，原来的 3F 改叫 2F，它的数据仍被新带盖住，
 *  一处都不删；只有新带都不盖住的对象才进计划。没有剩余带（退回区域 z 兜底）时不删。 */
export function planRemovedBandsRemoval(doc, beforeBands, afterBands) {
  const removed = diffBands(beforeBands, afterBands).removed;
  const levels = (Array.isArray(afterBands) ? afterBands : [])
    .map((band) => ({ z: Number(band && band.min), zmax: Number(band && band.max) }))
    .filter((level) => Number.isFinite(level.z) && Number.isFinite(level.zmax));
  if (!removed.length || !levels.length) return emptyRemovalPlan([], [], 'removedBands');
  const plan = planOutOfBandRemoval(doc, levels);
  plan.kind = 'removedBands';
  plan.removedBands = removed;
  return plan;
}

/** 给计划里的每一项标上它归第几层（带外 = -1），弹窗摘要要用。 */
function assignItemFloors(plan, list) {
  for (const item of [...(plan.areas || []), ...(plan.shapes || []), ...(plan.markers || [])]) {
    item.floor = Number.isFinite(Number(item.z)) ? floorIndexFor(list, Number(item.z)) : null;
  }
}

/** 收集要删的区域 / 构件 / 标记 + 引用清理量。`isHit(z, zTop?)` 决定某段 z 是否落在要删的
 *  范围里：区域 / 标记只传 z（点语义），构件传 z 与顶面 zTop（区间语义）。 */
function collectRemovalPlan(doc, isHit) {
  const areaMap = new Map();
  const areas = [];
  for (const area of (doc && doc.areas) || []) {
    if (!area || !Array.isArray(area.aabb) || area.aabb.length !== 6) continue;
    const z = Number(area.aabb[4]);
    if (!Number.isFinite(z)) continue;
    if (!isHit(z)) continue;
    areaMap.set(String(area.id), area);
    areas.push({ id: String(area.id), name: area.name || '', z, floor: null });
  }

  const shapes = [];
  for (const shape of ((doc && doc.birdseye) || {}).shapes || []) {
    if (!shape || !Array.isArray(shape.aabb) || shape.aabb.length !== 6) continue;
    const z = Number(shape.aabb[4]);
    // 顶面缺失（null / undefined / 空串）或非有限数 → 退回按底面 z 的点语义。
    const topRaw = shape.aabb[5];
    const zTop = topRaw === null || topRaw === undefined || topRaw === ''
      ? z
      : (Number.isFinite(Number(topRaw)) ? Number(topRaw) : z);
    const onFloor = Number.isFinite(z) && isHit(z, zTop);
    const inArea = areaMap.has(String(shape.areaId || ''));
    if (!onFloor && !inArea) continue;
    shapes.push({
      id: String(shape.id), kind: shape.kind || 'prop', areaId: String(shape.areaId || ''), z,
      floor: null,
    });
  }

  const markers = [];
  for (const marker of ((doc && doc.birdseye) || {}).markers || []) {
    if (!marker || !Array.isArray(marker.pos) || marker.pos.length !== 3) continue;
    const z = Number(marker.pos[2]);
    const onFloor = Number.isFinite(z) && isHit(z);
    const inArea = areaMap.has(String(marker.areaId || ''));
    if (!onFloor && !inArea) continue;
    markers.push({
      id: String(marker.id), kind: marker.kind || 'label', areaId: String(marker.areaId || ''), z,
      floor: null,
    });
  }

  const markerIds = new Set(markers.map((item) => item.id));
  let links = 0;
  let exits = 0;
  let flowNodes = 0;
  const flowNodeIds = [];
  const topology = (doc && doc.topology) || {};
  for (const link of topology.links || []) {
    if (!link) continue;
    if (areaMap.has(String(link.from)) || areaMap.has(String(link.to))) links += 1;
  }
  for (const exit of topology.exits || []) {
    if (!exit) continue;
    if (areaMap.has(String(exit.node)) || markerIds.has(String(exit.via))) exits += 1;
  }
  for (const node of ((doc && doc.flow) || {}).nodes || []) {
    if (!node || !node.areaId) continue;
    if (!areaMap.has(String(node.areaId))) continue;
    flowNodes += 1;
    flowNodeIds.push(String(node.id));
  }

  // 路线现在是节点序列（points），节点归属区域由位置算出；删区域 / 删楼层不再改路线数据。
  const routePlans = [];
  const scenePlans = [];
  for (const scene of (doc && doc.scenes) || []) {
    if (!scene || !Array.isArray(scene.areas)) continue;
    const nextAreas = scene.areas.filter((id) => !areaMap.has(String(id)));
    if (nextAreas.length === scene.areas.length) continue;
    scenePlans.push({ id: String(scene.id), remove: nextAreas.length === 0, areas: nextAreas });
  }
  const sectionIds = [];
  for (const section of (doc && doc.sections) || []) {
    if (!section) continue;
    if (areaMap.has(String(section.areaId))) sectionIds.push(String(section.id));
  }

  return {
    areas,
    shapes,
    markers,
    routePlans,
    scenePlans,
    sectionIds,
    links,
    exits,
    flowNodeIds,
    counts: {
      areas: areas.length,
      shapes: shapes.length,
      markers: markers.length,
      links,
      exits,
      routes: routePlans.length,
      scenes: scenePlans.length,
      sections: sectionIds.length,
      flowNodes,
    },
  };
}

/** 执行计划（修改 doc）。返回实际删掉的数量。 */
export function applyFloorRemoval(doc, plan) {
  if (!doc || !plan || plan.empty) return plan ? { ...plan.counts } : {};
  const areaIds = new Set((plan.areas || []).map((item) => String(item.id)));
  const shapeIds = new Set((plan.shapes || []).map((item) => String(item.id)));
  const markerIds = new Set((plan.markers || []).map((item) => String(item.id)));
  const sceneIds = new Set((plan.scenePlans || []).filter((item) => item.remove).map((item) => String(item.id)));
  const sectionIds = new Set((plan.sectionIds || []).map((item) => String(item && item.id !== undefined ? item.id : item)));

  doc.areas = (doc.areas || []).filter((area) => !area || !areaIds.has(String(area.id)));
  if (!doc.birdseye) doc.birdseye = { shapes: [], markers: [] };
  doc.birdseye.shapes = (doc.birdseye.shapes || []).filter((shape) => !shape || !shapeIds.has(String(shape.id)));
  doc.birdseye.markers = (doc.birdseye.markers || []).filter((marker) => !marker || !markerIds.has(String(marker.id)));

  if (doc.topology) {
    const topology = doc.topology;
    topology.links = (topology.links || []).filter((link) => link
      && !areaIds.has(String(link.from)) && !areaIds.has(String(link.to)));
    topology.exits = (topology.exits || []).filter((exit) => exit
      && !areaIds.has(String(exit.node)) && !markerIds.has(String(exit.via)));
    if (areaIds.has(String(topology.start))) {
      topology.start = (doc.areas[0] && doc.areas[0].id) || '';
    }
  }

  if (Array.isArray(doc.scenes)) {
    const areaById = new Map((plan.scenePlans || []).map((item) => [String(item.id), item]));
    doc.scenes = doc.scenes.filter((scene) => scene && !sceneIds.has(String(scene.id))).map((scene) => {
      const entry = areaById.get(String(scene.id));
      if (entry) scene.areas = entry.areas;
      return scene;
    });
  }
  if (Array.isArray(doc.sections)) {
    doc.sections = doc.sections.filter((section) => !section || !sectionIds.has(String(section.id)));
  }
  if (doc.flow && Array.isArray(doc.flow.nodes)) {
    for (const node of doc.flow.nodes) {
      if (node && node.areaId && areaIds.has(String(node.areaId))) delete node.areaId;
    }
  }
  return { ...plan.counts };
}

export function duplicateRef(doc, ref) {
  if (ref.type === 'group') return duplicateGroup(doc, ref.id);
  if (ref.type === 'water') {
    const src = findWaterBody(doc, ref.id);
    if (!src) return null;
    if (!Array.isArray(doc.waterBodies)) doc.waterBodies = [];
    const next = JSON.parse(JSON.stringify(src));
    next.id = nextId(doc.waterBodies, 'W');
    const points = waterPointsOf(next);
    if (points) {
      for (const point of points) {
        point[0] = roundTo(Number(point[0]) + 1);
        point[1] = Number(point[1]);
      }
    }
    doc.waterBodies.push(next);
    return { type: 'water', id: next.id };
  }
  if (ref.type !== 'shape') return null;
  const src = findShape(doc, ref.id);
  if (!src) return null;
  const next = {
    ...JSON.parse(JSON.stringify(src)),
    id: nextShapeId(doc),
    aabb: translateAabb(src.aabb, [1, 0, 0]).map((v) => roundTo(v)),
    note: src.note || '',
  };
  doc.birdseye.shapes.push(next);
  return { id: next.id, type: 'shape' };
}

export function setShapeKind(doc, id, kind) {
  const shape = findShape(doc, id);
  if (!shape) return false;
  shape.kind = kind;
  return true;
}

export function setShapeRot(doc, id, rot) {
  const shape = findShape(doc, id);
  if (!shape) return false;
  const allowed = [0, 90, 180, 270];
  shape.rot = allowed.includes(Number(rot)) ? Number(rot) : 0;
  return true;
}

/** 测试用：抽出全部"允许变"的几何，比较两次编辑只动了白名单。 */
export function geometryProjection(doc) {
  return {
    areas: ((doc && doc.areas) || []).map((a) => [a.id, a.aabb]),
    shapes: (((doc && doc.birdseye) || {}).shapes || []).map((s) => [s.id, s.aabb, s.kind, s.rot]),
    markers: (((doc && doc.birdseye) || {}).markers || []).map((m) => [m.id, m.pos]),
    // 触发区（TASK-051）：盒是几何（同样"允许变"），目标 / 条件另算可编辑。
    triggerZones: ((doc && doc.triggerZones) || []).map((zone) => {
      const box = (zone && zone.box) || {};
      return [zone.id, box.center, box.size];
    }),
    // 水域（TASK-062）：path / polygon / width / level 属可编辑几何（同样"允许变"）。
    waterBodies: ((doc && doc.waterBodies) || []).map((body) => [
      body.id, body.kind,
      Array.isArray(body.path) ? body.path.map((pt) => pt.slice()) : null,
      Array.isArray(body.polygon) ? body.polygon.map((pt) => pt.slice()) : null,
      body.width, body.level,
    ]),
  };
}

/** 标记的平铺语义字段（TASK-042 起可编辑）：与 pos 一样不进"不许变"投影。 */
const MARKER_EDITABLE_FIELDS = [
  'pos', 'tier', 'role', 'attackType', 'duties', 'abilityLockNote', 'collectMethod', 'collectType',
  'count', 'ref', 'path', 'patrolMode', 'group', 'trigger',
  'mtype', 'requires', 'fallback', 'state', 'ctype', 'stage', 'precursor',
  'facing', 'reachable', 'note', 'attrs',
];

/** 测试用：抽出"不许变"的语义字段（标记的可编辑字段与位置除外，见 shared/markers.js）。 */
export function semanticProjection(doc) {
  const copy = JSON.parse(JSON.stringify(doc || {}));
  if (copy.meta) {
    delete copy.meta.version;
    delete copy.meta.updatedAt;
  }
  for (const area of copy.areas || []) delete area.aabb;
  for (const shape of ((copy.birdseye || {}).shapes || [])) {
    delete shape.aabb; delete shape.kind; delete shape.rot;
  }
  for (const marker of ((copy.birdseye || {}).markers || [])) {
    for (const key of MARKER_EDITABLE_FIELDS) delete marker[key];
  }
  // 触发区（TASK-051）：位置 / 盒尺寸 / 目标 / 条件都属可编辑，整块不进「不许变」投影。
  delete copy.triggerZones;
  // 水域（TASK-062）：顶层水域标记全部属可编辑，整块不进「不许变」投影。
  delete copy.waterBodies;
  return copy;
}

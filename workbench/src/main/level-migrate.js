// 主进程载入时的旧数据转换（CJS 版；口径与 workbench/src/shared/route-graph.js / guides.js 一致，
// 由 workbench/tests/routes.test.mjs 锁死两边输出相同）。
// 只改内存里的 doc，不改老文件；用户保存时写入新结构。
const GUIDE_LINK_TYPES = ['marker', 'shape', 'water'];
const GUIDE_ROLES = ['attract', 'goal', 'landmark', 'distract'];
const SUMMON_METHOD_PRESETS = [
  '到达此处触发召唤',
  '与宝箱交互触发召唤',
  '启动机关触发召唤',
  '清除上一批后触发召唤',
];

function round3(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return number;
  return Math.floor(number * 1000 + 0.5) / 1000;
}

function vec(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  if (!Number.isFinite(Number(value[0])) || !Number.isFinite(Number(value[1]))) return null;
  return [Number(value[0]), Number(value[1])];
}

function centerOf(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const pos = vec(obj.pos);
  if (pos) {
    const raw = obj.pos;
    const z = Array.isArray(raw) && raw.length >= 3 && raw[2] != null && Number.isFinite(Number(raw[2])) ? Number(raw[2]) : 0;
    return [round3(pos[0]), round3(pos[1]), round3(z)];
  }
  const box = obj.aabb;
  if (Array.isArray(box) && box.length === 6 && box.every((v) => Number.isFinite(Number(v)))) {
    return [round3((Number(box[0]) + Number(box[1])) / 2), round3((Number(box[2]) + Number(box[3])) / 2),
      round3((Number(box[4]) + Number(box[5])) / 2)];
  }
  if (obj.obb && typeof obj.obb === 'object') {
    const c = vec(obj.obb.center);
    if (c) {
      const raw = obj.obb.center;
      const z = Array.isArray(raw) && raw.length >= 3 && raw[2] != null && Number.isFinite(Number(raw[2])) ? Number(raw[2]) : 0;
      return [round3(c[0]), round3(c[1]), round3(z)];
    }
  }
  return null;
}

function waterPos(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const direct = centerOf(obj);
  if (direct) return direct;
  if (Array.isArray(obj.path) && obj.path.length) {
    const pts = obj.path.filter((p) => vec(p));
    if (pts.length) {
      const avg = (values) => values.reduce((a, b) => a + b, 0) / values.length;
      return [round3(avg(pts.map((p) => Number(p[0])))), round3(avg(pts.map((p) => Number(p[1])))),
        round3(avg(pts.map((p) => (p.length >= 3 && p[2] != null && Number.isFinite(Number(p[2])) ? Number(p[2]) : 0))))];
    }
  }
  if (Array.isArray(obj.polygon) && obj.polygon.length) {
    const pts = obj.polygon.filter((p) => vec(p));
    if (pts.length) {
      const avg = (values) => values.reduce((a, b) => a + b, 0) / values.length;
      const level = Number.isFinite(Number(obj.level)) ? Number(obj.level) : 0;
      return [round3(avg(pts.map((p) => Number(p[0])))), round3(avg(pts.map((p) => Number(p[1])))), round3(level)];
    }
  }
  return null;
}

function refPos(doc, ref) {
  if (!ref || typeof ref !== 'object') return null;
  const type = String(ref.type || '');
  const id = String(ref.id || '');
  if (!id) return null;
  const bird = (doc && doc.birdseye) || {};
  if (type === 'marker') {
    const hit = (bird.markers || []).find((item) => item && String(item.id || '') === id);
    return hit ? centerOf(hit) : null;
  }
  if (type === 'shape') {
    const hit = (bird.shapes || []).find((item) => item && String(item.id || '') === id);
    return hit ? centerOf(hit) : null;
  }
  if (type === 'water') {
    const hit = (doc && Array.isArray(doc.waterBodies) ? doc.waterBodies : []).find((item) => item && String(item.id || '') === id);
    return hit ? waterPos(hit) : null;
  }
  return null;
}

// ---------- 网状路线迁移（与 shared/route-graph.js 的 migrateRoutesToGraph 逐值一致）----------

const ROUTE_NODE_KIND_VALUES = ['main', 'secondary', 'capillary', 'special'];

/** 与 route-graph.js 的 num 同一口径。 */
function routeNum(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 与 route-graph.js 的 round3 同一口径（Math.round，不走本文件给引导用的 floor 版）。 */
function routeRound3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

/** 与 route-graph.js 的 nextId 同一口径。 */
function routeNextId(list, prefix, reserved) {
  const re = new RegExp('^' + prefix + '(\\d+)$');
  const used = new Set();
  for (const row of (reserved || [])) {
    const hit = re.exec(String(row));
    if (hit) used.add(Number(hit[1]));
  }
  for (const row of list) {
    const hit = re.exec(String((row && row.id) || ''));
    if (hit) used.add(Number(hit[1]));
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return prefix + n;
}

/** 旧路线折成平面点列：points 优先，其次 areas（区域包围盒中心）。 */
function legacyRoutePoints(doc, route) {
  if (Array.isArray(route.points)) {
    return {
      points: route.points
        .filter((point) => Array.isArray(point) && point.length >= 2
          && routeNum(point[0]) != null && routeNum(point[1]) != null)
        .map((point) => [routeNum(point[0]), routeNum(point[1])]),
      areaIds: [],
    };
  }
  if (!Array.isArray(route.areas)) return { points: [], areaIds: [] };
  const centerById = new Map();
  for (const area of (doc && Array.isArray(doc.areas) ? doc.areas : [])) {
    if (!area || !area.id) continue;
    const box = area.aabb;
    if (!Array.isArray(box) || box.length !== 6) continue;
    centerById.set(String(area.id), [
      routeRound3((Number(box[0]) + Number(box[1])) / 2),
      routeRound3((Number(box[2]) + Number(box[3])) / 2),
    ]);
  }
  const points = [];
  const areaIds = [];
  for (const rawId of route.areas) {
    const id = rawId == null ? '' : String(rawId).trim();
    if (!id) continue;
    const center = centerById.get(id);
    if (!center) continue;
    points.push([center[0], center[1]]);
    areaIds.push(id);
  }
  return { points, areaIds };
}

/**
 * 载入时调用一次：旧 routes[]（points 折线 / areas 区域序列）转成 routeNodes + routeEdges，
 * 引导的 routeId + at 换成 nodeId，emotion[].at 挂到对应节点上。
 * 已经是新结构（routeNodes 是数组）时只清掉遗留 routes，并把还绑 routeId + at 的引导解绑。
 * 原地改 doc，返回是否改动；不改老文件，除非用户保存。
 */
function migrateRoutesToGraph(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  let changed = false;
  if (Array.isArray(doc.routeNodes)) {
    if (Array.isArray(doc.routes)) { delete doc.routes; changed = true; }
    for (const guide of (Array.isArray(doc.guides) ? doc.guides : [])) {
      if (!guide || typeof guide !== 'object' || Array.isArray(guide)) continue;
      if (!('routeId' in guide) && !('at' in guide)) continue;
      delete guide.routeId;
      delete guide.at;
      if (guide.verdict && guide.verdict !== 'pending') guide.verdict = 'pending';
      changed = true;
    }
    return changed;
  }
  if (!Array.isArray(doc.routes)) return false;

  const legacy = doc.routes.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
  const nodes = [];
  const edges = [];
  const nodeIdByRoutePoint = new Map();
  for (const route of legacy) {
    const routeId = String(route.id || '');
    const baseName = String(route.name == null ? '' : route.name).trim();
    const kind = ROUTE_NODE_KIND_VALUES.includes(String(route.kind || '')) ? String(route.kind) : 'main';
    const { points, areaIds } = legacyRoutePoints(doc, route);
    // 旧情绪点：at 可以是节点序号，也可以是区域 id（只有 areas 的老路线）。
    const indexByKey = new Map();
    points.forEach((point, index) => {
      if (!indexByKey.has(String(index))) indexByKey.set(String(index), index);
      const areaId = areaIds[index];
      if (areaId && !indexByKey.has(areaId)) indexByKey.set(areaId, index);
    });
    const emotionByIndex = new Map();
    for (const emo of (Array.isArray(route.emotion) ? route.emotion : [])) {
      if (!emo || typeof emo !== 'object' || Array.isArray(emo)) continue;
      const key = emo.at == null ? '' : String(emo.at).trim();
      const index = indexByKey.get(key);
      if (index == null) continue;
      const label = String(emo.label == null ? '' : emo.label).trim();
      if (!label) continue;
      if (!emotionByIndex.has(index)) emotionByIndex.set(index, []);
      emotionByIndex.get(index).push({ label });
    }
    let prevId = '';
    points.forEach((point, index) => {
      const id = routeNextId(nodes, 'N');
      const emotion = emotionByIndex.get(index) || [];
      nodes.push({
        id,
        kind,
        name: baseName ? `${baseName} ${index + 1}` : `节点 ${id.slice(1)}`,
        pos: [point[0], point[1]],
        start: false,
        end: false,
        emotion,
      });
      nodeIdByRoutePoint.set(`${routeId}#${index}`, id);
      if (prevId) edges.push({ id: routeNextId(edges, 'E'), a: prevId, b: id, oneWay: false });
      prevId = id;
    });
  }
  doc.routeNodes = nodes;
  doc.routeEdges = edges;
  delete doc.routes;
  changed = true;

  for (const guide of (Array.isArray(doc.guides) ? doc.guides : [])) {
    if (!guide || typeof guide !== 'object' || Array.isArray(guide)) continue;
    const routeId = String(guide.routeId || '');
    const at = guide.at;
    const nodeId = Number.isInteger(at) ? nodeIdByRoutePoint.get(`${routeId}#${at}`) : '';
    if (nodeId) guide.nodeId = nodeId;
    else if (guide.verdict && guide.verdict !== 'pending') guide.verdict = 'pending';
    delete guide.routeId;
    delete guide.at;
  }
  return changed;
}

function migrateGuides(doc) {
  let changed = false;
  const guides = doc && Array.isArray(doc.guides) ? doc.guides : [];
  for (const guide of guides) {
    if (!guide || typeof guide !== 'object' || Array.isArray(guide)) continue;
    if (!Array.isArray(guide.links)) continue;
    const children = Array.isArray(guide.children) ? guide.children.slice() : [];
    const seen = new Set();
    for (const child of children) {
      if (child && typeof child === 'object' && child.ref && typeof child.ref === 'object') {
        seen.add(`${child.ref.type || ''}:${child.ref.id || ''}`);
      }
    }
    for (const link of guide.links) {
      if (!link || typeof link !== 'object') continue;
      const type = String(link.type || '');
      const id = String(link.id || '');
      if (!id || !GUIDE_LINK_TYPES.includes(type)) continue;
      const key = `${type}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const pos = refPos(doc, { type, id }) || [0, 0, 0];
      const role = GUIDE_ROLES.includes(String(link.role || '')) ? String(link.role) : 'attract';
      children.push({
        pos: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
        role,
        ref: { type, id },
      });
    }
    guide.children = children;
    delete guide.links;
    changed = true;
  }
  return changed;
}

/** 2026-12-28 怪物改版：取消遭遇战、一个投放点一只、旧尺寸作废、旧 group 文字升成怪物组。 */
function migrateMonsterRefactor(doc) {
  if (!doc || typeof doc !== 'object') return false;
  let changed = false;
  if (Object.prototype.hasOwnProperty.call(doc, 'encounters')) {
    delete doc.encounters;
    changed = true;
  }
  const markers = (doc.birdseye && Array.isArray(doc.birdseye.markers)) ? doc.birdseye.markers : [];
  for (const marker of markers) {
    if (!marker || typeof marker !== 'object' || marker.kind !== 'encounter') continue;
    if (Object.prototype.hasOwnProperty.call(marker, 'encounterId')) { delete marker.encounterId; changed = true; }
    if (Object.prototype.hasOwnProperty.call(marker, 'wave')) { delete marker.wave; changed = true; }
    if (Object.prototype.hasOwnProperty.call(marker, 'size')) { delete marker.size; changed = true; }
    if (Object.prototype.hasOwnProperty.call(marker, 'count')) { delete marker.count; changed = true; }
    if (marker.tier !== 'trigger_summon') {
      if (!marker.bodySize) { marker.bodySize = 't1'; changed = true; }
    }
  }
  // 旧 group 是自由文字（如 G1 / 伏兵组），按名字转成真正的怪物组；一只怪只进一个组。
  const oldGroups = [...new Set(markers
    .filter((marker) => marker && marker.kind === 'encounter' && marker.tier !== 'trigger_summon'
      && typeof marker.group === 'string' && marker.group.trim())
    .map((marker) => marker.group.trim()))];
  if (oldGroups.length) {
    if (!Array.isArray(doc.monsterGroups)) doc.monsterGroups = [];
    const existingIds = new Set(doc.monsterGroups.map((group) => group && group.id));
    const mapped = new Map();
    const nextId = () => {
      let n = 1;
      while (existingIds.has('G' + n)) n += 1;
      existingIds.add('G' + n);
      return 'G' + n;
    };
    for (const oldName of oldGroups) {
      if (doc.monsterGroups.some((group) => group && group.id === oldName)) {
        mapped.set(oldName, oldName);
        continue;
      }
      if (/^G\d+$/.test(oldName) && !existingIds.has(oldName)) {
        doc.monsterGroups.push({ id: oldName, name: '' });
        existingIds.add(oldName);
        mapped.set(oldName, oldName);
      } else {
        const id = nextId();
        doc.monsterGroups.push({ id, name: oldName });
        mapped.set(oldName, id);
      }
    }
    for (const marker of markers) {
      if (!marker || marker.kind !== 'encounter' || marker.tier === 'trigger_summon') continue;
      if (typeof marker.group === 'string' && marker.group.trim()) {
        marker.group = mapped.get(marker.group.trim()) || marker.group.trim();
      }
    }
    changed = true;
  }
  if (Array.isArray(doc.triggerZones)) {
    for (const zone of doc.triggerZones) {
      if (!zone || !Array.isArray(zone.conditions)) continue;
      const before = zone.conditions.length;
      zone.conditions = zone.conditions.filter((cond) => !(cond && cond.kind === 'clear'));
      if (zone.conditions.length !== before) changed = true;
    }
  }
  // 出现方式候选（2026-12-28）：只在关卡第一次出现触发召唤点时写入四条初始项。
  // 已有数组（包括用户删空后的 []）一律保留，绝不自动补种。
  if (!Object.prototype.hasOwnProperty.call(doc, 'summonMethodOptions')
    && markers.some((marker) => marker && marker.kind === 'encounter' && marker.tier === 'trigger_summon')) {
    doc.summonMethodOptions = [...SUMMON_METHOD_PRESETS];
    changed = true;
  }
  return changed;
}

// 怪物设计关联（2026-12-31）：投放点旧单值 dutyType → duties 数组并删 dutyType；
// 设计记录缺 attackType → 补 'melee'。与 shared/monster-rules.js 的 migrateMonsterDesignFields 逐值一致。
const LEGACY_DUTY_VALUES = ['guide', 'show', 'escort', 'drive', 'ability_lock', 'teach'];

function migrateMonsterDesignFields(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  let changed = false;
  const markers = (doc.birdseye && Array.isArray(doc.birdseye.markers)) ? doc.birdseye.markers : [];
  for (const marker of markers) {
    if (!marker || typeof marker !== 'object' || !Object.prototype.hasOwnProperty.call(marker, 'dutyType')) continue;
    const legacy = typeof marker.dutyType === 'string' ? marker.dutyType.trim() : '';
    if (legacy && LEGACY_DUTY_VALUES.includes(legacy) && !Array.isArray(marker.duties)) {
      marker.duties = [legacy];
    }
    delete marker.dutyType;
    changed = true;
  }
  const designs = Array.isArray(doc.monsterDesigns) ? doc.monsterDesigns : [];
  for (const design of designs) {
    if (!design || typeof design !== 'object' || Array.isArray(design)) continue;
    if (typeof design.attackType !== 'string' || !design.attackType.trim()) {
      design.attackType = 'melee';
      changed = true;
    }
  }
  return changed;
}

/** 载入时调用：旧 routes[] → routeNodes / routeEdges；引导 links → children；怪物旧数据清理。返回是否改动。 */
function migrateLevel(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  const a = migrateRoutesToGraph(doc);
  const b = migrateGuides(doc);
  const c = migrateMonsterRefactor(doc);
  const d = migrateMonsterDesignFields(doc);
  return a || b || c || d;
}

module.exports = {
  migrateLevel, migrateRoutesToGraph, migrateGuides, migrateMonsterRefactor, migrateMonsterDesignFields,
  refPos, GUIDE_LINK_TYPES, GUIDE_ROLES,
};

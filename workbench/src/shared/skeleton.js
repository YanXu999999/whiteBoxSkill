// 关卡骨架模式：纯函数层（过滤 / 坡度 / 落点 / 出生点）。
// 不依赖 DOM / Electron，可直接被 node --test 调用。
import { obbAxes } from './obb.js';

/** 骨架模式只显示、只编辑的五类工具。 */
export const SKELETON_TOOL_TYPES = ['room', 'polyroom', 'platform', 'polyplatform', 'corridor'];
/** 骨架模式只显示、只编辑的两类标记。 */
export const SKELETON_MARKER_KINDS = ['spawn', 'checkpoint'];

const DEG = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const DEFAULT_MAX_SLOPE_DEG = 44;
const TOP_EPS = 1e-9;

export function isSkeletonTool(tool) {
  return Boolean(tool) && typeof tool === 'object' && SKELETON_TOOL_TYPES.includes(tool.type);
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = cloneValue(value[key]);
    return out;
  }
  return value;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validAabb(aabb) {
  return Array.isArray(aabb) && aabb.length === 6
    && aabb.every(finiteNumber)
    && aabb[0] <= aabb[1] && aabb[2] <= aabb[3] && aabb[4] <= aabb[5];
}

/** 保留下来的 shapes + markers 的并集包围盒；没有任何可显示的几何时给安全值。 */
function skeletonBounds(shapes, markers) {
  let out = null;
  const add = (box) => {
    if (!out) { out = box.slice(0, 6); return; }
    for (let i = 0; i < 3; i += 1) {
      out[i * 2] = Math.min(out[i * 2], box[i * 2]);
      out[i * 2 + 1] = Math.max(out[i * 2 + 1], box[i * 2 + 1]);
    }
  };
  for (const shape of shapes) {
    if (shape && validAabb(shape.aabb)) add(shape.aabb);
  }
  for (const marker of markers) {
    const p = marker && marker.pos;
    if (!Array.isArray(p) || p.length < 3) continue;
    if (!finiteNumber(p[0]) || !finiteNumber(p[1]) || !finiteNumber(p[2])) continue;
    add([p[0], p[0], p[1], p[1], p[2], p[2]]);
  }
  return out || [0, 0, 0, 0, 0, 0];
}

/** 骨架视图用的模型：只留五类工具、它们的 shapes / groups，以及 spawn / checkpoint。
 *  返回全新对象（不改入参，保留的数组 / 对象也都深拷贝）；其余集合清空、可空对象置 null。 */
export function skeletonModel(model) {
  const src = model && typeof model === 'object' ? model : {};

  const tools = (Array.isArray(src.tools) ? src.tools : [])
    .filter((tool) => isSkeletonTool(tool) && typeof tool.id === 'string' && tool.id)
    .map(cloneValue);
  const toolIds = new Set(tools.map((tool) => tool.id));

  const shapes = (Array.isArray(src.shapes) ? src.shapes : [])
    .filter((shape) => shape && typeof shape.tool === 'string' && toolIds.has(shape.tool))
    .map(cloneValue);

  const markers = (Array.isArray(src.markers) ? src.markers : [])
    .filter((marker) => marker && SKELETON_MARKER_KINDS.includes(marker.kind))
    .map(cloneValue);

  const toolById = new Map(tools.map((tool) => [tool.id, tool]));
  const groups = (Array.isArray(src.groups) ? src.groups : [])
    .filter((group) => group && typeof group.toolId === 'string' && toolIds.has(group.toolId))
    .map((group) => {
      const copy = cloneValue(group);
      // 和 buildModel 一致：组里的 tool 指向同一份 tools 数组里的那个对象。
      copy.tool = toolById.get(copy.toolId) || null;
      return copy;
    });

  const phCounts = {};
  for (const key of Object.keys(src.phCounts && typeof src.phCounts === 'object' ? src.phCounts : {})) {
    phCounts[key] = 0;
  }
  for (const key of ['enemy', 'mechanism', 'scene', 'npc', 'quest']) {
    if (!(key in phCounts)) phCounts[key] = 0;
  }

  return {
    levelId: src.levelId,
    name: src.name,
    version: src.version,
    updatedAt: src.updatedAt,
    schema: src.schema,
    metrics: cloneValue(src.metrics ?? {}),
    legend: cloneValue(src.legend ?? {}),
    legendStyle: cloneValue(src.legendStyle ?? {}),
    view: cloneValue(src.view ?? null),
    legendLabels: cloneValue(src.legendLabels ?? {}),
    snap: src.snap,
    areas: cloneValue(Array.isArray(src.areas) ? src.areas : []),
    shapes,
    markers,
    encounters: [],
    monsterGroups: [],
    monsterDesigns: cloneValue(Array.isArray(src.monsterDesigns) ? src.monsterDesigns : []),
    triggerZones: [],
    waterBodies: [],
    terrain: null,
    preview: null,
    tools,
    groups,
    guideCategories: [],
    guides: [],
    placeholders: [],
    phCounts,
    unregisteredMarkers: [],
    levels: [],
    bands: [],
    bounds: skeletonBounds(shapes, markers),
    issues: [],
    counts: cloneValue(src.counts ?? { P0: 0, P1: 0, P2: 0 }),
  };
}

function tiltDegrees(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    return ((value % 360) + 360) % 360;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return ((n % 360) + 360) % 360;
  }
  return 0;
}

/** 房间 / 平台的地板相对水平面的坡度（0–90°）。没有倾斜返回 0；其它工具类型也返回 0。
 *  口径与 obbAxes 相同：R = Rz(yaw)·Ry(−pitch)·Rx(roll)，地板法向是 w 轴，yaw 不影响坡度。 */
export function roomTiltSlopeDeg(tool) {
  if (!tool || typeof tool !== 'object') return 0;
  if (!['room', 'polyroom', 'platform', 'polyplatform'].includes(tool.type)) return 0;
  const pitch = tiltDegrees(tool.pitch);
  const roll = tiltDegrees(tool.roll);
  if (pitch === 0 && roll === 0) return 0;
  const w = obbAxes({ yaw: 0, pitch, roll })[2];
  const cos = Math.min(1, Math.max(0, Math.abs(w[2])));
  const deg = Math.acos(cos) * RAD_TO_DEG;
  return Math.min(90, Math.max(0, deg));
}

/** 本关上限：直接读 doc.metrics.maxSlopeDeg（度），缺省 / 坏值 44。 */
function maxSlopeDegOf(doc) {
  const raw = doc && doc.metrics ? doc.metrics.maxSlopeDeg : undefined;
  if (raw == null || raw === '') return DEFAULT_MAX_SLOPE_DEG;
  const n = Number(raw);
  return Number.isFinite(n) ? n : DEFAULT_MAX_SLOPE_DEG;
}

/** 角度显示：保留 1 位小数，去掉多余的 .0（52 → "52"，52.46 → "52.5"）。 */
function formatAngle(value) {
  return String(Number(value.toFixed(1)));
}

/** 一个点是否站在某个能站的顶面上（floor / platform）：带 obb 的按局部三轴判，否则按 AABB 判。 */
function onWalkableTop(pos, shapes) {
  if (!Array.isArray(pos)) return false;
  const px = finiteNumber(pos[0]) ? pos[0] : null;
  const py = finiteNumber(pos[1]) ? pos[1] : null;
  const pz = finiteNumber(pos[2]) ? pos[2] : null;
  if (px == null || py == null || pz == null) return false;

  for (const shape of shapes) {
    const obb = shape && shape.obb;
    const usableObb = obb && typeof obb === 'object'
      && Array.isArray(obb.center) && obb.center.length === 3 && obb.center.every(finiteNumber)
      && Array.isArray(obb.size) && obb.size.length === 3 && obb.size.every(finiteNumber)
      && obb.yaw != null && finiteNumber(Number(obb.yaw))
      && obb.pitch != null && finiteNumber(Number(obb.pitch))
      && (obb.roll == null || finiteNumber(Number(obb.roll)));
    if (usableObb) {
      const [u, v, w] = obbAxes(obb);
      const dx = px - obb.center[0];
      const dy = py - obb.center[1];
      const dz = pz - obb.center[2];
      const su = dx * u[0] + dy * u[1] + dz * u[2];
      const sv = dx * v[0] + dy * v[1] + dz * v[2];
      const sw = dx * w[0] + dy * w[1] + dz * w[2];
      if (Math.abs(su) <= obb.size[0] / 2 + 0.05 + TOP_EPS
        && Math.abs(sv) <= obb.size[1] / 2 + 0.05 + TOP_EPS
        && Math.abs(sw - obb.size[2] / 2) <= 0.25 + TOP_EPS) return true;
      continue;
    }
    const aabb = shape && shape.aabb;
    if (!validAabb(aabb)) continue;
    if (px >= aabb[0] - 0.05 - TOP_EPS && px <= aabb[1] + 0.05 + TOP_EPS
      && py >= aabb[2] - 0.05 - TOP_EPS && py <= aabb[3] + 0.05 + TOP_EPS
      && Math.abs(pz - aabb[5]) <= 0.25 + TOP_EPS) return true;
  }
  return false;
}

/** 刻度提醒（只提醒不拦保存）：
 *  - slope：通道逐段坡 / 房间与平台的地板倾斜，超过 metrics.maxSlopeDeg；
 *  - landing：spawn / checkpoint 不落在任何 floor / platform 的顶面上。
 *  顺序：坡度按 tools 顺序（通道按段号升序）在前，落点按 doc.birdseye.markers 顺序在后。 */
export function skeletonWarnings(doc, model = null) {
  const warnings = [];
  const limit = maxSlopeDegOf(doc);
  const docTools = doc && doc.birdseye && Array.isArray(doc.birdseye.tools) ? doc.birdseye.tools : [];
  const tools = model && Array.isArray(model.tools) ? model.tools : docTools;

  for (const tool of tools) {
    if (!isSkeletonTool(tool)) continue;
    if (typeof tool.id !== 'string' || !tool.id) continue;
    if (tool.type === 'corridor') {
      const path = Array.isArray(tool.path) ? tool.path : [];
      const fallbackZ = finiteNumber(tool.z) ? tool.z : null;
      for (let i = 0; i + 1 < path.length; i += 1) {
        const a = path[i];
        const b = path[i + 1];
        if (!Array.isArray(a) || !Array.isArray(b)) continue;
        if (![a[0], a[1], b[0], b[1]].every(finiteNumber)) continue;
        const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!(run > 0)) continue;
        const az = finiteNumber(a[2]) ? a[2] : fallbackZ;
        const bz = finiteNumber(b[2]) ? b[2] : fallbackZ;
        if (az == null || bz == null) continue;
        const angle = Math.atan2(Math.abs(bz - az), run) * RAD_TO_DEG;
        if (angle > limit + TOP_EPS) {
          warnings.push({
            id: `slope:tool:${tool.id}:${i}`,
            kind: 'slope',
            target: { type: 'group', id: `tool:${tool.id}` },
            message: `这段坡 ${formatAngle(angle)}°，上限 ${formatAngle(limit)}°`,
          });
        }
      }
      continue;
    }
    const angle = roomTiltSlopeDeg(tool);
    if (angle > limit + TOP_EPS) {
      warnings.push({
        id: `slope:tool:${tool.id}`,
        kind: 'slope',
        target: { type: 'group', id: `tool:${tool.id}` },
        message: `地板坡度 ${formatAngle(angle)}°，上限 ${formatAngle(limit)}°`,
      });
    }
  }

  const docShapes = doc && doc.birdseye && Array.isArray(doc.birdseye.shapes) ? doc.birdseye.shapes : [];
  const shapeSource = model && Array.isArray(model.shapes) ? model.shapes : docShapes;
  const standable = shapeSource.filter((shape) => shape && (shape.kind === 'floor' || shape.kind === 'platform'));
  const docMarkers = doc && doc.birdseye && Array.isArray(doc.birdseye.markers) ? doc.birdseye.markers : [];
  for (const marker of docMarkers) {
    if (!marker || !SKELETON_MARKER_KINDS.includes(marker.kind)) continue;
    if (onWalkableTop(marker.pos, standable)) continue;
    warnings.push({
      id: `landing:${marker.id}`,
      kind: 'landing',
      target: { type: 'marker', id: marker.id },
      message: '不在地面上',
    });
  }
  return warnings;
}

/** 全工作台已有几条出生点（旧关卡可能有多条）。 */
export function spawnCount(doc) {
  const markers = doc && doc.birdseye && Array.isArray(doc.birdseye.markers) ? doc.birdseye.markers : [];
  let count = 0;
  for (const marker of markers) {
    if (marker && marker.kind === 'spawn') count += 1;
  }
  return count;
}

/** 还能不能再新增出生点：全工作台只允许一个；已有多条的老关卡也不删、不提示，只是不能再加。 */
export function canAddSpawn(doc) {
  return spawnCount(doc) === 0;
}

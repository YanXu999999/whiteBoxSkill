// 内容标记（birdseye.markers[]）跟随宿主（2026-12-19）：
// 房间 / 平台（room / polyroom / platform / polyplatform，四类不含 corridor）被平移、缩放、
// 改参数、绕竖直轴旋转、设倾斜 / 翻滚、删除、复制时，落在它里面的 marker 一起跟着走。
//
// 口径（与 leveltools.js 的宿主挂件联动同一套）：
//   - 「落在宿主里」= 先把世界点逆着当前 tilt（绕 roomTiltPivot、用 roomTiltRotation 的转置）
//     转回「未倾斜」坐标，再做平面判定 + 高度判定：
//       room / polyroom：tool.z − 0.05 ≤ z ≤ tool.z + wallHeight + 0.05
//       platform / polyplatform：tool.z − floorThickness − 0.05 ≤ z ≤ tool.z + 0.3
//   - 平面：矩形类用 planBoxOf（自身盒子 center/width/depth/yaw），多边形类点在多边形内（边界算内）。
//   - 缩放 / 改参数：按改动前后的 toolUnion 做和装饰同一口径的映射
//       x' = after[0] + (x − before[0]) · sx，y' = after[2] + (y − before[2]) · sy，
//       z' = z + (after[4] − before[4])；before 尺寸为 0 时比例取 1。
//   - 平面旋转 / 改 yaw：绕同一个 pivot 转 deg，z 不变；可旋转标记的 facing 也 + deg（0–360）。
//   - 倾斜：按旧 / 新 tilt 的相对旋转 Q新 · Q旧ᵀ 绕旧 pivot 做刚体旋转；facing 不变（二维表达不了三维翻）。
//
// 本文件只依赖纯几何（rotation / room-tilt / marker-facing / geometry），**不 import leveltools.js**，
// 由 leveltools.js 单向 import 这里，避免循环依赖。
// 纯函数：不依赖 DOM / Electron，node --test 可直接调用。

import { roundTo } from './geometry.js';
import { planBoxOf, pointInPlanBox } from './rotation.js';
import { markerRotationOf, normalizeFacingDeg, setMarkerRotation } from './marker-facing.js';
import {
  multiplyMatrices, roomTiltPivot, roomTiltRotation, roomTilted,
  rotatePointAboutPivot, transposeMatrix,
} from './room-tilt.js';

/** 会带动内容标记的四类宿主。 */
export const HOST_FOLLOW_TYPES = Object.freeze(['room', 'polyroom', 'platform', 'polyplatform']);
/** 挂在这些宿主上的门窗 / 窄檐（与 leveltools.hostedTools 同一口径）。 */
const HOSTED_TYPES = ['door', 'mechdoor', 'porch', 'window', 'ledge'];
/** 挂在这些宿主上的装饰 / 剔除（与 leveltools.mountedDecor 同一口径）。 */
const DECOR_HOST_TYPES = ['cylinder', 'cone', 'cube', 'stair', 'deck', 'wall', 'railing', 'cut'];

const EPS = 1e-9;
const Z_EPS = 1e-9;
const WALL_FALLBACK = 3;
const FLOOR_FALLBACK = 0.4;

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isHostType(type) {
  return HOST_FOLLOW_TYPES.includes(String(type || ''));
}

function isHostTool(tool) {
  return Boolean(tool) && isHostType(tool.type);
}

/** [x,y,z] 或带 pos 的 marker → 数值三元组；坏值 → null。 */
function pointOf(point) {
  const raw = Array.isArray(point) ? point : (point && Array.isArray(point.pos) ? point.pos : null);
  if (!raw || raw.length < 3) return null;
  const out = [Number(raw[0]), Number(raw[1]), Number(raw[2])];
  return out.every(Number.isFinite) ? out : null;
}

/** 多边形平面点判定：射线法；边界（含顶点）算内。 */
export function pointInToolPolygon(x, y, polygon) {
  const px = Number(x);
  const py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Array.isArray(polygon)) return false;
  const pts = [];
  for (const p of polygon) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const ax = Number(p[0]);
    const ay = Number(p[1]);
    if (Number.isFinite(ax) && Number.isFinite(ay)) pts.push([ax, ay]);
  }
  if (pts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    // 边界：点在线段上（含端点）→ 算内。
    const dx = xj - xi;
    const dy = yj - yi;
    const len2 = dx * dx + dy * dy;
    if (len2 <= EPS * EPS) continue; // 重合顶点（如首尾闭合点重复）是零长边，别当成「任意点都在边上」。
    const cross = (px - xi) * dy - (py - yi) * dx;
    const len = Math.sqrt(len2);
    if (Math.abs(cross) <= EPS * Math.max(1, len)) {
      const dot = (px - xi) * dx + (py - yi) * dy;
      if (dot >= -EPS && dot <= len2 + EPS) return true;
    }
    const hit = ((yi > py) !== (yj > py))
      && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}

/** 把世界点逆着宿主的 tilt 转回「未倾斜」坐标（没 tilt 原样返回）；坏值 / 缺支点 → null。 */
export function untiltPoint(tool, point) {
  const p = pointOf(point);
  if (!p) return null;
  if (!isHostTool(tool)) return p;
  if (!roomTilted(tool)) return p;
  const pivot = roomTiltPivot(tool);
  if (!pivot) return null;
  const inverse = transposeMatrix(roomTiltRotation(tool));
  return rotatePointAboutPivot(inverse, p, pivot);
}

function wallHeightOf(tool) {
  const h = Number(tool && tool.wallHeight);
  return Number.isFinite(h) && h > 0 ? h : WALL_FALLBACK;
}

function floorThicknessOf(tool) {
  const t = Number(tool && tool.floorThickness);
  return Number.isFinite(t) && t > 0 ? t : FLOOR_FALLBACK;
}

/**
 * 纯函数：世界点是否落在宿主里（含 tilt；边界算内）。
 * @param {object} tool 四类宿主之一
 * @param {[number,number,number]|{pos:number[]}} point 世界点 / marker
 */
export function markerInTool(tool, point) {
  if (!isHostTool(tool)) return false;
  const p = pointOf(point);
  if (!p) return false;
  const q = untiltPoint(tool, p);
  if (!q) return false;
  const z = num(tool.z);
  const roomish = tool.type === 'room' || tool.type === 'polyroom';
  if (roomish) {
    if (q[2] < z - 0.05 - Z_EPS || q[2] > z + wallHeightOf(tool) + 0.05 + Z_EPS) return false;
  } else {
    if (q[2] < z - floorThicknessOf(tool) - 0.05 - Z_EPS || q[2] > z + 0.3 + Z_EPS) return false;
  }
  if (tool.type === 'room' || tool.type === 'platform') {
    const box = planBoxOf(tool);
    return Boolean(box) && pointInPlanBox(box, q);
  }
  return pointInToolPolygon(q[0], q[1], tool.polygon);
}

function resolveTool(doc, toolOrId) {
  if (toolOrId && typeof toolOrId === 'object') return toolOrId;
  const id = String(toolOrId == null ? '' : toolOrId);
  if (!id) return null;
  const tools = (((doc || {}).birdseye || {}).tools);
  if (!Array.isArray(tools)) return null;
  return tools.find((tool) => tool && tool.id === id) || null;
}

function markersOfDoc(doc) {
  const list = (((doc || {}).birdseye || {}).markers);
  return Array.isArray(list) ? list : [];
}

/**
 * 落在某个宿主里的 marker 对象数组（doc 里的原对象引用，不复制）。
 * 非四类宿主 / 找不到 tool / 没有 markers → []。
 */
export function markersInTool(doc, toolOrId) {
  const tool = resolveTool(doc, toolOrId);
  if (!isHostTool(tool)) return [];
  return markersOfDoc(doc).filter((marker) => marker && Array.isArray(marker.pos) && markerInTool(tool, marker.pos));
}

/**
 * 宿主上挂着的所有东西的数量（确认框「还挂着 N 样东西」用）：
 * { markers: 落在这个宿主里的内容标记数, hosted: 门窗 / 窄檐数, decor: 装饰 / 剔除数 }。
 * hosted / decor 与 leveltools.hostedTools / mountedDecor 同一筛选口径。
 */
export function attachedCounts(doc, toolOrId) {
  const tool = resolveTool(doc, toolOrId);
  const id = tool && tool.id;
  let hosted = 0;
  let decor = 0;
  if (id) {
    const tools = (((doc || {}).birdseye || {}).tools);
    for (const item of (Array.isArray(tools) ? tools : [])) {
      if (!item || !item.host || item.host.tool !== id) continue;
      if (HOSTED_TYPES.includes(item.type)) hosted += 1;
      else if (DECOR_HOST_TYPES.includes(item.type)) decor += 1;
    }
  }
  return { markers: markersInTool(doc, tool).length, hosted, decor };
}

// ---------------------------------------------------------------------------
// 变换基元（只改传入的 marker 引用；返回实际动到的个数）
// ---------------------------------------------------------------------------

/** marker 的朝向读取：可旋转 kind 走 marker-facing 口径（含 npc / camera 的 attrs 字段）。 */
function readFacing(marker) {
  const rot = markerRotationOf(marker);
  if (rot != null) return { rotatable: true, value: rot };
  if (marker && typeof marker.facing === 'number' && Number.isFinite(marker.facing)) {
    return { rotatable: false, value: marker.facing };
  }
  return null;
}

function writeFacing(marker, base, deg) {
  if (!base) return;
  if (base.rotatable) {
    setMarkerRotation(marker, base.value + deg);
    return;
  }
  const normalized = normalizeFacingDeg(base.value + deg);
  if (normalized != null) marker.facing = Math.round(normalized * 100) / 100;
}

/** 平移：marker.pos += delta（x / y / z 都加）。 */
export function translateMarkers(markers, delta) {
  if (!Array.isArray(markers) || !markers.length) return 0;
  const dx = num(delta && delta[0]);
  const dy = num(delta && delta[1]);
  const dz = num(delta && delta[2]);
  let n = 0;
  for (const marker of markers) {
    if (!marker || !Array.isArray(marker.pos) || marker.pos.length < 3) continue;
    marker.pos = [
      roundTo(num(marker.pos[0]) + dx),
      roundTo(num(marker.pos[1]) + dy),
      roundTo(num(marker.pos[2]) + dz),
    ];
    n += 1;
  }
  return n;
}

/**
 * 按宿主 union 的前后变化映射 marker 位置（与 remapMountedDecor 同一公式）。
 * before / after 是 [x0,x1,y0,y1,z0,z1]。
 */
export function remapMarkers(markers, before, after) {
  if (!Array.isArray(markers) || !markers.length || !before || !after) return 0;
  const sx0 = num(before[1]) - num(before[0]);
  const sy0 = num(before[3]) - num(before[2]);
  const sx = sx0 > EPS ? (num(after[1]) - num(after[0])) / sx0 : 1;
  const sy = sy0 > EPS ? (num(after[3]) - num(after[2])) / sy0 : 1;
  const dz = num(after[4]) - num(before[4]);
  let n = 0;
  for (const marker of markers) {
    if (!marker || !Array.isArray(marker.pos) || marker.pos.length < 3) continue;
    const x = num(marker.pos[0]);
    const y = num(marker.pos[1]);
    const z = num(marker.pos[2]);
    marker.pos = [
      roundTo(num(after[0]) + (x - num(before[0])) * sx),
      roundTo(num(after[2]) + (y - num(before[2])) * sy),
      roundTo(z + dz),
    ];
    n += 1;
  }
  return n;
}

/** 绕竖直轴（pivot 的 x/y）转 deg：位置转、z 不变、朝向 + deg。 */
export function rotateMarkers(markers, pivot, deg) {
  if (!Array.isArray(markers) || !markers.length || !pivot) return 0;
  const angle = num(deg);
  if (Math.abs(angle) <= EPS) return 0;
  const ox = num(pivot[0]);
  const oy = num(pivot[1]);
  const rad = angle * Math.PI / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let n = 0;
  for (const marker of markers) {
    if (!marker || !Array.isArray(marker.pos) || marker.pos.length < 3) continue;
    const x = num(marker.pos[0]) - ox;
    const y = num(marker.pos[1]) - oy;
    marker.pos = [
      roundTo(ox + x * cos - y * sin),
      roundTo(oy + x * sin + y * cos),
      roundTo(num(marker.pos[2])),
    ];
    writeFacing(marker, readFacing(marker), angle);
    n += 1;
  }
  return n;
}

/**
 * 旋转拖动的 marker 基准快照（captureRotation 时调）：记下此刻每个带内 marker 的位置 / 朝向，
 * 之后 applyRotation 每帧都从这份基准重算（绝对角度），不累积误差、也不受别的宿主重复包含影响。
 */
export function snapshotMarkersForRotation(doc, tools) {
  const out = [];
  const seen = new Set();
  const seenMarkers = new Set();
  for (const tool of (Array.isArray(tools) ? tools : [])) {
    if (!isHostTool(tool) || seen.has(tool)) continue;
    seen.add(tool);
    for (const marker of markersInTool(doc, tool)) {
      if (!marker || seenMarkers.has(marker) || !Array.isArray(marker.pos) || marker.pos.length < 3) continue;
      seenMarkers.add(marker);
      out.push({
        marker,
        x: num(marker.pos[0]),
        y: num(marker.pos[1]),
        z: num(marker.pos[2]),
        facing: readFacing(marker),
      });
    }
  }
  return out;
}

/** 把快照里的 marker 按「基准 → 绕 pivot 转 deg」重算（与 applyRotation 同一 pivot / 角度）。 */
export function applySnapshotsRotation(entries, pivot, deg) {
  if (!Array.isArray(entries) || !entries.length || !pivot) return 0;
  const angle = num(deg);
  const ox = num(pivot[0]);
  const oy = num(pivot[1]);
  const rad = angle * Math.PI / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let n = 0;
  for (const entry of entries) {
    const marker = entry && entry.marker;
    if (!marker || !Array.isArray(marker.pos)) continue;
    const dx = num(entry.x) - ox;
    const dy = num(entry.y) - oy;
    marker.pos = [
      roundTo(ox + dx * cos - dy * sin),
      roundTo(oy + dx * sin + dy * cos),
      roundTo(num(entry.z)),
    ];
    writeFacing(marker, entry.facing, angle);
    n += 1;
  }
  return n;
}

/**
 * 宿主从旧 tilt 改成新 tilt：marker 做相对刚体旋转
 *   p' = P旧 + Q新 · Q旧ᵀ · (p − P旧)
 * 旧 tilt 为 0 时就是 P + Q新·(p − P)，即新几何相对未倾斜几何的刚体旋转；用旧 pivot。
 * facing 不变。oldTool / newTool 都是四类宿主（oldTool 是改角度前的副本）。
 */
export function rotateMarkersByTilt(markers, oldTool, newTool) {
  if (!Array.isArray(markers) || !markers.length || !isHostTool(oldTool) || !isHostTool(newTool)) return 0;
  const pivot = roomTiltPivot(oldTool);
  if (!pivot) return 0;
  const delta = multiplyMatrices(roomTiltRotation(newTool), transposeMatrix(roomTiltRotation(oldTool)));
  let n = 0;
  for (const marker of markers) {
    if (!marker || !Array.isArray(marker.pos) || marker.pos.length < 3) continue;
    const p = pointOf(marker.pos);
    if (!p) continue;
    const q = rotatePointAboutPivot(delta, p, pivot);
    marker.pos = [roundTo(q[0]), roundTo(q[1]), roundTo(q[2])];
    n += 1;
  }
  return n;
}

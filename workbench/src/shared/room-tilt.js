// 房间 / 平台「任意方向转」（2026-12-19 用户拍板）：在原有平面几何（含 yaw）之上，
// 再把整件刚体绕**它自己的 3D 包围盒中心**转（pitch 倾斜 + roll 翻滚）。
//
// 口径（与 obb.js / UE Rotator(roll, pitch, yaw) 完全一致）：
//   R = Rz(yaw) · Ry(−pitch) · Rx(roll)      ← 这件工具自己盒子的朝向
//   Q = Rz(yaw) · Ry(−pitch) · Rx(roll) · Rz(−yaw)  ← 作用在旧几何（yaw 已烘好）上的世界旋转
//   - 矩形类（room / platform）的 pitch / roll 跟着自己的朝向走（yaw 先转好、再在自身局部系里 tilt）；
//   - 自定义房间 / 自定义平台（polyroom / polyplatform）没有 yaw 字段（已烘进 polygon），yaw = 0。
//   - 支点 pivot = 未转时的 3D 包围盒中心：
//       room        (planBoxOf.cx, cy, z + wallHeight / 2)
//       platform    (planBoxOf.cx, cy, z − floorThickness / 2)
//       polyroom    (polygon 包围盒中心, z + wallHeight / 2)
//       polyplatform(polygon 包围盒中心, z − floorThickness / 2)
//   - pitch / roll 都为 0（缺省）时**不进入**新路径：老几何逐值不变。
//
// 被带挂件（门 / 门廊 / 窗 / 窄檐，以及 host 指向这四类宿主的装饰 / 剔除）：
//   先照旧生成自己的 parts（世界坐标、未倾斜），再沿 host 链找到带倾斜的祖先宿主，
//   把整套 parts 按祖先的 Q 绕祖先 pivot 做同一个刚体变换 —— 门仍贴在倾斜的墙上。
//   只继承 tilt（pitch / roll），平移 / 缩放 / 朝向跟随仍走原有机制。
//
// 纯函数：不依赖 DOM / Electron，可直接被 node --test 调用。

import { roundTo } from './geometry.js';
import { normDeg, planBoxOf } from './rotation.js';
import { makeObb, obbAabb } from './obb.js';
import { convexHull, meshAabb } from './local-floor.js';

/** 能倾斜 / 翻滚的四类工具。 */
export const TILT_TOOL_TYPES = ['room', 'polyroom', 'platform', 'polyplatform'];
/** 倾斜后 obb 的 pitch 上限：允许正好躺平（90°）甚至翻过来（180°）。 */
export const ROOM_TILT_PITCH_LIMIT = 180;
const DEG = Math.PI / 180;
const EPS = 1e-9;

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function wallHeightOf(tool) {
  const h = Number(tool && tool.wallHeight);
  return Number.isFinite(h) && h > 0 ? h : 3;
}

function floorThicknessOf(tool) {
  const t = Number(tool && tool.floorThickness);
  return Number.isFinite(t) && t > 0 ? t : 0.4;
}

export function isRoomTiltType(type) {
  return TILT_TOOL_TYPES.includes(String(type || ''));
}

export function isRoomTiltTool(tool) {
  return Boolean(tool) && isRoomTiltType(tool.type);
}

/** 工具上的倾斜 / 翻滚角（缺字段按 0，归一到 (-180, 180]）。 */
export function roomTiltOf(tool) {
  return {
    pitch: normDeg(tool && tool.pitch),
    roll: normDeg(tool && tool.roll),
  };
}

/** 有没有倾斜 / 翻滚（都为 0 → 老路径）。 */
export function roomTilted(tool) {
  const { pitch, roll } = roomTiltOf(tool);
  return Math.abs(pitch) > EPS || Math.abs(roll) > EPS;
}

/** polygon 的平面包围盒中心（polyroom / polyplatform 的支点 x/y）。 */
function polygonCenter(polygon) {
  const pts = Array.isArray(polygon) ? polygon : [];
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (!(x1 >= x0) || !(y1 >= y0)) return null;
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

/**
 * 倾斜支点 = 未转时的 3D 包围盒中心。
 * 非四类 / 缺少几何字段 → null。
 */
export function roomTiltPivot(tool) {
  if (!tool || !isRoomTiltType(tool.type)) return null;
  const z = num(tool.z, 0);
  if (tool.type === 'room' || tool.type === 'platform') {
    const box = planBoxOf(tool);
    if (!box) return null;
    return tool.type === 'room'
      ? [box.cx, box.cy, z + wallHeightOf(tool) / 2]
      : [box.cx, box.cy, z - floorThicknessOf(tool) / 2];
  }
  const center = polygonCenter(tool.polygon);
  if (!center) return null;
  return tool.type === 'polyroom'
    ? [center[0], center[1], z + wallHeightOf(tool) / 2]
    : [center[0], center[1], z - floorThicknessOf(tool) / 2];
}

// ---------------------------------------------------------------------------
// 3x3 旋转矩阵（行主序 [row][col]）与欧拉角互转
// ---------------------------------------------------------------------------

export function identityMatrix() {
  return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
}

/** 3x3 矩阵乘法 a · b（行主序）。 */
export function multiplyMatrices(a, b) {
  const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      out[r][c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c];
    }
  }
  return out;
}

export function transposeMatrix(m) {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

/** 矩阵 × 向量（点 / 向量同一算法：绕原点的线性变换）。 */
export function applyMatrixToPoint(matrix, point) {
  const x = num(point && point[0]);
  const y = num(point && point[1]);
  const z = num(point && point[2]);
  return [
    matrix[0][0] * x + matrix[0][1] * y + matrix[0][2] * z,
    matrix[1][0] * x + matrix[1][1] * y + matrix[1][2] * z,
    matrix[2][0] * x + matrix[2][1] * y + matrix[2][2] * z,
  ];
}

/** 绕 pivot 的刚体旋转：pivot + M · (point − pivot)。 */
export function rotatePointAboutPivot(matrix, point, pivot) {
  const v = applyMatrixToPoint(matrix, [
    num(point && point[0]) - num(pivot && pivot[0]),
    num(point && point[1]) - num(pivot && pivot[1]),
    num(point && point[2]) - num(pivot && pivot[2]),
  ]);
  return [v[0] + num(pivot && pivot[0]), v[1] + num(pivot && pivot[1]), v[2] + num(pivot && pivot[2])];
}

/**
 * {yaw, pitch, roll}（度）→ 3x3 旋转矩阵，列向量 = obbAxes 的 u / v / w。
 * 与 obb.js 的 obbAxes 同一公式：R = Rz(yaw) · Ry(−pitch) · Rx(roll)。
 */
export function rotationFromObbAngles(angles = {}) {
  const yaw = num(angles.yaw) * DEG;
  const pitch = num(angles.pitch) * DEG;
  const roll = num(angles.roll) * DEG;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const u = [cy * cp, sy * cp, sp];
  const v0 = [-sy, cy, 0];
  const w0 = [-cy * sp, -sy * sp, cp];
  const v = [v0[0] * cr + w0[0] * sr, v0[1] * cr + w0[1] * sr, v0[2] * cr + w0[2] * sr];
  const w = [w0[0] * cr - v0[0] * sr, w0[1] * cr - v0[1] * sr, w0[2] * cr - v0[2] * sr];
  return [
    [u[0], v[0], w[0]],
    [u[1], v[1], w[1]],
    [u[2], v[2], w[2]],
  ];
}

/**
 * 3x3 旋转矩阵 → {yaw, pitch, roll}（度，r3），满足 rotationFromObbAngles(结果) ≈ 目标。
 * pitch 取 asin(u.z) ∈ [−90, 90]；pitch = ±90° 的万向锁按「yaw = 0、只解 roll」的等价分解，
 * 结果有限、不 NaN，轴与目标一致。非法矩阵返回 null。
 */
export function matrixToObbAngles(matrix) {
  if (!Array.isArray(matrix) || matrix.length !== 3) return null;
  for (let r = 0; r < 3; r += 1) {
    if (!Array.isArray(matrix[r]) || matrix[r].length < 3) return null;
    for (let c = 0; c < 3; c += 1) if (!Number.isFinite(Number(matrix[r][c]))) return null;
  }
  // 列向量 = 本地 u / v / w。
  const u = [Number(matrix[0][0]), Number(matrix[1][0]), Number(matrix[2][0])];
  const v = [Number(matrix[0][1]), Number(matrix[1][1]), Number(matrix[2][1])];
  const ulen = Math.hypot(u[0], u[1], u[2]);
  if (!(ulen > EPS)) return null;
  u[0] /= ulen; u[1] /= ulen; u[2] /= ulen;
  const sp = Math.max(-1, Math.min(1, u[2]));
  const cosPitch = Math.sqrt(Math.max(0, 1 - sp * sp));
  const pitch = Math.asin(sp) / DEG;
  if (cosPitch < 1e-6) {
    // 万向锁：u 指向 ±Z，yaw 与 roll 只能定一个。取 yaw = 0，用 v 解 roll：
    //   pitch = +90 → v = (−sin r, cos r, 0)；pitch = −90 → v = (sin r, cos r, 0)。
    const sign = sp >= 0 ? 1 : -1;
    const roll = sign > 0 ? Math.atan2(-v[0], v[1]) / DEG : Math.atan2(v[0], v[1]) / DEG;
    return { yaw: 0, pitch: sign * 90, roll: normDeg(roundTo(roll, 3)) };
  }
  const yawDeg = Math.atan2(u[1], u[0]) / DEG;
  const yaw = yawDeg * DEG;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const v0 = [-sy, cy, 0];
  const w0 = [-cy * sp, -sy * sp, cosPitch];
  const cr = v[0] * v0[0] + v[1] * v0[1] + v[2] * v0[2];
  const sr = v[0] * w0[0] + v[1] * w0[1] + v[2] * w0[2];
  const roll = Math.atan2(sr, cr) / DEG;
  return {
    yaw: normDeg(roundTo(yawDeg, 3)),
    pitch: roundTo(pitch, 3),
    roll: normDeg(roundTo(roll, 3)),
  };
}

/**
 * 作用在工具旧几何（yaw 已烘好）上的世界旋转矩阵：
 *   Q = Rz(yaw) · Ry(−pitch) · Rx(roll) · Rz(−yaw)
 * 矩形类 yaw = 自身盒子的 yaw；poly 类 yaw = 0（Q = R）。
 */
export function roomTiltRotation(tool) {
  const { pitch, roll } = roomTiltOf(tool);
  let yaw = 0;
  if (tool && (tool.type === 'room' || tool.type === 'platform')) {
    const box = planBoxOf(tool);
    yaw = box ? num(box.yaw) : normDeg(tool.yaw);
  }
  const r = rotationFromObbAngles({ yaw, pitch, roll });
  if (Math.abs(yaw) < 1e-12) return r;
  return multiplyMatrices(r, rotationFromObbAngles({ yaw: -yaw }));
}

// ---------------------------------------------------------------------------
// host 链：被带挂件继承倾斜
// ---------------------------------------------------------------------------

function toolIdOfHost(tool) {
  const host = tool && tool.host;
  if (!host) return '';
  if (typeof host === 'string') return host;
  if (typeof host === 'object' && host.tool != null) return String(host.tool);
  return '';
}

function findToolIn(doc, id) {
  const list = (((doc || {}).birdseye || {}).tools);
  if (!Array.isArray(list) || !id) return null;
  return list.find((item) => item && item.id === id) || null;
}

/**
 * 这个工具物化时要套用的倾斜刚体变换列表（按施加顺序：先近宿主、再外宿主）。
 * - 四类工具：只有自己带 tilt 才返回 [自己的变换]；
 * - 被带挂件（门窗 / 窄檐 / 装饰 / 剔除 …）：沿 host 链往上找带 tilt 的四类祖先；
 *   没有倾斜宿主 → 空数组（老路径逐值不变）。
 * 每项：{ id, matrix, pivot, pitch, roll }。
 */
export function roomTiltTransformsOf(doc, tool) {
  if (!tool) return [];
  if (isRoomTiltTool(tool)) {
    if (!roomTilted(tool)) return [];
    const pivot = roomTiltPivot(tool);
    if (!pivot) return [];
    const angles = roomTiltOf(tool);
    const matrix = roomTiltRotation(tool);
    return [{ id: tool.id, matrix, pivot, pitch: angles.pitch, roll: angles.roll }];
  }
  const out = [];
  const seen = new Set();
  if (tool.id) seen.add(String(tool.id));
  let hostId = toolIdOfHost(tool);
  while (hostId && !seen.has(hostId)) {
    seen.add(hostId);
    const host = findToolIn(doc, hostId);
    if (!host) break;
    if (isRoomTiltTool(host) && roomTilted(host)) {
      const pivot = roomTiltPivot(host);
      if (pivot) {
        const angles = roomTiltOf(host);
        out.push({
          id: host.id,
          matrix: roomTiltRotation(host),
          pivot,
          pitch: angles.pitch,
          roll: angles.roll,
        });
      }
    }
    hostId = toolIdOfHost(host);
  }
  return out;
}

function partBox(item) {
  if (!item) return null;
  if (item.obb && Array.isArray(item.obb.center) && Array.isArray(item.obb.size)) {
    return {
      center: item.obb.center.slice(0, 3).map(Number),
      size: item.obb.size.slice(0, 3).map(Number),
      matrix: rotationFromObbAngles(item.obb),
    };
  }
  const a = item.aabb;
  if (!Array.isArray(a) || a.length !== 6) return null;
  const v = a.map(Number);
  if (!v.every(Number.isFinite)) return null;
  return {
    center: [(v[0] + v[1]) / 2, (v[2] + v[3]) / 2, (v[4] + v[5]) / 2],
    size: [Math.abs(v[1] - v[0]), Math.abs(v[3] - v[2]), Math.abs(v[5] - v[4])],
    matrix: identityMatrix(),
  };
}

/** 单个 part 依次套用若干 {matrix, pivot}：轴对齐盒先当 obb（center / size / 单位阵）再转。 */
export function tiltPartByTransforms(item, transforms) {
  if (!item || !Array.isArray(transforms) || !transforms.length) return item;
  if (item.mesh && Array.isArray(item.mesh.v) && Array.isArray(item.mesh.t)) {
    let verts = item.mesh.v.map((p) => [Number(p[0]), Number(p[1]), Number(p[2])]);
    for (const t of transforms) {
      if (!t || !t.matrix || !t.pivot) continue;
      verts = verts.map((p) => rotatePointAboutPivot(t.matrix, p, t.pivot));
    }
    const mesh = { v: verts, t: item.mesh.t.map((tri) => tri.slice()) };
    const next = { ...item, mesh, aabb: meshAabb(mesh) };
    delete next.obb;
    if (Array.isArray(item.plan) && item.plan.length >= 3) {
      next.plan = convexHull(verts.map((p) => [p[0], p[1]]));
    }
    return next;
  }
  const box = partBox(item);
  if (!box) return item;
  let center = box.center;
  let matrix = box.matrix;
  for (const t of transforms) {
    if (!t || !t.matrix || !t.pivot) continue;
    center = rotatePointAboutPivot(t.matrix, center, t.pivot);
    matrix = multiplyMatrices(t.matrix, matrix);
  }
  const angles = matrixToObbAngles(matrix);
  if (!angles) return item;
  const size = box.size.map((value) => (Number.isFinite(value) && value > 0 ? value : 0.001));
  const obb = makeObb({
    center,
    size,
    yaw: angles.yaw,
    pitch: angles.pitch,
    roll: angles.roll,
    pitchLimit: ROOM_TILT_PITCH_LIMIT,
  });
  if (!obb) return item;
  return { ...item, obb, aabb: obbAabb(obb) };
}

/** parts 批量套用同一组倾斜变换；transforms 为空时原样返回（同一数组，逐值不变）。 */
export function applyTiltTransformsToParts(parts, transforms) {
  if (!Array.isArray(parts) || !parts.length || !Array.isArray(transforms) || !transforms.length) return parts;
  return parts.map((item) => tiltPartByTransforms(item, transforms));
}

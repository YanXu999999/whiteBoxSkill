// 剔除（cut）：贴在墙面上的竖向矩形，或贴在地板面上的水平矩形。矩形范围内的墙 / 栏杆 / 地板被挖掉，
// 移走或删掉剔除，被挖掉的部分按原参数恢复（持续起作用，不是一次性删除）。
//
// 口径（2026-12-16 用户拍板）：
//   - 矩形在墙面上：宽沿墙、高竖直，像开窗一样只挖掉有高度的那一块；
//   - 所有墙和栏杆都算：房间 / 自定义房间 / 通道侧墙、独立墙、独立栏杆、墙换成的栏杆、桥的侧墙与栏杆；
//   - 剔除绑定在被剔墙 / 栏杆所属的宿主上（房间类型 / 通道 / 桥 / 断桥 / 窄檐），随宿主移动、缩放、旋转、删除；
//   - 剔除矩形本身是工作台里的一个可选构件（shape.kind = cut），只用于工作台编辑，不进构建包 / UE。
//   - 2026-12-17：水平矩形也作用在「房间 / 自定义房间 / 矩形平台 / 自定义平台」的地板与「装饰·平台」（deck）的台板上；
//     这类剔除记录 `plane: 'floor'`（老记录没有这个字段 = 'wall' 墙面）。floor 的 center[2] 记地板顶面标高，
//     width × height 两个尺寸都在平面内（height 是地板的第二方向，不是竖直高度）。
//
// 纯函数：不依赖 DOM / Electron，可直接被 node --test 调用。

import { makeObb, obbAabb, obbAxes } from './obb.js';
import { clipPolyToRect, meshAabb, meshFromTrianglePoints, polygonSignedArea2, prismMesh } from './local-floor.js';
import { normDeg } from './rotation.js';

export const CUT_KIND = 'cut';
/** 剔除所在的面：墙面上的竖向矩形 / 地板上的水平矩形。 */
export const CUT_PLANE_WALL = 'wall';
export const CUT_PLANE_FLOOR = 'floor';
/** 剔除体积沿自身法向的厚度（米，居中）：够穿透所有墙（≤0.6 m）和栏杆（≤0.3 m）。 */
export const CUT_DEPTH = 1.2;
/** 剔除矩形的最小宽 / 高（米）。 */
export const CUT_MIN_SIZE = 0.2;
export const CUT_DEFAULT_WIDTH = 1.2;
export const CUT_DEFAULT_HEIGHT = 1.2;
/** 工作台里剔除标记的薄片厚度（米），只为可点选 / 可看见。 */
export const CUT_PANEL_THICKNESS = 0.04;
/** 能作为剔除绑定宿主的构件类型（与 leveltools.MOUNT_HOST_TYPES 同口径，这里单列避免循环依赖）。 */
export const CUT_HOST_TYPES = [
  'room', 'polyroom', 'platform', 'polyplatform',
  'corridor', 'bridge', 'brokenbridge', 'ledge', 'deck',
];
/** 能被剔除的 shape.kind：墙与栏杆。 */
export const CUT_TARGET_KINDS = ['wall', 'railing'];
/** 能被剔除的地板件 shape.kind（房间 / 平台的地板是 floor，装饰·平台的台板是 platform）。 */
export const CUT_FLOOR_PART_KINDS = ['floor', 'platform'];
/** 有「可剔除地板」的工具类型：房间类型四件 + 装饰·平台。通道 / 桥 / 窄檐 / 楼梯不在此列。 */
export const CUT_FLOOR_OWNER_TYPES = ['room', 'polyroom', 'platform', 'polyplatform', 'deck'];

const EPS = 1e-6;
const MIN_TILE = 0.02;
const DEG = Math.PI / 180;

function r3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function isNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function vecSub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalized(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-9 ? [v[0] / len, v[1] / len, v[2] / len] : null;
}

/** 一个合法的剔除工具记录（缺字段 / 旧数据不合法 = 不生效）。 */
export function isCutTool(tool) {
  if (!tool || tool.type !== CUT_KIND) return false;
  if (tool.plane != null && tool.plane !== CUT_PLANE_WALL && tool.plane !== CUT_PLANE_FLOOR) return false;
  if (!Array.isArray(tool.center) || tool.center.length < 3) return false;
  if (!tool.center.slice(0, 3).every((v) => Number.isFinite(Number(v)))) return false;
  if (!Number.isFinite(Number(tool.width)) || !(Number(tool.width) > 0)) return false;
  if (!Number.isFinite(Number(tool.height)) || !(Number(tool.height) > 0)) return false;
  return Number.isFinite(Number(tool.yaw) || 0);
}

/** 剔除所在的面：老记录没有 plane 字段 → 墙面。 */
export function cutPlaneOf(tool) {
  return tool && tool.plane === CUT_PLANE_FLOOR ? CUT_PLANE_FLOOR : CUT_PLANE_WALL;
}

export function isFloorCutTool(tool) {
  return Boolean(tool) && cutPlaneOf(tool) === CUT_PLANE_FLOOR;
}

/** 地板剔除矩形在平面内是否包含这个点（自身的宽 / 深方向，边界算内）。 */
export function floorCutContainsPlanPoint(tool, x, y) {
  if (!isFloorCutTool(tool)) return false;
  const frame = cutFrameOf(tool);
  if (!frame) return false;
  const px = Number(x);
  const py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
  const dx = px - frame.center[0];
  const dy = py - frame.center[1];
  const along = dx * frame.u[0] + dy * frame.u[1];
  const across = dx * frame.v[0] + dy * frame.v[1];
  return Math.abs(along) <= frame.width / 2 + 1e-6 && Math.abs(across) <= frame.height / 2 + 1e-6;
}

/** (x,y) 落在哪些地板剔除洞口里 → 这些洞口所在的台面顶标高的最大值；没有返回 null。 */
export function floorCutTopAt(tools, x, y) {
  let top = null;
  for (const tool of Array.isArray(tools) ? tools : []) {
    if (!tool || tool.type !== 'cut' || !isFloorCutTool(tool)) continue;
    if (!floorCutContainsPlanPoint(tool, x, y)) continue;
    const z = Number(tool.center && tool.center[2]);
    if (!Number.isFinite(z)) continue;
    if (top == null || z > top) top = z;
  }
  return top;
}

/**
 * 剔除矩形的自身平面基。
 * - 墙面（默认）：u 沿宽（墙上方向）、v 平面法向、w 竖直向上；height = 竖直高。
 * - 地板：u 沿宽、v 沿地板第二方向（平面内）、w 竖直向上（地板法向）；height = 平面内第二个尺寸。
 */
export function cutFrameOf(tool) {
  if (!tool) return null;
  const c = Array.isArray(tool.center) ? tool.center.map(Number) : null;
  if (!c || c.length < 3 || !c.slice(0, 3).every(Number.isFinite)) return null;
  const yaw = Number(tool.yaw) || 0;
  const rad = yaw * DEG;
  const u = [Math.cos(rad), Math.sin(rad), 0];
  const v = [-Math.sin(rad), Math.cos(rad), 0];
  const w = [0, 0, 1];
  return {
    center: [c[0], c[1], c[2]],
    yaw: normDeg(yaw),
    plane: cutPlaneOf(tool),
    u,
    v,
    w,
    width: Math.max(0.01, Number(tool.width) || 0),
    height: Math.max(0.01, Number(tool.height) || 0),
    depth: CUT_DEPTH,
  };
}

/**
 * 剔除矩形在工作台里的可见薄片（shape.kind = cut）。
 * 墙面：宽 × 0.04 × 高，沿墙朝向；地板：宽 × 深 × 0.04 的水平薄片，贴在顶面之上。
 */
export function cutPanelObb(tool) {
  const frame = cutFrameOf(tool);
  if (!frame) return null;
  if (frame.plane === CUT_PLANE_FLOOR) {
    return makeObb({
      center: [frame.center[0], frame.center[1], frame.center[2] + CUT_PANEL_THICKNESS / 2],
      size: [frame.width, frame.height, CUT_PANEL_THICKNESS],
      yaw: frame.yaw,
      pitch: 0,
    });
  }
  return makeObb({
    center: frame.center,
    size: [frame.width, CUT_PANEL_THICKNESS, frame.height],
    yaw: frame.yaw,
    pitch: 0,
  });
}

/** 山体缺口（3b-3a）的可见薄片：平面尺寸 width × height → 水平薄片（宽 × 深 × 0.04），贴在
 *  山体底面（tool.center[2]）之上。只有宿主是山体（isMountainCutTool）时才走这里；其它剔除照旧 cutPanelObb。 */
export function mountainCutPanelObb(tool) {
  const frame = cutFrameOf(tool);
  if (!frame) return null;
  return makeObb({
    center: [frame.center[0], frame.center[1], frame.center[2] + CUT_PANEL_THICKNESS / 2],
    size: [frame.width, frame.height, CUT_PANEL_THICKNESS],
    yaw: frame.yaw,
    pitch: 0,
  });
}

/** 剔除的显示 / 拉伸手柄的平面基（渲染层用）：山体缺口（3b-3a）按水平面给（等价地板剔除的
 *  plane='floor' 口径：宽沿 u、深沿 v，都在平面内），其它剔除原样返回 cutFrameOf。
 *  不改 cutFrameOf / cutPanelObb 的既有返回，非山体剔除逐值不变。 */
export function cutFrameWithHost(tool, hostTool) {
  const frame = cutFrameOf(tool);
  if (!frame) return null;
  if (isMountainCutTool(tool, hostTool)) return { ...frame, plane: CUT_PLANE_FLOOR };
  return frame;
}

/** 剔除的「穿透盒」：center + u/v/w 三轴 + half 三半长（墙面剔除用；地板剔除走平面裁剪）。 */
export function cutBoxOf(tool) {
  const frame = cutFrameOf(tool);
  if (!frame) return null;
  if (frame.plane === CUT_PLANE_FLOOR) {
    return {
      center: frame.center,
      axes: [frame.u, frame.v, frame.w],
      half: [frame.width / 2, frame.height / 2, CUT_DEPTH / 2],
    };
  }
  return {
    center: frame.center,
    axes: [frame.u, frame.v, frame.w],
    half: [frame.width / 2, CUT_DEPTH / 2, frame.height / 2],
  };
}

/** 地板剔除：在这个「地板件自己的平面基」里，把剔除矩形投上去切成最多四块。 */
function subtractFloorCutFromParts(parts, cut, cutTag, opts) {
  const frame = cutFrameOf(cut);
  if (!frame || frame.plane !== CUT_PLANE_FLOOR) return parts;
  const hostId = cut.host && cut.host.tool ? String(cut.host.tool) : '';
  const ownerId = opts && opts.ownerId != null ? String(opts.ownerId) : '';
  if (ownerId && hostId && hostId !== ownerId) return parts;
  const hostBoundHere = Boolean(ownerId && hostId && hostId === ownerId);
  const out = [];
  for (const part of parts) {
    if (!part || !CUT_FLOOR_PART_KINDS.includes(part.kind)) {
      out.push(part);
      continue;
    }
    // 2026-12-26：三角网格地面（自定义房间精确地面 / 局部调整后的面片）按平面轮廓裁，
    // 不能落进下面的「按 aabb 拆四盒」——那会把斜边 / L 形轮廓变成整块方盒。
    if (part.mesh) {
      if (String(part.key || '').startsWith('floor:link:')) {
        out.push(...cutLinkMeshByRect(part, frame, cutTag));
        continue;
      }
      const cutPieces = cutFlatMeshFloorPart(part, frame, cutTag, hostBoundHere);
      out.push(...cutPieces);
      continue;
    }
    const partAabb = Array.isArray(part.aabb) ? part.aabb.map(Number) : null;
    if (!partAabb || partAabb.length !== 6) {
      out.push(part);
      continue;
    }
    // 没绑定宿主的自由地板剔除按「顶面标高落在板厚范围内」找地板；绑定了这份宿主的直接算它自己的地板。
    if (!hostBoundHere) {
      const z = Number(frame.center[2]);
      if (!(z >= partAabb[4] - 1e-4 && z <= partAabb[5] + 1e-4)) {
        out.push(part);
        continue;
      }
    }
    const partBox = boxOfPart(part);
    if (!partBox) {
      out.push(part);
      continue;
    }
    const [u, v, w] = partBox.axes;
    const m = partBox.center;
    const [hu, hv, hw] = partBox.half;
    const spanAlong = (axis) => {
      const pc = dot(m, axis);
      const ph = boxRadius(partBox, axis);
      const cc = dot(frame.center, axis);
      const ch = Math.abs(dot(frame.u, axis)) * frame.width / 2
        + Math.abs(dot(frame.v, axis)) * frame.height / 2;
      return [Math.max(pc - ph, cc - ch) - pc, Math.min(pc + ph, cc + ch) - pc];
    };
    const [rawLoU, rawHiU] = spanAlong(u);
    const [rawLoV, rawHiV] = spanAlong(v);
    const loU = clamp(rawLoU, -hu, hu);
    const hiU = clamp(rawHiU, -hu, hu);
    const loV = clamp(rawLoV, -hv, hv);
    const hiV = clamp(rawHiV, -hv, hv);
    if (!(hiU - loU > 1e-4) || !(hiV - loV > 1e-4)) {
      out.push(part);
      continue;
    }
    // 在「沿宽 × 第二方向」里挖掉 [loU,hiU] × [loV,hiV] → 最多四块：左、右、中下、中上。
    const rects = [];
    if (loU > -hu + MIN_TILE) rects.push([-hu, loU, -hv, hv]);
    if (hu - hiU > MIN_TILE) rects.push([hiU, hu, -hv, hv]);
    if (loV > -hv + MIN_TILE) rects.push([loU, hiU, -hv, loV]);
    if (hv - hiV > MIN_TILE) rects.push([loU, hiU, hiV, hv]);
    if (!rects.length) continue;   // 整件都在剔除范围里：这一件消失。
    const changed = !(rects.length === 1
      && Math.abs(rects[0][0] + hu) < 1e-4 && Math.abs(rects[0][1] - hu) < 1e-4
      && Math.abs(rects[0][2] + hv) < 1e-4 && Math.abs(rects[0][3] - hv) < 1e-4);
    if (!changed) {
      out.push(part);
      continue;
    }
    rects.forEach((rect, tileIndex) => {
      const [a, b, c0, c1] = rect;
      const uLen = b - a;
      const vLen = c1 - c0;
      if (uLen < MIN_TILE || vLen < MIN_TILE) return;
      const cu = (a + b) / 2;
      const cv = (c0 + c1) / 2;
      const key = `${part.key}:${cutTag}-${tileIndex}`;
      if (partBox.obb) {
        const center = [
          r3(m[0] + u[0] * cu + v[0] * cv),
          r3(m[1] + u[1] * cu + v[1] * cv),
          r3(m[2] + u[2] * cu + v[2] * cv),
        ];
        const obb = makeObb({
          center,
          size: [r3(uLen), r3(vLen), r3(hw * 2)],
          yaw: partBox.obb.yaw,
          pitch: partBox.obb.pitch,
          roll: Number(partBox.obb.roll) || 0,
        });
        if (!obb) return;
        out.push({ key, kind: part.kind, aabb: obbAabb(obb), obb });
      } else {
        const aabb = worldAabbOfLocalBox(partBox, u, v, w, cu, cv, 0, uLen / 2, vLen / 2, hw);
        out.push({ key, kind: part.kind, aabb });
      }
    });
  }
  return out;
}

/** 连接面（单层三角面）挖洞：逐三角裁进矩形，不补厚度（它本来就是一层地面）。 */
function cutLinkMeshByRect(part, frame, cutTag) {
  const keep = [part];
  const mesh = part && part.mesh;
  if (!mesh || !Array.isArray(mesh.v) || !Array.isArray(mesh.t)) return keep;
  const w = Number(frame.width) || 0; const h = Number(frame.height) || 0;
  if (!(w > 0 && h > 0)) return keep;
  const cx = Number(frame.center[0]); const cy = Number(frame.center[1]);
  const toLocal = (p) => [
    (p[0] - cx) * frame.u[0] + (p[1] - cy) * frame.u[1],
    (p[0] - cx) * frame.v[0] + (p[1] - cy) * frame.v[1],
    p[2],
  ];
  const toWorld = (p) => [cx + p[0] * frame.u[0] + p[1] * frame.v[0],
    cy + p[0] * frame.u[1] + p[1] * frame.v[1], p[2]];
  const rect = [-w / 2, w / 2, -h / 2, h / 2];
  const clip3 = (poly, axis, bound, keepGreater) => {
    const inside = (p) => (keepGreater ? p[axis] >= bound - 1e-7 : p[axis] <= bound + 1e-7);
    const out = [];
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i]; const b = poly[(i + 1) % poly.length];
      const ia = inside(a); const ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) {
        const den = b[axis] - a[axis];
        if (Math.abs(den) > 1e-12) {
          const t = (bound - a[axis]) / den;
          out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
        }
      }
    }
    return out;
  };
  const triPoints = [];
  for (const tri of mesh.t) {
    let poly = tri.map((i) => toLocal(mesh.v[i]));
    poly = clip3(poly, 0, rect[0], true);
    poly = clip3(poly, 0, rect[1], false);
    poly = clip3(poly, 1, rect[2], true);
    poly = clip3(poly, 1, rect[3], false);
    if (poly.length < 3) continue;
    for (let i = 1; i + 1 < poly.length; i += 1) {
      triPoints.push([toWorld(poly[0]), toWorld(poly[i]), toWorld(poly[i + 1])]);
    }
  }
  if (!triPoints.length) return [];
  const outMesh = meshFromTrianglePoints(triPoints);
  if (!outMesh.t.length) return [];
  const box = meshAabb(outMesh);
  for (const i of [0, 2, 4]) {
    if (box[i + 1] - box[i] < 1e-4) { box[i] *= 1 - 1e-5; box[i + 1] += 0.0005; }
  }
  return [{ key: `${part.key}:${cutTag}-surface`, kind: part.kind, aabb: box, mesh: outMesh }];
}

/** 按挖洞矩形自身的朝向裁平面轮廓（支持斜放的洞；返回世界坐标的 inside / outside 多边形）。 */
function splitPlanByCutFrame(plan, frame) {
  const w = Number(frame.width) || 0;
  const h = Number(frame.height) || 0;
  if (!(w > 0 && h > 0)) return null;
  const cx = Number(frame.center[0]);
  const cy = Number(frame.center[1]);
  const u = frame.u; const v = frame.v;
  const toLocal = (p) => [
    (p[0] - cx) * u[0] + (p[1] - cy) * u[1],
    (p[0] - cx) * v[0] + (p[1] - cy) * v[1],
  ];
  const toWorld = (p) => [cx + p[0] * u[0] + p[1] * v[0], cy + p[0] * u[1] + p[1] * v[1]];
  const split = clipPolyToRect(plan.map(toLocal), [-w / 2, w / 2, -h / 2, h / 2]);
  return {
    inside: split.inside.map(toWorld),
    outside: split.outside.map((poly) => poly.map(toWorld)),
  };
}

/**
 * 2026-12-26：三角网格地面挖洞——只处理「水平顶面 + 2D 轮廓」的网格块；
 * 按轮廓裁洞（保持斜边 / L 形），不动斜坡或竖直连接面（那些暂时原样保留）。
 */
function cutFlatMeshFloorPart(part, frame, cutTag, hostBoundHere) {
  const keep = [part];
  const mesh = part && part.mesh;
  const plan = part && Array.isArray(part.plan) ? part.plan.map((p) => [Number(p[0]), Number(p[1])]) : null;
  if (!mesh || !plan || plan.length < 3) return keep;
  const top = Number(part.aabb && part.aabb[5]);
  const bottom = Number(part.aabb && part.aabb[4]);
  if (!Number.isFinite(top) || !Number.isFinite(bottom)) return keep;
  if (!hostBoundHere) {
    const z = Number(frame.center[2]);
    if (!(z >= bottom - 1e-4 && z <= top + 1e-4)) return keep;
  }
  // 只有顶面全在同一高度的网格块（原 / 水平地面）走这里；有坡度的平面顶面走后面的斜坡裁法。
  if (!mesh.v.every((p) => Math.abs(Number(p[2]) - top) < 1e-6 || Math.abs(Number(p[2]) - bottom) < 1e-6)) {
    return cutSlopedMeshFloorPart(part, frame, cutTag, hostBoundHere);
  }
  const split = splitPlanByCutFrame(plan, frame);
  if (!split) return keep;
  if (!(Math.abs(polygonSignedArea2(split.inside)) > 1e-7)) return keep;
  const thickness = Math.max(0.01, top - bottom);
  const out = [];
  split.outside.forEach((poly, index) => {
    if (Math.abs(polygonSignedArea2(poly)) < 1e-7) return;
    const cutMesh = prismMesh(poly.map((p) => [p[0], p[1], top]), thickness);
    if (!cutMesh || !cutMesh.t.length) return;
    out.push({
      key: `${part.key}:${cutTag}-${index}`,
      kind: part.kind,
      aabb: meshAabb(cutMesh),
      mesh: cutMesh,
      plan: poly,
    });
  });
  return out;
}

/** 有坡度的平面顶面（局部倾斜后的整块地面）：求顶面平面 → 按轮廓裁洞 → 按平面 z 重建棱柱。 */
function cutSlopedMeshFloorPart(part, frame, cutTag, hostBoundHere) {
  const keep = [part];
  const mesh = part && part.mesh;
  const plan = part && Array.isArray(part.plan) ? part.plan.map((p) => [Number(p[0]), Number(p[1])]) : null;
  if (!mesh || !plan || plan.length < 3) return keep;
  const topTris = [];
  for (const tri of mesh.t) {
    const a = mesh.v[tri[0]]; const b = mesh.v[tri[1]]; const c = mesh.v[tri[2]];
    const nz = (Number(b[0]) - Number(a[0])) * (Number(c[1]) - Number(a[1]))
      - (Number(b[1]) - Number(a[1])) * (Number(c[0]) - Number(a[0]));
    if (nz > 1e-8) topTris.push([a, b, c]);
  }
  if (!topTris.length) return keep;
  const [a0, b0, c0] = topTris[0];
  const ux = b0[0] - a0[0]; const uy = b0[1] - a0[1]; const uz = b0[2] - a0[2];
  const vx = c0[0] - a0[0]; const vy = c0[1] - a0[1]; const vz = c0[2] - a0[2];
  const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
  if (Math.abs(nz) < 1e-9) return keep;
  const planeZ = (x, y) => a0[2] - (nx * (x - a0[0]) + ny * (y - a0[1])) / nz;
  const onPlane = (p) => Math.abs(Number(p[2]) - planeZ(p[0], p[1])) < 0.01;
  if (!topTris.every((tri) => tri.every(onPlane))) return keep;
  // 板厚：找与顶面顶点同 XY 的下面那层点，取最小的 z 差（= 竖向板厚）。
  let thickness = Infinity;
  for (const tri of topTris) for (const p of tri) {
    for (const q of mesh.v) {
      if (Math.abs(q[0] - p[0]) < 1e-6 && Math.abs(q[1] - p[1]) < 1e-6 && q[2] < p[2] - 1e-6) {
        thickness = Math.min(thickness, p[2] - q[2]);
      }
    }
  }
  if (!(thickness > 1e-4) || !Number.isFinite(thickness)) return keep;
  const split = splitPlanByCutFrame(plan, frame);
  if (!split) return keep;
  if (!(Math.abs(polygonSignedArea2(split.inside)) > 1e-7)) return keep;
  const out = [];
  split.outside.forEach((poly, index) => {
    if (Math.abs(polygonSignedArea2(poly)) < 1e-7) return;
    const topPts = poly.map((p) => [p[0], p[1], planeZ(p[0], p[1])]);
    const cutMesh = prismMesh(topPts, thickness);
    if (!cutMesh || !cutMesh.t.length) return;
    out.push({ key: `${part.key}:${cutTag}-${index}`, kind: part.kind,
      aabb: meshAabb(cutMesh), mesh: cutMesh, plan: poly });
  });
  return out.length ? out : keep;
}

/** 一个墙 / 栏杆件（part）自身的盒：有 obb 用 obb 三轴；AABB 件用它的「沿墙轴」提示或长短边判断。 */
function boxOfPart(part) {
  if (!part) return null;
  if (part.obb) {
    const axes = obbAxes(part.obb);
    const size = part.obb.size;
    return {
      center: part.obb.center.map(Number),
      axes,
      half: [Math.max(0.001, size[0] / 2), Math.max(0.001, size[1] / 2), Math.max(0.001, size[2] / 2)],
      obb: part.obb,
    };
  }
  const a = Array.isArray(part.aabb) ? part.aabb.map(Number) : null;
  if (!a || a.length !== 6) return null;
  const dx = a[1] - a[0];
  const dy = a[3] - a[2];
  const dz = a[5] - a[4];
  if (!(dx > 0) || !(dy > 0) || !(dz > 0)) return null;
  // wallPartsAabb 会在件上留一个不可枚举的沿墙轴提示（斜 / 短残段也能认对方向）。
  const alongX = part.wallAxis === 'y' ? false : (part.wallAxis === 'x' ? true : dx >= dy);
  const u = alongX ? [1, 0, 0] : [0, 1, 0];
  const v = alongX ? [0, 1, 0] : [-1, 0, 0];
  const w = [0, 0, 1];
  return {
    center: [(a[0] + a[1]) / 2, (a[2] + a[3]) / 2, (a[4] + a[5]) / 2],
    axes: [u, v, w],
    half: alongX ? [dx / 2, dy / 2, dz / 2] : [dy / 2, dx / 2, dz / 2],
    obb: null,
  };
}

function boxRadius(box, axis) {
  let sum = 0;
  for (let i = 0; i < 3; i += 1) sum += box.half[i] * Math.abs(dot(box.axes[i], axis));
  return sum;
}

/** 两个任意朝向盒是否相交（分离轴：6 个面法向 + 9 个棱叉积）。 */
function boxesOverlap(a, b) {
  const axes = [...a.axes, ...b.axes];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      const axis = normalized(cross(a.axes[i], b.axes[j]));
      if (axis) axes.push(axis);
    }
  }
  const d = vecSub(b.center, a.center);
  for (const axis of axes) {
    if (!axis) continue;
    const dist = Math.abs(dot(d, axis));
    if (dist > boxRadius(a, axis) + boxRadius(b, axis) + 1e-5) return false;
  }
  return true;
}

function worldAabbOfLocalBox(partBox, u, v, w, cu, cv, cw, hu, hv, hw) {
  const c = partBox.center;
  const out = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const center = c[i] + u[i] * cu + v[i] * cv + w[i] * cw;
    const extent = Math.abs(u[i]) * hu + Math.abs(v[i]) * hv + Math.abs(w[i]) * hw;
    out[i * 2] = r3(center - extent);
    out[i * 2 + 1] = r3(center + extent);
  }
  return out;
}

/**
 * 用一条剔除矩形去切一批已经物化好的件。
 * 墙面剔除只切 kind = wall / railing（在「沿墙 × 竖直」平面里减）；
 * 地板剔除只切 kind = floor / platform（在「沿宽 × 第二方向」平面里减，整块板厚一起穿透）。
 * 每个件在它自己的平面里减去剔除矩形，剩余部分仍是矩形件（盒子 / 带朝向盒）。
 * 不被切到的件原样返回（key / 几何逐值不变）。
 *
 * @param {Array<object>} parts 物化出来的件 {key,kind,aabb,obb?}
 * @param {object} cut 剔除工具记录
 * @param {number|string} cutTag 这次剔除的稳定标记（用于拼新件 key）
 * @param {{ownerId?:string}} [opts] 正在被切的宿主工具 id（地板剔除按它把「绑给别的宿主的剔除」跳过）
 */
export function subtractCutFromParts(parts, cut, cutTag = 'c', opts = {}) {
  if (!cutFrameOf(cut)) return parts;
  if (cutPlaneOf(cut) === CUT_PLANE_FLOOR) return subtractFloorCutFromParts(parts, cut, cutTag, opts);
  const cutBox = cutBoxOf(cut);
  if (!cutBox || !Array.isArray(parts) || !parts.length) return parts;
  const out = [];
  for (const part of parts) {
    if (!part || !CUT_TARGET_KINDS.includes(part.kind)) {
      out.push(part);
      continue;
    }
    const partBox = boxOfPart(part);
    if (!partBox || !boxesOverlap(partBox, cutBox)) {
      out.push(part);
      continue;
    }
    const [u, v, w] = partBox.axes;
    const m = partBox.center;
    // 两个盒在剔除件自身 u / w 轴上的投影交集（再裁回本件自己的范围）。
    const spanAlong = (axis) => {
      const pc = dot(m, axis);
      const ph = boxRadius(partBox, axis);
      const cc = dot(cutBox.center, axis);
      const ch = boxRadius(cutBox, axis);
      return [Math.max(pc - ph, cc - ch) - pc, Math.min(pc + ph, cc + ch) - pc];
    };
    const [rawLoU, rawHiU] = spanAlong(u);
    const [rawLoW, rawHiW] = spanAlong(w);
    const hu = partBox.half[0];
    const hv = partBox.half[1];
    const hw = partBox.half[2];
    const loU = clamp(rawLoU, -hu, hu);
    const hiU = clamp(rawHiU, -hu, hu);
    const loW = clamp(rawLoW, -hw, hw);
    const hiW = clamp(rawHiW, -hw, hw);
    if (!(hiU - loU > 1e-4) || !(hiW - loW > 1e-4)) {
      out.push(part);
      continue;
    }
    // 在「沿墙 × 高」里挖掉 [loU,hiU] × [loW,hiW] → 最多四块：左、右、中下、中上。
    const rects = [];
    if (loU > -hu + MIN_TILE) rects.push([-hu, loU, -hw, hw]);
    if (hu - hiU > MIN_TILE) rects.push([hiU, hu, -hw, hw]);
    if (loW > -hw + MIN_TILE) rects.push([loU, hiU, -hw, loW]);
    if (hw - hiW > MIN_TILE) rects.push([loU, hiU, hiW, hw]);
    if (!rects.length) continue;   // 整件都在剔除范围里：这一件消失。
    const changed = !(rects.length === 1
      && Math.abs(rects[0][0] + hu) < 1e-4 && Math.abs(rects[0][1] - hu) < 1e-4
      && Math.abs(rects[0][2] + hw) < 1e-4 && Math.abs(rects[0][3] - hw) < 1e-4);
    if (!changed) {
      out.push(part);
      continue;
    }
    rects.forEach((rect, tileIndex) => {
      const [a, b, c0, c1] = rect;
      const uLen = b - a;
      const wLen = c1 - c0;
      if (uLen < MIN_TILE || wLen < MIN_TILE) return;
      const cu = (a + b) / 2;
      const cw = (c0 + c1) / 2;
      const key = `${part.key}:${cutTag}-${tileIndex}`;
      if (partBox.obb) {
        const center = [
          r3(m[0] + u[0] * cu + w[0] * cw),
          r3(m[1] + u[1] * cu + w[1] * cw),
          r3(m[2] + u[2] * cu + w[2] * cw),
        ];
        const obb = makeObb({
          center,
          size: [r3(uLen), r3(hv * 2), r3(wLen)],
          yaw: partBox.obb.yaw,
          pitch: partBox.obb.pitch,
          roll: Number(partBox.obb.roll) || 0,
        });
        if (!obb) return;
        out.push({ key, kind: part.kind, aabb: obbAabb(obb), obb });
      } else {
        const aabb = worldAabbOfLocalBox(partBox, u, v, w, cu, 0, cw, uLen / 2, hv, wLen / 2);
        out.push({ key, kind: part.kind, aabb });
      }
    });
  }
  return out;
}

/** 依次用全部剔除工具切一批件。 */
export function applyCutTools(cuts, parts, opts = {}) {
  const list = (Array.isArray(cuts) ? cuts : []).filter(isCutTool);
  if (!list.length) return parts;
  let out = parts;
  list.forEach((cut, index) => {
    out = subtractCutFromParts(out, cut, `c${index}`, opts);
  });
  return out;
}

/**
 * 从一个被点中的墙面 / 地板 shape 给出它的平面基与绑定宿主（2D / 3D 创建剔除时用）。
 * @param {object} shape 模型里的 shape（{kind,aabb,obb?,tool?}）
 * @param {Array<object>} tools 关卡工具记录（找宿主用）
 * @returns {null|object} 墙面：plane='wall' + height；地板：plane='floor' + depth / thickness / top。
 */
export function cutTargetFromShape(shape, tools = []) {
  if (!shape) return null;
  const a = Array.isArray(shape.aabb) ? shape.aabb.map(Number) : null;
  if (!a || a.length !== 6) return null;
  const list = Array.isArray(tools) ? tools : [];
  if (CUT_FLOOR_PART_KINDS.includes(shape.kind)) {
    const owner = list.find((item) => item && item.id === shape.tool) || null;
    if (!owner || !CUT_FLOOR_OWNER_TYPES.includes(owner.type)) return null;
    if (owner.type === 'deck' ? shape.kind !== 'platform' : shape.kind !== 'floor') return null;
    let cx;
    let cy;
    let yaw;
    let length;
    let depth;
    let thickness;
    if (shape.obb) {
      const axes = obbAxes(shape.obb);
      if (Math.abs(axes[2][2]) < 0.99) return null;   // 不是水平的地板面（斜面不走地板剔除）
      cx = Number(shape.obb.center[0]);
      cy = Number(shape.obb.center[1]);
      yaw = normDeg(Math.atan2(axes[0][1], axes[0][0]) * (180 / Math.PI));
      length = Number(shape.obb.size[0]);
      depth = Number(shape.obb.size[1]);
      thickness = Number(shape.obb.size[2]);
    } else {
      cx = (a[0] + a[1]) / 2;
      cy = (a[2] + a[3]) / 2;
      yaw = 0;
      length = a[1] - a[0];
      depth = a[3] - a[2];
      thickness = a[5] - a[4];
    }
    if (!(length > 0) || !(depth > 0) || !(thickness > 0) || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
    return {
      plane: 'floor',
      center: [cx, cy, a[5]],
      yaw,
      length,
      depth,
      thickness,
      top: a[5],
      z0: a[4],
      z1: a[5],
      hostId: owner.id,
      ownerId: owner.id,
      ownerType: owner.type,
      kind: shape.kind,
    };
  }
  // 山体（3b-3a）：宿主是 type === 'mountain' 的工具时，目标平面 = 山体底面（水平面，u = X、v = Y）。
  // 放在墙 / 栏杆 / 地板两个分支之后，不影响它们的返回值；plane: 'mountain' 只在这个临时目标对象里用，
  // 不写进工具条目（validate_layout 的 cut.plane 只认 wall / floor）。
  if (shape.kind === 'mountain') {
    const owner = list.find((item) => item && item.id === shape.tool) || null;
    if (!owner || owner.type !== 'mountain') return null;
    const cx = (a[0] + a[1]) / 2;
    const cy = (a[2] + a[3]) / 2;
    const baseZ = a[4];
    const length = a[1] - a[0];
    const depth = a[3] - a[2];
    const height = a[5] - a[4];
    if (![cx, cy, baseZ, length, depth, height].every(Number.isFinite)) return null;
    if (!(length > 0) || !(depth > 0) || !(height > 0)) return null;
    return {
      plane: 'mountain',
      center: [cx, cy, baseZ],
      yaw: 0,
      length,
      depth,
      height,
      z0: a[4],
      z1: a[5],
      hostId: owner.id,
      ownerId: owner.id,
      ownerType: 'mountain',
      kind: 'mountain',
    };
  }
  if (!CUT_TARGET_KINDS.includes(shape.kind)) return null;
  let center;
  let yaw;
  let length;
  let thickness;
  let height;
  if (shape.obb) {
    const axes = obbAxes(shape.obb);
    const u = axes[0];
    center = shape.obb.center.map(Number);
    yaw = normDeg(Math.atan2(u[1], u[0]) * (180 / Math.PI));
    length = Number(shape.obb.size[0]) || Math.hypot(a[1] - a[0], a[3] - a[2]);
    thickness = Math.max(0.01, Number(shape.obb.size[1]) || 0.02);
    height = Math.max(0.01, Number(shape.obb.size[2]) || (a[5] - a[4]));
  } else {
    const dx = a[1] - a[0];
    const dy = a[3] - a[2];
    const dz = a[5] - a[4];
    const alongX = dx >= dy;
    yaw = alongX ? 0 : 90;
    center = [(a[0] + a[1]) / 2, (a[2] + a[3]) / 2, (a[4] + a[5]) / 2];
    length = alongX ? dx : dy;
    thickness = alongX ? dy : dx;
    height = dz;
  }
  if (!(length > 0) || !(height > 0) || !center.every(Number.isFinite)) return null;
  const owner = list.find((item) => item && item.id === shape.tool) || null;
  let hostId = '';
  if (owner) {
    if (CUT_HOST_TYPES.includes(owner.type)) hostId = owner.id;
    else if (owner.type === 'wall' || owner.type === 'railing') {
      const host = owner.host && list.find((item) => item && item.id === owner.host.tool);
      if (host && CUT_HOST_TYPES.includes(host.type)) hostId = host.id;
    }
  }
  return {
    plane: 'wall',
    center,
    yaw,
    length,
    thickness,
    height,
    z0: a[4],
    z1: a[5],
    hostId,
    ownerId: owner ? owner.id : '',
    ownerType: owner ? owner.type : '',
    kind: shape.kind,
  };
}

/** 能作为「山体剔除」宿主的工具类型。 */
export const CUT_MOUNTAIN_HOST_TYPES = ['mountain'];

/** 这条剔除是不是挂在山体上的（host 指向 type==='mountain' 的工具）。 */
export function isMountainCutTool(tool, hostTool) {
  if (!tool || typeof tool !== 'object' || tool.type !== 'cut') return false;
  if (!hostTool || typeof hostTool !== 'object') return false;
  if (!CUT_MOUNTAIN_HOST_TYPES.includes(hostTool.type)) return false;
  if (!tool.host || tool.host.tool == null || hostTool.id == null || hostTool.id === '') return false;
  return Boolean(tool.host.tool === hostTool.id);
}

/** 把一条山体剔除映射成生成器的 cuts 条目：{ cx, cy, yaw, w, h, depth }；不合法返回 null。 */
export function mountainCutOf(tool) {
  if (!tool || typeof tool !== 'object') return null;
  const center = Array.isArray(tool.center) ? tool.center : null;
  if (!center || center.length < 2) return null;
  const rawCx = center[0];
  const rawCy = center[1];
  if (rawCx === null || rawCx === undefined || rawCx === '' || typeof rawCx === 'boolean') return null;
  if (rawCy === null || rawCy === undefined || rawCy === '' || typeof rawCy === 'boolean') return null;
  const cx = Number(rawCx);
  const cy = Number(rawCy);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  const rawW = tool.width;
  const rawH = tool.height;
  if (rawW === null || rawW === undefined || rawW === '' || typeof rawW === 'boolean') return null;
  if (rawH === null || rawH === undefined || rawH === '' || typeof rawH === 'boolean') return null;
  const w = Number(rawW);
  const h = Number(rawH);
  if (!Number.isFinite(w) || !(w > 0)) return null;
  if (!Number.isFinite(h) || !(h > 0)) return null;
  const rawYaw = tool.yaw || 0;
  const yaw = Number(rawYaw);
  if (!Number.isFinite(yaw)) return null;
  let depth;
  if (tool.depth === undefined || tool.depth === null || tool.depth === Infinity) {
    depth = Infinity;
  } else {
    const d = Number(tool.depth);
    if (!Number.isFinite(d) || !(d > 0)) return null;
    depth = d;
  }
  return { cx, cy, yaw, w, h, depth };
}

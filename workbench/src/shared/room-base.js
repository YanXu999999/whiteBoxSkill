// 房间类型（房间 / 自定义房间 / 矩形平台 / 自定义平台）新建时的**基础高度**（2026-12-13 用户口径）。
//
// 三档，从上往下：
//   ① 初始点击位置下面有能站的平面 —— 房间 / 平台地面、桥面、窄檐、立方体 / 圆柱顶面 → 取最高的那块顶面；
//      斜面（坡道 / 楼梯 / 斜板）不算，倾斜 / 翻滚过的立方体 / 圆柱顶面也不算（与装饰叠放同一口径）。
//   ② 点空 / 点中的不是能站的面 → **当前选中层的层底**（楼层条选 2F 就按 2F 的 z）；
//   ③ 没选层（选中「全部」）或关卡没有楼层数据 → **1F**；连 1F 都没有 → 0。
//
// 与 2026-12-12 的落点规则分开：那条「同层最低地面 / 区域底面」的兜底继续给通道 / 桥 / 装饰用，
// 房间类型不再走它 —— 点空就是「这一层的层底」，不是「贴同层最低地面」。
//
// 纯函数：不依赖 DOM / Electron / three，可直接被 node --test 调用。
import { roundTo } from './geometry.js';
import { pointInObbPlan } from './obb.js';
import { decorShapeTilted } from './decor-rotation.js';
import { GROUND_SURFACE_KINDS, GROUND_STACK_KINDS, isStandSurface } from './leveltools.js';

/** 房间类型四件：左栏「房间类型」分组。 */
export const ROOMTYPE_IDS = ['room', 'polyroom', 'platform', 'polyplatform'];

export function isRoomTypeTool(id) {
  return ROOMTYPE_IDS.includes(String(id || ''));
}

/** 初始点击位置下面算数的平面：能站的承托面 + 可叠放的装饰平顶。 */
const ROOM_GROUND_KINDS = new Set([...GROUND_SURFACE_KINDS, ...GROUND_STACK_KINDS]);

/** 初始点击位置：`{x, y}` 或 `[x, y]`；坏值返回 null（当作没点中）。 */
export function pointOf(value) {
  if (Array.isArray(value)) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  if (value && typeof value === 'object') {
    const x = Number(value.x);
    const y = Number(value.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  return null;
}

/** 这块面在平面上盖不盖住点：有 obb 用俯视投影，否则用 aabb（边界算内）。 */
function coversPoint(shape, x, y) {
  if (shape.obb) return pointInObbPlan(shape.obb, x, y);
  const a = shape.aabb;
  return x >= a[0] - 1e-6 && x <= a[1] + 1e-6 && y >= a[2] - 1e-6 && y <= a[3] + 1e-6;
}

/** 能站的平面：地面 / 平台 / 桥 / 窄檐（斜面排除）+ 立方体 / 圆柱顶面（倾斜排除）。 */
function isRoomGround(shape) {
  const kind = String(shape.kind || '');
  if (!ROOM_GROUND_KINDS.has(kind)) return false;
  if (GROUND_SURFACE_KINDS.includes(kind)) return isStandSurface(shape);
  return !decorShapeTilted(shape);
}

/** 点下面最高的那块能站的面；没有返回 null。 */
export function roomGroundAt(shapes, point) {
  const p = pointOf(point);
  if (!p) return null;
  let best = null;
  for (const shape of Array.isArray(shapes) ? shapes : []) {
    if (!shape || !Array.isArray(shape.aabb) || shape.aabb.length !== 6) continue;
    if (!isRoomGround(shape)) continue;
    if (!coversPoint(shape, p.x, p.y)) continue;
    const top = Number(shape.aabb[5]);
    if (!Number.isFinite(top)) continue;
    if (!best || top > best.z + 1e-6) best = { z: top, kind: String(shape.kind || ''), shapeId: String(shape.id || '') };
  }
  return best ? { z: roundTo(best.z), kind: best.kind, shapeId: best.shapeId } : null;
}

/** 选中层的层底：选中「全部」/ 越界时按 1F；关卡没有楼层数据 → 0。 */
export function selectedLevelBaseZ(levels, levelIndex) {
  const list = Array.isArray(levels) ? levels : [];
  const index = Number.isInteger(levelIndex) && levelIndex >= 0 && list[levelIndex] ? levelIndex : 0;
  const level = list[index] || null;
  const z = level && Number.isFinite(Number(level.z)) ? Number(level.z) : 0;
  return { z: roundTo(z), levelIndex: level ? index : -1 };
}

/**
 * 房间类型新建的基础高度。
 * @param {{shapes?: Array<object>, levels?: Array<{z:number}>, levelIndex?: number,
 *          point?: {x:number,y:number}|number[]|null}} input
 *        point = 初始点击位置（2D 鼠标按下那一点 / 3D 命中点；折线工具取第一点）
 * @returns {{z:number, from:'surface'|'level'|'first', shapeId?:string, levelIndex?:number}}
 *        from：surface = 点中了能站的面；level = 选中层 / 1F 的层底；first = 没有楼层数据，0
 */
export function roomBaseZ(input = {}) {
  const shapes = Array.isArray(input.shapes) ? input.shapes : [];
  const surface = roomGroundAt(shapes, input.point);
  if (surface) return { z: surface.z, from: 'surface', shapeId: surface.shapeId };
  const base = selectedLevelBaseZ(input.levels, input.levelIndex);
  return { z: base.z, from: base.levelIndex >= 0 ? 'level' : 'first', levelIndex: base.levelIndex };
}

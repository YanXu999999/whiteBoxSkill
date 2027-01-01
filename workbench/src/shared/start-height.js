// 通道起点的「按第一点点中的构件定高度」（2026-12-13 用户口径）。
//
// 视口底部按 TAB 切换两个模式：
//   ground（默认）：只认能站上去的承托面 —— 房间 / 平台地面、桥面、窄檐、立方体 / 圆柱顶面；
//                  口径与 walkableTopFor / decorGround / isStandSurface 完全一致（斜面不当落点面）。
//   any：任意组件都算（墙顶、圆锥、门窗、栏杆……）；带坡度的面按「落点那一处」的面上高度算，
//        不拿 aabb 顶面（那是坡顶）冒充整块面。
//
// 点空了、或者这一件在当前模式里不算数 → 返回 null，调用方照老规矩落到这一层地面。
//
// 纯函数：不依赖 DOM / Electron / three，可直接被 node --test 调用。
import { roundTo } from './geometry.js';
import { obbAxes, pointInObbPlan } from './obb.js';
import { GROUND_SURFACE_KINDS, GROUND_STACK_KINDS } from './leveltools.js';

export const START_HEIGHT_MODE_GROUND = 'ground';
export const START_HEIGHT_MODE_ANY = 'any';
export const START_HEIGHT_MODES = [START_HEIGHT_MODE_GROUND, START_HEIGHT_MODE_ANY];

/** 「地面」模式认的构件种类：与「能站的承托面 + 可叠放平顶」同一张表。 */
const GROUND_START_KINDS = new Set([...GROUND_SURFACE_KINDS, ...GROUND_STACK_KINDS]);

/** 外部值收成两个合法模式（坏值一律当 ground）。 */
export function startHeightMode(value) {
  return value === START_HEIGHT_MODE_ANY ? START_HEIGHT_MODE_ANY : START_HEIGHT_MODE_GROUND;
}

/** 视口底部提示里的模式名（只给界面用，不写进关卡数据）。 */
export function startHeightModeLabel(mode) {
  return startHeightMode(mode) === START_HEIGHT_MODE_ANY ? '以任意组件判断高度' : '仅以地面判断高度';
}

/**
 * 带坡度的面上，平面点 (x, y) 那一处的顶面高度。
 * 顶面 = obb 本地 +w 那一面（板顶）；点不在这块面的平面范围内时返回 null（调用方退回 aabb 顶面）。
 */
function slopedTopZAt(shape, x, y) {
  const obb = shape && shape.obb;
  if (!obb || !Number.isFinite(Number(obb.pitch)) || Math.abs(Number(obb.pitch)) <= 0.01) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (!Array.isArray(obb.center) || !Array.isArray(obb.size)) return null;
  const [u, v, w] = obbAxes(obb);
  const hx = Number(obb.size[0]) / 2;
  const hy = Number(obb.size[1]) / 2;
  const hz = Number(obb.size[2]) / 2;
  if (![hx, hy, hz].every((n) => Number.isFinite(n))) return null;
  // 顶面中心 = 盒心 + 半个高沿法向
  const cx = Number(obb.center[0]) + hz * w[0];
  const cy = Number(obb.center[1]) + hz * w[1];
  const det = u[0] * v[1] - u[1] * v[0];
  if (!(Math.abs(det) > 1e-9)) return null;
  const dx = x - cx;
  const dy = y - cy;
  const a = (dx * v[1] - dy * v[0]) / det;
  const b = (u[0] * dy - u[1] * dx) / det;
  if (Math.abs(a) > hx + 1e-6 || Math.abs(b) > hy + 1e-6) return null;
  const z = Number(obb.center[2]) + hz * w[2] + a * u[2] + b * v[2];
  return Number.isFinite(z) ? z : null;
}

/**
 * 点中的这一件给出的起点高度。
 * @param {object} shape 模型里的 shape（有 aabb / kind；斜面还带 obb）
 * @param {string} mode 'ground' | 'any'（坏值当 ground）
 * @param {{x:number,y:number}|number[]|null} [point] 点的平面落点（斜面按这一处算高度；不给就用 aabb 顶面）
 * @returns {{ok:true, z:number, kind:string, shapeId:string}|null}
 */
export function shapeStartHeight(shape, mode, point) {
  if (!shape || !Array.isArray(shape.aabb) || shape.aabb.length !== 6) return null;
  const top = Number(shape.aabb[5]);
  if (!Number.isFinite(top)) return null;
  const kind = String(shape.kind || '');
  if (startHeightMode(mode) !== START_HEIGHT_MODE_ANY) {
    if (!GROUND_START_KINDS.has(kind)) return null;
    // 斜面（坡道 / 斜通道板）不当落点面：口径与 isStandSurface 一致（那边按 pitch 判）。
    const pitch = shape.obb && Number(shape.obb.pitch);
    if (Number.isFinite(pitch) && Math.abs(pitch) > 0.01) return null;
  }
  const x = Array.isArray(point) ? Number(point[0]) : Number(point && point.x);
  const y = Array.isArray(point) ? Number(point[1]) : Number(point && point.y);
  const sloped = slopedTopZAt(shape, x, y);
  const z = Number.isFinite(sloped) ? sloped : top;
  return { ok: true, z: roundTo(z), kind, shapeId: shape.id ? String(shape.id) : '' };
}

/**
 * 平面点 (x, y) 落在哪块能站的地面 / 平台 / 桥 / 窄檐 / 立方体 / 圆柱顶上，并给出那一处的顶面高度。
 * 只认「地面模式」口径；点不在平面范围内返回 null（不会把别处的顶面标高借给它）。
 */
export function shapeGroundTopAt(shape, point) {
  if (!shape || !Array.isArray(shape.aabb) || shape.aabb.length !== 6) return null;
  if (!GROUND_START_KINDS.has(String(shape.kind || ''))) return null;
  const x = Array.isArray(point) ? Number(point[0]) : Number(point && point.x);
  const y = Array.isArray(point) ? Number(point[1]) : Number(point && point.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const a = shape.aabb.map(Number);
  if (!a.slice(0, 6).every(Number.isFinite)) return null;
  if (x < a[0] - 1e-6 || x > a[1] + 1e-6 || y < a[2] - 1e-6 || y > a[3] + 1e-6) return null;
  if (shape.obb && !pointInObbPlan(shape.obb, x, y)) return null;
  return shapeStartHeight(shape, START_HEIGHT_MODE_GROUND, [x, y]);
}

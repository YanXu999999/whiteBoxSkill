// F 聚焦（2D / 3D）用的标记取景框与相机目标：纯函数，唯一口径。
// - 2D / 3D 都以标记 pos（设计坐标，米）为中心；2D 的框是设计坐标 AABB，
//   交给 aabbToPlanBox 后 UE / Unity 轴模式得到同一块 3×3 m 平面；
// - 3D 的小球立在 design z + 0.32 m（与 view3d.buildMarkers 的球心一致），
//   相机 target 的 three Y 至少 0.5，距离取 10–14 m 中间值，球不会被拉满屏也不会成一个点。
import { designToThree } from './axis.js';

/** 标记的 2D 聚焦框边长（米）：3 m 见方，focusZoomFor 不会因 6px 图标边缘把倍数顶到上限。 */
export const MARKER_FOCUS_SIZE = 3;

/** 3D 聚焦后相机到目标的距离（米）。 */
export const MARKER_FOCUS_DISTANCE = 12;

/** 3D 标记小球球心相对标记 pos 的高度（米）：buildMarkers / 选中圈 / 3D 拾取共用。 */
export const MARKER_SPHERE_Y = 0.32;

/** 标记 → 2D 聚焦框（设计坐标 [x0,x1,y0,y1,z0,z1]）；pos 缺失 / 坏坐标返回 null。 */
export function markerFocusBox(marker) {
  if (!marker || typeof marker !== 'object') return null;
  const pos = marker.pos;
  if (!Array.isArray(pos) || pos.length !== 3) return null;
  const x = Number(pos[0]);
  const y = Number(pos[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const half = MARKER_FOCUS_SIZE / 2;
  return [x - half, x + half, y - half, y + half, 0, 1];
}

/**
 * 标记 → 3D 聚焦参数 `{ target:[x,y,z], distance:12 }`（three 坐标，Y 向上）；
 * 无效 marker / 坏坐标返回 null。target.y 至少 0.5（与 view3d 其它 fit 分支同一底线）。
 */
export function markerThreeFocus(marker) {
  if (!marker || typeof marker !== 'object') return null;
  const pos = marker.pos;
  if (!Array.isArray(pos) || pos.length !== 3) return null;
  const nums = pos.map(Number);
  if (!nums.every(Number.isFinite)) return null;
  const c = designToThree(nums);
  return {
    target: [c[0], Math.max(0.5, c[1] + MARKER_SPHERE_Y), c[2]],
    distance: MARKER_FOCUS_DISTANCE,
  };
}

// 右上角坐标轴：点一根轴 → 相机转到「从该轴正方向看回去」的角度。
// 相机模型与 view3d.js 的 updateCamera() 完全一致：
//   position = target + d·(cos p·sin y, sin p, cos p·cos y)，up = (0, 1, 0)。
// 纯函数，node --test 可直接 import。
import { designToThree } from '../shared/axis.js';

/**
 * 正上 / 正下视图不能取 90°：视线与 camera.up 平行，lookAt 定不了画面朝向、画面会翻。
 * 压到 89.9° —— 只差 0.1° 肉眼看不出来，画面朝向稳定，且「右 = +X 前、上 = +Y 右」与 2D 平面图同向。
 */
export const TOP_VIEW_PITCH = Math.PI / 2 - 0.0017;

/**
 * 设计轴方向（单位向量）→ 相机 yaw / pitch（弧度）。
 * 相机摆在该轴的正方向一侧、回看目标：点 +X 前 = 站在前方看。
 * 正上时 yaw 固定 0，保证屏幕右手边是 +X 前、上边是 +Y 右（与 2D 平面图同向）。
 * @param {number[]} designDir  设计口径方向，如 [1, 0, 0]
 * @returns {{yaw:number, pitch:number}}
 */
export function axisViewAngles(designDir) {
  const src = Array.isArray(designDir) ? designDir : [0, 0, 1];
  const t = designToThree([
    Number(src[0]) || 0,
    Number(src[1]) || 0,
    Number(src[2]) || 0,
  ]);
  const horizontal = Math.hypot(t[0], t[2]);
  const pitch = Math.asin(Math.max(-1, Math.min(1, t[1])));
  if (!(horizontal > 1e-9)) {
    return { yaw: 0, pitch: t[1] >= 0 ? TOP_VIEW_PITCH : -TOP_VIEW_PITCH };
  }
  return { yaw: Math.atan2(t[0], t[2]), pitch };
}

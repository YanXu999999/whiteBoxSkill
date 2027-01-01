// 3D 右栏开合时的画面保持：纯像素数学，node --test 可直接 import（不碰 DOM / WebGL / three）。
// 右栏展开让画布窄 320 px 时，不按新宽度重新取景 —— 按「满幅」居中出画面，画布只显示左侧那一段，
// 于是画面里的东西像素级不动（右栏盖住的那一块就是被裁掉的那一块）。
// 选中的构件正好被挤到右栏底下时，再补一次最小横移把它带回来（与 2D 的 keepSelectionInView 同口径）。

/** 选中件离画布边的最小留白（像素）：与 2D 的 keepSelectionInView 一致。 */
export const REVEAL_PAD = 14;

/**
 * 画布比「满幅」窄时，投影要加的横向偏移（像素）；宽于满幅不补偿。
 * 推导：像素 x = 画布宽/2 + K·(x/z) − 偏移（K 只跟画布高与竖直视场角有关），
 * 所以偏移 = (窄宽 − 满幅宽) / 2 时，同一个世界点落在原来的像素位置上。
 * @param {number} frameW 满幅宽（右栏开合前那一刻的画布宽，像素）
 * @param {number} width  当前画布宽（像素）
 * @returns {number} 传给 camera.setViewOffset 的 offsetX
 */
export function viewOffsetForCanvas(frameW, width) {
  const f = Number(frameW);
  const w = Number(width);
  if (!(f > 0) || !(w > 0)) return 0;
  // 画布回到满幅（或更宽）就不留补偿：投影中心重新回到画布中心。
  if (!(f > w + 0.5)) return 0;
  return (w - f) / 2;
}

/**
 * 选中的点落在 [pad, width − pad] 之外时，画面要横移的像素（负 = 往左、正 = 往右）；在里面返回 0。
 * @param {number} x 点在画布上的像素横坐标
 * @param {number} width 画布宽（像素）
 * @param {number} [pad=REVEAL_PAD] 边距（像素）
 * @returns {number}
 */
export function minimalRevealShift(x, width, pad = REVEAL_PAD) {
  const w = Number(width);
  if (!Number.isFinite(x) || !(w > 0)) return 0;
  const p = Number.isFinite(pad) && pad >= 0 ? pad : REVEAL_PAD;
  const lo = p;
  const hi = w - p;
  if (hi <= lo) return w / 2 - x;   // 画布比两边留白还窄：直接居中
  if (x < lo) return lo - x;
  if (x > hi) return hi - x;
  return 0;
}

/** 每单位「横向斜率」(x/z) 对应多少像素：pixel = 画布宽/2 + K·(x/z) − 偏移。 */
export function pixelsPerUnit(height, fovDeg) {
  const h = Number(height);
  const fov = Number(fovDeg);
  if (!(h > 0) || !(fov > 0) || !(fov < 180)) return 0;
  return h / (2 * Math.tan((fov * Math.PI) / 180 / 2));
}

/**
 * 把「画面要横移 dx 像素」换成相机沿自身右方向的平移距离（世界单位，正 = 相机往右 → 画面往左）。
 * 相机横移 a 时，深度 depth 处的像素位移 = −K·a/depth。
 * @param {number} dx 想让点落在的像素位移
 * @param {number} depth 点到相机的进深（沿视线方向，> 0）
 * @param {number} height 画布高（像素）
 * @param {number} fovDeg 竖直视场角
 * @returns {number}
 */
export function revealPanDistance(dx, depth, height, fovDeg) {
  const k = pixelsPerUnit(height, fovDeg);
  if (!Number.isFinite(dx) || !Number.isFinite(depth) || !(depth > 1e-6) || !(k > 0)) return 0;
  return (-dx * depth) / k;
}

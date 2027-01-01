// 3D 变换手柄的纯数学：轴转矩阵、吸附、单侧锚定缩放。
// 不依赖 DOM / three，桌面工作台与自动检查共用。

const DEG = Math.PI / 180;

/** 四元数 / 轴的数值清洗：接受 [x,y,z] 或 {x,y,z}；零向量返回 null。 */
export function unitAxis(axis) {
  if (!axis) return null;
  const x = Number(Array.isArray(axis) ? axis[0] : axis.x);
  const y = Number(Array.isArray(axis) ? axis[1] : axis.y);
  const z = Number(Array.isArray(axis) ? axis[2] : axis.z);
  const len = Math.hypot(x, y, z);
  if (!(len > 1e-9) || !Number.isFinite(len)) return null;
  return [x / len, y / len, z / len];
}

/** 绕任意单位轴转 deg 度的 3x3 矩阵（右手定则，行主序）。 */
export function rotationMatrixAboutAxis(axis, deg) {
  const a = unitAxis(axis);
  if (!a) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const t = (Number(deg) || 0) * DEG;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const q = 1 - c;
  const [x, y, z] = a;
  return [
    [c + x * x * q, x * y * q - z * s, x * z * q + y * s],
    [y * x * q + z * s, c + y * y * q, y * z * q - x * s],
    [z * x * q - y * s, z * y * q + x * s, c + z * z * q],
  ];
}

/** 3x3 矩阵 × 三维向量。 */
export function transformVector(matrix, value) {
  const x = Number(value && value[0]) || 0;
  const y = Number(value && value[1]) || 0;
  const z = Number(value && value[2]) || 0;
  return [
    matrix[0][0] * x + matrix[0][1] * y + matrix[0][2] * z,
    matrix[1][0] * x + matrix[1][1] * y + matrix[1][2] * z,
    matrix[2][0] * x + matrix[2][1] * y + matrix[2][2] * z,
  ];
}

/** 绕 pivot 转：pivot + M · (point − pivot)。 */
export function rotateAboutPivot(matrix, point, pivot) {
  const v = transformVector(matrix, [
    Number(point[0]) - Number(pivot[0]),
    Number(point[1]) - Number(pivot[1]),
    Number(point[2]) - Number(pivot[2]),
  ]);
  return [v[0] + Number(pivot[0]), v[1] + Number(pivot[1]), v[2] + Number(pivot[2])];
}

/** 以 step 为步长，四舍五入到最近的倍数；step 非正 / 非法时原值返回。 */
export function snapToStep(value, step) {
  const v = Number(value);
  const s = Number(step);
  if (!Number.isFinite(v) || !(s > 0)) return Number.isFinite(v) ? v : 0;
  return Math.round(v / s) * s;
}

/**
 * 单轴单侧缩放：锚点（对面的边）不动，按 factor 伸缩。
 * 返回 factor 作用后的新坐标；factor 最小由调用方按对象下限决定。
 */
export function scaleFromAnchor(value, anchor, factor) {
  const f = Math.max(0, Number(factor) || 0);
  return anchor + (Number(value) - anchor) * f;
}

/** 等比缩放的吸附：默认 25% 一档；从 1 起算，因此 1 → 1.25 → 1.5。 */
export function snapScaleFactor(factor, step) {
  const f = Number(factor);
  const s = Number(step);
  if (!Number.isFinite(f) || !(s > 0)) return f;
  return Math.max(s, Math.round(f / s) * s);
}

/** 拖动量 → 缩放倍数：拖过手柄自身的屏幕长度就是 1 倍增量（例如 1 → 2）。 */
export function scaleFactorFromDrag(dragPx, handlePx) {
  const h = Number(handlePx);
  if (!(h > 0) || !Number.isFinite(h)) return 1;
  return Math.max(0.05, 1 + Number(dragPx || 0) / h);
}

/** 平面两轴拖动的 2x2 求逆：给屏幕像素位移，返回沿两根轴各自的米数。
 *  basis = [[dxPxPerM A, dyPxPerM A], [dxPxPerM B, dyPxPerM B]]；屏幕 y 向下。 */
export function planeDragMeters(screenDx, screenDy, basis) {
  if (!Array.isArray(basis) || basis.length !== 2) return null;
  const a = basis[0];
  const b = basis[1];
  const det = a[0] * b[1] - b[0] * a[1];
  if (!(Math.abs(det) > 1e-6)) return null;
  return [
    (screenDx * b[1] - b[0] * screenDy) / det,
    (a[0] * screenDy - screenDx * a[1]) / det,
  ];
}

/** 点积 / 长度，给视图里的投影换算用。 */
export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function length3(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

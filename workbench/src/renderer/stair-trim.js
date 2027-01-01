// 楼梯包边（仅 3D 预览）：每段楼梯左右各一条浅暖灰的实体斜棱条，沿本地 +X 随坡度上行。
// 纯函数：不碰 shared 几何 / 数据 / 导出，view3d.js 的 stairMesh 拿它生成子几何并合进同一个 Mesh。

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function parseHexColor(value) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || '').trim());
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) hex = hex.split('').map((ch) => ch + ch).join('');
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hslToHex(h, s, l) {
  const channel = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(clamp(value, 0, 1) * 255).toString(16).padStart(2, '0');
  };
  return ('#' + channel(0) + channel(8) + channel(4)).toUpperCase();
}

/**
 * 包边色：在踏步基色上提亮、压一点饱和度，得到米白 / 浅暖灰。
 * 基色已由主题的 tune() 处理过，所以深色主题是浅米白、浅色主题是比踏步浅一档的暖灰，
 * 不用在画布里按主题分支，也不会出现写死的色值。
 */
export function stairTrimColor(baseColor) {
  const rgb = parseHexColor(baseColor);
  if (!rgb) return baseColor;
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const trimS = Math.min(s, 0.16);
  const trimL = Math.min(0.9, l + 0.24);
  return hslToHex(h, trimS, trimL);
}

/**
 * 一段楼梯的包边平面：长度为水平长 L、宽 W、高 H、每级实高 stepRise（本地坐标：X 沿上行、
 * Y 沿梯宽、Z 向上，原点 = OBB 中心）。返回两条左右镜像的 Box 参数：
 *   size  = [沿坡长, 包边宽, 包边厚]；angle = 绕本地 Y 的旋转（+X 抬升）；
 *   center = [x, ±y, z]。
 * 顶面沿坡度线抬高「一个踏步实高 + 1 cm」，正好盖住每一级踏面外角，看起来是一条连续的
 * 斜向收边；每条包边只压进梯宽边缘约 5–10 cm，并在外侧略微挑出。平台（kind=platform）不走这里。
 */
export function stairTrimPlan({ length, width, height, rise } = {}) {
  const L = Math.max(0.05, Number(length) || 0.05);
  const W = Math.max(0.05, Number(width) || 0.05);
  const H = Math.max(0.05, Number(height) || 0.05);
  const stepRise = Number(rise) > 0 ? Number(rise) : H;
  const slope = Math.atan2(H, L);
  const cos = Math.cos(slope);
  const slopeLength = Math.hypot(L, H);
  // 12 cm 梯宽 → 约 12 cm 包边宽；窄梯按 1/4 梯宽封顶，避免两条包边互相吃掉。
  const trimWidth = Math.min(0.14, Math.max(0.05, W * 0.1), W * 0.25);
  // 包边厚（垂直于坡面）：随踏步高度 0.72 倍，6–13 cm，低于一级台阶看起来厚实但不抢；
  // 再按坡度收一下，保证矮踏步 / 陡梯时包边底角也不掉到楼梯底面以下。
  const clearance = 0.01;
  const lift = stepRise + clearance; // 顶面沿坡度线抬高一个踏步实高 + 1 cm
  const trimThickness = Math.max(0.03, Math.min(0.13, Math.max(0.06, stepRise * 0.72), lift * cos * 0.9));
  // 略往外挑出：最多 2.5 cm，同时保证包边里侧仍压在踏面边上。
  const outward = Math.min(0.025, W * 0.04);
  // 中心沿法向抬起，使包边顶面正好落在「坡度线 + lift」上：顶面两端在 x = ±L/2 收头，
  // 不给 X 方向做额外的水平偏移，斜向长度和这段楼梯走完全一致。
  const normalOffset = Math.max(0, lift / cos - trimThickness / (2 * cos * cos));
  const sideY = W / 2 + outward - trimWidth / 2;
  const bars = [-1, 1].map((side) => ({
    side,
    center: [0, side * sideY, normalOffset * cos],
    size: [slopeLength, trimWidth, trimThickness],
    angle: -slope,
  }));
  return {
    slope, slopeLength, trimWidth, trimThickness, outward, clearance, lift, normalOffset,
    rise: stepRise, bars,
  };
}

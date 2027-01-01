// 平面旋转（2D 视口的任意角度旋转）的纯几何基元。
//
// 口径：这里只绕竖直轴转（yaw），设计坐标系 x / y 为平面、z 向上，单位米；
// yaw 从 +X 转向 +Y 为正（与 UE yaw 同号、与 obb.js 一致）。
// 装饰的三轴旋转（pitch / roll，2026-12-13）在 decor-rotation.js；那边借用这里的自身盒子。
//
// 矩形构件（房间 / 平台 / 立方体）统一用「中心 + 自身长宽 + 朝向」表达：
//   - yaw ≈ 0 时以 footprint（轴对齐矩形）为准，老数据一字不动；
//   - yaw ≠ 0 时以 center / width / depth / yaw 为准，footprint 只是派生出来的世界 AABB。
// 这样平面图、3D、构建包都只认同一套参数，不出现「世界包围盒当自身尺寸」的漂移。
//
// 纯函数：不依赖 DOM / Electron，可直接被 node --test 调用。

const DEG = Math.PI / 180;

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 角度归一到 (-180, 180]（度），-0 归 0。 */
export function normDeg(deg) {
  const value = num(deg);
  let out = ((value % 360) + 360) % 360;
  if (out > 180) out -= 360;
  if (out <= -180) out += 360;
  const rounded = Math.round(out * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

/** 平面点绕 pivot 转 deg 度（逆时针为正），结果保留 3 位小数。 */
export function rotatePoint(point, pivot, deg) {
  const px = num(point && point[0]);
  const py = num(point && point[1]);
  const ox = num(pivot && pivot[0]);
  const oy = num(pivot && pivot[1]);
  const rad = num(deg) * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - ox;
  const dy = py - oy;
  return [
    Math.round((ox + dx * cos - dy * sin) * 1000) / 1000,
    Math.round((oy + dx * sin + dy * cos) * 1000) / 1000,
  ];
}

/**
 * 矩形构件的自身盒子 {cx, cy, w, d, yaw}。
 * room / platform / cube 才有；其它类型返回 null。
 */
export function planBoxOf(tool) {
  if (!tool) return null;
  if (!['room', 'platform', 'cube', 'deck'].includes(tool.type)) return null;
  const yaw = Number.isFinite(Number(tool.yaw)) ? normDeg(tool.yaw) : 0;
  // 倾斜 / 翻滚过的装饰（pitch / roll，见 decor-rotation.js）：footprint 已不是自己的矩形，
  // 自身盒子一律以 center / width / depth 为准（转回 0 时 footprint 仍是原来的地面矩形）。
  const tilted = Math.abs(num(tool.pitch)) > 1e-9 || Math.abs(num(tool.roll)) > 1e-9;
  const hasBox = Array.isArray(tool.center) && tool.center.length >= 2
    && Number.isFinite(Number(tool.width)) && Number.isFinite(Number(tool.depth))
    && Number(tool.width) > 0 && Number(tool.depth) > 0;
  if ((tilted || Math.abs(yaw) > 1e-9) && hasBox) {
    return {
      cx: num(tool.center[0]),
      cy: num(tool.center[1]),
      w: num(tool.width),
      d: num(tool.depth),
      yaw,
    };
  }
  const f = tool.footprint;
  if (!Array.isArray(f) || f.length < 4) return null;
  const x0 = num(f[0]);
  const x1 = num(f[1]);
  const y0 = num(f[2]);
  const y1 = num(f[3]);
  if (!(x1 > x0) || !(y1 > y0)) return null;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, d: y1 - y0, yaw: 0 };
}

/** 自身盒子的四个角点（逆时针，数学坐标系；yaw = 0 时从「左下」起）。 */
export function planBoxCorners(box) {
  if (!box) return [];
  const rad = num(box.yaw) * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = num(box.w) / 2;
  const hd = num(box.d) / 2;
  const corners = [];
  for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    corners.push([
      Math.round((box.cx + su * hw * cos - sv * hd * sin) * 1000) / 1000,
      Math.round((box.cy + su * hw * sin + sv * hd * cos) * 1000) / 1000,
    ]);
  }
  return corners;
}

/** 自身盒子的世界 AABB [x0, x1, y0, y1]。 */
export function planBoxAabb(box) {
  const corners = planBoxCorners(box);
  if (corners.length < 3) return null;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [x, y] of corners) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  return [x0, x1, y0, y1];
}

/** 点是否落在自身盒子里（含边界）。 */
export function pointInPlanBox(box, point) {
  if (!box || !point) return false;
  const rad = num(box.yaw) * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = num(point[0]) - num(box.cx);
  const dy = num(point[1]) - num(box.cy);
  const u = dx * cos + dy * sin;
  const v = -dx * sin + dy * cos;
  return Math.abs(u) <= num(box.w) / 2 + 1e-9 && Math.abs(v) <= num(box.d) / 2 + 1e-9;
}

/** 自身盒子绕 pivot 旋转后的新盒子（中心转、朝向加、长宽不变）。 */
export function rotatePlanBox(box, pivot, deg) {
  if (!box) return null;
  const [cx, cy] = rotatePoint([box.cx, box.cy], pivot, deg);
  return { cx, cy, w: box.w, d: box.d, yaw: normDeg(box.yaw + num(deg)) };
}

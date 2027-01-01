// 量尺（阶段 13 · 编辑辅助）：吸附候选 + 两点读数。
// 口径：设计坐标（米，X 前 / Y 右 / Z 上），与 birdseye.shapes[].aabb 同源。
// 第一版只量、不写数据：不进 level.json、不进构建包、不进 UE，关掉就没了（PLAN §10.3.2）。

/** 吸附类型 → 中文名（读数卡与画布提示共用一份）。 */
export const SNAP_LABEL = Object.freeze({
  point: '上次端点',
  corner: '角点',
  path: '路径点',
  edge: '边中点',
  center: '中心',
  surface: '表面',
  free: '自由点',
});

/** 优先级：同等屏幕距离时先吸哪个（数字大 = 优先；换算成像素让步，见 pickSnap）。 */
const SNAP_PRIORITY = Object.freeze({
  point: 3,
  corner: 2,
  path: 1.5,
  edge: 1,
  center: 0.5,
  surface: 0,
  free: 0,
});

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round3(value) {
  return Math.round(num(value) * 1000) / 1000;
}

/**
 * 从视图模型里收集能吸附的点。
 * 构件：4 个平面角点 + 4 条边中点，高度统一取**顶面**（aabb[5]，缺了退回 aabb[4]）——
 *   2D 没有深度，一个 xy 位置只能给一个 z，取顶面最稳定（地面 = 可走面、墙 = 墙顶）。
 * 工具：折线路径点（绝对高度）与工具组合后的包围盒中心。
 */
export function collectSnapPoints(model, { maxPoints = 20000 } = {}) {
  if (!model) return [];
  const out = [];
  const seen = new Set();
  const push = (x, y, z, kind) => {
    if (out.length >= maxPoints) return;
    const px = round3(x);
    const py = round3(y);
    const pz = round3(z);
    const key = `${px},${py},${pz}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ x: px, y: py, z: pz, kind, label: SNAP_LABEL[kind] || kind });
  };

  for (const shape of model.shapes || []) {
    const b = shape && shape.aabb;
    if (!Array.isArray(b) || b.length < 6) continue;
    const top = Number.isFinite(b[5]) ? b[5] : b[4];
    const x0 = num(b[0]);
    const y0 = num(b[2]);
    const x1 = num(b[1]);
    const y1 = num(b[3]);
    if (!(x1 > x0) || !(y1 > y0)) continue;
    push(x0, y0, top, 'corner');
    push(x1, y0, top, 'corner');
    push(x1, y1, top, 'corner');
    push(x0, y1, top, 'corner');
    push((x0 + x1) / 2, y0, top, 'edge');
    push((x0 + x1) / 2, y1, top, 'edge');
    push(x0, (y0 + y1) / 2, top, 'edge');
    push(x1, (y0 + y1) / 2, top, 'edge');
  }

  for (const tool of model.tools || []) {
    if (!tool) continue;
    // 折线工具（通道 / 桥 / 自定义房间）：每个路径点都是「能对得上」的点，带绝对高度。
    if (Array.isArray(tool.path) && tool.path.length) {
      for (const p of tool.path) {
        if (!Array.isArray(p) || p.length < 2) continue;
        push(p[0], p[1], p.length > 2 ? p[2] : num(tool.z), 'path');
      }
    }
    // 矩形工具（房间 / 墙 / 圆柱 / 立方 / 门…）：中心点。
    if (Array.isArray(tool.center) && tool.center.length >= 2) {
      const z = Number.isFinite(tool.z) ? tool.z : 0;
      push(tool.center[0], tool.center[1], z, 'center');
    }
  }

  return out;
}

/**
 * 屏幕空间吸附：project(candidate) → [sx, sy]（拿不到就返回 null）。
 * 优先级的让步是像素：优先级差 1 抵 4 px，所以同一处只会吸到最高的那类。
 */
export function pickSnap(candidates, project, sx, sy, radius = 12) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  const maxD = radius * radius;
  let best = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    if (!c) continue;
    const p = project(c);
    if (!p) continue;
    const dx = p[0] - sx;
    const dy = p[1] - sy;
    const d = dx * dx + dy * dy;
    if (d > maxD) continue;
    const score = d / 16 - (SNAP_PRIORITY[c.kind] || 0);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** 两点读数：斜距 / 水平距 / 高差 / 坡度角（向上为正）/ 方位角（0 = +X 前，90 = +Y 右）。 */
export function measureReadout(a, b) {
  const dx = num(b && b.x) - num(a && a.x);
  const dy = num(b && b.y) - num(a && a.y);
  const dz = num(b && b.z) - num(a && a.z);
  const planar = Math.hypot(dx, dy);
  const dist = Math.hypot(planar, dz);
  let angle = 0;
  if (planar > 1e-6) angle = Math.abs(Math.atan2(dz, planar)) * 180 / Math.PI;
  else if (Math.abs(dz) > 1e-6) angle = 90;
  const bearing = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
  return { dx, dy, dz, planar, dist, angle, bearing };
}

function signed(value, digits = 2) {
  const n = num(value);
  const rounded = Number(n.toFixed(digits));
  if (rounded === 0) return (0).toFixed(digits);
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(digits)}`;
}

/** 读数卡文案：主数一行 + 明细一行（都带单位，方便直接复制）。 */
export function formatReadout(r) {
  return {
    main: `${num(r && r.dist).toFixed(2)} m`,
    detail: `水平 ${num(r && r.planar).toFixed(2)} m · 高差 ${signed(r && r.dz)} m · 坡度 ${num(r && r.angle).toFixed(1)}° · 方位 ${Math.round(num(r && r.bearing))}°`,
  };
}

/** 连续量的累计：斜距 / 水平距。点数 < 2 时都是 0。 */
export function chainTotal(points) {
  let planar = 0;
  let dist = 0;
  const list = Array.isArray(points) ? points : [];
  for (let i = 1; i < list.length; i += 1) {
    const r = measureReadout(list[i - 1], list[i]);
    planar += r.planar;
    dist += r.dist;
  }
  return { planar, dist, segments: Math.max(0, list.length - 1) };
}

/** 复制到剪贴板的文本：每段一行，最后一行累计。 */
export function measureText(points) {
  const list = (Array.isArray(points) ? points : []).filter((p) => p && Number.isFinite(p.x));
  if (list.length < 2) return '';
  const lines = [];
  for (let i = 1; i < list.length; i += 1) {
    const r = measureReadout(list[i - 1], list[i]);
    const { main, detail } = formatReadout(r);
    lines.push(`第 ${i} 段：${main}（${detail}）`);
  }
  if (list.length > 2) {
    const t = chainTotal(list);
    lines.push(`累计 ${t.segments} 段：${t.dist.toFixed(2)} m（水平 ${t.planar.toFixed(2)} m）`);
  }
  return lines.join('\n');
}

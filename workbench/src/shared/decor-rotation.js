// 装饰三轴旋转（2026-12-13 用户拍板）：圆柱 / 圆锥 / 立方体在 3D 里绕自身三个轴转。
//
// 口径：
//   - 三个角度与 obb 完全同一套（见 obb.js）：yaw 朝向、pitch 倾斜、roll 翻滚，
//     组合顺序 = UE 的 Rotator(roll, pitch, yaw)。
//   - 转轴 = 底面中心：平面位置（x / y）一点不动；转完把**最低点**放回承托面（tool.z），
//     所以躺平、斜靠都仍然「放在地上」，既不插地也不悬空。
//   - 老数据没有 pitch / roll 字段时按 0 处理；三个角都 0 时不生成 obb，几何与旧版逐值一致。
//
// 纯函数：不依赖 DOM / Electron，可直接被 node --test 调用。

import { normDeg, planBoxOf } from './rotation.js';
import { makeObb, obbAxes, planHull } from './obb.js';

/** 能做三轴旋转的装饰（装饰·墙不在此列：墙上挂门窗、切墙规则都按竖直墙算）。 */
export const DECOR3D_TYPES = ['cylinder', 'cone', 'cube'];
/** 三个旋转轴（与环 / 右栏字段同名）。 */
export const DECOR_ROTATE_AXES = ['yaw', 'pitch', 'roll'];
/** 装饰的 pitch 允许到 180°（躺平 = 90、翻过来 = 180）；obb 的缺省上限仍是坡道的 ±89。 */
export const DECOR_PITCH_LIMIT = 180;
const EPS = 1e-6;

export function isDecor3dType(type) {
  return DECOR3D_TYPES.includes(String(type || ''));
}

export function isDecor3dTool(tool) {
  return Boolean(tool) && isDecor3dType(tool.type);
}

/** 工具上的三个角度（缺字段按 0、归一到 (-180, 180]）。 */
export function decorAngles(tool) {
  return {
    yaw: normDeg(tool && tool.yaw),
    pitch: normDeg(tool && tool.pitch),
    roll: normDeg(tool && tool.roll),
  };
}

/** 有没有倾斜 / 翻滚（yaw 不算：yaw 由原有的「朝向」管，圆柱 / 圆锥转了也看不出来）。 */
export function decorTilted(tool) {
  const angles = decorAngles(tool);
  return Math.abs(angles.pitch) > EPS || Math.abs(angles.roll) > EPS;
}

/** 三个角有没有任何一个不是 0。 */
export function decorHasRotation(tool) {
  const angles = decorAngles(tool);
  return Math.abs(angles.yaw) > EPS || Math.abs(angles.pitch) > EPS || Math.abs(angles.roll) > EPS;
}

/** 装饰的自身尺寸 [宽, 深, 高]（米）。圆柱 / 圆锥的宽深都是直径。 */
export function decorLocalSize(tool) {
  if (!tool) return null;
  const height = Math.max(0.1, Number(tool.height) || 0);
  if (tool.type === 'cylinder' || tool.type === 'cone') {
    const radius = Math.max(0.05, Number(tool.radius) || 0);
    return [2 * radius, 2 * radius, height];
  }
  if (tool.type === 'cube') {
    const f = Array.isArray(tool.footprint) ? tool.footprint : null;
    const width = Number.isFinite(Number(tool.width)) ? Number(tool.width) : (f ? f[1] - f[0] : 0);
    const depth = Number.isFinite(Number(tool.depth)) ? Number(tool.depth) : (f ? f[3] - f[2] : 0);
    if (!(width > 0) || !(depth > 0)) return null;
    return [width, depth, height];
  }
  return null;
}

/** 装饰的平面中心（立方体看自身盒子，圆柱 / 圆锥看 center）。 */
export function decorPlanCenter(tool) {
  if (!tool) return null;
  if (Array.isArray(tool.center) && tool.center.length >= 2) {
    return [Number(tool.center[0]), Number(tool.center[1])];
  }
  const f = Array.isArray(tool.footprint) ? tool.footprint : null;
  if (f && f.length >= 4) return [(f[0] + f[1]) / 2, (f[2] + f[3]) / 2];
  return null;
}

/**
 * 装饰的姿态（不管转没转都有）：中心点（已按「最低点落在 tool.z」抬好）+ 三根本地轴。
 * 3D 环要用它画；物化时再由它生成 obb。
 */
export function decorFrame(tool) {
  if (!tool || !isDecor3dType(tool.type)) return null;
  const size = decorLocalSize(tool);
  const plan = tool.type === 'cube'
    ? (() => {
      const box = planBoxOf(tool);
      return box ? [box.cx, box.cy] : decorPlanCenter(tool);
    })()
    : decorPlanCenter(tool);
  if (!size || !plan) return null;
  const angles = decorAngles(tool);
  const probe = makeObb({
    center: [plan[0], plan[1], 0],
    size,
    yaw: angles.yaw,
    pitch: angles.pitch,
    roll: angles.roll,
    pitchLimit: DECOR_PITCH_LIMIT,
  });
  if (!probe) return null;
  const axes = obbAxes(probe);
  const [u, v, w] = axes;
  const [width, depth, height] = size;
  const support = Number(tool.z) || 0;
  let low;
  if (tool.type === 'cube') {
    low = -((Math.abs(u[2]) * width) / 2 + (Math.abs(v[2]) * depth) / 2 + (Math.abs(w[2]) * height) / 2);
  } else if (tool.type === 'cylinder') {
    const radius = width / 2;
    low = -(height / 2) * Math.abs(w[2]) - radius * Math.sqrt(Math.max(0, 1 - w[2] * w[2]));
  } else {
    // 圆锥：尖在 +w 那头，底面圆在 −w 那头。
    const radius = width / 2;
    const horiz = radius * Math.sqrt(Math.max(0, 1 - w[2] * w[2]));
    low = Math.min(-(height / 2) * w[2] - horiz, (height / 2) * w[2]);
  }
  return {
    angles,
    axes,
    size,
    foot: [plan[0], plan[1]],
    support,
    center: [plan[0], plan[1], support - low],
  };
}

/**
 * 物化用的 obb：三个角全 0（立方体还要求 yaw = 0 才符合老口径）时返回 null，
 * 让构件继续走原来的轴对齐路径 —— 老关卡、老测试一字不动。
 */
export function decorObbOf(tool) {
  const frame = decorFrame(tool);
  if (!frame) return null;
  const rotated = decorHasRotation(tool);
  if (!rotated) return null;
  return makeObb({
    center: frame.center,
    size: frame.size,
    yaw: frame.angles.yaw,
    pitch: frame.angles.pitch,
    roll: frame.angles.roll,
    pitchLimit: DECOR_PITCH_LIMIT,
  });
}

/** 圆 / 锥的俯视投影轮廓（采样两端圆 + 凸包）：躺下的圆柱在平面图上是长条，不是一个圆。 */
export function cylinderPlanPolygon(obb, segments = 24) {
  const [u, v, w] = obbAxes(obb);
  const c = obb.center;
  const radius = Math.min(obb.size[0], obb.size[1]) / 2;
  const half = obb.size[2] / 2;
  const points = [];
  for (const sign of [-1, 1]) {
    const cx = c[0] + sign * half * w[0];
    const cy = c[1] + sign * half * w[1];
    for (let i = 0; i < segments; i += 1) {
      const t = (i / segments) * Math.PI * 2;
      points.push([
        cx + radius * (Math.cos(t) * u[0] + Math.sin(t) * v[0]),
        cy + radius * (Math.cos(t) * u[1] + Math.sin(t) * v[1]),
      ]);
    }
  }
  return planHull(points);
}

export function conePlanPolygon(obb, segments = 24) {
  const [u, v, w] = obbAxes(obb);
  const c = obb.center;
  const radius = Math.min(obb.size[0], obb.size[1]) / 2;
  const half = obb.size[2] / 2;
  const points = [[c[0] + half * w[0], c[1] + half * w[1]]];
  const bx = c[0] - half * w[0];
  const by = c[1] - half * w[1];
  for (let i = 0; i < segments; i += 1) {
    const t = (i / segments) * Math.PI * 2;
    points.push([
      bx + radius * (Math.cos(t) * u[0] + Math.sin(t) * v[0]),
      by + radius * (Math.cos(t) * u[1] + Math.sin(t) * v[1]),
    ]);
  }
  return planHull(points);
}

/** 构件级：带 obb 的圆柱 / 圆锥按投影轮廓画（2D）。没有 obb 返回 null（走原来的椭圆画法）。 */
export function decorShapePlanPolygon(shape) {
  if (!shape || !shape.obb) return null;
  if (shape.kind === 'cylinder') return cylinderPlanPolygon(shape.obb);
  if (shape.kind === 'cone') return conePlanPolygon(shape.obb);
  return null;
}

/** 构件是不是「三轴转过」的装饰（2D 手柄 / 叠放判定用）。 */
export function decorShapeTilted(shape) {
  if (!shape || !shape.obb) return false;
  return Math.abs(Number(shape.obb.pitch) || 0) > EPS || Math.abs(Number(shape.obb.roll) || 0) > EPS;
}

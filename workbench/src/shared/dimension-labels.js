// 2D 选中尺寸标注（2026-12-19）：选中房间 / 地板时，在选中框外沿标出「长 / 宽」（米）。
//
// 口径与右栏的「房间长 / 房间宽 / 平台长 / 平台宽」同一套自身长宽：
//   - 矩形房间 / 矩形平台 / 装饰·平台：自身盒子（旋转过的沿它自己的两条边量）；
//   - 自定义房间 / 自定义平台：轮廓的外接矩形总长 / 总宽；
//   - 没有工具记录的旧 floor / platform 构件：有 obb 用自身长宽，否则用 AABB 的横 / 纵跨度。
// 只给「房间 / 地板」这一类，其它工具（通道、墙、门窗、装饰…）不标。
// 纯函数，不碰 DOM：布局返回屏幕像素坐标，由 view2d 拼成 SVG。
import { planBoxOf } from './rotation.js';

/** 要标长宽的工具类型（房间类型 + 可走的装饰·平台）。 */
export const DIMENSION_TOOL_TYPES = Object.freeze(['room', 'polyroom', 'platform', 'polyplatform', 'deck']);
/** 旧数据里没有工具记录、但本身就是一块地板的 shape kind。 */
export const DIMENSION_SHAPE_KINDS = Object.freeze(['floor', 'platform']);

/** 标注线离选中边的距离 / 文字再往外多少 / 外框放不下时往里的距离（屏幕像素）。 */
export const DIMENSION_OUTER_GAP = 24;
export const DIMENSION_LABEL_GAP = 12;
export const DIMENSION_INSIDE_GAP = 14;
const TEXT_HALF_HEIGHT = 8;

function finite(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function positive(value) {
  const n = finite(value);
  return n != null && n > 0 ? n : null;
}

/** 多边形顶点的平面外接矩形；点不够 / 全不是数字返回 null。 */
function polygonBounds(points) {
  const pts = (Array.isArray(points) ? points : [])
    .filter((p) => Array.isArray(p) && finite(p[0]) != null && finite(p[1]) != null)
    .map((p) => [Number(p[0]), Number(p[1])]);
  if (pts.length < 3) return null;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (!(x1 > x0) || !(y1 > y0)) return null;
  return { x0, x1, y0, y1 };
}

/** 选中对象对应的工具记录：shape → 自己的 tool / 整组 `tool:<id>`；group → `tool:<id>` / groups 记录。 */
function toolOfSelection(tools, shapes, groups, selection) {
  const byId = (id) => (id ? tools.find((tool) => tool && tool.id === id) || null : null);
  if (!selection || typeof selection !== 'object') return null;
  if (selection.type === 'shape') {
    const shape = shapes.find((item) => item && item.id === selection.id) || null;
    if (!shape) return null;
    const direct = byId(shape.tool);
    if (direct) return direct;
    const group = String(shape.group || '');
    return group.startsWith('tool:') ? byId(group.slice(5)) : null;
  }
  if (selection.type === 'group') {
    const group = String(selection.id || '');
    if (group.startsWith('tool:')) return byId(group.slice(5));
    const record = groups.find((item) => item && item.id === group) || null;
    if (!record) return null;
    return byId(record.toolId) || (record.tool && record.tool.type ? record.tool : null);
  }
  return null;
}

/** 工具 → 自身平面外框（设计坐标、米）。不是房间 / 地板类型就返回 null。 */
export function dimensionFrameOfTool(tool) {
  if (!tool || typeof tool !== 'object' || !DIMENSION_TOOL_TYPES.includes(tool.type)) return null;
  if (tool.type === 'room' || tool.type === 'platform' || tool.type === 'deck') {
    const box = planBoxOf(tool);
    if (!box) return null;
    const w = positive(box.w);
    const d = positive(box.d);
    if (w == null || d == null) return null;
    return { id: tool.id || '', type: tool.type, source: 'tool', cx: Number(box.cx), cy: Number(box.cy), w, d, yaw: Number(box.yaw) || 0 };
  }
  // 自定义房间 / 平台：polygon 的平面外接矩形就是它的总长 / 总宽。
  const box = polygonBounds(tool.polygon);
  if (!box) return null;
  return {
    id: tool.id || '', type: tool.type, source: 'tool',
    cx: (box.x0 + box.x1) / 2, cy: (box.y0 + box.y1) / 2,
    w: box.x1 - box.x0, d: box.y1 - box.y0, yaw: 0,
  };
}

/** 没有工具记录的旧地板 shape → 自身平面外框（有 obb 用 obb，否则用 AABB）。 */
export function dimensionFrameOfShape(shape) {
  if (!shape || typeof shape !== 'object' || !DIMENSION_SHAPE_KINDS.includes(shape.kind)) return null;
  const obb = shape.obb;
  if (obb && Array.isArray(obb.center) && Array.isArray(obb.size)
    && finite(obb.center[0]) != null && finite(obb.center[1]) != null) {
    const w = positive(obb.size[0]);
    const d = positive(obb.size[1]);
    if (w != null && d != null) {
      return {
        id: shape.id || '', type: shape.kind, source: 'shape',
        cx: Number(obb.center[0]), cy: Number(obb.center[1]), w, d,
        yaw: finite(obb.yaw) || 0,
      };
    }
  }
  const aabb = shape.aabb;
  if (!Array.isArray(aabb) || aabb.length < 4) return null;
  const w = positive(Number(aabb[1]) - Number(aabb[0]));
  const d = positive(Number(aabb[3]) - Number(aabb[2]));
  if (w == null || d == null) return null;
  return {
    id: shape.id || '', type: shape.kind, source: 'shape',
    cx: (Number(aabb[0]) + Number(aabb[1])) / 2,
    cy: (Number(aabb[2]) + Number(aabb[3])) / 2,
    w, d, yaw: 0,
  };
}

/**
 * 选区 → 要标长宽的外框（设计坐标、米）。
 * 只认「单选的一个房间 / 地板」：多选时由调用方（view2d）用 selectionSet 判断不画；
 * 这里只认一份 selection，不是房间 / 地板就返回 null。
 * @returns {{ id: string, type: string, source: 'tool'|'shape', cx: number, cy: number, w: number, d: number, yaw: number } | null}
 */
export function selectionDimensionFrame(model, selection) {
  if (!model || typeof model !== 'object' || !selection || typeof selection !== 'object') return null;
  const tools = Array.isArray(model.tools) ? model.tools : [];
  const shapes = Array.isArray(model.shapes) ? model.shapes : [];
  const groups = Array.isArray(model.groups) ? model.groups : [];
  if (selection.type === 'shape') {
    const shape = shapes.find((item) => item && item.id === selection.id) || null;
    if (!shape) return null;
    const tool = toolOfSelection(tools, shapes, groups, selection);
    // 有工具记录：认工具类型（通道 / 桥 / 楼梯的 floor 片段不标）。
    if (tool) return dimensionFrameOfTool(tool);
    // 没有任何工具归属的旧数据地板：按 shape 本身的长宽标。
    if (String(shape.group || '').startsWith('tool:')) return null;
    return dimensionFrameOfShape(shape);
  }
  if (selection.type === 'group') {
    const tool = toolOfSelection(tools, shapes, groups, selection);
    return tool ? dimensionFrameOfTool(tool) : null;
  }
  return null;
}

/** 米数显示：最多两位小数、去掉多余的 0（6 → "6"，6.25 → "6.25"）。 */
export function dimensionMeters(value) {
  const n = finite(value);
  if (n == null) return '';
  return String(Math.round(n * 100) / 100);
}

/** 标注文字：「长 6 m」「宽 4.5 m」。 */
export function dimensionLabelText(frame) {
  if (!frame) return null;
  const length = dimensionMeters(frame.w);
  const width = dimensionMeters(frame.d);
  if (!length || !width) return null;
  return { length: `长 ${length} m`, width: `宽 ${width} m` };
}

function textHalfWidth(text) {
  let px = 0;
  for (const ch of String(text)) px += (ch.codePointAt(0) || 0) > 255 ? 11 : 6.2;
  return px / 2 + 2;
}

function clamp(value, lo, hi) {
  if (hi < lo) return (lo + hi) / 2;
  return Math.min(hi, Math.max(lo, value));
}

function boxOf(point, half) {
  return [point[0] - half, point[1] - TEXT_HALF_HEIGHT, point[0] + half, point[1] + TEXT_HALF_HEIGHT];
}

function boxesOverlap(a, b) {
  if (!a || !b) return false;
  return a[0] < b[2] + 3 && a[2] > b[0] - 3 && a[1] < b[3] + 3 && a[3] > b[1] - 3;
}

/**
 * 选中外框的四个屏幕角（与 view2d 的手柄同一口径：u 沿「长」、v 沿「宽」）。
 * @returns {Array<[number, number]>} [u-v-, u+v-, u+v+, u-v+]；没量到 return []
 */
export function dimensionFrameCorners(frame, toScreen) {
  if (!frame || typeof toScreen !== 'function') return [];
  const rad = (Number(frame.yaw) || 0) * Math.PI / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = Number(frame.w) / 2;
  const hd = Number(frame.d) / 2;
  if (!(hw > 0) || !(hd > 0)) return [];
  const raw = [];
  for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const wx = Number(frame.cx) + su * hw * cos - sv * hd * sin;
    const wy = Number(frame.cy) + su * hw * sin + sv * hd * cos;
    raw.push([wx, wy]);
  }
  const out = raw.map(([x, y]) => toScreen(x, y));
  return out.every((p) => Array.isArray(p) && finite(p[0]) != null && finite(p[1]) != null) ? out : [];
}

/**
 * 两条尺寸线的屏幕布局（选中框外沿）：
 *   长 = 沿外框「长」的边（两条对边里优先选朝上 / 朝右的那条），宽 = 沿「宽」的边。
 * 每一条：先试外侧（线离边 24px、文字再外 12px），贴画布边放不下就换对边；
 * 两边都放不下（放大到整间房撑满画布）就收进框内，文字夹在画布可见范围内。
 * @param {{cx:number,cy:number,w:number,d:number,yaw:number}} frame 设计坐标外框
 * @param {(x:number,y:number)=>[number,number]} toScreen 设计坐标 → 画布像素
 * @param {number} width 画布宽（像素）
 * @param {number} height 画布高（像素）
 * @param {Array<number[]>} [avoidBoxes] 要躲开的屏幕矩形（旋转热区等；可选）
 * @returns {Array<{key:'length'|'width',text:string,value:number,edgeA:number[],edgeB:number[],a:number[],b:number[],tick:number[],labelAt:number[],inside:boolean}>}
 */
export function layoutDimensionLabels(frame, toScreen, width, height, avoidBoxes) {
  if (!frame || typeof toScreen !== 'function') return [];
  const cw = Number(width);
  const ch = Number(height);
  if (!(cw > 0) || !(ch > 0)) return [];
  const avoid = (Array.isArray(avoidBoxes) ? avoidBoxes : [])
    .filter((box) => Array.isArray(box) && box.length >= 4);
  const corners = dimensionFrameCorners(frame, toScreen);
  if (corners.length !== 4) return [];
  const center = toScreen(frame.cx, frame.cy);
  if (!Array.isArray(center) || finite(center[0]) == null || finite(center[1]) == null) return [];
  const texts = dimensionLabelText(frame);
  if (!texts) return [];

  const specs = [
    { key: 'length', text: texts.length, value: Number(frame.w), pairs: [[corners[0], corners[1]], [corners[3], corners[2]]] },
    { key: 'width', text: texts.width, value: Number(frame.d), pairs: [[corners[1], corners[2]], [corners[0], corners[3]]] },
  ];
  const out = [];
  const placedBoxes = [];

  for (const spec of specs) {
    const half = textHalfWidth(spec.text);
    // 每条边的中点、方向、朝外法线、优先分（朝上 2 分、朝右 1 分）。
    const candidates = [];
    for (const [e0, e1] of spec.pairs) {
      const dx = e1[0] - e0[0];
      const dy = e1[1] - e0[1];
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-6)) continue;
      const mid = [(e0[0] + e1[0]) / 2, (e0[1] + e1[1]) / 2];
      let n = [-dy / len, dx / len];
      if ((mid[0] - center[0]) * n[0] + (mid[1] - center[1]) * n[1] < 0) n = [-n[0], -n[1]];
      candidates.push({ e0, e1, mid, n, len, score: -n[1] * 2 + n[0] });
    }
    candidates.sort((a, b) => b.score - a.score);
    if (!candidates.length) continue;

    const outside = (c, extra) => {
      const gap = DIMENSION_OUTER_GAP + extra;
      const a = [c.e0[0] + c.n[0] * gap, c.e0[1] + c.n[1] * gap];
      const b = [c.e1[0] + c.n[0] * gap, c.e1[1] + c.n[1] * gap];
      const labelAt = [
        c.mid[0] + c.n[0] * (gap + DIMENSION_LABEL_GAP),
        c.mid[1] + c.n[1] * (gap + DIMENSION_LABEL_GAP),
      ];
      return { e0: c.e0, e1: c.e1, a, b, labelAt, n: c.n };
    };
    const fits = (labelAt) => {
      const box = boxOf(labelAt, half);
      if (box[0] < 3 || box[2] > cw - 3 || box[1] < 3 || box[3] > ch - 3) return false;
      return !placedBoxes.some((other) => boxesOverlap(box, other))
        && !avoid.some((other) => boxesOverlap(box, other));
    };

    let chosen = null;
    for (const c of candidates) {
      // 先试贴着选中边的 24px；撞上旋转热区 / 仍放得下时，把整条尺寸线再往外让 12px 一档。
      for (const extra of [0, 12, 24, 36, 48]) {
        const p = outside(c, extra);
        if (fits(p.labelAt)) { chosen = { ...p, inside: false }; break; }
      }
      if (chosen) break;
    }
    if (!chosen) {
      // 外侧都放不下：沿优先边收进框内一点；文字仍夹在画布可见范围内。
      const c = candidates[0];
      const inward = Math.min(DIMENSION_INSIDE_GAP, Math.max(3, c.len / 4));
      const a = [c.e0[0] - c.n[0] * inward, c.e0[1] - c.n[1] * inward];
      const b = [c.e1[0] - c.n[0] * inward, c.e1[1] - c.n[1] * inward];
      let labelAt = [
        c.mid[0] - c.n[0] * (inward + 11),
        c.mid[1] - c.n[1] * (inward + 11),
      ];
      labelAt = [
        clamp(labelAt[0], half + 3, Math.max(half + 3, cw - half - 3)),
        clamp(labelAt[1], TEXT_HALF_HEIGHT + 3, Math.max(TEXT_HALF_HEIGHT + 3, ch - TEXT_HALF_HEIGHT - 3)),
      ];
      chosen = { e0: c.e0, e1: c.e1, a, b, labelAt, n: c.n, inside: true };
    }
    const normal = chosen.n;
    out.push({
      key: spec.key,
      text: spec.text,
      value: spec.value,
      edgeA: chosen.e0,
      edgeB: chosen.e1,
      a: chosen.a,
      b: chosen.b,
      tick: [normal[0] * 4.2, normal[1] * 4.2],
      labelAt: chosen.labelAt,
      inside: Boolean(chosen.inside),
    });
    placedBoxes.push(boxOf(chosen.labelAt, half));
  }
  return out;
}

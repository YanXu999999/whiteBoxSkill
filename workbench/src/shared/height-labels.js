// 3D 高度标注内容：从模型派生「看得见的高度数字」，纯函数（TASK-035）。
// 只 import corridor-slope 的 segmentSlope；不碰 DOM / three / leveltools。
// 返回数组稳定：同一模型 + 同一选中，两次调用逐字相同（顺序固定，便于测试）。
import { segmentSlope } from './corridor-slope.js';

const finite = (value) => Number.isFinite(Number(value));
const num = (value, fallback = 0) => (finite(value) ? Number(value) : fallback);

/** 一组 aabb 的并集；空 / 非法输入返回 null。 */
function unionBoxes(boxes) {
  const list = (boxes || []).filter((box) => Array.isArray(box) && box.length >= 6 && box.slice(0, 6).every(finite));
  if (!list.length) return null;
  const out = list[0].slice(0, 6).map(Number);
  for (const box of list.slice(1)) {
    out[0] = Math.min(out[0], Number(box[0]));
    out[1] = Math.max(out[1], Number(box[1]));
    out[2] = Math.min(out[2], Number(box[2]));
    out[3] = Math.max(out[3], Number(box[3]));
    out[4] = Math.min(out[4], Number(box[4]));
    out[5] = Math.max(out[5], Number(box[5]));
  }
  return out;
}

/** 模型里某个 group 的包围盒（与 3D 淡显 / 选中共用同一口径）。 */
function groupBox(shapes, group) {
  return unionBoxes((shapes || []).filter((shape) => shape && shape.group === group).map((shape) => shape.aabb));
}

/** 与 model.levelIndexFor 同口径：有带时按带判（重叠取 min 最大），没带时按「z ≥ 层底」。 */
function levelIndexOf(levels, z) {
  const list = Array.isArray(levels) ? levels : [];
  const value = Number(z);
  if (!Number.isFinite(value)) return -1;
  const banded = list.some((level) => level && level.zmax != null && Number.isFinite(Number(level.zmax)));
  if (banded) {
    let hit = -1;
    let bestMin = -Infinity;
    for (let i = 0; i < list.length; i += 1) {
      const min = Number(list[i] && list[i].z);
      const max = list[i] && list[i].zmax != null ? Number(list[i].zmax) : NaN;
      if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
      if (value < min - 0.01 || value > max + 0.01) continue;
      if (min > bestMin) { bestMin = min; hit = i; }
    }
    return hit;
  }
  let index = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (value >= Number(list[i] && list[i].z) - 0.01) index = i;
  }
  return index;
}

/** 选中构件的包围盒：shape（有 group 用整组）/ group；其它类型不出标签。 */
function selectionBox(model, selection) {
  if (!selection || typeof selection !== 'object') return null;
  const shapes = model.shapes || [];
  if (selection.type === 'shape') {
    const shape = shapes.find((item) => item && item.id === selection.id);
    if (!shape) return null;
    if (shape.group) return groupBox(shapes, shape.group);
    return Array.isArray(shape.aabb) && shape.aabb.length >= 6 ? shape.aabb.slice(0, 6).map(Number) : null;
  }
  if (selection.type === 'group') return groupBox(shapes, selection.id);
  return null;
}

/** 选中件对应的工具记录（shape → 自己的工具 / 整组 → `tool:<id>` 编组）。没有就 null。 */
function selectionTool(model, selection) {
  const tools = Array.isArray(model.tools) ? model.tools : [];
  const byId = (id) => tools.find((tool) => tool && tool.id === id) || null;
  const shapes = Array.isArray(model.shapes) ? model.shapes : [];
  if (!selection || typeof selection !== 'object') return null;
  if (selection.type === 'shape') {
    const shape = shapes.find((item) => item && item.id === selection.id);
    if (!shape) return null;
    if (shape.tool) return byId(shape.tool);
    const group = String(shape.group || '');
    return group.startsWith('tool:') ? byId(group.slice(5)) : null;
  }
  if (selection.type === 'group') {
    const group = String(selection.id || '');
    return group.startsWith('tool:') ? byId(group.slice(5)) : null;
  }
  return null;
}

/**
 * 「站在上面的那个面」的标高（米）：2D 顶部「高度：x.xx米」读数用（2026-12-13 用户拍板）。
 * 取几何最底点会把房间地面显示成地板底面（0 米的地面读成 -0.40），所以按工具口径取：
 * - 有工具记录的构件 = 它的地面 / 摆放高度（room / corridor / bridge / 门窗 / 装饰四类都是 `z`）；
 * - 窄檐 = 檐板顶面（`z` + 距地高），人站的是板顶；
 * - 没有工具记录的构件（导入的 prop / 混装编组）= 包围盒底面。
 * 与 3D 的「底 / 顶」标注口径不同：那是几何包围盒，读数这里要的是脚下的面。
 * @returns {number | null}
 */
export function standingElevation(model, selection) {
  if (!model || typeof model !== 'object') return null;
  const tool = selectionTool(model, selection);
  const z = tool ? Number(tool.z) : NaN;
  if (tool && Number.isFinite(z)) {
    if (tool.type === 'ledge') {
      const height = Number(tool.height);
      if (Number.isFinite(height)) return z + height;
    } else {
      return z;
    }
  }
  const extent = selectionExtent(model, selection);
  return extent ? extent.bottom : null;
}

/** 平面中心：footprint / polygon 两种房间都取包围盒中心。 */
function footprintCenter(tool) {
  if (Array.isArray(tool.footprint) && tool.footprint.length >= 4) {
    return [(Number(tool.footprint[0]) + Number(tool.footprint[1])) / 2, (Number(tool.footprint[2]) + Number(tool.footprint[3])) / 2];
  }
  const points = (Array.isArray(tool.polygon) ? tool.polygon : []).filter((p) => Array.isArray(p) && p.length >= 2);
  if (!points.length) return [0, 0];
  const xs = points.map((p) => Number(p[0]));
  const ys = points.map((p) => Number(p[1]));
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/**
 * 选中件的竖向范围（设计坐标，米）：底 / 顶 / 自身高度。
 * 3D 的「底 / 顶」标注与 2D 顶部的高度读数共用这一份口径，不各算一套。
 * @returns {{ box: number[], bottom: number, top: number, height: number } | null}
 */
export function selectionExtent(model, selection) {
  if (!model || typeof model !== 'object') return null;
  const box = selectionBox(model, selection);
  if (!box) return null;
  const bottom = box[4];
  const top = box[5];
  return { box, bottom, top, height: top - bottom };
}

/**
 * 生成 3D 高度标注内容（设计坐标，米）。
 * @param {object} model state.model
 * @param {object|null} selection { type, id }
 * @param {{ levelFilter?: number }} opts levelFilter < 0 = 全部；>= 0 时跳过 levelIndex !== levelFilter 的构件
 * @returns {Array<{ id: string, kind: 'level'|'room'|'corridor-end'|'corridor-seg'|'selection', text: string, pos: [number, number, number] }>}
 */
export function buildHeightLabels(model, selection, opts = {}) {
  if (!model || typeof model !== 'object') return [];
  const levels = Array.isArray(model.levels) ? model.levels : [];
  const tools = Array.isArray(model.tools) ? model.tools : [];
  const bounds = Array.isArray(model.bounds) && model.bounds.length >= 6 ? model.bounds.map(Number) : [0, 10, 0, 10, 0, 4];
  const filter = Number.isInteger(Number(opts.levelFilter)) ? Number(opts.levelFilter) : -1;
  const skipLevel = (z) => filter >= 0 && levelIndexOf(levels, z) !== filter;

  const out = [];
  // 楼层标高：始终全部输出（不参与楼层筛选），x 取模型最大、y 取最小。
  for (const level of levels) {
    const z = Number(level && level.z);
    if (!Number.isFinite(z)) continue;
    const index = Number.isInteger(Number(level.index)) ? Number(level.index) : out.length;
    out.push({
      id: 'level:' + index,
      kind: 'level',
      text: (String((level && level.name) || '') || 'z=' + z.toFixed(2)) + ' · ' + z.toFixed(1) + ' m',
      pos: [bounds[1], bounds[2], z],
    });
  }

  for (const tool of tools) {
    if (!tool || typeof tool !== 'object') continue;
    if (tool.type === 'room' || tool.type === 'polyroom'
      || tool.type === 'platform' || tool.type === 'polyplatform') {
      const z = num(tool.z, 0);
      if (skipLevel(z)) continue;
      const [cx, cy] = footprintCenter(tool);
      out.push({
        id: 'room:' + tool.id,
        kind: 'room',
        text: '地面 ' + z.toFixed(2) + ' m',
        pos: [cx, cy, z],
      });
      continue;
    }
    if (tool.type === 'corridor') {
      const path = (Array.isArray(tool.path) ? tool.path : []).filter((p) => Array.isArray(p) && p.length >= 2);
      if (!path.length) continue;
      const zOf = (p) => num(p[2], num(tool.z, 0));
      if (skipLevel(zOf(path[0]))) continue;
      const last = path.length - 1;
      for (const index of [0, last]) {
        if (index === 0 && last === 0) continue;
        const p = path[index];
        const z = zOf(p);
        out.push({
          id: 'corridor-end:' + tool.id + ':' + index,
          kind: 'corridor-end',
          text: z.toFixed(2) + ' m',
          pos: [num(p[0], 0), num(p[1], 0), z],
        });
      }
      for (let i = 0; i < path.length - 1; i += 1) {
        const a = path[i];
        const b = path[i + 1];
        const { angleDeg, rise } = segmentSlope(
          [num(a[0], 0), num(a[1], 0), zOf(a)],
          [num(b[0], 0), num(b[1], 0), zOf(b)],
        );
        out.push({
          id: 'corridor-seg:' + tool.id + ':' + i,
          kind: 'corridor-seg',
          text: angleDeg.toFixed(1) + '° · ' + rise.toFixed(2) + ' m',
          pos: [(num(a[0], 0) + num(b[0], 0)) / 2, (num(a[1], 0) + num(b[1], 0)) / 2, (zOf(a) + zOf(b)) / 2],
        });
      }
    }
  }

  const extent = selectionExtent(model, selection);
  if (extent) {
    const { box } = extent;
    const cx = (box[0] + box[1]) / 2;
    const cy = (box[2] + box[3]) / 2;
    out.push({ id: 'selection:bottom', kind: 'selection', text: '底 ' + box[4].toFixed(2) + ' m', pos: [cx, cy, box[4]] });
    out.push({ id: 'selection:top', kind: 'selection', text: '顶 ' + box[5].toFixed(2) + ' m', pos: [cx, cy, box[5]] });
  }
  return out;
}

// 多选（PLAN §10.3.4）：引用比较 / 加选去重 / 合并成「可一起动的单位」。
// 约定：一个 ref 形如 { type: 'shape' | 'group' | 'marker' | 'area', id }。
// 「单位」= 拖动 / 删除时真正一起处理的东西：工具物化出来的构件按 group 合成一件，
// 裸构件（没有 group）各自一件；标记 / 区域原样保留。

export function sameRef(a, b) {
  return Boolean(a) && Boolean(b) && a.type === b.type && a.id === b.id;
}

/** Ctrl / Shift 点选：已在集合里就移除，不在就加进去（返回新数组，不改入参）。 */
export function toggleRef(refs, ref) {
  const list = Array.isArray(refs) ? refs.slice() : [];
  if (!ref) return list;
  const index = list.findIndex((item) => sameRef(item, ref));
  if (index >= 0) {
    list.splice(index, 1);
    return list;
  }
  list.push({ type: ref.type, id: ref.id });
  return list;
}

/** 框选 / 全选：把一批 id 变成 ref 列表（同 id 只留一次）。 */
export function refsOfShapes(ids) {
  const out = [];
  const seen = new Set();
  for (const id of ids || []) {
    const key = String(id || '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ type: 'shape', id: key });
  }
  return out;
}

/** 框选命中一批标记 id → ref 列表（与 refsOfShapes 对称，可混选）。 */
export function refsOfMarkers(ids) {
  const out = [];
  const seen = new Set();
  for (const id of ids || []) {
    const key = String(id || '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ type: 'marker', id: key });
  }
  return out;
}

/** 选中集合 → 可一起动的单位（去重、按 group 合并）。 */
export function mergeToUnits(shapes, refs) {
  const out = [];
  const seen = new Set();
  const push = (unit) => {
    const key = `${unit.type}:${unit.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(unit);
  };
  const list = Array.isArray(shapes) ? shapes : [];
  for (const ref of refs || []) {
    if (!ref || !ref.id) continue;
    if (ref.type === 'shape') {
      const shape = list.find((item) => item.id === ref.id);
      if (shape && shape.group) {
        push({ type: 'group', id: shape.group });
        continue;
      }
      push({ type: 'shape', id: ref.id });
      continue;
    }
    push({ type: ref.type, id: ref.id });
  }
  return out;
}

/** 右栏批量卡片的标题：「已选 3 件（2 间房 · 1 扇门）」。kinds 由调用方按工具类型给名字。 */
export function selectionSummary(count, labels) {
  const list = Array.isArray(labels) ? labels.filter(Boolean) : [];
  if (!count) return '没有选中';
  if (!list.length) return `已选 ${count} 件`;
  return `已选 ${count} 件（${list.join(' · ')}）`;
}

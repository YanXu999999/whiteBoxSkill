// 流程图节点的高度区间 → 楼层带（1F / 2F…）：工作台与模型共用这一份口径。
//
// 规则（2026-12 起，楼层 / 图层只认流程图）：
//   ① 只有**手填**的高度区间定义楼层：`heightMin/heightMax`（`0 ≤ min ≤ max`），旧单值
//      `height`（图上 `高30m`）当 `[h, h]`。没填区间的节点退回区域 aabb 的 z 范围只用于显示 /
//      红字 / 组件默认高度，**不参与排名**（否则「一个区域一层」）。
//   ② 一个手填区间都没有（老工程 / 还没填）时不产生带，楼层退回 areas 的 z 聚类
//      （见 model.deriveLevels），图层照旧 1F / 2F…
//   ③ 去重后按 `(min, max)` 升序排，第 k 条 → `${k}F`；同一条区间同层。
//   ④ 归层：z 落在哪条带的 `[min, max]` 里就是哪层；两条带重叠或下界重合时取 **min 最大**
//      （更贴近）的那条；落在所有带外 → -1（没有层，白盒侧按「带外」处理）。
//
// 不许在别处再写一份排名 / 归层逻辑：桥（drawio-bridge.js）与编辑（edit.js）都走这里。

/** 手填高度区间 → [min, max]；没填（或非法）返回 null。与 import_flow.py 的 heightMin/heightMax 同口径。
 *  可以是负数（地下层）：区间就是世界高度，不要求从 0 起。 */
export function explicitIntervalOf(node) {
  const min = Number(node && node.heightMin);
  const max = Number(node && node.heightMax);
  if (Number.isFinite(min) && Number.isFinite(max) && min <= max) return [min, max];
  const single = Number(node && node.height);
  if (Number.isFinite(single) && single > 0) return [single, single];
  return null;
}

/** 节点数组 → 楼层带 `[{min, max, layer}]`（去重 + 升序 + 排名）。只看手填区间。 */
export function bandsFromNodes(nodes) {
  const unique = new Map();
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const interval = explicitIntervalOf(node);
    if (!interval) continue;
    const key = `${interval[0]}|${interval[1]}`;
    if (!unique.has(key)) unique.set(key, { min: interval[0], max: interval[1] });
  }
  const bands = [...unique.values()].sort((a, b) => a.min - b.min || a.max - b.max);
  bands.forEach((band, index) => { band.layer = `${index + 1}F`; });
  return bands;
}

/** level.json 里的节点 → 楼层带（保存后的口径；实时节点由渲染层自己算）。 */
export function bandsOfDoc(doc) {
  return bandsFromNodes(((doc && doc.flow) || {}).nodes || []);
}

/** 一条区间带的身份：只看高度范围（`layer` 是排名派生出来的，不算身份）。
 *  加一个区间更低的节点会让原来的 2F 改叫 3F —— 高度范围没变，还是同一条带。 */
export function bandRangeKey(band) {
  if (!band) return '';
  const min = Number(band.min);
  const max = Number(band.max);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return '';
  return `${min}|${max}`;
}

/** 对照改动前后的楼层带：哪些区间是新增的、哪些消失了、哪些还在。
 *  `layer` 名字可能因排名变化而不同；是否「同一条带」只认高度范围。 */
export function diffBands(before, after) {
  const oldList = Array.isArray(before) ? before.filter((band) => bandRangeKey(band)) : [];
  const newList = Array.isArray(after) ? after.filter((band) => bandRangeKey(band)) : [];
  const oldByKey = new Map(oldList.map((band) => [bandRangeKey(band), band]));
  const newByKey = new Map(newList.map((band) => [bandRangeKey(band), band]));
  return {
    added: newList.filter((band) => !oldByKey.has(bandRangeKey(band))),
    removed: oldList.filter((band) => !newByKey.has(bandRangeKey(band))),
    kept: newList.filter((band) => oldByKey.has(bandRangeKey(band)))
      .map((band) => ({ from: oldByKey.get(bandRangeKey(band)), to: band })),
  };
}

/** z 落在哪条带的 `[min, max]` 里：重叠 / 下界重合取 min 最大（更贴近）的那条，带外 -1。 */
export function bandIndexForZ(bands, z, tol = 0.01) {
  const value = Number(z);
  if (!Number.isFinite(value)) return -1;
  let hit = -1;
  let bestMin = -Infinity;
  const list = Array.isArray(bands) ? bands : [];
  for (let i = 0; i < list.length; i += 1) {
    const band = list[i];
    if (!band) continue;
    const min = Number(band.min);
    const max = Number(band.max);
    if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
    if (value < min - tol || value > max + tol) continue;
    if (min > bestMin) { bestMin = min; hit = i; }
  }
  return hit;
}

/** z 落在哪一层（层名）；带外返回空串。 */
export function bandLayerForZ(bands, z, tol = 0.01) {
  const index = bandIndexForZ(bands, z, tol);
  if (index < 0) return '';
  return String((bands[index] && bands[index].layer) || '');
}

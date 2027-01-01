// 山体部件数据模块：workbench/src/shared/mountain-parts.json 的读取口。
// JSON 由 workbench/tools/build.mjs 在构建期从 model-library/mountain/ 重新生成（幂等）。
// 零依赖 ESM：渲染层构建期内联，node --test 直接 import。

import data from './mountain-parts.json' with { type: 'json' };

/** 全部部件：{ [id]: { id, family, height, base, v, t } }。 */
export const MOUNTAIN_PARTS = data;

const IDS = Object.freeze(
  Object.keys(data && typeof data === 'object' ? data : {})
    .filter((id) => data[id] && typeof data[id] === 'object')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
);

function compareId(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 按 id 取一件部件；找不到返回 null。 */
export function mountainPart(id) {
  const key = String(id == null ? '' : id);
  if (!Object.prototype.hasOwnProperty.call(data, key)) return null;
  return data[key] || null;
}

/** 某个轮廓族（peak / skew / ridge / cliff / mesa / dome / wedge / rock / scree）的全部部件，按 id 升序。 */
export function mountainPartsByFamily(family) {
  const want = String(family == null ? '' : family);
  return IDS.filter((id) => data[id].family === want)
    .sort(compareId)
    .map((id) => data[id]);
}

/** 全部部件 id，按 id 升序。 */
export function mountainPartIds() {
  return IDS.slice();
}

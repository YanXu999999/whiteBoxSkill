// 栏杆的栅栏造型（2026-12-15）：数据里一根栏杆仍是一个 railing 件（length × thickness × height），
// 工作台 3D 按「立柱 + 三道横杆」画出来，跟 UE 自带的 Blockout_Railing 蓝图的栅栏外观一致。
// 纯函数只出栅栏各杆件在栏杆本地坐标里的盒子：x 沿栏杆长、y 沿厚度、z 向上，原点在栏杆中心。

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

/**
 * 一根栏杆 → 栅栏杆件。
 * @param {number} length 沿栏杆长（米）
 * @param {number} thickness 栏杆厚（米，决定立柱截面与横杆厚度，不超出原厚度的 1.25 倍）
 * @param {number} height 栏杆高（米）
 * @returns {{posts: Array<{center:number[],size:number[]}>, rails: Array<{center:number[],size:number[]}>}}
 */
export function fenceBarLayout(length, thickness, height) {
  const L = Math.max(0.05, Number(length) || 0.05);
  const T = Math.max(0.02, Number(thickness) || 0.1);
  const H = Math.max(0.1, Number(height) || 1);
  // 立柱：方柱，沿栏杆长与厚都取这个宽度；最少 6 cm、最多 18 cm，细栏杆也不会细到看不见。
  const post = Math.min(L, clamp(T, 0.06, 0.18));
  // 横杆截面：沿厚度略窄于立柱；高约 7% 栏杆高（1 m 栏杆 ≈ 7 cm），细但看得见。
  const railDepth = Math.min(T, Math.max(0.035, T * 0.72));
  const railHeight = clamp(H * 0.075, 0.035, 0.09);
  // 两端各一根 + 沿长度每约 2 m 一根中间柱（超长封顶 80 根，白盒显示够用又不至于卡）。
  const posts = Math.min(80, Math.max(2, Math.ceil(L / 2) + 1));
  const postX = (i) => {
    if (posts <= 1) return 0;
    const span = Math.max(0, L - post);
    return -span / 2 + (span * i) / (posts - 1);
  };
  const outPosts = [];
  for (let i = 0; i < posts; i += 1) {
    outPosts.push({ center: [postX(i), 0, 0], size: [post, post, H] });
  }
  // 横杆：常见护栏/木栅栏的三道（下 / 中 / 上），太矮时只放两道；长度夹在两根端柱内侧。
  const fractions = H >= 0.45 ? [0.22, 0.52, 0.82] : [0.3, 0.75];
  const railLength = Math.max(0.02, L - 2 * post);
  const rails = fractions.map((fraction) => ({
    center: [0, 0, -H / 2 + fraction * H],
    size: [railLength, railDepth, railHeight],
  }));
  return { posts: outPosts, rails };
}

/** 平铺的杆件列表（画几何时不用分立柱 / 横杆）。 */
export function fenceBars(length, thickness, height) {
  const layout = fenceBarLayout(length, thickness, height);
  return layout.posts.concat(layout.rails);
}

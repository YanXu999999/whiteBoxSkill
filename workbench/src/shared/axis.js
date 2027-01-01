// 坐标系换算：设计口径固定，引擎差异只在这里出现。
//
// 设计口径（level.json）：米，X 前 / Y 右 / Z 上，左手系（UE 习惯）。
//   UE    ：厘米，X 前 / Y 右 / Z 上，左手系  → 只换单位，不换轴。
//   Unity ：米，X 右 / Y 上 / Z 前，左手系    → (x,y,z) → (y,z,x)（循环置换，保手性）。
//   three ：米，X 右 / Y 上 / Z 朝屏幕外，右手系 → (x,y,z) → (x,z,-y)。
//
// three 用 (x,z,-y)：three X 直接是设计 X、three Y 是设计 Z（上）、three Z = -设计 Y。
// 因此 3D 画面与 2D 平面图（UE 轴：右 = 设计 X、上 = 设计 Y）同手性（换算行列式 +1）；
// 代价是 3D 画面相对 UE 真实关卡是左右镜像 —— 2026-12-09 用户拍板「3D 跟 2D」。
//
// 2D 平面图沿用 drawio 导出件的口径：世界 (x,y) → 画布 (x,-y)（SVG 的 y 向下）。
//
// 界面上的「轴模式」只影响**怎么看**，不改数据：默认 UE 轴，可切 Unity 轴。
//   UE   ：平面图 右 = 设计 X、上 = 设计 Y；引擎轴名 X/Y/Z 依次对应设计 X/Y/Z
//   Unity：平面图 右 = 设计 Y、上 = 设计 X（Unity 俯视 X 右、Z 上）；
//          引擎轴名 X/Y/Z 依次对应设计 Y/Z/X

export const DESIGN_AXES = Object.freeze({ forward: 'X', right: 'Y', up: 'Z', handedness: 'left' });

/** 两种引擎口径：平面图取哪两根设计轴、引擎轴名、单位、轴尖标签。 */
export const AXIS_MODES = Object.freeze({
  ue: {
    id: 'ue',
    label: 'UE 轴',
    unit: 'cm',
    unitScale: 100,
    // 引擎坐标 (X,Y,Z) 依次取哪根设计轴
    engineOrder: [0, 1, 2],
    // 设计轴 (x,y,z) 依次对应的引擎轴名
    engineNames: ['X', 'Y', 'Z'],
    // 平面图：u = 屏幕向右对应设计轴下标，v = 屏幕向上对应设计轴下标
    plan: { u: 0, v: 1 },
    tripod: [
      { engine: 'X', name: '前', design: [1, 0, 0], color: '#ff5d5d' },
      { engine: 'Y', name: '右', design: [0, 1, 0], color: '#3ddc84' },
      { engine: 'Z', name: '上', design: [0, 0, 1], color: '#4aa3ff' },
    ],
    hint: '设计口径：X 前 / Y 右 / Z 上（米）；UE 厘米 = ×100',
  },
  unity: {
    id: 'unity',
    label: 'Unity 轴',
    unit: 'm',
    unitScale: 1,
    engineOrder: [1, 2, 0],
    engineNames: ['Z', 'X', 'Y'],
    plan: { u: 1, v: 0 },
    tripod: [
      { engine: 'Z', name: '前', design: [1, 0, 0], color: '#ff5d5d' },
      { engine: 'X', name: '右', design: [0, 1, 0], color: '#3ddc84' },
      { engine: 'Y', name: '上', design: [0, 0, 1], color: '#4aa3ff' },
    ],
    hint: '设计口径：X 前 / Y 右 / Z 上（米）；Unity X 右 / Y 上 / Z 前',
  },
});

export function axisMode(id) {
  return AXIS_MODES[id] || AXIS_MODES.ue;
}

/** 设计点 (x,y) → 平面图坐标 (u,v)，v 向上。 */
export function planProject(mode, p) {
  const m = axisMode(mode).plan;
  return [p[m.u], p[m.v]];
}

export function planUnproject(mode, uv) {
  const m = axisMode(mode).plan;
  const out = [0, 0];
  out[m.u] = uv[0];
  out[m.v] = uv[1];
  return out;
}

/** AABB → 平面图矩形（u0 ≤ u1, v0 ≤ v1）。 */
export function aabbToPlanBox(mode, aabb) {
  const m = axisMode(mode).plan;
  const aMin = m.u === 0 ? aabb[0] : aabb[2];
  const aMax = m.u === 0 ? aabb[1] : aabb[3];
  const bMin = m.v === 0 ? aabb[0] : aabb[2];
  const bMax = m.v === 0 ? aabb[1] : aabb[3];
  return { u0: Math.min(aMin, aMax), u1: Math.max(aMin, aMax), v0: Math.min(bMin, bMax), v1: Math.max(bMin, bMax) };
}

/** 设计点 → 引擎坐标（保持米；乘单位换算交给调用方）。 */
export function designToEngine(mode, p) {
  const order = axisMode(mode).engineOrder;
  return [p[order[0]], p[order[1]], p[order[2]]];
}

/** 引擎坐标 → 设计点。 */
export function engineToDesign(mode, p) {
  const order = axisMode(mode).engineOrder;
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) out[order[i]] = p[i];
  return out;
}

/** 平面图的两根设计轴下标与引擎轴名，给手柄与读数用。 */
export function planAxes(mode) {
  const m = axisMode(mode);
  return {
    u: { design: m.plan.u, engine: m.engineNames[m.plan.u] },
    v: { design: m.plan.v, engine: m.engineNames[m.plan.v] },
  };
}

/** 设计轴下标（0 = 设计 X、1 = 设计 Y、2 = 设计 Z）→ 当前轴模式里的那根轴（引擎名 / 颜色）。 */
export function tripodOfDesign(mode, designIndex) {
  const list = axisMode(mode).tripod;
  return list.find((axis) => axis.design[designIndex] === 1) || null;
}

/** 2D 平面图上的两根轴（坐标轴 gizmo 用）：屏幕方向 + 引擎轴名 / 颜色。 */
export function planAxisInfo(mode) {
  const m = axisMode(mode);
  return [
    { design: m.plan.u, screen: [1, 0], tripod: tripodOfDesign(mode, m.plan.u) },
    { design: m.plan.v, screen: [0, -1], tripod: tripodOfDesign(mode, m.plan.v) },
  ];
}

/**
 * 平面图手柄 → 要改的 AABB 边下标（0..5）。
 * axis：'u'（屏幕左右）或 'v'（屏幕上下）；pos：0 = 左 / 上，1 = 右 / 下。
 * u 轴：屏幕左 = 该设计轴的最小边（design*2），右 = 最大边（design*2+1）。
 * v 轴：屏幕上方 = 该设计轴的**最大**边（屏幕 y 向上，v1 在上），下方 = 最小边 —— 与 u 轴相反。
 */
export function planEdgeIndex(mode, axis, pos) {
  const m = axisMode(mode).plan;
  const design = axis === 'v' ? m.v : m.u;
  const isMax = axis === 'v' ? pos === 0 : pos === 1;
  return design * 2 + (isMax ? 1 : 0);
}

export function designToUE(p) {
  return [p[0] * 100, p[1] * 100, p[2] * 100];
}

export function ueToDesign(p) {
  return [p[0] / 100, p[1] / 100, p[2] / 100];
}

export function designToUnity(p) {
  return [p[1], p[2], p[0]];
}

export function unityToDesign(p) {
  return [p[2], p[0], p[1]];
}

export function designToThree(p) {
  return [negZero(p[0]), negZero(p[2]), negZero(-p[1])];
}

export function threeToDesign(p) {
  return [negZero(p[0]), negZero(-p[2]), negZero(p[1])];
}

/** -0 与 0 在断言与 JSON 里会咬人，统一成 0。 */
function negZero(v) {
  return v + 0;
}

function norm(box) {
  return box.map((v) => v + 0);
}

/** 世界平面 (x,y) → SVG 画布 (x, -y)，SVG 的 y 轴向下。 */
export function designToCanvas2D(p) {
  return [p[0], -p[1]];
}

export function canvas2DToDesign(p) {
  return [p[0], -p[1]];
}

/** AABB 六值随坐标系一起换算（保持 min/max 语义）。 */
export function aabbToThree(aabb) {
  const a = designToThree([aabb[0], aabb[2], aabb[4]]);
  const b = designToThree([aabb[1], aabb[3], aabb[5]]);
  return norm([
    Math.min(a[0], b[0]), Math.max(a[0], b[0]),
    Math.min(a[1], b[1]), Math.max(a[1], b[1]),
    Math.min(a[2], b[2]), Math.max(a[2], b[2]),
  ]);
}

export function aabbToUnity(aabb) {
  const a = designToUnity([aabb[0], aabb[2], aabb[4]]);
  const b = designToUnity([aabb[1], aabb[3], aabb[5]]);
  return norm([
    Math.min(a[0], b[0]), Math.max(a[0], b[0]),
    Math.min(a[1], b[1]), Math.max(a[1], b[1]),
    Math.min(a[2], b[2]), Math.max(a[2], b[2]),
  ]);
}

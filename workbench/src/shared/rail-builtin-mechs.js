// 左栏「通道」组 4 个内置机关按钮（2026-12-31 批次③a，照效果图确认）：
// 移动平台 / 电梯 / 攀爬 / 传送点 —— 只是左栏的快捷放置按钮，绑到本关对应的机关设计卡；
// 不是几何工具：不进 TOOL_TYPES / TOOLS / TOOL_CATEGORIES，不动物化链。
// 纯数据 + 纯函数，不依赖 DOM / Electron，node --test 可直接调用。

/** 按钮 data-tool 的前缀：不跟几何工具 id 撞（`mech-builtin:<原型 id>`）。 */
export const RAIL_BUILTIN_MECH_PREFIX = 'mech-builtin:';

/** 4 个按钮（顺序 = 效果图里「断桥」下面的顺序）；needName = 本关那张机关设计卡的卡名。 */
export const RAIL_BUILTIN_MECHS = Object.freeze([
  Object.freeze({ protoId: 'mech.movingplatform01', needName: '机关_移动平台01', label: '移动平台' }),
  Object.freeze({ protoId: 'mech.stepelevator01', needName: '机关_踏步电梯01', label: '电梯' }),
  Object.freeze({ protoId: 'mech.climb01', needName: '机关_攀爬01', label: '攀爬' }),
  Object.freeze({ protoId: 'mech.teleport01', needName: '机关_传送点01', label: '传送点' }),
]);

/** 这个 data-tool 值是不是内置机关按钮。 */
export function isRailBuiltinMechTool(tool) {
  return String(tool || '').startsWith(RAIL_BUILTIN_MECH_PREFIX);
}

/** 按钮的 data-tool 值。 */
export function railBuiltinMechToolId(protoId) {
  return RAIL_BUILTIN_MECH_PREFIX + String(protoId || '');
}

/** 按原型 id 或完整 data-tool 值找按钮定义；找不到 → null。 */
export function railBuiltinMechById(id) {
  const key = String(id || '');
  const protoId = isRailBuiltinMechTool(key) ? key.slice(RAIL_BUILTIN_MECH_PREFIX.length) : key;
  return RAIL_BUILTIN_MECHS.find((item) => item.protoId === protoId) || null;
}

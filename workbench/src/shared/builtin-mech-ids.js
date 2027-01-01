// 内置 5 个机关（批次③b-2，2027-01-01 用户确认）：原型 id + 机关设计卡名。
// 纯数据 + 纯函数，不依赖 DOM / Electron，node --test 可直接 import。
// 这 5 个机关已经在左栏「通道」组的 4 个按钮（批次③a）与「门窗」组的可交互门里有入口，
// 所以原型库页（母版 + 本工程副本）与左栏「内容 → 机关」小节都不再重复列出它们。
// **只过滤显示，不改一个字节的数据**；口径见 references/data-model.md「工作台左栏」那一段。
export const BUILTIN_MECH_PROTO_IDS = Object.freeze([
  'mech.door01', 'mech.movingplatform01', 'mech.stepelevator01', 'mech.climb01', 'mech.teleport01',
]);
export const BUILTIN_MECH_NEED_NAMES = Object.freeze([
  '机关_门01', '机关_移动平台01', '机关_踏步电梯01', '机关_攀爬01', '机关_传送点01',
]);

/** 母版原型的 id 是不是内置 5 个之一（精确匹配；非字符串 / 空串一律 false）。 */
export function isBuiltinMechProtoId(id) {
  return typeof id === 'string' && BUILTIN_MECH_PROTO_IDS.includes(id);
}

/** 机关设计卡的卡名（prototypes.needs[].name）是不是内置 5 个之一（精确匹配；坏值一律 false）。 */
export function isBuiltinMechNeedName(name) {
  return typeof name === 'string' && BUILTIN_MECH_NEED_NAMES.includes(name);
}

/** 本工程副本是不是来自内置 5 个原型（看 copy.source.id；缺 source 的副本不算）。 */
export function isBuiltinMechCopy(copy) {
  return Boolean(copy && copy.source && isBuiltinMechProtoId(copy.source.id));
}

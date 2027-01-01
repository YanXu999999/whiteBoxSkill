// 旧工程字段兼容：读旧 device / mechanism 标记上的模型引用（只给 2D / 3D 显示用）。
// 旧机关模型库入口与新建逻辑已停用；旧字段 modelId / modelYaw 继续按原口径读出。
const MODEL_KINDS = Object.freeze(['mechanism', 'device']);

/** 某个机关 / 装置标记上挂的模型引用；不是这两类或没写 modelId 就返回 null。 */
export function modelRefOf(marker) {
  if (!marker || !MODEL_KINDS.includes(marker.kind)) return null;
  const attrs = marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs) ? marker.attrs : {};
  const modelId = typeof attrs.modelId === 'string' && attrs.modelId.trim() ? attrs.modelId.trim() : '';
  if (!modelId) return null;
  const raw = attrs.modelYaw;
  const yaw = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
  return { modelId, yaw };
}

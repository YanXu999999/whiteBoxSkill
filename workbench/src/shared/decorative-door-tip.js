// 老关卡装饰门提示（2026-12-31 批次②b）：载入关卡时，关卡里还有 type 'door' 的装饰门（不能开）
// 就用现有 toast 提示一次；同一关卡文件本次会话只提示一次，不拦载入、不改数据。
// 纯函数：不依赖 DOM / Electron，不改入参（seen 是调用方持有的会话集合）。

/** 关卡里装饰门（type 'door'）的扇数；新关卡默认放的是可交互门（mechdoor），不计。 */
export function decorativeDoorCount(model) {
  const tools = model && Array.isArray(model.tools) ? model.tools : [];
  return tools.filter((tool) => tool && tool.type === 'door').length;
}

/**
 * 该不该提示一次：该提示就返回文案（并把这份关卡记进 seen），不提示返回空串。
 * key = 关卡文件路径（没路径退回关卡号）；同一 key 第二次调用起一律返回空串。
 */
export function decorativeDoorTip(model, key, seen) {
  const count = decorativeDoorCount(model);
  const id = String(key || '');
  if (!(count > 0) || !seen || typeof seen.has !== 'function' || seen.has(id)) return '';
  seen.add(id);
  return `这个关卡里有 ${count} 扇门是装饰门（不能开），需要的话可以换成可交互门`;
}

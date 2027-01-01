// 命令行参数 → 要打开的关卡 JSON。
// 打包版是 [exe, ...args]，开发版是 [electron, ., ...args]；只认真实存在的 *.json，后面的参数优先。
const fs = require('node:fs');
const path = require('node:path');

function levelPathFromArgs(args, exists = fs.existsSync) {
  const list = Array.isArray(args) ? args.slice() : [];
  for (const arg of list.reverse()) {
    if (typeof arg !== 'string' || !arg.toLowerCase().endsWith('.json')) continue;
    const full = path.resolve(arg);
    if (exists(full)) return full;
  }
  return null;
}

module.exports = { levelPathFromArgs };

// 单实例与命令行：argv 取关卡路径 + 主进程确实只开一个窗口。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { levelPathFromArgs } = require('../src/main/argv.js');
const MAIN_SRC = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');

test('argv：只认真实存在的 *.json，忽略目录与其它参数', () => {
  const exists = (p) => p === path.resolve('C:/p/BuildWhiteboxTool/L01_Level.json');
  assert.equal(
    levelPathFromArgs(['.', 'C:/p/BuildWhiteboxTool/L01_Level.json'], exists),
    path.resolve('C:/p/BuildWhiteboxTool/L01_Level.json'),
  );
  assert.equal(levelPathFromArgs(['.', 'C:/p/不存在.json'], exists), null);
  assert.equal(levelPathFromArgs(['.', 'C:/p/BuildWhiteboxTool/design'], () => true), null);
  assert.equal(levelPathFromArgs([], () => true), null);
  assert.equal(levelPathFromArgs(null, () => true), null);
});

test('argv：多个 json 时后面的优先（和旧 cliLevelPath 一致）', () => {
  const picked = levelPathFromArgs(['C:/a/A_Level.json', 'C:/b/B_Level.json'], () => true);
  assert.equal(picked, path.resolve('C:/b/B_Level.json'));
});

test('主进程：先抢单实例锁，抢不到就退出，不建第二个窗口', () => {
  assert.match(MAIN_SRC, /app\.requestSingleInstanceLock\(\)/, '要抢单实例锁');
  assert.match(MAIN_SRC, /if \(!app\.requestSingleInstanceLock\(\)\) \{[\s\S]*?process\.exit\(0\)/, '抢不到锁要立刻退出');
  assert.ok(
    MAIN_SRC.indexOf('requestSingleInstanceLock') < MAIN_SRC.indexOf('createWindow();'),
    '抢锁必须在建窗口之前',
  );
});

test('主进程：重复运行时激活已有窗口，命令行带关卡就转发给它', () => {
  assert.match(MAIN_SRC, /app\.on\('second-instance'/, '要处理 second-instance');
  assert.match(MAIN_SRC, /focusWindow\(\)/, 'second-instance 里要激活窗口');
  assert.match(MAIN_SRC, /levelPathFromArgs\(\(commandLine \|\| \[\]\)\.slice\(1\)\)/, '要从第二实例参数里取关卡');
  assert.match(MAIN_SRC, /send\('level:open-path', file\)/, '要把关卡转给已有窗口');
});

test('主进程：自己写盘触发的 watch 不当成外部修改', () => {
  assert.match(MAIN_SRC, /const SELF_WRITE_GRACE_MS = 1200/);
  assert.match(MAIN_SRC, /Date\.now\(\) - selfWriteAt < SELF_WRITE_GRACE_MS/, 'watch 回调里要过滤自己的写盘');
  assert.match(MAIN_SRC, /if \(result && result\.ok\) selfWriteAt = Date\.now\(\)/, '保存成功后记时间戳');
});

test('渲染层：载入另一份关卡前先拦未保存的几何改动', () => {
  const renderer = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(renderer, /function guardLevelDirty\(then\)/);
  assert.match(renderer, /id: 'level-dirty-open'/, '弹窗要走弹窗栈');
  assert.match(renderer, /save\(\)\.then\(\(ok\) => \{ if \(ok\) then\(\); \}\)/, '「保存后打开」要等保存成功');
  // 四个入口都要经过守门：打开工程 / 打开关卡 / 新建关卡 / 第二个实例转来的路径
  assert.equal((renderer.match(/guardLevelDirty\(/g) || []).length, 5, '定义 1 处 + 调用 4 处');
});

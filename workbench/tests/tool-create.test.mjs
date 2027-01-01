// T6：主控接线（源码契约，不跑真渲染）。
// 口径：PLAN.md §9.3.1（5 类 13 工具的建件分支）、§9.3.3（参数 / 物化）、
// §9.3.4（窄檐必须挂墙、门窗族取下合墙）、§9.5 的 T6 行（main.js 归 T6）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');

/** 截一段源码：从 from 起、到 to 前为止（任一端找不到就红）。 */
function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

/** 建件分支体：从 createToolFromCanvas 到「打开 / 保存 / 校验」那一节。 */
const CREATE_SRC = slice(MAIN_SRC, 'function createToolFromCanvas', '// ---------- 打开 / 保存 / 校验 ----------');
/** 高度区间函数体。 */
const HEIGHT_SRC = slice(MAIN_SRC, 'function heightIntervalOfTool', 'function heightIntervalAfterMove');
/** 可走面取值函数体。 */
const WALKABLE_SRC = slice(MAIN_SRC, 'function walkableTopFor', 'function placementZFor');
/** 取下挂墙件的分支体。 */
const DETACH_SRC = slice(MAIN_SRC, "action === 'detach-door'", "action === 'toggle-end-link'");

test('createToolFromCanvas：15 个工具 id 都有分支（含房间类型四件），门 / 圆柱 / 通道老分支不动', () => {
  const IDS = [
    'room', 'corridor', 'polyroom', 'platform', 'polyplatform', 'wall', 'door', 'cylinder',
    'ledge', 'bridge', 'brokenbridge', 'porch', 'window', 'cone', 'cube',
  ];
  for (const id of IDS) {
    assert.match(
      CREATE_SRC,
      new RegExp(`payload\\.tool\\s*===\\s*'${id}'`),
      `createToolFromCanvas 缺 ${id} 分支`,
    );
  }
  // 老分支仍然照原样在（回归护栏：别在接线时把房间 / 通道拆了）
  assert.match(CREATE_SRC, /createRoom\(state\.doc, fitted\.rect, ctx\)/);
  assert.match(CREATE_SRC, /createCorridor\(state\.doc, corridorPath/);
  // 平台（没有墙的房间）：矩形走 fitRectToArea + createPlatform，自定义走折线 + createPolyPlatform
  assert.match(CREATE_SRC, /createPlatform\(state\.doc, fitted\.rect, ctx\)/, '矩形平台走 createPlatform');
  assert.match(CREATE_SRC, /createPolyPlatform\(state\.doc, payload\.path, ctx\)/, '自定义平台走 createPolyPlatform');
  // 圆柱属于装饰：落点先贴地（z 换成 groundZ），并记录挂载宿主
  assert.match(CREATE_SRC, /createCylinder\(state\.doc, fitted\.rect, \{/, '圆柱走 createCylinder');
  assert.match(CREATE_SRC, /z: groundZ == null \? ctx\.z : groundZ/, '有承托面才贴地，没有就按落点高度');
  assert.match(CREATE_SRC, /hostToolId: decorHostForRect\(fitted\.rect, levelIndex\)/, '落点托着的构件记成挂载宿主');
  assert.match(CREATE_SRC, /createDoor\(state\.doc, \[cx, cy\], payload\.direction/);
});

test('createToolFromCanvas：7 个新工具都调到 shared/leveltools.js 的建件函数', () => {
  for (const fn of [
    'createLedge', 'createBridge', 'createBrokenBridge',
    'createPorch', 'createWindow', 'createCone', 'createCube',
  ]) {
    assert.match(
      CREATE_SRC,
      new RegExp(`${fn}\\(state\\.doc`),
      `没有调用 ${fn}`,
    );
  }
  // 桥 / 断桥是 path 类：第三分量叠到「起点高度」上（2026-12-13 起与通道同口径，起点跟点中的构件走）
  assert.match(CREATE_SRC, /createBridge\(state\.doc, spanPath/, '桥用折线 spanPath');
  assert.match(CREATE_SRC, /createBrokenBridge\(state\.doc, spanPath/, '断桥用折线 spanPath');
  assert.match(CREATE_SRC, /startZ \+ \(Number\.isFinite\(Number\(p\[2\]\)\)/, '折线第三分量是相对爬升');
  // 门窗族挂墙：拖框中心 + 区域内夹 0.2，不在这里写死 sill / height
  assert.match(CREATE_SRC, /createPorch\(state\.doc, \[cx, cy\]/, '门廊取拖框中心');
  assert.match(CREATE_SRC, /createWindow\(state\.doc, \[cx, cy\]/, '窗户取拖框中心');
  assert.doesNotMatch(CREATE_SRC, /sill\s*:/, '窗户 sill 用记录默认值，不在接线处写死');
  // 装饰体块：与圆柱同一条收边路径，同样先贴地再建（有承托面才贴，没有就按落点高度）
  assert.match(CREATE_SRC, /createCone\(state\.doc, fitted\.rect, \{ \.\.\.ctx, z: groundZ == null \? ctx\.z : groundZ, hostToolId \}\)/);
  assert.match(CREATE_SRC, /createCube\(state\.doc, fitted\.rect, \{ \.\.\.ctx, z: groundZ == null \? ctx\.z : groundZ, hostToolId \}\)/);
});

test('createToolFromCanvas：窄檐拒绝提示走 result.reason + history.pop，建完不聚焦（只补最小平移）', () => {
  // 窄檐失败：createLedge 返回 ok:false 时统一走失败分支（弹 reason、弹掉空快照）
  const ledge = slice(CREATE_SRC, "payload.tool === 'ledge'", "payload.tool === 'bridge'");
  assert.match(ledge, /createLedge\(state\.doc, \[cx0, cy0\]/, '窄檐用拖框中心当墙面落点');
  assert.match(ledge, /result\.ok && result\.host/, '挂上墙才写「已挂墙」');
  assert.match(CREATE_SRC, /toast\(\(result && result\.reason\) \|\| '没有生成构件', 'bad'\)/, '失败提示用 result.reason');
  assert.match(CREATE_SRC, /state\.history\.pop\(\);\s*\n\s*toast\(\(result && result\.reason\)/, '失败要弹掉快照');
  // 建完一律不聚焦（focus 会把 zoom 抬到 2.2 并平移）：只在新件跑出画面时补一次最小平移
  assert.doesNotMatch(CREATE_SRC, /view2d\.focus\(/, '建完不再 focus 拽画面');
  assert.doesNotMatch(CREATE_SRC, /const noFocus/, '不再按工具类型分「聚不聚焦」');
  assert.match(CREATE_SRC, /view2d\.reveal\(state\.selection\)/, '2D 只补最小平移');
});

test('heightIntervalOfTool：15 个 type 都算得出高度区间，平台按「地面 + 板厚」算', () => {
  for (const type of [
    'room', 'polyroom', 'platform', 'polyplatform', 'corridor', 'wall', 'door', 'cylinder',
    'ledge', 'bridge', 'brokenbridge', 'porch', 'window', 'cone', 'cube',
  ]) {
    assert.match(
      HEIGHT_SRC,
      new RegExp(`tool\\.type\\s*===\\s*'${type}'`),
      `heightIntervalOfTool 缺 ${type} 分支`,
    );
  }
  // 窄檐：底面 = z + 距地高 − 板厚、顶面 = z + 距地高（拖高度轴改的是距地高）
  const ledge = slice(HEIGHT_SRC, "tool.type === 'ledge'", "tool.type === 'bridge'");
  assert.match(ledge, /const top = z \+ toolOwnHeight\(tool\)/, '窄檐顶面 = z + 距地高');
  assert.match(ledge, /return \[top - thickness, top\]/, '窄檐底面 = 顶面 − 板厚');
  // 平台没有墙：区间只到地面顶面
  const platform = slice(HEIGHT_SRC, "tool.type === 'platform'", "if (tool.type === 'corridor')");
  assert.match(platform, /return \[z - ft, z\]/, '平台区间 = 板底 .. 地面顶面');
  // 桥 / 断桥：折线 z 区间 - 板厚 .. + 栏杆高
  const bridge = slice(HEIGHT_SRC, "tool.type === 'bridge'", "tool.type === 'porch'");
  assert.match(bridge, /Math\.min\(\.\.\.zs\)/, '取下限');
  assert.match(bridge, /Math\.max\(\.\.\.zs\)/, '取上限');
  assert.match(bridge, /RAILING_HEIGHT/, '栏杆高用共享常量，不写死 1.0');
  assert.match(bridge, /tool\.railing === false \? 0/, '关掉栏杆就不加高');
  // 门廊：洞口净高 + 顶板厚
  const porch = slice(HEIGHT_SRC, "tool.type === 'porch'", "tool.type === 'window'");
  assert.match(porch, /toolOwnHeight\(tool\) \+ canopy/, '门廊要算到顶板上表面');
  // 窗 / 圆锥 / 立方体：z..z+height
  for (const [from, to] of [
    ["tool.type === 'window'", "tool.type === 'cone'"],
    ["tool.type === 'cone'", 'return [z - ft, z + wall]'],
  ]) {
    const body = slice(HEIGHT_SRC, from, to);
    assert.match(body, /return \[z, z \+ toolOwnHeight\(tool\)\]/, `${from} 区间应为 z..z+height`);
  }
});

test('walkableTopFor：可走 kinds 含 ledge（窄檐可站）', () => {
  assert.match(WALKABLE_SRC, /const kinds = new Set\(\[[^\]]*'floor'[^\]]*'platform'[^\]]*'bridge'[^\]]*'ledge'[^\]]*\]\)/,
    '窄檐要进可走面集合');
});

test('walkableTopFor：落点下面没有面时按这一层的地面（最低的平地面）算，不取最高面', () => {
  // 2026-12-12 用户拍板：层里有坡道 / 楼梯时，空地上新建的房间不能被拽到坡顶 / 楼梯顶那个高度。
  assert.match(WALKABLE_SRC, /isStandSurface\(shape\)/, '斜面（坡道 / 楼梯）不算落点面');
  const tail = WALKABLE_SRC.slice(WALKABLE_SRC.indexOf('const floors'), WALKABLE_SRC.lastIndexOf('return area.aabb[4]'));
  assert.match(tail, /Math\.min\(/, '层地面取最低的那块顶面');
  assert.doesNotMatch(WALKABLE_SRC, /Math\.max\(\.\.\.floors/, '不许再拿最高面当层底');
});

test('detach-door：窄檐走 detachLedge，门窗族（door / porch / window）走 detachDoor，其它 type 直接返回', () => {
  assert.match(DETACH_SRC, /if \(!tool \|\| !tool\.host\) return;/, '只有挂着的才谈取下');
  // 窄檐一支
  assert.match(DETACH_SRC, /tool\.type === 'ledge'/, '窄檐单独一支');
  assert.match(DETACH_SRC, /detachLedge\(state\.doc, tool\.id\)/, '窄檐用 detachLedge');
  assert.match(DETACH_SRC, /已把窄檐从墙上取下/, '窄檐取下要提示');
  // 门窗族一支（按 OPENER_TYPES 判，不写死 door）
  assert.match(DETACH_SRC, /OPENER_TYPES\.includes\(tool\.type\)/, '门窗族按 OPENER_TYPES 判');
  assert.match(DETACH_SRC, /detachDoor\(state\.doc, tool\.id\)/, '门窗族仍用 detachDoor');
  assert.match(DETACH_SRC, /if \(!OPENER_TYPES\.includes\(tool\.type\)\) return;/, '其它 type 直接 return');
  // 顺序：先判窄檐，再判门窗族（窄檐不在 OPENER_TYPES 里，顺序不能反）
  assert.ok(
    DETACH_SRC.indexOf("tool.type === 'ledge'") < DETACH_SRC.indexOf('OPENER_TYPES.includes(tool.type)'),
    '窄檐判断要在门窗族之前',
  );
});

test('成功后的收尾：选中首件 / 置脏 / 提交 / 重绘 / 只补最小平移 / 带件数与区域的提示', () => {
  const tail = slice(CREATE_SRC, 'const refs = result.refs', 'return true;');
  // 有机关落点的（可交互门）选落点，否则选首件构件。
  assert.match(tail, /setFocusedSelection\(result\.placement/);
  assert.match(tail, /\{ type: 'shape', id: refs\[0\]\.id \}/);
  assert.match(tail, /state\.dirty = true/);
  // 建工具也保画面：commitEdit 默认保镜头（不再 keepCamera: false 重新适配整关）
  assert.match(tail, /commitEdit\(\);/, '建完按默认保画面');
  assert.doesNotMatch(tail, /keepCamera: false/, '建构件不再要求重新适配');
  assert.match(tail, /renderAll\(\)/);
  assert.match(tail, /view2d\.reveal\(state\.selection\)/, '2D 里只补最小平移，不缩放');
  assert.doesNotMatch(tail, /view3d\.setModel/, '3D 已在 commitEdit 里保镜头重建过，不许再来一次 fitView');
  assert.match(tail, /已建\$\{toolLabel\(payload\.tool\)\}\$\{count\}/, '提示用 toolLabel + 件数');
  assert.match(tail, /area \? area\.id : '无区域'/, '提示带区域');
});

test('一次只建一件（2026-12-12 口径）：建成功就退出武装，失败留在原地可重试', () => {
  // 用户原话：现在不按 Esc 就一直处于创建状态，要改成每次创建一个。
  // 收口只做一处：成功分支里在 commitEdit / renderAll 之前 disarmTool()，界面重画一次就带上「不再武装」。
  const tail = slice(CREATE_SRC, 'const refs = result.refs', 'return true;');
  assert.match(tail, /const disarmed = disarmTool\(\)/, '建成功后要清武装');
  assert.ok(
    tail.indexOf('disarmTool()') < tail.indexOf('commitEdit()'),
    '先退武装再 commitEdit / 重画，工具栏高亮与视图里的工具预览才会一起收掉',
  );
  // 失败分支（result 不 ok）在成功块之前：不清武装，能马上在原地重试。
  const failAt = CREATE_SRC.indexOf("toast((result && result.reason) || '没有生成构件', 'bad')");
  assert.ok(failAt >= 0, '失败提示还在');
  assert.ok(failAt < CREATE_SRC.indexOf('const disarmed = disarmTool()'), '失败路径要先 return，别走到清武装');
  // 提示里说清「已经退出创建」，不然用户会以为工具坏了。
  assert.match(tail, /const quit = disarmed \? ' · 已退出创建' : ''/, '提示要带「已退出创建」');
  assert.match(tail, /已建\$\{toolLabel\(payload\.tool\)\}\$\{count\}[\s\S]*\$\{quit\}/, '退出提示拼在「已建…」后面');
  // 清武装与 Esc 取消共用一条路径：cancelTool 只是「清完再重画界面」。
  const disarmSrc = slice(MAIN_SRC, 'function disarmTool()', 'function cancelTool()');
  assert.match(disarmSrc, /state\.tool = ''/, 'disarmTool 清 state.tool');
  assert.match(disarmSrc, /syncToolViews\(\)/, 'disarmTool 同步视图的武装态');
  const cancelSrc = slice(MAIN_SRC, 'function cancelTool()', 'function conceptFallbackOrigin()');
  assert.match(cancelSrc, /if \(!disarmTool\(\)\) return;/, 'cancelTool 复用 disarmTool');
  assert.match(cancelSrc, /renderToolRail\(\)/, 'Esc 取消要重画左栏工具条');
  // 武装时的提示改成「建完一件自动退出」。
  assert.match(MAIN_SRC, /建完一件自动退出，Esc 取消/, '武装提示要说明建完自动退出');
  assert.match(MAIN_SRC, /建完一件自动退出 · Esc 取消/, '视图条提示同步');
  assert.doesNotMatch(CREATE_SRC, /createWbNodeFromCanvas/, '流程节点创建分支已删除');
});

test('import 面：新工具函数与 OPENER_TYPES / RAILING_HEIGHT 都从 leveltools.js 取', () => {
  const IMPORTS = slice(MAIN_SRC, 'toolById, toolLabel', "} from '../shared/leveltools.js'");
  for (const name of [
    'createLedge', 'createBridge', 'createBrokenBridge', 'createPorch',
    'createWindow', 'createCone', 'createCube', 'detachLedge',
    'OPENER_TYPES', 'RAILING_HEIGHT',
  ]) {
    assert.match(IMPORTS, new RegExp(`\\b${name}\\b`), `main.js 没从 leveltools.js 引入 ${name}`);
  }
});

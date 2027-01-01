// 墙体显示 / 隐藏（2026-12）：隐藏 = 这一段墙不物化，构建包与 UE 也就不会建它。
// 覆盖：房间四面 / 自定义房间逐条边 / 通道两侧；挂着门窗一起隐藏、显示后原样回来；
// 隐藏的墙不再当门窗落点；取消全部隐藏的兜底入口。
// 2026-12-13 用户拍板：装饰·墙（单独创建的墙）退出隐藏 —— 没有入口、老数据残留载入即清、不再影响物化。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createRoom, createPolyRoom, createWall, createCorridor, createDoor, createWindow,
  findTool, materializeAll, setPolyRoomPath, setCorridorPath, hostSides,
  setToolWallHidden, setToolAllWallsHidden, unhideAllWalls, stripLegacyWallHides,
  wallKeysOf, wallKeyOf, wallKeyFromPart, wallHidden, hiddenWallsOf, wallHiddenCount,
  hostSideHidden, findDoorHost, attachDoor,
} from '../src/shared/leveltools.js';

const AREA = { id: 'A1', aabb: [0, 40, 0, 30, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '墙体隐藏', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, ...extra };
}

function partsOf(doc, toolId) {
  return doc.birdseye.shapes.filter((shape) => shape.tool === toolId).map((shape) => String(shape.part || ''));
}

function wallPartsOf(doc, toolId) {
  return partsOf(doc, toolId).filter((key) => key.startsWith('wall:'));
}

/** 一组构件的几何指纹（忽略 id，只看 kind + 坐标）：显示 / 隐藏来回切后必须逐值一致。 */
function fingerprint(doc, toolId) {
  return doc.birdseye.shapes
    .filter((shape) => shape.tool === toolId)
    .map((shape) => `${shape.part}|${shape.kind}|${shape.aabb.map((value) => value.toFixed(6)).join(',')}`)
    .sort();
}

function makeRoom() {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  assert.equal(res.ok, true, res.reason);
  return { doc, room: res.tool, door: res.door };
}

test('房间：隐藏南墙只去掉那一面墙，连着的门一起隐藏；显示后逐值回到原样', () => {
  const { doc, room, door } = makeRoom();
  const before = fingerprint(doc, room.id);
  assert.ok(partsOf(doc, room.id).includes('floor'));
  assert.ok(wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:s:')));
  assert.deepEqual(door.host, { tool: room.id, side: 's', seg: 0 }, '默认可交互门挂南墙');

  const hidden = setToolWallHidden(doc, room.id, wallKeyOf('s', 0), true);
  assert.equal(hidden.ok, true, hidden.reason);
  assert.deepEqual(room.hiddenWalls, ['s:0']);
  assert.ok(!wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:s:')), '南墙不物化');
  assert.ok(partsOf(doc, room.id).includes('floor'), '地面还在');
  for (const side of ['n', 'e', 'w']) {
    assert.ok(wallPartsOf(doc, room.id).some((key) => key.startsWith(`wall:${side}:`)), `${side} 墙还在`);
  }
  assert.deepEqual(partsOf(doc, door.id), [], '挂在隐藏墙上的门不物化');
  assert.deepEqual(door.host, { tool: room.id, side: 's', seg: 0 }, '宿主关系保留（显示墙后一起回来）');

  const shown = setToolWallHidden(doc, room.id, 's:0', false);
  assert.equal(shown.ok, true, shown.reason);
  assert.equal(Object.prototype.hasOwnProperty.call(room, 'hiddenWalls'), false, '全显示后不留空字段');
  assert.deepEqual(fingerprint(doc, room.id), before, '几何逐值回到隐藏前');
  assert.ok(wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:s:')), '墙和门洞一起回来');
});

test('房间：全部隐藏后只剩地面，unhideAllWalls 一次显示回来', () => {
  const { doc, room, door } = makeRoom();
  const before = fingerprint(doc, room.id);
  const all = setToolAllWallsHidden(doc, room.id, true);
  assert.equal(all.ok, true, all.reason);
  assert.deepEqual([...room.hiddenWalls].sort(), ['e:0', 'n:0', 's:0', 'w:0']);
  assert.deepEqual(partsOf(doc, room.id), ['floor']);
  assert.deepEqual(partsOf(doc, door.id), []);
  assert.equal(wallHiddenCount(doc), 4);

  const out = unhideAllWalls(doc);
  assert.equal(out.changed, true);
  assert.equal(out.count, 4);
  assert.equal(wallHiddenCount(doc), 0);
  assert.deepEqual(fingerprint(doc, room.id), before);
  assert.ok(wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:s:')), '南墙和门洞一起回来');
});

test('房间：隐藏的墙不再当门窗落点，也不接受挂门', () => {
  const { doc, room, door } = makeRoom();
  setToolWallHidden(doc, room.id, 's:0', true);
  // 南墙中心线（y = 2 + 0.15）附近拖门：这面墙已隐藏，不应成为宿主。
  const found = findDoorHost(doc, [5, 2.15], { width: 1, excludeDoorId: door.id });
  assert.ok(!found || found.side !== 's', '隐藏墙不被吸附');
  assert.equal(found, null, '附近没有别的墙就落成自由门');

  const free = createDoor(doc, [5, 2.15], 'x', ctx());
  assert.equal(free.ok, true, free.reason);
  assert.equal(free.tool.host, null, '落成自由门');
  const attach = attachDoor(doc, free.tool.id, room.id, 's', 0, 0.5);
  assert.equal(attach.ok, false);
  assert.match(String(attach.reason), /已隐藏/);
});

test('房间：窗跟着隐藏墙一起消失，显示后回到原位', () => {
  const { doc, room } = makeRoom();
  const win = createWindow(doc, [7.85, 4.5], 'x', ctx());
  assert.equal(win.ok, true, win.reason);
  assert.deepEqual(win.tool.host, { tool: room.id, side: 'e', seg: 0 });
  const before = fingerprint(doc, win.tool.id);
  assert.ok(before.length > 0);

  setToolWallHidden(doc, room.id, 'e:0', true);
  assert.deepEqual(partsOf(doc, win.tool.id), []);
  assert.equal(hostSideHidden(doc, win.tool), true);

  setToolWallHidden(doc, room.id, 'e:0', false);
  assert.deepEqual(fingerprint(doc, win.tool.id), before);
  assert.equal(hostSideHidden(doc, win.tool), false);
});

test('自定义房间：逐条边隐藏；相邻两边都隐藏时角柱一起去掉', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, [[2, 2], [8, 2], [8, 6], [5, 6], [5, 9], [2, 9]], {
    area: AREA, z: 0, wallHeight: 3,
  });
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  assert.deepEqual(wallKeysOf(doc, room), ['in:0', 'in:1', 'in:2', 'in:3', 'in:4', 'in:5']);

  setToolWallHidden(doc, room.id, 'in:0', true);
  assert.ok(!wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:in:0:')));
  // 角柱 0 夹在边 5 / 边 0 之间、角柱 1 夹在边 0 / 边 1 之间：只隐藏一条边都还在。
  assert.ok(partsOf(doc, room.id).includes('joint:in:0'));
  assert.ok(partsOf(doc, room.id).includes('joint:in:1'));

  setToolWallHidden(doc, room.id, 'in:1', true);
  assert.ok(!partsOf(doc, room.id).includes('joint:in:1'), '两边都隐藏的角柱一起去掉');
  assert.ok(partsOf(doc, room.id).includes('joint:in:0'), '另一边还连着，角柱留下');
  assert.ok(wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:in:2:')), '其它边不动');

  setToolAllWallsHidden(doc, room.id, false);
  assert.equal(hiddenWallsOf(room).length, 0);
  assert.ok(partsOf(doc, room.id).includes('joint:in:1'), '显示后角柱回来');
});

test('装饰墙：不再支持隐藏（2026-12-13 用户拍板）—— 没有墙段键、改不了，老数据残留也不影响物化', () => {
  const doc = blankDoc();
  const res = createWall(doc, { x0: 2, x1: 8, y0: 20, y1: 20.3 }, 'x', ctx());
  assert.equal(res.ok, true, res.reason);
  const wall = res.tool;
  const before = fingerprint(doc, wall.id);
  assert.ok(before.length > 0);
  assert.deepEqual(wallKeysOf(doc, wall), [], '装饰墙没有可隐藏的墙段');

  const hide = setToolWallHidden(doc, wall.id, 'main:0', true);
  assert.equal(hide.ok, false, '单独创建的墙不能隐藏');
  const all = setToolAllWallsHidden(doc, wall.id, true);
  assert.equal(all.ok, false);
  assert.equal(wall.hiddenWalls, undefined, '写不进去');

  // 老工程残留：载入时清掉字段，墙照旧物化、也不计数。
  wall.hiddenWalls = ['main:0'];
  materializeAll(doc);
  assert.deepEqual(fingerprint(doc, wall.id), before, '残留记录不再让墙消失');
  assert.equal(wallHiddenCount(doc), 0, '不计入「已隐藏 N 面墙」');
  assert.equal(stripLegacyWallHides(doc), 1, '清掉 1 个工具的残留字段');
  assert.equal(wall.hiddenWalls, undefined);
  assert.equal(stripLegacyWallHides(doc), 0, '清过就不再清');
});

test('装饰墙上的门窗：宿主墙的残留隐藏记录不再把门窗一起藏掉', () => {
  const doc = blankDoc();
  const res = createWall(doc, { x0: 2, x1: 8, y0: 20, y1: 20.3 }, 'x', ctx());
  assert.equal(res.ok, true, res.reason);
  const wall = res.tool;
  const door = createDoor(doc, [5, 20.15], 'x', ctx());
  assert.equal(door.ok, true, door.reason);
  const attached = attachDoor(doc, door.tool.id, wall.id, 'main', 0, 0.5);
  assert.equal(attached.ok, true, attached.reason);
  assert.ok(partsOf(doc, door.tool.id).length > 0);

  wall.hiddenWalls = ['main:0'];
  materializeAll(doc);
  assert.equal(hostSideHidden(doc, door.tool), false, '装饰墙不支持隐藏：残留键不算数');
  assert.ok(partsOf(doc, door.tool.id).length > 0, '门照旧物化');
  stripLegacyWallHides(doc);
});

test('通道：逐段逐侧隐藏；转角补块跟着那段墙一起隐藏；显示后逐值回来', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5], [14, 8]], { area: AREA, z: 0, width: 2.4 });
  assert.equal(res.ok, true, res.reason);
  const corridor = res.tool;
  assert.deepEqual(wallKeysOf(doc, corridor), ['left:0', 'right:0', 'left:1', 'right:1']);
  const before = fingerprint(doc, corridor.id);
  assert.ok(partsOf(doc, corridor.id).includes('floor:seg:0'), '地面还在');

  const miters = partsOf(doc, corridor.id).filter((key) => key.startsWith('wall:miter:1:'));
  assert.equal(miters.length, 2, '非 90° 转角两块补块');
  const side = miters[0].split(':')[4];   // wall:miter:1:in:left → left
  assert.ok(['left', 'right'].includes(side));

  setToolWallHidden(doc, corridor.id, `${side}:0`, true);
  assert.ok(!wallPartsOf(doc, corridor.id).some((key) => key.startsWith(`wall:${side}:0:`)));
  assert.ok(!partsOf(doc, corridor.id).includes(`wall:miter:1:in:${side}`), '这段墙的补块一起隐藏');
  assert.ok(partsOf(doc, corridor.id).includes(`wall:miter:1:out:${side}`), '另一段还连着，它的补块留下');

  setToolWallHidden(doc, corridor.id, `${side}:1`, true);
  assert.ok(!partsOf(doc, corridor.id).includes(`wall:miter:1:out:${side}`));

  setToolAllWallsHidden(doc, corridor.id, false);
  assert.equal(hiddenWallsOf(corridor).length, 0);
  assert.deepEqual(fingerprint(doc, corridor.id), before, '几何逐值回到隐藏前');
});

test('通道：隐藏的侧墙不吸附门、不接受挂门；段数变了清掉隐藏表', () => {
  const doc = blankDoc();
  const res = createCorridor(doc, [[2, 5], [12, 5]], { area: AREA, z: 0, width: 2.4 });
  assert.equal(res.ok, true, res.reason);
  const corridor = res.tool;
  const side = hostSides(doc, corridor).find((item) => item.side === 'left' && item.seg === 0);
  assert.ok(side, '左侧墙存在');
  const drop = [Number(side.center[0]), Number(side.center[1])];

  setToolWallHidden(doc, corridor.id, 'left:0', true);
  const found = findDoorHost(doc, drop, { width: 1 });
  assert.ok(!found || found.side !== 'left', '隐藏的左侧墙不被吸附');

  const free = createDoor(doc, [20, 20], 'x', ctx());
  assert.equal(free.ok, true, free.reason);
  const attach = attachDoor(doc, free.tool.id, corridor.id, 'left', 0, 0.5);
  assert.equal(attach.ok, false);
  assert.match(String(attach.reason), /已隐藏/);

  const path = [[2, 5], [12, 5], [14, 8]];
  setCorridorPath(doc, corridor.id, path, AREA);
  assert.equal(corridor.path.length, 3, '变成两段');
  assert.equal(corridor.hiddenWalls, undefined, '段数变了，隐藏表清空');
  assert.ok(wallPartsOf(doc, corridor.id).some((key) => key.startsWith('wall:left:0:')), '墙回来');
});

test('自定义房间：边数变了就清掉隐藏表（不会把另一条边当成隐藏的那条）', () => {
  const doc = blankDoc();
  const res = createPolyRoom(doc, [[2, 2], [8, 2], [8, 6], [5, 6], [5, 9], [2, 9]], {
    area: AREA, z: 0, wallHeight: 3,
  });
  assert.equal(res.ok, true, res.reason);
  const room = res.tool;
  setToolWallHidden(doc, room.id, 'in:0', true);
  assert.deepEqual(room.hiddenWalls, ['in:0']);

  const out = setPolyRoomPath(doc, room.id, [[2, 2], [8, 2], [8, 9], [2, 9]], AREA);
  assert.equal(out.ok, true, out.reason);
  assert.equal(room.polygon.length, 4);
  assert.equal(room.hiddenWalls, undefined, '边数变了，隐藏表清空');
  assert.ok(wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:in:0:')), '四面墙都回来');
});

test('墙段键：part → 键的小口径（房间 / 自定义房间 / 装饰墙 / 通道）', () => {
  assert.equal(wallKeyFromPart('wall:s:seg:0'), 's:0');
  assert.equal(wallKeyFromPart('wall:n:head:D1'), 'n:0');
  assert.equal(wallKeyFromPart('wall:in:2:seg:1'), 'in:2');
  assert.equal(wallKeyFromPart('wall:main:seg:0'), 'main:0');
  assert.equal(wallKeyFromPart('wall:left:1:seg:0'), 'left:1');
  assert.equal(wallKeyFromPart('floor'), '');
  assert.equal(wallKeyOf('e', 3), 'e:3');
});

test('不支持的墙类型与非法键：给 ok:false，不动数据', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 2, x1: 8, y0: 2, y1: 7 }, ctx());
  const room = res.tool;
  const bad = setToolWallHidden(doc, room.id, 'in:0', true);
  assert.equal(bad.ok, false);
  assert.equal(room.hiddenWalls, undefined);

  // 隐藏表里混进不存在的键：物化时按「存在的墙」过滤，不会让别的墙一起消失。
  room.hiddenWalls = ['n:0', 'in:3'];
  materializeAll(doc);
  assert.ok(!wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:n:')));
  assert.ok(wallPartsOf(doc, room.id).some((key) => key.startsWith('wall:s:')));
  assert.deepEqual(hiddenWallsOf(room), ['n:0', 'in:3'], '只读 helper 不擅自改数据');
});

test('源码契约：切换墙的显示后 2D 画布要重画（commitEdit 只刷 3D）', () => {
  const main = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  const toggleStart = main.indexOf("action === 'toggle-wall'");
  const toggle = main.slice(toggleStart, main.indexOf("action === 'detach-decor'", toggleStart));
  assert.ok(toggle.length > 0, '找得到切换墙体的分支');
  assert.match(toggle, /commitEdit\(\);[\s\S]{0,160}renderAll\(\);/, '切换后 renderAll 刷 2D');

  const start = main.indexOf("$('btnHiddenWalls').addEventListener");
  assert.ok(start >= 0, '找得到「已隐藏 N 面墙」按钮');
  const all = main.slice(start, start + 900);
  assert.match(all, /unhideAllWalls/);
  assert.match(all, /commitEdit\(\);[\s\S]{0,120}renderAll\(\);/, '一键显示后 renderAll 刷 2D');
});

test('点墙快捷开关：鼠标左侧 30px 的隐藏/显示按钮（源码契约）', () => {
  const html = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="wallQuick"/, 'index.html 有快捷开关按钮');

  const main = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(main, /onSelect: \(ref, point\) => \{[\s\S]{0,260}?updateWallQuick\(ref, point\);/, '2D/3D 选中后更新快捷开关');
  assert.match(main, /if \(!add && isRefInSelection\(ref\)\)/, '多选里按住已选件不塌成单选');
  assert.match(main, /q\.x - 30 - width/, '按钮右边贴鼠标左侧 30px');
  assert.match(main, /function toggleWallQuick\(\)/, '按钮能隐藏/显示这段墙');
  assert.match(main, /hiddenWallsOf\(tool\)\.includes\(q\.key\)/, '按钮文案按数据实时刷新');
  assert.match(main, /renderWallQuick\(\);/, 'renderAll 里刷新按钮');

  const v2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
  assert.match(v2, /callbacks\.onSelect\(\{ type: hit\.type, id: hit\.id \}, \{ x: event\.clientX, y: event\.clientY, add: false \}\)/, '2D 把鼠标点传出去（加选统一走 Shift 轻点）');
  assert.match(v2, /const selIsWall = Boolean\(selShape && selShape\.tool/, '选中墙时只点亮这一面墙');

  const v3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
  assert.match(v3, /callbacks\.onSelect\(hit\.ref, \{ x: event\.clientX, y: event\.clientY, add: false \}\)/, '3D 把鼠标点传出去（Ctrl 不再加选，加选走 Shift 轻点）');
});

test('顶部中央按钮：选中房间 / 通道时出「隐藏全部墙体 / 显示全部墙体」（源码契约）', () => {
  const html = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="roomWallsQuick"/, 'index.html 有顶部按钮容器');

  const main = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(main, /function renderRoomWallsQuick\(\)/, '有渲染函数');
  assert.match(main, /隐藏全部墙体/, '按钮文案：隐藏全部墙体');
  assert.match(main, /显示全部墙体/, '按钮文案：显示全部墙体');
  assert.match(main, /data-action="room-walls-hide"/);
  assert.match(main, /data-action="room-walls-show"/);
  assert.match(main, /setToolAllWallsHidden\(state\.doc, tool\.id, hide\)/, '一次隐藏 / 显示这个工具的全部墙');
  const renderAllFn = main.slice(main.indexOf('function renderAll()'), main.indexOf('function renderTopbar()'));
  assert.match(renderAllFn, /renderRoomWallsQuick\(\);/, 'renderAll 里刷新顶部按钮');
  const selectFn = main.slice(main.indexOf('function select(ref'), main.indexOf('/** 定位一个对象前'));
  assert.match(selectFn, /syncSelectionViews\(\);/, '选中变化时刷新');
  assert.match(main, /function syncSelectionViews\(\)[\s\S]{0,900}?renderRoomWallsQuick\(\);/, '刷新里重画顶部按钮');
  assert.match(main, /const show = info && !state\.tool && !state\.measure\.on/, '武装工具 / 量尺时不显示');

  const css = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.room-walls-quick \{/, '有浮动按钮样式');
  assert.match(css, /\.room-walls-quick \.rw-btn\.primary/, '主按钮样式');

  const v2 = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
  assert.match(v2, /project\(wx, wy\) \{ return worldToScreen\(/, '2D 提供世界 → 屏幕投影');
  const v3 = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
  assert.match(v3, /projectPoint\(pos\)/, '3D 提供世界 → 屏幕投影');
});

test('装饰四类：顶部不出隐藏按钮，统一改出「从构件上取下」；右栏不再放取下按钮（源码契约）', () => {
  const main = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
  assert.match(main, /const detach = isDecorType\(tool\.type\) && Boolean\(tool\.host\)/,
    '四类装饰只要是挂着的就在顶部出「取下」');
  assert.match(main, /data-action="detach-decor"[^`]*从构件上取下/, '按钮文案与动作');
  assert.match(main, /if \(!keys\.length && !detach\) return null;/, '没有墙段键也没有取下入口就不出整条');
  assert.match(main, /if \(info\.total > 0\) \{/, '墙段为 0 时不出「隐藏全部墙体 / 显示全部墙体」');
  assert.match(main, /if \(btn\.dataset\.action === 'detach-decor'\) \{ detachSelectedDecor\(\); return; \}/, '顶部按钮能真取下');
  assert.match(main, /function detachSelectedDecor\(\)[\s\S]{0,900}?setDecorHost\(state\.doc, tool\.id, ''\)/, '取下走 setDecorHost');
  // 点墙快捷开关（鼠标左侧 30px）：装饰墙的墙段键不在 wallKeysOf 里 → 不出「隐藏墙」；
  // 2026-12-15 起装饰墙仍可出「替换为栏杆（G）」（railKeysOf 包含 wall）。
  assert.match(main, /const hideable = wallKeysOf\(state\.doc, tool\)\.includes\(key\);/, '装饰墙没有可隐藏键');
  assert.match(main, /const railable = railKeysOf\(state\.doc, tool\)\.includes\(key\);/, '装饰墙可换栏杆');
  assert.match(main, /if \(!hideable && !railable\) return null;/, '两者都没有才不出快捷按钮');

  const panels = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
  assert.doesNotMatch(panels, /data-action="detach-decor"/, '右栏不再放取下按钮（四类装饰都搬到顶部）');
  assert.match(panels, /「从构件上取下」在视口顶部中央/, '右栏写明按钮搬家了');
  const wallBranch = panels.slice(panels.indexOf("'墙长（米）'"), panels.indexOf("tool.type === 'door'"));
  assert.doesNotMatch(wallBranch, /wallBlock\(/, '装饰·墙右栏没有「墙体」隐藏块');

  const lv = readFileSync(new URL('../src/shared/leveltools.js', import.meta.url), 'utf8');
  assert.match(lv, /export const WALL_HIDE_TYPES = \['room', 'polyroom', 'corridor'\];/, '装饰墙退出可隐藏类型');
});

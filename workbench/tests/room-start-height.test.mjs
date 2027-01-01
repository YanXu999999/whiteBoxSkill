// 房间类型（房间 / 自定义房间 / 矩形平台 / 自定义平台）新建的基础高度（2026-12-13 用户口径）：
//   ① 初始点击位置下面有能站的面（房间 / 平台地面、桥面、窄檐、立方体 / 圆柱顶面；斜面不算）→ 取它的顶面；
//   ② 否则按当前选中层的层底（选中「全部」按 1F）；
//   ③ 连楼层都没有 → 0。
// 这里锁三样：纯函数规则、主控不再走旧兜底、2D / 3D 把「初始点击位置」带出去。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ROOMTYPE_IDS, isRoomTypeTool, pointOf, roomBaseZ, roomGroundAt, selectedLevelBaseZ,
} from '../src/shared/room-base.js';
import { makeObb } from '../src/shared/obb.js';

const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const PANELS = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
const VIEW2D = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const VIEW3D = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');

const LEVELS = [
  { index: 0, z: 0, zmax: 6, name: '1F' },
  { index: 1, z: 6, zmax: 12, name: '2F' },
];

/** 造一件最小的 shape：aabb 的顶面 = z1。 */
function shape(kind, z1, extra = {}) {
  return { id: 'S1', kind, aabb: [0, 4, 0, 2, z1 - 0.4, z1], ...extra };
}

function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

// ---------------- 工具范围 ----------------

test('房间类型四件：房间 / 自定义房间 / 矩形平台 / 自定义平台；通道 / 桥 / 装饰不算', () => {
  assert.deepEqual(ROOMTYPE_IDS, ['room', 'polyroom', 'platform', 'polyplatform']);
  for (const id of ROOMTYPE_IDS) assert.equal(isRoomTypeTool(id), true, id + ' 应算房间类型');
  for (const id of ['corridor', 'bridge', 'brokenbridge', 'ledge', 'wall', 'door', 'cube', '']) {
    assert.equal(isRoomTypeTool(id), false, id + ' 不该算');
  }
});

// ---------------- 第一档：初始点击位置的能站面 ----------------

test('能站的面：房间 / 平台地面、桥面、窄檐、立方体 / 圆柱顶面都算（取顶面高度）', () => {
  for (const kind of ['floor', 'platform', 'bridge', 'ledge', 'cube', 'cylinder']) {
    const out = roomBaseZ({ shapes: [shape(kind, 5)], levels: LEVELS, levelIndex: 0, point: { x: 2, y: 1 } });
    assert.equal(out.z, 5, kind + ' 应该算');
    assert.equal(out.from, 'surface');
  }
});

test('能站的面：墙 / 门 / 窗 / 门廊 / 栏杆 / 圆锥不算（落到选中层）', () => {
  for (const kind of ['wall', 'door', 'window', 'porch', 'railing', 'cone']) {
    const out = roomBaseZ({ shapes: [shape(kind, 3)], levels: LEVELS, levelIndex: 1, point: { x: 2, y: 1 } });
    assert.equal(out.z, 6, kind + ' 不该抬高基础高度');
    assert.equal(out.from, 'level');
  }
});

test('斜面不算：带坡度的地面（坡道 / 斜板）不当落点面', () => {
  const obb = makeObb({ center: [2, 1, 1], size: [4, 2, 0.2], yaw: 0, pitch: 20 });
  const sloped = { id: 'S9', kind: 'floor', aabb: [0, 4, 0, 2, 0.2, 2.3], obb };
  const out = roomBaseZ({ shapes: [sloped], levels: LEVELS, levelIndex: 0, point: { x: 2, y: 1 } });
  assert.equal(out.z, 0, '坡道不抬高');
  assert.equal(out.from, 'level');
});

test('倾斜 / 翻滚过的立方体 / 圆柱顶面不算（不是水平面，站不住）', () => {
  const obb = makeObb({ center: [2, 1, 1.5], size: [2, 2, 3], yaw: 20, pitch: 25 });
  const tilted = { id: 'C1', kind: 'cube', aabb: [0, 4, 0, 2, 0, 3], obb };
  const out = roomBaseZ({ shapes: [tilted], levels: LEVELS, levelIndex: 0, point: { x: 2, y: 1 } });
  assert.equal(out.z, 0);
  assert.equal(out.from, 'level');
});

test('点不在面上 / 没有点 → 落到选中层，不猜', () => {
  const only = [shape('floor', 5)];
  for (const point of [{ x: 50, y: 50 }, null, undefined, { x: NaN, y: 1 }, [1]]) {
    const out = roomBaseZ({ shapes: only, levels: LEVELS, levelIndex: 0, point });
    assert.equal(out.z, 0, '没点中就用选中层：' + JSON.stringify(point));
    assert.equal(out.from, 'level');
  }
});

test('叠着几个面时取最高的那一块（2F 的楼板压着 1F 的楼板 → 按上面的算）', () => {
  const shapes = [
    { id: 'L', kind: 'floor', aabb: [0, 4, 0, 2, -0.4, 0] },
    { id: 'U', kind: 'floor', aabb: [0, 4, 0, 2, 5.6, 6] },
  ];
  const out = roomBaseZ({ shapes, levels: LEVELS, levelIndex: 0, point: { x: 2, y: 1 } });
  assert.equal(out.z, 6);
  assert.equal(out.shapeId, 'U');
});

test('roomGroundAt / pointOf：接受 {x,y} 与 [x,y]，坏点返回 null', () => {
  assert.deepEqual(pointOf([1, 2]), { x: 1, y: 2 });
  assert.deepEqual(pointOf({ x: 1, y: 2 }), { x: 1, y: 2 });
  for (const bad of [null, undefined, '1,2', { x: 'a', y: 2 }]) assert.equal(pointOf(bad), null);
  assert.equal(roomGroundAt([shape('floor', 3)], null), null);
  assert.equal(roomGroundAt([shape('floor', 3)], { x: 2, y: 1 }).z, 3);
});

// ---------------- 第二 / 三档：选中层 / 1F ----------------

test('选中哪一层就按那层的层底；选中「全部」（-1）按 1F', () => {
  assert.equal(selectedLevelBaseZ(LEVELS, 1).z, 6);
  assert.equal(selectedLevelBaseZ(LEVELS, 0).z, 0);
  assert.equal(selectedLevelBaseZ(LEVELS, -1).z, 0, '全部 → 1F');
  assert.equal(selectedLevelBaseZ(LEVELS, 9).z, 0, '越界按 1F');
  assert.equal(selectedLevelBaseZ([], 1).z, 0, '没有楼层 → 0');
  assert.equal(roomBaseZ({ levels: LEVELS, levelIndex: 1, point: null }).z, 6);
  assert.equal(roomBaseZ({ levels: [], levelIndex: 0, point: null }).from, 'first');
});

// ---------------- 主控接线 ----------------

test('主控：房间类型四件走 roomBaseZ；初始点击位置 = startX / startY → 折线第一点 → 拖框中心', () => {
  const createSrc = slice(MAIN, 'function createToolFromCanvas', '// ---------- 打开 / 保存 / 校验 ----------');
  assert.match(createSrc, /const roomBase = isRoomTypeTool\(payload\.tool\)/, '房间类型才走新口径');
  assert.match(createSrc, /roomBaseZ\(\{/, '用共享纯函数');
  assert.match(createSrc, /levelIndex: state\.levelFilter/, '第二档用楼层条选中的那一层');
  assert.match(createSrc, /point: createStartPoint\(payload, rect\)/, '基础高度看初始点击位置');
  assert.match(createSrc, /const z = roomBase\s*\?\s*roomBase\.z/, '房间类型的 z 只认 roomBaseZ');
  // 非房间类型仍走老落点规则（这条不能被一起改掉）
  assert.match(createSrc, /walkableTopFor\(foundArea, levelIndex, rect\)/, '其它工具仍按区域 / 同层地面取落点');
  assert.match(createSrc, /walkableTopFor\(null, levelIndex, rect\)/, '无区域仍是 noAreaPlacementZ 口径');

  const helper = slice(MAIN, 'function createStartPoint', '/** 2D / 3D 拖框 / 折线 → 生成工具');
  assert.match(helper, /Number\(payload && payload\.startX\)/, '2D / 3D 拖框带初始点击位置');
  assert.match(helper, /payload\.path\[0\]\[0\]/, '折线工具取第一点');
  assert.match(helper, /Number\(rect\.x0\) \+ Number\(rect\.x1\)/, '都没有才退回拖框中心');
});

test('主控：房间类型的基高不在找回区域里 / 区域里放不下墙，就不套那个区域（别被区域净高拒建 / 收边到别层）', () => {
  const createSrc = slice(MAIN, 'function createToolFromCanvas', '// ---------- 打开 / 保存 / 校验 ----------');
  const guard = slice(createSrc, 'const walledRoom', 'const metrics =');
  assert.match(guard, /z >= foundArea\.aabb\[4\] - 1e-6/, '低于区域底面就不套区域');
  assert.match(guard, /walledRoom \? z \+ MIN_WALL_HEIGHT <= foundArea\.aabb\[5\] \+ 1e-6/, '带墙的房间还要留够墙高');
  assert.match(guard, /const area = areaFits \? foundArea : null/, '放不下时不套区域');
});

test('主控：旧兜底注释写清房间类型不吃这条（同层最低地面 / 区域底面留给通道 / 桥 / 装饰）', () => {
  const comment = slice(MAIN, '/** 当前层的落点标高', 'function walkableTopFor');
  assert.match(comment, /房间类型不吃这条/, 'walkableTopFor 注释要说明房间类型另走 room-base');
});

// ---------------- 2D / 3D 把初始点击位置带出去 ----------------

test('左栏落点范围提示块已整体移除（内容、实时刷新与样式）', () => {
  assert.doesNotMatch(MAIN, /function toolScopeText|toolScopeText\(|\.terrain-scope/);
  assert.doesNotMatch(PANELS, /terrain-scope|未选中区域 · 按拖放位置入区|有区域就入区/);
  assert.doesNotMatch(CSS, /\.terrain-scope\b/);
});

test('2D：拖框完成时把按下那一点带给主控', () => {
  assert.ok(VIEW2D.includes('startX: started.start[0], startY: started.start[1]'), '2D 带初始点击位置');
});

test('3D：拖框 / 折线都用命中点 + 基础高度，拖框平面与预览跟它走', () => {
  assert.ok(VIEW3D.includes('function roomStartInfo(event)'), '3D 先取命中点再算基础高度');
  assert.ok(VIEW3D.includes('const info = roomtype ? roomStartInfo(event) : null;'), '房间类型走 roomStartInfo');
  assert.ok(VIEW3D.includes('planeZ: info.z, baseZ: info.z'), '拖框平面 / 预览都按基础高度');
  assert.ok(VIEW3D.includes('startX: started.start[0], startY: started.start[1]'), '完成时把起点带给主控');
  assert.ok(VIEW3D.includes('const roomZ = tool && isRoomTypeTool(tool.id)'), '预览按房间类型的高度画');
  assert.ok(VIEW3D.includes('const plane = Number.isFinite(Number(createDrag.planeZ)) ? Number(createDrag.planeZ) : toolZ;'),
    '拖动时投在基础高度那个平面上');
  assert.ok(VIEW3D.includes('const plane = Number.isFinite(Number(started.planeZ)) ? Number(started.planeZ) : toolZ;'),
    '松手那一点也投在同一个平面上');
});

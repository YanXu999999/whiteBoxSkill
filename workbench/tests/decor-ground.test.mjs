// 装饰贴地（2026-12-11 用户拍板）：
//   圆柱 / 圆锥 / 立方体 / 墙 放置与拖动都必须落在「地面」上；
//   地面 = 能站的面（floor / platform / bridge / ledge）+ 已放装饰的平顶（cube / cylinder，可叠放）；
//   落点下面找不到承托面就拒绝放置 / 拒绝这一拖步。
// 纯函数在 src/shared/leveltools.js；接线在 src/renderer/main.js（源码契约，不跑真渲染）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DECOR_TYPES, GROUND_SURFACE_KINDS, GROUND_STACK_KINDS, NO_DECOR_GROUND_REASON,
  isDecorType, isDecorTool, rectGroundPoint, decorProbePoint, decorGround,
  TOOLS, TOOL_CATEGORIES, toolLabel,
} from '../src/shared/leveltools.js';
import { makeObb } from '../src/shared/obb.js';

const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const LEVELTOOLS = readFileSync(new URL('../src/shared/leveltools.js', import.meta.url), 'utf8');
const VIEW2D = readFileSync(new URL('../src/renderer/view2d.js', import.meta.url), 'utf8');
const VIEW3D = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');

/** 截一段源码：从 from 起、到 to 前为止（任一端找不到就红）。 */
function slice(text, from, to) {
  const i = text.indexOf(from);
  assert.ok(i >= 0, '找不到起点：' + from);
  const j = text.indexOf(to, i + from.length);
  assert.ok(j > i, '找不到终点：' + to);
  return text.slice(i, j);
}

function shape(kind, aabb, extra = {}) {
  return { id: `${kind}-${aabb.join('_')}`, kind, aabb, levelIndex: 0, ...extra };
}

// ---------- 口径 ----------

test('装饰：圆柱 / 圆锥 / 立方体 / 楼梯 / 平台 / 墙 / 栏杆；承托面 = 能站的面 + 立方体 / 圆柱平顶', () => {
  assert.deepEqual(DECOR_TYPES, ['cylinder', 'cone', 'cube', 'stair', 'deck', 'wall', 'railing']);
  for (const id of DECOR_TYPES) assert.equal(isDecorType(id), true, id);
  for (const id of ['room', 'corridor', 'polyroom', 'door', 'porch', 'window', 'ledge', 'bridge']) {
    assert.equal(isDecorType(id), false, id);
  }
  assert.equal(isDecorTool({ type: 'cube' }), true);
  assert.equal(isDecorTool({ type: 'room' }), false);
  assert.equal(isDecorTool(null), false);
  // 能站的面保持与 walkableTopFor / noAreaPlacementZ 同一口径
  for (const kind of ['floor', 'platform', 'bridge', 'ledge']) {
    assert.ok(GROUND_SURFACE_KINDS.includes(kind), kind);
  }
  // 圆锥是尖顶、墙顶只有一条窄边 —— 都不能当叠放面
  assert.deepEqual(GROUND_STACK_KINDS, ['cube', 'cylinder']);
  assert.ok(NO_DECOR_GROUND_REASON.includes('没有地面'));
});

test('工具面板：装饰组不再写那句提示，四类工具的说明里写了「挂上去 / 跟着宿主走」', () => {
  const cat = TOOL_CATEGORIES.find((item) => item.id === 'decor');
  assert.ok(cat && cat.hint === '', '装饰类的提示文字已删掉');
  for (const id of DECOR_TYPES) {
    const tool = TOOLS.find((item) => item.id === id);
    assert.ok(tool && tool.hint.includes('挂'), `${toolLabel(id)} 的提示要写挂载`);
  }
});

// ---------- 落点 ----------

test('落点：矩形取中心；平移探测点按 圆柱 / 圆锥 center、立方体 footprint、墙 line 中点', () => {
  assert.deepEqual(rectGroundPoint({ x0: 0, x1: 4, y0: 2, y1: 6 }), { x: 2, y: 4 });
  assert.equal(rectGroundPoint(null), null);
  assert.deepEqual(decorProbePoint({ type: 'cylinder', center: [3, 5] }), { x: 3, y: 5 });
  assert.deepEqual(decorProbePoint({ type: 'cone', center: [3, 5] }, [1, -2, 9]), { x: 4, y: 3 });
  assert.deepEqual(decorProbePoint({ type: 'cube', footprint: [0, 4, 2, 6] }), { x: 2, y: 4 });
  assert.deepEqual(decorProbePoint({ type: 'wall', line: [0, 0, 8, 0] }, [0, 1, 0]), { x: 4, y: 1 });
  assert.equal(decorProbePoint({ type: 'cube' }), null);
});

// ---------- 找地面 ----------

test('decorGround：落在房间地面 / 通道地面 / 平台 / 桥 / 窄檐上 → 取那层顶面', () => {
  const shapes = [
    shape('floor', [0, 10, 0, 10, 0, 0.4]),
    shape('platform', [12, 14, 0, 2, 2, 2.6]),
    shape('bridge', [-6, -2, 0, 2, 1, 1.4]),
    shape('ledge', [20, 21, 0, 1, 1, 1.5]),
  ];
  assert.deepEqual(
    pick(decorGround({ shapes, levelIndex: 0, x: 5, y: 5 })),
    { ok: true, z: 0.4, kind: 'floor' },
  );
  assert.equal(decorGround({ shapes, levelIndex: 0, x: 13, y: 1 }).z, 2.6, '平台顶面');
  assert.equal(decorGround({ shapes, levelIndex: 0, x: -4, y: 1 }).z, 1.4, '桥面顶面');
  assert.equal(decorGround({ shapes, levelIndex: 0, x: 20.5, y: 0.5 }).z, 1.5, '窄檐顶面');
});

test('decorGround：可以叠在立方体 / 圆柱顶面（取最高的那个），圆锥 / 墙不算承托面', () => {
  const shapes = [
    shape('floor', [0, 10, 0, 10, 0, 0.4]),
    shape('cube', [2, 4, 2, 4, 0.4, 3.4]),
    shape('cylinder', [2, 4, 2, 4, 3.4, 6.4]),
    shape('cone', [6, 8, 6, 8, 0.4, 3.4]),
    shape('wall', [0, 8, 8, 8.3, 0.4, 3.4]),
  ];
  assert.equal(decorGround({ shapes, levelIndex: 0, x: 3, y: 3 }).z, 6.4, '叠到圆柱顶面');
  assert.equal(decorGround({ shapes, levelIndex: 0, x: 7, y: 7 }).z, 0.4, '圆锥顶不算，落到地面');
  assert.equal(decorGround({ shapes, levelIndex: 0, x: 4, y: 8.1 }).z, 0.4, '墙顶不算，落到地面');
});

test('decorGround：没有承托面 / 层号不对 / 边界外 → ok:false + 统一原因', () => {
  const shapes = [shape('floor', [0, 4, 0, 4, 0, 0.4], { levelIndex: 1 })];
  const miss = decorGround({ shapes, levelIndex: 0, x: 2, y: 2 });
  assert.equal(miss.ok, false);
  assert.equal(miss.reason, NO_DECOR_GROUND_REASON);
  assert.equal(decorGround({ shapes, levelIndex: 1, x: 2, y: 2 }).ok, true);
  assert.equal(decorGround({ shapes, levelIndex: 0, x: 4.5, y: 2 }).ok, false, '边界外没地面');
  assert.equal(decorGround({ shapes: [], levelIndex: 0, x: 0, y: 0 }).ok, false, '空关卡放不了');
  assert.equal(decorGround({ shapes, levelIndex: 0, x: 'a', y: 2 }).ok, false, '落点非数字也不放');
  // 地面本身不可当装饰的承托面以外的装饰：门 / 窗 / 门廊 / 栏杆都不算
  const nonGround = [
    shape('door', [0, 4, 0, 4, 0, 2]),
    shape('window', [0, 4, 0, 4, 0, 2]),
    shape('porch', [0, 4, 0, 4, 0, 4]),
    shape('railing', [0, 4, 0, 4, 0, 1]),
  ];
  assert.equal(decorGround({ shapes: nonGround, levelIndex: 0, x: 2, y: 2 }).ok, false);
});

test('decorGround：拖动时把自己排除（自己不会托住自己）', () => {
  const shapes = [
    shape('floor', [0, 10, 0, 10, 0, 0.4]),
    shape('cube', [2, 4, 2, 4, 0.4, 3.4], { tool: 'T1' }),
  ];
  assert.equal(decorGround({ shapes, levelIndex: 0, x: 3, y: 3 }).z, 3.4, '别的件（新建时）可以叠上去');
  assert.equal(
    decorGround({ shapes, levelIndex: 0, x: 3, y: 3, excludeToolId: 'T1' }).z,
    0.4,
    '拖自己时只认下面的地面',
  );
});

test('decorGround：带朝向的地面按 obb 俯视投影判，不按 aabb 放大的外接盒', () => {
  // 45° 的斜地面：obb 4 × 0.3 在 45° 时 aabb 接近 3 × 3，四角其实在带子外面
  const obb = makeObb({ center: [0, 0, 0.2], size: [4, 0.3, 0.4], yaw: 45, pitch: 0 });
  const floor = {
    id: 'F1', kind: 'floor', levelIndex: 0,
    aabb: [-1.5, 1.5, -1.5, 1.5, 0, 0.4], obb,
  };
  assert.equal(decorGround({ shapes: [floor], levelIndex: 0, x: 0, y: 0 }).ok, true, '中心在斜面上');
  assert.equal(
    decorGround({ shapes: [floor], levelIndex: 0, x: 1.5, y: -1.5 }).ok,
    false,
    'aabb 角落不在斜面上：不能拿外接盒当地面',
  );
});

/** 只比 ok / z / kind，shapeId 随构造成员不同没必要锁。 */
function pick(result) {
  return { ok: result.ok, z: result.z, kind: result.kind };
}

// ---------- 接线（源码契约） ----------

test('建件：四类装饰有承托面就贴地并记挂载宿主，没有也照放（停在落点高度、不挂载）', () => {
  const CREATE = slice(MAIN, 'function createToolFromCanvas', '// ---------- 打开 / 保存 / 校验 ----------');
  for (const [from, to] of [
    ["payload.tool === 'wall'", "payload.tool === 'door'"],
    ["payload.tool === 'cylinder'", "payload.tool === 'ledge'"],
    ["payload.tool === 'cone' || payload.tool === 'cube'", 'if (!result || !result.ok)'],
  ]) {
    const body = slice(CREATE, from, to);
    assert.match(body, /const groundZ = decorPlacementZ\(fitted\.rect, levelIndex\)/, `${from} 要算贴地高度`);
    assert.match(body, /z: groundZ == null \? ctx\.z : groundZ/, `${from} 没有承托面就按落点高度放`);
    assert.match(body, /hostToolId(?:: | = )decorHostForRect\(fitted\.rect, levelIndex\)/, `${from} 要记挂载宿主`);
    assert.doesNotMatch(body, /NO_DECOR_GROUND_REASON/, `${from} 不再拒绝没有地面的落点`);
  }
  assert.match(MAIN, /function decorHostForRect\(rect, levelIndex\)/);
  assert.match(MAIN, /decorHostForShape\(state\.doc, out\.shapeId\)/, '承托面 → 托着它的构件');
});

test('拖动：统一走 moveToolGrounded，有面贴地并重新判断挂载，没面照走', () => {
  const MOVE = slice(MAIN, 'function moveToolGrounded', 'function previewDecorGround');
  assert.match(MAIN, /function decorGroundAt\(point, levelIndex, excludeToolId = ''\)/);
  assert.match(MOVE, /if \(!isDecorType\(tool\.type\)\) return moveTool\(doc, toolId, step\);/, '非装饰照旧走 moveTool');
  assert.match(MOVE, /const dz = ground\.ok \? ground\.z - \(Number\(tool\.z\) \|\| 0\) : step\[2\];/, '有面贴地、没面按拖动量走');
  assert.match(MOVE, /setDecorHost\(doc, toolId, ground\.ok \? decorHostForShape\(doc, ground\.shapeId\) : ''\)/, '拖到哪就挂给托着它的构件');
  // 三条拖动入口都收口到它
  assert.match(MAIN, /if \(toolId\) return moveToolGrounded\(doc, toolId, delta\);/, '多选 / 轴拖走它');
  assert.match(MAIN, /if \(!moveToolGrounded\(state\.doc, toolId, \[/, '2D 拖整组走它');
  assert.match(MAIN, /if \(!moveToolGrounded\(state\.doc, toolIdFromGroup\(ref\.id\), delta\)\) return false;/, '3D 拖动失败时返回 false（网格弹回）');
  // 挂在同选集构件上的装饰由宿主带着走，别重复挪一次
  assert.match(MAIN, /function carriedBySelection\(refs, doc\)/);
  assert.match(MAIN, /if \(carried\.has\(unit\.ref\)\) continue;/, '多选拖动跳过被宿主带走的装饰');
});

test('预览：2D / 3D 拖框不再画红拒绝，主控把落点判定回调给两个视图', () => {
  assert.equal((MAIN.match(/groundProbe: \(rect\) => previewDecorGround\(rect\)/g) || []).length, 2, '两个视图都拿到落点判定');
  assert.match(MAIN, /function previewDecorGround\(rect\)/);
  assert.match(MAIN, /decor: widget\.cat === 'decor'/, '工具武装态要把「装饰」带给视图');
  assert.match(VIEW2D, /decor: Boolean\(next\.decor\)/);
  assert.match(VIEW3D, /decor: Boolean\(next\.decor\)/);
  assert.match(VIEW2D, /callbacks\.groundProbe\(preview\)/, '2D 拖框预览问主控');
  assert.doesNotMatch(VIEW2D, /没有地面，放不了/, '2D 不再画红说放不了');
  assert.match(VIEW3D, /callbacks\.groundProbe\(\{ x0, x1, y0, y1 \}\)/, '3D 拖框预览问主控');
  assert.doesNotMatch(VIEW3D, /probe\.ok === false \? 0xff6b6b/, '3D 不再画红');
  assert.match(VIEW3D, /const groundZ = roomZ != null \? roomZ : \(probe && probe\.ok \? Number\(probe\.z\) : toolZ\);/, '有承托面就把预览框画在真实地面上');
});

test('挂载关系：装饰随宿主平移 / 缩放 / 镜像 / 删除走，自己尺寸不变', () => {
  assert.match(LEVELTOOLS, /export const MOUNT_HOST_TYPES = \[/, '可挂载宿主集合');
  for (const type of ['room', 'polyroom', 'platform', 'polyplatform', 'corridor', 'bridge', 'brokenbridge', 'ledge']) {
    assert.match(LEVELTOOLS, new RegExp(`'${type}'`), `宿主含 ${type}`);
  }
  assert.match(LEVELTOOLS, /function remapMountedDecor\(doc, before, after, list\)/, '宿主缩放时按比例挪装饰');
  assert.match(LEVELTOOLS, /function liftMountedDecor\(doc, hostId, dz\)/, '宿主升降时装饰跟着升降');
  assert.match(LEVELTOOLS, /mountedDecor\(doc, id\)/, '删宿主时连带删装饰');
  assert.match(MAIN, /action === 'detach-decor'/, '装饰可以从构件上取下');
  assert.match(MAIN, /data-action="detach-decor"[^`]*从构件上取下/, '取下按钮在视口顶部中央（2026-12-13 起四类装饰同一入口）');
});

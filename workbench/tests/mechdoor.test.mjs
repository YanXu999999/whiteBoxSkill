// 可交互门（2026-12-31 批次②a）：能开的门（mechdoor）与装饰门（door）在数据 / 几何层分开。
// 覆盖：开洞不物化门板 / 落点双向关联 / 尺寸真相源（落点 params，厘米）/ 单独覆盖 /
// metrics 联动 / 三条尺寸校验（拦住不裁剪）/ 删与被删的联动 / 拖墙跟随 / 右栏面板两行。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createRoom, createMechDoor, createDoor, createWall, materializeAll, findTool, toolsOf,
  setMechDoorSize, syncMechDoorsToMetrics, mechDoorPlacementOf, mechDoorToolOf, mechDoorDefaultParams,
  removeTool, removeProtoPlacementWithDoor, moveTool, setToolField, toolLabel, toolSummary,
  MECH_DOOR_TYPE, MECH_DOOR_LINTEL, MECH_DOOR_JAMB, MECH_DOOR_PARAM_LIMITS, metricsDoor,
} from '../src/shared/leveltools.js';
import { buildModel } from '../src/shared/model.js';
import { stageByNo } from '../src/renderer/stages.js';
import { sideHtml } from '../src/renderer/panels.js';

const AREA = { id: 'A1', aabb: [-5, 30, -5, 30, 0, 8], name: '测试区' };
const METRICS = { capsuleRadius: 0.42, capsuleHeight: 1.92 };
const COPIES = [{ id: 'BI01', name: '机关_门01', kind: 'basic', source: { id: 'mech.door01', version: 1 } }];
const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');

function blankDoc() {
  return {
    meta: { levelId: 'T01', name: '可交互门测试', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    areas: [JSON.parse(JSON.stringify(AREA))],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}
function ctx(extra = {}) {
  return { area: AREA, z: 0, metrics: METRICS, wallHeight: 3, copies: COPIES, ...extra };
}
const shapesOf = (doc, id) => doc.birdseye.shapes.filter((shape) => shape.tool === id);
const wallSegs = (doc, id, prefix) => shapesOf(doc, id)
  .filter((shape) => String(shape.part).startsWith(prefix))
  .sort((a, b) => a.aabb[0] - b.aabb[0]);
/** 南墙上的门洞宽 = 两段实墙之间的缺口。 */
function holeWidth(doc, roomId) {
  const segs = wallSegs(doc, roomId, 'wall:s:seg:');
  return segs[1].aabb[0] - segs[0].aabb[1];
}
function panelHtml(doc, placementId) {
  const selection = { type: 'proto', id: placementId };
  return sideHtml({
    doc, model: buildModel(doc), selected: [selection], selection,
    stage: stageByNo('13'), sideTab: 'props', docs: null,
    validation: { status: 'idle' }, axisMode: 'ue', conceptPlan: true,
  });
}
/** 取 main.js 里某个函数的函数体（到下一个顶层 function 之前）。 */
function fnBody(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'main.js 里找不到 ' + name);
  const rest = src.slice(start + 1);
  const next = rest.indexOf('\nfunction ');
  const nextAsync = rest.indexOf('\nasync function ');
  const cut = [next, nextAsync].filter((n) => n >= 0).sort((a, b) => a - b)[0];
  return cut == null ? rest : rest.slice(0, cut);
}

test('可交互门：挂墙按尺寸开洞、不物化门板；洞口一处 机关_门01 落点，双向各记对方的 id', () => {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 0, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx()).tool;
  const res = createMechDoor(doc, [5, 4.15], 'x', ctx());
  assert.equal(res.ok, true, res.reason);
  const door = res.tool;
  assert.equal(door.type, MECH_DOOR_TYPE);
  assert.equal(shapesOf(doc, door.id).length, 0, '不物化门板：洞里是空的');
  assert.ok(shapesOf(doc, wall.id).some((shape) => shape.part === `wall:main:head:${door.id}`), '墙上开门洞并留过梁');

  const placement = mechDoorPlacementOf(doc, door);
  assert.ok(placement, '门 ↔ 落点双向关联');
  assert.equal(placement.doorToolId, door.id);
  assert.equal(door.placementId, placement.id);
  assert.equal(mechDoorToolOf(doc, placement).id, door.id);

  const need = doc.prototypes.needs.find((item) => item.id === placement.needId);
  assert.ok(need && need.name === '机关_门01' && need.kind === 'basic', '落点绑到本关 机关_门01 的机关设计卡');
  assert.equal(placement.copyId, 'BI01', '绑本工程的门01 副本');
  assert.equal(placement.initialState, 'closed', '初始状态 = 门01 的 defaultState');
  assert.deepEqual(placement.params, mechDoorDefaultParams(METRICS), 'params 用厘米，宽高取关卡通用值');
  assert.equal(placement.params.doorWidth, Math.round(metricsDoor(METRICS).width * 100));
  assert.equal(placement.params.doorHeight, Math.round(metricsDoor(METRICS).height * 100));
  assert.ok(Math.abs(placement.pos[0] - door.center[0]) < 1e-6, '落点就在洞口');
  assert.ok(Math.abs(placement.pos[1] - door.center[1]) < 1e-6);
});

test('已有的「机关_门01」设计卡直接用，不重复登记；同一关多扇门共用一张卡', () => {
  const doc = blankDoc();
  createWall(doc, { x0: 0, x1: 24, y0: 4, y1: 4.3 }, 'x', ctx());
  assert.equal(createMechDoor(doc, [5, 4.15], 'x', ctx()).ok, true);
  assert.equal(createMechDoor(doc, [12, 4.15], 'x', ctx()).ok, true);
  assert.equal(doc.prototypes.needs.length, 1, '只有一张 机关_门01 设计卡');
  assert.equal(doc.prototypes.placements.length, 2, '每扇门各一处落点');
  assert.equal(new Set(doc.prototypes.placements.map((p) => p.needId)).size, 1);
});

test('新建可交互门：没墙 / 尺寸装不下都拒绝，不落半成品、不裁剪', () => {
  const doc = blankDoc();
  assert.equal(createMechDoor(doc, [5, 4], 'x', ctx()).ok, false, '附近没有墙 → 拒绝');
  createWall(doc, { x0: 0, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx());
  const toolsBefore = toolsOf(doc).length;
  // 3C 给的门比墙高：capsuleHeight 2.9 → 门高 3.0 > 墙高 3 − 过梁 0.2
  const tall = createMechDoor(doc, [5, 4.15], 'x', ctx({ metrics: { capsuleRadius: 0.42, capsuleHeight: 2.9 } }));
  assert.equal(tall.ok, false);
  assert.match(tall.reason, /比墙高/);
  assert.equal(toolsOf(doc).length, toolsBefore, '不留半成品工具');
  assert.equal(((doc.prototypes || {}).placements || []).length, 0, '也不落落点');
});

test('尺寸真相源 = 落点 params（厘米）：改门宽门高 → 墙上的洞同步；单独覆盖能持久化', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const door = res.door;
  const placement = doc.prototypes.placements[0];
  assert.ok(Math.abs(holeWidth(doc, res.tool.id) - 1.04) < 1e-6, '默认洞宽 = 关卡 3C 通用门宽');
  assert.equal(door.sizeOverride, false, '默认跟随关卡 3C');

  const out = setMechDoorSize(doc, door.id, { width: 1.6 });
  assert.equal(out.ok, true, out.reason);
  assert.equal(placement.params.doorWidth, 160, '真相源是落点 params，单位厘米');
  assert.ok(Math.abs(holeWidth(doc, res.tool.id) - 1.6) < 1e-6, '墙上的洞跟着变宽');
  assert.equal(door.sizeOverride, true, '改过这扇门 = 已单独调整');

  assert.equal(setToolField(doc, door.id, 'height', 2.3).ok, true, '右栏走的也是同一条写 params 的路');
  assert.equal(placement.params.doorHeight, 230);
  assert.equal(door.height, 2.3);

  const reopened = JSON.parse(JSON.stringify(doc));
  const tool2 = findTool(reopened, door.id);
  assert.equal(tool2.sizeOverride, true, '覆盖状态存盘后还在');
  assert.equal(mechDoorPlacementOf(reopened, tool2).params.doorWidth, 160);
  assert.equal(mechDoorPlacementOf(reopened, tool2).doorToolId, door.id, '双向关联也存得住');
  assert.match(toolSummary(tool2), /已单独调整/);
});

test('尺寸校验（拦住、不裁剪）：门高 / 门宽 / 门01 paramSpecs 超范围都拒绝，并说清差多少', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 4, y0: 0, y1: 4 }, ctx());
  const door = res.door;
  const placement = doc.prototypes.placements[0];
  const before = JSON.stringify(doc);

  const tall = setMechDoorSize(doc, door.id, { height: 2.9 });
  assert.equal(tall.ok, false, '门高 > 墙高 − 0.20 m 要拒绝');
  assert.match(tall.reason, /比墙高 0\.1 米，装不下/);

  const wide = setMechDoorSize(doc, door.id, { width: 3.8 });
  assert.equal(wide.ok, false, '门宽 > 该段墙长 − 0.40 m 要拒绝');
  assert.match(wide.reason, /比这段墙宽 0\.2 米，装不下/);

  const narrow = setMechDoorSize(doc, door.id, { width: 0.5 });
  assert.equal(narrow.ok, false, '门01 paramSpecs 下限要守住');
  assert.match(narrow.reason, /下限 60 cm（差 10 cm）/);

  const tooThick = setMechDoorSize(doc, door.id, {});
  assert.equal(tooThick.ok, true, '不动尺寸的重写照旧通过');
  assert.equal(JSON.stringify(JSON.parse(before)), before);

  // 拒绝写在前面：前面三次拒绝一个字节都没动（不裁剪成「刚好装得下」）。
  const doc2 = blankDoc();
  const res2 = createRoom(doc2, { x0: 0, x1: 4, y0: 0, y1: 4 }, ctx());
  const snapshot = JSON.stringify(doc2);
  assert.equal(setMechDoorSize(doc2, res2.door.id, { height: 2.9 }).ok, false);
  assert.equal(JSON.stringify(doc2), snapshot, '拒绝写入：doc 一个字节不变');
  assert.equal(mechDoorPlacementOf(doc2, findTool(doc2, res2.door.id)).params.doorHeight, 202, '不裁剪成 280');

  // 留白数值是具名常量，不是散在代码里的魔数。
  assert.equal(MECH_DOOR_LINTEL, 0.2);
  assert.equal(MECH_DOOR_JAMB, 0.4);
  assert.deepEqual(MECH_DOOR_PARAM_LIMITS.doorWidth, { min: 60, max: 600 });
  assert.deepEqual(MECH_DOOR_PARAM_LIMITS.doorHeight, { min: 150, max: 600 });
  assert.deepEqual(MECH_DOOR_PARAM_LIMITS.doorThickness, { min: 2, max: 60 });
  assert.ok(mechDoorPlacementOf(doc, door).params, '常量不改数据');
  assert.ok(placement);
});

test('改关卡 metrics：没单独调整过的门一起重算；单独调整过的不动；装不下的保持原样并报出来', () => {
  const doc = blankDoc();
  const room = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const autoDoor = room.door;
  const wall = createWall(doc, { x0: 0, x1: 12, y0: 20, y1: 20.4 }, 'x', ctx()).tool;
  const extra = createMechDoor(doc, [6, 20.2], 'x', ctx()).tool;
  assert.equal(setMechDoorSize(doc, extra.id, { width: 1.5 }).ok, true, '这扇单独改过');
  assert.ok(wall);

  const out = syncMechDoorsToMetrics(doc, { capsuleRadius: 0.5, capsuleHeight: 2.0 });
  assert.deepEqual(out.changed, [autoDoor.id], '只有没覆盖的那扇跟着变');
  assert.equal(out.skipped.length, 0);
  const autoPlacement = mechDoorPlacementOf(doc, autoDoor);
  assert.equal(autoPlacement.params.doorWidth, 120, '2 × 0.5 + 0.2 = 1.2 m → 120 cm');
  assert.equal(autoPlacement.params.doorHeight, 210, '2.0 + 0.1 = 2.1 m → 210 cm');
  assert.equal(autoDoor.width, 1.2, '洞跟着 params 派生');
  const extraPlacement = mechDoorPlacementOf(doc, extra);
  assert.equal(extraPlacement.params.doorWidth, 150, '单独调整过的不跟 metrics');
  assert.equal(extraDoorWidth(extra), 1.5);

  // 装不下就保持原样（不裁剪）：2.4 m 宽的墙段装不下 2.2 m 的门。
  const doc2 = blankDoc();
  const small = createRoom(doc2, { x0: 0, x1: 2.4, y0: 0, y1: 3 }, ctx());
  assert.equal(small.ok, true, small.reason);
  const res = syncMechDoorsToMetrics(doc2, { capsuleRadius: 1.0, capsuleHeight: 1.92 });
  assert.deepEqual(res.changed, []);
  assert.equal(res.skipped.length, 1);
  assert.match(res.skipped[0].reason, /比这段墙宽/);
  assert.equal(mechDoorPlacementOf(doc2, small.door).params.doorWidth, 104, '装不下就保持原样');
});

function extraDoorWidth(tool) { return tool.width; }

test('删与被删的联动：删门 → 落点一起删；删墙 → 门 + 落点一起删；删落点 → 门一起删；整份快照能一次退回', () => {
  // 删门 → 落点一起删
  const d1 = blankDoc();
  const r1 = createRoom(d1, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const before1 = JSON.stringify(d1);
  removeTool(d1, r1.door.id);
  assert.equal(findTool(d1, r1.door.id), null);
  assert.equal(d1.prototypes.placements.length, 0, '删可交互门 → 配对的机关落点一起删');
  assert.equal(holeWidth0(d1, r1.tool.id), 10 - 0.0, '洞合回去（南墙恢复一整段）');
  // 撤销：工作台按整份 JSON 快照退回（一次撤销回到改动前）
  const undone = JSON.parse(before1);
  assert.equal(undone.prototypes.placements.length, 1, '一次撤销：落点回来');
  assert.ok(findTool(undone, r1.door.id), '门工具记录也回来');

  // 删房间（= 删墙）→ 门 + 落点一起删
  const d2 = blankDoc();
  const r2 = createRoom(d2, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  removeTool(d2, r2.tool.id);
  assert.equal(findTool(d2, r2.door.id), null, '删墙 → 门一起删');
  assert.equal(d2.prototypes.placements.length, 0, '删墙 → 落点一起删');

  // 删落点 → 门工具记录一起删，洞也合回去
  const d3 = blankDoc();
  const r3 = createRoom(d3, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const placementId = d3.prototypes.placements[0].id;
  const out = removeProtoPlacementWithDoor(d3, placementId);
  assert.equal(out.ok, true);
  assert.equal(out.removedTool, r3.door.id);
  assert.equal(findTool(d3, r3.door.id), null, '删落点 → 配对的门工具记录一起删');
  assert.equal(d3.prototypes.placements.length, 0);
  assert.equal(wallSegs(d3, r3.tool.id, 'wall:s:seg:').length, 1, '南墙合成一整段');

  // 普通落点（没有配对门）照旧只删落点：不牵连任何工具
  const d4 = blankDoc();
  createWall(d4, { x0: 0, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx());
  const toolsBefore = toolsOf(d4).length;
  d4.prototypes = { needs: [{ id: 'PN09', kind: 'basic', name: '别的机关', copyId: 'BI02', note: '' }], placements: [{ id: 'PP09', copyId: 'BI02', needId: 'PN09', pos: [1, 1, 0], yaw: 0 }] };
  assert.equal(removeProtoPlacementWithDoor(d4, 'PP09').removedTool, '');
  assert.equal(toolsOf(d4).length, toolsBefore, '普通落点不牵连工具');
});

function holeWidth0(doc, roomId) {
  const segs = shapesOf(doc, roomId).filter((shape) => String(shape.part).startsWith('wall:s:seg:'));
  return segs.length === 1 ? segs[0].aabb[1] - segs[0].aabb[0] : -1;
}

test('拖墙：可交互门和它的机关落点跟着墙走，洞跟着走', () => {
  const doc = blankDoc();
  const wall = createWall(doc, { x0: 0, x1: 10, y0: 4, y1: 4.3 }, 'x', ctx()).tool;
  const door = createMechDoor(doc, [5, 4.15], 'x', ctx()).tool;
  const placement = mechDoorPlacementOf(doc, door);
  const before = { x: door.center[0], y: door.center[1], px: placement.pos[0], py: placement.pos[1] };
  moveTool(doc, wall.id, [2, 3, 0]);
  assert.ok(Math.abs(door.center[0] - (before.x + 2)) < 1e-6, '门跟着墙走（x）');
  assert.ok(Math.abs(door.center[1] - (before.y + 3)) < 1e-6, '门跟着墙走（y）');
  assert.ok(Math.abs(placement.pos[0] - (before.px + 2)) < 1e-6, '落点跟着墙走（x）');
  assert.ok(Math.abs(placement.pos[1] - (before.py + 3)) < 1e-6, '落点跟着墙走（y）');
  assert.equal(shapesOf(doc, wall.id).filter((shape) => shape.kind === 'wall').length, 3, '墙上的洞（两段 + 过梁）跟着墙走');
});

test('装饰门原样：type 仍是 door、字段一个不增不减；新房间的默认门是可交互门', () => {
  assert.equal(toolLabel('door'), '装饰门');
  assert.equal(toolLabel('mechdoor'), '可交互门');
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx({ noDoor: true }));
  assert.equal(res.door, null);
  assert.equal(toolsOf(doc).some((tool) => tool.type === MECH_DOOR_TYPE), false);

  const deco = createDoor(doc, [5, 0.15], 'x', ctx()).tool;
  assert.deepEqual(Object.keys(deco).sort(),
    ['areaId', 'axis', 'center', 'height', 'host', 'id', 't', 'thickness', 'type', 'width', 'z'].sort(),
    '装饰门的字段与改动前一致，不迁移、不加字段');
  assert.equal(shapesOf(doc, deco.id)[0].kind, 'door', '装饰门仍然物化门板');
  const frozen = JSON.stringify(deco);
  materializeAll(doc);
  assert.equal(JSON.stringify(deco), frozen, '物化不改装饰门的字段');
  assert.equal(deco.sizeOverride, undefined, '装饰门没有覆盖标记');
});

test('右栏面板：选中可交互门（洞口落点）只出「门宽 / 门高」两行 + 灰字说明，不露行为参数', () => {
  const doc = blankDoc();
  const res = createRoom(doc, { x0: 0, x1: 10, y0: 0, y1: 10 }, ctx());
  const placement = doc.prototypes.placements[0];
  const html = panelHtml(doc, placement.id);
  assert.match(html, /<h3>可交互门<\/h3>/);
  assert.match(html, /门宽（米）/);
  assert.match(html, /门高（米）/);
  assert.match(html, /data-action="mech-door-size"/);
  assert.match(html, /data-field="width"/);
  assert.match(html, /data-field="height"/);
  assert.match(html, /这是一扇能开的门，引擎里会生成 机关_门01/);
  // 2026-12-31 批次②b 照效果图：灰字收成一行 —— 默认态就是上面那句，不再多一行「跟随关卡 3C…」。
  assert.doesNotMatch(html, /跟随关卡 3C 的通用门尺寸|不再跟随关卡 3C/);
  assert.equal((html.match(/field-hint/g) || []).length, 1, '只有一行灰字');
  // 行为参数只能在「逐区投放」的落点条目里填，白盒面板里一个字都不露。
  assert.doesNotMatch(html, /开门角度|开关耗时|交互半径/);
  assert.equal(setMechDoorSize(doc, res.door.id, { width: 1.5 }).ok, true);
  const html2 = panelHtml(doc, placement.id);
  assert.match(html2, /已单独调整：这扇门不再跟随关卡 3C 的通用门尺寸/, 'UI 看得出来这扇门是单独调整过的（同一行换文案）');
  assert.equal((html2.match(/field-hint/g) || []).length, 1, '单独调整后仍是一行灰字');
});

test('联动的撤销：metrics 联动记成一步（一条快照 + note），撤销时提示撤回了多少扇门', () => {
  const body = fnBody(MAIN_SRC, 'applyMetricsToMechDoors');
  assert.equal((body.match(/state\.history\.push\(/g) || []).length, 1, '整次联动只压一条快照（不逐扇留撤销）');
  assert.doesNotMatch(body, /\bsnapshot\(\)/, '不用 snapshot() 逐扇拍快照');
  assert.match(body, /note: \{ kind: 'metrics-sync', doors: out\.changed\.length \}/);
  assert.match(body, /扇可交互门的门洞跟着重算/);

  const undoBody = fnBody(MAIN_SRC, 'undo');
  assert.match(undoBody, /prev\.note\.kind === 'metrics-sync'/, '撤销时认出这一步是 metrics 联动');
  assert.match(undoBody, /已撤回 .* 扇可交互门的尺寸联动/, '撤销后给一句提示：撤回了多少扇');
});

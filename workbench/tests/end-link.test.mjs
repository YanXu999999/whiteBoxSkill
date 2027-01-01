// 端点联通（end-link）：通道 / 桥 / 断桥两端跟着宿主走。纯函数测试，不需要 Electron。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  END_LINK_SNAP, AUTO_LINK_SAME_Z, END_LINK_MAX_DEG,
  isSpanTool, endLinkSwitches, setEndLinkSwitch, endLinkAnchors, setEndLinkAnchor,
  hostPlanBox, hostUV, hostPoint, spanLinkHostAt,
  spanLinkState, followSpanEnds, forceLinkSpanEnd, linkSpanEndsByGeometry,
} from '../src/shared/end-link.js';

// ---------------- 造数据 ----------------

function blankDoc() {
  return {
    meta: { levelId: 'EL', name: '端点联通', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function roomTool(id, footprint, z, extra = {}) {
  const [x0, x1, y0, y1] = footprint;
  return {
    id, type: 'room', areaId: '', footprint: footprint.slice(),
    center: [(x0 + x1) / 2, (y0 + y1) / 2], width: x1 - x0, depth: y1 - y0, yaw: 0,
    z, wallHeight: 3, wallThickness: 0.3, floorThickness: 0.4, ...extra,
  };
}

function platformTool(id, footprint, z) {
  const [x0, x1, y0, y1] = footprint;
  return {
    id, type: 'platform', areaId: '', footprint: footprint.slice(),
    center: [(x0 + x1) / 2, (y0 + y1) / 2], width: x1 - x0, depth: y1 - y0, yaw: 0,
    z, floorThickness: 0.2,
  };
}

function spanTool(id, type, path, extra = {}) {
  const tool = {
    id, type, areaId: '', path: path.map((p) => p.slice()),
    width: 2.4, floorThickness: 0.3, wallThickness: 0, railing: true, archHeight: 0,
    z: extra.z == null ? 0 : extra.z,
  };
  if (type === 'corridor') {
    tool.wallHeight = 3;
    tool.wallThickness = 0.3;
  }
  if (extra.endAutoAlign) tool.endAutoAlign = extra.endAutoAlign.slice();
  if (extra.endAnchor) tool.endAnchor = extra.endAnchor.map((a) => (a ? { ...a } : null));
  return tool;
}

function docWith(...tools) {
  const doc = blankDoc();
  doc.birdseye.tools = tools;
  return doc;
}

function toolOf(doc, id) {
  return doc.birdseye.tools.find((t) => t.id === id);
}

// ---------------- 常量 / 字段 ----------------

test('常量：压上判定 0.65 m、自动补链同高 0.5 m、坡度上限 44°', () => {
  assert.equal(END_LINK_SNAP, 0.65);
  assert.equal(AUTO_LINK_SAME_Z, 0.5);
  assert.equal(END_LINK_MAX_DEG, 44);
});

test('isSpanTool：通道 / 桥 / 断桥算，房间不算', () => {
  assert.equal(isSpanTool({ type: 'corridor' }), true);
  assert.equal(isSpanTool({ type: 'bridge' }), true);
  assert.equal(isSpanTool({ type: 'brokenbridge' }), true);
  assert.equal(isSpanTool({ type: 'room' }), false);
  assert.equal(isSpanTool(null), false);
});

test('开关缺省两端都联；都联时不写字段', () => {
  const tool = spanTool('C1', 'corridor', [[0, 0, 0], [5, 0, 0]]);
  assert.deepEqual(endLinkSwitches(tool), [true, true]);
  assert.equal('endAutoAlign' in tool, false);
  assert.deepEqual(setEndLinkSwitch(tool, 0, false), [false, true]);
  assert.deepEqual(tool.endAutoAlign, [false, true]);
  assert.deepEqual(setEndLinkSwitch(tool, 1, true), [false, true]);
  assert.deepEqual(setEndLinkSwitch(tool, 0, true), [true, true]);
  assert.equal('endAutoAlign' in tool, false);
});

test('锚字段：写 / 清 / 坏数据当没连；两端都没锚时删字段', () => {
  const tool = spanTool('C1', 'corridor', [[0, 0, 0], [5, 0, 0]]);
  setEndLinkAnchor(tool, 0, { tool: 'R1', u: 0.5, v: 0.25 });
  assert.deepEqual(tool.endAnchor, [{ tool: 'R1', u: 0.5, v: 0.25 }, null]);
  assert.deepEqual(endLinkAnchors(tool)[0], { tool: 'R1', u: 0.5, v: 0.25 });
  setEndLinkAnchor(tool, 0, null);
  assert.equal('endAnchor' in tool, false);
  assert.deepEqual(endLinkAnchors({ endAnchor: [{ tool: 'R1' }, { tool: 'R2', u: 1, v: 2 }] }),
    [null, { tool: 'R2', u: 1, v: 2 }]);
});

// ---------------- 宿主盒子 ----------------

test('hostPlanBox：房间用 center / width / depth / yaw，老数据退回 footprint', () => {
  const box = hostPlanBox(roomTool('R1', [0, 10, 0, 20], 0));
  assert.deepEqual(box, { cx: 5, cy: 10, w: 10, d: 20, yaw: 0 });
  const legacy = { type: 'room', footprint: [0, 10, 0, 20], z: 0 };
  assert.deepEqual(hostPlanBox(legacy), { cx: 5, cy: 10, w: 10, d: 20, yaw: 0 });
  const rotated = roomTool('R2', [-1, 11, -1, 11], 0, {
    center: [5, 5], width: 10, depth: 10, yaw: 45,
  });
  assert.equal(hostPlanBox(rotated).yaw, 45);
  const poly = { type: 'polyroom', polygon: [[0, 0], [8, 0], [8, 4], [0, 4]], z: 0 };
  assert.deepEqual(hostPlanBox(poly), { cx: 4, cy: 2, w: 8, d: 4, yaw: 0 });
});

test('hostUV / hostPoint 互逆；转过角度的房间也按自身方向映射', () => {
  const box = { cx: 5, cy: 5, w: 10, d: 4, yaw: 0 };
  assert.deepEqual(hostUV(box, 10, 7), { u: 1, v: 1 });
  assert.deepEqual(hostPoint(box, 1, 1), [10, 7]);
  const rot = { cx: 0, cy: 0, w: 10, d: 2, yaw: 90 };
  const p = hostPoint(rot, 1, 0.5);
  assert.ok(Math.abs(p[0] - 0) < 1e-9);
  assert.ok(Math.abs(p[1] - 5) < 1e-9);
  const back = hostUV(rot, p[0], p[1]);
  assert.ok(Math.abs(back.u - 1) < 1e-9 && Math.abs(back.v - 0.5) < 1e-9);
});

test('spanLinkHostAt：取最近的；一样近取小的那件', () => {
  const outer = roomTool('R1', [0, 20, 0, 20], 0);
  const inner = platformTool('P1', [8, 12, 8, 12], 0);
  const doc = docWith(outer, inner);
  assert.equal(spanLinkHostAt(doc, 10, 10).id, 'P1');
  assert.equal(spanLinkHostAt(doc, 3, 3).id, 'R1');
  assert.equal(spanLinkHostAt(doc, 30, 30), null);
});

// ---------------- 自动补链 + 跟随 ----------------

test('端点压在同高度的房间上：自动连上，锚记下相对位置', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [18, 5, 0]]),
  );
  const tool = toolOf(doc, 'C1');
  const out = followSpanEnds(doc, { bands: [] });
  assert.equal(out.changed, true);
  assert.deepEqual(tool.endAnchor[0], { tool: 'R1', u: 1.02, v: 0.5 });
  assert.equal(tool.endAnchor[1], null);
  assert.deepEqual(tool.path[0], [10.2, 5, 0]);
  assert.deepEqual(tool.path[1], [18, 5, 0]);
  // 连上以后不再改动（幂等）
  const again = followSpanEnds(doc, { bands: [] });
  assert.equal(again.changed, false);
});

test('房间升高 3 米：端点跟着到 3 米，坡度按新高度重算；幂等', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [18, 5, 0]]),
  );
  followSpanEnds(doc, { bands: [] });
  toolOf(doc, 'R1').z = 3;
  const first = followSpanEnds(doc, { bands: [] });
  assert.equal(first.changed, true);
  assert.deepEqual(toolOf(doc, 'C1').path[0], [10.2, 5, 3]);
  const once = JSON.stringify(doc);
  const second = followSpanEnds(doc, { bands: [] });
  assert.equal(second.changed, false);
  assert.equal(JSON.stringify(doc), once);
});

test('房间升高到坡会超 44°：只跟到 44° 为止，state = atLimit 并记差额', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [18, 5, 0]]),
  );
  followSpanEnds(doc, { bands: [] });
  toolOf(doc, 'R1').z = 20;
  const out = followSpanEnds(doc, { bands: [] });
  const run = Math.abs(10.2 - 18);
  const maxRise = Math.tan((44 * Math.PI) / 180) * run;
  const z = Number(toolOf(doc, 'C1').path[0][2]);
  assert.ok(Math.abs(z - maxRise) < 1e-3, `夹到 44°：${z} vs ${maxRise}`);
  const start = out.results.find((r) => r.toolId === 'C1' && r.endIndex === 0);
  assert.equal(start.ok, false);
  assert.equal(start.reason, 'atLimit');
  assert.ok(Math.abs(start.shortfall - (20 - maxRise)) < 1e-3);
  // 再跑一次不变（不会往上爬）
  const again = followSpanEnds(doc, { bands: [] });
  assert.equal(again.changed, false);
});

test('房间平面平移：端点跟着挪，仍贴在同一个相对位置', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [18, 5, 0]]),
  );
  followSpanEnds(doc, { bands: [] });
  const room = toolOf(doc, 'R1');
  room.footprint = [2, 12, 0, 10];
  room.center = [7, 5];
  const out = followSpanEnds(doc, { bands: [] });
  assert.equal(out.changed, true);
  assert.deepEqual(toolOf(doc, 'C1').path[0].slice(0, 2), [12.2, 5]);
});

test('房间放大：端点按比例外移（不是原地不动）', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [24, 5, 0]]),
  );
  followSpanEnds(doc, { bands: [] });
  const room = toolOf(doc, 'R1');
  room.footprint = [0, 20, 0, 10];
  room.center = [10, 5];
  room.width = 20;
  followSpanEnds(doc, { bands: [] });
  // u = 1.02 → 端点 = 10 + (1.02 - 0.5) * 20 = 20.4
  assert.deepEqual(toolOf(doc, 'C1').path[0].slice(0, 2), [20.4, 5]);
});

test('整条通道被抬高 1 米：不再自动补链，端点留在原处（offFloor）', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 1], [18, 5, 1]], { z: 1 }),
  );
  const tool = toolOf(doc, 'C1');
  const out = followSpanEnds(doc, { bands: [] });
  assert.equal(out.changed, false);
  assert.equal('endAnchor' in tool, false);
  const start = out.results.find((r) => r.endIndex === 0);
  assert.equal(start.reason, 'offFloor');
  assert.deepEqual(tool.path[0], [10.2, 5, 1]);
});

test('宿主被删：锚自动清掉，端点留在原处', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [18, 5, 0]]),
  );
  followSpanEnds(doc, { bands: [] });
  doc.birdseye.tools = doc.birdseye.tools.filter((t) => t.id !== 'R1');
  const tool = toolOf(doc, 'C1');
  const out = followSpanEnds(doc, { bands: [] });
  assert.equal(out.changed, true);
  assert.equal('endAnchor' in tool, false);
  assert.deepEqual(tool.path[0], [10.2, 5, 0]);
});

test('解开开关：锚清掉、不再跟随', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [18, 5, 0]], { endAutoAlign: [false, true] }),
  );
  const tool = toolOf(doc, 'C1');
  followSpanEnds(doc, { bands: [] });
  assert.equal('endAnchor' in tool, false);
  toolOf(doc, 'R1').z = 2;
  const out = followSpanEnds(doc, { bands: [] });
  assert.equal(out.changed, false);
  assert.deepEqual(tool.path[0], [10.2, 5, 0]);
});

// ---------------- 桥 / 断桥 ----------------

test('桥两端都压在房间上：两端各连各的，房间各自升降互不影响', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    roomTool('R2', [20, 30, 0, 10], 2),
    spanTool('B1', 'bridge', [[10.2, 5, 2], [19.8, 5, 2]], { z: 2 }),
  );
  const bridge = toolOf(doc, 'B1');
  // 起点那间房在地面 0：端点高度 2 差 2 米 > 0.5 → 不自动补
  followSpanEnds(doc, { bands: [] });
  assert.equal(bridge.endAnchor[0], null);
  assert.deepEqual(bridge.endAnchor[1], { tool: 'R2', u: -0.02, v: 0.5 });
  toolOf(doc, 'R2').z = 5;
  followSpanEnds(doc, { bands: [] });
  assert.equal(bridge.path[1][2], 5);
});

test('断桥也走同一套联通（不重叠的那端不受影响）', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('B2', 'brokenbridge', [[10.2, 5, 0], [30, 5, 0]]),
  );
  const bridge = toolOf(doc, 'B2');
  followSpanEnds(doc, { bands: [] });
  assert.deepEqual(bridge.endAnchor[0], { tool: 'R1', u: 1.02, v: 0.5 });
  assert.equal(bridge.endAnchor[1], null);
  assert.deepEqual(bridge.path[1], [30, 5, 0]);
});

// ---------------- 两点折线：两端共一段 ----------------

test('两点桥两端都连、高差超过 44°：成对夹住，两端不会每次编辑都往上爬', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    roomTool('R2', [12, 22, 0, 10], 14),
    spanTool('B1', 'bridge', [[10, 5, 14], [12, 5, 14]], { z: 14 }),
  );
  const bridge = toolOf(doc, 'B1');
  bridge.endAnchor = [{ tool: 'R1', u: 1, v: 0.5 }, { tool: 'R2', u: 0, v: 0.5 }];
  const first = followSpanEnds(doc, { bands: [] });
  const once = JSON.stringify(bridge.path);
  const second = followSpanEnds(doc, { bands: [] });
  assert.equal(once, JSON.stringify(bridge.path), '第二次不应再改动');
  const rise = Math.abs(bridge.path[1][2] - bridge.path[0][2]);
  const maxRise = Math.tan((44 * Math.PI) / 180) * 2;
  assert.ok(rise <= maxRise + 1e-6, `高差 ${rise} 应在 44° 内（${maxRise}）`);
  assert.ok(first.results.some((r) => r.reason === 'atLimit'));
  assert.equal(second.changed, false);
});

// ---------------- 显式连 / 几何补 ----------------

test('forceLinkSpanEnd：够得着就连、太陡就拒绝并不写锚', () => {
  // 平台地面 5 米，端点离平台 0.2 米、隔壁点只 1 米 → 要上去得 79°，拒
  const doc = docWith(
    platformTool('P1', [0, 4, 0, 4], 5),
    spanTool('C1', 'corridor', [[4.2, 2, 0], [5.2, 2, 0]]),
  );
  const tool = toolOf(doc, 'C1');
  const tooSteep = forceLinkSpanEnd(doc, tool, 0, 'P1', { bands: [] });
  assert.equal(tooSteep.ok, false);
  assert.equal(tooSteep.reason, 'tooSteep');
  assert.equal('endAnchor' in tool, false);

  const doc2 = docWith(
    platformTool('P1', [0, 4, 0, 4], 5),
    spanTool('C1', 'corridor', [[4.2, 2, 0], [20, 2, 0]]),
  );
  const tool2 = toolOf(doc2, 'C1');
  const ok = forceLinkSpanEnd(doc2, tool2, 0, 'P1', { bands: [{ z: 0, zmax: 30 }] });
  assert.equal(ok.ok, true);
  assert.equal(tool2.endAnchor[0].tool, 'P1');
  followSpanEnds(doc2, { bands: [{ z: 0, zmax: 30 }] });
  assert.equal(tool2.path[0][2], 5);
});

test('linkSpanEndsByGeometry：老数据打开时按落点补一遍锚', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    roomTool('R2', [20, 30, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [19.8, 5, 0]]),
  );
  const tool = toolOf(doc, 'C1');
  const out = linkSpanEndsByGeometry(doc, tool, { bands: [] });
  assert.equal(out.linked, 2);
  assert.equal(tool.endAnchor[0].tool, 'R1');
  assert.equal(tool.endAnchor[1].tool, 'R2');
});

test('楼层带外的端点不连（outOfBand）', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 5),
    spanTool('C1', 'corridor', [[10.2, 5, 5], [20, 5, 5]]),
  );
  const out = followSpanEnds(doc, { bands: [{ z: 0, zmax: 1 }] });
  const start = out.results.find((r) => r.endIndex === 0);
  assert.equal(start.reason, 'outOfBand');
  assert.equal('endAnchor' in toolOf(doc, 'C1'), false);
});

test('端点压在房间上、但坡上不去：状态是 tooSteep（不是 offFloor），红字才有得提示', () => {
  // 房间在 20 m、通道这一段水平只有 4 m → 要 78°，够不着
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 20),
    spanTool('C1', 'corridor', [[10.2, 5, 15], [14, 5, 15]]),
  );
  const out = followSpanEnds(doc, { bands: [] });
  const start = out.results.find((r) => r.endIndex === 0);
  assert.equal(start.reason, 'tooSteep');
  assert.equal('endAnchor' in toolOf(doc, 'C1'), false);
});

test('spanLinkState 不改 doc', () => {
  const doc = docWith(
    roomTool('R1', [0, 10, 0, 10], 0),
    spanTool('C1', 'corridor', [[10.2, 5, 0], [18, 5, 0]]),
  );
  const before = JSON.stringify(doc);
  const state = spanLinkState(doc, toolOf(doc, 'C1'), { bands: [] });
  assert.equal(JSON.stringify(doc), before);
  assert.equal(state.ends[0].state, 'ok');
  assert.equal(state.ends[1].state, 'noHost');
});

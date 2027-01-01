// 近旁快捷面板：搭建件 / 内容标记 / 辅助对象都能出常用项；任务名称同步；标注文本改名。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { nearPanelHtml } from '../src/renderer/panels.js';
import { markerFieldSpec, markerAttrFieldValue, setMarkerAttrField } from '../src/shared/markers.js';
import { nearPanelPlacement, nearPanelOverlapArea } from '../src/renderer/near-panel-placement.js';

const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const STYLE = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

const emptyCtx = (extra = {}) => ({
  doc: { areas: [], birdseye: { markers: [], shapes: [] }, waterBodies: [], triggerZones: [] },
  model: { markers: [], bubble: { nodes: [] }, areas: [] },
  ...extra,
});

const tool = (type, fields = {}) => ({ type, id: 'T-' + type, ...fields });
const toolHtml = (t) => nearPanelHtml(emptyCtx(), { type: 'tool', tool: t, shape: { id: 'S1' } });

test('近旁面板 · 搭建件：房间 / 墙 / 桥 / 门 / 山体各出约定常用项', () => {
  assert.match(STYLE, /grid-template-columns: var\(--lw, 82px\) minmax\(0, 1fr\)/, '近旁行标签列可按面板放宽');

  const room = toolHtml(tool('room', {
    footprint: [0, 8, 0, 6], yaw: 0, z: 0, wallHeight: 3.2, wallThickness: 0.25,
  }));
  for (const field of ['footprintWidth', 'footprintDepth', 'wallHeight', 'wallThickness']) {
    assert.match(room, new RegExp('data-action="set-tool-field" data-field="' + field + '"'), '房间 ' + field);
  }
  assert.match(room, /显示天花板/);
  assert.match(room, /data-action="toggle-show-ceiling"/);
  assert.doesNotMatch(room, /朝向（度）/, '朝向不在房间快捷项里');

  const wall = toolHtml(tool('wall', { line: [0, 0, 5, 0], height: 3, thickness: 0.25 }));
  assert.match(wall, /墙长（米）/);
  assert.match(wall, /data-field="length"/);
  assert.match(wall, /data-field="yaw"/);
  for (const field of ['height', 'thickness']) assert.match(wall, new RegExp('data-field="' + field + '"'));
  assert.doesNotMatch(wall, /wallHeight/, '墙用的是 height 字段');

  const bridge = toolHtml(tool('bridge', { width: 2.5, archHeight: 1.2, railing: true, z: 0 }));
  for (const field of ['width', 'archHeight', 'railing', 'z']) {
    assert.match(bridge, new RegExp('data-field="' + field + '"'), '桥 ' + field);
  }

  const door = toolHtml(tool('door', { width: 1, height: 2.1 }));
  assert.match(door, /门宽（米）/);
  assert.match(door, /门高（米）/);
  assert.doesNotMatch(door, /墙高/, '门不带墙的参数');

  // 山体（3b 重做）：地貌 / 高度 / 底面标高 / 谷宽（仅峡谷）/ 岩石数量 / 岩石大小 / 种子 + 换一批 / 定稿。
  const mountain = toolHtml(tool('mountain', {
    height: 8, z: 0, landform: 'canyon', canyonGap: 0.35, rocks: { count: 2, size: 1 }, seed: 3,
  }));
  for (const field of ['landform', 'height', 'z', 'canyonGap', 'rocks.count', 'rocks.size', 'finalized']) {
    assert.match(mountain, new RegExp('data-field="' + field.replace('.', '\\.') + '"'), '山体 ' + field);
  }
  assert.match(mountain, /data-action="reroll-mountain"/);
  assert.match(mountain, /峡谷/);
  assert.doesNotMatch(mountain, /data-field="slope"/, '旧斜坡收边字段退役');
  const peakMountain = toolHtml(tool('mountain', { height: 12, z: 0, landform: 'peak' }));
  assert.doesNotMatch(peakMountain, /data-field="canyonGap"/, '谷宽只在峡谷时出现');
  assert.match(peakMountain, /山峰/);
  const finalizedMountain = toolHtml(tool('mountain', { height: 12, z: 0, landform: 'peak', finalized: true }));
  assert.match(finalizedMountain, /已定稿，先取消定稿/);
  assert.match(finalizedMountain, /data-field="finalized"/);
});

test('近旁面板 · 搭建件：剔除与旧式普通构件不出面板', () => {
  assert.equal(toolHtml(tool('cut', { width: 1, height: 1 })), '', '剔除不出');
  assert.equal(nearPanelHtml(emptyCtx(), {
    type: 'shape', id: 'S1', entity: { id: 'S1', kind: 'wall', aabb: [0, 1, 0, 1, 0, 1] },
  }), '', '没有工具的旧式普通构件不出');
});

test('近旁面板 · 敌人投放点：四字段只读展示、职能多选、保留转为触发召唤点', () => {
  const monster = {
    id: 'M1', kind: 'encounter', tier: 'elite', ref: '黑骑士', role: 'guard',
    activePassive: 'active', bodySize: 't2', pos: [0, 0, 0],
  };
  const html = nearPanelHtml(emptyCtx(), monster);
  // 未关联设计：明确标「未关联」，四个设计字段只读（没有可编辑的档位 / 攻击方式 / 主动被动 / 体型控件）。
  assert.match(html, /未关联/);
  for (const ro of ['design', 'tier', 'attackType', 'activePassive', 'bodySize']) {
    assert.match(html, new RegExp('data-ro="' + ro + '"'), '只读展示 ' + ro);
  }
  for (const field of ['ref', 'tier', 'attackType', 'activePassive', 'bodySize']) {
    assert.doesNotMatch(html, new RegExp('data-near-field="' + field + '"'), '不再是可编辑控件 ' + field);
  }
  assert.equal(html.includes('<option value="core_boss"'), false, '近旁面板不再出档位下拉');
  assert.match(html, /data-near-field="role"/);
  // duties 多选控件（可逐点覆盖）
  assert.match(html, /data-action="marker-duty-toggle" data-duty="guide" data-marker="M1"/);
  assert.match(html, /data-action="marker-duty-toggle" data-duty="ability_lock" data-marker="M1"/);
  // 保留把档位切成触发召唤的能力
  assert.match(html, /data-action="marker-to-trigger" data-marker="M1"/);
  assert.match(html, /转为触发召唤点/);
});

test('近旁面板 · 内容标记：按约定只出常用项', () => {
  const label = nearPanelHtml(emptyCtx(), { id: 'M1', kind: 'label', ref: '从这里跳下' });
  assert.match(label, /标注文本/);
  assert.match(label, /value="从这里跳下"/);
  assert.equal(markerFieldSpec('label', 'ref').label, '标注文本', '标注的字段改名（完整属性面板同用这份字段表）');

  const spawn = nearPanelHtml(emptyCtx(), { id: 'M2', kind: 'checkpoint', ref: 'CP-01', facing: 90 });
  assert.match(spawn, /朝向（度）/);
  assert.match(spawn, /data-field="facing"/);
  assert.doesNotMatch(spawn, /引用/, '出生 / 存档 / 复活点不再显示手写引用');

  const quest = nearPanelHtml(emptyCtx({
    model: { markers: [{ id: 'M2', kind: 'npc', ref: '引路的老兵' }], bubble: { nodes: [] }, areas: [] },
  }), {
    id: 'M3', kind: 'quest', ref: '',
    attrs: { qrole: 'giver', qid: 'Q101', qname: '寻找草药', npc: 'M2' },
  });
  assert.match(quest, /任务角色/);
  assert.match(quest, /任务名称/);
  assert.match(quest, /value="寻找草药"/);
  assert.match(quest, /data-field="qname"/);
  assert.match(quest, /关联 NPC/);
  assert.doesNotMatch(quest, /任务编号/, '快捷面板不显示任务编号');

  const concept = nearPanelHtml(emptyCtx(), {
    id: 'M4', kind: 'concept',
    attrs: { concept_bubble: 'B1', concept_width: 2, concept_lift: 1, concept_yaw: 30 },
  });
  assert.match(concept, /引用的概念图/);
  assert.match(concept, /朝向（度）/);
  assert.doesNotMatch(concept, /宽度（米）/);
  assert.doesNotMatch(concept, /高度偏移（米）/);

  const light = nearPanelHtml(emptyCtx(), {
    id: 'M5', kind: 'light', ref: '廊灯',
    attrs: { ltype: 'street_lamp', lintensity: 12, lcolor: [255, 190, 95], lrange: 5 },
  });
  for (const field of ['ltype', 'lintensity', 'lcolor', 'lrange']) {
    assert.match(light, new RegExp('data-action="set-light-field" data-field="' + field + '"'), '光源 ' + field);
  }
  assert.doesNotMatch(light, /data-field="rot"/, '朝向不在光源快捷项里');

  assert.equal(nearPanelHtml(emptyCtx(), { id: 'M6', kind: 'challenge', ctype: 'puzzle' }), '', '旧玩法机关不出');
  assert.equal(nearPanelHtml(emptyCtx(), { id: 'M7', kind: 'weird_42' }), '', '未注册类型不出');
});

test('近旁面板 · 辅助对象：触发事件 / 引导 / 路线节点 / 用户编组（水域编辑已隐藏）', () => {
  const river = nearPanelHtml(emptyCtx(), { type: 'water', id: 'W1', entity: { id: 'W1', kind: 'river', width: 3, note: '浅渠' } });
  assert.equal(river, '', '水域近旁编辑面板已隐藏');
  const pool = nearPanelHtml(emptyCtx(), { type: 'water', id: 'W2', entity: { id: 'W2', kind: 'pool', level: -0.4 } });
  assert.equal(pool, '', '水域近旁编辑面板已隐藏');

  const zone = nearPanelHtml(emptyCtx({ model: { areas: [{ id: 'A1', name: '入口' }], markers: [], bubble: { nodes: [] } } }), {
    type: 'trigger-zone', id: 'T1',
    entity: { id: 'T1', name: '开门事件', areaId: 'A1', box: { center: [0, 0, 0], size: [3, 3, 2] }, note: '开门后触发' },
  });
  for (const field of ['name', 'size', 'areaId', 'note']) {
    assert.match(zone, new RegExp('data-action="set-trigger-zone-field" data-field="' + field + '"'), '触发事件 ' + field);
  }
  assert.match(zone, /value="3,3,2"/);

  const guide = nearPanelHtml(emptyCtx({ doc: {}, model: { markers: [], bubble: { nodes: [] }, areas: [] } }), {
    type: 'guide', id: 'G1',
    entity: { id: 'G1', name: '去钟楼', category: 'guide', verdict: 'valid', devStatus: 'doing' },
  });
  for (const field of ['name', 'category']) {
    assert.match(guide, new RegExp('data-action="guide-field" data-field="' + field + '"'), '引导 ' + field);
  }
  assert.match(guide, /data-action="guide-verdict"/);
  assert.match(guide, /data-action="guide-devstatus"/);

  const node = nearPanelHtml(emptyCtx(), {
    type: 'route-node', id: 'N1', entity: { id: 'N1', name: '钟楼中层', kind: 'main', start: false, end: false },
  });
  for (const field of ['name', 'kind', 'start', 'end']) {
    assert.match(node, new RegExp('data-action="route-node-field" data-field="' + field + '"'), '路线节点 ' + field);
  }

  const group = nearPanelHtml(emptyCtx(), { type: 'ugroup', id: 'G1', entity: { id: 'G1', name: '前厅套组', members: [] } });
  assert.match(group, /组名/);
  assert.match(group, /data-action="ugroup-name"/);
});

test('任务名称（选填）同步：同一任务编号的几个任务点共用一个名字', () => {
  const doc = { birdseye: { markers: [
    { id: 'M1', kind: 'quest', attrs: { qrole: 'giver', qid: 'Q101', npc: 'M9' } },
    { id: 'M2', kind: 'quest', attrs: { qrole: 'target', qid: 'Q101' } },
    { id: 'M3', kind: 'quest', attrs: { qrole: 'turnin', qid: 'Q101', npc: 'M9' } },
    { id: 'M4', kind: 'quest', attrs: { qrole: 'giver', qid: 'Q202', npc: 'M9' } },
  ] } };
  const m = (id) => doc.birdseye.markers.find((item) => item.id === id);
  assert.equal(setMarkerAttrField(doc, 'M1', 'qname', '寻找草药').ok, true);
  assert.equal(markerAttrFieldValue(m('M1'), 'qname'), '寻找草药');
  assert.equal(markerAttrFieldValue(m('M2'), 'qname'), '寻找草药', '同编号的目标点跟着改');
  assert.equal(markerAttrFieldValue(m('M3'), 'qname'), '寻找草药', '同编号的交付点跟着改');
  assert.equal(markerAttrFieldValue(m('M4'), 'qname'), undefined, '不同任务编号不受影响');
  assert.equal(setMarkerAttrField(doc, 'M2', 'qname', '清除草药').ok, true);
  assert.equal(markerAttrFieldValue(m('M1'), 'qname'), '清除草药');
  assert.equal(setMarkerAttrField(doc, 'M3', 'qname', '').ok, true);
  for (const id of ['M1', 'M2', 'M3']) assert.equal(markerAttrFieldValue(m(id), 'qname'), undefined, '清空后同编号一起删');
  assert.equal(setMarkerAttrField(doc, 'M1', 'qid', 'Q101').ok, true, '任务编号仍可改');
});

test('交互接线：近旁面板与右栏共用同一套 change 处理；工具 / 标记 / 辅助字段都能落盘', () => {
  assert.match(MAIN, /\$\('nearPanel'\)\.addEventListener\('change', onPanelChange\);/);
  assert.match(MAIN, /\$\('sidePanel'\)\.addEventListener\('change', onPanelChange\);/);
  assert.match(MAIN, /function nearPanelTarget\(\)/);
  assert.match(MAIN, /function nearPanelAnchor\(target\)/);
  assert.match(MAIN, /function nearPanelSuppressed\(\)/);
  assert.match(MAIN, /state\.measure\.on \|\| state\.tool/);
  assert.match(MAIN, /const html = nearPanelHtml\(sideCtx\(\), target\);/);
});

test('面板避让坐标轴手柄：3D 手柄范围外再留一段明显距离', () => {
  assert.match(MAIN, /function nearPanelControlZone\(target, anchor\)/);
  assert.match(MAIN, /const half = 110;[\s\S]{0,120}gap: 84/, '3D 手柄安全圈 + 额外间距');
  const zone = { l: 270, t: 200, r: 490, b: 420, gap: 84 };
  const anchor = { x: 380, y: 310 };
  const placed = nearPanelPlacement(1091, 700, 300, 216, anchor, zone);
  assert.equal(placed.left, 490 + 84, '右边放得下 → 放右边，距手柄范围再留 84px');
  assert.equal(nearPanelOverlapArea({ left: placed.left, top: placed.top, w: 300, h: 216 }, zone), 0, '不遮挡手柄');
  assert.ok(placed.left - 380 > 150, '比原先贴着物体的位置明显更远');
});

test('面板落点：右边放不下换左边；左右都放不下放到上方；始终在窗口内', () => {
  const anchor = { x: 600, y: 280 };
  const zone = { l: 490, t: 170, r: 710, b: 390, gap: 84 };
  const leftSide = nearPanelPlacement(900, 600, 300, 216, anchor, zone);
  assert.equal(leftSide.left, 490 - 84 - 300, '右侧越界 → 换到左侧并在手柄范围外');
  assert.equal(nearPanelOverlapArea({ left: leftSide.left, top: leftSide.top, w: 300, h: 216 }, zone), 0);

  const topAnchor = { x: 350, y: 450 };
  const topZone = { l: 240, t: 340, r: 460, b: 560, gap: 84 };
  const topSide = nearPanelPlacement(700, 900, 300, 216, topAnchor, topZone);
  assert.equal(topSide.top, 340 - 84 - 216, '左右都放不下 → 放到上方');
  assert.equal(topSide.left, 350 - 150, '上方水平居中于选中物');
  assert.equal(nearPanelOverlapArea({ left: topSide.left, top: topSide.top, w: 300, h: 216 }, topZone), 0);
});

test('面板落点：窄窗口先收小额外间距，仍避开手柄；极端情况也不超出窗口', () => {
  const anchor = { x: 380, y: 310 };
  const zone = { l: 270, t: 200, r: 490, b: 420, gap: 84 };
  // 860x400：上下都放不下；右边放不下完整 84 间距，收小间距后右边仍可放
  const tight = nearPanelPlacement(860, 400, 300, 216, anchor, zone);
  assert.ok(tight.left >= 490 + 8, '收小额外间距后仍在手柄范围外');
  assert.ok(tight.left < 490 + 84, '确实收小了额外间距（窄窗口优先可达）');
  assert.ok(tight.left + 300 <= 860 - 12 && tight.top >= 12 && tight.top + 216 <= 400 - 12, '完整留在窗口内');
  assert.equal(nearPanelOverlapArea({ left: tight.left, top: tight.top, w: 300, h: 216 }, zone), 0, '仍不遮挡手柄');

  const tiny = nearPanelPlacement(640, 420, 300, 216, { x: 320, y: 210 }, { l: 210, t: 100, r: 430, b: 320, gap: 84 });
  assert.ok(tiny.left >= 12 && tiny.top >= 12, '极端情况留在窗口内');
  assert.ok(tiny.left + 300 <= 640 - 12 && tiny.top + 216 <= 420 - 12, '面板完整可见');
});

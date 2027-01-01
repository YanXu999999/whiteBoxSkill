// 设置：颜色配置写进关卡（legend 颜色/透明度 + view），构件默认参数只影响下一次创建。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  buildModel, viewAppearance, legendStyles, shapeOpacity, shapeColor,
  applyLegendAppearance, applyViewAppearance, hexToRgbParts,
  DEFAULT_VIEW, DEFAULT_SHAPE_OPACITY,
} from '../src/shared/model.js';
import {
  normalizeCreationDefaults, defaultValues, shapeSizeFor, shapeRotFor,
  toolFootprint, toolPathWidth, toolCreateCtx,
  readCreationDefaults, writeCreationDefaults, CREATION_DEFAULTS_KEY,
} from '../src/shared/creation-defaults.js';
import { addShape } from '../src/shared/edit.js';
import { createDoor, DEFAULT_CORRIDOR_WIDTH } from '../src/shared/leveltools.js';
import { colorSettingsHtml, creationDefaultsHtml } from '../src/renderer/settingspage.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const fixture = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));

const RENDERER_MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const SETTINGSPAGE = readFileSync(new URL('../src/renderer/settingspage.js', import.meta.url), 'utf8');
const PALETTE = readFileSync(new URL('../src/renderer/palette.js', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
const PRELOAD = readFileSync(new URL('../src/main/preload.js', import.meta.url), 'utf8');
const STYLE = readFileSync(new URL('../src/renderer/style.css', import.meta.url), 'utf8');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

// ---- 视图外观 ----

test('view：缺字段用内置色，坏值夹回 0–1，颜色支持 #rrggbb 与三分量', () => {
  const defaults = viewAppearance(null);
  assert.deepEqual(defaults.overlay.area, DEFAULT_VIEW.overlay.area);

  const custom = viewAppearance({
    view: {
      overlay: {
        area: { color: [0.4, 0.6, 1], opacity2d: 0.5, opacity3d: 2 },
        scene: { color: '#123456', opacity2d: -1 },
        other: { color: 'bad', opacity2d: 'x' },
      },
    },
  });
  assert.equal(custom.overlay.area.color, '#6699ff');
  assert.equal(custom.overlay.area.opacity2d, 0.5);
  assert.equal(custom.overlay.area.opacity3d, 1);
  assert.equal(custom.overlay.scene.color, '#123456');
  assert.equal(custom.overlay.scene.opacity2d, 0);
  assert.equal(custom.overlay.scene.opacity3d, DEFAULT_VIEW.overlay.scene.opacity3d);
  assert.equal(custom.overlay.other.color, DEFAULT_VIEW.overlay.other.color);
  assert.equal(custom.overlay.component.color, DEFAULT_VIEW.overlay.component.color);
});

test('legend 颜色/透明度：读进模型，2D/3D 各取自己的值', () => {
  const doc = clone(fixture);
  doc.legend = {
    ...(doc.legend || {}),
    wall: { color: [1, 0.5, 0], opacity2d: 0.2, opacity3d: 0.6 },
  };
  const model = buildModel(doc);
  assert.equal(shapeColor(model, 'wall'), '#ff8000');
  assert.equal(shapeOpacity(model, 'wall', '2d'), 0.2);
  assert.equal(shapeOpacity(model, 'wall', '3d'), 0.6);
  assert.equal(shapeOpacity(model, 'floor', '2d'), DEFAULT_SHAPE_OPACITY['2d']);
  assert.equal(shapeOpacity(model, 'floor', '3d'), DEFAULT_SHAPE_OPACITY['3d']);
  assert.equal(shapeOpacity(model, 'missing', '2d'), DEFAULT_SHAPE_OPACITY['2d']);
});

test('应用颜色：写回 legend（0–1 三分量）与 view，模型立刻读到新值', () => {
  const doc = clone(fixture);
  delete doc.view;
  const styles = legendStyles(doc);
  styles.floor.color = '#112233';
  styles.floor.opacity2d = 0.3;
  styles.floor.opacity3d = 0.9;
  const view = viewAppearance(doc);
  view.overlay.area.color = '#010203';
  view.overlay.area.opacity2d = 0.11;
  view.overlay.area.opacity3d = 0.22;

  assert.equal(applyLegendAppearance(doc, styles), true);
  assert.equal(applyViewAppearance(doc, view), true);
  assert.deepEqual(doc.legend.floor.color, hexToRgbParts('#112233'));
  assert.equal(doc.legend.floor.opacity2d, 0.3);
  assert.deepEqual(doc.view.overlay.area.color, hexToRgbParts('#010203'));
  assert.equal(doc.view.overlay.area.opacity3d, 0.22);

  const model = buildModel(doc);
  assert.equal(shapeColor(model, 'floor'), '#112233');
  assert.equal(shapeOpacity(model, 'floor', '2d'), 0.3);
  assert.equal(model.view.overlay.area.color, '#010203');
});

// ---- 构件默认参数 ----

test('默认参数：未知键忽略、坏值夹回上下限、角度只认 0/90/180/270', () => {
  const normalized = normalizeCreationDefaults({
    values: {
      'room.width': 999,
      'room.wallHeight': 'x',
      'basic.wall.rot': 135,
      'basic.floor.l': 0.001,
      'bridge.railing': 0,
      unknown: 1,
    },
  });
  assert.equal(normalized.values['room.width'], 60);
  assert.equal(normalized.values['room.wallHeight'], 3);
  assert.equal(normalized.values['basic.wall.rot'], 0, '135° 不合法，退回 0');
  assert.equal(normalized.values['basic.floor.l'], 0.05);
  assert.equal(normalized.values['bridge.railing'], 0);
  assert.equal(normalized.values.unknown, undefined);
  assert.equal(normalized.values['basic.wall.l'], defaultValues()['basic.wall.l']);
});

test('默认参数：本机存储读回；坏 JSON 退回默认', () => {
  const storage = memoryStorage();
  const values = defaultValues();
  values['cube.height'] = 9;
  assert.equal(writeCreationDefaults(storage, { values }), true);
  assert.match(storage.getItem(CREATION_DEFAULTS_KEY), /cube\.height/);
  assert.equal(readCreationDefaults(storage).values['cube.height'], 9);
  storage.setItem(CREATION_DEFAULTS_KEY, '{坏 JSON');
  assert.equal(readCreationDefaults(storage).values['cube.height'], 3);
});

test('基础构件：尺寸与朝向按默认参数走；门洞宽度不小于角色胶囊', () => {
  const defaults = normalizeCreationDefaults({ values: { 'basic.wall.l': 7, 'basic.wall.w': 0.4, 'basic.wall.h': 5, 'basic.wall.rot': 90 } });
  assert.deepEqual(shapeSizeFor('wall', {}, defaults), [7, 0.4, 5]);
  assert.equal(shapeRotFor('wall', defaults), 90);
  const doorway = shapeSizeFor('doorway', { capsuleRadius: 0.5, capsuleHeight: 2 }, normalizeCreationDefaults({ values: { 'basic.doorway.w': 0.5, 'basic.doorway.h': 1 } }));
  assert.deepEqual(doorway.slice(1), [1.4, 2.3], '门洞宽 = 2r+0.4、高 = 胶囊高+0.3');

  const doc = { areas: [], birdseye: { shapes: [], markers: [] } };
  const ref = addShape(doc, '', 'wall', [0, 0, 1], {}, defaults);
  const shape = doc.birdseye.shapes.find((item) => item.id === ref.id);
  assert.deepEqual(shape.aabb, [-3.5, 3.5, -0.2, 0.2, 0, 5]);
  assert.equal(shape.rot, 90);
});

test('放置工具：单击足迹 / 折线净宽 / 创建 ctx 都取默认参数', () => {
  const defaults = normalizeCreationDefaults({
    values: {
      'room.width': 8,
      'room.depth': 6,
      'corridor.width': 3.2,
      'corridor.wallHeight': 4,
      'bridge.width': 4,
      'door.width': 1.5,
      'cylinder.diameter': 2.5,
      'cube.length': 3,
      'cube.depth': 2,
      'cube.height': 5,
    },
  });
  assert.deepEqual(toolFootprint('room', defaults), [8, 6]);
  assert.deepEqual(toolFootprint('cube', defaults), [3, 2]);
  assert.equal(toolFootprint('corridor', defaults), null);
  assert.equal(toolPathWidth('corridor', defaults), 3.2);
  assert.equal(toolPathWidth('bridge', defaults), 4);
  assert.equal(toolPathWidth('brokenbridge', defaults), 4);
  assert.equal(toolCreateCtx('room', defaults).wallHeight, 3);
  assert.deepEqual(toolCreateCtx('corridor', defaults), {
    width: 3.2, wallHeight: 4, wallThickness: 0.3, floorThickness: 0.4,
  });
  assert.equal(toolCreateCtx('cube', defaults).height, 5);
  assert.equal(toolCreateCtx('bridge', defaults).railing, true);
});

test('门：默认门宽不会小于角色胶囊，但更大的自定义值生效', () => {
  const doc = { areas: [], birdseye: { shapes: [], markers: [], tools: [] }, legend: {} };
  const small = createDoor(doc, [0, 0], 'x', { metrics: { capsuleRadius: 0.42, capsuleHeight: 1.92 }, width: 0.7, height: 1.3 });
  assert.equal(small.tool.width, 1.04, '胶囊要求 2×0.42+0.2 = 1.04');
  assert.equal(small.tool.height, 2.02, '胶囊要求 1.92+0.1 = 2.02');

  const doc2 = { areas: [], birdseye: { shapes: [], markers: [], tools: [] }, legend: {} };
  const wide = createDoor(doc2, [0, 0], 'x', { metrics: { capsuleRadius: 0.42, capsuleHeight: 1.92 }, width: 1.5, height: 2.4 });
  assert.equal(wide.tool.width, 1.5);
  assert.equal(wide.tool.height, 2.4);
});

test('通道净宽默认值变了：createCorridor 仍夹在合法范围，旧的默认宽度常量还在', () => {
  assert.equal(DEFAULT_CORRIDOR_WIDTH, 2.4);
  const defaults = normalizeCreationDefaults({ values: { 'corridor.width': 99 } });
  assert.equal(toolCreateCtx('corridor', defaults).width, 12);
});

// ---- 设置页 HTML / 入口 ----

test('颜色设置页：16 种构件 + 参考层 4 类，每项都有颜色与 2D/3D 透明度', () => {
  const html = colorSettingsHtml({ legend: legendStyles({}), view: viewAppearance({}) });
  for (const kind of ['floor', 'wall', 'ramp', 'stair', 'platform', 'bridge', 'doorway', 'window', 'railing', 'prop', 'door', 'cylinder', 'cone', 'cube', 'porch', 'ledge']) {
    assert.match(html, new RegExp(`data-setting="legend\\.${kind}\\.color"`), `缺 ${kind} 颜色`);
    assert.match(html, new RegExp(`data-setting="legend\\.${kind}\\.opacity2d"`), `缺 ${kind} 2D 透明度`);
    assert.match(html, new RegExp(`data-setting="legend\\.${kind}\\.opacity3d"`), `缺 ${kind} 3D 透明度`);
  }
  for (const kind of ['area', 'scene', 'component', 'other']) {
    assert.match(html, new RegExp(`data-setting="view\\.overlay\\.${kind}\\.color"`));
    assert.match(html, new RegExp(`data-setting="view\\.overlay\\.${kind}\\.opacity3d"`));
  }
  assert.doesNotMatch(html, /data-setting="view\.wbNode\.color"/, '流程节点配色已删除');
  assert.doesNotMatch(html, /data-action="settings-reset"/, '恢复默认配色已搬到弹窗底部动作条');
});

test('颜色设置页：恢复默认配色在弹窗底部，只改草案、点应用到关卡才写数据', () => {
  assert.match(RENDERER_MAIN, /\{ choice: 'reset', label: '恢复默认配色' \}/);
  assert.match(RENDERER_MAIN, /function resetColorDraft\(draft\)/);
  assert.match(RENDERER_MAIN, /resetColorDraft\(draft\);[\s\S]*?showColorSettingsModal\(draft\)/, '恢复默认后弹窗重开显示内置配色');
  assert.match(RENDERER_MAIN, /draft\.legend = legendStyles\(\{\}\);/);
  assert.match(RENDERER_MAIN, /draft\.view = viewAppearance\(\{\}\);/);
});

test('默认参数页：16 种基础构件 + 13 种放置工具，字段齐全', () => {
  const html = creationDefaultsHtml(defaultValues());
  for (const kind of ['floor', 'wall', 'doorway', 'ledge', 'porch']) {
    assert.match(html, new RegExp(`data-setting="basic\\.${kind}\\.l"`));
    assert.match(html, new RegExp(`data-setting="basic\\.${kind}\\.rot"`));
  }
  for (const key of ['room.width', 'corridor.width', 'wall.wallHeight', 'door.height', 'window.sill', 'porch.canopyDepth', 'ledge.depth', 'bridge.archHeight', 'cylinder.diameter', 'cone.height', 'cube.length']) {
    assert.match(html, new RegExp(`data-setting="${key.replace(/\./g, '\\.')}"`), `缺默认值 ${key}`);
  }
});

test('入口：顶部「设置」菜单有两项，命令面板也能打开；渲染层有对应处理', () => {
  const fileAt = MAIN.indexOf("label: '文件'");
  const settingsAt = MAIN.indexOf("label: '设置'");
  assert.ok(settingsAt > fileAt);
  assert.match(MAIN, /id: 'color-settings'[\s\S]*?label: '颜色配置…'/);
  assert.match(MAIN, /id: 'creation-defaults'[\s\S]*?label: '构件默认参数…'/);
  assert.match(MAIN, /menu:colors/);
  assert.match(MAIN, /menu:defaults/);
  assert.match(PRELOAD, /\['menu:colors', null\]/);
  assert.match(PRELOAD, /\['menu:defaults', null\]/);

  assert.match(PALETTE, /run: 'color-settings'/);
  assert.match(PALETTE, /run: 'creation-defaults'/);
  assert.match(RENDERER_MAIN, /function openColorSettings\(\)/);
  assert.match(RENDERER_MAIN, /function applyColorSettings\(\)/);
  assert.match(RENDERER_MAIN, /function openCreationDefaults\(\)/);
  assert.match(RENDERER_MAIN, /applyLegendAppearance\(state\.doc, draft\.legend\)/);
  assert.match(RENDERER_MAIN, /applyViewAppearance\(state\.doc, draft\.view\)/);
  assert.match(RENDERER_MAIN, /state\.creationDefaults = normalizeCreationDefaults/);
  assert.match(RENDERER_MAIN, /state\.dirty = true;[\s\S]*?refresh3dAfterRebuild\(\);[\s\S]*?renderAll\(\);/, '应用颜色后立即重画');
  assert.match(RENDERER_MAIN, /data-action === 'settings-reset'|settings-reset/);
  assert.match(SETTINGSPAGE, /data-setting/);
  assert.match(SETTINGSPAGE, /settings-reset/);
  assert.match(STYLE, /\.modal-card\.wide/);
  assert.match(STYLE, /\.settings-grid/);
});

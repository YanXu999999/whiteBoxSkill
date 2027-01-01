// TASK-059 光源批 1：照明类型表（JS 读取口）、光源字段读写、壁灯贴墙吸附与样式扩展口径。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import {
  LIGHT_TYPES, lightTypeOf, lightStyles, lightStyleOf, defaultLightStyle, lightMountOf,
  lightTypeOptions, lightStyleOptions, resolveLight, mergeLightProps, parseLightHost,
  lightColorHex, normalizeLightTable, lightTypesSpec, lightTypes,
} from '../src/shared/light-types.js';
import {
  createMarkerAt, markerFieldsOf, setMarkerLightField, snapLightHost, lightFieldSpecs, lightFieldValue,
} from '../src/shared/markers.js';
import { findWallMount, findDoorHost } from '../src/shared/leveltools.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const TABLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'light-types.json'), 'utf8'));
const L01 = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'L01_Level.json'), 'utf8'));

function emptyDoc() {
  return { schema: 'level-whitebox/1', meta: { levelId: 'T' }, areas: [], birdseye: { shapes: [], markers: [] } };
}

test('照明类型表：4 类型 5 样式，mount / 默认光参数与任务书写死值一致', () => {
  const rows = [];
  for (const row of LIGHT_TYPES) {
    for (const style of row.styles) rows.push([row.type, row.mount, style.style, style.model,
      style.light.intensityCd, style.light.color.join(','), style.light.rangeM, style.blocks, style.mountHeightM]);
  }
  assert.deepEqual(rows, [
    ['street_lamp', 'ground', 'default', 'builtin.light.street_lamp_a', 60, '255,190,95', 8, true, 0],
    ['bollard', 'ground', 'default', 'builtin.light.bollard_a', 7, '255,190,95', 4, true, 0],
    ['wall_light', 'wall', 'lamp', 'builtin.light.wall_lamp_a', 6, '255,190,95', 5, false, 2.4],
    ['wall_light', 'wall', 'torch', 'builtin.light.wall_torch_a', 6, '255,110,35', 5, false, 2.2],
    ['campfire', 'ground', 'default', 'builtin.light.campfire_a', 8, '255,110,35', 7, true, 0],
  ]);
  assert.deepEqual(lightTypeOptions(), [
    ['street_lamp', '路灯'], ['bollard', '矮柱灯'], ['wall_light', '壁灯'], ['campfire', '篝火'],
  ]);
  assert.deepEqual(lightStyleOptions('wall_light'), [['lamp', '灯'], ['torch', '火把']]);
  assert.equal(lightTypeOf('nope'), null);
  assert.equal(lightMountOf('wall_light'), 'wall');
  assert.equal(defaultLightStyle('bollard').style, 'default');
});

test('resolveLight：缺省样式 / 壁灯缺样式 / 覆盖值 / 坏值回退', () => {
  const ground = resolveLight({ kind: 'light', attrs: { ltype: 'street_lamp' } });
  assert.equal(ground.style, 'default');
  assert.equal(ground.mount, 'ground');
  assert.deepEqual(ground.light, { intensityCd: 60, color: [255, 190, 95], rangeM: 8 });
  assert.equal(resolveLight({ kind: 'light', attrs: { ltype: 'wall_light' } }), null);
  const torch = resolveLight({ kind: 'light', attrs: { ltype: 'wall_light', lstyle: 'torch', rot: 270 } });
  assert.equal(torch.style, 'torch');
  assert.equal(torch.mountHeightM, 2.2);
  assert.equal(torch.rot, 270);
  const over = resolveLight({ kind: 'light', attrs: {
    ltype: 'bollard', lintensity: 12, lcolor: [10, 20, 30], lrange: 9,
  } });
  assert.deepEqual(over.light, { intensityCd: 12, color: [10, 20, 30], rangeM: 9 });
  assert.deepEqual(mergeLightProps({ light: { intensityCd: 1, color: [1, 2, 3], rangeM: 2 } },
    { lintensity: 'x', lcolor: [999, 0, 0], lrange: -1 }), { intensityCd: 1, color: [1, 2, 3], rangeM: 2 });
  assert.equal(lightColorHex([255, 190, 95]), '#ffbe5f');
  assert.deepEqual(parseLightHost(['T1', 'n', 0, 0.5]), { tool: 'T1', side: 'n', seg: 0, t: 0.5 });
  assert.equal(parseLightHost(['T1']), null);
});

test('样式可扩展：往类型表加一条样式，JS 读取口与字段规格自动认（不硬编码清单）', () => {
  const copy = JSON.parse(JSON.stringify(TABLE));
  const bollard = copy.types.find((row) => row.type === 'bollard');
  bollard.styles.push({
    style: 'lantern_x', label: '新样式', model: 'builtin.light.bollard_a', glow: 'warm',
    light: { intensityCd: 5, color: [255, 200, 100], rangeM: 3 }, blocks: true, mountHeightM: 0, size: [0.5, 0.5, 1.13],
  });
  assert.deepEqual(lightStyleOptions('bollard', copy).map(([id]) => id), ['default', 'lantern_x']);
  const info = resolveLight({ kind: 'light', attrs: { ltype: 'bollard', lstyle: 'lantern_x' } }, copy);
  assert.equal(info.style, 'lantern_x');
  assert.equal(info.light.intensityCd, 5);
  // 界面 / 字段读取口不得硬编码样式名
  const markersSrc = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'shared', 'markers.js'), 'utf8');
  const panelsSrc = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'renderer', 'panels.js'), 'utf8');
  for (const src of [markersSrc, panelsSrc]) {
    assert.doesNotMatch(src, /['"]torch['"]/, '不得在界面代码里硬编码样式清单');
    assert.doesNotMatch(src, /['"]wall_lamp_a['"]/, '不得在界面代码里硬编码模型清单');
  }
  assert.match(panelsSrc, /lightFieldSpecs\(/, '右栏光源字段由类型表生成');
});

test('JS 与 Python 读同一份类型表（跨语言对账）', () => {
  const code = [
    'import sys, json',
    'sys.path.insert(0, r"' + path.join(ROOT, 'scripts') + '")',
    'import light_types as lt',
    'print(json.dumps({"types": [{"type": r["type"], "label": r["label"], "mount": r["mount"], "styles": [s["style"] for s in r["styles"]]} for r in lt.types()]}, ensure_ascii=False))',
  ].join('\n');
  const out = spawnSync('python', ['-c', code], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  assert.equal(out.status, 0, out.stderr);
  const py = JSON.parse(out.stdout);
  const js = lightTypesSpec().types.map((row) => ({
    type: row.type, label: row.label, mount: row.mount, styles: row.styles.map((item) => item.style),
  }));
  assert.deepEqual(js, py.types);
});

test('光源字段读写：attrs 里的 ltype / lstyle / rot / 覆盖参数；空值删键；坏值拒绝', () => {
  const doc = emptyDoc();
  const { id } = createMarkerAt(doc, { kind: 'light', x: 0, y: 0, z: 0 });
  const marker = doc.birdseye.markers[0];
  assert.deepEqual(markerFieldsOf('light').map((f) => f.key), ['ref'], '平铺字段表仍只有 ref（字段全进 attrs）');
  assert.equal(setMarkerLightField(doc, id, 'ltype', 'bogus').ok, false);
  assert.equal(setMarkerLightField(doc, id, 'lstyle', 'default').ok, false, '未选类型时不能选样式');
  assert.equal(setMarkerLightField(doc, id, 'ltype', 'street_lamp').ok, true);
  assert.equal(marker.attrs.ltype, 'street_lamp');
  assert.equal(setMarkerLightField(doc, id, 'lstyle', 'nope').ok, false);
  assert.equal(setMarkerLightField(doc, id, 'rot', '45').ok, true);
  assert.equal(marker.attrs.rot, 45);
  assert.equal(setMarkerLightField(doc, id, 'lintensity', '12.5').ok, true);
  assert.equal(marker.attrs.lintensity, 12.5);
  assert.equal(setMarkerLightField(doc, id, 'lrange', '-1').ok, false);
  assert.equal(setMarkerLightField(doc, id, 'lcolor', '10,20,300').ok, false);
  assert.equal(setMarkerLightField(doc, id, 'lcolor', '10,20,30').ok, true);
  assert.deepEqual(marker.attrs.lcolor, [10, 20, 30]);
  assert.equal(setMarkerLightField(doc, id, 'lcolor', '').ok, true);
  assert.equal('lcolor' in marker.attrs, false, '空值 = 删键');
  assert.equal(setMarkerLightField(doc, id, 'host', 'x').ok, false, '贴墙宿主只由吸附写入');
  const specs = lightFieldSpecs(marker).map((spec) => spec.key);
  assert.deepEqual(specs, ['ltype', 'lstyle', 'rot', 'lintensity', 'lcolor', 'lrange']);
  assert.equal(lightFieldValue(marker, 'ltype'), 'street_lamp');
});

test('壁灯吸附：复用 findDoorHost / findWallMount；吸上写 host + rot + 贴墙位置，吸不上清空 host', () => {
  // 合成一堵沿 X 的装饰墙（x 0..6，中线 y=0，厚 0.3），落点在墙中线北侧 0.5 m。
  const wallDoc = () => ({
    schema: 'level-whitebox/1',
    meta: { levelId: 'T' },
    areas: [],
    birdseye: {
      shapes: [],
      markers: [],
      tools: [{ id: 'T1', type: 'wall', line: [0, 0, 6, 0], thickness: 0.3, z: 0, height: 3, axis: 'x' }],
    },
  });
  const doc = wallDoc();
  const hit = findWallMount(doc, [3, 0.5], { width: 0.2 });
  assert.ok(hit && Array.isArray(hit.point) && Number.isFinite(hit.rot), '墙边 0.5 m 内应能吸附');
  const direct = findDoorHost(doc, [3, 0.5], { width: 0.2 });
  assert.equal(hit.tool, direct.tool);
  assert.equal(hit.side, direct.side);
  assert.equal(hit.tool, 'T1');
  assert.ok(Math.abs(Math.abs(hit.point[1]) - 0.15) < 1e-6, '落点应贴到墙面（厚 0.3 的一半）');

  const made = createMarkerAt(doc, { kind: 'light', x: 3, y: 0.5, z: 0, areaId: 'A1' });
  const marker = doc.birdseye.markers.find((item) => item.id === made.id);
  assert.equal(setMarkerLightField(doc, made.id, 'ltype', 'wall_light').ok, true);
  assert.ok(Array.isArray(marker.attrs.host), '选壁灯类型即尝试吸附');
  assert.equal(setMarkerLightField(doc, made.id, 'lstyle', 'lamp').ok, true);
  assert.equal(marker.attrs.host.length, 4);
  assert.equal(marker.attrs.host[0], 'T1');
  assert.ok(Number.isFinite(marker.attrs.rot), '吸附写入墙面朝向');
  assert.ok(Math.abs(Math.abs(marker.pos[1]) - 0.15) < 1e-6, '吸附把落点贴到墙面');
  assert.equal(lightFieldSpecs(marker).some((spec) => spec.key === 'host'), true, '壁灯右栏显示贴墙宿主');

  // 远离墙：不拦，host 清空（校验器报 LIGHT_HOST_MISSING）
  marker.pos = [200, 200, 0];
  const miss = snapLightHost(doc, marker);
  assert.equal(miss.host, null);
  assert.equal('host' in marker.attrs, false);
  // 从壁灯改回地面类型：host 清掉
  marker.pos = [3, 0.5, 0];
  assert.equal(setMarkerLightField(doc, made.id, 'ltype', 'wall_light').ok, true);
  assert.ok(Array.isArray(marker.attrs.host));
  assert.equal(setMarkerLightField(doc, made.id, 'ltype', 'campfire').ok, true);
  assert.equal('host' in marker.attrs, false);
});

test('画布 2D / 3D：形状由类型表驱动单独绘制（不进占位体体系）', async () => {
  const v2 = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'renderer', 'view2d.js'), 'utf8');
  const v3 = fs.readFileSync(path.join(ROOT, 'workbench', 'src', 'renderer', 'view3d.js'), 'utf8');
  assert.match(v2, /function paintLights\(/, '2D 单独绘制照明形状');
  assert.match(v2, /resolveLight\(marker\)/);
  assert.match(v2, /s2-light/);
  assert.match(v3, /function buildLights\(/, '3D 单独绘制照明形状');
  assert.match(v3, /resolveLight\(marker\)/);
  assert.match(v3, /lightGroup\.add\(mesh\)/);
  // 不进占位体体系：content-classes.json 的 light 仍在 none 类、placeholders 不含 light
  const model = (await import('../src/shared/model.js')).buildModel(L01);
  assert.equal((model.placeholders || []).some((ph) => ph.kind === 'light'), false);
});

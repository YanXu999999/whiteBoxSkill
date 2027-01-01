// 概括图参考层：drawio 解析、世界坐标换算、严格按层过滤、楼层来源推导。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseConceptOverlay, overlayFromCells, overlayContentEquals,
  overlayForFloor, overlayFloorFor, overlaySummary, floorOfLayerName,
} from '../src/shared/concept-overlay.js';

function drawio(body, attrs = 'data-lw-version="3" data-lw-origin="-2,14" data-lw-scale="10"') {
  return `<mxfile ${attrs}><diagram id="plan" name="概念图"><mxGraphModel><root>`
    + '<mxCell id="0" /><mxCell id="1" parent="0" value="1F" />'
    + '<mxCell id="L2" parent="0" value="2F" />'
    + body
    + '</root></mxGraphModel></diagram></mxfile>';
}

function cell(id, parent, value, x, y, width, height, extra = '') {
  return `<mxCell id="${id}" parent="${parent}" value="${value}" vertex="1" ${extra}>`
    + `<mxGeometry x="${x}" y="${y}" width="${width}" height="${height}" as="geometry" /></mxCell>`;
}

const AREA = cell('A1', '1', 'A1 入口庭院&lt;br&gt;30×20 m · 净高 8 m · teaching', 20, 40, 300, 200);
const COMPONENT = cell('B2', 'L2', '东侧城墙 A1&lt;br&gt;高10米', 120, 20, 80, 60,
  'style="rounded=0;lwFlow=N4;lwSeq=1;lwHeight=10;"');

test('解析：区域 / 组件按层归属，像素按 data-lw-origin / scale 换米', () => {
  const result = parseConceptOverlay(drawio(AREA + COMPONENT));
  assert.equal(result.ok, true);
  assert.deepEqual(result.origin, [-2, 14]);
  assert.equal(result.scale, 10);
  assert.equal(result.fallback, false);
  assert.deepEqual(result.layers.map((layer) => [layer.name, layer.floorNo]), [['1F', 1], ['2F', 2]]);

  const area = result.items.find((item) => item.id === 'A1');
  assert.equal(area.kind, 'area');
  assert.equal(area.floorNo, 1);
  assert.deepEqual([area.x0, area.x1, area.y0, area.y1], [0, 30, -10, 10]);
  assert.equal(area.label, 'A1 入口庭院');
  assert.equal(area.detail, '30×20 m · 净高 8 m · teaching');

  const component = result.items.find((item) => item.id === 'B2');
  assert.equal(component.kind, 'component');
  assert.equal(component.floorNo, 2);
  assert.deepEqual([component.x0, component.x1, component.y0, component.y1], [10, 18, 6, 12]);
  assert.equal(component.detail, '高10米');
});

test('严格按层：1F 只留 1F，2F 只留 2F，「全部」才都留', () => {
  const result = parseConceptOverlay(drawio(AREA + COMPONENT));
  assert.deepEqual(overlayForFloor(result.items, 1).map((item) => item.id), ['A1']);
  assert.deepEqual(overlayForFloor(result.items, 2).map((item) => item.id), ['B2']);
  assert.deepEqual(overlayForFloor(result.items, -1).map((item) => item.id), ['A1', 'B2']);
  assert.deepEqual(overlayForFloor(result.items, 3), []);
});

test('默认层（cell id 1、层名为空）按 1F 算，兼容 gen_plan 初稿', () => {
  const xml = '<mxfile data-lw-origin="0,10" data-lw-scale="10"><diagram><mxGraphModel><root>'
    + '<mxCell id="0" /><mxCell id="1" parent="0" />'
    + cell('A1', '1', 'A1 前庭', 10, 10, 100, 100)
    + '</root></mxGraphModel></diagram></mxfile>';
  const result = parseConceptOverlay(xml);
  assert.equal(result.ok, true);
  assert.equal(result.layers[0].name, '1F');
  assert.equal(result.layers[0].floorNo, 1);
  assert.equal(result.items[0].floorNo, 1);
  assert.equal(overlayForFloor(result.items, 1).length, 1);
});

test('缺 data-lw-origin：用区域范围兜底并标 fallback；完全没有就报错', () => {
  const xml = '<mxfile data-lw-scale="10"><diagram><mxGraphModel><root>'
    + '<mxCell id="0" /><mxCell id="1" parent="0" value="1F" />'
    + cell('A1', '1', 'A1', 20, 40, 300, 200)
    + '</root></mxGraphModel></diagram></mxfile>';
  const fallback = parseConceptOverlay(xml, { fallbackOrigin: [-2, 14] });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.fallback, true);
  assert.deepEqual([fallback.items[0].x0, fallback.items[0].x1], [0, 30]);
  const missing = parseConceptOverlay(xml);
  assert.equal(missing.ok, false);
  assert.match(missing.error, /data-lw-origin/);
});

test('压缩格式 / 不是 drawio：明确报错，不画半截', () => {
  const compressed = '<mxfile data-lw-origin="0,10"><diagram>7Z1Zb9tI...</diagram></mxfile>';
  const result = parseConceptOverlay(compressed);
  assert.equal(result.ok, false);
  assert.match(result.error, /压缩/);
  assert.equal(parseConceptOverlay('<html />').ok, false);
});

test('跳过：图例 / 背景 / 连线 / 场景窄标注；标记与手画块保留', () => {
  const body = [
    cell('A1', '1', 'A1 前庭', 20, 40, 300, 200),
    cell('lw-legend:kinds', '1', '图例', 12, 292, 360, 20),
    cell('lw-bg', '1', '', 0, 0, 100, 100),
    '<mxCell id="edge-1" edge="1" parent="1"><mxGeometry relative="1" as="geometry" /></mxCell>',
    cell('lw-scene:s1:label', '1', '窄块标注', 0, 0, 300, 26),
    `<mxCell id="M1" parent="1" value="" vertex="1"><mxGeometry x="27" y="127" width="26" height="26" as="geometry" /></mxCell>`,
    `<mxCell id="lw-group:g1" parent="1" value="" vertex="1"><mxGeometry x="0" y="0" width="200" height="100" as="geometry" /></mxCell>`,
  ].join('');
  const result = parseConceptOverlay(drawio(body));
  assert.deepEqual(result.items.map((item) => item.id), ['A1', 'M1', 'lw-group:g1']);
  assert.equal(result.items.find((item) => item.id === 'M1').kind, 'marker');
  assert.equal(result.items.find((item) => item.id === 'lw-group:g1').kind, 'other');
});

test('楼层来源：只认楼层条（选中 1F / 2F…；「全部」= 总览）', () => {
  assert.equal(overlayFloorFor(0), 1);
  assert.equal(overlayFloorFor(1), 2);
  assert.equal(overlayFloorFor(-1), -1);
  assert.equal(overlayFloorFor(undefined), -1);
  assert.equal(overlayFloorFor('2'), -1, '不是整数的楼层 index 当全部层');
});

test('摘要：命中块数 / 层数 / 是否缺层 / 是否未分层', () => {
  const result = parseConceptOverlay(drawio(AREA + COMPONENT));
  const summary = overlaySummary({
    items: result.items, layers: result.layers, levels: [{ z: 0 }, { z: 4 }], floor: 1,
  });
  assert.equal(summary.matched, 1);
  assert.equal(summary.total, 2);
  assert.equal(summary.layerCount, 2);
  assert.equal(summary.levelCount, 2);
  assert.equal(summary.hasFloor, true);
  assert.equal(summary.unlayered, false);
  const missing = overlaySummary({ items: result.items, layers: result.layers, levels: [], floor: 3 });
  assert.equal(missing.matched, 0);
  assert.equal(missing.hasFloor, false);
});

test('层名解析：1F / 2F 有楼层号，自定义层名没有', () => {
  assert.equal(floorOfLayerName('1F'), 1);
  assert.equal(floorOfLayerName('12f'), 12);
  assert.equal(floorOfLayerName('夹层'), null);
  assert.equal(floorOfLayerName(''), null);
});

// ---------- 实时 cells（编辑器内存）与磁盘解析：同一套口径 ----------

/** 测试用：drawio XML → cell 列表（文档顺序），模拟桥从编辑器模型里采出来的形状。 */
function cellsOf(xml) {
  const out = [];
  let current = null;
  const re = /<mxCell\b([^>]*)>|<mxGeometry\b([^>]*)>/g;
  let match;
  const attrsOf = (source) => {
    const attrs = {};
    const ar = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
    let a;
    while ((a = ar.exec(source))) attrs[a[1]] = a[2];
    return attrs;
  };
  while ((match = re.exec(xml))) {
    if (match[1] != null) {
      const attrs = attrsOf(match[1]);
      if (!attrs.id) { current = null; continue; }
      const cell = {
        id: attrs.id,
        parent: attrs.parent || '',
        value: attrs.value || '',
        style: attrs.style || '',
        vertex: attrs.vertex === '1',
        edge: attrs.edge === '1',
        visible: attrs.visible !== '0',
        geometry: null,
      };
      out.push(cell);
      current = cell;
    } else if (match[2] != null && current) {
      const geom = attrsOf(match[2]);
      current.geometry = {
        x: Number(geom.x || 0) || 0,
        y: Number(geom.y || 0) || 0,
        width: Number(geom.width || 0) || 0,
        height: Number(geom.height || 0) || 0,
      };
      current = null;
    }
  }
  return out;
}

const byId = (list) => list.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));

test('实时 cells 与磁盘解析：layers / items / bounds 完全一致（只有一套口径）', () => {
  const xml = drawio(AREA + COMPONENT);
  const disk = parseConceptOverlay(xml);
  const live = overlayFromCells(cellsOf(xml), { origin: [-2, 14], scale: 10 });
  assert.equal(live.ok, true);
  assert.equal(live.error, '');
  assert.deepEqual([live.origin, live.scale, live.fallback], [disk.origin, disk.scale, disk.fallback]);
  assert.deepEqual(byId(live.layers), byId(disk.layers));
  assert.deepEqual(byId(live.items), byId(disk.items));
  assert.deepEqual(live.bounds, disk.bounds);
  assert.equal(live.truncated, disk.truncated);
});

test('实时 cells：跳过规则 / kind 判定与磁盘解析一致；缺 origin 报同一条错', () => {
  const body = [
    cell('A1', '1', 'A1 前庭', 20, 40, 300, 200),
    cell('lw-legend:kinds', '1', '图例', 12, 292, 360, 20),
    cell('lw-scene:s1:label', '1', '窄块标注', 0, 0, 300, 26),
    cell('lw-scene:s1', '1', '场景 s1', 10, 10, 120, 90),
    '<mxCell id="A9" parent="1" value="隐藏块" vertex="1" visible="0">'
      + '<mxGeometry x="0" y="0" width="80" height="80" as="geometry" /></mxCell>',
    '<mxCell id="edge-1" edge="1" parent="1"><mxGeometry relative="1" as="geometry" /></mxCell>',
    cell('tiny', '1', '太窄', 0, 0, 4, 4),
    cell('lw-area:x', '1', 'lw-area 块', 40, 40, 100, 100),
  ].join('');
  const xml = drawio(body);
  const disk = parseConceptOverlay(xml);
  const live = overlayFromCells(cellsOf(xml), { origin: [-2, 14], scale: 10 });
  assert.deepEqual(byId(live.items).map((item) => [item.id, item.kind]),
    byId(disk.items).map((item) => [item.id, item.kind]));
  assert.deepEqual(live.items.map((item) => item.id), disk.items.map((item) => item.id));
  assert.equal(live.items.some((item) => item.id === 'A9'), false, 'cell 自己隐藏就跳过');

  const missing = overlayFromCells(cellsOf(xml), { origin: null, scale: 10 });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /data-lw-origin/);
  assert.deepEqual([missing.items, missing.layers, missing.bounds], [[], [], null]);
});

test('实时 cells：超过 2000 块只留前 2000（与磁盘 MAX_ITEMS 一致）', () => {
  const cells = [
    { id: '0', parent: '', vertex: false, edge: false, visible: true, geometry: null },
    { id: '1', parent: '0', value: '1F', vertex: false, edge: false, visible: true, geometry: null },
  ];
  for (let i = 0; i < 2005; i += 1) {
    cells.push({
      id: 'A' + i, parent: '1', value: '块 ' + i, style: '', vertex: true, edge: false, visible: true,
      geometry: { x: i, y: 0, width: 10, height: 10 },
    });
  }
  const out = overlayFromCells(cells, { origin: [0, 0], scale: 10 });
  assert.equal(out.items.length, 2000);
  assert.equal(out.truncated, true);
  assert.equal(out.items[0].id, 'A0');
});

// ---------- 实时 vs 磁盘：参考层数据来源判定（overlayData 用的纯函数） ----------

test('同口径判定：只改文字也算不同（未保存的文字改动不能判成已保存）', () => {
  const disk = parseConceptOverlay(drawio(AREA + COMPONENT));
  const snapshot = () => JSON.parse(JSON.stringify({ items: disk.items, layers: disk.layers }));
  const savedData = () => ({ items: disk.items, layers: disk.layers });
  // overlayData 的规则：一致 = 已保存；不一致 = 实时
  const source = (live) => (overlayContentEquals(live, savedData()) ? 'saved' : 'live');

  assert.equal(source(snapshot()), 'saved', '完全一致 → 已保存');

  const renamed = snapshot();
  renamed.items[0].label = '改过的名字';
  assert.equal(source(renamed), 'live', '只改 label 第一行 → 实时');

  const reDetail = snapshot();
  reDetail.items[0].detail = '高 99 米';
  assert.equal(source(reDetail), 'live', '只改 detail 第二行 → 实时');

  const renamedLayer = snapshot();
  renamedLayer.layers[1].name = '夹层';
  assert.equal(source(renamedLayer), 'live', '改图层名 → 实时');

  const moved = snapshot();
  moved.items[0].x0 += 0.5;
  assert.equal(source(moved), 'live', '几何变了 → 实时');

  const fewerLayers = snapshot();
  fewerLayers.layers = fewerLayers.layers.slice(0, 1);
  assert.equal(source(fewerLayers), 'live', '层数变了 → 实时');

  const retyped = snapshot();
  retyped.items[0].kind = 'other';
  assert.equal(source(retyped), 'live', 'kind 变了 → 实时');
});

test('同口径判定：按 id 对齐（顺序无关），坐标容差 1e-6', () => {
  const disk = parseConceptOverlay(drawio(AREA + COMPONENT));
  assert.equal(overlayContentEquals(
    { items: disk.items.slice().reverse(), layers: disk.layers.slice().reverse() },
    { items: disk.items, layers: disk.layers },
  ), true, '顺序不同不算改动');
  assert.equal(overlayContentEquals(
    { items: disk.items.map((item) => ({ ...item, x0: item.x0 + 1e-7 })), layers: disk.layers },
    { items: disk.items, layers: disk.layers },
  ), true, '1e-7 抖动在容差内');
  assert.equal(overlayContentEquals(
    { items: disk.items.map((item) => ({ ...item, x0: item.x0 + 1e-3 })), layers: disk.layers },
    { items: disk.items, layers: disk.layers },
  ), false, '1e-3 改动算不同');
});

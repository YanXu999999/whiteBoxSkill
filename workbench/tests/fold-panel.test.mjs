// 右栏折叠（TASK-038）：默认收起 / 默认展开 / 跨区块独立 / 键格式。全部是纯字符串断言。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import { sideHtml, FOLD_DEFAULT_COLLAPSED } from '../src/renderer/panels.js';
import { createRoom } from '../src/shared/leveltools.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const model = buildModel(doc);

const base = (over = {}) => ({
  model,
  doc,
  selection: null,
  stage: stageByNo(DEFAULT_STAGE),
  validation: { status: 'idle', at: '', message: '' },
  ...over,
});

const bodyId = (key) => 'fold-' + String(key).replace(/[^a-zA-Z0-9._-]+/g, '-');

/** 取所有折叠体：按 div 深度算到闭合处，顺带记下是否带 hidden。 */
function foldBodies(html) {
  const out = [];
  const re = /<div class="fold-body( hidden)?" id="(fold-[^"]+)">/g;
  let m;
  while ((m = re.exec(html))) {
    let depth = 0;
    let end = html.length;
    const tag = /<div\b|<\/div>/g;
    tag.lastIndex = m.index;
    let t;
    while ((t = tag.exec(html))) {
      if (t[0] === '</div>') {
        depth -= 1;
        if (depth === 0) { end = t.index + 6; break; }
      } else depth += 1;
    }
    out.push({ id: m[2], hidden: m[1] === ' hidden', text: html.slice(m.index, end) });
    re.lastIndex = end;
  }
  return out;
}

const bodyOf = (html, key) => foldBodies(html).find((item) => item.id === bodyId(key)) || null;
const headOf = (html, key) => {
  const at = html.indexOf('data-fold="' + key + '"');
  if (at < 0) return '';
  const from = html.lastIndexOf('<button', at);
  return html.slice(from, html.indexOf('</button>', at) + 9);
};

function roomCtx(over = {}) {
  const d = {
    meta: { levelId: 'P38', name: 'room', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
  const res = createRoom(d, { x0: 0, x1: 6, y0: 0, y1: 5 }, { area: null, z: 0, wallHeight: 3 });
  assert.equal(res.ok, true, res.reason);
  const m = buildModel(d);
  const shape = m.shapes.find((item) => item.tool === res.tool.id);
  return {
    model: m,
    doc: d,
    selection: { type: 'shape', id: shape.id },
    stage: stageByNo(DEFAULT_STAGE),
    validation: { status: 'idle', at: '', message: '' },
    ...over,
  };
}

test('折叠：默认清单里的固定区块一律收起（墙体 / 挂载状态）', () => {
  assert.deepEqual(FOLD_DEFAULT_COLLAPSED, ['tool.walls', 'host.status', 'overview.fields', 'marker.detail']);
  const html = sideHtml(roomCtx());
  for (const key of ['tool.walls']) {
    const body = bodyOf(html, key);
    assert.ok(body, key + ' 有折叠体');
    assert.equal(body.hidden, true, key + ' 默认收起');
    assert.match(headOf(html, key), /aria-expanded="false"/);
    assert.match(headOf(html, key), /data-action="fold-toggle"/);
  }
});

test('工具卡不再显示截图里的内容：墙体长提示 / 更多操作 / 说明 整块移除', () => {
  const html = sideHtml(roomCtx());
  assert.equal(html.includes('data-fold="tool.actions"'), false);
  assert.equal(html.includes('data-fold="tool.hint"'), false);
  for (const text of ['更多操作', '隐藏的墙不画、也不进 UE', '替换为栏杆（G）']) {
    assert.equal(html.includes(text), false, '不该再显示：' + text);
  }
  for (const action of ['duplicate', 'delete', 'mirror-x', 'mirror-y', 'mirror-copy-x', 'array-tools']) {
    assert.equal(html.includes('data-action="' + action + '"'), false, '工具卡不再重复放操作按钮：' + action);
  }
  assert.equal(html.includes('工具生成的编组不逐件拆散'), false, '不再显示说明文案');
});

test('折叠：未选中时关卡字段说明默认收起，概览本身照常显示', () => {
  const html = sideHtml(base());
  assert.equal(bodyOf(html, 'overview.fields').hidden, true);
  assert.match(html, /区域 4 · 构件 23 · 标记 7/);
  assert.match(html, /关卡 · 坐标口径/);
});

test('折叠：标记只读明细默认收起，类型 / 区域 / 名称仍在明面', () => {
  const html = sideHtml(base({ selection: { type: 'marker', id: 'M1' } }));
  assert.equal(bodyOf(html, 'marker.detail').hidden, true);
  const head = headOf(html, 'marker.detail');
  assert.match(head, /aria-expanded="false"/);
  assert.doesNotMatch(head, /出生点/);
  assert.match(html, /<dt>名称<\/dt><dd>出生点<\/dd>/);
});

test('折叠：显式展开后 hidden 消失、箭头朝下', () => {
  const html = sideHtml(roomCtx({ collapsedSections: ['+tool.walls'] }));
  const body = bodyOf(html, 'tool.walls');
  assert.equal(body.hidden, false);
  assert.match(headOf(html, 'tool.walls'), /aria-expanded="true"/);
  assert.match(headOf(html, 'tool.walls'), /▼/);
});

test('折叠：主参数（包围盒 / 位置 / 工具尺寸）永远不在收起的折叠体里', () => {
  const roomHtml = sideHtml(roomCtx());
  for (const body of foldBodies(roomHtml)) {
    assert.doesNotMatch(body.text, /data-action="set-aabb"/, body.id);
    assert.doesNotMatch(body.text, /data-action="set-tool-field"/, body.id);
  }
  const markerHtml = sideHtml(base({ selection: { type: 'marker', id: 'M1' } }));
  for (const body of foldBodies(markerHtml)) {
    assert.doesNotMatch(body.text, /data-action="set-pos"/, body.id);
  }
});

test('折叠：键格式合法（固定前缀，不带数字下标）', () => {
  const keys = new Set();
  const collect = (html) => {
    for (const m of html.matchAll(/data-fold="([^"]+)"/g)) keys.add(m[1]);
  };
  collect(sideHtml(roomCtx()));
  collect(sideHtml(base()));
  collect(sideHtml(base({ selection: { type: 'marker', id: 'M1' } })));
  collect(sideHtml(base({ sideTab: 'legend' })));
  assert.ok(keys.size >= 8, '至少覆盖工具卡 / 概览 / 标记 / 图例');
  for (const key of keys) {
    const ok = /^(tool|host|overview|marker|legend)\.[^.]+$/.test(key);
    assert.ok(ok, '非法折叠键：' + key);
    assert.doesNotMatch(key, /^\d+$|:\d+:/);
  }
});

test('折叠：图例各节可收起，构件颜色那节默认展开', () => {
  const html = sideHtml(base({ sideTab: 'legend' }));
  assert.equal(bodyOf(html, 'legend.shapes').hidden, false);
  assert.equal(bodyOf(html, 'legend.enemy').hidden, true);
  assert.match(headOf(html, 'legend.enemy'), /敌人六档/);
});

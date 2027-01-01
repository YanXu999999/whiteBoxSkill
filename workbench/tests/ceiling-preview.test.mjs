// 房间属性里的「显示天花板」（2026-12-23）：数据开关、面板入口、3D 预览几何。
// 预览只影响工作台 3D；birdseye.shapes / 构建包 / UE 的天花板生成口径不变。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { buildModel } from '../src/shared/model.js';
import {
  createRoom, createPolyRoom, createPlatform, materializeAll, setToolField, setRoomTiltAxis, findTool,
  showCeilingOf, setToolShowCeiling, ceilingPreviewShapes,
} from '../src/shared/leveltools.js';
import { sideHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PANELS_SRC = readFileSync(new URL('../src/renderer/panels.js', import.meta.url), 'utf8');
const MAIN_SRC = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const VIEW3D_SRC = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');

function blankDoc() {
  return {
    schema: 'level-whitebox/1',
    meta: { levelId: 'CP1', name: '天花板预览', version: 1 },
    metrics: {
      capsuleRadius: 42, capsuleHalfHeight: 96, walkSpeed: 600, jumpZ: 420,
      gravity: -1960, maxStep: 45, maxSlopeDeg: 44,
    },
    coordinates: { snapCm: 10 },
    areas: [{ id: 'A1', name: '房间区', kind: 'explore', aabb: [-10, 40, -10, 40, 0, 20] }],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
}

function makeDoc() {
  const doc = blankDoc();
  const area = doc.areas[0];
  const room = createRoom(doc, { x0: 0, x1: 6, y0: 0, y1: 5 }, { area, z: 0, wallHeight: 3, noDoor: true });
  assert.equal(room.ok, true, room.reason);
  const poly = createPolyRoom(doc, [[12, 0], [18, 0], [18, 6], [12, 6]], { area, z: 0, wallHeight: 4 });
  assert.equal(poly.ok, true, poly.reason);
  materializeAll(doc);
  return { doc, area, room: room.tool, poly: poly.tool };
}

const baseCtx = (doc, tool) => {
  const model = buildModel(doc);
  const shape = model.shapes.find((item) => item.tool === tool.id);
  return {
    model, doc,
    selection: { type: 'shape', id: shape.id },
    stage: stageByNo(DEFAULT_STAGE),
    validation: { status: 'idle', at: '', message: '' },
  };
};

test('数据：默认关不写字段；开写 showCeiling=true，关删字段；只有 room / polyroom 可用', () => {
  const { doc, room, poly } = makeDoc();
  assert.equal(showCeilingOf(room), false);
  assert.equal(Object.prototype.hasOwnProperty.call(room, 'showCeiling'), false, '关闭态不写字段');
  const on = setToolShowCeiling(doc, room.id, true);
  assert.equal(on.ok, true);
  assert.equal(on.show, true);
  assert.equal(findTool(doc, room.id).showCeiling, true);
  assert.equal(showCeilingOf(poly), false);
  assert.equal(setToolShowCeiling(doc, poly.id, true).show, true);
  const off = setToolShowCeiling(doc, room.id, false);
  assert.equal(off.ok, true);
  assert.equal(off.show, false);
  assert.equal(Object.prototype.hasOwnProperty.call(findTool(doc, room.id), 'showCeiling'), false, '关 = 删字段');
  assert.equal(setToolShowCeiling(doc, 'nope', true).ok, false, '工具不存在 → fail');
  const wall = { id: 'W1', type: 'wall' };
  assert.equal(showCeilingOf(wall), false, '其它类型写了也按关处理');
  assert.equal(showCeilingOf({ type: 'room', showCeiling: 'yes' }), false, '非 true 一律按关');
  const saved = JSON.parse(JSON.stringify(doc));
  assert.equal(findTool(saved, poly.id).showCeiling, true, '开着保存后重新载入仍在');
  const text = JSON.stringify(blankDoc());
  assert.equal(text.includes('showCeiling'), false, '从未打开时一个字节都不写');
});

test('面板：room / polyroom 的属性卡都有「显示天花板」checkbox；默认未勾、打开后勾上；其它工具没有', () => {
  assert.match(PANELS_SRC, /显示天花板/);
  assert.match(PANELS_SRC, /data-action="toggle-show-ceiling"/);
  const { doc, room, poly } = makeDoc();
  for (const tool of [room, poly]) {
    const html = sideHtml(baseCtx(doc, tool));
    assert.match(html, />显示天花板<\/label>/);
    assert.match(html, /type="checkbox" data-action="toggle-show-ceiling"/);
    assert.doesNotMatch(html, /data-action="toggle-show-ceiling" checked/);
    setToolShowCeiling(doc, tool.id, true);
    const onHtml = sideHtml(baseCtx(doc, tool));
    assert.match(onHtml, /data-action="toggle-show-ceiling" checked/);
    setToolShowCeiling(doc, tool.id, false);
  }
  const { doc: d2 } = makeDoc();
  const platform = createPlatform(d2, { x0: -8, x1: -3, y0: -8, y1: -3 }, { area: d2.areas[0], z: 0 });
  assert.equal(platform.ok, true);
  const other = { ...baseCtx(d2, platform.tool) };
  const html = sideHtml(other);
  assert.doesNotMatch(html, /显示天花板/, '其它工具类型没有这个选项');
});

test('接线：change 走 snapshot → setToolShowCeiling → commitEdit → renderAll；3D 只加预览不进 shapes', () => {
  const handler = MAIN_SRC.slice(MAIN_SRC.indexOf("if (action === 'toggle-show-ceiling')"), MAIN_SRC.indexOf("if (action === 'set-tool-field')"));
  assert.match(handler, /const tool = selectedTool\(\);/);
  assert.match(handler, /snapshot\(\);/);
  assert.match(handler, /setToolShowCeiling\(state\.doc, tool\.id, Boolean\(el\.checked\)\)/);
  assert.match(handler, /state\.history\.pop\(\)/);
  assert.match(handler, /commitEdit\(\);\s*renderAll\(\);/);
  assert.match(VIEW3D_SRC, /ceilingPreviewShapes\(model\)/);
  assert.match(VIEW3D_SRC, /function buildCeilingPreviews\(\)/);
  assert.match(VIEW3D_SRC, /buildCeilingPreviews\(\);/);
  assert.match(VIEW3D_SRC, /mesh\.userData\.ceilingPreview = true/);
});

test('预览几何：只为勾选的房间生成；不改 birdseye.shapes 和构建包输入', () => {
  const { doc, room, poly } = makeDoc();
  const beforeShapes = JSON.stringify(doc.birdseye.shapes);
  setToolShowCeiling(doc, room.id, true);
  materializeAll(doc);
  const model = buildModel(doc);
  const previews = ceilingPreviewShapes(model);
  assert.equal(previews.length, 1, '只给勾选的房间出预览');
  assert.equal(previews[0].id, `CEIL_${room.id}`);
  assert.equal(previews[0].kind, 'ceiling');
  assert.equal(previews[0].tool, room.id);
  assert.deepEqual(previews[0].aabb, [0, 6, 0, 5, 3, 3.2]);
  assert.equal(previews[0].obb, undefined, '未转动的矩形房间只出 AABB');
  assert.equal(model.shapes.some((shape) => shape.kind === 'ceiling'), false, '预览不进 model.shapes');
  assert.equal(JSON.stringify(doc.birdseye.shapes), beforeShapes, '物化不改 shapes');
  assert.equal(doc.birdseye.shapes.some((shape) => shape.kind === 'ceiling'), false, '不写进 level.json 的 shapes');
  setToolShowCeiling(doc, poly.id, true);
  const withPoly = ceilingPreviewShapes(buildModel(doc));
  assert.equal(withPoly.length, 2);
  assert.deepEqual(withPoly.find((p) => p.tool === poly.id).aabb, [12, 18, 0, 6, 4, 4.2]);
});

test('跨语言：勾选预览的 aabb / obb 与 build_package.ceiling_primitives 同口径（含旋转 / 倾斜 / 自定义房间）', () => {
  const { doc, room, poly } = makeDoc();
  const area = doc.areas[0];
  const rotated = createRoom(doc, { x0: 22, x1: 30, y0: 0, y1: 8 }, { area, z: 0, wallHeight: 3, noDoor: true });
  assert.equal(rotated.ok, true, rotated.reason);
  assert.equal(setToolField(doc, rotated.tool.id, 'yaw', 30).ok, true);
  const tilted = createRoom(doc, { x0: 22, x1: 28, y0: 12, y1: 18 }, { area, z: 0, wallHeight: 3, noDoor: true });
  assert.equal(tilted.ok, true, tilted.reason);
  assert.equal(setToolField(doc, tilted.tool.id, 'yaw', 20).ok, true);
  assert.equal(setRoomTiltAxis(doc, tilted.tool.id, 'pitch', 20).ok, true);
  assert.equal(setRoomTiltAxis(doc, tilted.tool.id, 'roll', 15).ok, true);
  for (const tool of [room, poly, rotated.tool, tilted.tool]) {
    assert.equal(setToolShowCeiling(doc, tool.id, true).ok, true);
  }
  materializeAll(doc);
  const ours = ceilingPreviewShapes(buildModel(doc));
  const script = [
    'import json, sys',
    'sys.path.insert(0, "scripts")',
    'import build_package as bp',
    'doc = json.loads(sys.stdin.read())',
    'print(json.dumps(bp.ceiling_primitives(doc), ensure_ascii=False))',
  ].join('\n');
  const py = JSON.parse(execFileSync('python', ['-c', script], {
    cwd: REPO_ROOT, input: JSON.stringify(doc), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  }));
  assert.equal(ours.length, py.length);
  const near = (a, b, label) => assert.ok(Math.abs(Number(a) - Number(b)) <= 0.002, `${label}: ${a} vs ${b}`);
  for (const expected of py) {
    const got = ours.find((item) => item.tool === expected.roomTool);
    assert.ok(got, `缺少 ${expected.roomTool} 的预览`);
    expected.aabb.forEach((v, i) => near(got.aabb[i], v, `${expected.roomTool} aabb[${i}]`));
    assert.equal(Boolean(got.obb), Boolean(expected.obb), `${expected.roomTool} obb 有无一致`);
    if (expected.obb) {
      expected.obb.center.forEach((v, i) => near(got.obb.center[i], v, `${expected.roomTool} obb.center[${i}]`));
      expected.obb.size.forEach((v, i) => near(got.obb.size[i], v, `${expected.roomTool} obb.size[${i}]`));
      near(got.obb.yaw, expected.obb.yaw, `${expected.roomTool} obb.yaw`);
      near(got.obb.pitch, expected.obb.pitch, `${expected.roomTool} obb.pitch`);
      near(Number(got.obb.roll || 0), Number(expected.obb.roll || 0), `${expected.roomTool} obb.roll`);
    }
  }
});

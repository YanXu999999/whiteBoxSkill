// TASK-053（批 5）：演出 / 镜头 / 音频 —— 注册表 / 字段控件 / 几何口径 / 跨语言。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

import {
  CUTSCENE_KIND, CAMERA_KIND, AUDIO_KIND,
  BATCH5_KINDS, attrSpecsOf, batch5Spec, classOfKind, styleOf, collideOf,
} from '../src/shared/registry.js';
import { MARKER_KINDS, MARKER_STYLE } from '../src/shared/model.js';
import {
  markerFieldsOf, setMarkerAttrField, markerAttrFieldValue, markerAttrFieldSpec,
} from '../src/shared/markers.js';
import { cameraRay, audioRing, cutsceneInfo, AUDIO_TYPE_COLOR } from '../src/shared/batch5-geo.js';
import { batch5Summary } from '../src/shared/content-summary.js';

const repoRoot = new URL('../..', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const d01 = () => JSON.parse(readFileSync(new URL('D01_Level.json', FIXTURES), 'utf8'));
const find = (doc, id) => doc.birdseye.markers.find((m) => m.id === id);
const round = (n) => Math.round(n * 1e6) / 1e6;

test('注册表：批 5 保留三类各一行（kind 表 / 颜色 / 形状 / 不挡路）', () => {
  const expect = { cutscene: CUTSCENE_KIND, camera: CAMERA_KIND, audio: AUDIO_KIND };
  for (const [kind, cls] of Object.entries(expect)) {
    assert.equal(classOfKind(kind), cls, kind);
    assert.ok(MARKER_KINDS.includes(kind), kind + ' 在工作台 kind 表里');
    assert.equal(typeof MARKER_STYLE[kind].color, 'string', kind + ' 有颜色');
    assert.equal(collideOf(cls), false, kind + ' 占位不挡路');
    assert.ok(['cylinder', 'cone', 'box'].includes(styleOf(cls).shape), kind + ' 只用现成体块');
  }
  assert.deepEqual([...BATCH5_KINDS], ['cutscene', 'camera', 'audio']);
  for (const removed of ['stealth', 'sightblock', 'fog']) {
    assert.equal(MARKER_KINDS.includes(removed), false, removed + ' 已移除');
    assert.equal(attrSpecsOf(removed) && Object.keys(attrSpecsOf(removed)).length, 0);
  }
});

test('跨语言：批 5 字段规格与 Python 现算逐项一致', () => {
  const dump = execFileSync('python', [
    '-c',
    'import json,sys; sys.path.insert(0,"scripts"); import content_registry as r; print(json.dumps(r.batch5_spec(), ensure_ascii=False))',
  ], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  assert.deepEqual(batch5Spec(), JSON.parse(dump), '改了一边没改另一边 → 这里红');
});

test('字段表：保留三类全部走 attrs，专用控件（不许手填键值）', () => {
  // 2026-12-23：镜头删俯仰 / 臂长 / 净空；新增可控制与镜头需求；镜头 / 演出的内容描述统一走 marker.note。
  assert.deepEqual(markerFieldsOf('cutscene').map((f) => f.attr), ['duration', 'skippable']);
  assert.deepEqual(markerFieldsOf('camera').map((f) => f.attr), ['cam_facing', 'cam_control', 'cam_need']);
  assert.deepEqual(markerFieldsOf('audio').map((f) => f.attr), ['atype', 'radius', 'memo']);
  for (const kind of BATCH5_KINDS) {
    const keys = markerFieldsOf(kind).map((f) => f.attr);
    for (const banned of ['facing', 'note', 'size', 'box']) {
      assert.equal(keys.includes(banned), false, kind + ' 不许用 attrs.' + banned);
    }
    for (const key of keys) assert.equal(key, key.toLowerCase(), kind + '.' + key + ' 必须小写');
  }
  assert.equal(markerAttrFieldSpec('cutscene', 'skippable').kind, 'boolean');
  assert.equal(markerAttrFieldSpec('cutscene', 'duration').kind, 'number');
});

test('专用控件写入：范围外的数字被拒，合法值原样进 attrs', () => {
  const doc = { schema: 'level-whitebox/1', birdseye: { shapes: [], markers: [
    { id: 'M1', kind: 'camera', pos: [0, 0, 0] }, { id: 'M2', kind: 'audio', pos: [0, 0, 0] },
    { id: 'M3', kind: 'cutscene', pos: [0, 0, 0] },
  ] } };
  assert.equal(setMarkerAttrField(doc, 'M1', 'cam_control', '随便').ok, false, '只认可控制 / 不可控制');
  assert.equal(setMarkerAttrField(doc, 'M1', 'cam_control', 'free').ok, true);
  assert.equal(markerAttrFieldValue(doc.birdseye.markers[0], 'cam_control'), 'free');
  assert.equal(setMarkerAttrField(doc, 'M1', 'arm', 300).ok, false, '臂长字段已删');
  assert.equal(setMarkerAttrField(doc, 'M1', 'cam_need', '看见断桥').ok, true);
  assert.equal(markerAttrFieldValue(doc.birdseye.markers[0], 'cam_need'), '看见断桥');
  assert.equal(setMarkerAttrField(doc, 'M2', 'atype', 'music').ok, true);
  assert.equal(markerAttrFieldValue(doc.birdseye.markers[1], 'atype'), 'music');
  assert.equal(setMarkerAttrField(doc, 'M3', 'skippable', false).ok, true);
  assert.equal(markerAttrFieldValue(doc.birdseye.markers[2], 'skippable'), false);
});

test('镜头 / 音频的中性数据', () => {
  const cam = cameraRay({ kind: 'camera', pos: [0, 0, 4], attrs: { cam_facing: 90 } });
  assert.equal(Object.hasOwn(cam, 'armM'), false, '不再读臂长');
  assert.equal(Object.hasOwn(cam, 'clearanceM'), false, '不再读净空');
  assert.deepEqual([round(cam.tip[0]), round(cam.tip[1])], [0, 3], '朝向仍沿 90° 走固定 3 米示意线');
  const audio = audioRing({ kind: 'audio', pos: [0, 0, 0], attrs: { atype: 'music', radius: 800 } });
  assert.equal(round(audio.r), 8);
  assert.equal(audio.color, AUDIO_TYPE_COLOR.music);
  assert.equal(audioRing({ kind: 'audio', pos: [0, 0, 0], attrs: { atype: 'ambient', radius: 0 } }).global, true);
});

test('演出：时长 / 可跳过读 attrs，不再带节拍条目', () => {
  const doc = d01();
  const marker = find(doc, 'M303');
  const info = cutsceneInfo(marker);
  assert.equal(info.duration, 30);
  assert.equal(info.skippable, true);
  assert.deepEqual(Object.keys(info).sort(), ['cx', 'cy', 'duration', 'memo', 'skippable', 'z']);
});

test('D01 夹具：保留三类齐全，摘要读得出「演多久 / 能不能跳」', () => {
  const summary = batch5Summary(d01());
  assert.deepEqual(summary.rows.map((r) => r.kind).sort(), ['audio', 'camera', 'cutscene']);
  assert.equal(summary.cutscenes.length, 1);
  const show = summary.cutscenes[0];
  assert.equal(show.id, 'M303');
  assert.equal(show.duration, 30);
  assert.equal(show.skippable, true);
  assert.deepEqual(summary.warnings, []);
});

test('2D / 3D 用同一套换算：镜头与音频都从 batch5-geo 取几何', () => {
  for (const src of [VIEW2D, VIEW3D]) {
    assert.ok(src.includes("from '../shared/batch5-geo.js'"), '两边都从批 5 几何模块取数');
    assert.ok(src.includes('cameraRay(marker)'));
    assert.ok(src.includes('audioRing(marker)'));
    assert.equal(src.includes('stealthSector(marker)'), false, '潜行视野已移除');
  }
  assert.ok(VIEW2D.includes('s2-cutscene'));
  assert.ok(VIEW3D.includes("marker.kind === 'cutscene'"));
});

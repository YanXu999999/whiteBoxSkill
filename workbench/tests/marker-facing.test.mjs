// 四类标记的朝向箭头：0 = +X、逆时针为正；出生点 / 存档点 / 敌人投放点读顶层 facing，
// NPC 读 attrs.npc_facing。2D / 3D 都要画箭头，右栏朝向可改。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  FACING_MARKER_KINDS, ROTATABLE_MARKER_KINDS, hasFacingArrow, hasMarkerRotateRing,
  normalizeFacingDeg, markerFacingOf, facingVector, markerRotationField, markerRotationOf,
  setMarkerRotation,
} from '../src/shared/marker-facing.js';
import { MARKER_KINDS } from '../src/shared/model.js';
import {
  createMarkerAt, setMarkerField, markerFieldSpec, markerFieldsOf,
} from '../src/shared/markers.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const CSS = read('../src/renderer/style.css');

test('朝向箭头给出生点 / 存档点 / 复活点 / 敌人投放点 / NPC 五类', () => {
  assert.deepEqual([...FACING_MARKER_KINDS], ['spawn', 'checkpoint', 'respawn', 'encounter', 'npc']);
  assert.deepEqual([...ROTATABLE_MARKER_KINDS], ['spawn', 'checkpoint', 'respawn', 'encounter', 'npc', 'camera']);
  for (const kind of MARKER_KINDS) {
    assert.equal(hasFacingArrow(kind), FACING_MARKER_KINDS.includes(kind), kind);
    assert.equal(hasMarkerRotateRing(kind), ROTATABLE_MARKER_KINDS.includes(kind), kind);
  }
});

test('0° = +X；90° = +Y；负角和超 360° 归一；没填 / 坏值按 0°', () => {
  assert.deepEqual(facingVector(0), [1, 0]);
  const up = facingVector(90);
  assert.ok(Math.abs(up[0]) < 1e-9 && Math.abs(up[1] - 1) < 1e-9);
  assert.equal(normalizeFacingDeg(-90), 270);
  assert.equal(normalizeFacingDeg(450), 90);
  assert.equal(normalizeFacingDeg('东'), null);
  for (const kind of ['spawn', 'checkpoint', 'respawn', 'encounter']) {
    assert.equal(markerFacingOf({ kind }), 0, kind + ' 没填朝向也带 +X 箭头');
    assert.equal(markerFacingOf({ kind, facing: -90 }), 270, kind);
    assert.equal(markerFacingOf({ kind, facing: 180 }), 180, kind);
    assert.equal(markerFacingOf({ kind, facing: 'bad' }), 0, kind + ' 坏值仍落回 +X');
  }
  assert.equal(markerFacingOf({ kind: 'npc', attrs: { npc_facing: 45 } }), 45);
  assert.equal(markerFacingOf({ kind: 'npc' }), 0, 'NPC 没填朝向也带 +X 箭头');
  assert.equal(markerFacingOf({ kind: 'collect', facing: 90 }), null);
  assert.equal(markerFacingOf({ kind: 'camera', attrs: { cam_facing: 90 } }), null, '镜头有自己的朝向射线，不叠朝向箭头');
  assert.equal(markerFacingOf(null), null);
});

test('出生点 / 存档点 / 复活点 / 敌人投放点：右栏有「朝向（度）」并可写回；NPC 保持 attrs.npc_facing', () => {
  const doc = { schema: 'level-whitebox/1', areas: [], birdseye: { shapes: [], markers: [] } };
  for (const kind of ['spawn', 'checkpoint', 'respawn', 'encounter']) {
    const fields = markerFieldsOf(kind);
    const facing = fields.find((field) => field.key === 'facing');
    assert.ok(facing, kind + ' 有朝向字段');
    assert.equal(facing.attr, undefined, kind + ' 的 facing 是顶层平铺字段');
    assert.match(facing.label, /朝向/);
    const { id } = createMarkerAt(doc, { kind, x: 1, y: 2, z: 0 });
    assert.equal(setMarkerField(doc, id, 'facing', '270').ok, true);
    const marker = doc.birdseye.markers.find((item) => item.id === id);
    assert.equal(marker.facing, 270);
    assert.equal(setMarkerField(doc, id, 'facing', '').ok, true);
    assert.equal('facing' in marker, false, kind + ' 清空 = 删字段');
  }
  const npc = markerFieldsOf('npc').find((field) => field.attr === 'npc_facing');
  assert.ok(npc);
  assert.equal(markerFieldSpec('npc', 'facing'), null, 'NPC 不写顶层 facing');
});

test('旋转角度：六类可旋转，按各自字段读写；0° = +X，负角 / 超 360° 归一', () => {
  const cases = [
    ['spawn', {}, 'facing'], ['checkpoint', {}, 'facing'], ['respawn', {}, 'facing'],
    ['encounter', {}, 'facing'], ['npc', { attrs: {} }, 'attrs.npc_facing'],
    ['camera', { attrs: {} }, 'attrs.cam_facing'],
  ];
  for (const [kind, base, path] of cases) {
    const marker = { kind, ...base };
    assert.equal(markerRotationOf(marker), 0, kind + ' 没填按 0°');
    assert.ok(markerRotationField(kind), kind + ' 有旋转字段');
    assert.equal(setMarkerRotation(marker, -90), 270, kind);
    const value = path.startsWith('attrs.') ? marker.attrs[path.slice(6)] : marker[path];
    assert.equal(value, 270, kind + ' 写回 ' + path);
    assert.equal(markerRotationOf(marker), 270, kind);
    assert.equal(setMarkerRotation(marker, 725.556), 5.56, kind + ' 归一 + 两位小数');
  }
  for (const kind of ['collect', 'label', 'challenge', 'quest', 'cutscene', 'audio']) {
    assert.equal(hasMarkerRotateRing(kind), false, kind);
    assert.equal(markerRotationOf({ kind }), null, kind);
    assert.equal(setMarkerRotation({ kind }, 90), null, kind);
  }
  assert.equal(markerRotationOf(null), null);
});

test('2D：五类标记在 paintMarkers 画实心箭头；0° 随轴模式换算，选中加粗', () => {
  assert.match(VIEW2D, /markerFacingOf, facingVector, hasMarkerRotateRing, markerRotationOf/);
  assert.match(VIEW2D, /const facing = markerFacingOf\(marker\);/);
  // 箭头起点随新图标半径和画布缩放走：从底牌 / 描边外侧 6px（同倍缩放）起，不压住轮廓。
  assert.match(VIEW2D, /const arrowStart = r \+ 6 \* view\.zoom;/);
  assert.match(VIEW2D, /facingArrowMarkup\(s\[0\], s\[1\], facing, style\.color, arrowStart, active, view\.zoom\)/);
  assert.match(VIEW2D, /function facingArrowMarkup\(cx, cy, facing, color, startPx, active, zoomScale = 1\)/);
  assert.match(VIEW2D, /planProject\(axisModeId, \[dx, dy\]\)/, '0° = 设计 +X，UE / Unity 轴模式都指对');
  assert.match(VIEW2D, /<polygon points="' \+ f\(tipX\)/, '有实心箭头尖，不只是虚线');
  assert.doesNotMatch(VIEW2D, /phAttrs\.npc_facing/, '占位体积不再单独画旧箭头');
  assert.doesNotMatch(VIEW2D, /Math\.cos\(rad\) \* len/, '旧的像素朝向箭头已移除');
});

test('3D：四类标记统一加贴地实心箭头；只显示不参与点选', () => {
  assert.match(VIEW3D, /import \{ markerFacingOf, facingVector \} from '\.\.\/shared\/marker-facing\.js'/);
  assert.match(VIEW3D, /function addFacingArrow\(marker, color, opacity, length\)/);
  assert.match(VIEW3D, /addFacingArrow\(marker, style\.color, dim \? 0\.35 : 0\.95, Math\.max\(1\.25, span \/ 2 \+ 1\.05\)\)/);
  const from = VIEW3D.indexOf('function addFacingArrow(');
  const to = VIEW3D.indexOf('function samplePath(', from);
  assert.ok(from > 0 && to > from, '能取到 addFacingArrow 实现');
  const body = VIEW3D.slice(from, to);
  assert.match(body, /mesh\.raycast = \(\) => \{\};/, '箭头不可拾取');
  assert.match(body, /depthTest: false/, '贴地也压得住地板');
  assert.doesNotMatch(body, /meshes\.push/, '箭头不进拾取列表');
  assert.match(body, /markerFacingOf\(marker\)/, '四类统一取朝向');
  assert.match(body, /\[pt\(neck, -headHalf\), pt\(neck, headHalf\), pt\(L, 0\)\]/, '箭头尖指向 +朝向');
  assert.doesNotMatch(VIEW3D, /phAttrs\.npc_facing/, '旧 NPC 线箭头已移除');
});

test('2D 选中可旋转内容：图标外画带双箭头的旋转圈 + 当前角度握点，拖动走既有旋转通道', () => {
  assert.match(VIEW2D, /function markerRotateRingMarkup\(cx, cy, r, color, markerId, angleDeg\)/);
  assert.match(VIEW2D, /function paintMarkers\(sel, setKeys\)[\s\S]*?hasMarkerRotateRing\(marker\.kind\)/);
  assert.match(VIEW2D, /markerRotateRingMarkup\(s\[0\], s\[1\], r, ink\('accent'\) \|\| style\.color, marker\.id, markerRotationOf\(marker\) \|\| 0\)/);
  assert.match(VIEW2D, /class="s2-marker-rotate-ring"/, '有圈');
  assert.match(VIEW2D, /class="s2-marker-rotate-grip"/, '有随朝向转的握点');
  assert.match(VIEW2D, /data-rotate="1" data-ref="marker:' \+ esc\(markerId\)/, '透明粗环接住拖动、带 marker ref');
  assert.match(VIEW2D, /pointer-events="stroke"/);
  assert.match(VIEW2D, /for \(const deg of \[60, 240\]\)/, '圈上两个箭头，提示能旋转');
  assert.match(VIEW2D, /const rotateZone = event\.target\.closest \? event\.target\.closest\('\[data-rotate\]'\) : null;/);
  assert.match(MAIN, /onRotateStart: \(ref\) => beginRotation\(ref\)/, '旋转开始把点击的 ref 传进去');
  const begin = MAIN.slice(MAIN.indexOf('function beginRotation(ref)'), MAIN.indexOf('/** 把没有工具的裸构件绕同一个中心转成 obb'));
  assert.match(begin, /if \(ref && ref\.type === 'marker'\)/);
  assert.match(begin, /rotationEdit = \{ markerId: marker\.id, markerBase: base, pivot: \[pos\[0\], pos\[1\]\] \}/);
  assert.match(MAIN, /setMarkerRotation\(marker, rotationEdit\.markerBase \+ deg\)/, '拖动写回该标记的朝向字段');
  assert.match(MAIN, /rotationEdit\.markerId/);
  assert.match(CSS, /\.s2-marker-rotate-hit \{ cursor: grab; \}/);
});

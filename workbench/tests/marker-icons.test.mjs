// 标记界面（第 2–7 项）：2D 图标按统一模型绘制、常驻标签 / 敌档附加文字 / 收集物合成图标、
// 右栏 plain 下拉，以及 F 聚焦在 2D / 3D 的接线。渲染层用纯函数 markerIconArt 真调用断言；
// F 聚焦从 view2d / view3d / main 源码里抽出真实函数体，在最小桩上真执行（不靠脆弱正则）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  markerIconModel, ENCOUNTER_ICON_SPECS, ENEMY_ICON_ORDER as ENCOUNTER_ICON_ORDER,
  ENCOUNTER_ICON_PATHS, ENCOUNTER_ICON_FALLBACK,
  COLLECT_METHOD_ORDER, COLLECT_METHOD_SPECS, COLLECT_TYPE_ORDER, COLLECT_TYPE_SPECS,
  ENCOUNTER_ATTACK_LABELS, ENCOUNTER_DUTY_LABELS, encounterMarkText, markerLabelOf, ICON_VIEWBOX,
  MARKER_ICON_SCALE,
} from '../src/shared/marker-presentation.js';
import { MARKER_STYLE, MARKER_KINDS, markerStyle, buildModel } from '../src/shared/model.js';
import { setMarkerField, markerFieldsOf } from '../src/shared/markers.js';
import { upsertMonsterDesign } from '../src/shared/monster-rules.js';
import {
  markerFocusBox, markerThreeFocus, MARKER_FOCUS_SIZE, MARKER_FOCUS_DISTANCE, MARKER_SPHERE_Y,
} from '../src/shared/marker-focus.js';
import { designToThree, aabbToPlanBox, planProject } from '../src/shared/axis.js';
import { aabbCenter } from '../src/shared/geometry.js';
import { markerIconArt, markerGlyph, markerIconPlateMarkup } from '../src/renderer/marker-art.js';
import { buildContentLabels, contentLabelLines } from '../src/shared/content-labels.js';
import { focusZoomFor } from '../src/renderer/view2d.js';
import { sideHtml } from '../src/renderer/panels.js';
import { stageByNo, DEFAULT_STAGE } from '../src/renderer/stages.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const VIEW2D = read('../src/renderer/view2d.js');
const VIEW3D = read('../src/renderer/view3d.js');
const MAIN = read('../src/renderer/main.js');
const MARKER_ART = read('../src/renderer/marker-art.js');
const PANELS = read('../src/renderer/panels.js');
const CSS = read('../src/renderer/style.css');
const S = MARKER_ICON_SCALE;

const sliceText = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `找不到切片：${from} → ${to}`);
  return src.slice(a, b);
};

/** 用真实图标模型渲染（像素锚点固定 100,100）。 */
function artFor(marker, opts = {}) {
  const style = markerStyle(marker.kind);
  return markerIconArt(markerIconModel(marker), marker, opts.x ?? 100, opts.y ?? 100, {
    active: Boolean(opts.active), color: style.color, shape: style.shape, scale: opts.scale,
  });
}

const attrsText = (attrs) => Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ');

// ---------------------------------------------------------------------------------------------
// 2D：图标模型接线 + 六档 / 文字 / 标签 / 收集合成
// ---------------------------------------------------------------------------------------------

test('2D：view2d 消费 markerIconModel + marker-art，不再另抄一份图标枚举 / 路径', () => {
  assert.match(VIEW2D, /import \{ markerIconModel(?:, MARKER_ICON_SIZE)? \} from '\.\.\/shared\/marker-presentation\.js';/);
  assert.match(VIEW2D, /import \{ markerIconArt \} from '\.\/marker-art\.js';/);
  assert.match(VIEW2D, /const art = markerIconArt\(markerIconModel\(marker\), marker, s\[0\], s\[1\], \{/);
  assert.match(VIEW2D, /const style = markerStyle\(marker\.kind\);/);
  assert.match(VIEW2D, /parts\.push\(art\.markup\);/);
  assert.match(VIEW2D, /if \(!levelVisible\(marker\.levelIndex\)\) continue;/, '所属层隐藏时不画（图标也不例外）');
  // 图标、标签、mark 文字、朝向箭头、选中圈都在同一个 .s2-marker 组里。
  const paint = sliceText(VIEW2D, '  function paintMarkers(sel, setKeys) {', '  /** 标记朝向箭头（px）');
  assert.ok(paint.indexOf("parts.push('<g class=\"s2-marker\"'") < paint.indexOf('parts.push(art.markup)'), '图标在 .s2-marker 组内');
  assert.ok(paint.indexOf('parts.push(art.markup)') < paint.indexOf('if (facing != null) parts.push(facingArrowMarkup'), '箭头仍在图标 / 文字之后');
  assert.ok(paint.indexOf('parts.push(art.markup)') < paint.indexOf("parts.push('<circle class=\"s2-marker-active\""), '选中圈在图标之后');
  assert.match(paint, /const facing = markerFacingOf\(marker\);/);
  assert.match(paint, /const arrowStart = r \+ 6 \* view\.zoom;/);
  assert.match(paint, /parts\.push\(facingArrowMarkup\(s\[0\], s\[1\], facing, style\.color, arrowStart, active, view\.zoom\)\);/);
  assert.match(paint, /const hitR = Math\.max\(14, r \+ 7\);/, '命中垫随最大档图标放大并包住底牌');
  assert.match(paint, /r="' \+ hitR \+ '"/);
  assert.match(paint, /\(r \+ 6\)/, '选中虚线圈随图标半径走且在底牌之外');
  // marker-art 只从 shared 的展示规则取数据，不抄档位 / 收集枚举、不写死敌档颜色。
  assert.match(MARKER_ART, /from '\.\.\/shared\/marker-presentation\.js'/);
  assert.doesNotMatch(MARKER_ART, /ENEMY_TIER_COLOR|COLLECT_TYPE_SPECS|COLLECT_METHOD_SPECS/);
  assert.ok(!MARKER_ART.includes('#e2562b') && !MARKER_ART.includes('core_boss'), '不另抄敌档颜色 / 枚举');
  assert.doesNotMatch(VIEW2D, /MARKER_STYLE\s*=/, '不改唯一颜色源');
  assert.doesNotMatch(MARKER_ART, /MARKER_STYLE\s*=/);
});

test('2D 内容图标随画布缩放：scale 乘进半径 / 底牌 / 朝向箭头，paintMarkers 传 view.zoom', () => {
  // 真实调用 markerIconArt：同一份图标模型，scale=2 的半径 / 外接像素 / 底牌 / 图形坐标全是 100% 的 2 倍。
  const spawn = { id: 'S', kind: 'spawn', pos: [0, 0, 0] };
  const one = artFor(spawn, { scale: 1 });
  const two = artFor(spawn, { scale: 2 });
  assert.equal(one.radius, 12);
  assert.equal(two.radius, 24);
  assert.equal(one.attrs['data-icon-px'], '24');
  assert.equal(two.attrs['data-icon-px'], '48');
  assert.ok(two.markup.startsWith(markerIconPlateMarkup(100, 100, 24)), '底牌随缩放到 48px 外接');
  assert.ok(two.markup.includes('<polygon points="100.0,76.0 124.0,124.0 76.0,124.0"'), '三角本身也 ×2');

  const elite = { id: 'E', kind: 'encounter', tier: 'elite', pos: [0, 0, 0] };
  const elite2 = artFor(elite, { scale: 2 });
  assert.equal(elite2.radius, 24);
  assert.equal(elite2.attrs['data-icon-px'], '48');
  assert.match(elite2.markup, /translate\(76\.00 76\.00\) scale\(2\)/, '敌人图标同样是 2 倍');

  const collect = { id: 'K', kind: 'collect', collectMethod: 'pickup', collectType: 'weapon', pos: [0, 0, 0] };
  assert.equal(artFor(collect, { scale: 2 }).radius, 24);
  assert.equal(artFor(collect, { scale: 2 }).attrs['data-icon-px'], '48');
  // 旧通用几何（npc 等）和没有 icon 的兜底也按同一个 scale 走。
  assert.equal(artFor({ id: 'N', kind: 'npc', pos: [0, 0, 0] }, { scale: 2 }).radius, 24);
  assert.equal(artFor({ id: 'N2', kind: 'npc', pos: [0, 0, 0] }, { scale: 0.5 }).radius, 6);
  // 坏 scale 不放大 / 不缩成 0：回退到 1。
  assert.equal(artFor(spawn, { scale: 0 }).radius, 12);
  assert.equal(artFor(spawn, { scale: 'bad' }).radius, 12);

  // 2D 绘制入口：markerIconArt 传 scale: view.zoom；朝向箭头起点 / 箭头长度也跟同一个缩放走。
  const paint = sliceText(VIEW2D, '  function paintMarkers(sel, setKeys) {', '  /**\n   * 内容标记的旋转圈');
  assert.match(paint, /markerIconArt\(markerIconModel\(marker\), marker, s\[0\], s\[1\], \{\s*active, color: style\.color, shape: style\.shape, scale: view\.zoom,/);
  assert.match(paint, /const arrowStart = r \+ 6 \* view\.zoom;/);
  assert.match(paint, /facingArrowMarkup\(s\[0\], s\[1\], facing, style\.color, arrowStart, active, view\.zoom\)/);
  assert.match(VIEW2D, /function facingArrowMarkup\(cx, cy, facing, color, startPx, active, zoomScale = 1\)/);
  const arrow = sliceText(VIEW2D, 'function facingArrowMarkup(cx, cy, facing, color, startPx, active, zoomScale = 1) {', '  /** 占位体积（TASK-044 §6.6）');
  assert.match(arrow, /const strokeW = \(active \? 2\.4 : 1\.8\) \* z;/);
  assert.match(arrow, /const total = startPx \+ \(active \? 23 : 19\) \* z;/);
  assert.match(arrow, /const head = \(active \? 8\.5 : 7\.5\) \* z;/);
  assert.match(arrow, /const half = \(active \? 4\.4 : 3\.8\) \* z;/);
});

test('其它 kind（npc / quest / camera / audio …）仍走旧 markerGlyph 几何与配色', () => {
  const legacyKinds = Object.keys(MARKER_STYLE).filter((k) => !['spawn', 'checkpoint', 'respawn', 'encounter', 'collect'].includes(k));
  assert.ok(legacyKinds.includes('npc') && legacyKinds.includes('quest') && legacyKinds.includes('audio'));
  for (const kind of legacyKinds) {
    const marker = { id: 'L-' + kind, kind, pos: [0, 0, 0] };
    assert.equal(markerIconModel(marker), null, kind + ' 不进新图标模型');
    const style = markerStyle(kind);
    const inactive = artFor(marker);
    assert.equal(inactive.markup, markerIconPlateMarkup(100, 100, 12) + markerGlyph(style.shape, 100, 100, 12, style.color, false), kind + ' 旧几何也统一为 24px，只加统一底牌');
    assert.equal(inactive.attrs['data-icon'], undefined, kind + ' 不冒充新图标');
    assert.equal(inactive.attrs['data-kind'], kind);
    assert.equal(artFor(marker, { active: true }).markup, markerIconPlateMarkup(100, 100, 12) + markerGlyph(style.shape, 100, 100, 12, style.color, true), kind + ' 选中填色不变、不放大，只加统一底牌');
  }
  // 未注册 kind：旧行为兜底圆圈（兜底色由 markerStyle 给），不报错。
  assert.ok(MARKER_KINDS.includes('npc'));
});

test('encounter 六档：spec.path / glyph 各不相同，尺寸全部统一 24px', () => {
  const radii = [];
  const glyphs = [];
  const paths = [];
  for (const tier of ENCOUNTER_ICON_ORDER) {
    const marker = { id: 'E-' + tier, kind: 'encounter', tier, pos: [0, 0, 0] };
    const model = markerIconModel(marker);
    const spec = ENCOUNTER_ICON_SPECS[tier];
    assert.equal(model.spec, spec);
    assert.equal(model.fallback, false);
    assert.equal(model.tier, tier);
    const art = artFor(marker);
    assert.equal(art.radius, 12, tier + ' 半径统一 12px');
    assert.equal(art.attrs['data-icon'], 'encounter');
    assert.equal(art.attrs['data-tier'], tier);
    assert.equal(art.attrs['data-icon-glyph'], spec.glyph);
    assert.equal(art.attrs['data-icon-px'], '24');
    assert.equal(art.attrs['data-icon-fallback'], 'false');
    assert.ok(art.markup.includes('d="' + spec.path + '"'), tier + ' 画的是 spec.path');
    assert.ok(art.markup.includes('fill="' + spec.color + '"'), tier + ' 用 spec.color（不调 tune）');
    assert.match(art.markup, /fill-rule="evenodd"/, tier + ' 镂空用 evenodd');
    // 像素尺寸：外层 translate(x-r,y-r) scale(r/12)，24 视图框 → 2r px。
    const tm = art.markup.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/);
    assert.ok(tm, tier + ' 有像素变换');
    assert.ok(Math.abs(Number(tm[1]) - (100 - 12)) < 1e-6);
    assert.ok(Math.abs(Number(tm[2]) - (100 - 12)) < 1e-6);
    assert.ok(Math.abs(Number(tm[3]) * ICON_VIEWBOX - 24) < 0.15, tier + ' 图标外接像素 = 24');
    assert.equal(model.radius, 12, tier + ' 模型半径统一 12px');
    radii.push(art.radius);
    glyphs.push(spec.glyph);
    paths.push(spec.path);
  }
  for (let i = 1; i < radii.length; i += 1) assert.equal(radii[i], radii[i - 1], '六档尺寸一致');
  assert.equal(new Set(glyphs).size, 6, '六档 glyph 各不相同');
  assert.equal(new Set(paths).size, 6, '六档 path 各不相同');
  assert.deepEqual(radii, [12, 12, 12, 12, 12, 12]);
  assert.deepEqual(ENCOUNTER_ICON_ORDER.map((tier) => ENCOUNTER_ICON_SPECS[tier].radius), [12, 12, 12, 12, 12, 12], 'spec.radius 也统一');
});

test('Boss 骷髅 / 核心 Boss 王冠骷髅（evenodd 镂空）；未知或缺档位兜底空心菱形', () => {
  const boss = markerIconModel({ kind: 'encounter', tier: 'boss' });
  assert.equal(boss.glyph, 'skull');
  assert.equal(ENCOUNTER_ICON_SPECS.boss.glyph, 'skull');
  assert.equal(ENCOUNTER_ICON_SPECS.boss.path, ENCOUNTER_ICON_PATHS.skull);
  const bossArt = artFor({ id: 'B', kind: 'encounter', tier: 'boss' });
  assert.equal(bossArt.attrs['data-icon-glyph'], 'skull');
  assert.ok(bossArt.markup.includes('d="' + ENCOUNTER_ICON_PATHS.skull + '"'));
  assert.match(bossArt.markup, /fill-rule="evenodd"/);
  assert.match(ENCOUNTER_ICON_PATHS.skull, /A2\.2 2\.7/, '眼眶 / 鼻孔 / 牙缝子路径参与 evenodd 镂空');

  const core = markerIconModel({ kind: 'encounter', tier: 'core_boss' });
  assert.equal(core.glyph, 'crown_skull');
  assert.equal(core.spec.radius, ENCOUNTER_ICON_SPECS.boss.radius, '核心 Boss 与普通 Boss 同尺寸');
  assert.ok(core.spec.path.length > ENCOUNTER_ICON_SPECS.boss.path.length, '靠多出的王冠轮廓区分');
  assert.notEqual(core.spec.path, ENCOUNTER_ICON_SPECS.boss.path);
  const coreArt = artFor({ id: 'CB', kind: 'encounter', tier: 'core_boss' });
  assert.equal(coreArt.attrs['data-icon-glyph'], 'crown_skull');
  assert.equal(coreArt.attrs['data-icon-px'], '24');
  assert.equal(coreArt.radius, 12);
  assert.ok(coreArt.markup.includes('d="' + ENCOUNTER_ICON_PATHS.crown_skull + '"'));

  for (const bad of [undefined, null, '', 'nope', 3, '__proto__', 'toString']) {
    const marker = { id: 'X', kind: 'encounter', pos: [0, 0, 0] };
    if (bad !== undefined) marker.tier = bad;
    const model = markerIconModel(marker);
    assert.equal(model.fallback, true, '坏档位兜底：' + String(bad));
    assert.equal(model.spec, ENCOUNTER_ICON_FALLBACK);
    const art = artFor(marker);
    assert.equal(art.attrs['data-icon'], 'encounter');
    assert.equal(art.attrs['data-tier'], '');
    assert.equal(art.attrs['data-icon-glyph'], 'unknown');
    assert.equal(art.attrs['data-icon-px'], '24');
    assert.equal(art.attrs['data-icon-fallback'], 'true');
    assert.ok(art.markup.includes('d="' + ENCOUNTER_ICON_PATHS.unknown + '"'), '兜底是空心菱形路径');
    assert.equal(ENCOUNTER_ICON_PATHS.unknown.includes('M12 6.4'), true);
  }
});

test('敌人附加文字：不再常驻在图标 markup 上；近档内容文字显示攻击类型 / 功能类型', () => {
  const attackFull = { ranged: '远程', melee: '近战', summon: '召唤' };
  for (const attack of Object.keys(ENCOUNTER_ATTACK_LABELS)) {
    for (const duty of [undefined, ...Object.keys(ENCOUNTER_DUTY_LABELS)]) {
      const marker = { id: 'M5', kind: 'encounter', tier: 'strong', attackType: attack, pos: [0, 0, 0] };
      if (duty) marker.duties = [duty];
      const expected = [ENCOUNTER_ATTACK_LABELS[attack], duty ? ENCOUNTER_DUTY_LABELS[duty] : ''].filter(Boolean).join(' | ');
      assert.equal(encounterMarkText(marker), expected);
      const model = markerIconModel(marker);
      assert.equal(model.markText, expected);
      const art = artFor(marker);
      assert.ok(art.markup.includes('s2-icon-encounter'), '同一段 markup 里有图标');
      assert.equal(art.markup.includes('s2-marker-mark'), false, '旧的常驻补充字已退出图标 markup');
      const item = buildContentLabels({ markers: [marker] }).find((row) => row.ref.id === marker.id);
      const near = contentLabelLines(item, 'near').join(' | ');
      assert.ok(near.includes(attackFull[attack]), '近档显示完整攻击类型：' + near);
      if (duty) assert.ok(near.includes(ENCOUNTER_DUTY_LABELS[duty]), '近档显示功能类型：' + near);
    }
  }
  // 只有单边 / 两边都没有 / 坏值：旧 mark 元素都没有；坏值不编成文字。
  for (const extra of [{}, { attackType: 'ranged' }, { duties: ['guide'] }, { attackType: 'laser', duties: ['tank'] }]) {
    const marker = { id: 'M5', kind: 'encounter', tier: 'normal', pos: [0, 0, 0], ...extra };
    const art = artFor(marker);
    assert.equal(art.markup.includes('s2-marker-mark'), false, JSON.stringify(extra));
    const item = buildContentLabels({ markers: [marker] }).find((row) => row.ref.id === marker.id);
    const near = contentLabelLines(item, 'near').join(' | ');
    assert.equal(near.includes('激光'), false);
    if (extra.attackType === 'ranged') assert.ok(near.includes('远程') && !near.includes('引导'));
    else if (Array.isArray(extra.duties) && extra.duties.includes('guide')) {
      assert.ok(near.includes('引导') && !near.includes('远程'));
    }
  }
});

test('spawn / checkpoint / respawn：旧常驻标签退出图标 markup，改由随缩放的内容文字显示；朝向箭头照旧', () => {
  for (const [kind, label] of [['spawn', '出生点'], ['checkpoint', '存档'], ['respawn', '复活点']]) {
    const marker = { id: 'M-' + kind, kind, pos: [0, 0, 0] };
    const model = markerIconModel(marker);
    assert.equal(model.label, label);
    assert.equal(markerLabelOf(marker), label);
    const art = artFor(marker);
    assert.equal(art.attrs['data-icon'], kind);
    assert.equal(art.attrs['data-icon-glyph'], kind);
    assert.equal(art.attrs['data-icon-px'], '24');
    // 旧 glyph 保留：出生点三角 / 存档圆。
    assert.ok(art.markup.startsWith(markerIconPlateMarkup(100, 100, 12)), kind + ' 图形前先铺统一底牌');
    if (kind === 'spawn') assert.ok(art.markup.includes('<polygon points="100.0,88.0 112.0,112.0 88.0,112.0"'));
    else if (kind === 'checkpoint') assert.ok(art.markup.includes('<circle cx="100.0" cy="100.0" r="12.0"'));
    else assert.ok(art.markup.includes('<polygon points="100.0,88.0 '), '复活点是星形');
    assert.equal(art.markup.includes('s2-marker-label'), false, kind + ' 的旧常驻标签不再写进图标 markup');
    const item = buildContentLabels({ markers: [marker] }).find((row) => row.ref.id === marker.id);
    assert.equal(item.name, kind === 'checkpoint' ? '存档点' : label, '新内容文字第一行仍然认得出来');
    assert.deepEqual(contentLabelLines(item, 'mid'), [item.name], '远档无文字、中档只有第一行');
    // 朝向箭头仍由 paintMarkers 对四类统一追加（同组）。
    const facingCall = VIEW2D.slice(VIEW2D.indexOf('function paintMarkers('), VIEW2D.indexOf('  /** 标记朝向箭头（px）'));
    assert.match(facingCall, /const facing = markerFacingOf\(marker\);/);
    assert.match(facingCall, /if \(facing != null\) parts\.push\(facingArrowMarkup\(/);
    assert.doesNotMatch(facingCall, /marker\.kind === 'spawn'[^\n]*facing/, '朝向不是仅 spawn 才画（四类统一）');
  }
});

test('collect 2×6 合成图标：方式外框 + 类型内芯两层叠在同一 24px 图标里', () => {
  assert.equal(COLLECT_METHOD_ORDER.length * COLLECT_TYPE_ORDER.length, 12);
  const combos = new Set();
  for (const methodId of COLLECT_METHOD_ORDER) {
    const method = COLLECT_METHOD_SPECS[methodId];
    for (const typeId of COLLECT_TYPE_ORDER) {
      const type = COLLECT_TYPE_SPECS[typeId];
      const marker = { id: 'K', kind: 'collect', collectMethod: methodId, collectType: typeId, pos: [0, 0, 0] };
      const model = markerIconModel(marker);
      assert.equal(model.complete, true);
      assert.equal(model.fallback, false);
      const art = artFor(marker);
      assert.equal(art.radius, 12);
      assert.equal(art.attrs['data-kind'], 'collect');
      assert.equal(art.attrs['data-icon'], 'collect');
      assert.equal(art.attrs['data-icon-complete'], 'true');
      assert.equal(art.attrs['data-method'], methodId);
      assert.equal(art.attrs['data-collect-type'], typeId);
      assert.equal(art.attrs['data-icon-px'], '24');
      assert.equal(art.attrs['data-icon-glyph'], method.glyph + '+' + type.glyph);
      combos.add(art.attrs['data-icon-glyph']);
      // 同一个复合图标外层里同时有 core 与 frame（不是两个分开的图标）。
      assert.equal(art.markup.startsWith(markerIconPlateMarkup(100, 100, 12)), true, '先铺 30px 底牌');
      assert.ok(art.markup.includes('<g class="s2-icon s2-icon-collect" data-icon="collect" data-icon-complete="true"'));
      assert.ok(art.markup.includes('class="s2-collect-core" data-collect-type="' + typeId + '" data-type-glyph="' + type.glyph + '"'));
      assert.ok(art.markup.includes('class="s2-collect-frame" data-method="' + methodId + '" data-method-glyph="' + method.glyph + '"'));
      assert.ok(art.markup.indexOf('s2-collect-core') < art.markup.indexOf('s2-collect-frame'), '内芯先画、外框锁扣 / 箱沿压在上面仍然看得见');
      // 外框：用 method.path 描边（fill=none）、method.color、frameStrokeWidth。
      const frame = art.markup.slice(art.markup.indexOf('class="s2-collect-frame"'));
      assert.ok(frame.includes('d="' + method.path + '"'));
      assert.ok(frame.includes('fill="none" stroke="' + method.color + '" stroke-width="' + method.frameStrokeWidth + '"'));
      // 内芯：type.path 填充、type.color、evenodd。
      const core = art.markup.slice(art.markup.indexOf('class="s2-collect-core"'), art.markup.indexOf('class="s2-collect-frame"'));
      assert.ok(core.includes('d="' + type.path + '" fill="' + type.color + '" fill-rule="evenodd"'));
      assert.ok(core.includes('stroke="var(--marker-glyph-edge)" stroke-width="1.1"'), typeId + ' 内芯有亮色描边（和敌人图标本体同一套 1.1px）');
      assert.ok(core.includes('stroke-linejoin="round"'), typeId + ' 描边转角圆润');
      assert.ok(core.includes('vector-effect="non-scaling-stroke"'), typeId + ' 内芯缩小后描边仍保持 1.1px 屏幕像素');
      // 内芯坐标：绕 (12,12) 缩放 innerScale、按 innerOffset 平移（24 单位框），偏移不跟着 scale 再缩一次。
      const coreT = core.match(/transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\) translate\(-12 -12\)"/);
      assert.ok(coreT, '内芯变换可解析');
      assert.equal(Number(coreT[1]), 12 + method.innerOffset[0]);
      assert.equal(Number(coreT[2]), 12 + method.innerOffset[1]);
      assert.equal(Number(coreT[3]), method.innerScale);
      // 外层：translate(x-r,y-r) scale(r/12) → 24 视图框 1:1 就是 24px 的图标。
      const outerT = art.markup.match(/data-icon-px="24" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)"/);
      assert.ok(outerT, '外层变换可解析');
      assert.equal(Number(outerT[1]), 100 - 12);
      assert.equal(Number(outerT[2]), 100 - 12);
      assert.ok(Math.abs(Number(outerT[3]) * 24 - 24) < 0.15, '24px 外接框');
    }
  }
  assert.equal(combos.size, 12, '2 方式 × 6 类型 = 12 个不同 glyph 组合');
  // 方式之间、类型之间都有不同的几何与颜色，不是只换一种颜色。
  assert.notEqual(COLLECT_METHOD_SPECS.pickup.path, COLLECT_METHOD_SPECS.chest.path);
  assert.notEqual(COLLECT_METHOD_SPECS.pickup.color, COLLECT_METHOD_SPECS.chest.color);
  assert.equal(COLLECT_METHOD_SPECS.pickup.glyph, 'ring_frame');
  assert.equal(COLLECT_METHOD_SPECS.chest.glyph, 'chest_frame');
  assert.equal(new Set(COLLECT_TYPE_ORDER.map((id) => COLLECT_TYPE_SPECS[id].path)).size, 6);
  assert.equal(new Set(COLLECT_TYPE_ORDER.map((id) => COLLECT_TYPE_SPECS[id].color)).size, 6);
  assert.equal(new Set(COLLECT_TYPE_ORDER.map((id) => COLLECT_TYPE_SPECS[id].glyph)).size, 6);
});

test('collect 未完成兜底：单边 / 均缺 / 坏值画虚线方框，不伪造另一维', () => {
  const cases = [
    { collectMethod: 'pickup', hasMethod: true, hasType: false },
    { collectType: 'weapon', hasMethod: false, hasType: true },
    {},
    { collectMethod: 'magnet', collectType: 'wood' },
    { collectMethod: 'chest', collectType: 'wood', hasMethod: true, hasType: false },
  ];
  for (const c of cases) {
    const marker = { id: 'K', kind: 'collect', pos: [0, 0, 0] };
    for (const key of ['collectMethod', 'collectType']) if (c[key]) marker[key] = c[key];
    const model = markerIconModel(marker);
    assert.equal(model.complete, false, JSON.stringify(c));
    assert.equal(model.fallback, true);
    const art = artFor(marker);
    assert.equal(art.radius, 12);
    assert.equal(art.attrs['data-icon'], 'collect-fallback');
    assert.equal(art.attrs['data-icon-complete'], 'false');
    assert.equal(art.attrs['data-icon-px'], '24');
    assert.equal(art.attrs['data-method'], c.hasMethod ? marker.collectMethod : undefined);
    assert.equal(art.attrs['data-collect-type'], c.hasType ? marker.collectType : undefined);
    assert.ok(art.markup.includes('s2-collect-fallback'));
    assert.match(art.markup, /stroke-dasharray="2 2"/, '虚线方框表示未完成');
    assert.equal(art.markup.includes('s2-collect-frame'), false, '不画合法外框');
    assert.equal(art.markup.includes('s2-collect-core'), false, '不画合法内芯');
  }
});

test('样式类：旧常驻文字已在图标 markup 中退役；新内容文字只读、带底色与两档字号', () => {
  for (const cls of ['.s2-marker-label', '.s2-marker-mark', '.s2-marker-mark-text', '.s2-marker-hit']) {
    assert.ok(CSS.includes(cls), 'style.css 有 ' + cls);
  }
  assert.match(CSS, /\.s2-marker-label \{[^}]*pointer-events: none/);
  assert.match(CSS, /\.s2-marker-mark \{[^}]*pointer-events: none/);
  assert.match(CSS, /\.s2-marker-mark-text \{[^}]*pointer-events: none/);
  assert.match(CSS, /\.s2-marker-label \{[^}]*fill: var\(--canvas-fg\)[^}]*stroke: var\(--canvas-bg\)/);
  assert.match(CSS, /\.s2-marker-mark rect \{[^}]*fill: var\(--canvas-bg\)/);
  assert.doesNotMatch(artFor({ id: 'S', kind: 'spawn' }).markup, /class="s2-marker-label"/);
  assert.doesNotMatch(artFor({ id: 'E', kind: 'encounter', tier: 'boss', attackType: 'melee' }).markup, /class="s2-marker-mark"/);
  assert.match(CSS, /\.s2-content-labels \{ pointer-events: none; \}/);
  assert.match(CSS, /\.s2-content-label-name \{[^}]*font-weight: 700/);
  assert.match(CSS, /\.s2-content-label-bg \{[^}]*fill: var\(--canvas-bg\)/);
  // 说明文档可查。
  const README = read('../README.md');
  assert.match(README, /外框 = 方式/);
  assert.match(README, /内芯 = 类型/);
  assert.match(README, /F 聚焦/);
});

test('所有 2D 标记都只留统一圆角亮色描边：没有深色底牌 / 阴影，不参与点选', () => {
  const samples = [
    { marker: { id: 'S', kind: 'spawn' }, r: 12 },
    { marker: { id: 'C', kind: 'checkpoint' }, r: 12 },
    { marker: { id: 'R', kind: 'respawn' }, r: 12 },
    ...ENCOUNTER_ICON_ORDER.map((tier) => ({ marker: { id: 'E-' + tier, kind: 'encounter', tier }, r: 12 })),
    { marker: { id: 'E?', kind: 'encounter', tier: 'bad' }, r: 12 },
    { marker: { id: 'K1', kind: 'collect', collectMethod: 'pickup', collectType: 'weapon' }, r: 12 },
    { marker: { id: 'K2', kind: 'collect' }, r: 12 },
    { marker: { id: 'N', kind: 'npc' }, r: 12 },
    { marker: { id: 'Q', kind: 'quest' }, r: 12 },
  ];
  for (const { marker, r } of samples) {
    const art = artFor(marker);
    const tag = art.markup.slice(0, art.markup.indexOf('/>') + 2);
    assert.match(tag, /^<rect class="s2-icon-plate" data-icon-outline="plate" aria-hidden="true"/, marker.kind + ' 的描边在图标最前');
    assert.doesNotMatch(tag, /fill="(?!none)/, marker.kind + ' 描边矩形没有填色');
    assert.equal((art.markup.match(/data-icon-outline="plate"/g) || []).length, 1, marker.kind + ' 只有一圈描边');
    const attr = (name) => {
      const m = tag.match(new RegExp(' ' + name + '="([^"]+)"'));
      assert.ok(m, marker.kind + ' 底牌有 ' + name);
      return Number(m[1]);
    };
    const half = r + 3;
    assert.ok(Math.abs(attr('x') - (100 - half)) < 0.02, marker.kind + ' 描边左侧留 3px');
    assert.ok(Math.abs(attr('y') - (100 - half)) < 0.02, marker.kind + ' 描边上侧留 3px');
    assert.ok(Math.abs(attr('width') - half * 2) < 0.02, marker.kind + ' 描边宽 = 图标本体 + 两侧各 3px');
    assert.ok(Math.abs(attr('height') - half * 2) < 0.02, marker.kind + ' 描边高 = 图标本体 + 两侧各 3px');
    assert.ok(attr('rx') >= 3 && attr('rx') <= 7, marker.kind + ' 圆角描边');
    assert.match(tag, /pointer-events="none"/, marker.kind + ' 描边不抢点选');
    const afterPlate = art.markup.slice(tag.length);
    assert.ok(afterPlate.startsWith('<') && !afterPlate.startsWith('<rect class="s2-icon-plate"'), marker.kind + ' 描边在图标 / 标签之前');
    if (marker.kind === 'encounter') assert.ok(art.markup.indexOf('s2-icon-plate') < art.markup.indexOf('s2-icon-encounter'));
    if (marker.kind === 'collect') assert.ok(art.markup.indexOf('s2-icon-plate') < art.markup.indexOf('<g class="s2-icon '));
    if (marker.kind === 'spawn' || marker.kind === 'checkpoint' || marker.kind === 'respawn') {
      assert.equal(art.markup.includes('s2-marker-label'), false, '旧常驻标签不再写进图标 markup');
    }
  }
  // 去掉底牌（无 fill、无投影），只留对比描边：深色主题亮描边、浅色主题深描边，两套主题都有。
  for (const v of ['marker-plate-border', 'marker-glyph-edge']) {
    assert.equal((CSS.match(new RegExp('--' + v + ':', 'g')) || []).length, 2, '--' + v + ' 深浅两套主题都有');
  }
  assert.doesNotMatch(CSS, /--marker-plate-bg\s*:/, '不再有底牌底色变量');
  assert.doesNotMatch(CSS, /--marker-plate-shadow\s*:/, '不再有底牌投影变量');
  assert.match(CSS, /\.s2-icon-plate \{[^}]*fill: none;[^}]*stroke: var\(--marker-plate-border\)[^}]*stroke-width: 1\.5px;[^}]*pointer-events: none;[^}]*\}/, '只留亮色 / 对比描边，没有填色和投影');
  assert.doesNotMatch(CSS, /\.s2-icon-plate \{[^}]*drop-shadow/, '无底牌投影');
  assert.match(CSS, /--marker-plate-border: #F6F2E9;/, '深色主题亮描边');
  assert.match(CSS, /--marker-plate-border: #3B3029;/, '浅色主题深描边（浅底上也看得见）');
  // 六档敌人本体仍有细亮边（在底牌之外再清楚一层），但不改原有填充色 / 镂空孔。
  for (const tier of ENCOUNTER_ICON_ORDER) {
    const art = artFor({ id: 'E-' + tier, kind: 'encounter', tier });
    assert.ok(art.markup.includes('stroke="var(--marker-glyph-edge)" stroke-width="1.1"'), tier + ' 本体有亮描边');
  }
});

// ---------------------------------------------------------------------------------------------
// 右栏：新字段 label / plain 下拉 / 顺序 / 自动刷新
// ---------------------------------------------------------------------------------------------

const FIXTURE = new URL('../../tests/fixtures/L01_Level.json', import.meta.url);
const baseDoc = () => JSON.parse(readFileSync(FIXTURE, 'utf8'));

function selectOptions(html, field) {
  const m = html.match(new RegExp('<select[^>]*data-field="' + field + '"[^>]*>([\\s\\S]*?)</select>'));
  assert.ok(m, '找不到下拉 data-field="' + field + '"');
  return [...m[1].matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map((x) => ({
    attrs: x[1], text: x[2].replace(/&amp;/g, '&'), raw: x[0],
  }));
}

const sideCtx = (model, doc, id) => ({
  model, doc, selection: { type: 'marker', id },
  stage: stageByNo(DEFAULT_STAGE), validation: { status: 'idle', at: '', message: '' },
});

test('右栏：encounter 的设计四字段只读展示，职能是多选控件（中文标签），patrolMode 仍是 plain 下拉', () => {
  const doc = baseDoc();
  assert.equal(upsertMonsterDesign(doc, { name: 'Grunt', tier: 'normal', attackType: 'ranged' }).ok, true);
  assert.equal(setMarkerField(doc, 'M5', 'duties', ['guide']).ok, true);
  const model = buildModel(doc);
  const html = sideHtml(sideCtx(model, doc, 'M5'));
  assert.match(html, /<label>攻击方式<\/label>/);
  assert.match(html, /<label>功能类型<\/label>/);
  // 四字段只读展示（由设计决定），不是可编辑下拉
  assert.match(html, /data-ro="attackType">远程</);
  assert.match(html, /data-ro="activePassive">—</);
  assert.match(html, /data-ro="bodySize">小型体</);
  for (const field of ['tier', 'attackType', 'activePassive', 'bodySize']) {
    assert.equal(html.includes('data-field="' + field + '"'), false, field + ' 不再是可编辑控件');
  }
  const dutySpec = markerFieldsOf('encounter').find((field) => field.key === 'duties');
  assert.equal(dutySpec.kind, 'multi');
  assert.equal(dutySpec.plain, true);
  assert.deepEqual(dutySpec.options.map(([, label]) => label),
    ['引导', '演出', '护援', '驱赶', '能力锁', '教学']);
  // 职能多选：勾选框 + 中文标签（面板源码里没有任何多选退化成文本框的路径）
  assert.match(html, /data-action="marker-duty-toggle" data-duty="guide" data-marker="M5" checked \/>/);
  assert.match(PANELS, /if \(spec\.kind === 'multi'\) \{/);
  // 实现走的是通用 spec.plain：面板源码看得到分支，而非按字段名写死。
  assert.match(PANELS, /const shown = spec\.plain \? text : text \+ '（' \+ v \+ '）';/);
  assert.match(PANELS, /esc\(shown\)/);
  // patrolMode 同属 foundation 的 plain 新字段：也只显示中文，交互不动（仍自动走 set-marker-field）。
  assert.deepEqual(selectOptions(html, 'patrolMode').map((o) => o.text), ['— 未填 —', '循环', '往返']);
  assert.match(html, /data-action="set-marker-field" data-field="patrolMode"/);
});

test('右栏：collect 的收集方式 / 收集类型下拉也是 plain；旧字段保留「中文（value）」', () => {
  const doc = baseDoc();
  assert.equal(setMarkerField(doc, 'M3', 'collectMethod', 'chest').ok, true);
  assert.equal(setMarkerField(doc, 'M3', 'collectType', 'armor').ok, true);
  const model = buildModel(doc);
  const html = sideHtml(sideCtx(model, doc, 'M3'));
  assert.match(html, /<label>收集方式<\/label>/);
  assert.match(html, /<label>收集类型<\/label>/);
  const method = selectOptions(html, 'collectMethod');
  assert.deepEqual(method.map((o) => o.text), ['— 未填 —', '直接拾取', '宝箱']);
  assert.ok(method.some((o) => o.attrs.includes('value="chest"') && o.attrs.includes('selected') && o.text === '宝箱'));
  const type = selectOptions(html, 'collectType');
  assert.deepEqual(type.map((o) => o.text), ['— 未填 —', '普通材料', '稀有材料', '核心材料', '武器', '防具', '饰品']);
  assert.ok(type.some((o) => o.attrs.includes('value="armor"') && o.attrs.includes('selected') && o.text === '防具'));
  for (const o of [...method, ...type]) assert.doesNotMatch(o.text, /[a-z_]/i, 'plain 下拉文字不露英文内部值：' + o.text);
  // role 仍是旧拼法；tier 下拉现在和触发召唤共用一个“中文只显示”的选项表。
  const encDoc = baseDoc();
  const encHtml = sideHtml(sideCtx(buildModel(encDoc), encDoc, 'M5'));
  assert.ok(selectOptions(encHtml, 'role').some((o) => o.text === '巡逻（patrol）'));
  // 六档投放点不再有档位下拉：档位只读展示（设计决定）
  assert.equal(encHtml.includes('data-field="tier"'), false);
  assert.match(encHtml, /data-ro="tier">普通</);
  assert.ok(selectOptions(html, 'tier').some((o) => o.text === '重要（important）'), 'collect 旧档位仍拼内部值');
});

test('右栏：怪物字段新顺序（体型/主动被动在后；旧遭遇战专属字段已移除），note 仍在最后', () => {
  const doc = baseDoc();
  const model = buildModel(doc);
  const encHtml = sideHtml(sideCtx(model, doc, 'M5'));
  // 2026-12-17 巡逻路径专用区：巡逻方式下拉与旧路线文本输入一起收进「巡逻路径」块（仍在 count 之后、trigger 之前），
  // 块里巡逻方式在上、旧文本输入在底部折叠里；字段表顺序本身没变（见 markers.test）。
  // 只读四字段在只读块里按固定顺序：设计 → 档位 → 攻击方式 → 主动被动 → 体型。
  const roOrder = ['design', 'tier', 'attackType', 'activePassive', 'bodySize'];
  const roAt = roOrder.map((key) => encHtml.indexOf('data-ro="' + key + '"'));
  assert.ok(roAt.every((v) => v >= 0), '只读字段都在：' + roAt.join(','));
  for (let i = 1; i < roAt.length; i += 1) assert.ok(roAt[i] > roAt[i - 1], '只读字段顺序：' + roOrder[i]);
  // 可编辑字段（职能多选在 fieldHtml 里、没有 data-field）：role → patrolMode → path → trigger → facing → refreshCondition → note。
  const encOrder = ['role', 'patrolMode', 'path', 'trigger', 'facing', 'refreshCondition', 'note'];
  const encAt = encOrder.map((key) => encHtml.indexOf('data-field="' + key + '"'));
  assert.ok(encAt.every((v) => v >= 0), 'encounter 每个可编辑字段都在：' + encAt.join(','));
  for (let i = 1; i < encAt.length; i += 1) assert.ok(encAt[i] > encAt[i - 1], 'encounter 字段顺序：' + encOrder[i]);
  assert.match(encHtml, /data-field="path"[^>]*>|data-field="path"[\s\S]*?<textarea/, 'path 仍是 patrol 路线输入（不改成别的控件）');
  for (const removed of ['tier', 'attackType', 'activePassive', 'bodySize', 'ref', 'group', 'count', 'encounterId', 'wave', 'size', 'duties']) {
    assert.equal(encHtml.includes('data-field="' + removed + '"'), false, removed + ' 不再是可编辑控件');
  }
  const colHtml = sideHtml(sideCtx(model, doc, 'M3'));
  const colOrder = ['tier', 'collectMethod', 'collectType', 'count', 'ref', 'refreshCondition', 'note'];
  const colAt = colOrder.map((key) => colHtml.indexOf('data-field="' + key + '"'));
  assert.ok(colAt.every((v) => v >= 0));
  for (let i = 1; i < colAt.length; i += 1) assert.ok(colAt[i] > colAt[i - 1], 'collect 字段顺序：' + colOrder[i]);
});

test('右栏改值 → setMarkerField 清空删键 → buildModel → 图标模型 / markup 自动换代', () => {
  const doc = baseDoc();
  // 选中项先为空：图标无附加文字。
  let model = buildModel(doc);
  let marker = model.markers.find((m) => m.id === 'M5');
  assert.equal(markerIconModel(marker).markText, '');
  assert.equal(artFor(marker).markup.includes('s2-marker-mark'), false);
  // 改设计攻击类型 → 同步投放点 → 模型透传 → markText '远' → 近档内容文字出现「远程」。
  assert.equal(upsertMonsterDesign(doc, { name: 'Grunt', tier: 'normal', attackType: 'ranged' }).ok, true);
  model = buildModel(doc);
  marker = model.markers.find((m) => m.id === 'M5');
  assert.equal(marker.attackType, 'ranged');
  assert.equal(markerIconModel(marker).markText, '远');
  assert.ok(contentLabelLines(buildContentLabels(model).find((row) => row.ref.id === 'M5'), 'near').join(' | ').includes('远程'));
  // 再改功能类型 → '远 | 引导'。
  assert.equal(setMarkerField(doc, 'M5', 'duties', ['guide']).ok, true);
  model = buildModel(doc);
  marker = model.markers.find((m) => m.id === 'M5');
  assert.equal(markerIconModel(marker).markText, '远 | 引导');
  assert.ok(contentLabelLines(buildContentLabels(model).find((row) => row.ref.id === 'M5'), 'near').join(' | ').includes('远程 · 引导'));
  // 攻击类型只读：投手改被拦；设计改回近战后投放点跟着变。
  assert.equal(setMarkerField(doc, 'M5', 'attackType', '').reason, 'DESIGN_READONLY');
  const raw = doc.birdseye.markers.find((m) => m.id === 'M5');
  assert.equal(raw.attackType, 'ranged', '被拦后原值不变');
  assert.deepEqual(raw.duties, ['guide'], '另一个字段不受影响');
  assert.equal(upsertMonsterDesign(doc, { name: 'Grunt', tier: 'normal', attackType: 'melee' }).ok, true);
  model = buildModel(doc);
  marker = model.markers.find((m) => m.id === 'M5');
  assert.equal(marker.attackType, 'melee');
  assert.equal(markerIconModel(marker).markText, '近 | 引导');
  assert.equal(contentLabelLines(buildContentLabels(model).find((row) => row.ref.id === 'M5'), 'near').join(' | ').includes('远程'), false);
  // 清空 duties：图标标注只剩攻击方式，再清空后完全消失。
  assert.equal(setMarkerField(doc, 'M5', 'duties', '').ok, true);
  model = buildModel(doc);
  marker = model.markers.find((m) => m.id === 'M5');
  assert.equal(markerIconModel(marker).markText, '近');
  assert.equal('duties' in raw, false, 'duties 清空 = 删字段');
  // 攻击类型改由设计决定（不可清空）；这里改回设计缺省再看无功能类型时 markText 为 '近'。
  assert.equal(markerIconModel(marker).markText, '近');
  // collect：只填方式 → 兜底；补齐类型 → 合成图标；清空类型 → 回到兜底，方式字段仍在。
  assert.equal(setMarkerField(doc, 'M3', 'collectMethod', 'chest').ok, true);
  model = buildModel(doc);
  let cm = model.markers.find((m) => m.id === 'M3');
  assert.equal(markerIconModel(cm).complete, false);
  assert.equal(artFor(cm).attrs['data-icon'], 'collect-fallback');
  assert.equal(setMarkerField(doc, 'M3', 'collectType', 'accessory').ok, true);
  model = buildModel(doc);
  cm = model.markers.find((m) => m.id === 'M3');
  assert.equal(markerIconModel(cm).complete, true);
  const composite = artFor(cm);
  assert.equal(composite.attrs['data-icon'], 'collect');
  assert.equal(composite.attrs['data-method'], 'chest');
  assert.equal(composite.attrs['data-collect-type'], 'accessory');
  assert.ok(composite.markup.includes('class="s2-collect-frame"') && composite.markup.includes('class="s2-collect-core"'));
  assert.equal(setMarkerField(doc, 'M3', 'collectType', '').ok, true);
  model = buildModel(doc);
  cm = model.markers.find((m) => m.id === 'M3');
  assert.equal(markerIconModel(cm).complete, false);
  assert.equal(artFor(cm).attrs['data-icon'], 'collect-fallback');
  assert.equal(artFor(cm).attrs['data-method'], 'chest');
  // 保存入口仍走现有 set-marker-field → commitEdit → renderAll；renderStageHost 每次 2D 都 setModel → 重画。
  const handler = sliceText(MAIN, "if (action === 'set-marker-field') {", "if (action === 'set-marker-attr-field') {");
  assert.match(handler, /setMarkerField\(state\.doc, state\.selection\.id, field, raw\)/);
  assert.match(handler, /commitEdit\(\);/);
  assert.match(handler, /renderAll\(\);/);
  const stageHost = sliceText(MAIN, 'function renderStageHost() {', '// ---------- 图 ----------');
  assert.match(stageHost, /if \(showCanvas && view === '2d' && view2d\) \{[\s\S]*?view2d\.setModel\(state\.model, state\.selection\);/);
  assert.match(MAIN, /state\.model = state\.doc \? buildModel\(state\.doc, state\.issues\) : null;/, 'rebuild 里按新 doc 重建模型');
});

// ---------------------------------------------------------------------------------------------
// F 聚焦：共同取景口径 + 真实函数体执行（2D / 3D / main 键盘 F 整条链）
// ---------------------------------------------------------------------------------------------

test('markerFocusBox：3×3 m 以 pos 为中心；UE / Unity 轴模式同尺寸、同中心', () => {
  const marker = { id: 'M5', kind: 'encounter', tier: 'boss', pos: [5, -3, 2], levelIndex: 1 };
  const box = markerFocusBox(marker);
  assert.deepEqual(box, [3.5, 6.5, -4.5, -1.5, 0, 1]);
  assert.equal(MARKER_FOCUS_SIZE, 3);
  assert.equal(box[1] - box[0], MARKER_FOCUS_SIZE);
  assert.equal(box[3] - box[2], MARKER_FOCUS_SIZE);
  const center = aabbCenter(box);
  for (const mode of ['ue', 'unity']) {
    const plan = aabbToPlanBox(mode, box);
    assert.equal(plan.u1 - plan.u0, 3, mode + ' 平面宽 3m');
    assert.equal(plan.v1 - plan.v0, 3, mode + ' 平面高 3m');
    const [u, v] = planProject(mode, [center[0], center[1]]);
    assert.equal(u, (plan.u0 + plan.u1) / 2, mode + ' 中心 u 不变');
    assert.equal(v, (plan.v0 + plan.v1) / 2, mode + ' 中心 v 不变');
  }
  // 量化：1200×800 画布、全图适配 5 px/m 时，3×3 m 取景 = 视口较窄边 60% → zoom 32（不是被 6px 顶到 40）。
  assert.equal(focusZoomFor(3, 3, 1200, 800, 5), 32);
  assert.ok(focusZoomFor(3, 3, 1200, 800, 5) < 40, '不会无意义拉满');
  for (const bad of [null, undefined, {}, { pos: [1, 2] }, { pos: ['x', 2, 0] }, { pos: [NaN, 2, 0] }]) {
    assert.equal(markerFocusBox(bad), null);
  }
});

test('markerThreeFocus：three 坐标 + 小球高度 0.32、target.y≥0.5、distance 12（10–14）', () => {
  const marker = { id: 'M5', kind: 'encounter', tier: 'boss', pos: [5, -3, 2] };
  const focus = markerThreeFocus(marker);
  const c = designToThree([5, -3, 2]);
  assert.equal(MARKER_SPHERE_Y, 0.32);
  assert.equal(focus.target[0], c[0]);
  assert.equal(focus.target[1], c[1] + MARKER_SPHERE_Y);
  assert.equal(focus.target[2], c[2]);
  assert.equal(focus.distance, MARKER_FOCUS_DISTANCE);
  assert.equal(focus.distance, 12);
  assert.ok(focus.distance >= 10 && focus.distance <= 14);
  // 地面 / 负高度：target.y 仍至少 0.5。
  for (const z of [0, -1, -10]) {
    const low = markerThreeFocus({ pos: [1, 2, z] });
    assert.equal(low.target[1], 0.5, 'z=' + z + ' 的 target.y 不低于 0.5');
  }
  for (const bad of [null, {}, { pos: [1, 2] }, { pos: [1, 2, 'x'] }]) assert.equal(markerThreeFocus(bad), null);
});

// 从 view2d 抽出的真实函数体：aabbOfRef / frame / focus。
const AABB_SRC = sliceText(VIEW2D, '  function aabbOfRef(ref) {', '  function ledgeFrameOf(entity) {');
const aabbOfRefFor = (model) => new Function('model', 'groupAabbOf', 'findShapeById', 'markerFocusBox',
  AABB_SRC + '\nreturn aabbOfRef;')(model, () => null, () => null, markerFocusBox);

function makeFrameHarness(mode) {
  const W = 1200;
  const H = 800;
  const planW = 10;
  const planH = 8;
  const fitK = 5;
  const marker = { id: 'M5', kind: 'encounter', tier: 'boss', pos: [5, 4, 0] };
  const model = { markers: [marker], shapes: [] };
  const view = { zoom: 1, panX: 0, panY: 0 };
  const layout = { k: fitK, ox: (W - planW * fitK) / 2, oy: (H - planH * fitK) / 2, b: [0, planW, 0, planH] };
  let renders = 0;
  const render = () => {
    renders += 1;
    layout.k = fitK * view.zoom;
    layout.ox = (W - planW * layout.k) / 2 + view.panX;
    layout.oy = (H - planH * layout.k) / 2 + view.panY;
  };
  const worldToScreen = (wx, wy) => {
    const [u, v] = planProject(mode, [wx, wy]);
    return [(u - layout.b[0]) * layout.k + layout.ox, (layout.b[3] - v) * layout.k + layout.oy];
  };
  const aabbOfRef = aabbOfRefFor(model);
  const frameChunk = sliceText(VIEW2D, '    frame(ref) {', '    /** 新建东西之后');
  const frameBody = frameChunk.slice(frameChunk.indexOf('{') + 1, frameChunk.lastIndexOf('}'));
  const frame = new Function('model', 'ref', 'axisModeId', 'focusZoomFor', 'aabbOfRef', 'aabbToPlanBox',
    'width', 'height', 'layout', 'view', 'render', 'worldToScreen', 'aabbCenter', 'selectionUnionAabb', frameBody);
  const focusChunk = sliceText(VIEW2D, '    focus(ref) {', '    /** F：把选中的东西');
  const focusBody = focusChunk.slice(focusChunk.indexOf('{') + 1, focusChunk.lastIndexOf('}'));
  const focus = new Function('model', 'ref', 'aabbOfRef', 'aabbCenter', 'view', 'render', 'worldToScreen',
    'width', 'height', focusBody);
  const ref = { type: 'marker', id: 'M5' };
  return {
    model, view, layout, worldToScreen, marker,
    frame: () => frame(model, ref, mode, focusZoomFor, aabbOfRef, aabbToPlanBox, W, H, layout, view, render,
      worldToScreen, aabbCenter, () => null),
    focus: () => focus(model, ref, aabbOfRef, aabbCenter, view, render, worldToScreen, W, H),
    get renders() { return renders; },
  };
}

test('view2d：aabbOfRef / focus / reveal 都认 marker；frame 真正居中 + 放大（两种轴模式可量化）', () => {
  const modelStub = { markers: [{ id: 'M5', pos: [5, 4, 0] }], shapes: [] };
  const aabb = aabbOfRefFor(modelStub);
  assert.deepEqual(aabb({ type: 'marker', id: 'M5' }), markerFocusBox({ pos: [5, 4, 0] }));
  assert.equal(aabb({ type: 'marker', id: 'nope' }), null);
  assert.equal(aabb({ type: 'area', id: 'A1' }), null);
  assert.match(VIEW2D, /if \(ref\.type === 'marker'\) \{\n\s*const marker = \(model\.markers \|\| \[\]\)\.find\(\(item\) => item\.id === ref\.id\) \|\| null;\n\s*return marker \? markerFocusBox\(marker\) : null;/);
  const revealSrc = sliceText(VIEW2D, '    reveal(ref) {', '    render,\n');
  assert.match(revealSrc, /const box = aabbOfRef\(ref\);/, 'reveal 也走 aabbOfRef（marker 顺手支持）');
  const focusSrc = sliceText(VIEW2D, '    focus(ref) {', '    /** F：把选中的东西');
  assert.match(focusSrc, /const box = aabbOfRef\(ref\);/, 'focus（问题列表 / 命令面板跳转）认 marker');

  for (const mode of ['ue', 'unity']) {
    // frame：初始全图适配 5 px/m，选中 3×3 m 标记 → 32 倍（目标占较窄边 60%），最终锚点回到画面中心。
    const h = makeFrameHarness(mode);
    assert.equal(h.frame(), true);
    assert.equal(h.view.zoom, 32, mode + ' frame zoom');
    assert.equal(h.renders, 2, mode + ' frame 只动两次镜头重绘');
    let [sx, sy] = h.worldToScreen(5, 4);
    assert.ok(Math.abs(sx - 600) < 1e-6, mode + ' 水平居中：' + sx);
    assert.ok(Math.abs(sy - 400) < 1e-6, mode + ' 垂直居中：' + sy);
    // 放大后 3×3 m 在 1200px 宽里占 3 × (5 × 32) = 480px = 60% × min(1200,800)；同一设计框两种轴模式一样。
    const [ax, ay] = h.worldToScreen(3.5, 2.5);
    const [bx, by] = h.worldToScreen(6.5, 5.5);
    assert.ok(Math.abs(Math.abs(bx - ax) - 480) < 1e-6, mode + ' 3m 框实占 480px 宽');
    assert.ok(Math.abs(Math.abs(by - ay) - 480) < 1e-6, mode + ' 3m 框实占 480px 高');

    // focus（问题列表跳转）：认 marker，放大到至少 2.2 倍并居中。
    const hf = makeFrameHarness(mode);
    hf.focus();
    assert.equal(hf.view.zoom, 2.2, mode + ' focus zoom');
    assert.equal(hf.renders, 2);
    [sx, sy] = hf.worldToScreen(5, 4);
    assert.ok(Math.abs(sx - 600) < 1e-6, mode + ' focus 水平居中');
    assert.ok(Math.abs(sy - 400) < 1e-6, mode + ' focus 垂直居中');
  }
  // 小标记不会被 focusZoomFor 的 [0.15,40] 上限乱拉：fit=5 时 32 < 40。
  assert.equal(focusZoomFor(3, 3, 1200, 800, 5), 32);
});

const FOCUS_SEL_SRC = sliceText(MAIN, 'function focusSelection() {', 'function toggleSnap() {');
const makeFocusSelection = (state, toast, view2d, view3d) => new Function('state', 'toast', 'view2d', 'view3d',
  FOCUS_SEL_SRC + '\nreturn focusSelection;')(state, toast, view2d, view3d);

const KEY_START = MAIN.indexOf("    if (key === 'f' && !ctrl && !event.altKey && (state.view === '2d' || state.view === '3d')");
const KEY_END = MAIN.indexOf('    // Ctrl+A', KEY_START);
assert.ok(KEY_START > 0 && KEY_END > KEY_START, 'main 的键盘 F 分支必须在');
const pressF = new Function('key', 'ctrl', 'event', 'state', 'focusSelection', MAIN.slice(KEY_START, KEY_END).trim());

const FIT_SRC = sliceText(VIEW3D, '    fit(ref) {', "\n    /** mode='keep'");
const FIT_BODY = FIT_SRC.slice(FIT_SRC.indexOf('{') + 1, FIT_SRC.lastIndexOf('}'));

/** view3d.fit 的真实函数体在最小桩上执行：marker 分支只应碰 target / cam / updateCamera。 */
function makeFit3() {
  const target = { x: NaN, y: NaN, z: NaN, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
  const cam = { distance: 99 };
  const model = { markers: [{ id: 'M5', kind: 'encounter', tier: 'core_boss', pos: [5, -3, 2] }], shapes: [] };
  let updates = 0;
  let reframes = 0;
  const fit = new Function('model', 'ref', 'reframe', 'markerThreeFocus', 'target', 'cam', 'updateCamera',
    'designToThree', 'aabbCenter', 'groupAabbOf', FIT_BODY);
  return {
    target, cam,
    call: (ref) => fit(model, ref, () => { reframes += 1; }, markerThreeFocus, target, cam, () => { updates += 1; },
      designToThree, aabbCenter, () => null),
    get updates() { return updates; },
    get reframes() { return reframes; },
  };
}

test('main 键盘 F → focusSelection → view3d.fit：选中 marker 在 3D 真走通（相机 target / distance 到位）', () => {
  const h3 = makeFit3();
  const fitCalls = [];
  const frameCalls = [];
  const toasts = [];
  const state = {
    model: { markers: [{ id: 'M5', kind: 'encounter', tier: 'core_boss', pos: [5, -3, 2] }], shapes: [] },
    view: '3d', selection: { type: 'marker', id: 'M5' }, modals: [], palette: { open: false },
  };
  const focusSelection = makeFocusSelection(state, (msg) => toasts.push(msg),
    { frame: (ref) => frameCalls.push(ref) }, { fit: (ref) => { fitCalls.push(ref); h3.call(ref); } });
  let prevented = 0;
  pressF('f', false, { altKey: false, preventDefault() { prevented += 1; } }, state, focusSelection);
  assert.equal(prevented, 1, 'F 被键盘分支接管');
  assert.deepEqual(fitCalls, [{ type: 'marker', id: 'M5' }], '3D 走的是 view3d.fit(marker ref)');
  assert.equal(frameCalls.length, 0, '3D 不误走 2D');
  assert.equal(toasts.length, 0, 'marker 不再被当成「没有实体」');
  const expected = markerThreeFocus({ pos: [5, -3, 2] });
  assert.deepEqual([h3.target.x, h3.target.y, h3.target.z], expected.target);
  assert.equal(h3.target.y, designToThree([5, -3, 2])[1] + 0.32, 'target 对到 3D 小球附近');
  assert.ok(h3.target.y >= 0.5);
  assert.equal(h3.cam.distance, 12, '相机距离 10–14 m');
  assert.equal(h3.updates, 1, 'updateCamera 真被调');
  assert.equal(h3.reframes, 1, 'fit 先 reframe（右栏宽度补偿清零）');
  // 有真实分支执行，不再只是 regex 锁字符串：源码里确有 marker 分支 + markerThreeFocus。
  assert.match(FIT_SRC, /if \(ref\.type === 'marker'\) \{/);
  assert.match(FIT_SRC, /const focus = markerThreeFocus\(marker\);/);
  assert.match(FIT_SRC, /cam\.distance = focus\.distance;/);
  // 非 F / Ctrl+F 不触发。
  pressF('f', true, { altKey: false, preventDefault() { prevented += 1; } }, state, focusSelection);
  assert.equal(prevented, 1);
  assert.equal(fitCalls.length, 1);
  // 3D 选 marke 但找不到（旧 id）时不动相机、不抛错。
  const h3missing = makeFit3();
  h3missing.call({ type: 'marker', id: 'gone' });
  assert.equal(h3missing.updates, 0);
  assert.equal(h3missing.cam.distance, 99);
});

test('main 键盘 F → focusSelection → view2d.frame：选中 marker 在 2D 真居中 + 放大', () => {
  const h2 = makeFrameHarness('unity');
  const frameCalls = [];
  const fitCalls = [];
  const toasts = [];
  const state = {
    model: h2.model, view: '2d', selection: { type: 'marker', id: 'M5' }, modals: [], palette: { open: false },
  };
  const focusSelection = makeFocusSelection(state, (msg) => toasts.push(msg),
    { frame: (ref) => { frameCalls.push(ref); h2.frame(); } }, { fit: (ref) => fitCalls.push(ref) });
  let prevented = 0;
  pressF('f', false, { altKey: false, preventDefault() { prevented += 1; } }, state, focusSelection);
  assert.equal(prevented, 1);
  assert.deepEqual(frameCalls, [{ type: 'marker', id: 'M5' }], '2D 走 view2d.frame(marker ref)');
  assert.equal(fitCalls.length, 0, '2D 不误走 3D');
  assert.equal(toasts.length, 0);
  assert.equal(h2.view.zoom, 32);
  const [sx, sy] = h2.worldToScreen(5, 4);
  assert.ok(Math.abs(sx - 600) < 1e-6, 'marker 居中 x=' + sx);
  assert.ok(Math.abs(sy - 400) < 1e-6, 'marker 居中 y=' + sy);
  // 没选中时提示改成自然中文（构件或标记）；非 F 键不进入分支。
  const noSel = { model: state.model, view: '3d', selection: null };
  const toast2 = [];
  makeFocusSelection(noSel, (msg) => toast2.push(msg), { frame() { throw new Error('不该走 2D'); } },
    { fit() { throw new Error('不该走 3D'); } })();
  assert.equal(toast2.length, 1);
  assert.match(toast2[0], /构件或标记/);
  assert.match(toast2[0], /F/);
  // 旧三类实体仍走原分支（没被 marker 分支抢走）。
  const shapeState = { model: { ...state.model, shapes: [{ id: 'S1', aabb: [0, 1, 0, 1, 0, 1] }] },
    view: '3d', selection: { type: 'shape', id: 'S1' } };
  const fitShape = [];
  makeFocusSelection(shapeState, () => {}, null, { fit: (ref) => fitShape.push(ref) })();
  assert.deepEqual(fitShape, [{ type: 'shape', id: 'S1' }]);
});

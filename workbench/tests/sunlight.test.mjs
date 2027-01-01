// 整关自然光（sunlight，2026-12-27）：数据口径、构建包一致、3D 预览映射、设置页与 LW_SHOT 意图图。
// 硬口径：工作台只作预览、不参与验收（验收只认 UE 截图）；不写工程级 BuildWhiteboxTool/标尺/自然光.json。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  SUNLIGHT_MODES, SUNLIGHT_PRESETS, SUNLIGHT_PARAM_KEYS, SUNLIGHT_UNVERIFIED_TEXT,
  SUNLIGHT_PREVIEW_PRESETS, SUNLIGHT_PREVIEW,
  sunlightParam, sunlightPackage, resolveSunlight, sunlightSunDirection, sunlightCompassVector,
  sunlightExposure, sunlightLighting, sunlightDraft, applySunlightDraft, rgbToHex, hexToRgb255,
} from '../src/shared/sunlight.js';
import { buildModel } from '../src/shared/model.js';
import { sunlightSettingsHtml, SUNLIGHT_FIELDS } from '../src/renderer/settingspage.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const V3 = read('../src/renderer/view3d.js');
const RENDERER = read('../src/renderer/main.js');
const SETTINGSPAGE = read('../src/renderer/settingspage.js');
const PALETTE = read('../src/renderer/palette.js');
const MAIN = read('../src/main/main.js');
const PRELOAD = read('../src/main/preload.js');
const CSS = read('../src/renderer/style.css');
const SUNLIGHT_SRC = read('../src/shared/sunlight.js');
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

function between(src, start, end) {
  const a = src.indexOf(start);
  assert.ok(a >= 0, '找不到 ' + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, '找不到 ' + end);
  return src.slice(a, b);
}

const FULL_CUSTOM = {
  mode: 'natural', preset: 'custom',
  sunAzimuthDeg: 210.5, sunElevationDeg: 35, skyIntensity: 1.4,
  skyColor: [200, 220, 255], exposureBias: -0.5, ambientFloor: 0.4,
};

test('缺省与坏值：mode 缺省 / 坏值 → uniform，preset 缺省 / 坏值 → day；natural 才开自然光', () => {
  assert.deepEqual(SUNLIGHT_MODES, ['uniform', 'natural']);
  assert.deepEqual(SUNLIGHT_PRESETS, ['day', 'night', 'custom']);
  const d = resolveSunlight(undefined);
  assert.equal(d.mode, 'uniform');
  assert.equal(d.preset, 'day');
  assert.equal(d.natural, false, '缺省 = 现行均匀受光');
  assert.equal(d.verified, true);
  assert.equal(resolveSunlight({ mode: 'bogus', preset: 'dusk' }).mode, 'uniform', '坏 mode → uniform');
  assert.equal(resolveSunlight({ mode: 'bogus', preset: 'dusk' }).preset, 'day', '坏 preset → day');
  const n = resolveSunlight({ mode: 'natural' });
  assert.equal(n.mode, 'natural');
  assert.equal(n.preset, 'day');
  assert.equal(n.natural, true, '只写 mode: natural → 继承 day（缺省）');
  assert.deepEqual(n.params, SUNLIGHT_PREVIEW_PRESETS.day, 'day 用预览基线，不读工程级文件');
  assert.deepEqual(resolveSunlight({ mode: 'natural', preset: 'night' }).params, SUNLIGHT_PREVIEW_PRESETS.night);
});

test('custom：六字段逐个取合法值、缺项退回预览基线；custom 恒为未验证', () => {
  const r = resolveSunlight(FULL_CUSTOM);
  assert.equal(r.unverified, true);
  assert.equal(r.verified, false, 'preset: custom 即自动未验证');
  assert.equal(r.complete, true);
  assert.deepEqual(r.params, {
    sunAzimuthDeg: 210.5, sunElevationDeg: 35, skyIntensity: 1.4,
    skyColor: [200, 220, 255], exposureBias: -0.5, ambientFloor: 0.4,
  });
  const partial = resolveSunlight({ mode: 'natural', preset: 'custom', sunAzimuthDeg: 999, skyColor: [1, 2] });
  assert.equal(partial.complete, false, '坏值 / 缺项 → 不完整');
  assert.equal(partial.params.sunAzimuthDeg, SUNLIGHT_PREVIEW_PRESETS.day.sunAzimuthDeg, '越界退回基线');
  assert.deepEqual(partial.params.skyColor, SUNLIGHT_PREVIEW_PRESETS.day.skyColor);
  // day / night 时六个显式字段一律忽略（写了也不生效）
  const ignored = resolveSunlight({ mode: 'natural', preset: 'night', sunAzimuthDeg: 12, skyIntensity: 9 });
  assert.deepEqual(ignored.params, SUNLIGHT_PREVIEW_PRESETS.night);
  assert.equal(ignored.unverified, false);
});

test('参数校验：区间与类型（sunlightParam 与构建包 / 校验器同口径）', () => {
  assert.equal(sunlightParam('sunAzimuthDeg', 0), 0);
  assert.equal(sunlightParam('sunAzimuthDeg', 360), 360);
  assert.equal(sunlightParam('sunAzimuthDeg', -1), null);
  assert.equal(sunlightParam('sunAzimuthDeg', 361), null);
  assert.equal(sunlightParam('sunElevationDeg', 90), 90);
  assert.equal(sunlightParam('sunElevationDeg', 91), null);
  assert.equal(sunlightParam('skyIntensity', 0), 0);
  assert.equal(sunlightParam('skyIntensity', 12345.6789), 12345.679, '不设上限，按 3 位小数');
  assert.equal(sunlightParam('skyIntensity', -0.1), null);
  assert.equal(sunlightParam('exposureBias', -10), -10);
  assert.equal(sunlightParam('exposureBias', 10), 10);
  assert.equal(sunlightParam('exposureBias', 10.5), null);
  assert.equal(sunlightParam('ambientFloor', 0.25), 0.25);
  assert.equal(sunlightParam('ambientFloor', 1.01), null);
  assert.deepEqual(sunlightParam('skyColor', [0, 128, 255]), [0, 128, 255]);
  assert.equal(sunlightParam('skyColor', [0, 128]), null, 'skyColor 必须三项');
  assert.equal(sunlightParam('skyColor', [0, 128, 256]), null);
  assert.equal(sunlightParam('skyColor', 'red'), null);
  // sunColor：与 skyColor 同款 [r,g,b] 0–255 数组
  assert.deepEqual(sunlightParam('sunColor', [150, 180, 255]), [150, 180, 255]);
  assert.deepEqual(sunlightParam('sunColor', [149.6, 180, 254.4]), [150, 180, 254], '非整数四舍五入成整数');
  assert.equal(sunlightParam('sunColor', [149.6, 180, 255.4]), null, '>255 非法（与 skyColor 同款）');
  assert.deepEqual(sunlightParam('sunColor', [0, 0, 0]), [0, 0, 0]);
  assert.deepEqual(sunlightParam('sunColor', [255, 255, 255]), [255, 255, 255]);
  assert.equal(sunlightParam('sunColor', [0, 128]), null, 'sunColor 必须三项');
  assert.equal(sunlightParam('sunColor', [0, 128, 256]), null);
  assert.equal(sunlightParam('sunColor', [-1, 0, 0]), null);
  assert.equal(sunlightParam('sunColor', 'red'), null);
  assert.equal(sunlightParam('sunColor', [true, 0, 0]), null);
  assert.equal(sunlightParam('sunColor', 5), null);
  assert.equal(sunlightParam('sunAzimuthDeg', '45'), null, '字符串不算数');
  // floorLight：≥ 0 不设上限；非法（负数 / 字符串 / 非有限数 / 布尔）→ null
  assert.equal(sunlightParam('floorLight', 0), 0);
  assert.equal(sunlightParam('floorLight', 1.5), 1.5);
  assert.equal(sunlightParam('floorLight', 12345.6789), 12345.679, '不设上限，按 3 位小数');
  for (const bad of [-0.1, '1.5', NaN, Infinity, [1.5], true, null]) {
    assert.equal(sunlightParam('floorLight', bad), null, JSON.stringify(bad));
  }
  // sunIntensity：≥ 0 不设上限；非法（负数 / 字符串 / 非有限数 / 布尔 / 数组）→ null
  assert.equal(sunlightParam('sunIntensity', 0), 0);
  assert.equal(sunlightParam('sunIntensity', 4), 4);
  assert.equal(sunlightParam('sunIntensity', 12345.6789), 12345.679, '不设上限，按 3 位小数');
  for (const bad of [-0.1, '4', NaN, Infinity, [4], true, null]) {
    assert.equal(sunlightParam('sunIntensity', bad), null, JSON.stringify(bad));
  }
});

test('floorLight：可选、仅 custom、缺省 0；非法不进 params；complete 只看六个必填字段', () => {
  // resolveSunlight：floorLight 缺了不算不完整；合法才带出；仅 custom
  const noFloor = resolveSunlight(FULL_CUSTOM);
  assert.equal(noFloor.complete, true, 'floorLight 缺了不算不完整');
  assert.equal('floorLight' in noFloor.params, false, '缺省不出现（= 0）');
  const withFloor = resolveSunlight({ ...FULL_CUSTOM, floorLight: 1.5 });
  assert.equal(withFloor.complete, true);
  assert.equal(withFloor.params.floorLight, 1.5);
  const badFloor = resolveSunlight({ ...FULL_CUSTOM, floorLight: -1 });
  assert.equal(badFloor.complete, true, 'floorLight 非法也不算不完整');
  assert.equal('floorLight' in badFloor.params, false);
  const dayFloor = resolveSunlight({ mode: 'natural', preset: 'day', floorLight: 1.5 });
  assert.deepEqual(dayFloor.params, SUNLIGHT_PREVIEW_PRESETS.day, 'day / night 忽略 floorLight');
  // 构建包口径：合法才写；不写就不出现；day / night 一律不写
  assert.equal(sunlightPackage({ ...FULL_CUSTOM, floorLight: 1.5 }).params.floorLight, 1.5);
  assert.equal('floorLight' in sunlightPackage(FULL_CUSTOM).params, false);
  for (const bad of [-1, '1.5', NaN, Infinity]) {
    assert.equal('floorLight' in sunlightPackage({ ...FULL_CUSTOM, floorLight: bad }).params, false, JSON.stringify(bad));
  }
  assert.equal(sunlightPackage({ ...FULL_CUSTOM, preset: 'day', floorLight: 1.5 }).params, undefined, 'day 不写 params');
  // 设置草稿：custom 带出已有 floorLight；写回时没给不写（老数据形状不变），给了才校验并写
  const draft = sunlightDraft({ mode: 'natural', preset: 'custom', ...FULL_CUSTOM, floorLight: 1.5 });
  assert.equal(draft.params.floorLight, 1.5);
  assert.equal('floorLight' in sunlightDraft(FULL_CUSTOM).params, false);
  const doc = {};
  let out = applySunlightDraft(doc, draft);
  assert.equal(out.ok, true);
  assert.equal(doc.sunlight.floorLight, 1.5);
  const doc2 = {};
  out = applySunlightDraft(doc2, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, skyColor: '#6496FF' } });
  assert.equal(out.ok, true);
  assert.equal('floorLight' in doc2.sunlight, false, '没给 floorLight 不写（缺省 0 = 现行行为）');
  out = applySunlightDraft(doc2, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, skyColor: '#6496FF', floorLight: -1 } });
  assert.equal(out.ok, false);
  assert.match(out.reason, /floorLight/);
});

test('sunIntensity：可选、仅 custom、缺省不写；不从预览基线继承；预览映射系数不变', () => {
  // 预览基线不带 sunIntensity；SUNLIGHT_PREVIEW.sunIntensity 映射系数保持不变
  assert.equal('sunIntensity' in SUNLIGHT_PREVIEW_PRESETS.day, false, '预览基线 day 不带 sunIntensity');
  assert.equal('sunIntensity' in SUNLIGHT_PREVIEW_PRESETS.night, false, '预览基线 night 不带 sunIntensity');
  assert.deepEqual(SUNLIGHT_PREVIEW.sunIntensity, { day: 2.1, night: 0.5, custom: 2.1 });
  // resolveSunlight：缺了不算不完整；缺省不出现（不从基线继承）；合法才带出；仅 custom
  const noSun = resolveSunlight(FULL_CUSTOM);
  assert.equal(noSun.complete, true, 'sunIntensity 缺了不算不完整');
  assert.equal('sunIntensity' in noSun.params, false, '缺省不出现（不写这个键）');
  const withSun = resolveSunlight({ ...FULL_CUSTOM, sunIntensity: 4 });
  assert.equal(withSun.complete, true);
  assert.equal(withSun.params.sunIntensity, 4);
  assert.equal(resolveSunlight({ ...FULL_CUSTOM, sunIntensity: 0 }).params.sunIntensity, 0, '0 是合法值');
  const badSun = resolveSunlight({ ...FULL_CUSTOM, sunIntensity: -1 });
  assert.equal(badSun.complete, true, 'sunIntensity 非法也不算不完整');
  assert.equal('sunIntensity' in badSun.params, false);
  for (const preset of ['day', 'night']) {
    const ignored = resolveSunlight({ mode: 'natural', preset, sunIntensity: 4 });
    assert.deepEqual(ignored.params, SUNLIGHT_PREVIEW_PRESETS[preset], preset + ' 忽略 sunIntensity');
  }
  // 预览光照映射不读 sunIntensity（系数保持不变，参数改了也不影响预览直射）
  const customBase = sunlightLighting(resolveSunlight(FULL_CUSTOM)).sunIntensity;
  const customSun = sunlightLighting(resolveSunlight({ ...FULL_CUSTOM, sunIntensity: 99 })).sunIntensity;
  assert.equal(customSun, customBase, '预览太阳直射不按 sunIntensity 参数改');
  // 构建包口径：合法才写；不写就不出现；day / night 一律不写
  assert.equal(sunlightPackage({ ...FULL_CUSTOM, sunIntensity: 4 }).params.sunIntensity, 4);
  assert.equal(sunlightPackage({ ...FULL_CUSTOM, sunIntensity: 4.12345 }).params.sunIntensity, 4.123);
  assert.equal('sunIntensity' in sunlightPackage(FULL_CUSTOM).params, false);
  for (const bad of [-1, '4', NaN, Infinity, true]) {
    assert.equal('sunIntensity' in sunlightPackage({ ...FULL_CUSTOM, sunIntensity: bad }).params, false, JSON.stringify(bad));
  }
  assert.equal(sunlightPackage({ ...FULL_CUSTOM, preset: 'night', sunIntensity: 4 }).params, undefined, 'night 不写 params');
  // 设置草稿：custom 带出已有 sunIntensity；写回时没给不写（老数据形状不变），给了才校验并写
  const draft = sunlightDraft({ mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunIntensity: 4 });
  assert.equal(draft.params.sunIntensity, 4);
  assert.equal('sunIntensity' in sunlightDraft(FULL_CUSTOM).params, false);
  assert.equal('sunIntensity' in sunlightDraft({ mode: 'natural', preset: 'night', sunIntensity: 4 }).params, false, 'day / night 草稿不带 sunIntensity');
  const doc = {};
  let out = applySunlightDraft(doc, draft);
  assert.equal(out.ok, true);
  assert.equal(doc.sunlight.sunIntensity, 4);
  const doc2 = {};
  out = applySunlightDraft(doc2, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, skyColor: '#6496FF' } });
  assert.equal(out.ok, true);
  assert.equal('sunIntensity' in doc2.sunlight, false, '没给 sunIntensity 不写（缺省 = 保持引擎默认）');
  out = applySunlightDraft(doc2, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, skyColor: '#6496FF', sunIntensity: -1 } });
  assert.equal(out.ok, false);
  assert.match(out.reason, /sunIntensity/);
});

test('sunColor：可选、仅 custom、缺省不写；不从预览基线继承；预览映射系数不变', () => {
  // 预览基线不带 sunColor；SUNLIGHT_PREVIEW.sunColor 保持不变、不读参数
  assert.equal('sunColor' in SUNLIGHT_PREVIEW_PRESETS.day, false, '预览基线 day 不带 sunColor');
  assert.equal('sunColor' in SUNLIGHT_PREVIEW_PRESETS.night, false, '预览基线 night 不带 sunColor');
  assert.deepEqual(SUNLIGHT_PREVIEW.sunColor, [255, 244, 224]);
  // resolveSunlight：缺了不算不完整；缺省不出现（不从基线继承）；合法才带出；仅 custom
  const noSunColor = resolveSunlight(FULL_CUSTOM);
  assert.equal(noSunColor.complete, true, 'sunColor 缺了不算不完整');
  assert.equal('sunColor' in noSunColor.params, false, '缺省不出现（不写这个键）');
  const withSunColor = resolveSunlight({ ...FULL_CUSTOM, sunColor: [150, 180, 255] });
  assert.equal(withSunColor.complete, true);
  assert.deepEqual(withSunColor.params.sunColor, [150, 180, 255]);
  assert.deepEqual(resolveSunlight({ ...FULL_CUSTOM, sunColor: [149.6, 180, 254.4] }).params.sunColor, [150, 180, 254]);
  const badSunColor = resolveSunlight({ ...FULL_CUSTOM, sunColor: [300, 0, 0] });
  assert.equal(badSunColor.complete, true, 'sunColor 非法也不算不完整');
  assert.equal('sunColor' in badSunColor.params, false);
  for (const preset of ['day', 'night']) {
    const ignored = resolveSunlight({ mode: 'natural', preset, sunColor: [150, 180, 255] });
    assert.deepEqual(ignored.params, SUNLIGHT_PREVIEW_PRESETS[preset], preset + ' 忽略 sunColor');
  }
  // 预览光照映射不读 sunColor（固定系数，参数改了也不影响预览直射颜色）
  const customBase = sunlightLighting(resolveSunlight(FULL_CUSTOM)).sunColor;
  const customSunColor = sunlightLighting(resolveSunlight({ ...FULL_CUSTOM, sunColor: [150, 180, 255] })).sunColor;
  assert.deepEqual(customSunColor, customBase, '预览太阳颜色不按 sunColor 参数改');
  assert.deepEqual(customBase, [255, 244, 224]);
  // 构建包口径：合法才写；不写就不出现；day / night 一律不写
  assert.deepEqual(sunlightPackage({ ...FULL_CUSTOM, sunColor: [150, 180, 255] }).params.sunColor, [150, 180, 255]);
  assert.equal('sunColor' in sunlightPackage(FULL_CUSTOM).params, false);
  for (const bad of [[300, 0, 0], [-1, 0, 0], [0, 0], 'white', true, 5]) {
    assert.equal('sunColor' in sunlightPackage({ ...FULL_CUSTOM, sunColor: bad }).params, false, JSON.stringify(bad));
  }
  assert.equal(sunlightPackage({ ...FULL_CUSTOM, preset: 'night', sunColor: [150, 180, 255] }).params, undefined, 'night 不写 params');
  // 设置草稿：custom 带出已有 sunColor；写回时没给不写（老数据形状不变），给了才校验并写
  const draft = sunlightDraft({ mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunColor: [150, 180, 255] });
  assert.deepEqual(draft.params.sunColor, [150, 180, 255]);
  assert.equal('sunColor' in sunlightDraft(FULL_CUSTOM).params, false);
  assert.equal('sunColor' in sunlightDraft({ mode: 'natural', preset: 'night', sunColor: [150, 180, 255] }).params, false, 'day / night 草稿不带 sunColor');
  const doc = {};
  let out = applySunlightDraft(doc, draft);
  assert.equal(out.ok, true);
  assert.deepEqual(doc.sunlight.sunColor, [150, 180, 255]);
  const doc2 = {};
  out = applySunlightDraft(doc2, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, skyColor: '#6496FF' } });
  assert.equal(out.ok, true);
  assert.equal('sunColor' in doc2.sunlight, false, '没给 sunColor 不写（缺省 = 保持引擎默认白）');
  out = applySunlightDraft(doc2, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, skyColor: '#6496FF', sunColor: [300, 0, 0] } });
  assert.equal(out.ok, false);
  assert.match(out.reason, /sunColor/);
});

test('构建包口径：缺省 / 空对象 / 非对象 → null；非空才进包（非空才进 packageHash）', () => {
  for (const empty of [undefined, null, {}, [], 'natural', 3]) {
    assert.equal(sunlightPackage(empty), null, JSON.stringify(empty));
  }
  assert.deepEqual(sunlightPackage({ mode: 'natural', preset: 'day' }), {
    mode: 'natural', preset: 'day', verified: true,
  });
  assert.deepEqual(sunlightPackage({ mode: 'natural', preset: 'night' }), {
    mode: 'natural', preset: 'night', verified: true,
  });
  assert.deepEqual(sunlightPackage({ mode: 'bogus', preset: 'bogus' }), {
    mode: 'uniform', preset: 'day', verified: true,
  });
  assert.deepEqual(sunlightPackage({ mode: 'natural', preset: 'day', sunAzimuthDeg: 10 }), {
    mode: 'natural', preset: 'day', verified: true,
  }, 'day / night 时六个显式字段不写进 params');
  const custom = sunlightPackage(FULL_CUSTOM);
  assert.equal(custom.verified, false);
  assert.deepEqual(custom.params, {
    sunAzimuthDeg: 210.5, sunElevationDeg: 35, skyIntensity: 1.4,
    skyColor: [200, 220, 255], exposureBias: -0.5, ambientFloor: 0.4,
  });
  const partial = sunlightPackage({ mode: 'natural', preset: 'custom', sunAzimuthDeg: 400, skyIntensity: 2 });
  assert.deepEqual(partial, { mode: 'natural', preset: 'custom', verified: false, params: { skyIntensity: 2 } }, '只写合法字段');
  assert.equal(sunlightPackage({ mode: 'natural', preset: 'custom' }).params, undefined, '一个合法字段都没有 → 不写 params');
  // 可选 floorLight：合法才进 params；不写 / 非法都不出现
  assert.equal(sunlightPackage({ ...FULL_CUSTOM, floorLight: 1.23456 }).params.floorLight, 1.235);
  assert.equal('floorLight' in sunlightPackage({ mode: 'natural', preset: 'custom', skyIntensity: 2 }).params, false);
  assert.equal(sunlightPackage({ ...FULL_CUSTOM, preset: 'day', floorLight: 1.5 }).params, undefined);
});

test('跨语言：JS 的 sunlightPackage 与 Python build_package.sunlight 逐字段一致（源脚本）', () => {
  const payloads = [
    undefined, null, {}, { mode: 'natural' }, { mode: 'natural', preset: 'night' }, { mode: 'uniform', preset: 'day' },
    { mode: 'bogus', preset: 'dusk' }, FULL_CUSTOM,
    { mode: 'natural', preset: 'custom', sunAzimuthDeg: 400, skyIntensity: 2, skyColor: [1, 2, 3] },
    { mode: 'natural', preset: 'day', sunAzimuthDeg: 10, skyIntensity: 3 },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, floorLight: 1.5 },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, floorLight: 0 },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, floorLight: -1 },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, floorLight: '1.5' },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM },
    { ...FULL_CUSTOM, preset: 'day', floorLight: 1.5 },
    { mode: 'natural', preset: 'night', floorLight: 1.5 },
  ];
  const script = [
    'import json, sys',
    'sys.path.insert(0, sys.argv[1])',
    'import build_package as bp',
    'docs = json.loads(sys.stdin.read())',
    'print(json.dumps([bp.sunlight(d) for d in docs], ensure_ascii=False))',
  ].join('\n');
  for (const dir of ['scripts']) {
    const docs = payloads.map((p) => (p === undefined ? {} : { sunlight: p }));
    const py = JSON.parse(execFileSync('python', ['-c', script, dir], {
      cwd: REPO_ROOT, input: JSON.stringify(docs), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    }));
    docs.forEach((doc, i) => {
      assert.deepEqual(sunlightPackage(doc.sunlight), py[i], `${dir} · ${JSON.stringify(doc.sunlight)}`);
    });
  }
  // sunIntensity：只比对源脚本 scripts（打包副本 runtime/scripts 在打包时自动重建，不入仓库）
  const sunPayloads = [
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunIntensity: 4 },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunIntensity: 0 },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunIntensity: -1 },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunIntensity: '4' },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM },
    { ...FULL_CUSTOM, preset: 'night', sunIntensity: 4 },
  ];
  const sunDocs = sunPayloads.map((p) => ({ sunlight: p }));
  const sunPy = JSON.parse(execFileSync('python', ['-c', script, 'scripts'], {
    cwd: REPO_ROOT, input: JSON.stringify(sunDocs), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  }));
  sunDocs.forEach((doc, i) => {
    assert.deepEqual(sunlightPackage(doc.sunlight), sunPy[i], `sunIntensity · ${JSON.stringify(doc.sunlight)}`);
  });
  // sunColor：源脚本 scripts 已支持；打包副本 workbench/runtime/scripts 本轮不动（另行排批），这里只对源脚本比对
  const colorPayloads = [
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunColor: [150, 180, 255] },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunColor: [149.6, 180, 254.4] },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunColor: [0, 0, 0] },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunColor: [-1, 0, 0] },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunColor: [0, 0] },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM, sunColor: 'white' },
    { mode: 'natural', preset: 'custom', ...FULL_CUSTOM },
    { ...FULL_CUSTOM, preset: 'night', sunColor: [150, 180, 255] },
    { mode: 'natural', preset: 'day', sunColor: [150, 180, 255] },
  ];
  const colorDocs = colorPayloads.map((p) => ({ sunlight: p }));
  const colorPy = JSON.parse(execFileSync('python', ['-c', script, 'scripts'], {
    cwd: REPO_ROOT, input: JSON.stringify(colorDocs), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  }));
  colorDocs.forEach((doc, i) => {
    assert.deepEqual(sunlightPackage(doc.sunlight), colorPy[i], `sunColor · ${JSON.stringify(doc.sunlight)}`);
  });
});

test('太阳方向：0° = +X、逆时针为正；90° = 头顶；高度 0 = 地平线', () => {
  const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-9, `${label}: ${a} vs ${b}`);
  const east = sunlightSunDirection({ sunAzimuthDeg: 0, sunElevationDeg: 0 });
  near(east[0], 1, '方位 0 高度 0 → +X');
  near(east[1], 0, 'Y');
  near(east[2], 0, 'Z');
  const north = sunlightSunDirection({ sunAzimuthDeg: 90, sunElevationDeg: 0 });
  near(north[0], 0, '方位 90 → +Y（逆时针）');
  near(north[1], 1, 'Y');
  const west = sunlightSunDirection({ sunAzimuthDeg: 180, sunElevationDeg: 0 });
  near(west[0], -1, '方位 180 → -X');
  const top = sunlightSunDirection({ sunAzimuthDeg: 33, sunElevationDeg: 90 });
  near(top[0], 0, '高度 90 → 头顶 X');
  near(top[1], 0, '头顶 Y');
  near(top[2], 1, '头顶 Z');
  const mid = sunlightSunDirection({ sunAzimuthDeg: 45, sunElevationDeg: 45 });
  near(Math.hypot(mid[0], mid[1], mid[2]), 1, '单位向量');
  near(mid[2], Math.SQRT1_2, 'Z = sin(45°)');
  // 罗盘：方位角 → 表盘向量（右 = +X、上 = +Y）
  const c0 = sunlightCompassVector(0);
  near(c0[0], 1, '罗盘 +X');
  const c90 = sunlightCompassVector(90);
  near(c90[0], 0, '罗盘 90 X');
  near(c90[1], 1, '罗盘 90 → +Y');
});

test('天光 / 曝光 / 环境光下限按参数映射；阴影区必有底光（绝不出现 0 环境光）', () => {
  assert.equal(sunlightExposure(0), 1);
  assert.equal(sunlightExposure(1), 2, 'EV +1 = 曝光 ×2');
  assert.equal(sunlightExposure(-1), 0.5);
  assert.equal(sunlightExposure(99), Math.pow(2, 10), '夹在 −10–10 EV');
  assert.equal(sunlightExposure(-99), Math.pow(2, -10));

  const day = sunlightLighting(resolveSunlight({ mode: 'natural', preset: 'day' }));
  const night = sunlightLighting(resolveSunlight({ mode: 'natural', preset: 'night' }));
  assert.equal(day.skyIntensity, SUNLIGHT_PREVIEW_PRESETS.day.skyIntensity, '天光强度 = skyIntensity × 系数');
  assert.deepEqual(day.skyColor, SUNLIGHT_PREVIEW_PRESETS.day.skyColor, '天光颜色 = skyColor');
  assert.equal(night.exposure, sunlightExposure(SUNLIGHT_PREVIEW_PRESETS.night.exposureBias), '夜晚曝光按 exposureBias');
  assert.ok(day.sunIntensity > night.sunIntensity, '白天直射强于夜晚');

  // 自定义：天光 / 曝光 / 环境光下限直接按参数走
  const custom = sunlightLighting(resolveSunlight({
    ...FULL_CUSTOM, skyIntensity: 2.5, exposureBias: 2, ambientFloor: 1,
  }));
  assert.equal(custom.skyIntensity, 2.5 * SUNLIGHT_PREVIEW.skyScale);
  assert.equal(custom.exposure, 4, 'EV +2 = ×4');
  assert.ok(Math.abs(custom.ambientIntensity - SUNLIGHT_PREVIEW.ambientMax) < 1e-9, 'ambientFloor = 1 → 环境光上限');
  const dark = sunlightLighting(resolveSunlight({
    ...FULL_CUSTOM, skyIntensity: 0, exposureBias: 0, ambientFloor: 0, sunElevationDeg: 0,
  }));
  // 天光不遮蔽 + 整关级环境光下限：参数全给 0 时预览仍留底光（防死黑硬前提），阴影区不会渲染成死黑。
  assert.ok(dark.ambientIntensity >= SUNLIGHT_PREVIEW.ambientMin, 'ambientFloor = 0 也留着预览保底环境光');
  assert.ok(dark.ambientIntensity > 0);
  assert.ok(SUNLIGHT_PREVIEW.ambientMin > 0, '预览保底必须严格大于 0');
  // 高度越低，直射越弱（贴地时最弱但仍在）
  const low = sunlightLighting(resolveSunlight({ ...FULL_CUSTOM, sunElevationDeg: 1 })).sunIntensity;
  const high = sunlightLighting(resolveSunlight({ ...FULL_CUSTOM, sunElevationDeg: 89 })).sunIntensity;
  assert.ok(high > low && low > 0, '太阳直射随高度角变强，且低角度仍有直射');
  // 太阳光颜色是暖白（不是纯白）
  assert.ok(day.sunColor[0] >= day.sunColor[2], '太阳直射偏暖');
});

test('设置草稿 ↔ level.json：只写当前关卡的 sunlight、不写 verified、不碰工程级文件', () => {
  assert.equal(rgbToHex([214, 231, 255]), '#D6E7FF');
  assert.deepEqual(hexToRgb255('#d6e7ff'), [214, 231, 255]);
  assert.equal(hexToRgb255('red'), null);

  // 缺省 → uniform / day 草稿
  const base = sunlightDraft(null);
  assert.equal(base.mode, 'uniform');
  assert.equal(base.preset, 'day');
  assert.equal(base.params.skyColor, rgbToHex(SUNLIGHT_PREVIEW_PRESETS.day.skyColor));

  // uniform + day 存回去 = 缺省：删键（老关卡一个字节都不多）
  const doc = {};
  let out = applySunlightDraft(doc, { mode: 'uniform', preset: 'day', params: base.params });
  assert.equal(out.ok, true);
  assert.equal(out.removed, true);
  assert.equal(Object.prototype.hasOwnProperty.call(doc, 'sunlight'), false, 'uniform + day = 缺省，不写这个键');

  // natural + day：只写 mode / preset，六个显式字段不写
  out = applySunlightDraft(doc, { mode: 'natural', preset: 'day', params: base.params });
  assert.equal(out.ok, true);
  assert.equal(out.unverified, false);
  assert.deepEqual(doc.sunlight, { mode: 'natural', preset: 'day' });

  // natural + custom：写六字段；不写 verified（custom 即自动未验证）
  out = applySunlightDraft(doc, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, skyColor: '#6496FF' } });
  assert.equal(out.ok, true);
  assert.equal(out.unverified, true);
  assert.deepEqual(doc.sunlight, {
    mode: 'natural', preset: 'custom',
    sunAzimuthDeg: 210.5, sunElevationDeg: 35, skyIntensity: 1.4,
    skyColor: [100, 150, 255], exposureBias: -0.5, ambientFloor: 0.4,
  });
  assert.equal('verified' in doc.sunlight, false, '未验证不另存字段（数据模型口径）');
  // 写回的关卡数据再读出来，仍是 custom（未验证）
  assert.equal(resolveSunlight(doc.sunlight).unverified, true);

  // 坏值不落盘、给出原因
  const before = JSON.stringify(doc);
  out = applySunlightDraft(doc, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, sunElevationDeg: 120 } });
  assert.equal(out.ok, false);
  assert.match(out.reason, /sunElevationDeg/);
  assert.equal(JSON.stringify(doc), before, '校验不过不改数据');
  out = applySunlightDraft(doc, { mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, exposureBias: NaN } });
  assert.equal(out.ok, false, '空 / 非法数字不落盘');
  out = applySunlightDraft(null, base);
  assert.equal(out.ok, false, '没有打开的关卡 → 不写');
});

test('shared/sunlight.js 与设置落盘都不读写工程级 自然光.json（工作台只写 level.json.sunlight）', () => {
  assert.doesNotMatch(SUNLIGHT_SRC, /from 'node:fs'|require\(|writeFile|readFile|ipcRenderer|window\./i, '纯逻辑模块不碰文件系统 / Electron');
  const apply = between(RENDERER, 'function applySunlightSettings() {', '/** LW_SHOT 自动截图（主进程 captureShots）用的预览开关');
  assert.doesNotMatch(apply, /writeFile|api\.save|自然光\.json/, '设置落盘只改内存里的关卡数据，不写工程级文件');
  assert.match(apply, /applySunlightDraft\(state\.doc, draft\)/);
  assert.match(apply, /state\.dirty = true;/);
  assert.match(RENDERER, /window\.__lwPreviewSunlight = setSunlightPreview;/);
});

test('设置页：mode / preset / 六字段可改；preset = custom 明写「未验证（需回标尺关重验）」', () => {
  const customHtml = sunlightSettingsHtml({ mode: 'natural', preset: 'custom', params: { ...FULL_CUSTOM, skyColor: '#6496FF' } });
  assert.match(customHtml, /data-settings-page="sunlight"/);
  assert.match(customHtml, /data-setting="sunlight\.mode"/);
  assert.match(customHtml, /data-setting="sunlight\.preset"/);
  assert.match(customHtml, /option value="natural" selected/, 'natural 选中');
  assert.match(customHtml, /option value="custom" selected/, 'custom 选中');
  assert.ok(customHtml.includes(SUNLIGHT_UNVERIFIED_TEXT), 'custom 页面明写未验证文案：' + SUNLIGHT_UNVERIFIED_TEXT);
  assert.match(customHtml, /未验证（需回标尺关重验）/);
  assert.match(customHtml, /data-sunlight-status="custom"/);
  assert.match(customHtml, /data-sunlight-custom="on"/);
  for (const key of ['sunAzimuthDeg', 'sunElevationDeg', 'skyIntensity', 'skyColor', 'exposureBias', 'ambientFloor']) {
    assert.match(customHtml, new RegExp(`data-setting="sunlight\\.${key}"`), '缺字段 ' + key);
  }
  assert.equal((customHtml.match(/ disabled/g) || []).length, 0, 'custom 时六字段都可改');
  assert.match(customHtml, /data-setting="sunlight\.skyColor" value="#6496FF"/);

  // 非 custom：六字段禁用（不生效），提示继承工程级已验证参数，不出现未验证文案
  for (const preset of ['day', 'night']) {
    const html = sunlightSettingsHtml({ mode: 'natural', preset, params: SUNLIGHT_PREVIEW_PRESETS[preset] });
    assert.equal(html.includes(SUNLIGHT_UNVERIFIED_TEXT), false, preset + ' 不该出现「未验证（需回标尺关重验）」文案');
    assert.doesNotMatch(html, /data-sunlight-status="custom"/, preset + ' 不该亮未验证状态条');
    assert.match(html, new RegExp('option value="' + preset + '" selected'));
    assert.match(html, /data-sunlight-status="preset"/);
    assert.match(html, /继承工程级已验证参数/);
    assert.match(html, /data-sunlight-custom="off"/);
    assert.equal((html.match(/ disabled/g) || []).length, 6, preset + ' 时六个显式字段禁用');
  }
  assert.equal(SUNLIGHT_FIELDS.length, 5, '五个数值字段 + 一个颜色字段');
  for (const field of SUNLIGHT_FIELDS) {
    assert.match(SETTINGSPAGE, new RegExp(`key: '${field.key}'`));
  }
  assert.match(SETTINGSPAGE, /不参与验收（验收只认 UE 截图）/);
  assert.match(SETTINGSPAGE, /不改工程级 BuildWhiteboxTool\/标尺\/自然光\.json/);
});

test('设置页接线：入口（菜单 / 命令面板 / 弹窗）、草稿读写、写回关卡后重画 3D', () => {
  assert.match(MAIN, /id: 'sunlight-settings',\s+label: '自然光…'/);
  assert.match(MAIN, /webContents\.send\('menu:sunlight'\)/);
  assert.match(PRELOAD, /\['menu:sunlight', null\]/);
  assert.match(RENDERER, /if \(channel === 'menu:sunlight'\) openSunlightSettings\(\);/);
  assert.match(PALETTE, /id: 'cmd-sunlight-settings', run: 'sunlight-settings', label: '自然光…'/);
  assert.match(RENDERER, /case 'sunlight-settings': openSunlightSettings\(\); break;/);

  assert.match(RENDERER, /function openSunlightSettings\(\) \{\s+if \(!state\.doc\) \{[\s\S]*?const draft = \{ kind: 'sunlight', \.\.\.sunlightDraft\(state\.doc\.sunlight\) \};/);
  assert.match(RENDERER, /id: 'sunlight-settings',\s+title: '自然光'/);
  assert.match(RENDERER, /body: sunlightSettingsHtml\(draft\)/);
  assert.match(RENDERER, /\{ choice: 'reset', label: '恢复缺省（均匀受光）' \}/);
  assert.match(RENDERER, /\{ choice: 'cancel', label: '取消' \}/);
  assert.match(RENDERER, /\{ choice: 'apply', label: '应用到关卡', kind: 'primary' \}/);
  assert.match(RENDERER, /if \(choice === 'apply'\) applySunlightSettings\(\);/);
  assert.match(RENDERER, /if \(draft\.kind === 'sunlight'\) \{[\s\S]*?draft\.mode = base\.mode;[\s\S]*?draft\.preset = base\.preset;/);
  // 草稿输入：mode / preset 枚举、六字段数字、色块转 #rrggbb
  const setVal = between(RENDERER, 'function setSettingsValue(draft, path, raw) {', '// ---------- 模型与渲染 ----------');
  assert.match(setVal, /if \(draft\.kind === 'sunlight'\) \{/);
  assert.match(setVal, /if \(key === 'mode'\) \{ if \(SUNLIGHT_MODES\.includes\(raw\)\) draft\.mode = raw; return; \}/);
  assert.match(setVal, /if \(key === 'preset'\) \{ if \(SUNLIGHT_PRESETS\.includes\(raw\)\) draft\.preset = raw; return; \}/);
  assert.match(setVal, /if \(key === 'skyColor'\) \{ const hex = colorToHex\(raw\); if \(hex\) draft\.params\.skyColor = hex; return; \}/);
  assert.match(setVal, /if \(SUNLIGHT_PARAM_KEYS\.includes\(key\)\) \{\s+draft\.params\[key\] = String\(raw\)\.trim\(\) === '' \? NaN : Number\(raw\);/);
  // 切 preset / mode 时重画弹窗正文（六字段可用状态 + 未验证提示跟着变）
  assert.match(RENDERER, /function refreshSettingsDraftModal\(\) \{[\s\S]*?modal\.body = draft\.kind === 'sunlight'[\s\S]*?sunlightSettingsHtml\(draft\)/);
  assert.match(RENDERER, /if \(state\.settingsDraft\.kind === 'sunlight'\s*\n?\s*&& \(el\.dataset\.setting === 'sunlight\.preset' \|\| el\.dataset\.setting === 'sunlight\.mode'\)\) \{\s*\n?\s*refreshSettingsDraftModal\(\);/);
  assert.match(RENDERER, /if \(draft\.kind === 'sunlight'\) return 'sunlight-settings';/);
  // 应用后重画 3D（rebuild → refresh3dAfterRebuild → renderAll），并提示未验证
  assert.match(RENDERER, /function applySunlightSettings\(\) \{[\s\S]*?snapshot\(\);[\s\S]*?applySunlightDraft\(state\.doc, draft\)[\s\S]*?rebuild\(\);[\s\S]*?refresh3dAfterRebuild\(\);[\s\S]*?renderAll\(\);/);
  assert.match(RENDERER, /自然光已应用：本关覆盖（未验证，需回标尺关重验）/);
});

test('3D 预览映射：natural 才开阴影 / 色调映射 / 天光；uniform（缺省）一个字都不改', () => {
  // 现行均匀受光的三盏灯 + 数值原样保留
  assert.match(V3, /const UNIFORM_LIGHTING = \{\s*\n\s*hemiSky: 0xdfe9ff, hemiGround: 0x2a2f36, hemi: 1\.15,\s*\n\s*sunColor: 0xffffff, sun: 1\.35, sunPos: \[40, 90, 30\],\s*\n\s*fillColor: 0x6f88ff, fill: 0\.35, fillPos: \[-50, 30, -40\],/);
  assert.match(V3, /import \{ resolveSunlight, sunlightLighting \} from '\.\.\/shared\/sunlight\.js';/);
  // 渲染器构造没被改（uniform 下不碰色调映射 / 阴影）
  assert.match(V3, /const renderer = new THREE\.WebGLRenderer\(\{ antialias: true, alpha: false \}\);/);
  const apply = between(V3, '  function applySunlight() {', '  const shapesGroup = new THREE.Group();');
  assert.match(apply, /if \(!natural\) \{\s*\n\s*if \(sunlightApplied\) \{\s*\n\s*resetUniformLighting\(\);/);
  assert.match(apply, /sunCompass\.hidden = true;\s*\n\s*return;/, 'uniform：不启用阴影 / 不改色调');
  assert.match(apply, /mesh\.material\.needsUpdate = true;/, '阴影开关变了要重编译受光材质（否则 three 不出阴影）');
  assert.match(apply, /if \(!sunlightApplied\) \{\s*\n\s*for \(const mesh of litMeshes\) mesh\.material\.needsUpdate = true;/);
  assert.match(apply, /obj\.castShadow = natural;/, '网格投影 / 受影跟 natural 走');
  assert.match(apply, /obj\.receiveShadow = natural;/);
  assert.match(apply, /renderer\.shadowMap\.enabled = true;/);
  assert.match(apply, /renderer\.toneMapping = THREE\.ACESFilmicToneMapping;/);
  assert.match(apply, /renderer\.toneMappingExposure = light\.exposure;/, '曝光按 exposureBias 映射');
  assert.match(apply, /sun\.castShadow = true;/, '太阳方向光投影');
  assert.match(apply, /const dir = designToThree\(light\.direction\);/, '太阳按方位 / 高度摆位');
  assert.match(apply, /sun\.position\.set\(cx \+ \(dir\[0\] \/ len\) \* distance/, '太阳位姿 = 模型中心 + 朝太阳方向 × 距离');
  assert.match(apply, /sun\.intensity = light\.sunIntensity;/);
  assert.match(apply, /hemi\.intensity = light\.skyIntensity;/, '天光强度按 skyIntensity');
  assert.match(apply, /hemi\.color\.setRGB\(light\.skyColor\[0\] \/ 255/, '天光颜色按 skyColor');
  assert.match(apply, /ambient\.intensity = light\.ambientIntensity;/, '整关级环境光下限');
  assert.match(apply, /fill\.intensity = 0;/, '自然光下停掉蓝色补光');
  assert.match(apply, /sun\.shadow\.mapSize\.set\(light\.shadowMapSize, light\.shadowMapSize\);/);
  assert.match(apply, /shadowCam\.left = -radius; shadowCam\.right = radius;/, '阴影相机覆盖整关包围盒');
  // 天光不遮蔽：环境光 / 半球光永不被遮挡（只有直射太阳光投影）
  assert.match(between(V3, '  /** 自然光：按 sunAzimuthDeg', '  function applySunlight() {'), /天光不遮蔽（硬前提）/);
  assert.match(V3, /const ambient = new THREE\.AmbientLight\(0xffffff, 0\);\s*\n  scene\.add\(ambient\);/);
  // 复位回均匀受光
  const reset = between(V3, '  function resetUniformLighting() {', '  /** 自然光：按 sunAzimuthDeg');
  assert.match(reset, /renderer\.shadowMap\.enabled = false;/);
  assert.match(reset, /renderer\.toneMapping = THREE\.NoToneMapping;/);
  assert.match(reset, /renderer\.toneMappingExposure = 1;/);
  assert.match(reset, /hemi\.color\.setHex\(UNIFORM_LIGHTING\.hemiSky\);/);
  assert.match(reset, /sun\.castShadow = false;/);
  assert.match(reset, /ambient\.intensity = 0;/);
  assert.match(reset, /sunCompass\.hidden = true;/);
  // 全仓只有这两处改阴影开关 / 色调映射
  assert.equal((V3.match(/renderer\.shadowMap\.enabled/g) || []).length, 2, '只有 natural 开、复位关');
  assert.equal((V3.match(/renderer\.toneMapping =/g) || []).length, 2, '只有 natural 设 ACES、复位回 NoToneMapping');
  // 建模型时调用
  assert.match(V3, /if \(!model\) \{ applySunlight\(\); buildAxisGizmoDom\(\); updateCamera\(\); return; \}/);
  assert.match(V3, /    buildPreview\(\);\s*\n    \/\/ 自然光：所有受光网格都建好后按 sunlight 摆太阳 \/ 天光 \/ 曝光[\s\S]{0,60}\n    applySunlight\(\);/);
  // 模型带出 sunlight（视图只读模型，不读工程级文件）
  assert.match(read('../src/shared/model.js'), /sunlight: resolveSunlight\(doc && doc\.sunlight\)/);
  const model = buildModel({ schema: 'level-whitebox/1', meta: { levelId: 'S1' }, sunlight: { mode: 'natural', preset: 'night' } });
  assert.equal(model.sunlight.mode, 'natural');
  assert.equal(model.sunlight.preset, 'night');
  assert.equal(buildModel({ schema: 'level-whitebox/1', meta: { levelId: 'S1' } }).sunlight.mode, 'uniform', '缺省 = uniform');
});

test('角落太阳罗盘：只在 natural 出现，暖黄箭头按方位角转，读数含方位与高度', () => {
  assert.match(V3, /sunCompass\.className = 'sun-compass';/);
  assert.match(V3, /sunCompass\.hidden = true;/);
  assert.match(V3, /host\.appendChild\(sunCompass\);/);
  assert.match(V3, /sunCompassArrow\.setAttribute\('transform', `rotate\(\$\{-az\}\)`\);/, '方位角逆时针为正 → SVG 顺时针取负');
  assert.match(V3, /sunCompassReadout\.textContent = `方位 \$\{az\}°\\n高度 \$\{el\}°`;/);
  assert.match(V3, /sunCompass\.title = .*只作预览，不参与验收/);
  const upd = between(V3, '  function updateSunCompass(resolved) {', '  const scene = new THREE.Scene();');
  assert.doesNotMatch(upd, /innerHTML/, '读数只写文本，不拼 HTML');
  // 主题两套都有罗盘用的两个强调色，且和底色分得开
  for (const block of [between(CSS, '\n:root {', '\nhtml[data-theme="light"] {'), between(CSS, '\nhtml[data-theme="light"] {', '\n* { box-sizing: border-box; }')]) {
    assert.match(block, /--canvas-sun: #[0-9A-Fa-f]{6};/);
    assert.match(block, /--canvas-goal: #[0-9A-Fa-f]{6};/);
  }
  assert.match(CSS, /\.canvas3d \.sun-compass \{[\s\S]{0,300}top: 136px; right: 12px;/, '挂在坐标轴角标正下方（右上角）');
  assert.match(CSS, /\.canvas3d \.sun-compass\[hidden\] \{ display: none; \}/);
  assert.match(CSS, /\.canvas3d \.sun-compass-arrow line \{ stroke: var\(--canvas-sun\);/, '箭头走暖黄');
  assert.match(CSS, /\.canvas3d \.sun-compass \{[\s\S]{0,400}pointer-events: none;/, '纯显示，不吃指针');
  assert.doesNotMatch(CSS, /\.sun-compass[^}]*font-size:/, '字号只用 --fs-* 变量');
});

test('引导目标高亮描边：role = goal 的子节点走 --canvas-goal，只在 natural 预览下画', () => {
  assert.match(V3, /function goalInk\(\) \{ return ink\('goal'\) \|\| ink\('guide'\) \|\| ink\('fg'\) \|\| ink\('accent'\); \}/);
  assert.match(RENDERER, /sun: read\('--canvas-sun'\),\s*\n\s*goal: read\('--canvas-goal'\),/, 'canvasPalette 带出两个强调色');
  assert.match(V3, /function paintGuideGoals\(group, guide\) \{/);
  const paint = between(V3, '  function paintGuideGoals(group, guide) {', '  /** 清掉引导层');
  assert.match(paint, /if \(!child \|\| child\.role !== 'goal'\) continue;/, '只描 goal 角色的子节点');
  assert.match(paint, /const color = goalInk\(\);/);
  assert.match(paint, /guideChildHaloBox\(child\)/, '引用型目标描被引用对象的包围盒');
  assert.match(paint, /guideHollowRing\(0\.62, 0\.52, color\)/, '独立目标点画高亮环');
  assert.match(V3, /if \(naturalLightOn\(\)\) paintGuideGoals\(guideGroup, guide\);/, 'natural 才画');
  assert.match(V3, /if \(guideChildrenOn\) paintGuideChildren\(guideGroup, guide\);\s*\n\s*\/\/ 自然光意图预览/, '原「子节点总开关」那条不动');
  const build = between(V3, '  function buildGuides() {', '  /** 面向镜头的引导圆环');
  assert.doesNotMatch(build, /guideCategories|guide\.red|OctahedronGeometry/, '仍不按分类着色、不用旧八面体');
});

test('LW_SHOT：截图模式导出自然光意图图（白天 / 夜晚各一张，可用 LW_SHOT_SUNLIGHT=doc 按关卡数据出）', () => {
  const shots = between(MAIN, 'async function captureShots(win, dir) {', 'process.on(\'uncaughtException\'');
  assert.match(shots, /window\.__lwPreviewSunlight/);
  assert.match(shots, /\['day', '19-sunlight-intent-day\.png'\], \['night', '20-sunlight-intent-night\.png'\]/);
  assert.match(shots, /await shot\(name\);/);
  assert.match(shots, /LW_SHOT_SUNLIGHT/);
  assert.match(shots, /19-sunlight-intent\.png/, 'doc 模式也有一张意图图');
  assert.match(shots, /只作预览 \/ 意图表达，不算验收证据（验收只认 UE 截图）/);
  // 意图图在 3D 视图下出（前面刚切到 3D：18-color-applied-3d.png）
  assert.ok(shots.indexOf("'18-color-applied-3d.png'") < shots.indexOf('19-sunlight-intent'), '意图图接在 3D 视图之后');
  // 预览开关只改渲染：renderer 侧走 view3d.setSunlight，不动 state.doc
  const hook = between(RENDERER, 'function setSunlightPreview(next) {', 'window.__lwPreviewSunlight = setSunlightPreview;');
  assert.match(hook, /if \(view3d\) view3d\.setSunlight\(state\.sunlightPreview\);/);
  assert.doesNotMatch(hook, /state\.doc|state\.dirty|snapshot\(|commitEdit\(/, '预览开关不改关卡数据、不进撤销栈');
  assert.match(V3, /setSunlight\(next\) \{\s*\n\s*sunlightOverride = next && typeof next === 'object' \? next : null;\s*\n\s*if \(model\) build\(\{ keepCamera: true \}\);/);
});

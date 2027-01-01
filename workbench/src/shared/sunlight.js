// 整关自然光（sunlight，references/data-model.md §3.22 · 2026-12-27）：纯逻辑，不碰 DOM / Electron。
// 三件事：
//   ① 关卡数据 → 构建包口径（与 scripts/build_package.py 的 sunlight() 同口径；缺省 / 空不进包、不改 packageHash）；
//   ② 关卡数据 → 工作台 3D 预览用的光照映射（太阳方位 / 高度、天光、曝光偏置、整关级环境光下限）；
//   ③ 设置页草稿 ↔ level.json 的 sunlight（只写 level.json，绝不读写工程级 BuildWhiteboxTool/标尺/自然光.json）。
// 硬口径（硬规则 30）：工作台只作预览、不参与验收；验收只认 UE 截图。
// 防死黑四件套：天光不遮蔽 + 整关级环境光下限（ambientFloor）+ 曝光偏置（exposureBias）
//   + 天光下半球底色（floorLight，可选，缺省 0 = 现行行为：下半球纯黑；仅 natural 生效）。
// 另有可选 sunIntensity（太阳方向光强度，仅 custom；缺省不写 = 保持引擎默认；仅 natural 生效）
//   与可选 sunColor（太阳方向光颜色 [r,g,b] 0–255，仅 custom；缺省不写 = 不写方向光 light_color、
//   保持引擎默认白；仅 natural 生效；预览映射不读它，仍用 SUNLIGHT_PREVIEW.sunColor）。
// 这里不写死任何死黑阈值（阈值数值记在工程级 自然光.json 的 acceptance.threshold）。

export const SUNLIGHT_MODES = ['uniform', 'natural'];
export const SUNLIGHT_PRESETS = ['day', 'night', 'custom'];
/** 六字段必填（custom 必填；day / night 同名同义）。 */
export const SUNLIGHT_REQUIRED_KEYS = [
  'sunAzimuthDeg', 'sunElevationDeg', 'skyIntensity', 'skyColor', 'exposureBias', 'ambientFloor',
];
/** 全部显式字段白名单：六必填 + 可选 floorLight（仅 custom；缺省 0 = 现行行为：天光下半球纯黑）
 *  + 可选 sunIntensity（仅 custom；缺省不写 = 保持引擎默认）
 *  + 可选 sunColor（仅 custom；缺省不写 = 保持引擎默认白；形态与 skyColor 同款 [r,g,b] 0–255）。 */
export const SUNLIGHT_PARAM_KEYS = [...SUNLIGHT_REQUIRED_KEYS, 'floorLight', 'sunIntensity', 'sunColor'];

/** 显式字段的合法区间（skyIntensity / floorLight / sunIntensity 不设上限；skyColor / sunColor 不走本表，走 [r,g,b] 0–255 数组分支）。与 scripts/build_package.py 的 SUNLIGHT_RANGES 同口径。 */
export const SUNLIGHT_RANGES = {
  sunAzimuthDeg: [0, 360],   // 度，0 = +X、逆时针为正（与 facing / UE yaw 同号）
  sunElevationDeg: [0, 90],  // 度，0 = 地平线、90 = 头顶
  skyIntensity: [0, null],   // 天光强度，≥ 0，不设上限
  exposureBias: [-10, 10],   // 曝光偏置，EV
  ambientFloor: [0, 1],      // 整关级环境光下限，相对值
  floorLight: [0, null],     // 天光下半球底色倍数，≥ 0，不设上限（0 = 现行行为）
  sunIntensity: [0, null],   // 太阳方向光强度，≥ 0，不设上限（缺省不写 = 引擎默认）
};

/** 「未验证」的界面文案（preset: custom 即自动视为未验证，必须回标尺关重验留痕）。 */
export const SUNLIGHT_UNVERIFIED_TEXT = '未验证（需回标尺关重验）';

/** 预览基线：day / night 两套参数。工程级已验证参数由标尺关验收后写入 自然光.json，工作台不读那份文件，
 *  预览按这份内置基线出画面（只作预览，不参与验收）。
 *  预览的半球光下半球色由 sunlightGroundColor(skyColor) 按固定公式算，不读 floorLight，所以基线不带这一项。 */
export const SUNLIGHT_PREVIEW_PRESETS = {
  day: {
    sunAzimuthDeg: 225, sunElevationDeg: 55, skyIntensity: 2.3, skyColor: [214, 231, 255],
    exposureBias: 0, ambientFloor: 0.32,
  },
  night: {
    sunAzimuthDeg: 200, sunElevationDeg: 30, skyIntensity: 1, skyColor: [126, 152, 204],
    exposureBias: 0.5, ambientFloor: 0.46,
  },
};

/** 预览光照映射的系数（只影响工作台 3D 预览；数值集中在这里，view3d 不写死）。 */
export const SUNLIGHT_PREVIEW = {
  shadowMapSize: 2048,
  // 天光（半球光，不被遮挡）：intensity = skyIntensity × skyScale
  skyScale: 1,
  // 太阳直射（阴影由它投出）：preset 决定基准，高度越低越弱（贴地时只剩 sunLiftMin 那一档）
  sunIntensity: { day: 2.1, night: 0.5, custom: 2.1 },
  sunLiftMin: 0.35,
  // 预览太阳色：固定系数，不读参数太阳色（与 sunIntensity 同款：预览映射不参与验收）
  sunColor: [255, 244, 224],
  // 环境光下限 → 环境光强度：ambientMin + ambientFloor × (ambientMax − ambientMin)。
  // ambientMin 是预览保底：天光不遮蔽 + 防死黑的硬前提，ambientFloor = 0 时阴影里也还有底光。
  ambientMin: 0.18,
  ambientMax: 0.95,
};

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

/** 三位小数归一；−0 记 0（与 Python _round 同口径）。 */
export function round3(value) {
  const n = Math.round((num(value) + Number.EPSILON) * 1000) / 1000;
  return n === 0 ? 0 : n;
}

/** 单个显式参数的校验与归一（与 build_package.py 的 _sunlight_param 同口径）；非法返回 null。 */
export function sunlightParam(key, value) {
  if (key === 'skyColor' || key === 'sunColor') {
    if (!Array.isArray(value) || value.length !== 3) return null;
    const out = [];
    for (const item of value) {
      if (typeof item !== 'number' || !Number.isFinite(item) || item < 0 || item > 255) return null;
      out.push(Math.round(item));
    }
    return out;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const range = SUNLIGHT_RANGES[key];
  if (!range) return null;
  if (value < range[0] || (range[1] != null && value > range[1])) return null;
  return round3(value);
}

/** 关卡 sunlight → 构建包口径 {mode, preset, verified, params?}；缺省 / 空 / 非对象 → null。
 *  与 scripts/build_package.py 的 sunlight() 逐字段同口径（跨语言测试会对着比）。
 *  params = 六必填里合法的项 + 可选 floorLight / sunIntensity / sunColor（合法才写；day / night 一律不写）。 */
export function sunlightPackage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.keys(raw).length) return null;
  const mode = SUNLIGHT_MODES.includes(raw.mode) ? raw.mode : 'uniform';
  const preset = SUNLIGHT_PRESETS.includes(raw.preset) ? raw.preset : 'day';
  const item = { mode, preset, verified: preset !== 'custom' };
  if (preset === 'custom') {
    const params = {};
    for (const key of SUNLIGHT_PARAM_KEYS) {
      const value = sunlightParam(key, raw[key]);
      if (value !== null) params[key] = value;
    }
    if (Object.keys(params).length) item.params = params;
  }
  return item;
}

/** 关卡 sunlight → 预览 / 界面用的完整描述。
 *  - mode 缺省 / 坏值 → uniform；preset 缺省 / 坏值 → day；
 *  - day / night：六个显式字段一律忽略（写了也不生效），params 取预览基线；
 *  - custom：六个字段逐个取合法值，缺失 / 越界的那项退回预览基线（complete = false）。
 *  只读内存数据，不读写工程级 自然光.json。 */
export function resolveSunlight(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const mode = SUNLIGHT_MODES.includes(r.mode) ? r.mode : 'uniform';
  const preset = SUNLIGHT_PRESETS.includes(r.preset) ? r.preset : 'day';
  const baseline = preset === 'night' ? SUNLIGHT_PREVIEW_PRESETS.night : SUNLIGHT_PREVIEW_PRESETS.day;
  const params = { ...baseline, skyColor: baseline.skyColor.slice() };
  let complete = true;
  if (preset === 'custom') {
    for (const key of SUNLIGHT_REQUIRED_KEYS) {
      const value = sunlightParam(key, r[key]);
      if (value === null) complete = false;
      else params[key] = value;
    }
    // 可选 floorLight：合法才带出；缺省 / 非法按缺省 0，不算不完整（不进必填集合）。
    const floor = sunlightParam('floorLight', r.floorLight);
    if (floor !== null) params.floorLight = floor;
    // 可选 sunIntensity：合法才带出；缺省 / 非法不写（不从预览基线继承，不算不完整）。
    const sun = sunlightParam('sunIntensity', r.sunIntensity);
    if (sun !== null) params.sunIntensity = sun;
    // 可选 sunColor：合法才带出；缺省 / 非法不写（不从预览基线继承，不算不完整）。
    const sunColor = sunlightParam('sunColor', r.sunColor);
    if (sunColor !== null) params.sunColor = sunColor;
  }
  return {
    mode,
    preset,
    natural: mode === 'natural',
    verified: preset !== 'custom',
    unverified: preset === 'custom',
    complete,
    params,
  };
}

/** 太阳方位 / 高度 → 朝太阳的单位方向（设计坐标：X 前 / Y 右 / Z 上）。 */
export function sunlightSunDirection(params) {
  const az = (num(params && params.sunAzimuthDeg) * Math.PI) / 180;
  const el = (num(params && params.sunElevationDeg) * Math.PI) / 180;
  const flat = Math.cos(el);
  return [flat * Math.cos(az), flat * Math.sin(az), Math.sin(el)];
}

/** 太阳罗盘：方位角 → 表盘上的方向（设计 XY：右 = +X、上 = +Y）。 */
export function sunlightCompassVector(azimuthDeg) {
  const az = (num(azimuthDeg) * Math.PI) / 180;
  return [Math.cos(az), Math.sin(az)];
}

/** 曝光偏置（EV）→ 曝光倍率（2^EV），夹在 −10–10 EV。 */
export function sunlightExposure(bias) {
  return Math.pow(2, clamp(num(bias), -10, 10));
}

/** 天光颜色 → 地面反光色（半球光的下半球色）：压暗并略抬底，避免背光面发死。 */
export function sunlightGroundColor(skyColor) {
  const rgb = Array.isArray(skyColor) && skyColor.length === 3 ? skyColor : [214, 231, 255];
  return rgb.map((v) => Math.round(clamp(num(v) * 0.32 + 36, 0, 255)));
}

/** resolveSunlight 的结果 → 3D 预览的光照参数（方向 / 天光 / 直射 / 环境光下限 / 曝光 / 阴影贴图）。 */
export function sunlightLighting(resolved) {
  const info = resolved && resolved.params ? resolved : resolveSunlight(null);
  const params = info.params;
  const presetKey = info.preset === 'night' ? 'night' : info.preset === 'custom' ? 'custom' : 'day';
  const lift = SUNLIGHT_PREVIEW.sunLiftMin + (1 - SUNLIGHT_PREVIEW.sunLiftMin)
    * clamp(Math.sin((num(params.sunElevationDeg) * Math.PI) / 180), 0, 1);
  return {
    direction: sunlightSunDirection(params),
    skyColor: params.skyColor.slice(),
    groundColor: sunlightGroundColor(params.skyColor),
    skyIntensity: Math.max(0, num(params.skyIntensity)) * SUNLIGHT_PREVIEW.skyScale,
    sunColor: SUNLIGHT_PREVIEW.sunColor.slice(),
    sunIntensity: SUNLIGHT_PREVIEW.sunIntensity[presetKey] * lift,
    // 整关级环境光下限：全关一份；预览保底 ambientMin 保证阴影区不会死黑。
    ambientIntensity: SUNLIGHT_PREVIEW.ambientMin
      + clamp(num(params.ambientFloor), 0, 1) * (SUNLIGHT_PREVIEW.ambientMax - SUNLIGHT_PREVIEW.ambientMin),
    exposure: sunlightExposure(params.exposureBias),
    shadowMapSize: SUNLIGHT_PREVIEW.shadowMapSize,
  };
}

// ---------- 设置页草稿 ↔ level.json 的 sunlight ----------

/** [r,g,b]（0–255）→ #RRGGBB（设置页色块控件用）。 */
export function rgbToHex(color) {
  const rgb = Array.isArray(color) && color.length === 3 ? color : [0, 0, 0];
  return '#' + rgb.map((v) => clamp(Math.round(num(v)), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** #rrggbb → [r,g,b]（0–255）；非法返回 null。 */
export function hexToRgb255(hex) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!m) return null;
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}

/** 设置页草稿：从关卡 sunlight 读出一份可编辑的（skyColor 走 #RRGGBB）。
 *  custom 的坏值 / 缺项在表单里退回预览基线（与「坏值忽略用默认」同口径）。 */
export function sunlightDraft(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const mode = SUNLIGHT_MODES.includes(r.mode) ? r.mode : 'uniform';
  const preset = SUNLIGHT_PRESETS.includes(r.preset) ? r.preset : 'day';
  const baseline = preset === 'night' ? SUNLIGHT_PREVIEW_PRESETS.night : SUNLIGHT_PREVIEW_PRESETS.day;
  const params = {};
  for (const key of SUNLIGHT_REQUIRED_KEYS) {
    const explicit = preset === 'custom' ? sunlightParam(key, r[key]) : null;
    const value = explicit === null ? baseline[key] : explicit;
    params[key] = key === 'skyColor' ? rgbToHex(value) : value;
  }
  // 可选 floorLight / sunIntensity / sunColor：仅 custom 且合法时原样带回（没有 UI 入口，不改它；缺省不写）。
  if (preset === 'custom') {
    const floor = sunlightParam('floorLight', r.floorLight);
    if (floor !== null) params.floorLight = floor;
    const sun = sunlightParam('sunIntensity', r.sunIntensity);
    if (sun !== null) params.sunIntensity = sun;
    const sunColor = sunlightParam('sunColor', r.sunColor);
    if (sunColor !== null) params.sunColor = sunColor;
  }
  return { mode, preset, params };
}

/** 设置页草稿 → 写回 level.json 的 sunlight。只改传进来的这一份关卡数据，不碰工程级文件。
 *  - uniform + day = 缺省：删掉这个键（不写这个键 = 缺省，老关卡逐字不变）；
 *  - day / night：只写 {mode, preset}（六个显式字段不写，写了也会被忽略）；
 *  - custom：写 mode / preset + 六个显式字段；不写 verified（custom 即自动「未验证」）。
 *  返回 {ok, unverified, removed, reason?}。 */
export function applySunlightDraft(doc, draft) {
  if (!doc || typeof doc !== 'object') return { ok: false, unverified: false, reason: '先打开一份关卡' };
  const mode = SUNLIGHT_MODES.includes(draft && draft.mode) ? draft.mode : 'uniform';
  const preset = SUNLIGHT_PRESETS.includes(draft && draft.preset) ? draft.preset : 'day';
  const raw = (draft && draft.params) || {};
  const params = {};
  const bad = [];
  if (preset === 'custom') {
    for (const key of SUNLIGHT_REQUIRED_KEYS) {
      const value = key === 'skyColor' ? sunlightParam('skyColor', hexToRgb255(raw.skyColor)) : sunlightParam(key, raw[key]);
      if (value === null) bad.push(key);
      else params[key] = value;
    }
    // 可选 floorLight：给了就校验并写入；没给不写（缺省 0 = 现行行为，老数据形状不变）。
    if (raw.floorLight !== undefined && raw.floorLight !== null && raw.floorLight !== '') {
      const floor = sunlightParam('floorLight', raw.floorLight);
      if (floor === null) bad.push('floorLight');
      else params.floorLight = floor;
    }
    // 可选 sunIntensity：给了就校验并写入；没给不写（缺省不写 = 保持引擎默认，老数据形状不变）。
    if (raw.sunIntensity !== undefined && raw.sunIntensity !== null && raw.sunIntensity !== '') {
      const sun = sunlightParam('sunIntensity', raw.sunIntensity);
      if (sun === null) bad.push('sunIntensity');
      else params.sunIntensity = sun;
    }
    // 可选 sunColor：给了就校验并写入；没给不写（缺省不写 = 保持引擎默认白，老数据形状不变）。
    if (raw.sunColor !== undefined && raw.sunColor !== null && raw.sunColor !== '') {
      const sunColor = sunlightParam('sunColor', raw.sunColor);
      if (sunColor === null) bad.push('sunColor');
      else params.sunColor = sunColor;
    }
    if (bad.length) {
      return { ok: false, unverified: true, reason: `自定义参数不合法：${bad.join('、')}` };
    }
  }
  if (mode === 'uniform' && preset === 'day') {
    delete doc.sunlight;
    return { ok: true, unverified: false, removed: true };
  }
  const next = { mode, preset };
  if (preset === 'custom') Object.assign(next, params);
  doc.sunlight = next;
  return { ok: true, unverified: preset === 'custom', removed: false };
}

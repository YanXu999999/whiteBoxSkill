// 设置页（颜色配置 / 构件默认参数）：只拼 HTML，事件由 main.js 统一委托。
// 颜色配置写进 level.json（legend 颜色 + 透明度、view 参考层）；
// 构件默认参数存在本机，只影响下一次新建。
import { SHAPE_KINDS, DEFAULT_VIEW } from '../shared/model.js';
import { BASIC_FIELDS, BASIC_KINDS, TOOL_GROUPS } from '../shared/creation-defaults.js';
import { KIND_LABEL } from './panels.js';
import { SUNLIGHT_UNVERIFIED_TEXT } from '../shared/sunlight.js';

function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmt(value) {
  const n = Number(value);
  return Number.isFinite(n) ? String(Number(n.toFixed(3))) : '0';
}

function colorInput(path, value) {
  return `<input class="settings-color" type="color" data-setting="${esc(path)}" value="${esc(value)}" title="点开选颜色" />`;
}

function opacityInput(path, value) {
  return `<input class="settings-num" type="number" min="0" max="1" step="0.05" data-setting="${esc(path)}" value="${fmt(value)}" title="0 = 全透明，1 = 不透明" />`;
}

function colorRow(kind, label, style, prefix) {
  return `<div class="settings-row">
    <span class="settings-name">${esc(label)}<b>${esc(kind)}</b></span>
    ${colorInput(`${prefix}.${kind}.color`, style.color)}
    <label class="settings-op">2D ${opacityInput(`${prefix}.${kind}.opacity2d`, style.opacity2d)}</label>
    <label class="settings-op">3D ${opacityInput(`${prefix}.${kind}.opacity3d`, style.opacity3d)}</label>
  </div>`;
}

const OVERLAY_LABEL = { area: '区域参考框', scene: '场景块', component: '组件', other: '手画块' };

export const FONT_SCALE_MIN = 80;
export const FONT_SCALE_MAX = 150;
export const FONT_SCALE_STEP = 5;
export const FONT_SCALE_DEFAULT = 100;

/** 主题值收敛：只认 light / dark，其余一律回 dark。 */
export function normalizeTheme(value) {
  return value === 'light' ? 'light' : 'dark';
}

/** 界面字号百分比收敛：缺省 / 坏值回 100，越界夹回 80–150，按 5 的步进取整。 */
export function normalizeFontScale(value) {
  if (value === null || value === undefined || value === '') return FONT_SCALE_DEFAULT;
  const n = Number(value);
  if (!Number.isFinite(n)) return FONT_SCALE_DEFAULT;
  const stepped = Math.round(n / FONT_SCALE_STEP) * FONT_SCALE_STEP;
  return Math.max(FONT_SCALE_MIN, Math.min(FONT_SCALE_MAX, stepped));
}

/** 界面字号弹窗：滑杆 + 加减按钮 + 实时预览；输入先收进 settingsDraft，事件由 main.js 统一委托。 */
export function fontScaleSettingsHtml(percent) {
  const value = normalizeFontScale(percent);
  return `<div class="settings-page" data-settings-page="font">
    <div class="settings-top">
      <div class="settings-lead">把工作台里的文字整体放大或缩小：六档字号一起按同一比例变化，彼此的大小关系保持不变。只改本机显示，不写关卡数据。</div>
    </div>
    <div class="settings-section">
      <div class="settings-head"><span>字号大小</span><em>100% = 现在的字号 · 可调 ${FONT_SCALE_MIN}%～${FONT_SCALE_MAX}%</em></div>
      <div class="font-scale-control">
        <button type="button" class="btn" data-action="font-scale-step" data-step="-${FONT_SCALE_STEP}" aria-label="缩小字号"${value <= FONT_SCALE_MIN ? ' disabled' : ''}>− 缩小</button>
        <div class="font-scale-slider">
          <input id="fontScaleRange" class="font-scale-range" type="range" min="${FONT_SCALE_MIN}" max="${FONT_SCALE_MAX}" step="${FONT_SCALE_STEP}" value="${value}" data-setting="font" aria-label="字号大小百分比" />
          <div class="font-scale-marks" aria-hidden="true"><span>${FONT_SCALE_MIN}%</span><span>100%</span><span>${FONT_SCALE_MAX}%</span></div>
        </div>
        <button type="button" class="btn" data-action="font-scale-step" data-step="${FONT_SCALE_STEP}" aria-label="放大字号"${value >= FONT_SCALE_MAX ? ' disabled' : ''}>＋ 放大</button>
        <output id="fontScaleValue" class="font-scale-value" for="fontScaleRange">${value}%</output>
      </div>
      <div class="font-scale-preview" aria-label="字号预览">
        <strong>标题预览</strong>
        <p>正文预览：工作台的文字会一起放大或缩小。</p>
        <small>小号提示文字也按同样比例变化。</small>
      </div>
    </div>
  </div>`;
}

export function colorSettingsHtml({ legend, view }) {
  const shapeRows = SHAPE_KINDS.map((kind) => colorRow(kind, KIND_LABEL[kind] || kind, legend[kind] || { color: '#888888', opacity2d: 0.44, opacity3d: 1 }, 'legend')).join('');
  const overlayRows = Object.keys(DEFAULT_VIEW.overlay)
    .map((kind) => colorRow(kind, OVERLAY_LABEL[kind] || kind, view.overlay[kind], 'view.overlay')).join('');
  return `<div class="settings-page" data-settings-page="colors">
    <div class="settings-top">
      <div class="settings-lead">颜色和透明度写进当前关卡的数据；点「应用到关卡」后 2D / 3D 立即按新配色重画，记得 Ctrl+S 保存到文件。想回到内置的白盒配色，点弹窗底部的「恢复默认配色」。引擎构建仍只读构件的颜色。</div>
    </div>
    <div class="settings-section">
      <div class="settings-head"><span>构件颜色与透明度</span><em>16 种</em></div>
      <div class="settings-grid">${shapeRows}</div>
    </div>
    <div class="settings-section">
      <div class="settings-head"><span>参考层（概括图铺底）</span><em>只读铺底，不参与选中</em></div>
      <div class="settings-grid">${overlayRows}</div>
    </div>
  </div>`;
}

function basicRow(kind, values) {
  const cells = BASIC_FIELDS.map((field) => {
    const path = `basic.${kind}.${field.key}`;
    if (field.options) {
      const options = field.options.map((value) => `<option value="${value}"${Number(values[path]) === value ? ' selected' : ''}>${value}°</option>`).join('');
      return `<select class="settings-num" data-setting="${esc(path)}" title="新建时的朝向">${options}</select>`;
    }
    return `<input class="settings-num" type="number" min="${field.min}" max="${field.max}" step="${field.step}" data-setting="${esc(path)}" value="${fmt(values[path])}" title="${esc(field.label)}（米）" />`;
  }).join('');
  return `<div class="settings-basic-row">
    <span class="settings-name">${esc(KIND_LABEL[kind] || kind)}<b>${esc(kind)}</b></span>
    ${cells}
  </div>`;
}

function toolGroup(group, values) {
  const fields = group.fields.map((field) => {
    const path = `${group.id}.${field.key}`;
    return `<label class="settings-field"><span>${esc(field.label)}</span>
      <input class="settings-num" type="number" min="${field.min}" max="${field.max}" step="${field.step}" data-setting="${esc(path)}" value="${fmt(values[path])}" />
    </label>`;
  }).join('');
  return `<div class="settings-section settings-tool">
    <div class="settings-head"><span>${esc(group.label)}</span><em>${esc(group.hint || '')}</em></div>
    <div class="settings-fields">${fields}</div>
  </div>`;
}

/** 自然光（整关 sunlight，2026-12-27）六个显式字段的标签与区间（与 references/data-model.md §3.22 同口径）。 */
export const SUNLIGHT_FIELDS = [
  { key: 'sunAzimuthDeg', label: '太阳方位角（°）', min: 0, max: 360, step: 1, hint: '0 = +X，逆时针为正（与 facing / UE yaw 同号）' },
  { key: 'sunElevationDeg', label: '太阳高度角（°）', min: 0, max: 90, step: 1, hint: '0 = 地平线，90 = 头顶' },
  { key: 'skyIntensity', label: '天光强度', min: 0, max: null, step: 0.05, hint: '≥ 0 的有限数，不设上限' },
  { key: 'exposureBias', label: '曝光偏置（EV）', min: -10, max: 10, step: 0.1, hint: '−10–10 EV，全关一份' },
  { key: 'ambientFloor', label: '环境光下限', min: 0, max: 1, step: 0.01, hint: '0–1：整关级环境光下限（全关一份、不逐区；防死黑）' },
];

/** 自然光设置页：mode（uniform / natural）+ preset（day / night / custom）+ custom 六个显式字段。
 *  preset = custom 即自动「未验证」，界面明写「未验证（需回标尺关重验）」；day / night 六个字段不生效（禁用）。
 *  只改当前关卡的 level.json.sunlight，不写工程级 BuildWhiteboxTool/标尺/自然光.json。工作台只作预览、不参与验收。 */
export function sunlightSettingsHtml(draft) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const mode = d.mode === 'natural' ? 'natural' : 'uniform';
  const preset = ['day', 'night', 'custom'].includes(d.preset) ? d.preset : 'day';
  const params = d.params || {};
  const custom = preset === 'custom';
  const option = (value, current, label) => `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(label)}</option>`;
  const fieldRows = SUNLIGHT_FIELDS.map((field) => {
    const max = field.max == null ? '' : ` max="${field.max}"`;
    const value = Number.isFinite(Number(params[field.key])) ? fmt(params[field.key]) : '';
    return `<label class="settings-field"><span title="${esc(field.hint)}">${esc(field.label)}</span>
      <input class="settings-num" type="number" min="${field.min}"${max} step="${field.step}" data-setting="sunlight.${field.key}" value="${esc(value)}" title="${esc(field.hint)}"${custom ? '' : ' disabled'} /></label>`;
  }).join('');
  const skyColor = `<label class="settings-field"><span title="天光颜色（色温），[r,g,b] 0–255">天光颜色</span>
    ${custom ? colorInput('sunlight.skyColor', params.skyColor || '#D6E7FF') : `<input class="settings-color" type="color" data-setting="sunlight.skyColor" value="${esc(params.skyColor || '#D6E7FF')}" title="天光颜色（色温）" disabled />`}</label>`;
  const status = custom
    ? `<div class="sunlight-status bad" data-sunlight-status="custom"><b>${esc(SUNLIGHT_UNVERIFIED_TEXT)}</b>：本关覆盖了六个显式参数，须回标尺关重跑验收矩阵并留痕；未重验前不得记通过。</div>`
    : `<div class="sunlight-status" data-sunlight-status="preset">继承工程级已验证参数（${preset === 'night' ? '夜晚' : '白天'}）；不改参数就不用重验。</div>`;
  return `<div class="settings-page" data-settings-page="sunlight">
    <div class="settings-top">
      <div class="settings-lead">整关一套自然光参数（不做逐区、不涉及窗与开口），写在当前关卡的 level.json 顶层 sunlight；不改工程级 BuildWhiteboxTool/标尺/自然光.json。工作台 3D 只作预览、不参与验收（验收只认 UE 截图）；阴影 / 曝光只是意图表达。uniform（缺省）= 现行均匀受光，行为一字不变；natural = 按太阳方位 / 高度摆光并投影。</div>
    </div>
    <div class="settings-section">
      <div class="settings-head"><span>模式与时段</span><em>整关一份</em></div>
      <div class="settings-fields">
        <label class="settings-field"><span title="uniform = 现行均匀受光（缺省，行为一字不变）">光照模式</span>
          <select class="settings-num" data-setting="sunlight.mode" title="uniform = 现行均匀受光；natural = 真实太阳方位与阴影">
            ${option('uniform', mode, 'uniform 均匀受光（缺省）')}
            ${option('natural', mode, 'natural 太阳方位与阴影')}
          </select></label>
        <label class="settings-field"><span title="day / night 继承工程级已验证参数；custom = 本关覆盖（未验证）">时段预设</span>
          <select class="settings-num" data-setting="sunlight.preset" title="day / night 继承工程级已验证参数；custom = 本关覆盖，自动未验证">
            ${option('day', preset, 'day 白天（继承已验证）')}
            ${option('night', preset, 'night 夜晚（继承已验证）')}
            ${option('custom', preset, 'custom 本关覆盖（未验证）')}
          </select></label>
      </div>
      ${status}
    </div>
    <div class="settings-section" data-sunlight-custom="${custom ? 'on' : 'off'}">
      <div class="settings-head"><span>本关覆盖的六个显式参数</span><em>${custom ? '生效：参数逐项校验，坏值不写入' : 'day / night 时不生效（写了也会被忽略），要覆盖请选 custom'}</em></div>
      <div class="settings-fields">${fieldRows}${skyColor}</div>
    </div>
  </div>`;
}

export function creationDefaultsHtml(values) {
  const basicHeader = `<div class="settings-basic-head">
    <span class="settings-name">构件</span>
    ${BASIC_FIELDS.map((field) => `<span class="settings-col">${esc(field.label)}${field.key === 'rot' ? '' : '（米）'}</span>`).join('')}
  </div>`;
  const basicRows = BASIC_KINDS.map((kind) => basicRow(kind, values)).join('');
  const toolBlocks = TOOL_GROUPS.map((group) => toolGroup(group, values)).join('');
  return `<div class="settings-page" data-settings-page="defaults">
    <div class="settings-top">
      <div class="settings-lead">这里只改「下一次新建」的初始值，已经建好的构件不会变。设置存在本机，所有工程 / 关卡共用。</div>
      <button class="btn tiny ghost" type="button" data-action="settings-reset">恢复默认</button>
    </div>
    <div class="settings-section">
      <div class="settings-head"><span>基础构件「＋ 新建」</span><em>长 / 宽 / 高 / 角度</em></div>
      <div class="settings-basic">${basicHeader}${basicRows}</div>
    </div>
    <div class="settings-cols">${toolBlocks}</div>
  </div>`;
}

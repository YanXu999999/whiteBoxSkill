// 照明类型表（scripts/light-types.json）的工作台读取口。
// 单一源：Python 侧 scripts/light_types.py 读的是同一个文件；esbuild 构建期把 JSON 内联进 bundle.js。
// 口径（TASK-059 §6.2）：
// - types[]：{ type, label, mount, styles[] }；mount 只有 ground / wall；
// - styles[]：{ style, label, model, glow, light:{intensityCd, color:[r,g,b], rangeM}, blocks,
//   mountHeightM, size:[x,y,z] }；
// - 非壁灯样式可省（缺省 = default）；壁灯（mount=wall）必填 lstyle；
// - attrs 覆盖：lintensity / lcolor / lrange（不填 = 用类型表默认）。
// 界面、校验、构建包都只读这里 —— 禁止在别处再抄一份类型 / 样式清单。
import tableData from '../../../scripts/light-types.json' with { type: 'json' };

export const LIGHT_SCHEMA = 'level-whitebox-light-types/1';
export const DEFAULT_LIGHT_STYLE = 'default';

function clampColorChannel(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 255) return null;
  return Math.round(n);
}

function normalizeColor(value) {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const out = value.map(clampColorChannel);
  return out.every((n) => n !== null) ? out : null;
}

/** 归一化一份类型表（可传别的 table 做扩展性测试；不传用内联的真值表）。 */
export function normalizeLightTable(raw) {
  const source = raw && typeof raw === 'object' ? raw : tableData;
  return (Array.isArray(source.types) ? source.types : [])
    .filter((row) => row && typeof row === 'object' && typeof row.type === 'string' && row.type)
    .map((row) => Object.freeze({
      type: row.type,
      label: String(row.label || row.type),
      mount: row.mount === 'wall' ? 'wall' : 'ground',
      styles: Object.freeze((Array.isArray(row.styles) ? row.styles : [])
        .filter((item) => item && typeof item === 'object' && typeof item.style === 'string' && item.style)
        .map((item) => {
          const light = (item.light && typeof item.light === 'object') ? item.light : {};
          const size = Array.isArray(item.size) && item.size.length === 3
            ? item.size.map(Number) : [1, 1, 1];
          return Object.freeze({
            style: item.style,
            label: String(item.label || item.style),
            model: String(item.model || ''),
            glow: String(item.glow || ''),
            light: Object.freeze({
              intensityCd: Number(light.intensityCd) || 0,
              color: Object.freeze(normalizeColor(light.color) || [255, 255, 255]),
              rangeM: Number(light.rangeM) || 0,
            }),
            blocks: item.blocks === true,
            mountHeightM: Number(item.mountHeightM) || 0,
            size: Object.freeze(size.map((n) => (Number.isFinite(n) ? n : 1))),
          });
        })),
    }));
}

/** 默认（内联真值）类型表。 */
export const LIGHT_TYPES = Object.freeze(normalizeLightTable(tableData));

export function lightTypes(table) {
  return table ? normalizeLightTable(table) : LIGHT_TYPES;
}

export function lightTypeOf(typeId, table) {
  if (typeof typeId !== 'string' || !typeId) return null;
  return lightTypes(table).find((row) => row.type === typeId) || null;
}

export function lightStyles(typeId, table) {
  const row = lightTypeOf(typeId, table);
  return row ? row.styles.slice() : [];
}

export function lightStyleOf(typeId, styleId, table) {
  if (typeof styleId !== 'string' || !styleId) return null;
  return lightStyles(typeId, table).find((item) => item.style === styleId) || null;
}

export function defaultLightStyle(typeId, table) {
  const list = lightStyles(typeId, table);
  if (!list.length) return null;
  return list.find((item) => item.style === DEFAULT_LIGHT_STYLE) || list[0];
}

export function lightMountOf(typeId, table) {
  const row = lightTypeOf(typeId, table);
  return row ? row.mount : '';
}

/** 类型下拉选项：[typeId, label]。 */
export function lightTypeOptions(table) {
  return lightTypes(table).map((row) => [row.type, row.label]);
}

/** 某类型的样式下拉选项：[styleId, label]。 */
export function lightStyleOptions(typeId, table) {
  return lightStyles(typeId, table).map((item) => [item.style, item.label]);
}

function attrsOf(marker) {
  const attrs = marker && marker.attrs;
  return attrs && typeof attrs === 'object' && !Array.isArray(attrs) ? attrs : {};
}

function finiteOrNull(value, minimum) {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (minimum != null && n < minimum) return null;
  return n;
}

/** attrs.host（[tool, side, seg, t]）→ 对象；坏值返回 null。 */
export function parseLightHost(value) {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const [tool, side, seg, t] = value;
  if (typeof tool !== 'string' || !tool || typeof side !== 'string' || !side) return null;
  if (typeof seg === 'boolean' || !Number.isFinite(Number(seg))) return null;
  if (typeof t === 'boolean' || !Number.isFinite(Number(t))) return null;
  return { tool, side, seg: Number(seg), t: Number(t) };
}

/** 合并类型表默认光参数与标记覆盖（lintensity / lcolor / lrange）。 */
export function mergeLightProps(styleRow, attrs) {
  const base = (styleRow && styleRow.light) || {};
  const a = attrs || {};
  const intensity = finiteOrNull(a.lintensity, 0);
  const color = normalizeColor(a.lcolor);
  const rangeM = finiteOrNull(a.lrange, 0);
  return {
    intensityCd: intensity != null ? intensity : Number(base.intensityCd) || 0,
    color: color || (Array.isArray(base.color) ? base.color.slice() : [255, 255, 255]),
    rangeM: rangeM != null ? rangeM : Number(base.rangeM) || 0,
  };
}

/**
 * 把 light 标记解析成完整照明定义；类型不在表里 / 壁灯缺样式 → null。
 * 返回 { type, typeLabel, mount, style, styleLabel, model, glow, blocks, mountHeightM,
 *        size:[x,y,z], light:{intensityCd,color,rangeM}, rot, host, rawStyle, root }。
 */
export function resolveLight(marker, table) {
  const attrs = attrsOf(marker);
  const typeId = typeof attrs.ltype === 'string' ? attrs.ltype : '';
  const typeRow = lightTypeOf(typeId, table);
  if (!typeRow) return null;
  const styleId = typeof attrs.lstyle === 'string' ? attrs.lstyle : '';
  let styleRow = null;
  if (styleId) {
    styleRow = lightStyleOf(typeId, styleId, table);
  } else if (typeRow.mount !== 'wall') {
    styleRow = defaultLightStyle(typeId, table);
  }
  if (!styleRow) return null;
  const rotRaw = finiteOrNull(attrs.rot, null);
  const rot = rotRaw == null ? 0 : ((rotRaw % 360) + 360) % 360;
  return {
    type: typeRow.type,
    typeLabel: typeRow.label,
    mount: typeRow.mount,
    style: styleRow.style,
    styleLabel: styleRow.label,
    model: styleRow.model,
    glow: styleRow.glow,
    blocks: styleRow.blocks,
    mountHeightM: styleRow.mountHeightM,
    size: styleRow.size.slice(),
    light: mergeLightProps(styleRow, attrs),
    rot,
    host: parseLightHost(attrs.host),
  };
}

/** [r,g,b]（0–255）→ #rrggbb。 */
export function lightColorHex(color) {
  const rgb = normalizeColor(color) || [255, 255, 255];
  return '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('');
}

/** 整份类型表（JSON 友好），给跨语言对账用。 */
export function lightTypesSpec(table) {
  return JSON.parse(JSON.stringify({ schema: LIGHT_SCHEMA, types: lightTypes(table) }));
}

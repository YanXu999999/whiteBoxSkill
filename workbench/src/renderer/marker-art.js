// 2D 标记图标（纯字符串，不碰 DOM）：把 shared/marker-presentation.js 的模型画成 SVG 片段。
// - 路径 / 半径 / 颜色 / 文字全部从模型读，本文件不抄枚举、不写死敌档或收集类型；
// - 返回的 markup 只含图标本体 + 常驻短标 / 附加文字；命中垫、朝向箭头、选中圈 / 虚线仍由
//   view2d.paintMarkers 在同一个 .s2-marker 组里按像素锚点拼。
// - 其它 kind（npc / quest / camera / audio …）继续用旧 markerGlyph 的几何与配色。
import { ICON_VIEWBOX, MARKER_ICON_RADIUS } from '../shared/marker-presentation.js';

const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fx = (value) => Number(value).toFixed(2);
/** 数据属性 / transform 里的数字：保留到 4 位小数（像素尺寸更贴近 2r），去掉多余的小数零。 */
const num = (value) => String(Number(Number(value).toFixed(4)));
const f1 = (value) => Number(value).toFixed(1);

/** 图标外沿的对比描边（2026-12-18 起无底色）：只描一圈亮边，不再铺深色底牌；不参与点选。 */
export const MARKER_PLATE_PAD = 3;

/** 给任意 icon glyph 外面加统一描边（fill:none，底色透明）；x/y 是标记锚点像素，r 是图标本体半边长（px）。 */
export function markerIconPlateMarkup(x, y, r) {
  const half = Math.max(0, Number(r) || 0) + MARKER_PLATE_PAD;
  const rx = Math.min(7, Math.max(3, half * 0.28));
  return '<rect class="s2-icon-plate" data-icon-outline="plate" aria-hidden="true"'
    + ' x="' + fx(x - half) + '" y="' + fx(y - half) + '" width="' + fx(half * 2)
    + '" height="' + fx(half * 2) + '" rx="' + fx(rx) + '" pointer-events="none"/>';
}

/**
 * 旧版标记形状 → 一小段 SVG（其它 kind 的颜色 / 形状取 MARKER_STYLE，口径保持不变）。
 * spawn / checkpoint / 未完成的 collect 也用它兜底。
 */
export function markerGlyph(shape, x, y, r, color, active) {
  const sw = active ? 2 : 1.2;
  const fill = active ? color : 'none';
  if (shape === 'square' || shape === 'square-dash') {
    const dash = shape === 'square-dash' ? ' stroke-dasharray="2 2"' : '';
    return '<rect x="' + f1(x - r) + '" y="' + f1(y - r) + '" width="' + f1(r * 2) + '" height="' + f1(r * 2)
      + '" fill="' + fill + '" fill-opacity="0.85" stroke="' + color + '" stroke-width="' + sw + '"' + dash + '/>';
  }
  if (shape === 'tri') {
    return '<polygon points="' + f1(x) + ',' + f1(y - r) + ' ' + f1(x + r) + ',' + f1(y + r) + ' ' + f1(x - r) + ',' + f1(y + r)
      + '" fill="' + fill + '" fill-opacity="0.85" stroke="' + color + '" stroke-width="' + sw + '"/>';
  }
  if (shape === 'diamond') {
    return '<polygon points="' + f1(x) + ',' + f1(y - r) + ' ' + f1(x + r) + ',' + f1(y) + ' ' + f1(x) + ',' + f1(y + r) + ' ' + f1(x - r) + ',' + f1(y)
      + '" fill="' + fill + '" fill-opacity="0.85" stroke="' + color + '" stroke-width="' + sw + '"/>';
  }
  if (shape === 'hex' || shape === 'star') {
    const count = shape === 'hex' ? 6 : 8;
    const pts = [];
    for (let i = 0; i < count; i += 1) {
      const a = (Math.PI * 2 / count) * i - Math.PI / 2;
      const rr = shape === 'star' && i % 2 ? r * 0.45 : r;
      pts.push(f1(x + Math.cos(a) * rr) + ',' + f1(y + Math.sin(a) * rr));
    }
    return '<polygon points="' + pts.join(' ') + '" fill="' + fill + '" fill-opacity="0.85" stroke="' + color + '" stroke-width="' + sw + '"/>';
  }
  if (shape === 'gate') {
    return '<rect x="' + f1(x - r * 0.75) + '" y="' + f1(y - r) + '" width="' + f1(r * 1.5) + '" height="' + f1(r * 2)
      + '" rx="' + f1(r * 0.75) + '" fill="' + fill + '" fill-opacity="0.6" stroke="' + color + '" stroke-width="' + sw + '"/>';
  }
  return '<circle cx="' + f1(x) + '" cy="' + f1(y) + '" r="' + f1(r) + '" fill="' + fill + '" fill-opacity="0.85" stroke="' + color + '" stroke-width="' + sw + '"/>';
}

/** 2D 图标角标（主/被、召）：小深色圆角片 + 单字，跟随画布缩放。 */
function statusBadgeMarkup(text, cx, cy, r, cls) {
  const size = Math.max(7, r * 0.58);
  const half = size * 0.72;
  const x = cx - half;
  const y = cy - half;
  return '<g class="s2-status-badge ' + cls + '" data-badge="' + esc(text) + '" pointer-events="none">'
    + '<rect x="' + fx(x) + '" y="' + fx(y) + '" width="' + fx(half * 2) + '" height="' + fx(half * 2)
    + '" rx="' + fx(size * 0.22) + '" fill="#11151c" fill-opacity="0.88" stroke="' + esc(text === '召' ? '#f4b942' : '#d8deea')
    + '" stroke-width="0.8"/>'
    + '<text x="' + fx(cx) + '" y="' + fx(cy + size * 0.36) + '" text-anchor="middle" font-size="' + fx(size)
    + '" font-weight="700" fill="#f7f3e7">' + esc(text) + '</text></g>';
}

/** 未关联的红色「未」角标：放在图标右上角（左下主 / 被、右下召照旧），静态不闪烁。 */
function unlinkedBadgeMarkup(cx, cy, r) {
  const size = Math.max(7, r * 0.58);
  const half = size * 0.72;
  return '<g class="s2-status-badge s2-status-badge-unlinked" data-badge="未" pointer-events="none">'
    + '<rect x="' + fx(cx - half) + '" y="' + fx(cy - half) + '" width="' + fx(half * 2) + '" height="' + fx(half * 2)
    + '" rx="' + fx(size * 0.22) + '" fill="#e5484d" fill-opacity="0.96" stroke="#ffd9d9" stroke-width="0.8"/>'
    + '<text x="' + fx(cx) + '" y="' + fx(cy + size * 0.36) + '" text-anchor="middle" font-size="' + fx(size)
    + '" font-weight="700" fill="#fff7f7">未</text></g>';
}

/** 未关联的红色实线描边（套在图标底牌外面，保留图标原色）。 */
function unlinkedOutlineMarkup(x, y, r) {
  const half = Math.max(0, Number(r) || 0) + MARKER_PLATE_PAD + 1.2;
  const rx = Math.min(8, Math.max(3.5, half * 0.28));
  return '<rect class="s2-unlinked-outline" data-icon-outline="unlinked" aria-hidden="true"'
    + ' x="' + fx(x - half) + '" y="' + fx(y - half) + '" width="' + fx(half * 2)
    + '" height="' + fx(half * 2) + '" rx="' + fx(rx) + '" fill="none" stroke="#e5484d"'
    + ' stroke-width="1.6" pointer-events="none"/>';
}

/** 收集方式外框（24×24 视图坐标内）：只描边、不填色；strokeWidth 用 method.frameStrokeWidth。 */
function collectFrameMarkup(method) {
  return '<g class="s2-collect-frame" data-method="' + esc(method.id) + '" data-method-glyph="' + esc(method.glyph) + '">'
    + '<path class="s2-collect-frame-path" d="' + esc(method.path) + '" fill="none" stroke="' + esc(method.color)
    + '" stroke-width="' + num(method.frameStrokeWidth) + '" stroke-linejoin="round" stroke-linecap="round"'
    + ' vector-effect="non-scaling-stroke"/>'
    + '</g>';
}

/**
 * 收集类型内芯（24×24 视图坐标内）：先绕 (12,12) 按 method.innerScale 缩放，再平移 innerOffset。
 * 变换写成 translate(12+dx, 12+dy) · scale(s) · translate(-12,-12)：点 p → p·s + (12+dx,12+dy)，
 * 偏移量是 24 单位坐标系里的绝对值，不会跟着 scale 再乘一次。
 * 六种类型符号（叶 / 宝石 / 火焰 / 剑 / 盾 / 戒）统一加 1.1px 亮色对比描边，和敌人图标本体同一套；
 * `vector-effect="non-scaling-stroke"` 让描边在内芯被 innerScale 缩小时仍保持 1.1px 屏幕像素。
 */
function collectCoreMarkup(method, type) {
  const dx = Array.isArray(method.innerOffset) ? Number(method.innerOffset[0]) || 0 : 0;
  const dy = Array.isArray(method.innerOffset) ? Number(method.innerOffset[1]) || 0 : 0;
  const transform = 'translate(' + fx(ICON_VIEWBOX / 2 + dx) + ' ' + fx(ICON_VIEWBOX / 2 + dy) + ') scale('
    + num(method.innerScale) + ') translate(-' + (ICON_VIEWBOX / 2) + ' -' + (ICON_VIEWBOX / 2) + ')';
  return '<g class="s2-collect-core" data-collect-type="' + esc(type.id) + '" data-type-glyph="' + esc(type.glyph)
    + '" transform="' + transform + '">'
    + '<path class="s2-collect-core-path" d="' + esc(type.path) + '" fill="' + esc(type.color)
    + '" fill-rule="evenodd" clip-rule="evenodd" stroke="var(--marker-glyph-edge)" stroke-width="1.1"'
    + ' stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'
    + '</g>';
}

/**
 * 标记图标总渲染（2D）。icon = markerIconModel(marker) 的结果（其它 kind 为 null）。
 * 返回 `{ radius, attrs, markup }`：
 * - radius：图标外接半边长（px），调用方据此画命中垫 / 选中圈 / 朝向箭头起点；
 * - attrs：要写到外层 `.s2-marker` 上的 data-*（图标 / 档位 / 字号 / 收集方式 / 类型 …）；
 * - markup：图标本体 + 标签（spawn / checkpoint 正下方常驻中文）+ encounter 附加文字，同一组内。
 * - opts.scale（可选）：画布缩放倍数（view2d 传 view.zoom，1 = 全图适配）。图标 / 底牌 / 朝向箭头起点
 *   全部按它等比缩放：放大画布图标跟着大，缩小画布图标跟着小（2026-12-17 用户要求）。
 * 不抛错：坏值 / 缺字段由 markerIconModel 兜底成 fallback 视觉。
 */
export function markerIconArt(icon, marker, x, y, opts = {}) {
  const active = Boolean(opts.active);
  const zoomScale = Number(opts.scale) > 0 ? Number(opts.scale) : 1;
  const id = marker && marker.id != null ? String(marker.id) : '';
  const styleColor = opts.color || (icon && icon.color) || '#c9d6e8';
  if (!icon) {
    // 其它 kind：继续用旧 markerGlyph 的几何 / 配色，尺寸和内容图标统一（选中只加粗描边，不再放大）。
    const r = MARKER_ICON_RADIUS * zoomScale;
    return {
      radius: r,
      attrs: { 'data-kind': marker && marker.kind ? String(marker.kind) : '' },
      markup: markerIconPlateMarkup(x, y, r) + markerGlyph(opts.shape || 'circle', x, y, r, styleColor, active),
    };
  }

  if (icon.kind === 'spawn' || icon.kind === 'checkpoint' || icon.kind === 'respawn') {
    const r = (Number(icon.radius) || MARKER_ICON_RADIUS) * zoomScale;
    const color = icon.color || styleColor;
    // 2026-12-23：旧的常驻短名（出生点 / 存档 / 复活点）并入随缩放的三档内容文字，不再常驻。
    return {
      radius: r,
      attrs: { 'data-kind': icon.kind, 'data-icon': icon.kind, 'data-icon-glyph': icon.glyph || icon.kind, 'data-icon-px': num(r * 2) },
      markup: markerIconPlateMarkup(x, y, r) + markerGlyph(icon.shape, x, y, r, color, active),
    };
  }

  if (icon.kind === 'encounter') {
    const spec = icon.spec;
    const r = (Number(icon.radius) || MARKER_ICON_RADIUS) * zoomScale;
    const tier = icon.tier || '';
    const scale = r / (ICON_VIEWBOX / 2);
    const transform = 'translate(' + fx(x - r) + ' ' + fx(y - r) + ') scale(' + num(scale) + ')';
    let markup = markerIconPlateMarkup(x, y, r)
      + '<g class="s2-icon s2-icon-encounter' + (icon.fallback ? ' s2-icon-fallback' : '')
      + '" data-icon="encounter" data-tier="' + esc(tier) + '" data-icon-glyph="' + esc(spec.glyph)
      + '" data-icon-px="' + num(r * 2) + '" transform="' + transform + '" pointer-events="none">'
      + '<path class="s2-icon-shape s2-encounter-shape" d="' + esc(spec.path) + '" fill="' + esc(spec.color)
      + '" fill-rule="evenodd" clip-rule="evenodd" stroke="var(--marker-glyph-edge)"'
      + ' stroke-width="1.1" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'
      + '</g>';
    const stance = String(icon.activePassive || '');
    if (stance === 'active' || stance === 'passive') {
      markup += statusBadgeMarkup(stance === 'active' ? '主' : '被',
        x - r * 0.78, y + r * 0.76, r, 's2-status-badge-stance');
    }
    if (icon.summoned) {
      markup += statusBadgeMarkup('召', x + r * 0.78, y + r * 0.76, r, 's2-status-badge-summon');
    }
    // 未关联：保留原色 + 红色实线描边 + 右上角红色「未」角标（静态，不闪烁）。
    if (icon.unlinked) {
      markup += unlinkedOutlineMarkup(x, y, r);
      markup += unlinkedBadgeMarkup(x + r * 0.78, y - r * 0.76, r);
    }
    // 2026-12-23：旧的敌人附加字（远/近 | 引导）并入随缩放的内容文字，不再常驻。
    return {
      radius: r,
      attrs: {
        'data-kind': 'encounter',
        'data-icon': 'encounter',
        'data-tier': tier,
        'data-icon-glyph': spec.glyph,
        'data-icon-px': num(r * 2),
        'data-icon-fallback': icon.fallback ? 'true' : 'false',
        'data-active-passive': stance === 'active' || stance === 'passive' ? stance : '',
        'data-summoned': icon.summoned ? 'true' : 'false',
        'data-unlinked': icon.unlinked ? 'true' : 'false',
      },
      markup,
    };
  }

  if (icon.kind === 'trigger_summon') {
    const spec = icon.spec;
    const r = (Number(icon.radius) || MARKER_ICON_RADIUS) * zoomScale;
    const scale = r / (ICON_VIEWBOX / 2);
    const transform = 'translate(' + fx(x - r) + ' ' + fx(y - r) + ') scale(' + num(scale) + ')';
    const lineWidth = Number(spec.lineWidth) > 0 ? Number(spec.lineWidth) : 1.5;
    const lines = (Array.isArray(spec.paths) ? spec.paths : []).map((d) =>
      '<path class="s2-icon-shape s2-trigger-summon-shape s2-trigger-summon-line" d="' + esc(d)
      + '" fill="none" stroke="' + esc(spec.color) + '" stroke-width="' + num(lineWidth)
      + '" stroke-linejoin="round" stroke-linecap="round"/>').join('');
    const spark = spec.spark
      ? '<path class="s2-trigger-summon-spark" d="' + esc(spec.spark) + '" fill="'
        + esc(spec.sparkColor || '#FFE6A6') + '"/>'
      : '';
    const markup = markerIconPlateMarkup(x, y, r)
      + '<g class="s2-icon s2-icon-trigger-summon" data-icon="trigger_summon"'
      + ' data-icon-glyph="hexagram" data-icon-px="' + num(r * 2) + '" transform="' + transform + '" pointer-events="none">'
      + lines + spark
      + '</g>';
    return {
      radius: r,
      attrs: {
        'data-kind': 'encounter',
        'data-icon': 'trigger_summon',
        'data-tier': 'trigger_summon',
        'data-icon-glyph': spec.glyph,
        'data-icon-px': num(r * 2),
      },
      markup,
    };
  }

  if (icon.kind === 'collect') {
    const r = (Number(icon.radius) || MARKER_ICON_RADIUS) * zoomScale;
    if (icon.complete && icon.method && icon.type) {
      const method = icon.method;
      const type = icon.type;
      const scale = r / (ICON_VIEWBOX / 2);
      const transform = 'translate(' + fx(x - r) + ' ' + fx(y - r) + ') scale(' + num(scale) + ')';
      // 内芯先画、外框后画：宝箱的锁扣 / 箱沿压在类型符号之上，仍是同一种收集方式的清楚外轮廓。
      const markup = markerIconPlateMarkup(x, y, r)
        + '<g class="s2-icon s2-icon-collect" data-icon="collect" data-icon-complete="true"'
        + ' data-method="' + esc(method.id) + '" data-collect-type="' + esc(type.id)
        + '" data-icon-glyph="' + esc(icon.glyph) + '" data-icon-px="' + num(r * 2)
        + '" transform="' + transform + '" pointer-events="none">'
        + collectCoreMarkup(method, type)
        + collectFrameMarkup(method)
        + '</g>';
      return {
        radius: r,
        attrs: {
          'data-kind': 'collect',
          'data-icon': 'collect',
          'data-icon-complete': 'true',
          'data-icon-px': num(r * 2),
          'data-icon-glyph': icon.glyph,
          'data-method': method.id,
          'data-collect-type': type.id,
        },
        markup,
      };
    }
    // 只填一边 / 两边都缺 / 坏值：不猜另一半；旧通用 collect glyph 改成虚线方框，明确「未完成」。
    // 仅当对应那一维合法时才写它的 data-*，不伪造不存在的另一半。
    const attrs = {
      'data-kind': 'collect',
      'data-icon': 'collect-fallback',
      'data-icon-complete': 'false',
      'data-icon-px': num(r * 2),
    };
    if (icon.method) attrs['data-method'] = icon.method.id;
    if (icon.type) attrs['data-collect-type'] = icon.type.id;
    const markup = markerIconPlateMarkup(x, y, r)
      + '<g class="s2-icon s2-collect-fallback" data-icon="collect-fallback" data-icon-complete="false"'
      + ' data-icon-px="' + num(r * 2) + '" pointer-events="none">'
      + markerGlyph('square-dash', x, y, r, styleColor, active)
      + '</g>';
    return { radius: r, attrs, markup };
  }

  // 理论不可达（markerIconModel 只返回上面几类）：按旧几何兜底，不报错。
  const r = MARKER_ICON_RADIUS * zoomScale;
  return {
    radius: r,
    attrs: { 'data-kind': marker && marker.kind ? String(marker.kind) : '' },
    markup: markerIconPlateMarkup(x, y, r) + markerGlyph(opts.shape || 'circle', x, y, r, styleColor, active),
  };
}

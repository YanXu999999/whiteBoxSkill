// 概括鸟瞰图 → 逐区白盒参考层：只读解析 + 严格按层过滤。
// 纯函数：不依赖 DOM，可直接被 node --test 调用；不改 level.json。
//
// 口径（2026-12）：
//   - 概念图每一层 = 一个白盒楼层；当前层只看该层，不显示其它层。
//   - 参考层只跟楼层条：选中 1F / 2F… 就只显示那一层，「总览」= 全部层。
//   - 图层 = parent 链上 parent="0" 的 cell；层名 `1F / 2F…` 反解楼层号。
//   - 默认层（cell id `1`、层名为空）按 1F 算：兼容还没被工作台分层过的 gen_plan 初稿。
//   - 只读：不写回、不选中；图例 / 背景 / 连线不画。

const MAX_ITEMS = 2000;
const SKIP_PREFIXES = ['lw-bg', 'lw-legend'];
const MARKER_RE = /^M\d+$/;
const AREA_RE = /^A\d+$/;
const FLOOR_RE = /^(\d+)F$/i;

function decodeEntities(text) {
  return String(text == null ? '' : text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(Number(dec)); } catch { return ''; }
    })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** drawio 的 value 是 `标题<br><font>元信息</font>`：解实体、去标签、按行返回。 */
function plainLines(value) {
  return decodeEntities(value)
    .split(/<br\s*\/?>/i)
    .map((line) => line.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim())
    .filter((line) => Boolean(line));
}

function clip(text, limit) {
  const value = String(text == null ? '' : text);
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function parseAttrs(source) {
  const out = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let match;
  while ((match = re.exec(source))) out[match[1]] = match[2];
  return out;
}

function parseOrigin(text) {
  if (typeof text !== 'string' || !text.includes(',')) return null;
  const [left, right] = text.split(',', 2);
  const x = Number(left);
  const y = Number(right);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function parseScale(text) {
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : 10;
}

/** 层名 → 楼层号：`1F` → 1；不是楼层名返回 null。 */
export function floorOfLayerName(name) {
  const match = FLOOR_RE.exec(String(name == null ? '' : name).trim());
  return match ? Number(match[1]) : null;
}

function emptyResult(extra = {}) {
  return {
    ok: false,
    error: '',
    origin: null,
    scale: 10,
    fallback: false,
    layers: [],
    items: [],
    bounds: null,
    truncated: false,
    ...extra,
  };
}

const MISSING_ORIGIN_ERROR = '缺少 data-lw-origin（请用 gen_plan.py 重新导出）';

/**
 * style 里的形状信息：椭圆 / 多边形（其余一律按矩形，向后兼容旧图）。
 * 椭圆是 drawio 的 ellipse; 前缀；多边形是 shape=mxgraph.basic.polygon;polyCoords=…
 */
function shapeOfStyle(style) {
  const text = String(style == null ? '' : style);
  if (/(?:^|;)shape=mxgraph\.basic\.polygon(?:;|$)/.test(text)) return 'polygon';
  if (/^ellipse(?:;|$)/.test(text)) return 'ellipse';
  return 'rect';
}

/**
 * polyCoords → 世界坐标点列（米）。
 * polyCoords 是归一化 0~1 相对 cell 包围盒（drawio 的 PolygonDialog 用 coords[i] * CANVAS_SIZE 还原），
 * 所以先乘 geom 的宽高得到像素，再按 origin / scale 换米，与 x0/x1/y0/y1 同一套换算。
 * 解析不出来返回 null（调用方退回矩形画法）。
 */
function polygonPointsOf(style, geom, origin, scale) {
  const text = String(style == null ? '' : style);
  const match = /(?:^|;)polyCoords=([^;]*)(?:;|$)/.exec(text);
  if (!match) return null;
  let raw = null;
  try { raw = JSON.parse(match[1]); } catch { return null; }
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const points = [];
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length < 2) return null;
    const nx = Number(pair[0]);
    const ny = Number(pair[1]);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
    const px = Number(geom.x) + nx * Number(geom.width);
    const py = Number(geom.y) + ny * Number(geom.height);
    points.push([origin[0] + px / scale, origin[1] - py / scale]);
  }
  return points;
}

/**
 * 由 cell 列表构造参考层结果；口径与 parseConceptOverlay 完全一致。
 * 实时（编辑器内存里的 cells）与磁盘（解析 XML 得到的 cells）都走这一套：
 * layers / items / kind / 跳过规则只有这一份实现。
 * @param {Array<{id:string,parent?:string,value?:string,style?:string,vertex?:boolean,edge?:boolean,visible?:boolean,geometry?:{x:number,y:number,width:number,height:number}|null}>} cells
 *   先序 / 文档顺序均可（图层清单按这个顺序）。
 * @param {{origin:number[]|null, scale:number, fallback?:boolean}} opts
 *   origin 为 null 时返回 ok:false（缺 data-lw-origin）。
 * @returns {{ok:boolean,error:string,origin:number[]|null,scale:number,fallback:boolean,layers:Array<{id:string,name:string,floorNo:number|null}>,items:Array<object>,bounds:number[]|null,truncated:boolean}}
 */
export function overlayFromCells(cells, opts = {}) {
  const list = Array.isArray(cells) ? cells : [];
  const rawOrigin = opts && Array.isArray(opts.origin) ? opts.origin : [];
  const origin = rawOrigin.length >= 2
    && Number.isFinite(Number(rawOrigin[0])) && Number.isFinite(Number(rawOrigin[1]))
    ? [Number(rawOrigin[0]), Number(rawOrigin[1])]
    : null;
  const scale = Number.isFinite(Number(opts && opts.scale)) && Number(opts.scale) > 0
    ? Number(opts.scale)
    : 10;
  const fallback = Boolean(opts && opts.fallback);
  if (!origin) return emptyResult({ error: MISSING_ORIGIN_ERROR, scale, fallback });

  // 同 id 的后一个覆盖前一个（与解析 XML 时按 id 建表一致）
  const byId = new Map();
  for (const cell of list) {
    if (cell && cell.id) byId.set(String(cell.id), cell);
  }

  function layerOf(cell) {
    let cursor = cell.parent;
    let guard = 0;
    while (cursor && cursor !== '0' && guard < 64) {
      const parentCell = byId.get(String(cursor));
      if (!parentCell) return null;
      if (!parentCell.parent || parentCell.parent === '0') return parentCell;
      cursor = parentCell.parent;
      guard += 1;
    }
    return null;
  }

  function layerInfo(cell) {
    const layer = cell ? layerOf(cell) : null;
    const id = layer ? layer.id : '';
    let name = layer ? (plainLines(layer.value)[0] || '') : '';
    // gen_plan 初稿只有默认层、层名是空的：按 1F 算，白盒 1F 才看得见它。
    if (!name && id === '1') name = '1F';
    const floorNo = floorOfLayerName(name) ?? (id === '1' ? 1 : null);
    return { id, name, floorNo };
  }

  // 图层清单按文档顺序；默认层也列进来（哪怕还没内容）。
  const layers = [];
  const seenLayers = new Set();
  for (const cell of list) {
    if (!cell || cell.parent !== '0') continue;
    if (seenLayers.has(cell.id)) continue;
    seenLayers.add(cell.id);
    if (cell.id === '0') continue;
    let name = plainLines(cell.value)[0] || '';
    if (!name && cell.id === '1') name = '1F';
    layers.push({ id: cell.id, name, floorNo: floorOfLayerName(name) ?? (cell.id === '1' ? 1 : null) });
  }

  const items = [];
  let truncated = false;
  for (const cell of list) {
    if (!cell || !cell.vertex || cell.edge || !cell.geometry) continue;
    if (!cell.visible) continue;
    if (cell.id === '0' || cell.id === '1') continue;
    if (SKIP_PREFIXES.some((prefix) => cell.id.startsWith(prefix))) continue;
    // 块太窄时 gen_plan 会在块上方单独放一行标注：它只是文字，不画成第二个块。
    if (/^lw-scene:.+:label$/i.test(cell.id)) continue;
    const geom = cell.geometry;
    if (geom.width <= 0.5 || geom.height <= 0.5) continue;
    const info = layerInfo(cell);
    const x0 = origin[0] + Number(geom.x) / scale;
    const x1 = origin[0] + (Number(geom.x) + Number(geom.width)) / scale;
    const y1 = origin[1] - Number(geom.y) / scale;
    const y0 = origin[1] - (Number(geom.y) + Number(geom.height)) / scale;
    const id = cell.id;
    let kind = 'other';
    if (MARKER_RE.test(id)) kind = 'marker';
    else if (AREA_RE.test(id)) kind = 'area';
    else if (id.startsWith('lw-scene:')) kind = 'scene';
    else if (id.startsWith('lw-area:') || /(?:^|;)lwFlow=/.test(cell.style || '')) kind = 'component';
    const lines = plainLines(cell.value);
    // 形状：矩形 / 椭圆 / 多边形。多边形点列换成世界坐标；解析不出来就按矩形画（旧图不受影响）。
    let shape = shapeOfStyle(cell.style);
    let points = shape === 'polygon' ? polygonPointsOf(cell.style, geom, origin, scale) : null;
    if (shape === 'polygon' && !points) shape = 'rect';
    items.push({
      id,
      kind,
      layer: info.id,
      layerName: info.name,
      floorNo: info.floorNo,
      label: clip(lines[0] || '', 60),
      detail: clip(lines[1] || '', 80),
      x0,
      x1,
      y0,
      y1,
      shape,
      points,
    });
    if (items.length >= MAX_ITEMS) { truncated = true; break; }
  }

  let bounds = null;
  for (const item of items) {
    if (!bounds) { bounds = [item.x0, item.x1, item.y0, item.y1]; continue; }
    bounds[0] = Math.min(bounds[0], item.x0);
    bounds[1] = Math.max(bounds[1], item.x1);
    bounds[2] = Math.min(bounds[2], item.y0);
    bounds[3] = Math.max(bounds[3], item.y1);
  }

  return {
    ok: true,
    error: '',
    origin,
    scale,
    fallback,
    layers,
    items,
    bounds,
    truncated,
  };
}

/** drawio XML → cell 列表（文档顺序）：解析只做这一步，剩下的口径统一交给 overlayFromCells。 */
function cellsFromXml(text) {
  const out = [];
  let current = null;
  const re = /<mxCell\b([^>]*)>|<mxGeometry\b([^>]*)>/g;
  let match;
  while ((match = re.exec(text))) {
    if (match[1] != null) {
      const attrs = parseAttrs(match[1]);
      if (!attrs.id) { current = null; continue; }
      const cell = {
        id: attrs.id,
        parent: attrs.parent || '',
        value: attrs.value || '',
        style: attrs.style || '',
        vertex: attrs.vertex === '1',
        edge: attrs.edge === '1',
        visible: attrs.visible !== '0',
        geometry: null,
      };
      out.push(cell);
      current = cell;
    } else if (match[2] != null && current) {
      const geom = parseAttrs(match[2]);
      current.geometry = {
        x: Number(geom.x || 0) || 0,
        y: Number(geom.y || 0) || 0,
        width: Number(geom.width || 0) || 0,
        height: Number(geom.height || 0) || 0,
      };
      current = null;
    }
  }
  return out;
}

/**
 * 解析已保存的 `.drawio`。
 * @param {string} xml
 * @param {{ fallbackOrigin?: number[], fallbackScale?: number }} [opts]
 *   fallbackOrigin：缺 `data-lw-origin` 时用区域范围推算的 `[minX, maxY]`（米）。
 */
export function parseConceptOverlay(xml, opts = {}) {
  const text = String(xml == null ? '' : xml);
  const fileMatch = /<mxfile\b([^>]*)>/i.exec(text);
  if (!fileMatch) return emptyResult({ error: '不是 drawio 文件（缺 mxfile）' });
  const fileAttrs = parseAttrs(fileMatch[1]);
  const headerOrigin = parseOrigin(fileAttrs['data-lw-origin']);
  const fallbackOrigin = Array.isArray(opts.fallbackOrigin)
    && opts.fallbackOrigin.length >= 2
    && opts.fallbackOrigin.every((value) => Number.isFinite(Number(value)))
    ? [Number(opts.fallbackOrigin[0]), Number(opts.fallbackOrigin[1])]
    : null;
  const origin = headerOrigin || fallbackOrigin;
  const fallback = !headerOrigin && Boolean(fallbackOrigin);
  const scale = parseScale(fileAttrs['data-lw-scale'] ?? opts.fallbackScale);
  if (!origin) {
    return emptyResult({ error: MISSING_ORIGIN_ERROR, scale });
  }
  // drawio 默认保存的是未压缩 mxGraphModel；压缩格式（<diagram> 里是 base64）这里明确拒绝。
  if (!/<mxGraphModel\b/i.test(text)) {
    return emptyResult({
      error: 'drawio 是压缩格式或没有 mxGraphModel：请在工作台打开并保存一次（或重新出初稿）',
      origin,
      scale,
      fallback,
    });
  }

  return overlayFromCells(cellsFromXml(text), { origin, scale, fallback });
}

/**
 * 两份参考层数据（实时 vs 磁盘）是不是同一份：保存之后两者逐字段一致 → 按「已保存」显示。
 * 比 items 的全部字段（kind / layer / layerName / floorNo / label / detail / 四个坐标，坐标 1e-6 容差）
 * 和 layers 的 id / name / floorNo（按 id 对齐，不依赖顺序）。
 * 文字只改一个字也算不同：未保存的文字改动必须在参考层里实时看到，不能被判成「已保存」。
 */
export function overlayContentEquals(a, b) {
  const left = a || {};
  const right = b || {};
  const leftItems = Array.isArray(left.items) ? left.items : [];
  const rightItems = Array.isArray(right.items) ? right.items : [];
  if (leftItems.length !== rightItems.length) return false;
  const byId = new Map(rightItems.map((item) => [item ? item.id : '', item]));
  const near = (x, y) => Math.abs(Number(x) - Number(y)) <= 1e-6;
  const sameText = (x, y) => String(x == null ? '' : x) === String(y == null ? '' : y);
  for (const item of leftItems) {
    const other = byId.get(item ? item.id : '');
    if (!other) return false;
    if (item.kind !== other.kind) return false;
    if (!sameText(item.layer, other.layer)) return false;
    if (!sameText(item.layerName, other.layerName)) return false;
    if ((item.floorNo ?? null) !== (other.floorNo ?? null)) return false;
    if (!sameText(item.label, other.label)) return false;
    if (!sameText(item.detail, other.detail)) return false;
    if (!near(item.x0, other.x0) || !near(item.x1, other.x1)
      || !near(item.y0, other.y0) || !near(item.y1, other.y1)) return false;
    // 形状也要比：圆形 / 不规则形状改了但没保存，必须判「未保存」。
    if ((item.shape || 'rect') !== (other.shape || 'rect')) return false;
    const pointsA = Array.isArray(item.points) ? item.points : [];
    const pointsB = Array.isArray(other.points) ? other.points : [];
    if (pointsA.length !== pointsB.length) return false;
    for (let i = 0; i < pointsA.length; i += 1) {
      const a = pointsA[i];
      const b = pointsB[i];
      if (!Array.isArray(a) || !Array.isArray(b)) return false;
      if (!near(a[0], b[0]) || !near(a[1], b[1])) return false;
    }
  }
  const leftLayers = Array.isArray(left.layers) ? left.layers : [];
  const rightLayers = Array.isArray(right.layers) ? right.layers : [];
  if (leftLayers.length !== rightLayers.length) return false;
  const layers = new Map(rightLayers.map((layer) => [layer ? layer.id : '', layer]));
  const floorNoOf = (layer) => (layer && layer.floorNo != null ? Number(layer.floorNo) : null);
  for (const layer of leftLayers) {
    const other = layers.get(layer ? layer.id : '');
    if (!other) return false;
    if (!sameText(layer.name, other.name)) return false;
    if (floorNoOf(layer) !== floorNoOf(other)) return false;
  }
  return true;
}

/** 严格按层取块：floorNo < 1 返回全部；否则只留同一层。 */
export function overlayForFloor(items, floorNo) {
  const list = Array.isArray(items) ? items : [];
  const floor = Number(floorNo);
  if (!Number.isFinite(floor) || floor < 1) return list.slice();
  return list.filter((item) => item && item.floorNo === floor);
}

/**
 * 参考层看哪一层：**只跟楼层条**（`-1` = 总览 = 全部层）。
 * 逐区白盒不再有「跟随选中控件」：选中哪一层就只显示概括图那一层的内容。
 */
export function overlayFloorFor(levelFilter) {
  const filter = Number.isInteger(levelFilter) ? levelFilter : -1;
  return filter >= 0 ? filter + 1 : -1;
}

/** 左栏状态用的摘要（纯数据，文案在 panels.js 拼）。 */
export function overlaySummary({ items, layers, levels, floor } = {}) {
  const list = Array.isArray(items) ? items : [];
  const layerList = Array.isArray(layers) ? layers : [];
  const levelList = Array.isArray(levels) ? levels : [];
  const matched = overlayForFloor(list, floor).length;
  return {
    matched,
    total: list.length,
    layerCount: layerList.length,
    levelCount: levelList.length,
    hasFloor: floor < 1 || layerList.some((layer) => layer && layer.floorNo === floor),
    unlayered: layerList.length > 0 && layerList.every((layer) => !layer || layer.floorNo == null),
    layerNames: layerList.map((layer) => (layer && layer.name) || '').filter(Boolean),
  };
}

// 流程图节点第二行的解析（`125s · 强度2 · A2 · 高0~8m`）：与 scripts/import_flow.py 同口径。
//
// 为什么渲染层也要一份：节点手填的高度区间可能还只在 .drawio 里（流程图保存时由 import_flow
// 写进 level.json）。概念图如果只认 level.json，用户没打开过流程图页签时区间就只剩区域 Z 兜底
// （0~8 那种），左栏图层标注不全、还会误报「区域高度超出流程图节点区间」。
// 这里直接读 .drawio 文本，只给「level.json 里没有区间」的节点补缺，不改数据、不写文件。

const BR_SPLIT_RE = /<br\s*\/?>/i;
const TAG_RE = /<[^>]+>/g;
const META_SPLIT_RE = /\s*·\s*/;
const SECONDS_RE = /^(\d+(?:\.\d+)?)s$/;
const INTENSITY_RE = /^强度([1-5])$/;
// 手写的第二行常带空格（`高 0~8m`、`高40 ~ 100m`）：跟 import_flow.py 一样容忍空格；
// 下限可以是负数（地下层），如 `高-12~0m`。
const HEIGHT_RANGE_RE = /^高\s*(-?\d+(?:\.\d+)?)\s*~\s*(-?\d+(?:\.\d+)?)\s*m$/;
const HEIGHT_RE = /^高\s*(-?\d+(?:\.\d+)?)\s*m$/;
const DECOR_ID_RE = /^(legend-|note-|title-|bg|edge-|lw-)/;
const GROUP_ID_RE = /^g\d+$/;
const NODE_ID_RE = /^node-(.+)$/;
const CELL_RE = /<mxCell\b([^>]*)>/g;

const NAMED_ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** drawio 的 value 是 XML 属性，里面的标签被写成了实体：先还原再认 `<br>` / `<font>`。 */
export function decodeEntities(text) {
  return String(text == null ? '' : text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : whole;
    }
    const hit = NAMED_ENTITIES[body.toLowerCase()];
    return hit === undefined ? whole : hit;
  });
}

function stripTags(text) {
  return String(text == null ? '' : text).replace(TAG_RE, '');
}

function attr(source, name) {
  const match = new RegExp('\\b' + name + '="([^"]*)"').exec(String(source || ''));
  return match ? match[1] : '';
}

/** 节点第一行（标题）：去掉 `<br>` 之后的行与标签。 */
export function firstLineOf(value) {
  const text = decodeEntities(value).split(BR_SPLIT_RE)[0];
  return stripTags(text).replace(/\s+/g, ' ').trim();
}

/** 第二行元信息：秒数 / 强度 / 高度区间 / 单值高度（`高10m` 是旧字段）。没有就返回空对象。 */
export function parseNodeMeta(value) {
  const parts = decodeEntities(value).split(BR_SPLIT_RE);
  const meta = {};
  if (parts.length < 2) return meta;
  const text = stripTags(parts.slice(1).join(' '));
  for (const raw of text.split(META_SPLIT_RE)) {
    const token = String(raw == null ? '' : raw).trim();
    if (!token) continue;
    let match = SECONDS_RE.exec(token);
    if (match) {
      const seconds = Number(match[1]);
      if (meta.seconds == null && seconds > 0) meta.seconds = seconds;
      continue;
    }
    match = INTENSITY_RE.exec(token);
    if (match) {
      if (meta.intensity == null) meta.intensity = Number(match[1]);
      continue;
    }
    match = HEIGHT_RANGE_RE.exec(token);
    if (match) {
      const low = Number(match[1]);
      const high = Number(match[2]);
      if (meta.heightMin == null && low <= high) {
        meta.heightMin = low;
        meta.heightMax = high;
      }
      continue;
    }
    match = HEIGHT_RE.exec(token);
    if (match) {
      const height = Number(match[1]);
      if (meta.height == null && height > 0) meta.height = height;
    }
  }
  return meta;
}

/** 图里的顶点 cell：返回 [{cellId, savedId, label, seconds, intensity, heightMin, heightMax, height}]。
 *  装饰（图例 / 注释 / 分组框 / 背景）与文本注释都跳过，口径同 import_flow.load_cells。 */
export function flowNodesFromDrawio(text) {
  const source = String(text == null ? '' : text);
  const out = [];
  const re = new RegExp(CELL_RE.source, 'g');
  let match = re.exec(source);
  while (match) {
    const attrs = match[1] || '';
    match = re.exec(source);
    if (!/\bvertex="1"/.test(attrs)) continue;
    const id = attr(attrs, 'id');
    if (!id || DECOR_ID_RE.test(id) || GROUP_ID_RE.test(id)) continue;
    if (/^text\b/i.test(attr(attrs, 'style'))) continue;
    const value = decodeEntities(attr(attrs, 'value'));
    const label = firstLineOf(value);
    if (!label) continue;
    const meta = parseNodeMeta(value);
    const saved = NODE_ID_RE.exec(id);
    out.push({
      cellId: id,
      savedId: saved ? saved[1] : '',
      label,
      seconds: meta.seconds,
      intensity: meta.intensity,
      heightMin: meta.heightMin,
      heightMax: meta.heightMax,
      height: meta.height,
    });
  }
  return out;
}

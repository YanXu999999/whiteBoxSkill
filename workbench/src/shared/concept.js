// 气泡图「概念图」与白盒「概念图」内容的共用口径（纯函数，不碰文件 / DOM）。
//
// 气泡节点可选一个 concept 对象：
//   { image: '../design/L01_概念图/f-N1_占位.png', keywords: ['压迫', '潮湿'],
//     request: '自定义出图要求', summary: '从设计文档里整理出来的关键信息' }
// 白盒里的「概念图」是 kind = 'concept' 的标记，attrs 里存：
//   concept_bubble（引用的气泡 id）/ concept_width（米，默认 2）/ concept_lift（米，默认 1）/
//   concept_yaw（度，默认 0；只是编辑器静态摆放朝向，试玩和运行时永远朝玩家）。
// 白盒引用的是「气泡的图位」，不是文件：气泡换图 / 删图 / 重新放图，白盒引用跟着变。

export const CONCEPT_PLACEHOLDER_NOTE = '待出图后总结';
export const CONCEPT_MISSING_TEXT = '【引用图片已删除】';
export const CONCEPT_DEFAULT_WIDTH = 2;
export const CONCEPT_DEFAULT_LIFT = 1;
export const CONCEPT_DEFAULT_YAW = 0;
export const CONCEPT_ATTR_BUBBLE = 'concept_bubble';
export const CONCEPT_ATTR_WIDTH = 'concept_width';
export const CONCEPT_ATTR_LIFT = 'concept_lift';
export const CONCEPT_ATTR_YAW = 'concept_yaw';

/** 把任意输入收成合法的关键词数组（去首尾空白、去空、保序去重）。 */
export function normalizeKeywords(value) {
  const list = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(/[,，、;；\n]+/) : []);
  const out = [];
  for (const item of list) {
    const word = String(item == null ? '' : item).trim();
    if (!word || out.includes(word)) continue;
    out.push(word);
  }
  return out;
}

/** 关键词输入框文本 → 数组（顿号 / 逗号 / 分号 / 换行都认）。 */
export function parseKeywordsInput(text) {
  return normalizeKeywords(String(text == null ? '' : text).split(/[,，、;；\n]+/));
}

/** 数组 → 输入框 / 缩略图下方显示的文本。 */
export function formatKeywords(value) {
  return normalizeKeywords(value).join('、');
}

/** 读一个气泡节点的 concept（不改原对象）：字段缺失 / 类型不对都当没有。 */
export function conceptOfNode(node) {
  const raw = node && node.concept && typeof node.concept === 'object' && !Array.isArray(node.concept)
    ? node.concept : {};
  return {
    image: typeof raw.image === 'string' ? raw.image : '',
    keywords: normalizeKeywords(raw.keywords),
    request: typeof raw.request === 'string' ? raw.request : '',
    summary: typeof raw.summary === 'string' ? raw.summary : '',
  };
}

/** 原地规范化一个气泡节点的 concept；清洗后空对象就删掉 concept 键。 */
export function ensureNodeConcept(node) {
  if (!node || typeof node !== 'object') return;
  if (node.concept == null) return;
  if (typeof node.concept !== 'object' || Array.isArray(node.concept)) { delete node.concept; return; }
  const raw = node.concept;
  const next = {};
  if (typeof raw.image === 'string' && raw.image.trim()) next.image = raw.image.trim();
  const keywords = normalizeKeywords(raw.keywords);
  if (keywords.length) next.keywords = keywords;
  if (typeof raw.request === 'string' && raw.request !== '') next.request = raw.request;
  if (typeof raw.summary === 'string' && raw.summary !== '') next.summary = raw.summary;
  if (Object.keys(next).length) node.concept = next; else delete node.concept;
}

/** 气泡概念图全关共用的画风说明（存在 bubble.conceptStyle，选填）。 */
export function conceptStyleOf(doc) {
  const s = doc && doc.bubble && typeof doc.bubble.conceptStyle === 'string' ? doc.bubble.conceptStyle : '';
  return s;
}

/** 以后交给任意 AI 工具的完整出图提示词：自定义要求 + 设计摘要 + 全关统一画风。 */
export function conceptPromptText(node, style) {
  const c = conceptOfNode(node);
  const parts = [];
  if (c.request.trim()) parts.push(`【自定义出图要求】\n${c.request.trim()}`);
  if (c.summary.trim()) parts.push(`【设计摘要】\n${c.summary.trim()}`);
  if (String(style || '').trim()) parts.push(`【统一画风要求】\n${String(style).trim()}`);
  return parts.join('\n\n');
}

/** 白盒标记引用的气泡 id（没有就返回空串）。 */
export function conceptBubbleIdOf(marker) {
  const attrs = marker && marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs) ? marker.attrs : {};
  return typeof attrs[CONCEPT_ATTR_BUBBLE] === 'string' ? attrs[CONCEPT_ATTR_BUBBLE] : '';
}

function numOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 白盒概念图标记的尺寸（宽米 / 高度偏移米 / 朝向度）。 */
export function conceptMarkerSpec(marker) {
  const attrs = marker && marker.attrs && typeof marker.attrs === 'object' && !Array.isArray(marker.attrs) ? marker.attrs : {};
  const width = numOr(attrs[CONCEPT_ATTR_WIDTH], CONCEPT_DEFAULT_WIDTH);
  return {
    bubbleId: conceptBubbleIdOf(marker),
    width: width > 0 ? width : CONCEPT_DEFAULT_WIDTH,
    lift: numOr(attrs[CONCEPT_ATTR_LIFT], CONCEPT_DEFAULT_LIFT),
    yaw: numOr(attrs[CONCEPT_ATTR_YAW], CONCEPT_DEFAULT_YAW),
  };
}

/** 在 doc.bubble.nodes 里按 id 找气泡节点。 */
export function conceptBubbleNode(doc, bubbleId) {
  const nodes = doc && doc.bubble && Array.isArray(doc.bubble.nodes) ? doc.bubble.nodes : [];
  return nodes.find((n) => n && String(n.id) === String(bubbleId)) || null;
}

/** 白盒里有多少处在引用这个气泡的图位（删图前提醒用）。 */
export function countConceptRefs(doc, bubbleId) {
  const markers = (doc && doc.birdseye && Array.isArray(doc.birdseye.markers)) ? doc.birdseye.markers : [];
  return markers.filter((m) => m && m.kind === 'concept' && conceptBubbleIdOf(m) === String(bubbleId)).length;
}

/** 气泡图里的层级路径：场景 → 区域 → 房间（用「 / 」接起来）。 */
export function bubblePathText(bubble, node) {
  const nodes = bubble && Array.isArray(bubble.nodes) ? bubble.nodes : [];
  const byId = new Map(nodes.map((n) => [String(n.id), n]));
  const parts = [];
  let cur = node;
  const seen = new Set();
  while (cur && !seen.has(String(cur.id))) {
    seen.add(String(cur.id));
    parts.unshift(String(cur.label || cur.id || ''));
    cur = cur.parentId ? byId.get(String(cur.parentId)) || null : null;
  }
  return parts.join(' / ');
}

/** 概念图照片卡的宽高比（不知道尺寸时退回 16:9）。 */
export function conceptAspect(info) {
  const w = Number(info && info.width);
  const h = Number(info && info.height);
  return (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) ? w / h : 16 / 9;
}

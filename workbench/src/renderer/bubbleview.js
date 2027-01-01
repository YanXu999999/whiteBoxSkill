// 气泡图：流程图旁边的「快速定位关系」草图。
//
// 与流程图的分工（2026-12-22 用户定稿）：
//   · 流程图只梳理先后；气泡图梳理位置、通道和体量。
//   · 每个流程节点（含开始 / 结束）对应一个同名的外层“场景”气泡；下面可再嵌 区域 → 房间。
//   · 气泡位置、半径是手摆的主观草图（不换算米）；通道箭头只表示“走不走得通”。
//   · 通道模式 / 流程模式二选一：通道模式中性气泡+灰箭头；流程模式显示顺序号、
//     照流程图的蓝实线 / 黄虚线 / 紫点线画先后关系。两种模式共用同一批气泡位置。
//   · 数据存 level.json 的可选顶层 `bubble`：{ nodes:[{id,flowId,label,parentId,x,y,r,focusId?,seconds?,...}], edges:[...] }
//     其中时长 / 强度 / 高度直接读写 flow.nodes 的 seconds / intensity / heightMin / heightMax / height。
//   · 页面只跟 CSS 主题变量取色：深浅外观切换时不用重建数据，整张图跟着变。
//   · 概念图（2026-12-22）：每个气泡可选一张气氛参考图（bubble.nodes[].concept）+ 关键词 + 出图说明；
//     缩略图挂在气泡右下角（跟着移动 / 缩放），点缩略图看大图；数据只存相对关卡的图库路径。

import {
  conceptOfNode, ensureNodeConcept, formatKeywords, parseKeywordsInput, conceptPromptText, conceptStyleOf,
  countConceptRefs, CONCEPT_PLACEHOLDER_NOTE, conceptAspect,
} from '../shared/concept.js';

const ROOT_R = 66;
const CHILD_R = 46;
const GRID_X0 = 150;
const GRID_Y0 = 150;
const GRID_DX = 190;
const GRID_DY = 174;
const GRID_COLS = 3;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const finite = (v) => Number.isFinite(Number(v));

export function ensureBubbleData(doc) {
  if (!doc || typeof doc !== 'object') return { nodes: [], edges: [] };
  if (!doc.bubble || typeof doc.bubble !== 'object' || Array.isArray(doc.bubble)) doc.bubble = {};
  const b = doc.bubble;
  if (!Array.isArray(b.nodes)) b.nodes = [];
  if (!Array.isArray(b.edges)) b.edges = [];
  b.nodes = b.nodes.filter((n) => n && typeof n === 'object' && String(n.id || '').trim());
  b.edges = b.edges.filter((e) => e && typeof e === 'object' && e.from && e.to);
  if (b.conceptStyle != null && typeof b.conceptStyle !== 'string') b.conceptStyle = String(b.conceptStyle);
  for (const n of b.nodes) {
    n.id = String(n.id);
    n.label = String(n.label == null ? '' : n.label);
    n.parentId = String(n.parentId || '');
    if (n.flowId != null) n.flowId = String(n.flowId);
    n.x = finite(n.x) ? Number(n.x) : GRID_X0;
    n.y = finite(n.y) ? Number(n.y) : GRID_Y0;
    n.r = clamp(finite(n.r) ? Number(n.r) : ROOT_R, 20, 400);
    ensureNodeConcept(n);
  }
  for (const e of b.edges) {
    e.id = String(e.id || '');
    e.from = String(e.from);
    e.to = String(e.to);
    e.direction = e.direction === 'two-way' ? 'two-way' : 'one-way';
  }
  return b;
}

function newBubbleId(b) {
  const used = new Set(b.nodes.map((n) => n.id));
  for (let i = 1; i < 100000; i += 1) {
    const id = `b${i}`;
    if (!used.has(id)) return id;
  }
  return `b${Date.now()}`;
}

function slotFor(b, indexHint) {
  const taken = (x, y) => b.nodes.some((n) => Math.hypot((Number(n.x) || 0) - x, (Number(n.y) || 0) - y) < (Number(n.r) || ROOT_R) + 12);
  const start = Math.max(0, Number(indexHint) || 0);
  for (let i = start; i < start + 500; i += 1) {
    const x = GRID_X0 + (i % GRID_COLS) * GRID_DX;
    const y = GRID_Y0 + Math.floor(i / GRID_COLS) * GRID_DY;
    if (!taken(x, y)) return { x, y };
  }
  return { x: GRID_X0, y: GRID_Y0 };
}

/** 让气泡数据跟流程图对齐：每个流程节点有一个同名外层气泡；缺失的按流程顺序补到空位。 */
export function syncFlowBubbles(doc) {
  const b = ensureBubbleData(doc);
  const flowNodes = (doc && doc.flow && Array.isArray(doc.flow.nodes)) ? doc.flow.nodes.filter((n) => n && n.id) : [];
  for (let i = 0; i < flowNodes.length; i += 1) {
    const fn = flowNodes[i];
    const id = String(fn.id);
    const label = String(fn.label || id);
    let bub = b.nodes.find((n) => n.flowId === id);
    if (!bub) {
      let id2 = `f-${id}`;
      if (b.nodes.some((n) => n.id === id2)) id2 = newBubbleId(b);
      const slot = slotFor(b, i);
      bub = { id: id2, flowId: id, label, parentId: '', x: slot.x, y: slot.y, r: ROOT_R };
      b.nodes.push(bub);
    } else {
      bub.label = label;
      bub.parentId = '';
      if (!finite(bub.r)) bub.r = ROOT_R;
    }
  }
  return b;
}

export function bubbleNodeById(b, id) {
  return (b.nodes || []).find((n) => n.id === id) || null;
}

export function bubbleDepth(b, id) {
  let n = bubbleNodeById(b, id);
  let depth = 0;
  const seen = new Set();
  while (n && n.parentId && !seen.has(n.id)) {
    seen.add(n.id);
    n = bubbleNodeById(b, n.parentId);
    depth += 1;
    if (depth > 20) break;
  }
  return depth;
}

export function bubbleDescendants(b, id) {
  const out = [];
  const stack = [id];
  const seen = new Set([id]);
  while (stack.length) {
    const cur = stack.pop();
    for (const n of b.nodes) {
      if (n.parentId === cur && !seen.has(n.id)) {
        seen.add(n.id);
        out.push(n.id);
        stack.push(n.id);
      }
    }
  }
  return out;
}

function isAncestor(b, ancestorId, nodeId) {
  let n = bubbleNodeById(b, nodeId);
  const seen = new Set();
  while (n && n.parentId && !seen.has(n.id)) {
    if (n.parentId === ancestorId) return true;
    seen.add(n.id);
    n = bubbleNodeById(b, n.parentId);
  }
  return false;
}

/** 流程模式里气泡上的顺序号：开始 → 1 → 2 … → 结束。
 *  交界（junction）只是流程图的段落边界圆：气泡图上不给它角标（不显示「交界」二字）。 */
export function flowOrdinals(doc) {
  const nodes = (doc && doc.flow && Array.isArray(doc.flow.nodes)) ? doc.flow.nodes.filter((n) => n && n.id) : [];
  const map = new Map();
  let n = 0;
  for (const node of nodes) {
    const role = node.role || '';
    if (role === 'start') map.set(String(node.id), '开始');
    else if (role === 'end') map.set(String(node.id), '结束');
    else if (role !== 'junction') {
      n += 1;
      map.set(String(node.id), String(n));
    }
  }
  return map;
}

/** 当前流程节点对应的“高”文字：手填区间优先，其次单值，再其次所属区域 z 范围。 */
export function bubbleHeightText(doc, flowNode) {
  if (!flowNode) return '';
  if (finite(flowNode.heightMin) && finite(flowNode.heightMax)) return `高${flowNode.heightMin}~${flowNode.heightMax}m`;
  if (finite(flowNode.heightMin) && !finite(flowNode.heightMax)) return `高${flowNode.heightMin}m`;
  if (finite(flowNode.height) && flowNode.height !== '' && flowNode.height != null) return `高${flowNode.height}m`;
  const areaId = flowNode.areaId;
  if (areaId) {
    const area = (doc.areas || []).find((a) => a && a.id === areaId);
    if (area && Array.isArray(area.aabb) && area.aabb.length >= 6 && finite(area.aabb[4]) && finite(area.aabb[5])) {
      return `z ${area.aabb[4]}~${area.aabb[5]}m`;
    }
  }
  return '';
}

export function bubbleMetaText(doc, flowNode) {
  if (!flowNode) return '';
  const parts = [];
  const sec = Number(flowNode.seconds);
  if (Number.isFinite(sec) && sec > 0) parts.push(`${Number.isInteger(sec) ? sec : Math.round(sec * 10) / 10}s`);
  const inten = Number(flowNode.intensity);
  if (Number.isInteger(inten) && inten >= 1 && inten <= 5) parts.push(`强度${inten}`);
  const h = bubbleHeightText(doc, flowNode);
  if (h) parts.push(h);
  return parts.join(' · ');
}

function parseHeightText(text) {
  const s = String(text == null ? '' : text).trim().replace(/^高|m$/g, '').replace(/^z\s*/i, '');
  if (!s) return { heightMin: undefined, heightMax: undefined, height: undefined };
  let m = /^(-?\d+(?:\.\d+)?)\s*[~～-]\s*(-?\d+(?:\.\d+)?)$/.exec(s);
  if (m) return { heightMin: Number(m[1]), heightMax: Number(m[2]), height: undefined };
  m = /^(-?\d+(?:\.\d+)?)$/.exec(s);
  if (m) return { heightMin: undefined, heightMax: undefined, height: Number(m[1]) };
  return null;
}

function wrapLabel(label, maxChars) {
  const chars = Array.from(String(label == null ? '' : label));
  if (chars.length <= maxChars) return [chars.join('')];
  const lines = [];
  for (let i = 0; i < chars.length && lines.length < 3; i += maxChars) {
    let line = chars.slice(i, i + maxChars).join('');
    if (i + maxChars < chars.length && lines.length === 2) line = `${line.slice(0, Math.max(1, maxChars - 1))}…`;
    lines.push(line);
  }
  return lines;
}

/** 概念图关键词的小字换行（最多两行，超出用省略号）。 */
function wrapKeywords(text, maxChars, maxLines = 2) {
  const chars = Array.from(String(text == null ? '' : text));
  const lim = Math.max(2, Math.floor(maxChars) || 2);
  if (chars.length <= lim) return [chars.join('')];
  const lines = [];
  for (let i = 0; i < chars.length && lines.length < maxLines; i += lim) {
    let line = chars.slice(i, i + lim).join('');
    if (i + lim < chars.length && lines.length === maxLines - 1) {
      line = `${chars.slice(i, i + lim - 1).join('')}…`;
    }
    lines.push(line);
  }
  return lines;
}

function escapeXml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** 手绘感：气泡不是正圆，是「不太规则的圆」。每条边按 id 固定一组柔和的径向起伏，
 *  同一气泡每次渲染、拖动、缩放都是同一个形状，不会来回抖。 */
function blobSeed(text) {
  let h = 2166136261;
  const s = String(text || 'bubble');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function blobParams(node) {
  const h = blobSeed(node && node.id);
  const u = (shift) => ((h >>> shift) & 1023) / 1023;
  const small = node && !node.flowId ? 0.72 : 1; // 子泡小一些，起伏也收一点，免得字边太挤
  return {
    p0: u(0) * Math.PI * 2,
    p1: u(5) * Math.PI * 2,
    p2: u(10) * Math.PI * 2,
    p3: u(15) * Math.PI * 2,
    a1: (0.056 + u(20) * 0.022) * small,
    a2: (0.032 + u(25) * 0.016) * small,
    a3: (0.018 + u(28) * 0.009) * small,
  };
}

/** 气泡在某个方向上的外沿半径（像素）：箭头贴边、缩放手柄、角标都用它，和画出来的轮廓同一条曲线。 */
export function bubbleBlobRadius(node, angle) {
  const p = blobParams(node);
  const r = Number(node && node.r) || 30;
  const k = 1
    + p.a1 * Math.sin(2 * angle + p.p1)
    + p.a2 * Math.sin(3 * angle + p.p2)
    + p.a3 * Math.sin(5 * angle + p.p3);
  return r * Math.max(0.72, Math.min(1.28, k));
}

/** 闭合的手绘轮廓（SVG path d）：按角度采样成轻微起伏的圆，不追求正圆。 */
export function bubbleBlobPath(node, samples = 56) {
  const p = blobParams(node);
  const n = Math.max(16, Math.min(120, Math.floor(samples) || 56));
  const x = Number(node && node.x) || 0;
  const y = Number(node && node.y) || 0;
  let d = '';
  for (let i = 0; i < n; i += 1) {
    const angle = p.p0 + (i / n) * Math.PI * 2;
    const rr = bubbleBlobRadius(node, angle);
    d += `${i ? 'L' : 'M'}${(x + Math.cos(angle) * rr).toFixed(2)} ${(y + Math.sin(angle) * rr).toFixed(2)} `;
  }
  return `${d}Z`;
}

function arrowEndpoints(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const angle = Math.atan2(dy, dx);
  // 箭头端点贴着不规则轮廓：用同一个径向函数算边界，不拿外接圆硬套。
  const ra = bubbleBlobRadius(a, angle);
  const rb = bubbleBlobRadius(b, angle + Math.PI);
  return {
    x1: a.x + ux * (ra + 1), y1: a.y + uy * (ra + 1),
    x2: b.x - ux * (rb + 3), y2: b.y - uy * (rb + 3),
  };
}

function edgeClass(route) {
  if (route === 'secondary') return 'secondary';
  if (route === 'special') return 'special';
  return 'main';
}

function markerId(kind, cls, side) {
  return `bub-${kind}-${cls}-${side}`;
}

function buildDefs() {
  const out = [];
  for (const kind of ['flow', 'channel']) {
    const classes = kind === 'flow' ? ['main', 'secondary', 'special'] : ['channel'];
    for (const cls of classes) {
      out.push(`<marker id="${markerId(kind, cls, 'end')}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--bub-${kind === 'flow' ? cls : 'channel'})"/></marker>`);
      out.push(`<marker id="${markerId(kind, cls, 'start')}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10,0 L0,5 L10,10 z" fill="var(--bub-${kind === 'flow' ? cls : 'channel'})"/></marker>`);
    }
  }
  return `<defs>${out.join('')}</defs>`;
}

function bubbleFillClass(depth) {
  return depth === 0 ? 'root' : depth === 1 ? 'area' : 'room';
}

/**
 * 创建一个气泡图视图（一个 host 一个实例）。options:
 *   getDoc() → state.doc
 *   onChange(change)            数据改完后调用（主进程负责标记 dirty / 自动保存）
 *   onSelectFlow(flowId|null)   选中气泡时通知分屏在左边高亮对应流程节点
 *   onFlowLabel(flowId,label)   在气泡图里改了流程节点名字时通知主进程同步流程图
 *   toast(text,tone)
 */
export function createBubbleView(host, options = {}) {
  const getDoc = options.getDoc || (() => null);
  const onChange = options.onChange || (() => {});
  const onSelectFlow = options.onSelectFlow || (() => {});
  const onFlowLabel = options.onFlowLabel || (() => {});
  const toast = options.toast || (() => {});
  const getConceptImages = options.getConceptImages || (() => ({}));
  const onPreviewConcept = options.onPreviewConcept || (() => {});

  let mode = 'channel';
  let selectedId = '';
  let selectedEdgeId = '';
  let connectFrom = '';
  let view = null;
  let installed = false;
  let conceptsShown = true;
  let notesOpenId = '';
  let styleOpen = false;

  function doc() { return getDoc(); }
  function bubble() {
    const d = doc();
    if (!d) return null;
    return syncFlowBubbles(d);
  }
  function flowNodeOf(flowId) {
    const d = doc();
    if (!d || !flowId) return null;
    return ((d.flow && d.flow.nodes) || []).find((n) => n && String(n.id) === String(flowId)) || null;
  }
  function rootOfBubble(b, node) {
    let n = node;
    const seen = new Set();
    while (n && n.parentId && !seen.has(n.id)) {
      seen.add(n.id);
      n = bubbleNodeById(b, n.parentId);
    }
    return n && n.flowId ? n : null;
  }
  function emitChange() {
    try { onChange({ mode }); } catch { /* 忽略 */ }
  }
  function touch() {
    emitChange();
    render();
  }
  function selectedBubble() {
    const b = bubble();
    return b ? bubbleNodeById(b, selectedId) : null;
  }
  function announceFlowSelection() {
    const b = bubble();
    if (!b) return;
    const node = bubbleNodeById(b, selectedId);
    if (node) {
      const root = rootOfBubble(b, node);
      onSelectFlow(root ? root.flowId : null);
    } else if (selectedEdgeId) {
      const edge = b.edges.find((e) => e.id === selectedEdgeId);
      if (edge) {
        const n = bubbleNodeById(b, edge.from);
        const root = n ? rootOfBubble(b, n) : null;
        onSelectFlow(root ? root.flowId : null);
      }
    } else onSelectFlow(null);
  }

  function canvasBounds(b) {
    let w = 820;
    let h = 560;
    for (const n of b.nodes) {
      w = Math.max(w, n.x + n.r + 120);
      h = Math.max(h, n.y + n.r + 120);
    }
    return { w, h };
  }

  function clientToWorld(ev, svg) {
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX; pt.y = ev.clientY;
    const mat = svg.getScreenCTM();
    if (!mat) return { x: 0, y: 0 };
    const loc = pt.matrixTransform(mat.inverse());
    return { x: loc.x, y: loc.y };
  }

  function edgeHitHtml(edge, cls, kind, dashed) {
    const a = edge.a;
    const b = edge.b;
    const { x1, y1, x2, y2 } = arrowEndpoints(a, b);
    const two = edge.direction === 'two-way';
    const end = `url(#${markerId(kind, cls, 'end')})`;
    const start = two ? ` marker-start="url(#${markerId(kind, cls, 'start')})"` : '';
    const dash = dashed ? ' stroke-dasharray="7 5"' : '';
    return `<g class="bubble-edge ${kind} ${cls}" data-edge="${escapeXml(edge.id)}">
      <path class="bubble-edge-hit" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="transparent" stroke-width="14" />
      <path class="bubble-edge-line" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="var(--bub-${kind === 'flow' ? cls : 'channel'})" stroke-width="${kind === 'flow' ? (cls === 'main' ? 2.6 : 1.8) : 1.8}" stroke-linecap="round"${dash}${start} marker-end="${end}" />
    </g>`;
  }

  function render() {
    const d = doc();
    if (!d) { host.innerHTML = ''; return; }
    const b = bubble();
    if (!b) return;
    // 选中的东西没了：清掉，免得侧栏停在不存在的对象上
    if (selectedId && !bubbleNodeById(b, selectedId)) selectedId = '';
    if (selectedEdgeId && !b.edges.some((e) => e.id === selectedEdgeId)) selectedEdgeId = '';
    const bounds = canvasBounds(b);
    if (!view) view = { x: 0, y: 0, w: bounds.w, h: bounds.h };
    view.w = Math.max(160, view.w);
    view.h = Math.max(140, view.h);

    const depths = new Map(b.nodes.map((n) => [n.id, bubbleDepth(b, n.id)]));
    const sorted = b.nodes.slice().sort((a, c) => (depths.get(a.id) - depths.get(c.id)) || ((c.r || 0) - (a.r || 0)));
    const flowEdges = (d.flow && Array.isArray(d.flow.edges)) ? d.flow.edges : [];
    const ord = flowOrdinals(d);
    const flowRoots = new Map(b.nodes.filter((n) => n.flowId).map((n) => [n.flowId, n]));

    const edgeHtml = [];
    if (mode === 'flow') {
      const rootList = b.nodes.filter((n) => n.flowId);
      for (let i = 0; i < flowEdges.length; i += 1) {
        const e = flowEdges[i];
        const a = flowRoots.get(String(e.from));
        const c = flowRoots.get(String(e.to));
        if (!a || !c) continue;
        edgeHtml.push(edgeHitHtml({ id: `flow-${i}`, a, b: c, direction: e.direction || 'one-way' }, edgeClass(e.route || 'main'), 'flow', (e.route || 'main') !== 'main'));
      }
    } else {
      for (const e of b.edges) {
        const a = bubbleNodeById(b, e.from);
        const c = bubbleNodeById(b, e.to);
        if (!a || !c) continue;
        edgeHtml.push(edgeHitHtml({ ...e, a, b: c }, 'channel', 'channel', false));
      }
    }

    const nodeHtml = [];
    for (const n of sorted) {
      const depth = depths.get(n.id) || 0;
      const fn = n.flowId ? flowNodeOf(n.flowId) : null;
      const meta = n.flowId ? bubbleMetaText(d, fn) : '';
      const selected = n.id === selectedId;
      const isConnectSource = n.id === connectFrom;
      const lines = wrapLabel(n.label || '未命名', Math.max(3, Math.floor((n.r * 0.88) / 15)));
      const lineH = Math.max(10, Math.min(16, n.r / 4.5));
      const metaSize = Math.max(8, Math.min(11, n.r / 6.5));
      const y0 = n.y - ((lines.length - 1) * lineH) / 2 + (meta ? -metaSize * 0.5 : 0);
      const text = lines.map((line, i) => `<tspan x="${n.x.toFixed(1)}" y="${(y0 + i * lineH).toFixed(1)}">${escapeXml(line)}</tspan>`).join('');
      const metaLine = meta ? `<text class="bubble-meta" x="${n.x.toFixed(1)}" y="${(n.y + ((lines.length - 1) * lineH) / 2 + lineH * 0.95).toFixed(1)}" text-anchor="middle" font-size="${metaSize.toFixed(1)}">${escapeXml(meta)}</text>` : '';
      const blobD = bubbleBlobPath(n);
      const bp = blobParams(n);
      const sketchRot = (((bp.p2 * 180) / Math.PI) % 5) - 2.5;
      const badgeAngle = -Math.PI * 0.75;
      const badgeR = bubbleBlobRadius(n, badgeAngle);
      const badgeX = n.x + Math.cos(badgeAngle) * badgeR;
      const badgeY = n.y + Math.sin(badgeAngle) * badgeR;
      const badgeSize = Math.max(9, Math.min(16, n.r * 0.19));
      const badgeText = n.flowId ? (ord.get(n.flowId) || '') : '';
      const badge = mode === 'flow' && n.flowId && badgeText
        ? `<g class="bubble-badge"><circle cx="${badgeX.toFixed(1)}" cy="${badgeY.toFixed(1)}" r="${badgeSize.toFixed(1)}" /><text x="${badgeX.toFixed(1)}" y="${(badgeY + 4).toFixed(1)}" text-anchor="middle">${escapeXml(badgeText)}</text></g>`
        : '';
      const handleAngle = Math.PI * 0.25;
      const handleR = bubbleBlobRadius(n, handleAngle) + 4;
      const handle = selected
        ? `<circle class="bubble-resize" data-bubble-resize="${escapeXml(n.id)}" cx="${(n.x + Math.cos(handleAngle) * handleR).toFixed(1)}" cy="${(n.y + Math.sin(handleAngle) * handleR).toFixed(1)}" r="6" />`
        : '';
      nodeHtml.push(`<g class="bubble-node depth-${depth} ${depth === 0 ? 'is-root' : ''} ${selected ? 'selected' : ''} ${isConnectSource ? 'connect-source' : ''}" data-bubble-id="${escapeXml(n.id)}">
        <path class="bubble-shape" d="${blobD}" />
        <path class="bubble-sketch" d="${blobD}" transform="rotate(${sketchRot.toFixed(2)} ${n.x.toFixed(1)} ${n.y.toFixed(1)})" />
        <text class="bubble-label" text-anchor="middle" font-size="${Math.max(11, Math.min(15, n.r / 3.8)).toFixed(1)}">${text}</text>
        ${metaLine}${badge}${handle}
      </g>`);
    }

    // 概念图缩略图卡：挂在气泡右下外侧，跟着气泡的位置 / 半径走（不改气泡本体、不遮名字）。
    // 关键词显示在卡片下面；词为空时写「待出图后总结」。箭头和其他画面照旧画。
    const conceptImages = getConceptImages() || {};
    const conceptHtml = [];
    if (conceptsShown) {
      for (const n of sorted) {
        const c = conceptOfNode(n);
        if (!c.image) continue;
        const img = conceptImages[c.image] || null;
        const ratio = conceptAspect(img);
        const tw = Math.round(clamp(n.r * 1.02, 46, 112));
        const ch = Math.round(tw / ratio);
        const angle = Math.PI * 0.25;
        const rr = bubbleBlobRadius(n, angle);
        const gap = Math.max(8, n.r * 0.1);
        const rad = rr + gap + (tw + ch) / (2 * Math.SQRT2);
        const cx = n.x + Math.cos(angle) * rad;
        const cy = n.y + Math.sin(angle) * rad;
        const x = cx - tw / 2;
        const y = cy - ch / 2;
        const kw = c.keywords.length ? c.keywords.join('、') : CONCEPT_PLACEHOLDER_NOTE;
        const kwSize = clamp(tw / 6.4, 8, 10.5);
        const kwLines = wrapKeywords(kw, Math.max(2, Math.floor(tw / (kwSize * 1.02))), 2);
        const kwHtml = kwLines.map((line, i) => `<tspan x="${cx.toFixed(1)}" y="${(cy + ch / 2 + 11 + i * kwSize * 1.25).toFixed(1)}">${escapeXml(line)}</tspan>`).join('');
        const kwBottom = cy + ch / 2 + 11 + (kwLines.length - 1) * kwSize * 1.25 + 3;
        let contentHtml;
        if (img && img.dataUrl) {
          contentHtml = `<image class="bubble-concept-img" href="${escapeXml(img.dataUrl)}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${tw}" height="${ch}" preserveAspectRatio="xMidYMid slice" />`;
        } else {
          contentHtml = `<rect class="bubble-concept-empty" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${tw}" height="${ch}" />
            <text class="bubble-concept-wait" x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="9">${img && img.error ? '图片缺失' : '读取中…'}</text>`;
        }
        conceptHtml.push(`<g class="bubble-concept-card" data-bubble-concept-open="${escapeXml(n.id)}">
          <title>概念图 · ${escapeXml(n.label || n.id)}（点一下看大图）</title>
          ${contentHtml}
          <rect class="bubble-concept-frame" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${tw}" height="${ch}" fill="none" />
          <text class="bubble-concept-kw" text-anchor="middle" font-size="${kwSize.toFixed(1)}">${kwHtml}</text>
          <rect class="bubble-concept-hit" x="${(x - 2).toFixed(1)}" y="${(y - 2).toFixed(1)}" width="${tw + 4}" height="${Math.max(8, kwBottom - y + 2).toFixed(1)}" fill="transparent" />
        </g>`);
      }
    }

    const sel = selectedBubble();
    const selEdge = selectedEdgeId ? b.edges.find((e) => e.id === selectedEdgeId) : null;
    const depthSel = sel ? bubbleDepth(b, sel.id) : -1;
    const canChild = Boolean(sel) && depthSel < 2 && (sel.flowId || !sel.flowId);
    const selRoot = sel ? rootOfBubble(b, sel) : null;
    const deepOptions = selRoot ? b.nodes.filter((n) => !n.flowId) : [];

    let inspector = '<div class="bubble-inspector muted">点一个气泡选中：拖动改位置，拉右下角手柄改大小；点「加子泡」或把普通气泡拖进去做嵌套。</div>';
    if (sel) {
      const fn = sel.flowId ? flowNodeOf(sel.flowId) : null;
      const layerName = depthSel === 0 ? '场景' : depthSel === 1 ? '区域' : '房间';
      const nameInput = `<label class="bub-field">名字 <input data-bub-field="label" value="${escapeXml(sel.label || '')}" /></label>`;
      const metaInputs = fn ? `
        <label class="bub-field">时长 <input data-bub-field="seconds" inputmode="decimal" value="${finite(fn.seconds) ? fn.seconds : ''}" /><span class="bub-unit">s</span></label>
        <label class="bub-field">强度 <input data-bub-field="intensity" inputmode="numeric" value="${finite(fn.intensity) ? fn.intensity : ''}" title="1 放松 → 5 高压" /></label>
        <label class="bub-field">高度 <input data-bub-field="height" placeholder="如 0~8 或 10" value="${escapeXml(fn.heightMin != null || fn.heightMax != null || fn.height != null ? (fn.heightMin != null || fn.heightMax != null ? `${fn.heightMin ?? 0}~${fn.heightMax ?? 0}` : String(fn.height)) : (bubbleHeightText(d, fn) ? '' : ''))}" /></label>` : '';
      const focusSel = selRoot ? `<label class="bub-field" title="点这个流程步骤时，气泡图上亮哪个气泡">流程对应 <select data-bub-focus="1"><option value="">它自己（${escapeXml(selRoot.label || '')}）</option>${deepOptions.map((n) => `<option value="${escapeXml(n.id)}" ${fn && fn.bubbleId === n.id ? 'selected' : ''}>${escapeXml(n.label || n.id)}</option>`).join('')}</select></label>` : '';
      inspector = `<div class="bubble-inspector">
        <span class="bub-layer">${layerName}气泡</span>
        ${nameInput}${metaInputs}
        <span class="spacer"></span>
        ${focusSel}
        <button class="btn tiny" data-bubble-action="add-child" ${canChild ? '' : 'disabled'}>＋子泡</button>
        <button class="btn tiny" data-bubble-action="connect" ${connectFrom === sel.id ? 'on' : ''}>${connectFrom === sel.id ? '取消连通道' : '连通道'}</button>
        ${sel.flowId ? '' : '<button class="btn tiny" data-bubble-action="delete-bubble">删气泡</button>'}
      </div>`;
    } else if (selEdge) {
      const from = bubbleNodeById(b, selEdge.from);
      const to = bubbleNodeById(b, selEdge.to);
      inspector = `<div class="bubble-inspector">
        选中通道：<b>${escapeXml(from ? from.label : '?')}</b> → <b>${escapeXml(to ? to.label : '?')}</b>
        <button class="btn tiny" data-bubble-action="toggle-edge">${selEdge.direction === 'two-way' ? '双向（点击改单向）' : '单向（点击改双向）'}</button>
        <button class="btn tiny" data-bubble-action="delete-edge">删通道</button>
      </div>`;
    }
    if (connectFrom) inspector += '<div class="bubble-hint">连通道：点另一个气泡完成（点自己取消）。通道只表示能不能走通，与流程先后无关。</div>';

    // 概念图：选中气泡后在同一条属性区里换图 / 改关键词 / 写出图说明 / 复制提示词。
    let conceptPanel = '';
    if (sel) {
      const c = conceptOfNode(sel);
      const img = c.image ? (conceptImages[c.image] || null) : null;
      const hasImage = Boolean(c.image);
      const mini = hasImage
        ? (img && img.dataUrl
          ? `<img class="bubble-concept-mini" src="${img.dataUrl}" alt="" />`
          : `<span class="bubble-concept-mini-empty">${img && img.error ? '图片缺失' : '读取中…'}</span>`)
        : '<span class="muted small">还没有图</span>';
      const btns = hasImage
        ? `<button class="btn tiny" data-bubble-action="concept-pick-image">更换图片…</button>
           <button class="btn tiny" data-bubble-action="concept-remove-image">移除图片</button>`
        : `<button class="btn tiny" data-bubble-action="concept-add-placeholder" title="生成一张写着气泡名的 16:9 占位图">＋ 占位图</button>
           <button class="btn tiny" data-bubble-action="concept-pick-image">选本地图片…</button>`;
      const kwField = hasImage
        ? `<label class="bub-field bub-concept-kw-field" title="出图后由 AI 看图总结 3–5 个中文词；你确认后写入。改词会自动同步 design.md 的关键词节">关键词
             <input data-bub-concept="keywords" value="${escapeXml(formatKeywords(c.keywords))}" placeholder="${escapeXml(CONCEPT_PLACEHOLDER_NOTE)}（3–5 个中文词，顿号分隔）" /></label>`
        : '';
      conceptPanel = `<div class="bubble-inspector bubble-concept-inspector">
        <span class="bub-layer">概念图</span>
        ${mini}
        ${btns}
        ${kwField}
        <span class="spacer"></span>
        <button class="btn tiny${notesOpenId === sel.id ? ' on' : ''}" data-bubble-action="concept-notes-toggle">${notesOpenId === sel.id ? '收起出图说明' : '出图说明'}</button>
        <button class="btn tiny" data-bubble-action="concept-copy-prompt" title="把自定义出图要求 + 设计摘要 + 统一画风要求拼成一份可复制的提示词">复制出图提示词</button>
      </div>`;
      if (notesOpenId === sel.id) {
        conceptPanel += `<div class="bubble-concept-notes">
          <label><span>自定义出图要求</span><textarea data-bub-concept="request" rows="2" placeholder="你写：希望这张图画成什么样、画面里有什么、什么感觉…">${escapeXml(c.request)}</textarea></label>
          <label><span>设计摘要</span><textarea data-bub-concept="summary" rows="2" placeholder="从设计文档里整理出来的关键信息（我可以帮你写初稿，你可改）">${escapeXml(c.summary)}</textarea></label>
          <div class="muted small">出图时把两段和「统一画风」拼在一起复制。这里不调用 AI；改完自动保存，流程备份也带着。</div>
        </div>`;
      }
    }
    const styleBox = styleOpen
      ? `<div class="bubble-style-box">
          <label><span>统一画风要求（全关共用，选填）</span>
            <textarea data-bub-style="1" rows="2" placeholder="所有概念图共用的画风 / 色调 / 不要文字水印之类">${escapeXml(conceptStyleOf(d))}</textarea></label>
        </div>`
      : '';

    const modeLabel = mode === 'channel' ? '通道' : '流程';
    const html = `<div class="bubble-view mode-${mode}" data-bubble-mode-view="${mode}">
      <div class="bubble-bar">
        <div class="seg bubble-mode" aria-label="气泡图显示内容">
          <button data-bubble-mode="channel" class="${mode === 'channel' ? 'active' : ''}" title="看位置与通道：中性气泡、灰箭头（按（~）切换）">通道</button>
          <button data-bubble-mode="flow" class="${mode === 'flow' ? 'active' : ''}" title="套用流程图先后：序号 + 路线样式（按（~）切换）">流程</button>
        </div>
        <span class="bubble-mode-label">当前：${modeLabel}${mode === 'channel' ? '（位置 · 连通）' : '（先后 · 路线）'}（<kbd>~</kbd>）切换</span>
        <span class="spacer"></span>
        <span class="muted">${
          mode === 'channel'
            ? '通道箭头只表示能不能走通'
            : '同流程图：主蓝实线 · 次黄虚线 · 特紫点线'
        }</span>
        <span class="muted">右键拖动画布 · 滚轮缩放</span>
        <button class="btn tiny${styleOpen ? ' on' : ''}" data-bubble-action="concept-style-toggle" title="全关概念图共用的一段画风要求（选填）">统一画风</button>
        <button class="btn tiny${conceptsShown ? ' on' : ''}" data-bubble-action="toggle-concepts" title="显示 / 隐藏气泡右下角的概念图缩略图与关键词">概念图 ${conceptsShown ? '显示中' : '已隐藏'}</button>
        <button class="btn tiny" data-bubble-action="fill-placeholders" title="给还没有概念图的流程外层气泡各生成一张占位图（子气泡在选中后单独加）">给外泡铺占位图</button>
        <button class="btn tiny" data-bubble-action="fit">全图</button>
      </div>
      ${styleBox}
      ${inspector}
      ${conceptPanel}
      <div class="bubble-stage">
        <svg class="bubble-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${view.x.toFixed(1)} ${view.y.toFixed(1)} ${view.w.toFixed(1)} ${view.h.toFixed(1)}" role="img" aria-label="气泡图">
          ${buildDefs()}
          <rect class="bubble-bg" x="${view.x - 4000}" y="${view.y - 4000}" width="${view.w + 8000}" height="${view.h + 8000}" fill="transparent" />
          ${edgeHtml.join('\n')}
          ${nodeHtml.join('\n')}
          ${conceptHtml.join('\n')}
        </svg>
      </div>
    </div>`;
    host.innerHTML = html;
    installOnce();
  }

  function reRender() { render(); }

  function pointerDown(ev) {
    if (ev.button !== 0 && ev.button !== 2) return;
    const d = doc();
    if (!d) return;
    const b = bubble();
    if (!b) return;
    const svg = host.querySelector('.bubble-svg');
    if (!svg) return;
    // 只有画布（气泡 / 通道 / 空白）才归这里管。工具栏的按钮、输入框、下拉框
    // 不能在这里被「空白处拖动画布」的 preventDefault 吃掉指针事件，否则点了没反应。
    if (!ev.target || !ev.target.closest || !ev.target.closest('.bubble-svg')) return;
    // 平移统一走右键（和 2D 白盒画布一致）：右键在画布任意处拖动都是平移画布，不碰气泡。
    if (ev.button === 2) {
      ev.preventDefault(); ev.stopPropagation();
      svg.classList.add('panning');
      startGesture({ kind: 'pan', startClient: { x: ev.clientX, y: ev.clientY }, origView: { ...view } });
      return;
    }
    // 点概念图缩略图 / 关键词：选中所属气泡并看大图（不触发气泡拖动）。
    const conceptEl = ev.target.closest && ev.target.closest('[data-bubble-concept-open]');
    if (conceptEl) {
      ev.preventDefault(); ev.stopPropagation();
      const id = conceptEl.getAttribute('data-bubble-concept-open') || '';
      if (bubbleNodeById(b, id)) {
        selectedId = id; selectedEdgeId = ''; connectFrom = '';
        render(); announceFlowSelection();
        try { onPreviewConcept(id); } catch { /* 忽略 */ }
      }
      return;
    }
    const resizeEl = ev.target.closest && ev.target.closest('[data-bubble-resize]');
    if (resizeEl) {
      ev.preventDefault(); ev.stopPropagation();
      const node = bubbleNodeById(b, resizeEl.getAttribute('data-bubble-resize'));
      if (!node) return;
      startGesture({
        kind: 'resize', nodeId: node.id, start: clientToWorld(ev, svg), origR: node.r,
        before: JSON.stringify(d.bubble || null),
      });
      return;
    }
    const edgeEl = ev.target.closest && ev.target.closest('[data-edge]');
    if (edgeEl) {
      ev.preventDefault(); ev.stopPropagation();
      const eid = edgeEl.getAttribute('data-edge') || '';
      if (eid.startsWith('flow-')) { return; } // 流程模式的线是派生显示，不能点选删除
      selectedEdgeId = eid; selectedId = ''; connectFrom = '';
      render(); announceFlowSelection();
      return;
    }
    const nodeEl = ev.target.closest && ev.target.closest('[data-bubble-id]');
    if (nodeEl) {
      ev.preventDefault(); ev.stopPropagation();
      const id = nodeEl.getAttribute('data-bubble-id') || '';
      const node = bubbleNodeById(b, id);
      if (!node) return;
      if (connectFrom) {
        if (connectFrom === id) { connectFrom = ''; selectedId = id; render(); return; }
        addChannel(connectFrom, id);
        connectFrom = ''; selectedId = id; selectedEdgeId = '';
        touch(); announceFlowSelection();
        return;
      }
      selectedId = id; connectFrom = ''; selectedEdgeId = '';
      const subIds = [id, ...bubbleDescendants(b, id)];
      const orig = new Map(subIds.map((sid) => { const n = bubbleNodeById(b, sid); return [sid, n ? { x: n.x, y: n.y } : { x: 0, y: 0 }]; }));
      if (node) {
        startGesture({
          kind: 'move', nodeId: id, start: clientToWorld(ev, svg), orig,
          before: JSON.stringify(d.bubble || null), moved: false,
          root: Boolean(node.flowId), origParent: node.parentId || '',
        });
      }
      render(); announceFlowSelection();
      return;
    }
    // 左键点空白：不再拖动画布（平移统一用右键）；只取消选中 / 取消「连通道」的待连接状态。
    const hadConnect = Boolean(connectFrom);
    connectFrom = '';
    if (selectedId || selectedEdgeId) {
      selectedId = ''; selectedEdgeId = '';
      render(); announceFlowSelection();
    } else if (hadConnect) {
      render();
    }
  }

  let gesture = null;
  let lastDocForMove = null;

  function startGesture(g) {
    gesture = g;
    window.addEventListener('pointermove', pointerMove, true);
    window.addEventListener('pointerup', pointerUp, true);
    window.addEventListener('pointercancel', pointerUp, true);
  }

  function endGesture() {
    gesture = null;
    window.removeEventListener('pointermove', pointerMove, true);
    window.removeEventListener('pointerup', pointerUp, true);
    window.removeEventListener('pointercancel', pointerUp, true);
  }

  function pointerMove(ev) {
    if (!gesture) return;
    const d = doc();
    const b = d ? ensureBubbleData(d) : null;
    if (!b) return;
    const svg = host.querySelector('.bubble-svg');
    if (!svg) return;
    if (gesture.kind === 'pan') {
      const scale = view.w / Math.max(1, svg.clientWidth || 1);
      view.x = gesture.origView.x - (ev.clientX - gesture.startClient.x) * scale;
      view.y = gesture.origView.y - (ev.clientY - gesture.startClient.y) * scale;
      svg.setAttribute('viewBox', `${view.x.toFixed(1)} ${view.y.toFixed(1)} ${view.w.toFixed(1)} ${view.h.toFixed(1)}`);
      return;
    }
    if (gesture.kind === 'move') {
      const node = bubbleNodeById(b, gesture.nodeId);
      if (!node) return;
      const pt = clientToWorld(ev, svg);
      let dx = pt.x - gesture.start.x;
      let dy = pt.y - gesture.start.y;
      if (!gesture.moved && Math.hypot(dx, dy) < 2) return;
      gesture.moved = true;
      for (const [sid, orig] of gesture.orig) {
        const n = bubbleNodeById(b, sid);
        if (n) { n.x = orig.x + dx; n.y = orig.y + dy; }
      }
      render();
      return;
    }
    if (gesture.kind === 'resize') {
      const node = bubbleNodeById(b, gesture.nodeId);
      if (!node) return;
      const pt = clientToWorld(ev, svg);
      const rr = Math.hypot(pt.x - node.x, pt.y - node.y);
      node.r = clamp(rr * 1.0, 22, 320);
      render();
      return;
    }
  }

  function pointerUp(ev) {
    if (!gesture) return;
    const g = gesture;
    const d = doc();
    const b = d ? ensureBubbleData(d) : null;
    if (!b) { endGesture(); return; }
    if (g.kind === 'move' && g.moved) {
      const node = bubbleNodeById(b, g.nodeId);
      if (node) {
        if (!g.root) {
          // 拖到另一个气泡里（且不是自己的子孙）→ 变成它的子泡
          let newParent = '';
          for (const other of b.nodes) {
            if (other.id === node.id) continue;
            if (bubbleDescendants(b, node.id).includes(other.id)) continue;
            if (isAncestor(b, node.id, other.id)) continue;
            const dd = Math.hypot(other.x - node.x, other.y - node.y);
            if (dd < Math.max(8, other.r * 0.82)) {
              const targetDepth = bubbleDepth(b, other.id) + 1;
              if (targetDepth <= 2 && !other.flowId) { newParent = other.id; break; }
              if (targetDepth <= 2 && other.flowId) { newParent = other.id; break; }
            }
          }
          if (newParent && newParent !== node.parentId) {
            const nextDepth = bubbleDepth(b, newParent) + 1;
            const childSubtreeDepth = Math.max(0, ...bubbleDescendants(b, node.id).map((id) => bubbleDepth(b, id) - bubbleDepth(b, node.id)));
            if (nextDepth + childSubtreeDepth <= 2) node.parentId = newParent;
            else node.parentId = g.origParent || '';
          } else if (!newParent && node.parentId) {
            const par = bubbleNodeById(b, node.parentId);
            if (par && Math.hypot(par.x - node.x, par.y - node.y) > par.r * 0.95) node.parentId = '';
          }
        }
        emitChange();
      }
    } else if (g.kind === 'resize') {
      emitChange();
    } else if (g.kind === 'pan') {
      // 不标 dirty：只是视图
    }
    endGesture();
    render();
  }

  function addChannel(fromId, toId) {
    const b = bubble();
    if (!b) return;
    if (fromId === toId) return;
    const existing = b.edges.find((e) => (e.from === fromId && e.to === toId) || (e.from === toId && e.to === fromId));
    if (existing) { toast('这两个气泡之间已经有一条通道了', ''); return; }
    let n = 1;
    const used = new Set(b.edges.map((e) => e.id));
    while (used.has(`be${n}`)) n += 1;
    b.edges.push({ id: `be${n}`, from: fromId, to: toId, direction: 'one-way' });
  }

  function addChild() {
    const b = bubble();
    const sel = selectedBubble();
    if (!b || !sel) return;
    if (bubbleDepth(b, sel.id) >= 2) { toast('三层已满：场景 → 区域 → 房间，房间下面不再加', 'bad'); return; }
    const depth = bubbleDepth(b, sel.id) + 1;
    const child = {
      id: newBubbleId(b),
      label: depth === 1 ? '新区域' : '新房间',
      parentId: sel.id,
      x: sel.x + (depth === 1 ? 28 : -24),
      y: sel.y + (depth === 1 ? 24 : -20),
      r: Math.max(26, Math.round(sel.r * (depth === 1 ? 0.58 : 0.5))),
    };
    b.nodes.push(child);
    selectedId = child.id; selectedEdgeId = ''; connectFrom = '';
    touch();
    announceFlowSelection();
  }

  function deleteBubble() {
    const b = bubble();
    const sel = selectedBubble();
    if (!b || !sel) return;
    if (sel.flowId) { toast('这是流程步骤自己的气泡：要删请在流程图里删那一步', 'bad'); return; }
    const ids = [sel.id, ...bubbleDescendants(b, sel.id)];
    const names = ids.map((id) => (bubbleNodeById(b, id) || {}).label || id).slice(0, 4).join('、');
    if (typeof window !== 'undefined' && window.confirm && !window.confirm(`删掉「${sel.label || sel.id}」以及它的 ${ids.length - 1} 个子气泡和连着的通道？`)) return;
    b.nodes = b.nodes.filter((n) => !ids.includes(n.id));
    b.edges = b.edges.filter((e) => !ids.includes(e.from) && !ids.includes(e.to));
    selectedId = ''; selectedEdgeId = ''; connectFrom = '';
    touch();
    announceFlowSelection();
  }

  async function copyPlainText(text) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* 走下面的兜底 */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand && document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch { return false; }
  }

  async function clickAction(action) {
    if (!action) return;
    const d = doc();
    const b = bubble();
    if (!b) return;
    if (action === 'fit') {
      const bd = canvasBounds(b);
      view = { x: -20, y: -20, w: bd.w + 40, h: bd.h + 40 };
      render(); return;
    }
    if (action === 'add-child') { addChild(); return; }
    if (action === 'connect') {
      const sel = selectedBubble();
      if (!sel) return;
      connectFrom = connectFrom === sel.id ? '' : sel.id;
      render(); return;
    }
    if (action === 'delete-bubble') { deleteBubble(); return; }
    if (action === 'delete-edge' && selectedEdgeId) {
      b.edges = b.edges.filter((e) => e.id !== selectedEdgeId);
      selectedEdgeId = ''; touch(); return;
    }
    if (action === 'toggle-edge' && selectedEdgeId) {
      const e = b.edges.find((x) => x.id === selectedEdgeId);
      if (e) { e.direction = e.direction === 'two-way' ? 'one-way' : 'two-way'; touch(); }
      return;
    }
    if (action === 'toggle-concepts') {
      conceptsShown = !conceptsShown;
      render();
      return;
    }
    if (action === 'concept-style-toggle') {
      styleOpen = !styleOpen;
      render();
      return;
    }
    if (action === 'concept-notes-toggle') {
      const sel = selectedBubble();
      if (!sel) return;
      notesOpenId = notesOpenId === sel.id ? '' : sel.id;
      render();
      return;
    }
    if (action === 'concept-copy-prompt') {
      const sel = selectedBubble();
      if (!sel) return;
      const text = conceptPromptText(sel, conceptStyleOf(d));
      if (!text.trim()) { toast('还没有可复制的出图说明：先填自定义出图要求 / 设计摘要 / 统一画风', ''); return; }
      const ok = await copyPlainText(text);
      toast(ok ? '已复制完整出图提示词' : '复制失败：请手动选中文本复制', ok ? 'ok' : 'bad');
      return;
    }
    if (action === 'concept-add-placeholder' || action === 'concept-pick-image') {
      const sel = selectedBubble();
      if (!sel) return;
      const fn = action === 'concept-add-placeholder' ? options.addConceptPlaceholder : options.pickConceptImage;
      if (typeof fn !== 'function') { toast('这个操作只在桌面版工作台里可用', 'bad'); return; }
      try {
        const res = await fn(sel.id);
        if (res && res.ok) touch();
        else if (res && res.error) toast(res.error, 'bad');
      } catch (error) {
        toast(`操作失败：${(error && error.message) || error}`, 'bad');
      }
      return;
    }
    if (action === 'concept-remove-image') {
      const sel = selectedBubble();
      if (!sel) return;
      const c = conceptOfNode(sel);
      if (!c.image) return;
      const refs = countConceptRefs(d, sel.id);
      const msg = refs > 0
        ? `「${sel.label || sel.id}」的概念图在白盒里还有 ${refs} 处在引用，移除后这些位置会显示【引用图片已删除】。确定移除？`
        : `移除「${sel.label || sel.id}」的概念图？关键词也会一起清掉。`;
      if (typeof window !== 'undefined' && window.confirm && !window.confirm(msg)) return;
      if (sel.concept && typeof sel.concept === 'object') {
        delete sel.concept.image;
        delete sel.concept.keywords;
      }
      ensureNodeConcept(sel);
      touch();
      toast('已移除概念图图片（关键词一起清掉）；白盒引用会显示【引用图片已删除】', 'ok');
      return;
    }
    if (action === 'fill-placeholders') {
      if (typeof options.fillConceptPlaceholders !== 'function') { toast('占位图生成只在桌面版工作台里可用', 'bad'); return; }
      const ids = b.nodes.filter((n) => n.flowId && !conceptOfNode(n).image).map((n) => n.id);
      if (!ids.length) { toast('流程外层的概念图都已经有图了；子气泡选中后在右侧单独加', ''); return; }
      try {
        const res = await options.fillConceptPlaceholders(ids);
        if (res && res.ok) {
          touch();
          const failed = res.error ? `；有没生成成功的：${res.error}` : '';
          toast(`已给 ${Number(res.created) || ids.length} 个流程外层气泡铺占位图${failed}`, res.error ? 'bad' : 'ok');
        }
        else toast((res && res.error) || '占位图没生成', 'bad');
      } catch (error) {
        toast(`占位图没生成：${(error && error.message) || error}`, 'bad');
      }
      return;
    }
  }

  function clickHandler(ev) {
    const modeBtn = ev.target.closest && ev.target.closest('[data-bubble-mode]');
    if (modeBtn) {
      const next = modeBtn.getAttribute('data-bubble-mode') === 'flow' ? 'flow' : 'channel';
      if (next !== mode) {
        mode = next;
        selectedEdgeId = ''; connectFrom = '';
        render();
      }
      return;
    }
    const act = ev.target.closest && ev.target.closest('[data-bubble-action]');
    if (act) { void clickAction(act.getAttribute('data-bubble-action')); }
  }

  function changeHandler(ev) {
    const el = ev.target;
    if (!el || !el.getAttribute) return;
    const d = doc();
    const b = bubble();
    if (!d || !b) return;
    if (el.getAttribute('data-bub-style') === '1') {
      const text = String(el.value == null ? '' : el.value);
      if (text.trim()) b.conceptStyle = text; else delete b.conceptStyle;
      touch();
      return;
    }
    const sel = selectedBubble();
    if (!sel) return;
    const conceptField = el.getAttribute('data-bub-concept');
    if (conceptField) {
      if (conceptField === 'keywords') {
        const words = parseKeywordsInput(el.value);
        if (words.length) {
          if (!sel.concept || typeof sel.concept !== 'object' || Array.isArray(sel.concept)) sel.concept = {};
          sel.concept.keywords = words;
        } else if (sel.concept) {
          delete sel.concept.keywords;
          ensureNodeConcept(sel);
        }
        touch();
        return;
      }
      if (conceptField === 'request' || conceptField === 'summary') {
        const value = String(el.value == null ? '' : el.value).trim();
        if (value) {
          if (!sel.concept || typeof sel.concept !== 'object' || Array.isArray(sel.concept)) sel.concept = {};
          sel.concept[conceptField] = value;
        } else if (sel.concept) {
          delete sel.concept[conceptField];
          ensureNodeConcept(sel);
        }
        touch();
        return;
      }
      return;
    }
    const fn = sel.flowId ? flowNodeOf(sel.flowId) : null;
    const field = el.getAttribute('data-bub-field');
    if (field === 'label') {
      const value = String(el.value || '').replace(/\s+/g, ' ').trim();
      if (!value) { render(); return; }
      sel.label = value;
      if (fn) {
        fn.label = value;
        try { onFlowLabel(String(fn.id), value); } catch { /* 忽略 */ }
      }
      touch();
      return;
    }
    if (el.getAttribute('data-bub-focus') === '1') {
      const root = rootOfBubble(b, sel);
      if (root) {
        const val = String(el.value || '');
        const rootFn = root.flowId ? flowNodeOf(root.flowId) : null;
        if (rootFn) {
          if (val) rootFn.bubbleId = val; else delete rootFn.bubbleId;
          touch();
        }
      }
      return;
    }
    if (!fn) return;
    if (field === 'seconds') {
      const v = el.value === '' ? undefined : Number(el.value);
      if (v !== undefined && (!Number.isFinite(v) || v < 0)) { toast('时长要填不小于 0 的数字（秒）', 'bad'); render(); return; }
      if (v === undefined || v === 0) delete fn.seconds; else fn.seconds = v;
      if (v === undefined) delete fn.seconds;
      touch(); return;
    }
    if (field === 'intensity') {
      if (el.value === '') { delete fn.intensity; touch(); return; }
      const v = Number(el.value);
      if (!Number.isInteger(v) || v < 1 || v > 5) { toast('强度填 1–5（1 放松 → 5 高压）', 'bad'); render(); return; }
      fn.intensity = v; touch(); return;
    }
    if (field === 'height') {
      const parsed = parseHeightText(el.value);
      if (!parsed) { toast('高度写成 0~8 或 10（米）', 'bad'); render(); return; }
      delete fn.heightMin; delete fn.heightMax; delete fn.height;
      if (parsed.heightMin !== undefined) { fn.heightMin = parsed.heightMin; fn.heightMax = parsed.heightMax; }
      else if (parsed.height !== undefined) fn.height = parsed.height;
      touch(); return;
    }
  }

  function wheelHandler(ev) {
    if (!host.contains(ev.target)) return;
    const svg = host.querySelector('.bubble-svg');
    if (!svg) return;
    ev.preventDefault();
    const pt = clientToWorld(ev, svg);
    const k = ev.deltaY > 0 ? 1.1 : 1 / 1.1;
    const nw = clamp(view.w * k, 240, 6000);
    const nh = clamp(view.h * k, 200, 6000);
    view.x = pt.x - (pt.x - view.x) * (nw / view.w);
    view.y = pt.y - (pt.y - view.y) * (nh / view.h);
    view.w = nw; view.h = nh;
    svg.setAttribute('viewBox', `${view.x.toFixed(1)} ${view.y.toFixed(1)} ${view.w.toFixed(1)} ${view.h.toFixed(1)}`);
  }

  function installOnce() {
    if (installed) return;
    installed = true;
    host.addEventListener('pointerdown', pointerDown);
    host.addEventListener('click', clickHandler);
    host.addEventListener('change', changeHandler);
    host.addEventListener('wheel', wheelHandler, { passive: false });
    host.addEventListener('contextmenu', (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest('.bubble-svg')) ev.preventDefault();
    });
  }

  return {
    render,
    refit() { view = null; render(); },
    getMode() { return mode; },
    setMode(next) { mode = next === 'flow' ? 'flow' : 'channel'; render(); },
    setSelectedFlow(flowId) {
      const b = bubble();
      if (!b) return;
      if (!flowId) return;
      const cur = bubbleNodeById(b, selectedId);
      const curRoot = cur ? rootOfBubble(b, cur) : null;
      if (curRoot && String(curRoot.flowId) === String(flowId)) return;
      const root = b.nodes.find((n) => n.flowId === String(flowId));
      if (!root) return;
      const fn = flowNodeOf(root.flowId);
      const targetId = fn && fn.bubbleId && bubbleNodeById(b, fn.bubbleId) ? String(fn.bubbleId) : root.id;
      if (selectedId === targetId) return;
      selectedId = targetId; selectedEdgeId = ''; connectFrom = '';
      // 把目标气泡带进视野：只挪 viewBox，不改数据
      const t = bubbleNodeById(b, targetId);
      if (t) {
        if (t.x < view.x || t.y < view.y || t.x > view.x + view.w || t.y > view.y + view.h) {
          view.x = t.x - view.w / 2; view.y = t.y - view.h / 2;
        }
      }
      render();
    },
    clearSelection() { selectedId = ''; selectedEdgeId = ''; connectFrom = ''; render(); },
    /** 仅测试用：同步流程节点气泡、不渲染。 */
    _sync: syncFlowBubbles,
  };
}

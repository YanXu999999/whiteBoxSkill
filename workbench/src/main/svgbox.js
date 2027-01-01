// SVG 内容包围盒：把 gen_flow / gen_plan 出的 SVG 里"真画了东西"的范围量出来。
//
// 为什么要这个：单区详图沿用整幅关卡的画布（同一 origin / scale 方便回写），
// 只画一个区时右边一大片是空的。工作台按「内容框」适配屏幕，才不会被空白挤成小图。
//
// 只做启发式：认 rect / circle / ellipse / line / polyline / polygon / text / path(M L H V)；
// 拿不准就退回整幅画布——宁可退回去，也不要裁掉内容。

const TAG_RE = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

function attrs(text) {
  const out = {};
  const re = /([\w:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(text)) !== null) out[m[1].toLowerCase()] = m[2];
  return out;
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function svgSize(svg) {
  const head = /<svg\b([^>]*)>/i.exec(svg);
  if (!head) return null;
  const a = attrs(head[1]);
  const w = num(a.width, 0);
  const h = num(a.height, 0);
  if (w > 0 && h > 0) return { w, h };
  const vb = (a.viewbox || '').split(/[\s,]+/).map(Number).filter((v) => Number.isFinite(v));
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { w: vb[2], h: vb[3] };
  return null;
}

/** 去掉不该算进内容框的块：defs（箭头 marker）、style、注释。 */
function stripBlocks(svg) {
  return svg
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<defs\b[\s\S]*?<\/defs>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ');
}

function boxOf(x0, y0, x1, y1) {
  return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

function pathPoints(d) {
  if (!d) return null;
  // 只认折线类命令；有曲线（C/Q/S/T/A）就放弃这条，避免把控制点当成坐标
  if (/[cqsta]/i.test(d.replace(/[^a-z]/gi, ''))) return null;
  const nums = d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi);
  if (!nums || nums.length < 2) return null;
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([Number(nums[i]), Number(nums[i + 1])]);
  return pts.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
}

function pointsOf(value) {
  const nums = String(value || '').match(/-?\d*\.?\d+/g);
  if (!nums || nums.length < 2) return [];
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push([Number(nums[i]), Number(nums[i + 1])]);
  return pts;
}

/**
 * 内容包围盒。
 * @returns {{x:number,y:number,w:number,h:number,source:'content'|'canvas'}}
 */
function svgContentBox(svg, { pad = 12, minRatio = 0.005 } = {}) {
  const size = svgSize(svg) || { w: 0, h: 0 };
  const canvasBox = { x: 0, y: 0, w: size.w, h: size.h, source: 'canvas' };
  if (!svg || !size.w || !size.h) return canvasBox;

  const text = stripBlocks(String(svg));
  let acc = null;
  const add = (x0, y0, x1, y1) => {
    const b = boxOf(x0, y0, x1, y1);
    acc = acc ? boxOf(Math.min(acc.x0, b.x0), Math.min(acc.y0, b.y0), Math.max(acc.x1, b.x1), Math.max(acc.y1, b.y1)) : b;
  };
  const addPoint = (x, y) => add(x, y, x, y);
  const addPoints = (pts) => { for (const [x, y] of pts) addPoint(x, y); };

  // 文本单独扫一遍：位置在 x/y，宽度按字符数与字号估，避免标签被裁
  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let tm;
  while ((tm = textRe.exec(text)) !== null) {
    const a = attrs(tm[1]);
    const label = tm[2].replace(/<[^>]*>/g, '').trim();
    const fontMatch = /font-size:\s*([\d.]+)px/.exec(a.style || '');
    const sizePx = num(fontMatch ? fontMatch[1] : a['font-size'], 12);
    const x = num(a.x, NaN);
    const y = num(a.y, NaN);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      addPoint(x, y - sizePx * 0.8);
      addPoint(x + Math.max(sizePx, label.length * sizePx * 0.62), y + sizePx * 0.25);
    }
  }

  TAG_RE.lastIndex = 0;
  let m;
  while ((m = TAG_RE.exec(text)) !== null) {
    if (m[1] === '/') continue;
    const tag = m[2].toLowerCase();
    if (tag === 'svg' || tag === 'g' || tag === 'title' || tag === 'tspan') continue;
    const a = attrs(m[3] || '');
    if (tag === 'rect') {
      const x = num(a.x), y = num(a.y), w = num(a.width), h = num(a.height);
      if (w <= 0 || h <= 0) continue;
      // 铺满整幅的背景矩形不算内容
      if (x <= 0.5 && y <= 0.5 && w >= size.w * 0.98 && h >= size.h * 0.98) continue;
      add(x, y, x + w, y + h);
    } else if (tag === 'circle') {
      const cx = num(a.cx), cy = num(a.cy), r = num(a.r);
      add(cx - r, cy - r, cx + r, cy + r);
    } else if (tag === 'ellipse') {
      const cx = num(a.cx), cy = num(a.cy);
      add(cx - num(a.rx), cy - num(a.ry), cx + num(a.rx), cy + num(a.ry));
    } else if (tag === 'line') {
      add(num(a.x1), num(a.y1), num(a.x2), num(a.y2));
    } else if (tag === 'polyline' || tag === 'polygon') {
      addPoints(pointsOf(a.points));
    } else if (tag === 'path') {
      const pts = pathPoints(a.d);
      if (pts) addPoints(pts);
    } else if (tag === 'text') {
      // 已在 textSpans 里处理（这里只兜住自闭合或异常写法）
      const x = num(a.x, NaN);
      const y = num(a.y, NaN);
      if (Number.isFinite(x) && Number.isFinite(y)) addPoint(x, y);
    }
  }

  if (!acc) return canvasBox;
  const box = {
    x: Math.max(0, Math.floor(acc.x0 - pad)),
    y: Math.max(0, Math.floor(acc.y0 - pad)),
    w: 0,
    h: 0,
  };
  box.w = Math.min(size.w - box.x, Math.ceil(acc.x1 - acc.x0 + pad * 2));
  box.h = Math.min(size.h - box.y, Math.ceil(acc.y1 - acc.y0 + pad * 2));
  if (box.w <= 0 || box.h <= 0) return canvasBox;
  if ((box.w * box.h) / (size.w * size.h) < minRatio) return canvasBox;
  return { ...box, source: 'content' };
}

module.exports = { svgSize, svgContentBox, attrs };

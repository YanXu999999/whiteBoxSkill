// 计划图视图：显示 Python 出的 SVG，滚轮缩放、拖动平移。
// 图不是这里画的——布局只有 scripts/gen_flow.py 与 gen_plan.py 一份。

/**
 * 中心锚定：画布尺寸从 prev 变到 next 时比例（scale）不变，
 * 内容中心相对视口中心的偏移也不变（画面中心点不动）。
 * 屏幕位置 = tx + 内容坐标 * scale，所以视口宽高各变 Δ，tx / ty 跟着挪 Δ/2。
 * @param prev {{ scale:number, tx:number, ty:number, width:number, height:number }}
 * @param next {{ width:number, height:number }}
 * @returns {{ scale:number, tx:number, ty:number } | null}
 */
export function keepFigureViewCentered(prev, next) {
  if (!prev || !next) return null;
  if (!Number.isFinite(prev.scale) || !(prev.width > 0) || !(prev.height > 0)) return null;
  return {
    scale: prev.scale,
    tx: prev.tx + (next.width - prev.width) / 2,
    ty: prev.ty + (next.height - prev.height) / 2,
  };
}

export function createFigureView(host, options = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'fig-wrap';
  const img = document.createElement('img');
  img.className = 'fig-img';
  img.draggable = false;
  img.alt = '';
  wrap.appendChild(img);
  host.replaceChildren(wrap);

  const onZoom = typeof options.onZoom === 'function' ? options.onZoom : () => {};
  const view = { scale: 1, tx: 0, ty: 0, nat: null, box: null, url: '', touched: false };
  let drag = null;
  /** 上一次「可见」画布尺寸：尺寸变化时按它做中心锚定，隐藏期间的 0×0 不参与。 */
  let lastW = 0;
  let lastH = 0;

  function apply() {
    img.style.transform = `translate(${view.tx.toFixed(2)}px, ${view.ty.toFixed(2)}px) scale(${view.scale.toFixed(4)})`;
    onZoom(view.nat ? Math.round(view.scale * 100) : 0);
  }

  /** 画布被隐藏（切页签 / 容器 0×0）时返回 null：隐藏期间任何入口都不许按空尺寸改视图。 */
  function visibleBounds() {
    const rect = host.getBoundingClientRect();
    if (!(rect.width > 1.5) || !(rect.height > 1.5)) return null;
    return { w: Math.max(1, rect.width), h: Math.max(1, rect.height) };
  }

  /** 适配屏幕：按内容框（svgbox 量出来的）而不是整幅画布，避免大片空白把图挤小。
   *  只在 img load / setFigure 换 url 或 box / reset（全图）时调用；尺寸变化只保持，不重排。 */
  function fit() {
    if (!view.nat) { apply(); return; }
    const size = visibleBounds();
    if (!size) return; // 隐藏：保留当前视图，等有尺寸时再适配
    const { w, h } = size;
    const box = view.box && view.box.w > 0 && view.box.h > 0
      ? view.box
      : { x: 0, y: 0, w: view.nat.w, h: view.nat.h };
    const k = Math.min(w / box.w, h / box.h) * 0.96;
    // 矢量图放大不掉画质：小图（单区详图）也铺开，但别放到离谱
    view.scale = Math.min(4, Math.max(0.02, k));
    view.tx = (w - box.w * view.scale) / 2 - box.x * view.scale;
    view.ty = (h - box.h * view.scale) / 2 - box.y * view.scale;
    view.touched = false;
    lastW = w;
    lastH = h;
    apply();
  }

  function zoomAt(factor, cx, cy) {
    if (!view.nat) return;
    const next = Math.min(24, Math.max(0.02, view.scale * factor));
    const ratio = next / view.scale;
    view.tx = cx - (cx - view.tx) * ratio;
    view.ty = cy - (cy - view.ty) * ratio;
    view.scale = next;
    view.touched = true;
    apply();
  }

  img.addEventListener('load', () => {
    view.nat = { w: img.naturalWidth || 1600, h: img.naturalHeight || 900 };
    fit();
  });
  img.addEventListener('error', () => {
    view.nat = null;
    onZoom(0);
  });

  host.addEventListener('wheel', (event) => {
    if (!view.nat) return;
    event.preventDefault();
    const rect = host.getBoundingClientRect();
    zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false });

  host.addEventListener('pointerdown', (event) => {
    if (!view.nat || event.button !== 0) return;
    host.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty };
  });
  host.addEventListener('pointermove', (event) => {
    if (!drag) return;
    view.tx = drag.tx + (event.clientX - drag.x);
    view.ty = drag.ty + (event.clientY - drag.y);
    view.touched = true;
    apply();
  });
  const endDrag = () => { drag = null; };
  host.addEventListener('pointerup', endDrag);
  host.addEventListener('pointercancel', endDrag);

  return {
    setFigure(url, box = null) {
      if (!url) {
        view.url = '';
        view.nat = null;
        view.box = null;
        img.removeAttribute('src');
        onZoom(0);
        return;
      }
      if (url === view.url) {
        if (box) { view.box = box; fit(); }
        return;
      }
      view.url = url;
      view.box = box;
      img.src = url;
    },
    reset: fit,
    /** 尺寸变了只保持（比例不变 + 内容中心相对视口中心的偏移不变），绝不重新适配。 */
    resize() {
      const size = visibleBounds();
      if (!size) return; // 隐藏：不动视图状态
      if (!view.nat) { lastW = size.w; lastH = size.h; return; }
      const prevW = lastW > 0 ? lastW : size.w;
      const prevH = lastH > 0 ? lastH : size.h;
      lastW = size.w;
      lastH = size.h;
      if (Math.abs(size.w - prevW) <= 0.5 && Math.abs(size.h - prevH) <= 0.5) { apply(); return; }
      const kept = keepFigureViewCentered(
        { scale: view.scale, tx: view.tx, ty: view.ty, width: prevW, height: prevH },
        { width: size.w, height: size.h },
      );
      if (!kept) return;
      view.scale = kept.scale;
      view.tx = kept.tx;
      view.ty = kept.ty;
      apply();
    },
    zoomLabel() {
      return view.nat ? `${Math.round(view.scale * 100)}%` : '—';
    },
  };
}

/**
 * 数字输入框（input[type="number"]）的「悬浮左右拖拽改值」。
 *
 * 口径（2026-12-12 用户口径）：
 * - 鼠标在框上按住往右拖 = 变大，往左拖 = 变小；拖动时框里的数字实时跟着变。
 * - 每拖 4 px 走一格：**默认一格 0.5**，按住 Ctrl 一格 1（更粗），按住 Alt 一格 0.1（更细）。
 * - 只能填整数的框（数量 / 秒数 / 栏杆 0·1 / 新建墙高）仍按它自己的整数刻度走，拖不出 12.5。
 * - 按住 Shift 拖得更慢（16 px 一格），用于想把 0.5 再分细一点的时候。
 * - 松手时才派发一次 change，走各面板原来那条提交链路：只进一次撤销栈，不会拖一下就重绘一次。
 * - 原地点击（横向位移 < 3 px）完全不拦：聚焦、打字、原生上下箭头、↑↓ 键都跟原来一样。
 * - 只认鼠标；触摸拖拽留给页面滚动 / 原生行为。
 *
 * 实现上是 window 捕获阶段的全局代理：新长出来的输入框（右栏、弹窗、设置页、画布里的
 * 坡度框）自动都有，不用每处单独接线。
 */

/** 默认灵敏度：拖 4 px = 1 格。 */
export const SCRUB_PX_DEFAULT = 4;
/** 按住 Shift：拖得更慢，16 px = 1 格。 */
export const SCRUB_PX_FINE = 16;
/** 横向位移小于这个像素数算「点击」，不进拖拽。 */
export const SCRUB_THRESHOLD = 3;
/** 一格默认加多少值。 */
export const SCRUB_INC_DEFAULT = 0.5;
/** 按住 Ctrl：一格 1。 */
export const SCRUB_INC_COARSE = 1;
/** 按住 Alt：一格 0.1。 */
export const SCRUB_INC_FINE = 0.1;
/** 拖拽松手后要吃掉的那一次 click 的兜底时长（毫秒）。 */
export const SCRUB_CLICK_GUARD_MS = 400;

/** 每格多少像素：默认 4，按住 Shift 16（更慢更细）。 */
export function scrubPxPerStep(mods) {
  return mods && mods.shiftKey ? SCRUB_PX_FINE : SCRUB_PX_DEFAULT;
}

/** 按住的修饰键决定一格加多少值：Alt（细）优先于 Ctrl（粗）。 */
export function scrubIncrement(mods) {
  if (mods && mods.altKey) return SCRUB_INC_FINE;
  if (mods && mods.ctrlKey) return SCRUB_INC_COARSE;
  return SCRUB_INC_DEFAULT;
}

/**
 * 这个输入框实际用的一格增量：整数框（step ≥ 1 的整数，例如数量 / 秒数 / 栏杆）还是走它自己的
 * 整数刻度，别的框才用 0.5 / Ctrl 1 / Alt 0.1。
 */
export function stepIncrementFor(cfg, mods) {
  const step = Number(cfg && cfg.step);
  if (Number.isInteger(step) && step >= 1) return step;
  return scrubIncrement(mods);
}

/** 写回输入框要保留几位小数：增量和输入框自己 step 的小数位取大的（0.25 + 0.5 得写 0.75）。 */
export function scrubDecimals(cfg, increment) {
  const own = Number.isInteger(cfg && cfg.decimals) ? cfg.decimals : 0;
  return Math.max(own, stepDecimals(increment));
}

/** step 属性 → 小数位（"0.05" → 2，"1" → 0，"0.250" → 3）。 */
export function stepDecimals(stepText) {
  const text = String(stepText == null ? '' : stepText).trim();
  const dot = text.indexOf('.');
  if (dot < 0) return 0;
  return Math.min(6, text.length - dot - 1);
}

/** min / max / step 这种属性值：空串与非数字按「没写」处理（返回 null）。 */
export function parseNumAttr(text) {
  if (text == null) return null;
  const raw = String(text).trim();
  if (raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * 拖拽后的值：起点值 + 整格数 × step，夹在 min / max 之间，按 step 的小数位收掉浮点毛刺。
 * 纯函数，供单测；DOM 侧只负责把结果写回输入框。
 */
export function scrubValue(base, dx, pxPerStep, opts = {}) {
  const step = Number.isFinite(opts.step) && opts.step > 0 ? opts.step : 1;
  const decimals = Number.isInteger(opts.decimals) && opts.decimals >= 0 ? opts.decimals : 0;
  const px = Number.isFinite(pxPerStep) && pxPerStep > 0 ? pxPerStep : SCRUB_PX_DEFAULT;
  const start = Number.isFinite(base) ? base : 0;
  const steps = Math.trunc(dx / px);
  let value = start + steps * step;
  if (opts.min != null && value < opts.min) value = opts.min;
  if (opts.max != null && value > opts.max) value = opts.max;
  value = Number(value.toFixed(decimals));
  if (opts.min != null && value < opts.min) value = opts.min;
  if (opts.max != null && value > opts.max) value = opts.max;
  return value;
}

/** 写回输入框的文本：收掉末尾的 0（"1.50" → "1.5"），整数不带小数点。 */
export function formatScrubValue(value, decimals = 0) {
  const digits = Number.isInteger(decimals) && decimals >= 0 ? decimals : 0;
  return String(Number(Number(value).toFixed(digits)));
}

function isNumberInput(node) {
  return Boolean(node && node.tagName === 'INPUT' && node.type === 'number');
}

function configOf(input) {
  const step = parseNumAttr(input.getAttribute('step'));
  const base = parseNumAttr(input.value);
  return {
    step: step != null && step > 0 ? step : 1,
    min: parseNumAttr(input.getAttribute('min')),
    max: parseNumAttr(input.getAttribute('max')),
    decimals: stepDecimals(input.getAttribute('step')),
    base: base != null ? base : 0,
  };
}

/**
 * 装一次就够：window 捕获阶段监听 pointerdown / pointermove / pointerup / pointercancel。
 * 返回卸载函数（测试与热重载用）。
 */
export function installNumberScrub(win = typeof window !== 'undefined' ? window : null) {
  if (!win || !win.document) return () => {};
  if (win.__lwNumberScrub) return win.__lwNumberScrub.uninstall;
  const doc = win.document;
  /** @type {{input: HTMLInputElement, pointerId: number, startX: number, startY: number, cfg: object, started: boolean, text: string, startValue: number, mode: string} | null} */
  let session = null;
  let clickGuardTimer = 0;

  function swallowClick(event) {
    event.preventDefault();
    event.stopPropagation();
    dropClickGuard(); // 只吃这一次（这次拖拽松手带出来的那一下），后面的点击照常
  }

  function dropClickGuard() {
    win.removeEventListener('click', swallowClick, true);
    if (clickGuardTimer) win.clearTimeout(clickGuardTimer);
    clickGuardTimer = 0;
  }

  /** 拖拽结束后紧跟的那一次 click 要吃掉：提交后右栏会重绘，落点可能已经不是这个输入框。 */
  function guardNextClick() {
    dropClickGuard();
    win.addEventListener('click', swallowClick, true);
    clickGuardTimer = win.setTimeout(dropClickGuard, SCRUB_CLICK_GUARD_MS);
  }

  function start(event) {
    session.started = true;
    const input = session.input;
    session.mode = modeOf(session, event);
    try { input.setPointerCapture(session.pointerId); } catch { /* 拿不到捕获也不影响改值 */ }
    // 拖拽不是打字：先离开编辑态，免得鼠标拖动顺手选中框里的数字。
    if (doc.activeElement === input) input.blur();
    const selection = win.getSelection ? win.getSelection() : null;
    if (selection) selection.removeAllRanges();
    doc.body.classList.add('num-scrub');
  }

  /** 当前「每格像素 + 每格增量 + 小数位」的组合；拖到一半按 / 放修饰键时靠它发现模式变了。 */
  function modeOf(current, event) {
    const px = scrubPxPerStep(event);
    const increment = stepIncrementFor(current.cfg, event);
    return `${px}|${increment}|${scrubDecimals(current.cfg, increment)}`;
  }

  function end(revert) {
    if (!session) return;
    const current = session;
    session = null;
    doc.body.classList.remove('num-scrub');
    try { current.input.releasePointerCapture(current.pointerId); } catch { /* 已释放 */ }
    if (!current.started) return;
    // 输入框被重绘换掉了（例如拖之前刚打完字，一 blur 就把改动提交并重渲染）：别在死节点上发 change。
    if (!current.input.isConnected) return;
    if (revert) {
      current.input.value = current.text;
      return;
    }
    // 松手后紧跟的那一次 click 现在装守卫：提交会重绘右栏，落点可能已经不是这个输入框。
    guardNextClick();
    // 值没变就别发 change：少一次撤销栈里的空步。
    const next = Number(current.input.value);
    if (!Number.isFinite(next) || next === current.startValue) return;
    current.input.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    if (session) {
      // 上一次的松手丢在窗口外（比如切走了）：按同一只手指针重置，别把后面的拖拽一直挡住。
      if (session.pointerId === event.pointerId) end(true);
      else return;
    }
    if (event.pointerType && event.pointerType !== 'mouse') return;
    const input = event.target;
    if (!isNumberInput(input) || input.disabled || input.readOnly) return;
    const cfg = configOf(input);
    session = {
      input,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      cfg,
      started: false,
      text: input.value,
      startValue: cfg.base,
      mode: '',
    };
  }

  function onPointerMove(event) {
    if (!session || event.pointerId !== session.pointerId) return;
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    if (!session.started) {
      // 横向没到位、或者主要是竖着走的（想滚动面板）：都不算拖拽。
      if (Math.abs(dx) < SCRUB_THRESHOLD || Math.abs(dx) <= Math.abs(dy)) return;
      start(event);
      if (!session.input.isConnected) {
        doc.body.classList.remove('num-scrub');
        session = null;
        return;
      }
    }
    event.stopPropagation();
    const mode = modeOf(session, event);
    if (mode !== session.mode) {
      // 拖到一半按 / 放修饰键：以此刻的值当新起点，增量变小的时候数字才不会往回跳。
      const current = parseNumAttr(session.input.value);
      if (current != null) {
        session.cfg.base = current;
        session.startX = event.clientX;
      }
      session.mode = mode;
    }
    const px = scrubPxPerStep(event);
    const increment = stepIncrementFor(session.cfg, event);
    const decimals = scrubDecimals(session.cfg, increment);
    const value = scrubValue(session.cfg.base, event.clientX - session.startX, px, {
      ...session.cfg,
      step: increment,
      decimals,
    });
    const text = formatScrubValue(value, decimals);
    if (session.input.value !== text) session.input.value = text;
  }

  function onPointerUp(event) {
    if (!session || event.pointerId !== session.pointerId) return;
    if (session.started) event.stopPropagation();
    end(false);
  }

  function onPointerCancel(event) {
    if (!session || event.pointerId !== session.pointerId) return;
    end(true);
  }

  function onKeyDown(event) {
    if (!session || !session.started) return;
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    end(true);
  }

  function onWindowBlur() {
    end(true);
  }

  win.addEventListener('pointerdown', onPointerDown, true);
  win.addEventListener('pointermove', onPointerMove, true);
  win.addEventListener('pointerup', onPointerUp, true);
  win.addEventListener('pointercancel', onPointerCancel, true);
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('blur', onWindowBlur);

  const uninstall = () => {
    session = null;
    dropClickGuard();
    win.removeEventListener('pointerdown', onPointerDown, true);
    win.removeEventListener('pointermove', onPointerMove, true);
    win.removeEventListener('pointerup', onPointerUp, true);
    win.removeEventListener('pointercancel', onPointerCancel, true);
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('blur', onWindowBlur);
    if (doc.body) doc.body.classList.remove('num-scrub');
    win.__lwNumberScrub = null;
  };
  win.__lwNumberScrub = { uninstall };
  return uninstall;
}

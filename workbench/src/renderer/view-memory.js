// 画布取景记忆：每份关卡、每张画布各记一份「上次看到哪里」。
// 只记怎么看（2D / 3D 的缩放与中心、drawio 的缩放与中心模型点），不碰 level.json、不进撤销栈。
// 值不合法就当作没记过 —— 下次仍按默认取景重新适配。

export const VIEW_MEMORY_KEY = 'lw.viewMemory';
/** 四张「脸」各记各的：流程图 / 概括鸟瞰图 / 白盒 2D / 白盒 3D。 */
export const VIEW_CANVASES = Object.freeze(['flow', 'concept', '2d', '3d']);
/** 记最近用过的这么多份关卡，太旧的先丢（防止本机存储一直长）。 */
export const VIEW_MEMORY_MAX_FILES = 16;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

/** 过滤一张画布的取景；不认识的画布 / 缺值 / 坏值返回 null。 */
export function normalizeCanvasView(canvas, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (canvas === '2d') {
    const zoom = finite(raw.zoom);
    const cx = finite(raw.cx);
    const cy = finite(raw.cy);
    if (zoom == null || cx == null || cy == null) return null;
    return { zoom: round(clamp(zoom, 0.05, 40)), cx: round(cx), cy: round(cy) };
  }
  if (canvas === '3d') {
    const yaw = finite(raw.yaw);
    const pitch = finite(raw.pitch);
    const distance = finite(raw.distance);
    const tx = finite(raw.tx);
    const ty = finite(raw.ty);
    const tz = finite(raw.tz);
    if ([yaw, pitch, distance, tx, ty, tz].some((value) => value == null)) return null;
    return {
      yaw: round(yaw),
      pitch: round(clamp(pitch, 0.05, 1.45)),
      distance: round(clamp(distance, 2, 3000)),
      tx: round(tx), ty: round(ty), tz: round(tz),
    };
  }
  if (canvas === 'flow' || canvas === 'concept') {
    const scale = finite(raw.scale);
    const mc = raw.mc && typeof raw.mc === 'object' ? raw.mc : null;
    const x = mc ? finite(mc.x) : null;
    const y = mc ? finite(mc.y) : null;
    if (!(scale > 0) || x == null || y == null) return null;
    return { mc: { x: round(x), y: round(y) }, scale: round(clamp(scale, 0.01, 100)) };
  }
  return null;
}

/** 把 localStorage 里读到的整份记忆过滤成安全的白名单结构。 */
export function normalizeViewMemory(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const file of Object.keys(raw)) {
    const entry = raw[file];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const clean = {};
    for (const canvas of VIEW_CANVASES) {
      const view = normalizeCanvasView(canvas, entry[canvas]);
      if (view) clean[canvas] = view;
    }
    if (Object.keys(clean).length) out[file] = clean;
  }
  const files = Object.keys(out);
  if (files.length <= VIEW_MEMORY_MAX_FILES) return out;
  const trimmed = {};
  for (const file of files.slice(-VIEW_MEMORY_MAX_FILES)) trimmed[file] = out[file];
  return trimmed;
}

export function readViewMemory(storage) {
  try {
    return normalizeViewMemory(JSON.parse(storage.getItem(VIEW_MEMORY_KEY) || 'null'));
  } catch {
    return {};
  }
}

export function writeViewMemory(storage, memory) {
  try {
    storage.setItem(VIEW_MEMORY_KEY, JSON.stringify(normalizeViewMemory(memory)));
    return true;
  } catch {
    return false;
  }
}

/**
 * 记一张画布「上次看到哪里」。无效取景不覆盖旧记忆。
 * 把这份关卡挪到对象末尾 = 最近用过，超出上限时先丢最久没动的。
 */
export function rememberCanvasView(memory, file, canvas, view) {
  if (!memory || typeof memory !== 'object') return false;
  const clean = normalizeCanvasView(canvas, view);
  if (!clean) return false;
  const key = String(file == null ? '' : file);
  const prev = memory[key] && typeof memory[key] === 'object' ? memory[key] : {};
  delete memory[key];
  memory[key] = { ...prev, [canvas]: clean };
  return true;
}

// 端点联通（2026-12-13 用户口径，接 TASK-037 的「端点自动对齐」）。
//
// 通道 / 桥 / 断桥的两端，各记一个「连在哪件构件上」（工具字段 endAnchor，下标 0 = 起点、1 = 终点）。
// 连上以后宿主怎么变，这一端就跟着变：
//   · 高度 = 宿主地面标高（host.z）；这一段坡度会超过 44° 时只跟到 44° 为止（atLimit）；
//   · 平面位置 = 端点相对宿主自身盒子的位置（u / v，0–1）；宿主平移 / 放大缩小 / 转向都跟着走。
// 只有房间类型能当宿主（room / polyroom / platform / polyplatform）—— 通道、桥、窄檐、方块自己的升降
// 不带动别人（2026-12-13 用户拍板）。
//
// 什么时候连上 / 断开：
//   · 新建时点中的那件优先（main.js 调 forceLinkSpanEnd），点空才按落点下面压着的那件；
//   · 没有锚的端点，压在宿主上、而且高度就在宿主地面（±AUTO_LINK_SAME_Z 米）→ 自动补上；
//     「整条通道 / 桥被抬高」时高度对不上地面，于是不会自己补回来 —— 这一端就留在原处（右栏写未联通）；
//   · 宿主被删 / 挪走以后找不到 → 锚自动清掉，端点留在原处。
//
// 纯函数：不依赖 DOM / Electron / three；也不 import leveltools（避免环）。
import { roundTo } from './geometry.js';
import { MAX_SLOPE_DEG } from './corridor-slope.js';
import { intervalInBands } from './height-guard.js';

/** 能当宿主的构件类型。 */
export const LINK_HOST_TYPES = ['room', 'polyroom', 'platform', 'polyplatform'];
/** 有端点的折线构件（两端都参与联通）。 */
export const SPAN_TYPES = ['corridor', 'bridge', 'brokenbridge'];

/** 端点「压在宿主上」的平面判定半径（m）：落点离宿主轮廓不超过这个数就算压上。 */
export const END_LINK_SNAP = 0.65;
/** 没有锚的端点自动补链时，端点高度与宿主地面允许差多少（m）；超过就算「没贴在地面上」。 */
export const AUTO_LINK_SAME_Z = 0.5;
/** 坡度上限（°）：与 design.md 的 maxSlopeDeg 同一个数。 */
export const END_LINK_MAX_DEG = MAX_SLOPE_DEG;

const EPS = 1e-6;

export function isSpanTool(tool) {
  return Boolean(tool) && SPAN_TYPES.includes(tool.type);
}

export function isLinkHost(tool) {
  return Boolean(tool) && LINK_HOST_TYPES.includes(tool.type);
}

// ---------------- 开关 / 锚字段 ----------------

/** 两端的联调开关：字段缺省 / 结构非法都按「两端都联」。 */
export function endLinkSwitches(tool) {
  const raw = tool && tool.endAutoAlign;
  if (!Array.isArray(raw) || raw.length !== 2) return [true, true];
  if (typeof raw[0] !== 'boolean' || typeof raw[1] !== 'boolean') return [true, true];
  return [raw[0], raw[1]];
}

/** 写 / 删 endAutoAlign：两端都联时删掉字段（落盘形态最小）；返回写后的 [起点, 终点]。 */
export function setEndLinkSwitch(tool, endIndex, on) {
  if (!tool || typeof tool !== 'object') return [true, true];
  const next = endLinkSwitches(tool);
  if (endIndex === 0) next[0] = Boolean(on);
  else next[1] = Boolean(on);
  if (next[0] && next[1]) delete tool.endAutoAlign;
  else tool.endAutoAlign = next;
  return next.slice();
}

function cleanAnchor(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.tool == null ? '' : String(raw.tool);
  if (!id) return null;
  const u = Number(raw.u);
  const v = Number(raw.v);
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  return { tool: id, u: roundTo(u, 4), v: roundTo(v, 4) };
}

/** 两端的锚（坏数据一律当没连）。 */
export function endLinkAnchors(tool) {
  const raw = tool && tool.endAnchor;
  if (!Array.isArray(raw) || raw.length !== 2) return [null, null];
  return [cleanAnchor(raw[0]), cleanAnchor(raw[1])];
}

/** 写锚：两端都没锚时删掉字段。 */
export function setEndLinkAnchor(tool, endIndex, anchor) {
  if (!tool || typeof tool !== 'object') return [null, null];
  const next = endLinkAnchors(tool);
  next[endIndex === 0 ? 0 : 1] = cleanAnchor(anchor);
  if (next[0] || next[1]) tool.endAnchor = [next[0], next[1]];
  else delete tool.endAnchor;
  return [next[0], next[1]];
}

export function clearEndLinkAnchors(tool) {
  if (!tool || typeof tool !== 'object') return;
  delete tool.endAnchor;
}

// ---------------- 宿主的平面盒子 ----------------

/**
 * 宿主的自身盒子 { cx, cy, w, d, yaw }（米 / 度）。
 * 房间 / 平台转过角度时以 center / width / depth / yaw 为准（footprint 是派生出来的世界包围盒）；
 * 自定义房间 / 平台没有盒子字段，退回轮廓的世界包围盒（转过角度后端点会按外框比例跟，属已知近似）。
 */
export function hostPlanBox(host) {
  if (!isLinkHost(host)) return null;
  if (host.type === 'room' || host.type === 'platform') {
    const hasBox = Array.isArray(host.center)
      && Number.isFinite(Number(host.center[0])) && Number.isFinite(Number(host.center[1]))
      && Number.isFinite(Number(host.width)) && Number.isFinite(Number(host.depth))
      && Number(host.width) > EPS && Number(host.depth) > EPS;
    if (hasBox) {
      return {
        cx: Number(host.center[0]),
        cy: Number(host.center[1]),
        w: Number(host.width),
        d: Number(host.depth),
        yaw: Number.isFinite(Number(host.yaw)) ? Number(host.yaw) : 0,
      };
    }
    const fp = host.footprint;
    if (!Array.isArray(fp) || fp.length < 4) return null;
    const nums = fp.slice(0, 4).map(Number);
    if (!nums.every((n) => Number.isFinite(n)) || !(nums[1] > nums[0]) || !(nums[3] > nums[2])) return null;
    return {
      cx: (nums[0] + nums[1]) / 2,
      cy: (nums[2] + nums[3]) / 2,
      w: nums[1] - nums[0],
      d: nums[3] - nums[2],
      yaw: 0,
    };
  }
  // polyroom / polyplatform：没有自身盒子字段，用轮廓的世界包围盒
  const polygon = Array.isArray(host.polygon) ? host.polygon : [];
  const pts = polygon.filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
  if (pts.length < 3) return null;
  const xs = pts.map((p) => Number(p[0]));
  const ys = pts.map((p) => Number(p[1]));
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  if (!(x1 - x0 > EPS) || !(y1 - y0 > EPS)) return null;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, d: y1 - y0, yaw: 0 };
}

/** 盒子局部坐标（u 沿自身 +X、v 沿自身 +Y，单位米，原点是盒子中心）。 */
function boxLocal(box, x, y) {
  const rad = (-box.yaw * Math.PI) / 180;
  const dx = x - box.cx;
  const dy = y - box.cy;
  return {
    u: dx * Math.cos(rad) - dy * Math.sin(rad),
    v: dx * Math.sin(rad) + dy * Math.cos(rad),
  };
}

/** 盒子里的归一化位置（0–1 为盒子范围内；压在盒子外时会给到 < 0 或 > 1）。 */
export function hostUV(box, x, y) {
  const local = boxLocal(box, x, y);
  return { u: local.u / box.w + 0.5, v: local.v / box.d + 0.5 };
}

/** 归一化位置 → 世界平面点。 */
export function hostPoint(box, u, v) {
  const rad = (box.yaw * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const du = (Number(u) - 0.5) * box.w;
  const dv = (Number(v) - 0.5) * box.d;
  return [roundTo(box.cx + du * cos - dv * sin), roundTo(box.cy + du * sin + dv * cos)];
}

/** 世界平面点到宿主盒子的距离（在盒子里为 0）。 */
export function hostDistance(box, x, y) {
  const local = boxLocal(box, x, y);
  const ex = Math.max(0, Math.abs(local.u) - box.w / 2);
  const ey = Math.max(0, Math.abs(local.v) - box.d / 2);
  return Math.hypot(ex, ey);
}

function boxArea(box) {
  return box.w * box.d;
}

/**
 * 落点下面压着的宿主：离轮廓不超过 END_LINK_SNAP 的最近那件；
 * 距离一样近时取小的那件（房间里面又放了一个平台 → 取平台，也就是「最里面那件」）。
 */
export function spanLinkHostAt(doc, x, y) {
  const px = Number(x);
  const py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  const tools = (((doc || {}).birdseye || {}).tools || []);
  let best = null;
  for (const tool of tools) {
    if (!isLinkHost(tool)) continue;
    const z = Number(tool.z);
    if (!Number.isFinite(z)) continue;
    const box = hostPlanBox(tool);
    if (!box) continue;
    const d = hostDistance(box, px, py);
    if (d > END_LINK_SNAP + 1e-9) continue;
    if (!best) { best = { tool, d, area: boxArea(box) }; continue; }
    if (d < best.d - 1e-9 || (Math.abs(d - best.d) <= 1e-9 && boxArea(box) < best.area - 1e-9)) {
      best = { tool, d, area: boxArea(box) };
    }
  }
  return best ? best.tool : null;
}

function findHost(doc, id) {
  const tools = (((doc || {}).birdseye || {}).tools || []);
  const key = id == null ? '' : String(id);
  if (!key) return null;
  return tools.find((tool) => tool && tool.id === key && isLinkHost(tool)) || null;
}

// ---------------- 路径点 z ----------------

function pathPointZ(tool, point) {
  const z = Number(point && point[2]);
  if (Number.isFinite(z)) return z;
  return Number.isFinite(Number(tool && tool.z)) ? Number(tool.z) : 0;
}

/** 对齐后折线的高度区间 [低, 高]（供楼层带判定，口径同 heightIntervalOfTool 的折线分支）。 */
export function endLinkBandInterval(tool, path) {
  const ft = Number.isFinite(Number(tool && tool.floorThickness)) ? Number(tool.floorThickness) : 0.2;
  const wall = Number.isFinite(Number(tool && tool.wallHeight)) ? Number(tool.wallHeight) : 3;
  const list = Array.isArray(path) ? path : [];
  if (!list.length) {
    const z = pathPointZ(tool, []);
    return [z - ft, z + wall];
  }
  const zs = list.map((p) => pathPointZ(tool, p));
  return [Math.min(...zs) - ft, Math.max(...zs) + wall];
}

function pathWithZ(tool, path, index, z) {
  return path.map((p, i) => [
    Number(p[0]),
    Number(p[1]),
    i === index ? z : pathPointZ(tool, p),
  ]);
}

// ---------------- 单端判定 ----------------

function maxRiseOf(run, maxDeg) {
  return Math.tan((maxDeg * Math.PI) / 180) * run;
}

function endIndexes(path) {
  return [0, path.length - 1];
}

function neighborIndexOf(path, index) {
  if (index === 0) return 1;
  return path.length - 2;
}

/**
 * 某一端的联通状态 + 跟随目标。
 * 返回：{ state: 'ok' | 'off' | 'noHost' | 'offFloor' | 'tooSteep' | 'outOfBand' | 'hostGone' | 'noPath',
 *        hostId, hostZ, point:[x,y,z], fresh:boolean }
 * point 是「应该在哪」（平面按锚的 u / v 映射、高度按宿主地面），夹 44° 交给调用方。
 */
function planEnd(doc, tool, end, opts) {
  const path = tool.path;
  const index = end === 0 ? 0 : path.length - 1;
  const point = path[index];
  const switchOn = endLinkSwitches(tool)[end];
  const anchor = endLinkAnchors(tool)[end];
  if (!switchOn) return { state: 'off', index, anchor: null, point: null, drop: Boolean(anchor) };
  if (anchor) {
    const host = findHost(doc, anchor.tool);
    if (!host) return { state: 'hostGone', index, anchor: null, point: null, drop: true, hostId: anchor.tool };
    const box = hostPlanBox(host);
    const hostZ = Number(host.z);
    if (!box || !Number.isFinite(hostZ)) {
      return { state: 'hostGone', index, anchor: null, point: null, drop: true, hostId: anchor.tool };
    }
    const [x, y] = hostPoint(box, anchor.u, anchor.v);
    return {
      state: 'ok', index, anchor: { tool: host.id, u: anchor.u, v: anchor.v },
      hostId: host.id, hostZ, point: [x, y, hostZ], fresh: false,
    };
  }
  // 没锚：看端点压在哪件宿主上
  const px = Number(point[0]);
  const py = Number(point[1]);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return { state: 'noHost', index, point: null };
  const host = spanLinkHostAt(doc, px, py);
  if (!host) return { state: 'noHost', index, point: null };
  const box = hostPlanBox(host);
  const hostZ = Number(host.z);
  if (!box || !Number.isFinite(hostZ)) return { state: 'noHost', index, point: null };
  const from = pathPointZ(tool, point);
  const neighbor = path[neighborIndexOf(path, index)];
  const run = Math.hypot(Number(neighbor[0]) - px, Number(neighbor[1]) - py);
  const maxDeg = Number.isFinite(Number(opts.maxDeg)) ? Number(opts.maxDeg) : END_LINK_MAX_DEG;
  const neighborZ = pathPointZ(tool, neighbor);
  // 高度得基本就在宿主地面上：整条折线被抬高 / 降低过就不自己补回来（2026-12-13 口径）。
  // 但「够不着」是一条要一直红字提醒的状态：先判这一段坡度上不上得去，再判 offFloor。
  if (Math.abs(from - hostZ) > AUTO_LINK_SAME_Z + 1e-9) {
    if (!(run > EPS) || Math.abs(hostZ - neighborZ) > maxRiseOf(run, maxDeg) + 1e-6) {
      return { state: 'tooSteep', index, point: null, hostId: host.id, hostZ, run };
    }
    return { state: 'offFloor', index, point: null, hostId: host.id, hostZ, run };
  }
  if (!(run > EPS) || Math.abs(hostZ - neighborZ) > maxRiseOf(run, maxDeg) + 1e-6) {
    return { state: 'tooSteep', index, point: null, hostId: host.id, hostZ, run };
  }
  const candidate = pathWithZ(tool, path, index, hostZ);
  const [low, high] = endLinkBandInterval(tool, candidate);
  if (!intervalInBands(opts.bands, low, high)) {
    return { state: 'outOfBand', index, point: null, hostId: host.id, hostZ, run };
  }
  const uv = hostUV(box, px, py);
  return {
    state: 'ok', index, anchor: { tool: host.id, u: roundTo(uv.u, 4), v: roundTo(uv.v, 4) },
    hostId: host.id, hostZ, point: [roundTo(px), roundTo(py), hostZ], fresh: true,
  };
}

// ---------------- 整条折线：判定 + 跟到哪 ----------------

/**
 * 一条通道 / 桥 / 断桥的联通状态与跟随目标（不改 doc）。
 * @returns {{ ends: Array<object>, anchors: Array<object|null>, anchorsChanged: boolean }}
 * 每个 end：{ ok, state, hostId, target:[x,y,z]|null, z, clamped, shortfall, from:[x,y,z], run }
 */
export function spanLinkState(doc, tool, opts = {}) {
  const blank = { ok: false, state: 'noPath', hostId: '', target: null, clamped: false, shortfall: 0 };
  if (!isSpanTool(tool)) return { ends: [blank, blank], anchors: [null, null], anchorsChanged: false };
  const path = tool.path;
  if (!Array.isArray(path) || path.length < 2) {
    return { ends: [blank, blank], anchors: [null, null], anchorsChanged: false };
  }
  const maxDeg = Number.isFinite(Number(opts.maxDeg)) ? Number(opts.maxDeg) : END_LINK_MAX_DEG;
  const anchors = endLinkAnchors(tool);
  const nextAnchors = anchors.slice();
  let anchorsChanged = false;
  const plans = [planEnd(doc, tool, 0, opts), planEnd(doc, tool, 1, opts)];
  for (const end of [0, 1]) {
    const plan = plans[end];
    const next = plan.state === 'ok' ? plan.anchor : null;
    const prev = anchors[end];
    if (plan.drop) anchorsChanged = true;
    if ((next ? next.tool : '') !== (prev ? prev.tool : '')
      || (next ? next.u : 0) !== (prev ? prev.u : 0)
      || (next ? next.v : 0) !== (prev ? prev.v : 0)) {
      anchorsChanged = true;
    }
    nextAnchors[end] = next;
  }

  const ends = plans.map((plan, end) => {
    const index = plan.index;
    const fromPoint = path[index];
    const from = [Number(fromPoint[0]), Number(fromPoint[1]), pathPointZ(tool, fromPoint)];
    const neighbor = path[neighborIndexOf(path, index)];
    const result = {
      ok: plan.state === 'ok',
      state: plan.state,
      index,
      hostId: plan.hostId || '',
      hostZ: plan.hostZ,
      target: plan.point ? plan.point.slice() : null,
      from,
      clamped: false,
      shortfall: 0,
      run: plan.run,
      neighborZ: pathPointZ(tool, neighbor),
      fresh: Boolean(plan.fresh),
    };
    if (result.target) {
      result.run = Math.hypot(result.target[0] - Number(neighbor[0]), result.target[1] - Number(neighbor[1]));
    }
    return result;
  });

  // 两点的折线：两端共用同一段，44° 夹的时候要成对处理（否则每次编辑都往上爬一点）。
  const twoPoint = path.length === 2;
  if (twoPoint && ends[0].target && ends[1].target) {
    const run = Math.hypot(ends[1].target[0] - ends[0].target[0], ends[1].target[1] - ends[0].target[1]);
    const maxM = maxRiseOf(run, maxDeg);
    const z0 = ends[0].target[2];
    const z1 = ends[1].target[2];
    if (Math.abs(z1 - z0) > maxM + 1e-6) {
      const move0 = Math.abs(z0 - ends[0].from[2]);
      const move1 = Math.abs(z1 - ends[1].from[2]);
      if (move0 <= move1) {
        ends[1].target[2] = roundTo(z0 + Math.sign(z1 - z0) * maxM);
        ends[1].clamped = true;
        ends[1].shortfall = Math.abs(ends[1].target[2] - z1);
        ends[1].ok = false;
        ends[1].state = 'atLimit';
      } else {
        ends[0].target[2] = roundTo(z1 - Math.sign(z1 - z0) * maxM);
        ends[0].clamped = true;
        ends[0].shortfall = Math.abs(ends[0].target[2] - z0);
        ends[0].ok = false;
        ends[0].state = 'atLimit';
      }
    }
  } else {
    for (const item of ends) {
      if (!item.target) continue;
      const maxM = maxRiseOf(item.run, maxDeg);
      const want = item.target[2];
      const dz = want - item.neighborZ;
      if (!(item.run > EPS) || Math.abs(dz) > maxM + 1e-6) {
        item.target[2] = roundTo(item.neighborZ + Math.sign(dz) * maxM);
        item.clamped = true;
        item.shortfall = Math.abs(item.target[2] - want);
        item.ok = false;
        item.state = 'atLimit';
      }
    }
  }

  return { ends, anchors: nextAnchors, anchorsChanged };
}

/**
 * 整份文档重算：跟住每一端，必要时补 / 清锚。原地改 doc。
 * 幂等：同一份 doc 连跑两次，第二次不再改动。
 * @returns {{ changed: boolean, results: Array<object> }}
 */
export function followSpanEnds(doc, opts = {}) {
  const tools = (((doc || {}).birdseye || {}).tools || []);
  const results = [];
  let changed = false;
  for (const tool of tools) {
    if (!isSpanTool(tool)) continue;
    const path = tool.path;
    if (!Array.isArray(path) || path.length < 2) continue;
    const state = spanLinkState(doc, tool, opts);
    if (state.anchorsChanged) {
      const [a0, a1] = state.anchors;
      if (a0 || a1) tool.endAnchor = [a0, a1];
      else delete tool.endAnchor;
      changed = true;
    }
    for (const item of state.ends) {
      results.push({
        toolId: tool.id,
        endIndex: item.index === 0 ? 0 : 1,
        ok: item.ok,
        state: item.state,
        reason: item.state === 'ok' ? '' : item.state,
        hostId: item.hostId,
        from: item.from[2],
        to: item.target ? item.target[2] : item.from[2],
        shortfall: item.shortfall,
      });
      if (!item.target) continue;
      const point = path[item.index];
      const next = [roundTo(item.target[0]), roundTo(item.target[1]), roundTo(item.target[2])];
      if (Math.abs(Number(point[0]) - next[0]) > 1e-9
        || Math.abs(Number(point[1]) - next[1]) > 1e-9
        || Math.abs(pathPointZ(tool, point) - next[2]) > 1e-9
        || point.length < 3) {
        path[item.index] = next;
        changed = true;
      }
    }
  }
  return { changed, results };
}

/**
 * 显式连一端到指定宿主（新建时点中那件 / 右栏把开关打开时用）。
 * 不满足条件就什么都不写，返回原因（主控决定要不要弹提示）。
 */
export function forceLinkSpanEnd(doc, tool, endIndex, hostId, opts = {}) {
  if (!isSpanTool(tool)) return { ok: false, reason: 'noPath' };
  const path = tool.path;
  if (!Array.isArray(path) || path.length < 2) return { ok: false, reason: 'noPath' };
  const index = endIndex === 0 ? 0 : path.length - 1;
  const point = path[index];
  const host = findHost(doc, hostId);
  if (!host) return { ok: false, reason: 'noHost' };
  const box = hostPlanBox(host);
  const hostZ = Number(host.z);
  if (!box || !Number.isFinite(hostZ)) return { ok: false, reason: 'noHost' };
  const px = Number(point[0]);
  const py = Number(point[1]);
  const neighbor = path[neighborIndexOf(path, index)];
  const run = Math.hypot(Number(neighbor[0]) - px, Number(neighbor[1]) - py);
  const maxDeg = Number.isFinite(Number(opts.maxDeg)) ? Number(opts.maxDeg) : END_LINK_MAX_DEG;
  const neighborZ = pathPointZ(tool, neighbor);
  if (!(run > EPS) || Math.abs(hostZ - neighborZ) > maxRiseOf(run, maxDeg) + 1e-6) {
    return { ok: false, reason: 'tooSteep', hostId: host.id, run };
  }
  const candidate = pathWithZ(tool, path, index, hostZ);
  const [low, high] = endLinkBandInterval(tool, candidate);
  if (!intervalInBands(opts.bands, low, high)) {
    return { ok: false, reason: 'outOfBand', hostId: host.id };
  }
  const { u, v } = hostUV(box, px, py);
  setEndLinkAnchor(tool, index === 0 ? 0 : 1, { tool: host.id, u, v });
  return { ok: true, reason: '', hostId: host.id };
}

/** 老关卡 / 新建没点中时：按「落点压在哪件上」把两端补一遍（不强制，条件不够就留空）。 */
export function linkSpanEndsByGeometry(doc, tool, opts = {}) {
  if (!isSpanTool(tool)) return { ok: false, linked: 0 };
  const path = tool.path;
  if (!Array.isArray(path) || path.length < 2) return { ok: false, linked: 0 };
  let linked = 0;
  for (const end of [0, 1]) {
    if (endLinkAnchors(tool)[end]) { linked += 1; continue; }
    const index = end === 0 ? 0 : path.length - 1;
    const host = spanLinkHostAt(doc, Number(path[index][0]), Number(path[index][1]));
    if (!host) continue;
    if (forceLinkSpanEnd(doc, tool, end, host.id, opts).ok) linked += 1;
  }
  return { ok: true, linked };
}

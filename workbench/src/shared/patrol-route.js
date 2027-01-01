// 巡逻路径（encounter.path / encounter.patrolMode）的唯一纯函数口径：
// - 航点规整（只用有效数值点，round 到 0.01 米）
// - 投放点自身永远是路线的第 1 个点（patrolPointsWithOrigin / 编排 helper 的 origin 参数）
// - 路线：loop = 末尾回到起点（含 closing 段）；pingpong = 去程 + 原路回程（不重复闭合段）
// - 采样：progress ∈ [0,1) 是一个周期；loop 转一圈，pingpong 去再回
// - 编排 helper：加点 / 删点 / 上下移 / 清空 —— UI 不手改数组，统一从这里出干净的点
// 只做纯计算，不碰 DOM / 节点 / 时间来源；2D 预览由 view2d 按时间调 samplePatrolRoute。

export const PATROL_MODES = Object.freeze(['loop', 'pingpong']);

export const PATROL_MODE_LABELS = Object.freeze({ loop: '循环', pingpong: '往返' });

/** 空 / 坏值按 loop（循环）处理；只有显式 pingpong（大小写 / 空白不敏感）才往返。 */
export function normalizePatrolMode(value) {
  const text = String(value == null ? '' : value).trim().toLowerCase();
  return text === 'pingpong' ? 'pingpong' : 'loop';
}

function round2(value) {
  const n = Math.round(Number(value) * 100) / 100;
  return Number.isFinite(n) ? (Object.is(n, -0) ? 0 : n) : null;
}

/** 一个航点 → [x, y]（有限数、round 0.01）；坏点返回 null。 */
export function normalizePatrolPoint(point) {
  if (!Array.isArray(point) || point.length < 2) return null;
  const num = (value) => {
    if (value == null || typeof value === 'boolean') return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  const nx = num(point[0]);
  const ny = num(point[1]);
  if (nx == null || ny == null) return null;
  const x = round2(nx);
  const y = round2(ny);
  if (x == null || y == null) return null;
  return [x, y];
}

/** 任意 path → 干净航点数组（只留有效 [x,y]、round 0.01）；不补点、不判 ≥2。 */
export function normalizePatrolPath(points) {
  if (!Array.isArray(points)) return [];
  const out = [];
  for (const point of points) {
    const clean = normalizePatrolPoint(point);
    if (clean) out.push(clean);
  }
  return out;
}

function samePatrolPoint(a, b) {
  return Boolean(a && b) && a[0] === b[0] && a[1] === b[1];
}

/**
 * 有效巡逻路线：第 1 个点固定为投放点自身（marker.pos 的 x / y）。
 * 老数据 path 里没把投放点写进第一格的，按「投放点 → 老航点…」补上；已一致时原样返回。
 * origin 无效时退回普通规整；不改入参。
 */
export function patrolPointsWithOrigin(points, origin) {
  const base = normalizePatrolPath(points);
  const o = normalizePatrolPoint(origin);
  if (!o) return base;
  if (base.length && samePatrolPoint(base[0], o)) return base;
  return [o, ...base];
}

/** 投放点移动后让 path 的第 1 个点跟着走；老数据（第一格不是旧投放点）把新投放点补到最前。 */
export function syncPatrolOrigin(marker, prevPos) {
  if (!marker || marker.kind !== 'encounter' || !Array.isArray(marker.path) || !marker.path.length) return false;
  const o = normalizePatrolPoint(marker.pos);
  if (!o) return false;
  const old = normalizePatrolPoint(prevPos);
  const first = normalizePatrolPoint(marker.path[0]);
  if (first && old && samePatrolPoint(first, old)) {
    marker.path[0] = o;
  } else {
    marker.path = [o, ...normalizePatrolPath(marker.path)];
  }
  return true;
}

function cleanArgPoints(points) {
  return normalizePatrolPath(points);
}

/** 路线折线段（几何段）：loop 末尾多一段 closing（末点 → 首点），pingpong 不重复。 */
export function patrolLegs(points, mode) {
  const pts = cleanArgPoints(points);
  const kind = normalizePatrolMode(mode);
  if (pts.length < 2) return [];
  const legs = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    legs.push({ a: pts[i], b: pts[i + 1], from: i, to: i + 1, closing: false });
  }
  if (kind === 'loop') {
    legs.push({ a: pts[pts.length - 1], b: pts[0], from: pts.length - 1, to: 0, closing: true });
  }
  return legs;
}

/** 每段的长度（与 patrolLegs 一一对应；零长度段保留成 0，采样时跳过）。 */
export function patrolLegLengths(points, mode) {
  return patrolLegs(points, mode).map((leg) => Math.hypot(leg.b[0] - leg.a[0], leg.b[1] - leg.a[1]));
}

/** 一条路线的长度：loop 含 closing 段；pingpong 只算去程（不含回程，回程是同一个数）。 */
export function patrolRouteLength(points, mode) {
  return patrolLegLengths(points, mode).reduce((sum, len) => sum + len, 0);
}

/** 合法可动画的巡逻路线：≥2 个有效航点，总长 > 0（零长度段本身不阻止动画）。 */
export function isAnimatablePatrol(points, mode) {
  const pts = cleanArgPoints(points);
  if (pts.length < 2) return false;
  return patrolRouteLength(pts, mode) > 1e-9;
}

/** 路线整体信息（给 UI / 画布 / 测试同一份口径）。 */
export function patrolRouteInfo(points, mode) {
  const pts = cleanArgPoints(points);
  const kind = normalizePatrolMode(mode);
  const legs = patrolLegs(pts, kind);
  const lengths = legs.map((leg) => Math.hypot(leg.b[0] - leg.a[0], leg.b[1] - leg.a[1]));
  const total = lengths.reduce((sum, len) => sum + len, 0);
  return {
    mode: kind,
    points: pts,
    legs,
    lengths,
    total,
    animatable: pts.length >= 2 && total > 1e-9,
    /** 一个完整周期的行走距离：loop = total；pingpong = 去 + 回 = 2 × total。 */
    cycle: total * (kind === 'pingpong' ? 2 : 1),
  };
}

function normAngle(deg) {
  const n = ((Number(deg) % 360) + 360) % 360;
  return Object.is(n, -0) ? 0 : n;
}

function locateOnRoute(info, distance) {
  const { legs, lengths, total } = info;
  let remain = Math.max(0, Math.min(Number(distance) || 0, total));
  let last = -1;
  for (let i = 0; i < lengths.length; i += 1) if (lengths[i] > 1e-9) last = i;
  if (last < 0) return null;
  for (let i = 0; i < legs.length; i += 1) {
    const len = lengths[i];
    if (len <= 1e-9) continue;
    const isLast = i === last;
    if (remain < len - 1e-9 || isLast) {
      const t = isLast && remain >= len - 1e-9 ? 1 : Math.max(0, Math.min(1, remain / len));
      const leg = legs[i];
      const dx = leg.b[0] - leg.a[0];
      const dy = leg.b[1] - leg.a[1];
      return {
        x: leg.a[0] + dx * t,
        y: leg.a[1] + dy * t,
        angle: normAngle((Math.atan2(dy, dx) * 180) / Math.PI),
        segment: i,
        index: i,
        from: leg.from,
        to: leg.to,
        direction: 1,
        closing: Boolean(leg.closing),
      };
    }
    remain -= len;
  }
  return null;
}

/**
 * 采一个周期的位置。progress ∈ [0,1)：会自动 wrap（负数 / >1 也按一个周期折算；1 ≡ 0）。
 * loop：0.5 在路线半圈（闭合段也算进长度）；pingpong：0.25 去程半路、0.5 到终点回头、
 * 0.75 回程半路、1 回到起点。回程沿同一段反向，angle 转 180°。
 * 返回 { x, y, angle(度，0=+X 逆时针为正), segment, index, from, to, direction, closing, mode, progress }；
 * 非法 / 点数 < 2 / 总长 = 0 → null。
 */
export function samplePatrolRoute(points, mode, progress) {
  const info = patrolRouteInfo(points, mode);
  if (!info.animatable) return null;
  if (progress == null || typeof progress === 'boolean'
    || (typeof progress === 'string' && progress.trim() === '')) return null;
  const raw = Number(progress);
  if (!Number.isFinite(raw)) return null;
  const wrapped = ((raw % 1) + 1) % 1;
  const cycle = info.cycle;
  const dist = wrapped * cycle;
  let at;
  let direction = 1;
  if (info.mode === 'pingpong' && dist >= info.total) {
    // 到终点以后：按原路往回走（back 从 total 降到 0）。
    const back = info.total - (dist - info.total);
    at = locateOnRoute(info, back);
    if (!at) return null;
    direction = -1;
    const forward = { from: at.from, to: at.to, closing: at.closing };
    at = {
      ...at,
      angle: normAngle(at.angle + 180),
      from: forward.to,
      to: forward.from,
      closing: false,
      direction,
    };
  } else {
    at = locateOnRoute(info, info.mode === 'loop' ? dist : Math.min(dist, info.total));
    if (!at) return null;
  }
  return { ...at, mode: info.mode, progress: wrapped };
}

/**
 * 按秒采样：speed 单位 米/秒；loop 一圈 = total / speed 秒，pingpong 一个来回 = 2 × total / speed 秒。
 * seconds 可为负（按周期 wrap）。非法 / 速度不合法 → null。
 */
export function samplePatrolAtTime(points, mode, seconds, speed = 2.5) {
  const info = patrolRouteInfo(points, mode);
  if (!info.animatable) return null;
  const sec = Number(seconds);
  const sp = Number(speed);
  if (!Number.isFinite(sec) || !Number.isFinite(sp) || sp <= 0) return null;
  const period = info.cycle / sp;
  if (!(period > 0)) return null;
  const progress = ((sec / period) % 1 + 1) % 1;
  const at = samplePatrolRoute(info.points, info.mode, progress);
  if (!at) return null;
  return { ...at, progress, period };
}

/**
 * 预览用周期（秒）：按路线总长 / 建议速度 2.5 m/s 算，再夹在 4–8 秒之间（很短 / 很长的路线都看得清）。
 * opts: { speed = 2.5, min = 4, max = 8 }；不可动画返回 0。
 */
export function patrolPeriodSeconds(points, mode, opts = {}) {
  const info = patrolRouteInfo(points, mode);
  if (!info.animatable) return 0;
  const speedRaw = Number(opts && opts.speed);
  const minRaw = Number(opts && opts.min);
  const maxRaw = Number(opts && opts.max);
  const speed = Number.isFinite(speedRaw) && speedRaw > 0 ? speedRaw : 2.5;
  const min = Number.isFinite(minRaw) && minRaw > 0 ? minRaw : 4;
  const max = Number.isFinite(maxRaw) && maxRaw >= min ? maxRaw : Math.max(8, min);
  const raw = info.cycle / speed;
  return Math.min(max, Math.max(min, raw));
}

// ---------------------------------------------------------------------------
// 编排 helper（纯函数）：返回新数组，不改入参；失败给 { ok:false, reason }
// ---------------------------------------------------------------------------

function cleanIndex(value) {
  if (value == null || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

/**
 * 在末尾追加一个航点（round 0.01）。
 * 传了 origin（投放点自身）时，路线先规整成「投放点 → …」，新点永远接在投放点 / 已有航点之后。
 * 与最后一个点完全重合不重复追加。
 */
export function addPatrolPoint(points, point, origin = null) {
  let base = cleanArgPoints(points);
  if (origin != null) base = patrolPointsWithOrigin(base, origin);
  const clean = normalizePatrolPoint(point);
  if (!clean) return { ok: false, reason: '航点要两个有效数字（x,y，米）', path: base };
  if (base.length && samePatrolPoint(base[base.length - 1], clean)) {
    return { ok: false, reason: '这个航点已经在路径里', path: base };
  }
  return { ok: true, path: [...base, clean], index: base.length };
}

/** 删掉索引为 index 的航点（0 起）。越界拒绝。传了 origin 时第 1 个点（投放点自身）不能删。 */
export function removePatrolPoint(points, index, origin = null) {
  let base = cleanArgPoints(points);
  if (origin != null) base = patrolPointsWithOrigin(base, origin);
  const i = cleanIndex(index);
  if (i == null || i < 0 || i >= base.length) {
    return { ok: false, reason: '没有这个航点', path: base };
  }
  if (origin != null && i === 0) {
    return { ok: false, reason: '投放点自身是巡逻起点，不能删除', path: base };
  }
  return { ok: true, path: base.filter((_, at) => at !== i) };
}

/** 上移（direction = -1）/ 下移（direction = +1）；到顶 / 到底或越界拒绝。传了 origin 时第 1 个点固定不能动。 */
export function movePatrolPoint(points, index, direction, origin = null) {
  let base = cleanArgPoints(points);
  if (origin != null) base = patrolPointsWithOrigin(base, origin);
  const i = cleanIndex(index);
  const dir = Number(direction);
  if (i == null || i < 0 || i >= base.length) {
    return { ok: false, reason: '没有这个航点', path: base };
  }
  if (dir !== -1 && dir !== 1) return { ok: false, reason: '只能上移或下移一格', path: base, index: i };
  const target = i + dir;
  if (origin != null && i === 0) {
    return { ok: false, reason: '投放点自身是巡逻起点，不能移动', path: base, index: i };
  }
  if (origin != null && target === 0) {
    return { ok: false, reason: '起点固定在投放点，不能和它交换位置', path: base, index: i };
  }
  if (target < 0 || target >= base.length) {
    return { ok: false, reason: dir < 0 ? '已经是第一个航点' : '已经是最后一个航点', path: base, index: i };
  }
  const next = base.slice();
  const item = next[i];
  next[i] = next[target];
  next[target] = item;
  return { ok: true, path: next, index: target };
}

/** 清空路径：统一空数组（调用方落盘时删 path 键，不写 [] —— 校验器把 [] 当坏值）。 */
export function clearPatrolPoints() {
  return { ok: true, path: [] };
}

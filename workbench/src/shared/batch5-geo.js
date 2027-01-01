// TASK-053（批 5）几何换算：把 attrs 里的参数翻成「画什么」的中性数据（世界米）。
// 2D（SVG）与 3D（three）只负责渲染，不各写一套角度 / 单位换算。
//
// 保留三类：演出 / 镜头 / 音频。角度 0 = +X 轴，逆时针为正；长度参数是 cm，世界是米 → 统一在这里 /100。

export const BATCH5_KINDS = Object.freeze(['cutscene', 'camera', 'audio']);

/** 音频类型配色（2D / 3D 共用）。 */
export const AUDIO_TYPE_COLOR = Object.freeze({
  ambient: '#7fd1ff',
  event: '#ff9f6b',
  music: '#c9a2ff',
});

export const AUDIO_TYPE_LABEL = Object.freeze({ ambient: '环境', event: '事件', music: '音乐' });

const DEG = Math.PI / 180;

function attrsOf(marker) {
  const attrs = marker && marker.attrs;
  return attrs && typeof attrs === 'object' && !Array.isArray(attrs) ? attrs : {};
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function positionOf(marker) {
  const pos = marker && marker.pos;
  if (!Array.isArray(pos) || pos.length !== 3) return null;
  const nums = pos.map(Number);
  return nums.every((n) => Number.isFinite(n)) ? nums : null;
}

/** 镜头方向线：朝向保留；臂长 / 俯仰 / 净空已删（2026-12-23），方向线用固定 3 米的示意长度。 */
export const CAMERA_DIRECTION_M = 3;

/** 镜头：点 + 朝向。尖端 = 起点沿朝向走固定的 3 米（只表示朝向，不再是可调参数）。 */
export function cameraRay(marker) {
  const pos = positionOf(marker);
  if (!pos) return null;
  const attrs = attrsOf(marker);
  const facing = num(attrs.cam_facing);
  const rad = facing * DEG;
  return {
    cx: pos[0],
    cy: pos[1],
    z: pos[2],
    facing,
    tip: [pos[0] + Math.cos(rad) * CAMERA_DIRECTION_M, pos[1] + Math.sin(rad) * CAMERA_DIRECTION_M],
  };
}

/** 音频半径圈：radius = 0 → 全局（返回 { global: true, r: 0 }，只画标记不画圈）。 */
export function audioRing(marker) {
  const pos = positionOf(marker);
  if (!pos) return null;
  const attrs = attrsOf(marker);
  const r = num(attrs.radius) / 100;
  const atype = typeof attrs.atype === 'string' ? attrs.atype : '';
  return {
    cx: pos[0],
    cy: pos[1],
    z: pos[2],
    r,
    global: !(r > 0),
    atype,
    color: AUDIO_TYPE_COLOR[atype] || '#e8e05a',
  };
}

/** 演出：时长 / 能不能跳。 */
export function cutsceneInfo(marker) {
  const pos = positionOf(marker);
  if (!pos) return null;
  const attrs = attrsOf(marker);
  return {
    cx: pos[0],
    cy: pos[1],
    z: pos[2],
    duration: num(attrs.duration),
    skippable: attrs.skippable === true,
    memo: typeof attrs.memo === 'string' ? attrs.memo : '',
  };
}

/** 演出点的图上短标签：演多久 / 能不能跳。 */
export function cutsceneText(info) {
  if (!info) return '';
  const seconds = Number.isInteger(info.duration) ? String(info.duration) : String(Math.round(info.duration * 10) / 10);
  return '演出 ' + seconds + 's · ' + (info.skippable ? '可跳' : '不可跳');
}

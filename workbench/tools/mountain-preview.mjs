// 山体效果图渲染台：
//   · 默认（v12）：用**自带的软件光栅化**（z-buffer + 平面着色 + node:zlib 写 PNG）画 JS 生成的最终网格——
//     剔除 5 例（俯视 + 等轴测）+ 碰撞代理 3 例 + 00_总览.png → docs/山体效果图_v12/
//     （v12 = 顶盖改成 55° 帐篷 + 剔除后丢孤岛，与 v11 同一套用例、同一套视角）
//     （Sculta 不能导入任意网格，也不能用 Sculta 布尔冒充 JS 的剔除结果，所以剔除 / 代理图必须自己画）
//   · --sculta（v10 路径）：把无剔除用例拼成 Sculta 脚本出图 + 写 OBJ + sculta inspect 回读包围盒 → docs/山体效果图_v10/
//
// 用法：
//   node tools/mountain-preview.mjs                      # v12：13 张 + 00_总览.png
//   node tools/mountain-preview.mjs --only 50_剔除_缺口   # 只重出该用例（俯视 + 等轴测）
//   node tools/mountain-preview.mjs --out <目录>         # 改输出目录
//   node tools/mountain-preview.mjs --sculta             # 旧的 Sculta 基线（v10 那 14 张）
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { generateMountain, collisionSurfaces, normalizeCuts, cutSurface } from '../src/shared/mountain-gen.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const WB = path.resolve(here, '..');
const REPO = path.resolve(WB, '..');
const LIB = path.join(REPO, 'model-library', 'mountain');
const argvAll = process.argv.slice(2);
const outArgIdx = argvAll.indexOf('--out');
const SCULTA_MODE = argvAll.includes('--sculta');
// --out <目录> 可改输出目录（相对项目根或绝对路径）；默认 v12（--sculta 模式默认 v10）；v8–v11 目录不覆盖
const OUT = outArgIdx >= 0 && argvAll[outArgIdx + 1]
  ? path.resolve(REPO, argvAll[outArgIdx + 1])
  : path.join(REPO, 'docs', SCULTA_MODE ? '山体效果图_v10' : '山体效果图_v12');
const SCRATCH = path.join(REPO, '.scratch', 'mountain_fx');
const OBJ_DIR = path.join(SCRATCH, 'obj');
const SC_DIR = path.join(SCRATCH, 'sc_v10');
const SCULTA = 'D:\\sculta\\sculta.exe';
const SIZE = 1400;
const VIEW = 'iso';

const ROCK_MAT = 'mat("rock", color=(0.294, 0.318, 0.345), emissive=(0.022, 0.024, 0.027), roughness=0.9)';
const GROUND_MAT = 'mat("ground", color=(0.78, 0.79, 0.81), roughness=0.95)';
const LINE_MAT = 'mat("line", color=(0.85, 0.55, 0.15), roughness=0.8)';
const REF_MAT = 'mat("ref", color=(0.78, 0.5, 0.2), roughness=0.8)';

// ---------- 固定用例表 ----------
const REF = [[-13, -6], [-8, -9], [2, -8.5], [11, -7], [13.5, 1], [9, 7.5], [-2, 9], [-11, 6]];
const SMALL = [[-7, -4], [-2, -5], [6, -4], [7, 2], [3, 5], [-5, 4]];
const SLIVER = [[-20, -3], [20, -4], [21, 3], [-19, 4]];
const shiftPoly = (poly, dx, dy) => poly.map(([x, y]) => [x + dx, y + dy]);
const V8_PEAK = [[0.5, 0.3], [-7.0, -2.0], [7.2, -3.0], [-3.4, 5.0], [4.2, 4.8], [-1.0, -4.6]];

// 两个区域的用例是两次独立生成拼在一张图里（不做布尔）。
const CASES = [
  { name: '10_山峰', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'peak', canyonGap: null, rocks: { count: 2, size: 1 }, v8: V8_PEAK },
  { name: '11_山峰_小区域', regions: [{ polygon: SMALL, seed: 0 }], height: 8, landform: 'peak', canyonGap: null, rocks: { count: 2, size: 1 } },
  { name: '12_长岭', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'ridge', canyonGap: null, rocks: { count: 2, size: 1 } },
  { name: '13_台地', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'mesa', canyonGap: null, rocks: { count: 1, size: 1 } },
  { name: '14_悬崖', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'cliff', canyonGap: null, rocks: { count: 2, size: 1 } },
  { name: '15_峡谷_窄谷', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'canyon', canyonGap: 0.2, rocks: { count: 1, size: 1 } },
  { name: '16_峡谷_中谷', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 1 } },
  { name: '17_峡谷_宽谷', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'canyon', canyonGap: 0.5, rocks: { count: 1, size: 1 } },
  { name: '18_长岭_长条', regions: [{ polygon: SLIVER, seed: 0 }], height: 9, landform: 'ridge', canyonGap: null, rocks: { count: 2, size: 1 } },
  { name: '20_山峰_少岩石', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'peak', canyonGap: null, rocks: { count: 1, size: 1 } },
  { name: '21_山峰_多岩石', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'peak', canyonGap: null, rocks: { count: 3, size: 1 } },
  { name: '22_山峰_大岩石', regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'peak', canyonGap: null, rocks: { count: 2, size: 2 } },
  { name: '30_区域融合', regions: [{ polygon: REF, seed: 0 }, { polygon: shiftPoly(REF, 9, 2), seed: 1 }], height: 12, landform: 'peak', canyonGap: null, rocks: { count: 2, size: 1 } },
  { name: '40_换一批', regions: [{ polygon: REF, seed: 0 }, { polygon: shiftPoly(REF, 30, 0), seed: 1 }], height: 12, landform: 'peak', canyonGap: null, rocks: { count: 2, size: 1 } },
];

// ---------- 部件库（只读）：catalog + mesh.json + model.sculta 表达式 ----------
const catalog = JSON.parse(fs.readFileSync(path.join(LIB, 'catalog.json'), 'utf8'));
const PARTS = {};
const EXPR = {};
const DEFS = new Map();
for (const e of catalog.entries) {
  const mesh = JSON.parse(fs.readFileSync(path.join(LIB, e.files.mesh), 'utf8'));
  PARTS[e.id] = { family: e.family, height: e.height, base: e.base, v: mesh.v, t: mesh.t };
  const src = fs.readFileSync(path.join(LIB, e.files.source), 'utf8');
  let expr = '';
  for (const line of src.split(/\r?\n/)) {
    if (/^def\s/.test(line)) {
      const key = line.slice(0, line.indexOf('=')).trim();
      if (DEFS.has(key) && DEFS.get(key) !== line) throw new Error('部件库 def 不一致：' + key);
      DEFS.set(key, line);
    } else if (/^model\s*=/.test(line)) {
      expr = line.slice(line.indexOf('=') + 1).trim();
    }
  }
  // 去掉结尾的 | flat() | mat(...)，材质与 flat 统一在脚本里重接
  const cut = expr.lastIndexOf('| flat()');
  EXPR[e.id] = (cut >= 0 ? expr.slice(0, cut) : expr).trim();
  if (!EXPR[e.id] || /\bmat\(/.test(EXPR[e.id])) throw new Error('部件源解析失败：' + e.id);
}

// ---------- 小工具 ----------
const num = (x) => {
  const r = Math.round(x * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
};
const r2 = (x) => Math.round(x * 100) / 100;

function polyBBox(poly) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, maxX, minY, maxY];
}

// 把各区域的生成结果拼成一份（两次独立生成，不做布尔）
function mergeResults(results) {
  const merged = { blocks: [], rocks: [], mesh: { v: [], t: [] }, aabb: [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity], top: -Infinity, problems: [], stats: { blocks: 0, rocks: 0, scree: 0, verts: 0, tris: 0 } };
  for (const res of results) {
    for (const b of res.blocks) merged.blocks.push({ ...b, baseZ: 0 });
    for (const r of res.rocks) merged.rocks.push(r);
    const off = merged.mesh.v.length;
    for (const q of res.mesh.v) merged.mesh.v.push(q);
    for (const tri of res.mesh.t) merged.mesh.t.push([tri[0] + off, tri[1] + off, tri[2] + off]);
    merged.aabb[0] = Math.min(merged.aabb[0], res.aabb[0]);
    merged.aabb[1] = Math.max(merged.aabb[1], res.aabb[1]);
    merged.aabb[2] = Math.min(merged.aabb[2], res.aabb[2]);
    merged.aabb[3] = Math.max(merged.aabb[3], res.aabb[3]);
    merged.aabb[4] = Math.min(merged.aabb[4], res.aabb[4]);
    merged.aabb[5] = Math.max(merged.aabb[5], res.aabb[5]);
    merged.top = Math.max(merged.top, res.top);
    for (const pr of res.problems) merged.problems.push(pr);
    merged.stats.blocks += res.stats.blocks;
    merged.stats.rocks += res.stats.rocks;
    merged.stats.scree += res.stats.scree;
    merged.stats.verts += res.stats.verts;
    merged.stats.tris += res.stats.tris;
  }
  return merged;
}

// ---------- Sculta 脚本 ----------
function buildScript(c, merged) {
  const lines = [];
  for (const def of DEFS.values()) lines.push(def);
  merged.blocks.forEach((b, i) => {
    lines.push('b' + i + ' = ' + EXPR[b.id] + ' | scale(' + num(b.sx) + ', ' + num(b.sy) + ', ' + num(b.sz) + ')'
      + ' | rot(0, 0, ' + num(b.rotZ) + ') | move(' + num(b.x) + ', ' + num(b.y) + ', ' + num(b.baseZ || 0) + ')'
      + ' | flat() | ' + ROCK_MAT);
  });
  merged.rocks.forEach((r, i) => {
    lines.push('r' + i + ' = ' + EXPR[r.id] + ' | scale(1, 1, 1) | rot(0, 0, ' + num(r.rotZ) + ')'
      + ' | move(' + num(r.x) + ', ' + num(r.y) + ', 0) | flat() | ' + ROCK_MAT);
  });

  // 地面 + 区域边界线 + 1.8 m 参照柱（只做效果图参照，不属于生成内容）
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const reg of c.regions) {
    const bb = polyBBox(reg.polygon);
    minX = Math.min(minX, bb[0]);
    maxX = Math.max(maxX, bb[1]);
    minY = Math.min(minY, bb[2]);
    maxY = Math.max(maxY, bb[3]);
  }
  const gw = Math.ceil(maxX - minX + 12);
  const gd = Math.ceil(maxY - minY + 12);
  const gcx = (minX + maxX) / 2, gcy = (minY + maxY) / 2;
  lines.push('ground = box(' + gw + ', ' + gd + ', 0.1, at=(' + num(gcx) + ', ' + num(gcy) + ', -0.05)) | ' + GROUND_MAT);

  c.regions.forEach((reg, k) => {
    const poly = reg.polygon;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
      lines.push('line' + k + '_' + i + ' = box(' + num(len) + ', 0.22, 0.05, at=(' + num((a[0] + b[0]) / 2) + ', '
        + num((a[1] + b[1]) / 2) + ', 0.025), rot=(0, 0, ' + num(ang) + ')) | ' + LINE_MAT);
    }
  });
  const px = minX - 2.2, py = (minY + maxY) / 2 - 1;
  lines.push('ref = cyl(0.28, 1.8, segs=24, at=(' + num(px) + ', ' + num(py) + ', 0.9)) | ' + REF_MAT);
  return lines.join('\n') + '\n';
}

// ---------- OBJ + 回读 ----------
function writeObj(file, mesh) {
  const out = ['# mountain-gen v9 mesh — 世界坐标，Z 向上，单位米'];
  for (const q of mesh.v) out.push('v ' + q[0].toFixed(6) + ' ' + q[1].toFixed(6) + ' ' + q[2].toFixed(6));
  for (const tri of mesh.t) out.push('f ' + (tri[0] + 1) + ' ' + (tri[1] + 1) + ' ' + (tri[2] + 1));
  fs.writeFileSync(file, out.join('\n') + '\n', 'utf8');
}

// ---------- 总览拼版（PowerShell + System.Drawing） ----------
function buildMontage(entries, outPng, title, subtitle) {
  const psPath = path.join(SCRATCH, '_montage.ps1');
  const list = (arr) => '@(' + arr.map((s) => "'" + String(s).replace(/'/g, "''") + "'").join(', ') + ')';
  const ps = [
    "Add-Type -AssemblyName System.Drawing",
    "$ErrorActionPreference = 'Stop'",
    '$files = ' + list(entries.map((e) => e.png)),
    '$labels = ' + list(entries.map((e) => e.label)),
    "$tileW = 320",
    "$pad = 16",
    "$cols = 4",
    "$labelH = 40",
    "$head = 104",
    "$rows = [Math]::Ceiling($files.Count / $cols)",
    "$W = $pad + $cols * ($tileW + $pad)",
    "$H = $head + $rows * ($tileW + $labelH + $pad) + $pad",
    "$bmp = New-Object System.Drawing.Bitmap $W, $H",
    "$g = [System.Drawing.Graphics]::FromImage($bmp)",
    "$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic",
    "$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit",
    "$g.Clear([System.Drawing.Color]::FromArgb(244, 245, 247))",
    "$fam = 'Microsoft YaHei'",
    "$fontTitle = New-Object System.Drawing.Font($fam, 24, [System.Drawing.FontStyle]::Bold)",
    "$fontSub = New-Object System.Drawing.Font($fam, 13)",
    "$fontLabel = New-Object System.Drawing.Font($fam, 12)",
    "$bTitle = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(18, 22, 26))",
    "$bSub = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(88, 94, 102))",
    "$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(196, 200, 206))",
    "$g.DrawString(" + JSON.stringify(title) + ", $fontTitle, $bTitle, $pad, 18)",
    "$g.DrawString(" + JSON.stringify(subtitle) + ", $fontSub, $bSub, $pad, 66)",
    "for ($i = 0; $i -lt $files.Count; $i++) {",
    "  $row = [Math]::Floor($i / $cols)",
    "  $col = $i % $cols",
    "  $x = $pad + $col * ($tileW + $pad)",
    "  $y = $head + $row * ($tileW + $labelH + $pad)",
    "  $img = [System.Drawing.Image]::FromFile($files[$i])",
    "  $g.DrawImage($img, $x, $y, $tileW, $tileW)",
    "  $img.Dispose()",
    "  $g.DrawRectangle($pen, $x, $y, $tileW, $tileW)",
    "  $g.DrawString($labels[$i], $fontLabel, $bTitle, $x + 2, $y + $tileW + 8)",
    "}",
    "$g.Dispose()",
    "$bmp.Save(" + JSON.stringify(outPng) + ", [System.Drawing.Imaging.ImageFormat]::Png)",
    "$bmp.Dispose()",
    "Write-Output ('montage ' + $W + 'x' + $H)",
  ].join('\n');
  fs.writeFileSync(psPath, '\ufeff' + ps, 'utf8');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psPath], { encoding: 'utf8' });
  return out.trim();
}

// ===================== 软件光栅化（v11）：z-buffer + 平面着色 + PNG（node:zlib） =====================
// 剔除 / 碰撞代理的图必须画 JS 生成的最终网格：Sculta 不能导入任意网格，也不能拿 Sculta 布尔冒充 JS 的剔除结果。

function norm3(v) {
  const L = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / L, v[1] / L, v[2] / L];
}
function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c;
    }
  }
  let c = -1;
  for (let b = 0; b < buf.length; b++) c = CRC_TABLE[(c ^ buf[b]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function pngEncode(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // 8 位 RGB
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// 画一张：items = [{ v, t, color:[r,g,b], alpha }]；正交相机；2× 超采样再缩小
function renderSoftware(items, opts) {
  const W = opts.width * opts.ss;
  const H = opts.height * opts.ss;
  const rgb = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    rgb[i * 3] = 238;
    rgb[i * 3 + 1] = 240;
    rgb[i * 3 + 2] = 244;
  }
  const zbuf = new Float32Array(W * H).fill(-Infinity);
  const e = norm3(opts.view.dir);
  const up = opts.view.up || [0, 0, 1];
  const fwd = [-e[0], -e[1], -e[2]];
  const right = norm3(cross3(fwd, up));
  const upv = cross3(right, fwd);
  const L = norm3(opts.light || [0.42, -0.58, 0.7]);

  // 取景：所有网格顶点 + 地面四角
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  const corners = opts.frameCorners || [];
  const consider = (p) => {
    const a = dot3(p, right), b = dot3(p, upv);
    if (a < a0) a0 = a;
    if (a > a1) a1 = a;
    if (b < b0) b0 = b;
    if (b > b1) b1 = b;
  };
  for (const it of items) {
    if (it.noFrame) continue; // 地面铺满画面，不参与取景
    for (const q of it.v) consider(q);
  }
  for (const q of corners) consider(q);
  const margin = opts.margin === undefined ? 0.06 * Math.min(W, H) : opts.margin;
  const scale = Math.min((W - 2 * margin) / Math.max(1e-6, a1 - a0), (H - 2 * margin) / Math.max(1e-6, b1 - b0));
  const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
  const sx = (p) => (dot3(p, right) - ca) * scale + W / 2;
  const sy = (p) => H / 2 - (dot3(p, upv) - cb) * scale;
  const dep = (p) => dot3(p, e);

  for (const it of items) {
    const alpha = it.alpha === undefined ? 1 : it.alpha;
    const opaque = alpha >= 0.999;
    const col = it.color;
    const v = it.v;
    for (const tri of it.t) {
      const A = v[tri[0]], B = v[tri[1]], C = v[tri[2]];
      const n = cross3([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]);
      const nL = Math.hypot(n[0], n[1], n[2]);
      if (nL < 1e-12) continue;
      const nn = [n[0] / nL, n[1] / nL, n[2] / nL];
      const shade = 0.34 + 0.66 * Math.abs(dot3(nn, L));
      const r = Math.min(255, Math.round(col[0] * 255 * shade));
      const g = Math.min(255, Math.round(col[1] * 255 * shade));
      const b = Math.min(255, Math.round(col[2] * 255 * shade));
      const ax = sx(A), ay = sy(A), bx = sx(B), by = sy(B), cx = sx(C), cy = sy(C);
      const da = dep(A), db = dep(B), dc = dep(C);
      const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
      const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
      if (minX > maxX || minY > maxY) continue;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-12) continue;
      const inv = 1 / area;
      for (let py = minY; py <= maxY; py++) {
        const y = py + 0.5;
        for (let px2 = minX; px2 <= maxX; px2++) {
          const x = px2 + 0.5;
          const w0 = ((bx - x) * (cy - y) - (by - y) * (cx - x)) * inv;
          const w1 = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) * inv;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
          const d = w0 * da + w1 * db + w2 * dc;
          const idx = py * W + px2;
          if (d <= zbuf[idx]) continue;
          if (opaque) {
            zbuf[idx] = d;
            rgb[idx * 3] = r;
            rgb[idx * 3 + 1] = g;
            rgb[idx * 3 + 2] = b;
          } else {
            rgb[idx * 3] = Math.round(rgb[idx * 3] * (1 - alpha) + r * alpha);
            rgb[idx * 3 + 1] = Math.round(rgb[idx * 3 + 1] * (1 - alpha) + g * alpha);
            rgb[idx * 3 + 2] = Math.round(rgb[idx * 3 + 2] * (1 - alpha) + b * alpha);
          }
        }
      }
    }
  }
  // 2× 缩小（box filter）
  const ss = opts.ss;
  const out = Buffer.alloc(opts.width * opts.height * 3);
  for (let y = 0; y < opts.height; y++) {
    for (let x = 0; x < opts.width; x++) {
      let sr = 0, sg = 0, sb = 0;
      for (let dy = 0; dy < ss; dy++) {
        for (let dx = 0; dx < ss; dx++) {
          const idx = ((y * ss + dy) * W + (x * ss + dx)) * 3;
          sr += rgb[idx];
          sg += rgb[idx + 1];
          sb += rgb[idx + 2];
        }
      }
      const o = (y * opts.width + x) * 3;
      out[o] = Math.round(sr / (ss * ss));
      out[o + 1] = Math.round(sg / (ss * ss));
      out[o + 2] = Math.round(sb / (ss * ss));
    }
  }
  return pngEncode(opts.width, opts.height, out);
}

// 场景小件：地面、区域边界细带、剔除框细带、1.8 m 参照柱（都只是效果图参照，不属于生成内容）
function quadMesh(p0, p1, p2, p3) {
  return { v: [p0, p1, p2, p3], t: [[0, 1, 2], [0, 2, 3]] };
}
function ribbonMesh(ax, ay, bx, by, halfW, z) {
  const dx = bx - ax, dy = by - ay;
  const L = Math.hypot(dx, dy) || 1;
  const nx = (-dy / L) * halfW, ny = (dx / L) * halfW;
  return quadMesh([ax + nx, ay + ny, z], [bx + nx, by + ny, z], [bx - nx, by - ny, z], [ax - nx, ay - ny, z]);
}
function boxMesh(cx, cy, w, d, z0, z1) {
  const hw = w / 2, hd = d / 2;
  const p = [
    [cx - hw, cy - hd, z0], [cx + hw, cy - hd, z0], [cx + hw, cy + hd, z0], [cx - hw, cy + hd, z0],
    [cx - hw, cy - hd, z1], [cx + hw, cy - hd, z1], [cx + hw, cy + hd, z1], [cx - hw, cy + hd, z1],
  ];
  return {
    v: p,
    t: [
      [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7], [4, 5, 6], [4, 6, 7],
    ],
  };
}
function cutCorners(cut) {
  const a = cut.yaw * Math.PI / 180, co = Math.cos(a), si = Math.sin(a);
  const pts = [];
  for (const [sx2, sy2] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const u = sx2 * cut.w / 2, v = sy2 * cut.h / 2;
    pts.push([cut.cx + co * u - si * v, cut.cy + si * u + co * v]);
  }
  return pts;
}

function sceneExtras(regions, cuts) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const reg of regions) {
    for (const [x, y] of reg.polygon) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  const gx0 = minX - 48, gx1 = maxX + 48, gy0 = minY - 48, gy1 = maxY + 48; // 地面铺大：等轴测画面里不露底
  const items = [];
  items.push({ ...quadMesh([gx0, gy0, -0.03], [gx1, gy0, -0.03], [gx1, gy1, -0.03], [gx0, gy1, -0.03]), color: [0.8, 0.81, 0.83], noFrame: true });
  for (const reg of regions) {
    const poly = reg.polygon;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      items.push({ ...ribbonMesh(a[0], a[1], b[0], b[1], 0.11, 0.02), color: [0.9, 0.55, 0.12] });
    }
  }
  for (const cut of cuts || []) {
    const cs = cutCorners(cut);
    for (let i = 0; i < 4; i++) {
      const a = cs[i], b = cs[(i + 1) % 4];
      items.push({ ...ribbonMesh(a[0], a[1], b[0], b[1], 0.07, 0.03), color: [0.75, 0.16, 0.16] });
    }
  }
  const pillar = [minX - 2.6, (minY + maxY) / 2 - 1];
  items.push({ ...boxMesh(pillar[0], pillar[1], 0.28, 0.28, 0, 1.8), color: [0.88, 0.55, 0.16] });
  // 取景只框「区域 + 参照柱」（地面比这大，铺满画面底部，和 Sculta 那组图的观感一致）
  const frameCorners = [];
  for (const reg of regions) for (const [x, y] of reg.polygon) frameCorners.push([x, y, 0]);
  for (const cut of cuts || []) for (const c2 of cutCorners(cut)) frameCorners.push([c2[0], c2[1], 0]);
  frameCorners.push([pillar[0] - 0.4, pillar[1], 1.8], [pillar[0], pillar[1], 0]);
  return { items, frameCorners };
}

const ROCK_RGB = [0.36, 0.385, 0.415];
const CROWN_RGB = [0.95, 0.62, 0.12];

// ---------- v11 用例表 ----------
const V11_BASE = { regions: [{ polygon: REF, seed: 0 }], height: 12, landform: 'peak', canyonGap: null, rocks: { count: 2, size: 1 } };
const V11_CUTS = [
  { name: '50_剔除_缺口', note: 'depth 7 < 山高 12：保留岩顶，从地面往上挖掉一截', cuts: [{ cx: 3.2, cy: 1.2, yaw: 12, w: 6, h: 5, depth: 7 }] },
  { name: '51_剔除_挖穿', note: 'depth 缺省 = 挖穿：整列挖到顶', cuts: [{ cx: 3.2, cy: 1.2, yaw: 12, w: 6, h: 5, depth: null }] },
  { name: '52_剔除_两个', note: '两个 cut 叠加（一个 depth 7、一个 depth 5，彼此重叠）', cuts: [{ cx: 3.2, cy: 1.2, yaw: 12, w: 6, h: 5, depth: 7 }, { cx: 0.5, cy: -0.5, yaw: -18, w: 5, h: 6, depth: 5 }] },
  { name: '53_剔除_岩石与碎石', note: 'cut 压到岩石 / 碎石（顺带削掉斜峰一角）', cuts: [{ cx: 9.2, cy: 3.4, yaw: 0, w: 4.5, h: 5, depth: 5 }] },
  { name: '54_剔除_对照_无剔除', note: '与 50 同区域同参数，cuts = []（对照）', cuts: [] },
];
const V11_PROXY = [
  { name: '60_碰撞代理_山峰', landform: 'peak', canyonGap: null, rocks: { count: 2, size: 1 }, note: '山峰：6 块 + 岩石 / 碎石，半透明橙色 = 55° 帐篷顶盖' },
  { name: '61_碰撞代理_台地', landform: 'mesa', canyonGap: null, rocks: { count: 1, size: 1 }, note: '台地：台面每一级一块 55° 帐篷' },
  { name: '62_碰撞代理_峡谷', landform: 'canyon', canyonGap: 0.35, rocks: { count: 1, size: 1 }, note: '峡谷：谷壁 + 谷底两侧岩石，谷底中间留可通行带' },
];

// ---------- 主流程 ----------

function runScultaCases(only) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(OBJ_DIR, { recursive: true });
  fs.mkdirSync(SC_DIR, { recursive: true });
  const todo = only ? CASES.filter((c) => c.name === only) : CASES;
  if (!todo.length) {
    console.error('找不到用例：' + only + '\n可选：' + CASES.map((c) => c.name).join('、'));
    process.exit(1);
  }
  let failed = 0;
  const rows = [];
  for (const c of todo) {
    const t0 = performance.now();
    const results = c.regions.map((reg) => generateMountain({
      polygon: reg.polygon, baseZ: 0, height: c.height, landform: c.landform, canyonGap: c.canyonGap,
      rocks: c.rocks, seed: reg.seed,
    }, PARTS));
    const genMs = performance.now() - t0;
    const merged = mergeResults(results);

    const png = path.join(OUT, c.name + '.png');
    const scriptPath = path.join(SC_DIR, c.name + '.sculta');
    const objPath = path.join(OBJ_DIR, c.name + '.obj');
    fs.writeFileSync(scriptPath, buildScript(c, merged), 'utf8');
    writeObj(objPath, merged.mesh);

    let renderMs = null;
    let renderNote = '';
    try {
      const out = execFileSync(SCULTA, ['eval', '--strict', '--json', '--scene', '--render', png, '--size', String(SIZE), '--view', VIEW, scriptPath], {
        encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      });
      let j = null;
      try { j = JSON.parse(out); } catch { /* 非 JSON 也不影响出图判定 */ }
      renderMs = j && typeof j.elapsed_ms === 'number' ? j.elapsed_ms : null;
      if (!fs.existsSync(png) || fs.statSync(png).size < 1000) {
        renderNote = '图没生成';
        failed++;
      }
    } catch (e) {
      renderNote = '渲染失败：' + String((e && (e.stderr || e.message)) || e).slice(0, 300);
      failed++;
    }

    let bboxDiff = null;
    let bboxNote = '';
    try {
      const insp = JSON.parse(execFileSync(SCULTA, ['inspect', objPath, '--json'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
      const bb = [
        insp.features.bbox_min[0], insp.features.bbox_max[0],
        insp.features.bbox_min[1], insp.features.bbox_max[1],
        insp.features.bbox_min[2], insp.features.bbox_max[2],
      ];
      bboxDiff = Math.max(...bb.map((v, idx) => Math.abs(v - merged.aabb[idx])));
      if (!(bboxDiff <= 1e-3)) {
        bboxNote = '包围盒不一致：' + bboxDiff.toExponential(2);
        failed++;
      }
    } catch (e) {
      bboxNote = 'inspect 失败：' + String((e && (e.message || e.stderr)) || e).slice(0, 200);
      failed++;
    }

    const row = {
      name: c.name, blocks: merged.stats.blocks, rocks: merged.stats.rocks, scree: merged.stats.scree,
      verts: merged.stats.verts, tris: merged.stats.tris, genMs, renderMs, top: merged.top,
      problems: merged.problems, bboxDiff, notes: [renderNote, bboxNote].filter(Boolean),
    };
    rows.push(row);
    let v8Note = '';
    if (c.v8) {
      const devs = merged.blocks.map((b, idx) => Math.hypot(b.x - c.v8[idx][0], b.y - c.v8[idx][1]));
      v8Note = ' | v8 偏差 ' + devs.map((d) => d.toFixed(2)).join(' ');
      if (devs.some((d) => d > 0.6)) { v8Note += ' ✗'; failed++; }
    }
    console.log(
      c.name.padEnd(14)
      + ' | 块 ' + String(row.blocks).padStart(2) + ' 岩 ' + String(row.rocks).padStart(2) + ' 碎 ' + String(row.scree).padStart(2)
      + ' | 顶点 ' + String(row.verts).padStart(4) + ' 三角 ' + String(row.tris).padStart(4)
      + ' | 生成 ' + genMs.toFixed(1).padStart(5) + ' ms' + (renderMs == null ? '' : ' 渲染 ' + renderMs.toFixed(0) + ' ms')
      + ' | 顶 ' + row.top.toFixed(3)
      + ' | 包围盒差 ' + (bboxDiff == null ? '—' : bboxDiff.toExponential(1))
      + ' | problems ' + (row.problems.length ? row.problems.join(' ; ') : '无')
      + v8Note
      + (row.notes.length ? ' | ✗ ' + row.notes.join(' ; ') : ''),
    );
  }
  if (!only) {
    const entries = CASES.map((c) => ({ png: path.join(OUT, c.name + '.png'), label: c.name }));
    const missing = entries.filter((e) => !fs.existsSync(e.png));
    if (missing.length) {
      console.error('总览缺图：' + missing.map((e) => e.label).join('、'));
      failed++;
    } else {
      const outPng = path.join(OUT, '00_总览.png');
      const outRel = path.relative(REPO, OUT).split(path.sep).join('/');
      const info = buildMontage(entries, outPng, '山体效果图 v10 · 14 个用例总览', '每格 = mountain-gen.js 对一个区域的一次生成（1400 px 原图在 ' + outRel + '/）· 橙线 = 区域边界 · 橙柱 = 1.8 m 参照');
      console.log('总览 ' + info + ' → ' + path.relative(REPO, outPng));
    }
  }
  const maxGen = Math.max(...rows.map((r) => r.genMs));
  console.log('用例 ' + rows.length + ' 个 · 单区域生成最慢 ' + maxGen.toFixed(1) + ' ms' + (failed ? ' · 失败 ' + failed : ' · 全部通过'));
  return failed;
}

function runV11(only) {
  fs.mkdirSync(OUT, { recursive: true });
  const views = [{ tag: '俯视', view: { dir: [0, 0, 1], up: [0, 1, 0] } }, { tag: '等轴测', view: { dir: [0.62, -1.0, 0.78], up: [0, 0, 1] } }];
  const entries = [];
  let failed = 0;
  const t0 = performance.now();

  for (const c of V11_CUTS) {
    if (only && only !== c.name) continue;
    const inp = { polygon: REF, baseZ: 0, height: V11_BASE.height, landform: V11_BASE.landform, canyonGap: V11_BASE.canyonGap, rocks: V11_BASE.rocks, seed: 0, cuts: c.cuts };
    const res = generateMountain(inp, PARTS);
    const extras = sceneExtras(V11_BASE.regions, c.cuts);
    // 剔除用的对照：cuts = [] 时与无剔除逐位相同
    if (!c.cuts.length) {
      const plain = generateMountain({ ...inp, cuts: undefined }, PARTS);
      if (JSON.stringify(plain.mesh) !== JSON.stringify(res.mesh)) { console.error(c.name + '：cuts=[] 与无 cuts 不一致'); failed++; }
    }
    for (const vw of views) {
      const label = c.name + '_' + vw.tag;
      const png = path.join(OUT, label + '.png');
      const items = [...extras.items, { v: res.mesh.v, t: res.mesh.t, color: ROCK_RGB }];
      const buf = renderSoftware(items, { width: SIZE, height: SIZE, ss: 2, view: vw.view, frameCorners: extras.frameCorners });
      fs.writeFileSync(png, buf);
      entries.push({ png, label, name: c.name, tag: vw.tag });
      console.log(label.padEnd(26), '| 块', res.stats.blocks, '岩', res.stats.rocks, '碎', res.stats.scree, '| 顶点', res.stats.verts, '三角', res.stats.tris, '| top', res.top.toFixed(2), '| cuts', res.stats.cuts, '| problems', res.problems.length ? res.problems.join(' ; ') : '无', '|', (buf.length / 1024).toFixed(0) + ' KB');
    }
  }

  for (const c of V11_PROXY) {
    if (only && only !== c.name) continue;
    const inp = { polygon: REF, baseZ: 0, height: V11_BASE.height, landform: c.landform, canyonGap: c.canyonGap, rocks: c.rocks, seed: 0 };
    const res = generateMountain(inp, PARTS);
    const extras = sceneExtras(V11_BASE.regions, []);
    // 顶盖 = 每个部件代理里除「部件网格」以外的曲面（半透明橙色叠在实心山体上）
    const crowns = [];
    for (const it of [...res.blocks, ...res.rocks]) {
      const part = PARTS[it.id];
      const r = it.rotZ * Math.PI / 180, co = Math.cos(r), si = Math.sin(r);
      const wv = part.v.map((q) => {
        const X = q[0] * it.sx, Y = q[1] * it.sy;
        return [it.x + X * co - Y * si, it.y + X * si + Y * co, q[2] * it.sz];
      });
      const { surfaces } = collisionSurfaces(wv, part.t);
      for (let i = 1; i < surfaces.length; i++) crowns.push(surfaces[i]);
    }
    const png = path.join(OUT, c.name + '.png');
    const items = [...extras.items, { v: res.mesh.v, t: res.mesh.t, color: ROCK_RGB }, ...crowns.map((s) => ({ v: s.v, t: s.t, color: CROWN_RGB, alpha: 0.62 }))];
    const buf = renderSoftware(items, { width: SIZE, height: SIZE, ss: 2, view: { dir: [0.62, -1.0, 0.78], up: [0, 0, 1] }, frameCorners: extras.frameCorners });
    fs.writeFileSync(png, buf);
    entries.push({ png, label: c.name, name: c.name, tag: '等轴测' });
    console.log(c.name.padEnd(26), '| 块', res.stats.blocks, '岩', res.stats.rocks, '碎', res.stats.scree, '| 顶盖', crowns.length, '| collision 三角', res.stats.collisionTris, '|', (buf.length / 1024).toFixed(0) + ' KB');
  }

  if (!only) {
    const all = [];
    for (const c of V11_CUTS) for (const vw of views) all.push({ png: path.join(OUT, c.name + '_' + vw.tag + '.png'), label: c.name + ' · ' + vw.tag });
    for (const c of V11_PROXY) all.push({ png: path.join(OUT, c.name + '.png'), label: c.name });
    const missing = all.filter((e) => !fs.existsSync(e.png));
    if (missing.length) {
      console.error('总览缺图：' + missing.map((e) => e.label).join('、'));
      failed++;
    } else {
      const outPng = path.join(OUT, '00_总览.png');
      const outRel = path.relative(REPO, OUT).split(path.sep).join('/');
      const info = buildMontage(all, outPng, '山体效果图 v12 · 剔除 + 碰撞代理总览', '软件光栅化画的 JS 最终网格（1400 px 原图在 ' + outRel + '/）· 橙线 = 边界 · 红线 = 剔除框 · 半透明橙 = 55° 帐篷顶盖');
      console.log('总览 ' + info + ' → ' + path.relative(REPO, outPng));
    }
  }
  console.log('v12 用例 ' + entries.length + ' 张 · 总耗时 ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s' + (failed ? ' · 失败 ' + failed : ' · 全部通过'));
  return failed;
}

const argv = process.argv.slice(2);
const onlyIdx = argv.indexOf('--only');
const only = onlyIdx >= 0 ? argv[onlyIdx + 1] : null;
const failed = SCULTA_MODE ? runScultaCases(only) : runV11(only);
process.exit(failed ? 1 : 0);

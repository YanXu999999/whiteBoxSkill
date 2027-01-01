// 量尺（PLAN §10.3.2）：吸附候选 / 两点读数 / 连续累计 的纯计算，外加界面接线契约。
// 口径：设计坐标（米、X 前 / Y 右 / Z 上）；2D 一个 xy 位置只给一个 z，取构件顶面。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel } from '../src/shared/model.js';
import {
  collectSnapPoints, pickSnap, measureReadout, formatReadout, chainTotal, measureText, SNAP_LABEL,
} from '../src/shared/measure.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const model = buildModel(doc);

const RENDERER = new URL('../src/renderer/', import.meta.url);
const INDEX_SRC = readFileSync(new URL('index.html', RENDERER), 'utf8');
const RENDERER_MAIN_SRC = readFileSync(new URL('main.js', RENDERER), 'utf8');
const VIEW2D_SRC = readFileSync(new URL('view2d.js', RENDERER), 'utf8');
const VIEW3D_SRC = readFileSync(new URL('view3d.js', RENDERER), 'utf8');
const STYLE_SRC = readFileSync(new URL('style.css', RENDERER), 'utf8');

// ---- 吸附候选 ----

test('吸附候选：每个构件给 4 角 + 4 边中点，高度取顶面', () => {
  const shape = model.shapes[0];
  const points = collectSnapPoints(model);
  assert.ok(points.length > 0, '构件能出候选点');
  const [x0, , z0, x1, , z1] = shape.aabb;
  const corner = points.find((p) => p.x === Math.round(x0 * 1000) / 1000 && p.y === Math.round(shape.aabb[2] * 1000) / 1000);
  assert.ok(corner, '底面左下角在候选里');
  assert.equal(corner.z, Math.round(z1 * 1000) / 1000, 'z 取顶面（aabb[5]）');
  assert.equal(corner.kind, 'corner');
  assert.ok(z1 >= z0);
  const mid = points.find((p) => p.kind === 'edge');
  assert.ok(mid, '有边中点');
  assert.ok(SNAP_LABEL.corner && SNAP_LABEL.edge);
});

test('吸附候选：同一位置不重复，路径点带绝对高度', () => {
  const points = collectSnapPoints({
    shapes: [],
    tools: [
      { id: 'T1', type: 'corridor', path: [[1, 2, 0], [1, 2, 0], [4, 2, 3]], z: 0 },
      { id: 'T2', type: 'door', center: [2, 2], z: 1.2 },
    ],
  });
  assert.equal(points.filter((p) => p.kind === 'path').length, 2, '重复路径点只留一个');
  assert.deepEqual(points.find((p) => p.x === 4 && p.y === 2), { x: 4, y: 2, z: 3, kind: 'path', label: SNAP_LABEL.path });
  assert.equal(points.filter((p) => p.kind === 'center').length, 1, '矩形工具给中心点');
});

test('吸附：最近的点胜出，同距离时角点压过边中点', () => {
  const candidates = [
    { x: 0, y: 0, z: 0, kind: 'edge' },
    { x: 0, y: 0, z: 0, kind: 'corner' },
    { x: 10, y: 0, z: 0, kind: 'corner' },
  ];
  const project = (c) => [c.x * 10, c.y * 10];
  assert.equal(pickSnap(candidates, project, 1, 1, 20).kind, 'corner', '同位置优先角点');
  assert.equal(pickSnap(candidates, project, 98, 0, 20).x, 10, '最近的胜出');
  assert.equal(pickSnap(candidates, project, 500, 500, 20), null, '超出半径返回 null');
  assert.equal(pickSnap([], project, 0, 0, 20), null);
});

test('吸附：投影拿不到点（相机后方）的候选直接跳过', () => {
  const candidates = [{ x: 0, y: 0, z: 0, kind: 'corner' }, { x: 1, y: 0, z: 0, kind: 'corner' }];
  const project = (c) => (c.x === 0 ? null : [0, 0]);
  assert.equal(pickSnap(candidates, project, 0, 0, 20).x, 1);
});

// ---- 两点读数 ----

test('读数：平面 3-4-5，坡度为 0，方位按 +X 为 0', () => {
  const r = measureReadout({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 });
  assert.equal(r.planar, 5);
  assert.equal(r.dist, 5);
  assert.equal(r.dz, 0);
  assert.equal(r.angle, 0);
  assert.ok(Math.abs(r.bearing - 53.1301) < 1e-3, '方位 53.13°');
});

test('读数：高差与坡度（3-4 平面 + 5 高 = 45°）', () => {
  const r = measureReadout({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 5 });
  assert.ok(Math.abs(r.dist - Math.sqrt(50)) < 1e-9);
  assert.ok(Math.abs(r.angle - 45) < 1e-9);
  const down = measureReadout({ x: 0, y: 0, z: 3 }, { x: 0, y: 0, z: 0 });
  assert.equal(down.angle, 90, '纯竖直也算 90°');
  assert.equal(down.planar, 0);
});

test('读数：方位角 0 / 90 / 180 / 270', () => {
  const at = (dx, dy) => measureReadout({ x: 0, y: 0, z: 0 }, { x: dx, y: dy, z: 0 }).bearing;
  assert.equal(at(1, 0), 0);
  assert.equal(at(0, 1), 90);
  assert.equal(at(-1, 0), 180);
  assert.equal(at(0, -1), 270);
});

test('读数文案：主数两位小数，明细带正负号；零高差不显示负零', () => {
  const f = formatReadout(measureReadout({ x: 0, y: 0, z: 0 }, { x: 2.5, y: 0, z: 0 }));
  assert.equal(f.main, '2.50 m');
  assert.match(f.detail, /水平 2\.50 m/);
  assert.match(f.detail, /高差 0\.00 m/);
  assert.doesNotMatch(f.detail, /−0\.00/);
  const up = formatReadout(measureReadout({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0.5 }));
  assert.match(up.detail, /高差 \+0\.50 m/);
  assert.match(up.detail, /坡度 26\.6°/);
});

// ---- 连续量 ----

test('连续量：累计斜距 / 水平距与段数', () => {
  const pts = [{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }];
  const t = chainTotal(pts);
  assert.equal(t.segments, 2);
  assert.equal(t.dist, 7);
  assert.equal(t.planar, 7);
  assert.equal(chainTotal([{ x: 0, y: 0, z: 0 }]).segments, 0);
  assert.equal(chainTotal([]).dist, 0);
});

test('复制文本：每段一行，多段再加一行累计', () => {
  const text = measureText([{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }]);
  assert.match(text, /第 1 段：3\.00 m/);
  assert.match(text, /第 2 段：4\.00 m/);
  assert.match(text, /累计 2 段：7\.00 m/);
  assert.equal(measureText([{ x: 0, y: 0, z: 0 }]), '', '只有一个点不复制');
});

// ---- 界面接线（源码契约） ----

test('界面接线：工具条按钮 / 读数卡 / M 键 / 两视图回调都在', () => {
  assert.match(INDEX_SRC, /id="btnMeasure"/, '视图条有量尺按钮');
  assert.match(INDEX_SRC, /id="measureCard"/, '画布左下角有读数卡');
  assert.match(RENDERER_MAIN_SRC, /onMeasurePoint: \(point\) => measurePoint\(point\)/, '2D / 3D 回调接到宿主');
  assert.match(RENDERER_MAIN_SRC, /key === 'm'/, 'M 键开关量尺');
  assert.match(RENDERER_MAIN_SRC, /if \(state\.measure\.on\) \{\s*if \(state\.measure\.points\.length\) \{ clearMeasure\(\); return; \}/, 'Esc 先清点再退出');
  assert.match(VIEW2D_SRC, /if \(measure && measure\.on\)/, '2D 拦截指针');
  assert.match(VIEW3D_SRC, /if \(measure && measure\.on && event\.button === 0\)/, '3D 拦截指针');
  assert.match(STYLE_SRC, /\.measure-card \{/, '读数卡样式在');
});

test('量尺不碰数据：宿主里没有把量点写进 doc 的路径', () => {
  assert.doesNotMatch(RENDERER_MAIN_SRC, /measure[^;\n]*state\.doc\s*=/, '量尺不改 state.doc');
  const fn = RENDERER_MAIN_SRC.slice(RENDERER_MAIN_SRC.indexOf('function measurePoint('));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.doesNotMatch(body, /snapshot\(|commitEdit|state\.dirty\s*=\s*true/, '量点不进撤销栈、不标脏');
});

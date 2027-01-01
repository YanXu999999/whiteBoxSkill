// 路线旧数据迁移与主进程 CJS 镜像一致性（2026-12-26 网状路线改版）。
// 路径：旧 routes[]（points 折线 / areas 区域序列）→ routeNodes + routeEdges，引导 routeId + at → nodeId，
// emotion[].at → 节点上的 emotion[]；载入时只在内存里转换，不改老文件。
// 数据层纯函数本身由 route-graph.test.mjs / guides.test.mjs 覆盖；这里只锁它们没覆盖的部分：
//   1) src/main/level-migrate.js（CJS，主进程载入用）与 src/shared/route-graph.js + guides.js（ESM）逐值一致；
//   2) 迁移幂等、已是新结构时只清遗留 routes / 解绑旧 routeId + at 引导、不产生 dirty 之类字段；
//   3) project.readLevel 内存转换、文本 / 文件不变；buildModel 带出引导 nodeId 绑定与子节点。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { migrateRoutesToGraph } from '../src/shared/route-graph.js';
import { migrateGuideLinks, guideChildrenOf, guideRouteBindingOf, setGuideRouteNode } from '../src/shared/guides.js';
import { buildModel } from '../src/shared/model.js';

const require = createRequire(import.meta.url);
const mainMigrate = require('../src/main/level-migrate.js');
const project = require('../src/main/project.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, '..', '..', 'tests', 'fixtures');
const legacyPath = path.join(fixturesDir, 'Z01_legacy_minimal.json');
const LEGACY = JSON.parse(readFileSync(legacyPath, 'utf8'));
const FIXTURE = JSON.parse(readFileSync(path.join(fixturesDir, 'L01_Level.json'), 'utf8'));

function clone(value) { return JSON.parse(JSON.stringify(value)); }

test('主进程 CJS 镜像：migrateRoutesToGraph 与 shared 版逐值一致（areas + value 情绪点 + 引导 routeId/at）', () => {
  const doc = clone(LEGACY);
  doc.guides.push(
    { id: 'G2', name: '越界节点', routeId: 'R-main', at: 9, verdict: 'valid' },
    { id: 'G3', name: '找不到路线', routeId: 'R-nope', at: 0, verdict: 'valid' },
    { id: 'G4', name: '没绑路线', verdict: 'valid' },
  );
  const viaShared = clone(doc);
  assert.equal(migrateRoutesToGraph(viaShared), true);
  const viaMain = clone(doc);
  assert.equal(mainMigrate.migrateRoutesToGraph(viaMain), true);
  assert.deepEqual(viaMain, viaShared, '主进程 CJS 与共享 ESM 输出逐值相同');

  // Z01：A1 [0,20,-10,10] → (10,0)；A2 [20,40,-10,10] → (30,0)；at:'A2' → 第 2 个节点，丢弃 value
  assert.equal('routes' in viaMain, false);
  assert.deepEqual(viaMain.routeNodes.map((row) => [row.id, row.kind, row.name, row.pos, row.start, row.end]), [
    ['N1', 'main', '主线：前厅 → 侧廊 1', [10, 0], false, false],
    ['N2', 'main', '主线：前厅 → 侧廊 2', [30, 0], false, false],
  ]);
  assert.deepEqual(viaMain.routeNodes[0].emotion, []);
  assert.deepEqual(viaMain.routeNodes[1].emotion, [{ label: '紧张' }]);
  assert.deepEqual(viaMain.routeEdges, [{ id: 'E1', a: 'N1', b: 'N2', oneWay: false }]);
  assert.deepEqual(viaMain.guides.map((row) => [row.id, row.nodeId || '', 'routeId' in row, 'at' in row, row.verdict]), [
    ['G1', 'N2', false, false, 'valid'],
    ['G2', '', false, false, 'pending'],
    ['G3', '', false, false, 'pending'],
    ['G4', '', false, false, 'pending'], // 没绑定的旧有效引导也退回待检查
  ]);
  assert.equal('dirty' in viaMain, false, '迁移只改数据，不写界面未保存标记');
  assert.equal('unsaved' in viaMain, false);
  // 幂等：第二次不再改动，两边都返回 false
  const before = JSON.stringify(viaMain);
  assert.equal(migrateRoutesToGraph(viaShared), false);
  assert.equal(mainMigrate.migrateRoutesToGraph(viaMain), false);
  assert.equal(JSON.stringify(viaMain), before);
});

test('主进程 CJS 镜像：points 折线 / 坏类型兜底 / 空路线 / 只有 areas 的路线与 shared 版逐值一致', () => {
  const doc = {
    areas: [{ id: 'A1', name: '前厅', aabb: [0, 10, 0, 10, 0, 4] }],
    routes: [
      {
        id: 'R1', kind: 'zigzag', name: ' 主线 ', points: [[1.23456, 2.34567], ['x', 1], [4.56789, 5], null, [6, 7]],
        emotion: [
          { at: 0, label: ' 放松 ' }, { at: 9, label: '越界' }, { at: 1, label: '   ' },
          { at: 1, label: '紧张' }, { at: 'A1', label: '只有 areas 才认区域 id' }, { at: 0, label: '放松' },
        ],
      },
      { id: 'R2', kind: 'special', name: '', points: [[0, 4]], emotion: [{ at: 0, label: '压迫' }] },
      { id: 'R3', kind: 'capillary', name: '支线', points: [], emotion: [] },
      { id: 'R4', kind: 'secondary', name: '侧路', areas: ['A1', 'A-missing', 'A1'], emotion: [{ at: 'A1', label: '好奇' }] },
    ],
    guides: [
      { id: 'G1', routeId: 'R1', at: 1, verdict: 'valid' },
      { id: 'G2', routeId: 'R2', at: 0, verdict: 'pending' },
      { id: 'G3', routeId: 'R4', at: 99, verdict: 'valid' },
    ],
  };
  const viaShared = clone(doc);
  assert.equal(migrateRoutesToGraph(viaShared), true);
  const viaMain = clone(doc);
  assert.equal(mainMigrate.migrateRoutesToGraph(viaMain), true);
  assert.deepEqual(viaMain, viaShared);
  // 坏类型按 main 兜底；points 里的坏点被丢掉；points 路线不认区域 id 情绪点；空路线不产生节点
  assert.equal(viaMain.routeNodes[0].kind, 'main');
  assert.equal(viaMain.routeNodes[0].name, '主线 1');
  assert.deepEqual(viaMain.routeNodes[0].pos, [1.23456, 2.34567]);
  assert.deepEqual(viaMain.routeNodes[0].emotion, [{ label: '放松' }, { label: '放松' }]);
  assert.deepEqual(viaMain.routeNodes[1].emotion, [{ label: '紧张' }]);
  // R4 只有 areas：A1 中心 (5,5)，缺失区域跳过；区域 id 情绪点挂到第一个 A1 节点
  const r4Nodes = viaMain.routeNodes.filter((row) => row.kind === 'secondary');
  assert.equal(r4Nodes.length, 2);
  assert.deepEqual(r4Nodes.map((row) => row.pos), [[5, 5], [5, 5]]);
  assert.deepEqual(r4Nodes[0].emotion, [{ label: '好奇' }]);
  assert.equal(viaMain.routeEdges.length, 3, 'R1 3 个点 → 2 条 + R2 / R3 空 + R4 2 个点 → 1 条');
  // 坏输入一律不改、返回 false
  for (const bad of [null, undefined, [], {}]) {
    assert.equal(migrateRoutesToGraph(bad), false);
    assert.equal(mainMigrate.migrateRoutesToGraph(bad), false);
  }
});

test('主进程 CJS 镜像：migrateLevel 与 shared migrateRoutesToGraph + migrateGuideLinks 逐值一致（引导 links + 水域 pos）', () => {
  const doc = clone(LEGACY);
  doc.waterBodies = [{ id: 'W1', kind: 'river', path: [[0, 9, 0], [8, 9, 2]], width: 4 }];
  doc.guides[0].children = [{ pos: [1, 2, 0], role: 'goal', ref: { type: 'marker', id: 'M2' } }];
  doc.guides[0].links.push(
    { type: 'water', id: 'W1', role: 'distract' },
    { type: 'nope', id: 'M2', role: 'goal' },
    { type: 'marker', id: '', role: 'goal' },
  );
  const viaShared = clone(doc);
  migrateRoutesToGraph(viaShared);
  migrateGuideLinks(viaShared);
  const viaMain = clone(doc);
  assert.equal(mainMigrate.migrateLevel(viaMain), true);
  assert.deepEqual(viaMain, viaShared, '主进程 migrateLevel 与共享两步逐值相同');

  const guide = viaMain.guides[0];
  assert.equal('links' in guide, false, '保存时写新结构（无 links）');
  const children = guideChildrenOf(guide);
  assert.equal(children.length, 3, '已有 M2 子节点与 marker link 重复的不再加；坏 link 丢掉');
  assert.deepEqual(children[0], { pos: [1, 2, 0], role: 'goal', ref: { type: 'marker', id: 'M2' } });
  assert.deepEqual(children[1].ref, { type: 'shape', id: 'S3' });
  assert.equal(children[1].role, 'landmark');
  assert.deepEqual(children[1].pos, [39.5, 0, 1.5], '构件 pos = aabb 中心（含 z）');
  assert.deepEqual(children[2].ref, { type: 'water', id: 'W1' });
  assert.equal(children[2].role, 'distract');
  assert.deepEqual(children[2].pos, [4, 9, 1], '水域 pos = 路径点平均（含水位 z）');
  assert.equal(guide.nodeId, 'N2', '引导 routeId + at 一并迁成 nodeId');
  // 幂等
  const before = JSON.stringify(viaMain);
  assert.equal(migrateRoutesToGraph(viaShared), false);
  assert.equal(migrateGuideLinks(viaShared), false);
  assert.equal(mainMigrate.migrateLevel(viaMain), false);
  assert.equal(JSON.stringify(viaMain), before);
});

test('出现方式候选迁移：首次有触发召唤点才写入初始项；删空后的 [] 不自动补种', () => {
  const doc = clone(LEGACY);
  doc.birdseye.markers.push({
    id: 'M9', kind: 'encounter', tier: 'trigger_summon', pos: [1, 2, 0], summonMethod: '到达此处触发召唤',
  });
  const seeded = clone(doc);
  assert.equal(mainMigrate.migrateLevel(seeded), true);
  assert.deepEqual(seeded.summonMethodOptions, [
    '到达此处触发召唤', '与宝箱交互触发召唤', '启动机关触发召唤', '清除上一批后触发召唤',
  ]);
  assert.equal(mainMigrate.migrateLevel(seeded), false, '幂等');

  const emptied = clone(seeded);
  emptied.summonMethodOptions = [];
  assert.equal(mainMigrate.migrateLevel(emptied), false);
  assert.deepEqual(emptied.summonMethodOptions, [], '显式空清单保留');
});

test('幂等与旧字段清理：已是新结构只清遗留 routes / 解绑 routeId + at 引导，不产生未保存标记', () => {
  const doc = {
    routeNodes: [{ id: 'N1', kind: 'main', name: '主路 1', pos: [0, 0], start: false, end: false, emotion: [] }],
    routeEdges: [],
    routes: [{ id: 'R1', kind: 'main', points: [[0, 0]] }],
    guides: [
      { id: 'G1', verdict: 'valid', routeId: 'R1', at: 0 },
      { id: 'G2', verdict: 'valid', nodeId: 'N1' },
      { id: 'G3', verdict: 'pending', at: 0 },
    ],
  };
  const viaShared = clone(doc);
  assert.equal(migrateRoutesToGraph(viaShared), true);
  const viaMain = clone(doc);
  assert.equal(mainMigrate.migrateRoutesToGraph(viaMain), true);
  assert.deepEqual(viaMain, viaShared);
  assert.equal('routes' in viaMain, false);
  assert.equal('dirty' in viaMain, false, '迁移不算未保存修改');
  assert.deepEqual(viaMain.routeNodes.map((row) => row.id), ['N1'], '已有节点原样保留');
  assert.deepEqual(viaMain.guides.map((row) => [row.id, row.nodeId || '', 'routeId' in row, 'at' in row, row.verdict]), [
    ['G1', '', false, false, 'pending'],
    ['G2', 'N1', false, false, 'valid'],
    ['G3', '', false, false, 'pending'],
  ]);
  const before = JSON.stringify(viaMain);
  assert.equal(migrateRoutesToGraph(viaShared), false);
  assert.equal(mainMigrate.migrateRoutesToGraph(viaMain), false);
  assert.equal(JSON.stringify(viaMain), before);
  // 已经是新结构且没有遗留数据：不算改动
  for (const clean of [{ routeNodes: [], routeEdges: [] }, {}]) {
    assert.equal(migrateRoutesToGraph(clone(clean)), false);
    assert.equal(mainMigrate.migrateRoutesToGraph(clone(clean)), false);
  }
});

test('主进程 readLevel：内存里转换旧数据（路线 + 引导 links），不改老文件（文本 / 文件内容不变）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-route-'));
  try {
    const file = path.join(dir, 'Z01_legacy_minimal.json');
    fs.copyFileSync(legacyPath, file);
    const rawText = fs.readFileSync(file, 'utf8');
    const level = project.readLevel(file);
    assert.equal(level.error, '');
    assert.equal('routes' in level.doc, false, '内存里已迁成网状图');
    assert.deepEqual(level.doc.routeNodes.map((row) => row.pos), [[10, 0], [30, 0]]);
    assert.deepEqual(level.doc.routeEdges.map((row) => [row.id, row.a, row.b]), [['E1', 'N1', 'N2']]);
    assert.equal(level.doc.guides[0].nodeId, 'N2');
    assert.equal('links' in level.doc.guides[0], false);
    assert.equal(guideChildrenOf(level.doc.guides[0]).length, 2);
    assert.equal(level.text, rawText, '原始文本保留');
    assert.equal(fs.readFileSync(file, 'utf8'), rawText, '未保存前不改写老文件');
    assert.match(rawText, /"routes"/);
    assert.match(rawText, /"routeId"/);
    assert.match(rawText, /"links"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildModel 带出引导的路线节点绑定（nodeId）与子节点（links 兼容视图只含引用型）', () => {
  const doc = clone(FIXTURE);
  doc.guides = [{
    id: 'G1', name: '入口', category: 'wayfind', pos: [10, 10, 0],
    nodeId: 'N2', verdict: 'valid',
    children: [
      { pos: [2, 0, 0], role: 'attract', ref: { type: 'marker', id: 'M5' } },
      { pos: [5, 5, 0], role: 'goal', text: '往左走' },
    ],
  }];
  assert.deepEqual(guideRouteBindingOf(doc.guides[0]), { nodeId: 'N2' });
  const m = buildModel(doc).guides[0];
  assert.equal(m.nodeId, 'N2');
  assert.equal(m.children.length, 2);
  assert.equal(m.children[1].text, '往左走');
  assert.equal(m.links.length, 1, '独立节点不进旧 links 兼容视图');
  assert.equal(m.problems.includes('没有子节点'), false);
  // 绑定切换：校验节点存在；清空 = 解除绑定并退回待检查
  assert.equal(setGuideRouteNode(doc, 'G1', 'N2').ok, true);
  assert.equal(setGuideRouteNode(doc, 'G1', 'N-nope').ok, false);
  assert.equal(setGuideRouteNode(doc, 'G9', 'N2').ok, false);
  assert.equal(setGuideRouteNode(doc, 'G1', '').ok, true);
  assert.equal(guideRouteBindingOf(doc.guides[0]), null);
  assert.equal(doc.guides[0].verdict, 'pending');
});

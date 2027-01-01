// 右栏检查器（属性 / 图例 / 构建三页签）与问题条的纯字符串渲染：没有 DOM 也能测。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildModel, MARKER_KINDS } from '../src/shared/model.js';
import { sideHtml, issueBarText, issueListHtml, buildSteps } from '../src/renderer/panels.js';
import { createPolyRoom, createRoom, setToolWallHidden } from '../src/shared/leveltools.js';
import {
  STAGES, STAGE_GROUPS, VIEW_TABS, DEFAULT_STAGE, stageByNo, stageState,
} from '../src/renderer/stages.js';

const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const doc = JSON.parse(readFileSync(new URL('L01_Level.json', FIXTURES), 'utf8'));
const model = buildModel(doc);

const baseCtx = (over = {}) => ({
  model,
  doc,
  selection: null,
  stage: stageByNo(DEFAULT_STAGE),
  validation: { status: 'idle', at: '', message: '' },
  ...over,
});

test('阶段表：15 个阶段编号齐全，默认落在 8', () => {
  assert.equal(STAGES.length, 15);
  assert.deepEqual(STAGES.map((s) => s.no), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15']);
  assert.equal(stageByNo(DEFAULT_STAGE).name, '走动白盒');
  assert.equal(stageByNo('不存在').no, '8');
});

test('五组折叠只是显示层：15 个节点各出现一次，顺序不变', () => {
  const flat = STAGE_GROUPS.flatMap((group) => group.nos);
  assert.deepEqual(flat, STAGES.map((stage) => stage.no));
  assert.equal(new Set(flat).size, 15);
  assert.deepEqual(STAGE_GROUPS.map((group) => group.name), ['准备', '设计', '白盒', '规划', '构建']);
});

test('四个视图页签与阶段解耦：3D / 2D / 计划图 / 文档', () => {
  assert.deepEqual(VIEW_TABS.map((tab) => tab.id), ['3d', '2d', 'figure', 'doc']);
  assert.deepEqual(VIEW_TABS.map((tab) => tab.label), ['3D', '2D', '计划图', '文档']);
});

test('阶段就绪度：有构件算 ready，缺数据算 warn', () => {
  const full = { areas: [1], shapes: [1], markers: [1], flowNodes: 3, routes: 1 };
  assert.equal(stageState(stageByNo('8'), full), 'ready');
  assert.equal(stageState(stageByNo('5'), full), 'ready');
  assert.equal(stageState(stageByNo('10'), { ...full, routes: 0 }), 'warn');
  assert.equal(stageState(stageByNo('8'), { ...full, shapes: [] }), 'empty');
  assert.equal(stageState(stageByNo('1'), null), 'empty');
});

test('阶段就绪度：没打开关卡时全部算未接入，不拿 warn 冒充缺数据', () => {
  const empty = { areas: [], shapes: [], markers: [], flowNodes: 0, routes: 0, hasLevel: false };
  for (const no of ['5', '6', '10', '12', '8', '4']) {
    assert.equal(stageState(stageByNo(no), empty), 'empty', `阶段 ${no}`);
  }
});

test('右栏：没打开关卡时给引导文案', () => {
  const html = sideHtml({ model: null, doc: null, selection: null, stage: stageByNo('8'), validation: { status: 'idle' } });
  assert.match(html, /还没有打开关卡/);
});

test('右栏：自定义房间工具卡（墙高 / 墙厚 / z 三个字段，已去掉长提示）', () => {
  const d = {
    meta: { levelId: 'P09', name: 'polyroom', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
  const res = createPolyRoom(d, [[0, 0], [6, 0], [6, 4], [0, 4]], { area: null, z: 0, wallHeight: 3 });
  assert.equal(res.ok, true, res.reason);
  const m = buildModel(d);
  const shape = m.shapes.find((item) => item.tool === res.tool.id);
  const html = sideHtml({
    ...baseCtx({ model: m, doc: d }),
    selection: { type: 'shape', id: shape.id },
    sideTab: 'props',
  });
  assert.match(html, /工具 · 自定义房间/);
  assert.match(html, /data-action="set-tool-field" data-field="wallHeight"/);
  assert.match(html, /data-action="set-tool-field" data-field="wallThickness"/);
  assert.match(html, /data-action="set-tool-field" data-field="z"/);
  assert.doesNotMatch(html, /门 \/ 窗 \/ 窄檐拖到任意一段墙上/);
  assert.doesNotMatch(html, /data-fold="tool\.hint"/);
});

test('右栏：房间卡带墙体开关（逐面 + 全部隐藏），隐藏的面写「已隐藏」', () => {
  const d = {
    meta: { levelId: 'P10', name: 'room', version: 1 },
    metrics: { capsuleRadius: 42, capsuleHalfHeight: 96 },
    coordinates: { snapCm: 10 },
    areas: [],
    birdseye: { shapes: [], markers: [], tools: [] },
    legend: {},
  };
  const res = createRoom(d, { x0: 0, x1: 6, y0: 0, y1: 5 }, { area: null, z: 0, wallHeight: 3 });
  assert.equal(res.ok, true, res.reason);
  const m = buildModel(d);
  const shape = m.shapes.find((item) => item.tool === res.tool.id && String(item.part || '').startsWith('wall:n:'));
  assert.ok(shape, '北墙物化出构件');
  const render = () => sideHtml({
    ...baseCtx({ model: buildModel(d), doc: d }),
    selection: { type: 'shape', id: shape.id },
    sideTab: 'props',
  });
  let html = render();
  assert.match(html, /data-action="toggle-wall"/);
  assert.match(html, /data-key="n:0"/);
  assert.match(html, /data-key="s:0"/);
  assert.match(html, /全部隐藏/);
  assert.match(html, /墙体/);

  assert.equal(setToolWallHidden(d, res.tool.id, 's:0', true).ok, true);
  html = render();
  assert.match(html, /已隐藏/);
  assert.match(html, /data-key="s:0" data-hide="0"/);
  assert.match(html, /data-key="n:0" data-hide="1"/);
});

test('右栏：未选中时是关卡概览', () => {
  const html = sideHtml(baseCtx());
  assert.match(html, /关卡/);
  assert.match(html, /L01/);
  assert.match(html, /区域 4 · 构件 23 · 标记 7/);
});

test('右栏三页签：图例与构建单独成页，不挤在属性里', () => {
  const props = sideHtml(baseCtx());
  assert.doesNotMatch(props, /图例/);
  assert.doesNotMatch(props, /引擎构建/);
  const legend = sideHtml(baseCtx({ sideTab: 'legend' }));
  assert.match(legend, /图例/);
  assert.match(legend, /敌人六档/);
  assert.match(legend, /收集四档/);
  assert.match(legend, new RegExp('标记（' + MARKER_KINDS.length + ' 种）'));
  assert.match(legend, /批 5：演出 \/ 镜头 \/ 音频/);
  const build = sideHtml(baseCtx({ sideTab: 'build', desktop: true, ue: {} }));
  assert.match(build, /引擎构建（UE）/);
});

test('右栏：选中构件给类型 / 朝向 / 尺寸 / 六值包围盒', () => {
  const html = sideHtml(baseCtx({ selection: { type: 'shape', id: 'S1' } }));
  assert.match(html, /构件 S1/);
  assert.match(html, /set-kind/);
  assert.match(html, /set-rot/);
  assert.match(html, /包围盒（米）/);
  assert.match(html, /删除/);
  assert.match(html, /复制/);
});

test('右栏：选中区域给面积与叙事，不给删除按钮', () => {
  const html = sideHtml(baseCtx({ selection: { type: 'area', id: 'A1' } }));
  assert.match(html, /区域 A1/);
  assert.match(html, /石灯笼还亮着/);
  assert.match(html, /m²/);
  assert.doesNotMatch(html, /data-action="delete"/);
});

test('右栏：选中标记给位置输入与语义字段', () => {
  const html = sideHtml(baseCtx({ selection: { type: 'marker', id: 'M5' } }));
  assert.match(html, /标记 M5/);
  assert.match(html, /位置（米）/);
  assert.match(html, /patrol/);
  assert.match(html, /normal/);
});

test('问题条：计数来自模型，状态文案区分未校验 / 不可用', () => {
  const idle = issueBarText(baseCtx());
  assert.equal(idle.P0, 0);
  assert.equal(idle.summary, '未校验');
  const unavailable = issueBarText(baseCtx({ validation: { status: 'unavailable', message: '没有 python' } }));
  assert.equal(unavailable.summary, '校验不可用');
});

test('问题条：问题列表可点击定位', () => {
  const withIssue = buildModel(doc, [{ level: 'P1', code: 'TEST_CODE', message: '示例问题', ref_id: 'S1' }]);
  const html = issueListHtml({ model: withIssue, validation: { status: 'ok' } });
  assert.match(html, /TEST_CODE/);
  assert.match(html, /data-ref="S1"/);
});

// ---- 引擎构建页签 ----

const entryReady = {
  projectDir: 'D:/P',
  levelId: 'L01',
  levelJson: 'D:/P/BuildWhiteboxTool/L01_Level.json',
  packagePath: 'D:/P/BuildWhiteboxTool/L01_构建包.json',
  engineRoot: 'D:/UE_5.9',
  ready: true,
  items: [
    { id: 'project', label: '工程目录', ok: true, detail: 'D:/P' },
    { id: 'engine', label: 'UnrealEditor-Cmd', ok: false, detail: '缺引擎路径' },
  ],
};

const buildCtx = (over = {}) => baseCtx({ sideTab: 'build', stage: stageByNo('8'), desktop: true, ...over });

test('构建页签：浏览器预览不显示构建面板，只说明桌面版可用', () => {
  const props = sideHtml(baseCtx({ stage: stageByNo('8'), desktop: false }));
  assert.doesNotMatch(props, /引擎构建/);
  const preview = sideHtml(buildCtx({ desktop: false }));
  assert.doesNotMatch(preview, /data-action="ue-build"/);
  assert.match(preview, /桌面版/);
});

test('构建页签：未检查时给提示与「检查」按钮', () => {
  const html = sideHtml(buildCtx({ ue: {} }));
  assert.match(html, /还没检查/);
  assert.match(html, /data-action="ue-check"/);
  assert.match(html, /前置检查清单/);
});

test('构建页签：检查项逐条列出，未就绪时禁用备份/生成', () => {
  const html = sideHtml(buildCtx({ ue: { entry: { ...entryReady, ready: false }, log: [], running: false } }));
  assert.match(html, /工程目录/);
  assert.match(html, /❌/);
  assert.match(html, /data-action="ue-build" disabled/);
});

test('引擎面板：五步 stepper 从状态派生（检查 / 备份 / 生成 / 冒烟 / 几何校验）', () => {
  const idle = buildSteps({ ue: {} });
  assert.deepEqual(idle.map((step) => step.label), ['检查', '备份', '生成', '冒烟', '几何校验']);
  assert.deepEqual(idle.map((step) => step.state), ['todo', 'todo', 'todo', 'todo', 'todo']);
  const failed = buildSteps({ ue: { entry: { ...entryReady, ready: false }, items: entryReady.items } });
  assert.equal(failed[0].state, 'fail');
  const running = buildSteps({ ue: { entry: entryReady, running: true, kind: 'smoke' } });
  assert.equal(running.find((step) => step.key === 'smoke').state, 'active');
  const built = buildSteps({
    ue: {
      entry: entryReady,
      running: false,
      report: {
        build: { generated: 23 },
        smoke: { ok: true, actors: 28, expected: 28 },
        geometry: { ok: true, samples: 120 },
        backups: [{ at: '2026-11-30T01:00:00' }],
      },
    },
  });
  assert.deepEqual(built.map((step) => step.state), ['done', 'done', 'done', 'done', 'done']);
  const smokeBad = buildSteps({
    ue: { entry: entryReady, running: false, report: { build: { generated: 1 }, smoke: { ok: false, issues: [{ level: 'P0' }] } } },
  });
  assert.equal(smokeBad.find((step) => step.key === 'smoke').state, 'fail');
});

test('引擎面板：一键跑完 + 单步按钮 + 「下一步」提示', () => {
  const idle = sideHtml(buildCtx({ ue: {} }));
  assert.match(idle, /data-action="ue-pipeline"/);
  assert.match(idle, /data-action="ue-smoke"/);
  assert.match(idle, /data-action="ue-geometry"/);
  assert.match(idle, /下一步：/);
  const ready = sideHtml(buildCtx({
    ue: { entry: entryReady, running: false, log: [], report: { build: { generated: 23 }, smoke: null, geometry: null } },
  }));
  assert.doesNotMatch(ready, /data-action="ue-smoke" disabled/);
  assert.match(ready, /下一步：白盒已生成/);
  const noBuild = sideHtml(buildCtx({ ue: { entry: entryReady, running: false, log: [], report: null } }));
  assert.match(noBuild, /data-action="ue-smoke" disabled/, '没生成过就不给冒烟');
  const smokeBad = sideHtml(buildCtx({
    ue: {
      entry: entryReady,
      running: false,
      log: [],
      report: { build: { generated: 23 }, smoke: { ok: false, issues: [] }, geometry: null },
    },
  }));
  assert.match(smokeBad, /下一步：冒烟有问题/);
});

test('引擎面板：冒烟 / 几何报告卡逐条列问题', () => {
  const html = sideHtml(buildCtx({
    ue: {
      entry: entryReady,
      running: false,
      log: [],
      report: {
        build: { generated: 23, byKind: {}, source: 'level', levelVersion: 1, durationMs: 1000 },
        smoke: {
          ok: false, actors: 27, expected: 28,
          primitives: { actors: 22, expected: 23 }, placeholders: { actors: 5, expected: 5 },
          toleranceCm: 5, issues: [{ level: 'P1', code: 'SIZE_DRIFT', message: '尺寸偏差 12cm' }],
        },
        geometry: { ok: true, samples: 340, terrainSamples: 12, generatedActors: 28, durationMs: 800, issues: [] },
      },
    },
  }));
  assert.match(html, /冒烟 有问题/);
  assert.match(html, /27\/28/);
  assert.match(html, /SIZE_DRIFT/);
  assert.match(html, /几何校验 通过/);
  assert.match(html, /采样 340 点/);
});

test('引擎面板：几何校验没跑起来时标「未执行」，不冒充通过', () => {
  const html = sideHtml(buildCtx({
    ue: {
      entry: entryReady,
      running: false,
      log: [],
      report: {
        build: { generated: 23, byKind: {}, source: 'level', levelVersion: 1, durationMs: 1 },
        smoke: { ok: true, actors: 28, expected: 28 },
        geometry: {
          ok: true, traceRan: false, samples: 0, terrainSamples: 0, generatedActors: 28,
          note: '射线 API 在 headless 下不可用（line_trace_single 返回 None），几何校验未执行；不当作关卡问题',
          issues: [],
        },
      },
    },
  }));
  assert.match(html, /几何校验 未执行/);
  assert.match(html, /射线 API 在 headless 下不可用/);
  assert.match(html, /下一步：前三步都过了/);
});

test('引擎面板：流水线失败的那一步在 stepper 上标 fail，忙碌文案带步骤名', () => {
  const html = sideHtml(buildCtx({
    ue: {
      entry: entryReady,
      running: false,
      log: [],
      error: '冒烟失败：退出码 1',
      pipeline: { steps: ['backup', 'build', 'smoke', 'geometry'], current: '', done: ['backup', 'build'], failed: 'smoke' },
      report: { build: { generated: 23, byKind: {}, source: 'level', levelVersion: 1, durationMs: 1 } },
    },
  }));
  assert.match(html, /data-state="fail"/);
  assert.match(html, /冒烟失败：退出码 1/);
  const running = sideHtml(buildCtx({
    ue: { entry: entryReady, running: true, kind: 'geometry', log: [], pipeline: { steps: ['backup'], current: 'geometry', done: [], failed: '' } },
  }));
  assert.match(running, /流水线正在跑「几何校验」/);
  assert.match(running, /data-action="ue-cancel"/);
});

test('构建页签：就绪后可点备份/生成，报告显示来源与哈希', () => {
  const html = sideHtml(buildCtx({
    ue: {
      entry: entryReady,
      running: false,
      log: ['[workbench] 完成'],
      report: {
        build: { generated: 23, byKind: { floor: 4, wall: 10 }, source: 'package', levelVersion: 1, packageHash: 'ea29466f04e17f34', durationMs: 4200 },
        smoke: null,
        geometry: null,
      },
    },
  }));
  assert.doesNotMatch(html, /data-action="ue-build" disabled/);
  assert.match(html, /生成 23 个/);
  assert.match(html, /构建包/);
  assert.match(html, /ea29466f04e1/);
  assert.match(html, /\[workbench\] 完成/);
});

test('构建页签：报告里带占位就按类显示', () => {
  const html = sideHtml(buildCtx({
    ue: {
      entry: entryReady,
      running: false,
      log: [],
      report: {
        build: {
          generated: 23,
          byKind: { floor: 4 },
          source: 'package',
          levelVersion: 1,
          packageHash: 'abc',
          durationMs: 1000,
          placeholders: { generated: 3, byClass: { enemy: 2, scene: 1 } },
        },
        smoke: { ok: true },
        geometry: null,
      },
    },
  }));
  assert.match(html, /生成 23 个<\/b> \+ 占位 3 个/);
  assert.match(html, /占位 3 个：敌人 2 · 收集 1/);
});

test('构建页签：运行中显示取消与忙碌提示', () => {
  const html = sideHtml(buildCtx({ ue: { entry: entryReady, running: true, kind: 'build', log: [] } }));
  assert.match(html, /正在生成/);
  assert.match(html, /data-action="ue-cancel"/);
});

// ---- 用户编组（PLAN §10.3.5）----

test('编组卡片：组名可改、成员计数、复制 / 删除 / 解散齐活', () => {
  const shape = doc.birdseye.shapes[0];
  const withGroups = {
    ...doc,
    birdseye: {
      ...doc.birdseye,
      groups: [{ id: 'G1', name: '入口组', members: [{ type: 'shape', id: shape.id }] }],
    },
  };
  const html = sideHtml(baseCtx({
    doc: withGroups,
    selection: { type: 'ugroup', id: 'G1' },
    selected: [{ type: 'shape', id: shape.id }],
  }));
  assert.match(html, /编组/);
  assert.match(html, /data-action="ugroup-name"/);
  assert.match(html, /value="入口组"/);
  assert.match(html, /data-action="ugroup-dissolve"/);
  assert.match(html, /data-action="duplicate"/);
  assert.match(html, /不进构建包、不进 UE/);
});

test('多选卡片：「成组」可点（不再是下一版占位）', () => {
  const html = sideHtml(baseCtx({
    selected: [{ type: 'shape', id: doc.birdseye.shapes[0].id }, { type: 'shape', id: doc.birdseye.shapes[1].id }],
  }));
  assert.match(html, /data-action="batch-group"/);
  assert.doesNotMatch(html, /data-action="batch-group"[^>]*disabled/);
  assert.doesNotMatch(html, /下一版/);
});

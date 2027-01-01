// design.md 的 §5.1 / §5.2 / §5.3 场景表：流程图左栏「流程过程节点」的取数与反写。
// 口径：**只认「模板」表**，`**示例**` 是参考样例、不列进下拉也不反写；模板是空的时候下拉显示「空」不可选。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SCENE_SECTIONS, parseScenes, findScene, appendSceneRow, nodeMetaLine, nodeCaptionHtml,
  componentName, componentHeightLine,
} from '../src/shared/flow-scenes.js';

const DOC = `# L01 设计

## 5. 场景内容

### 5.1 核心场景

**模板**

| 场景 | 玩法功能 | 时长（s） | 强度 | 对应区域 | 入口 → 出口 |
|---|---|---|---|---|---|
| A1 入口庭院 | 教学：移动、跳跃、门洞 | 125 | 1–2 | A1 | 出生点 → 门洞 S6 |
| A2 断墙战场 | 战斗：低掩体推进 | 180 | 5 | A2 | 门洞 S6 → 坡道 S16 |

**命名**：按硬规则取现实空间名，不用玩法词。

**示例**

| 场景 | 玩法功能 | 时长（s） | 强度 | 对应区域 | 入口 → 出口 |
|---|---|---|---|---|---|
| X1 示例庭院 | 示例不是真数据 | 999 | 5 | A9 | 示例入口 → 示例出口 |

### 5.2 链接场景

**模板**

| 从 → 到 | 形式 | 方向 | 锁钥 | 体验作用 | 耗时（s） | 对应数据 |
|---|---|---|---|---|---|---|
| A1 → A2 | 门洞 S6（4 m 宽） | 双向 | 无 | 过渡 + 预告 | 20 | \`topology.links\` L1 |

**示例**

| 从 → 到 | 形式 | 方向 | 锁钥 | 体验作用 | 耗时（s） | 对应数据 |
|---|---|---|---|---|---|---|
| X1 → X2 | 示例链接不算 | 双向 | 无 | 示例 | 999 | — |

### 5.3 拓展场景

**模板**

| 场景 | 类型 | 发现方式 | 进入门槛 | 奖励 | 是否主线 | 对应数据 |
|---|---|---|---|---|---|---|
| | | | | | | |

**示例**

| 场景 | 类型 | 发现方式 | 进入门槛 | 奖励 | 是否主线 | 对应数据 |
|---|---|---|---|---|---|---|
| 无（本关不设独立拓展） | — | — | — | — | — | 示例里说不设拓展 |

### 5.4 地标

| 名称 | 位置 | 可达 | 作用 | 可见距离 | 对应数据 |
|---|---|---|---|---|---|
| 石灯笼 | A1（22, 0, 1） | 可达 | 视线锚点 | ≤30 m | M4 |
`;

test('三节都认出来：只取「模板」表，示例表里的名字不进清单', () => {
  const parsed = parseScenes(DOC);
  assert.equal(parsed.error, '');
  for (const def of SCENE_SECTIONS) {
    assert.equal(parsed.sections[def.id].found, true, `${def.num} 找到了`);
  }
  assert.deepEqual(parsed.entries.map((entry) => entry.name), ['A1 入口庭院', 'A2 断墙战场', 'A1 → A2']);
  assert.ok(!parsed.entries.some((entry) => entry.name.startsWith('X1')), '示例不入清单');
  assert.equal(parsed.sections.core.table.header[0], '场景');
  assert.equal(parsed.sections.core.entries[0].seconds, 125);
  assert.equal(parsed.sections.core.entries[0].intensity, 0, '强度 1–2 是区间，不猜数');
  assert.equal(parsed.sections.core.entries[0].intensityText, '1–2');
  assert.equal(parsed.sections.core.entries[0].areaId, 'A1');
  assert.equal(parsed.sections.link.table.header[0], '从 → 到');
  assert.equal(parsed.sections.link.entries[0].seconds, 20, '5.2 用「耗时（s）」列');
  assert.equal(parsed.sections.link.entries[0].areaId, '');
});

test('模板是空的时候这一节为空：不拿示例的「无（本关不设独立拓展）」凑数', () => {
  const parsed = parseScenes(DOC);
  const extra = parsed.sections.extra;
  assert.equal(extra.found, true);
  assert.ok(extra.table, '空模板表也要认出来（新行要写进去）');
  assert.deepEqual(extra.entries, []);
  assert.equal(extra.empty, true);
});

test('5.4 地标表不会串进 5.3（下一节同级标题就收）', () => {
  const parsed = parseScenes(DOC);
  assert.equal(parsed.sections.extra.table.header[0], '场景');
  assert.equal(parsed.entries.length, 3);
});

test('新行写进「模板」表尾、示例表不动：只填第一列、其余留空', () => {
  const core = appendSceneRow(DOC, 'core', 'A3 高台通路');
  assert.equal(core.ok, true);
  assert.equal(core.section.num, '5.1');
  const lines = core.text.split('\n');
  assert.equal(lines[core.line], '| A3 高台通路 |  |  |  |  |  |');
  // 位置在示例表之前（模板表里），示例的 X1 行没被挤动
  const addedAt = core.line;
  const exampleAt = lines.findIndex((line) => line.startsWith('| X1 示例庭院'));
  assert.ok(addedAt < exampleAt, '新行落在模板表里，不在示例表里');
  assert.equal(parseScenes(core.text).sections.core.entries.length, 3);

  const link = appendSceneRow(DOC, 'link', 'A2 → A3');
  assert.equal(link.ok, true);
  assert.equal(link.text.split('\n')[link.line], '| A2 → A3 |  |  |  |  |  |  |');
});

test('模板表只有空行时（新工程）替换空行，不留一行空白；示例的「无」还留着', () => {
  const added = appendSceneRow(DOC, 'extra', 'A2 侧翼清剿');
  assert.equal(added.ok, true);
  assert.equal(added.replacedEmpty, true);
  assert.equal(added.text.split('\n')[added.line], '| A2 侧翼清剿 |  |  |  |  |  |  |');
  assert.match(added.text, /\| 无（本关不设独立拓展） \|/, '示例行原样保留');
  assert.deepEqual(parseScenes(added.text).sections.extra.entries.map((entry) => entry.name), ['A2 侧翼清剿']);
});

test('只有示例、没有模板表：这一节按空处理，也不往示例里写', () => {
  const onlyExample = `### 5.1 核心场景

**示例**

| 场景 | 玩法功能 | 时长（s） | 强度 | 对应区域 | 入口 → 出口 |
|---|---|---|---|---|---|
| X1 示例庭院 | 示例 | 999 | 5 | A9 | — |
`;
  const parsed = parseScenes(onlyExample);
  assert.deepEqual(parsed.sections.core.entries, []);
  assert.equal(parsed.sections.core.table, null);
  assert.match(parsed.sections.core.error, /没有模板表/);
  const added = appendSceneRow(onlyExample, 'core', 'A1 新庭院');
  assert.equal(added.ok, false);
  assert.match(added.error, /模板表/);
});

test('没有 模板 / 示例 标签的单独一张表按模板算（老文档）', () => {
  const plain = `### 5.2 链接场景

| 从 → 到 | 耗时（s） |
|---|---|
| A1 → A2 | 20 |
`;
  const parsed = parseScenes(plain);
  assert.equal(parsed.sections.link.entries.length, 1);
  assert.equal(parseScenes(plain).sections.link.entries[0].seconds, 20);
});

test('重名不重复写；没有这一节时给明确错误', () => {
  const dup = appendSceneRow(DOC, 'core', 'A1 入口庭院');
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'duplicate');
  assert.match(dup.error, /已经有/);

  const missing = appendSceneRow('# 空文档\n', 'core', 'A1');
  assert.equal(missing.ok, false);
  assert.match(missing.error, /§5\.1 核心场景/);
});

test('场景名精确匹配（trim 掉两边空格）；找不到返回 null', () => {
  const parsed = parseScenes(DOC);
  assert.equal(findScene(parsed, ' A1 → A2 ').id, 'link');
  assert.equal(findScene(parsed, 'A1 入口庭院').seconds, 125);
  assert.equal(findScene(parsed, 'A9 不存在'), null);
  assert.equal(findScene(parsed, ''), null);
});

test('节点第二行：时长 / 强度 / 区域按有就写；区域只有单个 id 才写', () => {
  const parsed = parseScenes(DOC);
  assert.equal(nodeMetaLine(findScene(parsed, 'A1 入口庭院')), '125s · 强度1–2 · A1');
  assert.equal(nodeMetaLine(findScene(parsed, 'A2 断墙战场')), '180s · 强度5 · A2');
  assert.equal(nodeMetaLine(findScene(parsed, 'A1 → A2')), '20s');
  assert.equal(nodeMetaLine({ name: 'X', seconds: 0, intensityText: '', areaId: '' }), '');
});

test('节点标签：一行名字 + 灰字第二行；名字里的尖括号转义', () => {
  assert.equal(nodeCaptionHtml('关卡开始'), '关卡开始');
  const html = nodeCaptionHtml('A1 入口庭院', '125s · 强度1–2 · A1');
  assert.match(html, /^A1 入口庭院<br><font style='font-size:11px;color:#9aa4b2'>125s · 强度1–2 · A1<\/font>$/);
  assert.equal(nodeCaptionHtml('<A&B>', ''), '&lt;A&amp;B&gt;');
});

test('快捷卡片的高度：填了才追加 `高30m`；区间写 `高0~8m`', () => {
  const parsed = parseScenes(DOC);
  const scene = findScene(parsed, 'A2 断墙战场');
  assert.equal(nodeMetaLine(scene, 30), '180s · 强度5 · A2 · 高30m');
  assert.equal(nodeMetaLine(scene, 10.5), '180s · 强度5 · A2 · 高10.5m');
  assert.equal(nodeMetaLine(scene, { min: 0, max: 8 }), '180s · 强度5 · A2 · 高0~8m');
  assert.equal(nodeMetaLine(scene, { min: 3, max: 3 }), '180s · 强度5 · A2 · 高3m');
  assert.equal(nodeMetaLine(scene, { min: 0, max: 8.5 }), '180s · 强度5 · A2 · 高0~8.5m');
  assert.equal(nodeMetaLine(scene, 0), '180s · 强度5 · A2');
  assert.equal(nodeMetaLine(scene, ''), '180s · 强度5 · A2');
  assert.equal(nodeMetaLine(null, 30), '高30m', '始末节点只带高度');
  assert.equal(nodeMetaLine(null, { min: 0, max: 8 }), '高0~8m');
  assert.equal(nodeMetaLine(null, ''), '');
});

test('概念图组件：`<节点名> A<编号>`，高度写 `高0米` / `高10米`', () => {
  assert.equal(componentName('东侧城墙', 1), '东侧城墙 A1');
  assert.equal(componentName('东侧城墙', 2), '东侧城墙 A2');
  assert.equal(componentName(' 东侧城墙 ', 0), '东侧城墙 A1', '编号最小 1');
  assert.equal(componentName('', 3), 'A3');
  assert.equal(componentHeightLine(0), '高0米', '默认取区间下限，0 也要显示');
  assert.equal(componentHeightLine(10), '高10米');
  assert.equal(componentHeightLine(10.5), '高10.5米');
  assert.equal(componentHeightLine(''), '');
  assert.equal(componentHeightLine('abc'), '');
});


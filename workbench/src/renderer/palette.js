// 命令面板（Ctrl+K）的数据层：把「搜索 + 跳转 + 命令」拼成一份纯数据。
// 界面只负责显示与转发交互；业务（保存 / 校验 / 构建 / 打开）仍在 main.js 的 Service 调用里。
import { STAGES, visibleWorkspaceTabs, VIEW_TABS } from './stages.js';

const VIEW_RUN = {
  '3d': 'view-3d',
  '2d': 'view-2d',
  figure: 'view-figure',
  doc: 'view-doc',
};

/** 固定命令：空查询时先给这些，按「搜索 / 跳页签 / 触发校验保存」。
 *  构建页签已从界面移除（2026-12 布局调整），这里不再列构建入口。 */
export const PALETTE_COMMANDS = [
  { id: 'cmd-open-project', run: 'open-project', label: '打开工程…', hint: '选 UE / Unity 工程目录' },
  { id: 'cmd-open-file', run: 'open-file', label: '打开关卡 JSON…', hint: '直接选一份 *_Level.json' },
  { id: 'cmd-validate', run: 'validate', label: '校验', hint: '跑 Python 校验器，问题进底栏' },
  { id: 'cmd-engine', run: 'engine', label: '引擎构建…', hint: '检查 / 备份 / 生成 / 冒烟 / 几何校验（PLAN §10.3.1）' },
  { id: 'cmd-rebuild-geometry', run: 'rebuild-geometry', label: '重建全部工具几何', hint: '按工具参数重算构件（几何口径更新后用）' },
  { id: 'cmd-color-settings', run: 'color-settings', label: '颜色配置…', hint: '2D / 3D 各元素颜色与透明度（写进当前关卡）' },
  { id: 'cmd-sunlight-settings', run: 'sunlight-settings', label: '自然光…', hint: '整关 sunlight：uniform / natural、白天 / 夜晚 / 本关覆盖（只改当前关卡，不写工程级参数）' },
  { id: 'cmd-creation-defaults', run: 'creation-defaults', label: '构件默认参数…', hint: '新建构件 / 放置工具的默认长宽高与角度（只影响下一次）' },
  { id: 'cmd-font-settings', run: 'font-settings', label: '界面字号…', hint: '把工作台的字号整体放大 / 缩小（六档同比例，只改本机显示）' },
  { id: 'cmd-theme-dark', run: 'theme-dark', label: '外观：深色模式', hint: '深色界面（只改外观，不动关卡数据）' },
  { id: 'cmd-theme-light', run: 'theme-light', label: '外观：浅色模式', hint: '浅色界面（只改外观，不动关卡数据）' },
  { id: 'cmd-save', run: 'save', label: '保存', hint: 'Ctrl+S · 版本 + sha256 乐观锁' },
  { id: 'cmd-help', run: 'help', label: '快捷键与帮助', hint: '鼠标 / 键盘 / 编辑规则' },
];

const VIEW_LABEL = {
  '3d': '视图：3D 画布',
  '2d': '视图：2D 画布',
  figure: '页签：流程图',
  doc: '页签：内容设计',
};

const VIEW_COMMAND_HINT = {
  '3d': '白盒里的 3D 透视视图',
  '2d': '白盒里的示意 / 平面 / 问题圈',
  figure: '整幅看流程图',
  doc: '左目录 + 文档正文',
};

function refItems(model) {
  if (!model) return [];
  const out = [];
  for (const area of model.areas || []) {
    out.push({
      id: `ref.area.${area.id}`,
      kind: 'ref',
      refType: 'area',
      value: area.id,
      label: `区域 ${area.id}`,
      hint: area.name || '',
      keywords: `${area.id} ${area.name || ''} ${area.kind || ''}`,
    });
  }
  for (const shape of model.shapes || []) {
    out.push({
      id: `ref.shape.${shape.id}`,
      kind: 'ref',
      refType: 'shape',
      value: shape.id,
      label: `构件 ${shape.id}`,
      hint: `${shape.kind}${shape.areaId ? ` · ${shape.areaId}` : ''}`,
      keywords: `${shape.id} ${shape.kind} ${shape.areaId || ''}`,
    });
  }
  for (const marker of model.markers || []) {
    out.push({
      id: `ref.marker.${marker.id}`,
      kind: 'ref',
      refType: 'marker',
      value: marker.id,
      label: `标记 ${marker.id}`,
      hint: `${marker.kind}${marker.areaId ? ` · ${marker.areaId}` : ''}`,
      keywords: `${marker.id} ${marker.kind} ${marker.areaId || ''} ${marker.ref || ''}`,
    });
  }
  return out;
}

/** 全部可选项：命令 + 视图 + 阶段 + 区域/构件/标记。 */
export function paletteItems(ctx = {}) {
  const items = PALETTE_COMMANDS.map((command) => ({
    ...command,
    kind: 'command',
    keywords: command.label,
  }));
  for (const tab of VIEW_TABS) {
    items.push({
      id: `view.${tab.id}`,
      kind: 'command',
      run: VIEW_RUN[tab.id],
      label: VIEW_LABEL[tab.id] || `视图：${tab.label}`,
      hint: VIEW_COMMAND_HINT[tab.id] || '',
      keywords: `${tab.label} 视图 ${tab.id}`,
    });
  }
  // 阶段项只列界面上有的页签：其余阶段已经不在界面里，列出来也点不出东西。
  // 阶段 5 可选：关掉概括鸟瞰图的关卡不列它（顶栏本来也不显示）。
  for (const tab of visibleWorkspaceTabs(ctx.doc)) {
    const stage = STAGES.find((s) => s.no === tab.no);
    if (!stage) continue;
    items.push({
      id: `stage.${stage.no}`,
      kind: 'stage',
      value: stage.no,
      label: `阶段 ${stage.no} · ${tab.label}`,
      hint: `顶栏页签 · 准出：${stage.gate}`,
      keywords: `${stage.no} ${stage.name} ${tab.label} ${tab.id}`,
    });
  }
  return items.concat(refItems(ctx.model));
}

function scoreOf(item, query) {
  const label = String(item.label || '').toLowerCase();
  const hint = String(item.hint || '').toLowerCase();
  const keywords = String(item.keywords || '').toLowerCase();
  if (label.startsWith(query)) return 0;
  if (label.includes(query)) return 1;
  if (keywords.includes(query)) return 2;
  if (hint.includes(query)) return 3;
  return -1;
}

/**
 * 过滤：空查询只给命令与视图（不拿一长串区域刷屏），有查询时命令 / 阶段 / 区域按相关度排。
 * 返回新数组，不改原列表。
 */
export function filterPalette(items, query, limit = 60) {
  const list = Array.isArray(items) ? items : [];
  const q = String(query == null ? '' : query).trim().toLowerCase();
  if (!q) {
    return list.filter((item) => item.kind === 'command' || item.kind === 'stage').slice(0, limit);
  }
  const scored = [];
  for (let i = 0; i < list.length; i += 1) {
    const score = scoreOf(list[i], q);
    if (score >= 0) scored.push({ score, index: i, item: list[i] });
  }
  scored.sort((a, b) => (a.score - b.score) || (a.index - b.index));
  return scored.slice(0, limit).map((entry) => entry.item);
}

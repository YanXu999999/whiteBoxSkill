// 白盒画布右下角的只读操作说明：常态操作 / 选中快捷键 / 当前模式提示。
// 这里只拼说明文字，不绑定任何操作；快捷键的生效逻辑仍在 main.js 的键盘处理里。
//
// 以后新增、改名、删除快捷键，或改变适用对象 / 生效条件时，必须同步：
//   1) 这里对应上下文会显示的文字；
//   2) main.js 里真正执行快捷键的分支；
//   3) 顶栏「?」帮助和 shortcut-hints.test.mjs 的覆盖检查。

const NORMAL_2D = [
  {
    title: '选择',
    items: [
      { keys: '左键点选', text: '选中对象' },
      { keys: '左键空白拖', text: '框选' },
      { keys: 'Shift+左键点', text: '加选 / 减选' },
    ],
  },
  {
    title: '编辑',
    items: [
      { keys: '左键拖构件', text: '移动' },
      { keys: '拖角 / 边', text: '缩放' },
      { keys: '拖旋转区', text: '旋转（按住 Shift 吸附 15°）' },
      { keys: '拖坐标轴', text: '只沿该轴移动' },
      { keys: '双击用户编组', text: '进入组内单件' },
    ],
  },
  {
    title: '视图',
    items: [
      { keys: '右键 / 中键拖', text: '平移' },
      { keys: 'Shift+左键拖', text: '平移' },
      { keys: '滚轮', text: '缩放' },
    ],
  },
];

const NORMAL_3D = [
  {
    title: '选择',
    items: [
      { keys: '左键点选', text: '选中对象' },
      { keys: 'Shift+左键点', text: '加选 / 减选' },
    ],
  },
  {
    title: '编辑',
    items: [
      { keys: '左键拖构件', text: '移动' },
      { keys: 'Shift+左键拖构件', text: '改高度' },
      { keys: 'W / E / R', text: '切换 移动 / 旋转 / 缩放' },
      { keys: '拖箭头 / 平面', text: '移动（移动模式）' },
      { keys: '拖旋转圈', text: '绕该轴旋转（旋转模式）' },
      { keys: '拖两侧方块', text: '单侧缩放，对面固定（缩放模式）' },
      { keys: '拖中心方块', text: '等比缩放（缩放模式）' },
      { keys: '按住 X 拖动', text: '临时反转吸附' },
    ],
  },
  {
    title: '视图',
    items: [
      { keys: '左键拖空白', text: '平移' },
      { keys: '右键拖', text: '转视角' },
      { keys: '滚轮', text: '缩放' },
      { keys: '按住右键 + WASD', text: '水平移动镜头' },
      { keys: '按住右键 + Q / E', text: '上下移动镜头' },
      { keys: '按住右键滚轮', text: '调整移动速度' },
    ],
  },
];

/** 常态操作：2D / 3D 各写各的真实手势，不共用一句话。 */
export function normalOperationGroups(view) {
  const groups = view === '3d' ? NORMAL_3D : NORMAL_2D;
  return groups.map((group) => ({
    title: group.title,
    items: group.items.map((item) => ({ keys: item.keys, text: item.text })),
  }));
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = `${item.keys}\u0000${item.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function selectionModel(ctx) {
  const multi = Boolean(ctx.multi);
  const all = [];
  const focused = [];

  if (ctx.canDuplicate) {
    all.push({ keys: 'Ctrl+D', text: multi ? '复制选中的全部' : '复制' });
  }
  if (ctx.canDelete) {
    all.push({ keys: 'Delete / Backspace', text: multi ? '删除选中的全部' : '删除' });
  }
  if (ctx.skeleton && ctx.canCopy) {
    all.push({ keys: 'Ctrl+C', text: multi ? '复制选中的全部' : '复制' });
  }
  if (ctx.skeleton && ctx.canCopy) {
    all.push({ keys: 'Ctrl+X', text: multi ? '剪切选中的全部' : '剪切' });
  }
  all.push({ keys: 'Esc', text: ctx.escapeLabel || (multi ? '取消全选' : '取消选中') });

  if (ctx.canFocus) {
    focused.push({ keys: 'F', text: multi ? '聚焦最后点选的一件' : '聚焦选中' });
  }

  const wall = ctx.wallQuick;
  if (wall && wall.hideable) {
    focused.push({ keys: 'H', text: wall.hidden ? '显示这一段墙' : '隐藏这一段墙' });
  }
  if (wall && wall.railable) {
    focused.push({ keys: 'G', text: wall.railed ? '恢复为墙' : '替换为栏杆' });
  }
  if (ctx.canEnterGroup) {
    focused.push({ keys: 'Tab', text: '进入组内单件' });
  }
  if (ctx.selectionType === 'route-node') {
    focused.push({ keys: 'R', text: '从选中节点拉线' });
  }
  if (ctx.selectionType === 'goal-mid') {
    focused.push({ keys: 'R', text: '选引导项：挂到这条中期目标' });
  }
  if (ctx.selectionType === 'route-edge') {
    focused.push({ keys: 'T', text: '切换单向 / 双向' });
    focused.push({ keys: 'Shift+T', text: '反转方向' });
  }
  if (ctx.canSummonAssign) {
    focused.push({ keys: 'R', text: '再点六芒星触发召唤点：快捷归属' });
  }

  const groups = [];
  if (ctx.view === '3d') {
    groups.push({
      title: '3D 变换模式',
      items: [
        { keys: ctx.canSummonAssign || ctx.selectionType === 'goal-mid' ? 'W / E' : 'W / E / R',
          text: ctx.canSummonAssign
            ? '切换 移动 / 旋转（选中六档怪物时 R 用于快捷归属）'
            : ctx.selectionType === 'goal-mid'
              ? '切换 移动 / 旋转（选中中期目标时 R 用于关联引导项）'
              : '切换 移动 / 旋转 / 缩放' },
        { keys: '按住 X 拖动', text: '临时反转吸附' },
      ],
    });
  }
  if (multi) {
    if (all.length) groups.push({ title: '对选中的全部', items: dedupe(all) });
    if (focused.length) groups.push({ title: '只对最后点选的一件', items: dedupe(focused) });
  } else {
    const items = dedupe([...focused, ...all]);
    if (items.length) groups.push({ title: '', items });
  }
  if (ctx.skeleton && ctx.canPaste) {
    groups.push({ title: '关卡骨架剪贴板', items: [{ keys: 'Ctrl+V', text: '粘贴' }] });
  }
  return groups.filter((group) => group.items.length);
}

/**
 * 给右下角说明算出“现在该写什么”。
 * ctx = {
 *   view: '2d' | '3d',
 *   modeText?: string,                 // 有值时最高优先：量尺 / 放置 / 连线 / 选点等当前模式
 *   selectionType?: string,            // 有 selectionType 才算有选中
 *   multi?: boolean, selectedCount?: number, skeleton?: boolean,
 *   canFocus?, canDuplicate?, canDelete?, canCopy?, canPaste?, canEnterGroup?,
 *   wallQuick?: { hideable, railable, hidden, railed } | null,
 *   escapeLabel?: string
 * }
 */
export function shortcutHintModel(ctx = {}) {
  const view = ctx.view === '3d' ? '3d' : '2d';
  if (ctx.modeText) {
    return { kind: 'mode', title: '当前操作', text: String(ctx.modeText) };
  }

  if (!ctx.selectionType) {
    const groups = normalOperationGroups(view);
    if (ctx.canPaste) {
      groups.push({ title: '关卡骨架剪贴板', items: [{ keys: 'Ctrl+V', text: '粘贴' }] });
    }
    return {
      kind: 'normal',
      title: `${ctx.skeleton ? '关卡骨架 · ' : ''}${view === '3d' ? '3D' : '2D'} 常用操作`,
      groups,
    };
  }

  const count = Number.isFinite(Number(ctx.selectedCount)) ? Math.max(1, Number(ctx.selectedCount)) : 1;
  const groups = selectionModel(ctx);
  return {
    kind: 'selection',
    title: ctx.multi ? `快捷键 · 已选 ${count} 件` : '快捷键',
    groups,
  };
}

function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function itemHtml(item) {
  return `<span class="sh-item"><b class="sh-key">${esc(item.keys)}</b><span class="sh-text">${esc(item.text)}</span></span>`;
}

/** 把模型拼成只读文字；这里不产生 button / 可点击控件。 */
export function shortcutHintsHtml(model) {
  if (!model) return '';
  const head = `<div class="sh-head">${esc(model.title)}</div>`;
  if (model.kind === 'mode') {
    return `${head}<div class="sh-mode">${esc(model.text)}</div>`;
  }
  const groups = (model.groups || []).map((group) => {
    const title = group.title ? `<div class="sh-group-title">${esc(group.title)}</div>` : '';
    const items = (group.items || []).map(itemHtml).join('');
    return `<div class="sh-group">${title}<div class="sh-items">${items}</div></div>`;
  }).join('');
  return `${head}<div class="sh-groups">${groups}</div>`;
}

// 本表供覆盖检查使用：白盒里“只在有选中时才生效”的单键 / 组合键。
// 新增快捷键时先把键补进来，再让上面的上下文模型真的显示它；漏改测试会红。
export const HINTED_SELECTION_KEYS = Object.freeze([
  'F', 'Ctrl+D', 'Delete / Backspace', 'Esc', 'H', 'G', 'Tab', 'R', 'T', 'Shift+T', 'Ctrl+C', 'Ctrl+X', 'Ctrl+V',
  'W / E / R', '按住 X 拖动',
]);

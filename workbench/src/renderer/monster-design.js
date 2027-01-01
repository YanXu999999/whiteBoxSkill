// 怪物设计页面 + 投放点关联设计的两级选择面板 + 未关联标红 / 只读字段：只拼 HTML，事件由 main.js 统一委托。
// 数据规则全部来自 shared/monster-rules.js（不在这里重写校验）。
import {
  MONSTER_TIERS, MONSTER_TIER_LABELS, ATTACK_TYPE_OPTIONS, ATTACK_TYPE_LABELS,
  ACTIVE_PASSIVE_OPTIONS, ACTIVE_PASSIVE_LABELS, BODY_SIZE_OPTIONS, BODY_SIZES, DEFAULT_BODY_SIZE,
  MOVE_MODE_OPTIONS, MOVE_MODE_LABELS, DUTY_OPTIONS, DUTY_LABELS, ABILITY_LOCK_DUTY,
  designFieldsOf, findMonsterDesign, isMonsterMarker, isTriggerSummon,
  monsterDesignsOf, isLinkedMarker, activePassiveLabel, bodySizeNameOf,
} from '../shared/monster-rules.js';
import { contentSummary } from '../shared/content-summary.js';
import { ENEMY_TIER_COLOR } from '../shared/model.js';

export const MONSTER_IMAGE_DIR = 'design/monsterImage';
export const MONSTER_IMAGE_PLACEHOLDER = '未设置效果图';
export const MONSTER_UNLINKED_LABEL = '未关联';

export function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 六档类型色（行左侧色带）。 */
export function tierColorOf(tier) {
  return ENEMY_TIER_COLOR[tier] || ENEMY_TIER_COLOR.normal;
}

/** 引用某个设计名的六档投放点（统计「已用在 N 个点」 / 删除确认列点）。 */
export function markersUsingDesign(doc, name) {
  const target = String(name == null ? '' : name).trim();
  if (!target) return [];
  const list = doc && doc.birdseye && Array.isArray(doc.birdseye.markers) ? doc.birdseye.markers : [];
  return list.filter((marker) => marker && marker.kind === 'encounter' && !isTriggerSummon(marker)
    && String(marker.ref == null ? '' : marker.ref).trim() === target);
}

export function usedCountOf(doc, name) {
  return markersUsingDesign(doc, name).length;
}

/** 顶部汇总文案（固定口径）：N 条设计 · M 个投放点 · K 个未关联 · 保存时将清除。 */
export function monsterSummaryText(doc) {
  const s = contentSummary(doc);
  return `${s.designCount} 条设计 · ${s.markerCount} 个投放点 · ${s.unlinkedCount} 个未关联 · 保存时将清除`;
}

/** 投放点可逐点覆盖的 duties 多选控件（设计页面与投放点面板共用外观；动作名由调用方给）。 */
export function dutiesCheckboxesHtml({ selected = [], action = '', marker = '', name = '', checkboxAction = '', inputAction = '' }) {
  const picked = new Set(Array.isArray(selected) ? selected : []);
  return '<div class="duties-group"' + (marker ? ' data-marker="' + esc(marker) + '"' : '')
    + (name ? ' data-name="' + esc(name) + '"' : '') + ' role="group" aria-label="职能（可多选）">'
    + DUTY_OPTIONS.map(([value, label]) => {
      const attrs = inputAction
        ? ' data-action="' + esc(inputAction) + '" data-duty="' + esc(value) + '"'
        : ' data-action="' + esc(checkboxAction) + '" data-duty="' + esc(value) + '" data-field="duties"';
      return '<label class="duty-chip' + (picked.has(value) ? ' on' : '') + '">'
        + '<input type="checkbox"' + attrs + (marker ? ' data-marker="' + esc(marker) + '"' : '')
        + (picked.has(value) ? ' checked' : '') + ' />'
        + '<span>' + esc(label) + '</span></label>';
    }).join('')
    + '</div>';
}

/** 职能文本（列表列 / 选项标签用）。 */
export function dutiesTextOf(duties) {
  const list = Array.isArray(duties) ? duties : [];
  return list.map((value) => DUTY_LABELS[value] || value).join('、');
}

/** 投放点只读四字段 + 设计名（右栏 / 近旁面板共用；variant: 'side' | 'near'）。
 *  只读展示不是控件：不带 data-field，也不产生可编辑 input / select。 */
export function monsterReadonlyFieldsHtml(doc, marker, opts = {}) {
  const variant = opts.variant === 'near' ? 'near' : 'side';
  const design = findMonsterDesign(doc, marker && marker.ref);
  const linked = isLinkedMarker(doc, marker);
  const fields = designFieldsOf(doc, marker);
  const tierName = fields.tier ? (MONSTER_TIER_LABELS[fields.tier] || fields.tier) : '—';
  const attackName = fields.attackType ? (ATTACK_TYPE_LABELS[fields.attackType] || fields.attackType) : '—';
  const stanceName = fields.activePassive ? (ACTIVE_PASSIVE_LABELS[fields.activePassive] || fields.activePassive) : '—';
  const bodyName = bodySizeNameOf(fields.bodySize || DEFAULT_BODY_SIZE);
  const rows = [
    ['design', '设计', linked ? String(design.name) : MONSTER_UNLINKED_LABEL, !linked],
    ['tier', '档位', tierName, false],
    ['attackType', '攻击方式', attackName, false],
    ['activePassive', '主动 / 被动', stanceName, false],
    ['bodySize', '体型', bodyName, false],
  ];
  return rows.map(([key, label, value, unlinked]) => {
    if (variant === 'near') {
      return '<div class="near-row near-row-ro"><span>' + esc(label) + '</span>'
        + '<span class="near-ro' + (unlinked ? ' near-ro-unlinked' : '') + '" data-ro="' + esc(key) + '"'
        + (unlinked ? ' data-unlinked="true"' : '') + '>' + esc(value) + '</span></div>';
    }
    return '<div class="field ro-field"><label>' + esc(label) + '</label>'
      + '<div class="ro-value' + (unlinked ? ' ro-unlinked' : '') + '" data-ro="' + esc(key) + '"'
      + (unlinked ? ' data-unlinked="true"' : '') + '>' + esc(value) + '</div></div>';
  }).join('');
}

/** 投放点的「能力锁说明」输入框（只在生效的 duties 含 ability_lock 时出现；留空继承设计）。 */
export function monsterAbilityNoteHtml(doc, marker, variant = 'side') {
  const fields = designFieldsOf(doc, marker);
  const duties = Array.isArray(fields.duties) ? fields.duties : [];
  if (!duties.includes(ABILITY_LOCK_DUTY)) return '';
  const own = typeof marker.abilityLockNote === 'string' ? marker.abilityLockNote : '';
  const design = findMonsterDesign(doc, marker.ref);
  const inherited = design && typeof design.abilityLockNote === 'string' ? design.abilityLockNote : '';
  const hint = '留空继承设计' + (inherited ? '：' + inherited : '（设计里没有写）');
  if (variant === 'near') {
    return '<div class="near-row near-row-note"><span>能力锁说明</span>'
      + '<input class="near-input" type="text" data-action="marker-ability-note" data-marker="' + esc(marker.id) + '"'
      + ' value="' + esc(own) + '" placeholder="' + esc(hint) + '" autocomplete="off" /></div>';
  }
  return '<div class="field"><label>能力锁说明</label>'
    + '<input type="text" data-action="marker-ability-note" data-marker="' + esc(marker.id) + '"'
    + ' value="' + esc(own) + '" placeholder="' + esc(hint) + '" autocomplete="off" />'
    + '<span class="muted small field-hint">' + esc(hint) + '</span></div>';
}

/** 投放点的「转为触发召唤点」按钮（第七个创建选项，不是设计字段）。 */
export function monsterToTriggerHtml(marker, variant = 'side') {
  if (!isMonsterMarker(marker)) return '';
  const btn = '<button type="button" class="btn tiny" data-action="marker-to-trigger" data-marker="' + esc(marker.id)
    + '" title="档位切成「触发召唤」：清掉怪物属性、保留点本身">转为触发召唤点</button>';
  if (variant === 'near') return '<div class="near-row near-row-op"><span>档位</span>' + btn + '</div>';
  return '<div class="row-actions">' + btn + '</div>';
}

/** 效果图块：有图显示图（来自 ctx.images 缓存的 dataUrl），没图 / 未读取显示占位块（不回退档位造型图）。 */
function imageBlockHtml(page, design, cls) {
  const rel = typeof design.image === 'string' ? design.image.trim() : '';
  if (!rel) return '<div class="' + cls + ' md-img-empty">' + esc(MONSTER_IMAGE_PLACEHOLDER) + '</div>';
  const cached = page && page.images ? page.images[rel] : null;
  if (cached && cached.dataUrl) {
    return '<div class="' + cls + ' md-img-has"><img src="' + cached.dataUrl + '" alt="" /></div>';
  }
  return '<div class="' + cls + ' md-img-empty" data-md-image-loading="' + esc(rel) + '">'
    + esc(cached && cached.error ? '效果图读取失败' : MONSTER_IMAGE_PLACEHOLDER) + '</div>';
}

function tierOptionsHtml(current, emptyLabel) {
  let out = emptyLabel == null ? '' : '<option value=""' + (!current ? ' selected' : '') + '>' + esc(emptyLabel) + '</option>';
  for (const tier of MONSTER_TIERS) {
    out += '<option value="' + esc(tier) + '"' + (tier === current ? ' selected' : '') + '>'
      + esc(MONSTER_TIER_LABELS[tier]) + '</option>';
  }
  return out;
}

function attackOptionsHtml(current, emptyLabel) {
  let out = emptyLabel == null ? '' : '<option value=""' + (!current ? ' selected' : '') + '>' + esc(emptyLabel) + '</option>';
  for (const [value, label] of ATTACK_TYPE_OPTIONS) {
    out += '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(label) + '</option>';
  }
  return out;
}

function stanceOptionsHtml(current) {
  let out = '<option value=""' + (!current ? ' selected' : '') + '>— 未填 —</option>';
  for (const [value, label] of ACTIVE_PASSIVE_OPTIONS) {
    out += '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(label) + '</option>';
  }
  return out;
}

function bodyOptionsHtml(current) {
  let out = '<option value=""' + (!current ? ' selected' : '') + '>— 未填（默认' + esc(bodySizeNameOf(DEFAULT_BODY_SIZE)) + '）—</option>';
  for (const [value, label] of BODY_SIZE_OPTIONS) {
    out += '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(label) + '</option>';
  }
  return out;
}

function moveOptionsHtml(current) {
  let out = '<option value=""' + (!current ? ' selected' : '') + '>— 未填（按地面）—</option>';
  for (const [value, label] of MOVE_MODE_OPTIONS) {
    out += '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(label) + '</option>';
  }
  return out;
}

function fieldHtml(label, control, hint) {
  return '<div class="field md-field"><label>' + esc(label) + '</label>' + control
    + (hint ? '<span class="muted small field-hint">' + esc(hint) + '</span>' : '') + '</div>';
}

/** 一条设计行（常显关键列 + 展开卡片；展开内容照常输出，CSS 做 120ms 高度过渡）。 */
function designItemHtml(doc, design, page) {
  const name = String(design.name == null ? '' : design.name).trim();
  const tier = MONSTER_TIERS.includes(design.tier) ? design.tier : '';
  const attack = ATTACK_TYPE_VALUES().includes(design.attackType) ? design.attackType : '';
  const stance = ACTIVE_PASSIVE_LABELS[design.activePassive] ? design.activePassive : '';
  const body = BODY_SIZES.some((row) => row.id === design.bodySize) ? design.bodySize : '';
  const duties = Array.isArray(design.duties) ? design.duties : [];
  const open = Array.isArray(page.open) ? page.open.includes(name) : false;
  const used = usedCountOf(doc, name);
  const hasLock = duties.includes(ABILITY_LOCK_DUTY);
  const row = (label, attrs) => '<label class="md-cell"><span class="md-cell-label">' + esc(label) + '</span>' + attrs + '</label>';
  const line = '<div class="md-line" role="row" data-action="md-toggle" data-name="' + esc(name) + '" aria-expanded="' + (open ? 'true' : 'false') + '">'
    + '<span class="md-band" style="background:' + tierColorOf(tier) + '" aria-hidden="true"></span>'
    + '<span class="md-col md-col-thumb">' + imageBlockHtml(page, design, 'md-thumb') + '</span>'
    + '<span class="md-col md-col-name"><button type="button" class="md-name-btn" data-action="md-toggle" data-name="' + esc(name) + '" title="展开 / 收起这条设计">' + esc(name) + '</button></span>'
    + '<span class="md-col md-col-tier">' + row('类型', '<select class="md-input md-select" data-action="md-field" data-name="' + esc(name) + '" data-field="tier">' + tierOptionsHtml(tier) + '</select>') + '</span>'
    + '<span class="md-col md-col-attack">' + row('攻击方式', '<select class="md-input md-select" data-action="md-field" data-name="' + esc(name) + '" data-field="attackType">' + attackOptionsHtml(attack, '— 必填 —') + '</select>') + '</span>'
    + '<span class="md-col md-col-stance">' + row('主动被动', '<select class="md-input md-select" data-action="md-field" data-name="' + esc(name) + '" data-field="activePassive">' + stanceOptionsHtml(stance) + '</select>') + '</span>'
    + '<span class="md-col md-col-body">' + row('体型', '<select class="md-input md-select" data-action="md-field" data-name="' + esc(name) + '" data-field="bodySize">' + bodyOptionsHtml(body) + '</select>') + '</span>'
    + '<span class="md-col md-col-duties"><span class="md-duties-text" data-md-duties="' + esc(name) + '">' + esc(dutiesTextOf(duties) || '—') + '</span></span>'
    + '<span class="md-col md-col-used"><span class="md-used" data-md-used="' + esc(name) + '">已用在 ' + used + ' 个点</span></span>'
    + '<span class="md-col md-col-ops">'
    + '<button type="button" class="btn tiny" data-action="md-duplicate" data-name="' + esc(name) + '" title="复制这一行设计（副本默认命名、名字可改）">复制</button>'
    + '<button type="button" class="btn tiny danger" data-action="md-delete" data-name="' + esc(name) + '" title="删除设计（先确认并列出引用它的投放点）">删除</button>'
    + '</span></div>';
  const card = '<div class="md-expand' + (open ? ' md-open' : '') + '" data-md-expand="' + esc(name) + '"><div class="md-expand-inner">'
    + '<div class="md-card" data-md-card="' + esc(name) + '">'
    + '<div class="md-card-image">' + imageBlockHtml(page, design, 'md-big-image') + '</div>'
    + '<div class="md-card-fields">'
    + fieldHtml('名称', '<input class="md-input" type="text" data-action="md-rename" data-name="' + esc(name) + '" value="' + esc(name) + '" autocomplete="off" />', '改名会连带改引用它的投放点；重名 / 空名拦下不写')
    + fieldHtml('特性', '<textarea class="md-input" rows="2" data-action="md-field" data-name="' + esc(name) + '" data-field="trait">' + esc(design.trait || '') + '</textarea>')
    + fieldHtml('备注', '<textarea class="md-input" rows="2" data-action="md-field" data-name="' + esc(name) + '" data-field="note">' + esc(design.note || '') + '</textarea>')
    + fieldHtml('移动方式', '<select class="md-input md-select" data-action="md-field" data-name="' + esc(name) + '" data-field="moveMode">' + moveOptionsHtml(MOVE_MODE_LABELS[design.moveMode] ? design.moveMode : '') + '</select>')
    + fieldHtml('职能', dutiesCheckboxesHtml({ selected: duties, name, inputAction: 'md-duty' }) + '<span class="muted small field-hint">可多选；投放点可逐点覆盖（留空继承设计）</span>')
    + (hasLock ? fieldHtml('能力锁说明', '<input class="md-input" type="text" data-action="md-field" data-name="' + esc(name) + '" data-field="abilityLockNote" value="' + esc(design.abilityLockNote || '') + '" autocomplete="off" />', '职能选了「能力锁」时必填') : '')
    + fieldHtml('效果图', '<div class="md-image-pick-row">' + imageBlockHtml(page, design, 'md-big-image') + '<button type="button" class="btn tiny" data-action="md-image-pick" data-name="' + esc(name) + '">选择效果图…</button></div>', '点选任意目录的图片：会复制进工程的 design/monsterImage/，同名加后缀不覆盖')
    + fieldHtml('模型引用', '<input class="md-input" type="text" data-action="md-field" data-name="' + esc(name) + '" data-field="modelRef" value="' + esc(design.modelRef || '') + '" placeholder="/Game/..." autocomplete="off" />', '格式：/Game/...（只提示，不拦输入；本次不消费）')
    + fieldHtml('动画引用', '<input class="md-input" type="text" data-action="md-field" data-name="' + esc(name) + '" data-field="animRef" value="' + esc(design.animRef || '') + '" placeholder="/Game/..." autocomplete="off" />', '格式：/Game/...（只提示，不拦输入；本次不消费）')
    + '</div></div></div></div>';
  return '<div class="md-item" role="rowgroup" data-md-name="' + esc(name) + '" data-md-tier="' + esc(tier) + '">'
    + line + card + '</div>';
}

/** 新建设计的草稿行：必填顺序 名称 → 类型 → 攻击方式；名字默认聚焦。 */
function draftItemHtml(page) {
  const draft = page.draft || {};
  return '<div class="md-item md-draft" data-md-draft="1">'
    + '<div class="md-card md-card-draft">'
    + '<div class="md-card-fields">'
    + '<div class="md-card-title">新建设计 <span class="muted small">必填顺序：名称 → 类型 → 攻击方式</span></div>'
    + fieldHtml('1 名称', '<input class="md-input" type="text" data-action="md-draft-name" value="' + esc(draft.name || '') + '" placeholder="写一个不重复的怪物名" autocomplete="off" />')
    + fieldHtml('2 类型', '<select class="md-input md-select" data-action="md-draft-tier">' + tierOptionsHtml(MONSTER_TIERS.includes(draft.tier) ? draft.tier : '', '— 选六档类型 —') + '</select>')
    + fieldHtml('3 攻击方式', '<select class="md-input md-select" data-action="md-draft-attack">' + attackOptionsHtml(draft.attackType || '', '— 选攻击方式 —') + '</select>')
    + '<div class="md-draft-hint' + (page.draftError ? ' bad' : '') + '" data-md-draft-hint="1">' + esc(page.draftError || '') + '</div>'
    + '<div class="row-actions"><button type="button" class="btn tiny primary" data-action="md-draft-create">创建</button>'
    + '<button type="button" class="btn tiny" data-action="md-draft-cancel">取消</button></div>'
    + '</div></div></div>';
}

// ATTACK_TYPE_VALUES 从 shared 取（上面 import 里没有直接取，这里用 label 表兜住非法值）。
function ATTACK_TYPE_VALUES() {
  return ATTACK_TYPE_OPTIONS.map(([value]) => value);
}

/** 「怪物设计」页面 HTML（内容设计页签里的一个页面）。ctx = { doc, monsterPage }。 */
export function monsterDesignPageHtml(ctx) {
  const doc = ctx && ctx.doc;
  const page = (ctx && ctx.monsterPage) || {};
  const tierFilter = MONSTER_TIERS.includes(page.tierFilter) ? page.tierFilter : '';
  const query = String(page.query || '').trim().toLowerCase();
  const designs = monsterDesignsOf(doc).filter((design) => {
    const name = String(design.name == null ? '' : design.name).trim();
    if (name === (page.draft && page._editingDraftName)) return false;
    if (tierFilter && design.tier !== tierFilter) return false;
    if (query && !name.toLowerCase().includes(query)) return false;
    return true;
  });
  const seg = '<div class="seg md-tier-seg" role="group" aria-label="按六档类型筛选">'
    + '<button type="button" class="md-tier-btn' + (!tierFilter ? ' active' : '') + '" data-action="md-filter-tier" data-tier="">全部</button>'
    + MONSTER_TIERS.map((tier) => '<button type="button" class="md-tier-btn' + (tierFilter === tier ? ' active' : '')
      + '" data-action="md-filter-tier" data-tier="' + esc(tier) + '">' + esc(MONSTER_TIER_LABELS[tier]) + '</button>').join('')
    + '</div>';
  const rows = designs.map((design) => designItemHtml(doc, design, page)).join('');
  const empty = !designs.length && !page.draft
    ? '<div class="md-empty">' + (monsterDesignsOf(doc).length ? '没有符合条件的设计。' : '还没有怪物设计：点「＋ 新建设计」新建一条。') + '</div>'
    : '';
  return '<div class="md-page" data-md-page="monster">'
    + '<div class="md-head">'
    + '<div class="md-summary" data-md-summary="1">' + esc(monsterSummaryText(doc)) + '</div>'
    + '<div class="md-tools">'
    + seg
    + '<input class="md-search" type="search" data-action="md-search" value="' + esc(page.query || '') + '" placeholder="按名称搜索" aria-label="按名称搜索怪物设计" autocomplete="off" />'
    + '<span class="spacer"></span>'
    + '<button type="button" class="btn tiny" data-action="md-clean-images" title="只清 design/monsterImage/ 里没被任何设计引用的图片（手动触发）">清理未被引用的图片</button>'
    + '<button type="button" class="btn tiny primary" data-action="md-new">＋ 新建设计</button>'
    + '</div></div>'
    + '<div class="md-table" role="table" aria-label="怪物设计清单">'
    + '<div class="md-thead" role="row">'
    + '<span class="md-col md-col-band"></span>'
    + '<span class="md-col md-col-thumb"><span class="md-head-text">效果图</span></span>'
    + '<span class="md-col md-col-name"><span class="md-head-text">名称</span></span>'
    + '<span class="md-col md-col-tier"><span class="md-head-text">类型</span></span>'
    + '<span class="md-col md-col-attack"><span class="md-head-text">攻击方式</span></span>'
    + '<span class="md-col md-col-stance"><span class="md-head-text">主动被动</span></span>'
    + '<span class="md-col md-col-body"><span class="md-head-text">体型</span></span>'
    + '<span class="md-col md-col-duties"><span class="md-head-text">职能</span></span>'
    + '<span class="md-col md-col-used"><span class="md-head-text">已用点数</span></span>'
    + '<span class="md-col md-col-ops"><span class="md-head-text">操作</span></span>'
    + '</div>'
    + '<div class="md-rows" role="rowgroup">' + (page.draft ? draftItemHtml(page) : '') + rows + empty + '</div>'
    + '</div></div>';
}

/** 近旁两级选择面板：先选六档类型（分段按钮），再选名称（下拉 + 搜索过滤）。 */
export function monsterLinkPickPanelHtml(ctx, marker) {
  if (!marker || marker.kind !== 'encounter' || isTriggerSummon(marker)) return '';
  const doc = ctx && ctx.doc;
  const pick = (ctx && ctx.linkPick) || {};
  const tier = MONSTER_TIERS.includes(pick.tier) ? pick.tier : '';
  const query = String(pick.query || '').trim().toLowerCase();
  const lastPick = pick.lastPick || {};
  const seg = '<div class="lp-tier-seg" role="group" aria-label="先选六档类型">'
    + MONSTER_TIERS.map((value) => '<button type="button" class="lp-tier-btn' + (tier === value ? ' active' : '')
      + '" data-action="lp-pick-tier" data-tier="' + esc(value) + '">' + esc(MONSTER_TIER_LABELS[value]) + '</button>').join('')
    + '</div>';
  let body = '';
  if (!tier) {
    body = '<div class="lp-hint">先选类型，再选名称。</div>'
      + '<div class="lp-actions"><button type="button" class="btn tiny" data-action="lp-cancel">取消</button></div>';
  } else {
    const designs = monsterDesignsOf(doc)
      .filter((design) => design.tier === tier)
      .filter((design) => !query || String(design.name || '').toLowerCase().includes(query));
    if (!monsterDesignsOf(doc).some((design) => design.tier === tier)) {
      body = '<div class="lp-empty" data-lp-empty="1">该类型还没有设计</div>'
        + '<div class="lp-actions"><button type="button" class="btn tiny primary" data-action="lp-goto-design" data-tier="' + esc(tier) + '">去怪物设计页面</button>'
        + '<button type="button" class="btn tiny" data-action="lp-cancel">取消</button></div>';
    } else {
      let options = '<option value="">— 选一个名称 —</option>';
      for (const design of designs) {
        const name = String(design.name || '').trim();
        const attack = ATTACK_TYPE_LABELS[design.attackType] || '—';
        const duties = dutiesTextOf(design.duties) || '—';
        const chosen = String(pick.pending || lastPick.name || '');
        const selected = chosen && chosen === name ? ' selected' : '';
        options += '<option value="' + esc(name) + '"' + selected + '>'
          + esc(name + ' · ' + attack + ' · ' + duties) + '</option>';
      }
      const none = designs.length ? '' : '<div class="lp-hint">没有符合搜索的名称。</div>';
      body = '<div class="near-row"><span>搜索</span><input class="near-input lp-search" type="text" data-action="lp-search" value="' + esc(pick.query || '') + '" placeholder="按名称过滤" autocomplete="off" /></div>'
        + '<div class="near-row"><span>名称</span><select class="near-select lp-select" data-action="lp-select">' + options + '</select></div>'
        + none
        + '<div class="lp-actions"><button type="button" class="btn tiny primary" data-action="lp-link">关联</button>'
        + '<button type="button" class="btn tiny" data-action="lp-cancel">取消</button></div>';
    }
  }
  return '<div class="near-body near-link-pick" data-link-pick="' + esc(marker.id) + '">'
    + '<div class="near-head"><i class="near-dot" aria-hidden="true"></i><b id="nearPanelName">关联怪物设计</b>'
    + '<span class="near-kind near-kind-unlinked">' + esc(MONSTER_UNLINKED_LABEL) + '</span></div>'
    + '<div class="near-rows lp-rows">'
    + '<div class="near-row lp-tier-row"><span>类型</span>' + seg + '</div>'
    + body
    + '</div></div>';
}

/** 删除设计前的确认弹窗正文：列出引用它的投放点（确认后这些点变成未关联，保存时才清除）。 */
export function monsterDeleteConfirmBodyHtml(doc, design, affected) {
  const name = String(design && design.name != null ? design.name : '').trim();
  const list = Array.isArray(affected) ? affected : [];
  if (!list.length) {
    return '<p>删除设计「<b>' + esc(name) + '</b>」？目前没有投放点引用它。</p>';
  }
  const areas = Array.isArray(doc && doc.areas) ? doc.areas : [];
  const areaLabel = (id) => {
    const hit = areas.find((area) => area && String(area.id) === String(id));
    if (!hit) return id || '未属区域';
    return String(hit.id) + (hit.name ? ' ' + hit.name : '');
  };
  const rows = list.map((marker) => '<li data-md-del-point="' + esc(marker.id) + '"><b>' + esc(marker.id) + '</b>'
    + ' · ' + esc(areaLabel(marker.areaId)) + ' · ' + esc(String(marker.ref || '').trim() || '（无名称）') + '</li>').join('');
  return '<p>删除设计「<b>' + esc(name) + '</b>」？引用它的 <b>' + list.length + '</b> 个投放点会变成「' + esc(MONSTER_UNLINKED_LABEL)
    + '」（不会立刻删点，保存时才清除）：</p>'
    + '<ul class="md-del-list">' + rows + '</ul>'
    + '<p class="muted">将影响 ' + list.length + ' 个投放点；确认后保存前会再确认一次。</p>';
}

/** 保存前「未关联投放点将被删除」确认弹窗正文：编号 + 所在区域 + 原名称，写明可从 versions/ 恢复。 */
export function saveUnlinkedBodyHtml(doc, unlinked) {
  const list = Array.isArray(unlinked) ? unlinked : [];
  const areas = Array.isArray(doc && doc.areas) ? doc.areas : [];
  const areaLabel = (id) => {
    const hit = areas.find((area) => area && String(area.id) === String(id));
    if (!hit) return id || '未属区域';
    return String(hit.id) + (hit.name ? ' ' + hit.name : '');
  };
  const rows = list.map((marker) => '<tr data-md-clear-point="' + esc(marker.id) + '"><td>' + esc(marker.id) + '</td>'
    + '<td>' + esc(areaLabel(marker.areaId)) + '</td>'
    + '<td>' + esc(String(marker.ref || '').trim() || '（无名称）') + '</td></tr>').join('');
  return '<p><b>将删除 ' + list.length + ' 个投放点</b>（未关联任何怪物设计，整点删除，含编组与路线）：</p>'
    + '<table class="mini-table md-clear-table"><thead><tr><th>编号</th><th>所在区域</th><th>原名称</th></tr></thead><tbody>'
    + rows + '</tbody></table>'
    + '<p class="muted">删除前会留一份整关快照，可从 <code>BuildWhiteboxTool/versions/</code> 恢复；这次清除也会记进变更记录。</p>';
}

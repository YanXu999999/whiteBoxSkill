// 阶段查看（开发项检查第 5 个子页；2026-12-20 定稿《工作流与工具总图》5.5 / 5.6）。
//
// - 清单模板唯一来源：scripts/stage-checklist.json（本文件只读它）。
// - 状态存在两处：关卡级 → level.json 的 stageCheck.items；工程级（1 环境、4 标尺）→
//   <工程>/BuildWhiteboxTool/阶段查看.json。两处都是 { items: { [id]: { status, note, recheck, at } } }。
// - 五档：未开始 / 进行中 / 待补 / 已完成 / 不适用（豁免）。待补、不适用须写原因（note）。
// - 自动项只有一个来源：硬证据（报告 / 数据 / 文件）。文档关键词只算「疑似已写」的提示，绝不算完成。
// - 回改：受影响项退回「进行中」并标「需重核」；你重新点状态后才清掉。
import checklistData from '../../../scripts/stage-checklist.json' with { type: 'json' };
import { isMechanismKind, mechanismDesignProblems } from './prototypes.js';
import { routeGateProblems, routeEmotionGate } from './route-graph.js';
import { goalDesignComplete } from './goals.js';
import { WORK_STATUS_LABELS } from './status-labels.js';

export const STAGE_CHECKLIST = checklistData;

export const STAGE_CHECK_STATUSES = Object.freeze(
  ['not_started', 'in_progress', 'todo', 'done', 'na'].map((value) =>
    Object.freeze({ value, label: WORK_STATUS_LABELS[value] })),
);
export const STAGE_CHECK_STATUS_VALUES = Object.freeze(STAGE_CHECK_STATUSES.map((item) => item.value));
export const STAGE_CHECK_DEFAULT = 'not_started';

const METRIC_KEYS = ['capsuleRadius', 'capsuleHalfHeight', 'walkSpeed', 'jumpZ', 'gravity', 'maxStep', 'maxSlopeDeg'];

function asNumber(v) {
  return typeof v === 'number' ? v : Number(v);
}

function finite(value) {
  return Number.isFinite(asNumber(value));
}

/** 取一个状态容器（level.stageCheck 或工程状态）里的 items 对象；坏值当空，不抛。 */
export function stageStoreItems(store) {
  const items = store && store.items;
  return items && typeof items === 'object' && !Array.isArray(items) ? items : {};
}

/** 取一条记录（可能没有）；返回原对象引用，可写。 */
export function stageRecordOf(store, id) {
  const rec = stageStoreItems(store)[id];
  return rec && typeof rec === 'object' && !Array.isArray(rec) ? rec : null;
}

/** 存下来的状态原值（缺省 / 坏值都按未开始）。 */
export function stageStoredStatusOf(store, id) {
  const rec = stageRecordOf(store, id);
  const raw = rec && rec.status;
  return STAGE_CHECK_STATUS_VALUES.includes(raw) ? raw : STAGE_CHECK_DEFAULT;
}

function ensureStore(store) {
  if (!store || typeof store !== 'object') return null;
  if (!store.items || typeof store.items !== 'object' || Array.isArray(store.items)) store.items = {};
  return store;
}

function nowIso() {
  return new Date().toISOString();
}

/** 写一条状态（只收五档）。选「未开始」= 删 status；记录里空且无备注就整条删掉。 */
export function setStageCheckStatus(store, id, raw, at = nowIso()) {
  if (!store || typeof store !== 'object') return { ok: false, reason: '没有可写的地方' };
  const value = String(raw == null ? '' : raw);
  if (!STAGE_CHECK_STATUS_VALUES.includes(value)) {
    return { ok: false, reason: '状态只能是：未开始 / 进行中 / 待补 / 已完成 / 不适用（豁免）' };
  }
  ensureStore(store);
  if (value === STAGE_CHECK_DEFAULT) {
    const rec = store.items[id];
    if (rec) {
      delete rec.status;
      delete rec.recheck;
      delete rec.at;
      if (!rec.note) delete store.items[id];
    }
    return { ok: true, value };
  }
  const rec = store.items[id] || (store.items[id] = {});
  rec.status = value;
  delete rec.recheck; // 你一出手点状态 = 重新确认，清掉需重核
  rec.at = at;
  return { ok: true, value };
}

/** 写备注（如有状态：待补 / 不适用必须有；复用就写「沿用自 XX」）。空 = 删备注。 */
export function setStageCheckNote(store, id, raw) {
  if (!store || typeof store !== 'object') return { ok: false, reason: '没有可写的地方' };
  ensureStore(store);
  const text = String(raw == null ? '' : raw);
  const rec = store.items[id] || (store.items[id] = {});
  if (!text.trim()) {
    delete rec.note;
    if (!rec.status && !rec.recheck) delete store.items[id];
    return { ok: true, value: '' };
  }
  rec.note = text;
  return { ok: true, value: text };
}

/** 回改：把受影响的条目退回「进行中」并标「需重核」（已有状态的才动）。 */
export function rollbackStageCheck(store, ids, at = nowIso()) {
  if (!store || typeof store !== 'object' || !Array.isArray(ids)) return 0;
  ensureStore(store);
  let count = 0;
  for (const id of ids) {
    if (typeof id !== 'string' || !id) continue;
    const rec = store.items[id] || (store.items[id] = {});
    rec.status = 'in_progress';
    rec.recheck = true;
    rec.at = at;
    count += 1;
  }
  return count;
}

/** 一条清单的自动判定结果；只认硬证据。无证据 / 不满足 → null（不是失败）。 */
export function autoStatusOf(item, doc, evidence) {
  if (!item || !item.auto) return null;
  const ev = evidence || {};
  const files = ev.files || {};
  const reports = ev.reports || {};
  const status = (s) => ({ status: s });
  switch (item.auto) {
    case 'design_file':
      return files.design ? status('done') : null;
    case 'env_reports':
      return files.envReport && files.mcpReport ? status('done') : null;
    case 'metrics': {
      const m = (doc && doc.metrics) || {};
      return METRIC_KEYS.every((key) => finite(m[key])) ? status('done') : null;
    }
    case 'ruler_spec':
      return files.rulerSpec ? status('done') : null;
    case 'ruler_check':
      return reports.rulerCheck && reports.rulerCheck.ok === true ? status('done') : null;
    case 'flow_data': {
      const flow = (doc && doc.flow) || {};
      const nodes = Array.isArray(flow.nodes) ? flow.nodes.length : 0;
      const edges = Array.isArray(flow.edges) ? flow.edges.length : 0;
      return nodes > 0 && edges > 0 ? status('done') : null;
    }
    case 'flow_file':
      return files.flowDrawio ? status('done') : null;
    case 'concept': {
      const enabled = !(doc && doc.meta && doc.meta.conceptPlanEnabled === false);
      if (!enabled) return status('na');
      return Array.isArray(doc && doc.scenes) && doc.scenes.length > 0 && files.conceptDrawio ? status('done') : null;
    }
    case 'whitebox_report':
      return reports.whitebox && reports.whitebox.status === 'passed' ? status('done') : null;
    case 'smoke_report':
      return reports.smoke && reports.smoke.status === 'passed' ? status('done') : null;
    case 'area_markers': {
      if (!item.areaId) return null;
      const markers = (doc && doc.birdseye && Array.isArray(doc.birdseye.markers)) ? doc.birdseye.markers : [];
      const has = markers.some((m) => m && String(m.areaId || '') === String(item.areaId)
        && ['encounter', 'collect', 'challenge'].includes(String(m.kind || '')));
      return has ? status('done') : null;
    }
    case 'mechanism_design': {
      const block = (doc && doc.prototypes) || {};
      const needs = (Array.isArray(block.needs) ? block.needs : []).filter((n) => n && isMechanismKind(n.kind));
      if (!needs.length) return null;
      return needs.every((n) => mechanismDesignProblems(n).length === 0) ? status('done') : null;
    }
    case 'area_mechanisms': {
      if (!item.areaId) return null;
      const block = (doc && doc.prototypes) || {};
      const needs = (Array.isArray(block.needs) ? block.needs : []).filter((n) => n && isMechanismKind(n.kind)
        && n.design && String(n.design.areaId || '') === String(item.areaId));
      if (!needs.length) return null;
      const ps = (Array.isArray(block.placements) ? block.placements : []);
      const ok = needs.every((n) => ps.some((p) => p && p.needId === n.id
        && String(p.initialState || '').trim() && p.params && typeof p.params === 'object'));
      return ok ? status('done') : null;
    }
    case 'mechanism_check':
      return reports.mechanismCheck && reports.mechanismCheck.ok === true ? status('done') : null;
    case 'area_drawio':
      return Array.isArray(files.areaDrawio) && files.areaDrawio.includes(String(item.areaId || '')) ? status('done') : null;
    case 'guides':
      return Array.isArray(doc && doc.guides) && doc.guides.length > 0 ? status('done') : null;
    case 'goals':
      return goalDesignComplete(doc) ? status('done') : null;
    case 'routes_main': {
      // 阶段 13 准出（网状路线）：四条连通性（必须有起点 / 终点、每个起点走得到终点、
      // 每个终点有起点能走到、每个节点至少连一条线段）+ 情绪词门槛（同时有紧张/压迫和放松）。
      if (routeGateProblems(doc).length) return null;
      return routeEmotionGate(doc).ok ? status('done') : null;
    }
    case 'geometry_report':
      return reports.geometry && reports.geometry.status === 'passed' ? status('done') : null;
    case 'diff_report':
      return reports.diff ? status('done') : null;
    case 'versions':
      return files.versions ? status('done') : null;
    case 'approved':
      return !!(doc && doc.meta && typeof doc.meta.approvedAt === 'string' && doc.meta.approvedAt.trim()) ? status('done') : null;
    default:
      return null;
  }
}

function firstHint(item, evidence) {
  if (!Array.isArray(item.hints) || !item.hints.length) return '';
  const text = String((evidence && evidence.designText) || '');
  if (!text) return '';
  for (const word of item.hints) if (word && text.includes(String(word))) return String(word);
  return '';
}

/**
 * 展开整张清单：普通阶段原样；12 号逐区投放按 area 展开（每区一组）。
 * 展开项的 id = 原 item.id + '@' + areaId。没有区域时该阶段暂时没有可展开项。
 */
export function expandStageCheck(doc) {
  const areas = Array.isArray(doc && doc.areas) ? doc.areas.filter((a) => a && a.id) : [];
  const out = [];
  for (const stage of Array.isArray(STAGE_CHECKLIST.stages) ? STAGE_CHECKLIST.stages : []) {
    if (stage.perArea) {
      for (const area of areas) {
        for (const item of stage.items) {
          out.push({
            ...item,
            id: `${item.id}@${area.id}`,
            baseId: item.id,
            stageId: stage.id,
            stageNumber: stage.number,
            stageName: stage.name,
            scope: stage.scope || 'level',
            goto: stage.goto || null,
            perArea: true,
            areaId: String(area.id),
            areaName: String(area.name || area.id),
          });
        }
      }
    } else {
      for (const item of stage.items) {
        out.push({
          ...item,
          baseId: item.id,
          stageId: stage.id,
          stageNumber: stage.number,
          stageName: stage.name,
          scope: stage.scope || 'level',
          goto: stage.goto || null,
          perArea: false,
          areaId: '',
          areaName: '',
        });
      }
    }
  }
  return out;
}

/**
 * 算一条清单的显示态。manual 状态优先；否则 auto；否则未开始。
 * @param {object} item 展开项
 * @param {object} doc level.json
 * @param {object} evidence 主进程给的硬证据
 * @param {object} store 该条所属的状态容器（关卡级 doc.stageCheck / 工程级 state）
 */
export function effectiveStageItem(item, doc, evidence, store) {
  const rec = stageRecordOf(store, item.id);
  const manual = rec && STAGE_CHECK_STATUS_VALUES.includes(rec.status) ? rec.status : '';
  const auto = autoStatusOf(item, doc, evidence);
  let status = STAGE_CHECK_DEFAULT;
  let source = 'none';
  if (manual && manual !== STAGE_CHECK_DEFAULT) { status = manual; source = 'manual'; }
  else if (auto && auto.status) { status = auto.status; source = 'auto'; }
  const note = (rec && typeof rec.note === 'string') ? rec.note : '';
  const recheck = Boolean(rec && rec.recheck);
  const missingReason = (status === 'todo' || status === 'na') && !note.trim();
  const hint = (status === STAGE_CHECK_DEFAULT && source !== 'auto') ? firstHint(item, evidence) : '';
  return { status, source, auto: auto ? auto.status : '', note, recheck, missingReason, hint };
}

/** 汇总（给页面顶部用）；items 是 expandStageCheck 的结果。 */
export function summarizeStageCheck(items, doc, evidence, storeOf) {
  const out = { total: 0, done: 0, auto: 0, in_progress: 0, todo: 0, not_started: 0, na: 0, recheck: 0, missingReason: 0, hinted: 0 };
  for (const item of items) {
    const store = storeOf(item);
    const eff = effectiveStageItem(item, doc, evidence, store);
    out.total += 1;
    if (eff.status === 'done') out.done += 1;
    if (eff.source === 'auto' && eff.status === 'done') out.auto += 1;
    if (eff.status === 'in_progress') out.in_progress += 1;
    if (eff.status === 'todo') out.todo += 1;
    if (eff.status === 'not_started') out.not_started += 1;
    if (eff.status === 'na') out.na += 1;
    if (eff.recheck) out.recheck += 1;
    if (eff.missingReason) out.missingReason += 1;
    if (eff.hint) out.hinted += 1;
  }
  return out;
}

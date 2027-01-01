// 原型库页面（独立浮层，不改主流程的 1–15 阶段）。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  PROTO_KINDS, PROTO_STATUS_LABELS, protoKindLabel, protoBlock,
  addProtoNeed, addProtoPlacement, updateProtoPlacement, updateProtoNeed, joinProtoNeedPlan,
  isMechanismKind, mechanismStates, mechanismParamSpecs, mechanismStatusOf, mechanismPlacementProblems,
} from '../shared/prototypes.js';
// 删落点：配对的可交互门一起删（其余落点照旧只删落点）。
import { removeProtoPlacementWithDoor } from '../shared/leveltools.js';
// 内置 5 个机关（3b-2）：原型库里不再列出它们的母版条目与本工程副本（只过滤显示，不改数据）。
import { isBuiltinMechProtoId, isBuiltinMechCopy } from '../shared/builtin-mech-ids.js';

function esc(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function unitText(parts, keys) {
  if (!Array.isArray(parts) || !parts.length) return '<span class="muted">未填</span>';
  return parts.map((item) => {
    if (typeof item === 'string') return esc(item);
    if (!item || typeof item !== 'object') return esc(String(item));
    return esc(keys.map((k) => item[k]).filter((v) => v !== undefined && v !== '').join(' · ') || JSON.stringify(item));
  }).join('<br>');
}
/** 摆放记的副本在本工程里查不到时的兜底文案（「本关摆放」行与三维预览标题共用）。 */
function missingCopyText(copyId) {
  return `副本 ${copyId}（本工程里找不到这个副本了）`;
}

/** 列表上看得见的母版条目（去掉内置 5 个机关）—— 母版列表、标题计数、预览选中都走这一份。 */
function visibleEntries(data) {
  return (((data || {}).library && data.library.entries) || []).filter((e) => e && !isBuiltinMechProtoId(e.id));
}
/** 列表上看得见的本工程副本（去掉来自内置 5 个原型的）—— 只用于「本工程副本」列表 / 计数 / 预览选中。
 *  「本关摆放」（placementRows）与摆放表单（placeForm）仍用完整的 data.copies：
 *  内置机关的落点照样要看得见副本名、改朝向、查看、移除、记实测通过。 */
function visibleCopies(data) {
  return ((data || {}).copies || []).filter((c) => c && !isBuiltinMechCopy(c));
}

function createPreview(host) {
  if (!host) return { setAsset() {}, setYaw() {}, dispose() {} };
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    host.innerHTML = '<div class="muted">当前环境不能显示三维预览，但可以用清单查看模型状态。</div>';
    return { setAsset() {}, setYaw() {}, dispose() {} };
  }
  const canvas = renderer.domElement;
  canvas.className = 'proto-preview-canvas';
  host.appendChild(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 500);
  const group = new THREE.Group();
  scene.add(group);
  scene.add(new THREE.AmbientLight(0xffffff, 1.25));
  const dir = new THREE.DirectionalLight(0xffffff, 2.0); dir.position.set(4, 8, 6); scene.add(dir);
  const grid = new THREE.GridHelper(12, 12, 0x777777, 0x444444); grid.material.opacity = 0.45; grid.material.transparent = true; scene.add(grid);
  let yawDeg = 0;
  let orbit = 0.7, elevation = 0.5, distance = 5;
  let loaded = null;
  let disposed = false;
  let dragging = null;
  const empty = document.createElement('div');
  empty.className = 'proto-preview-empty';
  empty.textContent = '选一个模型查看三维外形';
  host.appendChild(empty);
  function resize() {
    const w = Math.max(240, host.clientWidth || 420);
    const h = Math.max(240, host.clientHeight || 340);
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  function draw() {
    if (disposed) return;
    const cy = Math.cos(elevation);
    camera.position.set(Math.sin(orbit) * cy * distance, Math.sin(elevation) * distance + 0.8, Math.cos(orbit) * cy * distance);
    camera.lookAt(0, 0.7, 0);
    renderer.render(scene, camera);
  }
  function frame() {
    resize();
    if (!loaded) { empty.style.display = ''; draw(); return; }
    const box = new THREE.Box3().setFromObject(loaded);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.2);
    loaded.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    distance = Math.max(1.2, maxDim * 2.0);
    draw();
  }
  function setYaw(deg) { yawDeg = Number(deg) || 0; if (loaded) loaded.rotation.y = yawDeg * Math.PI / 180; draw(); }
  function setAsset(base64, yaw = 0) {
    empty.style.display = base64 ? 'none' : '';
    if (loaded) { group.remove(loaded); loaded = null; }
    yawDeg = Number(yaw) || 0;
    if (!base64) { draw(); return; }
    try {
      const binary = atob(String(base64)); const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      new GLTFLoader().parse(bytes.buffer, '', (gltf) => {
        if (disposed) return;
        loaded = gltf.scene || (gltf.scenes && gltf.scenes[0]);
        if (!loaded) return;
        loaded.rotation.y = yawDeg * Math.PI / 180;
        group.add(loaded); frame();
      }, () => { empty.style.display = ''; empty.textContent = '模型解析失败，请重新查看这一项'; draw(); });
    } catch { empty.style.display = ''; empty.textContent = '模型文件读不出来'; draw(); }
  }
  function pointerMove(e) {
    if (!dragging) return;
    const dx = (e.clientX - dragging.x); const dy = (e.clientY - dragging.y);
    dragging = { x: e.clientX, y: e.clientY };
    orbit -= dx * 0.01; elevation = Math.max(-1.25, Math.min(1.3, elevation + dy * 0.01)); draw();
  }
  canvas.addEventListener('pointerdown', (e) => { dragging = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerup', () => { dragging = null; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); distance = Math.max(0.2, Math.min(80, distance * (e.deltaY > 0 ? 1.1 : 0.9))); draw(); }, { passive: false });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { resize(); draw(); }) : null;
  if (ro) ro.observe(host);
  resize(); draw();
  return { setAsset, setYaw, dispose() { disposed = true; if (ro) ro.disconnect(); renderer.dispose(); canvas.remove(); empty.remove(); } };
}

export function initPrototypeUI(ctx) {
  const { api, getProjectDir, getDoc, editDoc, onState, toast } = ctx;
  const root = document.createElement('div');
  root.id = 'protoOverlay'; root.className = 'proto-overlay hidden';
  document.body.appendChild(root);
  let open = false; let data = null; let loading = false; let error = '';
  let previewKey = ''; let selectedCopyId = ''; let placingCopyId = ''; let placementNeedId = ''; let viewer = null;
  let view = 'library';
  const getState = () => data;

  /** 读原型库状态：读失败（抛错 / 没有结果 / ok:false）时**保留上一次成功的 data**，只记 error；
   *  主界面那侧同样以 onState 的结论为准（结论 ok:false 就不覆盖 state.protoState）。 */
  async function refresh() {
    loading = true; error = '';
    const projectDir = getProjectDir();
    if (!projectDir) {
      loading = false;
      const failed = { ok: false, error: '请先打开工程或关卡' };
      if (onState) onState(failed);
      error = failed.error;
      if (!data) data = failed;
      return data;
    }
    let next = null;
    try { next = await api.prototypesState({ projectDir }); }
    catch (err) { next = { ok: false, error: String((err && err.message) || err) }; }
    loading = false;
    const verdict = onState ? onState(next) : { ok: Boolean(next) && next.ok !== false, error: '' };
    if (!verdict || verdict.ok === false) {
      error = (verdict && verdict.error) || (next && (next.error || next.message)) || '原型库读取失败';
      if (!data) data = next;
      return data;
    }
    data = next;
    return data;
  }
  function toastResult(res, okText) {
    if (res && res.ok !== false) { if (okText) toast(okText, 'ok'); return true; }
    toast((res && (res.error || res.message)) || '没有成功', 'bad'); return false;
  }
  function fitPreviewKey() {
    const d = data || {};
    if (previewKey) {
      const [where, ...rest] = previewKey.split(':'); const id = rest.join(':');
      // 3b-2：被隐藏的母版条目 / 副本不算「还选得中」—— 退回占位，不许从这里漏出来。
      const ok = where === 'L' ? visibleEntries(d).some((e) => `${e.id}@v${e.version}` === id)
        : where === 'C' ? visibleCopies(d).some((c) => c.id === id)
          : where === 'P' ? protoBlock(getDoc() || {}).placements.some((p) => p.id === id) : false;
      if (ok) return;
    }
    const copy = visibleCopies(d).find((c) => c.assetBase64);
    const entry = visibleEntries(d).find((e) => e.assetBase64);
    previewKey = copy ? `C:${copy.id}` : entry ? `L:${entry.id}@v${entry.version}` : '';
  }
  function previewInfo() {
    const d = data || {};
    if (!previewKey) return null;
    const [where, ...rest] = previewKey.split(':'); const id = rest.join(':');
    if (where === 'C') { const c = visibleCopies(d).find((x) => x.id === id); return c ? { name: c.name, base64: c.assetBase64, yaw: 0 } : null; }
    if (where === 'L') {
      const e = visibleEntries(d).find((x) => `${x.id}@v${x.version}` === id);
      return e ? { name: `${e.name} v${e.version}`, base64: e.assetBase64, yaw: 0 } : null;
    }
    if (where === 'P') {
      const p = protoBlock(getDoc() || {}).placements.find((x) => x.id === id);
      const c = p ? (d.copies || []).find((x) => x.id === p.copyId) : null;
      return p ? { name: `摆放 ${p.id} · ${c ? (c.name || c.id) : missingCopyText(p.copyId)}`, base64: c ? c.assetBase64 : '', yaw: p.yaw || 0 } : null;
    }
    return null;
  }
  function showPreview(info) {
    if (viewer) { viewer.dispose(); viewer = null; }
    const title = root.querySelector('#protoPreviewTitle');
    if (title) title.textContent = info ? info.name : '三维查看';
    const host = root.querySelector('#protoPreviewHost');
    if (!host) return;
    host.innerHTML = '<div class="muted">选一个模型后在这里查看；拖动旋转视角，滚轮缩放。</div>';
    if (info && info.base64) {
      host.innerHTML = '';
      viewer = createPreview(host);
      viewer.setAsset(info.base64, info.yaw);
    }
  }
  /** 只改「查看模型」的选中高亮和右栏预览；列表 DOM 与滚动位置不动。 */
  function showSelectedPreview() {
    if (placingCopyId && previewKey !== `C:${placingCopyId}`) {
      placingCopyId = '';
      const slot = root.querySelector('#protoPlaceFormSlot');
      if (slot) slot.innerHTML = '';
    }
    for (const card of root.querySelectorAll('.proto-card.on')) card.classList.remove('on');
    const key = String(previewKey || '');
    const [where, ...rest] = key.split(':'); const id = rest.join(':');
    for (const card of root.querySelectorAll('.proto-card')) {
      const hit = where === 'L' ? card.dataset.protoEntry === id
        : where === 'C' ? card.dataset.protoCopy === id : false;
      if (hit) card.classList.add('on');
    }
    showPreview(previewInfo());
  }
  /** 点卡片（或卡片上的操作按钮）时，选中这张卡片对应的模型。 */
  function selectCard(card) {
    const key = card && card.dataset.protoEntry ? `L:${card.dataset.protoEntry}`
      : card && card.dataset.protoCopy ? `C:${card.dataset.protoCopy}` : '';
    if (!key) return;
    previewKey = key;
    showSelectedPreview();
  }
  function copiesSectionHtml() {
    // 3b-2：内置 5 个机关的原型副本不列在这里；「N 项」按过滤后的条数（syncCopiesAfterImport 走同一函数）。
    const copies = visibleCopies(data);
    // 3b-2 返修：过滤后 0 条时区分「本工程真没有副本」与「有副本、全被隐藏了（内置机关副本）」——后者要说实话。
    const hiddenEmpty = copies.length === 0 && (((data || {}).copies || []).length >= 1);
    const emptyText = hiddenEmpty
      ? '本工程已自动登记内置机关（门 / 移动平台 / 电梯 / 攀爬 / 传送点），它们不在这里列：改走左栏「通道」组的 4 个按钮与「门窗」组的可交互门摆放。'
      : '本工程还没有领取原型。只有你通过并已入册的母版版本才有“领到本工程”。';
    return `<section data-proto-copies><h3>本工程副本 <span class="muted">${copies.length} 项</span></h3>
            ${copies.length ? copies.map(copyCard).join('') : `<div class="muted">${emptyText}</div>`}
          </section>`;
  }
  /** 领取副本后只补「本工程副本」和摆放区，不重画母版清单（滚动、展开状态都保留）。 */
  function syncCopiesAfterImport() {
    const section = root.querySelector('[data-proto-copies]');
    if (section) section.outerHTML = copiesSectionHtml();
    const slot = root.querySelector('#protoPlaceFormSlot');
    if (slot) slot.innerHTML = placeForm();
  }
  async function applyImportedCopy() {
    const latest = await refresh();
    if (latest && latest.ok) syncCopiesAfterImport(); else render();
  }
  function libraryCard(e) {
    const entries = ((data.library && data.library.entries) || []);
    const key = `L:${e.id}@v${e.version}`;
    const st = PROTO_STATUS_LABELS[e.status] || e.status || '';
    const actions = [];
    actions.push(`<button class="btn tiny" type="button" data-proto-action="select" data-key="${esc(key)}">查看模型</button>`);
    if (e.status === 'approved') actions.push(`<button class="btn tiny on" type="button" data-proto-action="import-copy" data-id="${esc(e.id)}" data-version="${esc(e.version)}">领到本工程</button>`);
    if (e.status === 'approved' && isMechanismKind(e.kind)) actions.push(`<button class="btn tiny on" type="button" data-proto-action="join-level" data-id="${esc(e.id)}" data-version="${esc(e.version)}">加入本关…</button>`);
    if (e.status === 'candidate') {
      actions.push(`<button class="btn tiny on" type="button" data-proto-action="approve" data-id="${esc(e.id)}" data-version="${esc(e.version)}">通过入册</button>`);
      actions.push(`<button class="btn tiny ghost" type="button" data-proto-action="rework" data-id="${esc(e.id)}" data-version="${esc(e.version)}">退回修改</button>`);
    }
    return `<article class="proto-card${previewKey === key ? ' on' : ''}" data-proto-entry="${esc(e.id)}@v${esc(e.version)}">
      <div class="proto-card-head"><b>${esc(e.name || e.id)}</b><span class="proto-kind">${esc(protoKindLabel(e.kind))}</span><span class="proto-badge st-${esc(e.status)}">${esc(st)}</span><span class="proto-ver">v${esc(e.version)}</span></div>
      <div class="proto-meta">编号 ${esc(e.id)} · 测试关卡 ${esc(e.testLevel || '未填')}${e.reworkReason ? ` · 退回原因：${esc(e.reworkReason)}` : ''}</div>
      ${e.note ? `<div class="proto-note">备注：${esc(e.note)}</div>` : ''}
      <details class="proto-details"><summary>说明文档、实测值、参数与部件</summary>
        <div class="proto-kv"><b>实测值</b>${unitText(e.measurements, ['name', 'value', 'note'])}</div>
        <div class="proto-kv"><b>可调参数</b>${unitText(e.params, ['name', 'value', 'note'])}</div>
        <div class="proto-kv"><b>玩法拆分部件</b>${unitText(e.parts, ['name', 'role', 'note'])}</div>
        <div class="proto-doc"><b>说明文档</b><div>${e.docText ? esc(e.docText).replace(/\n/g, '<br>') : '<span class="muted">还没有说明文档内容</span>'}</div></div>
      </details>
      <div class="proto-actions">${actions.join('')}</div>
    </article>`;
  }
  function copyCard(c) {
    const up = (data.updates || []).find((u) => u.copyId === c.id);
    const key = `C:${c.id}`;
    const badges = [];
    if (c.modified) badges.push('<span class="proto-badge st-warn">本工程已改</span>');
    if (c.preserved) badges.push('<span class="proto-badge st-preserved">本工程改版留档</span>');
    if (up) badges.push(`<span class="proto-badge st-update">母版有新版 v${esc(up.toVersion)}</span>`);
    const actions = [`<button class="btn tiny" type="button" data-proto-action="select" data-key="${esc(key)}">查看模型</button>`];
    if (!c.preserved) actions.push(`<button class="btn tiny on" type="button" data-proto-action="use-copy" data-id="${esc(c.id)}">用它摆放 / 关联需求</button>`);
    if (up && !c.preserved) {
      if (c.modified) {
        actions.push(`<button class="btn tiny" type="button" data-proto-action="switch-preserve" data-id="${esc(c.id)}" data-version="${esc(up.toVersion)}">留存改版并换新版</button>`);
        actions.push(`<button class="btn tiny ghost" type="button" data-proto-action="switch-discard" data-id="${esc(c.id)}" data-version="${esc(up.toVersion)}">放弃改版换新版</button>`);
      } else actions.push(`<button class="btn tiny" type="button" data-proto-action="switch-clean" data-id="${esc(c.id)}" data-version="${esc(up.toVersion)}">换母版新版</button>`);
    }
    return `<article class="proto-card${previewKey === key ? ' on' : ''}" data-proto-copy="${esc(c.id)}">
      <div class="proto-card-head"><b>${esc(c.name || c.id)}</b><span class="proto-kind">${esc(protoKindLabel(c.kind))}</span>${badges.join('')}<span class="proto-ver">${esc(c.id)}</span></div>
      <div class="proto-meta">来源母版 ${esc((c.source || {}).id || '—')} v${esc((c.source || {}).version || '—')}</div>
      <div class="proto-actions">${actions.join('')}</div>
    </article>`;
  }
  function placementRows() {
    const doc = getDoc(); const b = protoBlock(doc || {});
    if (!doc) return '<div class="muted">打开一个关卡后，才能把原型摆进本关。</div>';
    if (!b.placements.length) return '<div class="muted">本关还没有摆放。</div>';
    return b.placements.map((p) => {
      const c = (data.copies || []).find((x) => x.id === p.copyId);
      const need = b.needs.find((n) => n.id === p.needId);
      const st = mechanismStatusOf(p, null);
      const specs = mechanismParamSpecs(c);
      const paramText = Object.keys(p.params || {}).length
        ? Object.entries(p.params || {}).map(([k, v]) => `${k}=${v}`).join(' · ') : '默认';
      const states = mechanismStates(c);
      return `<div class="proto-placement" data-proto-placement="${esc(p.id)}">
        <b>${esc(p.id)}</b> ${c ? esc(c.name || c.id) : `<span class="muted small">${esc(missingCopyText(p.copyId))}</span>`}${p.partId ? ` · 部件 ${esc(p.partId)}` : ' · 整组'}${need ? ` · 需求 ${esc(need.id)} ${esc(need.name)}` : ''}
        <span class="muted">位置 (${(p.pos || []).map((v) => Number(v).toFixed(2)).join(', ')}) · 朝向 </span>
        <input type="number" class="pp-yaw" data-proto-yaw="${esc(p.id)}" value="${esc(p.yaw || 0)}" step="1" aria-label="摆放朝向" />°
        <button class="btn tiny" type="button" data-proto-action="update-placement-yaw" data-id="${esc(p.id)}">改朝向</button>
        <button class="btn tiny" type="button" data-proto-action="select" data-key="P:${esc(p.id)}">查看</button>
        <button class="btn tiny" type="button" data-proto-action="focus-placement" data-id="${esc(p.id)}">在白盒里看（控制箭头）</button>
        <button class="btn tiny ghost" type="button" data-proto-action="remove-placement" data-id="${esc(p.id)}">移除</button>
        <div class="proto-meta">状态：${esc(st.label)} · 初始状态：${states.length ? `<select data-proto-initial="${esc(p.id)}" aria-label="这一处的初始状态">${states.map((s) => `<option value="${esc(s.value)}"${String(p.initialState) === String(s.value) ? ' selected' : ''}>${esc(s.label || s.value)}</option>`).join('')}</select>` : esc(p.initialState || '未选')} · 参数：${esc(paramText)} · 控制：${esc((p.controls || []).join('、') || '无')}${specs.length ? ` <button class="btn tiny" type="button" data-proto-action="edit-params" data-id="${esc(p.id)}">改这一处的参数…</button>` : ''}<button class="btn tiny${p.tested ? ' on' : ''}" type="button" data-proto-action="toggle-tested" data-id="${esc(p.id)}">${p.tested ? '✓ 你实测通过' : '记你实测通过'}</button></div>
      </div>`;
    }).join('');
  }
  function placeForm() {
    const doc = getDoc();
    if (!doc || !placingCopyId) return '';
    const copies = (data.copies || []).filter((c) => c && c.kind !== 'ability' && !c.preserved);
    const c = copies.find((x) => x.id === placingCopyId);
    if (!c) return '';
    selectedCopyId = c.id;
    const parts = Array.isArray(c.local && c.local.parts) ? c.local.parts : [];
    const needs = protoBlock(doc).needs.filter((n) => n.kind === c.kind);
    return `<div class="proto-placebox" data-proto-placebox="${esc(c.id)}">
      <b>摆放 / 关联：${esc(c.name || c.id)}</b>${c.modified ? ' <span class="proto-badge st-warn">本工程改版</span>' : ''}
      <div class="proto-form-row">
        <label>部件 <select id="protoPlacePart"><option value="">整套 / 组合</option>${parts.map((p) => `<option value="${esc(p.id || p.name || '')}">${esc(p.name || p.id || p.role || '部件')}${p.role ? ` · ${esc(p.role)}` : ''}</option>`).join('')}</select></label>
        <label>关联需求 <select id="protoPlaceNeed"><option value="">不挂具体需求（也算本关摆放）</option>${needs.map((n) => `<option value="${esc(n.id)}"${placementNeedId === n.id ? ' selected' : ''}>${esc(n.id)} · ${esc(n.name)}</option>`).join('')}</select></label>
      </div>
      <div class="proto-form-row"><label>X <input id="protoPlaceX" type="number" value="0" step="0.1" /></label><label>Y <input id="protoPlaceY" type="number" value="0" step="0.1" /></label><label>Z <input id="protoPlaceZ" type="number" value="0" step="0.1" /></label><label>朝向° <input id="protoPlaceYaw" type="number" value="0" step="5" /></label></div>
      <button class="btn tiny on" type="button" data-proto-action="add-placement">加入本关摆放</button>
      <span class="muted small">类型为“${esc(protoKindLabel(c.kind))}”；角色能力不摆场景物件。</span>
    </div>`;
  }

  function render() {
    if (!open) { root.classList.add('hidden'); root.innerHTML = ''; if (viewer) { viewer.dispose(); viewer = null; } return; }
    root.classList.remove('hidden');
    if (viewer) { viewer.dispose(); viewer = null; }
    const oldList = root.querySelector('.proto-listpane');
    const oldView = root.querySelector('.proto-viewpane');
    const keepList = oldList ? oldList.scrollTop : 0;
    const keepView = oldView ? oldView.scrollTop : 0;
    const d = data || {};
    const library = d.library && d.library.ok ? d.library : null;
    // 3b-2：母版列表去掉内置 5 个机关；「已入册 N · 待你验收 M」按过滤后的 entries 算。
    const entries = library ? visibleEntries(d) : [];
    const copies = d.copies || [];
    fitPreviewKey();
    const info = previewInfo();
    const projectDir = getProjectDir();
    const approvedCount = entries.filter((e) => e.status === 'approved').length;
    const candidateCount = entries.filter((e) => e.status === 'candidate').length;
    // 3b-2 返修：过滤后 0 条时区分「母版库真的空」与「有条目、全是内置机关被隐藏」——计数一个字不动，只换空态文案。
    const libraryHiddenEmpty = Boolean(library) && entries.length === 0 && (((library.entries) || []).length >= 1);
    const libraryEmptyText = libraryHiddenEmpty
      ? '母版原型库里目前只有内置机关，它们不在这里列。内置机关随关卡白盒 skill 自带，不需要从母版库领取。'
      : '母版库还是空的。先有具体原型任务，再按六步登记和开发。';
    root.innerHTML = `<div class="proto-shell" role="dialog" aria-modal="true" aria-label="原型库">
      <header class="proto-header"><div><h2>原型工坊 · 原型库</h2><div class="muted">母版在 templateProject 里；这里看原型、审批、领取到本工程，并把拆好的部件摆进本关。</div></div>
        <button class="btn ghost" type="button" data-proto-action="close">关闭</button></header>
      <div class="proto-pathbar">
        <label for="protoPathInput">母版原型库位置</label>
        <input id="protoPathInput" type="text" value="${esc(d.libraryDir || '')}" placeholder="还没有指定；请填 templateProject 里原型库的完整位置" />
        <button class="btn tiny on" type="button" data-proto-action="save-path">设为当前工程用</button>
        <button class="btn tiny" type="button" data-proto-action="create-library">按规范创建空库…</button>
      </div>
      <div class="proto-pathhint">不知道位置时先告诉我 UE 引擎与工程位置，我来确认；不会自己猜别的工程。新建母版库必须先经你同意并确认位置。</div>
      ${loading ? '<div class="muted">读取中…</div>' : error ? `<div class="pc-state bad">${esc(error)}</div>` : `
      <div class="proto-columns">
        <div class="proto-listpane">
          <section><h3>母版原型库 <span class="muted">已入册 ${approvedCount} · 待你验收 ${candidateCount}</span></h3>
            ${library ? (entries.length ? entries.map(libraryCard).join('') : `<div class="muted">${libraryEmptyText}</div>`) : `<div class="muted">${esc(d.error || '还没有指定母版原型库位置')}</div>`}
          </section>
          ${copiesSectionHtml()}
        </div>
        <aside class="proto-viewpane">
          <h3 id="protoPreviewTitle">${info ? esc(info.name) : '三维查看'}</h3>
          <div id="protoPreviewHost" class="proto-preview-host"><div class="muted">选一个模型后在这里查看；拖动旋转视角，滚轮缩放。</div></div>
          <div class="proto-yaw-note">预览不修改模型；摆放的朝向在下面填写并保存。</div>
          <div id="protoPlaceFormSlot">${placeForm()}</div>
          <h3>本关摆放 <span class="muted">${protoBlock(getDoc() || {}).placements.length} 处</span></h3>
          <div class="proto-placements">${placementRows()}</div>
          ${getDoc() ? '' : '<div class="muted small">机关需求在“开发项检查 → 机关 / 角色能力”里登记。</div>'}
        </aside>
      </div>`}
      ${projectDir ? `<div class="proto-foot muted">当前工程：${esc(projectDir)}</div>` : ''}
    </div>`;
    if (error && !library) {
      // 没有库时仍可设置路径；错误已经显示在头部之下。
    }
    showPreview(info);
    const newList = root.querySelector('.proto-listpane');
    const newView = root.querySelector('.proto-viewpane');
    if (newList && oldList) newList.scrollTop = keepList;
    if (newView && oldView) newView.scrollTop = keepView;
  }

  async function openWith(key, needId) {
    open = true; error = ''; view = 'library';
    placingCopyId = '';
    if (key) previewKey = key;
    if (needId) placementNeedId = needId;
    root.classList.remove('hidden');
    root.innerHTML = '<div class="proto-shell proto-loading">正在读取原型库…</div>';
    await refresh(); render();
  }
  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-proto-action]');
    if (!btn) {
      const card = e.target.closest('.proto-card');
      if (card) selectCard(card);
      return;
    }
    const act = btn.dataset.protoAction;
    const projectDir = getProjectDir();
    if (act === 'close') { open = false; render(); return; }
    if (act === 'save-path') {
      const val = (root.querySelector('#protoPathInput') || {}).value || '';
      const res = await api.prototypesSetLibraryPath({ projectDir, libraryPath: val });
      if (res && res.ok) { data = res; if (onState) onState(data); loading = false; error = ''; toast('已设为当前工程的原型库位置', 'ok'); render(); }
      else toastResult(res);
      return;
    }
    if (act === 'create-library') {
      const val = (root.querySelector('#protoPathInput') || {}).value || '';
      if (!window.confirm('将按规范在这个位置创建一个空的母版原型库。位置确认无误吗？')) return;
      const res = await api.prototypesCreateLibrary({ projectDir, libraryDir: val, confirmed: true });
      if (toastResult(res, '原型库已创建')) {
        const set = await api.prototypesSetLibraryPath({ projectDir, libraryPath: val });
        if (set && set.ok) { data = set; if (onState) onState(data); loading = false; error = ''; render(); }
      }
      return;
    }
    if (act === 'select') {
      const card = btn.closest('.proto-card');
      if (card) selectCard(card);
      else { previewKey = btn.dataset.key || ''; showSelectedPreview(); }
      return;
    }
    if (act === 'approve') {
      const res = await api.prototypesDecide({ libraryDir: data.libraryDir, id: btn.dataset.id, version: Number(btn.dataset.version), action: 'approve', expectSha: data.library && data.library.sha });
      if (toastResult(res, '已依据你的点按通过入册')) { await refresh(); render(); } return;
    }
    if (act === 'rework') {
      const reason = window.prompt('退回原因（可留空）', '需要修改');
      if (reason === null) return;
      const res = await api.prototypesDecide({ libraryDir: data.libraryDir, id: btn.dataset.id, version: Number(btn.dataset.version), action: 'rework', reason, expectSha: data.library && data.library.sha });
      if (toastResult(res, '已退回修改')) { await refresh(); render(); } return;
    }
    if (act === 'import-copy') {
      selectCard(btn.closest('.proto-card'));
      const res = await api.prototypesImportCopy({ projectDir, libraryDir: data.libraryDir, id: btn.dataset.id, version: Number(btn.dataset.version) });
      if (toastResult(res, '已领到本工程，成为本工程副本')) {
        await applyImportedCopy();
      }
      return;
    }
    if (act === 'join-level') {
      selectCard(btn.closest('.proto-card'));
      const doc = getDoc(); if (!doc) { toast('先打开一个关卡', 'bad'); return; }
      const entry = ((data.library && data.library.entries) || []).find((e) => e.id === btn.dataset.id && String(e.version) === String(btn.dataset.version));
      if (!entry) { toast('原型库里找不到这一版', 'bad'); return; }
      if (entry.status !== 'approved') { toast('只有已入册的原型才能加入本关', 'bad'); return; }
      let copyId = '';
      const same = (data.copies || []).find((c) => c.source && c.source.id === entry.id
        && Number(c.source.version) === Number(entry.version) && !c.preserved);
      if (same) copyId = same.id;
      else {
        const res = await api.prototypesImportCopy({ projectDir, libraryDir: data.libraryDir, id: entry.id, version: Number(entry.version) });
        if (!toastResult(res, '已领到本工程')) return;
        copyId = res.copyId;
      }
      // 2026-12-29 用户定：点「加入本关…」自动登记原型需求，不用先去「开发项检查 → 原型需求」手动建卡。
      const copiesNow = [...(data.copies || [])];
      if (!copiesNow.some((c) => c.id === copyId)) copiesNow.push({ id: copyId, source: { id: entry.id, version: Number(entry.version) } });
      const plan = joinProtoNeedPlan(getDoc(), { kind: entry.kind, name: entry.name, copyId, sourceId: entry.id, copies: copiesNow });
      if (!plan.ok) { toast(plan.reason || '加入没有成功', 'bad'); return; }
      let needId = plan.needId;
      if (plan.action === 'choose') {
        const answer = window.prompt('要绑到哪张已有的原型需求？输入编号：\n' + plan.choices.map((n) => `${n.id} · ${n.name}`).join('\n'), plan.choices[0].id);
        if (answer === null) return;
        const chosen = plan.choices.find((n) => n.id === String(answer).trim());
        if (!chosen) { toast('没有这张原型需求', 'bad'); return; }
        needId = chosen.id;
      }
      const out = editDoc((d) => (plan.action === 'create'
        ? addProtoNeed(d, { kind: entry.kind, name: plan.name, copyId })
        : updateProtoNeed(d, needId, { copyId })));
      if (out && out.ok) {
        const b = protoBlock(getDoc());
        const card = plan.action === 'create' ? out.need : b.needs.find((n) => n.id === needId);
        const label = card ? `${card.id} ${card.name || ''}`.trim() : needId;
        if (plan.action === 'create') toast(`已加入本关：${label}（已自动登记原型需求；设计内容待补）`, 'ok');
        else toast(`已加入本关：${label} ← ${entry.name}（白盒『机关』类里可以摆了）`, 'ok');
        await applyImportedCopy();
      }
      else toast((out && (out.reason || out.error)) || '加入没有成功', 'bad');
      return;
    }
    if (act === 'use-copy') {
      selectedCopyId = btn.dataset.id || '';
      placingCopyId = selectedCopyId;
      const c = (data.copies || []).find((x) => x.id === selectedCopyId);
      previewKey = `C:${selectedCopyId}`;
      const doc = getDoc();
      const needs = c && doc ? protoBlock(doc).needs.filter((n) => n.kind === c.kind) : [];
      placementNeedId = needs.length === 1 ? needs[0].id : '';
      render();
      const box = root.querySelector('.proto-placebox'); if (box && box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
      if (c && c.kind === 'ability') toast('角色能力不摆场景物件：到“开发项检查 → 角色能力”把本关需求关联到它', '');
      else if (c && c.kind === 'gameplay') toast('玩法机关模型已按玩法拆好部件，可在右侧选整套或单个部件摆放', '');
      return;
    }
    if (act === 'add-placement') {
      const doc = getDoc(); if (!doc) { toast('先打开一个关卡', 'bad'); return; }
      const val = (id) => (root.querySelector('#' + id) || {}).value;
      const out = editDoc((d) => addProtoPlacement(d, {
        copyId: selectedCopyId || btn.closest('[data-proto-placebox]').dataset.protoPlacebox,
        needId: val('protoPlaceNeed') || placementNeedId || '', partId: val('protoPlacePart') || '',
        pos: [Number(val('protoPlaceX')), Number(val('protoPlaceY')), Number(val('protoPlaceZ'))], yaw: Number(val('protoPlaceYaw') || 0),
      }));
      if (out && out.ok) { placementNeedId = ''; toast(`已加入本关摆放 ${out.placement.id}`, 'ok'); render(); }
      else toast((out && (out.reason || out.error)) || '摆放没有加上', 'bad');
      return;
    }
    if (act === 'update-placement-yaw') {
      const id = btn.dataset.id; const input = root.querySelector(`[data-proto-yaw="${id}"]`);
      const out = editDoc((d) => updateProtoPlacement(d, id, { yaw: Number(input && input.value) }));
      if (out && out.ok) { toast('已更新摆放朝向', 'ok'); render(); } else toast((out && (out.reason || out.error)) || '朝向没有保存', 'bad');
      return;
    }
    if (act === 'remove-placement') {
      const out = editDoc((d) => removeProtoPlacementWithDoor(d, btn.dataset.id));
      if (out && out.ok) { toast('已移除这项摆放', ''); render(); } else toast((out && (out.reason || out.error)) || '移除没有成功', 'bad');
      return;
    }
    if (act === 'toggle-tested') {
      const p = protoBlock(getDoc() || {}).placements.find((x) => x.id === btn.dataset.id);
      if (!p) return;
      if (!p.tested && !window.confirm('只在你自己亲手跑过、满意之后才点。确定这一处已实测通过吗？')) return;
      const out = editDoc((d) => updateProtoPlacement(d, btn.dataset.id, { tested: !p.tested }));
      if (out && out.ok) { toast(!p.tested ? '已记这一处「你实测通过」' : '已撤掉实测通过的标记', 'ok'); render(); }
      else toast((out && (out.reason || out.error)) || '没有保存', 'bad');
      return;
    }
    if (act === 'focus-placement') {
      if (typeof ctx.onFocusPlacement === 'function') ctx.onFocusPlacement(btn.dataset.id);
      return;
    }
    if (act === 'edit-params') {
      const p = protoBlock(getDoc() || {}).placements.find((x) => x.id === btn.dataset.id);
      if (!p) return;
      const copy = (data.copies || []).find((x) => x.id === p.copyId);
      const specs = copy ? mechanismParamSpecs(copy) : [];
      const answer = window.prompt('填这一处的参数（只写 JSON 对象；可用参数：' + specs.map((s) => `${s.key} ${s.name || ''} ${s.min ?? ''}~${s.max ?? ''}`).join('；') + '）', JSON.stringify(p.params || {}));
      if (answer === null) return;
      let params;
      try { params = JSON.parse(answer || '{}'); } catch { toast('参数不是合法的 JSON 对象', 'bad'); return; }
      if (!params || typeof params !== 'object' || Array.isArray(params)) { toast('参数应是 { 参数名: 数值 }', 'bad'); return; }
      const problems = mechanismPlacementProblems({ ...p, params }, copy);
      if (problems.length) { toast(problems.join('；'), 'bad'); return; }
      const out = editDoc((d) => updateProtoPlacement(d, p.id, { params }));
      if (out && out.ok) { toast('已保存这一处的参数', 'ok'); render(); }
      else toast((out && (out.reason || out.error)) || '没有保存', 'bad');
      return;
    }
    if (act === 'switch-clean' || act === 'switch-preserve' || act === 'switch-discard') {
      if (act === 'switch-discard' && !window.confirm('这会放弃当前副本的本地改动，换为母版新版。确定吗？')) return;
      const res = await api.prototypesSwitchCopy({ projectDir, libraryDir: data.libraryDir, copyId: btn.dataset.id, version: Number(btn.dataset.version), force: act !== 'switch-clean', preserve: act === 'switch-preserve' });
      if (toastResult(res, act === 'switch-preserve' ? '原改版已留档，并已换用母版新版' : '已换用母版新版')) { await refresh(); render(); } return;
    }
  });
  root.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-proto-initial]');
    if (!sel) return;
    const id = sel.dataset.protoInitial;
    const out = editDoc((d) => updateProtoPlacement(d, id, { initialState: sel.value }));
    if (out && out.ok) { toast('已保存这一处的初始状态', 'ok'); render(); }
    else toast((out && (out.reason || out.error)) || '初始状态没有保存', 'bad');
  });
  return {
    open: openWith,
    refresh: async () => { const r = await refresh(); if (open) render(); return r; },
    render: () => { if (open) render(); },
    getState,
    closeOverlay: () => { open = false; render(); },
  };
}

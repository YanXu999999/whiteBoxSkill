// 内嵌 drawio 的桥：工作台要按楼层切图层，但 embed 协议没有图层动作，
// 所以把我们自己的脚本注入 drawio 页面（主进程伺服 index.html 时插一行 <script>）。
//
// 宿主 → 这里：{lw:'layers:set', show:['1F'], current:'1F'}
//              {lw:'layers:list'} / {lw:'layers:add', name:'3F'} / {lw:'layers:window'} / {lw:'hello', floors:[{name:'1F'}]}
// 这里 → 宿主：{lw:'layers', layers:[{id,name,visible}], current:'1F', note:''}
//              {lw:'bridge', ready:true}
// 图层就是 mxCell（parent 是 root），显隐用 model.setVisible，当前编辑层用 graph.setDefaultParent；
// 都是 drawio 自己 LayersWindow 用的同一套 mxGraph API。
//
// 图层只放楼层：名字固定 1F / 2F / 3F…，位置也固定（drawio 图层窗口从上到下 = 1F / 2F / 3F）。
// 「总览」不是一层，它只是「所有层同时可见」这个看法 —— 图上不该有一层叫总览。
//
// 用户直接在 drawio 的「图层」窗口里删层 / 拖动层级 / 加层时，名字按位置重排：
// 删掉中间的层不留空号（1F/2F/3F 删 2F → 3F 改名 2F），拖上去名字跟着位置换。
// 桥盯 model 的 CHANGE（图层窗口的删 / 拖 / 加都走 model），重排后回报宿主刷新左栏；
// 改值是静默的（valueForCellChanged，不建 undo 记录）—— 删层 / 拖层的撤销会再触发一次重排。
(function () {
  var state = {
    ui: null, ready: false, error: '', watchModel: null, layerIds: '', layerSig: '', busy: 0,
    layerNames: {}, layerVis: {},
    // 概括图组件的同步数据：flow 节点（名称 / 高度区间 / 图层）、区域（名称 / 高度）、比例尺、区间带
  sync: { scale: 10, nodes: {}, areas: {}, markers: {}, scenes: {}, bands: [], remap: {} },
    syncing: false, contentModel: null, renameTimer: 0, suppressRenameUntil: 0,
    overlay: null, measureTimer: 0, measureHooked: false, conceptItemTimer: 0,
    // 不规则形状：画轮廓草稿 / 顶点拖拽 / 预览与手柄那一层的 DOM 引用
    polyDraw: null, polyHandleDrag: null, shapeHost: null, shapeSvg: null, shapeHandles: null,
  };

  // 流程图不带图层（iframe 带 noLayers=1）：把 drawio 自带的「图层」整个关掉——窗口不出现，
  // Ctrl+Shift+L 与「绘图 → 图层」菜单都打不开。概括鸟瞰图照旧（楼层条要按层切可见性）。
  var noLayers = /[?&]noLayers=1(?:&|$)/.test(String(location.search || ''));

  /** ① 快捷键：drawio 的 keyHandler 挂在画布上（冒泡阶段），在 window 捕获阶段先拦下来。 */
  function blockLayersShortcut() {
    window.addEventListener('keydown', function (event) {
      if (!event || !(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return;
      var key = String(event.key || '').toLowerCase();
      if (key !== 'l' && event.keyCode !== 76) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  /** ③ 顶栏页签的功能键（F1~F5）：焦点在编辑器里时宿主窗口收不到键盘，桥拦下来转给宿主。
   *  顺带吃掉 drawio 自己的 F1（它会弹出快捷键帮助），让 F1 只切「内容设计」。 */
  function forwardTabKeys() {
    window.addEventListener('keydown', function (event) {
      if (!event || event.ctrlKey || event.metaKey || event.altKey) return;
      var key = String(event.key || '').toUpperCase();
      if (key === 'F1' || key === 'F2' || key === 'F3' || key === 'F4' || key === 'F5') {
        event.preventDefault();
        event.stopPropagation();
        post({ lw: 'host:key', key: key });
        return;
      }
      // 气泡图 / 分屏里按 ~（Esc 下面那个键；键盘可能报 ` 或 Backquote）：切 通道 / 流程。
      // ~ 本身是 Shift 组合，所以这条要排在 Shift 过滤之前。输入框里不拦。
      var rawKey = String(event.key || '');
      if (noLayers && (rawKey === '~' || rawKey === '`' || event.code === 'Backquote')) {
        var tildeTarget = event.target || {};
        var tildeTag = String(tildeTarget.tagName || '').toUpperCase();
        if (tildeTag === 'INPUT' || tildeTag === 'TEXTAREA' || tildeTag === 'SELECT' || tildeTarget.isContentEditable) return;
        event.preventDefault();
        event.stopPropagation();
        post({ lw: 'host:key', key: '~' });
        return;
      }
      // 流程图页签里的 1 / 2 / 3：流程图 / 气泡图 / 分屏。输入框里打字不拦。
      if (!noLayers || event.shiftKey) return;
      var plain = String(event.key || '');
      if (plain !== '1' && plain !== '2' && plain !== '3') return;
      var target = event.target || {};
      var tag = String(target.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
      event.preventDefault();
      event.stopPropagation();
      post({ lw: 'host:key', key: plain });
    }, true);
  }

  /** ② 菜单：「图层」是从 Menus 拼出来的（最小界面在「绘图」菜单里，菜单点开时才拼），
   *  把 'layers' 这一项滤掉。等 Menus 落盘再做，不影响用户点开时已拼好的其他项。 */
  var menusPatched = false;
  /** 流程图里连 drawio 自己「打开图层窗口」的动作也关掉：桥没抓到实例时，
   *  drawio 在 fileLoaded 里仍会 showLayersDialog() 开出一个空的「背景」层窗口。 */
  var layersDialogPatched = false;
  function patchLayersDialog() {
    var proto = window.EditorUi && window.EditorUi.prototype;
    if (!proto || typeof proto.showLayersDialog !== 'function') return false;
    if (proto.__lwNoLayersDialog) { layersDialogPatched = true; return true; }
    proto.showLayersDialog = function () { /* 流程图不带图层 */ };
    proto.__lwNoLayersDialog = true;
    layersDialogPatched = true;
    return true;
  }

  function patchMenus() {
    var MenusCtor = window.Menus;
    if (!MenusCtor || !MenusCtor.prototype) return false;
    var proto = MenusCtor.prototype;
    if (typeof proto.addMenuItems === 'function') {
      var addMenuItems = proto.addMenuItems;
      proto.addMenuItems = function (menu, items, parent) {
        var list = items;
        if (Array.isArray(list) && list.indexOf('layers') >= 0) {
          list = list.filter(function (name) { return name !== 'layers'; });
        }
        if (arguments.length > 2) return addMenuItems.call(this, menu, list, parent);
        return addMenuItems.call(this, menu, list);
      };
    }
    if (typeof proto.addMenuItem === 'function') {
      var addMenuItem = proto.addMenuItem;
      proto.addMenuItem = function (menu, item, parent) {
        if (item === 'layers') return null;
        return addMenuItem.apply(this, arguments);
      };
    }
    menusPatched = true;
    return true;
  }

  function installNoLayers() {
    blockLayersShortcut();
    if (patchLayersDialog()) { /* 已经能抓到 EditorUi 了 */ }
    else {
      var dialogTimer = setInterval(function () {
        if (patchLayersDialog()) clearInterval(dialogTimer);
      }, 50);
      setTimeout(function () { clearInterval(dialogTimer); }, 30000);
    }
    if (patchMenus()) return;
    var timer = setInterval(function () {
      if (patchMenus()) clearInterval(timer);
    }, 50);
    setTimeout(function () { clearInterval(timer); }, 30000);
  }

  function post(message) {
    try { window.parent.postMessage(JSON.stringify(message), '*'); } catch (e) { /* 忽略 */ }
  }

  /** 画布底板固定 #111318（与导出 SVG 同底色，流程图 / 概括图一致）。
   *  draw.io 深色模式会把深色 background 按「深色反成浅色」显示，只带 background="#111318" 的旧图
   *  在内嵌编辑器里会变成一块浅灰底；这里直接压住页面那一层的底色，跟图里写没写 background 无关。
   *  只改显示：保存时写回的还是图自己的 XML。 */
  function installPageBackground() {
    // 新流程图（noLayers）的 order 布局跟工作台深浅：浅色页用暖纸底，深色页仍是原来的 #111318。
    // 概括图 / 旧图保持原来的深底，不受流程图改动影响。
    var darkPage = !/[?&]dark=0(?:&|$)/.test(String(location.search || ''));
    var pageBg = noLayers && !darkPage ? '#F6F1E8' : '#111318';
    var css = '.geBackgroundPage{background-color:' + pageBg + ' !important;}';
    function inject() {
      if (!document.head) return false;
      var style = document.createElement('style');
      style.id = 'lw-page-bg';
      style.textContent = css;
      document.head.appendChild(style);
      return true;
    }
    if (inject()) return;
    var timer = setInterval(function () { if (inject()) clearInterval(timer); }, 20);
    setTimeout(function () { clearInterval(timer); }, 15000);
  }

  function graph() { return state.ui && state.ui.editor ? state.ui.editor.graph : null; }

  function layerCells() {
    var g = graph();
    if (!g) return [];
    var model = g.getModel();
    var root = model.getRoot();
    var out = [];
    for (var i = 0; i < model.getChildCount(root); i += 1) {
      var cell = model.getChildAt(root, i);
      if (cell && cell.getId && cell.getId() !== '__lw_none') out.push(cell);
    }
    return out;
  }

  function nameOf(cell) {
    var g = graph();
    var text = '';
    try { text = g.getModel().getValue(cell) || ''; } catch (e) { text = ''; }
    return String(text).replace(/<[^>]*>/g, '').trim();
  }

  function listLayers() {
    var g = graph();
    if (!g) return [];
    var model = g.getModel();
    return layerCells().map(function (cell) {
      return {
        id: cell.getId(),
        name: nameOf(cell),
        visible: Boolean(model.isVisible(cell)),
        // 这一层里有多少内容 cell：宿主删层时据此判断「空层」与要级联删掉的白盒对象
        count: model.getChildCount(cell),
      };
    });
  }

  function currentLayer() {
    var g = graph();
    if (!g) return '';
    var parent = g.getDefaultParent();
    return parent && parent.getId && parent.getId() !== '0' ? nameOf(parent) : '';
  }

  // 楼层 = 图层：名字是 NF（1F / 2F / 3F…）。旧版那层「总览」只剩迁移用。
  var FLOOR_RE = /^(\d+)F$/;
  var LEGACY_OVERVIEW = '总览';

  function floorNo(name) {
    var m = FLOOR_RE.exec(String(name == null ? '' : name).trim());
    return m ? parseInt(m[1], 10) : 0;
  }

  function report(note, renames, removed, overview, currentChanged) {
    ensureLayersOverviewInstalled();
    var message = { lw: 'layers', layers: listLayers(), current: currentLayer(), note: note || '' };
    if (renames && renames.length) message.renamed = renames;
    if (removed && removed.length) message.removed = removed;
    if (overview) message.overview = true;
    if (currentChanged) message.currentChanged = true;
    post(message);
  }

  /** 宿主改图层时先挂起「用户在图层面板里动手」的监听：这些改动自己会回报，不用再走一遍重排。 */
  function startLayersBusy() { state.busy = (state.busy || 0) + 1; }

  function endLayersBusy() {
    state.busy = Math.max(0, (state.busy || 0) - 1);
    if (!state.busy) snapshotLayers();
  }

  /** 刷新 drawio 自带的图层面板。改层名是静默写的（不发 model CHANGE），得自己刷一次；
   *  面板没建过就什么都不做，建过但关着也刷（下次打开就是新名字）。 */
  function refreshLayersWindow() {
    try {
      var ui = state.ui;
      var win = ui && ui.actions && ui.actions.layersWindow;
      if (win) installLayersOverview(win);
      if (win && typeof win.refreshLayers === 'function') {
        win.refreshLayers();
        return;
      }
      var mxEventObject = window.mxEventObject;
      if (ui && mxEventObject && typeof ui.fireEvent === 'function') {
        ui.fireEvent(new mxEventObject('layers'));
      }
    } catch (e) { /* 图层面板没开就算了 */ }
  }

  /** 图层窗口里禁止拖拽图层改顺序：把每行 draggable 关掉，并在捕获阶段拦 dragstart / dragover / drop。 */
  function lockLayerDrag(win, list) {
    if (!list) return;
    var rows = list.querySelectorAll('[role="listitem"]');
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      if (row.classList && row.classList.contains('lw-overview-row')) continue;
      row.setAttribute('draggable', 'false');
      row.draggable = false;
    }
    var block = function (event) {
      event.preventDefault();
      event.stopPropagation();
    };
    if (!list.__lwDragLocked) {
      list.addEventListener('dragstart', block, true);
      list.addEventListener('dragover', block, true);
      list.addEventListener('drop', block, true);
      list.__lwDragLocked = true;
    }
    var outer = win && win.window ? win.window.div : null;
    if (outer && !outer.__lwDragLocked) {
      outer.addEventListener('dragstart', block, true);
      outer.addEventListener('dragover', block, true);
      outer.addEventListener('drop', block, true);
      outer.__lwDragLocked = true;
    }
  }

  /** drawio 自带的「图层」窗口里补一行「总览」：不是一层，点它 = 所有楼层同时可见。
   *  窗口自己每次 refreshLayers 都会清空重建，所以包一层 refreshLayers，重建完再把这一行插到最上面。 */
  function addLayersOverviewRow(win) {
    var ui = state.ui;
    if (!ui || !ui.editor || !ui.editor.graph) return;
    if (!win || !win.window || !win.window.div) return;
    var list = win.window.div.querySelector('[role="list"]');
    if (!list) return;
    var old = list.querySelector('.lw-overview-row');
    if (old) old.parentNode.removeChild(old);
    var cells = layerCells();
    var allVisible = cells.length > 0 && cells.every(function (cell) {
      return Boolean(ui.editor.graph.getModel().isVisible(cell));
    });
    var row = document.createElement('div');
    row.className = 'geToolbarContainer lw-overview-row';
    row.setAttribute('role', 'listitem');
    row.setAttribute('title', '总览：不是一层，点它 = 所有楼层同时可见');
    row.style.cssText = 'overflow:hidden;position:relative;height:30px;display:flex;padding:0 8px;'
      + 'align-items:center;justify-content:flex-start;border-width:0 0 1px 0;border-style:solid;'
      + 'white-space:nowrap;cursor:pointer;' + (allVisible ? 'background:rgba(74,163,255,.14);' : '');
    var eye = document.createElement('img');
    eye.className = 'geAdaptiveAsset';
    eye.setAttribute('src', allVisible ? Editor.visibleImage : Editor.hiddenImage);
    eye.setAttribute('alt', '');
    eye.style.width = '16px';
    eye.style.padding = '0 6px 0 0';
    var name = document.createElement('div');
    name.textContent = '总览';
    name.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-right:4px;'
      + 'padding:4px;flex-grow:1;';
    var tag = document.createElement('span');
    tag.textContent = '全部层';
    tag.style.cssText = 'font-size:10px;opacity:.55;letter-spacing:.04em;';
    row.appendChild(eye);
    row.appendChild(name);
    row.appendChild(tag);
    row.addEventListener('click', function () {
      applyVisibility(null, currentLayer(), true);
    });
    list.insertBefore(row, list.firstChild);
    lockLayerDrag(win, list);
    // drawio 重建图层列表时可能绕过 refreshLayers（比如直接清空 list）：盯一眼，丢了就补回来
    if (!list.__lwOverviewObserver && typeof MutationObserver === 'function') {
      list.__lwOverviewObserver = new MutationObserver(function () {
        lockLayerDrag(win, list);
        if (list.querySelector('.lw-overview-row')) return;
        setTimeout(function () {
          if (!list.querySelector('.lw-overview-row')) addLayersOverviewRow(win);
        }, 0);
      });
      list.__lwOverviewObserver.observe(list, { childList: true });
    }
  }

  function installLayersOverview(win) {
    if (noLayers) return win;
    if (!win || win.__lwOverviewPatched) {
      if (win && win.window) addLayersOverviewRow(win);
      return win;
    }
    if (typeof win.refreshLayers !== 'function') return win;
    var original = win.refreshLayers;
    win.refreshLayers = function () {
      var out = original.apply(this, arguments);
      try { addLayersOverviewRow(win); } catch (e) { /* 窗口结构变了就算了 */ }
      return out;
    };
    win.__lwOverviewPatched = true;
    try { addLayersOverviewRow(win); } catch (e) { /* 还没建好 DOM */ }
    return win;
  }

  /** drawio 的图层窗口是它在 fileLoaded 里自己开的（比桥挂监听晚），所以轮询等它出现再补「总览」行。 */
  function ensureLayersOverviewInstalled() {
    if (noLayers) return;
    var ui = state.ui;
    if (!ui || !ui.actions || !ui.actions.layersWindow) return;
    installLayersOverview(ui.actions.layersWindow);
  }

  /** 切层显隐会触发 view.validate；drawio 有时把 scroll 打回 0，画布看起来一片空白。
   *  当场放回一次，再等 view 重算完放回两次（scrollWidth 短暂变 0 会把 scrollLeft 夹回 0）。 */
  function restoreScrollSoon(g, left, top) {
    var apply = function () {
      try {
        if (!g || !g.container) return;
        g.container.scrollLeft = left;
        g.container.scrollTop = top;
      } catch (e) { /* 容器没了就算了 */ }
    };
    apply();
    setTimeout(apply, 60);
    setTimeout(apply, 300);
  }

  /** drawio 图层窗口的眼睛走 graph.setLayersVisible；包一层，藏层 / 显层都不要把画布滚丢。 */
  function hookScrollPreserve(g) {
    if (!g || g.__lwScrollHooked || typeof g.setLayersVisible !== 'function') return;
    var original = g.setLayersVisible;
    g.setLayersVisible = function () {
      var left = g.container ? g.container.scrollLeft : 0;
      var top = g.container ? g.container.scrollTop : 0;
      var out = original.apply(this, arguments);
      restoreScrollSoon(g, left, top);
      return out;
    };
    g.__lwScrollHooked = true;
  }

  /** 页签可见缩放 / 切页签 / 隐藏期间缩放：宿主用 display:none 把 iframe 容器归零；而容器尺寸变化时
   *  drawio 自己会把内容钉在「绝对屏幕位置」上（vendor 的 sizeDidChange 补偿）。
   *  drawio 又在 extendCanvas 分支里每次 validate() 用页面布局重算 view.translate —— 外部写进去会被立刻覆盖，
   *  写了反而抵消它自己的滚动补偿。所以桥只动滚动条：口径是「scale 不变 + 容器中心对应的模型点不动」。
   *
   *  屏幕坐标 = (模型坐标 + view.translate) * view.scale − container.scrollLeft/Top ⇒
   *  还原：scrollLeft = Math.round((snap.mc.x + tx) * sc - w / 2)，scrollTop 同理。
   *  tx / ty / sc / w / h 每一拍都现读（幂等：重复写同一个目标值不会累加）。
   *  全程只读 drawio 自己的 mxGraph API，不动 vendor/drawio。 */
  var keepView = { snap: null, size: null, pending: false, busyUntil: 0, timer: 0, hooked: false, userAt: 0, anchoring: false, reported: '' };

  /** 容器还有真实尺寸才返回它；返回 null = 现在是隐藏状态（0×0 / 1×1）。 */
  function viewSize(g) {
    if (!g || !g.container) return null;
    var w = g.container.clientWidth || 0;
    var h = g.container.clientHeight || 0;
    if (!(w > 1) || !(h > 1)) return null;
    return { w: w, h: h };
  }

  /** 纯函数：容器中心对应的模型点（快照只记这个，translate / scale / 尺寸都从现场现算）。 */
  function centerModelPoint(w, h, scrollLeft, scrollTop, sc, tx, ty) {
    return {
      x: (w / 2 + scrollLeft) / sc - tx,
      y: (h / 2 + scrollTop) / sc - ty,
    };
  }

  /** 纯函数：把中心模型点还原成滚动条目标。取整是必须的 —— 浏览器本来就会把 scroll 截断成整数，
   *  先取整可把残差压到 ≤0.5px。 */
  function scrollTarget(mc, sc, tx, ty, w, h) {
    var scale = Number(sc) || 1;
    return {
      left: Math.round((mc.x + tx) * scale - w / 2),
      top: Math.round((mc.y + ty) * scale - h / 2),
    };
  }

  /** 记快照：只记「已落稳」的状态 —— 容器有真实尺寸、不在锚定 / 还原窗口期、也没有待还原的隐藏。 */
  function captureView() {
    var g = graph();
    if (!g || !g.view || !g.view.translate || !g.container) return;
    if (keepView.pending || keepView.anchoring) return; // 待还原 / 正在锚定：中间态不能当基准
    if (Date.now() < keepView.busyUntil) return;        // 锚定 / 还原重放窗口：中间态一律不记
    var size = viewSize(g);
    if (!size) return;
    var scale = Number(g.view.scale) || 1;
    keepView.snap = {
      mc: centerModelPoint(size.w, size.h, g.container.scrollLeft || 0, g.container.scrollTop || 0,
        scale, Number(g.view.translate.x) || 0, Number(g.view.translate.y) || 0),
      scale: scale,
      w: size.w,
      h: size.h,
    };
    keepView.size = size;
    scheduleViewReport();
  }

  /** 取景变了就报给宿主（每 300ms 至多一次，数值取整后没变不报）：
   *  宿主拿它记每张画布「上次看到哪里」，重开工作台 / 换回这份关卡时再还给编辑器。 */
  var viewReportTimer = 0;
  function scheduleViewReport() {
    if (viewReportTimer) return;
    viewReportTimer = setTimeout(function () {
      viewReportTimer = 0;
      var snap = keepView.snap;
      if (!snap || !snap.mc) return;
      var sig = Math.round(snap.mc.x * 100) + ',' + Math.round(snap.mc.y * 100) + ',' + Math.round(snap.scale * 1000);
      if (sig === keepView.reported) return;
      keepView.reported = sig;
      post({ lw: 'view', view: { mc: { x: snap.mc.x, y: snap.mc.y }, scale: snap.scale } });
    }, 300);
  }

  /** 缩放被别处改掉时先复位（实测缩放 / 隐藏期间 drawio 不改 scale，本分支大概率不触发）。 */
  function restoreScale(g, snap) {
    if (!g || !g.view || !snap || !snap.scale) return;
    if ((Number(g.view.scale) || 1) === snap.scale) return;
    try {
      g.view.scale = snap.scale;
      if (typeof g.view.invalidate === 'function') g.view.invalidate();
    } catch (e) { /* 视图没建好就算了 */ }
  }

  /** 只动滚动条：按当前 translate / scale / 尺寸把中心模型点放回容器中心。不写 translate、不调 validate。 */
  function applyTarget(g, snap) {
    try {
      if (!g || !g.view || !g.view.translate || !g.container || !snap || !snap.mc) return false;
      var size = viewSize(g);
      if (!size) return false;
      var target = scrollTarget(snap.mc, Number(g.view.scale) || 1,
        Number(g.view.translate.x) || 0, Number(g.view.translate.y) || 0, size.w, size.h);
      g.container.scrollLeft = target.left;
      g.container.scrollTop = target.top;
      return true;
    } catch (e) { return false; }
  }

  /** 锚定 / 还原窗口：0 / 60 / 250 / 600 / 900ms 各重放一次（容器尺寸可能分几步变，每一拍都按当时的
   *  尺寸 / translate / scale 现算）。窗口内不记快照，结束后按落稳的现场重新记快照。 */
  function openAnchorWindow() {
    var g = graph();
    var snap = keepView.snap;
    if (!g || !g.view || !g.container || !snap) { keepView.pending = false; return; }
    if (!viewSize(g)) { keepView.pending = true; return; } // 0×0 不能当基准：等可见了再来
    keepView.pending = false;
    keepView.anchoring = true;
    keepView.busyUntil = Date.now() + 900;              // 开窗即封住快照
    var startedAt = Date.now();
    var aborted = false;
    var apply = function () {
      if (aborted) return;
      try {
        if (graph() !== g || !g.view || !g.container) return;
        // 用户在窗口期内自己拖动 / 滚轮 / 缩放：不覆盖他的操作，窗口结束后以现场为准
        if (keepView.userAt > startedAt) { aborted = true; return; }
        if (!viewSize(g)) return;                       // 又藏回去了：这一拍写不进去
        restoreScale(g, snap);
        applyTarget(g, snap);
      } catch (e) { /* 容器 / 视图还没建好就算了 */ }
    };
    apply();
    setTimeout(apply, 60);
    setTimeout(apply, 250);
    setTimeout(apply, 600);
    setTimeout(function () {
      apply();
      keepView.anchoring = false;
      keepView.busyUntil = 0;
      if (!viewSize(g)) { keepView.pending = true; return; } // 又藏回去了：留着下次还原
      captureView(); // 窗口结束：把落稳后的现场记成新快照
    }, 900);
  }

  /** 每次观察（validate 钩子 / 200ms 轮询 / window resize）都走这里：
   *  隐藏 → 只记「下次还原」；可见且尺寸相对快照变了 / 带着待还原标记 → 开锚定窗口；
   *  尺寸没变 → 记快照。 */
  function keepViewTick() {
    try {
      var g = graph();
      if (!g || !g.view || !g.container) return;
      var size = viewSize(g);
      if (!size) { if (keepView.snap) keepView.pending = true; return; }
      if (keepView.anchoring || Date.now() < keepView.busyUntil) return; // 桥自己正在写
      if (keepView.pending) { openAnchorWindow(); return; }
      if (!keepView.snap || !keepView.size) { captureView(); return; }
      if (Math.abs(size.w - keepView.size.w) > 0.5 || Math.abs(size.h - keepView.size.h) > 0.5) {
        openAnchorWindow();
        return;
      }
      captureView();
    } catch (e) { /* 忽略 */ }
  }

  function hookViewKeep(g) {
    try {
      if (g && g.view && !g.view.__lwKeepHooked) {
        var original = g.view.validate;
        g.view.validate = function () {
          var out = original.apply(this, arguments);
          try { keepViewTick(); } catch (e) { /* 忽略 */ }
          return out;
        };
        g.view.__lwKeepHooked = true;
      }
      if (g && g.container && !g.container.__lwKeepUserHooked) {
        // 用户在画布上拖动 / 滚轮 / 缩放：窗口期内别把他的操作覆盖掉
        g.container.__lwKeepUserHooked = true;
        var markUser = function () { keepView.userAt = Date.now(); };
        ['wheel', 'mousedown', 'pointerdown', 'touchstart'].forEach(function (name) {
          g.container.addEventListener(name, markUser, true);
        });
      }
      if (!keepView.hooked) {
        keepView.hooked = true;
        keepView.timer = setInterval(keepViewTick, 200);
        window.addEventListener('resize', keepViewTick);
      }
    } catch (e) { /* 老浏览器 / 视图没建好：下次再挂 */ }
  }

  function applyVisibility(show, current, overview) {
    if (noLayers) return 'disabled';
    var g = graph();
    if (!g) return 'no-graph';
    var model = g.getModel();
    var wanted = Array.isArray(show) ? show.map(String) : null;
    // 切层显隐会触发 view.validate；drawio 有时把 scroll 打回 0，画布看起来一片空白。
    // 记下滚动位置，改完再放回去。
    var scrollLeft = g.container ? g.container.scrollLeft : 0;
    var scrollTop = g.container ? g.container.scrollTop : 0;
    startLayersBusy();
    try {
      model.beginUpdate();
      try {
        layerCells().forEach(function (cell) {
          var name = nameOf(cell);
          var visible = !wanted || wanted.indexOf(name) >= 0;
          if (model.isVisible(cell) !== visible) model.setVisible(cell, visible);
        });
        if (current) {
          layerCells().forEach(function (cell) {
            if (nameOf(cell) === String(current)) g.setDefaultParent(cell);
          });
        }
      } finally {
        model.endUpdate();
      }
    } finally {
      endLayersBusy();
    }
    if (g.container) {
      restoreScrollSoon(g, scrollLeft, scrollTop);
    }
    refreshLayersWindow();
    report('', null, null, overview);
    return 'ok';
  }

  /** 宿主还来上次的取景（重开工作台 / 换回这份关卡）：缩放 + 中心模型点都摆回去。
   *  drawio 重排会分几拍改 translate / scroll，所以与锚定窗口一样按 0 / 60 / 250 / 600 / 900ms 重放。
   *  注意：这是「换关卡 / 重开工作台」的一次性还原，不是切页签的锚定路径（那条只动滚动条）。
   *  设完缩放要重排一次：流程图刷新后若只写 scale，translate / 滚动范围还是旧值，
   *  滚动目标会被夹到边上（实测中心点跑掉）。 */
  function applyViewFromHost(view) {
    var g = graph();
    if (!g || !g.view || !g.container) return false;
    var mc = view && view.mc;
    var scale = Number(view && view.scale);
    if (!mc || !isFinite(Number(mc.x)) || !isFinite(Number(mc.y)) || !(scale > 0)) return false;
    var snap = { mc: { x: Number(mc.x), y: Number(mc.y) }, scale: Math.min(100, Math.max(0.01, scale)) };
    keepView.snap = snap;
    keepView.pending = false;
    keepView.anchoring = true;
    keepView.busyUntil = Date.now() + 900;
    var startedAt = Date.now();
    var apply = function () {
      try {
        if (graph() !== g || !g.view || !g.container) return;
        if (!viewSize(g)) return;
        // 窗口期内用户自己拖动 / 滚轮 / 缩放：不覆盖他的操作。
        if (keepView.userAt > startedAt) return;
        restoreScale(g, snap);
        try { if (typeof g.view.validate === 'function') g.view.validate(); } catch (e) { /* 忽略 */ }
        applyTarget(g, snap);
      } catch (e) { /* 视图还没建好就算了 */ }
    };
    apply();
    setTimeout(apply, 60);
    setTimeout(apply, 250);
    setTimeout(apply, 600);
    setTimeout(function () {
      apply();
      keepView.anchoring = false;
      keepView.busyUntil = 0;
      if (!viewSize(g)) { keepView.pending = true; return; }
      captureView();
      scheduleViewReport();
    }, 900);
    return true;
  }

  /** 宿主点「总览」时要看一眼 drawio 自带的图层面板：关着就打开，开着不动（不来回切）。 */
  function showLayersWindow() {
    if (noLayers) return 'disabled';
    var ui = state.ui;
    if (!ui || !ui.actions) return 'no-ui';
    try {
      var win = installLayersOverview(ui.actions.layersWindow);
      if (win && win.window && win.window.isVisible()) { refreshLayersWindow(); return 'already'; }
      // 图层动作：没有窗口时新建并显示，已有但隐藏时显示回来。
      var action = typeof ui.actions.get === 'function' ? ui.actions.get('layers') : null;
      if (action && typeof action.funct === 'function') {
        action.funct();
        installLayersOverview(ui.actions.layersWindow);
        refreshLayersWindow();
        return 'opened';
      }
      if (win && win.window) { win.window.setVisible(true); refreshLayersWindow(); return 'opened'; }
    } catch (e) { return 'error'; }
    return 'no-action';
  }

  /** 已经开着的图层窗口收掉（持久化的 windowStates 可能让它带着 visible 回来）。 */
  function hideLayersWindow(ui) {
    try {
      var win = ui && ui.actions && ui.actions.layersWindow;
      if (win && win.window && typeof win.window.isVisible === 'function' && win.window.isVisible()) {
        win.window.setVisible(false);
      }
    } catch (e) { /* 没窗口就算了 */ }
  }

  /** 流程图编辑器里没有图层：抹掉 drawio 的 layers 动作（快捷键与菜单都走它），再收掉可能开着的窗口。 */
  function disableLayers(ui) {
    try {
      var actions = ui && ui.actions;
      var action = actions && typeof actions.get === 'function' ? actions.get('layers') : null;
      if (action) {
        action.funct = function () {};
        if (typeof action.setEnabled === 'function') action.setEnabled(false);
        action.enabled = false;
        action.isEnabled = function () { return false; };
      }
    } catch (e) { /* 拿不到动作就算了，窗口仍会在下面收掉 */ }
    hideLayersWindow(ui);
  }

  /** 建一层（mxCell，parent 是 root）。index = 0 就是最底下一层：drawio 图层窗口倒序显示，
   *  所以新楼层落在窗口最下面，窗口从上到下始终是 1F / 2F / 3F…。 */
  function addLayerCell(name, index) {
    var g = graph();
    if (!g) return null;
    var mxCell = window.mxCell;
    var mxGeometry = window.mxGeometry;
    if (!mxCell || !mxGeometry) return null;
    var model = g.getModel();
    var cell = new mxCell(String(name), new mxGeometry(), null);
    cell.setId('lw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    cell.setVertex(false);
    model.add(model.getRoot(), cell, typeof index === 'number' ? index : 0);
    return cell;
  }

  function addLayer(name) {
    if (noLayers) return 'disabled';
    var g = graph();
    if (!g || !name) return 'no-graph';
    var model = g.getModel();
    var added = null;
    startLayersBusy();
    try {
      model.beginUpdate();
      try {
        added = addLayerCell(name, 0);
        if (added) g.setDefaultParent(added);
      } finally {
        model.endUpdate();
      }
    } finally {
      endLayersBusy();
    }
    if (!added) return 'no-mxcell';
    refreshLayersWindow();
    report();
    return 'ok';
  }

  /** 图层收口：① 旧版「总览」层并进 1F 再删掉（总览不是层）；② 初稿那层没名字的补个楼层名，
   *  用户自己起的名字一律不动；③ level.json 推出几层就补到几层；④ 位置固定成 1F / 2F / 3F；
   *  ⑤ 编辑层落在楼层上；⑥ 打开不能是空白。 */
  function normalizeLayers(floors) {
    if (noLayers) return null;
    var g = graph();
    if (!g) return null;
    var model = g.getModel();
    var root = model.getRoot();
    var changed = { merge: 0, rename: 0, add: 0, order: 0, visible: 0 };
    startLayersBusy();
    model.beginUpdate();
    try {
      // ① 图上不该有一层叫「总览」：把它的内容并到 1F（没有 1F 就建一个），再把这一层删掉。
      var overview = null;
      layerCells().forEach(function (cell) {
        if (!overview && nameOf(cell) === LEGACY_OVERVIEW) overview = cell;
      });
      if (overview) {
        var target = null;
        layerCells().forEach(function (cell) {
          if (!target && cell !== overview && nameOf(cell) === '1F') target = cell;
        });
        if (!target) target = addLayerCell('1F', 0);
        if (target) {
          var kids = [];
          for (var i = 0; i < model.getChildCount(overview); i += 1) kids.push(model.getChildAt(overview, i));
          // 按原顺序垫到 1F 最底下（逐个插到 0..n-1，别把叠放顺序倒过来）
          kids.forEach(function (cell, index) { model.add(target, cell, index); });
          if (model.isVisible(overview) && !model.isVisible(target)) model.setVisible(target, true);
          model.remove(overview);
          changed.merge += 1;
        }
      }

      // ② 只有「没名字」的层补楼层名（gen_plan 出的初稿就一层空的）；用户起过的名字不动。
      var maxNo = 0;
      layerCells().forEach(function (cell) { maxNo = Math.max(maxNo, floorNo(nameOf(cell))); });
      layerCells().forEach(function (cell) {
        if (nameOf(cell)) return;
        maxNo += 1;
        model.setValue(cell, maxNo + 'F');
        changed.rename += 1;
      });

      // ③ 楼层数跟 level.json 走：推出的 1F / 2F … 缺哪层补哪层（补在最底下）。
      var have = {};
      layerCells().forEach(function (cell) { have[nameOf(cell)] = true; });
      (Array.isArray(floors) ? floors : []).forEach(function (floor) {
        var name = String(floor && floor.name != null ? floor.name : floor || '');
        if (!name || have[name]) return;
        if (addLayerCell(name, 0)) {
          have[name] = true;
          changed.add += 1;
        }
      });

      // ④ 位置固定：drawio 的图层窗口按子节点倒序显示，所以 1F 放最上、3F 放最下，
      //    窗口与左栏都是从 1F 往下排。
      var cells = layerCells();
      var desired = cells.slice().sort(function (a, b) {
        return floorNo(nameOf(b)) - floorNo(nameOf(a));
      });
      var same = desired.every(function (cell, index) { return cells[index] === cell; });
      if (!same) {
        desired.forEach(function (cell, index) { model.add(root, cell, index); });
        changed.order += 1;
      }

      // ⑤ 编辑层要落在一个楼层上：刚合并掉的「总览」不能再当编辑目标。
      var current = g.getDefaultParent();
      if (!current || !floorNo(nameOf(current))) {
        var first = null;
        layerCells().forEach(function (cell) {
          if (!first && nameOf(cell) === '1F') first = cell;
        });
        if (!first) first = layerCells()[0];
        if (first) g.setDefaultParent(first);
      }

      // ⑥ 打开图不能是空白：一层都没显示、或者显示的层里没东西而别处有，就把所有层显示出来。
      var shown = 0;
      var shownCells = 0;
      var totalCells = 0;
      layerCells().forEach(function (cell) {
        var count = model.getChildCount(cell);
        totalCells += count;
        if (model.isVisible(cell)) {
          shown += 1;
          shownCells += count;
        }
      });
      if (shown === 0 || (shownCells === 0 && totalCells > 0)) {
        layerCells().forEach(function (cell) { model.setVisible(cell, true); });
        changed.visible += 1;
      }
    } finally {
      model.endUpdate();
      endLayersBusy();
    }
    if (changed.rename || changed.add || changed.order || changed.merge || changed.visible) refreshLayersWindow();
    report(changed.merge ? 'merged-overview' : '');
    return changed;
  }

  /** 流程图区间带变了（新建节点带出新区间 / 删节点少了一条带）：
   *  只把还缺的带层补出来（空层、显示中），已有层与层里的内容原样不动。
   *  层要不要删、白盒数据怎么办由宿主按区间带对照后确认处理 —— 这里绝不删层。 */
  function ensureBandLayers() {
    if (noLayers) return 0;
    var g = graph();
    if (!g) return 0;
    var have = {};
    layerCells().forEach(function (cell) { have[nameOf(cell)] = true; });
    var missing = [];
    (state.sync.bands || []).forEach(function (band) {
      var name = String(band && band.layer || '');
      if (!name || have[name]) return;
      have[name] = true;
      missing.push(name);
    });
    if (!missing.length) return 0;
    var model = g.getModel();
    var root = model.getRoot();
    var added = 0;
    startLayersBusy();
    try {
      model.beginUpdate();
      try {
        missing.forEach(function (name) {
          var cell = addLayerCell(name, 0);
          if (!cell) return;
          added += 1;
          try { if (!model.isVisible(cell)) model.setVisible(cell, true); } catch (e) { /* 忽略 */ }
        });
        if (added) {
          // 新层不只接在最后：按楼层号固定排成 1F / 2F / 3F…（和 normalizeLayers 同一顺序）。
          var cells = layerCells();
          var desired = cells.slice().sort(function (a, b) {
            return floorNo(nameOf(b)) - floorNo(nameOf(a));
          });
          var same = desired.every(function (cell, index) { return cells[index] === cell; });
          if (!same) desired.forEach(function (cell, index) { model.add(root, cell, index); });
        }
      } finally {
        model.endUpdate();
      }
    } finally {
      endLayersBusy();
    }
    if (added) {
      refreshLayersWindow();
      report();
    }
    return added;
  }

  /** 图层名按位置重排：drawio 图层窗口从上往下是 1F / 2F / 3F…，root 子节点下标 0 是最底层。
   *  只在图层的顺序或数量变了时调用：删中间的层不留空号，拖层级时名字跟着位置换。
   *  直接改 cell 的值（不建 undo 记录）：名字是从结构派生的，撤销删层 / 拖层会再触发一次重排。 */
  function renumberLayers() {
    var g = graph();
    if (!g) return [];
    var model = g.getModel();
    var cells = layerCells();
    var count = cells.length;
    var renames = [];
    cells.forEach(function (cell, index) {
      var want = (count - index) + 'F';
      var from = nameOf(cell);
      if (from === want) return;
      model.valueForCellChanged(cell, want);
      if (from) renames.push({ from: from, to: want });
    });
    return renames;
  }

  /** 当前编辑层必须还是图上的一层：删掉当前层时 drawio 会把默认父节点清掉（或落到 root）。 */
  function ensureDefaultParent() {
    var g = graph();
    if (!g) return false;
    var cells = layerCells();
    if (!cells.length) return false;
    var current = g.getDefaultParent();
    if (current && cells.indexOf(current) >= 0) return false;
    var pick = null;
    cells.forEach(function (cell) { if (!pick && nameOf(cell) === '1F') pick = cell; });
    if (!pick) pick = cells[cells.length - 1];
    g.setDefaultParent(pick);
    return true;
  }

  function layerIds() {
    return layerCells().map(function (cell) { return cell.getId(); }).join(',');
  }

  /** 图层状态的指纹：层 id / 名字 / 显隐，按 root 顺序。形状怎么动都不变，只有图层变了才回报宿主。 */
  function layerSignature() {
    var g = graph();
    if (!g) return '';
    var model = g.getModel();
    return layerCells().map(function (cell) {
      return [cell.getId(), nameOf(cell), model.isVisible(cell) ? '1' : '0'].join(':');
    }).join('|');
  }

  /** 记下当前图层基线（顺序 / 名字 / 显隐 / 指纹）：下一次 model 变更拿它做对比。 */
  function snapshotLayers() {
    var g = graph();
    if (!g) return;
    var model = g.getModel();
    var ids = [];
    var names = {};
    var visible = {};
    var sig = [];
    layerCells().forEach(function (cell) {
      var id = cell.getId();
      var name = nameOf(cell);
      var vis = Boolean(model.isVisible(cell));
      ids.push(id);
      names[id] = name;
      visible[id] = vis;
      sig.push([id, name, vis ? '1' : '0'].join(':'));
    });
    state.layerIds = ids.join(',');
    state.layerNames = names;
    state.layerVis = visible;
    state.layerSig = sig.join('|');
  }

  /** 被删掉的层（相对上一次基线）：带上删除前的显隐与「上一层 / 下一层」的新名字。
   *  宿主拿它决定删完选中哪一层：上一层优先，没有就下一层（画布不至于空着）。 */
  function planRemoved(prevIds) {
    var cells = layerCells();
    if (!cells.length) return [];
    var present = {};
    cells.forEach(function (cell) { present[cell.getId()] = cell; });
    var prevTopDown = prevIds.slice().reverse();
    var out = [];
    prevTopDown.forEach(function (id, pos) {
      if (present[id]) return;
      var above = null;
      var below = null;
      for (var i = pos - 1; i >= 0; i -= 1) {
        if (present[prevTopDown[i]]) { above = present[prevTopDown[i]]; break; }
      }
      for (var j = pos + 1; j < prevTopDown.length; j += 1) {
        if (present[prevTopDown[j]]) { below = present[prevTopDown[j]]; break; }
      }
      out.push({
        name: state.layerNames[id] || '',
        visible: state.layerVis[id] !== false,
        // 全删光时 drawio 会补一个空层，那就落在现在最上面那层
        target: above || below || cells[cells.length - 1],
        below: below,
      });
    });
    return out;
  }

  /** drawio 的「＋」加层不给位置（默认加在 root 末尾 = 窗口最上）；新加的层要排在最后，
   *  所以在 addCell 这一层把「没给位置的新层」改插到最底。带位置的操作（拖层级 / 复制层）不碰。 */
  function hookLayerAdd(g) {
    if (!g || g.__lwAddHooked || typeof g.addCell !== 'function') return;
    var addCell = g.addCell;
    g.addCell = function (cell, parent, index, source, target) {
      try {
        if (index == null && parent && parent.getId && parent.getId() === '0' && !floorNo(nameOf(cell))) {
          index = 0;
        }
      } catch (e) { /* 判断失败就按 drawio 原样 */ }
      return addCell.call(this, cell, parent, index, source, target);
    };
    g.__lwAddHooked = true;
  }

  /** 在 drawio 的「图层」窗口里删层 / 拖层级 / 加层 / 改显隐 / 改名之后同步：
   *  顺序或数量变了就按位置重排名字，然后回报宿主刷新左栏（列表、眼睛、当前层）。 */
  function onLayerChange() {
    if (noLayers || state.busy) return;
    var g = graph();
    if (!g) return;
    var sig = layerSignature();
    if (!sig || sig === state.layerSig) return;

    var prevIds = state.layerIds ? state.layerIds.split(',') : [];
    var removedPlan = planRemoved(prevIds);
    var structural = layerIds() !== state.layerIds;
    var renames = structural ? renumberLayers() : [];
    var removed = removedPlan.map(function (item) {
      return {
        name: item.name,
        visible: item.visible,
        above: item.target ? nameOf(item.target) : '',
        below: item.below ? nameOf(item.below) : '',
      };
    });
    ensureDefaultParent();
    refreshLayersWindow();
    snapshotLayers();
    report('', renames, removed);
  }

  /** 盯 drawio 模型：用户在图层面板里的删 / 拖 / 加 / 改显隐都会走 model 变更。 */
  function watchLayerModel() {
    var g = graph();
    if (!g) return;
    // 内容监听与选中 / 缩放监听两个编辑器都要（流程图也要：从概念图改名后同步节点 label）。
    hookContent(g);
    // 切页签 / 隐藏期间缩放窗口后把画面放回原处：两个编辑器都要（流程图 / 概括鸟瞰图）。
    hookViewKeep(g);
    if (noLayers) return;
    hookLayerAdd(g);
    hookScrollPreserve(g);
    hookCurrentLayer(g);
    var model = g.getModel();
    if (!model || state.watchModel === model) return;
    state.watchModel = model;
    model.addListener((window.mxEvent && window.mxEvent.CHANGE) || 'change', onLayerChange);
    snapshotLayers();
    // 换了 model = 换了一份图（load）：概念图补报一次全图 cells
    scheduleConceptItems();
  }

  /** 流程图左栏的插入工具：在画布当前视图中心放一个基础形状（和 drawio 自己的插入一样走 mxGraph）。 */
  var SHAPE_LINE_LEN = 180;
  var SHAPE_THEME = 'fillColor=#1a1f27;strokeColor=#4a5568;fontColor=#e6e8ee;';
  var SHAPES = {
    rect: { w: 160, h: 80, style: 'rounded=0;whiteSpace=wrap;html=1;' + SHAPE_THEME },
    ellipse: { w: 100, h: 100, style: 'ellipse;whiteSpace=wrap;html=1;' + SHAPE_THEME },
    rhombus: { w: 160, h: 100, style: 'rhombus;whiteSpace=wrap;html=1;' + SHAPE_THEME },
    text: {
      w: 160, h: 40, value: '文本',
      style: 'text;html=1;strokeColor=none;fillColor=none;align=left;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontColor=#e6e8ee;',
    },
    // 快捷工具：流程始末（圆形）/ 流程过程（矩形）。尺寸与配色跟 gen_flow.py 出的节点一致，
    // 这样手插的节点跟原图摆在一起看不出两套画法。
    startend: {
      w: 104, h: 104,
      style: 'ellipse;whiteSpace=wrap;html=1;fillColor=#232a36;strokeColor=#7d8a9e;fontColor=#dfe5ef;'
        + 'fontSize=12;align=center;verticalAlign=middle;strokeWidth=1.6;',
    },
    process: {
      w: 230, h: 66,
      style: 'rounded=1;whiteSpace=wrap;html=1;fillColor=#1a1f27;strokeColor=#4a5568;fontColor=#e6e8ee;'
        + 'fontSize=12;arcSize=12;align=left;spacingLeft=10;strokeWidth=1.2;',
    },
  };
  var SHAPE_LINE_STYLE = 'endArrow=none;html=1;rounded=0;strokeColor=#79aaff;strokeWidth=2;';

  /** 多边形走 drawio 自己的 PolygonDialog（边由用户自己加 / 拖）；插进来后补上流程图配色。 */
  var polygonThemeBound = false;
  function bindPolygonTheme(g) {
    if (polygonThemeBound) return;
    polygonThemeBound = true;
    g.addListener('cellsInserted', function (_sender, evt) {
      try {
        var cells = (evt && evt.getProperty('cells')) || [];
        var model = g.getModel();
        var targets = cells.filter(function (cell) {
          return String(model.getStyle(cell) || '').indexOf('shape=mxgraph.basic.polygon') >= 0;
        });
        if (!targets.length) return;
        model.beginUpdate();
        try {
          targets.forEach(function (cell) {
            g.setCellStyles('fillColor', '#1a1f27', [cell]);
            g.setCellStyles('strokeColor', '#4a5568', [cell]);
            g.setCellStyles('fontColor', '#e6e8ee', [cell]);
          });
        } finally {
          model.endUpdate();
        }
      } catch (e) { /* 配色补不上就算了 */ }
    });
  }

  function insertPolygon() {
    var ui = state.ui;
    var action = ui && ui.actions ? ui.actions.get('insertPolygon') : null;
    if (!action || typeof action.funct !== 'function') return 'no-polygon-action';
    if (typeof action.isEnabled === 'function' && !action.isEnabled()) return 'disabled';
    var g = graph();
    if (!g) return 'no-graph';
    bindPolygonTheme(g);
    action.funct();
    return 'ok';
  }

  function insertShape(kind, value) {
    if (kind === 'polygon') return insertPolygon();
    var g = graph();
    if (!g) return 'no-graph';
    var model = g.getModel();
    var parent = g.getDefaultParent();
    if (typeof g.isCellLocked === 'function' && g.isCellLocked(parent)) return 'locked';
    var cell = null;
    // 连点几个工具时不叠成一坨：每次往右下错开一点（6 步一循环）。
    var cascade = ((state.insertSeq || 0) % 6) * 16;
    state.insertSeq = (state.insertSeq || 0) + 1;
    model.beginUpdate();
    try {
      if (kind === 'line') {
        var mxCellCtor = window.mxCell;
        var mxGeometryCtor = window.mxGeometry;
        var mxPointCtor = window.mxPoint;
        var mxRectangleCtor = window.mxRectangle;
        if (!mxCellCtor || !mxGeometryCtor || !mxPointCtor || !mxRectangleCtor
          || typeof g.getCenterInsertPoint !== 'function') return 'no-mx';
        // 线条是 edge（不是多边形顶点）：给两端各一个绝对端点，用户再拖端点接上节点。
        var start = g.getCenterInsertPoint(new mxRectangleCtor(0, 0, SHAPE_LINE_LEN, 0));
        var lineGeo = new mxGeometryCtor(0, 0, 0, 0);
        lineGeo.relative = true;
        lineGeo.setTerminalPoint(new mxPointCtor(start.x + cascade, start.y + cascade), true);
        lineGeo.setTerminalPoint(new mxPointCtor(start.x + SHAPE_LINE_LEN + cascade, start.y + cascade), false);
        cell = new mxCellCtor('', lineGeo, SHAPE_LINE_STYLE);
        cell.setEdge(true);
        cell = g.addCell(cell, parent);
      } else {
        var spec = SHAPES[kind];
        if (!spec) return 'unknown-shape';
        // value 可以覆盖（快捷工具：始末节点 / 过程节点的文字，HTML 标签由调用方拼好）
        var label = value == null || value === '' ? (spec.value || '') : String(value);
        cell = g.insertVertex(parent, null, label, 0, 0, spec.w, spec.h, spec.style);
        var point = g.getCenterInsertPoint(g.getBoundingBoxFromGeometry([cell], true));
        cell.geometry.x = point.x + cascade;
        cell.geometry.y = point.y + cascade;
      }
      if (cell) g.setSelectionCell(cell);
    } finally {
      model.endUpdate();
    }
    return cell ? 'ok' : 'no-cell';
  }

  // ---------------------------------------------------------------------------
  // 概括图组件：按流程图节点建矩形（名称 / 高度同源），选中时在画布上标长宽。
  // 组件在 drawio 里用 style 上的两个键记住来源：lwFlow=<flow 节点 id>、lwSeq=<编号 1/2/3…>，
  // 显示名 = `<flow 节点名> A<编号>`；改名只改 label，不动几何。
  // ---------------------------------------------------------------------------

  function shortNum(value) {
    var v = Number(value);
    if (!isFinite(v)) return '';
    if (Math.abs(v - Math.round(v)) < 0.05) return String(Math.round(v));
    return String(Math.round(v * 10) / 10);
  }

  function escapeText(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /** 取 cell 显示文本的第一行（去掉 HTML 标签与 <br> 之后）。 */
  function firstLine(value) {
    var text = String(value == null ? '' : value).split(/<br\s*\/?>/i)[0];
    return text.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').trim();
  }

  /** 读 cell style 里的自定义键（lwFlow / lwSeq）。 */
  function styleValue(cell, key) {
    var g = graph();
    if (!g || !cell) return '';
    var style = '';
    try { style = g.getModel().getStyle(cell) || ''; } catch (e) { return ''; }
    var match = new RegExp('(?:^|;)' + key + '=([^;]*)').exec(String(style));
    return match ? match[1] : '';
  }

  /** 所有楼层里的内容 cell（不包含楼层本身）。 */
  function contentCells() {
    var g = graph();
    if (!g) return [];
    var model = g.getModel();
    var out = [];
    layerCells().forEach(function (layer) {
      for (var i = 0; i < model.getChildCount(layer); i += 1) out.push(model.getChildAt(layer, i));
    });
    return out;
  }

  /** 宿主里按 Ctrl+A（焦点不在编辑器里）：全选当前可见图层的内容，并把焦点交给画布。
   *  跳过背景 / 图例（deletable=0 / pointerEvents=0），不然整块底板也会进选区。 */
  function selectAllContent() {
    var g = graph();
    if (!g) return 0;
    var model = g.getModel();
    var cells = [];
    layerCells().forEach(function (layer) {
      if (!model.isVisible(layer)) return;
      for (var i = 0; i < model.getChildCount(layer); i += 1) {
        var cell = model.getChildAt(layer, i);
        if (!cell || !model.isVisible(cell)) continue;
        var style = String(model.getStyle(cell) || '');
        if (/deletable=0|pointerEvents=0|movable=0/.test(style)) continue;
        cells.push(cell);
      }
    });
    try { g.setSelectionCells(cells); } catch (e) { return 0; }
    try {
      var editor = state.ui && state.ui.editor;
      var container = editor && editor.graph && editor.graph.container;
      if (container && typeof container.focus === 'function') container.focus();
    } catch (e) { /* 忽略 */ }
    post({ lw: 'select:all', count: cells.length });
    return cells.length;
  }

  /** 某几个流程图节点下各有多少组件（删节点前先报给宿主做确认弹窗）。 */
  function componentCountsForFlow(flowIds) {
    var wanted = {};
    (Array.isArray(flowIds) ? flowIds : []).forEach(function (id) {
      if (id) wanted[String(id)] = 0;
    });
    var total = 0;
    var byLayer = {};
    layerCells().forEach(function (layer) {
      var layerName = nameOf(layer);
      byLayer[layerName] = 0;
    });
    contentCells().forEach(function (cell) {
      var flowId = styleValue(cell, 'lwFlow');
      if (!flowId || !(flowId in wanted)) return;
      wanted[flowId] += 1;
      total += 1;
      var parent = graph() ? graph().getModel().getParent(cell) : null;
      var layerName = parent ? nameOf(parent) : '';
      if (layerName) byLayer[layerName] = (byLayer[layerName] || 0) + 1;
    });
    return { counts: wanted, total: total, byLayer: byLayer };
  }

  /** 概括图里所有「来源流程图节点已经没了」的组件：删节点后清理用。
   *  以宿主推下来的 nodes 为准（保存后已是最新 level.json），不认识的 lwFlow 都算孤儿。 */
  function orphanComponents() {
    var known = (state.sync && state.sync.nodes) || {};
    var byLayer = {};
    var flowIds = {};
    var total = 0;
    contentCells().forEach(function (cell) {
      var flowId = styleValue(cell, 'lwFlow');
      if (!flowId || known[flowId]) return;
      total += 1;
      flowIds[flowId] = true;
      var parent = graph() ? graph().getModel().getParent(cell) : null;
      var layerName = parent ? nameOf(parent) : '';
      if (layerName) byLayer[layerName] = (byLayer[layerName] || 0) + 1;
    });
    return { total: total, byLayer: byLayer, flowIds: Object.keys(flowIds) };
  }

  /** 流程图里删了节点（import_flow 回写后）：把概括图里绑定这些节点的组件一起删掉。
   *  只删图上的组件，白盒数据由宿主在确认后处理。 */
  function removeComponentsForFlow(flowIds) {
    var g = graph();
    if (!g) return 0;
    var wanted = {};
    (Array.isArray(flowIds) ? flowIds : []).forEach(function (id) {
      if (id) wanted[String(id)] = true;
    });
    var cells = contentCells().filter(function (cell) {
      var flowId = styleValue(cell, 'lwFlow');
      return Boolean(flowId && wanted[flowId]);
    });
    if (!cells.length) {
      post({ lw: 'component:removed', ids: Array.isArray(flowIds) ? flowIds : [], count: 0 });
      return 0;
    }
    var model = g.getModel();
    try {
      model.beginUpdate();
      try { g.removeCells(cells); } finally { model.endUpdate(); }
    } catch (e) {
      post({ lw: 'component:removed', ids: flowIds, count: 0, error: String(e) });
      return 0;
    }
    reportWarnings();
    scheduleMeasure();
    post({ lw: 'component:removed', ids: flowIds, count: cells.length });
    return cells.length;
  }

  /** 宿主决定删掉哪些图层（空层清理 / 用户删层后的级联）：按名字一次性删，
   *  再让 onLayerChange 统一重排层名 / 回报。返回每层删掉的 cell 数。 */
  function removeLayersByName(names) {
    var g = graph();
    if (!g) return [];
    var wanted = {};
    (Array.isArray(names) ? names : []).forEach(function (name) {
      if (name) wanted[String(name)] = true;
    });
    var model = g.getModel();
    var targets = layerCells().filter(function (cell) { return wanted[nameOf(cell)]; });
    if (!targets.length) { report(); return []; }
    var removed = [];
    startLayersBusy();
    try {
      model.beginUpdate();
      try {
        targets.forEach(function (cell) {
          removed.push({ name: nameOf(cell), count: model.getChildCount(cell) });
          model.remove(cell);
        });
      } finally {
        model.endUpdate();
      }
    } finally {
      // 不走 endLayersBusy（它会刷新基线，onLayerChange 就看不到结构变化了）
      state.busy = Math.max(0, (state.busy || 0) - 1);
    }
    onLayerChange();
    return removed;
  }

  /** 图层配色：每层一个颜色，填充统一 80% 不透明；浅底配深字、深底配浅字，文字带 2px 阴影。 */
  var LAYER_PALETTE = [
    { fill: '#1f4f7a', stroke: '#7fc4ff', font: '#f4f9ff', meta: '#d6e9ff', shadow: 'rgba(0,0,0,.7)' }, // 1F 深蓝
    { fill: '#9bd8ae', stroke: '#e2fff0', font: '#102014', meta: '#1d3a29', shadow: 'rgba(255,255,255,.55)' }, // 2F 浅绿
    { fill: '#e8b64c', stroke: '#fff0c4', font: '#1a1204', meta: '#3a2a08', shadow: 'rgba(255,255,255,.5)' }, // 3F 浅琥珀
    { fill: '#5b4380', stroke: '#d2b6ff', font: '#fbf7ff', meta: '#e6d7ff', shadow: 'rgba(0,0,0,.7)' }, // 4F 紫
    { fill: '#7f3346', stroke: '#ffa8b8', font: '#fff5f7', meta: '#ffd5de', shadow: 'rgba(0,0,0,.7)' }, // 5F 红
    { fill: '#2f6f7a', stroke: '#8fe6f0', font: '#f2fdff', meta: '#cdf4fb', shadow: 'rgba(0,0,0,.7)' }, // 6F 青
    { fill: '#3d4a5c', stroke: '#a9bdd8', font: '#f4f8ff', meta: '#d7e3f5', shadow: 'rgba(0,0,0,.7)' }, // 7F 灰蓝
  ];

  function layerPalette(name) {
    var match = /(\d+)\s*F/i.exec(String(name || ''));
    var index = match ? Number(match[1]) - 1 : 0;
    if (!isFinite(index) || index < 0) index = 0;
    return LAYER_PALETTE[index % LAYER_PALETTE.length];
  }

  /** 组件的显示文本：第一行 `东侧城墙 A1`，第二行 `高10米`；按图层调字色，2px 文字阴影；超出区间高度红字。 */
  function componentValue(name, seq, height, outOfRange, palette) {
    var first = String(name == null ? '' : name).trim() + ' A' + (Number(seq) || 1);
    var h = Number(height);
    var color = palette || LAYER_PALETTE[0];
    var open = '<span style="text-shadow:0 0 2px ' + color.shadow + ';color:' + color.font + '">';
    if (!isFinite(h) || height == null) return open + first + '</span>';
    var line = '高' + shortNum(h) + '米';
    if (outOfRange) line = '<font color="#ff5d5d">' + line + '</font>';
    return open + first + '<br><font style="font-size:11px;color:' + color.meta + '">' + line + '</font></span>';
  }

  /** 按图层刷新组件的填充 / 描边 / 字色 / 80% 透明度 / 文字阴影。 */
  function applyComponentPalette(cell, palette) {
    var g = graph();
    if (!g || !cell || !palette) return;
    var pairs = [
      ['fillColor', palette.fill],
      ['strokeColor', palette.stroke],
      ['fontColor', palette.font],
      ['fillOpacity', '80'],
      ['textShadow', '1'],
    ];
    for (var i = 0; i < pairs.length; i += 1) {
      if (styleValue(cell, pairs[i][0]) !== String(pairs[i][1])) {
        g.setCellStyles(pairs[i][0], String(pairs[i][1]), [cell]);
      }
    }
  }

  /** 组件的实际高度：优先 style 上的 lwHeight；没有就用来源节点区间下限（默认值）。 */
  function componentHeightOf(cell, node) {
    var stored = Number(styleValue(cell, 'lwHeight'));
    if (isFinite(stored)) return stored;
    if (node && Array.isArray(node.interval) && node.interval.length === 2) return Number(node.interval[0]);
    var fallback = Number(node && node.height);
    return isFinite(fallback) ? fallback : null;
  }

  /** 高度落在哪个区间带就进哪层；找不到返回空串。bands 已按 (min,max) 升序。
   *  两条带重叠 / 下界重合时取 **min 最大（更贴近）** 的那条——和宿主 flow-bands.js 同一条规则。 */
  function bandLayerForHeight(height) {
    var h = Number(height);
    if (!isFinite(h)) return '';
    var bands = state.sync.bands || [];
    var best = null;
    for (var i = 0; i < bands.length; i += 1) {
      var band = bands[i];
      if (h < band.min - 1e-6 || h > band.max + 1e-6) continue;
      if (!best || band.min > best.min) best = band;
    }
    return best ? String(best.layer || '') : '';
  }

  function layerCellByName(name) {
    var wanted = String(name || '');
    if (!wanted) return null;
    var found = null;
    layerCells().forEach(function (cell) {
      if (!found && nameOf(cell) === wanted) found = cell;
    });
    return found;
  }

  /** 找一层；没有就补一层（加在最底，名字 = 区间排名 NF）。 */
  function ensureLayerCell(name) {
    var existing = layerCellByName(name);
    if (existing || noLayers) return existing;
    var g = graph();
    if (!g) return null;
    var model = g.getModel();
    var added = null;
    startLayersBusy();
    model.beginUpdate();
    try {
      added = addLayerCell(String(name), 0);
    } finally {
      model.endUpdate();
      endLayersBusy();
    }
    if (added) {
      try { if (!model.isVisible(added)) model.setVisible(added, true); } catch (e) { /* 忽略 */ }
      refreshLayersWindow();
      report();
    }
    return added;
  }

  /** 把组件移到指定图层（几何不动）；目标层隐藏时顺手显示出来。 */
  function moveCellToLayer(cell, name) {
    var g = graph();
    if (!g || !cell || !name) return false;
    var model = g.getModel();
    var layer = ensureLayerCell(name);
    if (!layer) return false;
    if (model.getParent(cell) === layer) return true;
    var wasSyncing = state.syncing;
    state.syncing = true;
    model.beginUpdate();
    try {
      model.add(layer, cell);
      if (!model.isVisible(layer)) model.setVisible(layer, true);
    } finally {
      model.endUpdate();
      state.syncing = wasSyncing;
    }
    return true;
  }

  /** 概念图里按“未保存节点”建的组件：流程图保存后把 lwFlow 从 cell:<id> 换绑到 N 编号。 */
  function applyComponentRemap(map) {
    var g = graph();
    if (!g || !map) return 0;
    var model = g.getModel();
    var changed = 0;
    state.syncing = true;
    model.beginUpdate();
    try {
      contentCells().forEach(function (cell) {
        var from = styleValue(cell, 'lwFlow');
        if (!from || !map[from]) return;
        g.setCellStyles('lwFlow', String(map[from]), [cell]);
        changed += 1;
      });
    } finally {
      model.endUpdate();
      state.syncing = false;
    }
    return changed;
  }

  /** 超出所属节点区间的组件：给宿主左上角红字用。 */
  function componentWarnings() {
    var out = [];
    contentCells().forEach(function (cell) {
      var flowId = styleValue(cell, 'lwFlow');
      if (!flowId) return;
      var node = state.sync.nodes[flowId];
      if (!node || !Array.isArray(node.interval) || node.interval.length !== 2) return;
      var height = componentHeightOf(cell, node);
      var min = Number(node.interval[0]);
      var max = Number(node.interval[1]);
      if (!isFinite(height) || !isFinite(min) || !isFinite(max)) return;
      if (height < min - 1e-6 || height > max + 1e-6) {
        out.push({
          flowId: flowId,
          seq: Number(styleValue(cell, 'lwSeq')) || 1,
          label: node.label || flowId,
          height: height,
          min: min,
          max: max,
        });
      }
    });
    return out;
  }

  function reportWarnings() {
    if (noLayers) return;
    post({ lw: 'component:warn', items: componentWarnings() });
  }

  // ---- 流程图实时节点：概念图「添加区域」下拉不需要等流程图保存 ----

  function unescapeText(text) {
    return String(text == null ? '' : text)
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;/g, "'");
  }

  /** 解析流程图节点第二行：时长 / 强度 / 区域 / 高度区间（与 import_flow.py 同口径）。 */
  function parseFlowMeta(value) {
    var parts = String(value == null ? '' : value).split(/<br\s*\/?>/i);
    var meta = {};
    if (parts.length < 2) return meta;
    var text = unescapeText(parts.slice(1).join(' ').replace(/<[^>]*>/g, ''));
    text.split(/\s*·\s*/).forEach(function (token) {
      token = String(token || '').trim();
      if (!token) return;
      var match = /^(\d+(?:\.\d+)?)s$/.exec(token);
      if (match && meta.seconds == null) { meta.seconds = Number(match[1]); return; }
      match = /^强度([1-5])$/.exec(token);
      if (match && meta.intensity == null) { meta.intensity = Number(match[1]); return; }
      match = /^高\s*(\d+(?:\.\d+)?)\s*~\s*(\d+(?:\.\d+)?)\s*m$/.exec(token);
      if (match && meta.heightMin == null) {
        meta.heightMin = Number(match[1]);
        meta.heightMax = Number(match[2]);
        return;
      }
      match = /^高\s*(\d+(?:\.\d+)?)\s*m$/.exec(token);
      if (match && meta.height == null) { meta.height = Number(match[1]); return; }
      if (state.sync.areas[token] && !meta.areaId) meta.areaId = token;
    });
    return meta;
  }

  /** 流程图编辑器里的节点（包含还没保存的新节点）：cellId + savedId（node-Nx 才有）。 */
  function collectFlowNodes() {
    var g = graph();
    if (!g) return [];
    var model = g.getModel();
    var out = [];
    contentCells().forEach(function (cell) {
      if (!cell || cell.edge) return;
      var id = String(cell.getId ? cell.getId() : cell.id || '');
      if (!id || /^(legend-|note-|title-|bg|edge-|lw-|mask-|bridge-)/.test(id) || /^g\d+$/.test(id)) return;
      var style = '';
      try { style = String(model.getStyle(cell) || ''); } catch (e) { return; }
      if (/^text\b/i.test(style)) return;
      var value = String(model.getValue(cell) || '');
      var label = firstLine(value);
      if (!label) return;
      var meta = parseFlowMeta(value);
      var saved = /^node-(.+)$/.exec(id);
      out.push({
        cellId: id,
        savedId: saved ? saved[1] : '',
        label: label,
        seconds: meta.seconds || 0,
        intensity: meta.intensity || 0,
        areaId: meta.areaId || '',
        heightMin: meta.heightMin,
        heightMax: meta.heightMax,
        height: meta.height,
      });
    });
    return out;
  }

  function reportFlowNodes() {
    if (!noLayers) return;
    post({ lw: 'flow:nodes', nodes: collectFlowNodes() });
  }

  /** 选中的流程图节点（只报流程图 cell 的 node-<flowId>）：宿主拿它高亮气泡图里的对应气泡。 */
  function reportFlowSelect() {
    if (!noLayers || state.syncing || state.busy) return;
    var g = graph();
    if (!g) return;
    var cells = [];
    try { cells = g.getSelectionCells() || []; } catch (e) { cells = []; }
    var id = '';
    if (cells.length === 1 && cells[0] && !cells[0].edge) {
      var cid = String(cells[0].getId ? cells[0].getId() : cells[0].id || '');
      var match = /^node-(.+)$/.exec(cid);
      if (match) id = match[1];
    }
    post({ lw: 'flow:select', id: id });
  }

  function flowCellOf(flowId) {
    var g = graph();
    if (!g || !flowId) return null;
    var wanted = 'node-' + String(flowId);
    var found = null;
    contentCells().forEach(function (cell) {
      if (found || !cell || cell.edge) return;
      var cid = String(cell.getId ? cell.getId() : cell.id || '');
      if (cid === wanted) found = cell;
    });
    return found;
  }

  /** 宿主（分屏 / 气泡图）点了某一步：选中并尽量滚到它附近。 */
  function selectFlowNodeFromHost(flowId) {
    var g = graph();
    if (!g) return;
    if (!flowId) { try { g.clearSelection(); } catch (e) { /* 忽略 */ } return; }
    var cell = flowCellOf(flowId);
    if (!cell) return;
    try {
      g.setSelectionCell(cell);
      if (g.scrollCellToVisible) g.scrollCellToVisible(cell, true);
    } catch (e) { /* 忽略 */ }
  }

  /** 气泡图里改了流程节点的名字：同步到流程图里的第一行文字（第二行元信息保留）。 */
  function setFlowNodeLabelFromHost(flowId, label) {
    var g = graph();
    if (!g || !flowId || !label) return;
    var cell = flowCellOf(flowId);
    if (!cell) return;
    var model = g.getModel();
    var value = String(model.getValue(cell) || '');
    var parts = value.split(/<br\s*\/?>/i);
    parts[0] = escapeText(String(label));
    model.setValue(cell, parts.join('<br>'));
    scheduleFlowNodes();
  }

  function scheduleFlowNodes() {
    if (!noLayers) return;
    clearTimeout(state.flowNodeTimer);
    state.flowNodeTimer = setTimeout(reportFlowNodes, 250);
  }

  /** 概念图模式：全图 cells（先序：根的直接子节点 = 图层 cell，及其全部后代；不含根 cell）。
   *  宿主拿它和磁盘解析结果比，参考层就能显示还没保存的图元。
   *  显隐只看 cell 自己（不看图层显隐）：隐藏图层里的图元照样上报，显示与否交给宿主的楼层过滤。 */
  var CONCEPT_CELL_CAP = 20000;
  function collectConceptItems() {
    var g = graph();
    if (!g) return [];
    var model = g.getModel();
    var root = model.getRoot();
    var out = [];
    function finite(value) {
      var n = Number(value);
      return isFinite(n) ? n : 0;
    }
    function walk(parent) {
      var count = model.getChildCount(parent);
      for (var i = 0; i < count; i += 1) {
        if (out.length >= CONCEPT_CELL_CAP) return;
        var cell = model.getChildAt(parent, i);
        if (!cell || !cell.getId) continue;
        var id = String(cell.getId() || '');
        if (!id) continue;
        var parentCell = null;
        try { parentCell = model.getParent(cell); } catch (e) { parentCell = null; }
        var geometry = null;
        try {
          var geom = model.getGeometry(cell);
          if (geom) {
            geometry = {
              x: finite(geom.x), y: finite(geom.y), width: finite(geom.width), height: finite(geom.height),
            };
          }
        } catch (e) { geometry = null; }
        var visible = true;
        try { visible = Boolean(model.isVisible(cell)); } catch (e) { visible = true; }
        var style = '';
        try { style = String(model.getStyle(cell) || ''); } catch (e) { style = ''; }
        var value = '';
        try { value = String(model.getValue(cell) || ''); } catch (e) { value = ''; }
        var vertex = false;
        var edge = false;
        try { vertex = Boolean(model.isVertex(cell)); } catch (e) { vertex = false; }
        try { edge = Boolean(model.isEdge(cell)); } catch (e) { edge = false; }
        out.push({
          id: id,
          parent: String((parentCell && parentCell.getId && parentCell.getId()) || ''),
          value: value,
          style: style,
          vertex: vertex,
          edge: edge,
          visible: visible,
          geometry: geometry,
        });
        walk(cell);
      }
    }
    walk(root);
    return out;
  }

  function reportConceptItems() {
    if (noLayers) return;
    post({ lw: 'concept:items', cells: collectConceptItems() });
  }

  /** 模型变更后防抖上报：采集不看 busy / syncing —— 那两个标志只用于桥自己改图时少做别的事。 */
  function scheduleConceptItems() {
    if (noLayers) return;
    clearTimeout(state.conceptItemTimer);
    state.conceptItemTimer = setTimeout(reportConceptItems, 250);
  }

  /** 老图的节点 cell id 可能不是 `node-N`（快捷工具插的自动 id，保存时只写了 level.json）。
   *  按标签把这类 cell 与 level.json 的节点配起来，把 id 改成 `node-N`：概念图下拉不会出现两份，
   *  下次保存流程图 import_flow 也能按 id 命中旧节点，不会每次换新编号。 */
  function stabilizeFlowNodeIds() {
    if (!noLayers) return 0;
    var g = graph();
    if (!g) return 0;
    var model = g.getModel();
    var nodes = state.sync.nodes || {};
    var used = {};
    contentCells().forEach(function (cell) {
      var id = String(cell.getId ? cell.getId() : cell.id || '');
      var match = /^node-(.+)$/.exec(id);
      if (match && nodes[match[1]]) used[match[1]] = true;
    });
    var byLabel = {};
    Object.keys(nodes).forEach(function (id) {
      var node = nodes[id];
      if (!node) return;
      var label = String(node.label || '').trim();
      if (!label) return;
      (byLabel[label] = byLabel[label] || []).push(String(id));
    });
    var changed = 0;
    contentCells().forEach(function (cell) {
      var id = String(cell.getId ? cell.getId() : cell.id || '');
      if (!id || /^node-/.test(id)) return;
      var label = firstLine(model.getValue(cell)).trim();
      var candidates = byLabel[label] || [];
      var target = '';
      for (var i = 0; i < candidates.length; i += 1) {
        if (!used[candidates[i]]) { target = candidates[i]; break; }
      }
      if (!target) return;
      used[target] = true;
      try {
        cell.setId('node-' + target);
        changed += 1;
      } catch (e) { /* 忽略 */ }
    });
    return changed;
  }

  /** 概念图里给还没保存的新节点改名：直接改流程图 cell 第一行（第二行元信息保留）。 */
  function renameFlowCell(cellId, name) {
    var g = graph();
    if (!g || !cellId || !name) return 'no-cell';
    var model = g.getModel();
    var cell = null;
    contentCells().forEach(function (item) {
      if (!cell && String(item.getId ? item.getId() : item.id || '') === String(cellId)) cell = item;
    });
    if (!cell) return 'no-cell';
    var value = String(model.getValue(cell) || '');
    var parts = value.split(/<br\s*\/?>/i);
    parts[0] = escapeText(String(name));
    model.setValue(cell, parts.join('<br>'));
    scheduleFlowNodes();
    return 'ok';
  }

  /** 宿主推来流程图节点 / 区域 / 比例尺 / 区间带：流程图里同步节点名，概念图里同步组件名 / 高度 / 图层。 */
  function applySync(sync) {
    if (!sync) return;
    var scale = Number(sync.scale);
    if (isFinite(scale) && scale > 0) state.sync.scale = scale;
    var nodes = {};
    (Array.isArray(sync.nodes) ? sync.nodes : []).forEach(function (node) {
      if (node && node.id) nodes[String(node.id)] = node;
    });
    var areas = {};
    (Array.isArray(sync.areas) ? sync.areas : []).forEach(function (area) {
      if (area && area.id) areas[String(area.id)] = area;
    });
    state.sync.markers = sync.markers && typeof sync.markers === 'object' ? sync.markers : {};
    state.sync.scenes = sync.scenes && typeof sync.scenes === 'object' ? sync.scenes : {};
    var bands = [];
    (Array.isArray(sync.bands) ? sync.bands : []).forEach(function (band) {
      if (!band) return;
      var min = Number(band.min);
      var max = Number(band.max);
      if (!isFinite(min) || !isFinite(max) || min > max) return;
      bands.push({ min: min, max: max, layer: String(band.layer || '') });
    });
    bands.sort(function (a, b) { return a.min - b.min || a.max - b.max; });
    state.sync.nodes = nodes;
    state.sync.areas = areas;
    state.sync.bands = bands;
    state.sync.remap = sync.remap && typeof sync.remap === 'object' ? sync.remap : {};
    if (Object.keys(state.sync.remap).length) applyComponentRemap(state.sync.remap);
    if (noLayers) {
      syncFlowNodeLabels();
      stabilizeFlowNodeIds();
    } else {
      // 流程图新建节点带出一个原先没有的高度区间 → 概括图补一个空层；删节点少带时不在这里删层。
      ensureBandLayers();
      syncComponentLabels();
      syncZoneLayers();
    }
    reportWarnings();
    scheduleMeasure();
    if (noLayers) scheduleFlowNodes();
  }

  /** 概念图：所有带 lwFlow 的组件按最新的节点名 / 区间重写 label，并把高度按区间归层。
   *  正常高度落在来源节点区间内 → 来源节点区间排名的层；超出区间 → 落在高度所属区间带的那层。 */
  function syncComponentLabels() {
    var g = graph();
    if (!g) return 0;
    var model = g.getModel();
    var changed = 0;
    var moves = [];
    state.syncing = true;
    try {
      model.beginUpdate();
      try {
        contentCells().forEach(function (cell) {
          var flowId = styleValue(cell, 'lwFlow');
          if (!flowId) return;
          var node = state.sync.nodes[flowId];
          if (!node) return;
          var seq = Number(styleValue(cell, 'lwSeq')) || 1;
          var height = componentHeightOf(cell, node);
          var hasStored = isFinite(Number(styleValue(cell, 'lwHeight')));
          if (!hasStored && height != null) g.setCellStyles('lwHeight', shortNum(height), [cell]);
          var interval = Array.isArray(node.interval) && node.interval.length === 2 ? node.interval : null;
          var out = false;
          if (interval && height != null) {
            out = height < Number(interval[0]) - 1e-6 || height > Number(interval[1]) + 1e-6;
          }
          var target = '';
          if (interval) target = out ? bandLayerForHeight(height) : String(node.layer || '');
          var parent = model.getParent(cell);
          var currentName = parent ? nameOf(parent) : '';
          var palette = layerPalette(target || currentName || node.layer || '');
          applyComponentPalette(cell, palette);
          var want = componentValue(node.label || flowId, seq, height, out, palette);
          if (String(model.getValue(cell) || '') !== want) {
            model.setValue(cell, want);
            changed += 1;
          }
          if (target && (!parent || currentName !== target)) moves.push({ cell: cell, layer: target });
        });
      } finally {
        model.endUpdate();
      }
    } finally {
      state.syncing = false;
    }
    moves.forEach(function (item) { moveCellToLayer(item.cell, item.layer); });
    // 选中的那块被高度换层了：左栏 / 图层面板的当前层跟着亮到新层
    var selected = [];
    try { selected = g.getSelectionCells() || []; } catch (e) { selected = []; }
    for (var i = 0; i < moves.length; i += 1) {
      if (selected.indexOf(moves[i].cell) < 0) continue;
      var follow = layerCellByName(moves[i].layer);
      if (follow) {
        try { g.setDefaultParent(follow); } catch (e) { /* 忽略 */ }
      }
    }
    // 组件高度变了：选中态的长宽 / 名称标注要立刻重算（rAF 在后台窗口会被节流）
    if (moves.length) scheduleMeasure();
    return changed;
  }

  /** C6（W22）：区域框 / 标记 / 场景块也按世界 z 归到对应高度带的那一层。
   *  gen_plan 的初稿只有默认层；之前只有 lwFlow 组件会被 moveCellToLayer，
   *  其余图元全留在 1F，切到 2F 就只剩组件 —— 这里把其余图元也按带归层。
   *  只动仍落在默认层 / 1F 的图元：用户手动换过层的保持原样。 */
  function syncZoneLayers() {
    if (noLayers) return 0;
    var g = graph();
    if (!g) return 0;
    var bands = state.sync.bands || [];
    if (!bands.length) return 0;
    var model = g.getModel();
    var moves = [];
    contentCells().forEach(function (cell) {
      var cid = String(cell.getId ? cell.getId() : (cell.id || ''));
      if (!cid) return;
      if (/^lw-(bg|legend|group)/.test(cid)) return;
      var z = null;
      var m = /^A\d+$/.exec(cid);
      if (m) {
        var area = state.sync.areas[cid];
        if (area && isFinite(Number(area.zmin))) z = Number(area.zmin);
      } else if ((m = /^M\d+$/.exec(cid))) {
        var marker = state.sync.markers[cid];
        if (marker && isFinite(Number(marker.z))) z = Number(marker.z);
      } else if ((m = /^lw-scene:([^:]+)(?::label)?$/.exec(cid))) {
        var scene = state.sync.scenes[m[1]];
        if (scene && isFinite(Number(scene.z))) z = Number(scene.z);
      }
      if (z == null) return;
      var target = bandLayerForHeight(z);
      if (!target) return;
      var current = nameOf(model.getParent(cell));
      if (current === target) return;
      // 用户自己挪过层（不是默认层 / 1F）的别抢回来
      if (current && current !== '1F') return;
      moves.push({ cell: cell, layer: target });
    });
    moves.forEach(function (item) { moveCellToLayer(item.cell, item.layer); });
    return moves.length;
  }

  /** 流程图：节点改名后（从概念图侧改的）只换第一行，第二行元信息保持原样。 */
  function syncFlowNodeLabels() {
    var g = graph();
    if (!g) return 0;
    var model = g.getModel();
    var changed = 0;
    state.syncing = true;
    try {
      model.beginUpdate();
      try {
        contentCells().forEach(function (cell) {
          var id = String(cell.getId ? cell.getId() : cell.id || '');
          var match = /^node-(.+)$/.exec(id);
          if (!match) return;
          var node = state.sync.nodes[match[1]];
          if (!node) return;
          var value = String(model.getValue(cell) || '');
          var label = String(node.label || '');
          if (!label || firstLine(value) === label) return;
          var parts = value.split(/<br\s*\/?>/i);
          parts[0] = escapeText(label);
          model.setValue(cell, parts.join('<br>'));
          changed += 1;
        });
      } finally {
        model.endUpdate();
      }
    } finally {
      state.syncing = false;
    }
    if (changed) scheduleFlowNodes();
    return changed;
  }

  function nextComponentSeq(flowId) {
    var max = 0;
    contentCells().forEach(function (cell) {
      if (styleValue(cell, 'lwFlow') !== flowId) return;
      var seq = Number(styleValue(cell, 'lwSeq'));
      if (isFinite(seq)) max = Math.max(max, seq);
    });
    return max + 1;
  }

  /** 组件的公共视觉样式（矩形 / 圆形 / 多边形共用，拼出来与改前逐字一致）。 */
  function componentBaseStyle(palette) {
    return 'rounded=0;whiteSpace=wrap;html=1;fillColor=' + palette.fill + ';fillOpacity=80;'
      + 'strokeColor=' + palette.stroke + ';strokeWidth=1.6;fontColor=' + palette.font + ';fontSize=12;'
      + 'align=left;verticalAlign=top;spacingLeft=8;spacingTop=6;textShadow=1;';
  }

  /** 组件的来源标记（工作台属性）：流程图节点 id / 编号 / 高度。 */
  function componentLwStyle(flowId, seq, height) {
    return 'lwFlow=' + flowId + ';lwSeq=' + seq + ';lwHeight=' + shortNum(height) + ';';
  }

  /** 左栏「创建矩形」：按节点的区间排名图层放一块组件，高度默认区间下限。
   *  编号接在同节点已有组件后面（A1 / A2…），图层由 host 算好传进来。
   *  payload.shape = 'rect'（默认）/ 'ellipse'：圆形样式以 ellipse; 开头、宽 = 高 = 200。 */
  function addComponent(payload) {
    var g = graph();
    if (!g) return 'no-graph';
    var flowId = String(payload && payload.flowId || '').trim();
    if (!flowId) return 'no-flow';
    var shape = String(payload && payload.shape || 'rect');
    var mxRectangleCtor = window.mxRectangle;
    if (!mxRectangleCtor || typeof g.getCenterInsertPoint !== 'function') return 'no-mx';
    var node = state.sync.nodes[flowId] || {};
    var name = String(payload.name || node.label || flowId);
    var height = Number(payload.height);
    if (!isFinite(height)) height = componentHeightOf(null, node);
    if (!isFinite(height)) height = 0;
    // 落层按高度算（重叠带取 min 最大的那条），和改高度换层同一个口径；算不出来才退回节点带的层名
    var layerName = String(bandLayerForHeight(height) || payload.layer || node.layer || '');
    var parent = layerName ? ensureLayerCell(layerName) : g.getDefaultParent();
    if (!parent) return 'no-layer';
    if (!layerName) layerName = nameOf(parent) || '';
    if (typeof g.isCellLocked === 'function' && g.isCellLocked(parent)) return 'locked';
    var model = g.getModel();
    if (!model.isVisible(parent)) model.setVisible(parent, true);
    try { g.setDefaultParent(parent); } catch (e) { /* 忽略 */ }
    var seq = nextComponentSeq(flowId);
    var width = 200;
    // 圆形必须是正圆：宽 = 高 = 200；之后用户仍可用画布原生手柄拉成椭圆。
    var tall = shape === 'ellipse' ? 200 : 120;
    var point = g.getCenterInsertPoint(new mxRectangleCtor(0, 0, width, tall));
    // 同一节点连建几块时往右下错开，别叠成一坨（用户再拖到实际位置）
    var cascade = ((seq - 1) % 8) * 18;
    point.x += cascade;
    point.y += cascade;
    var palette = layerPalette(layerName || node.layer || '');
    var style = (shape === 'ellipse' ? 'ellipse;' : '')
      + componentBaseStyle(palette) + componentLwStyle(flowId, seq, height);
    var cell = null;
    state.syncing = true;
    model.beginUpdate();
    try {
      cell = g.insertVertex(parent, 'lw-area:' + flowId + ':' + seq,
        componentValue(name, seq, height, false, palette),
        point.x, point.y, width, tall, style);
      if (cell) g.setSelectionCell(cell);
    } finally {
      model.endUpdate();
      state.syncing = false;
    }
    if (!cell) return 'no-cell';
    post({ lw: 'component:added', id: cell.id, flowId: flowId, seq: seq, layer: layerName });
    reportWarnings();
    scheduleMeasure();
    return 'ok';
  }

  // ---------------------------------------------------------------------------
  // 概括图不规则形状：画轮廓模式 + 顶点手柄。
  // polyCoords 口径（读 workbench/vendor/drawio/js/diagramly/Dialogs.js:30177-30188 / 31496-31500 确认）：
  //   归一化 0~1 相对 cell 包围盒；polyline 取 1 表示开放折线，闭合填充不写这个键。
  // ---------------------------------------------------------------------------

  function round4(value) {
    var n = Number(value);
    if (!isFinite(n)) return 0;
    return Math.round(n * 10000) / 10000;
  }

  /** style 是不是 drawio 的闭合多边形（只看 style，不看 id）。 */
  function styleHasPolygon(cell) {
    var g = graph();
    if (!g || !cell) return false;
    var style = '';
    try { style = String(g.getModel().getStyle(cell) || ''); } catch (e) { return false; }
    return /(?:^|;)shape=mxgraph\.basic\.polygon(?:;|$)/.test(style);
  }

  /** cell 的 polyCoords（0~1 相对坐标）；不是多边形 / 点不够 / 解析失败返回 null。 */
  function readPolyCoords(cell) {
    var raw = styleValue(cell, 'polyCoords');
    if (!raw) return null;
    var coords = null;
    try { coords = JSON.parse(raw); } catch (e) { return null; }
    if (!Array.isArray(coords) || coords.length < 3) return null;
    return coords;
  }

  /** 图坐标 ↔ 页面坐标：view.scale / view.translate + 最外层 svg 的 rect（与 measureSelection 同一套）。 */
  function viewMap() {
    var g = graph();
    if (!g) return null;
    var view = g.getView && g.getView();
    var canvas = (view && view.canvas && view.canvas.ownerSVGElement)
      || (g.container && g.container.querySelector ? g.container.querySelector('svg') : null);
    if (!view || !canvas) return null;
    return {
      rect: canvas.getBoundingClientRect(),
      scale: Number(view.scale) || 1,
      tx: Number(view.translate && view.translate.x) || 0,
      ty: Number(view.translate && view.translate.y) || 0,
    };
  }

  function graphToPage(gx, gy) {
    var m = viewMap();
    if (!m) return null;
    return [m.rect.left + gx * m.scale + m.tx, m.rect.top + gy * m.scale + m.ty];
  }

  function pageToGraph(clientX, clientY) {
    var m = viewMap();
    if (!m) return null;
    return [(clientX - m.rect.left - m.tx) / m.scale, (clientY - m.rect.top - m.ty) / m.scale];
  }

  /** 预览线 / 顶点手柄那一层：挂在 body 上、不写进图里；容器 pointer-events:none，只有手柄自己吃事件。 */
  function ensureShapeLayer() {
    if (state.shapeHost && state.shapeHost.parentNode) return state.shapeHost;
    var host = document.createElement('div');
    host.className = 'lw-shape-host';
    host.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;'
      + 'pointer-events:none;overflow:visible;z-index:2147483000;';
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'lw-shape-svg');
    svg.style.cssText = 'display:block;width:100%;height:100%;overflow:visible;';
    host.appendChild(svg);
    var handles = document.createElement('div');
    handles.setAttribute('class', 'lw-poly-handles');
    handles.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
    host.appendChild(handles);
    document.body.appendChild(host);
    state.shapeHost = host;
    state.shapeSvg = svg;
    state.shapeHandles = handles;
    return host;
  }

  function clearShapeLayer() {
    if (state.shapeSvg) state.shapeSvg.innerHTML = '';
    if (state.shapeHandles) state.shapeHandles.innerHTML = '';
  }

  /** 画轮廓预览：已点连线 + 到光标的橡皮筋 + 首点提示（都是页面坐标）。 */
  function renderPolyDraft() {
    var draft = state.polyDraw;
    if (!draft || !state.shapeSvg) return;
    var svg = state.shapeSvg;
    svg.innerHTML = '';
    var pts = [];
    for (var i = 0; i < draft.points.length; i += 1) {
      var page = graphToPage(draft.points[i][0], draft.points[i][1]);
      if (page) pts.push(page);
    }
    var fmt = function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); };
    if (pts.length > 1) {
      svg.appendChild(svgNode('polyline', {
        points: pts.map(fmt).join(' '), fill: 'none', stroke: '#4aa3ff',
        'stroke-width': '1.6', 'stroke-linejoin': 'round',
      }));
    }
    if (pts.length && draft.hover) {
      var last = pts[pts.length - 1];
      svg.appendChild(svgNode('line', {
        x1: last[0].toFixed(1), y1: last[1].toFixed(1),
        x2: Number(draft.hover[0]).toFixed(1), y2: Number(draft.hover[1]).toFixed(1),
        stroke: '#4aa3ff', 'stroke-width': '1.2', 'stroke-dasharray': '5 3', opacity: '0.85',
      }));
      if (pts.length >= 2) {
        svg.appendChild(svgNode('line', {
          x1: Number(draft.hover[0]).toFixed(1), y1: Number(draft.hover[1]).toFixed(1),
          x2: pts[0][0].toFixed(1), y2: pts[0][1].toFixed(1),
          stroke: '#4aa3ff', 'stroke-width': '1', 'stroke-dasharray': '3 3', opacity: '0.5',
        }));
      }
    }
    for (var k = 0; k < pts.length; k += 1) {
      svg.appendChild(svgNode('circle', {
        cx: pts[k][0].toFixed(1), cy: pts[k][1].toFixed(1),
        r: k === 0 ? '5' : '3.2', fill: '#0f1216', stroke: '#4aa3ff', 'stroke-width': '1.6',
      }));
    }
  }

  /** 退出画轮廓模式：摘监听 + 清预览（结束 / 取消都走这里，画布上不留残影）。 */
  function exitPolygonDraw() {
    var draft = state.polyDraw;
    if (!draft) return false;
    state.polyDraw = null;
    var g = graph();
    var container = g && g.container;
    if (container) {
      container.removeEventListener('mousedown', draft.onMouseDown, true);
      container.removeEventListener('contextmenu', draft.onContext, true);
      container.removeEventListener('dblclick', draft.onDbl, true);
      container.removeEventListener('mousemove', draft.onMove, true);
      try { container.style.cursor = ''; } catch (e) { /* 忽略 */ }
    }
    window.removeEventListener('keydown', draft.onKey, true);
    clearShapeLayer();
    return true;
  }

  /** 用画好的折线建组件：geometry = 点集包围盒，polyCoords = 归一化坐标（闭合，不写 polyline）。 */
  function insertPolygonComponent(payload, points) {
    var g = graph();
    if (!g || !points || points.length < 3) return 'too-few';
    var model = g.getModel();
    var flowId = String(payload && payload.flowId || '').trim();
    if (!flowId) return 'no-flow';
    var node = state.sync.nodes[flowId] || {};
    var name = String(payload.name || node.label || flowId);
    var height = Number(payload.height);
    if (!isFinite(height)) height = componentHeightOf(null, node);
    if (!isFinite(height)) height = 0;
    var layerName = String(bandLayerForHeight(height) || payload.layer || node.layer || '');
    var parent = layerName ? ensureLayerCell(layerName) : g.getDefaultParent();
    if (!parent) return 'no-layer';
    if (!layerName) layerName = nameOf(parent) || '';
    if (typeof g.isCellLocked === 'function' && g.isCellLocked(parent)) return 'locked';
    if (!model.isVisible(parent)) model.setVisible(parent, true);
    try { g.setDefaultParent(parent); } catch (e) { /* 忽略 */ }
    var seq = nextComponentSeq(flowId);
    var minX = Number(points[0][0]);
    var maxX = minX;
    var minY = Number(points[0][1]);
    var maxY = minY;
    for (var i = 1; i < points.length; i += 1) {
      minX = Math.min(minX, Number(points[i][0]));
      maxX = Math.max(maxX, Number(points[i][0]));
      minY = Math.min(minY, Number(points[i][1]));
      maxY = Math.max(maxY, Number(points[i][1]));
    }
    var w = Math.max(8, maxX - minX);
    var h = Math.max(8, maxY - minY);
    var coords = points.map(function (p) {
      return [round4((Number(p[0]) - minX) / w), round4((Number(p[1]) - minY) / h)];
    });
    var palette = layerPalette(layerName || node.layer || '');
    var style = 'shape=mxgraph.basic.polygon;polyCoords=' + JSON.stringify(coords) + ';'
      + componentBaseStyle(palette) + componentLwStyle(flowId, seq, height);
    var cell = null;
    state.syncing = true;
    model.beginUpdate();
    try {
      cell = g.insertVertex(parent, 'lw-area:' + flowId + ':' + seq,
        componentValue(name, seq, height, false, palette),
        minX, minY, w, h, style);
      if (cell) g.setSelectionCell(cell);
    } finally {
      model.endUpdate();
      state.syncing = false;
    }
    if (!cell) return 'no-cell';
    post({ lw: 'component:added', id: cell.id, flowId: flowId, seq: seq, layer: layerName });
    reportWarnings();
    scheduleMeasure();
    scheduleConceptItems();
    return 'ok';
  }

  /** 开始画轮廓：鼠标事件在捕获阶段全拦下来，mxGraph 收不到 → 不会框选 / 拖动 / 选中。 */
  function startPolygonDraw(payload) {
    var g = graph();
    if (!g || !g.container) return 'no-graph';
    var flowId = String(payload && payload.flowId || '').trim();
    if (!flowId) return 'no-flow';
    exitPolygonDraw();
    ensureShapeLayer();
    var draft = {
      flowId: flowId,
      name: String(payload.name || ''),
      height: Number(payload.height),
      layer: String(payload.layer || ''),
      points: [],
      hover: null,
    };
    var container = g.container;
    draft.onMouseDown = function (evt) {
      if (state.polyDraw !== draft) return;
      if (evt.button === 2) {
        evt.preventDefault();
        evt.stopPropagation();
        exitPolygonDraw();
        return;
      }
      if (evt.button !== 0) return;
      evt.preventDefault();
      evt.stopPropagation();
      // 双击的第二下不再加点：收盘交给 dblclick
      if (evt.detail > 1) return;
      var p = pageToGraph(evt.clientX, evt.clientY);
      if (!p) return;
      if (draft.points.length >= 3) {
        var first = graphToPage(draft.points[0][0], draft.points[0][1]);
        if (first && Math.hypot(first[0] - evt.clientX, first[1] - evt.clientY) <= 9) {
          finishPolygonDraw();
          return;
        }
      }
      draft.points.push(p);
      draft.hover = null;
      renderPolyDraft();
    };
    draft.onMove = function (evt) {
      if (state.polyDraw !== draft) return;
      draft.hover = [evt.clientX, evt.clientY];
      renderPolyDraft();
    };
    draft.onDbl = function (evt) {
      if (state.polyDraw !== draft) return;
      evt.preventDefault();
      evt.stopPropagation();
      finishPolygonDraw();
    };
    draft.onContext = function (evt) {
      if (state.polyDraw !== draft) return;
      evt.preventDefault();
      evt.stopPropagation();
      exitPolygonDraw();
    };
    draft.onKey = function (evt) {
      if (state.polyDraw !== draft) return;
      if (evt.key === 'Escape' || evt.keyCode === 27) {
        evt.preventDefault();
        evt.stopPropagation();
        exitPolygonDraw();
        return;
      }
      if (evt.key === 'Enter' || evt.keyCode === 13) {
        evt.preventDefault();
        evt.stopPropagation();
        finishPolygonDraw();
      }
    };
    state.polyDraw = draft;
    container.addEventListener('mousedown', draft.onMouseDown, true);
    container.addEventListener('contextmenu', draft.onContext, true);
    container.addEventListener('dblclick', draft.onDbl, true);
    container.addEventListener('mousemove', draft.onMove, true);
    window.addEventListener('keydown', draft.onKey, true);
    try { container.style.cursor = 'crosshair'; } catch (e) { /* 忽略 */ }
    renderPolyDraft();
    return 'ok';
  }

  function finishPolygonDraw() {
    var draft = state.polyDraw;
    if (!draft) return 'no-draft';
    var points = draft.points.slice();
    var payload = { flowId: draft.flowId, name: draft.name, height: draft.height, layer: draft.layer };
    exitPolygonDraw();
    if (points.length < 3) {
      post({ lw: 'component:draw-cancel', reason: 'too-few' });
      return 'too-few';
    }
    return insertPolygonComponent(payload, points);
  }

  /** 选中不规则形状时在顶点放小圆手柄；其它选中 / 取消选中一律清空。 */
  function renderPolyHandles() {
    if (state.polyHandleDrag) return;   // 拖动中不重建手柄（不然拖的那个会被换掉）
    if (!state.shapeHandles) return;
    state.shapeHandles.innerHTML = '';
    if (noLayers) return;
    var g = graph();
    if (!g) return;
    var cells = [];
    try { cells = g.getSelectionCells() || []; } catch (e) { cells = []; }
    if (cells.length !== 1) return;
    var cell = cells[0];
    if (!cell || !styleHasPolygon(cell)) return;
    var coords = readPolyCoords(cell);
    var geom = null;
    try { geom = g.getModel().getGeometry(cell); } catch (e) { geom = null; }
    if (!coords || !geom) return;
    if (!g.getModel().isVisible(cell)) return;
    ensureShapeLayer();
    for (var i = 0; i < coords.length; i += 1) {
      var page = graphToPage(
        Number(geom.x) + Number(coords[i][0]) * Number(geom.width),
        Number(geom.y) + Number(coords[i][1]) * Number(geom.height)
      );
      if (!page) continue;
      var dot = document.createElement('div');
      dot.className = 'lw-poly-handle';
      dot.style.cssText = 'position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;'
        + 'border-radius:50%;background:#0f1216;border:2px solid #4aa3ff;box-sizing:border-box;'
        + 'pointer-events:auto;cursor:crosshair;left:' + page[0].toFixed(1) + 'px;top:' + page[1].toFixed(1) + 'px;';
      dot.addEventListener('mousedown', (function (index) {
        return function (evt) { startPolyHandleDrag(evt, cell, index); };
      }(i)));
      state.shapeHandles.appendChild(dot);
    }
  }

  /** 拖一个顶点：拖动中只画草稿，松手才写回一次（一次撤销）。 */
  function startPolyHandleDrag(evt, cell, index) {
    if (evt.button !== 0) return;
    evt.preventDefault();
    evt.stopPropagation();
    var g = graph();
    if (!g) return;
    var coords = readPolyCoords(cell);
    var geom = null;
    try { geom = g.getModel().getGeometry(cell); } catch (e) { return; }
    if (!coords || !geom) return;
    var abs = [];
    for (var i = 0; i < coords.length; i += 1) {
      abs.push([
        Number(geom.x) + Number(coords[i][0]) * Number(geom.width),
        Number(geom.y) + Number(coords[i][1]) * Number(geom.height),
      ]);
    }
    var drag = { cell: cell, index: index, abs: abs };
    state.polyHandleDrag = drag;
    function onMove(e2) {
      var p = pageToGraph(e2.clientX, e2.clientY);
      if (!p) return;
      drag.abs[index] = p;
      renderPolyHandleDraft(drag);
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseup', onUp, true);
      state.polyHandleDrag = null;
      applyPolyHandleDrag(drag);
    }
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('mouseup', onUp, true);
  }

  function renderPolyHandleDraft(drag) {
    if (!state.shapeSvg) return;
    var svg = state.shapeSvg;
    svg.innerHTML = '';
    var pts = [];
    for (var i = 0; i < drag.abs.length; i += 1) {
      var page = graphToPage(drag.abs[i][0], drag.abs[i][1]);
      if (page) pts.push(page);
    }
    if (pts.length < 2) return;
    svg.appendChild(svgNode('polygon', {
      points: pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' '),
      fill: '#4aa3ff', 'fill-opacity': '0.10', stroke: '#4aa3ff', 'stroke-width': '1.6',
    }));
  }

  /** 松手写回：geometry 换新包围盒 + polyCoords 归一化，再立刻报一次参考层。 */
  function applyPolyHandleDrag(drag) {
    var g = graph();
    if (!g || !drag || !drag.cell) return;
    var pts = drag.abs;
    if (!pts || pts.length < 3) return;
    var minX = Number(pts[0][0]);
    var maxX = minX;
    var minY = Number(pts[0][1]);
    var maxY = minY;
    for (var i = 1; i < pts.length; i += 1) {
      minX = Math.min(minX, Number(pts[i][0]));
      maxX = Math.max(maxX, Number(pts[i][0]));
      minY = Math.min(minY, Number(pts[i][1]));
      maxY = Math.max(maxY, Number(pts[i][1]));
    }
    var w = Math.max(8, maxX - minX);
    var h = Math.max(8, maxY - minY);
    var coords = pts.map(function (p) {
      return [round4((Number(p[0]) - minX) / w), round4((Number(p[1]) - minY) / h)];
    });
    var model = g.getModel();
    var geo = model.getGeometry(drag.cell);
    if (!geo) return;
    geo = geo.clone();
    geo.x = minX;
    geo.y = minY;
    geo.width = w;
    geo.height = h;
    state.syncing = true;
    model.beginUpdate();
    try {
      model.setGeometry(drag.cell, geo);
      g.setCellStyles('polyCoords', JSON.stringify(coords), [drag.cell]);
    } finally {
      model.endUpdate();
      state.syncing = false;
    }
    if (state.shapeSvg) state.shapeSvg.innerHTML = '';
    scheduleMeasure();
    // 松手立刻报一次参考层（不等 250ms 防抖），2D / 3D 马上跟上
    clearTimeout(state.conceptItemTimer);
    reportConceptItems();
    renderPolyHandles();
  }

  /** 双击组件第二行改高度（`高12米`）：写回 lwHeight，再按区间重算标签 / 图层 / 红字。
   *  超过来源节点区间不拦，交给红字提示 + 按高度换层。 */
  function detectComponentHeightChanges() {
    if (noLayers || state.syncing) return false;
    var g = graph();
    if (!g) return false;
    var model = g.getModel();
    var changed = false;
    state.syncing = true;
    try {
      contentCells().forEach(function (cell) {
        var flowId = styleValue(cell, 'lwFlow');
        if (!flowId || !state.sync.nodes[flowId]) return;
        var value = String(model.getValue(cell) || '');
        var parts = value.split(/<br\s*\/?>/i);
        if (parts.length < 2) return;
        var meta = parts.slice(1).join(' ').replace(/<[^>]*>/g, '');
        var match = /高\s*(-?\d+(?:\.\d+)?)\s*(?:米|m)/i.exec(meta);
        if (!match) return;
        var want = Number(match[1]);
        if (!isFinite(want) || want < 0) return;
        var current = Number(styleValue(cell, 'lwHeight'));
        if (isFinite(current) && Math.abs(current - want) < 1e-6) return;
        g.setCellStyles('lwHeight', shortNum(want), [cell]);
        changed = true;
      });
    } finally {
      state.syncing = false;
    }
    if (changed) {
      syncComponentLabels();
      reportWarnings();
      scheduleMeasure();
      measureSelection();
    }
    return changed;
  }

  /** 双击组件改第一行 → 把新名字报给宿主（宿主改 flow 节点名，再把两边同步回来）。 */
  function detectComponentRename() {
    if (noLayers || state.syncing) return;
    var g = graph();
    if (!g) return;
    var model = g.getModel();
    var pending = null;
    var normalize = false;
    contentCells().forEach(function (cell) {
      if (pending) return;
      var flowId = styleValue(cell, 'lwFlow');
      if (!flowId) return;
      var node = state.sync.nodes[flowId];
      if (!node) return;
      var seq = Number(styleValue(cell, 'lwSeq')) || 1;
      var first = firstLine(model.getValue(cell));
      var expected = String(node.label || '') + ' A' + seq;
      if (first === expected) return;
      var name = String(first || '').replace(/\s*A\d+\s*$/, '').trim();
      if (!name || name === node.label) {
        // 只丢了编号 / 空标签：不用惊动宿主，直接把这一格按 flow 节点归一
        normalize = true;
        return;
      }
      pending = { flowId: flowId, name: name };
    });
    if (!pending) {
      if (normalize) syncComponentLabels();
      return;
    }
    if (Date.now() < state.suppressRenameUntil) return;
    state.suppressRenameUntil = Date.now() + 2500;
    post({ lw: 'component:rename', flowId: pending.flowId, name: pending.name });
  }

  /** 内容变化：重算标注；概念图里再防抖检查一次「组件第一行是不是被改过 / 第二行高度改了没」。 */
  function onContentChange() {
    // 概念图：图元实时上报不看 busy / syncing（否则桥自己改图时会漏报，宿主参考层就停在旧内容）
    if (!noLayers) scheduleConceptItems();
    if (state.syncing || state.busy) return;
    scheduleMeasure();
    if (noLayers) { scheduleFlowNodes(); return; }
    clearTimeout(state.renameTimer);
    state.renameTimer = setTimeout(function () {
      detectComponentHeightChanges();
      detectComponentRename();
      reportWarnings();
    }, 350);
  }

  /** 图层面板里点某一层只切当前编辑层（不改显隐）：左栏选中态也要跟着走。 */
  function hookCurrentLayer(g) {
    if (!g || g.__lwCurrentHooked || typeof g.addListener !== 'function') return;
    g.__lwCurrentHooked = true;
    g.addListener('defaultParentChanged', function () {
      if (state.busy || state.syncing) return;
      report('', null, null, false, true);
    });
  }

  /** 画布上选中一个组件：把它的楼层报给宿主（左栏图层条跟着选中这一层），
   *  drawio 自己的当前编辑层也切过去——接着画的形状就落在同一层。
   *  只认单个选中 + 楼层图层：多选、标记、图例、取消选中都不动左栏。 */
  function reportComponentSelect() {
    if (noLayers || state.syncing || state.busy) return;
    var g = graph();
    if (!g) return;
    var cells = [];
    try { cells = g.getSelectionCells() || []; } catch (e) { cells = []; }
    var layer = '';
    var id = '';
    if (cells.length === 1 && cells[0] && !cells[0].edge) {
      var parent = g.getModel().getParent(cells[0]);
      var name = parent ? nameOf(parent) : '';
      if (floorNo(name)) {
        layer = name;
        id = String(cells[0].getId ? cells[0].getId() : cells[0].id || '');
      }
    }
    if (layer) {
      var layerCell = layerCellByName(layer);
      if (layerCell && g.getDefaultParent() !== layerCell) {
        // 只切当前编辑层。包在 busy 里：这次 defaultParentChanged 不算「在图层窗口里点了某一层」，
        // 否则宿主会跟着把其它层都藏掉（选中组件不等于只看这一层）。
        startLayersBusy();
        try { g.setDefaultParent(layerCell); } catch (e) { /* 忽略 */ } finally { endLayersBusy(); }
      }
    }
    // 不去重：宿主可能刚被点了「总览」（它自己把选中态清成空），同一层也要再报一次才亮得回来。
    post({ lw: 'component:select', layer: layer, id: id });
  }

  /** 把内容监听 / 选中监听 / 缩放滚动监听挂到当前 graph 上（换图换 model 时补挂）。 */
  function hookContent(g) {
    if (!g || !g.getModel) return;
    var model = g.getModel();
    var changeEvent = (window.mxEvent && window.mxEvent.CHANGE) || 'change';
    if (state.contentModel !== model) {
      state.contentModel = model;
      model.addListener(changeEvent, onContentChange);
    }
    if (state.measureHooked) return;
    state.measureHooked = true;
    try {
      var sel = g.getSelectionModel && g.getSelectionModel();
      if (sel) {
        sel.addListener(changeEvent, function () {
          // 选中 / 取消选中要立刻反映：不等 rAF（窗口在后台时会被节流）
          measureSelection();
          ensureMeasureTimer();
          scheduleMeasure();
          // 选中的组件在哪一层：左栏图层条跟着选中（图解见文件头）
          reportComponentSelect();
          // 流程图：把选中的 flow 节点报给宿主（分屏右侧气泡图跟着亮）
          if (noLayers) reportFlowSelect();
        });
      }
      var view = g.getView && g.getView();
      if (view && window.mxEvent) {
        view.addListener(window.mxEvent.SCALE_AND_TRANSLATE, scheduleMeasure);
      }
      if (g.container) g.container.addEventListener('scroll', scheduleMeasure, true);
      window.addEventListener('resize', scheduleMeasure);
    } catch (e) { /* 监听挂不上就退回定时器 */ }
  }

  // ---- 选中组件时长宽 / 名称标注（画在 iframe 自己的 body 上，不写进图里，不选中就消失） ----
  var SVG_NS = 'http://www.w3.org/2000/svg';

  function ensureOverlay() {
    if (state.overlay && state.overlay.parentNode) return state.overlay;
    // 不要直接挂在 body 上：drawio 的 body 本身就是 .geEditor，`.geEditor>svg` 会把它
    // margin 到 -9999px、z-index:-1（那是它给离屏 SVG 用的样式）。套一层 div 躲开这条规则。
    var host = document.createElement('div');
    host.className = 'lw-measure-host';
    host.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;'
      + 'pointer-events:none;overflow:visible;z-index:2147483000;';
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'lw-measure');
    svg.style.cssText = 'display:block;width:100%;height:100%;overflow:visible;';
    host.appendChild(svg);
    document.body.appendChild(host);
    state.overlayHost = host;
    state.overlay = svg;
    return svg;
  }

  function removeOverlay() {
    var host = state.overlayHost;
    if (host && host.parentNode) host.parentNode.removeChild(host);
    else if (state.overlay && state.overlay.parentNode) state.overlay.parentNode.removeChild(state.overlay);
    state.overlay = null;
    state.overlayHost = null;
  }

  function svgNode(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (key) { el.setAttribute(key, attrs[key]); });
    return el;
  }

  function textWidth(text) {
    var width = 0;
    String(text).split('').forEach(function (ch) {
      width += ch.charCodeAt(0) > 255 ? 11 : 6.4;
    });
    return width;
  }

  function drawLabel(svg, cx, cy, text, opts) {
    var o = opts || {};
    var pad = 6;
    var width = textWidth(text) + pad * 2;
    var high = 17;
    var box = svgNode('rect', {
      x: cx - width / 2, y: cy - high + 4, width: width, height: high, rx: 3,
      fill: '#0d1117', 'fill-opacity': o.opacity == null ? 0.9 : o.opacity,
      stroke: o.stroke || 'none', 'stroke-width': 1,
    });
    svg.appendChild(box);
    var label = svgNode('text', {
      x: cx, y: cy, 'text-anchor': 'middle', fill: o.color || '#9fe3ff',
      'font-family': 'Consolas, ui-monospace, monospace', 'font-size': o.size || 11,
    });
    label.textContent = text;
    svg.appendChild(label);
    return { width: width, height: high };
  }

  /** 选中一个组件：上边标长（X）、右边标宽（Y），左下方一块「区域 编号 高」的标签。 */
  function drawMeasure(svg, x, y, w, h, widthM, heightM, info) {
    var color = '#5ad0ff';
    var line = { stroke: color, 'stroke-width': 1 };
    var faint = { stroke: color, 'stroke-width': 1, 'stroke-dasharray': '3 4', 'stroke-opacity': 0.35 };
    var top = Math.max(20, y - 26);
    var right = Math.min(window.innerWidth - 8, x + w + 26);

    // 上：长
    svg.appendChild(svgNode('line', Object.assign({ x1: x, y1: y, x2: x, y2: top }, faint)));
    svg.appendChild(svgNode('line', Object.assign({ x1: x + w, y1: y, x2: x + w, y2: top }, faint)));
    svg.appendChild(svgNode('line', Object.assign({ x1: x, y1: top, x2: x + w, y2: top }, line)));
    svg.appendChild(svgNode('line', Object.assign({ x1: x, y1: top - 5, x2: x, y2: top + 5 }, line)));
    svg.appendChild(svgNode('line', Object.assign({ x1: x + w, y1: top - 5, x2: x + w, y2: top + 5 }, line)));
    drawLabel(svg, x + w / 2, top - 7, widthM.toFixed(1) + ' m', { color: '#9fe3ff', opacity: 0.92 });

    // 右：宽
    svg.appendChild(svgNode('line', Object.assign({ x1: x + w, y1: y, x2: right, y2: y }, faint)));
    svg.appendChild(svgNode('line', Object.assign({ x1: x + w, y1: y + h, x2: right, y2: y + h }, faint)));
    svg.appendChild(svgNode('line', Object.assign({ x1: right, y1: y, x2: right, y2: y + h }, line)));
    svg.appendChild(svgNode('line', Object.assign({ x1: right - 5, y1: y, x2: right + 5, y2: y }, line)));
    svg.appendChild(svgNode('line', Object.assign({ x1: right - 5, y1: y + h, x2: right + 5, y2: y + h }, line)));
    var side = svgNode('text', {
      x: 0, y: 0, 'text-anchor': 'middle', fill: '#9fe3ff',
      'font-family': 'Consolas, ui-monospace, monospace', 'font-size': 11,
      transform: 'translate(' + (right + 14) + ',' + (y + h / 2) + ') rotate(90)',
    });
    side.textContent = heightM.toFixed(1) + ' m';
    svg.appendChild(side);

    // 组件内左下：所属区域 / 编号 / 高度（超出区间时红字）
    if (info && info.text) {
      var infoColor = info.color || '#dfe9f5';
      var box = drawLabel(svg, x + 8 + (textWidth(info.text) + 12) / 2, y + h - 12, info.text, {
        color: infoColor, opacity: 0.86, stroke: 'rgba(90,208,255,.45)', size: 11.5,
      });
      if (box.width + 16 > w) {
        // 组件太窄：标签挪到上边尺寸线的左边，别压出组件
        var last = svg.lastChild;
        svg.removeChild(last);
        svg.removeChild(svg.lastChild);
        drawLabel(svg, x + w / 2, top - 28, info.text, { color: infoColor, opacity: 0.86, size: 11.5 });
      }
    }
  }

  function scheduleMeasure() {
    if (state.measureQueued) return;
    state.measureQueued = true;
    var run = function () {
      state.measureQueued = false;
      measureSelection();
      // 顶点手柄跟选中态 / 缩放平移一起刷新（只对不规则形状出现）
      renderPolyHandles();
    };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function ensureMeasureTimer() {
    if (state.measureTimer || typeof document === 'undefined' || !document.body) return;
    state.measureTimer = setInterval(function () {
      if (!document.hidden) { measureSelection(); renderPolyHandles(); }
    }, 150);
  }

  function stopMeasureTimer() {
    if (state.measureTimer) {
      clearInterval(state.measureTimer);
      state.measureTimer = 0;
    }
  }

  function isMarkerCell(cell) {
    var id = String(cell && (cell.getId ? cell.getId() : cell.id) || '');
    if (/^M\d+$/.test(id)) return true;
    if (/^lw-(legend|bg|group|scene)/.test(id)) return true;
    var g = graph();
    if (!g) return true;
    var style = '';
    try { style = g.getModel().getStyle(cell) || ''; } catch (e) { return true; }
    return /^text\b/i.test(String(style));
  }

  function infoFor(cell) {
    var g = graph();
    if (!g) return null;
    var flowId = styleValue(cell, 'lwFlow');
    if (flowId && state.sync.nodes[flowId]) {
      var node = state.sync.nodes[flowId];
      var seq = Number(styleValue(cell, 'lwSeq')) || 1;
      var text = String(node.label || '') + ' A' + seq;
      var height = componentHeightOf(cell, node);
      if (height != null && isFinite(Number(height))) text += ' 高' + shortNum(height) + '米';
      var interval = Array.isArray(node.interval) && node.interval.length === 2 ? node.interval : null;
      var out = false;
      if (interval && height != null) {
        out = Number(height) < Number(interval[0]) - 1e-6 || Number(height) > Number(interval[1]) + 1e-6;
        text += '（区间' + shortNum(interval[0]) + '~' + shortNum(interval[1]) + '米）';
        if (out) text += ' · 超出';
      }
      return { text: text, color: out ? '#ff6b6b' : '#dfe9f5' };
    }
    var area = state.sync.areas[String(cell.getId ? cell.getId() : cell.id || '')];
    if (area) {
      var z0 = Number(area.zmin);
      var z1 = Number(area.zmax);
      var label = (String(area.id || '') + ' ' + String(area.name || '')).trim();
      if (isFinite(z0) && isFinite(z1) && z1 > z0) label += ' 高' + shortNum(z1 - z0) + '米';
      return { text: label, color: '#dfe9f5' };
    }
    var plain = firstLine(g.getModel().getValue(cell));
    return plain ? { text: plain, color: '#dfe9f5' } : null;
  }

  function measureSelection() {
    if (noLayers) { removeOverlay(); stopMeasureTimer(); return; }
    if (typeof document === 'undefined' || !document.body) return;
    var g = graph();
    if (!g) { stopMeasureTimer(); removeOverlay(); return; }
    var cells = [];
    try { cells = g.getSelectionCells() || []; } catch (e) { cells = []; }
    if (cells.length !== 1 || cells[0].edge === true) {
      removeOverlay();
      stopMeasureTimer();
      return;
    }
    var cell = cells[0];
    if (!cell.geometry || isMarkerCell(cell)) {
      removeOverlay();
      stopMeasureTimer();
      return;
    }
    var model = g.getModel();
    if (!model.isVisible(cell) || (typeof g.isCellVisible === 'function' && !g.isCellVisible(cell))) {
      removeOverlay();
      stopMeasureTimer();
      return;
    }
    var st = null;
    try { st = g.view.getState(cell); } catch (e) { st = null; }
    // view.canvas 是画内容的那层 <g>（getBoundingClientRect 带变换，不能用）；要最外层 <svg>。
    var canvas = (g.view.canvas && g.view.canvas.ownerSVGElement)
      || (g.container && g.container.querySelector ? g.container.querySelector('svg') : null);
    if (!st || !canvas) { removeOverlay(); return; }
    var rect = canvas.getBoundingClientRect();
    var x = rect.left + st.x;
    var y = rect.top + st.y;
    var w = st.width;
    var h = st.height;
    if (w < 6 || h < 6) { removeOverlay(); return; }
    var scale = Number(state.sync.scale) > 0 ? Number(state.sync.scale) : 10;
    var widthM = Math.abs(Number(cell.geometry.width) || 0) / scale;
    var heightM = Math.abs(Number(cell.geometry.height) || 0) / scale;
    var svg = ensureOverlay();
    svg.innerHTML = '';
    drawMeasure(svg, x, y, w, h, widthM, heightM, infoFor(cell));
  }

  window.addEventListener('message', function (event) {
    var raw = event.data;
    if (typeof raw !== 'string' || raw.indexOf('"lw"') < 0) return;
    var data = null;
    try { data = JSON.parse(raw); } catch (e) { return; }
    if (!data || typeof data !== 'object' || !data.lw) return;
    if (!state.ready) { post({ lw: 'layers', layers: [], current: '', error: 'bridge-not-ready' }); return; }
    // 换图后 drawio 可能换一个 model 实例：每条宿主消息都补一次绑定（同一个 model 只挂一次）。
    watchLayerModel();
    if (data.lw === 'layers:set') { applyVisibility(data.show, data.current); return; }
    if (data.lw === 'layers:list') { report(); return; }
    if (data.lw === 'layers:add') { addLayer(data.name); return; }
    if (data.lw === 'layers:remove') { removeLayersByName(data.names); return; }
    if (data.lw === 'component:count') {
      var counted = componentCountsForFlow(data.flowIds);
      post({
        lw: 'component:count',
        ids: data.flowIds,
        counts: counted.counts,
        byLayer: counted.byLayer,
        total: counted.total,
      });
      return;
    }
    if (data.lw === 'component:remove') { removeComponentsForFlow(data.flowIds); return; }
    if (data.lw === 'component:orphans') {
      var orphans = orphanComponents();
      post({ lw: 'component:orphans', total: orphans.total, byLayer: orphans.byLayer, flowIds: orphans.flowIds });
      return;
    }
    if (data.lw === 'select-all') { selectAllContent(); return; }
    if (data.lw === 'shape') { insertShape(String(data.shape || ''), data.value == null ? '' : String(data.value)); return; }
    if (data.lw === 'component:add') { addComponent(data); return; }
    if (data.lw === 'component:draw-polygon') { startPolygonDraw(data); return; }
    if (data.lw === 'component:remap') {
      applyComponentRemap(data.map || {});
      syncComponentLabels();
      reportWarnings();
      scheduleMeasure();
      return;
    }
    if (data.lw === 'flow:nodes:list') { reportFlowNodes(); return; }
    if (data.lw === 'flow:select') { selectFlowNodeFromHost(String(data.id || '')); return; }
    if (data.lw === 'flow:set-label') { setFlowNodeLabelFromHost(String(data.id || ''), String(data.label || '')); return; }
    if (data.lw === 'concept:items:list') { reportConceptItems(); return; }
    if (data.lw === 'flow:rename') { renameFlowCell(data.cellId, data.name); return; }
    if (data.lw === 'saved') {
      // 保存后宿主还可能推一次同步（标签 / 颜色），那会把 drawio 的 modified 又置回 true；
      // 标记清除放在最后，关窗时 drawio 的 beforeunload 就不会再拦。
      var savedUi = state.ui;
      if (savedUi && savedUi.editor) {
        savedUi.editor.modified = false;
        try { if (savedUi.clearStatus) savedUi.clearStatus(); } catch (e) { /* 忽略 */ }
      }
      return;
    }
    if (data.lw === 'set-modified') {
      var modUi = state.ui;
      if (modUi && modUi.editor) modUi.editor.modified = Boolean(data.modified);
      return;
    }
    if (data.lw === 'modified') {
      // 宿主关窗「保存后关闭」前问一句：编辑器里还有没有没保存的改动（drawio 自己也看这个标记）
      var modUi = state.ui;
      post({ lw: 'modified', modified: Boolean(modUi && modUi.editor && modUi.editor.modified) });
      return;
    }
    if (data.lw === 'sync') { applySync(data.sync); return; }
    if (data.lw === 'view:set') { applyViewFromHost(data.view); return; }
    if (data.lw === 'layers:window') { showLayersWindow(); refreshLayersWindow(); report(); return; }
    if (data.lw === 'hello') {
      // 先把初稿里没名字的那层收成 1F、按 floors 补齐，再推节点 / 区间带：
      // 反过来的话 applySync 会先补一个空的 1F，原来的内容层被挤去 2F（多出一层空层）。
      normalizeLayers(data.floors);
      applySync(data.sync);
      report();
      if (noLayers) scheduleFlowNodes(); else reportConceptItems();
    }
  });

  function capture(ui) {
    state.tries = (state.tries || 0) + 1;
    if (!ui) { state.last = 'no-ui'; return false; }
    if (!ui.editor) { state.last = 'no-editor'; return false; }
    if (!ui.editor.graph) { state.last = 'no-graph'; return false; }
    state.last = 'ok';
    state.ui = ui;
    if (noLayers) disableLayers(ui);
    if (ui.actions && ui.actions.layersWindow) installLayersOverview(ui.actions.layersWindow);
    // 窗口可能在 capture 之后才由 drawio 自己开出来：盯 15 秒，出现就补「总览」行。
    if (!noLayers && !state.overviewPolled) {
      state.overviewPolled = true;
      var overviewTries = 0;
      var overviewPoll = setInterval(function () {
        ensureLayersOverviewInstalled();
        overviewTries += 1;
        if (overviewTries > 60) clearInterval(overviewPoll);
      }, 250);
    }
    watchLayerModel();
    if (!state.ready) {
      state.ready = true;
      state.error = '';
      post({ lw: 'bridge', ready: true });
    }
    if (noLayers) scheduleFlowNodes(); else scheduleConceptItems();
    report();
    return true;
  }

  /** init 刚跑完时 editor/graph 可能还没挂上：盯一会儿再抓，抓不到才算失败。
   *  打包版第一次启动（冷盘 / 杀毒扫描）drawio 要十几秒才把 graph 挂上，所以给足 60 s。 */
  function captureSoon(ui) {
    var tries = 0;
    (function attempt() {
      if (capture(ui)) return;
      tries += 1;
      if (tries < 1200) setTimeout(attempt, 50);
    })();
  }

  // drawio 的 app.min.js 在自己的加载回调里立刻 App.main()（不是等 window load），
  // 任何 setInterval 都抢在它后面 —— 只能挂住赋值那一刻：
  //   ① 挂 window.EditorUi 的赋值（构造器一出现就拿到 prototype）；
  //   ② 在 prototype 上挂 init 的赋值，谁后定义都能包上。
  // 包上 init 才能拿到 App 实例（图层 API 都在实例上）。
  var initHooked = false;

  function wrapInit(fn) {
    if (typeof fn !== 'function' || fn.__lwWrapped) return fn;
    var wrapped = function () {
      var ui = this;
      state.initCalls = (state.initCalls || 0) + 1;
      var value = fn.apply(this, arguments);
      setTimeout(function () { captureSoon(ui); }, 0);
      return value;
    };
    wrapped.__lwWrapped = true;
    initHooked = true;
    return wrapped;
  }

  function hookInit(proto) {
    if (!proto || proto.__lwInitHooked) return;
    try {
      var stored = typeof proto.init === 'function' ? wrapInit(proto.init) : null;
      Object.defineProperty(proto, 'init', {
        configurable: true,
        get: function () { return stored; },
        set: function (fn) { state.initAssigned = (state.initAssigned || 0) + 1; stored = wrapInit(fn); },
      });
      proto.__lwInitHooked = true;
    } catch (e) { state.hookError = String(e); }
  }

  function hookEditorUi() {
    try {
      var ctor = null;
      Object.defineProperty(window, 'EditorUi', {
        configurable: true,
        get: function () { return ctor; },
        set: function (value) {
          state.hookFired = (state.hookFired || 0) + 1;
          ctor = value;
          hookInit(value && value.prototype);
          if (noLayers) patchLayersDialog();
        },
      });
    } catch (e) { /* 老浏览器 / 已被冻结：退回轮询 */ }
  }

  hookEditorUi();
  installPageBackground();
  forwardTabKeys();
  if (noLayers) installNoLayers();

  /** 兜底：赋值钩子没装上时，轮询到 prototype.init 出来再包一次；8 秒还没抓到就告诉宿主。 */
  var startedAt = Date.now();
  var poll = setInterval(function () {
    try {
      if (!initHooked && typeof window.EditorUi === 'function') {
        var proto = window.EditorUi.prototype;
        if (proto && typeof proto.init === 'function' && !proto.__lwInitHooked) {
          proto.init = wrapInit(proto.init);
          proto.__lwInitHooked = true;
          state.pollWrap = (state.pollWrap || 0) + 1;
        }
      }
    } catch (e) { /* 忽略 */ }
    if (initHooked || Date.now() - startedAt > 15000) clearInterval(poll);
  }, 20);
  setTimeout(function () {
    if (!state.ready) post({ lw: 'layers', layers: [], current: '', error: 'bridge-late' });
  }, 8000);

  window.__lwBridge = {
    layers: listLayers,
    current: currentLayer,
    set: applyVisibility,
    add: addLayer,
    insert: insertShape,
    showWindow: showLayersWindow,
    state: state,
  };
})()

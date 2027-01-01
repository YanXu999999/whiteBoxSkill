// 内嵌 drawio 编辑器：主进程用 drawio:// 协议伺服内置网页版，这里只负责 iframe 与 postMessage。
//
// 协议（drawio embed，proto=json）：
//   编辑器 → 宿主：{"event":"init"} / {"event":"save","xml":"…"} / {"event":"autosave","xml":"…"} / {"event":"exit"}
//   宿主 → 编辑器：{"action":"load","xml":"…"} / {"action":"spinner","show":true}
//
// 图层（drawio-bridge.js 注入到编辑器页面里，见 main/drawio-bridge.js）：图层只有楼层 1F / 2F / 3F…，
// 「总览」不是一层（= 所有层同时可见）。
//   宿主 → 编辑器：{"lw":"layers:set","show":["1F"],"current":"1F"} / {"lw":"layers:add","name":"3F"}
//                  / {"lw":"layers:window"}（把 drawio 自带的「图层」窗口打开）
//   编辑器 → 宿主：{"lw":"layers","layers":[{"id","name","visible"}],"current":"1F","note":"",
//                 "renamed":[{"from":"3F","to":"2F"}]}（在 drawio 图层窗口里删层 / 拖层级后按位置重排的名字映射）
//                 "removed":[{"name","visible","above","below"}]（删掉的层：删除前名字 / 显隐 / 上一层 / 下一层）
export function createDrawioView(host, options = {}) {
  const onInit = typeof options.onInit === 'function' ? options.onInit : () => {};
  const onSave = typeof options.onSave === 'function' ? options.onSave : () => {};
  const onError = typeof options.onError === 'function' ? options.onError : () => {};
  const onLayers = typeof options.onLayers === 'function' ? options.onLayers : () => {};
  const onComponent = typeof options.onComponent === 'function' ? options.onComponent : () => {};
  const onRename = typeof options.onRename === 'function' ? options.onRename : () => {};
  const onFlowNodes = typeof options.onFlowNodes === 'function' ? options.onFlowNodes : () => {};
  const onFlowSelect = typeof options.onFlowSelect === 'function' ? options.onFlowSelect : () => {};
  // 概念图编辑器实时图元（含未保存的绘制）：宿主参考层据此显示「实时（未保存）」
  const onConceptItems = typeof options.onConceptItems === 'function' ? options.onConceptItems : () => {};
  const onWarn = typeof options.onWarn === 'function' ? options.onWarn : () => {};
  const onComponentSelect = typeof options.onComponentSelect === 'function' ? options.onComponentSelect : () => {};
  /** 编辑器报上来「现在看到哪里」（缩放 + 中心模型点）；宿主拿它记每张画布的取景。 */
  const onView = typeof options.onView === 'function' ? options.onView : () => {};
  // 画轮廓被取消 / 点数不够：宿主弹提示（桥里没法 toast）
  const onPolygonCancel = typeof options.onPolygonCancel === 'function' ? options.onPolygonCancel : () => {};
  // 焦点在编辑器里按 F1~F4：桥转发过来，宿主照顶栏页签切（编辑器自己的 F1 帮助已被吃掉）
  const onHostKey = typeof options.onHostKey === 'function' ? options.onHostKey : () => {};
  const floors = typeof options.floors === 'function' ? options.floors : () => [];
  const syncData = typeof options.syncData === 'function' ? options.syncData : () => null;
  const readTheme = typeof options.theme === 'function'
    ? options.theme
    : () => ((typeof document !== 'undefined' && document.documentElement
      && document.documentElement.dataset && document.documentElement.dataset.theme === 'light') ? 'light' : 'dark');

  const ui = options.ui || 'min';
  // 流程图不跟图层打交道：带 noLayers=1，桥会在编辑器里把 drawio 自带的「图层」关掉（无窗口 / 无快捷键）。
  const allowLayers = options.layers !== false;
  let themeNow = readTheme() === 'light' ? 'light' : 'dark';
  const frame = document.createElement('iframe');
  frame.className = 'drawio-frame';
  frame.title = options.title || 'drawio';
  frame.setAttribute('allow', 'clipboard-read; clipboard-write');
  const frameSrc = (theme) => `drawio://app/index.html?embed=1&proto=json&ui=${encodeURIComponent(ui)}&libraries=1&dark=${theme === 'light' ? 0 : 1}&sidebar=0&lang=zh`
    + '&noSaveBtn=0&noExitBtn=1&saveAndExit=0&spin=1&noLink=1'
    + (allowLayers ? '' : '&noLayers=1');
  frame.src = frameSrc(themeNow);
  host.replaceChildren(frame);

  let ready = false;
  let bridgeReady = false;
  let loaded = false;
  let pending = null;
  let lastXml = '';
  let lastTitle = options.title || '图';
  let pendingModified = false;
  /** 编辑器最近报上来的取景（缩放 + 中心）：换深浅外观重载后原样还回去，不只换底色。 */
  let lastView = null;
  /** 这份图载入后要还原的取景（重开工作台 / 换回这份关卡时传进来）；只消费一次。 */
  let pendingView = null;
  let destroyed = false;
  let exportWait = null;
  let layers = { layers: [], current: '' };
  let layersWait = null;
  let modifiedWait = null;
  let countWait = null;
  let removeWait = null;
  let orphanWait = null;

  function settleWait(waiter, value) {
    if (!waiter) return;
    clearTimeout(waiter.timer);
    waiter.resolve(value);
  }

  function post(message) {
    try {
      frame.contentWindow.postMessage(JSON.stringify(message), '*');
    } catch { /* iframe 还没就绪 */ }
  }

  function sendLoad(xml, title) {
    post({ action: 'load', xml: String(xml || ''), title: title || options.title || '图' });
    post({ action: 'spinner', show: false });
  }

  function sayHello() {
    // 层数可能推不出来（关卡没有楼层数据），也要说一声：桥会顺手把「1F / 2F…」命名与顺序收干净。
    // sync 里带流程图节点 / 区域 / 比例尺：桥据此同步概括图组件的名称，并在选中时算真实米数。
    const sync = syncData();
    const message = { lw: 'hello', floors: floors() || [] };
    if (sync) message.sync = sync;
    post(message);
  }

  let fitTimer = 0;
  /** 画布尺寸出来后再 fit 一次（只在有尺寸时发；fit 是 drawio 自己的全图动作）。 */
  function scheduleFit() {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      if (destroyed) return;
      if (!(frame.clientWidth > 0 && frame.clientHeight > 0)) return;
      // 有记下的取景就先还取景（不再 fit 到全图）；没有才走原来的全图适配。
      if (pendingView) {
        const view = pendingView;
        pendingView = null;
        post({ lw: 'view:set', view });
        return;
      }
      post({ action: 'fit', maxScale: 1, border: 20 });
    }, 250);
  }

  function onMessage(event) {
    if (destroyed || event.source !== frame.contentWindow) return;
    let data = null;
    try { data = JSON.parse(event.data); } catch { return; }
    if (!data || typeof data !== 'object') return;
    if (data.lw === 'bridge') {
      bridgeReady = true;
      sayHello();
      return;
    }
    // 编辑器把当前的缩放 / 中心报上来：交给宿主记成「这张画布上次看到哪里」。
    if (data.lw === 'view') {
      lastView = data.view || null;
      onView(data.view || null);
      return;
    }
    if (data.lw === 'layers') {
      layers = {
        layers: data.layers || [], current: data.current || '', error: data.error || '', note: data.note || '',
        // 图层窗口里删层 / 拖层级后，桥按位置重排了层名：带上 old→new，左栏据此换选中层
        renamed: Array.isArray(data.renamed) ? data.renamed : [],
        // 删掉的层（删除前的名字 / 显隐 / 上一层 / 下一层）：左栏据此默认选中上一层
        removed: Array.isArray(data.removed) ? data.removed : [],
        // 在 drawio「图层」窗口里点「总览」：左栏也跟着把「总览」点亮
        overview: data.overview === true,
        // 在图层窗口里点了某一层（只切当前编辑层）：左栏选中态跟着走
        currentChanged: data.currentChanged === true,
      };
      onLayers(layers);
      if (layersWait) {
        const waiter = layersWait;
        layersWait = null;
        settleWait(waiter, layers);
      }
      return;
    }
    // 概念图里删节点对应的组件 / 查组件数：返回给等着做确认弹窗的调用方
    if (data.lw === 'component:count') {
      if (countWait) {
        const waiter = countWait;
        countWait = null;
        clearTimeout(waiter.timer);
        waiter.resolve({
          counts: data.counts || {},
          byLayer: data.byLayer || {},
          total: Number(data.total) || 0,
        });
      }
      return;
    }
    if (data.lw === 'component:removed') {
      if (removeWait) {
        const waiter = removeWait;
        removeWait = null;
        clearTimeout(waiter.timer);
        waiter.resolve(Number(data.count) || 0);
      }
      return;
    }
    if (data.lw === 'component:orphans') {
      if (orphanWait) {
        const waiter = orphanWait;
        orphanWait = null;
        clearTimeout(waiter.timer);
        waiter.resolve({
          total: Number(data.total) || 0,
          byLayer: data.byLayer || {},
          flowIds: Array.isArray(data.flowIds) ? data.flowIds : [],
        });
      }
      return;
    }
    // 概念图左栏建了一块组件：桥回报实际编号 / id（编号是桥按同节点的已有组件接的）
    if (data.lw === 'component:added') {
      onComponent(data);
      return;
    }
    // 画轮廓没有成形（少于 3 点就收盘）：桥已清干净，宿主只提示一句
    if (data.lw === 'component:draw-cancel') {
      onPolygonCancel({ reason: String(data.reason || '') });
      return;
    }
    // 在概念图里双击组件改了第一行：桥把新名字报上来，宿主去改 flow.nodes[].label 并同步两边
    if (data.lw === 'component:rename') {
      onRename(data);
      return;
    }
    // 流程图编辑器实时节点（含未保存的新节点）：概念图添加区域下拉即时更新
    if (data.lw === 'flow:nodes') {
      onFlowNodes(Array.isArray(data.nodes) ? data.nodes : []);
      return;
    }
    if (data.lw === 'flow:select') {
      onFlowSelect(String(data.id || ''));
      return;
    }
    // 概念图全图 cells（图层 + 图元，含未保存的）：参考层实时显示用
    if (data.lw === 'concept:items') {
      onConceptItems(Array.isArray(data.cells) ? data.cells : []);
      return;
    }
    // 概念图组件高度超出来源流程图节点区间：宿主左上角红字提示
    if (data.lw === 'component:warn') {
      onWarn(Array.isArray(data.items) ? data.items : []);
      return;
    }
    // 选中画布上的组件：把所在楼层报上来，左栏图层条要跟着选中这一层
    if (data.lw === 'component:select') {
      onComponentSelect({ layer: String(data.layer || ''), id: String(data.id || '') });
      return;
    }
    // 桥转发的功能键（焦点在 iframe 里时 F1~F4 走这条，宿主再切顶栏页签）
    if (data.lw === 'host:key') {
      onHostKey(String(data.key || ''));
      return;
    }
    if (data.event === 'init') {
      ready = true;
      if (pending != null) {
        sendLoad(pending.xml, pending.title);
        pending = null;
      }
      onInit();
      return;
    }
    if (data.event === 'load') {
      // 这一份图已经灌进编辑器：桥在这之前报的是旧图 / 空模型，宿主别拿它当图层状态
      loaded = true;
      if (pendingModified) {
        post({ lw: 'set-modified', modified: true });
      }
      // 换了一份图（重新出初稿 / 重新载入）：让桥按楼层补层并回报
      sayHello();
      post({ lw: 'layers:list' });
      // 从另一个图页签切回来时，iframe 刚取消隐藏、内部视口还是 0×0，drawio 会按 0 尺寸 fit 成 1%
      // （画布一片空白）。等它真有尺寸再补一次 fit；容器宽度为 0 时不做，别把正常缩放打乱。
      scheduleFit();
      return;
    }
    if (data.event === 'save') {
      onSave(String(data.xml || ''));
      return;
    }
    if (data.event === 'export') {
      if (exportWait && data.format === 'xml' && data.xml) {
        const done = exportWait;
        exportWait = null;
        done(String(data.xml));
      }
      return;
    }
    // 桥回报「编辑器里有没有没保存的改动」：关窗「保存后关闭」用
    if (data.lw === 'modified') {
      if (modifiedWait) {
        const waiter = modifiedWait;
        modifiedWait = null;
        clearTimeout(waiter.timer);
        waiter.resolve(data.modified === true);
      }
      return;
    }
    if (data.event === 'autosave' || data.event === 'fit') return;
    onError(data);
  }

  window.addEventListener('message', onMessage);
  const timer = setTimeout(() => {
    if (!ready && !destroyed) onError({ event: 'timeout', message: 'drawio 编辑器没有启动（检查 vendor/drawio）' });
  }, 15000);

  const viewApi = {
    /** 载入一份 drawio；编辑器还没 init 时先记下来，init 后自动灌进去。
     *  viewState = 上次记下的取景；有就载入后还原，没有（或 null）就照旧全图适配。 */
    load(xml, title, viewState = null) {
      loaded = false;
      lastXml = String(xml || '');
      lastTitle = title || lastTitle;
      pendingView = viewState || null;
      if (ready) sendLoad(xml, title);
      else pending = { xml, title };
    },
    relayout() {
      if (ready) post({ action: 'fit', maxScale: 1, border: 20 });
    },
    /** 向编辑器要当前 XML（export xml 动作）；超时返回空串。 */
    /** 宿主里按 Ctrl+A：让编辑器全选当前可见图层里的图元（焦点在 iframe 里时走 drawio 自己的快捷键）。 */
    selectAll() {
      if (!ready) return false;
      post({ lw: 'select-all' });
      return true;
    },
    /** 问桥：这几个流程图节点下各有多少组件（删节点确认弹窗用）。 */
    countComponents(flowIds, timeoutMs = 3000) {
      if (!ready || !bridgeReady || !Array.isArray(flowIds) || !flowIds.length) {
        return Promise.resolve({ counts: {}, byLayer: {}, total: 0 });
      }
      return new Promise((resolve) => {
        if (countWait) {
          clearTimeout(countWait.timer);
          countWait.resolve({ counts: {}, byLayer: {}, total: 0 });
          countWait = null;
        }
        const timer = setTimeout(() => {
          if (countWait && countWait.resolve === resolve) countWait = null;
          resolve({ counts: {}, byLayer: {}, total: 0 });
        }, timeoutMs);
        countWait = { resolve, timer };
        post({ lw: 'component:count', flowIds });
      });
    },
    /** 找概括图里所有来源节点已经不在的组件（流程图删节点后的清理）。 */
    orphanComponents(timeoutMs = 3000) {
      if (!ready || !bridgeReady) return Promise.resolve({ total: 0, byLayer: {}, flowIds: [] });
      return new Promise((resolve) => {
        if (orphanWait) {
          clearTimeout(orphanWait.timer);
          orphanWait.resolve({ total: 0, byLayer: {}, flowIds: [] });
          orphanWait = null;
        }
        const timer = setTimeout(() => {
          if (orphanWait && orphanWait.resolve === resolve) orphanWait = null;
          resolve({ total: 0, byLayer: {}, flowIds: [] });
        }, timeoutMs);
        orphanWait = { resolve, timer };
        post({ lw: 'component:orphans' });
      });
    },
    /** 删掉绑定这些流程图节点的概念图组件（画布上的改动，仍未落盘）。 */
    removeComponents(flowIds, timeoutMs = 5000) {
      if (!ready || !Array.isArray(flowIds) || !flowIds.length) return Promise.resolve(0);
      return new Promise((resolve) => {
        if (removeWait) {
          clearTimeout(removeWait.timer);
          removeWait.resolve(0);
          removeWait = null;
        }
        const timer = setTimeout(() => {
          if (removeWait && removeWait.resolve === resolve) removeWait = null;
          resolve(0);
        }, timeoutMs);
        removeWait = { resolve, timer };
        post({ lw: 'component:remove', flowIds });
      });
    },
    /** 删图层（连带层内内容）；返回删除后的图层报告。 */
    removeLayers(names, timeoutMs = 5000) {
      if (!ready || !Array.isArray(names) || !names.length) return Promise.resolve(null);
      return new Promise((resolve) => {
        if (layersWait) {
          clearTimeout(layersWait.timer);
          layersWait.resolve(null);
          layersWait = null;
        }
        const timer = setTimeout(() => {
          if (layersWait && layersWait.resolve === resolve) layersWait = null;
          resolve(null);
        }, timeoutMs);
        layersWait = { resolve, timer };
        post({ lw: 'layers:remove', names });
      });
    },
    /** 主动要一次图层列表（带每层内容数），等桥回报。 */
    requestLayersNow(timeoutMs = 2000) {
      if (!ready) return Promise.resolve(null);
      return new Promise((resolve) => {
        if (layersWait) {
          clearTimeout(layersWait.timer);
          layersWait.resolve(null);
          layersWait = null;
        }
        const timer = setTimeout(() => {
          if (layersWait && layersWait.resolve === resolve) layersWait = null;
          resolve(null);
        }, timeoutMs);
        layersWait = { resolve, timer };
        post({ lw: 'layers:list' });
      });
    },
    requestXml(timeoutMs = 6000) {
      if (!ready) return Promise.resolve('');
      return new Promise((resolve) => {
        if (exportWait) exportWait('');
        exportWait = resolve;
        post({ action: 'export', format: 'xml' });
        setTimeout(() => {
          if (exportWait === resolve) {
            exportWait = null;
            resolve('');
          }
        }, timeoutMs);
      });
    },
    /** 楼层条：只让 show 里的图层可见（null = 全部可见），并把当前编辑层切到 current。 */
    setLayers(show, current) {
      post({ lw: 'layers:set', show: Array.isArray(show) ? show : null, current: current || '' });
    },
    /** 流程图左栏的插入工具：让桥在当前画布中心放一个基础形状（矩形 / 圆形 / 菱形 / 线条 / 文本 / 多边形）。
     *  value 可选：快捷工具（流程始末 / 流程过程）把节点文字一起带过去，value 是 drawio 的 html=1 标签。 */
    insertShape(kind, value) {
      if (!ready || !kind) return false;
      const message = { lw: 'shape', shape: String(kind) };
      if (typeof value === 'string' && value) message.value = value;
      post(message);
      return true;
    },
    /** 概念图左栏的「添加区域」：在当前楼层建一块矩形，编号由桥按同节点已有组件自动接。 */
    addComponent(payload) {
      if (!ready) return false;
      const data = payload || {};
      const flowId = String(data.flowId || '').trim();
      if (!flowId) return false;
      post({
        lw: 'component:add',
        flowId,
        name: String(data.name || ''),
        height: Number(data.height) || 0,
        layer: String(data.layer || ''),
        shape: String(data.shape || 'rect'),
      });
      return true;
    },
    /** 概念图左栏的「创建不规则形状」：进画轮廓模式（双击 / 回车 / 点回首点闭合，Esc / 右键取消）。
     *  组件在闭合之后才由桥建出来；少于 3 点丢弃并回报 component:draw-cancel。 */
    startPolygon(payload) {
      if (!ready) return false;
      const data = payload || {};
      const flowId = String(data.flowId || '').trim();
      if (!flowId) return false;
      post({
        lw: 'component:draw-polygon',
        flowId,
        name: String(data.name || ''),
        height: Number(data.height) || 0,
        layer: String(data.layer || ''),
      });
      return true;
    },
    /** 宿主完成保存 / 回写后，把编辑器自己的 modified 清掉：drawio 的 beforeunload 看这个标记。 */
    markSaved() {
      pendingModified = false;
      if (ready) post({ lw: 'saved' });
    },
    /** 问桥：编辑器里还有没有没保存的改动（关窗「保存后关闭」用）。
     *  桥没回应就当「有改动」：多存一次不丢东西，少存一次就丢画布。 */
    isModified(timeoutMs = 3000) {
      // 换外观重载后、桥还没接上的这段窗口里：刚才问过的是「有改动」就一直按有改动算，
      // 直到真正保存（markSaved）才清掉，免得关窗时被当成没改而丢内容。
      if (pendingModified) return Promise.resolve(true);
      if (!ready || !bridgeReady) return Promise.resolve(false);
      return new Promise((resolve) => {
        if (modifiedWait) {
          clearTimeout(modifiedWait.timer);
          modifiedWait.resolve(true);
          modifiedWait = null;
        }
        const timer = setTimeout(() => {
          if (modifiedWait && modifiedWait.resolve === resolve) modifiedWait = null;
          resolve(true);
        }, timeoutMs);
        modifiedWait = { resolve, timer };
        post({ lw: 'modified' });
      });
    },
    /** 概念图里按未保存节点建的组件，在流程图保存后把 lwFlow 从 `cell:<drawio id>` 换绑到 N id。 */
    remapComponents(map) {
      if (!ready || !map || typeof map !== 'object') return false;
      if (!Object.keys(map).length) return false;
      post({ lw: 'component:remap', map });
      return true;
    },
    /** 还没保存的新节点在概念图里改了名：直接改流程图编辑器里的 cell（第一行）。 */
    renameFlowCell(cellId, name) {
      if (!ready || !cellId || !name) return false;
      post({ lw: 'flow:rename', cellId: String(cellId), name: String(name) });
      return true;
    },
    requestFlowNodes() {
      if (ready) post({ lw: 'flow:nodes:list' });
    },
    /** 宿主选中流程图里的一步（气泡图 / 分屏联动）：空串 = 清掉选中。 */
    selectFlow(flowId) {
      if (ready) post({ lw: 'flow:select', id: flowId ? String(flowId) : '' });
    },
    /** 气泡图里改了流程节点名：同步流程图里的文字（不重载整张图，不丢手改）。 */
    setFlowLabel(flowId, label) {
      if (ready) post({ lw: 'flow:set-label', id: String(flowId || ''), label: String(label || '') });
    },
    /** 主动要一次概念图实时图元（切到逐区白盒时补一次，不靠下一次模型变更）。 */
    requestConceptItems() {
      if (!ready) return false;
      post({ lw: 'concept:items:list' });
      return true;
    },
    /** 把最新的流程图节点 / 区域 / 比例尺推给编辑器（改名、改高度后同步组件标签）。 */
    refreshSync(payload) {
      if (!ready) return false;
      const data = payload === undefined ? syncData() : payload;
      if (!data) return false;
      post({ lw: 'sync', sync: data });
      return true;
    },
    /** 打开 drawio 自带的「图层」窗口（已经开着就不动）；不带图层的编辑器（流程图）直接忽略。 */
    showLayersWindow() {
      if (allowLayers && ready) post({ lw: 'layers:window' });
    },
    addLayer(name) {
      if (allowLayers && name) post({ lw: 'layers:add', name: String(name) });
    },
    requestLayers() {
      post({ lw: 'layers:list' });
    },
    hello() { sayHello(); },
    layers() { return layers; },
    isReady() { return ready; },
    /** 编辑器是不是已经把这图灌进去了（load 事件）：此前桥报的图层不可信。 */
    isLoaded() { return loaded; },
    /** 桥有没有拿到 drawio 的编辑器实例（插入形状 / 多边形 / 切图层都靠它）。 */
    isBridgeReady() { return bridgeReady; },
    /** 换外观重载前抓到的「未保存」标志：重载期间也认得出来。 */
    hasPendingChanges() { return pendingModified; },
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      clearTimeout(fitTimer);
      window.removeEventListener('message', onMessage);
      frame.remove();
    },
  };
  /** 换工作台深浅外观：drawio 的 dark 参数要重载页面才生效。先把当前 XML（含未保存改动）要回来，
   *  换 dark 参数重载后同一份 XML 原样灌回去——只换外观，不改内容。 */
  viewApi.setTheme = async function setTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    if (next === themeNow || destroyed) return false;
    let xml = '';
    try { xml = await viewApi.requestXml(1400); } catch { xml = ''; }
    let wasModified = false;
    try { wasModified = await viewApi.isModified(900); } catch { wasModified = false; }
    if (xml) lastXml = xml;
    else if (pending && pending.xml) lastXml = pending.xml;
    themeNow = next;
    ready = false;
    bridgeReady = false;
    loaded = false;
    pending = { xml: lastXml, title: lastTitle };
    pendingView = lastView;
    pendingModified = wasModified;
    frame.src = frameSrc(themeNow);
    return true;
  };
  return viewApi;
}

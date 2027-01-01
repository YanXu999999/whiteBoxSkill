// 只暴露最小 API，渲染层拿不到 Node。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lwapi', {
  info: () => ipcRenderer.invoke('app:info'),
  openProject: () => ipcRenderer.invoke('project:open'),
  scanProject: (dir) => ipcRenderer.invoke('project:scan', dir),
  openLevelDialog: () => ipcRenderer.invoke('level:open-dialog'),
  readLevel: (file) => ipcRenderer.invoke('level:read', file),
  writeLevel: (payload) => ipcRenderer.invoke('level:write', payload),
  backupLevel: (payload) => ipcRenderer.invoke('level:backup', payload),
  validate: (file) => ipcRenderer.invoke('level:validate', file),
  buildPackage: (file) => ipcRenderer.invoke('level:build-package', file),
  newLevel: (payload) => ipcRenderer.invoke('level:new', payload),
  seedBuiltin: (payload) => ipcRenderer.invoke('level:seed-builtin', payload),
  acceptanceReportAll: (file) => ipcRenderer.invoke('acceptance:report-all', file),
  acceptanceSnapshot: (file) => ipcRenderer.invoke('acceptance:snapshot', file),
  acceptanceSetAreaState: (payload) => ipcRenderer.invoke('acceptance:set-area-state', payload),
  prototypesState: (payload) => ipcRenderer.invoke('prototypes:state', payload),
  prototypesSetLibraryPath: (payload) => ipcRenderer.invoke('prototypes:set-library-path', payload),
  prototypesCreateLibrary: (payload) => ipcRenderer.invoke('prototypes:create-library', payload),
  prototypesDecide: (payload) => ipcRenderer.invoke('prototypes:decide', payload),
  prototypesImportCopy: (payload) => ipcRenderer.invoke('prototypes:import-copy', payload),
  prototypesSwitchCopy: (payload) => ipcRenderer.invoke('prototypes:switch-copy', payload),
  stageCheckEvidence: (payload) => ipcRenderer.invoke('stagecheck:evidence', payload),
  stageCheckWriteProject: (payload) => ipcRenderer.invoke('stagecheck:write-project', payload),
  openPath: (target) => ipcRenderer.invoke('shell:open', target),
  ready: (info) => ipcRenderer.invoke('app:ready', info),
  uePreflight: (projectDir) => ipcRenderer.invoke('ue:preflight', projectDir),
  ueRun: (payload) => ipcRenderer.invoke('ue:run', payload),
  ueCancel: () => ipcRenderer.invoke('ue:cancel'),
  ueReadback: (projectDir) => ipcRenderer.invoke('ue:readback', projectDir),
  docsCatalog: (payload) => ipcRenderer.invoke('docs:catalog', payload),
  docsRead: (file) => ipcRenderer.invoke('docs:read', file),
  docsWrite: (payload) => ipcRenderer.invoke('docs:write', payload),
  docsFigure: (svgPath) => ipcRenderer.invoke('docs:figure', svgPath),
  docsGenerate: (payload) => ipcRenderer.invoke('docs:generate', payload),
  conceptReadImage: (payload) => ipcRenderer.invoke('concept:read-image', payload),
  conceptImportImage: (payload) => ipcRenderer.invoke('concept:import-image', payload),
  conceptAddPlaceholder: (payload) => ipcRenderer.invoke('concept:add-placeholder', payload),
  conceptSyncKeywords: (payload) => ipcRenderer.invoke('concept:sync-keywords', payload),
  monsterReadImage: (payload) => ipcRenderer.invoke('monster:read-image', payload),
  monsterImportImage: (payload) => ipcRenderer.invoke('monster:import-image', payload),
  monsterCleanupImages: (payload) => ipcRenderer.invoke('monster:cleanup-images', payload),
  monsterRecordClear: (payload) => ipcRenderer.invoke('monster:record-clear', payload),
  flowBackupSave: (payload) => ipcRenderer.invoke('flow:backup-save', payload),
  flowBackupList: (payload) => ipcRenderer.invoke('flow:backup-list', payload),
  flowBackupRead: (payload) => ipcRenderer.invoke('flow:backup-read', payload),
  flowBackupRestore: (payload) => ipcRenderer.invoke('flow:backup-restore', payload),
  drawioInfo: () => ipcRenderer.invoke('drawio:info'),
  drawioRead: (file) => ipcRenderer.invoke('drawio:read', file),
  drawioSave: (payload) => ipcRenderer.invoke('drawio:save', payload),
  flowImport: (payload) => ipcRenderer.invoke('flow:import', payload),
  planImport: (payload) => ipcRenderer.invoke('plan:import', payload),
  syncMenu: (payload) => ipcRenderer.invoke('menu:sync', payload),
  onUeLog: (handler) => {
    ipcRenderer.on('ue:log', (_event, line) => handler(line));
  },
  onOpenPath: (handler) => {
    ipcRenderer.on('level:open-path', (_event, file) => handler(file));
  },
  onMenu: (handler) => {
    for (const [channel, arg] of [
      ['menu:open-project', null],
      ['menu:open-file', null],
      ['menu:save', null],
      ['menu:view', 'arg'],
      ['menu:set-concept-plan', 'arg'],
      ['menu:colors', null],
      ['menu:sunlight', null],
      ['menu:defaults', null],
      ['menu:font-scale', null],
      ['menu:set-theme', 'arg'],
    ]) {
      ipcRenderer.on(channel, (_event, value) => handler(channel, arg === 'arg' ? value : undefined));
    }
  },
  onExternalChange: (handler) => {
    ipcRenderer.on('level:changed-externally', (_event, file) => handler(file));
  },
  // 关窗「保存后关闭」：主进程让渲染层先存好，存完用 saveBeforeCloseResult 回报。
  onSaveBeforeClose: (handler) => {
    ipcRenderer.on('app:save-before-close', (_event, id) => handler(String(id || '')));
  },
  saveBeforeCloseResult: (payload) => ipcRenderer.send('app:save-before-close-result', payload),
  // 关窗前的检查：点 × 时主进程先问「还有没有没保存的」，渲染层回报后主进程才决定弹不弹框。
  onUnsavedState: (handler) => {
    ipcRenderer.on('app:unsaved-state', (_event, id) => handler(String(id || '')));
  },
  unsavedStateResult: (payload) => ipcRenderer.send('app:unsaved-state-result', payload),
});

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getDefaultLibraryDir: () => ipcRenderer.invoke('get-default-library-dir'),
  openFolderDialog: () => ipcRenderer.invoke('open-folder-dialog'),
  selectDirectoryDialog: (defaultPath) => ipcRenderer.invoke('select-directory-dialog', defaultPath),
  scanFolderMarkdown: (folderPath) => ipcRenderer.invoke('scan-folder-markdown', { folderPath }),
  watchFolder: (folderPath) => ipcRenderer.invoke('watch-folder', { folderPath }),
  unwatchFolder: (folderPath) => ipcRenderer.invoke('unwatch-folder', { folderPath }),
  showItemInFolder: (filePath) => ipcRenderer.invoke('show-item-in-folder', { filePath }),
  addRecentDocument: (filePath) => ipcRenderer.invoke('add-recent-document', { filePath }),
  exportPdf: (payload) => ipcRenderer.invoke('export-pdf', payload),
  exportLongImage: (payload) => ipcRenderer.invoke('export-long-image', payload),
  inlineLocalImagesHtml: (payload) => ipcRenderer.invoke('inline-local-images-html', payload),
  kbIndexSources: (payload) => ipcRenderer.invoke('kb-index-sources', payload),
  kbGetStats: () => ipcRenderer.invoke('kb-get-stats'),
  kbSearch: (payload) => ipcRenderer.invoke('kb-search', payload),
  kbListTags: () => ipcRenderer.invoke('kb-list-tags'),
  kbListDocuments: (payload) => ipcRenderer.invoke('kb-list-documents', payload),
  kbGetGraph: () => ipcRenderer.invoke('kb-get-graph'),
  kbIndexEmbeddings: (config) => ipcRenderer.invoke('kb-index-embeddings', config),
  kbDetectMcpClients: () => ipcRenderer.invoke('kb-detect-mcp-clients'),
  kbInstallMcpClient: (payload) => ipcRenderer.invoke('kb-install-mcp-client', payload),
  listCustomTemplates: () => ipcRenderer.invoke('list-custom-templates'),
  saveCustomTemplate: (payload) => ipcRenderer.invoke('save-custom-template', payload),
  deleteCustomTemplate: (payload) => ipcRenderer.invoke('delete-custom-template', payload),
  gitGetStatus: (payload) => ipcRenderer.invoke('git-get-status', payload),
  gitGetDiff: (payload) => ipcRenderer.invoke('git-get-diff', payload),
  gitCheckoutFile: (payload) => ipcRenderer.invoke('git-checkout-file', payload),
  gitStageAndCommit: (payload) => ipcRenderer.invoke('git-stage-and-commit', payload),
  gitFileLog: (payload) => ipcRenderer.invoke('git-file-log', payload),
  gitCommitDiff: (payload) => ipcRenderer.invoke('git-commit-diff', payload),
  gitRemoteInfo: (payload) => ipcRenderer.invoke('git-remote-info', payload),
  gitPush: (payload) => ipcRenderer.invoke('git-push', payload),
  gitPull: (payload) => ipcRenderer.invoke('git-pull', payload),
  inspectPaths: (paths) => ipcRenderer.invoke('inspect-paths', paths),
  readFile: (filePath) => ipcRenderer.invoke('read-file', { filePath }),
  searchDiskFiles: (filePaths, query) => ipcRenderer.invoke('search-disk-files', { filePaths, query }),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  editorReady: () => ipcRenderer.send('editor-ready'),
  flushAppState: (session) => ipcRenderer.sendSync('flush-app-state', session),
  saveFile: (content, filePath, defaultFileName, expectedContent, saveAs) =>
    ipcRenderer.invoke('save-file', { content, filePath, defaultFileName, expectedContent, saveAs }),
  renameFile: (oldPath, newPath, expectedContent) => ipcRenderer.invoke('rename-file', { oldPath, newPath, expectedContent }),
  createProjectDirectory: (projectName) => ipcRenderer.invoke('create-project-directory', { projectName }),
  renameProjectDirectory: (oldPath, projectName) =>
    ipcRenderer.invoke('rename-project-directory', { oldPath, projectName }),
  createFileInDirectory: (directoryPath, fileName, content) =>
    ipcRenderer.invoke('create-file-in-directory', { directoryPath, fileName, content }),
  moveFileToDirectory: (sourcePath, directoryPath, fileName, content) =>
    ipcRenderer.invoke('move-file-to-directory', { sourcePath, directoryPath, fileName, content }),

  getWindowState: () => ipcRenderer.invoke('get-window-state'),
  getWindowBounds: () => ipcRenderer.invoke('get-window-bounds'),
  setCompactMode: (enabled) => ipcRenderer.invoke('set-compact-mode', enabled),
  setPipMode: (enabled) => ipcRenderer.invoke('set-pip-mode', enabled),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('set-always-on-top', enabled),
  toggleMaximizeWindow: () => ipcRenderer.invoke('toggle-maximize-window'),
  readClipboardText: () => ipcRenderer.invoke('clipboard-read-text'),
  writeClipboardText: (text) => ipcRenderer.invoke('clipboard-write-text', text),
  readClipboardImage: () => ipcRenderer.invoke('clipboard-read-image-data'),
  setWindowOpacity: (opacity) => ipcRenderer.invoke('set-window-opacity', opacity),

  openFileInNewWindow: (payload) => ipcRenderer.invoke('open-file-in-new-window', payload),
  getDetachedPayload: (windowKey) => ipcRenderer.invoke('get-detached-payload', windowKey),
  syncDetachedFile: (payload) => ipcRenderer.invoke('sync-detached-file', payload),
  reattachWindowToMain: (payload) => ipcRenderer.invoke('reattach-window-to-main', payload),

  loadPreferences: () => ipcRenderer.invoke('load-preferences'),
  savePreferences: (prefs) => ipcRenderer.invoke('save-preferences', prefs),
  getStorageStats: () => ipcRenderer.invoke('get-storage-stats'),
  cleanupStorage: (payload) => ipcRenderer.invoke('cleanup-storage', payload),

  loadAppState: () => ipcRenderer.invoke('load-app-state'),
  saveAppState: (session) => ipcRenderer.invoke('save-app-state', session),
  onWorkspacePathChanged: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('workspace-path-changed', handler);
    return () => ipcRenderer.removeListener('workspace-path-changed', handler);
  },
  onVersionsCleared: (callback) => {
    const handler = (_event, fileId) => callback(fileId);
    ipcRenderer.on('versions-cleared', handler);
    return () => ipcRenderer.removeListener('versions-cleared', handler);
  },
  loadFileVersions: (fileId) => ipcRenderer.invoke('load-file-versions', { fileId }),
  appendFileVersion: (fileId, version) => ipcRenderer.invoke('append-file-version', { fileId, version }),
  saveFileVersions: (fileId, versions) => ipcRenderer.invoke('save-file-versions', { fileId, versions }),
  deleteFileVersions: (fileId) => ipcRenderer.invoke('delete-file-versions', { fileId }),
  savePastedImage: (payload) => ipcRenderer.invoke('save-pasted-image', payload),

  onMenuNewFile: (callback) => ipcRenderer.on('menu-new-file', callback),
  onMenuReopenClosedTab: (callback) => ipcRenderer.on('menu-reopen-closed-tab', callback),
  onFileOpened: (callback) => ipcRenderer.on('file-opened', (_event, data) => callback(data)),
  onMenuSaveFile: (callback) => ipcRenderer.on('menu-save-file', callback),
  onMenuSaveAsFile: (callback) => ipcRenderer.on('menu-save-as-file', callback),
  onMenuExportHtml: (callback) => ipcRenderer.on('menu-export-html', callback),
  onMenuExportWord: (callback) => ipcRenderer.on('menu-export-word', callback),
  onMenuExportPdf: (callback) => ipcRenderer.on('menu-export-pdf', callback),
  onMenuExportPng: (callback) => ipcRenderer.on('menu-export-png', callback),
  onMenuCopyRichText: (callback) => ipcRenderer.on('menu-copy-rich-text', callback),
  onMenuToggleFocusMode: (callback) => ipcRenderer.on('menu-toggle-focus-mode', callback),
  onMenuOpenShortcuts: (callback) => ipcRenderer.on('menu-open-shortcuts', callback),
  onMenuGlobalSearch: (callback) => ipcRenderer.on('menu-global-search', callback),
  onMenuOpenPreferences: (callback) => ipcRenderer.on('menu-open-preferences', callback),
  onFolderMounted: (callback) => ipcRenderer.on('folder-mounted', (_event, data) => callback(data)),
  onFolderUpdated: (callback) => ipcRenderer.on('folder-updated', (_event, data) => callback(data)),
  onWindowFocused: (callback) => ipcRenderer.on('window-focused', callback),
  onDetachedFileSynced: (callback) => ipcRenderer.on('detached-file-synced', (_event, data) => callback(data)),
  onDetachedFileReattached: (callback) =>
    ipcRenderer.on('detached-file-reattached', (_event, data) => callback(data)),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),

  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel),
});

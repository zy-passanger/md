import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

const localStorageStore = new Map<string, string>();

Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => (localStorageStore.has(key) ? localStorageStore.get(key)! : null),
    setItem: (key: string, value: string) => {
      localStorageStore.set(key, String(value));
    },
    removeItem: (key: string) => {
      localStorageStore.delete(key);
    },
    clear: () => {
      localStorageStore.clear();
    },
  },
});

// Minimal DOM geometry polyfills needed by CodeMirror 6 in jsdom
if (typeof Range !== 'undefined') {
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => ({
      length: 0,
      item: () => null,
      [Symbol.iterator]: function* () {},
    }) as unknown as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () =>
      ({ x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON: () => ({}) }) as DOMRect;
  }
}

if (typeof HTMLElement !== 'undefined' && !HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = vi.fn();
}

if (typeof navigator !== 'undefined') {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: vi.fn(async () => undefined),
    },
  });
}

Object.defineProperty(window, 'electronAPI', {
  configurable: true,
  value: {
    getDefaultLibraryDir: vi.fn(async () => '/tmp/MD Editor'),
    openFolderDialog: vi.fn(async () => ({
      success: true,
      path: '/tmp/docs-vault',
      name: 'docs-vault',
      files: [{ name: 'notes.md', path: '/tmp/docs-vault/notes.md', relativePath: 'notes.md' }],
    })),
    selectDirectoryDialog: vi.fn(async () => ({ success: true, path: '/tmp/custom-library' })),
    scanFolderMarkdown: vi.fn(async () => ({ success: true, files: [] })),
    watchFolder: vi.fn(async () => ({ success: true })),
    unwatchFolder: vi.fn(async () => ({ success: true })),
    showItemInFolder: vi.fn(async () => ({ success: true })),
    addRecentDocument: vi.fn(async () => ({ success: true })),
    exportPdf: vi.fn(async () => ({ success: true, filePath: '/tmp/document.pdf' })),
    exportLongImage: vi.fn(async () => ({ success: true, filePath: '/tmp/document.png' })),
    inlineLocalImagesHtml: vi.fn(async ({ htmlDocument }: { htmlDocument: string }) => ({
      success: true,
      htmlDocument,
    })),
    kbIndexSources: vi.fn(async () => ({
      success: true,
      indexedFiles: 2,
      updatedCount: 2,
      removedCount: 0,
      stats: {
        dbPath: '/tmp/knowledge-base.sqlite',
        docCount: 2,
        chunkCount: 5,
        tagCount: 2,
        linkCount: 1,
        dbBytes: 12288,
        mcpServerPath: '/tmp/mcp/server.js',
        mcpConfigJson: '{"mcpServers":{"md-editor-kb":{"command":"node","args":["/tmp/mcp/server.js"]}}}',
      },
    })),
    kbGetStats: vi.fn(async () => ({
      dbPath: '/tmp/knowledge-base.sqlite',
      docCount: 2,
      chunkCount: 5,
      tagCount: 2,
      linkCount: 1,
      dbBytes: 12288,
      mcpServerPath: '/tmp/mcp/server.js',
      mcpConfigJson: '{"mcpServers":{"md-editor-kb":{"command":"node","args":["/tmp/mcp/server.js"]}}}',
    })),
    kbSearch: vi.fn(async () => []),
    kbListTags: vi.fn(async () => [{ tag: '架构', count: 2 }]),
    kbListDocuments: vi.fn(async () => [
      {
        path: '/tmp/docs-vault/notes.md',
        name: 'notes.md',
        title: '架构笔记',
        folder: '/tmp/docs-vault',
        wordCount: 320,
        mtimeMs: Date.now(),
        tags: ['架构'],
      },
    ]),
    kbGetGraph: vi.fn(async () => ({
      nodes: [
        { id: '/tmp/a.md', path: '/tmp/a.md', name: 'a.md', title: '架构总览', wordCount: 200, tags: ['架构'], degree: 1 },
        { id: '/tmp/b.md', path: '/tmp/b.md', name: 'b.md', title: '网关设计', wordCount: 180, tags: ['架构'], degree: 1 },
      ],
      edges: [{ source: '/tmp/a.md', target: '/tmp/b.md', kind: 'wiki' as const, label: '双链' }],
    })),
    kbIndexEmbeddings: vi.fn(async () => ({
      success: true,
      embeddedCount: 5,
      totalChunks: 5,
      model: 'nomic-embed-text',
    })),
    kbDetectMcpClients: vi.fn(async () => [
      { id: 'antigravity', name: 'Antigravity', configPath: '/tmp/antigravity/mcp_config.json', exists: true, installed: false, serverPath: '/tmp/mcp/server.js' },
      { id: 'cursor', name: 'Cursor', configPath: '/tmp/.cursor/mcp.json', exists: false, installed: false, serverPath: '/tmp/mcp/server.js' },
    ]),
    kbInstallMcpClient: vi.fn(async ({ clientId }: { clientId: string }) => ({
      success: true,
      configPath: `/tmp/${clientId}/mcp.json`,
    })),
    listCustomTemplates: vi.fn(async () => []),
    saveCustomTemplate: vi.fn(async ({ name, description, content }: { name: string; description?: string; content: string }) => ({
      success: true,
      template: { id: 'custom-1', name, description: description || '自定义模板', content, createdAt: Date.now() },
    })),
    deleteCustomTemplate: vi.fn(async () => ({ success: true })),
    gitGetStatus: vi.fn(async () => ({
      repos: { '/tmp/docs-vault': { branch: 'main' } },
      files: { '/tmp/docs-vault/notes.md': { status: 'M', branch: 'main', repoRoot: '/tmp/docs-vault' } },
    })),
    gitGetDiff: vi.fn(async () => ({
      success: true,
      branch: 'main',
      repoRoot: '/tmp/docs-vault',
      diff: '@@ -1 +1 @@\n-old line\n+new line',
    })),
    gitCheckoutFile: vi.fn(async () => ({ success: true, content: '# Restored HEAD', mtimeMs: Date.now() })),
    gitStageAndCommit: vi.fn(async () => ({ success: true, output: '[main abc1234] docs: update notes.md' })),
    gitFileLog: vi.fn(async () => ({
      success: true,
      commits: [{ hash: 'abc1234567890', shortHash: 'abc1234', date: '2026-12-29', author: 'dev', subject: 'docs: initial notes' }],
    })),
    gitCommitDiff: vi.fn(async () => ({
      success: true,
      diff: '@@ -0,0 +1,2 @@\n+# Initial Notes\n+hello',
    })),
    gitRemoteInfo: vi.fn(async () => ({
      success: true,
      hasRemote: true,
      remoteName: 'origin',
      branch: 'main',
      ahead: 1,
      behind: 0,
    })),
    gitPush: vi.fn(async () => ({ success: true, output: 'Everything up-to-date' })),
    gitPull: vi.fn(async () => ({
      success: true,
      output: 'Already up to date.',
      content: '# Pulled Latest Version',
      mtimeMs: Date.now(),
    })),
    saveFile: vi.fn(async () => ({ success: true, filePath: '/tmp/test.md', mtimeMs: Date.now() })),
    renameFile: vi.fn(async (_oldPath: string, newPath: string) => ({ success: true, filePath: newPath })),
    createProjectDirectory: vi.fn(async (projectName: string) => ({
      success: true,
      directoryPath: `/tmp/${projectName}`,
      projectName,
    })),
    renameProjectDirectory: vi.fn(async (_oldPath: string, projectName: string) => ({
      success: true,
      directoryPath: `/tmp/${projectName}`,
      projectName,
    })),
    createFileInDirectory: vi.fn(async (directoryPath: string, fileName = 'untitled.md') => ({
      success: true,
      filePath: `${directoryPath}/${fileName}`,
    })),
    moveFileToDirectory: vi.fn(async (_sourcePath: string | null, directoryPath: string, fileName = 'untitled.md') => ({
      success: true,
      filePath: `${directoryPath}/${fileName}`,
    })),
    getWindowState: vi.fn(async () => ({
      compactMode: false,
      pipMode: false,
      alwaysOnTop: false,
      isDetached: false,
      opacity: 1,
    })),
    getWindowBounds: vi.fn(async () => ({ x: 100, y: 100, width: 1200, height: 800 })),
    setCompactMode: vi.fn(async (enabled: boolean) => ({
      success: true,
      compactMode: enabled,
      pipMode: false,
      alwaysOnTop: false,
    })),
    setPipMode: vi.fn(async (enabled: boolean) => ({
      success: true,
      pipMode: enabled,
      compactMode: false,
      alwaysOnTop: enabled,
      opacity: 1,
    })),
    setAlwaysOnTop: vi.fn(async (enabled: boolean) => ({ success: true, alwaysOnTop: enabled })),
    toggleMaximizeWindow: vi.fn(async () => ({ success: true, maximized: true })),
    readClipboardText: vi.fn(async () => '粘贴的测试文本'),
    writeClipboardText: vi.fn(async () => ({ success: true })),
    readClipboardImage: vi.fn(async () => null),
    setWindowOpacity: vi.fn(async (opacity: number) => ({ success: true, opacity })),
    openFileInNewWindow: vi.fn(async () => ({ success: true, windowKey: 'win-mock' })),
    getDetachedPayload: vi.fn(async () => null),
    syncDetachedFile: vi.fn(async () => ({ success: true })),
    reattachWindowToMain: vi.fn(async () => ({ success: true })),
    loadPreferences: vi.fn(async () => ({
      defaultLibraryDir: '/tmp/MD Editor',
      autosaveEnabled: true,
      autosaveDelayMs: 1200,
      showLineNumbers: false,
      defaultPipZoom: 0.78,
    })),
    savePreferences: vi.fn(async (prefs: Record<string, unknown>) => ({ success: true, preferences: prefs })),
    getStorageStats: vi.fn(async () => ({
      sessionStoreBytes: 12000,
      versionsBytes: 45000,
      versionsFileCount: 3,
      pastedAssetsBytes: 80000,
      pastedAssetsCount: 2,
      defaultLibraryDir: '/tmp/MD Editor',
    })),
    cleanupStorage: vi.fn(async () => ({ success: true, freedBytes: 45000, removedFiles: 3 })),
    readFile: vi.fn(async () => ({ success: false })),
    searchDiskFiles: vi.fn(async () => []),
    loadAppState: vi.fn(async () => null),
    saveAppState: vi.fn(async () => ({ success: true })),
    loadFileVersions: vi.fn(async () => []),
    saveFileVersions: vi.fn(async () => ({ success: true })),
    deleteFileVersions: vi.fn(async () => ({ success: true })),
    savePastedImage: vi.fn(async () => ({ success: true, markdownPath: 'assets/pasted-mock.png' })),
    onMenuNewFile: vi.fn(),
    onMenuReopenClosedTab: vi.fn(),
    onFileOpened: vi.fn(),
    onMenuSaveFile: vi.fn(),
    onMenuSaveAsFile: vi.fn(),
    onMenuExportHtml: vi.fn(),
    onMenuExportWord: vi.fn(),
    onMenuExportPdf: vi.fn(),
    onMenuExportPng: vi.fn(),
    onMenuCopyRichText: vi.fn(),
    onMenuToggleFocusMode: vi.fn(),
    onMenuOpenShortcuts: vi.fn(),
    onMenuGlobalSearch: vi.fn(),
    onMenuOpenPreferences: vi.fn(),
    onFolderMounted: vi.fn(),
    onFolderUpdated: vi.fn(),
    onWindowFocused: vi.fn(),
    onDetachedFileSynced: vi.fn(),
    onDetachedFileReattached: vi.fn(),
    openExternal: vi.fn(async () => undefined),
    removeAllListeners: vi.fn(),
  },
});

globalThis.requestAnimationFrame = (callback: FrameRequestCallback): number => {
  return window.setTimeout(() => callback(performance.now()), 0);
};

globalThis.cancelAnimationFrame = (handle: number) => {
  window.clearTimeout(handle);
};

export type Theme = 'system' | 'light' | 'dark' | 'sepia';
export type ResolvedTheme = 'light' | 'dark' | 'sepia';
export type ViewMode = 'split' | 'editor' | 'preview';
export type EditorFile = {
  id: string;
  path: string;
  content: string;
  name: string;
  diskBaseline?: string | null;
  conflict?: string;
  missingPath?: string;
  recoveryId?: string;
};
export type AutosaveState = 'idle' | 'saving' | 'saved' | 'error';

export type BacklinkItem = {
  fileId: string;
  name: string;
  path: string;
  snippet: string;
  line: number;
};

export type SelectionStats = {
  chars: number;
  words: number;
  lines: number;
};

export type HeadingItem = {
  level: number;
  text: string;
  id: string;
  line: number;
};

export type FrontMatterValue =
  | string
  | number
  | boolean
  | null
  | FrontMatterValue[]
  | { [key: string]: unknown };

export type SlashCommand = {
  id: string;
  label: string;
  keywords: string[];
  description: string;
  template: string;
};

export type SlashMenuState = {
  start: number;
  end: number;
  query: string;
};

export type TableCellGrid = string[][];
export type TableSelection = {
  start: number;
  end: number;
};

export type ProjectFolder = {
  id: string;
  name: string;
  directoryPath?: string;
  fileIds: string[];
  expanded: boolean;
};

export type MountedFolderFile = {
  name: string;
  path: string;
  relativePath: string;
};

export type MountedFolder = {
  path: string;
  name: string;
  expanded: boolean;
  files: MountedFolderFile[];
};

export type OpenedFileRecord = {
  fileId: string;
  name: string;
  path: string;
  lastOpenedAt: string;
  lastContent?: string;
};

export type FileVersion = {
  id: string;
  createdAt: string;
  label: string;
  content: string;
};

export type VersionHistoryMap = Record<string, FileVersion[]>;

export type VersionCompareSelection = {
  left: string | null;
  right: string | null;
};

export type DiffChunk =
  | { type: 'context'; left: string; right: string }
  | { type: 'removed'; left: string; right: '' }
  | { type: 'added'; left: ''; right: string };

export type TrashItem = {
  id: string;
  file: EditorFile;
  deletedAt: string;
  originalProjectId: string | null;
  originalProjectName: string;
  originalProjectIndex: number;
};

export type ContextMenuState =
  | { type: 'project'; projectId: string; x: number; y: number }
  | { type: 'file'; fileId: string; x: number; y: number }
  | { type: 'file-move'; fileId: string; x: number; y: number }
  | { type: 'tab'; fileId: string; index: number; x: number; y: number }
  | { type: 'editor'; x: number; y: number; hasSelection: boolean; selectedText: string; inTable: boolean }
  | { type: 'preview'; x: number; y: number; hasSelection: boolean; selectedText: string }
  | null;

export type DialogState =
  | {
      kind: 'input';
      title: string;
      message?: string;
      confirmText: string;
      value: string;
      placeholder?: string;
      onConfirm: (value: string) => boolean | void;
    }
  | {
      kind: 'confirm';
      title: string;
      message: string;
      confirmText: string;
      tone?: 'default' | 'danger';
      onConfirm: () => boolean | void;
    }
  | null;

export type ExportSkin = 'apple' | 'geek' | 'wechat';
export type ImageStorageMode = 'doc-assets' | 'shared-assets' | 'custom-dir';

export type KnowledgeBaseEmbeddingConfig = {
  enabled: boolean;
  provider: 'ollama' | 'openai';
  endpoint: string;
  model: string;
  apiKey?: string;
};

export type AppPreferences = {
  defaultLibraryDir: string;
  autosaveEnabled: boolean;
  autosaveDelayMs: number;
  showLineNumbers: boolean;
  defaultPipZoom: number;
  kbExtraFolders?: string[];
  kbMcpAllowWrite?: boolean;
  kbEmbedding?: KnowledgeBaseEmbeddingConfig;
  exportSkin?: ExportSkin;
  imageStorageMode?: ImageStorageMode;
  imageCustomDir?: string;
};

export type CustomTemplateRecord = {
  id: string;
  name: string;
  description: string;
  content: string;
  createdAt: number;
};

export type KnowledgeBaseGraphNode = {
  id: string;
  path: string;
  name: string;
  title: string;
  wordCount: number;
  tags: string[];
  degree: number;
};

export type KnowledgeBaseGraphEdge = {
  source: string;
  target: string;
  kind: 'wiki' | 'tag';
  label: string;
};

export type KnowledgeBaseGraphData = {
  nodes: KnowledgeBaseGraphNode[];
  edges: KnowledgeBaseGraphEdge[];
};

export type McpClientInfo = {
  id: string;
  name: string;
  configPath: string;
  exists: boolean;
  installed: boolean;
  serverPath: string;
};

export type GitCommitLogItem = {
  hash: string;
  shortHash: string;
  date: string;
  author: string;
  subject: string;
};

export type StorageStats = {
  sessionStoreBytes: number;
  versionsBytes: number;
  versionsFileCount: number;
  pastedAssetsBytes: number;
  pastedAssetsCount: number;
  defaultLibraryDir: string;
};

export type KnowledgeBaseStats = {
  dbPath: string;
  docCount: number;
  chunkCount: number;
  tagCount: number;
  linkCount: number;
  embeddedChunkCount?: number;
  dbBytes: number;
  mcpServerPath: string;
  mcpConfigJson: string;
};

export type KnowledgeBaseSearchHit = {
  path: string;
  name: string;
  title: string;
  heading: string;
  lineNumber: number;
  snippet: string;
  matchMode?: 'fts' | 'semantic' | 'hybrid';
};

export type KnowledgeBaseTag = {
  tag: string;
  count: number;
};

export type KnowledgeBaseDocSummary = {
  path: string;
  name: string;
  title: string;
  folder: string;
  wordCount: number;
  mtimeMs: number;
  tags: string[];
};

export type GitFileStatus = {
  status: 'M' | 'A' | 'D' | 'U';
  branch: string;
  repoRoot: string;
};

export type GitStatusMap = {
  repos: Record<string, { branch: string }>;
  files: Record<string, GitFileStatus>;
};

export type StoredSession = {
  content?: string;
  savedAt?: number;
  sessionWarning?: string;
  selectedProjectId?: string;
  currentFilePath: string | null;
  openFiles: EditorFile[];
  activeFileIndex: number;
  pinnedFileIds?: string[];
  showSidebar?: boolean;
  closedTabs?: EditorFile[];
  sidebarWidth?: number;
  viewMode: ViewMode;
  theme: Theme;
  fontSize: number;
  showTOC: boolean;
  projects?: ProjectFolder[];
  mountedFolders?: MountedFolder[];
  openedFileHistory?: OpenedFileRecord[];
  versionHistory?: VersionHistoryMap;
  trashItems?: TrashItem[];
  splitPaneRatio?: number;
};

export type DetachedUpdate = {
  fileId: string;
  path: string;
  name: string;
  content: string;
  previousContent?: string;
  diskBaseline?: string | null;
  sourceWindow?: string;
};

export type DetachedWindowPayload = {
  file: EditorFile;
  theme: Theme;
  fontSize: number;
  viewMode: ViewMode;
  showTOC: boolean;
  screenX?: number;
  screenY?: number;
};

export type WindowBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type MermaidAPI = typeof import('mermaid').default;

export type MermaidErrorInfo = {
  message: string;
  lineNumber: number | null;
  lineText: string;
};

export type DiskSearchResult = {
  filePath: string;
  name: string;
  matches: Array<{ lineNumber: number; lineText: string }>;
};

export interface ElectronAPI {
  getDefaultLibraryDir?: () => Promise<string>;
  openFolderDialog?: () => Promise<{ success: boolean; path?: string; name?: string; files?: MountedFolderFile[] }>;
  selectDirectoryDialog?: (defaultPath?: string) => Promise<{ success: boolean; path?: string }>;
  scanFolderMarkdown?: (folderPath: string) => Promise<{ success: boolean; files: MountedFolderFile[]; error?: string }>;
  watchFolder?: (folderPath: string) => Promise<{ success: boolean }>;
  unwatchFolder?: (folderPath: string) => Promise<{ success: boolean }>;
  showItemInFolder?: (filePath: string) => Promise<{ success: boolean }>;
  addRecentDocument?: (filePath: string) => Promise<{ success: boolean }>;
  exportPdf?: (payload?: {
    htmlDocument?: string;
    defaultFileName?: string;
  }) => Promise<{ success: boolean; filePath?: string; canceled?: boolean; error?: string }>;
  exportLongImage?: (payload?: {
    htmlDocument?: string;
    defaultFileName?: string;
  }) => Promise<{ success: boolean; filePath?: string; canceled?: boolean; error?: string }>;
  inlineLocalImagesHtml?: (payload: {
    htmlDocument: string;
  }) => Promise<{ success: boolean; htmlDocument: string }>;
  kbIndexSources?: (payload?: {
    folders?: string[];
    filePaths?: string[];
    pruneMissing?: boolean;
  }) => Promise<{ success: boolean; indexedFiles?: number; updatedCount?: number; removedCount?: number; stats?: KnowledgeBaseStats; error?: string }>;
  kbGetStats?: () => Promise<KnowledgeBaseStats>;
  kbSearch?: (payload: { query: string; tag?: string; folder?: string; limit?: number }) => Promise<KnowledgeBaseSearchHit[]>;
  kbListTags?: () => Promise<KnowledgeBaseTag[]>;
  kbListDocuments?: (payload?: { tag?: string; folder?: string; limit?: number }) => Promise<KnowledgeBaseDocSummary[]>;
  kbGetGraph?: () => Promise<KnowledgeBaseGraphData>;
  kbIndexEmbeddings?: (config?: KnowledgeBaseEmbeddingConfig) => Promise<{
    success: boolean;
    embeddedCount: number;
    totalChunks: number;
    model?: string;
    stats?: KnowledgeBaseStats;
    error?: string;
  }>;
  kbDetectMcpClients?: () => Promise<McpClientInfo[]>;
  kbInstallMcpClient?: (payload: { clientId: string }) => Promise<{ success: boolean; configPath?: string; error?: string }>;
  listCustomTemplates?: () => Promise<CustomTemplateRecord[]>;
  saveCustomTemplate?: (payload: { name: string; description?: string; content: string }) => Promise<{
    success: boolean;
    template?: CustomTemplateRecord;
    error?: string;
  }>;
  deleteCustomTemplate?: (payload: { id: string }) => Promise<{ success: boolean; error?: string }>;
  gitGetStatus?: (payload: { targetPaths: string[] }) => Promise<GitStatusMap>;
  gitGetDiff?: (payload: { filePath: string }) => Promise<{ success: boolean; branch?: string; repoRoot?: string; diff?: string; error?: string }>;
  gitCheckoutFile?: (payload: { filePath: string }) => Promise<{ success: boolean; content?: string; mtimeMs?: number; error?: string }>;
  gitStageAndCommit?: (payload: { filePath: string; message: string }) => Promise<{ success: boolean; output?: string; error?: string }>;
  gitFileLog?: (payload: { filePath: string; limit?: number }) => Promise<{ success: boolean; commits: GitCommitLogItem[]; error?: string }>;
  gitCommitDiff?: (payload: { filePath: string; hash: string }) => Promise<{ success: boolean; diff: string; error?: string }>;
  gitRemoteInfo?: (payload: { filePath: string }) => Promise<{
    success: boolean;
    hasRemote: boolean;
    remoteName?: string;
    branch?: string;
    ahead: number;
    behind: number;
    error?: string;
  }>;
  gitPush?: (payload: { filePath: string }) => Promise<{ success: boolean; output?: string; error?: string }>;
  gitPull?: (payload: { filePath: string }) => Promise<{
    success: boolean;
    output?: string;
    content?: string;
    mtimeMs?: number;
    error?: string;
  }>;
  inspectPaths?: (paths: string[]) => Promise<Array<'file' | 'folder' | 'missing' | 'unreadable'>>;
  readFile?: (filePath: string) => Promise<{ success: boolean; content?: string; filePath?: string; mtimeMs?: number; error?: string }>;
  searchDiskFiles?: (filePaths: string[], query: string) => Promise<DiskSearchResult[]>;
  getPathForFile?: (file: File) => string;
  editorReady?: () => void;
  flushAppState?: (session: StoredSession) => { success: boolean; error?: string };
  saveFile: (
    content: string,
    filePath?: string,
    defaultFileName?: string,
    expectedContent?: string | null,
    saveAs?: { sourcePath: string; otherPaths: string[] }
  ) => Promise<{
    success: boolean;
    canceled?: boolean;
    conflict?: string;
    filePath?: string;
    mtimeMs?: number;
    updatedContent?: string;
    migratedImages?: number;
    error?: string;
  }>;
  renameFile: (
    oldPath: string,
    newPath: string,
    expectedContent?: string
  ) => Promise<{ success: boolean; filePath?: string; updatedContent?: string; error?: string }>;
  createProjectDirectory: (
    projectName: string
  ) => Promise<{ success: boolean; directoryPath?: string; projectName?: string; error?: string }>;
  renameProjectDirectory: (
    oldPath: string,
    projectName: string
  ) => Promise<{ success: boolean; directoryPath?: string; projectName?: string; error?: string }>;
  createFileInDirectory: (
    directoryPath: string,
    fileName?: string,
    content?: string
  ) => Promise<{ success: boolean; filePath?: string; error?: string }>;
  moveFileToDirectory: (
    sourcePath: string | null,
    directoryPath: string,
    fileName?: string,
    content?: string
  ) => Promise<{ success: boolean; filePath?: string; updatedContent?: string; error?: string }>;

  getWindowState: () => Promise<{
    compactMode: boolean;
    pipMode?: boolean;
    alwaysOnTop: boolean;
    isDetached?: boolean;
    opacity?: number;
  }>;
  getWindowBounds?: () => Promise<WindowBounds | null>;
  setCompactMode: (
    enabled: boolean
  ) => Promise<{ success: boolean; compactMode?: boolean; pipMode?: boolean; alwaysOnTop?: boolean }>;
  setPipMode?: (
    enabled: boolean
  ) => Promise<{ success: boolean; pipMode?: boolean; compactMode?: boolean; alwaysOnTop?: boolean; opacity?: number }>;
  setAlwaysOnTop: (enabled: boolean) => Promise<{ success: boolean; alwaysOnTop?: boolean }>;
  toggleMaximizeWindow?: () => Promise<{ success: boolean; maximized?: boolean }>;
  readClipboardText?: () => Promise<string>;
  writeClipboardText?: (text: string) => Promise<{ success: boolean; error?: string }>;
  readClipboardImage?: () => Promise<{ base64Data: string; mimeType: string } | null>;
  setWindowOpacity?: (opacity: number) => Promise<{ success: boolean; opacity?: number }>;

  openFileInNewWindow?: (
    payload: DetachedWindowPayload
  ) => Promise<{ success: boolean; windowKey?: string; error?: string }>;
  getDetachedPayload?: (windowKey: string) => Promise<DetachedWindowPayload | null>;
  syncDetachedFile?: (payload: DetachedUpdate) => Promise<{ success: boolean }>;
  reattachWindowToMain?: (payload: DetachedUpdate) => Promise<{ success: boolean }>;

  loadPreferences?: () => Promise<AppPreferences>;
  savePreferences?: (prefs: Partial<AppPreferences>) => Promise<{ success: boolean; preferences?: AppPreferences; error?: string }>;
  getStorageStats?: () => Promise<StorageStats>;
  cleanupStorage?: (payload: {
    clearVersions?: boolean;
    clearOrphanAssets?: boolean;
    activeContents?: string[];
  }) => Promise<{ success: boolean; freedBytes: number; removedFiles: number; error?: string }>;

  loadAppState?: () => Promise<StoredSession | null>;
  saveAppState?: (session: StoredSession) => Promise<{ success: boolean; error?: string }>;
  onVersionsCleared?: (callback: (fileId?: string) => void) => () => void;
  loadFileVersions?: (fileId: string) => Promise<FileVersion[]>;
  appendFileVersion?: (fileId: string, version: FileVersion) => Promise<{ success: boolean; error?: string }>;
  saveFileVersions?: (fileId: string, versions: FileVersion[]) => Promise<{ success: boolean; error?: string }>;
  deleteFileVersions?: (fileId: string) => Promise<{ success: boolean; error?: string }>;
  savePastedImage?: (payload: {
    base64Data: string;
    mimeType: string;
    currentDocumentPath: string | null;
  }) => Promise<{ success: boolean; markdownPath?: string; absolutePath?: string; error?: string }>;

  onMenuNewFile: (callback: () => void) => void;
  onMenuReopenClosedTab?: (callback: () => void) => void;
  onFileOpened: (callback: (data: { filePath: string; content: string; mtimeMs?: number }) => void) => void;
  onMenuSaveFile: (callback: () => void) => void;
  onMenuSaveAsFile: (callback: () => void) => void;
  onMenuExportHtml: (callback: () => void) => void;
  onMenuExportWord?: (callback: () => void) => void;
  onMenuExportPdf?: (callback: () => void) => void;
  onMenuExportPng?: (callback: () => void) => void;
  onMenuCopyRichText?: (callback: () => void) => void;
  onMenuToggleFocusMode?: (callback: () => void) => void;
  onMenuOpenShortcuts?: (callback: () => void) => void;
  onMenuGlobalSearch?: (callback: () => void) => void;
  onMenuOpenPreferences?: (callback: () => void) => void;
  onFolderMounted?: (callback: (data: { path: string; name: string; files: MountedFolderFile[] }) => void) => void;
  onWorkspacePathChanged?: (callback: (data: { oldPath: string; newPath: string; folder: boolean; updatedContent?: string }) => void) => () => void;
  onFolderUpdated?: (callback: (data: { path: string; files: MountedFolderFile[] }) => void) => void;
  onWindowFocused?: (callback: () => void) => void;
  onDetachedFileSynced?: (callback: (data: DetachedUpdate) => void) => void;
  onDetachedFileReattached?: (
    callback: (data: DetachedUpdate) => void
  ) => void;
  openExternal: (url: string) => Promise<void>;
  removeAllListeners: (channel: string) => void;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}

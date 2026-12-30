import { uniqueDiagramSvg } from './utils/diagramSvg';
import { LinkEditor } from './components/LinkEditor';
import type { LinkDraft } from './utils/linkEditing';
import { previewSourceLine } from './utils/previewSerializer';
import { clipboardPaste, imagePaste, type Paste } from './utils/paste';
import { buildLineDiff, alignLineDiff } from './utils/lineDiff';
import { Icon, labelTool } from './components/Icon';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { flushSync } from 'react-dom';
import { useVersionHistory } from './hooks/useVersionHistory';
import { useDialogKeyboard } from './hooks/useDialogKeyboard';
import { usePreviewText } from './hooks/usePreviewText';
import type {
  AppPreferences,
  AutosaveState,
  BacklinkItem,
  ContextMenuState,
  CustomTemplateRecord,
  DetachedUpdate,
  DialogState,
  EditorFile,
  ExportSkin,
  FileVersion,
  HeadingItem,
  MermaidAPI,
  MountedFolder,
  MountedFolderFile,
  OpenedFileRecord,
  ProjectFolder,
  SlashCommand,
  SlashMenuState,
  StoredSession,
  TableCellGrid,
  Theme,
  TrashItem,
  VersionCompareSelection,
  ViewMode,
} from './types/editor';
import {
  buildMermaidFallbackSvg,
  createTableGrid,
  ensureKatexLoaded,
  ensureMermaidLoaded,
  documentBlocks,
  type DocumentBlock,
  formatDiagramBlock,
  resolveEditedBlock,
  findTableAroundCursor,
  formatAlignedMarkdownTable,
  isMermaidRenderCompatibilityError,
  normalizeMermaidError,
  parseMarkdownTable,
  renderPreviewDocument,
  stripMarkdownExt,
  tableToMarkdown,
  toggleTaskItemInContent,
} from './utils/markdown';
import {
  createClientId,
  createEditorFile,
  defaultContent,
  newDraftName,
  mapWorkspacePath,
  remapPathKeys,
  defaultFlowchartSource,
  downloadTextFile,
  ensureMarkdownName,
  getFileName,
  getSlashMenuState,
  getTrashCutoffTime,
  insertFileIdAt,
  loadLocalFallbackSession,
  normalizeStoredFiles,
  pathExtension,
  persistStoredSession,
  slashCommands,
} from './utils/session';
import { findBacklinksForFile, indexNotes, inspectMarkdown, isDocumentPath, matchHeading, resolveReference } from './utils/links';
import { LinkCheckDialog } from './components/LinkCheckDialog';
import { Sidebar } from './components/Sidebar';
import { TableStudio } from './components/TableStudio';
import { FlowchartStudio } from './components/FlowchartStudio';
import { VersionDialog } from './components/VersionDialog';
import { AppDialog } from './components/AppDialog';
import { GlobalSearchModal, type GlobalSearchHit } from './components/GlobalSearchModal';
import { MarkdownEditor, type MarkdownEditorHandle, type WikiLinkCandidate } from './components/MarkdownEditor';
import { PreferencesModal } from './components/PreferencesModal';
import { ImageLightbox } from './components/ImageLightbox';
import { OutlinePanel } from './components/OutlinePanel';
import { PreviewPane, type PreviewPaneHandle } from './components/PreviewPane';
import { formatFencedCodeBlockAtCursor } from './utils/codeFormatter';
import { Toolbar } from './components/Toolbar';
import { TitlebarTabs } from './components/TitlebarTabs';
import { FindReplaceBar } from './components/FindReplaceBar';
import { createCursorStatus, StatusBar } from './components/StatusBar';
import { ContextMenu } from './components/ContextMenu';
import { ShortcutsModal } from './components/ShortcutsModal';
import { KnowledgeBaseModal } from './components/KnowledgeBaseModal';
import { GitDiffModal } from './components/GitDiffModal';
import { FrontMatterBar } from './components/FrontMatterBar';
import { CommandPaletteModal, type PaletteCommand } from './components/CommandPaletteModal';
import { SlideModeModal } from './components/SlideModeModal';
import { useKnowledgeBase } from './hooks/useKnowledgeBase';
import { useWorkspacePanels } from './hooks/useWorkspacePanels';
import { useGitStatus } from './hooks/useGitStatus';
import type { DocumentTemplate } from './utils/templates';
import { buildExportDocument, renderExportBody } from './utils/exportDocument';
import { copyRichTextToClipboard, findAllSearchMatches, replaceMatches } from './utils/richCopy';
import {
  collectPreviewAnchors,
  mapPreviewScrollTopToSourceLine,
  mapSourceLineToPreviewScrollTop,
  type PreviewAnchor,
} from './utils/scrollSync';

const PIP_OPACITY_STEPS = [1, 0.88, 0.72] as const;

const DEFAULT_PREFERENCES: AppPreferences = {
  defaultLibraryDir: '',
  autosaveEnabled: true,
  autosaveDelayMs: 1200,
  showLineNumbers: false,
  defaultPipZoom: 0.78,
};

const EMPTY_SEARCH = { matches: [], error: '' };
const countDocumentWords = (text: string) => {
  let words = 0, lines = text ? 1 : 0, inWord = false;
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i);
    if (n === 10) lines++;
    const latin = (n >= 65 && n <= 90) || (n >= 97 && n <= 122) || (n >= 48 && n <= 57) || n === 95;
    if ((n >= 0x4e00 && n <= 0x9fff) || (latin && !inWord)) words++;
    inWord = latin;
  }
  return { words, lines };
};

const parseWindowQuery = () => {
  if (typeof window === 'undefined') return { isDetached: false, windowKey: null as string | null };
  const params = new URLSearchParams(window.location.search);
  return {
    isDetached: params.get('detached') === '1',
    windowKey: params.get('windowKey'),
  };
};

function App() {
  const { isDetached, windowKey } = useMemo(() => parseWindowQuery(), []);
  const initialSession = useMemo(() => (isDetached ? null : loadLocalFallbackSession()), [isDetached]);
  const initialFiles = useMemo(() => normalizeStoredFiles(initialSession), [initialSession]);

  const [content, setContent] = useState(initialSession?.content ?? defaultContent);
  const [currentFilePath, setCurrentFilePath] = useState<string | null>(initialSession?.currentFilePath ?? null);
  const [viewMode, setViewMode] = useState<ViewMode>(initialSession?.viewMode ?? 'split');
  const [openFiles, setOpenFiles] = useState<EditorFile[]>(initialFiles);
  const [activeFileIndex, setActiveFileIndex] = useState<number>(() => {
    if (initialFiles.length === 0) return -1;
    if (
      typeof initialSession?.activeFileIndex === 'number' &&
      initialSession.activeFileIndex >= 0 &&
      initialSession.activeFileIndex < initialFiles.length
    ) {
      return initialSession.activeFileIndex;
    }
    return 0;
  });

  const [showFindReplace, setShowFindReplace] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [showKnowledgeBase, setShowKnowledgeBase] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [gitDiffState, setGitDiffState] = useState<{
    fileName: string;
    filePath: string;
    branch: string;
    diff: string;
    error?: string;
  } | null>(null);
  const [closedTabs, setClosedTabs] = useState<EditorFile[]>(initialSession?.closedTabs ?? []);
  const [gitRefreshTick, setGitRefreshTick] = useState(0);
  const [sidebarWidth, setSidebarWidth] = useState<number>(initialSession?.sidebarWidth ?? 248);
  const [showMiniMoreMenu, setShowMiniMoreMenu] = useState(false);
  useEffect(() => {
    if (!showMiniMoreMenu) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        document.querySelector<HTMLButtonElement>('[data-testid="pip-more-btn"]')?.focus();
      } else if (event.target instanceof Element && event.target.closest('.pip-controls .toolbar-dropdown-wrap')) return;
      setShowMiniMoreMenu(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [showMiniMoreMenu]);
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [lightboxMedia, setLightboxMedia] = useState<{ src?: string; svgMarkup?: string; alt: string } | null>(null);
  const [cursor] = useState(createCursorStatus);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );
  const [diskConflicts, setDiskConflicts] = useState<Record<string, { diskContent: string; mtimeMs?: number }>>({});
  const externalChangeNotice = currentFilePath && diskConflicts[currentFilePath]
    ? { filePath: currentFilePath, ...diskConflicts[currentFilePath] }
    : null;
  const clearConflict = useCallback((path: string) => {
    setDiskConflicts((prev) => {
      if (!prev[path]) return prev;
      const next = { ...prev };
      delete next[path];
      return next;
    });
  }, []);
  const reportConflict = useCallback((path: string, diskContent: string, mtimeMs?: number) => {
    setDiskConflicts((prev) => prev[path]?.diskContent === diskContent ? prev : { ...prev, [path]: { diskContent, mtimeMs } });
  }, []);
  const restorePreviewAfterFind = useRef(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findUseRegex, setFindUseRegex] = useState(false);
  const [activeFindMatchIndex, setActiveFindMatchIndex] = useState(-1);
  const [pinnedFileIds, setPinnedFileIds] = useState<string[]>(initialSession?.pinnedFileIds ?? []);
  const [focusMode, setFocusMode] = useState(false);
  const [typewriterMode, setTypewriterMode] = useState(false);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [richCopyToast, setRichCopyToast] = useState('');
  const [katexRenderTick, setKatexRenderTick] = useState(0);
  const [theme, setTheme] = useState<Theme>(initialSession?.theme ?? 'light');
  const [showTOC, setShowTOC] = useState(initialSession?.showTOC ?? true);
  const [fontSize, setFontSize] = useState(initialSession?.fontSize ?? 14);
  const [autosaveState, setAutosaveState] = useState<AutosaveState>('idle');
  const [lastAutosaveLabel, setLastAutosaveLabel] = useState('');
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const [selectedSlashIndex, setSelectedSlashIndex] = useState(0);
  const [showFlowchartStudio, setShowFlowchartStudio] = useState(false);
  const [flowchartSource, setFlowchartSource] = useState(defaultFlowchartSource);
  const [flowchartSvg, setFlowchartSvg] = useState('');
  const [renderedChart, setRenderedChart] = useState<string | null>(null);
  const [flowchartError, setFlowchartError] = useState('');
  const [showTableStudio, setShowTableStudio] = useState(false);
  const [tableGrid, setTableGrid] = useState<TableCellGrid>(() => createTableGrid(3, 3));
  const [tableSelection, setTableSelection] = useState<DocumentBlock | null>(null);
  const [diagramSelection, setDiagramSelection] = useState<DocumentBlock | null>(null);

  const [projects, setProjects] = useState<ProjectFolder[]>(
    initialSession?.projects ?? [{ id: createClientId('project'), name: '未分组', fileIds: [], expanded: true }]
  );
  const [mountedFolders, setMountedFolders] = useState<MountedFolder[]>(initialSession?.mountedFolders ?? []);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(initialSession?.selectedProjectId ?? initialSession?.projects?.[0]?.id ?? '');
  const [openedFileHistory, setOpenedFileHistory] = useState<OpenedFileRecord[]>(
    initialSession?.openedFileHistory ?? []
  );
  const [trashItems, setTrashItems] = useState<TrashItem[]>(
    (initialSession?.trashItems ?? []).filter((item) => new Date(item.deletedAt).getTime() > getTrashCutoffTime())
  );
  const [selectedTrashIds, setSelectedTrashIds] = useState<string[]>([]);
  const [showSidebar, setShowSidebar] = useState(!isDetached && (initialSession?.showSidebar ?? true));
  const panels = useWorkspacePanels(viewMode, sidebarWidth, showSidebar && !isDetached, showTOC);
  const { dockLeft, dockRight, setDrawer, toggleDrawer } = panels;
  const toggleOutline = useCallback(() => {
    if (dockRight) setShowTOC((v) => !v);
    else toggleDrawer('outline');
  }, [dockRight, toggleDrawer]);
  const [splitPaneRatio, setSplitPaneRatio] = useState<number>(initialSession?.splitPaneRatio ?? 0.5);
  const [pipMode, setPipMode] = useState(false);
  const [pipZoom, setPipZoom] = useState(DEFAULT_PREFERENCES.defaultPipZoom);
  const [pipOpacity, setPipOpacity] = useState(1);
  const [pipImmersive, setPipImmersive] = useState(false);
  const [pipChromeHover, setPipChromeHover] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [draggingTabIndex, setDraggingTabIndex] = useState<number | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [trashTick, setTrashTick] = useState<number>(Date.now());
  const [dialogState, setDialogState] = useState<DialogState>(null);
  const [dialogInputValue, setDialogInputValue] = useState('');
  const [showVersionDialog, setShowVersionDialog] = useState(false);
  const [previewEditable, setPreviewEditable] = useState(true);
  const [paletteInitialQuery, setPaletteInitialQuery] = useState<string | null>(null);
  const [linkDraft, setLinkDraft] = useState<LinkDraft | null>(null);
  const [showLinkCheck, setShowLinkCheck] = useState(false);
  const [linkNotice, setLinkNotice] = useState('');
  useEffect(() => {
    if (!linkNotice) return;
    const timer = window.setTimeout(() => setLinkNotice(''), 3600);
    return () => window.clearTimeout(timer);
  }, [linkNotice]);
  const [showSlideMode, setShowSlideMode] = useState(false);
  const [customTemplates, setCustomTemplates] = useState<CustomTemplateRecord[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [compareSelection, setCompareSelection] = useState<VersionCompareSelection>({ left: null, right: null });
  const [compareOnlyChanged, setCompareOnlyChanged] = useState(false);

  const editorRef = useRef<MarkdownEditorHandle>(null);
  const previewHandleRef = useRef<PreviewPaneHandle>(null);
  const previewPaneRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const fileTabsRef = useRef<HTMLDivElement>(null);
  const pipTabStripRef = useRef<HTMLDivElement>(null);
  const lastDiskSavedContentRef = useRef<Record<string, string>>(
    Object.fromEntries(initialFiles.filter(f => f.path && f.diskBaseline !== null).map(f => [f.path, f.diskBaseline ?? f.content]))
  );
  const lastDiskMtimeRef = useRef<Record<string, number>>({});
  const mermaidRef = useRef<MermaidAPI | null>(null);
  const mermaidInitRef = useRef(false);
  const trashSelectAllRef = useRef<HTMLInputElement>(null);
  const editorLayoutRef = useRef<HTMLDivElement>(null);
  const previewAnchorsCacheRef = useRef<{ key: string; anchors: PreviewAnchor[] }>({ key: '', anchors: [] });
  const scrollSyncLockRef = useRef<{ source: 'editor' | 'preview' | null; timer: number | null }>({
    source: null,
    timer: null,
  });
  const scrollSyncRafRef = useRef<number | null>(null);
  const [hydrated, setHydrated] = useState(!window.electronAPI?.editorReady);
  const [prefsReady, setPrefsReady] = useState(!window.electronAPI?.loadPreferences);
  const hydratedFromDiskRef = useRef(isDetached || !window.electronAPI?.loadAppState);
  const tabDropHandledRef = useRef(false);

  const pipRestoreRef = useRef<{
    viewMode: ViewMode;
    showSidebar: boolean;
    showFindReplace: boolean;
    showTOC: boolean;
  } | null>(null);
  const prevPipModeRef = useRef(false);

  const { kbStats, kbTags, kbIndexing, refreshKbMeta, reindexKnowledgeBase } = useKnowledgeBase(
    openFiles,
    openedFileHistory,
    mountedFolders,
    isDetached
  );
  const { gitStatus, refreshGitStatus } = useGitStatus(openFiles, mountedFolders, currentFilePath, gitRefreshTick);

  const documentKey = openFiles[activeFileIndex]?.id ?? 'draft-root';
  const { text: deferredContent, busy: previewBusy, queue: queuePreview, flush: flushPreview } =
    usePreviewText(documentKey, content);
  const needsPreview = hydrated && viewMode !== 'editor';
  const needsOutline = hydrated && !needsPreview && (panels.right || paletteInitialQuery !== null);

  const { headings, renderedHtml, needsKatex, tasks } = useMemo(() => {
    if (needsPreview) return renderPreviewDocument(deferredContent, currentFilePath);
    const outline = needsOutline ? inspectMarkdown(deferredContent) : undefined;
    return { headings: outline?.headings ?? [], tasks: outline?.tasks, renderedHtml: '', needsKatex: false };
  }, [currentFilePath, deferredContent, needsPreview, needsOutline, katexRenderTick]);

  // Lazy-load KaTeX bundle + CSS on demand only when a document actually contains math
  useEffect(() => {
    if (!needsKatex) return;
    let cancelled = false;
    void ensureKatexLoaded().then((mod) => {
      if (!cancelled && mod) setKatexRenderTick((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [needsKatex]);

  const docStats = useMemo(() => countDocumentWords(deferredContent), [deferredContent]);

  const findSearchState = useMemo(() => {
    if (!showFindReplace || !findText) return EMPTY_SEARCH;
    return findAllSearchMatches(content, findText, {
      caseSensitive: findCaseSensitive,
      useRegex: findUseRegex,
    });
  }, [content, findCaseSensitive, findText, findUseRegex, showFindReplace]);

  React.useLayoutEffect(() => {
    if (!showFindReplace || findSearchState.matches.length === 0) {
      setActiveFindMatchIndex(-1);
      return;
    }
    setActiveFindMatchIndex((prev) =>
      prev >= 0 && prev < findSearchState.matches.length ? prev : 0
    );
  }, [findSearchState.matches.length, showFindReplace]);

  // Track macOS/system appearance when theme is set to "system"
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches);
    setSystemPrefersDark(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
    return undefined;
  }, []);

  const currentActiveFile = activeFileIndex >= 0 && activeFileIndex < openFiles.length ? openFiles[activeFileIndex] : null;
  const activeFileId = documentKey;
  useEffect(() => { setDrawer(null); }, [activeFileId, setDrawer]);
  React.useLayoutEffect(() => {
    setLinkDraft(null);
    setShowTableStudio(false);
    setShowFlowchartStudio(false);
    setTableSelection(null);
    setDiagramSelection(null);
    setSlashMenu(null);
  }, [activeFileId]);
  const { activeVersions, snapshotVersionForFile, removeVersions } = useVersionHistory(
    openFiles, currentActiveFile, content, initialSession?.versionHistory, setLinkNotice
  );

  const noteIndex = useMemo(() => indexNotes(openFiles, mountedFolders), [openFiles, mountedFolders]);
  const backlinks = useMemo<BacklinkItem[]>(() => {
    if (!panels.right || !currentActiveFile) return [];
    return findBacklinksForFile(currentActiveFile, openFiles, noteIndex);
  }, [currentActiveFile, openFiles, panels.right, noteIndex]);

  const ensureDefaultProject = useCallback((nextProjects: ProjectFolder[]) => {
    if (nextProjects.length > 0) return nextProjects;
    return [{ id: createClientId('project'), name: '未分组', fileIds: [], expanded: true }];
  }, []);

  // Load persisted app preferences on startup
  useEffect(() => {
    if (!window.electronAPI?.loadPreferences) return;
    let cancelled = false;
    void window.electronAPI.loadPreferences().then((loaded) => {
      if (cancelled || !loaded) return;
      const merged = { ...DEFAULT_PREFERENCES, ...loaded };
      setPreferences(merged);
      setPipZoom(merged.defaultPipZoom);
    }).catch(() => undefined).finally(() => {
      if (!cancelled) setPrefsReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSavePreferences = useCallback(
    async (next: AppPreferences) => {
      setPreferences(next);
      if (!pipMode) setPipZoom(next.defaultPipZoom);
      await window.electronAPI?.savePreferences?.(next);
    },
    [pipMode]
  );

  const handlePatchPreferences = useCallback(
    async (patch: Partial<AppPreferences>) => {
      let merged: AppPreferences | null = null;
      setPreferences((prev) => {
        merged = { ...prev, ...patch };
        return merged;
      });
      await window.electronAPI?.savePreferences?.(patch);
    },
    []
  );

  useEffect(() => {
    if (!window.electronAPI?.listCustomTemplates) return;
    let cancelled = false;
    void window.electronAPI.listCustomTemplates().then((list) => {
      if (!cancelled && Array.isArray(list)) setCustomTemplates(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const lastSyncedRef = useRef(new Map<string, { content: string; path: string }>());
  // Detached window bootstrap
  useEffect(() => {
    if (!isDetached || !windowKey || !window.electronAPI?.getDetachedPayload) return;
    let cancelled = false;

    void window.electronAPI.getDetachedPayload(windowKey).then((payload) => {
      if (cancelled || !payload?.file) return;
      const file = payload.file;
      lastSyncedRef.current.set(file.id, { content: file.content, path: file.path });
      if (file.path && file.diskBaseline !== null) lastDiskSavedContentRef.current[file.path] = file.diskBaseline ?? file.content;
      setHydrated(true);
      setOpenFiles([file]);
      setActiveFileIndex(0);
      setContent(file.content);
      setCurrentFilePath(file.path || null);
      setTheme(payload.theme ?? 'light');
      setFontSize(payload.fontSize ?? 14);
      setViewMode(payload.viewMode ?? 'split');
      setShowTOC(payload.showTOC ?? true);
      setShowSidebar(false);
      document.title = `${file.name} - MD Editor`;
    });

    return () => {
      cancelled = true;
    };
  }, [isDetached, windowKey]);

  // Main window: hydrate from Electron file store
  useEffect(() => {
    if (isDetached || typeof window === 'undefined' || !window.electronAPI?.loadAppState) {
      hydratedFromDiskRef.current = true;
      return;
    }

    let cancelled = false;
    void window.electronAPI
      .loadAppState()
      .then((diskSession) => {
        if (cancelled) return;
        if (diskSession?.sessionWarning) setLinkNotice(diskSession.sessionWarning);
        if (initialSession?.savedAt && initialSession.savedAt > (diskSession?.savedAt ?? 0)) {
          // A failed disk write can leave a newer local snapshot. Keep any
          // recovered detached drafts the main process merged while opening.
          const recovered = (diskSession?.openFiles ?? []).filter(f => f.recoveryId &&
            !initialSession.openFiles.some(local => local.recoveryId === f.recoveryId));
          diskSession = { ...initialSession, openFiles: [...initialSession.openFiles, ...recovered] };
          setLinkNotice('已恢复上次未写入会话文件的草稿');
        }
        if (diskSession) {
          const conflicts: typeof diskConflicts = {};
          const files = normalizeStoredFiles(diskSession).map(({ diskBaseline, conflict, ...file }) => {
            if (file.path) {
              if (diskBaseline === null) delete lastDiskSavedContentRef.current[file.path];
              else lastDiskSavedContentRef.current[file.path] = diskBaseline ?? file.content;
              if (typeof conflict === 'string') conflicts[file.path] = { diskContent: conflict };
            }
            return file;
          });
          setDiskConflicts(conflicts);
          setClosedTabs(diskSession.closedTabs ?? []);
          setShowSidebar(diskSession.showSidebar ?? true);
          const idx =
            typeof diskSession.activeFileIndex === 'number' &&
            diskSession.activeFileIndex >= 0 &&
            diskSession.activeFileIndex < files.length
              ? diskSession.activeFileIndex
              : files.length > 0
                ? 0
                : -1;

          setOpenFiles(files);
          setActiveFileIndex(idx);
          const activeContent = files[idx]?.content ?? diskSession.content ?? defaultContent;
          setContent(activeContent);
          setCurrentFilePath(files[idx]?.path || null);
          setViewMode(diskSession.viewMode ?? 'split');
          setTheme(diskSession.theme ?? 'light');
          setFontSize(diskSession.fontSize ?? 14);
          setShowTOC(diskSession.showTOC ?? true);
          if (Array.isArray(diskSession.pinnedFileIds)) {
            setPinnedFileIds(diskSession.pinnedFileIds);
          }
          if (diskSession.projects?.length) {
            setProjects(diskSession.projects);
            setSelectedProjectId(diskSession.selectedProjectId ||
              diskSession.projects.find(project => project.fileIds.includes(files[idx]?.id))?.id ||
              diskSession.projects[0].id);
          }
          if (Array.isArray(diskSession.mountedFolders) && diskSession.mountedFolders.length > 0) {
            setMountedFolders(diskSession.mountedFolders);
            // Refresh mounted folder files in background
            diskSession.mountedFolders.forEach((folder) => {
              void window.electronAPI?.watchFolder?.(folder.path);
              void window.electronAPI?.scanFolderMarkdown?.(folder.path).then((res) => {
                if (!res?.success || cancelled) return;
                setMountedFolders((curr) =>
                  curr.map((item) => (item.path === folder.path ? { ...item, files: res.files } : item))
                );
              });
            });
          }
          setOpenedFileHistory(diskSession.openedFileHistory ?? []);
          setTrashItems(
            (diskSession.trashItems ?? []).filter((item) => new Date(item.deletedAt).getTime() > getTrashCutoffTime())
          );
          if (typeof diskSession.splitPaneRatio === 'number') {
            setSplitPaneRatio(diskSession.splitPaneRatio);
          }
          if (typeof diskSession.sidebarWidth === 'number') {
            setSidebarWidth(Math.min(420, Math.max(180, diskSession.sidebarWidth)));
          }
        }
        hydratedFromDiskRef.current = true;
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) {
          hydratedFromDiskRef.current = true;
          setHydrated(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [initialSession, isDetached]);

  useEffect(() => {
    if (openFiles.length || activeFileIndex !== -1 || !content) return;
    const file = createEditorFile(content, null);
    setOpenFiles([file]);
    setActiveFileIndex(0);
  }, [activeFileIndex, content, openFiles.length]);

  const buildFilesWithCurrentSnapshot = useCallback((): EditorFile[] => {
    const files = [...openFiles];

    if (activeFileIndex >= 0 && activeFileIndex < files.length) {
      files[activeFileIndex] = {
        ...files[activeFileIndex],
        path: currentFilePath ?? files[activeFileIndex].path,
        name: currentFilePath ? getFileName(currentFilePath) : files[activeFileIndex].name,
        content: previewHandleRef.current?.pendingMarkdown() ?? content,
      };
      return files;
    }

    if (files.length > 0 || !content) return files;
    return [{ id: 'draft-root', path: currentFilePath ?? '', content, name: getFileName(currentFilePath) }];
  }, [openFiles, activeFileIndex, currentFilePath, content]);

  // Files can change while a native dialog or disk operation is in progress.
  const live = useRef({ buildFilesWithCurrentSnapshot, activeFileId, content, currentFilePath, diskConflicts });
  live.current = { buildFilesWithCurrentSnapshot, activeFileId, content, currentFilePath, diskConflicts };

  // Use the last shared text as an optimistic baseline. Divergent edits are kept
  // as a separate draft instead of replacing text in the originating window.
  useEffect(() => {
    if (isDetached) return;
    const receive = (update: DetachedUpdate, activate: boolean) => {
      const { fileId, path, name, content, previousContent, sourceWindow, diskBaseline } = update;
      const files = live.current.buildFilesWithCurrentSnapshot();
      const recoveryId = sourceWindow + '-' + fileId;
      let idx = files.findIndex(f => f.id === recoveryId);
      if (idx < 0) idx = files.findIndex(f => f.id === fileId || (path && f.path === path));
      const existing = files[idx];
      const divergent = existing && existing.content !== content && existing.content !== previousContent;
      if (divergent) idx = -1;
      const asDraft = divergent || existing?.id === recoveryId;
      const next: EditorFile = {
        id: asDraft ? (divergent && existing.id === recoveryId ? createClientId('draft') : recoveryId) : existing?.id || fileId,
        name: asDraft ? name + '（独立窗口）' : name,
        path: asDraft ? '' : path,
        recoveryId, content,
      };
      if (next.path && typeof diskBaseline === 'string' && (!existing || existing.path !== next.path)) {
        lastDiskSavedContentRef.current[next.path] = diskBaseline;
      }
      if (idx < 0) idx = files.length;
      files[idx] = next;
      setOpenFiles(files);
      if (activate || live.current.activeFileId === next.id) {
        setActiveFileIndex(idx);
        setContent(content);
        setCurrentFilePath(next.path || null);
      }
    };
    window.electronAPI?.onDetachedFileSynced?.(data => receive(data, false));
    window.electronAPI?.onDetachedFileReattached?.(data => receive(data, true));
    return () => {
      window.electronAPI?.removeAllListeners('detached-file-synced');
      window.electronAPI?.removeAllListeners('detached-file-reattached');
    };
  }, [isDetached]);

  const syncDetached = useCallback((activate = false) => {
    for (const file of live.current.buildFilesWithCurrentSnapshot()) {
      const previous = lastSyncedRef.current.get(file.id);
      const attach = activate && live.current.activeFileId === file.id;
      if (!attach && previous?.content === file.content && previous.path === file.path) continue;
      const update = {
        fileId: file.id, path: file.path, name: file.name, content: file.content,
        previousContent: previous?.content, diskBaseline: lastDiskSavedContentRef.current[file.path] ?? null,
      };
      lastSyncedRef.current.set(file.id, { content: file.content, path: file.path });
      if (attach) void window.electronAPI?.reattachWindowToMain?.(update);
      else void window.electronAPI?.syncDetachedFile?.(update);
    }
  }, []);

  useEffect(() => {
    if (!isDetached || !hydrated) return;
    const timer = window.setTimeout(() => syncDetached(), 300);
    return () => window.clearTimeout(timer);
  }, [content, currentFilePath, activeFileId, isDetached, hydrated, syncDetached]);

  const upsertOpenedFileRecord = useCallback((file: EditorFile, openedAt = new Date().toISOString()) => {
    setOpenedFileHistory((current) => {
      // Do not duplicate full content for files that already live on disk
      const nextRecord: OpenedFileRecord = file.path
        ? { fileId: file.id, name: file.name, path: file.path, lastOpenedAt: openedAt }
        : { fileId: file.id, name: file.name, path: '', lastOpenedAt: openedAt, lastContent: file.content };
      return [nextRecord, ...current.filter((item) => item.fileId !== file.id)].slice(0, 100);
    });
  }, []);

  const attachFileToProject = useCallback(
    (fileId: string, projectId?: string) => {
      setProjects((current) => {
        const ensured = ensureDefaultProject(current);
        const targetId = projectId || selectedProjectId || ensured[0].id;
        return ensured.map((project) => ({
          ...project,
          fileIds:
            project.id === targetId
              ? project.fileIds.includes(fileId)
                ? project.fileIds
                : [...project.fileIds, fileId]
              : project.fileIds.filter((id) => id !== fileId),
        }));
      });
    },
    [ensureDefaultProject, selectedProjectId]
  );

  const buildCurrentSession = useCallback((): StoredSession => {
    const filesSnapshot = buildFilesWithCurrentSnapshot();
    const normalizedActiveIndex = activeFileIndex >= 0 ? activeFileIndex : filesSnapshot.length > 0 ? 0 : -1;
    return {
      content,
      currentFilePath,
      openFiles: filesSnapshot,
      activeFileIndex: normalizedActiveIndex,
      pinnedFileIds,
      closedTabs,
      showSidebar: pipRestoreRef.current?.showSidebar ?? showSidebar,
      sidebarWidth,
      viewMode: pipRestoreRef.current?.viewMode ?? viewMode,
      theme,
      fontSize,
      showTOC: pipRestoreRef.current?.showTOC ?? showTOC,
      projects: ensureDefaultProject(projects),
      selectedProjectId,
      mountedFolders,
      openedFileHistory,
      trashItems,
      splitPaneRatio,
    };
  }, [
    activeFileIndex,
    buildFilesWithCurrentSnapshot,
    closedTabs,
    showSidebar,
    content,
    currentFilePath,
    ensureDefaultProject,
    fontSize,
    mountedFolders,
    openedFileHistory,
    pinnedFileIds,
    projects,
    selectedProjectId,
    showTOC,
    sidebarWidth,
    splitPaneRatio,
    theme,
    trashItems,
    viewMode,
  ]);

  useEffect(() => {
    if (!trashSelectAllRef.current) return;
    trashSelectAllRef.current.indeterminate =
      selectedTrashIds.length > 0 && selectedTrashIds.length < trashItems.length;
  }, [selectedTrashIds, trashItems.length]);

  useEffect(() => {
    if (isDetached) return;
    setProjects((current) => {
      const ensured = ensureDefaultProject(current);
      const targetProjectId =
        selectedProjectId && ensured.some((project) => project.id === selectedProjectId)
          ? selectedProjectId
          : ensured[0]?.id;

      if (!targetProjectId) return ensured;

      const assignedFileIds = new Set(ensured.flatMap((project) => project.fileIds));
      const missingFileIds = openFiles
        .map((file) => file.id)
        .filter((fileId) => fileId && !assignedFileIds.has(fileId));

      if (missingFileIds.length === 0) return ensured;

      return ensured.map((project) =>
        project.id === targetProjectId
          ? { ...project, fileIds: [...project.fileIds, ...missingFileIds] }
          : project
      );
    });
  }, [ensureDefaultProject, isDetached, openFiles, selectedProjectId]);

  useEffect(() => {
    if (projects.length === 0) return;
    if (selectedProjectId && projects.some((project) => project.id === selectedProjectId)) return;
    setSelectedProjectId(projects[0]?.id ?? '');
  }, [projects, selectedProjectId]);

  const applySavedMetadata = useCallback((snapshot: EditorFile, path: string, finalContent: string) => {
    const { activeFileId: active, content: now } = live.current;
    if (finalContent !== snapshot.content) {
      const current = live.current.buildFilesWithCurrentSnapshot().find(f => f.id === snapshot.id);
      if (current && current.content !== snapshot.content && current.content !== finalContent) {
        reportConflict(path, finalContent);
      }
    }
    const update = (file: EditorFile): EditorFile => {
      if (file.id !== snapshot.id || file.path !== snapshot.path) return file;
      const latest = file.id === active ? now : file.content;
      return {
        id: file.id, path, name: getFileName(path),
        content: latest === snapshot.content ? finalContent : latest,
      };
    };
    if (active === snapshot.id && (live.current.currentFilePath || '') === snapshot.path) {
      setCurrentFilePath(path);
      if (now === snapshot.content && finalContent !== now) setContent(finalContent);
    }
    setOpenFiles((files) => files.map(update));
    setClosedTabs((files) => files.map(update));
    setOpenedFileHistory((items) => items.map((item) =>
      item.fileId === snapshot.id ? { ...item, path, name: getFileName(path), lastContent: undefined } : item
    ));
  }, [reportConflict]);

  const persistSlimSession = useCallback((flush = false) =>
    persistStoredSession(buildCurrentSession(), lastDiskSavedContentRef.current, flush), [buildCurrentSession]);

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    if (!currentFilePath && content) setAutosaveState('saving');
    const timer = window.setTimeout(async () => {
      if (!hydratedFromDiskRef.current) return;
      const persisted = await persistSlimSession();
      if (cancelled) return;
      if (!persisted) {
        setAutosaveState('error');
        setLastAutosaveLabel('无法保存本地会话，请另存文件');
      } else if (!currentFilePath && content) {
        setAutosaveState('saved');
        setLastAutosaveLabel('草稿已保存在本地');
      }
    }, 400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [content, currentFilePath, hydrated, isDetached, persistSlimSession]);

  useEffect(() => {
    if (!hydrated) return;
    const handleBeforeUnload = () => {
      if (isDetached) syncDetached();
      if (hydratedFromDiskRef.current) void persistSlimSession(true);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hydrated, isDetached, persistSlimSession, syncDetached]);

  const inFlightSaves = useRef(new Map<string, {
    file: EditorFile;
    prompt: boolean;
    done: Promise<boolean>;
  }>());
  const saveOne = useCallback(async (file: EditorFile, mode: 'auto' | 'manual' | 'as' | 'all') => {
    const pending = inFlightSaves.current;
    // Coalesce identical requests. A second save queued behind a native sheet
    // must use its confirmed destination and the latest text in the same tab.
    for (;;) {
      const now = live.current.buildFilesWithCurrentSnapshot().find(f => f.id === file.id);
      if (!now || (mode === 'all' && !now.path)) return false;
      if (mode === 'auto' && (now.path !== file.path || now.content !== file.content)) return false;
      file = now;
      const prior = pending.get(file.id);
      if (!prior) break;
      const unchanged = prior.file.path === file.path && prior.file.content === file.content;
      if (prior.prompt && mode === 'as') {
        if (unchanged) return prior.done;
        mode = 'manual';
      }
      if (unchanged && mode !== 'as' && !(mode === 'auto' && prior.prompt)) return prior.done;
      if (!await prior.done) return false;
    }

    const save = async () => {
      const path = mode === 'as' ? '' : file.path;
      const baseline = lastDiskSavedContentRef.current[path];
      if (path && live.current.diskConflicts[path]) return false;
      if (path && baseline === file.content && mode !== 'manual') return true;
      try {
        const defaultName = (file.name || 'untitled').replace(/\.[^/.]+$/, '') + '.md';
        const result = path
          ? await window.electronAPI.saveFile(file.content, path, defaultName, baseline ?? null)
          : await window.electronAPI.saveFile(file.content, undefined, defaultName,
              file.path ? lastDiskSavedContentRef.current[file.path] ?? null : undefined,
              { sourcePath: file.path, otherPaths: live.current.buildFilesWithCurrentSnapshot()
                .filter(f => f.id !== file.id && f.path).map(f => f.path) });
        if (result.canceled) return false;
        if (typeof result.conflict === 'string') {
          if (!path && result.filePath !== file.path) throw new Error('目标文件已变化，请重新选择保存位置');
          reportConflict(file.path, result.conflict, result.mtimeMs);
          return false;
        }
        if (!result.success || !result.filePath) throw new Error(result.error || '写入文件失败');
        const savedPath = result.filePath;
        const savedContent = result.updatedContent ?? file.content;
        lastDiskSavedContentRef.current[savedPath] = savedContent;
        if (typeof result.mtimeMs === 'number') lastDiskMtimeRef.current[savedPath] = result.mtimeMs;
        if (savedPath !== file.path || savedContent !== file.content) {
          flushSync(() => applySavedMetadata(file, savedPath, savedContent));
        }
        const label = mode === 'auto' ? '自动保存' : mode === 'as' ? '另存为' : '手动保存';
        snapshotVersionForFile({ ...file, path: savedPath, content: savedContent }, label, mode !== 'auto');
        if (live.current.activeFileId === file.id && live.current.content === file.content) {
          setAutosaveState('saved');
          setLastAutosaveLabel(result.migratedImages ? '已保存并迁移 ' + result.migratedImages + ' 张图片' :
            (mode === 'auto' ? '已自动保存 ' : '已保存 ') + new Date().toLocaleTimeString());
        }
        setGitRefreshTick((n) => n + 1);
        return true;
      } catch (error) {
        setAutosaveState('error');
        setLastAutosaveLabel(file.name + ' 保存失败，' + (error instanceof Error ? error.message : '请另存为'));
        return false;
      }
    };
    const request = save();
    pending.set(file.id, { file, prompt: mode === 'as' || !file.path, done: request });
    try {
      return await request;
    } finally {
      pending.delete(file.id);
    }
  }, [applySavedMetadata, reportConflict, snapshotVersionForFile]);

  useEffect(() => {
    if (!hydrated || !prefsReady || !window.electronAPI?.saveFile) return;
    if (currentFilePath && !preferences.autosaveEnabled) {
      setAutosaveState('idle');
      return;
    }
    const dirty = buildFilesWithCurrentSnapshot().filter((file) =>
      file.path && !diskConflicts[file.path] && lastDiskSavedContentRef.current[file.path] !== file.content
    );
    if (!currentFilePath) {
      if (!content) setAutosaveState('idle');
    } else if (diskConflicts[currentFilePath]) {
      setAutosaveState('error');
      setLastAutosaveLabel('磁盘版本有更改，已暂停写入');
    } else if (dirty.some((file) => file.path === currentFilePath)) {
      setAutosaveState('saving');
    } else {
      setAutosaveState('saved');
      setLastAutosaveLabel('已保存');
    }
    if (!preferences.autosaveEnabled || !dirty.length) return;
    const timer = window.setTimeout(() => {
      for (const file of dirty) void saveOne(file, 'auto');
    }, preferences.autosaveDelayMs);
    return () => window.clearTimeout(timer);
  }, [buildFilesWithCurrentSnapshot, content, currentFilePath, diskConflicts, hydrated, preferences.autosaveDelayMs,
    preferences.autosaveEnabled, prefsReady, saveOne]);

  // Detect external file edits when window regains focus (e.g. modified in VS Code or git pull)
  const checkExternalFileChanges = useCallback(async () => {
    if (!currentFilePath || !window.electronAPI?.readFile) return;
    const res = await window.electronAPI.readFile(currentFilePath);
    if (!res?.success || typeof res.content !== 'string') return;

    const lastKnownDisk = lastDiskSavedContentRef.current[currentFilePath];
    if (currentFilePath !== live.current.currentFilePath || inFlightSaves.current.has(live.current.activeFileId)) return;
    if (res.content !== lastKnownDisk && res.content !== live.current.content) {
      reportConflict(currentFilePath, res.content, res.mtimeMs);
    } else {
      lastDiskSavedContentRef.current[currentFilePath] = res.content;
      clearConflict(currentFilePath);
      if (typeof res.mtimeMs === 'number') lastDiskMtimeRef.current[currentFilePath] = res.mtimeMs;
    }
  }, [clearConflict, currentFilePath, reportConflict]);

  useEffect(() => {
    const onFocus = () => {
      void checkExternalFileChanges();
    };
    window.addEventListener('focus', onFocus);
    window.electronAPI?.onWindowFocused?.(onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.electronAPI?.removeAllListeners('window-focused');
    };
  }, [checkExternalFileChanges]);

  const reloadExternalChange = useCallback(() => {
    if (!externalChangeNotice) return;
    const { filePath, diskContent, mtimeMs } = externalChangeNotice;
    lastDiskSavedContentRef.current[filePath] = diskContent;
    if (typeof mtimeMs === 'number') lastDiskMtimeRef.current[filePath] = mtimeMs;
    setOpenFiles((current) =>
      current.map((f) => (f.path === filePath ? { ...f, content: diskContent } : f))
    );
    if (currentFilePath === filePath) {
      setContent(diskContent);
    }
    clearConflict(filePath);
    setAutosaveState('saved');
    setLastAutosaveLabel(`已重新加载磁盘版本 ${new Date().toLocaleTimeString()}`);
  }, [clearConflict, currentFilePath, externalChangeNotice]);

  const keepLocalAfterExternalChange = useCallback(() => {
    if (!externalChangeNotice) return;
    const { filePath, diskContent, mtimeMs } = externalChangeNotice;
    // Update baseline to diskContent so local edits remain dirty and will overwrite on next save
    lastDiskSavedContentRef.current[filePath] = diskContent;
    if (typeof mtimeMs === 'number') lastDiskMtimeRef.current[filePath] = mtimeMs;
    clearConflict(filePath);
  }, [clearConflict, externalChangeNotice]);

  // Mounted local folder operations
  const upsertMountedFolder = useCallback((folder: { path: string; name: string; files: MountedFolderFile[] }) => {
    setMountedFolders((current) => {
      const existing = current.find((item) => item.path === folder.path);
      if (existing) {
        return current.map((item) =>
          item.path === folder.path ? { ...item, name: folder.name, files: folder.files, expanded: true } : item
        );
      }
      return [{ path: folder.path, name: folder.name, files: folder.files, expanded: true }, ...current];
    });
  }, []);

  const handleOpenFolder = useCallback(async () => {
    if (!window.electronAPI?.openFolderDialog) return;
    const result = await window.electronAPI.openFolderDialog();
    if (result?.success && result.path && result.name) {
      upsertMountedFolder({ path: result.path, name: result.name, files: result.files ?? [] });
      setShowSidebar(true);
      if (!dockLeft) setDrawer('sidebar');
      void window.electronAPI.watchFolder?.(result.path);
    }
  }, [dockLeft, setDrawer, upsertMountedFolder]);

  const handleToggleMountedFolder = useCallback((folderPath: string) => {
    setMountedFolders((current) =>
      current.map((item) => (item.path === folderPath ? { ...item, expanded: !item.expanded } : item))
    );
  }, []);

  const handleRefreshMountedFolder = useCallback(async (folderPath: string) => {
    if (!window.electronAPI?.scanFolderMarkdown) return;
    const result = await window.electronAPI.scanFolderMarkdown(folderPath);
    if (result?.success) {
      setMountedFolders((current) =>
        current.map((item) => (item.path === folderPath ? { ...item, files: result.files } : item))
      );
    }
  }, []);

  const handleRemoveMountedFolder = useCallback((folderPath: string) => {
    setMountedFolders((current) => current.filter((item) => item.path !== folderPath));
    void window.electronAPI?.unwatchFolder?.(folderPath);
  }, []);

  const openBatch = useCallback((entries: Array<{ content: string; filePath: string; name?: string; mtimeMs?: number }>) => {
    if (!entries.length) return;
    const files = live.current.buildFilesWithCurrentSnapshot();
    let index = -1;
    for (const { content: disk, filePath, name, mtimeMs } of entries) {
      index = filePath ? files.findIndex((file) => file.path === filePath) : -1;
      const previous = lastDiskSavedContentRef.current[filePath];
      if (index >= 0 && files[index].content !== previous && files[index].content !== disk) {
        if (disk !== previous) reportConflict(filePath, disk, mtimeMs);
      } else {
        if (filePath) {
          lastDiskSavedContentRef.current[filePath] = disk;
          if (typeof mtimeMs === 'number') lastDiskMtimeRef.current[filePath] = mtimeMs;
          clearConflict(filePath);
        }
        if (index < 0) {
          const file = createEditorFile(disk, filePath || null, name);
          index = files.push(file) - 1;
          attachFileToProject(file.id);
        } else {
          files[index] = { ...files[index], content: disk };
        }
      }
      upsertOpenedFileRecord(files[index]);
    }
    // Finder can deliver several opens in a single event loop turn.
    flushSync(() => {
      setOpenFiles(files);
      setActiveFileIndex(index);
      setContent(files[index].content);
      setCurrentFilePath(files[index].path || null);
    });
    return files[index];
  }, [attachFileToProject, clearConflict, reportConflict, upsertOpenedFileRecord]);

  const openDiskFilePath = useCallback(async (filePath: string) => {
    const res = await window.electronAPI?.readFile?.(filePath);
    if (!res?.success || typeof res.content !== 'string') {
      setAutosaveState('error');
      setLastAutosaveLabel('无法读取 ' + getFileName(filePath));
      return;
    }
    const file = openBatch([{ filePath, content: res.content, mtimeMs: res.mtimeMs }]);
    void window.electronAPI?.addRecentDocument?.(filePath);
    return file;
  }, [openBatch]);

  const handleOpenMountedFile = useCallback(
    (file: MountedFolderFile) => {
      void openDiskFilePath(file.path);
    },
    [openDiskFilePath]
  );

  useEffect(() => {
    const handleWindowClick = () => setContextMenu(null);
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', handleWindowClick);
    window.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('click', handleWindowClick);
      window.removeEventListener('keydown', handleEscape);
    };
  }, []);

  useEffect(() => {
    if (!trashItems.length) return;
    const cleanupExpiredTrash = () => {
      const cutoff = getTrashCutoffTime();
      const expired = trashItems.filter(item => new Date(item.deletedAt).getTime() <= cutoff);
      if (expired.length) {
        const ids = new Set(expired.map(item => item.id));
        const files = new Set(expired.map(item => item.file.id));
        setTrashItems(current => current.filter(item => !ids.has(item.id)));
        setSelectedTrashIds(current => current.filter(id => !ids.has(id)));
        setOpenedFileHistory(current => current.filter(item => !files.has(item.fileId)));
        removeVersions([...files]);
      }
      setTrashTick(Date.now());
    };
    cleanupExpiredTrash();
    const timer = window.setInterval(cleanupExpiredTrash, 60 * 1000);
    return () => window.clearInterval(timer);
  }, [trashItems, removeVersions]);

  // Hot-path editing handler: avoids O(N) table scanning on every keystroke
  const handleEditorChange = useCallback((newContent: string, cursorPos: number) => {
    queuePreview(newContent);
    setContent(newContent);
    setSlashMenu(getSlashMenuState(newContent, cursorPos));
    setSelectedSlashIndex(0);
  }, [queuePreview]);

  const createProject = useCallback(() => {
    setDialogState({
      kind: 'input',
      title: '新建项目',
      message: '将在默认文档库中创建项目文件夹',
      confirmText: '创建',
      value: `项目 ${projects.length + 1}`,
      placeholder: '项目名称',
      onConfirm: (name) => {
        const trimmed = name.trim();
        if (!trimmed) return false;
        if (typeof window === 'undefined' || !window.electronAPI) return false;

        void window.electronAPI.createProjectDirectory(trimmed).then((result) => {
          if (!result.success || !result.directoryPath || !result.projectName) return setLinkNotice(result.error || '项目创建失败');
          const nextProject: ProjectFolder = {
            id: createClientId('project'),
            name: result.projectName,
            directoryPath: result.directoryPath,
            fileIds: [],
            expanded: true,
          };
          setProjects((current) => [...ensureDefaultProject(current), nextProject]);
          setSelectedProjectId(nextProject.id);
        });
      },
    });
  }, [ensureDefaultProject, projects.length]);

  useEffect(() => {
    setDialogInputValue(dialogState?.kind === 'input' ? dialogState.value : '');
  }, [dialogState]);

  const submitDialog = useCallback(() => {
    if (!dialogState) return;
    const shouldClose =
      dialogState.kind === 'input' ? dialogState.onConfirm(dialogInputValue) !== false : dialogState.onConfirm() !== false;
    if (shouldClose) setDialogState(null);
  }, [dialogInputValue, dialogState]);

  const remapWorkspace = useCallback(({ oldPath, newPath, folder, updatedContent }: {
    oldPath: string; newPath: string; folder: boolean; updatedContent?: string
  }) => {
    if (oldPath === newPath) return;
    const remap = mapWorkspacePath(oldPath, newPath);
    const before = lastDiskSavedContentRef.current[oldPath];
    const relocate = <T extends { name: string; path: string }>(item: T) => {
      const path = remap(item.path);
      if (path === item.path) return item;
      const moved = { ...item, path, name: getFileName(path) };
      return updatedContent !== undefined && 'content' in item && item.content === before
        ? { ...moved, content: updatedContent } : moved;
    };
    lastDiskSavedContentRef.current = remapPathKeys(lastDiskSavedContentRef.current, remap);
    lastDiskMtimeRef.current = remapPathKeys(lastDiskMtimeRef.current, remap);
    setDiskConflicts(current => remapPathKeys(current, remap));
    if (updatedContent !== undefined) {
      lastDiskSavedContentRef.current[newPath] = updatedContent;
      const file = live.current.buildFilesWithCurrentSnapshot().find(f => f.path === oldPath);
      if (file?.content === before && file?.id === live.current.activeFileId) setContent(updatedContent);
      else if (file && file.content !== before && file.content !== updatedContent) reportConflict(newPath, updatedContent);
    }
    setCurrentFilePath(current => current ? remap(current) : null);
    setOpenFiles(current => current.map(relocate));
    setClosedTabs(current => current.map(relocate));
    setOpenedFileHistory(current => current.map(relocate));
    setTrashItems(current => current.map(item => ({ ...item, file: relocate(item.file) })));
    if (folder) {
      setProjects(current => current.map(project => {
        if (!project.directoryPath) return project;
        const directoryPath = remap(project.directoryPath);
        return directoryPath === project.directoryPath ? project : { ...project, directoryPath, name: getFileName(directoryPath) };
      }));
      for (const mount of mountedFolders) {
        const path = remap(mount.path);
        if (path === mount.path) continue;
        void window.electronAPI?.unwatchFolder?.(mount.path);
        void window.electronAPI?.watchFolder?.(path);
      }
    }
    setMountedFolders(current => current.map(mount => {
      const next = relocate(mount);
      const base = next.path.replaceAll('\\', '/') + '/';
      const files = mount.files.map(relocate).filter(file => file.path.replaceAll('\\', '/').startsWith(base))
        .map(file => ({ ...file, relativePath: file.path.replaceAll('\\', '/').slice(base.length) }));
      return { ...next, files };
    }));
  }, [mountedFolders, reportConflict]);

  useEffect(() => window.electronAPI?.onWorkspacePathChanged?.(remapWorkspace), [remapWorkspace]);

  const renameProject = useCallback(
    (projectId: string) => {
      const target = projects.find((project) => project.id === projectId);
      setDialogState({
        kind: 'input',
        title: '重命名项目',
        message: '输入新的项目名称',
        confirmText: '保存',
        value: target?.name ?? '',
        placeholder: '项目名称',
        onConfirm: (nextName) => {
          const trimmed = nextName.trim();
          if (!trimmed) return false;

          if (trimmed === target?.name) return;
          if (target?.directoryPath && window.electronAPI) {
            const oldPath = target.directoryPath;
            void window.electronAPI.renameProjectDirectory(oldPath, trimmed).then((result) => {
              if (!result.success || !result.directoryPath) return setLinkNotice(result.error || '重命名项目失败');
              remapWorkspace({ oldPath, newPath: result.directoryPath, folder: true });
            });
            return;
          }

          setProjects((current) =>
            current.map((project) => (project.id === projectId ? { ...project, name: trimmed } : project))
          );
        },
      });
    },
    [projects, remapWorkspace]
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      const project = projects.find((item) => item.id === projectId);
      if (!project) return;

      setDialogState({
        kind: 'confirm',
        title: '删除项目',
        message: `删除项目“${project.name}”？项目下文件会移动到“未分组”。`,
        confirmText: '删除',
        tone: 'danger',
        onConfirm: () => {
          setProjects((current) => {
            const ensured = ensureDefaultProject(current);
            const remaining = ensured.filter(item => item.id !== projectId);
            const existing = remaining.find(item => item.name === '未分组' && !item.directoryPath);
            if (!existing) return [{
              id: createClientId('project'), name: '未分组', fileIds: project.fileIds, expanded: true,
            }, ...remaining];
            return remaining.map(item => item.id === existing.id
              ? { ...item, fileIds: Array.from(new Set([...item.fileIds, ...project.fileIds])) }
              : item);
          });
          setSelectedProjectId((current) => (current === projectId ? '' : current));
        },
      });
    },
    [ensureDefaultProject, projects]
  );

  const createFileInProject = useCallback(
    (projectId?: string) => {
      const ensured = ensureDefaultProject(projects);
      const focusDraft = () => requestAnimationFrame(() => {
        if (viewMode === 'preview') previewRef.current?.focus();
        else editorRef.current?.focus();
      });
      const targetProject =
        ensured.find((project) => project.id === (projectId || selectedProjectId)) ?? ensured[0];

      if (!targetProject?.directoryPath || typeof window === 'undefined' || !window.electronAPI) {
        const files = live.current.buildFilesWithCurrentSnapshot();
        const file = createEditorFile('', null, newDraftName(files));
        const nextFiles = [...files, file];
        setOpenFiles(nextFiles);
        setActiveFileIndex(nextFiles.length - 1);
        setContent('');
        setCurrentFilePath(null);
        attachFileToProject(file.id, projectId);
        upsertOpenedFileRecord(file);
        focusDraft();
        return;
      }

      void window.electronAPI
        .createFileInDirectory(targetProject.directoryPath, 'untitled.md', '')
        .then((result) => {
          if (!result.success || !result.filePath) return setLinkNotice(result.error || '新建文件失败');
          const file = createEditorFile('', result.filePath, getFileName(result.filePath));
          const nextFiles = [...live.current.buildFilesWithCurrentSnapshot(), file];
          lastDiskSavedContentRef.current[result.filePath] = '';
          setOpenFiles(nextFiles);
          setActiveFileIndex(nextFiles.length - 1);
          setContent('');
          setCurrentFilePath(result.filePath);
          attachFileToProject(file.id, targetProject.id);
          upsertOpenedFileRecord(file);
          focusDraft();
        });
    },
    [attachFileToProject, ensureDefaultProject, projects, selectedProjectId, upsertOpenedFileRecord, viewMode]
  );

  const toggleProjectExpanded = useCallback((projectId: string) => {
    setProjects((current) =>
      current.map((project) => (project.id === projectId ? { ...project, expanded: !project.expanded } : project))
    );
  }, []);

  const moveFileToProject = useCallback(
    (fileId: string, targetProjectId: string) => {
      const targetProject = ensureDefaultProject(projects).find((project) => project.id === targetProjectId);
      const targetFile = live.current.buildFilesWithCurrentSnapshot().find((file) => file.id === fileId);
      if (!targetProject || !targetFile || targetProject.fileIds.includes(fileId)) return;

      const finishMove = (nextPath?: string, nextContent?: string) => {
        setProjects((current) =>
          ensureDefaultProject(current).map((project) => ({
            ...project,
            fileIds:
              project.id === targetProjectId
                ? project.fileIds.includes(fileId)
                  ? project.fileIds
                  : [...project.fileIds, fileId]
                : project.fileIds.filter((id) => id !== fileId),
          }))
        );
        setSelectedProjectId(targetProjectId);

        if (nextPath) applySavedMetadata(targetFile, nextPath, nextContent ?? targetFile.content);
      };

      const directory = targetProject.directoryPath;
      if (!directory || typeof window === 'undefined' || !window.electronAPI) {
        finishMove();
        return;
      }

      void (async () => {
        if (targetFile.path && !await saveOne(targetFile, 'auto')) return;
        const result = await window.electronAPI.moveFileToDirectory(
          targetFile.path || null,
          directory,
          ensureMarkdownName(targetFile.name),
          targetFile.content
        );
        if (!result.success || !result.filePath) {
          setAutosaveState('error');
          setLastAutosaveLabel(result.error || '移动失败');
          return;
        }
        const finalContent = typeof result.updatedContent === 'string' ? result.updatedContent : targetFile.content;
        lastDiskSavedContentRef.current[result.filePath] = finalContent;
        finishMove(result.filePath, result.updatedContent);
      })();
    },
    [applySavedMetadata, ensureDefaultProject, projects, saveOne]
  );

  const moveFileToTrash = useCallback(
    (fileId: string) => {
      const index = openFiles.findIndex((file) => file.id === fileId);
      if (index < 0) return;

      const targetFile = live.current.buildFilesWithCurrentSnapshot()[index];
      const sourceProject = ensureDefaultProject(projects).find((project) => project.fileIds.includes(fileId));
      const originalProjectIndex = sourceProject ? sourceProject.fileIds.indexOf(fileId) : 0;
      const trashItem: TrashItem = {
        id: createClientId('trash'),
        file: targetFile.path && lastDiskSavedContentRef.current[targetFile.path] !== targetFile.content
          ? { ...targetFile, diskBaseline: lastDiskSavedContentRef.current[targetFile.path] ?? null }
          : targetFile,
        deletedAt: new Date().toISOString(),
        originalProjectId: sourceProject?.id ?? null,
        originalProjectName: sourceProject?.name ?? '未分组',
        originalProjectIndex: originalProjectIndex < 0 ? 0 : originalProjectIndex,
      };

      setPinnedFileIds((current) => current.filter((id) => id !== fileId));
      setTrashItems((current) => [trashItem, ...current.filter((item) => item.file.id !== fileId)]);
      setSelectedTrashIds(current => current.filter(id =>
        !trashItems.some(item => item.id === id && item.file.id === fileId)));
      setOpenedFileHistory(current => current.filter(item => item.fileId !== fileId));
      editorRef.current?.evictFileState(fileId);
      setOpenFiles((current) => current.filter((file) => file.id !== fileId));
      setProjects((current) =>
        ensureDefaultProject(current).map((project) => ({
          ...project,
          fileIds: project.fileIds.filter((id) => id !== fileId),
        }))
      );

      if (index === activeFileIndex) {
        const remaining = openFiles.filter((file) => file.id !== fileId);
        if (remaining.length === 0) {
          setActiveFileIndex(-1);
          setContent('');
          setCurrentFilePath(null);
        } else {
          const nextIndex = Math.max(0, index - 1);
          setActiveFileIndex(nextIndex);
          setContent(remaining[nextIndex].content);
          setCurrentFilePath(remaining[nextIndex].path || null);
        }
      } else if (index < activeFileIndex) {
        setActiveFileIndex((current) => current - 1);
      }
    },
    [activeFileIndex, ensureDefaultProject, openFiles, projects, trashItems]
  );

  const restoreTrash = useCallback((ids: string[]) => {
    const selected = new Set(ids);
    const items = trashItems.filter(item => selected.has(item.id));
    if (!items.length) return;
    const files = live.current.buildFilesWithCurrentSnapshot();
    const wasEmpty = !files.length;
    let groups = ensureDefaultProject(projects);
    // Restore in reverse deletion order because a removed sibling changes
    // the original index of each subsequent removal.
    for (const item of items) {
      let file = item.file;
      const existing = files.find(f => f.id === file.id || (f.path && f.path === file.path));
      if (existing) {
        if (existing.content === file.content) continue;
        file = createEditorFile(file.content, null, file.name + '（恢复的草稿）');
      }
      if (file.path) {
        if (file.diskBaseline === null) delete lastDiskSavedContentRef.current[file.path];
        else lastDiskSavedContentRef.current[file.path] = file.diskBaseline ?? file.content;
      }
      files.push(file);
      const target = groups.find(p => p.id === item.originalProjectId) ?? groups[0];
      groups = groups.map(group => group.id === target.id
        ? { ...group, fileIds: insertFileIdAt(group.fileIds, file.id, item.originalProjectIndex) }
        : { ...group, fileIds: group.fileIds.filter(id => id !== file.id) });
      upsertOpenedFileRecord(file);
    }
    setTrashItems(current => current.filter(entry => !selected.has(entry.id)));
    setSelectedTrashIds(current => current.filter(id => !selected.has(id)));
    setProjects(groups);
    setOpenFiles(files);
    if (wasEmpty && files[0]) {
      setActiveFileIndex(0);
      setCurrentFilePath(files[0].path || null);
      setContent(files[0].content);
    }
  }, [ensureDefaultProject, projects, trashItems, upsertOpenedFileRecord]);

  const restoreTrashItem = useCallback((id: string) => restoreTrash([id]), [restoreTrash]);
  const restoreSelectedTrashItems = useCallback(() => restoreTrash(selectedTrashIds), [restoreTrash, selectedTrashIds]);

  const clearSelectedTrashItems = useCallback(() => {
    if (selectedTrashIds.length === 0) return;
    const selectedSet = new Set(selectedTrashIds);
    setDialogState({
      kind: 'confirm', tone: 'danger', title: '清空选中的回收站记录',
      message: '将永久移除选中的 ' + selectedSet.size + ' 条记录及其历史版本。磁盘上的原文件会保留。',
      confirmText: '确认清空',
      onConfirm: () => {
        const open = new Set(live.current.buildFilesWithCurrentSnapshot().map(file => file.id));
        const removed = trashItems.filter(item => selectedSet.has(item.id) && !open.has(item.file.id));
        setTrashItems(current => current.filter(item => !selectedSet.has(item.id)));
        setSelectedTrashIds([]);
        if (removed.length) {
          const ids = new Set(removed.map(item => item.file.id));
          setOpenedFileHistory(current => current.filter(item => !ids.has(item.fileId)));
          removeVersions([...ids]);
        }
      },
    });
  }, [removeVersions, selectedTrashIds, trashItems]);

  const toggleTrashSelection = useCallback((trashId: string, checked: boolean) => {
    setSelectedTrashIds((current) =>
      checked ? (current.includes(trashId) ? current : [...current, trashId]) : current.filter((id) => id !== trashId)
    );
  }, []);

  const toggleSelectAllTrash = useCallback(
    (checked: boolean) => {
      setSelectedTrashIds(checked ? trashItems.map((item) => item.id) : []);
    },
    [trashItems]
  );

  const renameFile = useCallback(
    (fileId: string) => {
      const target = openFiles.find((file) => file.id === fileId);
      setDialogState({
        kind: 'input',
        title: '重命名文件',
        message: '输入新的文件名称',
        confirmText: '保存',
        value: target?.name ?? '',
        placeholder: '文件名称',
        onConfirm: (nextName) => {
          const trimmed = nextName.trim();
          if (!trimmed) return false;
          if (/[\\/]/.test(trimmed) || trimmed === '.' || trimmed === '..') return false;
          const fileTarget = live.current.buildFilesWithCurrentSnapshot().find((file) => file.id === fileId);
          if (fileTarget?.path && typeof window !== 'undefined' && window.electronAPI) {
            const normalized = fileTarget.path.replaceAll('\\', '/');
            const extension = pathExtension(normalized) || '.md';
            const directory = normalized.slice(0, normalized.lastIndexOf('/'));
            const nextPath = `${directory}/${trimmed.endsWith(extension) ? trimmed : `${trimmed}${extension}`}`;

            if (nextPath === fileTarget.path) return;
            void (async () => {
              if (!await saveOne(fileTarget, 'auto')) return;
              const result = await window.electronAPI.renameFile(fileTarget.path, nextPath, fileTarget.content);
              if (!result.success || !result.filePath) {
                setAutosaveState('error');
                setLastAutosaveLabel(result.error || '重命名失败');
                return;
              }
              const finalContent = result.updatedContent ?? fileTarget.content;
              lastDiskSavedContentRef.current[result.filePath] = finalContent;
              applySavedMetadata(fileTarget, result.filePath, finalContent);
            })();
            return;
          }

          setOpenFiles((current) => current.map((file) => (file.id === fileId ? { ...file, name: trimmed } : file)));
        },
      });
    },
    [applySavedMetadata, openFiles, saveOne]
  );

  const applyVersionToFile = useCallback(
    (fileId: string, version: FileVersion) => {
      const files = live.current.buildFilesWithCurrentSnapshot();
      const index = files.findIndex(file => file.id === fileId);
      if (index < 0) return;
      const target = files[index];
      if (target.content !== version.content) {
        snapshotVersionForFile(target, '恢复前备份', true, true);
        files[index] = { ...target, content: version.content };
        setOpenFiles(files);
        setActiveFileIndex(index);
        setContent(version.content);
        setCurrentFilePath(target.path || null);
      }
      setShowVersionDialog(false);
    }, [snapshotVersionForFile]
  );

  const clearActiveFileVersions = useCallback(() => {
    if (!currentActiveFile) return;
    removeVersions([currentActiveFile.id]);
    setSelectedVersionId(null);
    setCompareSelection({ left: null, right: null });
    setCompareOnlyChanged(false);
  }, [currentActiveFile, removeVersions]);

  const undoHistory = useCallback(() => {
    editorRef.current?.undo();
  }, []);

  const redoHistory = useCallback(() => {
    editorRef.current?.redo();
  }, []);

  const createFileFromTemplate = useCallback(
    (template: DocumentTemplate) => {
      const text = template.buildContent();
      const file = createEditorFile(text, null, template.fileName);
      const nextFiles = [...buildFilesWithCurrentSnapshot(), file];
      setOpenFiles(nextFiles);
      setActiveFileIndex(nextFiles.length - 1);
      setContent(text);
      setCurrentFilePath(null);
      attachFileToProject(file.id);
      upsertOpenedFileRecord(file);
    },
    [attachFileToProject, buildFilesWithCurrentSnapshot, upsertOpenedFileRecord]
  );

  const createFileFromCustomTemplate = useCallback(
    (tpl: CustomTemplateRecord) => {
      const file = createEditorFile(tpl.content, null, ensureMarkdownName(tpl.name));
      const nextFiles = [...buildFilesWithCurrentSnapshot(), file];
      setOpenFiles(nextFiles);
      setActiveFileIndex(nextFiles.length - 1);
      setContent(tpl.content);
      setCurrentFilePath(null);
      attachFileToProject(file.id);
      upsertOpenedFileRecord(file);
    },
    [attachFileToProject, buildFilesWithCurrentSnapshot, upsertOpenedFileRecord]
  );

  const handleSaveAsCustomTemplate = useCallback(() => {
    const defaultName = stripMarkdownExt(currentActiveFile?.name || '自定义模板');
    setDialogInputValue(defaultName);
    setDialogState({
      kind: 'input',
      title: '存为模板',
      confirmText: '保存模板',
      value: defaultName,
      placeholder: '输入模板名称',
      onConfirm: (val) => {
        const trimmed = val.trim();
        if (!trimmed) return false;
        void window.electronAPI
          ?.saveCustomTemplate?.({
            name: trimmed,
            description: '自定义模板',
            content,
          })
          .then((res) => {
            if (res?.success && res.template) {
              setCustomTemplates((prev) => [res.template!, ...prev]);
              setLastAutosaveLabel(`已保存模板：${res.template.name}`);
            }
          });
        return true;
      },
    });
  }, [content, currentActiveFile?.name]);

  const handleDeleteCustomTemplate = useCallback((id: string) => {
    void window.electronAPI?.deleteCustomTemplate?.({ id }).then((res) => {
      if (res?.success) {
        setCustomTemplates((prev) => prev.filter((item) => item.id !== id));
      }
    });
  }, []);

  const reopenClosedTab = useCallback(async () => {
    const [restored, ...rest] = closedTabs;
    if (!restored) return;
    let file = restored;
    if (restored.path && window.electronAPI?.readFile) {
      const result = await window.electronAPI.readFile(restored.path);
      const baseline = restored.diskBaseline ?? lastDiskSavedContentRef.current[restored.path];
      if (result?.success && typeof result.content === 'string') {
        if (typeof restored.content !== 'string' || restored.content === baseline || result.content === restored.content) {
          file = { ...restored, content: result.content };
          lastDiskSavedContentRef.current[restored.path] = result.content;
        } else if (result.content !== baseline) {
          reportConflict(restored.path, result.content, result.mtimeMs);
        } else {
          lastDiskSavedContentRef.current[restored.path] = baseline;
        }
      } else if (typeof restored.content !== 'string') {
        setAutosaveState('error');
        setLastAutosaveLabel('无法读取 ' + restored.name);
        return;
      }
    }
    const files = live.current.buildFilesWithCurrentSnapshot();
    let index = files.findIndex((f) => f.id === file.id || (file.path && f.path === file.path));
    if (index < 0) {
      index = files.push(file) - 1;
      attachFileToProject(file.id);
      upsertOpenedFileRecord(file);
    }
    setOpenFiles(files);
    setActiveFileIndex(index);
    setContent(files[index].content);
    setCurrentFilePath(files[index].path || null);
    setClosedTabs(rest);
  }, [attachFileToProject, closedTabs, reportConflict, upsertOpenedFileRecord]);

  const saveAllTabs = useCallback(async () => {
    if (!window.electronAPI?.saveFile) return;
    const filesSnapshot = buildFilesWithCurrentSnapshot();
    let savedCount = 0;
    let failed = 0;
    for (const file of filesSnapshot) {
      if (!file.path || lastDiskSavedContentRef.current[file.path] === file.content) continue;
      if (await saveOne(file, 'all')) savedCount += 1;
      else failed += 1;
    }
    setAutosaveState(failed ? 'error' : 'saved');
    setLastAutosaveLabel(failed ? failed + ' 个文件未保存，请检查磁盘或外部变更' :
      savedCount ? '已保存 ' + savedCount + ' 个文件' : '所有已关联文件均已是最新');
    void refreshKbMeta();
  }, [buildFilesWithCurrentSnapshot, refreshKbMeta, saveOne]);

  const openGitDiffForFile = useCallback(async (filePath: string, fileName?: string) => {
    if (!filePath || !window.electronAPI?.gitGetDiff) return;
    const res = await window.electronAPI.gitGetDiff({ filePath });
    setGitDiffState({
      fileName: fileName || getFileName(filePath),
      filePath,
      branch: res?.branch || '',
      diff: res?.diff || '',
      error: res?.success ? undefined : res?.error || '获取 Git Diff 失败',
    });
  }, []);

  const startSidebarResize = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = sidebarWidth;
      const onMouseMove = (moveEvent: MouseEvent) => {
        const next = Math.min(420, Math.max(180, startWidth + (moveEvent.clientX - startX)));
        setSidebarWidth(next);
      };
      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [sidebarWidth]
  );

  const togglePipMode = useCallback(async () => {
    const next = !pipMode;
    setShowMiniMoreMenu(false);
    if (typeof window !== 'undefined' && window.electronAPI?.setPipMode) {
      const result = await window.electronAPI.setPipMode(next);
      if (result.success) {
        setPipMode(Boolean(result.pipMode));
        if (typeof result.alwaysOnTop === 'boolean') setAlwaysOnTop(result.alwaysOnTop);
        if (typeof result.opacity === 'number') setPipOpacity(result.opacity);
        if (!result.pipMode) {
          setPipImmersive(false);
          setPipOpacity(1);
        }
      }
      return;
    }
    setPipMode(next);
    if (next) {
      setAlwaysOnTop(true);
    } else {
      setPipImmersive(false);
      setPipOpacity(1);
    }
  }, [pipMode]);

  const cyclePipOpacity = useCallback(async () => {
    const currentIndex = PIP_OPACITY_STEPS.findIndex((step) => Math.abs(step - pipOpacity) < 0.03);
    const nextOpacity = PIP_OPACITY_STEPS[(currentIndex + 1) % PIP_OPACITY_STEPS.length];
    setPipOpacity(nextOpacity);
    await window.electronAPI?.setWindowOpacity?.(nextOpacity);
  }, [pipOpacity]);

  const toggleAlwaysOnTop = useCallback(async () => {
    if (typeof window === 'undefined' || !window.electronAPI) return;
    const result = await window.electronAPI.setAlwaysOnTop(!alwaysOnTop);
    if (result.success) setAlwaysOnTop(Boolean(result.alwaysOnTop));
  }, [alwaysOnTop]);

  const reattachToMainWindow = useCallback(() => {
    if (isDetached) syncDetached(true);
  }, [isDetached, syncDetached]);

  // Tear off any file into its own independent OS window
  const detachFileToNewWindow = useCallback(
    async (file: EditorFile, screenX?: number, screenY?: number) => {
      if (!window.electronAPI?.openFileInNewWindow) return;
      const snapshot =
        currentActiveFile?.id === file.id
          ? { ...file, content, path: currentFilePath ?? file.path }
          : file;

      await window.electronAPI.openFileInNewWindow({
        file: snapshot.path ? { ...snapshot, diskBaseline: lastDiskSavedContentRef.current[snapshot.path] ?? null } : snapshot,
        theme,
        fontSize,
        viewMode,
        showTOC,
        screenX,
        screenY,
      });
    },
    [content, currentActiveFile?.id, currentFilePath, fontSize, showTOC, theme, viewMode]
  );

  const requestFind = useCallback((term?: string) => {
    if (viewMode === 'preview') {
      restorePreviewAfterFind.current = true;
      setViewMode('split');
    }
    const sel = editorRef.current?.getSelection();
    const selected = document.activeElement?.closest('.cm-editor') && sel && sel.from !== sel.to ? live.current.content.slice(sel.from, sel.to) : '';
    const query = term ?? selected;
    if (query && !query.includes('\n')) setFindText(query);
    setShowFindReplace(true);
    document.querySelector<HTMLInputElement>('.find-row input')?.select();
  }, [viewMode]);

  const closeFind = useCallback(() => {
    setShowFindReplace(false);
    if (restorePreviewAfterFind.current && viewMode === 'split') setViewMode('preview');
    else editorRef.current?.focus();
    restorePreviewAfterFind.current = false;
  }, [viewMode]);

  const toggleFocusMode = useCallback(() => {
    setFocusMode((current) => {
      const next = !current;
      setTypewriterMode(next);
      return next;
    });
  }, []);

  // Global shortcuts: Cmd+Shift+F / Cmd+K (Global Search), Cmd+, (Preferences), Cmd+Shift+Enter (Focus Mode), Cmd+Z
  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('[aria-modal="true"]')) return;
      if (event.key === 'Escape' && (showTableStudio || showFlowchartStudio)) {
        event.preventDefault();
        setShowTableStudio(false);
        setShowFlowchartStudio(false);
        return;
      }
      if (event.key === 'Escape' && showFindReplace) {
        event.preventDefault();
        closeFind();
        return;
      }
      if (event.key === 'Escape' && focusMode) {
        event.preventDefault();
        setFocusMode(false);
        setTypewriterMode(false);
        return;
      }

      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();

      if (key === 'f' && !event.shiftKey && !pipMode && !document.querySelector('[aria-modal="true"]')) {
        event.preventDefault();
        requestFind();
        return;
      }

      if (key === 'enter' && event.shiftKey) {
        event.preventDefault();
        toggleFocusMode();
        return;
      }

      if (event.altKey && (event.code === 'KeyK' || key === 'k') && !pipMode) {
        event.preventDefault();
        if (previewRef.current?.contains(document.activeElement) || viewMode === 'preview') {
          previewHandleRef.current?.applyFormat('link');
        } else editorRef.current?.applyLinkFormat();
        return;
      }
      if ((key === 'f' && event.shiftKey) || (key === 'k' && !event.shiftKey)) {
        event.preventDefault();
        setShowGlobalSearch((current) => !current);
        return;
      }

      if (event.altKey && (event.code === 'KeyP' || key === 'p')) {
        event.preventDefault();
        setShowSlideMode((current) => !current);
        return;
      }

      if (key === 'p') {
        event.preventDefault();
        setPaletteInitialQuery(event.shiftKey ? '>' : '');
        return;
      }

      if (key === ',') {
        event.preventDefault();
        setShowPreferences((current) => !current);
        return;
      }

      if (key === 't' && event.shiftKey) {
        event.preventDefault();
        reopenClosedTab();
        return;
      }

      if (key === '/') {
        event.preventDefault();
        setShowShortcuts((current) => !current);
        return;
      }

      if (key !== 'z') return;

      // Only defer when the key actually travelled through an editable control.
      const activeEl = event.target instanceof HTMLElement ? event.target : null;
      const isInsideEditor = Boolean(activeEl?.closest?.('.cm-editor'));
      const isOtherInput =
        activeEl &&
        (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable);
      if (isInsideEditor || isOtherInput) return;

      event.preventDefault();
      if (event.shiftKey) {
        redoHistory();
      } else {
        undoHistory();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [closeFind, focusMode, pipMode, redoHistory, reopenClosedTab, requestFind, showFindReplace, showFlowchartStudio, showTableStudio, toggleFocusMode, undoHistory, viewMode]);

  // Smooth horizontal wheel scroll for tab bars (converts vertical mouse wheel into horizontal scroll)
  const handleHorizontalWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
      el.scrollLeft += event.deltaY;
    }
  }, []);

  const scrollHorizontalStrip = useCallback((ref: React.RefObject<HTMLDivElement | null>, delta: number) => {
    const el = ref.current;
    if (!el) return;
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: delta, behavior: 'smooth' });
    } else {
      el.scrollLeft += delta;
    }
  }, []);

  // Keep the current file visible when the window narrows, including the first hydrated frame.
  useEffect(() => {
    const container = pipMode ? pipTabStripRef.current : fileTabsRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('.active');
    const reveal = () => activeEl?.scrollIntoView?.({ behavior: 'instant', inline: 'nearest', block: 'nearest' });
    // ResizeObserver already fires before the first paint. Calling scrollIntoView
    // synchronously here also forces layout of the entire newly rendered preview.
    if (typeof ResizeObserver === 'undefined') return reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    if (activeEl) observer.observe(activeEl);
    return () => observer.disconnect();
  }, [activeFileIndex, activeFileId, focusMode, hydrated, openFiles.length, pipMode]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.electronAPI) return;
    void window.electronAPI.getWindowState().then((state) => {
      setPipMode(Boolean(state.pipMode));
      setAlwaysOnTop(Boolean(state.alwaysOnTop));
    });
  }, []);

  // Picture-in-Picture mode layout transitions (default scaled preview + clean chrome)
  useEffect(() => {
    const wasPip = prevPipModeRef.current;
    if (pipMode && !wasPip) {
      pipRestoreRef.current = { viewMode, showSidebar, showFindReplace, showTOC };
      setViewMode('preview');
      setShowSidebar(false);
      setShowFindReplace(false);
      setShowTOC(false);
    }
    if (!pipMode && wasPip && pipRestoreRef.current) {
      const restore = pipRestoreRef.current;
      pipRestoreRef.current = null;
      setViewMode(restore.viewMode);
      setShowSidebar(restore.showSidebar);
      setShowFindReplace(restore.showFindReplace);
      setShowTOC(restore.showTOC);
    }
    prevPipModeRef.current = pipMode;
  }, [pipMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const insertAtSelection = useCallback((insertion: string) => {
    if (editorRef.current) {
      editorRef.current.insertAtSelection(insertion);
      return;
    }
    setContent((prev) => prev + insertion);
  }, []);

  const replaceRange = useCallback((start: number, end: number, insertion: string) => {
    if (editorRef.current) {
      editorRef.current.replaceRange(start, end, insertion);
      return;
    }
    setContent((prev) => prev.slice(0, start) + insertion + prev.slice(end));
  }, []);

  const filteredSlashCommands = slashMenu
    ? slashCommands.filter((command) => {
        const query = slashMenu.query.trim().toLowerCase();
        if (!query) return true;
        return (
          command.label.toLowerCase().includes(query) ||
          command.description.toLowerCase().includes(query) ||
          command.keywords.some((keyword) => keyword.toLowerCase().includes(query))
        );
      })
    : [];

  const applySlashCommand = useCallback(
    (command: SlashCommand) => {
      if (!slashMenu) return;
      replaceRange(slashMenu.start, slashMenu.end, command.template);
      setSlashMenu(null);
      setSelectedSlashIndex(0);
    },
    [replaceRange, slashMenu]
  );

  const insertFlowchartSnippet = useCallback((snippet: string) => {
    setFlowchartSource((current) => `${current}${current.endsWith('\n') ? '' : '\n'}${snippet}\n`);
  }, []);

  const exportSvg = useCallback((svgMarkup: string, filename: string) => {
    downloadTextFile(filename, svgMarkup, 'image/svg+xml;charset=utf-8');
  }, []);

  const openTableStudioWithSelection = useCallback(
    (selection: DocumentBlock) => {
      const parsed = parseMarkdownTable(selection.original);
      if (!parsed) return setLinkNotice('表格行列不一致，请先在源码中调整');
      setTableGrid(parsed);
      setTableSelection(selection);
      setShowFlowchartStudio(false);
      setShowTableStudio(true);
    },
    []
  );

  const handleTableCellChange = useCallback((rowIndex: number, columnIndex: number, value: string) => {
    setTableGrid((current) =>
      current.map((row, r) => (r === rowIndex ? row.map((cell, c) => (c === columnIndex ? value : cell)) : row))
    );
  }, []);

  const addTableRow = useCallback(() => {
    setTableGrid((current) => {
      const columns = current[0]?.length ?? 3;
      return [...current, Array.from({ length: columns }, (_, index) => `内容 ${current.length}-${index + 1}`)];
    });
  }, []);

  const removeTableRow = useCallback(() => {
    setTableGrid((current) => (current.length > 2 ? current.slice(0, -1) : current));
  }, []);

  const addTableColumn = useCallback(() => {
    setTableGrid((current) =>
      current.map((row, rowIndex) => [
        ...row,
        rowIndex === 0 ? `表头 ${row.length + 1}` : `内容 ${rowIndex}-${row.length + 1}`,
      ])
    );
  }, []);

  const removeTableColumn = useCallback(() => {
    setTableGrid((current) => (current[0]?.length > 1 ? current.map((row) => row.slice(0, -1)) : current));
  }, []);

  const applyStudioBlock = useCallback((block: DocumentBlock | null, markdown: string) => {
    const current = editorRef.current?.getContent() ?? content;
    if (block) {
      const target = resolveEditedBlock(current, block);
      if (!target) {
        setLinkNotice('原始内容已更改，未覆盖文档。请重新打开要编辑的区块。');
        return false;
      }
      replaceRange(target.start, target.end, markdown);
    } else {
      const { from, to } = editorRef.current?.getSelection() ?? { from: current.length, to: current.length };
      const before = current.slice(Math.max(0, from - 2), from);
      const after = current.slice(to, to + 2);
      const prefix = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
      const suffix = !after || after.startsWith('\n') ? '\n' : '\n\n';
      insertAtSelection(prefix + markdown + suffix);
    }
    return true;
  }, [content, insertAtSelection, replaceRange]);

  const applyTableToDocument = useCallback(() => {
    if (!applyStudioBlock(tableSelection, tableToMarkdown(tableGrid, tableSelection?.original).trimEnd())) return;
    setTableSelection(null);
    setShowTableStudio(false);
  }, [applyStudioBlock, tableGrid, tableSelection]);

  const applyDiagramToDocument = useCallback(() => {
    if (!applyStudioBlock(diagramSelection, formatDiagramBlock(flowchartSource, diagramSelection?.original))) return;
    setDiagramSelection(null);
    setShowFlowchartStudio(false);
  }, [applyStudioBlock, diagramSelection, flowchartSource]);

  const loadTableFromDocument = useCallback(() => {
    const sel = editorRef.current?.getSelection();
    const selection = sel && findTableAroundCursor(content, sel.from);
    if (selection) openTableStudioWithSelection(selection);
    else if (showTableStudio) setLinkNotice('请将光标放在 Markdown 表格内再导入');
    else {
      setTableSelection(null);
      setTableGrid(createTableGrid(3, 3));
      setShowFlowchartStudio(false);
      setShowTableStudio(true);
    }
  }, [content, openTableStudioWithSelection, showTableStudio]);

  const handleAlignCurrentTable = useCallback(() => {
    const sel = editorRef.current?.getSelection();
    if (!sel) return;
    const selection = findTableAroundCursor(content, sel.from);
    if (!selection) {
      setLastAutosaveLabel('请将光标放在 Markdown 表格内再执行对齐');
      return;
    }
    const formatted = formatAlignedMarkdownTable(content.slice(selection.start, selection.end));
    if (!formatted) return;
    replaceRange(selection.start, selection.end, formatted);
    setLastAutosaveLabel('已自动对齐表格列宽');
  }, [content, replaceRange]);

  const handleInsertCallout = useCallback(
    (kind: 'NOTE' | 'TIP' | 'WARNING') => {
      const titles: Record<'NOTE' | 'TIP' | 'WARNING', string> = {
        NOTE: '说明',
        TIP: '最佳实践',
        WARNING: '注意事项',
      };
      insertAtSelection(`> [!${kind}] ${titles[kind]}\n> 在这里输入内容。\n\n`);
    },
    [insertAtSelection]
  );

  const handleInsertWikiLink = useCallback(() => {
    insertAtSelection('[[');
  }, [insertAtSelection]);

  const handleEditorContextMenu = useCallback(
    (payload: { x: number; y: number; hasSelection: boolean; selectedText: string; inTable: boolean }) => {
      setContextMenu({ type: 'editor', ...payload });
    },
    []
  );

  const handlePreviewContextMenu = useCallback(
    (payload: { x: number; y: number; hasSelection: boolean; selectedText: string }) => {
      setContextMenu({ type: 'preview', ...payload });
    },
    []
  );

  const handleTogglePreviewEditable = useCallback(() => {
    setPreviewEditable((prev) => !prev);
  }, []);

  const handleToggleMaximizeWindow = useCallback(() => {
    void window.electronAPI?.toggleMaximizeWindow?.();
  }, []);

  const handleContextCopy = useCallback(async (text: string) => {
    if (!text) return;
    if (window.electronAPI?.writeClipboardText) {
      await window.electronAPI.writeClipboardText(text);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setLastAutosaveLabel('已复制到剪贴板');
  }, []);

  const handleContextCut = useCallback(async () => {
    const cut =
      contextMenu?.type === 'preview' && previewEditable
        ? previewHandleRef.current?.cutSelection() || ''
        : editorRef.current?.cutSelection() || '';
    if (!cut) return;
    await handleContextCopy(cut);
  }, [contextMenu?.type, handleContextCopy, previewEditable]);

  const pasteAtOrigin = useCallback(async (preview: boolean, read: (path: string | null) => Promise<Paste | null>) => {
    const { activeFileId: id, currentFilePath: path } = live.current;
    const previewPaste = preview ? previewHandleRef.current?.capturePaste(path) : undefined;
    const finish = preview ? undefined : editorRef.current?.trackPaste();
    const stale = () => setLinkNotice('粘贴位置已变化，请重新粘贴');
    if (!finish && !previewPaste) return stale();
    try {
      const data = await read(path);
      if (!data?.text) return;
      const state = live.current;
      const target = state.buildFilesWithCurrentSnapshot().find(file => file.id === id);
      if (!target || target.path !== (path || '')) return stale();
      if (preview) {
        if (state.activeFileId !== id || !previewPaste?.(data)) stale();
        return;
      }
      const range = finish!();
      if (range.invalid || range.fileId !== id || range.source !== target.content) return stale();
      if (state.activeFileId === id) {
        if (!editorRef.current?.applyPaste(range, data.text)) stale();
      } else {
        const updated = range.source.slice(0, range.from) + data.text + range.source.slice(range.to);
        setOpenFiles(files => files.map(file => file.id === id && file.content === range.source
          ? { ...file, content: updated } : file));
      }
    } catch (error) {
      setLinkNotice('粘贴失败，' + (error instanceof Error ? error.message : '请重试'));
    } finally { finish?.(); }
  }, []);

  const handleContextPaste = useCallback((plain = false) =>
    pasteAtOrigin(contextMenu?.type === 'preview', path => clipboardPaste(path, plain)),
  [contextMenu?.type, pasteAtOrigin]);

  const handleContextSelectAllEditor = useCallback(() => {
    editorRef.current?.selectAll();
  }, []);

  const handleContextSelectAllPreview = useCallback(() => {
    if (previewHandleRef.current) {
      previewHandleRef.current.selectAll();
      return;
    }
    const el = previewRef.current;
    const selection = window.getSelection();
    if (!el || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
  }, []);

  const handleContextFindText = requestFind;

  const handleContextInsertQuickTable = useCallback(() => {
    if (contextMenu?.type === 'preview' && previewEditable && previewHandleRef.current) {
      previewHandleRef.current.insertQuickTable();
      return;
    }
    if (viewMode === 'preview') setViewMode('split');
    const quickTable =
      '\n| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 1 | 内容 2 | 内容 3 |\n| 内容 4 | 内容 5 | 内容 6 |\n\n';
    insertAtSelection(quickTable);
    editorRef.current?.focus();
  }, [contextMenu?.type, insertAtSelection, previewEditable, viewMode]);

  const handleContextInsertCodeBlock = useCallback(
    (lang?: string) => {
      if (contextMenu?.type === 'preview' && previewEditable && previewHandleRef.current) {
        previewHandleRef.current.insertCodeBlock(lang || '');
        return;
      }
      if (editorRef.current) {
        editorRef.current.applyCodeBlock(lang || '');
        return;
      }
      if (viewMode === 'preview') setViewMode('split');
      const safeLang = (lang || '').trim();
      setContent((prev) => `${prev}${prev.endsWith('\n') ? '' : '\n'}\`\`\`${safeLang}\n\n\`\`\`\n`);
    },
    [contextMenu?.type, previewEditable, viewMode]
  );

  const handleFormatCurrentCodeBlock = useCallback(() => {
    if (contextMenu?.type === 'preview' && previewHandleRef.current?.formatActiveCodeBlock()) {
      setLastAutosaveLabel('已格式化代码块');
      return;
    }
    if (previewHandleRef.current?.formatActiveCodeBlock()) {
      setLastAutosaveLabel('已格式化代码块');
      return;
    }
    const sel = editorRef.current?.getSelection();
    const res = formatFencedCodeBlockAtCursor(content, sel?.from ?? 0);
    if (!res.found) {
      setLastAutosaveLabel('请将光标放在代码块内再格式化');
      return;
    }
    if (!res.ok) {
      setLastAutosaveLabel(res.message || '代码语法有误');
      return;
    }
    replaceRange(res.start, res.end, res.replacement);
    setLastAutosaveLabel('已格式化代码块');
  }, [content, contextMenu?.type, replaceRange]);

  const handleContextOpenTableStudio = useCallback(() => {
    if (viewMode === 'preview') setViewMode('split');
    loadTableFromDocument();
  }, [loadTableFromDocument, viewMode]);

  const openDiagramStudio = useCallback((block: DocumentBlock | null, draft?: string) => {
    setDiagramSelection(block);
    setFlowchartSource(draft ?? block?.diagram ?? defaultFlowchartSource);
    setFlowchartSvg('');
    setRenderedChart(null);
    setFlowchartError('');
    setShowTableStudio(false);
    setShowFlowchartStudio(true);
  }, []);

  const handleContextOpenFlowchartStudio = useCallback(() => {
    if (viewMode === 'preview') setViewMode('split');
    const pos = editorRef.current?.getSelection().from ?? -1;
    const block = documentBlocks(content).find(b => b.kind === 'mermaid' && b.start <= pos && b.end >= pos);
    openDiagramStudio(block ?? null);
  }, [content, openDiagramStudio, viewMode]);

  const handleOpenMermaidStudioWithSource = useCallback((source: string, element: HTMLElement) => {
    const sourceDoc = previewHandleRef.current?.pendingMarkdown() ?? content;
    const line = previewSourceLine(element);
    const block = documentBlocks(sourceDoc).find(b => b.kind === 'mermaid' && b.line === line);
    if (!block) return setLinkNotice('未定位到独立流程图，请在源码中修改');
    openDiagramStudio(block, source);
  }, [content, openDiagramStudio]);

  const handleRevealInFinder = useCallback((filePath: string) => {
    void window.electronAPI?.showItemInFolder?.(filePath);
  }, []);

  const handleCopyFilePath = useCallback((filePath: string) => {
    void navigator.clipboard?.writeText?.(filePath).catch(() => undefined);
    setLastAutosaveLabel(`已复制路径：${getFileName(filePath)}`);
  }, []);

  const exportFlowchartFromSource = useCallback(
    async (source: string, filename: string) => {
      try {
        const diagramId = `export-diagram-${Date.now()}`;
        const mermaid = await ensureMermaidLoaded(mermaidRef, mermaidInitRef);
        const { svg } = await mermaid.render(diagramId, source);
        exportSvg(svg, filename);
      } catch (error) {
        console.error('Flowchart export failed', error);
      }
    },
    [exportSvg]
  );

  const handleSlashKeyDown = useCallback(
    (key: string): boolean => {
      if (!slashMenu || filteredSlashCommands.length === 0) return false;
      if (key === 'ArrowDown') {
        setSelectedSlashIndex((current) => (current + 1) % filteredSlashCommands.length);
        return true;
      }
      if (key === 'ArrowUp') {
        setSelectedSlashIndex((current) => (current - 1 + filteredSlashCommands.length) % filteredSlashCommands.length);
        return true;
      }
      if (key === 'Enter') {
        applySlashCommand(filteredSlashCommands[selectedSlashIndex] ?? filteredSlashCommands[0]);
        return true;
      }
      if (key === 'Escape') {
        setSlashMenu(null);
        setSelectedSlashIndex(0);
        return true;
      }
      return false;
    },
    [applySlashCommand, filteredSlashCommands, selectedSlashIndex, slashMenu]
  );

  const stepFindMatch = useCallback(
    (delta: number) => {
      const matches = findSearchState.matches;
      if (matches.length === 0 || !editorRef.current) return;
      setActiveFindMatchIndex(prev => (Math.max(0, prev) + delta + matches.length) % matches.length);
    },
    [findSearchState.matches]
  );

  React.useLayoutEffect(() => {
    setActiveFindMatchIndex(0);
  }, [activeFileId, findCaseSensitive, findText, findUseRegex]);

  const replaceSearch = useCallback((all: boolean) => {
    const { matches, error } = findSearchState;
    if (!findText || !matches.length || error) return;
    const index = Math.min(matches.length - 1, Math.max(0, activeFindMatchIndex));
    const opts = { useRegex: findUseRegex, caseSensitive: findCaseSensitive };
    const next = replaceMatches(content, findText, replaceText, matches, opts, all ? undefined : index);
    if (!all) {
      const after = matches[index].to + next.length - content.length;
      const nextIndex = findAllSearchMatches(next, findText, opts).matches.findIndex((match) => match.from >= after);
      setActiveFindMatchIndex(Math.max(0, nextIndex));
    }
    setContent(next);
  }, [activeFindMatchIndex, content, findCaseSensitive, findSearchState, findText, findUseRegex, replaceText]);

  const handlePasteImage = useCallback((items: DataTransferItemList, preview = false) => {
    const files = Array.from(items).filter(item => item.type.startsWith('image/'))
      .map(item => item.getAsFile()).filter((file): file is File => file !== null);
    if (!files.length) return false;
    void pasteAtOrigin(preview, path => imagePaste(files, path));
    return true;
  }, [pasteAtOrigin]);

  const handleEditorCursor = useCallback((docValue: string, cursorPos: number) => {
    setSlashMenu(getSlashMenuState(docValue, cursorPos));
    setSelectedSlashIndex(0);
  }, []);

  const openDroppedMarkdownFiles = useCallback(async (files: File[]) => {
    const results = await Promise.allSettled(files.map(async (file) => {
      const path = window.electronAPI?.getPathForFile?.(file) || (file as File & { path?: string }).path;
      if (path && window.electronAPI?.readFile) {
        const result = await window.electronAPI.readFile(path);
        if (!result.success || typeof result.content !== 'string') throw new Error(result.error || '无法打开文件');
        return { filePath: path, content: result.content };
      }
      return { filePath: '', name: file.name, content: await file.text() };
    }));
    const entries = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    const failed = results.findIndex(result => result.status === 'rejected');
    if (entries.length) openBatch(entries);
    if (failed !== -1) {
      const result = results[failed];
      const reason = result.status === 'rejected' && result.reason instanceof Error ? result.reason.message : '无法读取';
      setLinkNotice(files[failed].name + ' 等 ' + (files.length - entries.length) + ' 个文件未打开，' + reason);
    }
  }, [openBatch]);

  const handleDropFiles = useCallback(
    (files: FileList, preview = false): boolean => {
      const fileArr = Array.from(files);
      const mdFiles = fileArr.filter((file) => /\.(?:md|markdown|mdx)$/i.test(file.name));
      if (mdFiles.length > 0) {
        void openDroppedMarkdownFiles(mdFiles);
        return true;
      }

      const imageFiles = fileArr.filter((file) => file.type.startsWith('image/'));
      if (imageFiles.length === 0) return false;

      void pasteAtOrigin(preview, path => imagePaste(imageFiles, path, true));
      return true;
    },
    [openDroppedMarkdownFiles, pasteAtOrigin]
  );

  const handleAppDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const files = event.dataTransfer?.files;
      if (!files || files.length === 0) return;
      const mdFiles = Array.from(files).filter((file) => /\.(?:md|markdown|mdx)$/i.test(file.name));
      if (mdFiles.length === 0) return;
      event.preventDefault();
      void openDroppedMarkdownFiles(mdFiles);
    },
    [openDroppedMarkdownFiles]
  );

  const handleAppDragOver = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (Array.from(event.dataTransfer?.items ?? []).some((item) => item.kind === 'file')) {
      event.preventDefault();
    }
  }, []);

  const exportDocument = useCallback(async (format: 'html' | 'doc' | 'pdf' | 'png' | 'copy') => {
    const file = live.current.buildFilesWithCurrentSnapshot().find(f => f.id === live.current.activeFileId);
    const source = file?.content ?? live.current.content;
    const title = file?.name || 'document';
    const defaultFileName = title.replace(/\.[^/.]+$/, '') + '.' + format;
    const skin = preferences.exportSkin || 'apple';
    try {
      const html = await renderExportBody(source, file?.path || null, () => ensureMermaidLoaded(mermaidRef, mermaidInitRef));
      if (format === 'copy') {
        if (!await copyRichTextToClipboard(html, source, skin)) throw new Error('无法写入剪贴板');
        setRichCopyToast('已复制富文本');
        window.setTimeout(() => setRichCopyToast(''), 1800);
        return;
      }
      const htmlDocument = buildExportDocument(html, title, skin, format === 'doc');
      if (format === 'html' || format === 'doc') {
        downloadTextFile(defaultFileName, htmlDocument, format === 'doc' ? 'application/msword' : 'text/html');
        return;
      }
      const save = format === 'pdf' ? window.electronAPI?.exportPdf : window.electronAPI?.exportLongImage;
      if (!save) throw new Error('请在桌面版中导出');
      const result = await save({ htmlDocument, defaultFileName });
      if (result?.success && result.filePath) setLastAutosaveLabel('已导出 ' + getFileName(result.filePath));
      else if (result?.error) throw new Error(result.error);
    } catch (error) {
      setAutosaveState('error');
      setLastAutosaveLabel('导出失败，' + (error instanceof Error ? error.message : String(error)));
    }
  }, [preferences.exportSkin]);

  const exportToWord = useCallback(() => exportDocument('doc'), [exportDocument]);
  const exportHtml = useCallback(() => exportDocument('html'), [exportDocument]);
  const exportPdf = useCallback(() => exportDocument('pdf'), [exportDocument]);
  const exportLongImage = useCallback(() => exportDocument('png'), [exportDocument]);
  const handleCopyRichText = useCallback(() => exportDocument('copy'), [exportDocument]);

  useEffect(() => {
    if (!showFlowchartStudio) return;
    let cancelled = false;

    const renderStudioFlowchart = async () => {
      try {
        const diagramId = `studio-diagram-${Date.now()}`;
        const mermaid = await ensureMermaidLoaded(mermaidRef, mermaidInitRef);
        await mermaid.parse(flowchartSource, { suppressErrors: false });
        let svg = '';
        try {
          const rendered = await mermaid.render(diagramId, flowchartSource);
          svg = rendered.svg;
        } catch (renderError) {
          if (!isMermaidRenderCompatibilityError(renderError)) throw renderError;
          svg = buildMermaidFallbackSvg(flowchartSource);
        }
        if (cancelled) return;
        setRenderedChart(flowchartSource);
        setFlowchartSvg(uniqueDiagramSvg(svg));
        setFlowchartError('');
      } catch (error) {
        if (cancelled) return;
        setRenderedChart(flowchartSource);
        setFlowchartSvg('');
        const errorInfo = normalizeMermaidError(error, flowchartSource);
        setFlowchartError(
          errorInfo.lineNumber
            ? `${errorInfo.message}\n第 ${errorInfo.lineNumber} 行：${errorInfo.lineText}`
            : errorInfo.message
        );
      }
    };

    const timer = window.setTimeout(() => void renderStudioFlowchart(), 140);
    return () => {
      window.clearTimeout(timer);
      cancelled = true;
    };
  }, [flowchartSource, showFlowchartStudio]);

  const escapeCssId = (id: string) =>
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : id.replace(/([^\w-])/g, '\\$1');

  const handleOutlineSelectHeading = useCallback((heading: HeadingItem) => {
    setActiveHeadingId(heading.id);
    if (previewRef.current) {
      const target = previewRef.current.querySelector<HTMLElement>(`#${escapeCssId(heading.id)}`);
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
    if (viewMode !== 'preview') editorRef.current?.scrollToLine(heading.line + 1, undefined, 1);
  }, [viewMode]);

  const headingNodes = useRef<HTMLElement[] | null>(null);
  React.useLayoutEffect(() => {
    headingNodes.current = null;
    previewAnchorsCacheRef.current = { key: '', anchors: [] };
  }, [renderedHtml, activeFileId, viewMode]);

  const updateActiveOutlineHeading = useCallback(() => {
    const previewPane = previewPaneRef.current;
    const previewContent = previewRef.current;
    if (!panels.right || !previewPane || !previewContent || !headings.length) return;
    const nodes = headingNodes.current ??= Array.from(previewContent.querySelectorAll<HTMLElement>(
      'h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]'
    ));
    const edge = previewPane.getBoundingClientRect().top + 80;
    let low = 0, high = nodes.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (nodes[mid].getBoundingClientRect().top <= edge) low = mid + 1;
      else high = mid;
    }
    setActiveHeadingId(nodes[Math.max(0, low - 1)]?.id ?? null);
  }, [headings, panels.right]);

  const handlePreviewChange = useCallback(
    (e: React.FormEvent<HTMLDivElement>) => {
      const target = e.target as HTMLInputElement | null;
      if (!target || target.type !== 'checkbox' || !target.classList.contains('task-list-item-checkbox')) return;

      const checkboxes = Array.from(
        previewRef.current?.querySelectorAll<HTMLInputElement>('input.task-list-item-checkbox') ?? []
      );
      const taskIndex = checkboxes.indexOf(target);
      if (taskIndex < 0) return;

      const sourceDoc = previewHandleRef.current?.pendingMarkdown() ?? content;
      const item = target.closest('li[data-source-line]');
      const newContent = toggleTaskItemInContent(sourceDoc, taskIndex, target.checked, item ? previewSourceLine(item) : undefined);
      setContent(newContent);
    },
    [content]
  );

  const getWikiHeadings = useCallback(async (name: string): Promise<WikiLinkCandidate[]> => {
    const files = live.current.buildFilesWithCurrentSnapshot();
    const current = files.find(f => f.id === live.current.activeFileId);
    if (!current) return [];
    const target = resolveReference('wiki', name || '#', current, noteIndex);
    if (target.issue) return [];
    const file = files.find(f => f.id === target.fileId);
    const text = file ? file.content : (await window.electronAPI?.readFile?.(target.path))?.content;
    if (!text) return [];
    const headings = inspectMarkdown(text).headings;
    const seen = new Set<string>();
    return headings.map(h => {
      const useId = seen.has(h.text) || /[\]|\[]/.test(h.text);
      seen.add(h.text);
      return { target: name + '#' + (useId ? h.id : h.text), label: h.text, path: '第 ' + (h.line + 1) + ' 行' };
    });
  }, [noteIndex]);

  const followReference = useCallback(async (kind: 'wiki' | 'link', raw: string) => {
    const files = live.current.buildFilesWithCurrentSnapshot();
    const current = files.find(f => f.id === live.current.activeFileId);
    if (!current) return;
    const ref = resolveReference(kind, raw, current, noteIndex);
    if (ref.external) {
      if (/^(?:https?:|mailto:)/i.test(raw)) void window.electronAPI?.openExternal(raw);
      return;
    }
    if (ref.issue) return setLinkNotice(ref.issue + ' · ' + raw);
    const idx = files.findIndex(f => f.id === ref.fileId);
    let target: EditorFile | undefined = files[idx];
    if (!target) {
      if (!isDocumentPath(ref.path)) return setLinkNotice('此链接指向非文档文件');
      target = await openDiskFilePath(ref.path);
      if (!target) return setLinkNotice('无法打开文档 · ' + raw);
    } else if (target.id !== current.id) {
      const file = target;
      flushSync(() => {
        setOpenFiles(files);
        setActiveFileIndex(idx);
        setContent(file.content);
        setCurrentFilePath(file.path || null);
        upsertOpenedFileRecord(file);
      });
    }
    if (!ref.fragment) {
      if (raw === '#') {
        editorRef.current?.scrollToTop(0);
        previewPaneRef.current?.scrollTo({ top: 0 });
      }
      return;
    }
    flushPreview();
    const outline = target.id === activeFileId && target.content === deferredContent && headings.length
      ? headings : inspectMarkdown(target.content).headings;
    const heading = matchHeading(outline, ref.fragment);
    requestAnimationFrame(() => {
      if (live.current.activeFileId !== target?.id) return;
      if (heading) return handleOutlineSelectHeading(heading);
      const node = previewRef.current?.querySelector<HTMLElement>('#' + escapeCssId(ref.fragment));
      if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else setLinkNotice('找不到标题 · ' + ref.fragment);
    });
  }, [activeFileId, deferredContent, flushPreview, handleOutlineSelectHeading, headings, noteIndex, openDiskFilePath, upsertOpenedFileRecord]);

  const handlePreviewClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const copyButton = (e.target as HTMLElement).closest('[data-copy-code]') as HTMLButtonElement | null;
      if (copyButton) {
        e.preventDefault();
        const preEl = copyButton.closest('pre');
        const codeText = preEl?.querySelector('code')?.textContent ?? '';
        const showResult = (ok: boolean) => {
          labelTool(copyButton, ok ? 'check' : 'close', ok ? '已复制' : '复制失败');
          copyButton.classList.toggle('copied', ok);
          copyButton.classList.toggle('is-error', !ok);
          copyButton.title = ok ? '已复制代码' : '复制失败，请检查剪贴板权限';
          window.setTimeout(() => {
            labelTool(copyButton, 'copy', '复制');
            copyButton.title = '复制代码';
            copyButton.classList.remove('copied', 'is-error');
          }, 1500);
        };
        if (codeText && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(codeText).then(() => showResult(true), () => showResult(false));
        } else showResult(false);
        return;
      }

      const zoomMermaidBtn = (e.target as HTMLElement).closest('[data-zoom-mermaid]') as HTMLButtonElement | null;
      if (zoomMermaidBtn) {
        e.preventDefault();
        const block = zoomMermaidBtn.closest('.mermaid-block');
        const svgEl = block?.querySelector('.mermaid svg');
        if (svgEl) {
          setLightboxMedia({ svgMarkup: uniqueDiagramSvg(svgEl.outerHTML), alt: '流程图放大查看' });
        }
        return;
      }

      const exportButton = (e.target as HTMLElement).closest('[data-export-mermaid]') as HTMLButtonElement | null;
      if (exportButton) {
        e.preventDefault();
        const source = exportButton.getAttribute('data-source');
        if (source) void exportFlowchartFromSource(source, 'flowchart.svg');
        return;
      }

      const wikiAnchor = (e.target as HTMLElement).closest('a[data-wiki-target]') as HTMLAnchorElement | null;
      if (wikiAnchor) {
        e.preventDefault();
        const target = wikiAnchor.getAttribute('data-wiki-target');
        if (target) void followReference('wiki', target);
        return;
      }

      const img = (e.target as HTMLElement).closest('img') as HTMLImageElement | null;
      if (img && previewRef.current?.contains(img) && !(e.metaKey || e.ctrlKey)) {
        const src = img.getAttribute('src');
        if (src) {
          e.preventDefault();
          setLightboxMedia({ src: img.src || src, alt: img.alt || '' });
          return;
        }
      }

      const anchor = (e.target as HTMLElement).closest('a') as HTMLAnchorElement | null;
      const href = anchor?.getAttribute('href');
      if (!anchor || !href) return;

      // Never navigate the editor window away from its document.
      e.preventDefault();
      const follow = e.metaKey || e.ctrlKey || !previewEditable;
      if (href.startsWith('#') || follow) void followReference('link', href);
      else previewHandleRef.current?.editAnchor(anchor);
    },
    [exportFlowchartFromSource, followReference, previewEditable]
  );

  const handlePreviewDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (pipMode || target.closest('button, select, a')) return;
      if (!previewEditable) {
        const node = target.closest<HTMLElement>('[data-source-line]');
        if (node && previewRef.current?.contains(node)) {
          const rawLine = previewSourceLine(node);
          if (Number.isFinite(rawLine) && rawLine >= 0) {
            if (viewMode === 'preview') setViewMode('split');
            requestAnimationFrame(() => editorRef.current?.scrollToLine(rawLine + 1, undefined, 1));
          }
        }
        return;
      }
      const node = target.closest<HTMLElement>('.mermaid-block, table');
      if (!node || !previewRef.current?.contains(node)) return;
      const kind = node.matches('table') ? 'table' : 'mermaid';
      const sourceDoc = previewHandleRef.current?.pendingMarkdown() ?? content;
      const line = previewSourceLine(node);
      const block = documentBlocks(sourceDoc).find(b => b.kind === kind && b.line === line);
      if (!block) return setLinkNotice('未定位到独立区块，请在源码中修改');
      if (kind === 'table') openTableStudioWithSelection(block);
      else openDiagramStudio(block);
    },
    [content, openDiagramStudio, openTableStudioWithSelection, pipMode, previewEditable, viewMode]
  );

  const getCachedPreviewAnchors = useCallback(
    (previewPane: HTMLDivElement, previewContent: HTMLDivElement, totalLines: number) => {
      const cacheKey = `${deferredContent.length}:${previewPane.scrollHeight}:${previewPane.clientWidth}:${fontSize}:${totalLines}`;
      if (previewAnchorsCacheRef.current.key === cacheKey) {
        return previewAnchorsCacheRef.current.anchors;
      }
      const anchors = collectPreviewAnchors(previewPane, previewContent, totalLines);
      previewAnchorsCacheRef.current = { key: cacheKey, anchors };
      return anchors;
    },
    [fontSize, deferredContent.length]
  );

  const acquireScrollLock = useCallback((source: 'editor' | 'preview') => {
    if (scrollSyncLockRef.current.timer !== null) window.clearTimeout(scrollSyncLockRef.current.timer);
    scrollSyncLockRef.current.source = source;
    scrollSyncLockRef.current.timer = window.setTimeout(() => {
      scrollSyncLockRef.current.source = null;
      scrollSyncLockRef.current.timer = null;
    }, 120);
  }, []);

  const handleEditorScroll = useCallback(() => {
    if (viewMode !== 'split' || scrollSyncLockRef.current.source === 'preview') return;

    const editor = editorRef.current;
    const previewPane = previewPaneRef.current;
    const previewContent = previewRef.current;
    if (!editor || !previewPane || !previewContent) return;

    const runSync = () => {
      const { scrollTop, scrollHeight, clientHeight } = editor.getScrollMetrics();
      const editorMax = Math.max(0, scrollHeight - clientHeight);
      const previewMax = Math.max(0, previewPane.scrollHeight - previewPane.clientHeight);
      if (previewMax <= 0) return;

      const totalLines = Math.max(1, docStats.lines);
      const sourceLine = editor.getSourceLineFromScrollTop();
      const anchors = getCachedPreviewAnchors(previewPane, previewContent, totalLines);

      const targetTop =
        anchors.length >= 2 && anchors[anchors.length - 1].top > 0
          ? mapSourceLineToPreviewScrollTop(sourceLine, anchors, previewMax)
          : (editorMax > 0 ? scrollTop / editorMax : 0) * previewMax;

      acquireScrollLock('editor');
      previewPane.scrollTop = targetTop;
    };

    if (scrollSyncRafRef.current !== null) window.cancelAnimationFrame(scrollSyncRafRef.current);
    scrollSyncRafRef.current = window.requestAnimationFrame(() => {
      scrollSyncRafRef.current = null;
      runSync();
    });
  }, [acquireScrollLock, docStats.lines, getCachedPreviewAnchors, viewMode]);

  const handlePreviewScroll = useCallback(() => {
    updateActiveOutlineHeading();
    if (viewMode !== 'split' || scrollSyncLockRef.current.source === 'editor') return;

    const editor = editorRef.current;
    const previewPane = previewPaneRef.current;
    const previewContent = previewRef.current;
    if (!editor || !previewPane || !previewContent) return;

    const runSync = () => {
      const { scrollHeight, clientHeight } = editor.getScrollMetrics();
      const editorMax = Math.max(0, scrollHeight - clientHeight);
      const previewMax = Math.max(0, previewPane.scrollHeight - previewPane.clientHeight);
      if (editorMax <= 0) return;

      const totalLines = Math.max(1, docStats.lines);
      const anchors = getCachedPreviewAnchors(previewPane, previewContent, totalLines);

      const targetTop =
        anchors.length >= 2 && anchors[anchors.length - 1].top > 0
          ? editor.getScrollTopForSourceLine(
              mapPreviewScrollTopToSourceLine(previewPane.scrollTop, anchors, totalLines)
            )
          : (previewMax > 0 ? previewPane.scrollTop / previewMax : 0) * editorMax;

      acquireScrollLock('preview');
      editor.scrollToTop(targetTop);
    };

    if (scrollSyncRafRef.current !== null) window.cancelAnimationFrame(scrollSyncRafRef.current);
    scrollSyncRafRef.current = window.requestAnimationFrame(() => {
      scrollSyncRafRef.current = null;
      runSync();
    });
  }, [acquireScrollLock, docStats.lines, getCachedPreviewAnchors, updateActiveOutlineHeading, viewMode]);

  useEffect(() => {
    return () => {
      if (scrollSyncRafRef.current !== null) window.cancelAnimationFrame(scrollSyncRafRef.current);
      if (scrollSyncLockRef.current.timer !== null) window.clearTimeout(scrollSyncLockRef.current.timer);
    };
  }, []);

  const startSplitResize = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const container = editorLayoutRef.current;
    if (!container) return;

    const bounds = container.getBoundingClientRect();
    const layoutWidth = bounds.width || container.clientWidth || window.innerWidth;
    if (!layoutWidth || layoutWidth <= 0) return;
    const layoutLeft = Number.isFinite(bounds.left) ? bounds.left : 0;

    const minRatio = Math.max(260 / layoutWidth, 0.2);
    const maxRatio = Math.min(1 - 268 / layoutWidth, 0.8);

    const onMouseMove = (moveEvent: MouseEvent) => {
      const next = (moveEvent.clientX - layoutLeft) / layoutWidth;
      setSplitPaneRatio(Math.min(maxRatio, Math.max(minRatio, next)));
    };
    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, []);

  // Register IPC once. Effect events read the latest selection without
  // reattaching every menu listener on each keystroke.
  const newFileFromMenu = React.useEffectEvent(() => createFileInProject());
  const reopenFromMenu = React.useEffectEvent(() => reopenClosedTab());
  const exportFromMenu = React.useEffectEvent((format: Parameters<typeof exportDocument>[0]) => exportDocument(format));
  const mountFromMenu = React.useEffectEvent((folder: { path: string; name: string; files: MountedFolderFile[] }) => {
    upsertMountedFolder(folder);
    setShowSidebar(true);
    if (!dockLeft) setDrawer('sidebar');
    void window.electronAPI?.watchFolder?.(folder.path);
  });
  const openFromMenu = React.useEffectEvent((file: Parameters<typeof openBatch>[0][number]) => openBatch([file]));
  const saveCurrent = React.useEffectEvent((mode: 'manual' | 'as') => {
    const file = buildFilesWithCurrentSnapshot()[activeFileIndex];
    if (file) return saveOne(file, mode);
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.electronAPI) return;
    window.electronAPI.onMenuNewFile(newFileFromMenu);
    window.electronAPI.onMenuReopenClosedTab?.(reopenFromMenu);
    window.electronAPI.onMenuGlobalSearch?.(() => setShowGlobalSearch(true));
    window.electronAPI.onMenuOpenPreferences?.(() => setShowPreferences(true));
    window.electronAPI.onMenuExportPdf?.(() => void exportFromMenu('pdf'));
    window.electronAPI.onMenuExportPng?.(() => void exportFromMenu('png'));
    window.electronAPI.onMenuExportWord?.(() => void exportFromMenu('doc'));
    window.electronAPI.onMenuCopyRichText?.(() => void exportFromMenu('copy'));
    window.electronAPI.onMenuToggleFocusMode?.(() => toggleFocusMode());
    window.electronAPI.onMenuOpenShortcuts?.(() => setShowShortcuts((v) => !v));
    window.electronAPI.onFolderMounted?.(mountFromMenu);
    window.electronAPI.onFolderUpdated?.(({ path: updatedPath, files }) => {
      setMountedFolders((curr) =>
        curr.map((item) => (item.path === updatedPath ? { ...item, files } : item))
      );
    });

    window.electronAPI.onFileOpened(openFromMenu);
    window.electronAPI.onMenuSaveFile(() => saveCurrent('manual'));
    window.electronAPI.onMenuSaveAsFile(() => saveCurrent('as'));

    window.electronAPI.onMenuExportHtml(() => void exportFromMenu('html'));

    return () => {
      window.electronAPI.removeAllListeners('menu-new-file');
      window.electronAPI.removeAllListeners('menu-reopen-closed-tab');
      window.electronAPI.removeAllListeners('menu-global-search');
      window.electronAPI.removeAllListeners('menu-open-preferences');
      window.electronAPI.removeAllListeners('menu-export-pdf');
      window.electronAPI.removeAllListeners('menu-export-png');
      window.electronAPI.removeAllListeners('menu-export-word');
      window.electronAPI.removeAllListeners('menu-copy-rich-text');
      window.electronAPI.removeAllListeners('menu-toggle-focus-mode');
      window.electronAPI.removeAllListeners('menu-open-shortcuts');
      window.electronAPI.removeAllListeners('folder-mounted');
      window.electronAPI.removeAllListeners('folder-updated');
      window.electronAPI.removeAllListeners('file-opened');
      window.electronAPI.removeAllListeners('menu-save-file');
      window.electronAPI.removeAllListeners('menu-save-as-file');
      window.electronAPI.removeAllListeners('menu-export-html');
    };
  }, [toggleFocusMode]);

  useEffect(() => {
    if (hydrated) window.electronAPI?.editorReady?.();
  }, [hydrated]);

  const switchToFileById = useCallback(
    async (fileId: string, fallbackRecord?: OpenedFileRecord) => {
      const filesSnapshot = buildFilesWithCurrentSnapshot();
      let nextFiles = filesSnapshot;
      let targetIndex = filesSnapshot.findIndex((file) => file.id === fileId || (fallbackRecord?.path && fallbackRecord.path === file.path));

      if (targetIndex < 0 && fallbackRecord) {
        let restoredContent = fallbackRecord.lastContent ?? (fallbackRecord.path ? undefined : '');
        if (fallbackRecord.path && window.electronAPI?.readFile) {
          const readRes = await window.electronAPI.readFile(fallbackRecord.path);
          if (readRes.success && typeof readRes.content === 'string') {
            restoredContent = readRes.content;
            lastDiskSavedContentRef.current[fallbackRecord.path] = restoredContent;
          }
        }

        if (typeof restoredContent !== 'string') {
          setAutosaveState('error');
          setLastAutosaveLabel('无法读取 ' + fallbackRecord.name);
          return;
        }
        const restoredFile: EditorFile = {
          id: fallbackRecord.fileId,
          name: fallbackRecord.name || getFileName(fallbackRecord.path || null),
          path: fallbackRecord.path,
          content: restoredContent,
        };
        nextFiles = [...live.current.buildFilesWithCurrentSnapshot(), restoredFile];
        targetIndex = nextFiles.length - 1;

        setProjects((current) => {
          const ensured = ensureDefaultProject(current);
          if (ensured.some((project) => project.fileIds.includes(restoredFile.id))) return ensured;
          const targetProjectId = selectedProjectId || ensured[0]?.id;
          if (!targetProjectId) return ensured;
          return ensured.map((project) =>
            project.id === targetProjectId
              ? { ...project, fileIds: [...project.fileIds, restoredFile.id] }
              : project
          );
        });
      }

      if (targetIndex < 0) return;

      const targetFile = nextFiles[targetIndex];
      setOpenFiles(nextFiles);
      setActiveFileIndex(targetIndex);
      setContent(targetFile.content);
      setCurrentFilePath(targetFile.path || null);
      upsertOpenedFileRecord(targetFile);
    },
    [buildFilesWithCurrentSnapshot, ensureDefaultProject, selectedProjectId, upsertOpenedFileRecord]
  );

  const handleFileSwitch = useCallback(
    (index: number) => {
      if (index < 0 || index >= openFiles.length) return;
      void switchToFileById(openFiles[index].id);
    },
    [openFiles, switchToFileById]
  );

  // Jump to file + specific matched line from Global Search
  const handleGlobalSearchSelect = useCallback(
    async (hit: GlobalSearchHit, rawQuery: string, lineNumber?: number) => {
      setShowGlobalSearch(false);
      if ((hit.source === 'folder' || hit.source === 'kb') && hit.path) {
        await openDiskFilePath(hit.path);
      } else {
        await switchToFileById(hit.fileId, hit.historyRecord);
      }

      if (!lineNumber || lineNumber <= 0) return;

      const firstTerm = rawQuery.trim().split(/\s+/)[0] ?? '';
      window.setTimeout(() => {
        editorRef.current?.scrollToLine(lineNumber, firstTerm || undefined);

        // Scroll preview pane to nearest data-source-line anchor (works in split, preview, and PiP!)
        const previewContent = previewRef.current;
        if (previewContent) {
          const targetSourceLine = lineNumber - 1;
          const nodes = Array.from(previewContent.querySelectorAll<HTMLElement>('[data-source-line]'));
          let bestEl: HTMLElement | null = null;
          let bestDiff = Infinity;
          for (const node of nodes) {
            const lineVal = previewSourceLine(node);
            if (!Number.isFinite(lineVal)) continue;
            const diff = Math.abs(lineVal - targetSourceLine);
            if (diff < bestDiff) {
              bestDiff = diff;
              bestEl = node;
            }
          }
          if (bestEl && typeof bestEl.scrollIntoView === 'function') {
            bestEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
      }, 60);
    },
    [openDiskFilePath, switchToFileById]
  );

  const stepActiveFile = useCallback(
    (delta: number) => {
      if (openFiles.length <= 1) return;
      const nextIndex = (activeFileIndex + delta + openFiles.length) % openFiles.length;
      handleFileSwitch(nextIndex);
    },
    [activeFileIndex, handleFileSwitch, openFiles.length]
  );

  const pinnedFileIdSet = useMemo(() => new Set(pinnedFileIds), [pinnedFileIds]);

  const togglePinTab = useCallback(
    (fileId: string) => {
      const filesSnapshot = buildFilesWithCurrentSnapshot();
      const activeId = filesSnapshot[activeFileIndex]?.id;
      const isCurrentlyPinned = pinnedFileIdSet.has(fileId);
      const nextPinned = isCurrentlyPinned
        ? pinnedFileIds.filter((id) => id !== fileId)
        : [...pinnedFileIds, fileId];
      const nextPinnedSet = new Set(nextPinned);

      // Keep pinned tabs grouped cleanly at the left edge
      const reordered = [
        ...filesSnapshot.filter((f) => nextPinnedSet.has(f.id)),
        ...filesSnapshot.filter((f) => !nextPinnedSet.has(f.id)),
      ];
      setPinnedFileIds(nextPinned);
      setOpenFiles(reordered);
      if (activeId) {
        const nextIdx = reordered.findIndex((f) => f.id === activeId);
        if (nextIdx >= 0) setActiveFileIndex(nextIdx);
      }
    },
    [activeFileIndex, buildFilesWithCurrentSnapshot, pinnedFileIdSet, pinnedFileIds]
  );

  const closeTabs = useCallback(async (index: number, scope: 'one' | 'others' | 'right') => {
    const files = live.current.buildFilesWithCurrentSnapshot();
    const anchor = files[index];
    if (!anchor) return;
    const closing = files.filter((file, i) => !pinnedFileIdSet.has(file.id) &&
      (scope === 'one' ? i === index : scope === 'others' ? i !== index : i > index));
    if (!closing.length) return;

    // Closing cancels the autosave timer. Flush these snapshots first and keep
    // the tab if a save fails or another edit arrives while waiting on disk.
    const candidates = new Map<string, EditorFile>();
    for (const file of closing) {
      if (file.path && live.current.diskConflicts[file.path]) continue;
      if (file.path && preferences.autosaveEnabled && window.electronAPI &&
          (inFlightSaves.current.has(file.id) || lastDiskSavedContentRef.current[file.path] !== file.content)) {
        if (!await saveOne(file, 'auto')) continue;
      }
      candidates.set(file.id, file);
    }
    const latest = live.current.buildFilesWithCurrentSnapshot();
    const closed: EditorFile[] = [];
    const remaining = latest.filter(file => {
      const snapshot = candidates.get(file.id);
      if (!snapshot || snapshot.content !== file.content || snapshot.path !== file.path) return true;
      snapshotVersionForFile(file, '关闭前快照', true);
      editorRef.current?.evictFileState(file.id);
      closed.push(file);
      return false;
    });
    if (!closed.length) return;
    setClosedTabs(prev => {
      const ids = new Set(closed.map(f => f.id));
      return [...closed.slice().reverse(), ...prev.filter(f => !ids.has(f.id))].slice(0, 20);
    });
    const nextId = scope === 'others' ? anchor.id : live.current.activeFileId;
    let next = remaining.findIndex(f => f.id === nextId);
    if (next < 0) next = Math.min(remaining.length - 1, Math.max(0, index - (scope === 'one' ? 1 : 0)));
    setOpenFiles(remaining);
    setActiveFileIndex(next);
    setContent(remaining[next]?.content ?? '');
    setCurrentFilePath(remaining[next]?.path || null);
  }, [pinnedFileIdSet, preferences.autosaveEnabled, saveOne, snapshotVersionForFile]);

  const closeOtherTabs = useCallback((index: number) => void closeTabs(index, 'others'), [closeTabs]);
  const closeTabsToRight = useCallback((index: number) => void closeTabs(index, 'right'), [closeTabs]);
  const handleFileClose = useCallback((index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    void closeTabs(index, 'one');
  }, [closeTabs]);

  const goToLine = useCallback((line: number, column: number) => {
    setDrawer(null);
    if (viewMode === 'preview') setViewMode('split');
    requestAnimationFrame(() => editorRef.current?.scrollToLine(line, undefined, column));
  }, [setDrawer, viewMode]);

  const handleNavigationKey = React.useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (document.querySelector('[aria-modal="true"]')) return;
    const key = event.key.toLowerCase();
    if (key === 'tab' && event.ctrlKey) {
      event.preventDefault();
      stepActiveFile(event.shiftKey ? -1 : 1);
    } else if (key === 'w' && !event.shiftKey && activeFileIndex >= 0) {
      event.preventDefault();
      void closeTabs(activeFileIndex, 'one');
    } else if (key === 'g' && !pipMode) {
      event.preventDefault();
      if (showFindReplace && event.metaKey) stepFindMatch(event.shiftKey ? -1 : 1);
      else if (!event.shiftKey) setPaletteInitialQuery(':');
    }
  });
  useEffect(() => {
    window.addEventListener('keydown', handleNavigationKey, true);
    return () => window.removeEventListener('keydown', handleNavigationKey, true);
  }, []);

  // Drag tab to reorder OR tear off into a standalone OS window
  const handleTabDragStart = useCallback((index: number, file: EditorFile, event: React.DragEvent<HTMLDivElement>) => {
    tabDropHandledRef.current = false;
    setDraggingTabIndex(index);
    event.dataTransfer.setData('text/md-editor-tab-index', String(index));
    event.dataTransfer.setData('text/md-editor-file-id', file.id);
    event.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleTabDropOnTab = useCallback(
    (targetIndex: number, event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const rawSource = event.dataTransfer.getData('text/md-editor-tab-index');
      if (rawSource === '') return;
      const sourceIndex = Number(rawSource);
      if (!Number.isInteger(sourceIndex) || sourceIndex === targetIndex) return;

      tabDropHandledRef.current = true;
      const filesSnapshot = buildFilesWithCurrentSnapshot();
      const activeId = filesSnapshot[activeFileIndex]?.id;
      const next = [...filesSnapshot];
      const [moved] = next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, moved);
      setOpenFiles(next);
      if (activeId) {
        const nextIdx = next.findIndex((f) => f.id === activeId);
        if (nextIdx >= 0) setActiveFileIndex(nextIdx);
      }
    },
    [activeFileIndex, buildFilesWithCurrentSnapshot]
  );

  const handleTabDragEnd = useCallback(
    (file: EditorFile, event: React.DragEvent<HTMLDivElement>) => {
      setDraggingTabIndex(null);
      if (tabDropHandledRef.current) return;

      const outsideWindow =
        event.screenX < window.screenX - 20 ||
        event.screenX > window.screenX + window.outerWidth + 20 ||
        event.screenY < window.screenY - 20 ||
        event.screenY > window.screenY + window.outerHeight + 20;

      const draggedFarDown = event.clientY > 110;

      if (outsideWindow || draggedFarDown) {
        void detachFileToNewWindow(file, event.screenX, event.screenY);
      }
    },
    [detachFileToNewWindow]
  );

  const resolvedTheme = theme === 'system' ? (systemPrefersDark ? 'dark' : 'light') : theme;
  const themeClass = resolvedTheme === 'dark' ? 'dark' : resolvedTheme === 'sepia' ? 'sepia' : '';
  const fileLookup = useMemo(
    () => Object.fromEntries(openFiles.map((file, index) => [file.id, { file, index }])),
    [openFiles]
  );
  const orderedProjects = ensureDefaultProject(projects);
  const selectedTrashSet = useMemo(() => new Set(selectedTrashIds), [selectedTrashIds]);
  const allTrashSelected = trashItems.length > 0 && selectedTrashIds.length === trashItems.length;
  const selectedVersion = selectedVersionId
    ? activeVersions.find((item) => item.id === selectedVersionId) ?? null
    : activeVersions[0] ?? null;
  const leftCompareVersion = compareSelection.left
    ? activeVersions.find((item) => item.id === compareSelection.left) ?? null
    : null;
  const rightCompareVersion = compareSelection.right
    ? activeVersions.find((item) => item.id === compareSelection.right) ?? null
    : null;
  const diffRows = useMemo(() => {
    if (!showVersionDialog || !leftCompareVersion || !rightCompareVersion) return [];
    return alignLineDiff(buildLineDiff(leftCompareVersion.content, rightCompareVersion.content));
  }, [showVersionDialog, leftCompareVersion, rightCompareVersion]);
  const visibleDiffRows = useMemo(
    () => (compareOnlyChanged ? diffRows.filter((row) => row.type !== 'context') : diffRows),
    [compareOnlyChanged, diffRows]
  );

  const acceptGitUpdate = useCallback((path: string, content: string, mtimeMs?: number) => {
    const current = live.current.buildFilesWithCurrentSnapshot().find(f => f.path === path);
    if (current && current.content !== content && current.content !== lastDiskSavedContentRef.current[path]) {
      reportConflict(path, content, mtimeMs);
      return;
    }
    lastDiskSavedContentRef.current[path] = content;
    if (typeof mtimeMs === 'number') lastDiskMtimeRef.current[path] = mtimeMs;
    if (live.current.currentFilePath === path) setContent(content);
    setOpenFiles(files => files.map(f => f.path === path ? { ...f, content } : f));
    clearConflict(path);
  }, [clearConflict, reportConflict]);

  const currentGitFileStatus = currentFilePath ? gitStatus.files[currentFilePath] ?? null : null;
  const currentGitBranch = useMemo(() => {
    if (currentGitFileStatus?.branch) return currentGitFileStatus.branch;
    if (!currentFilePath) return null;
    for (const [repoRoot, info] of Object.entries(gitStatus.repos)) {
      if (currentFilePath.startsWith(`${repoRoot}/`) || currentFilePath === repoRoot) {
        return info.branch;
      }
    }
    return null;
  }, [currentFilePath, currentGitFileStatus?.branch, gitStatus.repos]);

  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      { id: 'new-file', label: '新建空白文档', category: '文档', shortcut: '⌘N', action: () => createFileInProject() },
      { id: 'save-template', label: '将当前文档存为自定义模板', category: '模板', action: handleSaveAsCustomTemplate },
      { id: 'save-all', label: '保存全部已打开标签', category: '文档', action: () => void saveAllTabs() },
      { id: 'check-links', label: '检查文档链接', category: '文档', keywords: '检查断链 图片 标题 锚点 link', action: () => setShowLinkCheck(true) },
      { id: 'goto-line', label: '跳转到行列', category: '导航', shortcut: '⌃G', keywords: 'go to line column 定位', action: () => setPaletteInitialQuery(':') },
      { id: 'reopen-tab', label: '恢复刚刚关闭的标签页', category: '标签', shortcut: '⇧⌘T', action: reopenClosedTab },
      { id: 'global-search', label: '全局搜索全部文档与知识库', category: '搜索', shortcut: '⇧⌘F', action: () => setShowGlobalSearch(true) },
      {
        id: 'open-kb',
        label: '打开本地知识库 / 关系图谱 / MCP 配置',
        category: '知识库',
        keywords: 'mcp sqlite graph vector',
        action: () => {
          setShowKnowledgeBase(true);
          void refreshKbMeta();
        },
      },
      { id: 'slide-mode', label: '开启 Markdown 幻灯片演示模式', category: '演示', shortcut: '⌥⌘P', keywords: 'ppt slide presentation', action: () => setShowSlideMode(true) },
      { id: 'focus-mode', label: '切换专注写作 / 打字机模式', category: '窗口', shortcut: '⇧⌘↩', action: toggleFocusMode },
      { id: 'mini-mode', label: '切换小窗模式', category: '窗口', action: () => void togglePipMode() },
      { id: 'pin-window', label: '切换窗口置顶（跨桌面悬浮）', category: '窗口', action: () => void toggleAlwaysOnTop() },
      { id: 'view-split', label: '视图：分屏预览', category: '视图', action: () => setViewMode('split') },
      { id: 'view-editor', label: '视图：纯编辑模式', category: '视图', action: () => setViewMode('editor') },
      { id: 'view-preview', label: '视图：纯预览模式', category: '视图', action: () => setViewMode('preview') },
      { id: 'toggle-toc', label: '显示 / 隐藏大纲与反向链接', category: '视图', action: toggleOutline },
      { id: 'theme-light', label: '主题：浅色模式', category: '外观', action: () => setTheme('light') },
      { id: 'theme-dark', label: '主题：深色模式', category: '外观', action: () => setTheme('dark') },
      { id: 'theme-sepia', label: '主题：护眼纸模式', category: '外观', action: () => setTheme('sepia') },
      { id: 'theme-system', label: '主题：跟随系统', category: '外观', action: () => setTheme('system') },
      { id: 'table-studio', label: '打开可视化表格工作台', category: '插入', action: handleContextOpenTableStudio },
      { id: 'align-table', label: '自动对齐当前 Markdown 表格列宽', category: '编辑', action: handleAlignCurrentTable },
      { id: 'format-code', label: '格式化当前代码块 (JSON / SQL / HTML / CSS / 代码)', category: '编辑', keywords: 'json sql format prettier', action: handleFormatCurrentCodeBlock },
      { id: 'flowchart-studio', label: '打开流程图工作台 (Mermaid)', category: '插入', action: handleContextOpenFlowchartStudio },
      { id: 'toggle-task', label: '切换当前行待办状态 (- [ ] ↔ - [x])', category: '编辑', shortcut: '⌘L', action: () => editorRef.current?.toggleTaskCheckbox() },
      { id: 'copy-rich', label: '复制为富文本（飞书 / 微信）', category: '导出', action: () => void handleCopyRichText() },
      { id: 'export-pdf', label: '导出为 PDF', category: '导出', action: () => void exportPdf() },
      { id: 'export-html', label: '导出为自包含单文件 HTML', category: '导出', action: () => void exportHtml() },
      { id: 'export-png', label: '导出为高清长图 (PNG)', category: '导出', action: () => void exportLongImage() },
      { id: 'export-word', label: '导出为 Word (.doc)', category: '导出', action: exportToWord },
      {
        id: 'git-diff',
        label: '打开 Git 工作台（Diff / 提交 / 推送 / 拉取 / 历史）',
        category: 'Git',
        keywords: 'git diff commit push pull sync',
        action: () => {
          if (currentFilePath) void openGitDiffForFile(currentFilePath, currentActiveFile?.name);
        },
      },
      {
        id: 'git-push',
        label: 'Git 一键推送到远程 (Push)',
        category: 'Git',
        keywords: 'git push remote sync',
        action: () => {
          if (!currentFilePath || !window.electronAPI?.gitPush) return;
          void window.electronAPI.gitPush({ filePath: currentFilePath }).then((res) => {
            setLastAutosaveLabel(res.success ? 'Git 已推送到远程' : res.error || 'Git 推送失败');
            void refreshGitStatus();
          });
        },
      },
      {
        id: 'git-pull',
        label: 'Git 一键拉取更新 (Pull)',
        category: 'Git',
        keywords: 'git pull remote sync',
        action: () => {
          if (!currentFilePath || !window.electronAPI?.gitPull) return;
          void window.electronAPI.gitPull({ filePath: currentFilePath }).then((res) => {
            if (res.success && typeof res.content === 'string') {
              acceptGitUpdate(currentFilePath, res.content, res.mtimeMs);
            }
            setLastAutosaveLabel(res.success ? 'Git 已拉取远程更新' : res.error || 'Git 拉取失败');
            void refreshGitStatus();
          });
        },
      },
      { id: 'open-prefs', label: '打开偏好设置与缓存清理', category: '设置', shortcut: '⌘,', action: () => setShowPreferences(true) },
      { id: 'open-shortcuts', label: '查看快捷键与 Markdown 速查', category: '帮助', shortcut: '⌘/', action: () => setShowShortcuts(true) },
    ],
    [
      acceptGitUpdate,
      createFileInProject,
      currentActiveFile?.name,
      currentFilePath,
      exportHtml,
      exportLongImage,
      exportPdf,
      exportToWord,
      handleAlignCurrentTable,
      handleFormatCurrentCodeBlock,
      handleContextOpenFlowchartStudio,
      handleContextOpenTableStudio,
      handleCopyRichText,
      handleSaveAsCustomTemplate,
      openGitDiffForFile,
      refreshGitStatus,
      refreshKbMeta,
      reopenClosedTab,
      saveAllTabs,
      toggleAlwaysOnTop,
      toggleFocusMode,
      togglePipMode,
      toggleOutline,
    ]
  );

  useDialogKeyboard(hydrated);
  if (!hydrated) return null;

  return (
    <div
      className={`app ${themeClass} ${pipMode ? 'pip-mode' : ''} ${pipMode && pipImmersive ? 'pip-immersive' : ''} ${pipMode && (pipChromeHover || showMiniMoreMenu) ? 'pip-chrome-visible' : ''} ${focusMode ? 'focus-mode' : ''} ${isDetached ? 'detached-window' : ''}`}
      onDragOver={handleAppDragOver}
      onDrop={handleAppDrop}
    >
      {/* Focus / Typewriter Mode Floating Controls */}
      {focusMode && !pipMode && (
        <div className="focus-mode-bar" data-testid="focus-mode-bar">
          <button
            type="button"
            className={`toolbar-btn ${typewriterMode ? 'is-active' : ''}`}
            data-testid="toggle-typewriter"
            onClick={() => setTypewriterMode((v) => !v)}
            title="切换打字机居中滚动"
          >
            打字机居中
          </button>
          <button
            type="button"
            className="toolbar-btn primary-btn"
            data-testid="exit-focus-mode"
            onClick={() => {
              setFocusMode(false);
              setTypewriterMode(false);
            }}
            title="退出专注模式 (Esc)"
          >
            退出专注
          </button>
        </div>
      )}

      {/* Picture-in-Picture Floating Mini-Preview Chrome */}
      {pipMode ? (
        <div
          className="pip-chrome-region"
          onMouseEnter={() => setPipChromeHover(true)}
          onMouseLeave={() => setPipChromeHover(false)}
        >
          {pipImmersive && <div className="pip-hover-trigger" title="移入顶部显示控制栏" />}
          <div className="pip-chrome-shell">
            <header className="pip-header" data-testid="pip-header">
              <div className="pip-nav">
                <button
                  type="button"
                  className="pip-btn"
                  data-testid="pip-prev-tab"
                  onClick={() => stepActiveFile(-1)}
                  disabled={openFiles.length <= 1}
                  title="上一个已打开页面"
                >
                  ‹
                </button>
                <select
                  className="pip-file-select"
                  data-testid="pip-file-select"
                  value={activeFileIndex >= 0 ? activeFileIndex : 0}
                  onChange={(e) => handleFileSwitch(Number(e.target.value))}
                  title="切换已打开页面"
                >
                  {openFiles.map((file, idx) => (
                    <option key={file.id} value={idx}>
                      {file.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="pip-btn"
                  data-testid="pip-next-tab"
                  onClick={() => stepActiveFile(1)}
                  disabled={openFiles.length <= 1}
                  title="下一个已打开页面"
                >
                  ›
                </button>
              </div>

              <div className="pip-controls">
                <button
                  type="button"
                  className="pip-btn"
                  data-testid="pip-global-search"
                  onClick={() => setShowGlobalSearch(true)}
                  title="全局搜索文档内容 (Cmd+Shift+F)"
                >
                  <Icon name="search" />
                </button>
                <button
                  type="button"
                  className="pip-btn"
                  data-testid="pip-zoom-out"
                  onClick={() => setPipZoom((z) => Math.max(0.45, Math.round((z - 0.1) * 100) / 100))}
                  title="缩小页面"
                >
                  −
                </button>
                <button
                  type="button"
                  className="pip-zoom-label"
                  data-testid="pip-zoom-value"
                  onClick={() => setPipZoom(preferences.defaultPipZoom)}
                  title="重置缩放"
                >
                  {Math.round(pipZoom * 100)}%
                </button>
                <button
                  type="button"
                  className="pip-btn"
                  data-testid="pip-zoom-in"
                  onClick={() => setPipZoom((z) => Math.min(1.25, Math.round((z + 0.1) * 100) / 100))}
                  title="放大页面"
                >
                  +
                </button>
                <button
                  type="button"
                  className={`pip-btn ${alwaysOnTop ? 'is-active' : ''}`}
                  data-testid="pip-pin-toggle"
                  onClick={() => void toggleAlwaysOnTop()}
                  title={alwaysOnTop ? '已置顶（点击取消）' : '点击置顶'}
                >
                  <Icon name="pin" />
                </button>
                <div className="toolbar-dropdown-wrap">
                  <button
                    type="button"
                    className={`pip-btn ${showMiniMoreMenu ? 'is-active' : ''}`}
                    data-testid="pip-more-btn"
                    aria-expanded={showMiniMoreMenu}
                    onClick={() => setShowMiniMoreMenu((v) => !v)}
                    title="更多小窗设置（编辑切换/透明度/沉浸隐藏）"
                  >
                    ⋯
                  </button>
                  {showMiniMoreMenu && (
                    <div className="toolbar-dropdown-menu toolbar-dropdown-right pip-more-popover">
                      <button
                        type="button"
                        className="dropdown-item"
                        data-testid="pip-mode-switch"
                        onClick={() => {
                          setViewMode((m) => (m === 'preview' ? 'editor' : 'preview'));
                          setShowMiniMoreMenu(false);
                        }}
                      >
                        <span>{viewMode === 'preview' ? '切换为小窗编辑' : '切换为小窗预览'}</span>
                      </button>
                      <button
                        type="button"
                        className="dropdown-item"
                        data-testid="pip-opacity-toggle"
                        onClick={() => void cyclePipOpacity()}
                      >
                        <span>窗口透明度</span>
                        <kbd>{Math.round(pipOpacity * 100)}%</kbd>
                      </button>
                      <button
                        type="button"
                        className="dropdown-item"
                        data-testid="pip-immersive-toggle"
                        onClick={() => {
                          setPipImmersive((v) => !v);
                          setShowMiniMoreMenu(false);
                        }}
                      >
                        <span>{pipImmersive ? '✓ 沉浸自动隐藏顶栏' : '沉浸自动隐藏顶栏'}</span>
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="pip-btn pip-restore-btn"
                  data-testid="pip-exit"
                  onClick={() => void togglePipMode()}
                  title="退出小窗，还原大窗口"
                >
                  还原
                </button>
              </div>
            </header>

            {openFiles.length > 1 && (
              <div className="pip-tab-strip-wrap">
                <button
                  type="button"
                  className="tab-scroll-btn pip-strip-arrow"
                  data-testid="pip-strip-scroll-left"
                  onClick={() => scrollHorizontalStrip(pipTabStripRef, -180)}
                  title="向左滚动文件列表"
                >
                  ‹
                </button>
                <div
                  ref={pipTabStripRef}
                  className="pip-tab-strip"
                  data-testid="pip-tab-strip"
                  onWheel={handleHorizontalWheel}
                >
                  {openFiles.map((file, idx) => (
                    <button
                      key={file.id}
                      type="button"
                      className={`pip-tab-pill ${idx === activeFileIndex ? 'active' : ''}`}
                      onClick={() => handleFileSwitch(idx)}
                      title={file.path || file.name}
                    >
                      {file.name}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="tab-scroll-btn pip-strip-arrow"
                  data-testid="pip-strip-scroll-right"
                  onClick={() => scrollHorizontalStrip(pipTabStripRef, 180)}
                  title="向右滚动文件列表"
                >
                  ›
                </button>
              </div>
            )}
          </div>
        </div>
      ) : !focusMode ? (
        <>
          <TitlebarTabs
            fileTabsRef={fileTabsRef}
            openFiles={openFiles}
            activeFileIndex={activeFileIndex}
            activeContent={content}
            lastDiskSavedMap={lastDiskSavedContentRef.current}
            gitFiles={gitStatus.files}
            pinnedFileIdSet={pinnedFileIdSet}
            draggingTabIndex={draggingTabIndex}
            isDetached={isDetached}
            onScrollStrip={(delta) => scrollHorizontalStrip(fileTabsRef, delta)}
            onWheel={handleHorizontalWheel}
            onSwitchTab={handleFileSwitch}
            onCloseTab={handleFileClose}
            onDetachTab={(file) => void detachFileToNewWindow(file)}
            onCreateFile={() => createFileInProject()}
            onDragStart={handleTabDragStart}
            onDropOnTab={handleTabDropOnTab}
            onDragEnd={handleTabDragEnd}
            onOpenContextMenu={setContextMenu}
            onDoubleClickTitlebar={handleToggleMaximizeWindow}
          />

          <Toolbar
            isDetached={isDetached}
            showSidebar={panels.left}
            viewMode={viewMode}
            showFindReplace={showFindReplace}
            showGlobalSearch={showGlobalSearch}
            showKnowledgeBase={showKnowledgeBase}
            kbDocCount={kbStats?.docCount ?? 0}
            showTOC={panels.right}
            showTableStudio={showTableStudio}
            showFlowchartStudio={showFlowchartStudio}
            fontSize={fontSize}
            theme={theme}
            focusMode={focusMode}
            miniMode={pipMode}
            alwaysOnTop={alwaysOnTop}
            richCopyToast={richCopyToast}
            showPreferences={showPreferences}
            customTemplates={customTemplates}
            exportSkin={(preferences.exportSkin || 'apple') as ExportSkin}
            onToggleSidebar={() => dockLeft ? setShowSidebar((current) => !current) : toggleDrawer('sidebar')}
            onReattachMain={() => void reattachToMainWindow()}
            onCreateProject={createProject}
            onCreateFile={() => createFileInProject()}
            onCreateFromTemplate={createFileFromTemplate}
            onCreateFromCustomTemplate={createFileFromCustomTemplate}
            onSaveAsCustomTemplate={handleSaveAsCustomTemplate}
            onDeleteCustomTemplate={handleDeleteCustomTemplate}
            onOpenFolder={() => void handleOpenFolder()}
            onSetViewMode={setViewMode}
            onToggleFindReplace={() => showFindReplace ? closeFind() : requestFind()}
            onOpenGlobalSearch={() => setShowGlobalSearch(true)}
            onOpenKnowledgeBase={() => {
              setShowKnowledgeBase(true);
              void refreshKbMeta();
            }}
            onOpenCommandPalette={() => setPaletteInitialQuery('')}
            onOpenSlideMode={() => setShowSlideMode(true)}
            onToggleTOC={toggleOutline}
            onToggleTableStudio={() => showTableStudio ? setShowTableStudio(false) : loadTableFromDocument()}
            onToggleFlowchartStudio={() => showFlowchartStudio ? setShowFlowchartStudio(false) : handleContextOpenFlowchartStudio()}
            onAlignTable={handleAlignCurrentTable}
            onInsertCallout={handleInsertCallout}
            onInsertWikiLink={handleInsertWikiLink}
            onCheckLinks={() => setShowLinkCheck(true)}
            onDecreaseFontSize={() => setFontSize((s) => Math.max(10, s - 1))}
            onIncreaseFontSize={() => setFontSize((s) => Math.min(24, s + 1))}
            onSetTheme={setTheme}
            onOpenShortcuts={() => setShowShortcuts(true)}
            onToggleFocusMode={toggleFocusMode}
            onToggleMiniMode={() => void togglePipMode()}
            onToggleAlwaysOnTop={() => void toggleAlwaysOnTop()}
            onSetExportSkin={(skin) => void handlePatchPreferences({ exportSkin: skin })}
            onCopyRichText={() => void handleCopyRichText()}
            onExportPdf={() => void exportPdf()}
            onExportLongImage={() => void exportLongImage()}
            onExportHtml={() => void exportHtml()}
            onExportWord={exportToWord}
            onOpenPreferences={() => setShowPreferences(true)}
          />
        </>
      ) : null}

      {currentActiveFile?.missingPath && (
        <div className="external-change-banner" data-testid="missing-file-banner" role="alert">
          <div className="external-change-text" title={currentActiveFile.missingPath}>
            <strong>无法访问原文件</strong>
            <span>已保留“{currentActiveFile.name}”标签，恢复连接后可重试。</span>
          </div>
          <div className="external-change-actions">
            <button type="button" className="toolbar-btn" onClick={async () => {
              const path = currentActiveFile.missingPath!;
              const result = await window.electronAPI?.readFile?.(path);
              if (!result?.success || typeof result.content !== 'string') {
                setAutosaveState('error');
                setLastAutosaveLabel('仍然无法读取 ' + currentActiveFile.name);
                return;
              }
              const files = live.current.buildFilesWithCurrentSnapshot();
              const file = files.find(f => f.id === currentActiveFile.id);
              if (!file?.missingPath) return;
              if (files.some(f => f.path === path)) return openBatch([{ filePath: path, content: result.content }]);
              if (file.content && file.content !== result.content) reportConflict(path, result.content, result.mtimeMs);
              lastDiskSavedContentRef.current[path] = result.content;
              applySavedMetadata(file, path, file.content || result.content);
            }}>重试</button>
            <button type="button" className="toolbar-btn" onClick={() => {
              const file = buildFilesWithCurrentSnapshot()[activeFileIndex];
              if (file) void saveOne(file, 'as');
            }}>另存为</button>
          </div>
        </div>
      )}
      {/* External Disk Modification Conflict Banner */}
      {externalChangeNotice && (
        <div className="external-change-banner" data-testid="external-change-banner" role="alert">
          <div className="external-change-text">
            <strong>外部变更提醒：</strong>
            <span>文件“{getFileName(externalChangeNotice.filePath)}”已在磁盘上被其他程序修改，已暂停自动保存以免覆盖。</span>
          </div>
          <div className="external-change-actions">
            <button
              type="button"
              className="toolbar-btn primary-btn"
              data-testid="reload-external-file"
              onClick={reloadExternalChange}
            >
              重新加载磁盘版本
            </button>
            <button
              type="button"
              className="toolbar-btn"
              data-testid="keep-local-file"
              onClick={keepLocalAfterExternalChange}
            >
              保留本地内容
            </button>
          </div>
        </div>
      )}

      {showFindReplace && !pipMode && (
        <FindReplaceBar
          findText={findText}
          replaceText={replaceText}
          caseSensitive={findCaseSensitive}
          useRegex={findUseRegex}
          matchCount={findSearchState.matches.length}
          activeMatchIndex={activeFindMatchIndex}
          error={findSearchState.error}
          onChangeFind={setFindText}
          onChangeReplace={setReplaceText}
          onToggleCase={() => setFindCaseSensitive((v) => !v)}
          onToggleRegex={() => setFindUseRegex((v) => !v)}
          onStepMatch={stepFindMatch}
          onReplace={() => replaceSearch(false)}
          onReplaceAll={() => replaceSearch(true)}
          onClose={closeFind}
        />
      )}

      {/* Main Workspace */}
      <div className="editor-container">
        <div className={'workspace-layout' + (panels.drawer ? ' drawer-' + panels.drawer : '')}>
          {panels.drawer && <button type="button" aria-label="收起面板" className="panel-scrim" onClick={() => setDrawer(null)} />}
          {panels.left && !pipMode && !focusMode && !isDetached && (
            <>
              <Sidebar
                width={sidebarWidth}
                orderedProjects={orderedProjects}
                selectedProjectId={selectedProjectId}
                mountedFolders={mountedFolders}
                kbTags={kbTags}
                gitFiles={gitStatus.files}
                currentFilePath={currentFilePath}
                fileLookup={fileLookup}
                activeFileIndex={activeFileIndex}
                currentActiveFile={currentActiveFile}
                openedFileHistory={openedFileHistory}
                activeVersions={activeVersions}
                trashItems={trashItems}
                selectedTrashIds={selectedTrashIds}
                selectedTrashSet={selectedTrashSet}
                allTrashSelected={allTrashSelected}
                trashTick={trashTick}
                trashSelectAllRef={trashSelectAllRef}
                onCreateProject={createProject}
                onToggleProjectExpanded={toggleProjectExpanded}
                onSelectProject={setSelectedProjectId}
                onCreateFileInProject={createFileInProject}
                onMoveFileToProject={moveFileToProject}
                onOpenFolder={() => void handleOpenFolder()}
                onToggleMountedFolder={handleToggleMountedFolder}
                onRefreshMountedFolder={(p) => void handleRefreshMountedFolder(p)}
                onRemoveMountedFolder={handleRemoveMountedFolder}
                onOpenMountedFile={handleOpenMountedFile}
                onOpenDiskPath={(p) => void openDiskFilePath(p)}
                onSwitchToFileById={(id) => void switchToFileById(id)}
                onOpenContextMenu={setContextMenu}
                onOpenedHistoryClick={(record) => void switchToFileById(record.fileId, record)}
                onOpenVersionDialog={() => {
                  setShowVersionDialog(true);
                  setSelectedVersionId(activeVersions[0]?.id ?? null);
                  setCompareSelection({ left: null, right: null });
                  setCompareOnlyChanged(false);
                }}
                onToggleSelectAllTrash={toggleSelectAllTrash}
                onRestoreSelectedTrash={restoreSelectedTrashItems}
                onClearSelectedTrash={clearSelectedTrashItems}
                onToggleTrashSelection={toggleTrashSelection}
                onRestoreTrashItem={restoreTrashItem}
              />
              <div
                className="sidebar-resizer"
                role="separator"
                aria-label="调整侧栏宽度"
                aria-orientation="vertical"
                onMouseDown={startSidebarResize}
              />
            </>
          )}

          <div className="editor-workspace-column">
            {!pipMode && !focusMode && (
              <FrontMatterBar
                key={activeFileId}
                content={content}
                taskSource={tasks ?? deferredContent}
                onUpdateContent={(nextDoc) => {
                  setContent(nextDoc);
                  setOpenFiles((prev) =>
                    prev.map((f, idx) => (idx === activeFileIndex ? { ...f, content: nextDoc } : f))
                  );
                }}
                onJumpToLine={(lineNumber) => goToLine(lineNumber, 1)}
              />
            )}

            <div
              ref={editorLayoutRef}
              className={`editor-layout ${viewMode}`}
              style={
                viewMode === 'split'
                  ? { gridTemplateColumns: 'minmax(260px, ' + (splitPaneRatio * 100) + 'fr) 8px minmax(260px, ' + ((1 - splitPaneRatio) * 100) + 'fr)' }
                  : undefined
              }
            >
              <div className="editor-pane" hidden={viewMode === 'preview'} onBlur={flushPreview}>
                  <MarkdownEditor
                    ref={editorRef}
                    fileId={activeFileId}
                    value={content}
                    fontSize={fontSize}
                    showLineNumbers={preferences.showLineNumbers}
                    typewriterMode={typewriterMode}
                    searchMatches={findSearchState.matches}
                    activeSearchMatchIndex={activeFindMatchIndex}
                    wikiLinkCandidates={noteIndex.candidates}
                    getWikiHeadings={getWikiHeadings}
                    onFollowReference={followReference}
                    slashMenuOpen={Boolean(slashMenu && filteredSlashCommands.length > 0)}
                    onEditLink={setLinkDraft}
                    onChange={handleEditorChange}
                    onCursorChange={handleEditorCursor}
                    onPosition={cursor.move}
                    onSelectionStatsChange={cursor.select}
                    onHistoryChange={cursor.history}
                    onScroll={handleEditorScroll}
                    onSlashKeyDown={handleSlashKeyDown}
                    onRequestFind={requestFind}
                    onRequestPlainPaste={() => void handleContextPaste(true)}
                    onPasteImage={handlePasteImage}
                    onDropFiles={handleDropFiles}
                    onContextMenu={handleEditorContextMenu}
                  />
                {slashMenu && (
                  <div className="slash-menu" data-testid="slash-menu">
                    <div className="slash-menu-header">输入 `/` 快速插入</div>
                    {filteredSlashCommands.length > 0 ? (
                      filteredSlashCommands.map((command, index) => (
                        <button
                          key={command.id}
                          type="button"
                          data-testid={`slash-command-${command.id}`}
                          className={`slash-menu-item ${index === selectedSlashIndex ? 'active' : ''}`}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applySlashCommand(command);
                          }}
                        >
                          <span className="slash-menu-label">{command.label}</span>
                          <span className="slash-menu-description">{command.description}</span>
                        </button>
                      ))
                    ) : (
                      <div className="slash-menu-empty">没有匹配的插入项</div>
                    )}
                  </div>
                )}
              </div>

            {viewMode === 'split' && (
              <div
                className="split-resizer"
                role="separator"
                aria-label="调整编辑区和预览区宽度"
                aria-orientation="vertical"
                onMouseDown={startSplitResize}
              />
            )}

            {(viewMode === 'preview' || viewMode === 'split') && (
              <PreviewPane
                ref={previewHandleRef}
                fileId={activeFileId}
                markdownContent={deferredContent}
                pending={previewBusy}
                previewPaneRef={previewPaneRef}
                previewRef={previewRef}
                renderedHtml={renderedHtml}
                pipMode={pipMode}
                pipZoom={pipZoom}
                editable={previewEditable}
                mermaidRef={mermaidRef}
                mermaidInitRef={mermaidInitRef}
                onToggleEditable={handleTogglePreviewEditable}
                onEditLink={setLinkDraft}
                onDirectEdit={setContent}
                onOpenMermaidStudio={handleOpenMermaidStudioWithSource}
                onPasteImage={handlePasteImage}
                onDropFiles={handleDropFiles}
                onScroll={handlePreviewScroll}
                onClick={handlePreviewClick}
                onChange={handlePreviewChange}
                onDoubleClick={handlePreviewDoubleClick}
                onContextMenu={handlePreviewContextMenu}
              />
            )}
          </div>
          </div>

          {panels.right && !pipMode && !focusMode && (
            <OutlinePanel
              headings={headings}
              activeHeadingId={activeHeadingId}
              backlinks={backlinks}
              onSelectHeading={(heading) => { handleOutlineSelectHeading(heading); setDrawer(null); }}
              onSelectBacklink={(item) => {
                void switchToFileById(item.fileId);
                goToLine(item.line + 1, 1);
              }}
              onClose={toggleOutline}
            />
          )}
        </div>
      </div>

      {contextMenu && (
        <ContextMenu
          contextMenu={contextMenu}
          openFiles={openFiles}
          orderedProjects={orderedProjects}
          pinnedFileIdSet={pinnedFileIdSet}
          hasClosedTabs={closedTabs.length > 0}
          previewEditable={previewEditable}
          onClose={() => setContextMenu(null)}
          onSetMenu={setContextMenu}
          onRenameProject={renameProject}
          onCreateFileInProject={createFileInProject}
          onDeleteProject={deleteProject}
          onTogglePinTab={togglePinTab}
          onDetachFile={(file) => void detachFileToNewWindow(file)}
          onRenameFile={renameFile}
          onRevealInFinder={handleRevealInFinder}
          onCopyFilePath={handleCopyFilePath}
          onViewGitDiff={(file) => void openGitDiffForFile(file.path, file.name)}
          onSaveAllTabs={() => void saveAllTabs()}
          onReopenClosedTab={reopenClosedTab}
          onCloseOtherTabs={closeOtherTabs}
          onCloseTabsToRight={closeTabsToRight}
          onCloseTab={handleFileClose}
          onSwitchFile={handleFileSwitch}
          onMoveFileToProject={moveFileToProject}
          onMoveFileToTrash={moveFileToTrash}
          onCutSelection={() => void handleContextCut()}
          onCopySelection={(text) => void handleContextCopy(text)}
          onPasteClipboard={() => void handleContextPaste()}
          onPastePlainText={() => void handleContextPaste(true)}
          onSelectAllEditor={handleContextSelectAllEditor}
          onSelectAllPreview={handleContextSelectAllPreview}
          onCopyRichText={() => void handleCopyRichText()}
          onFindText={handleContextFindText}
          onApplyInlineFormat={(marker) => {
            if (contextMenu.type === 'preview' && previewEditable && previewHandleRef.current) {
              const kindMap: Record<string, 'bold' | 'italic' | 'code' | 'highlight' | 'strike'> = {
                '**': 'bold',
                '*': 'italic',
                '`': 'code',
                '==': 'highlight',
                '~~': 'strike',
              };
              const kind = kindMap[marker];
              if (kind) previewHandleRef.current.applyFormat(kind);
              return;
            }
            editorRef.current?.applyInlineFormat(marker);
          }}
          onApplyHeading={(level) => {
            if (contextMenu.type === 'preview' && previewEditable && previewHandleRef.current) {
              previewHandleRef.current.applyFormat(level === 3 ? 'h3' : 'h2');
              return;
            }
            editorRef.current?.applyHeading(level);
          }}
          onApplyLinkFormat={() => {
            if (contextMenu.type === 'preview' && previewEditable && previewHandleRef.current) {
              previewHandleRef.current.applyFormat('link');
              return;
            }
            editorRef.current?.applyLinkFormat();
          }}
          onOpenTableStudio={handleContextOpenTableStudio}
          onInsertQuickTable={handleContextInsertQuickTable}
          onAlignCurrentTable={handleAlignCurrentTable}
          onInsertCodeBlock={handleContextInsertCodeBlock}
          onFormatCurrentCodeBlock={handleFormatCurrentCodeBlock}
          onOpenFlowchartStudio={handleContextOpenFlowchartStudio}
          onInsertCallout={() => {
            if (contextMenu.type === 'preview' && previewEditable && previewHandleRef.current) {
              previewHandleRef.current.insertCallout('NOTE');
              return;
            }
            handleInsertCallout('NOTE');
          }}
          onInsertSnippet={(snippet) => {
            if (contextMenu.type === 'preview' && previewEditable && previewHandleRef.current) {
              previewHandleRef.current.insertSnippet(snippet);
              return;
            }
            if (viewMode === 'preview') setViewMode('split');
            insertAtSelection(snippet);
            editorRef.current?.focus();
          }}
          onExportPdf={() => void exportPdf()}
          onExportHtml={() => void exportHtml()}
          onExportWord={exportToWord}
          onExportLongImage={() => void exportLongImage()}
        />
      )}

      {showTableStudio && (
        <TableStudio
          tableGrid={tableGrid}
          tableSelection={tableSelection}
          onLoadFromDocument={loadTableFromDocument}
          onApply={applyTableToDocument}
          onClose={() => setShowTableStudio(false)}
          onAddRow={addTableRow}
          onRemoveRow={removeTableRow}
          onAddColumn={addTableColumn}
          onRemoveColumn={removeTableColumn}
          onReset={() => setTableGrid(createTableGrid(3, 3))}
          onCellChange={handleTableCellChange}
        />
      )}

      {showFlowchartStudio && (
        <FlowchartStudio
          source={flowchartSource}
          svg={flowchartSvg}
          error={flowchartError}
          onChangeSource={setFlowchartSource}
          onInsertSnippet={insertFlowchartSnippet}
          rendering={renderedChart !== flowchartSource}
          onEnlarge={() => setLightboxMedia({ svgMarkup: uniqueDiagramSvg(flowchartSvg), alt: '流程图预览' })}
          updating={!!diagramSelection}
          onInsertToDocument={applyDiagramToDocument}
          onExportSvg={() => exportSvg(flowchartSvg, 'flowchart.svg')}
          onClose={() => setShowFlowchartStudio(false)}
        />
      )}

      {linkDraft && <LinkEditor draft={linkDraft} onClose={() => setLinkDraft(null)} />}

      {dialogState && (
        <AppDialog
          dialogState={dialogState}
          inputValue={dialogInputValue}
          onChangeInput={setDialogInputValue}
          onClose={() => setDialogState(null)}
          onSubmit={submitDialog}
        />
      )}

      {showVersionDialog && (
        <VersionDialog
          currentActiveFile={currentActiveFile}
          activeVersions={activeVersions}
          selectedVersionId={selectedVersion?.id ?? null}
          selectedVersion={selectedVersion}
          compareSelection={compareSelection}
          leftCompareVersion={leftCompareVersion}
          rightCompareVersion={rightCompareVersion}
          visibleDiffRows={visibleDiffRows}
          compareOnlyChanged={compareOnlyChanged}
          onSelectVersion={setSelectedVersionId}
          onPickCompareLeft={(id) => {
            setSelectedVersionId(id);
            setCompareSelection((current) => ({ ...current, left: id }));
          }}
          onPickCompareRight={(id) => {
            setSelectedVersionId(id);
            setCompareSelection((current) => ({ ...current, right: id }));
          }}
          onToggleCompareOnlyChanged={setCompareOnlyChanged}
          onClearCompare={() => setCompareSelection({ left: null, right: null })}
          onApplyVersion={applyVersionToFile}
          onClearAllVersions={clearActiveFileVersions}
          onClose={() => setShowVersionDialog(false)}
        />
      )}

      {showGlobalSearch && (
        <GlobalSearchModal
          openFiles={buildFilesWithCurrentSnapshot()}
          openedFileHistory={openedFileHistory}
          mountedFolders={mountedFolders}
          onSelectHit={(hit, q, lineNumber) => void handleGlobalSearchSelect(hit, q, lineNumber)}
          onClose={() => setShowGlobalSearch(false)}
        />
      )}

      {showPreferences && (
        <PreferencesModal
          preferences={preferences}
          activeContents={[
            ...buildFilesWithCurrentSnapshot().map(f => f.content),
            ...closedTabs.map(f => f.content),
            ...trashItems.map(item => item.file.content),
          ]}
          onSavePreferences={handleSavePreferences}
          onClose={() => setShowPreferences(false)}
        />
      )}

      {showKnowledgeBase && (
        <KnowledgeBaseModal
          stats={kbStats}
          tags={kbTags}
          indexing={kbIndexing}
          preferences={preferences}
          onUpdatePreferences={handlePatchPreferences}
          onReindex={() => reindexKnowledgeBase(true)}
          onRefreshMeta={refreshKbMeta}
          onOpenDoc={(fp, line) => {
            void openDiskFilePath(fp).then(() => {
              if (line && line > 0) {
                window.setTimeout(() => editorRef.current?.scrollToLine(line), 80);
              }
            });
          }}
          onClose={() => setShowKnowledgeBase(false)}
        />
      )}

      {gitDiffState && (
        <GitDiffModal
          fileName={gitDiffState.fileName}
          filePath={gitDiffState.filePath}
          branch={gitDiffState.branch}
          diff={gitDiffState.diff}
          error={gitDiffState.error}
          onRefreshDiff={async () => {
            await openGitDiffForFile(gitDiffState.filePath, gitDiffState.fileName);
            void refreshGitStatus();
          }}
          onFileRestored={(nextContent, mtimeMs) => {
            acceptGitUpdate(gitDiffState.filePath, nextContent, mtimeMs);
            setLastAutosaveLabel('已更新 Git 工作区文件');
          }}
          onClose={() => setGitDiffState(null)}
        />
      )}

      {linkNotice && <div className="link-notice" role="status" onClick={() => setLinkNotice('')}>{linkNotice}</div>}
      {showLinkCheck && (
        <LinkCheckDialog fileId={activeFileId} snapshot={buildFilesWithCurrentSnapshot} index={noteIndex}
          onGoToLine={goToLine} onClose={() => setShowLinkCheck(false)} />
      )}
      {paletteInitialQuery !== null && (
        <CommandPaletteModal
          initialQuery={paletteInitialQuery}
          source={content}
          onGoToLine={goToLine}
          openFiles={buildFilesWithCurrentSnapshot()}
          openedFileHistory={openedFileHistory}
          mountedFolders={mountedFolders}
          headings={headings}
          commands={paletteCommands}
          onClose={() => setPaletteInitialQuery(null)}
          onSelectOpenFile={(idx) => handleFileSwitch(idx)}
          onSelectDiskFile={(fp) => void openDiskFilePath(fp)}
          onSelectHeading={handleOutlineSelectHeading}
        />
      )}

      {showSlideMode && (
        <SlideModeModal
          title={currentActiveFile?.name || '演示文稿'}
          content={content}
          currentFilePath={currentFilePath}
          mermaidRef={mermaidRef}
          mermaidInitRef={mermaidInitRef}
          onClose={() => setShowSlideMode(false)}
        />
      )}

      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}

      {lightboxMedia && (
        <ImageLightbox
          src={lightboxMedia.src}
          svgMarkup={lightboxMedia.svgMarkup}
          alt={lightboxMedia.alt}
          onClose={() => setLightboxMedia(null)}
        />
      )}

      {!pipMode && !focusMode && (
        <StatusBar
          autosaveState={autosaveState}
          lastAutosaveLabel={lastAutosaveLabel}
          autosaveEnabled={preferences.autosaveEnabled}
          currentFilePath={currentFilePath}
          gitFileStatus={currentGitFileStatus}
          gitBranch={currentGitBranch}
          words={docStats.words}
          lines={docStats.lines}
          cursor={cursor}
          viewMode={viewMode}
          onGoToLine={() => setPaletteInitialQuery(':')}
          onOpenGitDiff={() => {
            if (currentFilePath) {
              void openGitDiffForFile(currentFilePath, currentActiveFile?.name);
              void refreshGitStatus();
            }
          }}
        />
      )}
    </div>
  );
}

export default App;

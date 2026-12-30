const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, screen, shell } = require('electron');
const { execFile } = require('child_process');
const crypto = require('crypto');
const os = require('os');
const { fileURLToPath } = require('node:url');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
// Use the same persistence code from the desktop and the stand-alone MCP server.
const storageDir = fs.existsSync(path.join(__dirname, 'kb.js')) ? __dirname : path.join(process.resourcesPath, 'mcp');
const { LocalKnowledgeBase } = require(path.join(storageDir, 'kb.js'));
const { moveDocument, readDocument, hydrateDocument, saveDocument, serialized, unusedDraftImages, readWorkspace,
  mapDestinations, encodeSegment, markdownFileUrl, relocateLinks } =
  require(path.join(storageDir, 'documents.js'));
const folderWatchers = new Map();
const folderSubscribers = new Map();
const folderWatchTimers = new Map();
const diskSearchCache = new Map();
const MAX_DISK_SEARCH_CACHE = 600;
const DISK_SEARCH_BYTES = 24 * 1024 * 1024;
let searchBytes = 0;
const searchGeneration = new WeakMap();
let knowledgeBase = null;

function getKnowledgeBase() {
  if (!knowledgeBase) {
    const dbPath = path.join(app.getPath('userData'), 'knowledge-base.sqlite');
    knowledgeBase = new LocalKnowledgeBase(dbPath);
    knowledgeBase.open();
  }
  return knowledgeBase;
}

function getMcpServerScriptPath() {
  if (app.isPackaged) {
    const packagedPath = path.join(process.resourcesPath, 'mcp', 'server.js');
    if (fs.existsSync(packagedPath)) return packagedPath;
  }
  return path.join(__dirname, '..', 'mcp', 'server.js');
}

function runGitCommand(args, cwd, timeoutMs = 4000) {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            stdout: String(stdout || ''),
            stderr: String(stderr || err.message || ''),
          });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

let mainWindow = null;
const pendingFilePaths = new Set();
const allWindows = new Set();
const windowMeta = new Map();
const detachedPayloads = new Map();

const gotSingleInstanceLock = app.requestSingleInstanceLock();
const INVALID_PATH_CHARS = /[<>:"/\\|?*\u0000-\u001F]/g;
const MAX_VERSIONS_PER_FILE = 20;
const MAX_VERSIONS_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_VERSION_AGE_MS = 60 * 24 * 60 * 60 * 1000;
const SKIP_SCAN_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'target',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  'release',
  'Library',
]);

function getPreferencesPath() {
  return path.join(app.getPath('userData'), 'preferences.json');
}

function readPreferences() {
  const defaults = {
    defaultLibraryDir: path.join(app.getPath('documents'), 'MD Editor'),
    autosaveEnabled: true,
    autosaveDelayMs: 1200,
    showLineNumbers: false,
    defaultPipZoom: 0.78,
    kbExtraFolders: [],
    kbMcpAllowWrite: false,
    kbEmbedding: {
      enabled: false,
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434',
      model: 'nomic-embed-text',
      apiKey: '',
    },
    exportSkin: 'apple',
    imageStorageMode: 'doc-assets',
    imageCustomDir: '',
  };
  try {
    const p = getPreferencesPath();
    if (!fs.existsSync(p)) return defaults;
    const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
    return {
      ...defaults,
      ...(raw && typeof raw === 'object' ? raw : {}),
      kbExtraFolders: Array.isArray(raw?.kbExtraFolders) ? raw.kbExtraFolders.filter(Boolean) : [],
      kbEmbedding: {
        ...defaults.kbEmbedding,
        ...(raw?.kbEmbedding && typeof raw.kbEmbedding === 'object' ? raw.kbEmbedding : {}),
      },
    };
  } catch {
    return defaults;
  }
}

function getTemplatesDir() {
  const dir = path.join(app.getPath('userData'), 'templates');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getMcpClientTargets() {
  const home = os.homedir();
  const targets = [
    {
      id: 'antigravity',
      name: 'Antigravity',
      format: 'json',
      configPath: path.join(home, '.gemini', 'antigravity', 'mcp_config.json'),
    },
    {
      id: 'cursor',
      name: 'Cursor',
      format: 'json',
      configPath: path.join(home, '.cursor', 'mcp.json'),
    },
    {
      id: 'claude',
      name: 'Claude Desktop',
      format: 'json',
      configPath:
        process.platform === 'darwin'
          ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
          : path.join(app.getPath('appData'), 'Claude', 'claude_desktop_config.json'),
    },
    {
      id: 'codex',
      name: 'Codex CLI',
      format: 'toml',
      configPath: path.join(home, '.codex', 'config.toml'),
    },
  ];
  return targets;
}

function getDefaultLibraryDir() {
  const prefs = readPreferences();
  const dir = prefs.defaultLibraryDir || path.join(app.getPath('documents'), 'MD Editor');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getSessionStorePath(slot = 0) {
  return path.join(app.getPath('userData'), 'session-store' + (slot ? '-' + slot : '') + '.json');
}

function nextWorkspaceSlot() {
  const used = new Set(Array.from(windowMeta.values()).filter(m => !m.isDetached).map(m => m.slot));
  let slot = 0;
  while (used.has(slot)) slot++;
  return slot;
}

function recoveryDir(slot) {
  return path.join(app.getPath('userData'), 'window-drafts', String(slot));
}

function getVersionsDir() {
  const dir = path.join(app.getPath('userData'), 'versions');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getPastedAssetsDir() {
  const dir = path.join(app.getPath('userData'), 'pasted-assets');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function storeImage(target, buffer, ext) {
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  await fsp.mkdir(target.assetsDir, { recursive: true });
  // Never replace an existing attachment or rely on a short hash alone.
  for (const length of [10, 20, 64]) {
    const name = 'img-' + hash.slice(0, length) + '.' + ext;
    const absolutePath = path.join(target.assetsDir, name);
    const markdownPath = target.useFileUri ? markdownFileUrl(absolutePath) : target.markdownPrefix + '/' + name;
    const ready = await serialized(absolutePath, async () => {
      try {
        await fsp.writeFile(absolutePath, buffer, { flag: 'wx', flush: true });
        return true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const stat = await fsp.lstat(absolutePath);
        return stat.isFile() && stat.size === buffer.length && (await fsp.readFile(absolutePath)).equals(buffer);
      }
    });
    if (ready) return { absolutePath, markdownPath };
  }
  throw new Error('图片文件名冲突，未覆盖原图');
}

function resolveImageTargetForDocument(docPath, prefs) {
  const mode = (prefs && prefs.imageStorageMode) || 'doc-assets';
  const docDir = path.dirname(docPath);

  if (mode === 'shared-assets') {
    return {
      assetsDir: path.join(docDir, 'assets'),
      markdownPrefix: 'assets',
      useFileUri: false,
    };
  }

  if (mode === 'custom-dir' && prefs && prefs.imageCustomDir && String(prefs.imageCustomDir).trim()) {
    const customDir = path.resolve(String(prefs.imageCustomDir).trim());
    const rel = path.relative(docDir, customDir).replaceAll('\\', '/');
    const canUseRelative = rel && !rel.startsWith('..') && !path.isAbsolute(rel);
    return {
      assetsDir: customDir,
      markdownPrefix: canUseRelative ? rel.split('/').map(encodeSegment).join('/') : null,
      useFileUri: !canUseRelative,
    };
  }

  // Default: isolated per-document folder `./<docName>.assets/`
  const docBase = path.basename(docPath, path.extname(docPath)) || 'untitled';
  const folderName = `${docBase}.assets`;
  return {
    assetsDir: path.join(docDir, folderName),
    markdownPrefix: encodeSegment(folderName),
    useFileUri: false,
  };
}

async function migrateDraftImagesForDocument(content, targetDocPath) {
  if (!content || !targetDocPath) return { content, migratedCount: 0 };
  if (!content.includes('pasted-assets')) return { content, migratedCount: 0 };
  const pastedDir = getPastedAssetsDir();
  const target = resolveImageTargetForDocument(targetDocPath, readPreferences());
  const images = new Map();
  mapDestinations(content, uri => {
    if (!uri.startsWith('file://') || !uri.includes('pasted-assets')) return;
    try {
      const image = fileURLToPath(uri);
      if (path.dirname(image) === pastedDir && /\.(?:png|jpe?g|gif|webp|svg)$/i.test(image)) images.set(uri, image);
    } catch { /* Not a local file URL. */ }
  });
  const changed = new Map();
  for (const [uri, image] of images) {
    try {
      const ext = path.extname(image).slice(1).toLowerCase();
      const { markdownPath } = await storeImage(target, await fsp.readFile(image), ext);
      changed.set(uri, markdownPath);
    } catch { /* Keep the original link if the image is unavailable. */ }
  }
  return {
    content: changed.size ? mapDestinations(content, uri => changed.get(uri)) : content,
    migratedCount: changed.size,
  };
}

function getVersionFilePath(fileId) {
  const safeId = String(fileId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(getVersionsDir(), `${safeId}.json`);
}

function sanitizeFsName(name, fallback = 'untitled') {
  const normalized = String(name || '')
    .trim()
    .replace(INVALID_PATH_CHARS, '-')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/, '');
  return normalized || fallback;
}

function ensureMarkdownFileName(fileName, fallback = 'untitled.md') {
  const sanitized = sanitizeFsName(fileName, fallback.replace(/\.md$/i, ''));
  return path.extname(sanitized) ? sanitized : `${sanitized}.md`;
}

function ensureUniqueDirectoryPath(targetPath) {
  if (!fs.existsSync(targetPath)) return targetPath;
  let counter = 2;
  while (true) {
    const candidate = `${targetPath} ${counter}`;
    if (!fs.existsSync(candidate)) return candidate;
    counter += 1;
  }
}

function ensureUniqueFilePath(targetPath) {
  if (!fs.existsSync(targetPath)) return targetPath;
  const parsed = path.parse(targetPath);
  let counter = 2;
  while (true) {
    const candidate = path.join(parsed.dir, `${parsed.name} ${counter}${parsed.ext}`);
    if (!fs.existsSync(candidate)) return candidate;
    counter += 1;
  }
}

function renameWithFallback(sourcePath, targetPath) {
  try {
    fs.renameSync(sourcePath, targetPath);
  } catch (error) {
    if (error && error.code === 'EXDEV') {
      fs.copyFileSync(sourcePath, targetPath);
      fs.unlinkSync(sourcePath);
      return;
    }
    throw error;
  }
}

async function atomicWriteJsonAsync(filePath, data) {
  return serialized(filePath, async () => {
    const tmpPath = filePath + '.' + crypto.randomUUID() + '.tmp';
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    try {
      await fsp.writeFile(tmpPath, JSON.stringify(data), { flag: 'wx', flush: true, mode: 0o600 });
      await fsp.rename(tmpPath, filePath);
    } catch (error) {
      await fsp.unlink(tmpPath).catch(() => undefined);
      throw error;
    }
  });
}

function atomicWriteJson(filePath, data) {
  const tmpPath = `${filePath}.tmp`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf-8');
  renameWithFallback(tmpPath, filePath);
}

function pruneVersionStorage() {
  try {
    const dir = getVersionsDir();
    const now = Date.now();
    const entries = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const fullPath = path.join(dir, name);
        const stat = fs.statSync(fullPath);
        return { fullPath, size: stat.size, mtimeMs: stat.mtimeMs };
      });

    let totalBytes = 0;
    const survivors = [];
    for (const entry of entries) {
      if (now - entry.mtimeMs > MAX_VERSION_AGE_MS) {
        try {
          fs.unlinkSync(entry.fullPath);
        } catch {
          // ignore
        }
      } else {
        totalBytes += entry.size;
        survivors.push(entry);
      }
    }

    if (totalBytes <= MAX_VERSIONS_TOTAL_BYTES) return;
    survivors.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const entry of survivors) {
      if (totalBytes <= MAX_VERSIONS_TOTAL_BYTES) break;
      try {
        fs.unlinkSync(entry.fullPath);
        totalBytes -= entry.size;
      } catch {
        // ignore
      }
    }
  } catch (error) {
    console.error('Failed to prune version storage:', error);
  }
}

async function scanMarkdownFolderAsync(rootDir, maxFiles = 1200) {
  const files = [];
  const walk = async (dir, depth) => {
    if (depth > 8 || files.length >= maxFiles) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });
    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_SCAN_DIRS.has(entry.name)) continue;
        await walk(fullPath, depth + 1);
      } else if (entry.isFile() && /\.(?:md|markdown|mdx)$/i.test(entry.name)) {
        files.push({
          name: entry.name,
          path: fullPath,
          relativePath: path.relative(rootDir, fullPath).replaceAll('\\', '/'),
        });
      }
    }
  };
  await walk(rootDir, 0);
  return files;
}

function getCachedDiskEntry(filePath, mtimeMs, size) {
  const hit = diskSearchCache.get(filePath);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) {
    diskSearchCache.delete(filePath);
    diskSearchCache.set(filePath, hit);
    return hit;
  }
  return null;
}

function setCachedDiskEntry(filePath, entry) {
  const evict = key => {
    const old = diskSearchCache.get(key);
    if (old) searchBytes -= old.weight;
    diskSearchCache.delete(key);
  };
  evict(filePath);
  entry.weight = (entry.content.length + entry.lowerHaystack.length + filePath.length) * 2;
  if (entry.weight > DISK_SEARCH_BYTES) return;
  while (diskSearchCache.size >= MAX_DISK_SEARCH_CACHE || searchBytes + entry.weight > DISK_SEARCH_BYTES) {
    evict(diskSearchCache.keys().next().value);
  }
  searchBytes += entry.weight;
  diskSearchCache.set(filePath, entry);
}

function stopWatchingFolder(folderPath, senderId) {
  const subscribers = folderSubscribers.get(folderPath);
  if (senderId && subscribers) {
    subscribers.delete(senderId);
    if (subscribers.size) return;
  }
  folderSubscribers.delete(folderPath);
  const watcher = folderWatchers.get(folderPath);
  if (watcher) {
    try {
      watcher.close();
    } catch {
      // ignore
    }
    folderWatchers.delete(folderPath);
  }
  const timer = folderWatchTimers.get(folderPath);
  if (timer) {
    clearTimeout(timer);
    folderWatchTimers.delete(folderPath);
  }
}

function startWatchingFolder(folderPath, senderId) {
  if (!folderPath || !fs.existsSync(folderPath)) return;
  const subscribers = folderSubscribers.get(folderPath) || new Set();
  subscribers.add(senderId);
  folderSubscribers.set(folderPath, subscribers);
  if (folderWatchers.has(folderPath)) return;
  const changed = new Set();
  let rescan = false;
  try {
    const watcher = fs.watch(folderPath, { recursive: process.platform === 'darwin' || process.platform === 'win32' }, (type, name) => {
      const file = String(name || '');
      if (/(?:^|[\\/])(?:\.|node_modules(?:[\\/]|$)|dist(?:[\\/]|$)|build(?:[\\/]|$)|release(?:[\\/]|$))/.test(file)) return;
      const markdown = /\.(?:md|markdown|mdx)$/i.test(file);
      if (markdown) changed.add(path.join(folderPath, file));
      else if (file && (type === 'change' || /\.(?:jpe?g|png|svg|gif|webp|bmp|avif|tmp)$/i.test(file))) return;
      if (!file || type === 'rename') rescan = true;

      clearTimeout(folderWatchTimers.get(folderPath));
      const timer = setTimeout(async () => {
        folderWatchTimers.delete(folderPath);
        if (!fs.existsSync(folderPath)) return;
        const changes = [...changed];
        const structural = rescan;
        changed.clear();
        rescan = false;
        const files = structural ? await scanMarkdownFolderAsync(folderPath) : null;
        try {
          const kb = getKnowledgeBase();
          for (const fp of changes) {
            if (fs.existsSync(fp)) await kb.indexFileFromDisk(fp, folderPath);
            else kb.removeDocument(fp);
          }
          if (structural && !changes.length) await kb.indexSources({ folders: [folderPath], pruneMissing: true });
        } catch {
          // Folder changes must remain visible even while the optional index is unavailable.
        }
        if (!files || folderWatchers.get(folderPath) !== watcher) return;
        for (const win of allWindows) {
          if (!win.isDestroyed() && subscribers.has(win.webContents.id)) {
            win.webContents.send('folder-updated', { path: folderPath, files });
          }
        }
      }, 350);
      folderWatchTimers.set(folderPath, timer);
    });
    watcher.on('error', () => stopWatchingFolder(folderPath));
    folderWatchers.set(folderPath, watcher);
  } catch {
    folderSubscribers.delete(folderPath);
  }
}

async function saveExport(win, html, filename, ext) {
  const current = getMeta(win)?.currentFilePath;
  const name = filename || (current ? path.parse(current).name : 'document');
  const png = ext === 'png';
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.join(getDefaultLibraryDir(), name.endsWith('.' + ext) ? name : name + '.' + ext),
    filters: [{ name: png ? 'PNG 长图' : 'PDF 文档', extensions: [ext] }],
  });
  if (result.canceled || !result.filePath) return { success: false, canceled: true };
  return require('./export').exportDocumentToFile(result.filePath, html, png, win.webContents);
}

function getWindowFromEvent(event) {
  const win = event?.sender ? BrowserWindow.fromWebContents(event.sender) : null;
  return win && !win.isDestroyed() ? win : getActiveWindow();
}

function getActiveWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  for (const win of allWindows) {
    if (!win.isDestroyed()) return win;
  }
  return null;
}

function ensureMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  return createEditorWindow();
}

function getMeta(win) {
  if (!win || win.isDestroyed()) return null;
  const id = win.webContents.id;
  if (!windowMeta.has(id)) {
    windowMeta.set(id, {
      currentFilePath: null,
      isDetached: false,
      fileId: null,
      compactMode: false,
      pipMode: false,
      prevBounds: null,
      prevAlwaysOnTop: false,
    });
  }
  return windowMeta.get(id);
}

function updateTrackedFilePath(oldPath, newPath, sender, folder = false, updatedContent) {
  for (const win of allWindows) {
    if (win.isDestroyed() || win.webContents === sender) continue;
    const meta = getMeta(win);
    const notify = () => win.webContents.send('workspace-path-changed', { oldPath, newPath, folder, updatedContent });
    if (meta.ready) notify();
    else (meta.pendingActions ??= []).push(notify);
  }
  for (const meta of windowMeta.values()) {
    if (!meta.currentFilePath) continue;
    if (meta.currentFilePath === oldPath) {
      meta.currentFilePath = newPath;
      continue;
    }
    const prefix = `${oldPath}${path.sep}`;
    if (meta.currentFilePath.startsWith(prefix)) {
      meta.currentFilePath = path.join(newPath, meta.currentFilePath.slice(prefix.length));
    }
  }
}

function getFilePathsFromArgv(argv, cwd = process.cwd()) {
  const paths = new Set();
  for (const arg of argv) {
    if (!arg || arg.startsWith('-')) continue;
    try {
      const file = path.resolve(cwd || process.cwd(), arg);
      if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) paths.add(file);
    } catch {
      // A stale or inaccessible Finder item must not block other files.
    }
  }
  return [...paths];
}

function sendFileToWindow(win, filePath) {
  if (!win || win.isDestroyed() || !filePath) return;
  const meta = getMeta(win);
  if (!meta.ready) {
    (meta.pendingActions ??= []).push(() => sendFileToWindow(win, filePath));
    return;
  }
  // Preserve multi-selection order without blocking the main thread on disk.
  meta.openQueue = (meta.openQueue ?? Promise.resolve()).then(async () => {
    if (win.isDestroyed()) return;
    const [content, stat] = await Promise.all([readDocument(filePath), fsp.stat(filePath)]);
    if (win.isDestroyed()) return;
    if (!meta.ready) return sendFileToWindow(win, filePath);
    meta.currentFilePath = filePath;
    try { app.addRecentDocument(filePath); } catch { /* unsupported platform */ }
    win.webContents.send('file-opened', { filePath, content, mtimeMs: stat.mtimeMs });
    win.setTitle(path.basename(filePath) + ' - MD Editor');
    try {
      getKnowledgeBase().upsertDocument({ filePath, content, mtimeMs: stat.mtimeMs, sizeBytes: stat.size });
    } catch { /* opening is independent of indexing */ }
  }).catch(error => {
    if (!win.isDestroyed()) dialog.showErrorBox('打开文件失败', filePath + '\n\n' + error.message);
  });
}

function openFilePath(filePath) {
  if (!filePath) return;
  if (!app.isReady()) {
    pendingFilePaths.add(filePath);
    return;
  }
  sendFileToWindow(ensureMainWindow(), filePath);
}

function applyPinState(win, enabled) {
  if (!win || win.isDestroyed()) return false;
  const flag = Boolean(enabled);
  win.setAlwaysOnTop(flag, flag ? 'floating' : 'normal');
  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(flag, { visibleOnFullScreen: true });
  }
  return win.isAlwaysOnTop();
}

function toggleMaximizeWindow(win) {
  if (!win || win.isDestroyed()) return { success: false, maximized: false };
  const meta = getMeta(win);
  if (meta && meta.pipMode) {
    return { success: false, maximized: false };
  }
  if (meta && meta.lastNativeZoomAt && Date.now() - meta.lastNativeZoomAt < 300) {
    return { success: true, maximized: win.isMaximized() };
  }
  if (win.isFullScreen()) {
    win.setFullScreen(false);
    return { success: true, maximized: false };
  }

  const currentBounds = win.getBounds();
  const display = screen.getDisplayMatching(currentBounds);
  const workArea = display.workArea;

  const fillsWorkArea =
    win.isMaximized() ||
    (Math.abs(currentBounds.x - workArea.x) <= 8 &&
      Math.abs(currentBounds.y - workArea.y) <= 8 &&
      Math.abs(currentBounds.width - workArea.width) <= 16 &&
      Math.abs(currentBounds.height - workArea.height) <= 16);

  if (fillsWorkArea) {
    if (meta && meta.preMaximizeBounds) {
      win.setBounds(meta.preMaximizeBounds, true);
      meta.preMaximizeBounds = null;
    } else if (win.isMaximized()) {
      win.unmaximize();
    } else {
      const w = Math.min(1280, Math.max(860, workArea.width - 120));
      const h = Math.min(820, Math.max(640, workArea.height - 100));
      win.setBounds(
        {
          x: Math.round(workArea.x + (workArea.width - w) / 2),
          y: Math.round(workArea.y + (workArea.height - h) / 2),
          width: w,
          height: h,
        },
        true
      );
    }
    return { success: true, maximized: false };
  }

  if (meta) {
    meta.preMaximizeBounds = { ...currentBounds };
  }
  win.setBounds({ ...workArea }, true);
  return { success: true, maximized: true };
}

function applyCompactMode(win, enabled) {
  const meta = getMeta(win);
  if (!win || !meta) return;

  if (enabled && meta.pipMode) {
    applyPipMode(win, false);
  }

  meta.compactMode = Boolean(enabled);
  if (meta.compactMode) {
    if (!meta.prevBounds) meta.prevBounds = win.getBounds();
    win.setMinimumSize(360, 320);
    win.setSize(420, 520);
    win.center();
    return;
  }

  win.setMinimumSize(800, 600);
  if (meta.prevBounds) {
    win.setBounds(meta.prevBounds);
    meta.prevBounds = null;
  } else {
    win.setSize(1280, 820);
    win.center();
  }
}

function applyPipMode(win, enabled) {
  const meta = getMeta(win);
  if (!win || !meta) return;

  const nextEnabled = Boolean(enabled);
  if (nextEnabled === meta.pipMode) return;

  if (nextEnabled) {
    meta.compactMode = false;
    meta.prevBounds = win.getBounds();
    meta.prevAlwaysOnTop = win.isAlwaysOnTop();
    meta.pipMode = true;

    win.setMinimumSize(320, 260);
    win.setSize(460, 580);
    applyPinState(win, true);
    return;
  }

  meta.pipMode = false;
  win.setOpacity(1);
  win.setMinimumSize(meta.isDetached ? 520 : 800, meta.isDetached ? 420 : 600);
  applyPinState(win, meta.prevAlwaysOnTop);
  if (meta.prevBounds) {
    win.setBounds(meta.prevBounds);
    meta.prevBounds = null;
  } else {
    win.setSize(meta.isDetached ? 920 : 1280, meta.isDetached ? 680 : 820);
  }
}

function createEditorWindow(options = {}) {
  const isDetached = Boolean(options.detached);
  const slot = isDetached ? options.slot ?? 0 : nextWorkspaceSlot();
  const windowKey = options.windowKey || null;

  const win = new BrowserWindow({
    width: options.width || (isDetached ? 920 : 1280),
    height: options.height || (isDetached ? 680 : 820),
    x: typeof options.x === 'number' ? Math.round(options.x) : undefined,
    y: typeof options.y === 'number' ? Math.round(options.y) : undefined,
    minWidth: isDetached ? 460 : 800,
    minHeight: isDetached ? 360 : 600,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 12 },
    backgroundColor: '#ffffff',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  allWindows.add(win);
  const meta = getMeta(win);
  meta.slot = slot;
  meta.windowKey = windowKey;
  meta.isDetached = isDetached;
  meta.fileId = options.fileId || null;
  meta.currentFilePath = options.filePath || null;

  if (!isDetached && !mainWindow) {
    mainWindow = win;
  }

  if (options.title) {
    win.setTitle(`${options.title} - MD Editor`);
  }

  const isDev = process.argv.includes('--dev');
  const query = isDetached && windowKey ? { detached: '1', windowKey } : slot ? { workspace: String(slot) } : undefined;

  if (isDev) {
    const queryStr = query ? '?' + new URLSearchParams(query) : '';
    win.loadURL(`http://localhost:3000${queryStr}`);
    if (!isDetached) win.webContents.openDevTools();
  } else {
    const indexPath = path.join(__dirname, '../dist/index.html');
    win.loadFile(indexPath, query ? { query } : undefined);
  }

  win.webContents.on('did-start-loading', () => { meta.ready = false; });

  win.on('focus', () => {
    if (!win.isDestroyed() && !win.webContents.isLoading()) {
      win.webContents.send('window-focused');
    }
  });

  win.on('maximize', () => {
    const m = getMeta(win);
    if (m) m.lastNativeZoomAt = Date.now();
  });

  win.on('unmaximize', () => {
    const m = getMeta(win);
    if (m) m.lastNativeZoomAt = Date.now();
  });

  const wcId = win.webContents.id;
  win.on('closed', () => {
    for (const folder of folderSubscribers.keys()) stopWatchingFolder(folder, wcId);
    allWindows.delete(win);
    windowMeta.delete(wcId);
    if (windowKey) detachedPayloads.delete(windowKey);
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  return win;
}

// Wait until React has hydrated the session and subscribed to IPC before forwarding Finder opens.
ipcMain.on('editor-ready', (event) => {
  const win = getWindowFromEvent(event);
  if (!win) return;
  const meta = getMeta(win);
  meta.ready = true;
  for (const action of meta.pendingActions || []) action();
  meta.pendingActions = [];
  if (win === mainWindow) {
    const paths = Array.from(pendingFilePaths);
    pendingFilePaths.clear();
    for (const filePath of paths) sendFileToWindow(win, filePath);
  }
});

function sendToFocusedOrMain(channel, payload) {
  const win = getActiveWindow() || ensureMainWindow();
  const meta = getMeta(win);
  if (!meta.ready) {
    (meta.pendingActions ??= []).push(() => {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    });
    return;
  }
  win.webContents.send(channel, payload);
}

function createMenu() {
  const template = [
    {
      label: 'MD Editor',
      submenu: [
        { role: 'about', label: '关于 MD Editor' },
        { type: 'separator' },
        {
          label: '偏好设置...',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendToFocusedOrMain('menu-open-preferences'),
        },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 MD Editor' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出 MD Editor' },
      ],
    },
    {
      label: '文件',
      submenu: [
        {
          label: '新建文档',
          accelerator: 'CmdOrCtrl+N',
          click: () => sendToFocusedOrMain('menu-new-file'),
        },
        {
          label: '新建窗口',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => createEditorWindow({ detached: false }),
        },
        { type: 'separator' },
        {
          label: '打开文件...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const win = getActiveWindow() || ensureMainWindow();
            const result = await dialog.showOpenDialog(win, {
              defaultPath: getDefaultLibraryDir(),
              properties: ['openFile', 'multiSelections'],
              filters: [
                { name: 'Markdown 文档', extensions: ['md', 'markdown', 'mdx', 'txt'] },
                { name: '所有文件', extensions: ['*'] },
              ],
            });
            if (!result.canceled && result.filePaths.length > 0) {
              for (const filePath of result.filePaths) sendFileToWindow(win, filePath);
            }
          },
        },
        {
          label: '打开文件夹...',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: async () => {
            const active = getActiveWindow();
            const win = active && !getMeta(active)?.isDetached ? active : ensureMainWindow();
            const result = await dialog.showOpenDialog(win, {
              defaultPath: app.getPath('documents'),
              properties: ['openDirectory'],
            });
            if (!result.canceled && result.filePaths.length > 0) {
              const folderPath = result.filePaths[0];
              const files = await scanMarkdownFolderAsync(folderPath);
              win.webContents.send('folder-mounted', {
                path: folderPath,
                name: path.basename(folderPath),
                files,
              });
            }
          },
        },
        { type: 'separator' },
        {
          label: '重新打开刚关闭的标签',
          accelerator: 'CmdOrCtrl+Shift+T',
          click: () => sendToFocusedOrMain('menu-reopen-closed-tab'),
        },
        { type: 'separator' },
        {
          label: '保存',
          accelerator: 'CmdOrCtrl+S',
          click: () => sendToFocusedOrMain('menu-save-file'),
        },
        {
          label: '另存为...',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => sendToFocusedOrMain('menu-save-as-file'),
        },
        { type: 'separator' },
        {
          label: '导出',
          submenu: [
            {
              label: '导出为 PDF...',
              accelerator: 'CmdOrCtrl+Shift+E',
              click: () => sendToFocusedOrMain('menu-export-pdf'),
            },
            {
              label: '导出为高清长图 (PNG)...',
              click: () => sendToFocusedOrMain('menu-export-png'),
            },
            { type: 'separator' },
            {
              label: '导出为 HTML',
              click: () => sendToFocusedOrMain('menu-export-html'),
            },
            {
              label: '导出为 Word (.doc)',
              click: () => sendToFocusedOrMain('menu-export-word'),
            },
            { type: 'separator' },
            {
              label: '复制为富文本',
              click: () => sendToFocusedOrMain('menu-copy-rich-text'),
            },
          ],
        },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '拷贝' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
        { type: 'separator' },
        {
          label: '全局搜索文档...',
          accelerator: 'CmdOrCtrl+Shift+F',
          click: () => sendToFocusedOrMain('menu-global-search'),
        },
      ],
    },
    {
      label: '视图',
      submenu: [
        {
          label: '专注写作模式',
          accelerator: 'CmdOrCtrl+Shift+Enter',
          click: () => sendToFocusedOrMain('menu-toggle-focus-mode'),
        },
        {
          label: '快捷键与语法速查',
          accelerator: 'CmdOrCtrl+/',
          click: () => sendToFocusedOrMain('menu-open-shortcuts'),
        },
        { type: 'separator' },
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '切换全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { type: 'separator' },
        { role: 'front', label: '前置全部窗口' },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// --- File, Folder & Search IPCs ---

ipcMain.handle('get-default-library-dir', () => getDefaultLibraryDir());

ipcMain.handle('open-folder-dialog', async (event) => {
  const win = getWindowFromEvent(event);
  const result = await dialog.showOpenDialog(win, {
    defaultPath: app.getPath('documents'),
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return { success: false };
  const folderPath = result.filePaths[0];
  return {
    success: true,
    path: folderPath,
    name: path.basename(folderPath),
    files: await scanMarkdownFolderAsync(folderPath),
  };
});

ipcMain.handle('select-directory-dialog', async (event, defaultPath) => {
  const win = getWindowFromEvent(event);
  const result = await dialog.showOpenDialog(win, {
    defaultPath: defaultPath || app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return { success: false };
  return { success: true, path: result.filePaths[0] };
});

ipcMain.handle('scan-folder-markdown', async (_event, { folderPath }) => {
  try {
    if (!folderPath || !fs.existsSync(folderPath)) return { success: false, files: [] };
    startWatchingFolder(folderPath, _event.sender.id);
    return { success: true, files: await scanMarkdownFolderAsync(folderPath) };
  } catch (error) {
    return { success: false, files: [], error: error.message };
  }
});

ipcMain.handle('watch-folder', (_event, { folderPath }) => {
  startWatchingFolder(folderPath, _event.sender.id);
  return { success: true };
});

ipcMain.handle('unwatch-folder', (_event, { folderPath }) => {
  stopWatchingFolder(folderPath, _event.sender.id);
  return { success: true };
});

ipcMain.handle('show-item-in-folder', (_event, { filePath }) => {
  if (filePath && fs.existsSync(filePath)) {
    shell.showItemInFolder(filePath);
    return { success: true };
  }
  return { success: false };
});

ipcMain.handle('add-recent-document', (_event, { filePath }) => {
  if (filePath && fs.existsSync(filePath)) {
    try {
      app.addRecentDocument(filePath);
      return { success: true };
    } catch {
      return { success: false };
    }
  }
  return { success: false };
});

ipcMain.handle('export-pdf', async (event, { htmlDocument, defaultFileName } = {}) => {
  const win = getWindowFromEvent(event);
  if (!win) return { success: false, error: 'No active window' };
  try {
    return await saveExport(win, htmlDocument, defaultFileName, 'pdf');
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('export-long-image', async (event, { htmlDocument, defaultFileName } = {}) => {
  const win = getWindowFromEvent(event);
  if (!win) return { success: false, error: 'No active window' };
  try {
    return await saveExport(win, htmlDocument, defaultFileName, 'png');
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Inline local file:// images as base64 Data URIs for self-contained single-file HTML sharing
ipcMain.handle('inline-local-images-html', async (_event, { htmlDocument }) => {
  if (typeof htmlDocument !== 'string') return { success: false, htmlDocument: '' };
  const matches = Array.from(htmlDocument.matchAll(/src="file:\/\/([^"]+)"/gi));
  if (matches.length === 0) return { success: true, htmlDocument };

  const mimeByExt = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
  };

  let output = htmlDocument;
  const processed = new Set();
  for (const m of matches) {
    const rawEncoded = m[1];
    if (processed.has(rawEncoded)) continue;
    processed.add(rawEncoded);
    try {
      const localPath = fileURLToPath('file://' + rawEncoded.replaceAll('&amp;', '&'));
      const stat = await fsp.stat(localPath);
      if (!stat.isFile()) continue;
      const ext = path.extname(localPath).toLowerCase();
      const mime = mimeByExt[ext];
      if (!mime) continue;
      const b64 = (await fsp.readFile(localPath)).toString('base64');
      output = output.replaceAll(`src="file://${rawEncoded}"`, `src="data:${mime};base64,${b64}"`);
    } catch {
      // keep original path if unreadable
    }
  }
  return { success: true, htmlDocument: output };
});

// --- Local SQLite FTS5 Knowledge Base & MCP IPCs ---

ipcMain.handle('kb-index-sources', async (_event, { folders = [], filePaths = [], pruneMissing = false } = {}) => {
  try {
    const kb = getKnowledgeBase();
    const prefs = readPreferences();
    const libraryDir = getDefaultLibraryDir();
    const extraFolders = Array.isArray(prefs.kbExtraFolders) ? prefs.kbExtraFolders : [];
    const allFolders = Array.from(new Set([libraryDir, ...extraFolders, ...folders].filter(Boolean)));
    const result = await kb.indexSources({ folders: allFolders, filePaths, pruneMissing });
    const mcpServerPath = getMcpServerScriptPath();
    return {
      success: true,
      ...result,
      stats: {
        ...result.stats,
        mcpServerPath,
        mcpConfigJson: JSON.stringify(
          {
            mcpServers: {
              'md-editor-kb': {
                command: 'node',
                args: [mcpServerPath],
              },
            },
          },
          null,
          2
        ),
      },
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('kb-get-stats', () => {
  try {
    const stats = getKnowledgeBase().getStats();
    const mcpServerPath = getMcpServerScriptPath();
    return {
      ...stats,
      mcpServerPath,
      mcpConfigJson: JSON.stringify(
        {
          mcpServers: {
            'md-editor-kb': {
              command: 'node',
              args: [mcpServerPath],
            },
          },
        },
        null,
        2
      ),
    };
  } catch (error) {
    return { dbPath: '', docCount: 0, chunkCount: 0, tagCount: 0, linkCount: 0, dbBytes: 0, mcpServerPath: '', mcpConfigJson: '', error: error.message };
  }
});

ipcMain.handle('kb-search', async (_event, { query, tag, folder, limit } = {}) => {
  try {
    const prefs = readPreferences();
    return await getKnowledgeBase().hybridSearch({
      query,
      tag,
      folder,
      limit,
      embeddingConfig: prefs.kbEmbedding,
    });
  } catch {
    return [];
  }
});

ipcMain.handle('kb-list-tags', () => {
  try {
    return getKnowledgeBase().listTags();
  } catch {
    return [];
  }
});

ipcMain.handle('kb-list-documents', (_event, { tag, folder, limit } = {}) => {
  try {
    return getKnowledgeBase().listDocuments({ tag, folder, limit });
  } catch {
    return [];
  }
});

ipcMain.handle('kb-get-graph', () => {
  try {
    return getKnowledgeBase().getGraphData();
  } catch {
    return { nodes: [], edges: [] };
  }
});

ipcMain.handle('kb-index-embeddings', async (_event, configOverride) => {
  try {
    const prefs = readPreferences();
    const config = configOverride && typeof configOverride === 'object' ? configOverride : prefs.kbEmbedding;
    return await getKnowledgeBase().indexEmbeddings(config);
  } catch (error) {
    return { success: false, embeddedCount: 0, totalChunks: 0, error: error.message };
  }
});

ipcMain.handle('kb-detect-mcp-clients', () => {
  const serverPath = getMcpServerScriptPath();
  return getMcpClientTargets().map((target) => {
    const exists = fs.existsSync(target.configPath);
    let installed = false;
    if (exists) {
      try {
        const raw = fs.readFileSync(target.configPath, 'utf-8');
        if (target.format === 'toml') {
          installed = raw.includes('[mcp_servers.md-editor-kb]') && raw.includes('server.js');
        } else {
          const parsed = JSON.parse(raw);
          installed = Boolean(parsed?.mcpServers?.['md-editor-kb']);
        }
      } catch {
        installed = false;
      }
    }
    return {
      id: target.id,
      name: target.name,
      configPath: target.configPath,
      exists,
      installed,
      serverPath,
    };
  });
});

ipcMain.handle('kb-install-mcp-client', (_event, { clientId } = {}) => {
  try {
    const target = getMcpClientTargets().find((t) => t.id === clientId);
    if (!target) return { success: false, error: '未知的客户端类型' };
    const serverPath = getMcpServerScriptPath();
    fs.mkdirSync(path.dirname(target.configPath), { recursive: true });

    if (fs.existsSync(target.configPath)) {
      fs.copyFileSync(target.configPath, `${target.configPath}.md-editor.bak`);
    }

    if (target.format === 'toml') {
      const existing = fs.existsSync(target.configPath) ? fs.readFileSync(target.configPath, 'utf-8') : '';
      const escapedPath = serverPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const block = `\n[mcp_servers.md-editor-kb]\ncommand = "node"\nargs = ["${escapedPath}"]\n`;
      if (existing.includes('[mcp_servers.md-editor-kb]')) {
        const replaced = existing.replace(
          /\[mcp_servers\.md-editor-kb\][\s\S]*?(?=\n\[|$)/,
          block.trim()
        );
        fs.writeFileSync(target.configPath, replaced, 'utf-8');
      } else {
        fs.writeFileSync(target.configPath, `${existing.trimEnd()}${existing.trim() ? '\n' : ''}${block}`, 'utf-8');
      }
      return { success: true, configPath: target.configPath };
    }

    let parsed = {};
    if (fs.existsSync(target.configPath)) {
      const raw = fs.readFileSync(target.configPath, 'utf-8').trim();
      if (raw) parsed = JSON.parse(raw);
    }
    if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object') {
      parsed.mcpServers = {};
    }
    parsed.mcpServers['md-editor-kb'] = {
      command: 'node',
      args: [serverPath],
    };
    atomicWriteJson(target.configPath, parsed);
    return { success: true, configPath: target.configPath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// --- Custom User Templates IPCs ---

ipcMain.handle('list-custom-templates', async () => {
  try {
    const dir = getTemplatesDir();
    const names = await fsp.readdir(dir);
    const items = [];
    for (const fileName of names) {
      if (!fileName.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(await fsp.readFile(path.join(dir, fileName), 'utf-8'));
        if (parsed && parsed.id && parsed.name && typeof parsed.content === 'string') {
          items.push(parsed);
        }
      } catch {
        // skip malformed template
      }
    }
    return items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    return [];
  }
});

ipcMain.handle('save-custom-template', async (_event, { name, description = '', content = '' } = {}) => {
  try {
    const cleanName = sanitizeFsName(name || '自定义模板', '自定义模板');
    const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      id,
      name: cleanName,
      description: String(description || '用户自定义模板').trim(),
      content: String(content || ''),
      createdAt: Date.now(),
    };
    await atomicWriteJsonAsync(path.join(getTemplatesDir(), `${id}.json`), record);
    return { success: true, template: record };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('delete-custom-template', async (_event, { id } = {}) => {
  try {
    const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) return { success: false, error: 'Invalid template id' };
    await fsp.unlink(path.join(getTemplatesDir(), `${safeId}.json`)).catch(() => undefined);
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// --- Local Git Status & Diff IPCs ---

ipcMain.handle('git-get-status', async (_event, { targetPaths = [] } = {}) => {
  const repos = {};
  const files = {};
  const directories = new Set();
  const repoRoots = new Set();
  for (const target of targetPaths) {
    if (!target || typeof target !== 'string') continue;
    const stat = await fsp.stat(target).catch(() => null);
    if (stat) directories.add(stat.isFile() ? path.dirname(target) : target);
  }
  // Resolve once per distinct directory and avoid spawning Git for every sibling note.
  const parents = new Map();
  const findRoot = async dir => {
    if (parents.has(dir)) return parents.get(dir);
    const parent = path.dirname(dir);
    let root = null;
    if (await fsp.stat(path.join(dir, '.git')).catch(() => null)) root = dir;
    else if (parent !== dir) root = await findRoot(parent);
    parents.set(dir, root);
    return root;
  };
  for (const dir of directories) {
    const root = await findRoot(dir);
    if (root) repoRoots.add(root);
  }
  for (const root of repoRoots) {
    // NUL records keep whitespace, quotes, Unicode and literal " -> " in file names intact.
    const result = await runGitCommand(['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--branch', '-uall'], root);
    if (!result.ok) continue;
    const records = result.stdout.split('\0');
    const header = records.shift() || '';
    const raw = header.replace(/^## (?:No commits yet on |Initial commit on )?/, '').split('...')[0];
    const branch = !raw || raw.startsWith('HEAD ') ? 'HEAD' : raw;
    repos[root] = { branch };
    for (let i = 0; i < records.length; i++) {
      const line = records[i];
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      if (/[RC]/.test(code)) i++; // -z reports the current path first, then the old name.
      const status = /[?U]/.test(code) ? 'U' : code.includes('A') ? 'A' : code.includes('D') ? 'D' : 'M';
      files[path.resolve(root, line.slice(3))] = { status, branch, repoRoot: root };
    }
  }

  return { repos, files };
});

ipcMain.handle('git-get-diff', async (_event, { filePath } = {}) => {
  if (!filePath) return { success: false, error: 'Missing filePath' };
  try {
    const dir = path.dirname(filePath);
    const top = await runGitCommand(['rev-parse', '--show-toplevel'], dir);
    if (!top.ok || !top.stdout.trim()) {
      return { success: false, error: '当前文件不在 Git 仓库中' };
    }
    const repoRoot = top.stdout.trim();
    const branchRes = await runGitCommand(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot);
    const branch = branchRes.ok ? branchRes.stdout.trim() : 'HEAD';

    let diffRes = await runGitCommand(['-c', 'core.quotepath=false', 'diff', '--no-color', '--', filePath], repoRoot);
    let diffText = diffRes.ok ? diffRes.stdout : '';

    if (!diffText.trim()) {
      const cachedRes = await runGitCommand(['-c', 'core.quotepath=false', 'diff', '--cached', '--no-color', '--', filePath], repoRoot);
      diffText = cachedRes.ok ? cachedRes.stdout : '';
    }

    if (!diffText.trim()) {
      const statusRes = await runGitCommand(['-c', 'core.quotepath=false', 'status', '--porcelain', '--', filePath], repoRoot);
      const isUntracked = statusRes.ok && statusRes.stdout.trim().startsWith('??');
      if (isUntracked) {
        const raw = await readDocument(filePath);
        diffText = `--- /dev/null\n+++ b/${path.relative(repoRoot, filePath)}\n@@ -0,0 +1,${raw.split('\n').length} @@\n${raw
          .split('\n')
          .map((l) => `+${l}`)
          .join('\n')}`;
      }
    }

    return {
      success: true,
      branch,
      repoRoot,
      diff: diffText,
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('git-checkout-file', async (_event, { filePath } = {}) => {
  if (!filePath) return { success: false, error: 'Missing filePath' };
  try {
    const top = await runGitCommand(['rev-parse', '--show-toplevel'], path.dirname(filePath));
    if (!top.ok || !top.stdout.trim()) return { success: false, error: '当前文件不在 Git 仓库中' };
    const repoRoot = top.stdout.trim();
    const res = await runGitCommand(['-c', 'core.quotepath=false', 'checkout', '--', filePath], repoRoot);
    if (!res.ok) return { success: false, error: '还原失败（新文件尚未纳入 Git 追踪或工作区受限）' };
    const [content, stat] = await Promise.all([readDocument(filePath), fsp.stat(filePath)]);
    return { success: true, content, mtimeMs: stat.mtimeMs };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('git-stage-and-commit', async (_event, { filePath, message } = {}) => {
  if (!filePath || !String(message || '').trim()) {
    return { success: false, error: '请填写提交说明' };
  }
  try {
    const top = await runGitCommand(['rev-parse', '--show-toplevel'], path.dirname(filePath));
    if (!top.ok || !top.stdout.trim()) return { success: false, error: '当前文件不在 Git 仓库中' };
    const repoRoot = top.stdout.trim();
    const addRes = await runGitCommand(['-c', 'core.quotepath=false', 'add', '--', filePath], repoRoot);
    if (!addRes.ok) return { success: false, error: 'git add 失败' };
    const commitRes = await runGitCommand(
      ['-c', 'core.quotepath=false', 'commit', '-m', String(message).trim(), '--', filePath],
      repoRoot
    );
    if (!commitRes.ok) return { success: false, error: 'git commit 失败（可能没有可提交的更改或未配置 Git 用户信息）' };
    return { success: true, output: commitRes.stdout.trim() };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('git-file-log', async (_event, { filePath, limit = 15 } = {}) => {
  if (!filePath) return { success: false, commits: [] };
  try {
    const top = await runGitCommand(['rev-parse', '--show-toplevel'], path.dirname(filePath));
    if (!top.ok || !top.stdout.trim()) return { success: false, commits: [] };
    const repoRoot = top.stdout.trim();
    const res = await runGitCommand(
      [
        '-c',
        'core.quotepath=false',
        'log',
        '-n',
        String(Math.min(50, Math.max(1, Number(limit) || 15))),
        '--date=short',
        '--pretty=format:%H%x1f%h%x1f%ad%x1f%an%x1f%s',
        '--',
        filePath,
      ],
      repoRoot
    );
    if (!res.ok || !res.stdout.trim()) return { success: true, commits: [] };
    const commits = res.stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [hash, shortHash, date, author, subject] = line.split('\x1f');
        return { hash, shortHash, date, author, subject };
      });
    return { success: true, commits };
  } catch (error) {
    return { success: false, commits: [], error: error.message };
  }
});

ipcMain.handle('git-commit-diff', async (_event, { filePath, hash } = {}) => {
  if (!filePath || !hash) return { success: false, diff: '' };
  try {
    const top = await runGitCommand(['rev-parse', '--show-toplevel'], path.dirname(filePath));
    if (!top.ok || !top.stdout.trim()) return { success: false, diff: '' };
    const repoRoot = top.stdout.trim();
    const res = await runGitCommand(
      ['-c', 'core.quotepath=false', 'show', '--no-color', '--format=', String(hash), '--', filePath],
      repoRoot
    );
    return { success: res.ok, diff: res.stdout || '' };
  } catch (error) {
    return { success: false, diff: '', error: error.message };
  }
});

ipcMain.handle('git-remote-info', async (_event, { filePath } = {}) => {
  if (!filePath) return { success: false, hasRemote: false, ahead: 0, behind: 0 };
  try {
    const top = await runGitCommand(['rev-parse', '--show-toplevel'], path.dirname(filePath));
    if (!top.ok || !top.stdout.trim()) return { success: false, hasRemote: false, ahead: 0, behind: 0 };
    const repoRoot = top.stdout.trim();
    const [remoteRes, branchRes] = await Promise.all([
      runGitCommand(['remote'], repoRoot),
      runGitCommand(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot),
    ]);
    const remotes = remoteRes.ok ? remoteRes.stdout.trim().split(/\r?\n/).filter(Boolean) : [];
    const remoteName = remotes[0] || '';
    const branch = branchRes.ok ? branchRes.stdout.trim() : '';
    let ahead = 0;
    let behind = 0;
    if (remoteName) {
      const countsRes = await runGitCommand(['rev-list', '--left-right', '--count', '@{u}...HEAD'], repoRoot);
      if (countsRes.ok && countsRes.stdout.trim()) {
        const parts = countsRes.stdout.trim().split(/\s+/);
        behind = Number(parts[0]) || 0;
        ahead = Number(parts[1]) || 0;
      }
    }
    return { success: true, hasRemote: Boolean(remoteName), remoteName, branch, ahead, behind };
  } catch (error) {
    return { success: false, hasRemote: false, ahead: 0, behind: 0, error: error.message };
  }
});

ipcMain.handle('git-push', async (_event, { filePath } = {}) => {
  if (!filePath) return { success: false, error: 'Missing filePath' };
  try {
    const top = await runGitCommand(['rev-parse', '--show-toplevel'], path.dirname(filePath));
    if (!top.ok || !top.stdout.trim()) return { success: false, error: '当前文件不在 Git 仓库中' };
    const repoRoot = top.stdout.trim();
    const upstream = await runGitCommand(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], repoRoot);
    let pushArgs = ['push'];
    if (!upstream.ok) {
      const branchRes = await runGitCommand(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot);
      const branch = branchRes.ok ? branchRes.stdout.trim() : 'master';
      pushArgs = ['push', '-u', 'origin', branch];
    }
    const res = await runGitCommand(pushArgs, repoRoot, 25000);
    if (!res.ok) {
      const detail = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-3).join(' ');
      return { success: false, error: detail || '推送失败，请检查远程仓库与凭据配置' };
    }
    return { success: true, output: (res.stdout || res.stderr || '推送成功').trim() };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('git-pull', async (_event, { filePath } = {}) => {
  if (!filePath) return { success: false, error: 'Missing filePath' };
  try {
    const top = await runGitCommand(['rev-parse', '--show-toplevel'], path.dirname(filePath));
    if (!top.ok || !top.stdout.trim()) return { success: false, error: '当前文件不在 Git 仓库中' };
    const repoRoot = top.stdout.trim();
    const res = await runGitCommand(['pull', '--ff-only'], repoRoot, 25000);
    if (!res.ok) {
      const detail = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-3).join(' ');
      return { success: false, error: detail || '拉取失败（可能存在分叉或未提交冲突）' };
    }
    let content;
    let mtimeMs;
    try {
      const [raw, stat] = await Promise.all([readDocument(filePath), fsp.stat(filePath)]);
      content = raw;
      mtimeMs = stat.mtimeMs;
    } catch {
      // ignore if file was moved/deleted remotely
    }
    return { success: true, output: (res.stdout || res.stderr || '已是最新').trim(), content, mtimeMs };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Link validation never follows a URL or opens an asset to check its existence.
ipcMain.handle('inspect-paths', async (_event, paths) => {
  if (!Array.isArray(paths) || paths.length > 256) throw new Error('Invalid link batch');
  const results = [];
  for (let i = 0; i < paths.length; i += 12) {
    results.push(...await Promise.all(paths.slice(i, i + 12).map(async target => {
      if (typeof target !== 'string' || !path.isAbsolute(target) || /^[\\/]{2}/.test(target)) return 'unreadable';
      try {
        const stat = await fsp.stat(target);
        return stat.isFile() ? 'file' : stat.isDirectory() ? 'folder' : 'unreadable';
      } catch (error) {
        return ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'missing' : 'unreadable';
      }
    })));
  }
  return results;
});

ipcMain.handle('read-file', async (_event, { filePath }) => {
  try {
    if (!filePath) return { success: false, error: 'File not found' };
    const [content, stat] = await Promise.all([readDocument(filePath), fsp.stat(filePath)]);
    return { success: true, content, filePath, mtimeMs: stat.mtimeMs };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('search-disk-files', async (_event, { filePaths, query }) => {
  const generation = (searchGeneration.get(_event.sender) ?? 0) + 1;
  searchGeneration.set(_event.sender, generation);
  const rawQuery = String(query || '').trim().toLowerCase();
  if (!rawQuery || !Array.isArray(filePaths)) return [];

  const terms = rawQuery.split(/\s+/).filter(Boolean);
  const uniquePaths = Array.from(new Set(filePaths.filter((fp) => typeof fp === 'string' && fp.length > 0)));
  const results = [];

  // Stop superseded queries between bounded batches. Retain strings only, not a JS object per line.
  const BATCH_SIZE = 16;
  for (let i = 0; i < uniquePaths.length; i += BATCH_SIZE) {
    if (searchGeneration.get(_event.sender) !== generation) return [];
    const batch = uniquePaths.slice(i, i + BATCH_SIZE);
    const batchHits = await Promise.all(
      batch.map(async (fp) => {
        try {
          const stat = await fsp.stat(fp);
          if (!stat.isFile() || stat.size > 5 * 1024 * 1024) return null;

          let entry = getCachedDiskEntry(fp, stat.mtimeMs, stat.size);
          if (!entry) {
            const content = await readDocument(fp);
            const name = path.basename(fp);
            entry = {
              mtimeMs: stat.mtimeMs,
              size: stat.size,
              name,
              lowerHaystack: `${name}\n${fp}\n${content}`.toLowerCase(),
              content,
            };
            setCachedDiskEntry(fp, entry);
          }

          if (!terms.every((term) => entry.lowerHaystack.includes(term))) return null;

          const matches = [];
          let lineNumber = 1;
          for (let start = 0; start < entry.content.length;) {
            const end = entry.content.indexOf('\n', start);
            const line = entry.content.slice(start, end < 0 ? undefined : end);
            const lower = line.toLowerCase();
            if (terms.some(term => lower.includes(term))) {
              matches.push({ lineNumber, lineText: line.trim().slice(0, 180) });
              if (matches.length === 3) break;
            }
            if (end < 0) break;
            start = end + 1;
            lineNumber++;
          }
          return { filePath: fp, name: entry.name, matches };
        } catch {
          return null;
        }
      })
    );
    for (const hit of batchHits) {
      if (hit) results.push(hit);
    }
  }

  return results;
});

ipcMain.handle('save-file', async (event, { content, filePath, defaultFileName, expectedContent, saveAs }) => {
  const win = getWindowFromEvent(event);
  try {
    const promptForPath = !filePath;
    if (promptForPath) {
      const result = await dialog.showSaveDialog(win, {
        defaultPath: path.join(getDefaultLibraryDir(), ensureMarkdownFileName(defaultFileName || 'untitled.md')),
        filters: [
          { name: 'Markdown 文档', extensions: ['md', 'markdown', 'mdx'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePath) return { success: false, canceled: true };
      filePath = result.filePath;
      if (saveAs?.otherPaths?.includes(filePath)) {
        return { success: false, error: '目标文件已在其他标签页打开，请选择其他名称' };
      }
      if (saveAs?.sourcePath !== filePath) expectedContent = undefined;
    }
    const source = promptForPath && saveAs?.sourcePath
      ? relocateLinks(content, path.dirname(saveAs.sourcePath), path.dirname(filePath)) : content;
    const migrated = await migrateDraftImagesForDocument(source, filePath);
    const saved = await saveDocument(filePath, migrated.content, expectedContent);
    if (!saved.success) return { ...saved, filePath };
    if (promptForPath) {
      const meta = getMeta(win);
      if (meta) meta.currentFilePath = filePath;
      if (win && !win.isDestroyed()) win.setTitle(path.basename(filePath) + ' - MD Editor');
      try { app.addRecentDocument(filePath); } catch { /* unsupported system */ }
    }
    try {
      getKnowledgeBase().upsertDocument({
        filePath, content: migrated.content, mtimeMs: saved.mtimeMs, sizeBytes: Buffer.byteLength(migrated.content),
      });
    } catch { /* indexing must not affect a successful save */ }
    return {
      ...saved, filePath,
      updatedContent: migrated.content !== content ? migrated.content : undefined,
      migratedImages: migrated.migratedCount,
    };
  } catch (error) {
    return { success: false, filePath, error: error.message };
  }
});

ipcMain.handle('rename-file', async (event, { oldPath, newPath, expectedContent }) => {
  const win = getWindowFromEvent(event);
  try {
    if (!oldPath || !newPath || oldPath === newPath) {
      return { success: false, error: 'Invalid rename request' };
    }
    const { updatedContent } = await moveDocument(oldPath, newPath, expectedContent);
    updateTrackedFilePath(oldPath, newPath, event.sender, false, updatedContent);
    const meta = getMeta(win);
    if (meta && meta.currentFilePath === newPath && win) {
      win.setTitle(`${path.basename(newPath)} - MD Editor`);
    }
    return { success: true, filePath: newPath, updatedContent };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('create-project-directory', async (_event, { projectName }) => {
  try {
    const libraryDir = getDefaultLibraryDir();
    const sanitizedName = sanitizeFsName(projectName, '新项目');
    const directoryPath = ensureUniqueDirectoryPath(path.join(libraryDir, sanitizedName));
    fs.mkdirSync(directoryPath, { recursive: true });
    return { success: true, directoryPath, projectName: path.basename(directoryPath) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('rename-project-directory', async (event, { oldPath, projectName }) => {
  try {
    if (!oldPath || !projectName) {
      return { success: false, error: 'Invalid project rename request' };
    }
    const sanitizedName = sanitizeFsName(projectName, '新项目');
    if (path.basename(oldPath) === sanitizedName) {
      return { success: true, directoryPath: oldPath, projectName: sanitizedName };
    }
    const nextPath = ensureUniqueDirectoryPath(path.join(path.dirname(oldPath), sanitizedName));
    renameWithFallback(oldPath, nextPath);
    updateTrackedFilePath(oldPath, nextPath, event.sender, true);
    return { success: true, directoryPath: nextPath, projectName: path.basename(nextPath) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('create-file-in-directory', async (_event, { directoryPath, fileName, content }) => {
  try {
    if (!directoryPath) return { success: false, error: 'Missing target directory' };
    fs.mkdirSync(directoryPath, { recursive: true });
    const targetPath = ensureUniqueFilePath(
      path.join(directoryPath, ensureMarkdownFileName(fileName, 'untitled.md'))
    );
    await fsp.writeFile(targetPath, content || '', { flag: 'wx', flush: true });
    return { success: true, filePath: targetPath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('move-file-to-directory', async (event, { sourcePath, directoryPath, fileName, content }) => {
  try {
    if (!directoryPath) return { success: false, error: 'Missing target directory' };
    fs.mkdirSync(directoryPath, { recursive: true });
    const normalizedName = ensureMarkdownFileName(
      fileName || (sourcePath ? path.basename(sourcePath) : 'untitled.md'),
      'untitled.md'
    );
    const desired = path.join(directoryPath, normalizedName);
    if (sourcePath && path.resolve(desired) === path.resolve(sourcePath)) {
      return { success: true, filePath: sourcePath };
    }
    const targetPath = ensureUniqueFilePath(desired);

    if (sourcePath) {
      const { updatedContent } = await moveDocument(sourcePath, targetPath, content);
      updateTrackedFilePath(sourcePath, targetPath, event.sender, false, updatedContent);
      return { success: true, filePath: targetPath, updatedContent };
    }

    const migrated = await migrateDraftImagesForDocument(content || '', targetPath);
    await fsp.writeFile(targetPath, migrated.content, { flag: 'wx', flush: true });
    return {
      success: true,
      filePath: targetPath,
      updatedContent: migrated.migratedCount > 0 ? migrated.content : undefined,
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// --- Window State, Pin, Opacity, Compact, PiP & Detached Window IPCs ---

ipcMain.handle('get-window-state', (event) => {
  const win = getWindowFromEvent(event);
  const meta = getMeta(win);
  return {
    compactMode: meta ? meta.compactMode : false,
    pipMode: meta ? meta.pipMode : false,
    alwaysOnTop: win ? win.isAlwaysOnTop() : false,
    isDetached: meta ? meta.isDetached : false,
    opacity: win ? win.getOpacity() : 1,
  };
});

ipcMain.handle('get-window-bounds', (event) => {
  const win = getWindowFromEvent(event);
  return win ? win.getBounds() : null;
});

ipcMain.handle('set-compact-mode', (event, enabled) => {
  const win = getWindowFromEvent(event);
  if (!win) return { success: false };
  applyCompactMode(win, Boolean(enabled));
  const meta = getMeta(win);
  return {
    success: true,
    compactMode: meta.compactMode,
    pipMode: meta.pipMode,
    alwaysOnTop: win.isAlwaysOnTop(),
  };
});

ipcMain.handle('set-pip-mode', (event, enabled) => {
  const win = getWindowFromEvent(event);
  if (!win) return { success: false };
  applyPipMode(win, Boolean(enabled));
  const meta = getMeta(win);
  return {
    success: true,
    pipMode: meta.pipMode,
    compactMode: meta.compactMode,
    alwaysOnTop: win.isAlwaysOnTop(),
    opacity: win.getOpacity(),
  };
});

ipcMain.handle('set-always-on-top', (event, enabled) => {
  const win = getWindowFromEvent(event);
  if (!win) return { success: false };
  const active = applyPinState(win, Boolean(enabled));
  return { success: true, alwaysOnTop: active };
});

ipcMain.handle('toggle-maximize-window', (event) => {
  const win = getWindowFromEvent(event);
  if (!win) return { success: false, maximized: false };
  return toggleMaximizeWindow(win);
});

ipcMain.handle('clipboard-read-text', () => {
  try {
    return clipboard.readText() || '';
  } catch {
    return '';
  }
});

ipcMain.handle('clipboard-write-text', (_event, text) => {
  try {
    clipboard.writeText(String(text ?? ''));
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('clipboard-read-image-data', () => {
  try {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) return null;
    const pngBuffer = img.toPNG();
    if (!pngBuffer || pngBuffer.length === 0) return null;
    return { base64Data: pngBuffer.toString('base64'), mimeType: 'image/png' };
  } catch {
    return null;
  }
});

ipcMain.handle('set-window-opacity', (event, opacity) => {
  const win = getWindowFromEvent(event);
  if (!win) return { success: false };
  const clamped = Math.min(1, Math.max(0.45, Number(opacity) || 1));
  win.setOpacity(clamped);
  return { success: true, opacity: win.getOpacity() };
});

ipcMain.handle('open-file-in-new-window', (event, payload) => {
  try {
    const windowKey = `win-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    detachedPayloads.set(windowKey, payload);
    const x = typeof payload?.screenX === 'number' ? payload.screenX - 180 : undefined;
    const y = typeof payload?.screenY === 'number' ? Math.max(40, payload.screenY - 24) : undefined;

    createEditorWindow({
      detached: true,
      slot: windowMeta.get(event.sender.id)?.slot ?? 0,
      windowKey,
      fileId: payload?.file?.id,
      filePath: payload?.file?.path || null,
      title: payload?.file?.name || 'Untitled',
      x,
      y,
    });
    return { success: true, windowKey };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('get-detached-payload', (_event, windowKey) => {
  return detachedPayloads.get(windowKey) || null;
});

function routeDetached(event, payload, reattach = false) {
  const source = getWindowFromEvent(event);
  const meta = getMeta(source);
  if (!meta?.isDetached) return { success: false };
  const owner = Array.from(allWindows).find(w => !getMeta(w)?.isDetached && getMeta(w)?.slot === meta.slot);
  const target = owner || (reattach ? ensureMainWindow() : null);
  if (!target) return { success: false };
  const deliver = () => {
    if (target.isDestroyed()) return;
    target.webContents.send(reattach ? 'detached-file-reattached' : 'detached-file-synced', {
      ...payload, sourceWindow: meta.windowKey,
    });
    if (reattach) {
      if (target.isMinimized()) target.restore();
      target.focus();
      if (!source.isDestroyed()) source.close();
    }
  };
  const targetMeta = getMeta(target);
  if (targetMeta.ready) deliver();
  else (targetMeta.pendingActions ??= []).push(deliver);
  return { success: true };
}

ipcMain.handle('sync-detached-file', (event, payload) => routeDetached(event, payload));
ipcMain.handle('reattach-window-to-main', (event, payload) => routeDetached(event, payload, true));

ipcMain.handle('open-external', async (_event, url) => {
  if (typeof url === 'string' && /^(https?:\/\/|mailto:)/i.test(url)) {
    await shell.openExternal(url);
  }
});

// --- Preferences, Split Storage & Storage Cleanup IPCs ---

ipcMain.handle('load-preferences', () => readPreferences());

ipcMain.handle('save-preferences', (_event, nextPrefs) => {
  try {
    const merged = { ...readPreferences(), ...(nextPrefs && typeof nextPrefs === 'object' ? nextPrefs : {}) };
    atomicWriteJson(getPreferencesPath(), merged);
    return { success: true, preferences: merged };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('get-storage-stats', () => {
  const statSize = (p) => (fs.existsSync(p) ? fs.statSync(p).size : 0);
  const dirStats = (dir) => {
    if (!fs.existsSync(dir)) return { bytes: 0, count: 0 };
    let bytes = 0;
    let count = 0;
    for (const name of fs.readdirSync(dir)) {
      const fp = path.join(dir, name);
      try {
        const s = fs.statSync(fp);
        if (s.isFile()) {
          bytes += s.size;
          count += 1;
        }
      } catch {
        // ignore
      }
    }
    return { bytes, count };
  };

  const versions = dirStats(getVersionsDir());
  const pastedAssets = dirStats(getPastedAssetsDir());
  return {
    sessionStoreBytes: statSize(getSessionStorePath()),
    versionsBytes: versions.bytes,
    versionsFileCount: versions.count,
    pastedAssetsBytes: pastedAssets.bytes,
    pastedAssetsCount: pastedAssets.count,
    defaultLibraryDir: getDefaultLibraryDir(),
  };
});

function versionsCleared(fileId, sender) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && win.webContents !== sender) win.webContents.send('versions-cleared', fileId);
  }
}

ipcMain.handle('cleanup-storage', async (_event, { clearVersions, clearOrphanAssets, activeContents }) => {
  let freedBytes = 0, removedFiles = 0;
  try {
    if (clearVersions) {
      await versionOperation(async () => {
        const dir = getVersionsDir();
        for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
          if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
          const fp = path.join(dir, entry.name);
          const stat = await fsp.stat(fp);
          await fsp.unlink(fp);
          freedBytes += stat.size;
          removedFiles++;
        }
        versionsCleared();
      });
    }
    if (clearOrphanAssets) {
      const prefs = readPreferences();
      getPastedAssetsDir();
      const unused = await unusedDraftImages({
        data: app.getPath('userData'), activeContents, ignored: SKIP_SCAN_DIRS,
        roots: [prefs.defaultLibraryDir, ...prefs.kbExtraFolders],
      });
      for (const { location, size, modified } of unused) {
        const current = await fsp.lstat(location);
        if (!current.isFile() || current.ctimeMs !== modified || Date.now() - modified < 60000) continue;
        await shell.trashItem(location);
        freedBytes += size;
        removedFiles++;
      }
    }
    return { success: true, freedBytes, removedFiles };
  } catch {
    return { success: false, freedBytes, removedFiles, error: '部分文件无法访问，清理已停止' };
  }
});

ipcMain.handle('load-app-state', async (event) => {
  const meta = windowMeta.get(event.sender.id);
  if (!meta || meta.isDetached) return null;
  try {
    meta.sessionReadFailed = false;
    const storePath = getSessionStorePath(meta.slot);
    let data = await readWorkspace(storePath);
    if (!data && meta.slot) {
      const { theme, fontSize, viewMode, showTOC, sidebarWidth, splitPaneRatio } =
        await fsp.readFile(getSessionStorePath(), 'utf8').then(JSON.parse).catch(() => ({}));
      data = { theme, fontSize, viewMode, showTOC, sidebarWidth, splitPaneRatio, content: '', openFiles: [] };
    }

    if (data && data.versionHistory && typeof data.versionHistory === 'object') {
      const entries = Object.entries(data.versionHistory);
      if (entries.length > 0) {
        for (const [fileId, versions] of entries) {
          if (Array.isArray(versions) && versions.length > 0) {
            const vf = getVersionFilePath(fileId);
            if (!fs.existsSync(vf)) {
              await atomicWriteJsonAsync(vf, versions.slice(0, MAX_VERSIONS_PER_FILE));
            }
          }
        }
        delete data.versionHistory;
        await atomicWriteJsonAsync(storePath, data);
        pruneVersionStorage();
      }
    }

    // Hydrate any slimmed openFiles entries (saved with content omitted because they match disk)
    if (data && Array.isArray(data.openFiles)) {
      data.openFiles = await Promise.all(data.openFiles.filter(Boolean).map(hydrateDocument));
      const active = data.openFiles[data.activeFileIndex];
      if (active) {
        data.content = active.content;
        data.currentFilePath = active.path || null;
      }
    }

    // A detached window may outlive its owner, or both may be quit together.
    // Recover distinct unsaved text only, then retire the journal after a durable session write.
    const dir = recoveryDir(meta.slot);
    const journals = await fsp.readdir(dir).catch(() => []);
    const liveKeys = new Set(Array.from(windowMeta.values()).map(m => m.windowKey + '.json'));
    meta.recovered = [];
    for (const name of journals) {
      if (!name.endsWith('.json') || liveKeys.has(name)) continue;
      const journal = path.join(dir, name);
      const drafts = await fsp.readFile(journal, 'utf8').then(JSON.parse).catch(() => null);
      if (!Array.isArray(drafts)) continue;
      for (const draft of drafts) {
        const files = data?.openFiles ?? [];
        const original = files.find(f => f.id === draft.id || (draft.path && draft.path === f.path));
        if (original?.content === draft.content || files.some(f => f.recoveryId === draft.recoveryId)) continue;
        if (draft.path && (await hydrateDocument({ path: draft.path })).content === draft.content) continue;
        data ??= { openFiles: [], activeFileIndex: 0 };
        data.openFiles ??= [];
        data.openFiles.push({
          id: draft.recoveryId, recoveryId: draft.recoveryId, content: draft.content,
          path: '', name: draft.name + '（恢复的草稿）',
        });
      }
      meta.recovered.push(journal);
    }
    return data || null;
  } catch (error) {
    meta.sessionReadFailed = true;
    console.error('Failed to load session store:', error);
    return { sessionWarning: '会话暂时无法读取，已保护原文件。请另存重要草稿。' };
  }
});

async function saveAppState(event, session) {
  try {
    const meta = windowMeta.get(event.sender.id);
    if (!meta) return { success: false };
    if (meta.isDetached) {
      const file = path.join(recoveryDir(meta.slot), meta.windowKey + '.json');
      const drafts = session.openFiles.filter(f => typeof f.content === 'string' && (f.content || f.path))
        .map(f => ({ ...f, recoveryId: meta.windowKey + '-' + f.id }));
      if (drafts.length) await atomicWriteJsonAsync(file, drafts);
      else await serialized(file, () => fsp.rm(file, { force: true }));
      return { success: true };
    }
    if (meta.sessionReadFailed) return { success: false, error: '会话文件不可用' };
    const cleanSession = { ...session };
    delete cleanSession.versionHistory;
    await atomicWriteJsonAsync(getSessionStorePath(meta.slot), cleanSession);
    for (const file of meta.recovered || []) await fsp.rm(file, { force: true }).catch(() => {});
    meta.recovered = [];
    return { success: true };
  } catch (error) {
    console.error('Failed to save session store:', error);
    return { success: false, error: error.message };
  }
}

ipcMain.handle('save-app-state', saveAppState);
// Async writes can outlive beforeunload. Block only the final flush, behind earlier writes.
ipcMain.on('flush-app-state', async (event, session) => {
  const result = await saveAppState(event, session);
  await versionOperation(() => undefined);
  event.returnValue = result;
});

// Updates must merge against disk inside the queue. A window may have
// received only part of the history when a second window saves a snapshot.
function versionOperation(fn) {
  return serialized(getVersionsDir(), fn);
}

async function readVersions(filePath) {
  try {
    const parsed = JSON.parse(await fsp.readFile(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

ipcMain.handle('load-file-versions', (_event, { fileId }) =>
  versionOperation(() => readVersions(getVersionFilePath(fileId))).catch(() => []));

async function updateVersions(fileId, operation, sender) {
  return versionOperation(async () => {
    try {
      const vf = getVersionFilePath(fileId);
      const versions = await operation(vf);
      if (!versions.length) {
        await fsp.rm(vf, { force: true });
        versionsCleared(fileId, sender);
      } else {
        const trimmed = [];
        let bytes = 2;
        for (const v of versions.slice(0, MAX_VERSIONS_PER_FILE)) {
          bytes += Buffer.byteLength(JSON.stringify(v)) + 1;
          if (bytes > MAX_VERSIONS_TOTAL_BYTES) break;
          trimmed.push(v);
        }
        if (!trimmed.length) throw new Error('单个快照超过历史版本的存储上限');
        await atomicWriteJsonAsync(vf, trimmed);
        pruneVersionStorage();
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

ipcMain.handle('append-file-version', (_event, { fileId, version }) =>
  updateVersions(fileId, async vf => {
    const current = await readVersions(vf);
    return [version, ...current.filter(v => v.id !== version.id)];
  }));
ipcMain.handle('save-file-versions', (_event, { fileId, versions }) =>
  updateVersions(fileId, () => Array.isArray(versions) ? versions : []));
ipcMain.handle('delete-file-versions', (event, { fileId }) => updateVersions(fileId, () => [], event.sender));

ipcMain.handle('save-pasted-image', async (_event, { base64Data, mimeType, currentDocumentPath }) => {
  try {
    if (!base64Data) return { success: false, error: 'Empty image payload' };

    const extMap = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/svg+xml': 'svg',
    };
    const ext = extMap[String(mimeType || '').toLowerCase()] || 'png';
    const buffer = Buffer.from(base64Data, 'base64');
    const target = currentDocumentPath
      ? resolveImageTargetForDocument(currentDocumentPath, readPreferences())
      : { assetsDir: getPastedAssetsDir(), useFileUri: true };
    return { success: true, ...await storeImage(target, buffer, ext) };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// --- App Lifecycle ---

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  openFilePath(filePath);
});

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    const paths = getFilePathsFromArgv(argv.slice(app.isPackaged ? 1 : 2), workingDirectory);
    const win = ensureMainWindow();
    if (win.isMinimized()) win.restore();
    win.focus();
    paths.forEach(openFilePath);
  });

  app.whenReady().then(() => {
    for (const file of getFilePathsFromArgv(process.argv.slice(app.isPackaged ? 1 : 2))) pendingFilePaths.add(file);
    createMenu();
    createEditorWindow({ detached: false });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  for (const folderPath of Array.from(folderWatchers.keys())) {
    stopWatchingFolder(folderPath);
  }
  if (knowledgeBase) {
    knowledgeBase.close();
    knowledgeBase = null;
  }
});

app.on('activate', () => {
  if (allWindows.size === 0) {
    createEditorWindow({ detached: false });
  }
});

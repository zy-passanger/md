#!/usr/bin/env node
/**
 * MD Editor Local Knowledge Base MCP Server (Zero-Dependency JSON-RPC 2.0 over stdio)
 *
 * Connects directly to MD Editor's SQLite FTS5 (+ optional Hybrid Vector) knowledge base:
 *   ~/Library/Application Support/md-editor/knowledge-base.sqlite (macOS)
 *   or override via env MD_EDITOR_KB_PATH
 */

const os = require('os');
const path = require('path');
const fs = require('fs');
const readline = require('readline');
const { createHash, randomUUID } = require('node:crypto');
const storage = fs.existsSync(path.join(__dirname, 'kb.js')) ? __dirname : path.join(__dirname, '..', 'electron');
const { LocalKnowledgeBase, replaceMarkdownSection } = require(path.join(storage, 'kb.js'));
const { readDocument, saveDocument } = require(path.join(storage, 'documents.js'));

function resolveDefaultUserDataDir() {
  if (process.env.MD_EDITOR_USER_DATA) return process.env.MD_EDITOR_USER_DATA;
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'md-editor');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'md-editor');
  }
  return path.join(os.homedir(), '.config', 'md-editor');
}

const userDataDir = resolveDefaultUserDataDir();
const dbPath = process.env.MD_EDITOR_KB_PATH || path.join(userDataDir, 'knowledge-base.sqlite');
const kb = new LocalKnowledgeBase(dbPath);
kb.open();

const SERVER_INFO = {
  name: 'md-editor-kb',
  version: '1.1.0',
};

function readPreferences() {
  const defaults = {
    defaultLibraryDir: path.join(os.homedir(), 'Documents', 'MD Editor'),
    kbExtraFolders: [],
    kbMcpAllowWrite: false,
    kbEmbedding: {
      enabled: false,
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434',
      model: 'nomic-embed-text',
      apiKey: '',
    },
  };
  try {
    const prefsPath = path.join(userDataDir, 'preferences.json');
    if (!fs.existsSync(prefsPath)) return defaults;
    const raw = JSON.parse(fs.readFileSync(prefsPath, 'utf-8'));
    return {
      ...defaults,
      ...(raw && typeof raw === 'object' ? raw : {}),
      kbEmbedding: {
        ...defaults.kbEmbedding,
        ...(raw && raw.kbEmbedding && typeof raw.kbEmbedding === 'object' ? raw.kbEmbedding : {}),
      },
    };
  } catch {
    return defaults;
  }
}

const READ_TOOLS = [
  {
    name: 'kb_search',
    description:
      'Search MD Editor local Markdown knowledge base using SQLite FTS5 BM25 (and optional local vector hybrid RRF ranking when enabled). Supports Chinese & English.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords or natural-language query' },
        tag: { type: 'string', description: 'Optional tag filter (without #)' },
        folder: { type: 'string', description: 'Optional folder path prefix filter' },
        limit: { type: 'number', description: 'Max results to return (default 10, max 50)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'kb_read_document',
    description: 'Read the full Markdown content and metadata of a document from the knowledge base by file path or title.',
    inputSchema: {
      type: 'object',
      properties: {
        pathOrTitle: { type: 'string', description: 'Absolute file path, file name, or document title' },
      },
      required: ['pathOrTitle'],
    },
  },
  {
    name: 'kb_list_documents',
    description: 'List indexed Markdown documents in the local knowledge base, optionally filtered by tag or folder.',
    inputSchema: {
      type: 'object',
      properties: {
        tag: { type: 'string', description: 'Optional tag filter' },
        folder: { type: 'string', description: 'Optional folder path prefix' },
        limit: { type: 'number', description: 'Max documents to return (default 50)' },
      },
    },
  },
  {
    name: 'kb_list_tags',
    description: 'List all tags (#tag and YAML Front Matter tags) indexed in the local knowledge base with document counts.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'kb_get_backlinks',
    description: 'Get incoming backlinks and outgoing [[wiki-links]] for a document in the knowledge base.',
    inputSchema: {
      type: 'object',
      properties: {
        pathOrTitle: { type: 'string', description: 'File path or document title' },
      },
      required: ['pathOrTitle'],
    },
  },
  {
    name: 'kb_stats',
    description: 'Get local knowledge base statistics (indexed documents, semantic chunks, embedded chunks, tags, wiki-links, DB size).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'kb_reindex',
    description: 'Trigger an incremental reindex of MD Editor session files, default library, mounted folders, and custom KB folders.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

const WRITE_TOOLS = [
  {
    name: 'kb_create_note',
    description:
      'Create a new Markdown note in MD Editor default library (or an allowed indexed folder) and index it immediately. Requires kbMcpAllowWrite=true in MD Editor.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Note title (also used for filename)' },
        content: { type: 'string', description: 'Markdown body content' },
        folder: { type: 'string', description: 'Optional target directory (must be inside library or allowed indexed folders)' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional YAML Front Matter tags' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'kb_append_note',
    description:
      'Append Markdown content to an existing note in the knowledge base (automatically saves a version backup before editing). Requires kbMcpAllowWrite=true.',
    inputSchema: {
      type: 'object',
      properties: {
        pathOrTitle: { type: 'string', description: 'File path or title of existing note' },
        content: { type: 'string', description: 'Markdown content to append' },
      },
      required: ['pathOrTitle', 'content'],
    },
  },
  {
    name: 'kb_update_section',
    description:
      'Replace the body under a specific Markdown heading in an existing note (automatically saves a version backup before editing). Requires kbMcpAllowWrite=true.',
    inputSchema: {
      type: 'object',
      properties: {
        pathOrTitle: { type: 'string', description: 'File path or title of existing note' },
        heading: { type: 'string', description: 'Heading text to replace (without leading #)' },
        content: { type: 'string', description: 'New Markdown body for that heading section' },
      },
      required: ['pathOrTitle', 'heading', 'content'],
    },
  },
];

function collectSourcesFromSession() {
  const folders = [];
  const filePaths = [];
  const prefs = readPreferences();

  if (prefs.defaultLibraryDir) folders.push(prefs.defaultLibraryDir);
  if (Array.isArray(prefs.kbExtraFolders)) {
    for (const dir of prefs.kbExtraFolders) {
      if (dir && typeof dir === 'string') folders.push(dir);
    }
  }

  try {
    const sessionPath = path.join(userDataDir, 'session-store.json');
    if (fs.existsSync(sessionPath)) {
      const session = JSON.parse(fs.readFileSync(sessionPath, 'utf-8'));
      for (const f of session.openFiles || []) {
        if (f && f.path) filePaths.push(f.path);
      }
      for (const h of session.openedFileHistory || []) {
        if (h && h.path) filePaths.push(h.path);
      }
      for (const mf of session.mountedFolders || []) {
        if (mf && mf.path) folders.push(mf.path);
      }
    }
  } catch {
    // ignore
  }

  return {
    folders: Array.from(new Set(folders.filter(Boolean))),
    filePaths: Array.from(new Set(filePaths.filter(Boolean))),
  };
}

function isPathAllowedForWrite(targetPath) {
  const resolvedTarget = path.resolve(targetPath);
  const { folders, filePaths } = collectSourcesFromSession();
  if (filePaths.some((fp) => path.resolve(fp) === resolvedTarget)) return true;
  if (
    folders.some((dir) => {
      const resolvedDir = path.resolve(dir);
      return resolvedTarget === resolvedDir || resolvedTarget.startsWith(`${resolvedDir}${path.sep}`);
    })
  ) {
    return true;
  }
  const doc = kb.readDocument(resolvedTarget);
  return Boolean(doc && path.resolve(doc.path) === resolvedTarget);
}

async function saveMcpVersionBackup(filePath, previousContent, label) {
  const dir = path.join(userDataDir, 'versions');
  await fs.promises.mkdir(dir, { recursive: true });
  // A truncated prefix of a nested path was identical for unrelated documents.
  const key = createHash('sha256').update(path.resolve(filePath)).digest('hex');
  const file = path.join(dir, 'mcp_' + key + '.json');
  let existing = [];
  try {
    existing = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    if (!Array.isArray(existing)) throw new Error('Invalid version history');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const next = [{
    id: 'mcp-' + randomUUID(),
    createdAt: new Date().toISOString(),
    label: 'MCP 写入前备份 (' + label + ')',
    content: previousContent,
  }, ...existing.slice(0, 19)];
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.promises.writeFile(temp, JSON.stringify(next), { flag: 'wx', flush: true, mode: 0o600 });
    await fs.promises.rename(temp, file);
  } finally { await fs.promises.unlink(temp).catch(() => {}); }
}

async function updateNote(file, before, next, label) {
  await saveMcpVersionBackup(file, before, label);
  const result = await saveDocument(file, next, before);
  if (!result.success) throw new Error('Document changed on disk. Reload the note before updating it.');
  const stat = await fs.promises.stat(file);
  kb.upsertDocument({ filePath: file, content: next, mtimeMs: stat.mtimeMs, sizeBytes: stat.size, folder: path.dirname(file) });
}

function assertWriteAllowed() {
  const prefs = readPreferences();
  if (!prefs.kbMcpAllowWrite && process.env.MD_EDITOR_MCP_ALLOW_WRITE !== '1') {
    throw new Error(
      'MCP write tools are disabled by default. Enable "允许 MCP 写入/追加笔记" in MD Editor -> 知识库 -> 索引与 MCP.'
    );
  }
  return prefs;
}

function sanitizeFileName(title) {
  const cleaned = String(title || 'untitled')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/, '');
  const base = cleaned || 'untitled';
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`;
}

function sendResponse(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function sendError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

async function handleToolCall(name, args = {}) {
  const prefs = readPreferences();
  switch (name) {
    case 'kb_search': {
      const hits = await kb.hybridSearch({
        query: args.query,
        tag: args.tag,
        folder: args.folder,
        limit: args.limit || 10,
        embeddingConfig: prefs.kbEmbedding,
      });
      return { content: [{ type: 'text', text: JSON.stringify(hits, null, 2) }] };
    }
    case 'kb_read_document': {
      const doc = kb.readDocument(args.pathOrTitle);
      if (!doc) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Document not found in knowledge base: ${args.pathOrTitle}` }],
        };
      }
      return { content: [{ type: 'text', text: JSON.stringify(doc, null, 2) }] };
    }
    case 'kb_list_documents': {
      const docs = kb.listDocuments({ tag: args.tag, folder: args.folder, limit: args.limit || 50 });
      return { content: [{ type: 'text', text: JSON.stringify(docs, null, 2) }] };
    }
    case 'kb_list_tags': {
      return { content: [{ type: 'text', text: JSON.stringify(kb.listTags(), null, 2) }] };
    }
    case 'kb_get_backlinks': {
      return { content: [{ type: 'text', text: JSON.stringify(kb.getBacklinks(args.pathOrTitle), null, 2) }] };
    }
    case 'kb_stats': {
      return { content: [{ type: 'text', text: JSON.stringify(kb.getStats(), null, 2) }] };
    }
    case 'kb_reindex': {
      const sources = collectSourcesFromSession();
      const summary = await kb.indexSources({ ...sources, pruneMissing: true });
      return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] };
    }
    case 'kb_create_note': {
      const activePrefs = assertWriteAllowed();
      const targetDir = args.folder ? path.resolve(args.folder) : path.resolve(activePrefs.defaultLibraryDir);
      const fileName = sanitizeFileName(args.title);
      const targetPath = path.join(targetDir, fileName);
      if (!isPathAllowedForWrite(targetPath)) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Target directory is outside allowed MD Editor knowledge base folders: ${targetDir}` }],
        };
      }
      fs.mkdirSync(targetDir, { recursive: true });
      const tags = Array.isArray(args.tags) ? args.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean) : [];
      const fm = tags.length > 0 ? `---\ntitle: ${JSON.stringify(String(args.title).trim())}\ntags: [${tags.map(t => JSON.stringify(t)).join(', ')}]\n---\n\n` : '';
      const fullContent = `${fm}${String(args.content || '')}`;
      await fs.promises.writeFile(targetPath, fullContent, { flag: 'wx', flush: true });
      const stat = fs.statSync(targetPath);
      kb.upsertDocument({
        filePath: targetPath,
        content: fullContent,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
        folder: targetDir,
      });
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, filePath: targetPath }, null, 2) }] };
    }
    case 'kb_append_note': {
      assertWriteAllowed();
      const doc = kb.readDocument(args.pathOrTitle);
      if (!doc || !fs.existsSync(doc.path)) {
        return { isError: true, content: [{ type: 'text', text: `Document not found: ${args.pathOrTitle}` }] };
      }
      if (!isPathAllowedForWrite(doc.path)) {
        return { isError: true, content: [{ type: 'text', text: `Write denied outside allowed folders: ${doc.path}` }] };
      }
      const prev = await readDocument(doc.path);
      const sep = prev.endsWith('\n') ? '\n' : '\n\n';
      const next = `${prev}${sep}${String(args.content || '').trimEnd()}\n`;
      await updateNote(doc.path, prev, next, 'append');
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, filePath: doc.path, backedUp: true }, null, 2) }] };
    }
    case 'kb_update_section': {
      assertWriteAllowed();
      const doc = kb.readDocument(args.pathOrTitle);
      if (!doc || !fs.existsSync(doc.path)) {
        return { isError: true, content: [{ type: 'text', text: `Document not found: ${args.pathOrTitle}` }] };
      }
      if (!isPathAllowedForWrite(doc.path)) {
        return { isError: true, content: [{ type: 'text', text: `Write denied outside allowed folders: ${doc.path}` }] };
      }
      const prev = await readDocument(doc.path);
      const next = replaceMarkdownSection(prev, args.heading, args.content);
      if (next === null) {
        return { isError: true, content: [{ type: 'text', text: `Heading not found in document: ${args.heading}` }] };
      }
      await updateNote(doc.path, prev, next, 'update:' + args.heading);
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, filePath: doc.path, heading: args.heading, backedUp: true }, null, 2) }] };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleRequest(msg) {
  const { id, method, params } = msg;
  if (id === undefined && method && method.startsWith('notifications/')) {
    return;
  }

  try {
    switch (method) {
      case 'initialize':
        sendResponse(id, {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {}, resources: {} },
          serverInfo: SERVER_INFO,
        });
        return;
      case 'ping':
        sendResponse(id, {});
        return;
      case 'tools/list': {
        const prefs = readPreferences();
        const allowWrite = Boolean(prefs.kbMcpAllowWrite) || process.env.MD_EDITOR_MCP_ALLOW_WRITE === '1';
        sendResponse(id, { tools: allowWrite ? [...READ_TOOLS, ...WRITE_TOOLS] : READ_TOOLS });
        return;
      }
      case 'tools/call': {
        const res = await handleToolCall(params?.name, params?.arguments || {});
        sendResponse(id, res);
        return;
      }
      case 'resources/list':
        sendResponse(id, {
          resources: [
            {
              uri: 'kb://stats',
              name: 'Knowledge Base Stats',
              description: 'Current SQLite FTS5 knowledge base statistics',
              mimeType: 'application/json',
            },
            {
              uri: 'kb://documents',
              name: 'Indexed Markdown Documents',
              description: 'List of all Markdown documents indexed by MD Editor',
              mimeType: 'application/json',
            },
          ],
        });
        return;
      case 'resources/read': {
        const uri = params?.uri || '';
        if (uri === 'kb://stats') {
          sendResponse(id, {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(kb.getStats(), null, 2) }],
          });
          return;
        }
        if (uri === 'kb://documents') {
          sendResponse(id, {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(kb.listDocuments({ limit: 500 }), null, 2) }],
          });
          return;
        }
        sendError(id, -32602, `Unknown resource URI: ${uri}`);
        return;
      }
      default:
        if (id !== undefined) {
          sendError(id, -32601, `Method not found: ${method}`);
        }
    }
  } catch (error) {
    if (id !== undefined) {
      sendError(id, -32603, error instanceof Error ? error.message : String(error));
    }
  }
}

// Keep requests in input order, and always finish in-flight writes before closing SQLite.
let queue = Promise.resolve();
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') queue = queue.then(() => handleRequest(parsed));
  } catch {
    // ignore malformed input lines
  }
});

rl.on('close', async () => {
  try { await queue; } finally { kb.close(); }
});

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { matchWikiNote, wikiKey } = require('./wiki.mjs');
const { proseLines, readDocument } = require('./documents');
const { DatabaseSync } = require('node:sqlite');

const INDEX_REVISION = 1;
const SKIP_DIRS = new Set([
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

function stripMarkdownExt(name) {
  return String(name || '')
    .replace(/\.(?:md|markdown|mdx)$/i, '')
    .trim();
}

// Parse the title and tag scalars emitted by the editor without bundling a
// second copy of the YAML runtime in the standalone local index.
function fieldValue(value) {
  const text = value.trim();
  if (text.startsWith('"')) {
    const literal = /^"(?:\\.|[^"\\])*"/.exec(text)?.[0];
    if (literal) {
      try { return JSON.parse(literal); } catch { return literal.slice(1, -1); }
    }
  } else if (text.startsWith("'")) {
    const literal = /^'((?:''|[^'])*)'/.exec(text);
    if (literal) return literal[1].replaceAll("''", "'");
  }
  return text.replace(/\s+#.*$/, '').trim();
}

function parseFrontMatterAndMeta(content, fallbackTitle) {
  const text = content || '';
  const tags = new Set(), links = new Set();
  const addTag = value => {
    const tag = fieldValue(value).replace(/^#/, '').trim();
    if (tag) tags.add(tag);
  };
  let title = '';
  const fm = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/);
  const body = fm ? text.slice(fm[0].length) : text;
  if (fm) {
    let list = false;
    for (const line of fm[1].split(/\r?\n/)) {
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const item = list && /^\s*-\s+(.+)$/.exec(line);
      if (item) { addTag(item[1]); continue; }
      list = false;
      if (/^title:/i.test(line)) title = fieldValue(line.slice(6));
      if (!/^tags:/i.test(line)) continue;
      const raw = line.slice(5).trim();
      list = !raw || raw[0] === '#';
      if (!list) {
        const values = raw.startsWith('[') ? raw.slice(1, raw.lastIndexOf(']')) : raw;
        for (const m of values.matchAll(/"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,，'"]+/g)) addTag(m[0]);
      }
    }
  }

  for (const { line, heading, level } of proseLines(text.split(/\r?\n/))) {
    if (!title && level === 1) title = heading;
    if (!line.includes('#') && !line.includes('[[')) continue;
    const plain = line.replace(/(\x60+)[^\x60]*?\1|<!--.*?-->|\\[#\[]|\]\(\s*#.*?\)/g, ' ')
      .replace(/\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g, (_, target) => {
        const name = target.trim();
        if (name && !name.startsWith('#')) links.add(name);
        return ' ';
      });
    for (const match of plain.matchAll(/(?:^|[\s(（])#([\p{L}\p{N}_][\p{L}\p{N}_/-]{0,63})(?![\p{L}\p{N}_/-])/gu)) {
      if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(match[1])) tags.add(match[1]);
    }
  }

  let wordCount = 0;
  for (const _ of body.matchAll(/[\u4e00-\u9fff]|[A-Za-z0-9_]+/g)) wordCount++;
  return { title: title || fallbackTitle || 'Untitled', body, tags: [...tags], links: [...links], wordCount };
}

function splitMarkdownChunks(content, docTitle) {
  const lines = String(content || '').split(/\r?\n/);
  const chunks = [];
  let heading = docTitle || '概要', start = 0;
  const flush = stop => {
    while (start < stop && !lines[start].trim()) start++;
    if (start === stop) return;
    const text = lines.slice(start, stop).join('\n').trim();
    const max = 1600, overlap = 120;
    let part = 1, offset = 0, startLine = start + 1;
    while (offset < text.length) {
      let end = Math.min(offset + max, text.length);
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      const slice = text.slice(offset, end);
      const endLine = startLine + slice.split('\n').length - 1;
      chunks.push({ heading: part === 1 ? heading : heading + ' (' + part + ')', startLine, endLine, content: slice });
      if (end >= text.length || end <= offset + overlap) break;
      offset = end - overlap;
      if (/[\uDC00-\uDFFF]/.test(text[offset])) offset--;
      startLine = endLine - (text.slice(offset, end).split('\n').length - 1);
      part++;
    }
  };
  for (const row of proseLines(lines)) {
    if (!row.heading) continue;
    flush(row.i);
    start = row.i;
    heading = row.heading;
  }
  flush(lines.length);
  return chunks;
}

function wikiLookup(docs) {
  const notes = new Map(), titles = new Map();
  function add(map, name, doc) {
    const key = wikiKey(name);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(doc);
  }
  for (const doc of docs) {
    add(notes, doc.name, doc);
    add(titles, doc.title, doc);
  }
  for (const [key, group] of titles) if (!notes.has(key)) notes.set(key, group);
  return (source, name) => matchWikiNote(name, source, notes).note?.path;
}

const likeLiteral = text => text.replace(/[!_%]/g, '!$&');
const folderPattern = folder => likeLiteral(path.join(path.resolve(folder), path.sep)) + '%';


class LocalKnowledgeBase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
    this.statements = new Map();
  }

  statement(sql) {
    if (!this.statements.has(sql)) this.statements.set(sql, this.open().prepare(sql));
    return this.statements.get(sql);
  }

  open() {
    if (this.db) return this.db;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA busy_timeout = 350;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    return this.db;
  }

  close() {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore
      }
      this.statements.clear();
      this.db = null;
    }
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        path TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        title TEXT NOT NULL,
        folder TEXT NOT NULL DEFAULT '',
        mtime_ms REAL NOT NULL DEFAULT 0,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        word_count INTEGER NOT NULL DEFAULT 0,
        content TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        index_revision INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        doc_path TEXT NOT NULL,
        heading TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        content TEXT NOT NULL,
        FOREIGN KEY (doc_path) REFERENCES documents(path) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_chunks_doc_path ON chunks(doc_path);

      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        heading,
        content,
        doc_path UNINDEXED,
        doc_title,
        tokenize = 'trigram'
      );

      CREATE TABLE IF NOT EXISTS doc_tags (
        doc_path TEXT NOT NULL,
        tag TEXT NOT NULL,
        PRIMARY KEY (doc_path, tag),
        FOREIGN KEY (doc_path) REFERENCES documents(path) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_doc_tags_tag ON doc_tags(tag);

      CREATE TABLE IF NOT EXISTS doc_links (
        source_path TEXT NOT NULL,
        target_name TEXT NOT NULL,
        PRIMARY KEY (source_path, target_name),
        FOREIGN KEY (source_path) REFERENCES documents(path) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_doc_links_target ON doc_links(target_name);

      CREATE TABLE IF NOT EXISTS chunk_embeddings (
        chunk_id INTEGER PRIMARY KEY,
        model TEXT NOT NULL,
        dims INTEGER NOT NULL,
        vector BLOB NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (chunk_id) REFERENCES chunks(id) ON DELETE CASCADE
      );
    `);
    // Upgrade derived metadata lazily as each file is next indexed.
    const columns = this.db.prepare('PRAGMA table_info(documents)').all();
    if (!columns.some(c => c.name === 'index_revision')) {
      this.db.exec('ALTER TABLE documents ADD COLUMN index_revision INTEGER NOT NULL DEFAULT 0');
    }
  }

  upsertDocument({ filePath, content, mtimeMs = Date.now(), sizeBytes = 0, folder = '' }) {
    if (!filePath || typeof content !== 'string') return false;
    const db = this.open();
    const normalizedPath = path.resolve(filePath);
    const name = path.basename(normalizedPath);
    const fallbackTitle = stripMarkdownExt(name) || name;

    if (sizeBytes && this.statement('SELECT 1 FROM documents WHERE path=? AND mtime_ms=? AND size_bytes=? AND index_revision=? AND content=?')
      .get(normalizedPath, mtimeMs, sizeBytes, INDEX_REVISION, content)) return false;

    const meta = parseFrontMatterAndMeta(content, fallbackTitle);
    const chunks = splitMarkdownChunks(content, meta.title);
    const now = Date.now();

    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.statement('SELECT title FROM documents WHERE path=?').get(normalizedPath);
      if (existing) {
        this.statement('DELETE FROM doc_tags WHERE doc_path = ?').run(normalizedPath);
        this.statement('DELETE FROM doc_links WHERE source_path = ?').run(normalizedPath);
      }

      this.statement(`
        INSERT INTO documents (path, name, title, folder, mtime_ms, size_bytes, word_count, content, updated_at, index_revision)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(path) DO UPDATE SET
          name = excluded.name,
          title = excluded.title,
          folder = excluded.folder,
          mtime_ms = excluded.mtime_ms,
          size_bytes = excluded.size_bytes,
          word_count = excluded.word_count,
          content = excluded.content,
          updated_at = excluded.updated_at,
          index_revision = excluded.index_revision
      `).run(
        normalizedPath,
        name,
        meta.title,
        folder || path.dirname(normalizedPath),
        mtimeMs,
        sizeBytes || Buffer.byteLength(content, 'utf-8'),
        meta.wordCount,
        content,
        now,
        INDEX_REVISION
      );

      // A one-paragraph edit should not rebuild the FTS index and invalidate
      // embeddings for every unaffected section in the same document.
      const reusable = new Map();
      if (existing) {
        const old = this.statement('SELECT id, heading, content, start_line, end_line FROM chunks WHERE doc_path=?');
        for (const row of old.iterate(normalizedPath)) {
          const key = row.heading + '\0' + row.content;
          if (!reusable.has(key)) reusable.set(key, []);
          reusable.get(key).push(row);
        }
      }
      const insertChunk = this.statement(
        'INSERT INTO chunks (doc_path, heading, start_line, end_line, content) VALUES (?, ?, ?, ?, ?)'
      );
      const insertFts = this.statement(
        'INSERT INTO chunks_fts (rowid, heading, content, doc_path, doc_title) VALUES (?, ?, ?, ?, ?)'
      );

      for (const ch of chunks) {
        const previous = existing?.title === meta.title && reusable.get(ch.heading + '\0' + ch.content)?.pop();
        if (previous) {
          if (previous.start_line !== ch.startLine || previous.end_line !== ch.endLine) {
            this.statement('UPDATE chunks SET start_line=?, end_line=? WHERE id=?').run(ch.startLine, ch.endLine, previous.id);
          }
          continue;
        }
        const res = insertChunk.run(normalizedPath, ch.heading, ch.startLine, ch.endLine, ch.content);
        insertFts.run(res.lastInsertRowid, ch.heading, ch.content, normalizedPath, meta.title);
      }

      for (const stale of reusable.values()) {
        for (const { id } of stale) {
          this.statement('DELETE FROM chunks_fts WHERE rowid=?').run(id);
          this.statement('DELETE FROM chunks WHERE id=?').run(id);
        }
      }

      const insertTag = this.statement('INSERT OR IGNORE INTO doc_tags (doc_path, tag) VALUES (?, ?)');
      for (const tag of meta.tags) {
        insertTag.run(normalizedPath, tag);
      }

      const insertLink = this.statement('INSERT OR IGNORE INTO doc_links (source_path, target_name) VALUES (?, ?)');
      for (const target of meta.links) {
        insertLink.run(normalizedPath, target.toLowerCase());
      }

      db.exec('COMMIT');
      return true;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  removeDocument(filePath) {
    if (!filePath) return;
    const db = this.open();
    const normalizedPath = path.resolve(filePath);
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE doc_path = ?)').run(normalizedPath);
      db.prepare('DELETE FROM documents WHERE path = ?').run(normalizedPath);
      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
    }
  }

  async indexFileFromDisk(filePath, folder = '') {
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile() || stat.size > 5 * 1024 * 1024) return false;
      const normalizedPath = path.resolve(filePath);
      const existing = this.statement('SELECT mtime_ms, size_bytes, index_revision FROM documents WHERE path = ?').get(normalizedPath);
      if (existing?.index_revision === INDEX_REVISION && existing.mtime_ms === stat.mtimeMs && existing.size_bytes === stat.size) {
        return false;
      }
      const content = await readDocument(normalizedPath);
      const current = await fsp.stat(normalizedPath);
      if (current.ino !== stat.ino || current.ctimeMs !== stat.ctimeMs) return false;
      return this.upsertDocument({
        filePath: normalizedPath,
        content,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
        folder: folder || path.dirname(normalizedPath),
      });
    } catch {
      return false;
    }
  }

  async indexSources({ folders = [], filePaths = [], pruneMissing = false } = {}) {
    const db = this.open();
    const discovered = new Map(); // normalizedPath -> folder

    const walk = async (rootDir, dir, depth) => {
      if (depth > 8 || discovered.size >= 2000) return;
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (discovered.size >= 2000) break;
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue;
          await walk(rootDir, full, depth + 1);
        } else if (entry.isFile() && /\.(?:md|markdown|mdx)$/i.test(entry.name)) {
          discovered.set(path.resolve(full), path.resolve(rootDir));
        }
      }
    };

    for (const folder of folders) {
      if (folder && fs.existsSync(folder)) {
        await walk(folder, folder, 0);
      }
    }

    for (const fp of filePaths) {
      if (fp && fs.existsSync(fp)) {
        const resolved = path.resolve(fp);
        if (!discovered.has(resolved)) {
          discovered.set(resolved, path.dirname(resolved));
        }
      }
    }

    let updatedCount = 0;
    const pending = [...discovered.entries()];
    for (let start = 0; start < pending.length; start += 8) {
      const changed = await Promise.all(pending.slice(start, start + 8).map(([fp, folder]) =>
        this.indexFileFromDisk(fp, folder)));
      updatedCount += changed.filter(Boolean).length;
    }

    let removedCount = 0;
    if (pruneMissing) {
      const rows = db.prepare('SELECT path FROM documents').all();
      for (const row of rows) {
        if (!discovered.has(row.path) && !fs.existsSync(row.path)) {
          this.removeDocument(row.path);
          removedCount += 1;
        }
      }
    }

    return {
      indexedFiles: discovered.size,
      updatedCount,
      removedCount,
      stats: this.getStats(),
    };
  }

  search({ query, tag = '', folder = '', limit = 15 } = {}) {
    const db = this.open();
    const trimmed = String(query || '').trim();
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 15));
    if (!trimmed) return [];

    const terms = [...new Set(trimmed.split(/\s+/).filter(Boolean))];
    const canUseTrigram = terms.every((t) => t.length >= 3);

    const extraFilters = [];
    const extraParams = [];
    if (tag) {
      extraFilters.push('EXISTS (SELECT 1 FROM doc_tags dt WHERE dt.doc_path = d.path AND lower(dt.tag) = lower(?))');
      extraParams.push(tag.replace(/^#/, ''));
    }
    if (folder) {
      extraFilters.push("d.path LIKE ? ESCAPE '!'");
      extraParams.push(folderPattern(folder));
    }
    const filterSql = extraFilters.length ? `AND ${extraFilters.join(' AND ')}` : '';

    let rows = [];
    if (canUseTrigram) {
      const ftsQuery = terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND ');
      try {
        rows = db
          .prepare(`
            SELECT
              c.doc_path AS path,
              d.name AS name,
              d.title AS title,
              c.heading AS heading,
              c.start_line AS startLine,
              c.end_line AS endLine,
              c.content AS content,
              bm25(chunks_fts) AS rank
            FROM chunks_fts
            JOIN chunks c ON c.id = chunks_fts.rowid
            JOIN documents d ON d.path = c.doc_path
            WHERE chunks_fts MATCH ?
            ${filterSql}
            ORDER BY rank ASC
            LIMIT ?
          `)
          .all(ftsQuery, ...extraParams, safeLimit * 2);
      } catch {
        rows = [];
      }
    }

    // Fallback for 1–2 char Chinese/English keywords (trigram requires >= 3 chars)
    if (rows.length === 0) {
      const likeClauses = terms.map(
        () => "(c.content LIKE ? ESCAPE '!' OR c.heading LIKE ? ESCAPE '!' OR d.title LIKE ? ESCAPE '!')"
      );
      const likeParams = [];
      for (const t of terms) {
        const pattern = '%' + likeLiteral(t) + '%';
        likeParams.push(pattern, pattern, pattern);
      }
      rows = db
        .prepare(`
          SELECT
            c.doc_path AS path,
            d.name AS name,
            d.title AS title,
            c.heading AS heading,
            c.start_line AS startLine,
            c.end_line AS endLine,
            c.content AS content,
            0 AS rank
          FROM chunks c
          JOIN documents d ON d.path = c.doc_path
          WHERE ${likeClauses.join(' AND ')}
          ${filterSql}
          ORDER BY d.mtime_ms DESC
          LIMIT ?
        `)
        .all(...likeParams, ...extraParams, safeLimit * 2);
    }

    // Extract focused snippet around first matched term
    const firstTermLower = terms[0].toLowerCase();
    return rows.slice(0, safeLimit).map((row) => {
      const text = row.content || '';
      const idx = text.toLowerCase().indexOf(firstTermLower);
      let snippet;
      if (idx >= 0) {
        const start = Math.max(0, idx - 60);
        const end = Math.min(text.length, idx + 180);
        snippet = `${start > 0 ? '...' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '...' : ''}`;
      } else {
        snippet = text.slice(0, 200).replace(/\s+/g, ' ').trim();
      }

      // Use the first matching line of this slice, including long sections.
      let lineNumber = row.startLine;
      if (idx > 0) {
        const prefixLines = text.slice(0, idx).split('\n').length - 1;
        lineNumber = row.startLine + prefixLines;
      }

      return {
        path: row.path,
        name: row.name,
        title: row.title,
        heading: row.heading,
        lineNumber,
        snippet,
      };
    });
  }

  listDocuments({ tag = '', folder = '', limit = 200 } = {}) {
    const db = this.open();
    const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 200));
    const filters = [];
    const params = [];

    if (tag) {
      filters.push('EXISTS (SELECT 1 FROM doc_tags dt WHERE dt.doc_path = d.path AND lower(dt.tag) = lower(?))');
      params.push(tag.replace(/^#/, ''));
    }
    if (folder) {
      filters.push("d.path LIKE ? ESCAPE '!'");
      params.push(folderPattern(folder));
    }
    const whereSql = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    const docs = db
      .prepare(`
        SELECT d.path, d.name, d.title, d.folder, d.word_count AS wordCount, d.mtime_ms AS mtimeMs
        FROM documents d
        ${whereSql}
        ORDER BY d.mtime_ms DESC
        LIMIT ?
      `)
      .all(...params, safeLimit);

    const tagStmt = db.prepare('SELECT tag FROM doc_tags WHERE doc_path = ?');
    return docs.map((doc) => ({
      ...doc,
      tags: tagStmt.all(doc.path).map((r) => r.tag),
    }));
  }

  readDocument(pathOrTitle) {
    const db = this.open();
    const key = String(pathOrTitle || '').trim();
    if (!key) return null;

    let doc = db.prepare('SELECT path, name, title, word_count AS wordCount, mtime_ms AS mtimeMs, content FROM documents WHERE path = ?').get(key);
    if (!doc) {
      const base = stripMarkdownExt(key).toLowerCase();
      doc = db
        .prepare(
          'SELECT path, name, title, word_count AS wordCount, mtime_ms AS mtimeMs, content FROM documents WHERE lower(name) = lower(?) OR lower(title) = lower(?) OR lower(name) = lower(?) LIMIT 1'
        )
        .get(key, key, `${base}.md`);
    }
    if (!doc) return null;
    const tags = db.prepare('SELECT tag FROM doc_tags WHERE doc_path = ?').all(doc.path).map((r) => r.tag);
    return { ...doc, tags };
  }

  listTags() {
    const db = this.open();
    return db
      .prepare(`
        SELECT tag, COUNT(*) AS count
        FROM doc_tags
        GROUP BY tag
        ORDER BY count DESC, tag ASC
      `)
      .all();
  }

  getBacklinks(pathOrTitle) {
    const db = this.open();
    const doc = this.readDocument(pathOrTitle);
    const targetName = doc ? stripMarkdownExt(doc.name).toLowerCase() : stripMarkdownExt(pathOrTitle).toLowerCase();
    if (!targetName) return { incoming: [], outgoing: [] };

    const docs = db.prepare('SELECT path, name, title FROM documents').all();
    const resolve = wikiLookup(docs);
    const sources = new Set();
    for (const link of db.prepare('SELECT source_path, target_name FROM doc_links').iterate()) {
      if (doc ? resolve(link.source_path, link.target_name) === doc.path : wikiKey(link.target_name) === targetName) {
        sources.add(link.source_path);
      }
    }
    const incoming = docs.filter(d => sources.has(d.path));

    const outgoing = doc
      ? db.prepare('SELECT target_name AS target FROM doc_links WHERE source_path = ?').all(doc.path).map((r) => r.target)
      : [];

    return { incoming, outgoing };
  }

  getGraphData() {
    const db = this.open();
    const docs = db
      .prepare('SELECT path, name, title, word_count AS wordCount FROM documents ORDER BY mtime_ms DESC LIMIT 200')
      .all();
    const tagStmt = db.prepare('SELECT tag FROM doc_tags WHERE doc_path = ?');
    const links = db.prepare('SELECT source_path AS sourcePath, target_name AS targetName FROM doc_links').all();

    const resolve = wikiLookup(docs);
    const nodes = docs.map((doc) => {
      const tags = tagStmt.all(doc.path).map((r) => r.tag);
      return {
        id: doc.path,
        path: doc.path,
        name: doc.name,
        title: doc.title,
        wordCount: doc.wordCount || 0,
        tags,
        degree: 0,
      };
    });

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const edgeSet = new Set();
    const edges = [];

    // 1. Direct [[wiki-link]] edges
    for (const link of links) {
      if (!nodeMap.has(link.sourcePath)) continue;
      const targetPath = resolve(link.sourcePath, link.targetName);
      if (!targetPath || targetPath === link.sourcePath) continue;
      const key = `wiki:${link.sourcePath}->${targetPath}`;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({ source: link.sourcePath, target: targetPath, kind: 'wiki', label: '双链' });
      nodeMap.get(link.sourcePath).degree += 1;
      nodeMap.get(targetPath).degree += 1;
    }

    // 2. Shared #tag edges (capped per tag so huge tags don't create a hairball)
    const docsByTag = new Map();
    for (const node of nodes) {
      for (const tag of node.tags) {
        if (!docsByTag.has(tag)) docsByTag.set(tag, []);
        docsByTag.get(tag).push(node.id);
      }
    }
    for (const [tag, docIds] of docsByTag.entries()) {
      if (docIds.length < 2 || docIds.length > 20) continue;
      for (let i = 0; i < docIds.length; i += 1) {
        for (let j = i + 1; j < docIds.length; j += 1) {
          const a = docIds[i] < docIds[j] ? docIds[i] : docIds[j];
          const b = docIds[i] < docIds[j] ? docIds[j] : docIds[i];
          const key = `tag:${a}<->${b}`;
          if (edgeSet.has(key)) continue;
          edgeSet.add(key);
          edges.push({ source: a, target: b, kind: 'tag', label: `#${tag}` });
          nodeMap.get(a).degree += 1;
          nodeMap.get(b).degree += 1;
        }
      }
    }

    return { nodes, edges };
  }

  async embedText(text, config) {
    if (!config || !config.enabled || !config.endpoint || !config.model) {
      throw new Error('Embedding config is disabled or incomplete');
    }
    const cleanText = String(text || '').trim().slice(0, 4000);
    if (!cleanText) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const base = String(config.endpoint).replace(/\/+$/, '');
      if (config.provider === 'openai') {
        const url = base.endsWith('/embeddings') ? base : `${base}/v1/embeddings`;
        const headers = { 'Content-Type': 'application/json' };
        if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ model: config.model, input: cleanText }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Embedding HTTP ${res.status}`);
        const json = await res.json();
        const vec = json?.data?.[0]?.embedding;
        if (!Array.isArray(vec) || vec.length === 0) throw new Error('Empty embedding vector');
        return Float32Array.from(vec);
      }

      // Default: local Ollama (/api/embed or fallback /api/embeddings)
      let res = await fetch(`${base}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: config.model, input: cleanText }),
        signal: controller.signal,
      });
      if (res.status === 404) {
        res = await fetch(`${base}/api/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: config.model, prompt: cleanText }),
          signal: controller.signal,
        });
      }
      if (!res.ok) throw new Error(`Ollama Embedding HTTP ${res.status}`);
      const json = await res.json();
      const vec = Array.isArray(json?.embeddings?.[0]) ? json.embeddings[0] : json?.embedding;
      if (!Array.isArray(vec) || vec.length === 0) throw new Error('Empty Ollama embedding vector');
      return Float32Array.from(vec);
    } finally {
      clearTimeout(timer);
    }
  }

  async indexEmbeddings(config) {
    const db = this.open();
    if (!config || !config.enabled || !config.endpoint || !config.model) {
      return { success: false, embeddedCount: 0, totalChunks: 0, error: '请先开启并填写 Embedding 模型配置' };
    }

    const pending = db
      .prepare(`
        SELECT c.id, c.heading, c.content, d.title
        FROM chunks c
        JOIN documents d ON d.path = c.doc_path
        LEFT JOIN chunk_embeddings e ON e.chunk_id = c.id AND e.model = ?
        WHERE e.chunk_id IS NULL
      `)
      .all(config.model);

    const totalChunks = db.prepare('SELECT COUNT(*) AS n FROM chunks').get().n;
    const upsertStmt = db.prepare(`
      INSERT OR REPLACE INTO chunk_embeddings (chunk_id, model, dims, vector, updated_at)
      SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM chunks WHERE id=?)
    `);

    let embeddedCount = 0;
    for (const row of pending) {
      const vec = await this.embedText(`${row.title}\n${row.heading}\n${row.content}`, config);
      if (!vec) continue;
      // L2-normalize once on write so search is a super fast dot product
      let norm = 0;
      for (let i = 0; i < vec.length; i += 1) norm += vec[i] * vec[i];
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < vec.length; i += 1) vec[i] /= norm;

      const bytes = new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
      embeddedCount += upsertStmt.run(row.id, config.model, vec.length, bytes, Date.now(), row.id).changes;
    }

    return {
      success: true,
      embeddedCount,
      totalChunks,
      model: config.model,
      stats: this.getStats(),
    };
  }

  async hybridSearch({ query, tag = '', folder = '', limit = 15, embeddingConfig = null } = {}) {
    const ftsHits = this.search({ query, tag, folder, limit }).map((h) => ({ ...h, matchMode: 'fts' }));
    if (!embeddingConfig || !embeddingConfig.enabled || !embeddingConfig.endpoint || !embeddingConfig.model) {
      return ftsHits;
    }

    const db = this.open();
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 15));
    const countRow = db
      .prepare('SELECT COUNT(*) AS n FROM chunk_embeddings WHERE model = ?')
      .get(embeddingConfig.model);
    if (!countRow || countRow.n === 0) {
      return ftsHits;
    }

    try {
      const queryVec = await this.embedText(query, embeddingConfig);
      if (!queryVec) return ftsHits;
      let qNorm = 0;
      for (let i = 0; i < queryVec.length; i += 1) qNorm += queryVec[i] * queryVec[i];
      qNorm = Math.sqrt(qNorm) || 1;
      for (let i = 0; i < queryVec.length; i += 1) queryVec[i] /= qNorm;

      const filters = ['e.model = ?'];
      const params = [embeddingConfig.model];
      if (tag) {
        filters.push('EXISTS (SELECT 1 FROM doc_tags dt WHERE dt.doc_path = c.doc_path AND lower(dt.tag) = lower(?))');
        params.push(tag.replace(/^#/, ''));
      }
      if (folder) {
        filters.push("c.doc_path LIKE ? ESCAPE '!'");
        params.push(folderPattern(folder));
      }

      const rows = db
        .prepare(`
          SELECT
            c.doc_path AS path,
            d.name AS name,
            d.title AS title,
            c.heading AS heading,
            c.start_line AS startLine,
            c.content AS content,
            e.dims AS dims,
            e.vector AS vector
          FROM chunk_embeddings e
          JOIN chunks c ON c.id = e.chunk_id
          JOIN documents d ON d.path = c.doc_path
          WHERE ${filters.join(' AND ')}
        `)
        .all(...params);

      const scored = [];
      for (const row of rows) {
        if (!row.vector || row.dims !== queryVec.length) continue;
        const buf = row.vector;
        const vec = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
        if (vec.length !== queryVec.length) continue;
        let dot = 0;
        for (let i = 0; i < vec.length; i += 1) dot += vec[i] * queryVec[i];
        if (dot >= 0.28) {
          scored.push({
            score: dot,
            path: row.path,
            name: row.name,
            title: row.title,
            heading: row.heading,
            lineNumber: row.startLine,
            snippet: String(row.content || '').slice(0, 200).replace(/\s+/g, ' ').trim(),
          });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      const vecTop = scored.slice(0, safeLimit * 2);

      // Reciprocal Rank Fusion (RRF)
      const fused = new Map();
      ftsHits.forEach((hit, idx) => {
        const key = `${hit.path}::${hit.heading}`;
        fused.set(key, {
          ...hit,
          rrf: 1 / (60 + idx + 1),
          hasFts: true,
          hasVec: false,
        });
      });
      vecTop.forEach((hit, idx) => {
        const key = `${hit.path}::${hit.heading}`;
        const prev = fused.get(key);
        const boost = 1 / (60 + idx + 1);
        if (prev) {
          prev.rrf += boost;
          prev.hasVec = true;
          prev.matchMode = 'hybrid';
        } else {
          fused.set(key, {
            path: hit.path,
            name: hit.name,
            title: hit.title,
            heading: hit.heading,
            lineNumber: hit.lineNumber,
            snippet: hit.snippet,
            matchMode: 'semantic',
            rrf: boost,
            hasFts: false,
            hasVec: true,
          });
        }
      });

      return Array.from(fused.values())
        .sort((a, b) => b.rrf - a.rrf)
        .slice(0, safeLimit)
        .map(({ rrf: _rrf, hasFts: _f, hasVec: _v, ...rest }) => rest);
    } catch {
      return ftsHits;
    }
  }

  getStats() {
    const db = this.open();
    const docCount = db.prepare('SELECT COUNT(*) AS n FROM documents').get().n;
    const chunkCount = db.prepare('SELECT COUNT(*) AS n FROM chunks').get().n;
    const tagCount = db.prepare('SELECT COUNT(DISTINCT tag) AS n FROM doc_tags').get().n;
    const linkCount = db.prepare('SELECT COUNT(*) AS n FROM doc_links').get().n;
    const embeddedChunkCount = db.prepare('SELECT COUNT(*) AS n FROM chunk_embeddings').get().n;
    let dbBytes = 0;
    try {
      dbBytes += fs.statSync(this.dbPath).size;
      if (fs.existsSync(`${this.dbPath}-wal`)) {
        dbBytes += fs.statSync(`${this.dbPath}-wal`).size;
      }
    } catch {
      dbBytes = 0;
    }
    return {
      dbPath: this.dbPath,
      docCount,
      chunkCount,
      tagCount,
      linkCount,
      embeddedChunkCount,
      dbBytes,
    };
  }
}

function replaceMarkdownSection(markdown, targetHeading, newSectionBody) {
  const lines = String(markdown || '').split('\n');
  const wanted = String(targetHeading || '').replace(/^#+\s*/, '').trim().toLowerCase();
  if (!wanted) return null;

  let startIdx = -1;
  let headingLevel = 0;
  let endIdx = lines.length;
  for (const { i, heading, level } of proseLines(lines)) {
    if (!level) continue;
    if (startIdx >= 0) {
      if (level <= headingLevel) { endIdx = i; break; }
    } else if (heading.toLowerCase() === wanted) {
      startIdx = i;
      headingLevel = level;
    }
  }
  if (startIdx < 0) return null;
  const bodyLines = String(newSectionBody || '').replace(/\r\n/g, '\n').trimEnd();
  const nextLines = [
    ...lines.slice(0, startIdx + 1),
    '',
    bodyLines,
    '',
    ...lines.slice(endIdx),
  ];
  return nextLines.join('\n');
}

module.exports = {
  LocalKnowledgeBase,
  parseFrontMatterAndMeta,
  splitMarkdownChunks,
  replaceMarkdownSection,
};

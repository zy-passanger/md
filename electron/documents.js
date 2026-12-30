const fs = require('node:fs/promises');
const path = require('node:path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);

const pending = new Map();
function serialized(filePath, operation) {
  const previous = pending.get(filePath) || Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  pending.set(filePath, next);
  return next.finally(() => {
    if (pending.get(filePath) === next) pending.delete(filePath);
  });
}

// CodeMirror positions are offsets in LF-normalized text.
function normalizeDocument(raw) {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

// Reject undecodable bytes instead of writing replacement characters back to
// disk. Only infer UTF-16 when a byte order mark makes the encoding unambiguous.
function decodeDocument(bytes) {
  const mark = bytes.length >= 2 ? bytes.readUInt16BE(0) : 0;
  const encoding = mark === 0xfffe ? 'utf-16le' : mark === 0xfeff ? 'utf-16be' : 'utf-8';
  let raw;
  try { raw = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error('无法识别文件编码，请使用 UTF-8 或带 BOM 的 UTF-16 文档'); }
  if (raw.includes('\0')) throw new Error('文件含有二进制数据，未作为 Markdown 打开');
  return { raw, encoding };
}

async function readDocument(filePath) {
  return normalizeDocument(decodeDocument(await fs.readFile(filePath)).raw);
}

function encodeDocument(text, raw, encoding) {
  if (!text.isWellFormed() || text.includes('\0')) throw new Error('文本含有无效字符，未写入文件');
  const eol = raw.match(/\r\n?|\n/)?.[0] ?? '\n';
  const body = (raw.startsWith('\uFEFF') ? '\uFEFF' : '') + text.replace(/\r\n?|\n/g, eol);
  if (encoding === 'utf-8') return body;
  const bytes = Buffer.from(body, 'utf16le');
  return encoding === 'utf-16be' ? bytes.swap16() : bytes;
}

async function hydrateDocument(file) {
  if (!file?.path) return file;
  const { diskBaseline, content, ...metadata } = file;
  try {
    const disk = await readDocument(file.path);
    if (typeof content !== 'string' || normalizeDocument(content) === disk) {
      return { ...metadata, content: disk };
    }
    const dirty = { ...metadata, content: normalizeDocument(content), diskBaseline: diskBaseline ?? null };
    return disk === diskBaseline ? dirty : { ...dirty, conflict: disk };
  } catch {
    // A disconnected volume must never cause an empty replacement file.
    return { ...metadata, path: '', missingPath: file.path, content: content ?? '' };
  }
}

// Preserve FIFO for an exact path, then lock its physical target. Symlinks
// share the canonical path even across atomic replacements. Hard links keep
// their inode because writeDocument updates them in place.
async function identity(file) {
  try {
    const target = await fs.realpath(file);
    const info = await fs.stat(target, { bigint: true });
    return info.nlink > 1n ? 'inode:' + info.dev + ':' + info.ino : 'path:' + target;
  } catch (error) {
    if (error.code !== 'ENOENT' || (await lookup(file))?.isSymbolicLink()) throw error;
    return 'path:' + path.join(await fs.realpath(path.dirname(file)), path.basename(file));
  }
}

function withPaths(keys, operation) {
  // Deterministic order prevents inverse moves from locking each other out.
  const sorted = [...new Set(keys)].sort();
  const acquire = i => i === sorted.length ? operation() : serialized(sorted[i], () => acquire(i + 1));
  return acquire(0);
}

function withDocuments(paths, operation) {
  return withPaths(paths, async () => withPaths(await Promise.all(paths.map(identity)), operation));
}

function saveDocument(filePath, text, expected) {
  const file = path.resolve(filePath);
  return withDocuments([file], () => writeDocument(file, text, expected));
}

async function writeDocument(filePath, text, expected) {
  let dest = filePath;
  let stat;
  let raw = '', encoding = 'utf-8';
  try {
    dest = await fs.realpath(filePath);
    stat = await fs.stat(dest);
    ({ raw, encoding } = decodeDocument(await fs.readFile(dest)));
    const disk = normalizeDocument(raw);
    if (disk === text) return { success: true, mtimeMs: stat.mtimeMs };
    if (expected !== undefined && expected !== disk) {
      return { success: false, conflict: disk, mtimeMs: stat.mtimeMs };
    }
    await fs.access(dest, fs.constants.W_OK);
  } catch (error) {
    if (error.code !== 'ENOENT' || expected !== undefined) throw error;
  }
  const body = encodeDocument(text, raw, encoding);
  const checkLatest = async () => {
    const now = await lookup(dest);
    if (now && (!stat || stat.dev !== now.dev || stat.ino !== now.ino ||
        stat.ctimeMs !== now.ctimeMs || stat.size !== now.size)) {
      return { success: false, conflict: await readDocument(dest), mtimeMs: now.mtimeMs };
    }
    if (stat && !now) throw new Error('原文件已移动或删除，请另存为');
  };
  if (stat?.nlink > 1) {
    // Replacing this inode would silently break all other hard links.
    const changed = await checkLatest();
    if (changed) return changed;
    await fs.writeFile(dest, body, { flush: true });
  } else {
    const dir = await fs.mkdtemp(path.join(path.dirname(dest), '.md-editor-'));
    const tmp = path.join(dir, 'save.tmp');
    try {
      if (stat && process.platform === 'darwin') {
        // Node's copyFile drops Finder tags and the creation date on macOS.
        // Clone in the same directory to retain xattrs and ACLs on APFS.
        await execFile('/bin/cp', ['-cp', dest, tmp]);
        await fs.writeFile(tmp, body, { flush: true });
      } else {
        await fs.writeFile(tmp, body, { flag: 'wx', mode: stat?.mode ?? 0o666, flush: true });
        if (stat) await fs.chmod(tmp, stat.mode & 0o777);
      }
      const changed = await checkLatest();
      if (changed) return changed;
      await fs.rename(tmp, dest);
    } finally {
      await fs.unlink(tmp).catch(() => {});
      await fs.rmdir(dir).catch(() => {});
    }
  }
  return { success: true, mtimeMs: (await fs.stat(dest)).mtimeMs };
}

function* proseLines(lines) {
  let fence = '', block = '';
  const yamlEnd = /^---\s*$/.test(lines[0])
    ? lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) : -1;
  for (let i = yamlEnd + 1; i < lines.length; i++) {
    const line = lines[i];
    if (block) {
      if (line.toLowerCase().includes(block)) block = '';
      continue;
    }
    const plain = line.replace(/^(?: {0,3}>[ \t]?)+/, '');
    if (fence) {
      const end = plain.trim();
      if (/^ {0,3}[\x60~]/.test(plain) && end.startsWith(fence) && end === fence[0].repeat(end.length)) fence = '';
      continue;
    }
    const open = /^ {0,3}(\x60{3,}|~{3,})/.exec(plain);
    if (open) { fence = open[1]; continue; }
    if (/^(?: {4}|\t)/.test(plain)) continue;
    const html = /^ {0,3}(?:<!--|<(pre|script|style|textarea)[ >])/i.exec(plain);
    if (html) {
      const close = html[1] ? '</' + html[1].toLowerCase() + '>' : '-->';
      if (!plain.toLowerCase().includes(close)) block = close;
      continue;
    }
    const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/.exec(line);
    const heading = match ? (match[2] || '').trimEnd().replace(/[ \t]+#+$/, '').trim() : '';
    yield { i, line, heading, level: match?.[1].length ?? 0 };
  }
}

// Visit only inline link destinations and reference definitions. In
// particular, the same URI in a comment, code snippet or caption is text.
function mapDestinations(source, transform) {
  if (!source.includes('[')) return source;
  const lines = source.split('\n');
  const tokens = /\\.|(\x60+)|<!--.*?(?:-->|$)|(^ {0,3}\[[^\]\n]+\]:[ \t]*|\]\([ \t]*)|(\[)/g;
  const destination = /<((?:\\.|[^<>\\])+)>|((?:\\.|[^\s()<>\\]|\((?:\\.|[^\s()<>\\])*\))+)/y;
  const end = /[ \t]*(?:(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\([^()]*\))[ \t]*)?\)/y;
  for (const { i, line } of proseLines(lines)) {
    if (!line.includes('[')) continue;
    let part = '', offset = 0, depth = 0, code = 0;
    tokens.lastIndex = 0;
    for (let token; (token = tokens.exec(line));) {
      if (token[1]) {
        if (!code) code = token[1].length;
        else if (code === token[1].length) code = 0;
        continue;
      }
      if (code) continue;
      if (token[3]) { depth++; continue; }
      if (!token[2]) continue;
      const inline = token[2].startsWith(']');
      if (inline && !depth) continue;
      if (inline) depth--;
      destination.lastIndex = tokens.lastIndex;
      const match = destination.exec(line);
      if (!match) continue;
      end.lastIndex = destination.lastIndex;
      if (inline && !end.test(line)) continue;
      tokens.lastIndex = inline ? end.lastIndex : destination.lastIndex;
      const raw = match[1] ?? match[2];
      const next = transform(raw);
      if (!next || next === raw) continue;
      const start = match.index + (match[1] ? 1 : 0);
      part += line.slice(offset, start) + next;
      offset = start + raw.length;
    }
    if (offset) lines[i] = part + line.slice(offset);
  }
  return lines.join('\n');
}

const encodeSegment = name => name.replace(/[%#?()<> \t]/g,
  c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase());
const markdownFileUrl = file => require('node:url').pathToFileURL(file).href.replaceAll('(', '%28').replaceAll(')', '%29');

function relativeFolder(from, to) {
  const relative = path.relative(from, to);
  return path.isAbsolute(relative) ? markdownFileUrl(to) : relative.split(path.sep).map(encodeSegment).join('/');
}

// Save As leaves original attachments in place. A move may have relocated the
// document's own .assets directory. Resolve both relative to the new parent.
function relocateLinks(source, from, to, directories = new Map()) {
  if (from === to && !directories.size) return source;
  const parent = relativeFolder(to, from);
  const targets = new Map();
  for (const [prefix, dir] of directories) {
    if (path.join(to, prefix) !== dir) targets.set(prefix, relativeFolder(to, dir) || '.');
  }
  return mapDestinations(source, raw => {
    if (/^(?:[a-z][a-z0-9+.-]*:|[\\/#?])/i.test(raw)) return raw;
    const file = raw.replace(/[?#].*$/, '');
    const suffix = raw.slice(file.length);
    const local = file.replace(/^\.\//, '');
    const boundary = local.indexOf('/');
    if (boundary > 0 && directories.size) {
      const folder = local.slice(0, boundary);
      let name = folder;
      try { name = decodeURIComponent(folder); } catch { /* literal percent */ }
      const target = targets.get(name) ?? targets.get(folder);
      if (target) return target + local.slice(boundary) + suffix;
      if (directories.has(name) || directories.has(folder)) return raw;
    }
    if (!parent) return raw;
    const next = parent.startsWith('file:') ? parent + '/' + local : path.posix.join(parent, local);
    return next + suffix;
  });
}

const lookup = async file => {
  try { return await fs.lstat(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
};

async function moveDocument(sourcePath, targetPath, expected) {
  const source = path.resolve(sourcePath), target = path.resolve(targetPath);
  if (source === target) return {};
  return withDocuments([source, target], async () => {
    const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
    const [before, existing] = await Promise.all([fs.lstat(source), lookup(target)]);
    if (existing && !(same(before, existing) && before.nlink === 1)) throw new Error('目标文件已存在');
    const original = await readDocument(source);
    if (expected !== undefined && original !== expected) throw new Error('磁盘内容已变化，请重新载入后再移动');
    const from = path.parse(source), to = path.parse(target);
    const oldAssets = path.join(from.dir, from.name + '.assets');
    const newAssets = path.join(to.dir, to.name + '.assets');
    const directories = new Map();
    let assetsMoved = false, moved = false, copied = false;
    try {
      if (before.isFile() && before.nlink === 1) {
        const assets = await lookup(oldAssets);
        if (assets?.isDirectory() && oldAssets !== newAssets) {
          const dest = await lookup(newAssets);
          // Never merge unrelated asset trees or remove a same-named file.
          if (!dest || same(assets, dest)) {
            try { await fs.rename(oldAssets, newAssets); assetsMoved = true; }
            catch (error) { if (error.code !== 'EXDEV') throw error; }
          }
          directories.set(path.basename(oldAssets), assetsMoved ? newAssets : oldAssets);
        }
        const shared = path.join(from.dir, 'assets');
        if (from.dir !== to.dir && (await lookup(shared))?.isDirectory()) directories.set('assets', shared);
      }
      const updated = relocateLinks(original, from.dir, to.dir, directories);
      const check = await fs.lstat(source);
      if (!same(before, check) || before.ctimeMs !== check.ctimeMs) throw new Error('文件在移动期间发生变化');
      if (!existing && await lookup(target)) throw new Error('目标文件已存在');
      try { await fs.rename(source, target); moved = true; }
      catch (error) {
        if (error.code !== 'EXDEV' || !before.isFile()) throw error;
        await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
        copied = true;
      }
      if (updated !== original) {
        const saved = await writeDocument(target, updated, original);
        if (!saved.success) throw new Error('移动时目标文件发生了更改');
      }
      if (copied) {
        const now = await fs.lstat(source);
        if (!same(now, before) || now.ctimeMs !== before.ctimeMs) throw new Error('源文件已改变，已保留原件');
        await fs.unlink(source);
      }
      return updated === original ? {} : { updatedContent: updated };
    } catch (error) {
      if (moved && !(await lookup(source))) await fs.rename(target, source);
      if (assetsMoved && !(await lookup(oldAssets))) await fs.rename(newAssets, oldAssets);
      // If a cross-volume copy already exists, preserve it on an IO failure.
      throw error;
    }
  });
}

async function readWorkspace(filePath) {
  let text;
  try {
    text = await fs.readFile(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const data = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(text));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError();
    for (const name of ['openFiles', 'closedTabs', 'projects', 'mountedFolders', 'openedFileHistory', 'trashItems', 'pinnedFileIds']) {
      if (data[name] != null && !Array.isArray(data[name])) throw new TypeError();
    }
    if (data.openFiles?.some(f => !f || typeof f !== 'object' || (f.path != null && typeof f.path !== 'string') ||
      (f.content != null && typeof f.content !== 'string'))) throw new TypeError();
    return data;
  } catch {
    // Keep the original bytes for recovery. If this fails, propagate the
    // error so this window cannot replace the unreadable store on exit.
    const name = path.basename(filePath) + '.invalid-' + Date.now();
    await fs.rename(filePath, path.join(path.dirname(filePath), name));
    return { openFiles: [], content: '', sessionWarning: '上次会话无法解析，已保留原文件 ' + name };
  }
}

module.exports = {
  moveDocument, readDocument, hydrateDocument, normalizeDocument, saveDocument, serialized, readWorkspace,
  proseLines, mapDestinations, encodeSegment, markdownFileUrl, relocateLinks,
};

// Only files named by the internal draft-image writer are eligible. Treat the
// editor's known workspaces as a single reference set, including dormant ones.
async function unusedDraftImages({ data, activeContents = [], roots = [], ignored = new Set() }) {
  const dir = path.join(data, 'pasted-assets');
  const candidates = new Map();
  const image = /img-(?:[a-f0-9]{10}|[a-f0-9]{20}|[a-f0-9]{64})\.(?:png|jpe?g|webp|gif|svg)/gi;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.match(image)?.[0] !== entry.name) continue;
    const location = path.join(dir, entry.name);
    const stat = await fs.lstat(location);
    candidates.set(entry.name.toLowerCase(), { location, size: stat.size, modified: stat.ctimeMs });
  }
  const keep = text => {
    if (typeof text === 'string') {
      for (const m of text.matchAll(image)) candidates.delete(m[0].toLowerCase());
    }
  };
  activeContents.forEach(keep);
  if (!candidates.size) return [];
  const documents = new Set();
  const folders = new Set(roots.filter(Boolean));
  const scanned = new Set();
  const scan = async (folder, metadata = false) => {
    if (!candidates.size || scanned.has(folder)) return;
    scanned.add(folder);
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const location = path.join(folder, entry.name);
      if (entry.isDirectory() && !ignored.has(entry.name)) await scan(location, metadata);
      else if ((entry.isFile() || entry.isSymbolicLink()) &&
        (metadata ? /\.json$/i : /\.(?:md|markdown|mdx|txt)$/i).test(entry.name)) documents.add(location);
    }
  };
  for (const entry of await fs.readdir(data, { withFileTypes: true })) {
    if (/^session-store(?:-\d+)?\.json$/.test(entry.name)) {
      const raw = await fs.readFile(path.join(data, entry.name), 'utf8');
      keep(raw);
      const session = JSON.parse(raw);
      for (const record of [...(session.openFiles || []), ...(session.closedTabs || []),
        ...(session.openedFileHistory || []), ...(session.trashItems || []).map(t => t.file)]) {
        if (record?.path) documents.add(record.path);
      }
      for (const item of session.mountedFolders || []) if (item.path) folders.add(item.path);
      for (const item of session.projects || []) if (item.directoryPath) folders.add(item.directoryPath);
    } else if (entry.isDirectory() && ['templates', 'versions', 'window-drafts'].includes(entry.name)) {
      await scan(path.join(data, entry.name), true);
    }
  }
  for (const folder of folders) await scan(folder);
  // Stream one file at a time and carry the end of a chunk across boundaries.
  for (const file of documents) {
    if (!candidates.size) break;
    let info;
    try { info = await fs.stat(file); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (!info.isFile()) continue;
    const stream = require('node:fs').createReadStream(file, { encoding: 'utf8' });
    let tail = '';
    for await (const chunk of stream) {
      // A UTF-16LE/BE document stores each ASCII hash byte next to a NUL.
      const part = tail + chunk.replaceAll('\0', '');
      keep(part);
      tail = part.slice(-80);
      if (!candidates.size) break;
    }
  }
  return [...candidates.values()];
}

module.exports.unusedDraftImages = unusedDraftImages;

import { matchWikiNote, wikiKey } from '../../electron/wiki.mjs';
import type { BacklinkItem, EditorFile, HeadingItem, MountedFolder } from '../types/editor';
import { type MarkdownTask, allocateHeadingId, buildImageMarkdownPath, extractFrontMatter, md, slugifyHeading, stripMarkdownExt } from './markdown';

export type Reference = { kind: 'wiki' | 'image' | 'link'; raw: string; line: number };
type Note = { name: string; path: string; relativePath?: string; fileId?: string };
type Resolution = { path: string; fileId?: string; fragment: string; issue?: string; external?: boolean };

const slash = (path: string) => path.replaceAll('\\', '/');
const pathKey = (path: string) => /^[a-z]:/i.test(path) ? slash(path).toLowerCase() : path;
export const isDocumentPath = (path: string) => /\.(?:md|markdown|mdx|txt)$/i.test(path);

// Parse without rendering, loading media, highlighting code or starting Mermaid.
export function inspectMarkdown(source: string) {
  const { bodyContent, lineOffset } = extractFrontMatter(source);
  const tasks: MarkdownTask[] = [];
  const tokens = md.parse(bodyContent, { lineOffset, tasks });
  const counts = Object.create(null);
  const headings: HeadingItem[] = [], links: Reference[] = [];
  let line = lineOffset;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.map) line = token.map[0] + lineOffset;
    if (token.type === 'heading_open') {
      const text = tokens[i + 1]?.content.trim() ?? '';
      headings.push({ text, level: Number(token.tag.slice(1)), line, id: allocateHeadingId(text, counts) });
    }
    if (token.type !== 'inline') continue;
    for (const child of token.children ?? []) {
      if (child.type === 'softbreak' || child.type === 'hardbreak') line++;
      if (child.type === 'wiki_link') links.push({ kind: 'wiki', raw: child.meta.target, line });
      if (child.type === 'image') links.push({ kind: 'image', raw: child.attrGet('src') ?? '', line });
      if (child.type === 'link_open') links.push({ kind: 'link', raw: child.attrGet('href') ?? '', line });
    }
  }
  return { headings, links, tasks };
}

export function matchHeading(headings: HeadingItem[], fragment: string) {
  const name = fragment.trim();
  const slug = slugifyHeading(name);
  return headings.find(h => h.id === name) ?? headings.find(h => h.text === name) ??
    headings.find(h => h.id === slug);
}

export function indexNotes(files: EditorFile[], folders: MountedFolder[]) {
  const notes = new Map<string, Note>();
  for (const file of files) {
    notes.set(file.path ? pathKey(file.path) : file.id, { name: file.name, path: file.path, fileId: file.id });
  }
  for (const folder of folders) {
    for (const file of folder.files) {
      const id = pathKey(file.path);
      const previous = notes.get(id);
      if (!previous?.relativePath || file.relativePath.length < previous.relativePath.length) {
        notes.set(id, { ...previous, ...file });
      }
    }
  }
  const byName = new Map<string, Note[]>();
  for (const note of notes.values()) {
    const target = wikiKey(note.name);
    const list = byName.get(target);
    if (list) list.push(note);
    else byName.set(target, [note]);
  }
  const candidates = [];
  for (const [name, matches] of byName) {
    if (!name) continue;
    // Count path suffixes once per duplicate group. Thousands of README.md
    // files should cost roughly the total number of path segments, not N².
    const paths = matches.map(n => slash(n.path || n.name).split('/').filter(Boolean));
    const counts = new Map<string, number>();
    if (matches.length > 1) {
      for (const parts of paths) {
        let suffix = name;
        for (let i = parts.length - 2; i >= 0; --i) {
          suffix = parts[i].normalize('NFC').toLowerCase() + '/' + suffix;
          counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
        }
      }
    }
    for (let i = 0; i < matches.length; ++i) {
      const note = matches[i], parts = paths[i];
      if (!note.path && /^(untitled|未命名)( \d+)?$/.test(name)) continue;
      let target = stripMarkdownExt(note.name);
      if (matches.length > 1) {
        let suffix = name;
        for (let j = parts.length - 2; j >= 0; --j) {
          suffix = parts[j].normalize('NFC').toLowerCase() + '/' + suffix;
          target = parts[j] + '/' + target;
          if (counts.get(suffix) === 1) break;
        }
        if (counts.get(suffix) !== 1) target = parts.join('/');
      }
      if (!/[\[\]|]/.test(target)) {
        candidates.push({ target, label: note.name, path: note.relativePath || note.path || undefined });
      }
    }
  }
  return { notes, byName, candidates };
}

export type NoteIndex = ReturnType<typeof indexNotes>;

const decoded = (value: string) => {
  try { return decodeURIComponent(value); } catch { return value; }
};

export function resolveReference(kind: Reference['kind'], raw: string, current: EditorFile, index: NoteIndex): Resolution {
  const error = (issue: string): Resolution => ({ path: '', fragment: '', issue });
  const here = (fragment: string) => ({ path: current.path, fileId: current.id, fragment });
  if (!raw) return error('链接地址为空');
  if (raw.startsWith('#')) return here(decoded(raw.slice(1)));
  if (kind === 'wiki') {
    const match = matchWikiNote(raw, current.path, index.byName);
    if ('issue' in match) return error(match.issue);
    return { path: match.note.path, fileId: match.note.fileId, fragment: decoded(match.fragment) };
  }
  if (/^(?!file:)[a-z][a-z\d+.-]*:|^[\\/]{2}/i.test(raw)) return { external: true, fragment: '', path: '' };
  if (!current.path && !/^(file:|\/)/i.test(raw)) return error('先保存文档才能解析相对路径');
  try {
    const url = new URL(raw, current.path ? buildImageMarkdownPath(current.path, null) : 'file:///');
    if (url.host || url.protocol !== 'file:') return { external: true, fragment: '', path: '' };
    const path = decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:\/)/, '$1');
    if (!path || /^(?:[\\/]){2}|\0/.test(path)) return error('地址格式无效');
    return { path, fileId: index.notes.get(pathKey(path))?.fileId, fragment: decoded(url.hash.slice(1)) };
  } catch {
    return error('地址格式无效');
  }
}

const cachedReferences = new WeakMap<EditorFile, Reference[]>();

export function findBacklinksForFile(target: EditorFile, files: EditorFile[], index: NoteIndex) {
  const results: BacklinkItem[] = [];
  for (const file of files) {
    if (file.id === target.id || !/\[\[|\]\(|\]\[/.test(file.content)) continue;
    let references = cachedReferences.get(file);
    if (!references) {
      references = inspectMarkdown(file.content).links;
      cachedReferences.set(file, references);
    }
    const match = references.find(ref => ref.kind !== 'image' &&
      resolveReference(ref.kind, ref.raw, file, index).fileId === target.id);
    if (match) results.push({
      fileId: file.id, name: file.name, path: file.path, line: match.line,
      snippet: file.content.split('\n', match.line + 1).at(-1)?.trim().slice(0, 120) || match.raw,
    });
  }
  return results;
}

export type LinkReport = { local: number; skipped: number; issues: Array<Reference & { issue: string }> };
type LinkReader = Pick<NonNullable<Window['electronAPI']>, 'readFile' | 'inspectPaths'>;

export async function checkDocumentLinks(current: EditorFile, files: EditorFile[], index: NoteIndex,
  api: LinkReader, signal?: AbortSignal): Promise<LinkReport> {
  const { headings, links } = inspectMarkdown(current.content);
  const report: LinkReport = { local: 0, skipped: 0, issues: [] };
  const sources = new Map(files.map(file => [file.id, file]));
  const targets = links.map(ref => ({ ref, ...resolveReference(ref.kind, ref.raw, current, index) }));
  const unique = [...new Set(targets.filter(t => !t.external && t.path && t.fileId !== current.id).map(t => t.path))];
  const status = new Map<string, string>();
  if (api.inspectPaths) {
    for (let i = 0; i < unique.length; i += 256) {
      signal?.throwIfAborted();
      const batch = unique.slice(i, i + 256);
      const states = await api.inspectPaths(batch);
      batch.forEach((path, j) => status.set(path, states[j]));
    }
  }
  const outlines = new Map<string, HeadingItem[] | null>([[current.id, headings]]);
  for (const { ref, external, path, fileId, fragment, issue } of targets) {
    signal?.throwIfAborted();
    if (external) { report.skipped++; continue; }
    report.local++;
    let reason = issue;
    const state = status.get(path);
    if (!reason && state === 'missing') reason = ref.kind === 'image' ? '图片不存在' : '文件不存在';
    if (!reason && (state === 'unreadable' || (!state && !fileId))) reason = '无法访问目标';
    if (!reason && state === 'folder' && ref.kind === 'image') reason = '图片地址指向了文件夹';
    if (!reason && fragment && ref.kind !== 'image' && (fileId || isDocumentPath(path))) {
      const id = fileId || path;
      if (!outlines.has(id)) {
        const file = fileId ? sources.get(fileId) : null;
        const text = file ? file.content : (await api.readFile?.(path))?.content;
        outlines.set(id, text == null ? null : inspectMarkdown(text).headings);
      }
      const outline = outlines.get(id);
      if (!outline) reason = '无法读取文档';
      else if (!matchHeading(outline, fragment)) reason = '找不到目标标题';
    }
    if (reason) report.issues.push({ ...ref, raw: ref.kind === 'wiki' ? ref.raw : decoded(ref.raw), issue: reason });
  }
  return report;
}

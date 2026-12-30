// The editor, local knowledge graph and MCP server resolve the same note.
const slash = value => value.replaceAll('\\', '/');
const parent = path => slash(path).slice(0, slash(path).lastIndexOf('/') + 1);
export const wikiKey = value => slash(value).replace(/\.(?:md|markdown|mdx)$/i, '').trim().normalize('NFC').toLowerCase();

export function matchWikiNote(raw, currentPath, byName) {
  // Resolve the longest existing note name first, since both directory
  // and file names may contain literal '#' characters.
  const value = slash(raw.trim());
  let sep = value.length;
  let matches = [], qualified = false;
  do {
    const target = value.slice(0, sep);
    let name = wikiKey(target);
    const candidates = byName.get(name.slice(name.lastIndexOf('/') + 1));
    if (candidates) {
      qualified = name.includes('/');
      const relative = /^\.\.?\//.test(name);
      if (relative) {
        if (!currentPath) return { issue: '先保存文档才能解析相对路径' };
        const parts = parent(currentPath).split('/').slice(0, -1);
        for (const part of name.split('/')) {
          if (part === '..') {
            if (parts.length > 1) parts.pop();
          } else if (part && part !== '.') parts.push(part);
        }
        name = wikiKey(parts.join('/'));
      }
      const extension = target.match(/\.(?:md|mdx|markdown)$/i)?.[0].toLowerCase();
      matches = candidates.filter(n => {
        if (extension && !n.name.toLowerCase().endsWith(extension)) return false;
        if (!qualified || wikiKey(n.path) === name) return true;
        return !relative && (wikiKey(n.path).endsWith('/' + name) || wikiKey(n.relativePath || '') === name);
      });
      if (matches.length) break;
    }
    sep = value.lastIndexOf('#', sep - 1);
  } while (sep > 0);
  const fragment = sep < 0 ? '' : value.slice(sep + 1);
  const local = currentPath && !qualified ? matches.filter(n => parent(n.path) === parent(currentPath)) : [];
  const pool = local.length ? local : matches;
  if (!pool.length) return { issue: '工作区中找不到文档' };
  if (pool.length > 1) return { issue: '存在同名文档，请补充目录' };
  return { note: pool[0], fragment };
}

import type React from 'react';
import MarkdownIt from 'markdown-it';
import markdownItFootnote from 'markdown-it-footnote';
import markdownItSub from 'markdown-it-sub';
import markdownItSup from 'markdown-it-sup';
import markdownItMark from 'markdown-it-mark';
import { full as markdownItEmojiFull } from 'markdown-it-emoji';
import Prism from 'prismjs';
import DOMPurify from 'dompurify';
import { load as loadYaml, JSON_SCHEMA } from 'js-yaml';
// Prism's main entry already includes markup, CSS, clike and JavaScript.
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-docker';
import 'prismjs/components/prism-diff';
import 'prismjs/components/prism-nginx';
import 'prismjs/components/prism-toml';

import type {
  FrontMatterValue,
  HeadingItem,
  MermaidAPI,
  MermaidErrorInfo,
  TableCellGrid,
  TableSelection,
} from '../types/editor';

type KatexAPI = typeof import('katex').default;
let katexModule: KatexAPI | null = null;
let katexLoadPromise: Promise<KatexAPI | null> | null = null;

export const isKatexLoaded = () => katexModule !== null;

export const ensureKatexLoaded = async (): Promise<KatexAPI | null> => {
  if (katexModule) return katexModule;
  if (!katexLoadPromise) {
    katexLoadPromise = import('./katexRuntime')
      .then((mod) => {
        katexModule = mod.default;
        return katexModule;
      })
      .catch((error) => {
        katexLoadPromise = null;
        console.error('KaTeX 加载失败', error);
        return null;
      });
  }
  return katexLoadPromise;
};

const PRISM_LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  dockerfile: 'docker',
  rs: 'rust',
  golang: 'go',
  md: 'markdown',
};

const CANONICAL_CODE_LANG: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  markup: 'html',
  dockerfile: 'docker',
  rs: 'rust',
  golang: 'go',
  md: 'markdown',
  text: '',
  plaintext: '',
};

export const normalizeCodeLang = (rawLang: string): string => {
  const lower = String(rawLang || '').trim().toLowerCase();
  if (!lower) return '';
  return CANONICAL_CODE_LANG[lower] ?? lower;
};

export const highlightCodeToHtml = (str: string, rawLang: string): string => {
  const lower = String(rawLang || '').trim().toLowerCase();
  const prismLang = lower ? PRISM_LANG_ALIASES[lower] ?? lower : '';
  if (prismLang && Prism.languages[prismLang]) {
    try {
      return Prism.highlight(str, Prism.languages[prismLang], prismLang);
    } catch {
      // Fallback to escaped plain text
    }
  }
  return escapeHtml(str);
};

type RenderEnv = {
  lineOffset?: number;
  headings?: HeadingItem[];
  tasks?: MarkdownTask[];
  preview?: boolean;
  slugCounts?: Record<string, number>;
  needsKatex?: boolean;
};

const INLINE_TOC_PLACEHOLDER = '<!--MD_EDITOR_INLINE_TOC-->';

export const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export const slugifyHeading = (text: string) =>
  text
    .toLowerCase()
    .trim()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';

// Share exactly the same ID allocator across the DOM, navigation and validation.
// Reserve suffixes too: "A", "A", "A-1" must never produce duplicate DOM ids.
export function allocateHeadingId(text: string, counts: Record<string, number>) {
  const base = slugifyHeading(text);
  let next = counts[base] || 0;
  let id = base;
  while (counts[id]) id = base + '-' + next++;
  counts[base] = next || 1;
  counts[id] = 1;
  return id;
}

// Parsing the same YAML twice per keystroke is especially expensive in split
// view. Keep just the current header, and leave date-like strings unchanged.
let cachedHeader = '';
let cachedFields: Record<string, FrontMatterValue> | undefined;
export function yamlFields(raw: string) {
  if (raw === cachedHeader) return cachedFields;
  cachedHeader = raw;
  cachedFields = undefined;
  try {
    const data = loadYaml(raw, { schema: JSON_SCHEMA });
    if (data && typeof data === 'object' && !Array.isArray(data)) cachedFields = data as Record<string, FrontMatterValue>;
  } catch { /* Incomplete YAML stays visible as plain text. */ }
  return cachedFields;
}

const stringifyFrontMatterValue = (value: FrontMatterValue, seen = new WeakSet<object>()): string => {
  if (value && typeof value === 'object') {
    if (seen.has(value)) return '…';
    seen.add(value);
  }
  if (Array.isArray(value)) return value.map(child => stringifyFrontMatterValue(child, seen)).join(', ');
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .map(([key, nestedValue]) => `${key}: ${stringifyFrontMatterValue(nestedValue as FrontMatterValue, seen)}`)
      .join(', ');
  }
  return value == null ? '' : String(value);
};

export const extractFrontMatter = (source: string) => {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);

  if (!match) {
    return { bodyContent: source, frontMatterHtml: '', lineOffset: 0 };
  }

  const rawFrontMatter = match[1];
  const bodyContent = source.slice(match[0].length);
  const lineOffset = match[0].split('\n').length - 1;

  try {
    const parsed = yamlFields(rawFrontMatter);
    if (parsed) {
      const rows = Object.entries(parsed)
        .map(
          ([key, value]) =>
            `<div class="front-matter-row"><span class="front-matter-key">${escapeHtml(
              key
            )}</span><span class="front-matter-value">${escapeHtml(stringifyFrontMatterValue(value))}</span></div>`
        )
        .join('');

      return {
        bodyContent,
        frontMatterHtml: `<section class="front-matter" data-source-line="0"><h3>文档属性</h3>${rows}</section>`,
        lineOffset,
      };
    }
  } catch {
    // Keep raw front matter visible if YAML parsing fails.
  }

  return {
    bodyContent,
    frontMatterHtml: `<section class="front-matter" data-source-line="0"><h3>文档属性</h3><pre>${escapeHtml(rawFrontMatter)}</pre></section>`,
    lineOffset,
  };
};

const buildTocHtml = (headings: HeadingItem[]): string => {
  if (headings.length === 0) return '';
  const items = headings
    .map(
      (heading) =>
        `<li class="toc-level-${heading.level}"><a href="#${heading.id}">${escapeHtml(heading.text)}</a></li>`
    )
    .join('');
  return `<div class="toc"><h3>目录</h3><ul>${items}</ul></div>`;
};

export type MarkdownTask = { line: number; checked: boolean };

const taskPattern = /^((?:[ \t]*>[ \t]*)*[ \t]*(?:[-*+]|\d+[.)])[ \t]+)\[([ xX])\](?=[ \t])/;

// Walk the parsed list once, sharing the same source lines and checked state
// between rendering and the progress bar. Code samples aren't list tokens.
function taskListPlugin(parser: MarkdownIt) {
  parser.core.ruler.after('inline', 'task-list', ({ tokens, src, env, Token }) => {
    if (!/\[[ xX]\][ \t]/.test(src)) return;
    const lists: typeof tokens = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') lists.push(token);
      if (token.type === 'bullet_list_close' || token.type === 'ordered_list_close') lists.pop();
      if (token.type !== 'inline' || !token.map || !token.children || !lists.length ||
          tokens[i - 1]?.type !== 'paragraph_open' || tokens[i - 2]?.type !== 'list_item_open') continue;
      const match = /^\[([ xX])\][ \t]/.exec(token.content);
      const first = token.children[0];
      if (!match || first?.type !== 'text' || !first.content.startsWith(match[0].slice(0, 3))) continue;
      const checked = match[1] !== ' ';
      const parent = lists[lists.length - 1];
      if (parent.attrGet('class') !== 'contains-task-list') parent.attrSet('class', 'contains-task-list');
      tokens[i - 2].attrSet('class', 'task-list-item enabled');
      if (env?.tasks) env.tasks.push({ line: token.map[0] + (env.lineOffset || 0), checked });

      token.content = token.content.slice(3);
      first.content = first.content.slice(3);
      const start = new Token('html_inline', '', 0);
      start.content = '<label><input class="task-list-item-checkbox" type="checkbox"' + (checked ? ' checked=""' : '') + '>';
      const end = new Token('html_inline', '', 0);
      end.content = '</label>';
      token.children.unshift(start);
      token.children.push(end);
    }
  });
}

export function taskLines(source: string) {
  const tasks: MarkdownTask[] = [];
  if (/\[[ xX]\][ \t]/.test(source)) {
    const { bodyContent, lineOffset } = extractFrontMatter(source);
    md.parse(bodyContent, { lineOffset, tasks });
  }
  return tasks;
}

export const toggleTaskItemInContent = (source: string, taskIndex: number, checked: boolean, sourceLine?: number) => {
  const line = sourceLine ?? taskLines(source)[taskIndex]?.line;
  const lines = source.split('\n');
  if (line == null || !lines[line]) return source;
  lines[line] = lines[line].replace(taskPattern, (_, prefix) => prefix + (checked ? '[x]' : '[ ]'));
  return lines.join('\n');
};


const encodeFilePath = (path: string) => path.split('/').map((part, i) =>
  !i && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part).replace(/\(/g, '%28').replace(/\)/g, '%29')
).join('/');

export const buildImageMarkdownPath = (filePath: string, currentDocumentPath: string | null) => {
  const normalized = filePath.replaceAll('\\', '/');
  if (currentDocumentPath) {
    const doc = currentDocumentPath.replaceAll('\\', '/');
    const dir = doc.slice(0, doc.lastIndexOf('/') + 1);
    if (dir && normalized.startsWith(dir)) return encodeFilePath(normalized.slice(dir.length));
  }
  return 'file:///' + encodeFilePath(normalized).replace(/^\/+/, '');
};

// KaTeX plugin with lazy-loaded katex bundle & Pandoc-style inline boundaries
// so currency like "$100 to $200" is not misparsed as math
const katexPlugin = (mdInstance: MarkdownIt) => {
  const renderKatex = (tex: string, displayMode: boolean, env?: RenderEnv) => {
    if (!katexModule) {
      if (env) env.needsKatex = true;
      return `<code class="katex-pending">${escapeHtml(tex)}</code>`;
    }
    try {
      return katexModule.renderToString(tex, { displayMode, throwOnError: false });
    } catch {
      return `<span class="katex-error">${escapeHtml(tex)}</span>`;
    }
  };

  mdInstance.block.ruler.after('blockquote', 'katex_block', (state, start, end, silent) => {
    const pos = state.bMarks[start] + state.tShift[start];
    const max = state.eMarks[start];

    if (pos + 2 > max || state.src.slice(pos, pos + 2) !== '$$') return false;

    let nextLine = start;
    let close = -1;
    for (; nextLine < end; nextLine++) {
      const from = nextLine === start ? pos + 2 : state.bMarks[nextLine] + state.tShift[nextLine];
      const to = state.eMarks[nextLine];
      if (from < to && state.tShift[nextLine] < state.blkIndent) break;
      const line = state.src.slice(from, to).trimEnd();
      if (line.endsWith('$$') && !line.endsWith('\\$$')) {
        close = from + line.length - 2;
        break;
      }
    }
    if (close < 0 || silent) return close >= 0;

    const content = state.src.slice(pos + 2, close).trim();
    state.line = nextLine + 1;

    const token = state.push('katex_block', 'div', 0);
    token.content = content;
    token.map = [start, state.line];
    token.markup = '$$';
    return true;
  });

  mdInstance.renderer.rules.katex_block = (tokens, idx, _options, env: RenderEnv) => {
    const offset = typeof env?.lineOffset === 'number' ? env.lineOffset : 0;
    const lineAttr = tokens[idx].map ? ` data-source-line="${tokens[idx].map[0] + offset}" data-source-end="${tokens[idx].map[1] + offset}"` : '';
    const texAttr = ` data-tex="${escapeHtml(tokens[idx].content)}"`;
    return `<div class="katex-block"${lineAttr}${texAttr} contenteditable="false">${renderKatex(tokens[idx].content, true, env)}</div>`;
  };

  mdInstance.inline.ruler.after('escape', 'katex_inline', (state, silent) => {
    const pos = state.pos;
    const max = state.posMax;

    if (state.src[pos] !== '$' || pos + 2 >= max) return false;
    // Ignore $$ and escaped \$ and "$ " (currency/space after opening $)
    if (state.src[pos + 1] === '$' || /\s/.test(state.src[pos + 1])) return false;

    let found = false;
    let end = pos + 1;
    while (end < max) {
      const ch = state.src[end];
      if (ch === '\n') break;
      if (ch === '$' && state.src[end - 1] !== '\\') {
        // Closing $ must not be preceded by whitespace or followed immediately by a digit ($100 ... $200)
        const prevChar = state.src[end - 1];
        const nextChar = end + 1 < max ? state.src[end + 1] : '';
        if (!/\s/.test(prevChar) && !/\d/.test(nextChar)) {
          found = true;
          break;
        }
      }
      end++;
    }

    if (!found || end <= pos + 1) return false;

    const formula = state.src.slice(pos + 1, end);
    // Avoid misparsing currency amounts like "$100 涨到 $200，" while preserving math like "$1 + 2 = 3$" or "$2x$"
    if (/^\d[\d.,]*(?:\s+[^+\-*/=<>^_\\|()[\]]|[\u4e00-\u9fa5，。！？、；：])/.test(formula)) {
      return false;
    }

    if (!silent) {
      const token = state.push('katex_inline', 'span', 0);
      token.content = formula;
      token.markup = '$';
    }

    state.pos = end + 1;
    return true;
  });

  mdInstance.renderer.rules.katex_inline = (tokens, idx, _options, env: RenderEnv) =>
    `<span class="katex-inline" data-tex="${escapeHtml(tokens[idx].content)}" contenteditable="false">${renderKatex(tokens[idx].content, false, env)}</span>`;
};

// Token-based heading IDs, TOC collection, [toc] marker, and data-source-line attributes
// (never corrupts `# comments` inside fenced code blocks!)
const structureAndSourceLinePlugin = (mdInstance: MarkdownIt) => {
  // Block rule for standalone [toc] line (outside fenced code blocks)
  mdInstance.block.ruler.before('paragraph', 'inline_toc', (state, startLine, _endLine, silent) => {
    const pos = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];
    const lineText = state.src.slice(pos, max).trim();
    if (!/^\[toc\]$/i.test(lineText)) return false;
    if (silent) return true;
    const token = state.push('inline_toc', '', 0);
    token.map = [startLine, startLine + 1];
    state.line = startLine + 1;
    return true;
  });

  mdInstance.renderer.rules.inline_toc = () => INLINE_TOC_PLACEHOLDER;

  const blockRuleNames = [
    'heading_open',
    'paragraph_open',
    'blockquote_open',
    'bullet_list_open',
    'ordered_list_open',
    'list_item_open',
    'table_open',
    'code_block',
    'tr_open',
    'hr',
  ];

  blockRuleNames.forEach((ruleName) => {
    const original = mdInstance.renderer.rules[ruleName];
    mdInstance.renderer.rules[ruleName] = (tokens, idx, options, env: RenderEnv, self) => {
      const token = tokens[idx];
      if (token.map) {
        const offset = typeof env?.lineOffset === 'number' ? env.lineOffset : 0;
        token.attrSet('data-source-line', String(token.map[0] + offset));
        if (token.level === 0) token.attrSet('data-source-end', String(token.map[1] + offset));
      }

      if (ruleName === 'heading_open') {
        const inlineToken = tokens[idx + 1];
        const rawText = inlineToken && inlineToken.type === 'inline' ? inlineToken.content.trim() : '';
        const uniqueId = allocateHeadingId(rawText, env.slugCounts ||= Object.create(null));
        token.attrSet('id', uniqueId);
        const level = Number(token.tag.slice(1)) || 1;
        const offset = typeof env?.lineOffset === 'number' ? env.lineOffset : 0;
        const line = token.map ? token.map[0] + offset : 0;
        if (env.headings) {
          env.headings.push({ level, text: rawText, id: uniqueId, line });
        }
      }

      return original ? original(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options);
    };
  });

  const originalFence = mdInstance.renderer.rules.fence;
  mdInstance.renderer.rules.fence = (tokens, idx, options, env: RenderEnv, self) => {
    const token = tokens[idx];
    const infoLang = (token.info || '').trim().split(/\s+/)[0]?.toLowerCase() || '';
    const offset = typeof env?.lineOffset === 'number' ? env.lineOffset : 0;
    const lineAttr = token.map ? ` data-source-line="${token.map[0] + offset}" data-source-end="${token.map[1] + offset}"` : '';

    // Emit Mermaid directly as a top-level `<div class="mermaid">` (not wrapped in `<pre><code>`)
    if (infoLang === 'mermaid') {
      const escaped = escapeHtml(token.content);
      return `<div class="mermaid"${lineAttr} data-source="${escaped}">${escaped}</div>\n`;
    }

    // The live preview can retain untouched, already highlighted cards.
    // Snippets, slide mode and exports still get complete standalone markup.
    if (env.preview) {
      const language = escapeHtml(normalizeCodeLang(infoLang) || 'text');
      return '<pre' + lineAttr + ' data-code-lang="' + language + '" class="language-' + language +
        '"><code>' + escapeHtml(token.content) + '</code></pre>\n';
    }

    const html = originalFence ? originalFence(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options);
    if (!token.map) return html;
    return html.replace(/^<([a-zA-Z0-9-]+)/, '<$1' + lineAttr);
  };
};

const CALLOUT_META: Record<string, { label: string; icon: string }> = {
  note: { label: '说明', icon: 'ℹ️' },
  tip: { label: '提示', icon: '💡' },
  important: { label: '重要', icon: '📌' },
  warning: { label: '注意', icon: '⚠️' },
  caution: { label: '警示', icon: '🚨' },
};

// GitHub / Obsidian-style Callouts: `> [!NOTE] Optional Title`
const calloutPlugin = (mdInstance: MarkdownIt) => {
  mdInstance.core.ruler.after('inline', 'github_callouts', (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i += 1) {
      if (tokens[i].type !== 'blockquote_open') continue;
      // Look for the first paragraph inside this blockquote
      const pOpen = tokens[i + 1];
      const inlineToken = tokens[i + 2];
      if (!pOpen || pOpen.type !== 'paragraph_open' || !inlineToken || inlineToken.type !== 'inline') continue;
      const firstLineMatch = inlineToken.content.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\n]*))?(?:\n|$)/i);
      if (!firstLineMatch) continue;

      const kind = firstLineMatch[1].toLowerCase();
      const customTitle = (firstLineMatch[2] || '').trim();
      const meta = CALLOUT_META[kind] ?? CALLOUT_META.note;
      const titleText = customTitle || meta.label;

      tokens[i].attrJoin('class', `callout callout-${kind}`);
      tokens[i].attrSet('data-callout-type', kind.toUpperCase());
      tokens[i].attrSet('data-callout-title', customTitle);

      // Strip `[!KIND] title\n` from the inline token & its children
      const remaining = inlineToken.content.slice(firstLineMatch[0].length);
      inlineToken.content = remaining;
      if (inlineToken.children && inlineToken.children.length > 0) {
        let toStrip = firstLineMatch[0].length;
        const nextChildren = [];
        for (const child of inlineToken.children) {
          if (toStrip <= 0) {
            nextChildren.push(child);
            continue;
          }
          if (child.type === 'softbreak' || child.type === 'hardbreak') {
            toStrip -= 1;
            continue;
          }
          if (child.content.length <= toStrip) {
            toStrip -= child.content.length;
            continue;
          }
          child.content = child.content.slice(toStrip);
          toStrip = 0;
          nextChildren.push(child);
        }
        inlineToken.children = nextChildren;
      }

      const headerToken = new state.Token('callout_header', '', 0);
      headerToken.meta = { kind, icon: meta.icon, title: titleText };
      tokens.splice(i + 1, 0, headerToken);
      i += 1;
    }
  });

  mdInstance.renderer.rules.callout_header = (tokens, idx) => {
    const { icon, title } = tokens[idx].meta as { icon: string; title: string };
    return `<div class="callout-title"><span class="callout-icon">${icon}</span><span>${escapeHtml(title)}</span></div>`;
  };
};

// Obsidian-style Wiki-Links: [[Document Name]] or [[Document Name|Display Label]]
const wikiLinkPlugin = (mdInstance: MarkdownIt) => {
  mdInstance.inline.ruler.before('link', 'wiki_link', (state, silent) => {
    const start = state.pos;
    if (state.src.slice(start, start + 2) !== '[[') return false;
    const closeIdx = state.src.indexOf(']]', start + 2);
    if (closeIdx < 0) return false;

    const rawInner = state.src.slice(start + 2, closeIdx).trim();
    if (!rawInner || rawInner.includes('\n') || rawInner.includes('[')) return false;

    if (!silent) {
      const [rawTarget, rawAlias] = rawInner.split('|');
      const target = (rawTarget || '').trim();
      const label = (rawAlias || target).trim();
      const token = state.push('wiki_link', 'a', 0);
      token.meta = { target, label };
    }

    state.pos = closeIdx + 2;
    return true;
  });

  mdInstance.renderer.rules.wiki_link = (tokens, idx) => {
    const { target, label } = tokens[idx].meta as { target: string; label: string };
    return `<a href="#" class="wiki-link" data-wiki-target="${escapeHtml(target)}">${escapeHtml(label)}</a>`;
  };
};

export const md: MarkdownIt = new MarkdownIt({
  html: true,
  breaks: true,
  linkify: true,
  typographer: true,
  highlight(str: string, lang: string): string {
    if (lang === 'mermaid') {
      return `<div class="mermaid">${md.utils.escapeHtml(str)}</div>`;
    }

    const canonical = normalizeCodeLang(lang);
    const classLang = escapeHtml(canonical || 'text');
    return `<pre class="language-${classLang}"><code>${highlightCodeToHtml(str, canonical)}</code></pre>`;
  },
})
  .use(katexPlugin)
  .use(calloutPlugin)
  .use(wikiLinkPlugin)
  .use(structureAndSourceLinePlugin)
  .use(markdownItFootnote)
  .use(taskListPlugin)
  .use(markdownItSub)
  .use(markdownItSup)
  .use(markdownItMark)
  .use(markdownItEmojiFull);

const validateLink = md.validateLink;
md.validateLink = (url) => /^file:\/\/\/[^?#]+\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(url) || validateLink(url);
const originalFootnoteRef = md.renderer.rules.footnote_ref!;
md.renderer.rules.footnote_ref = (tokens, index, options, env, renderer) => {
  const html = originalFootnoteRef(tokens, index, options, env, renderer);
  const label = tokens[index].meta?.label;
  return label ? html.replace('<sup ', '<sup data-label="' + escapeHtml(label) + '" ') : html;
};

// Resolve relative local image paths in preview against the document directory (keeping data-raw-src lossless)
const resolveRelativeImagesForPreview = (html: string, currentFilePath: string | null) => {
  return html.replace(/<img([^>]*?)\ssrc="([^"]+)"/gi, (full, attrs, src) => {
    const hasRawAttr = /\bdata-raw-src=/i.test(attrs);
    const rawAttr = hasRawAttr ? '' : ` data-raw-src="${src}"`;
    if (!currentFilePath || /^(?:https?:|file:|data:|blob:|\/)/i.test(src)) {
      return hasRawAttr ? full : `<img${attrs}${rawAttr} src="${src}"`;
    }
    try {
      const uri = new URL(src.replaceAll('&amp;', '&'), buildImageMarkdownPath(currentFilePath, null));
      return '<img' + attrs + rawAttr + ' src="' + escapeHtml(uri.href) + '"';
    } catch {
      return full;
    }
  });
};

const sanitizeRenderedHtml = (rawHtml: string): string => {
  if (typeof window === 'undefined') return rawHtml;
  return DOMPurify.sanitize(rawHtml, {
    ADD_TAGS: [
      'input',
      'section',
      'math',
      'semantics',
      'mrow',
      'mi',
      'mo',
      'mn',
      'msup',
      'msub',
      'msubsup',
      'mfrac',
      'msqrt',
      'mroot',
      'mtable',
      'mtr',
      'mtd',
      'mtext',
      'mspace',
      'mover',
      'munder',
      'munderover',
      'annotation',
    ],
    ADD_ATTR: [
      'type',
      'checked',
      'disabled',
      'data-source-line',
      'data-source-end',
      'data-code-lang',
      'data-source',
      'data-export-mermaid',
      'data-wiki-target',
      'data-raw-src',
      'data-tex',
      'data-callout-type',
      'data-callout-title',
      'data-inline-toc',
      'contenteditable',
      'aria-hidden',
      'xmlns',
      'encoding',
      'mathvariant',
      'stretchy',
      'fence',
      'separator',
      'lspace',
      'rspace',
      'accent',
      'style',
      'target',
    ],
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|file|blob|data:image\/)|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  });
};

const prepareMarkdownDocument = (content: string, currentFilePath: string | null, preview = false) => {
  const { bodyContent, frontMatterHtml, lineOffset } = extractFrontMatter(content);

  const env: RenderEnv = {
    lineOffset,
    preview,
    headings: [],
    tasks: [],
    slugCounts: Object.create(null),
  };

  const renderedBody = md.render(bodyContent, env);
  const headings = env.headings ?? [];
  const toc = renderedBody.includes(INLINE_TOC_PLACEHOLDER) ? buildTocHtml(headings) : '';
  const inlineTocHtml = (toc || '<div class="toc toc-empty"><h3>目录</h3><p>暂无标题</p></div>').replace(
    /^<div class="toc/,
    '<div data-inline-toc="true" contenteditable="false" class="toc'
  );
  const withToc = renderedBody.replaceAll(INLINE_TOC_PLACEHOLDER, inlineTocHtml);

  const rawHtml = `${frontMatterHtml}${withToc}`;
  const resolvedHtml = resolveRelativeImagesForPreview(rawHtml, currentFilePath);
  return { toc, headings, tasks: env.tasks ?? [], resolvedHtml, needsKatex: Boolean(env.needsKatex) };
};

export function renderMarkdownDocument(content: string, path: string | null) {
  const { resolvedHtml, ...meta } = prepareMarkdownDocument(content, path);
  return { ...meta, renderedHtml: sanitizeRenderedHtml(resolvedHtml) };
}

// The Chromium sanitizer can insert generated Markdown directly into the DOM.
// Keep hand-authored HTML, math, exports and older browsers on the full DOMPurify path.
const markdownSanitizer = {
  dataAttributes: true,
  elements: ['p', 'div', 'span', 'section', 'a', 'hr', 'br', 'strong', 'em', 's', 'del', 'mark',
    'sub', 'sup', 'pre', 'code', 'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody',
    'th', 'td', 'tr', 'label', 'input', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
  attributes: ['id', 'class', 'href', 'src', 'alt', 'title', 'style', 'start', 'type',
    'checked', 'disabled', 'for', 'contenteditable', 'aria-hidden'],
};
type NativeTarget = HTMLElement & {
  setHTML?: (html: string, options: { sanitizer: typeof markdownSanitizer }) => void;
};
export type PreviewRenderer = string | ((element: HTMLElement) => void);

export function renderPreviewDocument(content: string, path: string | null) {
  const { resolvedHtml, ...meta } = prepareMarkdownDocument(content, path, true);
  let renderedHtml: PreviewRenderer;
  if (typeof Element !== 'undefined' && 'setHTML' in Element.prototype &&
      !content.includes('<') && !resolvedHtml.includes('data-tex=')) {
    renderedHtml = (target: NativeTarget) => {
      try {
        target.setHTML!(resolvedHtml, { sanitizer: markdownSanitizer });
      } catch {
        target.innerHTML = sanitizeRenderedHtml(resolvedHtml);
      }
    };
  } else {
    renderedHtml = sanitizeRenderedHtml(resolvedHtml);
  }
  return { ...meta, renderedHtml };
}

export const createTableGrid = (rows: number, columns: number): TableCellGrid =>
  Array.from({ length: rows }, (_, rowIndex) =>
    Array.from({ length: columns }, (_, columnIndex) =>
      rowIndex === 0 ? `表头 ${columnIndex + 1}` : `内容 ${rowIndex}-${columnIndex + 1}`
    )
  );

const escapeTableCell = (value: string) => value.replaceAll('|', '\\|').replaceAll('\n', '<br />');

// A pipe after an odd number of backslashes is cell content.
export const splitTableRow = (line: string): string[] => {
  let row = line.trim().replace(/^\|/, '');
  if (row.endsWith('|') && (row.slice(0, -1).match(/\\+$/)?.[0].length ?? 0) % 2 === 0) {
    row = row.slice(0, -1);
  }
  const cells: string[] = [];
  let start = 0;
  let escapes = 0;
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '|' && escapes % 2 === 0) {
      cells.push(row.slice(start, i).trim());
      start = i + 1;
    }
    escapes = row[i] === '\\' ? escapes + 1 : 0;
  }
  cells.push(row.slice(start).trim());
  return cells;
};

export const tableToMarkdown = (grid: TableCellGrid, original?: string) => {
  if (grid.length === 0 || grid[0].length === 0) return '';

  const header = `| ${grid[0].map(escapeTableCell).join(' | ')} |`;
  const align = original ? splitTableRow(original.split('\n')[1] || '') : [];
  const separator = '| ' + grid[0].map((_, i) => /^:?-+:?$/.test(align[i]) ? align[i] : '---').join(' | ') + ' |';
  const body = grid
    .slice(1)
    .map((row) => `| ${row.map(escapeTableCell).join(' | ')} |`)
    .join('\n');

  return `${header}\n${separator}${body ? `\n${body}` : ''}\n`;
};

const getVisualDisplayWidth = (text: string): number => {
  let width = 0;
  for (const ch of text) {
    width += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch)
      ? 2
      : 1;
  }
  return width;
};

const padVisualRight = (text: string, targetWidth: number) =>
  `${text}${' '.repeat(Math.max(0, targetWidth - getVisualDisplayWidth(text)))}`;

export const formatAlignedMarkdownTable = (block: string): string | null => {
  const lines = block
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;

  const parseCells = splitTableRow;

  const sepCells = parseCells(lines[1]);
  if (!sepCells.every((cell) => /^:?-+:?$/.test(cell))) return null;

  const rows = [parseCells(lines[0]), ...lines.slice(2).map(parseCells)];
  const colCount = Math.max(sepCells.length, ...rows.map((r) => r.length));
  const normalizedRows = rows.map((row) =>
    Array.from({ length: colCount }, (_, idx) => row[idx] ?? '')
  );

  const widths = Array.from({ length: colCount }, (_, col) =>
    Math.max(3, ...normalizedRows.map((row) => getVisualDisplayWidth(row[col])))
  );

  const formatRow = (row: string[]) =>
    `| ${row.map((cell, col) => padVisualRight(cell, widths[col])).join(' | ')} |`;

  const alignedSep = `| ${Array.from({ length: colCount }, (_, col) => {
    const raw = sepCells[col] || '---';
    const left = raw.startsWith(':');
    const right = raw.endsWith(':');
    const dashCount = Math.max(3, widths[col] - (left ? 1 : 0) - (right ? 1 : 0));
    return `${left ? ':' : ''}${'-'.repeat(dashCount)}${right ? ':' : ''}`;
  }).join(' | ')} |`;

  return [formatRow(normalizedRows[0]), alignedSep, ...normalizedRows.slice(1).map(formatRow)].join('\n');
};

export const stripMarkdownExt = (name: string) => name.replace(/\.(?:md|markdown|mdx)$/i, '').trim();

export const parseMarkdownTable = (block: string): TableCellGrid | null => {
  const lines = block
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) return null;
  if (!lines[0].includes('|') || !splitTableRow(lines[1]).every(cell => /^:?-+:?$/.test(cell))) return null;

  const parseRow = (line: string) => splitTableRow(line)
    .map((cell) => cell.replace(/<br\s*\/?>/gi, '\n').replaceAll('\\|', '|'));

  const header = parseRow(lines[0]);
  const body = lines.slice(2).map(parseRow);
  const width = header.length;
  if (splitTableRow(lines[1]).length !== width || body.some((row) => row.length > width)) return null;
  if (width === 0) return null;

  return [header, ...body.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ''))];
};

export type DocumentBlock = TableSelection & {
  kind: 'table' | 'mermaid'; line: number; original: string; diagram?: string;
  ordinal: number; occurrences: number;
};

// Use the same block parser as the preview. A regex over pipe-delimited lines
// can target an example inside a code fence instead of the table on screen.
export function documentBlocks(source: string): DocumentBlock[] {
  const { bodyContent, lineOffset } = extractFrontMatter(source);
  const offsets = [0];
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) offsets.push(i + 1);
  const blocks: DocumentBlock[] = [];
  const occurrences = new Map<string, number>();
  for (const token of md.parse(bodyContent, { lineOffset })) {
    if (!token.map || token.level !== 0) continue;
    const table = token.type === 'table_open';
    if (!table && !(token.type === 'fence' && /^mermaid(\s|$)/i.test(token.info.trim()))) continue;
    const line = token.map[0] + lineOffset;
    const start = offsets[line];
    const end = (offsets[token.map[1] + lineOffset] ?? (source.length + 1)) - 1;
    const original = source.slice(start, end);
    const ordinal = occurrences.get(original) ?? 0;
    occurrences.set(original, ordinal + 1);
    blocks.push({ kind: table ? 'table' : 'mermaid', line, start, end, original,
      ordinal, occurrences: 1, diagram: table ? undefined : token.content });
  }
  for (const block of blocks) block.occurrences = occurrences.get(block.original)!;
  return blocks;
}

export const findTableAroundCursor = (value: string, cursorPosition: number) =>
  documentBlocks(value).find(b => b.kind === 'table' && b.start <= cursorPosition && b.end >= cursorPosition);

export function resolveEditedBlock(source: string, original: DocumentBlock) {
  const matches = documentBlocks(source).filter(b => b.kind === original.kind && b.original === original.original);
  // If an identical neighbour was edited or removed, a unique match may now
  // be the wrong block. Avoid applying a pending edit to a different copy.
  return matches.length === original.occurrences ? matches[original.ordinal] : undefined;
}

export function formatDiagramBlock(source: string, original?: string) {
  const first = original?.split('\n', 1)[0].match(/^( {0,3})(\x60{3,}|~{3,})(.*)$/);
  const indent = first?.[1] || '';
  let fence = first?.[2] || '\x60\x60\x60';
  const body = source.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (const line of body.split('\n')) {
    const run = line.trim();
    if (run.startsWith(fence) && run === fence[0].repeat(run.length)) fence = run + fence[0];
  }
  return indent + fence + (first?.[3] || 'mermaid') + '\n' +
    body.split('\n').map(line => indent + line).join('\n') + '\n' + indent + fence;
}

export const ensureMermaidLoaded = async (
  mermaidRef: React.MutableRefObject<MermaidAPI | null>,
  mermaidInitRef: React.MutableRefObject<boolean>
) => {
  if (!mermaidRef.current) {
    const module = await import('mermaid');
    mermaidRef.current = module.default;
  }

  if (!mermaidInitRef.current && mermaidRef.current) {
    mermaidRef.current.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'neutral',
    });
    mermaidInitRef.current = true;
  }

  return mermaidRef.current;
};

export const normalizeMermaidError = (error: unknown, source: string): MermaidErrorInfo => {
  const lines = source.split('\n');
  let lineNumber: number | null = null;
  let rawMessage = '流程图语法无效，请检查 Mermaid 内容。';

  if (error instanceof Error) {
    rawMessage = error.message || rawMessage;
  } else if (typeof error === 'string') {
    rawMessage = error;
  } else if (error && typeof error === 'object') {
    const errorWithHash = error as {
      message?: string;
      str?: string;
      hash?: { loc?: { first_line?: number } };
    };
    rawMessage = errorWithHash.message || errorWithHash.str || rawMessage;
    if (typeof errorWithHash.hash?.loc?.first_line === 'number') {
      lineNumber = errorWithHash.hash.loc.first_line;
    }
  }

  if (lineNumber == null) {
    const matchedLine = rawMessage.match(/line\s+(\d+)/i) || rawMessage.match(/第\s*(\d+)\s*行/);
    if (matchedLine) lineNumber = Number(matchedLine[1]);
  }

  const cleanedMessage = rawMessage
    .replace(/Syntax error in text/gi, '流程图语法错误')
    .replace(/mermaid version \d+(?:\.\d+)+/gi, '')
    .trim();

  const safeLineNumber = lineNumber && lineNumber > 0 && lineNumber <= lines.length ? lineNumber : null;

  return {
    message: cleanedMessage || '流程图语法错误，请检查 Mermaid 写法。',
    lineNumber: safeLineNumber,
    lineText: safeLineNumber ? lines[safeLineNumber - 1] ?? '' : '',
  };
};

export const buildMermaidErrorHtml = (error: unknown, source: string) => {
  const errorInfo = normalizeMermaidError(error, source);
  const lineMeta = errorInfo.lineNumber
    ? `<div class="mermaid-error-line">出错位置：第 ${errorInfo.lineNumber} 行</div>`
    : '<div class="mermaid-error-line">出错位置：无法自动定位，请检查当前图表语法。</div>';
  const lineCode = errorInfo.lineText
    ? `<pre class="mermaid-error-code">${escapeHtml(errorInfo.lineText)}</pre>`
    : '';

  return `
    <section class="mermaid-error-panel">
      <h4>流程图语法错误</h4>
      <p>${escapeHtml(errorInfo.message)}</p>
      ${lineMeta}
      ${lineCode}
    </section>
  `;
};

export const isMermaidRenderCompatibilityError = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    message.includes('getBBox') ||
    message.includes('getBoundingClientRect') ||
    message.includes('createSVGMatrix') ||
    message.includes('createSVGPoint')
  );
};

export const buildMermaidFallbackSvg = (source: string) => {
  const lines = source.split('\n').filter(Boolean).slice(0, 6);
  const escapedLines = lines.map((line) => escapeHtml(line).slice(0, 90));
  const lineElements = escapedLines
    .map(
      (line, index) =>
        `<text x="16" y="${82 + index * 18}" font-size="12" fill="#6b7280" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace">${line}</text>`
    )
    .join('');

  return `<svg viewBox="0 0 760 220" width="100%" role="img" aria-label="Mermaid 图表预览（兼容模式）" xmlns="http://www.w3.org/2000/svg">
    <rect x="1" y="1" width="758" height="218" rx="10" fill="#f8fafc" stroke="#d1d5db" />
    <text x="16" y="34" font-size="15" fill="#111827" font-weight="600" font-family="system-ui, -apple-system, Segoe UI, sans-serif">Mermaid 预览（兼容模式）</text>
    <text x="16" y="56" font-size="12" fill="#6b7280" font-family="system-ui, -apple-system, Segoe UI, sans-serif">当前环境不支持完整布局计算，已回退为静态 SVG。</text>
    ${lineElements}
  </svg>`;
};

import { escapeLinkLabel, linkDestination, readableAddress } from './linkEditing';
import { splitTableRow } from './markdown';
import { parseDocumentFrontMatter } from './frontMatter';

/**
 * Lossless Preview DOM -> Markdown serializer for direct WYSIWYG editing in PreviewPane.
 * Preserves YAML Front Matter, Mermaid blocks, KaTeX math, Callouts, Wiki-Links,
 * task lists, tables, fenced code languages, and relative image paths (data-raw-src).
 */

const SKIP_CLASSES = [
  'front-matter',
  'footnotes-sep',
  'footnotes',
  'code-block-actions',
  'code-copy-btn',
  'preview-code-header',
  'code-lang-select',
  'code-card-btn',
  'code-line-gutter',
  'code-collapse-footer',
  'callout-type-select',
  'callout-delete-btn',
  'mermaid-block-toolbar',
];

const hasAnyClass = (el: Element, classes: string[]) => classes.some((cls) => el.classList.contains(cls));

// Preserve exact inline syntax in untouched cells, including spreadsheet
// literals, reference links, escaped pipes, quotes and explicit line breaks.
const originalCells = new WeakMap<Element, { html: string; markdown: string }>();

export function rememberTableSource(table: Element, source: string) {
  const lines = source.trim().split('\n');
  const rows = table.querySelectorAll('tr');
  if (lines.length !== rows.length + 1) return;
  rows.forEach((row, i) => {
    const cells = splitTableRow(lines[i ? i + 1 : 0]);
    Array.from(row.children).forEach((cell, column) => {
      if (cells[column] != null) originalCells.set(cell, { html: cell.innerHTML, markdown: cells[column] });
    });
  });
}

const serializeCell = (cell: Element) => {
  const original = originalCells.get(cell);
  if (original && cell.innerHTML === original.html) return original.markdown;
  return serializeChildren(cell, 0).trim()
    .replace(/\r?\n+/g, '<br />')
    .replace(/\|/g, '\\|');
};

const extractCodeLang = (preEl: Element): string => {
  const select = preEl.querySelector<HTMLSelectElement>('select.code-lang-select');
  if (select) {
    const val = select.value.trim().toLowerCase();
    return val === 'text' || val === 'plaintext' ? '' : val;
  }
  const cls = `${preEl.getAttribute('class') || ''} ${preEl.querySelector('code')?.getAttribute('class') || ''}`;
  const match = cls.match(/(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i);
  if (!match) return '';
  const lang = match[1].toLowerCase();
  if (lang === 'markup') return 'html';
  return lang === 'text' || lang === 'plaintext' ? '' : lang;
};

const serializeChildren = (node: Node, listDepth = 0): string => {
  let out = '';
  node.childNodes.forEach((child) => {
    out += serializeNode(child, listDepth);
  });
  return out;
};

const serializeTable = (tableEl: Element): string => {
  const rows: string[][] = [];
  const colAligns: string[] = [];
  const trNodes = Array.from(tableEl.querySelectorAll('tr'));
  for (const tr of trNodes) {
    const cellEls = Array.from(tr.children).filter((c) => c.tagName === 'TH' || c.tagName === 'TD') as HTMLElement[];
    if (rows.length === 0 && cellEls.length > 0) {
      cellEls.forEach((cell) => {
        const align = (cell.getAttribute('data-align') || cell.style?.textAlign || '').toLowerCase();
        if (align === 'center') colAligns.push(':---:');
        else if (align === 'right') colAligns.push('---:');
        else if (align === 'left') colAligns.push(':---');
        else colAligns.push('---');
      });
    }
    const cells = cellEls.map(serializeCell);
    if (cells.length > 0) rows.push(cells);
  }
  if (rows.length === 0) return '';
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const padded = rows.map((r) => [...r, ...Array(Math.max(0, colCount - r.length)).fill('')]);
  const header = `| ${padded[0].join(' | ')} |`;
  const divider = `| ${Array.from({ length: colCount }, (_, i) => colAligns[i] || '---').join(' | ')} |`;
  const body = padded.slice(1).map((r) => `| ${r.join(' | ')} |`);
  return `\n\n${[header, divider, ...body].join('\n')}\n\n`;
};

const serializeList = (listEl: Element, ordered: boolean, depth: number): string => {
  const items = Array.from(listEl.children).filter((c) => c.tagName === 'LI');
  if (items.length === 0) return '';

  const lines: string[] = [];
  items.forEach((li, idx) => {
    const checkbox = Array.from(li.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find((input) => input.closest('li') === li);
    const number = (Number(listEl.getAttribute('start') ?? 1) || 0) + idx;
    // Indentation follows the list marker width. Two spaces aren't enough
    // for ordered lists, especially those beginning at 10 or higher.
    const indent = ' '.repeat(ordered && !checkbox ? String(number).length + 2 : 2);
    const prefix = checkbox
      ? `- [${checkbox.checked ? 'x' : ' '}] `
      : ordered
        ? `${number}. `
        : '- ';

    let itemText = '';
    const parts: string[] = [];

    const walkItem = (container: Node) => {
      container.childNodes.forEach((child) => {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const el = child as Element;
          const tag = el.tagName.toUpperCase();
          if (tag === 'INPUT' && el.getAttribute('type') === 'checkbox') return;
          if (tag === 'LABEL' && checkbox && el.contains(checkbox)) {
            walkItem(el);
            return;
          }
          if (tag === 'UL' || tag === 'OL') {
            const nested = serializeList(el, tag === 'OL', depth + 1).trimEnd();
            if (nested) {
              parts.push(itemText.trim(), nested.trim());
              itemText = '';
            }
            return;
          }
        }
        itemText += serializeNode(child, depth + 1);
      });
    };

    walkItem(li);
    parts.push(itemText.trim());
    const body = parts.filter(Boolean).join('\n').replace(/\n{2,}/g, '\n\n');
    lines.push(prefix + body.replace(/\n(?=.)/g, '\n' + indent));
  });

  return depth === 0 ? `\n\n${lines.join('\n')}\n\n` : `\n${lines.join('\n')}`;
};

const markedText = (text: string, marker: string) => {
  const word = text.trim();
  if (!word) return text;
  const start = text.indexOf(word);
  return text.slice(0, start) + marker + word + marker + text.slice(start + word.length);
};

const serializeNode = (node: Node, listDepth: number): string => {
  if (node.nodeType === Node.TEXT_NODE) {
    let value = (node.nodeValue || '').replace(/\u00A0/g, ' ');
    // markdown-it emits a newline after <br>. Do not create another paragraph.
    if (node.previousSibling?.nodeName === 'BR') value = value.replace(/^\n/, '');
    if (node.parentElement?.closest('th, td')) {
      return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/([\\*_~\x60\[\]$])/g, '\\$1').replace(/\t/g, '&#9;');
    }
    return value.replace(/&(?=#?\w+;)/g, '&amp;').replace(/<(?=[a-z!?/])/gi, '&lt;');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const el = node as Element;
  if (hasAnyClass(el, SKIP_CLASSES)) return '';

  if (el.classList.contains('footnote-ref') && el.getAttribute('data-label')) {
    return '[^' + el.getAttribute('data-label') + ']';
  }

  // Lossless atomic blocks
  if (el.getAttribute('data-inline-toc') === 'true') {
    return '\n\n[toc]\n\n';
  }

  if (el.classList.contains('mermaid-block')) {
    const mermaidEl = el.querySelector('.mermaid');
    const source = mermaidEl?.getAttribute('data-source') || mermaidEl?.textContent || '';
    return source ? `\n\n\`\`\`mermaid\n${source.replace(/\n$/, '')}\n\`\`\`\n\n` : '';
  }

  if (el.classList.contains('mermaid')) {
    const source = el.getAttribute('data-source') || el.textContent || '';
    return source ? `\n\n\`\`\`mermaid\n${source.replace(/\n$/, '')}\n\`\`\`\n\n` : '';
  }

  if (el.classList.contains('katex-block')) {
    const tex = el.getAttribute('data-tex') || '';
    return tex ? `\n\n$$\n${tex}\n$$\n\n` : '';
  }

  if (el.classList.contains('katex-inline')) {
    const tex = el.getAttribute('data-tex') || '';
    return tex ? `$${tex}$` : '';
  }

  const tag = el.tagName.toUpperCase();

  switch (tag) {
    case 'H1':
    case 'H2':
    case 'H3':
    case 'H4':
    case 'H5':
    case 'H6': {
      const level = Number(tag.slice(1));
      const text = serializeChildren(el, listDepth).replace(/\s+/g, ' ').trim();
      return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : '';
    }
    case 'P': {
      const text = serializeChildren(el, listDepth).replace(/^\n+|\n+$/g, '');
      return text.trim() ? `\n\n${text}\n\n` : '';
    }
    case 'DIV': {
      // Browser contentEditable creates <div> for new lines when pressing Enter
      const inner = serializeChildren(el, listDepth).replace(/^\n+|\n+$/g, '');
      return inner.trim() ? `\n\n${inner}\n\n` : '';
    }
    case 'BR':
      return '\n';
    case 'HR':
      return '\n\n---\n\n';
    case 'STRONG':
    case 'B':
      return markedText(serializeChildren(el, listDepth), '**');
    case 'EM':
    case 'I':
      return markedText(serializeChildren(el, listDepth), '*');
    case 'DEL':
    case 'S':
    case 'STRIKE':
      return markedText(serializeChildren(el, listDepth), '~~');
    case 'MARK':
      return markedText(serializeChildren(el, listDepth), '==');
    case 'SUB': {
      const inner = serializeChildren(el, listDepth).trim();
      return inner ? `~${inner}~` : '';
    }
    case 'SUP': {
      const inner = serializeChildren(el, listDepth).trim();
      return inner ? `^${inner}^` : '';
    }
    case 'CODE': {
      if (el.parentElement?.tagName.toUpperCase() === 'PRE') {
        return el.textContent || '';
      }
      const code = (el.textContent || '').replace(/\r?\n/g, ' ');
      if (!code) return '';
      const ticks = String.fromCharCode(96).repeat(1 + (code.match(/\x60+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0));
      const pad = /^\x60|\x60$/.test(code) || (code.startsWith(' ') && code.endsWith(' ') && code.length > 2) ? ' ' : '';
      return ticks + pad + code + pad + ticks;
    }
    case 'PRE': {
      const nestedMermaid = el.querySelector('.mermaid');
      if (nestedMermaid) {
        const source = nestedMermaid.getAttribute('data-source') || nestedMermaid.textContent || '';
        return source ? `\n\n\`\`\`mermaid\n${source.replace(/\n$/, '')}\n\`\`\`\n\n` : '';
      }
      const lang = extractCodeLang(el);
      const codeNode = el.querySelector('code');
      const code = (codeNode ? codeNode.textContent : el.textContent || '') || '';
      const cleaned = code.replace(/\r\n/g, '\n').replace(/\n$/, '');
      const runs = cleaned.match(/^ {0,3}\x60{3,}/gm) ?? [];
      const fence = String.fromCharCode(96).repeat(runs.reduce((max, run) => Math.max(max, run.trim().length + 1), 3));
      return '\n\n' + fence + lang + '\n' + cleaned + '\n' + fence + '\n\n';
    }
    case 'BLOCKQUOTE': {
      const selectEl = el.querySelector<HTMLSelectElement>('select.callout-type-select');
      const calloutType = (selectEl?.value || el.getAttribute('data-callout-type') || '').toUpperCase();
      const titleSpan = el.querySelector<HTMLElement>('.callout-title-text');
      const liveTitle = titleSpan
        ? titleSpan.getAttribute('data-is-default') === 'true'
          ? ''
          : (titleSpan.textContent || '').trim()
        : el.getAttribute('data-callout-title') || '';

      const bodyParts: string[] = [];
      el.childNodes.forEach((child) => {
        if (child.nodeType === Node.ELEMENT_NODE && (child as Element).classList.contains('callout-title')) {
          return;
        }
        bodyParts.push(serializeNode(child, listDepth));
      });
      const body = bodyParts.join('').trim();
      const bodyLines = body
        ? body.split('\n').map((line) => (line.trim() ? `> ${line}` : '>'))
        : ['> '];
      if (calloutType) {
        const header = liveTitle ? `> [!${calloutType}] ${liveTitle}` : `> [!${calloutType}]`;
        return `\n\n${[header, ...bodyLines].join('\n')}\n\n`;
      }
      return `\n\n${bodyLines.join('\n')}\n\n`;
    }
    case 'A': {
      const wikiTarget = el.getAttribute('data-wiki-target');
      const label = serializeChildren(el, listDepth).replace(/\s+/g, ' ').trim();
      if (wikiTarget) {
        return label && label !== wikiTarget ? `[[${wikiTarget}|${label}]]` : `[[${wikiTarget}]]`;
      }
      const href = (el.getAttribute('href') || '').trim();
      if (!href || href === '#') return label;
      const title = el.getAttribute('title');
      if (!title && !el.hasAttribute('data-explicit-link') && (!label || label === href)) return href;
      const tooltip = title ? ' "' + title.replace(/([\\"])/g, '\\$1') + '"' : '';
      const name = el.childElementCount ? label : escapeLinkLabel(label);
      return '[' + name + '](' + (linkDestination(readableAddress(href)) || href) + tooltip + ')';
    }
    case 'IMG': {
      const src = (el.getAttribute('data-raw-src') || el.getAttribute('src') || '').trim();
      if (!src) return '';
      const alt = (el.getAttribute('alt') || 'image').trim().replace(/([\\[\]])/g, '\\$1');
      return `![${alt}](${src})`;
    }
    case 'UL':
      return serializeList(el, false, listDepth);
    case 'OL':
      return serializeList(el, true, listDepth);
    case 'TABLE':
      return serializeTable(el);
    default:
      return serializeChildren(el, listDepth);
  }
};

type OriginalBlock = { start: number; end: number; original: string; dynamic: boolean };
type SourceSnapshot = {
  source: string;
  blocks: Map<Node, OriginalBlock>;
  opaque: Set<Node>;
};
const sources = new WeakMap<HTMLElement, SourceSnapshot>();
// Direct edits keep the native DOM and caret in place. Attribute line numbers
// are from the last render, so record the new top-level offsets separately.
const editedLines = new WeakMap<Element, number>();
export function previewSourceLine(node: Element) {
  const line = Number(node.getAttribute('data-source-line') ?? NaN);
  const block = node.closest('[data-source-end]') ?? node;
  const moved = editedLines.get(block);
  if (moved === undefined) return line;
  return block === node ? moved : moved + line - Number(block.getAttribute('data-source-line'));
}
const serializeBlock = (node: Node) => serializeNode(node, 0).replace(/^\n+|\n+$/g, '');

// Keep a map to the original text while the preview owns the caret. Converting
// unrelated blocks through HTML loses comments, footnotes, fence info and whitespace.
export function rememberPreviewSource(root: HTMLElement, source: string) {
  const offsets = [0];
  for (let index = source.indexOf('\n'); index >= 0; index = source.indexOf('\n', index + 1)) offsets.push(index + 1);
  const blocks = new Map<Node, OriginalBlock>();
  let lastEnd = 0;
  for (const el of Array.from(root.children)) {
    editedLines.delete(el);
    if (!el.hasAttribute('data-source-end') || el.matches('.front-matter, .footnotes, .footnotes-sep')) continue;
    const start = offsets[Number(el.getAttribute('data-source-line'))];
    let end = offsets[Number(el.getAttribute('data-source-end'))] ?? source.length;
    if (start == null || start < lastEnd || end <= start) continue;
    while (end > start && source[end - 1] === '\n') end--;
    // Most blocks are static after insertion. Native markup snapshots avoid
    // walking and re-encoding every word and inline link before the first edit.
    if (el.tagName === 'TABLE') rememberTableSource(el, source.slice(start, end));
    const dynamic = el.matches('pre, blockquote, .mermaid-wrapper, .mermaid-card, .contains-task-list') ||
      el.querySelector('input, select, .mermaid') !== null;
    blocks.set(el, { start, end, original: dynamic ? serializeBlock(el) : el.innerHTML, dynamic });
    lastEnd = end;
  }
  sources.set(root, { source, blocks, opaque: new Set(Array.from(root.children).filter((el) => !blocks.has(el))) });
}

function patchSource(root: HTMLElement, snapshot: SourceSnapshot) {
  const { source, blocks } = snapshot;
  const values: Array<{ from?: OriginalBlock; text: string; node: Node; offset?: number }> = [];
  let last = -1, moved = false;
  for (const node of Array.from(root.childNodes)) {
    if (snapshot.opaque.has(node) || (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim())) continue;
    const from = blocks.get(node);
    if (from) {
      const current = from.dynamic ? serializeBlock(node) : (node as Element).innerHTML;
      const text = current === from.original ? source.slice(from.start, from.end) :
        from.dynamic ? current : serializeBlock(node);
      values.push({ from, text, node });
      if (from.start < last) moved = true;
      last = from.start;
    } else {
      const text = serializeBlock(node);
      if (text.trim()) values.push({ text, node });
    }
  }

  // Keep hidden ranges (YAML, comments, reference/footnote definitions) in
  // their original slots. Only an explicit reorder moves surviving blocks.
  let cursor = 0, index = 0, out = '', inserted = false;
  const separate = () => {
    if (!out || out.endsWith('\n\n')) return;
    out += out.endsWith('\n') ? '\n' : '\n\n';
  };
  const writeBlock = () => {
    const value = values[index++];
    value.offset = out.length;
    out += value.text;
  };
  const insert = () => {
    separate();
    writeBlock();
    inserted = true;
  };
  for (const slot of blocks.values()) {
    out += source.slice(cursor, slot.start);
    cursor = slot.end;
    if (!moved) {
      while (index < values.length && !values[index].from) insert();
      if (values[index]?.from !== slot) continue;
    }
    if (index < values.length) {
      if (inserted || (moved && values[index].from !== slot)) separate();
      writeBlock();
      inserted = moved;
    }
  }
  if (!blocks.size) {
    // A document can contain only front matter or reference definitions.
    // Preserve these even when its first visible paragraph is inserted.
    out = source;
    cursor = source.length;
  }
  while (index < values.length) insert();
  let line = 0, next = out.indexOf('\n');
  for (const { node, offset } of values) {
    if (offset === undefined || node.nodeType !== Node.ELEMENT_NODE) continue;
    while (next >= 0 && next < offset) {
      line++;
      next = out.indexOf('\n', next + 1);
    }
    editedLines.set(node as Element, line);
  }
  return out + source.slice(cursor);
}

// Collapse the spacing between generated blocks, never inside pasted code.
function normalizeBlockSpacing(value: string) {
  let fence = '', empty = false;
  const output: string[] = [];
  for (const line of value.replace(/\r\n?/g, '\n').split('\n')) {
    const marker = /^ {0,3}(\x60{3,})(.*)$/.exec(line);
    if (fence) {
      output.push(line);
      if (marker && marker[1].length >= fence.length && !marker[2].trim()) fence = '';
    } else {
      const text = line.trimEnd();
      if (marker) fence = marker[1];
      if (text || !empty) output.push(text);
      empty = !text;
    }
  }
  return output.join('\n').trim();
}

export const serializePreviewDomToMarkdown = (
  previewRoot: HTMLElement,
  originalMarkdown: string
): string => {
  const snapshot = sources.get(previewRoot);
  if (snapshot) return patchSource(previewRoot, snapshot);
  const { hasFrontMatter, rawBlock } = parseDocumentFrontMatter(originalMarkdown);
  const body = normalizeBlockSpacing(serializeChildren(previewRoot, 0));

  if (hasFrontMatter && rawBlock) {
    const cleanFm = rawBlock.endsWith('\n') ? rawBlock : `${rawBlock}\n`;
    return body ? `${cleanFm}\n${body}\n` : cleanFm;
  }
  return body ? `${body}\n` : '';
};

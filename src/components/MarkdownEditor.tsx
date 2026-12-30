import { escapeLinkLabel, linkDestination, type LinkDraft } from '../utils/linkEditing';
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from '@codemirror/commands';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, bracketMatching, foldGutter, foldKeymap, syntaxTree, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import type { SelectionStats } from '../types/editor';
import type { SearchMatchRange } from '../utils/richCopy';
import { inspectMarkdown } from '../utils/links';
import { canInsertTableAt, spreadsheetMarkdown } from '../utils/spreadsheet';
import { convertHtmlToMarkdown, isLikelyUrl, richClipboardTable, shouldConvertHtmlClipboard } from '../utils/htmlToMarkdown';

const MAX_CACHED_EDITOR_STATES = 30;

export type WikiLinkCandidate = {
  target: string;
  label: string;
  path?: string;
};

const setSearchHighlightsEffect = StateEffect.define<{
  matches: SearchMatchRange[];
  activeIndex: number;
}>();

const searchMatchMark = Decoration.mark({ class: 'cm-search-match' });
const searchMatchActiveMark = Decoration.mark({ class: 'cm-search-match cm-search-match-active' });

const searchHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchHighlightsEffect)) {
        const { matches, activeIndex } = effect.value;
        const docLen = tr.state.doc.length;
        const builder = new RangeSetBuilder<Decoration>();
        matches.forEach((m, idx) => {
          if (m.from >= 0 && m.to > m.from && m.to <= docLen) {
            builder.add(m.from, m.to, idx === activeIndex ? searchMatchActiveMark : searchMatchMark);
          }
        });
        return builder.finish();
      }
    }
    return tr.docChanged ? decorations.map(tr.changes) : decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

type PasteRange = { fileId: string; source: string; from: number; to: number; invalid?: boolean };

export interface MarkdownEditorHandle {
  trackPaste: () => () => PasteRange;
  applyPaste: (range: PasteRange, text: string) => boolean;
  focus: () => void;
  getContent: () => string;
  getSelection: () => { from: number; to: number };
  setSelection: (from: number, to: number) => void;
  insertAtSelection: (text: string) => void;
  replaceRange: (from: number, to: number, text: string) => void;
  scrollToLine: (line1Based: number, highlightTerm?: string, column?: number) => void;
  scrollToTop: (scrollTop: number) => void;
  getScrollMetrics: () => { scrollTop: number; scrollHeight: number; clientHeight: number };
  getSourceLineFromScrollTop: () => number;
  getScrollTopForSourceLine: (line0Based: number) => number;
  undo: () => boolean;
  redo: () => boolean;
  selectAll: () => void;
  getSelectedText: () => string;
  cutSelection: () => string;
  isCursorInTable: () => boolean;
  applyInlineFormat: (marker: string) => void;
  applyHeading: (level: number) => void;
  applyLinkFormat: () => void;
  applyCodeBlock: (lang?: string) => void;
  toggleTaskCheckbox: () => void;
  evictFileState: (fileId: string) => void;
}

interface MarkdownEditorProps {
  fileId: string;
  value: string;
  fontSize: number;
  showLineNumbers: boolean;
  typewriterMode?: boolean;
  searchMatches?: SearchMatchRange[];
  activeSearchMatchIndex?: number;
  wikiLinkCandidates?: WikiLinkCandidate[];
  getWikiHeadings?: (name: string) => Promise<WikiLinkCandidate[]>;
  onEditLink: (draft: LinkDraft) => void;
  onFollowReference?: (kind: 'wiki' | 'link', raw: string) => void;
  placeholder?: string;
  slashMenuOpen: boolean;
  onChange: (value: string, cursorPos: number) => void;
  onCursorChange?: (value: string, cursorPos: number) => void;
  onPosition?: (line: number, column: number) => void;
  onSelectionStatsChange?: (stats: SelectionStats | null) => void;
  onHistoryChange?: (meta: { undoCount: number; redoCount: number }) => void;
  onScroll?: () => void;
  onSlashKeyDown?: (key: string) => boolean;
  onRequestFind?: () => void;
  onRequestPlainPaste?: () => void;
  onPasteImage?: (items: DataTransferItemList) => boolean;
  onDropFiles?: (files: FileList) => boolean;
  onContextMenu?: (payload: {
    x: number;
    y: number;
    hasSelection: boolean;
    selectedText: string;
    inTable: boolean;
  }) => void;
}

type WikiSuggestState = {
  from: number;
  to: number;
  query: string;
  top: number;
  left: number;
};

type FloatingToolbarState = {
  top: number;
  left: number;
  visible: boolean;
};

const markdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading1, fontWeight: '700', fontSize: '1.38em', color: 'var(--text-primary)' },
  { tag: tags.heading2, fontWeight: '700', fontSize: '1.22em', color: 'var(--text-primary)' },
  { tag: tags.heading3, fontWeight: '700', fontSize: '1.1em', color: 'var(--text-primary)' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '600', color: 'var(--text-primary)' },
  { tag: tags.strong, fontWeight: '700', color: 'var(--text-primary)' },
  { tag: tags.emphasis, fontStyle: 'italic', color: 'var(--text-primary)' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--text-muted)' },
  { tag: tags.link, color: 'var(--accent)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--text-muted)' },
  { tag: tags.monospace, fontFamily: 'var(--font-mono)', color: 'var(--text-primary)', backgroundColor: 'var(--bg-subtle)', borderRadius: '3px' },
  { tag: tags.quote, color: 'var(--text-secondary)', fontStyle: 'italic' },
  { tag: [tags.processingInstruction, tags.punctuation, tags.meta], color: 'var(--text-muted)' },
  { tag: tags.list, color: 'var(--text-secondary)', fontWeight: '600' },
  { tag: tags.comment, color: 'var(--text-muted)' },
  { tag: tags.keyword, color: 'var(--syntax-keyword)' },
  { tag: tags.string, color: 'var(--syntax-string)' },
  { tag: tags.number, color: 'var(--syntax-number)' },
  { tag: tags.propertyName, color: 'var(--accent)' },
]);

const baseEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--bg-canvas)',
    color: 'var(--text-primary)',
    fontFamily: 'var(--font-mono)',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.78',
    padding: '28px 36px 80px',
  },
  '.cm-content': {
    caretColor: 'var(--accent)',
    padding: '0',
    minHeight: '100%',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--accent)',
    borderLeftWidth: '2px',
  },
  '& .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--accent-soft)',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--bg-subtle)',
    borderRadius: '4px',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    borderRight: '1px solid var(--border-hairline)',
    color: 'var(--text-muted)',
    paddingRight: '8px',
    marginRight: '14px',
    fontSize: '0.82em',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'var(--text-primary)',
    fontWeight: '600',
  },
  '.cm-foldGutter .cm-gutterElement': {
    padding: '0 4px',
    cursor: 'pointer',
    color: 'var(--text-muted)',
  },
  '.cm-placeholder': {
    color: 'var(--text-muted)',
  },
});

const isWrappedWithMarker = (text: string, marker: string) =>
  text.length >= marker.length * 2 && text.startsWith(marker) && text.endsWith(marker);

const splitLineBlockPrefix = (line: string) => {
  const match = line.match(/^(\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+|>\s+|#{1,6}\s+)?)([\s\S]*?)(\s*)$/);
  if (!match) return { prefix: '', core: line.trim(), suffix: '' };
  const [, prefix, middle, suffix] = match;
  const innerLead = middle.match(/^(\s*)/)?.[1] ?? '';
  return {
    prefix: prefix + innerLead,
    core: middle.slice(innerLead.length),
    suffix,
  };
};

const toggleWrapSelection = (view: EditorView, marker: string): boolean => {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  const len = marker.length;

  // Empty selection: insert paired markers and place caret inside
  if (from === to) {
    const wrapped = `${marker}${marker}`;
    view.dispatch({
      changes: { from, to, insert: wrapped },
      selection: EditorSelection.cursor(from + len),
    });
    return true;
  }

  // Multi-line selection: wrap/unwrap each non-empty line individually so CommonMark renders every line
  if (selected.includes('\n')) {
    const lines = selected.split('\n');
    const parsed = lines.map((line) => (line.trim() ? splitLineBlockPrefix(line) : null));
    const nonEmpty = parsed.filter((item): item is NonNullable<typeof item> => item !== null && item.core.length > 0);
    if (nonEmpty.length === 0) return false;

    const allWrapped = nonEmpty.every((item) => isWrappedWithMarker(item.core, marker));
    const transformed = lines
      .map((line, idx) => {
        const info = parsed[idx];
        if (!info || !info.core) return line;
        if (allWrapped) {
          return `${info.prefix}${info.core.slice(len, info.core.length - len)}${info.suffix}`;
        }
        if (isWrappedWithMarker(info.core, marker)) return line;
        return `${info.prefix}${marker}${info.core}${marker}${info.suffix}`;
      })
      .join('\n');

    view.dispatch({
      changes: { from, to, insert: transformed },
      selection: EditorSelection.range(from, from + transformed.length),
    });
    return true;
  }

  // Single-line selection: check outside markers first
  const before = from >= len ? view.state.sliceDoc(from - len, from) : '';
  const after = to + len <= view.state.doc.length ? view.state.sliceDoc(to, to + len) : '';

  if (before === marker && after === marker) {
    view.dispatch({
      changes: [
        { from: from - len, to: from, insert: '' },
        { from: to, to: to + len, insert: '' },
      ],
      selection: EditorSelection.range(from - len, to - len),
    });
    return true;
  }

  // Keep leading/trailing whitespace outside markers so CommonMark emphasis is never broken by spaces
  const lead = selected.match(/^(\s*)/)?.[1] ?? '';
  const trail = selected.match(/(\s*)$/)?.[1] ?? '';
  const core = selected.slice(lead.length, selected.length - trail.length);

  if (!core) {
    const wrapped = `${marker}${marker}`;
    view.dispatch({
      changes: { from, to, insert: wrapped },
      selection: EditorSelection.cursor(from + len),
    });
    return true;
  }

  if (isWrappedWithMarker(core, marker)) {
    const unwrapped = core.slice(len, core.length - len);
    const replacement = `${lead}${unwrapped}${trail}`;
    view.dispatch({
      changes: { from, to, insert: replacement },
      selection: EditorSelection.range(from + lead.length, from + lead.length + unwrapped.length),
    });
    return true;
  }

  const replacement = `${lead}${marker}${core}${marker}${trail}`;
  view.dispatch({
    changes: { from, to, insert: replacement },
    selection: EditorSelection.range(from + lead.length + len, from + lead.length + len + core.length),
  });
  return true;
};

const toggleHeadingLevel = (view: EditorView, level: number): boolean => {
  const safeLevel = Math.min(6, Math.max(1, level));
  const prefix = `${'#'.repeat(safeLevel)} `;
  const { from } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  const match = line.text.match(/^(#{1,6})\s+/);

  if (match && match[1].length === safeLevel) {
    view.dispatch({
      changes: { from: line.from, to: line.from + match[0].length, insert: '' },
    });
    return true;
  }

  if (match) {
    view.dispatch({
      changes: { from: line.from, to: line.from + match[0].length, insert: prefix },
    });
    return true;
  }

  view.dispatch({
    changes: { from: line.from, to: line.from, insert: prefix },
  });
  return true;
};

const insertFencedCodeBlock = (view: EditorView, lang = ''): boolean => {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  const safeLang = lang.trim();
  const prefix = `\`\`\`${safeLang}\n`;
  const block = `${prefix}${selected}\n\`\`\``;
  view.dispatch({
    changes: { from, to, insert: block },
    selection: EditorSelection.cursor(from + prefix.length + selected.length),
  });
  return true;
};

function editLink(view: EditorView, open: (draft: LinkDraft) => void) {
  const state = view.state;
  let { from, to } = state.selection.main;
  let label = state.sliceDoc(from, to), url = '', title = '', existing = false;
  // Use CodeMirror's parsed label and destination so emphasis, nested
  // parentheses and an optional quoted title all survive editing the URL.
  const tree = syntaxTree(state);
  for (const side of [1, -1] as const) {
    let node = tree.resolveInner(from, side);
    while (node.parent && node.name !== 'Link') node = node.parent;
    if (node.name !== 'Link' || node.to < to) continue;
    const marks = node.getChildren('LinkMark');
    if (marks.length !== 4) continue;
    const address = node.getChild('URL');
    const tooltip = node.getChild('LinkTitle');
    if (address) url = state.sliceDoc(address.from, address.to).replace(/^<|>$/g, '');
    if (tooltip) title = ' ' + state.sliceDoc(tooltip.from, tooltip.to);
    label = state.sliceDoc(marks[0].to, marks[1].from);
    from = node.from;
    to = node.to;
    existing = true;
    break;
  }
  if (!existing && isLikelyUrl(label)) url = label;
  open({ url, label, existing, apply: (href, value) => {
    if (view.state.doc !== state.doc || !view.dom.isConnected) return false;
    const name = value === label ? value : escapeLinkLabel(value);
    const text = href === null ? name : '[' + name + '](' + href + title + ')';
    view.dispatch({
      changes: { from, to, insert: text },
      selection: EditorSelection.cursor(from + text.length),
      scrollIntoView: true,
      userEvent: 'input.link',
    });
    view.focus();
    return true;
  }});
}

// Use CodeMirror's GFM tokens to skip alignment rows, escaped pipes and
// examples in fences. Empty cells still have delimiters, even with no token.
const jumpTableCell = (view: EditorView, direction: 1 | -1): boolean => {
  const { state } = view;
  const { from, to } = state.selection.main;
  if (state.selection.ranges.length !== 1 || to > state.doc.lineAt(from).to) return false;
  const tree = syntaxTree(state);
  let row = tree.resolveInner(from, from === state.doc.lineAt(from).to ? -1 : 1);
  const isRow = (node: typeof row) => node.name === 'TableHeader' || node.name === 'TableRow';
  while (row.parent && !isRow(row)) row = row.parent;
  if (!isRow(row)) return false;

  const cells = (node: typeof row) => {
    const pipes = node.getChildren('TableDelimiter').map(p => p.from);
    if (!pipes.length || state.sliceDoc(node.from, pipes[0]).trim()) pipes.unshift(node.from - 1);
    if (pipes.length === 1 || state.sliceDoc(pipes[pipes.length - 1] + 1, node.to).trim()) pipes.push(node.to);
    return pipes.slice(1).map((end, i) => {
      const start = pipes[i] + 1;
      const value = state.sliceDoc(start, end);
      const left = value.trim() ? start + value.length - value.trimStart().length : Math.min(start + 1, end);
      return { end, range: EditorSelection.range(left, left + value.trim().length) };
    });
  };
  const current = cells(row);
  const cursor = direction > 0 ? to : from;
  const index = current.findIndex(cell => cursor <= cell.end);
  let target = current[(index < 0 ? current.length - 1 : index) + direction];
  if (!target) {
    const step = (node: typeof row) => direction > 0 ? node.nextSibling : node.prevSibling;
    let next = step(row);
    while (next && !isRow(next)) next = step(next);
    if (!next) {
      if (direction < 0) {
        view.dispatch({ selection: EditorSelection.cursor(row.from) });
        return true;
      }
      const header = row.parent?.getChild('TableHeader') ?? row;
      const columns = cells(header).length;
      const line = state.doc.lineAt(row.from);
      const indent = state.sliceDoc(line.from, row.from).replace(/[^ \t>]/g, ' ');
      const insert = '\n' + indent + '|' + '  |'.repeat(columns);
      view.dispatch({
        changes: { from: line.to, insert },
        selection: EditorSelection.cursor(line.to + indent.length + 3),
        userEvent: 'input.table',
        scrollIntoView: true,
      });
      return true;
    }
    const adjacent = cells(next);
    target = adjacent[direction > 0 ? 0 : adjacent.length - 1];
  }
  if (!target) return false;
  view.dispatch({ selection: target.range, scrollIntoView: true });
  return true;
};


// Preview, YAML and table edits are usually tiny. Replacing all text drops
// the syntax tree, invalidates unrelated ranges and stores a full undo copy.
function changedRange(before: string, after: string) {
  const size = Math.min(before.length, after.length);
  let from = 0, to = before.length, end = after.length;
  while (from < size && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  if (from && /[\uD800-\uDBFF]/.test(before[from - 1])) from--;
  while (to > from && end > from && before.charCodeAt(to - 1) === after.charCodeAt(end - 1)) {
    to--;
    end--;
  }
  if (to < before.length && /[\uDC00-\uDFFF]/.test(before[to])) { to++; end++; }
  return { from, to, insert: after.slice(from, end) };
}

const computeSelectionStats = (selected: string): SelectionStats => {
  const cjk = (selected.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  const latin = (selected.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[A-Za-z0-9_]+/g) ?? []).length;
  return {
    chars: selected.length,
    words: cjk + latin,
    lines: selected.split('\n').length,
  };
};

const indentOrOutdentListItem = (view: EditorView, direction: 1 | -1): boolean => {
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from);
  const endLine = view.state.doc.lineAt(to);
  const listPattern = /^(\s*)(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/;

  let anyList = false;
  for (let n = startLine.number; n <= endLine.number; n += 1) {
    if (listPattern.test(view.state.doc.line(n).text)) {
      anyList = true;
      break;
    }
  }
  if (!anyList) return false;

  const changes: Array<{ from: number; to: number; insert: string }> = [];
  for (let n = startLine.number; n <= endLine.number; n += 1) {
    const line = view.state.doc.line(n);
    if (!listPattern.test(line.text)) continue;
    if (direction > 0) {
      changes.push({ from: line.from, to: line.from, insert: '  ' });
    } else if (line.text.startsWith('  ')) {
      changes.push({ from: line.from, to: line.from + 2, insert: '' });
    } else if (line.text.startsWith('\t') || line.text.startsWith(' ')) {
      changes.push({ from: line.from, to: line.from + 1, insert: '' });
    }
  }
  if (changes.length === 0) return true;
  view.dispatch({ changes });

  // Renumber contiguous ordered list siblings at the same indent level
  const updatedLine = view.state.doc.line(startLine.number);
  const ordMatch = updatedLine.text.match(/^(\s*)(\d+)\.\s+/);
  if (ordMatch) {
    const targetIndent = ordMatch[1];
    let first = updatedLine.number;
    while (first > 1) {
      const prev = view.state.doc.line(first - 1).text;
      if (new RegExp(`^${targetIndent}\\d+\\.\\s+`).test(prev)) {
        first -= 1;
      } else {
        break;
      }
    }
    const renumChanges: Array<{ from: number; to: number; insert: string }> = [];
    let counter = 1;
    for (let n = first; n <= view.state.doc.lines; n += 1) {
      const line = view.state.doc.line(n);
      const m = line.text.match(new RegExp(`^(${targetIndent})(\\d+)(\\.\\s+)`));
      if (!m) break;
      const expected = String(counter);
      if (m[2] !== expected) {
        renumChanges.push({
          from: line.from + m[1].length,
          to: line.from + m[1].length + m[2].length,
          insert: expected,
        });
      }
      counter += 1;
    }
    if (renumChanges.length > 0) {
      view.dispatch({ changes: renumChanges });
    }
  }

  return true;
};

const moveSelectedLines = (view: EditorView, direction: -1 | 1): boolean => {
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from);
  const endLine = view.state.doc.lineAt(to);

  if (direction < 0) {
    if (startLine.number <= 1) return false;
    const prevLine = view.state.doc.line(startLine.number - 1);
    const blockText = view.state.sliceDoc(startLine.from, endLine.to);
    const replacement = `${blockText}\n${prevLine.text}`;
    const offset = -(prevLine.length + 1);
    view.dispatch({
      changes: { from: prevLine.from, to: endLine.to, insert: replacement },
      selection: EditorSelection.range(from + offset, to + offset),
      scrollIntoView: true,
    });
    return true;
  }

  if (endLine.number >= view.state.doc.lines) return false;
  const nextLine = view.state.doc.line(endLine.number + 1);
  const blockText = view.state.sliceDoc(startLine.from, endLine.to);
  const replacement = `${nextLine.text}\n${blockText}`;
  const offset = nextLine.length + 1;
  view.dispatch({
    changes: { from: startLine.from, to: nextLine.to, insert: replacement },
    selection: EditorSelection.range(from + offset, to + offset),
    scrollIntoView: true,
  });
  return true;
};

const duplicateSelectedLines = (view: EditorView): boolean => {
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from);
  const endLine = view.state.doc.lineAt(to);
  const blockText = view.state.sliceDoc(startLine.from, endLine.to);
  const insertPos = endLine.to;
  view.dispatch({
    changes: { from: insertPos, to: insertPos, insert: `\n${blockText}` },
    selection: EditorSelection.range(insertPos + 1, insertPos + 1 + blockText.length),
    scrollIntoView: true,
  });
  return true;
};

const toggleTaskCheckboxOnLine = (view: EditorView): boolean => {
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from);
  const endLine = view.state.doc.lineAt(to);
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  for (let n = startLine.number; n <= endLine.number; n += 1) {
    const line = view.state.doc.line(n);
    const taskMatch = line.text.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s*)/);
    if (taskMatch) {
      const nextMark = taskMatch[2] === ' ' ? 'x' : ' ';
      const markPos = line.from + taskMatch[1].length;
      changes.push({ from: markPos, to: markPos + 1, insert: nextMark });
      continue;
    }
    const bulletMatch = line.text.match(/^(\s*[-*+]\s+)/);
    if (bulletMatch) {
      changes.push({ from: line.from + bulletMatch[1].length, to: line.from + bulletMatch[1].length, insert: '[ ] ' });
      continue;
    }
    const indentMatch = line.text.match(/^(\s*)/);
    const indentLen = indentMatch ? indentMatch[1].length : 0;
    changes.push({ from: line.from + indentLen, to: line.from + indentLen, insert: '- [ ] ' });
  }

  if (changes.length === 0) return false;
  view.dispatch({ changes });
  return true;
};

const handleSmartMarkdownEnter = (view: EditorView): boolean => {
  const { from, to } = view.state.selection.main;
  if (from !== to) return false;
  const line = view.state.doc.lineAt(from);
  if (from !== line.to) return false;

  const taskMatch = line.text.match(/^(\s*[-*+]\s+\[[ xX]\]\s+)(.*)$/);
  if (taskMatch) {
    if (!taskMatch[2].trim()) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
      return true;
    }
    const nextPrefix = taskMatch[1].replace(/\[[xX]\]/, '[ ]');
    view.dispatch({
      changes: { from, to, insert: `\n${nextPrefix}` },
      selection: EditorSelection.cursor(from + 1 + nextPrefix.length),
    });
    return true;
  }

  const orderedMatch = line.text.match(/^(\s*)(\d+)\.\s+(.*)$/);
  if (orderedMatch) {
    if (!orderedMatch[3].trim()) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
      return true;
    }
    const nextPrefix = `${orderedMatch[1]}${Number(orderedMatch[2]) + 1}. `;
    view.dispatch({
      changes: { from, to, insert: `\n${nextPrefix}` },
      selection: EditorSelection.cursor(from + 1 + nextPrefix.length),
    });
    return true;
  }

  const bulletMatch = line.text.match(/^(\s*[-*+]\s+)(.*)$/);
  if (bulletMatch) {
    if (!bulletMatch[2].trim()) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
      return true;
    }
    const nextPrefix = bulletMatch[1];
    view.dispatch({
      changes: { from, to, insert: `\n${nextPrefix}` },
      selection: EditorSelection.cursor(from + 1 + nextPrefix.length),
    });
    return true;
  }

  const quoteMatch = line.text.match(/^(\s*>\s+)(.*)$/);
  if (quoteMatch) {
    if (!quoteMatch[2].trim()) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
      return true;
    }
    const nextPrefix = quoteMatch[1];
    view.dispatch({
      changes: { from, to, insert: `\n${nextPrefix}` },
      selection: EditorSelection.cursor(from + 1 + nextPrefix.length),
    });
    return true;
  }

  return false;
};

export const MarkdownEditor = React.memo(
  forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(
    (
      {
        fileId,
        value,
        fontSize,
        showLineNumbers,
        typewriterMode = false,
        searchMatches = [],
        activeSearchMatchIndex = -1,
        wikiLinkCandidates = [],
        getWikiHeadings,
        onFollowReference,
        onEditLink,
        placeholder = '开始写作，输入 / 插入...',
        slashMenuOpen,
        onChange,
        onCursorChange,
        onPosition,
        onSelectionStatsChange,
        onHistoryChange,
        onScroll,
        onSlashKeyDown,
        onRequestFind,
        onRequestPlainPaste,
        onPasteImage,
        onDropFiles,
        onContextMenu,
      },
      ref
    ) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const stateCacheRef = useRef<Map<string, EditorState>>(new Map());
    const activeFileIdRef = useRef<string>(fileId);
    const currentTextRef = useRef(value);
    const pastes = useRef(new Set<PasteRange>());
    const previousFileClosed = useRef(false);
    const scrollCache = useRef(new Map<string, ReturnType<EditorView['scrollSnapshot']>>());
    const [gutters] = useState(() => new Compartment());
    const [font] = useState(() => new Compartment());
    const gutterConfig = React.useMemo(() =>
      showLineNumbers ? [lineNumbers(), foldGutter()] : [foldGutter()], [showLineNumbers]);
    const fontConfig = React.useMemo(() =>
      EditorView.theme({ '.cm-scroller': { fontSize: fontSize + 'px' } }), [fontSize]);
    const configChanges = useCallback((state: EditorState) => {
      const effects = [];
      if (gutters.get(state) !== gutterConfig) effects.push(gutters.reconfigure(gutterConfig));
      if (font.get(state) !== fontConfig) effects.push(font.reconfigure(fontConfig));
      return effects;
    }, [font, fontConfig, gutters, gutterConfig]);
    const isSyncingExternalRef = useRef(false);

    const [wikiSuggest, setWikiSuggest] = useState<WikiSuggestState | null>(null);
    const [wikiSelectedIdx, setWikiSelectedIdx] = useState(0);
    const wikiSuggestRef = useRef<WikiSuggestState | null>(null);
    const wikiSelectedIdxRef = useRef(0);
    const wikiFilteredRef = useRef<WikiLinkCandidate[]>([]);
    wikiSuggestRef.current = wikiSuggest;
    wikiSelectedIdxRef.current = wikiSelectedIdx;

    const [headingOptions, setHeadingOptions] = useState<WikiLinkCandidate[]>([]);
    const wikiQuery = wikiSuggest?.query ?? '';
    const hash = wikiQuery.lastIndexOf('#');
    const note = hash < 0 ? null : wikiQuery.slice(0, hash).trim();
    useEffect(() => {
      setHeadingOptions([]);
      if (note === null || !getWikiHeadings) return;
      let cancelled = false;
      void getWikiHeadings(note).then(items => {
        if (!cancelled) setHeadingOptions(items);
      }).catch(() => { /* The target may be unavailable. Leave normal typing enabled. */ });
      return () => { cancelled = true; };
    }, [note, fileId, getWikiHeadings]);
    const filteredWikiCandidates: WikiLinkCandidate[] = [];
    if (wikiSuggest) {
      const q = wikiQuery.slice(hash + 1).trim().toLowerCase();
      for (const item of note === null ? wikiLinkCandidates : headingOptions) {
        if (!q || item.label.toLowerCase().includes(q) || item.target.toLowerCase().slice(hash + 1).includes(q)) {
          filteredWikiCandidates.push(item);
          if (filteredWikiCandidates.length === 8) break;
        }
      }
    }
    wikiFilteredRef.current = filteredWikiCandidates;
    React.useLayoutEffect(() => {
      if (!wikiSuggest) return;
      const host = hostRef.current;
      const menu = host?.parentElement?.querySelector<HTMLElement>('.wiki-suggest-menu');
      if (!menu || !host) return;
      const top = Math.min(wikiSuggest.top, host.clientHeight - menu.offsetHeight - 6);
      menu.style.top = Math.max(4, top) + 'px';
      menu.style.left = Math.max(4, Math.min(wikiSuggest.left, host.clientWidth - menu.offsetWidth - 6)) + 'px';
      menu.querySelector<HTMLElement>('.active')?.scrollIntoView?.({ block: 'nearest' });
    }, [wikiSuggest, wikiSelectedIdx, headingOptions]);

    const cacheEditorState = useCallback((id: string, state: EditorState) => {
      const cache = stateCacheRef.current;
      if (cache.has(id)) cache.delete(id);
      cache.set(id, state);
      while (cache.size > MAX_CACHED_EDITOR_STATES) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined && oldestKey !== activeFileIdRef.current) {
          cache.delete(oldestKey);
          scrollCache.current.delete(oldestKey);
        } else {
          break;
        }
      }
    }, []);

    const applyWikiSuggestion = useCallback((candidate: WikiLinkCandidate) => {
      const view = viewRef.current;
      const currentSuggest = wikiSuggestRef.current;
      if (!view || !currentSuggest) return;
      const after = view.state.sliceDoc(currentSuggest.to, currentSuggest.to + 2);
      const endPos = after === ']]' ? currentSuggest.to + 2 : currentSuggest.to;
      view.dispatch({
        changes: { from: currentSuggest.from, to: endPos, insert: `[[${candidate.target}]]` },
        selection: EditorSelection.cursor(currentSuggest.from + candidate.target.length + 4),
      });
      setWikiSuggest(null);
      setWikiSelectedIdx(0);
      view.focus();
    }, []);

    const callbacksRef = useRef({
      onChange,
      onCursorChange,
      onPosition,
      onSelectionStatsChange,
      onHistoryChange,
      onScroll,
      onSlashKeyDown,
      onRequestFind,
      onRequestPlainPaste,
      onPasteImage,
      onDropFiles,
      onFollowReference,
      slashMenuOpen,
      typewriterMode,
      applyWikiSuggestion,
    });
    callbacksRef.current = {
      onChange,
      onCursorChange,
      onPosition,
      onSelectionStatsChange,
      onHistoryChange,
      onScroll,
      onSlashKeyDown,
      onRequestFind,
      onRequestPlainPaste,
      onPasteImage,
      onDropFiles,
      onFollowReference,
      slashMenuOpen,
      typewriterMode,
      applyWikiSuggestion,
    };

    const [floatingToolbar, setFloatingToolbar] = useState<FloatingToolbarState>({
      top: 0,
      left: 0,
      visible: false,
    });

    const emitPosition = useCallback((state: EditorState) => {
      const pos = state.selection.main.head;
      const line = state.doc.lineAt(pos);
      callbacksRef.current.onPosition?.(line.number, pos - line.from + 1);
    }, []);

    const emitHistoryMeta = useCallback((state: EditorState) => {
      callbacksRef.current.onHistoryChange?.({
        undoCount: undoDepth(state),
        redoCount: redoDepth(state),
      });
    }, []);

    const updateFloatingToolbar = useCallback((view: EditorView) => {
      const sel = view.state.selection.main;
      if (sel.empty || !hostRef.current) {
        setFloatingToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const hostRect = hostRef.current.getBoundingClientRect();
      let top = 12;
      let left = 120;

      try {
        const fromCoords = view.coordsAtPos(sel.from);
        const toCoords = view.coordsAtPos(sel.to);
        if (fromCoords && toCoords && hostRect.width > 0) {
          const midX = (fromCoords.left + toCoords.right) / 2 - hostRect.left;
          const rawTop = Math.min(fromCoords.top, toCoords.top) - hostRect.top - 42;
          const edge = Math.min(120, hostRect.width / 2);
          const below = Math.max(fromCoords.bottom, toCoords.bottom) - hostRect.top + 6;
          top = Math.max(6, Math.min(hostRect.height - 42, rawTop < 6 ? below : rawTop));
          left = Math.min(Math.max(edge, midX), hostRect.width - edge);
        }
      } catch {
        // Fallback coordinates (e.g. in jsdom)
      }

      setFloatingToolbar({ top, left, visible: true });
    }, []);

    const updateWikiSuggest = useCallback((view: EditorView) => {
      const sel = view.state.selection.main;
      if (!sel.empty || !hostRef.current) {
        setWikiSuggest((prev) => (prev ? null : prev));
        return;
      }
      const line = view.state.doc.lineAt(sel.head);
      const beforeCursor = line.text.slice(0, sel.head - line.from);
      const match = beforeCursor.match(/\[\[([^\]|\n[]*)$/);
      if (!match) {
        setWikiSuggest((prev) => (prev ? null : prev));
        return;
      }
      const from = sel.head - match[0].length;
      const to = sel.head;
      const hostRect = hostRef.current.getBoundingClientRect();
      let top = 48;
      let left = 48;
      try {
        const coords = view.coordsAtPos(sel.head);
        if (coords && hostRect.width > 0) {
          top = Math.max(12, coords.bottom - hostRect.top + 6);
          left = Math.min(Math.max(16, coords.left - hostRect.left), Math.max(16, hostRect.width - 260));
        }
      } catch {
        // fallback for jsdom
      }
      setWikiSuggest({ from, to, query: match[1], top, left });
      setWikiSelectedIdx(0);
    }, []);

    const createExtensions = useCallback((): Extension[] => {
      const slashInterceptor = Prec.highest(
        keymap.of([
          {
            key: 'ArrowDown',
            run: () => {
              if (wikiSuggestRef.current && wikiFilteredRef.current.length > 0) {
                setWikiSelectedIdx((curr) => (curr + 1) % wikiFilteredRef.current.length);
                return true;
              }
              return callbacksRef.current.slashMenuOpen ? Boolean(callbacksRef.current.onSlashKeyDown?.('ArrowDown')) : false;
            },
          },
          {
            key: 'ArrowUp',
            run: () => {
              if (wikiSuggestRef.current && wikiFilteredRef.current.length > 0) {
                setWikiSelectedIdx((curr) => (curr - 1 + wikiFilteredRef.current.length) % wikiFilteredRef.current.length);
                return true;
              }
              return callbacksRef.current.slashMenuOpen ? Boolean(callbacksRef.current.onSlashKeyDown?.('ArrowUp')) : false;
            },
          },
          {
            key: 'Enter',
            run: (view) => {
              if (wikiSuggestRef.current && wikiFilteredRef.current.length > 0) {
                const pick = wikiFilteredRef.current[wikiSelectedIdxRef.current] ?? wikiFilteredRef.current[0];
                callbacksRef.current.applyWikiSuggestion(pick);
                return true;
              }
              if (callbacksRef.current.slashMenuOpen && callbacksRef.current.onSlashKeyDown?.('Enter')) {
                return true;
              }
              return handleSmartMarkdownEnter(view);
            },
          },
          {
            key: 'Escape',
            run: () => {
              if (wikiSuggestRef.current) {
                setWikiSuggest(null);
                return true;
              }
              return callbacksRef.current.slashMenuOpen ? Boolean(callbacksRef.current.onSlashKeyDown?.('Escape')) : false;
            },
          },
          {
            key: 'Tab',
            run: (view) => jumpTableCell(view, 1) || indentOrOutdentListItem(view, 1),
          },
          {
            key: 'Shift-Tab',
            run: (view) => jumpTableCell(view, -1) || indentOrOutdentListItem(view, -1),
          },
        ])
      );

      const markdownShortcuts = Prec.high(
        keymap.of([
          { key: 'Mod-b', run: (view) => toggleWrapSelection(view, '**') },
          { key: 'Mod-i', run: (view) => toggleWrapSelection(view, '*') },
          { key: 'Mod-e', run: (view) => toggleWrapSelection(view, '`') },
          { key: 'Mod-l', run: (view) => toggleTaskCheckboxOnLine(view) },
          { key: 'Alt-ArrowUp', run: (view) => moveSelectedLines(view, -1) },
          { key: 'Alt-ArrowDown', run: (view) => moveSelectedLines(view, 1) },
          { key: 'Shift-Alt-ArrowDown', run: (view) => duplicateSelectedLines(view) },
          { key: 'Mod-Shift-h', run: (view) => toggleWrapSelection(view, '==') },
          { key: 'Mod-Shift-k', run: (view) => insertFencedCodeBlock(view) },
          {
            key: 'Mod-Shift-v',
            run: () => {
              if (callbacksRef.current.onRequestPlainPaste) {
                callbacksRef.current.onRequestPlainPaste();
                return true;
              }
              return false;
            },
          },
          { key: 'Mod-1', run: (view) => toggleHeadingLevel(view, 1) },
          { key: 'Mod-2', run: (view) => toggleHeadingLevel(view, 2) },
          { key: 'Mod-3', run: (view) => toggleHeadingLevel(view, 3) },
          { key: 'Mod-4', run: (view) => toggleHeadingLevel(view, 4) },
          { key: 'Mod-5', run: (view) => toggleHeadingLevel(view, 5) },
          { key: 'Mod-6', run: (view) => toggleHeadingLevel(view, 6) },
          {
            key: 'Mod-f',
            run: () => {
              callbacksRef.current.onRequestFind?.();
              return true;
            },
          },
        ])
      );

      return [
        gutters.of(gutterConfig),
        font.of(fontConfig),
        history(),
        drawSelection(),
        dropCursor(),
        bracketMatching(),
        highlightActiveLine(),
        searchHighlightField,
        EditorView.lineWrapping,
        // Keep a single smart-paste handler so titles and literal code survive.
        yamlFrontmatter({ content: markdown({ base: markdownLanguage, pasteURLAsLink: false }) }),
        syntaxHighlighting(markdownHighlightStyle),
        baseEditorTheme,
        cmPlaceholder(placeholder),
        slashInterceptor,
        markdownShortcuts,
        keymap.of([indentWithTab, ...foldKeymap, ...historyKeymap, ...defaultKeymap]),
        EditorView.domEventHandlers({
          click: (event, view) => {
            const follow = callbacksRef.current.onFollowReference;
            if (!follow || !(event.ctrlKey || event.metaKey)) return false;
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (pos == null) return false;
            const line = view.state.doc.lineAt(pos);
            const offset = pos - line.from;
            let node = syntaxTree(view.state).resolveInner(pos, 1);
            while (node.parent && !/^(?:Link|Autolink|FencedCode|CodeBlock|InlineCode)$/.test(node.name)) node = node.parent;
            if (/^(?:FencedCode|CodeBlock|InlineCode)$/.test(node.name)) return false;
            const wiki = [...line.text.matchAll(/\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/g)]
              .find(m => offset >= m.index! && offset < m.index! + m[0].length);
            if (wiki) follow('wiki', wiki[1].trim());
            else if (node.name === 'Link' || node.name === 'Autolink') {
              const link = inspectMarkdown(view.state.sliceDoc(node.from, node.to)).links.find(ref => ref.kind === 'link');
              if (!link) return false;
              follow('link', link.raw);
            } else return false;
            event.preventDefault();
            return true;
          },
          paste: (event, view) => {
            const plainText = event.clipboardData?.getData('text/plain') || '';
            const htmlText = event.clipboardData?.getData('text/html') || '';
            const { from, to } = view.state.selection.main;
            if (plainText || htmlText) {
              const tree = syntaxTree(view.state);
              let node = tree.resolveInner(from, 1);
              while (node.parent && !/^(?:Frontmatter|CodeBlock|FencedCode|InlineCode|Image|URL|Autolink)$/.test(node.name)) {
                node = node.parent;
              }
              // Keep examples and literal URLs as typed, including a paste over
              // selected code. CodeMirror handles the plain paste and undo group.
              if (node.parent && to <= node.to) return false;
            }
            const table = spreadsheetMarkdown(plainText);
            if (table) {
              const source = currentTextRef.current;
              if (!canInsertTableAt(source, from, to)) return false;
              // Rich spreadsheet clipboard formats may include an image as well.
              // Prefer the table and preserve formatting when rich cells are present.
              const markdown = richClipboardTable(htmlText, table);
              const prefix = from > 0 && !source.slice(0, from).endsWith('\n\n') ? '\n' : '';
              const insert = prefix + markdown.trimEnd() + '\n';
              event.preventDefault();
              view.dispatch({
                changes: { from, to, insert },
                selection: EditorSelection.cursor(from + insert.length),
                userEvent: 'input.paste',
                scrollIntoView: true,
              });
              return true;
            }
            if (event.clipboardData?.items && callbacksRef.current.onPasteImage?.(event.clipboardData.items)) {
              event.preventDefault();
              return true;
            }

            // Smart paste #1: pasting a URL over selected text wraps it into [selected](url)
            if (from !== to && isLikelyUrl(plainText)) {
              const selected = view.state.sliceDoc(from, to);
              const address = linkDestination(plainText);
              if (address && selected.trim() && !selected.includes('\n')) {
                event.preventDefault();
                editLink(view, draft => { draft.apply(address, draft.label); });
                return true;
              }
            }

            // Smart paste #2: convert rich HTML (Feishu / WeChat / Notion / Web / Word) to clean Markdown
            if (htmlText && shouldConvertHtmlClipboard(htmlText, plainText)) {
              const md = convertHtmlToMarkdown(htmlText);
              if (md) {
                event.preventDefault();
                view.dispatch({
                  changes: { from, to, insert: md },
                  selection: EditorSelection.cursor(from + md.length),
                  userEvent: 'input.paste',
                  scrollIntoView: true,
                });
                return true;
              }
            }
            return false;
          },
          drop: (event) => {
            if (event.dataTransfer?.files && callbacksRef.current.onDropFiles?.(event.dataTransfer.files)) {
              event.preventDefault();
              event.stopPropagation();
              return true;
            }
            return false;
          },
          dragover: (event) => {
            if (Array.from(event.dataTransfer?.items ?? []).some((item) => item.kind === 'file')) {
              event.preventDefault();
              return true;
            }
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const next = update.state.doc.toString();
            // Pasting may wait for native clipboard IO or image compression.
            // Map the original selection through intervening keystrokes.
            for (const range of pastes.current) {
              if (range.fileId !== activeFileIdRef.current || range.invalid) continue;
              if (range.source !== currentTextRef.current) range.invalid = true;
              update.changes.iterChangedRanges((from, to) => {
                if (from < range.to && to > range.from) range.invalid = true;
              });
              range.from = update.changes.mapPos(range.from, range.from === range.to ? -1 : 1);
              range.to = update.changes.mapPos(range.to, -1);
              range.source = next;
            }
            currentTextRef.current = next;
            emitHistoryMeta(update.state);
            if (!isSyncingExternalRef.current) {
              callbacksRef.current.onChange(currentTextRef.current, update.state.selection.main.head);
            }
          } else if (update.selectionSet) {
            callbacksRef.current.onCursorChange?.(currentTextRef.current, update.state.selection.main.head);
          }

          if (update.selectionSet || update.docChanged) {
            emitPosition(update.state);
            updateFloatingToolbar(update.view);
            updateWikiSuggest(update.view);
            const sel = update.state.selection.main;
            if (sel.empty) {
              callbacksRef.current.onSelectionStatsChange?.(null);
            } else {
              callbacksRef.current.onSelectionStatsChange?.(
                computeSelectionStats(update.state.sliceDoc(sel.from, sel.to))
              );
            }
            if (callbacksRef.current.typewriterMode && !isSyncingExternalRef.current) {
              const head = sel.head;
              window.requestAnimationFrame(() => {
                if (viewRef.current?.state === update.state) {
                  viewRef.current.dispatch({
                    effects: EditorView.scrollIntoView(head, { y: 'center' }),
                  });
                }
              });
            }
          }
        }),
      ];
    }, [emitHistoryMeta, emitPosition, font, fontConfig, gutters, gutterConfig, placeholder, updateFloatingToolbar, updateWikiSuggest]);

    // Mount CodeMirror 6 view once
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      const initialState = EditorState.create({
        doc: value,
        extensions: createExtensions(),
      });
      stateCacheRef.current.set(fileId, initialState);
      activeFileIdRef.current = fileId;

      const view = new EditorView({
        state: initialState,
        parent: host,
      });
      viewRef.current = view;

      view.scrollDOM.setAttribute('data-testid', 'markdown-editor');
      view.contentDOM.setAttribute('data-testid', 'markdown-editor-content');
      view.contentDOM.setAttribute('spellcheck', 'false');

      const handleScroll = () => {
        // Reading scrollTop after swapping the preview would force a full layout
        // of the new document. Capture the position at the time of the scroll.
        if (view.scrollDOM.scrollTop || view.scrollDOM.scrollLeft) {
          scrollCache.current.set(activeFileIdRef.current, view.scrollSnapshot());
        } else {
          scrollCache.current.delete(activeFileIdRef.current);
        }
        callbacksRef.current.onScroll?.();
      };
      view.scrollDOM.addEventListener('scroll', handleScroll, { passive: true });
      emitHistoryMeta(view.state);

      return () => {
        view.scrollDOM.removeEventListener('scroll', handleScroll);
        view.destroy();
        viewRef.current = null;
      };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // Read CodeMirror selection before the sibling preview replaces a large DOM.
    React.useLayoutEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      if (activeFileIdRef.current === fileId) return;
      setWikiSuggest(null);

      if (!previousFileClosed.current) {
        cacheEditorState(activeFileIdRef.current, view.state);
      }
      const wasScrolled = scrollCache.current.has(activeFileIdRef.current);
      previousFileClosed.current = false;
      activeFileIdRef.current = fileId;

      let nextState = stateCacheRef.current.get(fileId);
      if (!nextState) {
        nextState = EditorState.create({
          doc: value,
          extensions: createExtensions(),
        });
        cacheEditorState(fileId, nextState);
      }

      // Apply stale preferences to cached states before mounting. An empty
      // dispatch still reads the native selection and can force a full layout.
      const effects = configChanges(nextState);
      if (effects.length) nextState = nextState.update({ effects }).state;
      isSyncingExternalRef.current = true;
      view.setState(nextState);
      currentTextRef.current = nextState.doc.toString();
      callbacksRef.current.onSelectionStatsChange?.(null);
      const restoreScroll = scrollCache.current.get(fileId);
      const scroll = restoreScroll ?? (wasScrolled ? EditorView.scrollIntoView(0, { y: 'start', yMargin: 80 }) : null);
      const replace = currentTextRef.current !== value;
      if (replace || scroll) {
        view.dispatch({
          changes: replace ? changedRange(currentTextRef.current, value) : undefined,
          effects: scroll ?? undefined,
        });
      }
      isSyncingExternalRef.current = false;
      setFloatingToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      emitPosition(view.state);
      emitHistoryMeta(view.state);
    }, [configChanges, createExtensions, emitHistoryMeta, emitPosition, fileId, value]);

    // Sync external content changes for the SAME fileId (e.g. Replace All, Table Studio, Version Restore, Task toggle)
    useEffect(() => {
      const view = viewRef.current;
      if (!view || activeFileIdRef.current !== fileId) return;
      const currentDoc = currentTextRef.current;
      if (currentDoc === value) return;

      isSyncingExternalRef.current = true;
      view.dispatch({ changes: changedRange(currentDoc, value) });
      isSyncingExternalRef.current = false;
      emitHistoryMeta(view.state);
    }, [emitHistoryMeta, fileId, value]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const effects = configChanges(view.state);
      if (effects.length) view.dispatch({ effects });
    }, [configChanges]);

    // Sync search highlight decorations dynamically
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      if (!searchMatches.length && !view.state.field(searchHighlightField).size) return;
      const target = searchMatches[activeSearchMatchIndex];
      const effects = [setSearchHighlightsEffect.of({ matches: searchMatches, activeIndex: activeSearchMatchIndex })];
      view.dispatch({
        effects: target && target.from <= view.state.doc.length
          ? [...effects, EditorView.scrollIntoView(target.from, { y: 'nearest', yMargin: 60 })]
          : effects,
      });
    }, [activeSearchMatchIndex, fileId, searchMatches]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => viewRef.current?.focus(),
        getContent: () => currentTextRef.current,
        trackPaste: () => {
          const { from, to } = viewRef.current?.state.selection.main ?? { from: 0, to: 0 };
          const range = { fileId: activeFileIdRef.current, source: currentTextRef.current, from, to };
          pastes.current.add(range);
          return () => {
            pastes.current.delete(range);
            return range;
          };
        },
        applyPaste: ({ from, to, fileId, source, invalid }, text) => {
          const view = viewRef.current;
          if (!view || invalid || activeFileIdRef.current !== fileId || currentTextRef.current !== source) return false;
          const main = view.state.selection.main;
          const unchanged = main.from === from && main.to === to;
          view.dispatch({
            changes: { from, to, insert: text },
            selection: unchanged ? EditorSelection.cursor(from + text.length) : undefined,
            userEvent: 'input.paste',
            scrollIntoView: unchanged,
          });
          return true;
        },
        getSelection: () => {
          const sel = viewRef.current?.state.selection.main;
          return sel ? { from: sel.from, to: sel.to } : { from: 0, to: 0 };
        },
        setSelection: (from: number, to: number) => {
          const view = viewRef.current;
          if (!view) return;
          const max = view.state.doc.length;
          const safeFrom = Math.min(Math.max(0, from), max);
          const safeTo = Math.min(Math.max(safeFrom, to), max);
          view.focus();
          view.dispatch({
            selection: EditorSelection.range(safeFrom, safeTo),
            scrollIntoView: true,
          });
        },
        insertAtSelection: (text: string) => {
          const view = viewRef.current;
          if (!view) return;
          const { from, to } = view.state.selection.main;
          view.dispatch({
            changes: { from, to, insert: text },
            selection: EditorSelection.cursor(from + text.length),
            scrollIntoView: true,
          });
          view.focus();
        },
        replaceRange: (from: number, to: number, text: string) => {
          const view = viewRef.current;
          if (!view) return;
          const max = view.state.doc.length;
          const safeFrom = Math.min(Math.max(0, from), max);
          const safeTo = Math.min(Math.max(safeFrom, to), max);
          view.dispatch({
            changes: { from: safeFrom, to: safeTo, insert: text },
            selection: EditorSelection.cursor(safeFrom + text.length),
            scrollIntoView: true,
          });
          view.focus();
        },
        scrollToLine: (line1Based: number, highlightTerm?: string, column?: number) => {
          const view = viewRef.current;
          if (!view) return;
          const clamped = Math.min(Math.max(1, line1Based), view.state.doc.lines);
          const line = view.state.doc.line(clamped);
          let from = line.from;
          let to = line.to;
          if (typeof column === 'number') {
            from = Math.min(line.to, line.from + Math.max(0, column - 1));
            // Never leave the caret between UTF-16 surrogate halves.
            if (from < line.to && /[\uDC00-\uDFFF]/.test(line.text[from - line.from])) from--;
            to = from;
          } else if (highlightTerm) {
            const idx = line.text.toLowerCase().indexOf(highlightTerm.toLowerCase());
            if (idx >= 0) {
              from = line.from + idx;
              to = from + highlightTerm.length;
            }
          }
          view.focus();
          view.dispatch({
            selection: EditorSelection.range(from, to),
            effects: EditorView.scrollIntoView(from, { y: 'center' }),
          });
        },
        scrollToTop: (scrollTop: number) => {
          const view = viewRef.current;
          if (!view) return;
          view.scrollDOM.scrollTop = scrollTop;
        },
        getScrollMetrics: () => {
          const dom = viewRef.current?.scrollDOM;
          if (!dom) return { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };
          return {
            scrollTop: dom.scrollTop,
            scrollHeight: dom.scrollHeight,
            clientHeight: dom.clientHeight,
          };
        },
        getSourceLineFromScrollTop: () => {
          const view = viewRef.current;
          if (!view) return 0;
          const totalLines = view.state.doc.lines;
          if (totalLines <= 1) return 0;

          const dom = view.scrollDOM;
          const maxScroll = Math.max(0, dom.scrollHeight - dom.clientHeight);
          if (dom.scrollTop <= 0) return 0;
          if (maxScroll > 0 && dom.scrollTop >= maxScroll - 1) return totalLines - 1;

          try {
            const block = view.lineBlockAtHeight(dom.scrollTop);
            if (block && block.height > 0 && view.contentHeight > 0) {
              const line = view.state.doc.lineAt(block.from);
              const frac = Math.min(1, Math.max(0, (dom.scrollTop - block.top) / block.height));
              return line.number - 1 + frac;
            }
          } catch {
            // Fallback for jsdom / unmeasured layout
          }

          return maxScroll > 0 ? (dom.scrollTop / maxScroll) * (totalLines - 1) : 0;
        },
        getScrollTopForSourceLine: (line0Based: number) => {
          const view = viewRef.current;
          if (!view) return 0;
          const totalLines = view.state.doc.lines;
          const dom = view.scrollDOM;
          const maxScroll = Math.max(0, dom.scrollHeight - dom.clientHeight);
          if (maxScroll <= 0 || totalLines <= 1) return 0;

          const clamped = Math.min(totalLines - 1, Math.max(0, line0Based));
          const baseIdx = Math.floor(clamped);
          const frac = clamped - baseIdx;

          try {
            const line = view.state.doc.line(baseIdx + 1);
            const block = view.lineBlockAt(line.from);
            if (block && block.height > 0 && view.contentHeight > 0) {
              return Math.min(maxScroll, Math.max(0, block.top + frac * block.height));
            }
          } catch {
            // Fallback for jsdom
          }

          return (clamped / (totalLines - 1)) * maxScroll;
        },
        undo: () => {
          const view = viewRef.current;
          if (!view) return false;
          const ok = undo(view);
          emitHistoryMeta(view.state);
          return ok;
        },
        redo: () => {
          const view = viewRef.current;
          if (!view) return false;
          const ok = redo(view);
          emitHistoryMeta(view.state);
          return ok;
        },
        selectAll: () => {
          const view = viewRef.current;
          if (!view) return;
          view.dispatch({
            selection: EditorSelection.range(0, view.state.doc.length),
          });
          view.focus();
        },
        getSelectedText: () => {
          const view = viewRef.current;
          if (!view) return '';
          const { from, to } = view.state.selection.main;
          return from === to ? '' : view.state.sliceDoc(from, to);
        },
        cutSelection: () => {
          const view = viewRef.current;
          if (!view) return '';
          const { from, to } = view.state.selection.main;
          if (from === to) return '';
          const selected = view.state.sliceDoc(from, to);
          view.dispatch({
            changes: { from, to, insert: '' },
            selection: EditorSelection.cursor(from),
          });
          view.focus();
          return selected;
        },
        isCursorInTable: () => {
          const view = viewRef.current;
          if (!view) return false;
          const { from } = view.state.selection.main;
          return /^\s*\|.*\|\s*$/.test(view.state.doc.lineAt(from).text);
        },
        applyInlineFormat: (marker: string) => {
          const view = viewRef.current;
          if (!view) return;
          toggleWrapSelection(view, marker);
          view.focus();
        },
        applyHeading: (level: number) => {
          const view = viewRef.current;
          if (!view) return;
          toggleHeadingLevel(view, level);
          view.focus();
        },
        applyLinkFormat: () => {
          const view = viewRef.current;
          if (!view) return;
          editLink(view, onEditLink);
        },
        applyCodeBlock: (lang?: string) => {
          const view = viewRef.current;
          if (!view) return;
          insertFencedCodeBlock(view, lang || '');
          view.focus();
        },
        toggleTaskCheckbox: () => {
          const view = viewRef.current;
          if (!view) return;
          toggleTaskCheckboxOnLine(view);
          view.focus();
        },
        evictFileState: (targetFileId: string) => {
          if (activeFileIdRef.current === targetFileId) previousFileClosed.current = true;
          stateCacheRef.current.delete(targetFileId);
          scrollCache.current.delete(targetFileId);
        },
      }),
      [emitHistoryMeta, onEditLink, value]
    );

    const runToolbarAction = (action: () => void) => (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      action();
      if (viewRef.current) {
        updateFloatingToolbar(viewRef.current);
      }
    };

    const handleWrapperContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
      if (!onContextMenu) return;
      event.preventDefault();
      event.stopPropagation();
      const view = viewRef.current;
      let hasSelection = false;
      let selectedText = '';
      let inTable = false;

      if (view) {
        let { from, to } = view.state.selection.main;
        if (from === to) {
          try {
            const clickedPos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (typeof clickedPos === 'number' && clickedPos >= 0) {
              view.dispatch({ selection: EditorSelection.cursor(clickedPos) });
              from = clickedPos;
              to = clickedPos;
            }
          } catch {
            // jsdom fallback
          }
        }
        hasSelection = from !== to;
        selectedText = hasSelection ? view.state.sliceDoc(from, to) : '';
        inTable = /^\s*\|.*\|\s*$/.test(view.state.doc.lineAt(from).text);
      }

      onContextMenu({
        x: event.clientX,
        y: event.clientY,
        hasSelection,
        selectedText,
        inTable,
      });
    };

    return (
      <div className="cm-editor-wrapper" ref={hostRef} onContextMenu={handleWrapperContextMenu}>
        {floatingToolbar.visible && (
          <div
            className="selection-toolbar"
            data-testid="selection-toolbar"
            style={{ top: `${floatingToolbar.top}px`, left: `${floatingToolbar.left}px` }}
          >
            <button
              type="button"
              data-testid="format-bold"
              className="selection-toolbar-btn"
              title="加粗 (Cmd+B)"
              onMouseDown={runToolbarAction(() => viewRef.current && toggleWrapSelection(viewRef.current, '**'))}
            >
              <strong>B</strong>
            </button>
            <button
              type="button"
              data-testid="format-italic"
              className="selection-toolbar-btn"
              title="斜体 (Cmd+I)"
              onMouseDown={runToolbarAction(() => viewRef.current && toggleWrapSelection(viewRef.current, '*'))}
            >
              <em>I</em>
            </button>
            <button
              type="button"
              data-testid="format-code"
              className="selection-toolbar-btn"
              title="行内代码 (Cmd+E)"
              onMouseDown={runToolbarAction(() => viewRef.current && toggleWrapSelection(viewRef.current, '`'))}
            >
              {'</>'}
            </button>
            <button
              type="button"
              data-testid="format-highlight"
              className="selection-toolbar-btn"
              title="高亮 (Cmd+Shift+H)"
              onMouseDown={runToolbarAction(() => viewRef.current && toggleWrapSelection(viewRef.current, '=='))}
            >
              ==
            </button>
            <button
              type="button"
              data-testid="format-heading"
              className="selection-toolbar-btn"
              title="二级标题 (Cmd+2)"
              onMouseDown={runToolbarAction(() => viewRef.current && toggleHeadingLevel(viewRef.current, 2))}
            >
              H2
            </button>
            <button
              type="button"
              data-testid="format-link"
              className="selection-toolbar-btn"
              title="插入或编辑链接 (⌥⌘K)"
              onMouseDown={runToolbarAction(() => viewRef.current && editLink(viewRef.current, onEditLink))}
            >
              链接
            </button>
          </div>
        )}

        {wikiSuggest && (
          <div
            className="wiki-suggest-menu"
            data-testid="wiki-suggest-menu"
            style={{ top: `${wikiSuggest.top}px`, left: `${wikiSuggest.left}px` }}
          >
            <div className="slash-menu-header">{note === null ? '链接到文档 · 输入 # 选择标题' : '链接到标题'}</div>
            {filteredWikiCandidates.length > 0 ? (
              filteredWikiCandidates.map((candidate, idx) => (
                <button
                  key={`${candidate.target}-${idx}`}
                  type="button"
                  data-testid={`wiki-suggest-${idx}`}
                  className={`slash-menu-item ${idx === wikiSelectedIdx ? 'active' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyWikiSuggestion(candidate);
                  }}
                >
                  <span className="slash-menu-label">{candidate.label}</span>
                  {candidate.path && <span className="slash-menu-description">{candidate.path}</span>}
                </button>
              ))
            ) : (
              <div className="slash-menu-empty">{note === null ? '没有匹配的文档' : '没有匹配的标题'}</div>
            )}
          </div>
        )}
      </div>
    );
  })
);

MarkdownEditor.displayName = 'MarkdownEditor';

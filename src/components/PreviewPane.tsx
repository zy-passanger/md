import { mountDiagram } from '../utils/diagramSvg';
import type { Paste } from '../utils/paste';
import { Icon, labelTool } from './Icon';
import { linkDestination, type LinkDraft } from '../utils/linkEditing';
import { convertHtmlToMarkdown, isLikelyUrl, richClipboardTable, shouldConvertHtmlClipboard } from '../utils/htmlToMarkdown';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PreviewRenderer } from '../utils/markdown';
import type { MermaidAPI, SlashCommand } from '../types/editor';
import {
  buildMermaidErrorHtml,
  buildMermaidFallbackSvg,
  ensureKatexLoaded,
  ensureMermaidLoaded,
  highlightCodeToHtml,
  isMermaidRenderCompatibilityError,
  renderMarkdownDocument,
  normalizeCodeLang,
} from '../utils/markdown';
import { CODE_LANGUAGE_OPTIONS, formatCodeByLanguage } from '../utils/codeFormatter';
import { spreadsheetMarkdown } from '../utils/spreadsheet';
import { rememberPreviewSource, rememberTableSource, serializePreviewDomToMarkdown } from '../utils/previewSerializer';
import { slashCommands } from '../utils/session';
import {
  PreviewBlockOverlays,
  type BlockHandleState,
  type InlinePopoverState,
  type TableToolbarState,
} from './PreviewBlockOverlays';

// Module-level LRU cache for rendered Mermaid SVGs so edits outside diagrams never flicker
const MAX_MERMAID_SVG_CACHE = 50;
const mermaidSvgCache = new Map<string, string>();

const getCachedMermaidSvg = (source: string): string | undefined => {
  const hit = mermaidSvgCache.get(source);
  if (hit !== undefined) {
    mermaidSvgCache.delete(source);
    mermaidSvgCache.set(source, hit);
  }
  return hit;
};

const setCachedMermaidSvg = (source: string, svg: string) => {
  if (mermaidSvgCache.has(source)) {
    mermaidSvgCache.delete(source);
  } else if (mermaidSvgCache.size >= MAX_MERMAID_SVG_CACHE) {
    const oldestKey = mermaidSvgCache.keys().next().value;
    if (oldestKey !== undefined) mermaidSvgCache.delete(oldestKey);
  }
  mermaidSvgCache.set(source, svg);
};

const CALLOUT_OPTIONS = [
  { id: 'NOTE', label: '说明' },
  { id: 'TIP', label: '提示' },
  { id: 'IMPORTANT', label: '重要' },
  { id: 'WARNING', label: '注意' },
  { id: 'CAUTION', label: '警示' },
] as const;

const CALLOUT_DEFAULT_TITLES: Record<string, string> = {
  NOTE: '说明',
  TIP: '提示',
  IMPORTANT: '重要',
  WARNING: '注意',
  CAUTION: '警示',
};

const cardKey = (pre: HTMLElement) => pre.dataset.codeLang + '\0' + pre.querySelector('code')?.textContent;
const isCard = (node: ChildNode) => node.nodeName === 'PRE' && (node as HTMLElement).hasAttribute('data-code-lang');

// Use the prefix and suffix to keep the existing layout. A code card has
// extra controls, so compare its actual source text instead of its markup.
function updatePreview(root: HTMLElement, html: PreviewRenderer, incremental: boolean) {
  const previous = incremental ? Array.from(root.querySelectorAll<HTMLElement>('pre[data-code-lang]')) : [];
  const target = incremental && (root.childElementCount >= 200 || previous.length)
    ? document.createElement('div') : root;
  if (typeof html === 'function') html(target);
  else target.innerHTML = html;
  if (target === root) return;
  const cards = new Map<HTMLElement, HTMLElement>();
  if (previous.length) {
    const fresh = Array.from(target.querySelectorAll<HTMLElement>('pre[data-code-lang]'));
    const keys = new Map<string, HTMLElement[]>();
    for (let i = previous.length - 1; i >= 0; i--) {
      const key = cardKey(previous[i]);
      if (!keys.has(key)) keys.set(key, []);
      keys.get(key)!.push(previous[i]);
    }
    fresh.forEach((pre, i) => {
      const reused = keys.get(cardKey(pre))?.pop();
      if (reused) {
        cards.set(pre, reused);
        for (const name of ['data-source-line', 'data-source-end']) {
          if (reused.getAttribute(name) !== pre.getAttribute(name)) {
            reused.setAttribute(name, pre.getAttribute(name)!);
          }
        }
      } else if (previous.length === fresh.length) {
        // An edit inside the block invalidates the colors but not the view controls.
        for (const name of ['code-wrapped', 'show-code-lines', 'code-collapsed']) {
          if (previous[i].classList.contains(name)) pre.classList.add(name);
        }
      }
    });
  }
  const old = root.childNodes, fresh = target.childNodes;
  let start = 0, last = old.length, end = fresh.length;
  const equal = (a: ChildNode, b: ChildNode) => isCard(b) ? cards.get(b as HTMLElement) === a : a.isEqualNode(b) &&
    (a.nodeType !== 1 || !(a as Element).matches('input,select,textarea,.contains-task-list'));
  while (start < last && start < end && equal(old[start], fresh[start])) start++;
  while (last > start && end > start && equal(old[last - 1], fresh[end - 1])) {
    last--;
    end--;
  }
  const after = old[last] ?? null;
  const replacement = document.createDocumentFragment();
  let node: ChildNode | null = fresh[start] ?? null;
  for (let i = start; node && i < end; i++) {
    const sibling: ChildNode | null = node.nextSibling;
    replacement.appendChild(node);
    node = sibling;
  }
  node = old[start] ?? null;
  while (node && node !== after) {
    const sibling: ChildNode | null = node.nextSibling;
    root.removeChild(node);
    node = sibling;
  }
  for (const [pre, reused] of cards) {
    if (replacement.contains(pre)) pre.replaceWith(reused);
  }
  root.insertBefore(replacement, after);
}

export interface PreviewPaneHandle {
  capturePaste: (path: string | null) => ((paste: Paste) => boolean) | undefined;
  focus: () => void;
  saveSelection: () => void;
  pendingMarkdown: () => string | undefined;
  cutSelection: () => string;
  selectAll: () => void;
  insertPlainText: (text: string) => void;
  editAnchor: (anchor: HTMLAnchorElement) => void;
  applyFormat: (kind: 'bold' | 'italic' | 'code' | 'highlight' | 'strike' | 'h2' | 'h3' | 'link') => void;
  insertCodeBlock: (lang?: string, initialCode?: string) => void;
  insertQuickTable: () => void;
  insertCallout: (kind?: 'NOTE' | 'TIP' | 'WARNING') => void;
  insertSnippet: (snippet: string) => void;
  formatActiveCodeBlock: () => boolean;
}

interface PreviewPaneProps {
  fileId: string;
  markdownContent: string;
  pending?: boolean;
  previewPaneRef: React.RefObject<HTMLDivElement | null>;
  previewRef: React.RefObject<HTMLDivElement | null>;
  renderedHtml: PreviewRenderer;
  pipMode: boolean;
  pipZoom: number;
  editable: boolean;
  mermaidRef: React.MutableRefObject<MermaidAPI | null>;
  mermaidInitRef: React.MutableRefObject<boolean>;
  onToggleEditable?: () => void;
  onEditLink: (draft: LinkDraft) => void;
  onDirectEdit?: (nextMarkdown: string) => void;
  onOpenMermaidStudio?: (source: string, element: HTMLElement) => void;
  onPasteImage?: (items: DataTransferItemList, preview: true) => boolean;
  onDropFiles?: (files: FileList, preview: true) => boolean;
  onScroll: () => void;
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  onChange: (e: React.FormEvent<HTMLDivElement>) => void;
  onDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  onContextMenu?: (payload: { x: number; y: number; hasSelection: boolean; selectedText: string }) => void;
}

type PreviewToolbarState = {
  visible: boolean;
  top: number;
  left: number;
};

type PreviewSlashState = {
  node: Text;
  startOffset: number;
  endOffset: number;
  query: string;
  top: number;
  left: number;
};

const isAtomicBlock = (el: Element | null | undefined): boolean => {
  if (!el) return false;
  return (
    el.classList.contains('preview-code-card') ||
    el.classList.contains('preview-callout-card') ||
    el.classList.contains('mermaid-block') ||
    el.classList.contains('katex-block') ||
    el.classList.contains('front-matter') ||
    el.getAttribute('data-inline-toc') === 'true'
  );
};

const extractPreLanguage = (pre: HTMLElement): string => {
  const select = pre.querySelector<HTMLSelectElement>('select.code-lang-select');
  if (select) return normalizeCodeLang(select.value);
  const cls = `${pre.getAttribute('class') || ''} ${pre.querySelector('code')?.getAttribute('class') || ''}`;
  const match = cls.match(/(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i);
  return match ? normalizeCodeLang(match[1]) : '';
};

const setPreLanguageClass = (pre: HTMLElement, lang: string) => {
  Array.from(pre.classList).forEach((cls) => {
    if (cls.startsWith('language-') || cls.startsWith('lang-')) {
      pre.classList.remove(cls);
    }
  });
  pre.classList.add(`language-${lang || 'text'}`);
};

// A gutter counts logical lines. When code wraps, use the actual position
// of each newline (including text split by Prism spans) to skip visual rows.
const queuedGutters = new WeakSet<HTMLElement>();
function alignWrappedGutter(pre: HTMLElement) {
  if (queuedGutters.has(pre)) return;
  queuedGutters.add(pre);
  requestAnimationFrame(() => {
    queuedGutters.delete(pre);
    if (!pre.isConnected || !pre.matches('.code-wrapped.show-code-lines')) return;
    const code = pre.querySelector<HTMLElement>('.preview-code-body > code');
    const gutter = pre.querySelector<HTMLElement>('.code-line-gutter');
    if (!code || !gutter || !code.clientWidth) return;
    const style = getComputedStyle(code);
    const height = parseFloat(style.lineHeight);
    if (!height) return;
    const top = code.getBoundingClientRect().top + parseFloat(style.paddingTop);
    const count = Number(gutter.dataset.lines);
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let node: Node | null, label = '1', row = 0, line = 1;
    while (line < count && (node = walker.nextNode())) {
      const text = node.nodeValue ?? '';
      for (let n = text.indexOf('\n'); line < count && n >= 0; n = text.indexOf('\n', n + 1)) {
        range.setStart(node, n);
        range.setEnd(node, n + 1);
        const next = Math.max(row + 1, 1 + Math.round((range.getBoundingClientRect().top - top) / height));
        label += '\n'.repeat(next - row) + (++line);
        row = next;
      }
    }
    if (line === count && gutter.textContent !== label) gutter.textContent = label;
  });
}


const syncCodeCardMetrics = (pre: HTMLElement) => {
  const codeEl = pre.querySelector<HTMLElement>('.preview-code-body > code, code');
  if (!codeEl) return;
  const raw = (codeEl.textContent || '').replace(/\n$/, '');
  let lineCount = 1;
  for (let n = raw.indexOf('\n'); n !== -1; n = raw.indexOf('\n', n + 1)) lineCount++;

  const gutter = pre.querySelector<HTMLElement>('.code-line-gutter');
  if (gutter && pre.classList.contains('show-code-lines')) {
    const wrapped = pre.classList.contains('code-wrapped');
    if (gutter.dataset.lines !== String(lineCount) || gutter.dataset.wrapped !== String(wrapped)) {
      gutter.dataset.lines = String(lineCount);
      gutter.dataset.wrapped = String(wrapped);
      gutter.textContent = Array.from({ length: lineCount }, (_, idx) => String(idx + 1)).join('\n');
    }
    if (wrapped) alignWrappedGutter(pre);
  }

  const collapseFooter = pre.querySelector<HTMLButtonElement>('.code-collapse-footer');
  if (collapseFooter) {
    collapseFooter.textContent = `展开全部代码 (${lineCount} 行)`;
  }

  const collapseBtn = pre.querySelector<HTMLButtonElement>('[data-toggle-code-collapse]');
  if (collapseBtn) {
    const isCollapsed = pre.classList.contains('code-collapsed');
    collapseBtn.setAttribute('aria-expanded', String(!isCollapsed));
    labelTool(collapseBtn, isCollapsed ? 'expand' : 'collapse', isCollapsed ? '展开' : lineCount > 20 ? `折叠 (${lineCount})` : '折叠');
  }
};

const placeCaretInElement = (el: HTMLElement, atEnd = false) => {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(!atEnd);
  selection.removeAllRanges();
  selection.addRange(range);
};

const insertTextIntoCurrentSelection = (text: string): boolean => {
  if (typeof document.execCommand === 'function') {
    try {
      if (document.execCommand('insertText', false, text)) return true;
    } catch {
      // Fallback to DOM range insertion below (e.g. jsdom)
    }
  }
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const textNode = document.createTextNode(text);
  range.insertNode(textNode);
  range.setStartAfter(textNode);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
};

const isCaretAtStartOfElement = (range: Range, container: HTMLElement): boolean => {
  try {
    const preRange = document.createRange();
    preRange.selectNodeContents(container);
    preRange.setEnd(range.startContainer, range.startOffset);
    return preRange.toString().length === 0;
  } catch {
    return false;
  }
};

const isCaretAtEndOfElement = (range: Range, container: HTMLElement): boolean => {
  try {
    const postRange = document.createRange();
    postRange.selectNodeContents(container);
    postRange.setStart(range.endContainer, range.endOffset);
    return postRange.toString().length === 0;
  } catch {
    return false;
  }
};

const getTextBeforeCaretInElement = (range: Range, container: HTMLElement): string => {
  try {
    const preRange = document.createRange();
    preRange.selectNodeContents(container);
    preRange.setEnd(range.startContainer, range.startOffset);
    return preRange.toString();
  } catch {
    return '';
  }
};

const getTextAfterCaretInElement = (range: Range, container: HTMLElement): string => {
  try {
    const postRange = document.createRange();
    postRange.selectNodeContents(container);
    postRange.setStart(range.endContainer, range.endOffset);
    return postRange.toString();
  } catch {
    return '';
  }
};

const findTopLevelBlock = (node: Node, root: HTMLElement): HTMLElement | null => {
  let current: Node | null = node;
  while (current && current !== root) {
    if (current.parentNode === root && current.nodeType === Node.ELEMENT_NODE) {
      return current as HTMLElement;
    }
    current = current.parentNode;
  }
  return null;
};

const wrapSelectionWithTag = (tagName: 'code' | 'mark' | 'del') => {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  const selectedText = range.toString();
  if (!selectedText) return false;

  const ancestor = range.commonAncestorContainer;
  const parentEl = ancestor.nodeType === Node.ELEMENT_NODE ? (ancestor as HTMLElement) : ancestor.parentElement;
  const existingTag = parentEl?.closest(tagName);
  if (existingTag) {
    const textNode = document.createTextNode(existingTag.textContent || '');
    existingTag.replaceWith(textNode);
    const nextRange = document.createRange();
    nextRange.selectNodeContents(textNode);
    selection.removeAllRanges();
    selection.addRange(nextRange);
    return true;
  }

  const wrapper = document.createElement(tagName);
  wrapper.textContent = selectedText;
  range.deleteContents();
  range.insertNode(wrapper);
  const nextRange = document.createRange();
  nextRange.selectNodeContents(wrapper);
  selection.removeAllRanges();
  selection.addRange(nextRange);
  return true;
};

const isTextConvertibleBlock = (el: HTMLElement): boolean => {
  if (isAtomicBlock(el)) return false;
  const tag = el.tagName.toUpperCase();
  return ['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL'].includes(tag);
};

export const PreviewPane = React.memo(
  forwardRef<PreviewPaneHandle, PreviewPaneProps>(
    (
      {
        fileId,
        markdownContent,
        pending = false,
        previewPaneRef,
        previewRef,
        renderedHtml,
        pipMode,
        pipZoom,
        editable,
        mermaidRef,
        mermaidInitRef,
        onToggleEditable,
        onEditLink,
        onDirectEdit,
        onOpenMermaidStudio,
        onPasteImage,
        onDropFiles,
        onScroll,
        onClick,
        onChange,
        onDoubleClick,
        onContextMenu,
      },
      ref
    ) => {
      const mermaidSequenceRef = useRef(0);
      const isComposingRef = useRef(false);
      const syncTimerRef = useRef<number | null>(null);
      const lastEmittedMarkdownRef = useRef<string | null>(null);
      const lastAppliedHtmlRef = useRef<PreviewRenderer | null>(null);
      const lastAppliedSource = useRef<string | null>(null);
      const skippedHtmlSyncRef = useRef(false);
      const lastFileIdRef = useRef<string>(fileId);
      const latestMarkdownRef = useRef<string>(markdownContent);
      const savedRangeRef = useRef<Range | null>(null);
      const draggedBlockRef = useRef<HTMLElement | null>(null);
      const dropTargetRef = useRef<{ block: HTMLElement; position: 'before' | 'after' } | null>(null);
      const hoveredBlockRef = useRef<HTMLElement | null>(null);
      latestMarkdownRef.current = markdownContent;

      const [formatToolbar, setFormatToolbar] = useState<PreviewToolbarState>({
        visible: false,
        top: 0,
        left: 0,
      });
      const [previewSlashMenu, setPreviewSlashMenu] = useState<PreviewSlashState | null>(null);
      const [selectedPreviewSlashIndex, setSelectedPreviewSlashIndex] = useState(0);
      const [tableToolbar, setTableToolbar] = useState<TableToolbarState | null>(null);
      const [blockHandle, setBlockHandle] = useState<BlockHandleState | null>(null);
      const [blockMenuOpen, setBlockMenuOpen] = useState(false);
      const [dropIndicatorTop, setDropIndicatorTop] = useState<number | null>(null);
      const [inlinePopover, setInlinePopover] = useState<InlinePopoverState>(null);

      const isActuallyEditable = editable && !pipMode;
      const isActuallyEditableRef = useRef(isActuallyEditable);
      isActuallyEditableRef.current = isActuallyEditable;

      const filteredPreviewSlashCommands = useMemo(() => {
        if (!previewSlashMenu) return [] as SlashCommand[];
        const query = previewSlashMenu.query.trim().toLowerCase();
        if (!query) return slashCommands;
        return slashCommands.filter(
          (command) =>
            command.label.toLowerCase().includes(query) ||
            command.description.toLowerCase().includes(query) ||
            command.keywords.some((keyword) => keyword.toLowerCase().includes(query))
        );
      }, [previewSlashMenu]);

      const flushPreviewToMarkdown = useCallback(
        (force = false, allowRerender = false) => {
          if (!onDirectEdit || !previewRef.current) return;
          if (!force && !isActuallyEditableRef.current) return;
          const nextMd = serializePreviewDomToMarkdown(previewRef.current, latestMarkdownRef.current);
          if (nextMd === latestMarkdownRef.current) return;
          lastEmittedMarkdownRef.current = allowRerender ? null : nextMd;
          onDirectEdit(nextMd);
        },
        [onDirectEdit, previewRef]
      );

      const schedulePreviewSync = useCallback(() => {
        if (!isActuallyEditableRef.current || isComposingRef.current) return;
        if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = window.setTimeout(() => {
          syncTimerRef.current = null;
          flushPreviewToMarkdown();
        }, 120);
      }, [flushPreviewToMarkdown]);

      const handleCodeLangChange = useCallback(
        (pre: HTMLElement, rawNextLang: string) => {
          const nextLang = normalizeCodeLang(rawNextLang);
          setPreLanguageClass(pre, nextLang);
          if (pre.dataset.codeLang) pre.dataset.codeLang = nextLang || 'text';
          const codeEl = pre.querySelector<HTMLElement>('.preview-code-body > code, code');
          if (codeEl) {
            const rawCode = codeEl.textContent || '';
            codeEl.innerHTML = highlightCodeToHtml(rawCode, nextLang);
          }
          syncCodeCardMetrics(pre);
          flushPreviewToMarkdown(true);
        },
        [flushPreviewToMarkdown]
      );

      const handleCodeLangChangeRef = useRef(handleCodeLangChange);
      handleCodeLangChangeRef.current = handleCodeLangChange;

      const handleCalloutTypeChange = useCallback(
        (bq: HTMLElement, nextType: string) => {
          const upper = nextType.toUpperCase();
          const lower = upper.toLowerCase();
          Array.from(bq.classList).forEach((cls) => {
            if (cls.startsWith('callout-') && cls !== 'callout-title' && cls !== 'callout-body') {
              bq.classList.remove(cls);
            }
          });
          bq.classList.add(`callout-${lower}`);
          bq.setAttribute('data-callout-type', upper);

          const titleSpan = bq.querySelector<HTMLElement>('.callout-title-text');
          if (titleSpan && titleSpan.getAttribute('data-is-default') === 'true') {
            titleSpan.textContent = CALLOUT_DEFAULT_TITLES[upper] ?? '说明';
          }
          flushPreviewToMarkdown(true);
        },
        [flushPreviewToMarkdown]
      );

      const handleCalloutTypeChangeRef = useRef(handleCalloutTypeChange);
      handleCalloutTypeChangeRef.current = handleCalloutTypeChange;

      const decoratePreElement = useCallback((pre: HTMLElement) => {
        if (pre.classList.contains('mermaid-error-code')) return;
        if (pre.querySelector('.mermaid, .mermaid-block')) return;
        const codeEl = pre.querySelector<HTMLElement>('code');
        if (!codeEl) return;
        if (pre.dataset.codeLang && !pre.classList.contains('preview-code-card')) {
          const lang = normalizeCodeLang(pre.dataset.codeLang);
          if (lang) codeEl.innerHTML = highlightCodeToHtml(codeEl.textContent || '', lang);
        }

        pre.classList.add('preview-code-card', 'has-code-copy');
        pre.setAttribute('contenteditable', 'false');
        codeEl.setAttribute('contenteditable', isActuallyEditableRef.current ? 'true' : 'false');
        codeEl.setAttribute('spellcheck', 'false');

        // Wrap `<code>` inside `.preview-code-body` alongside a `.code-line-gutter`
        if (!pre.querySelector('.preview-code-body')) {
          const body = document.createElement('div');
          body.className = 'preview-code-body';

          const gutter = document.createElement('div');
          gutter.className = 'code-line-gutter';
          gutter.setAttribute('contenteditable', 'false');
          gutter.setAttribute('aria-hidden', 'true');

          codeEl.parentNode?.insertBefore(body, codeEl);
          body.appendChild(gutter);
          body.appendChild(codeEl);
        }

        if (!pre.querySelector('.preview-code-header')) {
          const currentLang = extractPreLanguage(pre);
          setPreLanguageClass(pre, currentLang);

          const header = document.createElement('div');
          header.className = 'preview-code-header';
          header.setAttribute('contenteditable', 'false');

          const select = document.createElement('select');
          select.className = 'code-lang-select';
          select.setAttribute('data-testid', 'preview-code-lang-select');
          select.setAttribute('aria-label', '代码块语言');

          let hasMatchedOption = false;
          CODE_LANGUAGE_OPTIONS.forEach((opt) => {
            const optionEl = document.createElement('option');
            optionEl.value = opt.id;
            optionEl.textContent = opt.label;
            if (opt.id === currentLang) hasMatchedOption = true;
            select.appendChild(optionEl);
          });
          if (currentLang && !hasMatchedOption) {
            const customOpt = document.createElement('option');
            customOpt.value = currentLang;
            customOpt.textContent = currentLang.toUpperCase();
            select.appendChild(customOpt);
          }
          select.value = currentLang;

          select.addEventListener('change', (event) => {
            event.stopPropagation();
            handleCodeLangChangeRef.current(pre, select.value);
          });
          select.addEventListener('mousedown', (event) => event.stopPropagation());
          select.addEventListener('click', (event) => event.stopPropagation());

          const actions = document.createElement('div');
          actions.className = 'code-block-actions';
          actions.setAttribute('contenteditable', 'false');

          const formatBtn = document.createElement('button');
          formatBtn.type = 'button';
          formatBtn.className = 'code-copy-btn code-card-btn';
          formatBtn.setAttribute('data-format-code', 'true');
          formatBtn.setAttribute('data-testid', 'code-format-btn');
          formatBtn.title = '一键格式化当前代码块';
          labelTool(formatBtn, 'format', '格式化');

          const linesBtn = document.createElement('button');
          linesBtn.type = 'button';
          linesBtn.className = 'code-copy-btn code-card-btn';
          linesBtn.setAttribute('data-toggle-code-lines', 'true');
          linesBtn.setAttribute('data-testid', 'code-lines-btn');
          linesBtn.title = '显示 / 隐藏代码行号';
          labelTool(linesBtn, 'lines', '行号');

          const collapseBtn = document.createElement('button');
          collapseBtn.type = 'button';
          collapseBtn.className = 'code-copy-btn code-card-btn';
          collapseBtn.setAttribute('data-toggle-code-collapse', 'true');
          collapseBtn.setAttribute('data-testid', 'code-collapse-btn');
          collapseBtn.title = '折叠 / 展开代码块';
          labelTool(collapseBtn, 'collapse', '折叠');

          const wrapBtn = document.createElement('button');
          wrapBtn.type = 'button';
          wrapBtn.className = 'code-copy-btn code-card-btn';
          wrapBtn.setAttribute('data-toggle-code-wrap', 'true');
          wrapBtn.setAttribute('data-testid', 'code-wrap-btn');
          wrapBtn.title = '切换自动换行';
          labelTool(wrapBtn, 'wrap', pre.classList.contains('code-wrapped') ? '滚动' : '换行');
          wrapBtn.setAttribute('aria-pressed', String(pre.classList.contains('code-wrapped')));
          linesBtn.setAttribute('aria-pressed', String(pre.classList.contains('show-code-lines')));
          linesBtn.classList.toggle('is-active', pre.classList.contains('show-code-lines'));

          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'code-copy-btn code-card-btn';
          copyBtn.setAttribute('data-copy-code', 'true');
          copyBtn.setAttribute('data-testid', 'code-copy-btn');
          labelTool(copyBtn, 'copy', '复制');

          const deleteBtn = document.createElement('button');
          deleteBtn.type = 'button';
          deleteBtn.className = 'code-copy-btn code-card-btn code-delete-btn';
          deleteBtn.setAttribute('data-delete-code-card', 'true');
          deleteBtn.setAttribute('data-testid', 'code-delete-btn');
          deleteBtn.title = '删除代码块';
          labelTool(deleteBtn, 'trash', '删除代码块');

          actions.appendChild(formatBtn);
          actions.appendChild(linesBtn);
          actions.appendChild(collapseBtn);
          actions.appendChild(wrapBtn);
          actions.appendChild(copyBtn);
          actions.appendChild(deleteBtn);

          header.appendChild(select);
          header.appendChild(actions);
          pre.insertBefore(header, pre.firstChild);
        }

        if (!pre.querySelector('.code-collapse-footer')) {
          const footerBtn = document.createElement('button');
          footerBtn.type = 'button';
          footerBtn.className = 'code-collapse-footer';
          footerBtn.setAttribute('contenteditable', 'false');
          footerBtn.setAttribute('data-toggle-code-collapse', 'true');
          footerBtn.textContent = '展开全部代码';
          pre.appendChild(footerBtn);
        }

        syncCodeCardMetrics(pre);
      }, []);

      const decorateCalloutElement = useCallback((bq: HTMLElement) => {
        const rawType = (bq.getAttribute('data-callout-type') || '').toUpperCase();
        if (!rawType) return;
        bq.classList.add('preview-callout-card');
        bq.setAttribute('contenteditable', 'false');

        if (!bq.querySelector('.callout-body')) {
          const bodyWrap = document.createElement('div');
          bodyWrap.className = 'callout-body';
          bodyWrap.setAttribute('contenteditable', isActuallyEditableRef.current ? 'true' : 'false');
          const childrenToMove = Array.from(bq.childNodes).filter(
            (n) => !(n.nodeType === Node.ELEMENT_NODE && (n as Element).classList.contains('callout-title'))
          );
          childrenToMove.forEach((child) => bodyWrap.appendChild(child));
          if (bodyWrap.childNodes.length === 0) {
            const p = document.createElement('p');
            p.innerHTML = '<br>';
            bodyWrap.appendChild(p);
          }
          bq.appendChild(bodyWrap);
        }

        const existingHeader = bq.querySelector<HTMLElement>('.callout-title');
        if (existingHeader && !existingHeader.querySelector('select.callout-type-select')) {
          const customTitle = (bq.getAttribute('data-callout-title') || '').trim();
          const defaultTitle = CALLOUT_DEFAULT_TITLES[rawType] ?? '说明';
          existingHeader.innerHTML = '';
          existingHeader.setAttribute('contenteditable', 'false');

          const leftGroup = document.createElement('div');
          leftGroup.className = 'callout-header-left';

          const select = document.createElement('select');
          select.className = 'callout-type-select';
          select.setAttribute('data-testid', 'preview-callout-type-select');
          select.setAttribute('aria-label', '提示块类型');
          CALLOUT_OPTIONS.forEach((opt) => {
            const optEl = document.createElement('option');
            optEl.value = opt.id;
            optEl.textContent = opt.label;
            select.appendChild(optEl);
          });
          select.value = CALLOUT_OPTIONS.some((o) => o.id === rawType) ? rawType : 'NOTE';
          select.addEventListener('change', (e) => {
            e.stopPropagation();
            handleCalloutTypeChangeRef.current(bq, select.value);
          });
          select.addEventListener('mousedown', (e) => e.stopPropagation());
          select.addEventListener('click', (e) => e.stopPropagation());

          const titleSpan = document.createElement('span');
          titleSpan.className = 'callout-title-text';
          titleSpan.setAttribute('data-testid', 'preview-callout-title');
          titleSpan.setAttribute('contenteditable', isActuallyEditableRef.current ? 'true' : 'false');
          titleSpan.setAttribute('spellcheck', 'false');
          titleSpan.textContent = customTitle || defaultTitle;
          if (!customTitle) titleSpan.setAttribute('data-is-default', 'true');
          titleSpan.addEventListener('input', () => {
            titleSpan.removeAttribute('data-is-default');
            bq.setAttribute('data-callout-title', (titleSpan.textContent || '').trim());
          });

          leftGroup.appendChild(select);
          leftGroup.appendChild(titleSpan);

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'callout-delete-btn';
          delBtn.setAttribute('data-delete-callout-card', 'true');
          delBtn.setAttribute('data-testid', 'callout-delete-btn');
          delBtn.title = '删除提示块';
          delBtn.textContent = '×';

          existingHeader.appendChild(leftGroup);
          existingHeader.appendChild(delBtn);
        }
      }, []);

      const formatPreCodeBlock = useCallback(
        (pre: HTMLElement, triggerBtn?: HTMLButtonElement | null): boolean => {
          const codeEl = pre.querySelector<HTMLElement>('.preview-code-body > code, code');
          if (!codeEl) return false;
          const lang = extractPreLanguage(pre);
          const rawCode = codeEl.textContent || '';
          const res = formatCodeByLanguage(rawCode, lang);
          const btn = triggerBtn ?? pre.querySelector<HTMLButtonElement>('[data-format-code]');

          if (res.ok) {
            codeEl.innerHTML = highlightCodeToHtml(res.formatted, lang);
            syncCodeCardMetrics(pre);
            if (btn) {
              labelTool(btn, 'check', '已格式化');
              btn.classList.add('copied');
              btn.classList.remove('is-error');
              btn.title = '一键格式化当前代码块';
              window.setTimeout(() => {
                labelTool(btn, 'format', '格式化');
                btn.classList.remove('copied');
              }, 1500);
            }
            flushPreviewToMarkdown(true);
            return true;
          }

          if (btn) {
            labelTool(btn, 'close', '语法有误');
            btn.title = res.message || '语法有误';
            btn.classList.add('is-error');
            btn.classList.remove('copied');
            window.setTimeout(() => {
              labelTool(btn, 'format', '格式化');
              btn.classList.remove('is-error');
            }, 2200);
          }
          return false;
        },
        [flushPreviewToMarkdown]
      );

      // Synchronously apply renderedHtml to DOM UNLESS this update originated from live typing inside Preview
      useLayoutEffect(() => {
        const previewEl = previewRef.current;
        if (!previewEl) return;

        const fileChanged = lastFileIdRef.current !== fileId;
        lastFileIdRef.current = fileId;

        if (!fileChanged && lastEmittedMarkdownRef.current !== null && markdownContent === lastEmittedMarkdownRef.current) {
          lastAppliedHtmlRef.current = renderedHtml;
          skippedHtmlSyncRef.current = true;
          return;
        }

        if (!fileChanged && lastAppliedHtmlRef.current === renderedHtml && lastAppliedSource.current === markdownContent) {
          skippedHtmlSyncRef.current = true;
          return;
        }

        if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
        const incremental = !fileChanged && lastEmittedMarkdownRef.current === null;
        skippedHtmlSyncRef.current = false;
        lastEmittedMarkdownRef.current = null;
        lastAppliedHtmlRef.current = renderedHtml;
        lastAppliedSource.current = markdownContent;
        updatePreview(previewEl, renderedHtml, incremental);
      }, [fileId, markdownContent, previewRef, renderedHtml]);

      // Post-render preview decorations: Mermaid toolbars + Atomic Code Cards + Atomic Callout Cards
      useEffect(() => {
        if (skippedHtmlSyncRef.current) return;
        const previewElement = previewRef.current;
        if (!previewElement) return;

        previewElement
          .querySelectorAll('.front-matter, .footnotes, .footnotes-sep, .katex-block, .katex-inline, [data-inline-toc="true"]')
          .forEach((el) => {
            (el as HTMLElement).setAttribute('contenteditable', 'false');
          });

        const mermaidBlocks = Array.from(previewElement.querySelectorAll('.mermaid')) as HTMLElement[];
        mermaidBlocks.forEach((block, index) => {
          const source = block.getAttribute('data-source') || block.textContent || '';
          const wrapper = block.parentElement;
          if (!wrapper || wrapper.classList.contains('mermaid-block')) return;

          const container = document.createElement('div');
          container.className = 'mermaid-block';
          container.setAttribute('contenteditable', 'false');
          const lineAttr = block.getAttribute('data-source-line');
          if (lineAttr) container.setAttribute('data-source-line', lineAttr);
          const end = block.getAttribute('data-source-end');
          if (end) container.setAttribute('data-source-end', end);

          const toolbar = document.createElement('div');
          toolbar.className = 'mermaid-block-toolbar';

          const badge = document.createElement('span');
          badge.className = 'mermaid-block-label';
          badge.textContent = `图表 ${index + 1}`;

          const actions = document.createElement('div');
          actions.className = 'mermaid-block-actions';

          const editBtn = document.createElement('button');
          editBtn.className = 'mermaid-export-btn';
          editBtn.type = 'button';
          editBtn.textContent = '编辑';
          editBtn.setAttribute('data-edit-mermaid', 'true');
          editBtn.setAttribute('data-testid', 'mermaid-edit-btn');

          const zoomBtn = document.createElement('button');
          zoomBtn.className = 'mermaid-export-btn';
          zoomBtn.type = 'button';
          zoomBtn.textContent = '放大';
          zoomBtn.setAttribute('data-zoom-mermaid', 'true');
          zoomBtn.setAttribute('data-testid', 'mermaid-zoom-btn');

          const button = document.createElement('button');
          button.className = 'mermaid-export-btn';
          button.type = 'button';
          button.textContent = '导出 SVG';
          button.setAttribute('data-export-mermaid', 'true');
          button.setAttribute('data-source', source);
          block.setAttribute('data-source', source);

          actions.appendChild(editBtn);
          actions.appendChild(zoomBtn);
          actions.appendChild(button);
          toolbar.appendChild(badge);
          toolbar.appendChild(actions);
          wrapper.insertBefore(container, block);
          container.appendChild(toolbar);
          container.appendChild(block);
        });

        const preBlocks = Array.from(previewElement.querySelectorAll('pre')) as HTMLElement[];
        preBlocks.forEach((pre) => {
          if (!pre.classList.contains('preview-code-card')) decoratePreElement(pre);
        });

        const calloutBlocks = Array.from(
          previewElement.querySelectorAll<HTMLElement>('blockquote.callout[data-callout-type]')
        );
        calloutBlocks.forEach((bq) => decorateCalloutElement(bq));
        rememberPreviewSource(previewElement, latestMarkdownRef.current);
      }, [decorateCalloutElement, decoratePreElement, fileId, previewRef, renderedHtml]);

      // Keep inner editable hosts (`code`, `.callout-body`, `.callout-title-text`) synced when toggling Direct Edit
      useEffect(() => {
        const previewElement = previewRef.current;
        if (!previewElement) return;
        const flag = isActuallyEditable ? 'true' : 'false';
        previewElement
          .querySelectorAll<HTMLElement>(
            'pre.preview-code-card code, blockquote.preview-callout-card .callout-body, blockquote.preview-callout-card .callout-title-text'
          )
          .forEach((el) => {
            el.setAttribute('contenteditable', flag);
          });
        previewElement.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>(
          '.task-list-item-checkbox, .code-lang-select, .callout-type-select, [data-format-code], [data-delete-code-card], [data-delete-callout-card], [data-edit-mermaid]'
        ).forEach((control) => { control.disabled = !isActuallyEditable; });
        if (!isActuallyEditable) {
          setInlinePopover(null);
          setPreviewSlashMenu(null);
          setTableToolbar(null);
          setBlockHandle(null);
          setBlockMenuOpen(false);
        }
      }, [isActuallyEditable, fileId, previewRef, renderedHtml]);

      useEffect(() => {
        const root = previewRef.current;
        if (!root || typeof ResizeObserver === 'undefined') return;
        let previousWidth = -1;
        const observer = new ResizeObserver(([entry]) => {
          if (!entry || entry.contentRect.width === previousWidth) return;
          previousWidth = entry.contentRect.width;
          root.querySelectorAll<HTMLElement>('pre.code-wrapped.show-code-lines').forEach(alignWrappedGutter);
        });
        observer.observe(root);
        return () => observer.disconnect();
      }, [previewRef]);

      // Render Mermaid blocks with LRU SVG caching
      useEffect(() => {
        if (skippedHtmlSyncRef.current) return;
        const previewElement = previewRef.current;
        if (!previewElement) return;

        const mermaidNodes = Array.from(previewElement.querySelectorAll('.mermaid'));
        if (mermaidNodes.length === 0) return;

        let cancelled = false;

        const renderMermaid = async () => {
          const pendingNodes: Array<{ element: HTMLElement; source: string }> = [];

          for (const node of mermaidNodes) {
            const element = node as HTMLElement;
            const source = element.getAttribute('data-source') || element.textContent || '';
            const cachedSvg = getCachedMermaidSvg(source);
            if (cachedSvg) {
              mountDiagram(element, cachedSvg);
              element.classList.remove('mermaid-error');
              continue;
            }
            pendingNodes.push({ element, source });
          }

          if (pendingNodes.length === 0) return;
          const mermaid = await ensureMermaidLoaded(mermaidRef, mermaidInitRef);

          for (const { element, source } of pendingNodes) {
            if (cancelled) return;
            const cached = getCachedMermaidSvg(source);
            if (cached) {
              mountDiagram(element, cached);
              continue;
            }
            if (!element.id) {
              mermaidSequenceRef.current += 1;
              element.id = `mermaid-diagram-${mermaidSequenceRef.current}`;
            }

            try {
              await mermaid.parse(source, { suppressErrors: false });
              let svg = '';
              try {
                // Mermaid removes pre-existing DOM nodes matching its render id.
                const rendered = await mermaid.render(element.id + '-svg', source);
                svg = rendered.svg;
              } catch (renderError) {
                if (!isMermaidRenderCompatibilityError(renderError)) throw renderError;
                svg = buildMermaidFallbackSvg(source);
              }
              if (cancelled) return;
              setCachedMermaidSvg(source, svg);
              mountDiagram(element, svg);
              element.classList.remove('mermaid-error');
            } catch (error) {
              if (cancelled) return;
              element.classList.add('mermaid-error');
              element.innerHTML = buildMermaidErrorHtml(error, source);
              console.error('Mermaid render failed', error);
            }
          }
        };

        void renderMermaid();
        return () => {
          cancelled = true;
        };
      }, [fileId, mermaidInitRef, mermaidRef, previewRef, renderedHtml]);

      useEffect(() => {
        return () => {
          if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
        };
      }, []);

      const saveCurrentSelection = useCallback(() => {
        const previewEl = previewRef.current;
        const selection = window.getSelection();
        if (!previewEl || !selection || selection.rangeCount === 0) return;
        const range = selection.getRangeAt(0);
        if (previewEl.contains(range.commonAncestorContainer)) {
          savedRangeRef.current = range.cloneRange();
        }
      }, [previewRef]);

      const restoreSelectionOrEnd = useCallback((): Range | null => {
        const previewEl = previewRef.current;
        const selection = window.getSelection();
        if (!previewEl || !selection) return null;

        if (savedRangeRef.current && previewEl.contains(savedRangeRef.current.commonAncestorContainer)) {
          const restored = savedRangeRef.current.cloneRange();
          selection.removeAllRanges();
          selection.addRange(restored);
          return restored;
        }

        if (selection.rangeCount > 0 && previewEl.contains(selection.getRangeAt(0).commonAncestorContainer)) {
          return selection.getRangeAt(0);
        }

        const range = document.createRange();
        range.selectNodeContents(previewEl);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
        return range;
      }, [previewRef]);

      const insertBlockElementAtTarget = useCallback(
        (element: HTMLElement, targetBlock: HTMLElement | null, replaceEmptyTarget: boolean) => {
          const previewEl = previewRef.current;
          if (!previewEl) return;

          if (targetBlock && targetBlock.parentElement === previewEl) {
            if (replaceEmptyTarget) {
              targetBlock.replaceWith(element);
            } else {
              targetBlock.insertAdjacentElement('afterend', element);
            }
          } else {
            previewEl.appendChild(element);
          }

          if (!element.nextElementSibling || isAtomicBlock(element.nextElementSibling)) {
            const spacer = document.createElement('p');
            spacer.innerHTML = '<br>';
            element.insertAdjacentElement('afterend', spacer);
          }
        },
        [previewRef]
      );

      const getActiveInsertionTarget = useCallback((): { block: HTMLElement | null; isEmpty: boolean } => {
        const previewEl = previewRef.current;
        if (!previewEl) return { block: null, isEmpty: false };
        const range = restoreSelectionOrEnd();
        if (!range) return { block: null, isEmpty: false };
        const block = findTopLevelBlock(range.startContainer, previewEl);
        if (!block || isAtomicBlock(block)) return { block, isEmpty: false };
        const isEmpty = (block.textContent || '').trim() === '' && !block.querySelector('img');
        return { block, isEmpty };
      }, [previewRef, restoreSelectionOrEnd]);

      const insertCodeBlockInPreview = useCallback(
        (rawLang = '', initialCode = '', explicitTarget?: { block: HTMLElement | null; isEmpty: boolean }) => {
          const lang = normalizeCodeLang(rawLang);
          const pre = document.createElement('pre');
          setPreLanguageClass(pre, lang);
          const code = document.createElement('code');
          if (initialCode) {
            code.innerHTML = highlightCodeToHtml(initialCode, lang);
          } else {
            code.textContent = '';
          }
          pre.appendChild(code);
          decoratePreElement(pre);

          const target = explicitTarget ?? getActiveInsertionTarget();
          insertBlockElementAtTarget(pre, target.block, target.isEmpty);

          code.focus();
          placeCaretInElement(code, true);
          flushPreviewToMarkdown(true);
        },
        [decoratePreElement, flushPreviewToMarkdown, getActiveInsertionTarget, insertBlockElementAtTarget]
      );

      const insertQuickTableInPreview = useCallback(
        (explicitTarget?: { block: HTMLElement | null; isEmpty: boolean }) => {
          const table = document.createElement('table');
          table.innerHTML =
            '<thead><tr><th>列 1</th><th>列 2</th><th>列 3</th></tr></thead>' +
            '<tbody>' +
            '<tr><td>内容 1</td><td>内容 2</td><td>内容 3</td></tr>' +
            '<tr><td>内容 4</td><td>内容 5</td><td>内容 6</td></tr>' +
            '</tbody>';

          const target = explicitTarget ?? getActiveInsertionTarget();
          insertBlockElementAtTarget(table, target.block, target.isEmpty);

          const firstCell = table.querySelector<HTMLElement>('th, td');
          if (firstCell) placeCaretInElement(firstCell, true);
          flushPreviewToMarkdown(true);
        },
        [flushPreviewToMarkdown, getActiveInsertionTarget, insertBlockElementAtTarget]
      );

      const insertCalloutInPreview = useCallback(
        (kind: 'NOTE' | 'TIP' | 'WARNING' = 'NOTE', explicitTarget?: { block: HTMLElement | null; isEmpty: boolean }) => {
          const bq = document.createElement('blockquote');
          bq.className = `callout callout-${kind.toLowerCase()}`;
          bq.setAttribute('data-callout-type', kind);
          bq.setAttribute('data-callout-title', CALLOUT_DEFAULT_TITLES[kind] ?? '说明');
          bq.innerHTML = `<div class="callout-title"></div><p>在这里输入内容。</p>`;
          decorateCalloutElement(bq);

          const target = explicitTarget ?? getActiveInsertionTarget();
          insertBlockElementAtTarget(bq, target.block, target.isEmpty);

          const p = bq.querySelector<HTMLElement>('.callout-body p') ?? bq.querySelector<HTMLElement>('.callout-body');
          if (p) placeCaretInElement(p, true);
          flushPreviewToMarkdown(true);
        },
        [decorateCalloutElement, flushPreviewToMarkdown, getActiveInsertionTarget, insertBlockElementAtTarget]
      );

      const insertMarkdownSnippetInPreview = useCallback(
        (snippet: string, explicitTarget?: { block: HTMLElement | null; isEmpty: boolean }, needsRerender = false) => {
          const previewEl = previewRef.current;
          if (!previewEl) return;

          const rendered = renderMarkdownDocument(snippet, null).renderedHtml;
          const temp = document.createElement('div');
          temp.innerHTML = rendered;
          const nodes = Array.from(temp.children) as HTMLElement[];
          if (nodes.length === 0) return;

          const target = explicitTarget ?? getActiveInsertionTarget();
          const first = nodes[0];
          if (first.tagName === 'TABLE' && nodes.length === 1) rememberTableSource(first, snippet);
          insertBlockElementAtTarget(first, target.block, target.isEmpty);
          let cursor = first;
          for (let i = 1; i < nodes.length; i += 1) {
            cursor.insertAdjacentElement('afterend', nodes[i]);
            cursor = nodes[i];
          }

          nodes.forEach((node) => {
            if (node.tagName === 'PRE') decoratePreElement(node);
            if (node.matches('blockquote.callout[data-callout-type]')) decorateCalloutElement(node);
            node.querySelectorAll<HTMLElement>('pre').forEach((p) => decoratePreElement(p));
            node.querySelectorAll<HTMLElement>('blockquote.callout[data-callout-type]').forEach((b) => decorateCalloutElement(b));
          });

          const focusTarget = first.querySelector<HTMLElement>('p, li, code') ?? first;
          if (!isAtomicBlock(first)) {
            placeCaretInElement(focusTarget, true);
          }
          flushPreviewToMarkdown(true, needsRerender);
        },
        [
          decorateCalloutElement,
          decoratePreElement,
          flushPreviewToMarkdown,
          getActiveInsertionTarget,
          insertBlockElementAtTarget,
          previewRef,
        ]
      );

      // Compute active table micro-toolbar from current caret/cell
      const updateActiveTableToolbar = useCallback(
        (cellOverride?: HTMLTableCellElement | null) => {
          if (!isActuallyEditable || !previewRef.current || !previewPaneRef.current) {
            setTableToolbar(null);
            return;
          }
          let cell = cellOverride ?? null;
          if (!cell) {
            const selection = window.getSelection();
            const anchor = selection?.anchorNode;
            const anchorEl = anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor?.parentElement;
            cell = anchorEl?.closest<HTMLTableCellElement>('td, th') ?? null;
          }
          if (!cell || !previewRef.current.contains(cell)) {
            setTableToolbar(null);
            return;
          }
          const table = cell.closest('table');
          const row = cell.closest('tr');
          if (!table || !row) {
            setTableToolbar(null);
            return;
          }
          const allRows = Array.from(table.querySelectorAll('tr'));
          const rowIndex = allRows.indexOf(row);
          const rowCells = Array.from(row.children).filter((c) => c.tagName === 'TH' || c.tagName === 'TD');
          const colIndex = rowCells.indexOf(cell);
          const alignRaw = (cell.getAttribute('data-align') || cell.style?.textAlign || '').toLowerCase();
          const align =
            alignRaw === 'left' || alignRaw === 'center' || alignRaw === 'right' ? alignRaw : '';

          const tableRect = table.getBoundingClientRect();
          const paneRect = previewPaneRef.current.getBoundingClientRect();
          const hasRect = Boolean(tableRect && (tableRect.width > 0 || tableRect.height > 0));
          const top = hasRect
            ? Math.max(8, tableRect.top - paneRect.top + previewPaneRef.current.scrollTop - 36)
            : 40;
          const left = hasRect
            ? Math.max(12, Math.min(paneRect.width - 320, tableRect.left - paneRect.left))
            : 28;

          setTableToolbar({ table, rowIndex, colIndex, align, top, left });
        },
        [isActuallyEditable, previewPaneRef, previewRef]
      );

      const handleTableMicroAction = useCallback(
        (
          action:
            | 'add-row'
            | 'del-row'
            | 'add-col'
            | 'del-col'
            | 'align-left'
            | 'align-center'
            | 'align-right'
            | 'delete'
        ) => {
          if (!tableToolbar || !previewRef.current) return;
          const { table, rowIndex, colIndex } = tableToolbar;
          if (!previewRef.current.contains(table)) {
            setTableToolbar(null);
            return;
          }

          const allRows = Array.from(table.querySelectorAll('tr'));
          if (action === 'delete') {
            table.remove();
            if (previewRef.current.children.length === 0) {
              const p = document.createElement('p');
              p.innerHTML = '<br>';
              previewRef.current.appendChild(p);
            }
            setTableToolbar(null);
            flushPreviewToMarkdown(true);
            return;
          }

          if (action === 'add-row') {
            const refRow = allRows[Math.max(0, rowIndex)] ?? allRows[allRows.length - 1];
            const colCount = Math.max(1, refRow?.children.length || 3);
            const newRow = document.createElement('tr');
            for (let c = 0; c < colCount; c += 1) {
              const td = document.createElement('td');
              td.innerHTML = '<br>';
              const headerCell = allRows[0]?.children[c] as HTMLElement | undefined;
              const align = headerCell?.getAttribute('data-align') || headerCell?.style?.textAlign;
              if (align) {
                td.setAttribute('data-align', align);
                td.style.textAlign = align;
              }
              newRow.appendChild(td);
            }
            if (rowIndex === 0) {
              const tbody = table.querySelector('tbody') || table;
              if (tbody.firstElementChild) {
                tbody.insertBefore(newRow, tbody.firstElementChild);
              } else {
                tbody.appendChild(newRow);
              }
            } else if (refRow) {
              refRow.insertAdjacentElement('afterend', newRow);
            }
            const firstTd = newRow.querySelector<HTMLTableCellElement>('td');
            if (firstTd) {
              placeCaretInElement(firstTd, false);
              updateActiveTableToolbar(firstTd);
            }
            flushPreviewToMarkdown(true);
            return;
          }

          if (action === 'del-row') {
            if (allRows.length <= 2) return;
            const targetIdx = rowIndex === 0 ? allRows.length - 1 : rowIndex;
            const targetRow = allRows[targetIdx];
            targetRow?.remove();
            const remainingRows = Array.from(table.querySelectorAll('tr'));
            const nextCell = remainingRows[Math.min(targetIdx, remainingRows.length - 1)]?.children[
              Math.max(0, colIndex)
            ] as HTMLTableCellElement | undefined;
            if (nextCell) {
              placeCaretInElement(nextCell, false);
              updateActiveTableToolbar(nextCell);
            }
            flushPreviewToMarkdown(true);
            return;
          }

          if (action === 'add-col') {
            allRows.forEach((tr, rIdx) => {
              const cell = document.createElement(rIdx === 0 ? 'th' : 'td');
              cell.textContent = rIdx === 0 ? `列 ${tr.children.length + 1}` : '';
              const refCell = tr.children[colIndex];
              if (refCell) {
                refCell.insertAdjacentElement('afterend', cell);
              } else {
                tr.appendChild(cell);
              }
            });
            const newFocus = allRows[Math.max(0, rowIndex)]?.children[colIndex + 1] as HTMLTableCellElement | undefined;
            if (newFocus) {
              placeCaretInElement(newFocus, true);
              updateActiveTableToolbar(newFocus);
            }
            flushPreviewToMarkdown(true);
            return;
          }

          if (action === 'del-col') {
            const colCount = allRows[0]?.children.length ?? 0;
            if (colCount <= 1) return;
            allRows.forEach((tr) => {
              tr.children[colIndex]?.remove();
            });
            const nextFocus = allRows[Math.max(0, rowIndex)]?.children[
              Math.max(0, Math.min(colIndex, colCount - 2))
            ] as HTMLTableCellElement | undefined;
            if (nextFocus) {
              placeCaretInElement(nextFocus, false);
              updateActiveTableToolbar(nextFocus);
            }
            flushPreviewToMarkdown(true);
            return;
          }

          if (action === 'align-left' || action === 'align-center' || action === 'align-right') {
            const alignVal = action.replace('align-', '') as 'left' | 'center' | 'right';
            allRows.forEach((tr) => {
              const cell = tr.children[colIndex] as HTMLElement | undefined;
              if (!cell) return;
              cell.setAttribute('data-align', alignVal);
              cell.style.textAlign = alignVal;
            });
            setTableToolbar((prev) => (prev ? { ...prev, align: alignVal } : null));
            flushPreviewToMarkdown(true);
          }
        },
        [flushPreviewToMarkdown, previewRef, tableToolbar, updateActiveTableToolbar]
      );

      // Update floating WYSIWYG formatting toolbar when text is selected inside Preview
      const updatePreviewSelectionToolbar = useCallback(() => {
        updateActiveTableToolbar();
        if (!isActuallyEditable || !previewRef.current || !previewPaneRef.current) {
          setFormatToolbar((prev) => (prev.visible ? { visible: false, top: 0, left: 0 } : prev));
          return;
        }
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed || !selection.toString().trim()) {
          setFormatToolbar((prev) => (prev.visible ? { visible: false, top: 0, left: 0 } : prev));
          return;
        }
        const anchor = selection.anchorNode;
        if (!anchor || !previewRef.current.contains(anchor)) {
          setFormatToolbar((prev) => (prev.visible ? { visible: false, top: 0, left: 0 } : prev));
          return;
        }
        const anchorEl = anchor.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor.parentElement;
        if (anchorEl?.closest('pre.preview-code-card')) {
          setFormatToolbar((prev) => (prev.visible ? { visible: false, top: 0, left: 0 } : prev));
          return;
        }
        const range = selection.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        const paneRect = previewPaneRef.current.getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0)) return;
        const edge = Math.min(124, paneRect.width / 2);
        const above = rect.top - paneRect.top - 42;
        const y = above < 6 ? rect.bottom - paneRect.top + 6 : above;
        const top = previewPaneRef.current.scrollTop + Math.max(6, Math.min(paneRect.height - 42, y));
        const left = Math.max(edge, Math.min(paneRect.width - edge, rect.left - paneRect.left + rect.width / 2));
        setFormatToolbar({ visible: true, top, left });
      }, [isActuallyEditable, previewPaneRef, previewRef, updateActiveTableToolbar]);

      const editPreviewLink = useCallback((clicked?: HTMLAnchorElement, pastedUrl?: string) => {
        const root = previewRef.current;
        if (!isActuallyEditableRef.current || !root) return;
        if (!clicked) saveCurrentSelection();
        const range = clicked ? document.createRange() : restoreSelectionOrEnd()?.cloneRange();
        if (!range) return;
        if (clicked) range.selectNodeContents(clicked);
        const start = range.startContainer;
        const position = start.nodeType === Node.ELEMENT_NODE ? start as Element : start.parentElement;
        const anchor = clicked ?? position?.closest('a');
        if (position?.closest('[contenteditable="false"], pre, .footnotes, .katex') ||
            anchor?.hasAttribute('data-wiki-target') || !root.contains(range.commonAncestorContainer)) return;
        if (anchor) range.selectNodeContents(anchor);
        const label = range.toString();
        const url = anchor?.getAttribute('href') ?? '';
        if (!anchor && (range.cloneContents().querySelector('p,li,table,pre,h1,h2,h3,h4,h5,h6,a') || label.includes('\n'))) return;
        setFormatToolbar({ visible: false, top: 0, left: 0 });
        const draft: LinkDraft = { label, url, existing: !!anchor, apply: (href, nextLabel) => {
          if (!isActuallyEditableRef.current || !root.isConnected || !root.contains(start) ||
              !root.contains(range.commonAncestorContainer) || range.toString() !== label ||
              (anchor && (!root.contains(anchor) || anchor.getAttribute('href') !== url))) return false;
          if (!href && anchor) {
            anchor.replaceWith(...Array.from(anchor.childNodes));
          } else if (href) {
            const link = anchor ?? document.createElement('a');
            link.setAttribute('href', href);
            link.dataset.explicitLink = 'true';
            if (nextLabel !== label || !label) link.textContent = nextLabel;
            else if (!anchor) link.appendChild(range.cloneContents());
            if (!anchor) {
              range.deleteContents();
              range.insertNode(link);
            }
          }
          flushPreviewToMarkdown(true, true);
          return true;
        }};
        if (pastedUrl) return !!label.trim() && draft.apply(pastedUrl, label);
        onEditLink(draft);
      }, [flushPreviewToMarkdown, onEditLink, previewRef, restoreSelectionOrEnd, saveCurrentSelection]);

      const applyPreviewFormat = useCallback(
        (kind: 'bold' | 'italic' | 'code' | 'highlight' | 'strike' | 'h2' | 'h3' | 'link') => {
          if (!isActuallyEditable) return;
          if (kind === 'link') return editPreviewLink();
          restoreSelectionOrEnd();
          if (kind === 'bold') {
            document.execCommand('bold');
          } else if (kind === 'italic') {
            document.execCommand('italic');
          } else if (kind === 'code') {
            wrapSelectionWithTag('code');
          } else if (kind === 'highlight') {
            wrapSelectionWithTag('mark');
          } else if (kind === 'strike') {
            wrapSelectionWithTag('del');
          } else if (kind === 'h2') {
            document.execCommand('formatBlock', false, 'h2');
          } else if (kind === 'h3') {
            document.execCommand('formatBlock', false, 'h3');
          }
          flushPreviewToMarkdown(true);
          updatePreviewSelectionToolbar();
        },
        [editPreviewLink, flushPreviewToMarkdown, isActuallyEditable, restoreSelectionOrEnd, updatePreviewSelectionToolbar]
      );

      // Block drag handle tracking & actions
      const syncBlockHandleForElement = useCallback(
        (block: HTMLElement | null) => {
          if (!isActuallyEditable || !block || !previewRef.current || !previewPaneRef.current) {
            hoveredBlockRef.current = null;
            setBlockHandle(null);
            return;
          }
          if (block.classList.contains('front-matter')) {
            hoveredBlockRef.current = null;
            setBlockHandle(null);
            return;
          }
          hoveredBlockRef.current = block;
          const blockRect = block.getBoundingClientRect();
          const paneRect = previewPaneRef.current.getBoundingClientRect();
          const hasRect = Boolean(blockRect && (blockRect.width > 0 || blockRect.height > 0));
          const top = hasRect
            ? Math.max(8, blockRect.top - paneRect.top + previewPaneRef.current.scrollTop + 4)
            : 24;
          const left = hasRect
            ? Math.max(4, blockRect.left - paneRect.left - 24)
            : 6;

          const prevSib = block.previousElementSibling;
          const canMoveUp = Boolean(prevSib && !prevSib.classList.contains('front-matter'));
          const canMoveDown = Boolean(block.nextElementSibling);
          const flipUp = hasRect && paneRect.bottom - blockRect.top < 240;
          setBlockHandle({
            block,
            top,
            left,
            flipUp,
            isTextConvertible: isTextConvertibleBlock(block),
            canMoveUp,
            canMoveDown,
          });
        },
        [isActuallyEditable, previewPaneRef, previewRef]
      );

      const handlePaneMouseMove = useCallback(
        (event: React.MouseEvent<HTMLDivElement>) => {
          if (!isActuallyEditable || blockMenuOpen || draggedBlockRef.current || !previewRef.current) return;
          const target = event.target as HTMLElement | null;
          if (!target) return;
          if (target.closest('.preview-block-handle-wrap')) return;
          const topBlock = findTopLevelBlock(target, previewRef.current);
          if (topBlock === hoveredBlockRef.current) return;
          syncBlockHandleForElement(topBlock);
        },
        [blockMenuOpen, isActuallyEditable, previewRef, syncBlockHandleForElement]
      );

      const handleBlockDragStart = useCallback(
        (event: React.DragEvent<HTMLButtonElement>) => {
          if (!blockHandle) return;
          draggedBlockRef.current = blockHandle.block;
          blockHandle.block.classList.add('is-block-dragging');
          setBlockMenuOpen(false);
          event.dataTransfer.setData('text/md-preview-block', '1');
          event.dataTransfer.effectAllowed = 'move';
        },
        [blockHandle]
      );

      const handleBlockDragEnd = useCallback(() => {
        if (draggedBlockRef.current) {
          draggedBlockRef.current.classList.remove('is-block-dragging');
        }
        draggedBlockRef.current = null;
        dropTargetRef.current = null;
        setDropIndicatorTop(null);
      }, []);

      const handleBlockAction = useCallback(
        (
          action:
            | 'move-up'
            | 'move-down'
            | 'duplicate'
            | 'delete'
            | 'to-p'
            | 'to-h2'
            | 'to-h3'
            | 'to-quote'
            | 'to-todo'
        ) => {
          if (!blockHandle || !previewRef.current) return;
          const block = blockHandle.block;
          if (!previewRef.current.contains(block)) {
            setBlockMenuOpen(false);
            setBlockHandle(null);
            return;
          }

          if (action === 'move-up') {
            const prev = block.previousElementSibling;
            if (prev && !prev.classList.contains('front-matter')) {
              prev.before(block);
              flushPreviewToMarkdown(true);
            }
          } else if (action === 'move-down') {
            const next = block.nextElementSibling;
            if (next) {
              next.after(block);
              flushPreviewToMarkdown(true);
            }
          } else if (action === 'duplicate') {
            const clone = block.cloneNode(true) as HTMLElement;
            // Re-bind listeners for interactive cards if cloning a code or callout card
            if (clone.matches('pre.preview-code-card')) {
              clone.querySelector('.preview-code-header')?.remove();
              clone.querySelector('.code-collapse-footer')?.remove();
              decoratePreElement(clone);
            } else if (clone.matches('blockquote.preview-callout-card')) {
              const title = clone.querySelector('.callout-title');
              if (title) title.innerHTML = '';
              decorateCalloutElement(clone);
            }
            block.insertAdjacentElement('afterend', clone);
            flushPreviewToMarkdown(true);
          } else if (action === 'delete') {
            block.remove();
            if (previewRef.current.children.length === 0) {
              const p = document.createElement('p');
              p.innerHTML = '<br>';
              previewRef.current.appendChild(p);
            }
            setBlockHandle(null);
            flushPreviewToMarkdown(true);
          } else {
            const rawText = (block.textContent || '').trim();
            let replacement: HTMLElement | null = null;
            if (action === 'to-p') {
              replacement = document.createElement('p');
              replacement.textContent = rawText;
            } else if (action === 'to-h2') {
              replacement = document.createElement('h2');
              replacement.textContent = rawText;
            } else if (action === 'to-h3') {
              replacement = document.createElement('h3');
              replacement.textContent = rawText;
            } else if (action === 'to-quote') {
              replacement = document.createElement('blockquote');
              const p = document.createElement('p');
              p.textContent = rawText;
              replacement.appendChild(p);
            } else if (action === 'to-todo') {
              replacement = document.createElement('ul');
              replacement.className = 'contains-task-list';
              const li = document.createElement('li');
              li.className = 'task-list-item';
              const cb = document.createElement('input');
              cb.type = 'checkbox';
              cb.className = 'task-list-item-checkbox';
              li.appendChild(cb);
              li.appendChild(document.createTextNode(` ${rawText}`));
              replacement.appendChild(li);
            }
            if (replacement) {
              block.replaceWith(replacement);
              placeCaretInElement(replacement, true);
              syncBlockHandleForElement(replacement);
              flushPreviewToMarkdown(true);
            }
          }

          setBlockMenuOpen(false);
        },
        [blockHandle, decorateCalloutElement, decoratePreElement, flushPreviewToMarkdown, previewRef, syncBlockHandleForElement]
      );

      // Apply Inline Popover edits (KaTeX / Mermaid)
      const handleApplyInlinePopover = useCallback(
        async (nextValue: string) => {
          if (!inlinePopover) return;
          const trimmed = nextValue.trim();

          if (inlinePopover.kind === 'katex') {
            const { element, displayMode } = inlinePopover;
            if (!trimmed) {
              element.remove();
            } else {
              element.setAttribute('data-tex', trimmed);
              const katex = await ensureKatexLoaded();
              if (katex) {
                try {
                  element.innerHTML = katex.renderToString(trimmed, {
                    displayMode,
                    throwOnError: false,
                  });
                } catch {
                  element.textContent = trimmed;
                }
              } else {
                element.innerHTML = `<code class="katex-pending">${trimmed}</code>`;
              }
            }
            setInlinePopover(null);
            flushPreviewToMarkdown(true);
            return;
          }

          if (inlinePopover.kind === 'mermaid') {
            const { blockEl, mermaidEl } = inlinePopover;
            if (!trimmed) {
              blockEl.remove();
            } else {
              mermaidEl.setAttribute('data-source', trimmed);
              const exportBtn = blockEl.querySelector<HTMLElement>('[data-export-mermaid]');
              if (exportBtn) exportBtn.setAttribute('data-source', trimmed);
            }
            setInlinePopover(null);
            flushPreviewToMarkdown(true, true);
          }
        },
        [flushPreviewToMarkdown, inlinePopover]
      );

      useImperativeHandle(
        ref,
        () => ({
          focus: () => previewRef.current?.focus(),
          saveSelection: saveCurrentSelection,
          capturePaste: (path) => {
            if (!isActuallyEditableRef.current) return;
            saveCurrentSelection();
            const el = previewRef.current;
            const range = restoreSelectionOrEnd()?.cloneRange();
            if (!el || !range) return;
            const start = range.startContainer;
            const end = range.endContainer;
            const original = range.toString();
            const container = start.nodeType === Node.ELEMENT_NODE ? start as Element : start.parentElement;
            if (container?.closest('[contenteditable="false"]')) return;
            return ({ text, images }) => {
              if (!isActuallyEditableRef.current || !el.isConnected || !el.contains(start) || !el.contains(end) ||
                  start !== range.startContainer || end !== range.endContainer || range.toString() !== original) return false;
              const selection = window.getSelection();
              const current = selection?.rangeCount ? selection.getRangeAt(0) : null;
              const keepCaret = current && current.startContainer === start && current.startOffset === range.startOffset &&
                current.endContainer === end && current.endOffset === range.endOffset;
              const fragment = document.createDocumentFragment();
              if (images) {
                if (container?.closest('pre, code')) return false;
                const temp = document.createElement('div');
                temp.innerHTML = renderMarkdownDocument(text, path).renderedHtml;
                const nodes = Array.from(temp.querySelectorAll('img'));
                if (!nodes.length) return false;
                fragment.append(...nodes);
              } else fragment.append(document.createTextNode(text));
              if (start === el) {
                const p = document.createElement('p');
                p.append(fragment);
                fragment.append(p);
              }
              const tail = fragment.lastChild!;
              range.deleteContents();
              range.insertNode(fragment);
              range.setStartAfter(tail);
              range.collapse(true);
              if (keepCaret && selection) {
                selection.removeAllRanges();
                selection.addRange(range);
                savedRangeRef.current = range.cloneRange();
              }
              flushPreviewToMarkdown(true);
              return true;
            };
          },
          pendingMarkdown: () => syncTimerRef.current !== null && previewRef.current
            ? serializePreviewDomToMarkdown(previewRef.current, latestMarkdownRef.current)
            : undefined,
          cutSelection: () => {
            if (!isActuallyEditable) return '';
            const range = restoreSelectionOrEnd();
            if (!range || range.collapsed) return '';
            const text = range.toString();
            range.deleteContents();
            flushPreviewToMarkdown(true);
            return text;
          },
          selectAll: () => {
            const el = previewRef.current;
            const selection = window.getSelection();
            if (!el || !selection) return;
            const range = document.createRange();
            range.selectNodeContents(el);
            selection.removeAllRanges();
            selection.addRange(range);
          },
          insertPlainText: (text: string) => {
            if (!isActuallyEditable || !text) return;
            restoreSelectionOrEnd();
            insertTextIntoCurrentSelection(text);
            flushPreviewToMarkdown(true);
          },
          editAnchor: editPreviewLink,
          applyFormat: applyPreviewFormat,
          insertCodeBlock: (lang?: string, initialCode?: string) => {
            insertCodeBlockInPreview(lang || '', initialCode || '');
          },
          insertQuickTable: () => {
            insertQuickTableInPreview();
          },
          insertCallout: (kind?: 'NOTE' | 'TIP' | 'WARNING') => {
            insertCalloutInPreview(kind || 'NOTE');
          },
          insertSnippet: (snippet: string) => {
            const needsRerender = /```mermaid|\$\$/.test(snippet);
            insertMarkdownSnippetInPreview(snippet, undefined, needsRerender);
          },
          formatActiveCodeBlock: () => {
            const selection = window.getSelection();
            const anchor = selection?.anchorNode;
            const anchorEl = anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor?.parentElement;
            const activePre = anchorEl?.closest<HTMLElement>('pre.preview-code-card');
            if (activePre) return formatPreCodeBlock(activePre);
            return false;
          },
        }),
        [
          applyPreviewFormat,
          editPreviewLink,
          flushPreviewToMarkdown,
          formatPreCodeBlock,
          insertCalloutInPreview,
          insertCodeBlockInPreview,
          insertMarkdownSnippetInPreview,
          insertQuickTableInPreview,
          isActuallyEditable,
          previewRef,
          restoreSelectionOrEnd,
          saveCurrentSelection,
        ]
      );

      // Detect `/` slash command in Preview direct-edit mode (outside code blocks)
      const updatePreviewSlashMenu = useCallback(() => {
        if (!isActuallyEditable || !previewRef.current || !previewPaneRef.current) {
          setPreviewSlashMenu(null);
          return;
        }
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) {
          setPreviewSlashMenu(null);
          return;
        }
        const range = selection.getRangeAt(0);
        const node = range.startContainer;
        if (!previewRef.current.contains(node) || node.nodeType !== Node.TEXT_NODE) {
          setPreviewSlashMenu(null);
          return;
        }
        const parentEl = node.parentElement;
        if (!parentEl || parentEl.closest('pre, code, .preview-code-header, .callout-title')) {
          setPreviewSlashMenu(null);
          return;
        }

        const textNode = node as Text;
        const offset = range.startOffset;
        const beforeCaret = (textNode.nodeValue || '').slice(0, offset);
        const match = beforeCaret.match(/(^|\s)\/([^\s/]*)$/);
        if (!match) {
          setPreviewSlashMenu(null);
          return;
        }

        const slashOffset = offset - match[2].length - 1;
        const rect = range.getBoundingClientRect();
        const paneRect = previewPaneRef.current.getBoundingClientRect();
        const hasRect = Boolean(rect && (rect.width > 0 || rect.height > 0 || rect.top > 0 || rect.left > 0));
        const scrollTop = previewPaneRef.current.scrollTop;
        const estMenuHeight = 290;
        const spaceBelow = hasRect ? paneRect.bottom - rect.bottom : 400;
        const top = hasRect
          ? spaceBelow < estMenuHeight && rect.top - paneRect.top > 140
            ? Math.max(scrollTop + 8, rect.top - paneRect.top + scrollTop - estMenuHeight - 4)
            : Math.max(12, rect.bottom - paneRect.top + scrollTop + 6)
          : 56;
        const left = hasRect
          ? Math.max(12, Math.min(paneRect.width - 292, rect.left - paneRect.left))
          : 28;

        setPreviewSlashMenu({
          node: textNode,
          startOffset: slashOffset,
          endOffset: offset,
          query: match[2],
          top,
          left,
        });
        setSelectedPreviewSlashIndex(0);
      }, [isActuallyEditable, previewPaneRef, previewRef]);

      const applyPreviewSlashCommand = useCallback(
        (command: SlashCommand) => {
          if (!previewSlashMenu || !previewRef.current) return;
          const { node, startOffset, endOffset } = previewSlashMenu;
          const rawVal = node.nodeValue || '';
          node.nodeValue = rawVal.slice(0, startOffset) + rawVal.slice(endOffset);

          const topBlock = findTopLevelBlock(node, previewRef.current);
          const isEmpty = Boolean(topBlock && (topBlock.textContent || '').trim() === '' && !topBlock.querySelector('img'));
          const target = { block: topBlock, isEmpty };

          setPreviewSlashMenu(null);
          setSelectedPreviewSlashIndex(0);

          switch (command.id) {
            case 'code':
              insertCodeBlockInPreview('', '', target);
              break;
            case 'json':
              insertCodeBlockInPreview('json', '{\n  "name": "demo"\n}', target);
              break;
            case 'javascript':
              insertCodeBlockInPreview('javascript', 'console.log("hello");', target);
              break;
            case 'typescript':
              insertCodeBlockInPreview('typescript', 'const message: string = "hello";', target);
              break;
            case 'sql':
              insertCodeBlockInPreview('sql', 'SELECT *\nFROM table_name\nLIMIT 20;', target);
              break;
            case 'table':
              insertQuickTableInPreview(target);
              break;
            case 'callout-note':
              insertCalloutInPreview('NOTE', target);
              break;
            case 'callout-tip':
              insertCalloutInPreview('TIP', target);
              break;
            case 'callout-warning':
              insertCalloutInPreview('WARNING', target);
              break;
            default:
              insertMarkdownSnippetInPreview(
                command.template,
                target,
                command.id === 'flowchart' || command.id === 'math'
              );
              break;
          }
        },
        [
          insertCalloutInPreview,
          insertCodeBlockInPreview,
          insertMarkdownSnippetInPreview,
          insertQuickTableInPreview,
          previewRef,
          previewSlashMenu,
        ]
      );

      const handlePreviewInput = useCallback(
        (event: React.FormEvent<HTMLDivElement>) => {
          const target = event.target as HTMLElement | null;
          if (target?.tagName === 'INPUT' || target?.tagName === 'SELECT') return;
          const activePre = target?.closest<HTMLElement>('pre.preview-code-card');
          if (activePre) syncCodeCardMetrics(activePre);
          schedulePreviewSync();
          updatePreviewSlashMenu();
        },
        [schedulePreviewSync, updatePreviewSlashMenu]
      );

      type InlinePopoverPayload =
        | Omit<Extract<InlinePopoverState, { kind: 'katex' }>, 'top' | 'left'>
        | Omit<Extract<InlinePopoverState, { kind: 'mermaid' }>, 'top' | 'left'>;

      const openInlinePopoverNear = useCallback(
        (el: HTMLElement, next: InlinePopoverPayload) => {
          const pane = previewPaneRef.current;
          const rect = el.getBoundingClientRect();
          const paneRect = pane?.getBoundingClientRect();
          const hasRect = Boolean(rect && paneRect && (rect.width > 0 || rect.height > 0));
          const scrollTop = pane?.scrollTop || 0;
          const estHeight = next.kind === 'mermaid' ? 320 : 210;
          const estWidth = next.kind === 'mermaid' ? 450 : 400;
          let top = 64;
          if (hasRect && paneRect) {
            const belowTop = rect.bottom - paneRect.top + scrollTop + 8;
            const visibleBottom = scrollTop + paneRect.height - 12;
            if (belowTop + estHeight <= visibleBottom) {
              top = Math.max(scrollTop + 12, belowTop);
            } else {
              const aboveTop = rect.top - paneRect.top + scrollTop - estHeight - 8;
              top =
                aboveTop >= scrollTop + 12
                  ? aboveTop
                  : Math.max(scrollTop + 12, visibleBottom - estHeight);
            }
          }
          const left =
            hasRect && paneRect
              ? Math.max(12, Math.min(Math.max(12, paneRect.width - estWidth - 12), rect.left - paneRect.left))
              : 28;
          setInlinePopover({ ...next, top, left } as InlinePopoverState);
        },
        [previewPaneRef]
      );

      const handleInternalClick = useCallback(
        (event: React.MouseEvent<HTMLDivElement>) => {
          const target = event.target as HTMLElement;
          setBlockMenuOpen(false);
          if (!isActuallyEditableRef.current && target.closest(
            'input.task-list-item-checkbox, [data-format-code], [data-delete-code-card], [data-delete-callout-card], [data-edit-mermaid]'
          )) {
            event.preventDefault();
            return;
          }
          if (target.closest('select.code-lang-select, select.callout-type-select')) {
            return;
          }

          // Code Card: Format
          const formatBtn = target.closest('[data-format-code]') as HTMLButtonElement | null;
          if (formatBtn) {
            event.preventDefault();
            event.stopPropagation();
            const preEl = formatBtn.closest('pre') as HTMLElement | null;
            if (preEl) formatPreCodeBlock(preEl, formatBtn);
            return;
          }

          const wrapButton = target.closest('[data-toggle-code-wrap]') as HTMLButtonElement | null;
          if (wrapButton) {
            event.preventDefault();
            event.stopPropagation();
            const preEl = wrapButton.closest('pre');
            if (preEl) {
              const wrapped = preEl.classList.toggle('code-wrapped');
              labelTool(wrapButton, 'wrap', wrapped ? '滚动' : '换行');
              wrapButton.setAttribute('aria-pressed', String(wrapped));
              syncCodeCardMetrics(preEl);
            }
            return;
          }

          // Code Card: Line Numbers toggle
          const linesBtn = target.closest('[data-toggle-code-lines]') as HTMLButtonElement | null;
          if (linesBtn) {
            event.preventDefault();
            event.stopPropagation();
            const preEl = linesBtn.closest('pre') as HTMLElement | null;
            if (preEl) {
              const active = preEl.classList.toggle('show-code-lines');
              linesBtn.classList.toggle('is-active', active);
              linesBtn.setAttribute('aria-pressed', String(active));
              syncCodeCardMetrics(preEl);
            }
            return;
          }

          // Code Card: Collapse / Expand toggle
          const collapseBtn = target.closest('[data-toggle-code-collapse]') as HTMLButtonElement | null;
          if (collapseBtn) {
            event.preventDefault();
            event.stopPropagation();
            const preEl = collapseBtn.closest('pre') as HTMLElement | null;
            if (preEl) {
              preEl.classList.toggle('code-collapsed');
              syncCodeCardMetrics(preEl);
            }
            return;
          }

          // Code Card: Delete
          const deleteBtn = target.closest('[data-delete-code-card]') as HTMLButtonElement | null;
          if (deleteBtn) {
            event.preventDefault();
            event.stopPropagation();
            const preEl = deleteBtn.closest('pre') as HTMLElement | null;
            if (preEl && previewRef.current?.contains(preEl)) {
              const fallbackTarget = (preEl.nextElementSibling || preEl.previousElementSibling) as HTMLElement | null;
              preEl.remove();
              if (previewRef.current.children.length === 0) {
                const p = document.createElement('p');
                p.innerHTML = '<br>';
                previewRef.current.appendChild(p);
                placeCaretInElement(p, false);
              } else if (fallbackTarget && !isAtomicBlock(fallbackTarget)) {
                placeCaretInElement(fallbackTarget, false);
              }
              flushPreviewToMarkdown(true);
            }
            return;
          }

          // Callout Card: Delete
          const deleteCalloutBtn = target.closest('[data-delete-callout-card]') as HTMLButtonElement | null;
          if (deleteCalloutBtn) {
            event.preventDefault();
            event.stopPropagation();
            const bqEl = deleteCalloutBtn.closest('blockquote.preview-callout-card') as HTMLElement | null;
            if (bqEl && previewRef.current?.contains(bqEl)) {
              bqEl.remove();
              if (previewRef.current.children.length === 0) {
                const p = document.createElement('p');
                p.innerHTML = '<br>';
                previewRef.current.appendChild(p);
              }
              flushPreviewToMarkdown(true);
            }
            return;
          }

          // Mermaid Inline Popover Editor button
          const editMermaidBtn = target.closest('[data-edit-mermaid]') as HTMLButtonElement | null;
          if (editMermaidBtn && isActuallyEditable) {
            event.preventDefault();
            event.stopPropagation();
            const blockEl = editMermaidBtn.closest('.mermaid-block') as HTMLElement | null;
            const mermaidEl = blockEl?.querySelector('.mermaid') as HTMLElement | null;
            if (blockEl && mermaidEl) {
              const source = mermaidEl.getAttribute('data-source') || mermaidEl.textContent || '';
              openInlinePopoverNear(blockEl, { kind: 'mermaid', blockEl, mermaidEl, value: source });
            }
            return;
          }

          // KaTeX Click-to-Edit Inline Popover
          const katexEl = target.closest('.katex-block, .katex-inline') as HTMLElement | null;
          if (katexEl && isActuallyEditable && previewRef.current?.contains(katexEl)) {
            event.preventDefault();
            event.stopPropagation();
            const tex = katexEl.getAttribute('data-tex') || '';
            openInlinePopoverNear(katexEl, {
              kind: 'katex',
              element: katexEl,
              displayMode: katexEl.classList.contains('katex-block'),
              value: tex,
            });
            return;
          }

          // Update table micro-toolbar if clicking inside a table cell
          const cell = target.closest<HTMLTableCellElement>('td, th');
          updateActiveTableToolbar(cell);

          setInlinePopover(null);
          setPreviewSlashMenu(null);
          onClick(event);
        },
        [
          flushPreviewToMarkdown,
          formatPreCodeBlock,
          onClick,
          openInlinePopoverNear,
          isActuallyEditable,
          previewRef,
          updateActiveTableToolbar,
        ]
      );

      const handlePreviewKeyDown = useCallback(
        (event: React.KeyboardEvent<HTMLDivElement>) => {
          if (!isActuallyEditable || !previewRef.current) return;

          const selection = window.getSelection();
          const hasSelection = Boolean(selection && selection.rangeCount > 0);
          const range = hasSelection ? selection!.getRangeAt(0) : null;
          const anchorNode = range?.startContainer ?? null;
          const anchorEl = anchorNode
            ? anchorNode.nodeType === Node.ELEMENT_NODE
              ? (anchorNode as HTMLElement)
              : anchorNode.parentElement
            : null;

          // 1. Inside an isolated atomic code block's editable `<code>`
          const activeCodeEl = anchorEl?.closest<HTMLElement>('pre.preview-code-card code');
          if (activeCodeEl && range) {
            const preCard = activeCodeEl.closest<HTMLElement>('pre.preview-code-card')!;

            if (event.key === 'Tab') {
              event.preventDefault();
              insertTextIntoCurrentSelection('  ');
              syncCodeCardMetrics(preCard);
              schedulePreviewSync();
              return;
            }

            if (event.key === 'Enter') {
              event.preventDefault();
              if (event.metaKey || event.ctrlKey) {
                let nextEl = preCard.nextElementSibling as HTMLElement | null;
                if (!nextEl || isAtomicBlock(nextEl)) {
                  nextEl = document.createElement('p');
                  nextEl.innerHTML = '<br>';
                  preCard.insertAdjacentElement('afterend', nextEl);
                }
                previewRef.current.focus();
                placeCaretInElement(nextEl, false);
                flushPreviewToMarkdown(true);
                return;
              }
              insertTextIntoCurrentSelection('\n');
              syncCodeCardMetrics(preCard);
              schedulePreviewSync();
              return;
            }

            if (event.key === 'Backspace' && range.collapsed && isCaretAtStartOfElement(range, activeCodeEl)) {
              event.preventDefault();
              return;
            }

            if (event.key === 'ArrowDown' && range.collapsed) {
              const after = getTextAfterCaretInElement(range, activeCodeEl);
              if (!after.includes('\n')) {
                event.preventDefault();
                let nextEl = preCard.nextElementSibling as HTMLElement | null;
                if (!nextEl || isAtomicBlock(nextEl)) {
                  nextEl = document.createElement('p');
                  nextEl.innerHTML = '<br>';
                  preCard.insertAdjacentElement('afterend', nextEl);
                }
                previewRef.current.focus();
                placeCaretInElement(nextEl, false);
                return;
              }
            }

            if (event.key === 'ArrowUp' && range.collapsed) {
              const before = getTextBeforeCaretInElement(range, activeCodeEl);
              if (!before.includes('\n')) {
                event.preventDefault();
                let prevEl = preCard.previousElementSibling as HTMLElement | null;
                if (!prevEl || isAtomicBlock(prevEl)) {
                  prevEl = document.createElement('p');
                  prevEl.innerHTML = '<br>';
                  preCard.insertAdjacentElement('beforebegin', prevEl);
                }
                previewRef.current.focus();
                placeCaretInElement(prevEl, true);
                return;
              }
            }

            if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
              event.preventDefault();
              formatPreCodeBlock(preCard);
              return;
            }

            return;
          }

          // 1b. Inside an isolated Callout card's editable body or title
          const activeCalloutBody = anchorEl?.closest<HTMLElement>('blockquote.preview-callout-card .callout-body');
          if (activeCalloutBody && range) {
            const calloutCard = activeCalloutBody.closest<HTMLElement>('blockquote.preview-callout-card')!;
            if (event.key === 'Backspace' && range.collapsed && isCaretAtStartOfElement(range, activeCalloutBody)) {
              event.preventDefault();
              return;
            }
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              let nextEl = calloutCard.nextElementSibling as HTMLElement | null;
              if (!nextEl || isAtomicBlock(nextEl)) {
                nextEl = document.createElement('p');
                nextEl.innerHTML = '<br>';
                calloutCard.insertAdjacentElement('afterend', nextEl);
              }
              previewRef.current.focus();
              placeCaretInElement(nextEl, false);
              flushPreviewToMarkdown(true);
              return;
            }
          }

          // 2. Preview `/` Slash Command Menu navigation
          if (previewSlashMenu && filteredPreviewSlashCommands.length > 0) {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setSelectedPreviewSlashIndex((cur) => (cur + 1) % filteredPreviewSlashCommands.length);
              return;
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault();
              setSelectedPreviewSlashIndex(
                (cur) => (cur - 1 + filteredPreviewSlashCommands.length) % filteredPreviewSlashCommands.length
              );
              return;
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              applyPreviewSlashCommand(
                filteredPreviewSlashCommands[selectedPreviewSlashIndex] ?? filteredPreviewSlashCommands[0]
              );
              return;
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              setPreviewSlashMenu(null);
              return;
            }
          } else if (previewSlashMenu && event.key === 'Escape') {
            event.preventDefault();
            setPreviewSlashMenu(null);
            return;
          }

          // 3. Preview Table `Tab` / `Shift+Tab` cell navigation + auto-add row on last cell
          const activeCell = anchorEl?.closest<HTMLTableCellElement>('td, th');
          if (activeCell && event.key === 'Tab') {
            const table = activeCell.closest('table');
            if (table && previewRef.current.contains(table)) {
              event.preventDefault();
              const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>('th, td'));
              const idx = cells.indexOf(activeCell);
              if (event.shiftKey) {
                if (idx > 0) {
                  placeCaretInElement(cells[idx - 1], true);
                  updateActiveTableToolbar(cells[idx - 1]);
                }
              } else if (idx >= 0 && idx < cells.length - 1) {
                placeCaretInElement(cells[idx + 1], true);
                updateActiveTableToolbar(cells[idx + 1]);
              } else if (idx === cells.length - 1) {
                const parentRow = activeCell.closest('tr');
                const colCount = parentRow ? parentRow.children.length : 3;
                const tbody = table.querySelector('tbody') || table;
                const newRow = document.createElement('tr');
                for (let c = 0; c < colCount; c += 1) {
                  const td = document.createElement('td');
                  td.innerHTML = '<br>';
                  newRow.appendChild(td);
                }
                tbody.appendChild(newRow);
                const firstNewCell = newRow.querySelector<HTMLTableCellElement>('td');
                if (firstNewCell) {
                  placeCaretInElement(firstNewCell, false);
                  updateActiveTableToolbar(firstNewCell);
                }
                flushPreviewToMarkdown(true);
              }
              return;
            }
          }

          // 4. Atomic block boundary guards: Backspace / Delete outside a code or callout card NEVER pulls outer text into it
          if (range && range.collapsed && (event.key === 'Backspace' || event.key === 'Delete')) {
            const topBlock = findTopLevelBlock(range.startContainer, previewRef.current);
            if (topBlock && !isAtomicBlock(topBlock)) {
              if (event.key === 'Backspace' && isCaretAtStartOfElement(range, topBlock)) {
                const prev = topBlock.previousElementSibling as HTMLElement | null;
                if (isAtomicBlock(prev)) {
                  event.preventDefault();
                  const isEmptyBlock =
                    (topBlock.textContent || '').trim() === '' && !topBlock.querySelector('img');
                  if (isEmptyBlock) {
                    const beforePrev = prev?.previousElementSibling as HTMLElement | null;
                    const afterBlock = topBlock.nextElementSibling as HTMLElement | null;
                    if (afterBlock && !isAtomicBlock(afterBlock)) {
                      topBlock.remove();
                      placeCaretInElement(afterBlock, false);
                      flushPreviewToMarkdown(true);
                    } else if (beforePrev && !isAtomicBlock(beforePrev)) {
                      topBlock.remove();
                      placeCaretInElement(beforePrev, true);
                      flushPreviewToMarkdown(true);
                    }
                  }
                  return;
                }
              }

              if (event.key === 'Delete' && isCaretAtEndOfElement(range, topBlock)) {
                const next = topBlock.nextElementSibling as HTMLElement | null;
                if (isAtomicBlock(next)) {
                  event.preventDefault();
                  return;
                }
              }
            }
          }

          // 5. Typora-style live Markdown block shortcuts on Space (`# `, `## `, `### `, `- `, `> `)
          if (event.key === ' ' && !isComposingRef.current && range && range.collapsed) {
            const node = range.startContainer;
            if (node.nodeType === Node.TEXT_NODE) {
              const prefix = (node.nodeValue || '').slice(0, range.startOffset);
              const blockEl = node.parentElement?.closest('p, div');
              if (blockEl && previewRef.current.contains(blockEl) && !blockEl.closest('pre, code')) {
                const headingMatch = prefix.match(/^(#{1,4})$/);
                if (headingMatch) {
                  event.preventDefault();
                  node.nodeValue = (node.nodeValue || '').slice(range.startOffset);
                  document.execCommand('formatBlock', false, `h${headingMatch[1].length}`);
                  flushPreviewToMarkdown();
                  return;
                }
                if (prefix === '-' || prefix === '*') {
                  event.preventDefault();
                  node.nodeValue = (node.nodeValue || '').slice(range.startOffset);
                  document.execCommand('insertUnorderedList');
                  flushPreviewToMarkdown();
                  return;
                }
                if (prefix === '>') {
                  event.preventDefault();
                  node.nodeValue = (node.nodeValue || '').slice(range.startOffset);
                  document.execCommand('formatBlock', false, 'blockquote');
                  flushPreviewToMarkdown();
                  return;
                }
              }
            }
          }

          if (!(event.metaKey || event.ctrlKey)) return;
          const key = event.key.toLowerCase();
          if (key === 'b') {
            event.preventDefault();
            applyPreviewFormat('bold');
          } else if (key === 'i') {
            event.preventDefault();
            applyPreviewFormat('italic');
          } else if (key === 'e') {
            event.preventDefault();
            applyPreviewFormat('code');
          } else if (key === 'h' && event.shiftKey) {
            event.preventDefault();
            applyPreviewFormat('highlight');
          }
        },
        [
          applyPreviewFormat,
          applyPreviewSlashCommand,
          filteredPreviewSlashCommands,
          flushPreviewToMarkdown,
          formatPreCodeBlock,
          isActuallyEditable,
          previewRef,
          previewSlashMenu,
          schedulePreviewSync,
          selectedPreviewSlashIndex,
          updateActiveTableToolbar,
        ]
      );

      const handlePreviewPaste = useCallback(
        (event: React.ClipboardEvent<HTMLDivElement>) => {
          if (!isActuallyEditable) return;

          const selection = window.getSelection();
          const anchor = selection?.anchorNode;
          const anchorEl = anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor?.parentElement;
          const activePre = anchorEl?.closest<HTMLElement>('pre.preview-code-card');
          const plain = event.clipboardData?.getData('text/plain') || '';
          if (anchorEl?.closest('code')) {
            event.preventDefault();
            if (plain) {
              insertTextIntoCurrentSelection(plain);
              if (activePre) syncCodeCardMetrics(activePre);
              schedulePreviewSync();
            }
            return;
          }

          if (selection && !selection.isCollapsed && isLikelyUrl(plain)) {
            const href = linkDestination(plain);
            if (href && editPreviewLink(undefined, href)) {
              event.preventDefault();
              return;
            }
          }

          const table = spreadsheetMarkdown(plain);
          const html = event.clipboardData?.getData('text/html') || '';
          const richBlock = /<(?:table|pre|h[1-6]|[ou]l|blockquote)\b/i.test(html) && shouldConvertHtmlClipboard(html, plain);
          if ((table || richBlock) && selection?.isCollapsed && !anchorEl?.closest('td, th, pre, code, blockquote')) {
            const target = getActiveInsertionTarget();
            if (target.isEmpty || !target.block) {
              const markdown = table ? richClipboardTable(html, table) : convertHtmlToMarkdown(html);
              if (markdown) {
                event.preventDefault();
                insertMarkdownSnippetInPreview(markdown, target, true);
                return;
              }
            }
          }

          if (event.clipboardData?.items && onPasteImage?.(event.clipboardData.items, true)) {
            event.preventDefault();
            return;
          }
          schedulePreviewSync();
        },
        [editPreviewLink, getActiveInsertionTarget, insertMarkdownSnippetInPreview, isActuallyEditable, onPasteImage, schedulePreviewSync]
      );

      const handlePreviewDragOver = useCallback(
        (event: React.DragEvent<HTMLDivElement>) => {
          if (draggedBlockRef.current && previewRef.current && previewPaneRef.current) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            const target = event.target as HTMLElement | null;
            const targetBlock = target ? findTopLevelBlock(target, previewRef.current) : null;
            if (targetBlock && targetBlock !== draggedBlockRef.current && !targetBlock.classList.contains('front-matter')) {
              const rect = targetBlock.getBoundingClientRect();
              const paneRect = previewPaneRef.current.getBoundingClientRect();
              const position: 'before' | 'after' = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
              dropTargetRef.current = { block: targetBlock, position };
              const lineY =
                (position === 'before' ? rect.top : rect.bottom) -
                paneRect.top +
                previewPaneRef.current.scrollTop;
              setDropIndicatorTop(lineY);
            }
            return;
          }

          if (!onDropFiles) return;
          if (Array.from(event.dataTransfer?.items ?? []).some((item) => item.kind === 'file')) {
            event.preventDefault();
          }
        },
        [onDropFiles, previewPaneRef, previewRef]
      );

      const handlePreviewDrop = useCallback(
        (event: React.DragEvent<HTMLDivElement>) => {
          if (draggedBlockRef.current) {
            event.preventDefault();
            event.stopPropagation();
            const dragged = draggedBlockRef.current;
            const dropInfo = dropTargetRef.current;
            dragged.classList.remove('is-block-dragging');
            draggedBlockRef.current = null;
            dropTargetRef.current = null;
            setDropIndicatorTop(null);

            if (dropInfo && dropInfo.block !== dragged && previewRef.current?.contains(dropInfo.block)) {
              if (dropInfo.position === 'before') {
                dropInfo.block.before(dragged);
              } else {
                dropInfo.block.after(dragged);
              }
              syncBlockHandleForElement(dragged);
              flushPreviewToMarkdown(true);
            }
            return;
          }

          if (!onDropFiles || !event.dataTransfer?.files?.length) return;
          if (!isActuallyEditableRef.current && !Array.from(event.dataTransfer.files).some(file => /\.(md|markdown|mdx)$/i.test(file.name))) {
            event.preventDefault();
            return;
          }
          if (isActuallyEditableRef.current && document.caretRangeFromPoint) {
            const caret = document.caretRangeFromPoint(event.clientX, event.clientY);
            if (caret && previewRef.current?.contains(caret.startContainer)) {
              const selection = window.getSelection();
              selection?.removeAllRanges();
              selection?.addRange(caret);
            }
          }
          if (onDropFiles(event.dataTransfer.files, true)) {
            event.preventDefault();
            event.stopPropagation();
          }
        },
        [flushPreviewToMarkdown, onDropFiles, previewRef, syncBlockHandleForElement]
      );

      const handlePaneContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
        if (!onContextMenu) return;
        event.preventDefault();
        event.stopPropagation();
        saveCurrentSelection();
        const selectedText = window.getSelection()?.toString() || '';
        onContextMenu({
          x: event.clientX,
          y: event.clientY,
          hasSelection: selectedText.length > 0,
          selectedText,
        });
      };

      return (
        <div
          ref={previewPaneRef}
          data-testid="preview-pane"
          className={`preview-pane ${isActuallyEditable ? 'preview-editable' : ''}`}
          onScroll={onScroll}
          onMouseMove={handlePaneMouseMove}
          onMouseLeave={() => {
            if (!blockMenuOpen && !draggedBlockRef.current) {
              hoveredBlockRef.current = null;
              setBlockHandle(null);
            }
          }}
          onContextMenu={handlePaneContextMenu}
          onDragOver={handlePreviewDragOver}
          onDrop={handlePreviewDrop}
        >
          {!pipMode && onToggleEditable && (
            <div className="preview-mode-bar">
              <button
                type="button"
                data-testid="toggle-preview-edit"
                aria-pressed={editable}
                className={`preview-edit-toggle ${editable ? 'is-active' : ''}`}
                onClick={() => {
                  if (syncTimerRef.current !== null) {
                    window.clearTimeout(syncTimerRef.current);
                    syncTimerRef.current = null;
                    flushPreviewToMarkdown();
                  }
                  onToggleEditable();
                }}
                title={editable ? '点击切换为只读预览' : '点击开启预览区直接编辑'}
              >
                {editable ? '直接编辑' : '只读预览'}
              </button>
            </div>
          )}

          {isActuallyEditable && formatToolbar.visible && (
            <div
              className="selection-toolbar preview-selection-toolbar"
              data-testid="preview-format-toolbar"
              style={{ top: `${formatToolbar.top}px`, left: `${formatToolbar.left}px` }}
            >
              <button
                type="button"
                className="selection-toolbar-btn"
                data-testid="preview-format-bold"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyPreviewFormat('bold');
                }}
              >
                <strong>B</strong>
              </button>
              <button
                type="button"
                className="selection-toolbar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyPreviewFormat('italic');
                }}
              >
                <em>I</em>
              </button>
              <button
                type="button"
                className="selection-toolbar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyPreviewFormat('code');
                }}
              >
                {'</>'}
              </button>
              <button
                type="button"
                className="selection-toolbar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyPreviewFormat('highlight');
                }}
              >
                ==
              </button>
              <button
                type="button"
                className="selection-toolbar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyPreviewFormat('h2');
                }}
              >
                H2
              </button>
              <button
                type="button"
                className="selection-toolbar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyPreviewFormat('h3');
                }}
              >
                H3
              </button>
              <button type="button" className="selection-toolbar-btn" data-testid="preview-format-link"
                aria-label="插入或编辑链接" title="插入或编辑链接 (⌥⌘K)"
                onMouseDown={event => { event.preventDefault(); applyPreviewFormat('link'); }}>
                <Icon name="link" size={15} />
              </button>
            </div>
          )}

          {isActuallyEditable && previewSlashMenu && (
            <div
              className="slash-menu preview-slash-menu"
              data-testid="preview-slash-menu"
              style={{ top: `${previewSlashMenu.top}px`, left: `${previewSlashMenu.left}px` }}
            >
              <div className="slash-menu-header">输入 `/` 快速插入</div>
              {filteredPreviewSlashCommands.length > 0 ? (
                filteredPreviewSlashCommands.map((command, index) => (
                  <button
                    key={command.id}
                    type="button"
                    data-testid={`preview-slash-command-${command.id}`}
                    className={`slash-menu-item ${index === selectedPreviewSlashIndex ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyPreviewSlashCommand(command);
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

          <PreviewBlockOverlays
            isActuallyEditable={isActuallyEditable}
            tableToolbar={tableToolbar}
            blockHandle={blockHandle}
            blockMenuOpen={blockMenuOpen}
            dropIndicatorTop={dropIndicatorTop}
            inlinePopover={inlinePopover}
            mermaidRef={mermaidRef}
            mermaidInitRef={mermaidInitRef}
            onTableAction={handleTableMicroAction}
            onToggleBlockMenu={() => setBlockMenuOpen((v) => !v)}
            onBlockDragStart={handleBlockDragStart}
            onBlockDragEnd={handleBlockDragEnd}
            onBlockAction={handleBlockAction}
            onApplyInlinePopover={(val) => void handleApplyInlinePopover(val)}
            onOpenMermaidStudio={onOpenMermaidStudio}
            onCloseInlinePopover={() => setInlinePopover(null)}
          />

          <div
            className="preview-inner"
            style={pipMode ? ({ zoom: pipZoom } as React.CSSProperties) : undefined}
          >
            <div
              ref={previewRef}
              data-testid="markdown-preview"
              aria-busy={pending}
              inert={pending}
              className={`markdown-body ${isActuallyEditable ? 'is-direct-editable' : ''}`}
              contentEditable={isActuallyEditable}
              suppressContentEditableWarning
              spellCheck={false}
              onClick={handleInternalClick}
              onInput={(event) => {
                if (event.target instanceof HTMLInputElement && event.target.type === 'checkbox') {
                  onChange(event);
                  return;
                }
                handlePreviewInput(event);
              }}
              onKeyDown={handlePreviewKeyDown}
              onKeyUp={updatePreviewSelectionToolbar}
              onMouseUp={updatePreviewSelectionToolbar}
              onPaste={handlePreviewPaste}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
                flushPreviewToMarkdown();
                updatePreviewSlashMenu();
              }}
              onBlur={(e) => {
                const nextFocus = e.relatedTarget as HTMLElement | null;
                if (nextFocus && previewPaneRef.current?.contains(nextFocus)) return;
                if (syncTimerRef.current !== null) {
                  window.clearTimeout(syncTimerRef.current);
                  syncTimerRef.current = null;
                  flushPreviewToMarkdown();
                }
                setFormatToolbar((prev) => (prev.visible ? { visible: false, top: 0, left: 0 } : prev));
                setPreviewSlashMenu(null);
                setTableToolbar(null);
              }}
              onDoubleClick={onDoubleClick}
            />
          </div>
        </div>
      );
    }
  )
);

PreviewPane.displayName = 'PreviewPane';

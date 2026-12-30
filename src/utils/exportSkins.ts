import type { ExportSkin } from '../types/editor';

export type ExportSkinMeta = {
  id: ExportSkin;
  label: string;
  description: string;
  css: string;
};

export const EXPORT_SKINS: ExportSkinMeta[] = [
  {
    id: 'apple',
    label: '苹果极简',
    description: '清爽留白与系统无衬线排版，适合日常汇报与打印 PDF',
    css: `
      body {
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
        color: #1d1d1f;
        background: #ffffff;
        max-width: 820px;
        margin: 0 auto;
        padding: 36px 28px;
        line-height: 1.75;
        font-size: 15px;
      }
      h1, h2, h3, h4 { color: #111113; font-weight: 700; letter-spacing: -0.02em; margin-top: 1.5em; }
      h1 { font-size: 28px; border-bottom: 1px solid #e5e5ea; padding-bottom: 10px; }
      h2 { font-size: 21px; }
      a { color: #0071e3; text-decoration: none; }
      blockquote { margin: 16px 0; padding: 10px 16px; border-left: 3px solid #0071e3; background: #f5f5f7; border-radius: 0 8px 8px 0; color: #424245; }
      pre { background: #f5f5f7; border: 1px solid #e5e5ea; border-radius: 10px; padding: 14px 16px; overflow-x: auto; font-size: 13px; line-height: 1.6; }
      code { font-family: "SF Mono", Menlo, Monaco, monospace; background: #f2f2f7; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
      pre code { background: transparent; padding: 0; }
      table { width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 14px; }
      th, td { border: 1px solid #d2d2d7; padding: 8px 12px; text-align: left; }
      th { background: #f5f5f7; font-weight: 600; }
      img { max-width: 100%; border-radius: 8px; }
    `,
  },
  {
    id: 'geek',
    label: '技术极客',
    description: '冷灰蓝工程文档风格，突出代码块、标题层级与表格结构',
    css: `
      body {
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
        color: #0f172a;
        background: #ffffff;
        max-width: 860px;
        margin: 0 auto;
        padding: 36px 28px;
        line-height: 1.72;
        font-size: 14.5px;
      }
      h1, h2, h3, h4 {
        font-family: "SF Mono", Menlo, "PingFang SC", monospace;
        color: #0f172a;
        font-weight: 700;
        margin-top: 1.6em;
      }
      h1 { font-size: 26px; border-left: 5px solid #2563eb; padding-left: 12px; }
      h2 { font-size: 19px; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; color: #1e3a8a; }
      a { color: #2563eb; text-decoration: underline; text-underline-offset: 3px; }
      blockquote { margin: 16px 0; padding: 10px 16px; border-left: 4px solid #3b82f6; background: #eff6ff; color: #1e293b; border-radius: 4px; }
      pre { background: #0f172a; color: #e2e8f0; border-radius: 8px; padding: 14px 16px; overflow-x: auto; font-size: 13px; line-height: 1.6; }
      code { font-family: "JetBrains Mono", "SF Mono", Menlo, monospace; background: #e2e8f0; color: #0f172a; padding: 2px 5px; border-radius: 4px; font-size: 0.88em; }
      pre code { background: transparent; color: inherit; padding: 0; }
      table { width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 13.5px; }
      th, td { border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; }
      th { background: #f1f5f9; color: #0f172a; font-weight: 700; }
      tr:nth-child(even) td { background: #f8fafc; }
      img { max-width: 100%; border: 1px solid #e2e8f0; border-radius: 6px; }
    `,
  },
  {
    id: 'wechat',
    label: '公众号暖色',
    description: '温暖米色卡片与优雅衬线标题，贴合微信公众号、飞书长文阅读',
    css: `
      body {
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif;
        color: #3a3126;
        background: #fdfbf7;
        max-width: 720px;
        margin: 0 auto;
        padding: 36px 26px;
        line-height: 1.88;
        font-size: 15.5px;
        letter-spacing: 0.02em;
      }
      h1, h2, h3, h4 { color: #2b2117; font-weight: 700; margin-top: 1.6em; }
      h1 { font-size: 24px; text-align: center; padding-bottom: 12px; border-bottom: 2px solid #d97706; }
      h2 { font-size: 18.5px; padding-left: 11px; border-left: 4px solid #d97706; background: #fef3c7; padding-top: 4px; padding-bottom: 4px; border-radius: 0 6px 6px 0; }
      h3 { font-size: 16.5px; color: #92400e; }
      a { color: #b45309; text-decoration: none; border-bottom: 1px dashed #d97706; }
      blockquote { margin: 18px 0; padding: 12px 16px; border-left: 3px solid #d97706; background: #f8f2e6; color: #5c4b37; border-radius: 6px; }
      pre { background: #f5efe3; border: 1px solid #e6dbc6; border-radius: 8px; padding: 14px 16px; overflow-x: auto; font-size: 13px; line-height: 1.65; }
      code { font-family: "SF Mono", Menlo, monospace; background: #f3e8d2; color: #92400e; padding: 2px 6px; border-radius: 4px; font-size: 0.88em; }
      pre code { background: transparent; color: #3a3126; padding: 0; }
      table { width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 14px; }
      th, td { border: 1px solid #e5d8c0; padding: 9px 12px; text-align: left; }
      th { background: #f7eedc; color: #78350f; font-weight: 600; }
      img { max-width: 100%; border-radius: 10px; box-shadow: 0 4px 14px rgba(120, 53, 15, 0.08); }
    `,
  },
];

export const getExportSkinCss = (skin: ExportSkin = 'apple'): string => {
  const found = EXPORT_SKINS.find((item) => item.id === skin);
  return (found || EXPORT_SKINS[0]).css;
};

const LIGHT_TOKEN_COLORS: Record<string, string> = {
  comment: '#6e7781',
  prolog: '#6e7781',
  doctype: '#6e7781',
  cdata: '#6e7781',
  punctuation: '#57606a',
  operator: '#57606a',
  property: '#0550ae',
  tag: '#116329',
  boolean: '#0550ae',
  number: '#0550ae',
  constant: '#0550ae',
  symbol: '#0550ae',
  selector: '#116329',
  'attr-name': '#0550ae',
  string: '#0a3069',
  char: '#0a3069',
  builtin: '#953800',
  'attr-value': '#0a3069',
  keyword: '#cf222e',
  function: '#8250df',
  'class-name': '#953800',
  regex: '#0a3069',
};

const DARK_TOKEN_COLORS: Record<string, string> = {
  comment: '#8b949e',
  prolog: '#8b949e',
  doctype: '#8b949e',
  cdata: '#8b949e',
  punctuation: '#c9d1d9',
  operator: '#c9d1d9',
  property: '#79c0ff',
  tag: '#7ee787',
  boolean: '#79c0ff',
  number: '#79c0ff',
  constant: '#79c0ff',
  symbol: '#79c0ff',
  selector: '#7ee787',
  'attr-name': '#79c0ff',
  string: '#a5d6ff',
  char: '#a5d6ff',
  builtin: '#ffa657',
  'attr-value': '#a5d6ff',
  keyword: '#ff7b72',
  function: '#d2a8ff',
  'class-name': '#ffa657',
  regex: '#a5d6ff',
};

const getSkinCodePalette = (skin: ExportSkin) => {
  if (skin === 'geek') {
    return { bg: '#0f172a', border: '#1e293b', text: '#e2e8f0', tokens: DARK_TOKEN_COLORS };
  }
  if (skin === 'wechat') {
    return { bg: '#f5efe3', border: '#e6dbc6', text: '#3a3126', tokens: LIGHT_TOKEN_COLORS };
  }
  return { bg: '#f6f8fa', border: '#d8dee4', text: '#1d1d1f', tokens: LIGHT_TOKEN_COLORS };
};

const convertCodeNodeToFormattedFragment = (
  node: Node,
  tokenColors: Record<string, string>,
  doc: Document,
  state: { atLineStart: boolean }
): DocumentFragment => {
  const frag = doc.createDocumentFragment();
  if (node.nodeType === Node.TEXT_NODE) {
    const normalized = (node.nodeValue || '').replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    lines.forEach((line, idx) => {
      if (idx > 0) {
        frag.appendChild(doc.createElement('br'));
        state.atLineStart = true;
      }
      if (!line) return;

      let out = '';
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '\t') {
          out += '\u00A0\u00A0';
        } else if (ch === ' ') {
          if (state.atLineStart) {
            out += '\u00A0';
          } else if (i > 0 && line[i - 1] === ' ') {
            out += '\u00A0';
          } else {
            out += ' ';
          }
        } else {
          state.atLineStart = false;
          out += ch;
        }
      }
      if (out) frag.appendChild(doc.createTextNode(out));
    });
    return frag;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return frag;

  const el = node as HTMLElement;
  const span = doc.createElement('span');
  if (el.classList.contains('token')) {
    for (const cls of Array.from(el.classList)) {
      if (cls !== 'token' && tokenColors[cls]) {
        span.style.color = tokenColors[cls];
        break;
      }
    }
    if (el.classList.contains('comment')) span.style.fontStyle = 'italic';
    if (el.classList.contains('keyword') || el.classList.contains('important')) span.style.fontWeight = '600';
  }
  el.childNodes.forEach((child) => {
    span.appendChild(convertCodeNodeToFormattedFragment(child, tokenColors, doc, state));
  });
  frag.appendChild(span);
  return frag;
};

/**
 * Strip all interactive preview UI controls (expand footer, headers, language selects, line gutters,
 * copy/format/delete buttons, mermaid toolbars) and wrap every code block in a crisp 1x1 styled table
 * so exported Word (.doc), HTML, PDF, Long Image, and Rich Copy match the preview appearance faithfully.
 */
export const sanitizeExportBodyHtml = (
  rawHtml: string,
  skin: ExportSkin = 'apple',
  options: { forWord?: boolean; wrapCodeInTable?: boolean } = {}
): string => {
  if (typeof document === 'undefined') return rawHtml;
  const { forWord = false, wrapCodeInTable = true } = options;
  const root = document.createElement('div');
  root.innerHTML = rawHtml;

  // Normalize interactive Callout headers into clean static icon + title text
  root.querySelectorAll<HTMLElement>('blockquote.callout').forEach((bq) => {
    const titleEl = bq.querySelector<HTMLElement>('.callout-title');
    if (!titleEl) return;
    const select = titleEl.querySelector<HTMLSelectElement>('select.callout-type-select');
    const titleText = titleEl.querySelector<HTMLElement>('.callout-title-text')?.textContent?.trim() || '';
    const selectedLabel = select?.options[select.selectedIndex]?.textContent?.trim() || '';
    if (select || titleText) {
      const iconMatch = selectedLabel.match(/^(\S+)/);
      const icon = iconMatch ? iconMatch[1] : '';
      const displayTitle = titleText || selectedLabel.replace(/^\S+\s*/, '');
      titleEl.innerHTML = '';
      titleEl.textContent = icon ? `${icon} ${displayTitle}` : displayTitle;
    }
  });

  // Physically remove ALL interactive UI chrome elements so Word/WPS never renders hidden buttons
  root
    .querySelectorAll(
      '.preview-code-header, .code-block-actions, .code-copy-btn, .code-line-gutter, .code-collapse-footer, .mermaid-block-toolbar, .callout-delete-btn, .callout-type-select'
    )
    .forEach((el) => el.remove());

  // Strip editor-only attributes
  root.querySelectorAll<HTMLElement>('[contenteditable], [spellcheck], [data-testid]').forEach((el) => {
    el.removeAttribute('contenteditable');
    el.removeAttribute('spellcheck');
    el.removeAttribute('data-testid');
  });

  // Wrap every code block `<pre>` in a clean 1x1 table with inlined colors, border, padding & indentation
  if (wrapCodeInTable) {
    const palette = getSkinCodePalette(skin);
    const monoFont = "'SF Mono',Menlo,Monaco,Consolas,'Courier New',monospace";

    Array.from(root.querySelectorAll<HTMLElement>('pre')).forEach((pre) => {
      if (pre.classList.contains('mermaid-error-code')) return;
      const codeEl = pre.querySelector<HTMLElement>('code');
      const sourceContainer: Node = codeEl || pre;

      // Trim single trailing newline so we don't produce an empty extra line at the bottom of the cell
      const rawText = (sourceContainer.textContent || '').replace(/\r\n/g, '\n');
      const table = document.createElement('table');
      table.className = 'export-code-table';
      table.setAttribute('width', '100%');
      table.setAttribute('cellspacing', '0');
      table.setAttribute('cellpadding', forWord ? '12' : '0');
      table.setAttribute(
        'style',
        forWord
          ? `width:100%;border-collapse:collapse;margin:12px 0;background-color:${palette.bg};border:1px solid ${palette.border};table-layout:fixed;`
          : `width:100%;border-collapse:separate;border-spacing:0;margin:14px 0;background-color:${palette.bg};border:1px solid ${palette.border};border-radius:8px;overflow:hidden;table-layout:fixed;`
      );

      const tbody = document.createElement('tbody');
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.setAttribute(
        'style',
        forWord
          ? `padding:12px 15px;background-color:${palette.bg};border:1px solid ${palette.border};font-family:${monoFont};font-size:12.5px;line-height:1.62;color:${palette.text};text-align:left;vertical-align:top;word-break:break-word;white-space:pre-wrap;`
          : `padding:13px 16px;background-color:${palette.bg};border:none;font-family:${monoFont};font-size:12.5px;line-height:1.62;color:${palette.text};text-align:left;vertical-align:top;word-break:break-word;white-space:pre-wrap;`
      );

      const innerDiv = document.createElement('div');
      innerDiv.setAttribute(
        'style',
        `margin:0;padding:0;font-family:${monoFont};font-size:12.5px;line-height:1.62;color:${palette.text};white-space:pre-wrap;`
      );

      if (rawText.length > 0) {
        const lineState = { atLineStart: true };
        sourceContainer.childNodes.forEach((child) => {
          innerDiv.appendChild(convertCodeNodeToFormattedFragment(child, palette.tokens, document, lineState));
        });
        // Remove trailing <br> if present
        while (innerDiv.lastChild && innerDiv.lastChild.nodeName === 'BR') {
          innerDiv.lastChild.remove();
        }
      } else {
        innerDiv.innerHTML = '&nbsp;';
      }

      td.appendChild(innerDiv);
      tr.appendChild(td);
      tbody.appendChild(tr);
      table.appendChild(tbody);
      pre.replaceWith(table);
    });
  }

  return root.innerHTML;
};

import { linkDestination } from './linkEditing';
import { serializePreviewDomToMarkdown } from './previewSerializer';

/**
 * HTML-to-Markdown converter for Smart Paste, shared with the preview serializer
 * (supports Feishu/Lark, WeChat, Notion, Word/WPS, web articles).
 */

export const isLikelyUrl = (text: string): boolean => {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return /^https?:\/\/[^\s<>"'`]+$/i.test(trimmed);
};

export const shouldConvertHtmlClipboard = (html: string, plainText: string): boolean => {
  const trimmedHtml = (html || '').trim();
  if (!trimmedHtml) return false;
  // Do NOT convert syntax-highlighted code snippets copied from VS Code / CodeMirror / Xcode
  if (/data-vscode|cm-content|cm-line|class="ace_|meta charset='utf-8'.*font-family:.*Menlo|Consolas/i.test(trimmedHtml)) {
    if (!/<(h[1-6]|table|ul|ol|blockquote|a\s+href|strong|b\b|em\b|img\s)/i.test(trimmedHtml)) {
      return false;
    }
  }
  // If plain text already looks like raw Markdown, don't mangle it
  if (/^#{1,6}\s|^```|^\|\s.+\s\|$/m.test(plainText || '')) {
    return false;
  }
  // Only convert when HTML has actual rich formatting/structure
  return /<(h[1-6]|table|ul|ol|li|pre|blockquote|a\s+[^>]*href=|strong|b\b|em\b|i\b|del|s\b|code|img\s|hr\b)/i.test(
    trimmedHtml
  );
};

// Parse into an inert document. Never mount a clipboard node in the editor or
// interpret another website's CSS classes or data attributes as editor state.
export const convertHtmlToMarkdown = (html: string): string => {
  if (!html?.trim()) return '';
  if (typeof document === 'undefined') return html.replace(/<[^>]+>/g, '');
  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content.ownerDocument.createElement('div');
  root.append(template.content);
  for (const node of root.querySelectorAll('script,style,noscript,meta,link,head,title,template,iframe,object')) node.remove();

  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    if (el.hasAttributes()) {
      const language = /^(PRE|CODE)$/.test(el.tagName) && el.getAttribute('class')?.match(/(?:language-|lang-)[a-z0-9_+#.-]+/i);
      for (const name of el.getAttributeNames()) {
        if (name === 'class' || name.startsWith('data-')) el.removeAttribute(name);
      }
      if (language) el.className = language[0];
    }
    if (el.tagName === 'A' || el.tagName === 'IMG') {
      const image = el.tagName === 'IMG';
      const key = image ? 'src' : 'href';
      const value = el.getAttribute(key)?.trim() || '';
      if (image && value.startsWith('data:image/gif;base64,R0lGODlhAQAB')) {
        el.remove();
        continue;
      }
      const url = image && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(value)
        ? value : linkDestination(value.replace(/^\/\//, 'https://'));
      if (url) el.setAttribute(key, url);
      else el.removeAttribute(key);
    }
    if (el.tagName === 'PRE') {
      // Syntax highlighters often produce one <code> or <span> per line.
      for (const br of el.querySelectorAll('br')) br.replaceWith('\n');
      if (!el.className) el.className = el.querySelector('code[class]')?.className.match(/(?:language-|lang-)[a-z0-9_+#.-]+/i)?.[0] || '';
      el.textContent = el.textContent;
    }
    if (/^(DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|SPAN)$/.test(el.tagName)) {
      if (el.hasAttribute('style')) {
        const weight = el.style.fontWeight;
        for (const tag of [weight === 'bold' || Number(weight) >= 600 ? 'strong' : '', el.style.fontStyle === 'italic' ? 'em' : '']) {
          if (!tag) continue;
          const wrap = root.ownerDocument.createElement(tag);
          while (el.firstChild) wrap.append(el.firstChild);
          el.append(wrap);
        }
      }
      if (el.tagName !== 'DIV' && el.tagName !== 'SPAN') {
        const block = root.ownerDocument.createElement('div');
        while (el.firstChild) block.append(el.firstChild);
        el.replaceWith(block);
      }
    }
  }
  return serializePreviewDomToMarkdown(root, '').trim();
};

// A clipboard can hold several versions of the same selection. Keep rich cells
// when available, otherwise prefer the complete rectangular text representation.
export function richClipboardTable(html: string, plainTable: string) {
  if (!/<table\b/i.test(html) || !/<(?:strong|em|b|i|code|a)\b/i.test(html)) return plainTable;
  return convertHtmlToMarkdown(html) || plainTable;
}

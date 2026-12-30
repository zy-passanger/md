import { sanitizeExportBodyHtml } from './exportSkins';

export type SearchMatchRange = {
  from: number;
  to: number;
};

export const findAllSearchMatches = (
  text: string,
  query: string,
  options: { caseSensitive?: boolean; useRegex?: boolean } = {}
): { matches: SearchMatchRange[]; error: string } => {
  if (!query) return { matches: [], error: '' };
  const flags = options.caseSensitive ? 'g' : 'gi';

  try {
    const source = options.useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(source, flags);
    const matches: SearchMatchRange[] = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        if (regex.lastIndex > text.length) break;
        continue;
      }
      matches.push({ from: match.index, to: match.index + match[0].length });

    }
    return { matches, error: '' };
  } catch (err) {
    return { matches: [], error: err instanceof Error ? err.message : '无效正则表达式' };
  }
};

export function replaceMatches(
  text: string,
  query: string,
  replacement: string,
  matches: SearchMatchRange[],
  options: { caseSensitive?: boolean; useRegex?: boolean },
  onlyIndex?: number
) {
  if (!matches.length || !query) return text;
  const flags = options.caseSensitive ? '' : 'i';
  // A sticky expression retains lookbehind, $1, $& and named capture context.
  if (onlyIndex !== undefined) {
    const target = matches[onlyIndex];
    if (!target) return text;
    if (!options.useRegex) return text.slice(0, target.from) + replacement + text.slice(target.to);
    const regex = new RegExp(query, flags + 'y');
    regex.lastIndex = target.from;
    return text.replace(regex, replacement);
  }
  if (options.useRegex) {
    const regex = new RegExp(query, flags + 'g');
    const exec = regex.exec.bind(regex);
    // Match the same nonempty ranges shown by the counter, including mixed
    // zero-width patterns such as ^|word. RegExp.replace handles substitutions.
    regex.exec = (input: string) => {
      let match;
      while ((match = exec(input)) && !match[0].length) regex.lastIndex++;
      return match;
    };
    return text.replace(regex, replacement);
  }
  let cursor = 0;
  let out = '';
  for (const match of matches) {
    out += text.slice(cursor, match.from) + replacement;
    cursor = match.to;
  }
  return out + text.slice(cursor);
}

// Apply clean inline styles onto rendered Markdown HTML so pasting into
// Feishu, WeChat Official Accounts, Word, or Mail preserves typography cleanly.
export const buildRichTextHtml = (
  renderedHtml: string,
  skin: 'apple' | 'geek' | 'wechat' = 'apple'
): string => {
  if (typeof document === 'undefined') return renderedHtml;
  const root = document.createElement('div');
  root.innerHTML = sanitizeExportBodyHtml(renderedHtml, skin, { forWord: false, wrapCodeInTable: true });

  const accent = skin === 'wechat' ? '#d97706' : skin === 'geek' ? '#2563eb' : '#007aff';
  const textColor = skin === 'wechat' ? '#3a3126' : skin === 'geek' ? '#0f172a' : '#1d1d1f';
  const quoteBg = skin === 'wechat' ? '#f8f2e6' : skin === 'geek' ? '#eff6ff' : '#f7f8fa';
  const h2Extra =
    skin === 'wechat'
      ? `padding:4px 10px;border-left:4px solid ${accent};background:#fef3c7;border-bottom:none;`
      : `padding-bottom:4px;border-bottom:${skin === 'geek' ? '2px solid #e2e8f0' : '1px solid #e5e7eb'};`;

  const styleMap: Record<string, string> = {
    h1: `font-size:24px;font-weight:700;line-height:1.35;margin:20px 0 12px;padding-bottom:6px;border-bottom:1px solid #e5e7eb;color:${textColor};`,
    h2: `font-size:20px;font-weight:700;line-height:1.4;margin:18px 0 10px;color:${textColor};${h2Extra}`,
    h3: `font-size:17px;font-weight:600;line-height:1.45;margin:16px 0 8px;color:${textColor};`,
    p: `font-size:15px;line-height:${skin === 'wechat' ? '1.85' : '1.75'};margin:10px 0;color:${textColor};`,
    blockquote: `margin:12px 0;padding:8px 14px;border-left:4px solid ${accent};background:${quoteBg};color:#52525b;`,
    table: 'border-collapse:collapse;width:100%;margin:12px 0;font-size:14px;',
    th: `border:1px solid #d1d5db;padding:8px 12px;background:${skin === 'wechat' ? '#f7eedc' : '#f3f4f6'};font-weight:600;text-align:left;`,
    td: 'border:1px solid #d1d5db;padding:8px 12px;text-align:left;',
    a: `color:${accent};text-decoration:none;`,
    ul: 'padding-left:22px;margin:8px 0;',
    ol: 'padding-left:22px;margin:8px 0;',
    li: 'margin:4px 0;line-height:1.7;',
  };

  Object.entries(styleMap).forEach(([tag, css]) => {
    root.querySelectorAll(tag).forEach((el) => {
      if (el.closest('table.export-code-table')) return;
      const existing = el.getAttribute('style') || '';
      el.setAttribute('style', `${css}${existing}`);
    });
  });

  root.querySelectorAll('code').forEach((el) => {
    if (el.closest('pre')) return;
    el.setAttribute(
      'style',
      `padding:2px 5px;border-radius:4px;background:${skin === 'wechat' ? '#f3e8d2' : '#f3f4f6'};font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;color:${skin === 'wechat' ? '#92400e' : textColor};`
    );
  });

  const wrapperBg = skin === 'wechat' ? 'background:#fdfbf7;padding:16px;' : '';
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI',sans-serif;color:${textColor};${wrapperBg}">${root.innerHTML}</div>`;
};

export const copyRichTextToClipboard = async (
  renderedHtml: string,
  plainFallback: string,
  skin: 'apple' | 'geek' | 'wechat' = 'apple'
): Promise<boolean> => {
  const styledHtml = buildRichTextHtml(renderedHtml, skin);

  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const item = new ClipboardItem({
        'text/html': new Blob([styledHtml], { type: 'text/html' }),
        'text/plain': new Blob([plainFallback], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(plainFallback);
    return true;
  } catch {
    return false;
  }
};

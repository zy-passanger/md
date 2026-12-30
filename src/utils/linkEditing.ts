export type LinkDraft = {
  url: string;
  label: string;
  existing: boolean;
  apply: (url: string | null, label: string) => boolean;
};

// Decode spaces and complete UTF-8 runs for display without changing reserved
// escapes such as a literal # in a filename or a percent-encoded slash.
export function readableAddress(raw: string) {
  return raw.replace(/(?:%(?:[89a-f][a-f0-9]|20))+/gi, part => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
}

export function linkDestination(value: string) {
  const url = value.trim();
  if (!url || /[\u0000-\u001f\u007f]/.test(url) || /^[\\/]{2}/.test(url)) return '';
  if (/^[a-z][\w+.-]*:/i.test(url)) {
    if (!/^(?:https?:\/\/|mailto:)/i.test(url)) return '';
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'mailto:' ? !parsed.pathname.includes('@') : !parsed.hostname) return '';
    } catch { return ''; }
  }
  // Keep path fragments and existing escapes, including %23 in filenames.
  return url.replace(/[ ()<>"\\]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

export const escapeLinkLabel = (text: string) => text.replace(/([\\[\]])/g, '\\$1');

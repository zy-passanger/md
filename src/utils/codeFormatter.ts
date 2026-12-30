/**
 * Zero-dependency code formatter and language registry for Preview code cards & Editor code blocks.
 * Supports JSON, SQL, HTML/XML, CSS, brace-based languages (JS/TS/Java/Go/Rust/C), and generic cleanup.
 */

export type CodeLanguageOption = {
  id: string;
  label: string;
};

export const CODE_LANGUAGE_OPTIONS: CodeLanguageOption[] = [
  { id: '', label: '纯文本' },
  { id: 'json', label: 'JSON' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'python', label: 'Python' },
  { id: 'sql', label: 'SQL' },
  { id: 'bash', label: 'Bash' },
  { id: 'html', label: 'HTML' },
  { id: 'css', label: 'CSS' },
  { id: 'yaml', label: 'YAML' },
  { id: 'java', label: 'Java' },
  { id: 'go', label: 'Go' },
  { id: 'rust', label: 'Rust' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'docker', label: 'Dockerfile' },
  { id: 'nginx', label: 'Nginx' },
  { id: 'toml', label: 'TOML' },
  { id: 'diff', label: 'Diff' },
];

export type FormatCodeResult = {
  ok: boolean;
  formatted: string;
  message?: string;
};

const formatJson = (raw: string): FormatCodeResult => {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, formatted: '' };
  try {
    const parsed = JSON.parse(trimmed);
    return { ok: true, formatted: JSON.stringify(parsed, null, 2) };
  } catch (firstErr) {
    // Lenient fallback: strip trailing commas before `}` or `]`
    try {
      const relaxed = trimmed.replace(/,\s*([}\]])/g, '$1');
      const parsed = JSON.parse(relaxed);
      return { ok: true, formatted: JSON.stringify(parsed, null, 2) };
    } catch {
      const msg = firstErr instanceof Error ? firstErr.message : 'JSON 格式错误';
      return { ok: false, formatted: raw, message: `JSON 语法有误: ${msg.slice(0, 48)}` };
    }
  }
};

const SQL_CLAUSE_KEYWORDS = [
  'LEFT OUTER JOIN',
  'RIGHT OUTER JOIN',
  'FULL OUTER JOIN',
  'LEFT JOIN',
  'RIGHT JOIN',
  'INNER JOIN',
  'CROSS JOIN',
  'GROUP BY',
  'ORDER BY',
  'INSERT INTO',
  'DELETE FROM',
  'UNION ALL',
  'SELECT',
  'FROM',
  'WHERE',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'VALUES',
  'UPDATE',
  'SET',
  'JOIN',
  'UNION',
];

const SQL_UPPER_WORDS = [
  'select', 'from', 'where', 'and', 'or', 'not', 'in', 'is', 'null', 'as', 'on',
  'join', 'left', 'right', 'inner', 'outer', 'cross', 'full', 'group', 'by',
  'order', 'asc', 'desc', 'having', 'limit', 'offset', 'union', 'all', 'distinct',
  'case', 'when', 'then', 'else', 'end', 'insert', 'into', 'values', 'update',
  'set', 'delete', 'create', 'table', 'like', 'between', 'exists', 'count', 'sum',
  'avg', 'min', 'max',
];

const formatSql = (raw: string): FormatCodeResult => {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, formatted: '' };

  // Preserve string literals while normalizing SQL whitespace and keywords
  const literals: string[] = [];
  let text = trimmed.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"/g, (match) => {
    const idx = literals.length;
    literals.push(match);
    return `__SQL_LIT_${idx}__`;
  });

  text = text.replace(/\s+/g, ' ').trim();

  // Uppercase common SQL keywords
  for (const kw of SQL_UPPER_WORDS) {
    text = text.replace(new RegExp(`\\b${kw}\\b`, 'gi'), kw.toUpperCase());
  }

  // Insert newlines before major clauses
  for (const clause of SQL_CLAUSE_KEYWORDS) {
    text = text.replace(new RegExp(`\\s+(${clause.replace(/ /g, '\\s+')})\\b`, 'g'), '\n$1');
  }

  // Indent AND / OR inside WHERE/ON conditions
  text = text.replace(/\s+(AND|OR)\b/g, '\n  $1');

  // Tidy comma spacing in SELECT lists when single-line list is long
  const formattedLines = text.split('\n').map((line) => {
    const clean = line.trimEnd();
    if (clean.startsWith('SELECT ') && clean.length > 72) {
      const rest = clean.slice(7);
      const parts = rest.split(/,\s*/);
      if (parts.length > 1) {
        return `SELECT\n  ${parts.join(',\n  ')}`;
      }
    }
    return clean;
  });

  let out = formattedLines.join('\n');
  literals.forEach((lit, idx) => {
    out = out.replaceAll(`__SQL_LIT_${idx}__`, lit);
  });

  return { ok: true, formatted: out.trim() };
};

const formatXmlOrHtml = (raw: string): FormatCodeResult => {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, formatted: '' };
  const tokens = trimmed
    .replace(/>\s+</g, '><')
    .replace(/(<[^>]+>)/g, '\n$1\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const voidTags = /^<(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr|!|\?)/i;
  let depth = 0;
  const lines: string[] = [];

  for (const token of tokens) {
    if (/^<\//.test(token)) {
      depth = Math.max(0, depth - 1);
      lines.push(`${'  '.repeat(depth)}${token}`);
    } else if (/^<[^/].*\/>$/.test(token) || voidTags.test(token)) {
      lines.push(`${'  '.repeat(depth)}${token}`);
    } else if (/^<[^/!][^>]*>$/.test(token)) {
      lines.push(`${'  '.repeat(depth)}${token}`);
      depth += 1;
    } else {
      lines.push(`${'  '.repeat(depth)}${token}`);
    }
  }
  return { ok: true, formatted: lines.join('\n') };
};

const formatCss = (raw: string): FormatCodeResult => {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, formatted: '' };
  const expanded = trimmed
    .replace(/\s*\{\s*/g, ' {\n')
    .replace(/\s*;\s*/g, ';\n')
    .replace(/\s*\}\s*/g, '\n}\n');
  return formatBraceIndented(expanded);
};

const formatBraceIndented = (raw: string): FormatCodeResult => {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let depth = 0;
  const out: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }

    const startsClosing = /^[}\])]/.test(trimmed);
    const effectiveDepth = startsClosing ? Math.max(0, depth - 1) : depth;
    out.push(`${'  '.repeat(effectiveDepth)}${trimmed}`);

    // Count net brace delta outside simple quotes
    const stripped = trimmed.replace(/'(?:\\.|[^'])*'|"(?:\\.|[^"])*"|`(?:\\.|[^`])*`|\/\/.*$/g, '');
    const opens = (stripped.match(/[{\[(]/g) || []).length;
    const closes = (stripped.match(/[}\])]/g) || []).length;
    depth = Math.max(0, depth + opens - closes);
  }

  return { ok: true, formatted: out.join('\n').trim() };
};

const formatGenericWhitespace = (raw: string): FormatCodeResult => {
  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(/\t/g, '  ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
  return { ok: true, formatted: normalized };
};

export const formatCodeByLanguage = (code: string, rawLang: string): FormatCodeResult => {
  const lang = String(rawLang || '').trim().toLowerCase();
  if (lang === 'json' || lang === 'jsonc') return formatJson(code);
  if (lang === 'sql') return formatSql(code);
  if (lang === 'html' || lang === 'xml' || lang === 'svg' || lang === 'markup') return formatXmlOrHtml(code);
  if (lang === 'css' || lang === 'scss' || lang === 'less') return formatCss(code);
  if (['js', 'javascript', 'ts', 'typescript', 'jsx', 'tsx', 'java', 'go', 'rust', 'c', 'cpp', 'nginx'].includes(lang)) {
    return formatBraceIndented(code);
  }
  // Auto-detect JSON even inside plain/unlabelled code blocks!
  const trimmed = code.trim();
  if (!lang && ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))) {
    const attempt = formatJson(code);
    if (attempt.ok) return attempt;
  }
  return formatGenericWhitespace(code);
};

export type FencedBlockFormatResult =
  | { found: false }
  | { found: true; ok: boolean; start: number; end: number; replacement: string; lang: string; message?: string };

/**
 * Locate the fenced code block enclosing `cursorPos` in a Markdown document and format its body.
 */
export const formatFencedCodeBlockAtCursor = (
  markdown: string,
  cursorPos: number
): FencedBlockFormatResult => {
  const fenceRegex = /^```([a-zA-Z0-9_+#.-]*)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(markdown)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (cursorPos >= start && cursorPos <= end) {
      const lang = (match[1] || '').trim();
      const body = match[2] || '';
      const res = formatCodeByLanguage(body, lang);
      return {
        found: true,
        ok: res.ok,
        start,
        end,
        lang,
        replacement: `\`\`\`${lang}\n${res.formatted}\n\`\`\``,
        message: res.message,
      };
    }
  }
  return { found: false };
};

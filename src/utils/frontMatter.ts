import { taskLines, yamlFields, type MarkdownTask } from './markdown';

/**
 * Lightweight YAML Front Matter & Markdown Task Progress parser/updater.
 */

export type ParsedFrontMatter = {
  hasFrontMatter: boolean;
  rawBlock: string;
  body: string;
  fields: Record<string, string>;
  simpleFields: string[];
  tags: string[];
};

export type TaskProgressStats = {
  total: number;
  done: number;
  nextUncheckedLine: number | null;
};

export const parseDocumentFrontMatter = (markdown: string): ParsedFrontMatter => {
  const normalized = markdown.includes('\r') ? markdown.replace(/\r\n/g, '\n') : markdown;
  const match = normalized.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) {
    return {
      hasFrontMatter: false,
      rawBlock: '',
      body: normalized,
      fields: {},
      simpleFields: [],
      tags: [],
    };
  }

  const yaml = match[1];
  const body = normalized.slice(match[0].length);
  const fields: Record<string, string> = Object.create(null);
  const tags: string[] = [];
  const simpleFields: string[] = [];

  const parsed = yamlFields(yaml);
  const lines = yaml.split('\n');
  let readingTagsList = false;

  for (const line of lines) {
    if (readingTagsList) {
      const listMatch = line.match(/^\s*-\s+(.+)$/);
      if (listMatch) {
        const clean = listMatch[1].trim().replace(/^["'#]|["']$/g, '');
        if (clean && !tags.includes(clean)) tags.push(clean);
        continue;
      }
      readingTagsList = false;
    }

    const kv = line.match(/^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    const rawVal = kv[2].trim();

    if (key.toLowerCase() === 'tags') {
      const value = parsed?.[key];
      if (Array.isArray(value) && value.every(t => t == null || typeof t !== 'object')) {
        for (const item of value) {
          const tag = String(item ?? '').trim().replace(/^#/, '');
          if (tag && !tags.includes(tag)) tags.push(tag);
        }
      } else if (typeof value === 'string' && /^['"]/.test(rawVal)) {
        if (value.trim()) tags.push(value.trim().replace(/^#/, ''));
      } else if (!rawVal) {
        readingTagsList = true;
      } else {
        const stripped = rawVal.replace(/^\[|\]$/g, '');
        stripped
          .split(/[,，]/)
          .map((t) => t.trim().replace(/^["'#]|["']$/g, ''))
          .filter(Boolean)
          .forEach((t) => {
            if (!tags.includes(t)) tags.push(t);
          });
      }
      continue;
    }

    const value = parsed?.[key];
    if (typeof value === 'string' && !/[\n\r]/.test(value) && !/^[&*!|>]/.test(rawVal)) simpleFields.push(key);
    fields[key] = value != null && typeof value !== 'object' ? String(value) : rawVal.replace(/^["']|["']$/g, '');
  }

  return {
    hasFrontMatter: true,
    rawBlock: match[0],
    body,
    fields,
    simpleFields,
    tags,
  };
};

const yamlScalar = (value: string) =>
  /^[\p{L}\p{N}_./ -]+$/u.test(value) && !/^(?:[-.?](?:\s|$)|true$|false$|null$|\d)/i.test(value)
    ? value
    : JSON.stringify(value);

// Preserve unedited YAML verbatim, including comments, multi-line values and nested keys.
export const serializeFrontMatterDocument = (
  fields: Record<string, string>,
  tags: string[],
  body: string,
  original?: ParsedFrontMatter
): string => {
  const changes = new Map<string, string | null>();
  const before = original?.fields ?? {};
  for (const key of Object.keys(before)) {
    if (!Object.hasOwn(fields, key)) changes.set(key, null);
  }
  for (const [key, value] of Object.entries(fields)) {
    if (!key || key.toLowerCase() === 'tags' || before[key] === value) continue;
    changes.set(key, key + ': ' + yamlScalar(value));
  }
  const uniqueTags = Array.from(new Set(tags.map((t) => t.replace(/^#/, '').trim()).filter(Boolean)));
  if (JSON.stringify(original?.tags ?? []) !== JSON.stringify(uniqueTags)) {
    changes.set('tags', uniqueTags.length ? 'tags: [' + uniqueTags.map(yamlScalar).join(', ') + ']' : null);
  }
  const lines = original?.hasFrontMatter ? original.rawBlock.trimEnd().split('\n').slice(1, -1) : [];
  const output: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const key = lines[i].match(/^([\w\u4e00-\u9fff-]+)\s*:/)?.[1];
    const name = key?.toLowerCase() === 'tags' ? 'tags' : key;
    if (!name || !changes.has(name)) {
      output.push(lines[i]);
      continue;
    }
    const replacement = changes.get(name);
    // Keep a trailing comment on a changed scalar. A # inside quotes belongs
    // to its value. Multi-line lists can have comments between their items.
    const comment = lines[i].match(/^(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^"'#])*?([ \t]+#.*)$/)?.[1];
    if (replacement) output.push(replacement + (comment || ''));
    else if (comment) output.push(comment.trimStart());
    changes.delete(name);
    while (i + 1 < lines.length) {
      const next = lines[i + 1];
      if (/^\s*(?:#.*)?$/.test(next)) output.push(next);
      else if (!/^(?:[ \t]+|- )/.test(next)) break;
      i++;
    }
  }
  for (const line of changes.values()) if (line) output.push(line);
  if (!output.length) return body;
  return '---\n' + output.join('\n') + '\n---\n' + body;
};

export const computeTaskProgress = (source: string | MarkdownTask[]): TaskProgressStats => {
  let total = 0;
  let done = 0;
  let nextUncheckedLine: number | null = null;
  for (const task of typeof source === 'string' ? taskLines(source) : source) {
    total++;
    if (task.checked) done++;
    else nextUncheckedLine ??= task.line + 1;
  }
  return { total, done, nextUncheckedLine };
};

import { tableToMarkdown } from './markdown';

// Accept a rectangular clipboard range only. Tabs inside quoted Excel/Numbers
// cells are content and a trailing record terminator is not another row.
export function spreadsheetMarkdown(input: string): string | null {
  if (!input.includes('\t') || !/[\n\r]/.test(input)) return null;
  const text = input.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === '\t' || c === '\n') {
      row.push(field);
      field = '';
      closed = false;
      if (c === '\n') {
        if (row.length < 2 || (rows.length && rows[0].length !== row.length)) return null;
        rows.push(row);
        row = [];
      }
    } else if (closed) return null;
    else if (c === '"' && field === '') quoted = true;
    else field += c;
  }
  if (quoted || rows.length < 2 || !rows[0].some(cell => cell.trim())) return null;
  const cellText = (cell: string) => cell
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/([\\*_~\x60\[\]$])/g, '\\$1').replace(/\t/g, '&#9;');
  return tableToMarkdown(rows.map(r => r.map(cellText)));
}

// Keep code, front matter, indented blocks and inline pastes literal.
export function canInsertTableAt(source: string, from: number, to: number) {
  const start = source.lastIndexOf('\n', from - 1) + 1;
  const end = source.indexOf('\n', to);
  const prefix = source.slice(start, from);
  if (!/^ {0,3}$/.test(prefix) || source.slice(to, end < 0 ? undefined : end).trim()) return false;
  let fence = '', front = false;
  for (const [index, line] of source.slice(0, start).split('\n').entries()) {
    if (index === 0 && line === '---') { front = true; continue; }
    if (front) {
      if (/^---\s*$/.test(line)) front = false;
      continue;
    }
    const marker = line.match(/^\s*(\x60{3,}|~{3,})(.*)$/);
    if (!marker) continue;
    if (!fence) fence = marker[1];
    else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
  }
  return !fence && !front;
}

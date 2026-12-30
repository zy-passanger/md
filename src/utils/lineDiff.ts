import type { DiffChunk } from '../types/editor';

// Find an ordered chain of lines unique to both ranges (patience diff).
// Only the gaps between anchors need an exact LCS comparison.
function anchors(a: string[], lo: number, hi: number, b: string[], start: number, end: number) {
  const unique = (lines: string[], from: number, to: number) => {
    const positions = new Map<string, number>();
    for (let i = from; i < to; i++) {
      const line = lines[i];
      positions.set(line, positions.has(line) ? -1 : i);
    }
    return positions;
  };
  const left = unique(a, lo, hi);
  const right = unique(b, start, end);
  type Pair = { x: number; y: number; prev?: Pair };
  const chain: Pair[] = [];
  for (const [line, x] of left) {
    const y = right.get(line);
    if (x < 0 || y === undefined || y < 0) continue;
    let low = 0, high = chain.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (chain[mid].y < y) low = mid + 1;
      else high = mid;
    }
    chain[low] = { x, y, prev: chain[low - 1] };
  }
  const result: Pair[] = [];
  for (let p = chain.at(-1); p; p = p.prev) result.push(p);
  return result.reverse();
}

export type NumberedDiff = DiffChunk & { leftLine: number | null; rightLine: number | null };

export function buildLineDiff(before: string, after: string): NumberedDiff[] {
  const a = before.split('\n'), b = after.split('\n');
  const rows: NumberedDiff[] = [];
  let left = 0, right = 0;
  const same = (line: string) => rows.push({ type: 'context', left: line, right: line, leftLine: ++left, rightLine: ++right });
  const remove = (line: string) => rows.push({ type: 'removed', left: line, right: '', leftLine: ++left, rightLine: null });
  const add = (line: string) => rows.push({ type: 'added', left: '', right: line, leftLine: null, rightLine: ++right });
  // Bound both peak memory and total CPU on completely rewritten files.
  let budget = 4_000_000;
  const compare = (x: number, endX: number, y: number, endY: number, depth: number) => {
    while (x < endX && y < endY && a[x] === b[y]) {
      same(a[x++]);
      y++;
    }
    const stop = endX;
    while (x < endX && y < endY && a[endX - 1] === b[endY - 1]) {
      endX--;
      endY--;
    }
    const width = endY - y + 1;
    const cells = (endX - x + 1) * width;
    if (x < endX && y < endY) {
      if (cells <= 1_000_000 && cells <= budget) {
        budget -= cells;
        const lcs = new Uint16Array(cells);
        const i0 = x, j0 = y;
        for (let i = endX - 1; i >= x; i--) {
          let k = (i - i0) * width + width - 2;
          for (let j = endY - 1; j >= y; j--, k--) {
            lcs[k] = a[i] === b[j] ? lcs[k + width + 1] + 1 : Math.max(lcs[k + width], lcs[k + 1]);
          }
        }
        while (x < endX && y < endY) {
          const k = (x - i0) * width + y - j0;
          if (a[x] === b[y]) {
            same(a[x++]);
            y++;
          } else if (lcs[k + width] >= lcs[k + 1]) remove(a[x++]);
          else add(b[y++]);
        }
      } else if (depth < 8) {
        const pairs = anchors(a, x, endX, b, y, endY);
        for (const p of pairs) {
          compare(x, p.x, y, p.y, depth + 1);
          same(a[p.x]);
          x = p.x + 1;
          y = p.y + 1;
        }
        if (pairs.length) {
          compare(x, endX, y, endY, depth + 1);
          x = endX;
          y = endY;
        }
      }
    }
    while (x < endX) remove(a[x++]);
    while (y < endY) add(b[y++]);
    while (endX < stop) same(a[endX++]);
  };
  compare(0, a.length, 0, b.length, 0);
  return rows;
}

// Within each changed range pair a deletion with the corresponding insertion.
// Keep original line numbers, including empty lines, and never cross context.
export type SideBySide = NumberedDiff | {
  type: 'changed'; left: string; right: string; leftLine: number; rightLine: number;
};
export function alignLineDiff(rows: NumberedDiff[]): SideBySide[] {
  const result: SideBySide[] = [];
  let left = 0, right = 0;
  for (const row of rows) {
    if (row.type === 'context') {
      left = right = result.push(row);
      continue;
    }
    const pos = row.type === 'removed' ? left++ : right++;
    const previous = result[pos];
    if (!previous) result.push(row);
    else {
      const a = row.type === 'removed' ? row : previous;
      const b = row.type === 'added' ? row : previous;
      result[pos] = { type: 'changed', left: a.left, right: b.right, leftLine: a.leftLine!, rightLine: b.rightLine! };
    }
  }
  return result;
}

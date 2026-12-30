import { previewSourceLine } from './previewSerializer';

export type PreviewAnchor = {
  line: number;
  top: number;
};

// Collect monotonic (line, scrollTop) anchors from preview elements carrying data-source-line.
export const collectPreviewAnchors = (
  previewPane: HTMLDivElement,
  previewContent: HTMLDivElement,
  totalLines: number
): PreviewAnchor[] => {
  const maxScroll = Math.max(0, previewPane.scrollHeight - previewPane.clientHeight);
  const paneRect = previewPane.getBoundingClientRect();
  const offset = previewPane.scrollTop - paneRect.top - 24;
  const elements = previewContent.querySelectorAll<HTMLElement>('[data-source-line]');

  const byLine = new Map<number, number>();
  elements.forEach((el) => {
    const line = previewSourceLine(el);
    if (!Number.isFinite(line)) return;
    const top = Math.max(0, el.getBoundingClientRect().top + offset);
    if (!byLine.has(line) || top < byLine.get(line)!) {
      byLine.set(line, top);
    }
  });

  const sorted = Array.from(byLine.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([line, top]) => ({ line, top }));

  const hasRealLayout = sorted.some((item) => item.top > 0);
  const lastLine = Math.max(1, totalLines - 1);
  if (!hasRealLayout) {
    return [
      { line: 0, top: 0 },
      { line: lastLine, top: maxScroll },
    ];
  }

  const anchors: PreviewAnchor[] = [{ line: 0, top: 0 }];
  for (const item of sorted) {
    const prev = anchors[anchors.length - 1];
    if (item.line <= prev.line) continue;
    const nextTop = Math.min(maxScroll, Math.max(prev.top, item.top));
    anchors.push({ line: item.line, top: nextTop });
  }

  const last = anchors[anchors.length - 1];
  if (last.line < lastLine) {
    anchors.push({ line: lastLine, top: maxScroll });
  } else {
    last.top = maxScroll;
  }

  return anchors;
};

function interval(anchors: PreviewAnchor[], value: number, key: 'line' | 'top') {
  let left = 0, right = anchors.length - 1;
  while (right - left > 1) {
    const mid = (left + right) >>> 1;
    if (anchors[mid][key] < value) left = mid;
    else right = mid;
  }
  return [anchors[left], anchors[right]];
}

export const mapSourceLineToPreviewScrollTop = (
  sourceLine: number,
  anchors: PreviewAnchor[],
  maxPreviewScroll: number
): number => {
  if (maxPreviewScroll <= 0 || anchors.length < 2) return 0;
  if (sourceLine <= anchors[0].line) return anchors[0].top;

  const last = anchors[anchors.length - 1];
  if (sourceLine >= last.line) return maxPreviewScroll;

  const [a, b] = interval(anchors, sourceLine, 'line');
  const ratio = (sourceLine - a.line) / Math.max(0.0001, b.line - a.line);
  return Math.min(maxPreviewScroll, Math.max(0, a.top + ratio * (b.top - a.top)));
};

export const mapPreviewScrollTopToSourceLine = (
  previewScrollTop: number,
  anchors: PreviewAnchor[],
  totalLines: number
): number => {
  if (anchors.length < 2 || previewScrollTop <= 0) return 0;
  const last = anchors[anchors.length - 1];
  if (previewScrollTop >= last.top) return Math.max(0, totalLines - 1);

  const [a, b] = interval(anchors, previewScrollTop, 'top');
  if (b.top - a.top <= 0.0001) return a.line;
  const ratio = (previewScrollTop - a.top) / (b.top - a.top);
  return a.line + ratio * (b.line - a.line);
};

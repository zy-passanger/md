import { useCallback, useEffect, useState } from 'react';

type Batch = { id: string; visible: string; latest: string; started: number };

// Only coalesce bursts from CodeMirror. Opening files, preview edits, menu
// actions and exports always use the current source without a delayed writeback.
export function usePreviewText(id: string, text: string) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const queue = useCallback((next: string) => {
    if (next.length < 4096) return;
    const now = performance.now();
    setBatch(prev => prev?.id === id
      ? { ...prev, latest: next }
      : { id, visible: text, latest: next, started: now });
  }, [id, text]);
  const flush = useCallback(() => setBatch(null), []);
  const busy = !!batch && batch.id === id && batch.latest === text;
  useEffect(() => {
    if (!batch) return;
    if (!busy) return flush();
    const settle = text.length > 100000 ? 140 : 75;
    const timer = window.setTimeout(flush, Math.min(settle, Math.max(0, batch.started + 700 - performance.now())));
    return () => window.clearTimeout(timer);
  }, [batch, busy, flush, text.length]);
  return { text: busy ? batch.visible : text, busy, queue, flush };
}

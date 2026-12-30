import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

const pageLength = 240;

// Keep DOM size bounded even on fully rewritten files. One shared scroll
// container lets both sides of the same row grow to fit wrapped text.
export function PagedDiff<T>({ rows, children }: { rows: T[]; children: (row: T, index: number) => ReactNode }) {
  const [position, setPosition] = useState({ rows, page: 0 });
  const container = useRef<HTMLDivElement>(null);
  if (position.rows !== rows) setPosition({ rows, page: 0 });
  const page = position.page;
  const from = page * pageLength;
  const pages = Math.ceil(rows.length / pageLength);
  useLayoutEffect(() => {
    const scroller = container.current?.parentElement;
    if (scroller) scroller.scrollTop = 0;
  }, [page, rows]);
  return (
    <div className="diff-content" ref={container}>
      {pages > 1 && (
        <div className="diff-navigation" role="group" aria-label="浏览差异">
          <button className="toolbar-btn icon-only" type="button" aria-label="上一页" disabled={!page}
            onClick={() => setPosition({ rows, page: page - 1 })}><Icon name="left" /></button>
          <span aria-live="polite">{page + 1} / {pages} 页</span>
          <button className="toolbar-btn icon-only" type="button" aria-label="下一页" disabled={page >= pages - 1}
            onClick={() => setPosition({ rows, page: page + 1 })}><Icon name="right" /></button>
          <input type="range" min={0} max={pages - 1} value={page} aria-label="跳到差异页"
            aria-valuetext={'第 ' + (page + 1) + ' 页'} onChange={e => setPosition({ rows, page: +e.target.value })} />
          <span>{rows.length} 行</span>
        </div>
      )}
      {rows.slice(from, from + pageLength).map(children)}
    </div>
  );
}

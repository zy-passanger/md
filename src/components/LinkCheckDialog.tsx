import { useEffect, useState } from 'react';
import type { EditorFile } from '../types/editor';
import { checkDocumentLinks, type NoteIndex, type LinkReport } from '../utils/links';

type Props = {
  fileId: string;
  snapshot: () => EditorFile[];
  index: NoteIndex;
  onGoToLine: (line: number, column: number) => void;
  onClose: () => void;
};

export function LinkCheckDialog({ fileId, snapshot, index, onGoToLine, onClose }: Props) {
  const [report, setReport] = useState<LinkReport | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [limit, setLimit] = useState(100);

  useEffect(() => {
    const controller = new AbortController();
    const files = snapshot();
    const active = files.find(f => f.id === fileId);
    setError('');
    setReport(null);
    setLimit(100);
    if (!active) setReport({ local: 0, skipped: 0, issues: [] });
    else void checkDocumentLinks(active, files, index, window.electronAPI ?? {}, controller.signal)
      .then(result => { if (!controller.signal.aborted) setReport(result); })
      .catch(() => { if (!controller.signal.aborted) setError('无法完成检查，请重试'); });
    return () => controller.abort();
  }, [fileId, snapshot, index, retry]);

  return (
    <div className="app-dialog-backdrop" onClick={onClose}>
      <section className="app-dialog link-check" role="dialog" aria-modal="true" aria-label="检查文档链接"
        data-testid="link-check" onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}>
        <header className="link-check-header">
          <h3>检查文档链接</h3>
          <button type="button" className="toolbar-btn" autoFocus aria-label="关闭" onClick={onClose}>×</button>
        </header>
        <div role="status" className="link-check-summary">
          {error || (!report ? '正在检查本地文件…' : <>
            <strong>{report.issues.length ? report.issues.length + ' 处需要处理' :
              report.local ? '本地链接均有效' : '没有本地链接'}</strong>
            <span>{report.local} 个本地引用 · 已跳过 {report.skipped} 个外部链接</span>
          </>)}
        </div>
        {report && report.issues.length > 0 && (
          <div className="link-check-list">
            {report.issues.slice(0, limit).map(({ kind, raw, issue, line }, i) => (
              <button key={i} type="button" data-testid={'link-issue-' + i}
                onClick={() => { onClose(); onGoToLine(line + 1, 1); }}>
                <span className="link-line">第 {line + 1} 行</span>
                <span className="link-target" title={raw}>{raw || '空链接'}</span>
                <span>{kind === 'wiki' ? '双链 · ' : ''}{issue}</span>
              </button>
            ))}
            {report.issues.length > limit && <button type="button" onClick={() => setLimit(n => n + 100)}>显示更多</button>}
          </div>
        )}
        <div className="app-dialog-actions">
          <button type="button" className="toolbar-btn" onClick={() => setRetry(n => n + 1)}>重新检查</button>
          <button type="button" className="toolbar-btn primary-btn" onClick={onClose}>完成</button>
        </div>
      </section>
    </div>
  );
}

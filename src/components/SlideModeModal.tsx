import { mountDiagram } from '../utils/diagramSvg';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MermaidAPI } from '../types/editor';
import { ensureMermaidLoaded, renderMarkdownDocument } from '../utils/markdown';
import { parseDocumentFrontMatter } from '../utils/frontMatter';

interface SlideModeModalProps {
  title: string;
  content: string;
  currentFilePath: string | null;
  mermaidRef: React.MutableRefObject<MermaidAPI | null>;
  mermaidInitRef: React.MutableRefObject<boolean>;
  onClose: () => void;
}

export const splitMarkdownToSlides = (markdown: string): string[] => {
  const { body } = parseDocumentFrontMatter(markdown);
  const lines = body.replace(/\r\n/g, '\n').split('\n');

  // Primary split: horizontal rule `---` outside code fences
  const hrSlides: string[] = [];
  let buf: string[] = [];
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      buf.push(line);
      continue;
    }
    if (!inFence && /^---+$/.test(trimmed)) {
      const chunk = buf.join('\n').trim();
      if (chunk) hrSlides.push(chunk);
      buf = [];
      continue;
    }
    buf.push(line);
  }
  const tail = buf.join('\n').trim();
  if (tail) hrSlides.push(tail);
  if (hrSlides.length >= 2) return hrSlides;

  // Fallback split: H1/H2 headings when user hasn't added `---` slide dividers
  const headingSlides: string[] = [];
  let hBuf: string[] = [];
  inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      hBuf.push(line);
      continue;
    }
    if (!inFence && /^#{1,2}\s+/.test(line) && hBuf.join('\n').trim()) {
      headingSlides.push(hBuf.join('\n').trim());
      hBuf = [line];
      continue;
    }
    hBuf.push(line);
  }
  const hTail = hBuf.join('\n').trim();
  if (hTail) headingSlides.push(hTail);
  if (headingSlides.length > 0) return headingSlides;

  return [body.trim() || '# 空演示文稿'];
};

export const SlideModeModal: React.FC<SlideModeModalProps> = React.memo(
  ({ title, content, currentFilePath, mermaidRef, mermaidInitRef, onClose }) => {
    const slides = useMemo(() => splitMarkdownToSlides(content), [content]);
    const [currentIdx, setCurrentIdx] = useState(0);
    const [showGrid, setShowGrid] = useState(false);
    const slideContentRef = useRef<HTMLDivElement>(null);

    const safeIdx = Math.min(currentIdx, Math.max(0, slides.length - 1));
    const activeSlideMd = slides[safeIdx] || '';

    const renderedSlideHtml = useMemo(
      () => renderMarkdownDocument(activeSlideMd, currentFilePath).renderedHtml,
      [activeSlideMd, currentFilePath]
    );

    useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (showGrid) setShowGrid(false);
          else onClose();
          return;
        }
        if (event.key === 'g' || event.key === 'G') {
          event.preventDefault();
          setShowGrid((v) => !v);
          return;
        }
        if (showGrid) return;
        if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
          event.preventDefault();
          setCurrentIdx((idx) => Math.min(slides.length - 1, idx + 1));
        } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
          event.preventDefault();
          setCurrentIdx((idx) => Math.max(0, idx - 1));
        } else if (event.key === 'Home') {
          event.preventDefault();
          setCurrentIdx(0);
        } else if (event.key === 'End') {
          event.preventDefault();
          setCurrentIdx(slides.length - 1);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose, showGrid, slides.length]);

    // Render any Mermaid diagrams inside the active slide
    useEffect(() => {
      const el = slideContentRef.current;
      if (!el || showGrid) return;
      const mermaidNodes = Array.from(el.querySelectorAll('.mermaid')) as HTMLElement[];
      if (mermaidNodes.length === 0) return;

      let cancelled = false;
      void ensureMermaidLoaded(mermaidRef, mermaidInitRef).then(async (mermaid) => {
        for (let i = 0; i < mermaidNodes.length; i += 1) {
          if (cancelled) return;
          const node = mermaidNodes[i];
          const source = node.getAttribute('data-source') || node.textContent || '';
          try {
            const { svg } = await mermaid.render(`slide-mermaid-${Date.now()}-${i}`, source);
            if (!cancelled) mountDiagram(node, svg);
          } catch {
            // keep source fallback
          }
        }
      });

      return () => {
        cancelled = true;
      };
    }, [mermaidInitRef, mermaidRef, renderedSlideHtml, showGrid]);

    const progressPct = slides.length > 0 ? Math.round(((safeIdx + 1) / slides.length) * 100) : 100;

    return (
      <div className="slide-overlay" data-testid="slide-mode-modal" role="dialog" aria-modal="true" aria-label="幻灯片演示">
        <div className="slide-topbar">
          <span className="slide-deck-title">{title}</span>
          <div className="slide-topbar-actions">
            <button
              type="button"
              className={`toolbar-btn ${showGrid ? 'is-active' : ''}`}
              data-testid="slide-grid-toggle"
              onClick={() => setShowGrid((v) => !v)}
              title="切换总览网格 (G)"
            >
              总览 (G)
            </button>
            <button
              type="button"
              className="toolbar-btn primary-btn"
              data-testid="slide-exit-btn"
              onClick={onClose}
            >
              退出演示 (Esc)
            </button>
          </div>
        </div>

        {showGrid ? (
          <div className="slide-grid-view" data-testid="slide-grid-view">
            {slides.map((slideMd, idx) => {
              const firstLine = slideMd.split('\n').find((l) => l.trim()) || `第 ${idx + 1} 页`;
              return (
                <button
                  key={idx}
                  type="button"
                  className={`slide-grid-card ${idx === safeIdx ? 'active' : ''}`}
                  onClick={() => {
                    setCurrentIdx(idx);
                    setShowGrid(false);
                  }}
                >
                  <span className="slide-grid-num">#{idx + 1}</span>
                  <strong className="slide-grid-heading">{firstLine.replace(/^#+\s*/, '')}</strong>
                  <span className="slide-grid-preview">{slideMd.slice(0, 120)}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="slide-stage">
            <div
              ref={slideContentRef}
              className="slide-card markdown-body"
              data-testid="slide-stage-content"
              dangerouslySetInnerHTML={{ __html: renderedSlideHtml }}
            />
          </div>
        )}

        <div className="slide-footer">
          <div className="slide-progress-bar">
            <div className="slide-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="slide-controls">
            <button
              type="button"
              className="toolbar-btn"
              data-testid="slide-prev-btn"
              disabled={safeIdx === 0}
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
            >
              ← 上一页
            </button>
            <span className="slide-counter" data-testid="slide-counter">
              {safeIdx + 1} / {slides.length}
            </span>
            <button
              type="button"
              className="toolbar-btn"
              data-testid="slide-next-btn"
              disabled={safeIdx >= slides.length - 1}
              onClick={() => setCurrentIdx((i) => Math.min(slides.length - 1, i + 1))}
            >
              下一页 →
            </button>
          </div>
        </div>
      </div>
    );
  }
);

SlideModeModal.displayName = 'SlideModeModal';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface ImageLightboxProps {
  src?: string;
  svgMarkup?: string;
  alt: string;
  onClose: () => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({ src, svgMarkup, alt, onClose }) => {
  const [scale, setScale] = useState(1);

  const stageRef = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  // A centered transform creates negative, unreachable scroll offsets at 350%.
  // Scale the actual box and preserve the center of the visible region.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const media = stage?.firstElementChild;
    if (!stage || !(media instanceof HTMLElement)) return;
    const resize = () => {
      const image = media instanceof HTMLImageElement ? media : null;
      const svg = media.querySelector('svg');
      const box = svg?.viewBox?.baseVal;
      const width = image?.naturalWidth || box?.width || svg?.width?.baseVal.value;
      const height = image?.naturalHeight || box?.height || svg?.height?.baseVal.value;
      if (!width || !height || !stage.clientWidth || !stage.clientHeight) return;
      const x = (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth;
      const y = (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight;
      const padding = svg ? 40 : 0;
      const fit = Math.min((stage.clientWidth - 24 - padding) / width, (stage.clientHeight - 24 - padding) / height,
        svg ? Math.max(1, 360 / width) : 1);
      const ratio = scale * Math.max(0, fit);
      media.style.width = width * ratio + padding + 'px';
      media.style.height = height * ratio + padding + 'px';
      stage.scrollLeft = stage.scrollWidth * x - stage.clientWidth / 2;
      stage.scrollTop = stage.scrollHeight * y - stage.clientHeight / 2;
      stage.classList.toggle('can-pan', stage.scrollWidth > stage.clientWidth || stage.scrollHeight > stage.clientHeight);
    };
    resize();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(stage);
    media.addEventListener('load', resize);
    return () => {
      observer?.disconnect();
      media.removeEventListener('load', resize);
    };
  }, [scale, src, svgMarkup]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === '+' || event.key === '=') {
        setScale((s) => Math.min(3.5, Math.round((s + 0.25) * 100) / 100));
      } else if (event.key === '-') {
        setScale((s) => Math.max(0.5, Math.round((s - 0.25) * 100) / 100));
      } else if (event.key === '0') {
        setScale(1);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div
      className="image-lightbox-backdrop"
      data-testid="image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={svgMarkup ? '流程图放大预览' : '图片放大预览'}
      onClick={onClose}
    >
      <div className="image-lightbox-toolbar" onClick={(e) => e.stopPropagation()}>
        <span className="image-lightbox-caption">{alt || (svgMarkup ? '流程图预览' : '图片预览')}</span>
        <div className="image-lightbox-controls">
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => setScale((s) => Math.max(0.5, Math.round((s - 0.25) * 100) / 100))}
            disabled={scale <= .5}
            title="缩小 (-)"
          >
            −
          </button>
          <button type="button" className="toolbar-btn" onClick={() => setScale(1)} title="重置为 100% (0)">
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => setScale((s) => Math.min(3.5, Math.round((s + 0.25) * 100) / 100))}
            disabled={scale >= 3.5}
            title="放大 (+)"
          >
            +
          </button>
          <button
            type="button"
            className="toolbar-btn"
            data-testid="close-image-lightbox"
            onClick={onClose}
            title="关闭 (Esc)"
          >
            关闭
          </button>
        </div>
      </div>

      <div className="image-lightbox-stage" ref={stageRef} tabIndex={0} aria-label="预览，可用方向键滚动"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={e => {
          const area = e.currentTarget;
          if (e.button !== 0 || !area.classList.contains('can-pan') || e.target === area) return;
          area.setPointerCapture(e.pointerId);
          pan.current = { x: e.clientX, y: e.clientY, left: area.scrollLeft, top: area.scrollTop };
        }}
        onPointerMove={e => {
          if (!pan.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const { x, y, left, top } = pan.current;
          e.currentTarget.scrollTo(left + x - e.clientX, top + y - e.clientY);
        }}
        onLostPointerCapture={() => { pan.current = null; }}
        onDoubleClick={() => setScale(s => s === 1 ? 1.75 : 1)}
      >
        {svgMarkup ? (
          <div
            className="image-lightbox-svg-stage"
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        ) : (
          <img
            src={src}
            alt={alt}
            className="image-lightbox-img"
            draggable={false}
          />
        )}
      </div>
    </div>
  );
};

import React from 'react';
import type { BacklinkItem, HeadingItem } from '../types/editor';

interface OutlinePanelProps {
  headings: HeadingItem[];
  activeHeadingId: string | null;
  backlinks: BacklinkItem[];
  onSelectHeading: (heading: HeadingItem) => void;
  onSelectBacklink: (item: BacklinkItem) => void;
  onClose: () => void;
}

export const OutlinePanel: React.FC<OutlinePanelProps> = React.memo(
  ({ headings, activeHeadingId, backlinks, onSelectHeading, onSelectBacklink, onClose }) => {
    return (
      <aside className="outline-panel" data-testid="outline-panel" aria-label="文档大纲与反向链接">
        <div className="outline-panel-header">
          <span className="outline-panel-title">大纲</span>
          <span className="sidebar-badge">{headings.length}</span>
          <button
            type="button"
            className="sidebar-icon-btn outline-close-btn"
            onClick={onClose}
            title="收起大纲"
            aria-label="收起大纲"
          >
            ×
          </button>
        </div>

        <div className="outline-list" data-testid="toc-container">
          {headings.length > 0 ? (
            headings.map((heading) => (
              <button
                key={heading.id}
                type="button"
                data-testid={`outline-item-${heading.id}`}
                className={`outline-item level-${Math.min(4, heading.level)} ${
                  activeHeadingId === heading.id ? 'active' : ''
                }`}
                onClick={() => onSelectHeading(heading)}
                title={heading.text}
              >
                {heading.text}
              </button>
            ))
          ) : (
            <div className="sidebar-empty">暂无标题</div>
          )}
        </div>

        <div className="outline-backlinks" data-testid="backlinks-panel">
          <div className="outline-panel-header outline-backlinks-header">
            <span className="outline-panel-title">反向链接</span>
            <span className="sidebar-badge">{backlinks.length}</span>
          </div>
          <div className="outline-backlinks-list">
            {backlinks.length > 0 ? (
              backlinks.map((item) => (
                <button
                  key={item.fileId}
                  type="button"
                  data-testid={`backlink-item-${item.fileId}`}
                  className="outline-backlink-item"
                  onClick={() => onSelectBacklink(item)}
                  title={item.path || item.name}
                >
                  <div className="outline-backlink-name">{item.name}</div>
                  <div className="outline-backlink-snippet">{item.snippet}</div>
                </button>
              ))
            ) : (
              <div className="sidebar-empty">暂无反向链接</div>
            )}
          </div>
        </div>
      </aside>
    );
  }
);

OutlinePanel.displayName = 'OutlinePanel';

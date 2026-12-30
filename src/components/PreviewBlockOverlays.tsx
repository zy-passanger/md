import { uniqueDiagramSvg } from '../utils/diagramSvg';
import React, { useEffect, useRef, useState } from 'react';
import type { MermaidAPI } from '../types/editor';
import {
  buildMermaidFallbackSvg,
  ensureKatexLoaded,
  ensureMermaidLoaded,
  isMermaidRenderCompatibilityError,
} from '../utils/markdown';

export type TableToolbarState = {
  table: HTMLTableElement;
  rowIndex: number;
  colIndex: number;
  align: 'left' | 'center' | 'right' | '';
  top: number;
  left: number;
};

export type BlockHandleState = {
  block: HTMLElement;
  top: number;
  left: number;
  flipUp?: boolean;
  isTextConvertible: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
};

export type InlinePopoverState =
  | {
      kind: 'katex';
      element: HTMLElement;
      displayMode: boolean;
      value: string;
      top: number;
      left: number;
    }
  | {
      kind: 'mermaid';
      blockEl: HTMLElement;
      mermaidEl: HTMLElement;
      value: string;
      top: number;
      left: number;
    }
  | null;

interface PreviewBlockOverlaysProps {
  isActuallyEditable: boolean;
  tableToolbar: TableToolbarState | null;
  blockHandle: BlockHandleState | null;
  blockMenuOpen: boolean;
  dropIndicatorTop: number | null;
  inlinePopover: InlinePopoverState;
  mermaidRef: React.MutableRefObject<MermaidAPI | null>;
  mermaidInitRef: React.MutableRefObject<boolean>;
  onTableAction: (action: 'add-row' | 'del-row' | 'add-col' | 'del-col' | 'align-left' | 'align-center' | 'align-right' | 'delete') => void;
  onToggleBlockMenu: () => void;
  onBlockDragStart: (e: React.DragEvent<HTMLButtonElement>) => void;
  onBlockDragEnd: () => void;
  onBlockAction: (action: 'move-up' | 'move-down' | 'duplicate' | 'delete' | 'to-p' | 'to-h2' | 'to-h3' | 'to-quote' | 'to-todo') => void;
  onApplyInlinePopover: (nextValue: string) => void;
  onOpenMermaidStudio?: (source: string, element: HTMLElement) => void;
  onCloseInlinePopover: () => void;
}

export const PreviewBlockOverlays: React.FC<PreviewBlockOverlaysProps> = React.memo(
  ({
    isActuallyEditable,
    tableToolbar,
    blockHandle,
    blockMenuOpen,
    dropIndicatorTop,
    inlinePopover,
    mermaidRef,
    mermaidInitRef,
    onTableAction,
    onToggleBlockMenu,
    onBlockDragStart,
    onBlockDragEnd,
    onBlockAction,
    onApplyInlinePopover,
    onOpenMermaidStudio,
    onCloseInlinePopover,
  }) => {
    const [draftValue, setDraftValue] = useState('');
    const [livePreviewHtml, setLivePreviewHtml] = useState('');
    const [liveError, setLiveError] = useState('');
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
      if (!inlinePopover) {
        setDraftValue('');
        setLivePreviewHtml('');
        setLiveError('');
        return;
      }
      setDraftValue(inlinePopover.value);
      setLiveError('');
      window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 20);
    }, [inlinePopover]);

    // Live render preview inside the KaTeX or Mermaid inline popover
    useEffect(() => {
      if (!inlinePopover) return;
      let cancelled = false;

      if (inlinePopover.kind === 'katex') {
        void ensureKatexLoaded().then((katex) => {
          if (cancelled || !katex) return;
          try {
            const html = katex.renderToString(draftValue || '\\text{ }', {
              displayMode: inlinePopover.displayMode,
              throwOnError: false,
            });
            setLivePreviewHtml(html);
            setLiveError('');
          } catch (err) {
            setLiveError(err instanceof Error ? err.message : '公式语法错误');
          }
        });
        return () => {
          cancelled = true;
        };
      }

      const timer = window.setTimeout(() => {
        void (async () => {
          try {
            const mermaid = await ensureMermaidLoaded(mermaidRef, mermaidInitRef);
            await mermaid.parse(draftValue, { suppressErrors: false });
            let svg = '';
            try {
              const rendered = await mermaid.render(`inline-mermaid-${Date.now()}`, draftValue);
              svg = rendered.svg;
            } catch (renderErr) {
              if (!isMermaidRenderCompatibilityError(renderErr)) throw renderErr;
              svg = buildMermaidFallbackSvg(draftValue);
            }
            if (!cancelled) {
              setLivePreviewHtml(uniqueDiagramSvg(svg));
              setLiveError('');
            }
          } catch (err) {
            if (!cancelled) {
              setLivePreviewHtml('');
              setLiveError(err instanceof Error ? err.message.split('\n')[0] : '流程图语法有误');
            }
          }
        })();
      }, 180);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }, [draftValue, inlinePopover, mermaidInitRef, mermaidRef]);

    return (
      <>
        {/* Floating Table Micro-Toolbar */}
        {isActuallyEditable && tableToolbar && (
          <div
            className="preview-table-toolbar"
            data-testid="preview-table-toolbar"
            style={{ top: `${tableToolbar.top}px`, left: `${tableToolbar.left}px` }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              className="table-micro-btn"
              data-testid="table-add-row"
              title="在当前行下方插入一行"
              onClick={() => onTableAction('add-row')}
            >
              +行
            </button>
            <button
              type="button"
              className="table-micro-btn"
              data-testid="table-add-col"
              title="在当前列右侧插入一列"
              onClick={() => onTableAction('add-col')}
            >
              +列
            </button>
            <button
              type="button"
              className="table-micro-btn"
              data-testid="table-del-row"
              title="删除当前行"
              onClick={() => onTableAction('del-row')}
            >
              删行
            </button>
            <button
              type="button"
              className="table-micro-btn"
              data-testid="table-del-col"
              title="删除当前列"
              onClick={() => onTableAction('del-col')}
            >
              删列
            </button>
            <span className="table-micro-sep" />
            <button
              type="button"
              className={`table-micro-btn ${tableToolbar.align === 'left' ? 'is-active' : ''}`}
              data-testid="table-align-left"
              title="当前列左对齐"
              onClick={() => onTableAction('align-left')}
            >
              左
            </button>
            <button
              type="button"
              className={`table-micro-btn ${tableToolbar.align === 'center' ? 'is-active' : ''}`}
              data-testid="table-align-center"
              title="当前列居中对齐"
              onClick={() => onTableAction('align-center')}
            >
              中
            </button>
            <button
              type="button"
              className={`table-micro-btn ${tableToolbar.align === 'right' ? 'is-active' : ''}`}
              data-testid="table-align-right"
              title="当前列右对齐"
              onClick={() => onTableAction('align-right')}
            >
              右
            </button>
            <span className="table-micro-sep" />
            <button
              type="button"
              className="table-micro-btn is-danger"
              data-testid="table-delete-btn"
              title="删除整个表格"
              onClick={() => onTableAction('delete')}
            >
              ×
            </button>
          </div>
        )}

        {/* Block Hover Drag Handle (⋮⋮) & Quick Action Menu */}
        {isActuallyEditable && blockHandle && (
          <div
            className="preview-block-handle-wrap"
            style={{ top: `${blockHandle.top}px`, left: `${blockHandle.left}px` }}
          >
            <button
              type="button"
              draggable
              className={`preview-block-handle ${blockMenuOpen ? 'is-open' : ''}`}
              data-testid="preview-block-handle"
              title="拖拽移动整块 · 点击打开块菜单"
              onDragStart={onBlockDragStart}
              onDragEnd={onBlockDragEnd}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleBlockMenu();
              }}
            >
              ⋮⋮
            </button>

            {blockMenuOpen && (
              <div
                className={`preview-block-menu ${blockHandle.flipUp ? 'flip-up' : ''}`}
                data-testid="preview-block-menu"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid="block-move-up"
                  disabled={!blockHandle.canMoveUp}
                  onClick={() => onBlockAction('move-up')}
                >
                  <span>上移一块</span>
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid="block-move-down"
                  disabled={!blockHandle.canMoveDown}
                  onClick={() => onBlockAction('move-down')}
                >
                  <span>下移一块</span>
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid="block-duplicate"
                  onClick={() => onBlockAction('duplicate')}
                >
                  <span>复制整块</span>
                </button>

                {blockHandle.isTextConvertible && (
                  <>
                    <div className="context-menu-divider" />
                    <div className="block-convert-row">
                      <button
                        type="button"
                        className="block-convert-btn"
                        data-testid="block-convert-p"
                        onClick={() => onBlockAction('to-p')}
                      >
                        正文
                      </button>
                      <button
                        type="button"
                        className="block-convert-btn"
                        data-testid="block-convert-h2"
                        onClick={() => onBlockAction('to-h2')}
                      >
                        H2
                      </button>
                      <button
                        type="button"
                        className="block-convert-btn"
                        data-testid="block-convert-h3"
                        onClick={() => onBlockAction('to-h3')}
                      >
                        H3
                      </button>
                      <button
                        type="button"
                        className="block-convert-btn"
                        data-testid="block-convert-quote"
                        onClick={() => onBlockAction('to-quote')}
                      >
                        引用
                      </button>
                      <button
                        type="button"
                        className="block-convert-btn"
                        data-testid="block-convert-todo"
                        onClick={() => onBlockAction('to-todo')}
                      >
                        待办
                      </button>
                    </div>
                  </>
                )}

                <div className="context-menu-divider" />
                <button
                  type="button"
                  className="context-menu-item danger"
                  data-testid="block-delete"
                  onClick={() => onBlockAction('delete')}
                >
                  <span>删除整块</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Horizontal Drop Indicator Line during Block Drag Reordering */}
        {dropIndicatorTop !== null && (
          <div
            className="preview-block-drop-indicator"
            style={{ top: `${dropIndicatorTop}px` }}
          />
        )}

        {/* Inline KaTeX / Mermaid Popover Editor */}
        {inlinePopover && (
          <div
            className={`preview-inline-editor-popover ${inlinePopover.kind === 'mermaid' ? 'is-mermaid' : ''}`}
            data-testid={inlinePopover.kind === 'katex' ? 'preview-katex-popover' : 'preview-mermaid-popover'}
            style={{ top: `${inlinePopover.top}px`, left: `${inlinePopover.left}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="inline-popover-header">
              <span>{inlinePopover.kind === 'katex' ? '编辑数学公式 (LaTeX)' : '编辑流程图 (Mermaid)'}</span>
              <button
                type="button"
                className="ghost-close-btn"
                aria-label="关闭浮层"
                onClick={onCloseInlinePopover}
              >
                ×
              </button>
            </div>
            <textarea
              ref={textareaRef}
              className="inline-popover-textarea"
              data-testid={inlinePopover.kind === 'katex' ? 'preview-katex-input' : 'preview-mermaid-input'}
              rows={inlinePopover.kind === 'mermaid' ? 6 : 3}
              value={draftValue}
              spellCheck={false}
              onChange={(e) => setDraftValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onCloseInlinePopover();
                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  onApplyInlinePopover(draftValue);
                }
              }}
            />
            {liveError ? (
              <div className="inline-popover-error">{liveError}</div>
            ) : livePreviewHtml ? (
              <div
                className={`inline-popover-preview ${inlinePopover.kind === 'mermaid' ? 'is-svg' : ''}`}
                dangerouslySetInnerHTML={{ __html: livePreviewHtml }}
              />
            ) : null}
            <div className="inline-popover-footer">
              {inlinePopover.kind === 'mermaid' && onOpenMermaidStudio && (
                <button
                  type="button"
                  className="toolbar-btn"
                  onClick={() => {
                    if (inlinePopover.kind === 'mermaid') onOpenMermaidStudio(draftValue, inlinePopover.blockEl);
                    onCloseInlinePopover();
                  }}
                >
                  打开工作台
                </button>
              )}
              <div className="inline-popover-actions">
                <button type="button" className="toolbar-btn" onClick={onCloseInlinePopover}>
                  取消
                </button>
                <button
                  type="button"
                  className="toolbar-btn primary-btn"
                  data-testid={inlinePopover.kind === 'katex' ? 'preview-katex-save' : 'preview-mermaid-save'}
                  onClick={() => onApplyInlinePopover(draftValue)}
                >
                  应用 (⌘↩)
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }
);

PreviewBlockOverlays.displayName = 'PreviewBlockOverlays';

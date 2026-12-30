import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ContextMenuState, EditorFile, ProjectFolder } from '../types/editor';

interface ContextMenuProps {
  contextMenu: Exclude<ContextMenuState, null>;
  openFiles: EditorFile[];
  orderedProjects: ProjectFolder[];
  pinnedFileIdSet: Set<string>;
  hasClosedTabs: boolean;
  previewEditable?: boolean;
  onClose: () => void;
  onSetMenu: (menu: ContextMenuState) => void;
  onRenameProject: (projectId: string) => void;
  onCreateFileInProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onTogglePinTab: (fileId: string) => void;
  onDetachFile: (file: EditorFile) => void;
  onRenameFile: (fileId: string) => void;
  onRevealInFinder: (filePath: string) => void;
  onCopyFilePath: (filePath: string) => void;
  onViewGitDiff: (file: EditorFile) => void;
  onSaveAllTabs: () => void;
  onReopenClosedTab: () => void;
  onCloseOtherTabs: (keepIndex: number) => void;
  onCloseTabsToRight: (fromIndex: number) => void;
  onCloseTab: (index: number, e: React.MouseEvent) => void;
  onSwitchFile: (index: number) => void;
  onMoveFileToProject: (fileId: string, projectId: string) => void;
  onMoveFileToTrash: (fileId: string) => void;
  // Editor & Preview body context actions
  onCutSelection: () => void;
  onCopySelection: (text: string) => void;
  onPasteClipboard: () => void;
  onPastePlainText: () => void;
  onSelectAllEditor: () => void;
  onSelectAllPreview: () => void;
  onCopyRichText: () => void;
  onFindText: (text?: string) => void;
  onApplyInlineFormat: (marker: string) => void;
  onApplyHeading: (level: number) => void;
  onApplyLinkFormat: () => void;
  onOpenTableStudio: () => void;
  onInsertQuickTable: () => void;
  onAlignCurrentTable: () => void;
  onInsertCodeBlock: (lang?: string) => void;
  onFormatCurrentCodeBlock: () => void;
  onOpenFlowchartStudio: () => void;
  onInsertCallout: () => void;
  onInsertSnippet: (snippet: string) => void;
  onExportPdf: () => void;
  onExportHtml: () => void;
  onExportWord: () => void;
  onExportLongImage: () => void;
}

const CODE_LANG_ITEMS = [
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'python', label: 'Python' },
  { id: 'sql', label: 'SQL' },
  { id: 'bash', label: 'Bash' },
  { id: 'json', label: 'JSON' },
  { id: 'yaml', label: 'YAML' },
];

const SubmenuPanel: React.FC<{
  flipLeft: boolean;
  testId?: string;
  children: React.ReactNode;
}> = ({ flipLeft, testId, children }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const [offsetTop, setOffsetTop] = useState(-5);
  const [actualFlipLeft, setActualFlipLeft] = useState(flipLeft);
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    const el = panelRef.current;
    const wrap = el?.parentElement;
    if (!el || !wrap) return;

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const margin = 8;

    const wrapRect = wrap.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const panelWidth = rect.width || 168;
    const panelHeight = rect.height || 0;

    // Auto horizontal flip based on actual measured submenu width
    const fitsRight = wrapRect.right + 4 + panelWidth <= vw - margin;
    const fitsLeft = wrapRect.left - 4 - panelWidth >= margin;
    setActualFlipLeft(flipLeft ? fitsLeft || !fitsRight : !fitsRight && fitsLeft);

    // Auto vertical clamping so the submenu never overflows past window bottom or top
    const availableHeight = Math.max(120, vh - margin * 2);
    const effectiveHeight = Math.min(panelHeight, availableHeight);
    setMaxHeight(panelHeight > availableHeight ? availableHeight : undefined);

    const defaultViewportTop = wrapRect.top - 5;
    let clampedViewportTop = defaultViewportTop;
    if (defaultViewportTop + effectiveHeight > vh - margin) {
      clampedViewportTop = vh - margin - effectiveHeight;
    }
    if (clampedViewportTop < margin) {
      clampedViewportTop = margin;
    }
    setOffsetTop(Math.round(clampedViewportTop - wrapRect.top));
  }, [flipLeft]);

  return (
    <div
      ref={panelRef}
      data-testid={testId}
      className={`context-submenu ${actualFlipLeft ? 'flip-left' : ''}`}
      style={{
        top: `${offsetTop}px`,
        ...(maxHeight ? { maxHeight: `${maxHeight}px`, overflowY: 'auto' } : undefined),
      }}
    >
      {children}
    </div>
  );
};

export const ContextMenu: React.FC<ContextMenuProps> = React.memo(
  ({
    contextMenu,
    openFiles,
    orderedProjects,
    pinnedFileIdSet,
    hasClosedTabs,
    previewEditable = true,
    onClose,
    onSetMenu,
    onRenameProject,
    onCreateFileInProject,
    onDeleteProject,
    onTogglePinTab,
    onDetachFile,
    onRenameFile,
    onRevealInFinder,
    onCopyFilePath,
    onViewGitDiff,
    onSaveAllTabs,
    onReopenClosedTab,
    onCloseOtherTabs,
    onCloseTabsToRight,
    onCloseTab,
    onSwitchFile,
    onMoveFileToProject,
    onMoveFileToTrash,
    onCutSelection,
    onCopySelection,
    onPasteClipboard,
    onPastePlainText,
    onSelectAllEditor,
    onSelectAllPreview,
    onCopyRichText,
    onFindText,
    onApplyInlineFormat,
    onApplyHeading,
    onApplyLinkFormat,
    onOpenTableStudio,
    onInsertQuickTable,
    onAlignCurrentTable,
    onInsertCodeBlock,
    onFormatCurrentCodeBlock,
    onOpenFlowchartStudio,
    onInsertCallout,
    onInsertSnippet,
    onExportPdf,
    onExportHtml,
    onExportWord,
    onExportLongImage,
  }) => {
    const menuRef = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState({ left: contextMenu.x, top: contextMenu.y });
    const [submenuFlipLeft, setSubmenuFlipLeft] = useState(false);
    const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);

    useEffect(() => {
      setOpenSubmenu(null);
    }, [contextMenu]);

    useLayoutEffect(() => {
      const el = menuRef.current;
      if (!el) {
        setPos({ left: contextMenu.x, top: contextMenu.y });
        return;
      }
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const margin = 8;
      const nextLeft = Math.max(margin, Math.min(contextMenu.x, vw - rect.width - margin));
      const nextTop = Math.max(margin, Math.min(contextMenu.y, vh - rect.height - margin));
      setPos({ left: nextLeft, top: nextTop });
      setSubmenuFlipLeft(nextLeft + rect.width + 188 > vw - margin);
    }, [contextMenu]);

    const targetFile =
      contextMenu.type === 'tab'
        ? openFiles[contextMenu.index]
        : contextMenu.type === 'file'
          ? openFiles.find((f) => f.id === contextMenu.fileId)
          : undefined;

    const testId =
      contextMenu.type === 'editor'
        ? 'editor-context-menu'
        : contextMenu.type === 'preview'
          ? 'preview-context-menu'
          : 'context-menu';

    return (
      <div
        ref={menuRef}
        data-testid={testId}
        className={`context-menu ${contextMenu.type === 'editor' || contextMenu.type === 'preview' ? 'context-menu-body' : ''}`}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {contextMenu.type === 'editor' || contextMenu.type === 'preview' ? (
          (() => {
            const isPreview = contextMenu.type === 'preview';
            const canEditHere = !isPreview || previewEditable;
            return (
              <>
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid={isPreview ? 'ctx-preview-cut' : 'ctx-editor-cut'}
                  disabled={!contextMenu.hasSelection || !canEditHere}
                  onMouseEnter={() => setOpenSubmenu(null)}
                  onClick={() => {
                    onCutSelection();
                    onClose();
                  }}
                >
                  <span>剪切</span>
                  <span className="context-menu-shortcut">⌘X</span>
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid={isPreview ? 'ctx-preview-copy' : 'ctx-editor-copy'}
                  disabled={!contextMenu.hasSelection}
                  onMouseEnter={() => setOpenSubmenu(null)}
                  onClick={() => {
                    onCopySelection(contextMenu.selectedText);
                    onClose();
                  }}
                >
                  <span>复制</span>
                  <span className="context-menu-shortcut">⌘C</span>
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid={isPreview ? 'ctx-preview-paste' : 'ctx-editor-paste'}
                  disabled={!canEditHere}
                  onMouseEnter={() => setOpenSubmenu(null)}
                  onClick={() => {
                    onPasteClipboard();
                    onClose();
                  }}
                >
                  <span>粘贴</span>
                  <span className="context-menu-shortcut">⌘V</span>
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid={isPreview ? 'ctx-preview-paste-plain' : 'ctx-editor-paste-plain'}
                  disabled={!canEditHere}
                  onMouseEnter={() => setOpenSubmenu(null)}
                  onClick={() => {
                    onPastePlainText();
                    onClose();
                  }}
                >
                  <span>粘贴为纯文本</span>
                  <span className="context-menu-shortcut">⇧⌘V</span>
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid={isPreview ? 'ctx-preview-select-all' : 'ctx-editor-select-all'}
                  onMouseEnter={() => setOpenSubmenu(null)}
                  onClick={() => {
                    if (isPreview) {
                      onSelectAllPreview();
                    } else {
                      onSelectAllEditor();
                    }
                    onClose();
                  }}
                >
                  <span>全选</span>
                  <span className="context-menu-shortcut">⌘A</span>
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  data-testid={isPreview ? 'ctx-preview-find' : 'ctx-editor-find'}
                  onMouseEnter={() => setOpenSubmenu(null)}
                  onClick={() => {
                    onFindText(contextMenu.hasSelection ? contextMenu.selectedText : undefined);
                    onClose();
                  }}
                >
                  <span>{contextMenu.hasSelection ? '查找选中内容' : '查找与替换'}</span>
                  <span className="context-menu-shortcut">⌘F</span>
                </button>

                <div className="context-menu-divider" />

                {/* Submenu: 格式 */}
                <div
                  className="context-submenu-wrap"
                  onMouseEnter={() => setOpenSubmenu('format')}
                  onMouseLeave={() => setOpenSubmenu((cur) => (cur === 'format' ? null : cur))}
                >
                  <button
                    type="button"
                    className={`context-menu-item ${openSubmenu === 'format' ? 'is-submenu-open' : ''}`}
                    data-testid={isPreview ? 'ctx-preview-submenu-format' : 'ctx-submenu-format'}
                    disabled={!canEditHere}
                    onClick={() => setOpenSubmenu((cur) => (cur === 'format' ? null : 'format'))}
                  >
                    <span>格式</span>
                    <span className="context-menu-arrow">▸</span>
                  </button>
                  {openSubmenu === 'format' && canEditHere && (
                    <SubmenuPanel flipLeft={submenuFlipLeft}>
                      <button
                        type="button"
                        className="context-menu-item"
                        data-testid={isPreview ? 'ctx-preview-format-bold' : 'ctx-format-bold'}
                        onClick={() => {
                          onApplyInlineFormat('**');
                          onClose();
                        }}
                      >
                        <span>加粗</span>
                        <span className="context-menu-shortcut">⌘B</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onApplyInlineFormat('*');
                          onClose();
                        }}
                      >
                        <span>斜体</span>
                        <span className="context-menu-shortcut">⌘I</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onApplyInlineFormat('`');
                          onClose();
                        }}
                      >
                        <span>行内代码</span>
                        <span className="context-menu-shortcut">⌘E</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onApplyInlineFormat('==');
                          onClose();
                        }}
                      >
                        <span>高亮</span>
                        <span className="context-menu-shortcut">⇧⌘H</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onApplyInlineFormat('~~');
                          onClose();
                        }}
                      >
                        <span>删除线</span>
                      </button>
                      <div className="context-menu-divider" />
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onApplyHeading(2);
                          onClose();
                        }}
                      >
                        <span>二级标题</span>
                        <span className="context-menu-shortcut">⌘2</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onApplyLinkFormat();
                          onClose();
                        }}
                      >
                        <span>链接</span>
                        <span className="context-menu-shortcut">⌥⌘K</span>
                      </button>
                    </SubmenuPanel>
                  )}
                </div>

                {/* Submenu: 插入表格 (clicking outer row directly inserts a 3x3 table) */}
                <div
                  className="context-submenu-wrap"
                  onMouseEnter={() => setOpenSubmenu('table')}
                  onMouseLeave={() => setOpenSubmenu((cur) => (cur === 'table' ? null : cur))}
                >
                  <button
                    type="button"
                    className={`context-menu-item ${openSubmenu === 'table' ? 'is-submenu-open' : ''}`}
                    data-testid={isPreview ? 'ctx-preview-submenu-insert' : 'ctx-insert-quick-table'}
                    onClick={() => {
                      onInsertQuickTable();
                      onClose();
                    }}
                  >
                    <span>插入表格</span>
                    <span className="context-menu-arrow">▸</span>
                  </button>
                  {openSubmenu === 'table' && (
                    <SubmenuPanel flipLeft={submenuFlipLeft}>
                      <button
                        type="button"
                        className="context-menu-item"
                        data-testid={isPreview ? 'ctx-preview-insert-quick-table' : 'ctx-editor-insert-quick-table'}
                        onClick={() => {
                          onInsertQuickTable();
                          onClose();
                        }}
                      >
                        <span>3×3 表格</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        data-testid={isPreview ? 'ctx-preview-insert-table' : 'ctx-insert-table-studio'}
                        onClick={() => {
                          onOpenTableStudio();
                          onClose();
                        }}
                      >
                        <span>表格编辑器...</span>
                      </button>
                      {!isPreview && contextMenu.inTable && (
                        <>
                          <div className="context-menu-divider" />
                          <button
                            type="button"
                            className="context-menu-item"
                            data-testid="ctx-align-table"
                            onClick={() => {
                              onAlignCurrentTable();
                              onClose();
                            }}
                          >
                            <span>对齐当前表格</span>
                          </button>
                        </>
                      )}
                    </SubmenuPanel>
                  )}
                </div>

                {/* Submenu: 插入代码块 (clicking outer row directly inserts a default plain code block) */}
                <div
                  className="context-submenu-wrap"
                  onMouseEnter={() => setOpenSubmenu('code')}
                  onMouseLeave={() => setOpenSubmenu((cur) => (cur === 'code' ? null : cur))}
                >
                  <button
                    type="button"
                    className={`context-menu-item ${openSubmenu === 'code' ? 'is-submenu-open' : ''}`}
                    data-testid={isPreview ? 'ctx-preview-insert-code' : 'ctx-insert-code-block'}
                    onClick={() => {
                      onInsertCodeBlock('');
                      onClose();
                    }}
                  >
                    <span>插入代码块</span>
                    <span className="context-menu-arrow">▸</span>
                  </button>
                  {openSubmenu === 'code' && (
                    <SubmenuPanel
                      flipLeft={submenuFlipLeft}
                      testId={isPreview ? 'ctx-preview-code-lang-submenu' : 'ctx-code-lang-submenu'}
                    >
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onInsertCodeBlock('');
                          onClose();
                        }}
                      >
                        <span>默认代码块</span>
                        <span className="context-menu-shortcut">⇧⌘K</span>
                      </button>
                      <div className="context-menu-divider" />
                      {CODE_LANG_ITEMS.map((lang) => (
                        <button
                          key={lang.id}
                          type="button"
                          className="context-menu-item"
                          data-testid={isPreview ? `ctx-preview-code-lang-${lang.id}` : `ctx-code-lang-${lang.id}`}
                          onClick={() => {
                            onInsertCodeBlock(lang.id);
                            onClose();
                          }}
                        >
                          <span>{lang.label}</span>
                        </button>
                      ))}
                      <div className="context-menu-divider" />
                      <button
                        type="button"
                        className="context-menu-item"
                        data-testid={isPreview ? 'ctx-preview-format-code' : 'ctx-editor-format-code'}
                        onClick={() => {
                          onFormatCurrentCodeBlock();
                          onClose();
                        }}
                      >
                        <span>格式化当前代码块</span>
                      </button>
                    </SubmenuPanel>
                  )}
                </div>

                {/* Submenu: 插入更多 (Flowchart, Callout, Todo, Quote, HR, Math) */}
                <div
                  className="context-submenu-wrap"
                  onMouseEnter={() => setOpenSubmenu('more-insert')}
                  onMouseLeave={() => setOpenSubmenu((cur) => (cur === 'more-insert' ? null : cur))}
                >
                  <button
                    type="button"
                    className={`context-menu-item ${openSubmenu === 'more-insert' ? 'is-submenu-open' : ''}`}
                    data-testid={isPreview ? 'ctx-preview-submenu-more' : 'ctx-submenu-more-insert'}
                    onClick={() => setOpenSubmenu((cur) => (cur === 'more-insert' ? null : 'more-insert'))}
                  >
                    <span>插入更多</span>
                    <span className="context-menu-arrow">▸</span>
                  </button>
                  {openSubmenu === 'more-insert' && (
                    <SubmenuPanel
                      flipLeft={submenuFlipLeft}
                      testId={isPreview ? 'ctx-preview-more-submenu' : 'ctx-more-submenu'}
                    >
                      <button
                        type="button"
                        className="context-menu-item"
                        data-testid={isPreview ? 'ctx-preview-insert-flowchart' : 'ctx-insert-flowchart'}
                        onClick={() => {
                          onOpenFlowchartStudio();
                          onClose();
                        }}
                      >
                        <span>流程图...</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onInsertCallout();
                          onClose();
                        }}
                      >
                        <span>提示块</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onInsertSnippet('- [ ] 待办事项\n');
                          onClose();
                        }}
                      >
                        <span>待办列表</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onInsertSnippet('> 引用内容\n');
                          onClose();
                        }}
                      >
                        <span>引用</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onInsertSnippet('\n---\n');
                          onClose();
                        }}
                      >
                        <span>分割线</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onInsertSnippet('$$\nE = mc^2\n$$\n');
                          onClose();
                        }}
                      >
                        <span>数学公式</span>
                      </button>
                    </SubmenuPanel>
                  )}
                </div>

                <div className="context-menu-divider" />

                <button
                  type="button"
                  className="context-menu-item"
                  data-testid={isPreview ? 'ctx-preview-rich-copy' : 'ctx-editor-rich-copy'}
                  onMouseEnter={() => setOpenSubmenu(null)}
                  onClick={() => {
                    onCopyRichText();
                    onClose();
                  }}
                >
                  <span>复制为富文本</span>
                </button>

                {/* Submenu: 导出 */}
                <div
                  className="context-submenu-wrap"
                  onMouseEnter={() => setOpenSubmenu('export')}
                  onMouseLeave={() => setOpenSubmenu((cur) => (cur === 'export' ? null : cur))}
                >
                  <button
                    type="button"
                    className={`context-menu-item ${openSubmenu === 'export' ? 'is-submenu-open' : ''}`}
                    data-testid={isPreview ? 'ctx-preview-submenu-export' : 'ctx-editor-submenu-export'}
                    onClick={() => setOpenSubmenu((cur) => (cur === 'export' ? null : 'export'))}
                  >
                    <span>导出</span>
                    <span className="context-menu-arrow">▸</span>
                  </button>
                  {openSubmenu === 'export' && (
                    <SubmenuPanel flipLeft={submenuFlipLeft}>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onExportPdf();
                          onClose();
                        }}
                      >
                        <span>PDF</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onExportHtml();
                          onClose();
                        }}
                      >
                        <span>HTML</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onExportWord();
                          onClose();
                        }}
                      >
                        <span>Word</span>
                      </button>
                      <button
                        type="button"
                        className="context-menu-item"
                        onClick={() => {
                          onExportLongImage();
                          onClose();
                        }}
                      >
                        <span>长图</span>
                      </button>
                    </SubmenuPanel>
                  )}
                </div>
              </>
            );
          })()
        ) : contextMenu.type === 'project' ? (
          <>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onRenameProject(contextMenu.projectId);
                onClose();
              }}
            >
              重命名项目
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onCreateFileInProject(contextMenu.projectId);
                onClose();
              }}
            >
              新建文件
            </button>
            <button
              type="button"
              className="context-menu-item danger"
              onClick={() => {
                onDeleteProject(contextMenu.projectId);
                onClose();
              }}
            >
              删除项目
            </button>
          </>
        ) : contextMenu.type === 'tab' ? (
          <>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onTogglePinTab(contextMenu.fileId);
                onClose();
              }}
            >
              {pinnedFileIdSet.has(contextMenu.fileId) ? '取消固定' : '固定标签'}
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                if (targetFile) onDetachFile(targetFile);
                onClose();
              }}
            >
              在独立窗口打开 ↗
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onRenameFile(contextMenu.fileId);
                onClose();
              }}
            >
              重命名文件
            </button>
            {targetFile?.path && (
              <>
                <button
                  type="button"
                  className="context-menu-item"
                  onClick={() => {
                    onRevealInFinder(targetFile.path);
                    onClose();
                  }}
                >
                  在访达中显示
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  onClick={() => {
                    onCopyFilePath(targetFile.path);
                    onClose();
                  }}
                >
                  复制文件路径
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  onClick={() => {
                    onViewGitDiff(targetFile);
                    onClose();
                  }}
                >
                  查看 Git Diff
                </button>
              </>
            )}
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onSaveAllTabs();
                onClose();
              }}
            >
              全部保存
            </button>
            {hasClosedTabs && (
              <button
                type="button"
                className="context-menu-item"
                onClick={() => {
                  onReopenClosedTab();
                  onClose();
                }}
              >
                恢复刚关闭标签 (⇧⌘T)
              </button>
            )}
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onCloseOtherTabs(contextMenu.index);
                onClose();
              }}
            >
              关闭其他标签
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onCloseTabsToRight(contextMenu.index);
                onClose();
              }}
            >
              关闭右侧标签
            </button>
            {!pinnedFileIdSet.has(contextMenu.fileId) && (
              <button
                type="button"
                className="context-menu-item danger"
                onClick={(e) => {
                  onCloseTab(contextMenu.index, e);
                  onClose();
                }}
              >
                关闭标签
              </button>
            )}
          </>
        ) : contextMenu.type === 'file' ? (
          <>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                const fileIndex = openFiles.findIndex((file) => file.id === contextMenu.fileId);
                if (fileIndex >= 0) onSwitchFile(fileIndex);
                onClose();
              }}
            >
              打开文件
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                if (targetFile) onDetachFile(targetFile);
                onClose();
              }}
            >
              在独立窗口打开 ↗
            </button>
            {targetFile?.path && (
              <>
                <button
                  type="button"
                  className="context-menu-item"
                  onClick={() => {
                    onRevealInFinder(targetFile.path);
                    onClose();
                  }}
                >
                  在访达中显示
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  onClick={() => {
                    onCopyFilePath(targetFile.path);
                    onClose();
                  }}
                >
                  复制文件路径
                </button>
                <button
                  type="button"
                  className="context-menu-item"
                  onClick={() => {
                    onViewGitDiff(targetFile);
                    onClose();
                  }}
                >
                  查看 Git Diff
                </button>
              </>
            )}
            <button
              type="button"
              className="context-menu-item"
              onClick={() =>
                onSetMenu({ type: 'file-move', fileId: contextMenu.fileId, x: contextMenu.x, y: contextMenu.y })
              }
            >
              移动到项目...
            </button>
            <button
              type="button"
              className="context-menu-item"
              onClick={() => {
                onRenameFile(contextMenu.fileId);
                onClose();
              }}
            >
              重命名文件
            </button>
            <button
              type="button"
              className="context-menu-item danger"
              onClick={() => {
                onMoveFileToTrash(contextMenu.fileId);
                onClose();
              }}
            >
              移到应用回收站
            </button>
          </>
        ) : (
          <>
            {orderedProjects.map((project) => (
              <button
                key={`${contextMenu.fileId}-${project.id}`}
                type="button"
                className="context-menu-item"
                onClick={() => {
                  onMoveFileToProject(contextMenu.fileId, project.id);
                  onClose();
                }}
              >
                移动到：{project.name}
              </button>
            ))}
            <button
              type="button"
              className="context-menu-item"
              onClick={() =>
                onSetMenu({ type: 'file', fileId: contextMenu.fileId, x: contextMenu.x, y: contextMenu.y })
              }
            >
              返回
            </button>
          </>
        )}
      </div>
    );
  }
);

ContextMenu.displayName = 'ContextMenu';

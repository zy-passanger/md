import React from 'react';
import { Icon } from './Icon';
import type { ContextMenuState, EditorFile, GitFileStatus } from '../types/editor';

interface TitlebarTabsProps {
  fileTabsRef: React.RefObject<HTMLDivElement | null>;
  openFiles: EditorFile[];
  activeFileIndex: number;
  activeContent: string;
  lastDiskSavedMap: Record<string, string>;
  gitFiles: Record<string, GitFileStatus>;
  pinnedFileIdSet: Set<string>;
  draggingTabIndex: number | null;
  isDetached: boolean;
  onScrollStrip: (delta: number) => void;
  onWheel: (event: React.WheelEvent<HTMLDivElement>) => void;
  onSwitchTab: (index: number) => void;
  onCloseTab: (index: number, e: React.MouseEvent) => void;
  onDetachTab: (file: EditorFile) => void;
  onCreateFile: () => void;
  onDragStart: (index: number, file: EditorFile, event: React.DragEvent<HTMLDivElement>) => void;
  onDropOnTab: (targetIndex: number, event: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: (file: EditorFile, event: React.DragEvent<HTMLDivElement>) => void;
  onOpenContextMenu: (menu: ContextMenuState) => void;
  onDoubleClickTitlebar: () => void;
}

export const TitlebarTabs: React.FC<TitlebarTabsProps> = React.memo(
  ({
    fileTabsRef,
    openFiles,
    activeFileIndex,
    activeContent,
    lastDiskSavedMap,
    gitFiles,
    pinnedFileIdSet,
    draggingTabIndex,
    isDetached,
    onScrollStrip,
    onWheel,
    onSwitchTab,
    onCloseTab,
    onDetachTab,
    onCreateFile,
    onDragStart,
    onDropOnTab,
    onDragEnd,
    onOpenContextMenu,
    onDoubleClickTitlebar,
  }) => {
    const [edges, setEdges] = React.useState(0);
    React.useEffect(() => {
      const strip = fileTabsRef.current;
      if (!strip) return;
      const update = () => {
        const atLeft = strip.scrollLeft <= 1;
        const atRight = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
        setEdges((atLeft ? 0 : 1) | (atRight ? 0 : 2));
      };
      strip.addEventListener('scroll', update, { passive: true });
      const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
      observer?.observe(strip);
      for (const tab of strip.children) observer?.observe(tab);
      if (!observer) update();
      return () => {
        strip.removeEventListener('scroll', update);
        observer?.disconnect();
      };
    }, [fileTabsRef, openFiles.length]);
    const handleTitlebarDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('.file-tab, button')) return;
      onDoubleClickTitlebar();
    };

    return (
      <header className="titlebar-tabs" onDoubleClick={handleTitlebarDoubleClick}>
        <button
          type="button"
          className="tab-scroll-btn"
          data-testid="tabs-scroll-left"
          disabled={!(edges & 1)}
          onClick={() => onScrollStrip(-220)}
          title="向左滚动标签栏"
        >
          <Icon name="left" size={15} />
        </button>
        <div
          ref={fileTabsRef}
          data-testid="file-tabs"
          className="file-tabs"
          role="tablist" aria-label="已打开的文档" data-scroll={edges}
          onWheel={onWheel}
        >
          {openFiles.map((file, index) => {
            const liveContent = index === activeFileIndex ? activeContent : file.content;
            const isDirty = file.path
              ? lastDiskSavedMap[file.path] !== liveContent
              : liveContent.trim().length > 0;
            const isPinned = pinnedFileIdSet.has(file.id);
            return (
              <div
                key={file.id}
                role="tab"
                aria-label={file.name}
                aria-selected={index === activeFileIndex}
                tabIndex={index === activeFileIndex ? 0 : -1}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  const last = openFiles.length - 1;
                  const next = e.key === 'ArrowLeft' ? (index || openFiles.length) - 1 :
                    e.key === 'ArrowRight' ? (index + 1) % openFiles.length :
                    e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
                  if (next < 0) return;
                  e.preventDefault();
                  onSwitchTab(next);
                  (fileTabsRef.current?.children[next] as HTMLElement)?.focus();
                }}
                className={`file-tab ${index === activeFileIndex ? 'active' : ''} ${isPinned ? 'pinned' : ''} ${
                  draggingTabIndex === index ? 'dragging' : ''
                }`}
                draggable
                onClick={() => onSwitchTab(index)}
                onAuxClick={(e) => {
                  if (e.button === 1 && !isPinned) onCloseTab(index, e);
                }}
                onDragStart={(e) => onDragStart(index, file, e)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => onDropOnTab(index, e)}
                onDragEnd={(e) => onDragEnd(file, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onOpenContextMenu({ type: 'tab', fileId: file.id, index, x: e.clientX, y: e.clientY });
                }}
                title={`${file.path || file.name}${isPinned ? '（已固定）' : ''}${
                  isDirty ? '（有未保存到磁盘的修改）' : ''
                }（拖出标签可独立成窗）`}
              >
                {isPinned && (
                  <span className="tab-pin-icon" data-testid={`tab-pinned-${index}`}>
                    <Icon name="pin" size={13} />
                  </span>
                )}
                {isDirty && <span className="tab-dirty-dot" data-testid={`tab-dirty-${index}`} />}
                <span className="file-name">{file.name}</span>
                {file.path && gitFiles[file.path] && (
                  <span
                    className={`git-badge git-${gitFiles[file.path].status.toLowerCase()}`}
                    title={`Git ${gitFiles[file.path].status}`}
                  >
                    {gitFiles[file.path].status}
                  </span>
                )}
                <button
                  className="detach-tab"
                  tabIndex={index === activeFileIndex ? 0 : -1}
                  type="button"
                  data-testid={`detach-tab-${index}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDetachTab(file);
                  }}
                  title="拆出为独立窗口"
                >
                  <Icon name="detach" size={14} />
                </button>
                {!isPinned && (
                  <button
                    className="close-tab"
                    tabIndex={index === activeFileIndex ? 0 : -1}
                    type="button"
                    onClick={(e) => onCloseTab(index, e)}
                    title="关闭标签（支持中键关闭）"
                  >
                    <Icon name="close" size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="tab-scroll-btn"
          data-testid="tabs-scroll-right"
          disabled={!(edges & 2)}
          onClick={() => onScrollStrip(220)}
          title="向右滚动标签栏"
        >
          <Icon name="right" size={15} />
        </button>
          {!isDetached && (
            <button
              className="new-tab-btn"
              type="button"
              onClick={onCreateFile}
              title="新建文档 (Cmd+N)"
            >
              <Icon name="add" size={17} />
            </button>
          )}
        <div
          className="titlebar-drag-spacer"
          data-testid="titlebar-drag-spacer"
          title="拖动移动窗口；双击放大填满屏幕 / 还原大小"
        />
      </header>
    );
  }
);

TitlebarTabs.displayName = 'TitlebarTabs';

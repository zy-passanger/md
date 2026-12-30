import { Icon } from './Icon';
import React from 'react';
import type { AutosaveState, GitFileStatus, SelectionStats, ViewMode } from '../types/editor';

// Cursor motion and text selection should only repaint the status bar.
type Cursor = { line: number; column: number; undoCount: number; selectionStats: SelectionStats | null };
export function createCursorStatus() {
  let state: Cursor = { line: 1, column: 1, undoCount: 0, selectionStats: null };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<Cursor>) => {
    state = { ...state, ...patch };
    listeners.forEach(notify => notify());
  };
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    get: () => state,
    move(line: number, column: number) {
      if (line !== state.line || column !== state.column) update({ line, column });
    },
    select(selectionStats: SelectionStats | null) {
      if (selectionStats !== state.selectionStats) update({ selectionStats });
    },
    history({ undoCount }: { undoCount: number }) {
      if (undoCount !== state.undoCount) update({ undoCount });
    },
  };
}

interface StatusBarProps {
  autosaveState: AutosaveState;
  lastAutosaveLabel: string;
  autosaveEnabled: boolean;
  currentFilePath: string | null;
  gitFileStatus?: GitFileStatus | null;
  gitBranch?: string | null;
  words: number;
  lines: number;
  cursor: ReturnType<typeof createCursorStatus>;
  viewMode: ViewMode;
  onGoToLine: () => void;
  onOpenGitDiff?: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = React.memo(
  ({
    autosaveState,
    lastAutosaveLabel,
    autosaveEnabled,
    currentFilePath,
    gitFileStatus,
    gitBranch,
    words,
    lines,
    cursor,
    viewMode,
    onGoToLine,
    onOpenGitDiff,
  }) => {
    const { line, column, undoCount, selectionStats } = React.useSyncExternalStore(cursor.subscribe, cursor.get);
    const readMinutes = Math.max(1, Math.ceil(words / 350));
    const displayBranch = gitFileStatus?.branch || gitBranch;

    return (
      <footer className="status-bar" data-testid="status-bar">
        <div className="status-left">
          <span className={`status-dot ${autosaveState}`} />
          <span className="autosave-label">
            {autosaveState === 'saving' && '正在保存...'}
            {autosaveState === 'saved' &&
              (lastAutosaveLabel || (currentFilePath ? '已自动保存到文件' : '草稿已保存在本地'))}
            {autosaveState === 'error' && (lastAutosaveLabel || '保存失败，请另存为')}
            {autosaveState === 'idle' &&
              (currentFilePath ? (autosaveEnabled ? '等待保存' : '自动保存已关闭') : '本地草稿')}
          </span>
          {currentFilePath && (
            <>
              <span className="status-sep">·</span>
              <span className="file-path" title={currentFilePath}>
                {currentFilePath.replaceAll('\\', '/').split('/').slice(-2).join(' / ')}
              </span>
            </>
          )}
          {displayBranch && (
            <>
              <span className="status-sep">·</span>
              <button
                type="button"
                className="status-git-btn"
                data-testid="status-git-diff-btn"
                onClick={onOpenGitDiff}
                title="点击查看当前文件的 Git Diff"
              >
                <Icon name="git" size={14} /><span>{displayBranch}</span>
                {gitFileStatus && (
                  <span className={`git-badge git-${gitFileStatus.status.toLowerCase()}`}>
                    {gitFileStatus.status}
                  </span>
                )}
              </button>
            </>
          )}
        </div>
        <div className="status-right">
          {selectionStats && (
            <>
              <span className="selection-stats-badge" data-testid="selection-stats">
                已选 {selectionStats.words} 字 / {selectionStats.lines} 行
              </span>
              <span className="status-sep">·</span>
            </>
          )}
          <span>{words} 字</span>
          <span className="status-sep">·</span>
          <span className="total-lines">{lines} 行</span>
          <span className="status-sep">·</span>
          <span data-testid="reading-time">约 {readMinutes} 分钟</span>
          <span className="status-sep">·</span>
          <span className="view-mode-label">
            {viewMode === 'editor' && '纯编辑'}
            {viewMode === 'split' && '分屏'}
            {viewMode === 'preview' && '纯预览'}
          </span>
          <span className="status-sep">·</span>
          <button type="button" className="status-position" data-testid="goto-line"
            title={'跳转到行列 (Ctrl+G) · 可撤销 ' + undoCount + ' 步'} onClick={onGoToLine}>
            行 {line}，列 {column}
          </button>
        </div>
      </footer>
    );
  }
);

StatusBar.displayName = 'StatusBar';

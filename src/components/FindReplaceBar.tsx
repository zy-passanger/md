import { Icon } from './Icon';
import React from 'react';

interface FindReplaceBarProps {
  findText: string;
  replaceText: string;
  caseSensitive: boolean;
  useRegex: boolean;
  matchCount: number;
  activeMatchIndex: number;
  error: string;
  onChangeFind: (value: string) => void;
  onChangeReplace: (value: string) => void;
  onToggleCase: () => void;
  onToggleRegex: () => void;
  onStepMatch: (delta: number) => void;
  onReplace: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export const FindReplaceBar: React.FC<FindReplaceBarProps> = React.memo(
  ({
    findText,
    replaceText,
    caseSensitive,
    useRegex,
    matchCount,
    activeMatchIndex,
    error,
    onChangeFind,
    onChangeReplace,
    onToggleCase,
    onToggleRegex,
    onStepMatch,
    onReplace,
    onReplaceAll,
    onClose,
  }) => {
    return (
      <div className="find-replace-panel" data-testid="find-replace-panel">
        <div className="find-row">
          <input
            data-testid="find-input"
            autoFocus
            aria-label="查找"
            type="text"
            placeholder="查找内容..."
            value={findText}
            onChange={(e) => onChangeFind(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') onStepMatch(e.shiftKey ? -1 : 1);
            }}
          />
          <button
            type="button"
            data-testid="find-case-toggle"
            className={`find-opt-btn ${caseSensitive ? 'is-active' : ''}`}
            onClick={onToggleCase}
            aria-pressed={caseSensitive}
            title="区分大小写"
          >
            Aa
          </button>
          <button
            type="button"
            data-testid="find-regex-toggle"
            className={`find-opt-btn ${useRegex ? 'is-active' : ''}`}
            onClick={onToggleRegex}
            aria-pressed={useRegex}
            title="正则表达式匹配"
          >
            .*
          </button>
          <span className="find-match-counter" data-testid="find-match-counter" aria-live="polite" title={error}>
            {error
              ? '正则错误'
              : matchCount > 0
                ? `${Math.max(1, activeMatchIndex + 1)} / ${matchCount}`
                : '0 / 0'}
          </span>
          <button
            type="button"
            data-testid="find-prev"
            onClick={() => onStepMatch(-1)}
            disabled={matchCount === 0}
            title="上一处 (Shift+Enter)"
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            data-testid="find-next"
            onClick={() => onStepMatch(1)}
            disabled={matchCount === 0}
            title="下一处 (Enter)"
          >
            <Icon name="down" />
          </button>
          <input
            data-testid="replace-input"
            aria-label="替换为"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                if (e.metaKey || e.ctrlKey) onReplaceAll();
                else onReplace();
              }
            }}
            type="text"
            placeholder="替换为..."
            value={replaceText}
            onChange={(e) => onChangeReplace(e.target.value)}
          />
          <button type="button" data-testid="replace-once" disabled={!matchCount} onClick={onReplace}>
            替换
          </button>
          <button type="button" data-testid="replace-all" disabled={!matchCount} onClick={onReplaceAll}>
            全部替换
          </button>
          <button
            type="button"
            className="ghost-close-btn"
            data-testid="close-find-replace"
            aria-label="关闭查找"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
      </div>
    );
  }
);

FindReplaceBar.displayName = 'FindReplaceBar';

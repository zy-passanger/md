import React from 'react';
import { PagedDiff } from './PagedDiff';
import type { SideBySide } from '../utils/lineDiff';
import type { EditorFile, FileVersion, VersionCompareSelection } from '../types/editor';

interface VersionDialogProps {
  currentActiveFile: EditorFile | null;
  activeVersions: FileVersion[];
  selectedVersionId: string | null;
  selectedVersion: FileVersion | null;
  compareSelection: VersionCompareSelection;
  leftCompareVersion: FileVersion | null;
  rightCompareVersion: FileVersion | null;
  visibleDiffRows: SideBySide[];
  compareOnlyChanged: boolean;
  onSelectVersion: (id: string) => void;
  onPickCompareLeft: (id: string) => void;
  onPickCompareRight: (id: string) => void;
  onToggleCompareOnlyChanged: (checked: boolean) => void;
  onClearCompare: () => void;
  onApplyVersion: (fileId: string, version: FileVersion) => void;
  onClearAllVersions: () => void;
  onClose: () => void;
}

export const VersionDialog: React.FC<VersionDialogProps> = ({
  currentActiveFile,
  activeVersions,
  selectedVersionId,
  selectedVersion,
  compareSelection,
  leftCompareVersion,
  rightCompareVersion,
  visibleDiffRows,
  compareOnlyChanged,
  onSelectVersion,
  onPickCompareLeft,
  onPickCompareRight,
  onToggleCompareOnlyChanged,
  onClearCompare,
  onApplyVersion,
  onClearAllVersions,
  onClose,
}) => {
  const [confirmClear, setConfirmClear] = React.useState(false);
  return (
    <div className="app-dialog-backdrop" onClick={onClose}>
      <div
        className="app-dialog version-dialog"
        aria-label="历史版本"
        role="dialog"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="version-dialog-header">
          <div>
            <h3>历史版本</h3>
            <p>
              {currentActiveFile
                ? `${currentActiveFile.name} · ${activeVersions.length} 个版本`
                : '当前没有活动文件'}
            </p>
          </div>
          <div className="version-dialog-actions">
            <button
              type="button"
              className="toolbar-btn primary-btn"
              onClick={() => {
                if (currentActiveFile && selectedVersion) {
                  onApplyVersion(currentActiveFile.id, selectedVersion);
                }
              }}
              disabled={!currentActiveFile || !selectedVersion}
            >
              恢复此版本
            </button>
            <button
              type="button"
              className="toolbar-btn danger-btn"
              onBlur={() => setConfirmClear(false)}
              onClick={() => {
                if (!confirmClear) return setConfirmClear(true);
                onClearAllVersions();
                setConfirmClear(false);
              }}
              disabled={!currentActiveFile || activeVersions.length === 0}
            >
              {confirmClear ? '再次点击确认清空' : '清空历史版本'}
            </button>
            <button type="button" className="toolbar-btn" onClick={onClose} aria-label="关闭">
              关闭
            </button>
          </div>
        </div>

        <div className="version-dialog-layout">
          <section className="version-dialog-list">
            {currentActiveFile && activeVersions.length > 0 ? (
              activeVersions.map((version) => {
                const isSelected = selectedVersionId === version.id;
                const isLeft = compareSelection.left === version.id;
                const isRight = compareSelection.right === version.id;

                return (
                  <div
                    key={version.id}
                    className={`version-dialog-item ${isSelected ? 'selected' : ''} ${isLeft || isRight ? 'compare-picked' : ''}`}
                  >
                    <button
                      type="button"
                      className="version-dialog-item-main"
                      onClick={() => onSelectVersion(version.id)}
                    >
                      <span className="version-label">{version.label}</span>
                      <span className="version-meta">{new Date(version.createdAt).toLocaleString()}</span>
                    </button>
                    <div className="version-dialog-item-actions">
                      <button
                        type="button"
                        className={`toolbar-btn sidebar-mini-btn ${isLeft ? 'compare-target-active' : ''}`}
                        onClick={() => onPickCompareLeft(version.id)}
                      >
                        左侧
                      </button>
                      <button
                        type="button"
                        className={`toolbar-btn sidebar-mini-btn ${isRight ? 'compare-target-active' : ''}`}
                        onClick={() => onPickCompareRight(version.id)}
                      >
                        右侧
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="sidebar-empty">当前文件还没有历史版本</div>
            )}
          </section>

          <section className="version-dialog-preview">
            <div className="version-dialog-preview-header">
              <div>
                <strong>{selectedVersion?.label ?? '请选择版本'}</strong>
                <p>{selectedVersion ? new Date(selectedVersion.createdAt).toLocaleString() : '点击左侧版本查看内容'}</p>
              </div>
            </div>
            <pre className="version-dialog-preview-body">{selectedVersion?.content ?? ''}</pre>
          </section>
        </div>

        <section className="version-dialog-compare">
          <div className="version-dialog-compare-header">
            <div>
              <strong>版本对比</strong>
            </div>
            <div className="version-dialog-actions">
              <label className="version-compare-toggle">
                <input
                  type="checkbox"
                  checked={compareOnlyChanged}
                  onChange={(event) => onToggleCompareOnlyChanged(event.target.checked)}
                />
                仅显示差异行
              </label>
              <button
                type="button"
                className="toolbar-btn"
                onClick={onClearCompare}
                disabled={!compareSelection.left && !compareSelection.right}
              >
                清空对比
              </button>
            </div>
          </div>

          <div className="version-dialog-compare-grid version-dialog-compare-title">
            <span>左侧 · {leftCompareVersion?.label ?? '未选择'}</span>
            <span>右侧 · {rightCompareVersion?.label ?? '未选择'}</span>
          </div>
          <div className="version-rows">
            {leftCompareVersion && rightCompareVersion ? (
              visibleDiffRows.length ? (
                <PagedDiff rows={visibleDiffRows}>
                  {(row, index) => (
                    <div key={index} className="version-dialog-compare-grid">
                      <div className={'version-diff-line ' + (row.type !== 'context' && row.leftLine != null ? 'removed' : '')}>
                        <span className="version-diff-prefix">{row.leftLine} {row.type !== 'context' && row.leftLine != null ? '−' : ''}</span>
                        <code>{row.left || ' '}</code>
                      </div>
                      <div className={'version-diff-line ' + (row.type !== 'context' && row.rightLine != null ? 'added' : '')}>
                        <span className="version-diff-prefix">{row.rightLine} {row.type !== 'context' && row.rightLine != null ? '+' : ''}</span>
                        <code>{row.right || ' '}</code>
                      </div>
                    </div>
                  )}
                </PagedDiff>
              ) : <div className="sidebar-empty">两个版本的内容相同</div>
            ) : <div className="sidebar-empty">在版本列表中分别选择左侧和右侧，即可逐行对比。</div>}
          </div>
        </section>
      </div>
    </div>
  );
};

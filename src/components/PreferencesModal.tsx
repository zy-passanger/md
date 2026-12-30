import React, { useEffect, useState } from 'react';
import type { AppPreferences, ImageStorageMode, StorageStats } from '../types/editor';

interface PreferencesModalProps {
  preferences: AppPreferences;
  activeContents: string[];
  onSavePreferences: (next: AppPreferences) => Promise<void>;
  onClose: () => void;
}

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const PreferencesModal: React.FC<PreferencesModalProps> = ({
  preferences,
  activeContents,
  onSavePreferences,
  onClose,
}) => {
  const [draft, setDraft] = useState<AppPreferences>(preferences);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [clearArmed, setClearArmed] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const refreshStats = async () => {
    if (!window.electronAPI?.getStorageStats) return;
    const nextStats = await window.electronAPI.getStorageStats();
    setStats(nextStats);
  };

  useEffect(() => {
    void refreshStats();
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const handlePickDirectory = async () => {
    if (!window.electronAPI?.selectDirectoryDialog) return;
    const result = await window.electronAPI.selectDirectoryDialog(draft.defaultLibraryDir || undefined);
    if (result.success && result.path) {
      setDraft((prev) => ({ ...prev, defaultLibraryDir: result.path! }));
    }
  };

  const handlePickCustomImageDir = async () => {
    if (!window.electronAPI?.selectDirectoryDialog) return;
    const result = await window.electronAPI.selectDirectoryDialog(draft.imageCustomDir || draft.defaultLibraryDir || undefined);
    if (result.success && result.path) {
      setDraft((prev) => ({ ...prev, imageCustomDir: result.path! }));
    }
  };

  const handleCleanup = async (options: { clearVersions?: boolean; clearOrphanAssets?: boolean }) => {
    if (!window.electronAPI?.cleanupStorage) return;
    setCleaning(true);
    setStatusMessage('');
    try {
      const result = await window.electronAPI.cleanupStorage({
        ...options,
        activeContents,
      });
      await refreshStats();
      setStatusMessage(
        !result.success ? (result.error || '清理未完成') :
        options.clearOrphanAssets && result.removedFiles
          ? '已将 ' + result.removedFiles + ' 张未引用图片移至系统废纸篓'
          : result.removedFiles > 0
          ? `已清理 ${result.removedFiles} 个文件，释放 ${formatBytes(result.freedBytes)}`
          : '没有可清理的冗余文件'
      );
    } finally {
      setCleaning(false);
    }
  };

  const handleSave = async () => {
    await onSavePreferences(draft);
    onClose();
  };

  return (
    <div className="app-dialog-backdrop" onClick={onClose}>
      <div
        className="app-dialog preferences-modal"
        data-testid="preferences-modal"
        role="dialog"
        aria-modal="true"
        aria-label="偏好设置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="preferences-header">
          <h3>偏好设置</h3>
          <button type="button" className="ghost-close-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>

        <div className="preferences-body">
          <div className="pref-group">
            <label className="pref-label">默认文档库</label>
            <div className="pref-dir-row">
              <input
                type="text"
                data-testid="pref-library-dir"
                value={draft.defaultLibraryDir || stats?.defaultLibraryDir || ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, defaultLibraryDir: e.target.value }))}
                placeholder="~/Documents/MD Editor"
              />
              <button type="button" className="toolbar-btn" onClick={() => void handlePickDirectory()}>
                更改
              </button>
            </div>
          </div>

          <div className="pref-row">
            <div className="pref-label">自动保存</div>
            <label className="pref-switch">
              <input
                type="checkbox"
                data-testid="pref-autosave-toggle"
                checked={draft.autosaveEnabled}
                onChange={(e) => setDraft((prev) => ({ ...prev, autosaveEnabled: e.target.checked }))}
              />
              <span>{draft.autosaveEnabled ? '开启' : '关闭'}</span>
            </label>
          </div>

          <div className="pref-row">
            <div className="pref-label">保存间隔</div>
            <select
              className="theme-select"
              data-testid="pref-autosave-delay"
              value={draft.autosaveDelayMs}
              disabled={!draft.autosaveEnabled}
              onChange={(e) => setDraft((prev) => ({ ...prev, autosaveDelayMs: Number(e.target.value) }))}
            >
              <option value={800}>800 ms</option>
              <option value={1200}>1200 ms</option>
              <option value={3000}>3000 ms</option>
            </select>
          </div>

          <div className="pref-row">
            <div className="pref-label">显示行号</div>
            <label className="pref-switch">
              <input
                type="checkbox"
                data-testid="pref-linenumbers-toggle"
                checked={draft.showLineNumbers}
                onChange={(e) => setDraft((prev) => ({ ...prev, showLineNumbers: e.target.checked }))}
              />
              <span>{draft.showLineNumbers ? '显示' : '隐藏'}</span>
            </label>
          </div>

          <div className="pref-row">
            <div className="pref-label">图片存储</div>
            <select
              className="theme-select"
              data-testid="pref-image-storage-mode"
              value={draft.imageStorageMode || 'doc-assets'}
              onChange={(e) => setDraft((prev) => ({ ...prev, imageStorageMode: e.target.value as ImageStorageMode }))}
            >
              <option value="doc-assets">同名目录 (&lt;文档名&gt;.assets)</option>
              <option value="shared-assets">同级目录 (assets)</option>
              <option value="custom-dir">自定义目录</option>
            </select>
          </div>

          {(draft.imageStorageMode || 'doc-assets') === 'custom-dir' && (
            <div className="pref-group">
              <label className="pref-label">自定义图片目录</label>
              <div className="pref-dir-row">
                <input
                  type="text"
                  data-testid="pref-image-custom-dir"
                  value={draft.imageCustomDir || ''}
                  onChange={(e) => setDraft((prev) => ({ ...prev, imageCustomDir: e.target.value }))}
                  placeholder="~/Documents/MD Editor/_assets"
                />
                <button type="button" className="toolbar-btn" onClick={() => void handlePickCustomImageDir()}>
                  选择
                </button>
              </div>
            </div>
          )}

          <div className="pref-row">
            <div className="pref-label">小窗默认缩放</div>
            <select
              className="theme-select"
              data-testid="pref-pip-zoom"
              value={draft.defaultPipZoom}
              onChange={(e) => setDraft((prev) => ({ ...prev, defaultPipZoom: Number(e.target.value) }))}
            >
              <option value={0.6}>60%</option>
              <option value={0.78}>78%</option>
              <option value={0.9}>90%</option>
              <option value={1}>100%</option>
            </select>
          </div>

          <div className="pref-storage-card">
            <div className="pref-storage-title">本地缓存</div>
            <div className="pref-storage-grid">
              <div className="pref-storage-item">
                <span>会话</span>
                <strong>{stats ? formatBytes(stats.sessionStoreBytes) : '--'}</strong>
              </div>
              <div className="pref-storage-item">
                <span>历史版本 ({stats?.versionsFileCount ?? 0})</span>
                <strong>{stats ? formatBytes(stats.versionsBytes) : '--'}</strong>
              </div>
              <div className="pref-storage-item">
                <span>图片缓存 ({stats?.pastedAssetsCount ?? 0})</span>
                <strong>{stats ? formatBytes(stats.pastedAssetsBytes) : '--'}</strong>
              </div>
            </div>
            <div className="pref-storage-actions">
              <button
                type="button"
                className="toolbar-btn"
                data-testid="cleanup-orphan-assets"
                title="只将已知工作区、历史版本和草稿均未引用的缓存图片移至系统废纸篓"
                disabled={cleaning}
                onClick={() => void handleCleanup({ clearOrphanAssets: true })}
              >
                清理无用图片
              </button>
              <button
                type="button"
                className="toolbar-btn danger-btn"
                data-testid="cleanup-versions-cache"
                disabled={cleaning}
                onBlur={() => setClearArmed(false)}
                onClick={() => {
                  if (!clearArmed) return setClearArmed(true);
                  setClearArmed(false);
                  void handleCleanup({ clearVersions: true });
                }}
              >
                {clearArmed ? '确认清空所有文档历史' : '清空历史版本'}
              </button>
            </div>
            {statusMessage && <div className="pref-status-msg">{statusMessage}</div>}
          </div>
        </div>

        <div className="app-dialog-actions">
          <button type="button" className="toolbar-btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="toolbar-btn primary-btn" data-testid="save-preferences-btn" onClick={() => void handleSave()}>
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
};

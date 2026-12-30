import React, { useEffect, useState } from 'react';
import { PagedDiff } from './PagedDiff';
import type { GitCommitLogItem } from '../types/editor';

interface GitDiffModalProps {
  fileName: string;
  filePath: string;
  branch: string;
  diff: string;
  error?: string;
  onRefreshDiff: () => Promise<void>;
  onFileRestored: (nextContent: string, mtimeMs?: number) => void;
  onClose: () => void;
}

const GitDiffLines = React.memo(({ text, emptyText }: { text: string; emptyText: string }) => {
  const lines = React.useMemo(() => text ? text.split('\n') : [], [text]);
  if (lines.length === 0) {
    return <div className="sidebar-empty">{emptyText}</div>;
  }
  return <PagedDiff rows={lines}>{(line, idx) => {
    const cls =
      line.startsWith('+++') || line.startsWith('---')
        ? 'meta'
        : line.startsWith('@@')
          ? 'hunk'
          : line.startsWith('+')
            ? 'added'
            : line.startsWith('-')
              ? 'removed'
              : 'context';
    return (
      <div key={idx} className={`git-diff-line ${cls}`}>
        {line || ' '}
      </div>
    );
  }}</PagedDiff>;
});

export const GitDiffModal: React.FC<GitDiffModalProps> = ({
  fileName,
  filePath,
  branch,
  diff,
  error,
  onRefreshDiff,
  onFileRestored,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'diff' | 'log'>('diff');
  const [commitMessage, setCommitMessage] = useState(`docs: update ${fileName}`);
  const [confirmCheckout, setConfirmCheckout] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState<'push' | 'pull' | null>(null);
  const [statusNotice, setStatusNotice] = useState('');
  const [remoteInfo, setRemoteInfo] = useState<{
    hasRemote: boolean;
    remoteName?: string;
    ahead: number;
    behind: number;
  }>({ hasRemote: false, ahead: 0, behind: 0 });

  const [commits, setCommits] = useState<GitCommitLogItem[]>([]);
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(null);
  const [commitDiff, setCommitDiff] = useState('');

  const refreshRemoteInfo = async () => {
    if (!window.electronAPI?.gitRemoteInfo) return;
    const info = await window.electronAPI.gitRemoteInfo({ filePath });
    if (info?.success) {
      setRemoteInfo({
        hasRemote: info.hasRemote,
        remoteName: info.remoteName,
        ahead: info.ahead || 0,
        behind: info.behind || 0,
      });
    }
  };

  useEffect(() => {
    void refreshRemoteInfo();
  }, [filePath]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  useEffect(() => {
    if (activeTab !== 'log' || !window.electronAPI?.gitFileLog) return;
    let cancelled = false;
    void window.electronAPI.gitFileLog({ filePath, limit: 20 }).then((res) => {
      if (cancelled || !res?.success) return;
      setCommits(res.commits);
      if (res.commits.length > 0 && !selectedCommitHash) {
        setSelectedCommitHash(res.commits[0].hash);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, filePath, selectedCommitHash]);

  useEffect(() => {
    if (activeTab !== 'log' || !selectedCommitHash || !window.electronAPI?.gitCommitDiff) return;
    let cancelled = false;
    void window.electronAPI.gitCommitDiff({ filePath, hash: selectedCommitHash }).then((res) => {
      if (!cancelled) setCommitDiff(res?.diff || '');
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, filePath, selectedCommitHash]);

  const handleCommit = async () => {
    if (!window.electronAPI?.gitStageAndCommit || !commitMessage.trim()) return;
    setBusy(true);
    setStatusNotice('');
    try {
      const res = await window.electronAPI.gitStageAndCommit({ filePath, message: commitMessage.trim() });
      if (res.success) {
        setStatusNotice('已暂存并提交当前文件');
        setConfirmCheckout(false);
        await onRefreshDiff();
        await refreshRemoteInfo();
      } else {
        setStatusNotice(res.error || '提交失败');
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePush = async () => {
    if (!window.electronAPI?.gitPush) return;
    setSyncing('push');
    setStatusNotice('');
    try {
      const res = await window.electronAPI.gitPush({ filePath });
      if (res.success) {
        setStatusNotice('已推送到远程仓库');
        await onRefreshDiff();
        await refreshRemoteInfo();
      } else {
        setStatusNotice(res.error || '推送失败');
      }
    } finally {
      setSyncing(null);
    }
  };

  const handlePull = async () => {
    if (!window.electronAPI?.gitPull) return;
    setSyncing('pull');
    setStatusNotice('');
    try {
      const res = await window.electronAPI.gitPull({ filePath });
      if (res.success) {
        if (typeof res.content === 'string') {
          onFileRestored(res.content, res.mtimeMs);
        }
        setStatusNotice(res.output?.includes('Already up to date') ? '本地已是最新版本' : '已从远程拉取最新更新');
        await onRefreshDiff();
        await refreshRemoteInfo();
      } else {
        setStatusNotice(res.error || '拉取失败');
      }
    } finally {
      setSyncing(null);
    }
  };

  const handleCheckout = async () => {
    if (!confirmCheckout) {
      setConfirmCheckout(true);
      return;
    }
    if (!window.electronAPI?.gitCheckoutFile) return;
    setBusy(true);
    setStatusNotice('');
    try {
      const res = await window.electronAPI.gitCheckoutFile({ filePath });
      if (res.success && typeof res.content === 'string') {
        onFileRestored(res.content, res.mtimeMs);
        setStatusNotice('已还原为 Git HEAD 版本');
        setConfirmCheckout(false);
        await onRefreshDiff();
      } else {
        setStatusNotice(res.error || '还原失败');
        setConfirmCheckout(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const hasChanges = Boolean(diff && diff.trim().length > 0);

  return (
    <div className="app-dialog-backdrop" onClick={onClose}>
      <div
        className="app-dialog git-diff-modal"
        data-testid="git-diff-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Git 轻量工作台"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="preferences-header">
          <div>
            <h3>
              Git · {fileName} {branch && <span className="git-branch-pill">⎇ {branch}</span>}
            </h3>
            <p>{filePath}</p>
          </div>
          <button type="button" className="ghost-close-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>

        <div className="kb-tabs git-tabs-row" role="tablist">
          <div className="git-tabs-left">
            <button
              type="button"
              role="tab"
              data-testid="git-tab-diff"
              className={`kb-tab-btn ${activeTab === 'diff' ? 'active' : ''}`}
              onClick={() => setActiveTab('diff')}
            >
              当前改动
            </button>
            <button
              type="button"
              role="tab"
              data-testid="git-tab-log"
              className={`kb-tab-btn ${activeTab === 'log' ? 'active' : ''}`}
              onClick={() => setActiveTab('log')}
            >
              提交历史
            </button>
          </div>
          {!error && remoteInfo.hasRemote && (
            <div className="git-remote-actions">
              <button
                type="button"
                className="toolbar-btn"
                data-testid="git-pull-btn"
                disabled={busy || syncing !== null}
                onClick={() => void handlePull()}
                title={`从 ${remoteInfo.remoteName || 'origin'} 拉取更新`}
              >
                {syncing === 'pull'
                  ? '拉取中...'
                  : remoteInfo.behind > 0
                    ? `↓ 拉取 (${remoteInfo.behind})`
                    : '↓ 拉取'}
              </button>
              <button
                type="button"
                className={`toolbar-btn ${remoteInfo.ahead > 0 ? 'primary-btn' : ''}`}
                data-testid="git-push-btn"
                disabled={busy || syncing !== null}
                onClick={() => void handlePush()}
                title={`推送本地提交到 ${remoteInfo.remoteName || 'origin'}`}
              >
                {syncing === 'push'
                  ? '推送中...'
                  : remoteInfo.ahead > 0
                    ? `↑ 推送 (${remoteInfo.ahead})`
                    : '↑ 推送'}
              </button>
            </div>
          )}
        </div>

        {activeTab === 'diff' ? (
          <>
            {!error && hasChanges && (
              <div className="git-action-bar">
                <input
                  type="text"
                  className="git-commit-input"
                  data-testid="git-commit-input"
                  value={commitMessage}
                  onChange={(e) => setCommitMessage(e.target.value)}
                  placeholder="输入提交说明..."
                />
                <button
                  type="button"
                  className="toolbar-btn primary-btn"
                  data-testid="git-commit-btn"
                  disabled={busy || !commitMessage.trim()}
                  onClick={() => void handleCommit()}
                >
                  暂存并提交
                </button>
                <button
                  type="button"
                  className={`toolbar-btn ${confirmCheckout ? 'danger-btn' : ''}`}
                  data-testid="git-checkout-btn"
                  disabled={busy}
                  onClick={() => void handleCheckout()}
                >
                  {confirmCheckout ? '确认还原？' : '还原修改'}
                </button>
              </div>
            )}
            {statusNotice && <div className="kb-inline-notice">{statusNotice}</div>}

            <div className="git-diff-body">
              {error ? (
                <div className="sidebar-empty">{error}</div>
              ) : (
                <GitDiffLines text={diff} emptyText="无未提交改动" />
              )}
            </div>
          </>
        ) : (
          <div className="git-log-split" data-testid="git-log-panel">
            <div className="git-log-list">
              {commits.length === 0 ? (
                <div className="sidebar-empty">暂无提交记录</div>
              ) : (
                commits.map((c) => (
                  <button
                    key={c.hash}
                    type="button"
                    data-testid={`git-log-item-${c.shortHash}`}
                    className={`git-log-item ${selectedCommitHash === c.hash ? 'active' : ''}`}
                    onClick={() => setSelectedCommitHash(c.hash)}
                  >
                    <div className="git-log-subject">{c.subject}</div>
                    <div className="git-log-meta">
                      <code>{c.shortHash}</code> · {c.author} · {c.date}
                    </div>
                  </button>
                ))
              )}
            </div>
            <div className="git-diff-body git-log-diff">
              <GitDiffLines text={commitDiff} emptyText="选择提交查看变更" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

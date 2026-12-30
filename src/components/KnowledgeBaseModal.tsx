import React, { useCallback, useEffect, useState } from 'react';
import type {
  AppPreferences,
  KnowledgeBaseEmbeddingConfig,
  KnowledgeBaseGraphData,
  KnowledgeBaseSearchHit,
  KnowledgeBaseStats,
  KnowledgeBaseTag,
  McpClientInfo,
} from '../types/editor';
import { KnowledgeGraphView } from './KnowledgeGraphView';

interface KnowledgeBaseModalProps {
  stats: KnowledgeBaseStats | null;
  tags: KnowledgeBaseTag[];
  indexing: boolean;
  preferences: AppPreferences;
  onUpdatePreferences: (patch: Partial<AppPreferences>) => Promise<void>;
  onReindex: () => Promise<void>;
  onRefreshMeta: () => Promise<void>;
  onOpenDoc: (filePath: string, lineNumber?: number) => void;
  onClose: () => void;
}

type KbTab = 'overview' | 'graph' | 'sources' | 'vector';

const DEFAULT_EMBEDDING: KnowledgeBaseEmbeddingConfig = {
  enabled: false,
  provider: 'ollama',
  endpoint: 'http://127.0.0.1:11434',
  model: 'nomic-embed-text',
  apiKey: '',
};

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const KnowledgeBaseModal: React.FC<KnowledgeBaseModalProps> = ({
  stats,
  tags,
  indexing,
  preferences,
  onUpdatePreferences,
  onReindex,
  onRefreshMeta,
  onOpenDoc,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<KbTab>('overview');
  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState('');
  const [results, setResults] = useState<KnowledgeBaseSearchHit[]>([]);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const [graphData, setGraphData] = useState<KnowledgeBaseGraphData>({ nodes: [], edges: [] });
  const [mcpClients, setMcpClients] = useState<McpClientInfo[]>([]);
  const [mcpInstallStatus, setMcpInstallStatus] = useState('');

  const [embeddingForm, setEmbeddingForm] = useState<KnowledgeBaseEmbeddingConfig>({
    ...DEFAULT_EMBEDDING,
    ...(preferences.kbEmbedding || {}),
  });
  const [embeddingBusy, setEmbeddingBusy] = useState(false);
  const [embeddingMessage, setEmbeddingMessage] = useState('');

  const extraFolders = preferences.kbExtraFolders || [];
  const allowMcpWrite = Boolean(preferences.kbMcpAllowWrite);

  useEffect(() => {
    setEmbeddingForm({ ...DEFAULT_EMBEDDING, ...(preferences.kbEmbedding || {}) });
  }, [preferences.kbEmbedding]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  const refreshMcpClients = useCallback(async () => {
    if (!window.electronAPI?.kbDetectMcpClients) return;
    const list = await window.electronAPI.kbDetectMcpClients();
    if (Array.isArray(list)) setMcpClients(list);
  }, []);

  useEffect(() => {
    void refreshMcpClients();
  }, [refreshMcpClients]);

  useEffect(() => {
    if (activeTab !== 'graph' || !window.electronAPI?.kbGetGraph) return;
    let cancelled = false;
    void window.electronAPI.kbGetGraph().then((data) => {
      if (!cancelled && data) setGraphData(data);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, stats?.docCount]);

  useEffect(() => {
    if (!query.trim() || !window.electronAPI?.kbSearch) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void window.electronAPI
        ?.kbSearch?.({ query: query.trim(), tag: selectedTag || undefined, limit: 15 })
        .then((hits) => {
          if (!cancelled) setResults(Array.isArray(hits) ? hits : []);
        });
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, selectedTag]);

  const handleCopyMcp = () => {
    if (!stats?.mcpConfigJson) return;
    void navigator.clipboard?.writeText?.(stats.mcpConfigJson).catch(() => undefined);
    setCopiedMcp(true);
    window.setTimeout(() => setCopiedMcp(false), 1800);
  };

  const handleInstallMcpClient = async (client: McpClientInfo) => {
    if (!window.electronAPI?.kbInstallMcpClient) return;
    const res = await window.electronAPI.kbInstallMcpClient({ clientId: client.id });
    if (res.success) {
      setMcpInstallStatus(`已写入 ${client.name} 配置（已自动备份原配置），重启该客户端后生效`);
      await refreshMcpClients();
    } else {
      setMcpInstallStatus(`写入 ${client.name} 失败：${res.error || '未知错误'}`);
    }
  };

  const handleToggleMcpWrite = async (checked: boolean) => {
    await onUpdatePreferences({ kbMcpAllowWrite: checked });
  };

  const handleAddExtraFolder = async () => {
    if (!window.electronAPI?.selectDirectoryDialog) return;
    const res = await window.electronAPI.selectDirectoryDialog();
    if (!res?.success || !res.path) return;
    const next = Array.from(new Set([...extraFolders, res.path]));
    await onUpdatePreferences({ kbExtraFolders: next });
    await onReindex();
  };

  const handleRemoveExtraFolder = async (folderPath: string) => {
    const next = extraFolders.filter((p) => p !== folderPath);
    await onUpdatePreferences({ kbExtraFolders: next });
    await onReindex();
  };

  const handleSaveEmbeddingConfig = async () => {
    await onUpdatePreferences({ kbEmbedding: embeddingForm });
    setEmbeddingMessage('已保存向量检索配置');
  };

  const handleBuildEmbeddings = async () => {
    if (!window.electronAPI?.kbIndexEmbeddings) return;
    setEmbeddingBusy(true);
    setEmbeddingMessage('');
    try {
      await onUpdatePreferences({ kbEmbedding: embeddingForm });
      const res = await window.electronAPI.kbIndexEmbeddings(embeddingForm);
      if (res.success) {
        setEmbeddingMessage(`向量构建完成：新增 ${res.embeddedCount} 块（共 ${res.totalChunks} 块）`);
        await onRefreshMeta();
      } else {
        setEmbeddingMessage(`构建失败：${res.error || '请确认本地 Ollama 或 API 服务已启动'}`);
      }
    } finally {
      setEmbeddingBusy(false);
    }
  };

  return (
    <div className="app-dialog-backdrop" onClick={onClose}>
      <div
        className="app-dialog kb-modal"
        data-testid="kb-modal"
        role="dialog"
        aria-modal="true"
        aria-label="本地知识库与 MCP 服务"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="preferences-header">
          <h3>本地知识库</h3>
          <button type="button" className="ghost-close-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>

        <div className="kb-stats-grid">
          <div className="pref-storage-item">
            <span>文档</span>
            <strong data-testid="kb-doc-count">{stats?.docCount ?? 0}</strong>
          </div>
          <div className="pref-storage-item">
            <span>分块 / 向量</span>
            <strong>
              {stats?.chunkCount ?? 0} / {stats?.embeddedChunkCount ?? 0}
            </strong>
          </div>
          <div className="pref-storage-item">
            <span>标签 / 双链</span>
            <strong>
              {stats?.tagCount ?? 0} / {stats?.linkCount ?? 0}
            </strong>
          </div>
          <div className="pref-storage-item">
            <span>体积</span>
            <strong>{stats ? formatBytes(stats.dbBytes) : '--'}</strong>
          </div>
        </div>

        <div className="kb-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            data-testid="kb-tab-overview"
            className={`kb-tab-btn ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            检索与 MCP
          </button>
          <button
            type="button"
            role="tab"
            data-testid="kb-tab-graph"
            className={`kb-tab-btn ${activeTab === 'graph' ? 'active' : ''}`}
            onClick={() => setActiveTab('graph')}
          >
            关系图谱
          </button>
          <button
            type="button"
            role="tab"
            data-testid="kb-tab-sources"
            className={`kb-tab-btn ${activeTab === 'sources' ? 'active' : ''}`}
            onClick={() => setActiveTab('sources')}
          >
            索引目录 ({extraFolders.length + 1})
          </button>
          <button
            type="button"
            role="tab"
            data-testid="kb-tab-vector"
            className={`kb-tab-btn ${activeTab === 'vector' ? 'active' : ''}`}
            onClick={() => setActiveTab('vector')}
          >
            向量检索 {embeddingForm.enabled ? '●' : ''}
          </button>
        </div>

        {activeTab === 'overview' && (
          <>
            <div className="kb-search-section">
              <div className="kb-search-row">
                <input
                  type="text"
                  data-testid="kb-search-input"
                  placeholder="搜索知识库..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <button
                  type="button"
                  className="toolbar-btn"
                  data-testid="kb-reindex-btn"
                  disabled={indexing}
                  onClick={() => void onReindex()}
                >
                  {indexing ? '索引中...' : '重建索引'}
                </button>
              </div>

              {tags.length > 0 && (
                <div className="kb-tags-strip">
                  <button
                    type="button"
                    className={`kb-tag-chip ${!selectedTag ? 'active' : ''}`}
                    onClick={() => setSelectedTag('')}
                  >
                    全部标签
                  </button>
                  {tags.slice(0, 16).map((t) => (
                    <button
                      key={t.tag}
                      type="button"
                      className={`kb-tag-chip ${selectedTag === t.tag ? 'active' : ''}`}
                      onClick={() => setSelectedTag((prev) => (prev === t.tag ? '' : t.tag))}
                    >
                      #{t.tag} <span>{t.count}</span>
                    </button>
                  ))}
                </div>
              )}

              {results.length > 0 && (
                <div className="kb-results-list" data-testid="kb-search-results">
                  {results.map((hit, idx) => (
                    <button
                      key={`${hit.path}-${hit.lineNumber}-${idx}`}
                      type="button"
                      className="kb-result-item"
                      onClick={() => {
                        onOpenDoc(hit.path, hit.lineNumber);
                        onClose();
                      }}
                    >
                      <div className="kb-result-head">
                        <strong>{hit.title}</strong>
                        <span className="kb-result-heading">
                          {hit.matchMode === 'hybrid'
                            ? '混合命中 · '
                            : hit.matchMode === 'semantic'
                              ? '语义命中 · '
                              : ''}
                          § {hit.heading} · L{hit.lineNumber}
                        </span>
                      </div>
                      <div className="kb-result-snippet">{hit.snippet}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="kb-mcp-card">
              <div className="kb-mcp-header">
                <div className="pref-label">MCP 服务</div>
                <button
                  type="button"
                  className="toolbar-btn primary-btn"
                  data-testid="copy-mcp-config-btn"
                  onClick={handleCopyMcp}
                >
                  {copiedMcp ? '已复制' : '复制配置'}
                </button>
              </div>

              {mcpClients.length > 0 && (
                <div className="kb-mcp-clients" data-testid="kb-mcp-clients">
                  {mcpClients.map((client) => (
                    <div key={client.id} className="kb-mcp-client-row">
                      <div>
                        <strong>{client.name}</strong>
                        <span className="kb-mcp-client-path">{client.configPath}</span>
                      </div>
                      <button
                        type="button"
                        className={`toolbar-btn ${client.installed ? '' : 'primary-btn'}`}
                        data-testid={`kb-install-mcp-${client.id}`}
                        onClick={() => void handleInstallMcpClient(client)}
                      >
                        {client.installed ? '已接入' : '写入配置'}
                      </button>
                    </div>
                  ))}
                  {mcpInstallStatus && <div className="kb-inline-notice">{mcpInstallStatus}</div>}
                </div>
              )}

              <label className="kb-write-toggle" data-testid="kb-mcp-write-toggle">
                <input
                  type="checkbox"
                  checked={allowMcpWrite}
                  onChange={(e) => void handleToggleMcpWrite(e.target.checked)}
                />
                <span>允许 AI 写入笔记</span>
              </label>

              <pre className="kb-mcp-code" data-testid="kb-mcp-config">
                {stats?.mcpConfigJson || '正在加载配置...'}
              </pre>
            </div>
          </>
        )}

        {activeTab === 'graph' && (
          <KnowledgeGraphView
            graph={graphData}
            onOpenNode={(filePath) => {
              onOpenDoc(filePath);
              onClose();
            }}
          />
        )}

        {activeTab === 'sources' && (
          <div className="kb-sources-panel" data-testid="kb-sources-panel">
            <div className="kb-sources-header">
              <div className="pref-label">索引目录</div>
              <button
                type="button"
                className="toolbar-btn primary-btn"
                data-testid="kb-add-folder-btn"
                onClick={() => void handleAddExtraFolder()}
              >
                + 添加目录
              </button>
            </div>

            <div className="kb-folder-list">
              <div className="kb-folder-item is-default">
                <div>
                  <strong>默认文档库</strong>
                  <div className="kb-folder-path">{preferences.defaultLibraryDir}</div>
                </div>
                <span className="kb-folder-badge">默认</span>
              </div>
              {extraFolders.length === 0 ? (
                <div className="sidebar-empty">暂无额外目录</div>
              ) : (
                extraFolders.map((dir) => (
                  <div key={dir} className="kb-folder-item" data-testid="kb-extra-folder-item">
                    <div className="kb-folder-path">{dir}</div>
                    <button
                      type="button"
                      className="toolbar-btn"
                      onClick={() => void handleRemoveExtraFolder(dir)}
                    >
                      移除
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'vector' && (
          <div className="kb-vector-panel" data-testid="kb-vector-panel">
            <label className="kb-write-toggle">
              <input
                type="checkbox"
                data-testid="kb-embedding-enable"
                checked={embeddingForm.enabled}
                onChange={(e) => setEmbeddingForm((prev) => ({ ...prev, enabled: e.target.checked }))}
              />
              <span>启用向量混合检索</span>
            </label>

            <div className="kb-vector-grid">
              <label className="kb-field">
                <span>服务</span>
                <select
                  value={embeddingForm.provider}
                  onChange={(e) => {
                    const provider = e.target.value as 'ollama' | 'openai';
                    setEmbeddingForm((prev) => ({
                      ...prev,
                      provider,
                      endpoint:
                        provider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com',
                      model: provider === 'ollama' ? 'nomic-embed-text' : 'text-embedding-3-small',
                    }));
                  }}
                >
                  <option value="ollama">Ollama（本地）</option>
                  <option value="openai">OpenAI 兼容</option>
                </select>
              </label>

              <label className="kb-field">
                <span>模型</span>
                <input
                  type="text"
                  value={embeddingForm.model}
                  onChange={(e) => setEmbeddingForm((prev) => ({ ...prev, model: e.target.value }))}
                  placeholder="nomic-embed-text"
                />
              </label>

              <label className="kb-field kb-field-wide">
                <span>接口地址</span>
                <input
                  type="text"
                  value={embeddingForm.endpoint}
                  onChange={(e) => setEmbeddingForm((prev) => ({ ...prev, endpoint: e.target.value }))}
                  placeholder="http://127.0.0.1:11434"
                />
              </label>

              {embeddingForm.provider === 'openai' && (
                <label className="kb-field kb-field-wide">
                  <span>API Key</span>
                  <input
                    type="password"
                    value={embeddingForm.apiKey || ''}
                    onChange={(e) => setEmbeddingForm((prev) => ({ ...prev, apiKey: e.target.value }))}
                    placeholder="sk-..."
                  />
                </label>
              )}
            </div>

            <div className="kb-vector-actions">
              <button
                type="button"
                className="toolbar-btn"
                data-testid="kb-save-embedding-btn"
                onClick={() => void handleSaveEmbeddingConfig()}
              >
                保存
              </button>
              <button
                type="button"
                className="toolbar-btn primary-btn"
                data-testid="kb-build-embeddings-btn"
                disabled={embeddingBusy || !embeddingForm.enabled}
                onClick={() => void handleBuildEmbeddings()}
              >
                {embeddingBusy ? '构建中...' : '更新向量'}
              </button>
            </div>
            {embeddingMessage && <div className="kb-inline-notice">{embeddingMessage}</div>}
          </div>
        )}
      </div>
    </div>
  );
};

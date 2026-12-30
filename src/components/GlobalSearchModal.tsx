import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DiskSearchResult,
  EditorFile,
  KnowledgeBaseSearchHit,
  MountedFolder,
  OpenedFileRecord,
} from '../types/editor';

export type GlobalSearchMatch = {
  lineNumber: number;
  lineText: string;
};

export type GlobalSearchHit = {
  key: string;
  fileId: string;
  name: string;
  path: string;
  source: 'open' | 'history' | 'folder' | 'kb';
  matchCount: number;
  matches: GlobalSearchMatch[];
  historyRecord?: OpenedFileRecord;
};

interface GlobalSearchModalProps {
  openFiles: EditorFile[];
  openedFileHistory: OpenedFileRecord[];
  mountedFolders: MountedFolder[];
  onSelectHit: (hit: GlobalSearchHit, query: string, lineNumber?: number) => void;
  onClose: () => void;
}

const highlightTerms = (text: string, terms: string[]): React.ReactNode => {
  if (!text || terms.length === 0) return text;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  if (escaped.length === 0) return text;
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="global-search-mark">
        {part}
      </mark>
    ) : (
      part
    )
  );
};

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  openFiles,
  openedFileHistory,
  mountedFolders,
  onSelectHit,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const resultList = useRef<HTMLDivElement>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [diskResults, setDiskResults] = useState<DiskSearchResult[]>([]);
  const [kbResults, setKbResults] = useState<KnowledgeBaseSearchHit[]>([]);
  const [searchingDisk, setSearchingDisk] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const terms = useMemo(
    () =>
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [query]
  );

  // Closed history files that live on disk (not currently in openFiles)
  const closedDiskRecords = useMemo(() => {
    const openPaths = new Set(openFiles.map((f) => f.path).filter(Boolean));
    const openIds = new Set(openFiles.map((f) => f.id));
    return openedFileHistory.filter(
      (record) => record.path && !openPaths.has(record.path) && !openIds.has(record.fileId)
    );
  }, [openFiles, openedFileHistory]);

  // Mounted folder files not already covered by openFiles or closedDiskRecords
  const mountedDiskFiles = useMemo(() => {
    const seen = new Set<string>([
      ...openFiles.map((f) => f.path).filter(Boolean),
      ...closedDiskRecords.map((r) => r.path),
    ]);
    const list: Array<{ path: string; name: string; relativePath: string }> = [];
    for (const folder of mountedFolders) {
      for (const file of folder.files) {
        if (!file.path || seen.has(file.path)) continue;
        seen.add(file.path);
        list.push(file);
      }
    }
    return list;
  }, [closedDiskRecords, mountedFolders, openFiles]);

  // Query closed disk files, mounted folder files, AND local SQLite FTS5 Knowledge Base
  useEffect(() => {
    const allDiskPaths = [...closedDiskRecords.map((r) => r.path), ...mountedDiskFiles.map((f) => f.path)];
    if (terms.length === 0) {
      setDiskResults([]);
      setKbResults([]);
      setSearchingDisk(false);
      return;
    }

    let cancelled = false;
    setSearchingDisk(true);
    const timer = window.setTimeout(() => {
      const diskPromise =
        allDiskPaths.length > 0 && window.electronAPI?.searchDiskFiles
          ? window.electronAPI.searchDiskFiles(allDiskPaths, query).catch(() => [])
          : Promise.resolve([]);
      const kbPromise = window.electronAPI?.kbSearch
        ? window.electronAPI.kbSearch({ query, limit: 20 }).catch(() => [])
        : Promise.resolve([]);

      void Promise.all([diskPromise, kbPromise]).then(([diskRes, kbRes]) => {
        if (cancelled) return;
        setDiskResults(Array.isArray(diskRes) ? diskRes : []);
        setKbResults(Array.isArray(kbRes) ? kbRes : []);
        setSearchingDisk(false);
      });
    }, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [closedDiskRecords, mountedDiskFiles, query, terms.length]);

  const hits = useMemo<GlobalSearchHit[]>(() => {
    const list: GlobalSearchHit[] = [];

    if (terms.length === 0) {
      // Empty query: show all open files for quick switching
      openFiles.forEach((file) => {
        const previewLine = file.content
          .split('\n')
          .map((l) => l.trim())
          .find(Boolean);
        list.push({
          key: `open-${file.id}`,
          fileId: file.id,
          name: file.name,
          path: file.path,
          source: 'open',
          matchCount: 0,
          matches: previewLine ? [{ lineNumber: 1, lineText: previewLine.slice(0, 140) }] : [],
        });
      });
      return list;
    }

    // 1. Search all currently open files (including live unsaved edits & drafts)
    for (const file of openFiles) {
      const haystack = `${file.name}\n${file.path}\n${file.content}`.toLowerCase();
      if (!terms.every((term) => haystack.includes(term))) continue;

      const lines = file.content.split('\n');
      const matches: GlobalSearchMatch[] = [];
      let totalLineMatches = 0;

      for (let i = 0; i < lines.length; i += 1) {
        const lowerLine = lines[i].toLowerCase();
        if (terms.some((term) => lowerLine.includes(term))) {
          totalLineMatches += 1;
          if (matches.length < 3) {
            matches.push({ lineNumber: i + 1, lineText: lines[i].trim().slice(0, 180) });
          }
        }
      }

      list.push({
        key: `open-${file.id}`,
        fileId: file.id,
        name: file.name,
        path: file.path,
        source: 'open',
        matchCount: totalLineMatches,
        matches,
      });
    }

    // 2. Search closed draft records in memory
    const openIds = new Set(openFiles.map((f) => f.id));
    for (const record of openedFileHistory) {
      if (openIds.has(record.fileId) || record.path || !record.lastContent) continue;
      const haystack = `${record.name}\n${record.lastContent}`.toLowerCase();
      if (!terms.every((term) => haystack.includes(term))) continue;

      const lines = record.lastContent.split('\n');
      const matches: GlobalSearchMatch[] = [];
      let totalLineMatches = 0;
      for (let i = 0; i < lines.length; i += 1) {
        const lowerLine = lines[i].toLowerCase();
        if (terms.some((term) => lowerLine.includes(term))) {
          totalLineMatches += 1;
          if (matches.length < 3) {
            matches.push({ lineNumber: i + 1, lineText: lines[i].trim().slice(0, 180) });
          }
        }
      }
      list.push({
        key: `hist-${record.fileId}`,
        fileId: record.fileId,
        name: record.name,
        path: '',
        source: 'history',
        matchCount: totalLineMatches,
        matches,
        historyRecord: record,
      });
    }

    // 3. Merge disk search results for closed historical files & mounted folder files
    const recordByPath = new Map(closedDiskRecords.map((r) => [r.path, r]));
    const mountedByPath = new Map(mountedDiskFiles.map((f) => [f.path, f]));
    for (const diskHit of diskResults) {
      const record = recordByPath.get(diskHit.filePath);
      if (record) {
        list.push({
          key: `disk-${record.fileId}`,
          fileId: record.fileId,
          name: diskHit.name || record.name,
          path: diskHit.filePath,
          source: 'history',
          matchCount: diskHit.matches.length,
          matches: diskHit.matches,
          historyRecord: record,
        });
        continue;
      }

      const mountedFile = mountedByPath.get(diskHit.filePath);
      if (mountedFile) {
        list.push({
          key: `folder-${mountedFile.path}`,
          fileId: `folder-${mountedFile.path}`,
          name: diskHit.name || mountedFile.name,
          path: diskHit.filePath,
          source: 'folder',
          matchCount: diskHit.matches.length,
          matches: diskHit.matches,
        });
      }
    }

    // 4. Merge SQLite FTS5 Knowledge Base hits not already included above
    const includedPaths = new Set(list.map((item) => item.path).filter(Boolean));
    const kbGrouped = new Map<string, KnowledgeBaseSearchHit[]>();
    for (const hit of kbResults) {
      if (!hit.path || includedPaths.has(hit.path)) continue;
      const arr = kbGrouped.get(hit.path) ?? [];
      arr.push(hit);
      kbGrouped.set(hit.path, arr);
    }
    for (const [docPath, hitsForDoc] of kbGrouped.entries()) {
      const first = hitsForDoc[0];
      list.push({
        key: `kb-${docPath}`,
        fileId: `kb-${docPath}`,
        name: first.title || first.name,
        path: docPath,
        source: 'kb',
        matchCount: hitsForDoc.length,
        matches: hitsForDoc.slice(0, 3).map((h) => ({
          lineNumber: h.lineNumber,
          lineText: `§ ${h.heading} — ${h.snippet}`,
        })),
      });
    }

    return list;
  }, [closedDiskRecords, diskResults, kbResults, mountedDiskFiles, openFiles, openedFileHistory, terms]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, hits.length]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (hits.length > 0) {
        const next = (selectedIndex + 1) % hits.length;
        setSelectedIndex(next);
        resultList.current?.children[next]?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (hits.length > 0) {
        const next = (selectedIndex - 1 + hits.length) % hits.length;
        setSelectedIndex(next);
        resultList.current?.children[next]?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    if (event.key === 'Enter' && hits[selectedIndex]) {
      event.preventDefault();
      const target = hits[selectedIndex];
      onSelectHit(target, query, target.matches[0]?.lineNumber);
    }
  };

  return (
    <div className="app-dialog-backdrop global-search-backdrop" onClick={onClose}>
      <div
        className="global-search-modal"
        data-testid="global-search-modal"
        role="dialog"
        aria-modal="true"
        aria-label="全局内容搜索"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="global-search-input-row">
          <svg className="global-search-icon" width="16" height="16" viewBox="0 0 16 16" fill="none">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" />
            <line x1="10.4" y1="10.4" x2="14" y2="14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            data-testid="global-search-input"
            type="text"
            className="global-search-input"
            placeholder="搜索文档..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {query && (
            <button
              type="button"
              className="global-search-clear"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              title="清空搜索"
            >
              ×
            </button>
          )}
          <span className="global-search-kbd">ESC</span>
        </div>

        <div className="global-search-meta">
          <span>
            {terms.length === 0
              ? `已打开 ${openFiles.length} · 共 ${openFiles.length + closedDiskRecords.length + mountedDiskFiles.length} 篇`
              : `${hits.length} 个匹配${searchingDisk ? ' · 检索中...' : ''}`}
          </span>
          <span>↑↓ · Enter</span>
        </div>

        <div ref={resultList} className="global-search-results" data-testid="global-search-results">
          {hits.length > 0 ? (
            hits.map((hit, idx) => (
              <div
                key={hit.key}
                data-testid={`global-search-hit-${idx}`}
                className={`global-search-item ${idx === selectedIndex ? 'active' : ''}`}
                onMouseMove={() => { if (selectedIndex !== idx) setSelectedIndex(idx); }}
                onClick={() => onSelectHit(hit, query, hit.matches[0]?.lineNumber)}
              >
                <div className="global-search-item-header">
                  <span className="global-search-item-name">{highlightTerms(hit.name, terms)}</span>
                  <div className="global-search-item-badges">
                    {hit.matchCount > 0 && <span className="global-search-count">{hit.matchCount} 处匹配</span>}
                    <span className={`global-search-badge ${hit.source}`}>
                      {hit.source === 'open'
                        ? '已打开'
                        : hit.source === 'kb'
                          ? '知识库'
                          : hit.source === 'folder'
                            ? '文件夹'
                            : '历史记录'}
                    </span>
                  </div>
                </div>
                {hit.path && <div className="global-search-item-path" title={hit.path}>
                  {hit.path.replaceAll('\\', '/').split('/').slice(-3, -1).join(' / ') || hit.path}
                </div>}
                {hit.matches.length > 0 && (
                  <div className="global-search-snippets">
                    {hit.matches.map((m, mIdx) => (
                      <button
                        key={`${hit.key}-line-${m.lineNumber}-${mIdx}`}
                        type="button"
                        className="global-search-snippet-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectHit(hit, query, m.lineNumber);
                        }}
                      >
                        <span className="global-search-line-no">L{m.lineNumber}</span>
                        <span className="global-search-line-text">{highlightTerms(m.lineText, terms)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))
          ) : (
            <div className="global-search-empty">
              {searchingDisk ? '检索中...' : '无匹配结果'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

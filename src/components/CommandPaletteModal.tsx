import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  EditorFile,
  HeadingItem,
  KnowledgeBaseDocSummary,
  MountedFolder,
  OpenedFileRecord,
} from '../types/editor';

export type PaletteCommand = {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  keywords?: string;
  action: () => void;
};

interface CommandPaletteModalProps {
  initialQuery: string;
  source: string;
  onGoToLine: (line: number, column: number) => void;
  openFiles: EditorFile[];
  openedFileHistory: OpenedFileRecord[];
  mountedFolders: MountedFolder[];
  headings: HeadingItem[];
  commands: PaletteCommand[];
  onClose: () => void;
  onSelectOpenFile: (index: number) => void;
  onSelectDiskFile: (filePath: string) => void;
  onSelectHeading: (heading: HeadingItem) => void;
}

type PaletteItem =
  | { kind: 'command'; id: string; title: string; subtitle: string; badge: string; shortcut?: string; run: () => void }
  | { kind: 'heading' | 'line'; id: string; title: string; subtitle: string; badge: string; run: () => void }
  | { kind: 'file'; id: string; title: string; subtitle: string; badge: string; run: () => void };

const fuzzyScore = (text: string, query: string): number => {
  if (!query) return 1;
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  const idx = hay.indexOf(needle);
  if (idx === 0) return 100;
  if (idx > 0) return 60 - Math.min(idx, 30);
  // Subsequence fuzzy matching
  let hi = 0;
  let score = 0;
  for (let ni = 0; ni < needle.length; ni += 1) {
    const pos = hay.indexOf(needle[ni], hi);
    if (pos < 0) return 0;
    score += pos === hi ? 4 : 1;
    hi = pos + 1;
  }
  return Math.max(1, score);
};

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = React.memo(
  ({
    initialQuery,
    source,
    onGoToLine,
    openFiles,
    openedFileHistory,
    mountedFolders,
    headings,
    commands,
    onClose,
    onSelectOpenFile,
    onSelectDiskFile,
    onSelectHeading,
  }) => {
    const [query, setQuery] = useState(initialQuery);
    const [selectedIdx, setSelectedIdx] = useState(0);
    const [kbDocs, setKbDocs] = useState<KnowledgeBaseDocSummary[]>([]);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(initialQuery.length, initialQuery.length);
    }, [initialQuery]);

    useEffect(() => {
      let cancelled = false;
      if (window.electronAPI?.kbListDocuments) {
        void window.electronAPI.kbListDocuments({ limit: 300 }).then((docs) => {
          if (!cancelled && Array.isArray(docs)) setKbDocs(docs);
        });
      }
      return () => {
        cancelled = true;
      };
    }, []);

    const mode = query.startsWith('>') ? 'command' : query.startsWith('#') ? 'heading' :
      /^[:：]/.test(query) ? 'line' : 'file';
    const lines = useMemo(() => mode === 'line' ? source.split('\n') : [], [mode, source]);
    const cleanQuery = mode === 'file' ? query.trim() : query.slice(1).trim();

    const items: PaletteItem[] = useMemo(() => {
      if (mode === 'line') {
        const match = /^(\d+)(?:[:：,，](\d+))?$/.exec(cleanQuery);
        if (!match) return [];
        const line = Number(match[1]);
        const column = Number(match[2] ?? 1);
        if (line < 1 || line > lines.length || column < 1 || column > lines[line - 1].length + 1) return [];
        return [{
          kind: 'line', id: 'location', badge: '定位',
          title: '第 ' + line + ' 行，第 ' + column + ' 列',
          subtitle: lines[line - 1].trim().slice(0, 80) || '空行',
          run: () => { onClose(); onGoToLine(line, column); },
        }];
      }
      if (mode === 'command') {
        return commands
          .map((cmd) => ({
            cmd,
            score: fuzzyScore(`${cmd.label} ${cmd.category} ${cmd.keywords || ''}`, cleanQuery),
          }))
          .filter((entry) => entry.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 40)
          .map(({ cmd }) => ({
            kind: 'command' as const,
            id: `cmd:${cmd.id}`,
            title: cmd.label,
            subtitle: cmd.category,
            badge: '命令',
            shortcut: cmd.shortcut,
            run: () => {
              onClose();
              cmd.action();
            },
          }));
      }

      if (mode === 'heading') {
        return headings
          .map((h) => ({
            h,
            score: fuzzyScore(h.text, cleanQuery),
          }))
          .filter((entry) => entry.score > 0)
          .map(({ h }) => ({
            kind: 'heading' as const,
            id: `heading:${h.id}:${h.line}`,
            title: `${'#'.repeat(h.level)} ${h.text}`,
            subtitle: '第 ' + (h.line + 1) + ' 行',
            badge: `H${h.level}`,
            run: () => {
              onSelectHeading(h);
              onClose();
            },
          }));
      }

      // Unified file quick switcher: open tabs -> recent history -> mounted folders -> SQLite KB
      const seen = new Set<string>();
      const candidates: Array<{ item: PaletteItem; score: number }> = [];

      openFiles.forEach((file, index) => {
        const key = file.path || `open:${file.id}`;
        seen.add(key);
        const score = fuzzyScore(`${file.name} ${file.path}`, cleanQuery);
        if (score > 0) {
          candidates.push({
            score: score + 25,
            item: {
              kind: 'file',
              id: `open:${file.id}`,
              title: file.name,
              subtitle: file.path || '当前标签草稿',
              badge: '已打开',
              run: () => {
                onSelectOpenFile(index);
                onClose();
              },
            },
          });
        }
      });

      openedFileHistory.forEach((rec) => {
        if (!rec.path || seen.has(rec.path)) return;
        seen.add(rec.path);
        const score = fuzzyScore(`${rec.name} ${rec.path}`, cleanQuery);
        if (score > 0) {
          candidates.push({
            score: score + 10,
            item: {
              kind: 'file',
              id: `hist:${rec.path}`,
              title: rec.name,
              subtitle: rec.path,
              badge: '历史',
              run: () => {
                onSelectDiskFile(rec.path);
                onClose();
              },
            },
          });
        }
      });

      mountedFolders.forEach((folder) => {
        folder.files.forEach((f) => {
          if (seen.has(f.path)) return;
          seen.add(f.path);
          const score = fuzzyScore(`${f.name} ${f.relativePath}`, cleanQuery);
          if (score > 0) {
            candidates.push({
              score: score + 5,
              item: {
                kind: 'file',
                id: `mount:${f.path}`,
                title: f.name,
                subtitle: `${folder.name}/${f.relativePath}`,
                badge: '目录',
                run: () => {
                  onSelectDiskFile(f.path);
                  onClose();
                },
              },
            });
          }
        });
      });

      kbDocs.forEach((doc) => {
        if (!doc.path || seen.has(doc.path)) return;
        seen.add(doc.path);
        const score = fuzzyScore(`${doc.title} ${doc.name} ${doc.tags.join(' ')}`, cleanQuery);
        if (score > 0) {
          candidates.push({
            score,
            item: {
              kind: 'file',
              id: `kb:${doc.path}`,
              title: doc.title || doc.name,
              subtitle: doc.path,
              badge: '知识库',
              run: () => {
                onSelectDiskFile(doc.path);
                onClose();
              },
            },
          });
        }
      });

      return candidates
        .sort((a, b) => b.score - a.score)
        .slice(0, 35)
        .map((c) => c.item);
    }, [
      cleanQuery,
      lines,
      onGoToLine,
      commands,
      headings,
      kbDocs,
      mode,
      mountedFolders,
      onClose,
      onSelectDiskFile,
      onSelectHeading,
      onSelectOpenFile,
      openFiles,
      openedFileHistory,
    ]);

    useEffect(() => {
      setSelectedIdx(0);
    }, [query]);

    const resultsRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
      resultsRef.current?.querySelector('.active')?.scrollIntoView?.({ block: 'nearest' });
    }, [selectedIdx, query]);
    const chooseMode = (prefix: string) => {
      setQuery(prefix);
      inputRef.current?.focus();
    };
    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIdx((idx) => (items.length > 0 ? (idx + 1) % items.length : 0));
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIdx((idx) => (items.length > 0 ? (idx - 1 + items.length) % items.length : 0));
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        items[selectedIdx]?.run();
      }
    };

    return (
      <div className="modal-backdrop palette-backdrop" onClick={onClose}>
        <div
          className="command-palette-modal" role="dialog" aria-modal="true" aria-label="快速访问"
          data-testid="command-palette-modal"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="palette-input-row">
            <span className="palette-mode-badge">
              {mode === 'command' ? '命令' : mode === 'heading' ? '标题' : mode === 'line' ? '行列' : '文件'}
            </span>
            <input
              ref={inputRef}
              type="text"
              className="palette-input"
              data-testid="command-palette-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              aria-label="搜索文件、命令、标题或跳转到行"
              placeholder="搜索文件、命令或标题"
            />
          </div>

          <div className="palette-hints">
            <button type="button" className="palette-hint-chip" onClick={() => chooseMode('')}>
              文件速切
            </button>
            <button type="button" className="palette-hint-chip" onClick={() => chooseMode('>')}>
              &gt; 命令面板
            </button>
            <button type="button" className="palette-hint-chip" onClick={() => chooseMode('#')}>
              # 本文大纲
            </button>
            <button type="button" className="palette-hint-chip" onClick={() => chooseMode(':')}>
              : 跳到行
            </button>
          </div>

          <div ref={resultsRef} className="palette-results" data-testid="command-palette-results">
            {items.length === 0 ? (
              <div className="palette-empty" role="status">{mode === 'line'
                ? (cleanQuery ? '请检查行号和列号，' : '') + '共 ' + lines.length + ' 行。输入行号或行号与列号，如 8:3'
                : '没有匹配项'}</div>
            ) : (
              items.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`palette-item-${idx}`}
                  className={`palette-item ${idx === selectedIdx ? 'active' : ''}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={item.run}
                >
                  <div className="palette-item-main">
                    <span className="palette-item-badge">{item.badge}</span>
                    <span className="palette-item-title">{item.title}</span>
                  </div>
                  <div className="palette-item-right">
                    <span className="palette-item-sub">{item.subtitle}</span>
                    {item.kind === 'command' && item.shortcut && (
                      <kbd className="palette-kbd">{item.shortcut}</kbd>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    );
  }
);

CommandPaletteModal.displayName = 'CommandPaletteModal';

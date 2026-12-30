import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorFile, KnowledgeBaseStats, KnowledgeBaseTag, MountedFolder, OpenedFileRecord } from '../types/editor';

export function useKnowledgeBase(
  openFiles: EditorFile[],
  openedFileHistory: OpenedFileRecord[],
  mountedFolders: MountedFolder[],
  isDetached: boolean
) {
  const [kbStats, setKbStats] = useState<KnowledgeBaseStats | null>(null);
  const [kbTags, setKbTags] = useState<KnowledgeBaseTag[]>([]);
  const [kbIndexing, setKbIndexing] = useState(false);

  const folders = useMemo(
    () => Array.from(new Set(mountedFolders.map((f) => f.path).filter(Boolean))).sort(),
    [mountedFolders]
  );

  const filePaths = useMemo(
    () =>
      Array.from(
        new Set([
          ...openFiles.map((f) => f.path).filter(Boolean),
          ...openedFileHistory.map((h) => h.path).filter(Boolean),
        ])
      ).sort(),
    [openFiles, openedFileHistory]
  );

  const sourceSignature = useMemo(() => `${folders.join('|')}::${filePaths.join('|')}`, [folders, filePaths]);
  const sourcesRef = useRef({ folders, filePaths });
  sourcesRef.current = { folders, filePaths };

  const refreshKbMeta = useCallback(async () => {
    if (!window.electronAPI?.kbGetStats) return;
    const [stats, tags] = await Promise.all([
      window.electronAPI.kbGetStats(),
      window.electronAPI.kbListTags ? window.electronAPI.kbListTags() : Promise.resolve([]),
    ]);
    if (stats) setKbStats(stats);
    if (Array.isArray(tags)) setKbTags(tags);
  }, []);

  const reindexKnowledgeBase = useCallback(async (pruneMissing = false) => {
    if (!window.electronAPI?.kbIndexSources) return;
    setKbIndexing(true);
    try {
      const res = await window.electronAPI.kbIndexSources({
        folders: sourcesRef.current.folders,
        filePaths: sourcesRef.current.filePaths,
        pruneMissing,
      });
      if (res?.stats) setKbStats(res.stats);
      if (window.electronAPI.kbListTags) {
        const tags = await window.electronAPI.kbListTags();
        if (Array.isArray(tags)) setKbTags(tags);
      }
    } finally {
      setKbIndexing(false);
    }
  }, []);

  // Incremental background indexing after startup restoration & whenever file/folder sources change
  useEffect(() => {
    if (isDetached || !window.electronAPI?.kbIndexSources) return;
    const timer = window.setTimeout(() => {
      void reindexKnowledgeBase(false);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [isDetached, sourceSignature, reindexKnowledgeBase]);

  return {
    kbStats,
    kbTags,
    kbIndexing,
    refreshKbMeta,
    reindexKnowledgeBase,
  };
}

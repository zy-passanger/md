import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorFile, GitStatusMap, MountedFolder } from '../types/editor';

const EMPTY: GitStatusMap = { repos: {}, files: {} };

export function useGitStatus(
  openFiles: EditorFile[],
  mountedFolders: MountedFolder[],
  currentFilePath: string | null,
  autosaveTick: number
) {
  const [gitStatus, setGitStatus] = useState<GitStatusMap>(EMPTY);
  const generation = useRef(0);
  // Reordering/switching tabs and preview edits do not change the set of Git paths.
  const paths = useMemo(() => Array.from(new Set([
    ...mountedFolders.map(f => f.path), ...openFiles.map(f => f.path), currentFilePath || '',
  ].filter(Boolean))).sort().join('\0'), [currentFilePath, mountedFolders, openFiles]);

  const refreshGitStatus = useCallback(async () => {
    const id = ++generation.current;
    if (!paths || !window.electronAPI?.gitGetStatus) return setGitStatus(EMPTY);
    const result = await window.electronAPI.gitGetStatus({ targetPaths: paths.split('\0') }).catch(() => null);
    if (id === generation.current && result?.files) setGitStatus(result);
  }, [paths]);

  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refreshGitStatus(), 350);
    };
    schedule();
    window.addEventListener('focus', schedule);
    return () => {
      generation.current++;
      window.clearTimeout(timer);
      window.removeEventListener('focus', schedule);
    };
  }, [autosaveTick, refreshGitStatus]);

  return { gitStatus, refreshGitStatus };
}

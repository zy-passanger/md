import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorFile, FileVersion, VersionHistoryMap } from '../types/editor';
import { createClientId, VERSION_SNAPSHOT_INTERVAL_MS } from '../utils/session';

const limit = 20;
const empty: FileVersion[] = [];

export function useVersionHistory(files: EditorFile[], active: EditorFile | null, text: string,
  initial: VersionHistoryMap | undefined, onError: (message: string) => void) {
  const [cache, setCache] = useState<VersionHistoryMap>(initial ?? {});
  const recent = useRef(cache);
  const requests = useRef(new Map<string, symbol>());
  const lastSnapshot = useRef(new Map<string, { content: string; time: number }>());
  const id = active?.id;

  const update = useCallback((key: string, versions: FileVersion[]) => {
    const next = { ...recent.current };
    delete next[key];
    if (versions.length) next[key] = versions.slice(0, limit);
    const keys = Object.keys(next);
    // Cold histories are on disk. Do not pin every document ever opened in RAM.
    if (window.electronAPI?.loadFileVersions && keys.length > 12) {
      for (const oldest of keys.slice(0, -12)) {
        if (oldest === key) continue;
        delete next[oldest];
        requests.current.delete(oldest);
      }
    }
    recent.current = next;
    setCache(next);
  }, []);

  useEffect(() => {
    if (!id || !window.electronAPI?.loadFileVersions || requests.current.has(id)) return;
    const token = Symbol();
    requests.current.set(id, token);
    void window.electronAPI.loadFileVersions(id).then(stored => {
      if (requests.current.get(id) !== token || !Array.isArray(stored) || !stored.length) return;
      const pending = recent.current[id] ?? empty;
      const seen = new Set(pending.map(v => v.id));
      update(id, [...pending, ...stored.filter(v => !seen.has(v.id))]);
    }).catch(() => {
      if (requests.current.get(id) === token) requests.current.delete(id);
    });
  }, [id, update]);

  useEffect(() => {
    const current = new Set(files.map(file => file.id));
    for (const key of lastSnapshot.current.keys()) {
      if (!current.has(key)) lastSnapshot.current.delete(key);
    }
    for (const file of files) {
      if (file.id && !lastSnapshot.current.has(file.id)) {
        lastSnapshot.current.set(file.id, { content: file.content, time: Date.now() });
      }
    }
  }, [files]);

  const snapshot = useCallback((file: EditorFile, reason: string, force = false, backup = false) => {
    const previous = lastSnapshot.current.get(file.id);
    const list = recent.current[file.id] ?? empty;
    if (file.content === list[0]?.content || (!backup && (previous?.content === file.content || !file.content.trim()))) return;
    const now = new Date();
    if (!force && previous && now.getTime() - previous.time < VERSION_SNAPSHOT_INTERVAL_MS) return;
    const version: FileVersion = {
      id: createClientId('version'), createdAt: now.toISOString(), label: reason + ' ' + now.toLocaleString(),
      content: file.content,
    };
    lastSnapshot.current.set(file.id, { content: file.content, time: now.getTime() });
    update(file.id, [version, ...list]);
    const api = window.electronAPI;
    const saving = api?.appendFileVersion
      ? api.appendFileVersion(file.id, version)
      : api?.saveFileVersions?.(file.id, recent.current[file.id]);
    void saving?.then(result => {
      if (!result.success) onError('历史快照保存失败 · ' + (result.error || file.name));
    }).catch(() => onError('历史快照保存失败 · ' + file.name));
  }, [onError, update]);

  useEffect(() => {
    if (!active || !text) return;
    const timer = window.setTimeout(() => snapshot({ ...active, content: text }, '分钟快照'), VERSION_SNAPSHOT_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [active, snapshot, text]);

  const forget = useCallback((key?: string) => {
    if (key) {
      requests.current.delete(key);
      update(key, []);
    } else {
      requests.current.clear();
      recent.current = {};
      setCache({});
    }
  }, [update]);

  useEffect(() => window.electronAPI?.onVersionsCleared?.(forget), [forget]);

  const remove = useCallback((keys: string[]) => {
    for (const key of new Set(keys)) {
      forget(key);
      void window.electronAPI?.deleteFileVersions?.(key).then(result => {
        if (!result.success) onError('无法删除历史版本');
      });
    }
  }, [forget, onError]);

  return { activeVersions: (id && cache[id]) || empty, snapshotVersionForFile: snapshot, removeVersions: remove };
}

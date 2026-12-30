import { useCallback, useEffect, useState } from 'react';
import type { ViewMode } from '../types/editor';

type Drawer = 'sidebar' | 'outline' | null;

function useMinWidth(width: number) {
  const query = '(min-width: ' + width + 'px)';
  const [fits, setFits] = useState(() => window.matchMedia?.(query).matches ?? true);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const sync = () => setFits(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [query]);
  return fits;
}

// The saved preferences describe a wide workspace. Narrow windows borrow the
// panels as transient drawers without overwriting those preferences.
export function useWorkspacePanels(view: ViewMode, width: number, sidebar: boolean, outline: boolean) {
  const [drawer, setDrawer] = useState<Drawer>(null);
  const minimum = view === 'split' ? 660 : 410;
  const dockLeft = useMinWidth(minimum + width + 6);
  const dockRight = useMinWidth(minimum + 216 + (dockLeft && sidebar ? width + 6 : 0));
  const toggleDrawer = useCallback((panel: Drawer) =>
    setDrawer((prev) => prev === panel ? null : panel), []);

  useEffect(() => {
    setDrawer(null);
  }, [dockLeft, dockRight, view]);

  useEffect(() => {
    if (!drawer) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(null);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [drawer]);

  return {
    drawer, dockLeft, dockRight, toggleDrawer, setDrawer,
    left: dockLeft ? sidebar : drawer === 'sidebar',
    right: dockRight ? outline : drawer === 'outline',
  };
}

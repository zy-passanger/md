import { useEffect } from 'react';

const controls = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]';

// Keep keyboard navigation in the top dialog. Watch only top-level children so
// typing into CodeMirror and rebuilding previews do not trigger the observer.
export function useDialogKeyboard(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const root = document.querySelector('.app');
    if (!root) return;
    let dialog: HTMLElement | null = null;
    let lastFocus: HTMLElement | null = document.activeElement as HTMLElement | null;
    const returnTo = new Map<HTMLElement, HTMLElement | null>();
    const remember = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && (!event.target.closest('[aria-modal=true]') ||
        dialog?.contains(event.target))) lastFocus = event.target;
    };
    const sync = () => {
      const dialogs = root.querySelectorAll<HTMLElement>('[aria-modal=true]');
      const next = dialogs[dialogs.length - 1] ?? null;
      if (next === dialog) return;
      if (dialog && !root.contains(dialog)) {
        const previous = returnTo.get(dialog);
        returnTo.delete(dialog);
        if (previous?.isConnected && (!next || next.contains(previous)) &&
          (!document.activeElement || document.activeElement === document.body)) {
          previous.focus({ preventScroll: true });
        }
      }
      dialog = next;
      if (!dialog) return;
      if (!returnTo.has(dialog)) returnTo.set(dialog, lastFocus);
      if (!dialog.contains(document.activeElement)) {
        dialog.tabIndex = -1;
        (dialog.querySelector<HTMLElement>('[autofocus], input:not([readonly]):not([type=checkbox])') ??
          dialog.querySelector<HTMLElement>('button[aria-label="关闭"]') ?? dialog).focus({ preventScroll: true });
      }
    };
    const handle = (event: KeyboardEvent) => {
      if (!dialog || !dialog.isConnected || event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') {
        const backdrop = dialog.closest<HTMLElement>('.app-dialog-backdrop, .modal-backdrop, .image-lightbox-backdrop');
        if (!backdrop) return;
        event.preventDefault();
        event.stopPropagation();
        backdrop.click();
      } else if (event.key === 'Tab') {
        const options = [...dialog.querySelectorAll<HTMLElement>(controls)].filter(el =>
          el.tabIndex >= 0 && el.getClientRects().length && !el.closest('[inert]'));
        const i = options.indexOf(document.activeElement as HTMLElement);
        if (i < 0 || (event.shiftKey ? !i : i === options.length - 1)) {
          event.preventDefault();
          (options[event.shiftKey ? options.length - 1 : 0] ?? dialog).focus();
        }
      }
    };
    const observer = new MutationObserver(sync);
    observer.observe(root, { childList: true });
    document.addEventListener('focusin', remember);
    document.addEventListener('keydown', handle, true);
    sync();
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', remember);
      document.removeEventListener('keydown', handle, true);
    };
  }, [ready]);
}

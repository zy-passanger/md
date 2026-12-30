import { useState } from 'react';
import { linkDestination, readableAddress, type LinkDraft } from '../utils/linkEditing';

export function LinkEditor({ draft, onClose }: { draft: LinkDraft; onClose: () => void }) {
  const display = readableAddress(draft.url);
  const [address, setAddress] = useState(display);
  const [label, setLabel] = useState(draft.label);
  const [stale, setStale] = useState(false);
  const href = linkDestination(address);
  const name = draft.existing ? '编辑链接' : '插入链接';
  const finish = (url: string | null) => {
    if (!draft.apply(url, label.trim() || address.trim())) return setStale(true);
    onClose();
  };
  return (
    <div className="app-dialog-backdrop" onClick={onClose}>
      <form className="app-dialog link-editor" role="dialog" aria-modal="true" aria-label={name}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); onClose(); }
        }}
        onSubmit={e => {
          e.preventDefault();
          if (href && !stale) finish(address === display && draft.existing ? draft.url : href);
        }}>
        <h3>{name}</h3>
        <label>链接地址
          <input type="text" autoFocus data-testid="link-url" value={address} spellCheck={false} autoComplete="off"
            aria-invalid={!!address && !href} onFocus={e => e.currentTarget.select()}
            onChange={e => setAddress(e.target.value)} placeholder="https://…、笔记.md 或 #标题" />
        </label>
        <label>显示文字
          <input type="text" data-testid="link-label" value={label} onChange={e => setLabel(e.target.value)}
            placeholder="留空时显示链接地址" />
        </label>
        {stale ? <p role="alert">原文已改变，请重新选择链接。</p> :
          address && !href ? <p role="alert">请填写有效的网页、邮件地址或文档路径。</p> : null}
        <div className="app-dialog-actions">
          {draft.existing && <button type="button" data-testid="remove-link" className="toolbar-btn remove-link"
            disabled={stale} onClick={() => finish(null)}>移除链接</button>}
          <button type="button" className="toolbar-btn" onClick={onClose}>取消</button>
          <button type="submit" className="toolbar-btn primary-btn" data-testid="apply-link" disabled={!href || stale}>
            {draft.existing ? '更新' : '插入'}
          </button>
        </div>
      </form>
    </div>
  );
}

import React from 'react';
import type { DialogState } from '../types/editor';

interface AppDialogProps {
  dialogState: NonNullable<DialogState>;
  inputValue: string;
  onChangeInput: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export const AppDialog: React.FC<AppDialogProps> = ({
  dialogState,
  inputValue,
  onChangeInput,
  onClose,
  onSubmit,
}) => (
  <div className="app-dialog-backdrop" onClick={onClose}>
    <div
      className="app-dialog"
      role="dialog"
      aria-modal="true"
      onClick={(event) => event.stopPropagation()}
    >
      <h3>{dialogState.title}</h3>
      {dialogState.message && <p>{dialogState.message}</p>}
      {dialogState.kind === 'input' && (
        <input
          type="text"
          autoFocus
          value={inputValue}
          placeholder={dialogState.placeholder}
          onChange={(event) => onChangeInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              onSubmit();
            }
            if (event.key === 'Escape') {
              onClose();
            }
          }}
        />
      )}
      <div className="app-dialog-actions">
        <button type="button" className="toolbar-btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className={`toolbar-btn ${dialogState.kind === 'confirm' && dialogState.tone === 'danger' ? 'danger-btn' : 'primary-btn'}`}
          onClick={onSubmit}
        >
          {dialogState.confirmText}
        </button>
      </div>
    </div>
  </div>
);

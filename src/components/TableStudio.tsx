import React, { useLayoutEffect, useRef, useState } from 'react';
import type { TableCellGrid, TableSelection } from '../types/editor';
import { Icon } from './Icon';

interface TableStudioProps {
  tableGrid: TableCellGrid;
  tableSelection: TableSelection | null;
  onLoadFromDocument: () => void;
  onApply: () => void;
  onClose: () => void;
  onAddRow: () => void;
  onRemoveRow: () => void;
  onAddColumn: () => void;
  onRemoveColumn: () => void;
  onReset: () => void;
  onCellChange: (rowIndex: number, columnIndex: number, value: string) => void;
}

export const TableStudio: React.FC<TableStudioProps> = ({
  tableGrid, tableSelection, onLoadFromDocument, onApply, onClose,
  onAddRow, onRemoveRow, onAddColumn, onRemoveColumn, onReset, onCellChange,
}) => {
  const [requestedPage, setPage] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const width = tableGrid[0].length;
  // Keep the header visible and avoid mounting thousands of form controls.
  const perPage = Math.max(1, Math.min(64, Math.floor(480 / width)));
  const pages = Math.max(1, Math.ceil((tableGrid.length - 1) / perPage));
  const page = Math.min(requestedPage, pages - 1);
  const first = page * perPage + 1;
  useLayoutEffect(() => { setPage(0); }, [tableSelection]);
  useLayoutEffect(() => { if (grid.current) grid.current.scrollTop = 0; }, [page]);
  const rowView = (row: string[], rowIndex: number) => (
    <tr key={rowIndex}>
      {row.map((cell, column) => (
        <td key={column}>
          <textarea
            data-testid={`table-cell-${rowIndex}-${column}`}
            aria-label={`${rowIndex ? '第 ' + rowIndex + ' 行' : '表头'}，第 ${column + 1} 列`}
            className={`table-studio-input ${rowIndex === 0 ? 'header-cell' : ''}`}
            rows={Math.min(6, cell.split('\n').length)}
            value={cell}
            onChange={e => onCellChange(rowIndex, column, e.target.value)}
          />
        </td>
      ))}
    </tr>
  );
  return (
    <section className="table-studio" data-testid="table-studio" aria-label="表格工作台"
      onKeyDown={e => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          onApply();
        }
      }}>
      <div className="table-studio-header">
        <h3>表格 <span className="studio-size">{tableGrid.length} 行 × {width} 列</span></h3>
        <div className="table-studio-actions">
          <button data-testid="table-import-current" type="button" className="toolbar-btn" onClick={onLoadFromDocument}>
            导入当前表格
          </button>
          <button data-testid="table-apply" type="button" className="toolbar-btn primary-btn" onClick={onApply}>
            {tableSelection ? '更新文档表格' : '插入表格'}
          </button>
          <button data-testid="table-close" type="button" className="toolbar-btn icon-only" aria-label="关闭表格工作台" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
      </div>
      <div className="table-studio-toolbar">
        <button data-testid="table-add-row" type="button" className="toolbar-btn" onClick={() => {
          setPage(Math.floor((tableGrid.length - 1) / perPage));
          onAddRow();
          requestAnimationFrame(() => grid.current?.querySelector<HTMLTextAreaElement>('tbody tr:last-child textarea')?.select());
        }}><Icon name="add" size={14} />加行</button>
        <button data-testid="table-remove-row" type="button" className="toolbar-btn" disabled={tableGrid.length <= 2 || page + 1 !== pages}
          onClick={onRemoveRow}>删末行</button>
        <button data-testid="table-add-column" type="button" className="toolbar-btn" onClick={onAddColumn}>
          <Icon name="add" size={14} />加列
        </button>
        <button data-testid="table-remove-column" type="button" className="toolbar-btn" disabled={width < 2} onClick={onRemoveColumn}>
          删末列
        </button>
        <button data-testid="table-reset" type="button" className="toolbar-btn" onClick={() => { setPage(0); onReset(); }}>重置</button>
        {pages > 1 && <div className="studio-pages">
          <button type="button" aria-label="表格上一页" className="toolbar-btn icon-only" disabled={!page} onClick={() => setPage(page - 1)}>
            <Icon name="left" />
          </button>
          <span aria-live="polite">{page + 1} / {pages}</span>
          <button type="button" aria-label="表格下一页" className="toolbar-btn icon-only" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
            <Icon name="right" />
          </button>
        </div>}
      </div>
      <div className="table-studio-grid" data-testid="table-studio-grid" ref={grid}>
        <table className="table-studio-table" data-testid="table-studio-table">
          <thead>{rowView(tableGrid[0], 0)}</thead>
          <tbody>{tableGrid.slice(first, first + perPage).map((row, i) => rowView(row, first + i))}</tbody>
        </table>
      </div>
    </section>
  );
};

import React from 'react';
import { Icon } from './Icon';
import { flowchartTemplates } from '../utils/session';

interface FlowchartStudioProps {
  source: string;
  updating: boolean;
  rendering: boolean;
  onEnlarge: () => void;
  svg: string;
  error: string;
  onChangeSource: (value: string) => void;
  onInsertSnippet: (snippet: string) => void;
  onInsertToDocument: () => void;
  onExportSvg: () => void;
  onClose: () => void;
}

const SNIPPETS: Array<{ id: string; label: string; code: string }> = [
  { id: 'process', label: '处理块', code: '    NodeA[Process Step]' },
  { id: 'decision', label: '判断块', code: '    Decision{Decision?}' },
  { id: 'start', label: '开始/结束', code: '    Start([Start])' },
  { id: 'subgraph', label: '子流程', code: '    subgraph SubProcess[Sub Process]\n        Step1[Task]\n    end' },
  { id: 'link', label: '连线', code: '    NodeA --> NodeB' },
  { id: 'database', label: '数据库', code: '    DB[(Database)]' },
  { id: 'queue', label: '队列', code: '    Queue[[Queue]]' },
  { id: 'io', label: '输入输出', code: '    Note[/Manual Input/]' },
  { id: 'service', label: '服务', code: '    Service{{Service}}' },
  { id: 'dashed', label: '虚线', code: '    NodeA -.-> NodeB' },
  { id: 'conditional', label: '条件线', code: '    NodeA -->|通过| NodeB' },
];

export const FlowchartStudio: React.FC<FlowchartStudioProps> = ({
  source,
  updating,
  rendering,
  onEnlarge,
  svg,
  error,
  onChangeSource,
  onInsertSnippet,
  onInsertToDocument,
  onExportSvg,
  onClose,
}) => (
  <div className="flowchart-studio" data-testid="flowchart-studio" role="region" aria-label="流程图工作台"
    onKeyDown={e => {
      if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        onInsertToDocument();
      }
    }}>
    <div className="flowchart-studio-header">
      <h3>流程图 <span className="studio-size">Mermaid</span></h3>
      <div className="flowchart-studio-actions">
        <button type="button" className="toolbar-btn" onClick={onEnlarge} disabled={rendering || !svg}>
          <Icon name="search" size={14} />放大
        </button>
        <button data-testid="flowchart-insert" type="button" className="toolbar-btn primary-btn" onClick={onInsertToDocument}>
          {updating ? '更新流程图' : '插入文档'}
        </button>
        <button data-testid="flowchart-export-svg" type="button" className="toolbar-btn" onClick={onExportSvg} disabled={rendering || !svg}>
          导出 SVG
        </button>
        <button type="button" className="toolbar-btn icon-only" aria-label="关闭流程图工作台" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
    </div>

    <div className="flowchart-template-grid" data-testid="flowchart-template-grid">
      {flowchartTemplates.map((template) => (
        <button
          key={template.id}
          type="button"
          data-testid={`flowchart-template-${template.id}`}
          className="flowchart-template-card"
          onClick={() => onChangeSource(template.source)}
        >
          <span className="flowchart-template-title">{template.label}</span>
        </button>
      ))}
    </div>

    <div className="flowchart-component-bar" data-testid="flowchart-component-bar">
      {SNIPPETS.map((item) => (
        <button
          key={item.id}
          data-testid={`flowchart-snippet-${item.id}`}
          type="button"
          className="toolbar-btn"
          onClick={() => onInsertSnippet(item.code)}
        >
          {item.label}
        </button>
      ))}
    </div>

    <div className="flowchart-studio-layout">
      <textarea
        data-testid="flowchart-editor"
        className="flowchart-editor"
        aria-label="Mermaid 源码"
        value={source}
        onChange={(e) => onChangeSource(e.target.value)}
        spellCheck={false}
      />
      <div className="flowchart-preview" data-testid="flowchart-preview" aria-busy={rendering}>
        {error ? <div className="flowchart-error">{error}</div> : <div dangerouslySetInnerHTML={{ __html: svg }} />}
      </div>
    </div>
  </div>
);

import type { MarkdownTask } from '../utils/markdown';
import { Icon } from './Icon';
import React, { useMemo, useState } from 'react';
import {
  computeTaskProgress,
  parseDocumentFrontMatter,
  serializeFrontMatterDocument,
} from '../utils/frontMatter';

interface FrontMatterBarProps {
  content: string;
  taskSource: string | MarkdownTask[];
  onUpdateContent: (nextContent: string) => void;
  onJumpToLine: (lineNumber: number) => void;
}

export const FrontMatterBar: React.FC<FrontMatterBarProps> = React.memo(
  ({ content, taskSource, onUpdateContent, onJumpToLine }) => {
    const parsed = useMemo(() => parseDocumentFrontMatter(content), [content]);
    const tasks = useMemo(() => computeTaskProgress(taskSource), [taskSource]);
    const [collapsed, setCollapsed] = useState(() => window.matchMedia?.('(max-height: 520px)').matches ?? false);
    React.useEffect(() => {
      const media = window.matchMedia?.('(max-height: 520px)');
      if (!media) return;
      const adapt = () => setCollapsed(media.matches);
      media.addEventListener('change', adapt);
      return () => media.removeEventListener('change', adapt);
    }, []);
    const [newTag, setNewTag] = useState('');
    const [addingProp, setAddingProp] = useState(false);
    const [editing, setEditing] = useState<{ key: string; value: string } | null>(null);
    const [propKey, setPropKey] = useState('');
    const [propVal, setPropVal] = useState('');

    if (!parsed.hasFrontMatter && tasks.total === 0) {
      return null;
    }

    const commitFrontMatter = (nextFields: Record<string, string>, nextTags: string[]) => {
      const nextDoc = serializeFrontMatterDocument(nextFields, nextTags, parsed.body, parsed);
      onUpdateContent(nextDoc);
    };

    const handleAddTag = () => {
      const clean = newTag.replace(/^#/, '').trim();
      if (!clean) return;
      const nextTags = Array.from(new Set([...parsed.tags, clean]));
      commitFrontMatter(parsed.fields, nextTags);
      setNewTag('');
    };

    const handleRemoveTag = (tag: string) => {
      const nextTags = parsed.tags.filter((t) => t !== tag);
      commitFrontMatter(parsed.fields, nextTags);
    };

    const beginProperty = (key = '') => {
      setEditing(key ? { key, value: parsed.fields[key] } : null);
      setPropKey(key);
      setPropVal(key ? parsed.fields[key] : '');
      setAddingProp(true);
    };

    const key = propKey.trim();
    const invalid = !key ? '' : !/^[\w\u4e00-\u9fff-]+$/.test(key) ? '属性名只能包含文字、数字、短横线和下划线'
      : key.toLowerCase() === 'tags' ? '请在标签栏中修改标签'
      : editing ? (parsed.fields[key] !== editing.value || !parsed.simpleFields.includes(key) ? '原属性已变化，请重新打开' : '')
      : Object.hasOwn(parsed.fields, key) ? '属性已存在' : '';

    const saveProperty = () => {
      if (!key || invalid) return;
      commitFrontMatter({ ...parsed.fields, [key]: propVal.trim() }, parsed.tags);
      setAddingProp(false);
    };

    const handleRemoveProperty = (key: string) => {
      const next = { ...parsed.fields };
      delete next[key];
      commitFrontMatter(next, parsed.tags);
    };

    const fieldEntries = Object.entries(parsed.fields);
    const pct = tasks.total > 0 ? Math.round((tasks.done / tasks.total) * 100) : 0;

    return (
      <div className="frontmatter-bar" data-testid="frontmatter-bar">
        <div className="frontmatter-header">
          {parsed.hasFrontMatter && (
            <button
              type="button"
              className="frontmatter-toggle"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((v) => !v)}
              title={collapsed ? '展开文档属性' : '折叠文档属性'}
            >
              <Icon name={collapsed ? 'right' : 'down'} size={13} />
              <span>文档属性</span>
              <span className="frontmatter-count">
                {parsed.tags.length} 标签 · {fieldEntries.length} 字段
              </span>
            </button>
          )}
          {tasks.total > 0 && (
            <button
              type="button"
              className={`task-progress-pill ${tasks.done === tasks.total ? 'is-complete' : ''}`}
              data-testid="task-progress-pill"
              disabled={tasks.done === tasks.total}
              onClick={() => {
                if (tasks.nextUncheckedLine) onJumpToLine(tasks.nextUncheckedLine);
              }}
              title={
                tasks.nextUncheckedLine
                  ? `点击跳转到下一个未完成待办（第 ${tasks.nextUncheckedLine} 行）`
                  : '所有待办事项已完成'
              }
            >
              <span>
                待办 {tasks.done}/{tasks.total}
              </span>
              <span className="task-progress-track">
                <span className="task-progress-fill" style={{ width: `${pct}%` }} />
              </span>
            </button>
          )}
        </div>

        {parsed.hasFrontMatter && !collapsed && (
          <div className="frontmatter-body">
            <div className="frontmatter-row">
              <span className="frontmatter-key">标签</span>
              <div className="frontmatter-tags">
                {parsed.tags.map((tag) => (
                  <span key={tag} className="fm-tag-chip" data-testid={`fm-tag-${tag}`}>
                    #{tag}
                    <button
                      type="button"
                      className="fm-tag-remove"
                      onClick={() => handleRemoveTag(tag)}
                      title={`移除标签 #${tag}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <input
                  type="text"
                  className="fm-tag-input"
                  data-testid="fm-add-tag-input"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  placeholder="+ 添加标签"
                  aria-label="添加标签，按回车确认"
                />
              </div>
            </div>

            {fieldEntries.length > 0 && (
              <div className="frontmatter-fields">
                {fieldEntries.map(([key, val]) => (
                  <span key={key} className="fm-field-chip">
                    <span className="fm-field-k">{key}</span>
                    {parsed.simpleFields.includes(key) ? (
                      <button type="button" className="fm-field-v" title={val} aria-label={'编辑属性 ' + key}
                        onClick={() => beginProperty(key)}>{val || '—'}</button>
                    ) : <span className="fm-field-v" title={val}>{val || '—'}</span>}
                    <button
                      type="button"
                      className="fm-tag-remove"
                      onClick={() => handleRemoveProperty(key)}
                      title={`删除字段 ${key}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
                {!addingProp && (
                  <button
                    type="button"
                    className="fm-add-prop-btn"
                    onClick={() => beginProperty()}
                  >
                    + 属性
                  </button>
                )}
              </div>
            )}

            {fieldEntries.length === 0 && !addingProp && (
              <button
                type="button"
                className="fm-add-prop-btn"
                onClick={() => beginProperty()}
              >
                + 添加属性字段
              </button>
            )}

            {addingProp && (
              <div className="fm-prop-editor" key={editing?.key ?? ''} onKeyDown={event => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  setAddingProp(false);
                }
              }}>
                <input
                  type="text"
                  className="fm-prop-input"
                  aria-label="属性名"
                  autoFocus={!editing}
                  readOnly={!!editing}
                  placeholder="属性名（如 status）"
                  value={propKey}
                  onChange={(e) => setPropKey(e.target.value)}
                />
                <input
                  type="text"
                  className="fm-prop-input"
                  aria-label="属性值"
                  autoFocus={!!editing}
                  placeholder="属性值（如 进行中）"
                  value={propVal}
                  onChange={(e) => setPropVal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      saveProperty();
                    }
                  }}
                />
                <button type="button" className="toolbar-btn primary-btn" onClick={saveProperty} disabled={!key || !!invalid}>
                  {editing ? '更新' : '添加'}
                </button>
                <button type="button" className="toolbar-btn" onClick={() => setAddingProp(false)}>
                  取消
                </button>
                {invalid && <span className="fm-field-error" role="alert">{invalid}</span>}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);

FrontMatterBar.displayName = 'FrontMatterBar';

import { Icon } from './Icon';
import React, { useEffect, useRef, useState } from 'react';
import type { CustomTemplateRecord, ExportSkin, Theme, ViewMode } from '../types/editor';
import { DOCUMENT_TEMPLATES, type DocumentTemplate } from '../utils/templates';
import { EXPORT_SKINS } from '../utils/exportSkins';

type DropdownKey = 'new' | 'tools' | 'appearance' | 'window' | 'export' | null;

interface ToolbarProps {
  isDetached: boolean;
  showSidebar: boolean;
  viewMode: ViewMode;
  showFindReplace: boolean;
  showGlobalSearch: boolean;
  showKnowledgeBase: boolean;
  kbDocCount: number;
  showTOC: boolean;
  showTableStudio: boolean;
  showFlowchartStudio: boolean;
  fontSize: number;
  theme: Theme;
  focusMode: boolean;
  miniMode: boolean;
  alwaysOnTop: boolean;
  richCopyToast: string;
  showPreferences: boolean;
  customTemplates: CustomTemplateRecord[];
  exportSkin: ExportSkin;
  onToggleSidebar: () => void;
  onReattachMain: () => void;
  onCreateProject: () => void;
  onCreateFile: () => void;
  onCreateFromTemplate: (template: DocumentTemplate) => void;
  onCreateFromCustomTemplate: (template: CustomTemplateRecord) => void;
  onSaveAsCustomTemplate: () => void;
  onDeleteCustomTemplate: (id: string) => void;
  onOpenFolder: () => void;
  onSetViewMode: (mode: ViewMode) => void;
  onToggleFindReplace: () => void;
  onOpenGlobalSearch: () => void;
  onOpenKnowledgeBase: () => void;
  onOpenCommandPalette: () => void;
  onOpenSlideMode: () => void;
  onToggleTOC: () => void;
  onToggleTableStudio: () => void;
  onToggleFlowchartStudio: () => void;
  onAlignTable: () => void;
  onInsertCallout: (kind: 'NOTE' | 'TIP' | 'WARNING') => void;
  onInsertWikiLink: () => void;
  onCheckLinks: () => void;
  onDecreaseFontSize: () => void;
  onIncreaseFontSize: () => void;
  onSetTheme: (theme: Theme) => void;
  onOpenShortcuts: () => void;
  onToggleFocusMode: () => void;
  onToggleMiniMode: () => void;
  onToggleAlwaysOnTop: () => void;
  onSetExportSkin: (skin: ExportSkin) => void;
  onCopyRichText: () => void;
  onExportPdf: () => void;
  onExportLongImage: () => void;
  onExportHtml: () => void;
  onExportWord: () => void;
  onOpenPreferences: () => void;
}

export const Toolbar: React.FC<ToolbarProps> = React.memo(
  ({
    isDetached,
    showSidebar,
    viewMode,
    showFindReplace,
    showGlobalSearch,
    showKnowledgeBase,
    kbDocCount,
    showTOC,
    showTableStudio,
    showFlowchartStudio,
    fontSize,
    theme,
    focusMode,
    miniMode,
    alwaysOnTop,
    richCopyToast,
    showPreferences,
    customTemplates,
    exportSkin,
    onToggleSidebar,
    onReattachMain,
    onCreateProject,
    onCreateFile,
    onCreateFromTemplate,
    onCreateFromCustomTemplate,
    onSaveAsCustomTemplate,
    onDeleteCustomTemplate,
    onOpenFolder,
    onSetViewMode,
    onToggleFindReplace,
    onOpenGlobalSearch,
    onOpenKnowledgeBase,
    onOpenCommandPalette,
    onOpenSlideMode,
    onToggleTOC,
    onToggleTableStudio,
    onToggleFlowchartStudio,
    onAlignTable,
    onInsertCallout,
    onInsertWikiLink,
    onCheckLinks,
    onDecreaseFontSize,
    onIncreaseFontSize,
    onSetTheme,
    onOpenShortcuts,
    onToggleFocusMode,
    onToggleMiniMode,
    onToggleAlwaysOnTop,
    onSetExportSkin,
    onCopyRichText,
    onExportPdf,
    onExportLongImage,
    onExportHtml,
    onExportWord,
    onOpenPreferences,
  }) => {
    const [openDropdown, setOpenDropdown] = useState<DropdownKey>(null);
    const toolbarRef = useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
      if (!openDropdown) return;
      const menu = toolbarRef.current?.querySelector<HTMLElement>('.toolbar-dropdown-menu');
      const trigger = menu?.previousElementSibling as HTMLButtonElement | null;
      if (!menu || !trigger) return;
      const place = () => {
        const rect = trigger.getBoundingClientRect();
        const desired = menu.classList.contains('toolbar-dropdown-right') ? rect.right - menu.offsetWidth : rect.left;
        menu.style.position = 'fixed';
        menu.style.inset = (rect.bottom + 6) + 'px auto auto ' + Math.max(8, Math.min(desired, innerWidth - menu.offsetWidth - 8)) + 'px';
        menu.style.maxHeight = Math.max(88, innerHeight - rect.bottom - 14) + 'px';
      };
      place();
      const navigate = (e: KeyboardEvent) => {
        if (e.isComposing || e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
        if (e.key === 'Escape') { e.preventDefault(); trigger.focus(); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
        const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        if (!buttons.length) return;
        e.preventDefault();
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
          e.key === 'ArrowUp' ? (current <= 0 ? buttons.length : current) - 1 : (current + 1) % buttons.length;
        buttons[next].focus();
      };
      const blur = (e: FocusEvent) => {
        if (e.target instanceof Node && !menu.parentElement?.contains(e.target)) setOpenDropdown(null);
      };
      window.addEventListener('resize', place);
      document.addEventListener('keydown', navigate);
      document.addEventListener('focusin', blur);
      return () => {
        window.removeEventListener('resize', place);
        document.removeEventListener('keydown', navigate);
        document.removeEventListener('focusin', blur);
      };
    }, [openDropdown]);

    useEffect(() => {
      if (!openDropdown) return;
      const handleOutside = (event: MouseEvent) => {
        if (toolbarRef.current && !toolbarRef.current.contains(event.target as Node)) {
          setOpenDropdown(null);
        }
      };
      const handleEsc = (event: KeyboardEvent) => {
        if (event.key === 'Escape') setOpenDropdown(null);
      };
      window.addEventListener('mousedown', handleOutside);
      window.addEventListener('keydown', handleEsc);
      return () => {
        window.removeEventListener('mousedown', handleOutside);
        window.removeEventListener('keydown', handleEsc);
      };
    }, [openDropdown]);

    const toggleMenu = (key: Exclude<DropdownKey, null>) => {
      setOpenDropdown((prev) => (prev === key ? null : key));
    };

    const runAndClose = (fn: () => void) => () => {
      setOpenDropdown(null);
      fn();
    };

    return (
      <div className="toolbar" ref={toolbarRef}>
        <div className="toolbar-left" data-testid="toolbar-left">
          {isDetached ? (
            <>
              <button
                className="toolbar-btn is-active"
                type="button"
                data-testid="reattach-main-btn"
                onClick={onReattachMain}
                title="将此文档同步并合并回主窗口"
              >
                <Icon name="merge" /><span>合并回主窗</span>
              </button>
              <span className="toolbar-divider compact-hidden" />
            </>
          ) : (
            <>
              <button
                className={`toolbar-btn compact-hidden ${showSidebar ? 'is-active' : ''}`}
                type="button"
                onClick={onToggleSidebar}
                title="切换侧边栏"
                aria-pressed={showSidebar}
              >
                <Icon name="sidebar" size={17} />
                <span>侧栏</span>
              </button>

              <div className="toolbar-dropdown-wrap">
                <button
                  type="button"
                  data-testid="menu-new-btn"
              aria-expanded={openDropdown === 'new'}
              aria-label="新建"
                  className={`toolbar-btn ${openDropdown === 'new' ? 'is-active' : ''}`}
                  onClick={() => toggleMenu('new')}
                  title="新建文档、项目或打开本地文件夹"
                >
                  <Icon name="add" /><span>新建</span>
                  <Icon name="down" size={12} className="dropdown-caret" />
                </button>
                {openDropdown === 'new' && (
                  <div className="toolbar-dropdown-menu" data-testid="menu-new-popover">
                    <button type="button" className="dropdown-item" data-testid="new-file-action" onClick={runAndClose(onCreateFile)}>
                      <span>新建文档</span>
                      <kbd>⌘N</kbd>
                    </button>
                    <button type="button" className="dropdown-item" data-testid="new-project-action" onClick={runAndClose(onCreateProject)}>
                      <span>新建项目</span>
                    </button>
                    <button type="button" className="dropdown-item" data-testid="mount-folder-action" onClick={runAndClose(onOpenFolder)}>
                      <span>挂载文件夹...</span>
                      <kbd>⇧⌘O</kbd>
                    </button>
                    <div className="dropdown-sep" />
                    <div className="dropdown-group-label">模板</div>
                    {DOCUMENT_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        className="dropdown-item"
                        data-testid={`new-template-${tpl.id}`}
                        onClick={runAndClose(() => onCreateFromTemplate(tpl))}
                      >
                        <span>{tpl.label}</span>
                      </button>
                    ))}
                    {customTemplates.length > 0 && (
                      <>
                        <div className="dropdown-sep" />
                        <div className="dropdown-group-label">我的自定义模板</div>
                        {customTemplates.map((tpl) => (
                          <div key={tpl.id} className="dropdown-custom-tpl-row">
                            <button
                              type="button"
                              className="dropdown-item"
                              data-testid={`custom-template-${tpl.id}`}
                              onClick={runAndClose(() => onCreateFromCustomTemplate(tpl))}
                            >
                              <span>{tpl.name}</span>
                            </button>
                            <button
                              type="button"
                              className="dropdown-tpl-del"
                              title="删除此模板"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteCustomTemplate(tpl.id);
                              }}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </>
                    )}
                    <div className="dropdown-sep" />
                    <button
                      type="button"
                      className="dropdown-item"
                      data-testid="save-custom-template-action"
                      onClick={runAndClose(onSaveAsCustomTemplate)}
                    >
                      <span>＋ 存为模板...</span>
                    </button>
                  </div>
                )}
              </div>

              <span className="toolbar-divider compact-hidden" />
            </>
          )}

          <div className="view-mode-buttons compact-hidden" data-testid="view-mode-buttons">
            <button
              data-testid="view-editor"
              aria-pressed={viewMode === 'editor'}
              className={`view-btn ${viewMode === 'editor' ? 'active' : ''}`}
              onClick={() => onSetViewMode('editor')}
              title="纯编辑"
            >
              <Icon name="editor" size={17} />
            </button>
            <button
              data-testid="view-split"
              aria-pressed={viewMode === 'split'}
              className={`view-btn ${viewMode === 'split' ? 'active' : ''}`}
              onClick={() => onSetViewMode('split')}
              title="分屏预览"
            >
              <Icon name="split" size={17} />
            </button>
            <button
              data-testid="view-preview"
              aria-pressed={viewMode === 'preview'}
              className={`view-btn ${viewMode === 'preview' ? 'active' : ''}`}
              onClick={() => onSetViewMode('preview')}
              title="纯预览"
            >
              <Icon name="preview" size={17} />
            </button>
          </div>

          <span className="toolbar-divider compact-hidden" />

          <button
            data-testid="toggle-find-replace"
            className={`toolbar-btn icon-only ${showFindReplace ? 'is-active' : ''}`}
            onClick={onToggleFindReplace}
            title="当前文档查找与替换 (Cmd+F)"
          >
            <Icon name="search" size={17} />
          </button>

          <button
            data-testid="toggle-global-search"
            className={`toolbar-btn compact-hidden ${showGlobalSearch ? 'is-active' : ''}`}
            type="button"
            onClick={onOpenGlobalSearch}
            title="全局搜索所有文档与本地知识库 (Cmd+Shift+F)"
          >
            <Icon name="files" /><span>全局搜索</span>
          </button>

          <button
            data-testid="toggle-kb-modal"
            className={`toolbar-btn compact-hidden ${showKnowledgeBase ? 'is-active' : ''}`}
            type="button"
            onClick={onOpenKnowledgeBase}
            title="本地 SQLite 知识库与 MCP 大模型接入"
          >
            <Icon name="library" /><span>知识库</span>
            {kbDocCount > 0 && <span className="toolbar-mini-count">{kbDocCount}</span>}
          </button>

          <div className="toolbar-dropdown-wrap compact-hidden">
            <button
              type="button"
              data-testid="menu-tools-btn"
              aria-expanded={openDropdown === 'tools'}
              aria-label="工具"
              className={`toolbar-btn ${
                openDropdown === 'tools' || showTableStudio || showFlowchartStudio ? 'is-active' : ''
              }`}
              onClick={() => toggleMenu('tools')}
              title="表格、流程图、提示框与双链排版工具"
            >
              <Icon name="tools" /><span>工具</span>
              <Icon name="down" size={12} className="dropdown-caret" />
            </button>
            {openDropdown === 'tools' && (
              <div className="toolbar-dropdown-menu" data-testid="menu-tools-popover">
                <button type="button" className="dropdown-item" data-testid="toggle-table-studio" onClick={runAndClose(onToggleTableStudio)}>
                  <span>表格</span>
                </button>
                <button type="button" className="dropdown-item" data-testid="align-table-action" onClick={runAndClose(onAlignTable)}>
                  <span>对齐表格</span>
                </button>
                <button type="button" className="dropdown-item" data-testid="toggle-flowchart-studio" onClick={runAndClose(onToggleFlowchartStudio)}>
                  <span>流程图</span>
                </button>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" data-testid="insert-callout-note" onClick={runAndClose(() => onInsertCallout('NOTE'))}>
                  <span>说明块</span>
                </button>
                <button type="button" className="dropdown-item" data-testid="insert-callout-tip" onClick={runAndClose(() => onInsertCallout('TIP'))}>
                  <span>技巧块</span>
                </button>
                <button type="button" className="dropdown-item" data-testid="insert-callout-warning" onClick={runAndClose(() => onInsertCallout('WARNING'))}>
                  <span>警告块</span>
                </button>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" data-testid="insert-wikilink-action" onClick={runAndClose(onInsertWikiLink)}>
                  <span>文档双链 [[...]]</span>
                </button>
                <button type="button" className="dropdown-item" data-testid="check-links" onClick={runAndClose(onCheckLinks)}>
                  <span>检查文档链接</span>
                </button>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" data-testid="open-command-palette-action" onClick={runAndClose(onOpenCommandPalette)}>
                  <span>命令面板</span>
                  <kbd>⌘P</kbd>
                </button>
                <button type="button" className="dropdown-item" data-testid="open-slide-mode-action" onClick={runAndClose(onOpenSlideMode)}>
                  <span>幻灯片演示</span>
                  <kbd>⌥⌘P</kbd>
                </button>
              </div>
            )}
          </div>

          <button
            data-testid="toggle-toc"
            className={`toolbar-btn icon-only compact-hidden ${showTOC ? 'is-active' : ''}`}
            onClick={onToggleTOC}
            aria-pressed={showTOC}
            title="显示或隐藏大纲与反向链接"
          >
            <Icon name="outline" size={17} />
          </button>
        </div>

        <div className="toolbar-right" data-testid="toolbar-right">
          {/* Appearance Popover: Font Size + Theme (incl. System) + Shortcuts */}
          <div className="toolbar-dropdown-wrap compact-hidden">
            <button
              type="button"
              data-testid="menu-appearance-btn"
              aria-expanded={openDropdown === 'appearance'}
              aria-label="外观"
              className={`toolbar-btn ${openDropdown === 'appearance' ? 'is-active' : ''}`}
              onClick={() => toggleMenu('appearance')}
              title="外观、字号与快捷键速查"
            >
              <Icon name="appearance" /><span>外观</span>
              <Icon name="down" size={12} className="dropdown-caret" />
            </button>
            {openDropdown === 'appearance' && (
              <div className="toolbar-dropdown-menu toolbar-dropdown-right appearance-popover" data-testid="menu-appearance-popover">
                <div className="dropdown-section-row">
                  <span className="dropdown-section-label">编辑器字号</span>
                  <div className="font-size-control">
                    <button data-testid="font-size-decrease" type="button" onClick={onDecreaseFontSize}>
                      -
                    </button>
                    <span data-testid="font-size-value">{fontSize}px</span>
                    <button data-testid="font-size-increase" type="button" onClick={onIncreaseFontSize}>
                      +
                    </button>
                  </div>
                </div>
                <div className="dropdown-section-row">
                  <span className="dropdown-section-label">界面主题</span>
                  <select
                    data-testid="theme-select"
                    className="theme-select"
                    value={theme}
                    onChange={(e) => onSetTheme(e.target.value as Theme)}
                  >
                    <option value="system">跟随系统</option>
                    <option value="light">浅色</option>
                    <option value="dark">深色</option>
                    <option value="sepia">护眼纸</option>
                  </select>
                </div>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" data-testid="open-shortcuts-action" onClick={runAndClose(onOpenShortcuts)}>
                  <span>快捷键</span>
                  <kbd>⌘/</kbd>
                </button>
              </div>
            )}
          </div>

          {/* Streamlined Window Modes Dropdown: ONLY Focus / Mini Window / Pin */}
          <div className="toolbar-dropdown-wrap">
            <button
              type="button"
              data-testid="menu-window-btn"
              aria-expanded={openDropdown === 'window'}
              aria-label="窗口"
              className={`toolbar-btn ${
                openDropdown === 'window' || focusMode || miniMode ? 'is-active' : ''
              }`}
              onClick={() => toggleMenu('window')}
              title="专注写作模式、小窗模式与窗口置顶"
            >
              <Icon name="window" /><span>窗口</span>
              <Icon name="down" size={12} className="dropdown-caret" />
            </button>
            {openDropdown === 'window' && (
              <div className="toolbar-dropdown-menu toolbar-dropdown-right" data-testid="menu-window-popover">
                <button type="button" className="dropdown-item" data-testid="toggle-focus-mode" onClick={runAndClose(onToggleFocusMode)}>
                  <span>{focusMode ? '✓ 专注写作' : '专注写作'}</span>
                  <kbd>⇧⌘↩</kbd>
                </button>
                <button type="button" className="dropdown-item" data-testid="toggle-mini-mode" onClick={runAndClose(onToggleMiniMode)}>
                  <span>{miniMode ? '✓ 小窗模式' : '小窗模式'}</span>
                </button>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" data-testid="toggle-pin-window" onClick={runAndClose(onToggleAlwaysOnTop)}>
                  <span>{alwaysOnTop ? '取消置顶' : '窗口置顶'}</span>
                </button>
              </div>
            )}
          </div>

          {alwaysOnTop && (
            <button
              type="button"
              className="toolbar-btn icon-only is-active"
              onClick={onToggleAlwaysOnTop}
              title="窗口已置顶（点击取消置顶）"
            >
              <Icon name="pin" />
            </button>
          )}

          {/* Unified Export / Share Dropdown (Replaces flat RichText / PDF / HTML / Word buttons) */}
          <div className="toolbar-dropdown-wrap compact-hidden">
            <button
              type="button"
              data-testid="menu-export-btn"
              aria-expanded={openDropdown === 'export'}
              aria-label="导出"
              className={`toolbar-btn ${openDropdown === 'export' || richCopyToast ? 'is-active' : ''}`}
              onClick={() => toggleMenu('export')}
              title="导出文档或复制富文本"
            >
              <Icon name="export" /><span>{richCopyToast || '导出'}</span>
              <Icon name="down" size={12} className="dropdown-caret" />
            </button>
            {openDropdown === 'export' && (
              <div className="toolbar-dropdown-menu toolbar-dropdown-right" data-testid="menu-export-popover">
                <div className="dropdown-group-label">排版皮肤</div>
                <div className="export-skin-pills" data-testid="export-skin-pills">
                  {EXPORT_SKINS.map((skin) => (
                    <button
                      key={skin.id}
                      type="button"
                      data-testid={`export-skin-${skin.id}`}
                      className={`export-skin-pill ${exportSkin === skin.id ? 'active' : ''}`}
                      title={skin.description}
                      onClick={() => onSetExportSkin(skin.id)}
                    >
                      {skin.label}
                    </button>
                  ))}
                </div>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" data-testid="copy-rich-text" onClick={runAndClose(onCopyRichText)}>
                  <span>复制为富文本</span>
                </button>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" data-testid="export-pdf" onClick={runAndClose(onExportPdf)}>
                  <span>导出 PDF</span>
                </button>
                <button type="button" className="dropdown-item" data-testid="export-png" onClick={runAndClose(onExportLongImage)}>
                  <span>导出长图</span>
                </button>
                <div className="dropdown-sep" />
                <button type="button" className="dropdown-item" data-testid="export-html" onClick={runAndClose(onExportHtml)}>
                  <span>导出 HTML</span>
                </button>
                <button type="button" className="dropdown-item" data-testid="export-word" onClick={runAndClose(onExportWord)}>
                  <span>导出 Word</span>
                </button>
              </div>
            )}
          </div>

          <button
            data-testid="toggle-preferences"
            className={`toolbar-btn icon-only compact-hidden ${showPreferences ? 'is-active' : ''}`}
            type="button"
            onClick={onOpenPreferences}
            title="偏好设置与存储清理 (Cmd+,)"
            aria-label="偏好设置"
          >
            <Icon name="settings" size={17} />
          </button>
        </div>
      </div>
    );
  }
);

Toolbar.displayName = 'Toolbar';

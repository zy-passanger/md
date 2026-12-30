import { Icon } from './Icon';
import React, { useState } from 'react';
import type {
  ContextMenuState,
  EditorFile,
  FileVersion,
  GitFileStatus,
  KnowledgeBaseDocSummary,
  KnowledgeBaseTag,
  MountedFolder,
  MountedFolderFile,
  OpenedFileRecord,
  ProjectFolder,
  TrashItem,
} from '../types/editor';
import { getParentDirectoryLabel, getTrashRemainingDays } from '../utils/session';

const shortDate = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('/');
};

interface SidebarProps {
  width: number;
  orderedProjects: ProjectFolder[];
  selectedProjectId: string;
  mountedFolders: MountedFolder[];
  kbTags: KnowledgeBaseTag[];
  gitFiles: Record<string, GitFileStatus>;
  currentFilePath: string | null;
  fileLookup: Record<string, { file: EditorFile; index: number }>;
  activeFileIndex: number;
  currentActiveFile: EditorFile | null;
  openedFileHistory: OpenedFileRecord[];
  activeVersions: FileVersion[];
  trashItems: TrashItem[];
  selectedTrashIds: string[];
  selectedTrashSet: Set<string>;
  allTrashSelected: boolean;
  trashTick: number;
  trashSelectAllRef: React.RefObject<HTMLInputElement | null>;
  onCreateProject: () => void;
  onToggleProjectExpanded: (projectId: string) => void;
  onSelectProject: (projectId: string) => void;
  onCreateFileInProject: (projectId?: string) => void;
  onMoveFileToProject: (fileId: string, projectId: string) => void;
  onOpenFolder: () => void;
  onToggleMountedFolder: (folderPath: string) => void;
  onRefreshMountedFolder: (folderPath: string) => void;
  onRemoveMountedFolder: (folderPath: string) => void;
  onOpenMountedFile: (file: MountedFolderFile) => void;
  onOpenDiskPath: (filePath: string) => void;
  onSwitchToFileById: (fileId: string) => void;
  onOpenContextMenu: (menu: ContextMenuState) => void;
  onOpenedHistoryClick: (record: OpenedFileRecord) => void;
  onOpenVersionDialog: () => void;
  onToggleSelectAllTrash: (checked: boolean) => void;
  onRestoreSelectedTrash: () => void;
  onClearSelectedTrash: () => void;
  onToggleTrashSelection: (trashId: string, checked: boolean) => void;
  onRestoreTrashItem: (trashId: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  width,
  orderedProjects,
  selectedProjectId,
  mountedFolders,
  kbTags,
  gitFiles,
  currentFilePath,
  fileLookup,
  activeFileIndex,
  currentActiveFile,
  openedFileHistory,
  activeVersions,
  trashItems,
  selectedTrashIds,
  selectedTrashSet,
  allTrashSelected,
  trashTick,
  trashSelectAllRef,
  onCreateProject,
  onToggleProjectExpanded,
  onSelectProject,
  onCreateFileInProject,
  onMoveFileToProject,
  onOpenFolder,
  onToggleMountedFolder,
  onRefreshMountedFolder,
  onRemoveMountedFolder,
  onOpenMountedFile,
  onOpenDiskPath,
  onSwitchToFileById,
  onOpenContextMenu,
  onOpenedHistoryClick,
  onOpenVersionDialog,
  onToggleSelectAllTrash,
  onRestoreSelectedTrash,
  onClearSelectedTrash,
  onToggleTrashSelection,
  onRestoreTrashItem,
}) => {
  const [filterText, setFilterText] = useState('');
  const [activeTag, setActiveTag] = useState('');
  const [tagDocs, setTagDocs] = useState<KnowledgeBaseDocSummary[]>([]);
  const normalizedFilter = filterText.trim().toLowerCase();

  const tagRequest = React.useRef(0);
  const repeatedNames = React.useMemo(() => {
    const names = new Set<string>();
    const duplicates = new Set<string>();
    for (const { file } of Object.values(fileLookup)) {
      if (names.has(file.name)) duplicates.add(file.name);
      names.add(file.name);
    }
    return duplicates;
  }, [fileLookup]);

  const handleSelectTag = async (tag: string) => {
    const request = ++tagRequest.current;
    if (activeTag === tag) {
      setActiveTag('');
      setTagDocs([]);
      return;
    }
    setActiveTag(tag);
    setTagDocs([]);
    if (window.electronAPI?.kbListDocuments) {
      const docs = await window.electronAPI.kbListDocuments({ tag, limit: 30 });
      if (request === tagRequest.current) setTagDocs(Array.isArray(docs) ? docs : []);
    }
  };

  return (
    <aside className="sidebar" data-testid="workspace-sidebar" style={{ width: `${width}px` }}>
      <div className="sidebar-filter-wrap">
        <Icon name="search" size={15} />
        <input
          type="text"
          data-testid="sidebar-filter-input"
          className="sidebar-filter-input"
          placeholder="筛选文件"
          aria-label="按文件名或路径筛选"
          onKeyDown={e => { if (e.key === 'Escape') setFilterText(''); }}
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
        />
        {filterText && (
          <button
            type="button"
            className="sidebar-filter-clear"
            onClick={() => setFilterText('')}
            title="清空筛选"
          >
            <Icon name="close" size={15} />
          </button>
        )}
      </div>

      <div className="sidebar-section">
        <div className="sidebar-section-header">
          <span className="sidebar-section-title">项目</span>
          <button
            className="sidebar-icon-btn"
            type="button"
            onClick={onCreateProject}
            title="新建项目"
          >
            <Icon name="add" size={15} />
          </button>
        </div>
        <div className="project-tree">
          {orderedProjects.map((project) => (
            <div key={project.id} className="project-block">
              <div
                className={`project-row ${selectedProjectId === project.id ? 'active' : ''}`}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const fileId = event.dataTransfer.getData('text/md-editor-file-id');
                  if (fileId) {
                    onMoveFileToProject(fileId, project.id);
                  }
                }}
              >
                <button
                  className="project-toggle"
                  type="button"
                  onClick={() => onToggleProjectExpanded(project.id)}
                  aria-expanded={project.expanded || !!normalizedFilter}
                  aria-label="展开或折叠项目"
                >
                  <Icon name={project.expanded || normalizedFilter ? 'down' : 'right'} size={13} />
                </button>
                <Icon name="folder" className="sidebar-folder-icon" />
                <button
                  className="project-name-btn"
                  type="button"
                  onClick={() => onSelectProject(project.id)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    onOpenContextMenu({ type: 'project', projectId: project.id, x: event.clientX, y: event.clientY });
                  }}
                >
                  {project.name}
                </button>
                <button
                  className="project-add-file"
                  type="button"
                  title="在此项目中新建文件"
                  onClick={() => onCreateFileInProject(project.id)}
                >
                  <Icon name="add" size={15} />
                </button>
              </div>
              {(project.expanded || normalizedFilter.length > 0) && (
                <div className="project-files">
                  {(() => {
                    const matchedFiles = project.fileIds
                      .map((fileId) => fileLookup[fileId])
                      .filter(Boolean)
                      .filter(
                        ({ file }) =>
                          !normalizedFilter ||
                          file.name.toLowerCase().includes(normalizedFilter) ||
                          file.path.toLowerCase().includes(normalizedFilter)
                      );
                    return matchedFiles.length > 0 ? (
                      matchedFiles.map(({ file, index }) => (
                        <button
                          key={file.id}
                          aria-current={index === activeFileIndex ? 'page' : undefined}
                          title={file.path || '本地草稿'}
                          type="button"
                          className={`sidebar-file ${index === activeFileIndex ? 'active' : ''}`}
                          onClick={() => onSwitchToFileById(file.id)}
                          draggable
                          onContextMenu={(event) => {
                            event.preventDefault();
                            onOpenContextMenu({ type: 'file', fileId: file.id, x: event.clientX, y: event.clientY });
                          }}
                          onDragStart={(event) => {
                            event.dataTransfer.setData('text/md-editor-file-id', file.id);
                            event.dataTransfer.effectAllowed = 'move';
                          }}
                        >
                          <div className="sidebar-file-row">
                            <Icon name="doc" size={15} className="sidebar-doc-icon" />
                            <span className="sidebar-file-name">{file.name}</span>
                            {file.path && gitFiles[file.path] && (
                              <span
                                className={`git-badge git-${gitFiles[file.path].status.toLowerCase()}`}
                                title={`Git 状态：${gitFiles[file.path].status} (${gitFiles[file.path].branch})`}
                              >
                                {gitFiles[file.path].status}
                              </span>
                            )}
                          </div>
                          {(!file.path || repeatedNames.has(file.name)) && (
                            <span className="sidebar-file-path">{file.path ? getParentDirectoryLabel(file.path) : '本地草稿'}</span>
                          )}
                        </button>
                      ))
                    ) : (
                      <div className="sidebar-empty">{normalizedFilter ? '无匹配文档' : '暂无文件'}</div>
                    );
                  })()}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-section-header">
          <span className="sidebar-section-title">本地文件夹</span>
          <button
            className="sidebar-icon-btn"
            data-testid="open-folder-btn"
            type="button"
            onClick={onOpenFolder}
            title="挂载本地 Markdown 文件夹 (Cmd+Shift+O)"
          >
            <Icon name="add" size={15} />
          </button>
        </div>
        {mountedFolders.length > 0 ? (
          <div className="project-tree" data-testid="mounted-folders-tree">
            {mountedFolders.map((folder) => (
              <div key={folder.path} className="project-block">
                <div className="project-row mounted-folder-row" title={folder.path}>
                  <button
                    className="project-toggle"
                    type="button"
                    onClick={() => onToggleMountedFolder(folder.path)}
                    aria-expanded={folder.expanded || !!normalizedFilter}
                    aria-label="展开或折叠本地文件夹"
                  >
                    <Icon name={folder.expanded || normalizedFilter ? 'down' : 'right'} size={13} />
                  </button>
                  <Icon name="folder" className="sidebar-folder-icon" />
                  <button type="button" className="project-name-btn" onClick={() => onToggleMountedFolder(folder.path)}>
                    {folder.name}
                  </button>
                  <span className="sidebar-badge">{folder.files.length}</span>
                  <button
                    className="project-add-file"
                    type="button"
                    title="刷新目录"
                    onClick={() => onRefreshMountedFolder(folder.path)}
                  >
                    <Icon name="refresh" size={15} />
                  </button>
                  <button
                    className="project-add-file"
                    type="button"
                    title="移除挂载"
                    onClick={() => onRemoveMountedFolder(folder.path)}
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
                {(folder.expanded || normalizedFilter.length > 0) && (
                  <div className="project-files">
                    {(() => {
                      const matched = folder.files.filter(
                        (file) =>
                          !normalizedFilter ||
                          file.name.toLowerCase().includes(normalizedFilter) ||
                          file.relativePath.toLowerCase().includes(normalizedFilter)
                      );
                      return matched.length > 0 ? (
                        matched.map((file) => (
                          <button
                            key={file.path}
                            type="button"
                            className={`sidebar-file ${currentFilePath === file.path ? 'active' : ''}`}
                            onClick={() => onOpenMountedFile(file)}
                            title={file.path}
                          >
                            <div className="sidebar-file-row">
                              <Icon name="doc" size={15} className="sidebar-doc-icon" />
                              <span className="sidebar-file-name">{file.name}</span>
                              {gitFiles[file.path] && (
                                <span
                                  className={`git-badge git-${gitFiles[file.path].status.toLowerCase()}`}
                                  title={`Git 状态：${gitFiles[file.path].status} (${gitFiles[file.path].branch})`}
                                >
                                  {gitFiles[file.path].status}
                                </span>
                              )}
                            </div>
                            {file.relativePath !== file.name && (
                              <span className="sidebar-file-path">{file.relativePath.replaceAll('\\', '/').split('/').slice(0, -1).join(' / ')}</span>
                            )}
                          </button>
                        ))
                      ) : (
                        <div className="sidebar-empty">
                          {normalizedFilter ? '无匹配文件' : '目录下无 Markdown 文件'}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <button type="button" className="sidebar-history-item sidebar-history-item-btn" onClick={onOpenFolder}>
            <div className="sidebar-history-name">挂载本地文件夹...</div>
          </button>
        )}
      </div>

      {kbTags.length > 0 && (
        <div className="sidebar-section" data-testid="sidebar-tags-section">
          <div className="sidebar-section-header">
            <span className="sidebar-section-title">知识库标签</span>
            <span className="sidebar-badge">{kbTags.length}</span>
          </div>
          <div className="sidebar-tags-wrap">
            {kbTags.slice(0, 18).map((item) => (
              <button
                key={item.tag}
                type="button"
                data-testid={`sidebar-tag-${item.tag}`}
                className={`kb-tag-chip ${activeTag === item.tag ? 'active' : ''}`}
                onClick={() => void handleSelectTag(item.tag)}
              >
                #{item.tag} <span>{item.count}</span>
              </button>
            ))}
          </div>
          {activeTag && (
            <div className="sidebar-tag-docs">
              {tagDocs.length > 0 ? (
                tagDocs.map((doc) => (
                  <button
                    key={doc.path}
                    type="button"
                    className="sidebar-file"
                    onClick={() => onOpenDiskPath(doc.path)}
                    title={doc.path}
                  >
                    <div className="sidebar-file-row">
                      <span className="sidebar-file-name">{doc.title || doc.name}</span>
                    </div>
                  </button>
                ))
              ) : (
                <div className="sidebar-empty">暂无匹配文档</div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="sidebar-section">
        <div className="sidebar-section-header">
          <span className="sidebar-section-title">历史版本</span>
          {currentActiveFile && activeVersions.length > 0 && (
            <span className="sidebar-badge">{activeVersions.length}</span>
          )}
        </div>
        <button
          type="button"
          className="sidebar-history-item sidebar-history-item-btn"
          onClick={onOpenVersionDialog}
        >
          <div className="sidebar-history-name">打开历史版本</div>
          <div className="sidebar-history-meta">
            {currentActiveFile
              ? activeVersions.length > 0
                ? `当前文件 ${activeVersions.length} 个快照`
                : '当前文件还没有历史版本'
              : '请先选择文件'}
          </div>
        </button>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-section-header">
          <span className="sidebar-section-title">已打开记录</span>
          {openedFileHistory.length > 0 && <span className="sidebar-badge">{openedFileHistory.length}</span>}
        </div>
        <div className="sidebar-history-list">
          {openedFileHistory.length > 0 ? (
            openedFileHistory.slice(0, 12).map((record) => (
              <button
                key={record.fileId}
                type="button"
                className="sidebar-history-item sidebar-history-item-btn"
                onClick={() => onOpenedHistoryClick(record)}
              >
                <div className="sidebar-history-name">{record.name}</div>
                <div className="sidebar-history-meta">
                  {record.path ? getParentDirectoryLabel(record.path) : '未保存'} ·{' '}
                  {shortDate(record.lastOpenedAt)}
                </div>
              </button>
            ))
          ) : (
            <div className="sidebar-empty">还没有打开记录</div>
          )}
        </div>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-section-header">
          <span className="sidebar-section-title">回收站（30 天）</span>
          <span className="sidebar-badge">{trashItems.length}</span>
        </div>
        {trashItems.length > 0 ? (
          <>
            <div className="trash-toolbar">
              <label className="trash-select-all">
                <input
                  ref={trashSelectAllRef}
                  type="checkbox"
                  checked={allTrashSelected}
                  onChange={(event) => onToggleSelectAllTrash(event.target.checked)}
                />
                全选
              </label>
              <div className="trash-actions">
                <button
                  type="button"
                  className="toolbar-btn sidebar-mini-btn"
                  onClick={onRestoreSelectedTrash}
                  disabled={selectedTrashIds.length === 0}
                >
                  批量恢复
                </button>
                <button
                  type="button"
                  className="toolbar-btn sidebar-mini-btn danger-btn"
                  onClick={onClearSelectedTrash}
                  disabled={selectedTrashIds.length === 0}
                >
                  清空选中
                </button>
              </div>
            </div>
            <div className="sidebar-history-list">
              {trashItems.map((item) => (
                <div key={item.id} className="trash-item">
                  <label className="trash-item-select">
                    <input
                      type="checkbox"
                      checked={selectedTrashSet.has(item.id)}
                      onChange={(event) => onToggleTrashSelection(item.id, event.target.checked)}
                    />
                  </label>
                  <button type="button" className="trash-item-main" onClick={() => onRestoreTrashItem(item.id)}>
                    <div className="sidebar-history-name">{item.file.name}</div>
                    <div className="sidebar-history-meta">
                      {item.originalProjectName} · 剩余 {getTrashRemainingDays(item.deletedAt, trashTick)} 天
                    </div>
                  </button>
                  <button
                    type="button"
                    className="toolbar-btn sidebar-mini-btn"
                    onClick={() => onRestoreTrashItem(item.id)}
                    title="恢复到原位置"
                  >
                    恢复
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="sidebar-empty">回收站为空</div>
        )}
      </div>
    </aside>
  );
});

Sidebar.displayName = 'Sidebar';

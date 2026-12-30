import type { EditorFile, SlashCommand, SlashMenuState, StoredSession } from '../types/editor';

export const SESSION_STORAGE_KEY = 'md-editor-session-v1';
export const TRASH_RETENTION_DAYS = 30;
export const VERSION_SNAPSHOT_INTERVAL_MS = 60 * 1000;
const DAY_IN_MS = 24 * 60 * 60 * 1000;

// Keep the first screen lightweight. Math and diagrams are demonstrated
// in the built-in sample, so a new profile need not load either renderer.
const mod = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
export const defaultContent = `# 开始使用 MD Editor

左侧写 Markdown，右侧直接编辑。两边实时同步。

## 试着编辑

- [ ] 在右侧勾选这个任务
- [ ] 空行输入 \`/\`，插入表格或代码块
- [ ] 输入 \`[[\`，选择要链接的笔记

## 常用操作

| 新建 | 切换 | 查找 | 保存 |
| --- | --- | --- | --- |
| ${mod}N | ${mod}P | ${mod}F | ${mod}S |

更多用法见 **新建 → Markdown 示例**。
`;

export const defaultFlowchartSource = `flowchart TD
    Start([Start]) --> Draft[Write content]
    Draft --> Review{Need review?}
    Review -->|Yes| Update[Revise document]
    Review -->|No| Publish([Publish])
    Update --> Publish
`;

export const slashCommands: SlashCommand[] = [
  {
    id: 'code',
    label: '代码块',
    keywords: ['code', '代码', '代码块', 'snippet'],
    description: '插入通用代码块',
    template: '```text\n// code\n```\n',
  },
  {
    id: 'json',
    label: 'JSON 代码块',
    keywords: ['json', '接口', '数据'],
    description: '插入带 json 语言标记的代码块',
    template: '```json\n{\n  "name": "demo"\n}\n```\n',
  },
  {
    id: 'javascript',
    label: 'JavaScript 代码块',
    keywords: ['js', 'javascript'],
    description: '插入 JavaScript 代码块',
    template: '```javascript\nconsole.log("hello");\n```\n',
  },
  {
    id: 'typescript',
    label: 'TypeScript 代码块',
    keywords: ['ts', 'typescript'],
    description: '插入 TypeScript 代码块',
    template: '```typescript\nconst message: string = "hello";\n```\n',
  },
  {
    id: 'table',
    label: '表格',
    keywords: ['table', '表格', 'columns'],
    description: '插入 3 列 Markdown 表格',
    template: '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n',
  },
  {
    id: 'flowchart',
    label: '流程图',
    keywords: ['flowchart', '流程图', 'mermaid', 'diagram'],
    description: '插入 Mermaid 流程图模板',
    template: `\`\`\`mermaid\n${defaultFlowchartSource}\`\`\`\n`,
  },
  {
    id: 'callout-note',
    label: '说明提示框 (NOTE)',
    keywords: ['note', 'callout', '提示框', '说明'],
    description: '插入蓝色说明卡片 (> [!NOTE])',
    template: '> [!NOTE] 说明\n> 在这里输入补充说明内容。\n\n',
  },
  {
    id: 'callout-tip',
    label: '技巧提示框 (TIP)',
    keywords: ['tip', 'callout', '技巧', '建议'],
    description: '插入绿色技巧提示卡片 (> [!TIP])',
    template: '> [!TIP] 最佳实践\n> 在这里输入实用技巧或建议。\n\n',
  },
  {
    id: 'callout-warning',
    label: '警告提示框 (WARNING)',
    keywords: ['warning', 'caution', '警告', '注意', 'callout'],
    description: '插入橙色注意/警告卡片 (> [!WARNING])',
    template: '> [!WARNING] 注意事项\n> 请确认关键配置无误后再执行。\n\n',
  },
  {
    id: 'sql',
    label: 'SQL 代码块',
    keywords: ['sql', '数据库', 'query'],
    description: '插入带 SQL 语法高亮的代码块',
    template: '```sql\nSELECT *\nFROM table_name\nLIMIT 20;\n```\n',
  },
  {
    id: 'todo',
    label: '待办列表',
    keywords: ['todo', 'task', '待办', '任务', 'checkbox'],
    description: '插入可勾选任务清单',
    template: '- [ ] 待办事项\n',
  },
  {
    id: 'quote',
    label: '引用块',
    keywords: ['quote', 'blockquote', '引用'],
    description: '插入 Markdown 引用段落',
    template: '> 引用内容\n',
  },
  {
    id: 'hr',
    label: '分割线',
    keywords: ['hr', 'divider', 'line', '分割线'],
    description: '插入水平分割线',
    template: '\n---\n\n',
  },
  {
    id: 'math',
    label: '数学公式',
    keywords: ['math', 'katex', 'latex', '公式'],
    description: '插入 KaTeX 块级公式',
    template: '$$\nE = mc^2\n$$\n',
  },
];

export const flowchartTemplates = [
  {
    id: 'approval',
    label: '审批流',
    source: `flowchart TD
    Submit([提交申请]) --> Manager{经理审批}
    Manager -->|通过| Finance[财务复核]
    Manager -->|驳回| Rework[修改后重新提交]
    Finance --> Archive([归档])
    Rework --> Submit
`,
  },
  {
    id: 'service',
    label: '服务调用',
    source: `flowchart LR
    Client[Web Client] --> Gateway[API Gateway]
    Gateway --> Auth[Auth Service]
    Gateway --> Order[Order Service]
    Order --> DB[(Database)]
    Order --> MQ[[Message Queue]]
`,
  },
  {
    id: 'publish',
    label: '内容发布',
    source: `flowchart TD
    Draft[草稿] --> Review{审核通过?}
    Review -->|是| Publish[发布]
    Review -->|否| Update[继续编辑]
    Publish --> Notify[通知订阅者]
    Update --> Draft
`,
  },
];

export const getFileName = (filePath: string | null) => {
  if (!filePath) return '未命名';
  return filePath.split(/[\\/]/).pop() || '未命名';
};

export const newDraftName = (files: EditorFile[]) => {
  const names = new Set(files.map(file => file.name));
  if (!names.has('未命名')) return '未命名';
  let n = 2;
  while (names.has('未命名 ' + n)) n++;
  return '未命名 ' + n;
};

export const pathExtension = (filePath: string) => {
  const normalized = filePath.replaceAll('\\', '/');
  const baseName = normalized.slice(normalized.lastIndexOf('/') + 1);
  const dotIndex = baseName.lastIndexOf('.');
  return dotIndex > 0 ? baseName.slice(dotIndex) : '';
};

export const getParentDirectoryLabel = (filePath: string) => {
  const normalized = filePath.replaceAll('\\', '/');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length <= 1) return '未知目录';
  return segments[segments.length - 2];
};

export const ensureMarkdownName = (name: string) => {
  const trimmed = name.trim();
  if (!trimmed) return 'untitled.md';
  return /\.[^./\\]+$/.test(trimmed) ? trimmed : `${trimmed}.md`;
};

export const getSlashMenuState = (value: string, cursorPosition: number): SlashMenuState | null => {
  const lineStart = value.lastIndexOf('\n', cursorPosition - 1) + 1;
  const lineContent = value.slice(lineStart, cursorPosition);
  const slashIndex = lineContent.lastIndexOf('/');

  if (slashIndex < 0) return null;

  const beforeSlash = lineContent.slice(0, slashIndex);
  if (beforeSlash.trim().length > 0) return null;

  const query = lineContent.slice(slashIndex + 1);
  if (/\s/.test(query)) return null;

  return {
    start: lineStart + slashIndex,
    end: cursorPosition,
    query,
  };
};

export const downloadTextFile = (filename: string, content: string, mimeType: string) => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

export const createClientId = (prefix: string) =>
  `${prefix}-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;

export const createEditorFile = (content: string, filePath: string | null, name?: string): EditorFile => ({
  id: createClientId('file'),
  path: filePath ?? '',
  content,
  name: name ?? getFileName(filePath),
});

export const normalizeStoredFiles = (session: StoredSession | null): EditorFile[] => {
  const rawFiles = Array.isArray(session?.openFiles) ? session.openFiles.filter(Boolean) : [];

  if (rawFiles.length === 0) {
    return [createEditorFile(session?.content ?? defaultContent, session?.currentFilePath ?? null, !session ? '使用指南.md' : undefined)];
  }

  return rawFiles.map((file) => ({
    ...file,
    path: file.path || '',
    content: typeof file.content === 'string' ? file.content : '',
    id: file.id || createClientId('file'),
    name: file.name || getFileName(file.path || null),
  }));
};

function localSessionKey() {
  const query = new URLSearchParams(window.location.search);
  const id = query.get('workspace') || query.get('windowKey');
  return id ? SESSION_STORAGE_KEY + '-' + id : SESSION_STORAGE_KEY;
}

export const loadLocalFallbackSession = (): StoredSession | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(localSessionKey());
    if (!raw) return null;
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
};

// Persist primarily to Electron main-process file store (no 5MB quota limit),
// keeping openedFileHistory lightweight, keeping versionHistory isolated in userData/versions/<fileId>.json,
// and omitting duplicate full-text content for clean on-disk files when Electron file hydration is available.
export const persistStoredSession = (
  session: StoredSession,
  disk: Record<string, string>,
  flush = false
): Promise<boolean> => {
  if (typeof window === 'undefined') return Promise.resolve(false);
  const api = window.electronAPI;
  const slimFile = (file: EditorFile) => {
    if (!file.path) return file;
    const baseline = disk[file.path];
    if (baseline === file.content) {
      return { id: file.id, name: file.name, path: file.path } as EditorFile;
    }
    return { ...file, diskBaseline: baseline ?? null };
  };
  const compact = {
    ...session,
    savedAt: Date.now(),
    versionHistory: undefined,
    openedFileHistory: (session.openedFileHistory ?? []).slice(0, 100).map((item) =>
      item.path ? { ...item, lastContent: undefined } : item
    ),
  };
  const fallback = () => {
    try {
      const openFiles = session.openFiles.map(f => f.path && disk[f.path] !== f.content
        ? { ...f, diskBaseline: disk[f.path] ?? null } : f);
      window.localStorage.setItem(localSessionKey(), JSON.stringify({ ...compact, openFiles }));
      return true;
    } catch {
      return false;
    }
  };
  if (!api?.saveAppState) return Promise.resolve(fallback());
  if (!api.flushAppState) fallback();
  const completed = (result: { success: boolean }) => {
    if (!result.success) return fallback();
    // Only a failed desktop write needs a local copy. Do not let a slower
    // success remove recovery data from a newer failed request.
    if (api.flushAppState) {
      try {
        const copy = loadLocalFallbackSession();
        if (copy && (copy.savedAt ?? 0) <= compact.savedAt) window.localStorage.removeItem(localSessionKey());
      } catch { /* primary store is durable */ }
    }
    return true;
  };
  // The active document is already included in openFiles. Do not serialize it twice.
  const hotSession: StoredSession = {
    ...compact,
    content: session.openFiles.length ? undefined : '',
    openFiles: session.openFiles.map(slimFile),
    closedTabs: session.closedTabs?.map(slimFile),
  };
  if (flush && api.flushAppState) {
    try {
      return Promise.resolve(completed(api.flushAppState(hotSession)));
    } catch {
      return Promise.resolve(fallback());
    }
  }
  return api.saveAppState(hotSession).then(completed, fallback);
};

export const getTrashCutoffTime = () => Date.now() - TRASH_RETENTION_DAYS * DAY_IN_MS;

export const getTrashRemainingDays = (deletedAt: string, currentTime = Date.now()) => {
  const expiresAt = new Date(deletedAt).getTime() + TRASH_RETENTION_DAYS * DAY_IN_MS;
  return Math.max(0, Math.ceil((expiresAt - currentTime) / DAY_IN_MS));
};

export const insertFileIdAt = (fileIds: string[], fileId: string, index: number) => {
  const next = fileIds.filter((id) => id !== fileId);
  const safeIndex = Math.max(0, Math.min(index, next.length));
  next.splice(safeIndex, 0, fileId);
  return next;
};

// Compare complete path segments so moving "项目" cannot affect "项目 2".
export const mapWorkspacePath = (oldPath: string, newPath: string) => {
  const base = oldPath.replaceAll('\\', '/');
  return (value: string) => {
    const path = value.replaceAll('\\', '/');
    if (path === base) return newPath;
    if (!path.startsWith(base + '/')) return value;
    const suffix = path.slice(base.length);
    return newPath + (newPath.includes('\\') ? suffix.replaceAll('/', '\\') : suffix);
  };
};

export const remapPathKeys = <T,>(items: Record<string, T>, remap: (path: string) => string): Record<string, T> => {
  const next = { ...items };
  for (const path of Object.keys(items)) {
    const moved = remap(path);
    if (path === moved) continue;
    delete next[path];
    next[moved] = items[path];
  }
  return next;
};

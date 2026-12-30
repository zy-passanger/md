import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convertHtmlToMarkdown, isLikelyUrl } from '../src/utils/htmlToMarkdown';
import { formatCodeByLanguage } from '../src/utils/codeFormatter';
import { sanitizeExportBodyHtml } from '../src/utils/exportSkins';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    parse: vi.fn(async (source: string) => {
      if (source.includes('INVALID_MERMAID')) {
        const error = new Error('Parse error on line 2:');
        (error as Error & { hash?: { loc?: { first_line?: number } } }).hash = {
          loc: { first_line: 2 },
        };
        throw error;
      }
      return true;
    }),
    render: vi.fn(async (_id: string, source: string) => ({
      svg: `<svg data-testid="mock-mermaid-svg" data-source="${source.replaceAll('"', '&quot;')}"></svg>`,
    })),
  },
}));

vi.mock('katex', () => ({
  default: {
    renderToString: vi.fn((tex: string) => `<span data-testid="mock-katex">${tex}</span>`),
  },
}));

import App from '../src/App';

const getEditorView = (): EditorView => {
  const scroller = screen.getByTestId('markdown-editor');
  const view = EditorView.findFromDOM(scroller);
  if (!view) throw new Error('CodeMirror EditorView not found');
  return view;
};

const getEditorValue = (): string => getEditorView().state.doc.toString();

const setEditorValue = (value: string, anchor = value.length, head = anchor) => {
  act(() => {
    const view = getEditorView();
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      selection: { anchor, head },
    });
  });
};

const openToolbarDropdownAndClick = async (menuTestId: string, itemTestId: string) => {
  await userEvent.click(screen.getByTestId(menuTestId));
  await userEvent.click(screen.getByTestId(itemTestId));
};

describe('App smoke tests', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    render(<App />);
  });

  it('supports slash commands, find/replace, grouped appearance dropdown, and view switching', async () => {
    setEditorValue('/json');

    expect(screen.getByTestId('slash-menu')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('slash-command-json'));
    await waitFor(() => expect(getEditorValue()).toContain('```json'));

    await userEvent.click(screen.getByTestId('toggle-find-replace'));
    await userEvent.type(screen.getByTestId('find-input'), 'demo');
    await userEvent.type(screen.getByTestId('replace-input'), 'smoke');
    await userEvent.click(screen.getByTestId('replace-all'));
    await waitFor(() => expect(getEditorValue()).toContain('"name": "smoke"'));

    // Theme & font size inside clean Appearance popover
    await userEvent.click(screen.getByTestId('menu-appearance-btn'));
    fireEvent.change(screen.getByTestId('theme-select'), { target: { value: 'dark' } });
    expect(document.querySelector('.app.dark')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('font-size-increase'));
    expect(screen.getByTestId('font-size-value')).toHaveTextContent('15px');

    await userEvent.click(screen.getByTestId('view-preview'));
    expect(screen.getByTestId('markdown-preview')).toBeVisible();
    await userEvent.click(screen.getByTestId('view-split'));
    expect(screen.getByTestId('markdown-editor')).toBeVisible();
  });

  it('supports table studio insert, preview round-trip editing, and auto-align table', async () => {
    setEditorValue('');

    await openToolbarDropdownAndClick('menu-tools-btn', 'toggle-table-studio');
    expect(screen.getByTestId('table-studio')).toBeVisible();

    await userEvent.clear(screen.getByTestId('table-cell-0-0'));
    await userEvent.type(screen.getByTestId('table-cell-0-0'), '姓名');
    await userEvent.clear(screen.getByTestId('table-cell-0-1'));
    await userEvent.type(screen.getByTestId('table-cell-0-1'), '角色');
    await userEvent.clear(screen.getByTestId('table-cell-1-0'));
    await userEvent.type(screen.getByTestId('table-cell-1-0'), 'Alice');
    await userEvent.clear(screen.getByTestId('table-cell-1-1'));
    await userEvent.type(screen.getByTestId('table-cell-1-1'), 'Editor');
    await userEvent.click(screen.getByTestId('table-apply'));

    await waitFor(() => expect(getEditorValue()).toContain('| 姓名 | 角色 | 表头 3 |'));
    const preview = screen.getByTestId('markdown-preview');
    const previewTable = within(preview).getByRole('table');
    expect(previewTable).toBeVisible();

    fireEvent.doubleClick(previewTable);
    expect(screen.getByTestId('table-studio')).toBeVisible();
    const cell = screen.getByTestId('table-cell-1-0');
    await userEvent.clear(cell);
    await userEvent.type(cell, 'Bob');
    await userEvent.click(screen.getByTestId('table-apply'));

    await waitFor(() => expect(getEditorValue()).toContain('| Bob | Editor | 内容 1-3 |'));

    // Auto-align Markdown table via Tools dropdown
    setEditorValue('| A | LongColumn |\n| --- | --- |\n| 1 | 2 |\n', 4);
    await openToolbarDropdownAndClick('menu-tools-btn', 'align-table-action');
    await waitFor(() => expect(getEditorValue()).toContain('| A   | LongColumn |'));
  });

  it('supports flowchart studio insertion, preview double-click editing, and mermaid lightbox zoom', async () => {
    setEditorValue('');

    await openToolbarDropdownAndClick('menu-tools-btn', 'toggle-flowchart-studio');
    expect(screen.getByTestId('flowchart-studio')).toBeVisible();

    await userEvent.click(screen.getByTestId('flowchart-template-service'));
    await waitFor(() =>
      expect((screen.getByTestId('flowchart-editor') as HTMLTextAreaElement).value).toContain('API Gateway')
    );
    await userEvent.click(screen.getByTestId('flowchart-snippet-database'));
    await userEvent.click(screen.getByTestId('flowchart-insert'));

    await waitFor(() => expect(getEditorValue()).toContain('```mermaid'));
    await waitFor(() => expect(document.querySelector('.mermaid-block')).toBeInTheDocument());

    // Zoom Mermaid flowchart in full-screen lightbox
    const zoomBtn = await waitFor(() => screen.getByTestId('mermaid-zoom-btn'));
    fireEvent.click(zoomBtn);
    await waitFor(() => expect(screen.getByTestId('image-lightbox')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('close-image-lightbox'));

    fireEvent.doubleClick(document.querySelector('.mermaid-block') as Element);
    expect(screen.getByTestId('flowchart-studio')).toBeVisible();
    await waitFor(() =>
      expect((screen.getByTestId('flowchart-editor') as HTMLTextAreaElement).value).toContain('Order Service')
    );
    await waitFor(() => expect(screen.getByTestId('flowchart-preview').querySelector('svg')).toBeInTheDocument());
  });

  it('edits only the clicked diagram and refuses to redirect an edit to an identical neighbour', async () => {
    const diagram = '~~~~mermaid\nflowchart LR\nA --> B\n~~~~';
    const source = [diagram, '两张相同的图', diagram, '尾声'].join('\n\n');
    setEditorValue(source);
    const clickSecond = () => fireEvent.doubleClick(document.querySelectorAll('.mermaid-block')[1]);
    const change = () => fireEvent.change(screen.getByTestId('flowchart-editor'), { target: { value: 'flowchart LR\nA --> C' } });
    clickSecond();
    change();
    fireEvent.click(screen.getByTestId('flowchart-insert'));
    expect(getEditorValue()).toBe([diagram, '两张相同的图', diagram.replace('B', 'C'), '尾声'].join('\n\n'));
    setEditorValue(source);
    clickSecond();
    change();
    const changed = [diagram, '两张相同的图', diagram.replace('B', '外部修改'), '尾声'].join('\n\n');
    setEditorValue(changed);
    fireEvent.click(screen.getByTestId('flowchart-insert'));
    expect(getEditorValue()).toBe(changed);
    expect(screen.getByText(/原始内容已更改/)).toBeVisible();
    await openToolbarDropdownAndClick('menu-new-btn', 'new-file-action');
    expect(screen.queryByTestId('flowchart-studio')).toBeNull();
  });

  it('tracks a moved table, skips code samples and preserves alignment, multiline cells and surrounding text', async () => {
    await act(async () => {});
    const intro = '~~~md\n| 示例 | 乙 |\n| --- | --- |\n| 旧 | 2 |\n~~~\n\n';
    const source = intro + '甲 | 乙\n:--- | ---:\n旧 | 2\n\n尾声\n';
    setEditorValue(source);
    fireEvent.doubleClick(within(screen.getByTestId('markdown-preview')).getByRole('table'));
    fireEvent.change(screen.getByTestId('table-cell-1-0'), { target: { value: '新\n二' } });
    setEditorValue('# 插入标题\n\n' + source);
    fireEvent.click(screen.getByTestId('table-apply'));
    expect(getEditorValue()).toBe('# 插入标题\n\n' + intro + '| 甲 | 乙 |\n| :--- | ---: |\n| 新<br />二 | 2 |\n\n尾声\n');
  });

  it('pages large tables without losing edits on other pages or allowing stale writes', async () => {
    await act(async () => {});
    const source = '序号 | 乙\n--- | ---\n' + Array.from({length: 66}, (_, i) => (i + 1) + ' | 旧').join('\n');
    setEditorValue(source);
    fireEvent.doubleClick(within(screen.getByTestId('markdown-preview')).getByRole('table'));
    const cell = (i: number) => screen.getByTestId('table-cell-' + i + '-1');
    fireEvent.change(cell(1), { target: { value: '第一行' } });
    expect(screen.queryByTestId('table-cell-65-1')).toBeNull();
    fireEvent.click(screen.getByLabelText('表格下一页'));
    fireEvent.change(cell(66), { target: { value: '最后一行' } });
    fireEvent.click(screen.getByLabelText('表格上一页'));
    expect(cell(1)).toHaveValue('第一行');
    const external = source.replace('1 | 旧', '1 | 外部修改');
    setEditorValue(external);
    fireEvent.click(screen.getByTestId('table-apply'));
    expect(getEditorValue()).toBe(external);
    expect(screen.getByText(/原始内容已更改/)).toBeVisible();
    setEditorValue(source);
    fireEvent.click(screen.getByTestId('table-apply'));
    expect(getEditorValue()).toContain('| 1 | 第一行 |');
    expect(getEditorValue()).toContain('| 66 | 最后一行 |');
  });

  it('links a selection, validates addresses, edits a formatted link and unlinks without removing the text', async () => {
    await act(async () => {});
    const linkKey = () => fireEvent.keyDown(window, { key: 'k', code: 'KeyK', altKey: true, metaKey: true });
    setEditorValue('选这段文字', 1, 5);
    linkKey();
    const url = screen.getByTestId('link-url');
    const apply = screen.getByTestId('apply-link');
    expect(screen.getByTestId('link-label')).toHaveValue('这段文字');
    expect(apply).toBeDisabled();
    fireEvent.change(url, { target: { value: 'javascript:void(0)' } });
    expect(apply).toBeDisabled();
    fireEvent.change(url, { target: { value: './a b(1).md#第二章' } });
    fireEvent.click(apply);
    expect(getEditorValue()).toBe('选[这段文字](./a%20b%281%29.md#第二章)');
    setEditorValue('测试[**文字**](https://example.org/old "提示")。', 6);
    linkKey();
    expect(screen.getByTestId('link-label')).toHaveValue('**文字**');
    fireEvent.change(screen.getByTestId('link-url'), { target: { value: 'https://example.org/new' } });
    fireEvent.click(screen.getByTestId('apply-link'));
    expect(getEditorValue()).toBe('测试[**文字**](https://example.org/new "提示")。');
    const clickLink = () => fireEvent.click(screen.getByTestId('markdown-preview').querySelector('a')!);
    clickLink();
    expect(screen.getByTestId('link-label')).toHaveValue('文字');
    fireEvent.change(screen.getByTestId('link-url'), { target: { value: 'https://example.org/edited' } });
    fireEvent.click(screen.getByTestId('apply-link'));
    expect(getEditorValue()).toBe('测试[**文字**](https://example.org/edited "提示")。');
    clickLink();
    fireEvent.click(screen.getByTestId('remove-link'));
    expect(getEditorValue()).toBe('测试**文字**。');
    linkKey();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('link-url')).toBeNull());
    expect(getEditorValue()).toBe('测试**文字**。');
  });

  it('keeps table and task controls attached to the correct lines after typing into the preview', async () => {
    await act(async () => {});
    setEditorValue('原文\n\n- [ ] 买菜\n\n| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 2 |');
    const preview = screen.getByTestId('markdown-preview');
    const newLine = document.createElement('p');
    newLine.textContent = '另起一行';
    preview.querySelector('p')!.after(newLine);
    fireEvent.input(preview);
    fireEvent.blur(preview);
    await waitFor(() => expect(getEditorValue()).toContain('另起一行'));
    fireEvent.doubleClick(preview.querySelector('table')!);
    expect(screen.getByTestId('table-cell-1-0')).toHaveValue('苹果');
    fireEvent.click(screen.getByTestId('table-close'));
    fireEvent.click(preview.querySelector('input')!);
    expect(getEditorValue()).toContain('- [x] 买菜');
    expect(getEditorValue()).toContain('另起一行');
  });

  it('distinguishes local drafts and reports their actual persistence status', async () => {
    await openToolbarDropdownAndClick('menu-new-btn', 'new-file-action');
    expect(document.querySelector('.file-tab.active')).toHaveTextContent('未命名');
    await openToolbarDropdownAndClick('menu-new-btn', 'new-file-action');
    expect(document.querySelector('.file-tab.active')).toHaveTextContent('未命名 2');
    setEditorValue('# 草稿');
    await screen.findByText('草稿已保存在本地');
    expect(screen.getByTestId('status-bar')).not.toHaveTextContent('未保存草稿');
    expect(screen.getByTestId('status-bar').querySelector('.file-path')).toBeNull();
  });

  it('restores untitled drafts from local session storage', async () => {
    setEditorValue('临时草稿内容');

    await waitFor(() => expect(screen.getByText('草稿已保存在本地')).toBeInTheDocument());

    cleanup();
    render(<App />);
    expect(getEditorValue()).toContain('临时草稿内容');
  });

  it('shows chinese Mermaid error details without the default bomb icon', async () => {
    setEditorValue('```mermaid\nINVALID_MERMAID\nA --> B\n```');

    await waitFor(() => expect(screen.getByText('流程图语法错误')).toBeInTheDocument());
    const preview = screen.getByTestId('markdown-preview');
    expect(within(preview).getByText('出错位置：第 2 行')).toBeInTheDocument();
    expect(within(preview).getByText('A --> B')).toBeInTheDocument();
    expect(within(preview).queryByText('Syntax error in text')).not.toBeInTheDocument();
    expect(within(preview).queryByText(/mermaid version/i)).not.toBeInTheDocument();
  });

  it('supports project dialogs, compare selection, and split pane resizer', async () => {
    await openToolbarDropdownAndClick('menu-new-btn', 'new-project-action');
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    const dialog = screen.getByRole('dialog');
    const projectInput = within(dialog).getByRole('textbox') as HTMLInputElement;
    await userEvent.clear(projectInput);
    await userEvent.type(projectInput, '测试项目');
    await userEvent.click(screen.getByRole('button', { name: '创建' }));
    expect(screen.getByText('测试项目')).toBeInTheDocument();

    const projectName = screen.getByRole('button', { name: '测试项目' });
    fireEvent.contextMenu(projectName);
    await userEvent.click(screen.getByRole('button', { name: '重命名项目' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    const renameDialog = screen.getByRole('dialog');
    const renameInput = within(renameDialog).getByRole('textbox') as HTMLInputElement;
    await userEvent.clear(renameInput);
    await userEvent.type(renameInput, '测试项目-重命名');
    await userEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(screen.getByText('测试项目-重命名')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /打开历史版本/ }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(screen.getByText('版本对比')).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }));

    const layout = document.querySelector('.editor-layout.split') as HTMLElement;
    expect(layout).toBeTruthy();
    const before = layout.style.gridTemplateColumns;
    const resizer = screen.getByRole('separator', { name: '调整编辑区和预览区宽度' });
    fireEvent.mouseDown(resizer, { clientX: 400 });
    fireEvent.mouseMove(window, { clientX: 620 });
    fireEvent.mouseUp(window);
    const after = (document.querySelector('.editor-layout.split') as HTMLElement).style.gridTemplateColumns;
    expect(after).not.toBe(before);
  });

  it('injects data-source-line anchors and syncs preview scroll when editor scrolls', async () => {
    const editorScroller = screen.getByTestId('markdown-editor') as HTMLDivElement;
    const preview = screen.getByTestId('markdown-preview');
    const previewPane = screen.getByTestId('preview-pane') as HTMLDivElement;

    setEditorValue('# Section 1\n\nParagraph 1\n\n## Section 2\n\nParagraph 2\n\n## Section 3\n\nParagraph 3\n');

    const anchors = preview.querySelectorAll('[data-source-line]');
    expect(anchors.length).toBeGreaterThan(2);

    Object.defineProperty(editorScroller, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(editorScroller, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(previewPane, 'scrollHeight', { configurable: true, value: 2400 });
    Object.defineProperty(previewPane, 'clientHeight', { configurable: true, value: 400 });

    editorScroller.scrollTop = 400;
    fireEvent.scroll(editorScroller);

    await waitFor(() => expect(previewPane.scrollTop).toBeGreaterThan(0));
  });

  it('sanitizes XSS, renders Callouts & Wiki-Links, and supports code wrap/copy + image lightbox', async () => {
    setEditorValue(
      '# Real Title\n\n> [!TIP] 小贴士\n> 使用 [[AlphaGuide]] 建立双向链接。\n\n```bash\n# Not A Heading\necho hi\n```\n\n价格从 $100 涨到 $200，公式 $E=mc^2$。\n\n![Demo Photo](https://example.com/demo.png)\n\n<img src="x" onerror="alert(1)" />'
    );

    const preview = screen.getByTestId('markdown-preview');
    const toc = screen.getByTestId('toc-container');
    expect(toc.textContent).toContain('Real Title');
    expect(toc.textContent).not.toContain('Not A Heading');
    expect(preview.innerHTML).not.toContain('onerror');
    expect(preview.textContent).toContain('$100 涨到 $200');
    expect(preview.querySelector('blockquote.callout.callout-tip')).toBeInTheDocument();
    expect(preview.querySelector('a.wiki-link[data-wiki-target="AlphaGuide"]')).toBeInTheDocument();
    await waitFor(() => expect(within(preview).getByTestId('mock-katex')).toHaveTextContent('E=mc^2'));

    // Toggle code block wrap mode & copy code
    const wrapBtn = await waitFor(() => screen.getByTestId('code-wrap-btn'));
    fireEvent.click(wrapBtn);
    expect(wrapBtn.textContent).toBe('滚动');
    expect(wrapBtn.closest('pre')).toHaveClass('code-wrapped');

    const copyBtn = screen.getByTestId('code-copy-btn');
    fireEvent.click(copyBtn);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('echo hi'));
    await waitFor(() => expect(copyBtn.textContent).toBe('已复制'));

    // Click preview image -> opens Image Lightbox
    const demoImg = within(preview).getByAltText('Demo Photo');
    fireEvent.click(demoImg);
    expect(screen.getByTestId('image-lightbox')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('close-image-lightbox'));
    expect(screen.queryByTestId('image-lightbox')).not.toBeInTheDocument();
  });

  it('supports floating selection toolbar, multi-line bold, and live selection stats', async () => {
    setEditorValue('hello world', 0, 5);
    await waitFor(() => expect(screen.getByTestId('selection-toolbar')).toBeInTheDocument());
    expect(screen.getByTestId('selection-stats')).toHaveTextContent('已选 1 字 / 1 行');

    fireEvent.mouseDown(screen.getByTestId('format-bold'));
    await waitFor(() => expect(getEditorValue()).toBe('**hello** world'));

    // Multi-line selection with trailing newline wraps each non-empty line cleanly and renders <strong>
    const multi = '第一行内容\n第二行内容\n\n第三行内容\n';
    setEditorValue(multi, 0, multi.length);
    await waitFor(() => expect(screen.getByTestId('selection-toolbar')).toBeInTheDocument());

    fireEvent.mouseDown(screen.getByTestId('format-bold'));
    await waitFor(() => expect(getEditorValue()).toBe('**第一行内容**\n**第二行内容**\n\n**第三行内容**\n'));

    const preview = screen.getByTestId('markdown-preview');
    expect(preview.querySelectorAll('strong').length).toBe(3);
    expect(preview.querySelector('br')).toBeInTheDocument();

    // Clicking bold again cleanly unwraps all lines
    fireEvent.mouseDown(screen.getByTestId('format-bold'));
    await waitFor(() => expect(getEditorValue()).toBe(multi));
  });

  it('isolates undo history per tab, supports PiP zoom/opacity/immersive/switching, and detaches tabs', async () => {
    setEditorValue('File A content');

    // Create a second tab via New dropdown and edit it
    await openToolbarDropdownAndClick('menu-new-btn', 'new-file-action');
    setEditorValue('File B content');

    // Cmd+Z in File B should revert File B to empty, never leak File A content
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() => expect(getEditorValue()).toBe(''));

    // Detach first tab to standalone window
    await userEvent.click(screen.getByTestId('detach-tab-0'));
    expect(window.electronAPI.openFileInNewWindow).toHaveBeenCalled();

    // Enter unified Mini-Window mode via streamlined Window dropdown (only Focus / Mini / Pin)
    await userEvent.click(screen.getByTestId('menu-window-btn'));
    expect(screen.queryByTestId('toggle-compact-mode')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('toggle-mini-mode'));
    await waitFor(() => expect(screen.getByTestId('pip-header')).toBeInTheDocument());
    expect(screen.getByTestId('pip-zoom-value')).toHaveTextContent('78%');
    await userEvent.click(screen.getByTestId('pip-zoom-out'));
    expect(screen.getByTestId('pip-zoom-value')).toHaveTextContent('68%');

    // Cycle window opacity & toggle immersive mode inside streamlined mini-window "..." menu
    await userEvent.click(screen.getByTestId('pip-more-btn'));
    await userEvent.click(screen.getByTestId('pip-opacity-toggle'));
    expect(window.electronAPI.setWindowOpacity).toHaveBeenCalledWith(0.88);
    await userEvent.click(screen.getByTestId('pip-immersive-toggle'));
    expect(document.querySelector('.app.pip-immersive')).toBeInTheDocument();

    // Switch between open pages inside PiP
    await userEvent.click(screen.getByTestId('pip-prev-tab'));
    await waitFor(() => expect(screen.getByTestId('markdown-preview').textContent).toContain('File A content'));

    // Exit PiP back to full window
    await userEvent.click(screen.getByTestId('pip-exit'));
    await waitFor(() => expect(screen.queryByTestId('pip-header')).not.toBeInTheDocument());
  });

  it('supports horizontal wheel scrolling, sidebar filter, mounted folders, preferences, and global search', async () => {
    setEditorValue('# Alpha Guide\n\nSecret keyword: quantum-banana-42\n');

    await openToolbarDropdownAndClick('menu-new-btn', 'new-file-action');
    setEditorValue('# Beta Notes\n\nDifferent content here.\n');

    // Verify wheel horizontal scrolling on main file tabs
    const tabs = screen.getByTestId('file-tabs') as HTMLDivElement;
    Object.defineProperty(tabs, 'scrollWidth', { configurable: true, value: 1200 });
    Object.defineProperty(tabs, 'clientWidth', { configurable: true, value: 300 });
    fireEvent.wheel(tabs, { deltaY: 120, deltaX: 0 });
    expect(tabs.scrollLeft).toBe(120);

    // Mount a local folder, filter sidebar, & open its markdown file
    vi.mocked(window.electronAPI.readFile!).mockResolvedValueOnce({
      success: true,
      content: '# Mounted Folder Note\n\nLoaded from local vault.',
      filePath: '/tmp/docs-vault/notes.md',
      mtimeMs: 1000,
    });
    await userEvent.click(screen.getByTestId('open-folder-btn'));
    await waitFor(() => expect(screen.getByTestId('mounted-folders-tree')).toBeInTheDocument());
    await userEvent.type(screen.getByTestId('sidebar-filter-input'), 'notes');
    await userEvent.click(within(screen.getByTestId('mounted-folders-tree')).getByText('notes.md'));
    await waitFor(() => expect(getEditorValue()).toContain('Mounted Folder Note'));

    // Simulate external file edit on window focus -> conflict banner appears
    vi.mocked(window.electronAPI.readFile!).mockResolvedValueOnce({
      success: true,
      content: '# Externally Updated Version',
      filePath: '/tmp/docs-vault/notes.md',
      mtimeMs: 2000,
    });
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByTestId('external-change-banner')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('reload-external-file'));
    await waitFor(() => expect(getEditorValue()).toContain('Externally Updated Version'));

    // Open Preferences modal & test storage cleanup + saving preferences
    await userEvent.click(screen.getByTestId('toggle-preferences'));
    await waitFor(() => expect(screen.getByTestId('preferences-modal')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('cleanup-orphan-assets'));
    expect(window.electronAPI.cleanupStorage).toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('pref-linenumbers-toggle'));
    await userEvent.click(screen.getByTestId('save-preferences-btn'));
    expect(window.electronAPI.savePreferences).toHaveBeenCalledWith(
      expect.objectContaining({ showLineNumbers: true })
    );

    // Open global search via Cmd+Shift+F and search for text inside the inactive first tab
    fireEvent.keyDown(window, { key: 'f', metaKey: true, shiftKey: true });
    await waitFor(() => expect(screen.getByTestId('global-search-modal')).toBeInTheDocument());

    await userEvent.type(screen.getByTestId('global-search-input'), 'quantum-banana-42');
    await waitFor(() => expect(screen.getByTestId('global-search-hit-0')).toBeInTheDocument());
    expect(screen.getByTestId('global-search-hit-0').textContent).toContain('quantum-banana-42');

    // Click result -> closes modal and jumps straight to the matched file
    await userEvent.click(screen.getByTestId('global-search-hit-0'));
    await waitFor(() => expect(screen.queryByTestId('global-search-modal')).not.toBeInTheDocument());
    await waitFor(() => expect(getEditorValue()).toContain('quantum-banana-42'));
  });

  it('supports outline, backlinks, enhanced find/regex, grouped export menu (PDF/PNG/RichText), pin tabs, shortcuts modal, and focus mode', async () => {
    setEditorValue('# Chapter One\n\n```sql\nSELECT * FROM users;\n```\n\nAlpha alpha ALPHA\n\n## Chapter Two\n\nDetails\n');

    // Interactive outline panel lists both headings, highlights SQL, and displays reading time
    const outline = screen.getByTestId('outline-panel');
    expect(outline.textContent).toContain('Chapter One');
    expect(outline.textContent).toContain('Chapter Two');
    expect(screen.getByTestId('reading-time')).toHaveTextContent('约 1 分钟');
    await userEvent.click(screen.getByTestId('outline-item-chapter-two'));
    expect(screen.getByTestId('outline-item-chapter-two')).toHaveClass('active');
    expect(screen.getByTestId('markdown-preview').querySelector('pre.language-sql')).toBeInTheDocument();

    // Enhanced Find/Replace with counter & case-sensitivity toggle
    await userEvent.click(screen.getByTestId('toggle-find-replace'));
    await userEvent.type(screen.getByTestId('find-input'), 'alpha');
    await waitFor(() => expect(screen.getByTestId('find-match-counter')).toHaveTextContent('1 / 3'));
    await userEvent.click(screen.getByTestId('find-case-toggle'));
    await waitFor(() => expect(screen.getByTestId('find-match-counter')).toHaveTextContent('1 / 1'));

    // Unified Export dropdown: PDF, Long PNG, Rich Text
    await openToolbarDropdownAndClick('menu-export-btn', 'export-pdf');
    expect(window.electronAPI.exportPdf).toHaveBeenCalled();
    await openToolbarDropdownAndClick('menu-export-btn', 'export-png');
    expect(window.electronAPI.exportLongImage).toHaveBeenCalled();
    await openToolbarDropdownAndClick('menu-export-btn', 'copy-rich-text');
    await waitFor(() => expect(screen.getByTestId('menu-export-btn')).toHaveTextContent('已复制富文本'));

    // Shortcuts modal via Cmd+/
    fireEvent.keyDown(window, { key: '/', metaKey: true });
    await waitFor(() => expect(screen.getByTestId('shortcuts-modal')).toBeInTheDocument());
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('shortcuts-modal')).not.toBeInTheDocument());

    // Pin tab via context menu
    await openToolbarDropdownAndClick('menu-new-btn', 'new-file-action');
    const tabs = screen.getByTestId('file-tabs').querySelectorAll('.file-tab');
    expect(tabs.length).toBe(2);
    fireEvent.contextMenu(tabs[0]);
    await userEvent.click(screen.getByRole('button', { name: /固定标签/ }));
    await waitFor(() => expect(screen.getByTestId('tab-pinned-0')).toBeInTheDocument());

    // Enter & exit Focus / Typewriter mode via Window dropdown
    await openToolbarDropdownAndClick('menu-window-btn', 'toggle-focus-mode');
    expect(screen.getByTestId('focus-mode-bar')).toBeInTheDocument();
    expect(document.querySelector('.app.focus-mode')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('exit-focus-mode'));
    expect(screen.queryByTestId('focus-mode-bar')).not.toBeInTheDocument();
  });

  it('supports local SQLite Knowledge Base & MCP modal, templates, Git Diff modal, and Cmd+Shift+T tab recovery', async () => {
    // Open Knowledge Base & MCP modal
    await userEvent.click(screen.getByTestId('toggle-kb-modal'));
    await waitFor(() => expect(screen.getByTestId('kb-modal')).toBeInTheDocument());
    expect(screen.getByTestId('kb-mcp-config').textContent).toContain('md-editor-kb');
    await userEvent.click(screen.getByTestId('copy-mcp-config-btn'));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('md-editor-kb'));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('kb-modal')).not.toBeInTheDocument());

    // Create document from built-in template
    await openToolbarDropdownAndClick('menu-new-btn', 'new-template-tech-spec');
    await waitFor(() => expect(getEditorValue()).toContain('# 技术方案设计'));

    // Close that template tab, then recover it with Cmd+Shift+T
    const closeBtns = screen.getByTestId('file-tabs').querySelectorAll('.close-tab');
    await userEvent.click(closeBtns[closeBtns.length - 1]);
    await waitFor(() => expect(getEditorValue()).not.toContain('# 技术方案设计'));
    fireEvent.keyDown(window, { key: 't', metaKey: true, shiftKey: true });
    await waitFor(() => expect(getEditorValue()).toContain('# 技术方案设计'));

    // Open mounted file in Git repo -> status bar shows Git branch & opens Git Diff modal
    vi.mocked(window.electronAPI.readFile!).mockResolvedValueOnce({
      success: true,
      content: '# Git Tracked Note\n\nnew line',
      filePath: '/tmp/docs-vault/notes.md',
      mtimeMs: 1234,
    });
    await userEvent.click(screen.getByTestId('open-folder-btn'));
    await waitFor(() => expect(screen.getByTestId('mounted-folders-tree')).toBeInTheDocument());
    await userEvent.click(within(screen.getByTestId('mounted-folders-tree')).getByText('notes.md'));
    await waitFor(() => expect(screen.getByTestId('status-git-diff-btn')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('status-git-diff-btn'));
    await waitFor(() => expect(screen.getByTestId('git-diff-modal')).toBeInTheDocument());
    expect(screen.getByTestId('git-diff-modal').textContent).toContain('+new line');
  });

  it('supports titlebar double-click maximize/restore and rich editor/preview right-click context menus', async () => {
    // Double-click empty titlebar drag spacer -> calls toggleMaximizeWindow
    const spacer = screen.getByTestId('titlebar-drag-spacer');
    fireEvent.doubleClick(spacer);
    expect(window.electronAPI.toggleMaximizeWindow).toHaveBeenCalledTimes(1);

    // Editor body right-click menu: paste, select all, copy, insert quick 3x3 table, insert python code block
    const editorHost = document.querySelector('.cm-editor-wrapper') as HTMLElement;
    expect(editorHost).toBeTruthy();

    fireEvent.contextMenu(editorHost, { clientX: 160, clientY: 180 });
    await waitFor(() => expect(screen.getByTestId('editor-context-menu')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('ctx-editor-paste'));
    await waitFor(() => expect(getEditorValue()).toContain('粘贴的测试文本'));

    fireEvent.contextMenu(editorHost, { clientX: 160, clientY: 180 });
    await waitFor(() => expect(screen.getByTestId('editor-context-menu')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('ctx-editor-select-all'));

    fireEvent.contextMenu(editorHost, { clientX: 160, clientY: 180 });
    await waitFor(() => expect(screen.getByTestId('editor-context-menu')).toBeInTheDocument());
    expect(screen.getByTestId('ctx-editor-copy')).not.toBeDisabled();
    await userEvent.click(screen.getByTestId('ctx-editor-copy'));
    expect(window.electronAPI.writeClipboardText).toHaveBeenCalledWith(expect.stringContaining('粘贴的测试文本'));

    // Insert quick 3x3 table directly by clicking outer "插入表格" item
    fireEvent.contextMenu(editorHost, { clientX: 160, clientY: 180 });
    await waitFor(() => expect(screen.getByTestId('editor-context-menu')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('ctx-insert-quick-table'));
    await waitFor(() => expect(getEditorValue()).toContain('| 列 1 | 列 2 | 列 3 |'));

    // Click outer "插入代码块" directly -> inserts default plain code block; hover submenu -> inserts python code block
    fireEvent.contextMenu(editorHost, { clientX: 160, clientY: 180 });
    await waitFor(() => expect(screen.getByTestId('editor-context-menu')).toBeInTheDocument());
    await userEvent.hover(screen.getByTestId('ctx-insert-code-block'));
    await waitFor(() => expect(screen.getByTestId('ctx-code-lang-python')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('ctx-code-lang-python'));
    await waitFor(() => expect(getEditorValue()).toContain('```python'));

    // Preview body right-click menu: hover 插入 submenu -> open table studio
    const previewPane = screen.getByTestId('preview-pane');
    fireEvent.contextMenu(previewPane, { clientX: 520, clientY: 220 });
    await waitFor(() => expect(screen.getByTestId('preview-context-menu')).toBeInTheDocument());
    expect(screen.getByTestId('ctx-preview-rich-copy')).toBeInTheDocument();
    await userEvent.hover(screen.getByTestId('ctx-preview-submenu-insert'));
    await waitFor(() => expect(screen.getByTestId('ctx-preview-insert-table')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('ctx-preview-insert-table'));
    await waitFor(() => expect(screen.getByTestId('table-studio')).toBeInTheDocument());
  });

  it('supports smart HTML-to-Markdown paste, Front Matter bar, task progress, Command Palette (Cmd+P), and Slide Mode', async () => {
    // 1. Smart HTML-to-Markdown converter + URL detection
    const md = convertHtmlToMarkdown(
      '<h2>会议结论</h2><p>请确认<strong>核心指标</strong>与<a href="https://example.com">接口文档</a></p><ul><li>第一项</li><li>第二项</li></ul><table><tr><th>模块</th><th>状态</th></tr><tr><td>网关</td><td>完成</td></tr></table>'
    );
    expect(md).toContain('## 会议结论');
    expect(md).toContain('**核心指标**');
    expect(md).toContain('[接口文档](https://example.com)');
    expect(md).toContain('| 模块 | 状态 |');
    expect(isLikelyUrl('https://example.com/docs')).toBe(true);
    expect(isLikelyUrl('not a url')).toBe(false);

    // 2. Front Matter visual property bar + Task progress pill
    setEditorValue('---\ntitle: 测试方案\ntags: [架构]\nstatus: 草稿\n---\n\n# 幻灯片一\n\n- [x] 已完成任务\n- [ ] 待完成任务\n\n---\n\n## 幻灯片二\n\n核心内容');
    await waitFor(() => expect(screen.getByTestId('frontmatter-bar')).toBeInTheDocument());
    expect(screen.getByTestId('task-progress-pill')).toHaveTextContent('待办 1/2');
    const tagInput = screen.getByTestId('fm-add-tag-input');
    await userEvent.type(tagInput, '后端{enter}');
    await waitFor(() => expect(getEditorValue()).toContain('tags: [架构, 后端]'));

    // 3. Command Palette (Cmd+P quick switcher & '>' command mode)
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    await waitFor(() => expect(screen.getByTestId('command-palette-modal')).toBeInTheDocument());
    const paletteInput = screen.getByTestId('command-palette-input');
    await userEvent.type(paletteInput, '>幻灯片');
    await waitFor(() => expect(screen.getByTestId('palette-item-0')).toHaveTextContent('幻灯片'));
    await userEvent.click(screen.getByTestId('palette-item-0'));

    // 4. Slide Presentation Mode navigation & overview grid
    await waitFor(() => expect(screen.getByTestId('slide-mode-modal')).toBeInTheDocument());
    expect(screen.getByTestId('slide-counter')).toHaveTextContent('1 / 2');
    await userEvent.click(screen.getByTestId('slide-next-btn'));
    expect(screen.getByTestId('slide-counter')).toHaveTextContent('2 / 2');
    await userEvent.click(screen.getByTestId('slide-grid-toggle'));
    expect(screen.getByTestId('slide-grid-view')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('slide-exit-btn'));
    await waitFor(() => expect(screen.queryByTestId('slide-mode-modal')).not.toBeInTheDocument());
  });

  it('supports KB Graph View, MCP 1-click installer, custom KB folders, vector config, custom templates, export skins, and Git commit/log', async () => {
    // 1. KB modal: Graph tab, MCP 1-click install, Write toggle, Custom Folders tab, Vector tab
    await userEvent.click(screen.getByTestId('toggle-kb-modal'));
    await waitFor(() => expect(screen.getByTestId('kb-modal')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('kb-install-mcp-cursor'));
    expect(window.electronAPI.kbInstallMcpClient).toHaveBeenCalledWith({ clientId: 'cursor' });
    await userEvent.click(screen.getByTestId('kb-tab-graph'));
    await waitFor(() => expect(screen.getByTestId('kb-graph-view')).toBeInTheDocument());
    expect(screen.getAllByTestId('kb-graph-node').length).toBe(2);
    await userEvent.click(screen.getByTestId('kb-tab-sources'));
    await userEvent.click(screen.getByTestId('kb-add-folder-btn'));
    expect(window.electronAPI.selectDirectoryDialog).toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('kb-tab-vector'));
    await userEvent.click(screen.getByTestId('kb-embedding-enable'));
    await userEvent.click(screen.getByTestId('kb-build-embeddings-btn'));
    expect(window.electronAPI.kbIndexEmbeddings).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('kb-modal')).not.toBeInTheDocument());

    // 2. Save custom template + switch export skin
    await openToolbarDropdownAndClick('menu-new-btn', 'save-custom-template-action');
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: '保存模板' }));
    expect(window.electronAPI.saveCustomTemplate).toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('menu-export-btn'));
    await userEvent.click(screen.getByTestId('export-skin-wechat'));
    expect(window.electronAPI.savePreferences).toHaveBeenCalledWith(expect.objectContaining({ exportSkin: 'wechat' }));

    // 3. Git Workbench: commit + history log tab
    vi.mocked(window.electronAPI.readFile!).mockResolvedValueOnce({
      success: true,
      content: '# Git Tracked Note\n\nnew line',
      filePath: '/tmp/docs-vault/notes.md',
      mtimeMs: 1234,
    });
    await userEvent.click(screen.getByTestId('open-folder-btn'));
    await waitFor(() => expect(screen.getByTestId('mounted-folders-tree')).toBeInTheDocument());
    await userEvent.click(within(screen.getByTestId('mounted-folders-tree')).getByText('notes.md'));
    await waitFor(() => expect(screen.getByTestId('status-git-diff-btn')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('status-git-diff-btn'));
    await waitFor(() => expect(screen.getByTestId('git-diff-modal')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('git-commit-btn'));
    expect(window.electronAPI.gitStageAndCommit).toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('git-tab-log'));
    await waitFor(() => expect(screen.getByTestId('git-log-panel')).toBeInTheDocument());
    expect(screen.getByTestId('git-log-panel').textContent).toContain('docs: initial notes');
  });

  it('supports direct WYSIWYG editing inside Preview pane with lossless Markdown sync and read-only toggle', async () => {
    const initialDoc = [
      '---',
      'title: 直接编辑测试',
      'tags: [测试]',
      '---',
      '',
      '# 原标题',
      '',
      '原正文段落与 [[关联文档]] 以及 ![截图](assets/demo.png)',
      '',
      '> [!NOTE] 提示标题',
      '> 提示正文',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
    ].join('\n');

    setEditorValue(initialDoc);
    const preview = screen.getByTestId('markdown-preview');
    await waitFor(() => expect(preview.textContent).toContain('原正文段落'));
    expect(preview).toHaveAttribute('contenteditable', 'true');

    // Edit heading directly inside the rendered Preview DOM
    const h1 = preview.querySelector('h1') as HTMLElement;
    expect(h1).toBeTruthy();
    h1.textContent = '在预览中直接修改后的标题';
    fireEvent.input(preview);
    fireEvent.blur(preview);

    await waitFor(() => expect(getEditorValue()).toContain('# 在预览中直接修改后的标题'));
    // Verify lossless preservation of Front Matter, Wiki-links, relative image path, Callout, and Mermaid
    const synced = getEditorValue();
    expect(synced).toContain('title: 直接编辑测试');
    expect(synced).toContain('[[关联文档]]');
    expect(synced).toContain('![截图](assets/demo.png)');
    expect(synced).toContain('> [!NOTE] 提示标题');
    expect(synced).toContain('```mermaid');

    // Toggle to read-only preview and back
    const toggleBtn = screen.getByTestId('toggle-preview-edit');
    expect(toggleBtn).toHaveTextContent('直接编辑');
    await userEvent.click(toggleBtn);
    expect(toggleBtn).toHaveTextContent('只读预览');
    expect(preview).toHaveAttribute('contenteditable', 'false');
    await userEvent.click(toggleBtn);
    expect(preview).toHaveAttribute('contenteditable', 'true');
  });

  it('supports Preview slash menu, atomic code block cards with language switching & 1-click formatting, boundary isolation, and unified Preview context menu', async () => {
    // 1. Unit verify JSON & SQL formatters
    const jsonFormatted = formatCodeByLanguage('{"b":2,"a":[1,2]}', 'json');
    expect(jsonFormatted.ok).toBe(true);
    expect(jsonFormatted.formatted).toContain('\n  "b": 2');

    const sqlFormatted = formatCodeByLanguage('select id, name from users where active = 1 and role = \'admin\' order by id desc', 'sql');
    expect(sqlFormatted.ok).toBe(true);
    expect(sqlFormatted.formatted).toContain('SELECT id, name\nFROM users\nWHERE active = 1\n  AND role = \'admin\'\nORDER BY id DESC');

    // 2. Render document with a compact JSON code block + trailing paragraph
    setEditorValue('# 代码测试\n\n```text\n{"name":"md","ok":true}\n```\n\n外面的段落文字\n');
    const preview = screen.getByTestId('markdown-preview');
    await waitFor(() => expect(preview.querySelector('pre.preview-code-card')).toBeInTheDocument());

    const preCard = preview.querySelector('pre.preview-code-card') as HTMLElement;
    const codeInner = preCard.querySelector('code') as HTMLElement;
    // Outer card is non-editable atomic barrier; inner code is editable
    expect(preCard).toHaveAttribute('contenteditable', 'false');
    expect(codeInner).toHaveAttribute('contenteditable', 'true');

    // 3. Switch language from plain text -> JSON via dropdown and click 格式化
    const langSelect = within(preCard).getByTestId('preview-code-lang-select') as HTMLSelectElement;
    fireEvent.change(langSelect, { target: { value: 'json' } });
    await waitFor(() => expect(getEditorValue()).toContain('```json'));

    const formatBtn = within(preCard).getByTestId('code-format-btn');
    fireEvent.click(formatBtn);
    expect(formatBtn.textContent).toBe('已格式化');
    await waitFor(() => expect(getEditorValue()).toContain('"name": "md"'));
    await waitFor(() => expect(getEditorValue()).toContain('  "ok": true'));

    // 4. Atomic boundary guard: Backspace at offset 0 of paragraph right after code card must NOT suck text into code block
    const trailingP = Array.from(preview.querySelectorAll('p')).find((p) =>
      p.textContent?.includes('外面的段落文字')
    ) as HTMLElement;
    expect(trailingP).toBeTruthy();
    const sel = window.getSelection()!;
    const boundaryRange = document.createRange();
    boundaryRange.setStart(trailingP.firstChild!, 0);
    boundaryRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(boundaryRange);

    const bsEvent = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    preview.dispatchEvent(bsEvent);
    expect(bsEvent.defaultPrevented).toBe(true);
    expect(codeInner.textContent).not.toContain('外面的段落文字');

    // 5. Preview `/` slash menu opens and inserts an atomic SQL code block card
    trailingP.textContent = '/sql';
    const slashRange = document.createRange();
    slashRange.setStart(trailingP.firstChild!, 4);
    slashRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(slashRange);
    fireEvent.input(preview);
    await waitFor(() => expect(screen.getByTestId('preview-slash-menu')).toBeInTheDocument());
    fireEvent.mouseDown(screen.getByTestId('preview-slash-command-sql'));
    await waitFor(() => expect(getEditorValue()).toContain('```sql'));

    // 6. Unified Preview right-click menu matches Editor capabilities (Cut, Paste, Format, Table, Code Block + Languages, More, Export)
    const previewPane = screen.getByTestId('preview-pane');
    fireEvent.contextMenu(previewPane, { clientX: 520, clientY: 220 });
    await waitFor(() => expect(screen.getByTestId('preview-context-menu')).toBeInTheDocument());
    expect(screen.getByTestId('ctx-preview-cut')).toBeInTheDocument();
    expect(screen.getByTestId('ctx-preview-paste')).toBeInTheDocument();
    expect(screen.getByTestId('ctx-preview-paste-plain')).toBeInTheDocument();
    expect(screen.getByTestId('ctx-preview-submenu-format')).toBeInTheDocument();
    expect(screen.getByTestId('ctx-preview-submenu-insert')).toBeInTheDocument();
    expect(screen.getByTestId('ctx-preview-insert-code')).toBeInTheDocument();
    expect(screen.getByTestId('ctx-preview-submenu-more')).toBeInTheDocument();
    expect(screen.getByTestId('ctx-preview-submenu-export')).toBeInTheDocument();

    // Hover 插入代码块 in Preview context menu -> choose Python -> inserts python code card directly
    await userEvent.hover(screen.getByTestId('ctx-preview-insert-code'));
    await waitFor(() => expect(screen.getByTestId('ctx-preview-code-lang-python')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('ctx-preview-code-lang-python'));
    await waitFor(() => expect(getEditorValue()).toContain('```python'));
  });

  it('supports atomic Callout cards, code line numbers & collapse, table micro-toolbar, block drag handle, inline KaTeX/Mermaid popovers, and Git Push/Pull', async () => {
    const richDoc = [
      '# 综合测试',
      '',
      '> [!NOTE] 架构提醒',
      '> 这是提示块正文',
      '',
      '外部段落文字',
      '',
      '```javascript',
      'const a = 1;',
      'const b = 2;',
      'console.log(a + b);',
      '```',
      '',
      '| 名称 | 数值 |',
      '| --- | --- |',
      '| Alpha | 10 |',
      '',
      '行内公式 $E = mc^2$',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
    ].join('\n');

    setEditorValue(richDoc);
    const preview = screen.getByTestId('markdown-preview');
    await waitFor(() => expect(preview.querySelector('blockquote.preview-callout-card')).toBeInTheDocument());

    // 1. Atomic Callout card: type switch NOTE -> WARNING + outer Backspace isolation
    const callout = preview.querySelector('blockquote.preview-callout-card') as HTMLElement;
    expect(callout).toHaveAttribute('contenteditable', 'false');
    const calloutSelect = within(callout).getByTestId('preview-callout-type-select') as HTMLSelectElement;
    fireEvent.change(calloutSelect, { target: { value: 'WARNING' } });
    await waitFor(() => expect(getEditorValue()).toContain('> [!WARNING] 架构提醒'));

    const outerP = Array.from(preview.querySelectorAll('p')).find((p) => p.textContent?.includes('外部段落文字')) as HTMLElement;
    expect(outerP).toBeTruthy();
    const sel = window.getSelection()!;
    const r = document.createRange();
    r.setStart(outerP.firstChild!, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    const bs = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    preview.dispatchEvent(bs);
    expect(bs.defaultPrevented).toBe(true);

    // 2. Code card line numbers & collapse toggle
    const codeCard = preview.querySelector('pre.preview-code-card') as HTMLElement;
    const linesBtn = within(codeCard).getByTestId('code-lines-btn');
    fireEvent.click(linesBtn);
    expect(codeCard).toHaveClass('show-code-lines');
    expect(codeCard.querySelector('.code-line-gutter')?.textContent).toContain('3');

    const collapseBtn = within(codeCard).getByTestId('code-collapse-btn');
    fireEvent.click(collapseBtn);
    expect(codeCard).toHaveClass('code-collapsed');
    expect(collapseBtn.textContent).toBe('展开');
    fireEvent.click(collapseBtn);
    expect(codeCard).not.toHaveClass('code-collapsed');

    // 2b. Export HTML/Word sanitizer strips interactive controls ("展开全部代码" / buttons / selects) and wraps code blocks in 1x1 tables
    const exportedWordBody = sanitizeExportBodyHtml(preview.innerHTML, 'apple', { forWord: true, wrapCodeInTable: true });
    expect(exportedWordBody).not.toContain('展开全部代码');
    expect(exportedWordBody).not.toContain('格式化');
    expect(exportedWordBody).not.toContain('<select');
    expect(exportedWordBody).not.toContain('<button');
    const tempExport = document.createElement('div');
    tempExport.innerHTML = exportedWordBody;
    const codeTable = tempExport.querySelector('table.export-code-table');
    expect(codeTable).toBeTruthy();
    expect(codeTable?.querySelectorAll('tr').length).toBe(1);
    expect(codeTable?.querySelectorAll('td').length).toBe(1);
    expect(codeTable?.textContent).toContain('const a = 1;');

    // 3. Preview table micro-toolbar: add row + center align column
    const td = preview.querySelector('table td') as HTMLElement;
    fireEvent.click(td);
    await waitFor(() => expect(screen.getByTestId('preview-table-toolbar')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('table-add-row'));
    expect(preview.querySelectorAll('table tr').length).toBe(3);
    fireEvent.click(screen.getByTestId('table-align-center'));
    await waitFor(() => expect(getEditorValue()).toContain(':---:'));

    // 4. Block hover drag handle (⋮⋮) & duplicate block action
    fireEvent.mouseMove(outerP);
    await waitFor(() => expect(screen.getByTestId('preview-block-handle')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('preview-block-handle'));
    await waitFor(() => expect(screen.getByTestId('preview-block-menu')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('block-duplicate'));
    await waitFor(() => {
      const matches = getEditorValue().match(/外部段落文字/g) || [];
      expect(matches.length).toBe(2);
    });

    // 5. Inline KaTeX & Mermaid popover editing
    const katexInline = preview.querySelector('.katex-inline') as HTMLElement;
    expect(katexInline).toBeTruthy();
    fireEvent.click(katexInline);
    await waitFor(() => expect(screen.getByTestId('preview-katex-popover')).toBeInTheDocument());
    const katexInput = screen.getByTestId('preview-katex-input') as HTMLTextAreaElement;
    fireEvent.change(katexInput, { target: { value: 'a^2 + b^2 = c^2' } });
    fireEvent.click(screen.getByTestId('preview-katex-save'));
    await waitFor(() => expect(getEditorValue()).toContain('$a^2 + b^2 = c^2$'));

    const mermaidEditBtn = await waitFor(() => screen.getByTestId('mermaid-edit-btn'));
    fireEvent.click(mermaidEditBtn);
    await waitFor(() => expect(screen.getByTestId('preview-mermaid-popover')).toBeInTheDocument());
    const mermaidInput = screen.getByTestId('preview-mermaid-input') as HTMLTextAreaElement;
    fireEvent.change(mermaidInput, { target: { value: 'flowchart TD\n  Start --> Done' } });
    fireEvent.click(screen.getByTestId('preview-mermaid-save'));
    await waitFor(() => expect(getEditorValue()).toContain('Start --> Done'));

    // 6. Git Push / Pull inside GitDiffModal
    vi.mocked(window.electronAPI.readFile!).mockResolvedValueOnce({
      success: true,
      content: '# Git Sync Note',
      filePath: '/tmp/docs-vault/notes.md',
      mtimeMs: 3000,
    });
    await userEvent.click(screen.getByTestId('open-folder-btn'));
    await waitFor(() => expect(screen.getByTestId('mounted-folders-tree')).toBeInTheDocument());
    await userEvent.click(within(screen.getByTestId('mounted-folders-tree')).getByText('notes.md'));
    await waitFor(() => expect(screen.getByTestId('status-git-diff-btn')).toBeInTheDocument());
    await userEvent.click(screen.getByTestId('status-git-diff-btn'));
    await waitFor(() => expect(screen.getByTestId('git-diff-modal')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('git-push-btn')).toBeInTheDocument());
    expect(screen.getByTestId('git-push-btn')).toHaveTextContent('↑ 推送 (1)');
    await userEvent.click(screen.getByTestId('git-push-btn'));
    expect(window.electronAPI.gitPush).toHaveBeenCalledWith({ filePath: '/tmp/docs-vault/notes.md' });
    await userEvent.click(screen.getByTestId('git-pull-btn'));
    expect(window.electronAPI.gitPull).toHaveBeenCalledWith({ filePath: '/tmp/docs-vault/notes.md' });
  });
});

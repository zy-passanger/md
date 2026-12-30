import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import type { FileVersion } from '../src/types/editor';

const api = window.electronAPI;
const view = () => EditorView.findFromDOM(screen.getByTestId('markdown-editor'))!;
const doc = () => view().state.doc.toString();
const tabs = () => Array.from(document.querySelectorAll<HTMLElement>('.file-tab'));
const edit = (text: string) => act(() => {
  view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text } });
});
const open = (filePath: string, content: string) => {
  act(() => vi.mocked(api.onFileOpened).mock.calls.at(-1)![0]({ filePath, content }));
};
const command = (event: typeof api.onMenuSaveFile) => vi.mocked(event).mock.calls.at(-1)![0]();

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  render(<App />);
});
afterEach(cleanup);

it('keeps the most recent text on a rapid close and reopen, including the last tab', async () => {
  edit('last keystroke');
  fireEvent.click(tabs()[0].querySelector('.close-tab')!);
  fireEvent.keyDown(window, { key: 't', metaKey: true, shiftKey: true });
  expect(doc()).toBe('last keystroke');
  expect(tabs()).toHaveLength(1);
});

it('keeps conflicting text per tab across external opens and refuses to overwrite on Cmd+S', async () => {
  open('/tmp/a.md', 'base');
  edit('local');
  open('/tmp/a.md', 'external');
  expect(doc()).toBe('local');
  expect(screen.getByTestId('external-change-banner')).toBeVisible();
  open('/tmp/b.md', 'b');
  expect(screen.queryByTestId('external-change-banner')).toBeNull();
  fireEvent.click(tabs()[1]);
  expect(screen.getByTestId('external-change-banner')).toBeVisible();
  await act(async () => { await command(api.onMenuSaveFile); });
  expect(api.saveFile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('reload-external-file'));
  expect(doc()).toBe('external');
});

it('does not redirect a slow Save As to a different tab, even after image migration', async () => {
  edit('before');
  let resolve!: (value: Awaited<ReturnType<typeof api.saveFile>>) => void;
  vi.mocked(api.saveFile).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  act(() => { command(api.onMenuSaveAsFile); });
  open('/tmp/b.md', 'unchanged');
  await act(async () => { resolve({ success: true, filePath: '/tmp/renamed.md', updatedContent: 'migrated' }); });
  expect(doc()).toBe('unchanged');
  expect(tabs()[0]).toHaveTextContent('renamed.md');
  expect(tabs()[1]).toHaveTextContent('b.md');
  fireEvent.click(tabs()[0]);
  expect(doc()).toBe('migrated');
});

it('persists unsaved baselines and flushes latest text at shutdown', async () => {
  open('/tmp/note.md', 'initial');
  edit('v2');
  fireEvent(window, new Event('beforeunload'));
  const session = vi.mocked(api.saveAppState!).mock.calls.at(-1)![0];
  expect(session.openFiles[1]).toMatchObject({ diskBaseline: 'initial', content: 'v2' });
  expect(session.content).toBeUndefined();
  vi.mocked(api.saveFile).mockResolvedValueOnce({ success: false, conflict: 'external' });
  await act(async () => { await command(api.onMenuSaveFile); });
  expect(api.saveFile).toHaveBeenCalledWith('v2', '/tmp/note.md', 'note.md', 'initial');
  expect(screen.getByTestId('external-change-banner')).toBeVisible();
});

it('opens a multi-file drop in order and preserves names across switches', async () => {
  const files = ['one.md', 'two.md', 'three.md'].map((name) => ({ name, text: async () => name }));
  fireEvent.drop(view().contentDOM, { dataTransfer: { files, types: ['Files'] } });
  await waitFor(() => expect(tabs()).toHaveLength(4));
  expect(doc()).toBe('three.md');
  fireEvent.click(tabs()[1]);
  expect(doc()).toBe('one.md');
  expect(tabs()[3]).toHaveTextContent('three.md');
});

it('saves pending edits before closing, and keeps the tab if a save fails', async () => {
  open('/tmp/close.md', 'original');
  edit('ready');
  vi.mocked(api.saveFile).mockResolvedValueOnce({ success: false, error: 'quota' });
  await act(async () => { fireEvent.click(tabs()[1].querySelector('.close-tab')!); });
  expect(tabs()).toHaveLength(2);
  expect(doc()).toBe('ready');
  vi.mocked(api.saveFile).mockResolvedValueOnce({ success: true, filePath: '/tmp/close.md' });
  await act(async () => { fireEvent.click(tabs()[1].querySelector('.close-tab')!); });
  expect(api.saveFile).toHaveBeenCalledWith('ready', '/tmp/close.md', 'close.md', 'original');
  expect(tabs()).toHaveLength(1);
});

it('keeps edits made during a pending close and preserves undo across preview-only mode', async () => {
  open('/tmp/slow.md', 'initial');
  edit('second');
  let resolve!: (value: Awaited<ReturnType<typeof api.saveFile>>) => void;
  vi.mocked(api.saveFile).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  fireEvent.click(tabs()[1].querySelector('.close-tab')!);
  edit('last');
  await act(async () => { resolve({ success: true, filePath: '/tmp/slow.md' }); });
  expect(tabs()).toHaveLength(2);
  expect(doc()).toBe('last');
  const editor = view();
  fireEvent.click(screen.getByTestId('view-preview'));
  fireEvent.click(screen.getByTestId('view-split'));
  expect(view()).toBe(editor);
  await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
  expect(doc()).toBe('initial'); // adjacent CodeMirror changes share one undo group
});

it('merges history received late with a new snapshot and backs up pending text before restore', async () => {
  let release!: (versions: FileVersion[]) => void;
  vi.mocked(api.loadFileVersions!).mockImplementationOnce(() => new Promise(done => { release = done; }));
  open('/tmp/v.md', 'baseline');
  edit('just saved');
  vi.mocked(api.saveFile).mockResolvedValueOnce({ success: true, filePath: '/tmp/v.md' });
  await act(async () => { await command(api.onMenuSaveFile); });
  await waitFor(() => expect(api.saveFileVersions).toHaveBeenCalledTimes(1));
  await act(async () => release([{ id: 'v1', content: 'old text', label: '早期版本', createdAt: new Date().toISOString() }]));
  edit('pending text');
  fireEvent.click(screen.getByText('打开历史版本'));
  expect(document.querySelectorAll('.version-dialog-item')).toHaveLength(2);
  fireEvent.click(screen.getByText('早期版本'));
  fireEvent.click(screen.getByText('恢复此版本'));
  expect(doc()).toBe('old text');
  expect(vi.mocked(api.saveFileVersions!).mock.calls.at(-1)?.[1].map(v => v.content)).toEqual(['pending text', 'just saved', 'old text']);
  fireEvent.click(screen.getByText('打开历史版本'));
  expect(document.querySelectorAll('.version-dialog-item')).toHaveLength(3);
  fireEvent.click(screen.getByText('清空历史版本'));
  expect(api.deleteFileVersions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('再次点击确认清空'));
  expect(api.deleteFileVersions).toHaveBeenCalledTimes(1);
});

it('handles line/column, tab switching and IME without consuming composition input', async () => {
  open('/tmp/行.md', 'one\ntwo\n三');
  fireEvent.keyDown(window, { key: 'g', ctrlKey: true, isComposing: true });
  expect(screen.queryByTestId('command-palette-modal')).toBeNull();
  fireEvent.keyDown(window, { key: 'g', ctrlKey: true });
  const field = screen.getByTestId('command-palette-input');
  fireEvent.change(field, { target: { value: ':2:9' } });
  expect(screen.queryByTestId('palette-item-0')).toBeNull();
  fireEvent.change(field, { target: { value: ':2:2' } });
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  expect(field).toBeInTheDocument();
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(view().state.selection.main.head).toBe(5));
  expect(view().state.selection.main.empty).toBe(true);
  fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
  expect(doc()).not.toBe('one\ntwo\n三');
  fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });
  expect(doc()).toBe('one\ntwo\n三');
  expect(view().state.selection.main.head).toBe(5);
});

const sendToTrash = (index: number) => {
  fireEvent.contextMenu(document.querySelectorAll<HTMLElement>('.sidebar-file')[index]);
  fireEvent.click(screen.getByText('移到应用回收站'));
};
const currentSession = () => {
  fireEvent(window, new Event('beforeunload'));
  return vi.mocked(api.saveAppState!).mock.calls.at(-1)![0];
};

it('restores multiple notes to an empty workspace without putting the wrong text under the active tab', () => {
  edit('第一份草稿');
  open('/tmp/second.md', '第二份正文');
  edit('第二份改动');
  sendToTrash(1);
  sendToTrash(0);
  expect(tabs()).toHaveLength(0);
  fireEvent.click(screen.getByText('全选'));
  fireEvent.click(screen.getByText('批量恢复'));
  expect(tabs()).toHaveLength(2);
  expect(doc()).toBe('第一份草稿');
  fireEvent.click(tabs()[1]);
  expect(doc()).toBe('第二份改动');
  expect(currentSession().openFiles[1]).toMatchObject({
    path: '/tmp/second.md', content: '第二份改动', diskBaseline: '第二份正文',
  });
});

it('never overwrites a reopened note during recovery from the workspace trash', () => {
  open('/tmp/second.md', '原文件');
  edit('未保存的内容');
  sendToTrash(1);
  open('/tmp/second.md', '另一份修改');
  fireEvent.click(screen.getByTitle('恢复到原位置'));
  expect(doc()).toBe('另一份修改');
  expect(tabs()).toHaveLength(3);
  fireEvent.click(tabs()[2]);
  expect(doc()).toBe('未保存的内容');
  expect(currentSession().openFiles[2].path).toBe('');
});

it('moves dirty paths, closed tabs and the selected project together on rename', async () => {
  cleanup();
  const files = ['a', 'b', 'c'].map((name, i) => ({
    id: name, name: name + '.md', path: '/tmp/' + (i === 2 ? '目录 2' : '目录') + '/' + name + '.md', content: name,
  }));
  vi.mocked(api.loadAppState!).mockResolvedValueOnce({
    openFiles: files, currentFilePath: files[0].path, activeFileIndex: 0, theme: 'sepia', fontSize: 14,
    projects: [{ id: 'p2', name: '目录 2', fileIds: ['c'], directoryPath: '/tmp/目录 2', expanded: true },
      { id: 'p1', name: '目录', fileIds: ['a', 'b'], directoryPath: '/tmp/目录', expanded: true }],
    showTOC: false, viewMode: 'split',
  });
  render(<App />);
  await screen.findByText('目录');
  edit('更新');
  fireEvent.click(tabs()[1].querySelector('.close-tab')!);
  fireEvent.contextMenu(screen.getByText('目录'));
  fireEvent.click(screen.getByText('重命名项目'));
  fireEvent.change(screen.getByPlaceholderText('项目名称'), { target: { value: '新目录' } });
  await act(async () => { fireEvent.click(screen.getByText('保存')); });
  expect(doc()).toBe('更新');
  const session = currentSession();
  expect(session.selectedProjectId).toBe('p1');
  expect(session.currentFilePath).toBe('/tmp/新目录/a.md');
  expect(session.openFiles[0]).toMatchObject({ content: '更新', diskBaseline: 'a' });
  expect(session.openFiles[1].path).toBe('/tmp/目录 2/c.md');
  expect(session.closedTabs?.[0].path).toBe('/tmp/新目录/b.md');
});

it('restores newer fallback edits after the system store was unavailable', async () => {
  cleanup();
  const note = { id: 'note', name: 'a.md', path: '/tmp/a.md', content: '原文' };
  const store = { openFiles: [note], activeFileIndex: 0, currentFilePath: note.path, theme: 'light' as const,
    showTOC: false, fontSize: 14, viewMode: 'split' as const, savedAt: 1 };
  vi.mocked(api.loadAppState!).mockResolvedValueOnce(store);
  window.localStorage.setItem('md-editor-session-v1', JSON.stringify({
    ...store, savedAt: 2, content: '恢复', openFiles: [{ ...note, content: '恢复', diskBaseline: '原文' }],
  }));
  render(<App />);
  await screen.findByText('已恢复上次未写入会话文件的草稿');
  expect(doc()).toBe('恢复');
  expect(currentSession().openFiles[0]).toMatchObject({ content: '恢复', diskBaseline: '原文' });
});

function delayedImage(target: HTMLElement = view().contentDOM) {
  let finish!: (value: { success: boolean; markdownPath?: string }) => void;
  const saved = new Promise<{ success: boolean; markdownPath?: string }>(resolve => { finish = resolve; });
  vi.mocked(api.savePastedImage!).mockImplementationOnce(() => saved);
  const file = new File(['abc'], '截图.png', { type: 'image/png' });
  const data = { items: [{ type: file.type, kind: 'file', getAsFile: () => file }], getData: () => '' };
  expect(fireEvent.paste(target, { clipboardData: data })).toBe(false);
  return async () => {
    await waitFor(() => expect(api.savePastedImage).toHaveBeenCalled());
    await act(async () => { finish({ success: true, markdownPath: 'assets/图.png' }); });
  };
}

it('keeps a delayed image in the original tab even if another file gains focus', async () => {
  open('/tmp/a.md', '首尾');
  act(() => view().dispatch({ selection: { anchor: 1 } }));
  const finish = delayedImage();
  open('/tmp/b.md', '第二篇');
  await finish();
  expect(api.savePastedImage).toHaveBeenCalledWith({ base64Data: 'YWJj', mimeType: 'image/png', currentDocumentPath: '/tmp/a.md' });
  expect(doc()).toBe('第二篇');
  fireEvent.click(tabs()[1]);
  expect(doc()).toBe('首![Image](assets/图.png)尾');
});

it('maps delayed pastes through source edits and will not overwrite a changed selection', async () => {
  open('/tmp/a.md', '首尾');
  act(() => view().dispatch({ selection: { anchor: 1 } }));
  const finish = delayedImage();
  act(() => view().dispatch({ changes: { from: 0, insert: '前面' }, selection: { anchor: 4 } }));
  await finish();
  expect(doc()).toBe('前面首![Image](assets/图.png)尾');
  expect(view().state.selection.main.head).toBe(doc().length);
  vi.mocked(api.savePastedImage!).mockClear();
  act(() => view().dispatch({ selection: { anchor: 0, head: 2 } }));
  const next = delayedImage();
  act(() => view().dispatch({ changes: { from: 0, to: 2, insert: '改动' } }));
  await next();
  expect(doc()).toBe('改动首![Image](assets/图.png)尾');
  expect(screen.getByText(/粘贴位置已变化/)).toBeVisible();
});

it('uses the actual preview caret for images and rejects stale DOM ranges after a tab switch', async () => {
  open('/tmp/preview.md', '第一行\n\n第二行');
  const preview = screen.getByTestId('markdown-preview');
  const placeCaret = () => {
    const range = document.createRange();
    range.setStart(preview.querySelectorAll('p')[1].firstChild!, 1);
    range.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  };
  placeCaret();
  await delayedImage(preview)();
  expect(doc()).toMatch(/^第一行\n\n第!\[Image\]\(assets\/(?:图|%E5%9B%BE)\.png\)二行$/);
  const before = doc();
  vi.mocked(api.savePastedImage!).mockClear();
  placeCaret();
  const finish = delayedImage(preview);
  open('/tmp/other.md', '另一篇');
  await finish();
  expect(doc()).toBe('另一篇');
  expect(screen.getByText(/粘贴位置已变化/)).toBeVisible();
  fireEvent.click(tabs()[1]);
  expect(doc()).toBe(before);
});

it('coalesces repeated Save for a draft while the native save sheet is open, including cancel', async () => {
  edit('draft');
  let finish!: (value: Awaited<ReturnType<typeof api.saveFile>>) => void;
  vi.mocked(api.saveFile).mockImplementationOnce(() => new Promise(done => { finish = done; }));
  act(() => {
    command(api.onMenuSaveFile);
    command(api.onMenuSaveFile);
    command(api.onMenuSaveAsFile);
  });
  await act(async () => { finish({ success: false, canceled: true }); });
  expect(api.saveFile).toHaveBeenCalledTimes(1);
  expect(doc()).toBe('draft');
});

it('uses the new path and newest edit for a pending save queued behind Save As', async () => {
  open('/tmp/a.md', 'one');
  edit('two');
  let resolve!: (value: Awaited<ReturnType<typeof api.saveFile>>) => void;
  vi.mocked(api.saveFile)
    .mockImplementationOnce(() => new Promise(done => { resolve = done; }))
    .mockResolvedValueOnce({ success: true, filePath: '/tmp/b.md' });
  act(() => { command(api.onMenuSaveAsFile); });
  edit('three');
  act(() => { command(api.onMenuSaveFile); });
  edit('four');
  act(() => { command(api.onMenuSaveFile); });
  await act(async () => { resolve({ success: true, filePath: '/tmp/b.md' }); });
  expect(api.saveFile).toHaveBeenCalledTimes(2);
  expect(api.saveFile).toHaveBeenLastCalledWith('four', '/tmp/b.md', 'b.md', 'two');
  expect(doc()).toBe('four');
  expect(tabs()[1]).toHaveTextContent('b.md');
});

it('navigates optional table borders, escaped pipes and empty cells, then adds exactly one new row', async () => {
  const source = '甲 | 乙\n:--|--:\nA\\|B | C\n| D |  |\n\n末尾';
  edit(source);
  const place = (anchor: number) => act(() => {
    view().dispatch({ selection: { anchor } });
    view().focus();
  });
  const tab = (shiftKey = false) => {
    fireEvent.keyDown(view().contentDOM, { key: 'Tab', code: 'Tab', shiftKey });
    const { from, to } = view().state.selection.main;
    return doc().slice(from, to);
  };
  place(0);
  expect(tab()).toBe('乙');
  expect(tab()).toBe('A\\|B');
  expect(tab()).toBe('C');
  expect(tab()).toBe('D');
  expect(tab(true)).toBe('C');
  tab();
  expect(tab()).toBe('');
  expect(doc()).toBe(source);
  tab();
  expect(doc()).toBe(source.replace('\n\n末尾', '\n|  |  |\n\n末尾'));
  expect(view().state.selection.main.from).toBe(doc().indexOf('|  |  |') + 2);
  expect(tab(true)).toBe('');
  expect(tab(true)).toBe('D');
});

it('edits a simple YAML property without overwriting a structured value or an external edit', async () => {
  edit('---\ntitle: 原稿 # 保留\nowner:\n  name: 整理\n---\n正文');
  expect(screen.queryByLabelText('编辑属性 owner')).toBeNull();
  fireEvent.click(screen.getByLabelText('编辑属性 title'));
  const input = screen.getByLabelText('属性值');
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: '草案: 1' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(doc()).toBe('---\ntitle: "草案: 1" # 保留\nowner:\n  name: 整理\n---\n正文');
  fireEvent.click(screen.getByLabelText('编辑属性 title'));
  edit('---\ntitle: 变化\n---\n正文');
  expect(screen.getByText('更新')).toBeDisabled();
  fireEvent.keyDown(screen.getByLabelText('属性值'), { key: 'Escape' });
  expect(screen.queryByLabelText('属性值')).toBeNull();
});

it('keeps a distant source selection anchored after an attribute edit and restores the previous value on undo', () => {
  const input = '---\ntitle: 原文\n---\n\n' + '正文内容\n'.repeat(90) + '最后一行';
  edit(input);
  act(() => { view().dispatch({ selection: { anchor: input.length - 4, head: input.length } }); });
  fireEvent.click(screen.getByLabelText('编辑属性 title'));
  const field = screen.getByLabelText('属性值');
  fireEvent.change(field, { target: { value: '📄 加长的名称' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  const range = view().state.selection.main;
  expect(doc().slice(range.from, range.to)).toBe('最后一行');
  expect(doc()).toContain('title: "📄 加长的名称"');
  fireEvent.keyDown(window, { key: 'z', metaKey: true });
  expect(doc()).toBe(input);
});

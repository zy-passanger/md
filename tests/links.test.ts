import { expect, it, vi } from 'vitest';
import { checkDocumentLinks, findBacklinksForFile, indexNotes, inspectMarkdown, matchHeading, resolveReference } from '../src/utils/links';
import { renderMarkdownDocument } from '../src/utils/markdown';
import { canInsertTableAt, spreadsheetMarkdown } from '../src/utils/spreadsheet';

const note = (path: string, content = '') => ({ id: path, name: path.split('/').at(-1)!, path, content });
const doc = note('/tmp/项目 #1/本文.md');
const folder = {
  path: '/tmp', name: 'tmp', expanded: true, files: ['/tmp/项目 #1/说明.md', '/tmp/项目 #1/子目录/设计.md',
    '/tmp/项目 #1/说明 2.md', '/tmp/项目 #1/新#1.md', '/tmp/其他/说明.md'].map(path => ({
      path, name: path.split('/').at(-1)!, relativePath: path.slice(5),
    })),
};
const api = {
  readFile: vi.fn(async () => ({ success: true, content: '## 章节 1\n\n## 章节 1' })),
  inspectPaths: vi.fn(async (paths: string[]) => paths.map(p => p.includes('丢失') ? 'missing' as const : 'file' as const)),
};

it('uses the exact preview heading allocator and skips links inside code and YAML', () => {
  const text = ['---', 'title: "[[空]]"', '---', '# A', '# A', '# A-1', '# A', '# constructor', '# toString',
    '', '`[[空]]`', '', '```md', '[missing](a.md)', '```', '', '前缀', '[[说明#章节 1|别名]]', '', '> ![x](img.png)'].join('\n');
  const outline = inspectMarkdown(text);
  expect(outline.headings).toEqual(renderMarkdownDocument(text, null).headings);
  expect(outline.headings.map(h => h.id)).toEqual(['a', 'a-1', 'a-1-1', 'a-2', 'constructor', 'tostring']);
  expect(outline.links).toEqual([{ kind: 'wiki', raw: '说明#章节 1', line: 17 }, { kind: 'image', raw: 'img.png', line: 19 }]);
  expect(matchHeading(outline.headings, 'a-1')?.line).toBe(4);
});

it('prefers nearby notes, qualifies duplicates and supports explicit paths', () => {
  const index = indexNotes([doc, note(folder.files[0].path)], [folder]);
  expect(index.notes.size).toBe(6);
  expect(index.candidates.map(c => c.target)).toContain('其他/说明');
  expect(resolveReference('wiki', '说明#章节 1', doc, index)).toMatchObject({ path: folder.files[0].path, fragment: '章节 1' });
  expect(resolveReference('wiki', '说明', note('/tmp/a.md'), index).issue).toContain('同名');
  expect(resolveReference('wiki', '其他/说明.md', doc, index).path).toBe('/tmp/其他/说明.md');
  expect(resolveReference('wiki', '新#1', doc, index).path).toBe('/tmp/项目 #1/新#1.md');
  expect(resolveReference('link', './新%231.md#%E6%A0%87%E9%A2%98', doc, index))
    .toMatchObject({ path: '/tmp/项目 #1/新#1.md', fragment: '标题' });
  expect(resolveReference('link', '../x.md', note('D:\\notes\\files\\a.md'), index).path).toBe('D:/notes/x.md');
  expect(resolveReference('link', 'file://host/x.md', doc, index).external).toBe(true);
  expect(resolveReference('link', '%FF.md', doc, index).issue).toBeTruthy();
  expect(resolveReference('image', 'a.png', note(''), index).issue).toContain('先保存');
});

it('checks local paths in batches, reads each heading target once, and never fetches external resources', async () => {
  const current = { ...doc, content: ['# 本文', '[[#本文]]', '[link](#本文)', '[[说明#章节 1|别名]]', '[[说明#章节-1-1]]',
    '[x](说明.md#找不到)', '![](丢失.png)', '[y](丢失.md)', '[URL](https://example.org)', '[[未知]]', '[URL](//example.org)',
    '[open](说明%202.md#内存标题)', '[mail](mailto:demo@example.org)', '`[[不存在]]`'].join('\n') };
  const files = [current, note(folder.files[2].path, '# 内存标题')];
  const result = await checkDocumentLinks(current, files, indexNotes(files, [folder]), api);
  expect(api.readFile).toHaveBeenCalledTimes(1);
  expect(api.readFile).toHaveBeenCalledWith('/tmp/项目 #1/说明.md');
  expect(api.inspectPaths).toHaveBeenCalledTimes(1);
  expect(api.inspectPaths.mock.calls[0][0]).toHaveLength(4);
  expect(result).toMatchObject({ local: 9, skipped: 3 });
  expect(result.issues.map(x => x.line)).toEqual([5, 6, 7, 9]);
});

it('includes heading links and ordinary Markdown backlinks but excludes examples', () => {
  const files = [doc, note('/tmp/项目 #1/第一.md', '`[[本文]]`\n\n[[本文#标题|别名]]'),
    note('/tmp/项目 #1/第二.md', '[详情](本文.md#标题)'), note('/tmp/第三.md', '    [[本文]]')];
  const result = findBacklinksForFile(doc, files, indexNotes(files, []));
  expect(result.map(x => [x.name, x.line])).toEqual([['第一.md', 2], ['第二.md', 0]]);
});

it('converts quoted spreadsheet ranges with multiline cells without treating them as HTML or Markdown', () => {
  const table = spreadsheetMarkdown('名称\t备注\t值\r\n"a""b"\t"a|b\r\nc"\t**bold**\r\n2\t"<script>1</script>"\t3\r\n')!;
  const root = document.createElement('div');
  root.innerHTML = renderMarkdownDocument(table, null).renderedHtml;
  expect(root.querySelectorAll('td')).toHaveLength(6);
  expect(root.querySelectorAll('td')[0].textContent).toBe('a"b');
  expect(root.querySelectorAll('td')[1].textContent).toBe('a|bc');
  expect(root.querySelectorAll('td')[1].querySelector('br')).toBeTruthy();
  expect(root.querySelectorAll('td')[2].textContent).toBe('**bold**');
  expect(root.querySelectorAll('td')[4].textContent).toBe('<script>1</script>');
  expect(root.querySelector('script,strong')).toBeNull();
});

it('leaves ragged tabs, ordinary lists, code, YAML and mid-line pastes unmodified', () => {
  for (const text of ['a\tb', 'a\tb\n1', 'a\tb\n"x\ty', 'a\nb', '\t\n\t', 'a\tb\nc\td\te']) {
    expect(spreadsheetMarkdown(text)).toBeNull();
  }
  for (const text of ['```ts\n', '~~~\n', '---\n', '    ', '正文']) {
    expect(canInsertTableAt(text, text.length, text.length)).toBe(false);
  }
  expect(canInsertTableAt('```\n```\n', 8, 8)).toBe(true);
  expect(canInsertTableAt('', 0, 0)).toBe(true);
});

it('handles paths and headings containing # and resolves relative wiki paths against the active file', () => {
  const files = [doc, note('/tmp/项目 #1/子目录/设计.md'), note('/tmp/其他/子目录/设计.md'), note('/tmp/项目 #1/新#1.md'),
    note('/tmp/其他/说明.md'), note('/tmp/其他/说明.mdx')];
  const index = indexNotes(files, []);
  for (const item of index.candidates) {
    expect(resolveReference('wiki', item.target, doc, index).path).toBe(item.path);
  }
  expect(resolveReference('wiki', '新#1#标题 #2', doc, index))
    .toMatchObject({ path: '/tmp/项目 #1/新#1.md', fragment: '标题 #2' });
  expect(resolveReference('wiki', './子目录/设计#标题', doc, index).path).toBe(files[1].path);
  expect(resolveReference('wiki', '../其他/子目录/设计#标题', doc, index).path).toBe(files[2].path);
  expect(resolveReference('wiki', '项目 #1/子目录/设计', doc, index).path).toBe(files[1].path);
  expect(resolveReference('wiki', '其他/说明.mdx', doc, index).path).toBe(files[5].path);
});

it('generates short unambiguous suggestions in large collections with repeated names', () => {
  const files = Array.from({ length: 6000 }, (_, i) => note('/notes/' + i + '/docs/README.md'));
  const { candidates } = indexNotes(files, []);
  expect(candidates).toHaveLength(files.length);
  expect(candidates[5999].target).toBe('5999/docs/README');
});

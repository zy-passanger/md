import { DOCUMENT_TEMPLATES } from '../src/utils/templates';
import { expect, it, vi } from 'vitest';
import { findAllSearchMatches, replaceMatches } from '../src/utils/richCopy';
import { parseDocumentFrontMatter, computeTaskProgress, serializeFrontMatterDocument } from '../src/utils/frontMatter';
import { rememberPreviewSource, serializePreviewDomToMarkdown } from '../src/utils/previewSerializer';
import { buildExportDocument, renderExportBody } from '../src/utils/exportDocument';
import {
  buildImageMarkdownPath, formatAlignedMarkdownTable, parseMarkdownTable, renderMarkdownDocument,
  tableToMarkdown, toggleTaskItemInContent,
} from '../src/utils/markdown';

const render = (text: string) => {
  const root = document.createElement('div');
  root.innerHTML = renderMarkdownDocument(text, null).renderedHtml;
  return root;
};

it('edits only the changed block, preserving comments, footnotes, tables, spacing and code', () => {
  const input = [
    '---', 'authors:', '  - name: A', '---', '', '# Original', '', '<!-- note -->', '',
    'normal  ', 'line[^note]', '', '', '~~~~markdown', '```', '', '', 'x   ', '~~~~', '',
    '| A | B |', '| :- | -: |', '| a\\|b | 1 |', '', '[^note]: one', '',
  ].join('\n');
  const root = render(input);
  rememberPreviewSource(root, input);
  root.querySelector('h1')!.textContent = '改过的标题';
  expect(serializePreviewDomToMarkdown(root, input)).toBe(input.replace('# Original', '# 改过的标题'));
  root.querySelector('p')!.prepend('新增');
  const second = serializePreviewDomToMarkdown(root, input);
  expect(second).toContain('line[^note]');
  expect(second).toContain('[^note]: one');
});

it('preserves YAML structure and quoted scalar values when adding tags', () => {
  const input = '---\ntitle: "a: b"\n# only a comment\nrefs:\n  - name: item\ntext: |\n  hello\n  world\ntags: [A]\n---\n\nbody';
  const fm = parseDocumentFrontMatter(input);
  expect(serializeFrontMatterDocument(fm.fields, ['A', 'B'], fm.body, fm)).toBe(input.replace('[A]', '[A, B]'));
});

it('updates rendered tasks, skipping front matter and fenced examples', () => {
  const input = ['---', 'tags:', '- [ ] yaml', '---', '', '````', '```', '- [ ] example', '````', '', '> - [ ] **quote**', '', '1. [x] done'].join('\n');
  expect(computeTaskProgress(input)).toEqual({ done: 1, total: 2, nextUncheckedLine: 11 });
  expect(toggleTaskItemInContent(input, 0, true)).toBe(input.replace('[ ] **quote**', '[x] **quote**'));
  expect(render(input).querySelector('.task-list-item strong')?.textContent).toBe('quote');
});

it('round-trips escaped pipes, cell line breaks, CJK text and alignment', () => {
  const text = '| 列 | 数量 |\n| :--- | ---: |\n| A\\|B<br />C | 2 |\n';
  const grid = parseMarkdownTable(text)!;
  expect(grid).toEqual([['列', '数量'], ['A|B\nC', '2']]);
  expect(tableToMarkdown(grid, text)).toBe(text);
  expect(parseMarkdownTable(formatAlignedMarkdownTable(text)!)).toEqual(grid);
});

it('replaces all matches above the former 2,000 limit and interprets regex captures only in regex mode', () => {
  const long = 'ab '.repeat(6000);
  const matches = findAllSearchMatches(long, 'ab').matches;
  expect(matches).toHaveLength(6000);
  expect(replaceMatches(long, 'ab', '$1', matches, {})).toBe('$1 '.repeat(6000));
  const opts = { useRegex: true };
  const regex = '(?<=id=)(?<number>\\d+)';
  const text = 'id=7 id=10';
  const list = findAllSearchMatches(text, regex, opts).matches;
  expect(replaceMatches(text, regex, 'v$1', list, opts, 1)).toBe('id=7 id=v10');
  expect(replaceMatches(text, regex, 'v$<number>', list, opts)).toBe('id=v7 id=v10');
  expect(findAllSearchMatches(text, '[', opts).error).not.toBe('');
});

it('encodes special characters in local image paths without double encoding', () => {
  const doc = '/tmp/My #1/笔记.md';
  const img = '/tmp/My #1/test (file)#a.png';
  const relative = buildImageMarkdownPath(img, doc);
  expect(relative).toBe('test%20%28file%29%23a.png');
  const html = renderMarkdownDocument('![photo](' + relative + ')', doc).renderedHtml;
  expect(html).toContain('file:///tmp/My%20%231/' + relative);
  expect(render('![photo](' + buildImageMarkdownPath(img, null) + ')').querySelector('img')).toBeTruthy();
});

it('renders adjacent display formulas and exports standalone MathML, static task states and escaped titles', async () => {
  const source = '$$x=1$$\n\n$$\ny=2\n$$\n\n- [x] done\n\n```js\nfoo()\n```';
  const body = await renderExportBody(source, null, async () => { throw Error('unexpected diagram'); });
  const exported = new DOMParser().parseFromString(buildExportDocument(body, '<test>&.md', 'apple'), 'text/html');
  expect(exported.title).toBe('<test>&.md');
  expect(exported.querySelectorAll('math')).toHaveLength(2);
  expect(exported.querySelector('button,input,select,.katex-pending')).toBeNull();
  expect(exported.querySelector('table.export-code-table td')?.textContent).toContain('foo()');
  expect(exported.body.textContent).toContain('☑');
});

it('keeps the other cells intact, including pasted literals and reference links', () => {
  const input = [
    '| 名称 | 备注 | 数量 |',
    '| :--- | --- | ---: |',
    '| [旧名][ref] | 甲\\|乙<br />丙 | 1 |',
    '| \\*\\*字面\\*\\* | &lt;td&gt; | 2 |', '',
    '[ref]: ../x.md "Notes"', '',
  ].join('\n');
  const root = render(input);
  rememberPreviewSource(root, input);
  const cell = root.querySelectorAll('td')[2];
  cell.textContent = '12';
  expect(serializePreviewDomToMarkdown(root, input)).toBe(input.replace(' 1 |', ' 12 |'));
  cell.replaceChildren('x|y', document.createElement('br'), '<i>**1**</i>');
  const saved = serializePreviewDomToMarkdown(root, input);
  const next = render(saved).querySelectorAll('td');
  expect(next).toHaveLength(6);
  expect(next[2].textContent).toBe('x|y<i>**1**</i>');
  expect(next[2].querySelector('br')).toBeTruthy();
  expect(next[2].querySelector('i,strong')).toBeNull();
});

it('retains comments and definitions on insert, delete and reorder, and does not double soft breaks', () => {
  const input = '# 第一行\n正文\n第二行\n\n<!-- 保留 -->\n\n# 结尾\n\n[n]: ./file.md\n';
  const root = render(input);
  rememberPreviewSource(root, input);
  root.querySelector('p')!.prepend('追加');
  expect(serializePreviewDomToMarkdown(root, input)).toBe(input.replace('正文', '追加正文'));
  const inserted = document.createElement('p');
  inserted.textContent = '新段落';
  root.querySelector('p')!.before(inserted);
  const changed = serializePreviewDomToMarkdown(root, input);
  expect(changed).toContain('新段落\n\n追加正文\n第二行');
  expect(render(changed).querySelectorAll('p')).toHaveLength(2);
  inserted.remove();
  const first = root.querySelector('h1')!;
  root.append(first);
  const reordered = serializePreviewDomToMarkdown(root, input);
  expect(reordered).toContain('<!-- 保留 -->');
  expect(reordered.indexOf('第一行')).toBeGreaterThan(reordered.indexOf('结尾'));
  first.remove();
  expect(serializePreviewDomToMarkdown(root, input)).toContain('第二行\n\n<!-- 保留 -->\n\n# 结尾\n\n[n]: ./file.md');
  const hidden = '---\ntitle: 隐藏\n---\n\n[ref]: ./a.md';
  const empty = render(hidden);
  rememberPreviewSource(empty, hidden);
  empty.append(inserted);
  expect(serializePreviewDomToMarkdown(empty, hidden)).toBe(hidden + '\n\n新段落');
});

it('updates indented code blocks while protecting unrelated Markdown', () => {
  const input = '    const x = 1;\n\n# Test\n';
  const root = render(input);
  rememberPreviewSource(root, input);
  root.querySelector('code')!.textContent = 'const x = 2;\n';
  const next = serializePreviewDomToMarkdown(root, input);
  expect(next).toContain('const x = 2;');
  expect(next).not.toContain('const x = 1;');
  expect(next).toContain('# Test');
});

it('loads the built-in Prism grammars with syntax colors and exact source text', () => {
  for (const [lang, code, token] of [
    ['html', '<main>文字</main>', '.token.tag'], ['css', 'a { color: inherit }', '.token.property'],
    ['js', 'const note = "内容"', '.token.keyword'], ['ts', 'let a: string', '.token.keyword'],
  ]) {
    const block = render(['```' + lang, code, '```'].join('\n')).querySelector('pre code')!;
    expect(block.textContent?.trim()).toBe(code);
    expect(block.querySelector(token)).toBeTruthy();
  }
});

it('uses the local date at creation for template titles and names even across midnight', () => {
  vi.useFakeTimers();
  try {
    for (const [day, hour, date] of [[30, 23, '2030-06-30'], [31, 0, '2030-07-01']] as const) {
      vi.setSystemTime(new Date(2030, 5, day, hour, hour ? 59 : 1));
      for (const item of DOCUMENT_TEMPLATES.filter(t => ['meeting-notes', 'weekly-report', 'runbook'].includes(t.id))) {
        expect(item.fileName).toContain(date);
        expect(item.buildContent()).toContain(date);
      }
    }
  } finally { vi.useRealTimers(); }
});

it('scopes cached diagram references without modifying the displayed labels or CSS colors', async () => {
  const { uniqueDiagramSvg } = await import('../src/utils/diagramSvg');
  const svg = '<svg id="root" aria-labelledby="abc"><title id="abc">#root</title>' +
    '<style>#root .line{marker-end:url("#tip");fill:#abc}</style><marker id="tip"/>' +
    '<path id="line" marker-end="url(#tip)"/><use href="#line"/><use xlink:href="#abc"/></svg>';
  const host = document.createElement('div');
  host.innerHTML = uniqueDiagramSvg(svg) + uniqueDiagramSvg(svg);
  expect(new Set(Array.from(host.querySelectorAll('[id]'), n => n.id))).toHaveLength(8);
  for (const copy of host.querySelectorAll('svg')) {
    expect(copy.getAttribute('aria-labelledby')).toBe(copy.querySelector('title')!.id);
    expect(copy.querySelector('title')!.textContent).toBe('#root');
    const url = 'url(#' + copy.querySelector('marker')!.id + ')';
    expect(copy.querySelector('style')!.textContent).toBe('#' + copy.id + ' .line{marker-end:' + url + ';fill:#abc}');
    expect(copy.querySelector('path')!.getAttribute('marker-end')).toBe(url);
    expect(copy.querySelector('use')!.getAttribute('href')).toBe('#' + copy.querySelector('path')!.id);
    expect(copy.querySelectorAll('use')[1].getAttribute('xlink:href')).toBe('#' + copy.querySelector('title')!.id);
  }
});

it('shares nested task locations between rendered lists and progress, excluding indented code and HTML', () => {
  const source = ['    - [ ] indented code', '', '<pre>', '- [x] html', '</pre>', '',
    '1. [ ] item', '    - [X] nested', '    - [ ]\ttab', '', '> - [x] quoted'].join('\n');
  const result = renderMarkdownDocument(source, null);
  expect(result.tasks.map(t => t.line)).toEqual([6, 7, 8, 10]);
  expect(computeTaskProgress(source)).toEqual({ total: 4, done: 2, nextUncheckedLine: 7 });
  expect(computeTaskProgress(result.tasks)).toEqual(computeTaskProgress(source));
  expect(render(source).querySelectorAll('input:checked')).toHaveLength(2);
  expect(toggleTaskItemInContent(source, 0, true)).toBe(source.replace('[ ] item', '[x] item'));
  expect(toggleTaskItemInContent(source, 1, false)).toBe(source.replace('[X] nested', '[ ] nested'));
});

it('retains literal YAML dates, quoted commas, escaped quotes and interleaved comments when editing tags', () => {
  const text = ['---', 'date: 2026-12-29', 'title: "文档 #1" # 标记', 'tags:', '  - "一个,标签"',
    '  # 说明', "  - 'it''s'", 'list:', '  - 测试', '---', '内容'].join('\n');
  const parsed = parseDocumentFrontMatter(text);
  expect(parsed.tags).toEqual(['一个,标签', "it's"]);
  expect(render(text).querySelector('.front-matter')!.textContent).toContain('2026-12-29');
  expect(parsed.fields.title).toBe('文档 #1');
  const updated = serializeFrontMatterDocument({ ...parsed.fields, title: '计划' }, [...parsed.tags, '第三个'], parsed.body, parsed);
  expect(updated).toContain('title: 计划 # 标记');
  expect(updated).toContain('  # 说明\nlist:\n  - 测试');
  expect(parseDocumentFrontMatter(updated).tags).toEqual(['一个,标签', "it's", '第三个']);
  expect(render('---\nloop: &a [*a]\n---\n正文').querySelector('.front-matter')!.textContent).toContain('…');
});

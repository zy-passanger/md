import { expect, it } from 'vitest';
import { convertHtmlToMarkdown, shouldConvertHtmlClipboard } from '../src/utils/htmlToMarkdown';
import { renderMarkdownDocument } from '../src/utils/markdown';
import { serializePreviewDomToMarkdown } from '../src/utils/previewSerializer';

function render(source: string) {
  const node = document.createElement('div');
  node.innerHTML = renderMarkdownDocument(source, null).renderedHtml;
  return node;
}

it('preserves blank lines, leading and trailing spaces, and nested fences copied from rich text', () => {
  const source = '\n  given    \n\n\n```js\nconst x = 5;\n```\n\n';
  const markdown = convertHtmlToMarkdown('<div>演示</div><pre><code class="language-markdown">' + source + '</code></pre><p>结束</p>');
  expect(markdown).toBe('演示\n\n````markdown\n' + source + '````\n\n结束');
  const root = render(markdown);
  expect(root.querySelectorAll('pre')).toHaveLength(1);
  expect(root.querySelector('pre code')?.textContent).toBe(source);
  expect(serializePreviewDomToMarkdown(root, '')).toBe(markdown + '\n');
});

it('keeps inline code delimiters and meaningful boundary spaces inside pasted text', () => {
  const values = ['`code`', 'a`b', ' with spaces ', '    ', 'a``b'];
  const root = render(convertHtmlToMarkdown(values.map(text => '<code>' + text + '</code>').join(' / ')));
  expect([...root.querySelectorAll('code')].map(el => el.textContent)).toEqual(values);
});

it('preserves literal cell contents, rich text, breaks, alignment and link targets in clipboard tables', () => {
  const md = convertHtmlToMarkdown('<table><tr><th style="text-align:right">名称</th><th>备注</th></tr>' +
    '<tr><td>**文本**|A<br>B</td><td><b>说明</b><a href="notes/示例 (1).md" title="打开">项目</a></td></tr></table>');
  expect(md).toContain('| ---: | --- |');
  expect(md).toContain('**说明**[项目](notes/示例%20%281%29.md "打开")');
  const root = render(md);
  expect(root.querySelector('td')?.textContent?.replace(/\n/g, '')).toBe('**文本**|AB');
  expect(root.querySelector('td br')).toBeTruthy();
  expect(root.querySelectorAll('td')).toHaveLength(2);
});

it('preserves ordered nesting, checkbox state and wording without trusting editor markup in pasted HTML', () => {
  const html = '<meta charset="UTF-8"><style>.note{ color: red }</style><p>Project<span style="font-weight:700"> 123 </span>name</p>' +
    '<ol start="10"><li>父项<ul><li><label><input type="checkbox" checked>子项</label></li></ul></li><li>尾项</li></ol>' +
    '<p class="code-block-actions" data-inline-toc="true">保留<a href="JAVASCRIPT:noop()">文字</a></p>' +
    '<img src="data:image/gif;base64,R0lGODlhAQABAAAAA"><script>skip()</script>';
  const md = convertHtmlToMarkdown(html);
  expect(md).toContain('Project **123** name');
  expect(md).toContain('保留文字');
  expect(md).not.toMatch(/skip|red|noop|base64|\[toc\]/);
  const root = render(md);
  expect(root.querySelector('ol')?.getAttribute('start')).toBe('10');
  expect(root.querySelector<HTMLInputElement>('ol > li ul input')?.checked).toBe(true);
});

it('preserves existing Markdown and refuses to rewrite source code copied with highlighting', () => {
  expect(shouldConvertHtmlClipboard('<div class="cm-line"><span>content</span></div>', 'content')).toBe(false);
  expect(shouldConvertHtmlClipboard('<h2>Title</h2>', '## Title')).toBe(false);
  expect(shouldConvertHtmlClipboard('<pre><code class="language-js">let a = 1</code></pre>', 'let a = 1')).toBe(true);
});

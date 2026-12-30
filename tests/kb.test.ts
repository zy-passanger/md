import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalKnowledgeBase, parseFrontMatterAndMeta, replaceMarkdownSection, splitMarkdownChunks } from '../electron/kb.js';

let dir: string;
let kb: InstanceType<typeof LocalKnowledgeBase>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kb-test-'));
  kb = new LocalKnowledgeBase(join(dir, 'index.db'));
});
afterEach(async () => {
  kb.close();
  await rm(dir, { recursive: true, force: true });
});

const save = (name: string, content: string) => kb.upsertDocument({ filePath: join(dir, name), content });

it('does not index fragments, inline code, comments, quoted fences, hidden examples or YAML as hashtags', () => {
  const source = [
    '---', 'title: "工作: 计划" # 注释', 'tags: ["项目,计划", "笔记", 资料]', '---',
    '~~~~markdown', '~~~', '# 示例', '#隐藏 [[无效]]', '~~~~', '',
    '> ```js', '> #代码', '> ```', '', '    #缩进', '<!--', '#注释', '-->', '',
    '# 文档', '[待办](#待办) `#示例 [[示例]]` #已完成 #fff', '[[另一篇#章节|标签]] [[#文档]]',
  ].join('\n');
  expect(parseFrontMatterAndMeta(source, '默认')).toMatchObject({
    title: '工作: 计划', tags: ['项目,计划', '笔记', '资料', '已完成'], links: ['另一篇#章节'],
  });
  expect(splitMarkdownChunks(source, '默认').map(c => c.heading)).toEqual(['默认', '文档']);
  expect(replaceMarkdownSection(source, '示例', '新内容')).toBeNull();
  expect(parseFrontMatterAndMeta('---\ntags:\n  - "#专题"\n  - 记录\n---\n# 内容 ###', '标题'))
    .toMatchObject({ title: '内容', tags: ['专题', '记录'] });
});

it('finds the correct source line after many overlapping chunks, preserving astral characters', () => {
  const lines = Array.from({ length: 500 }, (_, i) => '项目计划 · ' + i + ' 📝 '.repeat(5));
  lines[410] += '小节定位';
  const input = ['## 标题', ...lines].join('\n');
  const chunks = splitMarkdownChunks(input, '新文档');
  expect(chunks.length).toBeGreaterThan(4);
  expect(chunks.every(ch => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(ch.content))).toBe(true);
  save('长文.md', input);
  const hits = kb.search({ query: '小节定位' });
  expect(hits.length).toBeGreaterThan(0);
  expect(hits.every(hit => hit.lineNumber === 412)).toBe(true);
});

it('treats literal wildcards and folder boundaries consistently in both search modes', () => {
  for (const sub of ['A_1%', 'A_1%备份', 'Ab1', 'A_1%/笔记']) save(sub + '/测试.md', '内容 检索文字');
  save('B/百分比.md', '只有这里有 75% 和下划线 _');
  const folder = join(dir, 'A_1%');
  expect(kb.listDocuments({ folder })).toHaveLength(2);
  for (const query of ['检索', '检索文字']) expect(kb.search({ query, folder })).toHaveLength(2);
  for (const query of ['%', '_']) expect(kb.search({ query }).map(h => h.name)).toEqual(['百分比.md']);
});

it('resolves qualified names, literal #, same-folder notes and heading links consistently in the graph and backlinks', () => {
  save('甲/记录.md', '[[说明#原文|别名]] [[../乙/说明.md#详情]] [[新#1#标题]]');
  save('乙/记录.md', '[[说明]]');
  save('甲/说明.md', '# 原文');
  save('乙/说明.md', '# 详情');
  save('甲/新#1.md', '# 标题');
  save('丙/尝试.md', '[[说明]]');
  const incoming = (name: string) => kb.getBacklinks(join(dir, name)).incoming.map(n => n.path).sort();
  expect(incoming('甲/说明.md')).toEqual([join(dir, '甲/记录.md')]);
  expect(incoming('甲/新#1.md')).toEqual([join(dir, '甲/记录.md')]);
  expect(incoming('乙/说明.md')).toEqual([join(dir, '甲/记录.md'), join(dir, '乙/记录.md')].sort());
  expect(kb.getGraphData().edges).toHaveLength(4);
});

it('reuses the original embedding and relocates its line after a different section changes', async () => {
  const name = '更新.md';
  const unchanged = '\n\n## 不变\n不变的正文';
  save(name, '# 标题\n旧内容' + unchanged);
  const db = kb.open();
  kb.embedText = async () => new Float32Array([1, 2]);
  const config = { enabled: true, endpoint: 'unused', model: 'local-fixture' };
  expect((await kb.indexEmbeddings(config)).embeddedCount).toBe(2);
  save(name, '# 标题\n本节\n新内容' + unchanged);
  expect(kb.search({ query: '旧内容' })).toHaveLength(0);
  expect(kb.search({ query: '不变的正文' })[0].lineNumber).toBe(6);
  expect(db.prepare('SELECT count(*) AS n FROM chunk_embeddings').get().n).toBe(1);
  expect((await kb.indexEmbeddings(config)).embeddedCount).toBe(1);
  kb.removeDocument(join(dir, name));
  expect(db.prepare('SELECT count(*) AS n FROM chunks_fts').get().n).toBe(0);
  expect(db.prepare('SELECT count(*) AS n FROM chunk_embeddings').get().n).toBe(0);
});

it('upgrades a previous index in place and skips unchanged files on subsequent scans', async () => {
  const path = join(dir, '迁移.md');
  await writeFile(path, '# 标题\n#专题 [段落](#锚点)');
  await kb.indexFileFromDisk(path);
  const db = kb.open();
  db.exec('ALTER TABLE documents DROP COLUMN index_revision');
  db.exec('DELETE FROM doc_tags');
  kb.close();
  expect(await kb.indexFileFromDisk(path)).toBe(true);
  expect(kb.listTags().map(t => t.tag)).toEqual(['专题']);
  expect(await kb.indexFileFromDisk(path)).toBe(false);
});

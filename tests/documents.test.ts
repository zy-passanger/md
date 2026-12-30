import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, stat, readdir, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { hydrateDocument, saveDocument } from '../electron/documents.js';

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'md-test-'));
  file = join(dir, '中文 note.md');
});
afterEach(async () => rm(dir, { recursive: true, force: true }));

it('restores unsaved text separately from its original disk baseline and surfaces conflicts', async () => {
  await writeFile(file, 'new disk');
  expect(await hydrateDocument({ path: file, content: 'draft', diskBaseline: 'old' })).toMatchObject({
    content: 'draft', diskBaseline: 'old', conflict: 'new disk',
  });
  expect(await hydrateDocument({ path: file })).toEqual({ path: file, content: 'new disk' });
  expect(await hydrateDocument({ path: file, content: 'new disk', diskBaseline: 'old' })).toEqual({ path: file, content: 'new disk' });
  expect(await hydrateDocument({ path: file, content: 'legacy' })).toMatchObject({ content: 'legacy', conflict: 'new disk' });
});

it('does not silently recreate a missing file or overwrite a newer disk edit', async () => {
  expect(await hydrateDocument({ path: file, name: '文档', content: 'recoverable' })).toMatchObject({ path: '', content: 'recoverable', missingPath: file });
  await expect(saveDocument(file, 'local', 'original')).rejects.toMatchObject({ code: 'ENOENT' });
  await writeFile(file, 'external');
  expect(await saveDocument(file, 'local', 'original')).toMatchObject({ success: false, conflict: 'external' });
  expect(await readFile(file, 'utf8')).toBe('external');
});

it('serializes concurrent writes and keeps UTF-8 BOM, line endings, permissions and symlinks', async () => {
  await writeFile(file, '\ufeffa\r\nb', { mode: 0o600 });
  const link = join(dir, 'linked.md');
  await symlink(file, link);
  const results = await Promise.all([saveDocument(link, 'b\nc', 'a\nb'), saveDocument(link, 'stale', 'a\nb')]);
  expect(results[0].success).toBe(true);
  expect(results[1].conflict).toBe('b\nc');
  expect(await readFile(file, 'utf8')).toBe('\ufeffb\r\nc');
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect((await readdir(dir)).length).toBe(2);
});

it('protects references from other sessions, closed notes, versions, templates and detached drafts', async () => {
  const { mkdir } = await import('node:fs/promises');
  const { unusedDraftImages } = await import('../electron/documents.js');
  for (const folder of ['pasted-assets', 'versions', 'templates', 'window-drafts/0', 'projects/nested']) {
    await mkdir(join(dir, folder), { recursive: true });
  }
  const names = Array.from({ length: 11 }, (_, i) => 'img-' + String(i).padStart(10, '0') + '.png');
  for (const name of [...names, 'unrelated.png']) await writeFile(join(dir, 'pasted-assets', name), 'dummy');
  await writeFile(file, ' '.repeat(65530) + names[1]);
  await writeFile(join(dir, 'session-store-1.json'), JSON.stringify({
    openFiles: [{ path: file }], trashItems: [{ file: { content: names[2] } }],
    closedTabs: [{ content: names[3] }], projects: [{ directoryPath: join(dir, 'projects') }],
  }));
  await writeFile(join(dir, 'versions', 'previous.json'), names[4]);
  await writeFile(join(dir, 'templates', 'template.json'), names[5]);
  await writeFile(join(dir, 'window-drafts', '0', 'draft.json'), names[6]);
  await writeFile(join(dir, 'projects/nested', 'doc.md'), names[7]);
  const utf16 = (name: string) => Buffer.from('\ufeff' + ' '.repeat(32762) + name, 'utf16le');
  await writeFile(join(dir, 'projects/nested', 'le.md'), utf16(names[9]));
  await writeFile(join(dir, 'projects/nested', 'be.md'), utf16(names[10]).swap16());
  const unused = await unusedDraftImages({ data: dir, activeContents: [names[0]] });
  expect(unused).toMatchObject([{ location: join(dir, 'pasted-assets', names[8]), size: 5 }]);
  await expect(unusedDraftImages({ data: dir, roots: [join(dir, 'disconnected')] })).rejects.toMatchObject({ code: 'ENOENT' });
});

it('preserves unparseable stores byte-for-byte and does not replace inaccessible files', async () => {
  const { readWorkspace } = await import('../electron/documents.js');
  const store = join(dir, 'session-store.json');
  expect(await readWorkspace(store)).toBeNull();
  const broken = '{"openFiles":[{"content":"未写完的原稿"';
  await writeFile(store, broken);
  expect((await readWorkspace(store)).sessionWarning).toContain('已保留原文件');
  const archived = (await readdir(dir)).filter(name => name.includes('.invalid-'));
  expect(archived).toHaveLength(1);
  expect(await readFile(join(dir, archived[0]), 'utf8')).toBe(broken);
  await writeFile(store, JSON.stringify({ openFiles: [], content: '下一份' }));
  expect((await readWorkspace(store)).content).toBe('下一份');
  await expect(readWorkspace(dir)).rejects.toMatchObject({ code: 'EISDIR' });
});

it('preserves UTF-16 byte order, native line endings and emoji while rejecting corrupt text', async () => {
  const { readDocument } = await import('../electron/documents.js');
  for (const bigEndian of [true, false]) {
    const encode = (body: string) => {
      const bytes = Buffer.from('\ufeff' + body, 'utf16le');
      return bigEndian ? bytes.swap16() : bytes;
    };
    await writeFile(file, encode('文档\r\n✨'));
    expect(await readDocument(file)).toBe('文档\n✨');
    expect((await saveDocument(file, '变更\n📝', '文档\n✨')).success).toBe(true);
    expect(await readFile(file)).toEqual(encode('变更\r\n📝'));
  }
  await writeFile(file, 'one\rtwo');
  await saveDocument(file, 'A\nB', 'one\ntwo');
  expect(await readFile(file, 'utf8')).toBe('A\rB');
  for (const bad of [Buffer.from([0xf8, 0xff, 0x81]), Buffer.from('one\0two'), Buffer.from([0xff, 0xfe, 0x01])]) {
    await writeFile(file, bad);
    await expect(readDocument(file)).rejects.toThrow();
    await expect(saveDocument(file, 'x', undefined)).rejects.toThrow();
    expect(await readFile(file)).toEqual(bad);
  }
});

it('moves the matching image folder and updates only actual Markdown destinations, keeping the file encoding', async () => {
  const { mkdir } = await import('node:fs/promises');
  const { moveDocument, readDocument } = await import('../electron/documents.js');
  const sub = join(dir, '另一组');
  const next = join(sub, '笔记 #1(稿).md');
  const old = join(dir, '中文 note.assets');
  for (const d of [sub, old, join(dir, 'assets')]) await mkdir(d);
  await writeFile(join(old, 'a.png'), 'original');
  const image = '![图](./中文%20note.assets/a.png)';
  const encoded = '![另一张](%E4%B8%AD%E6%96%87%20note.assets/b.png)';
  const example = ['~~~md', image, '~~~', '`' + image + '`', '尾声'].join('\n');
  const input = [image, encoded, '![共享](assets/c.png)', example].join('\n');
  await writeFile(file, '\ufeff' + input.replaceAll('\n', '\r\n'));
  await expect(moveDocument(file, next, '过期文本')).rejects.toThrow(/磁盘/);
  expect(await readDocument(file)).toBe(input);
  const result = await moveDocument(file, next, input);
  const prefix = '笔记%20%231%28稿%29.assets/';
  const output = ['![图](' + prefix + 'a.png)', '![另一张](' + prefix + 'b.png)', '![共享](../assets/c.png)', example].join('\n');
  expect(result.updatedContent).toBe(output);
  expect(await readFile(next, 'utf8')).toBe('\ufeff' + output.replaceAll('\n', '\r\n'));
  expect(await readFile(join(sub, '笔记 #1(稿).assets', 'a.png'), 'utf8')).toBe('original');
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('keeps unrelated attachments on directory collisions and refuses to clobber other documents', async () => {
  const { mkdir } = await import('node:fs/promises');
  const { moveDocument } = await import('../electron/documents.js');
  const other = join(dir, 'other');
  const destination = join(other, '同名.md');
  const original = join(dir, '中文 note.assets');
  const existing = join(other, '同名.assets');
  await mkdir(original);
  await mkdir(existing, {recursive:true});
  await writeFile(join(original, 'a.png'), 'original');
  await writeFile(join(existing, 'a.png'), 'unrelated');
  await writeFile(file, '![图](中文%20note.assets/a.png)');
  await moveDocument(file, destination);
  expect(decodeURIComponent(await readFile(destination, 'utf8'))).toBe('![图](../中文 note.assets/a.png)');
  expect(await readFile(join(existing, 'a.png'), 'utf8')).toBe('unrelated');
  expect(await readFile(join(original, 'a.png'), 'utf8')).toBe('original');
  await writeFile(file, 'another');
  await expect(moveDocument(file, destination)).rejects.toThrow(/目标文件已存在/);
  expect(await readFile(file, 'utf8')).toBe('another');
});

it('serializes writes across real paths, symlinks and hard links without losing an edit', async () => {
  const { link } = await import('node:fs/promises');
  const soft = join(dir, 'symlink.md');
  const hard = join(dir, 'hardlink.md');
  await writeFile(file, 'old');
  await symlink(file, soft);
  for (const names of [[file, soft], [hard, file, soft]]) {
    if (names.includes(hard)) await link(file, hard);
    await writeFile(file, 'old');
    const updates = names.map((name, i) => saveDocument(name, 'edit' + i, 'old'));
    const results = await Promise.all(updates);
    const disk = await readFile(file, 'utf8');
    expect(results.filter(result => result.success)).toHaveLength(1);
    expect(disk).toBe('edit' + results.findIndex(result => result.success));
    for (const result of results.filter(result => !result.success)) expect(result.conflict).toBe(disk);
    for (const name of names) expect(await readFile(name, 'utf8')).toBe(disk);
  }
});

it('keeps dangling symlinks intact when saving to a missing target', async () => {
  const { readlink } = await import('node:fs/promises');
  const dangling = join(dir, 'missing.md');
  await symlink(file, dangling);
  await expect(saveDocument(dangling, 'new', undefined)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readlink(dangling)).toBe(file);
});

it.runIf(process.platform === 'darwin')('preserves macOS metadata and creation date on atomic saves', async () => {
  const { execFileSync } = await import('node:child_process');
  const key = 'org.mdeditor.qa';
  await writeFile(file, 'old');
  execFileSync('/usr/bin/xattr', ['-w', key, 'tag', file]);
  const original = await stat(file);
  expect((await saveDocument(file, 'new', 'old')).success).toBe(true);
  const saved = await stat(file);
  expect(execFileSync('/usr/bin/xattr', ['-p', key, file], { encoding: 'utf8' }).trim()).toBe('tag');
  expect(saved.birthtimeMs).toBe(original.birthtimeMs);
  expect(saved.ino).not.toBe(original.ino);
  expect(await readdir(dir)).toHaveLength(1);
});


it('rebases relative images, references and chapter links when saving into a new folder', async () => {
  const { relocateLinks } = await import('../electron/documents.js');
  const from = join(dir, '笔记 #1(稿)');
  const to = join(dir, '新目录');
  const image = '![图](图像/样例(1).png "说明")';
  const prefix = '../笔记%20%231%28稿%29/';
  const protectedLines = [
    '---', 'title: "' + image + '"', '---', '',
    '`' + image + '`', '<!-- ' + image + ' -->', '    ' + image, '',
    '> ```md', '> ' + image, '> ```', '~~~', image, '~~~', '',
    '[页面](https://example.org/a.png) [本节](#小结) ![绝对](/fixed/a.png) [[笔记]]',
  ].join('\n');
  const original = protectedLines + '\n' + image + ' [参考](./a.md#总结) [公共](../shared.md)\n[图片]: <photo one.png> "标题"';
  const revised = protectedLines + '\n![图](' + prefix + '图像/样例(1).png "说明") [参考](' + prefix +
    'a.md#总结) [公共](../shared.md)\n[图片]: <' + prefix + 'photo one.png> "标题"';
  expect(relocateLinks(original, from, to)).toBe(revised);
  expect(relocateLinks(original, from, from)).toBe(original);
});

it('rewrites only actual destinations, preserving identical example URIs and link titles', async () => {
  const { mapDestinations } = await import('../electron/documents.js');
  const uri = 'file:///example/pasted-assets/img-1234567890.png';
  const example = '![图](' + uri + ')';
  const sample = [uri, '`' + example + '`', '~~~md', example, '~~~', 'a <!-- ' + example + ' --> b'].join('\n');
  const content = sample + '\n' + example + ' ![图](' + uri + ' "' + uri + '")';
  expect(mapDestinations(content, () => 'local.png')).toBe(sample + '\n![图](local.png) ![图](local.png "' + uri + '")');
});

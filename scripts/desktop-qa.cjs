const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');

const target = process.env.QA_TARGET || path.resolve(__dirname, '..');
const executablePath = process.env.QA_EXE || require('electron');
const screenshots = process.env.QA_SCREENSHOTS;
const benchmark = process.argv.includes('--bench');

function fixture(dir) {
  const names = ['系统选型方案', '开发环境配置', '项目设计与约定', '数据迁移流程', '接口字段说明', '开发计划', '设计记录', '每周总结', '服务配置手册', '上线步骤', '学习'];
  const groups = ['系统与环境', '项目设计', '开发计划', '工作记录', '学习笔记'];
  const text = ['```json', '{"project":"md-editor","tools":["local","preview"]}', '```', '',
    '| 列 1 | 列 2 | 列 3 |', '| --- | --- | --- |', '| 内容 1 | 内容 2 | 内容 3 |', '| 内容 4 | 内容 5 | 内容 6 |', ''].join('\n');
  const openFiles = names.map((name, i) => {
    const file = path.join(dir, name + '.md');
    fs.writeFileSync(file, i === names.length - 1 ? text : '# ' + name + '\n\n文档 ' + i);
    return { id: 'note-' + i, name: path.basename(file), path: file };
  });
  const projects = groups.map((name, i) => ({
    id: 'group-' + i, name, expanded: ![2, 3].includes(i),
    fileIds: openFiles.slice([0, 3, 6, 8, 10][i], [3, 6, 8, 10, 11][i]).map(f => f.id),
  }));
  const session = { openFiles, activeFileIndex: 10, currentFilePath: openFiles[10].path,
    viewMode: 'split', theme: 'sepia', showTOC: false, fontSize: 14, projects,
    sidebarWidth: 248, splitPaneRatio: 0.44921875, openedFileHistory: [], mountedFolders: [] };
  fs.writeFileSync(path.join(dir, 'session-store.json'), JSON.stringify(session));
  fs.writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify({
    defaultLibraryDir: dir, autosaveEnabled: !benchmark, autosaveDelayMs: 220, showLineNumbers: false,
  }));
  return session;
}

async function launch(dir, paths = []) {
  const started = performance.now();
  const app = await electron.launch({ executablePath, timeout: 30000,
    args: [...(process.env.QA_EXE ? [] : [target]), '--user-data-dir=' + dir, ...paths] });
  try {
    const profile = await app.evaluate(({ app }) => {
      app.addRecentDocument = () => {};
      return app.getPath('userData');
    });
    assert.equal(fs.realpathSync(profile), fs.realpathSync(dir));
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') failures.push(msg.text().slice(0, 350)); });
    const id = name => page.getByTestId(name);
    const command = (name, payload) => app.evaluate(({ BrowserWindow }, args) =>
      BrowserWindow.getAllWindows().find(w => w.isVisible()).webContents.send(...args), [name, payload]);
    const size = async (w, h) => {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h]);
      await page.waitForTimeout(180);
    };
    const shot = async name => {
      if (!screenshots) return;
      fs.mkdirSync(screenshots, { recursive: true });
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(screenshots, name + '.png'), scale: 'css' });
    };
    await page.locator('.app.sepia .cm-content').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.file-tab').length >= 11);
    const ready = Math.round(performance.now() - started);
    const close = async () => {
      await app.close();
      assert.deepEqual(failures, []);
    };
    return { app, page, command, id, size, shot, ready, close };
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function checkRecovery(dir, session) {
  const file = session.openFiles[10].path;
  const store = path.join(dir, 'session-store.json');
  const initial = '# 核对保存\n\n末段';
  fs.writeFileSync(file, initial);
  fs.writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify({
    defaultLibraryDir: dir, autosaveEnabled: true, autosaveDelayMs: 8000,
  }));
  let expected = initial;
  // Exercise the final flush on both sides of the 400 ms session write.
  for (const [i, delay] of [0, 3, 5, 200, 405, 0].entries()) {
    const { page, close } = await launch(dir);
    const note = '临时变更' + i + '🌿';
    const editor = page.locator('.cm-content');
    try {
      assert.equal(await editor.textContent(), expected.replaceAll('\n', ''));
      if (i % 2) {
        await page.locator('.markdown-body p').last().evaluate((p, n) => {
          p.append(n);
          p.dispatchEvent(new InputEvent('input', { bubbles: true }));
        }, note);
      } else {
        await editor.focus();
        await page.keyboard.press('Meta+End');
        await page.keyboard.insertText(note);
      }
      expected += note;
      if (delay) await page.waitForTimeout(delay);
    } finally { await close(); }
    const current = JSON.parse(fs.readFileSync(store, 'utf8')).openFiles[10];
    assert.equal(current.content, expected);
    assert.equal(current.diskBaseline, initial);
    assert.equal(fs.readFileSync(file, 'utf8'), initial);
  }
  fs.writeFileSync(file, '外部改动');
  const { page, id, close } = await launch(dir);
  try {
    await id('external-change-banner').waitFor();
    assert.equal(await page.locator('.cm-content').textContent(), expected.replaceAll('\n', ''));
    assert.equal(fs.readFileSync(file, 'utf8'), '外部改动');
  } finally { await close(); }
  console.log('Six rapid quits across editor and preview, draft baselines and offline conflict recovery passed');
}

async function bench(dir) {
  const { page, command, ready, close } = await launch(dir);
  try {
    const source = Array.from({ length: 500 }, (_, i) =>
      '## 章节 ' + i + '\n\n正文含有 **重点**、[链接](https://example.org) 与 `inline` 代码。\n\n- 计划 A\n- 计划 B\n').join('\n');
    const filePath = path.join(dir, 'bench.md');
    fs.writeFileSync(filePath, source);
    await page.waitForTimeout(500);
    const start = performance.now();
    await command('file-opened', { filePath, content: source });
    await page.waitForFunction(() => document.querySelectorAll('.markdown-body h2').length === 500);
    const opened = Math.round(performance.now() - start);
    await page.locator('.cm-content').focus();
    await page.keyboard.press('Meta+Home');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.slowTasks = [];
      new PerformanceObserver(entries => window.slowTasks.push(...entries.getEntries().map(item => item.duration)))
        .observe({ type: 'longtask' });
    });
    const times = [];
    const before = performance.now();
    for (let i = 0; i < 24; i++) {
      const prev = performance.now();
      await page.keyboard.insertText('x');
      times.push(performance.now() - prev);
    }
    const elapsed = Math.round(performance.now() - before);
    await page.waitForFunction(() => document.querySelector('.markdown-body').textContent.includes('x'.repeat(24)));
    times.sort((a,b) => a - b);
    const timeToPreview = Math.round(performance.now() - before);
    await page.waitForTimeout(500);
    const stats = await page.evaluate(() => ({
      slowTasks: window.slowTasks.length, longest: Math.max(0, ...window.slowTasks),
      heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576),
    }));
    const moving = performance.now();
    for (let i = 0; i < 32; i++) await page.keyboard.press('ArrowRight');
    const cursor32 = Math.round(performance.now() - moving);
    console.log(JSON.stringify({ ready, opened, bytes: Buffer.byteLength(source), edits: 24, elapsed, timeToPreview, cursor32,
      p50: Math.round(times[12]), p95: Math.round(times[22]),
      ...stats }));
  } finally { await close(); }
}

async function checkRendering({ page, command, id, shot, size }, dir) {
  const open = async (name, content) => {
    const filePath = path.join(dir, name + '.md');
    fs.writeFileSync(filePath, content);
    await command('file-opened', { filePath, content });
    await page.waitForFunction(name => document.querySelector('.file-tab.active')?.textContent.includes(name), name);
    return filePath;
  };
  const graphs = [
    'graph LR\nA-->B', 'sequenceDiagram\nAlice->>Bob: Hi', 'classDiagram\nUser <|-- Admin',
    'stateDiagram-v2\n[*] --> Writing\nWriting --> [*]', 'pie title Goals\n"One": 23\n"Two": 8',
    'mindmap\n  root((Project))\n    Editor\n    Report', 'erDiagram\nUSER ||--o{ BOOK : has',
    'gitGraph\n commit\n branch editor\n checkout editor\n commit',
    'gantt\ntitle Schedule\ndateFormat YYYY-MM-DD\nsection Editor\nMilestone :a1, 2026-01-01, 3d',
    'graph LR\nA-->B',
  ];
  await open('多种图表', '# 图表\n\n' + graphs.map(m => '```mermaid\n' + m + '\n```\n').join('\n'));
  const checkDiagrams = async () => {
    await page.waitForFunction(n => document.querySelectorAll('.mermaid > svg[aria-roledescription]').length === n, graphs.length);
    assert.ok(await page.evaluate(() => {
      const ids = [...document.querySelectorAll('.mermaid [id]')].map(el => el.id);
      return new Set(ids).size === ids.length && [...document.querySelectorAll('.mermaid [marker-end]')].every(n => {
        const ref = n.getAttribute('marker-end').match(/#([^)]+)/);
        return !ref || n.closest('svg').contains(document.getElementById(ref[1]));
      });
    }), 'Every diagram should have its own arrow markers and ids');
  };
  await checkDiagrams();
  const editor = page.locator('.cm-content');
  await editor.focus();
  await page.keyboard.press('Meta+Home');
  await page.keyboard.insertText('变更');
  await page.waitForFunction(() => document.querySelector('.markdown-body')?.textContent.includes('变更'));
  await checkDiagrams();
  await id('mermaid-zoom-btn').first().click();
  await page.waitForSelector('.image-lightbox-svg-stage svg');
  await shot('diagram-zoom');
  for (let i = 0; i < 10; i++) await page.keyboard.press('=');
  await page.waitForTimeout(200);
  assert.ok(await page.locator('.image-lightbox-stage').evaluate(stage => {
    const media = stage.firstElementChild;
    const area = stage.getBoundingClientRect();
    stage.scrollTo(0, 0);
    const start = media.getBoundingClientRect();
    stage.scrollTo(stage.scrollWidth, stage.scrollHeight);
    const end = media.getBoundingClientRect();
    return start.width > area.width && start.x >= area.x - 1 && start.y >= area.y - 1 &&
      end.right <= area.right + 1 && end.bottom <= area.bottom + 1;
  }), 'both edges of a zoomed diagram must be reachable');
  const stage = page.locator('.image-lightbox-stage');
  const bounds = await stage.boundingBox();
  const startScroll = await stage.evaluate(area => area.scrollLeft);
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 85, y, { steps: 4 });
  await page.mouse.up();
  assert.ok(await stage.evaluate(area => area.scrollLeft) < startScroll - 65, 'zoomed diagrams should pan by dragging');
  await page.keyboard.press('0');
  await page.waitForFunction(() => {
    const area = document.querySelector('.image-lightbox-stage');
    return area.scrollWidth === area.clientWidth && area.scrollHeight === area.clientHeight;
  });
  await page.keyboard.press('Escape');
  await page.waitForSelector('.image-lightbox-backdrop', { state: 'hidden' });
  const content = Array.from({ length: 300 }, (_, i) => '## 段落 ' + i + '\n\n正文 **强调** ' + i + '\n').join('\n');
  const file = await open('长文回归', content);
  await page.waitForFunction(() => document.querySelectorAll('.markdown-body h2').length === 300);
  await editor.focus();
  await page.keyboard.press('Meta+Home');
  const node = await page.locator('.markdown-body h2').nth(150).elementHandle();
  await page.keyboard.insertText('新增');
  await page.waitForFunction(() => document.querySelector('.markdown-body p')?.textContent.startsWith('新增'));
  assert.ok(await node.evaluate(el => el.isConnected && el.textContent === '段落 150'));
  await page.keyboard.press('Meta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('## 最后一段');
  await page.waitForFunction(() => document.querySelector('.markdown-body h2:last-child')?.textContent === '最后一段');
  assert.ok(await node.evaluate(el => el.isConnected));
  await page.keyboard.insertText('附注');
  await page.locator('.file-tab').first().click();
  await page.locator('.file-tab').last().click();
  await page.waitForFunction(() => document.querySelector('.markdown-body h2:last-child')?.textContent === '最后一段附注');
  await assertEventually(() => fs.readFileSync(file, 'utf8') === '新增' + content + '\n## 最后一段附注');
  await id('view-editor').click();
  await editor.focus();
  await page.keyboard.press('Meta+Home');
  await page.keyboard.insertText('开头');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await id('view-split').click();
  const heading = page.locator('.markdown-body h2').nth(149);
  await heading.waitFor({ state: 'attached' });
  assert.equal(await heading.textContent(), '段落 150');
  assert.equal(await heading.getAttribute('data-source-line'), '602');
  await heading.evaluate(el => {
    el.textContent = '直接修改标题';
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  await assertEventually(() => fs.readFileSync(file, 'utf8') ===
    '开头\n\n新增' + content.replace('## 段落 150', '## 直接修改标题') + '\n## 最后一段附注');
  console.log('Nine Mermaid types, cached duplicates, zoom, incremental editing and quick tab changes passed');
  const jsonLine = JSON.stringify({ title: '保持格式', message: '一段很长的内容'.repeat(18) });
  const codeText = ['正文', '', '```json', jsonLine, '{"next":true}', '```', '', '```json', '{"last":1}', '```'].join('\n');
  const cardFile = await open('代码块视图', codeText);
  await page.waitForSelector('.preview-code-card .token.property');
  const card = await page.locator('.preview-code-card').first().elementHandle();
  await id('code-lines-btn').first().click();
  await id('code-wrap-btn').first().click();
  const checkLines = async () => {
    await page.waitForFunction(() => {
      const pre = document.querySelector('pre');
      const second = pre.querySelectorAll('.token.property')[2];
      const gutter = pre.querySelector('.code-line-gutter').firstChild;
      const index = gutter?.textContent.indexOf('2');
      if (!second || index == null || index < 1) return false;
      const r = document.createRange();
      r.setStart(gutter, index);
      r.setEnd(gutter, index + 1);
      return Math.abs(r.getBoundingClientRect().y - second.getBoundingClientRect().y) < 4;
    }, null, { timeout: 2000 });
  };
  await checkLines();
  await shot('wrapped-code');
  await size(1060, 720);
  await checkLines();
  await id('code-collapse-btn').first().click();
  await editor.focus();
  await page.keyboard.press('Meta+Home');
  await page.keyboard.insertText('第一行');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.markdown-body p')?.textContent.startsWith('第一行'));
  assert.ok(await card.evaluate(el => el.isConnected && el.dataset.sourceLine === '3' &&
    ['code-collapsed','code-wrapped','show-code-lines'].every(name => el.classList.contains(name))));
  await id('code-collapse-btn').first().click();
  await assertEventually(() => fs.readFileSync(cardFile, 'utf8') === '第一行\n' + codeText);
  await page.locator('.markdown-body p').first().evaluate(el => {
    el.textContent = '编辑后的正文';
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  await assertEventually(() => fs.readFileSync(cardFile, 'utf8') === codeText.replace('正文', '编辑后的正文'));
  console.log('Wrapped code line positions, card state and source fidelity passed');
}


async function checkExports(app, page, dir) {
  await app.evaluate(({ dialog, BrowserWindow }, dir) => {
    dialog.showSaveDialog = async (_win, { defaultPath }) => ({ canceled: false, filePath: defaultPath });
    BrowserWindow.getAllWindows().find(w => w.isVisible()).webContents.session.on('will-download', (_event, item) => {
      item.setSavePath(dir + '/' + item.getFilename());
    });
  }, dir);
  for (const [kind, ext] of [['html', 'html'], ['word', 'doc']]) {
    await page.getByTestId('menu-export-btn').click();
    await page.getByTestId('export-' + kind).click();
    const file = path.join(dir, '学习.' + ext);
    await assertEventually(() => fs.existsSync(file) && fs.statSync(file).size > 0);
    const html = fs.readFileSync(file, 'utf8');
    const result = await page.evaluate(text => {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      return {
        title: doc.title, math: doc.querySelectorAll('math').length, diagrams: doc.querySelectorAll('svg').length,
        controls: doc.querySelectorAll('button,select,textarea,input,[contenteditable],script,.code-block-actions').length,
        code: doc.querySelector('table.export-code-table td')?.textContent,
        cells: doc.querySelectorAll('table.export-code-table td').length,
        image: doc.querySelector('img')?.src.startsWith('data:image/png;base64,'),
        task: doc.body.textContent.includes('☐'),
      };
    }, html);
    assert.deepEqual(result, { title: '学习.md', math: 2, diagrams: 1, controls: 0, code: '- [ ] 示例',
      cells: 1, image: true, task: true });
    assert.equal(html.includes('xmlns:w='), ext === 'doc');
  }
  console.log('HTML and Word downloads with static code, local images, diagrams, math and task state passed');
  const [png, pdf] = await page.evaluate(async () => {
    const doc = '<!doctype html><style>body{margin:0}</style>' +
      '<div style="height:16000px;background:#f00"></div>' +
      '<div style="height:300px;background:#00f"></div>' +
      '<!--' + 'x'.repeat(2400000) + '-->';
    return [
      await window.electronAPI.exportLongImage({ htmlDocument: doc, defaultFileName: '长图.png' }),
      await window.electronAPI.exportPdf({ htmlDocument: doc, defaultFileName: '打印.pdf' }),
    ];
  });
  assert.equal(png.success, true, png.error);
  assert.equal(pdf.success, true, pdf.error);
  assert.equal(fs.readFileSync(path.join(dir, '打印.pdf')).subarray(0, 5).toString(), '%PDF-');
  const bytes = fs.readFileSync(path.join(dir, '长图.png'));
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.ok(Math.abs(height - width * 16300 / 860) < 3, 'PNG export truncated');
  const chunks = [];
  for (let pos = 8; pos < bytes.length;) {
    const size = bytes.readUInt32BE(pos);
    if (bytes.toString('ascii', pos + 4, pos + 8) === 'IDAT') {
      chunks.push(bytes.subarray(pos + 8, pos + size + 8));
    }
    pos += size + 12;
  }
  const pixels = require('node:zlib').inflateSync(Buffer.concat(chunks));
  assert.equal(pixels.length, (width * 3 + 1) * height);
  assert.equal(pixels.subarray(1, 4).toString('hex'), 'ff0000');
  assert.equal(pixels.subarray(-3).toString('hex'), '0000ff');
  console.log('PDF and full-length PNG passed (' + width + ' × ' + height + ')');
}

async function checkLibrary(page, dir) {
  const root = path.join(dir, 'fixture');
  fs.mkdirSync(root);
  const git = (...args) => require('node:child_process').execFileSync('git',
    ['-c', 'core.hooksPath=/dev/null', '-C', root, ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  const file = path.join(root, '版本 -> 记录 #1.md');
  const other = path.join(root, '临时文档.md');
  fs.writeFileSync(file, '# 初版\n');
  git('add', '--', file);
  git('-c', 'user.name=Desktop test', '-c', 'user.email=desktop-test@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '-m', 'local fixture');
  fs.writeFileSync(file, '# 初版\n\n查找 SEARCH 示例');
  fs.writeFileSync(other, 'other');
  const result = await page.evaluate(async ([file, other, root]) => {
    const api = window.electronAPI;
    await api.watchFolder(root);
    const status = await api.gitGetStatus({ targetPaths: [file, other, root] });
    const hits = await api.searchDiskFiles([file, other, file], '示例 search');
    const versions = await api.gitFileLog({ filePath: file });
    const index = await api.kbIndexSources({ folders: [root] });
    return { status, hits, versions, index };
  }, [file, other, root]);
  assert.equal(result.status.files[file]?.status, 'M');
  assert.equal(result.status.files[other]?.status, 'U');
  assert.equal(result.status.files[file]?.branch, 'main');
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0].matches[0].lineNumber, 3);
  assert.equal(result.versions.commits[0].subject, 'local fixture');
  assert.equal(result.index.indexedFiles, 13); // 11 initial notes plus both Git files
  fs.writeFileSync(file, '# 改动\n\n已替换');
  const hitCount = await page.evaluate(async file => (await window.electronAPI.searchDiskFiles([file], 'SEARCH')).length, file);
  assert.equal(hitCount, 0, 'search unexpectedly used stale disk content');
  await page.evaluate(root => window.electronAPI.unwatchFolder(root), root);
  console.log('Local Git, Unicode paths, disk search and knowledge index passed');
}

async function checkWindows(app, page, dir) {
  // Exercise the real menu callback including BrowserWindow creation and IPC routing.
  const another = async () => {
    const event = app.waitForEvent('window');
    await app.evaluate(({ Menu }) => {
      const file = Menu.getApplicationMenu().items.find(item => item.label === '文件');
      file.submenu.items.find(item => item.label === '新建窗口').click();
    });
    const second = await event;
    await second.locator('.cm-content').waitFor();
    return second;
  };
  const second = await another();
  assert.equal(await second.locator('.file-tab').count(), 1);
  await second.locator('.cm-content').focus();
  await second.keyboard.insertText('独立工作区');
  await second.close({ runBeforeUnload: true });
  await assertEventually(() => fs.existsSync(path.join(dir, 'session-store-1.json')));
  const restored = await another();
  await restored.waitForFunction(() => document.querySelector('.cm-content').textContent === '独立工作区');
  await restored.close({ runBeforeUnload: true });
  await page.bringToFront();

  const detachedEvent = app.waitForEvent('window');
  await page.getByTestId('detach-tab-11').click({ force: true });
  const detached = await detachedEvent;
  await detached.getByTestId('reattach-main-btn').waitFor();
  await page.locator('.cm-content').focus();
  await page.keyboard.insertText('主窗');
  await detached.locator('.cm-content').focus();
  await detached.keyboard.insertText('独立编辑');
  await detached.getByTestId('reattach-main-btn').click();
  await page.waitForFunction(() => document.querySelectorAll('.file-tab').length === 13);
  assert.ok((await page.locator('.cm-content').textContent()).includes('独立编辑'));
  await page.locator('.file-tab').nth(11).click();
  assert.ok((await page.locator('.cm-content').textContent()).includes('主窗'));
  console.log('Separate workspace and concurrent detached edits passed');
}

async function checkWorkspace(dir, session) {
  const project = session.projects.at(-1);
  const note = session.openFiles.at(-1);
  const base = path.join(dir, project.name);
  const after = path.join(dir, '新学习笔记');
  const destination = path.join(after, note.name);
  project.directoryPath = base;
  fs.mkdirSync(base);
  fs.renameSync(note.path, path.join(base, note.name));
  session.currentFilePath = note.path = path.join(base, note.name);
  session.mountedFolders = [{ name: project.name, path: base, expanded: true,
    files: [{ path: note.path, name: note.name, relativePath: note.name }] }];
  const store = path.join(dir, 'session-store.json');
  fs.writeFileSync(store, JSON.stringify(session));
  const { app, page, id, close } = await launch(dir);
  try {
    const launchDetached = app.waitForEvent('window');
    await id('detach-tab-10').click({ force: true });
    const child = await launchDetached;
    await child.locator('.cm-content').waitFor();
    await page.bringToFront();
    await page.locator('.project-name-btn', { hasText: '学习笔记' }).first().click({ button: 'right' });
    await page.getByText('重命名项目', { exact: true }).click();
    await page.getByPlaceholder('项目名称').fill('新学习笔记');
    await page.getByPlaceholder('项目名称').press('Enter');
    await page.locator('.project-name-btn', { hasText: '新学习笔记' }).nth(1).waitFor();
    await child.waitForFunction(() => document.querySelector('.status-bar')?.textContent.includes('新学习笔记'));
    assert.equal(fs.existsSync(base), false);
    assert.ok(fs.existsSync(destination));
    await child.close({ runBeforeUnload: true });
    await page.bringToFront();
    await page.locator('.cm-content').focus();
    await page.keyboard.press('Meta+Home');
    await page.keyboard.insertText('项目改名后继续写作\n\n');
    await assertEventually(() => fs.readFileSync(destination, 'utf8').includes('项目改名后继续写作'));
  } finally { await close(); }
  const state = JSON.parse(fs.readFileSync(store, 'utf8'));
  assert.equal(state.mountedFolders[0].path, after);
  assert.equal(state.selectedProjectId, project.id);
  assert.equal(state.openFiles.at(-1).path, destination);
  assert.equal(state.openFiles.at(-1).content, undefined);
  const reopened = await launch(dir);
  try {
    await reopened.page.waitForFunction(() => document.querySelector('.cm-content')?.textContent.includes('项目改名后继续写作'));
    assert.ok(!fs.existsSync(base));
  } finally { await reopened.close(); }
  console.log('Renaming a watched project with a detached tab, resaving and restarting passed');
}

function checkMcp(root) {
  const dir = path.join(root, '只用于测试的知识库');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify({defaultLibraryDir: dir}));
  const server = process.env.QA_EXE
    ? path.resolve(path.dirname(executablePath), '../Resources/mcp/server.js')
    : path.join(target, 'mcp/server.js');
  const a = path.join(dir, '甲.md'), b = path.join(dir, '乙.md');
  const run = (requests, write) => {
    const input = requests.map(([name, args], i) => JSON.stringify({
      jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name, arguments: args },
    })).join('\n') + '\n';
    const result = require('node:child_process').execFileSync(process.execPath, [server], {
      env: { ...process.env, MD_EDITOR_USER_DATA: dir, MD_EDITOR_KB_PATH: path.join(dir, 'test.sqlite'),
        MD_EDITOR_MCP_ALLOW_WRITE: write ? '1' : '0', NODE_NO_WARNINGS: '1' },
      input, encoding: 'utf8', timeout: 15000,
    }).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(result.length, requests.length);
    return result;
  };
  const create = ['kb_create_note', {title:'甲', content:'# 原稿'}];
  assert.ok(run([create], false)[0].error);
  assert.ok(!fs.existsSync(a));
  const before = '---\n# 正文\n---\n~~~~md\n~~~\n# 正文\n~~~~\n\n\n\n# 正文\n旧\n# 尾声\n\n\n结束';
  const results = run([
    create, ['kb_create_note', {title:'甲', content:'覆盖'}],
    ['kb_create_note', {title:'乙', content:before}],
    ['kb_append_note', {pathOrTitle:a, content:'追加一'}],
    ['kb_append_note', {pathOrTitle:a, content:'追加二'}],
    ['kb_update_section', {pathOrTitle:b, heading:'正文', content:'修改'}],
  ], true);
  assert.ok(results[1].error && results[1].error.message.includes('EEXIST'));
  for (const [i, result] of results.entries()) if (i !== 1) {
    assert.ok(!result.error && !result.result?.isError, JSON.stringify(result));
  }
  assert.equal(fs.readFileSync(a, 'utf8'), '# 原稿\n\n追加一\n\n追加二\n');
  assert.equal(fs.readFileSync(b, 'utf8'), before.replace('\n旧\n', '\n\n修改\n\n'));
  const files = fs.readdirSync(path.join(dir, 'versions')).filter(x => x.startsWith('mcp_'));
  assert.equal(files.length, 2);
  assert.deepEqual(files.map(file => JSON.parse(fs.readFileSync(path.join(dir, 'versions', file))).length).sort(), [1, 2]);
  console.log('MCP opt-in, duplicate protection, queued writes, backups, fenced sections and EOF passed');
}

async function checkImages({ page, id, command }, dir) {
  const filePath = path.join(dir, '插图 #1(稿).md');
  const content = '第一行\n\n左右';
  fs.writeFileSync(filePath, content);
  await command('file-opened', { filePath, content });
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('插图 #1'));
  const preview = id('markdown-preview');
  await preview.locator('p').nth(1).waitFor();
  const paste = (target, atPreview) => target.evaluate(async (el, preview) => {
    const canvas = document.createElement('canvas');
    canvas.width = 12; canvas.height = 8;
    const context = canvas.getContext('2d');
    context.fillStyle = '#018873';
    context.fillRect(0, 0, 12, 8);
    const png = await new Promise(resolve => canvas.toBlob(resolve));
    if (preview) {
      const caret = document.createRange();
      caret.setStart(el.querySelectorAll('p')[1].firstChild, 1);
      caret.collapse(true);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(caret);
    }
    const data = new DataTransfer();
    data.items.add(new File([png], '截图.png', {type:'image/png'}));
    return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  }, atPreview);
  assert.ok(await paste(preview, true));
  const first = preview.locator('img').first();
  await first.waitFor();
  await first.evaluate(img => img.decode());
  assert.equal(await first.evaluate(img => img.naturalWidth), 12);
  await assertEventually(() => fs.readFileSync(filePath, 'utf8').includes('![Image]('));
  const firstWrite = fs.readFileSync(filePath, 'utf8');
  assert.match(decodeURIComponent(firstWrite), /^第一行\n\n左!\[Image\]\(插图 #1\(稿\)\.assets\/img-[\da-f]+\.png\)右$/);
  const cm = page.locator('.cm-content');
  await cm.focus();
  await page.keyboard.press('Meta+End');
  assert.ok(await paste(cm, false));
  await page.waitForFunction(() => document.querySelectorAll('.markdown-body img').length === 2);
  await assertEventually(() => fs.readFileSync(filePath, 'utf8').split('![Image](').length === 3);
  assert.equal(fs.readdirSync(path.join(dir, '插图 #1(稿).assets')).length, 1);
  await id('view-editor').click();
  await id('view-split').click();
  await preview.locator('img').nth(1).evaluate(img => img.decode());
  assert.ok(await preview.locator('img').evaluateAll(imgs => imgs.every(img => img.naturalWidth === 12)));
  const renamed = path.join(dir, '图片 新(稿).md');
  await page.locator('.file-tab.active').click({ button: 'right' });
  await page.getByText('重命名文件', { exact: true }).click();
  await page.getByPlaceholder('文件名称').fill('图片 新(稿).md');
  await page.getByPlaceholder('文件名称').press('Enter');
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('图片 新'));
  assert.equal(fs.existsSync(filePath), false);
  assert.equal(fs.readdirSync(path.join(dir, '图片 新(稿).assets')).length, 1);
  assert.equal(decodeURIComponent(fs.readFileSync(renamed, 'utf8')).split('图片 新(稿).assets/').length, 3);
  await preview.locator('img').nth(1).evaluate(img => img.decode());
  assert.ok(await preview.locator('img').evaluateAll(imgs => imgs.every(img => img.naturalWidth === 12)));
  await cm.focus();
  await page.keyboard.press('Meta+End');
  await page.keyboard.insertText('续写');
  await assertEventually(() => fs.readFileSync(renamed, 'utf8').includes('续写'));
  assert.equal(await id('external-change-banner').count(), 0);
  console.log('Images in both panes, caret, path escaping, deduplication, renaming and resaving passed');
}

async function checkSaveAs({ app, page, id, command }, dir) {
  const choose = file => app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, file);
  const original = path.join(dir, '图片 新(稿).md');
  const originalText = fs.readFileSync(original, 'utf8');
  const folder = path.join(dir, '另存 #1(稿)');
  const copy = path.join(folder, '副本.md');
  fs.mkdirSync(folder);
  await command('file-opened', { filePath: original, content: originalText });
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('图片 新'));
  const other = path.join(dir, '本地引用.md');
  const protectedText = fs.readFileSync(other, 'utf8');
  await choose(other);
  await command('menu-save-as-file');
  await page.waitForFunction(() => document.querySelector('.autosave-label')?.textContent.includes('其他标签'));
  assert.equal(fs.readFileSync(other, 'utf8'), protectedText);
  await choose(copy);
  await command('menu-save-as-file');
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('副本.md'));
  assert.equal(fs.readFileSync(copy, 'utf8'), originalText.replaceAll('![Image](', '![Image](../'));
  assert.equal(fs.readFileSync(original, 'utf8'), originalText);
  const imgs = id('markdown-preview').locator('img');
  await imgs.nth(1).evaluate(img => img.decode());
  assert.ok(await imgs.evaluateAll(nodes => nodes.length === 2 && nodes.every(img => img.naturalWidth === 12)));

  const count = await page.locator('.file-tab').count();
  await command('menu-new-file');
  await page.waitForFunction(n => document.querySelectorAll('.file-tab').length > n, count);
  const oldAssets = path.join(dir, '图片 新(稿).assets');
  const png = fs.readFileSync(path.join(oldAssets, fs.readdirSync(oldAssets)[0]));
  const saved = await page.evaluate(base64Data => window.electronAPI.savePastedImage({
    base64Data, mimeType: 'image/png', currentDocumentPath: null,
  }), png.toString('base64'));
  assert.ok(saved.success);
  const uri = saved.markdownPath;
  const image = '![Image](' + uri + ')';
  const unchanged = '\n\n`' + image + '`\n\n~~~md\n' + image + '\n~~~\n';
  const draft = path.join(folder, '带图 #1(稿).md');
  const assets = path.join(folder, '带图 #1(稿).assets');
  fs.mkdirSync(assets);
  const collision = path.join(assets, path.basename(saved.absolutePath));
  fs.writeFileSync(collision, 'unrelated attachment');
  await page.locator('.cm-content').focus();
  await page.keyboard.insertText(image + unchanged);
  await choose(draft);
  await command('menu-save-file');
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('带图 #1'));
  const output = fs.readFileSync(draft, 'utf8');
  assert.ok(output.endsWith(unchanged));
  assert.match(output, /^!\[Image\]\(带图%20%231%28稿%29\.assets\/img-[a-f0-9]{20}\.png\)/);
  assert.equal(fs.readFileSync(collision, 'utf8'), 'unrelated attachment');
  await imgs.first().evaluate(img => img.decode());
  assert.equal(await imgs.first().evaluate(img => img.naturalWidth), 12);
  console.log('Save As across folders, open-tab protection, draft image collisions and literal examples passed');
}

async function checkProductivity({ app, page, id, shot, command, size }, dir) {
  await size(1280, 820);
  const filePath = path.join(dir, '本地引用.md');
  const other = path.join(dir, '第二篇 #1.md');
  const content = ['# 检查链接', '', '[[项目设计与约定#项目设计与约定|跳转到笔记]]', '',
    '[跨文件](第二篇%20%231.md#第二章)', '', '[[#未知标题]]', '', '[失效链接](丢失.md)', '',
    '[网页](https://example.org)', '', ''].join('\n');
  fs.writeFileSync(filePath, content);
  fs.writeFileSync(other, '# 第一章\n\n## 第二章\n\n内容');
  await command('file-opened', { content, filePath });
  await page.waitForSelector('.markdown-body .wiki-link');
  const caret = async (line, col) => page.waitForFunction(([l, c]) =>
    document.querySelector('[data-testid=goto-line]')?.textContent === '行 ' + l + '，列 ' + c, [line, col]);
  const jump = async (line, col = 1) => {
    await page.keyboard.press('Control+g');
    const field = id('command-palette-input');
    await field.waitFor();
    assert.equal(await field.inputValue(), ':');
    await field.fill(':' + line + ':' + col);
    await page.keyboard.press('Enter');
    await caret(line, col);
  };
  await jump(5, 2);
  await page.keyboard.press('Meta+Alt+k');
  await id('link-url').waitFor();
  assert.equal(await id('link-label').inputValue(), '跨文件');
  await page.keyboard.press('Escape');
  await id('link-url').waitFor({ state: 'hidden' });
  await page.locator('.markdown-body a').getByText('跨文件').click();
  assert.equal(await id('link-label').inputValue(), '跨文件');
  assert.equal(await id('link-url').inputValue(), '第二篇 %231.md#第二章');
  await shot('edit-link');
  await page.keyboard.press('Escape');
  await id('menu-tools-btn').click();
  await id('check-links').click();
  await id('link-issue-1').waitFor();
  await shot('links');
  assert.equal(await page.locator('.link-check-list button').count(), 2);
  await id('link-issue-0').click();
  await caret(7, 1);
  await page.locator('.markdown-body .wiki-link').first().click();
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('项目设计与约定'));
  await page.keyboard.press('Control+Shift+Tab');
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('开发环境配置'));
  await page.locator('.file-tab').last().click();
  await page.locator('.markdown-body a').getByText('跨文件').click({ modifiers: ['Meta'] });
  await caret(3, 1);
  assert.match(await page.locator('.file-tab.active').textContent(), /第二篇/);
  await page.keyboard.press('Meta+w');
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('本地引用'));
  await jump(13);
  await page.keyboard.insertText('[[第二篇 #1#');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+z');
  await page.waitForFunction(() => !document.querySelector('.cm-content').textContent.includes('[[第二篇'));
  await page.keyboard.insertText('[[项目设计与约定#');
  await id('wiki-suggest-0').waitFor();
  await shot('suggestions');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.cm-content').textContent.endsWith('[[项目设计与约定#项目设计与约定]]'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  const pasted = await page.locator('.cm-content').evaluate(el => {
    const data = new DataTransfer();
    data.setData('text/plain', '名称\t备注\t数量\r\n一\t"甲|乙\r\n丙"\t3\r\n二\t说明\t5\r\n');
    return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  });
  assert.ok(pasted);
  await page.waitForSelector('.markdown-body table td br', { state: 'attached' });
  assert.equal(await page.locator('.markdown-body table td').count(), 6);
  await assertEventually(() => fs.readFileSync(filePath, 'utf8').includes('甲\\|乙<br />丙'));
  await page.keyboard.press('Meta+z');
  await page.waitForFunction(() => !document.querySelector('.markdown-body table'));
  const sheet = path.join(dir, '从预览粘贴.md');
  fs.writeFileSync(sheet, '');
  await command('file-opened', { filePath: sheet, content: '' });
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('从预览粘贴'));
  const preview = id('markdown-preview');
  await preview.click();
  assert.ok(await preview.evaluate(el => {
    const data = new DataTransfer();
    data.setData('text/plain', '名称\t备注\t数量\r\n**一**\t"甲|乙\r\n丙"\t3\r\n二\t<abc>\t5\r\n');
    return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  }));
  await page.waitForSelector('.markdown-body table td br', { state: 'attached' });
  assert.equal(await page.locator('.markdown-body table td').count(), 6);
  await page.locator('.markdown-body table td').last().evaluate(el => {
    el.textContent = '16';
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    document.querySelector('[data-testid=toggle-preview-edit]').click();
  });
  await assertEventually(() => fs.readFileSync(sheet, 'utf8').includes('| 二 | &lt;abc&gt; | 16 |'));
  const stored = fs.readFileSync(sheet, 'utf8');
  assert.ok(stored.includes('\\*\\*一\\*\\*') && stored.includes('甲\\|乙<br />丙'));
  await id('toggle-preview-edit').click();
  const example = '\n  code     \n\n\n```js\nconst x = 5;\n```\n\n';
  for (const inPreview of [false, true]) {
    const name = inPreview ? '预览富文本.md' : '源码富文本.md';
    const file = path.join(dir, name);
    fs.writeFileSync(file, '');
    await command('file-opened', { filePath: file, content: '' });
    await page.waitForFunction(n => document.querySelector('.file-tab.active')?.textContent.includes(n), name);
    const area = inPreview ? preview : page.locator('.cm-content');
    await area.click();
    const handled = await area.evaluate((el, source) => {
      const data = new DataTransfer();
      data.setData('text/plain', '示例代码');
      data.setData('text/html', '<h3>示例</h3><pre><code class="language-markdown">' + source + '</code></pre><p>结束</p>');
      return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    }, example);
    assert.ok(handled);
    await preview.locator('pre code').waitFor();
    assert.equal(await preview.locator('pre code').textContent(), example);
    await assertEventually(() => fs.readFileSync(file, 'utf8').trimEnd() === '### 示例\n\n````markdown\n' + example + '````\n\n结束');
    if (!inPreview) {
      await page.keyboard.press('Meta+z');
      await preview.locator('pre code').waitFor({ state: 'detached' });
      await assertEventually(() => fs.readFileSync(file, 'utf8') === '');
    }
  }
  await checkImages({ page, id, command }, dir);
  await size(800, 600);
  const select = async () => {
    await preview.evaluate(root => {
      const p = root.querySelector('p');
      root.focus();
      const range = document.createRange();
      range.setStart(p.firstChild, 0);
      range.setEnd(p.firstChild, 2);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const toolbar = id('preview-format-toolbar');
    await toolbar.waitFor();
    await page.waitForTimeout(150);
    assert.ok(await toolbar.evaluate(el => {
      const r = el.getBoundingClientRect();
      const pane = el.closest('.preview-pane').getBoundingClientRect();
      return r.x >= pane.x && r.right <= pane.right && r.y >= pane.y && r.bottom <= pane.bottom;
    }));
  };
  await select();
  await shot('selection');
  await id('preview-format-link').click();
  assert.equal(await id('link-label').inputValue(), '第一');
  await id('link-url').fill('https://example.org/1');
  await page.keyboard.press('Enter');
  await preview.locator('a[href="https://example.org/1"]').waitFor();
  await preview.getByText('第一', {exact: true}).click();
  await id('remove-link').click();
  await preview.locator('a[href="https://example.org/1"]').waitFor({state: 'detached'});
  await assertEventually(() => fs.readFileSync(path.join(dir, '图片 新(稿).md'), 'utf8').startsWith('第一行'));
  const pasteUrl = el => {
    const data = new DataTransfer();
    data.setData('text/plain', 'https://example.org/1(2)');
    data.setData('text/html', '<a href="https://example.org/1(2)">网址</a>');
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  };
  await select();
  await preview.evaluate(pasteUrl);
  await assertEventually(() => fs.readFileSync(path.join(dir, '图片 新(稿).md'), 'utf8')
    .startsWith('[第一](https://example.org/1%282%29)行'));
  const urlFile = path.join(dir, '链接粘贴.md');
  const literal = ['---', 'title: old', '---', '示例', '', '~~~js', 'code', '~~~', '',
    '[地址](https://old.org)'].join('\n');
  fs.writeFileSync(urlFile, literal);
  await command('file-opened', { filePath: urlFile, content: literal });
  await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('链接粘贴'));
  const replaceSelection = async (line, length, col = 1) => {
    await jump(line, col);
    for (let i = 0; i < length; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.locator('.cm-content').evaluate(pasteUrl);
  };
  await replaceSelection(4, 2);
  await replaceSelection(7, 4);
  await replaceSelection(2, 3, 8);
  await replaceSelection(10, 15, 6);
  await assertEventually(() => fs.readFileSync(urlFile, 'utf8') ===
    '---\ntitle: https://example.org/1(2)\n---\n[示例](https://example.org/1%282%29)\n\n~~~js\nhttps://example.org/1(2)\n~~~\n\n[地址](https://example.org/1(2))');
  await checkSaveAs({ app, page, id, command }, dir);
  console.log('Tab keys, line/column, link checks, cross-file anchors, suggestions, URL and spreadsheet paste in both panes passed');
}

async function checkInterface(dir) {
  const paths = ['第一篇测试.md', '第二篇测试.md'].map(name => path.join(dir, name));
  const content = ['---','title: 使用指南','tags: [整理, 计划]','---', '# 编辑技巧', '', '每条笔记都可以是新的起点。', '',
    '## 待办', '', '- [x] 新建笔记', '- [ ] 在不同文档之间跳转', '',
    '> [!TIP] 链接笔记', '> 从 [[开发计划]] 跳到 [待办列表](#待办)。', '',
    '```js', 'const greeting = "你好，世界"', 'console.log(greeting)', '```', '',
    '| 操作 | 快捷键 |', '| --- | --- |', '| 查找 | ⌘F |', '| 跳到行 | ⌃G |'].join('\n');
  paths.forEach((file, i) => fs.writeFileSync(file, i ? content : '# 第一篇'));
  const { app, page, id, shot, size, close } = await launch(dir, paths);
  const click = testId => id(testId).click();
  const hit = async locator => {
    assert.ok(await locator.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), 'element hidden or obstructed: ' + locator);
  };
  const escape = () => page.keyboard.press('Escape');
  const setTheme = async theme => {
    await click('menu-appearance-btn');
    await id('theme-select').selectOption(theme);
    await escape();
  };
  try {
    await page.waitForFunction(() => document.querySelectorAll('.file-tab').length === 13);
    await page.waitForFunction(() => document.querySelector('.file-tab.active')?.textContent.includes('第二篇测试'));
    await size(1280, 820);
    await page.waitForSelector('.preview-callout-card');
    await shot('document');
    for (const theme of ['dark', 'light', 'sepia']) {
      await setTheme(theme);
      await shot(theme);
      await hit(id('code-format-btn'));
    }
    await click('menu-tools-btn');
    await page.keyboard.press('ArrowDown');
    assert.ok(await id('toggle-table-studio').evaluate(el => el === document.activeElement));
    await escape();
    await click('toggle-toc');
    await shot('outline');
    await click('toggle-toc');

    // Simultaneous history appends must survive closing, reloading and filtering.
    const count = await page.evaluate(async () => {
      const rows = Array.from({ length: 50000 }, (_, i) => '测试内容 ' + i);
      const write = (id, label) => window.electronAPI.appendFileVersion('note-0', {
        id, label, createdAt: new Date().toISOString(), content: rows.join('\n'),
      });
      const first = write('v1', '第一版');
      rows[0] = '这是需要换行的段落。'.repeat(10);
      rows[49999] = '修改后的结尾';
      await Promise.all([first, write('v2', '第二版')]);
      return (await window.electronAPI.loadFileVersions('note-0')).length;
    });
    assert.equal(count, 2);
    await page.locator('.file-tab').first().click();
    await page.getByText('打开历史版本', { exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.version-dialog-item').length === 2);
    const versions = page.locator('.version-dialog-item');
    await versions.nth(1).getByText('左侧', { exact: true }).click();
    await versions.first().getByText('右侧', { exact: true }).click();
    await page.waitForSelector('.diff-navigation');
    assert.equal(await page.locator('.version-diff-line').count(), 480);
    assert.ok(await page.locator('.version-rows').evaluate(el => Array.from(el.querySelectorAll('.version-dialog-compare-grid')).every(row => {
      const [a, b] = row.children;
      return a.offsetTop === b.offsetTop && a.offsetHeight === b.offsetHeight;
    })));
    await shot('versions');
    await page.getByLabel('跳到差异页').press('End');
    await page.getByText('修改后的结尾', { exact: true }).last().waitFor({ state: 'attached' });
    await page.getByText('仅显示差异行').click();
    assert.equal(await page.locator('.version-diff-line').count(), 4);
    assert.deepEqual(await page.locator('.version-diff-prefix').allTextContents(), ['1 −', '1 +', '50000 −', '50000 +']);
    await escape();
    await page.locator('.file-tab').last().click();
    await size(800, 600);
    await click('toggle-preferences');
    await hit(id('save-preferences-btn'));
    await shot('preferences');
    await escape();
    await click('menu-tools-btn');
    await click('toggle-table-studio');
    await click('menu-tools-btn');
    await click('toggle-flowchart-studio');
    await id('flowchart-studio').waitFor();
    assert.equal(await id('table-studio').count(), 0);
    await escape();
    await click('menu-window-btn');
    await click('toggle-mini-mode');
    await id('pip-header').waitFor();
    await click('pip-more-btn');
    await shot('mini');
    await hit(id('pip-immersive-toggle'));
    await escape();
    await click('pip-exit');
    await id('menu-tools-btn').waitFor();
    const pending = app.waitForEvent('window');
    await id('detach-tab-12').click({ force: true });
    const detached = await pending;
    const back = detached.getByTestId('reattach-main-btn');
    await back.waitFor();
    const windowHandle = await app.browserWindow(detached);
    await windowHandle.evaluate(win => win.setSize(460, 360));
    await detached.waitForFunction(() => innerWidth === 460);
    await detached.getByTestId('toggle-find-replace').click();
    if (screenshots) await detached.screenshot({ path: path.join(screenshots, 'detached.png'), scale: 'css' });
    assert.ok(await detached.locator('.editor-pane').evaluate(el => el.clientHeight >= 120));
    await detached.keyboard.press('Escape');
    for (const type of ['table', 'flowchart']) {
      await detached.getByTestId('menu-tools-btn').click();
      await detached.getByTestId('toggle-' + type + '-studio').click();
      const studio = detached.getByTestId(type + '-studio');
      await studio.waitFor();
      if (screenshots) await detached.screenshot({ path: path.join(screenshots, 'compact-' + type + '.png'), scale: 'css' });
      assert.ok(await studio.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && el.scrollWidth <= el.clientWidth;
      }), type + ' studio exceeds the detached window bounds');
      await hit(detached.getByTestId(type === 'table' ? 'table-apply' : 'flowchart-insert'));
      await detached.keyboard.press('Escape');
      await studio.waitFor({state: 'hidden'});
    }
    await hit(back);
    await back.click();
    console.log('Multi-file launch, themes, menus, 50k-line history, mini and detached windows passed');
  } finally { await close(); }
}

async function run(dir, session) {
  const { app, page, command, id, size, shot, close } = await launch(dir);
  try {
    await page.waitForSelector('.preview-code-card');
    await shot('workspace');
    assert.ok(await id('preview-pane').evaluate(el => el.scrollHeight === el.clientHeight), 'short preview should fit');
    assert.equal(await page.locator('.file-tab').count(), 11);
    assert.equal(await page.locator('.markdown-body table td').count(), 6);
    await size(800, 600);
    await shot('small');
    assert.ok(await page.locator('.file-tab.active').evaluate(el => {
      const parent = el.parentElement.getBoundingClientRect();
      const tab = el.getBoundingClientRect();
      return tab.left >= parent.left - 1 && tab.right <= parent.right + 1;
    }), 'active file tab is clipped');
    assert.ok(await page.locator('.editor-pane').evaluate(el => el.clientWidth) > 300);
    await page.keyboard.press('Meta+f');
    await id('find-input').fill('内容');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-testid=find-match-counter]')?.textContent === '2 / 6');
    assert.ok(await id('find-input').evaluate(el => document.activeElement === el));
    await shot('find');
    await page.keyboard.press('Escape');
    await size(1280, 820);
    const filePath = session.openFiles.at(-1).path;
    fs.copyFileSync(path.join(target, 'build', 'icon.png'), path.join(dir, '本地 #1.png'));
    const text = ['# 本地测试', '', '$E=mc^2$', '', '$$x=1$$', '', '```mermaid', 'flowchart LR', 'A --> B', '```', '',
      '```text', '- [ ] 示例', '```', '', '- [ ] **待办**', '', '![本地图](本地%20%231.png)', ''].join('\n');
    fs.writeFileSync(filePath, text);
    await command('file-opened', { filePath, content: text });
    await page.waitForSelector('.mermaid svg');
    await page.waitForSelector('.katex');
    assert.equal(await page.locator('.katex').count(), 2);
    await shot('diagrams');
    await id('toggle-preview-edit').click();
    await page.locator('.katex-block').click();
    assert.equal(await id('preview-katex-popover').count(), 0);
    assert.equal(await id('mermaid-edit-btn').isVisible(), false);
    assert.equal(await id('code-format-btn').isVisible(), false);
    assert.equal(await page.locator('input.task-list-item-checkbox').isDisabled(), true);
    await id('toggle-preview-edit').click();
    await id('mermaid-edit-btn').waitFor();
    await checkExports(app, page, dir);
    await checkLibrary(page, dir);
    await page.locator('input.task-list-item-checkbox').click();
    await page.waitForFunction(() => document.querySelector('.task-progress-pill')?.textContent.includes('1/1'));
    await assertEventually(() => fs.readFileSync(filePath, 'utf8') === text.replace('[ ] **', '[x] **'));
    await id('view-editor').click();
    await page.locator('.cm-content').focus();
    await page.keyboard.insertText('修改');
    fs.writeFileSync(filePath, '外部版本');
    await page.waitForSelector('[data-testid=external-change-banner]');
    assert.equal(fs.readFileSync(filePath, 'utf8'), '外部版本');
    await id('reload-external-file').click();
    await page.waitForFunction(() => document.querySelector('.cm-content').textContent === '外部版本');
    await id('view-split').click();
    await command('menu-new-file');
    await page.waitForFunction(() => document.querySelectorAll('.file-tab').length === 12);
    await page.locator('.cm-content').focus();
    await page.keyboard.insertText('重启恢复测试');
  } finally { await close(); }
  const next = await launch(dir);
  try {
    await next.page.waitForFunction(() => document.querySelector('.cm-content').textContent === '重启恢复测试');
    assert.equal(await next.page.locator('.file-tab').count(), 12);
    await checkWindows(next.app, next.page, dir);
  } finally { await next.close(); }
  const restored = await launch(dir);
  try {
    assert.equal(await restored.page.locator('.file-tab').count(), 13);
    assert.ok((await restored.page.locator('.cm-content').textContent()).includes('主窗'));
    await restored.page.locator('.file-tab').last().click();
    assert.ok((await restored.page.locator('.cm-content').textContent()).includes('独立编辑'));
    await checkProductivity(restored, dir);
    await checkRendering(restored, dir);
  } finally { await restored.close(); }
  console.log('Desktop checks passed');
}

async function assertEventually(condition) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail('Expected disk state did not arrive');
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-editor-test-'));
  try {
    const session = fixture(dir);
    if (process.argv.includes('--mcp')) checkMcp(dir);
    else if (process.argv.includes('--productivity')) {
      const window = await launch(dir);
      try { await checkProductivity(window, dir); } finally { await window.close(); }
    }
    else if (process.argv.includes('--rendering')) {
      const window = await launch(dir);
      try { await checkRendering(window, dir); } finally { await window.close(); }
    }
    else if (process.argv.includes('--recovery')) await checkRecovery(dir, session);
    else if (process.argv.includes('--workspace')) await checkWorkspace(dir, session);
    else if (benchmark) await bench(dir);
    else if (process.argv.includes('--ui')) await checkInterface(dir);
    else {
      await run(dir, session);
      checkMcp(dir);
      const second = fs.mkdtempSync(path.join(dir, 'interface-'));
      fixture(second);
      await checkInterface(second);
      const third = fs.mkdtempSync(path.join(dir, 'workspace-'));
      await checkWorkspace(third, fixture(third));
      const fourth = fs.mkdtempSync(path.join(dir, 'recovery-'));
      await checkRecovery(fourth, fixture(fourth));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

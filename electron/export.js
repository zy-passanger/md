const { BrowserWindow } = require('electron');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { createDeflate, crc32 } = require('node:zlib');

const WIDTH = 860;
const TILE = 1024;

async function withDocument(html, png, render) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'md-editor-export-'));
  let win;
  let timer;
  try {
    const file = path.join(dir, 'index.html');
    await fsp.writeFile(file, html, { mode: 0o600 });
    win = new BrowserWindow({
      show: false, useContentSize: true, width: png ? WIDTH : 960, height: TILE,
      enableLargerThanScreen: true, backgroundColor: '#ffffff',
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        backgroundThrottling: false, offscreen: png,
      },
    });
    const page = win.webContents;
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('will-navigate', event => event.preventDefault());
    // Large, self-contained files exceed Chromium's data: navigation limit.
    await Promise.race([
      win.loadFile(file).then(() => page.executeJavaScript(`(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, image => image.decode().catch(() => {})));
      })()`)),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('加载导出资源超时，请检查文档中的图片')), 30000);
      }),
    ]);
    clearTimeout(timer);
    return await render(page);
  } finally {
    clearTimeout(timer);
    if (win && !win.isDestroyed()) win.destroy();
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

function chunk(name, data) {
  const result = Buffer.allocUnsafe(data.length + 12);
  result.writeUInt32BE(data.length);
  result.write(name, 4, 4, 'ascii');
  data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}

// Chromium and CoreGraphics both limit individual bitmap sizes. Stream strips
// in device pixels through one zlib stream to keep memory independent of height.
async function writeLongPng(page, temp) {
  await page.insertCSS('html {scroll-behavior:auto !important;scrollbar-width:none} ::-webkit-scrollbar{display:none}');
  const height = await page.executeJavaScript(`(() => {
    const h = Math.max(1, Math.ceil(document.body.getBoundingClientRect().bottom));
    document.documentElement.style.minHeight = Math.ceil(h / ${TILE}) * ${TILE} + 'px';
    return h;
  })()`);
  const capture = async y => {
    const top = await page.executeJavaScript(`scrollTo(0, ${y}); new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(scrollY))))`);
    if (Math.abs(top - y) > 0.5) throw new Error('长图分页定位失败');
    return page.capturePage({ x: 0, y: 0, width: WIDTH, height: TILE });
  };
  let first = await capture(0);
  const { width, height: tileHeight } = first.getSize();
  const pixelHeight = Math.round(height * tileHeight / TILE);
  if (!width || !pixelHeight || pixelHeight > 0x7fffffff) throw new Error('长图尺寸异常');
  async function* rows() {
    for (let y = 0; y < height; y += TILE) {
      const image = first || await capture(y);
      first = null;
      const buffer = image.toBitmap();
      if (buffer.length !== width * tileHeight * 4) throw new Error('长图分辨率已改变，请重新导出');
      const lines = Math.min(tileHeight, pixelHeight - (y / TILE) * tileHeight);
      const rgb = Buffer.allocUnsafe((width * 3 + 1) * lines);
      // Electron on macOS/Windows provides opaque BGRA at the requested white background.
      let src = 0, dst = 0;
      for (let row = 0; row < lines; row++) {
        rgb[dst++] = 0; // PNG filter None
        for (let col = 0; col < width; col++, src += 4) {
          rgb[dst++] = buffer[src + 2];
          rgb[dst++] = buffer[src + 1];
          rgb[dst++] = buffer[src];
        }
      }
      yield rgb;
    }
  }
  async function* png(stream) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width);
    header.writeUInt32BE(pixelHeight, 4);
    header[8] = 8;
    header[9] = 2;
    yield Buffer.from('89504e470d0a1a0a', 'hex');
    yield chunk('IHDR', header);
    for await (const data of stream) yield chunk('IDAT', data);
    yield chunk('IEND', Buffer.alloc(0));
  }
  await pipeline(rows(), createDeflate(), png, fs.createWriteStream(temp, { flags: 'wx' }));
}

async function exportDocumentToFile(file, html, png, originalPage) {
  const temp = path.join(path.dirname(file), '.md-editor-' + randomUUID() + '.tmp');
  const writePdf = async page => {
    const data = await page.printToPDF({
      printBackground: true,
      margins: { top: 0.55, bottom: 0.55, left: 0.55, right: 0.55 },
    });
    await fsp.writeFile(temp, data, { flag: 'wx' });
  };
  try {
    if (html) await withDocument(html, png, page => png ? writeLongPng(page, temp) : writePdf(page));
    else if (!png) await writePdf(originalPage);
    else throw new Error('没有可导出的内容');
    await fsp.rename(temp, file);
    return { success: true, filePath: file };
  } finally {
    await fsp.unlink(temp).catch(() => {});
  }
}

module.exports = { exportDocumentToFile };

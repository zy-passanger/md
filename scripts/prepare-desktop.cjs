const fs = require('node:fs');
const path = require('node:path');
const { crc32, inflateSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { Script } = require('node:vm');
const root = path.join(__dirname, '..');
const out = path.join(root, '.cache', 'desktop');

function u32(n) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}

function iconPart(name, data) {
  return Buffer.concat([Buffer.from(name), u32(data.length + 8), data]);
}

// Recompress the existing PNG streams without decoding/re-encoding pixels,
// changing color profiles or dropping any app icon resolution.
async function compressPng(png) {
  if (png.readUInt32BE(0) !== 0x89504e47) return png;
  const chunks = [];
  let start = -1, end = 0;
  for (let pos = 8; pos < png.length;) {
    const length = png.readUInt32BE(pos);
    if (png.toString('ascii', pos + 4, pos + 8) === 'IDAT') {
      if (start === -1) start = pos;
      if (end && end !== pos) throw new Error('Non-contiguous PNG image data');
      chunks.push(png.subarray(pos + 8, pos + 8 + length));
      end = pos + 12 + length;
    }
    pos += length + 12;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const { zlibAsync } = require('@gfx/zopfli');
  const encoded = await zlibAsync(raw, { numiterations: 25 });
  if (!inflateSync(encoded).equals(raw)) throw new Error('Icon compression changed the source bytes');
  const payload = Buffer.concat([Buffer.from('IDAT'), encoded]);
  const packed = Buffer.concat([png.subarray(0, start), u32(encoded.length), payload, u32(crc32(payload)), png.subarray(end)]);
  return packed.length < png.length ? packed : png;
}

async function prepareIcons() {
  const input = fs.readFileSync(path.join(root, 'build', 'icon.icns'));
  const stamp = path.join(out, 'icon.checksum');
  const appIcon = path.join(out, 'icon.icns');
  const volumeIcon = path.join(out, 'volume.icns');
  const checksum = () => createHash('sha256').update(input).update(fs.readFileSync(__filename))
    .update(fs.readFileSync(appIcon)).update(fs.readFileSync(volumeIcon)).digest('hex');
  if ([stamp, appIcon, volumeIcon].every(p => fs.existsSync(p)) && checksum() === fs.readFileSync(stamp, 'utf8')) return;
  const all = [], small = [], seen = new Map();
  for (let pos = 8; pos < input.length;) {
    const name = input.toString('ascii', pos, pos + 4);
    const length = input.readUInt32BE(pos + 4);
    if (length < 8 || pos + length > input.length) throw new Error('Invalid ICNS length');
    const data = input.subarray(pos + 8, pos + length);
    const key = createHash('sha256').update(data).digest('hex');
    if (!seen.has(key)) seen.set(key, await compressPng(data));
    const entry = iconPart(name, seen.get(key));
    all.push(entry);
    // Finder's mounted disk gets the same artwork at up to 256 px.
    if (['ic04', 'ic05', 'ic07', 'ic08', 'ic11', 'ic12', 'ic13'].includes(name)) small.push(entry);
    pos += length;
  }
  fs.writeFileSync(appIcon, iconPart('icns', Buffer.concat(all)));
  fs.writeFileSync(volumeIcon, iconPart('icns', Buffer.concat(small)));
  fs.writeFileSync(stamp, checksum());
}

module.exports = async function prepareDesktop({ electronPlatformName }) {
  const { minifySync } = await import('rolldown/experimental');
  for (const dir of ['electron', 'mcp']) fs.mkdirSync(path.join(out, dir), { recursive: true });
  const wiki = minifySync('wiki.mjs', fs.readFileSync(path.join(root, 'electron/wiki.mjs'), 'utf8'),
    { module: true, compress: true, mangle: true });
  if (wiki.errors.length || !wiki.code) throw new Error('Minification failed for wiki.mjs');
  fs.writeFileSync(path.join(out, 'mcp/wiki.mjs'), wiki.code);
  for (const source of ['electron/main.js', 'electron/documents.js', 'electron/export.js',
    'electron/preload.js', 'electron/kb.js', 'mcp/server.js']) {
    const raw = fs.readFileSync(path.join(root, source), 'utf8');
    const result = minifySync(source, raw, { module: false, compress: true, mangle: true });
    if (result.errors.length || !result.code) throw new Error('Minification failed for ' + source);
    new Script(result.code, { filename: source });
    const dest = path.join(out, ['electron/kb.js', 'electron/documents.js'].includes(source) ? 'mcp/' + path.basename(source) : source);
    fs.writeFileSync(dest, result.code, { mode: source === 'mcp/server.js' ? 0o755 : 0o644 });
  }
  if (electronPlatformName === 'darwin') await prepareIcons();
};

if (require.main === module) module.exports({ electronPlatformName: process.platform });

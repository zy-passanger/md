import { buildImageMarkdownPath } from './markdown';

export type Paste = { text: string; images?: boolean };

// Compression is for large screenshots. Re-encoding a GIF, vector image or
// animated WebP through a canvas would silently turn it into a still bitmap.
async function shrinkScreenshot(blob: Blob) {
  if (blob.size <= 450 * 1024 || !/^image\/(png|jpeg)$/i.test(blob.type) ||
      typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') return blob;
  let bitmap: ImageBitmap | undefined;
  try {
    // A PNG can also be animated. Its acTL chunk must precede the first IDAT.
    if (blob.type === 'image/png' && await animatedPng(blob)) return blob;
    bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const context = canvas.getContext('2d');
    if (!context) return blob;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const compressed = await canvas.convertToBlob({ type: blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp', quality: 0.86 });
    if (compressed.size && compressed.size < blob.size) return compressed;
  } catch { /* Keep the original when decoding or encoding fails. */ }
  finally { bitmap?.close(); }
  return blob;
}

async function animatedPng(blob: Blob) {
  const head = new DataView(await blob.slice(0, 65536).arrayBuffer());
  for (let i = 8; i + 8 <= head.byteLength; i += head.getUint32(i) + 12) {
    const type = head.getUint32(i + 4);
    if (type === 0x6163544c) return true;  // acTL
    if (type === 0x49444154) return false; // IDAT
  }
  return true; // Unknown or unusually large header. Keep the original.
}

async function readImage(blob: Blob) {
  const image = await shrinkScreenshot(blob);
  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reader.onabort = () => reject(reader.error || new Error('无法读取图片'));
    reader.readAsDataURL(image);
  });
  return { base64Data, mimeType: image.type || 'image/png' };
}

async function saveImage(image: {base64Data: string; mimeType: string}, currentDocumentPath: string | null) {
  if (!image.base64Data) throw new Error('图片内容为空');
  if (window.electronAPI?.savePastedImage) {
    const result = await window.electronAPI.savePastedImage({ ...image, currentDocumentPath });
    if (result.success && result.markdownPath) return result.markdownPath;
    throw new Error(result.error || '无法保存图片');
  }
  return 'data:' + image.mimeType + ';base64,' + image.base64Data;
}

export async function imagePaste(files: File[], path: string | null, dropped = false): Promise<Paste> {
  const snippets: string[] = [];
  // Keep clipboard order and bound peak canvas memory when several images arrive.
  for (const file of files) {
    const localPath = dropped && (window.electronAPI?.getPathForFile?.(file) || (file as File & { path?: string }).path);
    const src = localPath ? buildImageMarkdownPath(localPath, path) : await saveImage(await readImage(file), path);
    const alt = dropped ? file.name.replace(/[\r\n]/g, ' ').replace(/([\\[\]])/g, '\\$1') : 'Image';
    snippets.push('![' + alt + '](' + src + ')');
  }
  return { text: snippets.join('\n'), images: true };
}

export async function clipboardPaste(path: string | null, plain: boolean): Promise<Paste | null> {
  const api = window.electronAPI;
  const text = api?.readClipboardText ? await api.readClipboardText() : await navigator.clipboard?.readText();
  if (text) return { text: text.replace(/\r\n?/g, '\n') };
  if (plain) return null;
  const image = await api?.readClipboardImage?.();
  return image?.base64Data ? { text: '![Image](' + await saveImage(image, path) + ')', images: true } : null;
}

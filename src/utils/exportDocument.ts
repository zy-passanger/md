import { mountDiagram } from './diagramSvg';
import type { ExportSkin, MermaidAPI } from '../types/editor';
import { ensureKatexLoaded, escapeHtml, renderMarkdownDocument } from './markdown';
import { getExportSkinCss, sanitizeExportBodyHtml } from './exportSkins';

let diagramId = 0;

// Export the current source, even while the deferred preview is one edit behind or hidden.
export async function renderExportBody(source: string, path: string | null, mermaid: () => Promise<MermaidAPI>) {
  let rendered = renderMarkdownDocument(source, path);
  if (rendered.needsKatex && await ensureKatexLoaded()) rendered = renderMarkdownDocument(source, path);
  const body = document.createElement('div');
  body.innerHTML = rendered.renderedHtml;
  // Native MathML works offline without leaking a second copy of every formula
  // or requiring the editor's local fonts and stylesheets.
  body.querySelectorAll('.katex').forEach((node) => {
    const math = node.querySelector('math');
    if (math) node.replaceWith(math);
  });
  for (const node of Array.from(body.querySelectorAll<HTMLElement>('.mermaid'))) {
    const text = node.dataset.source || node.textContent || '';
    try {
      const api = await mermaid();
      const result = await api.render('export-diagram-' + (++diagramId), text);
      mountDiagram(node, result.svg);
    } catch {
      // Preserve invalid diagram source in the export.
      const pre = document.createElement('pre');
      pre.textContent = text;
      node.replaceWith(pre);
    }
  }
  body.querySelectorAll('input.task-list-item-checkbox').forEach((input) => {
    input.replaceWith(document.createTextNode(input.hasAttribute('checked') ? '☑ ' : '☐ '));
  });
  body.querySelectorAll('button, select, textarea, input, script').forEach(node => node.remove());
  for (const node of body.querySelectorAll('*')) {
    for (const attr of Array.from(node.attributes)) {
      if (attr.name.startsWith('data-') || attr.name.startsWith('on') || attr.name === 'contenteditable') {
        node.removeAttribute(attr.name);
      }
    }
  }
  let html = body.innerHTML;
  if (html.includes('file://') && window.electronAPI?.inlineLocalImagesHtml) {
    const result = await window.electronAPI.inlineLocalImagesHtml({ htmlDocument: html });
    if (result.success) html = result.htmlDocument;
  }
  return html;
}

export function buildExportDocument(body: string, title: string, skin: ExportSkin, forWord = false) {
  const cleanHtml = sanitizeExportBodyHtml(body, skin, { forWord, wrapCodeInTable: true });
  const namespaces = forWord
    ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"'
    : '';
  return `<!DOCTYPE html>
<html lang="zh-CN"${namespaces}>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http: file:; style-src 'unsafe-inline'">
  <title>${escapeHtml(title)}</title>
  <style>
    ${getExportSkinCss(skin)}
    .mermaid, .katex-block { text-align: center; margin: 1em auto; }
    svg, math { max-width: 100%; }
    .task-list-item { list-style: none; }
    body { overflow-wrap: anywhere; }
    tr, img, math, svg { break-inside: avoid; }
    h1, h2, h3, h4 { break-after: avoid; }
    table.export-code-table tr:nth-child(even) td { background: inherit; }
    table.export-code-table tr { break-inside: auto; }
  </style>
</head>
<body>${cleanHtml}</body></html>`;
}

// Mermaid reuses ids such as "arrowhead" and "flowchart-A-0" across
// diagrams. Scope each mounted copy, including cached SVG and the lightbox.
// Only rewrite references in attributes or CSS, never labels or source text.
let nextDiagram = 0;

export function mountDiagram(container: Element, markup: string) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  const fragment = template.content;
  const ids = new Map<string, string>();
  const prefix = 'diagram-' + (++nextDiagram) + '-';
  fragment.querySelectorAll('[id]').forEach(node => {
    if (!node.id) return;
    const scoped = prefix + node.id;
    ids.set(node.id, scoped);
    node.id = scoped;
  });
  if (ids.size) {
    const urls = (value: string) => value.replace(/url\(\s*(['"]?)#([^\s'")]+)\1\s*\)/g,
      (token, _quote, id) => ids.has(id) ? 'url(#' + ids.get(id) + ')' : token);
    fragment.querySelectorAll('style').forEach(style => {
      const css = urls(style.textContent ?? '');
      style.textContent = css.replace(/[^{}]+(?=\{)/g, selector =>
        selector.replace(/#([\w-]+)/g, (token, id) => ids.has(id) ? '#' + ids.get(id) : token));
    });
    fragment.querySelectorAll('[marker-start],[marker-mid],[marker-end],[clip-path],[filter],[mask],[fill],[stroke],[style],[href],[*|href],[aria-labelledby],[aria-describedby]').forEach(node => {
      for (const attr of Array.from(node.attributes)) {
        const value = attr.value;
        if (attr.localName === 'href' && value[0] === '#' && ids.has(value.slice(1))) {
          attr.value = '#' + ids.get(value.slice(1));
        } else if (attr.name === 'aria-labelledby' || attr.name === 'aria-describedby') {
          attr.value = value.replace(/\S+/g, id => ids.get(id) ?? id);
        } else if (value.includes('url(')) {
          attr.value = urls(value);
        }
      }
    });
  }
  container.replaceChildren(fragment);
}

export function uniqueDiagramSvg(markup: string) {
  const container = document.createElement('div');
  mountDiagram(container, markup);
  return container.innerHTML;
}

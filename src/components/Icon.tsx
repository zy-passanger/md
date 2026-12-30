// A single 24px grid keeps controls consistent in React and contenteditable toolbars.
const paths = {
  add: 'M12 5v14M5 12h14',
  link: 'm9.5 14.5 5-5m-4-3 2.2-2.2a5 5 0 1 1 7 7l-2.2 2.2m-4 4-2.2 2.2a5 5 0 1 1-7-7l2.2-2.2',
  close: 'm6 6 12 12M6 18 18 6',
  detach: 'M7 17 18 6M8 6h10v10',
  merge: 'M17 7 6 18M6 8v10h10',
  pin: 'm15 3 6 6m-7-5L8 9H5l-2 2 10 10 2-2v-3l5-6M8 16l-5 5',
  left: 'm14.5 6-6 6 6 6',
  right: 'm9.5 6 6 6-6 6',
  down: 'm6 9.5 6 6 6-6',
  up: 'm6 14.5 6-6 6 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  files: 'M3 4h12v11H3zM8 19h11V8',
  library: 'M4 5v14m5-16v16m4-14v14m3-14 4 14',
  appearance: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18Zm0 0v18m4-16v14m3-12v10',
  window: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 9h18M6 6.5h.1m3 0h.1',
  export: 'M12 15V3m-4 4 4-4 4 4M6 10H5q-2 0-2 2v7q0 2 2 2h14q2 0 2-2v-7q0-2-2-2h-1',
  settings: 'M10 3h4l.6 2.4 2 .9 2.3-1.2 2 3.6-1.8 1.7v3.2l1.8 1.7-2 3.6-2.3-1.2-2 .9L14 21h-4l-.6-2.4-2-.9-2.3 1.2-2-3.6 1.8-1.7v-3.2L3.1 8.7l2-3.6 2.3 1.2 2-.9ZM15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0Z',
  tools: 'M3 5h10m4 0h4M3 12h4m4 0h10M3 19h10m4 0h4M13 3v4m-6 3v4m6 3v4',
  outline: 'M8 5h13M8 12h9M8 19h11M3 5h.6M3 12h.6M3 19h.6',
  sidebar: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  editor: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM7 8h10M7 12h10M7 16h6',
  split: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM12 4v16',
  preview: 'M2 12Q6 5 12 5t10 7q-4 7-10 7T2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  folder: 'M2.5 6q0-2 2-2h5l2.5 3h7.5q2 0 2 2v9q0 2-2 2h-15q-2 0-2-2Z',
  doc: 'M5 5q0-2 2-2h7l5 5v11q0 2-2 2H7q-2 0-2-2ZM14 3v6h5M9 13h6m-6 4h4',
  refresh: 'M20 9a8.4 8.4 0 1 0 0 6m0-11v5h-5',
  git: 'M6 4v12m0 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5Zm0 0c0-5 12 0 12-8m0 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5Z',
  wrap: 'M3 5h18M3 11h14a4 4 0 0 1 0 8h-5m3-3-3 3 3 3M3 18h4',
  copy: 'M8 10q0-2 2-2h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2ZM4 16q-1 0-1-2V5q0-2 2-2h9q2 0 2 1',
  lines: 'M10 5h11M10 12h11M10 19h11M3 4l2-1v5m-1.5 0h3M3 15a2 2 0 1 1 3.5 1.3L3 20h4',
  collapse: 'm7 4 5 5 5-5M7 20l5-5 5 5',
  expand: 'm7 9 5-5 5 5M7 15l5 5 5-5',
  format: 'M3 5h18M8 10h11M8 15h7M3 20h18M3 10l2 2.5L3 15',
  check: 'm4 12 5 5L20 6',
  trash: 'M3 6h18m-12 0V3h6v3M5 6l1 13q0 2 2 2h8q2 0 2-2l1-13m-9 4v7m4-7v7',
};
type Name = keyof typeof paths;
export function Icon({ name, size = 16, className = '' }: { name: Name; size?: number; className?: string }) {
  return <svg width={size} height={size} className={'ui-icon ' + className} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}

export function labelTool(button: HTMLButtonElement, icon: Name, text: string) {
  const ns = 'http://www.w3.org/2000/svg';
  let svg = button.querySelector('svg');
  let label = button.querySelector('span');
  if (!svg || !label) {
    svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.appendChild(document.createElementNS(ns, 'path'));
    label = document.createElement('span');
    button.replaceChildren(svg, label);
  }
  const path = svg.firstElementChild!;
  if (path.getAttribute('d') !== paths[icon]) path.setAttribute('d', paths[icon]);
  if (label.textContent !== text) label.textContent = text;
  button.setAttribute('aria-label', text);
  if (!button.title) button.title = text;
}

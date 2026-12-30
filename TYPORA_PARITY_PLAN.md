# Typora Feature Parity Plan

Updated for MD Editor 1.1.0 on 2026-12-30

## Priority 0: Markdown syntax compatibility

- [x] Task lists: render GitHub-style task list syntax and support preview interaction
- [x] Footnotes: support `[^id]` references and footnote definitions
- [x] `[toc]` syntax: render inline table of contents block from document headings
- [x] YAML Front Matter: detect front matter and render it without breaking the body
- [x] Highlight syntax: support `==highlight==`
- [x] Subscript syntax: support `H~2~O`
- [x] Superscript syntax: support `x^2^`
- [x] Emoji shortcodes: support `:smile:`
- [x] Mermaid code fences: render diagrams instead of plain code blocks

## Priority 1: Editing and preview workflow

- [x] Task list interaction: clicking a preview checkbox updates markdown source
- [x] Link interaction: command-click links in preview to open targets
- [x] Image drag and drop: dropping image files inserts markdown image syntax
- [x] TOC experience: keep existing side TOC and make inline `[toc]` consistent with it

## Priority 2: Typora-like enhancement gaps

- [x] Table editing toolbar, row/column actions, spreadsheet paste and keyboard navigation
- [x] Inline editors for links, formulas and diagrams in the live preview
- [ ] Expand raw Markdown in place for every inline formatting type
- [x] Slash menus in source and preview for tables, formulas and diagrams
- [x] Preferences panel for workspace, autosave, line numbers, images, mini window and storage
- [ ] Per-extension Markdown syntax switches

## Overall test status

- [x] `npm run build`
- [x] `npm run electron:build:mac`
- [x] Packaged app launch smoke test

## Progress log

- [x] White screen in packaged build fixed
- [x] First `Cmd+N` no longer loses the current document content
- [x] Priority 0 syntax compatibility pass completed
- [x] Priority 1 editing workflow pass completed
- [x] Local link checking, heading completion, quoted table cells and large version diffs
- [x] Desktop regression coverage for direct editing, exports and isolated workspace recovery
- [x] End-to-end build and packaged app smoke test completed

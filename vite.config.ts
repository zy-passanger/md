import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// Strip fallback URLs before Vite resolves assets. Removing files from the
// emitted bundle leaves stale font URLs in CSS when minifier whitespace changes.
function woff2Only(): Plugin {
  return {
    name: 'katex-woff2-only',
    enforce: 'pre',
    transform(source, id) {
      if (!/\/katex\/dist\/katex(?:\.min)?\.css(?:$|\?)/.test(id)) return;
      return source.replace(/,\s*url\([^)]*KaTeX_[^)]*\.(?:woff|ttf)\)\s*format\(["']?(?:woff|truetype)["']?\)/gi, '');
    },
  };
}

export default defineConfig({
  plugins: [react(), woff2Only()],
  base: './',
  root: './src',
  build: {
    target: 'chrome146',
    modulePreload: { polyfill: false },
    outDir: '../dist',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // Lezer is shared by language support and CodeMirror. Keep the
        // independent diagram engines and math runtime on demand.
        codeSplitting: {
          groups: [
            { name: 'lezer', test: /\/@lezer\//, priority: 20 },
            { name: 'codemirror', test: /\/@codemirror\//, priority: 10 },
            { name: 'react', test: /\/node_modules\/(react|scheduler|react-dom)\// },
            { name: 'markdown', test: /\/node_modules\/markdown-it/ },
          ],
        },
      },
    },
  },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: { port: 3000 },
});

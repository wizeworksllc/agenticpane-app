/** Makes App/Web/term.html, the terminal page of the iPhone and iPad app: one file, with its code and style inside. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ios = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(ios, '..', 'web');
const need = createRequire(path.join(web, 'package.json'));
const { buildSync } = createRequire(need.resolve('vite'))('esbuild');
const desktop = path.join(ios, '..', 'desktop');
const text = (contents, loader, dir) =>
  buildSync({
    stdin: { contents, loader, resolveDir: dir },
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    target: 'safari18',
    charset: 'ascii',
    legalComments: 'none',
    nodePaths: [path.join(desktop, 'node_modules'), path.join(web, 'node_modules')],
  }).outputFiles[0].text.trim();
const js = text(`import './term/page.ts'`, 'ts', ios).replaceAll('</script', '<\\/script');
const css = text(`@import '@xterm/xterm/css/xterm.css';`, 'css', desktop);
const style = `:root{--font-mono:ui-monospace,Menlo;--terminal-background:#101214;--terminal-foreground:#f5f5f5;--terminal-selection:#3b82f666}
html,body{margin:0;height:100%;background:#101214;overflow:hidden;-webkit-text-size-adjust:100%;overscroll-behavior:none}
#term{position:absolute;inset:8px;overflow:auto;scrollbar-width:none;touch-action:none;-webkit-touch-callout:none}
.xterm .xterm-helper-textarea{font-size:16px}`;
const hash = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hash(js)}; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>Terminal</title><style>${css}
${style}</style></head><body><div id="term"></div><script>${js}</script></body></html>
`;
fs.mkdirSync(path.join(ios, 'App', 'Web'), { recursive: true });
fs.writeFileSync(path.join(ios, 'App', 'Web', 'term.html'), html);
console.log(`term.html ${Math.round(html.length / 1024)} KB`);

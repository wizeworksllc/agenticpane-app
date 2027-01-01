/**
 * Makes the pictures of the iPhone and iPad app from the web app: logos of the tools, tiles of projects, computers.
 * Also test data, so that a project has the same color everywhere. Run it again after a change in looks.tsx or logos.tsx:
 * node apps/ios/make-looks.mjs
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ios = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(ios, '..', 'web');
const need = createRequire(path.join(web, 'package.json'));
const { buildSync } = createRequire(need.resolve('vite'))('esbuild');
const out = path.join(ios, 'build', 'looks.cjs');
// The web code expects a browser when it loads.
Object.assign(globalThis, {
  location: new URL('http://localhost/'),
  window: Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }),
  document: Object.assign(new EventTarget(), { documentElement: { dataset: {} } }),
});
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem() {}, removeItem() {} } });
buildSync({
  stdin: {
    contents: `export * from './looks.tsx'; export * from './logos.tsx'; export { plain } from './agents.ts';
      export { renderToStaticMarkup as draw } from 'react-dom/server'; export { createElement as h } from 'react';`,
    resolveDir: path.join(web, 'src'),
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  jsx: 'automatic',
  define: { 'import.meta.env': '{}' },
  outfile: out,
  logLevel: 'error',
});
const w = need(out);

const assets = path.join(ios, 'App', 'Assets.xcassets', 'Looks');
fs.rmSync(assets, { recursive: true, force: true });
const json = (dir, o) => fs.writeFileSync(path.join(dir, 'Contents.json'), `${JSON.stringify(o, null, 2)}\n`);
const info = { author: 'xcode', version: 1 };
fs.mkdirSync(assets, { recursive: true });
json(assets, { info });
function save(name, svg, template) {
  const dir = path.join(assets, `${name}.imageset`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, `${name}.svg`), `${svg}\n`);
  json(dir, {
    images: [{ filename: `${name}.svg`, idiom: 'universal' }],
    info,
    properties: {
      'preserves-vector-representation': true,
      'template-rendering-intent': template ? 'template' : 'original',
    },
  });
}
const svg = (box, inner) => {
  const [, , width, height] = box.split(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box}">${inner}</svg>`;
};
const inner = (s) => s.replace(/^<svg[^>]*>|<\/svg>$/g, '');

const ink = /<linearGradient.*<\/linearGradient>/.exec(w.draw(w.h(w.LogoInk)))[0];
for (const cli of ['claude', 'codex', 'copilot', 'shell']) {
  const body = inner(w.draw(w.h(w.ToolLogo, { cli }))).replace(/<title>.*?<\/title>/, '');
  save(`tool-${cli}`, svg('0 0 36 36', (cli === 'codex' ? `<defs>${ink}</defs>` : '') + body), false);
}
const line = (width) =>
  `fill="none" stroke="#000" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;
for (const kind of ['mini', 'laptop', 'desktop'])
  save(`machine-${kind}`, svg('0 0 24 20', `<g ${line(2)}>${inner(w.draw(w.h(w.MachineIcon, { kind })))}</g>`), true);
for (const [name, icon] of Object.entries(w.ICONS))
  save(`project-${name}`, svg('0 0 24 24', `<g ${line(2.1)}>${w.draw(icon)}</g>`), true);
for (let pattern = 0; pattern < 8; pattern++) {
  const tile = w.draw(w.h(w.Tile, { look: { ...w.lookOf('x'), pattern }, size: 40 }));
  save(`pattern-${pattern}`, svg('0 0 40 40', `<g fill="#000">${/opacity="\.18">(.*?)<\/g>/.exec(tile)[1]}</g>`), true);
}

const names = [
  'AgenticPane',
  'wize-infrastructure',
  'profiler',
  ' Two Words ',
  'a',
  'Ünï cödé',
  '日本語',
  'x.y_z',
  '🚀 rocket',
  '',
];
const texts = [
  '**Two things** changed:\n\n- `src/app.ts` has it\n- see [the notes](https://example.com/n)',
  '```ts\nconst a = 1\n```\nDone .',
  '# Title\n---\nIt works , really',
];
fs.writeFileSync(
  path.join(ios, 'AgenticPaneKit', 'Tests', 'AgenticPaneKitTests', 'Fixtures', 'looks.json'),
  `${JSON.stringify({ looks: names.map((name) => ({ name, ...w.lookOf(name) })), plain: texts.map((text) => ({ text, plain: w.plain(text) })) }, null, 1)}\n`,
);
console.log(`${fs.readdirSync(assets).length - 1} pictures`);

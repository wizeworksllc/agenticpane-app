/**
 * Writes the names, copyright notices and licenses of the open source software that we ship.
 * node scripts/notices.mjs <file>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (d) => JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8'));
/** Where Node finds `name` from the folder `from`. */
function find(name, from) {
  for (let d = fs.realpathSync(from); ; d = path.dirname(d)) {
    const at = path.join(d, 'node_modules', name);
    if (fs.existsSync(path.join(at, 'package.json'))) return fs.realpathSync(at);
    if (d === path.dirname(d)) return null;
  }
}
const seen = new Map();
const unknown = new Set();
/** Tools that only build or test. What they make has none of their code. */
const TOOLS = /^(@types\/|@tailwindcss\/|@vitejs\/|vite$|vitest$|typescript$|electron$|electron-|playwright|tailwindcss$|@biomejs|esbuild$|@electron\/)/;
function walk(dir, ours) {
  const p = read(dir);
  const names = Object.keys({ ...p.dependencies, ...p.optionalDependencies, ...(ours ? p.devDependencies : {}) });
  for (const name of names) {
    if (TOOLS.test(name)) continue;
    const at = find(name, dir);
    if (!at) {
      unknown.add(`${name} (from ${p.name})`);
      continue;
    }
    const q = read(at);
    const key = `${q.name}@${q.version}`;
    if (seen.has(key)) continue;
    const mine = !at.includes('node_modules');
    seen.set(key, mine ? null : { at, q });
    walk(at, mine);
  }
}
for (const a of ['desktop', 'web', 'cloud']) walk(path.join(root, 'apps', a), true);

const MIT = (who) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const parts = [];
const noText = [];
const kinds = {};
for (const [key, v] of [...seen].filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b))) {
  const { at, q } = v;
  const kind = typeof q.license === 'string' ? q.license : (q.license?.type ?? q.licenses?.[0]?.type ?? 'not stated');
  kinds[kind] = (kinds[kind] ?? 0) + 1;
  const files = fs.readdirSync(at).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f) && fs.statSync(path.join(at, f)).isFile());
  let text = files.map((f) => fs.readFileSync(path.join(at, f), 'utf8').trim()).join('\n\n');
  if (!text) {
    const who = (typeof q.author === 'string' ? q.author : q.author?.name) ?? `the authors of ${q.name}`;
    if (kind === 'MIT') text = MIT(who);
    else noText.push(`${key} (${kind})`);
  }
  const home = q.homepage ?? (typeof q.repository === 'string' ? q.repository : q.repository?.url) ?? '';
  parts.push(`${key}\nLicense: ${kind}${home ? `\n${home}` : ''}\n\n${text || `See ${home}`}`);
}
parts.push(`lobe-icons (the drawings of the tool logos)\nLicense: MIT\nhttps://github.com/lobehub/lobe-icons\nThe logos themselves are trademarks of their owners.\n\n${MIT('LobeHub')}`);
const line = `\n\n${'='.repeat(80)}\n\n`;
fs.writeFileSync(process.argv[2], `Open source software in AgenticPane\n\nAgenticPane contains the software below. Each part is under its own license.${line}${parts.join(line)}\n`);
console.log(`${parts.length} parts`, kinds);
if (noText.length) console.log('No license text:', noText.join(', '));
if (unknown.size) console.log('Not installed here:', [...unknown].join(', '));

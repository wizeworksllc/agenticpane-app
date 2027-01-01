/** Checks the lengths in listing.md. node apps/ios/store/check.mjs */
import fs from 'node:fs';

const text = fs.readFileSync(new URL('./listing.md', import.meta.url), 'utf8');
for (const [, name, max, body] of text.matchAll(/^## (.+?) \((\d+)\)\n\n([\s\S]*?)(?=\n\n## |\n*$(?![\s\S]))/gm)) {
  const n = name === 'Keywords' ? Buffer.byteLength(body) : body.length;
  console.log(`${n > Number(max) ? 'TOO LONG' : 'ok'} ${name}: ${n} of ${max}`);
  if (n > Number(max)) process.exitCode = 1;
}

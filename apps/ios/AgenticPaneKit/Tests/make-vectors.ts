/**
 * Writes what our own TypeScript code makes, so that the Swift code can prove it makes the same bytes.
 * Run again after a change in packages/remote: node apps/ios/AgenticPaneKit/Tests/make-vectors.ts
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import {
  codeOf,
  commitOf,
  fingerprintOf,
  Initiator,
  keyFromPrivate,
  Line,
  Responder,
  toHex,
} from '../../../../packages/remote/src/index.ts';

/** The same bytes every time, so that the file changes only when the code does. */
function bytes(name: string, n: number) {
  const out = new Uint8Array(n);
  for (let at = 0, i = 0; at < n; i++) {
    const h = createHash('sha256').update(`${name} ${i}`).digest();
    out.set(h.subarray(0, Math.min(32, n - at)), at);
    at += 32;
  }
  return out;
}
const hashes = [0, 1, 3, 31, 32, 63, 64, 65, 127, 128, 129, 200, 1000, 4096].map((n) => {
  const b = bytes(`hash ${n}`, n);
  return { input: toHex(b), blake2s: createHash('blake2s256').update(b).digest('hex') };
});
const pairs = Array.from({ length: 20 }, (_, i) => {
  const [a, b, c, d] = ['computer', 'browser', 'cn', 'bn'].map((k) => bytes(`${k} ${i}`, 32)) as [
    Uint8Array,
    Uint8Array,
    Uint8Array,
    Uint8Array,
  ];
  return {
    computer: toHex(a),
    browser: toHex(b),
    computerNonce: toHex(c),
    browserNonce: toHex(d),
    commit: toHex(commitOf(d)),
    code: codeOf(a, b, c, d),
    fingerprint: fingerprintOf(a),
  };
});
const key = (n: string) => keyFromPrivate(bytes(n, 32));
const resp = key('resp');
const i = new Initiator(key('init'), resp.publicKey, { ephemeral: key('init e') });
const r = new Responder(resp, { ephemeral: key('resp e') });
const first = await i.first();
await r.first(first);
const hello = { t: 'hello', v: 1, computer: 'Mini é 1', paired: false, rights: null };
const two = await r.second(new TextEncoder().encode(JSON.stringify(hello)));
await i.second(two.message);
const line = new Line(two);
// Longer than one Noise message, so it comes in parts.
const long = { t: 'event', ev: { ev: 'x', text: 'ü'.repeat(70_000) } };
const messages = [{ t: 'asking' }, long, { t: 'refused', reason: 'no' }].map((m) => ({
  json: JSON.stringify(m).length > 300 ? null : JSON.stringify(m),
  parts: line.seal(m).map((p) => Buffer.from(p).toString('base64')),
}));
fs.writeFileSync(
  new URL('./AgenticPaneKitTests/Fixtures/vectors.json', import.meta.url),
  `${JSON.stringify({ hashes, pairs, line: { init: toHex(bytes('init', 32)), initE: toHex(bytes('init e', 32)), resp: toHex(resp.publicKey), first: toHex(first), second: toHex(two.message), messages } })}\n`,
);

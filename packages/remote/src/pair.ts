/**
 * Pairing: a person checks that the computer and the browser show the same 6 digits.
 *
 * The digits come from both public keys and from two random numbers. The browser commits to its number first
 * (it sends only a hash), then the computer sends its number, then the browser shows its own. So a server in the
 * middle cannot try many keys until the digits match: when it must pick, it does not know the number that comes
 * last. It gets one try in a million, and a person must also click Allow. (The same idea as Bluetooth numeric
 * comparison.)
 */
import { blake2s } from '@noble/hashes/blake2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { concat, sameBytes } from './noise.ts';

const enc = new TextEncoder();
export const NONCE_BYTES = 32;

export const newNonce = () => randomBytes(NONCE_BYTES);

export function commitOf(nonce: Uint8Array): Uint8Array {
  return blake2s(concat(enc.encode('AgenticPane pair v1 commit'), nonce));
}

export function checkCommit(commit: Uint8Array, nonce: Uint8Array): boolean {
  return nonce.length === NONCE_BYTES && sameBytes(commitOf(nonce), commit);
}

/** Six digits, as "482 913". */
export function codeOf(
  computerPublic: Uint8Array,
  browserPublic: Uint8Array,
  computerNonce: Uint8Array,
  browserNonce: Uint8Array,
): string {
  const h = blake2s(
    concat(enc.encode('AgenticPane pair v1 code'), computerPublic, browserPublic, computerNonce, browserNonce),
  );
  const n = new DataView(h.buffer, h.byteOffset, 8).getBigUint64(0) % 1_000_000n;
  const s = n.toString().padStart(6, '0');
  return `${s.slice(0, 3)} ${s.slice(3)}`;
}

/** A short name for a public key, to show next to a browser or a computer. */
export function fingerprintOf(publicKey: Uint8Array): string {
  const h = blake2s(concat(enc.encode('AgenticPane key name v1'), publicKey));
  return Array.from(h.subarray(0, 6), (x) => x.toString(16).padStart(2, '0'))
    .join('')
    .replace(/(.{4})(?=.)/g, '$1-');
}

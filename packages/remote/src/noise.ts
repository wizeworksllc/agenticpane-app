/**
 * The Noise IK handshake (Noise_IK_25519_ChaChaPoly_BLAKE2s), as the Noise spec, revision 34, writes it.
 * The browser starts (it knows the public key of the computer), and the computer answers.
 * Only audited parts do the math: X25519, ChaCha20-Poly1305 and BLAKE2s from the @noble libraries.
 * This file runs in Node and in a browser, so it uses only Uint8Array.
 */
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { blake2s } from '@noble/hashes/blake2.js';
import { hmac } from '@noble/hashes/hmac.js';

export const PROTOCOL = 'Noise_IK_25519_ChaChaPoly_BLAKE2s';
/** The largest Noise message. */
export const MAX_MESSAGE = 65535;
const TAG = 16;
export const MAX_PLAINTEXT = MAX_MESSAGE - TAG;

/** A key pair whose private half can stay hidden, for example in WebCrypto. */
export interface StaticKey {
  publicKey: Uint8Array;
  dh(theirPublic: Uint8Array): Promise<Uint8Array> | Uint8Array;
}

/** A key pair in memory. The ephemeral keys of each handshake are always of this kind. */
export function keyFromPrivate(privateKey: Uint8Array): StaticKey & { privateKey: Uint8Array } {
  return {
    privateKey,
    publicKey: x25519.getPublicKey(privateKey),
    dh: (pub) => x25519.getSharedSecret(privateKey, pub),
  };
}

export function newKey() {
  return keyFromPrivate(x25519.utils.randomSecretKey());
}

const enc = new TextEncoder();
const EMPTY = new Uint8Array(0);

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

const hmacOf = (key: Uint8Array, data: Uint8Array) => hmac(blake2s, key, data);

function hkdf(ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const temp = hmacOf(ck, ikm);
  const one = hmacOf(temp, Uint8Array.of(1));
  const two = hmacOf(temp, concat(one, Uint8Array.of(2)));
  return [one, two];
}

/** One direction of an encrypted line. The counter must never repeat, so a lost or reordered message ends the line. */
export class CipherState {
  private k: Uint8Array | null;
  private n = 0n;
  constructor(k: Uint8Array | null = null) {
    this.k = k;
  }
  get hasKey() {
    return this.k !== null;
  }
  private nonce() {
    if (this.n >= 2n ** 64n - 1n) throw new Error('This line used all its numbers. Connect again.');
    const out = new Uint8Array(12);
    new DataView(out.buffer).setBigUint64(4, this.n, true);
    this.n++;
    return out;
  }
  encrypt(ad: Uint8Array, plain: Uint8Array): Uint8Array {
    if (!this.k) return plain;
    return chacha20poly1305(this.k, this.nonce(), ad).encrypt(plain);
  }
  decrypt(ad: Uint8Array, data: Uint8Array): Uint8Array {
    if (!this.k) return data;
    // A failed message also uses its number: the line is then broken for good, as it must be.
    return chacha20poly1305(this.k, this.nonce(), ad).decrypt(data);
  }
}

class SymmetricState {
  h: Uint8Array;
  ck: Uint8Array;
  cs = new CipherState();
  constructor(prologue: Uint8Array) {
    const name = enc.encode(PROTOCOL);
    this.h = name.length <= 32 ? concat(name, new Uint8Array(32 - name.length)) : blake2s(name);
    this.ck = this.h;
    this.mixHash(prologue);
  }
  mixHash(data: Uint8Array) {
    this.h = blake2s(concat(this.h, data));
  }
  mixKey(ikm: Uint8Array) {
    const [ck, k] = hkdf(this.ck, ikm);
    this.ck = ck;
    this.cs = new CipherState(k);
  }
  encryptAndHash(plain: Uint8Array) {
    const out = this.cs.encrypt(this.h, plain);
    this.mixHash(out);
    return out;
  }
  decryptAndHash(data: Uint8Array) {
    const out = this.cs.decrypt(this.h, data);
    this.mixHash(data);
    return out;
  }
  split(): [CipherState, CipherState] {
    const [a, b] = hkdf(this.ck, EMPTY);
    return [new CipherState(a), new CipherState(b)];
  }
}

/** The result of a handshake: one cipher to send, one to receive, and the hash that names this connection. */
export interface Done {
  send: CipherState;
  receive: CipherState;
  handshakeHash: Uint8Array;
  /** The static public key of the other side, as the handshake proved it. */
  remoteStatic: Uint8Array;
}

export interface HandshakeOptions {
  prologue?: Uint8Array;
  /** Only for tests: a fixed ephemeral key. */
  ephemeral?: StaticKey;
}

const DH_LEN = 32;

/** The browser side. It must know the public key of the computer before it starts. */
export class Initiator {
  private ss: SymmetricState;
  private s: StaticKey;
  private rs: Uint8Array;
  private e: StaticKey;
  constructor(s: StaticKey, remoteStatic: Uint8Array, o: HandshakeOptions = {}) {
    this.s = s;
    this.rs = remoteStatic;
    this.e = o.ephemeral ?? newKey();
    this.ss = new SymmetricState(o.prologue ?? EMPTY);
    this.ss.mixHash(remoteStatic);
  }
  /** -> e, es, s, ss */
  async first(payload: Uint8Array = EMPTY): Promise<Uint8Array> {
    const ss = this.ss;
    ss.mixHash(this.e.publicKey);
    ss.mixKey(await this.e.dh(this.rs));
    const s = ss.encryptAndHash(this.s.publicKey);
    ss.mixKey(await this.s.dh(this.rs));
    return concat(this.e.publicKey, s, ss.encryptAndHash(payload));
  }
  /** <- e, ee, se */
  async second(message: Uint8Array): Promise<Done & { payload: Uint8Array }> {
    if (message.length < DH_LEN + TAG || message.length > MAX_MESSAGE) throw new Error('This answer is not right.');
    const ss = this.ss;
    const re = message.subarray(0, DH_LEN);
    ss.mixHash(re);
    ss.mixKey(await this.e.dh(re));
    ss.mixKey(await this.s.dh(re));
    const payload = ss.decryptAndHash(message.subarray(DH_LEN));
    const [send, receive] = ss.split();
    return { send, receive, handshakeHash: ss.h, remoteStatic: this.rs, payload };
  }
}

/** The computer side. It learns who the browser is from the first message. */
export class Responder {
  private ss: SymmetricState;
  private s: StaticKey;
  private e: StaticKey;
  private re: Uint8Array | null = null;
  private rs: Uint8Array | null = null;
  constructor(s: StaticKey, o: HandshakeOptions = {}) {
    this.s = s;
    this.e = o.ephemeral ?? newKey();
    this.ss = new SymmetricState(o.prologue ?? EMPTY);
    this.ss.mixHash(s.publicKey);
  }
  /** Reads `-> e, es, s, ss`. Returns the static key of the browser, so the caller can decide to go on. */
  async first(message: Uint8Array): Promise<{ remoteStatic: Uint8Array; payload: Uint8Array }> {
    if (message.length < DH_LEN + DH_LEN + TAG + TAG || message.length > MAX_MESSAGE)
      throw new Error('This hello is not right.');
    const ss = this.ss;
    this.re = message.slice(0, DH_LEN);
    ss.mixHash(this.re);
    ss.mixKey(await this.s.dh(this.re));
    this.rs = ss.decryptAndHash(message.subarray(DH_LEN, DH_LEN + DH_LEN + TAG));
    ss.mixKey(await this.s.dh(this.rs));
    const payload = ss.decryptAndHash(message.subarray(DH_LEN + DH_LEN + TAG));
    return { remoteStatic: this.rs, payload };
  }
  /** Writes `<- e, ee, se`. */
  async second(payload: Uint8Array = EMPTY): Promise<Done & { message: Uint8Array }> {
    if (!this.re || !this.rs) throw new Error('Read the hello first.');
    const ss = this.ss;
    ss.mixHash(this.e.publicKey);
    ss.mixKey(await this.e.dh(this.re));
    ss.mixKey(await this.e.dh(this.rs));
    const message = concat(this.e.publicKey, ss.encryptAndHash(payload));
    const [receive, send] = ss.split();
    return { send, receive, handshakeHash: ss.h, remoteStatic: this.rs, message };
  }
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export function fromHex(s: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/i.test(s)) throw new Error('This is not hex.');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export { concat };

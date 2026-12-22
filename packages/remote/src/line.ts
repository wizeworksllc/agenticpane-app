/**
 * Messages over an encrypted line. A message is JSON. A long message (a terminal screen) is cut into parts,
 * because one Noise message holds at most 64 KiB. Each part is one binary WebSocket message.
 */
import { type CipherState, concat, type Done, MAX_PLAINTEXT } from './noise.ts';

/** The most that one message may hold after it is put together again. */
export const MAX_JOINED = 32 * 1024 * 1024;
const MORE = 1;
const LAST = 0;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const NO_AD = new Uint8Array(0);

export class Line {
  readonly handshakeHash: Uint8Array;
  readonly remoteStatic: Uint8Array;
  private out: CipherState;
  private in: CipherState;
  private parts: Uint8Array[] = [];
  private size = 0;
  private broken = false;
  constructor(done: Done) {
    this.out = done.send;
    this.in = done.receive;
    this.handshakeHash = done.handshakeHash;
    this.remoteStatic = done.remoteStatic;
  }

  /** The binary messages to send, in order. */
  seal(m: unknown): Uint8Array[] {
    const body = enc.encode(JSON.stringify(m));
    if (body.length > MAX_JOINED) throw new Error('This message is too big to send.');
    const step = MAX_PLAINTEXT - 1;
    const out: Uint8Array[] = [];
    for (let at = 0; at === 0 || at < body.length; at += step) {
      const part = body.subarray(at, at + step);
      const flag = at + step < body.length ? MORE : LAST;
      out.push(this.out.encrypt(NO_AD, concat(Uint8Array.of(flag), part)));
    }
    return out;
  }

  /** One binary message in. Gives the whole message when its last part came. Throws when anything is wrong. */
  open(data: Uint8Array): unknown | undefined {
    if (this.broken) throw new Error('This line is broken.');
    try {
      const plain = this.in.decrypt(NO_AD, data);
      if (plain.length < 1 || (plain[0] !== MORE && plain[0] !== LAST)) throw new Error('A part is not right.');
      this.size += plain.length - 1;
      if (this.size > MAX_JOINED) throw new Error('This message is too big.');
      this.parts.push(plain.subarray(1));
      if (plain[0] === MORE) return undefined;
      const body = concat(...this.parts);
      this.parts = [];
      this.size = 0;
      return JSON.parse(dec.decode(body));
    } catch (e) {
      this.broken = true;
      throw e;
    }
  }
}

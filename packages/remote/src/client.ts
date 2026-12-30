/**
 * The browser side of a line to one computer. It runs in a browser and in Node (for tests): it needs only a
 * WebSocket and a static key.
 */
import { Line } from './line.ts';
import type { ManageStatus, Rights, ToBrowser, ToComputer } from './messages.ts';
import { fromHex, Initiator, type StaticKey, toHex } from './noise.ts';
import { codeOf, commitOf, newNonce } from './pair.ts';
import { CLOSE } from './relay.ts';

/** The part of a WebSocket that we use. The browser one and the Node one both have it. */
export interface Socket {
  binaryType: string;
  readyState: number;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number; reason: string }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export type LineStatus =
  /** Connecting and the handshake. */
  | 'connecting'
  /** The computer does not know this browser yet. Call `pair`. */
  | 'unpaired'
  /** The computer shows the code and waits for the person. */
  | 'asking'
  | 'ready'
  | 'refused'
  | 'closed';

export interface ComputerLineOptions {
  /** Opens the socket to the relay for this computer. */
  socket: () => Socket;
  key: StaticKey;
  /** The public key of the computer, from the account server. */
  computerKey: Uint8Array;
  onChange?: () => void;
  onEvent?: (ev: unknown) => void;
}

const OPEN = 1;
const dec = new TextDecoder();

export class ComputerLine {
  status: LineStatus = 'connecting';
  computerName: string | null = null;
  rights: Rights | null = null;
  /** Only for a manager. */
  manage: ManageStatus | null = null;
  /** While pairing: the six digits that the computer shows too. */
  code: string | null = null;
  /** Why it closed or was refused, in words for the person. */
  reason: string | null = null;
  closeCode: number | null = null;
  private o: ComputerLineOptions;
  private ws: Socket | null = null;
  private line: Line | null = null;
  private calls = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  private n = 0;
  private onPairMessage: ((m: ToBrowser) => void) | null = null;
  private pairFail: ((e: Error) => void) | null = null;

  constructor(o: ComputerLineOptions) {
    this.o = o;
  }

  private set(s: LineStatus) {
    this.status = s;
    this.o.onChange?.();
  }

  /** Connects and runs the handshake. Ends in `ready` or `unpaired`, or throws. */
  connect(): Promise<void> {
    const ws = this.o.socket();
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    const i = new Initiator(this.o.key, this.o.computerKey);
    return new Promise<void>((done, fail) => {
      let shaken = false;
      /** Messages that came while we still read the answer of the handshake. */
      let early: Uint8Array[] | null = [];
      ws.onopen = () => {
        void i.first().then(
          (m) => ws.send(m),
          (e) => fail(e),
        );
      };
      ws.onerror = () => {};
      ws.onclose = (e) => {
        this.closeCode = e.code;
        this.reason ??= reasonOf(e.code, e.reason);
        for (const c of this.calls.values()) c.no(new Error(this.reason));
        this.calls.clear();
        if (this.status !== 'refused') this.set('closed');
        if (!shaken) fail(new Error(this.reason));
      };
      ws.onmessage = (e) => {
        const data = bytesOf(e.data);
        if (!data) return ws.close(1003, 'binary only');
        if (!shaken) {
          shaken = true;
          void i.second(data).then(
            (r) => {
              if (this.status === 'closed') return;
              this.line = new Line(r);
              const hello = JSON.parse(dec.decode(r.payload)) as ToBrowser;
              if (hello.t !== 'hello' || hello.v !== 1) {
                this.reason = 'This computer runs another version of AgenticPane.';
                ws.close(1002, 'another version');
                return fail(new Error(this.reason));
              }
              this.computerName = hello.computer;
              this.rights = hello.rights;
              this.set(hello.paired ? 'ready' : 'unpaired');
              done();
              const waited = early ?? [];
              early = null;
              for (const m of waited) read(m);
            },
            (err) => {
              // The computer key from the account server did not match. Stop at once.
              this.reason = 'This is not the computer that the account names.';
              ws.close(1002, 'handshake failed');
              fail(err);
            },
          );
          return;
        }
        if (early) early.push(data);
        else read(data);
      };
      const read = (data: Uint8Array) => {
        let m: ToBrowser | undefined;
        try {
          m = this.line!.open(data) as ToBrowser | undefined;
        } catch {
          this.reason = 'The line broke.';
          return ws.close(1002, 'broken');
        }
        if (m) this.receive(m);
      };
    });
  }

  private receive(m: ToBrowser) {
    if (m.t === 'reply') {
      const c = this.calls.get(m.id);
      if (!c) return;
      this.calls.delete(m.id);
      if (m.ok) c.ok(m.result);
      else c.no(new Error(m.error));
    } else if (m.t === 'event') this.o.onEvent?.(m.ev);
    else if (m.t === 'rights') {
      this.rights = m.rights;
      this.o.onChange?.();
    } else if (m.t === 'manage') {
      this.manage = m.status;
      this.o.onChange?.();
    } else if (m.t === 'paired') {
      this.rights = m.rights;
      this.code = null;
      this.set('ready');
    } else if (m.t === 'refused') {
      this.reason = m.reason;
      this.code = null;
      this.pairFail?.(new Error(m.reason));
      this.pairFail = null;
      this.onPairMessage = null;
      this.set('refused');
    } else this.onPairMessage?.(m);
  }

  private say(m: ToComputer) {
    if (!this.ws || this.ws.readyState !== OPEN || !this.line) throw new Error('The line to the computer is closed.');
    for (const part of this.line.seal(m)) this.ws.send(part);
  }

  /**
   * Asks the computer for access. Gives the code when the computer shows it. Then the person on the computer
   * clicks Allow, and the status becomes `ready` (or `refused`).
   */
  pair(name: string): Promise<string> {
    if (this.status !== 'unpaired') return Promise.reject(new Error('This browser is already paired.'));
    const nonce = newNonce();
    return new Promise<string>((done, fail) => {
      this.pairFail = fail;
      let theirs: Uint8Array | null = null;
      this.onPairMessage = (m) => {
        if (m.t === 'nonce' && !theirs) {
          theirs = fromHex(m.nonce);
          if (theirs.length !== nonce.length) return fail(new Error('The computer sent a wrong pairing number.'));
          this.say({ t: 'reveal', nonce: toHex(nonce) });
        } else if (m.t === 'asking' && theirs) {
          this.onPairMessage = null;
          this.pairFail = null;
          this.code = codeOf(this.o.computerKey, this.o.key.publicKey, theirs, nonce);
          this.set('asking');
          done(this.code);
        } else fail(new Error('The computer said something out of order.'));
      };
      // We promise our number first. The computer sends its own before it sees ours.
      this.say({ t: 'pair', name, commit: toHex(commitOf(nonce)) });
    });
  }

  call<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    if (this.status !== 'ready') return Promise.reject(new Error('The line to the computer is not ready.'));
    const id = ++this.n;
    return new Promise<T>((ok, no) => {
      this.calls.set(id, { ok: ok as (v: unknown) => void, no });
      try {
        this.say({ t: 'call', id, op, args });
      } catch (e) {
        this.calls.delete(id);
        no(e as Error);
      }
    });
  }

  close() {
    this.ws?.close(1000, 'bye');
  }
}

function bytesOf(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

function reasonOf(code: number, reason: string): string {
  switch (code) {
    case CLOSE.offline:
      return 'The computer is offline.';
    case CLOSE.noAnswer:
      return 'The computer did not answer.';
    case CLOSE.signedOut:
      return 'You were signed out.';
    case CLOSE.notYours:
      return 'The computer removed this browser.';
    default:
      return reason || 'The line to the computer closed.';
  }
}

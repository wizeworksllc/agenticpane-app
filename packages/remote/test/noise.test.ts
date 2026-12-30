import { describe, expect, it } from 'vitest';
import {
  allowed,
  checkCommit,
  cleanRights,
  codeOf,
  commitOf,
  DEFAULT_RIGHTS,
  fromHex,
  Initiator,
  keyFromPrivate,
  Line,
  MAX_MESSAGE,
  newKey,
  newNonce,
  Responder,
  toHex,
} from '../src/index.ts';

/** From the cacophony test vectors (vectors/cacophony.txt), Noise_IK_25519_ChaChaPoly_BLAKE2s. */
const V = {
  prologue: '4a6f686e2047616c74',
  initStatic: 'e61ef9919cde45dd5f82166404bd08e38bceb5dfdfded0a34c8df7ed542214d1',
  initEphemeral: '893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a',
  respStatic: '4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893',
  respEphemeral: 'bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b',
  handshakeHash: '48f3cb8bc9319da4ba1e9933991b1c4ed4034f1f126a76d3a1fbcfd7f94248d4',
  messages: [
    [
      '4c756477696720766f6e204d69736573',
      'ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c79440b03ddc7aac5123d06a1b23b71670e32e76c28239a7ca4ac8f784de7e44c1adbfc6e83fef7352a58d9d56157400c0a737b1d171ce368229c7b752ac25b8faf4eca690f6d896f543be02c996ab2b86b76',
    ],
    [
      '4d757272617920526f746862617264',
      '95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f144808843d9b5a8927f0ac9655ef76833bc7e5561f42e691ac8404efd6fbd6308b6a27c',
    ],
    ['462e20412e20486179656b', '2c256ed08fcd08c2980f954ee4beaccb61c9581340f5dd2fd1cf3b'],
    ['4361726c204d656e676572', 'd6033f70eee20945c7c9dba304e397ee3b284ff5e00fd9efb095d3'],
    ['4a65616e2d426170746973746520536179', 'a9c068ca5d8babf72560652d8e851adbfac35c8a66e810d560863173e96adf4cfe'],
    [
      '457567656e2042f6686d20766f6e2042617765726b',
      '2a09d8f459e5927e40fdd2eddc99bdafb04e13a26f145cb5cfe9e6ba34c94331ebc17d5156',
    ],
  ],
};

async function shake(browser = newKey(), computer = newKey()) {
  const i = new Initiator(browser, computer.publicKey);
  const r = new Responder(computer);
  const seen = await r.first(await i.first());
  const two = await r.second();
  const one = await i.second(two.message);
  return { browser, computer, seen, b: new Line(one), c: new Line(two) };
}

describe('the Noise IK handshake', () => {
  it('gives the bytes of the official test vector', async () => {
    const prologue = fromHex(V.prologue);
    const resp = keyFromPrivate(fromHex(V.respStatic));
    const i = new Initiator(keyFromPrivate(fromHex(V.initStatic)), resp.publicKey, {
      prologue,
      ephemeral: keyFromPrivate(fromHex(V.initEphemeral)),
    });
    const r = new Responder(resp, { prologue, ephemeral: keyFromPrivate(fromHex(V.respEphemeral)) });

    const m1 = await i.first(fromHex(V.messages[0]![0]!));
    expect(toHex(m1)).toBe(V.messages[0]![1]);
    const got = await r.first(m1);
    expect(toHex(got.payload)).toBe(V.messages[0]![0]);
    expect(toHex(got.remoteStatic)).toBe(toHex(keyFromPrivate(fromHex(V.initStatic)).publicKey));

    const two = await r.second(fromHex(V.messages[1]![0]!));
    expect(toHex(two.message)).toBe(V.messages[1]![1]);
    const one = await i.second(two.message);
    expect(toHex(one.payload)).toBe(V.messages[1]![0]);
    expect(toHex(one.handshakeHash)).toBe(V.handshakeHash);
    expect(toHex(two.handshakeHash)).toBe(V.handshakeHash);

    // After the handshake the two sides take turns, as the vector file does.
    const none = new Uint8Array(0);
    for (const [k, [plain, cipher]] of V.messages.slice(2).entries()) {
      const [from, to] = k % 2 === 0 ? [one, two] : [two, one];
      const sealed = from.send.encrypt(none, fromHex(plain!));
      expect(toHex(sealed)).toBe(cipher);
      expect(toHex(to.receive.decrypt(none, sealed))).toBe(plain);
    }
  });

  it('tells the computer who the browser is', async () => {
    const { browser, seen } = await shake();
    expect(toHex(seen.remoteStatic)).toBe(toHex(browser.publicKey));
  });

  it('fails when the browser uses the wrong key for the computer', async () => {
    const computer = newKey();
    const i = new Initiator(newKey(), newKey().publicKey);
    await expect(new Responder(computer).first(await i.first())).rejects.toThrow();
  });

  it('fails when one byte of the hello changes', async () => {
    const computer = newKey();
    const m = await new Initiator(newKey(), computer.publicKey).first();
    m[40]! ^= 1;
    await expect(new Responder(computer).first(m)).rejects.toThrow();
  });

  it('fails when the answer comes from another computer', async () => {
    const computer = newKey();
    const i = new Initiator(newKey(), computer.publicKey);
    const hello = await i.first();
    // Someone who reads the hello but does not have the key of the computer cannot answer it.
    const fake = new Responder(newKey());
    await expect(fake.first(hello)).rejects.toThrow();
  });
});

describe('a line', () => {
  it('sends messages both ways', async () => {
    const { b, c } = await shake();
    const [m] = b.seal({ t: 'call', id: 1, op: 'state', args: {} });
    expect(c.open(m!)).toEqual({ t: 'call', id: 1, op: 'state', args: {} });
    const [r] = c.seal({ t: 'reply', id: 1, ok: true, result: 'ünïcode ✓' });
    expect(b.open(r!)).toEqual({ t: 'reply', id: 1, ok: true, result: 'ünïcode ✓' });
  });

  it('cuts a big message into parts and puts it together again', async () => {
    const { b, c } = await shake();
    const big = 'x'.repeat(200_000);
    const parts = c.seal({ data: big });
    expect(parts.length).toBe(4);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MAX_MESSAGE);
    let got: unknown;
    for (const p of parts) got = b.open(p) ?? got;
    expect(got).toEqual({ data: big });
  });

  it('breaks for good when a message is changed, lost or sent again', async () => {
    const changed = await shake();
    const [m] = changed.b.seal({ a: 1 });
    m![5]! ^= 1;
    expect(() => changed.c.open(m!)).toThrow();
    const [next] = changed.b.seal({ a: 2 });
    expect(() => changed.c.open(next!)).toThrow('broken');

    const again = await shake();
    const [one] = again.b.seal({ a: 1 });
    again.c.open(one!);
    expect(() => again.c.open(one!)).toThrow();

    const lost = await shake();
    lost.b.seal({ a: 1 });
    const [two] = lost.b.seal({ a: 2 });
    expect(() => lost.c.open(two!)).toThrow();
  });

  it('gives each connection new keys', async () => {
    const browser = newKey();
    const computer = newKey();
    const x = await shake(browser, computer);
    const y = await shake(browser, computer);
    expect(toHex(x.b.handshakeHash)).not.toBe(toHex(y.b.handshakeHash));
    const [m] = x.b.seal({ a: 1 });
    expect(() => y.c.open(m!)).toThrow();
  });
});

describe('pairing', () => {
  it('shows the same code on both sides', () => {
    const c = newKey().publicKey;
    const b = newKey().publicKey;
    const nc = newNonce();
    const nb = newNonce();
    expect(codeOf(c, b, nc, nb)).toMatch(/^\d{3} \d{3}$/);
    expect(codeOf(c, b, nc, nb)).toBe(codeOf(c, b, nc, nb));
    expect(codeOf(c, b, nc, newNonce())).not.toBe(codeOf(c, b, nc, nb));
  });

  it('checks the promise of the browser', () => {
    const n = newNonce();
    expect(checkCommit(commitOf(n), n)).toBe(true);
    expect(checkCommit(commitOf(n), newNonce())).toBe(false);
    expect(checkCommit(commitOf(n), n.subarray(1))).toBe(false);
  });
});

describe('rights', () => {
  it('lets a new browser see and answer, and nothing more', () => {
    expect(allowed(DEFAULT_RIGHTS, 'state')).toBe(true);
    expect(allowed(DEFAULT_RIGHTS, 'agent.answer')).toBe(true);
    expect(allowed(DEFAULT_RIGHTS, 'term.write')).toBe(false);
    expect(allowed(DEFAULT_RIGHTS, 'agent.start')).toBe(false);
    expect(allowed(DEFAULT_RIGHTS, 'agent.stop')).toBe(false);
  });

  it('lets a browser that sees scroll, and only one that types set the size or send a picture', () => {
    const look = cleanRights({ see: true });
    expect(allowed(look, 'term.scroll')).toBe(true);
    expect(allowed(look, 'term.resize')).toBe(false);
    expect(allowed(look, 'term.image')).toBe(false);
    expect(allowed(cleanRights({ see: true, type: true }), 'term.image')).toBe(true);
  });

  it('never allows what the list does not name', () => {
    const all = cleanRights({ see: true, answer: true, type: true, start: true, stop: true });
    for (const op of ['shutdown', 'workspace.remove', 'worktree.remove', 'worktree.land', 'layout.apply'])
      expect(allowed(all, op)).toBe(false);
    expect(allowed(all, 'constructor')).toBe(false);
    expect(allowed(all, '__proto__')).toBe(false);
  });

  it('takes every right away when "see" is off', () => {
    expect(cleanRights({ see: false, type: true })).toEqual({
      see: false,
      answer: false,
      type: false,
      start: false,
      stop: false,
      manage: false,
    });
  });
});

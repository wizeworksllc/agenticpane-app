/**
 * The key of this browser. Its private half cannot be read out: WebCrypto keeps it, and we store only a handle
 * to it in IndexedDB. A script can use it while the page is open, but cannot copy it to another place.
 */
import { keyFromPrivate, newKey, type StaticKey } from '@agenticpane/remote';

const DB = 'agenticpane';
const STORE = 'keys';
const ID = 'browser';

function idb(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}

async function read<T>(): Promise<T | undefined> {
  const db = await idb();
  return new Promise((ok, fail) => {
    const r = db.transaction(STORE).objectStore(STORE).get(ID);
    r.onsuccess = () => ok(r.result as T | undefined);
    r.onerror = () => fail(r.error);
  });
}

async function write(value: unknown) {
  const db = await idb();
  await new Promise<void>((ok, fail) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).put(value, ID);
    t.oncomplete = () => ok();
    t.onerror = () => fail(t.error);
  });
}

type Stored =
  | { kind: 'webcrypto'; privateKey: CryptoKey; publicKey: Uint8Array }
  /** Only for an old browser without X25519 in WebCrypto. */
  | { kind: 'bytes'; privateKey: Uint8Array };

function fromWebCrypto(privateKey: CryptoKey, publicKey: Uint8Array): StaticKey {
  return {
    publicKey,
    async dh(theirs) {
      const pub = await crypto.subtle.importKey('raw', theirs as BufferSource, { name: 'X25519' }, false, []);
      return new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: pub }, privateKey, 256));
    },
  };
}

let mine: Promise<StaticKey> | null = null;

export function browserKey(): Promise<StaticKey> {
  mine ??= (async () => {
    const s = await read<Stored>().catch(() => undefined);
    if (s?.kind === 'webcrypto' && s.privateKey instanceof CryptoKey) return fromWebCrypto(s.privateKey, s.publicKey);
    if (s?.kind === 'bytes') return keyFromPrivate(s.privateKey);
    // Ask the browser to keep this site's storage. Without it, a phone may clear it, and the browser must pair again.
    await navigator.storage?.persist?.().catch(() => false);
    try {
      const pair = (await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits'])) as CryptoKeyPair;
      const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
      await write({ kind: 'webcrypto', privateKey: pair.privateKey, publicKey } satisfies Stored);
      // Some browsers save a key that they cannot give back. Then the next visit would be a new browser.
      const back = await read<Stored>();
      if (back?.kind !== 'webcrypto' || !(back.privateKey instanceof CryptoKey)) throw new Error('not kept');
      await fromWebCrypto(back.privateKey, back.publicKey).dh(publicKey);
      return fromWebCrypto(pair.privateKey, publicKey);
    } catch {
      const k = newKey();
      await write({ kind: 'bytes', privateKey: k.privateKey } satisfies Stored);
      return k;
    }
  })();
  return mine;
}

/**
 * Confirms that it is you, with Face ID, a fingerprint or a passcode. The computer checks the answer, not the cloud.
 * One passkey of this browser works for all your computers. Only its public half is kept here.
 */
import { challengeOfMany, isChallenge, type ManageAction, type Passkey, type PasskeyProof } from '@agenticpane/remote';
import type { Link } from './connect.ts';

const KEEP = 'manager-passkey';
const b64 = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const un64 = (s: string) =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)) as BufferSource;

function kept(): Passkey | null {
  try {
    return JSON.parse(localStorage.getItem(KEEP) ?? 'null');
  } catch {
    return null;
  }
}

async function asked<T>(f: () => Promise<Credential | null>): Promise<T> {
  if (!('PublicKeyCredential' in window)) throw new Error('This browser cannot use Face ID or a passcode here.');
  try {
    const c = await f();
    if (c) return c as T;
  } catch (e) {
    if ((e as Error).name !== 'NotAllowedError') throw e;
  }
  throw new Error('It was not confirmed, so nothing changed.');
}

async function confirm(challenge: BufferSource, id: string): Promise<PasskeyProof> {
  const c = await asked<PublicKeyCredential>(() =>
    navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [{ type: 'public-key', id: un64(id) }],
        userVerification: 'required',
      },
    }),
  );
  const r = c.response as AuthenticatorAssertionResponse;
  return {
    id: b64(c.rawId),
    clientData: b64(r.clientDataJSON),
    authData: b64(r.authenticatorData),
    signature: b64(r.signature),
  };
}

interface Begun {
  link: Link;
  challenge: string;
  passkey: string | null;
  many?: boolean;
}
const words = (link: Link, e: unknown, many: boolean) =>
  many ? `${link.now.get().computer.name}: ${(e as Error).message}` : (e as Error).message;

/** Tells each computer what we want. One that says no does not hold up the others: its words go into `bad`. */
async function begin(wants: { link: Link; action: ManageAction }[], bad: string[]): Promise<Begun[]> {
  const got = await Promise.allSettled(
    wants.map(async (w) => {
      const r = await w.link.call<Omit<Begun, 'link'>>('manage.begin', { action: w.action });
      // A wrong one would spoil the confirmation for all.
      if (!isChallenge(r?.challenge)) throw new Error('The computer sent a wrong answer.');
      return { ...r, link: w.link };
    }),
  );
  return got.flatMap((r, i) => {
    if (r.status === 'fulfilled') return [r.value];
    bad.push(words(wants[i]!.link, r.reason, wants.length > 1));
    return [];
  });
}

/**
 * Computers that one confirmation can cover. An older AgenticPane takes only its own, so it stands alone.
 * A computer that knows another passkey of this browser needs that one.
 */
function groups(all: Begun[]): Begun[][] {
  const by = new Map<string, Begun[]>();
  for (const b of all) {
    const k = b.many ? `many ${b.passkey}` : b.challenge;
    by.set(k, [...(by.get(k) ?? []), b]);
  }
  return [...by.values()];
}
const challengeFor = (g: Begun[]) =>
  (g[0]!.many ? challengeOfMany(g.map((b) => b.challenge))! : un64(g[0]!.challenge)) as BufferSource;

/** Brings the answer to each computer. All get it, also when one of them says no. */
async function finish(g: Begun[], args: Record<string, unknown>, bad: string[], many: boolean) {
  const all = g[0]!.many ? { all: g.map((b) => b.challenge) } : {};
  const done = await Promise.allSettled(g.map((b) => b.link.call('manage.finish', { ...args, ...all })));
  for (const [i, r] of done.entries()) if (r.status === 'rejected') bad.push(words(g[i]!.link, r.reason, many));
}
const tell = (bad: string[]) => {
  if (bad.length) throw new Error(bad.join(' '));
};

/** Sets this browser up as a manager of these computers. */
export async function setUp(links: Link[], fresh = false) {
  const bad: string[] = [];
  const many = links.length > 1;
  for (const g of groups(
    await begin(
      links.map((link) => ({ link, action: { do: 'enroll' } })),
      bad,
    ),
  )) {
    const challenge = challengeFor(g);
    const old = fresh ? null : kept();
    if (old) await finish(g, { proof: await confirm(challenge, old.id), passkey: old }, bad, many);
    else {
      const { passkey, proof } = await make(challenge);
      // Keep it first: a computer that took it must not know a passkey that this browser forgot.
      localStorage.setItem(KEEP, JSON.stringify(passkey));
      fresh = false;
      await finish(g, { proof, passkey }, bad, many);
    }
  }
  tell(bad);
}

async function make(challenge: BufferSource): Promise<{ passkey: Passkey; proof: PasskeyProof }> {
  // Only in the desktop app: a wait here could make Safari forget the click. On a Mac the app has no passkeys.
  if (
    / AgenticPane\//.test(navigator.userAgent) &&
    !(await window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable())
  )
    throw new Error(
      'The app cannot check that it is you on this computer. Manage from a phone, a tablet or a browser.',
    );
  const c = await asked<PublicKeyCredential>(() =>
    navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'AgenticPane' },
        // A new number each time: the same one would replace a passkey that another computer still knows.
        user: {
          id: crypto.getRandomValues(new Uint8Array(16)),
          name: 'AgenticPane manager',
          displayName: 'AgenticPane',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        // The lock of this device itself, not a key that somebody brings along.
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        attestation: 'none',
      },
    }),
  );
  const r = c.response as AuthenticatorAttestationResponse;
  const publicKey = r.getPublicKey();
  if (!publicKey) throw new Error('This kind of passkey does not work here.');
  const id = b64(c.rawId);
  return {
    passkey: { id, publicKey: b64(publicKey), alg: r.getPublicKeyAlgorithm() },
    proof: { id, clientData: b64(r.clientDataJSON), authData: b64(r.getAuthenticatorData()), signature: '' },
  };
}
export const hasPasskey = () => !!kept();

/** Asks each computer to do its part, after the person confirmed it. Once for all computers, when they can. */
export async function manage(wants: { link: Link; action: ManageAction }[]) {
  const bad: string[] = [];
  for (const g of groups(await begin(wants, bad)))
    await finish(g, { proof: await confirm(challengeFor(g), g[0]!.passkey ?? '') }, bad, wants.length > 1);
  tell(bad);
}

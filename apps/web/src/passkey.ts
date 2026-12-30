/**
 * Confirms that it is you, with Face ID, a fingerprint or a passcode. The computer checks the answer, not the cloud.
 * One passkey of this browser works for all your computers. Only its public half is kept here.
 */
import type { ManageAction, Passkey, PasskeyProof } from '@agenticpane/remote';
import { call } from './connect.ts';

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

async function confirm(challenge: string, id: string): Promise<PasskeyProof> {
  const c = await asked<PublicKeyCredential>(() =>
    navigator.credentials.get({
      publicKey: {
        challenge: un64(challenge),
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

/** Sets this browser up as a manager of the computer that is open. */
export async function setUp(fresh = false) {
  const { challenge } = await call<{ challenge: string }>('manage.begin', { action: { do: 'enroll' } });
  const old = fresh ? null : kept();
  if (old) {
    await call('manage.finish', { proof: await confirm(challenge, old.id), passkey: old });
    return;
  }
  const c = await asked<PublicKeyCredential>(() =>
    navigator.credentials.create({
      publicKey: {
        challenge: un64(challenge),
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
  const passkey: Passkey = { id, publicKey: b64(publicKey), alg: r.getPublicKeyAlgorithm() };
  const proof = { id, clientData: b64(r.clientDataJSON), authData: b64(r.getAuthenticatorData()), signature: '' };
  await call('manage.finish', { proof, passkey });
  localStorage.setItem(KEEP, JSON.stringify(passkey));
}
export const hasPasskey = () => !!kept();

/** Asks the computer to do this, after the person confirmed it. */
export async function manage(action: ManageAction) {
  const { challenge, passkey } = await call<{ challenge: string; passkey: string }>('manage.begin', { action });
  await call('manage.finish', { proof: await confirm(challenge, passkey) });
}

/**
 * Checks that a person confirmed something on their device with Face ID, a fingerprint or a passcode (WebAuthn).
 * The daemon checks it itself. The cloud never sees it, so the cloud cannot say "yes" for the person.
 */
import crypto from 'node:crypto';
import type { Passkey, PasskeyProof } from '@agenticpane/remote';

const PRESENT = 0x01;
const VERIFIED = 0x04;
const NO = 'The confirmation is not right. Try again.';
const bytes = (s: unknown) => {
  if (typeof s !== 'string' || s.length > 20_000) throw new Error(NO);
  return Buffer.from(s, 'base64url');
};

function keyOf(p: Passkey) {
  const key = crypto.createPublicKey({ key: bytes(p.publicKey), format: 'der', type: 'spki' });
  const good =
    p.alg === -7
      ? key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
      : p.alg === -257 && key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048;
  if (!good) throw new Error('This kind of passkey does not work here.');
  return key;
}

/** What both a new passkey and an old one must say: our challenge, our site, and a person that the device checked. */
function checkCommon(proof: PasskeyProof, type: string, challenge: string, server: string) {
  const site = new URL(server);
  const said = JSON.parse(bytes(proof.clientData).toString('utf8'));
  if (said.type !== type || said.challenge !== challenge || said.origin !== site.origin || said.crossOrigin === true)
    throw new Error(NO);
  const auth = bytes(proof.authData);
  if (auth.length < 37) throw new Error(NO);
  const rp = crypto.createHash('sha256').update(site.hostname).digest();
  if (!crypto.timingSafeEqual(auth.subarray(0, 32), rp)) throw new Error(NO);
  if (!(auth[32]! & PRESENT) || !(auth[32]! & VERIFIED))
    throw new Error('Your device did not check that it is you. Turn on Face ID, a fingerprint or a passcode.');
}

/** Throws unless the owner of this passkey confirmed this challenge. */
export function checkProof(passkey: Passkey, proof: PasskeyProof, challenge: string, server: string) {
  checkCommon(proof, 'webauthn.get', challenge, server);
  if (proof.id !== passkey.id) throw new Error(NO);
  const signed = Buffer.concat([
    bytes(proof.authData),
    crypto.createHash('sha256').update(bytes(proof.clientData)).digest(),
  ]);
  if (!crypto.verify('sha256', signed, keyOf(passkey), bytes(proof.signature))) throw new Error(NO);
}

/** Gives the passkey to keep. A passkey that was just made has no signature: the encrypted line names its owner. */
export function checkNew(offered: unknown, proof: PasskeyProof, challenge: string, server: string): Passkey {
  const o = offered as Partial<Passkey> | null;
  if (!o || typeof o.id !== 'string' || !o.id || o.id.length > 2_000 || typeof o.publicKey !== 'string')
    throw new Error(NO);
  const passkey: Passkey = { id: o.id, publicKey: o.publicKey, alg: Number(o.alg) };
  keyOf(passkey);
  // A passkey that this device already uses for another computer proves itself. A new one only has to be ours.
  if (proof.signature) checkProof(passkey, proof, challenge, server);
  else {
    checkCommon(proof, 'webauthn.create', challenge, server);
    if (proof.id !== passkey.id) throw new Error(NO);
  }
  return passkey;
}

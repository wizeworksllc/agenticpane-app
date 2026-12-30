/**
 * One confirmation for several computers. Each computer gives its own challenge. The device signs a hash of all of
 * them, and each computer checks that its own challenge is one of them. So the person confirms once, and an answer is
 * still good only for the computers that asked, and only once.
 */
import { sha256 } from '@noble/hashes/sha2.js';

export const MANY_MAX = 50;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
export const isChallenge = (c: unknown): c is string => typeof c === 'string' && CHALLENGE.test(c);

/** The bytes that the device signs. Null when this is not a list of challenges. */
export function challengeOfMany(all: unknown): Uint8Array | null {
  if (!Array.isArray(all) || all.length < 1 || all.length > MANY_MAX) return null;
  if (!all.every(isChallenge)) return null;
  return sha256(new TextEncoder().encode(`AgenticPane many v1\n${all.join('\n')}`));
}

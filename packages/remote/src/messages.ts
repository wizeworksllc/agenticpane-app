/** What the browser and the computer say to each other inside the encrypted line. The relay never sees these. */

export const RIGHTS = ['see', 'answer', 'type', 'start', 'stop', 'manage'] as const;
export type Right = (typeof RIGHTS)[number];
export type Rights = Record<Right, boolean>;
export const DEFAULT_RIGHTS: Rights = {
  see: true,
  answer: true,
  type: false,
  start: false,
  stop: false,
  manage: false,
};

/** What a manager asks for. The computer does it only after the person confirmed it on the device of the manager. */
export type ManageAction =
  | { do: 'enroll' }
  | { do: 'allow'; id: string; rights: Rights }
  /** `was`: the rights that the person saw. If they changed in the meantime, the computer refuses. */
  | { do: 'rights'; key: string; was: Rights; rights: Rights }
  | { do: 'forget'; key: string };
/** The public half of a passkey. Base64url; the key is in SPKI form; `alg` is a COSE number. */
export interface Passkey {
  id: string;
  publicKey: string;
  alg: number;
}
/** What the device answers when the person confirmed (WebAuthn). Base64url. No signature for a passkey made just now. */
export interface PasskeyProof {
  id: string;
  clientData: string;
  authData: string;
  signature: string;
}
/** What a manager sees: every browser, and the ones that ask now. */
export interface ManageStatus {
  /** The computer knows a passkey of this manager. */
  ready: boolean;
  /** It may make one now. That works only for a short time after somebody turned Manage on. */
  canSetUp: boolean;
  /** How many browsers ask now. The lists are empty until this manager is ready. */
  waiting: number;
  browsers: { key: string; name: string; you: boolean; online: boolean; rights: Rights }[];
  /** `key`: the same browser asks each computer with the same key. */
  requests: { id: string; key: string; name: string; code: string }[];
}

export type ToComputer =
  /** Pairing, step 1: the name of the browser, and the hash of its random number. */
  | { t: 'pair'; name: string; commit: string }
  /** Pairing, step 3: the random number itself. */
  | { t: 'reveal'; nonce: string }
  | { t: 'call'; id: number; op: string; args: Record<string, unknown> };

export type ToBrowser =
  /** The payload of the second handshake message. */
  | { t: 'hello'; v: 1; computer: string; paired: boolean; rights: Rights | null }
  /** Pairing, step 2: the random number of the computer. */
  | { t: 'nonce'; nonce: string }
  /** The computer shows the code now and waits for the person. */
  | { t: 'asking' }
  | { t: 'paired'; rights: Rights }
  | { t: 'refused'; reason: string }
  | { t: 'reply'; id: number; ok: true; result: unknown }
  | { t: 'reply'; id: number; ok: false; error: string }
  | { t: 'event'; ev: unknown }
  /** The person changed the rights of this browser on the computer. */
  | { t: 'rights'; rights: Rights }
  /** Only to a manager. */
  | { t: 'manage'; status: ManageStatus };

/** The ops that a browser may call, and the right each one needs. Every other op is refused. */
export const REMOTE_OPS: Record<string, Right> = {
  state: 'see',
  'workspace.branches': 'see',
  'folder.status': 'see',
  'review.files': 'see',
  'review.file': 'see',
  'usage.read': 'see',
  // The same words are in the terminal, which this right shows too.
  'room.read': 'see',
  'usage.agents': 'see',
  /** The link itself answers this: where to alert this device when an agent needs the person, or null for nowhere. */
  'alerts.set': 'see',
  'term.attach': 'see',
  'term.detach': 'see',
  /**
   * The screen that the person types on sets the size of the terminal, so the agent wraps its text for that screen.
   * A size change reaches the agent (a full-screen program draws again, and may stop what it shows), so a browser
   * that may only read never changes it.
   */
  'term.resize': 'type',
  'term.release': 'type',
  /** Scrolling only reads. The computer lets through wheel turns only (WHEEL_ONLY). */
  'term.scroll': 'see',
  'agent.answer': 'answer',
  'term.write': 'type',
  'agent.say': 'type',
  'term.image': 'type',
  'agent.start': 'start',
  /** Only in the places that the computer offers. */
  'project.places': 'start',
  'project.add': 'start',
  'project.edit': 'start',
  'project.image': 'see',
  /** Also needs the right to type: the browser gives a path of its own, and agents then work there. */
  'project.folder': 'start',
  'agent.resume': 'start',
  'agent.restart': 'start',
  'agent.stop': 'stop',
  /** The link itself answers these three. `begin` gives a challenge, and `finish` brings the passkey's answer to it. */
  'manage.begin': 'manage',
  'manage.finish': 'manage',
  'manage.deny': 'manage',
};

export function allowed(rights: Rights, op: string): boolean {
  if (!Object.hasOwn(REMOTE_OPS, op)) return false;
  return rights.see && rights[REMOTE_OPS[op]!];
}

export function cleanRights(r: Partial<Record<string, unknown>>): Rights {
  const out = { ...DEFAULT_RIGHTS };
  for (const k of RIGHTS) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  // Every right needs "see": without it the browser cannot know what it answers or stops.
  if (!out.see) for (const k of RIGHTS) out[k] = false;
  return out;
}

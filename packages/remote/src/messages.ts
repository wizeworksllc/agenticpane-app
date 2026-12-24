/** What the browser and the computer say to each other inside the encrypted line. The relay never sees these. */

export const RIGHTS = ['see', 'answer', 'type', 'start', 'stop'] as const;
export type Right = (typeof RIGHTS)[number];
export type Rights = Record<Right, boolean>;
export const DEFAULT_RIGHTS: Rights = { see: true, answer: true, type: false, start: false, stop: false };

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
  | { t: 'rights'; rights: Rights };

/** The ops that a browser may call, and the right each one needs. Every other op is refused. */
export const REMOTE_OPS: Record<string, Right> = {
  state: 'see',
  'workspace.branches': 'see',
  'folder.status': 'see',
  'review.files': 'see',
  'review.file': 'see',
  'usage.read': 'see',
  'usage.agents': 'see',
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
  'term.image': 'type',
  'agent.start': 'start',
  'agent.resume': 'start',
  'agent.restart': 'start',
  'agent.stop': 'stop',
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

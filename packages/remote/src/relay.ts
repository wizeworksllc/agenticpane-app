/**
 * How the computer and the browser reach the relay. The relay only passes bytes between them.
 *
 * - The computer keeps one control socket open: `GET /relay/computer`, with its token.
 * - A browser opens `GET /relay/browser/<computer id>`, with its session cookie.
 * - The relay tells the computer `{ t: 'open', channel }` on the control socket.
 * - The computer opens `GET /relay/channel/<channel>`, with its token. From then on, the relay joins the two
 *   sockets and passes each binary message as it is.
 */

export const RELAY_PATHS = {
  computer: '/relay/computer',
  channel: (channel: string) => `/relay/channel/${encodeURIComponent(channel)}`,
  browser: (computerId: string) => `/relay/browser/${encodeURIComponent(computerId)}`,
} as const;

/** The relay to the computer, on the control socket. JSON text. */
export type RelayToComputer =
  { t: 'ready'; computerId: string } | { t: 'open'; channel: string; userAgent: string | null };

/**
 * The computer to the relay, on the control socket. JSON text. `to`: the addresses of devices that want to know when an
 * agent needs the person. `count`: how many agents wait. It never says which agent, or what it asks.
 */
export type ComputerToRelay = { t: 'alert'; to: string[]; count: number };

/** Close codes. */
export const CLOSE = {
  /** The token or the session is not valid any more. Sign in again. */
  signedOut: 4401,
  notYours: 4403,
  /** The computer is not online. */
  offline: 4404,
  /** The computer did not answer in time. */
  noAnswer: 4408,
  /** The same computer connected again, from another program. */
  replaced: 4409,
  tooBig: 4413,
  tooMany: 4429,
} as const;

/** One binary message is one Noise message: at most 65535 bytes. */
export const MAX_FRAME = 65535;

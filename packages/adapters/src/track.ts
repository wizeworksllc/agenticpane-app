import type { Question, Status } from '@agenticpane/protocol';

export interface Tracked {
  status: Status;
  question: Question | null;
}
/** Called each time the state of an agent changes. */
export type Report = (t: Tracked) => void;

export const short = (s: string, max = 600) => (s.length > max ? `${s.slice(0, max)}…` : s);

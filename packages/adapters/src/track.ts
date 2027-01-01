import type { Question, Status } from '@agenticpane/protocol';
import type { HookEvent, HookReply } from './claude.ts';

export interface Tracked {
  status: Status;
  question: Question | null;
  /** How many sub-agents work now. Not there: the tool does not tell us. */
  helpers?: number;
}
/** Follows the state of one agent that calls our hooks. */
export interface Tracker {
  onHook(e: HookEvent, reply: (r: HookReply) => void): void;
  /** The CLI closed a call that we had not answered yet. */
  onHookClosed(reply: (r: HookReply) => void): void;
  onTitle(title: string): void;
  onScreen?(text: string): void;
  answer(questionId: string, yes: boolean): boolean;
  stop(): void;
}
/** Called each time the state of an agent changes. */
export type Report = (t: Tracked) => void;

export const short = (s: string, max = 4000) => (s.length > max ? `${s.slice(0, max)}…` : s);

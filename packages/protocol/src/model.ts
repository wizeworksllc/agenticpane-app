export const CLI_IDS = ['claude', 'codex', 'shell'] as const;
export type CliId = (typeof CLI_IDS)[number];

/** `needs` is the only state that asks for the user. The app shows it in orange. */
export type Status = 'starting' | 'working' | 'needs' | 'done' | 'idle' | 'stopped' | 'failed';

export interface Question {
  id: string;
  /** One short line, such as `Run this command?`. */
  title: string;
  /** The command, the file, or the reason. Can be empty. */
  detail: string;
  /** False when only the terminal can answer, such as a list of choices. */
  answerable: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  path: string;
  /** The git branch, or null when the folder is not in git. */
  branch: string | null;
}

export interface Agent {
  id: string;
  workspaceId: string;
  cli: CliId;
  title: string;
  status: Status;
  question: Question | null;
  /** Why it failed or stopped, in plain words. */
  note: string | null;
  /** When it began the work that it does now, or did last. */
  turnAt: number | null;
  /** How long that work took. Null while it still works. */
  turnMs: number | null;
  createdAt: number;
}

export interface CliInfo {
  id: CliId;
  label: string;
  found: boolean;
  /** Null when we could not find out. */
  signedIn: boolean | null;
  version: string | null;
}

export const STATUS_WORDS: Record<Status, string> = {
  starting: 'Starting',
  working: 'Running',
  needs: 'Needs input',
  done: 'Completed',
  idle: 'Idle',
  stopped: 'Stopped',
  failed: 'Error',
};

export const isRunning = (s: Status) => s !== 'stopped' && s !== 'failed';

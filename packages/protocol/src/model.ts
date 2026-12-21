export const CLI_IDS = ['claude', 'codex', 'copilot', 'shell'] as const;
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
  /** The git project where it works now, when that is not the folder of its workspace, such as a worktree. */
  folder?: string | null;
  /** The branch where it works now. */
  branch?: string | null;
  /** What it does at this moment, in a few words, such as `Runs pnpm test`. */
  activity?: string | null;
}

export interface CliInfo {
  id: CliId;
  label: string;
  found: boolean;
  /** Null when we could not find out. */
  signedIn: boolean | null;
  version: string | null;
}

/** A computer that runs agents. Today there is one, and `here` is always true. */
export interface Machine {
  id: string;
  name: string;
  here: boolean;
}

export interface Branch {
  name: string;
  /** This folder is on it now. */
  current: boolean;
  /** The folder that is on it, when there is one. Git allows one folder for each branch. */
  folder: string | null;
}

/** What git says about a folder. */
export interface FolderStatus {
  branch: string | null;
  /** The branch on the server that this one follows. */
  upstream: string | null;
  /** Commits that are here and not on the server. */
  ahead: number;
  /** Commits that are on the server and not here. */
  behind: number;
  /** Files that are changed and not committed. */
  changed: number;
  /** New files that git does not know yet. */
  untracked: number;
}

export interface TokenCount {
  /** New text: what went in for the first time, and what came out. */
  fresh: number;
  /** Text that the model read again from its memory. */
  cached: number;
}
export type UsageStep = 'hour' | 'day' | 'week';
export interface UsageReport {
  /** The oldest call that we know. */
  since: number | null;
  /** Only the hours, days or weeks with something in them. */
  buckets: { at: number; tokens: Partial<Record<CliId, TokenCount>> }[];
  /** How much of the plan is used, in windows of this many minutes. */
  limits: { cli: CliId; minutes: number; percent: number; resetsAt: number | null }[];
  /** Copilot AI credits in this month. */
  credits: number | null;
  /** In percent, while we read many files for the first time. */
  reading: number | null;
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

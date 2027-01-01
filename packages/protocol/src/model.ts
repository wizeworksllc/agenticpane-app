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
  /** Starts as the name of the folder. The person can change it, and the folder keeps its own name. */
  name: string;
  path: string;
  /** The git branch, or null when the folder is not in git. */
  branch: string | null;
  /** Null until the person changes it. Then the look comes from the name. */
  look?: ProjectLook | null;
}

/** How a project looks in a list. */
export interface ProjectLook {
  /** As `#rrggbb`. */
  color: string;
  /** One of the patterns behind the letters or the icon. */
  pattern: number;
  kind: 'letters' | 'icon' | 'image';
  text: string;
  icon: string;
  /** Names the picture, so that a view asks for it only once (`project.image`). */
  image: string | null;
}
export interface ProjectImage {
  type: 'image/png' | 'image/jpeg' | 'image/webp';
  /** Base64. */
  data: string;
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
  /** How many sub-agents work for it now. Null: its tool does not tell us. */
  helpers?: number | null;
  /** The copy of the project that AgenticPane made for it. It works there from the start. */
  worktree?: Worktree | null;
}

/** One message in the chat with all agents. It never changes. */
export interface RoomItem {
  /** Its number on that computer. A later one is higher. */
  n: number;
  agentId: string;
  /** `answer`: what the person said to a question. The words of the agent are Markdown. */
  kind: 'you' | 'agent' | 'answer' | 'note';
  text: string;
  at: number;
}
export interface RoomPage {
  /** The oldest first. */
  items: RoomItem[];
  /** There are older ones that are not here. */
  more: boolean;
  /** The clock of that computer, to put the messages of all computers in order. */
  now: number;
}

/** Where a new project can go, and the git projects there that AgenticPane does not have yet. All are full paths. */
export interface ProjectPlaces {
  places: string[];
  folders: string[];
}

/** A git worktree that AgenticPane made: a separate folder on its own branch. */
export interface Worktree {
  folder: string;
  branch: string;
  /** The branch that it started from. Its work lands there. */
  base: string;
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
  /** What it looks like, for its picture. Missing until the computer knows. */
  kind?: MachineKind;
}
export type MachineKind = 'mini' | 'desktop' | 'laptop';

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

/** One file that an agent changed, compared with the start of its branch. */
export interface ChangedFile {
  path: string;
  /** The old name, for a file that moved. */
  from: string | null;
  kind: 'added' | 'changed' | 'deleted' | 'renamed';
  added: number;
  removed: number;
  /** A picture or another file that is not text. We show only that it changed. */
  binary: boolean;
}
/** Another agent that changed the same file. */
export interface Overlap {
  path: string;
  agents: { id: string; title: string; branch: string | null }[];
}
export interface Review {
  folder: string;
  /** What we compare with: a branch, or `HEAD` for the last commit. */
  base: string;
  files: ChangedFile[];
  overlaps: Overlap[];
}
export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  old: number | null;
  new: number | null;
  text: string;
}
export interface FileDiff {
  path: string;
  binary: boolean;
  /** Too long to show. Open it in the editor. */
  tooBig: boolean;
  hunks: { header: string; lines: DiffLine[] }[];
}

/** What landing a copy would do. Nothing is changed to find this out. */
export interface LandPlan {
  base: string;
  branch: string;
  /** The project folder, where the work lands. */
  project: string;
  /** The branch of the project folder now. It must be the base. */
  projectBranch: string | null;
  /** Files in the project folder that are changed and not committed. Then we do not land. */
  projectChanged: number;
  /** Files in the copy that are changed and not committed. */
  uncommitted: string[];
  commits: { sha: string; subject: string }[];
  /** All commits to land, also when the list is cut. */
  commitCount: number;
  /** The base can simply move forward: no merge commit. */
  fastForward: boolean;
  /** Files that git cannot join by itself. Null when we could not find out. */
  conflicts: string[] | null;
  /** The git server to push to, for a pull request, and its address. */
  remote: { name: string; url: string } | null;
  /** The `gh` program is on this computer. */
  gh: boolean;
}

/** What would be lost if a copy is deleted now. */
export interface CopyCheck {
  folder: string;
  branch: string;
  base: string;
  workspaceId: string;
  /** The agent that works in it, if one is still there. */
  agentId: string | null;
  folderExists: boolean;
  branchExists: boolean;
  /** Files that are changed and not committed, and not only copied there by AgenticPane. */
  uncommitted: string[];
  /** Commits that are on no other branch and on no server. */
  unlanded: number;
}

/** What a browser may do on this computer. Each right also needs `see`. */
export type RemoteRights = Record<'see' | 'answer' | 'type' | 'start' | 'stop' | 'manage', boolean>;

/** A browser that the person allowed. Its key is its public key, in hex. */
export interface RemoteBrowser {
  key: string;
  name: string;
  /** A short name for the key, to tell two browsers with the same name apart. */
  fingerprint: string;
  rights: RemoteRights;
  addedAt: number;
  lastSeen: number | null;
  online: boolean;
}

/** A browser that asks for access now. The person checks that its code is the same on both screens. */
export interface PairRequest {
  id: string;
  name: string;
  code: string;
  userAgent: string | null;
  fingerprint: string;
  at: number;
}

export interface RemoteStatus {
  /** The AgenticPane cloud, as `https://app.agenticpane.com`. */
  server: string;
  signedIn: boolean;
  email: string | null;
  computerName: string | null;
  /** The person wants the link. It is off until they turn it on. */
  enabled: boolean;
  link: 'off' | 'connecting' | 'online' | 'offline';
  /** While the person signs in: the code to type at `url`. */
  signIn: { userCode: string; url: string; expiresAt: number } | null;
  error: string | null;
  /** The person wants this computer to stay awake while the link is on. The error says why it may sleep anyway. */
  awake: { on: boolean; error: string | null };
  browsers: RemoteBrowser[];
  requests: PairRequest[];
}

/** One or more mouse wheel reports, and nothing else: SGR (ESC [ < 64|65 ; col ; row M) or the old form (ESC [ M). */
export const WHEEL_ONLY = /^(?:\x1b\[<6[45];\d{1,4};\d{1,4}M|\x1b\[M[`a][\x21-\xff][\x21-\xff])+$/;

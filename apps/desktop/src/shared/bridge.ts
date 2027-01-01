/** What a window can ask of the main process. This is the whole list. */
import type { DaemonEvent, OpArgs, OpName, OpResult } from '@agenticpane/protocol';
import type { ReactNode } from 'react';

export interface TabDrag {
  workspaceId: string;
  name: string;
}
/** Sent to the window under the pointer while a workspace moves. Null when the pointer leaves. */
export type DragOver = (TabDrag & { x: number; y: number }) | null;

export interface EditorChoice {
  list: { id: string; name: string; file: string }[];
  chosen: string | null;
}

/** New versions of the app. Only in the desktop app on Windows. */
export interface UpdateStatus {
  /** False in a build that cannot update itself (development, or a system without builds). */
  can: boolean;
  current: string;
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'error';
  /** The newer version, when there is one. Also when the person skipped it. */
  latest: { version: string; size: number; signed: boolean } | null;
  /** The version that the person chose to skip. */
  skipped: string | null;
  /** The person clicked Later: no box until the next check. */
  later: boolean;
  /** The person clicked Update: the box shows the download, and an error if it fails. */
  asked: boolean;
  /** 0 to 1 while the installer downloads. */
  progress: number | null;
  error: string | null;
  checkedAt: number | null;
  /** Look for a new version when the app starts, and every few hours. */
  auto: boolean;
}

export type UpdateOp = 'get' | 'check' | 'install' | 'skip' | 'later' | 'auto-on' | 'auto-off';

/** Start AgenticPane in the background when the person logs in to this computer. */
export interface StartupStatus {
  /** False in a development copy. */
  can: boolean;
  on: boolean;
  error: string | null;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type FleetPhase = 'loading' | 'ready' | 'failed';

export interface AppEvents {
  daemon: DaemonEvent;
  /** False while the daemon is away. The terminals attach again when it is back. */
  link: boolean;
  dragOver: DragOver;
  drop: TabDrag & { x: number; y: number };
  /** The user clicked an alert for this agent. */
  reveal: { agentId: string };
  ghost: { name: string };
  /** Only in the web app: the person changed what this browser may do. */
  rights: null;
  update: UpdateStatus;
  /** The page with all computers. */
  fleet: FleetPhase;
}

/**
 * Only in the web app. There the same screens run in a browser, and the computer is far away.
 * The browser cannot open files, folders, editors or windows there, and it may do only what the person allowed.
 */
export interface RemoteSide {
  /** True when this browser may call the op now. */
  can(op: string): boolean;
  /** The settings page about this browser, its rights and the account. */
  Page: () => ReactNode;
  /** The name of the computer on the screen. With more computers, a list to pick another one. */
  Computer: () => ReactNode;
  /** To the other view: the agents on all computers. */
  leave(): void;
  /** To the list of computers, with the downloads. */
  computers(): void;
  /** Signs out of the account in this browser. */
  signOut(): void;
}

export interface Bridge {
  platform: NodeJS.Platform;
  windowId: string;
  /** Only in the web app. */
  remote?: RemoteSide;
  call<K extends OpName>(op: K, args: OpArgs<K>): Promise<OpResult<K>>;
  on<K extends keyof AppEvents>(name: K, f: (value: AppEvents[K]) => void): () => void;
  /** Tells how much terminal text is on the screen, so that a fast agent cannot flood the window. */
  shown(chars: number): void;
  pickFolder(): Promise<string | null>;
  openLink(url: string): void;
  /** Opens a folder in the file manager: the folder of a workspace, or of an agent (where it works now). */
  openFolder(workspaceOrAgentId: string): Promise<void>;
  /** The code editors on this computer, and the one that the user chose. */
  editors(): Promise<EditorChoice>;
  setEditor(id: string): Promise<void>;
  /** Lets the user pick any program as the editor. False when they cancel. */
  pickEditor(): Promise<boolean>;
  /** The same folder as `openFolder`, in the code editor of the user. With a file of that folder: that file, at the line. */
  openInEditor(workspaceOrAgentId: string, file?: { path: string; line: number | null }): Promise<void>;
  /** Shows a workspace that is in another window, and brings that window to the front. */
  front(workspaceId: string, agentId?: string): void;
  tabDrag(phase: 'start', tab: TabDrag): void;
  tabDrag(phase: 'move' | 'end' | 'cancel'): void;
  /** The colors for the system's own window buttons. */
  frame(colors: { color: string; symbolColor: string; theme: 'light' | 'dark' | 'system' }): void;
  /** Which agents this window shows. No alert is needed for an agent that the user looks at. */
  looking(agentIds: string[]): void;
  quit(stopAgents: boolean): void;
  /** Only in the desktop app. Every op answers with the status after it. */
  updates?(op: UpdateOp): Promise<UpdateStatus>;
  /** Only in the desktop app. Every op answers with the status after it. */
  startup?(op: 'get' | 'on' | 'off'): Promise<StartupStatus>;
  /** Only in the main window of the desktop app: where the page with all computers shows. Null hides it. */
  fleet?(at: Box | null): void;
  /** Loads that page again after it failed. */
  fleetAgain?(): void;
}

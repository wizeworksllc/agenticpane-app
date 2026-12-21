/** What a window can ask of the main process. This is the whole list. */
import type { DaemonEvent, OpArgs, OpName, OpResult } from '@agenticpane/protocol';

export interface TabDrag {
  workspaceId: string;
  name: string;
}
/** Sent to the window under the pointer while a tab moves. Null when the pointer leaves. */
export type DragOver = (TabDrag & { x: number; y: number }) | null;

export interface AppEvents {
  daemon: DaemonEvent;
  /** False while the daemon is away. The terminals attach again when it is back. */
  link: boolean;
  dragOver: DragOver;
  drop: TabDrag & { x: number; y: number };
  /** The user clicked an alert for this agent. */
  reveal: { agentId: string };
  ghost: { name: string };
}

export interface Bridge {
  platform: NodeJS.Platform;
  windowId: string;
  call<K extends OpName>(op: K, args: OpArgs<K>): Promise<OpResult<K>>;
  on<K extends keyof AppEvents>(name: K, f: (value: AppEvents[K]) => void): () => void;
  /** Tells how much terminal text is on the screen, so that a fast agent cannot flood the window. */
  shown(chars: number): void;
  pickFolder(): Promise<string | null>;
  openLink(url: string): void;
  tabDrag(phase: 'start', tab: TabDrag): void;
  tabDrag(phase: 'move' | 'end' | 'cancel'): void;
  /** The colors for the system's own window buttons. */
  frame(colors: { color: string; symbolColor: string }): void;
  /** Which agents this window shows. No alert is needed for an agent that the user looks at. */
  looking(agentIds: string[]): void;
  quit(stopAgents: boolean): void;
}

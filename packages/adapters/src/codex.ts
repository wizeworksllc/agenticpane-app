/** Codex, the normal program in a terminal. It talks to a local server through our bridge (see codex-bridge.ts). */
import type { Question } from '@agenticpane/protocol';
import type { HookEvent } from './claude.ts';
import { type Program, runProgram } from './find.ts';
import type { Tracked } from './track.ts';

/** Given to the bridge as one JSON value in its environment. */
export interface BridgeConfig {
  program: Program;
  cwd: string;
  /** Where the daemon talks to the bridge. */
  pipe: string;
  secret: string;
  /** What the Codex screen must send to the bridge. */
  token: string;
}
export const BRIDGE_ENV = 'AGENTICPANE_BRIDGE';
export const CODEX_TOKEN_ENV = 'AGENTICPANE_CODEX_TOKEN';

/** The bridge sends this each time something changes, and once when the daemon connects. */
export interface BridgeEvent extends Tracked {
  ev: 'codex';
  threadId: string | null;
  /** The last thing that Codex did, for the status bar. An older bridge does not send it. */
  step?: HookEvent | null;
}

/** Something that was said in the conversation. */
export interface BridgeSaid {
  ev: 'said';
  kind: 'you' | 'agent';
  text: string;
}

export function codexArgs(o: { port: number; resume: string | null; task: string }): string[] {
  const remote = ['--remote', `ws://127.0.0.1:${o.port}`, '--remote-auth-token-env', CODEX_TOKEN_ENV];
  if (o.resume) return ['resume', ...remote, o.resume];
  return o.task ? [...remote, '--', o.task] : remote;
}

export async function codexSignedIn(p: Program): Promise<boolean | null> {
  const { code, out } = await runProgram(p, ['login', 'status']);
  if (/not logged in/i.test(out)) return false;
  return code === 0 && /logged in/i.test(out) ? true : null;
}

interface Asked {
  id: string | number;
  method: string;
  params: { threadId?: string; command?: string | null; reason?: string | null };
}

export function codexQuestion(a: Asked): Question {
  const id = String(a.id);
  if (a.method === 'item/commandExecution/requestApproval') {
    return { id, title: 'Run this command?', detail: plainCommand(a.params.command ?? ''), answerable: true };
  }
  if (a.method === 'item/fileChange/requestApproval') {
    return { id, title: 'Change these files?', detail: a.params.reason ?? '', answerable: true };
  }
  return { id, title: 'It has a question for you', detail: a.params.reason ?? '', answerable: false };
}

/** Codex on Windows wraps each command in PowerShell. Show the part that the user knows. */
export function plainCommand(c: string): string {
  const m = /^"?[^"]*(?:pwsh|powershell)(?:\.exe)?"?\s+(?:-NoProfile\s+)?-Command\s+([\s\S]+)$/i.exec(c);
  if (!m) return c;
  const inner = m[1]!.trim();
  if (/^"[\s\S]*"$/.test(inner)) return inner.slice(1, -1).replaceAll('\\"', '"');
  if (/^'[\s\S]*'$/.test(inner)) return inner.slice(1, -1).replaceAll("''", "'");
  return inner;
}

// biome-ignore lint/suspicious/noExplicitAny: messages from Codex, read with care
type Rpc = any;

/** The words in one finished item of the user's conversation. */
export function codexWords(m: Rpc, threadId: string | null): Omit<BridgeSaid, 'ev'> | null {
  const p = m?.params;
  if (m?.method !== 'item/completed' || !threadId || p?.threadId !== threadId) return null;
  const { item } = p;
  if (item?.type === 'agentMessage' && typeof item.text === 'string') return { kind: 'agent', text: item.text };
  if (item?.type !== 'userMessage' || !Array.isArray(item.content)) return null;
  const words = item.content.filter((c: Rpc) => c?.type === 'text' && typeof c.text === 'string');
  return { kind: 'you', text: words.map((c: Rpc) => c.text).join('\n') };
}

/**
 * What Codex does, as the same kind of event that Claude Code sends to its hooks.
 * So one code path finds the place and the words for all CLIs.
 * Only tool names, paths and the first line of a command: never what the user or Codex writes.
 */
export function codexStep(m: Rpc, threadId: string | null): HookEvent | null {
  const p = m?.params;
  if (!threadId || p?.threadId !== threadId) return null;
  if (m.method === 'turn/started') return { hook_event_name: 'UserPromptSubmit' };
  if (m.method === 'turn/completed') return { hook_event_name: 'Stop' };
  const item = p.item ?? {};
  const tool = /^(commandExecution|fileChange|mcpToolCall|webSearch|collabAgentToolCall)$/.test(item.type);
  if (m.method === 'item/completed') return tool ? { hook_event_name: 'PostToolUse' } : null;
  if (m.method !== 'item/started' || !tool) return null;
  const pre = (tool_name: string, tool_input: Record<string, unknown> = {}, cwd?: unknown): HookEvent => ({
    hook_event_name: 'PreToolUse',
    tool_name,
    tool_input,
    ...(typeof cwd === 'string' && cwd && { cwd }),
  });
  switch (item.type) {
    case 'commandExecution': {
      const command = plainCommand(String(item.command ?? '')).split(/\r?\n/)[0]!;
      // Codex reads and searches with commands. It tells us so.
      const [one, ...more] = Array.isArray(item.commandActions) ? item.commandActions : [];
      if (!more.length && one?.type === 'read' && one.path)
        return pre('Read', { command, file_path: one.path }, item.cwd);
      if (!more.length && one?.type === 'search' && one.query)
        return pre('Grep', { command, pattern: String(one.query) }, item.cwd);
      return pre('shell', { command }, item.cwd);
    }
    case 'fileChange': {
      const c = Array.isArray(item.changes) ? item.changes[0] : null;
      if (typeof c?.path !== 'string') return null;
      return pre(c.kind?.type === 'add' ? 'create' : 'apply_patch', { path: c.path });
    }
    case 'mcpToolCall':
      return pre(`mcp__${item.server}__${item.tool}`);
    case 'webSearch':
      return pre('WebSearch');
    default:
      return pre('Task');
  }
}

/** Counts the sub-agents of a conversation that work now. They are conversations of their own. */
export class CodexHelpers {
  private known = new Map<string, boolean>();

  see(m: Rpc) {
    const p = m?.params;
    const id = p?.threadId;
    if (m?.method === 'thread/status/changed') {
      // The screen also hears of other conversations of the user.
      if (this.known.has(id)) this.known.set(id, p.status?.type === 'active');
      return;
    }
    const item = p?.item;
    if (!/^item\/(started|completed)$/.test(m?.method ?? '')) return;
    if (item?.type === 'subAgentActivity' && typeof item.agentThreadId === 'string') {
      const works = item.kind === 'started' || (item.kind === 'interacted' && !!this.known.get(item.agentThreadId));
      // The end of this item can come a moment after the sub-agent is ready.
      if (m.method === 'item/started' || !this.known.has(item.agentThreadId)) this.known.set(item.agentThreadId, works);
    }
    // Codex before subAgentActivity.
    if (item?.type === 'collabAgentToolCall' && item.tool === 'spawnAgent' && m.method === 'item/completed')
      for (const x of item.receiverThreadIds ?? []) if (!this.known.has(x)) this.known.set(x, true);
  }
  clear() {
    this.known.clear();
  }
  get count() {
    return [...this.known.values()].filter(Boolean).length;
  }
}

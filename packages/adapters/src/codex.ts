/** Codex, the normal program in a terminal. It talks to a local server through our bridge (see codex-bridge.ts). */
import type { Question } from '@agenticpane/protocol';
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

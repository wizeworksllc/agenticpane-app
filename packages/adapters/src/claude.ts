/**
 * Claude Code, the normal program in a terminal. We learn its state from two places:
 * hooks (Claude Code calls us) and the window title (it starts with a sign that shows if it works).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Question } from '@agenticpane/protocol';
import { findProgram, type Program, runProgram } from './find.ts';
import { type Report, short, type Tracked } from './track.ts';

export interface HookEvent {
  hook_event_name: string;
  session_id?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  notification_type?: string;
  message?: string;
  rate_limits?: unknown;
  /** The folder of the CLI. Claude Code and Copilot send it with each event. */
  cwd?: string;
}
/** What we send back to Claude Code. An empty object means "go on as normal". */
export type HookReply = Record<string, unknown>;

const HOOKS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'Stop'];
export const TOKEN_ENV = 'AGENTICPANE_HOOK_TOKEN';

type StatusLine = Record<string, unknown> & { command?: unknown };
/** The status line that the user chose, if any. The project wins from the user's own settings, as in Claude Code. */
function ownStatusLine(cwd: string, env: NodeJS.ProcessEnv): StatusLine | null {
  const home = env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
  const places = [
    path.join(cwd, '.claude', 'settings.local.json'),
    path.join(cwd, '.claude', 'settings.json'),
    path.join(home, 'settings.json'),
  ];
  for (const p of places) {
    try {
      const { statusLine } = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (statusLine) return statusLine;
    } catch {
      // Not there.
    }
  }
  return null;
}

/** Claude Code gives the plan limits only to a status line. Ours sends them to us, and runs the user's own one. */
export function claudeStatusLine(o: {
  node: string;
  program: string;
  url: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
}) {
  const env = o.env ?? process.env;
  const own = ownStatusLine(o.cwd, env);
  if (own && typeof own.command !== 'string') return null;
  const words = [o.node, o.program, o.url].map((w) => w.replaceAll('\\', '/'));
  const quote = words.some((w) => /[^\w:/.@+-]/.test(w));
  // Quotes work in Git Bash, but PowerShell would only print the text.
  if (quote && process.platform === 'win32' && !findProgram('git', env)) return null;
  if (own) words.push(Buffer.from(own.command as string).toString('base64'));
  const command = words.map((w) => (quote ? `'${w.replaceAll("'", "'\\''")}'` : w)).join(' ');
  return { type: 'command', ...own, command };
}

export function claudeHookSettings(url: string, statusLine: object | null = null) {
  const hook = (timeout: number) => [
    {
      hooks: [
        { type: 'http', url, timeout, headers: { Authorization: `Bearer $${TOKEN_ENV}` }, allowedEnvVars: [TOKEN_ENV] },
      ],
    },
  ];
  return {
    ...(statusLine && { statusLine }),
    hooks: {
      ...Object.fromEntries(HOOKS.map((h) => [h, hook(5)])),
      // This call stays open while the question is open, so it may take a day.
      PermissionRequest: hook(86_400),
    },
  };
}

export function claudeLaunch(o: { sessionId: string; resume: boolean; settingsFile: string; task: string }) {
  const args = [o.resume ? '--resume' : '--session-id', o.sessionId, '--settings', o.settingsFile];
  if (o.task) args.push('--', o.task);
  return args;
}

export async function claudeSignedIn(p: Program): Promise<boolean | null> {
  const { out } = await runProgram(p, ['auth', 'status']);
  const m = /"loggedIn"\s*:\s*(true|false)/.exec(out);
  return m ? m[1] === 'true' : null;
}

/** These show a list of choices, so a plain yes or no cannot answer them. */
const TERMINAL_ONLY = new Set(['AskUserQuestion', 'ExitPlanMode']);

function describe(e: HookEvent, id: string): Question {
  const i = e.tool_input ?? {};
  const tool = e.tool_name ?? 'a tool';
  const text = (k: string) => (typeof i[k] === 'string' ? short(i[k] as string) : '');
  if (tool === 'AskUserQuestion') return { id, title: 'It has a question for you', detail: '', answerable: false };
  if (tool === 'ExitPlanMode') return { id, title: 'Its plan is ready for you', detail: '', answerable: false };
  if (text('command')) return { id, title: 'Run this command?', detail: text('command'), answerable: true };
  if (text('file_path')) return { id, title: 'Change this file?', detail: text('file_path'), answerable: true };
  if (text('url')) return { id, title: 'Open this page?', detail: text('url'), answerable: true };
  return { id, title: `Use ${tool}?`, detail: short(JSON.stringify(i), 200), answerable: true };
}

const whatOf = (e: HookEvent) => JSON.stringify([e.tool_name, e.tool_input]);

const CALM = /^✳/;
const BUSY = /^[◐◓◑◒⠀-⣿]/;
const SETTLE_MS = 700;

export class ClaudeTracker {
  private now: Tracked;
  private title = '';
  /** The title comes through the terminal, so it can be later than the hook about the same moment. */
  private calmSinceAsked = false;
  private open: { id: string; what: string; reply: (r: HookReply) => void } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private n = 0;
  private report: Report;

  constructor(report: Report, start: Tracked = { status: 'starting', question: null }) {
    this.now = start;
    this.report = report;
  }

  private set(next: Tracked) {
    const a = this.now;
    this.now = next;
    if (next.question?.id !== a.question?.id) this.calmSinceAsked = false;
    if (a.status !== next.status || a.question?.id !== next.question?.id) this.report(next);
  }

  /** Answers the open hook with "go on as normal", and forgets the question. */
  private letGo() {
    this.open?.reply({});
    this.open = null;
  }

  onHook(e: HookEvent, reply: (r: HookReply) => void) {
    switch (e.hook_event_name) {
      case 'PermissionRequest': {
        this.letGo();
        const q = describe(e, `q${++this.n}`);
        if (q.answerable) this.open = { id: q.id, what: whatOf(e), reply };
        else reply({});
        this.set({ status: 'needs', question: q });
        return;
      }
      case 'PreToolUse':
        reply({});
        if (TERMINAL_ONLY.has(e.tool_name ?? '')) {
          this.set({ status: 'needs', question: describe(e, `q${++this.n}`) });
          return;
        }
        // Agents can use two tools at once. The start of another tool does not answer the open question.
        if (!this.open) this.set({ status: 'working', question: null });
        return;
      case 'UserPromptSubmit':
      case 'PostToolUse':
      case 'PostToolUseFailure':
        reply({});
        // Another tool ended. The question about this one is still open.
        if (this.open && e.hook_event_name !== 'UserPromptSubmit' && this.open.what !== whatOf(e)) return;
        this.letGo();
        this.set({ status: 'working', question: null });
        return;
      case 'Stop':
        reply({});
        this.letGo();
        this.set({ status: 'done', question: null });
        return;
      case 'Notification':
        reply({});
        // A backup, for a question that did not reach us as a PermissionRequest.
        if (/^(permission_prompt|elicitation_dialog)$/.test(e.notification_type ?? '') && this.now.status !== 'needs') {
          this.set({
            status: 'needs',
            question: { id: `q${++this.n}`, title: 'It has a question for you', detail: '', answerable: false },
          });
        }
        return;
      default:
        reply({});
    }
  }

  /** Claude Code closed the open hook by itself: somebody answered in the terminal, or pressed Escape. */
  onHookClosed(reply: (r: HookReply) => void) {
    if (this.open?.reply !== reply) return;
    this.open = null;
    this.set({ status: 'working', question: null });
    this.settle();
  }

  onTitle(title: string) {
    this.title = title;
    if (CALM.test(title)) this.calmSinceAsked = true;
    if (BUSY.test(title) && this.calmSinceAsked && this.now.status === 'needs') {
      // It waited, and now it works again. So the question was answered in the terminal.
      this.letGo();
      this.set({ status: 'working', question: null });
    }
    if (CALM.test(title)) this.settle();
  }

  /** No hook tells us about Escape. A calm title that stays calm means that it waits for the user. */
  private settle() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const calm = CALM.test(this.title);
      if (calm && (this.now.status === 'working' || this.now.status === 'starting')) {
        this.set({ status: 'idle', question: null });
      }
    }, SETTLE_MS);
    this.timer.unref?.();
  }

  answer(questionId: string, yes: boolean): boolean {
    if (!this.open || this.open.id !== questionId) return false;
    const decision = yes ? { behavior: 'allow' } : { behavior: 'deny', message: 'The user said no.' };
    this.open.reply({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
    this.open = null;
    this.set({ status: 'working', question: null });
    return true;
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.letGo();
  }
}

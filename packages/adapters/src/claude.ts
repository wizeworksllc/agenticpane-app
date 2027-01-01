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
  /** Only in the events of a subagent. */
  agent_id?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  notification_type?: string;
  message?: string;
  /** What the person wrote, in `UserPromptSubmit`. */
  prompt?: string;
  /** The final words of the turn, in `Stop`. */
  last_assistant_message?: string;
  /** What still runs, in `Stop` and `SubagentStop`. */
  background_tasks?: { id?: string; type?: string; status?: string }[];
  rate_limits?: unknown;
  /** The folder of the CLI. Claude Code and Copilot send it with each event. */
  cwd?: string;
}
/** What we send back to Claude Code. An empty object means "go on as normal". */
export type HookReply = Record<string, unknown>;

const HOOKS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'Notification',
  'Stop',
  'SubagentStart',
  'SubagentStop',
];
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
  return { id, title: `Use ${tool}?`, detail: short(JSON.stringify(i)), answerable: true };
}

/** The agent that the user talks to. A subagent has its own id. */
const MAIN = '';
const whatOf = (e: HookEvent) => JSON.stringify([e.tool_name, e.tool_input]);

const CALM = /^✳/;
const BUSY = /^[◐◓◑◒⠀-⣿]/;
const SETTLE_MS = 700;

interface OpenQuestion {
  q: Question;
  what: string;
  agent: string;
  reply: (r: HookReply) => void;
}

export class ClaudeTracker {
  private now: Tracked;
  private title = '';
  /** The title comes through the terminal, so it can be later than the hook about the same moment. */
  private calmSinceAsked = false;
  /** Subagents can ask at the same time. The terminal shows the oldest question first, and so do we. */
  private open: OpenQuestion[] = [];
  /** A question that only the terminal can answer. With no agent, we do not know who asked. */
  private other: { q: Question; agent: string | null } | null;
  /** The subagents that work now. */
  private helpers = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private n = 0;
  private report: Report;

  constructor(report: Report, start: Tracked = { status: 'starting', question: null }) {
    this.now = start;
    this.other = start.question && { q: start.question, agent: null };
    this.report = report;
  }

  private set(state: Tracked) {
    const a = this.now;
    const next = { ...state, helpers: this.helpers.size };
    this.now = next;
    if (next.question?.id !== a.question?.id) this.calmSinceAsked = false;
    if (a.status !== next.status || a.question?.id !== next.question?.id || (a.helpers ?? 0) !== next.helpers)
      this.report(next);
  }

  /** Shows the oldest open question. With no question, the agent has this status. */
  private show(status: Tracked['status']) {
    const question = this.open[0]?.q ?? this.other?.q ?? null;
    this.set(question ? { status: 'needs', question } : { status, question: null });
  }

  /** Answers these open hooks with "go on as normal", and forgets the questions. */
  private letGo(which: (o: OpenQuestion) => boolean) {
    const gone = this.open.filter(which);
    this.open = this.open.filter((o) => !gone.includes(o));
    for (const o of gone) o.reply({});
  }

  /** This agent went on, so its question for the terminal has an answer. */
  private wentOn(agent: string) {
    if (this.other && (this.other.agent ?? agent) === agent) this.other = null;
  }

  private count(e: HookEvent) {
    const id = e.agent_id;
    if (e.hook_event_name === 'SubagentStop') this.helpers.delete(id ?? '');
    // Any other event of a subagent means that it works, also when we missed its start.
    else if (id) this.helpers.add(id);
    else if (e.hook_event_name === 'Stop') {
      // The end of a turn says what goes on in the background.
      const on = (Array.isArray(e.background_tasks) ? e.background_tasks : []).filter(
        (t) => t?.type === 'subagent' && t.status === 'running' && t.id,
      );
      this.helpers = new Set(on.map((t) => t.id!));
    }
  }

  onHook(e: HookEvent, reply: (r: HookReply) => void) {
    this.count(e);
    this.follow(e, reply);
    this.set(this.now);
  }

  private follow(e: HookEvent, reply: (r: HookReply) => void) {
    const agent = e.agent_id ?? MAIN;
    const ask = () => describe(e, `q${++this.n}`);
    switch (e.hook_event_name) {
      case 'PermissionRequest': {
        const q = ask();
        if (q.answerable) this.open.push({ q, what: whatOf(e), agent, reply });
        else {
          reply({});
          this.other = { q, agent };
        }
        this.show('needs');
        return;
      }
      case 'PreToolUse':
        reply({});
        if (TERMINAL_ONLY.has(e.tool_name ?? '')) this.other = { q: ask(), agent };
        else this.wentOn(agent);
        // Agents can use two tools at once. The start of another tool does not answer an open question.
        this.show('working');
        return;
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        reply({});
        // Only the question about this tool is closed.
        const done = this.open.find((o) => o.agent === agent && o.what === whatOf(e));
        this.letGo((o) => o === done);
        this.wentOn(agent);
        this.show('working');
        return;
      }
      case 'UserPromptSubmit':
      case 'Stop':
      case 'SubagentStop':
        reply({});
        // Subagents can work on in the background, and their questions stay open.
        this.letGo((o) => o.agent === agent);
        this.wentOn(agent);
        if (e.hook_event_name !== 'SubagentStop') this.show(e.hook_event_name === 'Stop' ? 'done' : 'working');
        else this.show(this.now.status === 'needs' ? 'working' : this.now.status);
        return;
      case 'Notification':
        reply({});
        // A backup, for a question that did not reach us as a PermissionRequest.
        if (/^(permission_prompt|elicitation_dialog)$/.test(e.notification_type ?? '') && this.now.status !== 'needs') {
          const q = { id: `q${++this.n}`, title: 'It has a question for you', detail: '', answerable: false };
          this.other = { q, agent: null };
          this.show('needs');
        }
        return;
      default:
        reply({});
    }
  }

  /** Claude Code closed the open hook by itself: somebody said no in the terminal, or pressed Escape. */
  onHookClosed(reply: (r: HookReply) => void) {
    const o = this.open.find((x) => x.reply === reply);
    if (!o) return;
    this.open = this.open.filter((x) => x !== o);
    this.show('working');
    this.settle();
  }

  onTitle(title: string) {
    this.title = title;
    if (CALM.test(title)) this.calmSinceAsked = true;
    // The title is about the main agent. It says nothing about the question of a subagent.
    const aboutMain = (this.open[0]?.agent ?? MAIN) === MAIN;
    if (BUSY.test(title) && this.calmSinceAsked && this.now.status === 'needs' && aboutMain) {
      // It waited, and now it works again. So the question was answered in the terminal.
      this.letGo((o) => o.agent === MAIN);
      this.other = null;
      this.show('working');
    }
    if (CALM.test(title)) this.settle();
  }

  /** No hook tells us about Escape. A calm title that stays calm means that it waits for the user. */
  private settle() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const calm = CALM.test(this.title);
      if (calm && (this.now.status === 'working' || this.now.status === 'starting')) {
        // Escape ends the subagents too. One in the background goes on, and its next step counts it again.
        this.helpers.clear();
        this.set({ status: 'idle', question: null });
      }
    }, SETTLE_MS);
    this.timer.unref?.();
  }

  answer(questionId: string, yes: boolean): boolean {
    const o = this.open.find((x) => x.q.id === questionId);
    if (!o) return false;
    const decision = yes ? { behavior: 'allow' } : { behavior: 'deny', message: 'The user said no.' };
    this.open = this.open.filter((x) => x !== o);
    o.reply({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
    this.show('working');
    return true;
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.letGo(() => true);
  }
}

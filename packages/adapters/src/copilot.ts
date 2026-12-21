/**
 * GitHub Copilot, the normal program in a terminal. We learn its state from two places:
 * hooks (Copilot calls us when a turn starts or ends, and when it has a question) and the screen.
 * No hook tells us that the user answered a question, or stopped the work. The bottom of the screen does.
 */
import type { Question } from '@agenticpane/protocol';
import type { HookEvent, HookReply } from './claude.ts';
import { type Report, short, type Tracked } from './track.ts';

const HOOKS = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'Notification'];
/** Without this, Copilot does not call an address on this computer. */
export const COPILOT_ENV = { COPILOT_HOOK_ALLOW_LOCALHOST: '1' };

/**
 * Copilot takes hooks for one start only from a plugin folder. These are its two files.
 * Copilot 1.0.129 ignores hooks that are written inside `plugin.json` itself.
 */
export function copilotPlugin(url: string, token: string) {
  const hook = { type: 'http', url, headers: { Authorization: `Bearer ${token}` }, timeoutSec: 5 };
  return {
    'plugin.json': {
      name: 'agenticpane',
      version: '1.0.0',
      description: 'Tells AgenticPane when Copilot works and when it needs you.',
      hooks: 'hooks.json',
    },
    'hooks.json': { version: 1, hooks: Object.fromEntries(HOOKS.map((h) => [h, [hook]])) },
  };
}

/** `--session-id` continues the conversation with this name, or starts it. */
export function copilotLaunch(o: { sessionId: string; pluginDir: string; task: string }) {
  const args = ['--plugin-dir', o.pluginDir, '--session-id', o.sessionId];
  if (o.task) args.push(`--interactive=${o.task}`);
  return args;
}

const RULE = /^\s*─{10,}/;

/** What the bottom of the Copilot screen says. Null when we do not know. */
export function readCopilotScreen(text: string): 'working' | 'asks' | 'ready' | null {
  const lines = text.split('\n').filter((l) => l.trim());
  const end = lines.slice(-5).join('\n');
  if (/\besc (to )?cancel\b|\benter (to select|accept)\b/i.test(end)) return 'asks';
  const lastRule = lines.findLastIndex((l) => RULE.test(l));
  if (/^\s*\S\s+Working\b|\bctrl\+c interrupt\b/m.test(lines.slice(lastRule + 1).join('\n'))) return 'working';
  const firstRule = lines.slice(0, Math.max(0, lastRule)).findLastIndex((l) => RULE.test(l));
  return firstRule >= 0 && /^\s*❯/.test(lines[firstRule + 1]!) ? 'ready' : null;
}

function describe(message: string, id: string): Question {
  const [, kind, detail] = /^(Run command|Edit file|Create file|Write file): ([\s\S]+)$/.exec(message) ?? [];
  const title = !kind
    ? 'It has a question for you'
    : kind === 'Run command'
      ? 'Run this command?'
      : 'Change this file?';
  return { id, title, detail: short(detail ?? ''), answerable: false };
}

/** After a hook, the screen can be behind for a moment. */
const TRUST_HOOK_MS = 1_500;

export class CopilotTracker {
  private now: Tracked;
  private report: Report;
  private n = 0;
  private asked: Question | null = null;
  private seen: ReturnType<typeof readCopilotScreen> = null;
  private hookAt = 0;

  constructor(report: Report, start: Tracked = { status: 'starting', question: null }) {
    this.now = start;
    this.report = report;
    this.asked = start.question;
  }

  private set(next: Tracked) {
    const a = this.now;
    this.now = next;
    if (a.status !== next.status || a.question?.id !== next.question?.id) this.report(next);
  }

  private hookSays(next: Tracked) {
    this.hookAt = Date.now();
    this.seen = null;
    this.asked = next.question;
    this.set(next);
  }

  onHook(e: HookEvent, reply: (r: HookReply) => void) {
    reply({});
    switch (e.hook_event_name) {
      case 'UserPromptSubmit':
        this.hookSays({ status: 'working', question: null });
        return;
      case 'PostToolUse':
      case 'PostToolUseFailure':
        // Copilot can use two tools at once. The end of one does not answer the question about the other.
        if (this.now.status !== 'needs') this.set({ status: 'working', question: null });
        return;
      case 'Notification':
        if (!/^(permission_prompt|elicitation_dialog)$/.test(e.notification_type ?? '')) return;
        this.hookSays({ status: 'needs', question: describe(e.message ?? '', `q${++this.n}`) });
        return;
      case 'Stop':
        this.hookSays({ status: 'done', question: null });
    }
  }

  /** Called some times after each change on the screen. One look can hit a half-drawn screen, so we want two. */
  onScreen(text: string) {
    if (Date.now() - this.hookAt < TRUST_HOOK_MS) return;
    const before = this.seen;
    this.seen = readCopilotScreen(text);
    if (!this.seen || this.seen !== before) return;
    const { status } = this.now;
    if (this.seen === 'working' && status !== 'working') this.set({ status: 'working', question: null });
    if (this.seen === 'ready' && status !== 'done' && status !== 'idle') {
      this.asked = null;
      this.set({ status: 'idle', question: null });
    }
    // Only a question that we know about. The user can also open a list, and that needs nobody.
    if (this.seen === 'asks' && status === 'working' && this.asked) this.set({ status: 'needs', question: this.asked });
  }

  onHookClosed() {}
  onTitle() {}
  answer() {
    return false;
  }
  stop() {}
}

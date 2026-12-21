/**
 * How many tokens the CLIs used. Each CLI writes a file for each conversation, and we read only the numbers in it.
 * We never keep text from a conversation.
 */
import path from 'node:path';

export type UsageTool = 'claude' | 'codex' | 'copilot';

/** One call of a model. */
export interface UsageCall {
  /** The same call can be in two files, or two times in one file. Then it has the same key. */
  key: string;
  at: number;
  session: string;
  project: string;
  model: string;
  /** New text that went in. Text that the model read again from its memory is in `cached`. */
  input: number;
  cached: number;
  output: number;
  /** Copilot counts its plan in credits. */
  credits: number;
}
export interface PlanLimit {
  minutes: number;
  percent: number;
  resetsAt: number | null;
  seenAt: number;
}
/** What we remember about a file, so that we can go on later where we stopped. */
export interface FileState {
  session?: string;
  project?: string;
  model?: string;
  last?: number;
}
// biome-ignore lint/suspicious/noExplicitAny: these are files of other programs, so each value is checked where we use it
type Json = Record<string, any>;
export interface UsageSource {
  tool: UsageTool;
  folders: (home: string, env: NodeJS.ProcessEnv) => string[];
  isOurs: (file: string) => boolean;
  /** A fast look at the raw line. Most lines hold text that we do not need, and some are very long. */
  wants: (line: Buffer) => boolean;
  read: (o: Json, state: FileState, file: string) => { call?: UsageCall; limits?: PlanLimit[] } | null;
}

const count = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.round(x) : 0);
const text = (x: unknown) => (typeof x === 'string' ? x : '');
const time = (x: unknown) => Date.parse(text(x)) || 0;
const head = (line: Buffer, word: string) => line.subarray(0, 400).includes(word);
const percent = (x: unknown) => (typeof x === 'number' ? Math.max(0, Math.min(100, x)) : null);
const seconds = (x: unknown) => (typeof x === 'number' ? x * 1000 : null);

const claude: UsageSource = {
  tool: 'claude',
  folders: (home, env) => [path.join(env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude'), 'projects')],
  isOurs: (f) => f.endsWith('.jsonl'),
  wants: (l) => l.includes('"assistant"') && l.includes('"usage"'),
  read(o) {
    const u = o.type === 'assistant' && o.message?.usage;
    if (!u) return null;
    return {
      call: {
        // One answer is written as several lines, and each line has the same numbers.
        key: text(o.message.id) || text(o.uuid),
        at: time(o.timestamp),
        session: text(o.sessionId),
        project: text(o.cwd),
        model: text(o.message.model),
        input: count(u.input_tokens) + count(u.cache_creation_input_tokens),
        cached: count(u.cache_read_input_tokens),
        output: count(u.output_tokens),
        credits: 0,
      },
    };
  },
};

const codex: UsageSource = {
  tool: 'codex',
  folders: (home, env) => {
    const at = env.CODEX_HOME ?? path.join(home, '.codex');
    return [path.join(at, 'sessions'), path.join(at, 'archived_sessions')];
  },
  isOurs: (f) => /\.jsonl(\.zst)?$/.test(f),
  wants: (l) => head(l, '"token_count"') || head(l, '"session_meta"') || head(l, '"turn_context"'),
  read(o, state) {
    const p = o.payload ?? {};
    if (o.type === 'session_meta') {
      // A helper of a conversation, such as the reviewer, counts for that conversation.
      state.session ??= text(p.parent_thread_id) || text(p.id);
      state.project ??= text(p.cwd);
      return null;
    }
    if (o.type === 'turn_context') {
      state.model = text(p.model) || state.model;
      return null;
    }
    if (p.type !== 'token_count') return null;
    const at = time(o.timestamp);
    const limits: PlanLimit[] = [];
    // Other names are limits for one special model.
    if (p.rate_limits?.limit_id === 'codex')
      for (const w of [p.rate_limits.primary, p.rate_limits.secondary]) {
        const used = percent(w?.used_percent);
        if (used !== null && count(w.window_minutes))
          limits.push({ minutes: count(w.window_minutes), percent: used, resetsAt: seconds(w.resets_at), seenAt: at });
      }
    const total = count(p.info?.total_token_usage?.total_tokens);
    const u = p.info?.last_token_usage;
    if (!u || !total) return { limits };
    const first = state.last === undefined;
    const again = state.last === total;
    state.last = total;
    // A file that goes on from an older file begins with the last entry of that file.
    if (again || (first && total !== count(u.total_tokens))) return { limits };
    const cached = Math.min(count(u.cached_input_tokens), count(u.input_tokens));
    return {
      limits,
      call: {
        key: `${text(o.timestamp)}:${total}`,
        at,
        session: state.session ?? '',
        project: state.project ?? '',
        model: state.model ?? '',
        input: count(u.input_tokens) - cached,
        cached,
        output: count(u.output_tokens),
        credits: 0,
      },
    };
  },
};

const copilot: UsageSource = {
  tool: 'copilot',
  folders: (home, env) => [path.join(env.COPILOT_HOME ?? path.join(home, '.copilot'), 'session-state')],
  isOurs: (f) => path.basename(f) === 'events.jsonl',
  wants: (l) => head(l, '"session.usage_record"') || head(l, '"session.start"'),
  read(o, state, file) {
    if (o.type === 'session.start') state.project = text(o.data?.context?.cwd);
    const u = o.type === 'session.usage_record' && o.data?.usage;
    if (!u) return null;
    const session = path.basename(path.dirname(file));
    const cached = Math.min(count(u.cacheReadTokens), count(u.inputTokens));
    return {
      call: {
        key: `${text(u.accounting?.sourceSessionId) || session}:${count(u.accounting?.sequence)}:${text(o.timestamp)}`,
        at: time(o.timestamp),
        session,
        project: state.project ?? '',
        model: text(u.model),
        input: count(u.inputTokens) - cached,
        cached,
        output: count(u.outputTokens),
        credits: count(u.copilotUsage?.totalNanoAiu) / 1e9,
      },
    };
  },
};

export const USAGE_SOURCES: UsageSource[] = [claude, codex, copilot];

/** Claude Code tells its plan limits only to a status line program. See statusline.ts. */
export function claudeLimits(r: unknown, now = Date.now()): PlanLimit[] {
  const all = (r ?? {}) as Json;
  return Object.entries({ five_hour: 300, seven_day: 10_080 }).flatMap(([name, minutes]) => {
    const used = percent(all[name]?.used_percentage);
    return used === null ? [] : [{ minutes, percent: used, resetsAt: seconds(all[name].resets_at), seenAt: now }];
  });
}

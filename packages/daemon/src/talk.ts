/**
 * The conversation with an agent, for the chat in the web app. Claude Code writes each conversation to a file, and we
 * read the end of it when somebody looks. We keep nothing on disk. Out go only the words of the person, the answers of
 * the agent, and a few words for each tool. Its thinking and what its tools read stay on this computer.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Talk, TalkItem } from '@agenticpane/protocol';
import { activityOf } from './activity.ts';

/** One result of a tool can be more than half a megabyte. */
const TAIL = 4 * 1024 * 1024;
const MAX_ITEMS = 200;
const MAX_TEXT = 20_000;
const MAX_ALL = 400_000;

// biome-ignore lint/suspicious/noExplicitAny: the file is of another program, so each value is checked where we use it
type Json = Record<string, any>;
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const cut = (t: string) => (t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}…` : t);

/** The words of a person. Claude Code also writes its own notes as if the person said them, inside tags. */
function said(text: string): string {
  const command = /^<command-(?:name|message)>/.test(text) && /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1];
  if (command) return `${command} ${/<command-args>([^<]*)<\/command-args>/.exec(text)?.[1] ?? ''}`.trim();
  return /^<[a-z][\w-]*>/.test(text) ? '' : text.trim();
}
/** Some lines are messages of other programs. An older Claude Code does not say who wrote a line. */
const byPerson = (origin: unknown) => {
  const kind = typeof origin === 'object' ? (origin as Json | null)?.kind : origin;
  return kind === undefined || kind === null || kind === 'human';
};

export function readTalk(lines: Iterable<string>): TalkItem[] {
  const out: TalkItem[] = [];
  const tools = new Map<string, TalkItem>();
  const seen = new Set<string>();
  const add = (o: Json, n: number, kind: TalkItem['kind'], text: string) => {
    if (!text) return null;
    const item: TalkItem = { id: `${str(o.uuid)}:${n}`, kind, text: cut(text), at: Date.parse(str(o.timestamp)) || 0 };
    out.push(item);
    return item;
  };
  for (const line of lines) {
    let o: Json;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!o || typeof o !== 'object' || o.isSidechain || o.isMeta || o.isCompactSummary) continue;
    if (o.uuid && seen.has(o.uuid)) continue;
    if (o.uuid) seen.add(o.uuid);
    if (o.type === 'system' && o.subtype === 'compact_boundary') {
      add(o, 0, 'note', 'Claude made a summary of everything before this.');
      continue;
    }
    // A message that the person sent while the agent worked.
    const q = o.type === 'attachment' && o.attachment;
    if (q && q.type === 'queued_command' && q.commandMode === 'prompt' && !q.isMeta && byPerson(q.origin)) {
      add(o, 0, 'you', said(str(q.prompt)));
      continue;
    }
    if (o.type !== 'user' && o.type !== 'assistant') continue;
    const content = o.message?.content;
    const blocks: Json[] = Array.isArray(content) ? content : [{ type: 'text', text: str(content) }];
    blocks.forEach((b, n) => {
      if (o.type === 'assistant') {
        if (b?.type === 'text') add(o, n, 'agent', str(b.text).trim());
        if (b?.type === 'tool_use') {
          const doing = activityOf({
            hook_event_name: 'PreToolUse',
            tool_name: str(b.name),
            tool_input: b.input ?? {},
          });
          const item = add(o, n, 'tool', doing ?? '');
          if (item) tools.set(str(b.id), item);
        }
        return;
      }
      if (b?.type === 'tool_result') {
        const tool = tools.get(str(b.tool_use_id));
        if (tool && b.is_error === true) tool.failed = true;
        return;
      }
      if (!byPerson(o.origin)) return;
      if (b?.type === 'image') add(o, n, 'you', '[Picture]');
      if (b?.type !== 'text') return;
      const text = str(b.text);
      if (text.startsWith('[Request interrupted')) add(o, n, 'note', 'You stopped it here.');
      else add(o, n, 'you', said(text));
    });
  }
  return out;
}

/** The newest items, up to a size that a phone can load. */
function newest(all: TalkItem[]): TalkItem[] {
  let size = 0;
  let from = all.length;
  while (from > 0 && all.length - from < MAX_ITEMS) {
    size += all[from - 1]!.text.length;
    if (size > MAX_ALL && from < all.length) break;
    from--;
  }
  return all.slice(from);
}

export class Talks {
  private projects: string;
  private files = new Map<string, string>();
  /** The last reading of each file. Many looks find nothing new. */
  private last = new Map<string, { size: number; at: number; talk: Talk }>();

  constructor(home: string, env: NodeJS.ProcessEnv = process.env) {
    this.projects = path.join(env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude'), 'projects');
  }

  private async find(session: string): Promise<string | null> {
    // The name comes from another program, and becomes a part of a path.
    if (!/^[\w-]{1,100}$/.test(session)) return null;
    const known = this.files.get(session);
    if (known) return known;
    for (const folder of await fs.readdir(this.projects).catch(() => [])) {
      const file = path.join(this.projects, folder, `${session}.jsonl`);
      if (!(await fs.stat(file).catch(() => null))?.isFile()) continue;
      this.files.set(session, file);
      return file;
    }
    return null;
  }

  /** Null when nothing changed since the reading with this tag. */
  async read(session: string, have: string | null): Promise<Talk | null> {
    const file = await this.find(session);
    const h = file && (await fs.open(file, 'r').catch(() => null));
    if (!h) {
      this.files.delete(session);
      this.last.delete(session);
      return have === 'none' ? null : { tag: 'none', items: [], more: false };
    }
    try {
      const { size, mtimeMs: at } = await h.stat();
      let r = this.last.get(session);
      if (!r || r.size !== size || r.at !== at) {
        const from = Math.max(0, size - TAIL);
        const buf = Buffer.alloc(size - from);
        const { bytesRead } = await h.read(buf, 0, buf.length, from);
        const lines = buf.toString('utf8', 0, bytesRead).split('\n');
        // The first line is cut when we start in the middle.
        if (from > 0) lines.shift();
        const all = readTalk(lines);
        const items = newest(all);
        const tag = createHash('sha256').update(JSON.stringify(items)).digest('base64url');
        r = { size, at, talk: { tag, items, more: from > 0 || items.length < all.length } };
        this.last.delete(session);
        this.last.set(session, r);
        if (this.last.size > 20) this.last.delete(this.last.keys().next().value!);
      }
      return r.talk.tag === have ? null : r.talk;
    } finally {
      await h.close();
    }
  }
}

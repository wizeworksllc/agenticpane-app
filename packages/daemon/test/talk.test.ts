import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readTalk, Talks } from '../src/talk.ts';

let n = 0;
const line = (o: object) =>
  JSON.stringify({ uuid: `u${++n}`, timestamp: '2026-12-30T10:00:00.000Z', isSidechain: false, ...o });
const user = (content: unknown, more = {}) => line({ type: 'user', message: { role: 'user', content }, ...more });
const agent = (...content: object[]) => line({ type: 'assistant', message: { role: 'assistant', content } });
const short = (lines: string[]) => readTalk(lines).map((x) => `${x.kind}: ${x.text}${x.failed ? ' (failed)' : ''}`);

describe('the conversation of Claude Code', () => {
  it('gives the words of both, and a few words for each tool', () => {
    expect(
      short([
        user('Fix the date', { origin: { kind: 'human' } }),
        agent({ type: 'thinking', thinking: 'a secret thought' }),
        agent({ type: 'text', text: 'I look at it.' }),
        agent({ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test\nrm x' } }),
        user([{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'a secret result' }]),
        agent({ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/a/b/date.ts' } }),
        user([{ type: 'tool_result', tool_use_id: 't2', content: 'the secret file' }]),
        agent({ type: 'text', text: '**Done.**' }),
        user([
          { type: 'image', source: {} },
          { type: 'text', text: 'Like this' },
        ]),
        user([{ type: 'text', text: '[Request interrupted by user]' }]),
      ]),
    ).toEqual([
      'you: Fix the date',
      'agent: I look at it.',
      'tool: Runs pnpm test (failed)',
      'tool: Reads date.ts',
      'agent: **Done.**',
      'you: [Picture]',
      'you: Like this',
      'note: You stopped it here.',
    ]);
  });

  it('leaves out what other programs wrote, and lines that it does not know', () => {
    const queued = (origin: string, more = {}) =>
      line({
        type: 'attachment',
        attachment: {
          type: 'queued_command',
          commandMode: 'prompt',
          prompt: `from ${origin}`,
          origin: { kind: origin },
          ...more,
        },
      });
    expect(
      short([
        user('<system-reminder>Be good</system-reminder>'),
        user('<task-notification>x</task-notification>', { origin: { kind: 'task-notification' } }),
        user('A message of another program', { origin: { kind: 'peer' } }),
        user('A note', { isMeta: true }),
        user('A helper', { isSidechain: true }),
        user('Everything before', { isCompactSummary: true }),
        user(
          '<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>all</command-args>',
        ),
        user('<b> is a tag in HTML? No: <div>'),
        queued('human'),
        queued('peer'),
        line({ type: 'system', subtype: 'compact_boundary' }),
        line({ type: 'something-new' }),
        'not json',
        'null',
        line({ type: 'assistant', message: { content: [null, { type: 'text' }] } }),
      ]),
    ).toEqual(['you: /review all', 'you: from human', 'note: Claude made a summary of everything before this.']);
  });
});

describe('the file of a conversation', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-talk-'));
  const folder = path.join(home, '.claude', 'projects', 'p');
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it('sends it only when it changed, and reads only the end of a long one', async () => {
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 's-1.jsonl');
    const t = new Talks(home, {});
    expect(await t.read('s-1', null)).toEqual({ tag: 'none', items: [], more: false });
    expect(await t.read('s-1', 'none')).toBeNull();
    fs.writeFileSync(file, `${user('One')}\n`);
    const one = (await t.read('s-1', 'none'))!;
    expect(one.items.map((x) => x.text)).toEqual(['One']);
    expect(one.more).toBe(false);
    expect(await t.read('s-1', one.tag)).toBeNull();
    // Claude Code writes many lines that are not for people. They change nothing here.
    fs.appendFileSync(file, `${line({ type: 'mode' })}\n`);
    expect(await t.read('s-1', one.tag)).toBeNull();
    fs.appendFileSync(file, `${line({ type: 'x', big: 'x'.repeat(5 * 1024 * 1024) })}\n${user('Two')}\n{"half a li`);
    const two = (await t.read('s-1', one.tag))!;
    expect(two.items.map((x) => x.text)).toEqual(['Two']);
    expect(two.more).toBe(true);
    // A name can never lead out of the folder.
    fs.writeFileSync(path.join(home, 'other.jsonl'), `${user('Secret')}\n`);
    expect((await t.read('../../../other', null))!.items).toEqual([]);
  });
});

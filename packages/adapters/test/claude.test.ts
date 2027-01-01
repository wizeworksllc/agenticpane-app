import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeTracker, CodexHelpers, claudeLaunch } from '../src/index.ts';

function setup() {
  const seen: string[] = [];
  let last = '';
  const t = new ClaudeTracker((x) => {
    // It also reports when only the number of subagents changed.
    const now = `${x.status} ${x.question?.id}`;
    if (now !== last) seen.push(x.question ? `${x.status}(${x.question.title})` : x.status);
    last = now;
  });
  const hook = (hook_event_name: string, extra = {}) => {
    const reply = vi.fn();
    t.onHook({ hook_event_name, ...extra }, reply);
    return reply;
  };
  return { t, seen, hook };
}
const ASK = { tool_name: 'Bash', tool_input: { command: 'pnpm add ws' } };

describe('Claude Code state', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('follows a normal task', () => {
    const { t, seen, hook } = setup();
    t.onTitle('✳ Claude Code');
    vi.advanceTimersByTime(1000);
    hook('UserPromptSubmit');
    t.onTitle('◐ Fix it');
    hook('PreToolUse', ASK);
    hook('Stop');
    t.onTitle('✳ Fix it');
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual(['idle', 'working', 'done']);
  });

  it('keeps the question open until the user answers from outside', () => {
    const { t, seen, hook } = setup();
    hook('UserPromptSubmit');
    const reply = hook('PermissionRequest', ASK);
    expect(reply).not.toHaveBeenCalled();
    expect(seen.at(-1)).toBe('needs(Run this command?)');
    expect(t.answer('wrong', true)).toBe(false);
    expect(t.answer('q1', true)).toBe(true);
    expect(reply).toHaveBeenCalledWith({
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
    });
    expect(seen.at(-1)).toBe('working');
    expect(t.answer('q1', true)).toBe(false);
  });

  it('sees an answer in the terminal, before a long command ends', () => {
    const { t, seen, hook } = setup();
    const reply = hook('PermissionRequest', ASK);
    t.onTitle('✳ x');
    t.onTitle('◐ x');
    expect(seen.at(-1)).toBe('working');
    expect(reply).toHaveBeenCalledWith({});
  });

  it('keeps the question when an older title arrives late', () => {
    const { t, seen, hook } = setup();
    t.onTitle('✳ x');
    hook('UserPromptSubmit');
    const reply = hook('PermissionRequest', ASK);
    t.onTitle('◐ x');
    expect(seen.at(-1)).toBe('needs(Run this command?)');
    expect(reply).not.toHaveBeenCalled();
  });

  it('is ready again after Escape on a question', () => {
    const { t, seen, hook } = setup();
    hook('UserPromptSubmit');
    const reply = hook('PermissionRequest', ASK);
    t.onTitle('✳ x');
    t.onHookClosed(reply);
    vi.advanceTimersByTime(1000);
    expect(seen.slice(-2)).toEqual(['working', 'idle']);
  });

  it('is ready again after Escape while it writes', () => {
    const { t, seen, hook } = setup();
    hook('UserPromptSubmit');
    t.onTitle('◐ x');
    t.onTitle('✳ x');
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual(['working', 'idle']);
  });

  it('does not lose an open question when another tool starts or ends', () => {
    const { t, seen, hook } = setup();
    hook('PermissionRequest', ASK);
    hook('PreToolUse', { tool_name: 'Read' });
    hook('PostToolUse', { tool_name: 'Read' });
    expect(seen).toEqual(['needs(Run this command?)']);
    expect(t.answer('q1', false)).toBe(true);
  });

  it('keeps the questions of two subagents, and shows the oldest first', () => {
    const { t, seen, hook } = setup();
    const a = hook('PermissionRequest', { ...ASK, agent_id: 'a' });
    const b = hook('PermissionRequest', { ...ASK, agent_id: 'b' });
    // The main agent stops, gets a new prompt and works again. The subagents still wait.
    hook('Stop');
    hook('UserPromptSubmit');
    t.onTitle('✳ x');
    t.onTitle('◐ x');
    expect(seen).toEqual(['needs(Run this command?)']);
    expect(a).not.toHaveBeenCalled();
    expect(t.answer('q1', true)).toBe(true);
    expect(a.mock.calls[0]?.[0].hookSpecificOutput.decision.behavior).toBe('allow');
    expect(b).not.toHaveBeenCalled();
    expect(seen.at(-1)).toBe('needs(Run this command?)');
    expect(t.answer('q2', false)).toBe(true);
    expect(b.mock.calls[0]?.[0].hookSpecificOutput.decision.behavior).toBe('deny');
    expect(seen.at(-1)).toBe('working');
  });

  it('closes only the question of the subagent that went on', () => {
    const { t, hook } = setup();
    const a = hook('PermissionRequest', { ...ASK, agent_id: 'a' });
    const b = hook('PermissionRequest', { ...ASK, agent_id: 'b' });
    hook('PostToolUse', { ...ASK, agent_id: 'b' });
    expect(b).toHaveBeenCalledWith({});
    expect(a).not.toHaveBeenCalled();
    hook('SubagentStop', { agent_id: 'a' });
    expect(a).toHaveBeenCalledWith({});
    expect(t.answer('q1', true)).toBe(false);
  });

  it('keeps a list of choices while a subagent works', () => {
    const { seen, hook } = setup();
    hook('PreToolUse', { tool_name: 'AskUserQuestion' });
    hook('PreToolUse', { tool_name: 'Read', agent_id: 'a' });
    hook('PostToolUse', { tool_name: 'Read', agent_id: 'a' });
    expect(seen).toEqual(['needs(It has a question for you)']);
    hook('PostToolUse', { tool_name: 'AskUserQuestion' });
    expect(seen.at(-1)).toBe('working');
  });

  it('closes the question when that same tool has run', () => {
    const { seen, hook } = setup();
    hook('PermissionRequest', ASK);
    hook('PostToolUse', ASK);
    expect(seen.at(-1)).toBe('working');
  });

  it('sends the user to the terminal for a list of choices', () => {
    const { t, seen, hook } = setup();
    const reply = hook('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [] } });
    expect(reply).toHaveBeenCalledWith({});
    expect(seen.at(-1)).toBe('needs(It has a question for you)');
    expect(t.answer('q1', true)).toBe(false);
  });

  it('gives a task that looks like an option to Claude Code as text', () => {
    const args = claudeLaunch({ sessionId: 's', resume: false, settingsFile: 'f', task: '--help me' });
    expect(args.slice(-2)).toEqual(['--', '--help me']);
  });
});

describe('sub-agents at work', () => {
  it('counts those of Claude Code, also one that goes on after the turn', () => {
    const seen: (number | undefined)[] = [];
    const t = new ClaudeTracker((x) => seen.push(x.helpers));
    const hook = (hook_event_name: string, extra = {}) => t.onHook({ hook_event_name, ...extra }, () => {});
    const running = (id: string) => ({ id, type: 'subagent', status: 'running' });
    hook('UserPromptSubmit');
    hook('SubagentStart', { agent_id: 'a' });
    hook('SubagentStart', { agent_id: 'b' });
    hook('PreToolUse', { agent_id: 'a', tool_name: 'Bash' });
    expect(seen).toEqual([0, 1, 2]);
    hook('SubagentStop', { agent_id: 'a', background_tasks: [running('a'), running('b')] });
    hook('Stop', { background_tasks: [running('b'), { id: 'x', type: 'shell', status: 'running' }] });
    expect(seen.at(-1)).toBe(1);
    hook('SubagentStop', { agent_id: 'b', background_tasks: [running('b')] });
    expect(seen.at(-1)).toBe(0);
    // We were not there when this one started.
    hook('PostToolUse', { agent_id: 'c', tool_name: 'Bash' });
    expect(seen.at(-1)).toBe(1);
    hook('Stop');
    expect(seen.at(-1)).toBe(0);
  });

  it('counts those of Codex, as Codex 0.180 tells it, and no other conversation', () => {
    const h = new CodexHelpers();
    const act = (method: string, kind: string, agentThreadId: string) =>
      h.see({ method, params: { threadId: 'main', item: { type: 'subAgentActivity', kind, agentThreadId } } });
    const status = (threadId: string, type: string) =>
      h.see({ method: 'thread/status/changed', params: { threadId, status: { type } } });
    status('main', 'active');
    status('another', 'active');
    expect(h.count).toBe(0);
    for (const id of ['a', 'b']) {
      act('item/started', 'started', id);
      act('item/completed', 'started', id);
      status(id, 'idle');
      status(id, 'active');
    }
    expect(h.count).toBe(2);
    act('item/started', 'completed', 'a');
    status('a', 'idle');
    act('item/completed', 'completed', 'a');
    expect(h.count).toBe(1);
    // The main agent writes to the first one again, and it works again.
    act('item/started', 'interacted', 'a');
    status('a', 'active');
    act('item/completed', 'interacted', 'a');
    expect(h.count).toBe(2);
    status('a', 'idle');
    status('b', 'idle');
    expect(h.count).toBe(0);
  });
});

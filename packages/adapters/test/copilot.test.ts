import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopilotTracker, copilotLaunch, copilotPlugin, readCopilotScreen } from '../src/index.ts';

// Copied from the real program, version 1.0.129.
const RULE = '─'.repeat(50);
const WORKING = `At dawn the river lifts a veil of light,\n\n ~\\proj   Session: 0 AIC used\n${RULE}\n❯ \n${RULE}\n ◎ Working · 1.1 KiB ctrl+c interrupt\n`;
const READY = `● Operation cancelled by user\n\n ~\\proj   Session: 0 AIC used\n${RULE}\n❯ \n${RULE}\n Interactive              Copilot Fusion → mai-c…\n`;
const TYPED = `OK\n${RULE}\n❯ first line\n  Working on it\n${RULE}\n ← open sidebar · Interactive · Manual Approval · / commands\n`;
const COMMAND = `╭────────────╮\n│ Do you want to run this command?  │\n│ ❯ 1. Yes │\n│   3. No, and tell Copilot what to do differently (Esc to stop) │\n│ ↑/↓ to navigate · enter to select · esc to cancel │\n╰────────────╯\n`;
const CHOICE = `${RULE}\n Copilot needs information.\n Color:\n ❯ Red\n   Blue\n ↑/↓ select · enter accept · ctrl+d decline · esc cancel\n${RULE}\n`;

function setup() {
  const seen: string[] = [];
  const t = new CopilotTracker((x) => seen.push(x.question ? `${x.status}(${x.question.title})` : x.status));
  const hook = (hook_event_name: string, extra = {}) => {
    const reply = vi.fn();
    t.onHook({ hook_event_name, ...extra }, reply);
    expect(reply).toHaveBeenCalledWith({});
  };
  const look = (screen: string, times = 2) => {
    for (let i = 0; i < times; i++) {
      vi.advanceTimersByTime(1600);
      t.onScreen(screen);
    }
  };
  return { seen, hook, look };
}
const ASK = { notification_type: 'permission_prompt', message: 'Run command: pnpm add ws' };

describe('Copilot state', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reads the bottom of the screen', () => {
    const all = [WORKING, READY, TYPED, COMMAND, CHOICE, 'Loading', ''].map(readCopilotScreen);
    expect(all).toEqual(['working', 'ready', 'ready', 'asks', 'asks', null, null]);
  });

  it('follows a task with a question that is answered in the terminal', () => {
    const { seen, hook, look } = setup();
    look(READY);
    hook('UserPromptSubmit');
    hook('Notification', ASK);
    look(COMMAND);
    look(WORKING);
    hook('PostToolUse');
    hook('Stop');
    look(READY);
    expect(seen).toEqual(['idle', 'working', 'needs(Run this command?)', 'working', 'done']);
  });

  it('is ready again after Escape on a question, and after Ctrl+C', () => {
    const { seen, hook, look } = setup();
    hook('UserPromptSubmit');
    hook('Notification', ASK);
    look(READY);
    hook('UserPromptSubmit');
    look(READY);
    expect(seen).toEqual(['working', 'needs(Run this command?)', 'idle', 'working', 'idle']);
  });

  it('keeps the question when another tool ends, or when one look is wrong', () => {
    const { seen, hook, look } = setup();
    hook('UserPromptSubmit');
    hook('Notification', ASK);
    hook('PostToolUse');
    look(WORKING, 1);
    look(COMMAND);
    expect(seen.at(-1)).toBe('needs(Run this command?)');
  });

  it('does not believe an old screen right after a hook', () => {
    const { seen, hook } = setup();
    hook('UserPromptSubmit');
    hook('Stop');
    expect(seen).toEqual(['working', 'done']);
    const { seen: other, hook: tell, look } = setup();
    tell('UserPromptSubmit');
    tell('Stop');
    vi.advanceTimersByTime(100);
    look(READY);
    expect(other.at(-1)).toBe('done');
  });

  it('does not call a list that the user opened a question', () => {
    const { seen, hook, look } = setup();
    hook('UserPromptSubmit');
    look(CHOICE);
    expect(seen).toEqual(['working']);
  });

  it('starts it with our plugin, and a task that begins with a dash', () => {
    expect(copilotLaunch({ sessionId: 's', pluginDir: 'd', task: '-v' }).at(-1)).toBe('--interactive=-v');
    const { hooks } = copilotPlugin('http://127.0.0.1:1/hook/a', 'key')['hooks.json'];
    expect(hooks.Stop![0]!.headers.Authorization).toBe('Bearer key');
    // These two could let a tool run. We never touch them.
    expect(Object.keys(hooks)).not.toContain('PreToolUse');
    expect(Object.keys(hooks)).not.toContain('PermissionRequest');
  });
});

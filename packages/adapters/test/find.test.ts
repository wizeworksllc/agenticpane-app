import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexQuestion, codexStep, plainCommand } from '../src/codex.ts';
import { findProgram, readShim } from '../src/find.ts';

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-find-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (name: string, text = '') => {
  const f = path.join(dir, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text, { mode: 0o755 });
  return f;
};

describe('npm start files on Windows', () => {
  it('finds a real program', () => {
    const exe = put('node_modules/x/bin/claude.exe');
    const cmd = put('claude.cmd', '@ECHO off\r\n"%dp0%\\node_modules\\x\\bin\\claude.exe"   %*\r\n');
    // The path in the file uses Windows separators.
    if (process.platform === 'win32') expect(readShim(cmd)).toEqual({ file: exe, first: [] });
  });
  it('finds a script, and the Node that runs it', () => {
    if (process.platform !== 'win32') return;
    const js = put('node_modules/y/bin/codex.js');
    const node = put('node.exe');
    const cmd = put(
      'codex.cmd',
      'IF EXIST "%dp0%\\node.exe" (\r\n SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\y\\bin\\codex.js" %*\r\n',
    );
    expect(readShim(cmd)).toEqual({ file: node, first: [js] });
  });
  it('says so when the program is not there', () => {
    expect(findProgram('no-such-program', { PATH: dir })).toBeNull();
  });
});

describe('Codex questions', () => {
  it('shows the command without the PowerShell part', () => {
    const c = '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "node -e \\"1\\""';
    expect(plainCommand(c)).toBe('node -e "1"');
    expect(plainCommand("powershell.exe -Command 'echo ''hi'''")).toBe("echo 'hi'");
    expect(plainCommand('pnpm test')).toBe('pnpm test');
  });
  it('only offers yes and no when Codex accepts them', () => {
    const q = (method: string) => codexQuestion({ id: 3, method, params: {} }).answerable;
    expect(q('item/commandExecution/requestApproval')).toBe(true);
    expect(q('item/fileChange/requestApproval')).toBe(true);
    expect(q('item/permissions/requestApproval')).toBe(false);
  });
});

describe('Codex steps', () => {
  const T = 'thread-1';
  const started = (item: Record<string, unknown>, threadId = T) =>
    codexStep({ method: 'item/started', params: { threadId, turnId: 'u', item } }, T);

  it('turns a command into the event that Claude Code would send, with only its first line', () => {
    const command = '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "pnpm test\nsecond line"';
    expect(started({ type: 'commandExecution', command, cwd: 'C:\\w', commandActions: [] })).toEqual({
      hook_event_name: 'PreToolUse',
      tool_name: 'shell',
      tool_input: { command: 'pnpm test' },
      cwd: 'C:\\w',
    });
    const read = started({
      type: 'commandExecution',
      command: 'cat a.ts',
      cwd: '/w',
      commandActions: [{ type: 'read', command: 'cat a.ts', name: 'a.ts', path: '/w/a.ts' }],
    });
    expect(read).toMatchObject({ tool_name: 'Read', tool_input: { file_path: '/w/a.ts' } });
  });

  it('knows a file change, a tool, and the start and end of a turn', () => {
    const change = (type: string) => started({ type: 'fileChange', changes: [{ path: '/w/a.ts', kind: { type } }] });
    expect(change('update')).toMatchObject({ tool_name: 'apply_patch', tool_input: { path: '/w/a.ts' } });
    expect(change('add')).toMatchObject({ tool_name: 'create' });
    expect(started({ type: 'mcpToolCall', server: 'WizeLens', tool: 'get_trace' })).toMatchObject({
      tool_name: 'mcp__WizeLens__get_trace',
    });
    const at = (method: string) => codexStep({ method, params: { threadId: T, turn: {} } }, T);
    expect(at('turn/started')).toEqual({ hook_event_name: 'UserPromptSubmit' });
    expect(at('turn/completed')).toEqual({ hook_event_name: 'Stop' });
    expect(
      codexStep({ method: 'item/completed', params: { threadId: T, item: { type: 'commandExecution' } } }, T),
    ).toEqual({ hook_event_name: 'PostToolUse' });
  });

  it('never takes chat text, nor the steps of another conversation', () => {
    expect(started({ type: 'agentMessage', text: 'secret reply' })).toBeNull();
    expect(started({ type: 'userMessage', content: [{ type: 'text', text: 'secret prompt' }] })).toBeNull();
    expect(started({ type: 'fileChange', changes: [{ path: '/w/a.ts', kind: { type: 'add' } }] }, 'title')).toBeNull();
    expect(codexStep({ method: 'item/agentMessage/delta', params: { threadId: T, delta: 'x' } }, T)).toBeNull();
    expect(codexStep({ id: 1, result: {} }, T)).toBeNull();
  });
});

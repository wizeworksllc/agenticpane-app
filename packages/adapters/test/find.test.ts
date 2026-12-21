import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexQuestion, plainCommand } from '../src/codex.ts';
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

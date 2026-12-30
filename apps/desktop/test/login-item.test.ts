import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LABEL, MacLogin, plistOf, wrongPlace } from '../src/main/login-item.ts';

describe('start at login on a Mac', () => {
  it('writes the file, follows the app to a new place, and removes the file', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-login-')), 'LaunchAgents');
    const file = path.join(dir, `${LABEL}.plist`);
    const a = new MacLogin(dir, '/Applications/A.app/Contents/MacOS/A');
    a.refresh();
    expect(a.on).toBe(false); // looking never turns it on
    a.set(true);
    expect(a.on).toBe(true);
    const b = new MacLogin(dir, '/Users/x/Apps & more/A.app/Contents/MacOS/A');
    b.refresh();
    expect(fs.readFileSync(file, 'utf8')).toContain('/Users/x/Apps &amp; more/A.app');
    b.set(false);
    b.set(false);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it.skipIf(process.platform !== 'darwin')('writes a file that macOS can read', () => {
    const r = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], {
      input: plistOf('/a & <b>/c'),
      encoding: 'utf8',
    });
    expect(JSON.parse(r.stdout)).toMatchObject({ ProgramArguments: ['/a & <b>/c', '--background'], RunAtLoad: true });
  });

  it('refuses a copy that still runs from the download', () => {
    expect(wrongPlace('/Volumes/AgenticPane/AgenticPane.app/Contents/MacOS/AgenticPane')).toMatch(/Applications/);
    expect(wrongPlace('/Applications/AgenticPane.app/Contents/MacOS/AgenticPane')).toBeNull();
  });
});

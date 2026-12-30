import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { Awake, awakeCommand } from '../src/awake.ts';

const started: ChildProcess[] = [];
const program = () => {
  const p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  started.push(p);
  return p;
};
const until = async (f: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (f()) return true;
  return false;
};
afterEach(() => {
  for (const p of started.splice(0)) p.kill('SIGKILL');
});

describe('keeping the computer awake', () => {
  it.skipIf(!awakeCommand(1))(
    'the program of this system runs as long as the daemon, and ends with it',
    async () => {
      const daemon = program();
      const [file, args] = awakeCommand(daemon.pid!)!;
      const helper = spawn(file, args, { stdio: 'ignore', windowsHide: true });
      started.push(helper);
      let ended = false;
      helper.on('exit', () => {
        ended = true;
      });
      // On Windows it first compiles a line of code. If that fails, it ends with an error.
      await until(() => ended, process.platform === 'win32' ? 8_000 : 700);
      expect(ended).toBe(false);
      if (process.platform === 'darwin') {
        const held = spawnSync('/usr/bin/pmset', ['-g', 'assertions'], { encoding: 'utf8' }).stdout;
        expect(held).toMatch(new RegExp(`pid ${helper.pid}\\(caffeinate\\).*PreventSystemSleep`));
      }
      daemon.kill('SIGKILL');
      expect(await until(() => ended, 10_000)).toBe(true);
    },
    30_000,
  );

  it('says it when the system program fails, and stops without a trace', async () => {
    let changes = 0;
    const a = new Awake(() => changes++, [process.execPath, ['-e', 'process.exit(1)']]);
    a.set(true);
    a.set(true);
    expect(await until(() => changes > 0, 10_000)).toBe(true);
    expect(a.error).toMatch(/may go to sleep/);
    a.set(false);
    expect(a.error).toBeNull();
    expect(changes).toBe(1);
  });
});

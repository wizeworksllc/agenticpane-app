import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { claudeStatusLine } from '../src/index.ts';

let root: string;
let server: http.Server;
let url: string;
const got: unknown[] = [];
beforeAll(async () => {
  // A space in the path, as in "C:\Users\First Last".
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ap status-'));
  server = http.createServer(async (q, r) => {
    let body = '';
    for await (const d of q) body += d;
    got.push({ auth: q.headers.authorization, ...JSON.parse(body) });
    r.end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/hook?id=1&x=2`;
});
afterAll(() => {
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const make = (own?: object) => {
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify(own ? { statusLine: own } : {}));
  const program = path.join(root, 'statusline.ts');
  fs.copyFileSync(path.join(import.meta.dirname, '..', 'src', 'statusline.ts'), program);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'nothing') };
  return claudeStatusLine({ node: process.execPath, program, url, cwd: root, env });
};
/** As Claude Code does it: on Windows with the Bash of Git. */
async function run(command: string, input: object) {
  const git = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
  const shell = process.platform === 'win32' ? path.resolve(git, '..', '..', '..', 'bin', 'bash.exe') : 'sh';
  const p = spawn(shell, ['-c', command], { env: { ...process.env, AGENTICPANE_HOOK_TOKEN: 'secret' } });
  p.stdin.end(JSON.stringify(input));
  let out = '';
  for await (const d of p.stdout) out += d;
  return out;
}

it('sends only the plan limits, and shows nothing', async () => {
  const rate_limits = { seven_day: { used_percentage: 48, resets_at: 1 } };
  expect(await run(make()!.command as string, { rate_limits, cwd: 'private' })).toBe('');
  expect(got.splice(0)).toEqual([{ auth: 'Bearer secret', hook_event_name: 'StatusLine', rate_limits }]);
});

it("keeps the user's own status line", async () => {
  const line = make({ type: 'command', command: `read x; echo "mine: $x"`, padding: 2 })!;
  expect(line).toMatchObject({ type: 'command', padding: 2 });
  expect((await run(line.command, { rate_limits: { a: 1 } })).trim()).toBe('mine: {"rate_limits":{"a":1}}');
  expect(got.splice(0)).toHaveLength(1);
});

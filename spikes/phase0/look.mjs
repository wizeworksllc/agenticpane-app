// Look at first screens of the real CLIs in a scratch project.
import { Client, startHost, CLAUDE, CODEX, sleep } from './client.mjs'; import fs from 'node:fs';
console.log({ CLAUDE, CODEX }); const cwd = process.argv[2]; startHost('look'); const c = await Client.open('look');
try { console.log(await c.op('create', { id: 'claude', file: CLAUDE, args: ['--model', 'haiku', '--permission-mode', 'manual'], cwd }), await c.op('create', { id: 'codex', file: CODEX, args: [], cwd }));
await sleep(9000); for (const id of ['claude', 'codex']) console.log(`--- ${id}\n` + (await c.op('screen', { id })).text); console.log(await c.op('list')); } finally { await c.op('quit').catch(() => {}); c.close(); }

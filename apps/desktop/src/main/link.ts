import { EventEmitter } from 'node:events';
import path from 'node:path';
import { startDetached } from '@agenticpane/daemon';
import type { AppState, DaemonEvent } from '@agenticpane/protocol';
import { Client, connectOrStart, type Msg, pipePath, readOrMakeSecret } from '@agenticpane/wire';
import { app } from 'electron';
import { type Installed, installRuntime, removeOldRuntimes } from './runtime.ts';
import { userEnv } from './user-env.ts';

export const dataDir = process.env.AGENTICPANE_DATA ?? path.join(app.getPath('userData'), 'data');
const runtimeSource = app.isPackaged
  ? path.join(process.resourcesPath, 'runtime')
  : path.join(app.getAppPath(), 'runtime');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Two builds of the same version number can differ, so the content counts too. */
const versionOf = (r: Installed) => `${app.getVersion()}+${r.id}`;

/** macOS itself is the parent of an app from Finder or the Dock. From a terminal, the environment is already right. */
let env: Promise<NodeJS.ProcessEnv> | null = null;
const environment = () =>
  (env ??=
    process.platform === 'darwin' && process.ppid === 1
      ? userEnv(process.env, app.getLocale())
      : Promise.resolve(process.env));

function startDaemon(r: Installed, env: NodeJS.ProcessEnv) {
  startDetached(
    r.node,
    path.join(r.dir, 'daemon.mjs'),
    [dataDir, versionOf(r)],
    env,
    // Not the project folder and not our own folder: a running program locks its folder on Windows.
    app.getPath('home'),
  );
}

let starting: Promise<unknown> | null = null;
async function reachDaemon(): Promise<Client> {
  const where = pipePath(dataDir, 'daemon');
  const secret = readOrMakeSecret(dataDir);
  // Many windows can ask at once. One start is enough.
  starting ??= Promise.all([installRuntime(runtimeSource, dataDir), environment()])
    .then(async ([r, env]) => {
      const start = () => startDaemon(r, env);
      const c = await connectOrStart(where, secret, start);
      const s = await c.call<AppState>('state');
      if (s.version !== versionOf(r)) {
        // An older daemon still runs after an update. The agents live in the terminal host, so they do not notice.
        await c.call('shutdown', {}).catch(() => {});
        await sleep(500);
        const next = await connectOrStart(where, secret, start);
        await next.call('state'); // it is ready, so it has its terminal host
        next.close();
      }
      c.close();
      void removeOldRuntimes(dataDir, r);
    })
    .finally(() => {
      starting = null;
    });
  await starting;
  return Client.connect(where, secret);
}

/** A line to the daemon that comes back by itself. Emits `event` and `up` (true or false). */
export class Link extends EventEmitter {
  private c: Client | null = null;
  private closed = false;

  constructor() {
    super();
    void this.keep();
  }

  private async keep() {
    while (!this.closed) {
      try {
        const c = await reachDaemon();
        if (this.closed) {
          c.close();
          return;
        }
        this.c = c;
        const gone = new Promise((r) => c.once('close', r));
        c.on('event', (m: DaemonEvent) => this.emit('event', m));
        this.emit('event', { ev: 'state', state: await c.call<AppState>('state') } satisfies DaemonEvent);
        this.emit('up', true);
        await gone;
        this.c = null;
        this.emit('up', false);
      } catch {
        this.c = null;
      }
      await sleep(400);
    }
  }

  get isUp() {
    return this.c !== null;
  }
  call(op: string, args: Msg): Promise<unknown> {
    return this.c
      ? this.c.call(op, args)
      : Promise.reject(new Error('AgenticPane is starting. Try again in a moment.'));
  }
  pause() {
    this.c?.sock.pause();
  }
  resume() {
    this.c?.sock.resume();
  }
  close() {
    this.closed = true;
    this.c?.close();
  }
}

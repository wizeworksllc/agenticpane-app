import { EventEmitter } from 'node:events';
import path from 'node:path';
import { startDetached } from '@agenticpane/daemon';
import type { AppState, DaemonEvent } from '@agenticpane/protocol';
import { Client, connectOrStart, type Msg, pipePath, readOrMakeSecret } from '@agenticpane/wire';
import { app } from 'electron';

export const dataDir = process.env.AGENTICPANE_DATA ?? path.join(app.getPath('userData'), 'data');
const runtimeDir = app.isPackaged
  ? path.join(process.resourcesPath, 'runtime')
  : path.join(app.getAppPath(), 'runtime');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function startDaemon() {
  startDetached(
    // Our own program is also a Node program, with this switch. So the user needs no Node.
    process.execPath,
    path.join(runtimeDir, 'daemon.mjs'),
    [dataDir, app.getVersion()],
    { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    // Not the project folder and not our own folder: a running program locks its folder on Windows.
    app.getPath('home'),
  );
}

let starting: Promise<unknown> | null = null;
async function reachDaemon(): Promise<Client> {
  const where = pipePath(dataDir, 'daemon');
  const secret = readOrMakeSecret(dataDir);
  // Many windows can ask at once. One start is enough.
  starting ??= connectOrStart(where, secret, startDaemon)
    .then(async (c) => {
      const s = await c.call<AppState>('state');
      if (s.version !== app.getVersion()) {
        // An older daemon still runs after an update. The agents live in the terminal host, so they do not notice.
        await c.call('shutdown', {}).catch(() => {});
        await sleep(500);
        (await connectOrStart(where, secret, startDaemon)).close();
      }
      c.close();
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

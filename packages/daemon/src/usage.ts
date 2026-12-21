import os from 'node:os';
import { Worker } from 'node:worker_threads';
import type { PlanLimit, UsageTool } from '@agenticpane/adapters';
import type { TokenCount, UsageReport, UsageStep } from '@agenticpane/protocol';

interface Options {
  dataDir: string;
  /** The program in usage-worker.ts. */
  program: string;
  onChange: () => void;
  log: (e: unknown) => void;
}

/** The daemon's side of the token counter. The work is in its own thread, see usage-worker.ts. */
export class Usage {
  private o: Options;
  private worker: Worker | null = null;
  private waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  private n = 0;
  private lookedAt = 0;
  private looking = false;
  private again = false;

  constructor(o: Options) {
    this.o = o;
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    // Tests use another home folder, so that they do not read the real files.
    const home = process.env.AGENTICPANE_USAGE_HOME ?? os.homedir();
    const w = new Worker(this.o.program, { workerData: { dataDir: this.o.dataDir, home } });
    this.worker = w;
    w.on('message', (m) => {
      if (m.changed) this.o.onChange();
      const call = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) call?.no(new Error(m.error));
      else call?.ok(m.value);
    });
    w.on('error', this.o.log);
    w.on('exit', () => {
      if (this.worker === w) this.worker = null;
      for (const c of this.waiting.values()) c.no(new Error('The token counter stopped.'));
      this.waiting.clear();
    });
    return w;
  }

  private ask<T>(op: string, args?: unknown): Promise<T> {
    return new Promise<T>((ok, no) => {
      const id = ++this.n;
      this.waiting.set(id, { ok: ok as (v: unknown) => void, no });
      this.start().postMessage({ id, op, args });
    });
  }

  /** Looks for new numbers, but not more often than this. */
  look(everyMs: number) {
    // A look that runs now may have started before the new numbers came. So one more look follows it.
    if (this.looking) {
      if (everyMs === 0) this.again = true;
      return;
    }
    if (Date.now() - this.lookedAt < everyMs) return;
    this.looking = true;
    this.lookedAt = Date.now();
    this.ask('look')
      .catch(this.o.log)
      .finally(() => {
        this.looking = false;
        if (this.again) {
          this.again = false;
          this.look(0);
        }
      });
  }
  read(q: { from: number | null; to: number | null; step: UsageStep }) {
    return this.ask<UsageReport>('read', q);
  }
  sessions(ids: string[]) {
    return this.ask<Record<string, TokenCount>>('sessions', ids);
  }
  async close() {
    await this.worker?.terminate();
  }
  limits(tool: UsageTool, list: PlanLimit[]) {
    if (list.length > 0) this.ask('limits', { tool, list }).catch(this.o.log);
  }
}

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HookEvent, HookReply } from '@agenticpane/adapters';
import { sameSecret } from '@agenticpane/wire';

export interface HookTarget {
  token: string;
  onHook(e: HookEvent, reply: (r: HookReply) => void): void;
  onHookClosed(reply: (r: HookReply) => void): void;
}
const MAX_BODY = 20 * 1024 * 1024;

/** Claude Code and Copilot call this when something happens. Only this computer can reach it, and each agent has its own token. */
export async function startHookServer(wantedPort: number | null, find: (agentId: string) => HookTarget | null) {
  const server = http.createServer((q, r) => {
    const target = find(/^\/hook\/([\w-]+)$/.exec(q.url ?? '')?.[1] ?? '');
    if (q.method !== 'POST' || !target || !sameSecret(q.headers.authorization ?? '', `Bearer ${target.token}`)) {
      r.writeHead(403).end();
      return;
    }
    const parts: Buffer[] = [];
    let size = 0;
    q.on('data', (d: Buffer) => {
      size += d.length;
      if (size > MAX_BODY) q.destroy();
      else parts.push(d);
    });
    q.on('end', () => {
      let sent = false;
      const reply = (body: HookReply) => {
        if (sent) return;
        sent = true;
        r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      };
      r.on('close', () => {
        if (!sent) target.onHookClosed(reply);
        sent = true;
      });
      try {
        const e = JSON.parse(Buffer.concat(parts).toString());
        // Copilot writes this name in two ways.
        target.onHook({ ...e, session_id: e.session_id ?? e.sessionId }, reply);
      } catch {
        reply({});
      }
    });
  });
  server.requestTimeout = 0;

  const listen = (port: number) =>
    new Promise<number>((ok, no) => {
      server.once('error', no);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', no);
        ok((server.address() as AddressInfo).port);
      });
    });
  // Agents that already run know the old port, so we want the same one after a restart.
  const port = await (wantedPort ? listen(wantedPort).catch(() => listen(0)) : listen(0));
  return {
    port,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

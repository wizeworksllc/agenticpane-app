/**
 * Sits between the Codex screen and its server. One bridge for each Codex agent.
 *
 *   Codex screen (in the terminal)  <->  this bridge  <->  codex app-server
 *                                            |
 *                                         daemon
 *
 * It does three jobs: it tells the daemon the state, it lets the daemon answer a question,
 * and it cuts replies that are so big that the screen would hang up.
 * It lives as long as the terminal, so a restart of the daemon does not break the agent.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import { type Peer, sameSecret, serve } from '@agenticpane/wire';
import WebSocket, { type RawData, WebSocketServer } from 'ws';
import type { HookEvent } from './claude.ts';
import {
  BRIDGE_ENV,
  type BridgeConfig,
  type BridgeEvent,
  type BridgeSaid,
  CodexHelpers,
  codexQuestion,
  codexStep,
  codexWords,
} from './codex.ts';

const TOO_BIG = 8 * 1024 * 1024;
const cfg = JSON.parse(process.env[BRIDGE_ENV] ?? '') as BridgeConfig;
delete process.env[BRIDGE_ENV];
delete process.env.ELECTRON_RUN_AS_NODE;

// biome-ignore lint/suspicious/noExplicitAny: messages from Codex, read with care
type Rpc = any;

const freePort = () =>
  new Promise<number>((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => r(port));
    });
  });

// ---------- state
const daemons = new Set<Peer>();
let threadId: string | null = null;
let active = false;
let started = false;
let everWorked = false;
let step: HookEvent | null = null;
const asks = new Map<string, { m: Rpc; server: WebSocket }>();

function state(): BridgeEvent {
  const first = asks.values().next().value;
  const status = first ? 'needs' : active ? 'working' : !started ? 'starting' : everWorked ? 'done' : 'idle';
  return {
    ev: 'codex',
    threadId,
    status,
    question: first ? codexQuestion(first.m) : null,
    step,
    helpers: helpers.count,
  };
}
const helpers = new CodexHelpers();
let last = '';
function tell() {
  const s = state();
  const text = JSON.stringify(s);
  if (text === last) return;
  last = text;
  for (const d of daemons) d.send(s);
}

/** Codex says many things in one turn. The last one is its answer. */
let answer = '';
const say = (kind: BridgeSaid['kind'], text: string) => {
  for (const d of daemons) d.send({ ev: 'said', kind, text } satisfies BridgeSaid);
};

/** Each id that the screen used, and what it asked for. This is how we know what a reply belongs to. */
const asked = new Map<string | number, string>();

function fromServer(m: Rpc, server: WebSocket) {
  step = codexStep(m, threadId) ?? step;
  helpers.see(m);
  const words = codexWords(m, threadId);
  if (words?.kind === 'you') say('you', words.text);
  if (words?.kind === 'agent') answer = words.text;
  if (m.method === 'turn/completed' && m.params?.threadId === threadId) {
    if (answer) say('agent', answer);
    answer = '';
  }
  if (m.id !== undefined && !m.method) {
    const method = asked.get(m.id);
    asked.delete(m.id);
    // Codex also opens a short hidden conversation, to think of a title. That one is not the user's.
    const thread = m.result?.thread;
    if (/^thread\/(start|resume|fork)$/.test(method ?? '') && thread?.id && !thread.ephemeral) {
      if (threadId !== thread.id) helpers.clear();
      threadId = thread.id;
      started = true;
      active = thread.status?.type === 'active';
      asks.clear();
    }
  } else if (m.id !== undefined && /requestApproval$|requestUserInput$|elicitation\/request$/.test(m.method)) {
    asks.set(String(m.id), { m, server });
  } else if (m.method === 'serverRequest/resolved') {
    asks.delete(String(m.params.requestId));
  } else if (m.method === 'thread/status/changed' && m.params.threadId === threadId) {
    active = m.params.status.type === 'active';
    if (active) everWorked = true;
    else for (const [id, a] of asks) if (a.m.params?.threadId === threadId) asks.delete(id);
  }
}

// ---------- the Codex server
const serverPort = await freePort();
const child = spawn(
  cfg.program.file,
  [
    ...cfg.program.first,
    'app-server',
    '--listen',
    `ws://127.0.0.1:${serverPort}`,
    '--ws-auth',
    'capability-token',
    '--ws-token-sha256',
    crypto.createHash('sha256').update(cfg.token).digest('hex'),
  ],
  { cwd: cfg.cwd, windowsHide: true, stdio: 'ignore' },
);
child.on('error', () => process.exit(1));
child.on('exit', () => process.exit(1));

const connectServer = () =>
  new Promise<WebSocket>((ok, no) => {
    const ws = new WebSocket(`ws://127.0.0.1:${serverPort}`, {
      headers: { authorization: `Bearer ${cfg.token}` },
      perMessageDeflate: false,
      maxPayload: 0,
    });
    ws.once('open', () => ok(ws));
    ws.once('error', no);
  });
async function waitForServer() {
  for (let i = 0; ; i++) {
    try {
      return await connectServer();
    } catch (e) {
      if (i > 100) throw e;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}
(await waitForServer()).close();

// ---------- the Codex screen
const front = new WebSocketServer({
  port: 0,
  host: '127.0.0.1',
  perMessageDeflate: false,
  verifyClient: ({ req }: { req: { headers: { authorization?: string } } }) =>
    sameSecret(req.headers.authorization ?? '', `Bearer ${cfg.token}`),
});
await new Promise((r) => front.once('listening', r));

/** The id is near one of the two ends, so we do not read the 100 MB between them. */
function idOfBigReply(d: Buffer): string | null {
  const ends = `${d.subarray(0, 400)} ${d.subarray(-400)}`;
  return /"id"\s*:\s*("[^"]{1,200}"|\d+)/.exec(ends)?.[1] ?? null;
}

front.on('connection', async (screen) => {
  const early: string[] = [];
  let server: WebSocket | null = null;
  screen.on('message', (d: RawData) => {
    const text = d.toString();
    try {
      const m = JSON.parse(text) as Rpc;
      if (m.id !== undefined && m.method) asked.set(m.id, m.method);
    } catch {}
    if (server) server.send(text);
    else early.push(text);
  });
  screen.on('error', () => screen.terminate());
  screen.on('close', () => server?.close());
  try {
    server = await connectServer();
  } catch {
    screen.close();
    return;
  }
  const s = server;
  s.on('message', (d: RawData) => {
    const buf = d as Buffer;
    if (buf.length > TOO_BIG) {
      const id = idOfBigReply(buf);
      if (id) {
        asked.delete(JSON.parse(id));
        screen.send(`{"id":${id},"error":{"code":-32000,"message":"This reply is too big."}}`);
      }
      return;
    }
    const text = buf.toString();
    screen.send(text);
    try {
      fromServer(JSON.parse(text), s);
      tell();
    } catch {}
  });
  s.on('error', () => s.terminate());
  s.on('close', () => screen.close());
  for (const m of early) s.send(m);
});

// ---------- the daemon
await serve(cfg.pipe, cfg.secret, (op, a, peer) => {
  if (op === 'hello') {
    daemons.add(peer);
    peer.once('close', () => daemons.delete(peer));
    return { port: (front.address() as net.AddressInfo).port, state: state() };
  }
  if (op === 'answer') {
    const q = asks.get(a.questionId);
    if (!q || !codexQuestion(q.m).answerable) return false;
    // The server then tells the screen that the question is closed.
    q.server.send(JSON.stringify({ id: q.m.id, result: { decision: a.yes ? 'accept' : 'decline' } }));
    asks.delete(a.questionId);
    tell();
    return true;
  }
  throw new Error(`The bridge does not know "${op}".`);
});

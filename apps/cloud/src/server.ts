import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { getMigrations } from 'better-auth/db/migration';
import { toNodeHandler } from 'better-auth/node';
import { AUTH_BASE, type Auth, authOptions, bearerOf, browserSession, computerSession, makeAuth } from './auth.ts';
import {
  BadRequest,
  checkKey,
  cleanName,
  computerOfSession,
  computerOfUser,
  computersOf,
  registerComputer,
  removeComputer,
  viewOf,
} from './computers.ts';
import { type Db, openDb, SCHEMA } from './db.ts';
import { type DownloadsOptions, downloads, isBuild } from './downloads.ts';
import { logMailer, type Mailer } from './mail.ts';
import { Push, type PushOptions } from './push.ts';
import { Relay } from './relay.ts';

export interface CloudOptions {
  /** `memory`, `pglite:<folder>` or `postgres://...`. */
  database: string;
  /** Where people open the app, as `https://app.agenticpane.com`. */
  publicUrl: string;
  secret: string;
  port: number;
  host?: string;
  /** The built web app. Without it, only the API runs. */
  webDir?: string | null;
  mailer?: Mailer;
  rateLimit?: boolean;
  /** The header with the visitor's address, when a proxy we run sets it. */
  ipHeader?: string;
  /** The installers. Without it, the download button says the download is not ready. */
  downloads?: DownloadsOptions | null;
  /** Alerts for the iPhone and iPad app. Without it, the app says that they are not ready. */
  push?: PushOptions | null;
  log?: (line: string) => void;
}

export interface Cloud {
  url: string;
  port: number;
  db: Db;
  auth: Auth;
  relay: Relay;
  push: Push;
  mailer: Mailer;
  close(): Promise<void>;
}

const MAX_BODY = 16 * 1024;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function headersOf(req: IncomingMessage): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') h.set(k, v);
    else if (Array.isArray(v)) for (const x of v) h.append(k, x);
  }
  return h;
}

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'This request is too big.');
    parts.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch {}
  throw new HttpError(400, 'This request is not JSON.');
}

function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

export async function startCloud(o: CloudOptions): Promise<Cloud> {
  const log = o.log ?? ((l: string) => console.log(l));
  const publicUrl = o.publicUrl.replace(/\/+$/, '');
  const origin = new URL(publicUrl).origin;
  const db = await openDb(o.database);
  const mailer = o.mailer ?? logMailer(log);
  const ao = { db, publicUrl, secret: o.secret, mailer, rateLimit: o.rateLimit, ipHeader: o.ipHeader };
  // The tables first: Better Auth checks them when it starts.
  await (await getMigrations(authOptions(ao))).runMigrations();
  const auth = makeAuth({ ...ao, onDeleted: (id) => relay.dropUser(id) });
  await db.exec(SCHEMA);
  const push = new Push(o.push?.key && o.push.keyId && o.push.teamId ? o.push : null, db, log);
  const relay = new Relay({ db, auth, publicUrl, push, log });
  const authHandler = toNodeHandler(auth);
  const dl = o.downloads?.account && o.downloads.key ? downloads(o.downloads) : null;
  const webDir = o.webDir && fs.existsSync(path.join(o.webDir, 'index.html')) ? path.resolve(o.webDir) : null;

  const securityHeaders = (res: ServerResponse) => {
    const ws = origin.replace(/^http/, 'ws');
    res.setHeader(
      'content-security-policy',
      `default-src 'self'; connect-src 'self' ${ws}${dl ? ` ${dl.origin}` : ''}; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    );
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    if (publicUrl.startsWith('https:')) res.setHeader('strict-transport-security', 'max-age=31536000');
  };

  /** A browser call that changes something must come from our own page. */
  const sameOrigin = (h: Headers) => {
    if (h.get('origin') !== origin) throw new HttpError(403, 'This request did not come from the AgenticPane app.');
  };

  async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
    const h = headersOf(req);
    const route = `${req.method} ${url.pathname}`;
    // ---- the desktop app, with its token
    if (url.pathname === '/api/computer') {
      const s = await computerSession(auth, bearerOf(h));
      if (!s) throw new HttpError(401, 'Sign in again.');
      if (req.method === 'POST') {
        const b = await bodyOf(req);
        const row = await registerComputer(db, s.userId, s.sessionId, cleanName(b.name), checkKey(b.publicKey));
        return send(res, 200, { ...viewOf(row, relay.isOnline(row.id)), email: s.email });
      }
      const row = await computerOfSession(db, s.sessionId);
      if (req.method === 'GET') {
        if (!row) throw new HttpError(404, 'This computer is not set up yet.');
        return send(res, 200, { ...viewOf(row, relay.isOnline(row.id)), email: s.email });
      }
      if (req.method === 'DELETE') {
        if (row) {
          await removeComputer(db, row);
          relay.drop(row.id);
        } else await db.query('DELETE FROM session WHERE id = $1', [s.sessionId]);
        return send(res, 200, { ok: true });
      }
    }
    // ---- the web app, with its cookie
    if (route === 'GET /api/computers') {
      const s = await browserSession(auth, h);
      if (!s) throw new HttpError(401, 'Sign in first.');
      const rows = await computersOf(db, s.userId);
      return send(
        res,
        200,
        rows.map((r) => viewOf(r, relay.isOnline(r.id))),
      );
    }
    const one = /^\/api\/computers\/([^/]+)$/.exec(url.pathname);
    if (one && req.method === 'DELETE') {
      sameOrigin(h);
      const s = await browserSession(auth, h);
      if (!s) throw new HttpError(401, 'Sign in first.');
      const row = await computerOfUser(db, s.userId, decodeURIComponent(one[1]!));
      if (!row) throw new HttpError(404, 'This computer is gone.');
      await removeComputer(db, row);
      relay.drop(row.id);
      return send(res, 200, { ok: true });
    }
    // ---- the iPhone and iPad app: where to alert this device
    if (url.pathname === '/api/push' && (req.method === 'POST' || req.method === 'DELETE')) {
      sameOrigin(h);
      const s = await browserSession(auth, h);
      if (!s) throw new HttpError(401, 'Sign in first.');
      if (req.method === 'DELETE') {
        await push.leave(s.sessionId);
        return send(res, 200, { ok: true });
      }
      if (!push.ready) throw new HttpError(503, 'Notifications are not ready on the server yet.');
      const b = await bodyOf(req);
      return send(res, 200, { address: await push.join(s.userId, s.sessionId, b.token, b.sandbox) });
    }
    // ---- the installers: a short signed link, never the file itself
    // Without a name it is Windows: the apps that are out there ask that way.
    const buildOf = (name: string | null) => {
      if (name === null) return 'windows';
      if (!isBuild(name)) throw new HttpError(404, 'Not found.');
      return name;
    };
    if (route === 'GET /api/download') {
      const s = await browserSession(auth, h);
      if (!s) throw new HttpError(401, 'Sign in first.');
      if (!dl) return send(res, 200, { ready: false });
      return send(res, 200, { ready: true, latest: dl.latestLink(buildOf(url.searchParams.get('for'))) });
    }
    if (route.startsWith('GET /api/download/')) {
      const build = buildOf(route.slice('GET /api/download/'.length));
      const s = await browserSession(auth, h);
      // A click on a link: send a person who is not signed in to the sign-in page, not to a JSON error.
      if (!s) {
        res.writeHead(303, { location: '/', 'cache-control': 'no-store' });
        return res.end();
      }
      if (!dl) throw new HttpError(503, 'The download is not ready yet.');
      const to = dl.installerLink(url.searchParams.get('file') ?? '', build);
      if (!to) throw new HttpError(400, 'This is not an AgenticPane installer.');
      log(`download: ${s.userId} ${url.searchParams.get('file')}`);
      res.writeHead(302, { location: to, 'cache-control': 'no-store' });
      return res.end();
    }
    // ---- updates for the installed desktop app: no account needed, the app is already on the computer
    if (route === 'GET /api/update') {
      if (!dl) return send(res, 200, { ready: false });
      return send(res, 200, { ready: true, latest: dl.latestLink(buildOf(url.searchParams.get('for'))) });
    }
    if (route.startsWith('GET /api/update/')) {
      const build = buildOf(route.slice('GET /api/update/'.length));
      if (!dl) throw new HttpError(503, 'The download is not ready yet.');
      const to = dl.installerLink(url.searchParams.get('file') ?? '', build);
      if (!to) throw new HttpError(400, 'This is not an AgenticPane installer.');
      res.writeHead(302, { location: to, 'cache-control': 'no-store' });
      return res.end();
    }
    if (route === 'GET /api/health') return send(res, 200, { ok: true });
    throw new HttpError(404, 'Not found.');
  }

  function file(req: IncomingMessage, res: ServerResponse, url: URL) {
    if (!webDir) return send(res, 404, { error: 'The web app is not built.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' });
    let rel: string;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      return send(res, 400, { error: 'Bad path.' });
    }
    let full = path.join(webDir, path.normalize(rel));
    if (!full.startsWith(webDir + path.sep) && full !== webDir) return send(res, 404, { error: 'Not found.' });
    const stat = fs.statSync(full, { throwIfNoEntry: false });
    // Every page of the app is index.html. The app picks the screen from the address.
    if (!stat?.isFile()) {
      if (path.extname(rel)) return send(res, 404, { error: 'Not found.' });
      full = path.join(webDir, 'index.html');
    }
    const hashed = /[.-][A-Za-z0-9_-]{8,}\.(js|css|woff2)$/.test(full);
    res.writeHead(200, {
      'content-type': TYPES[path.extname(full)] ?? 'application/octet-stream',
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).pipe(res);
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    securityHeaders(res);
    if (url.pathname.startsWith(`${AUTH_BASE}/`)) {
      void authHandler(req, res);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      api(req, res, url).catch((e) => {
        const status = e instanceof HttpError ? e.status : e instanceof BadRequest ? 400 : 500;
        if (status === 500) log(`api: ${(e as Error).stack ?? e}`);
        if (!res.headersSent) send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
      });
      return;
    }
    file(req, res, url);
  });
  server.on('upgrade', (req, socket, head) => {
    if (!relay.upgrade(req, socket, head)) socket.destroy();
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(o.port, o.host ?? '127.0.0.1', () => ok());
  });
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://${o.host ?? '127.0.0.1'}:${port}`,
    port,
    db,
    auth,
    relay,
    push,
    mailer,
    async close() {
      relay.close();
      push.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await db.close();
    },
  };
}

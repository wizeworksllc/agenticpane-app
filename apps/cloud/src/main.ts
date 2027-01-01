/**
 * Starts the cloud: accounts, the relay, and the web app.
 *
 *   DATABASE_URL   postgres://... , pglite:<folder> or memory (default: pglite:./.data)
 *   PUBLIC_URL     where people open the app (default: http://localhost:8787)
 *   AUTH_SECRET    at least 32 characters. Required when PUBLIC_URL is not on this computer.
 *   PORT, HOST     where it listens (default: 8787 on 127.0.0.1)
 *   WEB_DIR        the built web app (default: ../web/dist)
 *   RESEND_API_KEY and MAIL_FROM   send mail through Resend. Required when PUBLIC_URL is not on this computer.
 *   IP_HEADER      the header in which our own proxy puts the visitor's address (x-client-ip behind Caddy)
 *   DOWNLOADS_ACCOUNT and DOWNLOADS_KEY   the storage account of the installers, and its key.
 *                  Without them the download button says "not ready".
 *   APNS_KEY, APNS_KEY_ID and APNS_TEAM_ID   Apple's push key (the .p8 file, in base64), for alerts on iPhone and iPad.
 *                  Without them the app says that notifications are not ready.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resendMailer } from './mail.ts';
import { startCloud } from './server.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8787);
const publicUrl = process.env.PUBLIC_URL ?? `http://localhost:${port}`;
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(publicUrl);
let secret = process.env.AUTH_SECRET ?? '';
if (secret.length < 32) {
  if (!local) throw new Error('Set AUTH_SECRET to a random value of at least 32 characters.');
  // On this computer only. Sessions end when the cloud restarts, which is fine for a test.
  secret = crypto.randomBytes(32).toString('hex');
}
const apiKey = process.env.RESEND_API_KEY ?? '';
const from = process.env.MAIL_FROM ?? '';
// Without mail, nobody could confirm an email or reset a password. On this computer the links go to the log.
if (!local && !(apiKey && from)) throw new Error('Set RESEND_API_KEY and MAIL_FROM: the cloud must send mail.');

const cloud = await startCloud({
  database: process.env.DATABASE_URL ?? `pglite:${path.join(here, '..', '.data')}`,
  publicUrl,
  secret,
  port,
  host: process.env.HOST ?? '127.0.0.1',
  webDir: process.env.WEB_DIR ?? path.join(here, '..', '..', 'web', 'dist'),
  mailer: apiKey && from ? resendMailer({ apiKey, from }) : undefined,
  ipHeader: process.env.IP_HEADER || undefined,
  downloads: {
    account: process.env.DOWNLOADS_ACCOUNT ?? '',
    key: process.env.DOWNLOADS_KEY ?? '',
  },
  push: {
    key: process.env.APNS_KEY ?? '',
    keyId: process.env.APNS_KEY_ID ?? '',
    teamId: process.env.APNS_TEAM_ID ?? '',
  },
});
console.log(`AgenticPane cloud on ${cloud.url} (open ${publicUrl})`);
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.once(sig, () => {
    void cloud.close().then(() => process.exit(0));
  });

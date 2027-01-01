/** Apple's push service, for tests: HTTP/2 on this computer, and it checks what the real one checks. */
import crypto from 'node:crypto';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';

export interface Pushed {
  token: string;
  topic: string;
  collapse: string;
  // biome-ignore lint/suspicious/noExplicitAny: a test reads what it needs
  payload: any;
}

export async function fakeApple() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const got: Pushed[] = [];
  /** Devices that deleted the app. */
  const gone = new Set<string>();
  const server = http2.createServer();
  server.on('stream', (s, h) => {
    let body = '';
    s.setEncoding('utf8');
    s.on('data', (d) => {
      body += d;
    });
    s.on('end', () => {
      const say = (status: number, reason?: string) => {
        s.respond({ ':status': status });
        s.end(reason ? JSON.stringify({ reason }) : '');
      };
      const [head, claims, sig] = String(h.authorization).replace('bearer ', '').split('.');
      const right = crypto.verify(
        'sha256',
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(sig ?? '', 'base64url'),
      );
      const who = { ...JSON.parse(atob(head!)), ...JSON.parse(atob(claims!)) };
      if (!right || who.alg !== 'ES256' || who.kid !== 'KEY1' || who.iss !== 'TEAM1')
        return say(403, 'InvalidProviderToken');
      const token = String(h[':path']).replace('/3/device/', '');
      if (gone.has(token)) return say(410, 'Unregistered');
      got.push({
        token,
        topic: String(h['apns-topic']),
        collapse: String(h['apns-collapse-id']),
        payload: JSON.parse(body),
      });
      say(200);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    got,
    gone,
    push: {
      key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      keyId: 'KEY1',
      teamId: 'TEAM1',
      hosts: { live: url, sandbox: url },
    },
    close: () => server.close(),
  };
}

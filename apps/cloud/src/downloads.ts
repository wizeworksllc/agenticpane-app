/**
 * The desktop installers, for every signed-in person. At their own risk while the builds are early.
 *
 * The files live in a PRIVATE Azure storage container (wize-infrastructure,
 * terraform/envs/azure/agenticpane.tf, "Downloads"). The release workflow puts
 * them there. The cloud never reads them: it signs a link of a few minutes, and
 * the browser fetches the file from storage. Signing is arithmetic with the
 * account key, so the cloud pod needs no way out to storage.
 *
 *   windows/latest.json                          what the newest build is
 *   windows/<version>-<run>/AgenticPane-Setup-<version>.exe
 *   mac-arm64/latest.json                        the same for Macs with an Apple chip
 *   mac-arm64/<version>-<run>/AgenticPane-<version>-arm64.dmg      for a person
 *   mac-arm64/<version>-<run>/AgenticPane-<version>-arm64-mac.zip  for the app that updates itself
 */
import crypto from 'node:crypto';

export interface DownloadsOptions {
  /** The storage account, as `stagenticpaneprodcus`. */
  account: string;
  /** Base64, as Azure gives it. */
  key: string;
  container?: string;
  /** Only for tests. Default `https://<account>.blob.core.windows.net`. */
  endpoint?: string;
  now?: () => number;
}

/** The newest build, as the release workflow writes it to latest.json. */
export interface Latest {
  version: string;
  file: string;
  name: string;
  size: number;
  sha256: string;
  signed: boolean;
  builtAt: string;
}

const VERSION = '2022-11-02';
/** Only an installer of ours. It also keeps a path trick out of the signed name. */
const INSTALLERS = {
  windows: /^windows\/[0-9A-Za-z.+-]{1,64}\/(AgenticPane-Setup-[0-9A-Za-z.+-]{1,40}\.exe)$/,
  'mac-arm64': /^mac-arm64\/[0-9A-Za-z.+-]{1,64}\/(AgenticPane-[0-9A-Za-z.+-]{1,40}-arm64(?:\.dmg|-mac\.zip))$/,
};
export type Build = keyof typeof INSTALLERS;
export const isBuild = (v: string): v is Build => Object.hasOwn(INSTALLERS, v);

const stamp = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');

export function downloads(o: DownloadsOptions) {
  const container = o.container ?? 'downloads';
  const endpoint = (o.endpoint ?? `https://${o.account}.blob.core.windows.net`).replace(/\/+$/, '');
  const now = o.now ?? Date.now;
  const key = Buffer.from(o.key, 'base64');

  /** A read-only link to one file, signed with the account key (a "service SAS"). */
  function link(blob: string, minutes: number, attachment?: string): string {
    const t = now();
    // A few minutes back, for a clock on Azure's side that runs a little ahead.
    const st = stamp(t - 5 * 60_000);
    const se = stamp(t + minutes * 60_000);
    const rscd = attachment ? `attachment; filename="${attachment}"` : '';
    const resource = `/blob/${o.account}/${container}/${blob}`;
    // The order is fixed by Azure. Empty lines are the parts that we do not use.
    const toSign = ['r', st, se, resource, '', '', 'https', VERSION, 'b', '', '', '', rscd, '', '', ''].join('\n');
    const sig = crypto.createHmac('sha256', key).update(toSign, 'utf8').digest('base64');
    const q = new URLSearchParams({ sv: VERSION, st, se, sr: 'b', sp: 'r', spr: 'https' });
    if (rscd) q.set('rscd', rscd);
    q.set('sig', sig);
    const path = blob.split('/').map(encodeURIComponent).join('/');
    return `${endpoint}/${container}/${path}?${q.toString()}`;
  }

  return {
    /** For the page's content security policy: the page reads latest.json from here. */
    origin: new URL(endpoint).origin,
    latestLink: (build: Build = 'windows') => link(`${build}/latest.json`, 5),
    /** `null` when the name is not one of our installers. */
    installerLink(file: string, build: Build = 'windows'): string | null {
      const m = INSTALLERS[build].exec(file);
      return m ? link(file, 15, m[1]) : null;
    },
    link,
  };
}

export type Downloads = ReturnType<typeof downloads>;

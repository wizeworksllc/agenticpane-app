/** Control from the web: the "Remote access" page of the settings, and the question when a browser asks for access. */
import type { PairRequest, RemoteBrowser, RemoteRights, RemoteStatus } from '@agenticpane/protocol';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Badge,
  Button,
  Input,
  Switch,
} from '@wizeworks/silicaui-react';
import { Globe, LogOut, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { StartupStatus } from '../../shared/bridge.ts';
import { NEW_RIGHTS, RightSwitches, useQuestion } from './Rights.tsx';
import { ap, ask, cell, isMac } from './store.ts';

export const remote = cell<RemoteStatus | null>(null);
ap.on('daemon', (m) => {
  if (m.ev === 'remote') remote.set(m.status);
});
export const loadRemote = () => ap.call('remote.status', {}).then(remote.set, () => {});
void loadRemote();

const ago = (t: number | null) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : new Date(t).toLocaleDateString();
};

const LINK_WORDS: Record<RemoteStatus['link'], [string, 'success' | 'warning' | 'neutral' | 'error']> = {
  online: ['Online', 'success'],
  connecting: ['Connecting…', 'warning'],
  offline: ['Offline', 'error'],
  off: ['Off', 'neutral'],
};

function Browser({ b }: { b: RemoteBrowser }) {
  return (
    <li className="px-4 py-3" data-browser={b.key}>
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <strong className="block truncate">{b.name}</strong>
          <span className="text-xs ink-idle">
            Key {b.fingerprint} · {b.online ? 'online now' : `last seen ${ago(b.lastSeen)}`}
          </span>
        </span>
        {b.online && (
          <Badge color="success" size="sm">
            Online
          </Badge>
        )}
        <Button
          size="sm"
          variant="ghost"
          color="error"
          aria-label={`Remove ${b.name}`}
          onClick={() => void ask('remote.forget', { key: b.key })}
        >
          <Trash2 className="size-4" aria-hidden />
          Remove
        </Button>
      </div>
      <div className="mt-3">
        <RightSwitches rights={b.rights} set={(rights) => void ask('remote.rights', { key: b.key, rights })} />
      </div>
    </li>
  );
}

function SignIn({ s }: { s: RemoteStatus }) {
  const [server, setServer] = useState(s.server);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  if (s.signIn)
    return (
      <div className="rounded-box border border-base-300 p-5 text-center" data-sign-in-code>
        <p>Sign in on the page that opened in your browser, and type this code:</p>
        <p className="my-4 font-mono text-3xl font-bold tracking-[0.3em]">{s.signIn.userCode}</p>
        <div className="flex justify-center gap-2">
          <Button size="sm" color="primary" onClick={() => ap.openLink(s.signIn!.url)}>
            Open the sign-in page again
          </Button>
          <Button size="sm" variant="ghost" color="neutral" onClick={() => void ask('remote.cancelSignIn', {})}>
            Cancel
          </Button>
        </div>
        <p className="mt-3 text-xs ink-idle">The code works for 10 minutes.</p>
      </div>
    );
  const go = async () => {
    setBusy(true);
    const r = await ask('remote.signIn', { server: server.trim() });
    setBusy(false);
    if (r) remote.set(r);
    if (r?.signIn) ap.openLink(r.signIn.url);
  };
  return (
    <>
      <ul className="space-y-2 text-sm">
        <li className="flex gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 ink-brand" aria-hidden />
          The server only passes encrypted messages. It cannot read your agents or your terminals.
        </li>
        <li className="flex gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 ink-brand" aria-hidden />
          Each browser must also be allowed here, with a code that both screens show.
        </li>
        <li className="flex gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 ink-brand" aria-hidden />A new browser can only see and answer
          Yes or No. You give it more rights here.
        </li>
      </ul>
      <div className="mt-5 flex items-center gap-3">
        <Button color="primary" disabled={busy || !server.trim()} onClick={() => void go()}>
          <Globe className="size-4" aria-hidden />
          Sign in to AgenticPane
        </Button>
        <button type="button" className="text-sm ink-idle underline" onClick={() => setMore(!more)}>
          {more ? 'Hide the server' : 'Other server'}
        </button>
      </div>
      {more && (
        <label className="mt-3 block max-w-md" htmlFor="remote-server">
          <span className="mb-1 block text-sm font-semibold">Server</span>
          <Input
            id="remote-server"
            size="sm"
            className="w-full font-mono"
            value={server}
            onChange={(e) => setServer(e.target.value)}
            spellCheck={false}
          />
        </label>
      )}
    </>
  );
}

function Line(p: { name: string; help: string; error?: string | null; on: boolean; set: (on: boolean) => void }) {
  return (
    <div className="flex items-center gap-6 border-t border-base-300 py-3">
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{p.name}</div>
        <p className="mt-0.5 text-sm ink-idle">{p.help}</p>
        {p.error && <p className="mt-1 text-sm ink-error">{p.error}</p>}
      </div>
      <Switch color="primary" aria-label={p.name} checked={p.on} onCheckedChange={p.set} />
    </div>
  );
}

/** For a computer that nobody sits at: it must not sleep, and it must come back after a restart. */
function Unattended({ s }: { s: RemoteStatus }) {
  const [startup, setStartup] = useState<StartupStatus | null>(null);
  const start = (op: 'get' | 'on' | 'off') => void ap.startup?.(op).then(setStartup, () => {});
  useEffect(() => start('get'), []);
  return (
    <>
      <Line
        name="Keep this computer awake"
        help={`While control from the web is on. The screen can still turn off.${isMac ? ' On a laptop, only while it is plugged in.' : ''}`}
        error={s.awake.error}
        on={s.awake.on}
        set={(on) => void ask('remote.awake', { on })}
      />
      {startup?.can && (
        <Line
          name="Start when I log in"
          help="AgenticPane starts in the background, with no window. After a restart, somebody must still log in to this computer first."
          error={startup.error}
          on={startup.on}
          set={(on) => start(on ? 'on' : 'off')}
        />
      )}
    </>
  );
}

export function RemotePage() {
  const s = remote.use();
  if (!s) return <p>Loading…</p>;
  const [word, color] = LINK_WORDS[s.link];
  return (
    <>
      {s.error && <p className="mb-4 rounded-box bg-error/10 p-3 text-sm ink-error">{s.error}</p>}
      {!s.signedIn ? (
        <SignIn s={s} />
      ) : (
        <>
          <div className="flex items-center gap-6 pb-4">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">Control from the web</div>
              <p className="mt-0.5 text-sm ink-idle">
                Open <span className="font-mono">{new URL(s.server).host}</span> on any computer or phone. It works
                while this window is closed.
              </p>
            </div>
            <Badge color={color} size="sm" data-link={s.link}>
              {word}
            </Badge>
            <Switch
              color="primary"
              aria-label="Control from the web"
              checked={s.enabled}
              onCheckedChange={(on) => void ask('remote.enable', { on })}
            />
          </div>
          <Unattended s={s} />
          <p className="border-t border-base-300 py-3 text-sm">
            Signed in as <strong>{s.email}</strong>. This computer is <strong>{s.computerName}</strong>.
          </p>
          <h4 className="mt-3 mb-2 font-semibold">Browsers that you allowed</h4>
          {s.browsers.length ? (
            <ul className="divide-y divide-base-300 rounded-box border border-base-300">
              {s.browsers.map((b) => (
                <Browser key={b.key} b={b} />
              ))}
            </ul>
          ) : (
            <p className="rounded-box border border-base-300 p-4 text-sm ink-idle">
              None yet. Open the web app and click this computer. A question then shows here.
            </p>
          )}
          <Button
            className="mt-6"
            size="sm"
            variant="outline"
            color="neutral"
            onClick={() => void ask('remote.signOut', {})}
          >
            <LogOut className="size-4" aria-hidden />
            Sign out this computer
          </Button>
        </>
      )}
    </>
  );
}

/** True while a browser waits for an answer. */
export const useAsked = () => (remote.use()?.requests.length ?? 0) > 0;

/**
 * When a browser asks for access. Only the main window asks, so the question shows once.
 * `beside`: next to the page with all computers, because a dialog would be behind that page.
 */
export function PairQuestion({ beside }: { beside?: boolean }) {
  const q = useQuestion(remote.use()?.requests ?? []);
  // A new question starts with the default rights.
  return q.request ? <Question key={q.request.id} r={q.request} q={q} beside={beside} /> : null;
}

function Question({
  r,
  q,
  beside,
}: {
  r: PairRequest;
  q: ReturnType<typeof useQuestion<PairRequest>>;
  beside?: boolean;
}) {
  const [rights, setRights] = useState<RemoteRights>(NEW_RIGHTS);
  const [busy, setBusy] = useState(false);
  const answer = async (f: () => Promise<unknown>) => {
    setBusy(true);
    await f();
    setBusy(false);
    q.next();
  };
  const gone = q.gone && !busy;
  const title = gone ? 'This browser stopped asking' : 'A browser wants access';
  const why = gone ? (
    <>
      <strong>{r.name}</strong> left, or got its answer on another device. Another browser asks now.
    </>
  ) : (
    <>
      <strong>{r.name}</strong> wants to control the agents on this computer. Allow it only if you started this
      yourself, and only if the browser shows the same code.
    </>
  );
  const rest = (
    <>
      {!gone && (
        <>
          <p className="my-4 text-center font-mono text-4xl font-bold tracking-widest" data-code>
            {r.code}
          </p>
          <p className="mb-2 text-sm font-semibold">This browser may also:</p>
          <RightSwitches rights={rights} set={setRights} />
        </>
      )}
      <div className="mt-5 flex items-center justify-end gap-2">
        {q.others > 0 && <span className="mr-auto text-sm ink-idle">{q.others} more waiting</span>}
        {gone ? (
          <Button color="primary" onClick={q.next}>
            Next
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              color="neutral"
              disabled={busy}
              onClick={() => void answer(() => ask('remote.deny', { id: r.id }))}
            >
              Deny
            </Button>
            <Button
              color="primary"
              disabled={busy || !q.sure}
              onClick={() => void answer(() => ask('remote.allow', { id: r.id, rights }))}
            >
              Allow
            </Button>
          </>
        )}
      </div>
    </>
  );
  if (beside)
    return (
      <section role="alertdialog" aria-label={title} data-pair-question>
        <h2 className="mb-2 text-lg font-bold">{title}</h2>
        <p>{why}</p>
        {rest}
      </section>
    );
  return (
    // It stays open until the person answers: a click beside it must not answer for them.
    <AlertDialog open>
      <AlertDialogContent data-pair-question>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{why}</AlertDialogDescription>
        {rest}
      </AlertDialogContent>
    </AlertDialog>
  );
}

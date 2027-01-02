/** Your computers. Click one to see its agents. */
import { Button } from '@wizeworks/silicaui-react';
import { Monitor, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type Computer, computers, deleteAccount, go, removeComputer, user } from './api.ts';
import { DownloadCards } from './Download.tsx';
import { ago, Notice, Shell } from './ui.tsx';

export const list = { now: [] as Computer[] };
// The next person who signs in here must not see them.
user.watch(() => {
  if (!user.get()) list.now = [];
});

const LAST = 'last-computer';
/** The computer whose terminals were on the screen last. */
export const keepLast = (id: string) => localStorage.setItem(LAST, id);
/** Where the switch to the terminals goes: the last computer, or one that is online, or else the list. */
export function terminalsAt(rows: Computer[]): string {
  const last = rows.find((c) => c.id === localStorage.getItem(LAST));
  const c = last?.online ? last : (rows.find((x) => x.online) ?? last);
  return c ? `/c/${encodeURIComponent(c.id)}` : '/computers';
}

/** The account, and the way to delete it. */
function Account() {
  const u = user.use();
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setAsking(false);
    setPassword('');
    setError(null);
  };
  return (
    <section className="mt-10 border-t border-base-300 pt-5" aria-labelledby="account">
      <h2 id="account" className="font-bold">
        Your account
      </h2>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm ink-idle">{u?.email}</p>
        {!asking && (
          <Button size="sm" variant="ghost" color="error" onClick={() => setAsking(true)}>
            Delete account
          </Button>
        )}
      </div>
      {asking && (
        <form
          className="mt-3 flex flex-col gap-3 rounded-box border border-base-300 p-4"
          data-delete-account
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            deleteAccount(password).catch((err) => {
              setError((err as Error).message);
              setBusy(false);
            });
          }}
        >
          <p className="font-semibold">Delete your account for good?</p>
          <p className="text-sm">
            This removes your name, email, sign-ins and list of computers from our server. Your devices lose their
            access at once. Your projects and agents stay on your computers. You cannot undo this.
          </p>
          <label className="text-sm font-semibold" htmlFor="delete-password">
            Your password
          </label>
          <input
            id="delete-password"
            type="password"
            autoComplete="current-password"
            className="input w-full max-w-sm"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex gap-2">
            <Button type="submit" color="error" disabled={busy || !password}>
              Delete account
            </Button>
            <Button type="button" variant="ghost" color="neutral" disabled={busy} onClick={close}>
              Keep it
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

export function ComputersScreen() {
  const [rows, setRows] = useState<Computer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      computers().then(
        (r) => {
          list.now = r;
          if (live) setRows(r);
        },
        (e) => live && setError((e as Error).message),
      );
    void load();
    // Online and offline change while you look.
    const t = window.setInterval(load, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return (
    <Shell back="/">
      <h1 className="mt-4 mb-1 text-2xl font-bold">Your computers</h1>
      <p className="mb-5 text-sm ink-idle">The agents run on your computers. Here you see them and answer them.</p>
      <DownloadCards />
      {error && <Notice tone="error">{error}</Notice>}
      {rows && rows.length === 0 && (
        <div className="rounded-box border border-base-300 p-5">
          <p className="font-semibold">No computer yet.</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            <li>Install AgenticPane on your computer, and open it.</li>
            <li>Go to Settings, Remote access, and click Sign in.</li>
            <li>Type the code here, on the page that opens.</li>
          </ol>
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {rows?.map((c) => (
          <li key={c.id} className="flex items-center gap-2 rounded-box border border-base-300 bg-base-100">
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-3 p-4 text-left"
              onClick={() => go(`/c/${encodeURIComponent(c.id)}`)}
              data-computer={c.name}
            >
              <Monitor className="size-6 shrink-0 ink-brand" aria-hidden />
              <span className="min-w-0 flex-1">
                <strong className="block truncate">{c.name}</strong>
                <span className="flex items-center gap-1.5 text-sm ink-idle">
                  <span
                    className={`inline-block size-2 rounded-full ${c.online ? 'bg-success' : 'bg-base-300'}`}
                    aria-hidden
                  />
                  {c.online ? 'Online' : `Offline, last seen ${ago(c.lastSeen)}`}
                </span>
              </span>
            </button>
            <Button
              size="sm"
              variant="ghost"
              color="neutral"
              aria-label={`Details of ${c.name}`}
              onClick={() => go(`/m/${encodeURIComponent(c.id)}`)}
            >
              Details
            </Button>
            <Button
              className="mr-2"
              size="sm"
              shape="square"
              variant="ghost"
              color="neutral"
              aria-label={`Remove ${c.name}`}
              onClick={() => {
                if (!confirm(`Remove ${c.name}? It is signed out, and must sign in again to be used from here.`))
                  return;
                void removeComputer(c.id).then(() => setRows((r) => r?.filter((x) => x.id !== c.id) ?? null));
              }}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <Account />
    </Shell>
  );
}

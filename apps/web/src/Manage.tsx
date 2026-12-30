/** A browser that manages the computer: it allows other browsers, and changes what they may do. */
import type { RemoteRights } from '@agenticpane/protocol';
import type { ManageStatus } from '@agenticpane/remote';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
} from '@wizeworks/silicaui-react';
import { useState } from 'react';
import { NEW_RIGHTS, RIGHTS, RightSwitches, useQuestion } from '../../desktop/src/renderer/src/Rights.tsx';
import { type Conn, conn, type Link } from './connect.ts';
import { hasPasskey, manage, setUp } from './passkey.ts';
import { Notice } from './ui.tsx';

/** Runs one thing at a time, and keeps its error for the screen. */
export function useDo() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function SetUpButtons({ busy, error, run, links }: ReturnType<typeof useDo> & { links: Link[] }) {
  return (
    <>
      {error && hasPasskey() && (
        <Button variant="ghost" color="neutral" disabled={busy} onClick={() => void run(() => setUp(links, true))}>
          Make a new passkey
        </Button>
      )}
      <Button color="primary" disabled={busy} onClick={() => void run(() => setUp(links))}>
        Set up
      </Button>
    </>
  );
}

type Ask = ManageStatus['requests'][number];

function Question({
  link,
  name,
  r,
  q,
  hide,
}: {
  link: Link;
  name: string;
  r: Ask;
  q: ReturnType<typeof useQuestion<Ask>>;
  hide: () => void;
}) {
  const [rights, setRights] = useState<RemoteRights>(NEW_RIGHTS);
  const d = useDo();
  const gone = q.gone && !d.busy;
  const answer = (f: () => Promise<unknown>) => void d.run(f).then((ok) => ok && q.next());
  return (
    <AlertDialog open>
      <AlertDialogContent data-manage-question>
        <AlertDialogTitle>{gone ? 'This browser stopped asking' : 'A browser wants access'}</AlertDialogTitle>
        <AlertDialogDescription>
          {gone ? (
            <>
              <strong>{r.name}</strong> left, or got its answer on another device. Another browser asks now.
            </>
          ) : (
            <>
              <strong>{r.name}</strong> wants to control the agents on {name}. Allow it only if you started this
              yourself, and only if it shows the same code.
            </>
          )}
        </AlertDialogDescription>
        {!gone && (
          <>
            <p className="my-4 text-center font-mono text-4xl font-bold tracking-widest" data-code>
              {r.code}
            </p>
            <p className="mb-2 text-sm font-semibold">It may also:</p>
            <RightSwitches rights={rights} set={setRights} />
            {d.error && (
              <div className="mt-4">
                <Notice tone="error">{d.error}</Notice>
              </div>
            )}
          </>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {q.others > 0 && <span className="mr-auto text-sm ink-idle">{q.others} more waiting</span>}
          {gone ? (
            <Button color="primary" onClick={q.next}>
              Next
            </Button>
          ) : (
            <>
              <Button variant="ghost" color="neutral" disabled={d.busy} onClick={hide}>
                Not now
              </Button>
              <Button
                variant="ghost"
                color="error"
                disabled={d.busy}
                onClick={() => answer(() => link.call('manage.deny', { id: r.id }))}
              >
                Deny
              </Button>
              <Button
                color="primary"
                disabled={d.busy || !q.sure}
                onClick={() => answer(() => manage([{ link, action: { do: 'allow', id: r.id, rights } }]))}
              >
                Allow
              </Button>
            </>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const NONE: Ask[] = [];
/** Over the desk: the first set-up, and each browser that asks. */
export function ManageDialogs() {
  const c = conn.use();
  const d = useDo();
  const [later, setLater] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const m = c?.status === 'ready' && c.rights?.manage ? c.manage : null;
  const q = useQuestion((m?.requests ?? NONE).filter((r) => !hidden.includes(r.id)));
  if (!c || !m) return null;
  const name = c.line?.computerName ?? c.computer.name;
  const r = q.request;
  if (m.ready)
    return r ? (
      <Question
        key={r.id}
        link={c.link}
        name={name}
        r={r}
        q={q}
        hide={() => {
          setHidden([...hidden, r.id]);
          q.next();
        }}
      />
    ) : null;
  if (later || !m.canSetUp) return null;
  return (
    <AlertDialog open>
      <AlertDialogContent data-manage-setup>
        <AlertDialogTitle>Manage {name} from here</AlertDialogTitle>
        <AlertDialogDescription>
          {m.waiting ? 'A browser wants access. To answer it here, set this up first. ' : ''}
          This browser may allow other browsers. Before it does, it checks that it is you, with Face ID, a fingerprint
          or your passcode. Set it up within 10 minutes.
        </AlertDialogDescription>
        {d.error && (
          <div className="mt-4">
            <Notice tone="error">{d.error}</Notice>
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" color="neutral" onClick={() => setLater(true)}>
            Later
          </Button>
          <SetUpButtons {...d} links={[c!.link]} />
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Device({
  link,
  b,
}: {
  link: Link;
  b: { key: string; name: string; you: boolean; online: boolean; rights: RemoteRights };
}) {
  const [draft, setDraft] = useState<RemoteRights | null>(null);
  const [removing, setRemoving] = useState(false);
  const d = useDo();
  const may = ['See', ...RIGHTS.filter((r) => b.rights[r.id]).map((r) => r.name)].join(', ');
  return (
    <li className="px-4 py-3" data-device={b.key}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">
          <strong className="block truncate">
            {b.name}
            {b.you ? ' (this browser)' : ''}
          </strong>
          <span className="text-xs ink-idle">
            {b.online ? 'Online · ' : ''}
            {may}
          </span>
        </span>
        {!draft && !removing && (
          <>
            <Button size="sm" variant="ghost" color="neutral" onClick={() => setDraft(b.rights)}>
              Change
            </Button>
            <Button size="sm" variant="ghost" color="error" onClick={() => setRemoving(true)}>
              Remove
            </Button>
          </>
        )}
      </div>
      {draft && (
        <div className="mt-3">
          <RightSwitches rights={draft} set={setDraft} />
        </div>
      )}
      {removing && <p className="mt-2 text-sm">It must ask for access again after this.</p>}
      {d.error && <p className="mt-2 text-sm ink-error">{d.error}</p>}
      {(draft || removing) && (
        <div className="mt-3 flex justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            color="neutral"
            onClick={() => {
              setDraft(null);
              setRemoving(false);
            }}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            color={removing ? 'error' : 'primary'}
            disabled={d.busy}
            onClick={() =>
              void d
                .run(() =>
                  manage([
                    {
                      link,
                      action: draft
                        ? { do: 'rights', key: b.key, was: b.rights, rights: draft }
                        : { do: 'forget', key: b.key },
                    },
                  ]),
                )
                .then((ok) => ok && setDraft(null))
            }
          >
            {removing ? 'Remove it' : 'Save'}
          </Button>
        </div>
      )}
    </li>
  );
}

/** In the settings: every browser that may use this computer. */
export function Devices({ c }: { c: Conn | null }) {
  const d = useDo();
  const m = c?.rights?.manage ? c.manage : null;
  if (!m) return null;
  return (
    <div className="border-t border-base-300 py-4" data-devices>
      <div className="font-semibold">Browsers that may use this computer</div>
      {m.ready ? (
        <ul className="mt-3 divide-y divide-base-300 rounded-box border border-base-300">
          {m.browsers.map((b) => (
            // New rights close a draft that started from the old ones.
            <Device key={b.key + JSON.stringify(b.rights)} link={c!.link} b={b} />
          ))}
        </ul>
      ) : (
        <div className="mt-2 flex items-center gap-3">
          <p className="flex-1 text-sm ink-idle">
            {m.canSetUp
              ? 'Set up Face ID, a fingerprint or your passcode first.'
              : 'The time to set this up is over. On the computer, or on another manager, turn Manage off and on again for this browser.'}
          </p>
          {m.canSetUp && <SetUpButtons {...d} links={[c!.link]} />}
        </div>
      )}
      {!m.ready && d.error && <p className="mt-2 text-sm ink-error">{d.error}</p>}
    </div>
  );
}

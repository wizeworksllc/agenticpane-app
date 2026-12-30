/** Access on the Fleet screen: this browser asks all computers at once, and a manager answers for all of them at once. */
import type { RemoteRights } from '@agenticpane/protocol';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
} from '@wizeworks/silicaui-react';
import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NEW_RIGHTS, RightSwitches, useQuestion } from '../../desktop/src/renderer/src/Rights.tsx';
import type { Conn } from './connect.ts';
import { SetUpButtons, useDo } from './Manage.tsx';
import { manage } from './passkey.ts';
import { Notice } from './ui.tsx';

const nameOf = (c: Conn) => c.line?.computerName ?? c.computer.name;
const names = (l: Conn[]) => l.map(nameOf).join(', ');
const CARD = 'flex flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-3';

function Codes({ rows }: { rows: { name: string; code: string | null }[] }) {
  return (
    <ul className="divide-y divide-base-300 rounded-field border border-base-300" data-codes>
      {rows.map((r, i) => (
        <li key={`${i} ${r.name}`} className="flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-2">
          <span className="min-w-0 truncate text-sm">{r.name}</span>
          <span className="font-mono text-xl font-bold tracking-widest" data-code>
            {r.code}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** This browser is new to some computers. */
export function AskAccess({ all }: { all: Conn[] }) {
  const d = useDo();
  const asking = all.filter((c) => c.status === 'asking');
  const outside = all.filter((c) => c.status === 'unpaired' || c.status === 'refused');
  if (!asking.length && !outside.length) return null;
  const no = outside.filter((c) => c.status === 'refused' && c.reason);
  return (
    <div className={CARD} data-ask-access>
      <strong className="flex items-center gap-2">
        <KeyRound className="size-5 ink-brand" aria-hidden />
        {asking.length ? 'Waiting for your approval' : 'This browser needs access'}
      </strong>
      {asking.length > 0 && (
        <>
          <p className="text-sm">
            Allow it on a device that manages {asking.length === 1 ? 'this computer' : 'these computers'}, or on the
            computer itself. The codes must be the same there.
          </p>
          <Codes rows={asking.map((c) => ({ name: nameOf(c), code: c.line?.code ?? null }))} />
        </>
      )}
      {no.map((c) => (
        <p key={c.computer.id} className="text-sm ink-error">
          {nameOf(c)}: {c.reason}
        </p>
      ))}
      {outside.length > 0 && (
        <>
          <p className="text-sm ink-idle">New to {names(outside)}.</p>
          <Button
            color="primary"
            disabled={d.busy}
            onClick={() =>
              void d.run(async () => {
                const r = await Promise.allSettled(outside.map((c) => c.link.ask()));
                const bad = r.find((x) => x.status === 'rejected');
                if (bad) throw bad.reason;
              })
            }
          >
            Ask for access
          </Button>
        </>
      )}
      {d.error && <p className="text-sm ink-error">{d.error}</p>}
    </div>
  );
}

/** Somebody just turned on Manage for this browser. */
export function SetUpCard({ all }: { all: Conn[] }) {
  const d = useDo();
  const l = all.filter((c) => c.status === 'ready' && c.rights?.manage && c.manage?.canSetUp);
  if (!l.length) return null;
  return (
    <div className={CARD} data-fleet-setup>
      <strong>Manage {names(l)} from here</strong>
      <p className="text-sm ink-idle">
        Confirm once with Face ID, a fingerprint or your passcode. This works for 10 minutes after Manage was turned on.
      </p>
      {d.error && <p className="text-sm ink-error">{d.error}</p>}
      <div className="flex flex-wrap gap-2">
        <SetUpButtons {...d} links={l.map((c) => c.link)} />
      </div>
    </div>
  );
}

interface Group {
  /** The key of the browser: the same one at every computer. */
  id: string;
  name: string;
  at: { c: Conn; id: string; code: string }[];
}
function groupsOf(all: Conn[]): Group[] {
  const by = new Map<string, Group>();
  for (const c of all) {
    if (c.status !== 'ready' || !c.manage?.ready) continue;
    for (const r of c.manage.requests) {
      // An older AgenticPane does not tell the key. Then its question stands alone.
      const id = r.key ?? r.id;
      const g = by.get(id) ?? { id, name: r.name, at: [] };
      g.at.push({ c, id: r.id, code: r.code });
      by.set(id, g);
    }
  }
  return [...by.values()];
}

function Question({ g, q, hide }: { g: Group; q: ReturnType<typeof useQuestion<Group>>; hide: () => void }) {
  const [rights, setRights] = useState<RemoteRights>(NEW_RIGHTS);
  const d = useDo();
  const gone = q.gone && !d.busy;
  // Another computer can join the list, or a code can change, just as the person clicks Allow. Then wait a moment.
  const shown = g.at.map((x) => x.id).join(' ');
  const [read, setRead] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setRead(shown), 700);
    return () => clearTimeout(t);
  }, [shown]);
  const act = (f: () => Promise<unknown>) => void d.run(f).then((ok) => ok && q.next());
  return (
    <AlertDialog open>
      <AlertDialogContent className="max-h-[92dvh] overflow-y-auto" data-manage-question>
        <AlertDialogTitle>{gone ? 'This browser stopped asking' : 'A browser wants access'}</AlertDialogTitle>
        <AlertDialogDescription>
          {gone ? (
            <>
              <strong>{g.name}</strong> left, or got its answer on another device. Another browser asks now.
            </>
          ) : (
            <>
              <strong>{g.name}</strong> wants to control the agents on{' '}
              {g.at.length === 1 ? 'this computer' : `these ${g.at.length} computers`}. Allow it only if you started
              this yourself, and only if it shows the same {g.at.length === 1 ? 'code' : 'codes'}.
            </>
          )}
        </AlertDialogDescription>
        {!gone && (
          <>
            <div className="my-3">
              <Codes rows={g.at.map((x) => ({ name: nameOf(x.c), code: x.code }))} />
            </div>
            <p className="mb-2 text-sm font-semibold">It may also:</p>
            <RightSwitches rights={rights} set={setRights} />
            {d.error && (
              <div className="mt-3">
                <Notice tone="error">{d.error}</Notice>
              </div>
            )}
          </>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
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
                onClick={() => act(() => Promise.all(g.at.map((x) => x.c.link.call('manage.deny', { id: x.id }))))}
              >
                Deny
              </Button>
              <Button
                color="primary"
                disabled={d.busy || !q.sure || read !== shown}
                onClick={() =>
                  act(() => manage(g.at.map((x) => ({ link: x.c.link, action: { do: 'allow', id: x.id, rights } }))))
                }
              >
                {g.at.length === 1 ? 'Allow' : `Allow on ${g.at.length}`}
              </Button>
            </>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function Approvals({ all }: { all: Conn[] }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const groups = groupsOf(all);
  // "Not now" is for the questions of that moment. When the browser asks again, it shows again.
  const q = useQuestion(groups.filter((g) => !g.at.every((x) => hidden.includes(x.id))));
  if (!q.request) return null;
  const g = groups.find((x) => x.id === q.request!.id) ?? q.request;
  return (
    <Question
      key={g.id}
      g={g}
      q={q}
      hide={() => {
        setHidden([...hidden, ...g.at.map((x) => x.id)]);
        q.next();
      }}
    />
  );
}

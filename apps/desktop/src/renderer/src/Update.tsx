/**
 * A new version: a small box in the corner, and a page in the settings.
 * The box never takes the keyboard, so a key meant for a terminal can never click Update.
 */
import { Button, Progress, Switch } from '@wizeworks/silicaui-react';
import { CircleArrowUp, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { useEffect } from 'react';
import type { UpdateOp, UpdateStatus } from '../../shared/bridge.ts';
import { ap, cell } from './store.ts';

export const update = cell<UpdateStatus | null>(null);
const op = (o: UpdateOp) => ap.updates?.(o).then(update.set);

/** Once, in each window: the status now, and every change after. */
export function useUpdates() {
  useEffect(() => {
    if (!ap.updates) return;
    void op('get');
    return ap.on('update', update.set);
  }, []);
}

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;
const pct = (p: number | null) => `${Math.round((p ?? 0) * 100)}%`;

/** What the box shows now, or null when there is no box. */
export function useUpdateBox() {
  const u = update.use();
  if (!u?.can || !u.latest) return null;
  const working = u.phase === 'downloading' || u.phase === 'installing';
  const failed = u.phase === 'error' && u.asked;
  const offer = u.phase === 'available' && !u.later && u.latest.version !== u.skipped;
  return offer || working || failed ? { u, latest: u.latest, working, failed, offer } : null;
}

export function UpdateBox() {
  const now = useUpdateBox();
  if (!now) return null;
  const { u, latest, working, failed, offer } = now;
  return (
    <section
      role="status"
      aria-label="A new version of AgenticPane"
      data-update-box
      className="fixed right-4 bottom-10 z-40 w-80 rounded-box border border-base-300 bg-base-100 p-4 shadow-lg"
    >
      <div className="flex items-start gap-3">
        <CircleArrowUp className="mt-0.5 size-5 shrink-0 ink-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <strong className="block">AgenticPane {latest.version} is ready</strong>
          <span className="text-sm ink-idle">
            You have {u.current}. {mb(latest.size)}.
          </span>
        </div>
        {offer && (
          <Button
            size="xs"
            shape="square"
            variant="ghost"
            color="neutral"
            aria-label="Later"
            tabIndex={-1}
            onClick={() => void op('later')}
          >
            <X className="size-4" aria-hidden />
          </Button>
        )}
      </div>

      {working && (
        <div className="mt-3">
          <Progress color="primary" size="sm" value={u.phase === 'installing' ? undefined : (u.progress ?? 0) * 100} />
          <p className="mt-2 text-sm ink-idle">
            {u.phase === 'installing'
              ? 'Installing. AgenticPane restarts by itself. Your agents keep running.'
              : `Downloading, ${pct(u.progress)}`}
          </p>
        </div>
      )}

      {failed && (
        <p className="mt-3 flex items-start gap-2 rounded-box bg-error/10 p-2 text-sm ink-failed" role="alert">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {u.error}
        </p>
      )}

      {(offer || failed) && (
        <>
          {!latest.signed && (
            <p className="mt-3 text-xs ink-idle">An early test build, not signed yet. Use it at your own risk.</p>
          )}
          <p className="mt-2 text-xs ink-idle">The app restarts. Your agents keep running.</p>
          <div className="mt-3 flex flex-wrap justify-end gap-1">
            <Button size="sm" variant="ghost" color="neutral" tabIndex={-1} onClick={() => void op('skip')}>
              Skip this version
            </Button>
            <Button size="sm" variant="ghost" color="neutral" tabIndex={-1} onClick={() => void op('later')}>
              Later
            </Button>
            <Button size="sm" color="primary" tabIndex={-1} onClick={() => void op('install')}>
              {failed ? 'Try again' : 'Update now'}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

const when = (t: number | null) => (t ? new Date(t).toLocaleString() : 'not yet');

/** The settings page. */
export function UpdatesPage() {
  const u = update.use();
  if (!u) return null;
  const busy = u.phase === 'checking' || u.phase === 'downloading' || u.phase === 'installing';
  return (
    <>
      <div className="flex items-center gap-4 rounded-box border border-base-300 p-4">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">AgenticPane {u.current}</div>
          <p className="text-sm ink-idle" data-update-state>
            {!u.can
              ? 'This build does not update itself. Get new versions from app.agenticpane.com.'
              : u.phase === 'checking'
                ? 'Looking for a new version…'
                : u.latest
                  ? `Version ${u.latest.version} is ready${u.latest.version === u.skipped ? ' (you skipped it)' : ''}.`
                  : u.phase === 'error'
                    ? `Could not look for a new version: ${u.error}`
                    : u.phase === 'current'
                      ? 'You have the newest version.'
                      : 'Not checked yet.'}
          </p>
          {u.can && <p className="mt-1 text-xs ink-idle">Last check: {when(u.checkedAt)}</p>}
        </div>
        {u.can &&
          (u.latest ? (
            <Button
              size="sm"
              color="primary"
              loading={u.phase === 'downloading' || u.phase === 'installing'}
              disabled={busy}
              onClick={() => void op('install')}
            >
              Update to {u.latest.version}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              color="neutral"
              iconStart={<RefreshCw className="size-4" aria-hidden />}
              loading={u.phase === 'checking'}
              disabled={busy}
              onClick={() => void op('check')}
            >
              Check now
            </Button>
          ))}
      </div>
      {u.can && (
        <div className="mt-4 flex items-center gap-6">
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Look for new versions</div>
            <p className="mt-0.5 text-sm ink-idle">
              When the app starts, and every 6 hours. A box asks first. Nothing installs without your click.
            </p>
          </div>
          <Switch
            color="primary"
            aria-label="Look for new versions"
            checked={u.auto}
            onCheckedChange={(on) => void op(on ? 'auto-on' : 'auto-off')}
          />
        </div>
      )}
    </>
  );
}

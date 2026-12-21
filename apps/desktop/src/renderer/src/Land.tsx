/**
 * Land the work of a copy on its base branch, or make a pull request. Then delete the copy and its branch.
 * Work that is not saved anywhere else is only deleted after a second question that says what is lost.
 */
import type { AppState, CopyCheck, LandPlan } from '@agenticpane/protocol';
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  SelectableCard,
} from '@wizeworks/silicaui-react';
import {
  Check,
  CircleAlert,
  Folder,
  GitBranch,
  GitMerge,
  GitPullRequest,
  SquareTerminal,
  Trash,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { nameOf } from './status.tsx';
import { ap, ask, cell, state } from './store.ts';

/** The agent whose copy the user wants to land. */
export const landing = cell<string | null>(null);
/** The copy that the user wants to delete, and how it landed, when it did. */
export const removing = cell<{ folder: string; landed?: { fastForward: boolean; commits: number } } | null>(null);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lastPart = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;
const loses = (c: CopyCheck) => c.uncommitted.length > 0 || c.unlanded > 0;
/** The parent folder and the copy, such as `AgenticPane.worktrees\disk-use`. */
const shortFolder = (p: string) => p.split(/[\\/]/).filter(Boolean).slice(-2).join('\\');

function Row({ icon, children, end }: { icon: ReactNode; children: ReactNode; end?: ReactNode }) {
  return (
    <li className="flex items-center gap-2.5 px-3 py-2">
      <span className="shrink-0 [&>svg]:size-4" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {end && <span className="shrink-0 text-xs ink-idle">{end}</span>}
    </li>
  );
}
const List = ({ children }: { children: ReactNode }) => (
  <ul className="mt-3 divide-y divide-base-300 overflow-hidden rounded-box border border-base-300 bg-base-100 text-sm">
    {children}
  </ul>
);

/** Why git would refuse, in the same words as the daemon. Null when all is fine. */
function refusal(p: LandPlan, commit: boolean): string | null {
  if (p.projectBranch !== p.base)
    return `The project folder is on ${p.projectBranch ?? 'no branch'}, not on ${p.base}. Switch it to ${p.base} first. AgenticPane does not switch it for you.`;
  if (p.projectChanged > 0)
    return `The project folder has ${plural(p.projectChanged, 'changed file')} that ${p.projectChanged === 1 ? 'is' : 'are'} not committed. Commit them or put them away first. AgenticPane does not touch them.`;
  if (p.uncommitted.length > 0 && !commit)
    return 'Some files in the copy are not committed. Let AgenticPane commit them, or ask the agent to.';
  if (p.conflicts && p.conflicts.length > 0)
    return `Git cannot join these files by itself: ${p.conflicts.slice(0, 8).join(', ')}. Ask the agent to bring ${p.base} into its branch and fix them, then land again.`;
  if (p.commitCount === 0 && p.uncommitted.length === 0)
    return `There is nothing to land. The branch has nothing that ${p.base} does not have.`;
  return null;
}

// ---------- land

export function LandDialog({ s }: { s: AppState }) {
  const id = landing.use();
  const a = s.agents.find((x) => x.id === id);
  const [plan, setPlan] = useState<LandPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [how, setHow] = useState<'land' | 'pr'>('land');
  const [commit, setCommit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pr, setPr] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setPlan(null);
    setError(null);
    setHow('land');
    setCommit(true);
    setPr(undefined);
    if (!id) return;
    ap.call('worktree.plan', { id }).then(setPlan, (e: Error) => setError(e.message));
  }, [id]);
  const close = () => landing.set(null);
  const own = a?.worktree;
  const label = a ? (s.clis.find((c) => c.id === a.cli)?.label ?? a.cli) : '';
  const title = a ? (nameOf(a, label) ?? label) : '';
  const canPr = !!plan?.remote && plan.gh;
  const no = plan && (how === 'land' ? refusal(plan, commit) : null);
  const prNo =
    plan && how === 'pr'
      ? plan.uncommitted.length > 0 && !commit
        ? 'Some files in the copy are not committed. Let AgenticPane commit them, or ask the agent to.'
        : plan.commitCount === 0 && plan.uncommitted.length === 0
          ? 'There is nothing to send yet.'
          : null
      : null;
  const go = async () => {
    if (!a || !own || busy) return;
    setBusy(true);
    if (how === 'land') {
      const done = await ask('worktree.land', { id: a.id, commit });
      setBusy(false);
      if (!done) return;
      close();
      removing.set({ folder: own.folder, landed: done });
    } else {
      const done = await ask('worktree.pr', { id: a.id, commit });
      setBusy(false);
      if (done) setPr(done.url);
    }
  };

  return (
    <Dialog open={!!a && !!own} onOpenChange={(o) => !o && close()}>
      <DialogContent className="w-[36rem] max-w-[92vw]" data-land>
        <DialogTitle>Land "{title}"?</DialogTitle>
        {own && (
          <DialogDescription>
            From <strong className="font-mono">{own.branch}</strong> into{' '}
            <strong className="font-mono">{own.base}</strong>
            {plan ? `, in ${plan.project}` : ''}.
          </DialogDescription>
        )}
        {error && <p className="mt-4 ink-failed">{error}</p>}
        {!plan && !error && <p className="mt-4 ink-idle">Asking git…</p>}
        {plan && pr !== undefined && (
          <Alert color="success" variant="soft" className="mt-4">
            <Check aria-hidden />
            <AlertContent>
              <AlertTitle>The pull request is made.</AlertTitle>
              <AlertDescription>{pr ?? 'gh did not say its address.'}</AlertDescription>
            </AlertContent>
          </Alert>
        )}
        {plan && pr === undefined && (
          <>
            <div className="mt-4 grid gap-2" role="radiogroup" aria-label="How to land">
              <SelectableCard
                name="how"
                value="land"
                checked={how === 'land'}
                onChange={() => setHow('land')}
                className="px-4 py-3"
              >
                <strong className="block font-bold">Land on {plan.base}</strong>
                <span className="text-sm ink-idle">
                  {plan.fastForward
                    ? `Fast-forward: ${plan.base} moves to the new commits. No merge commit.`
                    : `A merge commit joins the branch into ${plan.base}, which has moved on since the copy was made.`}
                </span>
              </SelectableCard>
              <SelectableCard
                name="how"
                value="pr"
                checked={how === 'pr'}
                disabled={!canPr}
                onChange={() => setHow('pr')}
                className={`px-4 py-3 ${canPr ? '' : 'opacity-60'}`}
              >
                <strong className="block font-bold">Make a pull request</strong>
                <span className="text-sm ink-idle">
                  {!plan.remote
                    ? 'This project has no git server.'
                    : !plan.gh
                      ? 'Needs the gh program from GitHub.'
                      : `Pushes ${plan.branch} to ${plan.remote.name} (${plan.remote.url}). Then runs gh pr create.`}
                </span>
              </SelectableCard>
            </div>
            {plan.commitCount > 0 && (
              <Alert variant="soft" className="mt-3" data-commits>
                <GitBranch aria-hidden />
                <AlertContent>
                  <AlertTitle>{plural(plan.commitCount, 'commit')}</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-4">
                      {plan.commits.map((c) => (
                        <li key={c.sha} className="truncate" title={c.sha}>
                          {c.subject}
                        </li>
                      ))}
                      {plan.commitCount > plan.commits.length && (
                        <li>and {plan.commitCount - plan.commits.length} more</li>
                      )}
                    </ul>
                  </AlertDescription>
                </AlertContent>
              </Alert>
            )}
            {plan.uncommitted.length > 0 && (
              <>
                <Alert color="warning" variant="soft" className="mt-3">
                  <TriangleAlert aria-hidden />
                  <AlertContent>
                    <AlertTitle>
                      {plural(plan.uncommitted.length, 'file')} in the copy{' '}
                      {plan.uncommitted.length === 1 ? 'is' : 'are'} not committed.
                    </AlertTitle>
                    <AlertDescription>
                      {commit
                        ? `AgenticPane commits ${plan.uncommitted.length === 1 ? 'it' : 'them'} first, with the message "${title}".`
                        : 'Without them, there is less to land.'}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
                <Checkbox className="mt-3" checked={commit} onChange={(e) => setCommit(e.target.checked)}>
                  Commit {plan.uncommitted.length === 1 ? 'it' : 'them'} first
                </Checkbox>
              </>
            )}
            {(no ?? prNo) && (
              <Alert color="error" variant="soft" className="mt-3" data-refusal>
                <CircleAlert aria-hidden />
                <AlertContent>
                  <AlertTitle>{how === 'land' ? 'It cannot land now' : 'It cannot be sent now'}</AlertTitle>
                  <AlertDescription>{no ?? prNo}</AlertDescription>
                </AlertContent>
              </Alert>
            )}
          </>
        )}
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button variant="ghost" color="neutral" onClick={close}>
            {pr !== undefined ? 'Close' : 'Cancel'}
          </Button>
          {pr && (
            <Button color="primary" onClick={() => ap.openLink(pr)}>
              Open the pull request
            </Button>
          )}
          {pr === undefined && (
            <Button color="primary" loading={busy} disabled={!plan || !!no || !!prNo} onClick={() => void go()}>
              {how === 'land' ? (
                <GitMerge className="size-4" aria-hidden />
              ) : (
                <GitPullRequest className="size-4" aria-hidden />
              )}
              {how === 'land' ? `Land on ${plan?.base ?? own?.base ?? ''}` : 'Push and make the pull request'}
            </Button>
          )}
        </div>
        {pr === undefined && (
          <p className="mt-3 text-xs ink-idle">
            If the project folder has changes that are not committed, or git finds a conflict, nothing happens and
            AgenticPane says why. It never forces, resets or stashes.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------- what is lost

/** The work that is only in this copy, in words. */
function LossNote({ c }: { c: CopyCheck }) {
  const files = c.uncommitted;
  return (
    <Alert color="error" variant="soft" className="mt-3" data-loss>
      <TriangleAlert aria-hidden />
      <AlertContent>
        <AlertTitle>This is lost for good:</AlertTitle>
        <AlertDescription>
          <ul className="list-disc pl-4">
            {files.length > 0 && (
              <li>
                {plural(files.length, 'file')} that {files.length === 1 ? 'is' : 'are'} not committed:{' '}
                <span className="font-mono text-xs break-all">
                  {files.slice(0, 6).join(', ')}
                  {files.length > 6 ? `, and ${files.length - 6} more` : ''}
                </span>
              </li>
            )}
            {c.unlanded > 0 && (
              <li>
                {plural(c.unlanded, 'commit')} that {c.unlanded === 1 ? 'is' : 'are'} on no other branch and on no
                server
              </li>
            )}
          </ul>
        </AlertDescription>
      </AlertContent>
    </Alert>
  );
}

export function RemoveCopy() {
  const r = removing.use();
  const s = state.use();
  const [check, setCheck] = useState<CopyCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCheck(null);
    setError(null);
    setSure(false);
    if (r) ap.call('worktree.check', { folder: r.folder }).then(setCheck, (e: Error) => setError(e.message));
  }, [r]);
  const close = () => removing.set(null);
  const agent = s?.agents.find((x) => x.id === check?.agentId);
  const label = agent ? (s?.clis.find((c) => c.id === agent.cli)?.label ?? agent.cli) : '';
  const lost = !!check && loses(check);
  const remove = async (force: boolean) => {
    if (!r || busy) return;
    setBusy(true);
    const ok = await ask('worktree.remove', { folder: r.folder, force });
    setBusy(false);
    if (ok !== undefined) close();
  };
  // A copy with work that is nowhere else needs a second, red question.
  const danger = lost && sure;

  return (
    <Dialog open={!!r} onOpenChange={(o) => !o && close()}>
      <DialogContent className="w-[34rem] max-w-[92vw]" data-remove-copy={danger ? 'sure' : 'ask'}>
        {r?.landed && !danger && (
          <Alert color="success" variant="soft" className="mb-4">
            <Check aria-hidden />
            <AlertContent>
              <AlertTitle>Landed on {check?.base ?? 'the base branch'}.</AlertTitle>
              <AlertDescription>
                {plural(r.landed.commits, 'commit')}, {r.landed.fastForward ? 'fast-forward' : 'with a merge commit'}.
              </AlertDescription>
            </AlertContent>
          </Alert>
        )}
        <DialogTitle>
          {danger ? 'Delete work that is not saved anywhere?' : r?.landed ? 'Remove the copy?' : 'Discard this copy?'}
        </DialogTitle>
        <DialogDescription>
          {!check
            ? (error ?? 'Asking git…')
            : danger
              ? 'There is no way to get it back after this.'
              : lost
                ? 'It has work that is only in this copy.'
                : 'All its work is saved somewhere else. Nothing is lost.'}
        </DialogDescription>
        {check && !danger && (
          <List>
            {check.folderExists && (
              <Row icon={<Folder />} end="folder">
                <span className="font-mono">{shortFolder(check.folder)}</span>
              </Row>
            )}
            {check.branchExists && (
              <Row icon={<GitBranch />} end="branch">
                <span className="font-mono">{check.branch}</span>
              </Row>
            )}
            {agent && (
              <Row icon={<SquareTerminal />} end="stops and closes">
                The pane "{nameOf(agent, label) ?? label}"
              </Row>
            )}
          </List>
        )}
        {check && lost && <LossNote c={check} />}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant={danger ? 'solid' : 'ghost'} color={danger ? 'primary' : 'neutral'} onClick={close}>
            Keep it
          </Button>
          {danger ? (
            <Button color="error" loading={busy} onClick={() => void remove(true)}>
              <Trash className="size-4" aria-hidden />
              Delete the copy and its work
            </Button>
          ) : (
            <Button
              color={lost ? 'error' : 'primary'}
              variant={lost ? 'outline' : 'solid'}
              loading={busy}
              disabled={!check}
              onClick={() => (lost ? setSure(true) : void remove(false))}
            >
              <Trash className="size-4" aria-hidden />
              Remove the copy and the branch{lost ? '…' : ''}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------- left over

/** The user asks for the copies that are left over. The number changes each time. */
export const leftoversAsked = cell(0);

/**
 * Copies whose agent is gone: once when the main window opens, and when the user asks.
 * Nothing is left behind unless the user wants it.
 */
export function Leftovers({ atStart }: { atStart: boolean }) {
  const [list, setList] = useState<CopyCheck[] | null>(null);
  const [open, setOpen] = useState(false);
  const asked = leftoversAsked.use();
  const [busy, setBusy] = useState(false);
  const watching = removing.use();
  const read = () =>
    ap.call('worktree.leftovers', {}).then(
      (l) => {
        setList(l);
        return l;
      },
      () => [] as CopyCheck[],
    );
  useEffect(() => {
    if (atStart || asked) void read().then((l) => (l.length > 0 || asked > 0) && setOpen(true));
  }, [asked]);
  // After the red question for one of them, read the list again.
  useEffect(() => {
    if (open && !watching) void read();
  }, [watching]);
  const safe = list?.filter((c) => !loses(c)) ?? [];
  const removeSafe = async () => {
    setBusy(true);
    for (const c of safe) await ask('worktree.remove', { folder: c.folder, force: false });
    setBusy(false);
    const l = await read();
    if (l.length === 0) setOpen(false);
  };
  return (
    <Dialog open={open && !watching && !!list} onOpenChange={(o) => !o && setOpen(false)}>
      <DialogContent className="w-[40rem] max-w-[92vw]" data-leftovers>
        <DialogTitle>
          {list?.length === 0
            ? 'No copy is left over'
            : list?.length === 1
              ? 'A copy is left over'
              : `${list?.length ?? 0} copies are left over`}
        </DialogTitle>
        <DialogDescription>
          {list?.length === 0
            ? 'Each copy that AgenticPane made still has its agent. Nothing is left behind.'
            : `AgenticPane made ${list?.length === 1 ? 'it for an agent that is' : 'them for agents that are'} gone. Nothing is left behind unless you want it.`}
        </DialogDescription>
        {!!list?.length && (
          <List>
            {list?.map((c) => (
              <li key={c.folder} className="flex items-center gap-2.5 px-3 py-2" data-leftover={c.branch}>
                <GitBranch className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate font-mono">{c.branch}</strong>
                  {loses(c) ? (
                    <span className="flex items-center gap-1 text-xs ink-attention">
                      <TriangleAlert className="size-3 shrink-0" aria-hidden />
                      {[
                        c.uncommitted.length > 0 && `${plural(c.uncommitted.length, 'file')} not committed`,
                        c.unlanded > 0 && `${plural(c.unlanded, 'commit')} on no other branch`,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-xs ink-idle">
                      <Check className="size-3 shrink-0" aria-hidden />
                      {c.folderExists
                        ? `${lastPart(c.folder)}, nothing is lost`
                        : 'Only the branch is left, nothing is lost'}
                    </span>
                  )}
                </span>
                <Button size="xs" variant="outline" color="neutral" onClick={() => removing.set({ folder: c.folder })}>
                  Remove…
                </Button>
              </li>
            ))}
          </List>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" color="neutral" onClick={() => setOpen(false)}>
            {list?.length ? 'Ask me later' : 'Close'}
          </Button>
          {safe.length > 0 && (
            <Button color="primary" loading={busy} onClick={() => void removeSafe()}>
              Remove{' '}
              {safe.length === list?.length
                ? safe.length === 1
                  ? 'it'
                  : `all ${safe.length}`
                : `the ${safe.length} with nothing to lose`}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type BridgeConfig,
  type BridgeEvent,
  type BridgeSaid,
  ClaudeTracker,
  COPILOT_ENV,
  CopilotTracker,
  claudeHookSettings,
  claudeLaunch,
  claudeLimits,
  claudeSignedIn,
  claudeStatusLine,
  codexArgs,
  codexSignedIn,
  copilotLaunch,
  copilotPlugin,
  findProgram,
  type HookEvent,
  type Program,
  runProgram,
  shellProgram,
  type Tracked,
  type Tracker,
} from '@agenticpane/adapters';
import {
  type Agent,
  type AppState,
  type CliId,
  type CliInfo,
  closeTab,
  closeWindow,
  emptyLayout,
  type FolderStatus,
  forgetWorkspace,
  isRunning,
  type Layout,
  type LayoutChange,
  type MachineKind,
  moveToWindow,
  OPS,
  type OpName,
  type Overlap,
  type ProjectImage,
  type ProjectLook,
  type Review,
  type Status,
  setBounds,
  setPanes,
  showWorkspace,
  splitWith,
  tearOff,
  unsplit,
  type Workspace,
} from '@agenticpane/protocol';
import type { CreateTerm, TermInfo } from '@agenticpane/pty-host';
import { Client, connectOrStart, type Msg, type Peer, pipePath, readOrMakeSecret, serve } from '@agenticpane/wire';
import { activityOf } from './activity.ts';
import { branchesOf, branchOf, gitRootOf, placeOf, samePath, statusOf } from './git.ts';
import { startHookServer } from './hooks.ts';
import { machineKind } from './machine.ts';
import { cloneProject, makeProject, offer } from './projects.ts';
import { RemoteLink, RemoteView } from './remote.ts';
import { Room } from './room.ts';
import { type Runtime, runtimeHere, startDetached } from './runtime.ts';
import { type AgentRow, imageKey, Store } from './store.ts';
import { Usage } from './usage.ts';
import {
  type CopyRecord,
  changedFiles,
  checkCopy,
  copyFiles,
  fileDiff,
  followProject,
  land,
  landPlan,
  makeWorktree,
  pullRequest,
  readConfig,
  removeCopy,
  topOf,
} from './worktree.ts';

const LABELS: Record<CliId, string> = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', shell: 'Terminal' };
const PROGRAMS = ['claude', 'codex', 'copilot'] as const;
/** A view hears of a new size at once. After this time, it will not hear it any more. */
const HEARD_MS = 150;
const QUIET_MS = 2_000;
const SLOW_START_MS = 45_000;
const ALONE_MS = 60_000;
/** For a CLI that we follow by its screen: after each change we look this often, with this much time between. */
const LOOKS = 5;
const LOOK_MS = 600;
/** We can answer this one from outside, by the marks on the screen. A new project always asks it. */
const TRUST = 'Do you trust this folder?';
/** What a CLI can ask before it starts, and how we say it. */
const START_QUESTIONS: [RegExp, string][] = [
  [/trust this (folder|repository|project|workspace|directory)\?|do you trust the/i, TRUST],
  [/update available[\s\S]*enter continue/i, 'Do you want to update it first?'],
  [/select login method|sign in with/i, 'Please sign in.'],
];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface DaemonOptions {
  dataDir: string;
  version: string;
  log: (e: unknown) => void;
  onQuit: () => void;
  runtime?: Runtime;
}

/** What we keep in memory for an agent that runs. */
interface Live {
  tracker: Tracker | null;
  /** How many more times we look at the screen. */
  looks: number;
  bridge: Client | null;
  quiet: NodeJS.Timeout | null;
  /** We asked it to stop, so its end is not a failure. */
  stopping: boolean;
  /** When the terminal last printed, and when it last got a new size. */
  printedAt: number;
  sizedAt: number;
  /** What the CLI told us. The screen can overrule it while the CLI starts. */
  told: Tracked;
  screenAsks: string | null;
  /** While the setup command of a new copy runs in the terminal, before the agent: called when it ends. */
  onSetupEnd: ((code: number) => void) | null;
}

/** Where an agent works now and what it does. Only in memory: the next event of its CLI tells it again. */
interface Place {
  folder: string | null;
  branch: string | null;
  activity: string | null;
}

/** A window of the desktop app, or a browser through the link to the web. */
type View = Peer | RemoteView;

export class Daemon {
  private o: DaemonOptions;
  private runtime: Runtime;
  private store: Store;
  private secret: string;
  private host!: Client;
  private hooks!: Awaited<ReturnType<typeof startHookServer>>;
  private server!: Awaited<ReturnType<typeof serve>>;
  private workspaces: Workspace[];
  private agents = new Map<string, AgentRow>();
  private live = new Map<string, Live>();
  private places = new Map<string, Place>();
  private statuses = new Map<string, { at: number; answer: Promise<FolderStatus | null> }>();
  private restarting = new Set<string>();
  private usage: Usage;
  /** What was said to and by the agents. The web app shows the last words on each card. */
  private room: Room;
  private layout: Layout;
  private clis: CliInfo[] = [];
  private programs = new Map<CliId, Program>();
  private views = new Map<View, Promise<Client>>();
  private remote!: RemoteLink;
  private pushTimer: NodeJS.Timeout | null = null;
  private timers: NodeJS.Timeout[] = [];
  private aloneSince = Date.now();
  private quitting = false;
  /** The copies of projects that AgenticPane made, also after their agent is gone. */
  private copies: CopyRecord[];
  private kind: MachineKind | null = null;
  /** One git write at a time in each project. */
  private locks = new Map<string, Promise<unknown>>();

  private constructor(o: DaemonOptions) {
    this.o = o;
    this.runtime = o.runtime ?? runtimeHere();
    this.secret = readOrMakeSecret(o.dataDir);
    this.store = new Store(o.dataDir);
    this.room = new Room(this.store, (item) => {
      for (const p of this.everyView()) p.send({ ev: 'said', item });
    });
    this.workspaces = this.store.workspaces().map((w) => ({ ...w, branch: branchOf(w.path) }));
    for (const a of this.store.agents()) this.agents.set(a.id, a);
    this.copies = this.store.get<CopyRecord[]>('worktrees') ?? [];
    // An agent in its own copy works there from the start. No event of its CLI has to tell us.
    for (const a of this.agents.values())
      if (a.worktree)
        this.places.set(a.id, { folder: a.worktree.folder, branch: branchOf(a.worktree.folder), activity: null });
    this.layout = this.store.get<Layout>('layout') ?? emptyLayout();
    this.usage = new Usage({
      dataDir: o.dataDir,
      program: this.runtime.usage,
      onChange: () => {
        for (const p of this.everyView()) p.send({ ev: 'usage' });
      },
      log: o.log,
    });
  }

  static async start(o: DaemonOptions): Promise<Daemon> {
    // Take the name first. If another daemon has it, we end here and touch nothing.
    let d: Daemon | null = null;
    let ready!: () => void;
    const isReady = new Promise<void>((r) => {
      ready = r;
    });
    const secret = readOrMakeSecret(o.dataDir);
    const server = await serve(pipePath(o.dataDir, 'daemon'), secret, async (op, args, peer) => {
      await isReady;
      return d!.handle(op, args, peer);
    });
    d = new Daemon(o);
    d.server = server;
    await d.replaceIdleHost();
    await d.connectHost();
    d.hooks = await startHookServer(d.store.get<number>('hookPort'), (id) => {
      const tracker = d!.live.get(id)?.tracker;
      if (!tracker) return null;
      return {
        token: d!.token('hook', id),
        onHook: (e, reply) => {
          if (e.hook_event_name === 'StatusLine') {
            d!.usage.limits('claude', claudeLimits(e.rate_limits));
            reply({});
            return;
          }
          if (e.hook_event_name === 'UserPromptSubmit') d!.change(id, { resumable: true });
          // `/clear` starts a new conversation with a new name.
          if (e.session_id && e.session_id !== d!.agents.get(id)?.session) d!.change(id, { session: e.session_id });
          tracker.onHook(e, reply);
          d!.hear(id, e);
          d!.learn(id, e);
          d!.look(id);
        },
        onHookClosed: (reply) => tracker.onHookClosed(reply),
      };
    });
    d.store.set('hookPort', d.hooks.port);
    d.findPrograms();
    await d.meetRunningAgents();
    ready();
    d.remote = new RemoteLink({
      dataDir: o.dataDir,
      log: o.log,
      handle: (op, args, view) => d!.handle(op, args, view),
      onStatus: (status) => {
        for (const p of d!.server.peers) p.send({ ev: 'remote', status });
      },
    });
    d.remote.start();
    d.timers.push(setInterval(() => d!.quitWhenAlone(), 5_000));
    d.timers.push(setInterval(() => d!.readBranches(), 3_000));
    // Also when no window is open, because the CLIs delete their old files.
    d.timers.push(setInterval(() => d!.usage.look(d!.server.peers.size ? 15_000 : 300_000), 1_000));
    void d.checkClis();
    void machineKind().then((k) => {
      d!.kind = k;
      d!.push();
    });
    return d;
  }

  /** A key for one purpose and one agent. It cannot be used to find the main secret. */
  private token(use: string, id: string) {
    return crypto.createHmac('sha256', this.secret).update(`${use}:${id}`).digest('hex');
  }

  // ---------- the terminal host

  private hostPlace() {
    return pipePath(this.o.dataDir, 'pty-host');
  }

  /**
   * After an update, the terminal host of the older version goes on, because the terminals live in it.
   * When no terminal runs, nobody needs the old one, and we can start the new one.
   */
  private async replaceIdleHost() {
    const from = path.join(this.o.dataDir, 'pty-host.from');
    const old = fs.existsSync(from) ? fs.readFileSync(from, 'utf8') : null;
    if (old === path.dirname(this.runtime.ptyHost)) return;
    const c = await Client.connect(this.hostPlace(), this.secret).catch(() => null);
    if (!c) return;
    const gone = new Promise((r) => c.once('close', r));
    if ((await c.call<TermInfo[]>('list')).some((t) => t.exitCode === null)) {
      c.close();
      return;
    }
    await c.call('quit').catch(() => {});
    await Promise.race([gone, sleep(3000)]);
  }

  private async connectHost() {
    this.host = await connectOrStart(this.hostPlace(), this.secret, () =>
      startDetached(this.runtime.node, this.runtime.ptyHost, [this.o.dataDir]),
    );
    this.host.on('event', (m: Msg) => this.onHostEvent(m));
    this.host.on('close', () => {
      if (!this.quitting) void this.hostDied();
    });
    await this.host.call('watch');
  }

  /** This must not happen. If it does, every agent is gone, and the user must know. */
  private async hostDied() {
    this.o.log('The terminal host stopped.');
    for (const a of this.agents.values()) {
      if (isRunning(a.status)) this.ended(a.id, 'failed', 'The terminal host stopped. You can resume this agent.');
    }
    for (const v of this.views.values()) v.then((c) => c.close()).catch(() => {});
    this.views.clear();
    await this.connectHost().catch(this.o.log);
  }

  private onHostEvent(m: Msg) {
    const live = this.live.get(m.id);
    const a = this.agents.get(m.id);
    if (!a || !live) return;
    if (live.onSetupEnd) {
      // The setup command of a new copy runs in this terminal. It is not the agent.
      if (m.ev === 'exit') {
        const end = live.onSetupEnd;
        live.onSetupEnd = null;
        end(m.exitCode);
      }
      return;
    }
    if (m.ev === 'exit') {
      const fine = live.stopping || m.exitCode === 0;
      this.ended(a.id, fine ? 'stopped' : 'failed', fine ? null : `It ended with code ${m.exitCode}.`);
    } else if (m.ev === 'title') {
      live.tracker?.onTitle(m.title);
      this.useTitle(a, m.title);
    } else if (m.ev === 'busy' && a.cli !== 'shell') {
      this.look(a.id);
    } else if (m.ev === 'busy') {
      live.printedAt = Date.now();
      this.tell(a.id, { status: 'working', question: null });
      if (live.quiet) clearTimeout(live.quiet);
      live.quiet = setTimeout(() => this.tell(a.id, { status: 'idle', question: null }), QUIET_MS);
    }
  }

  /** After a restart of the daemon the agents still run. After a restart of the computer they do not. */
  private async meetRunningAgents() {
    const terms = new Map((await this.host.call<TermInfo[]>('list')).map((t) => [t.id, t]));
    for (const a of this.agents.values()) {
      const t = terms.get(a.id);
      if (t && t.exitCode === null) {
        this.watch(a);
        this.live.get(a.id)!.tracker?.onTitle(t.title);
        this.look(a.id);
        if (a.cli === 'codex') void this.joinBridge(a).catch(this.o.log);
      } else if (isRunning(a.status)) {
        this.change(a.id, { status: 'stopped', note: 'It stopped while AgenticPane was closed.' });
      }
    }
  }

  // ---------- agents

  private watch(a: AgentRow): Live {
    const asks = a.status === 'needs';
    const told: Tracked = {
      status: a.status,
      question: asks ? { id: 'old', title: 'It has a question for you', detail: '', answerable: false } : null,
    };
    const live: Live = {
      tracker: null,
      looks: 0,
      bridge: null,
      quiet: null,
      stopping: false,
      printedAt: 0,
      sizedAt: 0,
      told,
      screenAsks: null,
      onSetupEnd: null,
    };
    const Kind = a.cli === 'claude' ? ClaudeTracker : a.cli === 'copilot' ? CopilotTracker : null;
    if (Kind) live.tracker = new Kind((t) => this.tell(a.id, t), told);
    this.live.set(a.id, live);
    this.tell(a.id, told);
    if (a.status === 'starting') void this.watchStart(a.id, live);
    return live;
  }

  /** Before the CLI is ready, it can show a question that no hook tells us about. So we read the screen. */
  private async watchStart(id: string, live: Live) {
    let begin = Date.now();
    while (this.live.get(id) === live && live.told.status === 'starting') {
      await sleep(600);
      // A setup command can take minutes, and its screen is not the agent's.
      if (live.onSetupEnd) {
        begin = Date.now();
        continue;
      }
      const text = await this.host.call<string>('screen', { id }).catch(() => '');
      if (this.live.get(id) !== live) return;
      const slow = Date.now() - begin > SLOW_START_MS ? 'It is slow to start. Look at it.' : null;
      const asks = START_QUESTIONS.find(([sign]) => sign.test(text))?.[1] ?? slow;
      if (asks !== live.screenAsks) {
        live.screenAsks = asks;
        this.tell(id, live.told);
      }
    }
    live.screenAsks = null;
    if (this.live.get(id) === live) this.tell(id, live.told);
  }

  /** Reads the screen a few times, for a CLI that does not tell us everything. */
  private look(id: string) {
    const live = this.live.get(id);
    if (!live?.tracker?.onScreen) return;
    const already = live.looks > 0;
    live.looks = LOOKS;
    if (!already) void this.keepLooking(id, live);
  }

  private async keepLooking(id: string, live: Live) {
    for (; live.looks > 0; live.looks--) {
      await sleep(LOOK_MS);
      const text = await this.host.call<string>('screen', { id }).catch(() => '');
      if (this.live.get(id) !== live) return;
      live.tracker?.onScreen?.(text);
    }
  }

  private tell(id: string, t: Tracked) {
    const live = this.live.get(id);
    if (!live) return;
    if (live.told.helpers !== t.helpers) this.push();
    live.told = t;
    if (t.status === 'starting' && live.screenAsks) {
      const trust = live.screenAsks === TRUST;
      const row = this.agents.get(id);
      // The same object each time, or every look at the screen would be news.
      const old = row?.question?.title === live.screenAsks ? row.question : null;
      // Claude Code asks about the project, also for an agent in its own copy.
      const detail = trust && row ? this.folderOf(row) : '';
      const question = old ?? { id: trust ? 'trust' : 'screen', title: live.screenAsks, detail, answerable: trust };
      this.change(id, { status: 'needs', question });
    } else this.change(id, { status: t.status, question: t.question });
  }

  private change(id: string, part: Partial<AgentRow>) {
    const a = this.agents.get(id);
    if (!a) return;
    const keys = Object.keys(part) as (keyof AgentRow)[];
    if (keys.every((k) => a[k] === part[k])) return;
    if (part.status && part.status !== a.status) this.clock(a, part.status);
    // The CLI writes its last numbers a moment after the end.
    if (part.status === 'done') setTimeout(() => this.usage.look(0), 500).unref();
    Object.assign(a, part);
    this.store.saveAgent(a);
    this.push();
  }

  /** The time of one piece of work. Waiting for the user is part of it. */
  private clock(a: AgentRow, next: Status) {
    const busy = next === 'working' || next === 'needs';
    const wasBusy = a.turnAt !== null && a.turnMs === null;
    if (busy && !wasBusy && next === 'working') Object.assign(a, { turnAt: Date.now(), turnMs: null });
    if (!busy && wasBusy) a.turnMs = Date.now() - a.turnAt!;
  }

  private readBranches() {
    let changed = false;
    this.workspaces = this.workspaces.map((w) => {
      const branch = branchOf(w.path);
      if (branch === w.branch) return w;
      changed = true;
      return { ...w, branch };
    });
    for (const p of this.places.values()) {
      const branch = p.folder ? branchOf(p.folder) : null;
      if (branch === p.branch) continue;
      p.branch = branch;
      changed = true;
    }
    if (changed) this.push();
  }

  private placeFor(id: string): Place {
    const old = this.places.get(id);
    if (old) return old;
    const p: Place = { folder: null, branch: null, activity: null };
    this.places.set(id, p);
    return p;
  }

  /** What was said, for the chat. The words of a subagent are not for the person. */
  private hear(id: string, e: HookEvent) {
    if (e.agent_id) return;
    if (e.hook_event_name === 'UserPromptSubmit') this.room.heard(id, e.prompt ?? '');
    if (e.hook_event_name !== 'Stop') return;
    if (e.last_assistant_message) this.room.add(id, 'agent', e.last_assistant_message);
    // Not every version of every CLI tells us its words.
    else if (this.agents.get(id)?.cli !== 'claude')
      this.room.add(id, 'note', 'It is done. Its answer is in the terminal.');
  }

  /** Presses the arrow until the mark is on the right line, and only then Enter. */
  private async answerTrust(id: string, yes: boolean) {
    const want = yes ? /^yes\b|^trust\b/i : /^no\b/i;
    for (let i = 0; i < 8; i++) {
      const text = await this.host.call<string>('screen', { id });
      if (!START_QUESTIONS[0]![0].test(text)) throw new Error('This question is already closed.');
      const line = /^\s*[❯›>]\s*(?:\d+[.)]\s*)?(\S.*)$/m.exec(text)?.[1] ?? '';
      await this.host.call('write', { id, data: want.test(line) ? '\r' : '\x1b[B' });
      if (want.test(line)) return;
      await sleep(300);
    }
    throw new Error('Answer this one in the terminal.');
  }

  /** Where the agent works, and what it does. Each event of its CLI tells a bit. */
  private learn(id: string, e: HookEvent) {
    const a = this.agents.get(id);
    const w = a && this.workspaces.find((x) => x.id === a.workspaceId);
    if (!w) return;
    const p = this.placeFor(id);
    let changed = false;
    const doing = activityOf(e);
    if (doing !== undefined && doing !== p.activity) {
      p.activity = doing;
      changed = true;
    }
    const at = placeOf(e, w.path);
    if (at) {
      const home = gitRootOf(w.path);
      const inHome = home !== null && samePath(at.root, home);
      const next = inHome ? (at.sure ? null : p.folder) : at.root;
      if (next !== p.folder && !(next && p.folder && samePath(next, p.folder))) {
        p.folder = next;
        p.branch = next ? branchOf(next) : null;
        changed = true;
      }
    }
    if (changed) this.push();
  }

  /** Git is slow in big projects, and each window asks. So one answer serves all for a moment. */
  private folderStatus(folder: string) {
    const known = [
      ...this.workspaces.map((w) => w.path),
      ...[...this.places.values()].flatMap((p) => p.folder ?? []),
      ...[...this.agents.values()].flatMap((a) => a.worktree?.folder ?? []),
    ];
    if (!known.some((k) => samePath(k, folder)))
      throw new Error('This folder is not a workspace or the place of an agent.');
    const key = path.resolve(folder).toLowerCase();
    const old = this.statuses.get(key);
    if (old && Date.now() - old.at < 2_000) return old.answer;
    const answer = statusOf(folder).catch(() => null);
    this.statuses.set(key, { at: Date.now(), answer });
    return answer;
  }

  private useTitle(a: AgentRow, raw: string) {
    if (!a.autoTitle || a.cli === 'shell') return;
    const folder = path.basename(this.folderOf(a));
    const title = raw
      .replace(/^[^\p{L}\p{N}]*Action Required \| /u, '')
      .replace(/^[^\p{L}\p{N}"'(]+/u, '')
      .replace(` | ${folder}`, '')
      .replace(/(^| - )GitHub Copilot$/, '')
      .trim();
    if (
      title &&
      title !== folder &&
      title !== LABELS[a.cli] &&
      !/^[a-z]:\\|^\/|^(claude|codex|copilot|node)(\.exe)?$/i.test(title)
    ) {
      this.change(a.id, { title: title.slice(0, 200) });
    }
  }

  private folderOf(a: Agent): string {
    const w = this.workspaces.find((x) => x.id === a.workspaceId);
    if (!w) throw new Error('This workspace is gone.');
    return w.path;
  }

  private findPrograms() {
    this.programs.clear();
    for (const id of PROGRAMS) {
      const p = findProgram(id);
      if (p) this.programs.set(id, p);
    }
    this.programs.set('shell', shellProgram());
  }

  private async checkClis() {
    this.findPrograms();
    const one = async (id: CliId): Promise<CliInfo> => {
      const p = this.programs.get(id);
      const info: CliInfo = { id, label: LABELS[id], found: !!p, signedIn: null, version: null };
      if (!p || id === 'shell') return { ...info, signedIn: id === 'shell' ? true : null };
      const [version, signedIn] = await Promise.all([
        runProgram(p, ['--version']).then((r) => /\d+\.\d+\.\d+[\w+-]*/.exec(r.out)?.[0] ?? null),
        // Copilot has no command that tells us.
        id === 'claude' ? claudeSignedIn(p) : id === 'codex' ? codexSignedIn(p) : null,
      ]);
      return { ...info, version, signedIn };
    };
    this.clis = await Promise.all(([...PROGRAMS, 'shell'] as const).map(one));
    this.push();
  }

  private async startAgent(o: {
    workspaceId: string;
    cli: CliId;
    task: string;
    title: string;
    place: 'project' | 'worktree';
    branch: string;
  }): Promise<Agent> {
    const task = o.task.trim();
    const first = task.split('\n')[0]!.trim();
    const a: AgentRow = {
      id: crypto.randomUUID(),
      workspaceId: o.workspaceId,
      cli: o.cli,
      title: o.title.trim() || (first.length > 80 ? `${first.slice(0, 79)}…` : first) || LABELS[o.cli],
      status: 'starting',
      question: null,
      note: null,
      turnAt: null,
      turnMs: null,
      createdAt: Date.now(),
      session: null,
      resumable: false,
      bridge: null,
      autoTitle: !o.title.trim(),
      command: o.cli === 'shell' ? first : null,
    };
    const home = this.folderOf(a);
    if (o.place === 'worktree') await this.makeCopy(a, home, task, o.branch);
    this.agents.set(a.id, a);
    this.store.saveAgent(a);
    this.layout = showWorkspace(this.layout, a.workspaceId);
    this.saveLayout();
    if (a.cli !== 'shell') this.room.sent(a.id, task);
    await this.launch(a, task);
    return this.shown(a);
  }

  /** A new branch and worktree for the agent, with the files and the setup of `agenticpane.json`. */
  private async makeCopy(a: AgentRow, home: string, task: string, branch: string) {
    const top = await topOf(home);
    const config = readConfig(top);
    const made = await this.inRepo(top, () => makeWorktree({ project: home, task, branch, fallback: a.cli }));
    a.worktree = { folder: made.folder, branch: made.branch, base: made.base };
    a.setup = config.setup;
    // Known before the files are copied, so that a copy is never left behind unknown.
    const record: CopyRecord = { ...a.worktree, project: made.top, workspaceId: a.workspaceId, copied: [] };
    this.copies = [...this.copies, record];
    record.copied = copyFiles(made.top, made.folder, config.copy);
    this.store.set('worktrees', this.copies);
    this.places.set(a.id, { folder: made.folder, branch: made.branch, activity: null });
  }

  /** Where the agent's terminal starts: its copy, at the same place inside it as the workspace in the project. */
  private workOf(a: AgentRow): string {
    const home = this.folderOf(a);
    if (!a.worktree) return home;
    const top = gitRootOf(home);
    const inside = path.join(a.worktree.folder, top ? path.relative(top, home) : '');
    return fs.existsSync(inside) ? inside : a.worktree.folder;
  }

  private inRepo<T>(folder: string, f: () => Promise<T>): Promise<T> {
    const key = path.resolve(folder).toLowerCase();
    const next = (this.locks.get(key) ?? Promise.resolve()).catch(() => {}).then(f);
    this.locks.set(
      key,
      next.catch(() => {}),
    );
    return next;
  }

  /** Runs the setup command of a new copy in the agent's own terminal, so the user sees it. Gives its exit code. */
  private async runSetup(id: string, live: Live, command: string, cwd: string): Promise<number> {
    const sh = shellProgram();
    const name = path.basename(sh.file).toLowerCase();
    const say = `AgenticPane runs the setup of agenticpane.json: ${command}`;
    const args = /^(pwsh|powershell)/.test(name)
      ? [
          '-NoLogo',
          '-NoProfile',
          '-Command',
          `Write-Host '${say.replaceAll("'", "''")}'; ${command}; exit $LASTEXITCODE`,
        ]
      : /^cmd/.test(name)
        ? ['/d', '/c', command]
        : ['-c', `printf '%s\\n' '${say.replaceAll("'", "'\\''")}'; ${command}`];
    const end = new Promise<number>((r) => {
      live.onSetupEnd = r;
    });
    const term: CreateTerm = { id, file: sh.file, args: [...sh.first, ...args], cwd, env: { AGENTICPANE: '1' } };
    await this.host.call('create', term as unknown as Msg);
    return end;
  }

  private async launch(a: AgentRow, task: string) {
    const program = this.programs.get(a.cli);
    const cwd = this.workOf(a);
    this.change(a.id, { status: 'starting', question: null, note: null });
    const live = this.watch(a);
    try {
      if (!program) throw new Error(`${LABELS[a.cli]} is not installed on this computer.`);
      if (!fs.existsSync(cwd))
        throw new Error(a.worktree ? 'The copy of the project is gone.' : 'The project folder is gone.');
      if (a.setup) {
        const setup = a.setup;
        this.change(a.id, { setup: null });
        const code = await this.runSetup(a.id, live, setup, cwd);
        if (this.live.get(a.id) !== live) return;
        if (live.stopping) {
          this.ended(a.id, 'stopped', null);
          return;
        }
        if (code !== 0) {
          const again = a.cli === 'shell' ? 'Start again' : 'Resume';
          this.ended(
            a.id,
            'failed',
            `The setup command ended with code ${code}. Its output is above. ${again} starts it without the setup.`,
          );
          return;
        }
      }
      const term: CreateTerm = { id: a.id, file: program.file, args: program.first, cwd, env: { AGENTICPANE: '1' } };
      if (a.cli === 'claude') {
        const resume = a.resumable && !!a.session;
        if (!resume) this.change(a.id, { session: crypto.randomUUID(), resumable: false });
        const settingsFile = path.join(this.o.dataDir, `claude-${a.id}.json`);
        const url = `http://127.0.0.1:${this.hooks.port}/hook/${a.id}`;
        const line = claudeStatusLine({ node: this.runtime.node, program: this.runtime.statusLine, url, cwd });
        fs.writeFileSync(settingsFile, JSON.stringify(claudeHookSettings(url, line)), { mode: 0o600 });
        term.args = [...program.first, ...claudeLaunch({ sessionId: a.session!, resume, settingsFile, task })];
        term.env!.AGENTICPANE_HOOK_TOKEN = this.token('hook', a.id);
      } else if (a.cli === 'copilot') {
        if (!a.resumable || !a.session) this.change(a.id, { session: crypto.randomUUID(), resumable: false });
        const pluginDir = this.copilotDir(a.id);
        const plugin = copilotPlugin(`http://127.0.0.1:${this.hooks.port}/hook/${a.id}`, this.token('hook', a.id));
        fs.mkdirSync(pluginDir, { recursive: true, mode: 0o700 });
        for (const [name, content] of Object.entries(plugin)) {
          fs.writeFileSync(path.join(pluginDir, name), JSON.stringify(content), { mode: 0o600 });
        }
        term.args = [...program.first, ...copilotLaunch({ sessionId: a.session!, pluginDir, task })];
        Object.assign(term.env!, COPILOT_ENV);
      } else if (a.cli === 'codex') {
        this.change(a.id, { bridge: crypto.randomBytes(6).toString('hex') });
        const config: BridgeConfig = {
          program,
          cwd,
          pipe: this.bridgePlace(a),
          secret: this.token('bridge', a.id),
          token: this.token('codex', a.id),
        };
        await this.host.call('sidecar', {
          id: a.id,
          spec: {
            file: this.runtime.node,
            args: [this.runtime.codexBridge],
            cwd,
            env: { AGENTICPANE_BRIDGE: JSON.stringify(config), ...this.runtime.env },
          },
        });
        const port = await this.joinBridge(a);
        const resume = a.resumable ? a.session : null;
        term.args = [...program.first, ...codexArgs({ port, resume, task })];
        term.env!.AGENTICPANE_CODEX_TOKEN = config.token;
      }
      await this.host.call('create', term as unknown as Msg);
      // The command is typed into the shell. So the shell stays when the command ends, and knows the user's own names.
      if (a.cli === 'shell' && a.command) void this.typeWhenReady(a.id, a.command);
    } catch (e) {
      await this.host.call('kill', { id: a.id }).catch(() => {});
      this.ended(a.id, 'failed', e instanceof Error ? e.message : String(e));
    }
  }

  /** Windows mixes up the text when we type while the shell still starts, or while the pane gets its size. */
  private async typeWhenReady(id: string, command: string) {
    const live = this.live.get(id);
    const begin = Date.now();
    const since = (t: number) => Date.now() - t;
    const ready = () =>
      live!.printedAt > 0 &&
      since(Math.max(live!.printedAt, live!.sizedAt)) > 600 &&
      // Nobody may be looking at it. Then it never gets a size.
      (live!.sizedAt > 0 || since(begin) > 1500);
    while (this.live.get(id) === live && !ready() && since(begin) < 5000) await sleep(50);
    if (this.live.get(id) === live) await this.host.call('write', { id, data: `${command}\r` }).catch(this.o.log);
  }

  private copilotDir(id: string) {
    return path.join(this.o.dataDir, `copilot-${id}`);
  }

  private bridgePlace(a: AgentRow) {
    return pipePath(this.o.dataDir, `codex-${a.bridge}`);
  }

  private async joinBridge(a: AgentRow): Promise<number> {
    const live = this.live.get(a.id)!;
    const c = await connectOrStart(this.bridgePlace(a), this.token('bridge', a.id), () => {}, 25_000).catch(() => {
      throw new Error('Codex did not start its local server.');
    });
    if (this.live.get(a.id) !== live) {
      c.close();
      throw new Error('This agent was stopped.');
    }
    live.bridge = c;
    const use = (s: BridgeEvent | BridgeSaid) => {
      if (s.ev === 'said') {
        if (s.kind === 'you') this.room.heard(a.id, s.text);
        else this.room.add(a.id, 'agent', s.text);
        return;
      }
      if (s.threadId) this.change(a.id, { session: s.threadId });
      if (s.status === 'working' || s.status === 'done') this.change(a.id, { resumable: true });
      this.tell(a.id, { status: s.status, question: s.question, helpers: s.helpers });
      // The same path as the hooks of Claude Code: where Codex works, and what it does.
      if (s.step) this.learn(a.id, s.step);
    };
    c.on('event', use);
    const { port, state } = await c.call<{ port: number; state: BridgeEvent }>('hello');
    use(state);
    return port;
  }

  private ended(id: string, status: 'stopped' | 'failed', note: string | null) {
    const live = this.live.get(id);
    this.live.delete(id);
    live?.tracker?.stop();
    live?.bridge?.close();
    if (live?.quiet) clearTimeout(live.quiet);
    fs.rmSync(path.join(this.o.dataDir, `claude-${id}.json`), { force: true });
    fs.rmSync(this.copilotDir(id), { recursive: true, force: true });
    this.change(id, { status, note, question: null });
    if (status === 'failed') this.room.add(id, 'note', note ?? 'It ended.');
  }

  /** Ask politely first, so that the CLI can save its work. */
  private async stopAgent(id: string) {
    const a = this.agents.get(id);
    const live = this.live.get(id);
    if (!a || !live) return;
    live.stopping = true;
    // The user can resume it while we still wait. Then this is a new run, and it is not ours to stop.
    const alive = () => this.live.get(id) === live;
    if (a.cli !== 'shell') {
      for (let i = 0; i < 3 && alive(); i++) {
        await this.host.call('write', { id, data: '\x03' }).catch(() => {});
        await sleep(400);
      }
      for (let i = 0; i < 20 && alive(); i++) await sleep(100);
    }
    if (!alive()) return;
    await this.host.call('kill', { id }).catch(() => {});
    for (let i = 0; i < 30 && alive(); i++) await sleep(100);
    if (alive()) this.ended(id, 'stopped', null);
  }

  /** Stops it and starts it again in the same conversation, for example so that it loads new tools. */
  private async restartAgent(a: AgentRow) {
    if (this.restarting.has(a.id)) return;
    this.restarting.add(a.id);
    try {
      await this.stopAgent(a.id);
      if (this.agents.get(a.id) === a && !isRunning(a.status)) await this.launch(a, '');
    } finally {
      this.restarting.delete(a.id);
    }
  }

  // ---------- layout

  private applyLayout(c: LayoutChange) {
    const l = this.layout;
    const known = !('workspaceId' in c) || this.workspaces.some((w) => w.id === c.workspaceId);
    if (!known) throw new Error('This workspace is gone.');
    switch (c.kind) {
      case 'show':
        this.layout = showWorkspace(l, c.workspaceId);
        break;
      case 'move':
        this.layout = moveToWindow(l, c.workspaceId, c.windowId, c.index);
        break;
      case 'tearOff':
        this.layout = tearOff(l, c.workspaceId, c.windowId, c.bounds);
        break;
      case 'split':
        this.layout = splitWith(l, c.workspaceId, c.windowId, c.side);
        break;
      case 'unsplit':
        this.layout = unsplit(l, c.windowId);
        break;
      case 'closeWindow':
        this.layout = closeWindow(l, c.windowId);
        break;
      case 'closeTab':
        this.layout = closeTab(l, c.workspaceId);
        break;
      case 'bounds':
        this.layout = setBounds(l, c.windowId, c.bounds);
        break;
      case 'panes':
        this.layout = setPanes(l, c.workspaceId, c.panes);
        break;
    }
    this.saveLayout();
  }

  private saveLayout() {
    this.store.set('layout', this.layout);
    this.push();
  }

  // ---------- views

  private shown({
    session: _s,
    resumable: _r,
    autoTitle: _t,
    bridge: _b,
    command: _c,
    setup: _u,
    ...a
  }: AgentRow): Agent {
    const p = this.places.get(a.id);
    const w = this.workspaces.find((x) => x.id === a.workspaceId);
    const own = a.worktree ?? null;
    return {
      ...a,
      worktree: own,
      // An agent in its own copy that looks at the project folder for a moment still works in its copy.
      folder: p?.folder ?? own?.folder ?? null,
      branch: p?.folder ? p.branch : own ? branchOf(own.folder) : (w?.branch ?? null),
      activity: a.status === 'working' ? (p?.activity ?? null) : null,
      helpers: a.cli === 'claude' || a.cli === 'codex' ? this.helpersOf(a) : null,
    };
  }

  private helpersOf(a: Pick<Agent, 'id' | 'cli' | 'status'>): number | null {
    const live = isRunning(a.status) ? this.live.get(a.id) : null;
    // A Codex from before an update of the app has an older bridge, which does not count.
    return live ? (live.told.helpers ?? (a.cli === 'codex' && live.bridge ? null : 0)) : 0;
  }

  private state(): AppState {
    return {
      version: this.o.version,
      workspaces: this.workspaces,
      agents: [...this.agents.values()].map((a) => this.shown(a)),
      layout: this.layout,
      clis: this.clis,
      machines: [{ id: 'here', name: os.hostname(), here: true, ...(this.kind && { kind: this.kind }) }],
    };
  }

  /** Many small changes in one moment become one message. */
  private push() {
    this.pushTimer ??= setTimeout(() => {
      this.pushTimer = null;
      const m = { ev: 'state', state: this.state() };
      for (const p of this.everyView()) p.send(m);
      // The id of the question: the same agent can ask again at once.
      const asks = m.state.agents.filter((a) => a.status === 'needs' && a.cli !== 'shell');
      this.remote?.waiting(asks.map((a) => `${a.id} ${a.question?.id ?? ''}`));
    }, 10);
  }

  /** Each view has its own line to the terminal host. A slow view then slows down only itself. */
  /** The windows of the desktop app, and the browsers through the link to the web. */
  private everyView(): View[] {
    return [...this.server.peers, ...(this.remote?.views ?? [])];
  }

  /** Keeps a pasted picture as a file for a week, and gives its path. */
  private keepImage(type: string, data: string): string {
    const dir = path.join(this.o.dataDir, 'pastes');
    fs.mkdirSync(dir, { recursive: true });
    const old = Date.now() - 7 * 24 * 3600_000;
    for (const f of fs.readdirSync(dir))
      try {
        if (fs.statSync(path.join(dir, f)).mtimeMs < old) fs.rmSync(path.join(dir, f));
      } catch {
        // Another program uses it. It goes next time.
      }
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length === 0) throw new Error('The picture is empty.');
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[type] ?? 'png';
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const file = path.join(dir, `pasted-${stamp}-${crypto.randomBytes(3).toString('hex')}.${ext}`);
    fs.writeFileSync(file, bytes);
    return file;
  }

  /** Per terminal: the size that the computer's own window asked for last. */
  /** What the last size change asked for. */
  private lastSize = new Map<string, string>();
  /** The size of each terminal that a view has on its screen, as the terminal host told it. */
  private shownSize = new Map<Client, Map<string, string>>();
  private ownSize = new Map<string, { cols: number; rows: number }>();
  /** The browser that gave a terminal its size now. Not there: the computer's own window did. */
  private sizedBy = new Map<string, RemoteView>();
  private sizers = new WeakSet<RemoteView>();

  private lineFor(peer: View): Promise<Client> {
    const old = this.views.get(peer);
    if (old) return old;
    const line = Client.connect(this.hostPlace(), this.secret).then((c) => {
      const sizes = new Map<string, string>();
      this.shownSize.set(c, sizes);
      c.once('close', () => this.shownSize.delete(c));
      c.on('event', (m: Msg) => {
        if (m.ev === 'term.size' || m.ev === 'term.snapshot') sizes.set(m.id, `${m.cols}x${m.rows}`);
        if (peer.send(m)) return;
        c.sock.pause();
        peer.sock.once('drain', () => c.sock.resume());
      });
      if (peer.sock.destroyed) c.close();
      return c;
    });
    this.views.set(peer, line);
    peer.once('close', () => {
      this.views.delete(peer);
      line.then((c) => c.close()).catch(() => {});
    });
    return line;
  }

  private agent(id: string): AgentRow {
    const a = this.agents.get(id);
    if (!a) throw new Error('This agent is gone.');
    return a;
  }

  async handle(op: string, raw: Msg, peer: View): Promise<unknown> {
    if (!Object.hasOwn(OPS, op)) throw new Error(`The daemon does not know "${op}".`);
    // The link checked it already. A second check here costs nothing.
    if (peer instanceof RemoteView && !peer.may(op)) throw new Error('This browser is not allowed to do that.');
    const parsed = OPS[op as OpName].safeParse(raw);
    if (!parsed.success) throw new Error(`The message "${op}" is not right: ${parsed.error.issues[0]?.message}`);
    // biome-ignore lint/suspicious/noExplicitAny: checked one line above
    const a = parsed.data as any;
    // Starting a shell runs any command, so that needs the right to type too.
    if (peer instanceof RemoteView && !peer.may('term.write')) {
      const again = op === 'agent.resume' || op === 'agent.restart';
      if ((op === 'agent.start' && a.cli === 'shell') || (again && this.agent(a.id).cli === 'shell'))
        throw new Error('This browser is not allowed to do that.');
    }
    // A repository can bring a setup command and hooks, which run when an agent starts in it. So that is typing too.
    if (op === 'project.add' && a.how === 'clone' && peer instanceof RemoteView && !peer.may('term.write'))
      throw new Error('To copy a repository, this browser needs the right to type too.');
    // The browser gives a path of its own here, and an agent that starts there runs the hooks of that folder.
    if (op === 'project.folder' && peer instanceof RemoteView && !peer.may('term.write'))
      throw new Error('To change the folder, this browser needs the right to type too.');
    switch (op as OpName) {
      case 'state':
        return this.state();
      case 'workspace.add':
        return this.addWorkspace(a.path);
      case 'project.places':
        return this.projectPlaces();
      case 'project.add': {
        const { places, folders } = this.projectPlaces();
        const isOne = (list: string[], p: string) => {
          const found = list.find((x) => samePath(x, p));
          if (!found) throw new Error('This computer does not offer this folder.');
          return found;
        };
        if (a.how === 'folder') return this.addWorkspace(isOne(folders, a.folder));
        const place = isOne(places, a.place);
        return this.addWorkspace(
          a.how === 'new' ? await makeProject(place, a.name) : await cloneProject(place, a.address, a.name),
        );
      }
      case 'project.edit':
        return this.editProject(a);
      case 'project.image': {
        const i = this.store.get<ProjectImage & { hash: string }>(imageKey(a.id));
        return i && { type: i.type, data: i.data };
      }
      case 'project.folder':
        return this.moveProject(this.workspace(a.id), a.folder);
      case 'workspace.branches': {
        const w = this.workspaces.find((x) => x.id === a.id);
        if (!w) return [];
        const mine = [...this.agents.values()].filter((x) => x.workspaceId === w.id);
        const folder = mine
          .map((x) => this.places.get(x.id)?.folder)
          .find((f) => f && a.folder && samePath(f, a.folder));
        return branchesOf(folder ?? w.path);
      }
      case 'folder.status':
        return this.folderStatus(a.folder);
      case 'workspace.move': {
        const from = this.workspaces.findIndex((w) => w.id === a.id);
        if (from < 0) throw new Error('This workspace is gone.');
        const next = [...this.workspaces];
        const [w] = next.splice(from, 1);
        next.splice(a.index > from ? a.index - 1 : a.index, 0, w!);
        this.workspaces = next;
        this.store.orderWorkspaces(next.map((x) => x.id));
        this.push();
        return null;
      }
      case 'workspace.remove': {
        const mine = [...this.agents.values()].filter((x) => x.workspaceId === a.id);
        if (mine.some((x) => isRunning(x.status))) throw new Error('Stop the agents in this workspace first.');
        for (const x of mine) await this.removeAgent(x.id);
        this.store.removeWorkspace(a.id);
        this.workspaces = this.workspaces.filter((w) => w.id !== a.id);
        this.layout = forgetWorkspace(this.layout, a.id);
        this.saveLayout();
        return null;
      }
      case 'agent.start':
        return this.startAgent(a);
      case 'agent.stop':
        await this.stopAgent(this.agent(a.id).id);
        return null;
      case 'agent.resume': {
        const row = this.agent(a.id);
        if (isRunning(row.status)) return null;
        await this.launch(row, '');
        return null;
      }
      case 'agent.restart':
        await this.restartAgent(this.agent(a.id));
        return null;
      case 'agent.remove':
        this.agent(a.id);
        await this.removeAgent(a.id);
        return null;
      case 'agent.rename':
        this.agent(a.id);
        this.change(a.id, { title: a.title.trim(), autoTitle: false });
        return null;
      case 'agent.answer': {
        const row = this.agent(a.id);
        const live = this.live.get(row.id);
        const q = row.question;
        if (q && q.id !== a.questionId) throw new Error('This question is already closed.');
        const said = () => {
          if (q)
            this.room.add(row.id, 'answer', `${a.yes ? 'Yes' : 'No'}: ${q.title}${q.detail ? `\n${q.detail}` : ''}`);
        };
        if (a.questionId === 'trust') {
          await this.answerTrust(row.id, a.yes);
          said();
          return null;
        }
        const ok = live?.tracker
          ? live.tracker.answer(a.questionId, a.yes)
          : await live?.bridge?.call('answer', { questionId: a.questionId, yes: a.yes });
        if (!ok) throw new Error('This question is already closed.');
        said();
        return null;
      }
      case 'layout.apply':
        this.applyLayout(a.change);
        return null;
      case 'review.files':
        return this.review(this.agent(a.id));
      case 'review.file': {
        const row = this.agent(a.id);
        const at = this.reviewPlace(row);
        const f = (await changedFiles(at.folder, at.base, at.skip)).find((x) => x.path === a.path);
        if (!f) throw new Error('This file has no changes now.');
        return fileDiff(at.folder, at.base, f);
      }
      case 'worktree.plan':
        return landPlan(this.copyOf(this.agent(a.id)));
      case 'worktree.land': {
        const row = this.agent(a.id);
        const r = this.copyOf(row);
        const done = await this.inRepo(r.project, () => land(r, { commit: a.commit, message: row.title }));
        this.readBranches();
        return done;
      }
      case 'worktree.pr': {
        const row = this.agent(a.id);
        const r = this.copyOf(row);
        return this.inRepo(r.project, () => pullRequest(r, { commit: a.commit, message: row.title }));
      }
      case 'worktree.check': {
        const r = this.copyAt(a.folder);
        return checkCopy(r, this.ownerOf(r)?.id ?? null);
      }
      case 'worktree.remove':
        await this.removeWorktree(a.folder, a.force);
        return null;
      case 'worktree.leftovers':
        return this.leftovers();
      case 'clis.check':
        await this.checkClis();
        return null;
      case 'usage.read':
        return this.usage.read(a);
      case 'usage.agents': {
        const mine = [...this.agents.values()].filter((x) => x.session);
        const tokens = await this.usage.sessions(mine.map((x) => x.session!));
        return Object.fromEntries(mine.flatMap((x) => (tokens[x.session!] ? [[x.id, tokens[x.session!]]] : [])));
      }
      case 'term.attach':
        await (await this.lineFor(peer)).call('attach', { id: a.id });
        return null;
      case 'term.detach':
        {
          const line = await this.lineFor(peer);
          this.shownSize.get(line)?.delete(a.id);
          await line.call('detach', { id: a.id });
        }
        return null;
      case 'room.read':
        return this.room.read(a.after);
      case 'agent.say': {
        const free = (words: string) => {
          const { status } = this.agent(a.id);
          if (!isRunning(status)) throw new Error('This agent is not running.');
          // Until it is ready, the words get lost, and Enter could answer a question about the folder.
          if (status === 'starting') throw new Error('It is not ready yet. Try again in a moment.');
          if (status === 'needs') throw new Error(words);
        };
        free('It asks something. Answer that first.');
        // Text with more lines goes as a paste, so that a new line does not send the first part.
        const text = a.text.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '');
        const data = text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text;
        await this.host.call('write', { id: a.id, data });
        await sleep(150);
        // Enter would say yes to a question that came up just now.
        free('It asked something just now, so your message was not sent. It may still be in its text box.');
        // Before Enter, because the CLI repeats the words to us at once.
        this.room.sent(a.id, text);
        await this.host.call('write', { id: a.id, data: '\r' });
        return null;
      }
      case 'term.write':
      case 'term.scroll':
        await this.host.call('write', { id: a.id, data: a.data });
        return null;
      case 'term.image':
        return { path: this.keepImage(a.type, a.data) };
      case 'term.resize':
        // The size of the computer's own window, to give back when a browser is done (term.release).
        if (peer instanceof RemoteView) this.takeSize(a.id, peer);
        else {
          this.ownSize.set(a.id, { cols: a.cols, rows: a.rows });
          this.sizedBy.delete(a.id);
        }
        // The app's own window changes its size before it asks. A browser waits to hear it.
        await this.setSize(a.id, a, peer instanceof RemoteView ? null : peer);
        return null;
      case 'term.release':
        if (peer instanceof RemoteView) await this.giveSizeBack(a.id, peer);
        return null;
      case 'shutdown':
        await this.quit(a.stopAgents);
        return null;
      case 'remote.status':
        return this.remote.status();
      case 'remote.signIn':
        return this.remote.startSignIn(a.server);
      case 'remote.cancelSignIn':
        this.remote.cancelSignIn();
        return null;
      case 'remote.signOut':
        await this.remote.signOut();
        return null;
      case 'remote.enable':
        this.remote.setEnabled(a.on);
        return null;
      case 'remote.awake':
        this.remote.setAwake(a.on);
        return null;
      case 'remote.allow':
        this.remote.allow(a.id, a.rights);
        return null;
      case 'remote.deny':
        this.remote.deny(a.id);
        return null;
      case 'remote.rights':
        this.remote.setRights(a.key, a.rights);
        return null;
      case 'remote.forget':
        this.remote.forget(a.key);
        return null;
    }
  }

  private takeSize(id: string, view: RemoteView) {
    this.sizedBy.set(id, view);
    if (this.sizers.has(view)) return;
    this.sizers.add(view);
    // The line can break before the browser says that it is done, and it can lose the right to say it.
    const all = () => {
      for (const [x, v] of [...this.sizedBy]) if (v === view) this.giveSizeBack(x, view).catch(() => {});
    };
    view.once('close', all);
    view.on('rights', () => view.may('term.resize') || all());
  }

  /** The computer's window gets its own size back, unless another screen took the terminal after this browser. */
  private async giveSizeBack(id: string, view: RemoteView) {
    if (this.sizedBy.get(id) !== view) return;
    this.sizedBy.delete(id);
    const own = this.ownSize.get(id);
    if (!own) return;
    await this.setSize(id, own, null);
  }

  /**
   * The terminal host goes on through updates, for as long as an agent runs. One from before 22 December 2026 does not
   * tell the views about a new size, and they then draw lines of the new size on a screen of the old one. So a view
   * that did not hear it gets a new picture of the screen.
   */
  private async setSize(id: string, to: { cols: number; rows: number }, knows: View | null) {
    await this.host.call('resize', { id, cols: to.cols, rows: to.rows });
    const live = this.live.get(id);
    if (live) live.sizedAt = Date.now();
    const size = `${to.cols}x${to.rows}`;
    const own = knows && (await this.views.get(knows));
    if (own) this.shownSize.get(own)?.set(id, size);
    this.lastSize.set(id, size);
    setTimeout(() => {
      // A newer size has its own look.
      if (this.lastSize.get(id) !== size || !isRunning(this.agents.get(id)?.status ?? 'stopped')) return;
      for (const [line, sizes] of this.shownSize)
        if (sizes.has(id) && sizes.get(id) !== size) line.call('attach', { id }).catch(() => {});
    }, HEARD_MS).unref();
  }

  private projectPlaces() {
    // Tests use another home folder.
    return offer(
      this.workspaces.map((w) => w.path),
      process.env.AGENTICPANE_USAGE_HOME ?? os.homedir(),
    );
  }

  private workspace(id: string): Workspace {
    const w = this.workspaces.find((x) => x.id === id);
    if (!w) throw new Error('This project is gone.');
    return w;
  }

  private changeWorkspace(id: string, p: Partial<Workspace>): Workspace {
    const next = { ...this.workspace(id), ...p };
    this.workspaces = this.workspaces.map((w) => (w.id === id ? next : w));
    this.store.changeWorkspace(next);
    this.push();
    return next;
  }

  private editProject(a: { id: string; name: string; look: Omit<ProjectLook, 'image'>; image?: ProjectImage }) {
    const w = this.workspace(a.id);
    let image = w.look?.image ?? null;
    if (a.image) {
      image = crypto.createHash('sha256').update(a.image.type).update(a.image.data).digest('hex').slice(0, 16);
      this.store.set(imageKey(w.id), { ...a.image, hash: image });
    }
    return this.changeWorkspace(w.id, { name: a.name, look: { ...a.look, image } });
  }

  /** The person moved the folder. Agents at work stay where they are; the next ones start in the new folder. */
  private async moveProject(w: Workspace, given: string): Promise<Workspace> {
    const home = process.env.AGENTICPANE_USAGE_HOME ?? os.homedir();
    const full = given.replace(/^~(?=$|[\\/])/, () => home);
    if (!path.isAbsolute(full)) throw new Error('Write the whole path of the folder.');
    if (!fs.statSync(full, { throwIfNoEntry: false })?.isDirectory())
      throw new Error(`There is no folder ${full} on this computer. Move or rename the folder first.`);
    const real = fs.realpathSync.native(full);
    if (samePath(real, w.path)) return w;
    const other = this.workspaces.find((x) => x.id !== w.id && samePath(x.path, real));
    if (other) throw new Error(`"${other.name}" already uses this folder.`);
    if (this.copies.some((c) => samePath(c.folder, real))) throw new Error('This folder is the copy of an agent.');
    const mine = this.copies.filter((c) => c.workspaceId === w.id);
    if (mine.length) {
      const top = await topOf(real);
      const folders = await this.inRepo(top, () => followProject(top, mine));
      for (const [i, c] of mine.entries()) {
        const folder = folders[i];
        if (!folder) continue;
        const owner = this.ownerOf(c);
        c.project = top;
        if (samePath(c.folder, folder)) continue;
        c.folder = folder;
        if (!owner?.worktree) continue;
        const place = this.places.get(owner.id);
        this.places.set(owner.id, { folder, branch: branchOf(folder), activity: place?.activity ?? null });
        this.change(owner.id, { worktree: { ...owner.worktree, folder } });
      }
      this.store.set('worktrees', this.copies);
    }
    return this.changeWorkspace(w.id, { path: real, branch: branchOf(real) });
  }

  private addWorkspace(given: string): Workspace {
    const full = path.resolve(given);
    if (!fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()) throw new Error('This is not a folder.');
    const real = fs.realpathSync.native(full);
    const same = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
    let w = this.workspaces.find((x) => same(x.path) === same(real));
    if (!w) {
      w = { id: crypto.randomUUID(), name: path.basename(real) || real, path: real, branch: branchOf(real) };
      this.store.saveWorkspace(w);
      this.workspaces = [...this.workspaces, w];
    }
    this.layout = showWorkspace(this.layout, w.id);
    this.saveLayout();
    return w;
  }

  // ---------- copies of the project

  /** The folder to compare, and with what. A copy compares with its base branch, a project with its last commit. */
  private reviewPlace(row: AgentRow) {
    const shown = this.shown(row);
    const home = this.folderOf(row);
    const folder = shown.folder ?? gitRootOf(home) ?? home;
    const own = row.worktree && samePath(folder, row.worktree.folder) ? row.worktree : null;
    const skip = this.copies.find((c) => samePath(c.folder, folder))?.copied ?? [];
    return { folder, base: own?.base ?? 'HEAD', skip };
  }

  private async review(row: AgentRow): Promise<Review> {
    const at = this.reviewPlace(row);
    const files = await changedFiles(at.folder, at.base, at.skip);
    const mine = new Set(files.map((f) => f.path));
    const overlaps = new Map<string, Overlap>();
    const others = [...this.agents.values()].filter((x) => x.id !== row.id && x.workspaceId === row.workspaceId);
    await Promise.all(
      others.map(async (x) => {
        const there = this.reviewPlace(x);
        // Agents in one folder share their changes. That is no overlap.
        if (samePath(there.folder, at.folder)) return;
        const theirs = await changedFiles(there.folder, there.base, there.skip).catch(() => []);
        for (const f of theirs) {
          if (!mine.has(f.path)) continue;
          const o = overlaps.get(f.path) ?? { path: f.path, agents: [] };
          o.agents.push({ id: x.id, title: x.title, branch: this.shown(x).branch ?? null });
          overlaps.set(f.path, o);
        }
      }),
    );
    return {
      folder: at.folder,
      base: at.base,
      files: files.map(({ untracked: _u, ...f }) => f),
      overlaps: [...overlaps.values()].sort((x, y) => x.path.localeCompare(y.path)),
    };
  }

  private ownerOf(r: CopyRecord) {
    return [...this.agents.values()].find((x) => x.worktree && samePath(x.worktree.folder, r.folder));
  }

  /** Only a copy that AgenticPane made. */
  private copyAt(folder: string): CopyRecord {
    const r = this.copies.find((c) => samePath(c.folder, folder));
    if (!r) throw new Error('AgenticPane did not make this copy, so it does not change it.');
    return r;
  }

  private copyOf(row: AgentRow): CopyRecord {
    if (!row.worktree) throw new Error('This agent works in the project, not in its own copy.');
    return this.copyAt(row.worktree.folder);
  }

  /** Stops its agent, closes its pane, and deletes the folder and the branch. */
  private async removeWorktree(folder: string, force: boolean) {
    const r = this.copyAt(folder);
    const owner = this.ownerOf(r);
    const c = await checkCopy(r, owner?.id ?? null);
    if ((c.uncommitted.length > 0 || c.unlanded > 0) && !force)
      throw new Error('This copy has work that is not saved anywhere else. Say first that you want to lose it.');
    if (owner) await this.removeAgent(owner.id);
    await this.inRepo(r.project, async () => {
      // Windows keeps a file locked for a moment after the program that used it ends.
      for (let i = 0; ; i++) {
        try {
          return await removeCopy(r);
        } catch (e) {
          if (i >= 5) throw e;
          await sleep(600);
        }
      }
    });
    this.copies = this.copies.filter((x) => x !== r);
    this.store.set('worktrees', this.copies);
    this.push();
  }

  /** Copies whose agent is gone. A copy whose folder and branch are both gone is forgotten. */
  private async leftovers() {
    const out = [];
    for (const r of this.copies) {
      if (this.ownerOf(r)) continue;
      const c = await checkCopy(r, null);
      if (c.folderExists || c.branchExists) out.push(c);
      else {
        this.copies = this.copies.filter((x) => x !== r);
        this.store.set('worktrees', this.copies);
      }
    }
    return out;
  }

  private async removeAgent(id: string) {
    await this.stopAgent(id);
    await this.host.call('remove', { id }).catch(() => {});
    this.agents.delete(id);
    this.store.removeAgent(id);
    this.room.forget(id);
    this.push();
  }

  // ---------- the end

  private quitWhenAlone() {
    // With the link to the web on, a browser may want to start an agent at any time.
    const used =
      this.server.peers.size > 0 || this.remote.wanted || [...this.agents.values()].some((a) => isRunning(a.status));
    if (used) this.aloneSince = Date.now();
    else if (Date.now() - this.aloneSince > ALONE_MS) void this.quit(true);
  }

  async quit(stopAgents: boolean) {
    if (this.quitting) return;
    if (stopAgents) await Promise.all([...this.live.keys()].map((id) => this.stopAgent(id)));
    this.quitting = true;
    this.remote.stop();
    for (const t of this.timers) clearInterval(t);
    if (stopAgents) await this.host.call('quit').catch(() => {});
    this.hooks.close();
    setTimeout(() => {
      this.server.close();
      this.host.close();
      for (const l of this.live.values()) {
        l.tracker?.stop();
        l.bridge?.close();
        if (l.quiet) clearTimeout(l.quiet);
      }
      if (this.pushTimer) clearTimeout(this.pushTimer);
      this.store.close();
      this.o.onQuit();
    }, 50); // time for the answer to reach the one who asked
  }
}

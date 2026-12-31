import { z } from 'zod';
import type { Layout } from './layout.ts';
import {
  type Agent,
  type Branch,
  CLI_IDS,
  type CliInfo,
  type CopyCheck,
  type FileDiff,
  type FolderStatus,
  type LandPlan,
  type Machine,
  type ProjectImage,
  type ProjectPlaces,
  type RemoteStatus,
  type Review,
  type RoomItem,
  type RoomPage,
  type TokenCount,
  type UsageReport,
  WHEEL_ONLY,
  type Workspace,
} from './model.ts';

const id = z.string().min(1).max(100);
const rect = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  maximized: z.boolean().optional(),
});
const cells = z.number().int().min(2).max(1000);
const remoteRights = z.object({
  see: z.boolean(),
  answer: z.boolean(),
  type: z.boolean(),
  start: z.boolean(),
  stop: z.boolean(),
  manage: z.boolean(),
});

/** All that a view may ask of the daemon. Every message is checked against this before it is used. */
export const OPS = {
  state: z.object({}),
  'workspace.add': z.object({ path: z.string().min(1).max(4000) }),
  'workspace.remove': z.object({ id }),
  /** Where a new project can go. */
  'project.places': z.object({}),
  /** A new project, also from a browser. `place` and `folder` must be some that `project.places` gave. */
  'project.add': z.discriminatedUnion('how', [
    z.object({ how: z.literal('new'), place: z.string().max(4096), name: z.string().min(1).max(100) }),
    z.object({
      how: z.literal('clone'),
      place: z.string().max(4096),
      address: z.string().min(1).max(2000),
      name: z.string().max(100).default(''),
    }),
    z.object({ how: z.literal('folder'), folder: z.string().max(4096) }),
  ]),
  /** The name and the look. Without `image` the picture stays as it is. */
  'project.edit': z.object({
    id,
    name: z.string().trim().min(1).max(60),
    look: z.object({
      color: z.string().regex(/^#[0-9a-f]{6}$/i),
      pattern: z.number().int().min(0).max(7),
      kind: z.enum(['letters', 'icon', 'image']),
      text: z.string().max(4),
      icon: z.string().regex(/^[a-z-]{0,20}$/),
    }),
    image: z
      .object({
        type: z.enum(['image/png', 'image/jpeg', 'image/webp']),
        data: z.base64().min(1).max(200_000),
      })
      .optional(),
  }),
  'project.image': z.object({ id }),
  /** The person moved or renamed the folder of a project. This moves no files. */
  'project.folder': z.object({ id, folder: z.string().trim().min(1).max(4096) }),
  /** Another place in the list. The index is the place before which it lands, counted with itself still there. */
  'workspace.move': z.object({ id, index: z.number().int().min(0) }),
  'workspace.branches': z.object({ id, folder: z.string().max(4096).optional() }),
  /** Only for the folder of a workspace or of an agent. */
  'folder.status': z.object({ folder: z.string().max(4096) }),
  'agent.start': z.object({
    workspaceId: id,
    cli: z.enum(CLI_IDS),
    task: z.string().max(20_000).default(''),
    title: z.string().max(200).default(''),
    /** `worktree`: in its own copy of the project, on a new branch. */
    place: z.enum(['project', 'worktree']).default('project'),
    /** The new branch. Empty: AgenticPane makes one from the task. */
    branch: z.string().max(200).default(''),
  }),
  'agent.stop': z.object({ id }),
  'agent.resume': z.object({ id }),
  'agent.restart': z.object({ id }),
  'agent.remove': z.object({ id }),
  'agent.rename': z.object({ id, title: z.string().min(1).max(200) }),
  'agent.answer': z.object({ id, questionId: z.string(), yes: z.boolean() }),
  /** A message for the agent, and Enter. Refused while it asks something, so that the words cannot answer that. */
  'agent.say': z.object({ id, text: z.string().min(1).max(100_000) }),
  /** The newest messages with a higher number than `after`. New ones also come as an event. */
  'room.read': z.object({ after: z.number().int().min(0).default(0) }),
  'layout.apply': z.object({
    change: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('show'), workspaceId: id }),
      z.object({ kind: z.literal('move'), workspaceId: id, windowId: id, index: z.number().int().optional() }),
      z.object({ kind: z.literal('tearOff'), workspaceId: id, windowId: id, bounds: rect }),
      z.object({ kind: z.literal('split'), workspaceId: id, windowId: id, side: z.enum(['left', 'right']) }),
      z.object({ kind: z.literal('unsplit'), windowId: id }),
      z.object({ kind: z.literal('closeWindow'), windowId: id }),
      z.object({ kind: z.literal('closeTab'), workspaceId: id }),
      z.object({ kind: z.literal('bounds'), windowId: id, bounds: rect }),
      z.object({ kind: z.literal('panes'), workspaceId: id, panes: z.unknown() }),
    ]),
  }),
  /** What an agent changed in its folder, compared with the start of its branch. Read only. */
  'review.files': z.object({ id }),
  /** One file of `review.files`. */
  'review.file': z.object({ id, path: z.string().min(1).max(4096) }),
  /** What landing the copy of an agent would do. */
  'worktree.plan': z.object({ id }),
  /** Joins the branch of the copy into its base branch, in the project folder. `commit` commits what is not committed first. */
  'worktree.land': z.object({ id, commit: z.boolean().default(false) }),
  /** Pushes the branch and makes a pull request with `gh`. */
  'worktree.pr': z.object({ id, commit: z.boolean().default(false) }),
  /** Only for a copy that AgenticPane made. */
  'worktree.check': z.object({ folder: z.string().min(1).max(4096) }),
  /** Stops its agent, then deletes the copy and its branch. `force` also when work would be lost. */
  'worktree.remove': z.object({ folder: z.string().min(1).max(4096), force: z.boolean().default(false) }),
  /** Copies that AgenticPane made, whose agent is gone. */
  'worktree.leftovers': z.object({}),
  'clis.check': z.object({}),
  'term.attach': z.object({ id }),
  'term.detach': z.object({ id }),
  'term.write': z.object({ id, data: z.string().max(5_000_000) }),
  /**
   * A pasted or dropped picture. The computer keeps it as a file and gives back its path, which the terminal pastes:
   * the agents take a picture by its path. It also works from a browser, whose clipboard is not on the computer.
   */
  'term.image': z.object({
    id,
    type: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
    /** Base64. About 10 MB of picture. */
    data: z.string().min(1).max(14_000_000),
  }),
  'term.resize': z.object({ id, cols: cells, rows: cells }),
  /** A browser is done with the size that it set: the terminal gets the size of the computer's own window back. */
  'term.release': z.object({ id }),
  /**
   * Mouse wheel turns for a full-screen program, such as Claude Code, which scrolls its own view. Only wheel reports
   * get through (SGR and the old form), so a browser that may only read can scroll but cannot type.
   */
  'term.scroll': z.object({ id, data: z.string().max(4000).regex(WHEEL_ONLY) }),
  'usage.read': z.object({
    from: z.number().int().nullable(),
    to: z.number().int().nullable(),
    step: z.enum(['hour', 'day', 'week']),
  }),
  /** The tokens of the conversation in each pane. */
  'usage.agents': z.object({}),
  shutdown: z.object({ stopAgents: z.boolean().default(false) }),
  // ---- control from the web. Only the desktop may call these: a browser never can.
  'remote.status': z.object({}),
  /** Starts the device sign-in. The person types the code in their browser. */
  'remote.signIn': z.object({ server: z.url({ protocol: /^https?$/ }).max(200) }),
  'remote.cancelSignIn': z.object({}),
  'remote.signOut': z.object({}),
  'remote.enable': z.object({ on: z.boolean() }),
  /** Keep the computer awake while the link is on. */
  'remote.awake': z.object({ on: z.boolean() }),
  'remote.allow': z.object({ id, rights: remoteRights }),
  'remote.deny': z.object({ id }),
  'remote.rights': z.object({ key: z.string().regex(/^[0-9a-f]{64}$/), rights: remoteRights }),
  'remote.forget': z.object({ key: z.string().regex(/^[0-9a-f]{64}$/) }),
} as const;

export type OpName = keyof typeof OPS;
export type OpArgs<K extends OpName> = z.input<(typeof OPS)[K]>;
export type LayoutChange = z.infer<(typeof OPS)['layout.apply']>['change'];

export interface AppState {
  version: string;
  workspaces: Workspace[];
  agents: Agent[];
  layout: Layout;
  clis: CliInfo[];
  machines: Machine[];
}
interface OpResults {
  state: AppState;
  'workspace.add': Workspace;
  'workspace.branches': Branch[];
  'folder.status': FolderStatus | null;
  'agent.start': Agent;
  'room.read': RoomPage;
  'project.places': ProjectPlaces;
  'project.add': Workspace;
  'project.edit': Workspace;
  'project.folder': Workspace;
  'project.image': ProjectImage | null;
  'review.files': Review;
  'review.file': FileDiff;
  'worktree.plan': LandPlan;
  'worktree.land': { fastForward: boolean; commits: number };
  'worktree.pr': { url: string | null };
  'worktree.check': CopyCheck;
  'worktree.leftovers': CopyCheck[];
  'usage.read': UsageReport;
  'usage.agents': Record<string, TokenCount>;
  'term.image': { path: string };
  'remote.status': RemoteStatus;
  'remote.signIn': RemoteStatus;
}
export type OpResult<K extends OpName> = K extends keyof OpResults ? OpResults[K] : null;

export interface WindowsPty {
  backend: 'conpty';
  buildNumber: number;
}
export type DaemonEvent =
  | { ev: 'state'; state: AppState }
  /** Somebody said something. */
  | { ev: 'said'; item: RoomItem }
  /** There are new token numbers. */
  | { ev: 'usage' }
  /** Only to the desktop: the link to the web changed, or a browser asks for access. */
  | { ev: 'remote'; status: RemoteStatus }
  | { ev: 'term.snapshot'; id: string; seq: number; cols: number; rows: number; data: string; windowsPty?: WindowsPty }
  | { ev: 'term.data'; id: string; seq: number; data: string }
  /** The terminal got a new size. Text after it is for that size. Views that set the size themselves can skip it. */
  | { ev: 'term.size'; id: string; seq: number; cols: number; rows: number };

export { slugOf } from './names.ts';

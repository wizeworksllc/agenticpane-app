import { z } from 'zod';
import type { Layout } from './layout.ts';
import { type Agent, CLI_IDS, type CliInfo, type Workspace } from './model.ts';

const id = z.string().min(1).max(100);
const rect = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  maximized: z.boolean().optional(),
});
const cells = z.number().int().min(2).max(1000);

/** All that a view may ask of the daemon. Every message is checked against this before it is used. */
export const OPS = {
  state: z.object({}),
  'workspace.add': z.object({ path: z.string().min(1).max(4000) }),
  'workspace.remove': z.object({ id }),
  'agent.start': z.object({
    workspaceId: id,
    cli: z.enum(CLI_IDS),
    task: z.string().max(20_000).default(''),
    title: z.string().max(200).default(''),
  }),
  'agent.stop': z.object({ id }),
  'agent.resume': z.object({ id }),
  'agent.remove': z.object({ id }),
  'agent.rename': z.object({ id, title: z.string().min(1).max(200) }),
  'agent.answer': z.object({ id, questionId: z.string(), yes: z.boolean() }),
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
  'clis.check': z.object({}),
  'term.attach': z.object({ id }),
  'term.detach': z.object({ id }),
  'term.write': z.object({ id, data: z.string().max(5_000_000) }),
  'term.resize': z.object({ id, cols: cells, rows: cells }),
  shutdown: z.object({ stopAgents: z.boolean().default(false) }),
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
}
interface OpResults {
  state: AppState;
  'workspace.add': Workspace;
  'agent.start': Agent;
}
export type OpResult<K extends OpName> = K extends keyof OpResults ? OpResults[K] : null;

export interface WindowsPty {
  backend: 'conpty';
  buildNumber: number;
}
export type DaemonEvent =
  | { ev: 'state'; state: AppState }
  | { ev: 'term.snapshot'; id: string; seq: number; cols: number; rows: number; data: string; windowsPty?: WindowsPty }
  | { ev: 'term.data'; id: string; seq: number; data: string };

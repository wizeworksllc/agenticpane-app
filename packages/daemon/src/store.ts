import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Agent, RoomItem, Workspace } from '@agenticpane/protocol';

export type WorkspaceRow = Omit<Workspace, 'branch'>;

/** An agent as we save it. The question is not saved: we learn it again from the CLI. */
export interface AgentRow extends Agent {
  /** The CLI's own name for the conversation. */
  session: string | null;
  /** True when the CLI has something to go on with. */
  resumable: boolean;
  /** The name of the running Codex bridge. Each start gets a new one, so we never talk to an old one. */
  bridge: string | null;
  /** True while the CLI may choose the title. False after the user typed one. */
  autoTitle: boolean;
  /** What a plain terminal runs when it starts. */
  command: string | null;
  /** The setup command of a new copy, until it ran once. */
  setup?: string | null;
}

const MIGRATIONS = [
  `CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE TABLE agents (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
     at INTEGER NOT NULL, data TEXT NOT NULL);
   CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  `CREATE TABLE said (n INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL, kind TEXT NOT NULL,
     text TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE INDEX said_agent ON said (agent_id);`,
  'ALTER TABLE workspaces ADD COLUMN look TEXT;',
];

/** The picture of a project. */
export const imageKey = (workspaceId: string) => `project-image:${workspaceId}`;

/** The chat keeps this many messages. */
const SAID_MAX = 5000;

export class Store {
  private db: DatabaseSync;
  constructor(dataDir: string) {
    this.db = new DatabaseSync(path.join(dataDir, 'state.db'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    const { user_version: at } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let v = at; v < MIGRATIONS.length; v++) {
      this.db.exec(`BEGIN; ${MIGRATIONS[v]} PRAGMA user_version = ${v + 1}; COMMIT;`);
    }
  }

  workspaces(): WorkspaceRow[] {
    const rows = this.db.prepare('SELECT id, name, path, look FROM workspaces ORDER BY at, id').all() as {
      id: string;
      name: string;
      path: string;
      look: string | null;
    }[];
    return rows.map((r) => ({ ...r, look: r.look ? JSON.parse(r.look) : null }));
  }
  saveWorkspace(w: WorkspaceRow) {
    this.db
      .prepare('INSERT INTO workspaces (id, name, path, at) VALUES (?, ?, ?, ?)')
      .run(w.id, w.name, w.path, Date.now());
  }
  changeWorkspace(w: WorkspaceRow) {
    this.db
      .prepare('UPDATE workspaces SET name = ?, path = ?, look = ? WHERE id = ?')
      .run(w.name, w.path, w.look ? JSON.stringify(w.look) : null, w.id);
  }
  /** New workspaces get the time as their place, so they always come after these. */
  orderWorkspaces(ids: string[]) {
    const place = this.db.prepare('UPDATE workspaces SET at = ? WHERE id = ?');
    for (const [i, id] of ids.entries()) place.run(i, id);
  }
  removeWorkspace(id: string) {
    this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM kv WHERE key = ?').run(imageKey(id));
  }

  agents(): AgentRow[] {
    const rows = this.db.prepare('SELECT data FROM agents ORDER BY at, id').all() as { data: string }[];
    return rows.map((r) => ({ ...JSON.parse(r.data), question: null }));
  }
  saveAgent(a: AgentRow) {
    this.db
      .prepare(
        'INSERT INTO agents (id, workspace_id, at, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data',
      )
      .run(a.id, a.workspaceId, a.createdAt, JSON.stringify({ ...a, question: null }));
  }
  removeAgent(id: string) {
    this.db.prepare('DELETE FROM agents WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM said WHERE agent_id = ?').run(id);
  }

  addSaid(i: Omit<RoomItem, 'n'>): number {
    const r = this.db
      .prepare('INSERT INTO said (agent_id, kind, text, at) VALUES (?, ?, ?, ?)')
      .run(i.agentId, i.kind, i.text, i.at);
    const n = Number(r.lastInsertRowid);
    this.db.prepare('DELETE FROM said WHERE n <= ?').run(n - SAID_MAX);
    return n;
  }
  said(after: number, max: number): RoomItem[] {
    return this.db
      .prepare('SELECT n, agent_id AS agentId, kind, text, at FROM said WHERE n > ? ORDER BY n DESC LIMIT ?')
      .all(after, max) as unknown as RoomItem[];
  }

  get<T>(key: string): T | null {
    const r = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as T) : null;
  }
  set(key: string, value: unknown) {
    this.db
      .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }
  close() {
    this.db.close();
  }
}

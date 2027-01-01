import type { BetterAuthOptions } from 'better-auth';
import type { Kysely } from 'kysely';

/** Postgres syntax, `$1` parameters. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  readonly kind: 'postgres' | 'pglite';
  /** The same database, for Better Auth. */
  readonly authDatabase: NonNullable<BetterAuthOptions['database']>;
}

async function openPostgres(url: string): Promise<Db> {
  const { default: pg } = await import('pg');
  const host = new URL(url).hostname;
  const here = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '';
  const pool = new pg.Pool({
    connectionString: url,
    // A server elsewhere gets TLS with a checked certificate. Azure's chain is in Node's own list.
    ...(here || /[?&]ssl/.test(url) ? {} : { ssl: { rejectUnauthorized: true, servername: host } }),
    max: 10,
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 30_000,
  });
  return {
    kind: 'postgres',
    authDatabase: pool,
    query: async <T>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[],
    exec: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
  };
}

/** PGlite, in a folder or in memory: for tests and for this computer. It has one connection, shared with Better Auth. */
async function openPglite(dir?: string): Promise<Db> {
  const [{ PGlite }, { Kysely, CompiledQuery }, { PGliteDialect }] = await Promise.all([
    import('@electric-sql/pglite'),
    import('kysely'),
    import('kysely-pglite-dialect'),
  ]);
  const lite = await PGlite.create(dir);
  const kysely: Kysely<unknown> = new Kysely({ dialect: new PGliteDialect(lite) });
  return {
    kind: 'pglite',
    authDatabase: { db: kysely, type: 'postgres', transaction: true },
    query: async <T>(sql: string, params: unknown[] = []) =>
      (await kysely.executeQuery<T>(CompiledQuery.raw(sql, params))).rows,
    exec: async (sql) => void (await lite.exec(sql)),
    close: () => kysely.destroy(),
  };
}

/** `postgres://...` opens Postgres. `pglite:<folder>` or `memory` opens PGlite. */
export function openDb(url: string): Promise<Db> {
  if (/^postgres(ql)?:\/\//i.test(url)) return openPostgres(url);
  if (url === 'memory') return openPglite();
  if (url.startsWith('pglite:')) return openPglite(url.slice('pglite:'.length));
  throw new Error(`Unknown database URL "${url}". Use postgres://..., pglite:<folder>, or memory.`);
}

/** Our own tables. Better Auth makes its own. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS computer (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  session_id TEXT,
  name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS computer_user_idx ON computer (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS computer_key_idx ON computer (user_id, public_key);
CREATE TABLE IF NOT EXISTS push (
  address TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES session (id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  sandbox BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS push_user_idx ON push (user_id);
`;

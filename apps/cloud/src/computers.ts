import crypto from 'node:crypto';
import type { Db } from './db.ts';

export interface ComputerRow {
  id: string;
  user_id: string;
  session_id: string | null;
  name: string;
  public_key: string;
  created_at: Date;
  last_seen: Date | null;
}

export interface ComputerView {
  id: string;
  name: string;
  publicKey: string;
  online: boolean;
  lastSeen: string | null;
  createdAt: string;
}

const KEY = /^[0-9a-f]{64}$/;

export function cleanName(name: unknown): string {
  const s = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  return s.slice(0, 80) || 'My computer';
}

export function checkKey(key: unknown): string {
  if (typeof key !== 'string' || !KEY.test(key)) throw new BadRequest('The public key is not right.');
  return key;
}

export class BadRequest extends Error {}

/** One computer for each desktop sign-in. Signing in again with the same key keeps the same computer. */
export async function registerComputer(
  db: Db,
  userId: string,
  sessionId: string,
  name: string,
  publicKey: string,
): Promise<ComputerRow> {
  const mine = await db.query<ComputerRow>('SELECT * FROM computer WHERE session_id = $1', [sessionId]);
  const same = await db.query<ComputerRow>('SELECT * FROM computer WHERE user_id = $1 AND public_key = $2', [
    userId,
    publicKey,
  ]);
  const row = same[0] ?? mine[0];
  if (row) {
    // The old session of this computer is not needed any more.
    if (row.session_id && row.session_id !== sessionId)
      await db.query('DELETE FROM session WHERE id = $1 AND "userId" = $2', [row.session_id, userId]);
    if (mine[0] && mine[0].id !== row.id) await db.query('DELETE FROM computer WHERE id = $1', [mine[0].id]);
    const [up] = await db.query<ComputerRow>(
      'UPDATE computer SET session_id = $1, name = $2, public_key = $3 WHERE id = $4 RETURNING *',
      [sessionId, name, publicKey, row.id],
    );
    return up!;
  }
  const [made] = await db.query<ComputerRow>(
    'INSERT INTO computer (id, user_id, session_id, name, public_key) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [crypto.randomUUID(), userId, sessionId, name, publicKey],
  );
  return made!;
}

export async function computerOfSession(db: Db, sessionId: string): Promise<ComputerRow | null> {
  const [row] = await db.query<ComputerRow>('SELECT * FROM computer WHERE session_id = $1', [sessionId]);
  return row ?? null;
}

export async function computerOfUser(db: Db, userId: string, id: string): Promise<ComputerRow | null> {
  const [row] = await db.query<ComputerRow>('SELECT * FROM computer WHERE id = $1 AND user_id = $2', [id, userId]);
  return row ?? null;
}

export async function computersOf(db: Db, userId: string): Promise<ComputerRow[]> {
  return db.query<ComputerRow>('SELECT * FROM computer WHERE user_id = $1 ORDER BY created_at', [userId]);
}

/** Removes the computer and signs it out. */
export async function removeComputer(db: Db, row: ComputerRow) {
  await db.query('DELETE FROM computer WHERE id = $1', [row.id]);
  if (row.session_id) await db.query('DELETE FROM session WHERE id = $1', [row.session_id]);
}

export async function seen(db: Db, id: string) {
  await db.query('UPDATE computer SET last_seen = CURRENT_TIMESTAMP WHERE id = $1', [id]);
}

export function viewOf(row: ComputerRow, online: boolean): ComputerView {
  return {
    id: row.id,
    name: row.name,
    publicKey: row.public_key,
    online,
    lastSeen: row.last_seen ? new Date(row.last_seen).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

import type Database from 'better-sqlite3';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

// A stopped session still owns its checkout until the local PTY reports its exit.
// Other connections in the same process see the hold. A crash leaves only the
// unconfirmed receipt, never a permanent lock or evidence of successful exit.
const waiting = new Map<Database.Database, Set<string>>();
const paths = new WeakMap<Database.Database, string>();

function databasePath(db: Database.Database): string | Database.Database {
  if (!db.name || db.memory) return db;
  const cached = paths.get(db);
  if (cached) return cached;
  let path: string;
  try { path = realpathSync.native(db.name); } catch { path = resolve(db.name); }
  if (process.platform === 'win32') path = path.toLowerCase();
  paths.set(db, path);
  return path;
}

export function holdSessionUntilExit(db: Database.Database, sessionId: string): void {
  const ids = waiting.get(db) ?? new Set<string>();
  ids.add(sessionId);
  waiting.set(db, ids);
}

export function releaseExitedSession(db: Database.Database, sessionId: string): void {
  const ids = waiting.get(db);
  ids?.delete(sessionId);
  if (ids?.size === 0) waiting.delete(db);
}

export function pendingExits(db: Database.Database) {
  const ids: string[] = [];
  for (const [owner, active] of waiting) {
    if (!owner.open) waiting.delete(owner);
    else if (db === owner || databasePath(db) === databasePath(owner)) ids.push(...active);
  }
  return { pendingExits: JSON.stringify(ids) };
}

// Bind the IDs as data. This works with read-only connections and legacy databases too.
export const occupiedSessions = `(SELECT id, project_id, card_id, started_at, worktree_path, state FROM sessions
  WHERE state='running' OR id IN (SELECT value FROM json_each(@pendingExits)))`;

export function cardSessionOccupied(db: Database.Database, cardId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM ${occupiedSessions} WHERE card_id=@cardId LIMIT 1`).get({ cardId, ...pendingExits(db) });
}

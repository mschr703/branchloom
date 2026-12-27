import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';

/** Hold an OS-backed lock through the final Studio save. No PID reuse, expiry
 * timer or network call can silently give a running writer a second owner. */
export function reserveStudioWriter(directory: string, key: string): () => void {
  mkdirSync(directory, { recursive: true });
  const name = createHash('sha256').update(key.toLowerCase()).digest('hex');
  const db = new Database(join(directory, name + '.sqlite'), { timeout: 0 });
  try {
    db.exec('BEGIN EXCLUSIVE');
    return () => { if (db.open) db.close(); };
  } catch {
    db.close();
    throw new Error('Ein anderes Branchloom-Fenster arbeitet bereits an diesem Spiel. Warte, bis es fertig ist.');
  }
}

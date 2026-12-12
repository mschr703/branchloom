import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import type Database from 'better-sqlite3';

/** Fail closed when the private bootstrap credential no longer opens an active hosted Owner. */
export function assertHostedOwnerSecret(db: Database.Database, path: string): void {
  if (!existsSync(path)) throw new Error('Owner bootstrap credential is missing.');
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Owner bootstrap credential must be a regular file.');
  if (process.platform !== 'win32' && ((process.getuid && info.uid !== process.getuid()) || (info.mode & 0o077) !== 0))
    throw new Error('Owner bootstrap credential has unsafe ownership or mode.');
  if (info.size !== 44) throw new Error('Owner bootstrap credential has an unexpected length.');
  const credential = readFileSync(path, 'utf8').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(credential)) throw new Error('Owner bootstrap credential is malformed.');
  const hash = createHash('sha256').update(credential).digest('hex');
  if (!db.prepare(`SELECT 1 FROM team_members member JOIN hosted_accounts account ON account.id = member.hosted_account_id
    WHERE member.role = 'owner' AND member.revoked_at IS NULL AND account.disabled_at IS NULL AND member.credential_hash = ?`).get(hash))
    throw new Error('Owner bootstrap credential does not match an active hosted owner.');
}

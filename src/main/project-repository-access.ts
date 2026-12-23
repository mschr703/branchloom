import type Database from 'better-sqlite3';
import type { RepoAccess, RepoPermission, RepoStanding, RepoState } from '../shared/project-repositories';
import type { StoredGrant } from './project-repository-data';

export type AccessCheck = { permission: RepoPermission; invited: boolean; checkedAt: string };

const covers = (permission: RepoPermission, access: RepoAccess) =>
  permission === 'admin' || permission === 'write' || (permission === 'read' && access === 'read');
const checkedState = (check: AccessCheck, access: RepoAccess): RepoState =>
  covers(check.permission, access) ? 'connected' : check.invited ? 'invited' : 'missing';
const evidence = (check?: AccessCheck) => check && { permission: check.permission, checkedAt: check.checkedAt };

/** Granting, accepting and actual access are three steps. Without a check on GitHub only the first one is known. */
export function grantStanding(grant: StoredGrant, check?: AccessCheck): RepoStanding {
  if (grant.status === 'removed') return {};
  if (check) return { state: checkedState(check, grant.access), ...evidence(check) };
  const { status, invitationId } = grant;
  // After a withdrawal that GitHub did not confirm, nobody knows what is left there.
  if (status === 'manual') return {};
  return { state: status === 'pending' || status === 'failed' ? 'missing'
    : status === 'invited' || (status === 'untracked' && invitationId) ? 'invited' : 'connected' };
}

export function ownStanding({ owner, grant, accepted, local, check }: {
  owner: boolean; grant?: StoredGrant; accepted: boolean; local: boolean; check?: AccessCheck;
}): RepoStanding {
  const state = check ? checkedState(check, grant?.access ?? 'read')
    : owner || accepted ? 'connected' : grant && grantStanding(grant).state;
  return { state: state === 'connected' && !local ? 'setup' : state, ...evidence(check) };
}

/** Answers from GitHub stay on this device. Each belongs to one account and to the invitation it was asked for. */
export class RepositoryChecks {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS device_repository_checks (
      scope TEXT NOT NULL, repository_id TEXT NOT NULL, user_id TEXT NOT NULL, grant_key TEXT NOT NULL,
      permission TEXT NOT NULL, invited INTEGER NOT NULL, checked_at TEXT NOT NULL, PRIMARY KEY(scope,repository_id,user_id))`);
  }

  read(scope: string, repositoryId: string, userId: string, grant?: StoredGrant): AccessCheck | undefined {
    const row = this.db.prepare(`SELECT permission, invited, checked_at AS checkedAt FROM device_repository_checks
      WHERE scope=? AND repository_id=? AND user_id=? AND grant_key=?`).get(scope, repositoryId, userId, grant?.key ?? '') as
      { permission: RepoPermission; invited: number; checkedAt: string } | undefined;
    return row && { ...row, invited: !!row.invited };
  }

  save(scope: string, repositoryId: string, userId: string, grant: StoredGrant | undefined, answer: Omit<AccessCheck, 'checkedAt'>) {
    this.db.prepare('INSERT OR REPLACE INTO device_repository_checks VALUES(?,?,?,?,?,?,?)')
      .run(scope, repositoryId, userId, grant?.key ?? '', answer.permission, answer.invited ? 1 : 0, new Date().toISOString());
  }

  forget(scope: string, repositoryId: string, userId: string) {
    this.db.prepare('DELETE FROM device_repository_checks WHERE scope=? AND repository_id=? AND user_id=?').run(scope, repositoryId, userId);
  }
}

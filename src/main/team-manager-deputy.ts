import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { deputyChanged, deputyDenied, validDeputyCommand, type TeamManagerDeputy } from '../shared/team-manager-deputy';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { validProfileName } from '../shared/team-profile';

/** Additive migration. Preserve the revision on withdrawal. Restoring access must not revive an old acceptance. */
export function installTeamManagerDeputies(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS team_manager_deputies (
    project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK(revision > 0),
    assignment_id TEXT NOT NULL, owner_id TEXT NOT NULL, owner_account TEXT NOT NULL,
    deputy_id TEXT NOT NULL, deputy_account TEXT NOT NULL, role_revision INTEGER NOT NULL,
    expires_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('offered','active','ended'))
  );
  CREATE TRIGGER IF NOT EXISTS manager_deputy_role AFTER UPDATE OF role, role_revision, revoked_at, hosted_account_id ON team_members
    WHEN OLD.role IS NOT NEW.role OR OLD.role_revision IS NOT NEW.role_revision
      OR OLD.revoked_at IS NOT NEW.revoked_at OR OLD.hosted_account_id IS NOT NEW.hosted_account_id
    BEGIN UPDATE team_manager_deputies SET state='ended', revision=revision+1
      WHERE state!='ended' AND (deputy_id=OLD.id OR owner_id=OLD.id); END;
  CREATE TRIGGER IF NOT EXISTS manager_deputy_disabled AFTER UPDATE OF disabled_at ON hosted_accounts
    WHEN NEW.disabled_at IS NOT NULL
    BEGIN UPDATE team_manager_deputies SET state='ended', revision=revision+1
      WHERE state!='ended' AND (owner_account=OLD.id OR deputy_account=OLD.id); END;`);
  for (const [table, defaults] of [['team_project_permissions', false], ['team_project_defaults', true]] as const) {
    for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
      const row = event === 'DELETE' ? 'OLD' : 'NEW';
      // Effective project access can also be withdrawn by deleting a per-member override.
      db.exec(`CREATE TRIGGER IF NOT EXISTS manager_deputy_${table}_${event} AFTER ${event} ON ${table}
        BEGIN UPDATE team_manager_deputies SET state='ended', revision=revision+1
          WHERE state!='ended' AND project_id=${row}.project_id ${defaults ? '' : 'AND deputy_id=' + row + '.member_id'}
          AND COALESCE((SELECT access FROM team_project_permissions p WHERE p.project_id=team_manager_deputies.project_id
            AND p.member_id=team_manager_deputies.deputy_id), (SELECT access FROM team_project_defaults d
              WHERE d.project_id=team_manager_deputies.project_id), 'edit')!='edit'; END;`);
    }
  }
}

type Row = { revision: number; assignment_id: string; owner_id: string; owner_account: string; deputy_id: string;
  deputy_account: string; role_revision: number; expires_at: number; state: 'offered' | 'active' | 'ended' };

function participant(db: Database.Database, projectId: string, id: string, role: 'owner' | 'admin') {
  const row = db.prepare(`SELECT role_revision AS revision, hosted_account_id AS account, display_name AS name FROM team_members
    WHERE id=? AND role=? AND revoked_at IS NULL AND hosted_account_id IS NOT NULL`).get(id, role) as
    { revision: number; account: string; name: string } | undefined;
  if (!row || !teamMemberHasProjectCapability(db, id, projectId, 'accept_plan')
    || !teamMemberHasProjectCapability(db, id, projectId, 'manage_task')
    || !teamMemberHasProjectCapability(db, id, projectId, 'start_agent')) return null;
  return { ...row, name: validProfileName(row.name) ? row.name : 'Mitglied ' + id.slice(0, 8) };
}

/** Visible only to the owner and the named project admin. Does not grant any team capability. */
export function readTeamDeputy(db: Database.Database, credential: string, projectId: string, now: number): TeamManagerDeputy {
  const actor = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
  if ((actor.role !== 'owner' && actor.role !== 'admin') || !participant(db, projectId, actor.id, actor.role))
    throw new Error(deputyDenied);
  const scope = { projectId, workspaceId: actor.workspaceId, memberId: actor.id };
  const row = db.prepare('SELECT * FROM team_manager_deputies WHERE project_id=?').get(projectId) as Row | undefined;
  const empty = { ...scope, revision: actor.role === 'owner' ? row?.revision ?? 0 : 0, assignment: null };
  if (!row || row.state === 'ended' || row.expires_at <= now ||
    (actor.id !== row.owner_id && actor.id !== row.deputy_id)) return empty;
  const owner = participant(db, projectId, row.owner_id, 'owner');
  const deputy = participant(db, projectId, row.deputy_id, 'admin');
  if (!owner || !deputy || owner.account !== row.owner_account || deputy.account !== row.deputy_account ||
    deputy.revision !== row.role_revision) return empty;
  return { ...scope, revision: row.revision, assignment: { id: row.assignment_id, ownerId: row.owner_id,
    ownerName: owner.name, deputyId: row.deputy_id, deputyName: deputy.name,
    active: row.state === 'active', expiresAt: row.expires_at } };
}

export function changeTeamDeputy(db: Database.Database, credential: string, projectId: string, value: unknown, now: number) {
  if (!validDeputyCommand(value) || value.projectId !== projectId) throw new Error('Invalid request body');
  return db.transaction(() => {
    const current = readTeamDeputy(db, credential, projectId, now);
    if (value.memberId !== current.memberId || value.workspaceId !== current.workspaceId) throw new Error(deputyDenied);
    if (current.revision !== value.expectedRevision) throw new Error(deputyChanged);
    const revision = current.revision + 1;
    const grant = current.assignment;
    if (value.action === 'offer') {
      const owner = participant(db, projectId, value.memberId, 'owner');
      const deputy = participant(db, projectId, value.deputyId, 'admin');
      if (!owner || !deputy || owner.account === deputy.account) throw new Error(deputyDenied);
      if (grant || deputy.revision !== value.expectedRoleRevision) throw new Error(deputyChanged);
      db.prepare(`INSERT INTO team_manager_deputies (project_id,revision,assignment_id,owner_id,owner_account,
        deputy_id,deputy_account,role_revision,expires_at,state) VALUES (?,?,?,?,?,?,?,?,?,'offered')
        ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision, assignment_id=excluded.assignment_id,
          owner_id=excluded.owner_id, owner_account=excluded.owner_account, deputy_id=excluded.deputy_id,
          deputy_account=excluded.deputy_account, role_revision=excluded.role_revision,
          expires_at=excluded.expires_at, state='offered'`)
        .run(projectId, revision, randomUUID(), value.memberId, owner.account, value.deputyId, deputy.account,
          deputy.revision, now + value.hours * 3_600_000);
    } else {
      if (!grant || grant.id !== value.assignmentId) throw new Error(deputyChanged);
      if (value.action === 'accept' && grant.deputyId !== current.memberId) throw new Error(deputyDenied);
      db.prepare('UPDATE team_manager_deputies SET state=?,revision=? WHERE project_id=?')
        .run(value.action === 'accept' ? 'active' : 'ended', revision, projectId);
    }
    const result = readTeamDeputy(db, credential, projectId, now);
    if (value.action !== 'end' && !result.assignment) throw new Error(deputyChanged);
    return { ...result, revision };
  }).immediate();
}

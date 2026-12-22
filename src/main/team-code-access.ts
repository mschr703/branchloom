import type Database from 'better-sqlite3';

/** "planning" is a chosen role. "paused" keeps the role while the person has no confirmed GitHub account.
 * Both leave planning untouched and withhold code, protected evidence and agent starts. */
type State = 'planning' | 'paused';

/** Requires team_members, team_member_invites and team_member_role_commands. */
export function installCodeAccess(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_member_code_access (
    member_id TEXT PRIMARY KEY REFERENCES team_members(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK(state IN ('planning','paused'))
  );
  CREATE TABLE IF NOT EXISTS team_planning_invites (
    invite_id TEXT PRIMARY KEY REFERENCES team_member_invites(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS team_planning_role_commands (
    workspace_id TEXT NOT NULL, mutation_id TEXT NOT NULL, PRIMARY KEY (workspace_id, mutation_id),
    FOREIGN KEY (workspace_id, mutation_id) REFERENCES team_member_role_commands(workspace_id, mutation_id) ON DELETE CASCADE
  );`);
}

export function codeAccess(db: Database.Database, memberId: string): State | undefined {
  return db.prepare('SELECT state FROM team_member_code_access WHERE member_id = ?').pluck().get(memberId) as State | undefined;
}

/** Ends what was already shared or approved for code. Restoring access later never brings it back.
 * The higher role revision also ends follow-up starts, automatic review moves and open file requests. */
function withdraw(db: Database.Database, memberId: string): void {
  db.prepare('UPDATE team_members SET role = role, role_revision = role_revision + 1 WHERE id = ?').run(memberId);
}

export function setPlanningOnly(db: Database.Database, memberId: string, planning: boolean): void {
  if (planning) db.prepare(`INSERT INTO team_member_code_access (member_id, state) VALUES (?, 'planning')
    ON CONFLICT(member_id) DO UPDATE SET state = excluded.state`).run(memberId);
  else db.prepare("DELETE FROM team_member_code_access WHERE member_id = ? AND state = 'planning'").run(memberId);
}

/** For the hosting service, which knows whether the member has a confirmed GitHub account.
 * Never exposed over HTTP. Returns whether anything changed. */
export function setTeamMemberCodeAccess(db: Database.Database, memberId: string, allowed: boolean): boolean {
  return db.transaction(() => {
    const member = db.prepare("SELECT 1 FROM team_members WHERE id = ? AND role <> 'owner' AND revoked_at IS NULL").get(memberId);
    if (!member) throw new Error('Team member is unavailable.');
    if (allowed) return db.prepare("DELETE FROM team_member_code_access WHERE member_id = ? AND state = 'paused'").run(memberId).changes === 1;
    const paused = db.prepare("INSERT OR IGNORE INTO team_member_code_access (member_id, state) VALUES (?, 'paused')").run(memberId);
    if (paused.changes) withdraw(db, memberId);
    return paused.changes === 1;
  }).immediate();
}

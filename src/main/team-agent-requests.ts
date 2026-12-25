import type Database from 'better-sqlite3';
import type { TeamAgentRequest } from '../shared/team-agent-setup';
import { authenticateTeamMember, requireTeamProjectCapability, teamMemberHasProjectCapability, type TeamProjectMember } from './team-workspace';

const CHANGED = 'Team agent permission changed. Reload before saving.';

/** One row per member and project. Requires team_projects, team_members and team_project_capability_grants. */
export function installTeamAgentRequests(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_agent_requests (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    asked_at TEXT NOT NULL, declined_at TEXT, PRIMARY KEY (project_id, member_id)
  );
  CREATE TRIGGER IF NOT EXISTS agent_request_granted AFTER INSERT ON team_project_capability_grants
    WHEN NEW.capability='start_agent'
    BEGIN DELETE FROM team_agent_requests WHERE project_id=NEW.project_id AND member_id=NEW.member_id; END;
  CREATE TRIGGER IF NOT EXISTS agent_request_member AFTER UPDATE OF role,role_revision,revoked_at ON team_members
    WHEN OLD.role IS NOT NEW.role OR OLD.role_revision IS NOT NEW.role_revision OR OLD.revoked_at IS NOT NEW.revoked_at
    BEGIN DELETE FROM team_agent_requests WHERE member_id=OLD.id; END;`);
}

/** Every request a member could still make today, answered or not. The triggers take away what ended with a role or a membership. */
const requests = `SELECT r.project_id, r.member_id, r.asked_at, r.declined_at FROM team_agent_requests r
  WHERE NOT EXISTS (SELECT 1 FROM team_member_code_access c WHERE c.member_id = r.member_id)
    AND COALESCE((SELECT access FROM team_project_permissions p WHERE p.project_id = r.project_id AND p.member_id = r.member_id),
      (SELECT access FROM team_project_defaults d WHERE d.project_id = r.project_id), 'edit') = 'edit'`;

/** The ones that wait for the owner. For the inbox of the device that is the team server. */
export const waitingAgentRequests = `${requests} AND r.declined_at IS NULL`;

export function agentRequests(db: Database.Database, projectId: string): Map<string, TeamAgentRequest> {
  const rows = db.prepare(`${requests} AND r.project_id = ?`).all(projectId) as { member_id: string; asked_at: string; declined_at: string | null }[];
  return new Map(rows.map(row => [row.member_id, { askedAt: row.asked_at, ...(row.declined_at && { declinedAt: row.declined_at }) }]));
}

/** The owner sees who asks. Everybody else sees only what became of their own request. */
export function withAgentRequests(db: Database.Database, credential: string, projectId: string, members: TeamProjectMember[]): TeamProjectMember[] {
  const open = agentRequests(db, projectId);
  if (!open.size) return members;
  const actor = authenticateTeamMember(db, credential);
  return members.map(member => {
    const agentRequest = (actor.role === 'owner' || actor.id === member.id) && !member.canStartAgent ? open.get(member.id) : undefined;
    return agentRequest ? { ...member, agentRequest } : member;
  });
}

/** A member asks or takes it back, the owner says not now. Allowing it stays the one command that changes the permission. */
export function changeAgentRequest(db: Database.Database, credential: string, projectId: string, value: Record<string, unknown>, now: string): { request: TeamAgentRequest | null } {
  const { action, memberId, askedAt } = value;
  if (Object.keys(value).some(key => !['action', 'memberId', 'askedAt'].includes(key)) || typeof memberId !== 'string' ||
    !['ask', 'withdraw', 'decline'].includes(action as string) || (action === 'decline') !== (typeof askedAt === 'string')) throw new Error('Invalid request body');
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (action === 'decline' ? actor.role !== 'owner' : actor.id !== memberId) throw new Error('Team agent request is not permitted.');
    if (action === 'ask') {
      if (actor.role !== 'developer' && actor.role !== 'editor' || !teamMemberHasProjectCapability(db, memberId, projectId, 'edit_draft')) throw new Error('Team agent request is not permitted.');
      if (teamMemberHasProjectCapability(db, memberId, projectId, 'start_agent')) throw new Error(CHANGED);
      db.prepare(`INSERT INTO team_agent_requests (project_id, member_id, asked_at) VALUES (?, ?, ?)
        ON CONFLICT(project_id, member_id) DO UPDATE SET asked_at = excluded.asked_at, declined_at = NULL WHERE declined_at IS NOT NULL`).run(projectId, memberId, now);
    } else if (action === 'withdraw') db.prepare('DELETE FROM team_agent_requests WHERE project_id = ? AND member_id = ?').run(projectId, memberId);
    // The owner answers the request on the screen, never one that came in since.
    else if (!db.prepare('UPDATE team_agent_requests SET declined_at = ? WHERE project_id = ? AND member_id = ? AND asked_at = ? AND declined_at IS NULL')
      .run(now, projectId, memberId, askedAt).changes) throw new Error(CHANGED);
    return { request: agentRequests(db, projectId).get(memberId) ?? null };
  }).immediate();
}

import type Database from 'better-sqlite3';
import type { ProjectRepository } from '../shared/project-repositories';
import { checkedPolicy, checkIdentity, ensure, numericId, targetId, uuid, type Change, type RepoData,
  type StoredGrant } from './project-repository-data';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

function repositories(db: Database.Database, projectId: string): ProjectRepository[] {
  return (db.prepare('SELECT data FROM project_repositories WHERE project_id=? ORDER BY rowid')
    .all(projectId) as {data: string}[]).map(row => checkedPolicy(JSON.parse(row.data)));
}

function grants(db: Database.Database, projectId: string): StoredGrant[] {
  const rows = db.prepare(`SELECT g.data, i.accepted_member_id AS accepted FROM project_repository_access g
    LEFT JOIN team_member_invites i ON i.id=g.invite_id
    WHERE g.project_id=? ORDER BY g.rowid`).all(projectId) as {data:string; accepted: string | null}[];
  return rows.map(({ data, accepted }) => ({ ...JSON.parse(data), ...(accepted ? { memberId: accepted } : {}) }));
}

// The coordinator stores only the project policy and selected recipients. Tokens, local
// paths and the authority to remove a GitHub collaborator never come from the network.
export function teamRepositories(db: Database.Database, credential: string, projectId: string, change?: Change): RepoData {
  return db.transaction((): RepoData => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    const owner = actor.role === 'owner';
    const workspaceId = actor.workspaceId;
    if (change !== undefined && !owner) throw Error('Team member is not permitted for this project action.');
    db.exec(`CREATE TABLE IF NOT EXISTS project_repositories (
      project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
      repository_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(project_id,repository_id));
      CREATE TABLE IF NOT EXISTS project_repository_access (
      project_id TEXT NOT NULL, repository_id TEXT NOT NULL, target TEXT NOT NULL, invite_id TEXT,
      data TEXT NOT NULL, PRIMARY KEY(project_id,repository_id,target),
      FOREIGN KEY(project_id,repository_id) REFERENCES project_repositories(project_id,repository_id) ON DELETE CASCADE);`);
    if (change !== undefined) {
      ensure(change && typeof change === 'object');
      const all = repositories(db, projectId);
      const id = change.action === 'save' ? change.repo?.id : change.repositoryId;
      ensure(numericId(id));
      const repo = all.find(r => r.id === id);
      const assigned = grants(db, projectId).filter(g => g.repositoryId === id);
      if (change.action !== 'finish' && change.action !== 'forget') ensure((repo?.revision ?? 0) === change.expectedRevision);
      if (change.action === 'save') {
        ensure(repo || all.length < 16);
        ensure(!all.some(r => r.id !== id && r.fullName.toLowerCase() === change.repo.fullName.toLowerCase()));
        const updated = checkedPolicy({ ...change.repo, commit: change.commit, rules: change.rules, privatePaths: change.privatePaths,
          revision: change.expectedRevision + 1 });
        if (repo) ensure(repo.fullName === updated.fullName && repo.visibility === updated.visibility &&
          repo.ownerType === updated.ownerType && !assigned.some(g => g.status === 'pending'));
        db.prepare(`INSERT INTO project_repositories VALUES(?,?,?)
          ON CONFLICT(project_id,repository_id) DO UPDATE SET data=excluded.data`)
          .run(projectId, id, JSON.stringify(updated));
      } else if (change.action === 'disconnect') {
        ensure(repo && !assigned.some(g => ['pending','invited','manual'].includes(g.status)));
        db.prepare('DELETE FROM project_repository_access WHERE project_id=? AND repository_id=?').run(projectId, id);
        db.prepare('DELETE FROM project_repositories WHERE project_id=? AND repository_id=?').run(projectId, id);
      } else if (change.action === 'reserve') {
        const { target, access, key } = change;
        const user = checkIdentity(change.user);
        const recipient = targetId(target);
        ensure(repo && uuid(key) && (access === 'read' || access === 'write'));
        ensure(access !== 'read' || repo.ownerType !== 'User' || repo.visibility === 'public');
        if ('inviteId' in target) {
          ensure(db.prepare(`SELECT 1 FROM team_member_invites i JOIN team_invite_targets t ON i.id=t.invite_id
            WHERE i.workspace_id=? AND i.id=? AND t.project_id=? AND i.accepted_member_id IS NULL
            AND i.revoked_at IS NULL AND i.expires_at>?`).get(workspaceId,recipient,projectId,new Date().toISOString()));
        } else {
          ensure(recipient !== actor.id && teamMemberHasProjectCapability(db,recipient,projectId,'read'));
        }
        const same = (g: StoredGrant) => g.memberId === recipient || g.inviteId === recipient;
        const other = grants(db, projectId).filter(g => same(g) && !['failed','removed'].includes(g.status));
        ensure(other.every(g => g.userId === user.id));
        ensure(assigned.every(g => ['removed','failed'].includes(g.status) ||
          (!same(g) && g.userId !== user.id)));
        const grant: StoredGrant = { repositoryId: id, ...target, key, access, login: user.login, userId: user.id,
          invitationId: null, status: 'pending' };
        db.prepare(`INSERT INTO project_repository_access VALUES(?,?,?,?,?)
          ON CONFLICT(project_id,repository_id,target) DO UPDATE SET data=excluded.data`)
          .run(projectId,id,recipient,'inviteId' in target ? recipient : null,JSON.stringify(grant));
      } else if (change.action === 'forget') {
        ensure(uuid(change.key));
        const grant = assigned.find(g => g.key === change.key);
        ensure(grant && !['invited','removed'].includes(grant.status));
        db.prepare('DELETE FROM project_repository_access WHERE project_id=? AND repository_id=? AND target=?')
          .run(projectId,id,grant.inviteId ?? grant.memberId);
      } else {
        ensure(change.action === 'finish' && uuid(change.key));
        const grant = assigned.find(g => g.key === change.key);
        ensure(grant && (change.invitationId === null || numericId(change.invitationId)));
        if (grant.status === 'pending') {
          ensure(['failed','existing','untracked','invited'].includes(change.status));
          ensure(change.status !== 'invited' || change.invitationId);
        } else {
          ensure(grant.status === 'invited' && ['removed','manual'].includes(change.status) &&
            change.invitationId === grant.invitationId);
        }
        db.prepare('UPDATE project_repository_access SET data=? WHERE project_id=? AND repository_id=? AND target=?')
          .run(JSON.stringify({ ...grant, status: change.status, invitationId: change.invitationId }),
            projectId, id, grant.inviteId ?? grant.memberId);
      }
    }
    const visible = grants(db,projectId).filter(g => owner || (g.memberId === actor.id &&
      ['invited','existing','untracked'].includes(g.status)));
    return { projectId, workspaceId, memberId: actor.id, owner, grants: visible,
      repositories: repositories(db,projectId).filter(repo => owner || visible.some(g => g.repositoryId === repo.id)) };
  }).immediate();
}

import type Database from 'better-sqlite3';
import { plannedAccess, possibleAccess, type ProjectRepository, type RepoAccess, type RepoPerson, type RepoPlan } from '../shared/project-repositories';
import { checkedPlan, ensure, type PlanChange, type StoredGrant } from './project-repository-data';
import { teamMemberHasProjectCapability } from './team-workspace';

// The rule has its own row and its own revision. An older app that saves the working rules writes neither, and a
// new rule does not void the working copy that somebody selected for card runs.
export function preparePlans(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS project_repository_plans (
    project_id TEXT NOT NULL, repository_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(project_id,repository_id),
    FOREIGN KEY(project_id,repository_id) REFERENCES project_repositories(project_id,repository_id) ON DELETE CASCADE)`);
}

const readable = (db: Database.Database, memberId: string, projectId: string) =>
  teamMemberHasProjectCapability(db, memberId, projectId, 'read_code');
const writable = (db: Database.Database, memberId: string, projectId: string) =>
  teamMemberHasProjectCapability(db, memberId, projectId, 'edit_draft');

/** Everybody besides the owner who may read code in this project. */
export function repositoryPeople(db: Database.Database, workspaceId: string, projectId: string): RepoPerson[] {
  const rows = db.prepare(`SELECT id, display_name AS displayName FROM team_members WHERE workspace_id=? AND revoked_at IS NULL
    AND role!='owner' ORDER BY display_name COLLATE NOCASE, id LIMIT 500`).all(workspaceId) as Omit<RepoPerson, 'write'>[];
  return rows.filter(row => readable(db, row.id, projectId)).map(row => ({ ...row, write: writable(db, row.id, projectId) }));
}

export function repositoryPlans(db: Database.Database, projectId: string): RepoPlan[] {
  return (db.prepare('SELECT data FROM project_repository_plans WHERE project_id=? ORDER BY rowid').all(projectId) as { data: string }[])
    .map(row => checkedPlan(JSON.parse(row.data)));
}

export function changePlan(db: Database.Database, workspaceId: string, projectId: string, repo: ProjectRepository | undefined, change: PlanChange) {
  ensure(repo);
  const before = repositoryPlans(db, projectId).find(plan => plan.repositoryId === repo.id);
  ensure((before?.revision ?? 0) === change.expectedRevision);
  const { need, access, people } = change;
  const plan = checkedPlan({ repositoryId: repo.id, need, access, people, revision: change.expectedRevision + 1 });
  ensure(possibleAccess(repo).includes(plan.access));
  const known = repositoryPeople(db, workspaceId, projectId);
  ensure(plan.people.every(id => known.some(person => person.id === id && plannedAccess(repo, plan, person))));
  db.prepare(`INSERT INTO project_repository_plans VALUES(?,?,?)
    ON CONFLICT(project_id,repository_id) DO UPDATE SET data=excluded.data`).run(projectId, repo.id, JSON.stringify(plan));
}

/** The service decides as well, so an app that knows nothing of rules cannot go around them. */
export function ensurePlanned(db: Database.Database, projectId: string, repositoryId: string, memberId: string,
  request: { access: RepoAccess; expectedPlan?: number; apart?: boolean }) {
  const plan = repositoryPlans(db, projectId).find(row => row.repositoryId === repositoryId);
  ensure(request.expectedPlan === undefined || request.expectedPlan === (plan?.revision ?? 0));
  if (!plan) return;
  ensure(request.access === 'read' || plan.access === 'write');
  ensure(plan.need !== 'private' || plan.people.includes(memberId) || request.apart === true);
}

/** A member learns how much is missing, never what it is called. */
export function waitingRepositories(plans: RepoPlan[], grants: StoredGrant[], readsCode: boolean): number {
  return readsCode ? plans.filter(plan => plan.need === 'required' && !grants.some(grant => grant.repositoryId === plan.repositoryId)).length : 0;
}

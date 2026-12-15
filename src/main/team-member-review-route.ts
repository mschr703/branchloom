import type Database from 'better-sqlite3';
import { validReviewColumns, type TeamMemberReviewColumns, type TeamMemberReviewRoute } from '../shared/team-member-review-route';
import type { StudioStore } from './store';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

export function installTeamMemberReviewRoute(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_member_review_routes (
    project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES team_members(id), owner_account_id TEXT,
    revision INTEGER NOT NULL CHECK(revision > 0),
    source_column_id TEXT, target_column_id TEXT,
    CHECK((source_column_id IS NULL) = (target_column_id IS NULL))
  );
  CREATE TABLE IF NOT EXISTS team_member_review_candidates (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES team_members(id), route_revision INTEGER NOT NULL,
    source_column_id TEXT NOT NULL, target_column_id TEXT NOT NULL,
    group_id TEXT, group_revision INTEGER, actor_account_id TEXT, role_revision INTEGER NOT NULL,
    card_updated_at TEXT NOT NULL, latest_session_id TEXT,
    reported INTEGER NOT NULL DEFAULT 0 CHECK(reported IN (0,1)),
    committed_revision INTEGER, moved_at TEXT
  );`);
}

/** There are no semantic column roles. Never guess a destination by position alone. */
function reviewColumns(db: Database.Database, projectId: string): TeamMemberReviewColumns | null {
  const rows = db.prepare('SELECT id, name, position, auto_start FROM columns WHERE project_id = ?')
    .all(projectId) as { id: string; name: string; position: number; auto_start: number }[];
  const executing = rows.filter(row => row.name.trim().toLowerCase() === 'executing');
  const review = rows.filter(row => row.name.trim().toLowerCase() === 'review');
  const source = executing[0], target = review[0];
  if (!source || !target || executing.length !== 1 || review.length !== 1 || source.auto_start || target.auto_start
    || target.position <= source.position || !rows.some(row => row.position > target.position)) return null;
  return { sourceColumnId: source.id, targetColumnId: target.id };
}

type Route = {
  owner_id: string; owner_account_id: string | null; revision: number;
  source_column_id: string | null; target_column_id: string | null;
};

function savedRoute(db: Database.Database, projectId: string) {
  return db.prepare('SELECT * FROM team_member_review_routes WHERE project_id = ?').get(projectId) as Route | undefined;
}

/** A changed owner, account or board must never redirect an existing authorization. */
export function activeMemberReviewRoute(db: Database.Database, projectId: string) {
  const route = savedRoute(db, projectId);
  if (!route?.source_column_id || !route.target_column_id) return null;
  const columns = reviewColumns(db, projectId);
  if (!columns || route.source_column_id !== columns.sourceColumnId || route.target_column_id !== columns.targetColumnId
    || !db.prepare(`SELECT 1 FROM team_members WHERE id = ? AND role = 'owner' AND hosted_account_id IS ?`)
      .get(route.owner_id, route.owner_account_id)
    || !teamMemberHasProjectCapability(db, route.owner_id, projectId, 'manage_task')) return null;
  return { ownerId: route.owner_id, revision: route.revision, columns };
}

export function readTeamMemberReviewRoute(store: StudioStore, credential: string, projectId: string): TeamMemberReviewRoute {
  const owner = requireTeamProjectCapability(store.db, credential, projectId, 'manage_members');
  if (owner.role !== 'owner') throw new Error('Team review settings are not permitted.');
  const row = savedRoute(store.db, projectId);
  const enabled = !!row?.source_column_id;
  const active = enabled ? activeMemberReviewRoute(store.db, projectId) : null;
  return { workspaceId: owner.workspaceId, projectId, memberId: owner.id, revision: row?.revision ?? 0, enabled,
    columns: !enabled ? reviewColumns(store.db, projectId) : active?.ownerId === owner.id ? active.columns : null };
}

/** A disabled route keeps its revision, so re-enabling cannot revive an earlier reservation. */
export function saveTeamMemberReviewRoute(store: StudioStore, credential: string, projectId: string,
  value: Record<string, unknown>): TeamMemberReviewRoute {
  const { workspaceId, memberId, expectedRevision, enabled, columns } = value;
  if (Object.keys(value).some(key => !['workspaceId', 'memberId', 'expectedRevision', 'enabled', 'columns'].includes(key))
    || typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0
    || expectedRevision === Number.MAX_SAFE_INTEGER || typeof enabled !== 'boolean'
    || (enabled ? !validReviewColumns(columns) : columns !== null)) throw new Error('Invalid request body');
  return store.db.transaction(() => {
    const current = readTeamMemberReviewRoute(store, credential, projectId);
    if (memberId !== current.memberId || workspaceId !== current.workspaceId)
      throw new Error('Team review settings are not permitted.');
    const selected = columns as TeamMemberReviewColumns | null;
    if (current.revision !== expectedRevision || enabled === current.enabled || (enabled && (!current.columns
      || selected?.sourceColumnId !== current.columns.sourceColumnId || selected.targetColumnId !== current.columns.targetColumnId)))
      throw new Error('Team review route changed. Reload before saving.');
    store.db.prepare(`INSERT INTO team_member_review_routes
      (project_id, owner_id, owner_account_id, revision, source_column_id, target_column_id)
      VALUES (?, ?, (SELECT hosted_account_id FROM team_members WHERE id = ?), ?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET owner_id = excluded.owner_id, owner_account_id = excluded.owner_account_id,
        revision = excluded.revision, source_column_id = excluded.source_column_id, target_column_id = excluded.target_column_id`)
      .run(projectId, memberId, memberId, expectedRevision + 1, selected?.sourceColumnId ?? null, selected?.targetColumnId ?? null);
    return readTeamMemberReviewRoute(store, credential, projectId);
  }).immediate();
}

import type Database from 'better-sqlite3';

/** Short-lived coordination only. Nothing here is an execution grant or a filesystem lock. */
export function installTeamWorkAreas(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS team_work_area_versions (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    area TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(project_id,area)
  );
  CREATE TABLE IF NOT EXISTS team_work_area_requests (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    area TEXT NOT NULL CHECK(area IN ('dependencies','schema','navigation')),
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, card_revision INTEGER NOT NULL,
    author_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK(reason IN ('add','change','remove')), requested_at INTEGER NOT NULL,
    approved_by TEXT REFERENCES team_members(id) ON DELETE CASCADE, starts_at INTEGER, expires_at INTEGER NOT NULL,
    invalidated INTEGER NOT NULL DEFAULT 0 CHECK(invalidated IN (0,1)),
    CHECK((approved_by IS NULL) = (starts_at IS NULL)), UNIQUE(project_id,area,card_id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS work_area_coordinator ON team_work_area_requests(project_id,area)
    WHERE approved_by IS NOT NULL;`);
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    const row = event === 'DELETE' ? 'OLD' : 'NEW';
    db.exec(`CREATE TRIGGER IF NOT EXISTS work_area_version_${event} AFTER ${event} ON team_work_area_requests
      WHEN EXISTS (SELECT 1 FROM team_projects WHERE project_id=${row}.project_id)
      BEGIN INSERT INTO team_work_area_versions(project_id,area,revision) VALUES(${row}.project_id,${row}.area,1)
        ON CONFLICT(project_id,area) DO UPDATE SET revision=revision+1; END;`);
  }
  // An old approval must not become live again when a change is undone or access is restored.
  const retire = (condition: string) => `DELETE FROM team_work_area_requests WHERE approved_by IS NULL AND (${condition});
    UPDATE team_work_area_requests SET invalidated=1 WHERE approved_by IS NOT NULL AND invalidated=0 AND (${condition});`;
  const watched = ['content_revision', 'archived_at', 'completed_at', 'column_id', 'assignee_member_id',
    'planned_due_date', 'title', 'description', 'planning_area', 'next_step'];
  db.exec(`CREATE TRIGGER IF NOT EXISTS work_area_card AFTER UPDATE OF ${watched.join(',')} ON cards
    WHEN ${watched.map(field => 'OLD.' + field + ' IS NOT NEW.' + field).join(' OR ')}
    BEGIN ${retire('card_id=OLD.id')} END;
  CREATE TRIGGER IF NOT EXISTS work_area_role AFTER UPDATE OF role,role_revision,revoked_at,hosted_account_id ON team_members
    WHEN OLD.role IS NOT NEW.role OR OLD.role_revision IS NOT NEW.role_revision OR OLD.revoked_at IS NOT NEW.revoked_at
      OR OLD.hosted_account_id IS NOT NEW.hosted_account_id
    BEGIN ${retire('author_id=OLD.id OR approved_by=OLD.id')} END;
  CREATE TRIGGER IF NOT EXISTS work_area_account AFTER UPDATE OF disabled_at ON hosted_accounts
    WHEN NEW.disabled_at IS NOT NULL
    BEGIN ${retire('EXISTS (SELECT 1 FROM team_members m WHERE m.hosted_account_id=OLD.id AND m.id IN (author_id,approved_by))')} END;
  CREATE TRIGGER IF NOT EXISTS work_area_grant AFTER DELETE ON team_project_capability_grants
    WHEN OLD.capability IN ('propose_plan','manage_task','accept_plan')
    BEGIN ${retire('project_id=OLD.project_id AND OLD.member_id IN (author_id,approved_by)')} END;
  CREATE TRIGGER IF NOT EXISTS work_area_member_end AFTER UPDATE OF state ON team_member_runs
    WHEN NEW.state IN ('succeeded','failed','cancelled','expired') AND OLD.state IS NOT NEW.state
    BEGIN UPDATE team_work_area_requests SET invalidated=1 WHERE card_id=NEW.card_id AND approved_by IS NOT NULL AND invalidated=0; END;
  CREATE TRIGGER IF NOT EXISTS work_area_session_end AFTER UPDATE OF state ON sessions
    WHEN OLD.state='running' AND NEW.state<>'running'
    BEGIN UPDATE team_work_area_requests SET invalidated=1 WHERE card_id=NEW.card_id AND approved_by IS NOT NULL AND invalidated=0; END;`);
  for (const table of ['team_project_permissions', 'team_project_defaults']) {
    for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
      const row = event === 'DELETE' ? 'OLD' : 'NEW';
      // Re-evaluate the override and project default for both participants.
      const lost = (id: string) => `EXISTS (SELECT 1 FROM team_members m WHERE m.id=team_work_area_requests.${id} AND m.role!='owner'
        AND COALESCE((SELECT access FROM team_project_permissions p WHERE p.project_id=${row}.project_id AND p.member_id=m.id),
          (SELECT access FROM team_project_defaults d WHERE d.project_id=${row}.project_id), 'edit')!='edit')`;
      db.exec(`CREATE TRIGGER IF NOT EXISTS work_area_${table}_${event} AFTER ${event} ON ${table}
        BEGIN ${retire(`project_id=${row}.project_id AND (${lost('author_id')} OR ${lost('approved_by')})`)} END;`);
    }
  }
}

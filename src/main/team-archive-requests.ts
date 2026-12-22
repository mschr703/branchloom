import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { ARCHIVE_CHANGED, ARCHIVE_INVALID, ARCHIVE_LIMIT, ARCHIVE_PAGE, type ArchiveRequest,
  type TeamArchiveReview } from '../shared/team-card-archive';
import { sharedTeamTitle } from './sensitive-content';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { teamMemberHasProjectCapability, type TeamMember } from './team-workspace';

/** Trash requests have their own table. An older app would otherwise list one as an archive request and accept it as such. */
export type RequestKind = 'archive' | 'trash';
const requestTable = (kind: RequestKind) => 'team_card_' + kind + '_requests';

/** Separate from planning proposals so an older reviewer cannot apply one as a plan edit. */
export function installTeamArchiveRequests(db: Database.Database) {
  for (const kind of ['archive', 'trash'] as const) db.exec(`CREATE TABLE IF NOT EXISTS ${requestTable(kind)} (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, author_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    base_revision INTEGER NOT NULL, base_stamp TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE(card_id, author_id)
  );
  CREATE INDEX IF NOT EXISTS idx_${kind}_requests_project ON ${requestTable(kind)}(project_id,author_id);`);
  // The receipts of a permanent removal outlive the card, so an exact retry is not mistaken for a new command.
  db.exec(`CREATE TABLE IF NOT EXISTS team_card_purges (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE, mutation_id TEXT NOT NULL, actor_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, payload_json TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, mutation_id)
  );
  CREATE TABLE IF NOT EXISTS team_card_archive_states (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    stamp TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
  );`);
  // An older request has no evidence of what the proposer reviewed. It
  // cannot safely be rebound to the card currently in the database.
  if (!(db.pragma('table_info(team_card_archive_requests)') as { name: string }[]).some(row => row.name === 'base_stamp'))
    db.exec('ALTER TABLE team_card_archive_requests ADD COLUMN base_stamp TEXT');
  // Keep the content revision used for QA evidence separate. A local date,
  // completion, move or undo must invalidate even an otherwise identical
  // archive preview. No timestamp or hash of private card data is exposed.
  const watched = ['content_revision', 'archived_at', 'planned_due_date', 'completed_at', 'column_id', 'position',
    'priority', 'assignee_member_id', 'title', 'description', 'planning_area', 'next_step', 'labels_json', 'wireframe_required'];
  db.exec(`INSERT INTO team_card_archive_states(card_id)
    SELECT c.id FROM team_projects t JOIN cards c ON c.project_id=t.project_id
    WHERE NOT EXISTS (SELECT 1 FROM team_card_archive_states WHERE card_id=c.id);
  DELETE FROM team_card_archive_requests WHERE NOT EXISTS (
    SELECT 1 FROM team_card_archive_states s WHERE s.card_id=team_card_archive_requests.card_id
      AND s.stamp=team_card_archive_requests.base_stamp);
  CREATE TRIGGER IF NOT EXISTS archive_state_shared AFTER INSERT ON team_projects
    BEGIN INSERT INTO team_card_archive_states(card_id) SELECT id FROM cards WHERE project_id=NEW.project_id; END;
  CREATE TRIGGER IF NOT EXISTS archive_state_unlinked AFTER DELETE ON team_projects
    BEGIN DELETE FROM team_card_archive_states WHERE card_id IN (SELECT id FROM cards WHERE project_id=OLD.project_id); END;
  CREATE TRIGGER IF NOT EXISTS archive_state_new AFTER INSERT ON cards
    WHEN EXISTS (SELECT 1 FROM team_projects WHERE project_id=NEW.project_id)
    BEGIN INSERT INTO team_card_archive_states(card_id) VALUES(NEW.id); END;
  CREATE TRIGGER IF NOT EXISTS archive_state_changed AFTER UPDATE OF ${watched.join(',')} ON cards
    WHEN ${watched.map(field => 'OLD.' + field + ' IS NOT NEW.' + field).join(' OR ')}
    BEGIN UPDATE team_card_archive_states SET stamp=lower(hex(randomblob(16))) WHERE card_id=NEW.id; END;
  CREATE TRIGGER IF NOT EXISTS archive_state_column AFTER UPDATE OF name,auto_start ON columns
    WHEN OLD.name IS NOT NEW.name OR OLD.auto_start IS NOT NEW.auto_start
    BEGIN UPDATE team_card_archive_states SET stamp=lower(hex(randomblob(16)))
      WHERE card_id IN (SELECT id FROM cards WHERE column_id=NEW.id); END;
`);
  for (const kind of ['archive', 'trash'] as const) invalidateRequests(db, kind);
}

function invalidateRequests(db: Database.Database, kind: RequestKind) {
  const requests = requestTable(kind);
  db.exec(`CREATE TRIGGER IF NOT EXISTS ${kind}_state_invalidate AFTER UPDATE OF stamp ON team_card_archive_states
    BEGIN DELETE FROM ${requests} WHERE card_id=NEW.card_id; END;
  CREATE TRIGGER IF NOT EXISTS ${kind}_request_member AFTER UPDATE OF role,role_revision,revoked_at,hosted_account_id ON team_members
    WHEN OLD.role IS NOT NEW.role OR OLD.role_revision IS NOT NEW.role_revision
      OR OLD.revoked_at IS NOT NEW.revoked_at OR OLD.hosted_account_id IS NOT NEW.hosted_account_id
    BEGIN DELETE FROM ${requests} WHERE author_id=OLD.id; END;
  CREATE TRIGGER IF NOT EXISTS ${kind}_request_disabled AFTER UPDATE OF disabled_at ON hosted_accounts
    WHEN NEW.disabled_at IS NOT NULL
    BEGIN DELETE FROM ${requests} WHERE author_id IN (SELECT id FROM team_members WHERE hosted_account_id=OLD.id); END;
  CREATE TRIGGER IF NOT EXISTS ${kind}_request_grant AFTER DELETE ON team_project_capability_grants
    WHEN OLD.capability='propose_plan'
    BEGIN DELETE FROM ${requests} WHERE project_id=OLD.project_id AND author_id=OLD.member_id; END;`);
  // A later regrant must never bring back a request made before access was withdrawn.
  for (const table of ['team_project_permissions', 'team_project_defaults']) {
    for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
      const row = event === 'DELETE' ? 'OLD' : 'NEW';
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${kind}_request_${table}_${event} AFTER ${event} ON ${table}
        BEGIN DELETE FROM ${requests} WHERE project_id=${row}.project_id
          ${table === 'team_project_permissions' ? 'AND author_id=' + row + '.member_id' : ''}
          AND COALESCE((SELECT access FROM team_project_permissions p WHERE p.project_id=${requests}.project_id
            AND p.member_id=${requests}.author_id), (SELECT access FROM team_project_defaults d
              WHERE d.project_id=${requests}.project_id), 'edit')!='edit'; END;`);
    }
  }
}

export function safeArchiveTitle(value: string) {
  return suspiciousTeamPlanText(value) ? '[Sensitive title hidden]' : sharedTeamTitle(value) || '—';
}

export function hasArchiveRequests(db: Database.Database, actor: TeamMember, projectId: string, kind: RequestKind = 'archive'): boolean {
  return (actor.role === 'owner' || actor.role === 'admin') &&
    !!db.prepare(`SELECT 1 FROM ${requestTable(kind)} WHERE project_id=? LIMIT 1`).get(projectId) &&
    teamMemberHasProjectCapability(db, actor.id, projectId, 'manage_task') &&
    teamMemberHasProjectCapability(db, actor.id, projectId, 'accept_plan');
}

/** Only called after manager authorization. Never include these reasons in a board or event stream. */
export function readArchiveRequests(db: Database.Database, projectId: string, kind: RequestKind = 'archive'): ArchiveRequest[] {
  const rows = db.prepare(`SELECT r.id,r.card_id AS cardId,c.title,m.display_name AS authorName,
      r.base_stamp AS archiveStamp,col.name AS columnName,c.planned_due_date AS plannedDueDate,c.completed_at AS completedAt,
      r.base_revision AS revision,r.reason,r.created_at AS createdAt
    FROM ${requestTable(kind)} r JOIN cards c ON c.id=r.card_id AND c.project_id=r.project_id
    JOIN team_card_archive_states s ON s.card_id=c.id AND s.stamp=r.base_stamp
    JOIN columns col ON col.id=c.column_id AND col.project_id=r.project_id
    JOIN team_members m ON m.id=r.author_id AND m.revoked_at IS NULL
    WHERE r.project_id=? AND c.archived_at IS NULL AND c.content_revision=r.base_revision
    ORDER BY r.created_at,r.id LIMIT ?`).all(projectId, ARCHIVE_PAGE) as ArchiveRequest[];
  return rows.map(row => ({ ...row, title: safeArchiveTitle(row.title), columnName: safeArchiveTitle(row.columnName),
    authorName: safeArchiveTitle(row.authorName),
    reason: suspiciousTeamPlanText(row.reason) ? '—' : row.reason }));
}

/** Call within the authenticated card command transaction. Only acceptance needs the store transition. */
export function reviewArchiveRequest(db: Database.Database, command: TeamArchiveReview, now: string, kind: RequestKind = 'archive') {
  const requests = requestTable(kind);
  const { projectId, cardId, expectedRevision, expectedMemberId: memberId } = command;
  if (command.action === 'propose') {
    if (suspiciousTeamPlanText(command.reason)) throw Error(ARCHIVE_INVALID);
    const pending = db.prepare(`SELECT COUNT(*) AS total,COUNT(*) FILTER (WHERE author_id=?) AS own,
      COUNT(*) FILTER (WHERE author_id=? AND card_id=?) AS duplicate
      FROM ${requests} WHERE project_id=?`).get(memberId, memberId, cardId, projectId) as
      { total: number; own: number; duplicate: number };
    if (pending.total >= ARCHIVE_PAGE || pending.own >= 10 || pending.duplicate) throw Error(ARCHIVE_LIMIT);
    db.prepare(`INSERT INTO ${requests} (id,project_id,card_id,author_id,base_revision,base_stamp,reason,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), projectId, cardId, memberId, expectedRevision, command.expectedArchiveStamp,
        command.reason, now);
    return;
  }
  const author = db.prepare(`SELECT author_id FROM ${requests}
    WHERE id=? AND project_id=? AND card_id=? AND base_revision=? AND base_stamp=?`).pluck()
    .get(command.requestId, projectId, cardId, expectedRevision, command.expectedArchiveStamp);
  if (typeof author !== 'string' || author === memberId ||
      (command.action === 'accept' && !teamMemberHasProjectCapability(db, author, projectId, 'propose_plan')))
    throw Error(ARCHIVE_CHANGED);
  if (command.action === 'reject') db.prepare(`DELETE FROM ${requests} WHERE id=?`).run(command.requestId);
  // On acceptance the card update trigger invalidates all requests for that old revision.
}

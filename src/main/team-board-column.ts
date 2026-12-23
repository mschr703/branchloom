import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { TeamBoardSnapshot } from '../shared/team-board';
import { checkedColumnChange, checkedColumnOrder, TEAM_COLUMN_CONFLICT, validColumnTint, validColumnRevision,
  type TeamBoardColumn, type TeamColumnReceipt } from '../shared/team-board-column';
import { sharedTeamTitle } from './sensitive-content';
import { sharedColumnLook } from './column-plan';
import type { StudioStore } from './store';
import { requireTeamProjectCapability } from './team-workspace';

export function installTeamColumnRevisions(db: Database.Database): void {
  const fields = db.pragma('table_info(columns)') as { name: string }[];
  if (!fields.some(field => field.name === 'team_revision'))
    db.exec('ALTER TABLE columns ADD COLUMN team_revision INTEGER NOT NULL DEFAULT 0');
  // Local host edits and changes made from another team device must invalidate the same preview.
  db.exec(`CREATE TRIGGER IF NOT EXISTS team_column_revision
    AFTER UPDATE OF name, tint, auto_start ON columns
    WHEN OLD.name IS NOT NEW.name OR OLD.tint IS NOT NEW.tint OR OLD.auto_start IS NOT NEW.auto_start
    BEGIN UPDATE columns SET team_revision = OLD.team_revision + 1 WHERE id = NEW.id; END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS team_column_position_revision
    AFTER UPDATE OF position ON columns WHEN OLD.position IS NOT NEW.position
    BEGIN UPDATE columns SET team_revision = team_revision + 1 WHERE id = NEW.id; END;`);
}

/** Covers insertions, removals, renames and an order that was changed and then changed back. */
export function columnOrderRevision(db: Database.Database, projectId: string): string {
  const sequence = db.prepare('SELECT id, team_revision FROM columns WHERE project_id=? ORDER BY position, id').raw().all(projectId);
  return createHash('sha256').update(JSON.stringify(sequence)).digest('hex');
}

export function reorderTeamColumn(store: StudioStore, credential: string, input: unknown) {
  const { workspaceId, projectId, expectedMemberId, columnId, targetColumnId, expectedOrder } = checkedColumnOrder(input);
  const db = store.db;
  return db.transaction(() => {
    const member = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
    if (member.workspaceId !== workspaceId || member.id !== expectedMemberId ||
      (member.role !== 'owner' && member.role !== 'admin')) throw Error('Team action is not permitted.');
    try { store.reorderColumn({ id: columnId, projectId, workspaceId, expectedOrder, targetColumnId }); }
    catch { throw Error(TEAM_COLUMN_CONFLICT); }
    return { columnId, targetColumnId, columnOrderRevision: columnOrderRevision(db, projectId) };
  }).immediate();
}

/** Extend only the authenticated board. Keep the existing sanitized names. Local agent settings stay out; the coordinator adds the program of a column. */
export function teamBoardColumns(db: Database.Database, projectId: string, columns: TeamBoardSnapshot['columns']): TeamBoardColumn[] {
  const rows = db.prepare('SELECT id, tint, purpose, symbol, team_revision FROM columns WHERE project_id = ?')
    .all(projectId) as { id: string; tint: unknown; purpose: unknown; symbol: unknown; team_revision: unknown }[];
  const byId = new Map(rows.map(row => [row.id, row]));
  return columns.map(column => {
    const row = byId.get(column.id);
    if (!row || !validColumnTint(row.tint) || !validColumnRevision(row.team_revision)) throw Error(TEAM_COLUMN_CONFLICT);
    return { ...column, tint: row.tint, revision: row.team_revision, ...sharedColumnLook(row) };
  });
}

export function changeTeamColumn(store: StudioStore, credential: string, input: unknown): TeamColumnReceipt {
  const { workspaceId, projectId, expectedMemberId, columnId, expectedRevision, name, tint } = checkedColumnChange(input);
  if (name !== undefined && sharedTeamTitle(name) !== name) throw Error('Invalid request body');
  const db = store.db;
  return db.transaction(() => {
    const member = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
    if (member.workspaceId !== workspaceId || member.id !== expectedMemberId ||
      (member.role !== 'owner' && member.role !== 'admin')) throw Error('Team action is not permitted.');
    const revision = db.prepare('SELECT team_revision FROM columns WHERE project_id = ? AND id = ?').pluck();
    if (revision.get(projectId, columnId) !== expectedRevision) throw Error(TEAM_COLUMN_CONFLICT);
    // Reuse the local duplicate, queue and required-review guards. No launch or card-move command.
    const before = store.column(columnId);
    if (name?.toLowerCase() === 'to do' && name !== before.name && store.projectQueue(projectId).state !== 'off')
      throw Error(TEAM_COLUMN_CONFLICT);
    let updated;
    try { updated = store.updateColumn({ id: columnId, name, tint }); }
    catch { throw Error(TEAM_COLUMN_CONFLICT); }
    if (revision.get(projectId, columnId) !== expectedRevision + 1 || updated.agentId !== before.agentId ||
      updated.autoStart !== before.autoStart || updated.model !== before.model || updated.effort !== before.effort)
      throw Error(TEAM_COLUMN_CONFLICT);
    return { columnId, revision: expectedRevision + 1, name: sharedTeamTitle(updated.name), tint: updated.tint ?? 'default' };
  }).immediate();
}

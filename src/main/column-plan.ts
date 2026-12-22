import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { checkedColumnPlan, checkedTeamColumnPlan, columnLook, columnNameKey, COLUMN_LIMIT, COLUMN_NAME_LIMIT, COLUMN_PLAN_REFUSED,
  type ColumnLook, type ColumnPlan, type ColumnPlanReceipt } from '../shared/column-plan';
import { TEAM_COLUMN_CONFLICT } from '../shared/team-board-column';
import type { Column } from '../shared/types';
import { pendingReview, requireReviewedColumn } from './board-reviews';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { columnOrderRevision } from './team-board-column';
import { requireTeamProjectCapability } from './team-workspace';

export function installColumnLook(db: Database.Database): void {
  const fields = db.pragma('table_info(columns)') as { name: string }[];
  if (!fields.some(field => field.name === 'purpose')) db.exec("ALTER TABLE columns ADD COLUMN purpose TEXT NOT NULL DEFAULT ''");
  if (!fields.some(field => field.name === 'symbol')) db.exec("ALTER TABLE columns ADD COLUMN symbol TEXT NOT NULL DEFAULT 'default'");
  // Same revision as name and color. Both triggers write the same next number when one update changes all of them.
  db.exec(`CREATE TRIGGER IF NOT EXISTS team_column_look_revision AFTER UPDATE OF purpose, symbol ON columns
    WHEN OLD.purpose IS NOT NEW.purpose OR OLD.symbol IS NOT NEW.symbol
    BEGIN UPDATE columns SET team_revision = OLD.team_revision + 1 WHERE id = NEW.id; END;`);
}

/** What each column is for, in board order. Only columns with a stated purpose. */
export function columnPurposes(db: Database.Database, projectId: string): { id: string; name: string; purpose: string }[] {
  return db.prepare("SELECT id, name, purpose FROM columns WHERE project_id = ? AND purpose <> '' ORDER BY position, id")
    .all(projectId) as { id: string; name: string; purpose: string }[];
}

/** Applies a compared board completely or not at all. It never touches agents, automatic starts or cards. */
export function applyColumnPlan(store: StudioStore, input: ColumnPlan): ColumnPlanReceipt {
  const { projectId, workspaceId, expectedOrder, columns } = checkedColumnPlan(input);
  const { changed, queue: queueActive, name: nameTaken, limit } = COLUMN_PLAN_REFUSED;
  const db = store.db;
  return db.transaction(() => {
    store.project(projectId);
    const team = db.prepare('SELECT workspace_id FROM team_projects WHERE project_id=?').pluck().get(projectId) ?? null;
    const before = db.prepare('SELECT id, name, tint, purpose, symbol FROM columns WHERE project_id = ? ORDER BY position, id')
      .all(projectId) as (Pick<Column, 'id' | 'name'> & { tint: string; purpose: string; symbol: string })[];
    const kept = columns.filter(item => item.id !== null).map(item => item.id);
    if (team !== workspaceId || expectedOrder !== columnOrderRevision(db, projectId) || kept.length !== before.length ||
      !before.every(item => kept.includes(item.id))) throw Error(changed);
    const added = columns.length - kept.length;
    if (added && columns.length > COLUMN_LIMIT) throw Error(limit);
    const queue = store.projectQueue(projectId).state;
    const moved = added > 0 || before.some((item, index) => item.id !== kept[index]);
    if (moved && queue === 'running') throw Error(queueActive);

    const known = new Map(before.map(item => [item.id, item]));
    const names = columns.map(item => columnNameKey(item.name));
    const update = db.prepare('UPDATE columns SET name = ?, tint = ?, purpose = ?, symbol = ? WHERE id = ?');
    const insert = db.prepare(`INSERT INTO columns (id, project_id, name, position, auto_start, agent_id, model, effort, tint, purpose, symbol)
      VALUES (?, ?, ?, ?, 0, NULL, NULL, NULL, ?, ?, ?)`);
    const place = db.prepare('UPDATE columns SET position = ? WHERE id = ? AND position <> ?');
    columns.forEach((item, position) => {
      const old = item.id === null ? undefined : known.get(item.id);
      if (item.name !== old?.name) {
        const key = columnNameKey(item.name);
        if (item.name.length > COLUMN_NAME_LIMIT || names.indexOf(key) !== names.lastIndexOf(key)) throw Error(nameTaken);
        // The queue finds its first column by this name.
        if (queue !== 'off' && [item.name, old?.name ?? ''].some(name => columnNameKey(name) === 'to do')) throw Error(queueActive);
        if (old) requireReviewedColumn(db, projectId, old.id, item.name);
      }
      if (!old) insert.run(randomUUID(), projectId, item.name, position, item.tint, item.purpose, item.symbol);
      else {
        if (item.name !== old.name || item.tint !== old.tint || item.purpose !== old.purpose || item.symbol !== old.symbol)
          update.run(item.name, item.tint, item.purpose, item.symbol, old.id);
        if (moved) place.run(position, old.id, position);
      }
    });
    return { columnOrderRevision: columnOrderRevision(db, projectId) };
  }).immediate();
}

/** The purpose is visible to everyone in the project, like the name. Protected text is replaced the same way. */
export const sharedColumnLook = (row: { purpose?: unknown; symbol?: unknown }): ColumnLook => {
  const look = columnLook(row);
  return look.purpose ? { ...look, purpose: sharedTeamTitle(look.purpose) } : look;
};

export function applyTeamColumnPlan(store: StudioStore, credential: string, input: unknown): ColumnPlanReceipt {
  const { expectedMemberId, ...plan } = checkedTeamColumnPlan(input);
  const db = store.db;
  return db.transaction(() => {
    const member = requireTeamProjectCapability(db, credential, plan.projectId, 'manage_task');
    if (member.workspaceId !== plan.workspaceId || member.id !== expectedMemberId ||
      (member.role !== 'owner' && member.role !== 'admin')) throw Error('Team action is not permitted.');
    const rows = db.prepare('SELECT id, name, purpose FROM columns WHERE project_id = ?').all(plan.projectId) as
      { id: string; name: string; purpose: string }[];
    const current = new Map(rows.map(row => [row.id, row]));
    const columns = plan.columns.map(item => {
      const old = item.id === null ? undefined : current.get(item.id);
      // Other devices only saw the checked text. Sending it back is not a change.
      const same = (value: string, stored?: string) => stored !== undefined && value === sharedTeamTitle(stored);
      const name = same(item.name, old?.name) ? old!.name : item.name;
      const purpose = same(item.purpose, old?.purpose) ? old!.purpose : item.purpose;
      if ((name !== old?.name && sharedTeamTitle(name) !== name) ||
        (purpose !== old?.purpose && sharedTeamTitle(purpose) !== purpose)) throw Error('Invalid request body');
      return { ...item, name, purpose };
    });
    try { return applyColumnPlan(store, { ...plan, columns }); }
    catch (reason) { throw reason instanceof Error && reason.message === pendingReview ? reason : Error(TEAM_COLUMN_CONFLICT); }
  }).immediate();
}

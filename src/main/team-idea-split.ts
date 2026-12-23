import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { IdeaPart, IdeaSplitResult, IdeaSplitRole } from '../shared/idea-split';
import { TEAM_ORDER_CHANGED } from '../shared/team-run-order';
import { placeTeamIdea } from './team-idea-order';

type SplitRow = { source_id: string; task_id: string; rule_id: string; undo: number };

/** Both parts are ordinary collected ideas. The original counts as taken, so every existing lock already keeps it from becoming a card. */
export function installTeamIdeaSplits(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS team_idea_splits (
    source_id TEXT PRIMARY KEY REFERENCES team_trello_ideas(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    task_id TEXT NOT NULL UNIQUE REFERENCES team_trello_ideas(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL UNIQUE REFERENCES team_trello_ideas(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES team_members(id), split_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_team_idea_splits_project ON team_idea_splits(project_id);`);
}

/** The Trello cards of one project whose text lives on in two parts. An import straight to the board has to know them as well. */
export const TEAM_SPLIT_SOURCES = 'SELECT t.source_id, t.id AS idea_id FROM team_idea_splits s JOIN team_trello_ideas t ON t.id=s.source_id WHERE s.project_id=?';

/** A part keeps its text for good, so only a transfer can make it somebody's work. */
const splitsOf = (db: Database.Database, projectId: string) =>
  db.prepare(`SELECT s.source_id, s.task_id, s.rule_id, NOT EXISTS (SELECT 1 FROM team_trello_ideas t
      WHERE t.id IN (s.task_id, s.rule_id) AND (t.promoted_at IS NOT NULL OR t.card_id IS NOT NULL)) AS undo
    FROM team_idea_splits s WHERE s.project_id=?`).all(projectId) as SplitRow[];

export const dividedTeamIdeas = (db: Database.Database, projectId: string) => new Set(splitsOf(db, projectId).map(row => row.source_id));

export function teamIdeaSplitRoles(db: Database.Database, projectId: string, mayUndo: boolean): Map<string, IdeaSplitRole> {
  return new Map(splitsOf(db, projectId).flatMap((row): [string, IdeaSplitRole][] => [
    [row.source_id, { role: 'source', taskId: row.task_id, ruleId: row.rule_id, undo: mayUndo && !!row.undo }],
    [row.task_id, { role: 'task', sourceId: row.source_id }],
    [row.rule_id, { role: 'rule', sourceId: row.source_id }],
  ]));
}

/** The parts of an earlier confirmation, in case its answer got lost. Another division of the same idea is a conflict. */
export function sameTeamIdeaSplit(db: Database.Database, projectId: string, ideaId: string, parts: { task: IdeaPart; rule: IdeaPart }): IdeaSplitResult | undefined {
  const row = splitsOf(db, projectId).find(item => item.source_id === ideaId);
  if (!row) return undefined;
  const same = (id: string, { title, body }: IdeaPart) => db.prepare('SELECT 1 FROM team_trello_ideas WHERE id=? AND title=? AND description=?').get(id, title, body);
  if (!same(row.task_id, parts.task) || !same(row.rule_id, parts.rule)) throw Error(TEAM_ORDER_CHANGED);
  return { taskId: row.task_id, ruleId: row.rule_id };
}

/** Call it inside the transaction that has checked the right. */
export function divideTeamIdea(db: Database.Database, projectId: string, actorId: string, ideaId: string, { task, rule }: { task: IdeaPart; rule: IdeaPart }): IdeaSplitResult {
  const source = db.prepare(`SELECT source_id, list_name FROM team_trello_ideas t WHERE project_id=? AND id=? AND promoted_at IS NULL AND card_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM trello_imports i WHERE i.project_id=t.project_id AND i.source_id=t.source_id)
    AND NOT EXISTS (SELECT 1 FROM team_idea_splits s WHERE t.id IN (s.task_id, s.rule_id))`).get(projectId, ideaId) as { source_id: string; list_name: string | null } | undefined;
  if (!source) throw Error(TEAM_ORDER_CHANGED);
  const now = new Date().toISOString(), taskId = randomUUID(), ruleId = randomUUID();
  const insert = db.prepare('INSERT INTO team_trello_ideas (id, project_id, source_id, title, description, list_name, actor_id, created_at) VALUES (?,?,?,?,?,?,?,?)');
  insert.run(taskId, projectId, source.source_id + ':task', task.title, task.body, source.list_name, actorId, now);
  insert.run(ruleId, projectId, source.source_id + ':rule', rule.title, rule.body, source.list_name, actorId, now);
  db.prepare('UPDATE team_trello_ideas SET promoted_at=?, promoted_by=? WHERE id=?').run(now, actorId, ideaId);
  db.prepare('INSERT INTO team_idea_splits (source_id, project_id, task_id, rule_id, actor_id, split_at) VALUES (?,?,?,?,?,?)').run(ideaId, projectId, taskId, ruleId, actorId, now);
  // Both stay where the team put the original instead of going to the end of a long list.
  for (const part of [taskId, ruleId]) placeTeamIdea(db, projectId, { action: 'order', ideaId: part, targetId: ideaId, after: true });
  return { taskId, ruleId };
}

/** Opens the original again. Only the two open parts disappear. */
export function reuniteTeamIdea(db: Database.Database, projectId: string, ideaId: string) {
  const row = splitsOf(db, projectId).find(item => item.source_id === ideaId);
  if (!row?.undo) throw Error(TEAM_ORDER_CHANGED);
  db.prepare('DELETE FROM team_trello_ideas WHERE project_id=? AND id IN (?, ?)').run(projectId, row.task_id, row.rule_id);
  db.prepare('UPDATE team_trello_ideas SET promoted_at=NULL, promoted_by=NULL WHERE project_id=? AND id=?').run(projectId, ideaId);
}

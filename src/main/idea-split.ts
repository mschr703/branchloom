import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { IDEA_NOTES_LIMIT } from '../shared/ideas';
import type { IdeaPart, IdeaSplitInput, IdeaSplitResult, IdeaSplitRole } from '../shared/idea-split';
import type { StudioStore } from './store';

type SplitRow = { source_id: string; task_id: string; rule_id: string };

/** The link of the original to its task lives in idea_match_links as well, which already protects a linked source everywhere. */
export function installIdeaSplits(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS idea_splits (
    source_id TEXT PRIMARY KEY REFERENCES ideas(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL UNIQUE REFERENCES ideas(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL UNIQUE REFERENCES ideas(id) ON DELETE CASCADE,
    split_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_idea_splits_project ON idea_splits(project_id);`);
}

const splitsOf = (db: Database.Database, projectId: string) =>
  db.prepare('SELECT source_id, task_id, rule_id FROM idea_splits WHERE project_id=?').all(projectId) as SplitRow[];

/** An edited, placed, linked or transferred part is somebody's work and must not disappear. */
function usedParts(db: Database.Database, projectId: string): Set<string> {
  return new Set(db.prepare(`SELECT i.id FROM idea_splits s JOIN ideas i ON i.id IN (s.task_id, s.rule_id)
      WHERE s.project_id=@projectId AND (i.updated_at<>s.split_at OR i.card_id IS NOT NULL OR i.turns_json<>'[]')
    UNION SELECT idea_id FROM whiteboard_nodes WHERE project_id=@projectId AND idea_id IS NOT NULL
    UNION SELECT source_id FROM idea_match_links WHERE project_id=@projectId AND source_kind='idea'
    UNION SELECT idea_id FROM idea_match_links WHERE project_id=@projectId
      AND NOT (source_kind='idea' AND source_id IN (SELECT source_id FROM idea_splits WHERE project_id=@projectId))
    UNION SELECT j.value ->> 'id' FROM ideas i, json_each(i.synthesis_sources_json) j WHERE i.project_id=@projectId`)
    .pluck().all({ projectId }) as string[]);
}

const canUndo = (used: Set<string>, row: SplitRow) => !used.has(row.task_id) && !used.has(row.rule_id);

export function ideaSplitRoles(db: Database.Database, projectId: string): Map<string, IdeaSplitRole> {
  const rows = splitsOf(db, projectId), used = rows.length ? usedParts(db, projectId) : new Set<string>();
  return new Map(rows.flatMap((row): [string, IdeaSplitRole][] => [
    [row.source_id, { role: 'source', taskId: row.task_id, ruleId: row.rule_id, undo: canUndo(used, row) }],
    [row.task_id, { role: 'task', sourceId: row.source_id }],
    [row.rule_id, { role: 'rule', sourceId: row.source_id }],
  ]));
}

function part(value: IdeaPart): IdeaPart {
  const { title, body } = value ?? {};
  if (typeof title !== 'string' || !title.trim() || title.length > 160 || typeof body !== 'string' || body.length > IDEA_NOTES_LIMIT || /\0/.test(title + body))
    throw new Error('Regel und Aufgabe brauchen je einen Titel mit höchstens 160 Zeichen.');
  return { title: title.trim(), body: body.trim() };
}

/** Saves both parts as open notes. No card, no plan and no agent run comes from this. */
export function splitIdea(store: StudioStore, input: IdeaSplitInput): IdeaSplitResult {
  if (!input || input.confirmed !== true || typeof input.projectId !== 'string' || typeof input.ideaId !== 'string')
    throw new Error('Die Teilung braucht eine Bestätigung.');
  const task = part(input.task), rule = part(input.rule), { projectId, ideaId } = input, { db } = store;
  return db.transaction((): IdeaSplitResult => {
    store.project(projectId);
    const read = db.prepare('SELECT title, body, category, card_id, updated_at, synthesis_sources_json FROM ideas WHERE project_id=? AND id=?');
    const same = (id: string, wanted: IdeaPart) => {
      const saved = read.get(projectId, id) as IdeaPart | undefined;
      return saved?.title === wanted.title && saved.body === wanted.body;
    };
    // A lost answer may be repeated. The same parts are the same split.
    const before = splitsOf(db, projectId).find(row => row.source_id === ideaId);
    if (before) {
      if (same(before.task_id, task) && same(before.rule_id, rule)) return { taskId: before.task_id, ruleId: before.rule_id };
      throw new Error('Diese Notiz ist bereits aufgeteilt.');
    }
    const source = read.get(projectId, ideaId) as { category: string; card_id: string | null; updated_at: string; synthesis_sources_json: string } | undefined;
    if (!source || source.updated_at !== input.expectedUpdatedAt) throw new Error('Die Notiz hat sich geändert. Bitte erneut prüfen.');
    if (source.card_id || source.synthesis_sources_json !== '[]' ||
        db.prepare("SELECT 1 FROM whiteboard_nodes WHERE project_id=? AND idea_id=?").get(projectId, ideaId) ||
        db.prepare('SELECT 1 FROM idea_splits WHERE task_id=@ideaId OR rule_id=@ideaId').get({ ideaId }) ||
        db.prepare("SELECT 1 FROM idea_match_links WHERE project_id=@projectId AND (idea_id=@ideaId OR source_kind='idea' AND source_id=@ideaId)").get({ projectId, ideaId }))
      throw new Error('Diese Notiz ist bereits verbunden oder übernommen und lässt sich nicht mehr aufteilen.');
    const now = new Date().toISOString(), taskId = randomUUID(), ruleId = randomUUID();
    const insert = db.prepare(`INSERT INTO ideas (id, project_id, title, body, category, turns_json, card_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, '[]', NULL, ?, ?)`);
    insert.run(taskId, projectId, task.title, task.body, source.category, now, now);
    insert.run(ruleId, projectId, rule.title, rule.body, source.category, now, now);
    db.prepare('INSERT INTO idea_splits (source_id, project_id, task_id, rule_id, split_at) VALUES (?, ?, ?, ?, ?)').run(ideaId, projectId, taskId, ruleId, now);
    db.prepare("INSERT INTO idea_match_links (project_id, idea_id, source_kind, source_id, linked_at) VALUES (?, ?, 'idea', ?, ?)").run(projectId, taskId, ideaId, now);
    return { taskId, ruleId };
  }).immediate();
}

/** Opens the original again. Only the two unchanged copies disappear. */
export function undoIdeaSplit(store: StudioStore, { projectId, ideaId }: { projectId: string; ideaId: string }): void {
  const { db } = store;
  db.transaction(() => {
    const row = splitsOf(db, projectId).find(item => item.source_id === ideaId);
    if (!row) throw new Error('Diese Notiz ist nicht aufgeteilt.');
    if (!canUndo(usedParts(db, projectId), row)) throw new Error('Regel oder Aufgabe wurde bereits bearbeitet. Die Teilung bleibt deshalb bestehen.');
    db.prepare("DELETE FROM idea_match_links WHERE project_id=? AND source_kind='idea' AND source_id=?").run(projectId, ideaId);
    db.prepare('DELETE FROM ideas WHERE project_id=? AND id IN (?, ?)').run(projectId, row.task_id, row.rule_id);
  }).immediate();
}

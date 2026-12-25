import type Database from 'better-sqlite3';
import { readProposal, type GoalCard, type GoalProposal, type ProjectGoal } from '../shared/project-goal';

export function installProjectGoals(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS project_goals (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL, text TEXT NOT NULL, signs_json TEXT NOT NULL, draft_json TEXT, created_at TEXT NOT NULL, reached_at TEXT
  );
  CREATE INDEX IF NOT EXISTS project_goals_project ON project_goals(project_id);
  CREATE TABLE IF NOT EXISTS project_goal_cards (
    goal_id TEXT NOT NULL REFERENCES project_goals(id) ON DELETE CASCADE, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, signs_json TEXT NOT NULL, PRIMARY KEY (goal_id, card_id)
  );
  CREATE INDEX IF NOT EXISTS project_goal_cards_card ON project_goal_cards(card_id)`);
}

interface Row { id: string; title: string; text: string; signs: string; draft: string | null; createdAt: string; reachedAt: string | null }

/** The goals of a project, the oldest first. A card in the trash is not named, but it comes back with its place. */
export function projectGoals(db: Database.Database, projectId: string): ProjectGoal[] {
  const rows = db.prepare(`SELECT id, title, text, signs_json AS signs, draft_json AS draft, created_at AS createdAt, reached_at AS reachedAt
    FROM project_goals WHERE project_id = ? ORDER BY rowid`).all(projectId) as Row[];
  if (!rows.length) return [];
  const cards = new Map<string, GoalCard[]>(rows.map(row => [row.id, []]));
  for (const { goalId, cardId, signs } of db.prepare(`SELECT g.goal_id AS goalId, g.card_id AS cardId, g.signs_json AS signs FROM project_goal_cards g JOIN project_goals p ON p.id = g.goal_id
    WHERE p.project_id = ? AND g.card_id NOT IN (SELECT card_id FROM local_card_trash) ORDER BY g.position`).all(projectId) as { goalId: string; cardId: string; signs: string }[])
    cards.get(goalId)!.push({ cardId, signs: JSON.parse(signs) as number[] });
  return rows.map(({ id, title, text, signs, draft, createdAt, reachedAt }) => ({ id, title, text, signs: JSON.parse(signs) as string[], cards: cards.get(id)!,
    ...(draft && { draft: readProposal(JSON.parse(draft)) }), createdAt, ...(reachedAt && { reachedAt }) }));
}

/** The open goal that a card works towards, in the words an agent needs. */
export function cardGoal(db: Database.Database, { id, projectId }: { id: string; projectId: string }) {
  const goal = projectGoals(db, projectId).find(item => !item.reachedAt && item.cards.some(card => card.cardId === id));
  if (!goal) return null;
  const title = db.prepare('SELECT title FROM cards WHERE id = ?').pluck();
  return { title: goal.title, text: goal.text, brings: goal.cards.find(card => card.cardId === id)!.signs.flatMap(sign => goal.signs[sign] ?? []),
    others: goal.cards.flatMap(card => card.cardId === id ? [] : [title.get(card.cardId) as string]) };
}

const bare = 'NOT EXISTS (SELECT 1 FROM project_goal_cards WHERE goal_id = project_goals.id)';
/** Without cards of its own, the goal is only as real as its draft, so it carries the words of the draft. */
export function saveGoalDraft(db: Database.Database, goal: { id: string; projectId: string }, draft: GoalProposal | null, at: string): void {
  if (!draft) { db.prepare('UPDATE project_goals SET draft_json = NULL WHERE id = ?').run(goal.id); return; }
  db.prepare(`INSERT INTO project_goals (id, project_id, title, text, signs_json, draft_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET draft_json = excluded.draft_json, title = CASE WHEN ${bare} THEN excluded.title ELSE title END,
      text = CASE WHEN ${bare} THEN excluded.text ELSE text END, signs_json = CASE WHEN ${bare} THEN excluded.signs_json ELSE signs_json END`).run(goal.id, goal.projectId, draft.title, draft.text, JSON.stringify(draft.signs), JSON.stringify(draft), at);
}

export function addGoalCards(db: Database.Database, goalId: string, { title, text, signs }: Pick<GoalProposal, 'title' | 'text' | 'signs'>, cards: readonly GoalCard[]): void {
  db.prepare('UPDATE project_goals SET title = ?, text = ?, signs_json = ?, draft_json = NULL WHERE id = ?').run(title, text, JSON.stringify(signs), goalId);
  const last = db.prepare('SELECT COALESCE(MAX(position), 0) FROM project_goal_cards WHERE goal_id = ?').pluck().get(goalId) as number;
  const add = db.prepare('INSERT INTO project_goal_cards (goal_id, card_id, position, signs_json) VALUES (?, ?, ?, ?)');
  cards.forEach(({ cardId, signs }, index) => add.run(goalId, cardId, last + index + 1, JSON.stringify(signs)));
}

import type Database from 'better-sqlite3';
import type { ReworkPoints } from '../shared/design-review';
import type { ManagerCard, ManagerGap, WatchAction } from '../shared/manager-watch';

export function installManagerActions(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS manager_cards (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    because_card_id TEXT, created_at TEXT NOT NULL, released_at TEXT
  );
  CREATE TABLE IF NOT EXISTS manager_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, report_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('card', 'rework', 'restart', 'stop')), state TEXT NOT NULL CHECK (state IN ('open', 'done', 'dropped')),
    session_id TEXT, run_id TEXT, points_json TEXT, text TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, acted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS manager_actions_report ON manager_actions(report_id);
  CREATE INDEX IF NOT EXISTS manager_actions_card ON manager_actions(card_id, id);
  CREATE INDEX IF NOT EXISTS manager_actions_run ON manager_actions(run_id)`);
}

/** New cards of the manager that nobody has let go yet. Whoever starts an agent on one or moves it has decided as well. */
export const heldManagerCards = `SELECT m.card_id FROM manager_cards m WHERE m.released_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.card_id = m.card_id)
  AND NOT EXISTS (SELECT 1 FROM card_column_events e WHERE e.card_id = m.card_id)`;

/** Runs that corrected earlier work, and the run they belong to. It does not matter whether a reviewer or the manager found the points. */
export const correctionRuns = `SELECT card_id, session_id AS earlier, rework_session AS run FROM design_reviews WHERE rework_session IS NOT NULL
  UNION ALL SELECT card_id, session_id, run_id FROM manager_actions WHERE run_id IS NOT NULL AND points_json IS NOT NULL`;

export const isHeldCard = (db: Database.Database, cardId: string): boolean => db.prepare(`${heldManagerCards} AND m.card_id = ?`).get(cardId) !== undefined;
export const isManagerCard = (db: Database.Database, cardId: string): boolean => db.prepare('SELECT 1 FROM manager_cards WHERE card_id = ?').get(cardId) !== undefined;
export function managerCards(db: Database.Database, projectId: string): Record<string, ManagerCard> {
  const rows = db.prepare(`SELECT m.card_id AS id, b.title AS because, m.created_at AS at, m.card_id IN (${heldManagerCards}) AS held
    FROM manager_cards m JOIN cards c ON c.id = m.card_id LEFT JOIN cards b ON b.id = m.because_card_id WHERE c.project_id = ?`).all(projectId) as Array<Omit<ManagerCard, 'held'> & { id: string; held: number }>;
  return Object.fromEntries(rows.map(({ id, because, at, held }) => [id, { because, at, held: held === 1 }]));
}
export const heldTitles = (db: Database.Database, projectId: string): string[] =>
  db.prepare(`SELECT title FROM cards WHERE project_id = ? AND archived_at IS NULL AND id IN (${heldManagerCards}) ORDER BY created_at DESC`).pluck().all(projectId) as string[];
/** Finished cards that miss something and that the manager leaves to a person. Who works on the card, moves it or closes it has decided. */
export const leftManagerCards = `SELECT w.card_id, c.project_id, c.title, w.checked_at AS since, json_extract(w.check_json, '$.reason') AS reason FROM manager_watch_cards w JOIN cards c ON c.id = w.card_id
  WHERE w.kept IS NOT NULL AND c.archived_at IS NULL AND c.completed_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.card_id = c.id AND s.started_at > w.checked_at)
  AND NOT EXISTS (SELECT 1 FROM card_column_events e WHERE e.card_id = c.id AND e.recorded_at > w.checked_at)`;
export function managerGaps(db: Database.Database, projectId: string): Record<string, ManagerGap> {
  const rows = db.prepare(`SELECT card_id AS id, reason, since AS at FROM (${leftManagerCards}) WHERE project_id = ?`).all(projectId) as Array<ManagerGap & { id: string }>;
  return Object.fromEntries(rows.map(({ id, reason, at }) => [id, { reason, at }]));
}
export function saveManagerCard(db: Database.Database, input: { cardId: string; because: string | null; at: string }): void {
  db.prepare('INSERT INTO manager_cards (card_id, because_card_id, created_at) VALUES (?, ?, ?)').run(input.cardId, input.because, input.at);
}
export function releaseManagerCard(db: Database.Database, cardId: string, at: string): void {
  db.prepare('UPDATE manager_cards SET released_at = COALESCE(released_at, ?) WHERE card_id = ?').run(at, cardId);
}

export interface SavedAction {
  id: number; projectId: string; cardId: string; reportId: number; kind: WatchAction['kind']; state: 'open' | 'done' | 'dropped';
  /** The run it is about. */
  sessionId: string | null;
  /** The run that it began. */
  runId: string | null; points: ReworkPoints[] | null; text: string; createdAt: string;
}
type Row = Omit<SavedAction, 'points'> & { points: string | null };
const select = `SELECT id, project_id AS projectId, card_id AS cardId, report_id AS reportId, kind, state, session_id AS sessionId, run_id AS runId,
  points_json AS points, text, created_at AS createdAt FROM manager_actions`;
const saved = (row: Row): SavedAction => ({ ...row, points: row.points === null ? null : JSON.parse(row.points) as ReworkPoints[] });

export type NewAction = Pick<SavedAction, 'kind' | 'cardId'> & Partial<Pick<SavedAction, 'sessionId' | 'points' | 'text' | 'state'>>;
export function addAction(db: Database.Database, projectId: string, reportId: number, action: NewAction, at: string): void {
  const { kind, cardId, sessionId = null, points = null, text = '', state = 'open' } = action;
  db.prepare(`INSERT INTO manager_actions (project_id, card_id, report_id, kind, state, session_id, points_json, text, created_at, acted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(projectId, cardId, reportId, kind, state, sessionId, points && JSON.stringify(points), text, at, state === 'open' ? null : at);
}
export function closeAction(db: Database.Database, id: number, at: string, outcome: { run: string | null } | { dropped: string }): void {
  if ('run' in outcome) db.prepare("UPDATE manager_actions SET state = 'done', run_id = ?, acted_at = ? WHERE id = ?").run(outcome.run, at, id);
  else db.prepare("UPDATE manager_actions SET state = 'dropped', text = ?, acted_at = ? WHERE id = ?").run(outcome.dropped.slice(0, 400), at, id);
}
export const openActions = (db: Database.Database, projectId: string): SavedAction[] =>
  (db.prepare(`${select} WHERE project_id = ? AND state = 'open' ORDER BY id`).all(projectId) as Row[]).map(saved);
export const openProjects = (db: Database.Database): string[] => db.prepare("SELECT DISTINCT project_id FROM manager_actions WHERE state = 'open'").pluck().all() as string[];
/** Nobody asks for it any more. What an agent already works on goes on like any other run. */
export function dropOpenActions(db: Database.Database, projectId: string): void {
  db.prepare("DELETE FROM manager_actions WHERE project_id = ? AND state = 'open'").run(projectId);
}
export const actionOfRun = (db: Database.Database, runId: string): SavedAction | null => {
  const row = db.prepare(`${select} WHERE run_id = ?`).get(runId) as Row | undefined;
  return row ? saved(row) : null;
};
/** Begun since that moment. */
export const actionsSince = (db: Database.Database, projectId: string, kind: WatchAction['kind'], since: string): number =>
  db.prepare("SELECT count(*) FROM manager_actions WHERE project_id = ? AND kind = ? AND state = 'done' AND acted_at >= ?").pluck().get(projectId, kind, since) as number;

/** What became of everything the manager did after each of these looks. */
export function reportActions(db: Database.Database, projectId: string): Map<number, WatchAction[]> {
  const rows = db.prepare(`SELECT a.report_id AS report, a.kind, a.card_id AS cardId, c.title, substr(c.description, 1, 400) AS description, a.state, a.text, c.archived_at IS NOT NULL AS archived, a.card_id IN (${heldManagerCards}) AS held,
      run.state AS run, run.exit_code AS exitCode
    FROM manager_actions a JOIN cards c ON c.id = a.card_id
    LEFT JOIN sessions run ON run.rowid = CASE
      WHEN a.kind = 'card' THEN (SELECT s.rowid FROM sessions s WHERE s.card_id = a.card_id ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1)
      WHEN a.run_id IS NOT NULL THEN (SELECT s.rowid FROM sessions s WHERE s.id = a.run_id)
      WHEN a.state = 'done' THEN (SELECT s.rowid FROM sessions s WHERE s.card_id = a.card_id AND s.started_at >= a.acted_at ORDER BY s.started_at, s.rowid LIMIT 1) END
    WHERE a.project_id = ? AND a.report_id IN (SELECT id FROM manager_watch_reports WHERE project_id = a.project_id) ORDER BY a.id`)
    .all(projectId) as Array<{ report: number; kind: WatchAction['kind']; cardId: string; title: string; description: string; state: SavedAction['state']; text: string; archived: number; held: number; run: string | null; exitCode: number | null }>;
  const found = new Map<number, WatchAction[]>();
  for (const { report, kind, cardId, title, description, state, text, archived, held, run, exitCode } of rows) {
    const now: WatchAction['state'] = kind === 'stop' ? 'done' : run ? run === 'running' ? 'running' : run === 'exited' && exitCode === 0 ? 'done' : 'failed'
      : archived ? 'dropped' : held && state !== 'open' ? 'held' : state === 'dropped' ? 'dropped' : 'waiting';
    found.set(report, [...found.get(report) ?? [], { kind, cardId, title, state: now, text, ...(kind === 'card' && { description }) }]);
  }
  return found;
}

/** The runs of a card, newest first, with what the manager and the reviewers did to it. */
const history = (db: Database.Database, cardId: string) => db.prepare(`SELECT s.state = 'exited' AND s.exit_code = 0 AS good, EXISTS (SELECT 1 FROM (${correctionRuns}) r WHERE r.run = s.id) AS corrects,
    EXISTS (SELECT 1 FROM manager_actions a WHERE a.run_id = s.id AND a.kind = 'restart') AS again
  FROM sessions s WHERE s.card_id = ? ORDER BY s.started_at DESC, s.rowid DESC LIMIT 50`).all(cardId) as Array<{ good: number; corrects: number; again: number }>;
/** How often in a row the card was corrected since somebody last worked on the task itself. */
export function correctionRounds(db: Database.Database, cardId: string): number {
  let rounds = 0;
  for (const { corrects, again } of history(db, cardId)) {
    if (!corrects && !again) break;
    if (!again) rounds++;
  }
  return rounds;
}
/** The manager has already started it once more since it last ended well. */
export function startedAgain(db: Database.Database, cardId: string): boolean {
  const runs = history(db, cardId), end = runs.findIndex(run => run.good);
  return runs.slice(0, end < 0 ? undefined : end).some(run => run.again);
}

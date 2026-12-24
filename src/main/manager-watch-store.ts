import type Database from 'better-sqlite3';
import { answerLanguage, type AnswerLanguage } from '../shared/answer-language';
import { MAX_WATCH_GOAL, needsAttention, WATCH_DAYS, WATCH_HOURS, type CardWatchCheck, type WatchCard, type WatchOrder, type WatchOverview, type WatchQuestion, type WatchReport, type WatchRequest } from '../shared/manager-watch';
import { projectPauseRequested } from './project-pause';
import { localDay, modelText } from './project-board-context';
import { requireProjectRecipient } from './project-chat-recipient';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';

const KEPT = 30, SHOWN = 10;
const HOUR = 3_600_000;
export const iso = (time: number) => new Date(time).toISOString();

export function installManagerWatch(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS manager_watch (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    goal TEXT NOT NULL, every_hours INTEGER NOT NULL, state TEXT NOT NULL, question TEXT, language TEXT NOT NULL, recipient_key TEXT NOT NULL,
    until TEXT NOT NULL, next_at TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS manager_watch_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    origin TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, state TEXT NOT NULL, result_json TEXT, problem TEXT,
    attention INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS manager_watch_reports_project ON manager_watch_reports(project_id, id DESC);
  CREATE TABLE IF NOT EXISTS manager_watch_cards (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    evidence TEXT NOT NULL, check_json TEXT NOT NULL, checked_at TEXT NOT NULL
  )`);
}

interface OrderRow { project_id: string; goal: string; every_hours: number; state: WatchOrder['state']; question: WatchQuestion | null; language: string; recipient_key: string; until: string; next_at: string; failures: number }
export interface SavedOrder extends WatchOrder { projectId: string; language: AnswerLanguage; recipientKey: string }
const savedOrder = (row: OrderRow): SavedOrder => ({ projectId: row.project_id, goal: row.goal, everyHours: row.every_hours, state: row.state, question: row.question,
  until: row.until, nextAt: row.next_at, language: answerLanguage(row.language), recipientKey: row.recipient_key });

export function watchOrder(db: Database.Database, projectId: string): SavedOrder | null {
  const row = db.prepare('SELECT * FROM manager_watch WHERE project_id = ?').get(projectId) as OrderRow | undefined;
  return row ? savedOrder(row) : null;
}
export const dueOrders = (db: Database.Database, now: number): SavedOrder[] =>
  (db.prepare("SELECT * FROM manager_watch WHERE state = 'on' AND next_at <= ? ORDER BY next_at").all(iso(now)) as OrderRow[]).map(savedOrder);

/** A new order and one that had stopped begin with a look right away. A running one keeps its rhythm. */
export function saveOrder(store: StudioStore, { projectId, goal, everyHours, language, recipientKey }: WatchRequest, now: number): void {
  store.project(projectId);
  requireProjectRecipient(store, recipientKey);
  const text = typeof goal === 'string' ? goal.trim() : '';
  if (!text || text.length > MAX_WATCH_GOAL || text.includes('\0')) throw new Error('Say what the manager should look for.');
  if (!WATCH_HOURS.includes(everyHours as never)) throw new Error('Choose how often the manager looks.');
  assertSafeModelContext([{ field: 'Auftrag', text }]);
  const old = watchOrder(store.db, projectId);
  const last = old?.state === 'on' ? store.db.prepare('SELECT MAX(started_at) FROM manager_watch_reports WHERE project_id = ?').pluck().get(projectId) as string | null : null;
  store.db.prepare(`INSERT INTO manager_watch VALUES (@projectId, @text, @everyHours, 'on', NULL, @language, @recipientKey, @until, @next, 0)
    ON CONFLICT(project_id) DO UPDATE SET goal = @text, every_hours = @everyHours, state = 'on', question = NULL, language = @language, recipient_key = @recipientKey, until = @until, next_at = @next, failures = 0`)
    .run({ projectId, text, everyHours, language: answerLanguage(language), recipientKey, until: iso(now + WATCH_DAYS * 24 * HOUR), next: iso(last ? Math.max(now, Date.parse(last) + everyHours * HOUR) : now) });
}
export function endOrder(db: Database.Database, projectId: string, question: WatchQuestion | null = null): void {
  db.prepare('UPDATE manager_watch SET state = ?, question = ? WHERE project_id = ?').run(question ? 'asks' : 'off', question, projectId);
}
export function scheduleNext(db: Database.Database, projectId: string, at: number): void {
  db.prepare('UPDATE manager_watch SET next_at = ? WHERE project_id = ?').run(iso(at), projectId);
}
/** Returns how many looks in a row have failed by now. */
export function countFailure(db: Database.Database, projectId: string, failed: boolean): number {
  db.prepare(`UPDATE manager_watch SET failures = ${failed ? 'failures + 1' : '0'} WHERE project_id = ?`).run(projectId);
  return db.prepare('SELECT failures FROM manager_watch WHERE project_id = ?').pluck().get(projectId) as number | undefined ?? 0;
}

export type WatchResult = Pick<WatchReport, 'cards' | 'hints' | 'note' | 'left' | 'withheld'>;
const nothing: WatchResult = { cards: [], hints: [], note: '', left: 0, withheld: [] };
type ReportRow = { id: number; origin: WatchReport['by']; started_at: string; ended_at: string | null; state: WatchReport['state']; result_json: string | null; problem: string | null; seen: number };

/** What was said about a card disappears with the card. */
function report(row: ReportRow, titles: ReadonlyMap<string, string>): WatchReport {
  const { cards, hints, withheld, ...rest } = { ...nothing, ...JSON.parse(row.result_json ?? '{}') } as WatchResult;
  const current = <T extends { cardId: string | null; title: string }>(items: T[]) => items.flatMap(item => !item.cardId ? [item] : titles.has(item.cardId) ? [{ ...item, title: titles.get(item.cardId)! }] : []);
  return { id: row.id, by: row.origin, startedAt: row.started_at, endedAt: row.ended_at, state: row.state, problem: row.problem, seen: row.seen === 1, ...rest,
    cards: current(cards), hints: current(hints), withheld: withheld.flatMap(({ id }) => titles.has(id) ? [{ id, title: titles.get(id)! }] : []) };
}
export function watchReports(db: Database.Database, projectId: string, limit = SHOWN): WatchReport[] {
  const titles = new Map((db.prepare('SELECT id, title FROM cards WHERE project_id = ?').all(projectId) as { id: string; title: string }[]).map(card => [card.id, card.title]));
  return (db.prepare('SELECT * FROM manager_watch_reports WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as ReportRow[]).map(row => report(row, titles));
}
export function watchOverview(store: StudioStore, projectId: string): WatchOverview {
  store.project(projectId);
  const saved = watchOrder(store.db, projectId);
  const order: WatchOrder | null = saved && { goal: saved.goal, everyHours: saved.everyHours, state: saved.state, question: saved.question, until: saved.until, nextAt: saved.nextAt };
  return { order, reports: watchReports(store.db, projectId), paused: projectPauseRequested(store, projectId) };
}

export const beginReport = (db: Database.Database, projectId: string, by: WatchReport['by'], now: number): number =>
  Number(db.prepare("INSERT INTO manager_watch_reports (project_id, origin, started_at, state) VALUES (?, ?, ?, 'running')").run(projectId, by, iso(now)).lastInsertRowid);

/** Every judged card with what its evidence looked like. */
export interface Judged { card: WatchCard; evidence: string }
/** Nothing is kept when the look was ended meanwhile. */
export function endReport(db: Database.Database, projectId: string, id: number, now: number, outcome: { result: WatchResult; judged: Judged[]; quiet: boolean } | { problem: string }): void {
  db.transaction(() => {
    const done = 'result' in outcome;
    const { changes } = db.prepare("UPDATE manager_watch_reports SET state = ?, ended_at = ?, result_json = ?, problem = ?, attention = ? WHERE id = ? AND state = 'running'")
      .run(!done ? 'failed' : outcome.quiet ? 'quiet' : 'done', iso(now), done ? JSON.stringify(outcome.result) : null, done ? null : outcome.problem, done && !outcome.quiet ? needsAttention(outcome.result) : 0, id);
    if (!changes) return;
    if (done) {
      const save = db.prepare(`INSERT INTO manager_watch_cards SELECT id, ?, ?, ? FROM cards WHERE id = ?
        ON CONFLICT(card_id) DO UPDATE SET evidence = excluded.evidence, check_json = excluded.check_json, checked_at = excluded.checked_at`);
      for (const { card, evidence } of outcome.judged) save.run(evidence, JSON.stringify(card), iso(now), card.cardId);
    }
    // Only the last quiet look says something: when the manager looked for the last time.
    db.prepare("DELETE FROM manager_watch_reports WHERE project_id = ? AND id < ? AND state = 'quiet'").run(projectId, id);
    db.prepare('DELETE FROM manager_watch_reports WHERE project_id = ? AND id NOT IN (SELECT id FROM manager_watch_reports WHERE project_id = ? ORDER BY id DESC LIMIT ?)').run(projectId, projectId, KEPT);
  })();
}
export function dropRunning(db: Database.Database, projectId: string): void {
  db.prepare("DELETE FROM manager_watch_reports WHERE project_id = ? AND state = 'running'").run(projectId);
}
/** A look lives in this process only. One that the order asked for is made up for. */
export function closeInterrupted(db: Database.Database, now: number): void {
  db.transaction(() => {
    db.prepare(`UPDATE manager_watch SET next_at = ? WHERE state = 'on' AND project_id IN (SELECT project_id FROM manager_watch_reports WHERE state = 'running' AND origin = 'plan')`).run(iso(now));
    db.prepare("UPDATE manager_watch_reports SET state = 'failed', problem = 'interrupted', ended_at = ? WHERE state = 'running'").run(iso(now));
  })();
}
export function readReports(db: Database.Database, projectId: string, upTo: number): void {
  db.prepare("UPDATE manager_watch_reports SET seen = 1 WHERE project_id = ? AND id <= ? AND state <> 'running'").run(projectId, upTo);
}

export const checkedEvidence = (db: Database.Database, cardId: string): string | null =>
  db.prepare('SELECT evidence FROM manager_watch_cards WHERE card_id = ?').pluck().get(cardId) as string | undefined ?? null;
/** What the manager found on this card the last time. */
export function cardWatchCheck(store: StudioStore, cardId: string): CardWatchCheck | null {
  const row = store.db.prepare(`SELECT check_json, checked_at, EXISTS (SELECT 1 FROM sessions WHERE sessions.card_id = manager_watch_cards.card_id AND COALESCE(ended_at, started_at) > checked_at) AS outdated
    FROM manager_watch_cards WHERE card_id = ?`).get(cardId) as { check_json: string; checked_at: string; outdated: number } | undefined;
  return row ? { ...JSON.parse(row.check_json) as WatchCard, title: store.card(cardId).title, checkedAt: row.checked_at, outdated: !!row.outdated } : null;
}
export const secretKey = (cardId: string) => 'secret:' + cardId;
/** What the last look already told. The same again is no news. */
export const lastKnown = (db: Database.Database, projectId: string): Set<string> => {
  const row = db.prepare("SELECT result_json FROM manager_watch_reports WHERE project_id = ? AND state IN ('done','quiet') ORDER BY id DESC LIMIT 1").pluck().get(projectId) as string | undefined;
  const { hints = [], withheld = [] } = JSON.parse(row ?? '{}') as Partial<WatchResult>;
  return new Set([...hints.map(hint => hint.key), ...withheld.map(({ id }) => secretKey(id))]);
};
/** Finished work before the last complete look is known. A day back catches what happened before the first one. */
export function watchSince(db: Database.Database, projectId: string, now: number): string {
  const day = iso(now - 24 * HOUR);
  const rows = db.prepare("SELECT started_at, result_json FROM manager_watch_reports WHERE project_id = ? AND state IN ('done','quiet') ORDER BY id DESC").all(projectId) as { started_at: string; result_json: string }[];
  const last = (rows.find(row => !(JSON.parse(row.result_json) as WatchResult).left) ?? rows.at(-1))?.started_at;
  return last && last < day ? last : day;
}

const minute = (value: string) => { const at = new Date(value); return `${localDay(at)} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`; };
/** What the manager can say about its own looks when somebody asks in the chat. */
export function watchPrompt(store: StudioStore, projectId: string): string[] {
  const order = watchOrder(store.db, projectId), last = watchReports(store.db, projectId).find(report => report.state === 'done');
  const found = last && { at: minute(last.startedAt), cards: last.cards.map(({ title, state, reason, points }) => ({ title: modelText(title), state, reason, open: points.filter(point => point.state === 'open').map(point => point.text) })),
    waiting: last.hints.map(({ kind, title }) => ({ what: kind, title: modelText(title) })), ...(last.note && { note: last.note }) };
  return ['You can look at this project by yourself every few hours, check finished cards against what they ask for and report. A person turns that on above this chat with “Regelmäßig nachschauen” or with a sentence such as “Schau alle 3 Stunden, ob alles passt”. You cannot turn it on yourself, and you only do it while the app runs. ' +
    (order?.state === 'on' ? `It is on, every ${order.everyHours} ${order.everyHours === 1 ? 'hour' : 'hours'}, next at ${minute(order.nextAt)}.` : order?.state === 'asks' ? 'It has stopped and waits for an answer above this chat.' : 'Nobody has ordered it at the moment. Mention it only when it fits the question.'),
  ...(found ? [`LastLook is what you found the last time. gaps means that something is missing or wrong, unproven that the material did not show it. A card may have changed since. Cite the cards it names. LastLook: ${JSON.stringify(found)}`] : [])];
}

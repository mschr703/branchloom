import type Database from 'better-sqlite3';
import { answerLanguage, type AnswerLanguage } from '../shared/answer-language';
import { MAX_WATCH_GOAL, needsAttention, WATCH_DAYS, WATCH_HOURS, WATCH_LEVELS, type CardWatchCheck, type WatchAction, type WatchCard, type WatchLevel, type WatchOrder, type WatchOverview, type WatchQuestion, type WatchReport, type WatchRequest } from '../shared/manager-watch';
import { addAction, dropOpenActions, heldTitles, reportActions, type NewAction } from './manager-action-store';
import { shownManagerCardAgent } from './manager-card-agent';
import { managerRevisionBlocker } from './manager-run-decisions';
import { projectPauseRequested } from './project-pause';
import { localDay, modelText } from './project-board-context';
import { requireProjectRecipient } from './project-chat-recipient';
import { assertSafeModelContext } from './sensitive-content';
import { toldStandstills } from './standstills';
import type { StudioStore } from './store';
import { localProject } from './worktree-basis';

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
  // Whoever ordered a look before the manager could do anything was told that the board stays as it is.
  const known = (table: string, name: string) => (db.pragma(`table_info(${table})`) as { name: string }[]).some(column => column.name === name);
  if (!known('manager_watch', 'level')) db.exec("ALTER TABLE manager_watch ADD COLUMN level TEXT NOT NULL DEFAULT 'report'");
  if (!known('manager_watch_cards', 'kept')) db.exec('ALTER TABLE manager_watch_cards ADD COLUMN kept TEXT');
}

/** Others work on this board too. There the manager reports to its owner and changes nothing. */
export const sharedBoard = (db: Database.Database, projectId: string): boolean => !localProject({ db }, projectId);

interface OrderRow { project_id: string; goal: string; every_hours: number; state: WatchOrder['state']; question: WatchQuestion | null; language: string; recipient_key: string; until: string; next_at: string; failures: number; level: WatchLevel }
export interface SavedOrder extends WatchOrder { projectId: string; language: AnswerLanguage; recipientKey: string }
const savedOrder = (row: OrderRow): SavedOrder => ({ projectId: row.project_id, goal: row.goal, everyHours: row.every_hours, level: row.level, state: row.state, question: row.question,
  until: row.until, nextAt: row.next_at, language: answerLanguage(row.language), recipientKey: row.recipient_key });

export function watchOrder(db: Database.Database, projectId: string): SavedOrder | null {
  const row = db.prepare('SELECT * FROM manager_watch WHERE project_id = ?').get(projectId) as OrderRow | undefined;
  return row ? savedOrder(row) : null;
}
export const dueOrders = (db: Database.Database, now: number): SavedOrder[] =>
  (db.prepare("SELECT * FROM manager_watch WHERE state = 'on' AND (next_at <= ? OR until <= ?) ORDER BY next_at").all(iso(now), iso(now)) as OrderRow[]).map(savedOrder);

/** What the manager may do on this board right now. */
export function watchLevel(db: Database.Database, projectId: string, now = Date.now()): WatchLevel {
  const order = watchOrder(db, projectId);
  return order?.state === 'on' && now < Date.parse(order.until) && !sharedBoard(db, projectId) ? order.level : 'report';
}
export const runningOrders = (db: Database.Database): SavedOrder[] => (db.prepare("SELECT * FROM manager_watch WHERE state = 'on' ORDER BY project_id").all() as OrderRow[]).map(savedOrder);

/** A new order and one that had stopped begin with a look right away. A running one keeps its rhythm. */
export function saveOrder(store: StudioStore, { projectId, goal, everyHours, level, language, recipientKey }: WatchRequest, now: number): void {
  store.project(projectId);
  requireProjectRecipient(store, recipientKey);
  const text = typeof goal === 'string' ? goal.trim() : '';
  if (!text || text.length > MAX_WATCH_GOAL || text.includes('\0')) throw new Error('Say what the manager should look for.');
  if (!WATCH_HOURS.includes(everyHours as never)) throw new Error('Choose how often the manager looks.');
  if (!WATCH_LEVELS.includes(level) || (level !== 'report' && sharedBoard(store.db, projectId))) throw new Error('Choose what the manager may do.');
  assertSafeModelContext([{ field: 'Auftrag', text }]);
  const old = watchOrder(store.db, projectId);
  const active = old?.state === 'on' && now < Date.parse(old.until);
  const last = active ? store.db.prepare("SELECT MAX(started_at) FROM manager_watch_reports WHERE project_id = ? AND origin IN ('plan','person')").pluck().get(projectId) as string | null : null;
  // A queued action belongs to the exact grant under which the manager proposed it.
  if (!active || level === 'report' || old.level !== level || old.goal !== text || old.recipientKey !== recipientKey) dropOpenActions(store.db, projectId);
  // What it only reported so far is looked at once more, so that it can take care of it.
  if (level !== 'report' && old?.level === 'report') store.db.prepare("UPDATE manager_watch_cards SET evidence = '' WHERE json_extract(check_json, '$.state') = 'gaps' AND card_id IN (SELECT id FROM cards WHERE project_id = ?)").run(projectId);
  store.db.prepare(`INSERT INTO manager_watch (project_id, goal, every_hours, level, state, question, language, recipient_key, until, next_at, failures)
    VALUES (@projectId, @text, @everyHours, @level, 'on', NULL, @language, @recipientKey, @until, @next, 0)
    ON CONFLICT(project_id) DO UPDATE SET goal = @text, every_hours = @everyHours, level = @level, state = 'on', question = NULL, language = @language, recipient_key = @recipientKey, until = @until, next_at = @next, failures = 0`)
    .run({ projectId, text, everyHours, level, language: answerLanguage(language), recipientKey, until: iso(now + WATCH_DAYS * 24 * HOUR), next: iso(last ? Math.max(now, Date.parse(last) + everyHours * HOUR) : now) });
}
/** What it had planned ends with it. An agent that already works goes on like any other. */
export function endOrder(db: Database.Database, projectId: string, question: WatchQuestion | null = null): void {
  dropOpenActions(db, projectId);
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

export type WatchResult = Pick<WatchReport, 'cards' | 'hints' | 'kept' | 'note' | 'left' | 'withheld'>;
export const nothing: WatchResult = { cards: [], hints: [], kept: {}, note: '', left: 0, withheld: [] };
type ReportRow = { id: number; origin: WatchReport['by']; started_at: string; ended_at: string | null; state: WatchReport['state']; result_json: string | null; problem: string | null; seen: number };

/** What was said about a card disappears with the card. */
function report(row: ReportRow, titles: ReadonlyMap<string, string>, told: ReturnType<typeof toldStandstills>, actions: WatchAction[] = []): WatchReport {
  const { cards, withheld, ...saved } = { ...nothing, ...JSON.parse(row.result_json ?? '{}') } as WatchResult;
  const { hints: found, ...rest } = saved;
  const hints = row.origin !== 'notice' ? found : found.map(hint => {
    const now = told.get(hint.key);
    // Without its run nothing is left that could go on.
    return !now ? { ...hint, over: 'ended' as const } : { ...hint, proof: now.proof, ...(now.over && { over: now.over }) };
  });
  const current = <T extends { cardId: string | null; title: string }>(items: T[]) => items.flatMap(item => !item.cardId ? [item] : titles.has(item.cardId) ? [{ ...item, title: titles.get(item.cardId)! }] : []);
  return { id: row.id, by: row.origin, startedAt: row.started_at, endedAt: row.ended_at, state: row.state, problem: row.problem, seen: row.seen === 1, ...rest, actions,
    cards: current(cards), hints: current(hints), withheld: withheld.flatMap(({ id }) => titles.has(id) ? [{ id, title: titles.get(id)! }] : []) };
}
export function watchReports(db: Database.Database, projectId: string, limit = SHOWN): WatchReport[] {
  const titles = new Map((db.prepare('SELECT id, title FROM cards WHERE project_id = ?').all(projectId) as { id: string; title: string }[]).map(card => [card.id, card.title]));
  const actions = reportActions(db, projectId), told = toldStandstills(db, projectId);
  const latest = (notices: boolean) => db.prepare(`SELECT * FROM manager_watch_reports WHERE project_id = ? AND origin ${notices ? '=' : '<>'} 'notice' ORDER BY id DESC LIMIT ?`).all(projectId, limit) as ReportRow[];
  return [...latest(true), ...latest(false)].sort((a, b) => b.id - a.id).map(row => report(row, titles, told, actions.get(row.id)));
}
export function watchOverview(store: StudioStore, projectId: string): WatchOverview {
  store.project(projectId);
  const saved = watchOrder(store.db, projectId);
  const order: WatchOrder | null = saved && { goal: saved.goal, everyHours: saved.everyHours, level: saved.level, state: saved.state, question: saved.question, until: saved.until, nextAt: saved.nextAt };
  const agent = (cardId: string) => { const id = shownManagerCardAgent(store, cardId); return id ? { agent: store.agent(id).name } : {}; };
  const reports = watchReports(store.db, projectId).map(report => ({ ...report, actions: report.actions.map(action => action.state === 'held' ? { ...action, ...agent(action.cardId) } : action) }));
  return { order, reports, paused: projectPauseRequested(store, projectId), shared: sharedBoard(store.db, projectId) };
}

export const beginReport = (db: Database.Database, projectId: string, by: WatchReport['by'], now: number): number =>
  Number(db.prepare("INSERT INTO manager_watch_reports (project_id, origin, started_at, state) VALUES (?, ?, ?, 'running')").run(projectId, by, iso(now)).lastInsertRowid);

/** Every judged card with what its evidence looked like. 'mixed': its folder also holds work of others. */
export interface Judged { card: WatchCard; evidence: string; mixed: boolean }
/** Nothing is kept when the look was ended meanwhile. */
export function endReport(db: Database.Database, projectId: string, id: number, now: number, outcome: { result: WatchResult; judged: Judged[]; quiet: boolean; actions: NewAction[] } | { problem: string }): void {
  db.transaction(() => {
    const done = 'result' in outcome;
    if (!db.prepare("SELECT 1 FROM manager_watch_reports WHERE id = ? AND state = 'running'").get(id)) return;
    const actions = done ? outcome.actions : [], shown = actions.map(({ kind, cardId, state }) => ({ kind, cardId, state: kind === 'card' && state === 'done' ? 'held' as const : 'waiting' as const }));
    for (const action of actions) addAction(db, projectId, id, action, iso(now));
    db.prepare("UPDATE manager_watch_reports SET state = ?, ended_at = ?, result_json = ?, problem = ?, attention = ? WHERE id = ? AND state = 'running'")
      .run(!done ? 'failed' : outcome.quiet ? 'quiet' : 'done', iso(now), done ? JSON.stringify(outcome.result) : null, done ? null : outcome.problem, done && !outcome.quiet ? needsAttention({ ...outcome.result, actions: shown }) : 0, id);
    if (done) {
      const save = db.prepare(`INSERT INTO manager_watch_cards (card_id, evidence, check_json, checked_at, kept) SELECT id, ?, ?, ?, ? FROM cards WHERE id = ?
        ON CONFLICT(card_id) DO UPDATE SET evidence = excluded.evidence, check_json = excluded.check_json, checked_at = excluded.checked_at, kept = excluded.kept`);
      for (const { card, evidence } of outcome.judged) save.run(evidence, JSON.stringify(card), iso(now), outcome.result.kept[card.cardId] ?? null, card.cardId);
    }
    // Only the last quiet look says something: when the manager looked for the last time.
    db.prepare("DELETE FROM manager_watch_reports WHERE project_id = ? AND id < ? AND state = 'quiet'").run(projectId, id);
    for (const same of ["origin = 'notice'", "origin <> 'notice'"])
      db.prepare(`DELETE FROM manager_watch_reports WHERE project_id = ? AND ${same} AND id NOT IN (SELECT id FROM manager_watch_reports WHERE project_id = ? AND ${same} ORDER BY id DESC LIMIT ?)`).run(projectId, projectId, KEPT);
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
  return row ? { ...JSON.parse(row.check_json) as WatchCard, title: store.card(cardId).title, checkedAt: row.checked_at,
    outdated: !!row.outdated || !!managerRevisionBlocker(store, cardId) } : null;
}
export const secretKey = (cardId: string) => 'secret:' + cardId;
/** What the last look or a notice already told. The same again is no news. */
export const lastKnown = (db: Database.Database, projectId: string): Set<string> => {
  const row = db.prepare("SELECT result_json FROM manager_watch_reports WHERE project_id = ? AND origin IN ('plan','person') AND state IN ('done','quiet') ORDER BY id DESC LIMIT 1").pluck().get(projectId) as string | undefined;
  const { hints = [], withheld = [] } = JSON.parse(row ?? '{}') as Partial<WatchResult>;
  return new Set([...toldStandstills(db, projectId).keys(), ...hints.map(hint => hint.key), ...withheld.map(({ id }) => secretKey(id))]);
};
/** Finished work before the last complete look is known. A day back catches what happened before the first one. */
export function watchSince(db: Database.Database, projectId: string, now: number): string {
  const day = iso(now - 24 * HOUR);
  const rows = db.prepare("SELECT started_at, result_json FROM manager_watch_reports WHERE project_id = ? AND origin IN ('plan','person') AND state IN ('done','quiet') ORDER BY id DESC").all(projectId) as { started_at: string; result_json: string }[];
  const last = (rows.find(row => !(JSON.parse(row.result_json) as WatchResult).left) ?? rows.at(-1))?.started_at;
  return last && last < day ? last : day;
}

const minute = (value: string) => { const at = new Date(value); return `${localDay(at)} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`; };
/** What the manager can say about its own looks when somebody asks in the chat. */
const allowed: Record<WatchLevel, string> = {
  report: 'It may only report. The board stays as it is.',
  click: 'You may create cards for what is missing, start a failed card again and let a finished card be corrected once. An agent on a new card begins only when a person starts it.',
  auto: 'You may create cards for what is missing, start your own new cards, start a failed card again and let a finished card be corrected up to three times.',
};
export function watchPrompt(store: StudioStore, projectId: string): string[] {
  const order = watchOrder(store.db, projectId), last = watchReports(store.db, projectId).find(report => report.state === 'done' && (report.by === 'plan' || report.by === 'person'));
  const found = last && { at: minute(last.startedAt), cards: last.cards.map(({ cardId, title, state, reason, points }) => managerRevisionBlocker(store, cardId)
    ? { title: modelText(title), state: 'outdated', reason: 'A linked decision changed.' }
    : { title: modelText(title), state, reason, open: points.filter(point => point.state === 'open').map(point => point.text) }),
    waiting: last.hints.map(({ kind, title }) => ({ what: kind, title: modelText(title) })), ...(last.note && { note: last.note }) };
  const waiting = heldTitles(store.db, projectId);
  return ['You can look at this project by yourself every few hours, check finished cards against what they ask for and report. A person turns that on above this chat with “Regelmäßig nachschauen” or with a sentence such as “Schau alle 3 Stunden, ob alles passt”. There a person also chooses what you may do by yourself. You cannot turn it on or change it yourself, and it only runs while the app is open. Deleting cards, taking results into the project and uploading always stay with a person. ' +
    (order?.state === 'on' ? `It is on, every ${order.everyHours} ${order.everyHours === 1 ? 'hour' : 'hours'}, next at ${minute(order.nextAt)}. ${allowed[watchLevel(store.db, projectId)]}` : order?.state === 'asks' ? 'It has stopped and waits for an answer above this chat.' : 'Nobody has ordered it at the moment. Mention it only when it fits the question.'),
  ...(waiting.length ? [`These cards are yours and wait for a person to start them: ${JSON.stringify(waiting.slice(0, SHOWN).map(modelText))}`] : []),
  ...(found ? [`LastLook is what you found the last time. gaps means that something is missing or wrong, unproven that the material did not show it. A card may have changed since. Cite the cards it names. LastLook: ${JSON.stringify(found)}`] : [])];
}

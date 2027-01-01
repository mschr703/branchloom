import type Database from 'better-sqlite3';
import type { AgentPreset, Session } from '../shared/types';
import { CONTINUE_GRACE, type LimitAsk, type LimitProgram, type LimitWait } from '../shared/usage-limit';
import { limitPlan, type CodexUsageLimit } from './codex-usage-limit';
import type { StudioStore } from './store';

/** Time to cancel when the planned moment passed while nobody could see it. */
const NOTICE = 2 * 60_000;

export const correctedAnswersNotice = 'Antworten gespeichert. Beim Fortsetzen prüft Branchloom den Auftrag erneut.';

/** The choice belongs to this computer and is on until somebody switches it off. A wait keeps its row as the record of the run. */
export function installLimitWaits(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS device_limit_continue_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
  );
  CREATE TABLE IF NOT EXISTS session_limit_waits (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    column_id TEXT NOT NULL, card_revision INTEGER NOT NULL,
    reached_at TEXT NOT NULL, resets_at TEXT, resume_at TEXT, ask TEXT, detail TEXT,
    round INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0 CHECK (approved IN (0, 1)),
    waits_for_slot INTEGER NOT NULL DEFAULT 0 CHECK (waits_for_slot IN (0, 1)),
    ended_at TEXT, resumed_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    resumed_by TEXT CHECK (resumed_by IN ('plan', 'person')), resume_blocker TEXT
  );
  CREATE VIEW IF NOT EXISTS session_waits AS
    SELECT session_id, ended_at, resumed_session_id FROM session_answer_pauses
    UNION ALL SELECT session_id, ended_at, resumed_session_id FROM session_limit_waits;`);
  // The original decision stays intact when repeated resume attempts encounter different blockers.
  const columns = db.pragma('table_info(session_limit_waits)') as { name: string }[];
  if (!columns.some(column => column.name === 'resume_blocker')) db.exec('ALTER TABLE session_limit_waits ADD COLUMN resume_blocker TEXT');
}

export function limitContinueEnabled(db: Database.Database): boolean {
  return db.prepare('SELECT enabled FROM device_limit_continue_settings WHERE id = 1').pluck().get() !== 0;
}

export function setLimitContinue(db: Database.Database, enabled: boolean, now = Date.now()): boolean {
  if (typeof enabled !== 'boolean') throw new Error('Ungültige Auswahl für das Weiterarbeiten nach dem Nutzungslimit.');
  db.transaction(() => {
    if (enabled && !limitContinueEnabled(db)) giveNotice(db, now);
    db.prepare(`INSERT INTO device_limit_continue_settings (id, enabled) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled`).run(enabled ? 1 : 0);
  }).immediate();
  return enabled;
}

/** A continuation that is due right after a pause of this app starts with a short, visible countdown. */
export function giveNotice(db: Database.Database, now: number): void {
  const earliest = new Date(now + NOTICE).toISOString();
  db.prepare('UPDATE session_limit_waits SET resume_at = ? WHERE ended_at IS NULL AND waits_for_slot = 0 AND resume_at < ?').run(earliest, earliest);
}

/** How the program is called where its limit is named. */
export const limitProgram = (kind: AgentPreset['kind']): LimitProgram => kind === 'claude' ? 'Claude Code' : 'Codex';

interface Row {
  kind: AgentPreset['kind']; sessionId: string; projectId: string; cardId: string; title: string; columnId: string; currentColumnId: string; cardRevision: number; currentRevision: number;
  reachedAt: string; resetsAt: string | null; resumeAt: string | null; ask: LimitAsk | null; detail: string | null;
  round: number; approved: number; waitsForSlot: number;
}
/** `changed`: the card moved or its task is a different one. `revised`: only the latter. */
export interface SessionLimitWait extends LimitWait { sessionId: string; projectId: string; cardId: string; title: string; changed: boolean; revised: boolean }

const LATEST = '(SELECT latest.id FROM sessions latest WHERE latest.card_id = s.card_id ORDER BY latest.started_at DESC, latest.rowid DESC LIMIT 1)';

/** A newer run of the card or an archived card has already decided about the wait. Restoring the card revives nothing. */
export function closeOutdatedWaits(db: Database.Database): void {
  db.prepare(`UPDATE session_limit_waits SET ended_at = ? WHERE ended_at IS NULL AND session_id IN (
    SELECT s.id FROM sessions s JOIN cards c ON c.id = s.card_id WHERE c.archived_at IS NOT NULL OR s.id <> ${LATEST})`).run(new Date().toISOString());
}

/** Runs that need a decision. A planned continuation needs none, and a switched off setting was one. */
export const undecidedLimits = `SELECT w.session_id, s.project_id, s.card_id, s.agent_id, c.title, w.reached_at FROM session_limit_waits w
  JOIN sessions s ON s.id = w.session_id JOIN cards c ON c.id = s.card_id
  WHERE w.ended_at IS NULL AND w.ask IS NOT NULL AND s.state <> 'running' AND c.archived_at IS NULL AND s.id = ${LATEST}`;

export function limitWaits(db: Database.Database): SessionLimitWait[] {
  const rows = db.prepare(`SELECT w.session_id AS sessionId, s.project_id AS projectId, s.card_id AS cardId, c.title, a.kind,
      w.column_id AS columnId, c.column_id AS currentColumnId, w.card_revision AS cardRevision, c.content_revision AS currentRevision,
      w.reached_at AS reachedAt, w.resets_at AS resetsAt, w.resume_at AS resumeAt, w.ask,
      CASE WHEN w.ask = 'blocked' AND w.detail = ? THEN COALESCE(w.resume_blocker, w.detail) ELSE w.detail END AS detail,
      w.round, w.approved, w.waits_for_slot AS waitsForSlot
    FROM session_limit_waits w JOIN sessions s ON s.id = w.session_id JOIN cards c ON c.id = s.card_id JOIN agents a ON a.id = s.agent_id
    WHERE w.ended_at IS NULL AND s.state <> 'running' AND c.archived_at IS NULL
      AND s.id = ${LATEST}
    ORDER BY w.resume_at, w.reached_at, w.session_id`).all(correctedAnswersNotice) as Row[];
  const enabled = rows.length > 0 && limitContinueEnabled(db);
  return rows.map(row => {
    const off = row.resumeAt !== null && !row.approved && !enabled;
    return { program: limitProgram(row.kind), sessionId: row.sessionId, projectId: row.projectId, cardId: row.cardId, title: row.title,
      changed: row.columnId !== row.currentColumnId || row.cardRevision !== row.currentRevision, revised: row.cardRevision !== row.currentRevision,
      reachedAt: row.reachedAt, resetsAt: row.resetsAt, resumeAt: off ? null : row.resumeAt, ask: off ? 'off' : row.ask, detail: row.detail,
      waitsForSlot: !off && row.waitsForSlot === 1 };
  });
}

export function limitWait(db: Database.Database, sessionId: string): SessionLimitWait | null {
  return limitWaits(db).find(item => item.sessionId === sessionId) ?? null;
}

/** A card already waits for the limit of this program. Whoever starts it before that only runs into it as well. */
export function programLimitedUntil(db: Database.Database, kind: AgentPreset['kind'], now: number): number | null {
  const ends = limitWaits(db).filter(wait => wait.program === limitProgram(kind) && wait.resetsAt).map(wait => Date.parse(wait.resetsAt!)).filter(at => at > now);
  return ends.length ? Math.max(...ends) : null;
}

/** What views need. The run is neither finished nor failed while it waits. */
export function shownLimitWait({ program, reachedAt, resetsAt, resumeAt, ask, detail, waitsForSlot }: LimitWait): LimitWait {
  return { program, reachedAt, resetsAt, resumeAt, ask, detail, waitsForSlot };
}

export function markLimitWaits(db: Database.Database, sessions: Session[]): Session[] {
  const waiting = new Map(limitWaits(db).map(item => [item.sessionId, shownLimitWait(item)]));
  return waiting.size ? sessions.map(session => waiting.has(session.id) ? { ...session, limitWait: waiting.get(session.id)! } : session) : sessions;
}

/** The run ended at its usage limit and not because its work was done. True also after it was continued or given up. */
export function endedAtUsageLimit(db: Database.Database, sessionId: string): boolean {
  return db.prepare('SELECT 1 FROM session_limit_waits WHERE session_id = ?').get(sessionId) !== undefined;
}

/** Saves the plan. Continuations that a plan started count as one row until a person decides again. */
export function openLimitWait(store: StudioStore, sessionId: string, limit: CodexUsageLimit): SessionLimitWait['ask'] {
  const card = store.card(store.session(sessionId).cardId);
  const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(card.id) as number;
  const earlier = store.db.prepare("SELECT round FROM session_limit_waits WHERE resumed_session_id = ? AND resumed_by = 'plan'").pluck().get(sessionId) as number | undefined;
  const round = (earlier ?? 0) + 1;
  const plan = limitPlan(limit, round);
  store.db.prepare(`INSERT INTO session_limit_waits (session_id, column_id, card_revision, reached_at, resets_at, resume_at, ask, round) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(sessionId, card.columnId, revision, limit.reachedAt, plan.resetsAt, plan.resumeAt, plan.ask, round);
  return plan.ask;
}

export function discardLimitWait(db: Database.Database, sessionId: string): void {
  db.prepare('DELETE FROM session_limit_waits WHERE session_id = ?').run(sessionId);
}

/** From here on a person decides. The plan itself never tries a second time. */
export function askAboutLimitWait(db: Database.Database, sessionId: string, ask: LimitAsk, detail: string | null = null): void {
  db.prepare('UPDATE session_limit_waits SET ask = ?, detail = ?, resume_blocker = NULL, resume_at = NULL, waits_for_slot = 0 WHERE session_id = ? AND ended_at IS NULL').run(ask, detail, sessionId);
}

/** Returns whether the shown state changed. */
export function holdForSlot(db: Database.Database, sessionId: string): boolean {
  return db.prepare('UPDATE session_limit_waits SET waits_for_slot = 1 WHERE session_id = ? AND ended_at IS NULL AND waits_for_slot = 0').run(sessionId).changes === 1;
}

export function closeLimitWait(db: Database.Database, sessionId: string, resumed: { sessionId: string; by: 'plan' | 'person' } | null): boolean {
  return db.prepare('UPDATE session_limit_waits SET ended_at = ?, resumed_session_id = ?, resumed_by = ? WHERE session_id = ? AND ended_at IS NULL')
    .run(new Date().toISOString(), resumed?.sessionId ?? null, resumed?.by ?? null, sessionId).changes === 1;
}

function waitForProject(store: StudioStore, input: { projectId: string; sessionId: string }): SessionLimitWait {
  const wait = limitWait(store.db, store.sessionForProject(input.projectId, input.sessionId).id);
  if (!wait) throw new Error('Dieser Lauf wartet nicht mehr auf sein Nutzungslimit.');
  return wait;
}

/** The person agrees to a continuation at the stated time. They have seen the card as it is now. */
export function planLimitContinue(store: StudioStore, input: { projectId: string; sessionId: string }, now = Date.now()): void {
  store.db.transaction(() => {
    const wait = waitForProject(store, input);
    if (!wait.resetsAt) throw new Error('Der Anbieter hat keine Uhrzeit genannt. Setze das Gespräch selbst fort, sobald es wieder geht.');
    const resumeAt = new Date(Math.max(Date.parse(wait.resetsAt) + CONTINUE_GRACE, now)).toISOString();
    store.db.prepare(`UPDATE session_limit_waits SET ask = NULL, detail = NULL, resume_blocker = NULL, resume_at = ?, approved = 1, round = 1, waits_for_slot = 0,
      column_id = (SELECT column_id FROM cards WHERE id = ?), card_revision = (SELECT content_revision FROM cards WHERE id = ?) WHERE session_id = ?`)
      .run(resumeAt, wait.cardId, wait.cardId, wait.sessionId);
  }).immediate();
}

/** The person decides against continuing. The run keeps everything it recorded and can still be continued by hand. */
export function endLimitWait(store: StudioStore, input: { projectId: string; sessionId: string }): void {
  store.db.transaction(() => { closeLimitWait(store.db, waitForProject(store, input).sessionId, null); }).immediate();
}

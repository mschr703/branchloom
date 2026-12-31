import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { ANSWER_PAUSE_MINUTES, type AnswerWait, type KeptRunningReason } from '../shared/device-runs';
import type { Session } from '../shared/types';
import { questionFitsCard, receivableAgentQuestions } from './agent-questions';
import { assertCardApiContractResume } from './api-contract';
import { assertCardComponentChoiceResume } from './card-component-choice';
import type { SessionRunner } from './cli';
import { recordedCodexConversation, type CodexRun } from './codex-conversation-record';
import { sessionProcess } from './session-processes';
import type { StudioStore } from './store';
import { coordinationForCard } from './team-coordination';
import { closeLimitWait, limitWait } from './usage-limit-wait';
import { openWorkflowRound } from './workflow-round-ledger';
import { assertBasisResume } from './worktree-basis-receipts';

/** The choice belongs to this computer. A paused run keeps its own row until a person decides about it. */
export function installAnswerPauses(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS device_answer_pause_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    after_minutes INTEGER CHECK (after_minutes IS NULL OR after_minutes BETWEEN ${ANSWER_PAUSE_MINUTES.min} AND ${ANSWER_PAUSE_MINUTES.max})
  );
  CREATE TABLE IF NOT EXISTS session_answer_pauses (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL REFERENCES agent_questions(id) ON DELETE CASCADE,
    silent_since TEXT NOT NULL, paused_at TEXT NOT NULL, after_minutes INTEGER NOT NULL,
    ended_at TEXT, resumed_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL
  );`);
}

export function answerPauseMinutes(db: Database.Database): number | null {
  const row = db.prepare('SELECT after_minutes FROM device_answer_pause_settings WHERE id = 1').get() as { after_minutes: number | null } | undefined;
  return row?.after_minutes ?? null;
}

export function setAnswerPauseMinutes(db: Database.Database, minutes: number | null): number | null {
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < ANSWER_PAUSE_MINUTES.min || minutes > ANSWER_PAUSE_MINUTES.max))
    throw new Error(`Die Wartezeit muss zwischen ${ANSWER_PAUSE_MINUTES.min} und ${ANSWER_PAUSE_MINUTES.max} ganzen Minuten liegen.`);
  db.prepare(`INSERT INTO device_answer_pause_settings (id, after_minutes) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET after_minutes = excluded.after_minutes`).run(minutes);
  return minutes;
}

/** Why a run cannot be ended now and safely continued later. */
export function resumeObstacle(store: StudioStore, session: Session): KeptRunningReason | null {
  const agent = store.agent(session.agentId);
  if (agent.kind !== 'codex' || !agent.enabled) return 'agent';
  const mode = store.db.prepare('SELECT mode FROM session_run_evidence WHERE session_id = ?').pluck().get(session.id);
  if (session.codexEphemeral || mode !== 'interactive' && mode !== 'resume') return 'one-shot';
  if (coordinationForCard(store, session.cardId)) return 'team';
  if (openWorkflowRound(store.db, session.projectId) || store.projectQueue(session.projectId).state === 'running'
    || store.db.prepare('SELECT 1 FROM workflow_progress WHERE session_id = ?').get(session.id)) return 'route';
  try {
    if (session.worktreePath && store.cardWorktree(session.cardId)?.path !== session.worktreePath) return 'changed';
    assertBasisResume(store, session);
    assertCardApiContractResume(store, session.cardId, session.id);
    assertCardComponentChoiceResume(store, session.cardId, session.id, store.project(session.projectId).path);
  } catch { return 'changed'; }
  return null;
}

// Findings about runs that are still alive. They end with the app, so nothing is stored.
interface Finding { silentSince: string; reason: KeptRunningReason }
const findings = new WeakMap<Database.Database, Map<string, Finding>>();

function findingsOf(db: Database.Database): Map<string, Finding> {
  const known = findings.get(db) ?? new Map<string, Finding>();
  findings.set(db, known);
  return known;
}

/** Output after the question is activity and starts the wait again. */
const silentSince = (askedAt: string, lastOutputAt: string | null | undefined) =>
  lastOutputAt && lastOutputAt > askedAt ? lastOutputAt : askedAt;

/** Separates the question from the silence and says what follows. Reads only. */
export function answerWait(store: StudioStore, sessionId: string, askedAt: string, lastOutputAt: string | null): AnswerWait {
  const since = silentSince(askedAt, lastOutputAt);
  const minutes = answerPauseMinutes(store.db);
  if (minutes === null) return { silentSince: since, pauseAt: null, kept: null };
  const finding = findingsOf(store.db).get(sessionId);
  const kept = resumeObstacle(store, store.session(sessionId)) ?? (finding?.silentSince === since ? finding.reason : null);
  return { silentSince: since, pauseAt: kept ? null : new Date(Date.parse(since) + minutes * 60_000).toISOString(), kept };
}

export interface AnswerPause {
  sessionId: string; projectId: string; cardId: string; title: string; question: string;
  questionId: string; askedAt: string; silentSince: string; pausedAt: string; minutes: number;
}

/** A newer run of the card or an archived card has already decided about the pause. */
export function answerPauses(db: Database.Database): AnswerPause[] {
  return db.prepare(`SELECT p.session_id AS sessionId, s.project_id AS projectId, s.card_id AS cardId, c.title, q.question,
      p.question_id AS questionId, q.asked_at AS askedAt, p.silent_since AS silentSince, p.paused_at AS pausedAt, p.after_minutes AS minutes
    FROM session_answer_pauses p JOIN sessions s ON s.id = p.session_id JOIN cards c ON c.id = s.card_id JOIN agent_questions q ON q.id = p.question_id
    WHERE p.ended_at IS NULL AND s.state = 'stopped' AND c.archived_at IS NULL
      AND s.id = (SELECT latest.id FROM sessions latest WHERE latest.card_id = s.card_id ORDER BY latest.started_at DESC, latest.rowid DESC LIMIT 1)`)
    .all() as AnswerPause[];
}

/** A paused run is neither finished nor failed. The mark lets views say so instead of showing a stop. */
export function markPausedSessions(db: Database.Database, sessions: Session[]): Session[] {
  const paused = new Map(answerPauses(db).map(item => [item.sessionId, item.pausedAt]));
  return paused.size ? sessions.map(session => paused.has(session.id) ? { ...session, answerPausedAt: paused.get(session.id)! } : session) : sessions;
}

function closePause(db: Database.Database, sessionId: string, resumedSessionId: string | null): boolean {
  return db.prepare('UPDATE session_answer_pauses SET ended_at = ?, resumed_session_id = ? WHERE session_id = ? AND ended_at IS NULL')
    .run(new Date().toISOString(), resumedSessionId, sessionId).changes === 1;
}

/** The person decides against continuing. The run stays stopped with everything it recorded. */
export function endAnswerPause(store: StudioStore, input: { projectId: string; sessionId: string }): void {
  const session = store.sessionForProject(input.projectId, input.sessionId);
  if (!closePause(store.db, session.id, null)) throw new Error('Dieser Lauf ist nicht mehr pausiert.');
}

/**
 * Continues a conversation after a deliberate choice, or by the plan the person can cancel until then. Questions of the
 * ended run stay open in the new one, so that the answer reaches the process that is alive now. A conversation from the
 * picker may be a different one and gets none. After a usage limit nothing else would make the agent go on, so it is told.
 */
export function continueCodexSession(store: StudioStore, runner: Pick<SessionRunner, 'resumeCodex'>, input: { sessionId: string; picker?: boolean },
  by: 'plan' | 'person' = 'person'): Session {
  const continueTurn = !input.picker && limitWait(store.db, input.sessionId) !== null;
  const next = runner.resumeCodex(continueTurn ? { ...input, continueTurn } : input);
  store.db.transaction(() => {
    const paused = closePause(store.db, input.sessionId, next.id);
    const limited = closeLimitWait(store.db, input.sessionId, { sessionId: next.id, by });
    if (!(paused || limited) || input.picker) return;
    const open = store.db.prepare(`SELECT q.*, next.content_revision AS next_revision FROM agent_questions q JOIN cards c ON c.id = q.card_id
      JOIN session_card_revisions next ON next.session_id = ? AND next.card_id = q.card_id
      WHERE q.session_id = ? AND q.delivery = 'open' AND q.answer_id IS NULL AND ${questionFitsCard}`)
      .all(next.id, input.sessionId) as Array<{ id: string; project_id: string; card_id: string; request_id: string; next_revision: number; question: string }>;
    const carry = store.db.prepare(`INSERT INTO agent_questions (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const row of open) {
      carry.run(randomUUID(), row.project_id, row.card_id, next.id, row.request_id, row.next_revision, row.question, next.startedAt);
      store.db.prepare("UPDATE agent_questions SET delivery = 'stale' WHERE id = ?").run(row.id);
    }
  }).immediate();
  return next;
}

type PauseRunner = Pick<SessionRunner, 'stop' | 'hasLiveProcess' | 'hasUnsentInput'>;

/** Ends a waiting process only when the question, the silence and a safe way back are all proven at that moment. */
export class AnswerPauseMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(private readonly store: StudioStore, private readonly runner: PauseRunner, private readonly options: {
    now?: () => number; conversation?: (run: CodexRun) => Promise<string | null>;
  } = {}) {}

  start(): void {
    this.timer ??= setInterval(() => { void this.poll().catch(() => { /* The run stays active. A later poll looks again. */ }); }, 15_000);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const waiting = receivableAgentQuestions(this.store.db);
      const known = findingsOf(this.store.db);
      for (const id of known.keys()) if (!waiting.some(item => item.sessionId === id)) known.delete(id);
      for (const item of waiting) await this.check(item);
    } finally { this.polling = false; }
  }

  private due(question: { id: string; sessionId: string; askedAt: string }): { session: Session; since: string; minutes: number } | null {
    if (!this.store.db.open) return null;
    const minutes = answerPauseMinutes(this.store.db);
    if (minutes === null || !this.runner.hasLiveProcess(question.sessionId)
      || !receivableAgentQuestions(this.store.db).some(item => item.id === question.id)) return null;
    const session = this.store.session(question.sessionId);
    const since = silentSince(question.askedAt, session.lastOutputAt);
    if ((this.options.now?.() ?? Date.now()) - Date.parse(since) < minutes * 60_000 || resumeObstacle(this.store, session)) return null;
    if (this.runner.hasUnsentInput(session.id)) { this.keep(session.id, since, 'draft'); return null; }
    return { session, since, minutes };
  }

  private keep(sessionId: string, since: string, reason: KeptRunningReason): void {
    findingsOf(this.store.db).set(sessionId, { silentSince: since, reason });
  }

  private async check(question: { id: string; sessionId: string; askedAt: string }): Promise<void> {
    const first = this.due(question);
    if (!first) return;
    const { session, since } = first;
    const finding = findingsOf(this.store.db).get(session.id);
    // A silent run writes no further record, so one search per silence is enough.
    if (finding?.silentSince === since && finding.reason === 'conversation') return;
    // Also for a linked conversation: the person may have switched to another one inside the terminal.
    const process = sessionProcess(this.store.db, session.id);
    const until = new Date(this.options.now?.() ?? Date.now()).toISOString();
    const conversation = process && await (this.options.conversation ?? recordedCodexConversation)({
      cwd: process.cwd, startedAt: session.startedAt, until, known: session.codexThreadId });
    if (!this.store.db.open) return;
    if (!conversation) { this.keep(session.id, since, 'conversation'); return; }
    // The answer, new output or another choice may have arrived during the search.
    const now = this.due(question);
    if (now?.since !== since) return;
    this.pause(question.id, now, conversation);
  }

  private pause(questionId: string, { session, since, minutes }: { session: Session; since: string; minutes: number }, conversation: string): void {
    const { db } = this.store;
    const pausedAt = new Date(this.options.now?.() ?? Date.now()).toISOString();
    try {
      if (!session.codexThreadId) this.store.linkCodexThread(session.id, conversation);
      db.prepare(`INSERT INTO session_answer_pauses (session_id, question_id, silent_since, paused_at, after_minutes) VALUES (?, ?, ?, ?, ?)`)
        .run(session.id, questionId, since, pausedAt, minutes);
      this.runner.stop(session.id);
      findingsOf(db).delete(session.id);
      this.store.appendOutput(session.id, `\r\n[Branchloom: pausiert, weil eine Frage seit ${minutes} Minuten ohne Antwort und ohne Ausgabe offen ist. Das Gespräch bleibt gespeichert.]\r\n`);
    } catch {
      if (this.store.session(session.id).state !== 'running') return;
      db.prepare('DELETE FROM session_answer_pauses WHERE session_id = ?').run(session.id);
      this.keep(session.id, since, 'stop');
    }
  }
}
